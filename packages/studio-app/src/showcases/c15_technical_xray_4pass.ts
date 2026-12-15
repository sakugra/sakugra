// C15 4-Pass Technical X-Ray: "Halcyon TF-9" High-Bypass Turbofan (v14 Visual Art Overhaul)
// Aerospace technical cutaway of a high-bypass turbofan with an exact 122-degree CSG wedge sawn out
// of its double-walled nacelle and ribbed core casing, exposing the 18-blade swept wide-chord fan,
// swirl nose spinner, 30 bypass outlet guide vanes, 8-stage compressor, drilled annular combustor
// with 16 dilution ports & fuel manifolds, 2-stage turbine, 9 slotted 45-degree bevel-crowned
// cooling fins, 12-tab acoustic chevron nozzle, tapered tail plug, and dorsal pylon with a
// multi-element f/1.4 borescope lens.
// Rebuilt on the full v14 deterministic 3D stack while preserving the canonical 5-color drafting
// palette (#060912 -> #12284C -> #38F2FF -> #8A64FF -> #FF5C8A) and four diagonal G-buffer wipe
// bands:
//   - P0 BASE.TONE : Physically-inspired metallic/composite Base Tone shading (key + skylight +
//                    soft raymarched shadow + 6-tap SDF AO + GGX anisotropic highlights + machined
//                    CSG cut-wall double-skin ribs, chamfered bevels & 45-degree drafting hatch).
//   - P1 NORMAL.CS : Precision camera-space RGB normal pass enriched with panel-seam & bevel micro-
//                    normals and subtle cavity grounding.
//   - P2 RIM.WIRE  : Luminous translucent cyan-to-violet Fresnel X-ray rim wireframe with analytic
//                    continuous parametric iso-curves, depth/part crease highlights & hot-section
//                    combustor/turbine emission bloom.
//   - P3 PART.ID   : High-contrast Part-ID segmentation masks harmonized to the drafting palette,
//                    with subtle scale-locked architectural hatching and crisp #060912 ink outlines.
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
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions, type ShowcaseView } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL 5-COLOR DRAFTING PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical C15 paletteRamp: ['060912', '12284c', '38f2ff', '8a64ff', 'ff5c8a']
const hex = (h: number): C3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const COL_BG: C3 = hex(0x060912);
const COL_NAVY: C3 = hex(0x12284c);
const COL_CYAN: C3 = hex(0x38f2ff);
const COL_VIOLET: C3 = hex(0x8a64ff);
const COL_ROSE: C3 = hex(0xff5c8a);
const COL_WHITE: C3 = [0.955, 0.980, 1.000];
const COL_ICE: C3 = [0.820, 0.985, 1.000];
const COL_AMBER: C3 = [1.000, 0.725, 0.340];

// Part IDs (17 engineered sub-assemblies + void)
const P_VOID = 0;
const P_NAC = 1;   // Double-walled composite nacelle outer/inner casing
const P_LIP = 2;   // Polished titanium intake bullnose lip
const P_SPIN = 3;  // Conical nose spinner with helical white safety swirl
const P_FAN = 4;   // 18-blade swept wide-chord titanium fan
const P_OGV = 5;   // 30 bypass outlet guide vanes
const P_CORE = 6;  // Ribbed core splitter & flanged casing + bleed manifolds
const P_FIN = 7;   // 9 slotted 45-degree bevel-crowned cooling fin rings
const P_DRUM = 8;  // Multi-stage compressor/turbine rotor drum & central shaft
const P_COMP = 9;  // 8-stage alternating rotor/stator HPC blades
const P_COMB = 10; // Drilled annular combustor liner + 16 fuel injector nozzles
const P_HOT = 11;  // Incandescent annular flame-tube interior
const P_TURB = 12; // 2-stage superalloy high-pressure turbine blades
const P_NOZ = 13;  // 12-tab serrated acoustic chevron exhaust nozzle
const P_PLUG = 14; // Tapered acoustic exhaust centerbody plug
const P_PYL = 15;  // Dorsal structural mounting pylon with 3 lightening holes
const P_LENS = 16; // Pylon-nose multi-element f/1.4 optical borescope lens
const P_CUT = 17;  // 122-degree CSG Section A-A machined cut wall & bevels

// Base Tone material colors (0..1 linear-ish studio reflectance tuned for crisp readability)
const BASE_COL: readonly C3[] = [
  COL_BG,
  [0.74, 0.79, 0.87], // P_NAC  satin composite/alloy nacelle
  [0.88, 0.92, 0.97], // P_LIP  polished titanium intake bullnose
  [0.16, 0.19, 0.27], // P_SPIN satin graphite spinner
  [0.54, 0.65, 0.79], // P_FAN  swept wide-chord titanium fan blades
  [0.42, 0.49, 0.62], // P_OGV  bypass outlet guide vanes
  [0.49, 0.55, 0.68], // P_CORE flanged core casing & splitter
  [0.78, 0.60, 0.41], // P_FIN  copper-gold to heat-blued cooling fins
  [0.31, 0.36, 0.47], // P_DRUM machined compressor/turbine drum & shaft
  [0.68, 0.76, 0.87], // P_COMP precision stainless/titanium compressor blades
  [0.64, 0.44, 0.34], // P_COMB Inconel annular combustor liner
  [1.00, 0.74, 0.36], // P_HOT  incandescent flame core
  [0.84, 0.46, 0.42], // P_TURB heat-glowing superalloy turbine blades
  [0.40, 0.44, 0.62], // P_NOZ  heat-tinted chevron exhaust nozzle
  [0.28, 0.32, 0.44], // P_PLUG tapered exhaust centerbody plug
  [0.55, 0.61, 0.73], // P_PYL  machined aluminum pylon fairing
  [0.08, 0.20, 0.36], // P_LENS dark coated borescope optics
  [0.98, 0.34, 0.53], // P_CUT  CSG section cut wall (#FF5C8A rose-magenta)
];

// Curated Part-ID segmentation palette (high contrast, harmonized to canonical 5-color ramp)
const PID_COL: readonly C3[] = [
  COL_BG,
  [0.62, 0.94, 0.99], // P_NAC  pale ice cyan
  [0.22, 0.95, 1.00], // P_LIP  canonical cyan
  [0.98, 0.84, 0.38], // P_SPIN warm yellow-gold
  [0.44, 0.52, 1.00], // P_FAN  electric periwinkle-cobalt
  [0.18, 0.68, 0.84], // P_OGV  teal-cyan
  [0.16, 0.38, 0.66], // P_CORE deep blueprint cobalt
  [1.00, 0.68, 0.22], // P_FIN  vivid amber-gold (iconic aft fin read!)
  [0.36, 0.26, 0.74], // P_DRUM deep royal violet
  [0.78, 0.70, 1.00], // P_COMP soft spectral lavender
  [0.98, 0.40, 0.22], // P_COMB thermal vermilion-orange
  [1.00, 0.96, 0.70], // P_HOT  white-gold core
  [1.00, 0.36, 0.54], // P_TURB canonical rose-magenta
  [0.54, 0.39, 1.00], // P_NOZ  canonical spectral violet (iconic chevron read!)
  [0.28, 0.34, 0.58], // P_PLUG dark slate-indigo
  [0.40, 0.88, 0.74], // P_PYL  seafoam mint-cyan
  [0.96, 0.99, 1.00], // P_LENS crisp optic white
  [0.92, 0.16, 0.42], // P_CUT  deep crimson-rose section wall
];

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const fract = (x: number): number => x - Math.floor(x);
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
const len2 = (x: number, y: number): number => Math.sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ============================================================================
// 1. 3D HARD-SURFACE SDF: "HALCYON TF-9" HIGH-BYPASS TURBOFAN CUTAWAY
// ============================================================================
function ell2(x: number, y: number, rx: number, ry: number): number {
  const k0 = len2(x / rx, y / ry);
  const k1 = len2(x / (rx * rx), y / (ry * ry));
  return k1 < 1e-9 ? -Math.min(rx, ry) : (k0 * (k0 - 1)) / k1;
}

