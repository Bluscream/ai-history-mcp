import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { searchChats } from './tools/searchChats.js';
import { searchActions } from './tools/searchActions.js';
import { getIngestionStats } from './tools/getIngestionStats.js';
import { antigravityLocal } from './tools/antigravityLocal.js';
import { CONFIG } from '../shared/config.js';

const server = new Server(
  {
    name: 'ai-history-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'search_ai_chats',
        description: 'Search past AI chat sessions and message history stored in Qdrant',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Text or keyword to search within chat content' },
            provider: { type: 'string', description: 'Filter by provider (e.g. claude_code, antigravity_ide, antigravity_cli)' },
            session_id: { type: 'string', description: 'Filter by specific session ID' },
            limit: { type: 'number', description: 'Maximum results to return (default 20)' },
          },
        },
      },
      {
        name: 'search_ai_actions',
        description: 'Search tool invocations and workspace actions executed by AI agents',
        inputSchema: {
          type: 'object',
          properties: {
            tool_name: { type: 'string', description: 'Filter by tool name (e.g. bash, replace_file_content, edit_file)' },
            limit: { type: 'number', description: 'Maximum results to return (default 20)' },
          },
        },
      },
      {
        name: 'antigravity-local',
        description:
          'Directly search, inspect, recover, and read local Antigravity brain sessions, transcripts, implementation plans, and artifacts from disk (~/.gemini/antigravity-ide/brain/ and ~/.gemini/antigravity/brain/). Bypasses external vector databases for 100% reliable local recovery.',
        inputSchema: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['list', 'search', 'get', 'recover', 'artifacts'],
              description:
                "'list' (recent sessions), 'search' (keyword/project query), 'get' (inspect conversation messages), 'recover' (extract all prompts, tool actions, and artifact recovery paths), 'artifacts' (list artifact file names and sizes, or view specific file content when artifact_name is provided)",
            },
            query: { type: 'string', description: 'Keyword or phrase to search within local transcripts' },
            session_id: { type: 'string', description: 'Conversation / session UUID to inspect or recover' },
            project_path: { type: 'string', description: 'Filter sessions referencing a specific project directory (e.g. Projects/lvr)' },
            artifact_name: { type: 'string', description: "Specific artifact file name to view when action is 'artifacts' (e.g. 'walkthrough.md', 'implementation_plan.md')" },
            source: { type: 'string', enum: ['ide', 'cli', 'both'], description: 'Search IDE brain, CLI brain, or both (default: both)' },
            limit: { type: 'number', description: 'Maximum number of items to return (default 20)' },
            offset: { type: 'number', description: 'Offset for pagination in message inspection' },
            tail: { type: 'number', description: 'Return the last N messages from the session (e.g. tail: 10)' },
            step_index: { type: 'number', description: 'Filter or fetch a specific step index' },
            filter: { type: 'string', enum: ['user', 'assistant', 'tools', 'all'], description: 'Filter messages by type: only user inputs, only assistant replies, or only steps with tool calls' },
            include_content: { type: 'boolean', description: 'Include full assistant text content even when tool calls are present' },
            include_full: { type: 'boolean', description: 'Use untruncated transcript_full.jsonl instead of transcript.jsonl' },
          },
        },
      },
      {
        name: 'get_ingestion_stats',
        description: 'Get Qdrant collection point counts and health status',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === 'search_ai_chats') {
      const results = await searchChats(
        args?.query as string,
        args?.provider as string,
        args?.session_id as string,
        (args?.limit as number) || 20
      );
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }

    if (name === 'search_ai_actions') {
      const results = await searchActions(args?.tool_name as string, (args?.limit as number) || 20);
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }

    if (name === 'antigravity-local') {
      const results = await antigravityLocal(args as any);
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }

    if (name === 'get_ingestion_stats') {
      const stats = await getIngestionStats();
      return { content: [{ type: 'text', text: JSON.stringify(stats, null, 2) }] };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err: any) {
    return {
      content: [{ type: 'text', text: `Error executing tool '${name}': ${err.message}` }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[MCP Server] AI History MCP Server running over stdio.');
}

main().catch((err) => {
  console.error('[MCP Server] Fatal error:', err);
  process.exit(1);
});
