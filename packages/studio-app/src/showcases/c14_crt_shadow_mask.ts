// C14 CRT Phosphor Shadow-Mask — "Catapult T-03: Unit-07 Hoshikage" (v14 Visual Art Overhaul):
// Macro-photographed 1994 broadcast CRT monitor displaying a 16-bit mecha launch readout.
// Rebuilt on the full v14 deterministic 3D stack while preserving the raw broadcast-tube soul,
// canonical 5-color palette (#06070A -> #1B2436 -> #3884FF -> #FF5238 -> #F5F7FF), glowing
// cobalt-and-crimson V-fin mecha bust with twin blazing visor optics, rushing catapult launch
// bay, barrel-warped underscan raster, Gaussian bloomed scanline beams, RGB aperture-grille
// phosphor stripes & horizontal tension damper wires, subtle radial misconvergence & phosphor
// halation, curved glass dome sheen, sculpted matte-plastic broadcast bezel with live chromatic
// screen spill & glowing crimson tally LED, and crisp cockpit launch telemetry HUD:
//   - Pass 1 (3D SDF Sculpted Mecha Bust & Perspective Catapult Launch Bay):
//     * Raymarched 3D hard-surface mecha bust (Unit-07 "Hoshikage") at heroic slight low-angle:
//       angular faceted helmet crown with sleek central sensor ridge & forward crest optic,
//       aggressive V-angled brow hood casting shadow over a deep obsidian visor trench, razor-sharp
//       upward-swept dual-tier V-fin antenna blades, blazing twin crimson-vermilion visor optics
//       with incandescent white-hot cores, faceted crimson diamond forehead gem, chiseled armored
//       faceplate with twin vent slits & crimson chin block, tapered cheek armor flanges, machined
//       cylindrical ear sensor pods with crimson status lamps, ribbed armored neck & twin chrome
//       hydraulic pistons, high V-shaped collar gorget, broad multi-faceted cobalt chest armor with
//       recessed blazing crimson louver reactor intake, and heavy tiered angular shoulder pauldrons
//       with flush bright crest flanges and bold crimson unit stripes.
//     * True 3D perspective octagonal catapult launch tunnel receding to a blazing backlit exit
//       portal behind the helmet/V-fin, with crisp receding gantry arch ribs, launch deck rails,
//       strobing crimson guide lamps, and restrained high-speed bay streaks.
//   - Pass 2 (16-Bit Broadcast Telemetry HUD Overlay): Crisp 5x7 broadcast HUD font rendered in
//     signal space (so it curves, blooms, and fringes physically through the CRT tube): LAUNCH /
//     SEQ 07, CAT-1 / READY, crimson face lock-on brackets, 10-bar sync ratio gauge, pitch ladder
//     ticks, bold T-03 countdown, and SYNC 98% damped harmonic oscilloscope (honors opts.hud).
//   - Pass 3 (Physical Broadcast CRT Tube, Room Light Glare & Sculpted 3D Bezel Optics):
//     * Resolution-independent barrel warp + dark phosphor underscan border inside a curved
//       superellipse glass face.
//     * Continuous Gaussian scanline beams (88 macro-visible lines) that physically widen vertically
//       with beam current, modulated by crisp reference-locked RGB aperture-grille phosphor stripes,
//       twin horizontal tension damper wires at +/-1/3 screen height, radial edge misconvergence
//       (zero at center face/optics for razor readability), subtle camera refresh shutter band, and
//       two-scale phosphor halation + wide internal glass scatter.
//     * Physical convex glass dome reflection of a practical overhead room light (curved specular
//       window/fixture reflection + faint internal leaded-glass double-bounce ghost + Fresnel edge
//       glint + diagonal veiling glare streak across the upper-left glass shoulder) paired with
//       coherent upper-left room-light falloff on the monitor bezel, recessed inner lip catchlight,
//       live chromatic screen spill, lower control chin, and glowing crimson tally LED.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  sin,
  cos,
  exp,
  pow,
  Xoshiro128,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL 5-COLOR PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Internal 3D video signal raster (4:3 high-detail broadcast feed -> filtered onto CRT scanlines)
const SIG_W = 240;
const SIG_H = 180;
const CRT_SCANLINES = 88; // macro-visible crisp scanline pitch (~2.68 ref-px @ 480x360, ~5.36 px @ 960x720)

// Broadcast monitor geometry in 480x360 reference coordinates
const MON_CX = 240;
const MON_CY = 172;
const RASTER_HW = 156; // active phosphor half-width (312 ref-px wide)
const RASTER_HH = 117; // active phosphor half-height (234 ref-px tall, exact 4:3)
const GLASS_HW = 166;  // curved CRT glass opening half-width (includes dark underscan border)
const GLASS_HH = 125;  // curved CRT glass opening half-height

// Canonical C14 paletteRamp: ['06070a', '1b2436', '3884ff', 'ff5238', 'f5f7ff']
const hex = (h: number): C3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const COL_OBS: C3 = hex(0x06070a);
const COL_SLATE: C3 = hex(0x1b2436);
const COL_COBALT: C3 = hex(0x3884ff);
const COL_CRIMSON: C3 = hex(0xff5238);
const COL_WHITE: C3 = hex(0xf5f7ff);

// Rich deep-cobalt & fiery-crimson phosphor tonal stops strictly within the 5-color gamut
const COL_ABYSS_BLUE: C3 = [0.032, 0.068, 0.165];
const COL_DEEP_BLUE: C3 = [0.058, 0.145, 0.365];
const COL_ROYAL_BLUE: C3 = [0.115, 0.325, 0.780];
const COL_ICE_BLUE: C3 = [0.540, 0.765, 1.000];
const COL_DARK_RED: C3 = [0.340, 0.050, 0.042];
const COL_DEEP_RED: C3 = [0.760, 0.145, 0.095];
const COL_HOT_RED: C3 = [1.000, 0.560, 0.440];

// Material IDs for 3D SDF mecha + catapult bay + monitor housing
const M_VOID = 0;
const M_TUNNEL = 1;
const M_TUNNEL_RIB = 2;
const M_RAIL_LAMP = 3;
const M_ARMOR_MAIN = 4;    // rich cobalt sculpted mecha armor
const M_ARMOR_TRIM = 5;    // crisp cobalt-white V-fin, faceplate, collar & shoulder ridges
const M_ARMOR_DARK = 6;    // dark slate-cobalt inner frame, neck, shoulder drums, vents
const M_CHROME = 7;        // hydraulic pistons & machined ear rings
const M_CRIMSON_ARMOR = 8; // vermilion-crimson chin block & bold diagonal shoulder stripes
const M_CRIMSON_EMIT = 9;  // forehead crest gem, blazing chest core intake & ear lamps
const M_VISOR_SLOT = 10;   // deep obsidian recessed eye trench
const M_VISOR_OPTIC = 11;  // blazing twin crimson-white visor eyes
const M_GLASS_RIM = 12;    // curved glass border (pass peels)
const M_BEZEL = 13;        // sculpted broadcast monitor bezel (pass peels)

const BAYER_4X4 = new Int8Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]);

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

const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise2(x: number, y: number, s = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s);
  const b = hash2(ix + 1, iy, s);
  const c = hash2(ix, iy + 1, s);
  const d = hash2(ix + 1, iy + 1, s);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

