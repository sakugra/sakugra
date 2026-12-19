/**
 * ADAPTER: Portrait Forge.
 *
 * Native: `renderPortrait`, `renderSculptedPortrait`, `renderPortraitBust`, `renderPortraitTalkStrip`,
 * `syntheticFaceLandmarks`, `landmarksFromMediaPipe` and `LOOKS` of `@sakugra/pixel-renderer`.
 * Supports the Stage 2 160x160 synthetic/capture path, plus 2.2.0 sculpted canonical 852-tri heads
 * with cranium/hair/collar, 180x216 4x4 Bayer neck-faded busts, 224x112 8-frame talk strips, and
 * integer photo-luminance x 3D sculpt blending. Pure, no Node or DOM imports.
 */
import { PALETTES, RAMP_SPECS, paletteRgb, type PaletteSpec, type RampSpec } from '@sakugra/contracts';
import {
  FACE_LANDMARK_COUNT,
  HEAD_PRESET_DEFAULTS,
  cellRgba,
  landmarksFromMediaPipe,
  portraitChiaroscuroScore,
  renderPortrait,
  renderPortraitBust,
  renderPortraitTalkStrip,
  renderSculptedPortrait,
  rgbaToPhotoLuma,
  syntheticFaceLandmarks,
  type Portrait,
  type PortraitHeadPreset,
  type PortraitReport,
} from '@sakugra/pixel-renderer';
import { getLook } from './looks.ts';

export const PORTRAIT_SOURCE = 'pixel-renderer renderPortrait';
/** Cell side of a portrait. */
export const PORTRAIT_CELL = 160;
/** The looks Portrait Forge offers first. Any look id of `LOOKS` renders. */
export const PORTRAIT_LOOKS = ['portrait_chiaroscuro', 'dore_woodcut', 'maritime_stipple', 'carved_woodcut'] as const;
export const PORTRAIT_PRESETS = Object.keys(HEAD_PRESET_DEFAULTS) as PortraitHeadPreset[];
export const PORTRAIT_RAMP_SPEC = 'hero';
export { FACE_LANDMARK_COUNT, HEAD_PRESET_DEFAULTS, rgbaToPhotoLuma };
export type { PortraitHeadPreset, PortraitReport };

export interface PortraitInput {
  /** Look id (default `portrait_chiaroscuro`). */
  look?: string;
  /** Ramp spec id of the contracts table (default `hero`). */
  ramp_spec?: string;
  /** Optional 2.2.0 sculpted character preset (uses FACE_TRIANGLES_852 + cranium + Hair B / hood / helm). */
  preset?: PortraitHeadPreset;
  /**
   * A captured face: x, y, z per landmark as the face tracker gives them (fractions of the
   * image, y down), at least 468 landmarks. Omitted = synthetic (or sculpted when `preset` is set).
   */
  points?: ArrayLike<number>;
  /** Image width / height of the capture (default 1). */
  aspect?: number;
  yaw_deg?: number;
  pitch_deg?: number;
  roll_deg?: number;
  cheek_hollow?: number;
  brow_veil?: number;
  jaw_stubble?: number;
  cranium_hair?: boolean;
  mocap_blend?: number;
  photo_luma?: Uint8Array;
  photo_w?: number;
  photo_h?: number;
  /** When true, also render the 180x216 Bayer-stippled dialogue bust and 224x112 8-frame talk strip. */
  with_dialogue_pack?: boolean;
}

export interface PortraitResult {
  portrait: Portrait;
  /** Where the landmarks came from. */
  source: 'capture' | 'synthetic' | 'sculpt';
  look: string;
  ramps: RampSpec;
  palette: PaletteSpec;
  /** 1x RGBA of the diffuse layer. */
  rgba: Uint8Array;
  chiaroscuro_score: number;
  bust?: { w: number; h: number; rgba: Uint8Array };
  talk_strip?: { w: number; h: number; rgba: Uint8Array };
}

