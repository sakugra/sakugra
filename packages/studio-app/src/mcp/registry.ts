import { resolveStyleCartridge } from '@sakugra/contracts';
import { SAKUGRA_MCP_TOOLS, callSakugraTool } from '../mcp.ts';
import { HUMAN_MCP_TOOLS, runHumanVerb } from '../humanMcpVerbs.ts';
import { APP_ONLY_UI_TOOL_NAMES } from '../mcpAppSurface.ts';
import { dispatchMcpMusicTool, isMusicMcpTool } from '../mcpMusicTools.ts';
import { studioJson } from '../mcpPluginHandlers.ts';
import { NATIVE_TOOLS, type SakugraToolDef } from '../mcpPluginTools.ts';
import { makeError, type McpToolResult, type ToolCallContext } from '../mcpToolsSpec.ts';
import { GLB_SPRITE_TOOL } from '../glbSpriteMcp.ts';
import { PREVIEW_SUBJECTS } from '../mcpPreviewSprites.ts';
import { FILM_TOOLS } from './filmTools.ts';
import { nativeHandlers } from './nativeHandlers.ts';
import { finishArtifactTool } from './receiptMiddleware.ts';
import { isArgumentObject, validateArgs } from './validateArgs.ts';

export type ToolSurface = 'model' | 'app' | 'power';
type ToolHandler = (args: Record<string, unknown>, ctx: ToolCallContext) => McpToolResult | Promise<McpToolResult>;

export interface RegisteredTool {
  readonly name: string;
  readonly description: string;
  readonly schema: SakugraToolDef['inputSchema'];
  readonly outputSchema?: SakugraToolDef['outputSchema'];
  readonly tier: 'free_core' | 'pro_studio';
  readonly surfaces: readonly ToolSurface[];
  readonly aliases?: readonly string[];
  readonly mirror?: boolean | ((args: Record<string, unknown>, result: McpToolResult) => boolean);
  readonly _meta?: Record<string, unknown>;
  readonly handler: ToolHandler;
}

export function defineTool(tool: RegisteredTool): RegisteredTool {
  return tool;
}

const mirrorNative = new Set([
  'sakugra_compose_poster', 'sakugra_preview_cartridge', 'sakugra_sculpt_prop',
  'sakugra_import_mesh', 'sakugra_render_xray_showcase', GLB_SPRITE_TOOL,
]);
const nativeListings = new Map(NATIVE_TOOLS.map((tool) => [tool.name, tool]));
const native = NATIVE_TOOLS.map(({ inputSchema, ...tool }) => defineTool({
  ...tool,
  schema: inputSchema,
  tier: 'pro_studio',
  surfaces: APP_ONLY_UI_TOOL_NAMES.some((name) => name === tool.name) ? ['power', 'app'] : ['power'],
  mirror: tool.name === 'sakugra_direct'
    ? (args, result) => args.subject !== undefined && (result.structured.studio as { live?: boolean } | undefined)?.live === true
    : mirrorNative.has(tool.name),
  handler: isMusicMcpTool(tool.name) ? (args, ctx) => dispatchMcpMusicTool(tool.name, args, ctx) : nativeHandlers[tool.name],
}));

const legacy = SAKUGRA_MCP_TOOLS.map(({ name, inputSchema, ...tool }) => {
  const canonical = `sakugra_${name.slice('cf_'.length)}`;
  return defineTool({
    ...tool,
    name: canonical,
    schema: inputSchema,
    tier: 'free_core',
    surfaces: native.some((entry) => entry.name === canonical) ? [] : ['power'],
    aliases: [name],
    mirror: name === 'cf_bake_sprite' || name === 'cf_render_portrait',
    handler: (args, ctx) => callSakugraTool(name, args, ctx),
  });
});

