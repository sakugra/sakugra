// F31 // VECTOR-TOTEM: "Crisp-Stroke Vector-Surrealism & Escher Maze" (v14 Visual Art Overhaul).
// Preserves the F31 identity: a pitch-black occult / celestial poster with a Penrose impossible brick-loop
// totem on a stepped iso plinth, cobalt watcher eyes, a flaming chalice crown, a celestial halo orbit,
// 4-point sparkles, a crescent moon and a double celestial border, in the canonical F31 palette
// (pitch obsidian #08080C, royal cobalt #0E2FA0, vivid emerald #11A86A, warm marquee gold #F2BD3F,
// archival cream #FFFDF6 and coral-vermilion accent #FF3B2F, via the cobalt / emerald / coral / gold /
// cream part ramps), rebuilt through the v14 deterministic 3D-to-2D stack:
//   - True orthographic impossible tribar: three square-section masonry shafts and three cut-stone quoins
//     projected along the (1,1,1) diagonal. Faces are exact projected parallelograms, depth-sorted per
//     sample; the impossible corner is a single ordering rule (the base shaft always wins over the left
//     shaft), so every face keeps physically consistent lighting while the loop closes on itself.
//   - Sculpted masonry: running-bond courses in world space with recessed mortar, rounded bevel arrises,
//     per-brick tone, glazed bevel speculars, rusticated cream quoins and three recessed arched portals
//     (parallax jamb + glowing gold back wall) arranged with three-fold symmetry around the loop.
//   - Stepped iso plinth in its own frame with coursed brick, paver slabs, a projecting staircase rising
//     to a glowing recessed portal, and crisp ray-traced plinth shadows.
//   - Turned golden chalice: a tilted lathe solid (ray-marched profile with turned beads, coral enamel
//     band and a cobalt cabochon) crowned by a layered, curling, inflated-normal sculpted flame.
//   - Watcher eyes: glossy spheres with radial-fibre cobalt irises, coral collarette, gold pupil ring,
//     crisp corneal catchlights and half-round gold bezels; ringed banded planets with true ring
//     occlusion; a terminator-lit crescent moon; faceted 4-point sparkles over a 3-depth starfield.
//   - Sculpted 3D emerald vine climbing the left coral shaft with five cupped, midrib-veined leaves
//     and soft cast shadows onto the brickwork, honoring the iconic F31 botanical counterpoint.
//   - Precision constant-weight 2.5px obsidian keylines (analytic SDF strokes, 2x2 supersampled) and
//     clean `TOTEM` / `F31 // VECTOR-TOTEM` grotesk titling inside a double celestial frame
//     (both suppressed when `hud === false`).
// Full ShowcaseRenderOptions: 4:3 / 16:9 / 9:16 (cover & contain), hud, cam, audioEnergy and the 4-stage
// Glass-Box passPeel (`base_tone` = Base Tone albedo, `normals_shadow`, `geometry` clay, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import { PI, sin, cos, atan2, exp, pow, Xoshiro128, drawGroteskTextRgba, measureGroteskText, encodePng } from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type V3 = readonly [number, number, number];

// ============================================================================
// 0. CANONICAL F31 PALETTE, LIGHTS & DETERMINISTIC MATH
// ============================================================================
const ID = 'vector_surrealism_totem';
const REF_W = 480;
const REF_H = 360;
const SS = 2;
const STROKE_PX = 2.5;

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;

const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
};

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const hexRgb = (h: string): V3 => [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
function mkRamp(hs: readonly string[]): Float64Array {
  const r = new Float64Array(15);
  hs.forEach((h, i) => r.set(hexRgb(h), i * 3));
  return r;
}

// Canonical F31 ramp ['08080c', '0e2fa0', '11a86a', 'f2bd3f', 'fffdf6'], accent 'ff3b2f', and the cartridge part ramps.
const C_OBSIDIAN = hexRgb('08080c');
const C_INK = hexRgb('07070b');
const C_CREAM = hexRgb('fffdf6');
const C_GOLD = hexRgb('f2bd3f');
const R_COBALT = mkRamp(['06103a', '0e2fa0', '2457ff', '7d9cff', 'd6e0ff']);
const R_EMERALD = mkRamp(['032016', '0a5c3a', '11a86a', '6fe0a8', 'dcfff0']);
const R_CORAL = mkRamp(['2a0604', '8a1a10', 'ff3b2f', 'ff8a7a', 'ffe0da']);
const R_GOLD = mkRamp(['2a1c00', '7a5600', 'f2bd3f', 'ffe08a', 'fff6d8']);
const R_CREAM = mkRamp(['3a362c', '7a7464', 'c8c0aa', 'efe8d6', 'fffdf6']);

// Camera space: +u right, +v up, +w toward the viewer. Classic upper-left poster key with a right fill.
const L_KEY: V3 = unit3(-0.18, 0.62, 0.76);
const L_FILL: V3 = unit3(0.8, -0.1, 0.6);
const H_KEY: V3 = unit3(L_KEY[0], L_KEY[1], L_KEY[2] + 1);
const H_FILL: V3 = unit3(L_FILL[0], L_FILL[1], L_FILL[2] + 1);
const L_MOON: V3 = unit3(-0.8, 0.28, -0.62);

// Pass peel modes and the per-sample colour registers (avoids per-sample allocations).
const PEEL_PRINT = 0;
const PEEL_BASE = 1;
const PEEL_NORMALS = 2;
const PEEL_GEOMETRY = 3;
let PEEL = PEEL_PRINT;
let CR = 0;
let CG = 0;
let CB = 0;
let AR = 0;
let AG = 0;
let AB = 0;

function ramp(R: Float64Array, t: number): void {
  const x = cl01(t) * 4;
  let i = floor(x);
  if (i > 3) i = 3;
  const f = x - i;
  const o = i * 3;
  CR = R[o] + (R[o + 3] - R[o]) * f;
  CG = R[o + 1] + (R[o + 4] - R[o + 1]) * f;
  CB = R[o + 2] + (R[o + 5] - R[o + 2]) * f;
}

function paint(r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  if (a >= 1) {
    AR = r;
    AG = g;
    AB = b;
    return;
  }
  AR += (r - AR) * a;
  AG += (g - AG) * a;
  AB += (b - AB) * a;
}

/** Ink keyline: drawn only on the print pass. */
function ink(cov: number): void {
  if (PEEL === PEEL_PRINT && cov > 0) paint(C_INK[0], C_INK[1], C_INK[2], cov);
}

/** Resolve a lit surface into CR/CG/CB for the active pass: print colour, Base Tone albedo, normal map or clay. */
function surf(
  albR: number, albG: number, albB: number,
  nx: number, ny: number, nz: number,
  litR: number, litG: number, litB: number,
  ao: number,
): void {
  if (PEEL === PEEL_PRINT) {
    CR = litR;
    CG = litG;
    CB = litB;
  } else if (PEEL === PEEL_BASE) {
    CR = albR;
    CG = albG;
    CB = albB;
  } else if (PEEL === PEEL_NORMALS) {
    CR = nx * 0.5 + 0.5;
    CG = ny * 0.5 + 0.5;
    CB = nz * 0.5 + 0.5;
  } else {
    const k = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
    const f = max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
    const s = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 40) * 0.18;
    const g = (0.1 + 0.6 * k + 0.17 * f + 0.05 * nz) * ao + s;
    CR = g;
    CG = g * 0.985;
    CB = g * 0.955;
  }
}

/** Per-brick / per-star tone table (Xoshiro128, fixed seed, built once). */
const TONE = (() => {
  const rng = new Xoshiro128(0xf31707e3);
  const t = new Float64Array(256);
  for (let i = 0; i < 256; i++) t[i] = rng.nextFloat() - 0.5;
  return t;
})();

// ============================================================================
// 1. SCENE LAYOUT (480x360 reference frame)
// ============================================================================
const CX = 240;
const CY = 194;
const HALO_X = 240;
const HALO_Y = 188;
const HALO_R = 124;

// Impossible tribar: shafts of square section W along x, y, z; quoins at the corners.
const BAR_S = 22; // ref px per world unit
const BAR_L = 6;
const BAR_WD = 1;
const XC: V3 = [0.816497, 0, 0.57735];
const YC: V3 = [-0.408248, 0.707107, 0.57735];
const ZC: V3 = [-0.408248, -0.707107, 0.57735];
const BAR_OX = CX - BAR_S * BAR_L * 0.408248;
const BAR_OY = CY + BAR_S * BAR_L * 0.235702;
/** Lower edge of the base shaft and the flat top of the apex quoin, in reference px. */
const BAR_BOTTOM_Y = CY + BAR_S * (BAR_L * 0.235702 + 0.707107);
const APEX_Y = CY - BAR_S * (BAR_L * 0.471405 + 0.707107);

// Stepped plinth in a standard iso frame.
const PL_S = 19;
const PL_TOP_Y = BAR_BOTTOM_Y - 7;
const PX_: V3 = [0.707107, -0.408248, 0.57735];
const PY_: V3 = [-0.707107, -0.408248, 0.57735];
const PZ_: V3 = [0, 0.816497, 0.57735];
const PL_OX = CX;
const PL_OY = PL_TOP_Y + 2 * 0.816497 * PL_S;

// Turned chalice (lathe) standing on the apex quoin.
const CH_S = 19.5;
const CH_TILT = 0.32;
const CH_CT = cos(CH_TILT);
const CH_ST = sin(CH_TILT);
const CH_FX = CX;
const CH_FY = APEX_Y + 0.6;

const EYES = [
  { x: CX, y: CY + 1, r: 12.6, gx: 0, gy: -0.04 },
  { x: 340, y: 112, r: 10, gx: -0.5, gy: -0.36 },
  { x: 138, y: 288, r: 9, gx: 0.52, gy: 0.4 },
] as const;

const PLANETS = [
  { x: 146, y: 104, r: 16, tilt: -0.36, elev: 0.33, a: R_COBALT, b: R_CORAL, bands: 3.5, ringR: R_GOLD },
  { x: 340, y: 276, r: 11, tilt: 0.42, elev: 0.3, a: R_CORAL, b: R_GOLD, bands: 2.5, ringR: R_CREAM },
] as const;

const MOON = { x: 412, y: 44, r: 13.5 };

/** Hero 4-point sparkles: [x, y, radius, ramp, rotation]. */
const SPARKS: readonly (readonly [number, number, number, Float64Array, number])[] = [
  [66, 44, 10.5, R_GOLD, 0], [144, 25, 4.2, R_CREAM, 0.4], [324, 28, 5, R_CORAL, 0], [356, 70, 3.6, R_GOLD, 0.4],
  [46, 150, 7, R_GOLD, 0], [442, 176, 5.6, R_CORAL, 0], [432, 218, 3.8, R_EMERALD, 0.4], [40, 222, 4.2, R_CORAL, 0.4],
  [36, 328, 6.6, R_CREAM, 0], [446, 322, 6, R_GOLD, 0], [112, 334, 3.4, R_EMERALD, 0.4], [372, 336, 3.4, R_CORAL, 0.4],
  [240, 14, 3, R_CREAM, 0], [448, 108, 3, R_CREAM, 0.4],
];

// ============================================================================
// 2. PROJECTED BOX FACES (bars + plinth), BUILT ONCE
// ============================================================================
const G_PLINTH = 0;
const G_X = 1;
const G_Y = 2;
const G_Z = 3;

const PAT_BRICK = 1;
const PAT_QUOIN = 2;
const PAT_PBRICK = 3;
const PAT_SLAB = 4;
const PAT_BLOCK = 5;

