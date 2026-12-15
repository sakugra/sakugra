// E25 Point-Cloud & 2.5D Torch Relight: "Vigil of the Orrery Nave" (v14 Visual Art Overhaul).
// Preserves the raw LiDAR point-cloud and 2.5D torch-relight soul in the canonical E25 palette
// (#05070E pitch-black void, #14223D deep navy shadow, #2E6BD9 cobalt scan, #6EF2FF electric cyan LiDAR,
// #FFF6DC hot bone/cream core) plus the #FFB84D amber torch accent, rebuilt through the full v14
// deterministic 3D stack:
//   - Sculpted 3D Six-Bay Pointed-Arch Gothic Vaulted Nave: clustered compound piers (octagonal plinths,
//     engaged colonnette shafts, carved capitals and annulets), double-order pointed arcade archivolts,
//     paired clerestory lancets with stone tracery mullions, side-aisle glowing cyan lancet windows,
//     quadripartite pointed ribbed vaults with ridge rib and gilt brass bosses, recessed apse 12-petal
//     rose window over triple lancets, restrained splayed foreground gothic portal framing, and recessed
//     brass zodiac compass floor inlay beneath dark mirror water.
//   - Colossal Chained Gothic Armillary Sphere: tilted engraved brass ecliptic/zodiac band (12 relief
//     divisions), graduated celestial equator (36 degree ticks), tropic and polar circles, orthogonal colures,
//     outer meridian and compass horizon rings, turned polar spindle with gothic finials, faceted meridian-ribbed
//     central celestial core with orbiting sun/moon armatures, and forged interlocking suspension chains.
//   - Sculpted 3D Hooded Pilgrim & Brazier Torch: cloaked figure wading in shallow obsidian water with
//     7 sculpted drapery folds, waist cord, layered shoulder mantle, peaked hollow cowl hood, raised right
//     arm gripping a wrought-iron caged brazier torch with sculpted multi-tongue amber flame and rising
//     sparks, while the left cloak edge dissolves organically into drifting 3D cyan/cobalt LiDAR scan-noise wisps.
//   - True 3D Torch Relighting, Raymarched Shadows & Rippled Mirror Reflections: warm #FFB84D/#FFF6DC
//     3D point lighting with real raymarched shadows, brass specular glints, Fresnel rim separation,
//     physically traced rippled black-water reflections (including concentric boot-wake ripples), discrete
//     LiDAR elevation scan rows, depth-tested sub-pixel point splats, dual tilted cyan laser sweep planes,
//     volumetric torch in-scatter, scan-tear telemetry bands, and generous #05070E void negative space.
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
// 0. CONSTANTS, CANONICAL E25 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
const FOCAL_REF = 294.0;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * 0.5;

// Canonical E25 palette: #05070E, #14223D, #2E6BD9, #6EF2FF, #FFF6DC + #FFB84D amber torch accent
const C_VOID: C3 = [0x05, 0x07, 0x0e];
const C_NAVY: C3 = [0x14, 0x22, 0x3d];
const C_BLUE: C3 = [0x2e, 0x6b, 0xd9];
const C_CYAN: C3 = [0x6e, 0xf2, 0xff];
const C_BONE: C3 = [0xff, 0xf6, 0xdc];
const C_AMBER: C3 = [0xff, 0xb8, 0x4d];

const PAL_HUD: readonly C3[] = [C_VOID, C_NAVY, C_BLUE, C_CYAN, C_AMBER, C_BONE];

const toNorm = (c: C3): V3 => [c[0] / 255, c[1] / 255, c[2] / 255];
const VOID = toNorm(C_VOID);
const NAVY = toNorm(C_NAVY);
const BLUE = toNorm(C_BLUE);
const CYAN = toNorm(C_CYAN);
const BONE = toNorm(C_BONE);
const AMBER = toNorm(C_AMBER);
const EMBER_DEEP: V3 = [0.95, 0.44, 0.08];

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const ceil = Math.ceil;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mix3 = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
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
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

// Pure integer deterministic hashes
function hash2(ix: number, iy: number, s: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise2(x: number, y: number, s: number): number {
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

function fbm2(x: number, y: number, s: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1.0;
  for (let i = 0; i < 3; i++) {
    sum += amp * vnoise2(x * freq, y * freq, s + i * 31);
    freq *= 2.03;
    amp *= 0.48;
  }
  return sum;
}

// ============================================================================
// 1. SCENE LAYOUT, CAMERA BASIS & MATERIAL IDS
// ============================================================================
// Virtual LiDAR heads: nave elevation head S + behind-camera floor ring head SF
const S_HEAD: V3 = [-0.26, 1.44, -3.55];
const SF_HEAD: V3 = [-0.26, 1.54, -8.2];

// Camera anchored inside the foreground portal looking down the six-bay vaulted nave
const CAM: V3 = [-0.26, 1.56, -6.35];
const CAM_YAW = 0.032;
const CAM_PITCH = 0.130;
const CY_C = cos(CAM_YAW);
const SY_C = sin(CAM_YAW);
const CP_C = cos(CAM_PITCH);
const SP_C = sin(CAM_PITCH);

const CAM_RIGHT: V3 = [CY_C, 0, -SY_C];
const CAM_FWD: V3 = [SY_C * CP_C, SP_C, CY_C * CP_C];
const CAM_UP: V3 = [-SY_C * SP_C, CP_C, -CY_C * SP_C];

// Six-bay gothic nave dimensions (generous nave width so torch bathes right piers cleanly without blowout)
const NA = 2.74; // nave half-width to pier centers
const AISLE_X = 5.05; // outer aisle wall half-width
const BAY = 3.0; // bay spacing along z
const NBAY = 6; // 6 bays (z = 0..18)
const YS_ARC = 3.36; // arcade arch springing height
const SPRING = 5.98; // vault springing height
const VK = 1.50; // pointed vault arch radius ratio R = VK * NA
const VAULT_R = VK * NA;
const VAULT_APEX = sqrt(max(0, VAULT_R * VAULT_R - (VAULT_R - NA) * (VAULT_R - NA)));
const VAULT_TOP = SPRING + VAULT_APEX; // ~9.10m
const ZEND = NBAY * BAY + 0.6; // apse wall at z = 18.6

// Hero 1: Colossal Chained Gothic Armillary Sphere
const ARM_C: V3 = [-0.26, 4.74, 4.30];
const ARM_R = 1.82;
const ARM_AX: V3 = unit3(-0.36, 0.87, -0.33); // tilted polar spindle
const ARM_E1: V3 = unit3(ARM_AX[1], -ARM_AX[0], 0); // cross(ARM_AX, [0, 0, 1]) normalized
const ARM_E2: V3 = cross(ARM_AX, ARM_E1);
const EPS_OBL = 23.44 * (PI / 180);
const ARM_ECL: V3 = unit3(
  ARM_AX[0] * cos(EPS_OBL) + ARM_E2[0] * sin(EPS_OBL),
  ARM_AX[1] * cos(EPS_OBL) + ARM_E2[1] * sin(EPS_OBL),
  ARM_AX[2] * cos(EPS_OBL) + ARM_E2[2] * sin(EPS_OBL),
);
const ARM_ECL_U: V3 = ARM_E1;
const ARM_ECL_V: V3 = cross(ARM_ECL, ARM_ECL_U);
const ARM_DG: V3 = unit3(ARM_E1[0] + ARM_E2[0], ARM_E1[1] + ARM_E2[1], ARM_E1[2] + ARM_E2[2]);
const ARM_DH: V3 = unit3(ARM_E1[0] - ARM_E2[0], ARM_E1[1] - ARM_E2[1], ARM_E1[2] - ARM_E2[2]);
const ARM_COL1_N: V3 = unit3(
  ARM_AX[1] * ARM_DG[2] - ARM_AX[2] * ARM_DG[1],
  ARM_AX[2] * ARM_DG[0] - ARM_AX[0] * ARM_DG[2],
  ARM_AX[0] * ARM_DG[1] - ARM_AX[1] * ARM_DG[0],
);
const ARM_COL2_N: V3 = unit3(
  ARM_AX[1] * ARM_DH[2] - ARM_AX[2] * ARM_DH[1],
  ARM_AX[2] * ARM_DH[0] - ARM_AX[0] * ARM_DH[2],
  ARM_AX[0] * ARM_DH[1] - ARM_AX[1] * ARM_DH[0],
);
const SUN_ANG = 1.02;
const SUN_POS: V3 = [
  ARM_C[0] + (ARM_ECL_U[0] * cos(SUN_ANG) + ARM_ECL_V[0] * sin(SUN_ANG)) * (ARM_R * 0.84),
  ARM_C[1] + (ARM_ECL_U[1] * cos(SUN_ANG) + ARM_ECL_V[1] * sin(SUN_ANG)) * (ARM_R * 0.84),
  ARM_C[2] + (ARM_ECL_U[2] * cos(SUN_ANG) + ARM_ECL_V[2] * sin(SUN_ANG)) * (ARM_R * 0.84),
];
const MOON_ANG = 3.92;
const MOON_POS: V3 = [
  ARM_C[0] + (ARM_E1[0] * cos(MOON_ANG) + ARM_E2[0] * sin(MOON_ANG)) * (ARM_R * 0.64),
  ARM_C[1] + (ARM_E1[1] * cos(MOON_ANG) + ARM_E2[1] * sin(MOON_ANG)) * (ARM_R * 0.64),
  ARM_C[2] + (ARM_E1[2] * cos(MOON_ANG) + ARM_E2[2] * sin(MOON_ANG)) * (ARM_R * 0.64),
];

// Hero 2: Sculpted 3D Hooded Pilgrim & Detailed Wrought-Iron Brazier Torch
// Positioned slightly inward from the right pier so the torch relights both armillary & pier cleanly
const PIL_B: V3 = [0.96, 0.0, 5.20];
const PIL_YAW = 0.36; // three-quarter turn gazing up at the armillary sphere
const PIL_CY = cos(PIL_YAW);
const PIL_SY = sin(PIL_YAW);
const TORCH_CUP: V3 = [1.36, 2.48, 5.10];
const TORCH_LIGHT: V3 = [1.35, 2.78, 5.10];

// Dual tilted LiDAR laser sweep planes cutting electric-cyan contours across nave & armillary
const SLICE1_N: V3 = unit3(0.088, 1.0, -0.062);
const SLICE1_D = 4.52;
const SLICE2_N: V3 = unit3(-0.092, 1.0, -0.102);
const SLICE2_D = 2.02;

// Material IDs
const M_NONE = 0;
const M_STONE = 1; // gothic piers, arcades, walls
const M_VAULT_RIB = 2; // transverse, diagonal, ridge ribs & tracery
const M_GLASS = 3; // glowing cyan clerestory, aisle & apse rose glass
const M_ARM_BRASS = 4; // engraved brass armillary bands, rings, spindle, vault bosses
const M_ARM_CORE = 5; // central celestial globe core
const M_CHAIN = 6; // forged suspension chain
const M_PIL_ROBE = 7; // sculpted pilgrim cloak, mantle, hood & sleeve
const M_TORCH_METAL = 8; // torch shaft & caged brazier basket
const M_FLAME = 9; // volumetric sculpted 3D torch flame
const M_WATER = 10; // dark mirror flooded floor (with recessed zodiac inlay)
const M_PORTAL = 11; // foreground dark framing gothic portal

// ============================================================================
// 2. SDF PRIMITIVES & GOTHIC ARCHITECTURAL HELPERS (LIPSCHITZ-VALID)
// ============================================================================
function sdBox(px: number, py: number, pz: number, bx: number, by: number, bz: number): number {
  const qx = abs(px) - bx;
  const qy = abs(py) - by;
  const qz = abs(pz) - bz;
  return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, max(qy, qz)), 0);
}

function sdCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz + 1e-9;
  const h = cl01((pax * bax + pay * bay + paz * baz) / denom);
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdTaperCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r0: number,
  r1: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz + 1e-9;
  const h = cl01((pax * bax + pay * bay + paz * baz) / denom);
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - (r0 + (r1 - r0) * h);
}

function sdFlatBand(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  radius: number,
  halfThick: number,
  halfWidth: number,
): number {
  const axial = px * nx + py * ny + pz * nz;
  const rx = px - axial * nx;
  const ry = py - axial * ny;
  const rz = pz - axial * nz;
  const rad = len3(rx, ry, rz);
  const dx = abs(rad - radius) - halfThick;
  const dy = abs(axial) - halfWidth;
  return len2(max(dx, 0), max(dy, 0)) + min(max(dx, dy), 0) - 0.008;
}

function sdOrientedTorus(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  radius: number,
  tubeR: number,
): number {
  const axial = px * nx + py * ny + pz * nz;
  const rx = px - axial * nx;
  const ry = py - axial * ny;
  const rz = pz - axial * nz;
  const rad = len3(rx, ry, rz);
  return len2(rad - radius, axial) - tubeR;
}

