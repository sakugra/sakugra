// F26 Acidwave Liquid Mercury & Rave Grid (v14 Visual Art Overhaul).
// Preserves the raw Acidwave liquid-mercury chrome and rave-grid soul in the canonical F26 palette
// (#05050A deep obsidian, #0A0614 dark violet-black void, #262B3A steel valley, #7F88A0 mid chrome,
// #D4DBEA bright silver shoulder, #FFFFFF specular glint, #B8FF2C acid-lime accent, and #FF2BD6
// hot-magenta secondary rim/rule accent), rebuilt through the full v14 deterministic 3D stack:
//   - Hero 3D Multi-Lobe Smooth-Union Liquid Mercury Cluster: asymmetric zero-gravity mercury mass
//     with sculpted central fluid heart, rising upper-right crown surge, upper-left saddle crest,
//     sweeping forward lower-left arm, curved lower-right tendril, hanging pendent gravity teardrop,
//     and subtle smooth surface-tension standing waves.
//   - Pulled Capillary Bridges & Orbiting Satellite Droplets: taut hyperbolic Plateau-Rayleigh
//     capillary pinch-off neck pulling an outer left bulb, sleek right-flank breakaway cusp with a
//     Rayleigh micro-bead trailing a prolate hero right satellite, a suspended gravity pinch-drop
//     hovering between the pendent cusp and obsidian floor, plus balanced orbiting satellite droplets.
//   - Multi-Bounce Liquid Chrome & Studio/Rave Environment Optics: true secondary raymarched
//     self-reflections inside concave liquid valleys, real analytical floor rave-grid reflections on
//     downward-facing chrome bellies, pitch-black obsidian studio negative-fill flags beside razor-sharp
//     white softbox arcs and electric acid-lime/magenta neon bands, Fresnel thin-film chromatic edge
//     dispersion, GGX pinpoint specular glints, and crevice ambient occlusion.
//   - Glossy Obsidian Rave-Grid Floor & Distant Horizon: analytic screen-space-filtered dual-scale
//     perspective hot-magenta rave grid (zero Moire aliasing), crisp acid-lime central stage nodes,
//     true raymarched soft penumbra contact shadow with subtle chrome caustic bounce, real traced
//     mirror reflection of the floating mercury cluster with Fresnel and height-driven gloss decay,
//     and restrained dark obsidian horizon glow preserving generous void negative space.
//   - Selective 4x Silhouette AA, Controlled Acid-Lime/Magenta Halation Bloom, Filmic Grading, and
//     Post-Optics Spiked Typography & HUD Reticles (cleanly suppressed when `hud === false`).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  sin,
  cos,
  atan2,
  exp,
  pow,
  Xoshiro128,
  drawGroteskTextRgba,
  paintSdfRgba,
  sdFlatStroke,
  sdRoundRectRing,
  encodePng,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type Rgb = [number, number, number];
type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL F26 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * 0.5;
const FOCAL_REF = 424.0;

// Canonical F26 palette: #05050A, #262B3A, #7F88A0, #D4DBEA, #FFFFFF, #0A0614 bg, #B8FF2C lime, #FF2BD6 magenta
const C_OBSIDIAN: C3 = [0x05, 0x05, 0x0a];
const C_BG_VOID: C3 = [0x0a, 0x06, 0x14];
const C_STEEL: C3 = [0x26, 0x2b, 0x3a];
const C_MID_CHROME: C3 = [0x7f, 0x88, 0xa0];
const C_SILVER: C3 = [0xd4, 0xdb, 0xea];
const C_WHITE: C3 = [0xff, 0xff, 0xff];
const C_LIME: Rgb = [0xb8, 0xff, 0x2c];
const C_MAGENTA: Rgb = [0xff, 0x2b, 0xd6];
const C_HUD_WHITE: Rgb = [0xf0, 0xf4, 0xff];

// Linearized physical working colors (sRGB^2.2) so darks stay pitch obsidian and neons stay pure electric
const toLin = (c: C3): V3 => [
  pow(c[0] / 255, 2.2),
  pow(c[1] / 255, 2.2),
  pow(c[2] / 255, 2.2),
];
const L_OBSIDIAN = toLin(C_OBSIDIAN);
const L_BG_VOID = toLin(C_BG_VOID);
const L_STEEL = toLin(C_STEEL);
const L_MID = toLin(C_MID_CHROME);
const L_SILVER = toLin(C_SILVER);
const L_WHITE = toLin(C_WHITE);
// High-purity linear neon primaries so ACES tone mapping preserves vibrant #B8FF2C and #FF2BD6
const L_LIME: V3 = [0.46, 1.0, 0.018];
const L_MAGENTA: V3 = [1.0, 0.018, 0.68];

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
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

// Pure deterministic integer hash for subtle obsidian tile variation
function hash2(ix: number, iy: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ============================================================================
// 1. CAMERA & SCENE GEOMETRY CONSTANTS
// ============================================================================
const FLOOR_Y = -1.08;
const EYE: V3 = [0.0, 0.34, -5.05];
const TARGET: V3 = [0.0, -0.17, 0.0];

const CAM_FWD = unit3(TARGET[0] - EYE[0], TARGET[1] - EYE[1], TARGET[2] - EYE[2]);
const CAM_RIGHT = unit3(CAM_FWD[2], 0, -CAM_FWD[0]);
const CAM_UP: V3 = [
  CAM_FWD[1] * CAM_RIGHT[2] - CAM_FWD[2] * CAM_RIGHT[1],
  CAM_FWD[2] * CAM_RIGHT[0] - CAM_FWD[0] * CAM_RIGHT[2],
  CAM_FWD[0] * CAM_RIGHT[1] - CAM_FWD[1] * CAM_RIGHT[0],
];

// Primary studio key & rim light directions
const KEY_LIGHT_1 = unit3(-0.38, 0.78, -0.50); // Overhead left-front softbox key
const KEY_LIGHT_2 = unit3(0.56, 0.58, -0.59); // Secondary right studio kicker
const SHADOW_LIGHT_1 = unit3(-0.18, 0.94, -0.28);
const SHADOW_LIGHT_2 = unit3(0.24, 0.93, -0.26);

// ============================================================================
// 2. 3D LIQUID MERCURY SDF: MULTI-LOBE SMOOTH UNION + CAPILLARY BRIDGES + SATELLITES
// ============================================================================
interface MercuryParams {
  readonly subBass: number;
  readonly body: number;
  readonly transient: number;
  readonly rippleAmp: number;
  readonly stretch: number;
  readonly kMain: number;
}

function makeMercuryParams(opts: ShowcaseRenderOptions): MercuryParams {
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const body = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  return {
    subBass,
    body,
    transient,
    rippleAmp: 0.012 + 0.011 * subBass + 0.007 * body,
    stretch: 1.0 + 0.055 * subBass,
    kMain: 0.34 + 0.05 * body,
  };
}

// Capsule / tapered liquid neck SDF between A and B with radius rA -> rB and hyperbolic waist pinch
function sdCapillaryNeck(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rA: number, rB: number, pinch: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const ba2 = bax * bax + bay * bay + baz * baz;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (ba2 || 1e-6));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  const waist = 4.0 * h * (1.0 - h);
  const r = mix(rA, rB, h) - pinch * waist;
  return len3(dx, dy, dz) - r;
}

// Prolate teardrop/ellipsoid SDF aligned along unit axis (ux, uy, uz)
function sdProlateDrop(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  ux: number, uy: number, uz: number,
  rMinor: number, stretchRatio: number,
): number {
  const rx = px - cx;
  const ry = py - cy;
  const rz = pz - cz;
  const proj = rx * ux + ry * uy + rz * uz;
  const invS = 1.0 / stretchRatio;
  const qx = rx + ux * proj * (invS - 1.0);
  const qy = ry + uy * proj * (invS - 1.0);
  const qz = rz + uz * proj * (invS - 1.0);
  return (len3(qx, qy, qz) - rMinor) * 0.85;
}

// Conservative bounding sphere enclosing the entire liquid-mercury sculpture + orbiting satellites
const BOUND_CX = 0.02;
const BOUND_CY = 0.02;
const BOUND_CZ = 0.04;
const BOUND_R = 1.84;
const BOUND_R2 = BOUND_R * BOUND_R;

/**
 * Hero 3D sculptural liquid-mercury SDF.
 * Returns signed distance in world units (negative inside liquid mercury).
 */
