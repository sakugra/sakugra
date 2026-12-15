// F32 // SPARK-CONTOUR: "Spark-Traced Mythic Contour & Radial Shimmer" (v14 Visual Art Overhaul).
// Preserves the unmistakable F32 identity, framing, canon subject (a sculpted classical atelier
// portrait bust caught mid-reveal with glowing cyan and gold comet sparks racing along wavy
// curtain-hair locks, cheekbone ridges, clavicles, and plinth bevels, radial chiaroscuro bloom
// emerging from the face focus, and an engraved astronomical degree ring behind the bust), and
// canonical palette (deep midnight obsidian ground #060911, chiaroscuro indigo/slate/silver-marble
// progression #1A1C24 / #4A4E5C / #9A9CAA / #DCDDE4 / #FBFBF8, radiant cyan etch #3CECD8, warm
// spark gold #FFE296, and gilded accent #F2BD3F), rebuilt through the v14 deterministic 3D SDF
// and physical-optics pipeline:
//   - Unified Raymarched 3D SDF Classical Atelier Portrait Bust:
//       * Noble sculpted portrait anatomy (clean cranium, recessed orbital sockets, overhanging
//         beveled eyelids, crisp iris engraving, straight classical nasal bridge, Cupid's-bow lips,
//         sleek cheekbones, tapered jawline) crowned by deeply-carved sweeping wavy curtain-hair
//         locks parting at the crown and cascading smoothly around the temples and nape.
//       * Seamless anatomical head-to-neck-to-shoulders union (`smin`) with visible
//         sternocleidomastoid tendons, sternal notch, arched clavicles, compact classical bust
//         truncation, lathe-turned marble socle (scotia, astragal, torus), and chamfered stepped
//         museum plinth extending gracefully into 9:16 tall frames.
//   - Unified Head-to-Neck Chiaroscuro Mid-Reveal & Soft Raymarched Shadows:
//       * Dramatic upper-left raking chiaroscuro carves sculpted relief with real 3D soft cast
//         shadows and 4-tap SDF ambient occlusion.
//       * The organic FBM-feathered radial reveal sweeps smoothly across the face, chin, neck
//         tendons, and upper clavicles so head and neck read as one noble carved marble form,
//         before transitioning into deep obsidian-slate stone across the lower shoulders, turned
//         socle, and plinth.
//   - High-Precision Chaikin-Smoothed Contour Spark Ribbons & Optical Comet Tails:
//       * Reference-space silhouette and Canny-thinned sculptural ridge extraction over the wavy
//         curtain-hair locks, cheekbone/jaw contours, and clavicles paired with Z-tested 3D
//         architectural bevel arcs on the socle and plinth (zero zig-zags, zero joint beading).
//       * Analytic anti-aliased cyan etched ribbons, tapering blackbody-to-cyan comet tails
//         (#FFFDF6 -> #FFE296 -> #F2BD3F -> #3CECD8), refined 4-point optical diffraction glints,
//         tangential micro-embers, and strictly thresholded spark-only dual-radius halation.
//   - Multi-Tier Engraved Astronomical Degree Ring (Astrolabe Limb Behind Bust):
//       * Sub-pixel anti-aliased concentric bezel and limb tracks, 1/5/15/30-degree divisions,
//         quadrant Nonius/Vernier fine scales, gilded cardinal diamond pointers, twin sight
//         hairlines, subtle inner stereographic ecliptic/meridian arcs, and clean aspect-only
//         extensions in 16:9 and 9:16.
// Full ShowcaseRenderOptions: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam zoom/pan,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone` = Base Tone albedo, `normals_shadow`,
// `geometry`, `print`). Byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  exp,
  pow,
  Xoshiro128,
  drawGroteskTextRgba,
  encodePng,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type V3 = readonly [number, number, number];
type C3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL F32 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * 0.5;

// Canonical F32 face reveal focus in 480x360 ref frame
const FOCUS_X_REF = 0.482 * REF_W;
const FOCUS_Y_REF = 0.308 * REF_H;

// Canonical F32 palette anchors
const C_BG: C3 = [6, 9, 17];             // #060911 midnight obsidian ground
const C_CH0: C3 = [26, 28, 36];          // #1A1C24 deep chiaroscuro indigo-obsidian
const C_CH1: C3 = [74, 78, 92];          // #4A4E5C cool slate shadow
const C_CH2: C3 = [154, 156, 170];       // #9A9CAA honed silver-marble halftone
const C_CH3: C3 = [220, 221, 228];       // #DCDDE4 luminous pale marble
const C_CH4: C3 = [251, 251, 248];       // #FBFBF8 warm alabaster specular highlight
const C_CYAN: C3 = [60, 236, 216];       // #3CECD8 radiant cyan etch
const C_SPARK: C3 = [255, 226, 150];     // #FFE296 warm spark gold
const C_GILDED: C3 = [242, 189, 63];     // #F2BD3F gilded accent
const C_STAMP: C3 = [255, 240, 190];     // warm grotesk plate stamp

const toLin = (c: C3): V3 => [
  pow(c[0] / 255, 2.2),
  pow(c[1] / 255, 2.2),
  pow(c[2] / 255, 2.2),
];

const L_BG = toLin(C_BG);
const L_CH0 = toLin(C_CH0);
const L_CH1 = toLin(C_CH1);
const L_CH2 = toLin(C_CH2);
const L_CH3 = toLin(C_CH3);
const L_CH4 = toLin(C_CH4);
const L_CYAN = toLin(C_CYAN);
const L_SPARK = toLin(C_SPARK);
const L_GILDED = toLin(C_GILDED);

const CH_STOPS: readonly (readonly [number, V3])[] = [
  [0.00, [L_BG[0] * 1.02, L_BG[1] * 1.05, L_BG[2] * 1.15]],
  [0.16, L_CH0],
  [0.40, L_CH1],
  [0.64, L_CH2],
  [0.85, L_CH3],
  [1.00, L_CH4],
];

// Material IDs
const M_BG = 0;
const M_SKIN = 1;
const M_HAIR = 2;
const M_SOCLE = 3;
const M_PLINTH = 4;

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const ceil = Math.ceil;
const round = Math.round;

const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sq = (x: number): number => x * x;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const sstep = (a: number, b: number, x: number): number => {
  if (!(b > a)) return x >= b ? 1 : 0;
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
const dot3 = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number =>
  ax * bx + ay * by + az * bz;
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
};

function hash2(ix: number, iy: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash3(ix: number, iy: number, iz: number): number {
  let h =
    Math.imul(ix | 0, 374761393) ^
    Math.imul(iy | 0, 668265263) ^
    Math.imul(iz | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise2(x: number, y: number, seed: number): number {
  const ix = floor(x), iy = floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function fbm2(x: number, y: number, seed: number): number {
  return (
    0.55 * vnoise2(x, y, seed) +
    0.30 * vnoise2(x * 2.07 + 7.3, y * 2.07 + 3.1, seed + 17) +
    0.15 * vnoise2(x * 4.19 + 13.7, y * 4.19 + 9.4, seed + 53)
  );
}

function vnoise3(x: number, y: number, z: number): number {
  const ix = floor(x), iy = floor(y), iz = floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c00 = mix(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux);
  const c10 = mix(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux);
  const c01 = mix(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux);
  const c11 = mix(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux);
  return mix(mix(c00, c10, uy), mix(c01, c11, uy), uz);
}

function fbm3(x: number, y: number, z: number): number {
  return (
    0.58 * vnoise3(x, y, z) +
    0.29 * vnoise3(x * 2.11 + 4.3, y * 2.11 + 1.9, z * 2.11 + 7.1) +
    0.13 * vnoise3(x * 4.27 + 9.8, y * 4.27 + 6.2, z * 4.27 + 2.4)
  );
}

const BAYER4 = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16 - 0.5));

// ============================================================================
// 1. PRIMITIVE 3D SDF HELPERS
// ============================================================================
function sdEllipsoid(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  rx: number, ry: number, rz: number,
): number {
  const qx = (px - cx) / rx;
  const qy = (py - cy) / ry;
  const qz = (pz - cz) / rz;
  const k0 = sqrt(qx * qx + qy * qy + qz * qz);
  if (k0 < 1e-6) return -min(rx, ry, rz);
  const k1 = sqrt((qx / rx) ** 2 + (qy / ry) ** 2 + (qz / rz) ** 2);
  return (k0 * (k0 - 1)) / k1;
}

function sdCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz || 1e-8;
  const h = cl01((pax * bax + pay * bay + paz * baz) / l2);
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * h);
}

function sdRoundBox(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  const qx = abs(px - cx) - bx;
  const qy = abs(py - cy) - by;
  const qz = abs(pz - cz) - bz;
  return sqrt(max(qx, 0) ** 2 + max(qy, 0) ** 2 + max(qz, 0) ** 2) + min(max(qx, qy, qz), 0) - r;
}

function sdQuadStrand(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  r0: number, r1: number, r2: number,
): number {
  let best = 1e6;
  let x0 = ax, y0 = ay, z0 = az, rad0 = r0;
  for (let i = 1; i <= 3; i++) {
    const t = i / 3;
    const mt = 1 - t;
    const x1 = mt * mt * ax + 2 * mt * t * bx + t * t * cx;
    const y1 = mt * mt * ay + 2 * mt * t * by + t * t * cy;
    const z1 = mt * mt * az + 2 * mt * t * bz + t * t * cz;
    const rad1 = mt * mt * r0 + 2 * mt * t * r1 + t * t * r2;
    const d = sdCapsule(px, py, pz, x0, y0, z0, x1, y1, z1, rad0, rad1);
    if (d < best) best = d;
    x0 = x1; y0 = y1; z0 = z1; rad0 = rad1;
  }
  return best;
}

// ============================================================================
// 2. WORLD LAYOUT, CAMERA & LIGHTING (WORLD: +X RIGHT, +Y UP, +Z TOWARD CAMERA)
// ============================================================================
const BUST_X = 0.0;
const BUST_HEAD_Y = 0.31;
const BUST_Z = 0.0;
const HEAD_SCALE = 1.10;

// Noble heroic 3/4 turn (~19 deg toward viewer-right) with subtle contrapposto shoulders (~8 deg)
const HEAD_YAW = -0.33; // rotates front (+Z) slightly toward viewer-right (+X) -> matches Before plate!
const HEAD_PITCH = -0.02;
const HT_C = cos(HEAD_YAW), HT_S = sin(HEAD_YAW);
const HP_C = cos(HEAD_PITCH), HP_S = sin(HEAD_PITCH);

const BODY_YAW = -0.14;
const BT_C = cos(BODY_YAW), BT_S = sin(BODY_YAW);

const PLINTH_YAW = -0.12;
const PL_C = cos(PLINTH_YAW), PL_S = sin(PLINTH_YAW);

// Perspective-clean portrait telephoto camera centered on the bust inside the astronomical degree ring
const CAM_Z = 5.4;
const CAM_Y = -0.04;
const WORLD_H_AT_Z0 = 1.38;
const WORLD_PER_REF = WORLD_H_AT_Z0 / REF_H;

// Dramatic luxury chiaroscuro 3-point lighting (raking upper-left silver-gold key + cool cyan rim)
const L_KEY = unit3(-0.68, 0.54, 0.49);
const L_RIM = unit3(0.76, 0.36, -0.54);
const L_FILL = unit3(0.46, -0.18, 0.87);
const L_VIEW: V3 = [0, 0, 1];
const H_KEY = unit3(L_KEY[0] + L_VIEW[0], L_KEY[1] + L_VIEW[1], L_KEY[2] + L_VIEW[2]);
const H_RIM = unit3(L_RIM[0] + L_VIEW[0], L_RIM[1] + L_VIEW[1], L_RIM[2] + L_VIEW[2]);

function projectWorldToRef(wx: number, wy: number, wz: number): readonly [number, number, number] {
  const dz = max(0.2, CAM_Z - wz);
  const scale = CAM_Z / dz;
  const px = CX_REF + ((wx * scale) / WORLD_PER_REF);
  const py = CY_REF - (((wy - CAM_Y) * scale) / WORLD_PER_REF);
  return [px, py, dz];
}

// ============================================================================
// 3. SWEEPING WAVY CURTAIN-HAIR LOCKS (SCULPTED CLASSICAL STRANDS)
//    Local head space: +X = viewer-right, +Y = up, +Z = face front
// ============================================================================
interface HairLock {
  readonly ax: number; readonly ay: number; readonly az: number;
  readonly bx: number; readonly by: number; readonly bz: number;
  readonly cx: number; readonly cy: number; readonly cz: number;
  readonly r0: number; readonly r1: number; readonly r2: number;
}