// Continuous 2D signed distance to the INTERIOR of a pointed lancet opening (negative inside opening)
function sdPointedOpening2D(u: number, v: number, halfW: number, y0: number, ySpring: number, k: number): number {
  const au = abs(u);
  const R = k * halfW;
  const cx = -(R - halfW);
  const dBelow = y0 - v;
  const dSides = au - halfW;
  if (v <= ySpring) {
    const qx = max(dSides, 0);
    const qy = max(dBelow, 0);
    return len2(qx, qy) + min(max(dSides, dBelow), 0);
  }
  const dArc = len2(au - cx, v - ySpring) - R;
  return max(dArc, dBelow);
}

// Distance in 2D (u, v) to a two-centered pointed arch curve (v >= 0 above springing)
function distPointedArch2D(u: number, v: number, a: number, k: number): number {
  const R = k * a;
  const au = abs(u);
  const cx = -(R - a);
  const apexY = sqrt(max(0, R * R - (R - a) * (R - a)));
  if (v < 0) return len2(au - a, v);
  if (v > apexY && au < 0.04) return len2(au, v - apexY);
  return abs(len2(au - cx, v) - R);
}

function pointedArchH(a: number, k: number, x: number): number {
  const ax = abs(x);
  if (ax >= a) return -0.001;
  const R = k * a;
  const dx = ax + (R - a);
  return sqrt(max(0, R * R - dx * dx));
}

// ============================================================================
// 3. SCULPTED 3D HERO & ARCHITECTURE SDFS (ZERO DISCONTINUOUS JUMPS!)
// ============================================================================
let HIT_MAT = M_NONE;

// --- Hero 1: Colossal Chained Gothic Armillary Sphere ---
function mapArmillary(x: number, y: number, z: number, detail: boolean): number {
  const lx = x - ARM_C[0];
  const ly = y - ARM_C[1];
  const lz = z - ARM_C[2];
  const d2 = lx * lx + ly * ly + lz * lz;
  if (d2 > 6.85) return sqrt(d2) - 2.54; // fast bounding sphere skip (r = 2.61)

  let d = 1e6;
  let m = M_ARM_BRASS;

  // 1. Broad tilted Ecliptic / Zodiac Band with bevelled edges
  const dEcl = sdFlatBand(lx, ly, lz, ARM_ECL[0], ARM_ECL[1], ARM_ECL[2], ARM_R * 0.99, 0.028, 0.128);
  if (dEcl < d) {
    d = dEcl;
    m = M_ARM_BRASS;
  }

  // 2. Celestial Equator Band (perpendicular to polar axis ARM_AX)
  const dEq = sdFlatBand(lx, ly, lz, ARM_AX[0], ARM_AX[1], ARM_AX[2], ARM_R, 0.025, 0.072);
  if (dEq < d) {
    d = dEq;
    m = M_ARM_BRASS;
  }

  // 3. Outer Meridian Ring & Horizontal Compass Horizon Ring
  const dMer = sdFlatBand(lx, ly, lz, ARM_E1[0], ARM_E1[1], ARM_E1[2], ARM_R * 1.135, 0.032, 0.062);
  if (dMer < d) {
    d = dMer;
    m = M_ARM_BRASS;
  }
  const dHor = sdFlatBand(lx, ly, lz, 0, 1, 0, ARM_R * 1.175, 0.064, 0.028);
  if (dHor < d) {
    d = dHor;
    m = M_ARM_BRASS;
  }

  // 4. Solstitial & Equinoctial Colures (two orthogonal great-circle rings through the poles)
  const dCol1 = sdOrientedTorus(lx, ly, lz, ARM_COL1_N[0], ARM_COL1_N[1], ARM_COL1_N[2], ARM_R, 0.033);
  if (dCol1 < d) {
    d = dCol1;
    m = M_ARM_BRASS;
  }
  const dCol2 = sdOrientedTorus(lx, ly, lz, ARM_COL2_N[0], ARM_COL2_N[1], ARM_COL2_N[2], ARM_R, 0.033);
  if (dCol2 < d) {
    d = dCol2;
    m = M_ARM_BRASS;
  }

  // 5. Tropic of Cancer / Capricorn & Arctic / Antarctic Polar Circles
  const axProj = lx * ARM_AX[0] + ly * ARM_AX[1] + lz * ARM_AX[2];
  const rx = lx - axProj * ARM_AX[0];
  const ry = ly - axProj * ARM_AX[1];
  const rz = lz - axProj * ARM_AX[2];
  const radAx = len3(rx, ry, rz);
  const absAx = abs(axProj);

  const tropH = ARM_R * sin(EPS_OBL);
  const tropR = ARM_R * cos(EPS_OBL);
  const dTrop = len2(radAx - tropR, absAx - tropH) - 0.029;
  if (dTrop < d) {
    d = dTrop;
    m = M_ARM_BRASS;
  }

  const polH = ARM_R * cos(EPS_OBL);
  const polR = ARM_R * sin(EPS_OBL);
  const dPol = len2(radAx - polR, absAx - polH) - 0.026;
  if (dPol < d) {
    d = dPol;
    m = M_ARM_BRASS;
  }

  // 6. Polar Spindle Axis + Turned Gothic Pole Finials
  const spLen = ARM_R * 1.38;
  const dSpindle = len2(radAx, max(0, absAx - spLen)) - 0.030;
  if (dSpindle < d) {
    d = dSpindle;
    m = M_ARM_BRASS;
  }
  const dFinialBall = len2(radAx, absAx - (spLen + 0.04)) - 0.078;
  const dFinialTip = len2(radAx, absAx - (spLen + 0.15)) - 0.036;
  const dFin = min(dFinialBall, dFinialTip);
  if (dFin < d) {
    d = dFin;
    m = M_ARM_BRASS;
  }

  // 7. Central Sculpted Celestial Globe Core with raised brass meridian & equator ribs
  const rSphere = sqrt(d2);
  let dCore = rSphere - 0.46;
  if (detail && rSphere < 0.60) {
    const gPhi = atan2(lz, lx);
    const gLat = atan2(ly, len2(lx, lz));
    const relief = 0.012 * sin(gPhi * 6.0) * cos(gLat * 4.0) + 0.006 * sin(gLat * 9.0 + gPhi * 3.0);
    dCore -= relief;
  }
  if (dCore < d) {
    d = dCore;
    m = M_ARM_CORE;
  }
  const dCoreBand = min(
    len2(radAx - 0.478, absAx) - 0.020,
    sdOrientedTorus(lx, ly, lz, ARM_E1[0], ARM_E1[1], ARM_E1[2], 0.478, 0.018),
  );
  if (dCoreBand < d) {
    d = dCoreBand;
    m = M_ARM_BRASS;
  }

  // 8. Orbiting Brass Sun & Moon Beads + Slender Armature Rods
  const dSun = len3(x - SUN_POS[0], y - SUN_POS[1], z - SUN_POS[2]) - 0.115;
  const dMoon = len3(x - MOON_POS[0], y - MOON_POS[1], z - MOON_POS[2]) - 0.078;
  const dCel = min(dSun, dMoon);
  if (dCel < d) {
    d = dCel;
    m = M_ARM_BRASS;
  }
  if (detail) {
    const dSunRod = sdCapsule(x, y, z, ARM_C[0], ARM_C[1], ARM_C[2], SUN_POS[0], SUN_POS[1], SUN_POS[2], 0.015);
    const dMoonRod = sdCapsule(x, y, z, ARM_C[0], ARM_C[1], ARM_C[2], MOON_POS[0], MOON_POS[1], MOON_POS[2], 0.013);
    const dRods = min(dSunRod, dMoonRod);
    if (dRods < d) {
      d = dRods;
      m = M_ARM_BRASS;
    }
    const dCard = min(
      sdBox(abs(lx) - ARM_R * 1.24, ly, lz, 0.075, 0.038, 0.038),
      sdBox(lx, ly, abs(lz) - ARM_R * 1.24, 0.038, 0.038, 0.075),
    );
    if (dCard < d) {
      d = dCard;
      m = M_ARM_BRASS;
    }
  }

  HIT_MAT = m;
  return d;
}

// --- Heavy Interlocking Forged Suspension Chains ---
function mapChains(x: number, y: number, z: number): number {
  const yStart = ARM_C[1] + ARM_R * 1.15;
  if (y < yStart - 0.2) return yStart - y;
  let d = 1e6;

  const dx = x - ARM_C[0];
  const dz = z - ARM_C[2];
  const rCyl = len2(dx, dz);
  if (rCyl < 0.36 && y <= VAULT_TOP + 0.25) {
    const linkStep = 0.185;
    const linkIdx = floor((y - yStart) / linkStep);
    const ly = (y - yStart) - (linkIdx + 0.5) * linkStep;
    const even = (linkIdx & 1) === 0;
    const u = even ? dx : dz;
    const v = even ? dz : dx;
    const qy = max(0, abs(ly) - 0.048);
    const dLink = len2(len2(abs(u) - 0.048, qy), v) - 0.025;
    const nIdx = ly >= 0 ? linkIdx + 1 : linkIdx - 1;
    const nly = (y - yStart) - (nIdx + 0.5) * linkStep;
    const nEven = (nIdx & 1) === 0;
    const nu = nEven ? dx : dz;
    const nv = nEven ? dz : dx;
    const nqy = max(0, abs(nly) - 0.048);
    const dLinkN = len2(len2(abs(nu) - 0.048, nqy), nv) - 0.025;
    d = min(dLink, dLinkN);
    const dShackle = len2(len2(dx, y - (yStart + 0.02)) - 0.12, dz) - 0.030;
    d = min(d, dShackle);
  } else {
    d = max(0.08, rCyl - 0.14);
  }

  // Two slender angled gothic tension chains from upper armillary shoulders to upper piers
  const dTieL = sdCapsule(
    x,
    y,
    z,
    ARM_C[0] - 1.50,
    ARM_C[1] + 1.40,
    ARM_C[2] - 0.1,
    -NA + 0.25,
    SPRING + 0.88,
    ARM_C[2] + 0.55,
    0.018,
  );
  const dTieR = sdCapsule(
    x,
    y,
    z,
    ARM_C[0] + 1.50,
    ARM_C[1] + 1.40,
    ARM_C[2] - 0.1,
    NA - 0.25,
    SPRING + 0.88,
    ARM_C[2] + 0.55,
    0.018,
  );
  return min(d, min(dTieL, dTieR));
}

