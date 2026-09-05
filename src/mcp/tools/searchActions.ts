import { qdrant } from '../../daemon/qdrantClient.js';
import { CONFIG } from '../../shared/config.js';

export async function searchActions(toolName?: string, limit: number = 20) {
  const filterMust: any[] = [];

  if (toolName) {
    filterMust.push({ key: 'tool_name', match: { value: toolName } });
  } else {
    filterMust.push({ key: 'tool_name', is_empty: false });
  }

  const results = await qdrant.scroll(CONFIG.COLLECTION_NAME, {
    filter: { must: filterMust },
    limit,
    with_payload: true,
  });

  return results.points.map((p: any) => ({
    id: p.id,
    session_id: p.payload?.session_id,
    provider: p.payload?.provider,
    tool_name: p.payload?.tool_name,
    arguments: p.payload?.arguments,
    content: p.payload?.content,
    created_at: p.payload?.created_at,
  }));
}
