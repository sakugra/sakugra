// D19 Raw Sakuga Impact Strobe: "Iaijutsu Impact Frame" (v14 Visual Art Overhaul).
// Preserves the canonical stark 3-color key-animation impact soul (#050507 obsidian ink,
// #FF3B2F searing vermilion accent, #FFFFFF blinding flash field) while rebuilding every
// layer through the full v14 deterministic 3D SDF, convex shatter & graphic-ink stack:
//   - Hero 3D Sculpted SDF Warrior ("Iaijutsu Swordsman"): low, wide, dutch-rolled
//     foreshortened martial lunge finishing an explosive overhead-to-diagonal draw-cut.
//     Sculpted anatomy and flowing cloth drapery with zero stick-figure capsule seams:
//     * Intense 3/4-forward sculpted head, chiseled jaw, swept wild hair mane & topknot,
//       and a vermilion hachimaki headband with twin wind-whipped flat silk ribbon tails.
//     * Sweeping twin-tail vermilion silk neck scarf undulating across the open flash field
//       with crisp fabric thickness and binary light-and-ink fold ridges.
//     * Athletic twisted V-tapered torso with crossed white inner kimono collar (eri),
//       cinched wrapped obi sash holding a curved lacquered saya scabbard & vermilion
//       sageo cord, billowing split haori coat panels sculpted in fluid S-wave drapery,
//       draped tamoto kimono sleeves, wrapped kote forearms, and sculpted two-handed fists.
//     * Deep foreshortened lunge legs in wide pleated hakama trousers with carved
//       longitudinal knife-pleats (hida), wind-rippled flared cuffs, slender kyahan shin
//       bindings, and grounded braced tabi sandals.
//   - Authentic 3D Curved Katana Geometry: true 3D SDF diamond-wrapped tsuka hilt seated in
//     both hands, beveled iron tsuba guard with sukashi relief, tapered habaki collar, and a
//     sweeping curved shinogi-zukuri steel blade with beveled ridge and angled kissaki tip
//     plunging directly into the clash detonation epicenter.
//   - Depth-Layered 3D Convex Shattering Debris: exact Cyrus-Beck 3D polyhedra sorted across
//     foreground lens-framing slabs, radial clash-cone stone shards, and velocity splinters
//     with hero-clarity exclusion, binary graphic-ink facet lighting, and inverted bevel edges.
//   - Surgical Hand-Inked Sakuga Graphics & Smear Choreography: rhythmic calligraphic
//     converging speed-wedge clusters & dry-brush hairlines with generous negative space,
//     asymmetric multi-layer vermilion/white clash detonation star, sweeping multi-band
//     vermilion blade smear with white-hot core & velocity streak cutouts, forked jagged
//     impact lightning cracks, inverted calligraphic shockwave arcs, crisp white silhouette
//     separation halo, and adaptive 2x2 edge supersampling for razor-clean diagonals.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  pow,
  Xoshiro128,
  drawGroteskTextRgba,
  measureGroteskText,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CANONICAL PALETTE, CONSTANTS & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical D19 paletteRamp: ['050507', 'ff3b2f', 'ffffff'] + accent 'ff3b2f'
const INK = 0;
const PAPER = 1;
const RED = 2;

const PAL: readonly C3[] = [
  [0x05, 0x05, 0x07], // #050507 obsidian sumi ink
  [0xff, 0xff, 0xff], // #FFFFFF blinding flash field
  [0xff, 0x3b, 0x2f], // #FF3B2F searing sakuga vermilion
];

// Material IDs for 3D SDF multi-material shading & 4-stage Glass-Box pass peels
const M_BG = 0;
const M_SKIN = 1;
const M_HAIR = 2;
const M_HEADBAND = 3;
const M_SCARF = 4;
const M_HAORI = 5;
const M_COLLAR = 6;
const M_OBI = 7;
const M_HAKAMA = 8;
const M_BOOT = 9;
const M_SAYA = 10;
const M_TSUKA = 11;
const M_TSUBA = 12;
const M_BLADE = 13;
const M_DEBRIS = 14;

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const ceil = Math.ceil;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const fract = (x: number): number => x - floor(x);
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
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

function unit3(x: number, y: number, z: number): V3 {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function angDiff(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d > PI) d -= TAU;
  if (d < -PI) d += TAU;
  return d;
}

function hash2(ix: number, iy: number, s: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ============================================================================
// 1. CAMERA: LOW, WIDE, DUTCH-ROLLED FORESHORTENED HERO LENS
// ============================================================================
const FOC = 342;
const SCX = 238;
const SCY = 178;
const ROLL = -0.165;
const C_RO = cos(ROLL);
const S_RO = sin(ROLL);

const CAM: V3 = [0.64, 0.74, -3.76];
const FWD: V3 = unit3(0.02, 0.085, 1.0);
const RGT: V3 = unit3(1.0, 0.0, -0.02);
const UPV: V3 = cross3(FWD, RGT);

function rayDirRef(rx: number, ry: number): V3 {
  const ox = rx - SCX;
  const oy = SCY - ry;
  const ux = C_RO * ox - S_RO * oy;
  const uy = S_RO * ox + C_RO * oy;
  return unit3(
    FWD[0] * FOC + RGT[0] * ux + UPV[0] * uy,
    FWD[1] * FOC + RGT[1] * ux + UPV[1] * uy,
    FWD[2] * FOC + RGT[2] * ux + UPV[2] * uy,
  );
}

function projectToRef(p: V3): [number, number, number] {
  const qx = p[0] - CAM[0];
  const qy = p[1] - CAM[1];
  const qz = p[2] - CAM[2];
  const z = qx * FWD[0] + qy * FWD[1] + qz * FWD[2];
  const iz = FOC / max(0.05, z);
  const x = (qx * RGT[0] + qy * RGT[1] + qz * RGT[2]) * iz;
  const y = (qx * UPV[0] + qy * UPV[1] + qz * UPV[2]) * iz;
  return [SCX + C_RO * x + S_RO * y, SCY - (-S_RO * x + C_RO * y), z];
}

// Key flash direction radiating from the clash detonation + crisp front-top rim
const L_CLASH: V3 = unit3(0.76, 0.22, -0.61);
const L_TOP: V3 = unit3(0.32, 0.86, -0.40);

// ============================================================================
// 2. WARRIOR LANDMARKS, KATANA CURVE & CLOTH RIBBON SPINES (3D WORLD SPACE)
// ============================================================================
const J = {
  // Intense forward-leaning low martial lunge, torso coiled 3/4 toward camera
  head: [-0.08, 1.66, -0.14] as V3,
  neck: [-0.05, 1.48, -0.06] as V3,
  chest: [0.00, 1.28, 0.01] as V3,
  waist: [-0.07, 1.00, 0.09] as V3,
  pelvis: [-0.10, 0.88, 0.12] as V3,

  // Right (leading) sword arm thrusting up-forward-right into diagonal draw-cut
  shR: [0.22, 1.44, -0.07] as V3,
  elR: [0.40, 1.75, -0.32] as V3,
  wrR: [0.74, 1.91, -0.46] as V3,

  // Left (trailing) sword arm driving up onto the tsuka pommel
  shL: [-0.26, 1.40, 0.04] as V3,
  elL: [0.05, 1.56, -0.26] as V3,
  wrL: [0.54, 2.02, -0.44] as V3,

  // Foreshortened lead (front) leg lunging aggressively toward camera
  hipF: [0.09, 0.86, 0.05] as V3,
  knF: [0.49, 0.68, -0.56] as V3,
  anF: [0.51, 0.14, -0.96] as V3,
  toF: [0.74, 0.07, -1.08] as V3,

  // Braced trailing (rear) leg stretched back-left for explosive power
  hipB: [-0.23, 0.84, 0.18] as V3,
  knB: [-0.68, 0.52, 0.46] as V3,
  anB: [-1.22, 0.11, 0.78] as V3,
  toB: [-1.40, 0.06, 0.92] as V3,
};

// Sword axis from pommel through two-handed grip toward the clash epicenter
const GRIP_AXIS = unit3(J.wrR[0] - J.wrL[0], J.wrR[1] - J.wrL[1], J.wrR[2] - J.wrL[2]);
const TSUKA_A: V3 = add3(J.wrL, GRIP_AXIS, -0.10);
const TSUKA_B: V3 = add3(J.wrR, GRIP_AXIS, 0.085);
const TSUBA_C: V3 = add3(TSUKA_B, GRIP_AXIS, 0.018);

// Clash detonation epicenter in 3D world space
const KASH: V3 = [1.80, 1.16, -0.24];
const BLADE_TIP: V3 = [1.73, 1.21, -0.26];

// True 3D curved katana spine (authentic graceful sori arch from habaki to kissaki tip)
const BLADE_SEGS = 12;
const BLADE_P: V3[] = [];
const BLADE_T: V3[] = [];
const BLADE_U: V3[] = []; // blade-width plane vector (points toward back spine mune)
const BLADE_N: V3[] = []; // blade-flat normal vector

const BLADE_START: V3 = add3(TSUBA_C, GRIP_AXIS, 0.035);
const BLADE_CTRL: V3 = [1.34, 1.78, -0.40]; // graceful upward sori curve arcing into the cut
for (let i = 0; i <= BLADE_SEGS; i++) {
  const t = i / BLADE_SEGS;
  const u = 1 - t;
  BLADE_P.push([
    u * u * BLADE_START[0] + 2 * u * t * BLADE_CTRL[0] + t * t * BLADE_TIP[0],
    u * u * BLADE_START[1] + 2 * u * t * BLADE_CTRL[1] + t * t * BLADE_TIP[1],
    u * u * BLADE_START[2] + 2 * u * t * BLADE_CTRL[2] + t * t * BLADE_TIP[2],
  ]);
}
for (let i = 0; i < BLADE_SEGS; i++) {
  const tg = unit3(
    BLADE_P[i + 1][0] - BLADE_P[i][0],
    BLADE_P[i + 1][1] - BLADE_P[i][1],
    BLADE_P[i + 1][2] - BLADE_P[i][2],
  );
  // Orient blade face slightly toward the camera so the beveled shinogi plane catches flash!
  const flatN = unit3(
    tg[1] * 0.25 - tg[2] * 0.92,
    tg[2] * 0.30 - tg[0] * 0.25,
    tg[0] * 0.92 - tg[1] * 0.30,
  );
  // Make sure blade flat normal faces mostly toward camera (-Z)
  const fn: V3 = flatN[2] > 0 ? [-flatN[0], -flatN[1], -flatN[2]] : flatN;
  const upB = unit3(...cross3(tg, fn));
  BLADE_T.push(tg);
  BLADE_N.push(fn);
  BLADE_U.push(upB);
}

// Precomputed flat silk vermilion scarf ribbons whipping violently back-left across negative space
const SCARF1_N = 12;
const SCARF1_P: V3[] = [];
const SCARF1_W: number[] = [];
for (let i = 0; i <= SCARF1_N; i++) {
  const t = i / SCARF1_N;
  const sx = J.neck[0] - 0.08 - t * 1.38;
  const sy = J.neck[1] + 0.04 + 0.19 * t + 0.15 * sin(t * 5.2 - 0.3) * powPos(t, 0.78);
  const sz = J.neck[2] + 0.08 + 0.56 * t + 0.08 * cos(t * 4.4) * t;
  SCARF1_P.push([sx, sy, sz]);
  SCARF1_W.push(mix(0.085, 0.018, powPos(t, 0.92)) * (1 + 0.24 * sin(t * PI)));
}

const SCARF2_N = 9;
const SCARF2_P: V3[] = [];
const SCARF2_W: number[] = [];
for (let i = 0; i <= SCARF2_N; i++) {
  const t = i / SCARF2_N;
  const sx = J.neck[0] - 0.10 - t * 1.02;
  const sy = J.neck[1] - 0.03 - 0.04 * t + 0.11 * sin(t * 5.8 + 1.3) * t;
  const sz = J.neck[2] + 0.14 + 0.48 * t - 0.06 * sin(t * 4.0) * t;
  SCARF2_P.push([sx, sy, sz]);
  SCARF2_W.push(mix(0.056, 0.012, powPos(t, 0.85)));
}

// Precomputed flat hachimaki headband tails whipping backward from the brow knot
const HB1_N = 7;
const HB1_P: V3[] = [];
const HB2_P: V3[] = [];
for (let i = 0; i <= HB1_N; i++) {
  const t = i / HB1_N;
  HB1_P.push([
    J.head[0] - 0.12 - t * 0.62,
    J.head[1] + 0.06 + t * 0.18 + 0.06 * sin(t * 5.2) * t,
    J.head[2] + 0.05 + t * 0.28,
  ]);
  HB2_P.push([
    J.head[0] - 0.12 - t * 0.52,
    J.head[1] + 0.04 - t * 0.06 + 0.05 * sin(t * 5.6 + 1.6) * t,
    J.head[2] + 0.08 + t * 0.32,
  ]);
}

// ============================================================================
// 3. 3D SDF PRIMITIVES & DRAPED CLOTH SCULPTORS
// ============================================================================
function sdTapCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const wx = px - ax, wy = py - ay, wz = pz - az;
  const h = cl01((wx * ux + wy * uy + wz * uz) / (ux * ux + uy * uy + uz * uz + 1e-9));
  return len3(wx - ux * h, wy - uy * h, wz - uz * h) - (ra + (rb - ra) * h);
}