function evalMercurySdf(x: number, y: number, z: number, mp: MercuryParams): number {
  const st = mp.stretch;
  const k = mp.kMain;

  // --- A. Sculpted Multi-Lobe Core Mass (asymmetric zero-G fluid sculpture) ---
  // 1. Central fluid heart
  let d = len3((x - 0.02) * 0.96, (y - 0.14) * 1.04, (z - 0.02) * 1.06) - 0.55;

  // 2. Rising upper-right crown surge (iconic tall chrome peak)
  const dUpperRight = len3(x - 0.45 * st, y - 0.67, z - 0.12) - 0.355;
  const dCrownBridge = sdCapillaryNeck(
    x, y, z,
    0.10, 0.28, 0.06,
    0.45 * st, 0.65, 0.12,
    0.25, 0.24, 0.045,
  );
  d = smin(d, smin(dUpperRight, dCrownBridge, 0.18), k);

  // 3. Upper-left crest lobe (forms dramatic dark-chrome saddle valley against upper-right peak)
  const dUpperLeft = len3(x + 0.48 * st, y - 0.55, z + 0.18) - 0.295;
  const dLeftCrestNeck = sdCapillaryNeck(
    x, y, z,
    -0.14, 0.24, -0.06,
    -0.48 * st, 0.53, -0.18,
    0.21, 0.19, 0.042,
  );
  d = smin(d, smin(dUpperLeft, dLeftCrestNeck, 0.16), k * 0.94);

  // 4. Lower-left sweeping forward arm
  const dLowerLeft = len3(x + 0.68 * st, y + 0.27, z - 0.16) - 0.355;
  const dLeftArmNeck = sdCapillaryNeck(
    x, y, z,
    -0.18, -0.02, 0.08,
    -0.68 * st, -0.27, 0.16,
    0.26, 0.22, 0.055,
  );
  d = smin(d, smin(dLowerLeft, dLeftArmNeck, 0.16), k * 0.88);

  // 5. Lower-right reaching tendril (sweeps back-right & down toward obsidian mirror)
  const dLowerRight = len3(x - 0.78 * st, y + 0.37, z + 0.12) - 0.325;
  const dRightArmNeck = sdCapillaryNeck(
    x, y, z,
    0.22, -0.06, -0.04,
    0.78 * st, -0.37, -0.12,
    0.23, 0.19, 0.065,
  );
  d = smin(d, smin(dLowerRight, dRightArmNeck, 0.15), k * 0.84);

  // 6. Pendent bottom-center gravity teardrop hovering cleanly above the mirror floor
  const dPendent = sdCapillaryNeck(
    x, y, z,
    0.04, -0.26, 0.14,
    0.05, -0.65, 0.22,
    0.255, 0.18, 0.032,
  );
  d = smin(d, dPendent, 0.24);

  // 7. Rear counterbalance depth lobe (deepens concave reflection folds & 3D parallax)
  const dRear = len3(x + 0.10, y - 0.18, z - 0.42) - 0.285;
  d = smin(d, dRear, 0.30);

  // --- B. Pulled Capillary Bridges (Plateau-Rayleigh pinch-off physics) ---
  // 8. Left outer mercury bulb stretched by a taut hyperbolic capillary neck
  const dLeftBulb = len3(x + 1.18 * st, y - 0.16, z - 0.05) - 0.235;
  const dLeftCapillary = sdCapillaryNeck(
    x, y, z,
    -0.56 * st, -0.06, 0.10,
    -1.14 * st, 0.15, 0.05,
    0.155, 0.135, 0.088,
  );
  d = smin(d, smin(dLeftBulb, dLeftCapillary, 0.11), 0.18);

  // 9. Sleek tapered right-flank capillary cusp sweeping smoothly toward the detached right satellite
  const dRightSpur = sdCapillaryNeck(
    x, y, z,
    0.30, 0.14, 0.05,
    0.76 * st, 0.25, 0.09,
    0.205, 0.068, 0.032,
  );
  d = smin(d, dRightSpur, 0.26);

  // Smooth C-infinity surface-tension capillary standing wave (gentle fluid shimmer, zero noise)
  if (d < 0.20) {
    const wave =
      sin(x * 4.2 + y * 2.8 - z * 3.0) * cos(y * 3.5 + z * 2.6 - x * 1.3) +
      0.32 * sin(x * 7.2 - y * 4.8 + z * 4.4);
    d += mp.rippleAmp * wave * sstep(0.20, 0.0, abs(d));
  }

  // --- C. Detached Orbiting Satellite Mercury Droplets (crisp surface-tension separation) ---
  // S0: Hero right floating satellite (prolate teardrop aligned along its breakaway vector)
  const dS0 = sdProlateDrop(x, y, z, 1.25 * st, 0.31, 0.11, 0.94, 0.32, 0.11, 0.195, 1.24);
  d = min(d, dS0);

  // S1: Plateau-Rayleigh wake micro-bead suspended in the breakaway gap between cusp and S0
  const dS1 = len3(x - 0.96 * st, y - 0.28, z - 0.10) - 0.054;
  d = min(d, dS1);

  // S2: Upper-right zenith micro-droplet
  const dS2 = sdProlateDrop(x, y, z, 0.92 * st, 0.78, -0.06, 0.72, 0.68, -0.14, 0.072, 1.18);
  d = min(d, dS2);

  // S3: Upper-left floating satellite droplet
  const dS3 = sdProlateDrop(x, y, z, -1.00 * st, 0.66, -0.12, -0.78, 0.60, -0.17, 0.105, 1.16);
  d = min(d, dS3);

  // S4: Lower-left orbiting trailing bead
  const dS4 = len3(x + 1.28 * st, y + 0.34, z - 0.22) - 0.072;
  d = min(d, dS4);

  // S5: Pendent gravity pinch-off micro-droplet hovering mid-air above the obsidian mirror
  const dS5 = sdProlateDrop(x, y, z, 0.055, -0.925, 0.23, 0.0, 1.0, 0.0, 0.055, 1.28);
  d = min(d, dS5);

  // S6: Lower-right outer satellite droplet
  const dS6 = sdProlateDrop(x, y, z, 1.24 * st, -0.45, 0.05, 0.82, -0.56, 0.12, 0.092, 1.15);
  d = min(d, dS6);

  return d;
}

// Tetrahedral SDF gradient normal (4 evaluations)
function calcMercuryNormal(x: number, y: number, z: number, eps: number, mp: MercuryParams): V3 {
  const d1 = evalMercurySdf(x + eps, y - eps, z - eps, mp);
  const d2 = evalMercurySdf(x - eps, y - eps, z + eps, mp);
  const d3 = evalMercurySdf(x - eps, y + eps, z - eps, mp);
  const d4 = evalMercurySdf(x + eps, y + eps, z + eps, mp);
  return unit3(d1 - d2 - d3 + d4, -d1 - d2 + d3 + d4, -d1 + d2 - d3 + d4);
}

// ============================================================================
// 3. RAYMARCHING, SOFT PENUMBRA SHADOW & CREVICE AMBIENT OCCLUSION
// ============================================================================
interface MarchResult {
  hit: boolean;
  t: number;
  minDist: number;
  minT: number;
}

function marchMercury(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tCap: number, maxSteps: number, mp: MercuryParams,
): MarchResult {
  const qx = ox - BOUND_CX;
  const qy = oy - BOUND_CY;
  const qz = oz - BOUND_CZ;
  const b = qx * dx + qy * dy + qz * dz;
  const c = qx * qx + qy * qy + qz * qz - BOUND_R2;
  const disc = b * b - c;
  if (disc <= 0) return { hit: false, t: tCap, minDist: 1e6, minT: tCap };

  const sq = sqrt(disc);
  let t = max(0.0, -b - sq);
  const tEnd = min(-b + sq, tCap);
  if (t >= tEnd) return { hit: false, t: tCap, minDist: 1e6, minT: tCap };

  let minDist = 1e6;
  let minT = t;
  for (let i = 0; i < maxSteps && t < tEnd; i++) {
    const d = evalMercurySdf(ox + dx * t, oy + dy * t, oz + dz * t, mp);
    if (d < minDist) {
      minDist = d;
      minT = t;
    }
    if (d < 3.0e-4) {
      return { hit: true, t, minDist: 0, minT: t };
    }
    // Conservative Lipschitz step scale keeps thin capillary necks & micro-drops 100% artifact-free
    t += d * 0.78;
  }
  return { hit: false, t: tEnd, minDist, minT };
}

// Soft studio-softbox penumbra shadow cast by the hovering mercury cluster onto the obsidian floor
function calcSoftShadow(
  ox: number, oy: number, oz: number,
  lx: number, ly: number, lz: number,
  kSoft: number, mp: MercuryParams,
): number {
  const qx = ox - BOUND_CX;
  const qy = oy - BOUND_CY;
  const qz = oz - BOUND_CZ;
  const b = qx * lx + qy * ly + qz * lz;
  const c = qx * qx + qy * qy + qz * qz - (BOUND_R + 0.55) * (BOUND_R + 0.55);
  const disc = b * b - c;
  if (disc <= 0) return 1.0;

  let res = 1.0;
  let t = 0.04;
  const tMax = min(4.2, -b + sqrt(disc));
  let prevD = 1e6;
  for (let i = 0; i < 26 && t < tMax; i++) {
    const d = evalMercurySdf(ox + lx * t, oy + ly * t, oz + lz * t, mp);
    if (d < 1e-4) return 0.0;
    const y = (d * d) / (2.0 * prevD);
    const dCorr = sqrt(max(0.0, d * d - y * y));
    res = min(res, (kSoft * dCorr) / max(1e-4, t - y));
    prevD = d;
    t += cl(d, 0.025, 0.28);
  }
  return cl01(res);
}

