// F28 // DREAM-PORTAL: "Sunlit Dreamscape Portal & Cast Shadow" (v14 Visual Art Overhaul).
// Research-driven Mediterranean metaphysical surrealist architectural print built on a pure
// deterministic 3D SDF raymarcher with a commanding elevated oblique 3/4 architectural camera
// (28.8 deg yaw, -13.5 deg downward pitch, optical tilt-shift horizon framing) so every wall,
// arch, tower, staircase, and pool displays bold 3-plane 3D volume and dramatic diagonal depth:
//   - Complementary Mediterranean Color Harmony:
//       * Deep velvety cypress-teal / verdigris portal monolith (#1F524E / #112F33) angled obliquely
//         in 3D space to expose its thick curved inner keyhole barrel and frame the glowing warm
//         apricot sky, matte coral sun, and turquoise sea with simultaneous color contrast.
//       * Sun-bleached dusty rose & salmon terracotta (#EEAB97 / #D67B62 / #823E36) stepped left
//         colonnade pavilion plunging boldly on a foreground diagonal, paired with a stepped
//         three-plane right labyrinth tower carved with a deep arched portal niche.
//       * Luminous turquoise-cerulean infinity reflecting pool & horizon sea (#269EB8 / #358AC8)
//         viewed from above in crisp diagonal 3D perspective, showing crystal submerged shallow steps,
//         dreamy inverted mirror reflections of the oblique keyhole and figure, quiet graphic ripple
//         lines, a cantilevered sunlit cream contemplation pier, and a vivid cobalt gooseneck ladder.
//       * Radiant saffron-ochre gold (#F2B844) impossible floating staircase slicing diagonally
//         across the right courtyard into open sea and sky, casting razor-sharp indigo-plum (#251828)
//         sawtooth umbra across the sunlit apricot plaza (#F0C7A2) and chalky cream (#FBEED6) coping.
//   - Matte Pastel-Gouache & Cold-Press Mineral Paper Finish:
//       * Pure hue-true matte architectural planes (zero glossy CG plastic), crisp cut-paper cast
//         shadows, glowing coral sun with soft multi-radius halation, rhythmic stylized Mediterranean
//         sea swells, wavy coral glitter ribbon, minimalist sailboat, selective 4x edge AA, and
//         velvety multi-scale mineral paper granulation.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam (zoom/pan),
// audioEnergy reactivity, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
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
// 0. CONSTANTS, RESEARCHED F28 SURREALIST PALETTE & DETERMINISTIC MATH
// ============================================================================
const ID = 'dreamscape_sunlit_portal';
const REF_W = 480;
const REF_H = 360;
const CX_REF = REF_W * 0.5;
const CY_REF = 248.0;    // Architectural tilt-shift optical rise keeps true horizon at ~41% from top
const FOCAL_REF = 420.0; // Subtle telephoto architectural lens for monumental surrealist compression

// Researched Mediterranean metaphysical surrealist color harmony
const C_UMBRA: C3 = [0x25, 0x18, 0x28];       // #251828 deep indigo-plum cast umbra
const C_CYPRESS: C3 = [0x1f, 0x52, 0x4e];     // #1F524E deep cypress-teal keyhole monolith
const C_CYPRESS_DK: C3 = [0x11, 0x2f, 0x33];  // #112F33 deep verdigris inner barrel shadow
const C_SIENNA: C3 = [0x82, 0x3e, 0x36];      // #823E36 warm burnt-sienna rose shadow
const C_TERRACOTTA: C3 = [0xd6, 0x7b, 0x62];  // #D67B62 sunlit salmon terracotta
const C_BLUSH: C3 = [0xee, 0xab, 0x97];       // #EEAB97 sun-bleached dusty rose plaster
const C_OCHRE_GOLD: C3 = [0xf2, 0xb8, 0x44];  // #F2B844 radiant saffron-ochre gold stairs
const C_CREAM: C3 = [0xfb, 0xee, 0xd6];       // #FBEED6 chalky sunlit stucco cream
const C_APRICOT: C3 = [0xf0, 0xc7, 0xa2];     // #F0C7A2 luminous sunlit apricot sand & sky
const C_TURQUOISE: C3 = [0x26, 0x9e, 0xb8];   // #269EB8 luminous turquoise-cerulean pool & sea
const C_CERULEAN: C3 = [0x35, 0x8a, 0xc8];    // #358AC8 deep Mediterranean cerulean accent
const C_CORAL: C3 = [0xff, 0x5d, 0x42];       // #FF5D42 glowing matte coral-vermilion sun

const toNorm = (c: C3): V3 => [c[0] / 255, c[1] / 255, c[2] / 255];

const P_UMBRA = toNorm(C_UMBRA);
const P_CYPRESS = toNorm(C_CYPRESS);
const P_CYPRESS_DK = toNorm(C_CYPRESS_DK);
const P_SIENNA = toNorm(C_SIENNA);
const P_TERRACOTTA = toNorm(C_TERRACOTTA);
const P_BLUSH = toNorm(C_BLUSH);
const P_OCHRE_GOLD = toNorm(C_OCHRE_GOLD);
const P_CREAM = toNorm(C_CREAM);
const P_APRICOT = toNorm(C_APRICOT);
const P_TURQUOISE = toNorm(C_TURQUOISE);
const P_CERULEAN = toNorm(C_CERULEAN);
const P_CORAL = toNorm(C_CORAL);

// Luminous golden-hour apricot-peach sky anchors harmonized cleanly with sunlit apricot ground
const P_SKY_ZENITH: V3 = [0.935, 0.768, 0.630];
const P_SKY_MID: V3 = [0.955, 0.808, 0.668];
const P_SKY_HORIZON: V3 = [0.976, 0.864, 0.736];
const P_SEA_DEEP: V3 = [0.115, 0.465, 0.615];
const P_SEA_HAZE: V3 = [0.580, 0.835, 0.870];
const P_POOL_SHALLOW: V3 = [0.245, 0.725, 0.815];
const P_LADDER_BLUE: V3 = [0x26 / 255, 0x7e / 255, 0xdc / 255];

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const dot3 = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number =>
  ax * bx + ay * by + az * bz;
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

function hash2(ix: number, iy: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, seed: number): number {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

// ============================================================================
// 1. COMMANDING ELEVATED OBLIQUE 3/4 ARCHITECTURAL CAMERA & ORTHOGONAL WORLD
// ============================================================================
// Elevated right-front oblique 3/4 viewpoint (~28.8 deg yaw, -13.5 deg downward pitch)
// Pulled back cleanly so the soaring keyhole monolith, full diagonal pool & lowest gold steps breathe!
const EYE: V3 = [11.6, 8.05, -20.2];
const TARGET: V3 = [-0.45, 2.35, 2.1];
const CAM_FWD: V3 = unit3(TARGET[0] - EYE[0], TARGET[1] - EYE[1], TARGET[2] - EYE[2]);
const CAM_RIGHT: V3 = unit3(CAM_FWD[2], 0, -CAM_FWD[0]);
const CAM_UP: V3 = [
  CAM_FWD[1] * CAM_RIGHT[2] - CAM_FWD[2] * CAM_RIGHT[1],
  CAM_FWD[2] * CAM_RIGHT[0] - CAM_FWD[0] * CAM_RIGHT[2],
  CAM_FWD[0] * CAM_RIGHT[1] - CAM_FWD[1] * CAM_RIGHT[0],
];

// High-clarity late-afternoon Mediterranean sun from upper-right-front:
// Creates crisp 3-plane tonal separation on the right tower, lights the dusty-rose colonnade,
// and casts dramatic diagonal sawtooth, tower, figure & ladder umbra across the sunlit plaza!
const SUN_DIR: V3 = unit3(0.46, 0.58, -0.672);

// Glowing matte coral sun disc floating cleanly in the upper-left sky of the oblique keyhole oculus
const SKY_SUN_DIR: V3 = unit3(-0.422, 0.068, 0.9040);
const SKY_SUN_COS_INNER = cos(0.0365);
const SKY_SUN_COS_EDGE = cos(0.0385);

// Orthogonal 3D World Anchors (true 90-degree architectural grid viewed at a dramatic 28.8 deg oblique!)
const PORTAL_CX = 0.0;
const PORTAL_CZ = 2.85;

// Flush Turquoise-Cerulean Infinity Pool (orthogonal XZ rectangle viewed in crisp diagonal 3D!)
const POOL_X0 = -4.25;
const POOL_X1 = 2.45;
const POOL_Z0 = -6.15;
const POOL_Z1 = 1.65; // Reaches flush right up to the foot of the colossal cypress-teal portal!
const POOL_WATER_Y = -0.10;
const TERRACE_EDGE_Z = 7.2;

// Solitary tiny silhouetted threshold figure standing on the sunlit cream contemplation pier
const FIG_X = 0.15;
const FIG_Z = 0.25;

// Audio-reactive modulation state
let AUDIO_SUB = 0;
let AUDIO_BODY = 0;
let AUDIO_TRANSIENT = 0;

// ============================================================================
// 2. MATERIAL IDS
// ============================================================================
const M_SKY = 0;
const M_SEA = 1;
const M_TERRACE = 2;       // Sunlit apricot sand courtyard
const M_PORTAL_TEAL = 3;   // Colossal deep cypress-teal keyhole monolith
const M_PORTAL_CAP = 4;    // Chalky stucco-cream architectural coping
const M_COLONNADE = 5;     // Sun-bleached dusty-rose stepped colonnade pavilion
const M_COLONNADE_TRIM = 6;// Chalky stucco-cream cornice, plinth & impost trim
const M_STAIR_TOP = 7;     // Radiant saffron-ochre gold floating staircase treads
const M_STAIR_SIDE = 8;    // Salmon terracotta stair risers & underside
const M_TOWER_ROSE = 9;    // Stepped 3-plane right salmon-terracotta labyrinth tower
const M_POOL_COPING = 10;  // Crisp sunlit cream pool coping & contemplation pier
const M_POOL_WATER = 11;   // Glassy turquoise-cerulean infinity pool
const M_LADDER = 12;       // Vivid cobalt-cerulean gooseneck pool ladder
const M_FIGURE = 13;       // Solitary deep indigo-plum silhouetted figure

// ============================================================================
// 3. SDF PRIMITIVES
// ============================================================================
function sdBox(x: number, y: number, z: number, bx: number, by: number, bz: number): number {
  const qx = abs(x) - bx;
  const qy = abs(y) - by;
  const qz = abs(z) - bz;
  return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0);
}