function sdEll(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const k0 = len3(px / rx, py / ry, pz / rz);
  if (k0 < 1e-6) return -min(rx, ry, rz);
  const k1 = len3(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / (k1 + 1e-9);
}

// Sculpted flat cloth ribbon segment (real ribbon width + crisp thin depth, zero round worms!)
function sdRibbonSeg(
  px: number, py: number, pz: number,
  a: V3, b: V3, halfH0: number, halfH1: number, halfThick: number,
): number {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const l2 = ux * ux + uy * uy + uz * uz + 1e-9;
  const wx = px - a[0], wy = py - a[1], wz = pz - a[2];
  const h = cl01((wx * ux + wy * uy + wz * uz) / l2);
  const rx = wx - ux * h;
  const ry = wy - uy * h;
  const rz = wz - uz * h;
  // Project into cross-section perpendicular to segment: screen-vertical width vs depth thickness
  const segLen = sqrt(l2);
  const tx = ux / segLen, ty = uy / segLen, tz = uz / segLen;
  // Ribbon flat normal leans toward camera Z with gentle twist
  const nx0 = -tz * 0.22, ny0 = 0.14, nz0 = 0.96;
  const ndt = nx0 * tx + ny0 * ty + nz0 * tz;
  const nx = nx0 - tx * ndt, ny = ny0 - ty * ndt, nz = nz0 - tz * ndt;
  const nl = len3(nx, ny, nz) || 1;
  const fnx = nx / nl, fny = ny / nl, fnz = nz / nl;
  const dn = abs(rx * fnx + ry * fny + rz * fnz);
  const r2 = rx * rx + ry * ry + rz * rz;
  const dw = sqrt(max(0, r2 - dn * dn));
  const hh = mix(halfH0, halfH1, h);
  const qW = dw - hh;
  const qT = dn - halfThick;
  return len2(max(qW, 0), max(qT, 0)) + min(max(qW, qT), 0) - 0.004;
}

// Sculpted pleated hakama / draped sleeve limb with asymmetric taut-front vs billowing-back
// fullness and carved longitudinal knife-pleats (hida) — zero capsule seams!
function sdPleatedClothLimb(
  px: number, py: number, pz: number,
  a: V3, b: V3,
  rFrontA: number, rFrontB: number,
  rBackA: number, rBackB: number,
  rSideA: number, rSideB: number,
  pleatAmp: number,
  pleatFreq: number,
): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const L = len3(dx, dy, dz) || 1;
  const tx = dx / L, ty = dy / L, tz = dz / L;
  // Primary transverse axis in XY plane (front-to-back fullness)
  const pLen = len2(dx, dy) || 1;
  const ux = -dy / pLen, uy = dx / pLen;
  // Secondary transverse axis (side width)
  const qx = -tz * uy, qy = tz * ux, qz = tx * uy - ty * ux;
  const qLen = len3(qx, qy, qz) || 1;
  const vx = qx / qLen, vy = qy / qLen, vz = qz / qLen;

  const rx = px - a[0], ry = py - a[1], rz = pz - a[2];
  const t = rx * tx + ry * ty + rz * tz;
  const s = cl01(t / L);
  const uP = rx * ux + ry * uy;
  const uQ = rx * vx + ry * vy + rz * vz;

  const rPos = mix(rFrontA, rFrontB, s);
  const rNeg = mix(rBackA, rBackB, s);
  const centerU = (rPos - rNeg) * 0.5;
  const halfW = max(0.025, (rPos + rNeg) * 0.5);
  let halfZ = max(0.025, mix(rSideA, rSideB, s));

  // Crisp hakama longitudinal knife-pleats (hida) sculpted directly into surface normal
  if (pleatAmp > 0) {
    const ang = atan2(uQ, uP - centerU);
    const pleat = (0.5 + 0.5 * cos(ang * pleatFreq + s * 0.45)) * sstep(0.06, 0.28, s);
    halfZ += (pleat - 0.35) * pleatAmp;
  }

  const dt = t - cl(t, 0, L);
  const minR = min(halfW, halfZ);
  const radN = len3((uP - centerU) / halfW, uQ / halfZ, dt / minR);
  return (radN - 1.0) * minR;
}

// ============================================================================
// 4. UNIFIED 3D SCULPTED SDF WARRIOR + AUTHENTIC CURVED KATANA
// ============================================================================
// Tight world-space AABB for instant ray rejection outside the hero volume
const HERO_MIN_X = -1.62;
const HERO_MAX_X = 1.88;
const HERO_MIN_Y = -0.05;
const HERO_MAX_Y = 2.26;
const HERO_MIN_Z = -1.24;
const HERO_MAX_Z = 1.10;

interface SdfRes {
  d: number;
  mat: number;
}
const _sdfTmp: SdfRes = { d: 1e6, mat: M_BG };

function sdAABB(
  px: number, py: number, pz: number,
  x0: number, x1: number, y0: number, y1: number, z0: number, z1: number,
): number {
  const dx = max(x0 - px, px - x1, 0);
  const dy = max(y0 - py, py - y1, 0);
  const dz = max(z0 - pz, pz - z1, 0);
  return sqrt(dx * dx + dy * dy + dz * dz);
}

