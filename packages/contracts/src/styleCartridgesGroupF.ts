/**
 * Group F: Poster, Optical & Surreal (`F26..F33`) Pro Studio cartridges and their pixel kernels.
 *
 * `styleCartridges.ts` spreads `GROUP_F_CARTRIDGES` after `E25` and routes the 8 Group F kernels
 * to `evalGroupFPixelInto`, so `A01..E25` stay bit-identical. Pro-only: the public split drops this file.
 *
 * Math law: only `detMath` transcendentals (`sin`, `atan2`, `exp`, `log`) plus IEEE-exact
 * `+ - * /` and `Math.sqrt/floor/round`; never `Math.sin/cos/exp/pow`.
 */
import * as detMath from './detMath.ts';
import * as cartridgeColor from './styleCartridgeColor.ts';
import type { CartridgeSurfaceSample, StyleCartridgeSpec } from './styleCartridges.ts';

// Pinned per-texel imports (module runners turn each imported-binding read into a getter call).
const { PI, TAU, atan2, exp, log, sin } = detMath;
const { CARTRIDGE_PX, detFbm, detHash01 } = cartridgeColor;

type Rgb = [number, number, number];
type RgbIn = readonly number[];

export type GroupFKernelKind =
  | 'acidwave_mercury_grid'
  | 'kdesign_bento_block'
  | 'dreamscape_arch_umbra'
  | 'hyperbloom_prism_rib'
  | 'neoswiss_swell_rule'
  | 'surreal_outline_flat'
  | 'spark_ridge_shimmer'
  | 'art_deco_sunburst_gilt';