function sdRoundBox(
  x: number, y: number, z: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  return sdBox(x, y, z, bx - r, by - r, bz - r) - r;
}

function sdCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdTapCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

function sdBox2(x: number, y: number, bx: number, by: number): number {
  const qx = abs(x) - bx;
  const qy = abs(y) - by;
  return len2(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0);
}

/** 2D signed distance to the colossal sculptural keyhole cutout (negative inside opening). */
function sdKeyhole2D(lx: number, ly: number): number {
  // Huge sculptural circular oculus centered at y = 7.45, radius 3.45m
  const dCirc = len2(lx, ly - 7.45) - 3.45;
  // Tall clean doorway passage dropping smoothly down to the turquoise infinity water
  const t = cl01((ly - 0.0) / 5.2);
  const halfW = mix(1.75, 1.48, t);
  const dDoor = sdBox2(lx, ly - 2.65, halfW, 2.85);
  return smin(dCirc, dDoor, 0.28);
}

// ============================================================================
// 4. SCULPTED 3D ORTHOGONAL MEDITERRANEAN LABYRINTH SDF SCENE
// ============================================================================
let HIT_MAT = M_SKY;

/** Colossal Deep Cypress-Teal Keyhole Portal Monolith aligned along World X (full 28.8 deg oblique!). */
function mapPortal(px: number, py: number, pz: number, trackMat: boolean): number {
  const lx = px - PORTAL_CX;
  const lz = pz - PORTAL_CZ;
  const bdx = abs(lx) - 6.6;
  const bdy = abs(py - 6.6) - 7.0;
  const bdz = abs(lz) - 2.4;
  const dBound = len3(max(bdx, 0), max(bdy, 0), max(bdz, 0));
  if (dBound > 0.85) return dBound + 0.45;

  const kh = sdKeyhole2D(lx, py);

  // Monumental monolithic cypress-teal slab (width 11.2m, height 12.1m, deep 2.35m barrel!)
  const dSlab = sdRoundBox(lx, py - 6.05, lz, 5.60, 6.05, 1.18, 0.035);
  // Subtle modernist upper-left parapet step for asymmetric sculptural roofline
  const dStepL = sdRoundBox(lx + 3.85, py - 6.45, lz + 0.14, 1.75, 6.45, 1.02, 0.03);
  const dWall = min(dSlab, dStepL);
  const dPortalBody = max(dWall, -kh);

  // Crisp sunlit cream coping cap accentuating the receding oblique roof diagonal!
  const dCapMain = sdRoundBox(lx, py - 12.14, lz, 5.65, 0.085, 1.22, 0.018);
  const dCapStep = sdRoundBox(lx + 3.85, py - 12.94, lz + 0.14, 1.80, 0.085, 1.06, 0.018);
  const dTrim = min(dCapMain, dCapStep);

  if (dTrim < dPortalBody) {
    if (trackMat) HIT_MAT = M_PORTAL_CAP;
    return dTrim;
  }
  if (trackMat) HIT_MAT = M_PORTAL_TEAL;
  return dPortalBody;
}

/**
 * Sweeping Left Sun-Bleached Dusty-Rose Colonnade Pavilion running straight along World Z!
 * Viewed from our elevated right-front camera, it plunges dramatically diagonally across the left
 * third, showing BOTH its sunlit flat top roof plane AND its arched colonnade facade!
 */
function mapColonnade(px: number, py: number, pz: number, trackMat: boolean): number {
  const cx = -5.85;
  const cz = -5.2;
  const lx = px - cx;
  const lz = pz - cz;
  const bdx = abs(lx) - 2.4;
  const bdy = abs(py - 4.0) - 4.4;
  const bdz = abs(lz) - 9.8;
  const dBound = len3(max(bdx, 0), max(bdy, 0), max(bdz, 0));
  if (dBound > 0.85) return dBound + 0.45;

  // Clean sunlit plinth deck running cleanly along the arcade base
  const dPlinth = sdRoundBox(lx - 0.15, py - 0.24, lz, 1.38, 0.24, 9.2, 0.02);

  // Stepped modernist dusty-rose arcade wall (height 5.55m -> lower than EYE.y = 7.55m so we see its sunlit roof!)
  const dWallLow = sdRoundBox(lx, py - 2.88, lz, 0.92, 2.68, 8.85, 0.028);
  // Stepped upper architectural wing tucked cleanly further back-left for layered labyrinth depth
  const dWallHigh = sdRoundBox(lx + 1.05, py - 3.65, lz - 1.8, 0.95, 3.45, 4.8, 0.028);
  const dWall = min(dWallLow, dWallHigh);

  // 5 tall serene Mediterranean vaulted arches carved cleanly through the dusty-rose arcade
  const bayPitch = 3.15;
  const bayIdx = cl(Math.round((lz - bayPitch * 0.5) / bayPitch), -3, 1);
  const bayZ = lz - (bayIdx + 0.5) * bayPitch;
  const dArchCirc = len2(bayZ, py - 3.18) - 1.04;
  const dArchRect = sdBox2(bayZ, py - 1.72, 1.04, 1.48);
  const dArcade = max(dWall, -min(dArchCirc, dArchRect));

  // Crisp flat chalky stucco-cream coping ledges crowning both stepped roof levels + pier impost bands
  const dCapLow = sdRoundBox(lx - 0.06, py - 5.62, lz, 1.08, 0.11, 8.98, 0.02);
  const dCapHigh = sdRoundBox(lx + 1.00, py - 7.16, lz - 1.8, 1.10, 0.11, 4.94, 0.02);
  const pierIdx = cl(Math.round(lz / bayPitch), -3, 2);
  const pierZ = lz - pierIdx * bayPitch;
  const dImpost = sdRoundBox(lx - 0.50, py - 3.20, pierZ, 0.52, 0.075, 0.58, 0.015);
  const dTrim = min(min(dCapLow, dCapHigh), min(dPlinth, dImpost));

  if (dTrim < dArcade) {
    if (trackMat) HIT_MAT = M_COLONNADE_TRIM;
    return dTrim;
  }
  if (trackMat) HIT_MAT = M_COLONNADE;
  return dArcade;
}

/**
 * Right 3-Plane Stepped Salmon-Terracotta Labyrinth Tower (showing sunlit roof, sunlit front face,
 * AND deep burnt-sienna shadowed left face!) + Impossible Cantilevered Saffron-Gold Staircase!
 */
