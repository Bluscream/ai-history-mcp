import fs from 'fs';
import path from 'path';
import { processAntigravityTranscript } from '../daemon/watchers/antigravity.js';
import { processClaudeCodeTranscript } from '../daemon/watchers/claudeCode.js';

interface SweepRoot {
  base: string;
  type: 'antigravity_ide' | 'antigravity_cli' | 'claude_code';
}

export async function sweepWindowsDirectories(): Promise<void> {
  console.log('[WindowsSweep] Starting targeted Windows chat ingestion...');

  const roots: SweepRoot[] = [
  ];

  let totalProcessed = 0;

  for (const root of roots) {
    if (!fs.existsSync(root.base)) continue;
    console.log(`[WindowsSweep] Checking ${root.base} (${root.type})...`);

    if (root.type === 'antigravity_ide' || root.type === 'antigravity_cli') {
      const convDirs = fs.readdirSync(root.base);
      for (const conv of convDirs) {
        const transcriptPath = path.join(root.base, conv, '.system_generated/logs/transcript.jsonl');
        if (fs.existsSync(transcriptPath)) {
          try {
            await processAntigravityTranscript(transcriptPath, root.type === 'antigravity_ide');
            totalProcessed++;
          } catch (err) {
            console.error(`[WindowsSweep] Error processing ${transcriptPath}:`, err);
          }
        }
      }
    } else if (root.type === 'claude_code') {
      const walk = async (dir: string) => {
        try {
          const files = fs.readdirSync(dir);
          for (const f of files) {
            const full = path.join(dir, f);
            if (fs.statSync(full).isDirectory()) {
              await walk(full);
            } else if (f.endsWith('.jsonl')) {
              try {
                await processClaudeCodeTranscript(full);
                totalProcessed++;
              } catch (err) {
                console.error(`[WindowsSweep] Error processing ${full}:`, err);
              }
            }
          }
        } catch { }
      };
      await walk(root.base);
    }
  }

  console.log(`[WindowsSweep] Completed! Ingested/checked ${totalProcessed} transcript files.`);
}

if (process.argv[1]?.endsWith('sweepWindows.js') || process.argv[1]?.endsWith('sweepWindows.ts')) {
  sweepWindowsDirectories().catch((err) => {
    console.error('Sweep failed:', err);
    process.exit(1);
  });
}
