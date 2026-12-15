/**
 * X-Ray split-screen showcase: shared spec, layout, palette and per-frame telemetry types.
 * Browser-clean (no `node:*`). Copperplate & Risograph palette (DESIGN_SYSTEM_V4): obsidian drafting
 * ground, vellum ink, Riso vermilion accent, cobalt telemetry, compass brass.
 */
import { STYLE_CARTRIDGES } from '@sakugra/contracts';

export const XRAY_FORMATS = ['sprite_arena_8dir', 'web_live_drawn', 'cinema_portal_audio'] as const;
export type XrayFormat = (typeof XRAY_FORMATS)[number];
export type XrayAspect = '16:9' | '9:16';

export type Rgb = readonly [number, number, number];
export const XRAY_INK = {
  obsidian: [0x0d, 0x0c, 0x0a],
  ground: [0x14, 0x12, 0x10],
  slate: [0x3a, 0x36, 0x31],
  dim: [0x8a, 0x84, 0x7a],
  vellum: [0xf4, 0xef, 0xe6],
  vermilion: [0xd6, 0x36, 0x1f],
  cobalt: [0x2f, 0x5c, 0xe0],
  brass: [0xf2, 0xbd, 0x3f],
} as const satisfies Record<string, Rgb>;

export interface XrayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface XrayShowcaseSpec {
  format: XrayFormat;
  aspect: XrayAspect;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  /** `[a-z0-9][a-z0-9_-]{0,63}`: output file stem. */
  slug: string;
  /** The prompt typed into the top strip over the first 1.2 s. */
  prompt: string;
  /** Pipeline stage pills, lit left to right as the clip runs. */
  stages: readonly string[];
  /** A `STYLE_CARTRIDGES` id locking the output cartridge (Formats A, B, C) instead of the auto hot-swap. */
  cartridgeOverride?: string;
  /** Format A: loop this one action state instead of the 6-state playlist. */
  stateOverride?: XrayActionState;
  /** Format A: lock camera frustum, sprite row and arena facing to direction `0..7` (S, SE, E, NE, N, NW, W, SW). */
  dirOverride?: number;
  /** Format A: draw hurtbox, hitbox and socket crosshairs on every frame, not just hit keys. */
  forceBoxes?: boolean;
}

export const XRAY_ACTION_STATES = ['idle', 'walk', 'run', 'attack', 'jump_attack', 'dodge_roll'] as const;
export type XrayActionState = (typeof XRAY_ACTION_STATES)[number];
export const XRAY_DIR_LABELS = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'] as const;
/** The badge a cartridge stamps on the output pane (`B08 // LINOCUT`). */
export const cartridgeBadge = (id: string): string => STYLE_CARTRIDGES.find((c) => c.id === id)?.shortCode ?? id.toUpperCase();
/** The interactive overrides a spec carries (all optional). */
export type XrayOverrides = Pick<XrayShowcaseSpec, 'cartridgeOverride' | 'stateOverride' | 'dirOverride' | 'forceBoxes'>;

export interface XrayFormatDefaults {
  prompt: string;
  stages: readonly string[];
  durationSec: number;
  leftTitle: string;
  rightTitle: string;
}