const CURTAIN_LOCKS: readonly HairLock[] = [
  // Center-parted sweeping curtain-hair waves framing the brow & temples (iconic F32 silhouette!)
  // Viewer-left side (-X) — raking lit curtain waves
  { ax: -0.012, ay: 0.178, az: 0.106, bx: -0.088, by: 0.168, bz: 0.095, cx: -0.150, cy: 0.052, cz: 0.036, r0: 0.028, r1: 0.034, r2: 0.025 },
  { ax: -0.028, ay: 0.156, az: 0.128, bx: -0.102, by: 0.124, bz: 0.108, cx: -0.148, cy: 0.012, cz: 0.042, r0: 0.023, r1: 0.028, r2: 0.020 },
  { ax: -0.016, ay: 0.198, az: 0.046, bx: -0.118, by: 0.180, bz: -0.008, cx: -0.164, cy: 0.042, cz: -0.072, r0: 0.034, r1: 0.038, r2: 0.029 },
  { ax: -0.018, ay: 0.200, az: -0.032, bx: -0.128, by: 0.154, bz: -0.092, cx: -0.148, cy: -0.032, cz: -0.138, r0: 0.035, r1: 0.038, r2: 0.028 },
  { ax: -0.102, ay: 0.068, az: 0.018, bx: -0.136, by: -0.008, bz: -0.022, cx: -0.106, cy: -0.098, cz: -0.062, r0: 0.024, r1: 0.025, r2: 0.017 },
  // Delicate forehead curtain comma-lock sweeping softly left
  { ax: -0.008, ay: 0.156, az: 0.135, bx: -0.046, by: 0.132, bz: 0.148, cx: -0.092, cy: 0.098, cz: 0.130, r0: 0.017, r1: 0.020, r2: 0.014 },

  // Viewer-right side (+X) — sweeping curtain waves catching glowing cyan/gold spark contours
  { ax: 0.010, ay: 0.178, az: 0.104, bx: 0.092, by: 0.168, bz: 0.090, cx: 0.154, cy: 0.048, cz: 0.028, r0: 0.029, r1: 0.035, r2: 0.026 },
  { ax: 0.030, ay: 0.154, az: 0.126, bx: 0.108, by: 0.120, bz: 0.102, cx: 0.152, cy: 0.008, cz: 0.035, r0: 0.024, r1: 0.029, r2: 0.021 },
  { ax: 0.016, ay: 0.198, az: 0.044, bx: 0.122, by: 0.178, bz: -0.014, cx: 0.168, cy: 0.038, cz: -0.078, r0: 0.035, r1: 0.039, r2: 0.030 },
  { ax: 0.018, ay: 0.200, az: -0.034, bx: 0.132, by: 0.150, bz: -0.096, cx: 0.150, cy: -0.036, cz: -0.142, r0: 0.036, r1: 0.038, r2: 0.029 },
  { ax: 0.108, ay: 0.070, az: 0.018, bx: 0.154, by: -0.014, bz: -0.026, cx: 0.124, cy: -0.108, cz: -0.064, r0: 0.027, r1: 0.029, r2: 0.020 },
  // Delicate forehead curtain comma-lock sweeping softly right
  { ax: 0.010, ay: 0.156, az: 0.134, bx: 0.050, by: 0.130, bz: 0.146, cx: 0.096, cy: 0.094, cz: 0.126, r0: 0.018, r1: 0.021, r2: 0.014 },

  // Sculpted crown volume & flowing occipital nape curls
  { ax: 0.000, ay: 0.198, az: -0.042, bx: 0.010, by: 0.168, bz: -0.152, cx: 0.012, cy: 0.032, cz: -0.188, r0: 0.038, r1: 0.042, r2: 0.035 },
  { ax: 0.062, ay: 0.072, az: -0.138, bx: 0.080, by: -0.026, bz: -0.172, cx: 0.058, cy: -0.128, cz: -0.128, r0: 0.036, r1: 0.036, r2: 0.026 },
  { ax: -0.062, ay: 0.072, az: -0.138, bx: -0.078, by: -0.026, bz: -0.172, cx: -0.056, cy: -0.128, cz: -0.128, r0: 0.036, r1: 0.035, r2: 0.025 },
];

// ============================================================================
// 4. SCULPTED 3D SDF SCENE (UNIFIED PORTRAIT BUST + TURNED SOCLE + PLINTH)
// ============================================================================
function evalHeadSDF(hx: number, hy: number, hz: number): { d: number; mat: number } {
  const rHead = sqrt(hx * hx + (hy - 0.015) ** 2 + (hz + 0.015) ** 2);
  if (rHead > 0.32) return { d: rHead - 0.25, mat: M_SKIN };

  const ax = abs(hx);

  // 1. Noble sculpted cranium, forehead, sleek cheekbones, tapered jaw & refined oval chin
  const dCranium = sdEllipsoid(hx, hy, hz, 0, 0.058, -0.022, 0.140, 0.160, 0.166);
  const dForehead = sdEllipsoid(hx, hy, hz, 0, 0.084, 0.056, 0.118, 0.084, 0.116);
  const dMidFace = sdEllipsoid(hx, hy, hz, 0, -0.018, 0.036, 0.107, 0.106, 0.122);
  const dJaw = sdCapsule(ax, hy, hz, 0.086, -0.064, 0.012, 0.012, -0.130, 0.112, 0.038, 0.028);
  const dChin = sdEllipsoid(hx, hy, hz, 0, -0.132, 0.126, 0.033, 0.025, 0.034);
  const dCheek = sdEllipsoid(ax, hy, hz, 0.060, -0.024, 0.088, 0.044, 0.036, 0.040);

  let dFace = smin(dCranium, dForehead, 0.042);
  dFace = smin(dFace, dMidFace, 0.046);
  dFace = smin(dFace, dJaw, 0.036);
  dFace = smin(dFace, dChin, 0.028);
  dFace = smin(dFace, dCheek, 0.040);

  const dTemple = sdEllipsoid(ax, hy, hz, 0.142, 0.058, 0.058, 0.028, 0.048, 0.048);
  dFace = smax(dFace, -dTemple, 0.026);

  // 2. Architectural brow ridge & classical sculpted eyes with crisp eyelids + subtle iris engraving
  const dBrow = sdQuadStrand(
    ax, hy, hz,
    0.002, 0.044, 0.168,
    0.048, 0.050, 0.158,
    0.094, 0.036, 0.116,
    0.013, 0.0135, 0.010,
  );
  dFace = smin(dFace, dBrow, 0.018);

  const dOrbit = sdEllipsoid(ax, hy, hz, 0.049, 0.014, 0.162, 0.034, 0.020, 0.022);
  dFace = smax(dFace, -dOrbit, 0.016);

  let dEye = sdEllipsoid(ax, hy, hz, 0.049, 0.014, 0.136, 0.020, 0.015, 0.018);
  const irisR = sqrt((ax - 0.048) ** 2 + (hy - 0.014) ** 2);
  if (hz > 0.142 && irisR < 0.012) {
    dEye += exp(-sq((irisR - 0.0075) / 0.0014)) * 0.0010 + sstep(0.0042, 0.0015, irisR) * 0.0011;
  }
  dFace = smin(dFace, dEye, 0.004);

  const dUpperLid = sdQuadStrand(
    ax, hy, hz,
    0.025, 0.014, 0.153,
    0.049, 0.025, 0.158,
    0.074, 0.015, 0.136,
    0.0044, 0.0056, 0.0040,
  );
  const dLowerLid = sdQuadStrand(
    ax, hy, hz,
    0.026, 0.010, 0.148,
    0.049, 0.004, 0.149,
    0.072, 0.012, 0.134,
    0.0038, 0.0042, 0.0034,
  );
  dFace = smin(dFace, dUpperLid, 0.006);
  dFace = smin(dFace, dLowerLid, 0.009);

  // 3. Straight classical nose bridge, tip, septum, alae & subtle philtrum
  const dBridge = sdCapsule(hx, hy, hz, 0, 0.045, 0.163, 0, -0.037, 0.197, 0.011, 0.0115);
  const dTip = sdEllipsoid(hx, hy, hz, 0, -0.039, 0.198, 0.0135, 0.0115, 0.014);
  const dSeptum = sdCapsule(hx, hy, hz, 0, -0.041, 0.191, 0, -0.053, 0.172, 0.0070, 0.0064);
  const dAla = sdEllipsoid(ax, hy, hz, 0.0170, -0.045, 0.173, 0.011, 0.0088, 0.0115);
  let dNose = smin(dBridge, dTip, 0.009);
  dNose = smin(dNose, dSeptum, 0.007);
  dNose = smin(dNose, dAla, 0.008);
  dFace = smin(dFace, dNose, 0.012);

  const dPhiltrum = sdCapsule(hx, hy, hz, 0, -0.057, 0.173, 0, -0.069, 0.174, 0.0036, 0.0036);
  dFace = smax(dFace, -dPhiltrum, 0.006);

  // 4. Finely chiseled Cupid's-bow lips & mentolabial curve
  const dMouthBarrel = sdEllipsoid(hx, hy, hz, 0, -0.082, 0.122, 0.050, 0.038, 0.044);
  dFace = smin(dFace, dMouthBarrel, 0.022);

  const dUpperLip = sdQuadStrand(
    ax, hy, hz,
    0.000, -0.074, 0.175,
    0.012, -0.071, 0.173,
    0.033, -0.081, 0.153,
    0.0076, 0.0074, 0.0044,
  );
  const dLowerLip = sdQuadStrand(
    ax, hy, hz,
    0.000, -0.087, 0.171,
    0.013, -0.088, 0.168,
    0.030, -0.082, 0.152,
    0.0092, 0.0084, 0.0042,
  );
  dFace = smin(dFace, min(dUpperLip, dLowerLip), 0.0065);

  const dChinDip = sdEllipsoid(hx, hy, hz, 0, -0.109, 0.173, 0.030, 0.010, 0.013);
  dFace = smax(dFace, -dChinDip, 0.016);

  // 5. Sculpted anatomical ears
  const dEarOuter = sdEllipsoid(ax, hy, hz, 0.138, -0.014, -0.022, 0.016, 0.040, 0.024);
  const dEarBowl = sdEllipsoid(ax, hy, hz, 0.148, -0.014, -0.016, 0.011, 0.022, 0.014);
  dFace = smin(dFace, smax(dEarOuter, -dEarBowl, 0.007), 0.010);

  // 6. Deeply-carved sweeping wavy curtain-hair locks
  const dHairCap = sdEllipsoid(hx, hy, hz, 0.0, 0.078, -0.028, 0.168, 0.168, 0.184);
  let dHair = dHairCap;
  if (dHairCap < 0.075) {
    const dFaceWin = sdEllipsoid(hx, hy, hz, 0, -0.018, 0.138, 0.144, 0.154, 0.150);
    const dEarWin = sdEllipsoid(ax, hy, hz, 0.146, -0.024, -0.018, 0.032, 0.044, 0.036);
    dHair = smax(dHairCap, -dFaceWin, 0.020);
    dHair = smax(dHair, -dEarWin, 0.018);

    let dLocks = 1e6;
    for (let i = 0; i < CURTAIN_LOCKS.length; i++) {
      const L = CURTAIN_LOCKS[i];
      const dL = sdQuadStrand(hx, hy, hz, L.ax, L.ay, L.az, L.bx, L.by, L.bz, L.cx, L.cy, L.cz, L.r0, L.r1, L.r2);
      dLocks = smin(dLocks, dL, 0.014);
    }
    dHair = smin(dHair, dLocks, 0.016);

    // Crisp carved stone lock-fluting along the curtain waves
    const ang = atan2(hy - 0.02, hx);
    const groove =
      (sin(ang * 14 + hz * 18 + 1.6 * sin(hy * 11)) * 0.0028 +
        sin(ang * 28 - hz * 22) * 0.0011) *
      sstep(0.04, 0.0, dHair);
    dHair += groove;
  }

  if (dHair < dFace) return { d: dHair, mat: M_HAIR };
  return { d: dFace, mat: M_SKIN };
}

