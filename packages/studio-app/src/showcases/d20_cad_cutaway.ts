// D20 Architectural CAD Cutaway: "Abyssal Helix Fusion Turbine, Section A-A" (v14 Visual Art Overhaul).
// Preserves the canonical 5-color cyanotype architectural blueprint soul (#070C18 midnight indigo field,
// #0F2342 Prussian navy, #1E4D8C cyanotype cobalt, #38F2FF electric cyan accent, #F4EFE6 archival vellum)
// while rebuilding every assembly through the full v14 deterministic 3D sculpted SDF & drafting stack:
//   - Sculpted Observatory Dome & Telescope Assembly (Part 1):
//     * Double-walled hemisphere with 16 meridional structural I-ribs, 3 horizontal stiffening ring
//       purlins, twin raised curved shutter guide tracks flanking the observing slit, retracted arched
//       shutter hood on the rear arc, and a stepped bolted azimuth turret ring with 16 radial gussets.
//     * Precision equatorial fork-mount telescope assembly perched on the generator pier: twin-tine yoke
//       with bearing trunnions, finned primary mirror cell, stepped cylindrical optical tube with 3
//       machined stiffening rings, hollow baffled objective dew shield, and parallel piggyback finder.
//   - Reinforced Concrete Shaft Liner & Foundation Raft (Part 2):
//     * Surface concrete apron and retaining curb at EL+0.00 with subtle paved joint grid.
//     * Precast segmental RC caisson shaft liner with horizontal tubbing joint grooves, interior
//       vertical stiffening pilasters, structural ring-beam corbels, and deep mat foundation raft at
//       EL-23.00 featuring a stepped central thrust-bearing pedestal and radial sump channels.
//   - Spiral Helical Service Ramp (Part 3):
//     * Cantilevered steel-deck helical walkway winding around the shaft interior with sloped fascia
//       stringer, radial tread grooves, wall-mounted triangular cantilever gusset brackets, raised
//       toe-board kickplate, twin horizontal tubular guardrails, and vertical stanchion posts.
//   - Three-Stage Bladed Turbine Rotors & Stator Shrouds (Part 4):
//     * Hollow central drive spindle with concentric internal bore, bolted inter-stage coupling flanges
//       with 8-bolt rings, ribbed synchronous generator rotor drum, and upper exciter cap.
//     * Three stacked turbine stages with tapered conical rotor hubs, bolted retaining collars, 14
//       twisted airfoil-cambered blades per stage, and inter-stage stator diffuser rings anchored by
//       radial structural struts.
//   - Tokamak Plasma Torus Core, Vacuum Vessel & Toroidal Field Coils (Part 5):
//     * Double-walled D-profile toroidal vacuum vessel showing inner first-wall tiles and outer jacket,
//       12 chamfered D-shaped Toroidal Field (TF) magnet coils, 4 horizontal Poloidal Field (PF) ring
//       coils, segmented central superconducting solenoid pancake stack, and an incandescent electric-cyan
//       confined plasma core radiating volumetric bloom and reactor bounce light across the shaft cavity.
//   - Subterranean Coolant Ducts & Bolted Penetration Flanges (Part 6):
//     * Radial insulated coolant manifolds (-X, +X sectioned, -Z buried) fitted with heavy 8-bolt
//       circular penetration flanges and ribbed expansion bellows, paired with a dedicated hidden-line
//       raymarch pass projecting buried rear/side tunnels as crisp dashed electric-cyan lines.
//   - Architectural Cut-Plane Hatching, Geological Soil Strata & Surgical Line-Weight Hierarchy:
//     * Three organic geological strata (topsoil stipple, alluvial gravel till with crisp cobble
//       outlines, fractured basalt bedrock cross-hatch) plus alternating ANSI/ISO 45-degree material
//       hatching across every sectioned concrete, structural steel, alloy vessel, and copper coil plane.
//     * Three-tier CAD line-weight hierarchy (heavy vellum cut profile, medium silhouette/depth edge,
//       fine cyan-vellum internal crease), ISO phantom long-short-short uncut shell pass, selective 2x2
//       edge supersampling, and zero-collision architectural drafting chrome (sheet frame with zone ticks,
//       dimension chains, A-A section flags, leader balloons 1-6, XYZ triad, Parts List & Title Block).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy,
// and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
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
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions, type ShowcaseView } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CANONICAL 5-COLOR CYANOTYPE PALETTE, CONSTANTS & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical D20 paletteRamp: ['070c18', '0f2342', '1e4d8c', '38f2ff', 'f4efe6'] + accent '38f2ff'
const hex = (h: number): C3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const K0: C3 = hex(0x070c18); // #070C18 deep midnight cyanotype paper
const K1: C3 = hex(0x0f2342); // #0F2342 Prussian blueprint shadow navy
const K2: C3 = hex(0x1e4d8c); // #1E4D8C cyanotype architectural cobalt
const CY: C3 = hex(0x38f2ff); // #38F2FF electric cyan accent & plasma core
const PA: C3 = hex(0xf4efe6); // #F4EFE6 archival vellum cream drafting ink

// Derived blueprint drafting mixes strictly inside the canonical 5-color family
const C_MID_NAVY: C3 = [
  K0[0] * 0.45 + K1[0] * 0.55,
  K0[1] * 0.45 + K1[1] * 0.55,
  K0[2] * 0.45 + K1[2] * 0.55,
];
const C_STEEL_HI: C3 = [
  K2[0] * 0.62 + CY[0] * 0.24 + PA[0] * 0.14,
  K2[1] * 0.62 + CY[1] * 0.24 + PA[1] * 0.14,
  K2[2] * 0.62 + CY[2] * 0.24 + PA[2] * 0.14,
];
const C_DIM: C3 = [
  CY[0] * 0.78 + PA[0] * 0.22,
  CY[1] * 0.78 + PA[1] * 0.22,
  CY[2] * 0.78 + PA[2] * 0.22,
];
const C_CREASE: C3 = [
  CY[0] * 0.58 + PA[0] * 0.42,
  CY[1] * 0.58 + PA[1] * 0.42,
  CY[2] * 0.58 + PA[2] * 0.42,
];

// Material IDs (14 engineered architectural & mechanical assemblies + void)
const ID_VOID = 0;
const ID_EARTH = 1;     // Layered geological earth block (3 strata)
const ID_LINER = 2;     // Reinforced concrete (RC) segmental shaft liner & surface apron
const ID_RAFT = 3;      // Heavy RC mat foundation raft & stepped thrust pedestal
const ID_DOME = 4;      // Observatory dome double-walled hemisphere cladding
const ID_DOME_RIB = 5;  // 16 dome ribs, ring purlins, shutter tracks, retracted hood & bolted turret collar
const ID_TELESCOPE = 6; // Precision equatorial fork-mount telescope & baffled dew shield
const ID_SHAFT = 7;     // Hollow central drive spindle, bolted coupling flanges & ribbed generator drum
const ID_ROTOR = 8;     // Three-stage turbine hubs & 14 twisted airfoil blades per stage
const ID_STATOR = 9;    // Inter-stage stator guide ring shrouds & radial diffuser struts
const ID_RAMP = 10;     // Spiral cantilevered service ramp, wall brackets, stanchions & twin guardrails
const ID_VESSEL = 11;   // Double-walled D-profile tokamak vacuum vessel
const ID_COIL = 12;     // 12 D-shaped TF magnet coils, 4 PF rings & central solenoid pancake stack
const ID_PLASMA = 13;   // Incandescent electric-cyan confined plasma torus core
const ID_DUCT = 14;     // Subterranean coolant ducts with 8-bolt penetration flanges & bellows

// Base Tone material colors (strictly harmonious cyanotype-to-vellum architectural tones for Base Tone peel)
const BASE_TONE_COL: readonly C3[] = [
  K0,
  [0.10, 0.17, 0.29], // ID_EARTH     deep slate-indigo geological mass
  [0.18, 0.34, 0.57], // ID_LINER     architectural reinforced concrete blue
  [0.15, 0.29, 0.49], // ID_RAFT      heavy foundation concrete
  [0.21, 0.43, 0.71], // ID_DOME      brushed alloy observatory cladding
  [0.34, 0.62, 0.85], // ID_DOME_RIB  structural ribs, shutter tracks & collar
  [0.64, 0.84, 0.92], // ID_TELESCOPE precision optical tube & fork yoke
  [0.46, 0.72, 0.88], // ID_SHAFT     machined hollow shaft & generator drum
  [0.54, 0.82, 0.94], // ID_ROTOR     sculpted twisted turbine blades & hubs
  [0.27, 0.52, 0.78], // ID_STATOR    inter-stage stator diffuser rings
  [0.40, 0.70, 0.88], // ID_RAMP      cantilevered helical walkway & stanchions
  [0.28, 0.54, 0.80], // ID_VESSEL    D-profile tokamak vacuum vessel
  [0.36, 0.68, 0.90], // ID_COIL      toroidal/poloidal field coils & solenoid
  [0.22, 0.95, 1.00], // ID_PLASMA    incandescent electric-cyan plasma torus
  [0.31, 0.62, 0.84], // ID_DUCT      bolted subterranean coolant conduits
];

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
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);

function unit3(x: number, y: number, z: number): V3 {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function mixC3(a: C3, b: C3, t: number): C3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function hash2(ix: number, iy: number, s = 0): number {
  let h = (Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ============================================================================
// 1. ARCHITECTURAL DIMENSIONS & ISOMETRIC ORTHOGRAPHIC CAMERA
// ============================================================================
// World coordinates: y up, ground plane at y = 0; quadrant x > 0 && z > 0 faces viewer and is cut away.
const B = 1.24;          // Half-width of subterranean earth block (24.8m square footprint)
const R0 = 0.96;         // Outer radius of RC shaft caisson liner
const R1 = 0.84;         // Inner radius of RC shaft liner (1.2m thick reinforced concrete wall)
const YB = -2.30;        // Bottom of mat foundation raft (EL -23.00)
const YT = 0.14;         // Top of turret curb / dome springline
const YC = -1.68;        // Tokamak plasma torus elevation (EL -16.80)
const RT = 0.45;         // Tokamak plasma major radius
const R_DOME = 0.90;     // Observatory dome nominal radius (Ø9000 schematic dome span)
const RAMP_PITCH = 0.72; // Helical service ramp vertical pitch per full turn
const ROTOR_YS = [-1.18, -0.82, -0.46] as const;
const STATOR_YS = [-1.00, -0.64] as const;
const EARTH1 = -0.38;    // Topsoil -> alluvial gravel bedding plane
const EARTH2 = -1.16;    // Alluvial gravel -> fractured basalt bedrock bedding plane

// Telescope optical axis aimed cleanly out the dome meridian slit toward (-1, +1.22, +1)
const TEL_PIVOT: V3 = [0.0, YT + 0.34, 0.0];
const TEL_DIR: V3 = unit3(-0.62, 0.76, 0.62);
const TEL_RGT: V3 = unit3(0.7071, 0.0, 0.7071); // Horizontal trunnion axis perpendicular to slit meridian
const TEL_UP: V3 = cross3(TEL_RGT, TEL_DIR);

// True architectural isometric orthographic camera basis
const CV: V3 = unit3(1.0, 0.81649658, 1.0); // Looking from (+1, +0.8165, +1) toward origin
const RV: V3 = unit3(1.0, 0.0, -1.0);       // Screen-right axis
const UV: V3 = cross3(CV, RV);              // Screen-up axis = unit(-0.4082, 0.8165, -0.4082)
const CAM_TARGET: V3 = [0.0, -0.90, 0.0];
const SCX_HUD = 194.0;   // Balanced slightly left when Parts List & Title Block occupy bottom-right
const SCX_CLEAN = 240.0; // Dead-center hero poise when hud: false (960x720, 16:9, 9:16, passPeel)
const SCY_REF = 181.0;
const S_REF = 70.5;

// Camera-space lighting vector (upper-left architectural drafting key + cool fill)
const LIGHT_KEY: V3 = unit3(-0.46, 0.80, 0.38);

function projectRefAt(x: number, y: number, z: number, scx: number): [number, number] {
  const px = x - CAM_TARGET[0];
  const py = y - CAM_TARGET[1];
  const pz = z - CAM_TARGET[2];
  const u = px * RV[0] + py * RV[1] + pz * RV[2];
  const v = px * UV[0] + py * UV[1] + pz * UV[2];
  return [scx + S_REF * u, SCY_REF - S_REF * v];
}

// Exact Ray-AABB slab intersection for O(1) empty-margin skipping across all 3 raymarch passes
function intersectAABB(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number,
  tMinOut: Float32Array,
): boolean {
  const invX = 1.0 / dx;
  const invY = 1.0 / dy;
  const invZ = 1.0 / dz;
  const tx1 = (minX - ox) * invX;
  const tx2 = (maxX - ox) * invX;
  let tmin = min(tx1, tx2);
  let tmax = max(tx1, tx2);

  const ty1 = (minY - oy) * invY;
  const ty2 = (maxY - oy) * invY;
  tmin = max(tmin, min(ty1, ty2));
  tmax = min(tmax, max(ty1, ty2));

  const tz1 = (minZ - oz) * invZ;
  const tz2 = (maxZ - oz) * invZ;
  tmin = max(tmin, min(tz1, tz2));
  tmax = min(tmax, max(tz1, tz2));

  if (tmax < max(0.1, tmin)) return false;
  tMinOut[0] = max(0.1, tmin - 0.05);
  tMinOut[1] = tmax + 0.05;
  return true;
}

// ============================================================================
// 2. 3D SCULPTED ARCHITECTURAL & MECHANICAL SDF PRIMITIVES
// ============================================================================
function sdCylY(r: number, y: number, rad: number, y0: number, y1: number): number {
  const dr = r - rad;
  const dy = max(y0 - y, y - y1);
  return len2(max(dr, 0), max(dy, 0)) + min(max(dr, dy), 0);
}

function sdCylYBevel(r: number, y: number, rad: number, y0: number, y1: number, bev: number): number {
  return sdCylY(r, y, rad - bev, y0 + bev, y1 - bev) - bev;
}

function sdBox(x: number, y: number, z: number, bx: number, by: number, bz: number): number {
  const qx = abs(x) - bx;
  const qy = abs(y) - by;
  const qz = abs(z) - bz;
  return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0);
}

function sdRod(a: number, b: number, c: number, a0: number, a1: number, rad: number): number {
  const dr = len2(b, c) - rad;
  const da = max(a0 - a, a - a1);
  return len2(max(dr, 0), max(da, 0)) + min(max(dr, da), 0);
}

function sdCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rad: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-12));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - rad;
}

