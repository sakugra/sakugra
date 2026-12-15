/**
 * B10 v2 High-Clarity Fullscreen 2-Drum FM Stochastic Risograph Kernel.
 * Routed to `@sakugra/pro-portals/pixel-renderer` on repo split so zero Pro cartridge tokens enter MIT `sakugra-mcp`.
 *
 * G-buffer -> blue (shadow / line) + red (warm emitter / halo) ink density planes -> two-drum FM screen into the 16-colour
 * `B10_PALETTE_16_RGB` (2 paper fiber x 6 ink states). Highlights `d <= 0.08` are clean warm white, `d >= 0.86` solid ink
 * (no white "TV snow" in dark skies); Focal Clarity `C` tightens the halftone band and locks drum registration.
 * Exact IEEE ops + `detMath` only.
 */
import { cos, pow, sin, TAU, type Image } from '@sakugra/contracts';
import {
  PART_ACCENT,
  buildCartridgeSurfaceField,
  registerCartridgeScreenOverride,
  type CartridgeApplyOptions,
  type CartridgeGbuffer,
  type CartridgeSurfaceField,
} from './cartridgeBridge.ts';
import { B10_PALETTE_16_RGB } from './gif.ts';

export interface B10RisoScreenOptions {
  /** Ink plane size (the screened image is `2x` this with `subpixel2x`). */
  readonly width: number;
  readonly height: number;
  /** Red-drum registration offset in plane pixels (default `1.0`; `0` = locked). */
  readonly drumSlipPx?: number;
  /** Clean paper border in output pixels. */
  readonly marginPx?: number;
  /** Corner registration targets inside the margin (needs `marginPx >= 8`). */
  readonly registrationMarks?: boolean;
  /** Native 2x drum: nearest-lift the planes and screen at `2w x 2h` (slip gets half-texel precision). */
  readonly subpixel2x?: boolean;
}

const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const frac = (v: number): number => v - Math.floor(v);

