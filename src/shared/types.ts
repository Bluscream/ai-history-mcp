export interface AIHistoryPoint {
  id: string; // UUID or deterministic hash
  vector?: number[];
  payload: {
    session_id: string;
    provider: 'claude_code' | 'antigravity_cli' | 'antigravity_ide' | 'windsurf' | 'vscode_zoo' | 'codex' | 'opencode' | string;
    hostname: string;
    project_path: string;
    role: 'user' | 'assistant' | 'system' | 'tool_result';
    content: string;
    tool_name?: string;
    arguments?: Record<string, any>;
    output?: string;
    tokens_used?: number;
    step_index: number;
    created_at: string; // ISO 8601 string
    updated_at?: string;
  };
}

export interface OffsetStoreData {
  [filePath: string]: {
    lastByteOffset: number;
    lastMtimeMs: number;
    lastIngestedAt: string;
  };
}
