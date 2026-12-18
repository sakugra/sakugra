/**
 * Sakugra Atelier MCP tool specs + shared plumbing (split out of `mcp.ts` and `mcpPluginServer.ts` to keep each file < 30 KB).
 *
 * - `SAKUGRA_MCP_TOOLS`: JSON Schema definitions of the `cf_*` control-plane tools (identifier kept for import compatibility).
 * - Live Studio session discovery, `/api/ws` push (`X-Sakugra-Token`), and HTTP `/api/mcp-mirror` live mirror.
 * - Shared MCP JSON-RPC 2.0 + stdio framing helpers, bake helper, and result helpers.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { dirname, join } from 'node:path';
import {
  FrameSceneBuilder,
  PALETTES,
  RAMP_SPECS,
  SCHEMA_VERSION,
  paletteRgb,
  sha256Hex,
  standardCamera,
  verifyProvenanceReceipt,
  type SakugraProvenanceReceipt,
  type WeaponSpec,
} from '@sakugra/contracts';
import { renderSheet } from '@sakugra/pixel-renderer';
import {
  STATE_SPECS,
  WEAPONS,
  appendCharacter,
  castExtras,
  clipWeaponScale,
  gameplayClip,
  poseTrack,
  presetScale,
  stateCell,
  type GameplayState,
  type WeaponId,
} from '@sakugra/rig-core';
import { getCastPreset, restPoseClip } from './adapters/castPresets.ts';
import { DEFAULT_LOOK, getLook } from './adapters/looks.ts';
import { compileSemanticClip, type SemanticClipDoc } from './director/semanticPose.ts';
import { confine } from './server/paths.ts';
import { REPO_ROOT } from './server/proc.ts';
import { encodeWsFrame, encodeWsText } from './server/wsLoopback.ts';

export const DEFAULT_SESSION_FILE = join(REPO_ROOT, '.tools', 'run', 'studio-session.json');

export interface ToolCallContext {
  exportRoot?: string;
  sessionFile?: string;
}

export interface McpContentBlock {
  type: 'text' | 'image' | 'audio';
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface McpToolResult {
  content: McpContentBlock[];
  structured: Record<string, unknown>;
  isError?: boolean;
}

export function readLiveSession(sessionFile = DEFAULT_SESSION_FILE): { port: number; token: string; url: string } | null {
  try {
    if (!existsSync(sessionFile)) return null;
    const raw = JSON.parse(readFileSync(sessionFile, 'utf8')) as { port?: number; token?: string; url?: string };
    if (typeof raw.port === 'number' && typeof raw.token === 'string') {
      return { port: raw.port, token: raw.token, url: raw.url ?? `http://127.0.0.1:${raw.port}/` };
    }
  } catch {
    // ignore stale session file
  }
  return null;
}

export function pushStudioWsMessage(
  port: number,
  token: string,
  message: Record<string, unknown>,
  timeoutMs = 1500,
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (res: { ok: boolean; error?: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(res);
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'ws timeout' }), timeoutMs);

    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path: '/api/ws',
      headers: {
        Host: `127.0.0.1:${port}`,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        'X-Sakugra-Token': token,
      },
    });
    req.on('error', (err) => finish({ ok: false, error: err.message }));
    req.on('response', (res) => {
      res.resume();
      finish({ ok: false, error: `HTTP ${res.statusCode}` });
    });
    req.on('upgrade', (_res, socket, upgradeHead: Buffer) => {
      const onChunk = (chunk: Buffer): void => {
        if (chunk.toString('utf8').includes('"ack"')) {
          socket.end(encodeWsFrame(new Uint8Array(0), 0x8, true));
          finish({ ok: true });
        }
      };
      if (upgradeHead && upgradeHead.length > 0) onChunk(upgradeHead);
      socket.on('data', onChunk);
      socket.write(encodeWsText(JSON.stringify(message), true));
      socket.on('error', (err) => finish({ ok: false, error: err.message }));
    });
    req.end();
  });
}

export function extractCellRgba(sheetRgba: Uint8Array, sheetWidth: number, cellW: number, cellH: number, row: number, col: number): Uint8Array {
  const out = new Uint8Array(cellW * cellH * 4);
  for (let y = 0; y < cellH; y++) {
    const s = ((row * cellH + y) * sheetWidth + col * cellW) * 4;
    out.set(sheetRgba.subarray(s, s + cellW * 4), y * cellW * 4);
  }
  return out;
}

export function makeTextResult(structured: Record<string, unknown>, text?: string, png?: Uint8Array): McpToolResult {
  const content: McpContentBlock[] = [{ type: 'text', text: text ?? JSON.stringify(structured, null, 2) }];
  if (png) content.push({ type: 'image', mimeType: 'image/png', data: Buffer.from(png).toString('base64') });
  return { content, structured };
}

export function makeResult(structured: Record<string, unknown>, pngBytes?: Uint8Array): McpToolResult {
  return makeTextResult(structured, undefined, pngBytes);
}

export function makeError(error: string): McpToolResult {
  return { isError: true, structured: { ok: false, error }, content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }] };
}

export function verifyProvenanceArgs(args: Record<string, unknown>): McpToolResult {
  const receipt = args.receipt as SakugraProvenanceReceipt | undefined;
  if (!receipt || typeof receipt !== 'object' || !receipt.zero_ai_attestation || !Array.isArray(receipt.assets)) {
    return makeError('receipt (SakugraProvenanceReceipt object) is required');
  }
  let files: Record<string, Uint8Array> | undefined;
  if (typeof args.pngBase64 === 'string' && receipt.assets.length > 0) {
    files = { [receipt.assets[0].path]: new Uint8Array(Buffer.from(args.pngBase64, 'base64')) };
  }
  const errors = verifyProvenanceReceipt(receipt, files);
  return makeTextResult({ kind: 'verify', ok: errors.length === 0, errors, tree_sha256: receipt.tree_sha256, bytes_checked: Boolean(files) });
}

export function saveDiagnosticPngIfRequested(exportRoot: string, outRelPath: unknown, pngBytes: Uint8Array): string | null {
  if (typeof outRelPath !== 'string' || outRelPath.length === 0) return null;
  const target = confine(exportRoot, `_diagnostics/${outRelPath}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, pngBytes);
  return target.replace(/\\/g, '/');
}

export function buildBakedSingleOrClip(args: {
  cast?: string;
  state?: string;
  weapon?: string | null;
  look?: string;
  key?: number;
  semanticClip?: SemanticClipDoc;
}) {
  const cast = args.cast ?? 'hero_vagabond';
  const state = args.state ?? 'idle_armed';
  const lookId = args.look ?? DEFAULT_LOOK;
  const lookSpec = getLook(lookId);
  const preset = getCastPreset(cast);
  const ramps = RAMP_SPECS[preset.ramp_spec] ?? RAMP_SPECS.hero;
  const paletteSpec = PALETTES[ramps.palette];
  const rgbBytes = paletteRgb(paletteSpec);
  const paletteTuples: [number, number, number][] = [];
  for (let i = 0; i < rgbBytes.length; i += 3) {
    paletteTuples.push([rgbBytes[i], rgbBytes[i + 1], rgbBytes[i + 2]]);
  }

  const isRest = state === 'rest' && !args.semanticClip;
  let weaponId: WeaponId | null =
    args.weapon !== undefined
      ? (args.weapon as WeaponId | null)
      : !isRest && !args.semanticClip && STATE_SPECS[state as GameplayState]?.armed
        ? 'moon_greatsword'
        : null;
  let weapons: WeaponSpec[] | undefined;
  if (weaponId && WEAPONS[weaponId]) {
    try {
      weapons = WEAPONS[weaponId]({ ramp_spec: preset.ramp_spec, scale: presetScale(preset) });
    } catch {
      weaponId = null;
    }
  }

  const clip = args.semanticClip
    ? compileSemanticClip(args.semanticClip, preset)
    : isRest
      ? restPoseClip(preset)
      : gameplayClip(state as GameplayState, { preset, weapon: weaponId ?? undefined });
  const cell: [number, number] = args.semanticClip
    ? [clip.cell[0], clip.cell[1]]
    : isRest
      ? [preset.cell[0], preset.cell[1]]
      : stateCell(preset, state as GameplayState);
  const track = poseTrack(preset, clip);

  const keysToRender = args.key !== undefined ? [Math.max(0, Math.min(clip.keys.length - 1, args.key))] : clip.keys.map((_, i) => i);
  const scenes = keysToRender.map((k) => {
    const fb = new FrameSceneBuilder(k, clip.keys[k].t_ms);
    appendCharacter(fb, preset, track, track.key_ticks[k], {
      extras: castExtras(preset.id),
      weapons,
      weaponScale: weapons && !isRest && !args.semanticClip && weaponId ? clipWeaponScale(state as GameplayState, weaponId)?.[k] : undefined,
      t_ms: clip.keys[k].t_ms,
      period_ms: clip.period_ms,
    });
    return fb.finish();
  });

  const camera = standardCamera(cell[0], cell[1], preset.metres_per_texel);
  const sheet = renderSheet({
    character: cast,
    anim: state,
    weapon: weaponId,
    weapons: weapons?.map((w) => w.id),
    camera,
    look: lookSpec,
    palette: paletteSpec,
    ramps,
    scenes,
    fps: clip.fps,
    loop: clip.periodic,
    base_tick_ms: clip.base_tick_ms,
    rel_durations: keysToRender.map((k) => clip.keys[k].rel_duration),
    key_flags: keysToRender.map((k) => clip.keys[k].flags),
    seed: 1,
  });
  return { cast, state, lookId, lookSpec, weaponId, weapons, preset, ramps, paletteSpec, paletteTuples, clip, cell, camera, scenes, sheet };
}

export interface SakugraToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export const SAKUGRA_MCP_TOOLS: readonly SakugraToolDef[] = [
  {
    name: 'cf_describe_studio',
    description: 'Describe Sakugra Atelier v2.3.0 presets, weapons, 7 looks, 9 Breakcore FX channels, Cinema 3D Vulkan node/camera/foley capabilities, recipes, and live Studio connection.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'cf_bake_sprite',
    description: 'Bake an 8-direction Sakugra character sheet (or SemanticClipDoc pose) and return hashes, critique findings, and Frame B+ / weapon readability telemetry.',
    inputSchema: {
      type: 'object',
      properties: {
        cast: { type: 'string' },
        state: { type: 'string' },
        weapon: { type: ['string', 'null'] },
        look: { type: 'string' },
        semanticClip: { type: 'object' },
      },
    },
  },
  {
    name: 'cf_render_portrait',
    description: 'Render a zero-AI 3D sculpted character portrait (96x96), Bayer-stippled dialogue bust (180x216), and 8-frame viseme talk strip (224x112) with chiaroscuro telemetry.',
    inputSchema: {
      type: 'object',
      properties: {
        characterPreset: { type: 'string' },
        look: { type: 'string' },
        yawDeg: { type: 'number' },
        pitchDeg: { type: 'number' },
        mocapBlend: { type: 'number' },
        view: { type: 'string', enum: ['bust', 'portrait', 'strip'] },
        cheekHollow: { type: 'number' },
        browVeil: { type: 'number' },
        jawStubble: { type: 'number' },
        outRelPath: { type: 'string' },
      },
    },
  },
  {
    name: 'cf_inspect_texel',
    description: 'Explain the exact sub-pixel coverage, winning part/triangle/stroke, guided occlusion ink, and shading of texel (x, y) in direction row 0..7.',
    inputSchema: {
      type: 'object',
      required: ['x', 'y'],
      properties: {
        cast: { type: 'string' },
        state: { type: 'string' },
        weapon: { type: ['string', 'null'] },
        look: { type: 'string' },
        row: { type: 'integer', minimum: 0, maximum: 7 },
        key: { type: 'integer', minimum: 0 },
        x: { type: 'integer', minimum: 0 },
        y: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'cf_inspect_region',
    description: 'Summarize opaque texels, emission texels, part IDs, and materials inside a rectangular cell region [x, y, width, height].',
    inputSchema: {
      type: 'object',
      properties: {
        cast: { type: 'string' },
        state: { type: 'string' },
        weapon: { type: ['string', 'null'] },
        look: { type: 'string' },
        row: { type: 'integer', minimum: 0, maximum: 7 },
        key: { type: 'integer', minimum: 0 },
        x: { type: 'integer', minimum: 0 },
        y: { type: 'integer', minimum: 0 },
        width: { type: 'integer', minimum: 1 },
        height: { type: 'integer', minimum: 1 },
      },
    },
  },
  {
    name: 'cf_diagnostic_plate',
    description: 'Render a multimodal visual diagnostic PNG (`rulered_2up` at 12x-14x with 8px coordinate ticks & anchors, or `pass_quad` Base Tone|Emission|Normal|PartID).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['rulered_2up', 'pass_quad'] },
        cast: { type: 'string' },
        compareCast: { type: 'string' },
        state: { type: 'string' },
        weapon: { type: ['string', 'null'] },
        look: { type: 'string' },
        compareLook: { type: 'string' },
        row: { type: 'integer', minimum: 0, maximum: 7 },
        compareRow: { type: 'integer', minimum: 0, maximum: 7 },
        key: { type: 'integer', minimum: 0 },
        scale: { type: 'integer', enum: [8, 10, 12, 13, 14] },
        outRelPath: { type: 'string' },
      },
    },
  },
  {
    name: 'cf_explore_grid',
    description: 'Sweep 1..6 candidate variations (cast/state/weapon/look/row), rank them via critiqueSheet + craftReadabilityTelemetry, and return a labeled contact sheet PNG.',
    inputSchema: {
      type: 'object',
      required: ['candidates'],
      properties: {
        candidates: { type: 'array', items: { type: 'object' }, minItems: 1, maxItems: 6 },
        scale: { type: 'integer', minimum: 4, maximum: 12 },
        outRelPath: { type: 'string' },
      },
    },
  },
  {
    name: 'cf_stage_apply',
    description: 'Compose or mutate a Workspace 5 StageSceneDoc using ShotFraming cameras and Breakcore choreography macros (with Auto-Curate restraint trimming stacked noisy Stage FX unless allowRawOverride is true), verify Gate 9, and live-push to Studio over /api/ws.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'object' },
        durationSec: { type: 'number' },
        bpm: { type: 'number' },
        audioFile: { type: ['string', 'null'] },
        shots: { type: 'array', items: { type: 'object' } },
        cutOnTransients: { type: 'boolean' },
        shatterAtPeak: { type: 'boolean' },
        fxPulses: { type: 'array', items: { type: 'object' } },
        allowRawOverride: { type: 'boolean', default: false, description: 'Bypass auto-curated restraint trimming of stacked noisy Stage FX.' },
      },
    },
  },
  {
    name: 'cf_stage_storyboard',
    description: 'Render a beat/transient-aligned storyboard contact strip PNG with waveform sparkline across all camera cuts and shatter events of a StageSceneDoc.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'object' },
        width: { type: 'integer', minimum: 96, maximum: 640 },
        height: { type: 'integer', minimum: 54, maximum: 960 },
        outRelPath: { type: 'string' },
      },
    },
  },
  {
    name: 'cf_stage_render_mp4',
    description: 'Render a lockstep 60.000fps H.264 + AAC Breakcore MP4 from a StageSceneDoc into out/_renders/<slug>.mp4 via system ffmpeg.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'object' },
        width: { type: 'integer', minimum: 64, maximum: 1920 },
        height: { type: 'integer', minimum: 64, maximum: 1920 },
        maxFrames: { type: 'integer', minimum: 2, maximum: 3600 },
      },
    },
  },
  {
    name: 'cf_export_memory_stage',
    description: 'Compile and validate a Godot 4.7 MemoryStageSpec JSON bundle (paired with memory_fx_rack.gdshader) from a StageSceneDoc.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'object' },
        writeDisk: { type: 'boolean' },
      },
    },
  },
  {
    name: 'cf_run_gates',
    description: 'Run Gate 9 (Stage scrub determinism & beat-sync) and/or the Sakugra proof gates (`tools/sakugra-gate`, Gates 1-8) on export directories inside the repo.',
    inputSchema: {
      type: 'object',
      properties: {
        stageDoc: { type: 'object' },
        exportDirs: { type: 'array', items: { type: 'string' } },
        browser: { type: 'boolean' },
      },
    },
  },
  {
    name: 'cf_cinema_render',
    description: 'Render a v2.3.0 3-pass Forward+ Vulkan 60fps CinemaSceneDoc + 48kHz -14 LUFS CC0 foley master into out/_renders/<slug>.mp4 (plus true 60fps review clip).',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'object' },
        durationSec: { type: 'number' },
        aspect: { type: 'string', enum: ['9:16', '16:9', '1:1'] },
        width: { type: 'integer', minimum: 64, maximum: 2160 },
        height: { type: 'integer', minimum: 64, maximum: 2160 },
        maxFrames: { type: 'integer', minimum: 2, maximum: 7200 },
        videoEncoder: { type: 'string', enum: ['auto', 'libx264', 'h264_nvenc', 'h264_videotoolbox', 'h264_amf', 'h264_vaapi'], default: 'auto' },
      },
    },
  },
  {
    name: 'cf_cinema_preview_shot',
    description: 'Render a fast (<2s) single-frame 3-pass Vulkan Forward+ look-dev preview PNG at tSec from a CinemaSceneDoc.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'object' },
        tSec: { type: 'number', minimum: 0 },
        width: { type: 'integer', minimum: 64, maximum: 1920 },
        height: { type: 'integer', minimum: 64, maximum: 1920 },
        outRelPath: { type: 'string' },
      },
    },
  },
  {
    name: 'cf_motion_audio_plate',
    description: 'Render a 4-panel Temporal, Motion & Acoustic Diagnostic Plate PNG (7-frame 16.67ms optical-flow burst, camera angular speed/jitter trace, 24-band Mel spectrogram, and silent-read/safe-zone audit).',
    inputSchema: {
      type: 'object',
      properties: {
        cinemaDoc: { type: 'object' },
        stageDoc: { type: 'object' },
        mp4RelPath: { type: 'string' },
        focusSec: { type: 'number', minimum: 0 },
        outRelPath: { type: 'string' },
      },
    },
  },
  {
    name: 'cf_critique_cut',
    description: 'Emit a true 60fps lightweight review .mp4 + 48kHz .wav slice (~5 MB/30s, never 30fps) with Restraint & Intention Critique for direct multimodal playback.',
    inputSchema: {
      type: 'object',
      properties: {
        cinemaDoc: { type: 'object' },
        sourceMp4RelPath: { type: 'string' },
        startSec: { type: 'number', minimum: 0 },
        durationSec: { type: 'number', minimum: 0.5 },
        maxFrames: { type: 'integer', minimum: 2, maximum: 3600 },
        allowRawOverride: { type: 'boolean', default: false },
      },
    },
  },
] as const;

export interface McpRenderEvent {
  tool: string;
  cartridgeId?: string;
  title?: string;
  width: number;
  height: number;
  /** Absent for tools that return a hash but no image (bake_sprite): the feed still logs the receipt. */
  pngBase64?: string;
  sha256: string;
  ai_generated_pixels: 0;
  timestamp: string;
}

