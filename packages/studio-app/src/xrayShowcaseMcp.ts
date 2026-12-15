/**
 * `sakugra_render_xray_showcase` (Node): the X-Ray split-screen showcase (engine X-ray beside the finished
 * output) for any of the 3 formats, with the interactive Studio overrides. Returns the hero PNG and a Zero-AI
 * receipt; `renderMp4` also writes the 60fps MP4, mastered 48 kHz WAV, 12x crop, `.xray.json` and
 * `provenance.json` under `<exportRoot>/_renders/<slug>/`. Pushes the spec to an open Studio (`xray_apply`).
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { STYLE_CARTRIDGES, encodePng, sha256Hex } from '@sakugra/contracts';
import type { McpToolResult } from './mcpToolsSpec.ts';
import type { StudioTargetFn, StudioToolContext } from './studioToolContext.ts';
import { DEFAULT_EXPORT_ROOT } from './server/proc.ts';
import { XRAY_ACTION_STATES, XRAY_FORMATS, totalFrames, xraySpecFromInput, type XrayFrameTelemetry, type XrayShowcaseSpec } from './xrayShowcase/types.ts';

export const XRAY_TOOL = 'sakugra_render_xray_showcase';

export const XRAY_MCP_TOOLS: readonly { name: string; description: string; inputSchema: Record<string, unknown> }[] = [
  {
    name: XRAY_TOOL,
    description:
      'Render the Sakugra X-Ray / Exploded Pass showcase: the engine X-ray (3D rig, exploded G-buffer plates, SDF strokes or portal paths + S2 audio envelope) split-screen beside the finished output. Formats: sprite_arena_8dir (8-dir action arena), web_live_drawn (<15 KB live-drawn site), cinema_portal_audio (60fps portal cascade). Overrides lock the Style Cartridge, action state, camera direction and hit/hurtbox overlay. Returns a hero PNG + Zero-AI receipt; renderMp4 also writes the 60fps MP4, mastered 48 kHz WAV, 12x crop, .xray.json and provenance.json. Pushes the spec to an open Sakugra Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: [...XRAY_FORMATS], default: 'sprite_arena_8dir' },
        aspect: { type: 'string', enum: ['16:9', '9:16'], default: '16:9' },
        width: { type: 'integer', minimum: 320, maximum: 3840 },
        height: { type: 'integer', minimum: 320, maximum: 3840 },
        fps: { type: 'integer', minimum: 1, maximum: 120 },
        durationSec: { type: 'number', exclusiveMinimum: 0, maximum: 120 },
        slug: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,63}$' },
        prompt: { type: 'string', maxLength: 400 },
        cartridgeOverride: { type: 'string', enum: STYLE_CARTRIDGES.map((c) => c.id), description: 'Lock the output Style Cartridge (else the showcase hot-swap).' },
        stateOverride: { type: 'string', enum: [...XRAY_ACTION_STATES], description: 'sprite_arena_8dir: loop this one action state.' },
        dirOverride: { type: 'integer', minimum: 0, maximum: 7, description: 'sprite_arena_8dir: lock the camera direction (0 S, 1 SE, 2 E, 3 NE, 4 N, 5 NW, 6 W, 7 SW).' },
        forceBoxes: { type: 'boolean', description: 'sprite_arena_8dir: draw hurtbox / hitbox / socket crosshairs on every frame.' },
        frameIndex: { type: 'integer', minimum: 0, description: 'Hero frame (default 72% of the clip, the climax).' },
        renderMp4: { type: 'boolean', default: false },
        pushToStudio: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
];

function result(structured: Record<string, unknown>, text: string, png: Uint8Array): McpToolResult {
  return { content: [{ type: 'text', text }, { type: 'image', mimeType: 'image/png', data: Buffer.from(png).toString('base64') }], structured };
}

function failure(error: string): McpToolResult {
  return { isError: true, structured: { ok: false, error }, content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }] };
}

/** POST `{ spec }` to a live Studio's loopback `/api/xray/apply`; never throws, gives up after 1.5 s. */
export async function pushXraySpecToStudio(spec: XrayShowcaseSpec, target: StudioTargetFn): Promise<{ ok: boolean; detail: string }> {
  try {
    const t = target();
    if (!t) return { ok: false, detail: 'no live studio' };
    const signal = AbortSignal.timeout(1500);
    let token = t.token;
    if (!token) {
      const s = (await (await fetch(`${t.url}api/session`, { signal })).json()) as { token?: unknown };
      if (typeof s.token !== 'string') return { ok: false, detail: 'studio session has no token' };
      token = s.token;
    }
    const r = await fetch(`${t.url}api/xray/apply`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sakugra-token': token }, body: JSON.stringify({ spec }), signal });
    void r.body?.cancel().catch(() => {});
    return r.ok ? { ok: true, detail: `applied in ${t.url}` } : { ok: false, detail: `studio answered HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, detail: (e as Error).message ?? String(e) };
  }
}

async function renderXrayShowcase(args: Record<string, unknown>, ctx: StudioToolContext, target: StudioTargetFn): Promise<McpToolResult> {
  const { frameIndex, renderMp4, pushToStudio, ...specArgs } = args;
  const spec = xraySpecFromInput(specArgs);
  const N = totalFrames(spec);
  if (frameIndex !== undefined && (typeof frameIndex !== 'number' || !Number.isInteger(frameIndex) || frameIndex < 0)) return failure('frameIndex must be a non-negative integer');
  const heroFrame = Math.min(N - 1, typeof frameIndex === 'number' ? frameIndex : Math.floor(N * 0.72));
  const pushed = pushToStudio === false ? null : pushXraySpecToStudio(spec, target);
  const root = resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT);
  let png: Uint8Array;
  let telemetry: XrayFrameTelemetry;
  let render: Awaited<ReturnType<typeof import('./xrayShowcase/renderShowcaseMp4.ts').renderXrayShowcaseToDir>> | null = null;
  if (renderMp4 === true) {
    // lazy: the ffmpeg exporter and the foley master load only for an MP4
    const { renderXrayShowcaseToDir } = await import('./xrayShowcase/renderShowcaseMp4.ts');
    render = await renderXrayShowcaseToDir(spec, { exportRoot: root, heroFrame });
    png = new Uint8Array(readFileSync(join(root, render.files.hero)));
    telemetry = (JSON.parse(readFileSync(join(root, render.files.json), 'utf8')) as { hero: XrayFrameTelemetry }).hero;
  } else {
    const { renderXrayShowcaseFrame } = await import('./xrayShowcase/formatBWebAndFormatCCinema.ts');
    const f = renderXrayShowcaseFrame(spec, heroFrame);
    png = encodePng(f.width, f.height, f.rgba);
    telemetry = f.telemetry;
  }
  const sha256 = sha256Hex(png);
  const studio = pushed ? await pushed : { ok: false, detail: 'push disabled' };
  const d = telemetry.detail;
  const structured = {
    kind: 'xray_showcase',
    ok: true,
    subject: `X-Ray ${spec.format}`,
    format: spec.format,
    aspect: spec.aspect,
    slug: spec.slug,
    width: spec.width,
    height: spec.height,
    fps: spec.fps,
    frames: N,
    heroFrame,
    cartridgeId: telemetry.cartridgeId,
    ...(typeof d.state === 'string' ? { state: d.state } : {}),
    sha256,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
    telemetry,
    render,
    studio,
    spec,
  };
  const text = [
    `X-Ray ${spec.format} ${spec.width}x${spec.height} @ ${spec.fps} fps, hero frame ${heroFrame}/${N} · ${telemetry.cartridgeId} · sha256 ${sha256} · 0 AI pixels`,
    render ? `Rendered ${render.files.mp4} + ${render.files.wav} (${render.integratedLufs.toFixed(1)} LUFS, ${render.truePeakDbTp.toFixed(1)} dBTP) + ${render.files.provenance}` : 'Pass renderMp4: true for the 60fps MP4 + mastered WAV.',
    `Studio: ${studio.detail}`,
  ].join('\n');
  return result(structured, text, png);
}

/** Dispatch for the plugin server (`target` = its loopback Studio discovery). */
export async function runXrayMcpTool(name: string, args: Record<string, unknown>, ctx: StudioToolContext, target: StudioTargetFn): Promise<McpToolResult> {
  try {
    if (name === XRAY_TOOL) return await renderXrayShowcase(args, ctx, target);
    return failure(`unknown x-ray tool ${name}`);
  } catch (e) {
    return failure((e as Error).message ?? String(e));
  }
}