function evalHeroSDF(px: number, py: number, pz: number, out: SdfRes, bodyWind = 0): void {
  let dBest = 1e6;
  let matBest = M_BG;

  const take = (d: number, m: number): void => {
    if (d < dBest) {
      dBest = d;
      matBest = m;
    }
  };

  // --- A. HEAD, CHISELED JAW, SWEPT HAIR MANE, TOPKNOT & VERMILION HACHIMAKI ---
  const dBoxA = sdAABB(px, py, pz, -0.92, 0.25, 1.38, 2.15, -0.48, 0.52);
  if (dBoxA < 0.06 && dBoxA < dBest) {
    const hx = px - J.head[0];
    const hy = py - J.head[1];
    const hz = pz - J.head[2];

    // Sculpted cranium, angled brow, chiseled 3/4-right jaw & nose ridge, athletic neck
    const dCranium = sdEll(hx, hy + 0.008, hz, 0.122, 0.126, 0.126);
    const dJaw = sdTapCap(px, py, pz, J.head[0] + 0.015, J.head[1] - 0.036, J.head[2] - 0.018, J.head[0] + 0.105, J.head[1] - 0.106, J.head[2] - 0.088, 0.082, 0.038);
    const dNose = sdTapCap(px, py, pz, J.head[0] + 0.098, J.head[1] - 0.004, J.head[2] - 0.092, J.head[0] + 0.148, J.head[1] - 0.044, J.head[2] - 0.112, 0.022, 0.012);
    const dNeck = sdTapCap(px, py, pz, J.head[0] - 0.02, J.head[1] - 0.09, J.head[2] + 0.01, J.neck[0], J.neck[1] - 0.05, J.neck[2], 0.072, 0.084);
    let dFace = smin(dCranium, dJaw, 0.030);
    dFace = smin(dFace, dNose, 0.011);
    dFace = smin(dFace, dNeck, 0.032);
    take(dFace, M_SKIN);

    // Wild wind-whipped samurai hair crown & spikes fully covering top/forehead above the hachimaki
    const dHairCap = sdEll(hx - 0.012, hy - 0.068, hz + 0.008, 0.158, 0.126, 0.152);
    const dHairBack = sdEll(hx + 0.054, hy - 0.016, hz + 0.052, 0.136, 0.138, 0.138);
    const dSpike1 = sdTapCap(px, py, pz, J.head[0] - 0.02, J.head[1] + 0.09, J.head[2] + 0.03, J.head[0] - 0.37, J.head[1] + 0.28, J.head[2] + 0.18, 0.070, 0.012);
    const dSpike2 = sdTapCap(px, py, pz, J.head[0] - 0.04, J.head[1] + 0.05, J.head[2] + 0.05, J.head[0] - 0.42, J.head[1] + 0.12, J.head[2] + 0.24, 0.060, 0.011);
    const dSpike3 = sdTapCap(px, py, pz, J.head[0] - 0.03, J.head[1] + 0.11, J.head[2] - 0.01, J.head[0] - 0.24, J.head[1] + 0.34, J.head[2] + 0.10, 0.054, 0.010);
    const dSpike4 = sdTapCap(px, py, pz, J.head[0] - 0.04, J.head[1] - 0.01, J.head[2] + 0.06, J.head[0] - 0.28, J.head[1] - 0.05, J.head[2] + 0.22, 0.050, 0.011);
    const dBangs = sdTapCap(px, py, pz, J.head[0] + 0.02, J.head[1] + 0.10, J.head[2] - 0.06, J.head[0] + 0.13, J.head[1] + 0.048, J.head[2] - 0.12, 0.048, 0.016);
    let dHair = smin(dHairCap, dHairBack, 0.042);
    dHair = smin(dHair, dSpike1, 0.035);
    dHair = smin(dHair, dSpike2, 0.030);
    dHair = smin(dHair, dSpike3, 0.028);
    dHair = smin(dHair, dSpike4, 0.024);
    dHair = smin(dHair, dBangs, 0.026);
    take(dHair, M_HAIR);

    // Vermilion hachimaki brow headband + knotted twin whipping flat silk tails
    const hbY = hy - 0.026 + hx * 0.15;
    const hbRad = len2(hx + 0.002, hz + 0.002) - 0.150;
    const dBand = len2(max(abs(hbRad) - 0.014, 0), max(abs(hbY) - 0.027, 0)) - 0.006;
    let dHB = dBand;
    for (let i = 0; i < HB1_N; i++) {
      const t = i / HB1_N;
      const d1 = sdRibbonSeg(px, py, pz, HB1_P[i], HB1_P[i + 1], mix(0.028, 0.008, t), mix(0.028, 0.008, t + 1 / HB1_N), 0.009);
      const d2 = sdRibbonSeg(px, py, pz, HB2_P[i], HB2_P[i + 1], mix(0.024, 0.007, t), mix(0.024, 0.007, t + 1 / HB1_N), 0.008);
      dHB = min(dHB, min(d1, d2));
    }
    take(dHB, M_HEADBAND);
  } else if (dBoxA + 0.01 < dBest) {
    dBest = dBoxA + 0.01;
  }

  // --- B. SWEEPING TWIN-TAIL VERMILION SILK SCARF ---
  const dBoxB = sdAABB(px, py, pz, -1.58, 0.24, 1.24, 2.02, -0.28, 0.85);
  if (dBoxB < 0.06 && dBoxB < dBest) {
    // Draped silk cowl wrapping the neck with sculpted fold ribs
    const cowlRib = 0.008 * sin((py - J.neck[1]) * 38.0);
    let dScarf = sdEll(px - J.neck[0] + 0.01, py - J.neck[1] + 0.01, pz - J.neck[2], 0.155, 0.088, 0.145) + cowlRib;
    for (let i = 0; i < SCARF1_N; i++) {
      const wScale = 1 + 0.10 * bodyWind;
      const dS = sdRibbonSeg(px, py, pz, SCARF1_P[i], SCARF1_P[i + 1], SCARF1_W[i] * wScale, SCARF1_W[i + 1] * wScale, 0.014);
      if (dS < dScarf) dScarf = dS;
    }
    for (let i = 0; i < SCARF2_N; i++) {
      const dS = sdRibbonSeg(px, py, pz, SCARF2_P[i], SCARF2_P[i + 1], SCARF2_W[i], SCARF2_W[i + 1], 0.011);
      if (dS < dScarf) dScarf = dS;
    }
    take(dScarf, M_SCARF);
  } else if (dBoxB + 0.01 < dBest) {
    dBest = dBoxB + 0.01;
  }

  // --- C. SCULPTED TORSO, KIMONO COLLAR, BILLOWING SPLIT HAORI COAT & ARMS ---
  const dBoxC = sdAABB(px, py, pz, -1.35, 0.96, 0.62, 2.22, -0.68, 0.88);
  if (dBoxC < 0.06 && dBoxC < dBest) {
    // Athletic V-tapered twisted samurai torso (broad shoulders -> narrow waist)
    const dUpperTorso = sdPleatedClothLimb(px, py, pz, J.waist, J.neck, 0.16, 0.23, 0.16, 0.21, 0.15, 0.19, 0.010, 4.0);
    const dLowerTorso = sdTapCap(px, py, pz, J.pelvis[0], J.pelvis[1], J.pelvis[2], J.waist[0], J.waist[1], J.waist[2], 0.175, 0.162);
    const dShBridge = sdTapCap(px, py, pz, J.shL[0], J.shL[1], J.shL[2], J.shR[0], J.shR[1], J.shR[2], 0.128, 0.136);
    const dPec = sdEll(px - 0.04, py - 1.32, pz + 0.08, 0.19, 0.13, 0.11);

    // Sweeping wind-blown open HAORI coat mantle billowing backward-left off shoulders/back!
    let dCoat = 1e6;
    if (px < 0.16 && px > -1.34 && py > 0.64 && py < 1.56 && pz > -0.18 && pz < 0.88) {
      const ct = cl01((0.08 - px) / 1.28);
      const topY = 1.44 - 0.28 * powPos(ct, 1.22) + 0.08 * sin(ct * 4.5) * ct;
      const botY = 0.74 + 0.16 * powPos(ct, 0.85) - 0.09 * sin(ct * 5.8 + 0.5) * powPos(ct, 0.72);
      const midY = (topY + botY) * 0.5;
      const halfH = max(0.022, (topY - botY) * 0.5);
      // Graceful 3D silk billow waving in depth + sculpted cloth fold ridges
      const foldWave = 0.055 * sin((py - midY) * 13.0 - ct * 4.2);
      const zCenter = 0.12 + 0.44 * powPos(ct, 0.90) + 0.08 * sin(ct * 4.8) + foldWave;
      const thick = mix(0.058, 0.022, powPos(ct, 0.68));
      // Dramatic notched swallow-tail trailing edge
      const tailNotch = 0.15 * sin((py - 1.04) * 11.5) + 0.06 * cos((py - 0.94) * 18.0);
      const dTail = -1.16 + tailNotch - px;
      const dRoot = px - 0.08;
      const dY = abs(py - midY) - halfH;
      const dZ = abs(pz - zCenter) - thick;
      dCoat = len3(max(dY, 0), max(dZ, 0), max(max(dTail, dRoot), 0)) + min(max(dY, dZ, dTail, dRoot), 0) - 0.012;
    }

    // Draped right (lead) upper arm + wind-swept tamoto sleeve billowing beneath elbow!
    const dUpperR = sdPleatedClothLimb(px, py, pz, J.shR, J.elR, 0.105, 0.088, 0.132, 0.112, 0.098, 0.085, 0.009, 3.0);
    // Flowing right tamoto sleeve drape hanging back-down from the raised sword arm
    const dTamotoR = sdPleatedClothLimb(
      px, py, pz,
      add3(J.shR, [0.02, -0.02, 0.02]),
      add3(J.elR, [-0.14, -0.24, 0.12]),
      0.088, 0.052, 0.152, 0.118, 0.084, 0.048, 0.015, 4.0,
    );
    // Taut wrapped dark kote forearms (bold silhouette against the blinding white flash field!)
    const dForeR = sdTapCap(px, py, pz, J.elR[0], J.elR[1], J.elR[2], J.wrR[0], J.wrR[1], J.wrR[2], 0.076, 0.054)
      + 0.004 * sin((px + py) * 34.0);

    // Draped left (trailing) upper arm + sweeping left sleeve + forearm gripping pommel
    const dUpperL = sdPleatedClothLimb(px, py, pz, J.shL, J.elL, 0.098, 0.084, 0.124, 0.108, 0.092, 0.080, 0.009, 3.0);
    const dTamotoL = sdPleatedClothLimb(
      px, py, pz,
      add3(J.shL, [-0.04, -0.04, 0.04]),
      add3(J.elL, [-0.20, -0.18, 0.18]),
      0.076, 0.046, 0.134, 0.096, 0.074, 0.042, 0.012, 4.0,
    );
    const dForeL = sdTapCap(px, py, pz, J.elL[0], J.elL[1], J.elL[2], J.wrL[0], J.wrL[1], J.wrL[2], 0.070, 0.050)
      + 0.004 * sin((px + py) * 32.0);

    let dHaori = smin(dUpperTorso, dLowerTorso, 0.055);
    dHaori = smin(dHaori, dShBridge, 0.065);
    dHaori = smin(dHaori, dPec, 0.055);
    dHaori = smin(dHaori, dCoat, 0.075);
    dHaori = smin(dHaori, dUpperR, 0.055);
    dHaori = smin(dHaori, dTamotoR, 0.050);
    dHaori = smin(dHaori, dUpperL, 0.055);
    dHaori = smin(dHaori, dTamotoL, 0.048);
    dHaori = smin(dHaori, dForeR, 0.025);
    dHaori = smin(dHaori, dForeL, 0.025);
    take(dHaori, M_HAORI);

    // Crisp crossed white inner kimono V-collar (eri) seated cleanly down the upper sternum
    const dColR = sdTapCap(px, py, pz, 0.08, 1.46, -0.155, -0.03, 1.24, -0.182, 0.026, 0.018);
    const dColL = sdTapCap(px, py, pz, -0.11, 1.45, -0.142, 0.02, 1.27, -0.178, 0.024, 0.017);
    take(min(dColR, dColL), M_COLLAR);

    // Sculpted clenched sword hands gripping the tsuka hilt (gloved dark kote gauntlets with bright knuckles!)
    const dHandR = sdEll(px - J.wrR[0], py - J.wrR[1], pz - J.wrR[2], 0.068, 0.062, 0.066);
    const dHandL = sdEll(px - J.wrL[0], py - J.wrL[1], pz - J.wrL[2], 0.064, 0.058, 0.062);
    take(min(dHandR, dHandL), M_BOOT);
  } else if (dBoxC + 0.01 < dBest) {
    dBest = dBoxC + 0.01;
  }

  // --- D. CINCHED OBI WAIST SASH & CURVED LACQUERED SAYA SCABBARD ---
  const dBoxD = sdAABB(px, py, pz, -1.32, 0.34, 0.72, 1.24, -0.26, 0.65);
  if (dBoxD < 0.06 && dBoxD < dBest) {
    const obiFold = 0.008 * sin((py - J.waist[1]) * 44.0);
    const dObi = sdEll(px - J.waist[0] + 0.01, py - J.waist[1] + 0.04, pz - J.waist[2] + 0.01, 0.215, 0.115, 0.185) + obiFold;
    take(dObi, M_OBI);

    // Curved lacquered saya (empty scabbard) slung through the left obi angled back-left
    const sA: V3 = [0.10, 0.96, -0.06];
    const sB: V3 = [-1.18, 1.04, 0.44];
    const spx = px - sA[0], spy = py - sA[1], spz = pz - sA[2];
    const sbx = sB[0] - sA[0], sby = sB[1] - sA[1], sbz = sB[2] - sA[2];
    const sh = cl01((spx * sbx + spy * sby + spz * sbz) / (sbx * sbx + sby * sby + sbz * sbz));
    const soriY = -0.065 * sh * (1 - sh);
    const dSaya = len3(spx - sbx * sh, spy - (sby * sh + soriY), spz - sbz * sh) - mix(0.042, 0.030, sh);
    take(dSaya, M_SAYA);

    // Whipping vermilion sageo scabbard cord fluttering off the saya
    const dCord = sdRibbonSeg(px, py, pz, [-0.26, 0.98, 0.06], [-0.74, 0.80, 0.26], 0.018, 0.008, 0.008);
    take(dCord, M_SCARF);
  } else if (dBoxD + 0.01 < dBest) {
    dBest = dBoxD + 0.01;
  }

  // --- E. WIDE PLEATED HAKAMA LUNGE LEGS, KYAHAN SHIN WRAPS & TABI SANDALS ---
  const dBoxE = sdAABB(px, py, pz, -1.56, 0.92, -0.04, 1.08, -1.22, 1.08);
  if (dBoxE < 0.06 && dBoxE < dBest) {
    // Lead (front) foreshortened hakama leg: taut thigh, bold knee-pleat, billowing flared shin!
    const dThighF = sdPleatedClothLimb(px, py, pz, J.hipF, J.knF, 0.20, 0.17, 0.24, 0.22, 0.18, 0.16, 0.022, 5.0);
    const dShinF = sdPleatedClothLimb(px, py, pz, J.knF, add3(J.anF, [0, 0.14, 0.06]), 0.16, 0.15, 0.23, 0.27, 0.16, 0.18, 0.024, 6.0);
    let dLegF = smin(dThighF, dShinF, 0.085);
    // Clean sculpted flared hakama cuff hem above the front wrapped ankle
    const hemF = 0.24 + 0.032 * sin(px * 10.5) - py;
    dLegF = smax(dLegF, hemF, 0.024);

    // Trailing (back) deep-lunge hakama leg: taut leading line, pleated billowing cuff!
    const dThighB = sdPleatedClothLimb(px, py, pz, J.hipB, J.knB, 0.19, 0.16, 0.22, 0.20, 0.17, 0.15, 0.020, 5.0);
    const dShinB = sdPleatedClothLimb(px, py, pz, J.knB, add3(J.anB, [0.06, 0.12, -0.04]), 0.15, 0.16, 0.20, 0.24, 0.15, 0.17, 0.022, 5.0);
    let dLegB = smin(dThighB, dShinB, 0.085);
    const hemB = 0.21 + 0.028 * sin(px * 9.5 + 1.0) - py;
    dLegB = smax(dLegB, hemB, 0.024);

    // Seamless pleated hakama hip-skirt joining waist & both legs (zero awkward bulb!)
    const dHipSkirt = sdEll(px - J.pelvis[0], py - J.pelvis[1] + 0.02, pz - J.pelvis[2], 0.255, 0.195, 0.205);
    const dHakama = smin(dHipSkirt, smin(dLegF, dLegB, 0.075), 0.085);
    take(dHakama, M_HAKAMA);

    // Slender wrapped kyahan shin guards & braced athletic tabi sandals
    if (py < 0.36) {
      const dKyF = sdTapCap(px, py, pz, J.anF[0], J.anF[1] + 0.18, J.anF[2] + 0.05, J.anF[0], J.anF[1] - 0.02, J.anF[2], 0.084, 0.068)
        + 0.004 * sin(py * 52.0);
      const dKyB = sdTapCap(px, py, pz, J.anB[0] + 0.07, J.anB[1] + 0.17, J.anB[2] - 0.04, J.anB[0], J.anB[1] - 0.02, J.anB[2], 0.084, 0.068)
        + 0.004 * sin(py * 52.0);
      const dFootF = sdPleatedClothLimb(px, py, pz, add3(J.anF, [-0.06, -0.02, 0.06]), J.toF, 0.066, 0.046, 0.052, 0.036, 0.076, 0.060, 0, 1);
      const dFootB = sdPleatedClothLimb(px, py, pz, add3(J.anB, [0.06, -0.01, -0.04]), J.toB, 0.064, 0.044, 0.050, 0.034, 0.072, 0.056, 0, 1);
      const dBoots = smax(smin(min(dKyF, dKyB), min(dFootF, dFootB), 0.028), 0.02 - py, 0.014);
      take(dBoots, M_BOOT);
    }
  } else if (dBoxE + 0.01 < dBest) {
    dBest = dBoxE + 0.01;
  }

  // --- F. AUTHENTIC 3D KATANA: DIAMOND-WRAPPED TSUKA, IRON TSUBA, HABAKI & CURVED SHINOGI BLADE ---
  const dBoxF = sdAABB(px, py, pz, 0.36, 1.86, 1.08, 2.18, -0.66, -0.10);
  if (dBoxF < 0.06 && dBoxF < dBest) {
    // 1. Diamond-wrapped tsuka hilt + kashira pommel seated cleanly through both hands
    const ux = TSUKA_B[0] - TSUKA_A[0], uy = TSUKA_B[1] - TSUKA_A[1], uz = TSUKA_B[2] - TSUKA_A[2];
    const wx = px - TSUKA_A[0], wy = py - TSUKA_A[1], wz = pz - TSUKA_A[2];
    const hh = cl01((wx * ux + wy * uy + wz * uz) / (ux * ux + uy * uy + uz * uz + 1e-9));
    const wrapRidge = 0.0035 * sin(hh * 34.0) * sstep(0.06, 0.14, hh) * sstep(0.94, 0.86, hh);
    const dTsuka = len3(wx - ux * hh, wy - uy * hh, wz - uz * hh) - (0.034 - 0.003 * hh + wrapRidge);
    take(dTsuka, M_TSUKA);

    // 2. Sculpted beveled iron tsuba disc + habaki blade collar perpendicular to blade axis
    const tx = px - TSUBA_C[0], ty = py - TSUBA_C[1], tz = pz - TSUBA_C[2];
    const along = tx * GRIP_AXIS[0] + ty * GRIP_AXIS[1] + tz * GRIP_AXIS[2];
    const r2 = max(0, tx * tx + ty * ty + tz * tz - along * along);
    const rad = sqrt(r2);
    // Subtle decorative mokko-gata 4-lobe profile on the iron tsuba!
    const tsubaRim = 0.092 + 0.009 * cos(atan2(ty, tz) * 4.0);
    const dTsuba = len2(max(0, rad - tsubaRim), max(0, abs(along) - 0.013)) - 0.006;
    const dHabaki = sdTapCap(px, py, pz, TSUBA_C[0], TSUBA_C[1], TSUBA_C[2], BLADE_START[0], BLADE_START[1], BLADE_START[2], 0.032, 0.028);
    take(min(dTsuba, dHabaki), M_TSUBA);

    // 3. Curved shinogi-zukuri steel blade with true diamond-beveled cross-section & angled kissaki tip!
    if (px > 0.72) {
      let dBlade = 1e6;
      for (let i = 0; i < BLADE_SEGS; i++) {
        const a = BLADE_P[i];
        const b = BLADE_P[i + 1];
        const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
        const l2 = bx * bx + by * by + bz * bz + 1e-9;
        const rx = px - a[0], ry = py - a[1], rz = pz - a[2];
        const s = cl01((rx * bx + ry * by + rz * bz) / l2);
        const qx = rx - bx * s, qy = ry - by * s, qz = rz - bz * s;
        const bt = (i + s) / BLADE_SEGS;

        // Exact 3D local coordinates: axial overshoot dt, width du, thickness dn
        const tAxis = BLADE_T[i];
        const uAxis = BLADE_U[i];
        const nAxis = BLADE_N[i];
        const dt = abs(qx * tAxis[0] + qy * tAxis[1] + qz * tAxis[2]);
        const du = qx * uAxis[0] + qy * uAxis[1] + qz * uAxis[2];
        const dn = abs(qx * nAxis[0] + qy * nAxis[1] + qz * nAxis[2]);

        // Sleek tapered katana width + crisp angled kissaki tip on final 12%
        const halfW = bt > 0.88
          ? mix(0.038, 0.004, (bt - 0.88) / 0.12)
          : mix(0.062, 0.038, bt);
        // True shinogi-zukuri diamond-beveled thickness (thickest near spine ridge, razor thin at ha cutting edge!)
        const edgeFrac = cl01((du + halfW) / (2 * halfW));
        const halfT = mix(0.006, 0.020, sstep(0.0, 0.68, edgeFrac));
        const dW = abs(du) - halfW;
        const dT = dn - halfT;
        const dSeg = len3(max(dW, 0), max(dT, 0), dt) + min(max(dW, dT), 0) - 0.002;
        if (dSeg < dBlade) dBlade = dSeg;
      }
      take(dBlade, M_BLADE);
    }
  } else if (dBoxF + 0.01 < dBest) {
    dBest = dBoxF + 0.01;
  }

  out.d = dBest;
  out.mat = matBest;
}