export const GROUP_F_CARTRIDGES = [
  {
    index: 26,
    id: 'acidwave_liquid_chrome',
    title: 'Acidwave Liquid Mercury & Rave Grid',
    shortCode: 'F26 // ACID-CHROME',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'acidwave_mercury_grid',
    paletteRamp: ['05050a', '262b3a', '7f88a0', 'd4dbea', 'ffffff'],
    accentHex: 'b8ff2c',
    bgHex: '0a0614',
    glslPreset: { cellPx: 1, edgeThreshold: 0.22, contrast: 1.5, chromaticDispersion: 0.3, bloom: 0.6 },
  },
  {
    index: 27,
    id: 'kdesign_kinetic_bento',
    title: 'Seoul Kinetic Modular Poster',
    shortCode: 'F27 // KDESIGN-BENTO',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'kdesign_bento_block',
    paletteRamp: ['111114', '3b2fb8', 'ff6a13', 'c8f03c', 'f6efe2'],
    accentHex: '7a2cff',
    bgHex: 'f6efe2',
    glslPreset: { cellPx: 2, edgeThreshold: 0.24, contrast: 1.35, chromaticDispersion: 0.0, bloom: 0.0 },
    materialColorMode: 'part_ramps',
    partRamps: {
      1: ['3a1400', 'a33d00', 'ff6a13', 'ffa45c', 'ffe2c4'],
      2: ['1a0838', '4a16a8', '7a2cff', 'b48cff', 'eadcff'],
      3: ['1c2a00', '4f7a00', 'a8e600', 'd4ff5c', 'f6ffd6'],
      4: ['4a3f2e', '8c7d62', 'd6c9ac', 'f2e9d6', 'fffaf0'],
      5: ['050f3a', '0b2a9e', '1f4dff', '7a9bff', 'dbe5ff'],
      6: ['000000', '0d0d12', '24242c', '44444f', '6c6c78'],
    },
  },
  {
    index: 28,
    id: 'dreamscape_sunlit_portal',
    title: 'Sunlit Dreamscape Portal & Cast Shadow',
    shortCode: 'F28 // DREAM-PORTAL',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'dreamscape_arch_umbra',
    paletteRamp: ['2a1a22', '7a3b2e', 'c7704a', 'e8b27a', 'fbeed6'],
    accentHex: '3f8fd2',
    bgHex: 'e9c9a0',
    glslPreset: { cellPx: 1, edgeThreshold: 0.2, contrast: 1.15, chromaticDispersion: 0.04, bloom: 0.35 },
    materialColorMode: 'preserve_hue_shaded',
    paperGrain: 0.42,
  },
  {
    index: 29,
    id: 'hyperbloom_fluted_halation',
    title: 'Hyperbloom Long-Exposure & Fluted Glass',
    shortCode: 'F29 // HYPER-FLUTE',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'hyperbloom_prism_rib',
    paletteRamp: ['0b1410', '1f4a3a', '4fa37a', 'c9f2a8', 'fff8e6'],
    accentHex: 'ffb070',
    bgHex: '0a0f14',
    glslPreset: { cellPx: 1, edgeThreshold: 0.26, contrast: 1.2, chromaticDispersion: 0.4, bloom: 0.95 },
    materialColorMode: 'preserve_hue_shaded',
  },
  {
    index: 30,
    id: 'neoswiss_architectural_grid',
    title: 'Neo-Swiss Architectural Grid & Swell-Line',
    shortCode: 'F30 // NEOSWISS-GRID',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'neoswiss_swell_rule',
    paletteRamp: ['141210', '3a342c', '8a8072', 'cfc6b6', 'f4efe6'],
    accentHex: 'ff3b2f',
    bgHex: 'f4efe6',
    glslPreset: { cellPx: 1, edgeThreshold: 0.3, contrast: 1.4, chromaticDispersion: 0.0, bloom: 0.0 },
    paperGrain: 0.22,
  },
  {
    index: 31,
    id: 'vector_surrealism_totem',
    title: 'Crisp-Stroke Vector-Surrealism & Escher Maze',
    shortCode: 'F31 // VECTOR-TOTEM',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'surreal_outline_flat',
    paletteRamp: ['08080c', '0e2fa0', '11a86a', 'f2bd3f', 'fffdf6'],
    accentHex: 'ff3b2f',
    bgHex: '08080c',
    glslPreset: { cellPx: 1, edgeThreshold: 0.34, contrast: 1.6, chromaticDispersion: 0.0, bloom: 0.0 },
    materialColorMode: 'part_ramps',
    partRamps: {
      1: ['06103a', '0e2fa0', '2457ff', '7d9cff', 'd6e0ff'],
      2: ['032016', '0a5c3a', '11a86a', '6fe0a8', 'dcfff0'],
      3: ['2a0604', '8a1a10', 'ff3b2f', 'ff8a7a', 'ffe0da'],
      4: ['2a1c00', '7a5600', 'f2bd3f', 'ffe08a', 'fff6d8'],
      5: ['3a362c', '7a7464', 'c8c0aa', 'efe8d6', 'fffdf6'],
    },
  },
  {
    index: 32,
    id: 'spark_contour_mythic',
    title: 'Spark-Traced Mythic Contour & Radial Shimmer',
    shortCode: 'F32 // SPARK-CONTOUR',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'spark_ridge_shimmer',
    paletteRamp: ['1a1c24', '4a4e5c', '9a9caa', 'dcdde4', 'fbfbf8'],
    accentHex: 'f2bd3f',
    bgHex: '060911',
    glslPreset: { cellPx: 1, edgeThreshold: 0.24, contrast: 1.3, chromaticDispersion: 0.18, bloom: 0.8 },
  },
  {
    index: 33,
    id: 'art_deco_gilded_sunburst',
    title: 'Art Deco Sunburst & Gilded Brass Relief',
    shortCode: 'F33 // ART-DECO-GILT',
    group: 'F_POSTER_OPTICAL_SURREAL',
    tier: 'pro_studio',
    kernel: 'art_deco_sunburst_gilt',
    paletteRamp: ['06060a', '1c1016', '7a2320', 'deb352', 'fff3cf'],
    accentHex: 'f0be49',
    bgHex: '06060a',
    glslPreset: { cellPx: 1, edgeThreshold: 0.25, contrast: 1.45, chromaticDispersion: 0.0, bloom: 0.28 },
    paperGrain: 0.14,
  },
] as const satisfies readonly StyleCartridgeSpec[];

// ------------------------------------------------------------------ helpers

