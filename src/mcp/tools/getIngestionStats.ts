import fs from 'fs';
import path from 'path';
import os from 'os';
import { qdrant } from '../../daemon/qdrantClient.js';
import { CONFIG } from '../../shared/config.js';

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function getDirStats(dirPath: string) {
  if (!fs.existsSync(dirPath)) return { exists: false, sizeBytes: 0, formattedSize: '0 B', fileCount: 0 };
  let sizeBytes = 0;
  let fileCount = 0;
  function walk(current: string) {
    try {
      const entries = fs.readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          fileCount++;
          try {
            sizeBytes += fs.statSync(full).size;
          } catch {}
        }
      }
    } catch {}
  }
  walk(dirPath);
  return { exists: true, sizeBytes, formattedSize: formatBytes(sizeBytes), fileCount };
}

async function fetchQdrantServerMetrics(qdrantUrl: string) {
  try {
    const [metricsRes, telemetryRes] = await Promise.all([
      fetch(`${qdrantUrl}/metrics`).catch(() => null),
      fetch(`${qdrantUrl}/telemetry`).catch(() => null),
    ]);

    const parsedMetrics: Record<string, number> = {};
    if (metricsRes && metricsRes.ok) {
      const text = await metricsRes.text();
      for (const line of text.split('\n')) {
        if (line.startsWith('#') || !line.trim()) continue;
        const parts = line.split(' ');
        if (parts.length === 2) {
          parsedMetrics[parts[0]] = parseFloat(parts[1]);
        }
      }
    }

    let telemetryData: any = null;
    if (telemetryRes && telemetryRes.ok) {
      const json: any = await telemetryRes.json();
      telemetryData = json?.result;
    }

    const residentBytes = parsedMetrics['memory_resident_bytes'] || 0;
    const retainedBytes = parsedMetrics['memory_retained_bytes'] || 0;
    const allocatedBytes = parsedMetrics['memory_allocated_bytes'] || 0;
    const metadataBytes = parsedMetrics['memory_metadata_bytes'] || 0;

    return {
      version: telemetryData?.app?.version || 'unknown',
      started_at: telemetryData?.app?.startup || null,
      memory: {
        resident_rss: formatBytes(residentBytes),
        resident_rss_bytes: residentBytes,
        retained_virtual_mmap: formatBytes(retainedBytes),
        retained_virtual_mmap_bytes: retainedBytes,
        active_allocated: formatBytes(allocatedBytes),
        active_allocated_bytes: allocatedBytes,
        metadata: formatBytes(metadataBytes),
      },
      io: {
        vector_io_read: parsedMetrics['collection_hardware_metric_vector_io_read{id="ai_history"}'] || 0,
        vector_io_write: parsedMetrics['collection_hardware_metric_vector_io_write{id="ai_history"}'] || 0,
      },
    };
  } catch (err) {
    return {
      error: `Failed to query server metrics: ${err}`,
    };
  }
}

export async function getIngestionStats() {
  const collectionInfo = await qdrant.getCollection(CONFIG.COLLECTION_NAME);
  const totalPoints = collectionInfo.points_count || 0;
  const vectorDim = CONFIG.VECTOR_SIZE || 1536;

  // Server-side metrics & memory
  const serverMetrics = await fetchQdrantServerMetrics(CONFIG.QDRANT_URL);

  // Storage estimation on server
  // 1536 floats (4 bytes each) = 6,144 bytes raw vector per point
  const rawVectorBytes = totalPoints * vectorDim * 4;
  // Estimated payload & index on disk (approx 6.5KB average per point)
  const estimatedPayloadIndexBytes = totalPoints * 6800;
  const estimatedTotalDiskBytes = rawVectorBytes + estimatedPayloadIndexBytes;

  // Provider breakdown
  const providers = ['antigravity_ide', 'claude_code', 'chatgpt', 'antigravity_cli', 'claude_desktop'];
  const providerStats: Record<string, { count: number; percentage: string }> = {};

  for (const p of providers) {
    try {
      const res = await qdrant.count(CONFIG.COLLECTION_NAME, {
        filter: { must: [{ key: 'provider', match: { value: p } }] },
      });
      const pct = totalPoints > 0 ? ((res.count / totalPoints) * 100).toFixed(1) + '%' : '0%';
      providerStats[p] = { count: res.count, percentage: pct };
    } catch {
      providerStats[p] = { count: 0, percentage: '0%' };
    }
  }

  // Local storage breakdown
  const home = os.homedir();
  const localDirs = {
    antigravity_ide: path.join(home, '.gemini/antigravity-ide/brain'),
    claude_code_projects: path.join(home, '.claude/projects'),
    claude_code_sessions: path.join(home, '.config/Claude/claude-code-sessions'),
    antigravity_cli: path.join(home, '.gemini/antigravity/brain'),
  };

  const localStorageStats: Record<string, any> = {};
  let totalLocalBytes = 0;
  let totalLocalFiles = 0;

  for (const [key, dirPath] of Object.entries(localDirs)) {
    const stats = getDirStats(dirPath);
    localStorageStats[key] = {
      path: dirPath,
      ...stats,
    };
    totalLocalBytes += stats.sizeBytes;
    totalLocalFiles += stats.fileCount;
  }

  // Offset store metadata
  let offsetStats: any = { exists: false };
  if (fs.existsSync(CONFIG.OFFSET_STORE_FILE)) {
    try {
      const stat = fs.statSync(CONFIG.OFFSET_STORE_FILE);
      const raw = fs.readFileSync(CONFIG.OFFSET_STORE_FILE, 'utf-8');
      const offsets = JSON.parse(raw);
      const fileKeys = Object.keys(offsets);
      let newestIngestedAt: string | null = null;
      for (const k of fileKeys) {
        const item = offsets[k];
        if (item?.lastIngestedAt && (!newestIngestedAt || item.lastIngestedAt > newestIngestedAt)) {
          newestIngestedAt = item.lastIngestedAt;
        }
      }

      offsetStats = {
        exists: true,
        path: CONFIG.OFFSET_STORE_FILE,
        sizeBytes: stat.size,
        formattedSize: formatBytes(stat.size),
        trackedFilesCount: fileKeys.length,
        lastIngestionTimestamp: newestIngestedAt,
      };
    } catch {}
  }

  return {
    server_database: {
      server_host: CONFIG.QDRANT_URL,
      collection: CONFIG.COLLECTION_NAME,
      version: serverMetrics?.version || '1.19.0',
      status: collectionInfo.status,
      optimizer_status: collectionInfo.optimizer_status,
      points_count: totalPoints,
      indexed_vectors_count: collectionInfo.indexed_vectors_count || 0,
      segments_count: collectionInfo.segments_count,
      server_storage_estimation: {
        total_estimated_disk_size: formatBytes(estimatedTotalDiskBytes),
        vector_binary_size: formatBytes(rawVectorBytes),
        payload_and_indexes_size: formatBytes(estimatedPayloadIndexBytes),
      },
      server_memory_usage: serverMetrics?.memory,
      server_io_metrics: serverMetrics?.io,
      providers_breakdown: providerStats,
      indexed_payload_fields: collectionInfo.payload_schema,
    },
    local_source_storage: {
      total_size: formatBytes(totalLocalBytes),
      total_files: totalLocalFiles,
      breakdown: localStorageStats,
      offset_tracker: offsetStats,
    },
  };
}
