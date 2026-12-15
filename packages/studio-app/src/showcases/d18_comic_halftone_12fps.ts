// D18 Comic Halftone Stepped-12fps: "Neon Loop, 2 AM" (v14 Visual Art Overhaul).
// Preserves the canonical graphic-novel splash soul while rebuilding every layer through the full
// v14 deterministic 3D SDF & printmaking stack:
//   - Hero 3D SDF Sculpt (Custom Street-Racer Cyber-Bike & Crouched Rider): banked hard at 46 degrees
//     into a rain-slicked midnight canyon corner, sculpted with BOTH hollow glowing hubless rims
//     proudly exposed (clean see-through center bores, wide rear slick & front tire shoulder ribs,
//     recessed stator brake calipers), curved aerodynamic bullet-wedge crimson nose cowl with wheel-
//     well arch cutout, shark-gill fairing intake vents, yellow racing stripe & ivory lower aero
//     belly keel, double-bubble smoked windscreen with crisp specular slash, tall 3-tier pleated
//     sandan backrest with twin vertical LED tail-lights, sleek staggered upswept chrome takeyari
//     exhaust pipes routed cleanly above the rear hubless rim, and an athletic crouched rider in
//     textbook MotoGP knee-down tuck (yellow aero helmet with reflective dark visor, crimson-trimmed
//     armored suit, bent knee-out white slider, tucked boot on scraping inner footpeg).
//   - Dynamic 3-Point Perspective Urban Canyon ("Neon Loop"): low dutch-rolled camera looking up
//     flanking stepped brutalist towers with vertical pilaster ribs, rooftop antenna spires, a high
//     elevated curved expressway viaduct arch framing the canyon bend without tangents behind the
//     rider, sparse architectural window strips, sculptural crimson & yellow neon marquee signs with
//     geometric tube strokes, and rain-slicked wet asphalt with curved dashed lane lines, rubber
//     drift skid, and ripple-stretched wet neon mirror pools.
//   - Unmistakable Stepped-12fps Motion & Sparks: twin tail-light ribbons quantized into discrete
//     12fps shutter packets (notched crimson slabs, pulsing paper-white cores, stepped Ben-Day
//     strobe wakes, shutter tick bars) plus a razor-sharp footpeg spark fan.
//   - Museum-Grade Ink Spotting & CMYK Ben-Day Halftone Print: bold spotted blacks with crimson/
//     yellow neon bounce rims inside the shadow silhouette, crisp variable-weight K-plate keylines,
//     anti-aliased rotated CMYK Ben-Day dot screens (K45 / C15 / M75 / Y0), warm newsprint paper
//     gutter & tooth with dynamic front-wheel panel-border break, razor-sharp SDF caption box
//     ("NEON LOOP," / "TWO A.M.") and extruded kinetic SFX ("SKRRRT!"), and restrained negative space
//     (Gate 10 PASS) in the canonical 5-color palette (#0A0B10 -> #1D2B53 -> #FF3B2F -> #FFEC27 -> #F4EFE6).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  Xoshiro128,
  drawGroteskTextRgba,
  evalGroteskGlyphSdf,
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

// Canonical D18 paletteRamp: ['0a0b10', '1d2b53', 'ff3b2f', 'ffec27', 'f4efe6'] + accent 'ff3b2f'
const INK = 0;
const NAVY = 1;
const RED = 2;
const YEL = 3;
const PAPER = 4;

const PAL: readonly C3[] = [
  [0x0a, 0x0b, 0x10], // #0A0B10 K-plate ink black
  [0x1d, 0x2b, 0x53], // #1D2B53 midnight canyon indigo
  [0xff, 0x3b, 0x2f], // #FF3B2F electric crimson accent
  [0xff, 0xec, 0x27], // #FFEC27 hyper yellow
  [0xf4, 0xef, 0xe6], // #F4EFE6 warm newsprint rag
];

// Rotated CMYK halftone screen angles: K 45 deg, Navy/C 15 deg, Crimson/M 75 deg, Yellow/Y 0 deg
const SCREEN_CS: readonly [number, number][] = [45, 15, 75, 0, 45].map((d) => {
  const rad = (d * PI) / 180;
  return [cos(rad), sin(rad)];
});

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

function hash2(ix: number, iy: number, s: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ============================================================================
// 1. SDF PRIMITIVES & CUSTOM COMIC GLYPH SDF (INCLUDING ',' AND '!')
// ============================================================================
function sdBox(x: number, y: number, z: number, bx: number, by: number, bz: number): number {
  const qx = abs(x) - bx;
  const qy = abs(y) - by;
  const qz = abs(z) - bz;
  return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0);
}

function sdRBox(x: number, y: number, z: number, bx: number, by: number, bz: number, r: number): number {
  const qx = abs(x) - bx + r;
  const qy = abs(y) - by + r;
  const qz = abs(z) - bz + r;
  return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
}

function sdTapCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const wx = px - ax;
  const wy = py - ay;
  const wz = pz - az;
  const h = cl01((wx * ux + wy * uy + wz * uz) / (ux * ux + uy * uy + uz * uz + 1e-9));
  return len3(wx - ux * h, wy - uy * h, wz - uz * h) - (ra + (rb - ra) * h);
}

function sdEllipsoid(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const k0 = len3(px / rx, py / ry, pz / rz);
  if (k0 < 1e-6) return -min(rx, ry, rz);
  const k1 = len3(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / (k1 + 1e-9);
}

function segDist2(x: number, y: number, ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const d2 = dx * dx + dy * dy;
  const t = d2 > 1e-9 ? cl01(((x - ax) * dx + (y - ay) * dy) / d2) : 0;
  return [len2(x - ax - dx * t, y - ay - dy * t), t];
}

// Tapered 2D capsule SDF for crisp custom punctuation glyphs ('!' and ',')
function sdCap2(px: number, py: number, ax: number, ay: number, bx: number, by: number, ra: number, rb: number): number {
  const [d, t] = segDist2(px, py, ax, ay, bx, by);
  return d - (ra + (rb - ra) * t);
}

function evalComicGlyph(ch: string, u: number, v: number, weight = 0.21): number {
  if (ch === '!') {
    // Tapered bold comic exclamation bar + crisp lower diamond/dot
    const bar = sdCap2(u, v, 0.24, 0.08, 0.22, 0.66, weight * 0.68, weight * 0.42);
    const dotD = len2(u - 0.22, v - 0.90) - weight * 0.56;
    return min(bar, dotD);
  }
  if (ch === ',') {
    // Crisp graphic-novel comma with swept tail
    const head = len2(u - 0.16, v - 0.87) - weight * 0.54;
    const tail = sdCap2(u, v, 0.19, 0.89, 0.08, 1.07, weight * 0.42, weight * 0.16);
    return min(head, tail);
  }
  if (ch === '.') {
    return len2(u - 0.16, v - 0.90) - weight * 0.54;
  }
  return evalGroteskGlyphSdf(ch, u, v, weight, 'solid');
}

function comicGlyphAdvance(ch: string): number {
  if (ch === ' ') return 0.34;
  if (ch === 'I') return 0.26;
  if (ch === '!') return 0.44;
  if (ch === ',' || ch === '.') return 0.32;
  if (ch === 'W' || ch === 'M') return 0.88;
  return 0.66;
}

// Artifact-free per-glyph caption text SDF in pixel units (no bounding-box hairline!)
function evalComicLineSdf(px: number, py: number, x0: number, y0: number, text: string, capH: number, weight: number, tracking: number): number {
  const uAll = (px - x0) / capH;
  const vAll = (py - y0) / capH;
  if (vAll < -0.5 || vAll > 1.5) return 1e3;
  let pen = 0;
  let best = 1e3;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const adv = comicGlyphAdvance(ch);
    if (ch !== ' ' && uAll >= pen - 0.45 && uAll <= pen + adv + 0.45) {
      const d = evalComicGlyph(ch, uAll - pen, vAll, weight);
      if (d < best) best = d;
    }
    pen += adv + tracking;
  }
  return best * capH;
}

function measureComicLineWidth(text: string, capH: number, tracking: number): number {
  let pen = 0;
  for (let i = 0; i < text.length; i++) {
    pen += comicGlyphAdvance(text[i]) + (i + 1 < text.length ? tracking : 0);
  }
  return pen * capH;
}

// ============================================================================
// 2. CAMERA, 46-DEGREE BANKED BIKE POSE & TURN ARC KINEMATICS
// ============================================================================
// Low hero camera (42 cm), pitched up + dutch-rolled for dramatic 3-point urban canyon perspective
const CAM: V3 = [0.0, 0.42, 0.0];
const PITCH = 0.17;
const ROLL = -0.115;
const CP = cos(PITCH);
const SP = sin(PITCH);
const CR = cos(ROLL);
const SR = sin(ROLL);
const CUP: V3 = [0, CP, -SP];
const CFW: V3 = [0, SP, CP];
const K_REF = 0.875 * REF_H; // 315 px focal length in 480x360 ref space

// Bike pose: heroic 3/4 side-front angle sweeping from mid-left toward foreground-right,
// banked exactly 46 degrees (0.8029 rad) toward the inside of the turn (toward camera-left).
const LEAN = (46 * PI) / 180;
const SIN_LEAN = sin(LEAN);
const COS_LEAN = cos(LEAN);

const BF: V3 = unit3(0.83, 0.0, -0.558); // heroic 3/4 side-front angle exposing full wheelbase!
const SH: V3 = [BF[2], 0, -BF[0]]; // inward turn radial vector (toward camera-left)
const BU: V3 = [SIN_LEAN * SH[0], COS_LEAN, SIN_LEAN * SH[2]]; // bike local +Y (tilts toward camera)
const BS: V3 = [COS_LEAN * SH[0], -SIN_LEAN, COS_LEAN * SH[2]]; // bike local +Z (inside lean side)

// World origin of bike chassis: placed so both hubless wheels read crisply and front tire breaks border
const BO: V3 = [0.34, 0.032, 2.86];
const TURN_R = 7.6;
const TC: V3 = [BO[0] + TURN_R * SH[0], 0, BO[2] + TURN_R * SH[2]];

function bikeToWorld(lx: number, ly: number, lz: number): V3 {
  return [
    BO[0] + lx * BF[0] + ly * BU[0] + lz * BS[0],
    BO[1] + lx * BF[1] + ly * BU[1] + lz * BS[1],
    BO[2] + lx * BF[2] + ly * BU[2] + lz * BS[2],
  ];
}