function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul((y | 0) + 0x9e37, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Hash-lattice value noise (smoothstep blend) for the paper fiber. */
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** R2 low-discrepancy FM threshold with a 0.32 hash jitter; `drum` 1 = blue, 2 = red. */
export const b10FmThreshold = (x: number, y: number, drum: number): number =>
  frac(x * 0.7548776662 + y * 0.569840291 + 0.32 * hash(x + 977 * drum, y - drum));

/** Subtle paper fiber state (`0` / `1`) at an output pixel. */
export const b10Fiber = (x: number, y: number): number => (vnoise(x * 0.55, y * 0.09) > 0.62 ? 1 : 0);

/** High-clarity tone curve: white deadzone `d <= 0.08`, solid ink `d >= 0.86`, band `[0.08+0.2C .. 0.86-0.2C]` between. */
export function b10ShapeDensity(d: number, clarity: number): number {
  if (d <= 0.08) return 0;
  if (d >= 0.86) return 1;
  const lo = 0.08 + 0.2 * clarity, hi = 0.86 - 0.2 * clarity;
  const t = sat((d - lo) / Math.max(0.05, hi - lo));
  return t * t * (3 - 2 * t);
}

/** Subtractive Blue-Carve Law: a warm emitter / halo of strength `halo` lifts blue ink so red never sinks to ink-black. */
export const b10BlueCarve = (blue: number, halo: number): number => blue * (1 - 0.65 * sat(halo));

/**
 * Drum slip in plane pixels: explicit `drumSlipPx` wins; else `audioMod` gives `1.4 + 1.1 * subBass^1.8`
 * (`0` in an S2 vacuum, every band silent); else the `1.0 px` base.
 */
export function resolveB10DrumSlipPx(opts: Pick<CartridgeApplyOptions, 'drumSlipPx' | 'audioMod'>): number {
  if (opts.drumSlipPx !== undefined) {
    if (!Number.isFinite(opts.drumSlipPx)) throw new Error(`B10 v2: drumSlipPx must be finite, got ${opts.drumSlipPx}`);
    return Math.max(0, Math.min(2.5, opts.drumSlipPx));
  }
  const a = opts.audioMod;
  if (!a || a.subBass === undefined) return 1;
  if (a.subBass < 0.025 && (a.body ?? 0) < 0.025 && (a.transient ?? 0) < 0.02) return 0;
  return 1.4 + 1.1 * pow(sat(a.subBass), 1.8);
}

const isRegMark = (px: number, py: number, cx: number, cy: number, u: number): boolean => {
  const dx = px - cx, dy = py - cy, d = Math.sqrt(dx * dx + dy * dy);
  return Math.abs(d - 4.6 * u) < 0.85 * u || (d < 7.6 * u && (Math.abs(dx) < 0.75 * u || Math.abs(dy) < 0.75 * u));
};

interface B10ScreenLut {
  readonly W: number;
  readonly H: number;
  readonly fiber6: Uint8Array;
  readonly threshB: Float64Array;
  readonly threshR: Float64Array;
}
let cachedB10Lut: B10ScreenLut | null = null;
function getB10ScreenLut(W: number, H: number): B10ScreenLut {
  if (cachedB10Lut && cachedB10Lut.W === W && cachedB10Lut.H === H) return cachedB10Lut;
  const n = W * H;
  const fiber6 = new Uint8Array(n);
  const threshB = new Float64Array(n);
  const threshR = new Float64Array(n);
  for (let Y = 0; Y < H; Y++) {
    const row = Y * W;
    for (let X = 0; X < W; X++) {
      const p = row + X;
      fiber6[p] = b10Fiber(X, Y) * 6;
      threshB[p] = b10FmThreshold(X, Y, 1);
      threshR[p] = b10FmThreshold(X, Y, 2);
    }
  }
  cachedB10Lut = { W, H, fiber6, threshB, threshR };
  return cachedB10Lut;
}

/**
 * Screen blue / red ink density planes (`0..1`, `width * height`) into B10 palette indices (`fiber * 6 + inkState`).
 * `clarity` (`0..1`, optional) tightens the band and zeroes the drum slip where `C > 0.55`.
 */
export function screenB10RisoDrumsV2(blue: Float32Array, red: Float32Array, clarity: Float32Array | null, opts: B10RisoScreenOptions, out?: Uint8Array): Uint8Array {
  const { width: w, height: h } = opts;
  const n = w * h;
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) throw new Error(`screenB10RisoDrumsV2: bad size ${w}x${h}`);
  if (blue.length !== n || red.length !== n || (clarity && clarity.length !== n)) throw new Error(`screenB10RisoDrumsV2: planes must hold ${n} texels`);
  const s = opts.subpixel2x ? 2 : 1, W = w * s, H = h * s;
  const idx = out ?? new Uint8Array(W * H);
  if (idx.length !== W * H) throw new Error(`screenB10RisoDrumsV2: out has ${idx.length} bytes, need ${W * H}`);
  const { fiber6, threshB, threshR } = getB10ScreenLut(W, H);
  const slip = opts.drumSlipPx ?? 1;
  const slipX = Math.round(slip * s), slipY = Math.round(slip * 0.35 * s);
  const m = Math.max(0, Math.floor(opts.marginPx ?? 0));
  const marks = !!opts.registrationMarks && m >= 8, u = m / 16, mc = m / 2;
  for (let Y = 0; Y < H; Y++) {
    const y = (Y / s) | 0;
    const outRow = Y * W;
    for (let X = 0; X < W; X++) {
      const p = outRow + X;
      const k = y * w + ((X / s) | 0);
      let st = 0;
      if (marks && (isRegMark(X + 0.5, Y + 0.5, mc, mc, u) || isRegMark(X + 0.5, Y + 0.5, W - mc, mc, u) || isRegMark(X + 0.5, Y + 0.5, mc, H - mc, u) || isRegMark(X + 0.5, Y + 0.5, W - mc, H - mc, u))) {
        st = 3;
      } else if (X >= m && Y >= m && X < W - m && Y < H - m) {
        const c = clarity ? clarity[k] : 0;
        const lock = c > 0.55;
        const rx = Math.max(m, Math.min(W - m - 1, X - (lock ? 0 : slipX)));
        const ry = Math.max(m, Math.min(H - m - 1, Y - (lock ? 0 : slipY)));
        const rawB = blue[k], rawR = red[((ry / s) | 0) * w + ((rx / s) | 0)];
        if (rawB >= 0.965 || (rawB >= 0.91 && rawR >= 0.38)) st = 4;
        else {
          const sb = b10ShapeDensity(rawB, c), sr = b10ShapeDensity(rawR, c * 0.85);
          const inkB = sb >= 0.995 || (sb > 0.004 && sb > threshB[p]);
          const inkR = sr >= 0.995 || (sr > 0.004 && sr > threshR[p]);
          st = inkB && inkR ? 3 : inkB ? 2 : inkR ? 1 : 0;
        }
      }
      idx[p] = fiber6[p] + st;
    }
  }
  return idx;
}