const tools = new Map<string, RegisteredTool>();
const aliases = new Map<string, RegisteredTool>();
for (const tool of [
  ...HUMAN_MCP_TOOLS.map(({ inputSchema, ...tool }) => defineTool({
    ...tool,
    schema: inputSchema,
    tier: 'free_core',
    surfaces: ['model', 'app'],
    handler: (args, ctx) => runHumanVerb(tool.name, args, {
      ctx,
      dispatch: (name, nextArgs) => callSakugraPluginTool(name, nextArgs, ctx),
      studioJson: (path, body) => studioJson(ctx, path, body),
    }),
  })),
  ...native, ...FILM_TOOLS, ...legacy,
]) {
  if (!tool.handler) throw new Error(`Missing MCP handler for ${tool.name}`);
  if (tool.surfaces.length) {
    if (tools.has(tool.name) || aliases.has(tool.name)) throw new Error(`Duplicate MCP tool ${tool.name}`);
    tools.set(tool.name, tool);
  }
  for (const alias of tool.aliases ?? []) {
    if (tools.has(alias) || aliases.has(alias)) throw new Error(`Duplicate MCP alias ${alias}`);
    aliases.set(alias, tool);
  }
}

function listing(tool: RegisteredTool, app = false): SakugraToolDef {
  if (!app) {
    const nativeListing = nativeListings.get(tool.name);
    if (nativeListing) return nativeListing;
  }
  const { name, description, schema: inputSchema, outputSchema, _meta } = tool;
  const meta = app ? { ..._meta, ui: { ...(_meta?.ui as object), visibility: ['app'] } } : _meta;
  return { name, description, inputSchema, ...(outputSchema ? { outputSchema } : {}), ...(meta ? { _meta: meta } : {}) };
}

export function listTools(surface: ToolSurface): readonly SakugraToolDef[] {
  const view = [...tools.values()].filter((tool) => tool.surfaces.includes(surface));
  if (surface !== 'app') return view.map((tool) => listing(tool));
  return view.map((tool) => listing(tool, !tool.surfaces.includes('model')));
}

const appListings = new Map(listTools('app').map((tool) => [tool.name, tool]));
export const DEFAULT_MCP_TOOLS = [...listTools('model'), ...APP_ONLY_UI_TOOL_NAMES.flatMap((name) => {
  const tool = appListings.get(name);
  return tool ? [tool] : [];
})];
export const SAKUGRA_PLUGIN_TOOLS = listTools('power');
export const MIRRORED_TOOLS: ReadonlySet<string> = new Set(
  [...tools, ...aliases].filter(([, tool]) => tool.mirror === true).map(([name]) => name),
);

function normalizeCompatibilityArgs(name: string, args: Record<string, unknown>): Record<string, unknown> {
  if (name === 'sakugra_preview_cartridge') {
    const { cartridgeId, subject } = args;
    const canonical = typeof cartridgeId === 'string' ? resolveStyleCartridge(cartridgeId)?.id : undefined;
    const fallback = typeof subject === 'string' && !PREVIEW_SUBJECTS.some((known) => known === subject);
    return { ...args, ...(canonical ? { cartridgeId: canonical } : {}), ...(fallback ? { subject: 'kitsune' } : {}) };
  }
  if (name === 'sakugra_compose_poster' && args.subject === 'zeus_bust') return { ...args, subject: 'founder_bust' };
  return args;
}

export async function callSakugraPluginTool(name: string, rawArgs: unknown = {}, ctx: ToolCallContext = {}): Promise<McpToolResult> {
  const tool = tools.get(name) ?? aliases.get(name);
  if (!tool) return makeError(`Unknown tool: ${name}`);
  try {
    if (!isArgumentObject(rawArgs)) return makeError('arguments must be an object');
    const args = normalizeCompatibilityArgs(tool.name, rawArgs);
    const problem = validateArgs(tool.schema, args);
    if (problem) return makeError(problem);
    const result = await tool.handler(args, ctx);
    const mirror = typeof tool.mirror === 'function' ? tool.mirror(args, result) : tool.mirror === true;
    return finishArtifactTool(name, args, result, ctx, mirror);
  } catch (error) {
    return makeError(error instanceof Error ? error.message : String(error));
  }
}
