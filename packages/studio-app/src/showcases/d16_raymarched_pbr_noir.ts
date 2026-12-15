// D16 Raymarched PBR Noir & Volumetrics: "The Witness at Courtyard Nine" (v14 Visual Art Overhaul).
// Preserves the canonical nocturnal architectural noir soul while rebuilding every element through the
// full v14 deterministic 3D stack:
//   - Hero 3D SDF Sculpt (The Witness): Contrapposto noir detective in a wind-swept belted trench coat
//     with sculpted vertical pleats, shoulder storm-flap yoke, upturned collar, hand-in-pocket silhouette
//     gap, tailored trousers & wet leather boots, sculpted upturned profile, and a pinched-crown
//     teardrop fedora with silk grosgrain band and dipped snap-brim catching a silver-ice rim light.
//   - Architectural Fluted Plinth: Two-tiered beveled basalt dais with radial slab joints, recessed
//     #38F2FF cyan neon luminaire collar held by 6 machined retaining stanchion brackets, double-torus
//     astragal base molding, 16-flute concave gunmetal shaft with fillet stops & equatorial ring,
//     cantilevered capital, and a concave matte-basalt optical basin engineered to display the caustic.
//   - Cauchy Optical Glass Oracle Orb: Analytic sphere optics with Schlick Fresnel reflection, 5-band
//     spectral Cauchy dispersion (red/amber -> emerald -> cyan -> sapphire-violet), double-surface
//     refraction with total-internal-reflection rim, Beer-Lambert crystal transmission, overhead spot
//     glint, and a luminous 3-wavelength Cauchy ball-lens caustic focused into the plinth basin below.
//   - Brutalist Courtyard Monoliths & Wet Mirror Puddles: Six chamfered basalt piers with carved
//     horizontal reveal courses, vertical rain-runnel roughness modulation, recessed vertical cyan
//     beacon luminaire channel with structural louver mullions, staggered running-bond wet basalt
//     flagstones, organic mirror puddles with concentric Voronoi raindrop ripples, physical GGX
//     reflections, and roughness-driven vertical reflection smear.
//   - Sculpted Volumetric Spot Cone & Fine Rain: Raymarched overhead spotlight with real cast umbra
//     shadow shafts and converging orb caustic cone, restrained negative space (>= 22%), fine depth-
//     layered anti-aliased rain streaks, selective 4x silhouette AA, dual bloom, and canonical 5-color
//     noir grading (#07080C -> #151B28 -> #3A4968 -> #9FB6DC -> #F4F8FF + #38F2FF cyan accent).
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

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical D16 paletteRamp: ['07080c', '151b28', '3a4968', '9fb6dc', 'f4f8ff'] + accent '38f2ff'
const COL_OBSIDIAN: C3 = [0x07, 0x08, 0x0c];
const COL_MIDNIGHT: C3 = [0x15, 0x1b, 0x28];
const COL_STEEL: C3 = [0x3a, 0x49, 0x68];
const COL_MIST: C3 = [0x9f, 0xb6, 0xdc];
const COL_ZENITH: C3 = [0xf4, 0xf8, 0xff];
const COL_CYAN_U8: C3 = [0x38, 0xf2, 0xff];

const RAMP: readonly [number, C3][] = [
  [0.00, COL_OBSIDIAN],
  [0.24, COL_MIDNIGHT],
  [0.54, COL_STEEL],
  [0.80, COL_MIST],
  [1.00, COL_ZENITH],
];

const BAYER_4X4: readonly number[] = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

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
const fract = (x: number): number => x - floor(x);
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

function unit3(x: number, y: number, z: number): V3 {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

// Deterministic 3D integer hash & smooth value noise (zero Math.random)
function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, z: number): number {
  const ix = floor(x);
  const iy = floor(y);
  const iz = floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a00 = hash3(ix, iy, iz);
  const a10 = hash3(ix + 1, iy, iz);
  const a01 = hash3(ix, iy + 1, iz);
  const a11 = hash3(ix + 1, iy + 1, iz);
  const b00 = hash3(ix, iy, iz + 1);
  const b10 = hash3(ix + 1, iy, iz + 1);
  const b01 = hash3(ix, iy + 1, iz + 1);
  const b11 = hash3(ix + 1, iy + 1, iz + 1);
  const c0 = (a00 + (a10 - a00) * fx) * (1 - fy) + (a01 + (a11 - a01) * fx) * fy;
  const c1 = (b00 + (b10 - b00) * fx) * (1 - fy) + (b01 + (b11 - b01) * fx) * fy;
  return c0 + (c1 - c0) * fz;
}

function fbm2(x: number, z: number, seed: number): number {
  return (
    vnoise(x, z, seed) * 0.58 +
    vnoise(x * 2.07 + 4.3, z * 2.07 - 2.1, seed + 7) * 0.28 +
    vnoise(x * 4.21 - 7.1, z * 4.21 + 5.6, seed + 19) * 0.14
  );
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

function sdCyl(r: number, y: number, R: number, h: number): number {
  const dx = r - R;
  const dy = abs(y) - h;
  return len2(max(dx, 0), max(dy, 0)) + min(max(dx, dy), 0);
}

function sdCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdTapCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}

function sdEllip(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const k0 = len3(x / rx, y / ry, z / rz);
  if (k0 < 1e-6) return -min(rx, ry, rz);
  const k1 = len3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return (k0 * (k0 - 1)) / k1;
}

function sdRoundCone(qx: number, qy: number, r1: number, r2: number, h: number): number {
  const b = (r1 - r2) / h;
  const a = sqrt(max(1e-6, 1 - b * b));
  const k = -qx * b + qy * a;
  if (k < 0) return len2(qx, qy) - r1;
  if (k > a * h) return len2(qx, qy - h) - r2;
  return qx * a + qy * b - r1;
}

// ============================================================================
// 2. COURTYARD NINE SCENE GEOMETRY & LIGHTING RIG
// ============================================================================
const M_FLOOR = 1;
const M_PLINTH = 2;
const M_PLINTH_CAP = 3;
const M_NEON_RING = 4;
const M_ORB = 5;
const M_COAT = 6;
const M_TROUSER = 7;
const M_BOOT = 8;
const M_HAT = 9;
const M_HAT_BAND = 10;
const M_SKIN = 11;
const M_BUCKLE = 12;
const M_BG = 13;
const M_BEACON_BAR = 14;
const M_MONO = 20; // 20..25 for monoliths 0..5

// Plinth & Oracle Orb coordinates
const PX = 0.04;
const PZ = 0.06;
const OC: V3 = [PX, 2.15, PZ];
const OR = 0.44;
const OR2 = OR * OR;

// Witness coordinates & orientation (left-of-center, 3/4 profile gazing up at orb)
const FX = -1.24;
const FZ = -0.44;
const FF = unit3(PX - FX, 0, PZ - FZ + 0.14);

// Overhead Volumetric Spotlight aiming straight through the Oracle Orb onto the plinth basin
const LS: V3 = [0.22, 9.6, 0.14];
const SD = unit3(PX - LS[0], 1.46 - LS[1], PZ - LS[2]);
const COS_IN = cos(0.108);
const COS_OUT = cos(0.172);
const SPOT_I = 285;
const SPOT_C: V3 = [0.85, 0.94, 1.08];

// Brutalist Courtyard Basalt Monoliths
interface MonolithSpec {
  readonly cx: number;
  readonly cz: number;
  readonly c: number;
  readonly s: number;
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  readonly boundR: number;
  readonly hasBeacon: boolean;
  readonly hasSlits: boolean;
  readonly bays: number;
}

const MONO: readonly MonolithSpec[] = [
  // 0: Left foreground framing wing pier (carves deep noir negative space)
  [-4.15, 2.05, 0.48, 0.62, 3.9, 0.42, false, false, 2],
  // 1: Left-mid monumental stepped basalt tower with recessed vertical slit gallery
  [-2.20, 4.95, 0.16, 0.86, 5.4, 0.48, false, true, 3],
  // 2: Right-mid hero Beacon Monolith housing recessed vertical #38F2FF cyan luminaire
  [1.82, 3.85, -0.20, 0.76, 4.9, 0.46, true, false, 3],
  // 3: Right foreground framing wing pier
  [4.28, 2.15, -0.54, 0.58, 3.6, 0.40, false, false, 2],
  // 4: Far-left flanking tower (frames 16:9 widescreen cleanly)
  [-6.15, 6.75, 0.28, 1.05, 6.2, 0.52, false, true, 3],
  // 5: Far-right flanking tower (frames 16:9 widescreen cleanly)
  [6.05, 6.10, -0.32, 0.96, 5.5, 0.50, false, false, 3],
].map(([cx, cz, a, hx, hy, hz, hasBeacon, hasSlits, bays]) => {
  const ncx = cx as number;
  const ncz = cz as number;
  const na = a as number;
  const nhx = hx as number;
  const nhy = hy as number;
  const nhz = hz as number;
  return {
    cx: ncx,
    cz: ncz,
    c: cos(na),
    s: sin(na),
    hx: nhx,
    hy: nhy,
    hz: nhz,
    boundR: len2(nhx, nhz) + 0.25,
    hasBeacon: hasBeacon as boolean,
    hasSlits: hasSlits as boolean,
    bays: bays as number,
  };
});

// Cyan beacon light source positioned right outside the recessed luminaire slot of MONO[2]
const BEACON_M = MONO[2];
const BEACON_LX = 0.18;
const LC: V3 = [
  BEACON_M.cx + BEACON_LX * BEACON_M.c + (-BEACON_M.hz - 0.30) * BEACON_M.s,
  2.45,
  BEACON_M.cz - BEACON_LX * BEACON_M.s + (-BEACON_M.hz - 0.30) * BEACON_M.c,
];
const CYAN: V3 = [0.22, 0.95, 1.0];

// Cold slate atmospheric fill light from upper-left courtyard vault
const LF: V3 = [-4.4, 4.5, 3.8];
const FILL_C: V3 = [0.24, 0.34, 0.58];

// Secondary subtle plinth cyan ring bounce light (illuminates Witness lower coat hem & fluted shaft!)
const L_RING: V3 = [PX, 0.42, PZ];

// Mutable module-scope trace state (strictly deterministic single-threaded per pixel, zero alloc)
let MAT = 0;
let NO_ORB = false;
let AUDIO_SUB = 0;
let AUDIO_BODY = 0;
let AUDIO_TRANSIENT = 0;

// ============================================================================
// 3. HERO 3D SDF SCULPTING: THE WITNESS, FLUTED PLINTH & MONOLITHS
// ============================================================================

