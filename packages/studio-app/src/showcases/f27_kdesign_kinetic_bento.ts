// F27 Seoul Kinetic Modular Poster (v14 Visual Art Overhaul — Original Asymmetric Billboard Composition).
// Built from the ground up as an original contemporary Seoul exhibition poster and billboard in the
// canonical F27 palette (#F6EFE2 warm cream rag, #111114 deep jet, #1F4DFF / #3B2FB8 royal cobalt,
// #FF6A13 safety tangerine, #C4F02C / #A8E600 acid-lime, and #7A2CFF electric violet):
//   - Original Asymmetric Diagonal Bento Layout (`hud !== false`):
//       * Left Editorial & Kinetic Type Rail: open archival warm-cream rag upper-left panel with
//         monumental vertical modular Hangul `서울` (bead-ring ieung) and subtle coordinate crosshair,
//         above a safety-tangerine kinetic wave-ribbon `2026.12` module and an acid-lime `SEOUL FORM`
//         badge tile with electric-violet index pill and kinetic velocity chevrons.
//       * Dominant Upper-Right Deep-Jet Hero Exhibition Window: expansive architectural stage framing
//         an original 3D raymarched perspective landmark sculpture against sweeping elliptical kinetic
//         contour lines and a bead-ring tangerine sun.
//       * Interlocking Lower-Right Accent Pair: royal-cobalt horizontal `조형` module (creating bold
//         diagonal typographic tension against vertical `서울` top-left) beside an electric-violet
//         kinetic bead-orbit and corner-arc punctuation stamp.
//   - Original Hero 3D Sculpture ("Seoul Kinetic Observation Tower & Sweeping Cantilever Pavilion"):
//       * Stepped circular-cut brutalist warm-cream concrete plaza with concentric amphitheater steps,
//         recessed dark reflecting mirror pool, deep-jet grounding plinth with electric-violet inlay,
//         and a left-flank acid-lime exhibition monolith sign.
//       * Fluted tapering cylindrical concrete core shaft carrying a sweeping cantilevered royal-cobalt
//         gallery wing with recessed curtain-wall glazing, 3D vertical brise-soleil fins, and shadowed
//         dark colonnade piers.
//       * Iconic curved two-tier futuristic observation pod: flared electric-violet ribbed soffit cone,
//         panoramic backlit acid-lime glazing drum framed by 16 dark structural mullions, and a beveled
//         royal-cobalt cantilevered roof disc with stepped parapet.
//       * Dramatic tilted 3D safety-tangerine flat-beveled orbital halo blade and parallel companion
//         ring carrying 10 sculpted orbiting kinetic spheres (acid-lime, warm cream, and violet) that
//         slash diagonally in front and behind the tower while casting true curved shadows.
//       * Tapered brushed cream-steel twin sky-spire with telemetry collars, diagonal tension stays,
//         acid-lime kinetic vane, and glowing beacon finial.
//   - Clean Full-Frame Kinetic Stage (`hud === false`) & Full ShowcaseRenderOptions:
//       * 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam (zoom/pan), audioEnergy reactivity,
//         and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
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
  drawHangulLockupRgba,
  evalBeadRingSdf,
  paintSdfRgba,
  sdRoundRect,
  sdFlatStroke,
  encodePng,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type Rgb = readonly [number, number, number];
type V3 = readonly [number, number, number];
type Sdf2 = (x: number, y: number) => number;

// ============================================================================
// 0. CANONICAL F27 PALETTE, CONSTANTS & DETERMINISTIC MATH
// ============================================================================
const ID = 'kdesign_kinetic_bento';
const REF_W = 480;
const REF_H = 360;

const C_CREAM: Rgb = [0xf6, 0xef, 0xe2];
const C_JET: Rgb = [0x11, 0x11, 0x14];
const C_TANG: Rgb = [0xff, 0x6a, 0x13];
const C_VIOLET: Rgb = [0x7a, 0x2c, 0xff];
const C_LIME: Rgb = [0xc4, 0xf0, 0x2c];
const C_COBALT: Rgb = [0x1f, 0x4d, 0xff];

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
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

const BAYER_4X4: readonly number[] = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