interface PortalDef { readonly k: number; readonly ac: number; readonly b0: number; readonly hs: number; readonly hw: number; readonly depth: number }
interface BoxDef {
  readonly lo: V3;
  readonly hi: V3;
  readonly group: number;
  readonly ramps: readonly Float64Array[]; // per face normal axis
  readonly pats: readonly number[]; // per face normal axis
  readonly len: number; // bar length axis (-1: plinth stacking, -2: quoin / block)
  readonly portal: PortalDef | null;
}
interface Frame { readonly ax: readonly V3[]; readonly s: number; readonly ox: number; readonly oy: number }
interface Face {
  idx: number; group: number; frame: Frame; box: number; ramp: Float64Array; pat: number;
  ox: number; oy: number; e1x: number; e1y: number; e2x: number; e2y: number;
  i00: number; i01: number; i10: number; i11: number; ha: number; hb: number; len1: number; len2: number;
  w0: number; wa: number; wb: number;
  nx: number; ny: number; nz: number; tax: number; tay: number; taz: number; tbx: number; tby: number; tbz: number;
  k: number; ia: number; ib: number; la: number; lb: number; lo: V3; pk: number; unitPx: number;
  ink: [boolean, boolean, boolean, boolean];
  bx0: number; by0: number; bx1: number; by1: number;
  portal: PortalDef | null; seed: number;
}

const BAR_FRAME: Frame = { ax: [XC, YC, ZC], s: BAR_S, ox: BAR_OX, oy: BAR_OY };
const PL_FRAME: Frame = { ax: [PX_, PY_, PZ_], s: PL_S, ox: PL_OX, oy: PL_OY };

const L = BAR_L;
const WD = BAR_WD;
const QUOIN_R = [R_CREAM, R_CREAM, R_CREAM];
const QUOIN_P = [PAT_QUOIN, PAT_QUOIN, PAT_QUOIN];
const BAR_PORTAL = { ac: (L - WD) / 2, b0: 0, hs: 0.34, hw: 0.17, depth: 0.22 };
const BAR_BOXES: readonly BoxDef[] = [
  { lo: [0, 0, 0], hi: [WD, WD, WD], group: G_X, ramps: QUOIN_R, pats: QUOIN_P, len: -2, portal: null },
  { lo: [WD, 0, 0], hi: [L, WD, WD], group: G_X, ramps: [R_EMERALD, R_EMERALD, R_EMERALD], pats: [PAT_BRICK, PAT_BRICK, PAT_BRICK], len: 0, portal: { k: 2, ...BAR_PORTAL } },
  { lo: [L, 0, 0], hi: [L + WD, WD, WD], group: G_X, ramps: QUOIN_R, pats: QUOIN_P, len: -2, portal: null },
  { lo: [L, WD, 0], hi: [L + WD, L, WD], group: G_Y, ramps: [R_GOLD, R_GOLD, R_GOLD], pats: [PAT_BRICK, PAT_BRICK, PAT_BRICK], len: 1, portal: { k: 0, ...BAR_PORTAL } },
  { lo: [L, L, 0], hi: [L + WD, L + WD, WD], group: G_Y, ramps: QUOIN_R, pats: QUOIN_P, len: -2, portal: null },
  { lo: [L, L, WD], hi: [L + WD, L + WD, L + WD], group: G_Z, ramps: [R_CORAL, R_CORAL, R_CORAL], pats: [PAT_BRICK, PAT_BRICK, PAT_BRICK], len: 2, portal: { k: 1, ...BAR_PORTAL, ac: L / 2 } },
];

const PL_RAMPS = [R_CORAL, R_COBALT, R_CREAM];
const STEP_RAMPS = [R_CORAL, R_COBALT, R_CREAM];
const PL_BOXES: readonly BoxDef[] = [
  { lo: [-1.5, -1.5, 0], hi: [1.5, 1.5, 1], group: G_PLINTH, ramps: PL_RAMPS, pats: [PAT_PBRICK, PAT_PBRICK, PAT_SLAB], len: -1, portal: null },
  { lo: [-1, -1, 1], hi: [1, 1, 2], group: G_PLINTH, ramps: PL_RAMPS, pats: [PAT_PBRICK, PAT_PBRICK, PAT_SLAB], len: -1, portal: { k: 1, ac: 1, b0: 0, hs: 0.42, hw: 0.23, depth: 0.22 } },
  ...[0, 1, 2, 3].map((k): BoxDef => ({
    lo: [-0.34, 1.5, 0.25 * k], hi: [0.34, 1.5 + 0.17 * (4 - k), 0.25 * (k + 1)], group: G_PLINTH, ramps: STEP_RAMPS, pats: [PAT_BLOCK, PAT_BLOCK, PAT_BLOCK], len: -2, portal: null,
  })),
];

function insideBox(p: V3, b: BoxDef, eps: number): boolean {
  return p[0] > b.lo[0] + eps && p[0] < b.hi[0] - eps && p[1] > b.lo[1] + eps && p[1] < b.hi[1] - eps && p[2] > b.lo[2] + eps && p[2] < b.hi[2] - eps;
}

function buildFaces(frame: Frame, boxes: readonly BoxDef[], idxBase: number): Face[] {
  const S = frame.s;
  const proj = (p: V3): [number, number, number] => {
    let u = 0, v = 0, w = 0;
    for (let m = 0; m < 3; m++) {
      u += p[m] * frame.ax[m][0];
      v += p[m] * frame.ax[m][1];
      w += p[m] * frame.ax[m][2];
    }
    return [frame.ox + u * S, frame.oy - v * S, w * S];
  };
  interface Raw { bi: number; k: number; ia: number; ib: number }
  const raws: Raw[] = [];
  boxes.forEach((b, bi) => {
    for (let k = 0; k < 3; k++) {
      let ia: number;
      let ib: number;
      if (b.len >= 0 && b.len !== k) {
        ia = b.len;
        ib = 3 - k - b.len;
      } else if (b.len === -1 && k !== 2) {
        ib = 2;
        ia = 1 - k;
      } else {
        ia = (k + 1) % 3;
        ib = (k + 2) % 3;
      }
      // Skip faces fully buried against a neighbouring box (contact faces).
      const corners: V3[] = [];
      for (const [ca, cb] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const p = [0, 0, 0];
        p[k] = b.hi[k] + 1e-3;
        p[ia] = ca ? b.hi[ia] - 1e-3 : b.lo[ia] + 1e-3;
        p[ib] = cb ? b.hi[ib] - 1e-3 : b.lo[ib] + 1e-3;
        corners.push(p as unknown as V3);
      }
      const buried = boxes.some((o, oi) => oi !== bi && corners.every((c) => insideBox(c, o, 0)));
      if (!buried) raws.push({ bi, k, ia, ib });
    }
  });
  const onFace = (p: number[], r: Raw): boolean => {
    const b = boxes[r.bi];
    if (abs(p[r.k] - b.hi[r.k]) > 1e-9) return false;
    for (let m = 0; m < 3; m++) {
      if (m === r.k) continue;
      if (p[m] < b.lo[m] - 1e-9 || p[m] > b.hi[m] + 1e-9) return false;
    }
    return true;
  };
  return raws.map((r, ri): Face => {
    const b = boxes[r.bi];
    const { k, ia, ib } = r;
    const p0 = [0, 0, 0];
    p0[k] = b.hi[k];
    p0[ia] = b.lo[ia];
    p0[ib] = b.lo[ib];
    const p1 = [...p0];
    p1[ia] = b.hi[ia];
    const p2 = [...p0];
    p2[ib] = b.hi[ib];
    const P0 = proj(p0 as unknown as V3);
    const P1 = proj(p1 as unknown as V3);
    const P2 = proj(p2 as unknown as V3);
    const e1x = P1[0] - P0[0], e1y = P1[1] - P0[1], e2x = P2[0] - P0[0], e2y = P2[1] - P0[1];
    const det = e1x * e2y - e2x * e1y;
    const len1 = sqrt(e1x * e1x + e1y * e1y), len2 = sqrt(e2x * e2x + e2y * e2y);
    const cross = abs(det);
    const la = b.hi[ia] - b.lo[ia], lb = b.hi[ib] - b.lo[ib];
    // Joint (coplanar continuation) edges carry masonry grooves instead of ink keylines.
    const amid = (b.lo[ia] + b.hi[ia]) / 2, bmid = (b.lo[ib] + b.hi[ib]) / 2;
    const probes = [
      [amid, b.lo[ib] - 1e-4], [b.hi[ia] + 1e-4, bmid], [amid, b.hi[ib] + 1e-4], [b.lo[ia] - 1e-4, bmid],
    ];
    const inkFlags = probes.map(([pa, pb]) => {
      const p = [0, 0, 0];
      p[k] = b.hi[k];
      p[ia] = pa;
      p[ib] = pb;
      return !raws.some((o, oi) => oi !== ri && o.k === k && onFace(p, o));
    }) as [boolean, boolean, boolean, boolean];
    const pad = S * 0.2 + 4;
    const xs = [P0[0], P1[0], P2[0], P1[0] + e2x], ys = [P0[1], P1[1], P2[1], P1[1] + e2y];
    const n = frame.ax[k], ta = frame.ax[ia], tb = frame.ax[ib];
    return {
      idx: idxBase + ri, group: b.group, frame, box: r.bi, ramp: b.ramps[k], pat: b.pats[k],
      ox: P0[0], oy: P0[1], e1x, e1y, e2x, e2y,
      i00: e2y / det, i01: -e2x / det, i10: -e1y / det, i11: e1x / det,
      ha: cross / len2, hb: cross / len1, len1, len2,
      w0: P0[2], wa: P1[2] - P0[2], wb: P2[2] - P0[2],
      nx: n[0], ny: n[1], nz: n[2], tax: ta[0], tay: ta[1], taz: ta[2], tbx: tb[0], tby: tb[1], tbz: tb[2],
      k, ia, ib, la, lb, lo: b.lo, pk: b.hi[k], unitPx: sqrt(cross / (la * lb)),
      ink: inkFlags,
      bx0: min(...xs) - pad, by0: min(...ys) - pad, bx1: max(...xs) + pad, by1: max(...ys) + pad,
      portal: b.portal && b.portal.k === k ? b.portal : null,
      seed: (r.bi * 7 + k * 3 + idxBase) | 0,
    };
  });
}

const PL_FACES = buildFaces(PL_FRAME, PL_BOXES, 0);
const BAR_FACES = buildFaces(BAR_FRAME, BAR_BOXES, 100);
const faceBounds = (fs: readonly Face[]): [number, number, number, number] => [
  min(...fs.map((f) => f.bx0)), min(...fs.map((f) => f.by0)), max(...fs.map((f) => f.bx1)), max(...fs.map((f) => f.by1)),
];
const PL_BB = faceBounds(PL_FACES);
const BAR_BB = faceBounds(BAR_FACES);
const PL_LIGHT: V3 = [
  PX_[0] * L_KEY[0] + PX_[1] * L_KEY[1] + PX_[2] * L_KEY[2],
  PY_[0] * L_KEY[0] + PY_[1] * L_KEY[1] + PY_[2] * L_KEY[2],
  PZ_[0] * L_KEY[0] + PZ_[1] * L_KEY[1] + PZ_[2] * L_KEY[2],
];

/** Crisp ray-traced plinth shadow: slab test of the key-light ray against every plinth box. */
function plinthShadow(px: number, py: number, pz: number, self: number): number {
  for (let bi = 0; bi < PL_BOXES.length; bi++) {
    if (bi === self) continue;
    const b = PL_BOXES[bi];
    let t0 = 1e-4, t1 = 1e9;
    const p = [px, py, pz];
    let hit = true;
    for (let m = 0; m < 3; m++) {
      const d = PL_LIGHT[m];
      if (abs(d) < 1e-9) {
        if (p[m] < b.lo[m] || p[m] > b.hi[m]) { hit = false; break; }
        continue;
      }
      let ta = (b.lo[m] - p[m]) / d, tb = (b.hi[m] - p[m]) / d;
      if (ta > tb) { const tt = ta; ta = tb; tb = tt; }
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
      if (t0 > t1) { hit = false; break; }
    }
    if (hit) return 1;
  }
  return 0;
}

// ============================================================================
// 3. FACE SHADING: MASONRY, QUOINS, PORTALS
// ============================================================================
function sdPortal(x: number, y: number, P: PortalDef): number {
  const dx = abs(x - P.ac);
  const yy = y - (P.b0 + P.hs);
  if (yy > 0) return sqrt(dx * dx + yy * yy) - P.hw;
  return max(dx - P.hw, P.b0 - y);
}