// ============================================================================
// 1. 3D SDF PRIMITIVES & HARD-SURFACE MECHA BUST SCULPT ("UNIT-07 HOSHIKAGE")
// ============================================================================
// Launch bay world coords: +X = viewer-right, +Y = up, +Z = toward viewer
function sdBox(px: number, py: number, pz: number, bx: number, by: number, bz: number, r = 0): number {
  const qx = Math.abs(px) - bx;
  const qy = Math.abs(py) - by;
  const qz = Math.abs(pz) - bz;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

function sdCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz;
  const h = denom > 1e-9 ? cl01((pax * bax + pay * bay + paz * baz) / denom) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdTaperCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz;
  const h = denom > 1e-9 ? cl01((pax * bax + pay * bay + paz * baz) / denom) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

function sdEllipsoid(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  if (k0 < 1e-8) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / (k1 || 1);
}

function sdCylX(px: number, py: number, pz: number, r: number, h: number, rad = 0): number {
  const dx = Math.abs(px) - h;
  const dr = Math.hypot(py, pz) - r;
  return Math.min(Math.max(dx, dr), 0) + Math.hypot(Math.max(dx, 0), Math.max(dr, 0)) - rad;
}

function sdCylY(px: number, py: number, pz: number, r: number, h: number, rad = 0): number {
  const dy = Math.abs(py) - h;
  const dr = Math.hypot(px, pz) - r;
  return Math.min(Math.max(dy, dr), 0) + Math.hypot(Math.max(dy, 0), Math.max(dr, 0)) - rad;
}

// rot2(a, b, c, s) = [a*c - b*s, a*s + b*c].
// To place a bar sloping UP-AND-RIGHT at +theta (dy/dx = +tan(theta)), pass (cos(theta), -sin(theta)).
// To place a bar sloping DOWN-AND-RIGHT at -theta (dy/dx = -tan(theta)), pass (cos(theta), +sin(theta)).
function rot2(a: number, b: number, c: number, s: number): [number, number] {
  return [a * c - b * s, a * s + b * c];
}

// Precomputed hard-surface armor angles
const COS_FIN1 = cos(0.72), SIN_FIN1 = sin(0.72);       // primary soaring V-fin (+41.2 deg upward-outward!)
const COS_FIN2 = cos(0.32), SIN_FIN2 = sin(0.32);       // secondary lower-angle twin stabilizer fin (+18.3 deg)
const COS_BROW = cos(0.20), SIN_BROW = sin(0.20);       // fierce furrowed V-brow (+11.5 deg rising outward)
const COS_EYE = cos(0.16), SIN_EYE = sin(0.16);         // aggressive slanted visor optics (+9.2 deg)
const COS_CHEEK = cos(0.26), SIN_CHEEK = sin(0.26);     // sleek inward-tapering cheek armor
const COS_COL = cos(0.34), SIN_COL = sin(0.34);         // high V-shaped armored collar gorget
const COS_SHLD = cos(0.26), SIN_SHLD = sin(0.26);       // heroic downward-sloping heavy pauldrons (-15 deg)
const COS_SHLD_Y = cos(0.20), SIN_SHLD_Y = sin(0.20);   // pauldron subtle forward wrap
const COS_CHEST = cos(0.16), SIN_CHEST = sin(0.16);     // forward-raked upper chest armor
const COS_CREST = cos(0.7854), SIN_CREST = sin(0.7854); // 45 deg diamond forehead sensor gem

// Subtle heroic -4 deg head/torso yaw for rich 3D planar depth while maintaining iconic launch symmetry
const MECHA_YAW = -0.068;
const COS_MY = cos(MECHA_YAW);
const SIN_MY = sin(MECHA_YAW);

interface SdfHit {
  d: number;
  mat: number;
  seam: number;
}

function mapMecha(wx: number, wy: number, wz: number, out: SdfHit): void {
  const x = wx * COS_MY - wz * SIN_MY;
  const y = wy;
  const z = wx * SIN_MY + wz * COS_MY;
  const ax = Math.abs(x);

  let bestD = 1e6;
  let bestMat = M_VOID;
  let seam = 0;

  const take = (d: number, mat: number): void => {
    if (d < bestD) {
      bestD = d;
      bestMat = mat;
    }
  };

  // --- A. SLEEK FACETED MECHA HELMET, CENTRAL SENSOR RIDGE & FIERCE BROW ---
  if (y > -0.22 && y < 1.55 && ax < 1.38) {
    const crownTaper = cl01((y - 0.14) / 0.65);
    const helmW = 0.48 - 0.13 * crownTaper;
    const helmZ = 0.54 - 0.09 * crownTaper;
    let dHelm = sdBox(x, y - 0.40, z + 0.04, helmW, 0.29, helmZ, 0.095);
    const dDome = sdEllipsoid(x, y - 0.44, z + 0.06, 0.52, 0.37, 0.58);
    dHelm = smax(dHelm, dDome - 0.02, 0.065);
    // Crisp rear-angled temple armor side facets (sleek aerodynamic crown taper)
    const sideFacet = (ax - 0.49 + Math.max(0, y - 0.36) * 0.42 + Math.max(0, z - 0.08) * 0.18) * 0.90;
    dHelm = smax(dHelm, sideFacet, 0.038);

    // Fierce V-angled overhanging armored brow hood (snug & aerodynamic, zero boxy outer ears!)
    const [bx, by] = rot2(ax - 0.19, y - 0.405, COS_BROW, -SIN_BROW);
    const dBrow = sdBox(bx, by, z - 0.35, 0.22, 0.048, 0.21, 0.018);
    const browTrim = (ax - 0.43 + Math.max(0, y - 0.38) * 0.35);
    dHelm = smin(dHelm, smax(dBrow, browTrim, 0.025), 0.024);

    // Sleek inward-tapering cheek armor guards framing the V-faceplate
    const [cx, cy] = rot2(ax - 0.38, y - 0.13, COS_CHEEK, SIN_CHEEK);
    const dCheek = sdBox(cx, cy, z - 0.14, 0.085, 0.20, 0.27, 0.020);
    dHelm = smin(dHelm, dCheek, 0.024);

    // Carve deep wide shadowed visor cavity directly under the V-brow!
    const dVisorCut = sdBox(x, y - 0.282, z - 0.46, 0.39, 0.095, 0.24, 0.016);
    dHelm = smax(dHelm, -dVisorCut, 0.016);

    // Carve lower jaw recess so the faceted faceplate mask steps forward cleanly
    const dFaceNotch = sdBox(x, y - 0.05, z - 0.32, 0.24, 0.17, 0.28, 0.016);
    dHelm = smax(dHelm, -dFaceNotch, 0.016);

    // Subtle crisp armor panel grooves on crown & temples
    const crownSeam = Math.abs(ax - 0.18) < 0.014 && y > 0.44 && z > -0.15 ? 0.58 : 0;
    const cheekSeam = Math.abs(y - 0.16) < 0.013 && ax > 0.29 && z > 0.02 ? 0.50 : 0;

    take(dHelm, M_ARMOR_MAIN);
    if (bestMat === M_ARMOR_MAIN) seam = Math.max(seam, crownSeam, cheekSeam);

    // Sleek low-profile central crown sensor mohawk ridge (front-to-back camera housing)
    const dMohawk = sdBox(x, y - 0.69, z + 0.04, 0.092 - Math.max(0, y - 0.69) * 0.24, 0.12, 0.44, 0.018);
    take(dMohawk, M_ARMOR_MAIN);
    const dMohawkCap = sdBox(x, y - 0.77, z + 0.04, 0.068, 0.032, 0.40, 0.012);
    take(dMohawkCap, M_ARMOR_TRIM);

    // Crisp recessed crimson top-crown forward camera sensor slit
    const dCrownCam = sdBox(x, y - 0.72, z - 0.46, 0.052, 0.036, 0.035, 0.008);
    take(dCrownCam, M_CRIMSON_EMIT);

    // Compact beveled forehead V-fin hub shield
    const dPlinth = sdBox(x, y - 0.47, z - 0.49, 0.12 - Math.max(0, 0.47 - y) * 0.30, 0.095, 0.085, 0.015);
    take(dPlinth, M_ARMOR_TRIM);

    // Faceted crimson diamond forehead sensor gem
    const [gx, gy] = rot2(x, y - 0.47, COS_CREST, SIN_CREST);
    const dGem = sdBox(gx, gy, z - 0.56, 0.054, 0.054, 0.036, 0.010);
    take(dGem, M_CRIMSON_EMIT);

    // --- B. ICONIC UPWARD-SWEPT DUAL-TIER V-FIN ANTENNA BLADES ---
    // Primary soaring V-fin blades (sweeping UP and OUTWARD cleanly toward upper corners!)
    const f1x = ax - 0.04;
    const f1y = y - 0.47;
    const f1z = z - 0.54 + ax * 0.15; // slight heroic forward rake
    const [u1, v1] = rot2(f1x, f1y, COS_FIN1, -SIN_FIN1);
    const finLen1 = 0.94;
    const finT1 = cl01(u1 / finLen1);
    const finH1 = mix(0.062, 0.012, finT1);
    const finZ1 = mix(0.034, 0.012, finT1);
    // Razor beveled blade edge (ridge along centerline)
    const dFin1 = sdBox(u1 - finLen1 * 0.5, v1, f1z, finLen1 * 0.5, finH1, finZ1, 0.008);
    take(dFin1, M_ARMOR_TRIM);

    // Secondary lower-angle twin stabilizer V-fin blades (soaring +18 deg outward beneath primary V-fin!)
    const f2x = ax - 0.06;
    const f2y = y - 0.44;
    const f2z = z - 0.52 + ax * 0.12;
    const [u2, v2] = rot2(f2x, f2y, COS_FIN2, -SIN_FIN2);
    const finLen2 = 0.54;
    const finT2 = cl01(u2 / finLen2);
    const dFin2 = sdBox(u2 - finLen2 * 0.5, v2, f2z, finLen2 * 0.5, mix(0.036, 0.009, finT2), mix(0.024, 0.009, finT2), 0.006);
    take(dFin2, M_ARMOR_MAIN);

    // --- C. DEEP OBSIDIAN VISOR TRENCH & TWIN BLAZING CRIMSON-WHITE OPTICS ---
    const dVisorBack = sdBox(x, y - 0.285, z - 0.34, 0.40, 0.105, 0.10, 0.012);
    take(dVisorBack, M_VISOR_SLOT);

    // Sharp armored central nose bridge separating the twin visor eyes
    const dNoseBridge = sdBox(x, y - 0.30, z - 0.44, 0.044, 0.095, 0.085, 0.010);
    take(dNoseBridge, M_ARMOR_MAIN);

    // Twin fiercely angled glowing crimson-vermilion visor optics!
    const ex0 = ax - 0.195;
    const ey0 = y - 0.29;
    const [ex, ey] = rot2(ex0, ey0, COS_EYE, -SIN_EYE);
    const eyeW = 0.128 - Math.max(0, -ey) * 0.34;
    const dOptic = sdBox(ex, ey, z - 0.44, Math.max(0.04, eyeW), 0.042, 0.040, 0.011);
    take(dOptic, M_VISOR_OPTIC);

    // --- D. CHISELED FACEPLATE MASK, HORIZONTAL VENT SLITS & CRIMSON CHIN ---
    const faceTaper = cl01((0.22 - y) / 0.34);
    const faceW = mix(0.22, 0.115, faceTaper);
    const prowZ = z - 0.42 + ax * 0.48; // sharp center-ridge prow
    let dFace = sdBox(x, y - 0.08, prowZ, faceW, 0.165, 0.135, 0.018);
    const jawCut = (ax * 0.88 - (y + 0.13) * 0.72) - 0.055;
    dFace = smax(dFace, jawCut, 0.018);
    // Twin crisp horizontal faceplate intake slits (carved cleanly for unmistakable mecha mask read!)
    const vent1 = sdBox(x, y - 0.115, prowZ - 0.112, 0.105, 0.017, 0.048, 0.003);
    const vent2 = sdBox(x, y - 0.048, prowZ - 0.110, 0.084, 0.017, 0.048, 0.003);
    const faceVentSeam = Math.min(vent1, vent2) < 0.018 ? 0.96 : 0;
    dFace = smax(dFace, -Math.min(vent1, vent2), 0.003);
    take(dFace, M_ARMOR_TRIM);
    if (bestMat === M_ARMOR_TRIM && faceVentSeam > 0) seam = Math.max(seam, faceVentSeam);

    // Bold faceted crimson chin guard
    const dChin = sdBox(x, y + 0.07, z - 0.40 + ax * 0.34, 0.080 - Math.max(0, -0.07 - y) * 0.42, 0.058, 0.09, 0.014);
    take(dChin, M_CRIMSON_ARMOR);

    // --- E. MACHINED EAR SENSOR PODS & TEMPLE VULCAN PORTS ---
    const dEarOuter = sdCylX(ax - 0.56, y - 0.28, z + 0.02, 0.135, 0.070, 0.016);
    take(dEarOuter, M_ARMOR_TRIM);
    const dEarCore = sdCylX(ax - 0.62, y - 0.28, z + 0.02, 0.088, 0.042, 0.012);
    take(dEarCore, M_CHROME);
    const dEarLamp = sdBox(ax - 0.655, y - 0.28, z - 0.02, 0.026, 0.050, 0.030, 0.007);
    take(dEarLamp, M_CRIMSON_EMIT);
    const dTemplePod = sdCapsule(ax, y, z, 0.50, 0.40, 0.14, 0.52, 0.39, 0.34, 0.030);
    take(dTemplePod, M_ARMOR_DARK);
  }

  // --- F. ARTICULATED RIBBED NECK, HYDRAULIC PISTONS & HIGH COLLAR GORGET ---
  if (y < 0.10 && y > -0.68 && ax < 0.95) {
    const neckRib = 0.015 * sin(y * 56.0);
    const dNeck = sdCylY(x, y + 0.22, z + 0.05, 0.20 + neckRib, 0.28, 0.018);
    take(dNeck, M_ARMOR_DARK);

    // Twin gleaming chrome hydraulic neck dampers
    const dPiston = sdCapsule(ax, y, z, 0.19, -0.02, 0.16, 0.26, -0.44, 0.24, 0.038);
    take(dPiston, M_CHROME);

    // High V-shaped armored collar gorget framing the jawline
    const [kx, ky] = rot2(ax - 0.35, y + 0.29, COS_COL, -SIN_COL);
    const dCollar = sdBox(kx, ky, z - 0.06 + ax * 0.28, 0.115, 0.21, 0.32, 0.022);
    take(dCollar, M_ARMOR_MAIN);
    const dColTrim = sdBox(kx, ky - 0.18, z - 0.10 + ax * 0.28, 0.128, 0.032, 0.29, 0.010);
    take(dColTrim, M_ARMOR_TRIM);
  }

  // --- G. BROAD FACETED CHEST TORSO, VENT BAYS & BLAZING CRIMSON LOUVER CORE ---
  if (y < -0.18 && y > -1.75) {
    // Dark recessed mechanical sternum cradle under chest armor (gives depth separation!)
    const dSubChest = sdBox(x, y + 0.85, z + 0.04, 0.82, 0.52, 0.44, 0.03);
    take(dSubChest, M_ARMOR_DARK);

    // Multi-faceted forward-raked upper chest armor plates
    const [cyR, czR] = rot2(y + 0.84, z - 0.12, COS_CHEST, SIN_CHEST);
    let dChest = sdBox(x, cyR, czR + ax * 0.18, 0.69, 0.50, 0.46, 0.036);
    // Angled upper clavicle bevels
    const pecCut = (y + 0.36 - ax * 0.20 + (z - 0.34) * 0.45);
    dChest = smax(dChest, pecCut - 0.13, 0.035);
    // Carve central recessed core intake bay
    const coreCut = sdBox(x, y + 0.76, z - 0.54, 0.26, 0.195, 0.18, 0.018);
    dChest = smax(dChest, -coreCut, 0.018);
    // Carve twin angled side pectoral intake vents
    const sideVentCut = sdBox(ax - 0.46, y + 0.65, z - 0.46, 0.132, 0.088, 0.12, 0.012);
    dChest = smax(dChest, -sideVentCut, 0.014);
    const chestSeam = (Math.abs(ax - 0.30) < 0.018 && y < -0.44) || (Math.abs(y + 0.48) < 0.015 && ax > 0.26) ? 0.72 : 0;
    take(dChest, M_ARMOR_MAIN);
    if (bestMat === M_ARMOR_MAIN) seam = Math.max(seam, chestSeam);

    // Side pectoral recessed dark intakes + crisp metallic louver fins
    const dSideBack = sdBox(ax - 0.47, y + 0.65, z - 0.37, 0.128, 0.082, 0.06, 0.008);
    take(dSideBack, M_ARMOR_DARK);
    const louverPhase = Math.abs(fract((y + 0.76) * 14.0) - 0.5);
    const dSideLouver = sdBox(ax - 0.47, y + 0.65, z - 0.44, 0.122, 0.075, 0.022, 0.004);
    if (louverPhase < 0.22) take(dSideLouver, M_ARMOR_TRIM);

    // Blazing crimson central chest reactor/cockpit vent core + dark armored slats!
    const dCoreGlow = sdBox(x, y + 0.76, z - 0.45, 0.24, 0.175, 0.07, 0.014);
    take(dCoreGlow, M_CRIMSON_EMIT);
    const coreFrameOuter = sdBox(x, y + 0.76, z - 0.52, 0.285, 0.215, 0.042, 0.014);
    const coreFrameInner = sdBox(x, y + 0.76, z - 0.52, 0.215, 0.145, 0.12, 0.009);
    const dCoreFrame = smax(coreFrameOuter, -coreFrameInner, 0.010);
    take(dCoreFrame, M_ARMOR_TRIM);
    for (let si = -1; si <= 1; si++) {
      const dSlat = sdBox(x, y + 0.76 + si * 0.078, z - 0.515, 0.22, 0.013, 0.032, 0.004);
      take(dSlat, M_ARMOR_DARK);
    }

    // --- H. HEAVY MULTI-TIER ANGULAR SHOULDER PAULDRONS ---
    if (ax > 0.46) {
      // Recessed dark gunmetal shoulder ball-joint drum creating crisp shadow gap between chest & arm!
      const dShJoint = sdCylX(ax - 0.78, y + 0.68, z + 0.02, 0.23, 0.15, 0.022);
      take(dShJoint, M_ARMOR_DARK);

      // Heavy angular shoulder pauldron sloping heroically downward-outward (-15 deg)
      const sx0 = ax - 1.24;
      const sy0 = y + 0.74;
      const sz0 = z - 0.03;
      const [sx1, sz1] = rot2(sx0, sz0, COS_SHLD_Y, -SIN_SHLD_Y);
      const [sx2, sy2] = rot2(sx1, sy0, COS_SHLD, SIN_SHLD);

      let dPauldron = sdBox(sx2, sy2, sz1, 0.48, 0.36, 0.44, 0.036);
      // Crisp outer chamfer slope along the top-outer shoulder flank
      const outerChamfer = (sy2 - 0.26 + sx2 * 0.36);
      dPauldron = smax(dPauldron, outerChamfer, 0.035);
      // Recessed armor panel seams across the pauldron face
      const pSeam = (Math.abs(sx2 + 0.16) < 0.016 || Math.abs(sy2 + 0.10) < 0.015) ? 0.62 : 0;
      take(dPauldron, M_ARMOR_MAIN);
      if (bestMat === M_ARMOR_MAIN) seam = Math.max(seam, pSeam);

      // Flush raised bright cobalt-white upper shoulder armor cap flange (sits solidly ON top of pauldron!)
      const dTrim = sdBox(sx2 + 0.03, sy2 - 0.28, sz1 - 0.02, 0.42, 0.068, 0.38, 0.020);
      const trimSlope = (sy2 - 0.32 + sx2 * 0.34);
      take(smax(dTrim, trimSlope, 0.02), M_ARMOR_TRIM);

      // Bold proud diagonal crimson unit identification stripe across the front pauldron face!
      const dStripe = sdBox(sx2 + 0.02, sy2 + 0.02, sz1 - 0.44, 0.36, 0.064, 0.042, 0.010);
      take(dStripe, M_CRIMSON_ARMOR);

      // Lower dark mechanical bicep armor beneath the pauldron overhang
      const dBicep = sdBox(ax - 1.18, y + 1.22, z + 0.04, 0.26, 0.26, 0.28, 0.03);
      take(dBicep, M_ARMOR_DARK);

      // Snugly integrated outer pauldron vernier thruster cowling
      const dVernier = sdTaperCapsule(sx2, sy2, sz1, 0.34, 0.00, 0.0, 0.46, -0.06, -0.03, 0.095, 0.058);
      take(dVernier, M_ARMOR_DARK);
    }
  }

  out.d = bestD;
  out.mat = bestMat;
  out.seam = seam;
}

const N_TMP: SdfHit = { d: 0, mat: 0, seam: 0 };
function calcMechaNormal(px: number, py: number, pz: number, eps = 0.0045): V3 {
  mapMecha(px + eps, py - eps, pz - eps, N_TMP); const d1 = N_TMP.d;
  mapMecha(px - eps, py - eps, pz + eps, N_TMP); const d2 = N_TMP.d;
  mapMecha(px - eps, py + eps, pz - eps, N_TMP); const d3 = N_TMP.d;
  mapMecha(px + eps, py + eps, pz + eps, N_TMP); const d4 = N_TMP.d;
  return unit3(d1 - d2 - d3 + d4, -d1 - d2 + d3 + d4, -d1 + d2 - d3 + d4);
}

function calcMechaAO(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  let occ = 0;
  let sca = 1.0;
  for (let i = 1; i <= 4; i++) {
    const h = 0.028 + 0.062 * i;
    mapMecha(px + nx * h, py + ny * h, pz + nz * h, N_TMP);
    occ += Math.max(0, h - N_TMP.d) * sca;
    sca *= 0.62;
  }
  return cl01(1.0 - 2.6 * occ);
}

// ============================================================================
// 2. 3D PERSPECTIVE CATAPULT LAUNCH BAY & RAYMARCHED SIGNAL RENDERER
// ============================================================================
const CAM_X = 0.0;
const CAM_Y = -0.10;
const CAM_Z = 3.68;
const CAM_PITCH = 0.075; // subtle low-angle heroic tilt
const COS_CP = cos(CAM_PITCH);
const SIN_CP = sin(CAM_PITCH);
const FOV_Y = 0.455;

// Dramatic high-contrast 3-point launch-bay lighting
const L_KEY: V3 = unit3(-0.62, 0.64, 0.46);   // crisp upper-left hangar spot key
const L_BACK: V3 = unit3(0.0, 0.30, -0.95);   // intense backlit launch portal rim
const L_FILL: V3 = unit3(0.80, -0.15, 0.58);  // restrained cool cobalt right fill
const L_CRIM: V3 = unit3(0.0, -0.78, 0.62);   // warm crimson up-bounce from chest core & guide beacons

interface SignalSample {
  r: number; g: number; b: number;
  baseR: number; baseG: number; baseB: number;
  nx: number; ny: number; nz: number;
  invZ: number;
  clay: number;
  mat: number;
  hit: boolean;
}

function evalCatapultBay(
  u: number, v: number,
  out: SignalSample,
  audioPulse: number,
): void {
  // Vanishing point right behind the helmet & V-fin apex
  const vx = u;
  const vy = v - 0.16;
  const ax = Math.abs(vx);
  const ay = Math.abs(vy) * 1.12;
  // Chamfered industrial catapult bay tunnel profile
  const oct = Math.max(ax, ay, (ax + ay) * 0.76);
  const d = Math.max(oct, 0.03);
  const zDepth = 1.0 / d;

  // Multiple crisp receding perspective steel gantry arch ribs rushing toward the launch exit!
  const ribCycle = fract(zDepth * 1.12 + 0.24);
  const ribMask = sstep(0.0, 0.016, ribCycle) * (1.0 - sstep(0.055, 0.082, ribCycle));
  const ribEdge = sstep(0.005, 0.016, ribCycle) * (1.0 - sstep(0.028, 0.046, ribCycle));

  // Blazing backlit launch bay exit portal behind the V-fin & head (crisp focal halo!)
  const exitCore = exp(-d * d * 15.0) * (1.16 + 0.14 * audioPulse);
  const exitAura = exp(-d * d * 7.2) * 0.26;

  // Perspective corner structural stringers (subtle) & lower catapult launch deck rails + crimson guide strobes
  let isFloor = false;
  let railBoost = 0;
  let crimsonLamp = 0;
  // Clean radial frame fade keeps extreme outer CRT corners velvety obsidian with zero stray corner fragments
  const outerFrameFade = 1.0 - sstep(0.74, 0.92, d);
  const diagCorner = Math.abs(Math.abs(vx) - Math.abs(vy) * 1.12);
  if (vy < 0.22 && diagCorner < 0.014 * (0.35 + d)) {
    railBoost = Math.max(railBoost, sstep(0.0, 0.45, 1.0 - diagCorner / (0.014 * (0.35 + d))) * 0.36 * sstep(0.18, 0.65, d) * outerFrameFade);
  }
  if (vy < -Math.abs(vx) * 0.62) {
    isFloor = true;
    const fx = vx / (-vy + 1e-5);
    for (const rPos of [-0.92, -0.40, 0.40, 0.92]) {
      const distRail = Math.abs(fx - rPos);
      const rw = 0.036 + 0.014 / zDepth;
      if (distRail < rw) {
        const edge = sstep(0.0, 0.42, 1.0 - distRail / rw);
        railBoost = Math.max(railBoost, edge * (0.62 + 0.26 * d) * outerFrameFade);
        if (Math.abs(rPos) > 0.55 && ribCycle > 0.42 && ribCycle < 0.64) {
          crimsonLamp = Math.max(crimsonLamp, edge * sstep(0.14, 0.75, d) * outerFrameFade);
        }
      }
    }
  }

  // Calm upper-left / upper-right HUD bays & V-fin silhouette halo so the hero mecha owns the frame!
  const cornerCalm = (1.0 - 0.68 * sstep(0.50, 0.96, Math.hypot(u * 0.94, (v - 0.46) * 1.18))) * outerFrameFade;

  // Crisp glowing architectural tunnel ribs & exit portal against velvety smoked-CRT obsidian black
  const bayRaw =
    (ribMask * 0.28 * sstep(0.10, 0.86, d) + ribEdge * 0.54 * sstep(0.12, 0.86, d)
      + railBoost * 0.86) * cornerCalm
      + exitAura * 0.72 + exitCore * 1.04;
  const bayT = cl01(bayRaw * sstep(0.20, 0.34, bayRaw));

  // Electric cobalt-to-ice-white ramp so tunnel ribs read crisp and radiant over obsidian black
  let r: number, g: number, b: number;
  if (bayT <= 0.001) {
    r = COL_OBS[0]; g = COL_OBS[1]; b = COL_OBS[2];
  } else if (bayT < 0.36) {
    const t = bayT / 0.36;
    r = mix(COL_ROYAL_BLUE[0], COL_COBALT[0], t);
    g = mix(COL_ROYAL_BLUE[1], COL_COBALT[1], t);
    b = mix(COL_COBALT[2], COL_ICE_BLUE[2], t);
  } else if (bayT < 0.74) {
    const t = (bayT - 0.36) / 0.38;
    r = mix(COL_COBALT[0], COL_ICE_BLUE[0], t);
    g = mix(COL_COBALT[1], COL_ICE_BLUE[1], t);
    b = mix(COL_ICE_BLUE[2], COL_WHITE[2], t);
  } else {
    const t = (bayT - 0.74) / 0.26;
    r = mix(COL_ICE_BLUE[0], COL_WHITE[0], t);
    g = mix(COL_ICE_BLUE[1], COL_WHITE[1], t);
    b = COL_WHITE[2];
  }

  if (crimsonLamp > 0.01) {
    const k = cl01(crimsonLamp * 1.2);
    r = mix(r, COL_CRIMSON[0] * 1.12, k);
    g = mix(g, COL_CRIMSON[1] * 0.65, k);
    b = mix(b, COL_CRIMSON[2] * 0.42, k);
  }

  let nx = 0, ny = 0, nz = 0.65;
  if (isFloor) {
    nx = 0; ny = 0.88; nz = 0.47;
  } else if (vy > Math.abs(vx) * 0.68) {
    nx = 0; ny = -0.88; nz = 0.47;
  } else {
    nx = vx > 0 ? -0.88 : 0.88; ny = 0; nz = 0.47;
  }

  out.r = cl01(r);
  out.g = cl01(g);
  out.b = cl01(b);
  out.baseR = crimsonLamp > 0.25 ? COL_CRIMSON[0] : (ribMask > 0.35 ? COL_SLATE[0] * 1.25 : COL_OBS[0] * 1.3);
  out.baseG = crimsonLamp > 0.25 ? COL_CRIMSON[1] : (ribMask > 0.35 ? COL_SLATE[1] * 1.30 : COL_OBS[1] * 1.4);
  out.baseB = crimsonLamp > 0.25 ? COL_CRIMSON[2] : (ribMask > 0.35 ? COL_SLATE[2] * 1.60 : COL_OBS[2] * 1.9);
  out.nx = nx; out.ny = ny; out.nz = nz;
  out.invZ = cl01(0.06 + 0.14 * d);
  out.clay = cl01(0.05 + 0.22 * ribMask + 0.38 * exitCore + 0.20 * railBoost);
  out.mat = crimsonLamp > 0.25 ? M_RAIL_LAMP : (ribMask > 0.35 ? M_TUNNEL_RIB : M_TUNNEL);
  out.hit = false;
}

const HIT_TMP: SdfHit = { d: 0, mat: 0, seam: 0 };
function traceLaunchScene(
  u: number, v: number,
  out: SignalSample,
  audioPulse: number,
  transient: number,
  pxX = 0, pxY = 0,
  applyDither = false,
): void {
  const rx0 = u * (4 / 3) * FOV_Y;
  const ry0 = v * FOV_Y;
  const rz0 = -1.0;
  const [ry1, rz1] = rot2(ry0, rz0, COS_CP, SIN_CP);
  const invLen = 1.0 / Math.hypot(rx0, ry1, rz1);
  const rdx = rx0 * invLen;
  const rdy = ry1 * invLen;
  const rdz = rz1 * invLen;

  // Bounding sphere around the mecha bust at (0, -0.12, 0.0), R = 2.15
  const ocx = CAM_X;
  const ocy = CAM_Y + 0.12;
  const ocz = CAM_Z;
  const bProj = ocx * rdx + ocy * rdy + ocz * rdz;
  const cVal = ocx * ocx + ocy * ocy + ocz * ocz - 2.15 * 2.15;
  const disc = bProj * bProj - cVal;

  let hit = false;
  let t = 0;
  let hitMat = M_VOID;
  let hitSeam = 0;

  if (disc > 0) {
    const sq = Math.sqrt(disc);
    t = Math.max(0.5, -bProj - sq);
    const tMax = Math.min(6.6, -bProj + sq);
    for (let step = 0; step < 56; step++) {
      const px = CAM_X + rdx * t;
      const py = CAM_Y + rdy * t;
      const pz = CAM_Z + rdz * t;
      mapMecha(px, py, pz, HIT_TMP);
      if (HIT_TMP.d < 0.002) {
        hit = true;
        hitMat = HIT_TMP.mat;
        hitSeam = HIT_TMP.seam;
        break;
      }
      t += HIT_TMP.d * 0.90;
      if (t > tMax) break;
    }
  }

  if (!hit) {
    evalCatapultBay(u, v, out, audioPulse);
    if (applyDither && (out.r + out.g + out.b > 0.12)) {
      const bayer = ((BAYER_4X4[(pxY & 3) * 4 + (pxX & 3)] + 0.5) / 16 - 0.5) * 0.036;
      out.r = cl01(out.r + bayer);
      out.g = cl01(out.g + bayer);
      out.b = cl01(out.b + bayer);
    }
    return;
  }

  const px = CAM_X + rdx * t;
  const py = CAM_Y + rdy * t;
  const pz = CAM_Z + rdz * t;
  const n = calcMechaNormal(px, py, pz);
  const ao = calcMechaAO(px, py, pz, n[0], n[1], n[2]);

  const vDir: V3 = [-rdx, -rdy, -rdz];
  const ndv = cl01(dot3(n, vDir));
  const fresnel = powPos(1.0 - ndv, 2.5);

  const ndKey = Math.max(0, dot3(n, L_KEY));
  const ndFill = Math.max(0, dot3(n, L_FILL));
  const ndBack = cl01(dot3(n, L_BACK) * 0.55 + 0.45);
  const ndCrim = Math.max(0, dot3(n, L_CRIM));

  const hKey = unit3(L_KEY[0] + vDir[0], L_KEY[1] + vDir[1], L_KEY[2] + vDir[2]);
  const specKey = powPos(Math.max(0, dot3(n, hKey)), hitMat === M_CHROME ? 36 : 22);
  const hFill = unit3(L_FILL[0] + vDir[0], L_FILL[1] + vDir[1], L_FILL[2] + vDir[2]);
  const specFill = powPos(Math.max(0, dot3(n, hFill)), 16);

  const rimPortal = fresnel * (0.45 + 0.55 * ndBack) * sstep(-1.35, 0.45, py);
  const seamMul = 1.0 - hitSeam * 0.68;

  let r = 0, g = 0, b = 0;
  let baseR = 0, baseG = 0, baseB = 0;
  let clay = cl01((0.16 + 0.64 * ndKey + 0.18 * ndFill + 0.36 * rimPortal) * ao * seamMul);

  if (hitMat === M_VISOR_OPTIC) {
    // Blazing crimson-vermilion visor optics with crisp incandescent inner slit core!
    const core = sstep(0.56, 0.94, ndv) * (0.86 + 0.14 * transient);
    r = mix(COL_CRIMSON[0] * 1.22, COL_WHITE[0] * 1.18, core);
    g = mix(COL_CRIMSON[1] * 0.44, COL_WHITE[1] * 0.96, core);
    b = mix(COL_CRIMSON[2] * 0.24, COL_WHITE[2] * 0.90, core);
    baseR = COL_CRIMSON[0]; baseG = COL_CRIMSON[1]; baseB = COL_CRIMSON[2];
    clay = 1.0;
  } else if (hitMat === M_CRIMSON_EMIT) {
    // Fiery saturated crimson chest core, crest gem & ear beacons (never washed-out peach!)
    const hot = cl01(0.18 + 0.56 * ndv + 0.28 * specKey + 0.14 * audioPulse);
    r = mix(COL_DEEP_RED[0], COL_CRIMSON[0] * 1.15, hot);
    g = mix(COL_DEEP_RED[1], COL_CRIMSON[1] * 0.84, hot);
    b = mix(COL_DEEP_RED[2], COL_CRIMSON[2] * 0.58, hot);
    if (hot > 0.72) {
      const k = (hot - 0.72) / 0.28;
      r = mix(r, COL_HOT_RED[0], k * 0.55);
      g = mix(g, COL_HOT_RED[1], k * 0.42);
      b = mix(b, COL_HOT_RED[2], k * 0.32);
    }
    baseR = COL_CRIMSON[0]; baseG = COL_CRIMSON[1]; baseB = COL_CRIMSON[2];
    clay = 0.94;
  } else if (hitMat === M_VISOR_SLOT) {
    // Deep obsidian recessed eye trench with subtle crimson optic scatter
    r = COL_OBS[0] + COL_DARK_RED[0] * 0.18;
    g = COL_OBS[1] + COL_DARK_RED[1] * 0.10;
    b = COL_OBS[2] + COL_SLATE[2] * 0.12;
    baseR = COL_OBS[0]; baseG = COL_OBS[1]; baseB = COL_OBS[2];
    clay = 0.08;
  } else if (hitMat === M_CRIMSON_ARMOR) {
    // Saturated crimson shoulder stripes & armored chin guard
    const shade = cl01((0.18 + 0.68 * ndKey + 0.16 * ndFill) * ao * seamMul);
    r = mix(COL_DARK_RED[0], COL_CRIMSON[0] * 1.05, shade) + COL_HOT_RED[0] * specKey * 0.34;
    g = mix(COL_DARK_RED[1], COL_CRIMSON[1] * 0.78, shade) + COL_HOT_RED[1] * specKey * 0.28;
    b = mix(COL_DARK_RED[2], COL_CRIMSON[2] * 0.55, shade) + COL_COBALT[2] * rimPortal * 0.25;
    baseR = COL_CRIMSON[0] * 0.90; baseG = COL_CRIMSON[1] * 0.75; baseB = COL_CRIMSON[2] * 0.65;
  } else if (hitMat === M_ARMOR_DARK) {
    // Deep slate mechanical inner frame (neck, joints, cheek/chest vents)
    const shade = cl01((0.10 + 0.55 * ndKey + 0.18 * ndFill) * ao);
    r = mix(COL_OBS[0], COL_SLATE[0] * 1.20, shade) + COL_COBALT[0] * (rimPortal * 0.42 + specKey * 0.22);
    g = mix(COL_OBS[1], COL_SLATE[1] * 1.32, shade) + COL_COBALT[1] * (rimPortal * 0.48 + specKey * 0.26);
    b = mix(COL_OBS[2], COL_SLATE[2] * 1.68, shade) + COL_COBALT[2] * (rimPortal * 0.65 + specKey * 0.35);
    baseR = COL_SLATE[0]; baseG = COL_SLATE[1]; baseB = COL_SLATE[2];
  } else if (hitMat === M_CHROME) {
    // Machined metallic neck hydraulic pistons & ear sensor rings
    const env = cl01(0.18 + 0.56 * ndKey + 0.38 * specKey + 0.28 * specFill + 0.42 * rimPortal) * ao;
    r = mix(COL_SLATE[0], COL_WHITE[0], env);
    g = mix(COL_SLATE[1], COL_WHITE[1], env);
    b = mix(COL_ROYAL_BLUE[2] * 0.75, COL_WHITE[2], env);
    baseR = COL_ICE_BLUE[0] * 0.80; baseG = COL_ICE_BLUE[1] * 0.84; baseB = COL_ICE_BLUE[2] * 0.90;
  } else if (hitMat === M_ARMOR_TRIM) {
    // Crisp high-value V-fin blades, faceplate mask, forehead hub & shoulder crest ridges
    const shade = cl01((0.20 + 0.64 * ndKey + 0.15 * ndFill) * ao * seamMul);
    if (shade < 0.48) {
      const k = shade / 0.48;
      r = mix(COL_ROYAL_BLUE[0], COL_COBALT[0], k);
      g = mix(COL_ROYAL_BLUE[1], COL_COBALT[1], k);
      b = mix(COL_ROYAL_BLUE[2], COL_ICE_BLUE[2], k);
    } else {
      const k = (shade - 0.48) / 0.52;
      r = mix(COL_COBALT[0], COL_WHITE[0], k * 0.88);
      g = mix(COL_COBALT[1], COL_WHITE[1], k * 0.90);
      b = mix(COL_ICE_BLUE[2], COL_WHITE[2], k * 0.94);
    }
    const sp = cl01(specKey * 0.55 + rimPortal * 0.38);
    r = mix(r, COL_WHITE[0], sp * 0.85);
    g = mix(g, COL_WHITE[1], sp * 0.85);
    b = mix(b, COL_WHITE[2], sp * 0.90);
    const warmBounce = ndCrim * 0.14 * sstep(-0.35, 0.35, py);
    r += COL_CRIMSON[0] * warmBounce;
    g += COL_CRIMSON[1] * warmBounce * 0.38;
    baseR = COL_ICE_BLUE[0]; baseG = COL_ICE_BLUE[1]; baseB = COL_ICE_BLUE[2];
  } else {
    // M_ARMOR_MAIN: Rich sculpted electric cobalt mecha armor with deep royal shadow planes!
    const shade = cl01((0.10 + 0.70 * ndKey + 0.16 * ndFill) * ao * seamMul);
    if (shade < 0.38) {
      const k = shade / 0.38;
      r = mix(COL_ABYSS_BLUE[0], COL_DEEP_BLUE[0], k);
      g = mix(COL_ABYSS_BLUE[1], COL_DEEP_BLUE[1], k);
      b = mix(COL_ABYSS_BLUE[2], COL_DEEP_BLUE[2], k);
    } else if (shade < 0.76) {
      const k = (shade - 0.38) / 0.38;
      r = mix(COL_DEEP_BLUE[0], COL_ROYAL_BLUE[0], k);
      g = mix(COL_DEEP_BLUE[1], COL_ROYAL_BLUE[1], k);
      b = mix(COL_DEEP_BLUE[2], COL_COBALT[2], k);
    } else {
      const k = (shade - 0.76) / 0.24;
      r = mix(COL_ROYAL_BLUE[0], COL_COBALT[0] * 1.12, k);
      g = mix(COL_ROYAL_BLUE[1], COL_COBALT[1] * 1.10, k);
      b = mix(COL_COBALT[2], COL_ICE_BLUE[2], k);
    }
    // Crisp specular edge highlights & intense launch-bay rim light separating silhouette!
    const hi = cl01(specKey * 0.56 + rimPortal * 0.72 + specFill * 0.16);
    r = mix(r, COL_WHITE[0], hi * 0.80);
    g = mix(g, COL_WHITE[1], hi * 0.84);
    b = mix(b, COL_WHITE[2], hi * 0.90);
    const crimB = ndCrim * 0.14;
    r += COL_CRIMSON[0] * crimB;
    g += COL_CRIMSON[1] * crimB * 0.32;
    baseR = COL_COBALT[0] * 0.84; baseG = COL_COBALT[1] * 0.84; baseB = COL_COBALT[2] * 0.92;
  }

  if (applyDither) {
    const bayer = ((BAYER_4X4[(pxY & 3) * 4 + (pxX & 3)] + 0.5) / 16 - 0.5) * 0.052;
    const steps = 12;
    r = Math.round(cl01(r + bayer) * steps) / steps;
    g = Math.round(cl01(g + bayer) * steps) / steps;
    b = Math.round(cl01(b + bayer) * steps) / steps;
  }

  out.r = cl01(r);
  out.g = cl01(g);
  out.b = cl01(b);
  out.baseR = cl01(baseR);
  out.baseG = cl01(baseG);
  out.baseB = cl01(baseB);
  out.nx = n[0]; out.ny = n[1]; out.nz = n[2];
  out.invZ = cl01((6.6 - t) / 4.3);
  out.clay = clay;
  out.mat = hitMat;
  out.hit = true;
}

// ============================================================================
// 3. CRISP 5x7 16-BIT BROADCAST HUD FONT & TELEMETRY OVERLAY (SIGNAL SPACE)
// ============================================================================
const HUD_FONT: Readonly<Record<string, readonly number[]>> = {
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [14, 17, 1, 6, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [14, 16, 30, 17, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 1, 14],
  A: [14, 17, 17, 31, 17, 17, 17],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  H: [17, 17, 17, 31, 17, 17, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  N: [17, 25, 21, 19, 17, 17, 17],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  Y: [17, 17, 10, 4, 4, 4, 4],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '%': [25, 25, 2, 4, 8, 19, 19],
  ' ': [0, 0, 0, 0, 0, 0, 0],
};

function paintSignalRaster(showHud: boolean, subBass: number, transient: number): Float32Array {
  const sig = new Float32Array(SIG_W * SIG_H * 3);
  const hitMask = new Uint8Array(SIG_W * SIG_H);
  const sample: SignalSample = {
    r: 0, g: 0, b: 0, baseR: 0, baseG: 0, baseB: 0,
    nx: 0, ny: 0, nz: 1, invZ: 0, clay: 0, mat: 0, hit: false,
  };

  const audioPulse = cl01(subBass * 0.7 + transient * 0.5);
  for (let y = 0; y < SIG_H; y++) {
    const v = 1.0 - ((y + 0.5) / SIG_H) * 2.0;
    for (let x = 0; x < SIG_W; x++) {
      const u = ((x + 0.5) / SIG_W) * 2.0 - 1.0;
      traceLaunchScene(u, v, sample, audioPulse, transient, x, y, true);
      const idx = y * SIG_W + x;
      const o = idx * 3;
      sig[o] = sample.r;
      sig[o + 1] = sample.g;
      sig[o + 2] = sample.b;
      hitMask[idx] = sample.hit ? 1 : 0;
    }
  }

  // Crisp 1-signal-px dark contour outline separating sculpted mecha silhouette from launch bay
  for (let y = 1; y < SIG_H - 1; y++) {
    for (let x = 1; x < SIG_W - 1; x++) {
      const idx = y * SIG_W + x;
      if (hitMask[idx]) continue;
      if (hitMask[idx - 1] || hitMask[idx + 1] || hitMask[idx - SIG_W] || hitMask[idx + SIG_W]) {
        const o = idx * 3;
        sig[o] = mix(sig[o], COL_OBS[0], 0.82);
        sig[o + 1] = mix(sig[o + 1], COL_OBS[1], 0.82);
        sig[o + 2] = mix(sig[o + 2], COL_OBS[2], 0.82);
      }
    }
  }

  if (!showHud) return sig;

  const put = (x: number, y: number, c: C3, alpha = 1.0): void => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= SIG_W || iy >= SIG_H) return;
    const o = (iy * SIG_W + ix) * 3;
    if (alpha >= 0.999) {
      sig[o] = c[0]; sig[o + 1] = c[1]; sig[o + 2] = c[2];
    } else {
      sig[o] = mix(sig[o], c[0], alpha);
      sig[o + 1] = mix(sig[o + 1], c[1], alpha);
      sig[o + 2] = mix(sig[o + 2], c[2], alpha);
    }
  };

  const fillBox = (x0: number, y0: number, w: number, h: number, c: C3, alpha = 1.0): void => {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        put(x0 + dx, y0 + dy, c, alpha);
      }
    }
  };

  const drawText = (
    s: string, x0: number, y0: number, c: C3, sc = 1, backdrop = true,
  ): void => {
    const tw = s.length * 6 * sc - sc;
    const th = 7 * sc;
    if (backdrop) {
      fillBox(x0 - 2 * sc, y0 - 2 * sc, tw + 4 * sc, th + 4 * sc, COL_OBS, 0.86);
    }
    for (let i = 0; i < s.length; i++) {
      const g = HUD_FONT[s[i]] ?? HUD_FONT[' '];
      for (let r = 0; r < 7; r++) {
        const bits = g[r];
        for (let b = 0; b < 5; b++) {
          if (bits & (16 >> b)) {
            for (let qy = 0; qy < sc; qy++) {
              for (let qx = 0; qx < sc; qx++) {
                put(x0 + (i * 6 + b) * sc + qx, y0 + r * sc + qy, c, 1.0);
              }
            }
          }
        }
      }
    }
  };

  // Top-left launch sequence block
  drawText('LAUNCH', 10, 9, COL_WHITE, 1, true);
  drawText('SEQ 07', 10, 20, [0.34, 0.64, 1.0], 1, true);

  // Top-right catapult status block
  drawText('CAT-1', 194, 9, COL_ICE_BLUE, 1, true);
  drawText('READY', 194, 20, COL_CRIMSON, 1, true);

  // Crisp crimson face lock-on corner brackets (positioned around face, cleanly clear of soaring V-fin tips!)
  const bx0 = 76, bx1 = 164, by0 = 42, by1 = 112;
  const bLen = 11;
  for (let i = 0; i < bLen; i++) {
    for (let t = 0; t < 2; t++) {
      put(bx0 + i, by0 + t, COL_CRIMSON); put(bx0 + t, by0 + i, COL_CRIMSON);
      put(bx1 - i, by0 + t, COL_CRIMSON); put(bx1 - t, by0 + i, COL_CRIMSON);
      put(bx0 + i, by1 - t, COL_CRIMSON); put(bx0 + t, by1 - i, COL_CRIMSON);
      put(bx1 - i, by1 - t, COL_CRIMSON); put(bx1 - t, by1 - i, COL_CRIMSON);
    }
  }
  for (let i = -2; i <= 2; i++) {
    put(bx0 - 3, 77 + i, COL_CRIMSON, 0.78);
    put(bx1 + 3, 77 + i, COL_CRIMSON, 0.78);
  }

  // Left margin: 10-segment sync-ratio bar gauge (top 2 bars still dark = 98% sync)
  fillBox(8, 43, 15, 77, COL_OBS, 0.68);
  for (let s = 0; s < 10; s++) {
    const sy = 113 - s * 7;
    const barCol = s < 8 ? (s > 5 ? COL_ICE_BLUE : COL_COBALT) : COL_SLATE;
    fillBox(10, sy, 11, 4, barCol, 1.0);
  }

  // Right margin: vertical catapult rail pitch ladder ticks with crimson center datum
  fillBox(219, 43, 14, 74, COL_OBS, 0.62);
  for (let s = 0; s < 11; s++) {
    const ty = 47 + s * 6;
    const isCenter = s === 5;
    const tickW = isCenter ? 10 : (s % 2 === 0 ? 7 : 4);
    const col = isCenter ? COL_CRIMSON : COL_COBALT;
    fillBox(231 - tickW, ty, tickW, isCenter ? 2 : 1, col, 1.0);
  }

  // Bottom-left: bold double-scale crimson T-03 launch countdown with crisp dark backing
  fillBox(6, 146, 52, 20, COL_OBS, 0.95);
  drawText('T-03', 9, 149, COL_CRIMSON, 2, false);
  for (let i = 0; i < 4; i++) {
    const g = HUD_FONT['T-03'[i]];
    for (let r = 1; r < 6; r++) {
      for (let b = 0; b < 5; b++) {
        if (g[r] & (16 >> b)) {
          put(9 + (i * 6 + b) * 2, 149 + r * 2, COL_HOT_RED, 0.34);
        }
      }
    }
  }

  // Bottom-right: SYNC 98% readout + framed harmonic oscilloscope box
  drawText('SYNC 98%', 168, 126, COL_WHITE, 1, true);
  const ox0 = 162, oy0 = 138, ow = 68, oh = 30;
  fillBox(ox0, oy0, ow, oh, COL_OBS, 0.90);
  fillBox(ox0, oy0, ow, 2, COL_COBALT, 0.96);
  fillBox(ox0, oy0 + oh - 2, ow, 2, COL_COBALT, 0.96);
  fillBox(ox0, oy0, 2, oh, COL_COBALT, 0.96);
  fillBox(ox0 + ow - 2, oy0, 2, oh, COL_COBALT, 0.96);
  for (let gx = ox0 + 8; gx < ox0 + ow - 4; gx += 8) {
    for (let gy = oy0 + 6; gy < oy0 + oh - 4; gy += 6) {
      put(gx, gy, COL_SLATE, 0.95);
    }
  }
  const oscAmp = 9.5 + 2.2 * transient;
  let prevY = oy0 + oh * 0.5;
  for (let dx = 3; dx < ow - 3; dx++) {
    const t = (dx - (ow - 6) * 0.5) / 14.0;
    const wy = oy0 + oh * 0.5 - oscAmp * sin(t * 4.4) * exp(-t * t * 0.85);
    const yLo = Math.floor(Math.min(prevY, wy));
    const yHi = Math.ceil(Math.max(prevY, wy));
    for (let yy = yLo; yy <= yHi; yy++) {
      put(ox0 + dx, yy, COL_WHITE, 1.0);
      put(ox0 + dx, yy + 1, COL_COBALT, 0.72);
      put(ox0 + dx, yy - 1, COL_COBALT, 0.45);
    }
    prevY = wy;
  }

  return sig;
}