function evalBustAndSocleSDF(wx: number, wy: number, wz: number): { d: number; mat: number } {
  const rx0 = wx - BUST_X;
  const ry0 = wy - BUST_HEAD_Y;
  const rz0 = wz - BUST_Z;
  const dBox = sdRoundBox(rx0, ry0, rz0, 0.0, -0.26, 0.0, 0.44, 0.64, 0.36, 0.08);
  if (dBox > 0.08) return { d: dBox, mat: M_SKIN };

  // 1. Portrait Head
  let dBest = 1e6;
  let matBest = M_SKIN;
  if (ry0 > -0.26) {
    const invS = 1 / HEAD_SCALE;
    const hx = (rx0 * HT_C + rz0 * HT_S) * invS;
    const hz1 = (-rx0 * HT_S + rz0 * HT_C) * invS;
    const hy = (ry0 * HP_C + hz1 * HP_S) * invS;
    const hz = (-ry0 * HP_S + hz1 * HP_C) * invS;
    const head = evalHeadSDF(hx, hy, hz);
    dBest = head.d * HEAD_SCALE;
    matBest = head.mat;
  }

  // 2. Seamless Anatomical Neck, Sternocleidomastoids, Clavicles & Classical Bust Truncation
  if (ry0 < 0.04) {
    const tx = rx0 * BT_C + rz0 * BT_S;
    const ty = ry0;
    const tz = -rx0 * BT_S + rz0 * BT_C;
    const atx = abs(tx);

    // Sculpted anatomical neck joining seamlessly into the jawline (`smin` 0.028!)
    const dNeckCore = sdCapsule(tx, ty, tz, 0, -0.125, -0.022, 0, -0.345, -0.008, 0.086, 0.104);
    const dSCMRight = sdCapsule(tx, ty, tz, 0.072, -0.155, -0.006, 0.016, -0.348, 0.086, 0.023, 0.019);
    const dSCMLeft = sdCapsule(tx, ty, tz, -0.072, -0.155, -0.012, -0.018, -0.348, 0.086, 0.023, 0.019);
    const dTrap = sdCapsule(atx, ty, tz, 0.052, -0.250, -0.036, 0.245, -0.382, -0.014, 0.056, 0.062);
    const dClav = sdCapsule(atx, ty, tz, 0.024, -0.352, 0.094, 0.228, -0.365, 0.038, 0.018, 0.020);

    const dChest = sdEllipsoid(tx, ty, tz, 0, -0.456, 0.012, 0.315, 0.172, 0.170);
    const dDeltoid = sdEllipsoid(atx, ty, tz, 0.262, -0.436, -0.008, 0.094, 0.096, 0.100);

    let dTorso = smin(dNeckCore, dSCMRight, 0.022);
    dTorso = smin(dTorso, dSCMLeft, 0.022);
    dTorso = smin(dTorso, dTrap, 0.044);
    dTorso = smin(dTorso, dChest, 0.048);
    dTorso = smin(dTorso, dDeltoid, 0.034);
    dTorso = smin(dTorso, dClav, 0.016);

    const dNotch = sdEllipsoid(tx, ty, tz, 0, -0.350, 0.110, 0.024, 0.020, 0.024);
    dTorso = smax(dTorso, -dNotch, 0.013);

    // Classic curved museum-bust chest truncation
    const cutY = -0.618 + 0.34 * sq(tx / 0.36) + 0.045 * cl01(-tz / 0.18);
    const dBustBody = smax(dTorso, cutY - ty, 0.022);

    if (matBest === M_SKIN) {
      dBest = smin(dBest, dBustBody, 0.028);
    } else if (dBustBody < dBest) {
      dBest = dBustBody;
      matBest = M_SKIN;
    }

    // 3. Lathe-Turned Classical Marble Socle (scotia waist + astragal bead + flared torus)
    const sy = ty + 0.704;
    const sr = sqrt(rx0 * rx0 + rz0 * rz0);
    let profR = 0.104;
    if (sy > 0.056) {
      const t = cl01((sy - 0.056) / 0.084);
      profR = mix(0.104, 0.162, t * t);
    } else if (sy > 0.012) {
      const t = (sy - 0.012) / 0.044;
      profR = 0.102 + 0.032 * sq(1 - t);
    } else if (sy > -0.014) {
      // Crisp astragal bead ring
      const t = (sy + 0.001) / 0.013;
      profR = 0.132 + 0.018 * sqrt(max(0, 1 - cl(t * t, 0, 1)));
    } else if (sy > -0.072) {
      // Flared classical torus base
      const t = (sy + 0.044) / 0.029;
      profR = 0.156 + 0.046 * sqrt(max(0, 1 - cl(t * t, 0, 1)));
    } else {
      profR = 0.204;
    }
    const dSocleR = sr - profR;
    const dSocleY = max(sy - 0.138, -0.108 - sy);
    const dSocle =
      sqrt(max(0, dSocleR) ** 2 + max(0, dSocleY) ** 2) +
      min(max(dSocleR, dSocleY), 0) - 0.005;
    if (dSocle < dBest) {
      dBest = dSocle;
      matBest = M_SOCLE;
    }
  }

  return { d: dBest, mat: matBest };
}

function evalPlinthSDF(wx: number, wy: number, wz: number): number {
  const px = wx - BUST_X;
  const pz = wz - BUST_Z;
  if (wy > -0.44 || abs(px) > 0.56 || abs(pz) > 0.48) {
    return sqrt(max(0, abs(px) - 0.42) ** 2 + max(0, wy + 0.48) ** 2 + max(0, abs(pz) - 0.34) ** 2) + 0.02;
  }

  const lx = px * PL_C - pz * PL_S;
  const lz = px * PL_S + pz * PL_C;

  // Multi-tiered chamfered museum plinth with recessed front coffer panel (extends down in 9:16)
  const dCornice = sdRoundBox(lx, wy, lz, 0, -0.525, 0, 0.335, 0.026, 0.275, 0.007);
  const dNeckMold = sdRoundBox(lx, wy, lz, 0, -0.568, 0, 0.292, 0.018, 0.240, 0.006);
  let dShaft = sdRoundBox(lx, wy, lz, 0, -0.940, 0, 0.268, 0.360, 0.222, 0.009);
  const dCoffer = sdRoundBox(lx, wy, lz, 0, -0.895, 0.224, 0.184, 0.245, 0.016, 0.006);
  dShaft = smax(dShaft, -dCoffer, 0.006);
  const dBase = sdRoundBox(lx, wy, lz, 0, -1.335, 0, 0.355, 0.045, 0.290, 0.009);

  return min(min(dCornice, dNeckMold), min(dShaft, dBase));
}

function evalSceneSDF(wx: number, wy: number, wz: number): { d: number; mat: number } {
  const b = evalBustAndSocleSDF(wx, wy, wz);
  const dp = evalPlinthSDF(wx, wy, wz);
  if (dp < b.d) return { d: dp, mat: M_PLINTH };
  return b;
}

function calcNormal(px: number, py: number, pz: number): V3 {
  const e = 0.0014;
  const d1 = evalSceneSDF(px + e, py - e, pz - e).d;
  const d2 = evalSceneSDF(px - e, py - e, pz + e).d;
  const d3 = evalSceneSDF(px - e, py + e, pz - e).d;
  const d4 = evalSceneSDF(px + e, py + e, pz + e).d;
  return unit3(d1 - d2 - d3 + d4, -d1 - d2 + d3 + d4, -d1 + d2 - d3 + d4);
}

function calcSoftShadow(ox: number, oy: number, oz: number, kSoft: number, maxDist: number): number {
  let res = 1.0;
  let t = 0.018;
  for (let i = 0; i < 24; i++) {
    const h = evalSceneSDF(ox + L_KEY[0] * t, oy + L_KEY[1] * t, oz + L_KEY[2] * t).d;
    if (h < 0.0010) return 0.0;
    const pen = (kSoft * h) / t;
    if (pen < res) res = pen;
    t += cl(h, 0.014, 0.22);
    if (t > maxDist) break;
  }
  return cl01(res);
}

function calcAO(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  let occ = 0;
  let w = 0.56;
  const steps = [0.016, 0.044, 0.098, 0.185];
  for (let i = 0; i < 4; i++) {
    const h = steps[i];
    const d = evalSceneSDF(px + nx * h, py + ny * h, pz + nz * h).d;
    occ += w * cl01((h - d) / h);
    w *= 0.52;
  }
  return cl01(1 - occ * 0.84);
}

/** Fast ray-AABB intersection to skip empty midnight obsidian pixels in O(1). */
function intersectBustAABB(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
): readonly [number, number] | null {
  const minX = -0.52, maxX = 0.52;
  const minY = -1.42, maxY = 0.66;
  const minZ = -0.45, maxZ = 0.45;

  const invX = abs(dx) > 1e-8 ? 1 / dx : 1e8;
  const invY = abs(dy) > 1e-8 ? 1 / dy : 1e8;
  const invZ = abs(dz) > 1e-8 ? 1 / dz : 1e8;

  const tx1 = (minX - ox) * invX, tx2 = (maxX - ox) * invX;
  const ty1 = (minY - oy) * invY, ty2 = (maxY - oy) * invY;
  const tz1 = (minZ - oz) * invZ, tz2 = (maxZ - oz) * invZ;

  const tmin = max(min(tx1, tx2), min(ty1, ty2), min(tz1, tz2), 0.1);
  const tmax = min(max(tx1, tx2), max(ty1, ty2), max(tz1, tz2), 8.0);
  if (tmax < tmin) return null;
  return [tmin, tmax];
}

// ============================================================================
// 5. HIGH-PRECISION SMOOTH CONTOUR EXTRACTION & COMET SPARK MODEL (REF SPACE)
// ============================================================================
interface SmoothRibbon {
  readonly pts: Float32Array;
  readonly cum: Float32Array;
  readonly length: number;
  readonly focusDist: number;
  readonly weight: number;
  readonly kind: 'silhouette' | 'hair_ridge' | 'face_ridge' | 'socle' | 'plinth';
}

interface CometSpark {
  readonly ribbonIdx: number;
  readonly headS: number;
  readonly tailLen: number;
  readonly intensity: number;
  readonly headR: number;
  readonly heroGlint: boolean;
}

interface MicroEmber {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly brightness: number;
  readonly radius: number;
}

interface ContourAtlas {
  readonly ribbons: readonly SmoothRibbon[];
  readonly comets: readonly CometSpark[];
  readonly embers: readonly MicroEmber[];
}

function smoothPolylineRef(rawPts: readonly number[], spacing = 2.3, passes = 3): Float32Array {
  const n0 = rawPts.length / 2;
  if (n0 <= 2) return Float32Array.from(rawPts);

  const res: number[] = [rawPts[0], rawPts[1]];
  let acc = 0;
  for (let i = 1; i < n0; i++) {
    const px = rawPts[(i - 1) * 2], py = rawPts[(i - 1) * 2 + 1];
    const qx = rawPts[i * 2], qy = rawPts[i * 2 + 1];
    acc += sqrt((qx - px) * (qx - px) + (qy - py) * (qy - py));
    if (acc >= spacing || i === n0 - 1) {
      res.push(qx, qy);
      acc = 0;
    }
  }

  let cur = res;
  for (let p = 0; p < passes; p++) {
    const m = cur.length / 2;
    if (m <= 2) break;
    const nxt: number[] = [cur[0], cur[1]];
    for (let i = 0; i < m - 1; i++) {
      const ax = cur[i * 2], ay = cur[i * 2 + 1];
      const bx = cur[(i + 1) * 2], by = cur[(i + 1) * 2 + 1];
      if (i > 0) nxt.push(0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by);
      if (i < m - 2) nxt.push(0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by);
    }
    nxt.push(cur[(m - 1) * 2], cur[(m - 1) * 2 + 1]);
    cur = nxt;
  }
  return Float32Array.from(cur);
}

function finalizeRibbon(
  pts: Float32Array,
  weight: number,
  kind: SmoothRibbon['kind'],
): SmoothRibbon | null {
  const n = pts.length / 2;
  if (n < 3) return null;

  const dStart = (pts[0] - FOCUS_X_REF) ** 2 + (pts[1] - FOCUS_Y_REF) ** 2;
  const dEnd = (pts[(n - 1) * 2] - FOCUS_X_REF) ** 2 + (pts[(n - 1) * 2 + 1] - FOCUS_Y_REF) ** 2;
  const out = new Float32Array(n * 2);
  if (dEnd < dStart) {
    for (let i = 0; i < n; i++) {
      out[i * 2] = pts[(n - 1 - i) * 2];
      out[i * 2 + 1] = pts[(n - 1 - i) * 2 + 1];
    }
  } else {
    out.set(pts);
  }

  const cum = new Float32Array(n);
  let L = 0;
  let minD2 = Infinity;
  for (let i = 0; i < n; i++) {
    const x = out[i * 2], y = out[i * 2 + 1];
    const d2 = (x - FOCUS_X_REF) ** 2 + (y - FOCUS_Y_REF) ** 2;
    if (d2 < minD2) minD2 = d2;
    if (i > 0) {
      L += sqrt((x - out[(i - 1) * 2]) ** 2 + (y - out[(i - 1) * 2 + 1]) ** 2);
      cum[i] = L;
    }
  }
  if (L < 8) return null;
  return { pts: out, cum, length: L, focusDist: sqrt(minD2), weight, kind };
}