function mapRightLabyrinth(px: number, py: number, pz: number, trackMat: boolean): number {
  const bdx = abs(px - 5.2) - 5.6;
  const bdy = abs(py - 5.2) - 5.8;
  const bdz = abs(pz + 1.8) - 7.4;
  const dBound = len3(max(bdx, 0), max(bdy, 0), max(bdz, 0));
  if (dBound > 0.85) return dBound + 0.45;

  // --- A. 3-Plane Stepped Salmon-Terracotta Tower at (7.35, y, 1.35) ---
  // Orthogonal to world axes so its -Z front face glows sunlit salmon-terracotta while its -X left
  // flank drops cleanly into rich burnt-sienna shadow AND its y=9.4 roof catches crisp sunlight!
  const tx = 7.35;
  const tz = 1.35;
  const lxT = px - tx;
  const lzT = pz - tz;

  const dMainTower = sdRoundBox(lxT, py - 4.75, lzT, 1.65, 4.75, 1.65, 0.03);
  // Deeply carved arched portal niche on the sunlit front face (-Z)
  const dNicheCirc = len2(lxT, py - 6.75) - 0.58;
  const dNicheRect = sdBox2(lxT, py - 5.55, 0.58, 1.22);
  const dNicheCut = max(min(dNicheCirc, dNicheRect), abs(lzT + 0.82) - 1.15);
  const dTower = max(dMainTower, -dNicheCut);
  const dTowerCap = sdRoundBox(lxT, py - 9.56, lzT, 1.71, 0.09, 1.71, 0.018);

  // --- B. Impossible Cantilevered Saffron-Gold Staircase ---
  // Ascends boldly across the lower-right courtyard from (1.95, 0.24, -6.95) diagonally up to a
  // cantilevered diving-board belvedere landing floating dramatically in front of the right tower!
  let dStairTop = 1e6;
  let dStairSide = 1e6;
  const steps = 11;
  const x0 = 1.95;
  const y0 = 0.24;
  const z0 = -6.95;
  const dxStep = 0.44;
  const dyStep = 0.34;
  const dzStep = 0.24;

  const est = cl(Math.round(((py - y0) / dyStep + (px - x0) / dxStep) * 0.5), 0, steps - 1);
  const iMin = max(0, est - 2);
  const iMax = min(steps - 1, est + 2);
  for (let i = iMin; i <= iMax; i++) {
    const sx = x0 + i * dxStep;
    const sy = y0 + i * dyStep;
    const sz = z0 + i * dzStep;
    const dt = sdRoundBox(px - sx, py - sy, pz - sz, 0.34, 0.085, 0.92, 0.015);
    const ds = sdRoundBox(px - sx + 0.02, py - (sy - 0.145), pz - sz, 0.30, 0.08, 0.88, 0.014);
    if (dt < dStairTop) dStairTop = dt;
    if (ds < dStairSide) dStairSide = ds;
  }

  // Dramatic cantilevered upper saffron-gold belvedere platform projecting out toward the right sea!
  const topX = x0 + (steps - 1) * dxStep + 1.18;
  const topY = y0 + (steps - 1) * dyStep + 0.28;
  const topZ = z0 + (steps - 1) * dzStep + 0.24;
  const dBelvTop = sdRoundBox(px - topX, py - topY, pz - topZ, 1.48, 0.095, 1.02, 0.016);
  const dBelvSub = sdRoundBox(px - topX, py - (topY - 0.165), pz - topZ, 1.40, 0.085, 0.96, 0.015);
  if (dBelvTop < dStairTop) dStairTop = dBelvTop;
  if (dBelvSub < dStairSide) dStairSide = dBelvSub;

  let dMin = dTower;
  let mat = M_TOWER_ROSE;
  if (dTowerCap < dMin) {
    dMin = dTowerCap;
    mat = M_PORTAL_CAP;
  }
  if (dStairTop < dMin) {
    dMin = dStairTop;
    mat = M_STAIR_TOP;
  }
  if (dStairSide < dMin) {
    dMin = dStairSide;
    mat = M_STAIR_SIDE;
  }
  if (trackMat) HIT_MAT = mat;
  return dMin;
}

/** Sleek Vivid Cobalt-Cerulean Gooseneck Pool Ladder anchored cleanly on the left pool coping. */
function mapPoolLadder(px: number, py: number, pz: number, trackMat: boolean): number {
  const zMid = -3.65;
  const bx = abs(px - (POOL_X0 - 0.08)) - 1.15;
  const by = abs(py - 0.62) - 1.25;
  const bz = abs(pz - zMid) - 1.05;
  const dBound = len3(max(bx, 0), max(by, 0), max(bz, 0));
  if (dBound > 0.45) return dBound + 0.22;

  const railR = 0.048;
  const rungR = 0.034;
  const xPool = POOL_X0 + 0.30;
  const xDeck = POOL_X0 - 0.48;
  const zA = zMid - 0.46;
  const zB = zMid + 0.46;

  const dzRail = abs(pz - zMid) - 0.46;
  const dVertPool = sdCap(px, py, dzRail, xPool, -0.60, 0, xPool, 1.22, 0, railR);
  const dVertDeck = sdCap(px, py, dzRail, xDeck, 0.02, 0, xDeck, 1.22, 0, railR);
  const arcCx = (xPool + xDeck) * 0.5;
  const arcR = (xPool - xDeck) * 0.5;
  const ax = px - arcCx;
  const ay = max(0, py - 1.22);
  const dArc = len2(len2(ax, ay) - arcR, dzRail) - railR;
  const dArchGuard = py < 1.22 ? len3(abs(ax) - arcR, py - 1.22, dzRail) - railR : dArc;

  const dRails = min(min(dVertPool, dVertDeck), dArchGuard);
  const dRung1 = sdCap(px, py, pz, xPool, 0.78, zA, xPool, 0.78, zB, rungR);
  const dRung2 = sdCap(px, py, pz, xPool, 0.38, zA, xPool, 0.38, zB, rungR);
  const dRung3 = sdCap(px, py, pz, xPool, -0.02, zA, xPool, -0.02, zB, rungR);
  const d = min(dRails, min(dRung1, min(dRung2, dRung3)));

  if (trackMat) HIT_MAT = M_LADDER;
  return d;
}

/** Solitary Minimalist Contemplative Figure poised calmly on the sunlit cream pier before the portal. */
function mapFigure(px: number, py: number, pz: number, trackMat: boolean): number {
  const fx = px - FIG_X;
  const fz = pz - FIG_Z;
  const bdx = abs(fx) - 0.65;
  const bdy = abs(py - 1.05) - 1.25;
  const bdz = abs(fz) - 0.65;
  const dBound = len3(max(bdx, 0), max(bdy, 0), max(bdz, 0));
  if (dBound > 0.45) return dBound + 0.2;

  const dHead = len3(fx * 1.06, (py - 1.88) * 0.94, fz * 1.06) - 0.128;
  const dNeck = sdTapCap(fx, py, fz, 0, 1.62, 0, 0, 1.78, 0, 0.066, 0.054);
  const dSh = sdCap(fx, py, fz, -0.20, 1.54, 0, 0.20, 1.54, 0, 0.092);
  const tHem = cl01((1.52 - py) / 1.40);
  const dCloak = sdTapCap(
    fx + 0.04 * tHem * tHem, py, fz,
    0, 1.54, 0,
    0, 0.12, 0,
    0.155, 0.265,
  );
  let d = smin(dHead, dNeck, 0.032);
  d = smin(d, dSh, 0.065);
  d = smin(d, dCloak, 0.075);

  if (trackMat) HIT_MAT = M_FIGURE;
  return d;
}

/** Sunlit Apricot Courtyard Terrace, Diagonal Infinity Pool Basin & Cantilevered Cream Pier. */
function mapTerrace(px: number, py: number, pz: number, trackMat: boolean): number {
  if (pz > TERRACE_EDGE_Z + 2.5 && py > 0.6) return max(py, pz - TERRACE_EDGE_Z);

  const poolCx = (POOL_X0 + POOL_X1) * 0.5;
  const poolCz = (POOL_Z0 + POOL_Z1) * 0.5;
  const poolHx = (POOL_X1 - POOL_X0) * 0.5;
  const poolHz = (POOL_Z1 - POOL_Z0) * 0.5;

  const dPool2 = sdBox2(px - poolCx, pz - poolCz, poolHx, poolHz);
  const dSlab = sdBox(px, py + 0.55, pz - (TERRACE_EDGE_Z - 19.5), 28.0, 0.55, 19.5);
  const dBasinCut = max(dPool2, -(py + 0.72));
  const dGround = max(dSlab, -dBasinCut);

  // Crisp sunlit cream coping rim framing the orthogonal infinity pool
  const dCurbOuter = sdBox2(px - poolCx, pz - poolCz, poolHx + 0.36, poolHz + 0.36);
  const dCurbRing = max(dCurbOuter, -dPool2);
  const dCoping = max(dCurbRing, abs(py - 0.045) - 0.075) - 0.012;

  // Sleek cantilevered sunlit cream contemplation pier extending from the keyhole doorway into the pool
  const dPier = sdRoundBox(px - 0.15, py - 0.045, pz - 0.35, 1.05, 0.09, 2.35, 0.016);
  const dThresh = sdRoundBox(px - 0.0, py - 0.025, pz - 2.25, 1.85, 0.075, 0.95, 0.016);

  const dTrim = min(dCoping, min(dPier, dThresh));
  if (dTrim < dGround) {
    if (trackMat) HIT_MAT = M_POOL_COPING;
    return dTrim;
  }
  if (trackMat) HIT_MAT = M_TERRACE;
  return dGround;
}