/** Soft contact shadows of the eyes and chalice foot on the masonry (screen space). */
function contactShade(X: number, Y: number): number {
  const e = EYES[0];
  const dx = X - (e.x + 1.6), dy = Y - (e.y + 2.6);
  const de = sqrt(dx * dx + dy * dy) - e.r * 1.3;
  let s = de < 8 ? 1 - 0.5 * exp(-max(0, de) / 2.6) : 1;
  const fx = (X - (CH_FX + 1.4)) / (0.82 * CH_S), fy = (Y - (CH_FY + 1.2)) / (0.82 * CH_S * CH_ST + 2.5);
  const df = sqrt(fx * fx + fy * fy);
  if (df < 2.2) s *= 1 - 0.55 * exp(-max(0, df - 0.85) * 3);
  s *= vineShadowFactor(X, Y);
  return s;
}

function shadeFace(f: Face, a: number, b: number, X: number, Y: number, aa: number): void {
  const A = f.la * a, B = f.lb * b;
  const aaU = aa / f.unitPx;
  let sA = 0, sB = 0, groove = 0, tone = 0, gloss = 0.26;
  let row = 0, col = 0;
  // Nearest structural edge (A/B direction toward it) and whether it is a mortar joint or a rounded arris.
  let best = 1e9, dirA = 0, dirB = 0, mortar = false;
  const consider = (d: number, ua: number, ub: number, isMortar: boolean): void => {
    if (d < best) { best = d; dirA = ua; dirB = ub; mortar = isMortar; }
  };
  let bev = 0.075, mh = 0.026;
  if (f.pat === PAT_BRICK || f.pat === PAT_PBRICK) {
    const ch = f.pat === PAT_BRICK ? 1 / 3 : 0.25;
    const bl = f.pat === PAT_BRICK ? 5 / 7 : 0.5;
    const nRows = Math.round(f.lb / ch);
    row = floor(B / ch);
    if (row < 0) row = 0;
    if (row > nRows - 1) row = nRows - 1;
    const fb = B - row * ch;
    const shift = row & 1 ? bl * 0.5 : 0;
    const As = A + shift;
    col = floor(As / bl);
    const fa = As - col * bl;
    consider(fa, -1, 0, true);
    consider(bl - fa, 1, 0, true);
    consider(fb, 0, -1, !(row === 0 && f.ink[0]));
    consider(ch - fb, 0, 1, !(row === nRows - 1 && f.ink[2]));
    consider(A, -1, 0, !f.ink[3]);
    consider(f.la - A, 1, 0, !f.ink[1]);
    tone = TONE[(hash2(row, col, f.seed) * 256) | 0] * 0.08;
    if (f.pat === PAT_PBRICK) { bev = 0.06; mh = 0.022; }
  } else if (f.pat === PAT_SLAB) {
    const sz = 0.5;
    const ga = floor(A / sz), gb = floor(B / sz);
    const fa = A - ga * sz, fb = B - gb * sz;
    consider(fa, -1, 0, ga > 0 || !f.ink[3]);
    consider(sz - fa, 1, 0, A < f.la - sz + 1e-6 ? true : !f.ink[1]);
    consider(fb, 0, -1, gb > 0 || !f.ink[0]);
    consider(sz - fb, 0, 1, B < f.lb - sz + 1e-6 ? true : !f.ink[2]);
    row = ga;
    col = gb;
    tone = TONE[(hash2(ga, gb, f.seed + 9) * 256) | 0] * 0.05;
    bev = 0.05;
    mh = 0.02;
    gloss = 0.18;
  } else {
    // Quoin / step block: one cut stone with rounded arrises and (quoins) a raised rusticated panel.
    consider(A, -1, 0, !f.ink[3]);
    consider(f.la - A, 1, 0, !f.ink[1]);
    consider(B, 0, -1, !f.ink[0]);
    consider(f.lb - B, 0, 1, !f.ink[2]);
    bev = f.pat === PAT_QUOIN ? 0.085 : 0.06;
    gloss = 0.3;
  }
  // Mortar groove / bevel slope.
  const e = mortar ? best - mh : best;
  if (mortar) groove = 1 - sstep(-aaU * 0.6, aaU * 0.6, e);
  if (e < bev) {
    const kk = 1 - max(0, e) / bev;
    const sl = kk * kk * 1.15;
    sA = dirA * sl;
    sB = dirB * sl;
  }
  if (f.pat === PAT_QUOIN) {
    // Raised panel margin: a second small chamfer ring well inside the block.
    const m = best - 0.2;
    if (m > -0.035 && m < 0.035) {
      const kk = 1 - abs(m) / 0.035;
      const sgn = m < 0 ? 0.55 : 0;
      sA += dirA * kk * sgn;
      sB += dirB * kk * sgn;
    }
    tone = 0.02;
  }
  let nx = f.nx + sA * f.tax + sB * f.tbx;
  let ny = f.ny + sA * f.tay + sB * f.tby;
  let nz = f.nz + sA * f.taz + sB * f.tbz;
  const nl = 1 / sqrt(nx * nx + ny * ny + nz * nz);
  nx *= nl;
  ny *= nl;
  nz *= nl;

  // Shadows: crisp ray-traced plinth shadows, soft contact shade from the eye / chalice on the bars.
  let sh = 1;
  if (f.group === G_PLINTH) {
    const lp = [0, 0, 0];
    lp[f.k] = f.pk + 1e-4;
    lp[f.ia] = f.lo[f.ia] + A;
    lp[f.ib] = f.lo[f.ib] + B;
    if (plinthShadow(lp[0], lp[1], lp[2], f.box)) sh = 0.52;
    if (f.k === 2 && Y >= BAR_BOTTOM_Y - 1.5) sh *= 1 - 0.65 * exp(-max(0, Y - BAR_BOTTOM_Y) / 3.8);
  } else {
    sh = contactShade(X, Y);
  }
  const lk = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
  const lf = max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
  let t = (0.2 + 0.55 * lk * sh + 0.22 * lf + tone + (f.pat === PAT_QUOIN ? 0.1 : 0)) * (0.72 + 0.28 * sh);
  t = mix(t, 0.04, groove * 0.85);
  ramp(f.ramp, t);
  let r = CR, g = CG, bb = CB;
  if (t < 0.42 && f.ramp !== R_COBALT) {
    // Royal-cobalt cool shadows (poster colour-shadow convention).
    const c = 0.24 * (1 - t / 0.42);
    ramp(R_COBALT, t * 0.9);
    r = mix(r, CR, c);
    g = mix(g, CG, c);
    bb = mix(bb, CB, c);
  }
  const sp = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 38) * gloss * (1 - groove) * sh;
  r += sp;
  g += sp * 0.97;
  bb += sp * 0.88;
  ramp(f.ramp, groove > 0.5 ? 0.06 : 0.5);
  surf(CR, CG, CB, nx, ny, nz, r, g, bb, 1 - groove * 0.6);

  // Recessed arched portal: parallax jamb march + glowing marquee-gold back wall.
  const P = f.portal;
  if (!P) return;
  const sd = sdPortal(A, B, P);
  const sdPx = sd * f.unitPx;
  if (sdPx > aa * 1.5) return;
  const fr = CR, fg = CG, fb2 = CB;
  const dA = -f.taz, dB = -f.tbz, nw = f.nz;
  const tBack = P.depth / nw;
  let tHit = -1;
  let tPrev = 0;
  for (let j = 1; j <= 10; j++) {
    const tt = (tBack * j) / 10;
    if (sdPortal(A + dA * tt, B + dB * tt, P) > 0) {
      let lo = tPrev, hi = tt;
      for (let it = 0; it < 5; it++) {
        const md = (lo + hi) / 2;
        if (sdPortal(A + dA * md, B + dB * md, P) > 0) hi = md;
        else lo = md;
      }
      tHit = (lo + hi) / 2;
      break;
    }
    tPrev = tt;
  }
  let rr: number, rg: number, rb: number, qnx: number, qny: number, qnz: number, albR: number, albG: number, albB: number;
  if (tHit >= 0) {
    const ja = A + dA * tHit, jb = B + dB * tHit, h = 0.004;
    let ga = sdPortal(ja + h, jb, P) - sdPortal(ja - h, jb, P);
    let gb = sdPortal(ja, jb + h, P) - sdPortal(ja, jb - h, P);
    const gl = sqrt(ga * ga + gb * gb) || 1;
    ga /= gl;
    gb /= gl;
    qnx = -(ga * f.tax + gb * f.tbx);
    qny = -(ga * f.tay + gb * f.tby);
    qnz = -(ga * f.taz + gb * f.tbz);
    const depthF = cl01((tHit * nw) / P.depth);
    const lam = max(0, qnx * L_KEY[0] + qny * L_KEY[1] + qnz * L_KEY[2]);
    ramp(f.ramp, 0.08 + 0.34 * lam * (1 - depthF * 0.72));
    const sr = CR, sg = CG, sb = CB;
    ramp(R_GOLD, 0.24 + 0.42 * depthF);
    const gw = 0.16 + 0.56 * depthF;
    rr = mix(sr, CR, gw);
    rg = mix(sg, CG, gw);
    rb = mix(sb, CB, gw);
    ramp(f.ramp, 0.24);
    albR = CR;
    albG = CG;
    albB = CB;
  } else {
    const ba = A + dA * tBack, bb2 = B + dB * tBack;
    const u = (ba - P.ac) / P.hw, v = cl01((bb2 - P.b0) / (P.hs + P.hw));
    // Vaulted dark crown shading down into warm lantern glow + subtle interior stone steps near the sill
    const vault = sstep(0.62, 1.0, v) * 0.55;
    const stepShade = v < 0.34 ? (floor(v * 10.5) & 1 ? 0.09 : 0) : 0;
    const glow = cl01(1 - 0.62 * sqrt(u * u * 0.65 + (v - 0.36) * (v - 0.36)) - vault - stepShade);
    ramp(R_GOLD, 0.28 + 0.65 * glow);
    rr = CR;
    rg = CG;
    rb = CB;
    qnx = f.nx;
    qny = f.ny;
    qnz = f.nz;
    albR = C_GOLD[0];
    albG = C_GOLD[1];
    albB = C_GOLD[2];
  }
  surf(albR, albG, albB, qnx, qny, qnz, rr, rg, rb, tHit >= 0 ? 0.5 : 0.38);
  const cov = cl01(0.5 - sdPx / aa);
  CR = mix(fr, CR, cov);
  CG = mix(fg, CG, cov);
  CB = mix(fb2, CB, cov);
  // Crisp obsidian arch keyline around the portal opening.
  if (PEEL === PEEL_PRINT) {
    const lip = cl01((0.95 - abs(sdPx)) / aa + 0.5) * 0.92;
    CR = mix(CR, C_INK[0], lip);
    CG = mix(CG, C_INK[1], lip);
    CB = mix(CB, C_INK[2], lip);
  }
}

// ============================================================================
// 4. PER-SAMPLE DEPTH-SORTED FACE COMPOSITING (with the impossible-corner rule)
// ============================================================================
const MAXC = 48;
const C_F: Face[] = new Array(MAXC);
const C_W = new Float64Array(MAXC);
const C_A = new Float64Array(MAXC);
const C_B = new Float64Array(MAXC);
const C_SD = new Float64Array(MAXC);

/** `true` when face i is in front of face j at this sample (base shaft group always beats the left shaft). */
function inFront(fi: Face, wi: number, fj: Face, wj: number): boolean {
  if (fi.group === G_X && fj.group === G_Z) return true;
  if (fi.group === G_Z && fj.group === G_X) return false;
  if (abs(wi - wj) > 1e-6) return wi > wj;
  return fi.idx > fj.idx;
}

function edgeDist(perp: number, along: number, len: number): number {
  const ext = (along < 0 ? -along : along > 1 ? along - 1 : 0) * len;
  return sqrt(perp * perp + ext * ext);
}