function sampleRibbon(rb: SmoothRibbon, s: number): readonly [number, number, number, number] {
  const { pts, cum, length } = rb;
  const n = cum.length;
  const sc = cl(s, 0, length);
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= sc) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg > 1e-6 ? (sc - cum[lo]) / seg : 0;
  const ax = pts[lo * 2], ay = pts[lo * 2 + 1];
  const bx = pts[hi * 2], by = pts[hi * 2 + 1];
  const tx = bx - ax, ty = by - ay;
  const tl = sqrt(tx * tx + ty * ty) || 1;
  return [ax + tx * t, ay + ty * t, tx / tl, ty / tl];
}

const NB8_X = [1, 1, 0, -1, -1, -1, 0, 1];
const NB8_Y = [0, 1, 1, 1, 0, -1, -1, -1];

interface GuideCurve3D {
  readonly pts: readonly V3[];
  readonly weight: number;
  readonly kind: 'socle' | 'plinth' | 'hair_ridge';
}

function build3DGuideCurves(): readonly GuideCurve3D[] {
  const curves: GuideCurve3D[] = [];

  // 1. Hair lock highlight crest curves directly from CURTAIN_LOCKS (exact 3D lock geometry!)
  const headToWorld = (hx: number, hy: number, hz: number): V3 => {
    const sx = hx * HEAD_SCALE;
    const sy0 = hy * HEAD_SCALE;
    const sz0 = hz * HEAD_SCALE;
    const sy = sy0 * HP_C - sz0 * HP_S;
    const sz1 = sy0 * HP_S + sz0 * HP_C;
    const wx = sx * HT_C - sz1 * HT_S + BUST_X;
    const wz = sx * HT_S + sz1 * HT_C + BUST_Z;
    return [wx, sy + BUST_HEAD_Y, wz];
  };

  // Pick the most expressive front-facing curtain hair locks for crisp spark contour ribbons
  const lockIndices = [0, 1, 2, 5, 6, 7, 8, 10, 11];
  for (const li of lockIndices) {
    const L = CURTAIN_LOCKS[li];
    const pts: V3[] = [];
    const N = 22;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const mt = 1 - t;
      const hx = mt * mt * L.ax + 2 * mt * t * L.bx + t * t * L.cx;
      const hy = mt * mt * L.ay + 2 * mt * t * L.by + t * t * L.cy;
      const hz = mt * mt * L.az + 2 * mt * t * L.bz + t * t * L.cz;
      const rad = mt * mt * L.r0 + 2 * mt * t * L.r1 + t * t * L.r2;
      // Push outward slightly to ride right on the sculpted outer crest of the lock
      const [ox, oy, oz] = unit3(hx, hy - 0.02, hz + 0.04);
      pts.push(headToWorld(hx + ox * rad * 0.92, hy + oy * rad * 0.92, hz + oz * rad * 0.92));
    }
    curves.push({ pts, weight: 0.86, kind: 'hair_ridge' });
  }

  // 2. Sculpted collarbone / clavicle arches (body-local -> world)
  const bodyToWorld = (tx: number, ty: number, tz: number): V3 => [
    tx * BT_C - tz * BT_S + BUST_X,
    ty + BUST_HEAD_Y,
    tx * BT_S + tz * BT_C + BUST_Z,
  ];
  for (const side of [-1, 1] as const) {
    const pts: V3[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const tx = side * mix(0.032, 0.225, t);
      const ty = mix(-0.348, -0.362, t) + sin(t * PI) * 0.014;
      const tz = mix(0.106, 0.056, t) + sin(t * PI) * 0.010;
      pts.push(bodyToWorld(tx, ty, tz));
    }
    curves.push({ pts, weight: 0.72, kind: 'socle' });
  }

  // 3. Turned marble socle circular molding rings (astragal bead + torus rim)
  const addSocleRing = (sy: number, r: number, weight: number): void => {
    const pts: V3[] = [];
    const wy = BUST_HEAD_Y + sy - 0.704;
    for (let i = 0; i <= 48; i++) {
      const th = (i / 48) * TAU;
      pts.push([BUST_X + r * cos(th), wy, BUST_Z + r * sin(th)]);
    }
    curves.push({ pts, weight, kind: 'socle' });
  };
  addSocleRing(0.000, 0.151, 0.90);
  addSocleRing(-0.044, 0.203, 0.92);

  // 4. Chamfered architectural plinth bevels (plinth-local -> world)
  const plinthToWorld = (lx: number, wy: number, lz: number): V3 => [
    lx * PL_C + lz * PL_S + BUST_X,
    wy,
    -lx * PL_S + lz * PL_C + BUST_Z,
  ];
  const addPlinthLine = (a: V3, b: V3, weight: number): void => {
    const pts: V3[] = [];
    const N = 24;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      pts.push(plinthToWorld(mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)));
    }
    curves.push({ pts, weight, kind: 'plinth' });
  };

  // Cornice top & lower bevels
  addPlinthLine([-0.325, -0.499, 0.275], [0.325, -0.499, 0.275], 0.90);
  addPlinthLine([-0.335, -0.499, 0.265], [-0.335, -0.499, -0.265], 0.72);
  addPlinthLine([0.335, -0.499, 0.265], [0.335, -0.499, -0.265], 0.72);
  addPlinthLine([-0.325, -0.550, 0.275], [0.325, -0.550, 0.275], 0.80);
  // Shaft vertical corners & front recessed coffer frame
  addPlinthLine([-0.268, -0.585, 0.222], [-0.268, -1.290, 0.222], 0.66);
  addPlinthLine([0.268, -0.585, 0.222], [0.268, -1.290, 0.222], 0.66);
  addPlinthLine([-0.184, -0.650, 0.222], [0.184, -0.650, 0.222], 0.56);
  addPlinthLine([-0.184, -0.650, 0.222], [-0.184, -1.140, 0.222], 0.48);
  addPlinthLine([0.184, -0.650, 0.222], [0.184, -1.140, 0.222], 0.48);
  addPlinthLine([-0.184, -1.140, 0.222], [0.184, -1.140, 0.222], 0.48);
  addPlinthLine([-0.345, -1.290, 0.290], [0.345, -1.290, 0.290], 0.68);

  return curves;
}

let cachedAtlas: ContourAtlas | null = null;

