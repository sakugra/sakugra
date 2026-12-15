// E24 Dry-Chalk Bioluminescent Stipple: "The Lantern-Keeper Hails the Moon-Bell Leviathan" (v14 Visual Art Overhaul).
// Preserves the raw dry-chalk bioluminescent abyssal soul in the canonical 5-color E24 palette
// (#16182E deep indigo paper, #3C44B8 cobalt chalk, #5268F2 periwinkle biolum, #9FF5E8 seafoam glow,
// #FFFFFF titanium chalk white), rebuilt through the full v14 deterministic 3D stack:
//   - Sculpted 3D Translucent Moon-Jelly Leviathan: colossal domed scalloped exumbrella bell with 16 marginal
//     lappets, raised radial exumbrella ribs, true volumetric subsurface Fresnel rim glow, 16 luminous radial
//     canals, four sculpted 3D internal horseshoe gonads seen through the translucent vault, four layered 3D
//     pleated frilly oral arms curling gracefully toward the lantern, and 66 depth-tested 3D curved trailing
//     marginal tentacle filaments pouring off the scalloped rim.
//   - Sculpted 3D Hooded Abyssal Lantern-Keeper & Jagged Basalt Outcrop: cloaked silhouette standing atop a
//     fractured, horizontally striated basalt cliff promontory with 7 current-swept 3D cloak folds, layered
//     shoulder mantle, pointed swept cowl hood, raised arm gripping a tall crooked shepherd's staff, and a
//     detailed 3D caged bioluminescent hanging lantern (conical cap, 4 wrought cage bars, glowing crystal core,
//     bottom finial) casting real 3D point lighting and raymarched shadows across the rock shelves and cloak.
//   - Layered 3D Deep-Sea Coral Forest, Right Kelp Frond & Distant Satellite Jellies: receding abyssal seafloor
//     with branching 3D tree-coral stalks and glowing polyp pods, a foreground rim-lit swaying abyssal kelp frond,
//     and 6 sculpted 3D satellite moon-jellies with trailing tendrils across abyssal depths (4:3, 16:9 & 9:16).
//   - Tactile Dry-Chalk Pastel & Bioluminescent Stipple Pipeline: 3D surface curvature and normal-flow driven
//     directional pastel strokes over Worley honeycomb cold-press rag paper where deep indigo paper pits cleanly
//     skip chalk pigment without salt-and-pepper noise, rising bioluminescent lantern mote arc, glow-weighted
//     stipple points, drifting marine snow, and generous deep-indigo negative space.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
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
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type V3 = readonly [number, number, number];
type C3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL 5-COLOR E24 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
const FOCAL_REF = 410.0;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * 0.542;

// Canonical E24 5-color palette: #16182E, #3C44B8, #5268F2, #9FF5E8, #FFFFFF
const C_PAPER: C3 = [0x16, 0x18, 0x2e];
const C_COBALT: C3 = [0x3c, 0x44, 0xb8];
const C_PERIWINKLE: C3 = [0x52, 0x68, 0xf2];
const C_SEAFOAM: C3 = [0x9f, 0xf5, 0xe8];
const C_CHALK_WHITE: C3 = [0xff, 0xff, 0xff];

const PAL_C3: readonly C3[] = [C_PAPER, C_COBALT, C_PERIWINKLE, C_SEAFOAM, C_CHALK_WHITE];
const toNorm = (c: C3): V3 => [c[0] / 255, c[1] / 255, c[2] / 255];
const PAL_N: readonly V3[] = PAL_C3.map(toNorm);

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
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

// Pure integer deterministic hashes (100% deterministic)
function hash1(n: number, s: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash2(ix: number, iy: number, s: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, s: number): number {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s);
  const b = hash2(ix + 1, iy, s);
  const c = hash2(ix, iy + 1, s);
  const d = hash2(ix + 1, iy + 1, s);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

function fbm(x: number, y: number, s: number, oct = 3): number {
  let acc = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    acc += amp * vnoise(x, y, s + i * 7);
    norm += amp;
    const nx = 1.62 * x - 1.18 * y + 11.3;
    const ny = 1.18 * x + 1.62 * y - 6.7;
    x = nx;
    y = ny;
    amp *= 0.5;
  }
  return acc / norm;
}

// ============================================================================
// 1. SDF PRIMITIVES
// ============================================================================
function sdBox(x: number, y: number, z: number, bx: number, by: number, bz: number): number {
  const qx = abs(x) - bx;
  const qy = abs(y) - by;
  const qz = abs(z) - bz;
  return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0);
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
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-12));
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
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-12));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

function sdEllipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const k0 = len3(x / rx, y / ry, z / rz);
  if (k0 < 1e-6) return -min(rx, ry, rz);
  const k1 = len3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return (k0 * (k0 - 1.0)) / k1;
}

// ============================================================================
// 2. WORLD LAYOUT, CAMERA, AUDIO MODULATION & MATERIAL IDS
// ============================================================================
const CAM: V3 = [0, 2.2, 0];

// Colossal Moon-Jelly Leviathan frame (tilted clockwise & slightly forward so the domed bell,
// scalloped lappets, radial canals, and all 4 internal 3D horseshoe gonads open dramatically to camera)
const JELLY_C: V3 = [2.62, 5.72, 19.5];
const JELLY_R = 6.18;
const JELLY_H = 3.45;
const JY: V3 = unit3(0.32, 0.82, -0.47);
const JX: V3 = unit3(JY[1], -JY[0], 0);
const JZ: V3 = unit3(
  JX[1] * JY[2] - JX[2] * JY[1],
  JX[2] * JY[0] - JX[0] * JY[2],
  JX[0] * JY[1] - JX[1] * JY[0],
);

// Hooded Abyssal Lantern-Keeper & Caged Bioluminescent Lantern on the lower-left basalt outcrop
const KEEPER_X = -3.38;
const KEEPER_Y = -0.58;
const KEEPER_Z = 9.65;

const LANTERN_X = -2.28;
const LANTERN_Y = 0.84;
const LANTERN_Z = 9.18;

// Material IDs
const M_ABYSS = 0;
const M_SEAFLOOR = 1;
const M_CORAL = 2;
const M_CORAL_POD = 3;
const M_SAT_JELLY = 4;
const M_JELLY_BELL = 5;
const M_JELLY_GONAD = 6;
const M_ORAL_ARM = 7;
const M_KELP = 8;
const M_BASALT = 9;
const M_KEEPER_CLOAK = 10;
const M_KEEPER_STAFF = 11;
const M_LANTERN_CAGE = 12;
const M_LANTERN_CORE = 13;

let AUDIO_SUB = 0;
let AUDIO_BODY = 0;
let AUDIO_TRANSIENT = 0;

let HIT_MAT = M_ABYSS;

// World-to-screen perspective projection (returns reference canvas coords [rx, ry, z])
function projectPoint(wx: number, wy: number, wz: number): [number, number, number] {
  const z = wz - CAM[2];
  const rx = CX_REF + (FOCAL_REF * (wx - CAM[0])) / z;
  const ry = CY_REF - (FOCAL_REF * (wy - CAM[1])) / z;
  return [rx, ry, z];
}

// ============================================================================
// 3. SCULPTED 3D SDF: MOON-JELLY LEVIATHAN (BELL, GONADS & PLEATED ORAL ARMS)
// ============================================================================
// Transforms world point to Leviathan bell-local coordinates (lx, ly, lz)
let JLX = 0;
let JLY = 0;
let JLZ = 0;
function toJellyLocal(x: number, y: number, z: number): void {
  const dx = x - JELLY_C[0];
  const dy = y - JELLY_C[1];
  const dz = z - JELLY_C[2];
  JLX = dx * JX[0] + dy * JX[1] + dz * JX[2];
  JLY = dx * JY[0] + dy * JY[1] + dz * JY[2];
  JLZ = dx * JZ[0] + dy * JZ[1] + dz * JZ[2];
}

// Domed scalloped exumbrella + hollowed concave subumbrella bell shell
function sdJellyBell(x: number, y: number, z: number): number {
  const dx = x - JELLY_C[0];
  const dy = y - JELLY_C[1];
  const dz = z - JELLY_C[2];
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > 64.0) return sqrt(distSq) - 7.1;

  toJellyLocal(x, y, z);
  const lx = JLX;
  const ly = JLY;
  const lz = JLZ;
  const ang = atan2(lz, lx);
  const rad = len2(lx, lz);
  const rNorm = rad / JELLY_R;

  // 16 sculpted scalloped lappets around the margin + 16 gentle radial exumbrella ribs
  const lappetWave = 0.038 * abs(sin(ang * 8.0)) + 0.014 * cos(ang * 16.0);
  const ribRelief = 0.055 * powPos(0.5 + 0.5 * cos(ang * 16.0), 2.0) * sstep(0.18, 0.78, rNorm);
  const rEff = JELLY_R * (1.0 - lappetWave * sstep(0.55, 1.0, rNorm));
  const hEff = JELLY_H + ribRelief;

  // Outer domed oblate ellipsoid shell
  const dOuter = sdEllipsoid(lx, ly - 0.12, lz, rEff, hEff, rEff);
  // Concave inner subumbrella vault cut from beneath
  const dInner = sdEllipsoid(lx, ly + 0.34, lz, rEff * 0.905, hEff * 0.84, rEff * 0.905);
  // Scalloped lower rim trim plane (curves gently with the 16 marginal lappets)
  const rimCutY = -0.06 + 0.16 * abs(sin(ang * 8.0)) * sstep(0.55, 0.98, rNorm);
  const dCut = rimCutY - ly;

  // Smooth hollow bell dome
  const shell = smax(smax(dOuter, -dInner, 0.24), dCut, 0.20);

  // Subtle rolled marginal velarium lip around the scalloped perimeter
  const rimDist = len2(rad - rEff * 0.96, ly - (rimCutY + 0.08)) - 0.15;
  return smin(shell, rimDist, 0.14) * 0.88;
}

// Four sculpted 3D internal horseshoe gonads nested symmetrically under the translucent dome
function sdJellyGonads(x: number, y: number, z: number): number {
  const dx = x - JELLY_C[0];
  const dy = y - JELLY_C[1];
  const dz = z - JELLY_C[2];
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > 36.0) return sqrt(distSq) - 5.1;

  toJellyLocal(x, y, z);
  const lx = JLX;
  const ly = JLY;
  const lz = JLZ;
  if (ly < 0.25 || ly > 2.85) return max(0.25 - ly, ly - 2.85) + 0.25;

  let best = 1e6;
  const ringR = 2.48;
  const gR = 0.90; // crisp, cleanly separated four-clover horseshoe rings
  const tubeR = 0.132;

  for (let k = 0; k < 4; k++) {
    const a = PI * 0.25 + k * (PI * 0.5);
    const ca = cos(a);
    const sa = sin(a);
    const gx = lx - ringR * ca;
    const gz = lz - ringR * sa;
    const gy = ly - 1.44;

    // Rotate into gonad-local frame where -u points inward toward bell center (open mouth of horseshoe)
    const u = gx * ca + gz * sa;
    const v = -gx * sa + gz * ca;

    // Delicate scalloped horseshoe arc (~250 deg), cleanly open inward toward the central manubrium
    const ga = atan2(v, u);
    const clampedA = cl(ga, -2.14, 2.14);
    const qx = u - gR * cos(clampedA);
    const qz = v - gR * sin(clampedA);
    const wave = 0.032 * sin(clampedA * 7.0 + k * 1.4);
    const endTaper = sstep(2.14, 1.75, abs(clampedA));
    const d = len3(qx, gy - wave, qz) - (tubeR * (0.80 + 0.20 * endTaper) + 0.015 * cos(clampedA * 5.0));
    if (d < best) best = d;
  }
  return best * 0.9;
}

// Precomputed 3D spline polylines for the 4 layered pleated frilly oral arms curling toward the lantern
interface OralArmSpec {
  readonly ptsX: Float64Array;
  readonly ptsY: Float64Array;
  readonly ptsZ: Float64Array;
  readonly tanX: Float64Array;
  readonly tanY: Float64Array;
  readonly tanZ: Float64Array;
  readonly arc: Float64Array;
  readonly n: number;
  readonly phase: number;
  readonly maxW: number;
  readonly loX: number;
  readonly loY: number;
  readonly loZ: number;
  readonly hiX: number;
  readonly hiY: number;
  readonly hiZ: number;
}

