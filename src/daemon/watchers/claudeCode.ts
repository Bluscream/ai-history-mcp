import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { loadOffsets, saveOffsets } from '../offsetStore.js';
import { upsertHistoryPoints } from '../qdrantClient.js';
import { CONFIG } from '../../shared/config.js';
import { AIHistoryPoint } from '../../shared/types.js';

export async function processClaudeCodeTranscript(filePath: string): Promise<void> {
  if (!fs.existsSync(filePath)) return;

  const stat = fs.statSync(filePath);
  const offsets = loadOffsets();
  const fileState = offsets[filePath];

  if (fileState && fileState.lastMtimeMs === stat.mtimeMs) {
    return;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf-8');

    // Case 1: Session metadata JSON file (e.g. ~/.config/Claude/claude-code-sessions/...)
    if (filePath.endsWith('.json')) {
      const data = JSON.parse(raw);
      const sessionId = data.sessionId || data.cliSessionId || path.basename(filePath, '.json');
      const projectPath = data.cwd || data.originCwd || path.dirname(filePath);

      const overviewId = crypto.createHash('sha256').update(`claude-meta-${sessionId}`).digest('hex').substring(0, 32);
      const uuidFormatted = [
        overviewId.substring(0, 8),
        overviewId.substring(8, 12),
        '4' + overviewId.substring(13, 16),
        'a' + overviewId.substring(17, 20),
        overviewId.substring(20, 32)
      ].join('-');

      const points: AIHistoryPoint[] = [{
        id: uuidFormatted,
        payload: {
          session_id: sessionId,
          provider: 'claude_code',
          hostname: CONFIG.HOSTNAME,
          project_path: projectPath,
          role: 'system',
          content: `Claude Code Session: ${data.title || 'Untitled Session'} (Model: ${data.model || 'Unknown'})`,
          step_index: 0,
          created_at: new Date(data.createdAt || stat.mtimeMs).toISOString(),
          updated_at: new Date(data.lastActivityAt || stat.mtimeMs).toISOString(),
        },
      }];

      await upsertHistoryPoints(points);
      saveOffsets(filePath, stat.size, stat.mtimeMs);
      return;
    }

    // Case 2: Actual Claude Code JSONL conversation transcript (under ~/.claude/projects/)
    if (filePath.endsWith('.jsonl')) {
      const sessionId = path.basename(filePath, '.jsonl');
      const lines = raw.split('\n').filter((l) => l.trim().length > 0);
      const points: AIHistoryPoint[] = [];

      let stepCounter = 0;
      for (const line of lines) {
        try {
          const obj = JSON.parse(line);
          
          // Skip non-message events (queue operations, agent listings, etc)
          if (obj.type !== 'user' && obj.type !== 'assistant' && !obj.message) {
            continue;
          }

          stepCounter++;

          let role: 'user' | 'assistant' = 'assistant';
          if (obj.type === 'user' || obj.role === 'user' || obj.message?.role === 'user') {
            role = 'user';
          }

          // Extract content
          let contentStr = '';
          if (typeof obj.message?.content === 'string') {
            contentStr = obj.message.content;
          } else if (Array.isArray(obj.message?.content)) {
            contentStr = obj.message.content.map((c: any) => {
              if (c.type === 'text') return c.text;
              if (c.type === 'tool_use') return `[Tool Use: ${c.name}]`;
              return JSON.stringify(c);
            }).join('\n');
          } else if (typeof obj.content === 'string') {
            contentStr = obj.content;
          } else if (obj.text) {
            contentStr = obj.text;
          }

          if (!contentStr) continue;

          const timestamp = obj.timestamp || obj.created_at || new Date(stat.mtimeMs).toISOString();
          const pointId = crypto.createHash('sha256').update(`claude-msg-${sessionId}-${stepCounter}-${timestamp}`).digest('hex').substring(0, 32);
          const uuidFormatted = [
            pointId.substring(0, 8),
            pointId.substring(8, 12),
            '4' + pointId.substring(13, 16),
            'a' + pointId.substring(17, 20),
            pointId.substring(20, 32)
          ].join('-');

          points.push({
            id: uuidFormatted,
            payload: {
              session_id: sessionId,
              provider: 'claude_code',
              hostname: CONFIG.HOSTNAME,
              project_path: obj.cwd || path.dirname(filePath),
              role,
              content: contentStr,
              step_index: stepCounter,
              created_at: timestamp,
              tool_name: obj.message?.content?.find?.((c: any) => c.type === 'tool_use')?.name,
              arguments: obj.message?.content?.find?.((c: any) => c.type === 'tool_use')?.input,
            },
          });
        } catch (err) {
          // Skip invalid lines
        }
      }

      if (points.length > 0) {
        await upsertHistoryPoints(points);
      }
      saveOffsets(filePath, stat.size, stat.mtimeMs);
    }
  } catch (err) {
    console.error(`[ClaudeWatcher] Error processing ${filePath}:`, err);
  }
}