// Project a world point into reference coordinates [rx, ry, camDist]
function projectWorldToRef(p: V3): V3 {
  const qx = p[0] - CAM[0];
  const qy = p[1] - CAM[1];
  const qz = p[2] - CAM[2];
  const zc = qy * CFW[1] + qz * CFW[2];
  if (zc <= 0.05) return [0, 0, -1];
  const u = qx / zc;
  const v = (qy * CUP[1] + qz * CUP[2]) / zc;
  const rx = REF_W * 0.5 + K_REF * (u * CR + v * SR);
  const ry = REF_H * 0.5 - K_REF * (-u * SR + v * CR);
  return [rx, ry, len3(qx, qy, qz)];
}

// ============================================================================
// 3. MATERIAL IDS & HERO 3D SDF CYBER-BIKE + CROUCHED RIDER
// ============================================================================
const M_SKY = 0;
const M_TIRE = 1;
const M_ARMOR = 2; // Crimson sculpted aerodynamic fairing / tank / tail shell
const M_IVORY = 3; // Warm newsprint ivory lower aero belly, sandan pleated bolster, knee slider
const M_MECH = 4; // Dark mechanical frame, engine block ribs, forks, stator calipers, seat
const M_SUIT = 5; // Rider midnight armored racing suit with crimson pauldrons
const M_HELM = 6; // Rider aerodynamic racing helmet (yellow + dark visor + crimson stripe)
const M_GLASS = 7; // Double-bubble smoked windscreen
const M_PIPE = 8; // Sleek twin upswept chrome takeyari exhaust pipes
const M_TAIL = 9; // Twin vertical crimson LED tail-lights on sandan backrest
const M_HEAD = 10; // Dual-slit glowing cyber headlamp
const M_RIM = 11; // Glowing electric-yellow hubless inner orbital rims
const M_GROUND = 12; // Rain-slicked wet asphalt corner
const M_BLDG = 13; // Urban canyon skyscrapers & high elevated viaduct
const M_NEON_R = 14; // Crimson neon marquee signs
const M_NEON_Y = 15; // Yellow neon marquee signs

const isBikeMat = (m: number): boolean => m >= M_TIRE && m <= M_RIM;
const emissiveInk = (m: number): number =>
  m === M_TAIL || m === M_NEON_R ? RED : m === M_HEAD || m === M_RIM || m === M_NEON_Y ? YEL : -1;

// Precomputed rotations for key sloped chassis parts
const SANDAN_CA = cos(0.36);
const SANDAN_SA = sin(0.36);
const SCREEN_CA = cos(-0.62);
const SCREEN_SA = sin(-0.62);
const TAIL_CA = cos(0.22);
const TAIL_SA = sin(0.22);
const BELLY_CA = cos(-0.14);
const BELLY_SA = sin(-0.14);

// Rider athletic knee-down MotoGP tuck landmarks in bike local space
const HELM_C: V3 = [0.22, 1.07, 0.02];
const TORSO_A: V3 = [-0.34, 0.85, 0.0];
const TORSO_B: V3 = [0.06, 0.99, 0.01];
const ARM_SH: V3 = [0.05, 0.98, 0.165];
const ARM_EL: V3 = [0.24, 0.82, 0.225];
const ARM_WR: V3 = [0.49, 0.80, 0.195];
// Inside leg (+lz): authentic bent-knee-out '<' MotoGP tuck (knee slider forward-out, boot tucked back on peg!)
const LEG_IN_HIP: V3 = [-0.36, 0.78, 0.13];
const LEG_IN_KNEE: V3 = [0.08, 0.55, 0.41];
const LEG_IN_FOOT: V3 = [-0.34, 0.37, 0.24];
// Outside leg (-lz): tucked snugly against tank & rearset
const LEG_OUT_HIP: V3 = [-0.36, 0.78, -0.13];
const LEG_OUT_KNEE: V3 = [0.04, 0.63, -0.22];
const LEG_OUT_FOOT: V3 = [-0.32, 0.39, -0.18];

let gMat = M_SKY;

function mapBike(px: number, py: number, pz: number): number {
  const qx = px - BO[0];
  const qy = py - BO[1];
  const qz = pz - BO[2];
  const x = qx * BF[0] + qy * BF[1] + qz * BF[2];
  const y = qx * BU[0] + qy * BU[1] + qz * BU[2];
  const z = qx * BS[0] + qy * BS[1] + qz * BS[2];

  // Fast bounding sphere early-out around entire bike + tall pipes + rider
  const bound = len3(x + 0.05, y - 0.74, z) - 1.85;
  if (bound > 0.22) {
    gMat = M_MECH;
    return bound;
  }

  const az = abs(z);
  let d = 1e9;
  let m = M_MECH;

  const take = (v: number, mm: number): void => {
    if (v < d) {
      d = v;
      m = mm;
    }
  };

  // ---- 1. TWIN EXPOSED HOLLOW HUBLESS WHEELS (FRONT +0.86, REAR -0.84) ----
  // Wide circular empty bores so you see the dark road right through both glowing yellow rims!
  for (let wi = 0; wi < 2; wi++) {
    const wx = wi === 0 ? 0.86 : -0.84;
    const ux = x - wx;
    const uy = y - 0.36;
    const rr = len2(ux, uy);
    const tireMajor = wi === 0 ? 0.285 : 0.295;
    const tireMinor = wi === 0 ? 0.072 : 0.094;
    const ang = atan2(uy, ux);
    const tread = 0.0028 * sin(ang * 26);
    take(len2(rr - tireMajor, z) - tireMinor + tread, M_TIRE);
    // Glowing electric-yellow hubless inner orbital ring
    const rimMajor = wi === 0 ? 0.214 : 0.218;
    take(len2(rr - rimMajor, z) - 0.025, M_RIM);
    // Compact dark stator brake caliper hugging only the upper-inner quadrant of the hubless ring
    if ((wi === 0 && ux < -0.02 && uy > -0.04) || (wi === 1 && ux > 0.04 && uy > -0.02)) {
      take(len2(rr - (rimMajor - 0.024), az - 0.042) - 0.020, M_MECH);
    }
  }

  // ---- 2. SCULPTED AERODYNAMIC BULLET-WEDGE FAIRING & FUEL TANK (CONTINUOUS, ZERO FLOATING NUBS!) ----
  // Smooth curved upper fuel tank with sculpted knee recess
  const tankBody = sdEllipsoid(x - 0.06, y - 0.69, z, 0.46, 0.175, 0.195);
  // Sleek aerodynamic bullet-wedge nose sweeping smoothly forward above the front hubless wheel
  const noseUpper = sdTapCap(x, y, z, 0.24, 0.74, 0.0, 0.94, 0.71, 0.0, 0.172, 0.072);
  // Sculpted side cheek aero-wings giving aggressive width & curved highlight ridges
  const cheekWing = sdTapCap(x, y, az, 0.14, 0.58, 0.142, 0.76, 0.60, 0.095, 0.092, 0.055);
  let dFairing = smin(smin(tankBody, noseUpper, 0.065), cheekWing, 0.055);
  // Carve crisp snug front wheel-well arch cutout around the front tire (never severs the nose brow!)
  const frontArchCut = len2(x - 0.86, y - 0.36) - 0.368;
  dFairing = smax(dFairing, -frontArchCut, 0.020);
  // Sculpted recessed shark-gill intake slot along the crimson side fairing
  if (az > 0.12 && x > 0.22 && x < 0.66 && y > 0.48 && y < 0.72) {
    const gill = sdRBox(x - 0.44, y - 0.59, az - 0.185, 0.14, 0.026, 0.028, 0.010);
    dFairing = smax(dFairing, -gill, 0.012);
  }
  take(dFairing, M_ARMOR);

  // Swept crimson tail cowl (lifted crisply above the rear hubless tire!)
  {
    const tx = x + 0.66;
    const ty = y - 0.72;
    const tailCowl = sdRBox(tx * TAIL_CA + ty * TAIL_SA, -tx * TAIL_SA + ty * TAIL_CA, z, 0.28, 0.082, 0.15, 0.042);
    const rearArchCut = len2(x + 0.84, y - 0.36) - 0.41;
    take(smax(tailCowl, -rearArchCut, 0.02), M_ARMOR);
  }

  // Sleek ivory lower aerodynamic chin/belly cowl running cleanly between the two hubless wheels
  {
    const bx = x - 0.10;
    const by = y - 0.32;
    const belly = sdRBox(bx * BELLY_CA + by * BELLY_SA, -bx * BELLY_SA + by * BELLY_CA, z, 0.34, 0.072, 0.165, 0.032);
    take(belly, M_IVORY);
  }

  // Visible dark mechanical engine core, radiator ribs, upper swingarm & inverted front fork struts
  const engCore = sdRBox(x - 0.02, y - 0.48, z, 0.28, 0.135, 0.138, 0.024);
  const swingUpper = sdTapCap(x, y, az, -0.26, 0.44, 0.105, -0.68, 0.52, 0.115, 0.038, 0.028);
  const forkStrut = sdTapCap(x, y, az, 0.70, 0.46, 0.105, 0.50, 0.82, 0.095, 0.030, 0.036);
  const clipOnBar = sdTapCap(x, y, az, 0.50, 0.82, 0.09, 0.48, 0.80, 0.225, 0.020, 0.016);
  const saddle = sdRBox(x + 0.46, y - 0.74, z, 0.24, 0.048, 0.138, 0.026);
  take(min(min(engCore, swingUpper), min(min(forkStrut, clipOnBar), saddle)), M_MECH);

  // Curved double-bubble smoked racing windscreen
  {
    const wx = x - 0.50;
    const wy = y - 0.84;
    const rx = wx * SCREEN_CA + wy * SCREEN_SA;
    const ry = -wx * SCREEN_SA + wy * SCREEN_CA;
    take(sdEllipsoid(rx, ry, z, 0.22, 0.042, 0.128), M_GLASS);
  }

  // ---- 3. TALL 3-TIER PLEATED SANDAN BACKREST + TWIN VERTICAL LED TAIL-LIGHTS ----
  {
    const sx = x + 0.94;
    const sy = y - 1.07;
    const ux = sx * SANDAN_CA + sy * SANDAN_SA;
    const uy = -sx * SANDAN_SA + sy * SANDAN_CA;
    // Deep crisp 3-tier tuck-and-roll pleated cushion ribs along the ivory sandan bolster
    const pleat = 0.015 * cos(uy * 29.0);
    const bolster = sdRBox(ux - 0.015 + pleat, uy, z, 0.048, 0.31, 0.128, 0.026);
    const backShell = sdRBox(ux + 0.048, uy, z, 0.034, 0.30, 0.122, 0.020);
    take(bolster, M_IVORY);
    take(backShell, M_ARMOR);
    // Twin glowing vertical crimson LED tail-lights inset into the backrest rear shell
    take(sdRBox(ux + 0.082, uy - 0.02, az - 0.064, 0.022, 0.17, 0.030, 0.009), M_TAIL);
  }

  // Dual-slit glowing cyber-headlamp cleanly embedded in the nose brow ABOVE the front hubless tire!
  take(sdRBox(x - 0.95, y - 0.72, az - 0.040, 0.036, 0.028, 0.036, 0.011), M_HEAD);

  // ---- 4. SLEEK TWIN UPSWEPT CHROME TAKEYARI EXHAUST PIPES (ROUTED ABOVE REAR WHEEL!) ----
  // Routed gracefully above the rear hubless wheel line so the rear wheel remains proudly exposed!
  const pMid = sdTapCap(x, y, az, -0.34, 0.45, 0.152, -0.66, 0.62, 0.168, 0.026, 0.030);
  const pUp = sdTapCap(x, y, az, -0.66, 0.62, 0.168, -1.24, 1.44, 0.182, 0.029, 0.036);
  const pTip = sdTapCap(x, y, az, -1.16, 1.33, 0.180, -1.32, 1.56, 0.188, 0.038, 0.048);
  const pAll = smin(pMid, min(pUp, pTip), 0.03);
  const pBore = sdTapCap(x, y, az, -1.24, 1.44, 0.184, -1.38, 1.64, 0.192, 0.022, 0.034);
  take(max(pAll, -pBore), M_PIPE);

  // Scraping inner footpeg positioned cleanly behind the knee at the tucked racing boot!
  take(sdTapCap(x, y, z, -0.34, 0.36, 0.14, -0.35, 0.30, 0.33, 0.022, 0.014), M_PIPE);

  // ---- 5. ATHLETIC CROUCHED RIDER IN KNEE-DOWN RACING TUCK ----
  const torsoCore = sdTapCap(x, y, z, TORSO_A[0], TORSO_A[1], TORSO_A[2], TORSO_B[0], TORSO_B[1], TORSO_B[2], 0.132, 0.152);
  const speedHump = sdEllipsoid(x + 0.08, y - 1.07, z, 0.19, 0.082, 0.098);
  const hipSeat = sdEllipsoid(x + 0.36, y - 0.80, z, 0.145, 0.10, 0.148);
  const upperArm = sdTapCap(x, y, az, ARM_SH[0], ARM_SH[1], ARM_SH[2], ARM_EL[0], ARM_EL[1], ARM_EL[2], 0.064, 0.052);
  const foreArm = sdTapCap(x, y, az, ARM_EL[0], ARM_EL[1], ARM_EL[2], ARM_WR[0], ARM_WR[1], ARM_WR[2], 0.050, 0.042);
  const dUpper = smin(smin(torsoCore, speedHump, 0.048), hipSeat, 0.048);
  const dArms = smin(upperArm, foreArm, 0.028);
  take(smin(dUpper, dArms, 0.038), M_SUIT);

  // Asymmetric bent-knee-out '<' legs: exposes both rear wheel & sculpted side fairing!
  const lHip = z >= 0 ? LEG_IN_HIP : LEG_OUT_HIP;
  const lKnee = z >= 0 ? LEG_IN_KNEE : LEG_OUT_KNEE;
  const lFoot = z >= 0 ? LEG_IN_FOOT : LEG_OUT_FOOT;
  const thigh = sdTapCap(x, y, z, lHip[0], lHip[1], lHip[2], lKnee[0], lKnee[1], lKnee[2], 0.084, 0.064);
  const shin = sdTapCap(x, y, z, lKnee[0], lKnee[1], lKnee[2], lFoot[0], lFoot[1], lFoot[2], 0.058, 0.044);
  const boot = sdRBox(x - (lFoot[0] + 0.04), y - (lFoot[1] - 0.02), z - lFoot[2], 0.085, 0.038, 0.044, 0.020);
  take(smin(smin(thigh, shin, 0.032), boot, 0.02), M_SUIT);

  // Crisp ivory knee slider puck on inside bent knee
  if (z > 0.22) {
    take(sdEllipsoid(x - LEG_IN_KNEE[0] + 0.01, y - LEG_IN_KNEE[1] + 0.01, z - (LEG_IN_KNEE[2] + 0.042), 0.056, 0.042, 0.030), M_IVORY);
  }

  // Sculpted aerodynamic racing helmet (egg-dome + chin spoiler + rear aero fin)
  const hMain = sdEllipsoid(x - HELM_C[0], y - HELM_C[1], z - HELM_C[2], 0.182, 0.145, 0.132);
  const hChin = sdEllipsoid(x - (HELM_C[0] + 0.115), y - (HELM_C[1] - 0.044), z - HELM_C[2], 0.102, 0.068, 0.092);
  const hSpoiler = sdRBox(x - (HELM_C[0] - 0.145), y - (HELM_C[1] + 0.032), z - HELM_C[2], 0.062, 0.026, 0.068, 0.014);
  take(smin(smin(hMain, hChin, 0.032), hSpoiler, 0.022), M_HELM);

  gMat = m;
  return d;
}