function getContourAtlas(): ContourAtlas {
  if (cachedAtlas) return cachedAtlas;

  // Quick 1x reference raymarch (320x320 covering refX in [80..400], refY in [0..360+]) for exact silhouette & ridges
  const W = 320;
  const H = 360;
  const ox = 80;
  const oy = 0;
  const refPerPx = 1.0;

  const zb = new Float32Array(W * H).fill(1e9);
  const nxArr = new Float32Array(W * H);
  const nyArr = new Float32Array(W * H);
  const nzArr = new Float32Array(W * H);
  const matArr = new Uint8Array(W * H);

  for (let y = 0; y < H; y++) {
    const ry = oy + y + 0.5;
    const wyTarget = CAM_Y + (CY_REF - ry) * WORLD_PER_REF;
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const rx = ox + x + 0.5;
      const wxTarget = (rx - CX_REF) * WORLD_PER_REF;
      const [rdx, rdy, rdz] = unit3(wxTarget, wyTarget - CAM_Y, -CAM_Z);
      const hitBox = intersectBustAABB(0, CAM_Y, CAM_Z, rdx, rdy, rdz);
      if (!hitBox) continue;
      let t = hitBox[0];
      const tMax = hitBox[1];
      let hitM = M_BG;
      for (let st = 0; st < 56; st++) {
        const px = rdx * t, py = CAM_Y + rdy * t, pz = CAM_Z + rdz * t;
        const res = evalSceneSDF(px, py, pz);
        if (res.d < 0.0012) {
          hitM = res.mat;
          break;
        }
        t += res.d * 0.92;
        if (t > tMax) break;
      }
      if (hitM) {
        const k = row + x;
        const px = rdx * t, py = CAM_Y + rdy * t, pz = CAM_Z + rdz * t;
        const [nx, ny, nz] = calcNormal(px, py, pz);
        zb[k] = t;
        nxArr[k] = nx;
        nyArr[k] = ny;
        nzArr[k] = nz;
        matArr[k] = hitM;
      }
    }
  }

  // Extract outer silhouette of head/hair/shoulders + subtle cheekbone/jaw/hair interior creases
  const silMask = new Uint8Array(W * H);
  const ridgeStr = new Float32Array(W * H);
  const ridgeGx = new Float32Array(W * H);
  const ridgeGy = new Float32Array(W * H);
  const ridgeIsHair = new Uint8Array(W * H);

  for (let y = 2; y < H - 2; y++) {
    const row = y * W;
    for (let x = 2; x < W - 2; x++) {
      const k = row + x;
      const m = matArr[k];
      if (!m || m === M_SOCLE || m === M_PLINTH) continue;

      if (!matArr[k - 1] || !matArr[k + 1] || !matArr[k - W] || !matArr[k + W]) {
        silMask[k] = 1;
        continue;
      }

      const dzx = zb[k + 1] - zb[k - 1];
      const dzy = zb[k + W] - zb[k - W];
      const zJump = sqrt(dzx * dzx + dzy * dzy);

      const dnx = (nxArr[k + 1] - nxArr[k - 1]) ** 2 + (nyArr[k + 1] - nyArr[k - 1]) ** 2 + (nzArr[k + 1] - nzArr[k - 1]) ** 2;
      const dny = (nxArr[k + W] - nxArr[k - W]) ** 2 + (nyArr[k + W] - nyArr[k - W]) ** 2 + (nzArr[k + W] - nzArr[k - W]) ** 2;
      const nGrad = sqrt(dnx + dny);

      // Material boundary (hair locks framing brow/temples)
      const partJump =
        (matArr[k - 1] !== m && matArr[k - 1] > 0) ||
        (matArr[k + 1] !== m && matArr[k + 1] > 0) ||
        (matArr[k - W] !== m && matArr[k - W] > 0) ||
        (matArr[k + W] !== m && matArr[k + W] > 0)
          ? 0.85
          : 0;

      const s = max(
        sstep(0.024, 0.095, zJump) * 1.0,
        sstep(0.32, 0.88, nGrad) * (m === M_HAIR ? 0.90 : 0.62),
        partJump,
      );
      if (s > 0.34) {
        ridgeStr[k] = min(1, s);
        ridgeGx[k] = abs(dzx) + abs(dzy) > 0.01 ? dzx : (nxArr[k + 1] - nxArr[k - 1]);
        ridgeGy[k] = abs(dzx) + abs(dzy) > 0.01 ? dzy : (nyArr[k + W] - nyArr[k - W]);
        ridgeIsHair[k] = m === M_HAIR ? 1 : 0;
      }
    }
  }

  const ridgeBin = new Uint8Array(W * H);
  for (let y = 3; y < H - 3; y++) {
    const row = y * W;
    for (let x = 3; x < W - 3; x++) {
      const k = row + x;
      const s = ridgeStr[k];
      if (s < 0.42) continue;
      if (silMask[k] || silMask[k - 1] || silMask[k + 1] || silMask[k - W] || silMask[k + W]) continue;
      const gx = ridgeGx[k], gy = ridgeGy[k];
      const gl = sqrt(gx * gx + gy * gy);
      if (gl > 1e-6) {
        const dx = round(gx / gl), dy = round(gy / gl);
        if (!(s >= ridgeStr[(y + dy) * W + (x + dx)] && s > ridgeStr[(y - dy) * W + (x - dx)])) continue;
      }
      ridgeBin[k] = 1;
    }
  }

  const traceChains = (
    mask: Uint8Array,
    strengthMap: Float32Array | null,
    minPts: number,
    isSil: boolean,
  ): SmoothRibbon[] => {
    const seen = new Uint8Array(W * H);
    const out: SmoothRibbon[] = [];

    const walk = (k0: number): void => {
      const pts: number[] = [];
      let strSum = 0;
      let hairHits = 0;
      let prevDx = 0, prevDy = 0;
      let k = k0;

      while (k >= 0) {
        seen[k] = 1;
        const x = k % W;
        const y = (k - x) / W;
        pts.push(ox + (x + 0.5) * refPerPx, oy + (y + 0.5) * refPerPx);
        strSum += strengthMap ? strengthMap[k] : 1;
        if (!isSil && ridgeIsHair[k]) hairHits++;

        let bestQ = -1;
        let bestScore = -1e9;
        for (let d = 0; d < 8; d++) {
          const xx = x + NB8_X[d];
          const yy = y + NB8_Y[d];
          if (xx < 2 || yy < 2 || xx >= W - 2 || yy >= H - 2) continue;
          const q = yy * W + xx;
          if (!mask[q] || seen[q]) continue;
          const dl = (d & 1) ? 0.7071 : 1.0;
          const dirDot = prevDx === 0 && prevDy === 0
            ? 0
            : (NB8_X[d] * prevDx + NB8_Y[d] * prevDy) * dl;
          if ((prevDx !== 0 || prevDy !== 0) && dirDot < -0.15) continue;
          const sc = dirDot * 2.8 + (strengthMap ? strengthMap[q] : 1) - (d & 1 ? 0.1 : 0);
          if (sc > bestScore) {
            bestScore = sc;
            bestQ = q;
          }
        }
        if (bestQ >= 0) {
          const nx2 = bestQ % W;
          const ny2 = (bestQ - nx2) / W;
          const dx = nx2 - x, dy = ny2 - y;
          const dl = sqrt(dx * dx + dy * dy) || 1;
          prevDx = dx / dl;
          prevDy = dy / dl;
        }
        k = bestQ;
      }

      const np = pts.length / 2;
      if (np < minPts) return;
      const sm = smoothPolylineRef(pts, isSil ? 2.4 : 2.1, 3);
      const kind: SmoothRibbon['kind'] = isSil ? 'silhouette' : hairHits > np * 0.45 ? 'hair_ridge' : 'face_ridge';
      const rb = finalizeRibbon(sm, cl(strSum / np, 0.45, 1.0), kind);
      if (rb) out.push(rb);
    };

    const deg = (k: number): number => {
      const x = k % W, y = (k - x) / W;
      let c = 0;
      for (let d = 0; d < 8; d++) if (mask[(y + NB8_Y[d]) * W + (x + NB8_X[d])]) c++;
      return c;
    };

    for (let k = 0; k < W * H; k++) if (mask[k] && !seen[k] && deg(k) === 1) walk(k);
    for (let k = 0; k < W * H; k++) if (mask[k] && !seen[k]) walk(k);
    return out;
  };

  // Carve outer silhouette into expressive mid-reveal kinetic arcs (not one closed neon sticker!)
  const rawSil = traceChains(silMask, null, 18, true);
  const silRibbons: SmoothRibbon[] = [];
  const silRng = new Xoshiro128(0xf32511f4);
  for (const rb of rawSil) {
    if (rb.length > 110) {
      const nArcs = cl(round(rb.length / 76), 4, 8);
      const span = rb.length / nArcs;
      for (let a = 0; a < nArcs; a++) {
        const s0 = a * span + span * (0.04 + silRng.nextFloat() * 0.14);
        const s1 = (a + 1) * span - span * (0.06 + silRng.nextFloat() * 0.16);
        if (s1 - s0 < 18) continue;
        const subPts: number[] = [];
        const steps = max(8, ceil((s1 - s0) / 2.2));
        for (let j = 0; j <= steps; j++) {
          const [px, py] = sampleRibbon(rb, mix(s0, s1, j / steps));
          subPts.push(px, py);
        }
        const sub = finalizeRibbon(Float32Array.from(subPts), 0.92, 'silhouette');
        if (sub) silRibbons.push(sub);
      }
    } else {
      silRibbons.push(rb);
    }
  }

  const ridgeRibbons = traceChains(ridgeBin, ridgeStr, 10, false)
    .sort((a, b) => b.length * b.weight - a.length * a.weight)
    .slice(0, 42);

  // Project & Z-test exact 3D guide curves (hair lock crests, clavicles, turned socle, chamfered plinth)
  const guideRibbons: SmoothRibbon[] = [];
  for (const gc of build3DGuideCurves()) {
    let seg: number[] = [];
    const flush = (): void => {
      if (seg.length >= 6) {
        const sm = smoothPolylineRef(seg, 2.3, 2);
        const rb = finalizeRibbon(sm, gc.weight, gc.kind);
        if (rb) guideRibbons.push(rb);
      }
      seg = [];
    };
    for (const p of gc.pts) {
      const [rx, ry, rz] = projectWorldToRef(p[0], p[1], p[2]);
      const bx = round((rx - ox) / refPerPx);
      const by = round((ry - oy) / refPerPx);
      let vis = false;
      if (bx >= 1 && bx < W - 1 && by >= 1 && by < H - 1) {
        let minZ = 1e9;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const z0 = zb[(by + dy) * W + (bx + dx)];
            if (z0 < minZ) minZ = z0;
          }
        }
        // Check ray distance along sightline
        const rayT = sqrt(p[0] * p[0] + (p[1] - CAM_Y) ** 2 + (CAM_Z - p[2]) ** 2);
        if (rayT <= minZ + 0.065) vis = true;
      } else if (ry > REF_H * 0.85 && ry < 560) {
        vis = true;
      }
      if (vis) seg.push(rx, ry);
      else flush();
    }
    flush();
  }

  const allRibbons = [...silRibbons, ...ridgeRibbons, ...guideRibbons]
    .sort((a, b) => a.focusDist - b.focusDist || b.length - a.length);

  // Curate well-spaced incandescent comet sparks + restrained tangential micro-embers
  const rng = new Xoshiro128(0xf32c0df2);
  const comets: CometSpark[] = [];
  const embers: MicroEmber[] = [];
  const occupiedHeads: number[] = [];

  const isSpaced = (x: number, y: number, minDist: number): boolean => {
    const md2 = minDist * minDist;
    for (let i = 0; i < occupiedHeads.length; i += 2) {
      const dx = x - occupiedHeads[i];
      const dy = y - occupiedHeads[i + 1];
      if (dx * dx + dy * dy < md2) return false;
    }
    return true;
  };

  let heroGlintsLeft = 8;
  for (let i = 0; i < allRibbons.length; i++) {
    const rb = allRibbons[i];
    const isSil = rb.kind === 'silhouette';
    const isHair = rb.kind === 'hair_ridge';
    const isPlinth = rb.kind === 'plinth';
    const isSocle = rb.kind === 'socle';

    if (isPlinth && rb.length > 70 && rng.nextFloat() < 0.35) continue;
    const count = isSil
      ? cl(round(rb.length / 54), 1, 2)
      : isPlinth || isSocle
        ? 1
        : isHair
          ? cl(round(rb.length / 36), 1, 2)
          : 1;

    for (let c = 0; c < count; c++) {
      const frac = count === 1
        ? (isPlinth ? 0.25 + rng.nextFloat() * 0.65 : 0.70 + rng.nextFloat() * 0.26)
        : (c + 0.55 + rng.nextFloat() * 0.35) / count;
      const headS = cl(frac * rb.length, 7, rb.length - 1);
      const [hx, hy, tx, ty] = sampleRibbon(rb, headS);

      // Keep eyes, nose bridge & lips crystal clear of bright star blobs
      const dFace = sqrt(((hx - FOCUS_X_REF) / 0.95) ** 2 + ((hy - (FOCUS_Y_REF + 2)) / 1.15) ** 2);
      if (dFace < 34 && rb.kind === 'face_ridge') continue;

      const minGap = isPlinth ? 44 : isSil ? 28 : isHair ? 20 : 24;
      if (!isSpaced(hx, hy, minGap)) continue;

      occupiedHeads.push(hx, hy);
      const tailLen = min(headS, (isSil ? 28 : isHair ? 22 : isPlinth ? 26 : 18) + rng.nextFloat() * 14);
      const isHero =
        heroGlintsLeft > 0 &&
        (isSil || isHair || isSocle) &&
        !isPlinth &&
        dFace > 40 &&
        hy > 24 &&
        hy < 322 &&
        rng.nextFloat() > 0.36;
      if (isHero) heroGlintsLeft--;

      comets.push({
        ribbonIdx: i,
        headS,
        tailLen,
        intensity: (isHero ? 1.28 : isPlinth ? 0.78 : 0.94) + rng.nextFloat() * 0.22,
        headR: (isHero ? 1.32 : isPlinth ? 0.90 : 1.04) + rng.nextFloat() * 0.18,
        heroGlint: isHero,
      });

      if (isHero && rng.nextFloat() > 0.25) {
        const nEmb = rng.nextFloat() > 0.55 ? 2 : 1;
        for (let e = 0; e < nEmb; e++) {
          const angOff = (rng.nextFloat() - 0.5) * 0.65;
          const ca = cos(angOff), sa = sin(angOff);
          const vx = tx * ca - ty * sa;
          const vy = tx * sa + ty * ca;
          const dist = 3.2 + rng.nextFloat() * 7.0;
          const streak = 2.0 + rng.nextFloat() * 3.2;
          const ex0 = hx - vx * dist + (rng.nextFloat() - 0.5) * 2.4;
          const ey0 = hy - vy * dist + (rng.nextFloat() - 0.5) * 2.4;
          embers.push({
            x0: ex0,
            y0: ey0,
            x1: ex0 - vx * streak,
            y1: ey0 - vy * streak,
            brightness: 0.42 + rng.nextFloat() * 0.40,
            radius: 0.42 + rng.nextFloat() * 0.22,
          });
        }
      }
    }
  }

  cachedAtlas = { ribbons: allRibbons, comets, embers };
  return cachedAtlas;
}

// ============================================================================
// 6. UNIFIED HEAD-TO-NECK CHIAROSCURO SHADING & RADIAL REVEAL
// ============================================================================
function sampleChiaroscuroRamp(tone: number): readonly [number, number, number] {
  const t = cl01(tone);
  let i = 1;
  while (i < CH_STOPS.length - 1 && CH_STOPS[i][0] < t) i++;
  const [t0, c0] = CH_STOPS[i - 1];
  const [t1, c1] = CH_STOPS[i];
  const u = (t - t0) / (t1 - t0 || 1);
  return [
    mix(c0[0], c1[0], u),
    mix(c0[1], c1[1], u),
    mix(c0[2], c1[2], u),
  ];
}

/**
 * Graceful portrait teardrop radial reveal centered on the face focus that flows naturally
 * down across the chin, sternocleidomastoid neck tendons, and upper clavicles (eliminating
 * any abrupt dark-neck cutoff!) before deepening smoothly into obsidian marble across the
 * lower shoulders, turned socle, and architectural plinth.
 */
function evalRadialReveal(rx: number, ry: number, bassBoost: number): readonly [number, number] {
  // Smooth portrait teardrop centered on the face focus: flows organically through the chin and
  // sternocleidomastoid neck tendons (zero abrupt dark-neck seam!), then eases gradually into
  // dramatic chiaroscuro obsidian-slate across the lower chest, shoulders, socle, and plinth.
  const dyRaw = ry - (FOCUS_Y_REF + 6);
  const dyScale = dyRaw > 0 ? 1.28 : 1.00;
  const dx = (rx - FOCUS_X_REF) / 1.02;
  const dy = dyRaw / dyScale;
  const dist = sqrt(dx * dx + dy * dy);
  const ang = atan2(dy, dx);
  const n = (fbm2(rx * 0.024 + 3.1, ry * 0.024 + 1.7, 3211) - 0.5) * 16.0
    + sin(ang * 3.0 + 0.5) * 4.0;
  const rEff = dist + n;
  const rMid = 58.0 + bassBoost * 9.0;
  const revealFill = 1.0 - sstep(rMid - 22.0, rMid + 44.0, rEff);
  const waveDist = abs(rEff - (rMid + 8.0));
  const wave = exp(-(waveDist * waveDist) / (2.0 * 14.0 * 14.0));
  return [revealFill, wave];
}