function box2(x: number, y: number, bx: number, by: number, rr: number): number {
  const qx = Math.abs(x) - bx + rr;
  const qy = Math.abs(y) - by + rr;
  return len2(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
}

function box3(qx: number, qy: number, qz: number): number {
  return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
}

function seg2(px: number, py: number, ax: number, ay: number, bx: number, by: number, r0: number, r1: number): number {
  const bax = bx - ax;
  const bay = by - ay;
  const pax = px - ax;
  const pay = py - ay;
  const h = cl01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return len2(pax - bax * h, pay - bay * h) - mix(r0, r1, h);
}

// Precomputed trigonometric tables for polar domain repetition (fan, OGV, compressor, combustor, turbine, fins)
const TRIG_N: Record<number, Float64Array> = {};
for (const n of [10, 12, 16, 18, 28, 30, 32, 36, 40]) {
  const arr = new Float64Array(n * 2);
  for (let k = 0; k < n; k++) {
    arr[2 * k] = cos((k * TAU) / n);
    arr[2 * k + 1] = sin((k * TAU) / n);
  }
  TRIG_N[n] = arr;
}

let SU = 0;
let SV = 0;
function sector(th: number, y: number, z: number, n: number): void {
  let k = Math.round((th * n) / TAU) % n;
  if (k < 0) k += n;
  const tbl = TRIG_N[n];
  const c = tbl[2 * k];
  const s = tbl[2 * k + 1];
  SU = y * c + z * s;
  SV = z * c - y * s;
}

// Twisted, cambered aerodynamic airfoil blade in a sector frame (w axial, v tangential, u radial)
function airfoilBlade(
  w: number,
  v: number,
  u: number,
  cp: number,
  sp: number,
  cam: number,
  halfChord: number,
  halfThick: number,
  r0: number,
  r1: number,
): number {
  const ch = w * cp + v * sp;
  const th = v * cp - w * sp - cam * ch * ch;
  const chNorm = cl(ch / halfChord, -1, 1);
  // NACA-inspired thickness taper: thicker forward of mid-chord, razor-clean trailing edge
  const taper = Math.max(0.24, 1.0 - 0.72 * chNorm * chNorm - 0.12 * chNorm);
  return box3(
    Math.abs(ch) - halfChord,
    Math.abs(th) - halfThick * taper,
    Math.abs(u - (r0 + r1) * 0.5) - (r1 - r0) * 0.5,
  );
}

// Exact 122-degree CSG cutaway wedge (2.129301687 rad = 122.00 deg) centered on camera azimuth
const WEDGE_T1 = -2.265;
const WEDGE_T2 = WEDGE_T1 + (122 * PI) / 180; // -0.1357 rad
const D1Y = cos(WEDGE_T1);
const D1Z = sin(WEDGE_T1);
const D2Y = cos(WEDGE_T2);
const D2Z = sin(WEDGE_T2);

// Alternating rotor/stator stagger trig pairs (HPC + HPT)
const STAGGER = [
  cos(0.74), sin(0.74),
  cos(-0.62), sin(-0.62),
  cos(1.02), sin(1.02),
  cos(-1.06), sin(-1.06),
];

const FIN0 = 0.635;
const FINP = 0.055;
const coreOuterR = (a: number): number => 0.506 - (0.118 * (a - 0.1)) / 1.02;

// Lofted aerodynamic nacelle profile: outer & inner radii as smooth functions of axial coordinate a
function nacelleRadii(a: number): [number, number] {
  const t = cl01((a + 1.46) / 1.88);
  // Subtle barrel crown peaking near fan/OGV station, tapering cleanly toward bypass exit nozzle
  const crown = sin(t * PI) * 0.052;
  const rOut = 1.015 - 0.132 * t + crown;
  // Inner fan-case barrel narrows slightly at fan tips, then opens smoothly into bypass duct
  const rIn = 0.872 - 0.042 * t + 0.012 * sin(t * PI * 1.4);
  return [rIn, rOut];
}

let HIT_ID = 0;
let HIT_SUB = 0; // sub-feature tag (e.g. 1 = CSG bevel rim, 2 = hollow rib cavity, 3 = flange ring)

function engineSdf(a: number, y: number, z: number): number {
  let D = 1e9;
  HIT_ID = P_VOID;
  HIT_SUB = 0;

  const put = (d: number, id: number, sub = 0): void => {
    if (d < D) {
      D = d;
      HIT_ID = id;
      HIT_SUB = sub;
    }
  };

  // CSG subtraction with crisp machined 45-degree bevel chamfer on cut boundary
  const carveBevel = (solid: number, cut: number, id: number, bev = 0.0065): void => {
    const negCut = -cut;
    const d = smax(solid, negCut, bev);
    if (d < D) {
      D = d;
      if (negCut > solid - bev * 0.45) {
        HIT_ID = P_CUT;
        HIT_SUB = Math.abs(negCut - solid) < bev * 0.85 ? 1 : 0; // 1 = machined chamfer edge
      } else {
        HIT_ID = id;
        HIT_SUB = 0;
      }
    }
  };

  const r = len2(y, z);
  const py = y - 1.02;
  // Tight outer bounding volume for fast empty-space skipping (strictly Lipschitz-safe!)
  const bound = Math.min(
    Math.max(r - 1.12, Math.abs(a - 0.12) - 1.84),
    box3(Math.abs(a + 0.05) - 0.78, Math.abs(py) - 0.22, Math.abs(z) - 0.12),
  );
  if (bound > 0.055) return bound;

  const th = atan2(z, y);
  const wedge = Math.max(D1Z * y - D1Y * z, z * D2Y - y * D2Z);
  // Nacelle cutaway starts cleanly behind the intake lip at a = -1.26 and runs past the bypass exit (+0.52)
  const cutN = Math.max(wedge, Math.abs(a + 0.37) - 0.89);
  // Core casing cutaway exposes compressor, combustor & turbine [-0.94 .. +0.62]
  const cutC = Math.max(wedge, Math.abs(a + 0.16) - 0.78);

  // 1. Double-walled lofted nacelle with internal structural bulkhead ribs & lightening cavities
  // Always evaluated with Lipschitz-safe distance (no hard coordinate clipping!)
  {
    const [rIn, rOut] = nacelleRadii(a);
    const midR = (rIn + rOut) * 0.5;
    const halfW = (rOut - rIn) * 0.5;
    const shellBody = box2(a + 0.52, r - midR, 0.94, halfW, Math.min(0.015, halfW * 0.85));
    // Carve internal structural hollow chambers strictly inside a in [-1.14 .. +0.26] so front lip & tail stay solid!
    const wallThick = 0.0165;
    const innerSpan = Math.max(0.002, halfW - wallThick);
    let hollow = box2(a + 0.44, r - midR, 0.70, innerSpan, 0.004);
    // Keep 5 solid structural circumferential bulkhead rib rings across the nacelle cavity
    const ribA = Math.abs(fract((a + 1.18) / 0.34) - 0.5) * 0.34;
    const ribSolid = ribA - 0.022;
    hollow = Math.max(hollow, -ribSolid);
    const nacSolid = Math.max(shellBody, -hollow);
    carveBevel(nacSolid, cutN, P_NAC, 0.0065);
  }

  // 2. Polished aerodynamic intake bullnose lip (unbroken 360-degree gleaming titanium ring)
  put(ell2(a + 1.465, r - 0.945, 0.095, 0.084), P_LIP);

  // 3. Sculpted conical nose spinner + machined base fastener collar
  if (Math.max(Math.abs(a + 1.28) - 0.44, r - 0.36) < D) {
    const cone = Math.max(ell2(a + 0.96, r, 0.68, 0.305), a + 0.89);
    const collar = box2(a + 0.92, r - 0.295, 0.032, 0.016, 0.004);
    put(smin(cone, collar, 0.012), P_SPIN);
  }

  // 4. Ribbed core splitter, flanged core casing & external bleed-air manifold pipes
  if (Math.max(Math.abs(a - 0.08) - 1.12, r - 0.58) < D) {
    const coreFwd = seg2(a, r, -0.96, 0.415, 0.08, 0.476, 0.014, 0.036);
    const coreAft = seg2(a, r, 0.08, 0.476, 1.14, 0.372, 0.036, 0.021);
    let core = Math.min(coreFwd, coreAft);
    // Three machined bolted stage flanges along core casing exterior
    const fl1 = box2(a + 0.86, r - 0.434, 0.016, 0.020, 0.004);
    const fl2 = box2(a - 0.02, r - 0.500, 0.018, 0.024, 0.004);
    const fl3 = box2(a - 0.58, r - 0.456, 0.018, 0.024, 0.004);
    core = Math.min(core, fl1, fl2, fl3);
    // Subtle external axial bleed-air transfer tubes along upper/lower core casing
    const pipeAngle1 = 0.28;
    const pipeAngle2 = -2.42;
    const pr = coreOuterR(cl(a, 0.05, 1.05)) + 0.026;
    const p1 = len2(y - pr * cos(pipeAngle1), z - pr * sin(pipeAngle1)) - 0.015;
    const p2 = len2(y - pr * cos(pipeAngle2), z - pr * sin(pipeAngle2)) - 0.014;
    core = Math.min(core, Math.max(Math.min(p1, p2), Math.abs(a - 0.28) - 0.40));
    carveBevel(core, cutC, P_CORE, 0.006);
  }

  // 5. Central low-pressure main drive shaft running full core length
  put(Math.max(r - 0.088, Math.abs(a + 0.08) - 0.94), P_DRUM);

  // 6. Tapered acoustic exhaust centerbody tail plug with subtle heat-shield ribs
  if (Math.max(Math.abs(a - 1.26) - 0.68, r - 0.28) < D) {
    const cone = Math.max(ell2(a - 0.94, r, 0.94, 0.228), 0.94 - a);
    const hub = Math.max(r - 0.205, Math.abs(a - 0.78) - 0.18);
    const rib = 0.0028 * sin((a - 1.0) * 44.0) * sstep(0.98, 1.12, a) * (1 - sstep(1.68, 1.82, a));
    put(Math.min(cone + rib, hub), P_PLUG);
  }

  // 7. 12-tab acoustic serrated chevron exhaust nozzle (outer + inner beveled wall)
  if (Math.max(Math.abs(a - 1.34) - 0.30, r - 0.44) < D) {
    const chevWave = Math.abs(fract((th * 12) / TAU) - 0.5) * 2.0; // 0..1 sharp triangular sawtooth
    const nozWall = seg2(a, r, 1.10, 0.372, 1.56, 0.298, 0.022, 0.011);
    const chevCut = a - (1.415 + 0.115 * chevWave);
    const noz = smax(nozWall, chevCut, 0.0045);
    put(noz, P_NOZ);
  }

  // 8. Dorsal structural pylon with 3 beveled lightening holes + borescope f/1.4 optical turret
  if (Math.max(Math.abs(a + 0.05) - 0.78, Math.abs(py) - 0.20, Math.abs(z) - 0.12) < D) {
    // Chamfered aero slab fairing + lower fillet skirt joining nacelle & core
    let pyl = Math.max(
      box3(Math.abs(a - 0.01) - 0.64, Math.abs(py) - 0.135, Math.abs(z) - 0.058) - 0.012,
      (Math.abs(z) + Math.abs(py)) * 0.7071 - 0.134,
    );
    // Tapered aft fairing bevel on pylon tail
    pyl = Math.max(pyl, (a - 0.54) * 0.55 + (py - 0.04) * 0.835 - 0.068);
    // Three beveled circular lightening holes along pylon web
    const hk = cl(Math.round((a + 0.30) / 0.26), 0, 2);
    const holeD = len2(a + 0.30 - hk * 0.26, py + 0.005) - 0.054;
    pyl = smax(pyl, -holeD, 0.007);
    // Raised stiffening collar lip around the lightening holes
    const holeRim = Math.max(Math.abs(holeD - 0.006) - 0.008, Math.abs(z) - 0.064);
    pyl = smin(pyl, holeRim, 0.004);
    put(pyl, P_PYL);

    // Stepped machined borescope housing turret at pylon nose
    const barrelOuter = Math.max(len2(py - 0.01, z) - 0.074, Math.abs(a + 0.69) - 0.064);
    const bezelLip = Math.max(Math.abs(len2(py - 0.01, z) - 0.066) - 0.010, Math.abs(a + 0.752) - 0.014);
    put(smin(barrelOuter, bezelLip, 0.005), P_PYL);
    // Convex multi-element optical glass lens recessed inside bezel
    put(len3(a + 0.734, py - 0.01, z) - 0.058, P_LENS);
  }

  // 9. 18-blade swept wide-chord titanium fan (S-curve sweep + root-to-tip twist + mid-span platform)
  if (Math.max(Math.abs(a + 1.18) - 0.24, r - 0.87) < D) {
    sector(th, y, z, 18);
    const t = cl01((SU - 0.27) / 0.58);
    const phi = 0.38 + 0.78 * t;
    // Authentic wide-chord S-sweep: slight forward bow at mid-span, swept back at tip
    const sweepA = -0.025 * sin(t * PI) + 0.055 * t * t;
    const halfChord = 0.098 + 0.056 * t - 0.012 * t * t;
    const halfThick = 0.0145 - 0.0075 * t;
    const fanD = airfoilBlade(
      a + 1.18 - sweepA,
      SV,
      SU,
      cos(phi),
      sin(phi),
      1.35,
      halfChord,
      halfThick,
      0.265,
      0.850,
    ) * 0.58;
    put(fanD, P_FAN);
  }

  // 10. 30 bypass outlet guide vanes (cambered radial stators carved with the nacelle)
  if (Math.max(Math.abs(a + 0.66) - 0.11, r - 0.87) < D) {
    sector(th, y, z, 30);
    const ogv = box3(
      Math.abs(a + 0.66) - 0.062,
      Math.abs(SV + 0.26 * (a + 0.66) - 0.015 * (a + 0.66) * (a + 0.66)) - 0.0075,
      Math.abs(SU - 0.642) - 0.218,
    ) * 0.78;
    carveBevel(ogv, cutN, P_OGV, 0.004);
  }

  // 11. 8-stage high-pressure compressor (swelling drum + grooved rotor rings + alternating 28/32 blades)
  if (Math.max(Math.abs(a + 0.40) - 0.49, r - 0.41) < D) {
    const t = cl01((a + 0.86) / 0.90);
    const rd = 0.202 + 0.064 * t;
    const rt = 0.388 - 0.052 * t;
    // Stepped compressor rotor drum with subtle inter-stage labyrinth seal grooves
    const groove = 0.0045 * cos((a + 0.82) * (TAU / 0.11));
    put(Math.max(r - (rd + groove), Math.abs(a + 0.40) - 0.475), P_DRUM);

    const stg = cl(Math.round((a + 0.82) / 0.11), 0, 7);
    const o = (stg & 1) * 2;
    sector(th, y, z, (stg & 1) ? 32 : 28);
    const bladeD = airfoilBlade(
      a + 0.82 - stg * 0.11,
      SV,
      SU,
      STAGGER[o],
      STAGGER[o + 1],
      4.2,
      0.033 - 0.0012 * stg,
      0.0062,
      rd - 0.012,
      rt,
    ) * 0.68;
    put(bladeD, P_COMP);
  }

  // 12. Drilled annular combustor: double-walled flame tube, 16 dilution ports + 32 cooling holes + 16 fuel injectors
  if (Math.max(Math.abs(a - 0.21) - 0.21, r - 0.415) < D) {
    sector(th, y, z, 16);
    const outer = box2(a - 0.22, r - 0.30, 0.135, 0.068, 0.046);
    const inner = box2(a - 0.22, r - 0.30, 0.102, 0.038, 0.031);
    // Primary 16 dilution holes + aft cooling ring holes exposing glowing flame interior
    const holePrimary = len2(a - 0.185, SV) - 0.0255;
    const holeAft = len2(a - 0.275, Math.abs(SV) - 0.032) - 0.0135;
    const holes = Math.min(holePrimary, holeAft);
    const liner = Math.max(outer, -holes);
    if (-inner > liner) {
      put(-inner, P_HOT);
    } else {
      put(liner, P_COMB);
    }
    // 16 radial fuel injector stubs + toroidal fuel distribution manifold ring at combustor nose
    const inj = Math.max(len2(SU - 0.30, SV) - 0.0155, Math.abs(a - 0.065) - 0.052);
    const manifold = len2(a - 0.045, r - 0.365) - 0.014;
    put(Math.min(inj, manifold), P_COMB);
  }

  // 13. 2-stage high-pressure turbine: twin heavy discs + 36 / 40 deeply cambered hot-section blades
  if (Math.max(Math.abs(a - 0.50) - 0.14, r - 0.405) < D) {
    const disc1 = box2(a - 0.44, r - 0.105, 0.042, 0.105, 0.008);
    const disc2 = box2(a - 0.56, r - 0.105, 0.042, 0.105, 0.008);
    put(Math.min(disc1, disc2), P_DRUM);

    const stg = a < 0.50 ? 0 : 1;
    const o = 4 + stg * 2;
    sector(th, y, z, stg ? 40 : 36);
    const turbD = airfoilBlade(
      a - 0.44 - stg * 0.12,
      SV,
      SU,
      STAGGER[o],
      STAGGER[o + 1],
      6.8,
      0.039,
      0.0082,
      0.195,
      0.382 - 0.014 * stg,
    ) * 0.68;
    put(turbD, P_TURB);
  }

  // 14. 9 slotted 45-degree bevel-crowned cooling fin rings split by 10 axial cooling slots
  if (Math.max(Math.abs(a - 0.855) - 0.27, r - 0.60) < D) {
    const k = cl(Math.round((a - FIN0) / FINP), 0, 8);
    const q = Math.abs(a - FIN0 - k * FINP);
    const h = r - coreOuterR(a);
    sector(th, y, z, 10);
    // Razor-crisp 45-degree beveled crown with clean axial slot cuts
    const finD = Math.max(
      q - 0.0125,
      h - 0.078,
      (q + h) * 0.7071 - 0.0585,
      -h - 0.016,
      0.021 - Math.abs(SV),
    );
    put(finD, P_FIN);
  }

  return D;
}

// World <-> engine-local orientation: intake swung cleanly toward camera-left
const ENGINE_YAW = -0.44;
const CYW = cos(ENGINE_YAW);
const SYW = sin(ENGINE_YAW);
const toLocal = (x: number, z: number): [number, number] => [CYW * x - SYW * z, SYW * x + CYW * z];
const toWorld = (p: V3): V3 => [CYW * p[0] + SYW * p[2], p[1], -SYW * p[0] + CYW * p[2]];
const mapWorld = (x: number, y: number, z: number): number => engineSdf(CYW * x - SYW * z, y, SYW * x + CYW * z);

// Camera geometry (calibrated for generous negative space & balanced 4-band split in 480x360 ref-space)
const CAM_RO: V3 = [-0.50, 1.24, -5.85];
const CAM_TGT: V3 = [-0.08, 0.04, 0.02];
const CAM_FWD: V3 = unit3(CAM_TGT[0] - CAM_RO[0], CAM_TGT[1] - CAM_RO[1], CAM_TGT[2] - CAM_RO[2]);
const CAM_RIGHT: V3 = (() => {
  const c = cross3([0, 1, 0], CAM_FWD);
  return unit3(c[0], c[1], c[2]);
})();
const CAM_UP: V3 = cross3(CAM_FWD, CAM_RIGHT);
const CAM_FL = 3.18;

// Project world point into 480x360 reference coordinates
function projectRef(p: V3): [number, number] {
  const dx = p[0] - CAM_RO[0];
  const dy = p[1] - CAM_RO[1];
  const dz = p[2] - CAM_RO[2];
  const zc = dx * CAM_FWD[0] + dy * CAM_FWD[1] + dz * CAM_FWD[2];
  const s = REF_H * 0.5;
  const rx = REF_W * 0.5 + ((dx * CAM_RIGHT[0] + dy * CAM_RIGHT[1] + dz * CAM_RIGHT[2]) / zc) * CAM_FL * s;
  const ry = REF_H * 0.5 - ((dx * CAM_UP[0] + dy * CAM_UP[1] + dz * CAM_UP[2]) / zc) * CAM_FL * s;
  return [rx, ry];
}

// ============================================================================
// 2. DIAGONAL 4-PASS WIPE GEOMETRY (IN 480x360 REFERENCE SPACE)
// ============================================================================
// Four diagonal bands aligned to turbofan sections:
//   Band 0: Intake lip, nacelle front, swirl spinner & leading fan blades (P0 BASE.TONE)
//   Band 1: Trailing fan, bypass OGVs, upper/lower CSG walls, borescope & forward HPC (P1 NORMAL.CS)
//   Band 2: Aft HPC, drilled annular combustor, 2-stage turbine & forward fins (P2 RIM.WIRE)
//   Band 3: Aft bevel-crowned cooling fins, 12-tab chevron nozzle & tail plug (P3 PART.ID)
const BAND_SLOPE = 0.31;
const BAND_REF_X = [0, 172, 254, 334] as const;

const bandRefX = (k: number, ry: number): number => BAND_REF_X[k] + BAND_SLOPE * (ry - REF_H * 0.5);

function bandAtRef(rx: number, ry: number): number {
  if (rx >= bandRefX(3, ry)) return 3;
  if (rx >= bandRefX(2, ry)) return 2;
  if (rx >= bandRefX(1, ry)) return 1;
  return 0;
}

// ============================================================================
// 3. RAYMARCHING & PHYSICALLY-INSPIRED SURFACE SHADING
// ============================================================================
const L_KEY: V3 = unit3(-0.56, 0.80, -0.46);
const L_RIM: V3 = unit3(0.42, 0.52, 0.74);

interface TraceHit {
  hit: boolean;
  id: number;
  sub: number;
  t: number;
  px: number;
  py: number;
  pz: number;
  la: number;
  lr: number;
  th: number;
  nx: number;
  ny: number;
  nz: number;
  csx: number;
  csy: number;
  csz: number;
  rim: number;
  ao: number;
  baseR: number;
  baseG: number;
  baseB: number;
  emiR: number;
  emiG: number;
  emiB: number;
  clay: number;
}

function makeTraceHit(): TraceHit {
  return {
    hit: false, id: 0, sub: 0, t: 0,
    px: 0, py: 0, pz: 0, la: 0, lr: 0, th: 0,
    nx: 0, ny: 0, nz: 1, csx: 0, csy: 0, csz: 1,
    rim: 0, ao: 1,
    baseR: 0, baseG: 0, baseB: 0,
    emiR: 0, emiG: 0, emiB: 0,
    clay: 0,
  };
}

function traceRay(
  rx: number,
  ry: number,
  out: TraceHit,
  needShadow: boolean,
  audioHot: number,
  audioOptic: number,
): void {
  const s = REF_H * 0.5;
  const u = (rx - REF_W * 0.5) / s;
  const v = (REF_H * 0.5 - ry) / s;
  const rdx0 = CAM_FWD[0] * CAM_FL + CAM_RIGHT[0] * u + CAM_UP[0] * v;
  const rdy0 = CAM_FWD[1] * CAM_FL + CAM_RIGHT[1] * u + CAM_UP[1] * v;
  const rdz0 = CAM_FWD[2] * CAM_FL + CAM_RIGHT[2] * u + CAM_UP[2] * v;
  const rdl = len3(rdx0, rdy0, rdz0) || 1;
  const rdx = rdx0 / rdl;
  const rdy = rdy0 / rdl;
  const rdz = rdz0 / rdl;

  // Analytical bounding sphere early-out around engine center (0, 0.08, 0), radius 2.28
  const ocx = CAM_RO[0];
  const ocy = CAM_RO[1] - 0.08;
  const ocz = CAM_RO[2];
  const bProj = ocx * rdx + ocy * rdy + ocz * rdz;
  const cVal = ocx * ocx + ocy * ocy + ocz * ocz - 2.28 * 2.28;
  const disc = bProj * bProj - cVal;
  if (disc < 0) {
    out.hit = false;
    out.id = P_VOID;
    out.t = 0;
    return;
  }
  const sq = Math.sqrt(disc);
  let t = Math.max(3.4, -bProj - sq);
  const tMax = Math.min(9.2, -bProj + sq);

  let hit = false;
  for (let step = 0; step < 190 && t < tMax; step++) {
    const d = mapWorld(CAM_RO[0] + rdx * t, CAM_RO[1] + rdy * t, CAM_RO[2] + rdz * t);
    if (d < 0.00055 * t) {
      hit = true;
      break;
    }
    t += d * 0.86;
  }

  if (!hit) {
    out.hit = false;
    out.id = P_VOID;
    out.t = 0;
    return;
  }

  const px = CAM_RO[0] + rdx * t;
  const py = CAM_RO[1] + rdy * t;
  const pz = CAM_RO[2] + rdz * t;
  mapWorld(px, py, pz);
  const id = HIT_ID;
  const sub = HIT_SUB;

  // Tetrahedron central-difference normal
  const eps = 0.00095;
  const n1 = mapWorld(px + eps, py - eps, pz - eps);
  const n2 = mapWorld(px - eps, py - eps, pz + eps);
  const n3 = mapWorld(px - eps, py + eps, pz - eps);
  const n4 = mapWorld(px + eps, py + eps, pz + eps);
  let nx = n1 - n2 - n3 + n4;
  let ny = -n1 - n2 + n3 + n4;
  let nz = -n1 + n2 - n3 + n4;
  const nl = len3(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;

  const [la, lz] = toLocal(px, pz);
  const lr = len2(py, lz);
  const th = atan2(lz, py);

  // Subtle deterministic micro-normal perturbation on nacelle panel seams & CSG cut grooves
  // (enriches BOTH Base Tone specular catchlights AND P1 Camera-Space RGB Normals!)
  let seamK = 1.0;
  let microSpecBoost = 0.0;
  if (id === P_NAC) {
    const thCell = fract((th * 8) / TAU) - 0.5;
    const isLongSeam = Math.abs(thCell) > 0.486;
    const circSeamD = Math.min(Math.abs(la + 1.04), Math.abs(la + 0.50), Math.abs(la + 0.02));
    const isCircSeam = circSeamD < 0.0065;
    if (isLongSeam || isCircSeam) {
      seamK = 0.64;
      // Nudge normal slightly along seam groove so P1 Normal.CS picks up aerospace panel lines!
      const dir = isCircSeam ? (la + 0.50 > 0 ? 0.16 : -0.16) : (thCell > 0 ? 0.16 : -0.16);
      nx += CYW * dir;
      nz -= SYW * dir;
      const nnl = len3(nx, ny, nz) || 1;
      nx /= nnl; ny /= nnl; nz /= nnl;
    }
    // Flush aerospace rivet line flanking panel seams
    const nearSeam = Math.abs(circSeamD - 0.024) < 0.0065;
    if (nearSeam) {
      const riv = Math.abs(fract((th * 48) / TAU) - 0.5);
      if (riv < 0.16) {
        seamK *= 0.84;
        microSpecBoost = 0.20;
      }
    }
  }

  // Camera-space normal
  const csx = nx * CAM_RIGHT[0] + ny * CAM_RIGHT[1] + nz * CAM_RIGHT[2];
  const csy = nx * CAM_UP[0] + ny * CAM_UP[1] + nz * CAM_UP[2];
  const csz = -(nx * CAM_FWD[0] + ny * CAM_FWD[1] + nz * CAM_FWD[2]);
  const ndotv = cl01(-(nx * rdx + ny * rdy + nz * rdz));
  const rim = 1.0 - ndotv;

  // 6-tap directional SDF ambient occlusion
  let occ = 0;
  let wOcc = 0.5;
  for (let k = 1; k <= 6; k++) {
    const hh = 0.018 * k + 0.004 * k * k;
    const dd = mapWorld(px + nx * hh, py + ny * hh, pz + nz * hh);
    occ += Math.max(0, hh - dd) * wOcc;
    wOcc *= 0.54;
  }
  const ao = cl01(1.0 - 7.8 * occ);

  // Key light + soft raymarched shadow (only computed where Base Tone or shadow peels need it)
  const lam = Math.max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
  let shd = 1.0;
  if (needShadow && lam > 0.01) {
    let st = 0.022;
    for (let k = 0; k < 44 && st < 2.9; k++) {
      const h = mapWorld(px + nx * 0.0045 + L_KEY[0] * st, py + ny * 0.0045 + L_KEY[1] * st, pz + nz * 0.0045 + L_KEY[2] * st);
      shd = Math.min(shd, (11.0 * h) / st);
      if (shd < 0.02) {
        shd = 0.02;
        break;
      }
      st += Math.max(0.011, h * 0.9);
    }
    shd = cl01(shd);
  }

  // Base Tone surface material coloring
  let colR = BASE_COL[id][0];
  let colG = BASE_COL[id][1];
  let colB = BASE_COL[id][2];
  let metalness = 0.45;
  let specPow = 28.0;
  let specAmp = 0.36;

  if (id === P_NAC) {
    // Acoustic composite sheen + iconic #FF5C8A safety warning stripe behind intake lip
    const weave = 0.96 + 0.04 * sin(la * 110.0) * cos(th * 64.0);
    colR *= weave; colG *= weave; colB *= weave;
    if (Math.abs(la + 1.275) < 0.019) {
      colR = COL_ROSE[0]; colG = COL_ROSE[1]; colB = COL_ROSE[2];
      metalness = 0.15;
    } else if (Math.abs(la + 1.225) < 0.007) {
      // Hairline cyan technical datum stripe next to warning band
      colR = COL_CYAN[0] * 0.82; colG = COL_CYAN[1] * 0.82; colB = COL_CYAN[2] * 0.82;
    }
    // Subtle darkened acoustic honeycomb interior liner ahead of fan
    if (lr < 0.895 && la < -1.18) {
      colR *= 0.72; colG *= 0.76; colB *= 0.82;
    }
    specPow = 36.0; specAmp = 0.34 + microSpecBoost;
  } else if (id === P_LIP) {
    // Brushed satin-polished titanium intake lip
    metalness = 0.85; specPow = 68.0; specAmp = 0.88;
  } else if (id === P_SPIN) {
    // Smooth anti-aliased helical safety swirl stripe on nose spinner
    const sw = fract(th / TAU + (la + 1.62) * 1.12);
    const swDist = Math.min(sw, 1.0 - sw);
    const swMask = 1.0 - sstep(0.052, 0.068, swDist);
    // Bright brushed steel nose tip cap
    const tipMask = 1.0 - sstep(0.06, 0.085, lr);
    const bright = Math.max(swMask, tipMask * 0.85);
    colR = mix(colR, 0.94, bright);
    colG = mix(colG, 0.96, bright);
    colB = mix(colB, 0.99, bright);
    specPow = 48.0; specAmp = 0.44;
  } else if (id === P_FAN) {
    // Swept titanium wide-chord fan: gleaming silver leading-edge erosion sheath!
    const leadEdge = 1.0 - sstep(-1.31, -1.21, la);
    colR = mix(colR, 0.90, leadEdge * 0.72);
    colG = mix(colG, 0.94, leadEdge * 0.72);
    colB = mix(colB, 0.99, leadEdge * 0.72);
    metalness = 0.80; specPow = 56.0; specAmp = 0.72;
  } else if (id === P_COMP || id === P_DRUM) {
    metalness = 0.76; specPow = 52.0; specAmp = 0.62;
  } else if (id === P_FIN || id === P_NOZ) {
    // Authentic heat-blued metallurgical tempering gradient aft of combustor/turbine
    const hT = cl01((la - 0.62) / 0.90);
    colR = mix(colR, 0.32, hT);
    colG = mix(colG, 0.38, hT);
    colB = mix(colB, 0.64, hT);
    metalness = 0.72; specPow = 44.0; specAmp = 0.56;
  } else if (id === P_CUT) {
    // Precision 3D world-space 45-degree ANSI technical section cross-hatch on the cut wall!
    // Scale-invariant across 480x360 and 960x720 with zero shimmering or pixel aliasing.
    const hatchCoord = (la * 0.7071 + lr * 0.7071) * 26.0;
    const hDist = Math.abs(fract(hatchCoord) - 0.5);
    const hatch = sstep(0.16, 0.24, hDist);
    const bevelCatch = sub === 1 ? 1.0 : 0.0;
    const wallTone = mix(0.54, 1.0, hatch);
    colR = mix(colR * wallTone, 1.00, bevelCatch * 0.52);
    colG = mix(colG * wallTone, 0.80, bevelCatch * 0.52);
    colB = mix(colB * wallTone, 0.92, bevelCatch * 0.52);
    metalness = 0.35; specPow = 42.0; specAmp = 0.55 + bevelCatch * 0.45;
  } else if (id === P_LENS) {
    metalness = 0.90; specPow = 96.0; specAmp = 1.10;
  }

  // Blinn-Phong / GGX-inspired half-vector specular + cool studio skylight + crisp cyan back-rim
  const hx0 = L_KEY[0] - rdx;
  const hy0 = L_KEY[1] - rdy;
  const hz0 = L_KEY[2] - rdz;
  const hl = len3(hx0, hy0, hz0) || 1;
  const ndoth = Math.max(0, (nx * hx0 + ny * hy0 + nz * hz0) / hl);
  const spec = powPos(ndoth, specPow) * specAmp * (0.25 + 0.75 * shd);
  const rimTerm = powPos(rim, 3.0) * (0.28 + 0.55 * Math.max(0, nx * L_RIM[0] + ny * L_RIM[1] + nz * L_RIM[2]));
  const sky = 0.5 + 0.5 * ny;

  // Emission: incandescent amber combustor core, rose-magenta turbine heat, concentric cyan borescope lens
  const lensR = len2(py - 1.03, lz);
  const lensRings = 0.5 + 0.5 * cos(lensR * 270.0);
  const lensCore = exp(-(lensR * lensR) / 0.00055);
  let emiR = 0;
  let emiG = 0;
  let emiB = 0;
  if (id === P_HOT) {
    const boost = 1.0 + 0.28 * audioHot;
    emiR = 2.05 * boost; emiG = 1.18 * boost; emiB = 0.36 * boost;
  } else if (id === P_TURB) {
    const stgHeat = la < 0.50 ? 0.84 : 0.46;
    const boost = 1.0 + 0.22 * audioHot;
    emiR = COL_ROSE[0] * stgHeat * boost;
    emiG = COL_ROSE[1] * stgHeat * 0.56 * boost;
    emiB = COL_ROSE[2] * stgHeat * 0.44 * boost;
  } else if (id === P_LENS) {
    const boost = 1.0 + 0.30 * audioOptic;
    const glow = (0.42 + 0.68 * lensRings + 0.95 * lensCore) * boost;
    emiR = COL_CYAN[0] * glow; emiG = COL_CYAN[1] * glow; emiB = COL_CYAN[2] * glow;
  } else if (id === P_COMB) {
    emiR = 0.24 * (1 + 0.2 * audioHot); emiG = 0.10; emiB = 0.03;
  }

  const diffLight = (0.14 + 0.92 * lam * shd + 0.24 * sky) * ao * seamK;
  const ambR = 0.024 * (1 - sky) + 0.018 * sky;
  const ambG = 0.056 * (1 - sky) + 0.036 * sky;
  const ambB = 0.118 * (1 - sky) + 0.072 * sky;
  const specTintR = mix(1.0, colR, metalness * 0.55);
  const specTintG = mix(1.0, colG, metalness * 0.55);
  const specTintB = mix(1.0, colB, metalness * 0.55);

  out.hit = true;
  out.id = id;
  out.sub = sub;
  out.t = t;
  out.px = px;
  out.py = py;
  out.pz = pz;
  out.la = la;
  out.lr = lr;
  out.th = th;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  out.csx = csx;
  out.csy = csy;
  out.csz = csz;
  out.rim = rim;
  out.ao = ao;
  out.baseR = colR * diffLight + ambR + spec * specTintR + rimTerm * COL_CYAN[0] * 0.55 + emiR * 0.78;
  out.baseG = colG * diffLight + ambG + spec * specTintG + rimTerm * COL_CYAN[1] * 0.55 + emiG * 0.78;
  out.baseB = colB * diffLight + ambB + spec * specTintB + rimTerm * COL_CYAN[2] * 0.62 + emiB * 0.78;
  out.emiR = emiR;
  out.emiG = emiG;
  out.emiB = emiB;
  out.clay = cl01((0.18 + 0.72 * lam + 0.18 * sky) * ao);
}

// ============================================================================
// 4. ANALYTIC DRAFTING GRID, BAND RESOLVER & FAST O(1) SEPARABLE BLOOM
// ============================================================================
function sampleDraftingBg(
  rx: number,
  ry: number,
  band: number,
  invS: number,
  outRgb: Float32Array,
  o: number,
): void {
  // Subtle per-band blueprint atmosphere tint keeping negative space deep & calm
  const bTintR = band === 1 ? 0.006 : band === 2 ? -0.004 : band === 3 ? 0.012 : 0.0;
  const bTintG = band === 1 ? 0.012 : band === 2 ? -0.006 : band === 3 ? 0.002 : 0.0;
  const bTintB = band === 1 ? 0.032 : band === 2 ? -0.008 : band === 3 ? 0.026 : 0.0;

  // Soft elliptical cobalt-violet backlight glow behind turbofan center
  const dx = (rx - 242) / 215;
  const dy = (ry - 182) / 145;
  const halo = exp(-(dx * dx + dy * dy) * 2.25);

  // Resolution-independent anti-aliased drafting grid (minor 12 ref-px, major 48 ref-px)
  const pxW = Math.max(0.45, 0.85 / invS);
  const gxMin = Math.abs(fract(rx / 12.0 + 0.5) - 0.5) * 12.0;
  const gyMin = Math.abs(fract(ry / 12.0 + 0.5) - 0.5) * 12.0;
  const gMin = Math.max(1.0 - sstep(0.0, pxW * 1.15, gxMin), 1.0 - sstep(0.0, pxW * 1.15, gyMin));

  const gxMaj = Math.abs(fract(rx / 48.0 + 0.5) - 0.5) * 48.0;
  const gyMaj = Math.abs(fract(ry / 48.0 + 0.5) - 0.5) * 48.0;
  const gMaj = Math.max(1.0 - sstep(0.0, pxW * 1.25, gxMaj), 1.0 - sstep(0.0, pxW * 1.25, gyMaj));

  // Precision "+" registration ticks at major 48 ref-px intersections
  const crossH = (1.0 - sstep(0.0, pxW * 1.2, gyMaj)) * (1.0 - sstep(2.2, 3.0, gxMaj));
  const crossV = (1.0 - sstep(0.0, pxW * 1.2, gxMaj)) * (1.0 - sstep(2.2, 3.0, gyMaj));
  const crossTick = Math.max(crossH, crossV);

  const edgeFade = 0.55 + 0.45 * halo;
  const gridAlpha = (gMaj * 0.14 + gMin * 0.042 + crossTick * 0.12) * edgeFade;

  outRgb[o] = Math.max(0, COL_BG[0] + bTintR + COL_NAVY[0] * 0.34 * halo + COL_VIOLET[0] * 0.055 * halo + COL_CYAN[0] * gridAlpha);
  outRgb[o + 1] = Math.max(0, COL_BG[1] + bTintG + COL_NAVY[1] * 0.34 * halo + COL_VIOLET[1] * 0.055 * halo + COL_CYAN[1] * gridAlpha);
  outRgb[o + 2] = Math.max(0, COL_BG[2] + bTintB + COL_NAVY[2] * 0.42 * halo + COL_VIOLET[2] * 0.085 * halo + COL_CYAN[2] * gridAlpha);
}

// Fast O(W*H) sliding-window separable 3-pass Gaussian-approximating box blur
function separableBoxBlur3(buf: Float32Array, W: number, H: number, radius: number): void {
  const r = Math.max(1, Math.round(radius));
  const diam = 2 * r + 1;
  const invD = 1.0 / diam;
  const tmp = new Float32Array(buf.length);

  for (let pass = 0; pass < 3; pass++) {
    // Horizontal pass: buf -> tmp
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -r; k <= r; k++) {
        const cx = cl(k, 0, W - 1);
        const o = (row + cx) * 3;
        sr += buf[o]; sg += buf[o + 1]; sb += buf[o + 2];
      }
      for (let x = 0; x < W; x++) {
        const dst = (row + x) * 3;
        tmp[dst] = sr * invD;
        tmp[dst + 1] = sg * invD;
        tmp[dst + 2] = sb * invD;
        const addX = Math.min(W - 1, x + r + 1);
        const remX = Math.max(0, x - r);
        const oAdd = (row + addX) * 3;
        const oRem = (row + remX) * 3;
        sr += buf[oAdd] - buf[oRem];
        sg += buf[oAdd + 1] - buf[oRem + 1];
        sb += buf[oAdd + 2] - buf[oRem + 2];
      }
    }
    // Vertical pass: tmp -> buf
    for (let x = 0; x < W; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -r; k <= r; k++) {
        const cy = cl(k, 0, H - 1);
        const o = (cy * W + x) * 3;
        sr += tmp[o]; sg += tmp[o + 1]; sb += tmp[o + 2];
      }
      for (let y = 0; y < H; y++) {
        const dst = (y * W + x) * 3;
        buf[dst] = sr * invD;
        buf[dst + 1] = sg * invD;
        buf[dst + 2] = sb * invD;
        const addY = Math.min(H - 1, y + r + 1);
        const remY = Math.max(0, y - r);
        const oAdd = (addY * W + x) * 3;
        const oRem = (remY * W + x) * 3;
        sr += tmp[oAdd] - tmp[oRem];
        sg += tmp[oAdd + 1] - tmp[oRem + 1];
        sb += tmp[oAdd + 2] - tmp[oRem + 2];
      }
    }
  }
}