/** Number of whole landmarks in a flat x, y, z list. */
export function landmarkCount(points: ArrayLike<number> | null | undefined): number {
  return points ? Math.floor(points.length / 3) : 0;
}

const PRESET_RAMP_SPEC: Record<PortraitHeadPreset, string> = {
  hero_vagabond: 'hero',
  hero_child: 'hero',
  hero_youth: 'hero',
  sage_human: 'sage',
  hero_cloak: 'jane',
  scout: 'scout',
  smith: 'smith',
  water_wraith: 'drowned',
};

/** Render the portrait cell. Throws when a capture is given with fewer than 468 landmarks: it never substitutes another face silently. */
export function portraitOf(input: PortraitInput = {}): PortraitResult {
  const lookId = input.look ?? PORTRAIT_LOOKS[0];
  const look = getLook(lookId);
  const rampId = input.ramp_spec ?? (input.preset ? PRESET_RAMP_SPEC[input.preset] : PORTRAIT_RAMP_SPEC);
  const ramps = Object.prototype.hasOwnProperty.call(RAMP_SPECS, rampId) ? RAMP_SPECS[rampId] : undefined;
  const palette = ramps ? PALETTES[ramps.palette] : undefined;
  if (!ramps || !palette) throw new Error(`unknown ramp spec "${rampId}"`);

  let capturedLm: Float64Array | undefined;
  if (input.points) {
    const n = landmarkCount(input.points);
    if (n < FACE_LANDMARK_COUNT) throw new Error(`a captured face needs ${FACE_LANDMARK_COUNT} landmarks, got ${n}`);
    const pts: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < n; i++) {
      const x = input.points[i * 3], y = input.points[i * 3 + 1], z = input.points[i * 3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error(`landmark ${i} of the capture is not a finite position`);
      pts.push({ x, y, z });
    }
    const aspect = input.aspect ?? 1;
    if (!(aspect > 0) || !Number.isFinite(aspect)) throw new Error('aspect must be a positive number');
    capturedLm = landmarksFromMediaPipe(pts, aspect);
  }

  const rgb = paletteRgb(palette);
  const photo =
    input.photo_luma && input.photo_w && input.photo_h && input.photo_luma.length >= input.photo_w * input.photo_h
      ? { width: input.photo_w, height: input.photo_h, luma: input.photo_luma }
      : undefined;

  // Preserve exact Stage 2 synthetic/capture byte output unless a sculpted preset or hybrid photo/sculpt option is requested.
  const useSculpt =
    input.preset !== undefined ||
    input.cheek_hollow !== undefined ||
    input.brow_veil !== undefined ||
    input.jaw_stubble !== undefined ||
    input.cranium_hair !== undefined ||
    photo !== undefined ||
    input.with_dialogue_pack === true;

  let portrait: Portrait;
  let source: PortraitResult['source'];
  if (useSculpt) {
    source = capturedLm ? 'capture' : 'sculpt';
    portrait = renderSculptedPortrait(ramps, {
      preset: input.preset ?? 'hero_vagabond',
      landmarks: capturedLm,
      cell: PORTRAIT_CELL,
      look,
      yaw_deg: input.yaw_deg,
      pitch_deg: input.pitch_deg,
      roll_deg: input.roll_deg,
      cheek_hollow: input.cheek_hollow,
      brow_veil: input.brow_veil,
      jaw_stubble: input.jaw_stubble,
      cranium_hair: input.cranium_hair ?? true,
      photo,
      mocap_blend: input.mocap_blend,
    });
  } else {
    source = capturedLm ? 'capture' : 'synthetic';
    const lm = capturedLm ?? syntheticFaceLandmarks();
    portrait = renderPortrait(lm, ramps, { cell: PORTRAIT_CELL, look, yaw_deg: input.yaw_deg, pitch_deg: input.pitch_deg, roll_deg: input.roll_deg });
  }

  let bust: PortraitResult['bust'];
  let talk_strip: PortraitResult['talk_strip'];
  if (input.with_dialogue_pack) {
    const bustPortrait = renderPortraitBust(ramps, {
      preset: input.preset ?? 'hero_vagabond',
      landmarks: capturedLm,
      look,
      yaw_deg: input.yaw_deg,
      pitch_deg: input.pitch_deg,
      roll_deg: input.roll_deg,
      cheek_hollow: input.cheek_hollow,
      brow_veil: input.brow_veil,
      jaw_stubble: input.jaw_stubble,
      cranium_hair: input.cranium_hair ?? true,
      photo,
      mocap_blend: input.mocap_blend,
    });
    bust = { w: bustPortrait.cell.w, h: bustPortrait.cell.h, rgba: cellRgba(bustPortrait.cell, rgb) };
    const strip = renderPortraitTalkStrip(ramps, palette, {
      preset: input.preset ?? 'hero_vagabond',
      look,
      yaw_deg: input.yaw_deg,
      pitch_deg: input.pitch_deg,
      roll_deg: input.roll_deg,
      cheek_hollow: input.cheek_hollow,
      brow_veil: input.brow_veil,
      jaw_stubble: input.jaw_stubble,
      cranium_hair: input.cranium_hair ?? true,
    });
    talk_strip = { w: strip.width, h: strip.height, rgba: strip.rgba };
  }

  return {
    portrait,
    source,
    look: lookId,
    ramps,
    palette,
    rgba: cellRgba(portrait.cell, rgb),
    chiaroscuro_score: portraitChiaroscuroScore(portrait.cell),
    ...(bust ? { bust } : {}),
    ...(talk_strip ? { talk_strip } : {}),
  };
}