const LOWER_ID = /^[a-z][a-z0-9_]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const LOOPBACK_STUDIO = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The `mcp_render` event for a successful visual tool result: its first PNG (size from IHDR, SHA-256 of the bytes). */
export function mcpRenderEventFor(tool: string, args: Record<string, unknown>, res: McpToolResult, now: Date = new Date()): McpRenderEvent | null {
  if (res.isError) return null;
  const s = res.structured ?? {};
  const img = res.content.find((c) => c.type === 'image' && c.mimeType === 'image/png' && typeof c.data === 'string');
  let width = 0, height = 0, sha256 = '';
  let pngBase64: string | undefined;
  if (img?.data) {
    const png = Buffer.from(img.data, 'base64');
    if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return null;
    width = png.readUInt32BE(16);
    height = png.readUInt32BE(20);
    sha256 = sha256Hex(new Uint8Array(png));
    pngBase64 = img.data;
  } else {
    sha256 = [s.sha256, s.diffuse_sha256, s.portrait_sha256].find((v): v is string => typeof v === 'string' && HEX64.test(v)) ?? '';
  }
  if (!sha256) return null;
  const cart = [s.cartridgeId, args.cartridgeId].find((v): v is string => typeof v === 'string' && LOWER_ID.test(v));
  const title = [s.subject, s.cast, s.state, s.characterPreset, s.look, s.view].filter((v) => typeof v === 'string' && v).join(' · ').slice(0, 160);
  return { tool, ...(cart ? { cartridgeId: cart } : {}), ...(title ? { title } : {}), width, height, ...(pngBase64 ? { pngBase64 } : {}), sha256, ai_generated_pixels: 0, timestamp: now.toISOString() };
}