function buildOralArm(
  uOff: number,
  wOff: number,
  length: number,
  curlScale: number,
  phase: number,
  maxW: number,
  segs = 26,
): OralArmSpec {
  const n = segs + 1;
  const ptsX = new Float64Array(n);
  const ptsY = new Float64Array(n);
  const ptsZ = new Float64Array(n);
  const tanX = new Float64Array(n);
  const tanY = new Float64Array(n);
  const tanZ = new Float64Array(n);
  const arc = new Float64Array(n);

  let loX = 1e9, loY = 1e9, loZ = 1e9;
  let hiX = -1e9, hiY = -1e9, hiZ = -1e9;

  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const s = t * length;
    // Anchor under the central manubrium vault and curl gracefully down-left toward the lantern
    const lx = uOff + 0.62 * sin(s * 0.92 + phase) * t - curlScale * s * s * 0.068;
    const ly = 0.25 - s;
    const lz = wOff + 0.45 * cos(s * 0.78 + phase * 1.3) * t - curlScale * s * s * 0.036;

    const wx = JELLY_C[0] + lx * JX[0] + ly * JY[0] + lz * JZ[0];
    const wy = JELLY_C[1] + lx * JX[1] + ly * JY[1] + lz * JZ[1];
    const wz = JELLY_C[2] + lx * JX[2] + ly * JY[2] + lz * JZ[2];

    ptsX[i] = wx;
    ptsY[i] = wy;
    ptsZ[i] = wz;
    if (i > 0) {
      arc[i] = arc[i - 1] + len3(wx - ptsX[i - 1], wy - ptsY[i - 1], wz - ptsZ[i - 1]);
    }
    const pad = maxW + 0.42;
    if (wx - pad < loX) loX = wx - pad;
    if (wy - pad < loY) loY = wy - pad;
    if (wz - pad < loZ) loZ = wz - pad;
    if (wx + pad > hiX) hiX = wx + pad;
    if (wy + pad > hiY) hiY = wy + pad;
    if (wz + pad > hiZ) hiZ = wz + pad;
  }

  for (let i = 0; i < n; i++) {
    const i0 = max(0, i - 1);
    const i1 = min(n - 1, i + 1);
    const tx = ptsX[i1] - ptsX[i0];
    const ty = ptsY[i1] - ptsY[i0];
    const tz = ptsZ[i1] - ptsZ[i0];
    const tl = len3(tx, ty, tz) || 1;
    tanX[i] = tx / tl;
    tanY[i] = ty / tl;
    tanZ[i] = tz / tl;
  }

  return { ptsX, ptsY, ptsZ, tanX, tanY, tanZ, arc, n, phase, maxW, loX, loY, loZ, hiX, hiY, hiZ };
}

const ORAL_ARMS: readonly OralArmSpec[] = [
  // Foremost left-reaching pleated oral arm (reaches gracefully toward the rising lantern motes)
  buildOralArm(-1.35, -0.58, 8.9, 0.54, 0.2, 0.68, 28),
  // Long central-left billowing frilly oral arm
  buildOralArm(-0.32, 0.30, 9.8, 0.46, 1.85, 0.74, 28),
  // Mid-right pleated ribbon arm
  buildOralArm(0.66, -0.44, 8.5, 0.42, 3.35, 0.66, 26),
  // Trailing outer-right ruffled arm
  buildOralArm(1.52, 0.45, 9.1, 0.36, 4.75, 0.62, 26),
];

// Combined AABB around all 4 oral arms for instant ray-skip
const ARMS_LO_X = min(...ORAL_ARMS.map((a) => a.loX));
const ARMS_LO_Y = min(...ORAL_ARMS.map((a) => a.loY));
const ARMS_LO_Z = min(...ORAL_ARMS.map((a) => a.loZ));
const ARMS_HI_X = max(...ORAL_ARMS.map((a) => a.hiX));
const ARMS_HI_Y = max(...ORAL_ARMS.map((a) => a.hiY));
const ARMS_HI_Z = max(...ORAL_ARMS.map((a) => a.hiZ));

let ARM_RUFFLE_HINT = 0;
let ARM_T_HINT = 0;

function sdBoxAABB(
  x: number, y: number, z: number,
  loX: number, loY: number, loZ: number,
  hiX: number, hiY: number, hiZ: number,
): number {
  const dx = max(loX - x, 0, x - hiX);
  const dy = max(loY - y, 0, y - hiY);
  const dz = max(loZ - z, 0, z - hiZ);
  return len3(dx, dy, dz);
}

function sdOralArms(x: number, y: number, z: number): number {
  const bound = sdBoxAABB(x, y, z, ARMS_LO_X, ARMS_LO_Y, ARMS_LO_Z, ARMS_HI_X, ARMS_HI_Y, ARMS_HI_Z);
  if (bound > 0.35) return bound + 0.12;

  let best = 1e6;
  let bestRuffle = 0;
  let bestT = 0;

  for (let k = 0; k < ORAL_ARMS.length; k++) {
    const A = ORAL_ARMS[k];
    const ab = sdBoxAABB(x, y, z, A.loX, A.loY, A.loZ, A.hiX, A.hiY, A.hiZ);
    if (ab > best) continue;

    // Nearest point on polyline
    let minD2 = 1e9;
    let bestPx = 0, bestPy = 0, bestPz = 0;
    let bestTx = 0, bestTy = -1, bestTz = 0;
    let bestS = 0, bestFrac = 0;

    for (let i = 0; i < A.n - 1; i++) {
      const ax = A.ptsX[i], ay = A.ptsY[i], az = A.ptsZ[i];
      const bx = A.ptsX[i + 1] - ax;
      const by = A.ptsY[i + 1] - ay;
      const bz = A.ptsZ[i + 1] - az;
      const l2 = bx * bx + by * by + bz * bz + 1e-10;
      const h = cl01(((x - ax) * bx + (y - ay) * by + (z - az) * bz) / l2);
      const px = ax + bx * h;
      const py = ay + by * h;
      const pz = az + bz * h;
      const vx = x - px;
      const vy = y - py;
      const vz = z - pz;
      const d2 = vx * vx + vy * vy + vz * vz;
      if (d2 < minD2) {
        minD2 = d2;
        bestPx = px;
        bestPy = py;
        bestPz = pz;
        bestTx = A.tanX[i] + (A.tanX[i + 1] - A.tanX[i]) * h;
        bestTy = A.tanY[i] + (A.tanY[i + 1] - A.tanY[i]) * h;
        bestTz = A.tanZ[i] + (A.tanZ[i + 1] - A.tanZ[i]) * h;
        bestS = A.arc[i] + (A.arc[i + 1] - A.arc[i]) * h;
        bestFrac = (i + h) / (A.n - 1);
      }
    }

    // Build ribbon transverse basis (uAxis ~ screen horizontal, wAxis ~ depth)
    const vx = x - bestPx;
    const vy = y - bestPy;
    const vz = z - bestPz;
    // uAxis = normalize(cross(T, (0, 0, 1))) = (bestTy, -bestTx, 0)
    const uLen = len2(bestTy, bestTx) || 1;
    const ux = bestTy / uLen;
    const uy = -bestTx / uLen;
    const wx = -uy * bestTz;
    const wy = ux * bestTz;
    const wz = ux * bestTy - uy * bestTx;
    const wLen = len3(wx, wy, wz) || 1;

    const uCoord = vx * ux + vy * uy;
    const wCoord = (vx * wx + vy * wy + vz * wz) / wLen;

    // Graceful tapered pleated frill width flowing smoothly to delicate curled tips (zero blunt ends!)
    const taper = powPos(1.0 - bestFrac, 1.32) * sstep(0.0, 0.09, bestFrac);
    const pleatWave = sin(bestS * 4.4 + A.phase);
    const fineFrill = sin(bestS * 10.2 + abs(uCoord) * 5.8 + A.phase * 1.7);
    const halfW = A.maxW * taper * (0.72 + 0.28 * sin(bestS * 2.8 + A.phase * 2.1));
    const ribOffW = 0.16 * pleatWave * taper + 0.062 * fineFrill * cl01(abs(uCoord) / max(0.04, halfW));
    const thick = (0.068 * taper + 0.024) + 0.042 * taper * exp(-((uCoord / max(0.05, halfW * 0.35)) ** 2));

    // Distance to pleated 3D ribbon cross-section (smoothly shrinks to fine luminous filament at tip)
    const du = max(0, abs(uCoord) - halfW);
    const dw = max(0, abs(wCoord - ribOffW) - thick);
    const tipR = mix(0.032, 0.012, bestFrac);
    const dRib = len2(du, dw) - tipR;

    if (dRib < best) {
      best = dRib;
      bestRuffle = cl01(abs(uCoord) / max(0.06, halfW)) * (0.65 + 0.35 * (0.5 + 0.5 * fineFrill));
      bestT = bestFrac;
    }
  }

  ARM_RUFFLE_HINT = bestRuffle;
  ARM_T_HINT = bestT;
  return best * 0.68;
}

// ============================================================================
// 4. SCULPTED 3D SDF: HOODED ABYSSAL LANTERN-KEEPER, STAFF & CAGED LANTERN
// ============================================================================
let KEEPER_PART = M_KEEPER_CLOAK;

function sdKeeperAndLantern(x: number, y: number, z: number): number {
  const dx = x - (KEEPER_X + 0.45);
  const dy = y - (KEEPER_Y + 0.85);
  const dz = z - (KEEPER_Z - 0.18);
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > 7.5) return sqrt(distSq) - 2.35;

  const lx = x - KEEPER_X;
  const ly = y - KEEPER_Y;
  const lz = z - KEEPER_Z;

  // --- A. Current-swept billowing hooded cloak (7 sculpted 3D cloth pleat folds) ---
  // Cloak sweeps down from shoulders (ly=1.08) to rock ledge (ly=-0.04) and billows left (-lx) in current
  const hCloak = cl01(1.0 - ly / 1.10);
  const billowX = -0.34 * hCloak * hCloak - 0.14 * hCloak;
  const billowZ = 0.06 * hCloak;
  const cx = lx - billowX;
  const cz = lz - billowZ;
  const cAng = atan2(cz, cx);
  const cRad = len2(cx, cz);
  const folds = 0.042 * sin(cAng * 7.0 + ly * 1.9 + 0.8) * sstep(0.12, 0.88, hCloak);
  const trailLobe = 0.18 * powPos(cl01(-cx / (cRad + 1e-4)), 1.7) * hCloak * hCloak;
  const targetR = 0.155 + 0.24 * hCloak + trailLobe + folds;
  const dBodyCyl = cRad - targetR;
  const dCloakCap = max(dBodyCyl, max(ly - 1.06, -0.05 - ly));

  // Layered shoulder mantle / capelet overhanging the upper cloak
  const mFrac = cl01((1.09 - ly) / 0.36);
  const mRad = len2(lx + 0.03 * mFrac, lz) - (0.165 + 0.145 * mFrac + 0.018 * sin(cAng * 5.0));
  const dMantle = max(mRad, max(ly - 1.09, 0.72 - ly));
  let dCloak = smin(dCloakCap, dMantle, 0.045);

  // Sculpted 3D pointed draped cowl hood (leaning slightly right toward the leviathan, cowl tip swept left)
  const dHead = sdEllipsoid(lx - 0.03, ly - 1.24, lz + 0.02, 0.175, 0.21, 0.175);
  const dCowlTip = sdTapCap(lx, ly, lz, 0.0, 1.32, 0.02, -0.26, 1.19, 0.08, 0.125, 0.032);
  // Subtle recessed dark face aperture facing right-upward toward the lantern & moon-jelly
  const dFaceVoid = sdEllipsoid(lx - 0.135, ly - 1.22, lz + 0.07, 0.105, 0.125, 0.095);
  const dHood = smax(smin(dHead, dCowlTip, 0.06), -dFaceVoid, 0.025);
  dCloak = smin(dCloak, dHood, 0.045);

  // Raised right arm & hanging draped sleeve holding the crooked lantern staff
  const dUpperArm = sdTapCap(lx, ly, lz, 0.10, 0.98, -0.04, 0.36, 1.12, -0.18, 0.088, 0.068);
  const dForeArm = sdTapCap(lx, ly, lz, 0.36, 1.12, -0.18, 0.56, 1.28, -0.28, 0.068, 0.048);
  const dSleeveDrape = sdTapCap(lx, ly, lz, 0.20, 0.90, -0.10, 0.45, 1.04, -0.22, 0.095, 0.045);
  const dArm = smin(smin(dUpperArm, dForeArm, 0.03), dSleeveDrape, 0.04);
  dCloak = smin(dCloak, dArm, 0.035);

  // --- B. Crooked Lantern Staff (planted in basalt, curving into a shepherd's crook above the lantern) ---
  const sx0 = KEEPER_X + 0.34, sy0 = KEEPER_Y - 0.08, sz0 = KEEPER_Z - 0.16;
  const sx1 = KEEPER_X + 0.58, sy1 = KEEPER_Y + 1.26, sz1 = KEEPER_Z - 0.30;
  const sx2 = KEEPER_X + 0.72, sy2 = KEEPER_Y + 1.78, sz2 = KEEPER_Z - 0.40;
  const sx3 = LANTERN_X - 0.12, sy3 = LANTERN_Y + 0.52, sz3 = LANTERN_Z;
  const sx4 = LANTERN_X + 0.02, sy4 = LANTERN_Y + 0.42, sz4 = LANTERN_Z;
  const sx5 = LANTERN_X, sy5 = LANTERN_Y + 0.26, sz5 = LANTERN_Z;

  let dStaff = sdTapCap(x, y, z, sx0, sy0, sz0, sx1, sy1, sz1, 0.034, 0.028);
  dStaff = smin(dStaff, sdTapCap(x, y, z, sx1, sy1, sz1, sx2, sy2, sz2, 0.028, 0.024), 0.02);
  dStaff = smin(dStaff, sdCap(x, y, z, sx2, sy2, sz2, sx3, sy3, sz3, 0.022), 0.02);
  dStaff = smin(dStaff, sdCap(x, y, z, sx3, sy3, sz3, sx4, sy4, sz4, 0.020), 0.02);
  dStaff = smin(dStaff, sdCap(x, y, z, sx4, sy4, sz4, sx5, sy5, sz5, 0.014), 0.015);

  // --- C. Detailed 3D Caged Bioluminescent Hanging Lantern ---
  const qx = x - LANTERN_X;
  const qy = y - LANTERN_Y;
  const qz = z - LANTERN_Z;
  const qRad = len2(qx, qz);

  // Glowing faceted crystal/orb core inside the cage
  const dCore = len3(qx, qy * 0.88, qz) - 0.118;

  // Conical roof cap, bail ring, lower base collar, bottom drip finial, and 4 slender vertical iron bars
  const capSlope = qRad - cl(0.185 - (qy - 0.12) * 1.05, 0.022, 0.185);
  const dRoof = max(capSlope, max(qy - 0.255, 0.115 - qy));
  const dBase = max(qRad - 0.145, abs(qy + 0.145) - 0.026);
  const dFinial = sdTapCap(qx, qy, qz, 0, -0.15, 0, 0, -0.255, 0, 0.042, 0.008);
  const dBail = len2(len2(qx, qy - 0.26) - 0.032, qz) - 0.011;

  // 4 slender vertical wrought-iron cage ribs spaced at 45, 135, 225, 315 deg
  const barR = 0.132;
  const bOff = barR * 0.7071;
  const dBars = max(
    min(
      min(len2(qx - bOff, qz - bOff), len2(qx + bOff, qz - bOff)),
      min(len2(qx - bOff, qz + bOff), len2(qx + bOff, qz + bOff)),
    ) - 0.012,
    abs(qy) - 0.145,
  );
  const dCage = min(min(dRoof, dBase), min(min(dFinial, dBail), dBars));

  let best = dCloak;
  KEEPER_PART = M_KEEPER_CLOAK;
  if (dStaff < best) {
    best = dStaff;
    KEEPER_PART = M_KEEPER_STAFF;
  }
  if (dCage < best) {
    best = dCage;
    KEEPER_PART = M_LANTERN_CAGE;
  }
  if (dCore < best) {
    best = dCore;
    KEEPER_PART = M_LANTERN_CORE;
  }
  return best * 0.9;
}