// ============================================================================
// 4. CRT TUBE GEOMETRY, SEPARABLE GAUSSIAN BLOOM & MONITOR BEZEL OPTICS
// ============================================================================
function superR(dx: number, dy: number, hw: number, hh: number): number {
  const gu = dx / hw;
  const gv = dy / hh;
  const u2 = gu * gu;
  const v2 = gv * gv;
  const u10 = u2 * u2 * u2 * u2 * u2;
  const v10 = v2 * v2 * v2 * v2 * v2;
  return powPos(u10 + v10, 0.1);
}

function crtWarp(u: number, v: number): [number, number] {
  return [u * (1.0 + 0.058 * v * v), v * (1.0 + 0.072 * u * u)];
}

function separableBlur3(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  let a = new Float32Array(src);
  let b = new Float32Array(src.length);
  const invSpan = 1.0 / (2 * r + 1);

  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      const rowOff = y * w * 3;
      for (let c = 0; c < 3; c++) {
        let acc = a[rowOff + c] * (r + 1);
        for (let k = 1; k <= r; k++) {
          const xk = k < w ? k : w - 1;
          acc += a[rowOff + xk * 3 + c];
        }
        for (let x = 0; x < w; x++) {
          b[rowOff + x * 3 + c] = acc * invSpan;
          const xAdd = x + r + 1 < w ? x + r + 1 : w - 1;
          const xSub = x - r > 0 ? x - r : 0;
          acc += a[rowOff + xAdd * 3 + c] - a[rowOff + xSub * 3 + c];
        }
      }
    }
    for (let x = 0; x < w; x++) {
      const colOff = x * 3;
      for (let c = 0; c < 3; c++) {
        let acc = b[colOff + c] * (r + 1);
        for (let k = 1; k <= r; k++) {
          const yk = k < h ? k : h - 1;
          acc += b[yk * w * 3 + colOff + c];
        }
        for (let y = 0; y < h; y++) {
          a[y * w * 3 + colOff + c] = acc * invSpan;
          const yAdd = y + r + 1 < h ? y + r + 1 : h - 1;
          const ySub = y - r > 0 ? y - r : 0;
          acc += b[yAdd * w * 3 + colOff + c] - b[ySub * w * 3 + colOff + c];
        }
      }
    }
  }
  return a;
}