/**
 * Where a live Studio listens: `SAKUGRA_STUDIO_URL` (+ optional `SAKUGRA_STUDIO_TOKEN`; without one the token is
 * discovered from the loopback `GET /api/session`), else `studio-session.json`. Loopback only; `SAKUGRA_MCP_MIRROR=0` disables.
 */
export function studioMirrorTarget(ctx: ToolCallContext = {}, env: NodeJS.ProcessEnv = process.env): { url: string; token: string | null } | null {
  if (env.SAKUGRA_MCP_MIRROR === '0') return null;
  if (env.SAKUGRA_STUDIO_URL) {
    try {
      const u = new URL(env.SAKUGRA_STUDIO_URL);
      if (u.protocol !== 'http:' || !LOOPBACK_STUDIO.has(u.hostname)) return null;
      return { url: `${u.origin}/`, token: env.SAKUGRA_STUDIO_TOKEN || null };
    } catch {
      return null;
    }
  }
  try {
    const raw = JSON.parse(readFileSync(ctx.sessionFile ?? DEFAULT_SESSION_FILE, 'utf8')) as { port?: unknown; token?: unknown };
    if (!Number.isInteger(raw.port) || typeof raw.token !== 'string') return null;
    return { url: `http://127.0.0.1:${raw.port as number}/`, token: raw.token };
  } catch {
    return null;
  }
}