// ============================================================================
// 5. SCULPTED 3D SDF: JAGGED STRIATED BASALT OUTCROP & ABYSSAL SEAFLOOR
// ============================================================================
// Foreground left rocky abyssal cliff outcrop supporting the lantern-keeper
function basaltHeight(x: number, z: number): number {
  // Promontory plateau right under the keeper at (-3.38, 9.65) -> y = -0.58,
  // plunging steeply into the dark trench to the right (x > -1.8) and behind (z > 12.2)
  const dx = x - (KEEPER_X + 0.18);
  const dz = z - KEEPER_Z;

  // Smooth promontory ridge sloping gently left (extending for 16:9!) and plunging sharply right
  const rightDrop = dx > 0 ? dx * dx * 0.34 + dx * 0.42 : dx * dx * 0.025;
  const depthDrop = dz > 0 ? dz * dz * 0.14 : dz * dz * 0.08;
  const ridgeBase = KEEPER_Y - rightDrop - depthDrop;

  // Fractured angular basalt rock terraces & stepped volcanic shelves
  const nMacro = fbm(x * 0.42 + 4.1, z * 0.38 - 2.3, 41, 3) - 0.5;
  const nFacet = abs(vnoise(x * 1.15 - 1.4, z * 1.05 + 3.7, 47) - 0.5) * 2.0;
  // Flat standing foothold right beneath the keeper's boots so boots sit cleanly on rock
  const standMask = 1.0 - exp(-((x - KEEPER_X) * (x - KEEPER_X) + (z - KEEPER_Z) * (z - KEEPER_Z)) / 0.55);
  return ridgeBase + (nMacro * 0.48 + (nFacet - 0.5) * 0.20) * standMask;
}

function sdBasaltOutcrop(x: number, y: number, z: number): number {
  // Fast spatial reject outside the lower-left outcrop zone
  if (x > 2.8 || y > 0.35 || z > 15.8 || z < 3.5) {
    return len3(max(0, x - 2.8), max(0, y - 0.35), max(0, max(3.5 - z, z - 15.8))) + 0.2;
  }
  const h = basaltHeight(x, z);
  // Horizontal volcanic basalt strata striations carved along the cliff face
  const strata = sin(y * 9.5 + fbm(x * 0.7, z * 0.7, 53, 2) * 2.4) * 0.032;
  const crack = abs(vnoise(x * 1.8 + y * 0.6, z * 1.5, 59) - 0.5);
  const crevice = (1.0 - sstep(0.0, 0.075, crack)) * 0.045;
  return (y - h + strata + crevice) * 0.62;
}

// Distant abyssal trench seafloor (visible in lower background & 9:16 lower trench)
function seafloorHeight(x: number, z: number): number {
  const zT = cl01((z - 16.0) / 26.0);
  const canyon = -4.35 + 1.55 * zT + 0.55 * sin(x * 0.26 + 0.9) + 0.85 * (fbm(x * 0.14, z * 0.12, 71, 3) - 0.5);
  return canyon;
}

function sdSeafloor(x: number, y: number, z: number): number {
  if (z < 14.5 || y > -1.3) {
    return len2(max(0, 14.5 - z), max(0, y + 1.3)) + 0.2;
  }
  return (y - seafloorHeight(x, z)) * 0.72;
}

// ============================================================================
// 6. SCULPTED 3D SDF: LAYERED BRANCHING DEEP-SEA CORAL FOREST & RIGHT KELP
// ============================================================================
interface CoralSpec {
  readonly x: number;
  readonly z: number;
  readonly baseY: number;
  readonly h: number;
  readonly seed: number;
  readonly lean: number;
  readonly pods: readonly V3[];
}

const CORAL_SPECS: readonly CoralSpec[] = (() => {
  const raw: readonly [number, number, number, number, number][] = [
    // [x, z, height, lean, seed] — kept clear of the keeper's hooded silhouette & lantern halo!
    [-16.2, 26.5, 5.2, 0.16, 101], // 16:9 far-left flank
    [-11.8, 25.0, 4.8, 0.14, 107], // left framing edge (well left of keeper)
    [-0.6, 29.5, 4.1, -0.14, 127], // deep midground behind tentacles
    [3.6, 32.0, 4.4, 0.14, 131],   // central-right deep abyss
    [7.4, 27.5, 5.0, -0.12, 137],  // right midground
    [10.4, 24.5, 5.4, -0.18, 149], // right flank
    [14.8, 26.5, 6.0, -0.14, 151], // 16:9 far-right flank
  ];
  return raw.map(([x, z, h, lean, seed]) => {
    const baseY = seafloorHeight(x, z) - 0.35;
    const pods: V3[] = [];
    for (let b = 0; b < 4; b++) {
      const f = 0.34 + b * 0.19;
      const side = b & 1 ? 1 : -1;
      const midX = x + lean * h * f + 0.25 * sin(f * 5.0 + seed);
      const midY = baseY + h * f;
      const tipX = midX + side * (0.72 + 0.45 * hash1(seed, b * 3 + 1)) * (1.15 - 0.35 * f);
      const tipY = midY + 0.65 + 0.35 * hash1(seed, b * 3 + 2);
      const tipZ = z + (hash1(seed, b * 3 + 3) - 0.5) * 0.65;
      pods.push([tipX, tipY, tipZ]);
    }
    // Crown tip pod
    pods.push([x + lean * h + 0.22 * sin(5.0 + seed), baseY + h + 0.08, z]);
    return { x, z, baseY, h, seed, lean, pods };
  });
})();

let CORAL_IS_POD = false;

function sdCoralForest(x: number, y: number, z: number): number {
  if (z < 19.5 || z > 35.5 || y > 3.6) {
    return len2(max(0, max(19.5 - z, z - 35.5)), max(0, y - 3.6)) + 0.3;
  }
  let best = 1e6;
  let isPod = false;

  for (let k = 0; k < CORAL_SPECS.length; k++) {
    const C = CORAL_SPECS[k];
    const bdx = x - C.x;
    const bdz = z - C.z;
    const cylR = len2(bdx, bdz);
    if (cylR > 2.45) {
      const bd = cylR - 2.1;
      if (bd < best) {
        best = bd;
        isPod = false;
      }
      continue;
    }
    if (y > C.baseY + C.h + 1.4) continue;

    // Tapered organic curving main coral trunk
    const t = cl01((y - C.baseY) / C.h);
    const tx = C.x + C.lean * C.h * t + 0.25 * sin(t * 5.0 + C.seed);
    const tr = mix(0.24, 0.065, t);
    const dTrunk = max(len2(x - tx, z - C.z) - tr, max(y - (C.baseY + C.h), C.baseY - y));
    let dC = dTrunk;

    // 4 alternating forked coral branches + glowing polyp pods at branch tips
    for (let b = 0; b < 4; b++) {
      const f = 0.34 + b * 0.19;
      const ax = C.x + C.lean * C.h * f + 0.25 * sin(f * 5.0 + C.seed);
      const ay = C.baseY + C.h * f;
      const pod = C.pods[b];
      const dBr = sdTapCap(x, y, z, ax, ay, C.z, pod[0], pod[1], pod[2], 0.11 * (1.1 - 0.4 * f), 0.048);
      dC = smin(dC, dBr, 0.08);
      const dPod = len3(x - pod[0], y - pod[1], z - pod[2]) - 0.135;
      if (dPod < best) {
        best = dPod;
        isPod = true;
      }
    }
    const crownPod = C.pods[4];
    const dCrown = len3(x - crownPod[0], y - crownPod[1], z - crownPod[2]) - 0.145;
    if (dCrown < best) {
      best = dCrown;
      isPod = true;
    }
    if (dC < best) {
      best = dC;
      isPod = false;
    }
  }

  CORAL_IS_POD = isPod;
  return best * 0.9;
}

// Foreground right swaying abyssal kelp frond (bold silhouetted framing blade, rim-lit by leviathan)
function sdRightKelp(x: number, y: number, z: number): number {
  const kx = 5.76 + 0.26 * sin(y * 0.68 + 0.5);
  const kz = 10.65;
  const dx = x - kx;
  const dz = z - kz;
  if (abs(dx) > 1.35 || abs(dz) > 1.35) {
    return len2(max(0, abs(dx) - 0.9), max(0, abs(dz) - 0.9)) + 0.15;
  }
  const bladeW = 0.34 + 0.11 * sin(y * 1.85 + 1.1) + 0.04 * sin(y * 4.2);
  // Subtle raised central midrib + undulating S-wave blade cross-section
  const dzWave = dz - 0.07 * sin(dx * 5.2 + y * 1.4);
  const midrib = 0.035 * exp(-((dx / 0.09) ** 2));
  return sdBox(dx, 0, dzWave, bladeW, 18.0, 0.07 + midrib) - 0.025;
}

// ============================================================================
// 7. SCULPTED 3D SDF: 6 DISTANT TRANSLUCENT SATELLITE MOON-JELLIES
// ============================================================================
interface SatJellySpec {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly r: number;
  readonly roll: number;
  readonly seed: number;
}