// 4-tap crevice ambient occlusion inside mercury capillary folds & lobe saddles
function calcMercuryAO(px: number, py: number, pz: number, n: V3, mp: MercuryParams): number {
  let occ = 0.0;
  let scale = 1.0;
  for (let i = 1; i <= 4; i++) {
    const h = 0.035 + 0.078 * i;
    const d = evalMercurySdf(px + n[0] * h, py + n[1] * h, pz + n[2] * h, mp);
    occ += (h - d) * scale;
    scale *= 0.62;
  }
  return cl01(1.0 - 1.9 * occ);
}

// ============================================================================
// 4. PROCEDURAL HIGH-CONTRAST STUDIO/RAVE ENVIRONMENT & OBSIDIAN RAVE FLOOR
// ============================================================================
/**
 * Evaluates the 3D obsidian rave-grid floor pattern at world point (fx, fz) in linear HDR space.
 * Deep velvety #05050A obsidian glass slabs with razor-clean hot-magenta #FF2BD6 neon tracks
 * and crisp central acid-lime #B8FF2C intersection pins. Zero Moire aliasing at any distance.
 */
function evalRaveGridPattern(
  fx: number, fz: number,
  fwX: number, fwZ: number,
  tDist: number,
  audioPulse: number,
  out: [number, number, number],
): void {
  const cell = 0.56;
  const halfCell = cell * 0.5;

  // Offset X by half a cell so x = 0 forms a clean obsidian mirror corridor flanked symmetrically by neon rails
  const fxOff = fx + halfCell;
  const gx = abs((fxOff / cell - floor(fxOff / cell + 0.5)) * cell);
  const gz = abs((fz / cell - floor(fz / cell + 0.5)) * cell);

  // Razor-crisp analytic pixel-filtered neon tracks (tight core + tight saturated skirt)
  const lineCoreW = 0.0085;
  const lineHaloW = 0.024;
  const ax = max(fwX * 1.1, 0.0025);
  const az = max(fwZ * 1.1, 0.0025);

  const coreX = cl01(1.0 - (gx - lineCoreW * 0.5) / ax) * (lineCoreW / (lineCoreW + ax * 0.95));
  const coreZ = cl01(1.0 - (gz - lineCoreW * 0.5) / az) * (lineCoreW / (lineCoreW + az * 0.95));
  const core = max(coreX, coreZ);

  const haloX = exp(-gx / (lineHaloW + ax * 0.65)) * (lineHaloW / (lineHaloW + ax * 2.0));
  const haloZ = exp(-gz / (lineHaloW + az * 0.65)) * (lineHaloW / (lineHaloW + az * 2.0));
  const halo = max(haloX, haloZ);

  // Whisper-quiet secondary architectural half-cell inlay (very subtle near foreground)
  const sgx = abs((fxOff / halfCell - floor(fxOff / halfCell + 0.5)) * halfCell);
  const sgz = abs((fz / halfCell - floor(fz / halfCell + 0.5)) * halfCell);
  const subFade = exp(-tDist * 0.19);
  const subX = cl01(1.0 - sgx / (ax * 1.15 + 0.005)) * (0.004 / (0.004 + ax * 1.5));
  const subZ = cl01(1.0 - sgz / (az * 1.15 + 0.005)) * (0.004 / (0.004 + az * 1.5));
  const sub = max(subX, subZ) * subFade * 0.085;

  // Crisp acid-lime micro-pins at central stage grid intersections beneath the mercury sculpture
  const rStage = len2(fx, fz);
  const stageMask = exp(-rStage * rStage * 0.22);
  const nodeR = len2(gx, gz);
  const nodePin = exp(-nodeR / (0.015 + (ax + az) * 0.25)) * stageMask;

  // Subtle dark obsidian slab bevel variation + restrained studio-stage sheen so soft contact shadow reads cleanly
  const tileHash = hash2(floor(fxOff / cell), floor(fz / cell), 71);
  const tileTint = 0.82 + 0.36 * tileHash;
  const stagePool = exp(-rStage * rStage * 0.19);

  // Smooth distance attenuation so distant rave grid melts gracefully into the obsidian void
  const distGain = 0.14 + 0.86 * exp(-tDist * 0.095);
  const gridBoost = (1.0 + 0.24 * audioPulse) * distGain;

  // Deep pitch-obsidian glass tile base (#05050A / #0A0614) with whisper-subtle central studio-floor sheen
  let r = (L_OBSIDIAN[0] * 0.75 + L_BG_VOID[0] * 0.35) * tileTint + L_STEEL[0] * 0.16 * stagePool;
  let g = (L_OBSIDIAN[1] * 0.75 + L_BG_VOID[1] * 0.30) * tileTint + L_STEEL[1] * 0.17 * stagePool;
  let b = (L_OBSIDIAN[2] * 0.85 + L_BG_VOID[2] * 0.45) * tileTint + L_STEEL[2] * 0.26 * stagePool;

  // Quiet violet-slate secondary inlay
  r += (0.20 * L_MAGENTA[0] + 0.25 * L_STEEL[0]) * sub;
  g += (0.06 * L_MAGENTA[1] + 0.28 * L_STEEL[1]) * sub;
  b += (0.45 * L_MAGENTA[2] + 0.45 * L_STEEL[2]) * sub;

  // Saturated hot-magenta #FF2BD6 neon rave grid (vivid neon magenta, never pastel pink!)
  const hotCore = core * 1.38 * gridBoost;
  const softSkirt = halo * 0.11 * gridBoost;
  r += L_MAGENTA[0] * (hotCore + softSkirt) + hotCore * 0.08;
  g += L_MAGENTA[1] * (hotCore + softSkirt) + hotCore * 0.025;
  b += L_MAGENTA[2] * (hotCore + softSkirt) + hotCore * 0.06;

  // Electric acid-lime stage intersection pins (#B8FF2C)
  const limeStage = nodePin * 0.55 * (1.0 + 0.30 * audioPulse);
  r += L_LIME[0] * limeStage;
  g += L_LIME[1] * limeStage;
  b += L_LIME[2] * limeStage;

  out[0] = r;
  out[1] = g;
  out[2] = b;
}

/**
 * Evaluates the pitch-dark Acidwave sky void (#05050A -> #0A0614) and restrained atmospheric horizon glow.
 * Seamless across all 360 azimuth degrees (uses cos/sin of azimuth directly, never raw abs(atan2)).
 */
function evalSkyVoid(dx: number, dy: number, dz: number, out: [number, number, number]): void {
  const yPos = max(0.0, dy);
  const fwdAlign = cl01(dz); // smooth 0..1 peak straight ahead along +Z, 100% seam-free!

  // Generous velvety pitch-dark #05050A / #0A0614 void sky above
  const zenithMix = sstep(0.0, 0.28, yPos);
  let r = mix(L_BG_VOID[0] * 1.15, L_OBSIDIAN[0] * 0.80, zenithMix);
  let g = mix(L_BG_VOID[1] * 1.05, L_OBSIDIAN[1] * 0.80, zenithMix);
  let b = mix(L_BG_VOID[2] * 1.25, L_OBSIDIAN[2] * 0.90, zenithMix);

  // Restrained, moody dark-violet & cool-steel horizon airglow right at dy ~ 0
  const hWide = exp(-yPos * 12.0);
  const hTight = exp(-yPos * 38.0);
  const centerFocus = 0.45 + 0.55 * fwdAlign * fwdAlign;

  // Subtle deep indigo-violet horizon mist (stays dark & atmospheric in sRGB!)
  r += (0.016 * L_MAGENTA[0] + 0.032 * L_STEEL[0]) * hWide * centerFocus;
  g += (0.002 * L_MAGENTA[1] + 0.036 * L_STEEL[1]) * hWide * centerFocus;
  b += (0.024 * L_MAGENTA[2] + 0.072 * L_STEEL[2]) * hWide * centerFocus;

  // Whisper-thin cool silver-slate horizon edge line
  const silverRim = 0.044 * hTight * centerFocus;
  r += L_MID[0] * silverRim + L_SILVER[0] * silverRim * 0.25;
  g += L_MID[1] * silverRim + L_SILVER[1] * silverRim * 0.25;
  b += L_MID[2] * silverRim + L_SILVER[2] * silverRim * 0.35;

  out[0] = r;
  out[1] = g;
  out[2] = b;
}