/** Master 3D SDF evaluation (solid architectural geometry excluding pool water plane). */
function mapSolid(px: number, py: number, pz: number, trackMat: boolean): number {
  let dMin = mapTerrace(px, py, pz, trackMat);
  let bestMat = HIT_MAT;

  const dPortal = mapPortal(px, py, pz, trackMat);
  if (dPortal < dMin) {
    dMin = dPortal;
    bestMat = HIT_MAT;
  }

  const dCol = mapColonnade(px, py, pz, trackMat);
  if (dCol < dMin) {
    dMin = dCol;
    bestMat = HIT_MAT;
  }

  const dRight = mapRightLabyrinth(px, py, pz, trackMat);
  if (dRight < dMin) {
    dMin = dRight;
    bestMat = HIT_MAT;
  }

  const dLad = mapPoolLadder(px, py, pz, trackMat);
  if (dLad < dMin) {
    dMin = dLad;
    bestMat = HIT_MAT;
  }

  const dFig = mapFigure(px, py, pz, trackMat);
  if (dFig < dMin) {
    dMin = dFig;
    bestMat = HIT_MAT;
  }

  if (trackMat) HIT_MAT = bestMat;
  return dMin;
}

/** Central-difference 3D surface normal on solid SDF. */
function calcNormal(px: number, py: number, pz: number, eps = 0.005): V3 {
  const dx = mapSolid(px + eps, py, pz, false) - mapSolid(px - eps, py, pz, false);
  const dy = mapSolid(px, py + eps, pz, false) - mapSolid(px, py - eps, pz, false);
  const dz = mapSolid(px, py, pz + eps, false) - mapSolid(px, py, pz - eps, false);
  return unit3(dx, dy, dz);
}

/** Razor-sharp graphic architectural cast shadow march toward SUN_DIR. */
function calcShadow(ox: number, oy: number, oz: number, tMax = 36.0): number {
  let t = 0.05;
  let sh = 1.0;
  for (let i = 0; i < 48; i++) {
    const h = mapSolid(ox + SUN_DIR[0] * t, oy + SUN_DIR[1] * t, oz + SUN_DIR[2] * t, false);
    if (h < 0.002) return 0.0;
    const cand = (68.0 * h) / t;
    if (cand < sh) sh = cand;
    t += cl(h, 0.03, 0.95);
    if (t > tMax) break;
  }
  return cl01(sh);
}

interface RayHit {
  readonly t: number;
  readonly mat: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function traceScene(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxDist = 64.0,
  includePoolWater = true,
): RayHit {
  // Analytic intersection with the flush orthogonal infinity pool water plane
  let tWater = 1e9;
  if (includePoolWater && dy < -1e-5) {
    const tw = (POOL_WATER_Y - oy) / dy;
    if (tw > 0.02 && tw < maxDist) {
      const wx = ox + dx * tw;
      const wz = oz + dz * tw;
      if (wx >= POOL_X0 && wx <= POOL_X1 && wz >= POOL_Z0 && wz <= POOL_Z1) {
        tWater = tw;
      }
    }
  }

  let t = 0.05;
  const marchCap = min(maxDist, tWater + 0.02);
  for (let i = 0; i < 94; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = mapSolid(px, py, pz, true);
    if (d < 0.0026 * (1 + t * 0.05)) {
      if (t < tWater) {
        return { t, mat: HIT_MAT, x: px, y: py, z: pz };
      }
      break;
    }
    t += d * 0.94;
    if (t >= marchCap) break;
  }

  if (tWater < maxDist) {
    return {
      t: tWater,
      mat: M_POOL_WATER,
      x: ox + dx * tWater,
      y: POOL_WATER_Y,
      z: oz + dz * tWater,
    };
  }

  if (dy < -0.0004) {
    const tSea = (-0.55 - oy) / dy;
    if (tSea > 0) {
      return {
        t: tSea,
        mat: M_SEA,
        x: ox + dx * tSea,
        y: -0.55,
        z: oz + dz * tSea,
      };
    }
  }

  return { t: maxDist, mat: M_SKY, x: ox + dx * maxDist, y: oy + dy * maxDist, z: oz + dz * maxDist };
}

// ============================================================================
// 5. LUMINOUS APRICOT-PEACH SKY, MATTE CORAL SUN, TURQUOISE SEA & SAILBOAT
// ============================================================================
const CLOUDS: readonly (readonly [number, number, number, number])[] = [
  [-0.31, 0.200, 0.118, 0.017],
  [-0.37, 0.214, 0.068, 0.013],
  [0.105, 0.056, 0.044, 0.008],  // Quiet cream cloud gliding right of the coral sun inside the keyhole
  [0.088, 0.132, 0.036, 0.007],  // High wisp tucked near upper-right of the keyhole sky
  [0.320, 0.195, 0.102, 0.015],
];

interface SkyEval {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly sunEmit: number;
}

function skyOffsets(dx: number, dy: number, dz: number): readonly [number, number] {
  const f = max(0.2, dx * CAM_FWD[0] + dz * CAM_FWD[2]);
  const r = dx * CAM_RIGHT[0] + dz * CAM_RIGHT[2];
  return [r / f, dy];
}

function evalSky(dx: number, dy: number, dz: number, isBaseTone = false): SkyEval {
  const [az, elRaw] = skyOffsets(dx, dy, dz);
  const el = max(0, elRaw);

  const tLow = sstep(0.0, 0.18, el);
  const tHigh = sstep(0.14, 0.44, el);
  let r = mix(P_SKY_HORIZON[0], P_SKY_MID[0], tLow);
  let g = mix(P_SKY_HORIZON[1], P_SKY_MID[1], tLow);
  let b = mix(P_SKY_HORIZON[2], P_SKY_MID[2], tLow);
  r = mix(r, P_SKY_ZENITH[0], tHigh);
  g = mix(g, P_SKY_ZENITH[1], tHigh);
  b = mix(b, P_SKY_ZENITH[2], tHigh);

  const cosSun = dot3(dx, dy, dz, SKY_SUN_DIR[0], SKY_SUN_DIR[1], SKY_SUN_DIR[2]);
  const angDist = max(0, 1.0 - cosSun);
  const aura = isBaseTone ? 0 : exp(-angDist * 58.0) * (0.34 + 0.08 * AUDIO_SUB);
  r = mix(r, P_CORAL[0], cl01(aura * 0.66));
  g = mix(g, P_CORAL[1], cl01(aura * 0.56));
  b = mix(b, P_CORAL[2], cl01(aura * 0.44));

  const sunMask = sstep(SKY_SUN_COS_EDGE, SKY_SUN_COS_INNER, cosSun);
  if (sunMask > 0) {
    r = mix(r, P_CORAL[0], sunMask);
    g = mix(g, P_CORAL[1], sunMask);
    b = mix(b, P_CORAL[2], sunMask);
  }

  let ca = 0;
  for (let i = 0; i < CLOUDS.length; i++) {
    const c = CLOUDS[i];
    const ex = (az - c[0]) / c[2];
    const ey = (el - c[1]) / c[3];
    const v = 1.0 - (ex * ex + (ey < 0 ? ey * ey * 3.4 : ey * ey));
    if (v > 0) {
      const m = sstep(0.0, 0.36, v);
      if (m > ca) ca = m;
    }
  }
  if (ca > 0.001) {
    const cAlpha = ca * (1.0 - sunMask * 0.85) * 0.86;
    r = mix(r, P_CREAM[0], cAlpha);
    g = mix(g, P_CREAM[1], cAlpha);
    b = mix(b, P_CREAM[2], cAlpha);
  }

  return { r, g, b, sunEmit: sunMask };
}

function sdTri2D(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): number {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;

  const t0 = cl01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const t1 = cl01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const t2 = cl01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));

  const pq0x = v0x - e0x * t0, pq0y = v0y - e0y * t0;
  const pq1x = v1x - e1x * t1, pq1y = v1y - e1y * t1;
  const pq2x = v2x - e2x * t2, pq2y = v2y - e2y * t2;

  const s = e0x * e2y - e0y * e2x < 0 ? -1 : 1;
  const d0 = pq0x * pq0x + pq0y * pq0y;
  const d1 = pq1x * pq1x + pq1y * pq1y;
  const d2 = pq2x * pq2x + pq2y * pq2y;

  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);

  const dMin = min(d0, min(d1, d2));
  const inside = min(c0, min(c1, c2)) > 0 ? -1 : 1;
  return sqrt(dMin) * inside;
}