export interface B10InkPlanes {
  readonly blue: Float32Array;
  readonly red: Float32Array;
  readonly clarity: Float32Array;
}

/**
 * G-buffer decomposition. Blue = shadowed tone + edges + rim; red = emission halo, accent part and warm albedo; blue is
 * carved under every halo. Clarity comes from `opts.clarity`, else interior normal / edge salience (`0` on the ground).
 */
export function decomposeB10Gbuffer(f: CartridgeSurfaceField, opts: Pick<CartridgeApplyOptions, 'clarity'> = {}): B10InkPlanes {
  const n = f.w * f.h;
  const cl = opts.clarity;
  if (cl && cl.length !== n) throw new Error(`B10 v2: clarity has ${cl.length} texels, need ${n}`);
  const cs = cl instanceof Uint8Array ? 1 / 255 : 1;
  const blue = new Float32Array(n), red = new Float32Array(n), clarity = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const inside = f.sdf[k] <= 0;
    if (inside) {
      const l = f.luma[k] * (0.65 + 0.35 * f.shadow[k]);
      const ink = sat(0.94 * (1 - l) + 0.45 * f.mag[k] + 0.25 * f.rim[k]);
      const halo = Math.max(f.spark[k], f.part[k] === PART_ACCENT ? 0.9 : 0);
      const warm = sat((f.albedoR[k] - 0.5 * (f.albedoG[k] + f.albedoB[k])) / 160);
      red[k] = sat(Math.max(halo, 0.85 * warm) + 0.2 * f.rim[k]);
      blue[k] = b10BlueCarve(ink, halo);
    }
    clarity[k] = cl ? sat(cl[k] * cs) : inside ? sat(0.45 + 0.55 * Math.max(f.mag[k], 1 - f.nz[k])) : 0;
  }
  return { blue, red, clarity };
}

/**
 * Full B10 v2 frame (`2x` with `opts.subpixel2x`). Honours `ground` (else the background is transparent), `mask`,
 * `region` and `out`; reuses `opts.field` when it matches the G-buffer.
 */