// Fast ray-AABB intersection for instant early-out on hero warrior volume
function intersectHeroAABB(ro: V3, rd: V3): [number, number] {
  const ix = abs(rd[0]) > 1e-8 ? 1 / rd[0] : 1e8;
  const iy = abs(rd[1]) > 1e-8 ? 1 / rd[1] : 1e8;
  const iz = abs(rd[2]) > 1e-8 ? 1 / rd[2] : 1e8;
  const tx1 = (HERO_MIN_X - ro[0]) * ix, tx2 = (HERO_MAX_X - ro[0]) * ix;
  const ty1 = (HERO_MIN_Y - ro[1]) * iy, ty2 = (HERO_MAX_Y - ro[1]) * iy;
  const tz1 = (HERO_MIN_Z - ro[2]) * iz, tz2 = (HERO_MAX_Z - ro[2]) * iz;
  const tmin = max(min(tx1, tx2), min(ty1, ty2), min(tz1, tz2), 0.1);
  const tmax = min(max(tx1, tx2), max(ty1, ty2), max(tz1, tz2));
  return [tmin, tmax];
}

interface HeroHit {
  hit: boolean;
  t: number;
  mat: number;
  px: number;
  py: number;
  pz: number;
}
const _heroHit: HeroHit = { hit: false, t: 1e9, mat: M_BG, px: 0, py: 0, pz: 0 };

function marchHero(ro: V3, rd: V3, out: HeroHit, bodyWind = 0, maxSteps = 56): void {
  const [tmin, tmax] = intersectHeroAABB(ro, rd);
  if (tmin > tmax) {
    out.hit = false;
    return;
  }
  let t = tmin;
  for (let i = 0; i < maxSteps; i++) {
    const px = ro[0] + rd[0] * t;
    const py = ro[1] + rd[1] * t;
    const pz = ro[2] + rd[2] * t;
    evalHeroSDF(px, py, pz, _sdfTmp, bodyWind);
    if (_sdfTmp.d < 0.0028) {
      out.hit = true;
      out.t = t;
      out.mat = _sdfTmp.mat;
      out.px = px;
      out.py = py;
      out.pz = pz;
      return;
    }
    t += max(_sdfTmp.d * 0.88, 0.004);
    if (t > tmax) break;
  }
  out.hit = false;
}

function heroNormal(px: number, py: number, pz: number, bodyWind = 0): V3 {
  const e = 0.0042;
  evalHeroSDF(px + e, py, pz, _sdfTmp, bodyWind); const dx1 = _sdfTmp.d;
  evalHeroSDF(px - e, py, pz, _sdfTmp, bodyWind); const dx0 = _sdfTmp.d;
  evalHeroSDF(px, py + e, pz, _sdfTmp, bodyWind); const dy1 = _sdfTmp.d;
  evalHeroSDF(px, py - e, pz, _sdfTmp, bodyWind); const dy0 = _sdfTmp.d;
  evalHeroSDF(px, py, pz + e, _sdfTmp, bodyWind); const dz1 = _sdfTmp.d;
  evalHeroSDF(px, py, pz - e, _sdfTmp, bodyWind); const dz0 = _sdfTmp.d;
  return unit3(dx1 - dx0, dy1 - dy0, dz1 - dz0);
}

function heroAO(px: number, py: number, pz: number, n: V3, bodyWind = 0): number {
  let occ = 0;
  let w = 0.56;
  for (let i = 1; i <= 3; i++) {
    const h = i * 0.055;
    evalHeroSDF(px + n[0] * h, py + n[1] * h, pz + n[2] * h, _sdfTmp, bodyWind);
    occ += w * cl01((h - _sdfTmp.d) / h);
    w *= 0.52;
  }
  return cl01(1 - occ * 0.88);
}