/** Sculpted 3D SDF for The Witness (belted trench coat, upturned collar, hand-in-pocket, fedora). */
function sdWitness(x: number, y: number, z: number): number {
  const px = x - FX;
  const pz = z - FZ;
  // Local frame: +a = forward toward orb, +b = right side (away from camera), -b = camera-facing left
  const a = px * FF[0] + pz * FF[2];
  const b = px * FF[2] - pz * FF[0];

  let d = 1e9;
  let m = M_COAT;

  // ---- 1. Contrapposto Trousers & Wet Leather Boots ----
  // Left leg (camera-facing, b < 0) stepped slightly forward toward the plinth
  const dLegL = sdTapCap(a, y, b, 0.055, 0.06, -0.105, 0.015, 0.62, -0.095, 0.062, 0.074);
  // Right leg (b > 0) planted solidly slightly back
  const dLegR = sdTapCap(a, y, b, -0.055, 0.06, 0.105, -0.018, 0.62, 0.092, 0.062, 0.074);
  const dTrouser = min(dLegL, dLegR);
  if (dTrouser < d) {
    d = dTrouser;
    m = M_TROUSER;
  }

  // Sculpted heeled leather boots grounded flush at y = 0.0
  const dBootL = min(
    sdEllip(a - 0.105, y - 0.044, b + 0.105, 0.145, 0.044, 0.058),
    sdBox(a - 0.04, y - 0.032, b + 0.105, 0.065, 0.032, 0.052) - 0.008,
  );
  const dBootR = min(
    sdEllip(a + 0.005, y - 0.044, b - 0.105, 0.142, 0.044, 0.058),
    sdBox(a + 0.065, y - 0.032, b - 0.105, 0.065, 0.032, 0.052) - 0.008,
  );
  const dBoots = max(min(dBootL, dBootR), -y);
  if (dBoots < d) {
    d = dBoots;
    m = M_BOOT;
  }

  // ---- 2. Wind-Swept Belted Trench Coat / Greatcoat ----
  // Wind blows softly backward (-a) toward the coat hem, creating dramatic noir diagonal sweep
  const hemT = cl01((1.06 - y) / 0.66);
  const windShift = 0.16 * hemT * hemT + 0.04 * hemT;
  const ca = a + windShift;
  const ang = atan2(b, ca);
  // Five subtle vertical fabric drape pleats deepening toward the hem
  const pleat = 0.013 * hemT * cos(ang * 5.0 + 0.65) + 0.006 * hemT * sin(ang * 9.0 - 0.4);
  // Elliptical flared lower coat skirt (y = 0.42..1.04)
  const skirtR = len2(ca * 1.18, b * 0.96) + pleat;
  let dCoat = sdRoundCone(skirtR, y - 0.42, 0.285, 0.168, 0.62) * 0.78;
  // Crisp angled coat hem cut (higher slightly in front for stride clearance, trailing lower in back)
  const hemPlane = 0.43 + 0.045 * cl01((a + 0.15) * 2.2) - y;
  dCoat = smax(dCoat, hemPlane, 0.018);
  // Subtle front vent split so forward trouser leg peeks cleanly through
  const ventCut = -sdBox(a - 0.16, y - 0.53, b + 0.02, 0.11, 0.14, 0.032);
  dCoat = smax(dCoat, ventCut, 0.016);

  // Upper tailored torso (cinched waist y=0.98 flaring cleanly into broad structured shoulders y=1.40)
  const torsoR = len2((a - 0.01) * 1.24, b * 0.88);
  const dTorso = sdRoundCone(torsoR, y - 0.96, 0.164, 0.212, 0.45) * 0.82;
  dCoat = smin(dCoat, dTorso, 0.04);

  // Broad tailored shoulders + subtle double-breasted storm-flap yoke (smoothly integrated, no poncho shelf)
  const dShoulder = sdEllip(a - 0.005, y - 1.385, b, 0.142, 0.082, 0.248);
  dCoat = smin(dCoat, dShoulder, 0.042);
  // Crisp structured shoulder epaulette ridges catching the overhead spotlight
  const dEpau = sdTapCap(a, y, abs(b), -0.01, 1.445, 0.11, -0.005, 1.415, 0.225, 0.022, 0.020);
  dCoat = smin(dCoat, dEpau, 0.014);

  // Sculpted cinched trench coat waist belt (raised band around y = 0.985)
  const beltR = len2((a + 0.01) * 1.22, b * 0.90);
  const dBelt = sdCyl(beltR, y - 0.985, 0.174, 0.026) - 0.006;
  dCoat = smin(dCoat, dBelt, 0.012);

  // Double-breasted notched lapel ridge & crisp upturned high storm collar framing the jaw/neck
  const collarR = len2((a + 0.022) * 1.16, b * 1.02);
  let dCollar = sdRoundCone(collarR, y - 1.38, 0.142, 0.116, 0.155) * 0.80;
  // Open front V-notch at throat so chin and collar silhouette read unmistakably
  const throatNotch = -sdEllip(a - 0.115, y - 1.495, b, 0.075, 0.075, 0.052);
  dCollar = smax(dCollar, throatNotch, 0.012);
  dCoat = smin(dCoat, dCollar, 0.022);

  // ---- 3. Expressive Detective Arms (Hand-in-Pocket Noir Pose with Clean Silhouette Gap!) ----
  // Camera-facing left arm (b < 0): bent elbow swept clearly back (-a) -> forearm tucking into coat pocket
  const dArmLUpper = sdTapCap(a, y, b, -0.010, 1.355, -0.220, -0.105, 1.08, -0.275, 0.064, 0.052);
  const dArmLFore = sdTapCap(a, y, b, -0.105, 1.08, -0.275, 0.032, 0.92, -0.188, 0.052, 0.044);
  const dArmL = smin(dArmLUpper, dArmLFore, 0.024);
  dCoat = smin(dCoat, dArmL, 0.024);

  // Far right arm (b > 0): relaxed slightly forward toward coat hip
  const dArmRUpper = sdTapCap(a, y, b, 0.005, 1.35, 0.220, 0.055, 1.05, 0.242, 0.064, 0.052);
  const dArmRFore = sdTapCap(a, y, b, 0.055, 1.05, 0.242, 0.118, 0.86, 0.195, 0.052, 0.042);
  const dArmR = smin(dArmRUpper, dArmRFore, 0.024);
  dCoat = smin(dCoat, dArmR, 0.024);

  if (dCoat < d) {
    d = dCoat;
    m = M_COAT;
  }

  // Subtle metallic trench belt buckle catch at front-left waist
  const dBuckle = sdBox(a - 0.135, y - 0.985, b + 0.045, 0.016, 0.028, 0.026) - 0.004;
  if (dBuckle < d) {
    d = dBuckle;
    m = M_BUCKLE;
  }

  // ---- 4. Sculpted Head & Shadowed Profile (Gazing slightly upward at the Oracle Orb) ----
  // Tilt head up ~7 degrees (cos=0.992, sin=0.122)
  const h0a = a - 0.018;
  const h0y = y - 1.630;
  const ha = h0a * 0.992 + h0y * 0.122;
  const hy = -h0a * 0.122 + h0y * 0.992;

  let dHead = sdEllip(ha, hy, b, 0.098, 0.118, 0.088); // cranium
  // Strong sculpted noir jawline & chin
  dHead = smin(dHead, sdEllip(ha - 0.036, hy + 0.054, b, 0.070, 0.058, 0.058), 0.024);
  // Crisp straight nose bridge catching rim highlight
  dHead = smin(dHead, sdTapCap(ha, hy, b, 0.088, 0.020, 0, 0.118, -0.022, 0, 0.015, 0.017), 0.012);
  // Brow ridge overhanging subtle recessed eye shadow
  dHead = smin(dHead, sdEllip(ha - 0.062, hy - 0.030, b, 0.048, 0.018, 0.062), 0.012);
  // Neck descending cleanly into the upturned storm collar
  dHead = smin(dHead, sdCap(a, y, b, 0.0, 1.44, 0, 0.014, 1.57, 0, 0.054), 0.022);
  if (dHead < d) {
    d = dHead;
    m = M_SKIN;
  }

  // ---- 5. Classic 1940s Noir Pinched-Crown Fedora + Silk Grosgrain Ribbon ----
  // Slight confident rake dipping down over the brow (+a dipped ~7 degrees)
  const fa0 = a - 0.010;
  const fy0 = y - 1.725;
  const fa = fa0 * 0.992 - fy0 * 0.122;
  const fy = fa0 * 0.122 + fy0 * 0.992;

  // Classic proportional snap-brim (R=0.184m, dipped cleanly down in front, gentle upturned curl in back)
  const brimCurve = 0.85 * max(fa - 0.03, 0) * max(fa - 0.03, 0) - 0.55 * max(-fa - 0.02, 0) * max(-fa - 0.02, 0) + 0.16 * b * b;
  const dBrim = sdCyl(len2(fa * 0.95, b * 1.08), fy + brimCurve, 0.184, 0.0055) - 0.0045;

  // Classic tall, squared-off fedora crown (h=0.122m, gentle taper 0.106 -> 0.092, NEVER conical!)
  const crownT = cl01(fy / 0.122);
  const crownR = 0.106 - 0.014 * crownT;
  let dCrown = sdCyl(len2(fa * 0.94, b * 1.12), fy - 0.062, crownR, 0.060) - 0.013;
  // Subtle authentic center-crease trough running front-to-back across the top of the crown
  const dCenterDent = -sdEllip(fa + 0.005, fy - 0.144, b, 0.088, 0.020, 0.028);
  dCrown = smax(dCrown, dCenterDent, 0.014);
  // Silky elongated front-side pinch taper (no circular side divot!)
  const dPinch = -sdEllip(fa - 0.086, fy - 0.085, abs(b) - 0.102, 0.056, 0.054, 0.028);
  dCrown = smax(dCrown, dPinch, 0.022);

  const dHat = smin(dBrim, dCrown, 0.007);
  if (dHat < d) {
    d = dHat;
    m = M_HAT;
  }

  // Distinct satin grosgrain silk hatband wrapping the base of the tall fedora crown
  const dBand = sdCyl(len2(fa * 0.94, b * 1.12), fy - 0.022, 0.108, 0.017) - 0.0035;
  if (dBand < d + 0.001) {
    d = min(d, dBand);
    m = M_HAT_BAND;
  }

  MAT = m;
  return d;
}

/** Sculpted 3D SDF for the Fluted Gunmetal & Obsidian Architectural Plinth. */
function sdPlinth(x: number, y: number, z: number): number {
  const dx = x - PX;
  const dz = z - PZ;
  const r = len2(dx, dz);
  const theta = atan2(dz, dx);

  // 1. Lower chamfered circular basalt dais (y = 0.0..0.13, R = 1.12)
  let dp = sdCyl(r, y - 0.065, 1.11, 0.065) - 0.010;
  // Crisp radial architectural expansion joints every 45 deg on top of dais
  if (y < 0.15 && r > 0.80) {
    const seamAng = abs(sin(4.0 * theta));
    dp += 0.004 * (1.0 - sstep(0.0, 0.05, seamAng)) * sstep(0.11, 0.135, y);
  }

  // 2. Mid stepped gunmetal pedestal drum (y = 0.13..0.34, R = 0.84) with recessed bevel
  const dStep = sdCyl(r, y - 0.235, 0.835, 0.105) - 0.008;
  dp = min(dp, dStep);

  // 3. Sculpted double-torus astragal base molding (y = 0.34..0.47)
  const dBaseRing1 = sdCyl(r, y - 0.375, 0.445, 0.032) - 0.012;
  const dBaseRing2 = sdCyl(r, y - 0.435, 0.370, 0.028) - 0.012;
  dp = min(dp, min(dBaseRing1, dBaseRing2));

  // 4. 16-Flute Concave Gunmetal Column Shaft (y = 0.45..1.33)
  // Smooth fillet stops at top (y=1.25) and bottom (y=0.52) so flutes terminate cleanly like stonework!
  const fluteEnv = sstep(0.49, 0.56, y) * (1.0 - sstep(1.22, 1.29, y));
  // Concave flute profile: sharp narrow arrises separated by smooth concave scallops
  const fluteWave = 1.0 - abs(sin(8.0 * theta)); // 16 flutes around 2*PI
  const fluteDepth = 0.022 * fluteEnv * fluteWave * fluteWave;
  const dShaft = sdCyl(r + fluteDepth, y - 0.89, 0.322, 0.44) * 0.78;
  dp = min(dp, dShaft);

  // Machined equatorial collar astragal ring around mid-shaft (y = 0.89)
  const dEqRing = sdCyl(r, y - 0.89, 0.342, 0.018) - 0.008;
  dp = min(dp, dEqRing);

  // 5. Flaring Capital Necking & Cantilevered Beveled Crown Drum (y = 1.31..1.52)
  const dNeck = sdCyl(r, y - 1.355, 0.435, 0.032) - 0.010;
  let dCrown = sdCyl(r, y - 1.455, 0.575, 0.058) - 0.012;
  // Carve shallow concave optical caustic basin into top face (r < 0.47)
  const dishSphere = len3(dx, y - (1.52 + 2.45), dz) - 2.488;
  dCrown = smax(dCrown, -dishSphere, 0.012);
  dp = min(dp, min(dNeck, dCrown));

  // 6. Six machined dark retaining stanchion clips holding the cyan neon collar ring
  let dClips = 1e9;
  if (y > 0.28 && y < 0.42 && r > 0.72 && r < 0.90) {
    const sector = (theta + PI) / (TAU / 6.0);
    const localA = (fract(sector + 0.5) - 0.5) * (TAU / 6.0);
    const cr = r - 0.805;
    const ca = localA * 0.805;
    dClips = sdBox(cr, y - 0.352, ca, 0.034, 0.026, 0.024) - 0.004;
    dp = min(dp, dClips);
  }

  let m = M_PLINTH;
  // Matte basalt optical dish material inside the recessed top basin (catches Cauchy caustic cleanly!)
  if (y > 1.47 && r < 0.485 && dCrown <= dp + 0.002) {
    m = M_PLINTH_CAP;
  }

  // 7. Recessed Luminous Cyan Neon Collar Ring (#38F2FF)
  const dNeon = len2(r - 0.805, y - 0.352) - 0.019;
  if (dNeon < dp) {
    dp = dNeon;
    m = M_NEON_RING;
  }

  MAT = m;
  return dp;
}

