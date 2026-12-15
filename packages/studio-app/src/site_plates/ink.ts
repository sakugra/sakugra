/**
 * Shared Copperplate & Riso press helpers for the site hero plates: SDF coverage primitives, seeded paper
 * noise and the three-drum press that turns per-pixel ink coverage into a composite on vellum plus
 * transparent single-ink separation layers (vermilion riso, soy-cobalt rig, carbon-black burin key).
 */
import { Xoshiro128 } from '@sakugra/contracts';

export const PAPER = [0xf2, 0xea, 0xd9] as const; // warm rag / antique vellum
export const INK = [0x12, 0x10, 0x0e] as const; // carbon-black burin key
export const RED = [0xff, 0x3f, 0x2e] as const; // riso vermilion
export const COB = [0x1d, 0x3b, 0x72] as const; // soy cobalt

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (e0: number, e1: number, v: number): number => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
/** Area coverage of an SDF edge at pixel size px (analytic box-filter AA). */
export const aa = (d: number, px: number): number => clamp01(0.5 - d / px);
/** Coverage of a hairline of half-width h; sub-pixel lines fade by area instead of smearing to 50%. */
export const hairline = (dc: number, h: number, px: number): number =>
  clamp01((h - Math.abs(dc)) / px + 0.5) * Math.min(1, (2 * h) / px);

/** Deterministic 128x128 value-noise lattice: paper tooth and drum mottle. */
export function makeVnoise(seed: number): (x: number, y: number) => number {
  const NG = 128;
  const lat = new Float64Array(NG * NG);
  const rng = new Xoshiro128(seed);
  for (let i = 0; i < lat.length; i++) lat[i] = rng.nextFloat();
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let fx = x - xi;
    let fy = y - yi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = xi & (NG - 1);
    const y0 = yi & (NG - 1);
    const x1 = (x0 + 1) & (NG - 1);
    const y1 = (y0 + 1) & (NG - 1);
    const a = lat[y0 * NG + x0];
    const b = lat[y0 * NG + x1];
    const c = lat[y1 * NG + x0];
    const d = lat[y1 * NG + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

/** Integer hash -> [0,1): stochastic stipple that is a pure function of the pixel address. */
export function hash01(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface PressedPlate {
  width: number;
  height: number;
  composite: Uint8Array;
  vermilion: Uint8Array;
  cobalt: Uint8Array;
  key: Uint8Array;
}

/** Per-pixel coverage of each drum (0..1) and the paper shade multiplier. */
export interface DrumCoverage {
  red: Float32Array;
  cob: Float32Array;
  ink: Float32Array;
  shade: Float32Array;
}

export function newDrums(width: number, height: number): DrumCoverage {
  const n = width * height;
  return { red: new Float32Array(n), cob: new Float32Array(n), ink: new Float32Array(n), shade: new Float32Array(n) };
}

/**
 * Press: drums multiply over shaded vellum for the composite; each separation is its ink colour with
 * alpha = coverage, so stacking the three layers with `mix-blend-mode: multiply` over rag re-prints it.
 */
export function press(width: number, height: number, d: DrumCoverage): PressedPlate {
  const n = width * height;
  const composite = new Uint8Array(n * 4);
  const layer = (cov: Float32Array, rgb: readonly number[]): Uint8Array => {
    const out = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = Math.round(clamp01(cov[i]) * 255);
      if (a === 0) continue; // fully transparent pixels stay 0,0,0,0 so the palette collapses
      out[i * 4] = rgb[0];
      out[i * 4 + 1] = rgb[1];
      out[i * 4 + 2] = rgb[2];
      out[i * 4 + 3] = a;
    }
    return out;
  };
  for (let i = 0; i < n; i++) {
    const r = clamp01(d.red[i]);
    const b = clamp01(d.cob[i]);
    const k = clamp01(d.ink[i]);
    for (let c = 0; c < 3; c++) {
      const p = PAPER[c] * d.shade[i];
      const v = p * (1 + r * (RED[c] / PAPER[c] - 1)) * (1 + b * (COB[c] / PAPER[c] - 1)) * (1 + k * (INK[c] / PAPER[c] - 1));
      composite[i * 4 + c] = Math.round(v < 0 ? 0 : v > 255 ? 255 : v);
    }
    composite[i * 4 + 3] = 255;
  }
  return { width, height, composite, vermilion: layer(d.red, RED), cobalt: layer(d.cob, COB), key: layer(d.ink, INK) };
}

/** Vellum: soft laid fibres + tooth (unit coords, ~1 unit = plate height). */
export const vellum = (vn: (x: number, y: number) => number, x: number, y: number): number =>
  1 - (0.026 * vn(x * 14 + 2.1, y * 220 + 0.3) + 0.022 * vn(x * 160 + 7.7, y * 160 + 1.9) - 0.024);

/**
 * Museum plate furniture shared by both heroes, in plate units (v in [-0.5, 0.5], u in [-W/2H, W/2H]):
 * an impressed double-rule plate mark and per-drum riso registration targets in the rag margin.
 * Returns [ink, cob, red] contributions.
 */
export function plateFurniture(u: number, v: number, hu: number, px: number, out: Float64Array): void {
  const MARK = 0.06; // rag margin to the plate mark
  const pu = hu - MARK;
  const pv = 0.5 - MARK;
  const box = (iu: number, iv: number): number => Math.max(Math.abs(u) - iu, Math.abs(v) - iv);
  const outer = box(pu, pv);
  const inner = box(pu - 0.009, pv - 0.009);
  let ink = Math.max(hairline(outer, 0.0016, px), hairline(inner, 0.0006, px));
  // Registration targets centred in the margin at each corner, one per drum, each off-register by its drum.
  const cu = hu - MARK / 2;
  const cv = 0.5 - MARK / 2;
  const target = (du: number, dv: number): number => {
    const x = Math.abs(u) - cu - du;
    const y = Math.abs(v) - cv - dv;
    const r = Math.sqrt(x * x + y * y);
    const cross = Math.max(hairline(x, 0.0007, px) * aa(Math.abs(y) - 0.016, px), hairline(y, 0.0007, px) * aa(Math.abs(x) - 0.016, px));
    return Math.max(hairline(r - 0.0095, 0.0007, px), cross);
  };
  ink = Math.max(ink, target(0, 0));
  // Registration ticks at the plate-mark midpoints (cobalt rig drum).
  const tickU = hairline(u, 0.0008, px) * aa(Math.abs(Math.abs(v) - pv) - 0.02, px) * aa(pv - Math.abs(v) - 0.0001, px);
  const tickV = hairline(v, 0.0008, px) * aa(Math.abs(Math.abs(u) - pu) - 0.02, px) * aa(pu - Math.abs(u) - 0.0001, px);
  out[0] = ink;
  out[1] = Math.max(target(0.0018, -0.0012), tickU, tickV);
  out[2] = target(-0.0021, 0.0015);
}