function heroShadow(px: number, py: number, pz: number, lDir: V3, bodyWind = 0): number {
  let sh = 1.0;
  let t = 0.04;
  for (let i = 0; i < 12; i++) {
    evalHeroSDF(px + lDir[0] * t, py + lDir[1] * t, pz + lDir[2] * t, _sdfTmp, bodyWind);
    const h = _sdfTmp.d;
    sh = min(sh, cl01((5.5 * h) / t));
    if (sh < 0.08) return 0.08;
    t += cl(h, 0.035, 0.24);
    if (t > 1.45) break;
  }
  return sh;
}

// ============================================================================
// 5. DEPTH-LAYERED 3D CONVEX SHATTERING DEBRIS + CHOREOGRAPHED SAKUGA GRAPHICS
// ============================================================================
interface Solid {
  pl: Float64Array;
  n: number;
  c: V3;
  r: number;
  redFace: number;
  tier: number; // 0 = foreground lens slab, 1 = midground burst shard, 2 = velocity splinter
}

function makeSolid(planes: number[][], c: V3, r: number, redFace: number, tier: number): Solid {
  const pl = new Float64Array(planes.length * 4);
  for (let k = 0; k < planes.length; k++) pl.set(planes[k], k * 4);
  return { pl, n: planes.length, c, r, redFace, tier };
}

function boxPlanes(c: V3, ax: V3[], hs: number[]): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < 3; k++) {
    const e = ax[k];
    const dc = dot3(e, c);
    out.push([e[0], e[1], e[2], dc + hs[k]]);
    out.push([-e[0], -e[1], -e[2], -dc + hs[k]]);
  }
  return out;
}

let _castT = 0;
let _castP = -1;
function castSolid(s: Solid, ro: V3, rd: V3): boolean {
  const ocx = s.c[0] - ro[0];
  const ocy = s.c[1] - ro[1];
  const ocz = s.c[2] - ro[2];
  const tc = ocx * rd[0] + ocy * rd[1] + ocz * rd[2];
  if (tc < -s.r || ocx * ocx + ocy * ocy + ocz * ocz - tc * tc > s.r * s.r) return false;
  let tin = -1e9;
  let tout = 1e9;
  let hp = -1;
  const pl = s.pl;
  for (let k = 0; k < s.n; k++) {
    const o = k * 4;
    const nx = pl[o], ny = pl[o + 1], nz = pl[o + 2];
    const den = nx * rd[0] + ny * rd[1] + nz * rd[2];
    const num = pl[o + 3] - (nx * ro[0] + ny * ro[1] + nz * ro[2]);
    if (den > -1e-12 && den < 1e-12) {
      if (num < 0) return false;
      continue;
    }
    const t = num / den;
    if (den < 0) {
      if (t > tin) { tin = t; hp = k; }
    } else if (t < tout) {
      tout = t;
    }
    if (tin > tout) return false;
  }
  if (hp < 0 || tin <= 0) return false;
  _castT = tin;
  _castP = hp;
  return true;
}

interface BBox2 {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface SpeedLine {
  t: number;
  hair: boolean;
  w: number;
  r0: number;
  split: number;
}
interface Spike {
  t: number;
  len: number;
  w: number;
  isInk: boolean;
}
interface CrackBolt {
  pts: [number, number][];
  bb: BBox2;
  wScale: number;
  isBranch: boolean;
}
interface Spark {
  t: number;
  r0: number;
  len: number;
  w: number;
  isInk: boolean;
}
interface DebrisTrail {
  px: number;
  py: number;
  ux: number;
  uy: number;
  len: number;
  w: number;
}

const NB_BINS = 360;

interface SceneData {
  solids: Solid[];
  kx: number;
  ky: number;
  tx: number;
  ty: number;
  bins: SpeedLine[][];
  spikes: Spike[];
  cracks: CrackBolt[];
  sparks: Spark[];
  trails: DebrisTrail[];
  smearMain: [number, number][];
  smearMainBb: BBox2;
  smearWisp: [number, number][];
  smearWispBb: BBox2;
}

function bboxOf(pts: [number, number][], pad: number): BBox2 {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0], y = pts[i][1];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

function buildSceneData(transientE: number, subBass: number): SceneData {
  const rng = new Xoshiro128(0xd19f14a7);
  const [kx, ky] = projectToRef(KASH);
  const [tx, ty] = projectToRef(BLADE_TIP);
  const [hx, hy] = projectToRef(J.head);
  const [gx, gy] = projectToRef(TSUBA_C);

  const solids: Solid[] = [];
  const burstBoost = 1 + 0.14 * subBass;

  const pushFracturedShard = (
    c: V3,
    velDir: V3,
    size: number,
    elong: number,
    tier: number,
    redFace: number,
  ): void => {
    // Orient longest fracture axis along radial explosion vector for dynamic sakuga shatter!
    const jitter = unit3(
      velDir[0] + rng.range(-0.32, 0.32),
      velDir[1] + rng.range(-0.32, 0.32),
      velDir[2] + rng.range(-0.32, 0.32),
    );
    const upRef: V3 = abs(jitter[1]) < 0.85 ? [0, 1, 0] : [1, 0, 0];
    const e2 = unit3(...cross3(jitter, upRef));
    const e3 = cross3(jitter, e2);
    const hs = [
      size * elong * rng.range(0.95, 1.45),
      size * rng.range(0.46, 0.85),
      size * rng.range(0.24, 0.52),
    ];
    const planes = boxPlanes(c, [jitter, e2, e3], hs);
    // Add 4 diagonal chisel bevel cuts so every shard is a razor-sharp fractured stone wedge!
    for (let k = 0; k < 4; k++) {
      const m = unit3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1));
      planes.push([m[0], m[1], m[2], dot3(m, c) + size * rng.range(0.32, 0.72)]);
    }
    const boundR = sqrt(hs[0] * hs[0] + hs[1] * hs[1] + hs[2] * hs[2]) * 1.12;
    solids.push(makeSolid(planes, c, boundR, redFace, tier));
  };

  // Tier 0: 5 Choreographed Foreground Lens-Proximity Framing Shards (maximum 3D parallax, zero hero overlap!)
  const fgAnchors: [V3, number, number][] = [
    [[2.18, 1.98, -1.92], 0.115, 1.95], // dramatic upper-right lens framing slab
    [[2.10, -0.18, -1.78], 0.110, 1.85], // sweeping lower-right foreground wedge
    [[0.62, 2.18, -2.02], 0.088, 1.75], // top-center foreground flying splinter
    [[0.86, -0.22, -2.18], 0.082, 1.70], // bottom-center lens-close stone chip
    [[2.48, 0.92, -1.72], 0.095, 2.05], // far-right rushing shockwave slab
  ];
  for (let i = 0; i < fgAnchors.length; i++) {
    const [pos, sz, el] = fgAnchors[i];
    const vd = unit3(pos[0] - KASH[0], pos[1] - KASH[1], pos[2] - KASH[2]);
    pushFracturedShard(pos, vd, sz * burstBoost, el, 0, i % 2 === 0 ? 6 : 2);
  }

  // Tier 1: 36 Midground Shattered Stone/Obsidian Shards exploding radially from clash epicenter
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU + rng.range(-0.14, 0.14);
    const elev = rng.range(-0.84, 0.88);
    const dist = rng.range(0.32, 1.85) * burstBoost;
    const dir = unit3(cos(a) * 1.25, elev * 0.95, -abs(sin(a)) * 0.68 + rng.range(-0.32, 0.45));
    let c: V3 = add3(KASH, dir, dist);
    // Strict hero-clarity exclusion: keep warrior's body, head, scarf & entire katana arc crystal-clear!
    const [sx, sy] = projectToRef(c);
    if ((sx < 268 && sy > 52 && sy < 300) || (sx > 218 && sx < 342 && sy > 76 && sy < 156)) {
      c = [c[0] + 1.05, c[1] + (sy < 155 ? 0.55 : -0.42), c[2] + 0.30];
    }
    const sz = rng.range(0.046, 0.102) * (0.88 + dist * 0.24);
    pushFracturedShard(c, dir, sz, rng.range(1.35, 2.25), 1, i % 3 === 0 ? 6 : 7);
  }

  // Tier 2: 24 High-Velocity Fine Shatter Splinters & Chips radiating around the shock cone
  for (let i = 0; i < 24; i++) {
    const a = rng.range(0, TAU);
    const elev = rng.range(-0.95, 0.95);
    const dist = rng.range(0.24, 2.35) * burstBoost;
    const dir = unit3(cos(a) * 1.35, elev * 0.92, rng.range(-0.62, 0.55));
    let c: V3 = add3(KASH, dir, dist);
    const [sx, sy] = projectToRef(c);
    if ((sx < 258 && sy > 58 && sy < 292) || (sx > 218 && sx < 342 && sy > 76 && sy < 156)) {
      c = [c[0] + 1.15, c[1] - 0.35, c[2] + 0.28];
    }
    const sz = rng.range(0.022, 0.048);
    pushFracturedShard(c, dir, sz, rng.range(1.6, 2.7), 2, i % 2 === 0 ? 6 : 8);
  }

  // Choreographed calligraphic speed-wedge clusters (deliberately breathing open on the left
  // so generous clean white negative space frames the warrior's dark silhouette & red scarf!)
  const focus: SpeedLine[] = [];
  const clusterCount = 26;
  for (let c = 0; c < clusterCount; c++) {
    const baseT = (c / clusterCount) * TAU + rng.range(-0.07, 0.07);
    // Keep left-upper negative space calm and restrained; pack higher energy into clash hemisphere
    const isLeftOpen = abs(angDiff(baseT, PI)) < 0.72;
    const rMinBase = isLeftOpen ? rng.range(175, 265) : rng.range(68, 165);
    // Primary bold brush wedge
    focus.push({
      t: baseT,
      hair: false,
      w: (isLeftOpen ? rng.range(0.008, 0.017) : rng.range(0.012, 0.028)) * (1 + 0.12 * subBass),
      r0: rMinBase,
      split: rng.nextFloat() < 0.5 ? 1 : 0,
    });
    // Companion dry-brush hairlines framing the primary wedge
    const companions = isLeftOpen ? 2 : 3;
    for (let j = 0; j < companions; j++) {
      const off = (j === 0 ? -1 : 1) * rng.range(0.014, 0.048);
      focus.push({
        t: baseT + off,
        hair: true,
        w: rng.range(0.45, 1.35),
        r0: max(54, rMinBase - rng.range(10, 48)),
        split: 0,
      });
    }
  }
  const bins: SpeedLine[][] = Array.from({ length: NB_BINS }, () => []);
  for (let i = 0; i < focus.length; i++) {
    const f = focus[i];
    const span = f.hair ? 0.032 : f.w + 0.008;
    const b0 = floor(((f.t - span + PI) / TAU) * NB_BINS) - 1;
    const b1 = floor(((f.t + span + PI) / TAU) * NB_BINS) + 1;
    for (let b = b0; b <= b1; b++) {
      bins[((b % NB_BINS) + NB_BINS) % NB_BINS].push(f);
    }
  }

  // Asymmetric 30-point vermilion & obsidian clash spike burst (aligned along diagonal slash axis!)
  const slashAngle = atan2(ky - gy, kx - gx);
  const spikes: Spike[] = [];
  const boostT = 1 + 0.18 * transientE;
  for (let k = 0; k < 30; k++) {
    const ang = (k / 30) * TAU + rng.range(-0.055, 0.055);
    const axisAlign = abs(cos(ang - slashAngle));
    const major = k % 3 === 0;
    const len = (major ? rng.range(128, 208) : k % 2 === 0 ? rng.range(78, 128) : rng.range(46, 82))
      * (0.86 + 0.28 * axisAlign) * boostT;
    spikes.push({
      t: ang,
      len,
      w: major ? rng.range(0.075, 0.115) : rng.range(0.048, 0.082),
      isInk: k % 5 === 2,
    });
  }

  // Forked hand-inked impact lightning cracks tearing out from clash point (primary + sub-branches)
  const cracks: CrackBolt[] = [];
  const mainBolts = 10;
  for (let k = 0; k < mainBolts; k++) {
    const t0 = (k / mainBolts) * TAU + rng.range(-0.18, 0.18);
    // Keep lightning off the warrior's face/chest region
    if (abs(angDiff(t0, PI + 0.15)) < 0.42) continue;
    const pts: [number, number][] = [[kx, ky]];
    let ang = t0;
    let r = 0;
    for (let s = 0; s < 6; s++) {
      r += rng.range(20, 42) * boostT;
      ang += rng.range(-0.26, 0.26);
      const px = kx + cos(ang) * r;
      const py = ky + sin(ang) * r;
      pts.push([px, py]);
      // Fork a razor-sharp sakuga sub-branch at step 2 or 3
      if ((s === 2 || s === 3) && rng.nextFloat() < 0.72) {
        const bPts: [number, number][] = [[px, py]];
        let bAng = ang + (rng.nextFloat() < 0.5 ? 1 : -1) * rng.range(0.32, 0.62);
        let br = 0;
        let bx = px, by = py;
        for (let bs = 0; bs < 3; bs++) {
          br = rng.range(14, 28);
          bAng += rng.range(-0.24, 0.24);
          bx += cos(bAng) * br;
          by += sin(bAng) * br;
          bPts.push([bx, by]);
        }
        cracks.push({ pts: bPts, bb: bboxOf(bPts, 4), wScale: 0.62, isBranch: true });
      }
    }
    cracks.push({ pts, bb: bboxOf(pts, 5), wScale: 1.0, isBranch: false });
  }

  // Crisp kinetic sparks exploding around the shock cone
  const sparks: Spark[] = [];
  for (let i = 0; i < 46; i++) {
    sparks.push({
      t: rng.range(0, TAU),
      r0: rng.range(26, 172),
      len: rng.range(6, 20) * boostT,
      w: rng.range(0.75, 1.45),
      isInk: i % 4 === 0,
    });
  }

  // Velocity wake trails behind midground & splinter debris
  const trails: DebrisTrail[] = [];
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.tier === 0) continue;
    const [px, py, z] = projectToRef(s.c);
    const ox = px - kx, oy = py - ky;
    const ol = len2(ox, oy) || 1;
    const rpx = (s.r * FOC) / max(0.4, z);
    trails.push({
      px,
      py,
      ux: ox / ol,
      uy: oy / ol,
      len: min(ol * 0.48, rpx * 3.6 + 9),
      w: max(0.75, rpx * 0.34),
    });
  }

  // Sweeping multi-band calligraphic blade smear from behind the warrior's raised shoulder into clash!
  const sm0: [number, number] = [hx - 62, hy - 54];
  const sm1: [number, number] = [gx + 16, gy - 82];
  const sm2: [number, number] = [tx + 8, ty - 2];
  const smearMain: [number, number][] = [];
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const u = 1 - t;
    smearMain.push([
      u * u * sm0[0] + 2 * u * t * sm1[0] + t * t * sm2[0],
      u * u * sm0[1] + 2 * u * t * sm1[1] + t * t * sm2[1],
    ]);
  }
  // Secondary dry-brush split filament peeling off the outer crest of the blade smear
  const ws0: [number, number] = [hx - 48, hy - 68];
  const ws1: [number, number] = [gx + 34, gy - 98];
  const ws2: [number, number] = [tx - 10, ty - 18];
  const smearWisp: [number, number][] = [];
  for (let i = 0; i <= 36; i++) {
    const t = i / 36;
    const u = 1 - t;
    smearWisp.push([
      u * u * ws0[0] + 2 * u * t * ws1[0] + t * t * ws2[0],
      u * u * ws0[1] + 2 * u * t * ws1[1] + t * t * ws2[1],
    ]);
  }

  return {
    solids,
    kx,
    ky,
    tx,
    ty,
    bins,
    spikes,
    cracks,
    sparks,
    trails,
    smearMain,
    smearMainBb: bboxOf(smearMain, 24),
    smearWisp,
    smearWispBb: bboxOf(smearWisp, 10),
  };
}

