import { QdrantClient } from '@qdrant/js-client-rest';
import { CONFIG } from '../shared/config.js';
import { AIHistoryPoint } from '../shared/types.js';

export const qdrant = new QdrantClient({
  url: CONFIG.QDRANT_URL,
  apiKey: CONFIG.QDRANT_API_KEY,
});

export async function ensureCollectionExists(): Promise<void> {
  const collections = await qdrant.getCollections();
  const exists = collections.collections.some((c) => c.name === CONFIG.COLLECTION_NAME);

  if (!exists) {
    console.log(`[Qdrant] Creating collection '${CONFIG.COLLECTION_NAME}'...`);
    await qdrant.createCollection(CONFIG.COLLECTION_NAME, {
      vectors: {
        size: CONFIG.VECTOR_SIZE,
        distance: 'Cosine',
        on_disk: true,
      },
      on_disk_payload: true,
    });

    // Create payload schema indexes for fast filtered searching
    const payloadIndexes: { name: string; schema: 'keyword' | 'integer' | 'text' | 'datetime' }[] = [
      { name: 'session_id', schema: 'keyword' },
      { name: 'provider', schema: 'keyword' },
      { name: 'hostname', schema: 'keyword' },
      { name: 'project_path', schema: 'keyword' },
      { name: 'role', schema: 'keyword' },
      { name: 'tool_name', schema: 'keyword' },
      { name: 'created_at', schema: 'datetime' },
      { name: 'content', schema: 'text' },
    ];

    for (const idx of payloadIndexes) {
      await qdrant.createPayloadIndex(CONFIG.COLLECTION_NAME, {
        field_name: idx.name,
        field_schema: idx.schema,
        wait: true,
      });
      console.log(`[Qdrant] Created payload index for '${idx.name}' (${idx.schema})`);
    }
  }
}

export async function upsertHistoryPoints(points: AIHistoryPoint[]): Promise<void> {
  if (points.length === 0) return;

  const BATCH_SIZE = 100;
  for (let i = 0; i < points.length; i += BATCH_SIZE) {
    const chunk = points.slice(i, i + BATCH_SIZE);
    const qdrantPoints = chunk.map((p) => ({
      id: p.id,
      vector: p.vector || new Array(CONFIG.VECTOR_SIZE).fill(0),
      payload: p.payload,
    }));

    await qdrant.upsert(CONFIG.COLLECTION_NAME, {
      points: qdrantPoints,
      wait: true,
    });
  }

  console.log(`[Qdrant] Successfully upserted ${points.length} history records in batches.`);
}