/** Full-detail scene SDF map(x, y, z). Sets module-level MAT. */
function map(x: number, y: number, z: number): number {
  let d = 1e9;
  let mBest = 0;

  // 1. Fluted Plinth + Cyan Collar Ring (bounding cylinder quick-reject)
  const pr = len2(x - PX, z - PZ);
  const pb = max(pr - 1.18, y - 1.58);
  if (pb < d) {
    if (pb > 0.16) {
      d = pb;
    } else {
      const dp = sdPlinth(x, y, z);
      if (dp < d) {
        d = dp;
        mBest = MAT;
      }
    }
  }

  // 2. Floating Glass Oracle Orb (exact sphere SDF)
  if (!NO_ORB) {
    const doo = len3(x - OC[0], y - OC[1], z - OC[2]) - OR;
    if (doo < d) {
      d = doo;
      mBest = M_ORB;
    }
  }

  // 3. The Witness (tight bounding ellipsoid quick-reject)
  const fb = len3(x - FX, (y - 0.96) * 0.68, z - FZ) - 0.86;
  if (fb < d) {
    if (fb > 0.14) {
      d = fb;
    } else {
      const df = sdWitness(x, y, z);
      if (df < d) {
        d = df;
        mBest = MAT;
      }
    }
  }

  // 4. Brutalist Courtyard Basalt Monoliths (with chamfered pilasters & 3D recessed beacon slot)
  for (let i = 0; i < MONO.length; i++) {
    const mo = MONO[i];
    const dx = x - mo.cx;
    const dz = z - mo.cz;
    const br = len2(dx, dz) - mo.boundR;
    if (br > d + 0.05) continue;

    const lx = dx * mo.c - dz * mo.s;
    const lz = dx * mo.s + dz * mo.c;

    // Main chamfered monolith slab
    let dm = sdBox(lx, y - mo.hy, lz, mo.hx - 0.025, mo.hy, mo.hz - 0.025) - 0.025;
    // Stepped brutalist base plinth skirt on monoliths
    if (y < 0.70) {
      const dSkirt = sdBox(lx, y - 0.28, lz, mo.hx + 0.06, 0.28, mo.hz + 0.06) - 0.015;
      dm = min(dm, dSkirt);
    }
    // Flanking vertical corner buttress pilasters (give bold 3D architectural relief!)
    const pilX = abs(lx) - (mo.hx - 0.11);
    const dPil = sdBox(pilX, y - mo.hy, lz + 0.03, 0.10, mo.hy, mo.hz + 0.04) - 0.016;
    dm = min(dm, dPil);

    let mHere = M_MONO + i;

    if (mo.hasBeacon) {
      // Sleek 3D recessed vertical luminaire channel carved into the front face of MONO[2]
      const slotX = lx - BEACON_LX;
      const slotY = y - (mo.hy + 0.10);
      const dChannel = sdBox(slotX, slotY, lz + mo.hz - 0.02, 0.042, mo.hy - 0.38, 0.075);
      dm = max(dm, -dChannel);

      // Structural dark basalt louver crossbar bridges crossing the recessed channel every 1.25m
      const repY = abs(fract((y + 0.2) / 1.25) - 0.5) * 1.25;
      if (y > 0.35 && y < 2 * mo.hy - 0.45) {
        const dBar = sdBox(slotX, repY, lz + mo.hz - 0.015, 0.048, 0.020, 0.028) - 0.004;
        dm = min(dm, dBar);
      }

      // Razor-crisp recessed #38F2FF cyan neon light tube seated inside the 3D slot
      const dTube = sdBox(slotX, slotY, lz + mo.hz - 0.052, 0.016, mo.hy - 0.42, 0.016) - 0.005;
      if (dTube < dm) {
        dm = dTube;
        mHere = M_BEACON_BAR;
      }
    }

    if (dm < d) {
      d = dm;
      mBest = mHere;
    }
  }

  // 5. Distant Mist-Drowned Brutalist Arcology Wall (z > 10.5)
  if (z > 10.5) {
    const cell = floor((x + 64) / 3.6);
    const lx = x + 64 - (cell + 0.5) * 3.6;
    const h = 6.5 + 11.5 * hash3(cell, 7, 1);
    const w = 1.08 + 0.48 * hash3(cell, 3, 2);
    const dz = z - 14.8 - 2.8 * hash3(cell, 1, 9);
    const db = sdBox(lx, y - h, dz, w, h, 1.15) * 0.82;
    if (db < d) {
      d = db;
      mBest = M_BG;
    }
  }

  MAT = mBest;
  return d;
}

/** Fast shadow proxy SDF for crisp, ultra-fast volumetric fog god-ray shadows. */
function mapShadowProxy(x: number, y: number, z: number): number {
  let d = 1e9;
  // Simplified plinth silhouette
  const pr = len2(x - PX, z - PZ);
  const dp = min(sdCyl(pr, y - 0.76, 0.34, 0.76), sdCyl(pr, y - 1.45, 0.58, 0.07));
  d = min(d, dp);
  // Simplified Witness silhouette (head + hat brim + coat torso/skirt)
  const wx = x - FX;
  const wz = z - FZ;
  if (wx * wx + wz * wz < 1.2) {
    const dw = min(
      sdCyl(len2(wx, wz), y - 0.96, 0.24, 0.54),
      sdCyl(len2(wx, wz), y - 1.72, 0.23, 0.05),
    );
    d = min(d, dw);
  }
  // Monolith slabs (first 4 courtyard piers)
  for (let i = 0; i < 4; i++) {
    const mo = MONO[i];
    const dx = x - mo.cx;
    const dz = z - mo.cz;
    if (dx * dx + dz * dz > (mo.boundR + 1.2) * (mo.boundR + 1.2)) continue;
    const lx = dx * mo.c - dz * mo.s;
    const lz = dx * mo.s + dz * mo.c;
    d = min(d, sdBox(lx, y - mo.hy, lz, mo.hx, mo.hy, mo.hz));
  }
  return d;
}

function trace(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tmax: number,
  maxSteps = 165,
): number {
  const tf = dy < -1e-4 ? -oy / dy : 1e9;
  const lim = min(tmax, tf);
  let t = 0.012;
  for (let i = 0; i < maxSteps && t < lim; i++) {
    const d = map(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.0005 + 0.0010 * t) return t;
    t += d * 0.90;
  }
  if (tf < tmax && tf > 0) {
    MAT = M_FLOOR;
    return tf;
  }
  MAT = 0;
  return -1;
}