/** Luminous Turquoise-Cerulean Mediterranean Horizon Sea with graphic swells, coral ribbon & sailboat. */
function evalHorizonSea(dx: number, dy: number, dz: number, isBaseTone = false): SkyEval {
  const [az, elRaw] = skyOffsets(dx, dy, dz);
  const dep = max(0.0005, -elRaw);

  if (isBaseTone) {
    return { r: P_TURQUOISE[0], g: P_TURQUOISE[1], b: P_TURQUOISE[2], sunEmit: 0 };
  }

  const hz = exp(-dep * 24.0);
  const deepT = sstep(0.008, 0.18, dep);

  let r = mix(P_TURQUOISE[0], P_SEA_DEEP[0], deepT * 0.42);
  let g = mix(P_TURQUOISE[1], P_SEA_DEEP[1], deepT * 0.42);
  let b = mix(P_TURQUOISE[2], P_SEA_DEEP[2], deepT * 0.35);

  r = mix(r, P_SEA_HAZE[0], hz * 0.48);
  g = mix(g, P_SEA_HAZE[1], hz * 0.48);
  b = mix(b, P_SEA_HAZE[2], hz * 0.48);

  const phase = AUDIO_BODY * 1.4;
  const swellCoord = powPos(dep, 0.72) * 285.0;
  const waveLine = sin(swellCoord + sin(az * 48.0 + phase) * 1.25);
  const crest = sstep(0.78, 0.95, waveLine) * (1.0 - hz * 0.68) * 0.11;
  r += crest * 0.74;
  g += crest * 0.95;
  b += crest * 0.98;

  // Signature F28 graphic wavy coral-apricot sun glitter column directly below the coral sun
  const [sunAz] = skyOffsets(SKY_SUN_DIR[0], SKY_SUN_DIR[1], SKY_SUN_DIR[2]);
  const gw = 0.015 + dep * 0.18;
  const distAz = abs(az - sunAz);
  const colEnv = sstep(gw, gw * 0.22, distAz) * exp(-dep * 3.8);
  const glitterBands = sstep(0.18, 0.72, sin(powPos(dep, 0.76) * 250.0 + sin(az * 68.0 + phase) * 1.85));
  const gl = colEnv * glitterBands * (0.88 + 0.12 * AUDIO_TRANSIENT);
  r = mix(r, 1.0, gl * 0.90);
  g = mix(g, 0.65, gl * 0.85);
  b = mix(b, 0.46, gl * 0.78);

  // Minimalist cream-and-coral sailboat gliding inside the right-side sea of the giant oblique keyhole!
  const bx = az - 0.105;
  const by = -dep + 0.046;
  if (abs(bx) < 0.038 && abs(by) < 0.050) {
    const aa = 0.0010;
    const dRefl = sdBox2(bx, by + 0.0056, 0.013, 0.0026);
    const mRefl = 1.0 - sstep(-aa, aa, dRefl);
    if (mRefl > 0) {
      r = mix(r, P_CYPRESS_DK[0], mRefl * 0.48);
      g = mix(g, P_CYPRESS_DK[1], mRefl * 0.48);
      b = mix(b, P_CYPRESS_DK[2], mRefl * 0.48);
    }
    const dHull = sdTri2D(bx, by, -0.0138, 0.001, 0.0138, 0.001, 0.0075, -0.0046);
    const dHull2 = sdTri2D(bx, by, -0.0138, 0.001, 0.0075, -0.0046, -0.0075, -0.0046);
    const mHull = 1.0 - sstep(-aa, aa, min(dHull, dHull2));
    if (mHull > 0) {
      r = mix(r, P_CORAL[0], mHull);
      g = mix(g, P_CORAL[1], mHull);
      b = mix(b, P_CORAL[2], mHull);
    }
    const dMain = sdTri2D(bx, by, 0.0009, 0.0024, 0.0168, 0.0024, 0.0009, 0.0365);
    const mMain = 1.0 - sstep(-aa, aa, dMain);
    if (mMain > 0) {
      r = mix(r, P_CREAM[0], mMain);
      g = mix(g, P_CREAM[1], mMain);
      b = mix(b, P_CREAM[2], mMain);
    }
    const dJib = sdTri2D(bx, by, -0.0009, 0.0024, -0.0110, 0.0024, -0.0009, 0.0280);
    const mJib = 1.0 - sstep(-aa, aa, dJib);
    if (mJib > 0) {
      r = mix(r, P_BLUSH[0], mJib);
      g = mix(g, P_BLUSH[1], mJib);
      b = mix(b, P_BLUSH[2], mJib);
    }
  }

  return { r, g, b, sunEmit: gl * 0.22 };
}

// ============================================================================
// 6. MATTE PASTEL-GOUACHE BASE TONES & 3-PLANE GRAPHIC ARCHITECTURAL SHADING
// ============================================================================
function baseToneForMaterial(mat: number, x: number, y: number, z: number): V3 {
  if (mat === M_TERRACE) {
    const wash = (vnoise(x * 0.34, z * 0.34, 0xf281) - 0.5) * 0.022;
    return [cl01(P_APRICOT[0] + wash), cl01(P_APRICOT[1] + wash * 0.9), cl01(P_APRICOT[2] + wash * 0.78)];
  }
  if (mat === M_PORTAL_TEAL) {
    const vertGrad = cl01(y / 12.2) * 0.055;
    const wash = (vnoise(x * 0.42 + z * 0.22, y * 0.42, 0xf282) - 0.5) * 0.032;
    return [
      cl01(P_CYPRESS[0] + vertGrad * 0.6 + wash * 0.8),
      cl01(P_CYPRESS[1] + vertGrad + wash),
      cl01(P_CYPRESS[2] + vertGrad * 0.9 + wash * 0.9),
    ];
  }
  if (mat === M_PORTAL_CAP) {
    return [P_CREAM[0], P_CREAM[1], P_CREAM[2]];
  }
  if (mat === M_COLONNADE) {
    const vertGrad = cl01(y / 7.2) * 0.045;
    const wash = (vnoise(z * 0.45, y * 0.45, 0xf284) - 0.5) * 0.024;
    return [
      cl01(P_BLUSH[0] + vertGrad + wash),
      cl01(P_BLUSH[1] + vertGrad * 0.95 + wash * 0.9),
      cl01(P_BLUSH[2] + vertGrad * 0.88 + wash * 0.82),
    ];
  }
  if (mat === M_COLONNADE_TRIM) {
    return [P_CREAM[0], P_CREAM[1], P_CREAM[2]];
  }
  if (mat === M_STAIR_TOP) {
    return [P_OCHRE_GOLD[0], P_OCHRE_GOLD[1], P_OCHRE_GOLD[2]];
  }
  if (mat === M_STAIR_SIDE) {
    return [P_TERRACOTTA[0], P_TERRACOTTA[1], P_TERRACOTTA[2]];
  }
  if (mat === M_TOWER_ROSE) {
    const vertGrad = cl01(y / 9.6) * 0.055;
    const wash = (vnoise(x * 0.4, y * 0.4, 0xf285) - 0.5) * 0.028;
    return [
      cl01(mix(P_TERRACOTTA[0], P_BLUSH[0], 0.30) + vertGrad + wash),
      cl01(mix(P_TERRACOTTA[1], P_BLUSH[1], 0.30) + vertGrad * 0.85 + wash * 0.8),
      cl01(mix(P_TERRACOTTA[2], P_BLUSH[2], 0.30) + vertGrad * 0.72 + wash * 0.7),
    ];
  }
  if (mat === M_POOL_COPING) {
    return [P_CREAM[0], P_CREAM[1], P_CREAM[2]];
  }
  if (mat === M_POOL_WATER) {
    return [P_TURQUOISE[0], P_TURQUOISE[1], P_TURQUOISE[2]];
  }
  if (mat === M_LADDER) {
    return [P_LADDER_BLUE[0], P_LADDER_BLUE[1], P_LADDER_BLUE[2]];
  }
  if (mat === M_FIGURE) {
    return [P_UMBRA[0], P_UMBRA[1], P_UMBRA[2]];
  }
  return P_APRICOT;
}

interface ShadeResult {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly sunEmit: number;
  readonly mat: number;
  readonly t: number;
}

/**
 * Matte Surrealist 3-Plane Pastel-Gouache Architectural Shading:
 * Clearly separates top roof planes (bright sunlit zenith tint), sunlit vertical walls,
 * shadowed side walls (warm burnt sienna / deep verdigris), and razor-sharp indigo-plum cast umbra!
 */