// --- Hero 2: Sculpted 3D Hooded Pilgrim & Detailed Wrought-Iron Brazier Torch ---
function mapPilgrimAndTorch(x: number, y: number, z: number, detail: boolean): number {
  const bx = abs(x - 1.08) - 0.90;
  const by = abs(y - 1.66) - 1.72;
  const bz = abs(z - 5.18) - 0.90;
  if (bx > 0.16 || by > 0.16 || bz > 0.16) {
    return len3(max(bx, 0), max(by, 0), max(bz, 0)) + 0.04;
  }

  const dx = x - PIL_B[0];
  const dz = z - PIL_B[2];
  const px = dx * PIL_CY - dz * PIL_SY;
  const pz = dx * PIL_SY + dz * PIL_CY;

  let d = 1e6;
  let m = M_PIL_ROBE;

  // 1. Sculpted Cloaked Body & Flowing 7-Fold Robe Skirt (y = 0.0..1.48)
  const hNorm = cl01(y / 1.48);
  const ang = atan2(pz, px);
  const sway = (1 - hNorm) * (1 - hNorm) * -0.058;
  const rx = px - sway;
  const rz = pz * 1.14;
  const rad = len2(rx, rz);
  const baseR =
    0.40 -
    0.20 * sstep(0.0, 0.68, hNorm) +
    0.088 * sstep(0.62, 0.94, hNorm) +
    0.048 * exp(-hNorm * 7.5);
  const foldAmp = (0.038 * (1 - 0.35 * hNorm) + 0.013) * (0.65 + 0.35 * sin(ang * 2.0 + 0.7));
  const folds =
    foldAmp * (0.62 * sin(ang * 7.0 + hNorm * 2.2) + 0.38 * cos(ang * 4.0 - hNorm * 1.6));
  const sash = -0.024 * exp(-((y - 0.96) * (y - 0.96)) * 65.0);
  const dBodyCyl = (rad - (baseR + folds + sash)) * 0.80;
  const dRobe = max(dBodyCyl, max(-y, y - 1.50));

  // 2. Draped Layered Shoulder Mantle / Capelet (y = 1.12..1.54)
  const my = (y - 1.36) / 0.22;
  const mAngle = atan2(pz, px);
  const mScallop = 0.024 * sin(mAngle * 6.0 + 0.5);
  const mRad = 0.355 + mScallop - 0.095 * my * my;
  const dMantle = max(
    (len2(px, pz * 1.24) - mRad) * 0.80,
    max(1.12 - y - 0.036 * sin(mAngle * 5.0), y - 1.54),
  );
  let dPil = smin(dRobe, dMantle, 0.055);

  // 3. Sculpted Classic Gothic Monk Cowl Hood (y = 1.48..1.95) with rounded brow & draped trailing peak
  const hx = px + 0.025;
  const hy = y - 1.71;
  const hz = pz;
  const dHoodOuter = (len3(hx / 0.195, hy / 0.225, hz / 0.215) - 1.0) * 0.195;
  // Softly draped pointed cowl tail curving gently back behind the crown (never a spiky fin!)
  const dPeak = sdTaperCapsule(px, y, pz, -0.01, 1.80, -0.04, -0.04, 1.72, -0.24, 0.115, 0.036);
  // Draped collar cowl folds wrapping the neck
  const dCollar = sdOrientedTorus(px + 0.01, y - 1.50, pz, 0.04, 0.99, 0.06, 0.175, 0.064);
  let dHood = smin(smin(dHoodOuter, dPeak, 0.075), dCollar, 0.05);
  // Carve recessed shadowed cowl opening facing three-quarter forward-left toward the armillary
  const dFaceCavity = len3(px + 0.095, (y - 1.69) * 0.95, pz + 0.125) - 0.145;
  dHood = smax(dHood, -dFaceCavity, 0.028);
  const dInnerFace = len3(px + 0.02, (y - 1.69) * 0.9, pz + 0.01) - 0.112;
  dHood = min(dHood, dInnerFace);

  dPil = smin(dPil, dHood, 0.04);

  // 4. Articulated Raised Right Arm + Flowing Hanging Gothic Sleeve gripping the Torch
  const shX = PIL_B[0] + 0.26;
  const shY = 1.44;
  const shZ = PIL_B[2] + 0.02;
  const elX = PIL_B[0] + 0.42;
  const elY = 1.66;
  const elZ = PIL_B[2] - 0.05;
  const handX = TORCH_CUP[0] - 0.01;
  const handY = TORCH_CUP[1] - 0.44;
  const handZ = TORCH_CUP[2] + 0.01;

  const dUpperArm = sdTaperCapsule(x, y, z, shX, shY, shZ, elX, elY, elZ, 0.094, 0.074);
  const dForeArm = sdTaperCapsule(x, y, z, elX, elY, elZ, handX, handY, handZ, 0.070, 0.050);
  const dSleeveHang = sdTaperCapsule(
    x,
    y,
    z,
    elX - 0.02,
    elY - 0.02,
    elZ,
    elX - 0.07,
    elY - 0.35,
    elZ + 0.02,
    0.080,
    0.022,
  );
  const dHand = len3(x - handX, y - handY, z - handZ) - 0.058;
  dPil = smin(dPil, smin(min(dUpperArm, dForeArm), dSleeveHang, 0.04), 0.045);
  dPil = smin(dPil, dHand, 0.025);

  // 5. Left half-dissolving cloak fracture: subtle horizontal LiDAR scan erosion along left edge (-px)
  if (detail && px < -0.16) {
    const erodeMask = sstep(-0.16, -0.36, px);
    const scanVoid = sin(y * 28.0) * 0.5 + 0.5;
    const nVoid = fbm2(y * 4.5, pz * 4.5 + 3.1, 701);
    const carve = erodeMask * (scanVoid * 0.42 + nVoid * 0.62 - 0.52) * 0.13;
    if (carve > 0) dPil += carve;
  }

  if (dPil < d) {
    d = dPil;
    m = M_PIL_ROBE;
  }

  // 6. Detailed Wrought-Iron & Brass Brazier Torch
  const tx = x - TORCH_CUP[0];
  const tz = z - TORCH_CUP[2];
  const tr = len2(tx, tz);
  const dShaft = sdTaperCapsule(
    x,
    y,
    z,
    handX,
    handY - 0.28,
    handZ,
    TORCH_CUP[0],
    TORCH_CUP[1] - 0.06,
    TORCH_CUP[2],
    0.021,
    0.029,
  );
  const dBowl = sdTaperCapsule(
    x,
    y,
    z,
    TORCH_CUP[0],
    TORCH_CUP[1] - 0.11,
    TORCH_CUP[2],
    TORCH_CUP[0],
    TORCH_CUP[1] + 0.01,
    TORCH_CUP[2],
    0.038,
    0.092,
  );
  const dRimRing = sdOrientedTorus(tx, y - (TORCH_CUP[1] + 0.015), tz, 0, 1, 0, 0.095, 0.015);
  let dTorch = min(min(dShaft, dBowl), dRimRing);
  if (detail && tr < 0.19 && y > TORCH_CUP[1] - 0.16 && y < TORCH_CUP[1] + 0.22) {
    const ribA = atan2(tz, tx);
    const foldedA = ((ribA + PI) % (PI * 0.5)) - PI * 0.25;
    const ribR = 0.092 + 0.024 * sin(cl01((y - TORCH_CUP[1]) / 0.18) * PI);
    const dCage = max(
      len2(tr - ribR, abs(foldedA) * max(0.04, tr)) - 0.011,
      max(TORCH_CUP[1] - 0.02 - y, y - (TORCH_CUP[1] + 0.16)),
    );
    const dCrownRing = sdOrientedTorus(tx, y - (TORCH_CUP[1] + 0.145), tz, 0, 1, 0, 0.105, 0.011);
    dTorch = min(dTorch, min(dCage, dCrownRing));
  }
  if (dTorch < d) {
    d = dTorch;
    m = M_TORCH_METAL;
  }

  // 7. Sculpted Multi-Tongue 3D Torch Flame
  const fy = y - (TORCH_CUP[1] + 0.04);
  if (fy > -0.06 && fy < 0.78 && tr < 0.35) {
    const u = cl01(fy / 0.68);
    const bendX = -0.09 * u * u + 0.028 * sin(u * 10.5) * u;
    const bendZ = 0.018 * cos(u * 8.5) * u;
    const fpx = tx - bendX;
    const fpz = tz - bendZ;
    const fr = len2(fpx, fpz);
    const fa = atan2(fpz, fpx);
    const flameProfile = 0.125 * powPos(sin(PI * powPos(u, 0.66)), 0.84) * (1 - 0.16 * u);
    const licks = 0.024 * sin(fa * 3.0 + u * 8.0) * sin(PI * u) + 0.012 * cos(fa * 5.0 - u * 11.0) * u;
    const dFlameMain = (fr - max(0.004, flameProfile + licks)) * 0.72;
    const dFlameBounded = max(dFlameMain, max(-fy - 0.02, fy - 0.70));
    const dTongue = sdTaperCapsule(
      x,
      y,
      z,
      TORCH_CUP[0] - 0.03,
      TORCH_CUP[1] + 0.22,
      TORCH_CUP[2] + 0.01,
      TORCH_CUP[0] - 0.15,
      TORCH_CUP[1] + 0.66,
      TORCH_CUP[2] - 0.02,
      0.044,
      0.008,
    );
    const dFlame = smin(dFlameBounded, dTongue, 0.036);
    if (dFlame < d) {
      d = dFlame;
      m = M_FLAME;
    }
  }

  HIT_MAT = m;
  return d;
}