// Authentic tokamak D-shaped poloidal cross-section signed distance (pinched on inner leg)
function tokamakDMetric(r: number, y: number): number {
  const u = r - RT;
  const v = y - YC;
  // Smooth D-elongation & triangularity: slightly taller vertically, flatter toward central solenoid
  const uScale = u < 0 ? 1.18 : 0.96;
  const vScale = 0.84;
  const du = u * uScale;
  const dv = v * vScale;
  return sqrt(du * du + dv * dv);
}

function sdPlasma(r: number, y: number): number {
  return tokamakDMetric(r, y) - 0.082;
}

// Subterranean coolant duct along radial axis `a` with 8-bolt penetration flanges & bellows rings
function sdCoolantPipe(a: number, b: number, c: number, aEnd: number, simpleHidden: boolean): number {
  const rr = len2(b, c);
  // Hollow pipe barrel from inner shaft wall R1 out to aEnd
  const barrel = max(sdRod(a, b, c, R1 - 0.02, aEnd, 0.114), 0.076 - rr);
  if (simpleHidden) {
    // Clean flange + barrel silhouette for hidden-line mode (avoids bolt-head pixel scatter)
    const flW = max(sdRod(a, b, c, R0 + 0.01, R0 + 0.055, 0.156), 0.076 - rr);
    const flO = max(sdRod(a, b, c, aEnd - 0.055, aEnd - 0.015, 0.160), 0.076 - rr);
    return min(barrel, min(flW, flO));
  }
  let d = barrel;
  // Bolted circular flange at outer earth-wall exit (a = aEnd - 0.03) and liner wall (a = R0 + 0.03)
  if (abs(a - (aEnd - 0.03)) < 0.08 || abs(a - (R0 + 0.03)) < 0.08) {
    const flOuter = max(sdRod(a, b, c, aEnd - 0.055, aEnd - 0.015, 0.164), 0.076 - rr);
    const flWall = max(sdRod(a, b, c, R0 + 0.008, R0 + 0.052, 0.158), 0.076 - rr);
    d = min(d, min(flOuter, flWall));
    // 8 raised bolt heads on the exposed outer flange face
    if (abs(a - (aEnd - 0.03)) < 0.06 && rr > 0.10 && rr < 0.18) {
      const ang = atan2(c, b);
      const step = TAU / 8;
      const aa = ang - step * Math.round(ang / step);
      const lb = rr * cos(aa) - 0.140;
      const lc = rr * sin(aa);
      const bolt = sdRod(a, lb, lc, aEnd - 0.068, aEnd - 0.002, 0.014);
      d = min(d, bolt);
    }
  }
  // 3 expansion bellows stiffening rings along the duct barrel
  const belA = a - (R0 + 0.155);
  if (abs(belA) < 0.085 && rr > 0.085 && rr < 0.16) {
    const k = cl(Math.round(belA / 0.042), -1, 1);
    const ringD = len2(rr - 0.116, belA - k * 0.042) - 0.015;
    d = min(d, ringD);
  }
  return d;
}

// ============================================================================
// 3. MASTER 3D SCENE EVALUATOR (MODE 0: SECTION, MODE 1: PHANTOM, MODE 2: DUCTS)
// ============================================================================
let G_HID = 0;
let G_SOLID = 0;
let G_NO_CUT = 0; // 1 when hit belongs to uncut foreground instrument (telescope)

