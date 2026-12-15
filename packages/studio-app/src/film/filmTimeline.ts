/**
 * Wave A / S2c: deterministic `FilmDoc` timeline evaluator and time-ranged Style Cartridge cuts.
 *
 * `resolveFilmFrameState` answers "what is on screen at frame N" (shot, cartridge, transition, peel,
 * receipt card, captions, edit events). `renderFilmShotStyleCut` shades one G-buffer (or multi-pass frame)
 * through the shot's cartridge, building the surface field once, and plays the shot's entry transition.
 * Pure TS, integer hashing and exact IEEE ops only, so every frame is byte-reproducible.
 */
import {
  STYLE_CARTRIDGES,
  clamp01,
  editEventSpan,
  resolveStyleCartridge,
  smoothstep,
  type CaptionCueSpec,
  type EditEventSpec,
  type FilmDoc,
  type FilmShot,
  type FilmTransition,
  type Image,
  type PosterRgb,
  type ReceiptCardSpec,
  type ShotPeelSpec,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import {
  applyStyleCartridgeToGbuffer,
  buildCartridgeSurfaceField,
  type CartridgeApplyOptions,
  type CartridgeGbuffer,
} from '@sakugra/pixel-renderer';

/** Copperplate & Risograph film tokens (`DESIGN_SYSTEM_V4.md`). No `#FFE845` anywhere. */
export const FILM_PAPER: PosterRgb = [0xf7, 0xf3, 0xea];
export const FILM_INK: PosterRgb = [0x14, 0x13, 0x11];
export const FILM_VERMILION: PosterRgb = [0xd6, 0x36, 0x1f];
export const FILM_COBALT: PosterRgb = [0x1e, 0x3f, 0x73];

/** Multi-pass frame from the 3D rig. All RGBA8 / per-texel arrays are `width * height` texels. */
export interface FilmFramePasses {
  readonly width: number;
  readonly height: number;
  /** Albedo pass, labelled `Base Tone`. Alpha > 0 is the subject silhouette. */
  readonly baseToneRgba: Uint8Array;
  /** Camera-space normal map (R = +X, G = +Y, B toward viewer). */
  readonly normalRgba: Uint8Array;
  /** `0` = umbra, `255` = sunlit. */
  readonly shadowMask: Uint8Array;
  /** Semantic part id per texel (`0` = background). */
  readonly partIds: ArrayLike<number>;
  /** Optional explicit bare-rig wireframe; otherwise `buildBareRigWireframe` derives one. */
  readonly wireframeRgba?: Uint8Array;
  readonly depth?: Float32Array | Float64Array;
}

export function filmPassesToGbuffer(passes: FilmFramePasses): CartridgeGbuffer {
  return {
    width: passes.width,
    height: passes.height,
    diffuseRgba: passes.baseToneRgba,
    normalRgba: passes.normalRgba,
    shadowMask: passes.shadowMask,
    partIds: passes.partIds,
    depth: passes.depth,
  };
}

/**
 * Frames each entry transition plays for after its cut (`0` = instant). The first shot never transitions,
 * and the window is clamped to the shot length.
 */
export const FILM_TRANSITION_FRAMES: Readonly<Record<FilmTransition, number>> = {
  HARD_CUT: 0,
  NEGATIVE_FLASH: 2,
  FLASH_CUT: 3,
  WHIP_BLUR: 6,
  DATAMOSH_BLEED: 8,
  ASCII_LOCK: 6,
};

export interface FilmPeelState {
  readonly spec: ShotPeelSpec;
  /** Eased `0..1`; holds `1` from the peel's `toFrame` to the end of its shot. */
  readonly progress: number;
}

export interface FilmFrameState {
  readonly frame: number;
  readonly shotIndex: number;
  readonly shot: FilmShot;
  /** Frames since the shot's first frame. */
  readonly localFrame: number;
  readonly shotFrames: number;
  /** `0` on the first frame of the shot, `1` on its last. */
  readonly shotProgress: number;
  /** Canonical cartridge id (legacy aliases resolved). */
  readonly cartridgeId: string;
  /** Numbered code, `A01`..`F33`. */
  readonly cartridgeCode: string;
  readonly cartridge: StyleCartridgeSpec;
  /** Canonical cartridge of the previous shot, if any. */
  readonly previousCartridgeId?: string;
  /** The transition into this shot. */
  readonly transition: FilmTransition;
  /** `1` once the entry transition has settled (always `1` for the first shot and `HARD_CUT`). */
  readonly transitionProgress: number;
  /** True on the first frame of every shot after the first. */
  readonly isCutFrame: boolean;
  readonly peel?: FilmPeelState;
  /** Shot card wins over the edit-lane card. */
  readonly receiptCard?: ReceiptCardSpec;
  readonly captions: readonly CaptionCueSpec[];
  readonly editEvents: readonly EditEventSpec[];
}

export interface FilmStyleCutEntry {
  readonly frame: number;
  readonly shotId: string;
  readonly cartridgeId: string;
  readonly cartridgeCode: string;
  readonly transition: FilmTransition;
}

/** `A01`..`F33` from a cartridge's `shortCode`. */
export function styleCartridgeCode(spec: StyleCartridgeSpec): string {
  return spec.shortCode.slice(0, 3);
}

/** Numbered code (`B06`) or canonical/legacy id -> canonical id, `undefined` if unknown. */
export function styleCartridgeIdForCode(codeOrId: string): string | undefined {
  const code = codeOrId.toUpperCase();
  return STYLE_CARTRIDGES.find((c) => styleCartridgeCode(c) === code)?.id ?? resolveStyleCartridge(codeOrId)?.id;
}

function cartridgeOrThrow(id: string): StyleCartridgeSpec {
  const spec = resolveStyleCartridge(id);
  if (!spec) throw new Error(`film: unknown cartridge ${id}`);
  return spec;
}

/** Eased peel progress at `frame`: `0` before the span, `1` after it. */
export function shotPeelProgress(peel: Pick<ShotPeelSpec, 'fromFrame' | 'toFrame'>, frame: number): number {
  if (frame <= peel.fromFrame) return peel.toFrame <= peel.fromFrame && frame === peel.fromFrame ? 1 : 0;
  if (frame >= peel.toFrame) return 1;
  return smoothstep(0, 1, (frame - peel.fromFrame) / (peel.toFrame - peel.fromFrame));
}

function shotIndexAt(shots: readonly FilmShot[], frame: number): number {
  let lo = 0;
  let hi = shots.length - 1;
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2);
    if (shots[mid].fromFrame <= frame) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Everything on screen at `frame`. Assumes a valid `FilmDoc` (contiguous shots); throws outside the film. */
export function resolveFilmFrameState(film: FilmDoc, frame: number): FilmFrameState {
  const { durationFrames } = film.header;
  if (!Number.isInteger(frame) || frame < 0 || frame >= durationFrames) {
    throw new RangeError(`resolveFilmFrameState: frame ${frame} outside 0..${durationFrames - 1}`);
  }
  const shots = film.lanes.shots;
  const shotIndex = shotIndexAt(shots, frame);
  const shot = shots[shotIndex];
  const cartridge = cartridgeOrThrow(shot.cartridgeId);
  const previousCartridgeId = shotIndex > 0 ? cartridgeOrThrow(shots[shotIndex - 1].cartridgeId).id : undefined;
  const localFrame = frame - shot.fromFrame;
  const shotFrames = shot.toFrame - shot.fromFrame + 1;
  const window = shotIndex === 0 ? 0 : Math.min(FILM_TRANSITION_FRAMES[shot.transition], shotFrames);
  const edit = film.lanes.edit;
  const inSpan = (span: { fromFrame: number; toFrame: number } | undefined) =>
    span !== undefined && frame >= span.fromFrame && frame <= span.toFrame;
  return {
    frame,
    shotIndex,
    shot,
    localFrame,
    shotFrames,
    shotProgress: shotFrames === 1 ? 1 : localFrame / (shotFrames - 1),
    cartridgeId: cartridge.id,
    cartridgeCode: styleCartridgeCode(cartridge),
    cartridge,
    previousCartridgeId,
    transition: shot.transition,
    transitionProgress: window === 0 ? 1 : clamp01(localFrame / window),
    isCutFrame: shotIndex > 0 && localFrame === 0,
    peel: shot.peel && frame >= shot.peel.fromFrame ? { spec: shot.peel, progress: shotPeelProgress(shot.peel, frame) } : undefined,
    receiptCard: inSpan(shot.receiptCard) ? shot.receiptCard : inSpan(edit?.receiptCard) ? edit?.receiptCard : undefined,
    captions: (edit?.captions ?? []).filter(inSpan),
    editEvents: (edit?.events ?? []).filter((event) => {
      const [from, to] = editEventSpan(event);
      return frame >= from && frame <= to;
    }),
  };
}

/** Every cut in timeline order (the first shot counts as a cut at frame 0). */
export function listFilmStyleCuts(film: FilmDoc): FilmStyleCutEntry[] {
  return film.lanes.shots.map((shot) => {
    const spec = cartridgeOrThrow(shot.cartridgeId);
    return {
      frame: shot.fromFrame,
      shotId: shot.id,
      cartridgeId: spec.id,
      cartridgeCode: styleCartridgeCode(spec),
      transition: shot.transition,
    };
  });
}

export interface FilmStyleCutOptions {
  /** A cartridge G-buffer or the rig's multi-pass frame. */
  readonly source: CartridgeGbuffer | FilmFramePasses;
  readonly shot: Pick<FilmShot, 'id' | 'cartridgeId' | 'transition'>;
  /** Frames since the cut. Omit for a settled frame (no transition). */
  readonly localFrame?: number;
  /** Cartridge of the outgoing shot. Omit for the first shot (no transition). */
  readonly previousCartridgeId?: string;
  readonly apply?: Omit<CartridgeApplyOptions, 'field' | 'out' | 'region' | 'mask'>;
}

export interface FilmStyleCut {
  readonly image: Image;
  readonly cartridgeId: string;
  readonly cartridgeCode: string;
  readonly transition: FilmTransition;
  /** `1` = settled. */
  readonly transitionProgress: number;
}

/**
 * Shade `source` through the shot's cartridge and play its entry transition. Spread a `FilmFrameState`
 * into the options (`{ source, ...state }`) to render a timeline frame.
 */
export function renderFilmShotStyleCut(opts: FilmStyleCutOptions): FilmStyleCut {
  const gbuf = 'diffuseRgba' in opts.source ? opts.source : filmPassesToGbuffer(opts.source);
  const spec = cartridgeOrThrow(opts.shot.cartridgeId);
  const apply = opts.apply ?? {};
  const field = buildCartridgeSurfaceField(gbuf, apply);
  const plate = applyStyleCartridgeToGbuffer(spec.id, gbuf, { ...apply, field });
  const transition = opts.shot.transition;
  const window = opts.previousCartridgeId === undefined || opts.localFrame === undefined ? 0 : FILM_TRANSITION_FRAMES[transition];
  const progress = window === 0 ? 1 : clamp01(opts.localFrame! / window);
  const base = { cartridgeId: spec.id, cartridgeCode: styleCartridgeCode(spec), transition, transitionProgress: progress };
  if (progress >= 1) return { image: plate, ...base };
  const amount = 1 - progress;
  const seed = hashString(`${opts.shot.id}:${spec.id}`);
  let rgba: Uint8Array;
  switch (transition) {
    case 'NEGATIVE_FLASH': rgba = negativeFlash(plate.rgba, amount); break;
    case 'FLASH_CUT': rgba = paperFlash(plate.rgba, amount); break;
    case 'WHIP_BLUR': rgba = whipBlur(plate, amount); break;
    case 'ASCII_LOCK': rgba = asciiLock(plate, amount); break;
    case 'DATAMOSH_BLEED': {
      const prev = applyStyleCartridgeToGbuffer(cartridgeOrThrow(opts.previousCartridgeId!).id, gbuf, { ...apply, field });
      rgba = datamoshBleed(plate, prev.rgba, progress, seed);
      break;
    }
    default: rgba = plate.rgba;
  }
  return { image: { width: plate.width, height: plate.height, rgba }, ...base };
}

// ---- Transition passes (integer hashing, exact IEEE ops) ----

function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Deterministic `[0, 1)` hash of an integer lattice point. */
export function filmLatticeHash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ seed;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function negativeFlash(src: Uint8Array, amount: number): Uint8Array {
  const out = src.slice();
  for (let i = 0; i < out.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(src[i + c] + (255 - 2 * src[i + c]) * amount);
  }
  return out;
}

function paperFlash(src: Uint8Array, amount: number): Uint8Array {
  const out = src.slice();
  for (let i = 0; i < out.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(src[i + c] + (FILM_PAPER[c] - src[i + c]) * amount);
    out[i + 3] = Math.round(src[i + 3] + (255 - src[i + 3]) * amount);
  }
  return out;
}

/** Horizontal sliding-box smear, radius shrinking to 0 as the whip settles. */
function whipBlur(img: Image, amount: number): Uint8Array {
  const { width: w, height: h, rgba: src } = img;
  const r = Math.round(amount * Math.max(2, w / 24));
  if (r < 1) return src.slice();
  const out = new Uint8Array(src.length);
  const span = 2 * r + 1;
  const sum = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    sum.fill(0);
    for (let k = -r; k <= r; k++) {
      const x = k < 0 ? 0 : k >= w ? w - 1 : k;
      for (let c = 0; c < 4; c++) sum[c] += src[row + x * 4 + c];
    }
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) out[row + x * 4 + c] = Math.round(sum[c] / span);
      const add = Math.min(w - 1, x + r + 1);
      const sub = Math.max(0, x - r);
      for (let c = 0; c < 4; c++) sum[c] += src[row + add * 4 + c] - src[row + sub * 4 + c];
    }
  }
  return out;
}