// ============================================================================
// 7. MULTI-TIER ENGRAVED ASTRONOMICAL DEGREE RING (ASTROLABE LIMB)
// ============================================================================
function evalAstrolabeRing(
  rx: number,
  ry: number,
  pxSizeRef: number,
  bassBoost: number,
  extendH = false,
  extendV = false,
): readonly [number, number, number] {
  const dx = rx - CX_REF;
  const dy = ry - CY_REF;
  const r = sqrt(dx * dx + dy * dy);
  const aa = max(0.42, pxSizeRef * 0.78);

  if (r > 235 && abs(dy) > 4 && abs(dx) > 4) return [0, 0, 0];

  const dirLit = 0.68 + 0.32 * cl01(0.52 - 0.36 * (dx / 172) - 0.36 * (dy / 172));
  const ringGain = (0.86 + bassBoost * 0.24) * dirLit;

  let er = 0, eg = 0, eb = 0;
  const addC = (c: V3, a: number): void => {
    if (a <= 0) return;
    er += c[0] * a;
    eg += c[1] * a;
    eb += c[2] * a;
  };

  const R_OUT = 166.5;
  const R_MID = 158.8;
  const R_IN = 153.2;

  const ringLine = (rad: number, halfW: number): number =>
    1.0 - sstep(halfW, halfW + aa, abs(r - rad));

  addC(L_CYAN, ringLine(R_OUT, 0.30) * 0.20 * ringGain);
  addC(L_CYAN, ringLine(R_MID, 0.24) * 0.11 * ringGain);
  addC(L_CYAN, ringLine(R_IN, 0.20) * 0.065 * ringGain);

  if (r >= R_IN - 4 && r <= R_OUT + 15) {
    let ang = atan2(dy, dx);
    if (ang < 0) ang += TAU;
    const deg = (ang / TAU) * 360.0;

    const tickCov = (stepDeg: number, r0: number, r1: number, halfW: number): number => {
      const rCov = sstep(r0 - aa, r0 + aa * 0.4, r) * (1.0 - sstep(r1 - aa * 0.4, r1 + aa, r));
      if (rCov <= 0) return 0;
      const nearest = round(deg / stepDeg) * stepDeg;
      const dDeg = abs(deg - nearest);
      const dArc = ((dDeg * PI) / 180) * r;
      return rCov * (1.0 - sstep(halfW, halfW + aa, dArc));
    };

    addC(L_CYAN, tickCov(1, R_OUT - 2.6, R_OUT + 1.5, 0.20) * 0.17 * ringGain);
    addC(L_CYAN, tickCov(5, R_OUT - 5.2, R_OUT + 3.8, 0.26) * 0.34 * ringGain);

    const t15 = tickCov(15, R_MID + 0.4, R_OUT + 5.8, 0.30);
    if (t15 > 0) {
      addC(L_CYAN, t15 * 0.24 * ringGain);
      addC(L_GILDED, t15 * 0.28 * ringGain);
    }

    const t30 = tickCov(30, R_IN + 0.4, R_OUT + 8.6, 0.40);
    if (t30 > 0) {
      const tipFade = 0.72 + 0.28 * cl01((r - R_MID) / 14);
      addC(L_GILDED, t30 * 0.72 * tipFade * ringGain);
      addC(L_SPARK, t30 * 0.30 * tipFade * ringGain);
    }

    const st30 = (round(deg / 30) % 12) * 30;
    const stRad = (st30 * PI) / 180;
    const isCardinal = st30 % 90 === 0;
    const pipR = R_OUT + (isCardinal ? 11.6 : 10.8);
    const pipX = CX_REF + cos(stRad) * pipR;
    const pipY = CY_REF + sin(stRad) * pipR;
    const pdx = rx - pipX, pdy = ry - pipY;

    if (isCardinal) {
      const diam = abs(pdx) + abs(pdy);
      const dCov = 1.0 - sstep(1.9, 1.9 + aa, diam);
      if (dCov > 0) {
        addC(L_GILDED, dCov * 0.80 * ringGain);
        addC(L_SPARK, dCov * 0.42 * ringGain);
      }
      const nxC = -sin(stRad), nyC = cos(stRad);
      const uxC = cos(stRad), uyC = sin(stRad);
      const along = dx * uxC + dy * uyC;
      const perp = abs(dx * nxC + dy * nyC);
      if (along > R_IN - 2 && along < R_OUT + 4.5 && abs(perp - 2.4) < 0.8 + aa) {
        const bCov = (1.0 - sstep(0.20, 0.20 + aa, abs(perp - 2.4)))
          * sstep(R_IN - 1, R_IN + 1, along)
          * (1.0 - sstep(R_OUT + 2.5, R_OUT + 4.0, along));
        addC(L_GILDED, bCov * 0.28 * ringGain);
      }
    } else {
      const dotDist = sqrt(pdx * pdx + pdy * pdy);
      const dotCov = 1.0 - sstep(0.82, 0.82 + aa, dotDist);
      if (dotCov > 0) addC(L_GILDED, dotCov * 0.48 * ringGain);
    }

    const inVernier = (deg >= 200 && deg <= 255) || (deg >= 20 && deg <= 75);
    if (inVernier && r >= R_IN + 0.5 && r <= R_MID - 0.5) {
      addC(L_CYAN, tickCov(2.5, R_IN + 0.8, R_MID - 0.8, 0.19) * 0.15 * ringGain);
    }
  }

  if (r < R_IN - 2) {
    const ecR = sqrt((rx - (CX_REF + 18)) ** 2 + (ry - (CY_REF - 14)) ** 2);
    addC(L_CYAN, (1.0 - sstep(0.18, 0.18 + aa, abs(ecR - 126.0))) * 0.042 * ringGain);

    const mR = sqrt((rx - (CX_REF - 28)) ** 2 + (ry - (CY_REF + 10)) ** 2);
    addC(L_GILDED, (1.0 - sstep(0.16, 0.16 + aa, abs(mR - 134.0))) * 0.025 * ringGain);
  }

  if (extendH && abs(dx) > R_OUT + 15 && abs(dy) < 4.5) {
    const fade = sstep(R_OUT + 15, R_OUT + 28, abs(dx)) * (1.0 - sstep(REF_W * 0.60, REF_W * 0.69, abs(dx)));
    const hAxis = (1.0 - sstep(0.22, 0.22 + aa, abs(dy))) * fade;
    addC(L_CYAN, hAxis * 0.09 * ringGain);
    const nearest = round(abs(dx) / 14) * 14;
    const tCov = (1.0 - sstep(0.20, 0.20 + aa, abs(abs(dx) - nearest)))
      * (1.0 - sstep(2.2, 2.2 + aa, abs(dy))) * fade;
    addC(L_CYAN, tCov * 0.08 * ringGain);
  }
  if (extendV && dy < -(R_OUT + 15) && abs(dx) < 4.5) {
    const ady = abs(dy);
    const fade = sstep(R_OUT + 15, R_OUT + 28, ady) * (1.0 - sstep(REF_H * 0.72, REF_H * 0.90, ady));
    const vAxis = (1.0 - sstep(0.22, 0.22 + aa, abs(dx))) * fade;
    addC(L_CYAN, vAxis * 0.085 * ringGain);
  }

  return [er, eg, eb];
}

// ============================================================================
// 8. ANALYTIC CONTOUR SPARK RIBBON, COMET TAIL & HALATION RENDERER
// ============================================================================
function drawSparkCapsule(
  sparkR: Float32Array,
  sparkG: Float32Array,
  sparkB: Float32Array,
  w: number,
  h: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rA: number,
  rB: number,
  crA: number,
  cgA: number,
  cbA: number,
  crB: number,
  cgB: number,
  cbB: number,
  auraScale: number,
  sheathStrength = 0.24,
  strokeTag?: { readonly id: number; readonly ids: Uint16Array; readonly maxW: Float32Array },
): void {
  const rMax = max(rA, rB) * auraScale + 1.2;
  const x0 = max(0, floor(min(ax, bx) - rMax));
  const x1 = min(w - 1, ceil(max(ax, bx) + rMax));
  const y0 = max(0, floor(min(ay, by) - rMax));
  const y1 = min(h - 1, ceil(max(ay, by) + rMax));
  if (x0 > x1 || y0 > y1) return;

  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;

  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const t = l2 > 1e-8 ? cl01(((px - ax) * dx + (py - ay) * dy) / l2) : 0;
      const cx = ax + dx * t;
      const cy = ay + dy * t;
      const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      const rad = mix(rA, rB, t);
      const auraR = rad * auraScale;
      if (d2 > (auraR + 1.0) * (auraR + 1.0)) continue;

      const d = sqrt(d2);
      const core = 1.0 - sstep(rad * 0.45, rad + 0.55, d);
      const sheath = exp(-d2 / (2.0 * max(0.32, auraR * 0.44) ** 2)) * sheathStrength;
      const wgt = core + sheath;
      if (wgt <= 1e-4) continue;

      const k = row + x;
      let delta = wgt;
      if (strokeTag) {
        if (strokeTag.ids[k] === strokeTag.id) {
          if (wgt <= strokeTag.maxW[k]) continue;
          delta = wgt - strokeTag.maxW[k];
          strokeTag.maxW[k] = wgt;
        } else {
          strokeTag.ids[k] = strokeTag.id;
          strokeTag.maxW[k] = wgt;
        }
      }
      sparkR[k] += mix(crA, crB, t) * delta;
      sparkG[k] += mix(cgA, cgB, t) * delta;
      sparkB[k] += mix(cbA, cbB, t) * delta;
    }
  }
}

function drawDiffractionGlint(
  sparkR: Float32Array,
  sparkG: Float32Array,
  sparkB: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  armLenPx: number,
  intensity: number,
  angleRad: number,
): void {
  const rad = ceil(armLenPx + 2);
  const x0 = max(0, floor(cx - rad));
  const x1 = min(w - 1, ceil(cx + rad));
  const y0 = max(0, floor(cy - rad));
  const y1 = min(h - 1, ceil(cy + rad));
  if (x0 > x1 || y0 > y1) return;

  const ca = cos(angleRad), sa = sin(angleRad);
  const invLen = 1 / max(1, armLenPx);
  const thick = max(0.48, armLenPx * 0.048);

  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const u = dx * ca + dy * sa;
      const v = -dx * sa + dy * ca;
      const au = abs(u), av = abs(v);

      const s1 = exp(-au * invLen * 2.8) * exp(-(av * av) / (2 * thick * thick));
      const s2 = exp(-av * invLen * 2.8) * exp(-(au * au) / (2 * thick * thick));
      const u2 = (u + v) * 0.7071, v2 = (v - u) * 0.7071;
      const s3 = 0.24 * exp(-abs(u2) * invLen * 4.5) * exp(-(v2 * v2) / (2 * thick * thick));
      const s4 = 0.24 * exp(-abs(v2) * invLen * 4.5) * exp(-(u2 * u2) / (2 * thick * thick));

      const g = (s1 + s2 + s3 + s4) * intensity;
      if (g <= 1e-4) continue;
      const k = row + x;
      sparkR[k] += g * 1.18;
      sparkG[k] += g * 0.96;
      sparkB[k] += g * 0.58;
    }
  }
}

function blurChannel(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const rad = max(1, ceil(sigma * 2.5));
  const kern = new Float32Array(rad * 2 + 1);
  let ksum = 0;
  for (let i = -rad; i <= rad; i++) {
    const v = exp(-(i * i) / (2 * sigma * sigma));
    kern[i + rad] = v;
    ksum += v;
  }
  for (let i = 0; i < kern.length; i++) kern[i] /= ksum;

  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i;
        acc += src[row + xx] * kern[i + rad];
      }
      tmp[row + x] = acc;
    }
  }

  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i;
        acc += tmp[yy * w + x] * kern[i + rad];
      }
      dst[row + x] = acc;
    }
  }
  return dst;
}

