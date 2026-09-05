import fs from 'fs';
import { CONFIG } from '../shared/config.js';
import { OffsetStoreData } from '../shared/types.js';

let offsetCache: OffsetStoreData | null = null;

export function loadOffsets(): OffsetStoreData {
  if (offsetCache) return offsetCache;

  if (fs.existsSync(CONFIG.OFFSET_STORE_FILE)) {
    try {
      const content = fs.readFileSync(CONFIG.OFFSET_STORE_FILE, 'utf-8');
      offsetCache = JSON.parse(content);
      return offsetCache!;
    } catch (err) {
      console.error(`[OffsetStore] Failed to parse ${CONFIG.OFFSET_STORE_FILE}, resetting store:`, err);
    }
  }

  offsetCache = {};
  return offsetCache;
}

export function saveOffsets(filePath: string, byteOffset: number, mtimeMs: number): void {
  const store = loadOffsets();
  store[filePath] = {
    lastByteOffset: byteOffset,
    lastMtimeMs: mtimeMs,
    lastIngestedAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(CONFIG.OFFSET_STORE_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.error(`[OffsetStore] Failed to write offset file:`, err);
  }
}