function blockPx(w: number, h: number): number {
  return Math.max(4, Math.round(Math.min(w, h) / 40));
}

/** Terminal cell lock: the frame snaps to a coarse cell grid that refines to 1 px as it settles. */
function asciiLock(img: Image, amount: number): Uint8Array {
  const { width: w, height: h, rgba: src } = img;
  const cell = Math.max(1, Math.round(1 + (blockPx(w, h) * 2 - 1) * amount));
  if (cell === 1) return src.slice();
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(h - 1, Math.floor(y / cell) * cell + (cell >> 1));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(w - 1, Math.floor(x / cell) * cell + (cell >> 1));
      const s = (sy * w + sx) * 4;
      const d = (y * w + x) * 4;
      out[d] = src[s]; out[d + 1] = src[s + 1]; out[d + 2] = src[s + 2]; out[d + 3] = src[s + 3];
    }
  }
  return out;
}

/** Macroblock bleed: hashed blocks keep the outgoing cartridge (smeared sideways) until their threshold passes. */
function datamoshBleed(img: Image, prev: Uint8Array, progress: number, seed: number): Uint8Array {
  const { width: w, height: h, rgba: src } = img;
  const block = blockPx(w, h);
  const out = src.slice();
  for (let by = 0; by * block < h; by++) {
    for (let bx = 0; bx * block < w; bx++) {
      const t = filmLatticeHash(bx, by, seed);
      if (t < progress) continue;
      const shift = (Math.floor(filmLatticeHash(by, bx, seed ^ 0x5bd1e995) * 3) - 1) * (block >> 1);
      for (let y = by * block; y < Math.min(h, (by + 1) * block); y++) {
        for (let x = bx * block; x < Math.min(w, (bx + 1) * block); x++) {
          const sx = Math.min(w - 1, Math.max(0, x - shift));
          const s = (y * w + sx) * 4;
          const d = (y * w + x) * 4;
          out[d] = prev[s]; out[d + 1] = prev[s + 1]; out[d + 2] = prev[s + 2]; out[d + 3] = prev[s + 3];
        }
      }
    }
  }
  return out;
}