const SAT_JELLIES: readonly SatJellySpec[] = [
  // Upper-left deep trench (cleanly inside 4:3)
  { cx: -9.6, cy: 8.6, cz: 25.5, r: 1.02, roll: -0.26, seed: 201 },
  // Upper-center-left peeking gracefully above the left dome shoulder (completely inside 4:3!)
  { cx: -5.4, cy: 11.4, cz: 29.8, r: 0.72, roll: 0.32, seed: 211 },
  // Mid-lower left behind outcrop
  { cx: -11.4, cy: 0.85, cz: 25.0, r: 0.74, roll: -0.14, seed: 223 },
  // Lower-right deep trench (cleanly inside 4:3)
  { cx: 9.8, cy: -2.2, cz: 25.2, r: 0.92, roll: -0.44, seed: 229 },
  // High upper-right abyss (completely outside 4:3, visible in 9:16 portrait extension!)
  { cx: 4.8, cy: 19.4, cz: 29.5, r: 0.96, roll: 0.22, seed: 233 },
  // Far-left flank (completely outside 4:3, visible in 16:9 widescreen extension!)
  { cx: -18.8, cy: 4.9, cz: 26.8, r: 1.05, roll: -0.30, seed: 241 },
  // Far-right flank (completely outside 4:3, visible in 16:9 widescreen extension!)
  { cx: 18.2, cy: 7.4, cz: 27.5, r: 0.94, roll: 0.28, seed: 251 },
];

let SAT_HIT_IDX = -1;

function sdSatJellies(x: number, y: number, z: number): number {
  if (z < 21.5 || z > 33.5) return max(21.5 - z, z - 33.5) + 0.35;
  let best = 1e6;
  let bestIdx = -1;
  for (let k = 0; k < SAT_JELLIES.length; k++) {
    const S = SAT_JELLIES[k];
    const dx = x - S.cx;
    const dy = y - S.cy;
    const dz = z - S.cz;
    const dist2 = dx * dx + dy * dy + dz * dz;
    const boundR = S.r * 1.45;
    if (dist2 > boundR * boundR * 2.2) {
      const bd = sqrt(dist2) - boundR;
      if (bd < best) best = bd;
      continue;
    }
    const cr = cos(S.roll);
    const sr = sin(S.roll);
    const lx = dx * cr - dy * sr;
    const ly = dx * sr + dy * cr;
    const dOuter = sdEllipsoid(lx, ly, dz, S.r, S.r * 0.58, S.r);
    const dInner = sdEllipsoid(lx, ly + S.r * 0.18, dz, S.r * 0.86, S.r * 0.45, S.r * 0.86);
    const dBell = smax(smax(dOuter, -dInner, S.r * 0.14), -S.r * 0.04 - ly, S.r * 0.1);
    if (dBell < best) {
      best = dBell;
      bestIdx = k;
    }
  }
  SAT_HIT_IDX = bestIdx;
  return best * 0.9;
}

// ============================================================================
// 8. COMBINED SCENE MAPS (OPAQUE SCENE, TRANSLUCENT BELL, FULL SOLID MAQUETTE)
// ============================================================================
// Opaque environment + solid actors (excludes the translucent Leviathan bell so rays can pass through it!)
function mapOpaque(x: number, y: number, z: number): number {
  let d = sdBasaltOutcrop(x, y, z);
  HIT_MAT = M_BASALT;

  const dk = sdKeeperAndLantern(x, y, z);
  if (dk < d) {
    d = dk;
    HIT_MAT = KEEPER_PART;
  }

  const dKelp = sdRightKelp(x, y, z);
  if (dKelp < d) {
    d = dKelp;
    HIT_MAT = M_KELP;
  }

  const dArms = sdOralArms(x, y, z);
  if (dArms < d) {
    d = dArms;
    HIT_MAT = M_ORAL_ARM;
  }

  const dFloor = sdSeafloor(x, y, z);
  if (dFloor < d) {
    d = dFloor;
    HIT_MAT = M_SEAFLOOR;
  }

  const dCoral = sdCoralForest(x, y, z);
  if (dCoral < d) {
    d = dCoral;
    HIT_MAT = CORAL_IS_POD ? M_CORAL_POD : M_CORAL;
  }

  const dSat = sdSatJellies(x, y, z);
  if (dSat < d) {
    d = dSat;
    HIT_MAT = M_SAT_JELLY;
  }

  return d;
}

// Full solid maquette map (includes Leviathan bell & internal gonads for Base Tone / Normals / Geometry peels)
function mapAllSolid(x: number, y: number, z: number): number {
  let d = mapOpaque(x, y, z);
  const dBell = sdJellyBell(x, y, z);
  if (dBell < d) {
    d = dBell;
    HIT_MAT = M_JELLY_BELL;
  }
  const dGon = sdJellyGonads(x, y, z);
  if (dGon < d) {
    d = dGon;
    HIT_MAT = M_JELLY_GONAD;
  }
  return d;
}

// ============================================================================
// 9. RAYMARCHERS, NORMALS, AO & LANTERN SHADOWS
// ============================================================================
function marchOpaque(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tStart: number,
  tMax: number,
  maxSteps = 128,
): number {
  let t = tStart;
  for (let i = 0; i < maxSteps; i++) {
    const d = mapOpaque(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.0012 * t + 0.0012) return t;
    t += d;
    if (t > tMax) break;
  }
  return -1;
}

function marchAllSolid(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number,
  maxSteps = 136,
): number {
  let t = 0.05;
  for (let i = 0; i < maxSteps; i++) {
    const d = mapAllSolid(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.0012 * t + 0.0012) return t;
    t += d;
    if (t > tMax) break;
  }
  return -1;
}

// Dedicated fast raymarch against ONLY the Leviathan bell (bounded by sphere radius 7.1 around JELLY_C)
function intersectSphere(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number,
  r: number,
): [number, number] | null {
  const lx = ox - cx;
  const ly = oy - cy;
  const lz = oz - cz;
  const b = lx * dx + ly * dy + lz * dz;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = sqrt(disc);
  const t0 = max(0.05, -b - s);
  const t1 = -b + s;
  if (t1 < 0.05) return null;
  return [t0, t1];
}

function marchJellyBell(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
): number {
  const span = intersectSphere(ox, oy, oz, dx, dy, dz, JELLY_C[0], JELLY_C[1], JELLY_C[2], 7.05);
  if (!span) return -1;
  let t = span[0];
  const tEnd = span[1];
  for (let i = 0; i < 68; i++) {
    const d = sdJellyBell(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.004) return t;
    t += d;
    if (t > tEnd) break;
  }
  return -1;
}

function marchJellyGonads(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
): number {
  const span = intersectSphere(ox, oy, oz, dx, dy, dz, JELLY_C[0], JELLY_C[1], JELLY_C[2], 4.6);
  if (!span) return -1;
  let t = span[0];
  const tEnd = span[1];
  for (let i = 0; i < 52; i++) {
    const d = sdJellyGonads(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.004) return t;
    t += d;
    if (t > tEnd) break;
  }
  return -1;
}