/** Fire-and-forget push of an `mcp_render` event to a running Desktop Studio; never throws. */
export async function broadcastMcpRenderToStudio(
  event: McpRenderEvent,
  opts: { ctx?: ToolCallContext; env?: NodeJS.ProcessEnv; fetchFn?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ ok: boolean; detail: string }> {
  try {
    const target = studioMirrorTarget(opts.ctx, opts.env);
    if (!target) return { ok: false, detail: 'no live studio' };
    const fetchFn = opts.fetchFn ?? fetch;
    const signal = AbortSignal.timeout(opts.timeoutMs ?? 1500);
    let token = target.token;
    if (!token) {
      const s = (await (await fetchFn(`${target.url}api/session`, { signal })).json()) as { token?: unknown };
      if (typeof s.token !== 'string') return { ok: false, detail: 'studio session has no token' };
      token = s.token;
    }
    const r = await fetchFn(`${target.url}api/mcp-mirror`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sakugra-token': token }, body: JSON.stringify(event), signal });
    void r.body?.cancel().catch(() => {});
    return r.ok ? { ok: true, detail: `mirrored to ${target.url}` } : { ok: false, detail: `studio answered HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, detail: (e as Error).message ?? String(e) };
  }
}

export type JsonRpcRequest = { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
export type ToolCallFn = (name: string, args: Record<string, unknown>, opts: ToolCallContext) => Promise<McpToolResult>;

/** Handle one JSON-RPC 2.0 MCP message for the `cf_*` control plane. */
export async function handleMcpJsonRpcWith(
  callTool: ToolCallFn,
  msg: JsonRpcRequest,
  opts: ToolCallContext = {},
): Promise<Record<string, unknown> | null> {
  const isNotification = msg.id === undefined;
  const method = msg.method ?? '';
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id: msg.id ?? null, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'sakugra-studio-mcp', version: SCHEMA_VERSION } } };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id: msg.id ?? null, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id: msg.id ?? null, result: { tools: SAKUGRA_MCP_TOOLS } };
  if (method === 'tools/call') {
    const res = await callTool(String(msg.params?.name ?? ''), (msg.params?.arguments as Record<string, unknown> | undefined) ?? {}, opts);
    return { jsonrpc: '2.0', id: msg.id ?? null, result: { content: res.content, isError: res.isError === true } };
  }
  if (isNotification) return null;
  return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32601, message: `Method not found: ${method}` } };
}

/** Start a `stdio` MCP server supporting both newline-delimited JSON-RPC and `Content-Length` framing. */
export function startMcpStdioServerWith(callTool: ToolCallFn, opts: ToolCallContext = {}): void {
  let buf: Buffer = Buffer.alloc(0);
  let useContentLength = false;
  const send = (obj: Record<string, unknown>): void => {
    const json = JSON.stringify(obj);
    process.stdout.write(useContentLength ? `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}` : `${json}\n`);
  };
  const dispatchLine = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest;
    try { parsed = JSON.parse(trimmed) as JsonRpcRequest; } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    void handleMcpJsonRpcWith(callTool, parsed, opts).then((reply) => { if (reply) send(reply); });
  };
  process.stdin.on('data', (chunk: Buffer) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    while (buf.length > 0) {
      if (buf.subarray(0, Math.min(buf.length, 64)).toString('ascii').startsWith('Content-Length:')) {
        useContentLength = true;
        const sepIdx = buf.indexOf('\r\n\r\n');
        if (sepIdx < 0) return;
        const match = /Content-Length:\s*(\d+)/i.exec(buf.subarray(0, sepIdx).toString('ascii'));
        if (!match) { buf = buf.subarray(sepIdx + 4); continue; }
        const bodyLen = Number(match[1]), bodyStart = sepIdx + 4;
        if (buf.length < bodyStart + bodyLen) return;
        const bodyStr = buf.subarray(bodyStart, bodyStart + bodyLen).toString('utf8');
        buf = buf.subarray(bodyStart + bodyLen);
        dispatchLine(bodyStr);
      } else {
        const nlIdx = buf.indexOf(0x0a);
        if (nlIdx < 0) return;
        const lineStr = buf.subarray(0, nlIdx).toString('utf8');
        buf = buf.subarray(nlIdx + 1);
        dispatchLine(lineStr);
      }
    }
  });
}

/** Start a dual-framing (NDJSON + Content-Length) JSON-RPC 2.0 MCP server on stdin/stdout with EPIPE protection. */
export function startNewlineJsonRpcServer(handler: (msg: JsonRpcRequest) => Promise<Record<string, unknown> | null>): void {
  let buf: Buffer = Buffer.alloc(0);
  let useContentLength = false;
  let closed = false;
  let stdinEnded = false;
  let pending = 0;
  const maybeExit = (): void => {
    if (!stdinEnded || pending > 0) return;
    if (process.stdout.writable && !process.stdout.destroyed && !closed) {
      process.stdout.write('', () => process.exit(0));
    } else {
      process.exit(0);
    }
  };
  process.stdout.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED') closed = true;
  });
  const send = (obj: Record<string, unknown>): void => {
    if (closed || process.stdout.destroyed || !process.stdout.writable) return;
    const json = JSON.stringify(obj);
    try {
      process.stdout.write(useContentLength ? `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}` : `${json}\n`);
    } catch {
      closed = true;
    }
  };
  const dispatch = (raw: string): void => {
    const line = raw.trim();
    if (!line) return;
    let parsed: JsonRpcRequest;
    try { parsed = JSON.parse(line) as JsonRpcRequest; } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    pending += 1;
    void handler(parsed)
      .then((reply) => { if (reply) send(reply); })
      .catch((e: unknown) => {
        if (parsed.id !== undefined) send({ jsonrpc: '2.0', id: parsed.id, error: { code: -32603, message: (e as Error)?.message ?? 'Internal error' } });
      })
      .finally(() => {
        pending -= 1;
        maybeExit();
      });
  };
  process.stdin.on('end', () => {
    stdinEnded = true;
    maybeExit();
  });
  process.stdin.on('data', (chunk: Buffer) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    while (buf.length > 0) {
      if (buf.subarray(0, Math.min(buf.length, 64)).toString('ascii').startsWith('Content-Length:')) {
        useContentLength = true;
        const sepIdx = buf.indexOf('\r\n\r\n');
        if (sepIdx < 0) return;
        const match = /Content-Length:\s*(\d+)/i.exec(buf.subarray(0, sepIdx).toString('ascii'));
        if (!match) { buf = buf.subarray(sepIdx + 4); continue; }
        const bodyLen = Number(match[1]), bodyStart = sepIdx + 4;
        if (buf.length < bodyStart + bodyLen) return;
        const bodyStr = buf.subarray(bodyStart, bodyStart + bodyLen).toString('utf8');
        buf = buf.subarray(bodyStart + bodyLen);
        dispatch(bodyStr);
      } else {
        const nl = buf.indexOf(0x0a);
        if (nl < 0) return;
        const lineStr = buf.subarray(0, nl).toString('utf8');
        buf = buf.subarray(nl + 1);
        dispatch(lineStr);
      }
    }
  });
}