// ============================================================================
// 4. 3-POINT PERSPECTIVE URBAN CANYON ("NEON LOOP") & HIGH ELEVATED VIADUCT
// ============================================================================
// Buildings: [cx, cz, hx, hz, height, setbackH, hasSpire]
const BLDGS: readonly [number, number, number, number, number, number, number][] = [
  // Left canyon wall (steep converging towers)
  [-10.4, 9.2, 2.8, 3.2, 26.0, 17.0, 0],
  [-11.2, 17.2, 3.2, 4.0, 40.0, 26.0, 1],
  [-10.8, 27.6, 3.0, 4.6, 28.0, 19.0, 0],
  [-13.0, 40.0, 4.2, 5.2, 50.0, 34.0, 1],
  // Right canyon wall
  [10.0, 9.6, 2.8, 3.4, 30.0, 20.0, 0],
  [11.0, 19.6, 3.4, 4.6, 24.0, 16.0, 0],
  [10.6, 31.4, 3.4, 5.0, 44.0, 30.0, 1],
  [13.6, 46.0, 4.5, 4.8, 35.0, 24.0, 0],
  // Distant recessed canyon towers (framing an open breathable zenith V-sky!)
  [-5.2, 58.0, 4.0, 4.5, 31.0, 21.0, 1],
  [5.6, 60.0, 4.2, 4.5, 27.0, 18.0, 0],
];

// Disciplined sculptural neon marquee signs (zero tangents behind exhaust tips or helmet!)
const NEONS: readonly [number, number, number, number, number, number, number][] = [
  // Left canyon: high crimson vertical & elevated yellow marquee well above the takeyari tips
  [-7.25, 10.6, 8.8, 0.40, 2.8, 0.14, M_NEON_R],
  [-7.75, 10.6, 17.0, 0.12, 0.34, 3.4, M_NEON_Y],
  [-7.35, 17.6, 16.2, 0.48, 3.4, 0.14, M_NEON_Y],
  // Right canyon: bold iconic upper-right vertical yellow marquee + crimson horizontal/vertical accents
  [6.80, 7.6, 10.6, 0.46, 2.35, 0.14, M_NEON_Y],
  [7.25, 6.4, 19.6, 0.12, 0.28, 3.8, M_NEON_R],
  [6.85, 15.8, 29.8, 0.56, 3.8, 0.14, M_NEON_R],
  // High elevated expressway viaduct central crimson loop banner (well above rider helmet!)
  [0.2, 11.75, 29.2, 3.8, 0.62, 0.14, M_NEON_R],
];

function mapCity(px: number, py: number, pz: number): number {
  let d = 1e9;
  let m = M_BLDG;

  if (pz > 4.2) {
    for (let k = 0; k < BLDGS.length; k++) {
      const [cx, cz, hx, hz, h, sh, spire] = BLDGS[k];
      const dx = abs(px - cx) - hx;
      const dz = abs(pz - cz) - hz;
      if (dx > d || dz > d) continue;
      let e = sdBox(px - cx, py - sh * 0.5, pz - cz, hx, sh * 0.5, hz);
      const upperH = h - sh;
      if (upperH > 0.5) {
        const u = sdBox(px - cx, py - (sh + upperH * 0.5), pz - cz, hx * 0.78, upperH * 0.5, hz * 0.80);
        if (u < e) e = u;
      }
      if (spire && py > h - 1.0) {
        const sp = sdBox(px - cx, py - (h + 4.8), pz - cz, 0.16, 4.8, 0.16);
        if (sp < e) e = sp;
      }
      if (e < d) {
        d = e;
        m = M_BLDG;
      }
    }

    // High elevated "Neon Loop" expressway viaduct spanning the deep canyon (raised cleanly above rider!)
    if (pz > 24.5 && pz < 36.5) {
      const deckZ = 31.0 - 0.022 * px * px;
      const deck = sdBox(px, py - 10.6, pz - deckZ, 13.5, 0.68, 1.85);
      const pierL = sdBox(px + 6.9, py - 5.3, pz - deckZ, 0.92, 5.3, 1.35);
      const pierR = sdBox(px - 7.1, py - 5.3, pz - deckZ, 0.92, 5.3, 1.35);
      const vDist = min(deck, min(pierL, pierR));
      if (vDist < d) {
        d = vDist;
        m = M_BLDG;
      }
    }

    // Sculptural neon marquee signs
    for (let k = 0; k < NEONS.length; k++) {
      const [nx, ny, nz, hx, hy, hz, mm] = NEONS[k];
      if (abs(px - nx) - hx > d || abs(pz - nz) - hz > d) continue;
      const e = sdRBox(px - nx, py - ny, pz - nz, hx, hy, hz, 0.03);
      if (e < d) {
        d = e;
        m = mm;
      }
    }
  }

  gMat = m;
  return d;
}

function mapScene(px: number, py: number, pz: number, includeBike = true): number {
  let d = py;
  let m = M_GROUND;

  const cDist = mapCity(px, py, pz);
  if (cDist < d) {
    d = cDist;
    m = gMat;
  }

  if (includeBike) {
    const bDist = mapBike(px, py, pz);
    if (bDist < d) {
      d = bDist;
      m = gMat;
    }
  }

  gMat = m;
  return d;
}