function evalScene(x: number, y: number, z: number, mode: number): number {
  const r = len2(x, z);
  const dY = y - YC;
  let d = 1e9;
  let id = ID_VOID;

  const U = (dd: number, m: number): void => {
    if (dd < d) {
      d = dd;
      id = m;
    }
  };

  // --- Mode 2 & Mode 0: Subterranean Coolant Ducts (-X, +X protruding flange, -Z hidden) ---
  if (mode !== 1) {
    // Bounding fast-reject around coolant duct elevation YC
    const ductBand = abs(dY) - 0.20;
    if (ductBand > 0.04) {
      if (mode === 2) {
        G_HID = ID_DUCT;
        return ductBand;
      }
      U(ductBand, ID_DUCT);
    } else {
      const simp = mode === 2;
      U(sdCoolantPipe(-x, dY, z, B + 0.04, simp), ID_DUCT);
      U(sdCoolantPipe(x, dY, z, B + 0.15, simp), ID_DUCT); // Exposed right-front stub with bolted flange!
      U(sdCoolantPipe(-z, dY, x, B + 0.04, simp), ID_DUCT);
      if (mode === 2) {
        G_HID = id;
        return d;
      }
    }
  }

  // --- Subterranean Earth Block (with carved shaft bore and coolant tunnels) ---
  const tunX = len2(dY, z);
  const tunZ = sdRod(-z, dY, x, 0, 3.0, 0.114);
  const earthBox = sdBox(x, y - YB * 0.5, z, B, -YB * 0.5, B);
  const earth = max(earthBox, R0 - r, 0.114 - tunX, -tunZ);
  U(earth, ID_EARTH);

  // --- Reinforced Concrete (RC) Shaft Liner, Surface Apron & Retaining Curb ---
  const linerWall = max(
    abs(r - (R0 + R1) * 0.5) - (R0 - R1) * 0.5,
    YB - y,
    y - YT,
    0.078 - tunX,
    -(tunZ + 0.036),
  );
  if (mode !== 1) {
    // Stepped surface retaining apron ring around the observatory collar at EL+0.00 (mode 0 only so phantom stays ultra-clean)
    const apron = sdCylYBevel(r, y, R0 + 0.14, -0.02, 0.055, 0.012);
    const apronHollow = max(apron, R1 - r);
    U(min(linerWall, apronHollow), ID_LINER);
  } else {
    U(linerWall, ID_LINER);
  }

  // --- Observatory Dome Shell + Meridional Ribs + Shutter Tracks + Azimuth Collar ---
  const domeB = len3(x, y - YT, z) - (R_DOME + 0.18);
  if (domeB > 0.04 || y < YT - 0.16) {
    U(max(domeB, YT - 0.16 - y), ID_DOME);
  } else {
    const dyDome = y - YT;
    const rSph = len3(x, dyDome, z);
    // Meridian observing slit aligned along (-0.7071, 0, +0.7071)
    const slitPerp = (x + z) * 0.70710678;
    const slitAlong = (z - x) * 0.70710678; // > 0 on front-left viewing side
    const slitCut = max(abs(slitPerp) - 0.112, -slitAlong - 0.05);

    // Double-skinned dome cladding shell
    const domeShell = max(abs(rSph - R_DOME) - 0.022, YT - y, -slitCut);
    U(domeShell, ID_DOME);

    if (mode === 0) {
      // Stepped machined azimuth turret collar & bolted flange ring at dome springline
      const collarBase = sdCylYBevel(r, y, R_DOME + 0.095, YT - 0.045, YT + 0.052, 0.012);
      const collarHollow = max(collarBase, R1 - 0.01 - r);
      U(collarHollow, ID_DOME_RIB);

      const a = atan2(z, x);
      // 16 sculpted external meridional structural ribs + radial collar gusset brackets
      const ribStep = TAU / 16;
      const aRib = a - ribStep * Math.round(a / ribStep);
      const ribTang = r * abs(aRib);
      const ribShell = max(abs(rSph - (R_DOME + 0.018)) - 0.018, ribTang - 0.016, YT + 0.02 - y, -slitCut);
      U(ribShell, ID_DOME_RIB);

      // 16 vertical radial gusset brackets locking the turret collar onto the concrete apron
      if (y > 0.03 && y < YT + 0.05 && r > R_DOME - 0.02 && r < R_DOME + 0.16) {
        const lx = r * cos(aRib);
        const lz = r * sin(aRib);
        const gusset = sdBox(lx - (R_DOME + 0.088), y - (YT - 0.02), lz, 0.042, 0.045, 0.012);
        U(gusset, ID_DOME_RIB);
      }

      // 3 horizontal stiffening ring purlins encircling the dome cladding
      const el = atan2(dyDome, r);
      for (const elP of [0.36, 0.76, 1.14]) {
        const purlin = max(
          abs(rSph - (R_DOME + 0.014)) - 0.014,
          abs(el - elP) * R_DOME - 0.015,
          YT + 0.04 - y,
          -slitCut,
        );
        U(purlin, ID_DOME_RIB);
      }

      // Twin raised curved shutter guide tracks flanking the observing slit
      const trackSide = abs(abs(slitPerp) - 0.128) - 0.019;
      const trackD = max(abs(rSph - (R_DOME + 0.026)) - 0.024, trackSide, YT - y, -slitAlong - 0.12);
      U(trackD, ID_DOME_RIB);

      // Partially retracted arched shutter hood resting on the rear meridian arc (slitAlong < -0.10)
      const hoodD = max(
        abs(rSph - (R_DOME + 0.038)) - 0.018,
        abs(slitPerp) - 0.145,
        slitAlong + 0.08,
        YT + 0.18 - y,
      );
      U(hoodD, ID_DOME_RIB);
    }
  }

  // Mode 1 stops here: phantom uncut shell (earth block + RC liner + observatory dome)
  if (mode === 1) {
    G_HID = id;
    return d;
  }

  // --- Foundation Mat Raft & Stepped Thrust-Bearing Pedestal (EL -23.00) ---
  const raftMain = sdCylY(r, y, R1 + 0.01, YB, YB + 0.17);
  const pedestal1 = sdCylYBevel(r, y, 0.34, YB + 0.15, YB + 0.25, 0.014);
  const pedestal2 = sdCylYBevel(r, y, 0.22, YB + 0.23, YB + 0.31, 0.010);
  U(min(raftMain, min(pedestal1, pedestal2)), ID_RAFT);

  // --- Interior Concrete Ring-Beam Corbels (generator deck shelf & tokamak ceiling gallery) ---
  const topCorbel = max(sdCylYBevel(r, y, R1 + 0.01, YT - 0.18, YT - 0.05, 0.012), 0.69 - r);
  const midCorbel = max(sdCylYBevel(r, y, R1 + 0.01, YC + 0.31, YC + 0.38, 0.010), 0.72 - r);
  U(min(topCorbel, midCorbel), ID_LINER);

  // --- Hollow Central Drive Spindle, Bolted Inter-Stage Flanges & Ribbed Generator Drum ---
  // Hollow shaft core (r = 0.036..0.076) so the quarter-section clearly shows the internal coolant bore!
  const spindle = max(sdCylY(r, y, 0.076, YB + 0.25, YT + 0.16), 0.034 - r);
  U(spindle, ID_SHAFT);

  // Inter-stage bolted shaft coupling flanges (between rotor stages and above tokamak)
  for (const yf of [-1.36, -1.00, -0.64, -0.24]) {
    const fl = max(sdCylYBevel(r, y, 0.128, yf - 0.026, yf + 0.026, 0.006), 0.034 - r);
    U(fl, ID_SHAFT);
    if (abs(y - yf) < 0.055 && r > 0.085 && r < 0.145) {
      const a = atan2(z, x);
      const bStep = TAU / 8;
      const aa = a - bStep * Math.round(a / bStep);
      const bx = r * cos(aa) - 0.104;
      const bz = r * sin(aa);
      U(sdCylY(len2(bx, bz), y, 0.011, yf - 0.038, yf + 0.038), ID_SHAFT);
    }
  }

  // Upper ribbed synchronous generator rotor drum + exciter crown beneath the telescope pier
  const genDrum = sdCylYBevel(r, y, 0.30, YT - 0.08, YT + 0.14, 0.015);
  const genCap = sdCylYBevel(r, y, 0.20, YT + 0.12, YT + 0.21, 0.012);
  let genD = min(genDrum, genCap);
  if (y > YT - 0.06 && y < YT + 0.12 && r > 0.26 && r < 0.33) {
    // Vertical cooling stator ribs around the generator drum
    const a = atan2(z, x);
    const gStep = TAU / 20;
    const aa = a - gStep * Math.round(a / gStep);
    const ribG = sdBox(r * cos(aa) - 0.305, y - (YT + 0.03), r * sin(aa), 0.016, 0.075, 0.011);
    genD = min(genD, ribG);
  }
  U(genD, ID_SHAFT);

  // --- Tokamak Double-Walled D-Profile Vacuum Vessel, Plasma Core, 12 TF Coils & Solenoid ---
  const tokB = max(abs(dY) - 0.36, r - 0.78);
  if (tokB > 0.04) {
    U(tokB, ID_COIL);
  } else {
    const dD = tokamakDMetric(r, y);
    // Double-walled D-profile vacuum vessel (inner first-wall + outer cryostat jacket)
    const vvInner = abs(dD - 0.148) - 0.014;
    const vvOuter = abs(dD - 0.194) - 0.014;
    // Radial structural web ring connecting inner and outer vacuum vessel walls on midplane
    const vvWeb = max(abs(dD - 0.171) - 0.024, abs(dY) - 0.013);
    U(min(min(vvInner, vvOuter), vvWeb), ID_VESSEL);

    // Incandescent electric-cyan plasma torus core
    U(sdPlasma(r, y), ID_PLASMA);

    // Central superconducting solenoid pancake stack (r = 0.088..0.168)
    const solCyl = max(sdCylYBevel(r, y, 0.168, YC - 0.28, YC + 0.28, 0.012), 0.082 - r);
    // Horizontal pancake winding grooves
    const solGroove = 0.008 - len2(max(0, 0.168 - r), abs(fract((y - YC + 0.28) / 0.056) - 0.5) * 0.056);
    U(max(solCyl, solGroove), ID_COIL);

    // 12 sculpted chamfered D-shaped Toroidal Field (TF) magnet coils
    const a = atan2(z, x);
    const cStep = TAU / 12;
    const aa = a - cStep * Math.round(a / cStep);
    const lx = r * cos(aa);
    const lz = r * sin(aa);
    const coilD = tokamakDMetric(lx, y);
    const tfCoil = max(abs(coilD - 0.252) - 0.028, abs(lz) - 0.026) - 0.005;
    U(tfCoil, ID_COIL);

    // 4 horizontal Poloidal Field (PF) equilibrium ring coils (upper/lower inner & outer)
    const pf1 = max(abs(r - 0.64) - 0.024, abs(abs(dY) - 0.245) - 0.022) - 0.004;
    const pf2 = max(abs(r - 0.30) - 0.022, abs(abs(dY) - 0.295) - 0.020) - 0.004;
    U(min(pf1, pf2), ID_COIL);
  }

  // --- Three-Stage Sculpted Bladed Turbine Rotors (14 twisted airfoil blades/stage) ---
  const rotBand = max(y - (-0.30), -1.32 - y, r - 0.62);
  if (rotBand > 0.04) {
    U(rotBand, ID_ROTOR);
  } else {
    const a = atan2(z, x);
    const bStep = TAU / 14;
    for (let st = 0; st < 3; st++) {
      const yr = ROTOR_YS[st];
      const ly = y - yr;
      if (abs(ly) > 0.14) {
        U(abs(ly) - 0.075, ID_ROTOR);
        continue;
      }
      // Sculpted conical rotor hub with beveled retaining collar
      const hubTaper = 0.046 * (1.0 - cl01((r - 0.08) / 0.16) * 0.38);
      const hub = max(r - 0.215, abs(ly) - hubTaper, 0.070 - r) - 0.005;
      const hubRim = sdCylYBevel(r, y, 0.185, yr - 0.056, yr + 0.056, 0.008);
      U(min(hub, max(hubRim, 0.135 - r)), ID_ROTOR);

      // 14 twisted airfoil-cambered blades (staggered phase per stage for visual rhythm)
      const aStage = a + st * 0.16;
      const aa = aStage - bStep * Math.round(aStage / bStep);
      const bx = r * cos(aa);
      const bz = r * sin(aa);
      // Radial pitch twist: steeper at root (0.48 rad), flatter aerodynamic pitch at tip (0.80 rad)
      const spanT = cl01((bx - 0.19) / 0.37);
      const twist = 0.48 + spanT * 0.34;
      const cs = cos(twist);
      const sn = sin(twist);
      // Subtle airfoil camber curvature
      const camber = 0.014 * (1.0 - spanT * 0.4) * sin(spanT * PI);
      const chordCoord = bz * cs + ly * sn;
      const thickCoord = -bz * sn + ly * cs - camber;
      const chordHalf = 0.074 - spanT * 0.016;
      const thickHalf = 0.015 - spanT * 0.006;
      const blade = (sdBox(bx - 0.375, chordCoord, thickCoord, 0.185, chordHalf, thickHalf) - 0.004) * 0.78;
      U(blade, ID_ROTOR);
    }

    // Inter-stage Stator Guide Ring Shrouds & 6 Radial Diffuser Struts
    for (let st = 0; st < 2; st++) {
      const ys = STATOR_YS[st];
      const ly = y - ys;
      if (abs(ly) > 0.09) continue;
      // Outer stator diffuser collar (r = 0.57..0.615) cleanly framing the rotor tips!
      const shroud = max(abs(r - 0.592) - 0.022, abs(ly) - 0.036) - 0.004;
      U(shroud, ID_STATOR);
      // 6 radial streamlined struts anchoring the stator collar to the RC shaft liner wall
      const sStep = TAU / 6;
      const as = a - sStep * Math.round(a / sStep);
      const sx = r * cos(as);
      const sz = r * sin(as);
      const strut = sdBox(sx - 0.72, ly, sz, 0.135, 0.018, 0.016) - 0.003;
      U(strut, ID_STATOR);
    }
  }

  // --- Spiral Helical Service Ramp, Cantilever Wall Brackets, Stanchions & Twin Guardrails ---
  const rampBand = max(0.63 - r, r - 0.86, YB + 0.16 - y, y - (YT - 0.02));
  if (rampBand > 0.04) {
    U(rampBand, ID_RAMP);
  } else {
    const a = atan2(z, x);
    const dyH = y - RAMP_PITCH * (a / TAU);
    const tDeck = dyH - RAMP_PITCH * Math.round(dyH / RAMP_PITCH);
    const yLim = max(YB + 0.22 - y, y - (YT - 0.10));

    // Cantilevered steel walkway deck (r = 0.675..0.84) terminating cleanly beneath the top corbel
    const yLimDeck = max(YB + 0.22 - y, y - (YT - 0.22));
    const yLimRail = max(YB + 0.22 - y, y - (YT - 0.18));
    const deck = max(abs(tDeck) - 0.020, abs(r - 0.758) - 0.084, yLimDeck) * 0.72;
    const fascia = max(abs(tDeck + 0.022) - 0.028, abs(r - 0.680) - 0.015, yLimDeck) * 0.75;
    U(min(deck, fascia), ID_RAMP);

    // Twin tubular guardrails (knee rail + top handrail) sized cleanly for anti-aliased drafting clarity
    const tMid = tDeck - 0.068;
    const tTop = tDeck - 0.134;
    const railMid = max(len2(tMid - RAMP_PITCH * Math.round(tMid / RAMP_PITCH), r - 0.682) - 0.013, yLimRail) * 0.72;
    const railTop = max(len2(tTop - RAMP_PITCH * Math.round(tTop / RAMP_PITCH), r - 0.682) - 0.015, yLimRail) * 0.72;
    U(min(railMid, railTop), ID_RAMP);

    // Vertical handrail stanchion posts every 30 deg (12 clean architectural posts per helical turn)
    const pStep = TAU / 12;
    const ap = a - pStep * Math.round(a / pStep);
    const pxP = r * cos(ap) - 0.682;
    const pzP = r * sin(ap);
    const post = max(len2(pxP, pzP) - 0.014, max(-tDeck - 0.01, tDeck - 0.138), yLimRail) * 0.76;
    U(post, ID_RAMP);

    // Wall-mounted triangular cantilever gusset brackets underneath deck every 30 deg (12 per turn)
    const bStep = TAU / 12;
    const ab = a - bStep * Math.round(a / bStep);
    const bxG = r * cos(ab);
    const bzG = r * sin(ab);
    const brDepth = 0.024 + 0.088 * cl01((bxG - 0.68) / 0.16);
    const bracket = max(
      abs(bzG) - 0.014,
      max(tDeck + 0.01, -tDeck - brDepth),
      abs(bxG - 0.76) - 0.082,
      yLimDeck,
    ) * 0.78;
    U(bracket, ID_RAMP);
  }

  // Save sectioned solid distance before applying the quarter-section cut
  const dSectioned = max(d, min(x, z));
  const idSectioned = id;
  const solidSectioned = d;

  // --- Precision Observatory Telescope & Equatorial Fork Yoke (kept intact above dome deck!) ---
  let dTel = 1e9;
  const telBound = len3(x - TEL_PIVOT[0], y - TEL_PIVOT[1], z - TEL_PIVOT[2]) - 0.82;
  if (telBound < 0.04) {
    const rxT = x - TEL_PIVOT[0];
    const ryT = y - TEL_PIVOT[1];
    const rzT = z - TEL_PIVOT[2];
    // Local coordinates along telescope optical axis (h), trunnion right axis (u), perpendicular up (v)
    const h = rxT * TEL_DIR[0] + ryT * TEL_DIR[1] + rzT * TEL_DIR[2];
    const u = rxT * TEL_RGT[0] + ryT * TEL_RGT[1] + rzT * TEL_RGT[2];
    const v = rxT * TEL_UP[0] + ryT * TEL_UP[1] + rzT * TEL_UP[2];
    const rTube = len2(u, v);

    // Stepped optical tube assembly (OTA):
    // Rear finned mirror cell (h = -0.26..-0.14, r = 0.092)
    const rearCell = sdRod(h, u, v, -0.26, -0.13, 0.092);
    // Main optical barrel (h = -0.14..0.44, r = 0.078)
    const mainBarrel = sdRod(h, u, v, -0.14, 0.45, 0.078);
    // Hollow flared baffled dew shield / objective hood (h = 0.42..0.68, r = 0.096, inner bore 0.072)
    const dewShield = max(sdRod(h, u, v, 0.42, 0.68, 0.096), max(0.072 - rTube, 0.44 - h));
    // 3 machined stiffening rings along OTA
    const ring1 = sdRod(h, u, v, -0.04, 0.02, 0.094);
    const ring2 = sdRod(h, u, v, 0.22, 0.26, 0.090);
    const ring3 = sdRod(h, u, v, 0.42, 0.46, 0.104);
    // Piggyback parallel guide finder scope perched above the OTA
    const finder = sdRod(h, u, v - 0.118, -0.02, 0.36, 0.022);
    const fMount1 = sdCapsule(h, u, v, 0.04, 0, 0.075, 0.04, 0, 0.118, 0.011);
    const fMount2 = sdCapsule(h, u, v, 0.26, 0, 0.075, 0.26, 0, 0.118, 0.011);

    // Equatorial twin-tine fork yoke & circular pier base seated on the generator cap
    const pier = sdCylYBevel(r, y, 0.125, YT + 0.19, YT + 0.27, 0.010);
    const yokeBase = sdBox(u, y - (YT + 0.285), rxT * (-TEL_RGT[2]) + rzT * TEL_RGT[0], 0.155, 0.022, 0.045) - 0.005;
    // Left & right fork tines rising to the bearing trunnions at (u = +-0.135, y = TEL_PIVOT[1])
    const tineL = sdCapsule(
      x, y, z,
      TEL_RGT[0] * 0.135, YT + 0.28, TEL_RGT[2] * 0.135,
      TEL_RGT[0] * 0.135, TEL_PIVOT[1] + 0.01, TEL_RGT[2] * 0.135,
      0.024,
    );
    const tineR = sdCapsule(
      x, y, z,
      -TEL_RGT[0] * 0.135, YT + 0.28, -TEL_RGT[2] * 0.135,
      -TEL_RGT[0] * 0.135, TEL_PIVOT[1] + 0.01, -TEL_RGT[2] * 0.135,
      0.024,
    );
    // Bearing trunnion axle linking yoke tines into the central cradle ring
    const trunnion = sdRod(u, h, v, -0.165, 0.165, 0.026);

    dTel = min(
      min(min(rearCell, mainBarrel), dewShield),
      min(min(ring1, min(ring2, ring3)), min(finder, min(fMount1, fMount2))),
    );
    dTel = min(dTel, min(min(pier, yokeBase), min(min(tineL, tineR), trunnion)));
  }

  if (dTel < dSectioned) {
    G_SOLID = dTel;
    G_HID = ID_TELESCOPE;
    G_NO_CUT = 1;
    return dTel;
  }

  G_SOLID = solidSectioned;
  G_HID = idSectioned;
  G_NO_CUT = 0;
  return dSectioned;
}

// ============================================================================
// 4. GEOLOGICAL STRATA, GRAVEL COBBLES & ANSI/ISO 45-DEGREE CUT HATCHING
// ============================================================================
interface Cobble {
  readonly u: number;
  readonly y: number;
  readonly r: number;
  readonly aspect: number;
}

const COBBLES: readonly Cobble[] = (() => {
  const rng = new Xoshiro128(0xd2014a);
  const list: Cobble[] = [];
  // Deterministic cleanly spaced alluvial cobble stones inside Stratum 2 (u in [R0+0.04, B-0.04])
  for (let attempt = 0; attempt < 220 && list.length < 18; attempt++) {
    const u = R0 + 0.045 + rng.nextFloat() * (B - R0 - 0.09);
    const y = EARTH2 + 0.09 + rng.nextFloat() * (EARTH1 - EARTH2 - 0.18);
    const r = 0.022 + rng.nextFloat() * 0.022;
    let ok = true;
    for (const c of list) {
      if (len2(u - c.u, y - c.y) < r + c.r + 0.032) {
        ok = false;
        break;
      }
    }
    if (ok) list.push({ u, y, r, aspect: 0.78 + rng.nextFloat() * 0.34 });
  }
  return list;
})();