function paintFaces(faces: readonly Face[], X: number, Y: number, aa: number, half: number): void {
  let n = 0;
  const reach = half + aa;
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    if (X < f.bx0 || X > f.bx1 || Y < f.by0 || Y > f.by1) continue;
    const qx = X - f.ox, qy = Y - f.oy;
    const a = f.i00 * qx + f.i01 * qy;
    const b = f.i10 * qx + f.i11 * qy;
    const sd = max(-a * f.ha, (a - 1) * f.ha, -b * f.hb, (b - 1) * f.hb);
    if (sd > reach) continue;
    const ac = a < 0 ? 0 : a > 1 ? 1 : a, bc = b < 0 ? 0 : b > 1 ? 1 : b;
    const w = f.w0 + ac * f.wa + bc * f.wb;
    // insertion sort, back to front
    let j = n;
    while (j > 0 && inFront(C_F[j - 1], C_W[j - 1], f, w)) {
      C_F[j] = C_F[j - 1];
      C_W[j] = C_W[j - 1];
      C_A[j] = C_A[j - 1];
      C_B[j] = C_B[j - 1];
      C_SD[j] = C_SD[j - 1];
      j--;
    }
    C_F[j] = f;
    C_W[j] = w;
    C_A[j] = a;
    C_B[j] = b;
    C_SD[j] = sd;
    if (n < MAXC - 1) n++;
  }
  for (let c = 0; c < n; c++) {
    const f = C_F[c], a = C_A[c], b = C_B[c], sd = C_SD[c];
    const cov = cl01(0.5 - sd / aa);
    if (cov > 0) {
      shadeFace(f, a < 0 ? 0 : a > 1 ? 1 : a, b < 0 ? 0 : b > 1 ? 1 : b, X, Y, aa);
      paint(CR, CG, CB, cov);
    }
    if (PEEL === PEEL_PRINT) {
      let d = 1e9;
      if (f.ink[0]) d = min(d, edgeDist(abs(b) * f.hb, a, f.len1));
      if (f.ink[1]) d = min(d, edgeDist(abs(a - 1) * f.ha, b, f.len2));
      if (f.ink[2]) d = min(d, edgeDist(abs(b - 1) * f.hb, a, f.len1));
      if (f.ink[3]) d = min(d, edgeDist(abs(a) * f.ha, b, f.len2));
      ink(cl01((half - d) / aa + 0.5));
    }
  }
}

// ============================================================================
// 5. TURNED CHALICE (tilted lathe) & SCULPTED FLAME
// ============================================================================
const CH_PTS: readonly (readonly [number, number])[] = [
  [0.0, 0.78], [0.05, 0.8], [0.1, 0.74], [0.18, 0.54], [0.28, 0.33], [0.4, 0.2], [0.52, 0.145], [0.62, 0.15],
  [0.7, 0.26], [0.77, 0.305], [0.84, 0.26], [0.92, 0.15], [1.02, 0.14], [1.1, 0.2], [1.22, 0.42], [1.38, 0.66],
  [1.58, 0.86], [1.8, 0.98], [2.02, 1.04], [2.16, 1.06], [2.22, 1.085], [2.27, 1.07],
];
const CH_TOP = 2.27;
const CH_RTOP = 1.07;
const CH_N = 1024;
const CH_R = (() => {
  const out = new Float64Array(CH_N + 1);
  for (let i = 0; i <= CH_N; i++) {
    const y = (i / CH_N) * CH_TOP;
    let s = 0;
    while (s < CH_PTS.length - 2 && CH_PTS[s + 1][0] < y) s++;
    const p0 = CH_PTS[max(0, s - 1)], p1 = CH_PTS[s], p2 = CH_PTS[s + 1], p3 = CH_PTS[min(CH_PTS.length - 1, s + 2)];
    const t = cl01((y - p1[0]) / (p2[0] - p1[0]));
    const t2 = t * t, t3 = t2 * t;
    // Catmull-Rom on radius (uniform parameter per span)
    let r = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
    // Turned beads framing the coral enamel band and the bowl collar.
    const b1 = (y - 1.13) / 0.022, b2 = (y - 1.6) / 0.02, b3 = (y - 1.86) / 0.02;
    r += 0.032 * exp(-b1 * b1) + 0.03 * exp(-b2 * b2) + 0.03 * exp(-b3 * b3);
    out[i] = max(0.01, r);
  }
  return out;
})();
function chR(y: number): number {
  if (y <= 0) return CH_R[0];
  if (y >= CH_TOP) return CH_R[CH_N];
  const x = (y / CH_TOP) * CH_N;
  const i = floor(x);
  return CH_R[i] + (CH_R[min(CH_N, i + 1)] - CH_R[i]) * (x - i);
}

// Exact silhouette of the tilted lathe = union of its slice ellipses, one extent per 0.2px reference row.
const CH_DY = 0.2;
const CH_Y0 = CH_FY - (CH_TOP * CH_CT + CH_RTOP * CH_ST) * CH_S - 2;
const CH_Y1 = CH_FY + 0.82 * CH_ST * CH_S + 2;
const CH_ROWS = Math.ceil((CH_Y1 - CH_Y0) / CH_DY) + 1;
const CH_EXT = (() => {
  const ext = new Float64Array(CH_ROWS);
  for (let i = 0; i < CH_ROWS; i++) {
    const v = -(CH_Y0 + i * CH_DY - CH_FY) / CH_S;
    let e = 0;
    for (let s = 0; s <= 700; s++) {
      const y = (s / 700) * CH_TOP;
      const r = chR(y);
      const bb = r * CH_ST;
      const dv = v - y * CH_CT;
      if (abs(dv) <= bb) e = max(e, r * sqrt(1 - (dv / bb) * (dv / bb)));
    }
    ext[i] = e * CH_S;
  }
  return ext;
})();

function chaliceSd(X: number, Y: number, reach: number): number {
  const x = abs(X - CH_FX);
  const fi = (Y - CH_Y0) / CH_DY;
  if (fi < -reach / CH_DY - 1 || fi > CH_ROWS + reach / CH_DY) return 1e9;
  const i0 = floor(fi);
  const ex = i0 >= 0 && i0 < CH_ROWS - 1 ? CH_EXT[i0] + (CH_EXT[i0 + 1] - CH_EXT[i0]) * (fi - i0) : 0;
  const inside = ex > 0 && x < ex;
  if (inside && x < ex - reach - 1) return -(reach + 1);
  if (!inside && x > ex + reach + 1 && i0 > 0 && i0 < CH_ROWS - 1 && CH_EXT[max(0, i0 - 8)] > 0 && CH_EXT[min(CH_ROWS - 1, i0 + 8)] > 0) return reach + 1;
  const k = Math.ceil((reach + 1) / CH_DY) + 1;
  let d2 = 1e18;
  for (let i = max(0, i0 - k); i < min(CH_ROWS - 1, i0 + k); i++) {
    const ax = CH_EXT[i], ay = CH_Y0 + i * CH_DY, bx = CH_EXT[i + 1], by = ay + CH_DY;
    if (ax === 0 && bx === 0) continue;
    const ex2 = bx - ax, ey2 = by - ay, wx = x - ax, wy = Y - ay;
    const t = cl01((wx * ex2 + wy * ey2) / (ex2 * ex2 + ey2 * ey2));
    const qx = wx - ex2 * t, qy = wy - ey2 * t;
    d2 = min(d2, qx * qx + qy * qy);
  }
  const d = sqrt(d2);
  return inside ? -d : d;
}

interface ChHit { kind: number; nx: number; ny: number; nz: number; y: number; rho: number }
const CHH: ChHit = { kind: 0, nx: 0, ny: 0, nz: 1, y: 0, rho: 0 };

/** Ray-march the tilted lathe. kind: 0 miss, 1 outer side, 2 lip top, 3 interior. */
function marchChalice(X: number, Y: number): void {
  const u = (X - CH_FX) / CH_S;
  const v = -(Y - CH_FY) / CH_S;
  CHH.kind = 0;
  if (abs(u) > CH_RTOP + 0.05) return;
  const w0 = 1.3;
  const y0 = v * CH_CT + w0 * CH_ST, z0 = -v * CH_ST + w0 * CH_CT;
  // Opening (cap plane y = CH_TOP) seen from above.
  const tCap = (y0 - CH_TOP) / CH_ST;
  if (tCap >= 0) {
    const zc = z0 - tCap * CH_CT;
    const rc = sqrt(u * u + zc * zc);
    if (rc <= CH_RTOP) {
      CHH.kind = rc > CH_RTOP - 0.07 ? 2 : 3;
      CHH.nx = 0;
      CHH.ny = CH_CT;
      CHH.nz = CH_ST;
      CHH.y = CH_TOP;
      CHH.rho = rc;
      return;
    }
  }
  let t = max(0, tCap > 0 ? tCap - 0.02 : 0);
  let prevT = t;
  for (let it = 0; it < 110; it++) {
    const y = y0 - t * CH_ST, z = z0 - t * CH_CT;
    if (y < -0.02 || t > 4) return;
    const f = sqrt(u * u + z * z) - chR(y);
    const fy = max(f, y - CH_TOP);
    if (fy < 0.0015) {
      let lo = prevT, hi = t;
      for (let k = 0; k < 6; k++) {
        const md = (lo + hi) / 2;
        const ym = y0 - md * CH_ST, zm = z0 - md * CH_CT;
        if (sqrt(u * u + zm * zm) - chR(ym) < 0) hi = md;
        else lo = md;
      }
      const yh = y0 - hi * CH_ST, zh = z0 - hi * CH_CT;
      const rho = sqrt(u * u + zh * zh) || 1e-6;
      const dr = (chR(yh + 0.006) - chR(yh - 0.006)) / 0.012;
      let lx = u / rho, ly = -dr, lz = zh / rho;
      const ll = 1 / sqrt(lx * lx + ly * ly + lz * lz);
      lx *= ll;
      ly *= ll;
      lz *= ll;
      CHH.kind = 1;
      CHH.nx = lx;
      CHH.ny = ly * CH_CT - lz * CH_ST;
      CHH.nz = ly * CH_ST + lz * CH_CT;
      CHH.y = yh;
      CHH.rho = rho;
      return;
    }
    prevT = t;
    t += max(fy * 0.32, 0.0025);
  }
}

/** Polished turned-gold environment response (soft box, sky gradient, dark horizon band, lathe rings). */
function goldEnv(nx: number, ny: number, nz: number, y: number): number {
  const rx = 2 * nz * nx, ry = 2 * nz * ny, rz = 2 * nz * nz - 1;
  let e = 0.36 + 0.26 * ry;
  e += 0.5 * sstep(0.55, 0.95, rx * L_KEY[0] + ry * L_KEY[1] + rz * L_KEY[2]);
  e -= 0.3 * exp(-(((ry + 0.1) / 0.13) ** 2));
  e += 0.14 * max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
  e += 0.01 * sin(y * 110);
  return e;
}

