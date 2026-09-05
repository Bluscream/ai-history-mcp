import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { ensureCollectionExists, upsertHistoryPoints } from '../daemon/qdrantClient.js';
import { CONFIG } from '../shared/config.js';
import { AIHistoryPoint } from '../shared/types.js';

export async function importClaudeExport(filePath: string): Promise<void> {
  if (!fs.existsSync(filePath)) {
    console.error(`[ClaudeExport] File not found: ${filePath}`);
    process.exit(1);
  }

  console.log(`[ClaudeExport] Reading ${filePath}...`);
  const raw = fs.readFileSync(filePath, 'utf-8');
  let data: any;

  try {
    data = JSON.parse(raw);
  } catch (err) {
    console.error(`[ClaudeExport] Failed to parse JSON:`, err);
    process.exit(1);
  }

  const conversations = Array.isArray(data) ? data : data.conversations || [data];
  console.log(`[ClaudeExport] Found ${conversations.length} conversation threads.`);

  await ensureCollectionExists();

  const allPoints: AIHistoryPoint[] = [];

  for (const conv of conversations) {
    const sessionId = conv.uuid || conv.id || crypto.randomUUID();
    const chatTitle = conv.name || conv.title || 'Untitled Conversation';
    const messages = conv.chat_messages || conv.messages || [];

    let stepCounter = 0;
    for (const msg of messages) {
      stepCounter++;
      const role: 'user' | 'assistant' = msg.sender === 'human' || msg.role === 'user' ? 'user' : 'assistant';
      
      let text = msg.text || '';
      if (!text && Array.isArray(msg.content)) {
        text = msg.content
          .map((c: any) => (typeof c === 'string' ? c : c.text || JSON.stringify(c)))
          .join('\n');
      }

      if (!text || text.trim().length === 0) continue;

      const timestamp = msg.created_at || conv.created_at || new Date().toISOString();
      const pointId = crypto.createHash('sha256').update(`claude-desktop-${sessionId}-${stepCounter}-${timestamp}`).digest('hex').substring(0, 32);
      const uuidFormatted = [
        pointId.substring(0, 8),
        pointId.substring(8, 12),
        '4' + pointId.substring(13, 16),
        'a' + pointId.substring(17, 20),
        pointId.substring(20, 32),
      ].join('-');

      allPoints.push({
        id: uuidFormatted,
        payload: {
          session_id: sessionId,
          provider: 'claude_desktop',
          hostname: CONFIG.HOSTNAME,
          project_path: `Claude Desktop (${chatTitle})`,
          role,
          content: text,
          step_index: stepCounter,
          created_at: timestamp,
          updated_at: msg.updated_at || conv.updated_at || timestamp,
        },
      });
    }
  }

  console.log(`[ClaudeExport] Total points extracted: ${allPoints.length}. Upserting to Qdrant...`);
  await upsertHistoryPoints(allPoints);
  console.log(`[ClaudeExport] Successfully imported all conversations from ${filePath}!`);
}

// Direct execution CLI support
if (process.argv[1]?.endsWith('claudeExport.js') || process.argv[1]?.endsWith('claudeExport.ts')) {
  const targetFile = process.argv[2];
  if (!targetFile) {
    console.log('Usage: npm run import-claude <path-to-conversations.json>');
    process.exit(1);
  }
  importClaudeExport(path.resolve(process.cwd(), targetFile)).catch((err) => {
    console.error('Import failed:', err);
    process.exit(1);
  });
}
