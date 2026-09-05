import fs from 'fs';
import path from 'path';
import os from 'os';
import readline from 'readline';

export interface AntigravityLocalArgs {
  action?: 'list' | 'search' | 'get' | 'recover' | 'artifacts';
  query?: string;
  session_id?: string;
  project_path?: string;
  artifact_name?: string;
  source?: 'ide' | 'cli' | 'both';
  limit?: number;
  offset?: number;
  tail?: number;
  step_index?: number;
  filter?: 'user' | 'assistant' | 'tools' | 'all';
  include_content?: boolean;
  include_full?: boolean;
}

interface SessionSummary {
  session_id: string;
  source: 'ide' | 'cli';
  dir_path: string;
  transcript_path: string;
  created_at: string;
  last_modified: string;
  size_bytes: number;
  first_prompt?: string;
  last_prompt?: string;
  total_user_messages?: number;
  artifacts?: ArtifactInfo[];
}

function getBrainRoots(source: 'ide' | 'cli' | 'both' = 'both'): { root: string; type: 'ide' | 'cli' }[] {
  const home = os.homedir();
  const roots: { root: string; type: 'ide' | 'cli' }[] = [];

  if (source === 'ide' || source === 'both') {
    const idePath = path.join(home, '.gemini/antigravity-ide/brain');
    if (fs.existsSync(idePath)) {
      roots.push({ root: idePath, type: 'ide' });
    }
  }

  if (source === 'cli' || source === 'both') {
    const cliPath = path.join(home, '.gemini/antigravity/brain');
    if (fs.existsSync(cliPath)) {
      roots.push({ root: cliPath, type: 'cli' });
    }
  }

  return roots;
}

function extractFirstAndLastUserMessage(transcriptPath: string): { first?: string; last?: string; totalUser: number } {
  if (!fs.existsSync(transcriptPath)) return { totalUser: 0 };

  try {
    const content = fs.readFileSync(transcriptPath, 'utf-8');
    const lines = content.split('\n');
    let first: string | undefined;
    let last: string | undefined;
    let totalUser = 0;

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item.type === 'USER_INPUT') {
          totalUser++;
          let text = typeof item.content === 'string' ? item.content : JSON.stringify(item.content || {});
          if (text.includes('<USER_REQUEST>')) {
            text = text.split('<USER_REQUEST>')[1].split('</USER_REQUEST>')[0].trim();
          }
          if (!first) {
            first = text;
          }
          last = text;
        }
      } catch {
        // Skip malformed line
      }
    }

    return { first, last, totalUser };
  } catch {
    return { totalUser: 0 };
  }
}

export interface FileInfo {
  path: string;
  name?: string;
  size_bytes: number;
  created_at: string;
  last_modified: string;
}

export interface ArtifactInfo extends FileInfo {
  name: string;
}

export function getFileInfo(filePath: string): FileInfo | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    return {
      path: filePath,
      name: path.basename(filePath),
      size_bytes: stat.size,
      created_at: new Date(stat.birthtimeMs || stat.ctimeMs).toISOString(),
      last_modified: new Date(stat.mtimeMs).toISOString(),
    };
  } catch {
    return null;
  }
}

function listArtifactFiles(sessionDir: string): ArtifactInfo[] {
  if (!fs.existsSync(sessionDir)) return [];
  try {
    const entries = fs.readdirSync(sessionDir, { withFileTypes: true });
    const result: ArtifactInfo[] = [];
    for (const e of entries) {
      if (e.isFile() && !e.name.startsWith('.')) {
        const fullPath = path.join(sessionDir, e.name);
        const info = getFileInfo(fullPath);
        if (info) {
          result.push({
            ...info,
            name: e.name,
          });
        }
      }
    }
    return result;
  } catch {
    return [];
  }
}