function earthStratumAt(u: number, y: number): number {
  const b1 = EARTH1 + 0.034 * sin(u * 7.8 + 0.9) + 0.014 * cos(u * 15.2);
  const b2 = EARTH2 + 0.052 * sin(u * 5.2 + 2.1) + 0.018 * cos(u * 11.4 + 0.4);
  return y > b1 ? 0 : y > b2 ? 1 : 2;
}

// Anti-aliased reference-space 45-degree drafting hatch wave (smooth, coherent diagonal neighbors!)
function aaHatch(rx: number, ry: number, spacingRef: number, dir: 1 | -1, lineWRef = 1.05): number {
  const coord = dir === 1 ? (rx + ry) * 0.70710678 : (rx - ry) * 0.70710678;
  const dist = abs(fract(coord / spacingRef + 0.5) - 0.5) * spacingRef;
  return 1.0 - sstep(lineWRef * 0.40, lineWRef * 0.98, dist);
}

// Paired ANSI/ISO double-line 45-degree hatch (used for reinforced concrete & alloy cryostat walls)
function aaPairedHatch(rx: number, ry: number, spacingRef: number, pairGapRef: number, dir: 1 | -1, lineWRef = 0.98): number {
  const coord = dir === 1 ? (rx + ry) * 0.70710678 : (rx - ry) * 0.70710678;
  const d1 = abs(fract(coord / spacingRef + 0.5) - 0.5) * spacingRef;
  const d2 = abs(fract((coord - pairGapRef) / spacingRef + 0.5) - 0.5) * spacingRef;
  const d = min(d1, d2);
  return 1.0 - sstep(lineWRef * 0.38, lineWRef * 0.96, d);
}

// ============================================================================
// 5. RAYMARCHER, SOFT SHADOWS, 4-TAP SDF AO & SHADING KERNELS
// ============================================================================
interface RayHit {
  hit: boolean;
  id: number;
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  cut: number; // 0 = uncut, 1 = x=0 plane, 2 = z=0 plane
  glow: number;
}

function makeRayHit(): RayHit {
  return { hit: false, id: 0, t: 99, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, cut: 0, glow: 0 };
}

const SLAB_TMP = new Float32Array(2);

function traceMode(rx: number, ry: number, mode: number, scx: number, out: RayHit): void {
  out.hit = false;
  out.id = ID_VOID;
  out.t = 99;
  out.cut = 0;
  out.glow = 0;

  const u = (rx - scx) / S_REF;
  const v = (SCY_REF - ry) / S_REF;
  const ox = CAM_TARGET[0] + RV[0] * u + UV[0] * v + CV[0] * 6.0;
  const oy = CAM_TARGET[1] + RV[1] * u + UV[1] * v + CV[1] * 6.0;
  const oz = CAM_TARGET[2] + RV[2] * u + UV[2] * v + CV[2] * 6.0;
  const dx = -CV[0];
  const dy = -CV[1];
  const dz = -CV[2];

  // Tight mode-specific bounding boxes skip empty margin pixels in O(1)!
  let minX = -1.44, minY = YB - 0.08, minZ = -1.44;
  let maxX = 1.44, maxY = YT + R_DOME + 0.22, maxZ = 1.44;
  if (mode === 2) {
    minY = YC - 0.22;
    maxY = YC + 0.22;
  }

  if (!intersectAABB(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ, SLAB_TMP)) {
    return;
  }

  let t = SLAB_TMP[0];
  const tEnd = SLAB_TMP[1];
  let g = 0;
  let hit = false;
  const maxSteps = mode === 0 ? 180 : 112;

  for (let s = 0; s < maxSteps && t < tEnd; s++) {
    const x = ox + dx * t;
    const y = oy + dy * t;
    const z = oz + dz * t;
    const d = evalScene(x, y, z, mode);
    if (mode === 0) {
      // Accumulate crisp volumetric cyan plasma glow inside the cut shaft cavity
      const dp = max(sdPlasma(len2(x, z), y), min(x, z), 0);
      if (dp < 0.55) {
        g += exp(-dp * 12.5) * min(abs(d), 0.042);
      }
    }
    if (d < 0.0014) {
      hit = true;
      break;
    }
    // Conservative step factor inside the detailed turbine/ramp cavity eliminates grazing speckles!
    const stepScale = mode === 0 && x * x + z * z < 0.85 ? 0.72 : 0.86;
    t += max(d * stepScale, 0.0016);
  }

  if (mode === 0) out.glow = g;
  if (!hit) return;

  const x = ox + dx * t;
  const y = oy + dy * t;
  const z = oz + dz * t;
  // Exact tetrahedral finite-difference gradient normal
  const e = 0.0018;
  const d1 = evalScene(x + e, y - e, z - e, mode);
  const d2 = evalScene(x - e, y - e, z + e, mode);
  const d3 = evalScene(x - e, y + e, z - e, mode);
  const d4 = evalScene(x + e, y + e, z + e, mode);
  const nx = d1 - d2 - d3 + d4;
  const ny = -d1 - d2 + d3 + d4;
  const nz = -d1 + d2 - d3 + d4;
  const nl = len3(nx, ny, nz) || 1;

  evalScene(x, y, z, mode);
  out.hit = true;
  out.id = G_HID;
  out.t = t;
  out.x = x;
  out.y = y;
  out.z = z;
  out.nx = nx / nl;
  out.ny = ny / nl;
  out.nz = nz / nl;
  if (mode === 0 && !G_NO_CUT && min(x, z) > G_SOLID - 0.0045) {
    out.cut = x < z ? 1 : 2;
  }
}

// 4-tap SDF ambient occlusion for crisp architectural crevice depth
function calcAO(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  let ao = 1.0;
  let sca = 1.0;
  for (let i = 1; i <= 4; i++) {
    const h = 0.025 + 0.055 * i;
    const d = evalScene(x + nx * h, y + ny * h, z + nz * h, 0);
    ao -= max(0, h - d) * sca * 1.45;
    sca *= 0.68;
  }
  return cl01(ao);
}

// Short soft raymarched shadow along architectural key light
function calcSoftShadow(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  let res = 1.0;
  let t = 0.032;
  const sx = x + nx * 0.006;
  const sy = y + ny * 0.006;
  const sz = z + nz * 0.006;
  for (let i = 0; i < 20 && t < 1.65; i++) {
    const h = evalScene(sx + LIGHT_KEY[0] * t, sy + LIGHT_KEY[1] * t, sz + LIGHT_KEY[2] * t, 0);
    if (h < 0.0015) return 0.18;
    res = min(res, 7.5 * h / t);
    t += cl(h * 0.85, 0.025, 0.18);
  }
  return cl(res, 0.18, 1.0);
}

// Restrained cyanotype blueprint paper field (subtle grid preserving >= 30% Gate 10 negative space!)
function evalBlueprintPaper(rx: number, ry: number): C3 {
  // Subtle drafting grid: major every 40 ref-px, minor every 10 ref-px, softly restrained in margins
  const dxC = (rx - 216) / 260;
  const dyC = (ry - 178) / 210;
  const focus = 0.52 + 0.48 * exp(-(dxC * dxC + dyC * dyC) * 1.4);

  const dMajX = abs(fract(rx / 40 + 0.5) - 0.5) * 40;
  const dMajY = abs(fract(ry / 40 + 0.5) - 0.5) * 40;
  const maj = max(1.0 - sstep(0.28, 0.72, dMajX), 1.0 - sstep(0.28, 0.72, dMajY));

  const dMinX = abs(fract(rx / 10 + 0.5) - 0.5) * 10;
  const dMinY = abs(fract(ry / 10 + 0.5) - 0.5) * 10;
  const minG = max(1.0 - sstep(0.22, 0.62, dMinX), 1.0 - sstep(0.22, 0.62, dMinY));

  // Keep background grid delicate (RGB shift well inside quiet negative space!) while crisp to the eye
  const mixAmt = maj * 0.21 * focus + minG * 0.075 * focus;
  return [
    K0[0] + (K2[0] - K0[0]) * mixAmt,
    K0[1] + (K2[1] - K0[1]) * mixAmt,
    K0[2] + (K2[2] - K0[2]) * mixAmt,
  ];
}