function hash2(ix: number, iy: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function paperTooth(x: number, y: number, scale: number, seed: number): number {
  const fx = x * scale;
  const fy = y * scale;
  const ix = floor(fx);
  const iy = floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

// ============================================================================
// 1. HEROIC ARCHITECTURAL PERSPECTIVE CAMERA & DIRECTIONAL SUNLIGHT
// ============================================================================
// Elevated heroic 3/4 view looking slightly upward at the soaring Seoul Kinetic Observation Tower
const EYE: V3 = [7.1, 4.15, 11.4];
const TARGET: V3 = [-0.05, 3.65, 0.0];
const CAM_FWD: V3 = unit3(TARGET[0] - EYE[0], TARGET[1] - EYE[1], TARGET[2] - EYE[2]);
const CAM_RIGHT: V3 = unit3(-CAM_FWD[2], 0, CAM_FWD[0]);
const CAM_UP: V3 = [
  CAM_RIGHT[1] * CAM_FWD[2] - CAM_RIGHT[2] * CAM_FWD[1],
  CAM_RIGHT[2] * CAM_FWD[0] - CAM_RIGHT[0] * CAM_FWD[2],
  CAM_RIGHT[0] * CAM_FWD[1] - CAM_RIGHT[1] * CAM_FWD[0],
];
const CAM_TOWARD: V3 = [-CAM_FWD[0], -CAM_FWD[1], -CAM_FWD[2]];

// Crisp upper-left directional sunlight casting curved halo shadows across the fluted shaft & plaza
const SUN_DIR: V3 = unit3(-0.60, 0.64, 0.48);
const FILL_DIR: V3 = unit3(0.76, 0.34, -0.55);
const RIM_DIR: V3 = unit3(-0.30, 0.25, -0.92);
const HALF_SUN: V3 = unit3(
  SUN_DIR[0] + CAM_TOWARD[0],
  SUN_DIR[1] + CAM_TOWARD[1],
  SUN_DIR[2] + CAM_TOWARD[2],
);

// Tilted 3D Kinetic Orbital Halo centered around mid-upper tower (0.0, 3.85, 0.0)
// Slashes dynamically from lower-left foreground to upper-right background
const HALO_CENTER: V3 = [0.0, 3.78, 0.0];
const HALO_R_MAIN = 2.86;
const HALO_R_OUTER = 3.24;
const H_AX = 1.08; // ~62 deg pitch from vertical so ring forms a dramatic diagonal ellipse
const H_AZ = -0.34; // ~-19.5 deg roll tilt
const CHX = cos(H_AX), SHX = sin(H_AX);
const CHZ = cos(H_AZ), SHZ = sin(H_AZ);
const HALO_U: V3 = [CHZ, SHZ, 0];
const HALO_V: V3 = [-SHZ * CHX, CHZ * CHX, SHX];
const HALO_W: V3 = [SHZ * SHX, -CHZ * SHX, CHX];

// Tight AABB enclosing tower, plaza, tilted halo rings, orbiting spheres & twin spires
const BBOX_MIN: V3 = [-4.65, -0.10, -3.75];
const BBOX_MAX: V3 = [4.65, 7.95, 3.75];

// ============================================================================
// 2. MATERIAL IDS & CANONICAL ARCHITECTURAL COLOR RAMPS
// ============================================================================
const MAT_NONE = 0;
const MAT_PLINTH_JET = 1; // Grounding dark basalt plinth, mullions, piers & tension stays
const MAT_VIOLET = 2; // Flared electric-violet ribbed observation soffit & plinth inlay
const MAT_CREAM_CONCRETE = 3; // Fluted tapering concrete shaft & stepped curved plaza
const MAT_COBALT = 4; // Sweeping royal-cobalt cantilever wing & observation roof disc
const MAT_TANG = 5; // Tilted safety-tangerine orbital halo blade & telemetry accents
const MAT_GLASS = 6; // Reflective curtain-wall glazing & dark courtyard mirror pool
const MAT_LIME = 7; // Luminous acid-lime kinetic vane, exhibition monolith & orbiting spheres
const MAT_LIME_GLOW = 8; // Backlit panoramic acid-lime observation deck glass & spire beacon
const MAT_STEEL_CREAM = 9; // Brushed cream-steel twin sky-spires & cream kinetic spheres
const MAT_TANG_GLOW = 10; // Warm exhibition gallery glow inside kiosk & under-arcade

interface ArchRamp {
  readonly base: Rgb; // Flat unlit Base Tone albedo
  readonly dark: Rgb; // Deep cool-shifted architectural shadow
  readonly mid: Rgb; // Primary facade tone
  readonly lit: Rgb; // Sunlit highlight tone
  readonly spec: number;
  readonly rough: number;
}

const MAT_RAMPS: readonly ArchRamp[] = [
  // 0: MAT_NONE
  { base: C_JET, dark: C_JET, mid: C_JET, lit: C_JET, spec: 0, rough: 16 },
  // 1: MAT_PLINTH_JET
  {
    base: [0x1c, 0x1d, 0x24],
    dark: [0x0a, 0x0b, 0x10],
    mid: [0x1b, 0x1d, 0x26],
    lit: [0x44, 0x48, 0x60],
    spec: 0.34,
    rough: 42,
  },
  // 2: MAT_VIOLET
  {
    base: [0x7a, 0x2c, 0xff],
    dark: [0x2a, 0x0a, 0x72],
    mid: [0x76, 0x2a, 0xf8],
    lit: [0xb4, 0x7e, 0xff],
    spec: 0.30,
    rough: 38,
  },
  // 3: MAT_CREAM_CONCRETE
  {
    base: [0xf4, 0xee, 0xe2],
    dark: [0x74, 0x80, 0xb2],
    mid: [0xdc, 0xda, 0xe4],
    lit: [0xfc, 0xf7, 0xee],
    spec: 0.14,
    rough: 26,
  },
  // 4: MAT_COBALT
  {
    base: [0x1f, 0x4d, 0xff],
    dark: [0x0a, 0x1a, 0x78],
    mid: [0x1f, 0x4d, 0xfc],
    lit: [0x76, 0x9e, 0xff],
    spec: 0.24,
    rough: 36,
  },
  // 5: MAT_TANG
  {
    base: [0xff, 0x6a, 0x13],
    dark: [0x7c, 0x22, 0x04],
    mid: [0xf8, 0x5e, 0x10],
    lit: [0xff, 0xa6, 0x56],
    spec: 0.28,
    rough: 36,
  },
  // 6: MAT_GLASS
  {
    base: [0x12, 0x24, 0x5c],
    dark: [0x07, 0x0d, 0x22],
    mid: [0x16, 0x2e, 0x74],
    lit: [0x86, 0xbc, 0xff],
    spec: 0.74,
    rough: 70,
  },
  // 7: MAT_LIME
  {
    base: [0xc4, 0xf0, 0x2c],
    dark: [0x42, 0x64, 0x06],
    mid: [0xb4, 0xe6, 0x14],
    lit: [0xec, 0xff, 0x7c],
    spec: 0.28,
    rough: 36,
  },
  // 8: MAT_LIME_GLOW (backlit panoramic observation deck glazing & spire beacon)
  {
    base: [0xdc, 0xf8, 0x6c],
    dark: [0x68, 0x92, 0x18],
    mid: [0xc8, 0xf2, 0x38],
    lit: [0xf8, 0xff, 0xd4],
    spec: 0.42,
    rough: 46,
  },
  // 9: MAT_STEEL_CREAM
  {
    base: [0xf6, 0xef, 0xe2],
    dark: [0x72, 0x76, 0x92],
    mid: [0xe4, 0xde, 0xd6],
    lit: [0xff, 0xfd, 0xf6],
    spec: 0.48,
    rough: 54,
  },
  // 10: MAT_TANG_GLOW
  {
    base: [0xff, 0x8c, 0x3a],
    dark: [0x70, 0x28, 0x10],
    mid: [0xf6, 0x76, 0x26],
    lit: [0xff, 0xd8, 0xa2],
    spec: 0.16,
    rough: 24,
  },
];

// ============================================================================
// 3. AUDIO-REACTIVE PARAMETERS & 3D SDF PRIMITIVES
// ============================================================================
interface ArchParams {
  readonly subBass: number;
  readonly body: number;
  readonly transient: number;
  readonly orbitSpin: number;
  readonly orbitScale: number;
  readonly glowBoost: number;
  readonly sunRingScale: number;
}

function makeArchParams(opts: ShowcaseRenderOptions): ArchParams {
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const body = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  return {
    subBass,
    body,
    transient,
    orbitSpin: 0.34 + 0.58 * body + 0.24 * transient,
    orbitScale: 1.0 + 0.045 * subBass,
    glowBoost: 0.28 * transient + 0.10 * subBass,
    sunRingScale: 1.0 + 0.07 * subBass,
  };
}

function sdBox(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
  r: number,
): number {
  const qx = abs(px - cx) - (hx - r);
  const qy = abs(py - cy) - (hy - r);
  const qz = abs(pz - cz) - (hz - r);
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  return sqrt(ox * ox + oy * oy + oz * oz) + min(max(qx, max(qy, qz)), 0) - r;
}

function sdBoundBox(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
): number {
  const qx = abs(px - cx) - hx;
  const qy = abs(py - cy) - hy;
  const qz = abs(pz - cz) - hz;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  return sqrt(ox * ox + oy * oy + oz * oz) + min(max(qx, max(qy, qz)), 0);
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
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}

function sdCylinderY(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  rad: number, hy: number, bevel: number,
): number {
  const dx = len2(px - cx, pz - cz) - (rad - bevel);
  const dy = abs(py - cy) - (hy - bevel);
  const ox = dx > 0 ? dx : 0;
  const oy = dy > 0 ? dy : 0;
  return len2(ox, oy) + min(max(dx, dy), 0) - bevel;
}

// Vertical tapered frustum / inverted cone SDF with rounded bevel
function sdFrustumY(
  px: number, py: number, pz: number,
  cx: number, y0: number, y1: number, cz: number,
  r0: number, r1: number, bevel: number,
): number {
  const h = max(1e-4, y1 - y0);
  const t = cl01((py - y0) / h);
  const rAt = mix(r0, r1, t);
  const dr = len2(px - cx, pz - cz) - (rAt - bevel);
  const dy = max(y0 - py, py - y1) + bevel;
  const ox = dr > 0 ? dr : 0;
  const oy = dy > 0 ? dy : 0;
  // Scale by 0.86 to respect Lipschitz gradient on slanted cone wall
  return (len2(ox, oy) + min(max(dr, dy), 0) - bevel) * 0.86;
}

// Rounded stadium / racetrack extruded vertically along Y (sleek curved architectural wing!)
function sdStadiumY(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  halfSpanX: number, rad: number, hy: number, bevel: number,
): number {
  const lx = abs(px - cx) - halfSpanX;
  const qx = lx > 0 ? lx : 0;
  const dr = len2(qx, pz - cz) - (rad - bevel);
  const dy = abs(py - cy) - (hy - bevel);
  const ox = dr > 0 ? dr : 0;
  const oy = dy > 0 ? dy : 0;
  return len2(ox, oy) + min(max(dr, dy), 0) - bevel;
}

// ============================================================================
// 4. HERO 3D SDF: "SEOUL KINETIC OBSERVATION TOWER & CANTILEVER PAVILION"
// ============================================================================
let gHitMat = MAT_NONE;

function evalTowerSdf(px: number, py: number, pz: number, ap: ArchParams, wantMat: boolean): number {
  let d = 1e6;
  let mat = MAT_NONE;

  // ---- A. STEPPED CIRCULAR-CUT CONCRETE PLAZA, AMPHITHEATER STAIRS & MIRROR POOL ----
  if (sdBoundBox(px, py, pz, 0.0, 0.56, 0.0, 4.55, 0.72, 3.60) < d) {
    // Deep-jet grounding basalt slab + electric-violet perimeter edge inlay
    const dBase = sdBox(px, py, pz, 0.0, 0.14, 0.0, 4.38, 0.14, 3.22, 0.04);
    if (dBase < d) { d = dBase; mat = MAT_PLINTH_JET; }
    const dInlay = sdBox(px, py, pz, 0.0, 0.17, 0.0, 4.42, 0.045, 3.26, 0.016);
    if (dInlay < d) { d = dInlay; mat = MAT_VIOLET; }

    // Stepped warm-cream architectural concrete terrace (curved stadium front-right corner!)
    const dTerraceRaw = sdBox(px, py, pz, -0.18, 0.54, -0.12, 3.82, 0.26, 2.58, 0.045);
    // Recessed courtyard reflecting water basin on front-left
    const dPoolCut = sdBox(px, py, pz, -1.92, 0.82, 1.38, 1.48, 0.11, 0.78, 0.02);
    const dTerrace = max(dTerraceRaw, -dPoolCut);
    if (dTerrace < d) { d = dTerrace; mat = MAT_CREAM_CONCRETE; }

    // Mirror reflecting basin water plane
    if (sdBoundBox(px, py, pz, -1.92, 0.74, 1.38, 1.54, 0.10, 0.84) < d) {
      const dWater = sdBox(px, py, pz, -1.92, 0.735, 1.38, 1.46, 0.02, 0.76, 0.008);
      if (dWater < d) { d = dWater; mat = MAT_GLASS; }
    }

    // Concentric curved amphitheater entrance steps sweeping around front-right plaza corner
    if (sdBoundBox(px, py, pz, 1.75, 0.54, 2.15, 2.15, 0.34, 1.25) < d) {
      const cs1 = sdCylinderY(px, py, pz, 1.55, 0.70, 1.55, 1.35, 0.10, 0.02);
      const cs2 = sdCylinderY(px, py, pz, 1.55, 0.57, 1.55, 1.58, 0.10, 0.02);
      const cs3 = sdCylinderY(px, py, pz, 1.55, 0.44, 1.55, 1.81, 0.10, 0.02);
      const cs4 = sdCylinderY(px, py, pz, 1.55, 0.33, 1.55, 2.02, 0.07, 0.016);
      const dStairs = min(min(cs1, cs2), min(cs3, cs4));
      if (dStairs < d) { d = dStairs; mat = MAT_CREAM_CONCRETE; }
    }

    // Sculpted vertical acid-lime exhibition monolith sign-kiosk on front-left plaza
    if (sdBoundBox(px, py, pz, -3.42, 1.36, 1.62, 0.52, 0.72, 0.46) < d) {
      const dKFoot = sdBox(px, py, pz, -3.42, 0.85, 1.62, 0.32, 0.06, 0.28, 0.015);
      if (dKFoot < d) { d = dKFoot; mat = MAT_PLINTH_JET; }
      const dKRaw = sdBox(px, py, pz, -3.42, 1.44, 1.62, 0.38, 0.54, 0.30, 0.028);
      const dKCut = sdBox(px, py, pz, -3.42, 1.48, 1.90, 0.23, 0.34, 0.10, 0.012);
      const dKiosk = max(dKRaw, -dKCut);
      if (dKiosk < d) { d = dKiosk; mat = MAT_LIME; }
      const dKGlass = sdBox(px, py, pz, -3.42, 1.48, 1.82, 0.22, 0.33, 0.025, 0.008);
      if (dKGlass < d) { d = dKGlass; mat = MAT_GLASS; }
      const dKPoster = sdBox(px, py, pz, -3.42, 1.50, 1.85, 0.12, 0.20, 0.016, 0.006);
      if (dKPoster < d) { d = dKPoster; mat = MAT_TANG_GLOW; }
    }
  }

  // ---- B. FLUTED CONCRETE CORE SHAFT & SWEEPING CURVED COBALT CANTILEVER GALLERY ----
  if (sdBoundBox(px, py, pz, -0.45, 2.55, -0.15, 3.65, 1.98, 2.10) < d) {
    // Tapered cylindrical warm-cream concrete core shaft rising from plaza to observation pod
    if (sdBoundBox(px, py, pz, 0.0, 2.65, 0.0, 1.25, 1.92, 1.25) < d) {
      let dCore = sdFrustumY(px, py, pz, 0.0, 0.78, 4.46, 0.0, 0.96, 0.74, 0.03);
      // 8 crisp architectural vertical shadow flutes carved cleanly around the concrete shaft
      const ang = atan2(pz, px);
      const flute = 0.024 * (0.5 + 0.5 * cos(ang * 8.0));
      dCore += flute * 0.65;
      if (dCore < d) { d = dCore; mat = MAT_CREAM_CONCRETE; }

      // Structural dark shadow-collar ring halfway up the concrete shaft
      const dCollar = sdCylinderY(px, py, pz, 0.0, 3.22, 0.0, 0.90, 0.08, 0.018);
      if (dCollar < d) { d = dCollar; mat = MAT_PLINTH_JET; }
    }

    // Sweeping cantilevered royal-cobalt curved stadium exhibition wing (y ∈ [1.58, 2.48])
    if (sdBoundBox(px, py, pz, -0.95, 2.02, -0.22, 2.85, 0.62, 1.55) < d) {
      const dWingOuter = sdStadiumY(px, py, pz, -0.95, 2.04, -0.22, 1.38, 1.24, 0.44, 0.042);
      // Recessed panoramic curtain-wall glazing band wrapping around the curved gallery facade
      const dBandCut = sdStadiumY(px, py, pz, -0.95, 2.04, -0.22, 1.42, 1.32, 0.22, 0.015);
      const dBandCore = sdStadiumY(px, py, pz, -0.95, 2.04, -0.22, 1.28, 1.06, 0.25, 0.015);
      const dWing = max(dWingOuter, -max(dBandCut, -dBandCore));
      if (dWing < d) { d = dWing; mat = MAT_COBALT; }

      // Reflective glazing drum inside the recessed gallery ribbon
      const dWGlass = sdStadiumY(px, py, pz, -0.95, 2.04, -0.22, 1.30, 1.11, 0.23, 0.012);
      if (dWGlass < d) { d = dWGlass; mat = MAT_GLASS; }

      // Rhythmic 3D vertical structural fins along front of the curved cobalt gallery wing
      if (sdBoundBox(px, py, pz, -0.95, 2.04, 0.95, 1.45, 0.28, 0.22) < d) {
        const fi = cl(Math.round((px + 2.15) / 0.48), 0, 5);
        const fx = -2.15 + fi * 0.48;
        const dFin = sdBox(px, py, pz, fx, 2.04, 0.96, 0.042, 0.24, 0.11, 0.012);
        if (dFin < d) { d = dFin; mat = MAT_COBALT; }
      }

      // Warm cream architectural parapet coping on top of the cantilevered gallery wing
      const dCoping = sdStadiumY(px, py, pz, -0.95, 2.50, -0.22, 1.32, 1.18, 0.05, 0.018);
      if (dCoping < d) { d = dCoping; mat = MAT_CREAM_CONCRETE; }
    }

    // 4 Tall dark-basalt colonnade support piers beneath the cantilevered cobalt wing
    if (sdBoundBox(px, py, pz, -1.65, 1.20, 0.18, 1.85, 0.48, 0.95) < d) {
      const p1 = sdCylinderY(px, py, pz, -2.55, 1.20, 0.35, 0.14, 0.44, 0.02);
      const p2 = sdCylinderY(px, py, pz, -1.45, 1.20, 0.55, 0.14, 0.44, 0.02);
      const p3 = sdCylinderY(px, py, pz, -2.55, 1.20, -0.65, 0.14, 0.44, 0.02);
      const p4 = sdCylinderY(px, py, pz, -1.45, 1.20, -0.65, 0.14, 0.44, 0.02);
      const dPiers = min(min(p1, p2), min(p3, p4));
      if (dPiers < d) { d = dPiers; mat = MAT_PLINTH_JET; }
    }

    // Warm recessed under-gallery exhibition lightbox glowing softly behind piers
    if (sdBoundBox(px, py, pz, -0.95, 1.22, -0.22, 0.85, 0.42, 0.65) < d) {
      const dLobby = sdBox(px, py, pz, -0.95, 1.22, -0.22, 0.68, 0.36, 0.48, 0.02);
      if (dLobby < d) { d = dLobby; mat = MAT_TANG_GLOW; }
    }
  }

  // ---- C. ICONIC CURVED TWO-TIER SEOUL OBSERVATION POD (y ∈ [4.22, 5.66]) ----
  if (sdBoundBox(px, py, pz, 0.0, 4.94, 0.0, 2.75, 0.85, 2.75) < d) {
    // Flared inverted-cone electric-violet ribbed soffit underside (y ∈ [4.24, 4.66])
    let dSoffit = sdFrustumY(px, py, pz, 0.0, 4.24, 4.66, 0.0, 0.82, 2.38, 0.04);
    // 16 sculpted radial structural soffit ribs beneath the flared observation pod
    const podAng = atan2(pz, px);
    const ribMod = 0.032 * (0.5 + 0.5 * cos(podAng * 16.0));
    dSoffit -= ribMod * 0.55;
    if (dSoffit < d) { d = dSoffit; mat = MAT_VIOLET; }

    // Recessed panoramic backlit acid-lime exhibition glazing drum (y ∈ [4.64, 5.18])
    const dObsGlass = sdCylinderY(px, py, pz, 0.0, 4.91, 0.0, 2.16, 0.27, 0.02);
    if (dObsGlass < d) { d = dObsGlass; mat = MAT_LIME_GLOW; }

    // 16 Crisp dark vertical architectural mullions ringing the backlit observation drum (O(1) sector fold!)
    const rPod = len2(px, pz);
    if (abs(rPod - 2.24) < 0.22 + d && py > 4.56 && py < 5.26) {
      const step = TAU / 16;
      const aMul = Math.round(podAng / step) * step;
      const mx = 2.23 * cos(aMul);
      const mz = 2.23 * sin(aMul);
      const dMul = sdCapsule(px, py, pz, mx, 4.64, mz, mx, 5.18, mz, 0.052, 0.052);
      if (dMul < d) { d = dMul; mat = MAT_PLINTH_JET; }
    }

    // Sleek cantilevered royal-cobalt roof disc + stepped upper mechanical crown (y ∈ [5.16, 5.62])
    const dRoofDisc = sdFrustumY(px, py, pz, 0.0, 5.16, 5.44, 0.0, 2.52, 2.26, 0.042);
    const dRoofCrown = sdCylinderY(px, py, pz, 0.0, 5.52, 0.0, 1.56, 0.12, 0.03);
    const dPodTop = min(dRoofDisc, dRoofCrown);
    if (dPodTop < d) { d = dPodTop; mat = MAT_COBALT; }

    // Crisp warm-cream architectural observation ring coping on top of roof disc
    const dRingCop = len2(abs(rPod - 2.02) - 0.06, abs(py - 5.45) - 0.035) - 0.018;
    if (dRingCop < d) { d = dRingCop; mat = MAT_CREAM_CONCRETE; }
  }

  // ---- D. DRAMATIC TILTED 3D SAFETY-TANGERINE HALO BLADE & 10 ORBITING KINETIC SPHERES ----
  const hrx = px - HALO_CENTER[0];
  const hry = py - HALO_CENTER[1];
  const hrz = pz - HALO_CENTER[2];
  const rMain = HALO_R_MAIN * ap.orbitScale;
  const rOuter = HALO_R_OUTER * ap.orbitScale;
  const distH = len3(hrx, hry, hrz);
  if (abs(distH - (rMain + rOuter) * 0.5) < 0.72 + d) {
    const lu = hrx * HALO_U[0] + hry * HALO_U[1] + hrz * HALO_U[2];
    const lv = hrx * HALO_V[0] + hry * HALO_V[1] + hrz * HALO_V[2];
    const lw = hrx * HALO_W[0] + hry * HALO_W[1] + hrz * HALO_W[2];
    const rPlane = len2(lu, lv);

    // Sculpted flat-beveled safety-tangerine architectural halo blade ring
    const qBladeR = abs(rPlane - rMain) - 0.135;
    const qBladeW = abs(lw) - 0.062;
    const dBlade = len2(max(qBladeR, 0), max(qBladeW, 0)) + min(max(qBladeR, qBladeW), 0) - 0.024;
    if (dBlade < d) { d = dBlade; mat = MAT_TANG; }

    // Sleek companion electric-violet hairline orbital track
    const dOuterTrack = len2(rPlane - rOuter, lw) - 0.040;
    if (dOuterTrack < d) { d = dOuterTrack; mat = MAT_VIOLET; }

    // 10 Sculpted 3D kinetic spheres orbiting along the companion ring (exact detMath sector folding!)
    const angRaw = atan2(lv, lu) - ap.orbitSpin;
    const step = TAU / 10;
    const sector = Math.round(angRaw / step);
    const localAng = sector * step + ap.orbitSpin;
    const sx = rOuter * cos(localAng);
    const sy = rOuter * sin(localAng);
    const idx = ((sector % 10) + 10) % 10;
    const isMajor = (idx & 1) === 0;
    const beadR = isMajor ? 0.215 : 0.145;
    const dBead = len3(lu - sx, lv - sy, lw) - beadR;
    if (dBead < d) {
      d = dBead;
      if (idx === 0 || idx === 5) {
        mat = MAT_VIOLET;
      } else if (isMajor) {
        mat = MAT_LIME;
      } else {
        mat = MAT_STEEL_CREAM;
      }
    }
  }

  // ---- E. TWIN TAPERED SKY-SPIRES, TENSION STAYS, KINETIC ACID-LIME VANE & BEACON ----
  if (sdBoundBox(px, py, pz, 0.15, 6.72, 0.0, 1.55, 1.30, 1.15) < d) {
    // Primary tapered brushed cream-steel architectural sky-spire
    const dSpire = sdCapsule(px, py, pz, 0.0, 5.56, 0.0, 0.0, 7.64, 0.0, 0.135, 0.036);
    if (dSpire < d) { d = dSpire; mat = MAT_STEEL_CREAM; }

    // Telemetry accent collars on the primary sky-spire
    const dCol1 = sdCylinderY(px, py, pz, 0.0, 6.26, 0.0, 0.22, 0.055, 0.018);
    const dCol2 = sdCylinderY(px, py, pz, 0.0, 6.82, 0.0, 0.17, 0.048, 0.016);
    const dCols = min(dCol1, dCol2);
    if (dCols < d) { d = dCols; mat = MAT_TANG; }

    // Luminous acid-lime kinetic beacon sphere crowning the main spire
    const dBeacon = len3(px, py - 7.74, pz) - 0.135;
    if (dBeacon < d) { d = dBeacon; mat = MAT_LIME_GLOW; }

    // Sculpted cantilevered acid-lime kinetic architectural fin projecting from the upper spire
    const dVane = sdBox(px, py, pz, 0.48, 6.54, 0.0, 0.44, 0.20, 0.045, 0.018);
    if (dVane < d) { d = dVane; mat = MAT_LIME; }

    // Offset secondary slender mast + twin taut 3D tension stays anchored to the roof parapet
    const dMast2 = sdCapsule(px, py, pz, -0.78, 5.58, -0.35, -0.78, 6.95, -0.35, 0.052, 0.026);
    if (dMast2 < d) { d = dMast2; mat = MAT_STEEL_CREAM; }
    const dGuy1 = sdCapsule(px, py, pz, 0.0, 6.82, 0.0, 1.48, 5.44, 0.62, 0.018, 0.018);
    const dGuy2 = sdCapsule(px, py, pz, 0.0, 6.82, 0.0, -1.35, 5.44, 0.78, 0.018, 0.018);
    const dGuys = min(dGuy1, dGuy2);
    if (dGuys < d) { d = dGuys; mat = MAT_PLINTH_JET; }
  }

  if (wantMat) gHitMat = mat;
  return d;
}

// ============================================================================
// 5. RAYMARCHER, TETRAHEDRAL NORMALS, PERSPECTIVE SHADOWS & CREVICE AO
// ============================================================================
function intersectAabb(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
): readonly [number, number] | null {
  let tmin = -1e9;
  let tmax = 1e9;

  if (abs(dx) > 1e-8) {
    const inv = 1 / dx;
    let t0 = (BBOX_MIN[0] - ox) * inv;
    let t1 = (BBOX_MAX[0] - ox) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tmin) tmin = t0;
    if (t1 < tmax) tmax = t1;
  } else if (ox < BBOX_MIN[0] || ox > BBOX_MAX[0]) {
    return null;
  }

  if (abs(dy) > 1e-8) {
    const inv = 1 / dy;
    let t0 = (BBOX_MIN[1] - oy) * inv;
    let t1 = (BBOX_MAX[1] - oy) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tmin) tmin = t0;
    if (t1 < tmax) tmax = t1;
  } else if (oy < BBOX_MIN[1] || oy > BBOX_MAX[1]) {
    return null;
  }

  if (abs(dz) > 1e-8) {
    const inv = 1 / dz;
    let t0 = (BBOX_MIN[2] - oz) * inv;
    let t1 = (BBOX_MAX[2] - oz) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tmin) tmin = t0;
    if (t1 < tmax) tmax = t1;
  } else if (oz < BBOX_MIN[2] || oz > BBOX_MAX[2]) {
    return null;
  }

  if (tmax < max(0, tmin)) return null;
  return [max(0, tmin), tmax];
}

