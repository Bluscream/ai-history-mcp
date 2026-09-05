import { qdrant } from '../../daemon/qdrantClient.js';
import { CONFIG } from '../../shared/config.js';

export async function searchChats(query?: string, provider?: string, session_id?: string, limit: number = 20) {
  const filterMust: any[] = [];

  if (provider) {
    filterMust.push({ key: 'provider', match: { value: provider } });
  }

  if (session_id) {
    filterMust.push({ key: 'session_id', match: { value: session_id } });
  }

  if (query) {
    filterMust.push({ key: 'content', match: { text: query } });
  }

  const results = await qdrant.scroll(CONFIG.COLLECTION_NAME, {
    filter: filterMust.length > 0 ? { must: filterMust } : undefined,
    limit,
    with_payload: true,
  });

  return results.points.map((p: any) => ({
    id: p.id,
    ...p.payload,
  }));
}
