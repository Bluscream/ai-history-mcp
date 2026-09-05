import os from 'os';
import path from 'path';
import chokidar from 'chokidar';
import { ensureCollectionExists } from './qdrantClient.js';
import { processAntigravityTranscript } from './watchers/antigravity.js';
import { processClaudeCodeTranscript } from './watchers/claudeCode.js';

async function startDaemon() {
  console.log('[Daemon] Initializing AI History Ingestion Daemon...');
  await ensureCollectionExists();

  const homeDir = os.homedir();

  const watchPaths = [
    // Antigravity CLI & IDE transcript files
    path.join(homeDir, '.gemini/antigravity/brain/**/.system_generated/logs/*.jsonl'),
    path.join(homeDir, '.gemini/antigravity-ide/brain/**/.system_generated/logs/*.jsonl'),
    // Claude Code transcripts & sessions
    path.join(homeDir, '.claude/projects/**/*.jsonl'),
    path.join(homeDir, '.config/Claude/claude-code-sessions/**/*.json'),
  ];

  console.log('[Daemon] Watching paths:');
  watchPaths.forEach((p) => console.log(`  - ${p}`));

  const watcher = chokidar.watch(watchPaths, {
    persistent: true,
    ignoreInitial: false,
    awaitWriteFinish: {
      stabilityThreshold: 1000,
      pollInterval: 200,
    },
  });

  watcher.on('add', async (filePath) => {
    await handleFileChange(filePath);
  });

  watcher.on('change', async (filePath) => {
    await handleFileChange(filePath);
  });

  console.log('[Daemon] Active and listening for chat transcript changes.');
}

async function handleFileChange(filePath: string) {
  try {
    if (filePath.includes('.gemini/antigravity-ide/')) {
      await processAntigravityTranscript(filePath, true);
    } else if (filePath.includes('.gemini/antigravity/')) {
      await processAntigravityTranscript(filePath, false);
    } else if (filePath.includes('.claude/') || filePath.includes('.config/Claude/')) {
      await processClaudeCodeTranscript(filePath);
    }
  } catch (err) {
    console.error(`[Daemon] Error processing ${filePath}:`, err);
  }
}

startDaemon().catch((err) => {
  console.error('[Daemon] Fatal error:', err);
  process.exit(1);
});