interface RayHit {
  hit: boolean;
  t: number;
  hx: number;
  hy: number;
  hz: number;
  mat: number;
}

function marchTower(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  ap: ArchParams,
  out: RayHit,
): void {
  const span = intersectAabb(ox, oy, oz, dx, dy, dz);
  if (!span) {
    out.hit = false;
    out.t = 1e6;
    out.mat = MAT_NONE;
    return;
  }
  let t = span[0];
  const tMax = span[1];
  for (let i = 0; i < 80; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = evalTowerSdf(px, py, pz, ap, false);
    if (d < 0.0022) {
      evalTowerSdf(px, py, pz, ap, true);
      out.hit = true;
      out.t = t;
      out.hx = px;
      out.hy = py;
      out.hz = pz;
      out.mat = gHitMat;
      return;
    }
    t += d;
    if (t > tMax) break;
  }
  out.hit = false;
  out.t = 1e6;
  out.mat = MAT_NONE;
}

function calcArchNormal(px: number, py: number, pz: number, ap: ArchParams): V3 {
  const e = 0.0032;
  const d0 = evalTowerSdf(px + e, py - e, pz - e, ap, false);
  const d1 = evalTowerSdf(px - e, py - e, pz + e, ap, false);
  const d2 = evalTowerSdf(px - e, py + e, pz - e, ap, false);
  const d3 = evalTowerSdf(px + e, py + e, pz + e, ap, false);
  return unit3(
    d0 - d1 - d2 + d3,
    -d0 - d1 + d2 + d3,
    -d0 + d1 - d2 + d3,
  );
}