function marchScene(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number, maxSteps: number, includeBike: boolean,
): number {
  const tGround = dy < -1e-4 ? -oy / dy : tMax;
  const limit = min(tMax, tGround > 0 ? tGround + 0.02 : tMax);
  let t = 0.03;
  for (let s = 0; s < maxSteps && t < limit; s++) {
    const d = mapScene(ox + dx * t, oy + dy * t, oz + dz * t, includeBike);
    if (d < 0.0007 * t + 0.00035) return t;
    t += d * 0.92;
  }
  if (tGround > 0.03 && tGround < tMax) {
    gMat = M_GROUND;
    return tGround;
  }
  return -1;
}

function calcNormal(x: number, y: number, z: number, e: number): V3 {
  const a = mapScene(x + e, y - e, z - e, true);
  const b = mapScene(x - e, y - e, z + e, true);
  const c = mapScene(x - e, y + e, z - e, true);
  const d = mapScene(x + e, y + e, z + e, true);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

function calcBikeAO(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  let occ = 0;
  let w = 1.0;
  for (let k = 1; k <= 3; k++) {
    const h = 0.045 * k;
    const d = mapBike(px + nx * h, py + ny * h, pz + nz * h);
    occ += max(0, h - d) * w;
    w *= 0.55;
  }
  return cl01(1.0 - occ * 3.8);
}

// ============================================================================
// 5. FAST O(1)-PER-PIXEL SEPARABLE BOX BLUR FOR EMISSIVE NEON HALOS
// ============================================================================
function blurField(src: Float32Array, W: number, H: number, radius: number): Float32Array {
  const r = max(1, radius | 0);
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  const inv = 1 / (2 * r + 1);

  for (let pass = 0; pass < 2; pass++) {
    const inp = pass === 0 ? src : out;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let sum = inp[row] * (r + 1);
      for (let x = 1; x <= r; x++) sum += inp[row + min(W - 1, x)];
      for (let x = 0; x < W; x++) {
        tmp[row + x] = sum * inv;
        sum += inp[row + min(W - 1, x + r + 1)] - inp[row + max(0, x - r)];
      }
    }
    for (let x = 0; x < W; x++) {
      let sum = tmp[x] * (r + 1);
      for (let y = 1; y <= r; y++) sum += tmp[min(H - 1, y) * W + x];
      for (let y = 0; y < H; y++) {
        out[y * W + x] = sum * inv;
        sum += tmp[min(H - 1, y + r + 1) * W + x] - tmp[max(0, y - r) * W + x];
      }
    }
  }
  return out;
}

// ============================================================================
// 6. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function baseToneRgbForMat(m: number, lx: number, ly: number, lz: number): C3 {
  if (m === M_ARMOR) {
    if (abs(lz) > 0.095 && lx > -0.25 && lx < 0.88 && abs(ly - 0.60 + 0.14 * lx - 0.032 * sin(lx * 7.5)) < 0.030) {
      return PAL[YEL];
    }
    return PAL[RED];
  }
  if (m === M_IVORY) return PAL[PAPER];
  if (m === M_HELM) {
    if (lx > HELM_C[0] + 0.045 && ly < HELM_C[1] + 0.048 && ly > HELM_C[1] - 0.052) return [0x14, 0x1a, 0x2a];
    if (abs(lz - HELM_C[2]) < 0.024 && ly > HELM_C[1] + 0.02) return PAL[RED];
    return PAL[YEL];
  }
  if (m === M_SUIT) {
    if (lx > -0.16 && lx < 0.14 && ly > 0.94 && abs(lz) > 0.10) return PAL[RED];
    return [0x1b, 0x26, 0x46];
  }
  if (m === M_TIRE) return [0x14, 0x16, 0x1e];
  if (m === M_MECH) return [0x26, 0x30, 0x48];
  if (m === M_PIPE) return [0xd6, 0xd4, 0xd0];
  if (m === M_GLASS) return [0x2c, 0x42, 0x70];
  if (m === M_TAIL || m === M_NEON_R) return PAL[RED];
  if (m === M_HEAD || m === M_RIM || m === M_NEON_Y) return PAL[YEL];
  if (m === M_GROUND) return [0x16, 0x20, 0x3b];
  if (m === M_BLDG) return [0x1d, 0x2b, 0x53];
  return [0x0f, 0x15, 0x29];
}