// Full Cyanotype CAD Surface & Cut-Plane Shader
function shadeSurfacePrint(
  rx: number, ry: number,
  id: number, cut: number,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
  glowVal: number,
  plasmaBoost: number,
): C3 {
  let col: C3 = evalBlueprintPaper(rx, ry);

  if (id !== ID_VOID) {
    const r = len2(x, z);
    const dpl = max(sdPlasma(r, y), 0);

    if (id === ID_PLASMA) {
      // Confined tokamak plasma torus with concentric magnetic flux contour rings on cut plane!
      const coreT = cl01(1.0 - dpl * 16.0);
      const fluxRing = cut ? 0.5 + 0.5 * sin(tokamakDMetric(r, y) * 145.0) : 0.0;
      const whiteCore = cl01(coreT * 0.72 + (cut ? 0.28 + fluxRing * 0.22 : 0.14) + plasmaBoost * 0.12);
      col = mixC3(CY, PA, whiteCore);
    } else if (cut) {
      // ---- SECTION CUT PLANES: AUTHENTIC ANSI/ISO 45-DEGREE ARCHITECTURAL MATERIAL HATCHING ----
      const uCut = cut === 1 ? z : x;
      if (id === ID_EARTH) {
        const strat = earthStratumAt(uCut, y);
        // Distinct geological fill tones across the 3 soil/rock strata
        col = strat === 0 ? mixC3(K0, K1, 0.72) : strat === 1 ? mixC3(K0, K1, 0.88) : mixC3(K0, K1, 0.62);

        if (strat === 0) {
          // Stratum 1: Topsoil loam = fine horizontal sedimentary bedding bands + soft organic loam stipple
          const bedY = abs(fract(ry / 5.2 + 0.5) - 0.5) * 5.2;
          const bedMask = hash2(floor(rx / 12), floor(ry / 5.2), 31) > 0.35 ? 1 : 0;
          if (bedMask && bedY < 0.95) {
            col = mixC3(col, K2, (1.0 - bedY / 0.95) * 0.52);
          }
          const hCellX = floor(rx / 4.2);
          const hCellY = floor(ry / 4.2);
          if (hash2(hCellX, hCellY, 17) > 0.78) {
            const cx = (hCellX + 0.5) * 4.2;
            const cy = (hCellY + 0.5) * 4.2;
            const dotCov = 1.0 - sstep(0.55, 1.35, len2(rx - cx, ry - cy));
            col = mixC3(col, K2, dotCov * 0.50);
          }
        } else if (strat === 1) {
          // Stratum 2: Alluvial gravel till = open 45-deg alluvial hatch + crisp rounded cobble outlines
          const hAlluv = aaHatch(rx, ry, 8.0, 1, 0.85);
          col = mixC3(col, K2, hAlluv * 0.54);
          for (let ci = 0; ci < COBBLES.length; ci++) {
            const cb = COBBLES[ci];
            const du = (uCut - cb.u) / cb.aspect;
            const dy = y - cb.y;
            const dist = len2(du, dy);
            if (dist < cb.r + 0.012) {
              if (dist < cb.r - 0.004) {
                col = mixC3(col, K1, 0.48);
              }
              const rim = 1.0 - sstep(0.003, 0.012, abs(dist - cb.r));
              col = mixC3(col, mixC3(K2, CY, 0.28), rim * 0.72);
            }
          }
        } else {
          // Stratum 3: Fractured basalt bedrock = authentic paired 45-deg rock cross-hatching
          const hRockA = aaPairedHatch(rx, ry, 11.0, 2.8, 1, 0.82);
          const hRockB = aaHatch(rx, ry, 11.0, -1, 0.76);
          col = mixC3(col, K2, max(hRockA * 0.68, hRockB * 0.48));
        }

        // Crisp geological stratum bedding-plane boundary lines
        const b1 = EARTH1 + 0.034 * sin(uCut * 7.8 + 0.9) + 0.014 * cos(uCut * 15.2);
        const b2 = EARTH2 + 0.052 * sin(uCut * 5.2 + 2.1) + 0.018 * cos(uCut * 11.4 + 0.4);
        const bedLine = max(1.0 - sstep(0.006, 0.018, abs(y - b1)), 1.0 - sstep(0.006, 0.018, abs(y - b2)));
        col = mixC3(col, mixC3(K2, CY, 0.55), bedLine * 0.85);
      } else if (id === ID_LINER || id === ID_RAFT) {
        // Reinforced Concrete (RC): ANSI/ISO paired 45-deg concrete hatch (crisp, non-noisy)
        col = mixC3(K1, K2, 0.46);
        const hConc = aaPairedHatch(rx, ry, 9.6, 2.8, 1, 1.05);
        col = mixC3(col, mixC3(K2, CY, 0.42), hConc * 0.72);
      } else if (id === ID_COIL) {
        // Superconducting TF/PF Coils & Solenoid: crisp 45-deg cross-hatch (copper/magnet wire)
        col = mixC3(K1, K2, 0.78);
        const hA = aaHatch(rx, ry, 5.8, 1, 1.02);
        const hB = aaHatch(rx, ry, 5.8, -1, 1.02);
        col = mixC3(col, mixC3(CY, PA, 0.20), max(hA, hB) * 0.58);
      } else if (id === ID_VESSEL) {
        // Double-Walled Alloy Vacuum Vessel: paired 45-deg alloy cross-section hatch
        col = mixC3(K1, K2, 0.72);
        const hV = aaPairedHatch(rx, ry, 7.2, 2.4, -1, 1.02);
        col = mixC3(col, mixC3(CY, PA, 0.24), hV * 0.64);
      } else {
        // Structural Steel (shaft, dome shell/ribs, rotors, ramp, ducts): alternating +/-45 deg per ISO 128!
        col = mixC3(K1, K2, 0.70);
        const dir: 1 | -1 = (id === ID_ROTOR || id === ID_RAMP || id === ID_DOME || id === ID_DUCT) ? -1 : 1;
        const sp = id === ID_SHAFT || id === ID_DOME_RIB ? 6.0 : 6.6;
        const hSteel = aaHatch(rx, ry, sp, dir, 1.04);
        col = mixC3(col, mixC3(CY, PA, 0.28), hSteel * 0.64);
      }

      // Soft cyan plasma bounce wash on cut faces near the tokamak chamber
      const cutWash = clampPlasmaWash(dpl, plasmaBoost);
      col = mixC3(col, CY, cutWash * 0.34);
    } else {
      // ---- UNCUT 3D SCULPTED ARCHITECTURAL SURFACES ----
      const ao = calcAO(x, y, z, nx, ny, nz);
      const ndl = max(0, nx * LIGHT_KEY[0] + ny * LIGHT_KEY[1] + nz * LIGHT_KEY[2]);
      const sh = ndl > 0.02 ? calcSoftShadow(x, y, z, nx, ny, nz) : 0.25;
      // Subtle cyanotype specular rim on metallic assemblies (dome, telescope, shaft, rotors, coils)
      const isMetal = id === ID_DOME || id === ID_DOME_RIB || id === ID_TELESCOPE || id === ID_SHAFT || id === ID_ROTOR || id === ID_COIL;
      const hx = LIGHT_KEY[0] + CV[0];
      const hy = LIGHT_KEY[1] + CV[1];
      const hz = LIGHT_KEY[2] + CV[2];
      const hl = len3(hx, hy, hz) || 1;
      const spec = isMetal ? powPos(max(0, (nx * hx + ny * hy + nz * hz) / hl), 22) * 0.34 * sh : 0;

      // Clean architectural studio tone (0..1) preserving crisp isometric plane separation
      const matLift = id === ID_TELESCOPE ? 0.18 : id === ID_ROTOR || id === ID_SHAFT ? 0.12 : id === ID_DOME_RIB ? 0.10 : id === ID_EARTH ? -0.08 : 0.0;
      const rawTone = cl01((0.16 + 0.76 * ndl * (0.35 + 0.65 * sh)) * (0.28 + 0.72 * ao) + spec + matLift);

      // Smooth cyanotype tone ramp (K0 -> K1 -> K2 -> C_STEEL_HI) with delicate blueprint micro-stipple in mid-shadow
      if (rawTone < 0.34) {
        col = mixC3(K0, K1, rawTone / 0.34);
      } else if (rawTone < 0.74) {
        col = mixC3(K1, K2, (rawTone - 0.34) / 0.40);
      } else {
        col = mixC3(K2, C_STEEL_HI, (rawTone - 0.74) / 0.26);
      }

      // Subtle architectural blueprint drafting grain on shaded planes (velvety, zero salt-pepper bleed!)
      if (id === ID_EARTH && ny < 0.5) {
        // Subtle geological elevation lines + calm cyanotype drafting tone on outer earth cube faces
        const b1 = EARTH1 + 0.025 * sin((x + z) * 5.2);
        const b2 = EARTH2 + 0.036 * sin((x - z) * 4.1 + 1.2);
        const sideBand = max(1.0 - sstep(0.008, 0.024, abs(y - b1)), 1.0 - sstep(0.008, 0.024, abs(y - b2)));
        col = mixC3(col, K2, sideBand * 0.26);
        // Very gentle blueprint diagonal hatch tone on the exterior earth faces
        const hExt = aaHatch(rx, ry, 7.2, nx < 0 ? 1 : -1, 0.72);
        col = mixC3(col, K1, hExt * 0.22);
      } else if (rawTone > 0.14 && rawTone < 0.66 && id !== ID_TELESCOPE) {
        const hu = (rx + ry) * 0.16;
        const hv = (rx - ry) * 0.16;
        const dotD = len2(fract(hu) - 0.5, fract(hv) - 0.5);
        const dotRad = 0.22 * (1.0 - (rawTone - 0.14) / 0.52);
        const dotCov = 1.0 - sstep(dotRad - 0.10, dotRad + 0.10, dotD);
        col = mixC3(col, K0, dotCov * 0.14);
      }

      // Precision architectural surface panelling & technical seam lines (anti-aliased, zero sparkle!)
      let seam = 0;
      const a = atan2(z, x);
      if (id === ID_EARTH && ny > 0.88) {
        // Ground-level concrete plaza paving grid around the dome plinth
        const gx = abs(fract(x / 0.31 + 0.5) - 0.5) * 0.31;
        const gz = abs(fract(z / 0.31 + 0.5) - 0.5) * 0.31;
        seam = max(1.0 - sstep(0.005, 0.015, gx), 1.0 - sstep(0.005, 0.015, gz)) * 0.44;
      } else if (id === ID_LINER && abs(ny) < 0.5) {
        // Precast concrete caisson horizontal tubbing rings & vertical segment joints
        const hJoint = abs(fract((y - YB) / 0.28 + 0.5) - 0.5) * 0.28;
        const vJoint = abs(fract(a / (TAU / 24) + 0.5) - 0.5) * (TAU / 24) * r;
        seam = max(1.0 - sstep(0.004, 0.014, hJoint), 1.0 - sstep(0.004, 0.013, vJoint)) * 0.36;
      } else if (id === ID_DOME) {
        // Subtle cladding plate lap joints between structural dome ribs
        const el = atan2(y - YT, r);
        const pJoint = abs(fract(el / (PI / 14) + 0.5) - 0.5) * (PI / 14) * R_DOME;
        seam = (1.0 - sstep(0.004, 0.012, pJoint)) * 0.32;
      } else if (id === ID_RAMP && ny > 0.72) {
        // Radial anti-slip steel tread ribs on the helical walkway deck
        const tJoint = abs(fract(a / (TAU / 54) + 0.5) - 0.5) * (TAU / 54) * r;
        seam = (1.0 - sstep(0.004, 0.011, tJoint)) * 0.26;
      } else if (id === ID_VESSEL) {
        // Tokamak interior first-wall tile panel seams
        const tileA = abs(fract(a / (TAU / 24) + 0.5) - 0.5) * (TAU / 24) * r;
        seam = (1.0 - sstep(0.004, 0.011, tileA)) * 0.38;
      }
      if (seam > 0.01) {
        col = mixC3(col, mixC3(K2, CY, 0.55), seam);
      }

      // Electric-cyan reactor fill light radiating from the nearest point on the plasma torus ring!
      const rxP = (RT * x) / (r || 1);
      const rzP = (RT * z) / (r || 1);
      const lx = rxP - x;
      const ly = YC - y;
      const lz = rzP - z;
      const ld = len3(lx, ly, lz) || 1;
      const reactorDot = max(0, (nx * lx + ny * ly + nz * lz) / ld);
      const reactorAtten = exp(-ld * 2.35) * (0.95 + 0.25 * plasmaBoost);
      col = mixC3(col, CY, cl01(reactorDot * reactorAtten * 0.88));
    }
  }

  // Soft volumetric plasma halo inside the open cutaway cavity
  const gNorm = cl01(glowVal * (1.42 + 0.36 * plasmaBoost));
  if (gNorm > 0.003) {
    col = mixC3(col, CY, gNorm * 0.78);
    if (gNorm > 0.72) {
      col = mixC3(col, PA, cl01((gNorm - 0.72) * 1.9));
    }
  }

  return col;
}

function clampPlasmaWash(dpl: number, plasmaBoost: number): number {
  return cl01(exp(-dpl * 6.4) * (1.0 + 0.28 * plasmaBoost));
}