function calcArchShadow(
  px: number, py: number, pz: number,
  nx: number, ny: number, nz: number,
  ap: ArchParams,
): number {
  const ox = px + nx * 0.018 + SUN_DIR[0] * 0.014;
  const oy = py + ny * 0.018 + SUN_DIR[1] * 0.014;
  const oz = pz + nz * 0.018 + SUN_DIR[2] * 0.014;
  const span = intersectAabb(ox, oy, oz, SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]);
  if (!span) return 1.0;

  let res = 1.0;
  let t = 0.03;
  const tMax = min(span[1], 12.0);
  let prev = 1e6;
  for (let i = 0; i < 36; i++) {
    const h = evalTowerSdf(
      ox + SUN_DIR[0] * t,
      oy + SUN_DIR[1] * t,
      oz + SUN_DIR[2] * t,
      ap,
      false,
    );
    if (h < 0.002) return 0.0;
    const y = (h * h) / (2.0 * prev);
    const d = sqrt(max(0, h * h - y * y));
    const pen = (20.0 * d) / max(0.01, t - y);
    if (pen < res) res = pen;
    prev = h;
    t += cl(h, 0.025, 0.45);
    if (t > tMax) break;
  }
  return cl01(res);
}

function calcArchAO(
  px: number, py: number, pz: number,
  nx: number, ny: number, nz: number,
  ap: ArchParams,
): number {
  let occ = 0.0;
  let w = 0.55;
  for (let i = 1; i <= 4; i++) {
    const step = 0.055 * i * i;
    const d = evalTowerSdf(px + nx * step, py + ny * step, pz + nz * step, ap, false);
    occ += w * max(0.0, step - d);
    w *= 0.62;
  }
  return cl01(1.0 - occ * 1.40);
}

// ============================================================================
// 6. ARCHITECTURAL SHADING (4-STAGE PASS PEEL + SWISS-SEOUL PRINT SHADER)
// ============================================================================
interface ShadedRgb {
  r: number;
  g: number;
  b: number;
}

function shadeArchitecturalHit(
  hx: number, hy: number, hz: number,
  n: V3,
  rd: V3,
  mat: number,
  ap: ArchParams,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry' | 'print',
  out: ShadedRgb,
): void {
  const ramp = MAT_RAMPS[mat] ?? MAT_RAMPS[0];

  // ---- STAGE 1: BASE TONE (Flat unlit architectural material albedos) ----
  if (passPeel === 'base_tone') {
    let r = ramp.base[0];
    let g = ramp.base[1];
    let b = ramp.base[2];
    if (mat === MAT_CREAM_CONCRETE && n[1] > 0.85 && hy < 0.85) {
      const gx = abs(((hx + 4.4) / 1.05) - Math.round((hx + 4.4) / 1.05));
      const gz = abs(((hz + 3.0) / 1.05) - Math.round((hz + 3.0) / 1.05));
      if (gx < 0.022 || gz < 0.022) { r *= 0.90; g *= 0.90; b *= 0.93; }
    }
    out.r = r;
    out.g = g;
    out.b = b;
    return;
  }

  const nds = n[0] * SUN_DIR[0] + n[1] * SUN_DIR[1] + n[2] * SUN_DIR[2];
  const sh = nds > 0.01 ? calcArchShadow(hx, hy, hz, n[0], n[1], n[2], ap) : 0.0;
  const ao = calcArchAO(hx, hy, hz, n[0], n[1], n[2], ap);

  // ---- STAGE 2: NORMALS & SHADOW ----
  if (passPeel === 'normals_shadow') {
    const cnx = n[0] * CAM_RIGHT[0] + n[1] * CAM_RIGHT[1] + n[2] * CAM_RIGHT[2];
    const cny = n[0] * CAM_UP[0] + n[1] * CAM_UP[1] + n[2] * CAM_UP[2];
    const cnz = n[0] * CAM_TOWARD[0] + n[1] * CAM_TOWARD[1] + n[2] * CAM_TOWARD[2];
    const mod = (0.48 + 0.52 * (0.34 + 0.66 * sh)) * (0.46 + 0.54 * ao);
    out.r = cl((cnx * 0.5 + 0.5) * 255 * mod, 0, 255);
    out.g = cl((cny * 0.5 + 0.5) * 255 * mod, 0, 255);
    out.b = cl((cnz * 0.5 + 0.5) * 255 * mod, 0, 255);
    return;
  }

  // ---- STAGE 3: GEOMETRY (Monochrome studio architectural plaster maquette) ----
  if (passPeel === 'geometry') {
    const key = max(0, nds) * sh;
    const fill = max(0, n[0] * FILL_DIR[0] + n[1] * FILL_DIR[1] + n[2] * FILL_DIR[2]);
    const sky = 0.5 + 0.5 * n[1];
    const lum = (0.16 + 0.64 * key + 0.16 * fill + 0.11 * sky) * (0.36 + 0.64 * ao);
    out.r = cl(lum * 246, 0, 255);
    out.g = cl(lum * 240, 0, 255);
    out.b = cl(lum * 232, 0, 255);
    return;
  }

  // ---- STAGE 4: FULL V14 SWISS-SEOUL ARCHITECTURAL SCREENPRINT SHADING ----
  const keyDirect = max(0, nds) * sh;
  const fillN = max(0, n[0] * FILL_DIR[0] + n[1] * FILL_DIR[1] + n[2] * FILL_DIR[2]);
  const rimN = max(0, n[0] * RIM_DIR[0] + n[1] * RIM_DIR[1] + n[2] * RIM_DIR[2]);
  const ndv = cl01(-(n[0] * rd[0] + n[1] * rd[1] + n[2] * rd[2]));
  const fresnel = powPos(1.0 - ndv, 3.0);

  const skyLift = 0.12 * cl01(n[1] * 0.75 + 0.25) * (0.42 + 0.58 * sh);
  const directLift = 0.86 * keyDirect;
  const bounceLift = 0.14 * fillN + 0.05 * rimN;
  let tone = cl01((0.10 + skyLift + directLift + bounceLift) * (0.42 + 0.58 * ao));

  // Subtle architectural paving seams on concrete terrace top
  if (mat === MAT_CREAM_CONCRETE && n[1] > 0.85 && hy < 0.85) {
    const gx = abs(((hx + 4.4) / 1.05) - Math.round((hx + 4.4) / 1.05));
    const gz = abs(((hz + 3.0) / 1.05) - Math.round((hz + 3.0) / 1.05));
    const seam = max(1.0 - sstep(0.008, 0.028, gx), 1.0 - sstep(0.008, 0.028, gz));
    tone = cl01(tone - seam * 0.14);
  }

  let r: number;
  let g: number;
  let b: number;
  if (tone < 0.52) {
    const k = sstep(0.02, 0.52, tone);
    r = mix(ramp.dark[0], ramp.mid[0], k);
    g = mix(ramp.dark[1], ramp.mid[1], k);
    b = mix(ramp.dark[2], ramp.mid[2], k);
  } else {
    const k = sstep(0.52, 0.96, tone);
    r = mix(ramp.mid[0], ramp.lit[0], k);
    g = mix(ramp.mid[1], ramp.lit[1], k);
    b = mix(ramp.mid[2], ramp.lit[2], k);
  }

  const ndh = max(0, n[0] * HALF_SUN[0] + n[1] * HALF_SUN[1] + n[2] * HALF_SUN[2]);
  const spec = powPos(ndh, ramp.rough) * ramp.spec * (0.25 + 0.75 * sh);

  if (mat === MAT_GLASS) {
    if (n[1] > 0.85) {
      // Dark mirror reflecting pool catching cobalt sky, tangerine halo gleam & subtle ripples
      const rip = 0.5 + 0.5 * sin(hx * 5.2 + hz * 3.8);
      const reflMix = (0.34 + 0.42 * fresnel) * (0.45 + 0.55 * sh);
      r = mix(r, mix(0x24, 0xf2, rip * 0.34), reflMix * 0.65) + spec * 185;
      g = mix(g, mix(0x4a, 0x9c, rip * 0.34), reflMix * 0.72) + spec * 205;
      b = mix(b, 0xff, reflMix * 0.86) + spec * 245;
    } else {
      const diagBand = sstep(0.28, 0.88, 0.5 + 0.5 * sin((hx * 1.4 + hy * 2.2 - hz * 1.1) * 1.35));
      const sheen = (0.20 + 0.38 * diagBand) * (0.45 + 0.55 * fresnel) * (0.35 + 0.65 * ao);
      r = mix(r, 0xd8, sheen * 0.68) + spec * 185;
      g = mix(g, 0xe8, sheen * 0.74) + spec * 205;
      b = mix(b, 0xff, sheen * 0.86) + spec * 245;
    }
  } else if (mat === MAT_LIME_GLOW) {
    // Luminous backlit acid-lime panoramic observation glazing & crown beacon
    const glow = 0.76 + ap.glowBoost + 0.20 * ao;
    r = mix(r, 0xf4, cl01(glow * 0.36)) + spec * 110;
    g = mix(g, 0xff, cl01(glow * 0.52)) + spec * 130;
    b = mix(b, 0x96, cl01(glow * 0.24)) + spec * 70;
  } else if (mat === MAT_TANG_GLOW) {
    const spot = 0.64 + 0.30 * cl01((hy - 0.90) / 0.85);
    r = r * spot + 24;
    g = g * spot + 10;
    b = b * spot + 4;
  } else {
    const warmSpec = spec * 220;
    r += warmSpec * 1.02;
    g += warmSpec * 0.96;
    b += warmSpec * 0.88;

    const coolShadow = (1.0 - tone) * cl01(n[0] * 0.8 + 0.2) * 0.17;
    r += coolShadow * 28;
    g += coolShadow * 46;
    b += coolShadow * 114;

    if (mat === MAT_PLINTH_JET || mat === MAT_VIOLET || mat === MAT_STEEL_CREAM || mat === MAT_LIME || mat === MAT_TANG) {
      const edgeCatch = fresnel * (0.18 + 0.46 * max(0, nds + 0.25)) * ao;
      r += edgeCatch * 70;
      g += edgeCatch * 76;
      b += edgeCatch * 94;
    }
  }

  out.r = cl(r, 0, 255);
  out.g = cl(g, 0, 255);
  out.b = cl(b, 0, 255);
}

