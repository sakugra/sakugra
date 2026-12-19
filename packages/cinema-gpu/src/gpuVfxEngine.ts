/**
 * Unified Deterministic VFX & AOV Stylization Engine (`gpuVfxEngine.ts`).
 *
 * Pure browser + Node module (zero `node:*` imports, `ai_generated_pixels: 0`).
 * Implements Sakugra's declarative `VfxPassGraph`:
 *  - 8 AOV stylization looks (`cel_halftone`, `riso_woodblock`, `charcoal_copper`, `ova_painterly`,
 *    `ascii_c11`, `ink_lineart`, `chalk_e24`, `engraving_b06`) with `characterOnly` masking
 *  - 3 analog optical passes (`minidv_2000s`, `vhs_1998_nightshot`, `rov_abyssal_dome`)
 *  - 7 beat-drop / anime FX operators (`sakuga_impact_frame`, `dual_cartridge_cut`, `vacuum_freeze`,
 *    `inner_ear_tinnitus_zoom`, `curl_noise_particles`, `voronoi_shatter_overlay`, `volumetric_mist_beams`)
 *  - 4 procedural 2D anime cel FX card generators (`cel_smoke_ring`, `cel_lightning`, `cel_slash`, `floor_cracks`)
 */
import { atan2, cos, exp, pow, sin } from '@sakugra/contracts';
import type { AnimeCelCardKind, VfxOperatorId, VfxOpticalId, VfxStyleLookId } from './wgslShaders.ts';

export type { AnimeCelCardKind, VfxOperatorId, VfxOpticalId, VfxStyleLookId } from './wgslShaders.ts';

export interface VfxAovBuffers {
  readonly width: number;
  readonly height: number;
  readonly beautyRgba: Uint8Array;
  readonly normalRgba?: Uint8Array;
  readonly depth?: Float32Array;
  readonly charMask?: Uint8Array;
  readonly fxMask?: Uint8Array;
}

export type VfxPassNode =
  | {
      readonly kind: 'aov_style';
      readonly look: VfxStyleLookId;
      readonly intensity?: number;
      readonly characterOnly?: boolean;
      readonly inkWeight?: number;
      readonly seed?: number;
    }
  | {
      readonly kind: 'optical';
      readonly effect: VfxOpticalId;
      readonly intensity?: number;
      readonly frame?: number;
      readonly seed?: number;
    }
  | {
      readonly kind: 'operator';
      readonly op: VfxOperatorId;
      readonly intensity?: number;
      readonly frame?: number;
      readonly seed?: number;
      readonly secondaryLook?: VfxStyleLookId;
      readonly splitRatio?: number;
      readonly focalX?: number;
      readonly focalY?: number;
    }
  | {
      readonly kind: 'cel_card';
      readonly card: AnimeCelCardKind;
      readonly anchorX?: number;
      readonly anchorY?: number;
      readonly velocityX?: number;
      readonly velocityY?: number;
      readonly radiusPx?: number;
      readonly intensity?: number;
      readonly seed?: number;
    };

export interface VfxPassGraph {
  readonly passes: readonly VfxPassNode[];
  readonly capturePassPeels?: boolean;
}

export interface VfxPassPeel {
  readonly name: string;
  readonly rgba: Uint8Array;
}