const PART_ACCENT = 4;
const LIME: Rgb = [184, 255, 44];
const MAGENTA: Rgb = [255, 43, 214];
const CYAN: Rgb = [56, 242, 255];
const EMERALD: Rgb = [17, 168, 106];
const GOLD: Rgb = [242, 189, 63];
const IVORY: Rgb = [255, 253, 246];
const INK: Rgb = [20, 18, 16];
const CERULEAN: Rgb = [63, 143, 210];
const OCHRE: Rgb = [232, 178, 96];
const WALL_UMBRA: Rgb = [58, 32, 44];
const SAGE: Rgb = [122, 150, 118];
const MOON_SLATE: Rgb = [138, 166, 204];

// Scratch colour registers (kernels are synchronous; never escape a call).
const C0: Rgb = [0, 0, 0];
const C1: Rgb = [0, 0, 0];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** `d = round(a + (b - a) * clamp01(t))` per channel; `d` may alias `a` or `b`. */
function mixTo(d: Rgb, a: RgbIn, b: RgbIn, t: number): Rgb {
  const u = clamp01(t);
  d[0] = Math.round(a[0] + (b[0] - a[0]) * u);
  d[1] = Math.round(a[1] + (b[1] - a[1]) * u);
  d[2] = Math.round(a[2] + (b[2] - a[2]) * u);
  return d;
}

function rampTo(d: Rgb, r: readonly RgbIn[], t: number): Rgb {
  if (r.length === 0) {
    d[0] = 0;
    d[1] = 0;
    d[2] = 0;
    return d;
  }
  if (r.length === 1) {
    d[0] = r[0][0];
    d[1] = r[0][1];
    d[2] = r[0][2];
    return d;
  }
  const u = clamp01(t) * (r.length - 1);
  const i = Math.min(r.length - 2, Math.floor(u));
  return mixTo(d, r[i], r[i + 1], u - i);
}

function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

function fract(v: number): number {
  return v - Math.floor(v);
}