/**
 * High-contrast procedural studio/rave dome environment sampled by liquid-mercury reflections.
 * Pitch-black #05050A obsidian studio flags sit directly beside blinding #FFFFFF softbox arcs,
 * razor-sharp silver horizon ribbons, electric #B8FF2C lime & #FF2BD6 magenta studio neon bars,
 * and true analytical reflection of the obsidian rave-grid floor below!
 */
function evalChromeEnv(
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  audioPulse: number,
  out: [number, number, number],
): void {
  const az = atan2(rx, -rz);

  if (ry >= -0.003) {
    const y = max(0.0, ry);

    // Pitch-black negative-fill studio dome -> produces unmistakable razor-dark #05050A chrome valleys!
    let r = L_OBSIDIAN[0] * 0.35;
    let g = L_OBSIDIAN[1] * 0.38;
    let b = L_OBSIDIAN[2] * 0.65;

    // 1. Crisp luminous equatorial chrome horizon band (razor cutoff at y = 0 -> bright silver -> dark ceiling!)
    const eqTight = exp(-y * 28.0) * sstep(0.0, 0.012, y);
    const eqSkirt = exp(-y * 9.5) * sstep(0.0, 0.018, y);
    r += L_STEEL[0] * 0.65 * eqSkirt + L_SILVER[0] * 1.45 * eqTight;
    g += L_STEEL[1] * 0.70 * eqSkirt + L_SILVER[1] * 1.50 * eqTight;
    b += L_STEEL[2] * 0.88 * eqSkirt + L_SILVER[2] * 1.65 * eqTight;

    // 2. Sculpted high-contrast overhead studio softbox strips (separated by deep pitch-black gaps!)
    const boxY1 = sstep(0.29, 0.325, y) * (1.0 - sstep(0.50, 0.54, y));
    const boxAz1 = sstep(0.46, 0.56, cos(az * 2.0 + 0.52));
    const mainSoftbox = boxY1 * boxAz1;
    r += L_WHITE[0] * 2.45 * mainSoftbox;
    g += L_WHITE[1] * 2.50 * mainSoftbox;
    b += L_WHITE[2] * 2.68 * mainSoftbox;

    // 3. Narrow zenith overhead studio rim-arc (gives top domes a crisp curved chrome crown highlight)
    const zenithRing = sstep(0.74, 0.775, y) * (1.0 - sstep(0.84, 0.875, y));
    const zenithBreak = sstep(0.15, 0.30, sin(az * 2.0 - 0.55));
    const zStrip = zenithRing * zenithBreak * 1.85;
    r += L_SILVER[0] * zStrip;
    g += L_SILVER[1] * zStrip;
    b += L_SILVER[2] * zStrip * 1.08;

    // 4. Electric acid-lime #B8FF2C neon studio light bar (tight left-flank caustic band, keeping top valley jet obsidian!)
    const limeY = sstep(0.06, 0.095, y) * (1.0 - sstep(0.19, 0.23, y));
    const limeAz = sstep(0.56, 0.72, -rx);
    const limeBar = limeY * limeAz * (2.05 + 0.55 * audioPulse);
    r += L_LIME[0] * limeBar;
    g += L_LIME[1] * limeBar;
    b += L_LIME[2] * limeBar;

    // 5. Electric hot-magenta #FF2BD6 rave studio neon bar (tight right-flank caustic band)
    const magY = sstep(0.04, 0.075, y) * (1.0 - sstep(0.17, 0.21, y));
    const magAz = sstep(0.52, 0.68, rx);
    const magBar = magY * magAz * (1.85 + 0.45 * audioPulse);
    r += L_MAGENTA[0] * magBar;
    g += L_MAGENTA[1] * magBar;
    b += L_MAGENTA[2] * magBar;

    // 6. Narrow architectural cool-steel studio reflector slats (high contrast against dark void)
    const ribY = sstep(0.03, 0.07, y) * (1.0 - sstep(0.20, 0.26, y));
    const ribAz = sstep(0.84, 0.92, sin(az * 6.0 + 1.15));
    const rib = ribY * ribAz * 0.72;
    r += L_SILVER[0] * rib;
    g += L_SILVER[1] * rib;
    b += L_SILVER[2] * rib * 1.10;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  } else {
    // True analytical reflection of the dark obsidian rave-grid floor in the underside of the mercury!
    const tFl = (FLOOR_Y - py) / min(-0.004, ry);
    if (tFl > 0 && tFl < 26.0) {
      const fx = px + rx * tFl;
      const fz = pz + rz * tFl;
      const fw = 0.016 + tFl * 0.012;
      evalRaveGridPattern(fx, fz, fw, fw / max(0.08, -ry), tFl, audioPulse, out);

      // Keep reflected obsidian tiles razor-dark while making the curved magenta grid lines gleam crisply
      const fog = 1.0 - exp(-tFl * 0.085);
      const mistR = L_BG_VOID[0] * 1.2 + L_MAGENTA[0] * 0.022;
      const mistG = L_BG_VOID[1] * 1.1 + L_STEEL[1] * 0.025;
      const mistB = L_BG_VOID[2] * 1.4 + L_MID[2] * 0.045;

      // Subtle acid-lime floor caustic bounce directly under the hovering mercury belly
      const underCore = exp(-(fx * fx + fz * fz) * 0.48) * 0.14;
      out[0] = mix(out[0] * 1.35 + L_LIME[0] * underCore, mistR, fog);
      out[1] = mix(out[1] * 1.35 + L_LIME[1] * underCore, mistG, fog);
      out[2] = mix(out[2] * 1.35 + L_LIME[2] * underCore, mistB, fog);
    } else {
      out[0] = L_BG_VOID[0] * 1.2 + L_MAGENTA[0] * 0.02;
      out[1] = L_BG_VOID[1] * 1.1 + L_STEEL[1] * 0.025;
      out[2] = L_BG_VOID[2] * 1.4 + L_MID[2] * 0.04;
    }
  }
}

// ============================================================================
// 5. PHYSICAL LIQUID MERCURY SHADER (MULTI-BOUNCE SELF-REFLECTION + THIN-FILM DISPERSION)
// ============================================================================
const _envR: [number, number, number] = [0, 0, 0];
const _envG: [number, number, number] = [0, 0, 0];
const _envB: [number, number, number] = [0, 0, 0];
const _b2Col: [number, number, number] = [0, 0, 0];