export interface CameraInfo {
  deviceId: string;
  label: string;
}

/** Software cameras. Chromium often lists them first, and picking one by default gives a black or frozen frame. */
const VIRTUAL = /virtual|obs[\s-]|obs$|snap camera|droidcam|iriun|epoccam|ndi |ndi$|manycam|xsplit|camo|mmhmm|splitcam|e2esoft|vcam|streamlabs/i;

export function isVirtualCamera(label: string): boolean {
  return VIRTUAL.test(label);
}

/**
 * Order the camera list for the picker: real cameras first in the order the browser gave
 * them, software cameras last. Entries without a device id (what Chromium returns before the
 * camera permission is granted) are dropped, and a blank label gets a numbered name.
 */
export function sortCameras(devices: readonly CameraInfo[]): (CameraInfo & { virtual: boolean })[] {
  const seen = new Set<string>();
  const real: (CameraInfo & { virtual: boolean })[] = [];
  const virtual: (CameraInfo & { virtual: boolean })[] = [];
  let n = 0;
  for (const d of devices) {
    if (!d.deviceId || seen.has(d.deviceId)) continue;
    seen.add(d.deviceId);
    n++;
    const label = d.label.trim() || `Camera ${n}`;
    const v = isVirtualCamera(label);
    (v ? virtual : real).push({ deviceId: d.deviceId, label, virtual: v });
  }
  return [...real, ...virtual];
}

/**
 * One step of a `destination-out` fade. The layer's theoretical opacity follows a straight
 * line from 1 to 0 over `duration_ms`. Returns the alpha to erase with in this step, the new
 * level, and `clear` when the layer must be wiped outright: repeated destination-out on an
 * 8-bit canvas never reaches zero by itself (each step rounds, leaving a ghost at alpha 1 to
 * 3), so the last step is always a clear.
 */
export function fadeStep(level: number, dt_ms: number, duration_ms: number): { erase: number; level: number; clear: boolean } {
  if (!(level > 0)) return { erase: 1, level: 0, clear: true };
  const next = duration_ms > 0 ? level - dt_ms / duration_ms : 0;
  if (next <= 1 / 255) return { erase: 1, level: 0, clear: true };
  return { erase: 1 - next / level, level: next, clear: false };
}