// Flame: five curling tongues rising cleanly from inside the chalice mouth (chalice units above opening centre).
const FL_BASE_V = CH_TOP * CH_CT - 0.14;
const FL_TONGUES: readonly (readonly number[])[] = [
  // [baseX, height, baseWidth, curlAmp, curlPhase, hook]
  [0.0, 2.32, 0.44, 0.28, 0.15, -0.38],
  [-0.36, 1.64, 0.33, -0.34, 0.55, -0.28],
  [0.38, 1.82, 0.34, 0.32, 0.35, 0.32],
  [-0.64, 1.04, 0.22, -0.26, 0.25, -0.2],
  [0.64, 1.12, 0.22, 0.26, 0.18, 0.22],
];
const FL_SEG = 14;
const FL_PTS = FL_TONGUES.map(([bx, H, wb, amp, ph, hook]) => {
  const p = new Float64Array((FL_SEG + 1) * 3);
  for (let i = 0; i <= FL_SEG; i++) {
    const t = i / FL_SEG;
    p[i * 3] = bx * (1 - 0.32 * t) + amp * sin(PI * 1.25 * t + ph) * t + hook * t * t * t;
    p[i * 3 + 1] = H * t;
    p[i * 3 + 2] = wb * pow(1 - t, 0.76) * (1 + 0.4 * sin(PI * t * 0.9));
  }
  return p;
});
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};
/** Flame field (chalice units, origin at flame base, v up). `stretch` scales height (audio). */
function flameF(u: number, v: number, stretch: number): number {
  const vv = v / stretch;
  let d = (sqrt((u / 0.72) ** 2 + ((vv - 0.1) / 0.24) ** 2) - 1) * 0.24;
  for (let ti = 0; ti < FL_PTS.length; ti++) {
    const p = FL_PTS[ti];
    let dt = 1e9;
    for (let i = 0; i < FL_SEG; i++) {
      const ax = p[i * 3], ay = p[i * 3 + 1], bx = p[i * 3 + 3], by = p[i * 3 + 4];
      const ex = bx - ax, ey = by - ay, wx = u - ax, wy = vv - ay;
      const t = cl01((wx * ex + wy * ey) / (ex * ex + ey * ey));
      const qx = wx - ex * t, qy = wy - ey * t;
      const dd = sqrt(qx * qx + qy * qy) - (p[i * 3 + 2] + (p[i * 3 + 5] - p[i * 3 + 2]) * t);
      if (dd < dt) dt = dd;
    }
    d = smin(d, dt, 0.06);
  }
  return d;
}
const FL_SCALES = [1, 0.72, 0.48, 0.26];
const FL_RAMPS = [R_CORAL, R_GOLD, R_GOLD, R_CREAM];
const FL_T = [0.4, 0.46, 0.66, 0.82];
function flameLayer(u: number, v: number, k: number, stretch: number): number {
  const s = FL_SCALES[k];
  return flameF(u / s, v / s, stretch) * s;
}

// ============================================================================
// 5B. SCULPTED 3D EMERALD BOTANICAL VINE & CUPPED LEAVES (climbing left shaft)
// ============================================================================
const VINE_SEG = 34;
const VINE_START_X = 175;
const VINE_START_Y = 224;
const VINE_END_X = 231.5;
const VINE_END_Y = 128;
const VINE_DX = VINE_END_X - VINE_START_X;
const VINE_DY = VINE_END_Y - VINE_START_Y;
const VINE_LEN = sqrt(VINE_DX * VINE_DX + VINE_DY * VINE_DY);
const VINE_NX = -VINE_DY / VINE_LEN;
const VINE_NY = VINE_DX / VINE_LEN;
const VINE_ANG = atan2(VINE_DY, VINE_DX);

function vinePoint(t: number): [number, number] {
  // Swings gracefully along the coral shaft, curving inward around the glowing coral portal at t ~ 0.5
  const env = sin(PI * cl01(t * 0.94 + 0.03));
  const dt = (t - 0.5) / 0.16;
  const wave = (5.8 * sin(t * 2.5 * PI * 2 + 0.65) + 5.8 * exp(-dt * dt)) * (0.42 + 0.58 * env);
  return [VINE_START_X + VINE_DX * t + VINE_NX * wave, VINE_START_Y + VINE_DY * t + VINE_NY * wave];
}

const VINE_PTS = (() => {
  const arr = new Float64Array((VINE_SEG + 1) * 3);
  for (let i = 0; i <= VINE_SEG; i++) {
    const t = i / VINE_SEG;
    const [x, y] = vinePoint(t);
    arr[i * 3] = x;
    arr[i * 3 + 1] = y;
    arr[i * 3 + 2] = mix(2.05, 1.25, t);
  }
  return arr;
})();

interface LeafDef {
  readonly bx: number; readonly by: number; readonly ca: number; readonly sa: number;
  readonly len: number; readonly wd: number; readonly R: number; readonly off: number;
  readonly bright: number; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number;
}
const VINE_LEAVES: readonly LeafDef[] = [
  [0.14, -0.92, 16.0, 5.2, 0.04],
  [0.31, 0.86, 15.4, 5.0, -0.02],
  [0.52, 0.88, 14.6, 4.7, 0.07],
  [0.69, -0.92, 14.0, 4.5, 0.0],
  [0.85, -0.86, 12.6, 4.2, 0.05],
].map(([t, da, lenL, wd, bright]) => {
  const [bx, by] = vinePoint(t);
  const ang = VINE_ANG + da;
  const ca = cos(ang), sa = sin(ang);
  const R = (lenL * lenL) / (8 * wd) + wd * 0.5;
  const off = R - wd;
  const pad = lenL + 4;
  return { bx, by, ca, sa, len: lenL, wd, R, off, bright, x0: bx - pad, y0: by - pad, x1: bx + pad, y1: by + pad };
});

const VINE_BB: readonly [number, number, number, number] = [142, 114, 244, 250];

/** Soft drop-shadow factor cast by the vine onto the left coral masonry. */
function vineShadowFactor(X: number, Y: number): number {
  const sx = X - 2.0, sy = Y - 2.6;
  if (sx < VINE_BB[0] || sx > VINE_BB[2] || sy < VINE_BB[1] || sy > VINE_BB[3]) return 1;
  let dMin = 1e9;
  for (let i = 0; i < VINE_SEG; i++) {
    const ax = VINE_PTS[i * 3], ay = VINE_PTS[i * 3 + 1], bx = VINE_PTS[i * 3 + 3], by = VINE_PTS[i * 3 + 4];
    const ex = bx - ax, ey = by - ay, wx = sx - ax, wy = sy - ay;
    const t = cl01((wx * ex + wy * ey) / (ex * ex + ey * ey));
    const qx = wx - ex * t, qy = wy - ey * t;
    const d = sqrt(qx * qx + qy * qy) - (VINE_PTS[i * 3 + 2] + (VINE_PTS[i * 3 + 5] - VINE_PTS[i * 3 + 2]) * t);
    if (d < dMin) dMin = d;
  }
  for (let i = 0; i < VINE_LEAVES.length; i++) {
    const lf = VINE_LEAVES[i];
    if (sx < lf.x0 || sx > lf.x1 || sy < lf.y0 || sy > lf.y1) continue;
    const u = (sx - lf.bx) * lf.ca + (sy - lf.by) * lf.sa - lf.len * 0.5;
    const v = -(sx - lf.bx) * lf.sa + (sy - lf.by) * lf.ca;
    const d = max(sqrt(u * u + (v - lf.off) * (v - lf.off)), sqrt(u * u + (v + lf.off) * (v + lf.off))) - lf.R;
    if (d < dMin) dMin = d;
  }
  return dMin < 3.5 ? 1 - 0.36 * exp(-max(0, dMin) / 1.5) : 1;
}

function paintVine(X: number, Y: number, aa: number, half: number): void {
  if (X < VINE_BB[0] || X > VINE_BB[2] || Y < VINE_BB[1] || Y > VINE_BB[3]) return;
  const reach = half + aa;
  // 1) Five cupped botanical leaves with recessed central midrib
  for (let i = 0; i < VINE_LEAVES.length; i++) {
    const lf = VINE_LEAVES[i];
    if (X < lf.x0 || X > lf.x1 || Y < lf.y0 || Y > lf.y1) continue;
    const u = (X - lf.bx) * lf.ca + (Y - lf.by) * lf.sa - lf.len * 0.5;
    const v = -(X - lf.bx) * lf.sa + (Y - lf.by) * lf.ca;
    const sd = max(sqrt(u * u + (v - lf.off) * (v - lf.off)), sqrt(u * u + (v + lf.off) * (v + lf.off))) - lf.R;
    if (sd > reach) continue;
    if (sd < aa) {
      const cov = cl01(0.5 - sd / aa);
      const vn = v / lf.wd; // -1..1 across leaf blade
      const un = u / (lf.len * 0.5); // -1..1 along leaf length
      // Cupped V-trough normal + gentle longitudinal arch
      const sgn = vn < 0 ? -1 : 1;
      const cup = sgn * (0.42 + 0.25 * abs(vn));
      const arch = -un * 0.22;
      let sx = arch * lf.ca - cup * lf.sa;
      let sy = arch * lf.sa + cup * lf.ca;
      let nx = sx, ny = -sy, nz = 1;
      const nl = 1 / sqrt(nx * nx + ny * ny + nz * nz);
      nx *= nl; ny *= nl; nz *= nl;
      const lk = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
      const lf2 = max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
      const vn7 = vn * 7.5;
      const midrib = exp(-vn7 * vn7) * (1 - sstep(0.55, 0.95, abs(un)));
      const t = 0.22 + 0.56 * lk + 0.14 * lf2 + lf.bright + midrib * 0.14;
      ramp(R_EMERALD, t);
      const sp = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 44) * 0.28;
      const lr = CR + sp, lg = CG + sp * 0.98, lb = CB + sp * 0.92;
      surf(R_EMERALD[6], R_EMERALD[7], R_EMERALD[8], nx, ny, nz, lr, lg, lb, 1);
      paint(CR, CG, CB, cov);
      // Crisp central midrib vein highlight / dark line in print pass
      if (PEEL === PEEL_PRINT && abs(un) < 0.78) {
        const vein = cl01((0.35 - abs(v)) / aa + 0.5) * 0.35 * cov;
        paint(R_EMERALD[0], R_EMERALD[1], R_EMERALD[2], vein);
      }
    }
    ink(cl01((half - abs(sd)) / aa + 0.5));
  }

  // 2) Winding 3D cylindrical stem on top of the leaf petioles
  let bestD = 1e9, bestPx = 0, bestPy = 0, bestR = 1.6;
  for (let i = 0; i < VINE_SEG; i++) {
    const ax = VINE_PTS[i * 3], ay = VINE_PTS[i * 3 + 1], bx = VINE_PTS[i * 3 + 3], by = VINE_PTS[i * 3 + 4];
    const ex = bx - ax, ey = by - ay, wx = X - ax, wy = Y - ay;
    const t = cl01((wx * ex + wy * ey) / (ex * ex + ey * ey));
    const qx = wx - ex * t, qy = wy - ey * t;
    const r = VINE_PTS[i * 3 + 2] + (VINE_PTS[i * 3 + 5] - VINE_PTS[i * 3 + 2]) * t;
    const d = sqrt(qx * qx + qy * qy) - r;
    if (d < bestD) {
      bestD = d;
      bestPx = qx;
      bestPy = qy;
      bestR = r;
    }
  }
  if (bestD > reach) return;
  if (bestD < aa) {
    const cov = cl01(0.5 - bestD / aa);
    const dist = bestD + bestR;
    const q = cl01(dist / bestR);
    const invD = dist > 1e-6 ? 1 / dist : 0;
    const nx = bestPx * invD * q;
    const ny = -bestPy * invD * q;
    const nz = sqrt(max(0, 1 - q * q));
    const lk = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
    const lf2 = max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
    ramp(R_EMERALD, 0.16 + 0.56 * lk + 0.16 * lf2);
    const sp = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 52) * 0.34;
    const lr = CR + sp, lg = CG + sp, lb = CB + sp * 0.92;
    surf(R_EMERALD[3], R_EMERALD[4], R_EMERALD[5], nx, ny, nz, lr, lg, lb, 1);
    paint(CR, CG, CB, cov);
  }
  ink(cl01((half - abs(bestD)) / aa + 0.5));
}