function shadeLiquidMercury(
  px: number, py: number, pz: number,
  dx: number, dy: number, dz: number,
  mp: MercuryParams,
  allowSelfBounce: boolean,
  out: [number, number, number],
): void {
  const n = calcMercuryNormal(px, py, pz, 1.5e-3, mp);
  const dn = dx * n[0] + dy * n[1] + dz * n[2];
  const ndv = cl01(-dn);

  // Mirror reflection vector R = D - 2 (D.N) N
  const rx = dx - 2.0 * dn * n[0];
  const ry = dy - 2.0 * dn * n[1];
  const rz = dz - 2.0 * dn * n[2];

  // Crevice ambient occlusion anchors concave capillary folds into razor-deep obsidian chrome valleys
  const ao = calcMercuryAO(px, py, pz, n, mp);
  const aoWeight = 0.20 + 0.80 * ao;

  const om = 1.0 - ndv;
  const f3 = om * om * om;
  const f5 = f3 * om * om;
  const audioPulse = mp.subBass * 0.6 + mp.transient * 0.4;

  // --- Secondary Self-Reflection Raymarch (nested dark-to-bright liquid-chrome creases!) ---
  let selfHit = false;
  if (allowSelfBounce && ndv > 0.08) {
    const off = 0.011;
    const b2 = marchMercury(
      px + n[0] * off,
      py + n[1] * off,
      pz + n[2] * off,
      rx, ry, rz,
      3.4,
      24,
      mp,
    );
    if (b2.hit && b2.t > 0.004) {
      selfHit = true;
      const hx = px + n[0] * off + rx * b2.t;
      const hy = py + n[1] * off + ry * b2.t;
      const hz = pz + n[2] * off + rz * b2.t;
      const n2 = calcMercuryNormal(hx, hy, hz, 2.4e-3, mp);
      const dn2 = rx * n2[0] + ry * n2[1] + rz * n2[2];
      const r2x = rx - 2.0 * dn2 * n2[0];
      const r2y = ry - 2.0 * dn2 * n2[1];
      const r2z = rz - 2.0 * dn2 * n2[2];
      evalChromeEnv(hx, hy, hz, r2x, r2y, r2z, audioPulse, _b2Col);
      const bounceAO = 0.42 + 0.50 * sstep(0.02, 0.42, b2.t);
      _envR[0] = _b2Col[0] * 0.76 * bounceAO;
      _envG[1] = _b2Col[1] * 0.80 * bounceAO;
      _envB[2] = _b2Col[2] * 0.88 * bounceAO;
    }
  }

  if (!selfHit) {
    // Thin-film spectral chromatic edge dispersion across R / G / B reflection vectors
    const disp = 0.010 + 0.075 * f3;
    const tx = -rz;
    const tz = rx;
    const tl = len2(tx, tz) || 1.0;
    const sx = (tx / tl) * disp * 0.48;
    const sz = (tz / tl) * disp * 0.48;

    const rLen = len3(rx + sx, ry + disp, rz + sz) || 1.0;
    evalChromeEnv(px, py, pz, (rx + sx) / rLen, (ry + disp) / rLen, (rz + sz) / rLen, audioPulse, _envR);

    evalChromeEnv(px, py, pz, rx, ry, rz, audioPulse, _envG);

    const bLen = len3(rx - sx, ry - disp, rz - sz) || 1.0;
    evalChromeEnv(px, py, pz, (rx - sx) / bLen, (ry - disp) / bLen, (rz - sz) / bLen, audioPulse, _envB);
  }

  // Cool silver-mercury metallic reflectance (preserves pitch-black valleys & icy silver shoulders)
  const reflGain = mix(0.86, 1.08, f5) * aoWeight;
  let r = _envR[0] * 0.88 * reflGain;
  let g = _envG[1] * 0.91 * reflGain;
  let b = _envB[2] * 0.98 * reflGain;

  // --- Electric Caustic Acid-Lime (#B8FF2C) & Hot-Magenta (#FF2BD6) Grazing Rim Highlights ---
  // Tight high-order grazing contour keeps upper chrome valleys jet-black & icy silver while edges blaze!
  const rimWave = 0.5 + 0.5 * sin(2.8 * atan2(n[1] + 0.22, -n[0] + 0.14) + n[2] * 2.4);
  const limeWeight = sstep(0.26, 0.74, 0.54 * (0.5 - 0.5 * n[0]) + 0.46 * (0.5 + 0.5 * n[1]) + 0.28 * (rimWave - 0.5));
  const rimMask = powPos(om, 3.8) * (0.68 + 0.32 * ao) * (1.0 + 0.30 * audioPulse);
  const rimR = mix(L_MAGENTA[0], L_LIME[0], limeWeight);
  const rimG = mix(L_MAGENTA[1], L_LIME[1], limeWeight);
  const rimB = mix(L_MAGENTA[2], L_LIME[2], limeWeight);
  r += rimR * rimMask * 1.65;
  g += rimG * rimMask * 1.65;
  b += rimB * rimMask * 1.65;

  // Razor-thin outer silhouette lime/silver caustic edge glint (separates dark chrome cleanly from void!)
  const silGlint = f5 * 0.62 * (0.55 + 0.45 * ao);
  r += mix(L_SILVER[0] * 0.7, L_LIME[0], 0.55 * (0.5 + 0.5 * n[1])) * silGlint;
  g += mix(L_SILVER[1] * 0.7, L_LIME[1], 0.55 * (0.5 + 0.5 * n[1])) * silGlint;
  b += mix(L_SILVER[2] * 0.8, L_MAGENTA[2], 0.45 * (0.5 - 0.5 * n[1])) * silGlint;

  // --- Razor-Sharp GGX-Style Studio Key Specular Pins ---
  const h1 = unit3(KEY_LIGHT_1[0] - dx, KEY_LIGHT_1[1] - dy, KEY_LIGHT_1[2] - dz);
  const ndh1 = cl01(n[0] * h1[0] + n[1] * h1[1] + n[2] * h1[2]);
  const specTight1 = powPos(ndh1, 240.0) * 3.85;
  const specBroad1 = powPos(ndh1, 32.0) * 0.22;

  const h2 = unit3(KEY_LIGHT_2[0] - dx, KEY_LIGHT_2[1] - dy, KEY_LIGHT_2[2] - dz);
  const ndh2 = cl01(n[0] * h2[0] + n[1] * h2[1] + n[2] * h2[2]);
  const specTight2 = powPos(ndh2, 180.0) * 1.65;

  r += (specTight1 * 1.0 + specBroad1 * 0.86 + specTight2 * (0.72 + 0.28 * L_LIME[0])) * aoWeight;
  g += (specTight1 * 1.0 + specBroad1 * 0.90 + specTight2 * (0.72 + 0.28 * L_LIME[1])) * aoWeight;
  b += (specTight1 * 1.04 + specBroad1 * 0.98 + specTight2 * (0.68 + 0.28 * L_LIME[2])) * aoWeight;

  out[0] = r;
  out[1] = g;
  out[2] = b;
}

// ============================================================================
// 6. FULL RAY EVALUATION (PRIMARY CHROME + GLOSSY OBSIDIAN RAVE FLOOR + SKY VOID)
// ============================================================================
const MAT_SKY = 0;
const MAT_FLOOR = 1;
const MAT_CHROME = 2;
const MAT_FLOOR_REFL = 3;

interface RaySample {
  r: number;
  g: number;
  b: number;
  mat: number;
  edgeFlag: number;
}

const _tmpChrome: [number, number, number] = [0, 0, 0];
const _tmpFloor: [number, number, number] = [0, 0, 0];
const _tmpSky: [number, number, number] = [0, 0, 0];

function traceFullRay(
  dx: number, dy: number, dz: number,
  pixSize: number,
  mp: MercuryParams,
  allowSelfBounce: boolean,
  res: RaySample,
): void {
  const tFloor = dy < -1e-5 ? (FLOOR_Y - EYE[1]) / dy : 1e9;
  const audioPulse = mp.subBass * 0.6 + mp.transient * 0.4;

  // 1. Primary raymarch against the floating 3D liquid-mercury sculpture
  const prim = marchMercury(EYE[0], EYE[1], EYE[2], dx, dy, dz, tFloor, 78, mp);
  if (prim.hit) {
    const px = EYE[0] + dx * prim.t;
    const py = EYE[1] + dy * prim.t;
    const pz = EYE[2] + dz * prim.t;
    shadeLiquidMercury(px, py, pz, dx, dy, dz, mp, allowSelfBounce, _tmpChrome);
    res.r = _tmpChrome[0];
    res.g = _tmpChrome[1];
    res.b = _tmpChrome[2];
    res.mat = MAT_CHROME;
    res.edgeFlag = 1;
    return;
  }

  const nearSil = prim.minDist < prim.minT * pixSize * 2.2 ? 1 : 0;

  // 2. Glossy Obsidian Rave-Grid Floor with real soft contact shadow & traced mirror reflection
  if (tFloor < 1e8) {
    const fx = EYE[0] + dx * tFloor;
    const fz = EYE[2] + dz * tFloor;
    const fp = tFloor * pixSize;
    const fwZ = fp / max(0.04, -dy);

    evalRaveGridPattern(fx, fz, fp, fwZ, tFloor, audioPulse, _tmpFloor);

    // Dual-tap studio softbox penumbra contact shadow beneath the hovering chrome mass
    let sh = 1.0;
    let causticGlow = 0.0;
    const rHoriz2 = (fx - BOUND_CX) * (fx - BOUND_CX) + (fz - BOUND_CZ) * (fz - BOUND_CZ);
    if (rHoriz2 < 6.5) {
      const sh1 = calcSoftShadow(fx, FLOOR_Y + 0.012, fz, SHADOW_LIGHT_1[0], SHADOW_LIGHT_1[1], SHADOW_LIGHT_1[2], 3.2, mp);
      const sh2 = calcSoftShadow(fx, FLOOR_Y + 0.012, fz, SHADOW_LIGHT_2[0], SHADOW_LIGHT_2[1], SHADOW_LIGHT_2[2], 3.2, mp);
      sh = 0.5 * (sh1 + sh2);
      const distUnder = evalMercurySdf(fx, FLOOR_Y + 0.04, fz, mp);
      const proxAO = 0.34 + 0.66 * cl01(distUnder / 0.76);
      sh *= proxAO;
      // Subtle concentrated lime/silver caustic gleam kissing the shadow rim directly under the core
      causticGlow = sstep(0.12, 0.58, sh) * (1.0 - sstep(0.66, 0.99, sh)) * exp(-rHoriz2 * 0.72);
    }

    // Soft contact shadow deepens the obsidian tile & dims grid tracks cleanly beneath the mass
    const shadowMul = 0.16 + 0.84 * sh;
    let r = _tmpFloor[0] * shadowMul + (L_LIME[0] * 0.022 + L_SILVER[0] * 0.014) * causticGlow;
    let g = _tmpFloor[1] * shadowMul + (L_LIME[1] * 0.022 + L_SILVER[1] * 0.014) * causticGlow;
    let b = _tmpFloor[2] * shadowMul + (L_LIME[2] * 0.022 + L_SILVER[2] * 0.018) * causticGlow;

    // Physical Fresnel mirror reflection on the dark obsidian glass
    const ndvFloor = cl01(-dy);
    const fresFloor = 0.18 + 0.62 * powPos(1.0 - ndvFloor, 2.6);

    // Real 3D traced mirror reflection of the hovering liquid-mercury sculpture!
    const refl = marchMercury(fx, FLOOR_Y + 0.002, fz, dx, -dy, dz, 10.0, 62, mp);
    let mat = MAT_FLOOR;
    let edge = nearSil;

    if (refl.hit) {
      const rx = fx + dx * refl.t;
      const ry = FLOOR_Y + 0.002 - dy * refl.t;
      const rz = fz + dz * refl.t;
      shadeLiquidMercury(rx, ry, rz, dx, -dy, dz, mp, false, _tmpChrome);

      // Height-driven gloss falloff: crisp reflection near the pendent cusp, subtle fade up the crown
      const glossFade = exp(-refl.t * 0.26) * (0.44 + 0.56 * (0.45 + 0.55 * sh));
      const kr = cl01(fresFloor * 0.92 * glossFade);

      // Glossy reflection layers cleanly on the obsidian mirror while bright recessed magenta tracks gleam through
      r = r * (1.0 - kr * 0.45) + _tmpChrome[0] * kr;
      g = g * (1.0 - kr * 0.45) + _tmpChrome[1] * kr;
      b = b * (1.0 - kr * 0.45) + _tmpChrome[2] * kr;
      mat = MAT_FLOOR_REFL;
      edge = 1;
    } else {
      if (refl.minDist < (tFloor + refl.minT) * pixSize * 2.2) edge = 1;
      // Quiet dark horizon sheen on grazing obsidian glass
      evalSkyVoid(dx, -dy, dz, _tmpSky);
      const skyRefl = fresFloor * 0.24 * (0.35 + 0.65 * sh);
      r += _tmpSky[0] * skyRefl;
      g += _tmpSky[1] * skyRefl;
      b += _tmpSky[2] * skyRefl;
    }

    // Atmospheric distance fade dissolving the distant rave grid smoothly into dark obsidian mist
    const fog = 1.0 - exp(-tFloor * 0.068);
    evalSkyVoid(dx, 0.006, dz, _tmpSky);
    res.r = mix(r, _tmpSky[0], fog);
    res.g = mix(g, _tmpSky[1], fog);
    res.b = mix(b, _tmpSky[2], fog);
    res.mat = mat;
    res.edgeFlag = edge;
    return;
  }

  // 3. Pitch-dark Acidwave sky void & restrained atmospheric horizon glow
  evalSkyVoid(dx, dy, dz, _tmpSky);
  res.r = _tmpSky[0];
  res.g = _tmpSky[1];
  res.b = _tmpSky[2];
  res.mat = MAT_SKY;
  res.edgeFlag = nearSil;
}