// --- Six-Bay Pointed-Arch Gothic Vaulted Nave (Continuous Lipschitz-Valid SDF!) ---
function mapNave(x: number, y: number, z: number, detail: boolean): number {
  const ax = abs(x);
  let d = 1e6;
  let m = M_STONE;

  // 0. Restrained Foreground Splayed Gothic Portal (2 wide orders tucked cleanly at outer corners)
  if (z < -0.5 && z > -3.5) {
    const aO = 3.22;
    const spP = 2.95;
    const kP = 1.24;
    const ord = cl(Math.round((-1.45 - z) / 0.52), 0, 1);
    const oz = -1.45 - ord * 0.52;
    const oa = aO + ord * 0.36;
    const dArch = len2(distPointedArch2D(ax, y - spP, oa, kP), z - oz) - 0.13;
    const dJamb = max(len2(ax - oa, z - oz) - 0.13, y - spP);
    const dP = min(dArch, dJamb);
    if (dP < d) {
      d = dP;
      m = M_PORTAL;
    }
  }

  // Bay repetition coordinates for bays 0..6 (piers at z = 0, 3, 6, 9, 12, 15, 18)
  const pierIdx = cl(Math.round(z / BAY), 0, NBAY);
  const zp = z - pierIdx * BAY;
  const bayIdx = cl(floor(z / BAY), 0, NBAY - 1);
  const zc = z - (bayIdx + 0.5) * BAY;

  // 1. Clustered Compound Gothic Piers at x = ±NA, z = i * BAY
  const px = ax - NA;
  const pr = len2(px, zp);
  if (pr < 1.35) {
    let dPier = max(pr - 0.27, y - SPRING);
    if (detail) {
      const dShX = len2(abs(px) - 0.28, zp) - 0.082;
      const dShZ = len2(px, abs(zp) - 0.28) - 0.082;
      const dDiag = len2(abs(px) - 0.20, abs(zp) - 0.20) - 0.048;
      dPier = min(dPier, max(min(min(dShX, dShZ), dDiag), max(0.38 - y, y - SPRING)));
    }
    const oct = max(max(abs(px), abs(zp)), (abs(px) + abs(zp)) * 0.7071);
    const dPlinth = max(oct - 0.44, y - 0.42);
    const dPlinthStep = max(oct - 0.50, y - 0.20);
    dPier = min(dPier, min(dPlinth, dPlinthStep));
    const dCap1 = len2(pr - 0.39, y - YS_ARC) - 0.072;
    const dCap2 = len2(pr - 0.42, y - SPRING) - 0.082;
    const dAnn = len2(pr - 0.34, y - 1.85) - 0.036;
    dPier = min(dPier, min(min(dCap1, dCap2), dAnn));

    if (dPier < d) {
      d = dPier;
      m = M_STONE;
    }
  } else {
    d = min(d, pr - 0.55);
  }

  // 2. Pointed Arcade Arches & Continuous Clerestory Spandrel Wall (x = ±NA, z in [0, NBAY*BAY])
  const zNaveClamp = max(0, max(-z, z - NBAY * BAY));
  const arcSpan = BAY * 0.5 - 0.30; // 1.20m half-span
  const arcK = 1.48;
  // Double-order pointed arcade archivolt
  const dArcOuter = len2(distPointedArch2D(zc, y - YS_ARC, arcSpan, arcK), abs(px) - 0.14) - 0.082;
  const dArcInner = len2(distPointedArch2D(zc, y - YS_ARC, arcSpan - 0.06, arcK), px) - 0.070;
  const dArc = max(min(dArcOuter, dArcInner), zNaveClamp - 0.08);
  if (dArc < d) {
    d = dArc;
    m = M_VAULT_RIB;
  }

  // Continuous spandrel wall box above arcade with carved pointed arcade & paired clerestory lancets!
  const dSpanSlab = sdBox(px, y - (YS_ARC + SPRING) * 0.5, zNaveClamp, 0.14, (SPRING - YS_ARC) * 0.5, 0.06);
  const dArcadeCut = sdPointedOpening2D(zc, y, arcSpan - 0.05, -1.0, YS_ARC, arcK);
  const dClerCut = sdPointedOpening2D(abs(zc) - 0.44, y, 0.175, 4.62, 5.36, 1.55);
  const dSpandrel = max(dSpanSlab, max(-dArcadeCut, -dClerCut));
  if (dSpandrel < d) {
    d = dSpandrel;
    m = M_STONE;
  }
  // Glowing cyan clerestory lancet glass recessed cleanly behind the carved clerestory openings
  const dClerGlass = max(max(abs(ax - (NA + 0.16)) - 0.03, dClerCut), zNaveClamp - 0.05);
  if (dClerGlass < d) {
    d = dClerGlass;
    m = M_GLASS;
  }

  // 3. Continuous Outer Side-Aisle Stone Walls with Gothic Pilasters & Tall Glowing Cyan Lancets (x = ±AISLE_X)
  const dAisleSlab = max(AISLE_X - ax, max(-0.5 - z, z - (ZEND + 0.15)));
  const dAisleOpen = sdPointedOpening2D(zc, y, 0.46, 0.92, 3.82, 1.50);
  const dMullion = max(abs(ax - (AISLE_X + 0.04)) - 0.05, max(abs(zc) - 0.042, y - 4.12));
  // Engaged gothic wall pilaster shafts at each bay pier line along the outer aisle wall
  const dAislePilaster = max(len2(ax - AISLE_X, zp) - 0.22, max(-0.2 - z, z - (ZEND + 0.15)));
  const dAisleWall = min(min(max(dAisleSlab, -dAisleOpen), max(dMullion, dAisleOpen)), dAislePilaster);
  if (dAisleWall < d) {
    d = dAisleWall;
    m = M_STONE;
  }
  const dAisleGlass = max(AISLE_X + 0.16 - ax, max(dAisleOpen, max(-0.5 - z, z - (ZEND + 0.15))));
  if (dAisleGlass < d) {
    d = dAisleGlass;
    m = M_GLASS;
  }

  // 4. Pointed Ribbed Gothic Vault (y >= SPRING - 0.35)
  if (y > SPRING - 0.4) {
    const dTrans = max(len2(distPointedArch2D(ax, y - SPRING, NA, VK), zp) - 0.105, zNaveClamp - 0.12);
    if (dTrans < d) {
      d = dTrans;
      m = M_VAULT_RIB;
    }

    const dRidge = max(len2(ax, y - (VAULT_TOP + 0.04)) - 0.075, zNaveClamp - 0.12);
    if (dRidge < d) {
      d = dRidge;
      m = M_VAULT_RIB;
    }

    if (detail) {
      const sDiag = (zc / (BAY * 0.5)) * NA;
      const distOffDiag = abs(ax - abs(sDiag)) * 0.64;
      const diagArch = distPointedArch2D(
        len2(ax * 0.72, zc * (NA / (BAY * 0.5)) * 0.72),
        y - (SPRING + 0.12),
        NA,
        VK,
      );
      const dDiag = max(len2(distOffDiag, diagArch) - 0.068, zNaveClamp - 0.12);
      if (dDiag < d) {
        d = dDiag;
        m = M_VAULT_RIB;
      }
    }

    // Sculpted gilded brass vault bosses at bay centers & pier crowns
    const dBossCenter = max(len3(ax, y - (VAULT_TOP + 0.06), zc) - 0.18, zNaveClamp - 0.2);
    const dBossPier = max(len3(ax, y - (VAULT_TOP + 0.02), zp) - 0.14, zNaveClamp - 0.2);
    const dBoss = min(dBossCenter, dBossPier);
    if (dBoss < d) {
      d = dBoss;
      m = M_ARM_BRASS;
    }

    // Continuous domical stone vault webbing tucked cleanly behind the ribs
    const archY = SPRING + pointedArchH(NA, VK, min(ax, NA - 0.01));
    const domicalLift =
      0.24 * cos((zc / (BAY * 0.5)) * (PI * 0.5)) * cl01(1 - (ax / NA) * (ax / NA));
    const vaultSurfY = archY + domicalLift + 0.16;
    // Also cover the aisle ceiling smoothly outside NA so no sky leaks above aisle walls!
    const aisleRoofY = SPRING - 0.65 - 0.25 * max(0, ax - NA);
    const roofY = ax <= NA + 0.15 ? vaultSurfY : aisleRoofY;
    const dWeb = (roofY - y) * 0.78;
    if (dWeb < d) {
      d = dWeb;
      m = M_STONE;
    }
  } else {
    // Lower bound to vault ceiling so rays step cleanly
    const dRoofHint = SPRING - 0.35 - y;
    if (dRoofHint > 0 && dRoofHint < d) {
      // Only hint when above arcade
      if (ax > NA + 0.25) {
        const aisleRoofY = SPRING - 0.65 - 0.25 * max(0, ax - NA);
        const dAisleRoof = (aisleRoofY - y) * 0.8;
        if (dAisleRoof < d) {
          d = dAisleRoof;
          m = M_STONE;
        }
      }
    }
  }

  // 5. Continuous Apse End Wall with 12-Petal Gothic Rose Window & Triple Pointed Lancets (z = ZEND)
  // Zero discontinuous branches: pure CSG max(wallPlane, -openings) -> 100% razor-sharp!
  const dApsePlane = ZEND - z;
  const rx = x;
  const ry = y - 7.12;
  const rDist = len2(rx, ry);
  const dRoseOpen = rDist - 1.48;
  // Triple pointed apse lancets at x = -1.08, 0, +1.08
  const lanU = ax < 0.54 ? x : ax - 1.08;
  const dApseLanOpen = max(sdPointedOpening2D(lanU, y, 0.31, 1.25, 4.55, 1.52), ax - 1.48);
  const dApseCarve = min(dRoseOpen, dApseLanOpen);
  const dApseSolid = max(dApsePlane, -dApseCarve);
  if (dApseSolid < d) {
    d = dApseSolid;
    m = M_STONE;
  }

  // Rose wheel stone tracery rings + 12 radial spoke mullions right inside the rose opening
  if (z > ZEND - 1.5 && rDist < 1.65) {
    const rAng = atan2(ry, rx);
    const spokeDist = abs(sin(rAng * 6.0)) * rDist;
    const dTracery2D = min(
      min(abs(rDist - 1.46), abs(rDist - 0.94)),
      min(abs(rDist - 0.44), spokeDist),
    ) - 0.052;
    const dTracery = max(max(abs(z - ZEND) - 0.11, dTracery2D), rDist - 1.52);
    if (dTracery < d) {
      d = dTracery;
      m = M_VAULT_RIB;
    }
  }

  // Recessed glowing cyan stained glass plane behind the rose window & triple apse lancets
  const dApseGlass = max(ZEND + 0.18 - z, dApseCarve);
  if (dApseGlass < d) {
    d = dApseGlass;
    m = M_GLASS;
  }

  HIT_MAT = m;
  return d;
}

// Unified scene SDF
function mapScene(x: number, y: number, z: number, detail: boolean): number {
  let d = mapNave(x, y, z, detail);
  let m = HIT_MAT;

  const dArm = mapArmillary(x, y, z, detail);
  if (dArm < d) {
    d = dArm;
    m = HIT_MAT;
  }

  const dCh = mapChains(x, y, z);
  if (dCh < d) {
    d = dCh;
    m = M_CHAIN;
  }

  const dPil = mapPilgrimAndTorch(x, y, z, detail);
  if (dPil < d) {
    d = dPil;
    m = HIT_MAT;
  }

  HIT_MAT = m;
  return d;
}

// Shadow-caster SDF (omits glowing glass and flame so torch light shines freely out of the flame)
function mapShadowCasters(x: number, y: number, z: number): number {
  let d = mapNave(x, y, z, false);
  if (HIT_MAT === M_GLASS) d = 1e5;

  const dArm = mapArmillary(x, y, z, false);
  if (dArm < d) d = dArm;

  const bx = abs(x - PIL_B[0]) - 0.65;
  const by = abs(y - 1.15) - 1.25;
  const bz = abs(z - PIL_B[2]) - 0.65;
  if (bx < 0.25 && by < 0.25 && bz < 0.25) {
    const dx = x - PIL_B[0];
    const dz = z - PIL_B[2];
    const r = len2(dx, dz);
    const bodyR = 0.36 - 0.14 * cl01(y / 1.55);
    const dPilApprox = max(r - bodyR, max(-y, y - 1.94));
    if (dPilApprox < d) d = dPilApprox;
  }
  return d;
}

function calcNormal(x: number, y: number, z: number, eps: number, detail: boolean): V3 {
  const e = eps;
  const dx =
    mapScene(x + e, y - e, z - e, detail) -
    mapScene(x - e, y - e, z + e, detail) -
    mapScene(x - e, y + e, z - e, detail) +
    mapScene(x + e, y + e, z + e, detail);
  const dy =
    -mapScene(x + e, y - e, z - e, detail) -
    mapScene(x - e, y - e, z + e, detail) +
    mapScene(x - e, y + e, z - e, detail) +
    mapScene(x + e, y + e, z + e, detail);
  const dz =
    -mapScene(x + e, y - e, z - e, detail) +
    mapScene(x - e, y - e, z + e, detail) -
    mapScene(x - e, y + e, z - e, detail) +
    mapScene(x + e, y + e, z + e, detail);
  return unit3(dx, dy, dz);
}

interface HitInfo {
  hit: boolean;
  t: number;
  mat: number;
  x: number;
  y: number;
  z: number;
}

function traceScene(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxT: number,
  maxSteps: number,
  allowWater: boolean,
  detail: boolean,
): HitInfo {
  const tWater = allowWater && dy < -1e-4 && oy > 0.001 ? -oy / dy : 1e9;
  const tLimit = min(maxT, tWater);
  let t = 0.06;

  for (let i = 0; i < maxSteps; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = mapScene(px, py, pz, detail);
    if (d < 0.003 + 0.00055 * t) {
      return { hit: true, t, mat: HIT_MAT, x: px, y: py, z: pz };
    }
    t += d * 0.90;
    if (t >= tLimit) break;
  }

  if (allowWater && tWater < maxT && tWater > 0.05) {
    const wx = ox + dx * tWater;
    const wz = oz + dz * tWater;
    if (abs(wx) <= AISLE_X + 0.4 && wz >= -5.5 && wz <= ZEND + 0.5) {
      return { hit: true, t: tWater, mat: M_WATER, x: wx, y: 0, z: wz };
    }
  }
  return { hit: false, t: maxT, mat: M_NONE, x: ox + dx * maxT, y: oy + dy * maxT, z: oz + dz * maxT };
}

function torchShadow(px: number, py: number, pz: number): number {
  const lx = TORCH_LIGHT[0] - px;
  const ly = TORCH_LIGHT[1] - py;
  const lz = TORCH_LIGHT[2] - pz;
  const dist = len3(lx, ly, lz);
  if (dist < 0.25) return 1.0;
  const inv = 1.0 / dist;
  const dx = lx * inv;
  const dy = ly * inv;
  const dz = lz * inv;
  const maxD = dist - 0.34;
  if (maxD <= 0.08) return 1.0;

  let res = 1.0;
  let t = 0.09;
  for (let i = 0; i < 22; i++) {
    const h = mapShadowCasters(px + dx * t, py + dy * t, pz + dz * t);
    if (h < 0.010) return 0.06;
    res = min(res, (4.2 * h) / t);
    t += cl(h, 0.06, 0.44);
    if (t > maxD) break;
  }
  return cl(res, 0.06, 1.0);
}

function calcAO(px: number, py: number, pz: number, n: V3, scale: number): number {
  let occ = 0;
  let w = 0.55;
  for (let i = 1; i <= 3; i++) {
    const h = i * scale;
    const d = mapScene(px + n[0] * h, py + n[1] * h, pz + n[2] * h, false);
    occ += max(0, h - d) * w;
    w *= 0.55;
  }
  return cl01(1.0 - occ * 1.65);
}

// Rippled dark mirror water normal + inlaid brass zodiac compass pattern
function waterNormalAndInlay(wx: number, wz: number, subBass: number): { n: V3; inlay: number; wake: number } {
  const amp = 1.0 + 0.30 * subBass;
  // Concentric boot-wake ripples radiating from the pilgrim's wading boots
  const bdx = wx - PIL_B[0];
  const bdz = wz - PIL_B[2];
  const br = len2(bdx, bdz) + 1e-5;
  const wakeEnv = exp(-br * 0.78) * sstep(0.20, 0.42, br);
  const wakePhase = br * 16.0 - 1.0;
  const wakeSlope = cos(wakePhase) * 0.072 * wakeEnv * amp;
  const wakePeak = powPos(0.5 + 0.5 * sin(wakePhase), 3.0) * wakeEnv;

  // Subtle concentric armillary drip wave + calm obsidian cathedral floor drift ripples
  // Calm enough that reflected armillary rings & golden torch pillar read with crisp clarity!
  const adx = wx - ARM_C[0];
  const adz = wz - ARM_C[2];
  const ar = len2(adx, adz) + 1e-5;
  const dripEnv = exp(-ar * 0.62);
  const dripSlope = cos(ar * 8.5) * 0.015 * dripEnv;

  const driftX = 0.014 * cos(wx * 4.2 + sin(wz * 2.8) * 1.2) + 0.008 * sin(wx * 8.5 - wz * 6.2);
  const driftZ = 0.022 * cos(wz * 8.6 + sin(wx * 2.6) * 1.4) + 0.011 * sin(wz * 13.5 + wx * 4.0);

  const nx = -((bdx / br) * wakeSlope + (adx / ar) * dripSlope + driftX);
  const nz = -((bdz / br) * wakeSlope + (adz / ar) * dripSlope + driftZ);
  const n = unit3(nx, 1.0, nz);

  // Recessed brass zodiac compass inlay beneath the armillary sphere
  const ang = atan2(adz, adx);
  const rOuter = exp(-((ar - 2.18) * (ar - 2.18)) * 950.0);
  const rMid = exp(-((ar - 1.88) * (ar - 1.88)) * 1200.0);
  const rInner = exp(-((ar - 0.62) * (ar - 0.62)) * 1400.0);
  const spoke =
    ar < 2.15 && ar > 0.58 ? exp(-powPos((abs(sin(ang * 6.0)) * ar) / 0.032, 2.0)) * 0.85 : 0;
  const degTicks =
    ar > 1.88 && ar < 2.18 ? exp(-powPos((abs(sin(ang * 18.0)) * ar) / 0.022, 2.0)) * 0.65 : 0;
  const inlay = cl01(max(max(rOuter, rMid), max(rInner, max(spoke, degTicks))));

  return { n, inlay, wake: wakePeak };
}