function normalAt(x: number, y: number, z: number): V3 {
  const e = 0.0014;
  const a = map(x + e, y - e, z - e);
  const b = map(x - e, y - e, z + e);
  const c = map(x - e, y + e, z - e);
  const d = map(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

function softShadow(
  px: number, py: number, pz: number,
  lx: number, ly: number, lz: number,
  maxt: number,
  k: number,
  steps: number,
  fastProxy = false,
): number {
  const was = NO_ORB;
  NO_ORB = true;
  let res = 1.0;
  let t = 0.032;
  for (let i = 0; i < steps && t < maxt; i++) {
    const d = fastProxy
      ? mapShadowProxy(px + lx * t, py + ly * t, pz + lz * t)
      : map(px + lx * t, py + ly * t, pz + lz * t);
    res = min(res, (k * d) / t);
    if (res < 0.008) {
      res = 0;
      break;
    }
    t += d < 0.022 ? 0.022 : d > 0.75 ? 0.75 : d;
  }
  NO_ORB = was;
  return cl01(res);
}

// ============================================================================
// 4. OPTICAL CAUCHY BALL-LENS CAUSTIC, GGX PBR & VOLUMETRIC SPOT CONE
// ============================================================================

/**
 * 3-wavelength Cauchy ball-lens caustic transmission through the floating glass oracle orb.
 * Focuses overhead spotlight rays into a bright, prismatic RGB-dispersed ring & hot core
 * directly inside the concave matte-basalt optical basin at y ≈ 1.49.
 */
function lensRgb(
  px: number, py: number, pz: number,
  lx: number, ly: number, lz: number,
  maxt: number,
): [number, number, number] {
  const cx = OC[0] - px;
  const cy = OC[1] - py;
  const cz = OC[2] - pz;
  const b = cx * lx + cy * ly + cz * lz;
  if (b <= 0 || b > maxt) return [1, 1, 1];
  const d2 = cx * cx + cy * cy + cz * cz - b * b;
  if (d2 >= OR2) return [1, 1, 1];
  const d = sqrt(d2);

  // Chromatic focal distances (Cauchy dispersion: blue/cyan focuses tighter, red longer)
  const fR = 0.78;
  const fG = 0.67;
  const fB = 0.57;
  const ringBoost = 1.0 + 0.16 * AUDIO_TRANSIENT;

  const evalCh = (foc: number, chScale: number, ringRad: number): number => {
    // Glass shadow outside focal core + crisp concentric prismatic caustic ring + hot focal core
    const rho = OR * abs(1.0 - b / foc) + 0.036;
    let val = 0.14;
    if (d < 0.42) {
      const u = d / rho;
      const core = min((OR / rho) * (OR / rho), 22.0) * exp(-u * u * 1.05);
      // Distinct concentric Cauchy prismatic ring spread visibly across the basalt dish!
      const ring = 9.5 * exp(-((d - ringRad) * (d - ringRad)) / 0.0032) * sstep(0.28, 0.58, b);
      val = max(val, (core + ring) * chScale * ringBoost);
    }
    return val;
  };

  return [
    evalCh(fR, 1.18, 0.235),
    evalCh(fG, 1.02, 0.185),
    evalCh(fB, 1.38, 0.145),
  ];
}

function spotAt(px: number, py: number, pz: number): [number, V3, number] {
  const lx = LS[0] - px;
  const ly = LS[1] - py;
  const lz = LS[2] - pz;
  const dist = len3(lx, ly, lz);
  const invD = 1 / dist;
  const l: V3 = [lx * invD, ly * invD, lz * invD];
  const cone = sstep(COS_OUT, COS_IN, -(l[0] * SD[0] + l[1] * SD[1] + l[2] * SD[2]));
  return [(cone * SPOT_I) / (dist * dist), l, dist];
}

/** Physical GGX microfacet specular + energy-conserving Lambert Base Tone BRDF. */
function brdf(n: V3, v: V3, l: V3, alb: number, rough: number, f0: number): number {
  const nl = n[0] * l[0] + n[1] * l[1] + n[2] * l[2];
  if (nl <= 0) return 0;
  const nv = max(n[0] * v[0] + n[1] * v[1] + n[2] * v[2], 0.001);
  const h = unit3(l[0] + v[0], l[1] + v[1], l[2] + v[2]);
  const nh = max(n[0] * h[0] + n[1] * h[1] + n[2] * h[2], 0);
  const lh = max(l[0] * h[0] + l[1] * h[1] + l[2] * h[2], 0.04);

  const a = rough * rough;
  const a2 = a * a;
  const q = nh * nh * (a2 - 1) + 1;
  const D = a2 / (PI * q * q + 1e-6);

  const k = (rough + 1) * (rough + 1) * 0.125;
  const G = (nl / (nl * (1 - k) + k)) * (nv / (nv * (1 - k) + k));

  const fm = powPos(1 - lh, 5);
  const F = f0 + (1 - f0) * fm;

  const spec = (D * G * F) / (4 * nl * nv + 1e-4);
  const baseTerm = (alb * (1 - F)) / PI;
  return nl * (baseTerm + spec);
}

function skyColor(dy: number): [number, number, number] {
  const g = cl01(dy * 1.45);
  return [0.0008 + 0.0010 * g, 0.0012 + 0.0018 * g, 0.0028 + 0.0044 * g];
}

const FOG: V3 = [0.0010, 0.0016, 0.0036];

/**
 * Raymarched volumetric overhead spot cone + tightly localized cyan beacon atmospheric glow.
 * Sculpted and restrained so deep obsidian basalt monoliths remain velvety dark behind the hero
 * (preserving high figure-ground separation and >= 22% noir negative space).
 */
function volume(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tmax: number,
  steps: number,
  jit: number,
): [number, number, number] {
  const tm = min(tmax, 15.5);
  const tStart = 0.35;
  if (tm <= tStart) return [0, 0, 0];
  const dt = (tm - tStart) / steps;
  let r = 0;
  let g = 0;
  let b = 0;

  const mistBoost = 1.0 + 0.18 * AUDIO_BODY;
  const cyanBoost = 1.0 + 0.22 * AUDIO_SUB;

  for (let i = 0; i < steps; i++) {
    const t = tStart + (i + jit) * dt;
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const tr = exp(-0.055 * t) * dt;

    // Gentle drifting courtyard mist (smooth noise, zero grain)
    const fog = (0.34 + 0.82 * vnoise(px * 0.65 + 2.4, py * 0.42 - 0.3, pz * 0.65 - py * 0.20)) * exp(-0.095 * max(0, py));

    // Tightly localized cyan neon atmospheric bloom ONLY right next to the beacon tube & collar ring
    const cdx = px - LC[0];
    const cdy = (py - LC[1]) * 0.42;
    const cdz = pz - LC[2];
    const cd2 = cdx * cdx + cdy * cdy + cdz * cdz;
    const cy1 = cd2 < 6.0 ? (0.011 * fog * tr * cyanBoost) / (cd2 * cd2 * 0.45 + cd2 + 0.22) : 0;

    const rdx = px - PX;
    const rdy = py - 0.36;
    const rdz = pz - PZ;
    const ringD = len2(len2(rdx, rdz) - 0.805, rdy);
    const cy2 = ringD < 1.6 ? (0.0085 * fog * tr * cyanBoost) / (ringD * ringD * 1.4 + 0.09) : 0;

    const cy = cy1 + cy2;
    r += CYAN[0] * cy;
    g += CYAN[1] * cy;
    b += CYAN[2] * cy;

    // Overhead volumetric spot cone with real raymarched umbra shadows + smooth converging caustic beam
    const [li, l, dist] = spotAt(px, py, pz);
    if (li < 0.0018) continue;

    const sh = softShadow(px, py, pz, l[0], l[1], l[2], dist, 20, 18, true);
    if (sh <= 0.002) continue;

    // Smooth analytic converging optical caustic cone beneath the glass orb (zero step-aliasing grid!)
    let caust = 1.0;
    if (py < OC[1] - 0.32 && py > 1.46) {
      const hr = len2(px - PX, pz - PZ);
      const tCone = cl01((OC[1] - 0.32 - py) / (OC[1] - 0.32 - 1.46));
      const beamR = mix(0.32, 0.14, tCone);
      caust = 1.0 + 1.35 * exp(-((hr / beamR) * (hr / beamR)) * 1.8);
    }

    // Henyey-Greenstein forward scattering phase
    const cth = -(dx * l[0] + dy * l[1] + dz * l[2]);
    const hg = 0.45;
    const denom = 1 + hg * hg - 2 * hg * cth;
    const phase = (1 - hg * hg) / (4 * PI * denom * sqrt(denom)) + 0.022;

    // Crisp, sculpted atmospheric spotlight cone
    const s = 0.24 * li * sh * caust * fog * phase * tr * mistBoost;
    r += SPOT_C[0] * s;
    g += SPOT_C[1] * s;
    b += SPOT_C[2] * s;
  }
  return [r, g, b];
}

// ============================================================================
// 5. 5-BAND SPECTRAL CAUCHY GLASS ORACLE ORB & WET BASALT FLOOR OPTICS
// ============================================================================

// 5 spectral wavelengths (µm) across visible spectrum with Cauchy dispersion n(λ) = 1.475 + 0.024 / λ²
const SPEC_IOR: readonly number[] = [
  1.475 + 0.024 / (0.65 * 0.65), // 650nm Red
  1.475 + 0.024 / (0.58 * 0.58), // 580nm Amber
  1.475 + 0.024 / (0.53 * 0.53), // 530nm Emerald
  1.475 + 0.024 / (0.48 * 0.48), // 480nm Cyan
  1.475 + 0.024 / (0.43 * 0.43), // 430nm Sapphire-Violet
];

// Normalized RGB tristimulus sensitivity weights for each spectral band (sum = [1, 1, 1])
const SPEC_RGB: readonly C3[] = [
  [0.62, 0.06, 0.00],
  [0.38, 0.36, 0.00],
  [0.00, 0.46, 0.14],
  [0.00, 0.12, 0.46],
  [0.00, 0.00, 0.40],
];

function refractVec(d: V3, n: V3, eta: number): V3 | null {
  const ci = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
  const k = 1 - eta * eta * (1 - ci * ci);
  if (k < 0) return null;
  const f = eta * ci - sqrt(k);
  return [eta * d[0] + f * n[0], eta * d[1] + f * n[1], eta * d[2] + f * n[2]];
}

function reflectVec(d: V3, n: V3): V3 {
  const k = 2 * (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
  return [d[0] - k * n[0], d[1] - k * n[1], d[2] - k * n[2]];
}

/**
 * Smooth, zero-aliasing optical environment evaluator for rays exiting the glass orb.
 * Traces true 3D courtyard geometry (plinth, cyan ring, beacon bar, witness, monoliths) with
 * analytical smooth glows on emissive elements so refractions inside the crystal orb are
 * silky-smooth and chromatic with ZERO 1px speckled aliasing!
 */
function traceOpticalEnv(o: V3, d: V3, jit: number): [number, number, number] {
  const t = trace(o[0], o[1], o[2], d[0], d[1], d[2], 32, 96);
  const mat = MAT;
  let r = 0;
  let g = 0;
  let b = 0;

  if (t < 0) {
    // Upper courtyard sky + smooth overhead spotlight halo
    const sk = skyColor(d[1]);
    r = sk[0] * 1.4;
    g = sk[1] * 1.5;
    b = sk[2] * 1.7;
    const upSpot = powPos(cl01(d[0] * -SD[0] + d[1] * -SD[1] + d[2] * -SD[2]), 18);
    r += SPOT_C[0] * upSpot * 2.4;
    g += SPOT_C[1] * upSpot * 2.4;
    b += SPOT_C[2] * upSpot * 2.4;
  } else {
    const px = o[0] + d[0] * t;
    const py = o[1] + d[1] * t;
    const pz = o[2] + d[2] * t;
    if (mat === M_NEON_RING) {
      r = CYAN[0] * 6.5;
      g = CYAN[1] * 6.5;
      b = CYAN[2] * 6.5;
    } else if (mat === M_BEACON_BAR) {
      r = CYAN[0] * 8.5;
      g = CYAN[1] * 8.5;
      b = CYAN[2] * 8.5;
    } else if (mat === M_PLINTH_CAP) {
      // Smoothly illuminated matte-basalt optical caustic dish reflected/refracted up into orb base!
      const dr = len2(px - PX, pz - PZ);
      const caustGlow = 4.2 * exp(-(dr * dr) / 0.045);
      r = 0.06 + SPOT_C[0] * caustGlow * 0.95;
      g = 0.08 + SPOT_C[1] * caustGlow * 1.05;
      b = 0.12 + SPOT_C[2] * caustGlow * 1.25;
    } else if (mat === M_FLOOR) {
      const dr = len2(px - PX, pz - PZ);
      const ringGlow = 1.6 * exp(-((dr - 0.805) * (dr - 0.805)) / 0.08);
      const spotPool = 0.55 * exp(-(dr * dr) / 2.2);
      r = 0.015 + CYAN[0] * ringGlow + SPOT_C[0] * spotPool;
      g = 0.022 + CYAN[1] * ringGlow + SPOT_C[1] * spotPool;
      b = 0.036 + CYAN[2] * ringGlow + SPOT_C[2] * spotPool;
    } else if (mat === M_COAT || mat === M_HAT || mat === M_SKIN) {
      // Witness silhouette seen refracted inside the crystal orb
      const n = normalAt(px, py, pz);
      const rim = powPos(1 - abs(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]), 2.2);
      r = 0.012 + SPOT_C[0] * rim * 0.45;
      g = 0.016 + SPOT_C[1] * rim * 0.50;
      b = 0.025 + SPOT_C[2] * rim * 0.62;
    } else {
      // Monoliths, plinth & distant backdrop (smooth architectural shading, zero binary window speckles!)
      const n = normalAt(px, py, pz);
      const [si, sl] = spotAt(px, py, pz);
      const nl = max(0, n[0] * sl[0] + n[1] * sl[1] + n[2] * sl[2]);
      const cdx = LC[0] - px;
      const cdy = LC[1] - py;
      const cdz = LC[2] - pz;
      const cd2 = cdx * cdx + cdy * cdy + cdz * cdz + 0.5;
      const cdl = sqrt(cd2);
      const cnl = max(0, (n[0] * cdx + n[1] * cdy + n[2] * cdz) / cdl);

      r = 0.012 + SPOT_C[0] * si * nl * 0.08 + (CYAN[0] * 3.8 * cnl) / cd2;
      g = 0.017 + SPOT_C[1] * si * nl * 0.08 + (CYAN[1] * 3.8 * cnl) / cd2;
      b = 0.028 + SPOT_C[2] * si * nl * 0.09 + (CYAN[2] * 3.8 * cnl) / cd2;

      // Soft architectural slit-window reflection bands on MONO[1] (smooth Gaussian, zero pixel noise)
      if (mat === M_MONO + 1) {
        const mo = MONO[1];
        const lx = (px - mo.cx) * mo.c - (pz - mo.cz) * mo.s;
        const slit = exp(-((abs(lx) - 0.22) * (abs(lx) - 0.22)) / 0.018) * sstep(1.8, 3.0, py) * (1 - sstep(6.2, 7.6, py));
        r += 0.14 * slit;
        g += 0.22 * slit;
        b += 0.36 * slit;
      }
    }
    const T = exp(-0.055 * t);
    r = r * T + FOG[0] * (1 - T);
    g = g * T + FOG[1] * (1 - T);
    b = b * T + FOG[2] * (1 - T);
  }

  // Smooth analytical beam-cone scatter seen through the crystal lens (subtle so interior stays deep glass!)
  const beamAlign = exp(-((d[0] * 0.9) * (d[0] * 0.9) + (d[2] - 0.5) * (d[2] - 0.5)) * 1.6) * cl01(0.45 + d[1] * 0.65);
  r += SPOT_C[0] * 0.075 * beamAlign;
  g += SPOT_C[1] * 0.085 * beamAlign;
  b += SPOT_C[2] * 0.110 * beamAlign;

  // Suppress unused warning on deterministic jitter parameter reserved for future multi-bounce
  void jit;
  return [r, g, b];
}

/**
 * High-craft Cauchy-Dispersed Optical Glass Oracle Orb shader.
 * Combines Schlick Fresnel reflection, 5-band spectral Cauchy refraction, Beer-Lambert crystal
 * depth absorption, total-internal-reflection prismatic edge halo, and dual overhead glints.
 */
function shadeGlassOrb(p: V3, d: V3, depth: number, jit: number): [number, number, number] {
  const n = unit3(p[0] - OC[0], p[1] - OC[1], p[2] - OC[2]);
  const ndv = max(-(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]), 0);
  const F = 0.05 + 0.95 * powPos(1 - ndv, 4.2);
  const rVec = reflectVec(d, n);

  const was = NO_ORB;
  NO_ORB = true;

  // Crisp exterior Fresnel reflection
  const rc: [number, number, number] =
    depth < 2
      ? traceOpticalEnv([p[0] + n[0] * 0.008, p[1] + n[1] * 0.008, p[2] + n[2] * 0.008], rVec, jit)
      : skyColor(rVec[1]);

  let trR = 0;
  let trG = 0;
  let trB = 0;

  if (depth === 0) {
    // 5-wavelength Cauchy spectral refraction through the solid crystal sphere
    for (let s = 0; s < 5; s++) {
      const eta = SPEC_IOR[s];
      const t1 = refractVec(d, n, 1 / eta) ?? rVec;
      const cx = p[0] - OC[0];
      const cy = p[1] - OC[1];
      const cz = p[2] - OC[2];
      // Exact chord length to back wall of sphere
      const te = max(0.01, -2 * (t1[0] * cx + t1[1] * cy + t1[2] * cz));
      const qx = p[0] + t1[0] * te;
      const qy = p[1] + t1[1] * te;
      const qz = p[2] + t1[2] * te;
      const n2 = unit3(qx - OC[0], qy - OC[1], qz - OC[2]);
      const ni: V3 = [-n2[0], -n2[1], -n2[2]];
      const t2 = refractVec(t1, ni, eta);
      const exitDir = t2 ?? reflectVec(t1, ni);

      const tc = traceOpticalEnv([qx + exitDir[0] * 0.008, qy + exitDir[1] * 0.008, qz + exitDir[2] * 0.008], exitDir, jit);

      // Beer-Lambert optical crystal absorption (pure high-clarity cool-ice optical flint glass)
      const absorbR = exp(-te * 0.36);
      const absorbG = exp(-te * 0.22);
      const absorbB = exp(-te * 0.15);

      const w = SPEC_RGB[s];
      const tirBoost = t2 === null ? 1.45 : 1.0;
      trR += tc[0] * absorbR * w[0] * tirBoost;
      trG += tc[1] * absorbG * w[1] * tirBoost;
      trB += tc[2] * absorbB * w[2] * tirBoost;
    }
  } else {
    const eta = SPEC_IOR[2];
    const t1 = refractVec(d, n, 1 / eta) ?? rVec;
    const te = max(0.01, -2 * (t1[0] * (p[0] - OC[0]) + t1[1] * (p[1] - OC[1]) + t1[2] * (p[2] - OC[2])));
    const q: V3 = [p[0] + t1[0] * te, p[1] + t1[1] * te, p[2] + t1[2] * te];
    const n2 = unit3(q[0] - OC[0], q[1] - OC[1], q[2] - OC[2]);
    const ni: V3 = [-n2[0], -n2[1], -n2[2]];
    const exitDir = refractVec(t1, ni, eta) ?? reflectVec(t1, ni);
    const tc = traceOpticalEnv([q[0] + exitDir[0] * 0.008, q[1] + exitDir[1] * 0.008, q[2] + exitDir[2] * 0.008], exitDir, jit);
    trR = tc[0] * 0.85;
    trG = tc[1] * 0.93;
    trB = tc[2] * 0.98;
  }

  NO_ORB = was;

  let outR = trR * (1 - F) + rc[0] * (F * 1.18);
  let outG = trG * (1 - F) + rc[1] * (F * 1.18);
  let outB = trB * (1 - F) + rc[2] * (F * 1.18);

  // Crystalline exit-lens focal jewel at the bottom pole + razor-crisp grazing rim halo
  const lowerCaustic = powPos(cl01(-n[1] * 0.94 + 0.08), 5.2) * (0.65 + 0.35 * (1 - ndv));
  const rimEdge = powPos(1 - ndv, 3.0);
  const topRim = rimEdge * sstep(-0.10, 0.72, n[1]);
  const sideCyanRim = rimEdge * sstep(0.05, 0.88, n[0]);

  outR += lowerCaustic * 0.65 + topRim * 0.68 + sideCyanRim * CYAN[0] * 0.55;
  outG += lowerCaustic * 0.88 + topRim * 0.78 + sideCyanRim * CYAN[1] * 0.55;
  outB += lowerCaustic * 1.18 + topRim * 0.96 + sideCyanRim * CYAN[2] * 0.55;

  // Unmistakable smooth Cauchy prismatic dispersion rainbow crescent along the inner refractive limb!
  const limbMask = cl01(n[1] * 0.45 + 0.65);
  const dispR = exp(-((ndv - 0.36) * (ndv - 0.36)) / 0.0042) * limbMask;
  const dispG = exp(-((ndv - 0.29) * (ndv - 0.29)) / 0.0042) * limbMask;
  const dispB = exp(-((ndv - 0.21) * (ndv - 0.21)) / 0.0042) * limbMask;
  outR += dispR * 0.44 + dispG * 0.06;
  outG += dispG * 0.34 + dispR * 0.14 + dispB * 0.12;
  outB += dispB * 0.64 + dispG * 0.24;

  // Crisp primary overhead spotlight GGX glint + secondary cyan beacon specular catch
  const v: V3 = [-d[0], -d[1], -d[2]];
  const [si, sl] = spotAt(p[0], p[1], p[2]);
  const glint = si * brdf(n, v, sl, 0, 0.044, 0.06);
  outR += SPOT_C[0] * glint * 1.35;
  outG += SPOT_C[1] * glint * 1.35;
  outB += SPOT_C[2] * glint * 1.35;

  const cdx = LC[0] - p[0];
  const cdy = LC[1] - p[1];
  const cdz = LC[2] - p[2];
  const cdd = cdx * cdx + cdy * cdy + cdz * cdz + 0.25;
  const cdl = sqrt(cdd);
  const cGlint = (9.5 / cdd) * brdf(n, v, [cdx / cdl, cdy / cdl, cdz / cdl], 0, 0.075, 0.06);
  outR += CYAN[0] * cGlint;
  outG += CYAN[1] * cGlint;
  outB += CYAN[2] * cGlint;

  return [outR, outG, outB];
}

// Floor surface evaluation helper (shared by Print, Base Tone, Normals, and Geometry peels)
interface FloorSample {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly alb: number;
  readonly rough: number;
  readonly pud: number;
  readonly grout: number;
}

function sampleFloor(x: number, z: number): FloorSample {
  // Staggered running-bond architectural basalt flagstones (1.04m x 0.72m)
  const row = floor(z / 0.72);
  const stagger = (row & 1) * 0.52;
  const gx = (x + stagger) / 1.04;
  const gz = z / 0.72;
  const tx = floor(gx);
  const tz = row;
  const fx = fract(gx) - 0.5;
  const fz = fract(gz) - 0.5;
  const edgeX = abs(fx);
  const edgeZ = abs(fz);
  const edge = max(edgeX, edgeZ);
  const grout = sstep(0.468, 0.490, edge);

  // Organic mirror puddles pooling around the plinth, beneath the Witness, and under the right cyan beacon
  const basePud = fbm2(x * 0.36 + 7.2, z * 0.46 - 1.4, 3.1);
  // Natural slight courtyard drainage depression pooling mirrors in the foreground & around plinth
  const drainBias =
    0.10 * exp(-((x - 1.35) * (x - 1.35) + (z + 0.65) * (z + 0.65)) / 3.8) +
    0.08 * exp(-((x + 0.25) * (x + 0.25) + (z + 1.45) * (z + 1.45)) / 4.2);
  const pud = sstep(0.47, 0.57, basePud + drainBias);

  // Concentric Voronoi raindrop impact ripples inside puddles (fine, delicate liquid rings)
  let rnx = 0;
  let rnz = 0;
  if (pud > 0.08) {
    const cs = 0.46;
    const cx = floor(x / cs);
    const cz = floor(z / cs);
    const ripAmp = 0.135 * (1 + 0.25 * AUDIO_TRANSIENT);
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const icx = cx + ox;
        const icz = cz + oz;
        const ccx = (icx + 0.18 + 0.64 * hash3(icx, icz, 5)) * cs;
        const ccz = (icz + 0.18 + 0.64 * hash3(icx, icz, 6)) * cs;
        const ph = hash3(icx, icz, 7);
        const rx = x - ccx;
        const rz = z - ccz;
        const dd = len2(rx, rz) + 1e-5;
        const rr = ph * 0.27;
        const dr = dd - rr;
        const w = sin(dr * 78.0) * exp(-((dr / 0.028) * (dr / 0.028))) * (1 - ph) * ripAmp;
        rnx += (w * rx) / dd;
        rnz += (w * rz) / dd;
      }
    }
  }

  // Flagstone chamfer bevel & micro stone tilt (dampened under mirror water)
  const bevelX = sstep(0.445, 0.482, edgeX) * (fx > 0 ? 1 : -1) * 0.16;
  const bevelZ = sstep(0.445, 0.482, edgeZ) * (fz > 0 ? 1 : -1) * 0.16;
  const tileTiltX = (hash3(tx, tz, 11) - 0.5) * 0.035;
  const tileTiltZ = (hash3(tx, tz, 13) - 0.5) * 0.035;
  const microStone = (vnoise(x * 4.5, z * 4.5, 2) - 0.5) * 0.045;

  const dryW = 1 - pud;
  const n = unit3(
    rnx * pud + (bevelX + tileTiltX + microStone) * dryW,
    1.0,
    rnz * pud + (bevelZ + tileTiltZ + microStone * 0.8) * dryW,
  );

  const tileTone = 0.032 + 0.026 * hash3(tx, tz, 2);
  const alb = tileTone * (1 - 0.64 * pud) * (1 - 0.52 * grout);
  // Mirror puddles have ultra-low roughness (0.045), damp basalt flagstones 0.24..0.44
  const rough = 0.042 + dryW * (0.28 + 0.14 * vnoise(x * 1.9, z * 1.9, 17)) + grout * 0.22;

  return { nx: n[0], ny: n[1], nz: n[2], alb, rough, pud, grout };
}