export interface VfxPassGraphResult {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly passesApplied: readonly string[];
  readonly passPeels: readonly VfxPassPeel[];
  readonly zero_ai_attestation: {
    readonly ai_generated_pixels: 0;
    readonly deterministic_reproducible: true;
  };
}

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const clamp255 = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
const fract = (v: number): number => v - Math.floor(v);
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-6));
  return t * t * (3 - 2 * t);
};
const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function hash21(x: number, y: number, seed: number): number {
  let h = (Math.imul((x | 0) ^ 0x9e3779b1, 374761393) + Math.imul((y | 0) ^ 0x85ebca77, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise2d(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy, seed);
  const b = hash21(ix + 1, iy, seed);
  const c = hash21(ix, iy + 1, seed);
  const d = hash21(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function readNormal(normalRgba: Uint8Array | undefined, idx4: number): readonly [number, number, number] {
  if (!normalRgba || idx4 + 2 >= normalRgba.length) return [0, 0, 1];
  const nx = (normalRgba[idx4] / 255) * 2 - 1;
  const ny = (normalRgba[idx4 + 1] / 255) * 2 - 1;
  const nz = (normalRgba[idx4 + 2] / 255) * 2 - 1;
  const len = Math.hypot(nx, ny, nz);
  return len > 0.01 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
}

function readMask(mask: Uint8Array | undefined, pxIdx: number, totalPx: number): number {
  if (!mask || mask.length === 0) return 1;
  if (mask.length === totalPx) return mask[pxIdx] / 255;
  const i4 = pxIdx * 4;
  return i4 < mask.length ? mask[i4] / 255 : 1;
}

function sampleClampedRgb(buf: Uint8Array, w: number, h: number, x: number, y: number): readonly [number, number, number] {
  const cx = x < 0 ? 0 : x >= w ? w - 1 : x;
  const cy = y < 0 ? 0 : y >= h ? h - 1 : y;
  const o = (cy * w + cx) * 4;
  return [buf[o] / 255, buf[o + 1] / 255, buf[o + 2] / 255];
}

function edgeStrength(
  rgb: Uint8Array,
  normalRgba: Uint8Array | undefined,
  depth: Float32Array | undefined,
  w: number,
  h: number,
  x: number,
  y: number,
): number {
  const xL = x > 0 ? x - 1 : 0;
  const xR = x + 1 < w ? x + 1 : w - 1;
  const yU = y > 0 ? y - 1 : 0;
  const yD = y + 1 < h ? y + 1 : h - 1;
  const cL = sampleClampedRgb(rgb, w, h, xL, y);
  const cR = sampleClampedRgb(rgb, w, h, xR, y);
  const cU = sampleClampedRgb(rgb, w, h, x, yU);
  const cD = sampleClampedRgb(rgb, w, h, x, yD);
  let e = (Math.abs(luma(...cR) - luma(...cL)) + Math.abs(luma(...cD) - luma(...cU))) * 1.4;
  if (normalRgba && normalRgba.length >= w * h * 4) {
    const nL = readNormal(normalRgba, (y * w + xL) * 4);
    const nR = readNormal(normalRgba, (y * w + xR) * 4);
    const nU = readNormal(normalRgba, (yU * w + x) * 4);
    const nD = readNormal(normalRgba, (yD * w + x) * 4);
    const ne =
      Math.hypot(nR[0] - nL[0], nR[1] - nL[1], nR[2] - nL[2]) +
      Math.hypot(nD[0] - nU[0], nD[1] - nU[1], nD[2] - nU[2]);
    if (ne * 0.72 > e) e = ne * 0.72;
  }
  if (depth && depth.length >= w * h) {
    const de = (Math.abs(depth[y * w + xR] - depth[y * w + xL]) + Math.abs(depth[yD * w + x] - depth[yU * w + x])) * 5.0;
    if (de > e) e = de;
  }
  return smoothstep(0.24, 0.72, e);
}

/** Execute one of the 8 AOV stylization looks with optional `characterOnly` masking. */
function applyAovStylePass(
  src: Uint8Array,
  aov: VfxAovBuffers,
  look: VfxStyleLookId,
  intensity: number,
  characterOnly: boolean,
  inkWeight: number,
  seed: number,
): Uint8Array {
  const { width: w, height: h } = aov;
  const totalPx = w * h;
  const out = new Uint8Array(src.length);
  const amt = clamp01(intensity);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const pi = y * w + x;
      const o = pi * 4;
      const r0 = src[o] / 255;
      const g0 = src[o + 1] / 255;
      const b0 = src[o + 2] / 255;
      const a0 = src[o + 3];
      const mask = readMask(aov.charMask, pi, totalPx);
      const blend = characterOnly ? amt * mask : amt;
      if (blend <= 0.001) {
        out[o] = src[o];
        out[o + 1] = src[o + 1];
        out[o + 2] = src[o + 2];
        out[o + 3] = a0;
        continue;
      }

      const [nx, ny, nz] = readNormal(aov.normalRgba, o);
      const lum = luma(r0, g0, b0);
      const edge = edgeStrength(src, aov.normalRgba, aov.depth, w, h, x, y) * inkWeight;
      const tooth = noise2d(x * 0.35, y * 0.35, seed);
      let r = r0;
      let g = g0;
      let b = b0;

      if (look === 'cel_halftone') {
        const lift = pow(clamp01(lum), 0.8);
        const ql = (Math.floor(lift * 5) + smoothstep(0.32, 0.68, fract(lift * 5))) / 5;
        const sc = ql / Math.max(lum, 0.015);
        r = r0 * sc;
        g = g0 * sc;
        b = b0 * sc;
        const rx = x * 0.866 - y * 0.5;
        const ry = x * 0.5 + y * 0.866;
        const dist = Math.hypot(fract(rx / 7.5) - 0.5, fract(ry / 7.5) - 0.5);
        const shadBand = smoothstep(0.48, 0.14, lift) * smoothstep(0.03, 0.1, lift);
        const dot = dist < Math.sqrt(clamp01(shadBand * 0.62)) * 0.54 ? 1 : 0;
        const dotMix = dot * 0.34;
        r = r * (1 - dotMix) + 0.03 * dotMix;
        g = g * (1 - dotMix) + 0.03 * dotMix;
        b = b * (1 - dotMix) + 0.04 * dotMix;
        const rim = pow(clamp01(1 - Math.abs(nz)), 2.2) * mask * 0.36;
        r += rim * 0.96;
        g += rim * 0.78;
        b += rim * 0.52;
        const ink = clamp01(edge * 0.88);
        r = r * (1 - ink) + 0.04 * ink;
        g = g * (1 - ink) + 0.04 * ink;
        b = b * (1 - ink) + 0.05 * ink;
      } else if (look === 'riso_woodblock') {
        const paper = 0.92 + 0.1 * tooth;
        const pr = 0.94 * paper;
        const pg = 0.9 * paper;
        const pb = 0.83 * paper;
        const cut = fract(x * 0.24 + y * 0.18 + nx * 4.8 - ny * 4.0 + tooth * 0.7);
        const prussian = cut < 1 - pow(clamp01(lum), 0.74) ? 0.86 : 0;
        const warm = clamp01((r0 - b0 * 0.85) * 1.8);
        const red = clamp01((r0 - Math.max(g0, b0) * 0.9) * 2.4);
        r = pr * (1 - prussian) + 0.11 * prussian;
        g = pg * (1 - prussian) + 0.24 * prussian;
        b = pb * (1 - prussian) + 0.45 * prussian;
        r = r * (1 - warm * 0.42) + 0.88 * warm * 0.42;
        g = g * (1 - warm * 0.42) + 0.58 * warm * 0.42;
        b = b * (1 - warm * 0.42) + 0.18 * warm * 0.42;
        r = r * (1 - red * 0.52) + 0.84 * red * 0.52;
        g = g * (1 - red * 0.52) + 0.21 * red * 0.52;
        b = b * (1 - red * 0.52) + 0.12 * red * 0.52;
      } else if (look === 'charcoal_copper') {
        const h1 = fract((x + y) * 0.22 + nx * 3.0);
        const h2 = fract((x - y) * 0.22 + ny * 3.0);
        const hatch = (lum < 0.58 && h1 < 0.25) || (lum < 0.3 && h2 < 0.25) ? 0.78 : 0;
        const paper = 0.88 + 0.12 * tooth;
        const baseL = (0.36 + 0.64 * lum) * paper;
        const copper = clamp01((r0 - b0) * 1.5) * 0.55;
        r = (baseL * 0.96) * (1 - hatch) + 0.08 * hatch;
        g = (baseL * 0.91) * (1 - hatch) + 0.075 * hatch;
        b = (baseL * 0.84) * (1 - hatch) + 0.07 * hatch;
        r = r * (1 - copper) + 0.84 * copper;
        g = g * (1 - copper) + 0.28 * copper;
        b = b * (1 - copper) + 0.14 * copper;
      } else if (look === 'ova_painterly') {
        const [rL, gL, bL] = sampleClampedRgb(src, w, h, x - 1, y);
        const [rR, gR, bR] = sampleClampedRgb(src, w, h, x + 1, y);
        const paintR = (r0 * 2 + rL + rR) * 0.25;
        const paintG = (g0 * 2 + gL + gR) * 0.25;
        const paintB = (b0 * 2 + bL + bR) * 0.25;
        const ql = Math.round(lum * 6) / 6;
        const sc = ql / Math.max(lum, 0.02);
        const celMix = mask * 0.65;
        r = paintR * (1 - celMix) + r0 * sc * celMix;
        g = paintG * (1 - celMix) + g0 * sc * celMix;
        b = paintB * (1 - celMix) + b0 * sc * celMix;
        const ink = clamp01(edge * (0.45 + 0.45 * mask));
        r = r * (1 - ink) + 0.05 * ink;
        g = g * (1 - ink) + 0.045 * ink;
        b = b * (1 - ink) + 0.06 * ink;
      } else if (look === 'ascii_c11') {
        const cx = x % 6;
        const cy = y % 8;
        const cellLum = luma(...sampleClampedRgb(src, w, h, x - cx + 3, y - cy + 4));
        const glyphOn =
          edge > 0.35
            ? cx === 2 || cy === 3
            : cellLum > 0.72
              ? cx >= 1 && cx <= 4 && cy >= 1 && cy <= 6
              : cellLum > 0.42
                ? (cx === 2 || cx === 3) && cy >= 2 && cy <= 5
                : cellLum > 0.2
                  ? cx === 2 && cy === 4
                  : false;
        r = glyphOn ? 0.14 + r0 * 0.78 : 0.04;
        g = glyphOn ? 0.92 * Math.max(0.45, g0) : 0.06;
        b = glyphOn ? 0.58 + b0 * 0.36 : 0.05;
      } else if (look === 'ink_lineart') {
        const paper = 0.95 + 0.05 * tooth;
        const ink = clamp01(edge * 1.1 + (lum < 0.22 ? 0.72 : 0));
        r = 0.97 * paper * (1 - ink) + 0.07 * ink;
        g = 0.95 * paper * (1 - ink) + 0.07 * ink;
        b = 0.91 * paper * (1 - ink) + 0.065 * ink;
      } else if (look === 'chalk_e24') {
        const stip = hash21(x, y, seed + 19) < clamp01(lum * 1.25 + edge * 0.8) ? 1 : 0;
        const glow = clamp01(edge * 1.2 + Math.max(0, lum - 0.55) * 1.4);
        r = (0.04 + 0.16 * r0) * (1 - stip * 0.55) + glow * 0.28;
        g = (0.05 + 0.28 * g0) * (1 - stip * 0.2) + glow * 0.86;
        b = (0.09 + 0.42 * b0) + glow * 0.92;
      } else {
        // engraving_b06: copperplate burin line modulation
        const phase = y * 0.48 + sin(x * 0.06 + nx * 2.5) * 1.4;
        const line = fract(phase);
        const ink = line < clamp01((1 - lum) * 0.92 + edge * 0.35) ? 0.92 : 0;
        const paper = 0.95 + 0.05 * tooth;
        r = 0.97 * paper * (1 - ink) + 0.08 * ink;
        g = 0.95 * paper * (1 - ink) + 0.075 * ink;
        b = 0.91 * paper * (1 - ink) + 0.07 * ink;
      }

      out[o] = clamp255((r0 * (1 - blend) + r * blend) * 255);
      out[o + 1] = clamp255((g0 * (1 - blend) + g * blend) * 255);
      out[o + 2] = clamp255((b0 * (1 - blend) + b * blend) * 255);
      out[o + 3] = a0;
    }
  }
  return out;
}

/** Execute one of the 3 analog optical passes (`minidv_2000s`, `vhs_1998_nightshot`, `rov_abyssal_dome`). */
function applyOpticalPass(
  src: Uint8Array,
  w: number,
  h: number,
  effect: VfxOpticalId,
  intensity: number,
  frame: number,
  seed: number,
): Uint8Array {
  const out = new Uint8Array(src.length);
  const amt = clamp01(intensity);
  const aspect = h / Math.max(1, w);

  for (let y = 0; y < h; y++) {
    const v = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / Math.max(1, w - 1);
      const o = (y * w + x) * 4;
      const r0 = src[o] / 255;
      const g0 = src[o + 1] / 255;
      const b0 = src[o + 2] / 255;
      const grain = hash21(x + frame * 13, y + frame * 7, seed) - 0.5;
      let r = r0;
      let g = g0;
      let b = b0;

      if (effect === 'minidv_2000s') {
        // Horizontal 4:1:1 chroma bleed + 480i field comb + shadow ISO grain
        const [rL, gL, bL] = sampleClampedRgb(src, w, h, x - 2, y);
        const [rR, gR, bR] = sampleClampedRgb(src, w, h, x + 2, y);
        const y0 = luma(r0, g0, b0);
        const br = (rL + r0 * 2 + rR) * 0.25;
        const bg = (gL + g0 * 2 + gR) * 0.25;
        const bb = (bL + b0 * 2 + bR) * 0.25;
        const by = luma(br, bg, bb);
        const comb = (y & 1) === (frame & 1) ? 0.91 : 1.0;
        const iso = grain * (1 - y0) * 0.14;
        r = (y0 + (br - by) * 1.1) * comb + iso;
        g = (y0 + (bg - by) * 1.05) * comb + iso;
        b = (y0 + (bb - by) * 1.12) * comb + iso;
        // Subtle crisp white pre-YIQ corner camcorder REC pip
        if (x >= 10 && x <= 14 && y >= 10 && y <= 14) {
          r = 0.88;
          g = 0.18;
          b = 0.14;
        }
      } else if (effect === 'vhs_1998_nightshot') {
        // Realistic dark 0 LUX IR green phosphor + center IR emitter falloff + VHS bottom head-switch tear
        const tearX = v > 0.95 ? Math.round((hash21(y, frame, seed) - 0.5) * 10) : 0;
        const [rs, gs, bs] = sampleClampedRgb(src, w, h, x + tearX, y);
        const dx = u - 0.5;
        const dy = (v - 0.5) * aspect;
        const irBeam = exp(-(dx * dx + dy * dy) * 3.1);
        const yL = clamp01(luma(rs, gs, bs) * (0.42 + 0.92 * irBeam) + grain * 0.12);
        r = yL * 0.22;
        g = yL * 0.95;
        b = yL * 0.4;
      } else {
        // rov_abyssal_dome: acrylic barrel distortion + radial CA + deep backscatter + cyan corner ticks
        const px = u * 2 - 1;
        const py = v * 2 - 1;
        const r2 = px * px + py * py;
        const barrel = 1 + 0.11 * r2 * amt;
        const sx = Math.round(((px * barrel + 1) * 0.5) * (w - 1));
        const sy = Math.round(((py * barrel + 1) * 0.5) * (h - 1));
        const caShift = Math.round(r2 * 3.5 * amt);
        const rC = sampleClampedRgb(src, w, h, sx + caShift, sy)[0];
        const gC = sampleClampedRgb(src, w, h, sx, sy)[1];
        const bC = sampleClampedRgb(src, w, h, sx - caShift, sy)[2];
        const vig = clamp01(1 - r2 * 0.44);
        const backscatter = r2 * 0.22 + (hash21(Math.floor(x / 3), Math.floor(y / 3), seed + frame) > 0.996 ? 0.35 : 0);
        r = rC * 0.72 * vig + 0.02 * backscatter;
        g = gC * 0.96 * vig + 0.14 * backscatter;
        b = bC * 1.12 * vig + 0.2 * backscatter;
        // Center hair-thin NOAA ROV crosshair tick
        if ((Math.abs(x - (w >> 1)) < 1 && Math.abs(y - (h >> 1)) < 8 && Math.abs(y - (h >> 1)) > 2) ||
            (Math.abs(y - (h >> 1)) < 1 && Math.abs(x - (w >> 1)) < 8 && Math.abs(x - (w >> 1)) > 2)) {
          r = 0.22;
          g = 0.92;
          b = 0.88;
        }
      }

      out[o] = clamp255((r0 * (1 - amt) + r * amt) * 255);
      out[o + 1] = clamp255((g0 * (1 - amt) + g * amt) * 255);
      out[o + 2] = clamp255((b0 * (1 - amt) + b * amt) * 255);
      out[o + 3] = src[o + 3];
    }
  }
  return out;
}

/** Execute one of the 7 beat-drop / anime FX operators. */
function applyOperatorPass(
  src: Uint8Array,
  aov: VfxAovBuffers,
  node: Extract<VfxPassNode, { kind: 'operator' }>,
): Uint8Array {
  const { width: w, height: h } = aov;
  const amt = clamp01(node.intensity ?? 0.85);
  const frame = node.frame ?? 0;
  const seed = node.seed ?? 1337;
  const fx = node.focalX ?? 0.5;
  const fy = node.focalY ?? 0.5;

  if (node.op === 'dual_cartridge_cut') {
    const sec = applyAovStylePass(src, aov, node.secondaryLook ?? 'riso_woodblock', 1, false, 1, seed + 7);
    const splitX = Math.round(clamp01(node.splitRatio ?? 0.5) * w);
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const useSec = x >= splitX;
        const s = useSec ? sec : src;
        out[o] = s[o];
        out[o + 1] = s[o + 1];
        out[o + 2] = s[o + 2];
        out[o + 3] = src[o + 3];
        if (Math.abs(x - splitX) <= 1) {
          out[o] = 214;
          out[o + 1] = 54;
          out[o + 2] = 31;
        }
      }
    }
    return out;
  }

  const out = new Uint8Array(src.length);
  // Precompute deterministic curl particles or Voronoi seed cells when needed
  const particles: Array<{ x: number; y: number; r: number; warm: boolean }> = [];
  if (node.op === 'curl_noise_particles') {
    const count = Math.max(18, Math.min(96, Math.round((w * h) / 4500)));
    for (let i = 0; i < count; i++) {
      const bx = hash21(i, 1, seed) * w;
      const by = hash21(i, 2, seed) * h;
      const ang = noise2d(bx * 0.015, by * 0.015, seed + 5) * Math.PI * 2;
      const px = ((bx + cos(ang) * frame * 2.4) % w + w) % w;
      const py = ((by + sin(ang) * frame * 2.4 - frame * 0.8) % h + h) % h;
      particles.push({ x: px, y: py, r: 1.5 + hash21(i, 3, seed) * 2.6, warm: hash21(i, 4, seed) > 0.45 });
    }
  }
  const cells: Array<{ x: number; y: number; dx: number; dy: number }> = [];
  if (node.op === 'voronoi_shatter_overlay') {
    for (let i = 0; i < 16; i++) {
      cells.push({
        x: hash21(i, 11, seed) * w,
        y: hash21(i, 12, seed) * h,
        dx: (hash21(i, 13, seed) - 0.5) * 14 * amt,
        dy: (hash21(i, 14, seed) - 0.5) * 14 * amt,
      });
    }
  }

  for (let y = 0; y < h; y++) {
    const v = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / Math.max(1, w - 1);
      const o = (y * w + x) * 4;
      const r0 = src[o] / 255;
      const g0 = src[o + 1] / 255;
      const b0 = src[o + 2] / 255;
      let r = r0;
      let g = g0;
      let b = b0;

      if (node.op === 'sakuga_impact_frame') {
        const dx = u - fx;
        const dy = v - fy;
        const rad = Math.hypot(dx, dy);
        const ang = atan2(dy, dx);
        const rays = smoothstep(0.68, 0.96, sin(ang * 44 + seed) * 0.5 + 0.5) * smoothstep(0.14, 0.48, rad);
        const inv = luma(r0, g0, b0) > 0.42 ? 0.05 : 0.96;
        r = inv * (1 - rays * 0.72) + 0.86 * rays * 0.72;
        g = inv * (1 - rays * 0.72) + 0.21 * rays * 0.72;
        b = inv * (1 - rays * 0.72) + 0.12 * rays * 0.72;
      } else if (node.op === 'vacuum_freeze') {
        const yL = luma(r0, g0, b0);
        r = yL * 0.86;
        g = yL * 0.94;
        b = yL * 1.08;
      } else if (node.op === 'inner_ear_tinnitus_zoom') {
        const dx = x - fx * w;
        const dy = y - fy * h;
        const rad = Math.hypot(dx, dy) / Math.max(1, Math.hypot(w, h) * 0.5);
        const pull = rad * 0.06 * amt;
        const c1 = sampleClampedRgb(src, w, h, Math.round(x - dx * pull), Math.round(y - dy * pull));
        const c2 = sampleClampedRgb(src, w, h, Math.round(x - dx * pull * 2), Math.round(y - dy * pull * 2));
        r = r0 * 0.4 + c1[0] * 0.35 + c2[0] * 0.25;
        g = g0 * 0.4 + c1[1] * 0.35 + c2[1] * 0.25;
        b = b0 * 0.4 + c1[2] * 0.35 + c2[2] * 0.25;
      } else if (node.op === 'volumetric_mist_beams') {
        const beam = pow(Math.max(0, sin((u * 2.4 - v * 0.82) * 9.5 + seed) * 0.5 + 0.5), 4) * (1 - v * 0.62);
        const dBoost = aov.depth && aov.depth.length === w * h ? clamp01(aov.depth[y * w + x] / 12) : 0.7;
        const m = beam * (0.25 + 0.25 * dBoost);
        r = r0 + m * 0.96;
        g = g0 + m * 0.82;
        b = b0 + m * 0.62;
      } else if (node.op === 'voronoi_shatter_overlay') {
        let d1 = 1e9;
        let d2 = 1e9;
        let best = cells[0];
        for (const c of cells) {
          const d = Math.hypot(x - c.x, y - c.y);
          if (d < d1) {
            d2 = d1;
            d1 = d;
            best = c;
          } else if (d < d2) {
            d2 = d;
          }
        }
        const shard = sampleClampedRgb(src, w, h, Math.round(x + best.dx), Math.round(y + best.dy));
        const crack = d2 - d1 < 2.2 ? 0.9 : 0;
        r = shard[0] * (1 - crack) + 0.96 * crack;
        g = shard[1] * (1 - crack) + 0.94 * crack;
        b = shard[2] * (1 - crack) + 0.88 * crack;
      }

      out[o] = clamp255((r0 * (1 - amt) + r * amt) * 255);
      out[o + 1] = clamp255((g0 * (1 - amt) + g * amt) * 255);
      out[o + 2] = clamp255((b0 * (1 - amt) + b * amt) * 255);
      out[o + 3] = src[o + 3];
    }
  }

  if (node.op === 'curl_noise_particles') {
    for (const p of particles) {
      const rCeil = Math.ceil(p.r + 1);
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        const py = Math.round(p.y + dy);
        if (py < 0 || py >= h) continue;
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const px = Math.round(p.x + dx);
          if (px < 0 || px >= w) continue;
          const dist = Math.hypot(dx, dy);
          if (dist > p.r) continue;
          const fall = smoothstep(p.r, 0, dist) * amt;
          const o = (py * w + px) * 4;
          const cr = p.warm ? 250 : 140;
          const cg = p.warm ? 196 : 228;
          const cb = p.warm ? 110 : 255;
          out[o] = clamp255(out[o] + (cr - out[o]) * fall);
          out[o + 1] = clamp255(out[o + 1] + (cg - out[o + 1]) * fall);
          out[o + 2] = clamp255(out[o + 2] + (cb - out[o + 2]) * fall);
        }
      }
    }
  }
  return out;
}