function shadeSolidHit(
  hit: RayHit,
  dx: number, dy: number, dz: number,
  computeShadow: boolean,
): ShadeResult {
  const n = calcNormal(hit.x, hit.y, hit.z, hit.mat === M_FIGURE || hit.mat === M_LADDER ? 0.003 : 0.005);
  const albedo = baseToneForMaterial(hit.mat, hit.x, hit.y, hit.z);

  const ndlRaw = dot3(n[0], n[1], n[2], SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);
  const ndl = max(0, ndlRaw);
  const ndv = max(0, -dot3(n[0], n[1], n[2], dx, dy, dz));

  const sh =
    computeShadow && ndl > 0.01
      ? calcShadow(hit.x + n[0] * 0.02, hit.y + n[1] * 0.02, hit.z + n[2] * 0.02)
      : ndl > 0.01
        ? 1.0
        : 0.0;

  if (hit.mat === M_FIGURE) {
    const rim = powPos(1.0 - ndv, 3.0) * sstep(0.05, 0.65, ndlRaw) * 0.45;
    return {
      r: mix(P_UMBRA[0] * 0.82, P_CREAM[0], rim),
      g: mix(P_UMBRA[1] * 0.80, P_APRICOT[1], rim * 0.88),
      b: mix(P_UMBRA[2] * 0.86, P_BLUSH[2], rim * 0.78),
      sunEmit: 0,
      mat: hit.mat,
      t: hit.t,
    };
  }

  if (hit.mat === M_LADDER) {
    const litT = sstep(0.0, 0.55, ndl) * mix(0.35, 1.0, sh);
    return {
      r: mix(P_UMBRA[0] * 0.35 + P_SEA_DEEP[0] * 0.65, mix(P_LADDER_BLUE[0], P_CREAM[0], 0.28), litT),
      g: mix(P_UMBRA[1] * 0.35 + P_SEA_DEEP[1] * 0.65, mix(P_LADDER_BLUE[1], P_CREAM[1], 0.28), litT),
      b: mix(P_UMBRA[2] * 0.35 + P_SEA_DEEP[2] * 0.65, mix(P_LADDER_BLUE[2], P_CREAM[2], 0.16), litT),
      sunEmit: 0,
      mat: hit.mat,
      t: hit.t,
    };
  }

  const isTerrace = hit.mat === M_TERRACE;
  const isTeal = hit.mat === M_PORTAL_TEAL;
  // Distinct sunlit top-plane highlight & subtle side-plane tonal shift for unmistakable 3-plane volume!
  const topLift = !isTerrace && n[1] > 0.72 ? 0.075 : 0.0;
  const sideTone = !isTerrace && !isTeal && abs(n[0]) > 0.72 && n[0] > 0 ? -0.075 : 0.0;

  const planeLift = isTerrace ? 1.005 : isTeal ? 0.90 + 0.20 * sstep(0.05, 0.85, ndl) : 0.90 + 0.16 * sstep(0.05, 0.85, ndl);
  const litR = cl01(albedo[0] * planeLift + (isTerrace ? 0.012 : isTeal ? 0.020 : 0.028) * ndl + topLift + sideTone * 0.85);
  const litG = cl01(albedo[1] * planeLift + (isTerrace ? 0.008 : isTeal ? 0.036 : 0.020) * ndl + topLift * 0.92 + sideTone * 1.15);
  const litB = cl01(albedo[2] * planeLift + (isTerrace ? 0.004 : isTeal ? 0.030 : 0.012) * ndl + topLift * 0.82 + sideTone * 1.10);

  let formR: number;
  let formG: number;
  let formB: number;
  if (isTeal) {
    formR = P_CYPRESS_DK[0];
    formG = P_CYPRESS_DK[1];
    formB = P_CYPRESS_DK[2];
  } else {
    formR = mix(albedo[0] * 0.56, P_SIENNA[0], 0.64);
    formG = mix(albedo[1] * 0.46, P_SIENNA[1], 0.68);
    formB = mix(albedo[2] * 0.52, P_SIENNA[2], 0.60);
  }

  const castR = isTeal ? P_UMBRA[0] * 0.65 + P_CYPRESS_DK[0] * 0.35 : mix(P_UMBRA[0], P_SIENNA[0], isTerrace ? 0.22 : 0.18);
  const castG = isTeal ? P_UMBRA[1] * 0.65 + P_CYPRESS_DK[1] * 0.35 : mix(P_UMBRA[1], P_SIENNA[1], isTerrace ? 0.18 : 0.14);
  const castB = isTeal ? P_UMBRA[2] * 0.65 + P_CYPRESS_DK[2] * 0.35 : mix(P_UMBRA[2], P_SIENNA[2], isTerrace ? 0.20 : 0.16);

  const formLit = sstep(-0.04, 0.22, ndlRaw);
  let r = mix(formR, litR, formLit);
  let g = mix(formG, litG, formLit);
  let b = mix(formB, litB, formLit);

  const castMask = (1.0 - sh) * sstep(0.02, 0.18, ndlRaw);
  r = mix(r, castR, castMask * 0.90);
  g = mix(g, castG, castMask * 0.90);
  b = mix(b, castB, castMask * 0.90);

  if (ndlRaw < -0.25) {
    const deepDark = sstep(-0.25, -0.82, ndlRaw) * 0.50;
    r = mix(r, P_UMBRA[0], deepDark);
    g = mix(g, P_UMBRA[1], deepDark);
    b = mix(b, P_UMBRA[2], deepDark);
  }

  // Subtle turquoise pool bounce light kissing lower keyhole barrel & arch undersides near water
  if (hit.y < 3.6 && n[1] < 0.15) {
    const waterBounce = (1.0 - cl01(hit.y / 3.6)) * max(0, -n[1] * 0.6 + 0.35) * (1.0 - formLit * sh) * 0.18;
    r = mix(r, P_TURQUOISE[0], waterBounce);
    g = mix(g, P_TURQUOISE[1], waterBounce);
    b = mix(b, P_TURQUOISE[2], waterBounce);
  }

  const distFog = sstep(26.0, 50.0, hit.t) * 0.14;
  r = mix(r, P_APRICOT[0], distFog);
  g = mix(g, P_APRICOT[1], distFog);
  b = mix(b, P_APRICOT[2], distFog);

  return { r: cl01(r), g: cl01(g), b: cl01(b), sunEmit: 0, mat: hit.mat, t: hit.t };
}

/**
 * Glassy Turquoise-Cerulean Infinity Reflecting Pool viewed from our elevated oblique camera:
 * Crystal submerged shallow step ledges, crisp inverted reflections of the oblique keyhole portal,
 * coral sun, dusty-rose colonnade, and solitary figure, plus subtle horizontal graphic ripple bands!
 */
function shadePoolWater(hit: RayHit, dx: number, dy: number, dz: number): ShadeResult {
  const poolCx = (POOL_X0 + POOL_X1) * 0.5;
  const poolCz = (POOL_Z0 + POOL_Z1) * 0.5;
  const poolHx = (POOL_X1 - POOL_X0) * 0.5;
  const poolHz = (POOL_Z1 - POOL_Z0) * 0.5;
  const lx = hit.x - poolCx;
  const lz = hit.z - poolCz;

  const p = AUDIO_BODY * 1.1;
  const rip = sin(lz * 6.5 + sin(lx * 2.5 + p) * 1.4);
  const wn = unit3(0.0035 * cos(lx * 3.6), 1.0, 0.0075 * rip);

  const waterSh = calcShadow(hit.x, POOL_WATER_Y + 0.025, hit.z, 28.0);

  const dDotN = dot3(dx, dy, dz, wn[0], wn[1], wn[2]);
  const rdx = dx - 2.0 * dDotN * wn[0];
  const rdy = max(0.002, dy - 2.0 * dDotN * wn[1]);
  const rdz = dz - 2.0 * dDotN * wn[2];
  const rLen = len3(rdx, rdy, rdz) || 1;
  const RDX = rdx / rLen;
  const RDY = rdy / rLen;
  const RDZ = rdz / rLen;

  const refHit = traceScene(hit.x, POOL_WATER_Y + 0.03, hit.z, RDX, RDY, RDZ, 42.0, false);
  let refR: number;
  let refG: number;
  let refB: number;
  if (refHit.mat === M_SKY) {
    const sky = evalSky(RDX, RDY, RDZ, false);
    refR = sky.r;
    refG = sky.g;
    refB = sky.b;
  } else if (refHit.mat === M_SEA) {
    const sea = evalHorizonSea(RDX, RDY, RDZ, false);
    refR = sea.r;
    refG = sea.g;
    refB = sea.b;
  } else {
    const shRef = shadeSolidHit(refHit, RDX, RDY, RDZ, false);
    refR = shRef.r;
    refG = shRef.g;
    refB = shRef.b;
  }

  // Crystal submerged shallow step ledges along the pool perimeter
  const edgeD = min(poolHx - abs(lx), poolHz - abs(lz));
  const step1 = sstep(0.0, 0.05, edgeD) * (1.0 - sstep(0.55, 0.62, edgeD));
  const step2 = sstep(0.58, 0.64, edgeD) * (1.0 - sstep(1.12, 1.18, edgeD));
  let baseR = mix(P_TURQUOISE[0], P_POOL_SHALLOW[0], step1 * 0.42 + step2 * 0.20);
  let baseG = mix(P_TURQUOISE[1], P_POOL_SHALLOW[1], step1 * 0.42 + step2 * 0.20);
  let baseB = mix(P_TURQUOISE[2], P_POOL_SHALLOW[2], step1 * 0.42 + step2 * 0.20);

  const wallEdge = 1.0 - sstep(0.0, 0.14, edgeD);
  baseR = mix(baseR, P_SEA_DEEP[0] * 0.72, wallEdge * 0.55);
  baseG = mix(baseG, P_SEA_DEEP[1] * 0.76, wallEdge * 0.55);
  baseB = mix(baseB, P_SEA_DEEP[2] * 0.82, wallEdge * 0.55);

  const band = sstep(0.70, 0.95, rip) * waterSh * 0.13;
  const causticLine =
    sstep(0.84, 0.98, sin(lx * 3.4 + lz * 2.2 + sin(lz * 2.8 + p)) * sin(lx * 2.4 - lz * 3.8)) *
    waterSh *
    0.15;
  baseR += (band + causticLine) * 0.62;
  baseG += (band + causticLine) * 0.90;
  baseB += (band + causticLine) * 0.96;

  const ndv = cl01(-dot3(wn[0], wn[1], wn[2], dx, dy, dz));
  const reflAmt = cl(0.32 + 0.34 * powPos(1.0 - ndv, 2.2), 0.32, 0.60);
  let r = mix(baseR, refR, reflAmt);
  let g = mix(baseG, refG, reflAmt);
  let b = mix(baseB, refB, reflAmt);

  const shColR = mix(P_UMBRA[0], P_SEA_DEEP[0], 0.34);
  const shColG = mix(P_UMBRA[1], P_SEA_DEEP[1], 0.40);
  const shColB = mix(P_UMBRA[2], P_SEA_DEEP[2], 0.48);
  r = mix(shColR, r, mix(0.24, 1.0, waterSh));
  g = mix(shColG, g, mix(0.24, 1.0, waterSh));
  b = mix(shColB, b, mix(0.24, 1.0, waterSh));

  return { r: cl01(r), g: cl01(g), b: cl01(b), sunEmit: 0, mat: M_POOL_WATER, t: hit.t };
}

