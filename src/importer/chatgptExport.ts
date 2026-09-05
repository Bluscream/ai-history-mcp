import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { ensureCollectionExists, upsertHistoryPoints } from '../daemon/qdrantClient.js';
import { CONFIG } from '../shared/config.js';
import { AIHistoryPoint } from '../shared/types.js';

export async function importChatGPTExport(filePath: string): Promise<void> {
  if (!fs.existsSync(filePath)) {
    console.error(`[ChatGPTExport] File not found: ${filePath}`);
    process.exit(1);
  }

  console.log(`[ChatGPTExport] Reading ${filePath}...`);
  const raw = fs.readFileSync(filePath, 'utf-8');
  let data: any;

  try {
    data = JSON.parse(raw);
  } catch (err) {
    console.error(`[ChatGPTExport] Failed to parse JSON:`, err);
    process.exit(1);
  }

  const conversations = Array.isArray(data) ? data : [data];
  console.log(`[ChatGPTExport] Found ${conversations.length} ChatGPT conversations.`);

  await ensureCollectionExists();

  const allPoints: AIHistoryPoint[] = [];

  for (const conv of conversations) {
    const sessionId = conv.conversation_id || conv.id || crypto.randomUUID();
    const chatTitle = conv.title || 'Untitled ChatGPT Conversation';
    const mapping = conv.mapping || {};

    // Extract all valid messages from mapping
    const rawMessages: any[] = [];
    for (const nodeId of Object.keys(mapping)) {
      const node = mapping[nodeId];
      const msg = node?.message;
      if (!msg) continue;

      const role = msg.author?.role;
      if (role !== 'user' && role !== 'assistant' && role !== 'system') continue;

      let text = '';
      if (typeof msg.content === 'string') {
        text = msg.content;
      } else if (Array.isArray(msg.content?.parts)) {
        text = msg.content.parts
          .map((p: any) => (typeof p === 'string' ? p : p?.text || JSON.stringify(p)))
          .filter((p: string) => p && p.trim().length > 0)
          .join('\n');
      } else if (msg.content?.text) {
        text = msg.content.text;
      }

      if (!text || text.trim().length === 0) continue;

      const createTime = msg.create_time ? (msg.create_time > 10000000000 ? msg.create_time : msg.create_time * 1000) : (conv.create_time ? conv.create_time * 1000 : Date.now());

      rawMessages.push({
        id: msg.id || nodeId,
        role: role === 'user' ? 'user' : 'assistant',
        content: text,
        createTime,
        timestamp: new Date(createTime).toISOString(),
      });
    }

    // Sort messages chronologically
    rawMessages.sort((a, b) => a.createTime - b.createTime);

    let stepCounter = 0;
    for (const msg of rawMessages) {
      stepCounter++;
      const pointId = crypto.createHash('sha256').update(`chatgpt-${sessionId}-${stepCounter}-${msg.timestamp}`).digest('hex').substring(0, 32);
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
          provider: 'chatgpt',
          hostname: CONFIG.HOSTNAME,
          project_path: `ChatGPT (${chatTitle})`,
          role: msg.role,
          content: msg.content,
          step_index: stepCounter,
          created_at: msg.timestamp,
        },
      });
    }
  }

  console.log(`[ChatGPTExport] Total points extracted: ${allPoints.length}. Upserting to Qdrant in batches...`);
  await upsertHistoryPoints(allPoints);
  console.log(`[ChatGPTExport] Successfully imported ${allPoints.length} messages from ${filePath}!`);
}

// Direct execution CLI support
if (process.argv[1]?.endsWith('chatgptExport.js') || process.argv[1]?.endsWith('chatgptExport.ts')) {
  const targetFile = process.argv[2];
  if (!targetFile) {
    console.log('Usage: npm run import-chatgpt <path-to-conversations.json>');
    process.exit(1);
  }
  importChatGPTExport(path.resolve(process.cwd(), targetFile)).catch((err) => {
    console.error('Import failed:', err);
    process.exit(1);
  });
}
