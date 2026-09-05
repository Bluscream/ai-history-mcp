import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { loadOffsets, saveOffsets } from '../offsetStore.js';
import { upsertHistoryPoints } from '../qdrantClient.js';
import { CONFIG } from '../../shared/config.js';
import { AIHistoryPoint } from '../../shared/types.js';

export async function processAntigravityTranscript(filePath: string, isIDE: boolean): Promise<void> {
  if (!fs.existsSync(filePath)) return;

  const stat = fs.statSync(filePath);
  const offsets = loadOffsets();
  const fileState = offsets[filePath];

  let startOffset = 0;
  if (fileState && fileState.lastMtimeMs === stat.mtimeMs) {
    return;
  }
  if (fileState && fileState.lastByteOffset <= stat.size) {
    startOffset = fileState.lastByteOffset;
  }

  // Extract Session ID from path e.g. /brain/<conv-id>/.system_generated/logs/transcript.jsonl
  const match = filePath.match(/brain\/([^/]+)\//);
  const sessionId = match ? match[1] : path.basename(path.dirname(filePath));
  const provider = isIDE ? 'antigravity_ide' : 'antigravity_cli';

  const fd = fs.openSync(filePath, 'r');
  const bufferSize = stat.size - startOffset;
  if (bufferSize <= 0) {
    fs.closeSync(fd);
    return;
  }

  const buffer = Buffer.alloc(bufferSize);
  fs.readSync(fd, buffer, 0, bufferSize, startOffset);
  fs.closeSync(fd);

  const lines = buffer.toString('utf-8').split('\n').filter((l) => l.trim().length > 0);
  const points: AIHistoryPoint[] = [];

  let stepCounter = 0;
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      stepCounter++;

      const contentStr = typeof obj.content === 'string' ? obj.content : JSON.stringify(obj.content || {});
      
      // Use exact created_at timestamp embedded in the JSON message line, or fall back to file mtime
      const recordTimestamp = obj.created_at || new Date(stat.mtimeMs).toISOString();

      const pointId = crypto.createHash('sha256').update(`${sessionId}-${stepCounter}-${recordTimestamp}`).digest('hex').substring(0, 32);
      
      // UUID format for Qdrant point IDs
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
          provider,
          hostname: CONFIG.HOSTNAME,
          project_path: process.cwd(),
          role: obj.type === 'USER_INPUT' ? 'user' : 'assistant',
          content: contentStr,
          step_index: obj.step_index || stepCounter,
          created_at: recordTimestamp,
          tool_name: obj.tool_calls?.[0]?.name,
          arguments: obj.tool_calls?.[0]?.arguments,
        },
      });
    } catch (err) {
      // Ignore truncated / incomplete JSON lines
    }
  }

  if (points.length > 0) {
    await upsertHistoryPoints(points);
  }

  saveOffsets(filePath, stat.size, stat.mtimeMs);
}