// ============================================================================
// 6. EYES, PLANETS, MOON, SPARKLES, STARFIELD, HALO
// ============================================================================
function paintEye(X: number, Y: number, e: (typeof EYES)[number], aa: number, half: number): void {
  const R = e.r, Rb = R * 1.3;
  const dx = X - e.x, dy = Y - e.y;
  const rho = sqrt(dx * dx + dy * dy);
  if (rho > Rb + half + aa) return;
  const ux = rho > 1e-6 ? dx / rho : 0, uy = rho > 1e-6 ? -dy / rho : 0;
  // Half-round gold bezel.
  if (rho > R - aa) {
    const s = cl01(((rho - (R + Rb) / 2) / ((Rb - R) / 2) + 1) / 2) * 2 - 1;
    const hz = sqrt(max(0, 1 - s * s));
    const nx = ux * s, ny = uy * s, nz = hz;
    const ev = goldEnv(nx, ny, nz, 0) - 0.18 * sstep(-0.4, -1, s);
    ramp(R_GOLD, ev);
    const lr = CR, lg = CG, lb = CB;
    surf(C_GOLD[0], C_GOLD[1], C_GOLD[2], nx, ny, nz, lr, lg, lb, 1);
    paint(CR, CG, CB, cl01(0.5 - (rho - Rb) / aa));
  }
  if (rho < R + aa) {
    const q = cl01(rho / R);
    const nx = ux * q, ny = uy * q, nz = sqrt(max(0, 1 - q * q));
    const g = unit3(e.gx * 0.45, -e.gy * 0.45, 1);
    const c = nx * g[0] + ny * g[1] + nz * g[2];
    const cosI = 0.79, cosP = 0.945;
    const lk = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
    let r: number, gg: number, b: number, alb: V3;
    if (c > cosI) {
      const t = (1 - c) / (1 - cosI);
      // tangent basis around the gaze
      let e1x = g[2], e1y = 0, e1z = -g[0];
      const el = 1 / (sqrt(e1x * e1x + e1z * e1z) || 1);
      e1x *= el;
      e1z *= el;
      const e2x = g[1] * e1z - g[2] * e1y, e2y = g[2] * e1x - g[0] * e1z, e2z = g[0] * e1y - g[1] * e1x;
      const th = atan2(nx * e2x + ny * e2y + nz * e2z, nx * e1x + ny * e1y + nz * e1z);
      const fib = 0.5 + 0.5 * sin(th * 26 + 2.6 * sin(th * 7));
      let ti = 0.42 + 0.3 * t * (0.6 + 0.4 * fib) - 0.36 * sstep(0.8, 1, t);
      ti *= 0.72 + 0.28 * lk;
      ramp(R_COBALT, ti);
      r = CR;
      gg = CG;
      b = CB;
      const coll = sstep(0.33, 0.4, t) * (1 - sstep(0.48, 0.55, t));
      if (coll > 0) {
        ramp(R_CORAL, 0.5 + 0.12 * fib);
        r = mix(r, CR, coll * 0.9);
        gg = mix(gg, CG, coll * 0.9);
        b = mix(b, CB, coll * 0.9);
      }
      alb = [R_COBALT[3], R_COBALT[4], R_COBALT[5]];
      if (c > cosP - 0.012) {
        const ring = 1 - sstep(0.004, 0.012, abs(c - cosP));
        const pup = sstep(cosP - 0.002, cosP + 0.004, c);
        r = mix(r, C_OBSIDIAN[0], pup);
        gg = mix(gg, C_OBSIDIAN[1], pup);
        b = mix(b, C_OBSIDIAN[2], pup);
        r = mix(r, C_GOLD[0], ring * 0.9);
        gg = mix(gg, C_GOLD[1], ring * 0.9);
        b = mix(b, C_GOLD[2], ring * 0.9);
        if (pup > 0.5) alb = C_OBSIDIAN;
      }
    } else {
      ramp(R_CREAM, 0.5 + 0.4 * lk + 0.1 * nz);
      r = CR;
      gg = CG;
      b = CB;
      const lim = (1 - nz) ** 2 * 0.5;
      ramp(R_COBALT, 0.3);
      r = mix(r, CR, lim);
      gg = mix(gg, CG, lim);
      b = mix(b, CB, lim);
      alb = C_CREAM;
    }
    // Bezel occlusion ring + crisp corneal catchlights.
    const occ = 1 - 0.45 * sstep(0.8, 1, q);
    r *= occ;
    gg *= occ;
    b *= occ;
    const spk = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 160);
    const spf = pow(max(0, nx * H_FILL[0] + ny * H_FILL[1] + nz * H_FILL[2]), 260);
    const cat = sstep(0.35, 0.6, spk) + 0.7 * sstep(0.35, 0.6, spf) + spk * 0.3;
    r = mix(r, 1, cl01(cat));
    gg = mix(gg, 1, cl01(cat));
    b = mix(b, 0.98, cl01(cat));
    surf(alb[0], alb[1], alb[2], nx, ny, nz, r, gg, b, occ);
    paint(CR, CG, CB, cl01(0.5 - (rho - R) / aa));
    // Thin dark groove between bezel and eyeball.
    if (PEEL === PEEL_PRINT) ink(cl01(1 - abs(rho - R) / (aa * 1.4)) * 0.8);
  }
  ink(cl01((half - abs(rho - Rb)) / aa + 0.5));
}

function paintPlanet(X: number, Y: number, P: (typeof PLANETS)[number], aa: number, half: number, spin: number): void {
  const ext = P.r * 2.05 + half + aa;
  const dx = X - P.x, dy = -(Y - P.y);
  if (abs(dx) > ext || abs(dy) > ext) return;
  const ce = cos(P.elev), se = sin(P.elev), ct = cos(P.tilt), st = sin(P.tilt);
  const rnx = -st * ce, rny = ct * ce, rnz = se; // ring-plane normal
  const q = (dx * dx + dy * dy) / (P.r * P.r);
  const sphW = q < 1 ? sqrt(1 - q) * P.r : -1e9;
  const wR = -(rnx * dx + rny * dy) / rnz;
  const rr = sqrt(dx * dx + dy * dy + wR * wR) / P.r;
  const r1 = 1.38, r2 = 1.98;
  const ringIn = rr > r1 && rr < r2;
  const drawRing = (front: boolean): void => {
    if (!ringIn) return;
    if (front ? wR < sphW : wR >= sphW && q < 1) return;
    const band = floor((rr - r1) / ((r2 - r1) / 5));
    const gap = abs(((rr - r1) / ((r2 - r1) / 5)) % 1 - 0.5);
    const lam = max(0, rnx * L_KEY[0] + rny * L_KEY[1] + rnz * L_KEY[2]);
    ramp(P.ringR, 0.45 + 0.3 * lam + (band & 1 ? 0.14 : 0) - (gap > 0.44 ? 0.22 : 0));
    const lr = CR, lg = CG, lb = CB;
    surf(P.ringR[6], P.ringR[7], P.ringR[8], rnx, rny, rnz, lr, lg, lb, 1);
    const ea = (P.r * 0.3) / rnz;
    const cov = cl01(min(rr - r1, r2 - rr) * ea / aa + 0.5);
    paint(CR, CG, CB, cov);
    ink(cl01((half - min(abs(rr - r1), abs(rr - r2)) * ea) / aa + 0.5) * 0.9);
  };
  drawRing(false);
  const dd = sqrt(dx * dx + dy * dy);
  if (dd < P.r + half + aa) {
    if (q < 1) {
      const nx = dx / P.r, ny = dy / P.r, nz = sqrt(1 - q);
      const lat = nx * rnx + ny * rny + nz * rnz;
      const bf = (lat + 1) * P.bands + spin;
      const bi = floor(bf);
      const edge = abs(bf - bi - 0.5);
      const lam = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
      const fil = max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
      const R = bi & 1 ? P.a : P.b;
      ramp(R, 0.1 + 0.72 * lam + 0.14 * fil);
      let r = CR, g = CG, b = CB;
      if (edge > 0.47) {
        r *= 0.7;
        g *= 0.7;
        b *= 0.7;
      }
      const rim = (1 - nz) ** 3 * (1 - lam) * 0.6;
      ramp(R_COBALT, 0.75);
      r = mix(r, CR, rim);
      g = mix(g, CG, rim);
      b = mix(b, CB, rim);
      const sp = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 60) * 0.35;
      surf(R[6], R[7], R[8], nx, ny, nz, r + sp, g + sp, b + sp, 1);
      paint(CR, CG, CB, cl01(0.5 - (dd - P.r) / aa));
    }
    ink(cl01((half - abs(dd - P.r)) / aa + 0.5));
  }
  drawRing(true);
}

function paintMoon(X: number, Y: number, aa: number): void {
  const dx = X - MOON.x, dy = -(Y - MOON.y);
  const dd = sqrt(dx * dx + dy * dy);
  if (dd > MOON.r * 2.1 + aa) return;
  // Subtle warm lunar aura strictly around the sunlit crescent limb
  if (PEEL === PEEL_PRINT) {
    const gx = dx + MOON.r * 0.48, gy = dy - MOON.r * 0.16;
    const gl = exp(-(gx * gx + gy * gy) / (MOON.r * MOON.r * 1.4)) * 0.18;
    paint(C_GOLD[0], C_GOLD[1], C_GOLD[2], gl);
  }
  if (dd > MOON.r + aa * 2) return;
  const q = cl01(dd / MOON.r);
  const nx = dx / MOON.r, ny = dy / MOON.r, nz = sqrt(max(0, 1 - q * q));
  const lm = nx * L_MOON[0] + ny * L_MOON[1] + nz * L_MOON[2];
  const lit = sstep(-0.04, 0.06, lm);
  // Shallow sculpted craters on the sunlit crescent
  let crater = 0;
  for (const [cx, cy, cr] of [[-0.58, 0.28, 0.19], [-0.66, -0.3, 0.14], [-0.34, 0.64, 0.11]] as const) {
    const ex = nx - cx, ey = ny - cy;
    crater = max(crater, 1 - sstep(cr * 0.68, cr, sqrt(ex * ex + ey * ey)));
  }
  ramp(R_GOLD, 0.72 + 0.28 * lm - crater * 0.13);
  const lr = mix(CR, C_CREAM[0], 0.32), lg = mix(CG, C_CREAM[1], 0.32), lb = mix(CB, C_CREAM[2], 0.25);
  // Deep velvety obsidian earthshine on the unlit limb so the silhouette reads cleanly as a crescent moon
  const esRim = (1 - nz) ** 2.4 * 0.08;
  const dr = 0.032 + esRim * 0.25, dg = 0.038 + esRim * 0.42, db = 0.068 + esRim * 1.1;
  const r = mix(dr, lr, lit), g = mix(dg, lg, lit), b = mix(db, lb, lit);
  const albR = mix(0.06, C_GOLD[0], lit), albG = mix(0.07, C_GOLD[1], lit), albB = mix(0.14, C_GOLD[2], lit);
  surf(albR, albG, albB, nx, ny, nz, r, g, b, 1);
  paint(CR, CG, CB, cl01(0.5 - (dd - MOON.r) / aa));
}

function paintSparkle(X: number, Y: number, cx: number, cy: number, r: number, rot: number, R: Float64Array, aa: number, bright: number): void {
  const dx = X - cx, dy = Y - cy;
  if (abs(dx) > r * 2.4 + 2 || abs(dy) > r * 2.4 + 2) return;
  const ca = cos(rot * PI), sa = sin(rot * PI);
  const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
  const A = r, Bt = r * 0.23;
  const au = abs(u), av = abs(v);
  const h1 = 1 - au / A - av / Bt, h2 = 1 - au / Bt - av / A;
  const h = max(h1, h2);
  const nrm = (A * Bt) / sqrt(A * A + Bt * Bt);
  const sd = -h * nrm;
  // glow halo
  if (PEEL === PEEL_PRINT) {
    const gd = sqrt(dx * dx + dy * dy);
    const gl = exp(-(gd * gd) / (r * r * 0.9)) * 0.28 * bright;
    ramp(R, 0.7);
    paint(CR, CG, CB, gl);
  }
  if (sd > aa) return;
  // faceted gem normal from the active rhombus
  const su = u < 0 ? -1 : 1, sv = v < 0 ? -1 : 1;
  const H = Bt * 0.9;
  let gu: number, gv: number;
  if (h1 >= h2) {
    gu = (-su / A) * H;
    gv = (-sv / Bt) * H;
  } else {
    gu = (-su / Bt) * H;
    gv = (-sv / A) * H;
  }
  // back to screen (y down -> camera v up)
  const sx = gu * ca - gv * sa, sy = gu * sa + gv * ca;
  let nx = -sx, ny = sy, nz = 1;
  const nl = 1 / sqrt(nx * nx + ny * ny + nz * nz);
  nx *= nl;
  ny *= nl;
  nz *= nl;
  const lam = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
  ramp(R, 0.42 + 0.55 * lam * bright + 0.05);
  const lr = CR, lg = CG, lb = CB;
  surf(R[6], R[7], R[8], nx, ny, nz, lr, lg, lb, 1);
  paint(CR, CG, CB, cl01(0.5 - sd / aa));
}