// Sculpted 1994 broadcast monitor outer housing in 480x360 ref coords (~33% negative space surround!)
function monitorOuterR(rx: number, ry: number): number {
  const cy = MON_CY + 7.5;
  const hw = 196;
  const hh = 150;
  const gu = (rx - MON_CX) / hw;
  const gv = (ry - cy) / hh;
  const u2 = gu * gu;
  const v2 = gv * gv;
  const u8 = u2 * u2 * u2 * u2;
  const v8 = v2 * v2 * v2 * v2;
  return powPos(u8 * u8 + v8 * v8, 0.0625);
}

// ============================================================================
// 5. GLASS-BOX PASS PEELS (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number, H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const audioPulse = cl01(subBass * 0.7 + transient * 0.5);
  const out = new Uint8Array(W * H * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  const invZ = isGeom ? new Float32Array(W * H) : null;
  const clayBuf = isGeom ? new Float32Array(W * H) : null;
  const matBuf = isGeom ? new Float32Array(W * H) : null;
  const gNx = isGeom ? new Float32Array(W * H) : null;
  const gNy = isGeom ? new Float32Array(W * H) : null;
  const gNz = isGeom ? new Float32Array(W * H) : null;

  const sample: SignalSample = {
    r: 0, g: 0, b: 0, baseR: 0, baseG: 0, baseB: 0,
    nx: 0, ny: 0, nz: 1, invZ: 0, clay: 0, mat: 0, hit: false,
  };

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const idx = py * W + px;
      const o4 = idx * 4;

      const rGlass = superR(rx - MON_CX, ry - MON_CY, GLASS_HW, GLASS_HH);
      const rOuter = monitorOuterR(rx, ry);

      if (rGlass <= 1.0) {
        const u = (rx - MON_CX) / RASTER_HW;
        const vDown = (ry - MON_CY) / RASTER_HH;
        const [wu, wvDown] = crtWarp(u, vDown);
        if (Math.abs(wu) <= 1.0 && Math.abs(wvDown) <= 1.0) {
          traceLaunchScene(wu, -wvDown, sample, audioPulse, transient, px, py, false);
          if (isBase) {
            out[o4] = cl(Math.round(sample.baseR * 255), 0, 255);
            out[o4 + 1] = cl(Math.round(sample.baseG * 255), 0, 255);
            out[o4 + 2] = cl(Math.round(sample.baseB * 255), 0, 255);
            out[o4 + 3] = 255;
          } else if (isNorm) {
            const shMod = sample.hit ? (0.64 + 0.36 * sample.clay) : 0.45;
            out[o4] = cl(Math.round((sample.nx * 0.5 + 0.5) * shMod * 255), 0, 255);
            out[o4 + 1] = cl(Math.round((sample.ny * 0.5 + 0.5) * shMod * 255), 0, 255);
            out[o4 + 2] = cl(Math.round((sample.nz * 0.5 + 0.5) * shMod * 255), 0, 255);
            out[o4 + 3] = 255;
          } else {
            invZ![idx] = sample.invZ;
            clayBuf![idx] = sample.clay;
            matBuf![idx] = sample.mat;
            gNx![idx] = sample.nx;
            gNy![idx] = sample.ny;
            gNz![idx] = sample.nz;
          }
        } else {
          if (isBase) {
            out[o4] = 9; out[o4 + 1] = 11; out[o4 + 2] = 16; out[o4 + 3] = 255;
          } else if (isNorm) {
            const gn = unit3((rx - MON_CX) / 420, -(ry - MON_CY) / 420, 1.0);
            out[o4] = cl(Math.round((gn[0] * 0.5 + 0.5) * 90), 0, 255);
            out[o4 + 1] = cl(Math.round((gn[1] * 0.5 + 0.5) * 90), 0, 255);
            out[o4 + 2] = cl(Math.round((gn[2] * 0.5 + 0.5) * 90), 0, 255);
            out[o4 + 3] = 255;
          } else {
            invZ![idx] = 0.04; clayBuf![idx] = 0.06; matBuf![idx] = M_GLASS_RIM;
            gNx![idx] = 0; gNy![idx] = 0; gNz![idx] = 1;
          }
        }
      } else if (rOuter <= 1.0) {
        const isLip = rGlass < 1.095;
        const dx = rx - MON_CX;
        const dy = ry - MON_CY;
        const dl = Math.hypot(dx, dy) || 1;
        const bn = isLip
          ? unit3(-(dx / dl) * 0.65, (dy / dl) * 0.65, 0.75)
          : (rOuter > 0.96 ? unit3((dx / dl) * 0.55, -(dy / dl) * 0.55, 0.82) : unit3(0, 0, 1));
        const lit = cl01(0.24 + 0.55 * Math.max(0, dot3(bn, L_KEY)));

        if (isBase) {
          const ledD = Math.hypot(rx - 372, ry - 312);
          if (ledD < 3.4) {
            out[o4] = 255; out[o4 + 1] = 82; out[o4 + 2] = 56; out[o4 + 3] = 255;
          } else {
            const c = isLip ? 0.85 : 1.0;
            out[o4] = Math.round(COL_SLATE[0] * c * 255);
            out[o4 + 1] = Math.round(COL_SLATE[1] * c * 255);
            out[o4 + 2] = Math.round(COL_SLATE[2] * c * 255);
            out[o4 + 3] = 255;
          }
        } else if (isNorm) {
          const sh = isLip ? 0.68 : 0.52;
          out[o4] = cl(Math.round((bn[0] * 0.5 + 0.5) * sh * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((bn[1] * 0.5 + 0.5) * sh * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((bn[2] * 0.5 + 0.5) * sh * 255), 0, 255);
          out[o4 + 3] = 255;
        } else {
          invZ![idx] = isLip ? 0.72 : 0.84;
          clayBuf![idx] = lit * (isLip ? 0.44 : 0.32);
          matBuf![idx] = isLip ? M_GLASS_RIM : M_BEZEL;
          gNx![idx] = bn[0]; gNy![idx] = bn[1]; gNz![idx] = bn[2];
        }
      } else {
        if (isBase || isNorm) {
          out[o4] = 6; out[o4 + 1] = 7; out[o4 + 2] = 10; out[o4 + 3] = 255;
        } else {
          invZ![idx] = 0; clayBuf![idx] = 0.02; matBuf![idx] = M_VOID;
          gNx![idx] = 0; gNy![idx] = 0; gNz![idx] = 1;
        }
      }
    }
  }

  if (isGeom) {
    const at = (arr: Float32Array, x: number, y: number): number =>
      arr[cl(y, 0, H - 1) * W + cl(x, 0, W - 1)];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        let sxx = 0, syy = 0;
        const acc = (arr: Float32Array, wgt: number): void => {
          const gx = (at(arr, x + 1, y - 1) + 2 * at(arr, x + 1, y) + at(arr, x + 1, y + 1)
            - at(arr, x - 1, y - 1) - 2 * at(arr, x - 1, y) - at(arr, x - 1, y + 1)) * wgt;
          const gy = (at(arr, x - 1, y + 1) + 2 * at(arr, x, y + 1) + at(arr, x + 1, y + 1)
            - at(arr, x - 1, y - 1) - 2 * at(arr, x, y - 1) - at(arr, x + 1, y - 1)) * wgt;
          sxx += gx * gx;
          syy += gy * gy;
        };
        acc(invZ!, 9.5);
        acc(gNx!, 0.65);
        acc(gNy!, 0.65);
        acc(gNz!, 0.65);
        acc(matBuf!, 0.42);
        const edge = sstep(1.15, 3.0, Math.sqrt(sxx + syy));
        const c = clayBuf![idx];
        const m = matBuf![idx];
        const isHotEdge = m === M_VISOR_OPTIC || m === M_CRIMSON_EMIT || m === M_CRIMSON_ARMOR;
        const edgeCol = isHotEdge ? COL_CRIMSON : COL_COBALT;
        const o4 = idx * 4;
        const br = mix(8, 224, c);
        const bg = mix(10, 232, c);
        const bb = mix(16, 245, c);
        out[o4] = cl(Math.round(mix(br, edgeCol[0] * 255, edge * 0.65)), 0, 255);
        out[o4 + 1] = cl(Math.round(mix(bg, edgeCol[1] * 255, edge * 0.65)), 0, 255);
        out[o4 + 2] = cl(Math.round(mix(bb, edgeCol[2] * 255, edge * 0.65)), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  return out;
}

// ============================================================================
// 6. FULL PHYSICAL CRT SHADOW-MASK & BROADCAST MONITOR PRINT RENDERER
// ============================================================================
function renderC14(W = REF_W, H = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1.0 / view.s;

  // ---- PASS 1 & 2: 3D RAYMARCHED MECHA LAUNCH SIGNAL + HUD ----
  const sig = paintSignalRaster(showHud, subBass, transient);

  // Convert signal into linear beam-current space (fast gamma ~2.25 via x*x*(0.22+0.78*x) for deep punchy contrast!)
  const scanLin = new Float32Array(SIG_W * CRT_SCANLINES * 3);
  const rowRatio = SIG_H / CRT_SCANLINES;
  for (let l = 0; l < CRT_SCANLINES; l++) {
    const sy0 = l * rowRatio;
    const sy1 = (l + 1) * rowRatio;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(SIG_H - 1, Math.floor(sy1));
    for (let x = 0; x < SIG_W; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0, wAcc = 0;
      for (let iy = iy0; iy <= iy1; iy++) {
        const w = Math.min(sy1, iy + 1) - Math.max(sy0, iy);
        if (w <= 0) continue;
        const o = (iy * SIG_W + x) * 3;
        const sr = sig[o], sg = sig[o + 1], sb = sig[o + 2];
        rAcc += sr * sr * (0.22 + 0.78 * sr) * w;
        gAcc += sg * sg * (0.22 + 0.78 * sg) * w;
        bAcc += sb * sb * (0.22 + 0.78 * sb) * w;
        wAcc += w;
      }
      const invW = wAcc > 1e-6 ? 1.0 / wAcc : 1.0;
      const dO = (l * SIG_W + x) * 3;
      scanLin[dO] = rAcc * invW;
      scanLin[dO + 1] = gAcc * invW;
      scanLin[dO + 2] = bAcc * invW;
    }
  }

  const sampleLine = (l: number, xs: number, c: number): number => {
    const p = xs - 0.5;
    const i = Math.floor(p);
    const f = cl01((p - i - 0.5) * 1.62 + 0.5);
    const i0 = i < 0 ? 0 : i >= SIG_W ? SIG_W - 1 : i;
    const i1 = i + 1 < 0 ? 0 : i + 1 >= SIG_W ? SIG_W - 1 : i + 1;
    const rowO = l * SIG_W * 3;
    return scanLin[rowO + i0 * 3 + c] * (1.0 - f) + scanLin[rowO + i1 * 3 + c] * f;
  };

  // ---- PASS 3A: ELECTRON-BEAM GAUSSIAN SCANLINES + RADIAL MISCONVERGENCE ----
  const N = W * H;
  const beam = new Float32Array(N * 3);
  const beamGain = 1.0 + 0.14 * bodyEnergy + 0.10 * transient;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const vRaw = (ry - MON_CY) / RASTER_HH;
    if (Math.abs(vRaw) > 1.08) continue;

    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const uRaw = (rx - MON_CX) / RASTER_HW;
      if (Math.abs(uRaw) > 1.08) continue;

      const [uu, vv] = crtWarp(uRaw, vRaw);
      if (Math.abs(uu) > 1.0 || Math.abs(vv) > 1.0) continue;

      const edgeFade = (1.0 - sstep(0.975, 1.0, Math.abs(uu))) * (1.0 - sstep(0.975, 1.0, Math.abs(vv)));

      const sx = ((uu + 1.0) * 0.5) * SIG_W;
      const sy = ((vv + 1.0) * 0.5) * CRT_SCANLINES;
      const j0 = Math.floor(sy - 0.5);

      const rad2 = uu * uu + vv * vv;
      const convR = 0.58 * uu * (0.18 + 0.82 * rad2);
      const convB = -0.48 * uu * (0.18 + 0.82 * rad2);
      const convYvR = 0.08 * vv * rad2;
      const convYvB = -0.07 * vv * rad2;

      const o = (py * W + px) * 3;
      for (let c = 0; c < 3; c++) {
        const xs = sx + (c === 0 ? convR : c === 2 ? convB : 0);
        const ys = sy + (c === 0 ? convYvR : c === 2 ? convYvB : 0);
        let acc = 0;
        for (let l = j0 - 1; l <= j0 + 2; l++) {
          if (l < 0 || l >= CRT_SCANLINES) continue;
          const I = sampleLine(l, xs, c);
          // Crisp macro scanline beam: clean dark groove in shadows, plump blooming phosphor in highlights!
          const w = 0.27 + 0.25 * Math.sqrt(cl01(I));
          const d = ys - (l + 0.5);
          acc += I * exp((-0.5 * d * d) / (w * w));
        }
        beam[o + c] = acc * edgeFade * beamGain;
      }
    }
  }

  // ---- PASS 3B: TWO-SCALE PHOSPHOR HALATION & WIDE INTERNAL GLASS GLOW ----
  const halo = separableBlur3(beam, W, H, Math.max(1, Math.round(2.0 * invS)));
  const glow = separableBlur3(beam, W, H, Math.max(3, Math.round(7.5 * invS)));

  // ---- PASS 3C: COMPOSITE CURVED GLASS FACE, APERTURE GRILLE, DAMPER WIRES & SCULPTED BEZEL ----
  const out = new Uint8Array(N * 4);
  const rng = new Xoshiro128(0xc14a94);
  const obsLin: C3 = [COL_OBS[0] * COL_OBS[0], COL_OBS[1] * COL_OBS[1], COL_OBS[2] * COL_OBS[2]];

  // Reference-locked RGB aperture-grille triad pitch (3.0 ref-px per R|G|B triad)
  const triadRefPx = 3.0;
  const LED_RX = 371.0;
  const LED_RY = 312.0;
  const KNOB_X = [108, 134, 160];
  const KNOB_Y = 312.0;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const dyMon = ry - MON_CY;

    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const dxMon = rx - MON_CX;
      const o3 = (py * W + px) * 3;
      const o4 = (py * W + px) * 4;

      const rGlass = superR(dxMon, dyMon, GLASS_HW, GLASS_HH);
      const rOuter = monitorOuterR(rx, ry);

      let cr = 0, cg = 0, cb = 0;

      if (rGlass <= 1.0) {
        // ---- INSIDE CURVED CRT GLASS FACE ----
        const u = dxMon / RASTER_HW;
        const v = dyMon / RASTER_HH;
        const [uu, vv] = crtWarp(u, v);

        // Twin horizontal aperture-grille tension damper wires at +/-1/3 active screen height
        const dWireTop = Math.abs((vv + 1.0 / 3.0) * RASTER_HH);
        const dWireBot = Math.abs((vv - 1.0 / 3.0) * RASTER_HH);
        const wireMin = Math.min(dWireTop, dWireBot);
        const damper = 1.0 - 0.40 * exp(-(wireMin * wireMin) / 0.28);

        // Subtle camera rolling-shutter sweep band caught mid-refresh
        const shutter = 1.0 - 0.07 * exp(-(vv - 0.44) * (vv - 0.44) * 24.0);

        // CRT phosphor corner falloff + recessed curved glass edge shadow
        const g2u = (dxMon / GLASS_HW) ** 2;
        const g2v = (dyMon / GLASS_HH) ** 2;
        const vig = (1.0 - 0.22 * (g2u * g2u + g2v * g2v)) * (1.0 - 0.32 * sstep(0.955, 1.0, rGlass));

        // Crisp reference-locked RGB aperture-grille phosphor stripes (silky optical sparkle, zero salt-and-pepper!)
        const grillePhase = fract(((dxMon * (1.0 + 0.025 * v * v)) + MON_CX) / triadRefPx);
        const dSr = ((grillePhase - 0.1667 + 1.5) % 1.0) - 0.5;
        const dSg = ((grillePhase - 0.5000 + 1.5) % 1.0) - 0.5;
        const dSb = ((grillePhase - 0.8333 + 1.5) % 1.0) - 0.5;
        const stripeR = 0.44 + 0.88 * exp(-dSr * dSr * 34.0);
        const stripeG = 0.44 + 0.88 * exp(-dSg * dSg * 34.0);
        const stripeB = 0.44 + 0.88 * exp(-dSb * dSb * 34.0);

        // ---- PHYSICAL CURVED-GLASS ROOM LIGHT GLARE (CONVEX DOME REFLECTION + DOUBLE-GLASS GHOST) ----
        // Analytic 3D convex CRT glass normal (curves more steeply toward the tube shoulders & corners)
        const gnx = u * (0.34 + 0.14 * g2u);
        const gny = v * (0.28 + 0.12 * g2v);
        const gInvL = 1.0 / Math.hypot(gnx, gny, 1.0);
        const nxG = gnx * gInvL;
        const nyG = gny * gInvL;
        const nzG = gInvL;
        // Reflected view ray R from camera (0, 0, -1) off convex glass normal
        const reflX = 2.0 * nzG * nxG;
        const reflY = 2.0 * nzG * nyG;

        // Practical overhead room lamp positioned upper-left of the room:
        // maps via convex glass reflection into a crisp, dome-stretched elliptical glare reflection
        // matching the glowing overhead lamp diffuser (keeps center mecha optics & LAUNCH/SEQ 07 readable!).
        const lx0 = reflX + 0.48;
        const ly0 = reflY + 0.43;
        const fx = lx0 * 0.88 - ly0 * 0.47;
        const fy = lx0 * 0.47 + ly0 * 0.88;
        // Dome-stretched glossy elliptical reflection of the glowing room lamp diffuser
        const lampEllip = Math.hypot(fx / 0.145, fy / 0.068);
        const lampCore = exp(-(lampEllip * lampEllip) * 2.1);
        const lampBloom = exp(-(lampEllip * lampEllip) * 0.42);

        // Secondary internal-surface double-bounce ghost inside thick leaded CRT glass (offset slightly inward)
        const gx0 = reflX + 0.39;
        const gy0 = reflY + 0.35;
        const gfx = gx0 * 0.88 - gy0 * 0.47;
        const gfy = gx0 * 0.47 + gy0 * 0.88;
        const gEllip = Math.hypot(gfx / 0.135, gfy / 0.062);
        const glassGhost = exp(-(gEllip * gEllip) * 1.45) * 0.30;

        // Subtle curved ceiling/room ambient softbox sheen + diagonal optical veiling glare + Fresnel glass rim
        const streakD = fx * 0.24 + fy * 0.97;
        const glareStreak = exp(-(streakD * streakD) / 0.028) * exp(-(fx * fx) / 0.20) * 0.052;
        const fresnelGlass = powPos(1.0 - nzG, 2.2);
        const glassRim = (0.052 * sstep(0.84, 0.995, rGlass) + 0.032 * fresnelGlass) * cl01(-u * 0.62 - v * 0.78 + 0.22);

        const fWeight = 0.72 + 0.55 * fresnelGlass;
        const glareSpec = (lampCore * 0.30 + lampBloom * 0.095 + glassGhost * 0.085 + glareStreak) * fWeight + glassRim;
        const glareVeil = 0.018 * exp(-((u + 0.56) ** 2 * 4.0 + (v + 0.62) ** 2 * 9.0));
        const sheen = glareSpec + glareVeil;

        const bR = beam[o3], bG = beam[o3 + 1], bB = beam[o3 + 2];
        const hR = halo[o3], hG = halo[o3 + 1], hB = halo[o3 + 2];
        const gR = glow[o3], gG = glow[o3 + 1], gB = glow[o3 + 2];

        const satR = cl01(bR * 0.85);
        const satG = cl01(bG * 0.85);
        const satB = cl01(bB * 0.85);
        const mR = mix(stripeR, 1.14, satR * 0.42);
        const mG = mix(stripeG, 1.14, satG * 0.42);
        const mB = mix(stripeB, 1.14, satB * 0.42);

        // Physical CRT phosphor excitation cutoff & smoked-glass halation (keeps unlit blacks velvety & edges crisp!)
        const hGateR = hR * sstep(0.10, 0.34, hR);
        const hGateG = hG * sstep(0.10, 0.34, hG);
        const hGateB = hB * sstep(0.10, 0.34, hB);
        const gGateR = gR * sstep(0.13, 0.42, gR);
        const gGateG = gG * sstep(0.13, 0.42, gG);
        const gGateB = gB * sstep(0.13, 0.42, gB);

        const rawR = (bR * mR * 3.10 * damper + hGateR * 0.45 + gGateR * 0.20) * shutter * vig;
        const rawG = (bG * mG * 3.10 * damper + hGateG * 0.45 + gGateG * 0.20) * shutter * vig;
        const rawB = (bB * mB * 3.10 * damper + hGateB * 0.45 + gGateB * 0.20) * shutter * vig;
        // CRT phosphor beam-current deadzone cutoff (< 0.028 linear energy stays clean dark smoked glass!)
        const eMax = Math.max(rawR, rawG, rawB);
        const cut = sstep(0.022, 0.068, eMax);
        const eR = rawR * cut;
        const eG = rawG * cut;
        const eB = rawB * cut;

        // Crisp cool-white room light reflection tint (#F5F7FF with subtle glass edge dispersion)
        cr = obsLin[0] + (1.0 - exp(-eR * 1.56)) + sheen * 0.94;
        cg = obsLin[1] + (1.0 - exp(-eG * 1.56)) + sheen * 0.97;
        cb = obsLin[2] + (1.0 - exp(-eB * 1.56)) + sheen * 1.08;
      } else if (rOuter <= 1.0) {
        // ---- AUTHENTIC DARK-STUDIO 1994 BROADCAST MONITOR BEZEL, ROOM LIGHT KEY & LIVE SPILL LIP ----
        const dl = Math.hypot(dxMon, dyMon) || 1;
        const ux = dxMon / dl;
        const uy = dyMon / dl;
        // Inner recessed bezel lip faces inward toward the tube (lower-right inner lip faces the upper-left room light!)
        const lipLight = cl01((ux * 0.58 + uy * 0.81) * 0.72 + 0.28);
        // Outer rounded bezel shoulder faces outward (upper-left outer corner catches direct specular from the room light!)
        const outerKey = cl01((-ux * 0.62 - uy * 0.78) * 0.78 + 0.22);

        const lipBand = 1.0 - sstep(1.0, 1.088, rGlass);
        const sgD = (rGlass - 1.088) * 44.0;
        const stepGroove = exp(-sgD * sgD);

        // Sample spatially-varying live chromatic light spill from the nearest active screen edge!
        const spillScale = 0.94 / rGlass;
        const sxRef = MON_CX + dxMon * spillScale;
        const syRef = MON_CY + dyMon * spillScale;
        const spx = cl(Math.round((sxRef - view.ox) * invS - 0.5), 0, W - 1);
        const spy = cl(Math.round((syRef - view.oy) * invS - 0.5), 0, H - 1);
        const sO = (spy * W + spx) * 3;
        const spillDecay = exp(-(rGlass - 1.0) * 58.0);
        const lipSpill = lipBand * spillDecay;
        const spR = (glow[sO] * 1.25 + halo[sO] * 0.65) * lipSpill;
        const spG = (glow[sO + 1] * 1.25 + halo[sO + 1] * 0.65) * lipSpill;
        const spB = (glow[sO + 2] * 1.25 + halo[sO + 2] * 0.65) * lipSpill;

        // Subtle tactile molded matte-black ABS pebble grain
        const absGrain = (vnoise2(rx * 1.25, ry * 1.25, 19) - 0.5) * 0.0014;

        // Direct specular highlight from the upper-left room light grazing the top-left TV bezel corner & chamfer!
        const roomCornerD = Math.hypot((rx - 74) / 105, (ry - 46) / 68);
        const roomBezelPool = exp(-(roomCornerD * roomCornerD) * 1.45);
        const outerChamfer = sstep(0.950, 0.994, rOuter);
        const outerRim = outerChamfer * (0.002 + 0.006 * outerKey + 0.055 * powPos(outerKey, 3.0) * roomBezelPool);
        const edgeAA = 1.0 - sstep(0.992, 1.0, rOuter);

        // Deep matte-black broadcast chassis with coherent directional falloff from the upper-left room light
        const plasticGrad = 0.0018 + 0.0022 * cl01(0.55 - (dxMon / 400 + dyMon / 320) * 0.45) + 0.0095 * roomBezelPool;
        const stepHi = stepGroove * (0.0032 * (1.0 - lipLight) + 0.012 * roomBezelPool);
        // Lower-right inner bevel lip catches a crisp grazing highlight from the upper-left room light!
        const lipRoomCatch = lipBand * (0.0035 + 0.016 * powPos(lipLight, 2.2));

        // Recessed lower broadcast control chin (subtle dark-room rim catches on knobs, power switch & vents)
        let chinMod = 0;
        const inChin = ry > 299 && ry < 324 && Math.abs(rx - MON_CX) < 164;
        if (inChin) {
          const grD = (ry - 301.0) * 1.6;
          chinMod -= exp(-grD * grD) * 0.0018;
          if (Math.abs(rx - 78) < 7.5 && Math.abs(ry - KNOB_Y) < 4.2) {
            const pEdge = Math.max(Math.abs(rx - 78) / 7.5, Math.abs(ry - KNOB_Y) / 4.2);
            chinMod += pEdge > 0.78 ? 0.0038 : -0.0014;
          }
          for (let ki = 0; ki < KNOB_X.length; ki++) {
            const kdx = rx - KNOB_X[ki];
            const kdy = ry - KNOB_Y;
            const kd = Math.hypot(kdx, kdy);
            if (kd < 6.2) {
              const krD = (kd - 5.0) * 1.6;
              const kRim = exp(-krD * krD);
              const kTop = cl01((-kdx - kdy) / 8.0);
              chinMod += kd < 4.4 ? (-0.0012 + 0.0032 * kTop) : kRim * 0.0036 * kTop;
            }
          }
          if (rx > 206 && rx < 308 && Math.abs(ry - KNOB_Y) < 4.8) {
            const slit = Math.abs(fract((rx - 206) / 5.0) - 0.5);
            if (slit < 0.24) chinMod -= 0.0022;
          }
        }

        const baseCol = Math.max(0.0008, plasticGrad + absGrain + lipRoomCatch + stepHi + outerRim + chinMod);
        const bezelR = baseCol * 0.84 + spR * 0.96;
        const bezelG = baseCol * 0.91 + spG * 0.96;
        const bezelB = baseCol * 1.15 + spB * 1.05;

        cr = mix(obsLin[0], bezelR, edgeAA);
        cg = mix(obsLin[1], bezelG, edgeAA);
        cb = mix(obsLin[2], bezelB, edgeAA);

        // Iconic lower-right glowing crimson broadcast tally LED in a tiny machined dark ring!
        const ldx = rx - LED_RX;
        const ldy = ry - LED_RY;
        const ld2 = ldx * ldx + ldy * ldy;
        const ld = Math.sqrt(ld2);
        if (ld < 20.0) {
          const lrD = (ld - 4.4) * 1.8;
          const bezelRing = exp(-lrD * lrD) * 0.010 * cl01((-ldx - ldy) / 6.0);
          const ledCore = exp(-ld2 / 3.2);
          const ledHalo = exp(-ld2 / 18.0) * 0.22;
          const ledPulse = 1.0 + 0.14 * transient;
          cr += bezelRing + (ledCore * 1.42 + ledHalo * 0.95) * ledPulse;
          cg += bezelRing + (ledCore * 0.26 + ledHalo * 0.08) * ledPulse;
          cb += bezelRing * 1.2 + (ledCore * 0.10 + ledHalo * 0.03) * ledPulse;
        }
      } else {
        // ---- DARK BROADCAST ROOM: PRACTICAL UPPER-LEFT LAMP FIXTURE, VOLUMETRIC BEAM & DESK GROUNDING ----
        // Unclipped seamless practical overhead/wall lamp centered at (26, 22) angled down-right toward the CRT!
        const rlx = rx - 26.0;
        const rly = ry - 22.0;
        // Local coordinates rotated along lamp beam axis (pointing down-right: +0.74, +0.67)
        const bAx = rlx * 0.74 + rly * 0.67; // distance forward along beam
        const bPr = -rlx * 0.67 + rly * 0.74; // perpendicular distance across beam

        // Sculpted 3D-shaded dark anodized metal pendant lamp hood (smooth AA silhouette, seamless in all aspects!)
        const shadeT = cl01((-bAx) / 26.0);
        // Smooth bell-curved studio lamp dome widening gracefully toward the frosted diffuser rim
        const shadeHalfW = 4.6 + 8.6 * powPos(1.0 - shadeT, 0.68);
        const edgeDist = Math.abs(bPr) - shadeHalfW;
        const backDist = -26.0 - bAx;
        const frontDist = bAx - 0.6;
        const hoodSdf = Math.max(edgeDist, backDist, frontDist);
        const hoodMask = 1.0 - sstep(-0.7, 0.7, hoodSdf);
        let shadeLit = 0;
        if (hoodMask > 0.001) {
          const sideNorm = cl(bPr / (shadeHalfW || 1), -1, 1);
          const cylZ = Math.sqrt(Math.max(0.02, 1.0 - sideNorm * sideNorm));
          // 3D cylindrical satin metal highlight + warm lip rim glow right next to the bulb mouth
          const metalSpec = powPos(cl01(cylZ * 0.65 - sideNorm * 0.75), 3.2) * 0.024;
          const mouthBounce = exp(-(bAx * bAx) / 14.0) * 0.042 * (0.4 + 0.6 * cylZ);
          shadeLit = (0.0022 + metalSpec + mouthBounce) * hoodMask;
        }
        // Subtle vertical power cord rising cleanly from top of the studio lamp socket (seamless into 9:16 ceiling)
        if (ry < 13.0) {
          const cordD = Math.abs(rx - 13.5);
          const cordMask = (1.0 - sstep(0.6, 1.8, cordD)) * (1.0 - hoodMask);
          shadeLit += cordMask * 0.0065;
        }

        // Glowing frosted elliptical lamp bulb/diffuser mouth right at bAx ~ 0.8, |bPr| < 11.5
        const mouthEllip = Math.hypot((bAx - 0.8) / 3.8, bPr / 11.2);
        const lampDiffuser = (exp(-(mouthEllip * mouthEllip) * 1.45) * 0.96 + exp(-(mouthEllip * mouthEllip) * 0.22) * 0.16) * (1.0 - hoodMask * 0.85);

        // Smooth, completely unclipped volumetric light cone pouring down-right across the dark room toward the TV!
        const coneAlong = Math.max(0, bAx) / 190.0;
        const coneWidth = 12.0 + Math.max(0, bAx) * 0.58;
        const conePerp = bPr / coneWidth;
        const beamCone =
          sstep(-1.5, 11.0, bAx)
          * exp(-(conePerp * conePerp) * 1.65)
          * exp(-coneAlong * 2.10)
          * 0.040
          * (1.0 - hoodMask);

        // Soft atmospheric bloom around the lamp mouth
        const lampHalo = exp(-(rlx * rlx + rly * rly) / 2800.0) * 0.030 * (1.0 - hoodMask * 0.75);

        // Whisper-subtle dark desk / studio console surface below the TV (ry > 327) catching faint tally LED & screen bounce!
        let deskR = 0, deskG = 0, deskB = 0;
        if (ry > 327.0) {
          const dyDesk = ry - 327.0;
          const dxDeskW = (rx - MON_CX) / 220.0;
          const deskHorizon = exp(-(dyDesk * dyDesk) / 14.0) * 0.0038 * exp(-(dxDeskW * dxDeskW));
          const deskFalloff = exp(-dyDesk / 26.0);
          // Soft cobalt bounce from screen bottom onto dark tabletop
          const dxScr = (rx - MON_CX) / 118.0;
          const scrRefl = exp(-(dxScr * dxScr)) * deskFalloff * 0.011;
          // Soft crimson reflection of the tally LED on the dark tabletop directly beneath it!
          const dxLed = (rx - LED_RX) / 16.0;
          const dyLed = (dyDesk - 4.0) / 14.0;
          const ledRefl = exp(-(dxLed * dxLed)) * exp(-(dyLed * dyLed)) * 0.042;
          deskR = deskHorizon * 0.8 + scrRefl * 0.22 + ledRefl * 1.05;
          deskG = deskHorizon * 0.9 + scrRefl * 0.52 + ledRefl * 0.16;
          deskB = deskHorizon * 1.2 + scrRefl * 1.15 + ledRefl * 0.08;
        }

        const roomGlow = shadeLit + lampDiffuser + beamCone + lampHalo;
        cr = obsLin[0] + roomGlow * 0.95 + deskR;
        cg = obsLin[1] + roomGlow * 0.97 + deskG;
        cb = obsLin[2] + roomGlow * 1.06 + deskB;
      }

      const lumaLin = cr * 0.299 + cg * 0.587 + cb * 0.114;
      const grainAmp = lumaLin > 0.010 ? 0.008 : 0.0;
      const n = (rng.nextFloat() - 0.5) * grainAmp;

      const rr = cl01(Math.sqrt(cl01(cr)) + n);
      const gg = cl01(Math.sqrt(cl01(cg)) + n);
      const bb = cl01(Math.sqrt(cl01(cb)) + n);

      out[o4] = Math.round(Math.max(COL_OBS[0], rr) * 255);
      out[o4 + 1] = Math.round(Math.max(COL_OBS[1], gg) * 255);
      out[o4 + 2] = Math.round(Math.max(COL_OBS[2], bb) * 255);
      out[o4 + 3] = 255;
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'C14',
  id: 'crt_shadow_mask',
  title: 'CRT Phosphor Shadow-Mask',
  subject:
    'Catapult T-03: Unit-07 "Hoshikage" Launch Readout — macro-photographed 1994 broadcast CRT monitor with a sculpted 3D cobalt-and-crimson V-fin mecha bust, blazing twin visor optics, perspective catapult launch bay, barrel-warped Gaussian scanlines, RGB aperture-grille phosphor stripes, horizontal tension damper wires, curved glass sheen, live chromatic bezel spill, and glowing tally LED',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderC14(width, height, opts),
};