function armillaryEngraving(x: number, y: number, z: number): number {
  const lx = x - ARM_C[0];
  const ly = y - ARM_C[1];
  const lz = z - ARM_C[2];
  const eu = lx * ARM_ECL_U[0] + ly * ARM_ECL_U[1] + lz * ARM_ECL_U[2];
  const ev = lx * ARM_ECL_V[0] + ly * ARM_ECL_V[1] + lz * ARM_ECL_V[2];
  const eAng = atan2(ev, eu);
  const q1 = lx * ARM_E1[0] + ly * ARM_E1[1] + lz * ARM_E1[2];
  const q2 = lx * ARM_E2[0] + ly * ARM_E2[1] + lz * ARM_E2[2];
  const qAng = atan2(q2, q1);
  const hAng = atan2(lz, lx);

  const majorTick = powPos(cl01(1.0 - abs(sin(eAng * 6.0)) * 14.0), 1.8);
  const degTick = powPos(cl01(1.0 - abs(sin(qAng * 18.0)) * 12.0), 1.8) * 0.72;
  const horTick = powPos(cl01(1.0 - abs(sin(hAng * 12.0)) * 12.0), 1.8) * 0.65;
  return cl01(max(majorTick, max(degTick, horTick)));
}

// ============================================================================
// 4. LIDAR SCAN-LINE SHADER & 3-STAGE TORCH RELIGHT
// ============================================================================
function shadeLiDARSurface(
  hit: HitInfo,
  n: V3,
  rayDir: V3,
  isRefl: boolean,
  audioBody: number,
  audioTransient: number,
): V3 {
  const { x, y, z, t, mat } = hit;

  // Torch Flame: blazing warm amber-to-bone sculptural volumetric core
  if (mat === M_FLAME) {
    const fy = cl01((y - TORCH_CUP[1]) / 0.68);
    const ndv = cl01(-(n[0] * rayDir[0] + n[1] * rayDir[1] + n[2] * rayDir[2]));
    const core = cl01(ndv * 0.85 + (1 - fy) * 0.68);
    const c =
      core > 0.56
        ? mix3(AMBER, BONE, cl01((core - 0.56) / 0.44))
        : mix3(EMBER_DEEP, AMBER, cl01(core / 0.56));
    const gain = (1.35 + 1.85 * core) * (isRefl ? 0.92 : 1.0);
    return [c[0] * gain, c[1] * gain, c[2] * gain];
  }

  // Glowing Stained-Glass Lancets & Apse Rose Window
  if (mat === M_GLASS) {
    const fog = exp(-t * 0.038);
    const dxS = x - S_HEAD[0];
    const dzS = z - S_HEAD[2];
    const hDist = len2(dxS, dzS) + 1e-4;
    const elev = atan2(y - S_HEAD[1], hDist);
    // Smooth elevation scan cadence (no 1px salt-pepper aliasing!)
    const scanBand = 0.50 + 0.50 * powPos(0.5 + 0.5 * cos((elev / 0.022) * TAU), 1.35);

    let lead = 1.0;
    if (z > ZEND - 0.5) {
      const rAng = atan2(y - 7.12, x);
      const pet = floor(((rAng + TAU) % TAU) / (TAU / 12));
      lead = (pet & 1) === 0 ? 1.0 : 0.50;
    } else {
      const pane = 0.74 + 0.26 * sin(y * 7.5) * cos(z * 5.0);
      lead = cl01(pane);
    }
    const baseGlass = mix3(BLUE, CYAN, cl01(lead * 0.90));
    const g = (0.36 + 0.58 * fog) * scanBand * (isRefl ? 0.78 : 1.0);
    return [baseGlass[0] * g, baseGlass[1] * g, baseGlass[2] * g];
  }

  // ---- 3-Stage LiDAR Point-Cloud + 2.5D Torch Relight ----
  const fog = exp(-t * 0.042);
  const ao = isRefl ? 0.80 : calcAO(x, y, z, n, mat === M_PIL_ROBE || mat === M_ARM_BRASS ? 0.07 : 0.16);

  const dxS = x - S_HEAD[0];
  const dzS = z - S_HEAD[2];
  const hDist = len2(dxS, dzS) + 1e-4;
  const elev = atan2(y - S_HEAD[1], hDist);
  const azim = atan2(dxS, dzS);

  const isHero =
    mat === M_ARM_BRASS ||
    mat === M_ARM_CORE ||
    mat === M_CHAIN ||
    mat === M_PIL_ROBE ||
    mat === M_TORCH_METAL;

  // Adaptive LiDAR elevation scan step: keeps scan rows >= 2.2px wide in screen space (zero moire/bleed!)
  // while preserving unmistakable discrete LiDAR elevation bands across every gothic pier & vault!
  const elevStep = isHero ? 0.0155 : 0.0215;
  const elevPhase = (elev / elevStep) * TAU;
  const rowCos = 0.5 + 0.5 * cos(elevPhase);
  const scanRow = isHero ? 0.56 + 0.44 * powPos(rowCos, 1.25) : 0.24 + 0.76 * powPos(rowCos, 1.85);

  // Coherent LiDAR point beading along each elevation scan row (smooth, authentic point-cloud feel!)
  const azFreq = isHero ? 64.0 : 44.0;
  const azPulse = 0.70 + 0.30 * sin(azim * azFreq + floor(elev / elevStep) * 1.85);
  const scanMod = scanRow * azPulse;

  // Dual tilted electric-cyan LiDAR laser sweep planes
  const sl1 = abs(x * SLICE1_N[0] + y * SLICE1_N[1] + z * SLICE1_N[2] - SLICE1_D);
  const sl2 = abs(x * SLICE2_N[0] + y * SLICE2_N[1] + z * SLICE2_N[2] - SLICE2_D);
  const sl = min(sl1, sl2);
  const scanZone = exp(-sl * 1.42) * (1.0 + 0.35 * audioBody);
  const laserLine = sl < 0.078 ? powPos(1.0 - sl / 0.078, 1.75) * (1.0 + 0.42 * audioBody) : 0;

  // View Fresnel rim
  const ndv = cl01(-(n[0] * rayDir[0] + n[1] * rayDir[1] + n[2] * rayDir[2]));
  const rim = powPos(1.0 - ndv, 2.05);

  // Cool LiDAR depth palette ramp: Cyan (#6EF2FF) -> Cobalt (#2E6BD9) -> Deep Navy (#14223D) -> Void (#05070E)
  const depthT = cl01((t - 3.6) / 19.5);
  let coolCol =
    depthT < 0.46
      ? mix3(CYAN, BLUE, depthT / 0.46)
      : mix3(BLUE, NAVY, (depthT - 0.46) / 0.54);

  let matCoolBoost = 1.0;
  let brassTick = 0;
  if (mat === M_ARM_BRASS) {
    brassTick = armillaryEngraving(x, y, z);
    coolCol = mix3(coolCol, CYAN, 0.34 + 0.40 * brassTick);
    matCoolBoost = 1.48 + 0.44 * brassTick * (1.0 + 0.3 * audioTransient);
  } else if (mat === M_ARM_CORE) {
    const coreMer = powPos(cl01(1.0 - abs(sin(atan2(z - ARM_C[2], x - ARM_C[0]) * 6.0)) * 6.5), 1.4);
    coolCol = mix3(NAVY, CYAN, 0.38 + 0.55 * coreMer);
    matCoolBoost = 0.96 + 0.68 * coreMer;
  } else if (mat === M_CHAIN) {
    coolCol = mix3(BLUE, CYAN, 0.50);
    matCoolBoost = 1.32;
  } else if (mat === M_PIL_ROBE) {
    const dxP = x - PIL_B[0];
    const leftSide = sstep(0.14, -0.28, dxP);
    coolCol = mix3(NAVY, CYAN, 0.24 + 0.68 * leftSide);
    matCoolBoost = 0.54 + 0.90 * leftSide;
  } else if (mat === M_TORCH_METAL) {
    matCoolBoost = 0.72;
  } else if (mat === M_VAULT_RIB) {
    // Crisp cool cyan-cobalt silhouette lift on overhead pointed gothic vault ribs & arcade archivolts!
    coolCol = mix3(coolCol, CYAN, 0.28);
    matCoolBoost = y > SPRING - 0.1 ? 1.68 : 1.32;
  } else if (mat === M_PORTAL) {
    matCoolBoost = 0.20;
  } else {
    const isWebbing = y > SPRING + 0.25 && abs(x) < NA - 0.12;
    const isOuterAisle = abs(x) > AISLE_X - 0.45;
    matCoolBoost = isWebbing ? 0.30 : isOuterAisle ? 0.56 : 0.92;
  }

  // ---- True 3D Warm Amber Torch Relighting + Raymarched Shadows ----
  const lx = TORCH_LIGHT[0] - x;
  const ly = TORCH_LIGHT[1] - y;
  const lz = TORCH_LIGHT[2] - z;
  const d2 = lx * lx + ly * ly + lz * lz;
  const dL = sqrt(d2) + 1e-5;
  const ldx = lx / dL;
  const ldy = ly / dL;
  const ldz = lz / dL;

  const ndl = n[0] * ldx + n[1] * ldy + n[2] * ldz;
  const wrap = cl01((ndl + 0.26) / 1.26);
  // Soft knee denominator (+ 1.65) prevents nearby right pier from blowing out to flat white
  // while keeping rich warm amber reach all the way up into the armillary sphere!
  const att = 4.9 / (1.65 + d2 * 0.24);

  let sh = 1.0;
  if (!isRefl && att * wrap > 0.06 && dL < 13.0) {
    sh = torchShadow(x + n[0] * 0.03, y + n[1] * 0.03, z + n[2] * 0.03);
  } else if (isRefl && dL > 10.0) {
    sh = 0.45;
  }

  const hx = ldx - rayDir[0];
  const hy = ldy - rayDir[1];
  const hz = ldz - rayDir[2];
  const hLen = len3(hx, hy, hz) || 1;
  const ndh = cl01((n[0] * hx + n[1] * hy + n[2] * hz) / hLen);

  let warmRaw = att * wrap * sh * (0.46 + 0.54 * ao);
  if (mat === M_ARM_BRASS || mat === M_CHAIN || mat === M_TORCH_METAL) {
    const spec = powPos(ndh, mat === M_ARM_BRASS ? 18.0 : 14.0);
    const rimWarm = rim * cl01(ndl + 0.55) * att * sh * 1.15;
    // Extra warm brass bounce up into the colossal armillary underside so warm/cool contrast sings!
    const armBoost = mat === M_ARM_BRASS ? 1.55 : 1.25;
    warmRaw = warmRaw * armBoost * (1.0 + 0.42 * brassTick) + att * spec * sh * (2.8 + 1.3 * brassTick) + rimWarm;
  } else if (mat === M_ARM_CORE) {
    warmRaw = warmRaw * 1.25 + rim * cl01(ndl + 0.45) * att * sh * 0.75;
  } else if (mat === M_PIL_ROBE) {
    // Rich sculpted warm amber grazing rim light across cowl rim, shoulder mantle & right drapery folds
    const rimWarm = rim * cl01(ndl + 0.42) * att * sh * 1.35;
    warmRaw = warmRaw * 0.78 + rimWarm;
  } else if (mat === M_STONE || mat === M_VAULT_RIB) {
    const wet = exp(-y * 0.65);
    const spec = powPos(ndh, 18.0) * wet * 0.65;
    const isOuterAisle = abs(x) > AISLE_X - 0.45;
    const stoneScale = isOuterAisle ? 0.38 : 0.66;
    const stoneWarm = warmRaw * stoneScale + att * spec * sh * 0.72;
    warmRaw = stoneWarm / (1.0 + stoneWarm * 0.48);
  } else if (mat === M_PORTAL) {
    warmRaw *= 0.10;
  }

  // Threshold low warm spill so cool LiDAR rings stay pure electric cyan/cobalt instead of grey-beige
  const warm = warmRaw > 0.13 ? (warmRaw - 0.13) * 1.14 : 0;
  // Keep stone & brass rich golden amber (#FFB84D) and push bone-white (#FFF6DC) only on true hot peaks
  const warmCol = mix3(AMBER, BONE, cl01((warm - 0.62) / 1.35));

  const coolI =
    (0.055 + 0.34 * scanZone + 0.48 * rim + (isHero ? 0.16 : 0.0)) *
    scanMod *
    matCoolBoost *
    (0.42 + 0.58 * ao) *
    (0.46 + 0.54 * fog);

  const keepCool = 1.0 - min(warm, 1.0) * 0.80;
  const warmScanMod = 0.68 + 0.32 * scanRow;
  const reflScale = isRefl ? 0.86 : 1.0;

  let r = (coolCol[0] * coolI * keepCool + warmCol[0] * warm * warmScanMod) * reflScale;
  let g = (coolCol[1] * coolI * keepCool + warmCol[1] * warm * warmScanMod) * reflScale;
  let b = (coolCol[2] * coolI * keepCool + warmCol[2] * warm * warmScanMod) * reflScale;

  if (laserLine > 0.005) {
    const lg = laserLine * (0.55 + 0.45 * fog) * (mat === M_PORTAL ? 0.25 : 1.12) * reflScale;
    const beamCol = mix3(CYAN, BONE, cl01(lg - 0.78));
    r += beamCol[0] * lg;
    g += beamCol[1] * lg;
    b += beamCol[2] * lg;
  }

  return [r, g, b];
}