/** Three-depth procedural starfield (restrained editorial density, quiet around typography). */
function paintStars(X: number, Y: number, aa: number, minR: number, twinkle: number, atten = 1): void {
  if (atten <= 0.01) return;
  for (let layer = 0; layer < 3; layer++) {
    const cell = layer === 0 ? 18 : layer === 1 ? 30 : 54;
    const prob = layer === 0 ? 0.34 : layer === 1 ? 0.32 : 0.3;
    const ix = floor(X / cell), iy = floor(Y / cell);
    const h = hash2(ix, iy, 31 + layer * 17);
    if (h > prob) continue;
    const h2 = hash2(ix, iy, 77 + layer * 5), h3 = hash2(ix, iy, 131 + layer);
    const sx = (ix + 0.25 + 0.5 * h2) * cell, sy = (iy + 0.25 + 0.5 * h3) * cell;
    const dx = X - sx, dy = Y - sy;
    const rr = max(minR, (layer === 0 ? 0.3 : layer === 1 ? 0.48 : 0.76) * (0.7 + 0.55 * (h / prob)));
    const d2 = dx * dx + dy * dy;
    if (d2 > rr * rr * 26) continue;
    const bright = (layer === 0 ? 0.28 : layer === 1 ? 0.54 : 0.88) * (0.78 + 0.22 * twinkle) * atten;
    const pick = hash2(ix, iy, 211 + layer);
    const R = pick < 0.54 ? R_CREAM : pick < 0.72 ? R_COBALT : pick < 0.86 ? R_GOLD : pick < 0.94 ? R_EMERALD : R_CORAL;
    ramp(R, 0.9);
    const d = sqrt(d2);
    const core = cl01((rr - d) / aa + 0.5);
    const glow = exp(-d2 / (rr * rr * 3.8)) * 0.32;
    let a = (core + glow * (1 - core)) * bright;
    if (layer === 2 && h < 0.07) {
      // diffraction cross on the brightest near stars
      const sp = (exp(-abs(dx) / 0.4) * exp(-abs(dy) / (rr * 3.8)) + exp(-abs(dy) / 0.4) * exp(-abs(dx) / (rr * 3.8))) * 0.5;
      a = max(a, sp * bright);
    }
    paint(CR, CG, CB, cl01(a));
  }
}

// ============================================================================
// 7. RENDER
// ============================================================================
function render(width = 640, height = 480, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(16, floor(width));
  const H = max(16, floor(height));
  const peel = opts.passPeel ?? 'print';
  PEEL = peel === 'base_tone' ? PEEL_BASE : peel === 'normals_shadow' ? PEEL_NORMALS : peel === 'geometry' ? PEEL_GEOMETRY : PEEL_PRINT;
  const showHud = opts.hud !== false && PEEL === PEEL_PRINT;
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const body = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const stretch = 1 + 0.12 * subBass + 0.06 * transient;
  const spin = body * 0.9;
  const sparkBoost = 1 + 0.35 * transient;
  const haloLift = 0.06 * subBass;

  const s = view.s; // reference units per output px
  const aa = s / SS;
  const half = (STROKE_PX * s) / 2;
  const GW = W * SS, GH = H * SS;
  const acc = new Float32Array(W * H * 3);

  const flameCX = CH_FX, flameCY = CH_FY - FL_BASE_V * CH_S;
  const glowCX = flameCX, glowCY = flameCY - 1.1 * CH_S;
  const chX0 = CH_FX - CH_RTOP * CH_S - 6, chX1 = CH_FX + CH_RTOP * CH_S + 6;
  const flX0 = flameCX - 1.5 * CH_S, flX1 = flameCX + 1.5 * CH_S, flY0 = flameCY - 2.65 * stretch * CH_S, flY1 = flameCY + 0.55 * CH_S;
  const chRimX = CH_FX, chRimY = CH_FY - CH_TOP * CH_CT * CH_S;
  const chRimA = CH_RTOP * CH_S, chRimB = CH_RTOP * CH_ST * CH_S;

  for (let gy = 0; gy < GH; gy++) {
    const Y = view.oy + ((gy + 0.5) / SS) * s;
    const py = floor(gy / SS);
    for (let gx = 0; gx < GW; gx++) {
      const X = view.ox + ((gx + 0.5) / SS) * s;

      // ---- background: obsidian ground, halo, flame glow, stars
      if (PEEL === PEEL_NORMALS) {
        AR = 0.5; AG = 0.5; AB = 1;
      } else if (PEEL === PEEL_GEOMETRY) {
        AR = 0.11; AG = 0.11; AB = 0.115;
      } else {
        AR = C_OBSIDIAN[0]; AG = C_OBSIDIAN[1]; AB = C_OBSIDIAN[2];
      }
      const hx = X - HALO_X, hy = Y - HALO_Y;
      const hd = sqrt(hx * hx + hy * hy);
      if (PEEL === PEEL_PRINT || PEEL === PEEL_BASE) {
        if (PEEL === PEEL_PRINT) {
          // faint deep-cobalt nebula wash around the halo
          const neb = exp(-((hd - HALO_R * 0.9) ** 2) / (HALO_R * HALO_R * 0.5)) * 0.05;
          AR += (0.055 - AR) * neb;
          AG += (0.09 - AG) * neb;
          AB += (0.28 - AB) * neb;
          const titleQuiet = showHud ? 1 - sstep(292, 304, Y) * (1 - sstep(96, 128, abs(X - 240))) : 1;
          paintStars(X, Y, aa, 0.4 * s, 1 - 0.5 * transient, titleQuiet);
        }
        if (hd < HALO_R + aa) {
          const tr = hd / HALO_R;
          const hr = PEEL === PEEL_BASE ? 0.08 : mix(0.085, 0.06, tr * tr) + haloLift * 0.3;
          const hg = PEEL === PEEL_BASE ? 0.1 : mix(0.125, 0.075, tr * tr) + haloLift * 0.4;
          const hb = PEEL === PEEL_BASE ? 0.23 : mix(0.33, 0.2, tr * tr) + haloLift;
          paint(hr, hg, hb, cl01(0.5 - (hd - HALO_R) / aa));
          if (PEEL === PEEL_PRINT) {
            // engraved celestial orbit hairlines inside and framing the halo medallion
            for (const [rf, al] of [[0.996, 0.52], [0.93, 0.3], [0.66, 0.16]] as const) {
              const d = abs(hd - HALO_R * rf);
              paint(C_GOLD[0], C_GOLD[1], C_GOLD[2], cl01((0.55 * s - d) / aa + 0.5) * al);
            }
            paintStars(X + 1000, Y + 1000, aa, 0.34 * s, 0.6, 0.45);
          }
        }
        if (PEEL === PEEL_PRINT) {
          // twelve-dot celestial orbit ring just outside the halo (yielding cleanly to the title band)
          const od = HALO_R + 6.5;
          if (abs(hd - od) < 4) {
            const dotQuiet = showHud ? 1 - sstep(292, 304, Y) * (1 - sstep(76, 108, abs(X - 240))) : 1;
            const ang = atan2(hy, hx);
            const k = Math.round(((ang - 0.26) / (2 * PI)) * 12);
            const a = 0.26 + (k / 12) * 2 * PI;
            const dx = X - (HALO_X + cos(a) * od), dy = Y - (HALO_Y + sin(a) * od);
            const big = ((k % 3) + 3) % 3 === 0;
            const rr = (big ? 1.9 : 1.15) * max(1, s * 0.8);
            const c = big ? C_GOLD : C_CREAM;
            paint(c[0], c[1], c[2], cl01((rr - sqrt(dx * dx + dy * dy)) / aa + 0.5) * dotQuiet);
          }
          // warm marquee-gold glow from the flame
          const gdx = X - glowCX, gdy = Y - glowCY;
          const gl = exp(-(gdx * gdx + gdy * gdy) / (44 * 44)) * (0.2 + 0.08 * subBass);
          AR += (C_GOLD[0] - AR) * gl * 0.55;
          AG += (C_GOLD[1] - AG) * gl * 0.45;
          AB += (C_GOLD[2] - AB) * gl * 0.25;
        }
      }

      // ---- celestial bodies
      for (const P of PLANETS) paintPlanet(X, Y, P, aa, half, spin);
      paintMoon(X, Y, aa);
      for (const [sx, sy, sr, sR, rot] of SPARKS) paintSparkle(X, Y, sx, sy, max(sr, 1.6 * s), rot, sR, aa, sparkBoost);

      // ---- stepped plinth, impossible tribar, and sculpted 3D emerald vine
      if (X >= PL_BB[0] && X <= PL_BB[2] && Y >= PL_BB[1] && Y <= PL_BB[3]) paintFaces(PL_FACES, X, Y, aa, half);
      if (X >= BAR_BB[0] && X <= BAR_BB[2] && Y >= BAR_BB[1] && Y <= BAR_BB[3]) paintFaces(BAR_FACES, X, Y, aa, half);
      paintVine(X, Y, aa, half);

      // ---- central watcher eye
      paintEye(X, Y, EYES[0], aa, half);

      // ---- turned chalice + sculpted flame (physically ordered: back bowl/rim -> flame -> front bowl/rim)
      let frontBowlCov = 0;
      let flameVisCov = 0;
      const inChalice = X > chX0 && X < chX1 && Y > CH_Y0 - 2 && Y < CH_Y1 + 2;
      let chSdVal = 1e9;
      if (inChalice) {
        chSdVal = chaliceSd(X, Y, half + aa);
        if (chSdVal < aa) {
          const cov = cl01(0.5 - chSdVal / aa);
          marchChalice(X, Y);
          let kind = CHH.kind, nx = CHH.nx, ny = CHH.ny, nz = CHH.nz;
          if (kind === 0) {
            kind = 1;
            const sx = X < CH_FX ? -1 : 1;
            nx = sx * 0.94;
            ny = 0;
            nz = 0.34;
          }
          let r: number, g: number, b: number, alb: V3 = C_GOLD;
          if (kind === 3) {
            const t = CHH.rho / CH_RTOP;
            ramp(R_GOLD, 0.1 + 0.28 * (1 - t));
            r = CR; g = CG; b = CB;
            ramp(R_CORAL, 0.5);
            const gw = (1 - t) * 0.48;
            r = mix(r, CR, gw); g = mix(g, CG, gw); b = mix(b, CB, gw);
            alb = [R_GOLD[3], R_GOLD[4], R_GOLD[5]];
          } else {
            const y = kind === 1 ? CHH.y : CH_TOP;
            const enamel = kind === 1 && y > 1.64 && y < 1.82;
            if (enamel) {
              const lam = max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
              ramp(R_CORAL, 0.22 + 0.55 * lam + 0.1 * max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]));
              const sp = pow(max(0, nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]), 70) * 0.7;
              r = CR + sp; g = CG + sp; b = CB + sp * 0.9;
              alb = [R_CORAL[6], R_CORAL[7], R_CORAL[8]];
            } else {
              let ev = goldEnv(nx, ny, nz, y);
              // flame warmth on the upper bowl
              if (y > 1.5) ev += 0.08 * (y - 1.5);
              ramp(R_GOLD, ev);
              r = CR; g = CG; b = CB;
              const graze = (1 - abs(nz)) ** 2 * 0.22;
              ramp(R_COBALT, 0.4);
              r = mix(r, CR, graze); g = mix(g, CG, graze); b = mix(b, CB, graze);
            }
          }
          surf(alb[0], alb[1], alb[2], nx, ny, nz, r, g, b, kind === 3 ? 0.5 : 1);
          paint(CR, CG, CB, cov);
          // Only the front half of the cup & front lip (Y >= chRimY) occlude the flame!
          if ((kind === 1 || kind === 2) && Y >= chRimY) frontBowlCov = cov;
          // cobalt cabochon set in the front of the knop
          const jx = X - CH_FX, jy = -(Y - (CH_FY - (0.77 * CH_CT - 0.31 * CH_ST) * CH_S));
          const jr = 0.11 * CH_S, jd = sqrt(jx * jx + jy * jy);
          if (jd < jr * 1.35 + aa) {
            const rq = cl01(jd / (jr * 1.35));
            const gnx = jx / (jr * 1.35), gny = jy / (jr * 1.35), gnz = sqrt(max(0, 1 - rq * rq));
            ramp(R_GOLD, goldEnv(gnx, gny, gnz, 0));
            const gr = CR, gg2 = CG, gb2 = CB;
            surf(C_GOLD[0], C_GOLD[1], C_GOLD[2], gnx, gny, gnz, gr, gg2, gb2, 1);
            paint(CR, CG, CB, cl01(0.5 - (jd - jr * 1.35) / aa));
            if (jd < jr + aa) {
              const q2 = cl01(jd / jr), cnx = jx / jr, cny = jy / jr, cnz = sqrt(max(0, 1 - q2 * q2));
              const lam = max(0, cnx * L_KEY[0] + cny * L_KEY[1] + cnz * L_KEY[2]);
              ramp(R_COBALT, 0.22 + 0.55 * lam);
              const sp = sstep(0.4, 0.6, pow(max(0, cnx * H_KEY[0] + cny * H_KEY[1] + cnz * H_KEY[2]), 60));
              const cr2 = mix(CR, 1, sp), cg2 = mix(CG, 1, sp), cb2 = mix(CB, 1, sp);
              surf(R_COBALT[6], R_COBALT[7], R_COBALT[8], cnx, cny, cnz, cr2, cg2, cb2, 1);
              paint(CR, CG, CB, cl01(0.5 - (jd - jr) / aa));
            }
          }
        }
        // Back rim silhouette keyline drawn BEFORE the flame so the rising fire naturally overlaps it
        if (PEEL === PEEL_PRINT && Y < chRimY) {
          ink(cl01((half - abs(chSdVal)) / aa + 0.5));
        }
      }
      // Sculpted 3D curling flame rising out of the chalice bowl (occludes back rim, clipped by front lip)
      if (X > flX0 && X < flX1 && Y > flY0 && Y < flY1) {
        const fu = (X - flameCX) / CH_S, fv = -(Y - flameCY) / CH_S;
        const hU = half / CH_S, aU = aa / CH_S;
        const d0 = flameLayer(fu, fv, 0, stretch);
        if (d0 < hU + aU) {
          const vis = 1 - frontBowlCov;
          flameVisCov = cl01(0.5 - d0 / aU) * vis;
          let top = -1;
          const dk = [d0, 1, 1, 1];
          for (let k = 0; k < 4; k++) {
            if (k > 0) dk[k] = flameLayer(fu, fv, k, stretch);
            if (dk[k] < aU) top = k; else break;
          }
          for (let k = 0; k <= top; k++) {
            const cov = cl01(0.5 - dk[k] / aU) * vis;
            if (cov <= 0) continue;
            const e = 0.012;
            const gxv = flameLayer(fu + e, fv, k, stretch) - flameLayer(fu - e, fv, k, stretch);
            const gyv = flameLayer(fu, fv + e, k, stretch) - flameLayer(fu, fv - e, k, stretch);
            const gl = sqrt(gxv * gxv + gyv * gyv) || 1;
            const Rk = 0.3 * FL_SCALES[k];
            const xin = cl01(-dk[k] / Rk);
            const hgt = sqrt(max(0, 1 - (1 - xin) * (1 - xin)));
            const slope = min(2.4, (1 - xin) / max(0.06, hgt));
            let nx = (gxv / gl) * slope, ny = (gyv / gl) * slope, nz = 1;
            const nl = 1 / sqrt(nx * nx + ny * ny + nz * nz);
            nx *= nl; ny *= nl; nz *= nl;
            const lam = nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2];
            ramp(FL_RAMPS[k], FL_T[k] + 0.2 * lam + 0.1 * hgt + 0.12 * sstep(0.5, 0.66, lam * hgt));
            const R = FL_RAMPS[k];
            const lr = CR, lg = CG, lb = CB;
            surf(R[6], R[7], R[8], nx, ny, nz, lr, lg, lb, 1);
            if (PEEL === PEEL_GEOMETRY) { CR = mix(CR, 1, 0.3); CG = mix(CG, 0.98, 0.3); CB = mix(CB, 0.94, 0.3); }
            paint(CR, CG, CB, cov);
          }
          // Clean dark-crimson vector accent solely between the outer coral tongue and gold inner tongue
          if (PEEL === PEEL_PRINT && top >= 0) {
            const d1 = top >= 1 ? dk[1] : flameLayer(fu, fv, 1, stretch);
            const sepCov = cl01((0.55 * s / CH_S - abs(d1)) / aU + 0.5) * 0.55 * vis;
            paint(R_CORAL[0], R_CORAL[1], R_CORAL[2], sepCov);
          }
          ink(cl01((hU - abs(d0)) / aU + 0.5) * vis);
        }
      }
      if (inChalice && PEEL === PEEL_PRINT) {
        // Front rim ellipse (strictly lower half uy >= 0) + front outer chalice silhouette keyline
        const ux = X - chRimX, uy = Y - chRimY;
        if (uy > -0.5 && abs(ux) < chRimA + 3) {
          const fq = (ux * ux) / (chRimA * chRimA) + (uy * uy) / (chRimB * chRimB) - 1;
          const gq = 2 * sqrt((ux * ux) / (chRimA * chRimA * chRimA * chRimA) + (uy * uy) / (chRimB * chRimB * chRimB * chRimB)) || 1;
          ink(cl01((half - abs(fq / gq)) / aa + 0.5) * cl01((uy + 0.5) / 1.5));
        }
        if (Y >= chRimY) {
          ink(cl01((half - abs(chSdVal)) / aa + 0.5));
        } else if (flameVisCov < 0.99) {
          ink(cl01((half - abs(chSdVal)) / aa + 0.5) * (1 - flameVisCov));
        }
      }

      // ---- satellite watcher eyes
      paintEye(X, Y, EYES[1], aa, half);
      paintEye(X, Y, EYES[2], aa, half);

      const o = (py * W + floor(gx / SS)) * 3;
      acc[o] += AR;
      acc[o + 1] += AG;
      acc[o + 2] += AB;
    }
  }

  // ---- 2x2 box downsample
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0, j = 0; i < W * H; i++, j += 3) {
    const o = i * 4;
    rgba[o] = Math.round(cl01(acc[j] / (SS * SS)) * 255);
    rgba[o + 1] = Math.round(cl01(acc[j + 1] / (SS * SS)) * 255);
    rgba[o + 2] = Math.round(cl01(acc[j + 2] / (SS * SS)) * 255);
    rgba[o + 3] = 255;
  }

  // ---- double celestial frame + grotesk titling (print pass, `hud !== false`)
  if (showHud) drawHud(rgba, W, H, view);
  return rgba;
}