// ============================================================================
// 7. 3D KINETIC ARCHITECTURAL STAGE RENDERER WITH 4x RGSS AA & INK CONTOURS
// ============================================================================
const RGSS_OFFSETS: readonly (readonly [number, number])[] = [
  [-0.375, -0.125],
  [0.125, -0.375],
  [0.375, 0.125],
  [-0.125, 0.375],
];

interface StageFrame {
  readonly x0: number;
  readonly y0: number;
  readonly sw: number;
  readonly sh: number;
  readonly cx: number;
  readonly cy: number;
  readonly focalPx: number;
  readonly clip?: Sdf2;
}

function renderArchitecturalStage(
  rgba: Uint8Array,
  W: number,
  H: number,
  frame: StageFrame,
  ap: ArchParams,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry' | 'print',
  sunScreenX: number,
  sunScreenY: number,
  sunRadiusPx: number,
  contourAnchorX: number,
  contourAnchorY: number,
  contourPitchPx: number,
): void {
  const { x0, y0, sw, sh, cx, cy, focalPx, clip } = frame;
  if (sw <= 2 || sh <= 2) return;

  const isPrint = passPeel === 'print';
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';

  const bgR = isNorm ? 18 : isBase ? 20 : isPrint ? C_JET[0] : 28;
  const bgG = isNorm ? 20 : isBase ? 20 : isPrint ? C_JET[1] : 29;
  const bgB = isNorm ? 34 : isBase ? 24 : isPrint ? C_JET[2] : 34;

  const xEnd = min(W, x0 + sw);
  const yEnd = min(H, y0 + sh);
  const xStart = max(0, x0);
  const yStart = max(0, y0);

  // ---- STEP 1: DEEP-JET EXHIBITION STAGE + SWEEPING KINETIC ORBITAL CONTOUR ARCS ----
  for (let py = yStart; py < yEnd; py++) {
    const row = py * W;
    for (let px = xStart; px < xEnd; px++) {
      let cellAlpha = 1.0;
      if (clip) {
        const dc = clip(px + 0.5, py + 0.5);
        if (dc >= 0.75) continue;
        cellAlpha = cl01(0.5 - dc);
      }

      const tooth = isPrint ? (paperTooth(px, py, 0.34, 0xf271) - 0.5) * 4.0 : 0;
      let r = bgR + tooth;
      let g = bgG + tooth;
      let b = bgB + tooth * 1.1;

      const dx = (px + 0.5) - contourAnchorX;
      const dy = ((py + 0.5) - contourAnchorY) * 1.44;
      const dist = len2(dx, dy);
      const ringIdx = dist / contourPitchPx;
      const nearest = Math.round(ringIdx);
      const fracDist = abs(ringIdx - nearest) * contourPitchPx;

      const isMajor = (nearest & 3) === 0;
      const halfThick = isMajor ? max(0.52, contourPitchPx * 0.036) : max(0.35, contourPitchPx * 0.022);
      const lineCov = cl01(halfThick + 0.55 - fracDist);

      if (lineCov > 0.001 && nearest >= 1) {
        const normDist = dist / (max(sw, sh) * 1.46);
        const eyeFade = sstep(contourPitchPx * 0.9, contourPitchPx * 2.5, dist);
        const fade = cl01(1.06 - normDist * 0.54) * eyeFade;
        const baseOp = isPrint
          ? (isMajor ? 0.32 : 0.19) * fade
          : isBase
            ? 0.14 * fade
            : isNorm
              ? 0.10 * fade
              : 0.18 * fade;
        const a = lineCov * baseOp;
        const lr = isNorm ? 92 : isPrint ? (isMajor ? C_CREAM[0] : 0xb8) : 186;
        const lg = isNorm ? 98 : isPrint ? (isMajor ? C_CREAM[1] : 0xc0) : 186;
        const lb = isNorm ? 132 : isPrint ? (isMajor ? C_CREAM[2] : 0xdc) : 196;
        r = mix(r, lr, a);
        g = mix(g, lg, a);
        b = mix(b, lb, a);
      }

      if (isPrint) {
        const sdx = (px + 0.5) - sunScreenX;
        const sdy = (py + 0.5) - sunScreenY;
        const sd = len2(sdx, sdy);
        if (sd < sunRadiusPx * 2.6) {
          const halo = exp(-powPos(sd / (sunRadiusPx * 1.55), 2.2)) * (0.15 + 0.10 * ap.transient);
          r += C_TANG[0] * halo * 0.54;
          g += C_TANG[1] * halo * 0.40;
          b += C_TANG[2] * halo * 0.18;
        }
      }

      const o = (row + px) * 4;
      if (cellAlpha >= 0.999) {
        rgba[o] = cl(Math.round(r), 0, 255);
        rgba[o + 1] = cl(Math.round(g), 0, 255);
        rgba[o + 2] = cl(Math.round(b), 0, 255);
        rgba[o + 3] = 255;
      } else {
        rgba[o] = cl(Math.round(mix(rgba[o], r, cellAlpha)), 0, 255);
        rgba[o + 1] = cl(Math.round(mix(rgba[o + 1], g, cellAlpha)), 0, 255);
        rgba[o + 2] = cl(Math.round(mix(rgba[o + 2], b, cellAlpha)), 0, 255);
        rgba[o + 3] = 255;
      }
    }
  }

  // ---- STEP 2: BEAD-RING TANGERINE SUN + ARCHITECTURAL COORDINATE CROSSHAIR ----
  const ringR = sunRadiusPx * 1.54 * ap.sunRingScale;
  const beadR = sunRadiusPx * 0.132;
  const sunBound = ringR + beadR + 3;
  const sunCoreColor: Rgb = isNorm
    ? [128, 134, 245]
    : passPeel === 'geometry'
      ? [214, 210, 204]
      : C_TANG;
  const sunRingColor: Rgb = isNorm
    ? [155, 162, 232]
    : passPeel === 'geometry'
      ? [178, 174, 168]
      : C_CREAM;

  if (isPrint || passPeel === 'geometry') {
    paintSdfRgba(
      rgba, W, H,
      sunScreenX - sunBound, sunScreenY - sunBound,
      sunScreenX + sunBound, sunScreenY + sunBound,
      (x, y) => {
        const dRing = abs(len2(x - sunScreenX, y - sunScreenY) - ringR) - max(0.38, sunRadiusPx * 0.022);
        return clip ? max(dRing, clip(x, y) + 0.5) : dRing;
      },
      sunRingColor,
      isPrint ? 0.28 : 0.22,
    );
  }

  const sx0 = max(xStart, floor(sunScreenX - sunRadiusPx - 2));
  const sx1 = min(xEnd - 1, Math.ceil(sunScreenX + sunRadiusPx + 2));
  const sy0 = max(yStart, floor(sunScreenY - sunRadiusPx - 2));
  const sy1 = min(yEnd - 1, Math.ceil(sunScreenY + sunRadiusPx + 2));
  for (let py = sy0; py <= sy1; py++) {
    for (let px = sx0; px <= sx1; px++) {
      const fx = px + 0.5;
      const fy = py + 0.5;
      let d = len2(fx - sunScreenX, fy - sunScreenY) - sunRadiusPx;
      if (clip) d = max(d, clip(fx, fy) + 0.5);
      if (d >= 0.75) continue;
      const a = cl01(0.5 - d);
      let sr = sunCoreColor[0];
      let sg = sunCoreColor[1];
      let sb = sunCoreColor[2];
      if (isPrint) {
        const nx = (fx - sunScreenX) / sunRadiusPx;
        const ny = (fy - sunScreenY) / sunRadiusPx;
        const lit = cl01(0.58 - 0.26 * nx - 0.26 * ny);
        sr = mix(0xf0, 0xff, lit);
        sg = mix(0x52, 0x82, lit);
        sb = mix(0x0a, 0x24, lit);
      }
      const o = (py * W + px) * 4;
      rgba[o] = cl(Math.round(mix(rgba[o], sr, a)), 0, 255);
      rgba[o + 1] = cl(Math.round(mix(rgba[o + 1], sg, a)), 0, 255);
      rgba[o + 2] = cl(Math.round(mix(rgba[o + 2], sb, a)), 0, 255);
    }
  }

  paintSdfRgba(
    rgba, W, H,
    sunScreenX - sunBound, sunScreenY - sunBound,
    sunScreenX + sunBound, sunScreenY + sunBound,
    (x, y) => {
      const d = evalBeadRingSdf(x, y, sunScreenX, sunScreenY, ringR, 16, beadR, -PI * 0.5);
      return clip ? max(d, clip(x, y) + 0.5) : d;
    },
    sunRingColor,
    1.0,
  );

  // Subtle acid-lime drafting crosshair tick in upper-right corner of the hero stage
  if (isPrint && sw > 110) {
    const chX = x0 + sw - max(12, sw * 0.08);
    const chY = y0 + max(12, sh * 0.09);
    const chLen = max(3.5, min(sw, sh) * 0.024);
    const chT = max(0.55, min(sw, sh) * 0.003);
    paintSdfRgba(
      rgba, W, H, chX - chLen - 2, chY - chLen - 2, chX + chLen + 2, chY + chLen + 2,
      (x, y) => {
        const d = min(
          sdFlatStroke(x, y, chX - chLen, chY, chX + chLen, chY, chT),
          sdFlatStroke(x, y, chX, chY - chLen, chX, chY + chLen, chT),
        );
        return clip ? max(d, clip(x, y) + 0.5) : d;
      },
      C_LIME,
      0.78,
    );
  }

  // ---- STEP 3: PRIMARY 3D PERSPECTIVE RAYMARCHING OF THE SEOUL KINETIC TOWER ----
  const N = sw * sh;
  const rgbBuf = new Float32Array(N * 3);
  const depthBuf = new Float32Array(N).fill(1e6);
  const normBuf = new Float32Array(N * 3);
  const matBuf = new Uint8Array(N);
  const hitBuf = new Uint8Array(N);

  const hit: RayHit = { hit: false, t: 1e6, hx: 0, hy: 0, hz: 0, mat: 0 };
  const shaded: ShadedRgb = { r: 0, g: 0, b: 0 };
  const invFocal = 1.0 / focalPx;

  for (let ly = 0; ly < sh; ly++) {
    const py = y0 + ly;
    if (py < 0 || py >= H) continue;
    const v = (cy - (ly + 0.5)) * invFocal;
    const row = ly * sw;

    for (let lx = 0; lx < sw; lx++) {
      const px = x0 + lx;
      if (px < 0 || px >= W) continue;
      if (clip && clip(px + 0.5, py + 0.5) >= 0.75) continue;

      const u = ((lx + 0.5) - cx) * invFocal;
      const rd = unit3(
        u * CAM_RIGHT[0] + v * CAM_UP[0] + CAM_FWD[0],
        u * CAM_RIGHT[1] + v * CAM_UP[1] + CAM_FWD[1],
        u * CAM_RIGHT[2] + v * CAM_UP[2] + CAM_FWD[2],
      );

      marchTower(EYE[0], EYE[1], EYE[2], rd[0], rd[1], rd[2], ap, hit);
      if (!hit.hit) continue;

      const n = calcArchNormal(hit.hx, hit.hy, hit.hz, ap);
      shadeArchitecturalHit(hit.hx, hit.hy, hit.hz, n, rd, hit.mat, ap, passPeel, shaded);

      const idx = row + lx;
      const i3 = idx * 3;
      hitBuf[idx] = 1;
      matBuf[idx] = hit.mat;
      depthBuf[idx] = hit.t;
      normBuf[i3] = n[0];
      normBuf[i3 + 1] = n[1];
      normBuf[i3 + 2] = n[2];
      rgbBuf[i3] = shaded.r;
      rgbBuf[i3 + 1] = shaded.g;
      rgbBuf[i3 + 2] = shaded.b;
    }
  }

  // ---- STEP 4: SILHOUETTE, DEPTH-STEP, CREASE & MATERIAL EDGE DETECTION ----
  const edgeStrength = new Float32Array(N);
  const needAA = new Uint8Array(N);
  const creaseResScale = mix(0.50, 1.0, cl01((focalPx - 360.0) / 500.0));

  for (let ly = 1; ly < sh - 1; ly++) {
    const row = ly * sw;
    for (let lx = 1; lx < sw - 1; lx++) {
      const idx = row + lx;
      const hC = hitBuf[idx];
      const hL = hitBuf[idx - 1];
      const hR = hitBuf[idx + 1];
      const hU = hitBuf[idx - sw];
      const hD = hitBuf[idx + sw];

      if (hC !== hL || hC !== hR || hC !== hU || hC !== hD) {
        needAA[idx] = 1;
        if (hC) edgeStrength[idx] = 0.84;
        continue;
      }
      if (!hC) continue;

      const mC = matBuf[idx];
      const matEdge =
        mC !== matBuf[idx - 1] ||
        mC !== matBuf[idx + 1] ||
        mC !== matBuf[idx - sw] ||
        mC !== matBuf[idx + sw];

      const zC = depthBuf[idx];
      const maxDz = max(
        abs(zC - depthBuf[idx - 1]),
        abs(zC - depthBuf[idx + 1]),
        abs(zC - depthBuf[idx - sw]),
        abs(zC - depthBuf[idx + sw]),
      );

      const i3 = idx * 3;
      const nx = normBuf[i3], ny = normBuf[i3 + 1], nz = normBuf[i3 + 2];
      const minDot = min(
        nx * normBuf[(idx - 1) * 3] + ny * normBuf[(idx - 1) * 3 + 1] + nz * normBuf[(idx - 1) * 3 + 2],
        nx * normBuf[(idx + 1) * 3] + ny * normBuf[(idx + 1) * 3 + 1] + nz * normBuf[(idx + 1) * 3 + 2],
        nx * normBuf[(idx - sw) * 3] + ny * normBuf[(idx - sw) * 3 + 1] + nz * normBuf[(idx - sw) * 3 + 2],
        nx * normBuf[(idx + sw) * 3] + ny * normBuf[(idx + sw) * 3 + 1] + nz * normBuf[(idx + sw) * 3 + 2],
      );

      if (matEdge || maxDz > 0.38 || minDot < 0.60) {
        needAA[idx] = 2;
        if (isPrint || passPeel === 'geometry') {
          let ink = 0;
          if (maxDz > 0.52) ink = max(ink, sstep(0.50, 1.15, maxDz) * 0.72);
          if (minDot < 0.36) ink = max(ink, sstep(0.36, 0.04, minDot) * 0.42 * creaseResScale);
          const isFineDetail =
            mC === MAT_PLINTH_JET ||
            mC === MAT_GLASS ||
            mC === MAT_LIME_GLOW ||
            mC === MAT_TANG_GLOW;
          if (matEdge && !isFineDetail) ink = max(ink, 0.25 * creaseResScale);
          if (isFineDetail) ink *= 0.45;
          edgeStrength[idx] = ink;
        }
      }
    }
  }

  // ---- STEP 5: SELECTIVE 4x RGSS SUPERSAMPLING & COMPOSITE WITH INK CONTOURS ----
  const inkR = isPrint ? C_JET[0] : 34;
  const inkG = isPrint ? C_JET[1] : 34;
  const inkB = isPrint ? C_JET[2] : 40;

  for (let ly = 0; ly < sh; ly++) {
    const py = y0 + ly;
    if (py < 0 || py >= H) continue;
    const row = ly * sw;

    for (let lx = 0; lx < sw; lx++) {
      const px = x0 + lx;
      if (px < 0 || px >= W) continue;
      const idx = row + lx;
      const flag = needAA[idx];
      const isHit = hitBuf[idx] === 1;
      if (!isHit && flag === 0) continue;

      let cellAlpha = 1.0;
      if (clip) {
        const dc = clip(px + 0.5, py + 0.5);
        if (dc >= 0.75) continue;
        cellAlpha = cl01(0.5 - dc);
      }

      const o = (py * W + px) * 4;
      const stageBgR = rgba[o];
      const stageBgG = rgba[o + 1];
      const stageBgB = rgba[o + 2];

      let fr: number;
      let fg: number;
      let fb: number;
      let cov = 1.0;

      if (flag > 0) {
        let ar = 0, ag = 0, ab = 0, hits = 0;
        for (let k = 0; k < 4; k++) {
          const su = ((lx + 0.5 + RGSS_OFFSETS[k][0]) - cx) * invFocal;
          const sv = (cy - (ly + 0.5 + RGSS_OFFSETS[k][1])) * invFocal;
          const rd = unit3(
            su * CAM_RIGHT[0] + sv * CAM_UP[0] + CAM_FWD[0],
            su * CAM_RIGHT[1] + sv * CAM_UP[1] + CAM_FWD[1],
            su * CAM_RIGHT[2] + sv * CAM_UP[2] + CAM_FWD[2],
          );
          marchTower(EYE[0], EYE[1], EYE[2], rd[0], rd[1], rd[2], ap, hit);
          if (hit.hit) {
            const n = calcArchNormal(hit.hx, hit.hy, hit.hz, ap);
            shadeArchitecturalHit(hit.hx, hit.hy, hit.hz, n, rd, hit.mat, ap, passPeel, shaded);
            ar += shaded.r;
            ag += shaded.g;
            ab += shaded.b;
            hits++;
          }
        }
        if (hits === 0) continue;
        cov = hits * 0.25;
        fr = ar / hits;
        fg = ag / hits;
        fb = ab / hits;
      } else {
        const i3 = idx * 3;
        fr = rgbBuf[i3];
        fg = rgbBuf[i3 + 1];
        fb = rgbBuf[i3 + 2];
      }

      if (isPrint) {
        const tooth = (paperTooth(px, py, 0.42, 0xf273) - 0.5) * 3.8;
        const dither = (BAYER_4X4[(py & 3) * 4 + (px & 3)] / 16.0 - 0.46875) * 1.4;
        fr += tooth + dither;
        fg += tooth + dither;
        fb += tooth + dither;
      }

      const edgeInk = edgeStrength[idx];
      if (edgeInk > 0.01 && (isPrint || passPeel === 'geometry')) {
        const inkOp = edgeInk * (isPrint ? 0.72 : 0.42);
        fr = mix(fr, inkR, inkOp);
        fg = mix(fg, inkG, inkOp);
        fb = mix(fb, inkB, inkOp);
      }

      const finalAlpha = cov * cellAlpha;
      rgba[o] = cl(Math.round(mix(stageBgR, fr, finalAlpha)), 0, 255);
      rgba[o + 1] = cl(Math.round(mix(stageBgG, fg, finalAlpha)), 0, 255);
      rgba[o + 2] = cl(Math.round(mix(stageBgB, fb, finalAlpha)), 0, 255);
      rgba[o + 3] = 255;
    }
  }
}