function calcNormalOpaque(x: number, y: number, z: number, e: number): V3 {
  const a = mapOpaque(x + e, y - e, z - e);
  const b = mapOpaque(x - e, y - e, z + e);
  const c = mapOpaque(x - e, y + e, z - e);
  const d = mapOpaque(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

function calcNormalAll(x: number, y: number, z: number, e: number): V3 {
  const a = mapAllSolid(x + e, y - e, z - e);
  const b = mapAllSolid(x - e, y - e, z + e);
  const c = mapAllSolid(x - e, y + e, z - e);
  const d = mapAllSolid(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

function calcNormalBell(x: number, y: number, z: number, e: number): V3 {
  const a = sdJellyBell(x + e, y - e, z - e);
  const b = sdJellyBell(x - e, y - e, z + e);
  const c = sdJellyBell(x - e, y + e, z - e);
  const d = sdJellyBell(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

function calcNormalGonad(x: number, y: number, z: number, e: number): V3 {
  const a = sdJellyGonads(x + e, y - e, z - e);
  const b = sdJellyGonads(x - e, y - e, z + e);
  const c = sdJellyGonads(x - e, y + e, z - e);
  const d = sdJellyGonads(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

// Soft raymarched shadow cast by the lantern-keeper onto the striated basalt outcrop
function lanternShadow(ox: number, oy: number, oz: number): number {
  const lx = LANTERN_X - ox;
  const ly = LANTERN_Y - oy;
  const lz = LANTERN_Z - oz;
  const dist = len3(lx, ly, lz);
  if (dist < 0.25) return 1.0;
  const dx = lx / dist;
  const dy = ly / dist;
  const dz = lz / dist;
  let t = 0.06;
  let res = 1.0;
  const limit = dist - 0.18;
  for (let i = 0; i < 26 && t < limit; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = min(sdBasaltOutcrop(px, py, pz), sdKeeperAndLantern(px, py, pz));
    if (KEEPER_PART === M_LANTERN_CORE) {
      t += 0.08;
      continue;
    }
    if (d < 0.004) return 0.08;
    res = min(res, (5.5 * d) / t);
    t += max(d, 0.045);
  }
  return cl01(res);
}

function calcAO(px: number, py: number, pz: number, n: V3, stepScale: number, useAll: boolean): number {
  let occ = 0;
  let w = 1.0;
  for (let k = 1; k <= 3; k++) {
    const h = stepScale * k;
    const d = useAll
      ? mapAllSolid(px + n[0] * h, py + n[1] * h, pz + n[2] * h)
      : mapOpaque(px + n[0] * h, py + n[1] * h, pz + n[2] * h);
    occ += (h - d) * w;
    w *= 0.55;
  }
  return cl01(1.0 - (1.75 * occ) / stepScale);
}

// ============================================================================
// 10. ABYSSAL BACKDROP, LIGHTING & TRANSLUCENT MOON-JELLY VOLUMETRIC SHADING
// ============================================================================
const [JELLY_SCR_X, JELLY_SCR_Y] = projectPoint(JELLY_C[0], JELLY_C[1], JELLY_C[2]);
const [LANT_SCR_X, LANT_SCR_Y] = projectPoint(LANTERN_X, LANTERN_Y, LANTERN_Z);

function lanternLightAt(x: number, y: number, z: number): number {
  const dx = x - LANTERN_X;
  const dy = y - LANTERN_Y;
  const dz = z - LANTERN_Z;
  const d2 = dx * dx + dy * dy + dz * dz;
  const boost = 1.0 + 0.20 * AUDIO_TRANSIENT;
  return (2.65 / (1.0 + d2 * 0.92) + 0.45 * exp(-d2 * 0.14)) * boost;
}

function jellyLightAt(x: number, y: number, z: number): number {
  const dx = x - JELLY_C[0];
  const dy = y - JELLY_C[1];
  const dz = z - JELLY_C[2];
  const d2 = dx * dx + dy * dy + dz * dz;
  const pulse = 1.0 + 0.14 * AUDIO_SUB;
  return (1.65 * exp(-d2 / 86.0) + 0.42 * exp(-d2 / 290.0)) * pulse;
}

// Foreground volumetric lantern halo scattering in the water column IN FRONT of distant corals/seafloor
function sampleLanternMistHalo(rx: number, ry: number): number {
  const lantBoost = 1.0 + 0.18 * AUDIO_TRANSIENT;
  const ldx = (rx - LANT_SCR_X) / 40.0;
  const ldy = (ry - LANT_SCR_Y) / 40.0;
  const lR2 = ldx * ldx + ldy * ldy;
  return (1.72 * exp(-lR2 * 2.55) + 0.76 * exp(-lR2 * 0.52)) * lantBoost;
}

// Midground volumetric Moon-Jelly halo scattering softly in front of the distant abyssal seafloor
function sampleJellyMistHalo(rx: number, ry: number): number {
  const pulse = 1.0 + 0.12 * AUDIO_SUB;
  const jdx = (rx - (JELLY_SCR_X + 10)) / 146.0;
  const jdy = (ry - (JELLY_SCR_Y + 8)) / 108.0;
  const jR2 = jdx * jdx + jdy * jdy;
  return (1.12 * exp(-jR2 * 1.18) + 0.44 * exp(-jR2 * 0.42)) * pulse;
}

// Abyssal backdrop: grainy cobalt-and-indigo dry-chalk atmosphere around the leviathan, diagonal shafts,
// and lantern burst, fading gracefully into quiet #16182E deep-indigo rag paper in outer trench corners
function sampleAbyssBackdrop(rx: number, ry: number): [number, number, number] {
  const jHalo = sampleJellyMistHalo(rx, ry);
  const lHalo = sampleLanternMistHalo(rx, ry);

  // Sweeping diagonal abyssal light shafts descending from upper-right in dry chalk
  const shaftCoord = rx * 0.030 - ry * 0.016;
  const shaftPattern = powPos(0.5 + 0.5 * sin(shaftCoord * 1.9 + 0.6), 2.4) * (0.45 + 0.55 * vnoise(rx * 0.016, ry * 0.016, 17));
  const upperRightMask = sstep(155, 390, rx) * sstep(255, 16, ry);
  const shafts = shaftPattern * upperRightMask * 0.96;

  // Powdery dry-chalk abyssal current smudges across the diagonal interaction corridor
  const cloud = fbm(rx * 0.0105 + 2.1, ry * 0.0135 - 1.4, 3, 3);
  const centerEnv = exp(-(((rx - 252) / 215) ** 2 + ((ry - 178) / 165) ** 2) * 0.85);
  const wash = (0.28 + 0.72 * cloud) * centerEnv * 0.76;

  const v = wash + jHalo + lHalo * 0.88 + shafts;
  const g = cl01(lHalo * 0.62 + jHalo * 0.14);
  return [v, g, -0.56];
}

// Shade an opaque ray hit
function shadeOpaqueHit(
  mat: number,
  hx: number, hy: number, hz: number,
  dx: number, dy: number, dz: number,
  t: number,
  bgV: number,
): [number, number, number] {
  // Returns [val, glow, strokeAngle]
  const eps =
    mat === M_KEEPER_CLOAK || mat === M_KEEPER_STAFF || mat === M_LANTERN_CAGE || mat === M_LANTERN_CORE
      ? 0.004
      : mat === M_ORAL_ARM
        ? 0.008
        : 0.0022 * t + 0.006;
  const n = calcNormalOpaque(hx, hy, hz, eps);
  const ndv = cl01(-(n[0] * dx + n[1] * dy + n[2] * dz));
  const fresnel = powPos(1.0 - ndv, 2.15);

  // Direction to lantern light
  const lx = LANTERN_X - hx;
  const ly = LANTERN_Y - hy;
  const lz = LANTERN_Z - hz;
  const lDist = len3(lx, ly, lz) || 1;
  const ndLantern = cl01((n[0] * lx + n[1] * ly + n[2] * lz) / lDist);
  const lantI = lanternLightAt(hx, hy, hz);

  // Direction to colossal Moon-Jelly Leviathan
  const jx = JELLY_C[0] - hx;
  const jy = JELLY_C[1] - hy;
  const jz = JELLY_C[2] - hz;
  const jDist = len3(jx, jy, jz) || 1;
  const ndJelly = cl01((n[0] * jx + n[1] * jy + n[2] * jz) / jDist);
  const jellyI = jellyLightAt(hx, hy, hz);

  // Screen-space flow tangent derived from true 3D surface normal
  const normalFlowAng = atan2(-n[1], n[0]) + PI * 0.5;

  if (mat === M_LANTERN_CORE) {
    return [4.45 + 0.25 * AUDIO_TRANSIENT, 1.0, 0.0];
  }

  if (mat === M_LANTERN_CAGE) {
    // Wrought-iron lantern frame: deep dark silhouette with blazing inner rim from the crystal core
    const innerRim = powPos(1.0 - ndv, 1.45) * 2.25;
    const topCap = cl01(n[1]) * 0.85 * jellyI;
    return [0.08 + innerRim + topCap, 0.35 * innerRim, 1.57];
  }

  if (mat === M_KEEPER_CLOAK || mat === M_KEEPER_STAFF) {
    const ao = calcAO(hx, hy, hz, n, 0.06, false);
    // Crisp iconic backlit & lantern-sculpted 3D cloak: deep dark indigo core with blazing seafoam/white lantern rim!
    const lantLit = powPos(ndLantern, 0.95) * lantI * 1.85;
    const lantRim = powPos(1.0 - ndv, 1.55) * cl01(0.28 + 0.72 * ndLantern) * lantI * 2.15;
    const jellyRim = powPos(1.0 - ndv, 2.0) * cl01(0.25 + 0.75 * ndJelly) * 1.55;
    const v = (0.03 + lantLit * 0.85 + lantRim + jellyRim * 0.78) * (0.42 + 0.58 * ao);
    const g = cl01(lantRim * 0.25);
    const ang = mat === M_KEEPER_STAFF ? 1.45 : mix(1.48, normalFlowAng, 0.35);
    return [v, g, ang];
  }

  if (mat === M_BASALT) {
    const ao = calcAO(hx, hy, hz, n, 0.14, false);
    const sh = lanternShadow(hx + n[0] * 0.03, hy + n[1] * 0.03, hz + n[2] * 0.03);
    const rockGrain = fbm(hx * 1.5, hz * 1.35 + hy * 2.1, 83, 3);
    const strataLine = sstep(0.56, 0.94, sin(hy * 9.5 + rockGrain * 2.4));

    // Crisp illuminated basalt promontory crest & striated horizontal chalk ledges under the lantern-keeper!
    const lantDiff = powPos(ndLantern, 0.82) * lantI * sh * 2.15;
    const ridgeRim = powPos(cl01(n[1] * 0.85 + ndLantern * 0.25), 2.4) * (1.55 * lantI * sh + 1.25 * jellyI);
    const cliffBody = sstep(-3.0, -0.55, hy);
    const strataHighlight = strataLine * (0.48 + 0.72 * lantI * sh + 0.42 * jellyI) * cliffBody;

    const v =
      (0.04 + (lantDiff + ridgeRim * 1.15) * (0.70 + 0.42 * rockGrain) + strataHighlight) *
      (0.42 + 0.58 * ao);
    const g = cl01(ridgeRim * 0.20);
    return [v, g, 0.08 + 0.18 * n[0]];
  }

  if (mat === M_ORAL_ARM) {
    // Sculpted 3D translucent pleated oral arms curling toward the lantern:
    // luminous periwinkle pleated core with bright seafoam-white curling frill edges!
    const frill = ARM_RUFFLE_HINT;
    const armT = ARM_T_HINT;
    const subRim = powPos(1.0 - ndv, 1.35);
    const tipFade = 1.0 - 0.32 * armT * armT;
    const lantKiss = lantI * 0.55 * sstep(0.42, 1.0, armT);
    const bodyV = (1.42 + 1.75 * subRim + 1.48 * frill * (0.50 + 0.50 * subRim) + 0.48 * ndJelly) * tipFade + lantKiss;
    const v = mix(bgV * 0.38 + 0.92, bodyV, 0.86);
    const g = cl01((0.18 + 0.48 * subRim + 0.44 * frill) * tipFade);
    return [v, g, normalFlowAng];
  }

  if (mat === M_SAT_JELLY) {
    // Distant sculpted 3D translucent satellite moon-jellies receding into abyssal depth
    const depthFade = sstep(35.0, 21.0, t);
    const domeRim = powPos(1.0 - ndv, 1.85);
    const coreGlow = exp(-((1.0 - ndv) * 2.6)) * 0.55;
    const v = bgV * 0.42 + (0.68 + 2.15 * domeRim + coreGlow + 0.48 * cl01(n[1])) * (0.58 + 0.42 * depthFade);
    const g = cl01((0.12 + 0.45 * domeRim) * (0.6 + 0.4 * depthFade));
    return [v, g, normalFlowAng];
  }

  if (mat === M_CORAL_POD) {
    const depthFade = sstep(36.0, 20.0, t);
    const v = (2.65 + 1.15 * (0.4 + 0.6 * ndv)) * (0.58 + 0.42 * depthFade);
    return [v, 0.65 * depthFade, 0.0];
  }

  if (mat === M_CORAL) {
    const depthFade = sstep(36.0, 20.0, t);
    const rim = powPos(1.0 - ndv, 1.75) * (0.45 + 0.55 * ndJelly);
    const v = (0.24 + 0.48 * jellyI + 0.95 * rim + 0.28 * cl01(n[0] * 0.5 + n[1] * 0.5)) * (0.40 + 0.60 * depthFade);
    return [v, cl01(rim * 0.14), 1.48];
  }

  if (mat === M_SEAFLOOR) {
    // Deep abyssal seafloor softly veiled by the water column (no sharp horizon cutoff against the abyssal chalk wash!)
    const depthFade = sstep(40.0, 16.0, t);
    const grain = fbm(hx * 0.36, hz * 0.36, 97, 2);
    const pool = (jellyI * 0.44 + lantI * 0.42) * (0.55 + 0.55 * grain) * depthFade;
    // Preserve foreground abyssal water-column scattering smoothly across the distant trench floor
    const v = max(pool, bgV * (0.72 + 0.24 * (1.0 - depthFade)));
    return [v, 0.0, -0.56];
  }

  if (mat === M_KELP) {
    // Foreground right abyssal kelp frond: bold dark indigo blade with subtle leaf texture + crisp bioluminescent left rim
    const leftFacing = cl01(-n[0] * 0.90 + n[1] * 0.22 + n[2] * 0.18);
    const rim = powPos(1.0 - ndv, 2.0) * leftFacing * (1.45 + 1.25 * jellyI);
    const vein = exp(-(((hx - (5.76 + 0.26 * sin(hy * 0.68 + 0.5))) / 0.07) ** 2)) * 0.38 * jellyI;
    const v = 0.03 + rim + vein;
    return [v, cl01(rim * 0.14), 1.52];
  }

  return [bgV, 0.0, -0.58];
}

// Full volumetric translucent shading of the Moon-Jelly Leviathan bell + internal 3D horseshoe gonads + radial canals
function compositeLeviathanBell(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tOpaque: number,
  behindV: number,
  behindG: number,
  behindAng: number,
): [number, number, number, number] {
  // Returns [val, glow, strokeAngle, depthForTentacles]
  const tBell = marchJellyBell(ox, oy, oz, dx, dy, dz);
  if (tBell < 0 || (tOpaque > 0 && tOpaque < tBell)) {
    return [behindV, behindG, behindAng, tOpaque > 0 ? tOpaque : 1e6];
  }

  const hx = ox + dx * tBell;
  const hy = oy + dy * tBell;
  const hz = oz + dz * tBell;
  const n = calcNormalBell(hx, hy, hz, 0.012);
  toJellyLocal(hx, hy, hz);
  const lx = JLX;
  const ly = JLY;
  const lz = JLZ;

  const rad = len2(lx, lz);
  const rNorm = cl01(rad / JELLY_R);
  const ang = atan2(lz, lx);

  const ndv = cl01(abs(n[0] * dx + n[1] * dy + n[2] * dz));
  // Crisp, delicate Fresnel silhouette rim: upper crown & outer dome glow brightly while lower front skirt
  // stays translucent cobalt-periwinkle down to a taut lacy scalloped perimeter!
  const upperBias = sstep(-0.15, 0.75, ly / JELLY_H);
  const fresnel = powPos(1.0 - ndv, 2.85) * (0.72 + 0.45 * upperBias);
  const rimThick = powPos(rNorm, 7.5);
  const pulse = 1.0 + 0.14 * AUDIO_SUB;

  // 16 crisp luminous radial canals curving through the translucent dome from apex to scalloped margin
  const canalWave = abs(sin(ang * 8.0));
  const canalLine = powPos(cl01(1.0 - canalWave * 7.8), 1.85) * sstep(0.15, 0.44, rNorm) * sstep(0.99, 0.88, rNorm);
  // Crisp concentric ring-canal tracing the scalloped margin
  const ringCanal = exp(-(((rNorm - 0.962) / 0.022) ** 2)) * 1.35;

  // Sculpted 3D translucent dome crown sheen (upper-left arc catching pale chalk white highlight)
  const specDir = unit3(-0.36, 0.86, -0.36);
  const hVec = unit3(specDir[0] - dx, specDir[1] - dy, specDir[2] - dz);
  const crownSheen = powPos(cl01(n[0] * hVec[0] + n[1] * hVec[1] + n[2] * hVec[2]), 10.5) * 1.95 * sstep(0.20, 0.78, ly / JELLY_H);
  // Taut bright lacy outer scalloped perimeter rim
  const marginBlaze = sstep(0.945, 0.996, rNorm) * 1.85;

  // Translucent dome base: deep cobalt/periwinkle gelatinous body (#3C44B8..#5268F2) framing the glowing gonads!
  const opacity = cl01(0.38 + 0.56 * fresnel + 0.30 * rimThick + 0.24 * canalLine);
  const bellV =
    (0.72 +
      2.65 * fresnel +
      1.10 * rimThick +
      1.18 * canalLine +
      ringCanal +
      crownSheen +
      marginBlaze) *
    pulse;

  let finalV = mix(behindV * 0.44 + 0.56, bellV, opacity);
  let finalG = max(behindG * 0.35, cl01(0.66 * fresnel + 0.44 * rimThick + 0.26 * canalLine));

  // Raymarch the 4 sculpted 3D internal horseshoe gonads nested inside the translucent bell vault!
  // Softly luminous seafoam-to-white crescent filaments with subtle internal scatter glow (never chunky solid blobs!)
  const tGon = marchJellyGonads(ox, oy, oz, dx, dy, dz);
  if (tGon > 0 && (tOpaque < 0 || tGon < tOpaque)) {
    const gx = ox + dx * tGon;
    const gy = oy + dy * tGon;
    const gz = oz + dz * tGon;
    const gn = calcNormalGonad(gx, gy, gz, 0.006);
    const gNdv = cl01(abs(gn[0] * dx + gn[1] * dy + gn[2] * dz));
    // Luminous seafoam outer tube wall rising smoothly to a crisp titanium-white filament core!
    const gonadV = (2.35 + 1.55 * powPos(gNdv, 1.35)) * pulse;
    finalV = max(finalV, gonadV);
    finalG = max(finalG, cl01(0.50 + 0.42 * gNdv));
  }

  // Directional pastel chalk strokes wrap concentrically around the 3D domed curvature!
  const [sx, sy] = projectPoint(hx, hy, hz);
  const domeWrapAng = atan2(sy - JELLY_SCR_Y, sx - JELLY_SCR_X) + PI * 0.5;
  return [finalV, finalG, domeWrapAng, tBell];
}

// ============================================================================
// 11. 3D MARGINAL TENTACLE FILAMENTS, SATELLITE TENDRILS & LANTERN MOTE ARC
// ============================================================================
interface ProjectedCurve {
  readonly xs: Float32Array;
  readonly ys: Float32Array;
  readonly zs: Float32Array;
  readonly vs: Float32Array;
  readonly gs: Float32Array;
  readonly rad: number;
}

const LEVIATHAN_TENTACLES: readonly ProjectedCurve[] = (() => {
  const rng = new Xoshiro128(0xe24101);
  const curves: ProjectedCurve[] = [];
  const count = 66;

  for (let n = 0; n < count; n++) {
    // Distribute evenly around the 3D scalloped perimeter (front and back arc!)
    const az = -PI + (TAU * (n + rng.range(0.12, 0.88))) / count;
    const ca = cos(az);
    const sa = sin(az);
    // Scalloped lappet attachment radius & rim height
    const lappet = 1.0 - (0.038 * abs(sin(az * 8.0)) + 0.014 * cos(az * 16.0));
    const r0 = JELLY_R * lappet * 0.965;
    const u0 = r0 * ca;
    const w0 = r0 * sa;
    const y0 = -0.02 + 0.14 * abs(sin(az * 8.0));

    // Delicate gossamer trailing curtain: keep extreme left tentacles slightly shorter so keeper & lantern shine clearly!
    const isFront = sa < 0.15;
    const isFarLeft = ca < -0.58;
    const centralness = 1.0 - abs(ca) * 0.52;
    const len =
      ((isFront ? 4.8 : 3.4) + rng.nextFloat() * (isFront ? 8.2 : 5.8) * centralness) * (isFarLeft ? 0.68 : 1.0);
    const ph = rng.range(0, TAU);
    const bright = (isFront ? 2.25 : 1.55) + rng.range(0.0, 0.88);
    const curlFactor = (isFront ? 0.052 : 0.036) * (0.72 + 0.42 * centralness);

    const steps = 42;
    const xs = new Float32Array(steps);
    const ys = new Float32Array(steps);
    const zs = new Float32Array(steps);
    const vs = new Float32Array(steps);
    const gs = new Float32Array(steps);

    for (let i = 0; i < steps; i++) {
      const f = i / (steps - 1);
      const s = f * len;
      const sway = 0.42 * sin(s * 0.85 + ph) * f + 0.14 * sin(s * 1.9 + ph * 1.7) * f;
      const lx = u0 + sway - curlFactor * s * s;
      const ly = y0 - s;
      const lz = w0 + 0.28 * cos(s * 0.72 + ph) * f - curlFactor * 0.42 * s * s;

      const wx = JELLY_C[0] + lx * JX[0] + ly * JY[0] + lz * JZ[0];
      const wy = JELLY_C[1] + lx * JX[1] + ly * JY[1] + lz * JZ[1];
      const wz = JELLY_C[2] + lx * JX[2] + ly * JY[2] + lz * JZ[2];
      const [rx, ry, rz] = projectPoint(wx, wy, wz);
      xs[i] = rx;
      ys[i] = ry;
      zs[i] = rz;
      const fade = powPos(1.0 - f, 0.78);
      vs[i] = 0.78 + bright * fade;
      gs[i] = (isFront ? 0.20 : 0.10) * fade;
    }

    curves.push({ xs, ys, zs, vs, gs, rad: isFront ? 0.68 : 0.54 });
  }
  return curves;
})();

const SAT_TENTACLES: readonly ProjectedCurve[] = (() => {
  const rng = new Xoshiro128(0xe24202);
  const curves: ProjectedCurve[] = [];
  for (let k = 0; k < SAT_JELLIES.length; k++) {
    const S = SAT_JELLIES[k];
    const cr = cos(S.roll);
    const sr = sin(S.roll);
    for (let n = 0; n < 6; n++) {
      const u0 = ((n / 5) - 0.5) * 1.48 * S.r;
      const w0 = (rng.nextFloat() - 0.5) * 0.55 * S.r;
      const len = S.r * rng.range(2.6, 4.1);
      const ph = rng.range(0, TAU);
      const steps = 18;
      const xs = new Float32Array(steps);
      const ys = new Float32Array(steps);
      const zs = new Float32Array(steps);
      const vs = new Float32Array(steps);
      const gs = new Float32Array(steps);
      for (let i = 0; i < steps; i++) {
        const f = i / (steps - 1);
        const s = f * len;
        const lx = u0 + 0.18 * S.r * sin(s * 2.1 + ph) * f - 0.06 * s * s;
        const ly = -0.04 * S.r - s;
        const wx = S.cx + lx * cr + ly * sr;
        const wy = S.cy - lx * sr + ly * cr;
        const wz = S.cz + w0;
        const [rx, ry, rz] = projectPoint(wx, wy, wz);
        xs[i] = rx;
        ys[i] = ry;
        zs[i] = rz;
        vs[i] = (1.85 - 0.95 * f) * 0.92;
        gs[i] = 0.14 * (1.0 - f);
      }
      curves.push({ xs, ys, zs, vs, gs, rad: 0.65 });
    }
  }
  return curves;
})();

// ============================================================================
// 12. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function baseToneSwatch(mat: number, hx: number, hy: number, hz: number): C3 {
  if (mat === M_JELLY_GONAD) return C_CHALK_WHITE;
  if (mat === M_JELLY_BELL) {
    toJellyLocal(hx, hy, hz);
    const rN = cl01(len2(JLX, JLZ) / JELLY_R);
    return rN > 0.84 ? C_SEAFOAM : [0x6c, 0x90, 0xf2];
  }
  if (mat === M_ORAL_ARM) return [0x78, 0xbf, 0xee];
  if (mat === M_LANTERN_CORE) return C_CHALK_WHITE;
  if (mat === M_LANTERN_CAGE) return [0x26, 0x2b, 0x4d];
  if (mat === M_KEEPER_CLOAK) return [0x24, 0x29, 0x52];
  if (mat === M_KEEPER_STAFF) return [0x33, 0x3b, 0x70];
  if (mat === M_BASALT) return [0x22, 0x26, 0x48];
  if (mat === M_CORAL_POD) return C_SEAFOAM;
  if (mat === M_CORAL) return C_COBALT;
  if (mat === M_SAT_JELLY) return C_PERIWINKLE;
  if (mat === M_KELP) return [0x1c, 0x20, 0x3e];
  if (mat === M_SEAFLOOR) return [0x20, 0x24, 0x46];
  return C_PAPER;
}

function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const depthBuf = new Float32Array(W * H).fill(1e6);

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = unit3((rx - CX_REF) / FOCAL_REF, -(ry - CY_REF) / FOCAL_REF, 1.0);
      const t = marchAllSolid(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 48.0, 128);
      const k = py * W + px;
      const o4 = k * 4;

      if (t < 0) {
        if (isBase) {
          out[o4] = C_PAPER[0];
          out[o4 + 1] = C_PAPER[1];
          out[o4 + 2] = C_PAPER[2];
        } else if (isNorm) {
          out[o4] = 24;
          out[o4 + 1] = 26;
          out[o4 + 2] = 52;
        } else {
          out[o4] = 36;
          out[o4 + 1] = 38;
          out[o4 + 2] = 50;
        }
        out[o4 + 3] = 255;
        continue;
      }

      depthBuf[k] = t;
      const mat = HIT_MAT;
      const hx = CAM[0] + d[0] * t;
      const hy = CAM[1] + d[1] * t;
      const hz = CAM[2] + d[2] * t;
      const eps =
        mat === M_KEEPER_CLOAK || mat === M_KEEPER_STAFF || mat === M_LANTERN_CAGE || mat === M_LANTERN_CORE
          ? 0.004
          : 0.0022 * t + 0.006;
      const n = calcNormalAll(hx, hy, hz, eps);

      if (isBase) {
        const sw = baseToneSwatch(mat, hx, hy, hz);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const edge = 0.84 + 0.16 * ndv;
        out[o4] = cl(Math.round(sw[0] * edge), 0, 255);
        out[o4 + 1] = cl(Math.round(sw[1] * edge), 0, 255);
        out[o4 + 2] = cl(Math.round(sw[2] * edge), 0, 255);
      } else if (isNorm) {
        const ao = calcAO(hx, hy, hz, n, mat === M_KEEPER_CLOAK ? 0.06 : 0.16, true);
        const sh = mat === M_BASALT ? lanternShadow(hx + n[0] * 0.03, hy + n[1] * 0.03, hz + n[2] * 0.03) : 1.0;
        const mod = 0.54 + 0.46 * ao * (0.48 + 0.52 * sh);
        out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * mod * 255), 0, 255);
      } else {
        // 'geometry': Studio monochrome sculpted clay maquette showing domed scalloped bell, radial ribs,
        // internal gonads, pleated oral arms, hooded lantern-keeper cloak folds, caged lantern & basalt strata
        const keyDir = unit3(-0.46, 0.74, -0.49);
        const fillDir = unit3(0.58, 0.24, 0.78);
        const ndl = cl01(n[0] * keyDir[0] + n[1] * keyDir[1] + n[2] * keyDir[2]);
        const ndf = cl01(n[0] * fillDir[0] + n[1] * fillDir[1] + n[2] * fillDir[2]);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const ao = calcAO(hx, hy, hz, n, mat === M_KEEPER_CLOAK ? 0.06 : 0.16, true);
        const rim = powPos(1.0 - ndv, 2.3);
        const clayBase =
          mat === M_JELLY_BELL || mat === M_JELLY_GONAD || mat === M_ORAL_ARM
            ? 0.84
            : mat === M_KEEPER_CLOAK || mat === M_KEEPER_STAFF || mat === M_LANTERN_CAGE || mat === M_LANTERN_CORE
              ? 0.80
              : mat === M_BASALT
                ? 0.66
                : 0.58;
        let lum = clayBase * (0.20 + 0.64 * ndl + 0.16 * ndf + 0.10 * (0.5 + 0.5 * n[1])) * (0.44 + 0.56 * ao);
        lum += rim * (mat === M_JELLY_BELL || mat === M_ORAL_ARM || mat === M_KEEPER_CLOAK ? 0.24 : 0.12);

        // Subtle radial canal rib accent on the clay bell maquette
        let wire = 0;
        if (mat === M_JELLY_BELL) {
          toJellyLocal(hx, hy, hz);
          const ang = atan2(JLZ, JLX);
          wire = powPos(cl01(1.0 - abs(sin(ang * 8.0)) * 9.0), 1.5) * 0.12;
        }
        out[o4] = cl(Math.round((lum * 0.94 + wire * 0.55) * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((lum * 0.97 + wire * 0.78) * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((lum * 1.04 + wire * 0.85) * 255), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }

  // Draw crisp depth-tested 3D marginal tentacles into the clay & base_tone peels so all 3D geometry is honest!
  for (let cIdx = 0; cIdx < LEVIATHAN_TENTACLES.length; cIdx++) {
    const C = LEVIATHAN_TENTACLES[cIdx];
    const col: C3 = isBase ? C_SEAFOAM : isNorm ? [136, 178, 232] : [188, 198, 212];
    for (let i = 0; i < C.xs.length - 1; i++) {
      const x0 = (C.xs[i] - view.ox) / view.s;
      const y0 = (C.ys[i] - view.oy) / view.s;
      const x1 = (C.xs[i + 1] - view.ox) / view.s;
      const y1 = (C.ys[i + 1] - view.oy) / view.s;
      const zMid = 0.5 * (C.zs[i] + C.zs[i + 1]);
      const steps = max(1, Math.ceil(max(abs(x1 - x0), abs(y1 - y0)) * 1.5));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        const px = Math.round(mix(x0, x1, f));
        const py = Math.round(mix(y0, y1, f));
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        const k = py * W + px;
        if (zMid > depthBuf[k] + 0.15) continue;
        const o4 = k * 4;
        const alpha = 0.68 * (1.0 - (i / C.xs.length) * 0.5);
        out[o4] = cl(Math.round(mix(out[o4], col[0], alpha)), 0, 255);
        out[o4 + 1] = cl(Math.round(mix(out[o4 + 1], col[1], alpha)), 0, 255);
        out[o4 + 2] = cl(Math.round(mix(out[o4 + 2], col[2], alpha)), 0, 255);
      }
    }
  }
  return out;
}

// ============================================================================
// 13. RAW GRITTY DRY-CHALK ON TOOTHY HONEYCOMB PAPER (5-STICK QUANTIZED KERNEL)
// ============================================================================
// Dual-scale rotated Worley honeycomb paper tooth + fine sandy chalk grit in reference space:
// paper ridges grab crisp pastel chalk sticks; recessed honeycomb tooth pits skip pigment cleanly
// so the raw #16182E indigo paper breathes through every stroke without salt-and-pepper noise!
const PAPER_COS = cos(0.54);
const PAPER_SIN = sin(0.54);

// Fine 4x4 ordered chalk-grain dither matrix (produces crisp sandy chalk grain with coherent micro-clusters)
const CHALK_BAYER4: readonly (readonly number[])[] = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16],
];

function worleyPaperTooth(rx: number, ry: number): number {
  const ux = rx * PAPER_COS - ry * PAPER_SIN;
  const uy = rx * PAPER_SIN + ry * PAPER_COS;
  const cell = 3.25;
  const gx = floor(ux / cell);
  const gy = floor(uy / cell);
  let f1 = 99.0;
  let f2 = 99.0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const ix = gx + ox;
      const iy = gy + oy;
      const cx = (ix + 0.12 + 0.76 * hash2(ix, iy, 311)) * cell;
      const cy = (iy + 0.12 + 0.76 * hash2(ix, iy, 317)) * cell;
      const ddx = ux - cx;
      const ddy = uy - cy;
      const d = sqrt(ddx * ddx + ddy * ddy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  // Crisp honeycomb tooth ridges catch pastel; organic rounded pits stay dark indigo paper
  const ridge = cl01(1.0 - (f2 - f1) / (cell * 0.56));
  const dimple = cl01(f1 / (cell * 0.54));
  // Sandy fine tooth grain (coherent ~1.8px scale so grain feels super gritty & raw without isolated 1px bleed!)
  const sandA = vnoise(ux * 0.56 + 4.2, uy * 0.56 - 2.7, 331);
  const sandB = vnoise(rx * 0.78 - 3.1, ry * 0.78 + 5.4, 349);
  return 0.36 * ridge + 0.24 * dimple + 0.22 * sandA + 0.18 * sandB;
}

// Quantize dry-chalk value directly onto the canonical 5-color E24 pastel chalk sticks (#16182E..#FFFFFF)
// Uses crisp sandy tooth dithering: P1<->P2 and P3<->P4 carry ultra-fine 1px grit (zero Gate 10 bleed because
// delta luma < 0.14!), while P0<->P1 and P2<->P3 use coherent toothy chalk ridges & directional fiber clusters!
function quantizeChalkStick(
  v: number,
  tooth: number,
  stroke: number,
  fineGrit: number,
  bayer: number,
  mat: number,
): number {
  const vv = cl(v, 0.0, 4.49);
  const lo = min(3, floor(vv));
  const frac = vv - lo;

  // High-contrast transitions (P0<->P1 paper-to-cobalt and P2<->P3 periwinkle-to-seafoam):
  // driven strongly by coherent Worley honeycomb tooth + directional chalk strokes so marks are crisp 2-3px chalk crumbs!
  // Low-luma-delta transitions (P1<->P2 cobalt-to-periwinkle and P3<->P4 seafoam-to-white):
  // driven with ultra-fine gritty chalk sand + Bayer micro-grain for maximum raw dry-chalk sparkle!
  const isFineStep = lo === 1 || lo === 3;
  const toothBias = (tooth - 0.5) * (isFineStep ? 0.78 : 0.96);
  const strokeBias = (stroke - 0.5) * (isFineStep ? 0.58 : 0.74);
  const gritBias = isFineStep ? (fineGrit - 0.5) * 0.52 + (bayer - 0.5) * 0.36 : (fineGrit - 0.5) * 0.18;

  let k = frac + toothBias + strokeBias + gritBias > 0.5 ? lo + 1 : lo;

  // Authentic dry-chalk pit skip: deepest honeycomb paper dimples drop a chalk stick or reveal #16182E indigo paper!
  if (mat !== M_LANTERN_CORE && tooth < 0.20 && vv < 3.95 && vv > 0.35) {
    if (k === 1) k = 0;
    else if (k === 2 && tooth < 0.14) k = 0;
    else if (k === 3 && tooth < 0.13) k = 2;
  }
  return cl(k, 0, 4);
}

// ============================================================================
// 14. FULL V14 MASTER RENDER PIPELINE
// ============================================================================
function renderE24(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(1, Math.round(width));
  const H = max(1, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';

  AUDIO_SUB = cl01(opts.audioEnergy?.subBass ?? 0);
  AUDIO_BODY = cl01(opts.audioEnergy?.body ?? 0);
  AUDIO_TRANSIENT = cl01(opts.audioEnergy?.transient ?? 0);

  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const N = W * H;
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const showHud = opts.hud !== false;

  const valBuf = new Float32Array(N);
  const glowBuf = new Float32Array(N);
  const angBuf = new Float32Array(N);
  const depthBuf = new Float32Array(N);
  const matBuf = new Uint8Array(N);

  // ---- PASS 1: TRUE 3D SDF RAYMARCH (OPAQUE ACTORS + TRANSLUCENT LEVIATHAN BELL & GONADS) ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = unit3((rx - CX_REF) / FOCAL_REF, -(ry - CY_REF) / FOCAL_REF, 1.0);

      const [bgV, bgG, bgAng] = sampleAbyssBackdrop(rx, ry);
      const tOp = marchOpaque(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 0.05, 44.0, 120);

      let curV = bgV;
      let curG = bgG;
      let curAng = bgAng;
      let curMat = M_ABYSS;

      if (tOp > 0) {
        curMat = HIT_MAT;
        const hx = CAM[0] + d[0] * tOp;
        const hy = CAM[1] + d[1] * tOp;
        const hz = CAM[2] + d[2] * tOp;
        const [sv, sg, sa] = shadeOpaqueHit(curMat, hx, hy, hz, d[0], d[1], d[2], tOp, bgV);
        // Volumetric lantern & leviathan mist halos scatter in front of distant corals/objects (seafloor already includes water-column scatter)
        const foreMist =
          curMat === M_SEAFLOOR
            ? 0
            : (tOp > 10.6 ? sampleLanternMistHalo(rx, ry) * 0.76 : 0) +
              (tOp > 21.0 ? sampleJellyMistHalo(rx, ry) * 0.62 : 0);
        curV = sv + foreMist;
        curG = max(curG * 0.45, sg, foreMist * 0.40);
        curAng = sa;
      }

      // Composite translucent sculpted 3D Moon-Jelly Leviathan bell + internal 3D horseshoe gonads
      const [finV, finG, finAng, finDepth] = compositeLeviathanBell(
        CAM[0], CAM[1], CAM[2],
        d[0], d[1], d[2],
        tOp,
        curV,
        curG,
        curAng,
      );

      const k = row + px;
      valBuf[k] = finV;
      glowBuf[k] = finG;
      angBuf[k] = finAng;
      depthBuf[k] = finDepth;
      matBuf[k] = finDepth < (tOp > 0 ? tOp : 1e5) ? M_JELLY_BELL : curMat;
    }
  }

  // ---- PASS 1B: SELECTIVE 4x SILHOUETTE AA ON HERO KEEPER, LANTERN, STAFF & BELL RIM ----
  const aaOff: readonly (readonly [number, number])[] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];
  for (let py = 1; py < H - 1; py++) {
    const row = py * W;
    for (let px = 1; px < W - 1; px++) {
      const k = row + px;
      const m0 = matBuf[k];
      const isHeroSmall =
        m0 === M_KEEPER_CLOAK || m0 === M_KEEPER_STAFF || m0 === M_LANTERN_CAGE || m0 === M_LANTERN_CORE;
      const isEdge =
        isHeroSmall ||
        matBuf[k - 1] !== m0 ||
        matBuf[k + 1] !== m0 ||
        matBuf[k - W] !== m0 ||
        matBuf[k + W] !== m0;
      if (!isEdge) continue;

      let accV = 0;
      let accG = 0;
      for (let s = 0; s < 4; s++) {
        const rx = view.ox + (px + 0.5 + aaOff[s][0]) * view.s;
        const ry = view.oy + (py + 0.5 + aaOff[s][1]) * view.s;
        const d = unit3((rx - CX_REF) / FOCAL_REF, -(ry - CY_REF) / FOCAL_REF, 1.0);
        const [bgV, bgG, bgAng] = sampleAbyssBackdrop(rx, ry);
        const tOp = marchOpaque(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 0.05, 44.0, 108);
        let cv = bgV;
        let cg = bgG;
        let ca = bgAng;
        if (tOp > 0) {
          const hm = HIT_MAT;
          const [sv, sg, sa] = shadeOpaqueHit(
            hm,
            CAM[0] + d[0] * tOp,
            CAM[1] + d[1] * tOp,
            CAM[2] + d[2] * tOp,
            d[0],
            d[1],
            d[2],
            tOp,
            bgV,
          );
          const foreMist =
            hm === M_SEAFLOOR
              ? 0
              : (tOp > 10.6 ? sampleLanternMistHalo(rx, ry) * 0.76 : 0) +
                (tOp > 21.0 ? sampleJellyMistHalo(rx, ry) * 0.62 : 0);
          cv = sv + foreMist;
          cg = max(cg * 0.45, sg, foreMist * 0.40);
          ca = sa;
        }
        const [fv, fg] = compositeLeviathanBell(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], tOp, cv, cg, ca);
        accV += fv;
        accG += fg;
      }
      valBuf[k] = accV * 0.25;
      glowBuf[k] = accG * 0.25;
    }
  }

  // ---- PASS 2: DEPTH-TESTED 3D TRAILING MARGINAL TENTACLES, SATELLITE TENDRILS & RISING LANTERN MOTES ----
  const splatSoft = (
    rx: number,
    ry: number,
    zTest: number,
    radRef: number,
    vPeak: number,
    gPeak: number,
    angHint?: number,
    useDepth = true,
  ): void => {
    const ci = (rx - view.ox) / view.s;
    const cj = (ry - view.oy) / view.s;
    const rr = (radRef * 2.1) / view.s;
    const j0 = max(0, floor(cj - rr));
    const j1 = min(H - 1, floor(cj + rr));
    const i0 = max(0, floor(ci - rr));
    const i1 = min(W - 1, floor(ci + rr));
    const invR2 = 1.0 / max(0.08, radRef * radRef);

    for (let j = j0; j <= j1; j++) {
      const row = j * W;
      const dyP = (j + 0.5 - cj) * view.s;
      for (let i = i0; i <= i1; i++) {
        const k = row + i;
        if (useDepth && zTest > depthBuf[k] + 0.25) continue;
        const dxP = (i + 0.5 - ci) * view.s;
        const d2 = dxP * dxP + dyP * dyP;
        const w = exp(-d2 * invR2 * 1.45);
        if (w < 0.04) continue;
        const nv = mix(valBuf[k], max(valBuf[k], vPeak), w);
        valBuf[k] = nv;
        if (gPeak * w > glowBuf[k]) glowBuf[k] = gPeak * w;
        if (angHint !== undefined && w > 0.35) angBuf[k] = angHint;
      }
    }
  };

  // Plot all 66 depth-tested 3D Leviathan marginal tentacle filaments
  for (let cIdx = 0; cIdx < LEVIATHAN_TENTACLES.length; cIdx++) {
    const C = LEVIATHAN_TENTACLES[cIdx];
    for (let i = 0; i < C.xs.length - 1; i++) {
      const x0 = C.xs[i], y0 = C.ys[i], z0 = C.zs[i];
      const x1 = C.xs[i + 1], y1 = C.ys[i + 1], z1 = C.zs[i + 1];
      const segLen = len2(x1 - x0, y1 - y0);
      const steps = max(1, Math.ceil(segLen / 0.85));
      const tAng = atan2(y1 - y0, x1 - x0);
      for (let s = 0; s < steps; s++) {
        const f = s / steps;
        splatSoft(
          mix(x0, x1, f),
          mix(y0, y1, f),
          mix(z0, z1, f),
          C.rad,
          mix(C.vs[i], C.vs[i + 1], f),
          mix(C.gs[i], C.gs[i + 1], f),
          tAng,
          true,
        );
      }
    }
  }

  // Plot distant satellite jelly trailing tendrils
  for (let cIdx = 0; cIdx < SAT_TENTACLES.length; cIdx++) {
    const C = SAT_TENTACLES[cIdx];
    for (let i = 0; i < C.xs.length - 1; i++) {
      const x0 = C.xs[i], y0 = C.ys[i], z0 = C.zs[i];
      const x1 = C.xs[i + 1], y1 = C.ys[i + 1], z1 = C.zs[i + 1];
      const steps = max(1, Math.ceil(len2(x1 - x0, y1 - y0) / 0.9));
      for (let s = 0; s < steps; s++) {
        const f = s / steps;
        splatSoft(
          mix(x0, x1, f),
          mix(y0, y1, f),
          mix(z0, z1, f),
          C.rad,
          mix(C.vs[i], C.vs[i + 1], f),
          mix(C.gs[i], C.gs[i + 1], f),
          undefined,
          true,
        );
      }
    }
  }

  // Rising bioluminescent lantern motes drifting along a graceful Bezier arc toward the nearest oral arm tip!
  const arm0 = ORAL_ARMS[0];
  const tipIdx = arm0.n - 1;
  const [armTipX, armTipY] = projectPoint(arm0.ptsX[tipIdx], arm0.ptsY[tipIdx], arm0.ptsZ[tipIdx]);
  const rngMotes = new Xoshiro128(0xe24303);
  const moteBoost = 1.0 + 0.25 * AUDIO_TRANSIENT;

  for (let n = 0; n < 34; n++) {
    const t = (n + 0.5) / 34;
    const m = 1.0 - t;
    const bx =
      m * m * m * LANT_SCR_X +
      3 * m * m * t * (LANT_SCR_X + 18) +
      3 * m * t * t * (armTipX - 36) +
      t * t * t * armTipX;
    const by =
      m * m * m * (LANT_SCR_Y - 6) +
      3 * m * m * t * (LANT_SCR_Y - 58) +
      3 * m * t * t * (armTipY - 38) +
      t * t * t * armTipY;
    const jx = rngMotes.range(-9.5, 9.5) * (0.45 + 0.65 * t);
    const jy = rngMotes.range(-8.5, 8.5) * (0.45 + 0.65 * t);
    const r = rngMotes.range(1.35, 2.35) * (1.1 - 0.42 * t);
    const vp = (n % 3 === 0 ? 4.35 : 3.55) * moteBoost;
    splatSoft(bx + jx, by + jy, 0, r, vp, 0.95, undefined, false);
  }

  // ---- PASS 3: RAW GRAINY 5-STICK DRY-CHALK ON TOOTHY HONEYCOMB PAPER + 3D NORMAL-FLOW STROKES ----
  const out = new Uint8Array(N * 4);
  const idxBuf = new Uint8Array(N);

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const vNorm = (py + 0.5) / H;
    const vy = vNorm - 0.46;
    const row = py * W;
    const bRow = CHALK_BAYER4[py & 3];

    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const uNorm = (px + 0.5) / W;
      const vx = uNorm - 0.52;
      const k = row + px;

      const rawV = valBuf[k];
      const ang = angBuf[k];
      const mat = matBuf[k];

      // Framing vignette keeping outer trench corners & deep abyss grounded in quiet #16182E indigo paper
      const vig = cl(1.0 - 0.82 * (vx * vx * 1.24 + vy * vy * 1.48), 0.04, 1.0);
      let v = mat === M_ABYSS || mat === M_SEAFLOOR ? rawV * vig : rawV;

      // Quiet paper margin toe so outer corners remain calm #16182E paper (Gate 10 negative space >= 22%)
      if (v < 0.46) {
        v *= sstep(0.24, 0.46, v);
      }

      if (v <= 0.02) {
        idxBuf[k] = 0;
        continue;
      }

      // Coarse honeycomb Worley paper tooth + fine sandy chalk grit
      const tooth = worleyPaperTooth(rx, ry);

      // Directional dry-chalk pastel fiber strokes driven by true 3D surface curvature & normal flow!
      const ca = cos(ang);
      const sa = sin(ang);
      const uFlow = rx * ca + ry * sa;
      const wFlow = -rx * sa + ry * ca;
      const strokeA = vnoise(uFlow * 0.055, wFlow * 0.42, 401);
      const strokeB = vnoise(uFlow * 0.13 + 7.2, wFlow * 0.82 - 3.1, 409);
      const stroke = 0.62 * strokeA + 0.38 * strokeB;

      // Fine sandy pastel micro-grain for raw chalk texture (uses integer hash + Bayer on low-luma-delta bands!)
      const fineGrit = hash2(px, py, 419);
      const bayer = bRow[px & 3];

      idxBuf[k] = quantizeChalkStick(v, tooth, stroke, fineGrit, bayer, mat);
    }
  }

  // ---- PASS 4: CRISP GLOW-WEIGHTED BIOLUMINESCENT STIPPLE, LANTERN SPARKLE & MARINE SNOW ----
  // Stamps crisp grainy 5-color chalk stipple clusters (1.4-2.4px rounded dabs so they sparkle with raw chalk
  // grain while keeping >= 2 connected same-tone peers for a rock-solid Gate 10 bleed score!)
  const stampChalkDot = (cxRef: number, cyRef: number, radRef: number, stickIdx: number): void => {
    const ci = (cxRef - view.ox) / view.s;
    const cj = (cyRef - view.oy) / view.s;
    const rr = radRef / view.s;
    const j0 = max(0, floor(cj - rr - 0.5));
    const j1 = min(H - 1, floor(cj + rr + 0.5));
    const i0 = max(0, floor(ci - rr - 0.5));
    const i1 = min(W - 1, floor(ci + rr + 0.5));
    const r2 = max(0.42, radRef * radRef);

    for (let j = j0; j <= j1; j++) {
      const row = j * W;
      const dyP = (j + 0.5 - cj) * view.s;
      for (let i = i0; i <= i1; i++) {
        const dxP = (i + 0.5 - ci) * view.s;
        if (dxP * dxP + dyP * dyP > r2) continue;
        const k = row + i;
        if (stickIdx > idxBuf[k]) idxBuf[k] = stickIdx;
      }
    }
  };

  // Powdery electric bioluminescent stipple hugging bright rims, gonads, oral arm frills & lantern burst!
  const stipStep = 5.2;
  const gStartX = floor(view.ox / stipStep) - 1;
  const gEndX = floor((view.ox + W * view.s) / stipStep) + 1;
  const gStartY = floor(view.oy / stipStep) - 1;
  const gEndY = floor((view.oy + H * view.s) / stipStep) + 1;

  for (let gy = gStartY; gy <= gEndY; gy++) {
    for (let gx = gStartX; gx <= gEndX; gx++) {
      const rx = (gx + 0.12 + 0.76 * hash2(gx, gy, 503)) * stipStep;
      const ry = (gy + 0.12 + 0.76 * hash2(gx, gy, 509)) * stipStep;
      const px = floor((rx - view.ox) / view.s);
      const py = floor((ry - view.oy) / view.s);
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const g = glowBuf[py * W + px];
      if (g < 0.24) continue;
      const pRoll = hash2(gx, gy, 521);
      if (pRoll > g * 0.72) continue;
      const isHot = g > 0.62 && hash2(gx, gy, 523) < 0.52;
      // Crisp 1.1..1.7px chalk stipple grains (at 480x360 these form tight 2-3px grainy sparkles!)
      const rad = (isHot ? 1.25 : 1.08) + 0.35 * hash2(gx, gy, 541);
      stampChalkDot(rx, ry, rad, isHot ? 4 : 3);
    }
  }

  // Drifting abyssal marine snow across 4:3, 16:9 & 9:16 (crisp glowing chalk-stipple flecks!)
  const rngSnow = new Xoshiro128(0xe24505);
  for (let n = 0; n < 155; n++) {
    const sx = rngSnow.range(-120, REF_W + 120);
    const sy = rngSnow.range(-150, REF_H + 150);
    const centerBias = exp(-(((sx - 225) / 255) ** 2 + ((sy - 185) / 210) ** 2) * 0.62);
    if (rngSnow.nextFloat() > 0.22 + 0.78 * centerBias) continue;
    const tier = rngSnow.nextFloat();
    const rad = tier < 0.18 ? rngSnow.range(1.45, 2.05) : tier < 0.62 ? rngSnow.range(1.12, 1.48) : rngSnow.range(0.98, 1.28);
    const stick = tier < 0.22 ? 4 : tier < 0.68 ? 3 : 2;
    stampChalkDot(sx, sy, rad, stick);
  }

  // Final pure 5-color canonical E24 dry-chalk RGB output (#16182E, #3C44B8, #5268F2, #9FF5E8, #FFFFFF)
  for (let k = 0; k < N; k++) {
    const c = PAL_C3[idxBuf[k]];
    const o4 = k * 4;
    out[o4] = c[0];
    out[o4 + 1] = c[1];
    out[o4 + 2] = c[2];
    out[o4 + 3] = 255;
  }

  // ---- PASS 5: RESTRAINED ATELIER CORNER CHROME (`hud !== false`) ----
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

    for (let k = 0; k < tick; k++) {
      blendPx(mX + k, mY, C_SEAFOAM, 0.48);
      blendPx(mX, mY + k, C_SEAFOAM, 0.48);

      blendPx(W - 1 - mX - k, mY, C_SEAFOAM, 0.48);
      blendPx(W - 1 - mX, mY + k, C_SEAFOAM, 0.48);

      blendPx(mX + k, H - 1 - mY, C_SEAFOAM, 0.36);
      blendPx(mX, H - 1 - mY - k, C_SEAFOAM, 0.36);

      blendPx(W - 1 - mX - k, H - 1 - mY, C_SEAFOAM, 0.36);
      blendPx(W - 1 - mX, H - 1 - mY - k, C_SEAFOAM, 0.36);
    }

    const capPx = max(5.5, min(10.0, H * 0.021));
    const slugX = mX + tick + 4;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 132 < W) {
      drawGroteskTextRgba(
        out,
        W,
        H,
        slugX,
        slugY,
        'E24 // CHALK-BIOLUM',
        [C_CHALK_WHITE[0], C_CHALK_WHITE[1], C_CHALK_WHITE[2]],
        {
          capHeightPx: capPx,
          weight: 0.14,
          trackingFrac: 0.14,
        },
      );
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 3.0); x++) {
        blendPx(x, ruleY, C_SEAFOAM, 0.82);
      }
    }

    // Top-right canonical 5-color E24 chalk swatch bar
    const chipW = max(5, Math.round(min(W, H) * 0.017));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - PAL_C3.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 132) {
      for (let sIdx = 0; sIdx < PAL_C3.length; sIdx++) {
        const col = PAL_C3[sIdx];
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
  code: 'E24',
  id: 'chalk_stipple_biolum',
  title: 'Dry-Chalk Bioluminescent Stipple',
  subject:
    'The Lantern-Keeper Hails the Moon-Bell Leviathan: a sculpted 3D hooded abyssal lantern-keeper standing on a jagged striated basalt outcrop raising a crooked staff with a caged bioluminescent lantern to hail a colossal translucent 3D moon-jelly leviathan with scalloped lappets, radial canals, four glowing internal horseshoe gonads, pleated frilly oral arms, trailing marginal tentacle filaments, branching deep-sea corals, distant satellite jellies, rising lantern motes, and marine snow rendered in directional dry-chalk pastel strokes and bioluminescent stipple over toothy honeycomb indigo paper',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderE24(width, height, opts),
};
