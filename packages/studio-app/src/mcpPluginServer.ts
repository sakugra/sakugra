/** JSON-RPC transport for the Sakugra Atelier MCP plugin. */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SAKUGRA_MCP_INSTRUCTIONS, SAKUGRA_MCP_PROMPTS, getSakugraPrompt } from './director/llmPromptPlaybook.ts';
import { HUMAN_MCP_TOOLS } from './humanMcpVerbs.ts';
import { SAKUGRA_APP_MIME_TYPE, SAKUGRA_APP_RESOURCE_URI, renderSakugraMcpAppHtml } from './mcpAppHtml.ts';
import { APP_RESOURCE_META, SAKUGRA_SERVER_INFO, SUPPORTED_PROTOCOL_VERSIONS, type SakugraToolDef } from './mcpPluginTools.ts';
import { COACH_RESOURCE_TEMPLATE, readSessionCoach } from './mcp/coachResource.ts';
import { DEFAULT_MCP_TOOLS, SAKUGRA_PLUGIN_TOOLS, listTools, callSakugraPluginTool } from './mcp/registry.ts';
import {
  broadcastMcpRenderToStudio,
  mcpRenderEventFor,
  startNewlineJsonRpcServer,
  studioMirrorTarget,
  type JsonRpcRequest,
  type McpRenderEvent,
  type ToolCallContext,
} from './mcpToolsSpec.ts';

export { HUMAN_MCP_TOOLS, broadcastMcpRenderToStudio, mcpRenderEventFor, studioMirrorTarget, type McpRenderEvent, type ToolCallContext };
export { SAKUGRA_PLUGIN_TOOLS, SAKUGRA_SERVER_INFO, callSakugraPluginTool, listTools, type SakugraToolDef };
export { MIRRORED_TOOLS } from './mcp/registry.ts';

/** Handle one JSON-RPC 2.0 MCP message; returns the response (or `null` for notifications). */
export async function handleSakugraPluginJsonRpc(
  msg: JsonRpcRequest,
  ctx: ToolCallContext = {},
): Promise<Record<string, unknown> | null> {
  const id = msg.id ?? null;
  const method = msg.method ?? '';
  const ok = (res: Record<string, unknown>): Record<string, unknown> => ({ jsonrpc: '2.0', id, result: res });
  const err = (code: number, message: string): Record<string, unknown> => ({ jsonrpc: '2.0', id, error: { code, message } });

  if (method.startsWith('notifications/')) return null;

  switch (method) {
    case 'initialize': {
      const requested = String(msg.params?.protocolVersion ?? '');
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1];
      return ok({ protocolVersion, capabilities: { tools: {}, resources: {}, prompts: { listChanged: false } }, serverInfo: { ...SAKUGRA_SERVER_INFO }, instructions: SAKUGRA_MCP_INSTRUCTIONS });
    }
    case 'prompts/list':
      return ok({ prompts: SAKUGRA_MCP_PROMPTS });
    case 'prompts/get': {
      const name = String(msg.params?.name ?? '');
      const p = getSakugraPrompt(name, msg.params?.arguments);
      return p ? ok(p) : err(-32602, `Unknown prompt or missing required argument: ${name.slice(0, 80)}`);
    }
    case 'ping':
      return ok({});
    case 'tools/list': {
      const surface = msg.params?.surface ?? process.env.SAKUGRA_MCP_SURFACE;
      if (surface === 'model' || surface === 'app' || surface === 'power') return ok({ tools: listTools(surface) });
      if (surface === 'full') return ok({ tools: SAKUGRA_PLUGIN_TOOLS });
      if (msg.params?.surface !== undefined) return err(-32602, 'surface must be model, app, or power');
      return ok({ tools: DEFAULT_MCP_TOOLS });
    }
    case 'tools/call': {
      const res = await callSakugraPluginTool(
        String(msg.params?.name ?? ''),
        msg.params?.arguments,
        ctx,
      );
      return ok({ content: res.content, structuredContent: res.structured, isError: res.isError === true });
    }
    case 'resources/list':
      return ok({
        resources: [
          {
            uri: SAKUGRA_APP_RESOURCE_URI,
            name: 'sakugra-atelier',
            title: 'Sakugra Atelier',
            description: 'Interactive Sakugra Co-Director MCP App (SEP-1865).',
            mimeType: SAKUGRA_APP_MIME_TYPE,
            _meta: APP_RESOURCE_META,
          },
        ],
      });
    case 'resources/templates/list':
      return ok({ resourceTemplates: [COACH_RESOURCE_TEMPLATE] });
    case 'resources/read': {
      const uri = String(msg.params?.uri ?? '');
      if (uri !== SAKUGRA_APP_RESOURCE_URI) {
        const coach = readSessionCoach(uri);
        return coach ? ok({ contents: [coach] }) : err(-32002, `Resource not found: ${uri}`);
      }
      return ok({ contents: [{ uri, mimeType: SAKUGRA_APP_MIME_TYPE, text: renderSakugraMcpAppHtml(), _meta: APP_RESOURCE_META }] });
    }
    default:
      if (msg.id === undefined) return null;
      return err(-32601, `Method not found: ${method}`);
  }
}

/** Start a newline-delimited JSON-RPC 2.0 MCP server on stdin/stdout. */
export function startSakugraPluginStdioServer(ctx: ToolCallContext = {}): void {
  startNewlineJsonRpcServer((msg) => handleSakugraPluginJsonRpc(msg, ctx));
}

function isMain(): boolean {
  // The name check keeps a bundle that inlines this module (sakugra-studio.mjs) from auto-starting stdio.
  if (!process.argv[1] || !/mcpPluginServer\.[cm]?[jt]s$/.test(process.argv[1])) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) startSakugraPluginStdioServer();