export const XRAY_FORMAT_DEFAULTS: Record<XrayFormat, XrayFormatDefaults> = {
  sprite_arena_8dir: {
    prompt: 'Use Sakugra: 8-dir shinobi in B08 Carved Linocut — idle, walk, run, attack, jump-attack, dodge-roll',
    stages: ['rig_solve', 'verlet_cloth', '8_cam_ring', 'cartridge_swap', '0 AI pixels'],
    durationSec: 8,
    leftTitle: 'ENGINE X-RAY · 3D RIG + 6-PASS G-BUFFER',
    rightTitle: 'LIVE PLAYABLE ARENA + 8-DIR ATLAS',
  },
  web_live_drawn: {
    prompt: 'Use Sakugra: zero-AI live-drawn editorial site (<15 KB) — F30 Neo-Swiss -> F26 Chrome -> B06 Engraving',
    stages: ['bezier_sdf', '3_drum_riso', 'scroll_spring', 'budget_11.8KB', '0 AI pixels'],
    durationSec: 8,
    leftTitle: 'WEB X-RAY · SDF STROKES & INK DRUMS',
    rightTitle: 'LIVE 60FPS SCROLLING PAGE',
  },
  cinema_portal_audio: {
    prompt: 'Use Sakugra: 60fps ShadowShinobi Verlet cloth + burin reticle + S2 120ms vacuum impact — B06 -> B08 -> C11',
    stages: ['shinobi_rig', 'verlet_scarf', 'burin_reticle', 's2_vacuum_hit', '0 AI pixels'],
    durationSec: 6,
    leftTitle: 'RIG, VERLET CLOTH & S2 AUDIO X-RAY',
    rightTitle: 'NATIVE 60FPS SAKUGRA CINEMA CUT',
  },
};

const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** A complete spec: 16:9 defaults to 1280x720, 9:16 to 720x1280, 60 fps. */
export function createXrayShowcaseSpec(format: XrayFormat, o: Partial<Omit<XrayShowcaseSpec, 'format'>> = {}): XrayShowcaseSpec {
  if (!(XRAY_FORMATS as readonly string[]).includes(format)) throw new Error(`unknown x-ray format "${format}"`);
  const d = XRAY_FORMAT_DEFAULTS[format];
  const aspect: XrayAspect = o.aspect ?? (o.width && o.height && o.height > o.width ? '9:16' : '16:9');
  const width = Math.round(o.width ?? (aspect === '16:9' ? 1280 : 720));
  const height = Math.round(o.height ?? (aspect === '16:9' ? 720 : 1280));
  const spec: XrayShowcaseSpec = {
    format,
    aspect,
    width,
    height,
    fps: o.fps ?? 60,
    durationSec: o.durationSec ?? d.durationSec,
    slug: o.slug ?? `xray-${format.replace(/_/g, '-')}-${aspect === '16:9' ? '16x9' : '9x16'}`,
    prompt: o.prompt ?? d.prompt,
    stages: o.stages ?? d.stages,
  };
  if (!(width >= 320 && height >= 320 && width <= 3840 && height <= 3840)) throw new Error(`x-ray canvas ${width}x${height} outside 320..3840`);
  if (!(spec.fps >= 1 && spec.fps <= 120 && spec.durationSec > 0 && spec.durationSec <= 120)) throw new Error('x-ray fps 1..120 and durationSec 0..120');
  if (!SLUG.test(spec.slug)) throw new Error('x-ray slug must match [a-z0-9][a-z0-9_-]{0,63}');
  // overrides ride along only when set, so an override-free spec stays byte-identical
  if (o.cartridgeOverride !== undefined) {
    if (!STYLE_CARTRIDGES.some((c) => c.id === o.cartridgeOverride)) throw new Error(`unknown cartridgeOverride "${o.cartridgeOverride}"`);
    spec.cartridgeOverride = o.cartridgeOverride;
  }
  if (o.stateOverride !== undefined) {
    if (!(XRAY_ACTION_STATES as readonly string[]).includes(o.stateOverride)) throw new Error(`stateOverride must be one of ${XRAY_ACTION_STATES.join(', ')}`);
    spec.stateOverride = o.stateOverride;
  }
  if (o.dirOverride !== undefined) {
    if (!Number.isInteger(o.dirOverride) || o.dirOverride < 0 || o.dirOverride > 7) throw new Error('dirOverride must be an integer 0..7');
    spec.dirOverride = o.dirOverride;
  }
  if (o.forceBoxes !== undefined) spec.forceBoxes = o.forceBoxes === true;
  return spec;
}

/**
 * A spec from untrusted JSON (MCP args, `POST /api/xray/*`, `.xray.json`): known fields only, type-checked,
 * then `createXrayShowcaseSpec` fills the defaults and validates ranges. Throws on any bad field.
 */