export function applyB10RisographV2(gbuf: CartridgeGbuffer, opts: CartridgeApplyOptions = {}): Image {
  const f = opts.field && opts.field.w === gbuf.width && opts.field.h === gbuf.height ? opts.field : buildCartridgeSurfaceField(gbuf, opts);
  const { blue, red, clarity } = decomposeB10Gbuffer(f, opts);
  const w = f.w, h = f.h, s = opts.subpixel2x ? 2 : 1, W = w * s, H = h * s;
  const idx = screenB10RisoDrumsV2(blue, red, clarity, { width: w, height: h, drumSlipPx: resolveB10DrumSlipPx(opts), subpixel2x: opts.subpixel2x });
  const rgba = opts.out ?? new Uint8Array(W * H * 4);
  if (rgba.length !== W * H * 4) throw new Error(`CartridgeApplyOptions.out has ${rgba.length} bytes, need ${W * H * 4}`);
  const { mask, region } = opts;
  if (mask && mask.length !== w * h) throw new Error(`CartridgeApplyOptions.mask has ${mask.length} bytes, need ${w * h}`);
  const ground = opts.ground ?? false;
  for (let Y = 0; Y < H; Y++) {
    const y = (Y / s) | 0;
    for (let X = 0; X < W; X++) {
      const x = (X / s) | 0, k = y * w + x, o = (Y * W + X) * 4;
      const inRegion = !region || ((x - region.cx) * (x - region.cx) + (y - region.cy) * (y - region.cy) <= region.r * region.r) !== !!region.outside;
      if ((mask && !mask[k]) || !inRegion || (!ground && f.sdf[k] > 0)) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = rgba[o + 3] = 0;
        continue;
      }
      const p = idx[Y * W + X] * 3;
      rgba[o] = B10_PALETTE_16_RGB[p];
      rgba[o + 1] = B10_PALETTE_16_RGB[p + 1];
      rgba[o + 2] = B10_PALETTE_16_RGB[p + 2];
      rgba[o + 3] = 255;
    }
  }
  return { width: W, height: H, rgba };
}

// Opt-in: only frames that pass a v13.1 screen input take the v2 path, so legacy B10 goldens stay byte-identical.
registerCartridgeScreenOverride('risograph_2ink_fm', (spec, field, gbuf, opts) =>
  spec.kernel === 'risograph_2drum' && (opts.clarity || opts.drumSlipPx !== undefined || opts.subpixel2x || opts.audioMod)
    ? applyB10RisographV2(gbuf, { ...opts, field })
    : null,
);

// ---------------------------------------------------------------------------------------------------------
// B10 v3: Rotated 15 deg / 75 deg AM Halftone Screens + Monotone 2-Ink Physical Multiply Separation
// (paper -> red midtone -> blue shadow -> overprint plum, zero phantom 3rd black state, whole-plate float slip)
// ---------------------------------------------------------------------------------------------------------

const DEG15_RAD = (15 * 3.141592653589793) / 180;
const DEG75_RAD = (75 * 3.141592653589793) / 180;
const COS_15 = cos(DEG15_RAD);
const SIN_15 = sin(DEG15_RAD);
const COS_75 = cos(DEG75_RAD);
const SIN_75 = sin(DEG75_RAD);