// ============================================================================
// 7. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const mp = makeMercuryParams(opts);
  const pixSize = view.s / FOCAL_REF;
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
      const tFloor = dir[1] < -1e-5 ? (FLOOR_Y - EYE[1]) / dir[1] : 1e9;
      const prim = marchMercury(EYE[0], EYE[1], EYE[2], dir[0], dir[1], dir[2], tFloor, 64, mp);
      const o4 = (py * W + px) * 4;

      if (prim.hit) {
        const hx = EYE[0] + dir[0] * prim.t;
        const hy = EYE[1] + dir[1] * prim.t;
        const hz = EYE[2] + dir[2] * prim.t;
        const n = calcMercuryNormal(hx, hy, hz, 1.8e-3, mp);
        const ndv = cl01(-(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]));

        if (isBase) {
          // Flat local Base Tone albedo: cool silver mercury body with crisp lime/magenta grazing rim zone
          const rimZone = powPos(1.0 - ndv, 3.0);
          const edge = 0.80 + 0.20 * ndv;
          const limeTint = cl01(0.5 - 0.5 * n[0] + 0.25 * n[1]);
          const r = mix(C_SILVER[0] * edge, mix(C_MAGENTA[0], C_LIME[0], limeTint), rimZone * 0.45);
          const g = mix(C_SILVER[1] * edge, mix(C_MAGENTA[1], C_LIME[1], limeTint), rimZone * 0.45);
          const b = mix(C_SILVER[2] * edge, mix(C_MAGENTA[2], C_LIME[2], limeTint), rimZone * 0.45);
          out[o4] = cl(Math.round(r), 0, 255);
          out[o4 + 1] = cl(Math.round(g), 0, 255);
          out[o4 + 2] = cl(Math.round(b), 0, 255);
        } else if (isNorm) {
          const ao = calcMercuryAO(hx, hy, hz, n, mp);
          const mod = 0.48 + 0.52 * ao;
          out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * mod * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * mod * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * mod * 255), 0, 255);
        } else {
          // 'geometry': Studio monochrome sculpted clay maquette
          const ndl = cl01(n[0] * KEY_LIGHT_1[0] + n[1] * KEY_LIGHT_1[1] + n[2] * KEY_LIGHT_1[2]);
          const ndf = cl01(n[0] * KEY_LIGHT_2[0] + n[1] * KEY_LIGHT_2[1] + n[2] * KEY_LIGHT_2[2]);
          const ao = calcMercuryAO(hx, hy, hz, n, mp);
          const rim = powPos(1.0 - ndv, 2.4) * 0.26;
          const lum = (0.16 + 0.62 * ndl + 0.22 * ndf) * (0.42 + 0.58 * ao) + rim;
          out[o4] = cl(Math.round(lum * 238), 0, 255);
          out[o4 + 1] = cl(Math.round(lum * 242), 0, 255);
          out[o4 + 2] = cl(Math.round(lum * 252), 0, 255);
        }
      } else if (tFloor < 1e8) {
        const fx = EYE[0] + dir[0] * tFloor;
        const fz = EYE[2] + dir[2] * tFloor;
        const cell = 0.56;
        const fxOff = fx + cell * 0.5;
        const gx = abs((fxOff / cell - floor(fxOff / cell + 0.5)) * cell);
        const gz = abs((fz / cell - floor(fz / cell + 0.5)) * cell);
        const ax = max(tFloor * pixSize * 1.2, 0.004);
        const az = max((tFloor * pixSize) / max(0.05, -dir[1]) * 1.2, 0.004);
        const gLine = max(
          cl01(1.0 - gx / (ax + 0.01)) * (0.012 / (0.012 + ax)),
          cl01(1.0 - gz / (az + 0.01)) * (0.012 / (0.012 + az)),
        );
        const fog = 1.0 - exp(-tFloor * 0.065);

        if (isBase) {
          // Flat Base Tone obsidian slab + magenta grid tracks + lime stage pins
          const rStage = len2(fx, fz);
          const node = exp(-len2(gx, gz) / (0.022 + ax)) * exp(-rStage * rStage * 0.20);
          const r = mix(C_OBSIDIAN[0] * 1.5 + C_MAGENTA[0] * gLine * 0.85 + C_LIME[0] * node * 0.65, C_BG_VOID[0], fog);
          const g = mix(C_OBSIDIAN[1] * 1.5 + C_MAGENTA[1] * gLine * 0.85 + C_LIME[1] * node * 0.65, C_BG_VOID[1], fog);
          const b = mix(C_OBSIDIAN[2] * 1.8 + C_MAGENTA[2] * gLine * 0.85 + C_LIME[2] * node * 0.65, C_BG_VOID[2], fog);
          out[o4] = cl(Math.round(r), 0, 255);
          out[o4 + 1] = cl(Math.round(g), 0, 255);
          out[o4 + 2] = cl(Math.round(b), 0, 255);
        } else if (isNorm) {
          // Upward floor normal (0, 1, 0) modulated by true raymarched soft contact shadow
          let sh = 1.0;
          const r2 = (fx - BOUND_CX) * (fx - BOUND_CX) + (fz - BOUND_CZ) * (fz - BOUND_CZ);
          if (r2 < 6.2) {
            sh = calcSoftShadow(fx, FLOOR_Y + 0.012, fz, SHADOW_LIGHT_1[0], SHADOW_LIGHT_1[1], SHADOW_LIGHT_1[2], 3.2, mp);
          }
          const mod = (0.34 + 0.66 * sh) * (1.0 - fog * 0.65);
          out[o4] = cl(Math.round(128 * mod + gLine * 24), 0, 255);
          out[o4 + 1] = cl(Math.round(244 * mod), 0, 255);
          out[o4 + 2] = cl(Math.round(136 * mod + gLine * 32), 0, 255);
        } else {
          // Studio clay maquette floor with etched perspective grid & soft cast shadow
          let sh = 1.0;
          const r2 = (fx - BOUND_CX) * (fx - BOUND_CX) + (fz - BOUND_CZ) * (fz - BOUND_CZ);
          if (r2 < 6.2) {
            sh = calcSoftShadow(fx, FLOOR_Y + 0.012, fz, SHADOW_LIGHT_1[0], SHADOW_LIGHT_1[1], SHADOW_LIGHT_1[2], 3.2, mp);
          }
          const lum = mix((0.26 + 0.14 * gLine) * (0.32 + 0.68 * sh), 0.09, fog);
          out[o4] = cl(Math.round(lum * 226), 0, 255);
          out[o4 + 1] = cl(Math.round(lum * 232), 0, 255);
          out[o4 + 2] = cl(Math.round(lum * 244), 0, 255);
        }
      } else {
        if (isBase) {
          out[o4] = C_BG_VOID[0];
          out[o4 + 1] = C_BG_VOID[1];
          out[o4 + 2] = C_BG_VOID[2];
        } else if (isNorm) {
          out[o4] = 16;
          out[o4 + 1] = 18;
          out[o4 + 2] = 36;
        } else {
          out[o4] = 22;
          out[o4 + 1] = 24;
          out[o4 + 2] = 32;
        }
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 8. SEPARABLE BOX BLUR FOR CONTROLLED OPTICAL HALATION BLOOM
// ============================================================================
function boxBlur3(src: Float32Array, W: number, H: number, radius: number): Float32Array {
  const r = max(1, radius);
  const inv = 1.0 / (2 * r + 1);
  const tmp = new Float32Array(W * H * 3);
  const dst = new Float32Array(W * H * 3);

  for (let y = 0; y < H; y++) {
    const row = y * W;
    let s0 = src[row * 3] * (r + 1);
    let s1 = src[row * 3 + 1] * (r + 1);
    let s2 = src[row * 3 + 2] * (r + 1);
    for (let k = 1; k <= r; k++) {
      const idx = (row + min(W - 1, k)) * 3;
      s0 += src[idx];
      s1 += src[idx + 1];
      s2 += src[idx + 2];
    }
    for (let x = 0; x < W; x++) {
      const o = (row + x) * 3;
      tmp[o] = s0 * inv;
      tmp[o + 1] = s1 * inv;
      tmp[o + 2] = s2 * inv;
      const addIdx = (row + min(W - 1, x + r + 1)) * 3;
      const subIdx = (row + max(0, x - r)) * 3;
      s0 += src[addIdx] - src[subIdx];
      s1 += src[addIdx + 1] - src[subIdx + 1];
      s2 += src[addIdx + 2] - src[subIdx + 2];
    }
  }

  for (let x = 0; x < W; x++) {
    let s0 = tmp[x * 3] * (r + 1);
    let s1 = tmp[x * 3 + 1] * (r + 1);
    let s2 = tmp[x * 3 + 2] * (r + 1);
    for (let k = 1; k <= r; k++) {
      const idx = (min(H - 1, k) * W + x) * 3;
      s0 += tmp[idx];
      s1 += tmp[idx + 1];
      s2 += tmp[idx + 2];
    }
    for (let y = 0; y < H; y++) {
      const o = (y * W + x) * 3;
      dst[o] = s0 * inv;
      dst[o + 1] = s1 * inv;
      dst[o + 2] = s2 * inv;
      const addIdx = (min(H - 1, y + r + 1) * W + x) * 3;
      const subIdx = (max(0, y - r) * W + x) * 3;
      s0 += tmp[addIdx] - tmp[subIdx];
      s1 += tmp[addIdx + 1] - tmp[subIdx + 1];
      s2 += tmp[addIdx + 2] - tmp[subIdx + 2];
    }
  }

  return dst;
}

// ============================================================================
// 9. FULL V14 PRINT RENDERER + SELECTIVE 4x AA + HALATION BLOOM + POST-OPTICS HUD
// ============================================================================
const RGSS_OFFSETS: readonly [number, number][] = [
  [-0.375, -0.125],
  [0.125, -0.375],
  [0.375, 0.125],
  [-0.125, 0.375],
];

function renderF26(W: number, H: number, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const mp = makeMercuryParams(opts);
  const pixSize = view.s / FOCAL_REF;
  const N = W * H;

  const hdr = new Float32Array(N * 3);
  const matBuf = new Uint8Array(N);
  const edgeBuf = new Uint8Array(N);
  const sample: RaySample = { r: 0, g: 0, b: 0, mat: 0, edgeFlag: 0 };

  // ---- PASS 1: PRIMARY 3D RAYMARCHING & TRACED FLOOR REFLECTIONS ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const v = -(ry - CY_REF) / FOCAL_REF;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const u = (rx - CX_REF) / FOCAL_REF;
      const dir = unit3(
        u * CAM_RIGHT[0] + v * CAM_UP[0] + CAM_FWD[0],
        u * CAM_RIGHT[1] + v * CAM_UP[1] + CAM_FWD[1],
        u * CAM_RIGHT[2] + v * CAM_UP[2] + CAM_FWD[2],
      );
      traceFullRay(dir[0], dir[1], dir[2], pixSize, mp, true, sample);
      const i = row + px;
      const i3 = i * 3;
      hdr[i3] = sample.r;
      hdr[i3 + 1] = sample.g;
      hdr[i3 + 2] = sample.b;
      matBuf[i] = sample.mat;
      edgeBuf[i] = sample.edgeFlag;
    }
  }

  // ---- PASS 2: SELECTIVE 4x ROTATED-GRID SILHOUETTE & SPECULAR AA ----
  for (let py = 1; py < H - 1; py++) {
    const row = py * W;
    for (let px = 1; px < W - 1; px++) {
      const i = row + px;
      const m = matBuf[i];
      const matDiff =
        m !== matBuf[i - 1] ||
        m !== matBuf[i + 1] ||
        m !== matBuf[i - W] ||
        m !== matBuf[i + W];

      let needAA = matDiff;
      if (!needAA && edgeBuf[i]) {
        const i3 = i * 3;
        const lC = hdr[i3] + hdr[i3 + 1] + hdr[i3 + 2];
        const lL = hdr[(i - 1) * 3] + hdr[(i - 1) * 3 + 1] + hdr[(i - 1) * 3 + 2];
        const lR = hdr[(i + 1) * 3] + hdr[(i + 1) * 3 + 1] + hdr[(i + 1) * 3 + 2];
        const lU = hdr[(i - W) * 3] + hdr[(i - W) * 3 + 1] + hdr[(i - W) * 3 + 2];
        const lD = hdr[(i + W) * 3] + hdr[(i + W) * 3 + 1] + hdr[(i + W) * 3 + 2];
        const maxDiff = max(abs(lC - lL), abs(lC - lR), abs(lC - lU), abs(lC - lD));
        if (maxDiff > 0.58 || (m !== MAT_CHROME && edgeBuf[i] === 1)) {
          needAA = true;
        }
      }

      if (!needAA) continue;

      let ar = 0;
      let ag = 0;
      let ab = 0;
      for (let k = 0; k < 4; k++) {
        const ox = RGSS_OFFSETS[k][0];
        const oy = RGSS_OFFSETS[k][1];
        const ry = view.oy + (py + 0.5 + oy) * view.s;
        const rx = view.ox + (px + 0.5 + ox) * view.s;
        const u = (rx - CX_REF) / FOCAL_REF;
        const v = -(ry - CY_REF) / FOCAL_REF;
        const dir = unit3(
          u * CAM_RIGHT[0] + v * CAM_UP[0] + CAM_FWD[0],
          u * CAM_RIGHT[1] + v * CAM_UP[1] + CAM_FWD[1],
          u * CAM_RIGHT[2] + v * CAM_UP[2] + CAM_FWD[2],
        );
        traceFullRay(dir[0], dir[1], dir[2], pixSize * 0.65, mp, m === MAT_CHROME, sample);
        ar += sample.r;
        ag += sample.g;
        ab += sample.b;
      }
      const i3 = i * 3;
      hdr[i3] = ar * 0.25;
      hdr[i3 + 1] = ag * 0.25;
      hdr[i3 + 2] = ab * 0.25;
    }
  }

  // ---- PASS 3: CONTROLLED ACID-LIME & SPECULAR HALATION BLOOM ----
  const bright = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const i3 = i * 3;
    const r = hdr[i3];
    const g = hdr[i3 + 1];
    const b = hdr[i3 + 2];
    const lum = 0.28 * r + 0.58 * g + 0.14 * b;
    const knee = max(lum - 0.82, 0.0) / (lum + 1e-5);
    const isMag = r > g * 2.0 && b > g * 1.8;
    if (isMag) {
      // Restrained saturated hot-magenta neon skirt on foreground rave tracks
      bright[i3] = r * knee * 0.55;
      bright[i3 + 1] = g * knee * 0.18;
      bright[i3 + 2] = b * knee * 0.52;
    } else {
      // Controlled acid-lime & crisp silver halation on hero mercury highlights
      bright[i3] = r * knee * 0.82;
      bright[i3 + 1] = g * knee * 1.10;
      bright[i3 + 2] = b * knee * 0.64;
    }
  }

  const scaleY = H / REF_H;
  const rTight = max(2, Math.round(2.8 * scaleY));
  const rWide = max(5, Math.round(10.0 * scaleY));
  const bTight = boxBlur3(boxBlur3(bright, W, H, rTight), W, H, rTight);
  const bWide = boxBlur3(boxBlur3(bright, W, H, rWide), W, H, rWide);

  const rng = new Xoshiro128(0xf26c40de);
  const glareJitter = 0.98 + 0.04 * rng.nextFloat();

  // ---- PASS 4: FILMIC TONE MAPPING + RAZOR CHROME CONTRAST + BAYER MICRO-DITHER ----
  const out = new Uint8Array(N * 4);
  const expo = (1.16 + 0.10 * mp.transient) * glareJitter;
  const bloomTightAmt = 0.30 + 0.08 * mp.transient;
  const bloomWideAmt = 0.16 + 0.05 * mp.subBass;

  for (let py = 0; py < H; py++) {
    const uy = py / H - 0.46;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const i = row + px;
      const i3 = i * 3;
      const ux = px / W - 0.50;

      // Gentle vignette reinforcing pitch-dark #05050A / #0A0614 flanks & generous negative space
      const vig = cl01(1.04 - 0.55 * (ux * ux * 1.18 + uy * uy * 1.15));
      const dither = (BAYER_4X4[(py & 3) * 4 + (px & 3)] / 16.0 - 0.46875) * 0.0038;

      const c0 = (hdr[i3] + bloomTightAmt * bTight[i3] + bloomWideAmt * bWide[i3]) * expo * vig;
      const c1 = (hdr[i3 + 1] + bloomTightAmt * bTight[i3 + 1] + bloomWideAmt * bWide[i3 + 1]) * expo * vig;
      const c2 = (hdr[i3 + 2] + bloomTightAmt * bTight[i3 + 2] + bloomWideAmt * bWide[i3 + 2]) * expo * vig;

      // ACES filmic tone map + true sRGB encoding preserving pitch-black chrome valleys & electric neon peaks
      const toneMap = (x: number): number => {
        const m = max(0.0, x);
        const mapped = (m * (2.51 * m + 0.03)) / (m * (2.43 * m + 0.59) + 0.14);
        return powPos(cl01(mapped), 1.0 / 2.2);
      };

      const tr = toneMap(c0) + dither;
      const tg = toneMap(c1) + dither;
      const tb = toneMap(c2) + dither;

      const o4 = i * 4;
      out[o4] = cl(Math.round(max(tr * 255.0, C_OBSIDIAN[0])), 0, 255);
      out[o4 + 1] = cl(Math.round(max(tg * 255.0, C_OBSIDIAN[1])), 0, 255);
      out[o4 + 2] = cl(Math.round(max(tb * 255.0, C_OBSIDIAN[2])), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 5: POST-OPTICS PIXEL-SHARP SPIKED TYPOGRAPHY & HUD RETICLES (`hud !== false`) ----
  if (showHud) {
    const u = min(W, H) / 640.0;
    const m = Math.round(20 * u);

    const ring = (x0: number, y0: number, x1: number, y1: number, r: number, t: number, opacity = 1): void => {
      paintSdfRgba(
        out, W, H,
        x0 - 2, y0 - 2, x1 + 2, y1 + 2,
        (px, py) => sdRoundRectRing(px, py, x0, y0, x1, y1, r, t),
        C_LIME,
        opacity,
      );
    };
    const stroke = (ax: number, ay: number, bx: number, by: number, t: number, rgb: Rgb = C_LIME, opacity = 1): void => {
      const p = t + 2;
      paintSdfRgba(
        out, W, H,
        min(ax, bx) - p, min(ay, by) - p, max(ax, bx) + p, max(ay, by) + p,
        (px, py) => sdFlatStroke(px, py, ax, ay, bx, by, t),
        rgb,
        opacity,
      );
    };

    // Top-left spiked `MERCURY` display typography + crisp hot-magenta rule
    const cap = Math.round(52 * u);
    const hy = m + Math.round(16 * u);
    drawGroteskTextRgba(out, W, H, m, hy, 'MERCURY', C_LIME, {
      capHeightPx: cap,
      weight: 0.24,
      trackingFrac: 0.08,
      variant: 'spiked',
    });
    const ruleY = hy + cap + 22 * u;
    stroke(m, ruleY, W - m, ruleY, max(1.0, 1.5 * u), C_MAGENTA, 0.92);

    // Bottom-left caption `F26 // ACID-CHROME` + graduated acid-lime tick ruler
    const sub = max(7, Math.round(12 * u));
    drawGroteskTextRgba(out, W, H, m, H - m - sub, 'F26 // ACID-CHROME', C_HUD_WHITE, {
      capHeightPx: sub,
      weight: 0.24,
      trackingFrac: 0.08,
      variant: 'solid',
    });
    const ty = H - m - sub - 12 * u;
    const tickStep = 9 * u;
    for (let i = 0; i < 24; i++) {
      const tx = m + i * tickStep;
      if (tx > W - m - 64 * u) break;
      const tickH = (i % 4 === 0 ? 8 : 4) * u;
      stroke(tx, ty - tickH, tx, ty, max(0.9, 1.5 * u), C_LIME, 0.92);
    }

    // Centered target reticle locked onto the projected 3D mercury core
    const qx = 0.02 - EYE[0];
    const qy = 0.09 - EYE[1];
    const qz = 0.02 - EYE[2];
    const cxc = qx * CAM_RIGHT[0] + qy * CAM_RIGHT[1] + qz * CAM_RIGHT[2];
    const cyc = qx * CAM_UP[0] + qy * CAM_UP[1] + qz * CAM_UP[2];
    const czc = qx * CAM_FWD[0] + qy * CAM_FWD[1] + qz * CAM_FWD[2];
    const coreRefX = CX_REF + (cxc / czc) * FOCAL_REF;
    const coreRefY = CY_REF - (cyc / czc) * FOCAL_REF;
    const cx = Math.round((coreRefX - view.ox) / view.s);
    const cy = Math.round((coreRefY - view.oy) / view.s);

    const s = Math.round(min(W * 0.29, H * 0.24));
    const rt = max(1.0, 1.5 * u);
    const ct = max(1.2, 2.0 * u);
    ring(cx - s, cy - s, cx + s, cy + s, 14 * u, rt, 0.86);
    ring(cx - 9 * u, cy - 9 * u, cx + 9 * u, cy + 9 * u, 9 * u, rt, 0.96);
    const g = s * 0.115;
    stroke(cx - s - g, cy, cx - s + g, cy, ct, C_LIME, 0.95);
    stroke(cx + s - g, cy, cx + s + g, cy, ct, C_LIME, 0.95);
    stroke(cx, cy - s - g, cx, cy - s + g, ct, C_LIME, 0.95);
    stroke(cx, cy + s - g, cx, cy + s + g, ct, C_LIME, 0.95);

    // Bottom-right twin corner lock reticles (acid-lime frames + hot-magenta + crosshairs)
    const q = max(6, Math.round(11 * u));
    for (const [rx, ry] of [
      [W - m - q, H - m - q],
      [W - m - q * 4, H - m - q],
    ] as const) {
      ring(rx - q, ry - q, rx + q, ry + q, 4 * u, rt, 0.95);
      stroke(rx - q * 0.45, ry, rx + q * 0.45, ry, rt, C_MAGENTA, 0.95);
      stroke(rx, ry - q * 0.45, rx, ry + q * 0.45, rt, C_MAGENTA, 0.95);
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'F26',
  id: 'acidwave_liquid_chrome',
  title: 'Acidwave Liquid Mercury & Rave Grid',
  subject:
    'Raymarched 3D multi-lobe smooth-union liquid mercury cluster with pulled capillary bridges, orbiting satellite droplets, multi-bounce chrome self-reflections, and thin-film chromatic dispersion hovering over a glossy obsidian perspective rave-grid floor with real mirror reflections, soft contact shadow, controlled acid-lime halation, and post-optics spiked MERCURY typography and HUD reticles',
  render: (width = 640, height = 480, opts?: ShowcaseRenderOptions): Uint8Array => renderF26(width, height, opts),
};

/** PNG bytes of the showcase plate (used by the plate/contact-sheet tools). */
export function renderF26Png(width = 640, height = 480, opts?: ShowcaseRenderOptions): Uint8Array {
  return encodePng(width, height, SHOWCASE.render(width, height, opts));
}