// Floor reflection handover buffers for Pass 1 -> Pass 2 vertical smear
let OUT_REFL_R = 0;
let OUT_REFL_G = 0;
let OUT_REFL_B = 0;
let OUT_ROUGH = -1;

function shade(
  p: V3,
  d: V3,
  mat: number,
  depth: number,
  jit: number,
): [number, number, number] {
  const [x, y, z] = p;
  const v: V3 = [-d[0], -d[1], -d[2]];
  if (mat === M_ORB) return shadeGlassOrb(p, d, depth, jit);

  let n: V3;
  let alb = 0.035;
  let rough = 0.45;
  let f0 = 0.04;
  let metal = 0;
  let emR = 0;
  let emG = 0;
  let emB = 0;
  let tintR = 1;
  let tintG = 1;
  let tintB = 1;

  if (mat === M_FLOOR) {
    const fl = sampleFloor(x, z);
    n = [fl.nx, fl.ny, fl.nz];
    alb = fl.alb;
    rough = fl.rough;
    f0 = mix(0.045, 0.025, fl.pud);

    if (depth === 0) {
      const rDir = reflectVec(d, n);
      const ndv = max(v[0] * n[0] + v[1] * n[1] + v[2] * n[2], 0);
      const F = f0 + (1 - f0) * powPos(1 - ndv, 4.6);
      // Mirror puddles reflect crisply; damp flagstones catch strong grazing reflections
      const w = fl.pud * (0.64 + 0.36 * F) + (1 - fl.pud) * (0.14 + 0.62 * F);
      const rc = radiance([x, 0.004, z], rDir, 1, 14, jit);
      OUT_REFL_R = rc[0] * w;
      OUT_REFL_G = rc[1] * w;
      OUT_REFL_B = rc[2] * w;
      OUT_ROUGH = rough * (1 - 0.55 * fl.grout);
    }
  } else {
    n = normalAt(x, y, z);

    if (mat === M_PLINTH) {
      // Brushed dark gunmetal architecture with crisp specular flute highlights
      const grain = vnoise(x * 16, y * 4, z * 16);
      alb = 0.042 + 0.015 * grain;
      rough = 0.19 + 0.08 * grain;
      f0 = 0.62;
      metal = 1;
      tintR = 0.84;
      tintG = 0.90;
      tintB = 1.00;
    } else if (mat === M_PLINTH_CAP) {
      // Concave matte dark basalt optical dish: calibrated albedo to showcase the Cauchy ball-lens caustic!
      const stone = vnoise(x * 12, y * 12, z * 12);
      alb = 0.25 + 0.04 * stone;
      rough = 0.34 + 0.06 * stone;
      f0 = 0.12;
      tintR = 0.82;
      tintG = 0.88;
      tintB = 0.98;
    } else if (mat === M_NEON_RING) {
      const boost = 6.2 * (1 + 0.18 * AUDIO_SUB);
      emR = CYAN[0] * boost;
      emG = CYAN[1] * boost;
      emB = CYAN[2] * boost;
      alb = 0.22;
    } else if (mat === M_BEACON_BAR) {
      const pulse = 7.4 * (0.90 + 0.10 * sin(y * 7.5)) * (1 + 0.22 * AUDIO_SUB);
      emR = CYAN[0] * pulse;
      emG = CYAN[1] * pulse;
      emB = CYAN[2] * pulse;
      alb = 0.25;
    } else if (mat === M_COAT) {
      // Rain-dampened dark charcoal wool gabardine trench coat (glossy wet sheen on shoulders/rim)
      const wetTop = sstep(0.95, 1.44, y);
      const weave = vnoise(x * 28, y * 28, z * 28);
      alb = 0.028 + 0.010 * weave;
      rough = mix(0.46, 0.26, wetTop) + 0.05 * weave;
      f0 = mix(0.045, 0.075, wetTop);
      tintR = 0.82;
      tintG = 0.88;
      tintB = 0.98;
    } else if (mat === M_TROUSER) {
      alb = 0.022;
      rough = 0.54;
      f0 = 0.04;
    } else if (mat === M_BOOT) {
      alb = 0.024;
      rough = 0.18;
      f0 = 0.07;
    } else if (mat === M_HAT) {
      // Damp wool felt fedora (catches crisp spotlight rim on crown pinch and snap-brim!)
      alb = 0.026;
      rough = 0.34;
      f0 = 0.06;
    } else if (mat === M_HAT_BAND) {
      alb = 0.014;
      rough = 0.22;
      f0 = 0.09;
    } else if (mat === M_BUCKLE) {
      alb = 0.08;
      rough = 0.16;
      f0 = 0.72;
      metal = 1;
    } else if (mat === M_SKIN) {
      // Shadowed chiaroscuro noir skin under the fedora brim
      alb = 0.11;
      rough = 0.48;
      f0 = 0.045;
      tintR = 1.00;
      tintG = 0.92;
      tintB = 0.88;
    } else if (mat === M_BG) {
      // Distant mist-drowned arcology towers: solemn dark basalt with rare, soft vertical slit glows
      alb = 0.016;
      rough = 0.62;
      if (n[2] < -0.55 && y > 1.4) {
        const wx = floor(x / 0.58);
        const wy = floor(y / 1.15);
        const wh = hash3(wx, wy, 37);
        const cx = abs(fract(x / 0.58) - 0.5);
        const cy = abs(fract(y / 1.15) - 0.5);
        // Only rare, hushed vertical architectural window slits (zero noisy white confetti!)
        if (wh > 0.935 && cx < 0.12 && cy < 0.34) {
          const isCyan = wh > 0.982;
          const e = (0.55 + 0.55 * hash3(wx, wy, 4)) * sstep(1.4, 3.2, y);
          emR = e * (isCyan ? 0.22 : 0.36);
          emG = e * (isCyan ? 0.88 : 0.46);
          emB = e * (isCyan ? 0.96 : 0.66);
        }
      }
    } else if (mat >= M_MONO) {
      const i = mat - M_MONO;
      const mo = MONO[i];
      const dx = x - mo.cx;
      const dz = z - mo.cz;
      const lx = dx * mo.c - dz * mo.s;
      const lz = dx * mo.s + dz * mo.c;

      // Rain-slicked basalt vertical water runnels modulating roughness (0.09 mirror -> 0.40 damp stone)
      const run = vnoise(lx * 18 + lz * 18, y * 0.28, i * 3 + 1);
      const micro = vnoise(lx * 7, y * 7, lz * 7);
      alb = 0.024 + 0.012 * micro;
      rough = 0.09 + 0.31 * run;
      f0 = 0.055;

      // Carved horizontal basalt architectural reveal joints every 0.85m
      const band = abs(fract(y / 0.85) - 0.5);
      if (band > 0.468) {
        alb = 0.010;
        rough = 0.65;
      }

      // Dignified recessed vertical architectural slit-window gallery on MONO[1] (hushed distant midnight-slate glow)
      const front = lz < -mo.hz + 0.04;
      if (mo.hasSlits && front && abs(lx) < mo.hx - 0.24 && y > 2.4 && y < 2 * mo.hy - 1.6) {
        const colIdx = floor((lx + 0.60) / 0.30);
        const rowIdx = floor(y / 0.85);
        const cellX = abs(fract((lx + 0.60) / 0.30) - 0.5);
        const cellY = abs(fract(y / 0.85) - 0.5);
        const litHash = hash3(colIdx, rowIdx, 77 + i);
        if (litHash > 0.72 && cellX < 0.095 && cellY < 0.30) {
          const e = 0.22 + 0.22 * hash3(colIdx, rowIdx, 19);
          emR = e * 0.34;
          emG = e * 0.48;
          emB = e * 0.76;
          alb = 0.01;
        }
      }
    }
  }

  // ---- Direct & Indirect Illumination ----
  let colR = emR;
  let colG = emG;
  let colB = emB;

  // 4-tap SDF Ambient Occlusion
  let ao = 1.0;
  if (mat !== M_FLOOR) {
    let occ = 0;
    for (let k = 1; k <= 4; k++) {
      const h = 0.055 * k;
      occ += (h - min(map(x + n[0] * h, y + n[1] * h, z + n[2] * h), y + n[1] * h)) / k;
    }
    ao = cl01(1 - 2.15 * occ);
  } else {
    // Contact AO on courtyard floor around plinth dais & Witness boots
    const dPlinth = max(0, len2(x - PX, z - PZ) - 1.12);
    const dWit = max(0, len2(x - FX, z - FZ) - 0.24);
    ao = (0.55 + 0.45 * sstep(0, 0.36, dPlinth)) * (0.48 + 0.52 * sstep(0, 0.28, dWit));
  }

  const ppx = x + n[0] * 0.005;
  const ppy = y + n[1] * 0.005;
  const ppz = z + n[2] * 0.005;

  // 1. Primary Overhead Volumetric Spotlight + 3-wavelength Cauchy Ball-Lens Caustic
  const [si, sl, sdist] = spotAt(ppx, ppy, ppz);
  if (si > 1e-4) {
    const sh = softShadow(ppx, ppy, ppz, sl[0], sl[1], sl[2], sdist, 14, depth === 0 ? 52 : 24);
    if (sh > 0.002) {
      const lr = lensRgb(ppx, ppy, ppz, sl[0], sl[1], sl[2], sdist);
      const bVal = si * sh * brdf(n, v, sl, alb, rough, f0);
      colR += SPOT_C[0] * bVal * lr[0] * tintR;
      colG += SPOT_C[1] * bVal * lr[1] * tintG;
      colB += SPOT_C[2] * bVal * lr[2] * tintB;
    }
  }

  // 2. Vertical Cyan Beacon Light (tightly localized to MONO[2] bevels, right puddle & hero edge; keeps left flank obsidian!)
  {
    const lx = LC[0] - x;
    const ly = cl(y, 0.4, 6.0) - y;
    const lz = LC[2] - z;
    const dd = lx * lx + ly * ly + lz * lz;
    if (dd < 26.0) {
      const dl = sqrt(dd) + 1e-5;
      // Directional front-facing emission mask from MONO[2]'s recessed channel + crisp falloff
      const atten = (4.8 * (1 + 0.20 * AUDIO_SUB)) / (dd * 1.35 + dd * dd * 0.08 + 0.28);
      const bVal = atten * brdf(n, v, [lx / dl, ly / dl, lz / dl], alb, rough, f0) * (0.35 + 0.65 * ao);
      colR += CYAN[0] * bVal;
      colG += CYAN[1] * bVal;
      colB += CYAN[2] * bVal;
    }
  }

  // 3. Plinth Cyan Collar Ring Local Bounce (sculpts the 16 flutes cleanly without blowing out to white!)
  {
    const rx = x - PX;
    const rz = z - PZ;
    const rl = len2(rx, rz) + 1e-5;
    const nxRing = PX + (rx / rl) * 0.805;
    const nzRing = PZ + (rz / rl) * 0.805;
    const lx = nxRing - x;
    const ly = L_RING[1] - y;
    const lz = nzRing - z;
    const dd = lx * lx + ly * ly + lz * lz;
    if (dd < 12.0) {
      const dl = sqrt(dd) + 1e-5;
      const bVal = (0.92 * (1 + 0.18 * AUDIO_SUB)) / (dd * 1.4 + 0.18) * brdf(n, v, [lx / dl, ly / dl, lz / dl], alb, rough, f0) * (0.42 + 0.58 * ao);
      colR += CYAN[0] * bVal;
      colG += CYAN[1] * bVal;
      colB += CYAN[2] * bVal;
    }
  }

  // 4. Cold Slate Vault Fill Light (sculpts wet basalt monolith pilasters subtly out of obsidian shadow)
  {
    const lx = LF[0] - x;
    const ly = LF[1] - y;
    const lz = LF[2] - z;
    const dd = lx * lx + ly * ly + lz * lz;
    const dl = sqrt(dd) + 1e-5;
    const bVal = (5.4 / (dd + 0.55)) * brdf(n, v, [lx / dl, ly / dl, lz / dl], alb, rough, f0) * (0.34 + 0.66 * ao);
    colR += FILL_C[0] * bVal;
    colG += FILL_C[1] * bVal;
    colB += FILL_C[2] * bVal;
  }

  // 5. Crisp Moonlit Noir Rim Light on The Witness (carves the fedora crown/brim, upturned collar & trench coat hem!)
  if (mat === M_COAT || mat === M_HAT || mat === M_SKIN || mat === M_HAT_BAND || mat === M_TROUSER) {
    const ndv = cl01(n[0] * v[0] + n[1] * v[1] + n[2] * v[2]);
    const fres = powPos(1 - ndv, 2.9);
    const towardSpot = cl01(n[0] * 0.68 + n[1] * 0.66 + n[2] * 0.32);
    const rim = fres * towardSpot * (0.35 + 0.65 * ao) * (mat === M_HAT ? 1.35 : mat === M_SKIN ? 1.15 : 0.85);
    colR += SPOT_C[0] * rim * 0.64;
    colG += SPOT_C[1] * rim * 0.72;
    colB += SPOT_C[2] * rim * 0.86;
  }

  // 6. Velvety Obsidian Ambient (disciplined low floor lets wet basalt architecture breathe subtly)
  const amb = 0.0036 * ao * (0.45 + 0.55 * n[1]);
  colR += amb * 0.55;
  colG += amb * 0.72;
  colB += amb * 1.12;

  // 7. Metallic Environment Reflection (fluted gunmetal plinth & belt buckle)
  if (metal && depth === 0) {
    const rDir = reflectVec(d, n);
    const ndv = max(v[0] * n[0] + v[1] * n[1] + v[2] * n[2], 0);
    const F = f0 + (1 - f0) * powPos(1 - ndv, 4.5);
    const rc = radiance([x + n[0] * 0.012, y + n[1] * 0.012, z + n[2] * 0.012], rDir, 1, 0, jit);
    colR += rc[0] * F * ao * 0.85;
    colG += rc[1] * F * ao * 0.85;
    colB += rc[2] * F * ao * 0.85;
  }

  return [colR, colG, colB];
}