function smooth01(e0: number, e1: number, x: number): number {
  const t = sat((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Rotated Euclidean-cosine AM halftone threshold (`drum = 1` -> `75 deg` Blue, `drum = 2` -> `15 deg` Red).
 * Returns a uniform monotone spot threshold in `[0.01 .. 0.99]`.
 */
export function b10RotatedAmThreshold(x: number, y: number, drum: 1 | 2, cellPx = 3.6): number {
  const invCell = 1 / Math.max(1.25, cellPx);
  const c = drum === 2 ? COS_15 : COS_75;
  const s = drum === 2 ? SIN_15 : SIN_75;
  const u = (x * c - y * s) * invCell;
  const v = (x * s + y * c) * invCell;
  const fx = frac(u) - 0.5;
  const fy = frac(v) - 0.5;
  const spot = 0.5 - 0.25 * (cos(fx * TAU) + cos(fy * TAU));
  const soyGrain = 0.028 * (hash(Math.floor(x) + 499 * drum, Math.floor(y) - drum) - 0.5);
  return Math.max(0.01, Math.min(0.99, spot + soyGrain));
}

export interface B10Monotone2InkDensities {
  readonly redDensity: number;
  readonly blueDensity: number;
}

/**
 * Monotone 2-ink duotone separation (`paper -> red midtone -> blue shadow -> overprint plum`):
 * neutral grey 3D surfaces print clean warm paper in highlights, vibrant vermilion-red halftone
 * across midtones, crisp soy-blue in lower midtones/shadows, and subtractive overprint plum in deep creases.
 */
export function separateB10Monotone2Ink(inp: {
  readonly luma: number;
  readonly shadow?: number;
  readonly edgeMag?: number;
  readonly rim?: number;
  readonly warmAlbedo?: number;
  readonly halo?: number;
}): B10Monotone2InkDensities {
  const sh = inp.shadow === undefined ? 1 : sat(inp.shadow);
  const edge = sat(inp.edgeMag ?? 0);
  const rim = sat(inp.rim ?? 0);
  const warm = sat(inp.warmAlbedo ?? 0);
  const halo = sat(inp.halo ?? 0);

  const litTone = sat(inp.luma * (0.62 + 0.38 * sh));
  const darkness = 1 - litTone;

  // Red midtone curve: opens cleanly on highlights (darkness <= 0.09), builds rich midtone body (0.10..0.55),
  // and holds ~0.56 into shadows so red x blue overprints into warm aubergine plum.
  const redMid = smooth01(0.09, 0.44, darkness) * (1 - 0.28 * smooth01(0.62, 1.0, darkness));
  const redDensity = sat(Math.max(halo, redMid * 0.84 + 0.42 * warm + 0.15 * rim));

  // Blue shadow curve: zero in highlights & upper midtones (darkness <= 0.38) so red midtones stay pure,
  // ramping into shadows + crisp contour edges; carved back under warm focal halos.
  const blueShadow = smooth01(0.38, 0.92, darkness);
  const rawBlue = sat(blueShadow * 0.94 + edge * 0.44 + rim * 0.16 * smooth01(0.32, 0.82, darkness));
  const blueDensity = b10BlueCarve(rawBlue, halo);

  return { redDensity, blueDensity };
}

export interface B10RisographV3SampleInput {
  readonly x: number;
  readonly y: number;
  readonly luma: number;
  /** Optional pre-slipped red density (`0..1`); derived from `luma` via `separateB10Monotone2Ink` when omitted. */
  readonly redDensityOverride?: number;
  readonly shadow?: number;
  readonly edgeMag?: number;
  readonly rim?: number;
  readonly inside?: boolean;
  readonly isAccent?: boolean;
  readonly warmAlbedo?: number;
  readonly spark?: number;
  readonly cellPx?: number;
  /** Whole-plate floating-point red-drum registration slip in pixels (default `1.0`). */
  readonly drumSlipPx?: number;
}

export interface B10RisographV3SampleResult {
  readonly rgb: [number, number, number];
  readonly redDensity: number;
  readonly blueDensity: number;
  readonly redCov: number;
  readonly blueCov: number;
  readonly state: 'paper' | 'red' | 'blue' | 'plum';
}

const PAPER_V3 = [250, 246, 238] as const; // #FAF6EE warm cotton stock
const T_RED_V3 = [249 / 250, 72 / 246, 57 / 238] as const; // #F94839 fluorescent vermilion transmittance
const T_BLUE_V3 = [25 / 250, 51 / 246, 90 / 238] as const; // #19335A federal soy-blue transmittance

/**
 * Evaluate one pixel of the B10 v3 physical 2-ink rotated-AM Risograph press model.
 * Strictly 4 physical states (`paper`, `red`, `blue`, `plum` via subtractive multiply — zero phantom black 3rd ink).
 */
export function evalB10RisographV3(inp: B10RisographV3SampleInput): B10RisographV3SampleResult {
  const fib = b10Fiber(Math.floor(inp.x), Math.floor(inp.y)) ? 0.968 : 1.0;
  if (inp.inside === false) {
    return {
      rgb: [Math.round(PAPER_V3[0] * fib), Math.round(PAPER_V3[1] * fib), Math.round(PAPER_V3[2] * fib)],
      redDensity: 0,
      blueDensity: 0,
      redCov: 0,
      blueCov: 0,
      state: 'paper',
    };
  }

  const halo = Math.max(inp.spark ?? 0, inp.isAccent ? 0.94 : 0);
  const sep = separateB10Monotone2Ink({
    luma: inp.luma,
    shadow: inp.shadow,
    edgeMag: inp.edgeMag,
    rim: inp.rim,
    warmAlbedo: inp.warmAlbedo,
    halo,
  });
  const redDensity = inp.redDensityOverride !== undefined ? sat(inp.redDensityOverride) : sep.redDensity;
  const blueDensity = sep.blueDensity;

  const cellPx = inp.cellPx ?? 3.6;
  const slip = inp.drumSlipPx ?? 1.0;
  const rx = inp.x - slip;
  const ry = inp.y - slip * 0.38;

  const thB = b10RotatedAmThreshold(inp.x + 0.5, inp.y + 0.5, 1, cellPx);
  const thR = b10RotatedAmThreshold(rx + 0.5, ry + 0.5, 2, cellPx);

  // Crisp soy-ink dot edge (~0.045 press dot gain shoulder) while preserving discrete halftone dot structure.
  const redCov = redDensity <= 0.01 ? 0 : redDensity >= 0.985 ? 1 : smooth01(thR - 0.025, thR + 0.025, redDensity);
  const blueCov = blueDensity <= 0.01 ? 0 : blueDensity >= 0.985 ? 1 : smooth01(thB - 0.025, thB + 0.025, blueDensity);

  // Physical two-ink subtractive multiply transmittance with translucent soy-pigment plum scatter.
  const over = redCov * blueCov;
  const trR = (1 - redCov * (1 - T_RED_V3[0])) * (1 - blueCov * (1 - T_BLUE_V3[0])) + over * 0.044;
  const trG = (1 - redCov * (1 - T_RED_V3[1])) * (1 - blueCov * (1 - T_BLUE_V3[1])) + over * 0.024;
  const trB = (1 - redCov * (1 - T_RED_V3[2])) * (1 - blueCov * (1 - T_BLUE_V3[2])) + over * 0.078;

  const r = Math.round(PAPER_V3[0] * fib * sat(trR));
  const g = Math.round(PAPER_V3[1] * fib * sat(trG));
  const b = Math.round(PAPER_V3[2] * fib * sat(trB));

  const hitR = redCov >= 0.5;
  const hitB = blueCov >= 0.5;
  const state: B10RisographV3SampleResult['state'] =
    hitR && hitB ? 'plum' : hitB ? 'blue' : hitR ? 'red' : 'paper';

  return {
    rgb: [r, g, b],
    redDensity,
    blueDensity,
    redCov,
    blueCov,
    state,
  };
}

export interface B10RisographV3Options extends CartridgeApplyOptions {
  /** AM halftone screen period in output pixels (default `3.6`). */
  readonly cellPx?: number;
}

function samplePlaneBilinear(plane: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const cx = fx < 0 ? 0 : fx > w - 1 ? w - 1 : fx;
  const cy = fy < 0 ? 0 : fy > h - 1 ? h - 1 : fy;
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = cx - x0;
  const ty = cy - y0;
  const top = plane[y0 * w + x0] + (plane[y0 * w + x1] - plane[y0 * w + x0]) * tx;
  const bot = plane[y1 * w + x0] + (plane[y1 * w + x1] - plane[y1 * w + x0]) * tx;
  return top + (bot - top) * ty;
}

/**
 * Full-frame B10 v3 Risograph renderer (`applyB10RisographV3`):
 *  - Decomposes the G-buffer through monotone 2-ink separation (rich red midtones on neutral grey 3D forms!).
 *  - Shifts the entire red ink plate by continuous floating-point `drumSlipPx` via bilinear plane interpolation.
 *  - Screens Red at `15 deg` and Blue at `75 deg` with physical subtractive multiply (`paper -> red -> blue -> plum`).
 */
export function applyB10RisographV3(gbuf: CartridgeGbuffer, opts: B10RisographV3Options = {}): Image {
  const f =
    opts.field && opts.field.w === gbuf.width && opts.field.h === gbuf.height
      ? opts.field
      : buildCartridgeSurfaceField(gbuf, opts);
  const w = f.w;
  const h = f.h;
  const s = opts.subpixel2x ? 2 : 1;
  const W = w * s;
  const H = h * s;
  const n = w * h;

  const redPlane = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    if (f.sdf[k] > 0) continue;
    const halo = Math.max(f.spark[k], f.part[k] === PART_ACCENT ? 0.94 : 0);
    const warm = sat((f.albedoR[k] - 0.5 * (f.albedoG[k] + f.albedoB[k])) / 160);
    redPlane[k] = separateB10Monotone2Ink({
      luma: f.luma[k],
      shadow: f.shadow[k],
      edgeMag: f.mag[k],
      rim: f.rim[k],
      warmAlbedo: warm,
      halo,
    }).redDensity;
  }

  const rgba = opts.out ?? new Uint8Array(W * H * 4);
  if (rgba.length !== W * H * 4) {
    throw new Error(`applyB10RisographV3: out has ${rgba.length} bytes, need ${W * H * 4}`);
  }
  const { mask, region } = opts;
  if (mask && mask.length !== n) {
    throw new Error(`applyB10RisographV3: mask has ${mask.length} bytes, need ${n}`);
  }

  const ground = opts.ground ?? false;
  const slipPlanePx = resolveB10DrumSlipPx(opts);
  const slipOutPx = slipPlanePx * s;
  const cellPx = (opts.cellPx ?? 3.6) * s;

  for (let Y = 0; Y < H; Y++) {
    const fy = (Y + 0.5) / s - 0.5;
    const y = (Y / s) | 0;
    for (let X = 0; X < W; X++) {
      const fx = (X + 0.5) / s - 0.5;
      const x = (X / s) | 0;
      const k = y * w + x;
      const o = (Y * W + X) * 4;
      const inRegion =
        !region ||
        ((x - region.cx) * (x - region.cx) + (y - region.cy) * (y - region.cy) <= region.r * region.r) !==
          !!region.outside;
      const insideBlue = f.sdf[k] <= 0;
      const slippedRed = samplePlaneBilinear(redPlane, w, h, fx - slipPlanePx, fy - slipPlanePx * 0.38);
      const anyInk = insideBlue || slippedRed > 0.02;

      if ((mask && !mask[k]) || !inRegion || (!ground && !anyInk)) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = rgba[o + 3] = 0;
        continue;
      }

      if (!anyInk) {
        const paperSample = evalB10RisographV3({ x: X, y: Y, luma: 1, inside: false });
        rgba[o] = paperSample.rgb[0];
        rgba[o + 1] = paperSample.rgb[1];
        rgba[o + 2] = paperSample.rgb[2];
        rgba[o + 3] = 255;
        continue;
      }

      const warm = insideBlue ? sat((f.albedoR[k] - 0.5 * (f.albedoG[k] + f.albedoB[k])) / 160) : 0;
      const res = evalB10RisographV3({
        x: X,
        y: Y,
        luma: insideBlue ? f.luma[k] : 1,
        redDensityOverride: slippedRed,
        shadow: insideBlue ? f.shadow[k] : 1,
        edgeMag: insideBlue ? f.mag[k] : 0,
        rim: insideBlue ? f.rim[k] : 0,
        inside: true,
        isAccent: insideBlue && f.part[k] === PART_ACCENT,
        warmAlbedo: warm,
        spark: insideBlue ? f.spark[k] : 0,
        cellPx,
        drumSlipPx: slipOutPx,
      });
      rgba[o] = res.rgb[0];
      rgba[o + 1] = res.rgb[1];
      rgba[o + 2] = res.rgb[2];
      rgba[o + 3] = 255;
    }
  }
  return { width: W, height: H, rgba };
}