/** Full primary ray dispatch. */
function shadeRay(dx: number, dy: number, dz: number): ShadeResult {
  const hit = traceScene(EYE[0], EYE[1], EYE[2], dx, dy, dz, 64.0, true);
  if (hit.mat === M_SKY) {
    const s = evalSky(dx, dy, dz, false);
    return { r: s.r, g: s.g, b: s.b, sunEmit: s.sunEmit, mat: M_SKY, t: hit.t };
  }
  if (hit.mat === M_SEA) {
    const s = evalHorizonSea(dx, dy, dz, false);
    return { r: s.r, g: s.g, b: s.b, sunEmit: s.sunEmit, mat: M_SEA, t: hit.t };
  }
  if (hit.mat === M_POOL_WATER) {
    return shadePoolWater(hit, dx, dy, dz);
  }
  return shadeSolidHit(hit, dx, dy, dz, true);
}

// ============================================================================
// 7. SEPARABLE GAUSSIAN HALATION BLOOM (WARM CORAL SUN BLEED)
// ============================================================================
function gaussianBlur(src: Float32Array, W: number, H: number, sigma: number): Float32Array {
  if (sigma < 0.35) return src.slice();
  const radius = max(1, min(48, Math.ceil(sigma * 2.6)));
  const kLen = radius * 2 + 1;
  const kernel = new Float32Array(kLen);
  let sum = 0;
  const inv2s2 = 1.0 / (2.0 * sigma * sigma);
  for (let i = -radius; i <= radius; i++) {
    const w = exp(-i * i * inv2s2);
    kernel[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kLen; i++) kernel[i] /= sum;

  const tmp = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = cl(x + k, 0, W - 1);
        acc += src[row + sx] * kernel[k + radius];
      }
      tmp[row + x] = acc;
    }
  }

  const dst = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = cl(y + k, 0, H - 1);
        acc += tmp[sy * W + x] * kernel[k + radius];
      }
      dst[y * W + x] = acc;
    }
  }
  return dst;
}

// ============================================================================
// 8. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function rayDirForRef(rx: number, ry: number): V3 {
  const sx = (rx - CX_REF) / FOCAL_REF;
  const sy = -(ry - CY_REF) / FOCAL_REF;
  return unit3(
    CAM_FWD[0] + CAM_RIGHT[0] * sx + CAM_UP[0] * sy,
    CAM_FWD[1] + CAM_RIGHT[1] * sx + CAM_UP[1] * sy,
    CAM_FWD[2] + CAM_RIGHT[2] * sx + CAM_UP[2] * sy,
  );
}