// ============================================================================
// 8. CLEAN STAGE MODE (`hud === false`) — FULL-FRAME KINETIC EXHIBITION STAGE
// ============================================================================
function renderCleanStage(
  W: number,
  H: number,
  opts: ShowcaseRenderOptions,
  ap: ArchParams,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry' | 'print',
): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1.0 / view.s;

  const towerScreenX = (252.0 - view.ox) * invS;
  const towerScreenY = (174.0 - view.oy) * invS;
  const focalPx = 424.0 * invS;

  const sunScreenX = (86.0 - view.ox) * invS;
  const sunScreenY = (82.0 - view.oy) * invS;
  const sunRadiusPx = 31.0 * invS;

  const contourAnchorX = (420.0 - view.ox) * invS;
  const contourAnchorY = (434.0 - view.oy) * invS;
  const contourPitchPx = max(6.0, 20.0 * invS);

  renderArchitecturalStage(
    rgba,
    W,
    H,
    {
      x0: 0,
      y0: 0,
      sw: W,
      sh: H,
      cx: towerScreenX,
      cy: towerScreenY,
      focalPx,
    },
    ap,
    passPeel,
    sunScreenX,
    sunScreenY,
    sunRadiusPx,
    contourAnchorX,
    contourAnchorY,
    contourPitchPx,
  );

  return rgba;
}

// ============================================================================
// 9. ORIGINAL ASYMMETRIC K-DESIGN MODULAR BENTO BILLBOARD (`hud !== false`)
// ============================================================================
function paintTexturedSdf(
  rgba: Uint8Array,
  W: number,
  H: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  sd: Sdf2,
  c: Rgb,
  toothAmp: number,
  seed: number,
  opacity = 1.0,
): void {
  const ix0 = max(0, floor(x0) - 2);
  const iy0 = max(0, floor(y0) - 2);
  const ix1 = min(W - 1, Math.ceil(x1) + 2);
  const iy1 = min(H - 1, Math.ceil(y1) + 2);
  for (let y = iy0; y <= iy1; y++) {
    const row = y * W;
    for (let x = ix0; x <= ix1; x++) {
      const d = sd(x + 0.5, y + 0.5);
      if (d >= 0.75) continue;
      const a = cl01(0.5 - d) * opacity;
      const t = toothAmp > 0 ? (paperTooth(x, y, 0.36, seed) - 0.5) * toothAmp : 0;
      const o = (row + x) * 4;
      rgba[o] = cl(Math.round(mix(rgba[o], c[0] + t, a)), 0, 255);
      rgba[o + 1] = cl(Math.round(mix(rgba[o + 1], c[1] + t, a)), 0, 255);
      rgba[o + 2] = cl(Math.round(mix(rgba[o + 2], c[2] + t, a)), 0, 255);
      rgba[o + 3] = 255;
    }
  }
}