function radiance(
  o: V3,
  d: V3,
  depth: number,
  volSteps: number,
  jit: number,
): [number, number, number] {
  const t = trace(o[0], o[1], o[2], d[0], d[1], d[2], 38, depth === 0 ? 165 : 95);
  const mat = MAT;
  let col: [number, number, number];
  let tt = t;
  if (t < 0) {
    col = skyColor(d[1]);
    tt = 38;
  } else {
    col = shade([o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], d, mat, depth, jit);
  }
  const T = exp(-0.048 * tt);
  col[0] = col[0] * T + FOG[0] * (1 - T);
  col[1] = col[1] * T + FOG[1] * (1 - T);
  col[2] = col[2] * T + FOG[2] * (1 - T);
  if (volSteps > 0) {
    const vv = volume(o[0], o[1], o[2], d[0], d[1], d[2], tt, volSteps, jit);
    col[0] += vv[0];
    col[1] += vv[1];
    col[2] += vv[2];
  }
  return col;
}

// ============================================================================
// 6. GLASS-BOX 4-PASS PEEL RENDERER (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function baseToneSwatch(mat: number, x: number, y: number, z: number): C3 {
  if (mat === 0) return [0.04, 0.05, 0.08];
  if (mat === M_FLOOR) {
    const fl = sampleFloor(x, z);
    const base = mix(0.22, 0.10, fl.pud) * (1 - 0.35 * fl.grout);
    return [base * 0.85, base * 0.94, base * 1.15];
  }
  if (mat === M_PLINTH) return [0.34, 0.39, 0.47];
  if (mat === M_PLINTH_CAP) return [0.48, 0.53, 0.62];
  if (mat === M_NEON_RING || mat === M_BEACON_BAR) return [0.22, 0.95, 1.0];
  if (mat === M_ORB) return [0.68, 0.88, 0.98];
  if (mat === M_COAT) return [0.22, 0.25, 0.31];
  if (mat === M_TROUSER) return [0.15, 0.17, 0.22];
  if (mat === M_BOOT) return [0.12, 0.13, 0.16];
  if (mat === M_HAT) return [0.19, 0.21, 0.27];
  if (mat === M_HAT_BAND) return [0.10, 0.12, 0.17];
  if (mat === M_BUCKLE) return [0.76, 0.78, 0.82];
  if (mat === M_SKIN) return [0.74, 0.63, 0.56];
  if (mat === M_BG) return [0.11, 0.13, 0.19];
  // Basalt monoliths
  const band = abs(fract(y / 0.85) - 0.5) > 0.468 ? 0.65 : 1.0;
  return [0.16 * band, 0.19 * band, 0.26 * band];
}