function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const out = new Uint8Array(W * H * 4);

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = rayDirForRef(rx, ry);
      const hit = traceScene(EYE[0], EYE[1], EYE[2], d[0], d[1], d[2], 64.0, true);
      const o4 = (py * W + px) * 4;

      if (passPeel === 'base_tone') {
        let r: number;
        let g: number;
        let b: number;
        if (hit.mat === M_SKY) {
          const s = evalSky(d[0], d[1], d[2], true);
          r = s.r;
          g = s.g;
          b = s.b;
        } else if (hit.mat === M_SEA) {
          const s = evalHorizonSea(d[0], d[1], d[2], true);
          r = s.r;
          g = s.g;
          b = s.b;
        } else {
          const col = baseToneForMaterial(hit.mat, hit.x, hit.y, hit.z);
          r = col[0];
          g = col[1];
          b = col[2];
        }
        out[o4] = cl(Math.round(r * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(g * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(b * 255), 0, 255);
      } else if (passPeel === 'normals_shadow') {
        if (hit.mat === M_SKY) {
          out[o4] = 28;
          out[o4 + 1] = 26;
          out[o4 + 2] = 42;
        } else if (hit.mat === M_SEA) {
          out[o4] = 112;
          out[o4 + 1] = 210;
          out[o4 + 2] = 138;
        } else {
          const n =
            hit.mat === M_POOL_WATER
              ? ([0, 1, 0] as V3)
              : calcNormal(hit.x, hit.y, hit.z, 0.005);
          const ndl = max(0, dot3(n[0], n[1], n[2], SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]));
          const sh =
            ndl > 0.01
              ? calcShadow(hit.x + n[0] * 0.02, hit.y + n[1] * 0.02, hit.z + n[2] * 0.02)
              : 0.0;
          const mod = mix(0.32, 1.0, sh);
          out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * mod * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * mod * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * mod * 255), 0, 255);
        }
      } else {
        if (hit.mat === M_SKY) {
          const t = sstep(0.0, 0.35, max(0, d[1]));
          const bg = mix(0.24, 0.14, t);
          out[o4] = Math.round(bg * 252);
          out[o4 + 1] = Math.round(bg * 246);
          out[o4 + 2] = Math.round(bg * 238);
        } else if (hit.mat === M_SEA) {
          const t = sstep(0.0, 0.14, max(0, -d[1]));
          const bg = mix(0.28, 0.19, t);
          out[o4] = Math.round(bg * 242);
          out[o4 + 1] = Math.round(bg * 242);
          out[o4 + 2] = Math.round(bg * 248);
        } else {
          const n =
            hit.mat === M_POOL_WATER
              ? ([0, 1, 0] as V3)
              : calcNormal(hit.x, hit.y, hit.z, 0.005);
          const key = max(0, dot3(n[0], n[1], n[2], SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]));
          const fill = max(0, dot3(n[0], n[1], n[2], -0.65, 0.35, -0.66));
          const ndv = max(0, -dot3(n[0], n[1], n[2], d[0], d[1], d[2]));
          const sh =
            key > 0.01
              ? calcShadow(hit.x + n[0] * 0.02, hit.y + n[1] * 0.02, hit.z + n[2] * 0.02)
              : 0.0;
          const rim = powPos(1.0 - ndv, 2.6) * 0.15;
          const clayAlb =
            hit.mat === M_POOL_WATER
              ? 0.44
              : hit.mat === M_FIGURE
                ? 0.30
                : hit.mat === M_TERRACE
                  ? 0.76
                  : 0.86;
          const lum = clayAlb * (0.22 + 0.64 * key * mix(0.30, 1.0, sh) + 0.16 * fill) + rim;
          out[o4] = cl(Math.round(lum * 252), 0, 255);
          out[o4 + 1] = cl(Math.round(lum * 244), 0, 255);
          out[o4 + 2] = cl(Math.round(lum * 232), 0, 255);
        }
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 9. FULL V14 MASTER RENDER PIPELINE (MATTE MINERAL PAPER PRINT FINISH)
// ============================================================================
function render(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(8, floor(width));
  const H = max(8, floor(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false;

  AUDIO_SUB = cl01(opts.audioEnergy?.subBass ?? 0);
  AUDIO_BODY = cl01(opts.audioEnergy?.body ?? 0);
  AUDIO_TRANSIENT = cl01(opts.audioEnergy?.transient ?? 0);

  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const N = W * H;
  const view = showcaseView(W, H, opts, REF_W, REF_H);

  const rBuf = new Float32Array(N);
  const gBuf = new Float32Array(N);
  const bBuf = new Float32Array(N);
  const sunBuf = new Float32Array(N);
  const matBuf = new Uint8Array(N);
  const depthBuf = new Float32Array(N);

  // ---- PASS 1: ELEVATED OBLIQUE 3D SDF RAYMARCH + INFINITY POOL REFLECTIONS + RAZOR UMBRA ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = rayDirForRef(rx, ry);
      const res = shadeRay(d[0], d[1], d[2]);
      const k = row + px;
      rBuf[k] = res.r;
      gBuf[k] = res.g;
      bBuf[k] = res.b;
      sunBuf[k] = res.sunEmit;
      matBuf[k] = res.mat;
      depthBuf[k] = res.t;
    }
  }

  // ---- PASS 1B: SELECTIVE 4x SILHOUETTE & GRAPHIC SHADOW-EDGE AA ----
  const aaOff: readonly (readonly [number, number])[] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];
  const rAA = rBuf.slice();
  const gAA = gBuf.slice();
  const bAA = bBuf.slice();
  const sunAA = sunBuf.slice();

  for (let py = 1; py < H - 1; py++) {
    const row = py * W;
    for (let px = 1; px < W - 1; px++) {
      const k = row + px;
      const m0 = matBuf[k];
      const z0 = depthBuf[k];
      const l0 = rBuf[k] * 0.3 + gBuf[k] * 0.59 + bBuf[k] * 0.11;
      const lL = rBuf[k - 1] * 0.3 + gBuf[k - 1] * 0.59 + bBuf[k - 1] * 0.11;
      const lR = rBuf[k + 1] * 0.3 + gBuf[k + 1] * 0.59 + bBuf[k + 1] * 0.11;
      const lU = rBuf[k - W] * 0.3 + gBuf[k - W] * 0.59 + bBuf[k - W] * 0.11;
      const lD = rBuf[k + W] * 0.3 + gBuf[k + W] * 0.59 + bBuf[k + W] * 0.11;
      const lumaDiff = max(max(abs(l0 - lL), abs(l0 - lR)), max(abs(l0 - lU), abs(l0 - lD)));

      const isEdge =
        m0 === M_FIGURE ||
        m0 === M_LADDER ||
        matBuf[k - 1] !== m0 ||
        matBuf[k + 1] !== m0 ||
        matBuf[k - W] !== m0 ||
        matBuf[k + W] !== m0 ||
        abs(depthBuf[k - 1] - z0) > max(0.45, z0 * 0.08) ||
        abs(depthBuf[k + 1] - z0) > max(0.45, z0 * 0.08) ||
        abs(depthBuf[k - W] - z0) > max(0.45, z0 * 0.08) ||
        abs(depthBuf[k + W] - z0) > max(0.45, z0 * 0.08) ||
        lumaDiff > 0.10;

      if (!isEdge) continue;

      let ar = 0;
      let ag = 0;
      let ab = 0;
      let asun = 0;
      for (let s = 0; s < 4; s++) {
        const rx = view.ox + (px + 0.5 + aaOff[s][0]) * view.s;
        const ry = view.oy + (py + 0.5 + aaOff[s][1]) * view.s;
        const d = rayDirForRef(rx, ry);
        const res = shadeRay(d[0], d[1], d[2]);
        ar += res.r;
        ag += res.g;
        ab += res.b;
        asun += res.sunEmit;
      }
      rAA[k] = ar * 0.25;
      gAA[k] = ag * 0.25;
      bAA[k] = ab * 0.25;
      sunAA[k] = asun * 0.25;
    }
  }

  // ---- PASS 2: DREAMY WARM CORAL SUN HALATION BLEEDING OVER THE CYPRESS-TEAL KEYHOLE LIP ----
  const haloTight = gaussianBlur(sunAA, W, H, 5.2 / view.s);
  const haloWide = gaussianBlur(haloTight, W, H, 13.5 / view.s);
  const haloBoost = 1.0 + 0.22 * AUDIO_SUB;

  // ---- PASS 3: VELVETY PASTEL-GOUACHE & MINERAL COTTON-RAG PAPER TOOTH ----
  const out = new Uint8Array(N * 4);
  const rngTooth = new Xoshiro128(0xf28d42);

  for (let py = 0; py < H; py++) {
    const row = py * W;
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const k = row + px;
      const rx = view.ox + (px + 0.5) * view.s;

      let r = rAA[k];
      let g = gAA[k];
      let b = bAA[k];

      const halo = (haloTight[k] * 0.34 + haloWide[k] * 0.24) * haloBoost;
      if (halo > 1e-4) {
        r += halo * 0.98;
        g += halo * 0.48;
        b += halo * 0.32;
      }

      const m = matBuf[k];
      const toothWeight = m === M_SKY ? 0.65 : m === M_SEA || m === M_POOL_WATER ? 0.72 : 1.15;
      const paperBroad = (vnoise(rx * 0.48, ry * 0.48, 0xf287) - 0.5) * 0.030;
      const paperMed = (vnoise(rx * 1.18, ry * 1.18, 0xf288) - 0.5) * 0.036;
      const paperFine = (vnoise(rx * 2.45, ry * 2.45, 0xf289) - 0.5) * 0.025;
      const mineralSpeck = (rngTooth.nextFloat() + rngTooth.nextFloat() - 1.0) * 0.024;
      const grain = (paperBroad + paperMed + paperFine + mineralSpeck) * toothWeight;

      const o4 = k * 4;
      out[o4] = cl(Math.round((r + grain) * 255), 0, 255);
      out[o4 + 1] = cl(Math.round((g + grain * 0.95) * 255), 0, 255);
      out[o4 + 2] = cl(Math.round((b + grain * 0.90) * 255), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 4: RESTRAINED ATELIER CORNER CHROME (`hud !== false`) ----
  if (showHud) {
    const blendPx = (x: number, y: number, c: C3, a: number): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = cl(Math.round(mix(out[o], c[0], a)), 0, 255);
      out[o + 1] = cl(Math.round(mix(out[o + 1], c[1], a)), 0, 255);
      out[o + 2] = cl(Math.round(mix(out[o + 2], c[2], a)), 0, 255);
    };

    const mX = max(8, Math.round(W * 0.022));
    const mY = max(8, Math.round(H * 0.026));
    const tick = max(6, Math.round(min(W, H) * 0.024));

    for (let t = 0; t < tick; t++) {
      blendPx(mX + t, mY, C_UMBRA, 0.48);
      blendPx(mX, mY + t, C_UMBRA, 0.48);

      blendPx(W - 1 - mX - t, mY, C_UMBRA, 0.48);
      blendPx(W - 1 - mX, mY + t, C_UMBRA, 0.48);

      blendPx(mX + t, H - 1 - mY, C_UMBRA, 0.42);
      blendPx(mX, H - 1 - mY - t, C_UMBRA, 0.42);

      blendPx(W - 1 - mX - t, H - 1 - mY, C_UMBRA, 0.42);
      blendPx(W - 1 - mX, H - 1 - mY - t, C_UMBRA, 0.42);
    }

    const capPx = max(5.5, min(10.0, H * 0.021));
    const slugX = mX + tick + 4;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 124 < W) {
      drawGroteskTextRgba(
        out,
        W,
        H,
        slugX,
        slugY,
        'F28 // DREAM-PORTAL',
        [C_UMBRA[0], C_UMBRA[1], C_UMBRA[2]],
        {
          capHeightPx: capPx,
          weight: 0.145,
          trackingFrac: 0.14,
          opacity: 0.88,
        },
      );
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 3.1); x++) {
        blendPx(x, ruleY, C_CYPRESS, 0.85);
      }
    }

    const swatches: readonly C3[] = [
      C_UMBRA,
      C_CYPRESS,
      C_TERRACOTTA,
      C_BLUSH,
      C_OCHRE_GOLD,
      C_CREAM,
      C_TURQUOISE,
      C_CORAL,
    ];
    const chipW = max(5, Math.round(min(W, H) * 0.016));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - swatches.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 128) {
      for (let sIdx = 0; sIdx < swatches.length; sIdx++) {
        const col = swatches[sIdx];
        const x0 = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = x0; xx < x0 + chipW; xx++) {
            blendPx(xx, yy, col, 0.92);
          }
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'F28',
  id: ID,
  title: 'Sunlit Dreamscape Portal & Cast Shadow',
  subject:
    'Elevated oblique 3/4 Mediterranean metaphysical surrealist architectural print: colossal deep cypress-teal keyhole portal monolith viewed at a bold 28.8-degree oblique angle exposing its thick curved barrel, plunging stepped dusty-rose colonnade pavilion showing sunlit roof and vaulted arches, flush turquoise-cerulean infinity pool with submerged steps, reflections, cobalt gooseneck ladder and sunlit cream pier, solitary threshold figure, 3-plane salmon-terracotta arched tower, impossible saffron-gold floating staircase casting sawtooth indigo-plum umbra, glowing matte coral sun, stylized turquoise sea swells, minimalist sailboat, and velvety mineral paper grain',
  render,
};

/** PNG bytes of the plate (`render` itself returns RGBA8 like every other showcase). */
export const renderF28Png = (width = 640, height = 480, opts?: ShowcaseRenderOptions): Uint8Array =>
  encodePng(width, height, render(width, height, opts));