export function xraySpecFromInput(input: unknown): XrayShowcaseSpec {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('spec must be an object');
  const i = input as Record<string, unknown>;
  const format = (i.format ?? 'sprite_arena_8dir') as XrayFormat;
  if (!(XRAY_FORMATS as readonly string[]).includes(format)) throw new Error(`format must be one of ${XRAY_FORMATS.join(', ')}`);
  if (i.aspect !== undefined && i.aspect !== '16:9' && i.aspect !== '9:16') throw new Error('aspect must be 16:9 or 9:16');
  const o: Partial<Omit<XrayShowcaseSpec, 'format'>> = {};
  for (const k of ['width', 'height', 'fps', 'durationSec', 'dirOverride'] as const) {
    if (i[k] === undefined) continue;
    if (typeof i[k] !== 'number' || !Number.isFinite(i[k])) throw new Error(`${k} must be a number`);
    o[k] = i[k] as number;
  }
  for (const k of ['slug', 'prompt', 'cartridgeOverride'] as const) {
    if (i[k] === undefined) continue;
    if (typeof i[k] !== 'string') throw new Error(`${k} must be a string`);
    o[k] = i[k] as string;
  }
  if (typeof o.prompt === 'string' && o.prompt.length > 400) throw new Error('prompt must be at most 400 characters');
  if (i.stages !== undefined) {
    if (!Array.isArray(i.stages) || i.stages.length > 8 || !i.stages.every((s) => typeof s === 'string' && s.length <= 32)) throw new Error('stages must be up to 8 strings of <= 32 characters');
    o.stages = i.stages as string[];
  }
  if (i.stateOverride !== undefined) o.stateOverride = i.stateOverride as XrayActionState;
  if (i.forceBoxes !== undefined) {
    if (typeof i.forceBoxes !== 'boolean') throw new Error('forceBoxes must be a boolean');
    o.forceBoxes = i.forceBoxes;
  }
  if (i.aspect !== undefined) o.aspect = i.aspect as XrayAspect;
  return createXrayShowcaseSpec(format, o);
}

export const totalFrames =(spec: XrayShowcaseSpec): number => Math.max(1, Math.round(spec.durationSec * spec.fps));

export interface XrayLayout {
  strip: XrayRect;
  /** The X-ray (engine) pane: left in 16:9, top in 9:16. */
  left: XrayRect;
  /** The finished-output pane: right in 16:9, bottom in 9:16. */
  right: XrayRect;
}

/** A 48..56 px prompt strip on top; the rest split left/right (16:9) or top/bottom (9:16). */
export function xrayLayout(spec: Pick<XrayShowcaseSpec, 'width' | 'height'>): XrayLayout {
  const W = spec.width, H = spec.height;
  const sh = Math.max(48, Math.min(56, Math.round(Math.min(W, H) * 0.072)));
  const strip = { x: 0, y: 0, w: W, h: sh };
  if (W >= H) {
    const lw = W >> 1;
    return { strip, left: { x: 0, y: sh, w: lw, h: H - sh }, right: { x: lw, y: sh, w: W - lw, h: H - sh } };
  }
  const th = (H - sh) >> 1;
  return { strip, left: { x: 0, y: sh, w: W, h: th }, right: { x: 0, y: sh + th, w: W, h: H - sh - th } };
}

export interface XrayFrameTelemetry {
  format: XrayFormat;
  frame: number;
  totalFrames: number;
  t: number;
  progress: number;
  /** Prompt characters typed so far, and stage pills lit. */
  promptChars: number;
  litStages: number;
  layout: XrayLayout;
  /** Tight windows (canvas px) the 12x crop blows up: the X-ray detail and the output detail. */
  focus: { left: XrayRect; right: XrayRect };
  /** Style Cartridge driving the output pane on this frame. */
  cartridgeId: string;
  ai_generated_pixels: 0;
  /** Format-specific numbers (combo state, boxes, scroll, portal hit...). */
  detail: Record<string, unknown>;
}

export interface XrayFrame {
  width: number;
  height: number;
  rgba: Uint8Array;
  telemetry: XrayFrameTelemetry;
}