/** Composite a procedural 2D anime cel FX card (`cel_smoke_ring`, `cel_lightning`, `cel_slash`, `floor_cracks`) over RGBA. */
export function compositeAnimeCelFxCard(
  src: Uint8Array,
  w: number,
  h: number,
  opts: {
    readonly card: AnimeCelCardKind;
    readonly anchorX?: number;
    readonly anchorY?: number;
    readonly velocityX?: number;
    readonly velocityY?: number;
    readonly radiusPx?: number;
    readonly intensity?: number;
    readonly seed?: number;
  },
): Uint8Array {
  const out = new Uint8Array(src);
  const cx = (opts.anchorX ?? 0.5) * w;
  const cy = (opts.anchorY ?? 0.5) * h;
  const vx = opts.velocityX ?? 1;
  const vy = opts.velocityY ?? -0.25;
  const angle = atan2(vy, vx);
  const rad = opts.radiusPx ?? Math.min(w, h) * 0.24;
  const amt = clamp01(opts.intensity ?? 0.9);
  const seed = opts.seed ?? 1337;
  const ca = cos(-angle);
  const sa = sin(-angle);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > rad * 1.45) continue;
      let fill = 0;
      let ink = 0;
      let cr = 247;
      let cg = 243;
      let cb = 234;

      if (opts.card === 'cel_smoke_ring') {
        const ang = atan2(dy, dx);
        const puff = rad * (0.72 + 0.18 * sin(ang * 7 + seed) + 0.08 * cos(ang * 13 - seed));
        const band = Math.abs(dist - puff);
        if (band < rad * 0.2) fill = 0.85;
        if (Math.abs(band - rad * 0.2) < 2.2) ink = 0.95;
      } else if (opts.card === 'cel_slash') {
        const lx = dx * ca - dy * sa;
        const ly = dx * sa + dy * ca;
        const arc = Math.hypot(lx * 0.65, ly + rad * 0.35);
        const band = Math.abs(arc - rad * 0.9);
        if (lx > -rad && lx < rad && band < rad * 0.14 * (1 - Math.abs(lx) / (rad * 1.1))) {
          fill = 0.95;
          cr = 255;
          cg = 232;
          cb = 218;
        }
        if (lx > -rad && lx < rad && Math.abs(band - rad * 0.13) < 2) {
          ink = 0.9;
          cr = 214;
          cg = 54;
          cb = 31;
        }
      } else if (opts.card === 'cel_lightning') {
        const lx = dx * ca - dy * sa;
        const ly = dx * sa + dy * ca;
        if (lx >= -rad && lx <= rad) {
          const jag = sin(lx * 0.18 + seed) * rad * 0.14 + cos(lx * 0.43 - seed) * rad * 0.07;
          const d = Math.abs(ly - jag);
          if (d < 3.5) {
            fill = 0.98;
            cr = 178;
            cg = 236;
            cb = 255;
          } else if (d < 7.5) {
            ink = 0.55;
            cr = 62;
            cg = 148;
            cb = 255;
          }
        }
      } else {
        // floor_cracks: radiating jagged impact fracture lines
        const ang = atan2(dy, dx);
        const spoke = Math.abs(sin(ang * 5.5 + seed * 0.3 + dist * 0.03));
        if (dist < rad * 1.1 && spoke < 0.08 * (1 - dist / (rad * 1.25))) {
          ink = 0.95;
          cr = 20;
          cg = 19;
          cb = 17;
        }
      }

      if (fill <= 0 && ink <= 0) continue;
      const o = (y * w + x) * 4;
      const alpha = clamp01(Math.max(fill, ink) * amt);
      const tr = ink > fill && opts.card === 'cel_smoke_ring' ? 20 : cr;
      const tg = ink > fill && opts.card === 'cel_smoke_ring' ? 19 : cg;
      const tb = ink > fill && opts.card === 'cel_smoke_ring' ? 17 : cb;
      out[o] = clamp255(out[o] * (1 - alpha) + tr * alpha);
      out[o + 1] = clamp255(out[o + 1] * (1 - alpha) + tg * alpha);
      out[o + 2] = clamp255(out[o + 2] * (1 - alpha) + tb * alpha);
    }
  }
  return out;
}