function renderBentoBillboard(
  W: number,
  H: number,
  opts: ShowcaseRenderOptions,
  ap: ArchParams,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry' | 'print',
): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  const isPrint = passPeel === 'print';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  // ---- PASS 0: WARM CREAM RAG PAPER GROUND (#F6EFE2) WITH ARCHIVAL COTTON FIBER ----
  const paperBase: Rgb = isNorm
    ? [128, 128, 240]
    : isGeom
      ? [238, 234, 226]
      : C_CREAM;
  const rng = new Xoshiro128(0xf27c9033);
  const fiberPhase = rng.nextFloat() * 10.0;

  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = 0; px < W; px++) {
      let grain = 0;
      if (isPrint) {
        const f1 = paperTooth(px + fiberPhase, py * 0.45, 0.22, 0xf274) - 0.5;
        const f2 = paperTooth(px * 0.55, py + fiberPhase, 0.34, 0xf275) - 0.5;
        grain = f1 * 3.2 + f2 * 2.0;
      }
      const o = (row + px) * 4;
      rgba[o] = cl(Math.round(paperBase[0] + grain), 0, 255);
      rgba[o + 1] = cl(Math.round(paperBase[1] + grain * 0.96), 0, 255);
      rgba[o + 2] = cl(Math.round(paperBase[2] + grain * 0.88), 0, 255);
      rgba[o + 3] = 255;
    }
  }

  let px0 = 0, py0 = 0, pw = W, ph = H;
  const aspect = W / H;
  if (opts.aspectMode === 'contain' && (aspect > 1.55 || aspect < 0.68)) {
    const targetAspect = aspect > 1.55 ? 4 / 3 : 4 / 5;
    if (aspect > targetAspect) {
      pw = Math.round(H * targetAspect);
      px0 = Math.round((W - pw) * 0.5);
    } else {
      ph = Math.round(W / targetAspect);
      py0 = Math.round((H - ph) * 0.5);
    }
  }

  // Bold full-presence billboard margins (clean Swiss cream space lives inside the diagonal 서울 / 조형 editorial modules!)
  const u = min(pw, ph);
  const m = Math.round(u * 0.062);
  const g = max(3, Math.round(u * 0.025));
  const rad = u * 0.024;
  const X0 = px0 + m;
  const Y0 = py0 + m;
  const X1 = px0 + pw - m;
  const Y1 = py0 + ph - m;
  const CW = X1 - X0;
  const CH = Y1 - Y0;

  const colTone = (c: Rgb, geomLum: number): Rgb => {
    if (isNorm) return [128, 134, 242];
    if (isGeom) return [geomLum, geomLum - 2, geomLum - 5];
    return c;
  };
  const pJet = colTone(C_JET, 42);
  const pCream = colTone(C_CREAM, 236);
  const pCobalt = colTone(C_COBALT, 118);
  const pViolet = colTone(C_VIOLET, 136);
  const pLime = colTone(C_LIME, 206);
  const pTang = colTone(C_TANG, 168);

  const toothAmp = isPrint ? 3.8 : 0;

  const paint = (x0: number, y0: number, x1: number, y1: number, sd: Sdf2, c: Rgb, op = 1): void => {
    paintSdfRgba(rgba, W, H, x0, y0, x1, y1, sd, c, op);
  };
  const cell = (x0: number, y0: number, x1: number, y1: number, c: Rgb, seed: number): Sdf2 => {
    const sd: Sdf2 = (x, y) => sdRoundRect(x, y, x0, y0, x1, y1, rad);
    paintTexturedSdf(rgba, W, H, x0, y0, x1, y1, sd, c, toothAmp, seed, 1.0);
    return sd;
  };
  const beads = (
    cx: number, cy: number,
    ringR: number, count: number, beadR: number,
    c: Rgb, rot = -PI * 0.5, clip?: Sdf2, op = 1.0,
  ): void => {
    const e = ringR + beadR + 2;
    paint(cx - e, cy - e, cx + e, cy + e, (x, y) => {
      const d = evalBeadRingSdf(x, y, cx, cy, ringR, count, beadR, rot);
      return clip ? max(d, clip(x, y) + 0.5) : d;
    }, c, op);
  };
  const fitText = (
    text: string,
    x0: number, y0: number, x1: number, y1: number,
    c: Rgb, capFrac: number, weight: number, trackingFrac = 0.08, align: 'left' | 'center' = 'left',
  ): readonly [number, number] => {
    const em = drawGroteskTextRgba(rgba, 0, 0, 0, 0, text, c, { capHeightPx: 1, weight, trackingFrac }).advancePx;
    const cap = max(2, floor(min((y1 - y0) * capFrac, (x1 - x0) / em)));
    const totalW = cap * em;
    const tx = align === 'center' ? Math.round((x0 + x1 - totalW) * 0.5) : Math.round(x0);
    const adv = drawGroteskTextRgba(
      rgba, W, H,
      tx,
      Math.round((y0 + y1 - cap) * 0.5),
      text,
      c,
      { capHeightPx: cap, weight, trackingFrac },
    ).advancePx;
    return [cap, adv];
  };

  // ==========================================================================
  // ASYMMETRIC 2-ZONE SEOUL BILLBOARD GRID:
  //   Left Editorial & Kinetic Type Rail (34% width):
  //     1. Top-Left OPEN Warm-Cream Rag Editorial Panel: Vertical `서울` + Swiss metadata
  //     2. Mid-Left Safety-Tangerine Kinetic Wave-Arc & `2026.12` Exhibition Tile
  //     3. Bottom-Left Acid-Lime `SEOUL FORM` Identity Tile + Violet Pill Badge
  //   Right Hero Stage & Interlocking Accent Zone (66% width):
  //     4. Towering Upper-Right Deep-Jet Architectural Stage (73% height): 3D Seoul Kinetic Tower
  //     5. Bottom-Center Royal-Cobalt Horizontal `조형` Tile (diagonal tension with vertical `서울`!)
  //     6. Bottom-Right Electric-Violet Kinetic Bead-Orbit & Corner-Sunburst Stamp
  // ==========================================================================
  const splitX = Math.round(X0 + CW * 0.378);
  const leftX1 = splitX - g;
  const leftW = leftX1 - X0;
  const rightX0 = splitX;
  const rightW = X1 - rightX0;

  // Left vertical rail row splits
  const yL1 = Math.round(Y0 + CH * 0.560); // generous open cream editorial zone for vertical `서울`!
  const yL2 = Math.round(Y0 + CH * 0.780); // tangerine kinetic wave + date tile above acid-lime identity tile

  // Right dominant stage row split
  const yR1 = Math.round(Y0 + CH * 0.700); // huge commanding upper-right hero window!
  const rightSubSplit = Math.round(rightX0 + rightW * 0.655);

  // ---- 1. TOP-LEFT OPEN CREAM EDITORIAL PANEL: MONUMENTAL VERTICAL `서울` ----
  const pad = max(4, u * 0.025);
  // Crisp thin Swiss framing rule along bottom of the open cream masthead
  const ruleH = max(0.75, u * 0.0024);
  paint(X0, yL1 - g - ruleH - 1, leftX1, yL1 - g + ruleH + 1, (_x, y) => abs(y - (yL1 - g)) - ruleH, pJet);

  // Subtle top metadata caption in royal cobalt (`SEOUL // K-MODULAR`)
  const metaH = max(5, Math.round(u * 0.026));
  drawGroteskTextRgba(rgba, W, H, Math.round(X0 + 1), Math.round(Y0 + 1), 'SEOUL // 27', pCobalt, {
    capHeightPx: metaH,
    weight: 0.22,
    trackingFrac: 0.10,
  });

  // Tiny acid-lime / tangerine registration dot pair top-right of open cream editorial panel
  if (isPrint) {
    const dotR = max(1.8, u * 0.008);
    beads(leftX1 - dotR * 1.4, Y0 + metaH * 0.55, 0, 1, dotR, pTang);
    beads(leftX1 - dotR * 4.4, Y0 + metaH * 0.55, 0, 1, dotR, pCobalt);
  }

  // Monumental vertical stacked modular Hangul `서울` with bead-ring ieung!
  const topMastY = Y0 + metaH + g * 1.4;
  const availH = (yL1 - g * 1.8) - topMastY;
  const hangS = floor(min(leftW * 0.76, availH / 2.12));
  const hangX = Math.round(X0 + (leftW - hangS) * 0.44);
  const hangY = Math.round(topMastY + (availH - hangS * 2.08) * 0.48);

  // Crisp subtle vertical cobalt rule beside `서울` + faint acid-lime kinetic echo
  if (isPrint) {
    const vx = leftX1 - max(2, leftW * 0.055);
    paint(vx - 2, topMastY, vx + 2, yL1 - g * 2.1, (x, y) => sdFlatStroke(x, y, vx, topMastY, vx, yL1 - g * 2.1, max(0.7, u * 0.0022)), pCobalt, 0.36);
    drawHangulLockupRgba(rgba, W, H, hangX + max(2, hangS * 0.05), hangY + max(1.5, hangS * 0.03), '서울', C_LIME, {
      sizePx: hangS,
      weight: 0.102,
      orientation: 'vertical',
      ieung: 'beads',
      opacity: 0.46,
    });
  }
  drawHangulLockupRgba(rgba, W, H, hangX, hangY, '서울', pJet, {
    sizePx: hangS,
    weight: 0.104,
    orientation: 'vertical',
    ieung: 'beads',
  });

  // ---- 2. MID-LEFT SAFETY-TANGERINE KINETIC WAVE-ARC & `2026.12` TILE ----
  const tangClip = cell(X0, yL1, leftX1, yL2 - g, pTang, 0xf27d);
  const tangH = yL2 - g - yL1;
  // Bold kinetic concentric wave-arcs sweeping cleanly across upper-right of the tangerine tile
  if (isPrint) {
    const ax = leftX1 + leftW * 0.06;
    const ay = yL1 - tangH * 0.06;
    const pitch = max(4.5, min(leftW, tangH) * 0.16);
    paint(X0, yL1, leftX1, yL2 - g, (x, y) => {
      const dist = len2(x - ax, y - ay);
      if (dist > leftW * 0.62) return 10;
      const f = dist / pitch;
      const dArc = abs(f - Math.round(f)) * pitch - max(0.65, pitch * 0.14);
      return max(dArc, tangClip(x, y) + 0.5);
    }, pCream, 0.42);
  }
  // Fit the FULL `2026.12` lockup cleanly with symmetric padding (zero right-edge clipping at any aspect!)
  const datePadX = pad * 0.85;
  const dateBoxW = max(12, leftW - datePadX * 2);
  const dateBoxH = max(8, tangH - pad * 0.9);
  const emFull = drawGroteskTextRgba(rgba, 0, 0, 0, 0, '2026.12', pJet, { capHeightPx: 1, weight: 0.24, trackingFrac: 0.05 }).advancePx;
  const dc = max(2, floor(min(dateBoxH * 0.56, dateBoxW / (emFull + 0.06))));
  const totalDateW = dc * (emFull + 0.04);
  const dStartX = Math.round(X0 + (leftW - totalDateW) * 0.5);
  const dStartY = Math.round((yL1 + (yL2 - g) - dc) * 0.5);
  const da = drawGroteskTextRgba(rgba, W, H, dStartX, dStartY, '2026.', pJet, { capHeightPx: dc, weight: 0.24, trackingFrac: 0.05 }).advancePx;
  drawGroteskTextRgba(
    rgba, W, H,
    Math.round(dStartX + da + dc * 0.04),
    dStartY,
    '12',
    pCream,
    { capHeightPx: dc, weight: 0.24, trackingFrac: 0.05 },
  );

  // ---- 3. BOTTOM-LEFT ACID-LIME `SEOUL FORM` IDENTITY TILE + VIOLET PILL BADGE ----
  const limeClip = cell(X0, yL2, leftX1, Y1, pLime, 0xf27b);
  const limeH = Y1 - yL2;
  // Crisp kinetic black corner quarter-arc bottom-right + stepped violet velocity bar top-left
  const pillH = max(5, Math.round(limeH * 0.22));
  const pillW = Math.round(leftW * 0.34);
  const pillX0 = X0 + pad * 0.85;
  const pillY0 = yL2 + pad * 0.80;
  paint(
    pillX0 - 1, pillY0 - 1, pillX0 + pillW + 1, pillY0 + pillH + 1,
    (x, y) => sdRoundRect(x, y, pillX0, pillY0, pillX0 + pillW, pillY0 + pillH, pillH * 0.5),
    pViolet,
  );
  fitText('K-27', pillX0 + pillH * 0.35, pillY0, pillX0 + pillW - pillH * 0.35, pillY0 + pillH, pCream, 0.58, 0.22, 0.08, 'center');

  // Kinetic velocity step bars to the right of the violet pill
  if (isPrint) {
    const vy = pillY0 + pillH * 0.5;
    const vh = max(1.6, pillH * 0.26);
    const vx0 = pillX0 + pillW + pad * 0.6;
    const vxMax = leftX1 - pad * 0.9;
    const availV = vxMax - vx0;
    if (availV > 12) {
      paint(vx0 - 1, vy - vh - 1, vx0 + availV * 0.48 + 1, vy + vh + 1, (x, y) => sdRoundRect(x, y, vx0, vy - vh * 0.5, vx0 + availV * 0.48, vy + vh * 0.5, vh * 0.4), pJet);
      paint(vx0 + availV * 0.58 - 1, vy - vh - 1, vx0 + availV * 0.80 + 1, vy + vh + 1, (x, y) => sdRoundRect(x, y, vx0 + availV * 0.58, vy - vh * 0.5, vx0 + availV * 0.80, vy + vh * 0.5, vh * 0.4), pJet, 0.72);
      beads(vx0 + availV * 0.93, vy, 0, 1, vh * 0.65, pJet, 0, limeClip);
    }
  }

  // Bold `SEOUL FORM` grotesk lockup anchored cleanly across lower half of acid-lime tile
  fitText('SEOUL FORM', X0 + pad * 0.85, pillY0 + pillH + pad * 0.2, leftX1 - pad * 0.85, Y1 - pad * 0.5, pJet, 0.44, 0.24, 0.06);

  // ---- 4. TOWERING UPPER-RIGHT DEEP-JET ARCHITECTURAL STAGE (HERO 3D SEOUL KINETIC TOWER!) ----
  const stageY1 = yR1 - g;
  const sw = rightW;
  const sh = stageY1 - Y0;
  const stageClip: Sdf2 = (x, y) => sdRoundRect(x, y, rightX0, Y0, X1, stageY1, rad);

  const camZoom = max(0.25, opts.cam?.zoom ?? 1.0);
  const camPanX = (opts.cam?.panX ?? 0) * (sw / 320.0);
  const camPanY = (opts.cam?.panY ?? 0) * (sh / 240.0);
  const focalPx = min(sw * 1.18, sh * 1.24) * camZoom;
  const towerLocalCx = sw * 0.54 + camPanX;
  const towerLocalCy = sh * 0.525 + camPanY;

  const sunR = min(sw, sh) * 0.098;
  const sunX = rightX0 + max(sw * 0.165, sunR * 2.04);
  const sunY = Y0 + max(sunR * 1.98, min(sh * 0.215, sw * 0.24));
  const contourAnchorX = rightX0 + sw * 0.86;
  const contourAnchorY = stageY1 + sh * 0.20;
  const contourPitchPx = max(5.5, u * 0.044);

  renderArchitecturalStage(
    rgba,
    W,
    H,
    {
      x0: rightX0,
      y0: Y0,
      sw,
      sh,
      cx: towerLocalCx,
      cy: towerLocalCy,
      focalPx,
      clip: stageClip,
    },
    ap,
    passPeel,
    sunX,
    sunY,
    sunR,
    contourAnchorX,
    contourAnchorY,
    contourPitchPx,
  );

  // ---- 5. BOTTOM-CENTER OPEN CREAM EDITORIAL `조형` CARD (FRAMED IN ROYAL COBALT HAIRLINE) ----
  // Creates diagonal Swiss-Seoul editorial balance with top-left `서울` on warm archival cream rag!
  const cobX1 = rightSubSplit - g;
  const cobW = cobX1 - rightX0;
  const cobH = Y1 - yR1;
  const borderHalf = max(0.85, u * 0.0028);
  paint(
    rightX0 - 2, yR1 - 2, cobX1 + 2, Y1 + 2,
    (x, y) => abs(sdRoundRect(x, y, rightX0 + borderHalf, yR1 + borderHalf, cobX1 - borderHalf, Y1 - borderHalf, rad)) - borderHalf,
    pCobalt,
  );
  const h2 = floor(min(cobH * 0.64, (cobW - pad * 1.8) / 2.16));
  const h2W = h2 * 2.08;
  const h2X = Math.round(rightX0 + (cobW - h2W) * 0.5);
  const h2Y = Math.round(yR1 + (cobH - h2) * 0.42);
  if (isPrint) {
    drawHangulLockupRgba(rgba, W, H, h2X + max(1.5, h2 * 0.045), h2Y + max(1, h2 * 0.025), '조형', C_LIME, {
      sizePx: h2,
      weight: 0.104,
      ieung: 'beads',
      opacity: 0.48,
    });
  }
  drawHangulLockupRgba(rgba, W, H, h2X, h2Y, '조형', pCobalt, {
    sizePx: h2,
    weight: 0.106,
    ieung: 'beads',
  });
  if (isPrint) {
    const uy = Y1 - pad * 0.88;
    const uh = max(1.8, u * 0.0062);
    paint(h2X - 1, uy - uh - 1, h2X + h2W * 0.56 + 1, uy + uh + 1, (x, y) => sdRoundRect(x, y, h2X, uy - uh * 0.5, h2X + h2W * 0.56, uy + uh * 0.5, uh * 0.4), pJet);
    beads(h2X + h2W - uh * 0.8, uy, 0, 1, uh * 0.78, pTang);
  }

  // ---- 6. BOTTOM-RIGHT ELECTRIC-VIOLET KINETIC BEAD-ORBIT & CORNER-ARC STAMP ----
  const vioClip = cell(rightSubSplit, yR1, X1, Y1, pViolet, 0xf27a);
  const vioW = X1 - rightSubSplit;
  const vioH = Y1 - yR1;
  const vcx = rightSubSplit + vioW * 0.48;
  const vcy = yR1 + vioH * 0.52;
  const vr = min(vioW, vioH) * 0.34;
  // Bold tangerine corner orbit arc tucked into upper-right corner of violet stamp
  beads(X1, yR1, 0, 1, vr * 0.92, pTang, 0, vioClip);
  beads(X1, yR1, 0, 1, vr * 0.46, pJet, 0, vioClip);
  if (isPrint) {
    paint(vcx - vr - 2, vcy - vr - 2, vcx + vr + 2, vcy + vr + 2, (x, y) => {
      const d = abs(len2(x - vcx, y - vcy) - vr) - max(0.35, u * 0.0014);
      return max(d, vioClip(x, y) + 0.5);
    }, pCream, 0.30);
  }
  beads(vcx, vcy, vr, 12, vr * 0.155, pCream, -PI * 0.5, vioClip);
  beads(vcx, vcy, vr * 0.50, 6, vr * 0.14, pLime, -PI * 0.5 + TAU / 12, vioClip);
  beads(vcx, vcy, 0, 1, vr * 0.21, pJet, 0, vioClip);

  // Subtle archival print corner registration crop-marks in outer warm cream margin
  if (isPrint && m >= 10) {
    const tick = max(3, Math.round(m * 0.32));
    const off = max(2, Math.round(m * 0.22));
    const st = max(0.65, u * 0.0018);
    const regLine = (ax: number, ay: number, bx: number, by: number): void => {
      paint(min(ax, bx) - 2, min(ay, by) - 2, max(ax, bx) + 2, max(ay, by) + 2, (x, y) => sdFlatStroke(x, y, ax, ay, bx, by, st), C_JET, 0.34);
    };
    regLine(X0 - off - tick, Y0, X0 - off, Y0);
    regLine(X0, Y0 - off - tick, X0, Y0 - off);
    regLine(X1 + off, Y0, X1 + off + tick, Y0);
    regLine(X1, Y0 - off - tick, X1, Y0 - off);
    regLine(X0 - off - tick, Y1, X0 - off, Y1);
    regLine(X0, Y1 + off, X0, Y1 + off + tick);
    regLine(X1 + off, Y1, X1 + off + tick, Y1);
    regLine(X1, Y1 + off, X1, Y1 + off + tick);
  }

  return rgba;
}