export async function antigravityLocal(args: AntigravityLocalArgs) {
  const action = args.action || (args.session_id ? 'get' : args.query ? 'search' : 'list');
  const source = args.source || 'both';
  const limit = typeof args.limit === 'number' ? Math.max(1, args.limit) : 20;
  const roots = getBrainRoots(source);

  if (action === 'get' || action === 'recover') {
    if (!args.session_id) {
      throw new Error("Parameter 'session_id' is required for action '" + action + "'.");
    }

    // Locate session directory across brain roots
    let foundDir: string | null = null;
    let foundType: 'ide' | 'cli' = 'ide';

    for (const r of roots) {
      const target = path.join(r.root, args.session_id);
      if (fs.existsSync(target)) {
        foundDir = target;
        foundType = r.type;
        break;
      }
    }

    if (!foundDir) {
      throw new Error(`Antigravity session '${args.session_id}' not found in local brain storage.`);
    }

    const transcriptCompact = path.join(foundDir, '.system_generated', 'logs', 'transcript.jsonl');
    const transcriptFull = path.join(foundDir, '.system_generated', 'logs', 'transcript_full.jsonl');
    const targetTranscript = (args.include_full && fs.existsSync(transcriptFull)) ? transcriptFull : transcriptCompact;

    const artifacts = listArtifactFiles(foundDir);
    const messages: any[] = [];

    if (fs.existsSync(targetTranscript)) {
      const fileStream = fs.createReadStream(targetTranscript);
      const rl = readline.createInterface({
        input: fileStream,
        crlfDelay: Infinity,
      });

      let idx = 0;
      for await (const line of rl) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          idx++;
          const stepIdx = parsed.step_index ?? idx;

          if (typeof args.step_index === 'number' && stepIdx !== args.step_index) {
            continue;
          }

          if (parsed.type === 'USER_INPUT') {
            if (args.filter && args.filter !== 'user') {
              continue;
            }
            let userReq = typeof parsed.content === 'string' ? parsed.content : '';
            if (userReq.includes('<USER_REQUEST>')) {
              userReq = userReq.split('<USER_REQUEST>')[1].split('</USER_REQUEST>')[0].trim();
            }
            messages.push({
              step_index: stepIdx,
              type: 'USER_INPUT',
              created_at: parsed.created_at,
              request: userReq || parsed.content,
            });
          } else if (parsed.type === 'PLANNER_RESPONSE') {
            if (args.filter && args.filter !== 'assistant' && args.filter !== 'tools') {
              continue;
            }
            const toolCalls = parsed.tool_calls || [];
            if (args.filter === 'tools' && toolCalls.length === 0) {
              continue;
            }
            const msgObj: any = {
              step_index: stepIdx,
              type: 'PLANNER_RESPONSE',
              status: parsed.status,
              created_at: parsed.created_at,
              tool_calls: toolCalls.map((tc: any) => ({
                tool: tc.tool || tc.name,
                summary: tc.toolSummary || tc.arguments?.toolSummary,
                file: tc.arguments?.TargetFile || tc.arguments?.AbsolutePath || tc.arguments?.CommandLine,
              })),
            };
            if (args.include_content || !toolCalls.length) {
              msgObj.content = parsed.content;
            } else {
              msgObj.has_content = !!parsed.content;
            }
            messages.push(msgObj);
          }
        } catch {
          // ignore corrupted/partial line
        }
      }
    }

    const dirStat = fs.statSync(foundDir);

    let slicedMessages = messages;
    if (action === 'get') {
      if (args.tail && args.tail > 0) {
        slicedMessages = messages.slice(-args.tail);
      } else {
        const offset = args.offset || 0;
        slicedMessages = messages.slice(offset, offset + limit);
      }
    }

    return {
      session_id: args.session_id,
      source: foundType,
      directory: {
        path: foundDir,
        created_at: new Date(dirStat.birthtimeMs || dirStat.ctimeMs).toISOString(),
        last_modified: new Date(dirStat.mtimeMs).toISOString(),
      },
      transcript_file: getFileInfo(targetTranscript),
      total_recorded_steps: messages.length,
      artifacts,
      recovery_help: {
        implementation_plan: getFileInfo(path.join(foundDir, 'implementation_plan.md')),
        walkthrough: getFileInfo(path.join(foundDir, 'walkthrough.md')),
        transcript_jsonl: getFileInfo(transcriptCompact),
      },
      messages: slicedMessages,
    };
  }

  if (action === 'artifacts') {
    if (!args.session_id) {
      throw new Error("Parameter 'session_id' is required for action 'artifacts'.");
    }

    for (const r of roots) {
      const target = path.join(r.root, args.session_id);
      if (fs.existsSync(target)) {
        const artifacts = listArtifactFiles(target);

        // If specific artifact requested, return its content with full metadata
        if (args.artifact_name) {
          const match = artifacts.find(
            (a) => a.name.toLowerCase() === args.artifact_name!.toLowerCase()
          );
          if (!match) {
            throw new Error(
              `Artifact '${args.artifact_name}' not found in session '${args.session_id}'. Available artifacts: ${artifacts.map((a) => a.name).join(', ')}`
            );
          }
          const filePath = path.join(target, match.name);
          const fileInfo = getFileInfo(filePath);
          const content = fs.readFileSync(filePath, 'utf-8');
          return {
            session_id: args.session_id,
            directory: target,
            artifact_name: match.name,
            file_path: filePath,
            created_at: fileInfo?.created_at || match.created_at,
            last_modified: fileInfo?.last_modified || match.last_modified,
            size_bytes: fileInfo?.size_bytes || match.size_bytes,
            content,
          };
        }

        const dirStat = fs.statSync(target);

        // By default, list all artifact file names, sizes, created, modified without dumping raw content
        return {
          session_id: args.session_id,
          directory: {
            path: target,
            created_at: new Date(dirStat.birthtimeMs || dirStat.ctimeMs).toISOString(),
            last_modified: new Date(dirStat.mtimeMs).toISOString(),
          },
          count: artifacts.length,
          artifacts,
          hint: "To view content of a specific artifact, call this tool with { action: 'artifacts', session_id: '" + args.session_id + "', artifact_name: '<name>' }",
        };
      }
    }
    throw new Error(`Session '${args.session_id}' not found.`);
  }

  // action === 'list' || action === 'search'
  const sessions: SessionSummary[] = [];

  for (const r of roots) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(r.root);
    } catch {
      continue;
    }

    for (const entry of entries) {
      const sessionPath = path.join(r.root, entry);
      const transcript = path.join(sessionPath, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(transcript)) continue;

      try {
        const stat = fs.statSync(transcript);
        sessions.push({
          session_id: entry,
          source: r.type,
          dir_path: sessionPath,
          transcript_path: transcript,
          created_at: new Date(stat.birthtimeMs || stat.ctimeMs).toISOString(),
          last_modified: new Date(stat.mtimeMs).toISOString(),
          size_bytes: stat.size,
          artifacts: listArtifactFiles(sessionPath),
        });
      } catch {
        // Skip unreadable
      }
    }
  }

  // Sort newest first
  sessions.sort((a, b) => new Date(b.last_modified).getTime() - new Date(a.last_modified).getTime());

  // Filter or search
  const queryLower = (args.query || '').trim().toLowerCase();
  const projectLower = (args.project_path || '').trim().toLowerCase();

  const matched: SessionSummary[] = [];

  for (const sess of sessions) {
    if (projectLower) {
      try {
        const sample = fs.readFileSync(sess.transcript_path, 'utf-8');
        if (!sample.toLowerCase().includes(projectLower)) {
          continue;
        }
      } catch {
        continue;
      }
    }

    if (queryLower) {
      try {
        const sample = fs.readFileSync(sess.transcript_path, 'utf-8');
        if (!sample.toLowerCase().includes(queryLower)) {
          continue;
        }
      } catch {
        continue;
      }
    }

    // Populate user prompts for matched results
    const info = extractFirstAndLastUserMessage(sess.transcript_path);
    sess.first_prompt = info.first;
    sess.last_prompt = info.last;
    sess.total_user_messages = info.totalUser;

    matched.push(sess);
    if (matched.length >= limit) {
      break;
    }
  }

  return {
    total_scanned: sessions.length,
    matches_count: matched.length,
    results: matched,
  };
}
