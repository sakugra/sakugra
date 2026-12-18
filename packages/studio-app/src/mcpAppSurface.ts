/**
 * Default MCP tool list builder for the attached Sakugra Atelier tab (`ui://sakugra/atelier.html`).
 *
 * Keeps the 7 plain-English verbs as the only model-visible tools while exposing internal UI helper
 * tools strictly with `_meta: { ui: { visibility: ['app'] } }` so MCP App hosts let the side pane
 * call them without cluttering the model's tool list.
 */
import type { SakugraToolDef } from './mcp.ts';

export interface McpToolWithMeta extends SakugraToolDef {
  _meta?: Record<string, unknown>;
}

/** Internal helper tools called by the `ui://sakugra/atelier.html` iframe. */
export const APP_ONLY_UI_TOOL_NAMES = [
  'sakugra_app_watch',
  'sakugra_app_media',
  'sakugra_app_sessions',
  'sakugra_app_pack_thumbs',
  'sakugra_preview_cartridge',
  'sakugra_plan_idea',
  'sakugra_direct_human_mocap',
  'sakugra_asset_pull_sheet',
  'sakugra_verify_vault',
  'sakugra_motion_audio_plate',
  'sakugra_submit_feedback',
  'sakugra_list_sonic_cartridges',
  'sakugra_compose_score',
  'sakugra_arrange_score',
  'sakugra_render_audio',
  'sakugra_audit_mix',
  'sakugra_explain_sample',
  'sakugra_render_music_video',
] as const;

const APP_ONLY_SET: ReadonlySet<string> = new Set(APP_ONLY_UI_TOOL_NAMES);

/** Build the default `tools/list` payload: 7 model-visible human verbs + app-only iframe helpers. */
export function buildDefaultMcpTools<T extends McpToolWithMeta>(
  humanTools: readonly T[],
  pluginTools: readonly T[],
): readonly McpToolWithMeta[] {
  const byName = new Map<string, T>(pluginTools.map((t) => [t.name, t]));
  const appHelpers: McpToolWithMeta[] = [];
  for (const name of APP_ONLY_UI_TOOL_NAMES) {
    const tool = byName.get(name);
    if (!tool) continue;
    appHelpers.push({
      ...tool,
      _meta: { ui: { visibility: ['app'] } },
    });
  }
  return [...humanTools, ...appHelpers];
}

/** True when a tool is visible to the LLM (not restricted solely to `['app']`). */
export function isModelVisibleTool(tool: { _meta?: Record<string, unknown> }): boolean {
  const ui = tool._meta?.ui as { visibility?: unknown } | undefined;
  const vis = ui?.visibility;
  if (!Array.isArray(vis) || vis.length === 0) return true;
  return vis.includes('model');
}

/** True when a tool is strictly app-only (`visibility: ['app']`). */
export function isAppOnlyTool(tool: { name?: string; _meta?: Record<string, unknown> }): boolean {
  const ui = tool._meta?.ui as { visibility?: unknown } | undefined;
  const vis = ui?.visibility;
  return Array.isArray(vis) && vis.length === 1 && vis[0] === 'app' && (!tool.name || APP_ONLY_SET.has(tool.name));
}