// ============================================================================
// 10. PUBLIC SHOWCASE & PNG EXPORTS
// ============================================================================
function render(width = 640, height = 480, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(8, floor(width));
  const H = max(8, floor(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false;
  const ap = makeArchParams(opts);

  if (!showHud) {
    return renderCleanStage(W, H, opts, ap, passPeel);
  }
  return renderBentoBillboard(W, H, opts, ap, passPeel);
}

/** PNG bytes of the plate (portrait exhibition format by default; preserved for plate/contact-sheet tools). */
export function renderF27Png(width = 640, height = 800, opts?: ShowcaseRenderOptions): Uint8Array {
  return encodePng(width, height, render(width, height, opts));
}

export const SHOWCASE: Showcase = {
  code: 'F27',
  id: ID,
  title: 'Seoul Kinetic Modular Poster',
  subject:
    'Original asymmetric Seoul exhibition billboard and modular bento poster featuring vertical 서울 and horizontal 조형 diagonal Hangul lockups with bead-ring ieung, a commanding deep-jet stage housing a 3D raymarched Seoul Kinetic Observation Tower with curved cantilevered cobalt gallery, backlit acid-lime panoramic observation pod, tilted safety-tangerine orbital halo blade with 10 orbiting kinetic spheres, stepped concrete amphitheater plaza and mirror pool, kinetic wave-ribbon 2026.12 tile, SEOUL FORM identity badge, and electric-violet orbital stamp',
  render,
};