// Signed distance to a tapered calligraphic polyline, returning [signedDist, paramT, signedSide]
function strokeEval(
  pts: [number, number][],
  x: number,
  y: number,
  hwFn: (t: number) => number,
): [number, number, number] {
  let bestD = 1e9;
  let bestT = 0;
  let bestSide = 0;
  const n = pts.length - 1;
  for (let i = 0; i < n; i++) {
    const ax = pts[i][0], ay = pts[i][1];
    const dx = pts[i + 1][0] - ax, dy = pts[i + 1][1] - ay;
    const l2 = dx * dx + dy * dy || 1;
    const s = cl01(((x - ax) * dx + (y - ay) * dy) / l2);
    const px = ax + dx * s - x;
    const py = ay + dy * s - y;
    const t = (i + s) / n;
    const dist = sqrt(px * px + py * py);
    const v = dist - hwFn(t);
    if (v < bestD) {
      bestD = v;
      bestT = t;
      bestSide = ((x - ax) * dy - (y - ay) * dx) / sqrt(l2);
    }
  }
  return [bestD, bestT, bestSide];
}

// ============================================================================
// 6. GLASS-BOX 4-PASS PEEL NON-PRINT RENDERER (BASE TONE / NORMALS / GEOMETRY)
// ============================================================================
function baseToneForMat(mat: number, isRedFace: boolean): C3 {
  switch (mat) {
    case M_SKIN: return [226, 195, 168];
    case M_HAIR: return [22, 24, 30];
    case M_HEADBAND: return [255, 59, 47];
    case M_SCARF: return [255, 59, 47];
    case M_HAORI: return [34, 38, 48];
    case M_COLLAR: return [247, 243, 234];
    case M_OBI: return [118, 36, 32];
    case M_HAKAMA: return [44, 48, 60];
    case M_BOOT: return [28, 30, 36];
    case M_SAYA: return [24, 20, 26];
    case M_TSUKA: return [56, 30, 32];
    case M_TSUBA: return [68, 72, 82];
    case M_BLADE: return [232, 238, 244];
    case M_DEBRIS: return isRedFace ? [216, 76, 62] : [96, 102, 114];
    default: return [236, 232, 223];
  }
}