/** Run a full declarative `VfxPassGraph` deterministically over AOV buffers. */
export function runVfxPassGraph(aov: VfxAovBuffers, graph: VfxPassGraph): VfxPassGraphResult {
  let cur: Uint8Array = new Uint8Array(aov.beautyRgba);
  const passesApplied: string[] = [];
  const passPeels: VfxPassPeel[] = [];
  if (graph.capturePassPeels) {
    passPeels.push({ name: 'base_tone', rgba: new Uint8Array(aov.beautyRgba) });
    if (aov.normalRgba) passPeels.push({ name: 'normal', rgba: new Uint8Array(aov.normalRgba) });
    if (aov.charMask && aov.charMask.length === aov.width * aov.height * 4) {
      passPeels.push({ name: 'char_mask', rgba: new Uint8Array(aov.charMask) });
    }
  }

  for (const node of graph.passes) {
    if (node.kind === 'aov_style') {
      cur = applyAovStylePass(
        cur,
        aov,
        node.look,
        node.intensity ?? 1,
        Boolean(node.characterOnly),
        node.inkWeight ?? 1,
        node.seed ?? 1337,
      );
      const tag = `aov_style:${node.look}${node.characterOnly ? ':char_only' : ''}`;
      passesApplied.push(tag);
      if (graph.capturePassPeels) passPeels.push({ name: tag, rgba: new Uint8Array(cur) });
    } else if (node.kind === 'optical') {
      cur = applyOpticalPass(cur, aov.width, aov.height, node.effect, node.intensity ?? 0.9, node.frame ?? 0, node.seed ?? 1337);
      const tag = `optical:${node.effect}`;
      passesApplied.push(tag);
      if (graph.capturePassPeels) passPeels.push({ name: tag, rgba: new Uint8Array(cur) });
    } else if (node.kind === 'operator') {
      cur = applyOperatorPass(cur, aov, node);
      const tag = `operator:${node.op}`;
      passesApplied.push(tag);
      if (graph.capturePassPeels) passPeels.push({ name: tag, rgba: new Uint8Array(cur) });
    } else if (node.kind === 'cel_card') {
      cur = compositeAnimeCelFxCard(cur, aov.width, aov.height, node);
      const tag = `cel_card:${node.card}`;
      passesApplied.push(tag);
      if (graph.capturePassPeels) passPeels.push({ name: tag, rgba: new Uint8Array(cur) });
    }
  }

  return {
    width: aov.width,
    height: aov.height,
    rgba: cur,
    passesApplied,
    passPeels,
    zero_ai_attestation: {
      ai_generated_pixels: 0,
      deterministic_reproducible: true,
    },
  };
}