function drawHud(rgba: Uint8Array, W: number, H: number, view: { s: number; ox: number; oy: number }): void {
  const u = min(W, H) / 360;
  const in1 = 6 * u, in2 = 11.5 * u;
  const blend = (x: number, y: number, c: V3, a: number): void => {
    if (a <= 0 || x < 0 || y < 0 || x >= W || y >= H) return;
    const o = (y * W + x) * 4;
    rgba[o] = Math.round(rgba[o] + (c[0] * 255 - rgba[o]) * a);
    rgba[o + 1] = Math.round(rgba[o + 1] + (c[1] * 255 - rgba[o + 1]) * a);
    rgba[o + 2] = Math.round(rgba[o + 2] + (c[2] * 255 - rgba[o + 2]) * a);
  };
  const hw = W / 2, hh = H / 2;
  const outerW = max(1.2, 1.5 * u), innerW = STROKE_PX;
  const band = Math.ceil(in2 + innerW + 2);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x > band && x < W - band - 1 && y > band && y < H - band - 1) continue;
      // supersampled frame rules
      let c1 = 0, c2 = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const fx = x + (sx + 0.5) / 3, fy = y + (sy + 0.5) / 3;
          const d = max(abs(fx - hw) - hw, abs(fy - hh) - hh);
          if (abs(d + in1) < outerW / 2) c1++;
          if (abs(d + in2) < innerW / 2) c2++;
        }
      }
      blend(x, y, C_CREAM, (c1 / 9) * 0.85);
      blend(x, y, C_GOLD, c2 / 9);
    }
  }
  // Corner sparkles and edge-centre studs on the inner rule, each with an obsidian keyline gap.
  const stud = (cx: number, cy: number, r: number, thin: number): void => {
    const x0 = floor(cx - r - 3), x1 = Math.ceil(cx + r + 3), y0 = floor(cy - r - 3), y1 = Math.ceil(cy + r + 3);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        let cg = 0, ci = 0;
        for (let sy = 0; sy < 3; sy++) {
          for (let sx = 0; sx < 3; sx++) {
            const du = abs(x + (sx + 0.5) / 3 - cx), dv = abs(y + (sy + 0.5) / 3 - cy);
            const a = r, b = r * thin;
            const nrm = (a * b) / sqrt(a * a + b * b);
            const sd = min(du / a + dv / b - 1, du / b + dv / a - 1) * nrm;
            if (sd < 0) cg++;
            if (sd < STROKE_PX) ci++;
          }
        }
        blend(x, y, C_INK, ci / 9);
        blend(x, y, C_GOLD, cg / 9);
      }
    }
  };
  for (const [sx, sy] of [[in2, in2], [W - in2, in2], [in2, H - in2], [W - in2, H - in2]]) stud(sx, sy, 9 * u, 0.24);
  for (const [sx, sy] of [[hw, in2], [hw, H - in2], [in2, hh], [W - in2, hh]]) stud(sx, sy, 4.2 * u, 0.55);

  // Titling centred under the plinth in reference space.
  const s = view.s;
  const toX = (rx: number): number => (rx - view.ox) / s;
  const toY = (ry: number): number => (ry - view.oy) / s;
  const title = (txt: string, ry: number, capRef: number, minPx: number, c: V3, weight: number): void => {
    const cap = max(minPx, capRef / s);
    const o = { capHeightPx: cap, weight, trackingFrac: 0.16 };
    const m = measureGroteskText(txt, o);
    drawGroteskTextRgba(rgba, W, H, Math.round(toX(240) - m.widthPx / 2), Math.round(toY(ry)), txt, [Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255)], o);
  };
  title('TOTEM', 307, 15.2, 12, C_CREAM, 0.24);
  title('F31 // VECTOR-TOTEM', 328, 6.8, 10, C_GOLD, 0.2);
}

// ============================================================================
// 8. PUBLIC SHOWCASE & DETERMINISTIC PNG EXPORT
// ============================================================================
export const SHOWCASE: Showcase = {
  code: 'F31',
  id: ID,
  title: 'Crisp-Stroke Vector-Surrealism & Escher Maze',
  subject:
    'Pitch-black occult celestial poster: a sculpted 3D Penrose impossible brick-loop totem (beveled running-bond masonry in emerald, gold and coral with cream rusticated quoins, glowing recessed arched portals, and a climbing 3D emerald botanical vine with cupped leaves) on a stepped iso plinth with a staircase to a lit doorway, cobalt watcher eyes with glossy fibred irises in gold bezels, a turned golden chalice crowned by a layered curling sculptural flame, ringed planets, a sculpted crescent moon, faceted 4-point sparkles and a celestial halo orbit, in precision 2.5px obsidian keylines with TOTEM grotesk titling inside a double celestial frame',
  render,
};

/** Deterministic PNG bytes of the F31 plate (equal inputs always produce byte-identical output). */
export function renderF31Png(width = 640, height = 800, opts?: ShowcaseRenderOptions): Uint8Array {
  const w = max(16, floor(width));
  const h = max(16, floor(height));
  return encodePng(w, h, render(w, h, opts));
}