function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyWind = cl01(opts.audioEnergy?.body ?? 0);
  const transientE = cl01(opts.audioEnergy?.transient ?? 0);
  const scene = buildSceneData(transientE, subBass);

  const out = new Uint8Array(W * H * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const rd = rayDirRef(rx, ry);

      // March 3D hero warrior + katana
      marchHero(CAM, rd, _heroHit, bodyWind, 48);
      let bestT = _heroHit.hit ? _heroHit.t : 1e9;
      let mat = _heroHit.hit ? _heroHit.mat : M_BG;
      let hitP: V3 = _heroHit.hit ? [_heroHit.px, _heroHit.py, _heroHit.pz] : [0, 0, 0];
      let hitN: V3 = [0, 0, -1];
      let debrisRedFace = false;
      let debrisEdge = false;

      // Intersect 3D convex shattering debris shards
      let sb: Solid | null = null;
      let sp = -1;
      for (let i = 0; i < scene.solids.length; i++) {
        const s = scene.solids[i];
        if (castSolid(s, CAM, rd) && _castT < bestT) {
          bestT = _castT;
          sb = s;
          sp = _castP;
        }
      }

      if (sb) {
        mat = M_DEBRIS;
        hitP = add3(CAM, rd, bestT);
        const o = sp * 4;
        hitN = [sb.pl[o], sb.pl[o + 1], sb.pl[o + 2]];
        debrisRedFace = sp === sb.redFace;
        const pxScale = bestT / FOC;
        let ed = 1e9;
        for (let k = 0; k < sb.n; k++) {
          if (k === sp) continue;
          const ko = k * 4;
          const dPlane = sb.pl[ko + 3] - (sb.pl[ko] * hitP[0] + sb.pl[ko + 1] * hitP[1] + sb.pl[ko + 2] * hitP[2]);
          if (dPlane < ed) ed = dPlane;
        }
        debrisEdge = ed < 1.15 * pxScale;
      } else if (mat !== M_BG) {
        hitN = heroNormal(hitP[0], hitP[1], hitP[2], bodyWind);
      }

      const o4 = (py * W + px) * 4;
      if (mat === M_BG) {
        // Subtle studio backdrop with faint radial clash epicenter reticle
        const dx = rx - scene.kx;
        const dy = ry - scene.ky;
        const dK = len2(dx, dy);
        const ring = abs(dK - 22) < 0.85 || (dK < 34 && (abs(dx) < 0.65 || abs(dy) < 0.65));
        if (isBase) {
          const g = 1 - cl01(dK / 440) * 0.06;
          out[o4] = Math.round((ring ? 218 : 238) * g);
          out[o4 + 1] = Math.round((ring ? 182 : 234) * g);
          out[o4 + 2] = Math.round((ring ? 174 : 226) * g);
        } else if (isNorm) {
          out[o4] = ring ? 58 : 22;
          out[o4 + 1] = ring ? 46 : 28;
          out[o4 + 2] = ring ? 78 : 50;
        } else {
          out[o4] = ring ? 66 : 30;
          out[o4 + 1] = ring ? 64 : 31;
          out[o4 + 2] = ring ? 72 : 36;
        }
        out[o4 + 3] = 255;
        continue;
      }

      const ndv = cl01(-(hitN[0] * rd[0] + hitN[1] * rd[1] + hitN[2] * rd[2]));
      const ndl = cl01(dot3(hitN, L_CLASH));
      const ndTop = cl01(dot3(hitN, L_TOP));

      if (isBase) {
        // Pure Base Tone material albedo with crisp silhouette lift
        const c = baseToneForMat(mat, debrisRedFace);
        const lift = 0.86 + 0.14 * ndv;
        const edgeDark = debrisEdge ? 0.68 : 1.0;
        out[o4] = cl(Math.round(c[0] * lift * edgeDark), 0, 255);
        out[o4 + 1] = cl(Math.round(c[1] * lift * edgeDark), 0, 255);
        out[o4 + 2] = cl(Math.round(c[2] * lift * edgeDark), 0, 255);
      } else if (isNorm) {
        // 3D World Normals + Ambient Occlusion & Clash-Direction Shadow
        const ao = mat === M_DEBRIS ? 0.90 : heroAO(hitP[0], hitP[1], hitP[2], hitN, bodyWind);
        const sh = mat === M_DEBRIS ? 0.92 : heroShadow(hitP[0], hitP[1], hitP[2], L_CLASH, bodyWind);
        const mod = 0.46 + 0.54 * ao * (0.35 + 0.65 * (ndl * sh * 0.72 + ndTop * 0.28));
        out[o4] = cl(Math.round((hitN[0] * 0.5 + 0.5) * 255 * mod), 0, 255);
        out[o4 + 1] = cl(Math.round((hitN[1] * 0.5 + 0.5) * 255 * mod), 0, 255);
        out[o4 + 2] = cl(Math.round((-hitN[2] * 0.5 + 0.5) * 255 * mod), 0, 255);
      } else {
        // 'geometry': Studio clay sculpture + subtle 3D topographic contour lines & shard facets
        const ao = mat === M_DEBRIS ? 0.88 : heroAO(hitP[0], hitP[1], hitP[2], hitN, bodyWind);
        const sh = mat === M_DEBRIS ? 0.92 : heroShadow(hitP[0], hitP[1], hitP[2], L_CLASH, bodyWind);
        const rim = (1 - ndv) * (1 - ndv);
        const clay = 0.20 + 0.58 * (ndl * sh * 0.75 + ndTop * 0.25) * ao + 0.18 * rim;
        const contour = mat !== M_DEBRIS
          && (abs(fract(hitP[1] * 10.0) - 0.5) < 0.032 || abs(fract(hitP[0] * 10.0) - 0.5) < 0.028)
          ? 0.09
          : 0;
        const edgeWire = debrisEdge ? -0.18 : 0;
        const lum = cl01(clay + contour + edgeWire);
        out[o4] = cl(Math.round(lum * 242), 0, 255);
        out[o4 + 1] = cl(Math.round(lum * 238), 0, 255);
        out[o4 + 2] = cl(Math.round(lum * 232), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 7. MAIN V14 PRINT RENDERER ("IAIJUTSU IMPACT FRAME")
// ============================================================================
interface SampleOut {
  pal: number;
  fig: number;
  ink: number;
}

function makePrintSampler(scene: SceneData, bodyWind: number, transientE: number) {
  const { kx, ky } = scene;
  const smearScale = 1 + 0.14 * bodyWind;
  const smearHw = (t: number): number =>
    (0.65 + 18.2 * powPos(t, 1.02) * powPos(1 - 0.90 * t, 0.40)) * smearScale;
  const wispHw = (t: number): number => (0.3 + 4.2 * powPos(t, 0.85) * (1 - 0.65 * t)) * smearScale;
  const shockBoost = 1 + 0.15 * transientE;

  // Shockwave ellipse rotation aligned dynamically to slash impact plane
  const caSh = cos(-0.46);
  const saSh = sin(-0.46);

  return (rx: number, ry: number, out: SampleOut, haloForceWhiteBgInk = false): void => {
    out.fig = 0;
    out.ink = 0;

    const rd = rayDirRef(rx, ry);
    const ox = rx - kx;
    const oy = ry - ky;
    const r = sqrt(ox * ox + oy * oy);
    const th = atan2(oy, ox);

    // --- LAYER 1: BLINDING WHITE FLASH FIELD + CALLIGRAPHIC CONVERGING SPEED WEDGES ---
    let v = PAPER;
    if (!haloForceWhiteBgInk) {
      const binIdx = floor(((th + PI) / TAU) * NB_BINS) % NB_BINS;
      const list = scene.bins[binIdx < 0 ? binIdx + NB_BINS : binIdx];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (r <= f.r0) continue;
        const a = abs(angDiff(th, f.t));
        if (f.hair) {
          if (a * r < f.w * sstep(f.r0, f.r0 + 28, r)) {
            v = INK;
            out.ink = 1;
            break;
          }
        } else {
          const wAng = f.w * (1 - f.r0 / r);
          if (a < wAng) {
            // Subtle dry-brush split streak inside wide primary wedges near outer frame
            const isDrySplit = f.split === 1 && r > f.r0 + 95 && a < wAng * 0.22;
            if (!isDrySplit) {
              v = INK;
              out.ink = 1;
              break;
            }
          }
        }
      }
    }

    // --- LAYER 2: ASYMMETRIC MULTI-LAYER VERMILION & INK SPIKE DETONATION STAR ---
    let rRed = 28 * shockBoost;
    let rInk = 0;
    for (let i = 0; i < scene.spikes.length; i++) {
      const sp = scene.spikes[i];
      const a = abs(angDiff(th, sp.t));
      if (a < sp.w) {
        const reach = 28 + (sp.len - 28) * (1 - a / sp.w);
        if (sp.isInk) {
          if (reach > rInk) rInk = reach;
        } else if (reach > rRed) {
          rRed = reach;
        }
      }
    }
    if (r < rInk && r >= rRed * 0.72) {
      v = INK;
      out.ink = 0;
    }
    if (r < rRed) {
      v = RED;
      out.ink = 0;
      if (r < rRed * 0.46 - 3) v = PAPER;
    }

    // --- LAYER 3: BRANCHING JAGGED IMPACT LIGHTNING CRACKS ---
    for (let i = 0; i < scene.cracks.length; i++) {
      const cr = scene.cracks[i];
      const bb = cr.bb;
      if (rx < bb.x0 || rx > bb.x1 || ry < bb.y0 || ry > bb.y1) continue;
      const [cd, ct] = strokeEval(cr.pts, rx, ry, (t) => max(0.95, (1.15 + 2.45 * (1 - t)) * cr.wScale));
      if (cd < 0) {
        v = INK;
        out.ink = 0;
        // White-hot lightning core only inside the bold inner 65% of primary bolts (zero dotted tip breakup!)
        if (!cr.isBranch && ct < 0.65 && cd < -0.95) v = PAPER;
        break;
      }
    }

    // --- LAYER 4: CHOREOGRAPHED MULTI-BAND VERMILION BLADE SMEAR + DRY-BRUSH WISP ---
    const smearBb = scene.smearMainBb;
    if (rx >= smearBb.x0 && rx <= smearBb.x1 && ry >= smearBb.y0 && ry <= smearBb.y1) {
      const [sd, st, sSide] = strokeEval(scene.smearMain, rx, ry, smearHw);
      if (sd < 1.55) {
        out.ink = 0;
        if (sd >= 0) {
          // Taper ink outline away as smear merges into the blinding clash core
          if (st < 0.92 && r > 22) v = INK;
        } else {
          const hw = smearHw(st);
          const distCenter = abs(sSide);
          // White-hot leading core hugging the lower/cutting side + dynamic ink velocity groove
          if (sSide > -hw * 0.14 && sSide < hw * 0.42 && st > 0.12) {
            v = PAPER;
          } else if (abs(sSide + hw * 0.56) < 0.85 && st > 0.25 && st < 0.88 && distCenter < hw * 0.92) {
            v = INK;
          } else {
            v = RED;
          }
        }
      }
    }
    const wb = scene.smearWispBb;
    if (rx >= wb.x0 && rx <= wb.x1 && ry >= wb.y0 && ry <= wb.y1) {
      const [wd] = strokeEval(scene.smearWisp, rx, ry, wispHw);
      if (wd < 0.95) {
        out.ink = 0;
        v = wd >= 0 ? INK : RED;
      }
    }

    // --- LAYER 5: 3D SCULPTED SDF WARRIOR & AUTHENTIC CURVED KATANA ---
    marchHero(CAM, rd, _heroHit, bodyWind, 56);
    let bestT = _heroHit.hit ? _heroHit.t : 1e9;
    let heroMat = _heroHit.hit ? _heroHit.mat : M_BG;
    if (_heroHit.hit) {
      out.fig = 1;
      out.ink = 0;
      const n = heroNormal(_heroHit.px, _heroHit.py, _heroHit.pz, bodyWind);
      const ndl = dot3(n, L_CLASH);
      const ndTop = dot3(n, L_TOP);
      const ndv = abs(dot3(n, rd));

      if (heroMat === M_BLADE) {
        // Curved beveled shinogi-zukuri katana: crisp obsidian rim, blinding white steel flat,
        // and razor vermilion clash-glint along the lower cutting edge (ha)!
        if (ndv < 0.34) {
          v = INK;
        } else if (n[1] < 0.08 && n[2] > -0.82) {
          v = RED;
        } else {
          v = PAPER;
        }
      } else if (heroMat === M_TSUBA) {
        v = ndv < 0.34 ? INK : ndl > 0.56 ? PAPER : INK;
      } else if (heroMat === M_TSUKA) {
        // Diamond wrap pattern alternates crisp white highlight diamonds on dark hilt
        const wrapLit = ndl > 0.42 && sin((_heroHit.px + _heroHit.py) * 48.0) > 0.15;
        v = wrapLit ? PAPER : INK;
      } else if (heroMat === M_SCARF || heroMat === M_HEADBAND) {
        // Flowing silk vermilion ribbons: crisp ink outline + bold graphic-ink fold shadow!
        v = ndv < 0.28 ? INK : ndl > 0.08 || ndTop > 0.40 ? RED : INK;
      } else if (heroMat === M_COLLAR) {
        // Crisp white inner kimono V-collar catching clash flash
        v = ndv < 0.26 ? INK : PAPER;
      } else if (heroMat === M_SKIN) {
        // Intense key-animation 3/4 profile face below the hachimaki: fierce clash-lit cheekbone & jaw!
        v = ndv < 0.28 ? INK : ndl > 0.22 || ndTop > 0.58 ? PAPER : INK;
      } else if (heroMat === M_OBI) {
        // Cinched obi sash with vivid vermilion clash rim highlight
        v = ndv < 0.25 ? INK : ndl > 0.44 ? RED : INK;
      } else if (heroMat === M_SAYA) {
        // Glossy lacquered scabbard catching a razor white specular highlight line
        v = ndv < 0.28 ? INK : ndTop > 0.72 ? PAPER : INK;
      } else if (heroMat === M_HAKAMA) {
        // Pleated hakama: bold obsidian ink mass carved by a smooth sweeping white key-animation
        // clash-light slash down the leading front knife-pleat & top trailing thigh crest!
        const grazingRim = ndl > 0.54 && ndv < 0.80;
        const pleatCrest = ndl > 0.72 && _heroHit.px > 0.28;
        v = ndv < 0.25 ? INK : grazingRim || pleatCrest ? PAPER : INK;
      } else if (heroMat === M_HAORI) {
        // Flowing haori coat, tamoto sleeves & wrapped forearms: cohesive graphic obsidian silhouette
        // with surgical anime Fresnel rim slashes strictly along clash-facing leading edges!
        const clashRim = ndl > 0.54 && ndv < 0.66 && _heroHit.py > 1.06;
        const coatCrest = _heroHit.px < -0.20 && ndTop > 0.78 && ndv < 0.64;
        v = ndv < 0.26 ? INK : clashRim || coatCrest ? PAPER : INK;
      } else {
        // Hair, gauntlets & braced tabi sandals: stark obsidian with crisp clash rim slash
        v = ndv < 0.26 ? INK : ndl > 0.68 && ndv < 0.64 ? PAPER : INK;
      }
    }

    // --- LAYER 6: DEPTH-LAYERED 3D CONVEX SHATTERING DEBRIS SHARDS ---
    let sb: Solid | null = null;
    let sp = -1;
    let st = 1e9;
    for (let i = 0; i < scene.solids.length; i++) {
      const s = scene.solids[i];
      // Keep the curved katana blade & tsuba unobstructed by small midground debris chips
      if (heroMat === M_BLADE && s.tier > 0) continue;
      if (castSolid(s, CAM, rd) && _castT < st && _castT < bestT) {
        st = _castT;
        sb = s;
        sp = _castP;
      }
    }
    if (sb) {
      const pl = sb.pl;
      const pp = add3(CAM, rd, st);
      const o = sp * 4;
      const n: V3 = [pl[o], pl[o + 1], pl[o + 2]];
      const pxScale = st / FOC;
      let ed = 1e9;
      for (let k = 0; k < sb.n; k++) {
        if (k === sp) continue;
        const ko = k * 4;
        const dPlane = pl[ko + 3] - (pl[ko] * pp[0] + pl[ko + 1] * pp[1] + pl[ko + 2] * pp[2]);
        if (dPlane < ed) ed = dPlane;
      }
      const lam = dot3(n, L_CLASH);
      const edgeW = sb.tier === 0 ? 1.45 : 1.05;
      const isEdge = ed < edgeW * pxScale;
      // Binary graphic-ink facet lighting with vermilion clash-heated fracture face
      v = sp === sb.redFace ? RED : lam > 0.28 ? PAPER : INK;
      // Iconic sakuga inverted facet bevel lines (ink on bright faces, crisp white seam on black faces!)
      if (isEdge) v = v === INK ? PAPER : INK;
      out.ink = 0;
      out.fig = 0;
    }

    // --- LAYER 7: INVERTED DEBRIS VELOCITY TRAILS (ONLY ON OPEN FLASH FIELD) ---
    if (!sb && heroMat === M_BG) {
      for (let i = 0; i < scene.trails.length; i++) {
        const tr = scene.trails[i];
        const qx = rx - tr.px;
        const qy = ry - tr.py;
        const along = -(qx * tr.ux + qy * tr.uy);
        if (along <= 0 || along >= tr.len) continue;
        const lat = abs(qx * tr.uy - qy * tr.ux);
        if (lat < tr.w * (1 - along / tr.len)) {
          v = v === RED ? PAPER : v === PAPER ? INK : PAPER;
          out.ink = 0;
          break;
        }
      }
    }

    // --- LAYER 8: CALLIGRAPHIC INVERTED SHOCKWAVE ARCS ---
    if (heroMat === M_BG) {
      const u = ox * caSh - oy * saSh;
      const wv = ox * saSh + oy * caSh;
      const arcs: readonly [number, number, number, number, number][] = [
        [124 * shockBoost, 68 * shockBoost, -2.55, 0.35, 5.2],
        [188 * shockBoost, 102 * shockBoost, 0.45, 3.25, 6.4],
        [82 * shockBoost, 40 * shockBoost, 1.05, 4.15, 3.2],
      ];
      for (let i = 0; i < arcs.length; i++) {
        const [A, B, a0, a1, wMax] = arcs[i];
        const f = (u / A) * (u / A) + (wv / B) * (wv / B) - 1;
        const gx = (2 * u) / (A * A);
        const gy = (2 * wv) / (B * B);
        const dist = abs(f) / (sqrt(gx * gx + gy * gy) || 1);
        const s = (atan2(wv / B, u / A) - a0) / (a1 - a0);
        const th2 = s > 0 && s < 1 ? wMax * powPos(s, 0.42) * powPos(1 - s, 1.48) * 2.45 : 0;
        if (th2 > 0.22 && dist < th2) {
          // Sakuga negative-flash inversion across the shockwave ring
          v = v === RED ? INK : RED;
          out.ink = 0;
        }
      }

      // --- LAYER 9: SHARP KINETIC SPARKS ---
      for (let i = 0; i < scene.sparks.length; i++) {
        const spk = scene.sparks[i];
        const al = r - spk.r0;
        if (al > 0 && al < spk.len) {
          const lat = abs(angDiff(th, spk.t)) * r;
          if (lat < spk.w * (1 - al / spk.len)) {
            v = spk.isInk ? INK : RED;
            out.ink = 0;
            break;
          }
        }
      }
    }

    out.pal = v;
  };
}

function renderD19(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(16, Math.round(width));
  const H = max(16, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyWind = cl01(opts.audioEnergy?.body ?? 0);
  const transientE = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const scene = buildSceneData(transientE, subBass);
  const sample = makePrintSampler(scene, bodyWind, transientE);
  const tmpOut: SampleOut = { pal: PAPER, fig: 0, ink: 0 };

  const N = W * H;
  const palBuf = new Uint8Array(N);
  const figBuf = new Uint8Array(N);
  const inkBuf = new Uint8Array(N);

  // PASS 1: Primary full-scene evaluation at output resolution
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      sample(rx, ry, tmpOut, false);
      const k = row + px;
      palBuf[k] = tmpOut.pal;
      figBuf[k] = tmpOut.fig;
      inkBuf[k] = tmpOut.ink;
    }
  }

  // PASS 2: Crisp white silhouette separation halo around warrior & katana
  // (separable box dilation knocks back converging black speed-wedges near the hero!)
  const rad = max(2, Math.round(6.5 / view.s));
  const tmpHal = new Uint8Array(N);
  const halBuf = new Uint8Array(N);
  for (let py = 0; py < H; py++) {
    const row = py * W;
    let cnt = 0;
    for (let px = -rad; px < W; px++) {
      if (px + rad < W) cnt += figBuf[row + px + rad];
      if (px - rad - 1 >= 0) cnt -= figBuf[row + px - rad - 1];
      if (px >= 0) tmpHal[row + px] = cnt > 0 ? 1 : 0;
    }
  }
  for (let px = 0; px < W; px++) {
    let cnt = 0;
    for (let py = -rad; py < H; py++) {
      if (py + rad < H) cnt += tmpHal[(py + rad) * W + px];
      if (py - rad - 1 >= 0) cnt -= tmpHal[(py - rad - 1) * W + px];
      if (py >= 0) halBuf[py * W + px] = cnt > 0 ? 1 : 0;
    }
  }
  for (let k = 0; k < N; k++) {
    if (halBuf[k] && inkBuf[k]) palBuf[k] = PAPER;
  }

  // PASS 2B: Razor-sharp hand-inked outer keyline around hero warrior & curved katana
  // (keeps bright clash-lit edges, steel blade, and white collar unmistakably crisp against white flash!)
  const outInkMask = new Uint8Array(N);
  const inkR = max(1, Math.round(1.35 / view.s));
  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const k = row + px;
      if (!figBuf[k]) continue;
      let onEdge = false;
      for (let dy = -inkR; dy <= inkR && !onEdge; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= H) { onEdge = true; break; }
        const yRow = yy * W;
        for (let dx = -inkR; dx <= inkR; dx++) {
          const xx = px + dx;
          if (xx < 0 || xx >= W || !figBuf[yRow + xx]) {
            onEdge = true;
            break;
          }
        }
      }
      if (onEdge) {
        outInkMask[k] = 1;
        palBuf[k] = INK;
      }
    }
  }

  // PASS 3: Adaptive 2x2 Edge Supersampling (razor-clean diagonals & curved katana,
  // 100% pure canonical 3-color interiors, zero jagged aliasing!)
  const out = new Uint8Array(N * 4);
  const qOff = 0.25 * view.s;

  for (let py = 0; py < H; py++) {
    const row = py * W;
    const ryC = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const k = row + px;
      const c0 = palBuf[k];
      const isEdge =
        !outInkMask[k] && (
          (px > 0 && palBuf[k - 1] !== c0) ||
          (px + 1 < W && palBuf[k + 1] !== c0) ||
          (py > 0 && palBuf[k - W] !== c0) ||
          (py + 1 < H && palBuf[k + W] !== c0)
        );

      const o4 = k * 4;
      if (!isEdge) {
        const col = PAL[c0];
        out[o4] = col[0];
        out[o4 + 1] = col[1];
        out[o4 + 2] = col[2];
        out[o4 + 3] = 255;
      } else {
        const rxC = view.ox + (px + 0.5) * view.s;
        const inHalo = halBuf[k] === 1;
        let rr = 0, gg = 0, bb = 0;
        for (let sj = -1; sj <= 1; sj += 2) {
          for (let si = -1; si <= 1; si += 2) {
            sample(rxC + si * qOff, ryC + sj * qOff, tmpOut, inHalo);
            const c = PAL[tmpOut.pal];
            rr += c[0];
            gg += c[1];
            bb += c[2];
          }
        }
        out[o4] = Math.round(rr * 0.25);
        out[o4 + 1] = Math.round(gg * 0.25);
        out[o4 + 2] = Math.round(bb * 0.25);
        out[o4 + 3] = 255;
      }
    }
  }

  // PASS 4: Minimal Key-Animation Exposure Plate Corner Slug (`hud !== false`)
  if (showHud) {
    const scale = min(W, H) / 360;
    const padX = max(8, Math.round(10 * scale));
    const padY = max(6, Math.round(8 * scale));
    const capH = max(6.0, min(11.0, 8.2 * scale));
    const label = 'D19 // SAKUGA-IMPACT';
    const m = measureGroteskText(label, { capHeightPx: capH, weight: 0.19, trackingFrac: 0.11 });

    // Clean crisp paper backing pill with sharp 1px ink border in top-left flash corner
    const bx0 = padX - Math.round(4 * scale);
    const by0 = padY - Math.round(3 * scale);
    const chipW = max(5, Math.round(capH * 0.95));
    const swGap = Math.round(5 * scale);
    const bx1 = min(W - 4, Math.round(padX + m.widthPx + swGap + chipW * 3 + 5 * scale));
    const by1 = min(H - 4, Math.round(padY + capH + 3.5 * scale));

    for (let yy = max(0, by0); yy <= by1; yy++) {
      for (let xx = max(0, bx0); xx <= bx1; xx++) {
        const isRim = xx === bx0 || xx === bx1 || yy === by0 || yy === by1;
        const c = isRim ? PAL[INK] : PAL[PAPER];
        const o4 = (yy * W + xx) * 4;
        out[o4] = c[0];
        out[o4 + 1] = c[1];
        out[o4 + 2] = c[2];
      }
    }

    drawGroteskTextRgba(out, W, H, padX, padY, label, [PAL[INK][0], PAL[INK][1], PAL[INK][2]], {
      capHeightPx: capH,
      weight: 0.19,
      trackingFrac: 0.11,
    });

    // 3-color canonical impact swatches (#050507, #FF3B2F, #FFFFFF)
    const swX0 = Math.round(padX + m.widthPx + swGap);
    const swY0 = Math.round(padY + capH * 0.14);
    const swH = max(4, Math.round(capH * 0.72));
    const swatchOrder: readonly number[] = [INK, RED, PAPER];
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const col = PAL[swatchOrder[sIdx]];
      const x0 = swX0 + sIdx * chipW;
      for (let yy = swY0; yy < min(H, swY0 + swH); yy++) {
        for (let xx = x0; xx < min(W, x0 + chipW); xx++) {
          const isRim = xx === swX0 || xx === swX0 + 3 * chipW - 1 || yy === swY0 || yy === swY0 + swH - 1;
          const c = isRim ? PAL[INK] : col;
          const o4 = (yy * W + xx) * 4;
          out[o4] = c[0];
          out[o4 + 1] = c[1];
          out[o4 + 2] = c[2];
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'D19',
  id: 'raw_sakuga_impact',
  title: 'Raw Sakuga Impact Strobe',
  subject:
    'Iaijutsu impact frame: a foreshortened lunging swordsman in flowing haori, pleated hakama, and whipping vermilion scarf finishes a diagonal draw-cut as the curved katana detonates a clash point into shattered 3D convex debris under converging ink speed wedges, jagged lightning cracks, and inverted shockwave arcs',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderD19(width, height, opts),
};