// ============================================================================
// 6. CRISP SCALED 5x7 ARCHITECTURAL DRAFTING TYPEFACE (WITH Ø DIAMETER GLYPH!)
// ============================================================================
const FONT_5X7: Readonly<Record<string, readonly number[]>> = {
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  '3': [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '@': [0x01, 0x0e, 0x13, 0x15, 0x19, 0x0e, 0x10], // True slashed engineering diameter symbol Ø
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
};

// ============================================================================
// 7. GLASS-BOX 4-STAGE PASS PEEL RENDERER (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view: ShowcaseView = showcaseView(W, H, opts, REF_W, REF_H);
  const scx = opts.hud !== false ? SCX_HUD : SCX_CLEAN;
  const N = W * H;
  const out = new Uint8Array(N * 4);
  const hit = makeRayHit();
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  const gId = isGeom ? new Uint8Array(N) : null;
  const gCut = isGeom ? new Uint8Array(N) : null;
  const gDep = isGeom ? new Float32Array(N) : null;
  const gClay = isGeom ? new Float32Array(N) : null;
  const gNx = isGeom ? new Float32Array(N) : null;
  const gNy = isGeom ? new Float32Array(N) : null;
  const gNz = isGeom ? new Float32Array(N) : null;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const k = py * W + px;
      const o4 = k * 4;
      traceMode(rx, ry, 0, scx, hit);

      if (!hit.hit) {
        if (isBase || isNorm) {
          out[o4] = 7;
          out[o4 + 1] = 12;
          out[o4 + 2] = 24;
          out[o4 + 3] = 255;
        } else {
          gId![k] = 0;
          gCut![k] = 0;
          gDep![k] = 99;
          gClay![k] = 0.04;
          gNx![k] = 0;
          gNy![k] = 0;
          gNz![k] = 1;
        }
        continue;
      }

      if (isBase) {
        let c = BASE_TONE_COL[hit.id] ?? K2;
        if (hit.id === ID_EARTH && hit.cut) {
          const uCut = hit.cut === 1 ? hit.z : hit.x;
          const st = earthStratumAt(uCut, hit.y);
          c = st === 0 ? [0.14, 0.23, 0.38] : st === 1 ? [0.11, 0.19, 0.33] : [0.08, 0.14, 0.25];
        } else if (hit.cut && hit.id !== ID_PLASMA) {
          c = mixC3(c, PA, 0.16);
        }
        out[o4] = cl(Math.round(c[0] * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(c[1] * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(c[2] * 255), 0, 255);
        out[o4 + 3] = 255;
      } else if (isNorm) {
        // Camera-space normals modulated by SDF AO + soft directional shadow
        const csx = hit.nx * RV[0] + hit.ny * RV[1] + hit.nz * RV[2];
        const csy = hit.nx * UV[0] + hit.ny * UV[1] + hit.nz * UV[2];
        const csz = hit.nx * CV[0] + hit.ny * CV[1] + hit.nz * CV[2];
        const ao = calcAO(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz);
        const sh = calcSoftShadow(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz);
        const mod = (0.58 + 0.42 * ao) * (0.72 + 0.28 * sh);
        out[o4] = cl(Math.round(((csx * 0.5 + 0.5) * 235 + 20) * mod), 0, 255);
        out[o4 + 1] = cl(Math.round(((csy * 0.5 + 0.5) * 235 + 20) * mod), 0, 255);
        out[o4 + 2] = cl(Math.round(((csz * 0.5 + 0.5) * 255) * mod), 0, 255);
        out[o4 + 3] = 255;
      } else {
        const ao = calcAO(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz);
        const ndl = max(0, hit.nx * LIGHT_KEY[0] + hit.ny * LIGHT_KEY[1] + hit.nz * LIGHT_KEY[2]);
        gId![k] = hit.id;
        gCut![k] = hit.cut;
        gDep![k] = hit.t;
        gClay![k] = cl01((0.20 + 0.72 * ndl) * (0.35 + 0.65 * ao));
        gNx![k] = hit.nx;
        gNy![k] = hit.ny;
        gNz![k] = hit.nz;
      }
    }
  }

  if (isGeom) {
    // Architectural CAD clay + shaded-wireframe technical edge extraction pass
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const k = y * W + x;
        const id = gId![k];
        const o4 = k * 4;
        let edge = 0;
        let isCutEdge = false;
        if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
          for (const q of [k + 1, k - 1, k + W, k - W]) {
            const idDiff = gId![q] !== id || gCut![q] !== gCut![k];
            const dJump = abs(gDep![q] - gDep![k]) > 0.085;
            if (idDiff || dJump) {
              if (gDep![k] <= gDep![q] + 0.01) {
                edge = max(edge, 1.0);
                if (gCut![k]) isCutEdge = true;
              }
            } else if (id !== 0) {
              const nd = gNx![k] * gNx![q] + gNy![k] * gNy![q] + gNz![k] * gNz![q];
              if (nd < 0.78) edge = max(edge, sstep(0.78, 0.35, nd) * 0.75);
            }
          }
        }
        const clay = gClay![k];
        let r = mix(10, 198, clay);
        let g = mix(18, 218, clay);
        let b = mix(34, 240, clay);
        if (id === ID_PLASMA) {
          r = CY[0] * 255;
          g = CY[1] * 255;
          b = CY[2] * 255;
        }
        if (edge > 0.01) {
          const ec = isCutEdge ? PA : CY;
          r = mix(r, ec[0] * 255, edge * 0.88);
          g = mix(g, ec[1] * 255, edge * 0.88);
          b = mix(b, ec[2] * 255, edge * 0.88);
        }
        out[o4] = cl(Math.round(r), 0, 255);
        out[o4 + 1] = cl(Math.round(g), 0, 255);
        out[o4 + 2] = cl(Math.round(b), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  return out;
}

// ============================================================================
// 8. FULL V14 ARCHITECTURAL CAD CUTAWAY PRINT RENDERER
// ============================================================================
function renderD20(W = REF_W, H = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const scx = showHud ? SCX_HUD : SCX_CLEAN;
  const projectRef = (x: number, y: number, z: number): [number, number] => projectRefAt(x, y, z, scx);
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const plasmaBoost = cl01(subBass * 0.55 + bodyEnergy * 0.45);

  const view: ShowcaseView = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1.0 / view.s;
  const N = W * H;

  // ---- PASS 1: THREE-MODE ARCHITECTURAL G-BUFFER RAYMARCH ----
  // Mode 0: Sectioned 3D assembly | Mode 1: Phantom uncut shell | Mode 2: Hidden subterranean ducts
  const mId = new Uint8Array(N);
  const mCut = new Uint8Array(N);
  const mDep = new Float32Array(N).fill(99);
  const mPos = new Float32Array(N * 3);
  const mNrm = new Float32Array(N * 3);
  const mGlow = new Float32Array(N);

  const gId = new Uint8Array(N);
  const gDep = new Float32Array(N).fill(99);
  const gNrm = new Float32Array(N * 3);

  const dId = new Uint8Array(N);
  const dDep = new Float32Array(N).fill(99);
  const dNrm = new Float32Array(N * 3);

  const hit = makeRayHit();
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const k = row + px;
      const o3 = k * 3;

      traceMode(rx, ry, 0, scx, hit);
      mGlow[k] = hit.glow;
      if (hit.hit) {
        mId[k] = hit.id;
        mCut[k] = hit.cut;
        mDep[k] = hit.t;
        mPos[o3] = hit.x;
        mPos[o3 + 1] = hit.y;
        mPos[o3 + 2] = hit.z;
        mNrm[o3] = hit.nx;
        mNrm[o3 + 1] = hit.ny;
        mNrm[o3 + 2] = hit.nz;
      }

      traceMode(rx, ry, 1, scx, hit);
      if (hit.hit) {
        gId[k] = hit.id;
        gDep[k] = hit.t;
        gNrm[o3] = hit.nx;
        gNrm[o3 + 1] = hit.ny;
        gNrm[o3 + 2] = hit.nz;
      }

      traceMode(rx, ry, 2, scx, hit);
      if (hit.hit) {
        dId[k] = hit.id;
        dDep[k] = hit.t;
        dNrm[o3] = hit.nx;
        dNrm[o3 + 1] = hit.ny;
        dNrm[o3 + 2] = hit.nz;
      }
    }
  }

  // ---- PASS 2: SURGICAL 3-TIER CAD LINE-WEIGHT EDGE EXTRACTION ----
  // Edge tiers in eMain:
  //   0 = none
  //   1 = fine internal crease / beveled seam (cyan-cream hairline)
  //   2 = medium-heavy visible silhouette / part boundary / depth jump (vellum cream)
  //   3 = heavy primary section cut-plane profile (bold vellum cream, ISO 128 cut line)
  const keyMain = new Int32Array(N);
  for (let k = 0; k < N; k++) {
    let strat = 0;
    if (mId[k] === ID_EARTH && mCut[k]) {
      const uCut = mCut[k] === 1 ? mPos[k * 3 + 2] : mPos[k * 3];
      strat = earthStratumAt(uCut, mPos[k * 3 + 1]);
    }
    keyMain[k] = mId[k] * 32 + mCut[k] * 8 + strat;
  }

  const eMain = new Uint8Array(N);
  const ePhantom = new Uint8Array(N);
  const eHidden = new Uint8Array(N);
  const aaFlags = new Uint8Array(N);

  for (let y = 0; y < H - 1; y++) {
    const row = y * W;
    for (let x = 0; x < W - 1; x++) {
      const k = row + x;
      const oK = k * 3;
      const idK = mId[k];

      // Main sectioned scene edges
      for (const q of [k + 1, k + W]) {
        const idQ = mId[q];
        const keyDiff = keyMain[k] !== keyMain[q];
        const dDiff = abs(mDep[k] - mDep[q]);
        const oQ = q * 3;
        const nDot =
          idK !== 0 && idQ !== 0
            ? mNrm[oK] * mNrm[oQ] + mNrm[oK + 1] * mNrm[oQ + 1] + mNrm[oK + 2] * mNrm[oQ + 2]
            : 1.0;

        if (!keyDiff && (idK === 0 || (dDiff < 0.095 && nDot > 0.72))) continue;
        const near = mDep[k] <= mDep[q] ? k : q;
        aaFlags[k] = 1;
        aaFlags[q] = 1;

        if (keyDiff || dDiff >= 0.095) {
          const cutSide = mCut[near] !== 0 && (mCut[k] !== mCut[q] || mId[k] !== mId[q]);
          eMain[near] = max(eMain[near], cutSide ? 3 : 2);
        } else {
          eMain[near] = max(eMain[near], 1);
        }
      }

      // Phantom uncut shell edges (mode 1)
      const gIdK = gId[k];
      for (const q of [k + 1, k + W]) {
        const gIdQ = gId[q];
        const oQ = q * 3;
        const nDot =
          gIdK !== 0 && gIdQ !== 0
            ? gNrm[oK] * gNrm[oQ] + gNrm[oK + 1] * gNrm[oQ + 1] + gNrm[oK + 2] * gNrm[oQ + 2]
            : 1.0;
        if (gIdK === gIdQ && (gIdK === 0 || (abs(gDep[k] - gDep[q]) < 0.10 && nDot > 0.74))) continue;
        const near = gDep[k] <= gDep[q] ? k : q;
        ePhantom[near] = max(ePhantom[near], gIdK !== gIdQ || abs(gDep[k] - gDep[q]) >= 0.10 ? 2 : 1);
      }

      // Hidden subterranean coolant duct edges (mode 2)
      const dIdK = dId[k];
      for (const q of [k + 1, k + W]) {
        const dIdQ = dId[q];
        const oQ = q * 3;
        const nDot =
          dIdK !== 0 && dIdQ !== 0
            ? dNrm[oK] * dNrm[oQ] + dNrm[oK + 1] * dNrm[oQ + 1] + dNrm[oK + 2] * dNrm[oQ + 2]
            : 1.0;
        if (dIdK === dIdQ && (dIdK === 0 || (abs(dDep[k] - dDep[q]) < 0.08 && nDot > 0.76))) continue;
        const near = dDep[k] <= dDep[q] ? k : q;
        eHidden[near] = max(eHidden[near], dIdK !== dIdQ || abs(dDep[k] - dDep[q]) >= 0.08 ? 2 : 1);
      }
    }
  }

  // Clean coherent CAD edge tiers + isolated-speckle guard (eliminates 1px chatter while preserving vector-crisp lines!)
  const eBold = new Uint8Array(N);
  const boldRad = invS > 1.35 ? 1 : 0;
  for (let y = 1; y < H - 1; y++) {
    const row = y * W;
    for (let x = 1; x < W - 1; x++) {
      const k = row + x;
      const t0 = eMain[k];
      if (t0 === 0) continue;
      // Count 8-connected edge neighbors to suppress stray 1-pixel isolated normal chatter
      let nbrs = 0;
      if (eMain[k - 1] > 0) nbrs++;
      if (eMain[k + 1] > 0) nbrs++;
      if (eMain[k - W] > 0) nbrs++;
      if (eMain[k + W] > 0) nbrs++;
      if (eMain[k - W - 1] > 0) nbrs++;
      if (eMain[k - W + 1] > 0) nbrs++;
      if (eMain[k + W - 1] > 0) nbrs++;
      if (eMain[k + W + 1] > 0) nbrs++;
      if (t0 < 3 && nbrs < 2) continue; // Keep only continuous strokes (>= 2 connected stroke peers)

      if (t0 === 3) {
        eBold[k] = 3;
        if (boldRad > 0) {
          for (const nb of [k - 1, k + 1, k - W, k + W]) {
            if (eBold[nb] < 3) eBold[nb] = max(eBold[nb], 2);
          }
        }
      } else {
        eBold[k] = max(eBold[k], t0);
      }
    }
  }

  // ---- PASS 3: BASE CYANOTYPE SHADING + SELECTIVE 2x2 EDGE SUPERSAMPLING ----
  const img = new Float32Array(N * 3);
  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const rx = view.ox + (x + 0.5) * view.s;
      const k = row + x;
      const o3 = k * 3;
      const c = shadeSurfacePrint(
        rx, ry,
        mId[k], mCut[k],
        mPos[o3], mPos[o3 + 1], mPos[o3 + 2],
        mNrm[o3], mNrm[o3 + 1], mNrm[o3 + 2],
        mGlow[k],
        plasmaBoost,
      );
      img[o3] = c[0];
      img[o3 + 1] = c[1];
      img[o3 + 2] = c[2];
    }
  }

  // Selective 2x2 supersampling on geometric silhouettes, turbine blades, dome ribs & cut seams
  // (eliminates isometric staircase aliasing on diagonals while keeping interior pixels razor-fast!)
  const SUB_OFF = [-0.25, 0.25] as const;
  const subHit = makeRayHit();
  for (let y = 1; y < H - 1; y++) {
    const row = y * W;
    for (let x = 1; x < W - 1; x++) {
      const k = row + x;
      if (!aaFlags[k]) continue;
      // Supersample smooth shaded interiors under edges; edge strokes themselves are composited cleanly below
      let rr = 0;
      let gg = 0;
      let bb = 0;
      for (let sy = 0; sy < 2; sy++) {
        const ryS = view.oy + (y + 0.5 + SUB_OFF[sy]) * view.s;
        for (let sx = 0; sx < 2; sx++) {
          const rxS = view.ox + (x + 0.5 + SUB_OFF[sx]) * view.s;
          traceMode(rxS, ryS, 0, scx, subHit);
          const sc = shadeSurfacePrint(
            rxS, ryS,
            subHit.hit ? subHit.id : ID_VOID,
            subHit.cut,
            subHit.x, subHit.y, subHit.z,
            subHit.nx, subHit.ny, subHit.nz,
            subHit.glow,
            plasmaBoost,
          );
          rr += sc[0];
          gg += sc[1];
          bb += sc[2];
        }
      }
      const o3 = k * 3;
      img[o3] = rr * 0.25;
      img[o3 + 1] = gg * 0.25;
      img[o3 + 2] = bb * 0.25;
    }
  }

  // ---- PASS 4: COMPOSITE HIDDEN DUCTS, PHANTOM SHELL & 3-TIER DRAFTING INK LINES ----
  // Consistent coherent ink swatches (prevent adjacent pixels on a single CAD line from jittering in luma!)
  const INK_CUT: C3 = PA;
  const INK_SIL_HI: C3 = mixC3(PA, CY, 0.12);
  const INK_SIL_MID: C3 = mixC3(K2, PA, 0.56);
  const INK_CREASE: C3 = mixC3(K2, CY, 0.44);
  const INK_HIDDEN: C3 = mixC3(K2, CY, 0.80);
  const INK_PHANTOM: C3 = mixC3(K1, PA, 0.56);

  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const rx = view.ox + (x + 0.5) * view.s;
      const k = row + x;
      const o3 = k * 3;
      let rC = img[o3];
      let gC = img[o3 + 1];
      let bC = img[o3 + 2];

      // Resolution-independent dash coordinates in reference space
      const dashCoord = (rx + ry) * 0.70710678;

      // 1. Hidden subterranean coolant ducts (ISO medium dashed cyan line behind earth/liner)
      if (eHidden[k] === 2 && mId[k] !== ID_VOID && dDep[k] > mDep[k] + 0.035) {
        const hiddenDash = fract(dashCoord / 8.5) < 0.62;
        if (hiddenDash) {
          rC = INK_HIDDEN[0];
          gC = INK_HIDDEN[1];
          bC = INK_HIDDEN[2];
        }
      }

      // 2. Phantom uncut shell of removed front quarter (ISO long-short dash, only on clean outer shell silhouettes!)
      // Includes the vertical front-corner prism crease inside the removed bottom wedge (mId===ID_VOID) so the isometric cube reads completely!
      const showPhantomEdge =
        gDep[k] < mDep[k] - 0.04 &&
        ((mId[k] === ID_VOID && ePhantom[k] >= 1) || (ePhantom[k] === 2 && gId[k] === ID_EARTH));
      if (showPhantomEdge) {
        const phMod = fract(dashCoord / 21.0);
        const phantomOn = phMod < 0.54 || (phMod > 0.66 && phMod < 0.84);
        if (phantomOn) {
          rC = INK_PHANTOM[0];
          gC = INK_PHANTOM[1];
          bC = INK_PHANTOM[2];
        }
      }

      // 3. Surgical 3-tier visible CAD drafting line-weight hierarchy with coherent per-assembly tone!
      const tier = eBold[k];
      const idHere = mId[k];
      const isSecondaryCavity =
        mCut[k] === 0 && (idHere === ID_RAMP || idHere === ID_STATOR);

      if (tier === 3) {
        // Tier 3: Bold primary section cut-plane profile (solid coherent archival vellum cream)
        rC = INK_CUT[0];
        gC = INK_CUT[1];
        bC = INK_CUT[2];
      } else if (tier === 2) {
        // Tier 2: Crisp visible silhouette / part boundary (uniform coherent ink per assembly class)
        const sil = idHere === ID_PLASMA ? INK_CUT : isSecondaryCavity ? INK_SIL_MID : INK_SIL_HI;
        rC = sil[0];
        gC = sil[1];
        bC = sil[2];
      } else if (tier === 1) {
        // Tier 1: Fine internal architectural crease / bevel / rib hairline
        rC = mix(rC, INK_CREASE[0], 0.36);
        gC = mix(gC, INK_CREASE[1], 0.36);
        bC = mix(bC, INK_CREASE[2], 0.36);
      }

      img[o3] = rC;
      img[o3 + 1] = gC;
      img[o3 + 2] = bC;
    }
  }

  // ---- PASS 5: ZERO-COLLISION ARCHITECTURAL DRAFTING CHROME (`hud !== false`) ----
  if (showHud) {
    const refToPxX = (rx: number): number => (rx - view.ox) * invS - 0.5;
    const refToPxY = (ry: number): number => (ry - view.oy) * invS - 0.5;

    const blendPx = (px: number, py: number, col: C3, a: number): void => {
      if (px < 0 || py < 0 || px >= W || py >= H || a <= 0.002) return;
      const al = cl01(a);
      const o = (py * W + px) * 3;
      img[o] = mix(img[o], col[0], al);
      img[o + 1] = mix(img[o + 1], col[1], al);
      img[o + 2] = mix(img[o + 2], col[2], al);
    };

    const fillRefRect = (rx0: number, ry0: number, rw: number, rh: number, col: C3, a = 1.0): void => {
      const x0 = max(0, floor(refToPxX(rx0)));
      const x1 = min(W - 1, ceil(refToPxX(rx0 + rw)));
      const y0 = max(0, floor(refToPxY(ry0)));
      const y1 = min(H - 1, ceil(refToPxY(ry0 + rh)));
      const invS2 = 1.0 / (view.s * view.s);
      for (let y = y0; y <= y1; y++) {
        const py0 = view.oy + y * view.s;
        const py1 = py0 + view.s;
        const oy = min(ry0 + rh, py1) - max(ry0, py0);
        if (oy <= 0) continue;
        for (let x = x0; x <= x1; x++) {
          const px0 = view.ox + x * view.s;
          const px1 = px0 + view.s;
          const ox = min(rx0 + rw, px1) - max(rx0, px0);
          if (ox <= 0) continue;
          const cov = cl01(ox * oy * invS2);
          if (cov > 0.01) blendPx(x, y, col, a * cov);
        }
      }
    };

    const drawRefLine = (
      ax: number, ay: number, bx: number, by: number,
      col: C3, alpha = 1.0, widthRef = 0.85, dashRef = 0,
    ): void => {
      const pad = widthRef + 2.0 * view.s;
      const x0 = max(0, floor(refToPxX(min(ax, bx) - pad)));
      const x1 = min(W - 1, ceil(refToPxX(max(ax, bx) + pad)));
      const y0 = max(0, floor(refToPxY(min(ay, by) - pad)));
      const y1 = min(H - 1, ceil(refToPxY(max(ay, by) + pad)));
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const segLen = sqrt(lenSq) || 1;
      const halfW = max(widthRef * 0.5, view.s * 0.44);
      const aa = max(0.42, view.s * 0.82);

      for (let y = y0; y <= y1; y++) {
        const ry = view.oy + (y + 0.5) * view.s;
        for (let x = x0; x <= x1; x++) {
          const rx = view.ox + (x + 0.5) * view.s;
          const t = lenSq > 1e-6 ? cl01(((rx - ax) * dx + (ry - ay) * dy) / lenSq) : 0;
          if (dashRef > 0 && fract((t * segLen) / dashRef) > 0.56) continue;
          const cx = ax + dx * t;
          const cy = ay + dy * t;
          const d = len2(rx - cx, ry - cy);
          const cov = 1.0 - sstep(halfW - aa * 0.5, halfW + aa * 0.5, d);
          if (cov > 0.002) blendPx(x, y, col, alpha * cov);
        }
      }
    };

    const drawRefRing = (cx: number, cy: number, rad: number, col: C3, alpha = 1.0, thickRef = 0.95): void => {
      const pad = rad + thickRef + 2.0 * view.s;
      const x0 = max(0, floor(refToPxX(cx - pad)));
      const x1 = min(W - 1, ceil(refToPxX(cx + pad)));
      const y0 = max(0, floor(refToPxY(cy - pad)));
      const y1 = min(H - 1, ceil(refToPxY(cy + pad)));
      const halfT = max(thickRef * 0.5, view.s * 0.42);
      const aa = max(0.42, view.s * 0.82);
      for (let y = y0; y <= y1; y++) {
        const ry = view.oy + (y + 0.5) * view.s;
        for (let x = x0; x <= x1; x++) {
          const rx = view.ox + (x + 0.5) * view.s;
          const d = abs(len2(rx - cx, ry - cy) - rad);
          const cov = 1.0 - sstep(halfT - aa * 0.5, halfT + aa * 0.5, d);
          if (cov > 0.002) blendPx(x, y, col, alpha * cov);
        }
      }
    };

    const drawRefDisk = (cx: number, cy: number, rad: number, col: C3, alpha = 1.0): void => {
      const pad = rad + 2.0 * view.s;
      const x0 = max(0, floor(refToPxX(cx - pad)));
      const x1 = min(W - 1, ceil(refToPxX(cx + pad)));
      const y0 = max(0, floor(refToPxY(cy - pad)));
      const y1 = min(H - 1, ceil(refToPxY(cy + pad)));
      const aa = max(0.40, view.s * 0.78);
      for (let y = y0; y <= y1; y++) {
        const ry = view.oy + (y + 0.5) * view.s;
        for (let x = x0; x <= x1; x++) {
          const rx = view.ox + (x + 0.5) * view.s;
          const d = len2(rx - cx, ry - cy);
          const cov = 1.0 - sstep(rad - aa * 0.5, rad + aa * 0.5, d);
          if (cov > 0.002) blendPx(x, y, col, alpha * cov);
        }
      }
    };

    // Filled closed architectural arrowhead pointing in unit direction (dx, dy)
    const drawRefArrow = (tipX: number, tipY: number, dx: number, dy: number, col: C3, lenRef = 5.4, halfW = 1.85): void => {
      const px = -dy;
      const py = dx;
      const bx = tipX - dx * lenRef;
      const by = tipY - dy * lenRef;
      const p1x = bx + px * halfW;
      const p1y = by + py * halfW;
      const p2x = bx - px * halfW;
      const p2y = by - py * halfW;
      const minX = min(tipX, p1x, p2x) - 1.5;
      const maxX = max(tipX, p1x, p2x) + 1.5;
      const minY = min(tipY, p1y, p2y) - 1.5;
      const maxY = max(tipY, p1y, p2y) + 1.5;
      const x0 = max(0, floor(refToPxX(minX)));
      const x1 = min(W - 1, ceil(refToPxX(maxX)));
      const y0 = max(0, floor(refToPxY(minY)));
      const y1 = min(H - 1, ceil(refToPxY(maxY)));
      for (let y = y0; y <= y1; y++) {
        const ry = view.oy + (y + 0.5) * view.s;
        for (let x = x0; x <= x1; x++) {
          const rx = view.ox + (x + 0.5) * view.s;
          const along = (tipX - rx) * dx + (tipY - ry) * dy;
          if (along < -0.5 || along > lenRef + 0.5) continue;
          const perp = abs((rx - tipX) * px + (ry - tipY) * py);
          const lim = (cl01(along / lenRef)) * halfW;
          const cov = (1.0 - sstep(lim - 0.35, lim + 0.45, perp)) * sstep(-0.35, 0.35, along) * (1.0 - sstep(lenRef - 0.35, lenRef + 0.35, along));
          if (cov > 0.01) blendPx(x, y, col, cov);
        }
      }
    };

    const textWidthRef = (s: string, scaleRef = 0.92): number => max(0, s.length * 6 - 1) * scaleRef;

    const drawRefText = (s: string, rx0: number, ry0: number, col: C3, scaleRef = 0.92, alpha = 1.0): void => {
      let cx = rx0;
      const cell = scaleRef;
      const stroke = max(cell, 0.92);
      for (let idx = 0; idx < s.length; idx++) {
        const ch = s[idx].toUpperCase();
        const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
        for (let r = 0; r < 7; r++) {
          const bits = glyph[r];
          if (!bits) continue;
          for (let b = 0; b < 5; b++) {
            if ((bits >> (4 - b)) & 1) {
              fillRefRect(cx + b * cell, ry0 + r * cell, stroke, stroke, col, alpha);
            }
          }
        }
        cx += 6 * cell;
      }
    };

    // Rotated 90-deg CCW vertical drafting text (reading bottom-up along vertical dimension chains)
    const drawRefTextVert = (s: string, cx: number, cyCenter: number, col: C3, scaleRef = 0.86, alpha = 1.0): void => {
      const totalH = textWidthRef(s, scaleRef);
      const cell = scaleRef;
      const stroke = max(cell, 0.88);
      const yBottom = cyCenter + totalH * 0.5;
      const xLeft = cx - 3.5 * cell;
      for (let idx = 0; idx < s.length; idx++) {
        const ch = s[idx].toUpperCase();
        const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
        const yChar = yBottom - idx * 6 * cell;
        for (let r = 0; r < 7; r++) {
          const bits = glyph[r];
          if (!bits) continue;
          for (let b = 0; b < 5; b++) {
            if ((bits >> (4 - b)) & 1) {
              fillRefRect(xLeft + r * cell, yChar - (b + 1) * cell, stroke, stroke, col, alpha);
            }
          }
        }
      }
    };

    // ---- 5A. ARCHITECTURAL SHEET FRAME & ALPHANUMERIC ZONE TICKS ----
    const fx0 = 8.0, fy0 = 8.0, fx1 = REF_W - 8.0, fy1 = REF_H - 8.0;
    const ox0 = 3.0, oy0 = 3.0, ox1 = REF_W - 3.0, oy1 = REF_H - 3.0;
    // Outer trim rule (cobalt) & inner sheet border (crisp archival vellum)
    drawRefLine(ox0, oy0, ox1, oy0, K2, 0.72, 0.75);
    drawRefLine(ox0, oy1, ox1, oy1, K2, 0.72, 0.75);
    drawRefLine(ox0, oy0, ox0, oy1, K2, 0.72, 0.75);
    drawRefLine(ox1, oy0, ox1, oy1, K2, 0.72, 0.75);

    drawRefLine(fx0, fy0, fx1, fy0, PA, 0.76, 0.95);
    drawRefLine(fx0, fy1, fx1, fy1, PA, 0.76, 0.95);
    drawRefLine(fx0, fy0, fx0, fy1, PA, 0.76, 0.95);
    drawRefLine(fx1, fy0, fx1, fy1, PA, 0.76, 0.95);

    // Zone ticks around perimeter (6 horizontal columns x 4 vertical rows)
    for (let z = 1; z < 6; z++) {
      const zx = fx0 + ((fx1 - fx0) * z) / 6;
      drawRefLine(zx, oy0, zx, fy0, K2, 0.85, 0.75);
      drawRefLine(zx, fy1, zx, oy1, K2, 0.85, 0.75);
    }
    for (let z = 1; z < 4; z++) {
      const zy = fy0 + ((fy1 - fy0) * z) / 4;
      drawRefLine(ox0, zy, fx0, zy, K2, 0.85, 0.75);
      drawRefLine(fx1, zy, ox1, zy, K2, 0.85, 0.75);
    }

    // Subtle top-left plate identifier stamp (cleanly inside upper-left breathing space)
    drawRefText('D20 // CAD-BLUEPRINT', 16, 15, C_DIM, 0.88, 0.90);

    // ---- 5B. ARCHITECTURAL DIMENSION CHAINS (LEFT ELEVATIONS & TOP DOME DIAMETER) ----
    const pGroundL = projectRef(-B, 0, B);
    const pCoreL = projectRef(-B, YC, B);
    const pRaftL = projectRef(-B, YB, B);

    const drawVertDim = (dimX: number, y0: number, y1: number, extStartX: number, txt: string): void => {
      // Extension lines with crisp architectural gap from subject edge
      drawRefLine(extStartX - 3.5, y0, dimX - 3.5, y0, C_DIM, 0.72, 0.72);
      drawRefLine(extStartX - 3.5, y1, dimX - 3.5, y1, C_DIM, 0.72, 0.72);
      // Dimension line + arrowheads
      drawRefLine(dimX, y0, dimX, y1, C_DIM, 0.92, 0.82);
      drawRefArrow(dimX, y0, 0, -1, C_DIM, 5.2, 1.75);
      drawRefArrow(dimX, y1, 0, 1, C_DIM, 5.2, 1.75);
      // Clean dark-backed text gap at vertical midpoint
      const midY = (y0 + y1) * 0.5;
      const th = textWidthRef(txt, 0.86) + 5.5;
      fillRefRect(dimX - 4.8, midY - th * 0.5, 9.6, th, K0, 0.95);
      drawRefTextVert(txt, dimX, midY, PA, 0.86, 0.96);
    };

    drawVertDim(pGroundL[0] - 16, pGroundL[1], pCoreL[1], pGroundL[0], '16800');
    drawVertDim(pGroundL[0] - 32, pGroundL[1], pRaftL[1], pGroundL[0], '23000');

    // Top Observatory Dome Diameter Dimension (Ø9000)
    const dLeft = projectRef(-R_DOME * 0.7071, YT, R_DOME * 0.7071);
    const dRight = projectRef(R_DOME * 0.7071, YT, -R_DOME * 0.7071);
    const dApex = projectRef(0, YT + R_DOME + 0.06, 0);
    const dimTopY = max(28, dApex[1] - 18);
    drawRefLine(dLeft[0], dLeft[1] - 5, dLeft[0], dimTopY - 3.5, C_DIM, 0.74, 0.72);
    drawRefLine(dRight[0], dRight[1] - 5, dRight[0], dimTopY - 3.5, C_DIM, 0.74, 0.72);
    drawRefLine(dLeft[0], dimTopY, dRight[0], dimTopY, C_DIM, 0.92, 0.82);
    drawRefArrow(dLeft[0], dimTopY, -1, 0, C_DIM, 5.2, 1.75);
    drawRefArrow(dRight[0], dimTopY, 1, 0, C_DIM, 5.2, 1.75);
    const diaTxt = '@9000';
    const diaW = textWidthRef(diaTxt, 0.92);
    const diaMidX = (dLeft[0] + dRight[0]) * 0.5;
    fillRefRect(diaMidX - diaW * 0.5 - 3.5, dimTopY - 4.5, diaW + 7.0, 9.0, K0, 0.96);
    drawRefText(diaTxt, diaMidX - diaW * 0.5, dimTopY - 3.2, PA, 0.92, 0.98);

    // Ground Elevation Datum Marker (EL +0.00) cleanly positioned right of ground corner
    const pGroundR = projectRef(B, 0, -B);
    const datX0 = pGroundR[0] + 4;
    const datY = pGroundR[1];
    drawRefLine(datX0, datY, datX0 + 38, datY, C_DIM, 0.90, 0.82);
    // Inverted filled architectural elevation triangle sitting on datum line
    drawRefArrow(datX0 + 12, datY, 0, 1, C_DIM, 5.5, 4.0);
    fillRefRect(datX0 + 3, datY + 2.5, 43, 9.5, K0, 0.90);
    drawRefText('EL+0.00', datX0 + 5, datY + 4.0, PA, 0.88, 0.96);

    // ---- 5C. SECTION CUTTING-PLANE MARKERS (A-A) ----
    const secLeft = projectRef(0, 0.04, B + 0.16);
    const secRight = projectRef(B + 0.16, 0.04, 0);
    const secAlpha = 0.92 + 0.08 * transient;
    for (const [sx, sy] of [secLeft, secRight]) {
      fillRefRect(sx - 6.0, sy - 6.0, 12.0, 12.0, K0, 0.94);
      drawRefLine(sx - 6.0, sy - 6.0, sx + 6.0, sy - 6.0, CY, secAlpha, 0.95);
      drawRefLine(sx - 6.0, sy + 6.0, sx + 6.0, sy + 6.0, CY, secAlpha, 0.95);
      drawRefLine(sx - 6.0, sy - 6.0, sx - 6.0, sy + 6.0, K2, 0.85, 0.72);
      drawRefLine(sx + 6.0, sy - 6.0, sx + 6.0, sy + 6.0, K2, 0.85, 0.72);
      drawRefText('A', sx - 2.2, sy - 3.2, CY, 0.92, secAlpha);
    }

    // ---- 5D. ZERO-COLLISION LEADER BALLOONS (1-6) WITH CRISP ELBOW LANDINGS ----
    interface BalloonSpec {
      readonly anchor: V3;
      readonly bx: number;
      readonly by: number;
      readonly shoulderDir: 1 | -1;
      readonly num: string;
    }

    // Monotonically ordered around left and right margins: ZERO crossing leaders, ZERO collisions with EL+0.00 or Parts List!
    const balloons: readonly BalloonSpec[] = [
      // Left column (top -> bottom)
      { anchor: [-0.36, YT + 0.76, 0.34], bx: 58, by: 46, shoulderDir: 1, num: '1' },    // Observatory Dome
      { anchor: [0.0, -0.18, 0.90], bx: 36, by: 94, shoulderDir: 1, num: '2' },          // RC Shaft Liner
      { anchor: [-1.06, YC, 0.0], bx: 36, by: 298, shoulderDir: 1, num: '6' },           // Coolant Duct
      // Right column (top -> bottom, strictly clear of EL+0.00 at ry~122 and Parts List at ry=198!)
      { anchor: [-0.18, -0.68, -0.74], bx: 416, by: 66, shoulderDir: -1, num: '3' },     // Helix Service Ramp
      { anchor: [0.40, ROTOR_YS[1], 0.0], bx: 416, by: 152, shoulderDir: -1, num: '4' }, // Rotor Stage x3
      { anchor: [RT + 0.16, YC, 0.0], bx: 416, by: 180, shoulderDir: -1, num: '5' },     // Tokamak Core
    ];

    const bRad = 7.6;
    for (const b of balloons) {
      const [tx, ty] = projectRef(b.anchor[0], b.anchor[1], b.anchor[2]);
      const sx = b.bx + b.shoulderDir * (bRad + 12.0);
      const sy = b.by;
      const startX = b.bx + b.shoulderDir * (bRad + 0.5);

      // Dark halo backing behind leader segments so lines stay razor-sharp across bright hatched zones
      drawRefLine(startX, sy, sx, sy, K0, 0.78, 2.2);
      drawRefLine(sx, sy, tx, ty, K0, 0.78, 2.2);
      drawRefLine(startX, sy, sx, sy, PA, 0.90, 0.85);
      drawRefLine(sx, sy, tx, ty, PA, 0.90, 0.85);

      // Precision target ring + dot on 3D anchor point
      drawRefDisk(tx, ty, 2.5, K0, 0.82);
      drawRefRing(tx, ty, 2.4, CY, 0.92, 0.75);
      drawRefDisk(tx, ty, 1.15, PA, 0.98);

      // Circular balloon badge
      drawRefDisk(b.bx, b.by, bRad, K0, 0.96);
      drawRefRing(b.bx, b.by, bRad, PA, 0.94, 0.95);
      drawRefText(b.num, b.bx - 2.3, b.by - 3.3, CY, 0.95, 0.98);
    }

    // ---- 5E. BOTTOM-LEFT ISOMETRIC AXIS TRIAD (X / Y / Z) ----
    const triX = 28.0;
    const triY = 330.0;
    const triLen = 14.5;
    const axes: readonly [V3, string, C3][] = [
      [[1, 0, 0], 'X', CY],
      [[0, 1, 0], 'Y', PA],
      [[0, 0, 1], 'Z', CY],
    ];
    for (const [v, lbl, col] of axes) {
      const ex = triX + triLen * (v[0] * RV[0] + v[2] * RV[2]);
      const ey = triY - triLen * (v[0] * UV[0] + v[1] * UV[1] + v[2] * UV[2]);
      const adx = ex - triX;
      const ady = ey - triY;
      const al = len2(adx, ady) || 1;
      drawRefLine(triX, triY, ex, ey, col, 0.94, 0.90);
      drawRefArrow(ex, ey, adx / al, ady / al, col, 4.0, 1.45);
      const lx = ex + (adx >= 0 ? 2.5 : -6.5);
      const ly = ey + (ady < -4 ? -8.5 : -2.5);
      drawRefText(lbl, lx, ly, PA, 0.85, 0.95);
    }
    drawRefDisk(triX, triY, 1.4, PA, 0.95);

    // ---- 5F. BOTTOM-RIGHT PARTS LIST & ARCHITECTURAL TITLE BLOCK ----
    const tbX0 = 330.0;
    const tbX1 = fx1;
    const tbY0 = 198.0;
    const tbY1 = fy1;

    fillRefRect(tbX0, tbY0, tbX1 - tbX0, tbY1 - tbY0, K0, 0.94);
    // Bold vellum border around Parts List & Title Block
    drawRefLine(tbX0, tbY0, tbX1, tbY0, PA, 0.92, 1.05);
    drawRefLine(tbX0, tbY0, tbX0, tbY1, PA, 0.92, 1.05);

    // Parts List header
    fillRefRect(tbX0 + 0.5, tbY0 + 0.5, tbX1 - tbX0 - 1.0, 13.5, C_MID_NAVY, 0.72);
    drawRefText('NO', tbX0 + 4.5, tbY0 + 4.0, CY, 0.86, 0.96);
    drawRefText('PARTS LIST', tbX0 + 20.5, tbY0 + 4.0, CY, 0.86, 0.96);
    drawRefLine(tbX0, tbY0 + 14.5, tbX1, tbY0 + 14.5, PA, 0.80, 0.85);

    const partRows: readonly [string, string][] = [
      ['1', 'OBSERVATORY DOME'],
      ['2', 'RC SHAFT LINER'],
      ['3', 'HELIX SERVICE RAMP'],
      ['4', 'ROTOR STAGE X3'],
      ['5', 'TOKAMAK CORE'],
      ['6', 'COOLANT DUCT'],
    ];
    const rowH = 12.2;
    const partsBottomY = tbY0 + 14.5 + partRows.length * rowH;
    // Column separator between NO and PARTS LIST
    drawRefLine(tbX0 + 16.5, tbY0, tbX0 + 16.5, partsBottomY, K2, 0.85, 0.75);

    for (let idx = 0; idx < partRows.length; idx++) {
      const ryRow = tbY0 + 14.5 + idx * rowH;
      drawRefText(partRows[idx][0], tbX0 + 6.0, ryRow + 3.0, CY, 0.86, 0.96);
      drawRefText(partRows[idx][1], tbX0 + 20.5, ryRow + 3.0, PA, 0.86, 0.94);
      if (idx < partRows.length - 1) {
        drawRefLine(tbX0, ryRow + rowH, tbX1, ryRow + rowH, K2, 0.78, 0.68);
      }
    }

    // Heavy divider separating Parts List from Architectural Title Block
    const titleY0 = partsBottomY + 1.5;
    drawRefLine(tbX0, titleY0, tbX1, titleY0, PA, 0.92, 1.05);

    drawRefText('ABYSSAL HELIX', tbX0 + 5.5, titleY0 + 5.0, PA, 1.05, 0.98);
    drawRefText('FUSION TURBINE', tbX0 + 5.5, titleY0 + 16.0, PA, 1.05, 0.98);

    const secRuleY = titleY0 + 28.0;
    drawRefLine(tbX0, secRuleY, tbX1, secRuleY, PA, 0.76, 0.82);
    drawRefText('SECTION A-A   ISO', tbX0 + 5.5, secRuleY + 4.0, CY, 0.88, 0.96);

    const metaRuleY = secRuleY + 14.0;
    drawRefLine(tbX0, metaRuleY, tbX1, metaRuleY, PA, 0.76, 0.82);
    drawRefText('D20 1:250 SH 20', tbX0 + 5.5, metaRuleY + 5.0, PA, 0.84, 0.94);

    // Canonical 5-color cyanotype swatch bar cleanly inside bottom-right title block cell
    const swX0 = tbX0 + 96.5;
    drawRefLine(swX0 - 3.5, metaRuleY, swX0 - 3.5, tbY1, K2, 0.85, 0.75);
    const swatches: readonly C3[] = [K0, K1, K2, CY, PA];
    for (let s = 0; s < swatches.length; s++) {
      const sx = swX0 + s * 8.2;
      fillRefRect(sx - 0.5, metaRuleY + 4.0, 7.2, 8.2, K2, 0.72);
      fillRefRect(sx, metaRuleY + 4.5, 6.2, 7.2, swatches[s], 0.98);
    }
  }

  // ---- PASS 6: DETERMINISTIC CYANOTYPE PAPER MICRO-GRAIN & OUTPUT PACK ----
  const out = new Uint8Array(N * 4);
  const rng = new Xoshiro128(0xd20c4d);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const k = row + x;
      const o3 = k * 3;
      const o4 = k * 4;
      // Subtle cyanotype blueprint paper grain on foreground surfaces only (keeps quiet background clean!)
      const nse = mId[k] !== ID_VOID ? (rng.nextFloat() - 0.5) * 0.012 : (rng.nextFloat() - 0.5) * 0.004;
      out[o4] = cl(Math.round(cl01(img[o3] + nse) * 255), 0, 255);
      out[o4 + 1] = cl(Math.round(cl01(img[o3 + 1] + nse) * 255), 0, 255);
      out[o4 + 2] = cl(Math.round(cl01(img[o3 + 2] + nse) * 255), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'D20',
  id: 'cad_cutaway',
  title: 'Architectural CAD Cutaway',
  subject:
    'Abyssal Helix Fusion Turbine, Section A-A: isometric quarter-section cyanotype blueprint of a buried tokamak turbine shaft with a 16-ribbed observatory dome and fork-mount telescope, segmental RC shaft liner, cantilevered spiral service ramp with stanchions and brackets, three-stage twisted-blade turbine rotors and stator shrouds, D-profile tokamak plasma core with 12 TF coils, bolted subterranean coolant ducts, three geological soil strata, ANSI/ISO 45-degree cut-plane hatching, phantom uncut shell, hidden dashed conduits, and zero-collision drafting annotations',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderD20(width, height, opts),
};