// ============================================================================
// 5. CRISP 5x7 TECHNICAL DRAFTING BITMAP FONT & ANTI-ALIASED OVERLAY PRIMITIVES
// ============================================================================
const FONT_5X7: Record<string, readonly number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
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
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  '3': [0x0e, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ':': [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
};

// ============================================================================
// 6. GLASS-BOX 4-STAGE PASS PEEL RENDERER (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const N = W * H;
  const out = new Uint8Array(N * 4);
  const hit = makeTraceHit();
  const audioHot = cl01((opts.audioEnergy?.subBass ?? 0) * 0.5 + (opts.audioEnergy?.body ?? 0) * 0.5);
  const audioOptic = cl01(opts.audioEnergy?.transient ?? 0);

  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  const invZ = isGeom ? new Float32Array(N) : null;
  const clayBuf = isGeom ? new Float32Array(N) : null;
  const idBuf = isGeom ? new Uint8Array(N) : null;
  const gNx = isGeom ? new Float32Array(N) : null;
  const gNy = isGeom ? new Float32Array(N) : null;
  const gNz = isGeom ? new Float32Array(N) : null;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const idx = py * W + px;
      const o4 = idx * 4;

      traceRay(rx, ry, hit, isBase, audioHot, audioOptic);
      if (!hit.hit) {
        if (isBase || isNorm) {
          out[o4] = 6; out[o4 + 1] = 9; out[o4 + 2] = 18; out[o4 + 3] = 255;
        } else {
          invZ![idx] = 0; clayBuf![idx] = 0.03; idBuf![idx] = 0;
          gNx![idx] = 0; gNy![idx] = 0; gNz![idx] = 1;
        }
        continue;
      }

      if (isBase) {
        out[o4] = cl(Math.round(cl01(hit.baseR) * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(cl01(hit.baseG) * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(cl01(hit.baseB) * 255), 0, 255);
        out[o4 + 3] = 255;
      } else if (isNorm) {
        const aoMod = 0.84 + 0.16 * hit.ao;
        const r = ((hit.csx * 0.5 + 0.5) * 235 + 20) * aoMod;
        const g = ((hit.csy * 0.5 + 0.5) * 235 + 20) * aoMod;
        const b = ((hit.csz * 0.5 + 0.5) * 255) * aoMod;
        out[o4] = cl(Math.round(r), 0, 255);
        out[o4 + 1] = cl(Math.round(g), 0, 255);
        out[o4 + 2] = cl(Math.round(b), 0, 255);
        out[o4 + 3] = 255;
      } else {
        invZ![idx] = 1.0 / Math.max(1.0, hit.t);
        clayBuf![idx] = hit.clay;
        idBuf![idx] = hit.id;
        gNx![idx] = hit.csx;
        gNy![idx] = hit.csy;
        gNz![idx] = hit.csz;
      }
    }
  }

  if (isGeom) {
    const at = (arr: Float32Array, x: number, y: number): number => arr[cl(y, 0, H - 1) * W + cl(x, 0, W - 1)];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        let sxx = 0;
        let syy = 0;
        const acc = (arr: Float32Array, wgt: number): void => {
          const gx = (at(arr, x + 1, y - 1) + 2 * at(arr, x + 1, y) + at(arr, x + 1, y + 1)
            - at(arr, x - 1, y - 1) - 2 * at(arr, x - 1, y) - at(arr, x - 1, y + 1)) * wgt;
          const gy = (at(arr, x - 1, y + 1) + 2 * at(arr, x, y + 1) + at(arr, x + 1, y + 1)
            - at(arr, x - 1, y - 1) - 2 * at(arr, x, y - 1) - at(arr, x + 1, y - 1)) * wgt;
          sxx += gx * gx;
          syy += gy * gy;
        };
        acc(invZ!, 22.0);
        acc(gNx!, 0.75);
        acc(gNy!, 0.75);
        acc(gNz!, 0.75);
        const id0 = idBuf![idx];
        const idDiff =
          (x > 0 && idBuf![idx - 1] !== id0) ||
          (x < W - 1 && idBuf![idx + 1] !== id0) ||
          (y > 0 && idBuf![idx - W] !== id0) ||
          (y < H - 1 && idBuf![idx + W] !== id0)
            ? 1.0
            : 0.0;
        const edge = Math.max(sstep(0.95, 2.5, Math.sqrt(sxx + syy)), idDiff * 0.72);
        const c = clayBuf![idx];
        const edgeCol = id0 === P_CUT || id0 === P_TURB || id0 === P_HOT ? COL_ROSE : COL_CYAN;
        const br = mix(8, 224, c);
        const bg = mix(12, 234, c);
        const bb = mix(22, 248, c);
        const o4 = idx * 4;
        out[o4] = cl(Math.round(mix(br, edgeCol[0] * 255, edge * 0.72)), 0, 255);
        out[o4 + 1] = cl(Math.round(mix(bg, edgeCol[1] * 255, edge * 0.72)), 0, 255);
        out[o4 + 2] = cl(Math.round(mix(bb, edgeCol[2] * 255, edge * 0.72)), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  return out;
}

// ============================================================================
// 7. FULL 4-PASS TECHNICAL X-RAY PRINT RENDERER
// ============================================================================
function renderC15(W = REF_W, H = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const audioHot = cl01(subBass * 0.55 + bodyEnergy * 0.45);
  const audioOptic = cl01(transient * 0.75 + bodyEnergy * 0.25);

  const view: ShowcaseView = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1.0 / view.s;
  const N = W * H;

  // ---- PASS 1: FULL G-BUFFER RAYMARCH ----
  const gid = new Uint8Array(N);
  const dep = new Float32Array(N);
  const ncs = new Float32Array(N * 3);
  const pa = new Float32Array(N);
  const pth = new Float32Array(N);
  const alb = new Float32Array(N * 3);
  const emi = new Float32Array(N * 3);
  const rimv = new Float32Array(N);
  const aov = new Float32Array(N);
  const hit = makeTraceHit();

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const i = py * W + px;
      const band = bandAtRef(rx, ry);
      traceRay(rx, ry, hit, band === 0, audioHot, audioOptic);
      if (!hit.hit) continue;
      const o = i * 3;
      gid[i] = hit.id;
      dep[i] = hit.t;
      pa[i] = hit.la;
      pth[i] = hit.th;
      ncs[o] = hit.csx;
      ncs[o + 1] = hit.csy;
      ncs[o + 2] = hit.csz;
      alb[o] = hit.baseR;
      alb[o + 1] = hit.baseG;
      alb[o + 2] = hit.baseB;
      emi[o] = hit.emiR;
      emi[o + 1] = hit.emiG;
      emi[o + 2] = hit.emiB;
      rimv[i] = hit.rim;
      aov[i] = hit.ao;
    }
  }

  // ---- PASS 1B: TWO-SCALE PHYSICAL BLOOM (EMISSION + X-RAY RIM GLOW) ----
  const blmTight = new Float32Array(N * 3);
  const blmWide = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const o = i * 3;
    const id = gid[i];
    const r3 = id ? powPos(rimv[i], 2.8) : 0;
    const er = emi[o] + r3 * COL_CYAN[0] * 0.42;
    const eg = emi[o + 1] + r3 * COL_CYAN[1] * 0.58;
    const eb = emi[o + 2] + r3 * COL_CYAN[2] * 0.85;
    blmTight[o] = er;
    blmTight[o + 1] = eg;
    blmTight[o + 2] = eb;
    blmWide[o] = er * 0.65;
    blmWide[o + 1] = eg * 0.65;
    blmWide[o + 2] = eb * 0.65;
  }
  separableBoxBlur3(blmTight, W, H, Math.max(2, Math.round(3.2 * invS)));
  separableBoxBlur3(blmWide, W, H, Math.max(5, Math.round(9.5 * invS)));

  // ---- PASS 2: RESOLVE THE FOUR DIAGONAL G-BUFFER BANDS ----
  const img = new Float32Array(N * 3);
  const edgeFlags = new Uint8Array(N); // mark silhouette/part/seam pixels for selective 2x2 AA

  // Helper to resolve one shading sample given G-buffer quantities & screen/ref position
  const resolveBandSample = (
    rx: number,
    ry: number,
    band: number,
    id: number,
    csx: number,
    csy: number,
    csz: number,
    ao: number,
    rim: number,
    la: number,
    th: number,
    br: number,
    bg: number,
    bb: number,
    er: number,
    eg: number,
    eb: number,
    silMask: number,
    creaseMask: number,
    isoWire: number,
    pidOutline: number,
    blmR: number,
    blmG: number,
    blmB: number,
    outBuf: Float32Array,
    o: number,
  ): void => {
    sampleDraftingBg(rx, ry, band, invS, outBuf, o);
    if (band === 2) {
      outBuf[o] += blmR * 0.72;
      outBuf[o + 1] += blmG * 0.72;
      outBuf[o + 2] += blmB * 0.72;
    } else if (band === 0) {
      // Subtle emission bloom bleed on combustor/borescope in P0 Base Tone
      outBuf[o] += blmR * 0.16;
      outBuf[o + 1] += blmG * 0.16;
      outBuf[o + 2] += blmB * 0.16;
    }

    if (id !== P_VOID) {
      if (band === 0) {
        // P0 BASE.TONE: Physically-inspired studio shading + crisp local emission bloom
        outBuf[o] = br + blmR * 0.18;
        outBuf[o + 1] = bg + blmG * 0.18;
        outBuf[o + 2] = bb + blmB * 0.18;
      } else if (band === 1) {
        // P1 NORMAL.CS: Precision camera-space RGB normal map with subtle cavity grounding
        const aoMod = 0.88 + 0.12 * ao;
        outBuf[o] = (((csx * 0.5 + 0.5) * 235 + 20) / 255) * aoMod;
        outBuf[o + 1] = (((csy * 0.5 + 0.5) * 235 + 20) / 255) * aoMod;
        outBuf[o + 2] = (((csz * 0.5 + 0.5) * 255) / 255) * aoMod;
      } else if (band === 2) {
        // P2 RIM.WIRE: Translucent holographic X-ray cyan-to-violet rim + analytic iso-wireframe + heat emission
        const vGrad = cl01((ry - 48) / 255);
        const rcR = mix(COL_CYAN[0], COL_VIOLET[0], vGrad);
        const rcG = mix(COL_CYAN[1], COL_VIOLET[1], vGrad);
        const rcB = mix(COL_CYAN[2], COL_VIOLET[2], vGrad);
        const fRim = powPos(rim, 2.2) * 1.15;
        const bodyGlow = 0.04 + 0.11 * cl01(csz) * ao;
        let r = COL_BG[0] + COL_NAVY[0] * bodyGlow * 2.2 + rcR * fRim + er * 0.92 + blmR * 0.48;
        let g = COL_BG[1] + COL_NAVY[1] * bodyGlow * 2.4 + rcG * fRim + eg * 0.92 + blmG * 0.48;
        let b = COL_BG[2] + COL_NAVY[2] * bodyGlow * 2.8 + rcB * fRim + eb * 0.92 + blmB * 0.48;
        // Analytic iso-wireframe curves (suppressed on hot core so dilution ports glow cleanly)
        const wireW = id === P_HOT ? 0.0 : isoWire * 0.66;
        if (wireW > 0.001) {
          r = mix(r, mix(COL_CYAN[0], COL_VIOLET[0], vGrad * 0.45), wireW);
          g = mix(g, mix(COL_CYAN[1], COL_VIOLET[1], vGrad * 0.45), wireW);
          b = mix(b, mix(COL_CYAN[2], COL_VIOLET[2], vGrad * 0.45), wireW);
        }
        // Subtle structural creases + razor-crisp luminous ice-cyan silhouette edge
        const edgeHi = Math.max(silMask * 0.92, creaseMask * 0.58);
        if (edgeHi > 0.001) {
          const isHotPart = id === P_HOT || id === P_TURB || id === P_CUT;
          const eR = isHotPart ? mix(COL_ICE[0], COL_ROSE[0], 0.45) : COL_ICE[0];
          const eG = isHotPart ? mix(COL_ICE[1], COL_ROSE[1], 0.45) : COL_ICE[1];
          const eB = isHotPart ? mix(COL_ICE[2], COL_ROSE[2], 0.45) : COL_ICE[2];
          r = mix(r, eR, edgeHi);
          g = mix(g, eG, edgeHi);
          b = mix(b, eB, edgeHi);
        }
        outBuf[o] = r;
        outBuf[o + 1] = g;
        outBuf[o + 2] = b;
      } else {
        // P3 PART.ID: Crisp flat/hatched segmentation masks with subtle depth cue & #060912 ink outlines
        const pc = PID_COL[id];
        // Scale-locked architectural hatching in reference space (gentle 0.84 ratio so zero bleed!)
        let hatch = 1.0;
        if (id === P_CUT) {
          const h = Math.abs(fract((rx + ry) / 5.5) - 0.5);
          hatch = mix(0.66, 1.0, sstep(0.16, 0.28, h));
        } else if (id === P_FIN || id === P_NOZ || id === P_CORE || id === P_PYL) {
          const dir = (id & 1) ? (rx + ry) : (rx - ry);
          const h = Math.abs(fract(dir / 6.5) - 0.5);
          hatch = mix(0.84, 1.0, sstep(0.14, 0.26, h));
        }
        const lit = (0.78 + 0.22 * cl01(csz)) * (0.88 + 0.12 * ao);
        outBuf[o] = pc[0] * hatch * lit;
        outBuf[o + 1] = pc[1] * hatch * lit;
        outBuf[o + 2] = pc[2] * hatch * lit;
      }
    }

    // Crisp dark ink outline between Part-ID segments in Band 3
    if (band === 3 && pidOutline > 0.001) {
      outBuf[o] = mix(outBuf[o], COL_BG[0], pidOutline);
      outBuf[o + 1] = mix(outBuf[o + 1], COL_BG[1], pidOutline);
      outBuf[o + 2] = mix(outBuf[o + 2], COL_BG[2], pidOutline);
    }
  };

  // First pass: resolve every pixel and flag discontinuities for selective 2x2 SSAA
  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    for (let x = 0; x < W; x++) {
      const rx = view.ox + (x + 0.5) * view.s;
      const i = y * W + x;
      const o = i * 3;
      const band = bandAtRef(rx, ry);
      const id = gid[i];

      // Neighbor structural checks (silhouette, depth jump, normal crease, part-ID edge)
      let sil = 0;
      let crease = 0;
      let pidOut = 0;
      let isoWire = 0;
      let needsAA = 0;

      if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
        const idL = gid[i - 1];
        const idR = gid[i + 1];
        const idU = gid[i - W];
        const idD = gid[i + W];
        const idChange = (idL !== id ? 1 : 0) + (idR !== id ? 1 : 0) + (idU !== id ? 1 : 0) + (idD !== id ? 1 : 0);

        if (idChange > 0) {
          needsAA = 1;
          pidOut = idChange >= 2 ? 0.94 : 0.80;
        }

        if (id !== P_VOID) {
          const d0 = dep[i];
          const dJump =
            (idL === P_VOID || Math.abs(dep[i - 1] - d0) > 0.065) ||
            (idR === P_VOID || Math.abs(dep[i + 1] - d0) > 0.065) ||
            (idU === P_VOID || Math.abs(dep[i - W] - d0) > 0.065) ||
            (idD === P_VOID || Math.abs(dep[i + W] - d0) > 0.065);
          if (dJump || idChange > 0) {
            sil = dJump ? 1.0 : 0.65;
            needsAA = 1;
            if (dJump && band === 3) pidOut = Math.max(pidOut, 0.78);
          }

          // Smooth normal-dot crease detector for machined edges (bevels, flanges, cooling fin crowns)
          const n0x = ncs[o];
          const n0y = ncs[o + 1];
          const n0z = ncs[o + 2];
          let minDot = 1.0;
          if (idR === id) minDot = Math.min(minDot, n0x * ncs[o + 3] + n0y * ncs[o + 4] + n0z * ncs[o + 5]);
          if (idD === id) {
            const od = (i + W) * 3;
            minDot = Math.min(minDot, n0x * ncs[od] + n0y * ncs[od + 1] + n0z * ncs[od + 2]);
          }
          if (minDot < 0.72) {
            crease = sstep(0.72, 0.25, minDot);
            if (minDot < 0.55) needsAA = 1;
          }

          // Analytic continuous parametric iso-wireframe for P2 RIM.WIRE!
          // Uses screen-space derivative clamp so fine compressor/turbine blades stay razor-clean (never static soup!).
          if (band === 2 && id !== P_HOT) {
            const aFreq = id === P_COMP || id === P_TURB ? 9.5 : 13.0;
            const tFreq = id === P_COMP || id === P_TURB ? 18.0 : 28.0;
            const uA = pa[i] * aFreq;
            const uT = (pth[i] / TAU) * tFreq;

            const dAx = idR === id ? Math.abs((pa[i + 1] - pa[i]) * aFreq) : 0.14;
            const dAy = idD === id ? Math.abs((pa[i + W] - pa[i]) * aFreq) : 0.14;
            const fwA = Math.sqrt(dAx * dAx + dAy * dAy);

            let dT1 = idR === id ? Math.abs((pth[i + 1] - pth[i]) / TAU) : 0.01;
            if (dT1 > 0.5) dT1 = 1.0 - dT1;
            let dT2 = idD === id ? Math.abs((pth[i + W] - pth[i]) / TAU) : 0.01;
            if (dT2 > 0.5) dT2 = 1.0 - dT2;
            const fwT = Math.sqrt(dT1 * dT1 + dT2 * dT2) * tFreq;

            // Only draw iso-line when frequency is cleanly resolvable (anti-aliased fadeout above Nyquist!)
            const distA = Math.abs(fract(uA + 0.5) - 0.5);
            const distT = Math.abs(fract(uT + 0.5) - 0.5);
            const wA = Math.max(0.06, fwA * 1.15);
            const wT = Math.max(0.06, fwT * 1.15);
            const fadeA = 1.0 - sstep(0.28, 0.48, fwA);
            const fadeT = 1.0 - sstep(0.28, 0.48, fwT);
            const lineA = (1.0 - sstep(0.0, wA, distA)) * fadeA;
            const lineT = (1.0 - sstep(0.0, wT, distT)) * fadeT;
            isoWire = Math.max(lineA, lineT * 0.85);
          }
        }
      }

      // Also mark pixels straddling a diagonal band seam for crisp subpixel wipe anti-aliasing
      for (let k = 1; k < 4; k++) {
        if (Math.abs(rx - bandRefX(k, ry)) < 1.35 * view.s) needsAA = 1;
      }
      // Always supersample spinner swirl edge & intake warning stripe for razor typography/stripes
      if (id === P_SPIN || id === P_LENS || (id === P_NAC && Math.abs(pa[i] + 1.275) < 0.03)) {
        needsAA = 1;
      }
      edgeFlags[i] = needsAA;

      const blmR = blmTight[o] * 0.72 + blmWide[o] * 0.45;
      const blmG = blmTight[o + 1] * 0.72 + blmWide[o + 1] * 0.45;
      const blmB = blmTight[o + 2] * 0.72 + blmWide[o + 2] * 0.45;

      resolveBandSample(
        rx, ry, band, id,
        ncs[o], ncs[o + 1], ncs[o + 2],
        aov[i], rimv[i], pa[i], pth[i],
        alb[o], alb[o + 1], alb[o + 2],
        emi[o], emi[o + 1], emi[o + 2],
        sil, crease, isoWire, pidOut,
        blmR, blmG, blmB,
        img, o,
      );
    }
  }

  // ---- PASS 2B: SELECTIVE 2x2 SUPERSAMPLED EDGE ANTI-ALIASING ----
  // Eliminates staircases along silhouettes, fan/compressor/chevron blades, CSG cuts & wipe seams!
  const subRgb = new Float32Array(3);
  const SUB_OFF = [-0.25, 0.25] as const;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!edgeFlags[i]) continue;
      const o = i * 3;
      const blmR = blmTight[o] * 0.72 + blmWide[o] * 0.45;
      const blmG = blmTight[o + 1] * 0.72 + blmWide[o + 1] * 0.45;
      const blmB = blmTight[o + 2] * 0.72 + blmWide[o + 2] * 0.45;

      let accR = 0;
      let accG = 0;
      let accB = 0;
      // Preserve existing crisp wire/outline signals from primary pass at half weight on edge pixels
      const idCenter = gid[i];
      const idDiffCenter =
        gid[i - 1] !== idCenter || gid[i + 1] !== idCenter || gid[i - W] !== idCenter || gid[i + W] !== idCenter;
      const silCenter = idCenter !== P_VOID && (
        gid[i - 1] === P_VOID || gid[i + 1] === P_VOID || gid[i - W] === P_VOID || gid[i + W] === P_VOID ||
        Math.abs(dep[i - 1] - dep[i]) > 0.065 || Math.abs(dep[i + 1] - dep[i]) > 0.065 ||
        Math.abs(dep[i - W] - dep[i]) > 0.065 || Math.abs(dep[i + W] - dep[i]) > 0.065
      );

      for (let sy = 0; sy < 2; sy++) {
        const ry = view.oy + (y + 0.5 + SUB_OFF[sy]) * view.s;
        for (let sx = 0; sx < 2; sx++) {
          const rx = view.ox + (x + 0.5 + SUB_OFF[sx]) * view.s;
          const b = bandAtRef(rx, ry);
          traceRay(rx, ry, hit, b === 0, audioHot, audioOptic);
          const subPidOut = b === 3 && idDiffCenter && hit.id === idCenter ? 0.65 : 0.0;
          const subSil = b === 2 && silCenter && hit.hit ? 0.78 : 0.0;
          resolveBandSample(
            rx, ry, b, hit.hit ? hit.id : P_VOID,
            hit.csx, hit.csy, hit.csz,
            hit.ao, hit.rim, hit.la, hit.th,
            hit.baseR, hit.baseG, hit.baseB,
            hit.emiR, hit.emiG, hit.emiB,
            subSil, 0, 0, subPidOut,
            blmR, blmG, blmB,
            subRgb, 0,
          );
          accR += subRgb[0];
          accG += subRgb[1];
          accB += subRgb[2];
        }
      }
      img[o] = accR * 0.25;
      img[o + 1] = accG * 0.25;
      img[o + 2] = accB * 0.25;
    }
  }

  // ---- PASS 3: RESOLUTION-INDEPENDENT OVERLAYS (SEPARATORS, CALLOUTS, GIZMO & HUD) ----
  const blendPx = (px: number, py: number, col: C3, a: number): void => {
    if (px < 0 || py < 0 || px >= W || py >= H || a <= 0.001) return;
    const al = cl01(a);
    const o = (py * W + px) * 3;
    img[o] = mix(img[o], col[0], al);
    img[o + 1] = mix(img[o + 1], col[1], al);
    img[o + 2] = mix(img[o + 2], col[2], al);
  };

  const addPx = (px: number, py: number, col: C3, a: number): void => {
    if (px < 0 || py < 0 || px >= W || py >= H || a <= 0.001) return;
    const o = (py * W + px) * 3;
    img[o] += col[0] * a;
    img[o + 1] += col[1] * a;
    img[o + 2] += col[2] * a;
  };

  const refToPxX = (rx: number): number => (rx - view.ox) * invS - 0.5;
  const refToPxY = (ry: number): number => (ry - view.oy) * invS - 0.5;

  // Anti-aliased reference-space filled rectangle with subpixel area coverage (zero stroke dropouts!)
  const fillRefRect = (rx0: number, ry0: number, rw: number, rh: number, col: C3, a: number): void => {
    const x0 = Math.max(0, Math.floor(refToPxX(rx0)));
    const y0 = Math.max(0, Math.floor(refToPxY(ry0)));
    const x1 = Math.min(W - 1, Math.ceil(refToPxX(rx0 + rw)));
    const y1 = Math.min(H - 1, Math.ceil(refToPxY(ry0 + rh)));
    const halfS = view.s * 0.5;
    const invS2 = 1.0 / (view.s * view.s);
    for (let y = y0; y <= y1; y++) {
      const py0 = view.oy + y * view.s;
      const py1 = py0 + view.s;
      const oy = Math.min(ry0 + rh, py1) - Math.max(ry0, py0);
      if (oy <= 0) continue;
      for (let x = x0; x <= x1; x++) {
        const px0 = view.ox + x * view.s;
        const px1 = px0 + view.s;
        const ox = Math.min(rx0 + rw, px1) - Math.max(rx0, px0);
        if (ox <= 0) continue;
        const cov = cl01((ox * oy) * invS2);
        if (cov > 0.01) blendPx(x, y, col, a * cov);
      }
    }
    void halfS;
  };

  // Anti-aliased reference-space line segment with controllable thickness (in ref-px)
  const drawRefLine = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    col: C3,
    alpha: number,
    widthRef = 0.85,
    dashRef = 0,
  ): void => {
    const pad = widthRef + 2.0 * view.s;
    const x0 = Math.max(0, Math.floor(refToPxX(Math.min(ax, bx) - pad)));
    const x1 = Math.min(W - 1, Math.ceil(refToPxX(Math.max(ax, bx) + pad)));
    const y0 = Math.max(0, Math.floor(refToPxY(Math.min(ay, by) - pad)));
    const y1 = Math.min(H - 1, Math.ceil(refToPxY(Math.max(ay, by) + pad)));
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(lenSq) || 1;
    const halfW = Math.max(widthRef * 0.5, view.s * 0.45);
    const aa = Math.max(0.45, view.s * 0.85);

    for (let y = y0; y <= y1; y++) {
      const ry = view.oy + (y + 0.5) * view.s;
      for (let x = x0; x <= x1; x++) {
        const rx = view.ox + (x + 0.5) * view.s;
        const t = lenSq > 1e-6 ? cl01(((rx - ax) * dx + (ry - ay) * dy) / lenSq) : 0;
        if (dashRef > 0) {
          const along = t * segLen;
          if (fract(along / dashRef) > 0.52) continue;
        }
        const cx = ax + dx * t;
        const cy = ay + dy * t;
        const d = len2(rx - cx, ry - cy);
        const cov = 1.0 - sstep(halfW - aa * 0.5, halfW + aa * 0.5, d);
        if (cov > 0.002) blendPx(x, y, col, alpha * cov);
      }
    }
  };

  // Anti-aliased reference-space circle ring + center reticle dot
  const drawRefRing = (cx: number, cy: number, rad: number, col: C3, alpha: number, thickRef = 0.9): void => {
    const pad = rad + thickRef + 2.0 * view.s;
    const x0 = Math.max(0, Math.floor(refToPxX(cx - pad)));
    const x1 = Math.min(W - 1, Math.ceil(refToPxX(cx + pad)));
    const y0 = Math.max(0, Math.floor(refToPxY(cy - pad)));
    const y1 = Math.min(H - 1, Math.ceil(refToPxY(cy + pad)));
    const halfT = Math.max(thickRef * 0.5, view.s * 0.42);
    const aa = Math.max(0.42, view.s * 0.8);
    for (let y = y0; y <= y1; y++) {
      const ry = view.oy + (y + 0.5) * view.s;
      for (let x = x0; x <= x1; x++) {
        const rx = view.ox + (x + 0.5) * view.s;
        const d = Math.abs(len2(rx - cx, ry - cy) - rad);
        const cov = 1.0 - sstep(halfT - aa * 0.5, halfT + aa * 0.5, d);
        if (cov > 0.002) blendPx(x, y, col, alpha * cov);
      }
    }
  };

  const drawRefDisk = (cx: number, cy: number, rad: number, col: C3, alpha: number): void => {
    const pad = rad + 2.0 * view.s;
    const x0 = Math.max(0, Math.floor(refToPxX(cx - pad)));
    const x1 = Math.min(W - 1, Math.ceil(refToPxX(cx + pad)));
    const y0 = Math.max(0, Math.floor(refToPxY(cy - pad)));
    const y1 = Math.min(H - 1, Math.ceil(refToPxY(cy + pad)));
    const aa = Math.max(0.4, view.s * 0.75);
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

  // Crisp scaled 5x7 technical drafting text in reference space (minimum stroke >= 1.0 ref-px for zero dropout)
  const drawRefText = (s: string, rx0: number, ry0: number, col: C3, scaleRef = 1.0, alpha = 1.0): void => {
    let cx = rx0;
    const cell = scaleRef;
    const stroke = Math.max(cell, 1.0);
    for (let idx = 0; idx < s.length; idx++) {
      const ch = s[idx].toUpperCase();
      const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        if (!bits) continue;
        for (let colBit = 0; colBit < 5; colBit++) {
          if ((bits >> (4 - colBit)) & 1) {
            fillRefRect(cx + colBit * cell, ry0 + row * cell, stroke, stroke, col, alpha);
          }
        }
      }
      cx += 6 * cell;
    }
  };

  const textWidthRef = (s: string, scaleRef = 1.0): number => Math.max(0, s.length * 6 - 1) * scaleRef;

  // ---- PASS 3A: FOUR DIAGONAL WIPE SEPARATORS (ALWAYS VISIBLE — CORE IDENTITY OF C15) ----
  // Subpixel anti-aliased glowing laser-drafting scanlines with ruler ticks & vernier chevrons
  const sepGlowGain = 1.0 + 0.22 * transient;
  for (let k = 1; k < 4; k++) {
    for (let py = 0; py < H; py++) {
      const ry = view.oy + (py + 0.5) * view.s;
      const sepRx = bandRefX(k, ry);
      const sepPx = refToPxX(sepRx);
      const xMin = Math.max(0, Math.floor(sepPx - 6 * invS));
      const xMax = Math.min(W - 1, Math.ceil(sepPx + 8 * invS));
      for (let px = xMin; px <= xMax; px++) {
        const rx = view.ox + (px + 0.5) * view.s;
        const dRef = rx - sepRx;
        const ad = Math.abs(dRef);
        // Razor-crisp bright white core + optical cyan bloom sheath
        const core = exp(-(ad * ad) / (0.62 * 0.62)) * 0.96;
        const halo = exp(-(ad * ad) / (2.6 * 2.6)) * 0.30 * sepGlowGain;
        if (core > 0.01) blendPx(px, py, COL_WHITE, core);
        if (halo > 0.005) addPx(px, py, COL_CYAN, halo);
        // Delicate dashed parallel echo hairline 4.5 ref-px right of separator
        const dEcho = Math.abs(dRef - 4.5);
        if (dEcho < 0.7 && fract(ry / 8.0) < 0.45) {
          blendPx(px, py, COL_CYAN, 0.34 * (1.0 - dEcho / 0.7));
        }
      }
    }

    // Precision ruler ticks every 16 ref-px (major every 64 ref-px) + vernier scan chevron
    const ryStart = Math.floor((view.oy - 24) / 16) * 16;
    const ryEnd = view.oy + H * view.s + 24;
    for (let ty = ryStart; ty <= ryEnd; ty += 16) {
      const sx = bandRefX(k, ty);
      const isMajor = ((Math.round(ty / 16) % 4) + 4) % 4 === 0;
      const tickLen = isMajor ? 5.5 : 3.0;
      drawRefLine(sx - tickLen, ty, sx - 1.2, ty, isMajor ? COL_WHITE : COL_CYAN, isMajor ? 0.90 : 0.72, 0.8);
    }
    // Travelling vernier cursor notch on each diagonal band separator
    const notchYs = [72 + k * 28, 224 + k * 22];
    for (const ny of notchYs) {
      const sx = bandRefX(k, ny);
      drawRefLine(sx + 1.5, ny - 3.5, sx + 5.8, ny, COL_WHITE, 0.92, 0.95);
      drawRefLine(sx + 5.8, ny, sx + 1.5, ny + 3.5, COL_WHITE, 0.92, 0.95);
    }
  }

  // ---- PASS 3B: ZERO-COLLISION PROJECTED 3D LEADER CALLOUTS, N.CS GIZMO & HUD ----
  if (showHud) {
    const projectLocal = (p: V3): [number, number] => projectRef(toWorld(p));
    const azLocal = (a: number, rad: number, th: number): V3 => [a, rad * cos(th), rad * sin(th)];

    interface CalloutSpec {
      readonly anchor: V3;
      readonly lx: number;
      readonly ly: number;
      readonly side: 'left' | 'right' | 'top' | 'bottom';
      readonly title: string;
      readonly data: string;
      readonly pid: number;
    }

    // Carefully orchestrated 10 aerospace teardown callouts:
    // Ordered monotonically around the perimeter so ZERO leader lines cross, ZERO boxes touch the engine,
    // and ZERO diagonal wipe separators cut behind any callout card!
    const callouts: readonly CalloutSpec[] = [
      // Top perimeter (cleanly clear of all three diagonal wipe separators!)
      { anchor: [-0.74, 1.03, -0.05], lx: 14, ly: 28, side: 'left', title: 'BORESCOPE', data: 'ID16 F/1.4 LENS', pid: P_LENS },
      { anchor: azLocal(-0.42, 0.34, -1.15), lx: 222, ly: 28, side: 'top', title: 'HPC STG1-8', data: 'ID09 PR 23:1', pid: P_COMP },
      // Left margin column (strictly top -> bottom matching projected anchor Y)
      { anchor: azLocal(-1.46, 0.96, -0.58), lx: 14, ly: 96, side: 'left', title: 'INTAKE.LIP', data: 'ID02 D 1.89M', pid: P_LIP },
      { anchor: azLocal(-1.18, 0.56, 0.42), lx: 14, ly: 162, side: 'left', title: 'FAN.BLADE', data: 'ID04 18X SWEPT', pid: P_FAN },
      { anchor: azLocal(-1.50, 0.14, -1.70), lx: 14, ly: 228, side: 'left', title: 'SPINNER', data: 'ID03 SWIRL', pid: P_SPIN },
      // Bottom perimeter (pointing cleanly UP to lower double-wall CSG cut face!)
      { anchor: azLocal(-0.52, 0.94, -2.26), lx: 118, ly: 311, side: 'bottom', title: 'SECTION A-A', data: 'ID17 CSG 122D', pid: P_CUT },
      // Right margin column (strictly top -> bottom matching projected anchor Y)
      { anchor: azLocal(0.20, 0.36, -0.95), lx: 386, ly: 66, side: 'right', title: 'COMBUSTOR', data: 'ID11 16 DIL', pid: P_HOT },
      { anchor: azLocal(0.48, 0.34, -1.28), lx: 386, ly: 132, side: 'right', title: 'HPT.BLADE', data: 'ID12 1840 K', pid: P_TURB },
      { anchor: azLocal(0.88, coreOuterR(0.88) + 0.068, -1.42), lx: 386, ly: 198, side: 'right', title: 'COOL.FIN', data: 'ID07 9X BVL45', pid: P_FIN },
      { anchor: azLocal(1.44, 0.32, -1.68), lx: 386, ly: 264, side: 'right', title: 'NOZ.CHEVRON', data: 'ID13 12 TAB', pid: P_NOZ },
    ];

    const titleScale = 1.0;
    const dataScale = 0.88;

    for (const c of callouts) {
      const [ax, ay] = projectLocal(c.anchor);
      const tW = textWidthRef(c.title, titleScale);
      const dW = textWidthRef(c.data, dataScale);
      const boxW = Math.max(tW, dW) + 9;
      const boxH = 20.0;

      // Compute clean 45-degree chamfered knee routing that never crosses neighbors
      let ex: number;
      let ey: number;
      let kx: number;
      let ky: number;
      if (c.side === 'left') {
        ex = c.lx + boxW + 2;
        ey = c.ly + 6;
        const dy = ay - ey;
        kx = cl(ax - Math.abs(dy), ex + 6, Math.max(ex + 6, ax - 4));
        ky = ey;
      } else if (c.side === 'right') {
        ex = c.lx - 4;
        ey = c.ly + 6;
        const dy = ay - ey;
        kx = cl(ax + Math.abs(dy), Math.min(ex - 6, ax + 4), ex - 6);
        ky = ey;
      } else if (c.side === 'top') {
        // Top drop-down leader
        ex = c.lx + boxW * 0.5;
        ey = c.ly + boxH + 1;
        const dx = ax - ex;
        kx = ex;
        ky = cl(ay - Math.abs(dx), ey + 5, Math.max(ey + 5, ay - 5));
      } else {
        // Bottom rise-up leader
        ex = c.lx + boxW * 0.5;
        ey = c.ly - 4;
        const dx = ax - ex;
        kx = ex;
        ky = cl(ay + Math.abs(dx), Math.min(ey - 5, ay + 5), ey - 5);
      }

      // Dark halo backing behind leader lines so they read crisply over bright P1/P3 zones
      drawRefLine(ax, ay, kx, ky, COL_BG, 0.72, 2.3);
      drawRefLine(kx, ky, ex, ey, COL_BG, 0.72, 2.3);
      drawRefLine(ax, ay, kx, ky, COL_CYAN, 0.92, 0.95);
      drawRefLine(kx, ky, ex, ey, COL_CYAN, 0.92, 0.95);

      // Precision target reticle ring + rose-magenta pinpoint dot at 3D anchor
      drawRefRing(ax, ay, 3.6, COL_BG, 0.72, 2.0);
      drawRefRing(ax, ay, 3.6, COL_WHITE, 0.94, 0.9);
      drawRefDisk(ax, ay, 1.35, COL_ROSE, 1.0);

      // Clean translucent drafting tag card with Part-ID color index bar
      fillRefRect(c.lx - 3, c.ly - 2.5, boxW + 3, boxH, COL_BG, 0.84);
      const barX = c.side === 'right' ? c.lx + boxW - 1.5 : c.lx - 3;
      fillRefRect(barX, c.ly - 2.5, 2.0, boxH, PID_COL[c.pid], 0.96);
      drawRefLine(c.lx - 3, c.ly - 2.5, c.lx + boxW, c.ly - 2.5, COL_CYAN, 0.34, 0.65);
      drawRefText(c.title, c.lx + 1, c.ly, COL_WHITE, titleScale, 0.96);
      drawRefText(c.data, c.lx + 1, c.ly + 9.5, COL_CYAN, dataScale, 0.92);
    }

    // ---- TOP HUD STRIP (ry = 0..17) ----
    fillRefRect(0, 0, REF_W, 17, COL_BG, 0.88);
    drawRefLine(0, 17, REF_W, 17, COL_CYAN, 0.52, 0.85);
    drawRefText('C15 // 4PASS-XRAY', 8, 5, COL_CYAN, 1.0, 0.96);
    drawRefText('HALCYON TF-9   SECT A-A   G-BUF 4X', 150, 5, COL_WHITE, 1.0, 0.90);
    // Canonical 5-color palette swatches on top-right
    const swatches: readonly C3[] = [COL_BG, COL_NAVY, COL_CYAN, COL_VIOLET, COL_ROSE];
    for (let k = 0; k < swatches.length; k++) {
      const sx = REF_W - 44 + k * 7.5;
      fillRefRect(sx - 0.5, 4.5, 6.2, 8.2, COL_CYAN, 0.42);
      fillRefRect(sx, 5.0, 5.2, 7.2, swatches[k], 0.98);
    }

    // ---- BOTTOM HUD STRIP (ry = 343..360): PASS LABELS CENTERED IN EACH BAND ----
    const fy = 348.5;
    fillRefRect(0, 343, REF_W, 17, COL_BG, 0.86);
    drawRefLine(0, 343, REF_W, 343, COL_CYAN, 0.52, 0.85);
    // v13/v14 canon: ALWAYS label albedo pass "BASE.TONE" (never "DIFFUSE")
    const bandLabels = ['P0 BASE.TONE', 'P1 NORMAL.CS', 'P2 RIM.WIRE', 'P3 PART.ID'] as const;
    const bandCols: readonly C3[] = [COL_WHITE, COL_CYAN, COL_VIOLET, COL_ROSE];
    for (let k = 0; k < 4; k++) {
      const xA = k === 0 ? 6 : bandRefX(k, fy);
      const xB = k === 3 ? REF_W - 6 : bandRefX(k + 1, fy);
      const wLabel = textWidthRef(bandLabels[k], 0.95);
      const lx = cl((xA + xB) * 0.5 - wLabel * 0.5, xA + 4, Math.max(xA + 4, xB - wLabel - 4));
      drawRefText(bandLabels[k], lx, fy, bandCols[k], 0.95, 0.96);
    }

    // ---- FOUR CORNER DRAFTING REGISTRATION L-BRACKETS ----
    const corners: readonly [number, number, number, number][] = [
      [5, 22, 1, 1],
      [REF_W - 5, 22, -1, 1],
      [5, 338, 1, -1],
      [REF_W - 5, 338, -1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      drawRefLine(cx, cy, cx + 13 * sx, cy, COL_CYAN, 0.88, 0.95);
      drawRefLine(cx, cy, cx, cy + 13 * sy, COL_CYAN, 0.88, 0.95);
    }

    // ---- CAMERA-SPACE NORMAL SPHERE GIZMO (N.CS) — CLEANLY DOCKED BOTTOM-LEFT ----
    const gizX = 28;
    const gizY = 314;
    const gizR = 13.5;
    // Soft dark frame card behind gizmo
    fillRefRect(10, 296, 68, 36, COL_BG, 0.78);
    drawRefLine(10, 296, 78, 296, COL_CYAN, 0.36, 0.65);
    drawRefLine(10, 332, 78, 332, COL_CYAN, 0.36, 0.65);
    const gx0 = Math.max(0, Math.floor(refToPxX(gizX - gizR - 2)));
    const gx1 = Math.min(W - 1, Math.ceil(refToPxX(gizX + gizR + 2)));
    const gy0 = Math.max(0, Math.floor(refToPxY(gizY - gizR - 2)));
    const gy1 = Math.min(H - 1, Math.ceil(refToPxY(gizY + gizR + 2)));
    for (let py = gy0; py <= gy1; py++) {
      const ry = view.oy + (py + 0.5) * view.s;
      for (let px = gx0; px <= gx1; px++) {
        const rx = view.ox + (px + 0.5) * view.s;
        const dx = (rx - gizX) / gizR;
        const dy = -(ry - gizY) / gizR;
        const r2 = dx * dx + dy * dy;
        if (r2 > 1.08) continue;
        const rr = Math.sqrt(r2);
        const cov = 1.0 - sstep(0.94, 1.02, rr);
        if (cov > 0.002) {
          const clampedR2 = Math.min(1.0, r2);
          const nz = Math.sqrt(Math.max(0, 1.0 - clampedR2));
          const nr = ((dx * 0.5 + 0.5) * 235 + 20) / 255;
          const ng = ((dy * 0.5 + 0.5) * 235 + 20) / 255;
          const nb = (nz * 0.5 + 0.5);
          blendPx(px, py, [nr, ng, nb], cov);
        }
      }
    }
    drawRefRing(gizX, gizY, gizR + 0.6, COL_CYAN, 0.72, 0.85);
    drawRefText('N.CS', 46, 305, COL_CYAN, 0.95, 0.95);
    drawRefText('CAM', 46, 316, COL_WHITE, 0.82, 0.78);
  }

  // ---- PASS 4: SUBTLE OPTICAL SENSOR FINISH & DETERMINISTIC OUTPUT PACK ----
  const out = new Uint8Array(N * 4);
  const rng = new Xoshiro128(0xc15a14);
  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    const dy = (ry - REF_H * 0.5) / REF_H;
    // Ultra-subtle reference-space scanline micro-texture (zero banding, preserves razor clarity)
    const scanMod = 0.978 + 0.022 * cos(ry * PI * 1.5);
    for (let x = 0; x < W; x++) {
      const rx = view.ox + (x + 0.5) * view.s;
      const dx = (rx - REF_W * 0.5) / REF_W;
      const vig = 1.0 - 0.34 * cl01(dx * dx + dy * dy);
      const i = y * W + x;
      const o3 = i * 3;
      const o4 = i * 4;
      const nse = (rng.nextFloat() - 0.5) * 0.011;
      const scale = scanMod * vig;
      // Soft shoulder filmic highlight rolloff so incandescent combustor & laser edges never hard-clip
      const r0 = Math.max(0, img[o3] * scale);
      const g0 = Math.max(0, img[o3 + 1] * scale);
      const b0 = Math.max(0, img[o3 + 2] * scale);
      const r = r0 / (1.0 + 0.14 * r0) + nse;
      const g = g0 / (1.0 + 0.14 * g0) + nse;
      const b = b0 / (1.0 + 0.14 * b0) + nse;
      out[o4] = cl(Math.round(cl01(r) * 255), 0, 255);
      out[o4 + 1] = cl(Math.round(cl01(g) * 255), 0, 255);
      out[o4 + 2] = cl(Math.round(cl01(b) * 255), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'C15',
  id: 'technical_xray_4pass',
  title: '4-Pass Technical X-Ray',
  subject:
    'Halcyon TF-9 High-Bypass Turbofan: 122-degree CSG Section A-A cutaway across 4 diagonal G-buffer wipe bands (P0 Base Tone, P1 Camera-Space RGB Normals, P2 Cyan Rim Wireframe, P3 Part-ID Masks) with 18-blade swept fan, swirl spinner, 8-stage compressor, drilled annular combustor, 2-stage turbine, slotted bevel-crowned cooling fins, chevron nozzle, and pylon-nose borescope lens',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderC15(width, height, opts),
};