function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const ro: V3 = [0.30, 2.02, -4.85];
  const fwd = unit3(-0.26 - ro[0], 1.36 - ro[1], 0.18 - ro[2]);
  const rt = unit3(fwd[2], 0, -fwd[0]);
  const up: V3 = [
    fwd[1] * rt[2] - fwd[2] * rt[1],
    fwd[2] * rt[0] - fwd[0] * rt[2],
    fwd[0] * rt[1] - fwd[1] * rt[0],
  ];
  const tanH = 0.46;
  const tanX = tanH * (REF_W / REF_H);

  const out = new Uint8Array(W * H * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const sy = (1 - (ry / REF_H) * 2) * tanH;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const sx = ((rx / REF_W) * 2 - 1) * tanX;
      const d = unit3(
        fwd[0] + rt[0] * sx + up[0] * sy,
        fwd[1] + rt[1] * sx + up[1] * sy,
        fwd[2] + rt[2] * sx + up[2] * sy,
      );

      const t = trace(ro[0], ro[1], ro[2], d[0], d[1], d[2], 38, 130);
      const mat = MAT;
      const o4 = (py * W + px) * 4;

      if (t < 0) {
        if (isNorm) {
          out[o4] = 16;
          out[o4 + 1] = 20;
          out[o4 + 2] = 34;
        } else if (isBase) {
          out[o4] = 10;
          out[o4 + 1] = 13;
          out[o4 + 2] = 20;
        } else {
          out[o4] = 22;
          out[o4 + 1] = 24;
          out[o4 + 2] = 30;
        }
        out[o4 + 3] = 255;
        continue;
      }

      const hx = ro[0] + d[0] * t;
      const hy = ro[1] + d[1] * t;
      const hz = ro[2] + d[2] * t;

      let n: V3;
      if (mat === M_FLOOR) {
        const fl = sampleFloor(hx, hz);
        n = [fl.nx, fl.ny, fl.nz];
      } else if (mat === M_ORB) {
        n = unit3(hx - OC[0], hy - OC[1], hz - OC[2]);
      } else {
        n = normalAt(hx, hy, hz);
      }

      let r = 0;
      let g = 0;
      let b = 0;

      if (isBase) {
        // Pure Base Tone material albedo pass with subtle silhouette grounding
        const sw = baseToneSwatch(mat, hx, hy, hz);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const edgeTint = mat === M_ORB ? 0.65 + 0.35 * powPos(1 - ndv, 1.8) : 0.86 + 0.14 * ndv;
        r = sw[0] * edgeTint;
        g = sw[1] * edgeTint;
        b = sw[2] * edgeTint;
      } else if (isNorm) {
        // Camera-space / world-space 3D Normals modulated by raymarched cast shadow + AO
        const [si, sl, sdist] = spotAt(hx + n[0] * 0.005, hy + n[1] * 0.005, hz + n[2] * 0.005);
        const sh = si > 1e-4 ? softShadow(hx + n[0] * 0.005, hy + n[1] * 0.005, hz + n[2] * 0.005, sl[0], sl[1], sl[2], sdist, 12, 32) : 0.45;
        let occ = 0;
        if (mat !== M_FLOOR) {
          for (let k = 1; k <= 3; k++) {
            const h = 0.06 * k;
            occ += (h - min(map(hx + n[0] * h, hy + n[1] * h, hz + n[2] * h), hy + n[1] * h)) / k;
          }
        }
        const ao = cl01(1 - 2.0 * occ);
        const nCamX = n[0] * rt[0] + n[1] * rt[1] + n[2] * rt[2];
        const nCamY = n[0] * up[0] + n[1] * up[1] + n[2] * up[2];
        const nCamZ = -(n[0] * fwd[0] + n[1] * fwd[1] + n[2] * fwd[2]);
        const mod = 0.56 + 0.44 * ao * (0.48 + 0.52 * sh);
        r = cl01((nCamX * 0.5 + 0.5) * mod);
        g = cl01((nCamY * 0.5 + 0.5) * mod);
        b = cl01((nCamZ * 0.5 + 0.5) * mod);
      } else {
        // 'geometry': Sculpted 3D monochrome studio clay + keypose contour emphasis
        const keyDir = unit3(0.32, 0.86, -0.39);
        const ndl = cl01(n[0] * keyDir[0] + n[1] * keyDir[1] + n[2] * keyDir[2]);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const sh = softShadow(hx + n[0] * 0.006, hy + n[1] * 0.006, hz + n[2] * 0.006, keyDir[0], keyDir[1], keyDir[2], 14, 12, 30);
        let occ = 0;
        if (mat !== M_FLOOR) {
          for (let k = 1; k <= 3; k++) {
            const h = 0.06 * k;
            occ += (h - min(map(hx + n[0] * h, hy + n[1] * h, hz + n[2] * h), hy + n[1] * h)) / k;
          }
        }
        const ao = cl01(1 - 2.1 * occ);
        const rim = powPos(1 - ndv, 2.5);
        const clayBase = mat === M_FLOOR ? 0.34 : mat >= M_MONO || mat === M_BG ? 0.30 : mat === M_ORB ? 0.78 : 0.72;
        let lum = clayBase * (0.16 + 0.74 * ndl * (0.35 + 0.65 * sh) + 0.14 * (0.5 + 0.5 * n[1])) * (0.42 + 0.58 * ao);
        lum += rim * (mat === M_ORB ? 0.36 : 0.18);
        // Subtle meridian latitude/longitude guide contour on the glass oracle orb in Geometry peel
        if (mat === M_ORB) {
          const onx = (hx - OC[0]) / OR;
          const ony = (hy - OC[1]) / OR;
          const onz = (hz - OC[2]) / OR;
          const lat = abs(fract((ony * 0.5 + 0.5) * 6.0) - 0.5);
          const lon = abs(fract((atan2(onz, onx) / TAU + 0.5) * 8.0) - 0.5);
          const wire = max(1 - sstep(0.0, 0.045, lat), 1 - sstep(0.0, 0.045, lon));
          r = cl01(lum * 0.88 + wire * 0.24);
          g = cl01(lum * 0.94 + wire * 0.56);
          b = cl01(lum * 1.00 + wire * 0.64);
        } else {
          r = cl01(lum * 0.95);
          g = cl01(lum * 0.97);
          b = cl01(lum * 1.02);
        }
      }

      out[o4] = cl(Math.round(r * 255), 0, 255);
      out[o4 + 1] = cl(Math.round(g * 255), 0, 255);
      out[o4 + 2] = cl(Math.round(b * 255), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  return out;
}

// ============================================================================
// 7. POST-PROCESSING: DUAL BLOOM, CANONICAL NOIR GRADE & SUBTLE HUD
// ============================================================================
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) {
        acc += src[(y * w + min(max(k, 0), w - 1)) * 3 + c];
      }
      for (let x = 0; x < w; x++) {
        tmp[(y * w + x) * 3 + c] = acc * inv;
        acc +=
          src[(y * w + min(x + r + 1, w - 1)) * 3 + c] -
          src[(y * w + max(x - r, 0)) * 3 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) {
        acc += tmp[(min(max(k, 0), h - 1) * w + x) * 3 + c];
      }
      for (let y = 0; y < h; y++) {
        out[(y * w + x) * 3 + c] = acc * inv;
        acc +=
          tmp[(min(y + r + 1, h - 1) * w + x) * 3 + c] -
          tmp[(max(y - r, 0) * w + x) * 3 + c];
      }
    }
  }
  return out;
}

function evalNoirRamp(t: number): [number, number, number] {
  for (let i = 1; i < RAMP.length; i++) {
    if (t <= RAMP[i][0]) {
      const [a, ca] = RAMP[i - 1];
      const [b, cb] = RAMP[i];
      const u = (t - a) / (b - a);
      return [
        ca[0] + (cb[0] - ca[0]) * u,
        ca[1] + (cb[1] - ca[1]) * u,
        ca[2] + (cb[2] - ca[2]) * u,
      ];
    }
  }
  const last = RAMP[RAMP.length - 1][1];
  return [last[0], last[1], last[2]];
}