// ============================================================================
// 9. MAIN V14 RENDER PIPELINE
// ============================================================================
/** Raw RGBA8 hero frame (`width * height * 4`) honoring full `ShowcaseRenderOptions`. */
export function renderF32Rgba(
  width: number,
  height: number,
  opts: ShowcaseRenderOptions = {},
): Uint8Array {
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
    throw new Error(`renderF32Rgba: invalid size ${width}x${height}`);
  }

  const peel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && peel === 'print';
  const view = showcaseView(width, height, opts, REF_W, REF_H);
  const pxPerRef = 1 / view.s;

  const bassBoost = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyBoost = cl01(opts.audioEnergy?.body ?? 0);
  const transientBoost = cl01(opts.audioEnergy?.transient ?? 0);
  const extendH = width / height > 1.45;
  const extendV = height / width > 1.05;

  // 2x2 supersampling on standard / peel resolutions; crisp fast 1x on high-res 960x720+
  const SS = width <= 560 && height <= 560 ? 2 : 1;
  const invSS = 1 / (SS * SS);
  const nPx = width * height;
  const out = new Uint8Array(nPx * 4);

  const linR = new Float32Array(nPx);
  const linG = new Float32Array(nPx);
  const linB = new Float32Array(nPx);
  const bustCov = new Float32Array(nPx);

  // Subtle carved marble micro-grain normal perturbation
  const marbleNormal = (px: number, py: number, pz: number, nx: number, ny: number, nz: number, amp: number): V3 => {
    const n1 = fbm3(px * 16.0 + 1.7, py * 16.0 + 3.1, pz * 16.0 + 5.3) - 0.5;
    const n2 = fbm3(px * 16.0 + 9.4, py * 16.0 + 6.2, pz * 16.0 + 2.8) - 0.5;
    const n3 = fbm3(px * 16.0 + 4.8, py * 16.0 + 11.7, pz * 16.0 + 8.1) - 0.5;
    return unit3(nx + n1 * amp, ny + n2 * amp, nz + n3 * amp);
  };

  // Base Tone albedo helper (never uses legacy term)
  const baseToneOf = (m: number, px: number, py: number, pz: number): V3 => {
    const vein = (fbm3(px * 5.2, py * 5.2, pz * 5.2) - 0.5) * 0.06;
    if (m === M_SKIN) return [cl01(0.84 + vein), cl01(0.85 + vein), cl01(0.89 + vein)];
    if (m === M_HAIR) return [cl01(0.68 + vein), cl01(0.70 + vein), cl01(0.76 + vein)];
    if (m === M_SOCLE) return [cl01(0.36 + vein), cl01(0.38 + vein), cl01(0.45 + vein)];
    return [cl01(0.22 + vein), cl01(0.24 + vein), cl01(0.31 + vein)];
  };

  // Step A: Raymarch unified 3D SDF bust + astrolabe background
  for (let py = 0; py < height; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const row = py * width;
    for (let px = 0; px < width; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const idx = row + px;

      const fdx = (rx - FOCUS_X_REF) / 122;
      const fdy = (ry - (FOCUS_Y_REF + 30)) / 145;
      const bgGlow = exp(-(fdx * fdx + fdy * fdy) * 1.55) * (0.011 + bassBoost * 0.006);
      const bgR = L_BG[0] + bgGlow * 0.16;
      const bgG = L_BG[1] + bgGlow * 0.44;
      const bgB = L_BG[2] + bgGlow * 0.78;

      const [ringR, ringG, ringB] = evalAstrolabeRing(rx, ry, view.s, bassBoost, extendH, extendV);

      let sumR = 0, sumG = 0, sumB = 0;
      let cov = 0;

      for (let sy = 0; sy < SS; sy++) {
        const sry = view.oy + (py + (sy + 0.5) / SS) * view.s;
        const wyTarget = CAM_Y + (CY_REF - sry) * WORLD_PER_REF;
        for (let sx = 0; sx < SS; sx++) {
          const srx = view.ox + (px + (sx + 0.5) / SS) * view.s;
          const wxTarget = (srx - CX_REF) * WORLD_PER_REF;
          const [rdx, rdy, rdz] = unit3(wxTarget, wyTarget - CAM_Y, -CAM_Z);

          const hitBox = intersectBustAABB(0, CAM_Y, CAM_Z, rdx, rdy, rdz);
          let hitM = M_BG;
          let hitT = 0;

          if (hitBox) {
            let t = hitBox[0];
            const tMax = hitBox[1];
            for (let st = 0; st < 64; st++) {
              const pxx = rdx * t, pyy = CAM_Y + rdy * t, pzz = CAM_Z + rdz * t;
              const res = evalSceneSDF(pxx, pyy, pzz);
              if (res.d < 0.00085) {
                hitM = res.mat;
                hitT = t;
                break;
              }
              t += res.d * 0.92;
              if (t > tMax) break;
            }
          }

          if (!hitM) {
            if (peel === 'print') {
              sumR += bgR + ringR;
              sumG += bgG + ringG;
              sumB += bgB + ringB;
            } else {
              const kA = peel === 'geometry' ? 0.85 : peel === 'base_tone' ? 0.45 : 0.0;
              sumR += C_BG[0] / 255 + powPos(ringR, 1 / 2.2) * kA;
              sumG += C_BG[1] / 255 + powPos(ringG, 1 / 2.2) * kA;
              sumB += C_BG[2] / 255 + powPos(ringB, 1 / 2.2) * kA;
            }
            continue;
          }

          cov++;
          const wpx = rdx * hitT;
          const wpy = CAM_Y + rdy * hitT;
          const wpz = CAM_Z + rdz * hitT;
          const [gnx, gny, gnz] = calcNormal(wpx, wpy, wpz);

          if (peel === 'base_tone') {
            const [br, bg, bb] = baseToneOf(hitM, wpx, wpy, wpz);
            sumR += br; sumG += bg; sumB += bb;
            continue;
          }

          const aoTot = calcAO(wpx, wpy, wpz, gnx, gny, gnz);

          if (peel === 'normals_shadow') {
            const shd = 0.34 + 0.66 * aoTot;
            sumR += (gnx * 0.5 + 0.5) * shd;
            sumG += (gny * 0.5 + 0.5) * shd;
            sumB += (gnz * 0.5 + 0.5) * shd;
            continue;
          }

          if (peel === 'geometry') {
            const ndl = max(0, dot3(gnx, gny, gnz, L_KEY[0], L_KEY[1], L_KEY[2]));
            const nfill = max(0, dot3(gnx, gny, gnz, L_FILL[0], L_FILL[1], L_FILL[2]));
            const ndv = max(0, dot3(gnx, gny, gnz, L_VIEW[0], L_VIEW[1], L_VIEW[2]));
            const rim = powPos(1 - ndv, 3.0) * 0.20;
            const spec = powPos(max(0, dot3(gnx, gny, gnz, H_KEY[0], H_KEY[1], H_KEY[2])), 28) * 0.14;
            const clay = (0.10 + 0.66 * ndl + 0.14 * nfill) * aoTot + rim + spec;
            sumR += clay * 0.96;
            sumG += clay * 0.97;
            sumB += clay * 1.00;
            continue;
          }

          // FULL `print` PASS SHADING
          const [nx, ny, nz] = marbleNormal(wpx, wpy, wpz, gnx, gny, gnz, hitM === M_SKIN ? 0.045 : 0.075);
          const [reveal, wave] = evalRadialReveal(srx, sry, bassBoost);

          // Real soft raymarched shadow (lifted gently by atelier bounce so neck cast shadow is natural, never black void!)
          const rawShad = calcSoftShadow(wpx + gnx * 0.005, wpy + gny * 0.005, wpz + gnz * 0.005, 5.8, 1.35);
          const shad = mix(0.28, 1.0, rawShad);

          // Silky honed Carrara / dark-obsidian marble micro-clouding (subtle mineral depth, zero topo rings)
          const warp = fbm3(wpx * 2.4 + 4.3, wpy * 2.4 + 1.1, wpz * 2.4 + 2.7);
          const v1 = 1 - abs(sin(2.8 * wpx + 2.0 * wpy + 1.6 * wpz + 3.8 * warp));
          const cloud = 0.965 + 0.055 * (fbm3(wpx * 5.2, wpy * 5.2, wpz * 5.2) - 0.5);
          const veinMod = cloud * (1.0 - 0.042 * powPos(v1, 8));

          const ndlRaw = dot3(nx, ny, nz, L_KEY[0], L_KEY[1], L_KEY[2]);
          const ndl = max(0, ndlRaw);
          const nfill = max(0, dot3(nx, ny, nz, L_FILL[0], L_FILL[1], L_FILL[2]));
          const ndv = max(0, dot3(nx, ny, nz, L_VIEW[0], L_VIEW[1], L_VIEW[2]));
          const nrim = max(0, dot3(nx, ny, nz, L_RIM[0], L_RIM[1], L_RIM[2]));
          const fresnel = powPos(1.0 - ndv, 2.85);
          const specKey = powPos(max(0, dot3(nx, ny, nz, H_KEY[0], H_KEY[1], H_KEY[2])), hitM === M_PLINTH ? 48 : 34) * shad;
          const specRim = powPos(max(0, dot3(nx, ny, nz, H_RIM[0], H_RIM[1], H_RIM[2])), 26);

          // 1. Revealed chiaroscuro silver-marble (face, hair locks, neck tendons & upper clavicles!)
          const keyTerm = powPos(cl01((ndlRaw + 0.10) / 1.10), 1.24) * shad;
          const aoSculpt = powPos(aoTot, 1.15);
          const matBright = hitM === M_SKIN ? 1.02 : hitM === M_HAIR ? 0.86 : hitM === M_SOCLE ? 0.70 : 0.56;
          const tone = cl01(
            (0.055 + 0.82 * keyTerm + 0.11 * nfill) * aoSculpt * veinMod * matBright
            + specKey * 0.25 * aoTot,
          );
          const [mr, mg, mb] = sampleChiaroscuroRamp(tone);

          // Dichromatic sculptural luxury accents (cool cyan terminator/rim + warm gilded key crests)
          const terminator = sstep(-0.10, 0.24, ndlRaw) * (1.0 - sstep(0.20, 0.58, ndlRaw));
          const cyanKiss = (terminator * 0.30 + fresnel * 0.34 + (hitM === M_HAIR ? 0.12 : 0)) * (0.38 + 0.62 * aoTot);
          const goldKiss = (powPos(ndl, 2.1) * shad * 0.24 + specKey * 0.48) * aoTot * (hitM === M_SKIN ? 1.0 : 0.72);

          const revR = mr * (1 - cyanKiss * 0.36) + L_CYAN[0] * cyanKiss * 0.34 + L_SPARK[0] * goldKiss * 0.62;
          const revG = mg * (1 - cyanKiss * 0.15) + L_CYAN[1] * cyanKiss * 0.44 + L_SPARK[1] * goldKiss * 0.52;
          const revB = mb * (1 - cyanKiss * 0.12) + L_CYAN[2] * cyanKiss * 0.42 + L_GILDED[2] * goldKiss * 0.26;

          // 2. Deep Nero-Marquina obsidian-slate state beyond the reveal front (shoulders, socle, plinth)
          const obsKey = powPos(ndl, 1.45) * shad * 0.32 * aoSculpt * veinMod;
          const rimFactor = hitM === M_PLINTH ? 0.14 : hitM === M_SOCLE ? 0.24 : 0.30;
          const obsRim = fresnel * (0.24 + 0.76 * nrim) * aoTot * rimFactor;
          const darkScale = hitM === M_PLINTH ? 0.60 : hitM === M_SOCLE ? 0.78 : 0.90;

          const obsR = (L_BG[0] * 1.05 + L_CH0[0] * 0.62 + L_CH1[0] * (obsKey * 1.85 + nfill * 0.12 * aoTot) + L_CYAN[0] * obsRim + L_SPARK[0] * specRim * (hitM === M_PLINTH ? 0.04 : 0.09)) * darkScale;
          const obsG = (L_BG[1] * 1.05 + L_CH0[1] * 0.66 + L_CH1[1] * (obsKey * 1.90 + nfill * 0.13 * aoTot) + L_CYAN[1] * obsRim * 1.24 + L_SPARK[1] * specRim * (hitM === M_PLINTH ? 0.035 : 0.08)) * darkScale;
          const obsB = (L_BG[2] * 1.12 + L_CH0[2] * 0.76 + L_CH1[2] * (obsKey * 2.08 + nfill * 0.15 * aoTot) + L_CYAN[2] * obsRim * 1.24 + L_GILDED[2] * specRim * 0.04) * darkScale;

          let sr = mix(obsR, revR, reveal);
          let sg = mix(obsG, revG, reveal);
          let sb = mix(obsB, revB, reveal);

          // Restrained ionized cyan-gold crest strictly on proud grazing planes along the reveal wave
          const frontGlow = wave * (0.04 + 0.18 * fresnel + 0.12 * specKey) * aoTot * (1.0 + bodyBoost * 0.35);
          sr += (L_CYAN[0] * 0.48 + L_SPARK[0] * 0.52) * frontGlow;
          sg += (L_CYAN[1] * 0.62 + L_SPARK[1] * 0.38) * frontGlow;
          sb += (L_CYAN[2] * 0.64 + L_GILDED[2] * 0.18) * frontGlow;

          sumR += sr;
          sumG += sg;
          sumB += sb;
        }
      }

      bustCov[idx] = cov * invSS;
      linR[idx] = sumR * invSS;
      linG[idx] = sumG * invSS;
      linB[idx] = sumB * invSS;
    }
  }

  // Handle non-print Glass-Box pass peels (`base_tone`, `normals_shadow`, `geometry`)
  if (peel !== 'print') {
    if (peel === 'geometry') {
      const atlas = getContourAtlas();
      const sR = new Float32Array(nPx);
      const sG = new Float32Array(nPx);
      const sB = new Float32Array(nPx);
      const strokeIds = new Uint16Array(nPx);
      const strokeMaxW = new Float32Array(nPx);
      let nextId = 1;
      const toPxX = (rx: number): number => (rx - view.ox) * pxPerRef;
      const toPxY = (ry: number): number => (ry - view.oy) * pxPerRef;
      const radPx = max(0.45, 0.45 * pxPerRef);
      for (const rb of atlas.ribbons) {
        const tag = { id: nextId++, ids: strokeIds, maxW: strokeMaxW };
        const nPts = rb.pts.length / 2;
        for (let i = 1; i < nPts; i++) {
          drawSparkCapsule(
            sR, sG, sB, width, height,
            toPxX(rb.pts[(i - 1) * 2]), toPxY(rb.pts[(i - 1) * 2 + 1]),
            toPxX(rb.pts[i * 2]), toPxY(rb.pts[i * 2 + 1]),
            radPx, radPx,
            0.22, 0.90, 0.84,
            0.22, 0.90, 0.84,
            1.35, 0.14,
            tag,
          );
        }
      }
      for (let i = 0; i < nPx; i++) {
        linR[i] = cl01(linR[i] + sR[i] * 0.62);
        linG[i] = cl01(linG[i] + sG[i] * 0.62);
        linB[i] = cl01(linB[i] + sB[i] * 0.62);
      }
    }
    for (let i = 0; i < nPx; i++) {
      const o = i * 4;
      out[o] = round(cl01(linR[i]) * 255);
      out[o + 1] = round(cl01(linG[i]) * 255);
      out[o + 2] = round(cl01(linB[i]) * 255);
      out[o + 3] = 255;
    }
    return out;
  }

  // Step B: Needle-sharp cyan contour ribbons, incandescent gold comet tails & micro-embers
  const sparkR = new Float32Array(nPx);
  const sparkG = new Float32Array(nPx);
  const sparkB = new Float32Array(nPx);

  const atlas = getContourAtlas();
  const toPxX = (rx: number): number => (rx - view.ox) * pxPerRef;
  const toPxY = (ry: number): number => (ry - view.oy) * pxPerRef;

  const ribbonIntensityBoost = 1.0 + bodyBoost * 0.30;
  const sparkIntensityBoost = 1.0 + transientBoost * 0.35;

  const strokeIds = new Uint16Array(nPx);
  const strokeMaxW = new Float32Array(nPx);
  let nextStrokeId = 1;

  // B1. Smooth Cyan Etched Contour Ribbons (#3CECD8) with joint-overlap suppression
  for (let i = 0; i < atlas.ribbons.length; i++) {
    const rb = atlas.ribbons[i];
    const nPts = rb.pts.length / 2;
    const tag = { id: nextStrokeId++, ids: strokeIds, maxW: strokeMaxW };
    const baseRad = (
      rb.kind === 'silhouette' ? 0.52
      : rb.kind === 'hair_ridge' ? 0.44
      : rb.kind === 'socle' ? 0.48
      : rb.kind === 'plinth' ? 0.42
      : 0.40
    ) * pxPerRef;

    for (let j = 1; j < nPts; j++) {
      const x0r = rb.pts[(j - 1) * 2], y0r = rb.pts[(j - 1) * 2 + 1];
      const x1r = rb.pts[j * 2], y1r = rb.pts[j * 2 + 1];
      const mx = 0.5 * (x0r + x1r), my = 0.5 * (y0r + y1r);
      const [rev, wave] = evalRadialReveal(mx, my, bassBoost);

      const faceAtten = rb.kind === 'silhouette'
        ? mix(0.94, 0.56, rev)
        : rb.kind === 'hair_ridge'
          ? mix(0.94, 0.48, rev)
          : rb.kind === 'socle'
            ? mix(0.90, 0.52, rev)
            : rb.kind === 'plinth'
              ? 0.68 * (1.0 - sstep(340, 490, my) * 0.55)
              : mix(0.80, 0.18, rev);

      const endFade0 = cl01(rb.cum[j - 1] / 9.0) * cl01((rb.length - rb.cum[j - 1]) / 9.0);
      const endFade1 = cl01(rb.cum[j] / 9.0) * cl01((rb.length - rb.cum[j]) / 9.0);
      const g0 = rb.weight * faceAtten * (0.20 + 0.80 * endFade0) * (0.68 + 0.45 * wave) * ribbonIntensityBoost;
      const g1 = rb.weight * faceAtten * (0.20 + 0.80 * endFade1) * (0.68 + 0.45 * wave) * ribbonIntensityBoost;

      const warmMix = wave * 0.34;
      const cr = mix(L_CYAN[0], L_SPARK[0], warmMix);
      const cg = mix(L_CYAN[1], L_SPARK[1], warmMix);
      const cb = mix(L_CYAN[2], L_SPARK[2], warmMix);

      drawSparkCapsule(
        sparkR, sparkG, sparkB, width, height,
        toPxX(x0r), toPxY(y0r), toPxX(x1r), toPxY(y1r),
        max(0.38, baseRad), max(0.38, baseRad),
        cr * g0, cg * g0, cb * g0,
        cr * g1, cg * g1, cb * g1,
        1.65, 0.18,
        tag,
      );
    }
  }

  // B2. Kinetic Incandescent Comet Sparks (#FFFDF6 -> #FFE296 -> #F2BD3F -> #3CECD8)
  for (const cm of atlas.comets) {
    const rb = atlas.ribbons[cm.ribbonIdx];
    const tailTag = { id: nextStrokeId++, ids: strokeIds, maxW: strokeMaxW };
    const tailLen = cm.tailLen * (1.0 + transientBoost * 0.22);
    const sStart = max(0, cm.headS - tailLen);
    const steps = max(8, ceil(tailLen / 1.9));
    const bright = cm.intensity * sparkIntensityBoost * 1.18;

    let prevX = 0, prevY = 0;
    let prevR = 0, prevCR = 0, prevCG = 0, prevCB = 0;

    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const arcS = mix(sStart, cm.headS, u);
      const [rx, ry] = sampleRibbon(rb, arcS);
      const px = toPxX(rx);
      const py = toPxY(ry);

      let tr: number, tg: number, tb: number;
      if (u < 0.38) {
        const k = u / 0.38;
        tr = mix(L_CYAN[0], L_GILDED[0], k);
        tg = mix(L_CYAN[1], L_GILDED[1], k);
        tb = mix(L_CYAN[2], L_GILDED[2], k);
      } else if (u < 0.78) {
        const k = (u - 0.38) / 0.40;
        tr = mix(L_GILDED[0], L_SPARK[0], k);
        tg = mix(L_GILDED[1], L_SPARK[1], k);
        tb = mix(L_GILDED[2], L_SPARK[2], k);
      } else {
        const k = (u - 0.78) / 0.22;
        tr = mix(L_SPARK[0], 1.65, k);
        tg = mix(L_SPARK[1], 1.50, k);
        tb = mix(L_SPARK[2], 1.14, k);
      }

      const env = powPos(u, 1.65) * bright;
      const radPx = max(0.38, cm.headR * (0.24 + 0.76 * powPos(u, 1.40)) * pxPerRef);

      if (s > 0) {
        drawSparkCapsule(
          sparkR, sparkG, sparkB, width, height,
          prevX, prevY, px, py,
          prevR, radPx,
          prevCR, prevCG, prevCB,
          tr * env, tg * env, tb * env,
          1.85, 0.22,
          tailTag,
        );
      }
      prevX = px; prevY = py; prevR = radPx;
      prevCR = tr * env; prevCG = tg * env; prevCB = tb * env;
    }

    const [hxR, hyR, tx, ty] = sampleRibbon(rb, cm.headS);
    const hx = toPxX(hxR);
    const hy = toPxY(hyR);
    const headRadPx = max(0.62, cm.headR * 1.05 * pxPerRef);
    drawSparkCapsule(
      sparkR, sparkG, sparkB, width, height,
      hx - tx * headRadPx * 0.50, hy - ty * headRadPx * 0.50,
      hx + tx * headRadPx * 0.25, hy + ty * headRadPx * 0.25,
      headRadPx * 0.78, headRadPx * 0.90,
      1.75 * bright, 1.48 * bright, 0.94 * bright,
      2.35 * bright, 2.05 * bright, 1.42 * bright,
      2.0, 0.24,
    );

    if (cm.heroGlint) {
      drawDiffractionGlint(
        sparkR, sparkG, sparkB, width, height,
        hx, hy,
        (6.8 + cm.intensity * 3.2) * pxPerRef,
        0.54 * bright,
        0.24 + (cm.ribbonIdx % 5) * 0.14,
      );
    }
  }

  // B3. Restrained Tangential Micro-Ember Streaks
  for (const emb of atlas.embers) {
    const radPx = max(0.36, emb.radius * pxPerRef);
    const b = emb.brightness * sparkIntensityBoost;
    drawSparkCapsule(
      sparkR, sparkG, sparkB, width, height,
      toPxX(emb.x0), toPxY(emb.y0), toPxX(emb.x1), toPxY(emb.y1),
      radPx, radPx * 0.50,
      L_SPARK[0] * b * 1.25, L_SPARK[1] * b * 1.02, L_SPARK[2] * b * 0.62,
      L_GILDED[0] * b * 0.30, L_GILDED[1] * b * 0.22, L_GILDED[2] * b * 0.10,
      1.5, 0.15,
    );
  }

  // Step C: Controlled Spark-Only Dual-Radius Optical Halation
  const hotR = new Float32Array(nPx);
  const hotG = new Float32Array(nPx);
  const hotB = new Float32Array(nPx);
  for (let i = 0; i < nPx; i++) {
    const luma = 0.299 * sparkR[i] + 0.587 * sparkG[i] + 0.114 * sparkB[i];
    const gate = sstep(0.58, 1.45, luma);
    hotR[i] = sparkR[i] * gate;
    hotG[i] = sparkG[i] * gate;
    hotB[i] = sparkB[i] * gate;
  }

  const sigTight = max(0.9, 1.75 * pxPerRef);
  const sigWide = max(2.4, 7.2 * pxPerRef);

  const tightR = blurChannel(sparkR, width, height, sigTight);
  const tightG = blurChannel(sparkG, width, height, sigTight);
  const tightB = blurChannel(sparkB, width, height, sigTight);

  const wideR = blurChannel(hotR, width, height, sigWide);
  const wideG = blurChannel(hotG, width, height, sigWide);
  const wideB = blurChannel(hotB, width, height, sigWide);

  // Step D: Composite linear HDR + controlled spark halation + subtle local marble bounce
  const filmic = (v: number): number => {
    const x = max(0, v);
    return (x * (2.48 * x + 0.035)) / (x * (2.38 * x + 0.68) + 0.055);
  };

  for (let py = 0; py < height; py++) {
    const row = py * width;
    const bRow = (py & 3) * 4;
    for (let px = 0; px < width; px++) {
      const i = row + px;
      const cov = bustCov[i];
      const bounce = cov * 0.10;

      const rLin =
        linR[i]
        + sparkR[i] * 0.88
        + tightR[i] * (0.20 + bounce * 0.45)
        + wideR[i] * (0.18 + bounce * 0.65);
      const gLin =
        linG[i]
        + sparkG[i] * 0.88
        + tightG[i] * (0.21 + bounce * 0.45)
        + wideG[i] * (0.16 + bounce * 0.60);
      const bLin =
        linB[i]
        + sparkB[i] * 0.88
        + tightB[i] * (0.20 + bounce * 0.45)
        + wideB[i] * (0.14 + bounce * 0.52);

      const dither = BAYER4[bRow + (px & 3)] * (0.80 / 255);
      const sr = cl01(powPos(filmic(rLin), 1 / 2.2) + dither);
      const sg = cl01(powPos(filmic(gLin), 1 / 2.2) + dither);
      const sb = cl01(powPos(filmic(bLin), 1 / 2.2) + dither);

      const o = i * 4;
      out[o] = round(sr * 255);
      out[o + 1] = round(sg * 255);
      out[o + 2] = round(sb * 255);
      out[o + 3] = 255;
    }
  }

  // Step E: Post-optics crisp `F32 // SPARK-CONTOUR` grotesk stamp (suppressed when `hud === false`)
  if (showHud) {
    const cap = max(6, round(min(width, height) * 0.022));
    const tx = round(cap * 1.9);
    const ty = height - round(cap * 2.8);
    drawGroteskTextRgba(out, width, height, tx + 1, ty + 1, 'F32 // SPARK-CONTOUR', C_BG, {
      capHeightPx: cap,
      opacity: 0.72,
    });
    drawGroteskTextRgba(out, width, height, tx, ty, 'F32 // SPARK-CONTOUR', C_STAMP, {
      capHeightPx: cap,
      opacity: 0.96,
    });
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'F32',
  id: 'spark_contour_mythic',
  title: 'Spark-Traced Mythic Contour & Radial Shimmer',
  subject: 'Sculpted founder atelier bust mid-reveal: glowing cyan and gold comet sparks racing along wavy curtain-hair and cheekbone ridges with radial chiaroscuro bloom and engraved astronomical degree ring',
  render: (width = 640, height = 480, opts?: ShowcaseRenderOptions): Uint8Array =>
    renderF32Rgba(width, height, opts),
};

/** PNG bytes of the hero frame. */
export const renderF32Png = (
  width = 640,
  height = 480,
  opts?: ShowcaseRenderOptions,
): Uint8Array => encodePng(width, height, renderF32Rgba(width, height, opts));