function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const out = new Uint8Array(W * H * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const keyDir = unit3(-0.32, 0.84, -0.44);

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const v0 = -(ry - REF_H * 0.5) / K_REF;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const u0 = (rx - REF_W * 0.5) / K_REF;
      const u = u0 * CR - v0 * SR;
      const v = u0 * SR + v0 * CR;
      const rd = unit3(u, v * CUP[1] + CFW[1], v * CUP[2] + CFW[2]);

      const t = marchScene(CAM[0], CAM[1], CAM[2], rd[0], rd[1], rd[2], 120, 150, true);
      const o4 = (py * W + px) * 4;

      if (t < 0) {
        if (isNorm) {
          out[o4] = 18;
          out[o4 + 1] = 24;
          out[o4 + 2] = 44;
        } else if (isBase) {
          out[o4] = 18;
          out[o4 + 1] = 27;
          out[o4 + 2] = 52;
        } else {
          out[o4] = 22;
          out[o4 + 1] = 24;
          out[o4 + 2] = 32;
        }
        out[o4 + 3] = 255;
        continue;
      }

      const hx = CAM[0] + rd[0] * t;
      const hy = CAM[1] + rd[1] * t;
      const hz = CAM[2] + rd[2] * t;
      mapScene(hx, hy, hz, true);
      const mat = gMat;
      const n: V3 = mat === M_GROUND ? [0, 1, 0] : calcNormal(hx, hy, hz, 0.0007 * t + 0.0005);

      const qx = hx - BO[0];
      const qy = hy - BO[1];
      const qz = hz - BO[2];
      const lx = qx * BF[0] + qy * BF[1] + qz * BF[2];
      const ly = qx * BU[0] + qy * BU[1] + qz * BU[2];
      const lz = qx * BS[0] + qy * BS[1] + qz * BS[2];

      if (isBase) {
        // Pure Base Tone material albedo pass with clean silhouette grounding
        const c = baseToneRgbForMat(mat, lx, ly, lz);
        const ndv = cl01(-(n[0] * rd[0] + n[1] * rd[1] + n[2] * rd[2]));
        const lift = isBikeMat(mat) ? 0.88 + 0.12 * ndv : 0.78 + 0.14 * cl01(1 - t / 85);
        out[o4] = cl(Math.round(c[0] * lift), 0, 255);
        out[o4 + 1] = cl(Math.round(c[1] * lift), 0, 255);
        out[o4 + 2] = cl(Math.round(c[2] * lift), 0, 255);
      } else if (isNorm) {
        // 3D Normals & Shadow pass
        const ao = isBikeMat(mat) ? calcBikeAO(hx, hy, hz, n[0], n[1], n[2]) : 0.85;
        const ndl = cl01(dot3(n, keyDir));
        const mod = 0.52 + 0.48 * ao * (0.45 + 0.55 * ndl);
        out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * 255 * mod), 0, 255);
        out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * 255 * mod), 0, 255);
        out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * 255 * mod), 0, 255);
      } else {
        // 'geometry': Monochrome studio clay sculpture + subtle 3D chassis contour lines
        const ao = isBikeMat(mat) ? calcBikeAO(hx, hy, hz, n[0], n[1], n[2]) : 0.82;
        const ndl = cl01(dot3(n, keyDir));
        const ndv = cl01(-(n[0] * rd[0] + n[1] * rd[1] + n[2] * rd[2]));
        const rim = (1 - ndv) * (1 - ndv);
        const baseClay = isBikeMat(mat) ? 0.24 + 0.62 * ndl * ao + 0.14 * rim : 0.14 + 0.26 * ndl * cl01(1 - t / 90);
        const grid =
          isBikeMat(mat) && (abs(fract(lx * 6.0) - 0.5) < 0.032 || abs(fract(ly * 6.0) - 0.5) < 0.032)
            ? 0.12
            : 0;
        const lum = cl01(baseClay + grid);
        out[o4] = cl(Math.round(lum * 238), 0, 255);
        out[o4 + 1] = cl(Math.round(lum * 236), 0, 255);
        out[o4 + 2] = cl(Math.round(lum * 242), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 7. MAIN V14 PRINT RENDERER
// ============================================================================
function renderD18(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(16, Math.round(width));
  const H = max(16, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyE = cl01(opts.audioEnergy?.body ?? 0);
  const transientE = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1 / view.s;
  const N = W * H;

  const rng = new Xoshiro128(0xd18f14);

  // Per-pixel graphic-novel plate buffers
  const base = new Uint8Array(N).fill(NAVY);
  const dot = new Uint8Array(N).fill(NAVY);
  const cov = new Float32Array(N);
  const inkMask = new Float32Array(N);

  const setFlat = (i: number, b: number, d = b, c = 0): void => {
    base[i] = b;
    dot[i] = d;
    cov[i] = c;
    inkMask[i] = b === INK ? 1 : 0;
  };

  // ---------- PASS 1: 3D SDF G-BUFFER + WET-STREET RIPPLED NEON REFLECTIONS ----------
  const depth = new Float32Array(N).fill(Infinity);
  const nrm = new Float32Array(N * 3);
  const wp = new Float32Array(N * 3);
  const rays = new Float32Array(N * 3);
  const matBuf = new Uint8Array(N);
  const reflMat = new Uint8Array(N);
  const aoBuf = new Float32Array(N).fill(1);

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const v0 = -(ry - REF_H * 0.5) / K_REF;
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const rx = view.ox + (px + 0.5) * view.s;
      const u0 = (rx - REF_W * 0.5) / K_REF;
      const u = u0 * CR - v0 * SR;
      const v = u0 * SR + v0 * CR;
      const rd = unit3(u, v * CUP[1] + CFW[1], v * CUP[2] + CFW[2]);
      rays[i * 3] = rd[0];
      rays[i * 3 + 1] = rd[1];
      rays[i * 3 + 2] = rd[2];

      const t = marchScene(CAM[0], CAM[1], CAM[2], rd[0], rd[1], rd[2], 130, 175, true);
      if (t < 0) continue;

      const hx = CAM[0] + rd[0] * t;
      const hy = CAM[1] + rd[1] * t;
      const hz = CAM[2] + rd[2] * t;
      mapScene(hx, hy, hz, true);
      const m = gMat;
      matBuf[i] = m;
      depth[i] = t;
      wp[i * 3] = hx;
      wp[i * 3 + 1] = hy;
      wp[i * 3 + 2] = hz;

      const nn: V3 = m === M_GROUND ? [0, 1, 0] : calcNormal(hx, hy, hz, 0.00065 * t + 0.00045);
      nrm[i * 3] = nn[0];
      nrm[i * 3 + 1] = nn[1];
      nrm[i * 3 + 2] = nn[2];

      if (isBikeMat(m)) {
        aoBuf[i] = calcBikeAO(hx, hy, hz, nn[0], nn[1], nn[2]);
      } else if (m === M_GROUND && t < 55) {
        // Ripple-stretched wet-asphalt reflection of canyon neon signs ONLY (prevents awkward disconnected
        // rim circles on foreground asphalt while producing authentic wet-street neon pools!)
        const ripY = 0.045 * sin(hz * 20.0 + hx * 4.0);
        const rrD = unit3(rd[0], max(0.015, -rd[1] + ripY), rd[2]);
        const rt = marchScene(hx, 0.005, hz, rrD[0], rrD[1], rrD[2], 65, 48, false);
        if (rt > 0) {
          mapScene(hx + rrD[0] * rt, rrD[1] * rt, hz + rrD[2] * rt, false);
          reflMat[i] = gMat;
        }
      }
    }
  }

  // Emissive glow halo fields (red & yellow) blurred softly, screened as localized Ben-Day dots
  const rawGlowR = new Float32Array(N);
  const rawGlowY = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const e = emissiveInk(matBuf[i]);
    if (e === RED) rawGlowR[i] = 1.0;
    else if (e === YEL) rawGlowY[i] = 1.0;
  }
  const glowRad = max(3, Math.round(9.0 * invS));
  const glowR = blurField(rawGlowR, W, H, glowRad);
  const glowY = blurField(rawGlowY, W, H, glowRad);

  // ---------- SPOTTED BLACKS CALIBRATION ON HERO BIKE (~34% SPOTTED INK) ----------
  const Ld = unit3(-0.34, 0.85, -0.40); // overhead canyon key light
  const Lr = unit3(0.76, 0.24, 0.60); // rear-right crimson neon rim bounce
  const lit = new Float32Array(N);
  const shadeable: number[] = [];
  let bikePx = 0;
  let tirePx = 0;

  for (let i = 0; i < N; i++) {
    const m = matBuf[i];
    if (!isBikeMat(m)) continue;
    bikePx++;
    const nv: V3 = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
    const brush = 0.022 * sin(wp[i * 3] * 14 + wp[i * 3 + 2] * 10) * cos(wp[i * 3 + 1] * 11);
    lit[i] = dot3(nv, Ld) * (0.45 + 0.55 * aoBuf[i]) + brush;
    if (m === M_TIRE) tirePx++;
    else if (emissiveInk(m) < 0 && m !== M_PIPE && m !== M_GLASS) shadeable.push(lit[i]);
  }
  shadeable.sort((a, b) => a - b);
  const targetBlackPx = max(0, Math.round(0.34 * bikePx) - tirePx);
  const blackThr = shadeable.length ? shadeable[min(shadeable.length - 1, targetBlackPx)] : -0.1;

  // ---------- PASS 2: GRAPHIC-NOVEL INK SPOTTING & BOUNDED BEN-DAY BANDS ----------
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const m = matBuf[i];
      const rd: V3 = [rays[i * 3], rays[i * 3 + 1], rays[i * 3 + 2]];
      const gR = glowR[i] * (1 + 0.24 * bodyE);
      const gY = glowY[i] * (1 + 0.18 * subBass);
      const gMax = max(gR, gY);
      const gCol = gR >= gY ? RED : YEL;

      if (m === M_SKY) {
        // Breathable deep midnight-indigo canyon sky (#1D2B53) with subtle crimson city horizon mist
        // behind the low canyon arch and deep inked zenith corner screen
        const elev = rd[1];
        if (elev < 0.18) {
          const glowH = cl01(1 - elev / 0.18);
          setFlat(i, NAVY, RED, glowH > 0.22 ? 0.38 * glowH : 0);
        } else if (elev > 0.45) {
          const zen = cl01((elev - 0.45) / 0.22);
          setFlat(i, NAVY, INK, zen > 0.35 ? 0.42 * zen : 0);
        } else {
          setFlat(i, NAVY, NAVY, 0);
        }
      } else if (m === M_BLDG) {
        const nv: V3 = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
        const hx = wp[i * 3];
        const hy = wp[i * 3 + 1];
        const hz = wp[i * 3 + 2];
        const isSide = abs(nv[0]) > 0.7;
        const isUnder = nv[1] < -0.5;
        const uu = isSide ? hz : hx;

        if (isUnder) {
          setFlat(i, INK);
        } else if (isSide) {
          // Architectural vertical pilaster shadow bands
          const bay = fract(uu / 2.8);
          if (bay < 0.16) {
            setFlat(i, INK);
          } else if (hy < 4.5) {
            setFlat(i, NAVY, INK, 0.40 * cl01(1 - hy / 4.5));
          } else {
            setFlat(i, NAVY, NAVY, 0);
          }
        } else {
          const isViaduct = hz > 26 && hz < 35 && hy < 11.4;
          setFlat(i, isViaduct ? INK : NAVY, NAVY, 0);
        }

        // Refined, sparse architectural window strips (narrower bays on mid/far towers; zero giant foreground boxes!)
        if (abs(nv[1]) < 0.4 && hy > 4.2 && hz > 12.5 && !(hz > 26 && hz < 35 && hy < 11.5)) {
          const cellU = floor(uu / 1.45);
          const cellV = floor(hy / 2.1);
          const fu = fract(uu / 1.45);
          const fv = fract(hy / 2.1);
          if (fu > 0.30 && fu < 0.72 && fv > 0.46 && fv < 0.64) {
            const hsh = hash2(cellU, cellV, isSide ? 11 : 23);
            if (hsh > 0.89) {
              setFlat(i, YEL, RED, hsh > 0.96 ? 0.32 : 0);
            } else if (hsh > 0.78) {
              setFlat(i, INK);
            }
          }
        }
      } else if (m === M_NEON_R || m === M_NEON_Y) {
        const hx = wp[i * 3];
        const hy = wp[i * 3 + 1];
        const hz = wp[i * 3 + 2];
        const col = m === M_NEON_R ? RED : YEL;
        const uCoord = (hx + hz) * 2.1;
        const vCoord = hy * 2.1;
        const cu = floor(uCoord);
        const cv = floor(vCoord);
        const fu = fract(uCoord);
        const fv = fract(vCoord);
        const isStroke =
          (hash2(cu, cv, 31) > 0.44 && (fu < 0.28 || fv < 0.26)) ||
          (hash2(cu, cv, 37) > 0.68 && abs(fu - 0.5) < 0.14);
        setFlat(i, isStroke ? PAPER : col);
      } else if (m === M_GROUND) {
        const hx = wp[i * 3];
        const hz = wp[i * 3 + 2];
        const t = depth[i];

        // Calm midnight-indigo wet street base (preserves crisp Gate 10 negative space)
        setFlat(i, NAVY, NAVY, 0);

        // Grounded spotted-black cast shadow directly beneath the leaned cyber-bike
        const bx = hx - BO[0];
        const bz = hz - BO[2];
        const blx = bx * BF[0] + bz * BF[2];
        const blz = bx * SH[0] + bz * SH[2];
        const shadowEllipse = len2((blx + 0.04) / 1.24, (blz - 0.18) / 0.58);
        if (shadowEllipse < 1.0) {
          if (shadowEllipse < 0.78) {
            setFlat(i, INK);
          } else {
            setFlat(i, NAVY, INK, 0.55 * (1 - (shadowEllipse - 0.78) / 0.22));
          }
        }

        // Subtle warm crimson/yellow underglow puddle right beneath the bike's glowing hubless wheels!
        if (shadowEllipse >= 0.72 && shadowEllipse < 1.35) {
          const dFront = len2(blx - 0.86, blz - 0.14);
          const dRear = len2(blx + 0.84, blz - 0.14);
          const dWheel = min(dFront, dRear);
          if (dWheel < 0.42 && fract(hz * 10.0) > 0.35) {
            setFlat(i, NAVY, YEL, cl01((1 - dWheel / 0.42) * (0.48 + 0.22 * subBass)));
          }
        }

        // Ripple-stretched wet mirror reflections of canyon neon signage
        const rm = reflMat[i];
        const re = emissiveInk(rm);
        if (re >= 0 && shadowEllipse > 0.90) {
          const rip = 0.5 + 0.5 * sin(hz * 18.0 + hx * 4.5 + subBass * 2.0);
          if (rip > 0.36) {
            const strength = cl01((0.36 + 0.36 * rip) * (1 - t / 48));
            setFlat(i, NAVY, re, strength);
          }
        }

        // Unified corner turn arc: crisp ivory dashed lane centerline + rubber drift skid
        const dx = hx - TC[0];
        const dz = hz - TC[2];
        const rr = len2(dx, dz);
        const ang = atan2(dz, dx);
        if (abs(rr - (TURN_R + 2.45)) < 0.085 && fract(ang * 11.5) < 0.50 && t < 38) {
          setFlat(i, PAPER);
        }
        if (abs(rr - (TURN_R - 2.55)) < 0.065 && t < 24) {
          setFlat(i, NAVY, PAPER, 0.40);
        }
        if (abs(rr - TURN_R) < 0.075 && blx < -0.58 && blx > -5.4 && shadowEllipse > 0.72) {
          setFlat(i, INK);
        }
      } else if (emissiveInk(m) >= 0) {
        const nv: V3 = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
        const facing = -dot3(nv, rd);
        const eCol = emissiveInk(m);
        const hotThr = m === M_RIM ? 0.66 - 0.14 * subBass : 0.72;
        setFlat(i, facing > hotThr ? PAPER : eCol);
      } else {
        // ---- HERO CYBER-BIKE & CROUCHED RIDER GRAPHIC-NOVEL INK & BEN-DAY SHADING ----
        const nv: V3 = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
        const ndl = lit[i];
        const rim = dot3(nv, Lr);
        const fres = cl01(1 + dot3(nv, rd));
        const hv = unit3(Ld[0] - rd[0], Ld[1] - rd[1], Ld[2] - rd[2]);
        const spec = dot3(nv, hv);

        const qx = wp[i * 3] - BO[0];
        const qy = wp[i * 3 + 1] - BO[1];
        const qz = wp[i * 3 + 2] - BO[2];
        const lx = qx * BF[0] + qy * BF[1] + qz * BF[2];
        const ly = qx * BU[0] + qy * BU[1] + qz * BU[2];
        const lz = qx * BS[0] + qy * BS[1] + qz * BS[2];

        let b = NAVY;
        let dk = INK;
        let hi = PAPER;

        if (m === M_ARMOR) {
          b = RED;
          dk = INK;
          hi = PAPER;
          // Sleek yellow racing stripe sweeping across the curved crimson shell & nose cheek
          if (abs(lz) > 0.095 && lx > -0.25 && lx < 0.88 && abs(ly - 0.60 + 0.14 * lx - 0.032 * sin(lx * 7.5)) < 0.030) {
            b = YEL;
            dk = RED;
            hi = PAPER;
          }
        } else if (m === M_IVORY) {
          b = PAPER;
          dk = NAVY;
          hi = PAPER;
        } else if (m === M_HELM) {
          b = YEL;
          dk = RED;
          hi = PAPER;
          // Crimson center racing crown stripe along the top of the yellow helmet
          if (abs(lz - HELM_C[2]) < 0.024 && ly > HELM_C[1] + 0.02) {
            b = RED;
            dk = INK;
            hi = PAPER;
          }
          // Sleek dark aerodynamic wrap-around visor band on front of helmet
          if (lx > HELM_C[0] + 0.045 && ly < HELM_C[1] + 0.048 && ly > HELM_C[1] - 0.052) {
            b = INK;
            dk = INK;
            hi = PAPER;
          }
        } else if (m === M_MECH) {
          b = NAVY;
          dk = INK;
          hi = PAPER;
        } else if (m === M_SUIT) {
          b = NAVY;
          dk = INK;
          hi = RED;
          // Bold crimson shoulder armor pauldron & upper sleeve trim on crouched rider
          if (lx > -0.16 && lx < 0.14 && ly > 0.94 && abs(lz) > 0.10) {
            b = RED;
            dk = INK;
            hi = YEL;
          }
        }

        if (m === M_PIPE) {
          // Authentic tubular graphic-novel chrome banding on twin upswept takeyari exhausts
          const refY = rd[1] - 2 * dot3(nv, rd) * nv[1];
          const refX = rd[0] - 2 * dot3(nv, rd) * nv[0];
          const band = refY * 0.82 + refX * 0.35;
          if (band > 0.34) setFlat(i, PAPER);
          else if (band > 0.12) setFlat(i, NAVY, PAPER, 0.32);
          else if (band > -0.18) setFlat(i, INK);
          else setFlat(i, RED, INK, 0.32);
        } else if (m === M_GLASS) {
          // Smoked double-bubble racing windscreen with two razor-sharp parallel comic specular slashes!
          setFlat(i, NAVY, INK, 0.42);
          const diag = lx * 4.4 - ly * 3.2;
          if (abs(diag - (-0.34)) < 0.075 || abs(diag - (-0.08)) < 0.032) setFlat(i, PAPER);
        } else if (m === M_TIRE) {
          // Bold matte ink-black rubber tire with crisp navy shoulder rim & crimson neon bounce
          setFlat(i, INK);
          if (ndl > 0.58 && fres > 0.22) setFlat(i, NAVY, INK, 0.40);
          else if (rim > 0.42 && fres > 0.58) setFlat(i, RED, INK, 0.45);
        } else if (b === INK) {
          // Helmet dark wrap-around visor: sleek curved aerodynamic comic gleam slash (no dot eye!)
          setFlat(i, INK);
          const vSlash = (ly - (HELM_C[1] + 0.012)) + 0.26 * (lx - (HELM_C[0] + 0.12));
          if (abs(vSlash) < 0.015 && lx > HELM_C[0] + 0.06 && lx < HELM_C[0] + 0.18) setFlat(i, PAPER);
          else if (ly < HELM_C[1] - 0.036 && fres > 0.36) setFlat(i, YEL);
        } else if (m === M_IVORY) {
          // Ivory sandan pleated bolster & lower belly wing: stay crisp warm newsprint with
          // clean subtle navy Ben-Day crease shading (never muddy dark checkerboard!)
          if (ndl <= blackThr - 0.12) {
            setFlat(i, INK);
            if (rim > 0.25 && fres > 0.45) setFlat(i, RED);
          } else if (ndl < blackThr + 0.14) {
            setFlat(i, PAPER, NAVY, 0.30);
          } else {
            setFlat(i, PAPER);
          }
        } else if (ndl <= blackThr) {
          // SPOTTED BLACKS: bold solid K-plate ink with crimson/yellow neon rim highlight inside the black!
          setFlat(i, INK);
          if (rim > 0.24 && fres > 0.46) {
            setFlat(i, b === RED ? YEL : RED);
          }
        } else if (ndl < blackThr + 0.21) {
          // Bounded Ben-Day halftone midtone shadow band per armor plane
          setFlat(i, b, dk, 0.42);
        } else if (spec > 0.962 && m !== M_SUIT) {
          // Sleek razor-thin curved gloss highlight streak (keeps crimson nose vividly crimson!)
          setFlat(i, PAPER);
        } else if (ndl > blackThr + 0.66 && b !== PAPER && m !== M_SUIT) {
          // Subtle upper-crest Ben-Day light screen
          setFlat(i, b, hi, 0.22);
        } else {
          // Pure punchy flat graphic color body
          setFlat(i, b);
        }
      }

      // Localized Ben-Day halftone neon halo on surrounding architecture & sky
      if (!isBikeMat(m) && m !== M_GROUND && emissiveInk(m) < 0 && gMax > 0.14 && inkMask[i] < 0.5) {
        dot[i] = gCol;
        cov[i] = max(cov[i], cl01((gMax - 0.12) * 1.35));
        if (gMax > 0.58) base[i] = gCol;
      }
    }
  }

  // ---------- PASS 3A: UNMISTAKABLE STEPPED-12FPS CRIMSON TAIL-LIGHT RIBBONS ----------
  const refToOutX = (rx: number): number => (rx - view.ox) * invS - 0.5;
  const refToOutY = (ry: number): number => (ry - view.oy) * invS - 0.5;

  const ribPolys: V3[][] = [];
  const STEPS_TOTAL = 56;
  for (const zSide of [0.064, -0.064]) {
    // Launch directly from the twin vertical LED tail-lights inset on the tall sandan backrest
    const p0 = bikeToWorld(-1.02, 1.08, zSide);
    const dx0 = p0[0] - TC[0];
    const dz0 = p0[2] - TC[2];
    const poly: V3[] = [];
    for (let k = 0; k <= STEPS_TOTAL; k++) {
      const tk = k / STEPS_TOTAL;
      const a = tk * 0.94;
      const ca = cos(a);
      const sa = sin(a);
      const straightZ = tk * tk * 2.6;
      const wx = TC[0] + dx0 * ca - dz0 * sa;
      const wz = TC[2] + dx0 * sa + dz0 * ca + straightZ;
      const wy = p0[1] * (1 - 0.16 * tk) + 0.14 * tk;
      const pr = projectWorldToRef([wx, wy, wz]);
      poly.push([refToOutX(pr[0]), refToOutY(pr[1]), pr[2]]);
    }
    ribPolys.push(poly);
  }

  for (let rIdx = 0; rIdx < ribPolys.length; rIdx++) {
    const poly = ribPolys[rIdx];
    for (let k = 0; k < poly.length - 1; k++) {
      const a = poly[k];
      const b = poly[k + 1];
      if (a[2] <= 0.1 || b[2] <= 0.1) continue;

      const tk = k / (poly.length - 1);
      // Unmistakable 12fps temporal shutter cadence (every 4 steps = 1 discrete 1/12s exposure beat!)
      const frameIdx = floor(k / 4);
      const localInFrame = (k % 4) / 4;
      const isEvenBeat = frameIdx % 2 === 0;
      const shutterPulse = localInFrame === 0 ? 1.28 : isEvenBeat ? 1.08 : 0.82;

      const baseW = ((0.066 * K_REF * invS) / a[2]) * (1 - 0.54 * tk) * shutterPulse * (1 + 0.12 * bodyE);
      const haloW = baseW * (isEvenBeat ? 3.3 : 2.1);

      const x0 = max(0, floor(min(a[0], b[0]) - haloW - 2));
      const x1 = min(W - 1, ceil(max(a[0], b[0]) + haloW + 2));
      const y0 = max(0, floor(min(a[1], b[1]) - haloW - 2));
      const y1 = min(H - 1, ceil(max(a[1], b[1]) + haloW + 2));

      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const i = py * W + px;
          const [dd, tSeg] = segDist2(px + 0.5, py + 0.5, a[0], a[1], b[0], b[1]);
          const zEst = a[2] + (b[2] - a[2]) * tSeg;
          if (zEst > depth[i] + 0.08 || dd > haloW) continue;

          if (dd < baseW * (localInFrame === 0 ? 0.52 : 0.34)) {
            setFlat(i, PAPER);
          } else if (dd < baseW) {
            if (base[i] !== PAPER || inkMask[i] > 0.5) {
              setFlat(i, RED);
            }
          } else if (dd < baseW + 1.15 * invS && localInFrame === 0 && !isBikeMat(matBuf[i])) {
            if (base[i] !== PAPER && base[i] !== RED) inkMask[i] = max(inkMask[i], 0.88);
          } else if (base[i] !== PAPER && base[i] !== RED && !isBikeMat(matBuf[i])) {
            const wakeCov = (isEvenBeat ? 0.64 : 0.30) * (1 - (dd - baseW) / max(1e-4, haloW - baseW));
            if (wakeCov > 0.08) {
              dot[i] = RED;
              cov[i] = max(cov[i], wakeCov);
              inkMask[i] = min(inkMask[i], 0.1);
            }
          }
        }
      }

      // Stepped-12fps comic shutter beat ticks marking each 1/12s frame boundary along the arc
      if (k > 0 && k % 4 === 0 && k < 44 && rIdx === 0) {
        const tx = b[0] - a[0];
        const ty = b[1] - a[1];
        const tl = len2(tx, ty) || 1;
        const nx = -ty / tl;
        const ny = tx / tl;
        const tickLen = baseW * (2.4 - 1.1 * tk);
        const ax = a[0] - nx * tickLen;
        const ay = a[1] - ny * tickLen;
        const bx = a[0] + nx * tickLen;
        const by = a[1] + ny * tickLen;
        const tx0 = max(0, floor(min(ax, bx) - 2));
        const tx1 = min(W - 1, ceil(max(ax, bx) + 2));
        const ty0 = max(0, floor(min(ay, by) - 2));
        const ty1 = min(H - 1, ceil(max(ay, by) + 2));
        for (let py = ty0; py <= ty1; py++) {
          for (let px = tx0; px <= tx1; px++) {
            const i = py * W + px;
            if (isBikeMat(matBuf[i]) || a[2] > depth[i] + 0.08) continue;
            const [dd] = segDist2(px + 0.5, py + 0.5, ax, ay, bx, by);
            if (dd < 0.72 * invS && base[i] !== PAPER) {
              setFlat(i, isEvenBeat ? PAPER : RED);
            }
          }
        }
      }
    }
  }

  // Wet-asphalt crimson ribbon reflection streak beneath the twin tail-light ribbons
  for (let k = 0; k < ribPolys[0].length - 1; k += 2) {
    const p0 = bikeToWorld(-1.02, 1.08, 0);
    const dx0 = p0[0] - TC[0];
    const dz0 = p0[2] - TC[2];
    const tk = k / STEPS_TOTAL;
    const a = tk * 0.88;
    const wx = TC[0] + dx0 * cos(a) - dz0 * sin(a);
    const wz = TC[2] + dx0 * sin(a) + dz0 * cos(a) + tk * tk * 2.6;
    const pr = projectWorldToRef([wx, 0.02, wz]);
    if (pr[2] <= 0.1) continue;
    const gx = refToOutX(pr[0]);
    const gy = refToOutY(pr[1]);
    const rw = ((0.18 * K_REF * invS) / pr[2]) * (1 - 0.45 * tk);
    const x0 = max(0, floor(gx - rw));
    const x1 = min(W - 1, ceil(gx + rw));
    const y0 = max(0, floor(gy - rw * 0.42));
    const y1 = min(H - 1, ceil(gy + rw * 0.42));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const i = py * W + px;
        if (matBuf[i] !== M_GROUND || inkMask[i] > 0.5) continue;
        const d = len2((px - gx) / rw, (py - gy) / (rw * 0.40));
        if (d < 1.0 && fract(py * 0.35 + k * 0.25) > 0.35) {
          dot[i] = RED;
          cov[i] = max(cov[i], (1 - d) * (0.48 + 0.18 * bodyE));
        }
      }
    }
  }

  // Subtle stepped-12fps kinetic motion streaks trailing behind the rear tire & upper backrest tip
  for (const anchor of [
    [-1.26, 1.48, 0.18],
    [-1.08, 0.48, 0.16],
  ] as const) {
    const p0 = bikeToWorld(anchor[0], anchor[1], anchor[2]);
    const dx0 = p0[0] - TC[0];
    const dz0 = p0[2] - TC[2];
    for (let step = 1; step <= 3; step++) {
      const a0 = step * 0.105;
      const a1 = a0 + 0.055;
      const pA = projectWorldToRef([TC[0] + dx0 * cos(a0) - dz0 * sin(a0), p0[1], TC[2] + dx0 * sin(a0) + dz0 * cos(a0)]);
      const pB = projectWorldToRef([TC[0] + dx0 * cos(a1) - dz0 * sin(a1), p0[1], TC[2] + dx0 * sin(a1) + dz0 * cos(a1)]);
      if (pA[2] <= 0.1 || pB[2] <= 0.1) continue;
      const ax = refToOutX(pA[0]);
      const ay = refToOutY(pA[1]);
      const bx = refToOutX(pB[0]);
      const by = refToOutY(pB[1]);
      const x0 = max(0, floor(min(ax, bx) - 3));
      const x1 = min(W - 1, ceil(max(ax, bx) + 3));
      const y0 = max(0, floor(min(ay, by) - 3));
      const y1 = min(H - 1, ceil(max(ay, by) + 3));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const i = py * W + px;
          if (isBikeMat(matBuf[i]) || pA[2] > depth[i] + 0.1) continue;
          const [dd, ts] = segDist2(px + 0.5, py + 0.5, ax, ay, bx, by);
          const w = (1.0 - 0.5 * ts) * invS;
          if (dd < w) setFlat(i, step === 1 ? PAPER : RED);
        }
      }
    }
  }

  // ---------- PASS 3B: CRISP VARIABLE-WEIGHT K-PLATE KEYLINES ----------
  const lineMask = new Float32Array(N);
  for (let py = 1; py < H - 1; py++) {
    for (let px = 1; px < W - 1; px++) {
      const i = py * W + px;
      const t = depth[i];
      const m = matBuf[i];
      if (t === Infinity || m === M_GROUND) continue;

      const isHero = isBikeMat(m);
      const rPx = (isHero ? (t < 2.7 ? 1.80 : 1.40) : t < 18 ? 0.90 : 0.0) * invS;
      if (rPx < 0.45) continue;
      const ri = ceil(rPx);
      let strength = 0;

      for (let oy = -ri; oy <= ri && strength < 1; oy++) {
        for (let ox = -ri; ox <= ri; ox++) {
          const dist2 = ox * ox + oy * oy;
          if (dist2 === 0 || dist2 > rPx * rPx) continue;
          const xx = px + ox;
          const yy = py + oy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx;
          const tj = depth[j];

          if (tj - t > (isHero ? 0.065 : 0.14) * t) {
            strength = max(strength, cl01(1.15 - sqrt(dist2) / (rPx + 0.35)));
          } else if (isHero && abs(ox) + abs(oy) === 1 && tj !== Infinity && emissiveInk(m) < 0) {
            const mj = matBuf[j];
            const ndot = nrm[i * 3] * nrm[j * 3] + nrm[i * 3 + 1] * nrm[j * 3 + 1] + nrm[i * 3 + 2] * nrm[j * 3 + 2];
            if (mj !== m || ndot < 0.72) {
              strength = max(strength, 0.92);
            }
          }
        }
      }
      if (strength > 0) lineMask[i] = strength;
    }
  }
  for (let i = 0; i < N; i++) {
    if (lineMask[i] > 0) inkMask[i] = max(inkMask[i], lineMask[i]);
  }

  // ---------- PASS 3C: INNER FOOTPEG SPARK FAN (WHITE-HOT -> YELLOW -> K-KEYLINE) ----------
  const pegW = bikeToWorld(-0.35, 0.30, 0.33);
  const sparkOriginW: V3 = [pegW[0], 0.025, pegW[2]];
  const sparkAimW: V3 = [
    sparkOriginW[0] - BF[0] * 1.25 + SH[0] * 0.22,
    0.10,
    sparkOriginW[2] - BF[2] * 1.25 + SH[2] * 0.22,
  ];
  const sOrgRef = projectWorldToRef(sparkOriginW);
  const sAimRef = projectWorldToRef(sparkAimW);
  const sx0 = refToOutX(sOrgRef[0]);
  const sy0 = refToOutY(sOrgRef[1]);
  const sx1 = refToOutX(sAimRef[0]);
  const sy1 = refToOutY(sAimRef[1]);
  const sparkBaseAng = atan2(sy1 - sy0, sx1 - sx0);

  const sparkReach = 1.0 + 0.35 * transientE;
  for (let k = 0; k < 42; k++) {
    const spread = (rng.nextFloat() - 0.44) * 0.80;
    const ang = sparkBaseAng + spread;
    const rStart = rng.nextFloat() * 6 * invS;
    const len = (16 + 68 * rng.nextFloat() * rng.nextFloat()) * invS * sparkReach;
    const ax = sx0 + cos(ang) * rStart;
    const ay = sy0 + sin(ang) * rStart * 0.55;
    const bx = ax + cos(ang) * len;
    const by = ay + sin(ang) * len * 0.56 - (len * len * 0.0020) / max(0.5, invS);

    const x0 = max(0, floor(min(ax, bx) - 4 * invS));
    const x1 = min(W - 1, ceil(max(ax, bx) + 4 * invS));
    const y0 = max(0, floor(min(ay, by) - 4 * invS));
    const y1 = min(H - 1, ceil(max(ay, by) + 4 * invS));

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const i = py * W + px;
        if (isBikeMat(matBuf[i]) && depth[i] < sOrgRef[2] - 0.08) continue;
        const [dd, ts] = segDist2(px + 0.5, py + 0.5, ax, ay, bx, by);
        const w = (1.55 - 1.1 * ts) * invS;
        if (dd < w * 0.62) {
          setFlat(i, ts < 0.38 ? PAPER : YEL);
        } else if (dd < w + 1.0 * invS && base[i] !== PAPER && base[i] !== YEL) {
          inkMask[i] = max(inkMask[i], 0.92);
        }
      }
    }
  }
  const burstR = 6.2 * invS * sparkReach;
  for (let py = max(0, floor(sy0 - burstR)); py <= min(H - 1, ceil(sy0 + burstR)); py++) {
    for (let px = max(0, floor(sx0 - burstR)); px <= min(W - 1, ceil(sx0 + burstR)); px++) {
      const d = len2(px - sx0, py - sy0);
      if (d < burstR * 0.55) setFlat(py * W + px, PAPER);
      else if (d < burstR) {
        const i = py * W + px;
        if (base[i] !== PAPER) setFlat(i, YEL);
      }
    }
  }

  // ---------- PASS 3D: HAND-INKED COMIC SFX ("SKRRRT!") & CAPTION BOX ----------
  const sfxText = 'SKRRRT!';
  let penRx = 24;
  for (let k = 0; k < sfxText.length; k++) {
    const ch = sfxText[k];
    const capH = 33.0 - k * 1.15;
    const tilt = -0.14 - k * 0.020 + 0.042 * sin(k * 2.1);
    const advW = ch === '!' ? 0.44 : 0.66;
    const charCx = penRx + capH * advW * 0.52;
    const charCy = 315 - k * 4.8 - k * k * 0.34;
    const ca = cos(tilt);
    const sa = sin(tilt);
    penRx += ch === '!' ? capH * 0.52 : capH * 0.72;

    const extRef = 5.2;
    const padRef = capH * 0.95 + extRef;
    const ox0 = max(0, floor(refToOutX(charCx - padRef)));
    const ox1 = min(W - 1, ceil(refToOutX(charCx + padRef)));
    const oy0 = max(0, floor(refToOutY(charCy - padRef)));
    const oy1 = min(H - 1, ceil(refToOutY(charCy + padRef)));

    const evalChar = (rx: number, ry: number): number => {
      const ux = rx - charCx;
      const uy = ry - charCy;
      const rrx = ux * ca + uy * sa;
      const rry = -ux * sa + uy * ca;
      const u = (rrx + rry * 0.22) / (capH * 0.80) + advW * 0.5;
      const v = rry / capH + 0.5;
      return evalComicGlyph(ch, u, v, 0.23) * capH;
    };

    for (let py = oy0; py <= oy1; py++) {
      const ry = view.oy + (py + 0.5) * view.s;
      for (let px = ox0; px <= ox1; px++) {
        const rx = view.ox + (px + 0.5) * view.s;
        const dFace = evalChar(rx, ry);
        let dExt = dFace;
        for (let e = 1; e <= 6; e++) {
          const f = (e / 6) * extRef;
          dExt = min(dExt, evalChar(rx - f * 0.82, ry - f * 0.74));
        }

        const i = py * W + px;
        const outlineW = 1.75;
        if (dFace <= 0) {
          const grad = cl01((ry - charCy) / (capH * 0.85) + 0.42);
          setFlat(i, YEL, RED, grad > 0.38 ? grad * 0.56 : 0);
        } else if (dFace < outlineW) {
          inkMask[i] = max(inkMask[i], cl01(1 - (dFace - outlineW * 0.65) / (outlineW * 0.45)));
        } else if (dExt <= 0) {
          setFlat(i, RED, INK, 0.28);
        } else if (dExt < outlineW) {
          inkMask[i] = max(inkMask[i], cl01(1 - (dExt - outlineW * 0.65) / (outlineW * 0.45)));
        }
      }
    }
  }

  // Iconic top-left comic narration caption box ("NEON LOOP," / "TWO A.M.") — artifact-free!
  const gutPx = max(6, Math.round(min(W, H) * 0.025));
  const topGutPx = showHud ? max(gutPx, Math.round(min(W, H) * 0.044)) : gutPx;
  const borderPx = max(2, Math.round(min(W, H) * 0.008));

  const capScale = min(W, H) / 360;
  const boxX0 = gutPx + borderPx + Math.round(10 * capScale);
  const boxY0 = topGutPx + borderPx + Math.round(9 * capScale);
  const capH = max(7.5, 11.4 * capScale);
  const line1 = 'NEON LOOP,';
  const line2 = 'TWO A.M.';
  const capWeight = 0.21;
  const capTrack = 0.12;
  const w1 = measureComicLineWidth(line1, capH, capTrack);
  const w2 = measureComicLineWidth(line2, capH, capTrack);
  const padX = Math.round(9.5 * capScale);
  const padY = Math.round(7.5 * capScale);
  const lineGap = Math.round(5.8 * capScale);
  const boxW = Math.round(max(w1, w2) + padX * 2);
  const boxH = Math.round(capH * 2 + lineGap + padY * 2);
  const boxBorder = max(2, Math.round(2.0 * capScale));
  const shadowOff = max(3, Math.round(3.5 * capScale));

  for (let py = boxY0 + shadowOff; py < min(H, boxY0 + boxH + shadowOff); py++) {
    for (let px = boxX0 + shadowOff; px < min(W, boxX0 + boxW + shadowOff); px++) {
      inkMask[py * W + px] = 1;
    }
  }
  for (let py = boxY0; py < min(H, boxY0 + boxH); py++) {
    const tBox = (py - boxY0) / max(1, boxH);
    for (let px = boxX0; px < min(W, boxX0 + boxW); px++) {
      const i = py * W + px;
      const isEdge =
        px < boxX0 + boxBorder ||
        px >= boxX0 + boxW - boxBorder ||
        py < boxY0 + boxBorder ||
        py >= boxY0 + boxH - boxBorder;
      if (isEdge) {
        setFlat(i, INK);
      } else {
        setFlat(i, YEL, RED, tBox < 0.22 ? 0.16 * (1 - tBox / 0.22) : 0);
        const d1 = evalComicLineSdf(px + 0.5, py + 0.5, boxX0 + padX, boxY0 + padY, line1, capH, capWeight, capTrack);
        const d2 = evalComicLineSdf(px + 0.5, py + 0.5, boxX0 + padX, boxY0 + padY + capH + lineGap, line2, capH, capWeight, capTrack);
        const dTxt = min(d1, d2);
        if (dTxt < 0.55) {
          inkMask[i] = max(inkMask[i], cl01(0.55 - dTxt));
        }
      }
    }
  }

  // ---------- PASS 3E: WARM NEWSPRINT PANEL GUTTER + DYNAMIC FRONT-WHEEL BORDER BREAK ----------
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const inGutter = px < gutPx || px >= W - gutPx || py < topGutPx || py >= H - gutPx;
      const inBorder =
        !inGutter &&
        (px < gutPx + borderPx ||
          px >= W - gutPx - borderPx ||
          py < topGutPx + borderPx ||
          py >= H - gutPx - borderPx);
      if (!inGutter && !inBorder) continue;

      const i = py * W + px;
      const breaksBorder = isBikeMat(matBuf[i]) && depth[i] < 2.55 && py > H * 0.55 && px > W * 0.45;
      if (breaksBorder && py < H - Math.round(gutPx * 0.35) && px < W - Math.round(gutPx * 0.35)) {
        continue;
      }

      if (inBorder) {
        setFlat(i, INK);
      } else {
        setFlat(i, PAPER);
      }
    }
  }

  // ---------- PASS 4: ANTI-ALIASED CMYK BEN-DAY HALFTONE SCREEN + NEWSPRINT PAPER TOOTH ----------
  const out = new Uint8Array(N * 4);
  const dotPeriod = max(3.6, 4.35 * invS);

  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const bCol = PAL[base[i]];
      let r = bCol[0];
      let g = bCol[1];
      let b = bCol[2];

      const cAmt = cov[i];
      const dIdx = dot[i];
      if (cAmt > 0.01 && dIdx !== base[i]) {
        const [ca, sa] = SCREEN_CS[dIdx];
        const u = (px * ca + py * sa) / dotPeriod;
        const v = (-px * sa + py * ca) / dotPeriod;
        const fu = fract(u) - 0.5;
        const fv = fract(v) - 0.5;
        const dist = len2(fu, fv);
        const rad = sqrt(cl01(cAmt) * 0.42);
        const aaW = 0.65 / dotPeriod;
        const dotAlpha = sstep(rad + aaW, rad - aaW, dist);
        if (dotAlpha > 0) {
          const dCol = PAL[dIdx];
          r = mix(r, dCol[0], dotAlpha);
          g = mix(g, dCol[1], dotAlpha);
          b = mix(b, dCol[2], dotAlpha);
        }
      }

      const kA = cl01(inkMask[i]);
      if (kA > 0) {
        r = mix(r, PAL[INK][0], kA);
        g = mix(g, PAL[INK][1], kA);
        b = mix(b, PAL[INK][2], kA);
      }

      const isPaper = base[i] === PAPER && kA < 0.2;
      const isQuietBg = base[i] === NAVY && cAmt <= 0.01 && kA < 0.1;
      const fiber = isQuietBg
        ? 0
        : (hash2(px, py, 18) - 0.5) * (isPaper ? 10 : 5) +
          (hash2(px >> 1, py, 41) - 0.5) * (isPaper ? 5 : 2);

      const o4 = i * 4;
      out[o4] = cl(Math.round(r + fiber), 0, 255);
      out[o4 + 1] = cl(Math.round(g + fiber), 0, 255);
      out[o4 + 2] = cl(Math.round(b + fiber), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---------- PASS 5: CLEAN TOP-GUTTER COMIC PRINT PLATE SLUG & SWATCHES (`hud !== false`) ----------
  if (showHud) {
    const slugH = max(5.5, min(9.5, topGutPx * 0.56));
    const slugX = gutPx + 2;
    const slugY = max(2, Math.round((topGutPx - slugH) * 0.5));
    drawGroteskTextRgba(out, W, H, slugX, slugY, 'D18 // HALFTONE-12F', [PAL[INK][0], PAL[INK][1], PAL[INK][2]], {
      capHeightPx: slugH,
      weight: 0.18,
      trackingFrac: 0.12,
    });
    const slugM = measureGroteskText('D18 // HALFTONE-12F', { capHeightPx: slugH, weight: 0.18, trackingFrac: 0.12 });
    const tickX0 = Math.round(slugX + slugM.widthPx + 6);
    const tickY0 = Math.round(slugY + slugH * 0.38);
    const tickW = max(10, Math.round(slugH * 2.2));
    const tickH = max(2, Math.round(slugH * 0.26));
    if (tickX0 + tickW + 60 < W - gutPx) {
      for (let yy = tickY0; yy < min(H, tickY0 + tickH); yy++) {
        for (let xx = tickX0; xx < min(W, tickX0 + tickW); xx++) {
          const o = (yy * W + xx) * 4;
          out[o] = PAL[RED][0];
          out[o + 1] = PAL[RED][1];
          out[o + 2] = PAL[RED][2];
        }
      }
    }

    const chipW = max(6, Math.round(slugH * 1.15));
    const chipH = max(4, Math.round(slugH * 0.76));
    const barRight = W - gutPx - 2;
    const barLeft = barRight - PAL.length * chipW;
    const barTop = max(2, Math.round((topGutPx - chipH) * 0.5));
    if (barLeft > tickX0 + tickW + 8) {
      for (let sIdx = 0; sIdx < PAL.length; sIdx++) {
        const col = PAL[sIdx];
        const x0 = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = x0; xx < x0 + chipW; xx++) {
            const o = (yy * W + xx) * 4;
            const isRim = xx === barLeft || xx === barRight - 1 || yy === barTop || yy === barTop + chipH - 1;
            const c = isRim ? PAL[INK] : col;
            out[o] = c[0];
            out[o + 1] = c[1];
            out[o + 2] = c[2];
          }
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'D18',
  id: 'comic_halftone_12fps',
  title: 'Comic Halftone Stepped-12fps',
  subject:
    'Neon Loop, 2 AM: a custom street-racer cyber-bike with tall sandan backrest, twin upswept takeyari exhausts, and glowing hubless rims banks 46 degrees through a rain-slicked neon urban canyon corner, carving stepped-12fps crimson tail-light ribbons and footpeg sparks',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderD18(width, height, opts),
};