// ============================================================================
// 8. FULL V14 MASTER RENDER PIPELINE
// ============================================================================
function renderD16(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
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

  const hdr = new Float32Array(N * 3);
  const refl = new Float32Array(N * 3);
  const roughBuf = new Float32Array(N);
  const volL = new Float32Array(N);
  const matBuf = new Uint8Array(N);
  const depthBuf = new Float32Array(N);

  // Camera elevated gently above the concave plinth dish (y = 1.49) so the Cauchy glass caustic,
  // hovering oracle orb, Witness silhouette, right cyan beacon & mirror puddles compose cleanly.
  const ro: V3 = [0.30, 2.02, -4.85];
  const fwd = unit3(-0.26 - ro[0], 1.36 - ro[1], 0.18 - ro[2]);
  const rt = unit3(fwd[2], 0, -fwd[0]);
  const up: V3 = [
    fwd[1] * rt[2] - fwd[2] * rt[1],
    fwd[2] * rt[0] - fwd[0] * rt[2],
    fwd[0] * rt[1] - fwd[1] * rt[0],
  ];
  const tanH = 0.46;
  const tanX = tanH * (REF_W / REF_H);

  // ---- PASS 1: TRUE 3D SDF RAYMARCH + PBR + CAUCHY GLASS + VOLUMETRIC SPOT CONE ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const sy = (1 - (ry / REF_H) * 2) * tanH;
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const rx = view.ox + (px + 0.5) * view.s;
      const sx = ((rx / REF_W) * 2 - 1) * tanX;
      const d = unit3(
        fwd[0] + rt[0] * sx + up[0] * sy,
        fwd[1] + rt[1] * sx + up[1] * sy,
        fwd[2] + rt[2] * sx + up[2] * sy,
      );
      const jit = hash3(px, py, 913);

      OUT_REFL_R = 0;
      OUT_REFL_G = 0;
      OUT_REFL_B = 0;
      OUT_ROUGH = -1;

      const t = trace(ro[0], ro[1], ro[2], d[0], d[1], d[2], 38, 165);
      const mat = MAT;
      const tt = t < 0 ? 38 : t;
      const col =
        t < 0
          ? skyColor(d[1])
          : shade([ro[0] + d[0] * t, ro[1] + d[1] * t, ro[2] + d[2] * t], d, mat, 0, jit);
      const T = exp(-0.048 * tt);
      const vv = volume(ro[0], ro[1], ro[2], d[0], d[1], d[2], tt, 52, jit);

      const i3 = i * 3;
      hdr[i3] = col[0] * T + FOG[0] * (1 - T) + vv[0];
      hdr[i3 + 1] = col[1] * T + FOG[1] * (1 - T) + vv[1];
      hdr[i3 + 2] = col[2] * T + FOG[2] * (1 - T) + vv[2];

      refl[i3] = OUT_REFL_R * T;
      refl[i3 + 1] = OUT_REFL_G * T;
      refl[i3 + 2] = OUT_REFL_B * T;

      roughBuf[i] = mat === M_FLOOR && t >= 0 ? OUT_ROUGH : -1;
      volL[i] = 0.28 * vv[0] + 0.58 * vv[1] + 0.14 * vv[2];
      matBuf[i] = mat;
      depthBuf[i] = tt;
    }
  }

  // ---- PASS 1B: SELECTIVE 4x SILHOUETTE ANTI-ALIASING (Razor-Smooth Hero & Architecture Edges) ----
  const aaOffsets: readonly [number, number][] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];
  for (let py = 1; py < H - 1; py++) {
    for (let px = 1; px < W - 1; px++) {
      const i = py * W + px;
      const m0 = matBuf[i];
      const z0 = depthBuf[i];
      const isEdge =
        matBuf[i - 1] !== m0 ||
        matBuf[i + 1] !== m0 ||
        matBuf[i - W] !== m0 ||
        matBuf[i + W] !== m0 ||
        abs(depthBuf[i - 1] - z0) > 0.26 ||
        abs(depthBuf[i + 1] - z0) > 0.26 ||
        abs(depthBuf[i - W] - z0) > 0.26 ||
        abs(depthBuf[i + W] - z0) > 0.26;
      if (!isEdge) continue;

      // Preserve volumetric scatter from pixel center and supersample sharp 3D surface edges!
      const i3 = i * 3;
      const jit = fract(52.9829189 * fract(0.06711056 * px + 0.00583715 * py));
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accRefR = 0;
      let accRefG = 0;
      let accRefB = 0;
      let floorHits = 0;

      for (let s = 0; s < 4; s++) {
        const rx = view.ox + (px + 0.5 + aaOffsets[s][0]) * view.s;
        const ry = view.oy + (py + 0.5 + aaOffsets[s][1]) * view.s;
        const sx = ((rx / REF_W) * 2 - 1) * tanX;
        const sy = (1 - (ry / REF_H) * 2) * tanH;
        const d = unit3(
          fwd[0] + rt[0] * sx + up[0] * sy,
          fwd[1] + rt[1] * sx + up[1] * sy,
          fwd[2] + rt[2] * sx + up[2] * sy,
        );

        OUT_REFL_R = 0;
        OUT_REFL_G = 0;
        OUT_REFL_B = 0;
        OUT_ROUGH = -1;

        const t = trace(ro[0], ro[1], ro[2], d[0], d[1], d[2], 38, 150);
        const mat = MAT;
        const tt = t < 0 ? 38 : t;
        const col =
          t < 0
            ? skyColor(d[1])
            : shade([ro[0] + d[0] * t, ro[1] + d[1] * t, ro[2] + d[2] * t], d, mat, 0, jit);
        const T = exp(-0.048 * tt);
        accR += col[0] * T + FOG[0] * (1 - T);
        accG += col[1] * T + FOG[1] * (1 - T);
        accB += col[2] * T + FOG[2] * (1 - T);
        if (mat === M_FLOOR && t >= 0) {
          accRefR += OUT_REFL_R * T;
          accRefG += OUT_REFL_G * T;
          accRefB += OUT_REFL_B * T;
          floorHits++;
        }
      }

      // Re-attach exact volumetric component cleanly without double-counting
      const vv = volume(
        ro[0], ro[1], ro[2],
        ...unit3(
          fwd[0] + rt[0] * (((view.ox + (px + 0.5) * view.s) / REF_W) * 2 - 1) * tanX + up[0] * (1 - ((view.oy + (py + 0.5) * view.s) / REF_H) * 2) * tanH,
          fwd[1] + rt[1] * (((view.ox + (px + 0.5) * view.s) / REF_W) * 2 - 1) * tanX + up[1] * (1 - ((view.oy + (py + 0.5) * view.s) / REF_H) * 2) * tanH,
          fwd[2] + rt[2] * (((view.ox + (px + 0.5) * view.s) / REF_W) * 2 - 1) * tanX + up[2] * (1 - ((view.oy + (py + 0.5) * view.s) / REF_H) * 2) * tanH,
        ),
        depthBuf[i],
        20,
        jit,
      );

      hdr[i3] = accR * 0.25 + vv[0];
      hdr[i3 + 1] = accG * 0.25 + vv[1];
      hdr[i3 + 2] = accB * 0.25 + vv[2];

      if (floorHits > 0) {
        refl[i3] = accRefR * 0.25;
        refl[i3 + 1] = accRefG * 0.25;
        refl[i3 + 2] = accRefB * 0.25;
      }
    }
  }

  // ---- PASS 2: ROUGHNESS-DRIVEN VERTICAL WET-STREET REFLECTION SMEAR ----
  // Scales cleanly with resolution (`scaleY = H / REF_H`) so 480x360 and 960x720 look identical!
  const scaleY = H / REF_H;
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      const i = y * W + x;
      if (roughBuf[i] < 0) continue;
      // Mirror puddles (rough ≈ 0.04) stay razor-crisp (R ≈ 1..2 px); damp basalt smears vertically!
      const R = Math.round(roughBuf[i] * 26 * scaleY);
      let r = 0;
      let g = 0;
      let b = 0;
      let wsum = 0;
      for (let k = -R; k <= R; k++) {
        const yy = y + k;
        if (yy < 0 || yy >= H || roughBuf[yy * W + x] < 0) continue;
        const j = yy * W + x;
        const wk = 1 - abs(k) / (R + 1);
        r += refl[j * 3] * wk;
        g += refl[j * 3 + 1] * wk;
        b += refl[j * 3 + 2] * wk;
        wsum += wk;
      }
      if (wsum > 0) {
        hdr[i * 3] += r / wsum;
        hdr[i * 3 + 1] += g / wsum;
        hdr[i * 3 + 2] += b / wsum;
      }
    }
  }

  // ---- PASS 3: REFINED DEPTH-LAYERED NOIR RAIN FILAMENTS & SPLASH GLINTS ----
  // Resolution-invariant in reference coordinates (zero chunky pixel dashes at any resolution!)
  const rng = new Xoshiro128(0xd16014);
  const pxPerRef = 1 / view.s;
  const rainCount = 1280;
  for (let s = 0; s < rainCount; s++) {
    const isNear = s < 32;
    const isMid = s >= 32 && s < 320;
    const rx0 = view.ox + (rng.nextFloat() * 1.12 - 0.06) * (W * view.s);
    const ry0 = view.oy + (rng.nextFloat() * 1.12 - 0.06) * (H * view.s);
    const lenRef = isNear
      ? 24 + rng.nextFloat() * 26
      : isMid
        ? 11 + rng.nextFloat() * 14
        : 5.5 + rng.nextFloat() * 8.5;
    const baseInten = isNear
      ? 0.16 + rng.nextFloat() * 0.18
      : isMid
        ? 0.28 + rng.nextFloat() * 0.28
        : 0.20 + rng.nextFloat() * 0.24;
    const slant = 0.145 + (rng.nextFloat() - 0.5) * 0.025;
    const steps = max(4, Math.ceil(lenRef * pxPerRef * 1.15));

    for (let k = 0; k < steps; k++) {
      const u = k / steps;
      // Smooth tapered raindrop filament (brightest near falling drop head, feathery tail)
      const prof = sstep(0.0, 0.72, u) * (1 - sstep(0.90, 1.0, u));
      const ry = ry0 + u * lenRef;
      const rx = rx0 + u * lenRef * slant;
      const pfY = (ry - view.oy) * pxPerRef - 0.5;
      const pfX = (rx - view.ox) * pxPerRef - 0.5;
      const iy = floor(pfY);
      const ix = floor(pfX);
      if (iy < 0 || iy >= H) continue;
      const fx = pfX - ix;

      for (let ox = 0; ox <= 1; ox++) {
        const xx = ix + ox;
        if (xx < 0 || xx >= W) continue;
        const wx = ox === 0 ? 1 - fx : fx;
        const j = iy * W + xx;
        // Rain catches the overhead volumetric spotlight cone crisply, stays dark outside the beam
        const lightCatch = 0.016 + 2.15 * volL[j] + 0.036 * hdr[j * 3 + 2];
        // Never clutter the interior of the optical glass orb with stray harsh streaks
        const orbAtten = matBuf[j] === M_ORB ? 0.18 : 1.0;
        const a = baseInten * prof * wx * lightCatch * orbAtten;
        hdr[j * 3] += a * 0.78;
        hdr[j * 3 + 1] += a * 0.89;
        hdr[j * 3 + 2] += a * 1.05;
      }
    }
  }

  // Subtle wet-floor raindrop splash micro-glints inside the lit courtyard zone
  for (let s = 0; s < 180; s++) {
    const px = floor(rng.nextFloat() * W);
    const py = floor(rng.nextFloat() * H);
    const j = py * W + px;
    if (roughBuf[j] < 0) continue;
    const a = (0.06 + 1.65 * volL[j]) * (0.5 + 0.5 * rng.nextFloat());
    hdr[j * 3] += a * 0.75;
    hdr[j * 3 + 1] += a * 0.90;
    hdr[j * 3 + 2] += a * 1.02;
  }

  // ---- PASS 4: DUAL OPTICAL BLOOM, ACES NOIR GRADE & ORDERED MICRO-DITHER ----
  const bright = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const i3 = i * 3;
    const l = 0.28 * hdr[i3] + 0.58 * hdr[i3 + 1] + 0.14 * hdr[i3 + 2];
    const k = max(l - 0.62, 0) / (l + 1e-6);
    bright[i3] = hdr[i3] * k;
    bright[i3 + 1] = hdr[i3 + 1] * k;
    bright[i3 + 2] = hdr[i3 + 2] * k;
  }
  const rTight = max(2, Math.round(3 * scaleY));
  const rWide = max(6, Math.round(13 * scaleY));
  const b1 = boxBlur(boxBlur(bright, W, H, rTight), W, H, rTight);
  const b2 = boxBlur(boxBlur(bright, W, H, rWide), W, H, rWide);

  const out = new Uint8Array(N * 4);
  const expo = 1.48 * (1 + 0.08 * AUDIO_TRANSIENT);

  for (let py = 0; py < H; py++) {
    const uy = py / H - 0.48;
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const i3 = i * 3;
      const ux = px / W - 0.49;
      // Gentle cinematic noir lens vignette preserving velvety obsidian flanks & generous negative space
      const vig = cl01(1.04 - 0.96 * (ux * ux * 1.25 + uy * uy * 1.22));
      const dither = (BAYER_4X4[(py & 3) * 4 + (px & 3)] / 16 - 0.47) * 0.0038;

      const c0 = (hdr[i3] + 0.36 * b1[i3] + 0.22 * b2[i3]) * expo * vig;
      const c1 = (hdr[i3 + 1] + 0.36 * b1[i3 + 1] + 0.22 * b2[i3 + 1]) * expo * vig;
      const c2 = (hdr[i3 + 2] + 0.36 * b1[i3 + 2] + 0.22 * b2[i3 + 2]) * expo * vig;

      // ACES filmic tone mapping + subtle noir shadow toe + gamma encode
      const tm = (x: number): number => {
        const m = max(0, x);
        const s = sqrt(cl01((m * (2.51 * m + 0.03)) / (m * (2.43 * m + 0.59) + 0.14)));
        // Restrained film-noir shadow toe keeps flanks velvety #07080C while letting wet monolith pilasters breathe
        return s * sstep(0.030, 0.20, s) * 0.24 + s * 0.76;
      };
      const rT = tm(c0);
      const gT = tm(c1);
      const bT = tm(c2);

      // Blend luma smoothly onto the canonical 5-color noir ramp while preserving pure #38F2FF cyan
      // and Cauchy prismatic dispersion chroma!
      const lum = 0.28 * rT + 0.58 * gT + 0.14 * bT;
      const chroma = max(rT, gT, bT) - min(rT, gT, bT);
      const keep = 0.38 + 0.60 * cl01(chroma * 3.4);
      const gCol = evalNoirRamp(cl01(lum + dither));

      const o4 = i * 4;
      const finR = gCol[0] * (1 - keep) + rT * 255 * keep + dither * 180;
      const finG = gCol[1] * (1 - keep) + gT * 255 * keep + dither * 180;
      const finB = gCol[2] * (1 - keep) + bT * 255 * keep + dither * 180;

      out[o4] = cl(Math.round(max(finR, COL_OBSIDIAN[0])), 0, 255);
      out[o4 + 1] = cl(Math.round(max(finG, COL_OBSIDIAN[1])), 0, 255);
      out[o4 + 2] = cl(Math.round(max(finB, COL_OBSIDIAN[2])), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 5: ULTRA-CLEAN NOIR VIEWFINDER CORNER HUD (`hud !== false`) ----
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

    // Four whisper-thin corner registration L-ticks
    for (let k = 0; k < tick; k++) {
      blendPx(mX + k, mY, COL_MIST, 0.52);
      blendPx(mX, mY + k, COL_MIST, 0.52);

      blendPx(W - 1 - mX - k, mY, COL_MIST, 0.52);
      blendPx(W - 1 - mX, mY + k, COL_MIST, 0.52);

      blendPx(mX + k, H - 1 - mY, COL_MIST, 0.36);
      blendPx(mX, H - 1 - mY - k, COL_MIST, 0.36);

      blendPx(W - 1 - mX - k, H - 1 - mY, COL_MIST, 0.36);
      blendPx(W - 1 - mX, H - 1 - mY - k, COL_MIST, 0.36);
    }

    // Top-left plate code slug: D16 // CAUCHY-NOIR
    const capPx = max(5.5, min(10.5, H * 0.022));
    const slugX = mX + tick + 4;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 130 < W) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'D16 // CAUCHY-NOIR', [COL_MIST[0], COL_MIST[1], COL_MIST[2]], {
        capHeightPx: capPx,
        weight: 0.14,
        trackingFrac: 0.14,
      });
      // Delicate cyan accent hairline beneath slug
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 3.0); x++) {
        blendPx(x, ruleY, COL_CYAN_U8, 0.72);
      }
    }

    // Top-right canonical 5-color noir palette + cyan accent micro-swatch bar
    const swatches: readonly C3[] = [COL_OBSIDIAN, COL_MIDNIGHT, COL_STEEL, COL_MIST, COL_ZENITH, COL_CYAN_U8];
    const chipW = max(5, Math.round(min(W, H) * 0.017));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - swatches.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 130) {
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
  code: 'D16',
  id: 'raymarched_pbr_noir',
  title: 'Raymarched PBR Noir & Volumetrics',
  subject:
    'The Witness at Courtyard Nine: a trench-coated fedora witness before a Cauchy-dispersed refractive glass oracle orb and 16-flute gunmetal plinth under a volumetric rain-cut spotlight, framed by brutalist basalt monoliths, a vertical cyan beacon, and rippled mirror puddles',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderD16(width, height, opts),
};