// ============================================================================
// 5. GLASS-BOX 4-STAGE PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function baseToneSwatch(mat: number, x: number, y: number, z: number): C3 {
  if (mat === M_ARM_BRASS) return [0xd4, 0xa2, 0x4c];
  if (mat === M_ARM_CORE) return [0x2a, 0x56, 0xa8];
  if (mat === M_CHAIN) return [0x78, 0x86, 0x9c];
  if (mat === M_PIL_ROBE) return [0x1c, 0x2c, 0x4e];
  if (mat === M_TORCH_METAL) return [0x8c, 0x72, 0x54];
  if (mat === M_FLAME) return C_AMBER;
  if (mat === M_GLASS) return C_CYAN;
  if (mat === M_VAULT_RIB) return [0x38, 0x54, 0x86];
  if (mat === M_PORTAL) return [0x10, 0x18, 0x2a];
  if (mat === M_WATER) {
    const { inlay } = waterNormalAndInlay(x, z, 0);
    return inlay > 0.35 ? [0xc8, 0x98, 0x46] : [0x09, 0x10, 0x22];
  }
  return y > SPRING + 0.2 ? [0x16, 0x24, 0x40] : [0x24, 0x3a, 0x62];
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

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const v = -(ry - CY_REF) / FOCAL_REF;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const u = (rx - CX_REF) / FOCAL_REF;
      const dir = unit3(
        u * CAM_RIGHT[0] + v * CAM_UP[0] + CAM_FWD[0],
        u * CAM_RIGHT[1] + v * CAM_UP[1] + CAM_FWD[1],
        u * CAM_RIGHT[2] + v * CAM_UP[2] + CAM_FWD[2],
      );

      const hit = traceScene(CAM[0], CAM[1], CAM[2], dir[0], dir[1], dir[2], 29.0, 74, true, true);
      const o4 = (py * W + px) * 4;

      if (!hit.hit) {
        if (isBase) {
          out[o4] = C_VOID[0];
          out[o4 + 1] = C_VOID[1];
          out[o4 + 2] = C_VOID[2];
        } else if (isNorm) {
          out[o4] = 18;
          out[o4 + 1] = 22;
          out[o4 + 2] = 44;
        } else {
          out[o4] = 24;
          out[o4 + 1] = 28;
          out[o4 + 2] = 38;
        }
        out[o4 + 3] = 255;
        continue;
      }

      let n: V3;
      if (hit.mat === M_WATER) {
        n = waterNormalAndInlay(hit.x, hit.z, 0).n;
      } else {
        const eps =
          hit.mat === M_PIL_ROBE || hit.mat === M_ARM_BRASS || hit.mat === M_CHAIN || hit.mat === M_TORCH_METAL
            ? 0.0045
            : 0.0024 * hit.t + 0.006;
        n = calcNormal(hit.x, hit.y, hit.z, eps, true);
      }

      if (isBase) {
        const sw = baseToneSwatch(hit.mat, hit.x, hit.y, hit.z);
        const ndv = cl01(-(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]));
        const edge = 0.78 + 0.22 * ndv;
        const depthFade = 0.52 + 0.48 * exp(-hit.t * 0.036);
        out[o4] = cl(Math.round(sw[0] * edge * depthFade), 0, 255);
        out[o4 + 1] = cl(Math.round(sw[1] * edge * depthFade), 0, 255);
        out[o4 + 2] = cl(Math.round(sw[2] * edge * depthFade), 0, 255);
      } else if (isNorm) {
        const ao =
          hit.mat === M_WATER ? 0.85 : calcAO(hit.x, hit.y, hit.z, n, hit.mat === M_PIL_ROBE ? 0.07 : 0.16);
        const sh =
          hit.mat === M_FLAME || hit.mat === M_GLASS
            ? 1.0
            : torchShadow(hit.x + n[0] * 0.03, hit.y + n[1] * 0.03, hit.z + n[2] * 0.03);
        const mod = 0.52 + 0.48 * ao * (0.42 + 0.58 * sh);
        out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * mod * 255), 0, 255);
      } else {
        // 'geometry': Studio monochrome sculpted clay maquette
        const keyDir = unit3(0.45, 0.72, -0.52);
        const fillDir = unit3(-0.62, 0.32, 0.71);
        const ndl = cl01(n[0] * keyDir[0] + n[1] * keyDir[1] + n[2] * keyDir[2]);
        const ndf = cl01(n[0] * fillDir[0] + n[1] * fillDir[1] + n[2] * fillDir[2]);
        const ndv = cl01(-(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]));
        const ao =
          hit.mat === M_WATER ? 0.88 : calcAO(hit.x, hit.y, hit.z, n, hit.mat === M_PIL_ROBE ? 0.07 : 0.16);
        const rim = powPos(1.0 - ndv, 2.2);
        const clayBase =
          hit.mat === M_ARM_BRASS || hit.mat === M_FLAME
            ? 0.90
            : hit.mat === M_PIL_ROBE || hit.mat === M_CHAIN || hit.mat === M_ARM_CORE || hit.mat === M_TORCH_METAL
              ? 0.82
              : hit.mat === M_VAULT_RIB
                ? 0.76
                : hit.mat === M_WATER
                  ? 0.42
                  : hit.mat === M_PORTAL
                    ? 0.36
                    : 0.64;
        const depthFade = 0.42 + 0.58 * exp(-hit.t * 0.032);
        let lum =
          clayBase *
          (0.18 + 0.64 * ndl + 0.18 * ndf + 0.08 * (0.5 + 0.5 * n[1])) *
          (0.42 + 0.58 * ao) *
          depthFade;
        lum += rim * (hit.mat === M_ARM_BRASS || hit.mat === M_PIL_ROBE || hit.mat === M_VAULT_RIB ? 0.24 : 0.10);
        if (hit.mat === M_ARM_BRASS) {
          lum += armillaryEngraving(hit.x, hit.y, hit.z) * 0.14;
        } else if (hit.mat === M_WATER) {
          const { inlay, wake } = waterNormalAndInlay(hit.x, hit.z, 0);
          lum += inlay * 0.28 + wake * 0.16;
        }
        out[o4] = cl(Math.round(lum * 0.93 * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(lum * 0.97 * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(lum * 1.04 * 255), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 6. FULL V14 PRINT RENDERER: 3D G-BUFFER + MIRROR REFLECTIONS + LIDAR SPLATS
// ============================================================================
function renderE25(W: number, H: number, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const audioBody = cl01(opts.audioEnergy?.body ?? 0);
  const audioTransient = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const pxScale = 1.0 / max(1e-4, view.s);

  const N = W * H;
  const hdr = new Float32Array(N * 3);
  const depthBuf = new Float32Array(N).fill(1e6);

  const torchVec: V3 = [TORCH_LIGHT[0] - CAM[0], TORCH_LIGHT[1] - CAM[1], TORCH_LIGHT[2] - CAM[2]];
  const torchDist2 = torchVec[0] * torchVec[0] + torchVec[1] * torchVec[1] + torchVec[2] * torchVec[2];
  const torchReflVec: V3 = [
    TORCH_LIGHT[0] - CAM[0],
    -TORCH_LIGHT[1] - CAM[1],
    TORCH_LIGHT[2] - CAM[2],
  ];
  const torchReflDist2 =
    torchReflVec[0] * torchReflVec[0] +
    torchReflVec[1] * torchReflVec[1] +
    torchReflVec[2] * torchReflVec[2];

  // ---- PASS 1: 3D RAYMARCHED LIDAR G-BUFFER + PHYSICALLY TRACED RIPPLED WATER REFLECTIONS ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const v = -(ry - CY_REF) / FOCAL_REF;
    const rowOff = py * W;

    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const u = (rx - CX_REF) / FOCAL_REF;
      const dir = unit3(
        u * CAM_RIGHT[0] + v * CAM_UP[0] + CAM_FWD[0],
        u * CAM_RIGHT[1] + v * CAM_UP[1] + CAM_FWD[1],
        u * CAM_RIGHT[2] + v * CAM_UP[2] + CAM_FWD[2],
      );

      const hit = traceScene(CAM[0], CAM[1], CAM[2], dir[0], dir[1], dir[2], 29.0, 76, true, true);
      const k = rowOff + px;
      const o3 = k * 3;
      depthBuf[k] = hit.t;

      // Pitch-black #05070E void with a whisper of deep navy down the central vault axis
      const ux = (rx - CX_REF) / (REF_W * 0.5);
      const voidGrad = cl01(1.0 - ry / REF_H) * exp(-ux * ux * 2.5) * 0.08;
      let r = VOID[0] + (NAVY[0] - VOID[0]) * voidGrad;
      let g = VOID[1] + (NAVY[1] - VOID[1]) * voidGrad;
      let b = VOID[2] + (NAVY[2] - VOID[2]) * voidGrad;

      if (hit.hit) {
        if (hit.mat === M_WATER) {
          // Physically grounded rippled obsidian black-water mirror at y = 0
          const { n: nw, inlay, wake } = waterNormalAndInlay(hit.x, hit.z, subBass);
          const ndv = cl01(-(nw[0] * dir[0] + nw[1] * dir[1] + nw[2] * dir[2]));
          const fresnel = 0.34 + 0.66 * powPos(1.0 - ndv, 2.6);

          // Trace TRUE 3D reflected ray into the vaulted nave, armillary sphere, pilgrim & torch!
          const dot2 = 2.0 * (dir[0] * nw[0] + dir[1] * nw[1] + dir[2] * nw[2]);
          const rdx = dir[0] - dot2 * nw[0];
          const rdy = max(0.008, dir[1] - dot2 * nw[1]);
          const rdz = dir[2] - dot2 * nw[2];
          const rDir = unit3(rdx, rdy, rdz);

          const rHit = traceScene(hit.x, 0.02, hit.z, rDir[0], rDir[1], rDir[2], 24.0, 48, false, false);
          if (rHit.hit) {
            const rEps =
              rHit.mat === M_ARM_BRASS || rHit.mat === M_PIL_ROBE ? 0.008 : 0.004 * rHit.t + 0.01;
            const rN = calcNormal(rHit.x, rHit.y, rHit.z, rEps, false);
            const rCol = shadeLiDARSurface(rHit, rN, rDir, true, audioBody, audioTransient);
            const reflFade = fresnel * exp(-rHit.t * 0.046) * 0.96;
            r += rCol[0] * reflFade;
            g += rCol[1] * reflFade;
            b += rCol[2] * reflFade;
          }

          // Delicate, broken concentric LiDAR floor scanner arcs (subtle whisper, not thick stripes!)
          const fdx = hit.x - SF_HEAD[0];
          const fdz = hit.z - SF_HEAD[2];
          const fDist = len2(fdx, fdz) + 1e-4;
          const fElev = atan2(SF_HEAD[1], fDist);
          const fAz = atan2(fdx, fdz);
          const ringBreak = 0.35 + 0.65 * powPos(0.5 + 0.5 * sin(fAz * 26.0 + floor(fElev / 0.028) * 2.1), 1.6);
          const ringWave = powPos(0.5 + 0.5 * cos((fElev / 0.028) * TAU), 12.0) * ringBreak;
          const ringFog = exp(-hit.t * 0.062);
          const tDepth = cl01((hit.t - 3.2) / 17.5);
          const ringCol =
            tDepth < 0.45 ? mix3(CYAN, BLUE, tDepth / 0.45) : mix3(BLUE, NAVY, (tDepth - 0.45) / 0.55);

          // Torch shadow & golden relight on water ripples, boot wakes & recessed zodiac brass inlay
          const lx = TORCH_LIGHT[0] - hit.x;
          const ly = TORCH_LIGHT[1];
          const lz = TORCH_LIGHT[2] - hit.z;
          const ld2 = lx * lx + ly * ly + lz * lz;
          const lDist = sqrt(ld2) + 1e-5;
          const wAtt = 4.4 / (1.4 + ld2 * 0.34);
          const wSh = lDist < 10.5 ? torchShadow(hit.x, 0.04, hit.z) : 0.45;

          const hx = lx / lDist - dir[0];
          const hy = ly / lDist - dir[1];
          const hz = lz / lDist - dir[2];
          const hL = len3(hx, hy, hz) || 1;
          const wSpec = powPos(cl01((nw[0] * hx + nw[1] * hy + nw[2] * hz) / hL), 48.0) * wSh;
          const tr0 =
            torchReflVec[0] * dir[0] + torchReflVec[1] * dir[1] + torchReflVec[2] * dir[2];
          const hr2 = max(0, torchReflDist2 - tr0 * tr0);
          const shimmerRip = 0.56 + 0.44 * sin(hit.z * 14.5 + sin(hit.x * 3.6) * 1.8);
          const colGlow = exp(-hr2 * 4.2) * 0.42 * shimmerRip * wSh;

          const ringEnergy = ringWave * 0.085 * ringFog;
          const wakeEnergy = wake * (0.24 + 0.42 * wAtt * wSh);
          const inlayCool = inlay * 0.24 * ringFog;
          const inlayWarm = inlay * wAtt * wSh * 0.62;
          const warmWater =
            (wSpec * 2.2 * wAtt + colGlow + wake * wAtt * wSh * 0.42 + inlayWarm) * (1.0 + 0.22 * subBass);
          const wc = mix3(AMBER, BONE, cl01((warmWater - 0.44) / 1.05));

          r += ringCol[0] * (ringEnergy + wakeEnergy * 0.44 + inlayCool) + wc[0] * warmWater;
          g += ringCol[1] * (ringEnergy + wakeEnergy * 0.44 + inlayCool) + wc[1] * warmWater * 0.90;
          b += ringCol[2] * (ringEnergy + wakeEnergy * 0.44 + inlayCool) + wc[2] * warmWater * 0.64;
        } else {
          const eps =
            hit.mat === M_PIL_ROBE || hit.mat === M_ARM_BRASS || hit.mat === M_CHAIN || hit.mat === M_TORCH_METAL
              ? 0.0042
              : 0.0024 * hit.t + 0.006;
          const n = calcNormal(hit.x, hit.y, hit.z, eps, true);
          const col = shadeLiDARSurface(hit, n, dir, false, audioBody, audioTransient);
          r = max(r, col[0]);
          g = max(g, col[1]);
          b = max(b, col[2]);
        }
      }

      // ---- Tight Occlusion-Aware Volumetric Torch In-Scatter ----
      const t0 = torchVec[0] * dir[0] + torchVec[1] * dir[1] + torchVec[2] * dir[2];
      if (t0 > 0) {
        const h2 = max(0, torchDist2 - t0 * t0);
        const kS = 1.65;
        const bVal = sqrt(h2 + 1.0 / kS);
        const maxRayT = min(26.0, hit.t + 0.25);
        const scatterInt = (atan2(maxRayT - t0, bVal) - atan2(-t0, bVal)) / (kS * bVal);
        const reachesTorch = hit.t + 0.55 >= t0 ? 1.0 : 0.20;
        const halo = exp(-h2 * 10.2) * 0.68 * reachesTorch;
        const volI = (max(0, scatterInt) * 0.078 + halo) * (1.0 + 0.26 * subBass);
        if (volI > 0.002) {
          const vc = mix3(AMBER, BONE, cl01((volI - 0.36) / 0.88));
          r += vc[0] * volI;
          g += vc[1] * volI * 0.89;
          b += vc[2] * volI * 0.64;
        }
      }

      hdr[o3] = r;
      hdr[o3 + 1] = g;
      hdr[o3 + 2] = b;
    }
  }

  // ---- PASS 2: DEPTH-TESTED 3D LIDAR POINT-CLOUD SPLATS, DISSOLVING WISPS & EMBERS ----
  const projAndSplat = (
    wx: number,
    wy: number,
    wz: number,
    cr: number,
    cg: number,
    cb: number,
    worldRadius: number,
    dashStretch: number,
    depthBias: number,
  ): void => {
    const dx = wx - CAM[0];
    const dy = wy - CAM[1];
    const dz = wz - CAM[2];
    const zCam = dx * CAM_FWD[0] + dy * CAM_FWD[1] + dz * CAM_FWD[2];
    if (zCam < 0.8 || zCam > 28.0) return;
    const xCam = dx * CAM_RIGHT[0] + dy * CAM_RIGHT[1] + dz * CAM_RIGHT[2];
    const yCam = dx * CAM_UP[0] + dy * CAM_UP[1] + dz * CAM_UP[2];

    const rx = CX_REF + (FOCAL_REF * xCam) / zCam;
    const ry = CY_REF - (FOCAL_REF * yCam) / zCam;
    const sx = (rx - view.ox) / view.s;
    const sy = (ry - view.oy) / view.s;
    if (sx < -4 || sx >= W + 4 || sy < -4 || sy >= H + 4) return;

    const cxI = cl(Math.round(sx), 0, W - 1);
    const cyI = cl(Math.round(sy), 0, H - 1);
    const rayDist = len3(dx, dy, dz);
    if (rayDist > depthBuf[cyI * W + cxI] + depthBias) return;

    const rPx = cl((worldRadius * FOCAL_REF * pxScale) / zCam, 1.3 * pxScale, 2.5 * pxScale);
    const rxPx = rPx * dashStretch;
    const ryPx = rPx;
    const x0 = max(0, floor(sx - rxPx - 1));
    const x1 = min(W - 1, ceil(sx + rxPx + 1));
    const y0 = max(0, floor(sy - ryPx - 1));
    const y1 = min(H - 1, ceil(sy + ryPx + 1));
    const invRx2 = 1.0 / (rxPx * rxPx + 1e-4);
    const invRy2 = 1.0 / (ryPx * ryPx + 1e-4);

    for (let y = y0; y <= y1; y++) {
      const dyP = y + 0.5 - sy;
      const dy2 = dyP * dyP * invRy2;
      if (dy2 > 2.4) continue;
      const rOff = y * W;
      for (let x = x0; x <= x1; x++) {
        const dxP = x + 0.5 - sx;
        const d2 = dxP * dxP * invRx2 + dy2;
        if (d2 > 2.4) continue;
        const w = exp(-d2 * 1.35);
        const o3 = (rOff + x) * 3;
        hdr[o3] += cr * w;
        hdr[o3 + 1] += cg * w;
        hdr[o3 + 2] += cb * w;
      }
    }
  };

  const rng = new Xoshiro128(0xe25141);
  const R = (): number => rng.nextFloat();

  // 2a. Pilgrim Left-Edge Dissolving LiDAR Scan-Noise Wisps
  // Delicate, tapered, curved ribbons peeling organically off the pilgrim's left shoulder, hood & cloak hem
  for (let i = 0; i < 310; i++) {
    const h = R();
    const y = 0.14 + h * 1.72;
    // Taper drift smoothly so top/bottom curve naturally like smoke/scan-stream (never a square block!)
    const vertEnv = sin(PI * cl01((y - 0.08) / 1.82));
    const drift = powPos(R(), 1.9) * (1.85 * (0.35 + 0.65 * vertEnv)) + 0.04;
    const baseRad = 0.36 - 0.14 * cl01(y / 1.55);
    const ySnap = Math.round(y / 0.068) * 0.068 + (R() - 0.5) * 0.015;
    const swirl = 0.12 * sin(y * 3.8 + drift * 2.4);
    const wx = PIL_B[0] - baseRad * 0.82 - drift * 0.96;
    const wy = ySnap + drift * (0.22 + 0.18 * vertEnv) + swirl * 0.35;
    const wz = PIL_B[2] + (R() - 0.5) * 0.32 - drift * 0.25;
    const fade = exp(-drift * 1.15) * (0.45 + 0.55 * R()) * (0.45 + 0.55 * vertEnv);
    const col = drift < 0.48 ? mix3(CYAN, BLUE, drift / 0.48) : mix3(BLUE, NAVY, cl01((drift - 0.48) / 1.3));
    const gain = 0.42 * fade;
    projAndSplat(wx, wy, wz, col[0] * gain, col[1] * gain, col[2] * gain, 0.028, 1.85, 0.32);
  }

  // 2b. Delicate Concentric LiDAR Floor Scanner Nodes + Crisp Boot-Wake Ripple Crests
  for (let ringIdx = 0; ringIdx < 16; ringIdx++) {
    const elev = 0.075 + ringIdx * 0.036;
    const rRing = (SF_HEAD[1] * cos(elev)) / sin(elev);
    const pts = min(130, max(40, floor(rRing * 15)));
    for (let j = 0; j < pts; j++) {
      const ph = ((j + R() * 0.35) / pts) * TAU;
      const wx = SF_HEAD[0] + rRing * cos(ph);
      const wz = SF_HEAD[2] + rRing * sin(ph);
      if (abs(wx) > AISLE_X - 0.2 || wz < -4.2 || wz > ZEND - 0.4) continue;
      if (R() > 0.38) continue;
      const dT = len2(wx - TORCH_LIGHT[0], wz - TORCH_LIGHT[2]);
      const warmMix = exp(-dT * dT * 0.24);
      const c = mix3(mix3(BLUE, CYAN, 0.68), AMBER, warmMix * 0.80);
      const g = (0.22 + 0.26 * exp(-rRing * 0.08)) * (0.65 + 0.35 * R());
      projAndSplat(wx, 0.015, wz, c[0] * g, c[1] * g, c[2] * g, 0.025, 2.0, 0.22);
    }
  }

  // Concentric boot-wake bright crests around the pilgrim's wading hem
  for (const wr of [0.46, 0.76, 1.10, 1.48, 1.88]) {
    const pts = floor(wr * 52);
    for (let j = 0; j < pts; j++) {
      const a = ((j + R() * 0.25) / pts) * TAU;
      if (sin(a * 3.0 + wr * 4.5) < -0.35) continue;
      const wx = PIL_B[0] + cos(a) * wr;
      const wz = PIL_B[2] + sin(a) * wr * 0.92;
      const warm = cl01(1.0 - wr * 0.44);
      const c = mix3(CYAN, AMBER, warm * 0.78);
      const g = (0.44 - wr * 0.13) * (0.7 + 0.3 * R());
      projAndSplat(wx, 0.02, wz, c[0] * g, c[1] * g, c[2] * g, 0.025, 1.9, 0.24);
    }
  }

  // 2c. Depth-Tested Armillary Sphere Point-Cloud Rim & Engraved Degree-Tick Glints
  for (let i = 0; i < 420; i++) {
    const a = R() * TAU;
    const bandSel = i % 3;
    let ux: number;
    let uy: number;
    let uz: number;
    let rad: number;
    if (bandSel === 0) {
      ux = ARM_ECL_U[0] * cos(a) + ARM_ECL_V[0] * sin(a);
      uy = ARM_ECL_U[1] * cos(a) + ARM_ECL_V[1] * sin(a);
      uz = ARM_ECL_U[2] * cos(a) + ARM_ECL_V[2] * sin(a);
      rad = ARM_R * 1.005;
    } else if (bandSel === 1) {
      const mV = cross(ARM_E1, ARM_AX);
      ux = ARM_AX[0] * cos(a) + mV[0] * sin(a);
      uy = ARM_AX[1] * cos(a) + mV[1] * sin(a);
      uz = ARM_AX[2] * cos(a) + mV[2] * sin(a);
      rad = ARM_R * 1.145;
    } else {
      ux = cos(a);
      uy = 0;
      uz = sin(a);
      rad = ARM_R * 1.185;
    }
    const wx = ARM_C[0] + ux * rad;
    const wy = ARM_C[1] + uy * rad;
    const wz = ARM_C[2] + uz * rad;
    const dToT = len3(TORCH_LIGHT[0] - wx, TORCH_LIGHT[1] - wy, TORCH_LIGHT[2] - wz);
    const warmW = exp(-dToT * dToT * 0.12);
    const c = mix3(CYAN, mix3(AMBER, BONE, 0.42), warmW);
    const g = (0.34 + 0.56 * warmW) * (0.65 + 0.35 * R());
    projAndSplat(wx, wy, wz, c[0] * g, c[1] * g, c[2] * g, 0.028, 1.4, 0.14);
  }

  // 2d. Depth-Tested Architectural Point-Cloud Returns on Piers, Pointed Vault Ribs & Chains
  // Reinforces the unmistakable spatial LiDAR point-cloud feel while staying 100% depth-occluded!
  for (let bay = 0; bay <= 4; bay++) {
    const bz = bay * BAY;
    const bayFog = exp(-max(0, bz - CAM[2]) * 0.055);
    // Pointed transverse vault rib point-cloud beads arcing across the dark ceiling
    for (let k = 0; k < 44; k++) {
      const s = ((k + 0.5) / 44) * 2 - 1;
      const wx = s * NA;
      const wy = SPRING + pointedArchH(NA, VK, wx);
      const wz = bz + (R() - 0.5) * 0.12;
      const c = mix3(BLUE, CYAN, 0.45 + 0.45 * (1 - abs(s)));
      const g = (0.28 + 0.24 * R()) * bayFog;
      projAndSplat(wx, wy, wz, c[0] * g, c[1] * g, c[2] * g, 0.028, 1.5, 0.22);
    }
    // Clustered pier colonnette elevation scan beads (front-facing side of piers)
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 28; k++) {
        const wy = 0.45 + R() * (SPRING - 0.55);
        const ang = (R() - 0.5) * PI * 1.15 - PI * 0.5; // front hemisphere facing camera
        const pr = 0.34;
        const wx = sx * NA + cos(ang) * pr;
        const wz = bz + sin(ang) * pr;
        const dT = len3(TORCH_LIGHT[0] - wx, TORCH_LIGHT[1] - wy, TORCH_LIGHT[2] - wz);
        const warmM = exp(-dT * dT * 0.16);
        const c = mix3(mix3(BLUE, CYAN, 0.68), AMBER, warmM * 0.85);
        const g = (0.24 + 0.34 * warmM) * bayFog * (0.65 + 0.35 * R());
        projAndSplat(wx, wy, wz, c[0] * g, c[1] * g, c[2] * g, 0.026, 1.75, 0.18);
      }
    }
  }

  // 2e. Dual LiDAR Laser Sweep Plane Dust Motes + Rising Torch Sparks & Embers
  for (let i = 0; i < 220; i++) {
    const isSlice1 = (i & 1) === 0;
    const wx = (R() * 2 - 1) * (NA + 1.1);
    const wz = -0.2 + R() * 14.5;
    const sn = isSlice1 ? SLICE1_N : SLICE2_N;
    const sd = isSlice1 ? SLICE1_D : SLICE2_D;
    const wy = (sd - wx * sn[0] - wz * sn[2]) / sn[1] + (R() - 0.5) * 0.08;
    if (wy < 0.25 || wy > VAULT_TOP - 0.3) continue;
    const g = (0.24 + 0.38 * R()) * exp(-wz * 0.07) * (1.0 + 0.35 * audioBody);
    projAndSplat(wx, wy, wz, CYAN[0] * g, CYAN[1] * g, CYAN[2] * g, 0.026, 1.85, 0.16);
  }

  for (let i = 0; i < 155; i++) {
    const u = R();
    const h = u * u * 4.6;
    const wx = TORCH_LIGHT[0] - 0.18 * h + 0.26 * sin(h * 2.4 + i * 0.9);
    const wy = TORCH_LIGHT[1] + 0.18 + h;
    const wz = TORCH_LIGHT[2] + 0.22 * cos(h * 1.9 + i * 0.65);
    const g = (1.0 - u) * (0.78 + 0.58 * R()) * (1.0 + 0.35 * subBass);
    const c = mix3(AMBER, BONE, cl01((1.0 - u) * 0.70));
    projAndSplat(wx, wy, wz, c[0] * g, c[1] * g, c[2] * g, 0.025, 1.25, 0.20);
    if (wy < 3.6 && R() < 0.45) {
      projAndSplat(wx + 0.05 * sin(h * 6.0), -wy, wz, c[0] * g * 0.38, c[1] * g * 0.38, c[2] * g * 0.38, 0.028, 1.4, 100.0);
    }
  }

  // ---- PASS 3: TASTEFUL HORIZONTAL LIDAR SCAN-TEAR BANDS ----
  const tears: readonly [number, number, number][] = [
    [0.275, 0.0085, 3.0 * pxScale * (1.0 + 0.55 * audioTransient)],
    [0.575, 0.0105, -3.6 * pxScale * (1.0 + 0.55 * audioTransient)],
    [0.835, 0.0065, 2.4 * pxScale * (1.0 + 0.55 * audioTransient)],
  ];
  const torn = new Float32Array(hdr.length);
  torn.set(hdr);
  for (const [ty, th, shift] of tears) {
    const yMid = ty * H;
    const halfH = max(1, Math.round(th * H));
    const y0 = max(0, floor(yMid - halfH));
    const y1 = min(H - 1, ceil(yMid + halfH));
    for (let y = y0; y <= y1; y++) {
      const env = cos(((y - yMid) / (halfH + 0.5)) * (PI * 0.5));
      if (env <= 0) continue;
      const dx = Math.round(shift * env);
      const rOff = y * W;
      for (let x = 0; x < W; x++) {
        const sx = cl(x - dx, 0, W - 1);
        const s3 = (rOff + sx) * 3;
        const d3 = (rOff + x) * 3;
        const sxB = cl(x - Math.round(dx * 1.32), 0, W - 1);
        const sb3 = (rOff + sxB) * 3;
        torn[d3] = mix(hdr[d3], hdr[s3], env * 0.80);
        torn[d3 + 1] = mix(hdr[d3 + 1], hdr[s3 + 1], env * 0.84);
        torn[d3 + 2] = mix(hdr[d3 + 2], hdr[sb3 + 2], env * 0.88);
      }
    }
  }

  // ---- PASS 4: CRISP SEPARABLE BRIGHT-PASS BLOOM ----
  const bloom = new Float32Array(N * 3);
  const tmp = new Float32Array(N * 3);
  for (let i = 0; i < bloom.length; i++) {
    bloom[i] = max(0, torn[i] - 0.54);
  }
  const bRad = max(1, Math.round(3.5 * pxScale));
  const invWin = 1.0 / (2 * bRad + 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) {
      const rOff = y * W;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -bRad; k <= bRad; k++) {
        const xk = cl(k, 0, W - 1);
        const o3 = (rOff + xk) * 3;
        sr += bloom[o3];
        sg += bloom[o3 + 1];
        sb += bloom[o3 + 2];
      }
      for (let x = 0; x < W; x++) {
        const o3 = (rOff + x) * 3;
        tmp[o3] = sr * invWin;
        tmp[o3 + 1] = sg * invWin;
        tmp[o3 + 2] = sb * invWin;
        const xSub = cl(x - bRad, 0, W - 1);
        const xAdd = cl(x + bRad + 1, 0, W - 1);
        const oSub = (rOff + xSub) * 3;
        const oAdd = (rOff + xAdd) * 3;
        sr += bloom[oAdd] - bloom[oSub];
        sg += bloom[oAdd + 1] - bloom[oSub + 1];
        sb += bloom[oAdd + 2] - bloom[oSub + 2];
      }
    }
    for (let x = 0; x < W; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -bRad; k <= bRad; k++) {
        const yk = cl(k, 0, H - 1);
        const o3 = (yk * W + x) * 3;
        sr += tmp[o3];
        sg += tmp[o3 + 1];
        sb += tmp[o3 + 2];
      }
      for (let y = 0; y < H; y++) {
        const o3 = (y * W + x) * 3;
        bloom[o3] = sr * invWin;
        bloom[o3 + 1] = sg * invWin;
        bloom[o3 + 2] = sb * invWin;
        const ySub = cl(y - bRad, 0, H - 1);
        const yAdd = cl(y + bRad + 1, 0, H - 1);
        const oSub = (ySub * W + x) * 3;
        const oAdd = (yAdd * W + x) * 3;
        sr += tmp[oAdd] - tmp[oSub];
        sg += tmp[oAdd + 1] - tmp[oSub + 1];
        sb += tmp[oAdd + 2] - tmp[oSub + 2];
      }
    }
  }

  // ---- PASS 5: FILMIC TONE MAP, VOID PRESERVATION, VIGNETTE & ORDERED DITHER ----
  const out = new Uint8Array(N * 4);
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const hcx = W * 0.5;
  const hcy = H * 0.5;

  for (let y = 0; y < H; y++) {
    const uy = (y - hcy) / max(1, hcy);
    const uy2 = uy * uy;
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const ux = (x - hcx) / max(1, hcx);
      const vig = 1.0 - 0.34 * cl01((ux * ux + uy2) * 0.56);
      const k = rowOff + x;
      const o3 = k * 3;
      const o4 = k * 4;
      const dither = (bayer[(y & 3) * 4 + (x & 3)] / 16.0 - 0.5) * (1.0 / 255.0);

      for (let ch = 0; ch < 3; ch++) {
        let c = (torn[o3 + ch] + bloom[o3 + ch] * 0.84) * vig;
        c = 1.0 - exp(-1.26 * max(0, c));
        c = max(VOID[ch] * 0.96, c + dither);
        out[o4 + ch] = cl(Math.round(c * 255), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 6: RESTRAINED LIDAR ELEVATION RULER & ATELIER CORNER CHROME (`hud !== false`) ----
  if (showHud) {
    const blendPx = (x: number, y: number, c: C3, a: number): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = cl(Math.round(mix(out[o], c[0], a)), 0, 255);
      out[o + 1] = cl(Math.round(mix(out[o + 1], c[1], a)), 0, 255);
      out[o + 2] = cl(Math.round(mix(out[o + 2], c[2], a)), 0, 255);
    };

    const rX = max(3, Math.round(W * 0.008));
    const rY0 = Math.round(H * 0.075);
    const rY1 = Math.round(H * 0.925);
    const majorStep = max(8, Math.round(14 * pxScale));
    const minorStep = max(3, Math.round(4.6 * pxScale));
    for (let y = rY0; y <= rY1; y++) {
      blendPx(rX, y, C_CYAN, 0.44);
      const rel = y - rY0;
      if (rel % majorStep === 0) {
        const len = max(4, Math.round(5.5 * pxScale));
        for (let k = 1; k <= len; k++) blendPx(rX + k, y, C_CYAN, 0.54);
      } else if (rel % minorStep === 0) {
        const len = max(2, Math.round(2.6 * pxScale));
        for (let k = 1; k <= len; k++) blendPx(rX + k, y, C_CYAN, 0.36);
      }
    }

    const mX = max(10, Math.round(W * 0.025));
    const mY = max(8, Math.round(H * 0.026));
    const tick = max(6, Math.round(min(W, H) * 0.024));
    for (let k = 0; k < tick; k++) {
      blendPx(mX + k, mY, C_CYAN, 0.48);
      blendPx(mX, mY + k, C_CYAN, 0.48);
      blendPx(W - 1 - mX - k, mY, C_CYAN, 0.48);
      blendPx(W - 1 - mX, mY + k, C_CYAN, 0.48);
      blendPx(mX + k, H - 1 - mY, C_CYAN, 0.36);
      blendPx(mX, H - 1 - mY - k, C_CYAN, 0.36);
      blendPx(W - 1 - mX - k, H - 1 - mY, C_CYAN, 0.36);
      blendPx(W - 1 - mX, H - 1 - mY - k, C_CYAN, 0.36);
    }

    const capPx = max(5.5, min(9.5, H * 0.020));
    const slugX = mX + tick + 5;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 148 < W) {
      drawGroteskTextRgba(
        out,
        W,
        H,
        slugX,
        slugY,
        'E25 // HOLOGRAM-PARALLAX',
        [C_BONE[0], C_BONE[1], C_BONE[2]],
        {
          capHeightPx: capPx,
          weight: 0.14,
          trackingFrac: 0.13,
        },
      );
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 3.0); x++) {
        blendPx(x, ruleY, C_AMBER, 0.85);
      }
    }

    const chipW = max(5, Math.round(min(W, H) * 0.016));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - PAL_HUD.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 150) {
      for (let sIdx = 0; sIdx < PAL_HUD.length; sIdx++) {
        const col = PAL_HUD[sIdx];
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
  code: 'E25',
  id: 'pointcloud_depth_relight',
  title: 'Point-Cloud & 2.5D Torch Relight',
  subject:
    'Vigil of the Orrery Nave: a sculpted 3D hooded pilgrim half dissolving into drifting cyan LiDAR scan noise stands in shallow dark mirror water raising a wrought-iron brazier torch with blazing amber flame beneath a colossal chained gothic brass armillary sphere inside a six-bay pointed-arch vaulted nave with clustered compound piers, ribbed vaults, clerestory and aisle lancets, apse rose window, recessed floor zodiac inlay, concentric scanner and boot-wake ripples, dual tilted laser sweep planes, scan-tear bands, and true 3D warm amber torch relighting with rippled black-water reflections',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array =>
    renderE25(width, height, opts),
};