function smooth(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** `x^y` for `x >= 0` through detMath `exp`/`log` (never `Math.pow`). */
function detPow(x: number, y: number): number {
  return x > 0 ? exp(y * log(x)) : 0;
}

function px(r: number, g: number, b: number): void {
  const p = CARTRIDGE_PX;
  p[0] = r;
  p[1] = g;
  p[2] = b;
  p[3] = 255;
}

function pxRgb(c: RgbIn): void {
  px(c[0], c[1], c[2]);
}

// ------------------------------------------------------------------ kernels

/**
 * Evaluate one pixel through a Group F kernel into `CARTRIDGE_PX` (called by `evalStyleCartridgePixel`
 * after the pxScale and T1 material-colour routing, so `s` is on the design-px lattice). `bg` /
 * `accent` / `r` are the spec's parsed colours (cached per spec by `styleCartridges.ts`).
 */
export function evalGroupFPixelInto(kernel: GroupFKernelKind, c: StyleCartridgeSpec, s: CartridgeSurfaceSample, bg: RgbIn, accent: RgbIn, r: readonly RgbIn[]): void {
  const inside = s.sdf <= 0;
  if (inside && s.partId === PART_ACCENT && kernel !== 'art_deco_sunburst_gilt') return pxRgb(accent);
  const cx = s.width * 0.5;
  const cy = s.height * 0.5;

  switch (kernel) {
    case 'acidwave_mercury_grid': {
      if (!inside) {
        // Domain-warped op-art rave grid: FBM + sine warp bends a 16px lattice into liquid checkers.
        const warp = (detFbm(s.x, s.y, 2601) - 0.5) * 10;
        const wx = s.x + sin(s.y * 0.045) * 6 + warp;
        const wy = s.y + sin(s.x * 0.037) * 6 - warp;
        const gx = fract(wx / 16);
        const gy = fract(wy / 16);
        const line = gx < 0.08 || gy < 0.08;
        const check = (Math.floor(wx / 16) + Math.floor(wy / 16)) & 1;
        const glow = exp(-Math.max(0, s.sdf) * 14) * 0.45;
        const base: RgbIn = line ? mixTo(C0, bg, MAGENTA, 0.55) : check ? mixTo(C0, bg, r[1], 0.35) : bg;
        return pxRgb(mixTo(C0, base, LIME, glow + s.constructionMask * 0.1));
      }
      // Liquid chrome: sky/ground specular bands along the normal, then a lime/magenta Fresnel rim.
      const t = clamp01(s.luma * 0.7 + s.ny * 0.35 + 0.15);
      const band = sin(t * TAU * 3.5 + s.nx * 2.2);
      const chrome = rampTo(C0, r, clamp01(0.5 + band * 0.42 + (s.luma - 0.5) * 0.4));
      const fres = detPow(clamp01(1 - s.nz), 3);
      const rim = mixTo(C1, MAGENTA, LIME, 0.5 + 0.5 * sin(atan2(s.ny, s.nx)));
      return pxRgb(mixTo(C0, chrome, rim, fres * 1.4 + s.rimMask * 0.45));
    }

    case 'kdesign_bento_block': {
      // Bento grid on fixed fractions; crisp 1px ink rules between modular cells.
      if (!inside) {
        const u = s.x / s.width;
        const v = s.y / s.height;
        const ci = u < 0.38 ? 0 : u < 0.62 ? 1 : 2;
        const cj = v < 0.27 ? 0 : v < 0.71 ? 1 : 2;
        const ruleX = Math.abs(s.x - Math.round(0.38 * s.width)) < 1 || Math.abs(s.x - Math.round(0.62 * s.width)) < 1;
        const ruleY = Math.abs(s.y - Math.round(0.27 * s.height)) < 1 || Math.abs(s.y - Math.round(0.71 * s.height)) < 1;
        if (ruleX || ruleY) return pxRgb(r[0]);
        const pick = Math.floor(detHash01(ci, cj, 2701) * 5);
        const fill: RgbIn = pick === 0 ? bg : mixTo(C0, bg, r[Math.min(4, pick)], 0.38);
        // Kinetic diagonal stripes in alternating cells.
        const stripe = (ci + cj) % 2 === 1 && (s.x + s.y) % 10 < 3;
        return pxRgb(stripe ? mixTo(C0, fill, r[0], 0.18) : fill);
      }
      if (s.rimMask > 0.7 || s.edgeMag > 0.55) return pxRgb(r[0]);
      // Flat 4-level posterised fill.
      return pxRgb(rampTo(C0, r, 0.2 + Math.floor(clamp01(s.luma) * 3.999) / 3 * 0.8));
    }

    case 'dreamscape_arch_umbra': {
      if (!inside) {
        // Sunlit arch portal in a terracotta wall; the opening shows a cerulean-to-ochre sky.
        const u = (s.x - cx) / s.width;
        const v = s.y / s.height;
        const aw = 0.2;
        const dv = (v - 0.38) * 1.1;
        const opening = Math.abs(u) < aw && (v > 0.38 || Math.sqrt(u * u + dv * dv) < aw);
        if (opening) return pxRgb(mixTo(C0, CERULEAN, OCHRE, smooth(0.2, 0.95, v)));
        // Deep diagonal architectural umbra across the wall.
        const umbra = u + v * 0.55 > 0.42 ? 1 : 0;
        const wall = mixTo(C0, r[2], r[3], 0.35 + (1 - v) * 0.25);
        return pxRgb(mixTo(C0, wall, WALL_UMBRA, umbra * 0.62 + s.constructionMask * 0.08));
      }
      // Soft daylight: warm light, shadows drift toward sage then cerulean.
      const t = smooth(0.08, 0.92, s.luma);
      const lit = rampTo(C0, r, t);
      const cool = mixTo(C1, SAGE, CERULEAN, 1 - t * 2);
      return pxRgb(mixTo(C0, lit, cool, clamp01(0.42 - t) * 1.2));
    }

    case 'hyperbloom_prism_rib': {
      // Fluted glass: 10px vertical ribs refract tone, splitting R/G/B by the rib slope.
      const slope = sin(fract(s.x / 10) * TAU);
      const halo = exp(-Math.abs(s.sdf) * 14);
      if (!inside) {
        const streak = 0.5 + 0.5 * sin(s.x * 0.21 + detFbm(s.x, s.y * 0.2, 2901) * 4);
        const base = mixTo(C0, bg, r[1], streak * 0.22 + slope * 0.04);
        return pxRgb(mixTo(C0, base, accent, halo * 0.62 + s.sparkMask * 0.2));
      }
      const disp = c.glslPreset.chromaticDispersion * 0.22 * slope;
      const t = clamp01(s.luma + slope * 0.08);
      const red = rampTo(C0, r, t + disp)[0];
      const grn = rampTo(C0, r, t)[1];
      const blu = rampTo(C0, r, t - disp)[2];
      C0[0] = red;
      C0[1] = grn;
      C0[2] = blu;
      // Warm halation lift on bright tones and near the silhouette.
      return pxRgb(mixTo(C0, C0, accent, clamp01((s.luma - 0.7) * 1.6) * 0.5 + halo * 0.25));
    }

    case 'neoswiss_swell_rule': {
      if (!inside) {
        // Gallery rag ground with mathematical 1px column hairlines and a baseline grid.
        const col = Math.max(8, Math.floor(s.width / 12));
        const hair = s.x % col === 0 ? 0.55 : s.y % (col * 2) === 0 ? 0.22 : 0;
        return pxRgb(mixTo(C0, bg, INK, hair + s.constructionMask * 0.12));
      }
      if (s.rimMask > 0.72) return pxRgb(INK);
      // Copperplate swell-lines: concentric rings whose stroke width swells with shadow depth.
      const ring = fract((hypot(s.x - cx, s.y - cy) + s.nx * 3) / 5);
      const width = (1 - clamp01(s.luma)) * 0.92;
      return pxRgb(Math.abs(ring - 0.5) < width * 0.5 ? INK : rampTo(C0, r, 0.85 + s.luma * 0.15));
    }

    case 'surreal_outline_flat': {
      if (!inside) {
        // Constant-weight ivory outline just outside the silhouette.
        if (s.sdf < 0.035) return pxRgb(IVORY);
        // Escher-style truchet maze: one diagonal per 12px cell on pitch black.
        const cell = 12;
        const lx = ((s.x % cell) + cell) % cell;
        const ly = ((s.y % cell) + cell) % cell;
        const flip = detHash01(Math.floor(s.x / cell), Math.floor(s.y / cell), 3101) > 0.5;
        const on = Math.abs(flip ? lx - ly : lx + ly - (cell - 1)) < 1;
        return pxRgb(on ? mixTo(C0, bg, r[1], 0.55) : bg);
      }
      if (s.rimMask > 0.6 || s.edgeMag > 0.45) return pxRgb(bg);
      // Flat vector fills: 3 hard tones, no gradient.
      return pxRgb(rampTo(C0, r, s.luma < 0.33 ? 0.3 : s.luma < 0.66 ? 0.55 : 0.85));
    }

    case 'spark_ridge_shimmer': {
      if (!inside) {
        // Radial gold shimmer rays + cyan contour glow hugging the silhouette.
        const ang = atan2(s.y - cy, s.x - cx);
        const rad = hypot(s.x - cx, s.y - cy);
        const ray = sin(ang * 36 + detHash01(Math.floor((ang + PI) * 18), 3, 3201) * 3 + rad * 0.04);
        const base = mixTo(C0, bg, GOLD, (ray > 0.93 ? 0.32 : 0) + s.sparkMask * 0.4);
        return pxRgb(mixTo(C0, base, CYAN, exp(-s.sdf * 22) * 0.7));
      }
      // Sculpted marble: highlight ramp with thin FBM veins.
      const vein = Math.abs(sin(s.x * 0.05 + s.y * 0.03 + detFbm(s.x, s.y, 3202) * 6));
      const marble = rampTo(C0, r, clamp01(s.luma * 1.1 - (vein < 0.07 ? 0.25 : 0)));
      // Ridge contours: iso-depth bands cycle cyan / emerald / gold.
      const d = -s.sdf * 40;
      const band = ((Math.floor(d) % 3) + 3) % 3;
      const glow = Math.abs(fract(d) - 0.5) < 0.08 ? 0.75 : s.rimMask > 0.55 ? 0.6 : 0;
      return pxRgb(mixTo(C0, marble, band === 0 ? CYAN : band === 1 ? EMERALD : GOLD, glow));
    }

    case 'art_deco_sunburst_gilt': {
      const m = Math.max(s.width, s.height);
      const r0 = r[0] ?? bg;
      const r1 = r[1] ?? r0;
      const r2 = r[2] ?? accent;
      const r3 = r[3] ?? accent;
      const r4 = r[4] ?? r3;
      if (!inside) {
        // Velvet black-paper negative space (#06060A) across >=82% of background, with a subtle vertical
        // architectural crimson-brass horizon glow in the lower quarter + brass pinstripe construction response.
        let base: RgbIn = bg;
        if (s.y > s.height * 0.72) {
          const hz = smooth(0.72, 1, s.y / Math.max(1, s.height));
          const col = Math.max(0, 1 - Math.abs(s.x - cx) / Math.max(1, s.width * 0.44));
          const glow = hz * hz * (0.25 + 0.55 * col);
          base = mixTo(C0, bg, r2, glow * 0.42);
          if (glow > 0.1) base = mixTo(C0, base, r3, glow * glow * 0.14);
        }
        const pin = clamp01(
          (s.constructionMask > 0.75 ? s.constructionMask * 0.35 : s.constructionMask * 0.09) + s.sparkMask * 0.38,
        );
        return pxRgb(pin > 0 ? mixTo(C0, base, r3, pin) : base);
      }
      if (s.partId === PART_ACCENT) {
        if (s.luma < 0.15) return pxRgb(mixTo(C0, r1, r2, clamp01(s.luma / 0.15) * 0.75));
        return pxRgb(mixTo(C0, r3, r4, clamp01((s.luma - 0.15) * 0.85 + s.rimMask * 0.22)));
      }
      // Razor 1.5-2.5px rim carve on grazing lit edges; opposing dark rim catches cool moonlight slate.
      if ((-s.sdf * m < 2.2 && (s.luma > 0.22 || s.ny < -0.15)) || (s.rimMask > 0.66 && s.luma > 0.24)) {
        if (s.nx > 0.38 && s.luma < 0.34) return pxRgb(MOON_SLATE);
        return pxRgb(mixTo(C0, r3, r4, clamp01((s.luma - 0.22) * 1.1 + s.rimMask * 0.35)));
      }
      // Upward/side architectural raking key; unlit faces sink completely into black paper (lost shadow edges).
      const key = clamp01(s.luma * 0.72 + Math.max(0, -s.nx * 0.38 - s.ny * 0.56 + s.nz * 0.32) * 0.48);
      if (key < 0.34) return pxRgb(r0);
      // Stepped gouache uplight planes with vertical fluted setback ribs driven by horizontal normal facets.
      const flute = sin(s.nx * 18) * 0.048 * (1 - Math.min(1, Math.abs(s.ny)));
      const u = clamp01((key - 0.34) / 0.66 + flute + s.sparkMask * 0.22);
      const band = u < 0.24 ? 1 : u < 0.52 ? 2 : u < 0.8 ? 3 : 4;
      const within = band === 1 ? u / 0.24 : band === 2 ? (u - 0.24) / 0.28 : band === 3 ? (u - 0.52) / 0.28 : (u - 0.8) / 0.2;
      const b0 = band === 1 ? r1 : band === 2 ? r2 : band === 3 ? r3 : r4;
      const b1 = band === 1 ? r2 : band === 2 ? r3 : r4;
      const plane: RgbIn = band < 4 ? mixTo(C0, b0, b1, within * 0.22) : r4;
      return pxRgb(s.edgeMag > 0.55 && band >= 2 ? mixTo(C0, plane, r4, 0.45) : plane);
    }
  }
}
