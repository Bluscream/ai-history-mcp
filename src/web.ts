import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { qdrant } from './daemon/qdrantClient.js';
import { CONFIG } from './shared/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3333;

app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// API: Get distinct sessions list with metrics
app.get('/api/sessions', async (req, res) => {
  try {
    const sessionsMap = new Map<string, any>();
    let offset = null;

    // Scroll through records to aggregate unique sessions
    do {
      const result = await qdrant.scroll(CONFIG.COLLECTION_NAME, {
        limit: 250,
        offset,
        with_payload: ['session_id', 'provider', 'hostname', 'project_path', 'created_at', 'role', 'tool_name', 'content'],
      });

      for (const p of result.points) {
        const payload = p.payload as any;
        if (!payload.session_id) continue;

        if (!sessionsMap.has(payload.session_id)) {
          sessionsMap.set(payload.session_id, {
            id: payload.session_id,
            provider: payload.provider || 'unknown',
            hostname: payload.hostname || 'unknown',
            project_path: payload.project_path || '',
            created_at: payload.created_at,
            message_count: 0,
            tools: new Set<string>(),
            preview: '',
          });
        }

        const sess = sessionsMap.get(payload.session_id);
        sess.message_count++;
        if (payload.tool_name) sess.tools.add(payload.tool_name);
        if (payload.role === 'user' && !sess.preview && payload.content) {
          sess.preview = payload.content.substring(0, 120);
        }
      }

      offset = result.next_page_offset;
    } while (offset);

    const sessions = Array.from(sessionsMap.values()).map((s) => ({
      ...s,
      tools: Array.from(s.tools),
    }));

    sessions.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    res.json(sessions);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// API: Get full step-by-step chat transcript for a session
app.get('/api/sessions/:id', async (req, res) => {
  try {
    const sessionId = req.params.id;
    const points: any[] = [];
    let offset = null;

    do {
      const result = await qdrant.scroll(CONFIG.COLLECTION_NAME, {
        filter: {
          must: [{ key: 'session_id', match: { value: sessionId } }],
        },
        limit: 250,
        offset,
        with_payload: true,
      });

      points.push(...result.points.map((p) => p.payload));
      offset = result.next_page_offset;
    } while (offset);

    points.sort((a, b) => (a.step_index || 0) - (b.step_index || 0));

    res.json(points);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`[Web Dashboard] Running at http://0.0.0.0:${PORT}`);
});
