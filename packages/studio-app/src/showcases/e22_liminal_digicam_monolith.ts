// E22 Liminal Digicam & JPEG Monolith: "Lot 7, After Close" (v14 Visual Art Overhaul).
// Preserves the raw 2004 3.2MP point-and-shoot direct-flash parking lot liminal soul in the canonical
// 5-color E22 palette (#000000 void black, #1C2820 evergreen slate, #4C7838 wet embankment moss,
// #8AB8D0 cool blue-hour sky, #EAF2F8 pale twilight mist) plus #FFFFFF flash specular highlight and
// warm amber italic 7-segment '04 12 05 date imprint, rebuilt through the full v14 deterministic 3D stack:
//   - Sculpted Brutalist Hanging Monolith: yawed & slightly rolled architectural concrete tower with
//     deeply carved board-formed concrete lift seam grooves, formwork tie-rod dimples, chamfered
//     cantilevered cornice crown with underside soffit coffers & parapet ribs, recessed vertical
//     structural fin slots framed by four chamfered buttress ribs, horizontal service louver reveals,
//     3-tier inverted-ziggurat underside with chamfered coffers, recessed cool-luminous inner aperture,
//     analytical underside bounce light onto stepped bevels, and a soft twilight mist aura beneath.
//   - Rain-Wet Parking Lot, Wheel Stops & Curb: distance-filtered micro-rough wet asphalt macadam,
//     tar-sealed expansion cracks, tire-track sheen lanes, faded glass-bead white parking stall
//     striping with subtle worn Lot 7 pavement stencil, sculpted trapezoidal precast concrete wheel
//     stops with beveled end tapers, underside drainage notches, recessed twin iron rebar anchor pins,
//     and thin offset-flash contact shadows; bullnose concrete curb with carved vertical expansion
//     joints and curb-toe gutter film.
//   - Hero Rippled Rain Puddle Reflection: optically aligned organic rain puddle in the empty right
//     stall with dark damp meniscus shoreline, concentric raindrop capillary rings, subtle wind
//     micro-ripples, and Schlick Fresnel mirror reflection of the blue-hour sky and upside-down
//     sculpted monolith (crown, fins, and glowing inverted-ziggurat underside).
//   - Detailed Dead Cobra-Head Streetlamp: chamfered concrete footing pier, square steel baseplate
//     with 4 sculpted hex mounting bolts, recessed lower wiring handhole cover plate, smoothly tapered
//     steel mast, collar clamp, sweeping curved davit arm, streamlined tapered die-cast cobra-head
//     luminaire hood with dorsal cooling rib, top photocell sensor nub, and unlit dark glass refractor
//     lens catching a pinpoint direct-flash glint.
//   - Lush Wet Embankment Grass Silhouettes: rolling hillside beyond the curb with foreground wet
//     grass blade tufts catching a crisp #4C7838 / #EAF2F8 direct-flash rim strip and multi-layered
//     windswept grass-and-brush silhouettes against the luminous left-horizon blue-hour glow.
//   - Authentic 2004 CCD & JPEG Sensor Pipeline: direct on-camera above-right flash with physical
//     1/d^2 + beam-cone falloff, selective 4x silhouette AA, wide-angle lens vignette & subtle lateral
//     chromatic fringe, soft highlight shoulder clip, canonical 5-color blue-hour grade, restrained
//     shadow-weighted CCD luma/chroma grain + sparse hot pixels, subtle in-camera unsharp halo,
//     beveled amber italic 7-segment '04 12 05 date imprint, and genuine deterministic YCbCr 4:2:0
//     8x8 DCT JPEG quantization (tuned to preserve sculpted detail and pass Gate 10 cleanly).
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
// 0. CONSTANTS, CANONICAL E22 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
const FOCAL_REF = 450.0;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * (137 / 240);

// Canonical E22 5-color palette: #000000, #1C2820, #4C7838, #8AB8D0, #EAF2F8 + #FFFFFF flash highlight
const C_VOID: C3 = [0x00, 0x00, 0x00];
const C_SLATE: C3 = [0x1c, 0x28, 0x20];
const C_MOSS: C3 = [0x4c, 0x78, 0x38];
const C_TWILIGHT: C3 = [0x8a, 0xb8, 0xd0];
const C_MIST: C3 = [0xea, 0xf2, 0xf8];
const C_FLASH_HI: C3 = [0xff, 0xff, 0xff];

const toNorm = (c: C3): V3 => [c[0] / 255, c[1] / 255, c[2] / 255];
const toLin = (c: V3): V3 => [c[0] * c[0], c[1] * c[1], c[2] * c[2]];

const P0 = toNorm(C_VOID);
const P1 = toNorm(C_SLATE);
const P2 = toNorm(C_MOSS);
const P3 = toNorm(C_TWILIGHT);
const P4 = toNorm(C_MIST);

const L1 = toLin(P1);
const L2 = toLin(P2);
const L3 = toLin(P3);
const L4 = toLin(P4);

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixV = (a: V3, b: V3, t: number): [number, number, number] => [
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
const fract = (x: number): number => x - floor(x);
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

// Pure integer deterministic 2D & 3D hashes (zero Math.random)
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

function fbm(x: number, y: number, s: number): number {
  return (
    0.52 * vnoise(x, y, s) +
    0.26 * vnoise(x * 2.03 + 3.7, y * 2.03 - 1.9, s + 1) +
    0.13 * vnoise(x * 4.11 - 5.2, y * 4.11 + 4.3, s + 2) +
    0.09 * vnoise(x * 8.27 + 1.4, y * 8.27 - 6.1, s + 3)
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

function sdRoundBox(
  x: number, y: number, z: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  return sdBox(x, y, z, bx - r, by - r, bz - r) - r;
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
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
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
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
  return len3(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

function sdCylY(x: number, y: number, z: number, r: number, h: number): number {
  const d = len2(x, z) - r;
  const dy = abs(y) - h;
  return len2(max(d, 0), max(dy, 0)) + min(max(d, dy), 0);
}

// ============================================================================
// 2. SCENE ANCHORS, LIGHTING & AUDIO-REACTIVE PARAMETERS
// ============================================================================
const CAM: V3 = [0, 1.54, 0];
// Direct on-camera flash offset slightly above-right of the 35mm-equivalent wide lens -> crisp thin shadow rims
const FLASH: V3 = [0.17, 1.72, 0.04];

// Brutalist hanging monolith center, yaw & unsettling slight roll
// Framed with comfortable breathing room above the cantilevered crown AND clear levitating
// twilight sky clearance beneath the glowing inverted-ziggurat underside above the embankment crest
const MC: V3 = [16.8, 32.1, 121.5];
const YAW = 0.56;
const ROLL = 0.046;
const cY = cos(YAW);
const sY = sin(YAW);
const cR = cos(ROLL);
const sR = sin(ROLL);

// Monolith inverted-ziggurat underside emission world point
const UNDERSIDE_PT: V3 = [
  MC[0] - 0.85,
  MC[1] - 18.7,
  MC[2] - 0.25,
];

// Blue-hour twilight horizon key light from left-behind the embankment
const TWILIGHT_DIR = unit3(-0.84, 0.14, 0.52);

const CURB_Z = 34.8;
const POLE_X = -8.65;
const POLE_Z = 25.4;

// Material IDs
const M_SKY = 0;
const M_ASPHALT = 1;
const M_GRASS = 2;
const M_CURB = 3;
const M_MONO = 4;
const M_MONO_EMIT = 5;
const M_POLE = 6;
const M_POLE_BASE = 7;
const M_LAMP_GLASS = 8;
const M_STOP = 9;
const M_REBAR = 10;

// Audio-reactive modulation (zero by default)
let AUDIO_SUB = 0;
let AUDIO_BODY = 0;
let AUDIO_TRANSIENT = 0;

// Global scratch for last hit material & puddle readout
let HIT_MAT = M_SKY;

// ============================================================================
// 3. ARCHITECTURAL 3D SDF SCENE SCULPTS
// ============================================================================
function monoLocal(x: number, y: number, z: number): [number, number, number] {
  const qx = x - MC[0];
  const qy = y - MC[1];
  const qz = z - MC[2];
  const lx = cY * qx - sY * qz;
  const lz = sY * qx + cY * qz;
  return [cR * lx + sR * qy, -sR * lx + cR * qy, lz];
}

function monoLocalDir(nx: number, ny: number, nz: number): [number, number, number] {
  const lx = cY * nx - sY * nz;
  const lz = sY * nx + cY * nz;
  return [cR * lx + sR * ny, -sR * lx + cR * ny, lz];
}

// Sculpted Brutalist Monolith:
//   - Chamfered monolithic shaft with board-formed concrete horizontal lift seam grooves
//   - Four heavy chamfered vertical architectural fins creating three deeply recessed structural slots
//   - Side-face recessed vertical reveal channels and crisp horizontal service slit grooves
//   - Multi-tiered cantilevered brutalist crown with soffit drip channel, fascia ribs, and rooftop parapet
//   - 3-tier inverted-ziggurat underside with chamfered coffers and luminous recessed bottom aperture
let MONO_IS_EMIT = false;
function sdMonolith(x: number, y: number, z: number): number {
  // Fast bounding sphere reject so off-monolith rays march rapidly
  const dx0 = x - MC[0];
  const dy0 = y - MC[1];
  const dz0 = z - MC[2];
  const bDist = len3(dx0, dy0, dz0) - 24.5;
  if (bDist > 2.5) {
    MONO_IS_EMIT = false;
    return bDist;
  }

  const [lx, ly, lz] = monoLocal(x, y, z);

  // 1. Main chamfered brutalist core shaft
  let d = sdRoundBox(lx, ly + 0.2, lz, 4.35, 13.6, 2.55, 0.14);

  // Deep recessed vertical structural fin slots carved into the front face (-lz) and back (+lz)
  // Framing 4 projecting chamfered brutalist buttress ribs across the front facade
  const finPeriod = 2.25;
  const fx = lx - finPeriod * cl(Math.round(lx / finPeriod), -1.5, 1.5);
  // 4 solid fins at lx = -3.375, -1.125, +1.125, +3.375
  const finIdx = cl(Math.round((lx + 1.125) / 2.25) - 0.5, -1.5, 1.5);
  const finX = lx - finIdx * 2.25;
  const frontFin = sdRoundBox(finX, ly + 0.1, lz + 2.68, 0.44, 12.6, 0.52, 0.08);
  d = min(d, frontFin);

  // Deep recessed shadow slots between the front fins (carved directly into the shaft face)
  const slotIdx = cl(Math.round(lx / 2.25), -1, 1);
  const slotX = lx - slotIdx * 2.25;
  const frontSlot = sdBox(slotX, ly + 0.2, lz + 2.52, 0.42, 12.1, 0.34);
  d = max(d, -frontSlot);

  // Side face (-lx, facing left twilight glow): twin deep recessed vertical reveals & chamfered pilaster
  const sideRevealZ = abs(lz) - 0.92;
  const sideSlot = sdBox(lx + 4.32, ly + 0.3, sideRevealZ, 0.30, 12.2, 0.34);
  d = max(d, -sideSlot);

  // Carved horizontal board-formed concrete lift seam grooves around the shaft (true 3D micro-chamfers)
  if (ly > -12.6 && ly < 12.2) {
    const liftBand = abs(fract((ly + 12.6) / 2.8) - 0.5) * 2.8;
    const grooveDepth = (1 - sstep(0.0, 0.14, liftBand)) * 0.085;
    d += grooveDepth;

    // Fine recessed architectural horizontal slit apertures at mid-height intervals
    const slitBand = abs(fract((ly + 11.2) / 5.6) - 0.5) * 5.6;
    const slitCut = sdBox(lx, slitBand, lz + 2.55, 3.65, 0.14, 0.42);
    d = max(d, -slitCut);
  }

  // 2. Cantilevered brutalist crown (multi-stepped cornice + recessed soffit coffers + parapet ribs)
  const crownNeck = sdRoundBox(lx, ly - 12.9, lz, 4.95, 0.85, 2.95, 0.10);
  const crownSlab = sdRoundBox(lx, ly - 14.35, lz, 6.20, 1.32, 3.72, 0.14);
  // Recessed perimeter drip groove on the cantilevered cornice fascia
  const crownDrip = sdBox(lx, ly - 14.35, lz, 6.32, 0.18, 3.84);
  const crownCore = sdBox(lx, ly - 14.35, lz, 5.88, 0.24, 3.44);
  const crownCarved = max(crownSlab, -max(crownDrip, -crownCore));
  // Recessed underside soffit coffers under the projecting crown overhang
  const cofX = lx - 1.85 * cl(Math.round(lx / 1.85), -2, 2);
  const cofZ = lz - 1.65 * cl(Math.round(lz / 1.65), -1, 1);
  const crownSoffitCoffer = sdBox(cofX, ly - 13.08, cofZ, 0.62, 0.34, 0.54);
  const crownWithCoffers = max(crownCarved, -crownSoffitCoffer);
  // Rhythmic vertical parapet fascia teeth along the upper crown rim
  const ribX = lx - 1.12 * cl(Math.round(lx / 1.12), -5, 5);
  const parapetRib = sdBox(ribX, ly - 15.10, lz + 3.58, 0.28, 0.54, 0.24);
  const crownCap = sdRoundBox(lx, ly - 15.65, lz, 4.85, 0.36, 2.75, 0.10);
  d = min(d, crownNeck);
  d = min(d, crownWithCoffers);
  d = min(d, parapetRib);
  d = min(d, crownCap);

  // 3. Inverted-ziggurat underside (3 stepped chamfered concrete tiers + recessed ziggurat coffers)
  const zig1 = sdRoundBox(lx, ly + 14.55, lz, 3.62, 1.05, 2.18, 0.12);
  const zig2 = sdRoundBox(lx, ly + 16.30, lz, 2.72, 0.95, 1.62, 0.11);
  const zig3 = sdRoundBox(lx, ly + 17.85, lz, 1.88, 0.82, 1.12, 0.10);

  // Recessed shadow reveal collars between each ziggurat step
  const rev1 = sdBox(lx, ly + 13.58, lz, 4.5, 0.16, 2.7);
  const rev1Inner = sdBox(lx, ly + 13.58, lz, 3.32, 0.22, 1.92);
  const rev2 = sdBox(lx, ly + 15.48, lz, 3.7, 0.15, 2.25);
  const rev2Inner = sdBox(lx, ly + 15.48, lz, 2.45, 0.22, 1.42);
  d = max(d, -max(rev1, -rev1Inner));

  // Chamfered ziggurat coffers recessed into the underside of Tier 1 and Tier 2
  const zcX1 = lx - 1.45 * cl(Math.round(lx / 1.45), -2, 2);
  const zcCut1 = sdBox(zcX1, ly + 15.55, lz, 0.46, 0.26, 1.85);
  const zig1Carved = max(zig1, -zcCut1);

  const zcX2 = lx - 1.15 * cl(Math.round(lx / 1.15), -1, 1);
  const zcCut2 = sdBox(zcX2, ly + 17.20, lz, 0.36, 0.24, 1.32);
  const zig2Carved = max(zig2, -zcCut2);

  d = min(d, max(zig1Carved, -max(rev2, -rev2Inner)));
  d = min(d, zig2Carved);
  d = min(d, zig3);

  // Recessed luminous core aperture set inside the lowest ziggurat tier (M_MONO_EMIT)
  const apertureCavity = sdBox(lx, ly + 18.62, lz, 1.38, 0.36, 0.78);
  d = max(d, -apertureCavity);
  const emitPlate = sdRoundBox(lx, ly + 18.36, lz, 1.30, 0.14, 0.70, 0.04);

  if (emitPlate < d) {
    MONO_IS_EMIT = true;
    return emitPlate;
  }
  MONO_IS_EMIT = false;
  return d;
}

// Detailed Dead Cobra-Head Streetlamp (pedestal + steel flange + 4 hex mounting bolts +
// wiring handhole + tapered steel mast + curved davit arm + sculpted cobra-head housing + dead glass lens)
let POLE_PART = M_POLE;
function sdStreetlamp(x: number, y: number, z: number): number {
  // Exact conservative cylinder-box bounding distance (never returns 0 in empty sky!)
  const dx = x - (POLE_X + 1.45);
  const dz = z - POLE_Z;
  const rOut = max(0, len2(dx, dz) - 3.35);
  const yOut = max(0, y - 10.2);
  if (rOut > 0.35 || yOut > 0.35) {
    POLE_PART = M_POLE;
    return len2(rOut, yOut) + 0.15;
  }

  const lx = x - POLE_X;
  const lz = z - POLE_Z;

  // 1. Concrete footing pedestal with chamfered top cap + steel anchor baseplate + 4 hex mounting bolts
  const ped = sdRoundBox(lx, y - 0.24, lz, 0.34, 0.24, 0.34, 0.04);
  const pedCap = sdRoundBox(lx, y - 0.46, lz, 0.37, 0.045, 0.37, 0.015);
  const flange = sdRoundBox(lx, y - 0.535, lz, 0.25, 0.032, 0.25, 0.008);
  // 4 sculpted mounting bolts at (±0.18, ±0.18) on the steel anchor baseplate
  const bx = abs(lx) - 0.18;
  const bz = abs(lz) - 0.18;
  const bolt = sdCylY(bx, y - 0.59, bz, 0.026, 0.036);
  const dBase = min(min(ped, pedCap), min(flange, bolt));

  // 2. Smoothly tapered octagonal-feeling galvanized steel mast (y = 0.55 .. 8.35)
  let dPole = sdTapCap(lx, y, lz, 0, 0.54, 0, 0, 8.35, 0, 0.145, 0.088);
  // Subtle lower wiring handhole cover plate & rim facing toward the parking lot (-z)
  const handhole = sdRoundBox(lx, y - 1.28, lz + 0.132, 0.068, 0.18, 0.018, 0.008);
  dPole = min(dPole, handhole);

  // Mast-arm mounting collar & structural gusset bracket at top of shaft
  const collar = sdCylY(lx, y - 8.18, lz, 0.118, 0.16);
  const mastFin = sdCap(lx, y, lz, 0.05, 8.42, 0, 0.0, 8.65, 0, 0.042);
  dPole = min(dPole, min(collar, mastFin));

  // 3. Sweeping curved tubular davit arm (smooth 4-segment arc up and right from x=0 to x=2.55)
  const arm1 = sdTapCap(lx, y, lz, 0.0, 8.20, 0, 0.52, 8.66, 0, 0.082, 0.072);
  const arm2 = sdTapCap(lx, y, lz, 0.52, 8.66, 0, 1.26, 8.96, 0, 0.072, 0.064);
  const arm3 = sdTapCap(lx, y, lz, 1.26, 8.96, 0, 2.02, 9.10, 0, 0.064, 0.056);
  const arm4 = sdTapCap(lx, y, lz, 2.02, 9.10, 0, 2.52, 9.14, 0, 0.056, 0.052);
  const dArm = smin(smin(arm1, arm2, 0.05), smin(arm3, arm4, 0.05), 0.05);
  dPole = smin(dPole, dArm, 0.04);

  // 4. Sculpted streamlined cobra-head luminaire housing at (lx = 2.92, y = 9.14, lz = 0)
  const hx = lx - 2.94;
  const hy = y - 9.16;
  // Tapered teardrop cobra-head shell (narrow slip-fitter rear -> broad rounded front hood)
  const hoodBack = sdRoundBox(hx + 0.24, hy + 0.01, lz, 0.28, 0.078, 0.145, 0.045);
  const hoodFront = sdRoundBox(hx - 0.16, hy - 0.01, lz, 0.34, 0.105, 0.245, 0.075);
  let dHood = smin(hoodBack, hoodFront, 0.08);
  // Subtle dorsal cooling ridge along top of housing
  const dorsalRib = sdRoundBox(hx - 0.02, hy - 0.105, lz, 0.34, 0.024, 0.042, 0.012);
  // Small cylindrical photocell sensor nub perched on rear hood
  const photocell = sdCylY(hx + 0.22, hy - 0.135, lz, 0.036, 0.048);
  dHood = min(dHood, min(dorsalRib, photocell));

  // Cut subtle lower bezel recess for the dead dark glass refractor lens
  const lensCavity = sdBox(hx - 0.16, hy + 0.095, lz, 0.26, 0.045, 0.175);
  dHood = max(dHood, -lensCavity);
  const dGlass = sdRoundBox(hx - 0.16, hy + 0.082, lz, 0.25, 0.034, 0.165, 0.028);

  dPole = min(dPole, dHood);

  if (dBase < dPole && dBase < dGlass) {
    POLE_PART = M_POLE_BASE;
    return dBase;
  }
  if (dGlass < dPole) {
    POLE_PART = M_LAMP_GLASS;
    return dGlass;
  }
  POLE_PART = M_POLE;
  return dPole;
}

// Sculpted Trapezoidal Precast Concrete Wheel Stops with beveled end tapers, underside
// drainage notches, and twin recessed iron rebar anchor pins
const FORE_STOPS: readonly number[] = [-6.35, -3.60, -0.85];
const MID_STOPS: readonly number[] = [-6.35, -3.60, 4.65, 7.40, 10.15];

let STOP_IS_REBAR = false;
function sdOneWheelStop(px: number, py: number, pz: number): [number, boolean] {
  // Trapezoidal bevel: cross-section narrows as py rises from 0 to 0.155
  const taperZ = mix(0.135, 0.068, cl01(py / 0.155));
  const taperX = mix(0.89, 0.80, cl01(py / 0.155));
  let d = sdRoundBox(px, py - 0.078, pz, taperX, 0.078, taperZ, 0.016);

  // Two shallow underside rainwater drainage notches along the bottom
  const notchX = abs(px) - 0.34;
  const notch = sdBox(notchX, py - 0.016, pz, 0.12, 0.024, 0.18);
  d = max(d, -notch);

  // Twin recessed circular anchor pockets & oxidized iron rebar pin heads at px = ±0.56
  const pinX = abs(px) - 0.56;
  const pocket = sdCylY(pinX, py - 0.158, pz, 0.040, 0.032);
  d = max(d, -pocket);
  const pin = sdCylY(pinX, py - 0.145, pz, 0.022, 0.024);

  if (pin < d) return [pin, true];
  return [d, false];
}

function sdWheelStops(x: number, y: number, z: number): number {
  if (y > 0.65 || z < 7.2 || z > 20.5) {
    STOP_IS_REBAR = false;
    return 1e5;
  }
  let best = 1e5;
  let isRebar = false;

  if (abs(z - 9.65) < 2.2) {
    for (let i = 0; i < FORE_STOPS.length; i++) {
      const sx = FORE_STOPS[i];
      if (abs(x - sx) > 2.2) continue;
      const [d, reb] = sdOneWheelStop(x - sx, y, z - 9.65);
      if (d < best) {
        best = d;
        isRebar = reb;
      }
    }
  }
  if (abs(z - 17.55) < 2.2) {
    for (let i = 0; i < MID_STOPS.length; i++) {
      const sx = MID_STOPS[i];
      if (abs(x - sx) > 2.2) continue;
      const [d, reb] = sdOneWheelStop(x - sx, y, z - 17.55);
      if (d < best) {
        best = d;
        isRebar = reb;
      }
    }
  }
  STOP_IS_REBAR = isRebar;
  return best;
}

// Bullnose Concrete Curb along CURB_Z with crisp recessed vertical expansion joints every 2.6m
function sdCurb(x: number, y: number, z: number): number {
  const qz = z - CURB_Z;
  const zOut = max(0, abs(qz) - 0.55);
  const yOut = max(0, y - 0.45);
  if (zOut > 0.25 || yOut > 0.25) return len2(zOut, yOut) + 0.12;
  const qy = y - 0.125;
  // Slightly beveled bullnose top-front profile
  const bevel = qz < -0.14 && qy > 0.02 ? 0.028 : 0.0;
  let d = sdRoundBox(0, qy, qz, 1.0, 0.132 - bevel * 0.25, 0.30, 0.034);
  // Carved vertical expansion joint grooves every 2.6m
  const jx = abs(fract((x + 1.3) / 2.6) - 0.5) * 2.6;
  const joint = sdBox(jx, y - 0.15, qz, 0.024, 0.16, 0.38);
  d = max(d, -joint);
  return d;
}

// Rolling Wet Grass Embankment behind CURB_Z with foreground grass-tuft rim and serrated crest silhouettes
function hillHeight(x: number, z: number): number {
  const s = sstep(CURB_Z + 0.22, 68.0, z);
  if (s <= 0) return 0;

  // Asymmetric natural embankment slope: dips gently behind the streetlamp on the left to open up
  // the pale blue-hour horizon glow, rises smoothly toward the right beneath the hanging monolith
  const macroSlope =
    4.55 +
    1.10 * sstep(-12, 26, x) +
    1.30 * sin(x * 0.048 + 0.65) +
    0.70 * sin(x * 0.115 - 1.25) +
    0.34 * sin(x * 0.23 + 0.4);

  // Sculpted tall wet grass clumps & leaning weed tufts rising just behind the curb catching direct flash
  const nearCurb = (1 - sstep(CURB_Z + 0.35, CURB_Z + 9.5, z)) * sstep(CURB_Z + 0.08, CURB_Z + 0.95, z);
  const bladeSpikes =
    powPos(vnoise(x * 3.6, z * 1.9, 71), 1.45) * 0.85 +
    powPos(vnoise(x * 8.4, z * 3.8, 73), 1.65) * 0.55;

  // Multi-layered serrated grass & wild meadow brush silhouettes along the rolling embankment ridge
  const ridgeBlades =
    0.58 * vnoise(x * 1.8, z * 0.45, 7) +
    0.44 * vnoise(x * 5.2, z * 1.25, 8) * vnoise(x * 2.6, z * 0.9, 79) +
    0.30 * vnoise(x * 11.4, z * 2.4, 83);

  const dropBack = 4.6 * sstep(86.0, 148.0, z);
  return s * (macroSlope + ridgeBlades) + nearCurb * bladeSpikes * 1.15 - dropBack;
}

function mapScene(x: number, y: number, z: number): number {
  let d: number;
  if (z < CURB_Z) {
    d = y;
    HIT_MAT = M_ASPHALT;
  } else {
    d = (y - hillHeight(x, z)) * 0.42;
    HIT_MAT = M_GRASS;
  }

  // Concrete curb along CURB_Z
  if (abs(z - CURB_Z) < 2.2 && y < 0.95) {
    const dc = sdCurb(x, y, z);
    if (dc < d) {
      d = dc;
      HIT_MAT = M_CURB;
    }
  }

  // Hanging brutalist monolith
  const dm = sdMonolith(x, y, z);
  if (dm < d) {
    d = dm;
    HIT_MAT = MONO_IS_EMIT ? M_MONO_EMIT : M_MONO;
  }

  // Dead cobra-head streetlamp
  const dp = sdStreetlamp(x, y, z);
  if (dp < d) {
    d = dp;
    HIT_MAT = POLE_PART;
  }

  // Precast concrete wheel stops + rebar anchor pins
  if (z > 7.2 && z < 20.5 && y < 0.65) {
    const ds = sdWheelStops(x, y, z);
    if (ds < d) {
      d = ds;
      HIT_MAT = STOP_IS_REBAR ? M_REBAR : M_STOP;
    }
  }

  return d;
}

function march(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number,
  maxSteps = 260,
): number {
  let t = 0.025;
  for (let i = 0; i < maxSteps; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = mapScene(px, py, pz);
    if (d < 0.00055 * t + 0.00035) return t;
    t += d;
    if (t > tMax) break;
  }
  return -1;
}

function calcNormal(x: number, y: number, z: number, e: number): V3 {
  const a = mapScene(x + e, y - e, z - e);
  const b = mapScene(x - e, y - e, z + e);
  const c = mapScene(x - e, y + e, z - e);
  const d = mapScene(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

// Sharp thin offset-flash cast shadow (direct point-source flash sits close to camera lens)
function flashShadow(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number,
): number {
  let t = 0.025;
  let r = 1.0;
  for (let i = 0; i < 42 && t < tMax; i++) {
    const d = mapScene(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.0012) return 0.0;
    r = min(r, (18.0 * d) / t);
    t += max(d, 0.025);
  }
  return cl01(r);
}

function calcAO(px: number, py: number, pz: number, n: V3, stepScale: number): number {
  let occ = 0;
  let w = 1.0;
  for (let k = 1; k <= 4; k++) {
    const h = stepScale * k;
    const d = mapScene(px + n[0] * h, py + n[1] * h, pz + n[2] * h);
    occ += (h - d) * w;
    w *= 0.52;
  }
  return cl01(1.0 - 1.9 * occ / stepScale);
}

// ============================================================================
// 4. RAIN-WET PARKING LOT SURFACE & HERO RIPPLED PUDDLE FIELD
// ============================================================================
// Subtle faded painted "7" pavement stencil in foreground center-left stall (x ~ -0.85, z ~ 5.95)
function lot7StencilMask(px: number, pz: number): number {
  const lx = (px + 0.85) / 0.50;
  const lz = (pz - 5.95) / 0.72;
  if (abs(lx) > 1.0 || abs(lz) > 1.0) return 0;
  // Top horizontal bar of "7" (near curb side, lz ~ +0.62)
  const topBar = 1 - sstep(0.12, 0.18, max(abs(lz - 0.56), abs(lx) - 0.52));
  // Diagonal down-left stroke from (+0.48, +0.56) to (-0.24, -0.62)
  const ax = 0.44, az = 0.54, bx = -0.22, bz = -0.60;
  const bax = bx - ax, baz = bz - az;
  const hh = cl01(((lx - ax) * bax + (lz - az) * baz) / (bax * bax + baz * baz));
  const distDiag = len2(lx - ax - bax * hh, lz - az - baz * hh);
  const diag = 1 - sstep(0.11, 0.17, distDiag);
  const wear = sstep(0.32, 0.64, vnoise(px * 7.5, pz * 5.2, 41));
  return max(topBar, diag) * wear * 0.55;
}

interface AsphaltSample {
  readonly baseAlb: number;
  readonly paint: number;
  readonly puddle: number;
  readonly damp: number;
  readonly meniscus: number;
  readonly crack: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
}

function sampleAsphalt(px: number, pz: number, dist: number): AsphaltSample {
  // Distance-filtered micro-roughness prevents harsh salt-and-pepper noise wall in the mid-lot
  const microAtten = 1 / (1 + 0.12 * dist);
  const gritFine = vnoise(px * 26.0, pz * 26.0, 3);
  const gritMed = vnoise(px * 8.5, pz * 8.5, 4);
  const macroVar = fbm(px * 0.42, pz * 0.42, 19);

  // Pitch-dark rain-soaked night tarmac so the stark flash-lit wheel stops, stall paint & puddle mirror pop!
  let alb = 0.011 + 0.008 * gritMed + 0.011 * gritFine * microAtten + 0.006 * macroVar;

  // Crisp, narrow, angular tar-sealed asphalt hairline cracks (realistic width even at 9:16 close-up)
  const cwX = px * 0.85 + 0.65 * vnoise(px * 1.9, pz * 1.9, 5);
  const cwZ = pz * 0.85 + 0.65 * vnoise(px * 1.9 + 7.1, pz * 1.9 - 3.4, 6);
  const crackField = abs(vnoise(cwX, cwZ, 47) - 0.5) + 0.25 * abs(vnoise(cwX * 2.7, cwZ * 2.7, 49) - 0.5);
  const crack = (1 - sstep(0.004, 0.013, crackField)) * (0.45 + 0.55 * microAtten);
  alb *= 1 - 0.58 * crack;

  // Faded parking stall striping (spacing 2.75m, crisp rows + stall divider T-caps)
  const u = (px - 0.52) / 2.75;
  const du = abs(u - Math.round(u)) * 2.75;
  const inForeRow = pz > 2.2 && pz < 10.15;
  const inMidRow = pz > 17.0 && pz < 24.4;
  const inFarRow = pz > 28.0 && pz < 34.3;
  const inRow = inForeRow || inMidRow || inFarRow;

  const paintWear = sstep(0.20, 0.54, vnoise(px * 6.5, pz * 3.8, 29));
  const stripeEdge = inRow ? (1 - sstep(0.048, 0.068, du)) * paintWear : 0;
  // Subtle end-cap perpendicular bar at front of stall row (z ~ 10.1)
  const endBar =
    abs(pz - 10.1) < 0.075 && px > -7.8 && px < 0.65
      ? (1 - sstep(0.045, 0.068, abs(pz - 10.1))) * paintWear * 0.85
      : 0;
  const stencil = lot7StencilMask(px, pz);
  const paint = cl01(max(max(stripeEdge, endBar), stencil));

  // Hero organic mirror puddle in the empty right stall, optically aligned to reflect the
  // entire hanging brutalist monolith from crown through shaft to glowing inverted-ziggurat underside!
  // Smooth high-frequency organic noise in the mid-lot (z > 13) so distant water edges stay sleek, zero chatter!
  const midSmooth = 1 - sstep(11.5, 19.0, pz);
  const organicNoise =
    0.66 * vnoise(px * 0.30, pz * 0.24, 9) +
    0.24 * vnoise(px * 0.65 + 2.3, pz * 0.55 - 1.4, 10) * (0.35 + 0.65 * midSmooth) +
    0.10 * vnoise(px * 1.45, pz * 1.25, 11) * midSmooth;

  const heroEll =
    exp(-((px - 1.68) * (px - 1.68)) / 2.6 - ((pz - 7.35) * (pz - 7.35)) / 17.5) * 0.72 +
    exp(-((px - 2.48) * (px - 2.48)) / 3.4 - ((pz - 9.95) * (pz - 9.95)) / 11.5) * 0.40 +
    exp(-((px - 0.88) * (px - 0.88)) / 1.35 - ((pz - 4.45) * (pz - 4.45)) / 4.4) * 0.38;
  // Smaller secondary rainwater pool on far left so the hero right-stall monolith puddle dominates
  const leftPool =
    exp(-((px + 5.1) * (px + 5.1)) / 4.2 - ((pz - 7.4) * (pz - 7.4)) / 5.5) * 0.44;
  const midPool =
    exp(-((px + 6.4) * (px + 6.4)) / 18.0 - ((pz - 22.0) * (pz - 22.0)) / 18.0) * 0.16;
  const gutterPool = exp(-((pz - (CURB_Z - 0.65)) * (pz - (CURB_Z - 0.65))) / 0.95) * 0.30;

  const pm = organicNoise * 0.56 + heroEll + leftPool + midPool + gutterPool;
  const puddle = sstep(0.67, 0.72, pm);
  const damp = sstep(0.45, 0.675, pm);
  // Darkened wet shoreline meniscus halo right where standing water meets porous asphalt
  const meniscus = sstep(0.61, 0.675, pm) * (1 - puddle);

  alb = mix(alb, 0.72, paint);
  alb *= 1 - 0.52 * damp - 0.26 * meniscus;

  // Surface normals: smooth distance-filtered asphalt bump outside puddles + subtle capillary ripples inside puddles
  const bumpScale = 0.052 * microAtten * (1 - puddle) * (0.14 + 0.86 * midSmooth);
  const bx = (vnoise(px * 15.0 + 0.12, pz * 15.0, 11) - vnoise(px * 15.0 - 0.12, pz * 15.0, 11)) * bumpScale;
  const bz = (vnoise(px * 15.0, pz * 15.0 + 0.12, 12) - vnoise(px * 15.0, pz * 15.0 - 0.12, 12)) * bumpScale;

  // Believable concentric raindrop capillary ripples + gentle breeze micro-ripples in the mirror puddle
  let rx = 0;
  let rz = 0;
  if (puddle > 0.01) {
    const ripAmp = 0.0085 * (1 + 0.35 * AUDIO_BODY) * puddle;
    // Raindrop ring 1 (off-center right inside hero puddle so monolith shaft stays crisp!)
    const d1x = px - 2.35;
    const d1z = pz - 7.35;
    const r1 = len2(d1x, d1z) + 1e-4;
    const w1 = sin(r1 * 19.0 - 1.2) * exp(-r1 * 1.45) * ripAmp * 1.35;
    rx += (d1x / r1) * w1;
    rz += (d1z / r1) * w1;

    // Raindrop ring 2 (subtle outer ripple near foreground puddle edge)
    const d2x = px - 1.15;
    const d2z = pz - 5.15;
    const r2 = len2(d2x, d2z) + 1e-4;
    const w2 = sin(r2 * 23.0 + 0.6) * exp(-r2 * 2.0) * ripAmp * 0.95;
    rx += (d2x / r2) * w2;
    rz += (d2z / r2) * w2;

    // Gentle twilight breeze micro-wavelets
    const breeze = 0.0042 * puddle * (1 + 0.25 * AUDIO_BODY);
    rx += cos(px * 3.8 + pz * 2.1 + vnoise(px, pz, 31) * 1.4) * breeze;
    rz += sin(px * 2.2 - pz * 4.6 + vnoise(px, pz, 32) * 1.4) * breeze;
  }

  const n = unit3(bx + rx, 1.0, bz + rz);
  return {
    baseAlb: alb,
    paint,
    puddle,
    damp,
    meniscus,
    crack,
    nx: n[0],
    ny: n[1],
    nz: n[2],
  };
}

// ============================================================================
// 5. RESTRAINED BLUE-HOUR SKY & LIGHTING MODEL
// ============================================================================
// Haunting late blue-hour dusk sky:
//   - Eerie cold pale mist #EAF2F8 / #8AB8D0 hugging the low left horizon behind the dead streetlamp
//   - Sickly eerie green-tinted CCD dusk mid-sky around the hanging monolith
//   - Suffocating dark nocturnal evergreen-black zenith (#1C2820 -> #000000) closing in overhead
function sampleSky(dx: number, dy: number, dz: number): [number, number, number] {
  const e = dy;
  const stops: readonly [number, V3][] = [
    [-0.10, P4],
    [0.015, mixV(P4, P3, 0.28)],
    [0.09, P3],
    [0.21, mixV(P3, P1, 0.72)],
    [0.34, mixV(P1, P0, 0.28)],
    [0.58, mixV(P1, P0, 0.85)],
  ];
  let c: V3 = stops[stops.length - 1][1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (e < stops[i + 1][0]) {
      c = mixV(stops[i][1], stops[i + 1][1], sstep(stops[i][0], stops[i + 1][0], e));
      break;
    }
  }
  let L: [number, number, number] = [c[0] * c[0], c[1] * c[1], c[2] * c[2]];

  // Cold dying twilight afterglow low on the left horizon (starkly backlights the dead streetlamp & hill)
  const az = atan2(dx, dz);
  const horizonGlow = exp(-((az + 0.58) * (az + 0.58)) * 2.2) * exp(-max(e, 0) * 7.0);
  L = mixV(L, L4, cl01(horizonGlow * 0.78));

  // Brooding low stratus cloud veil drifting behind the hanging monolith
  if (dy > 0.02 && dy < 0.55) {
    const u = dx / (dy + 0.04);
    const v = dz / (dy + 0.04);
    const n = fbm(u * 0.34 + 3.0, v * 0.088, 21);
    const band =
      sstep(0.50, 0.69, n) *
      sstep(0.03, 0.11, dy) *
      (1 - sstep(0.32, 0.54, dy));
    const rim = sstep(0.50, 0.57, n) * (1 - sstep(0.58, 0.70, n));
    const cloudDark = toLin(mixV(P1, P3, 0.38));
    const cloudCol = mixV(cloudDark, L4, cl01(rim * horizonGlow * 1.9));
    L = mixV(L, cloudCol, band * 0.68);
  }

  return L;
}

// Physical on-camera flash illumination (1/d^2 + wide-angle flash cone beam pattern + offset-flash shadow)
function computeFlash(
  px: number, py: number, pz: number,
  n: V3,
  castShadow: boolean,
): [number, V3] {
  const lx = FLASH[0] - px;
  const ly = FLASH[1] - py;
  const lz = FLASH[2] - pz;
  const d2 = lx * lx + ly * ly + lz * lz + 0.08;
  const d = sqrt(d2);
  const l: V3 = [lx / d, ly / d, lz / d];
  const ndl = max(0, n[0] * l[0] + n[1] * l[1] + n[2] * l[2]);
  if (ndl <= 0) return [0, l];

  // Realistic compact camera flash beam cone (stark direct flash center, dark night falloff on flanks)
  const beamCos = cl01(-l[2] * 0.996 - l[1] * 0.085);
  const beamCone = powPos(beamCos, 3.2);

  const sh =
    castShadow && d < 37.5
      ? flashShadow(px + n[0] * 0.012, py + n[1] * 0.012, pz + n[2] * 0.012, l[0], l[1], l[2], d)
      : 1.0;
  // Harsh, clinical 2004 point-and-shoot direct xenon flash popping across the dark wet lot
  const flashPower = 78.0 * (1 + 0.08 * AUDIO_TRANSIENT);
  return [(flashPower * ndl * beamCone * sh) / d2, l];
}

function skyAmbient(n: V3): [number, number, number] {
  const hemi = 0.5 + 0.5 * n[1];
  const k = 0.055 + 0.095 * hemi;
  return [L3[0] * k, L3[1] * k, L3[2] * k];
}

// ============================================================================
// 6. FULL PHYSICALLY GROUNDED SHADING PASS
// ============================================================================
function shadeRay(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  depth: number,
): [[number, number, number], number, number] {
  const t = march(ox, oy, oz, dx, dy, dz, 420.0, depth === 0 ? 260 : 150);
  if (t < 0) return [sampleSky(dx, dy, dz), 1e9, M_SKY];

  const px = ox + dx * t;
  const py = oy + dy * t;
  const pz = oz + dz * t;
  mapScene(px, py, pz);
  const mat = HIT_MAT;

  let n: V3;
  let asp: AsphaltSample | null = null;
  if (mat === M_ASPHALT) {
    asp = sampleAsphalt(px, pz, t);
    n = [asp.nx, asp.ny, asp.nz];
  } else {
    const eps = mat === M_MONO || mat === M_MONO_EMIT ? 0.0012 * t + 0.008 : 0.0011 * t + 0.0008;
    n = calcNormal(px, py, pz, eps);
  }

  const amb = skyAmbient(n);
  const twi = max(0, n[0] * TWILIGHT_DIR[0] + n[1] * TWILIGHT_DIR[1] + n[2] * TWILIGHT_DIR[2]);
  const [fl, fDir] = computeFlash(px, py, pz, n, depth === 0 && mat !== M_MONO && mat !== M_MONO_EMIT);

  // Subtle cool neutral-white flash tint (typical 5800K xenon flash tube)
  const flR = fl * 1.0;
  const flG = fl * 1.0;
  const flB = fl * 1.03;

  let col: [number, number, number] = [0, 0, 0];

  if (mat === M_ASPHALT && asp) {
    const baseDiff = asp.baseAlb * (1 - asp.puddle * 0.84);
    col = [
      baseDiff * (amb[0] * 1.15 + flR),
      baseDiff * (amb[1] * 1.15 + flG),
      baseDiff * (amb[2] * 1.15 + flB),
    ];

    // Controlled wet asphalt & glass-bead stall-paint direct flash specular (clean, zero mid-lot chatter)
    const specDistAtten = 1 / (1 + 0.11 * t);
    const hx = fDir[0] - dx;
    const hy = fDir[1] - dy;
    const hz = fDir[2] - dz;
    const hl = len3(hx, hy, hz) || 1;
    const ndh = max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl);
    const specTight = powPos(ndh, 58.0);
    const specBroad = powPos(ndh, 16.0);
    const sheen =
      (specTight * 1.75 * (0.28 + 0.72 * asp.damp) + specBroad * 0.22 * (0.35 + 0.65 * asp.crack)) *
      fl *
      specDistAtten *
      (1 - asp.puddle * 0.85);
    // Subtle retroreflective glass-bead gleam on painted white stall lines near flash
    const paintGleam = asp.paint * fl * 0.26 * (1 - asp.puddle * 0.65);
    col[0] += sheen + paintGleam;
    col[1] += sheen + paintGleam;
    col[2] += (sheen + paintGleam) * 1.02;

    if (depth === 0) {
      const dn = dx * n[0] + dy * n[1] + dz * n[2];
      const rx = dx - 2 * dn * n[0];
      const ry = max(0.001, abs(dy - 2 * dn * n[1]));
      const rz = dz - 2 * dn * n[2];
      const rUnit = unit3(rx, ry, rz);

      const cosTheta = cl01(-dn);
      const c5 = powPos(1 - cosTheta, 5);
      const fres = 0.028 + 0.972 * c5;

      // Mirror puddle reflects crisply (strong reflection of sky + inverted monolith);
      // damp asphalt outside puddles stays pitch-dark rain-soaked tarmac so flash-lit concrete & puddle pop!
      const reflMix =
        asp.puddle > 0.01
          ? mix(fres * 0.18 + asp.damp * 0.03, 0.62 + 0.36 * fres, asp.puddle)
          : fres * (0.03 + 0.08 * asp.damp);

      const [rc] = shadeRay(px, py + 0.004, pz, rUnit[0], rUnit[1], rUnit[2], 1);
      // Slight puddle water clarity absorption keeps reflected monolith rich & legible
      const reflCol: V3 = [
        rc[0] * mix(0.82, 0.94, asp.puddle),
        rc[1] * mix(0.84, 0.95, asp.puddle),
        rc[2] * mix(0.88, 0.98, asp.puddle),
      ];
      col = mixV(col, reflCol, cl01(reflMix * (1 - asp.paint * 0.58)));
    }
  } else if (mat === M_GRASS) {
    // Lush wet embankment grass: deep dark nocturnal hillside mass contrasting sharply against
    // the bright blue-hour horizon, with vivid #4C7838 direct-flash rim along wet blades behind the curb!
    const nearCurb = 1 - sstep(CURB_Z + 0.15, CURB_Z + 11.5, pz);
    const bladeFine = vnoise(px * 7.8, pz * 3.1, 13);
    const clump = fbm(px * 0.34, pz * 0.34, 14);
    const dewMask = powPos(bladeFine, 1.9) * nearCurb;

    // Canonical evergreen-to-moss foliage base (#1C2820 -> #4C7838): brooding dark hill + stark flash rim!
    const grassAlb = mixV(L1, L2, cl01(0.14 + 0.54 * clump * (0.45 + 0.55 * bladeFine) + 0.44 * nearCurb));
    const ambK = 0.14 + 0.24 * cl01(n[1]);
    // Direct flash kisses the wet grass tufts immediately behind the curb -> vivid #4C7838 rim!
    const rimFlash = fl * (1.2 + 4.4 * nearCurb);
    col = [
      grassAlb[0] * (amb[0] * ambK * 0.55 + twi * 0.018 + rimFlash * 1.25),
      grassAlb[1] * (amb[1] * ambK * 0.60 + twi * 0.022 + rimFlash * 1.85),
      grassAlb[2] * (amb[2] * ambK * 0.55 + twi * 0.018 + rimFlash * 1.15),
    ];

    // Wet dew specular glint catching the direct flash on grass blades along the curb rim
    const hx = fDir[0] - dx;
    const hy = fDir[1] - dy;
    const hz = fDir[2] - dz;
    const hl = len3(hx, hy, hz) || 1;
    const ndh = max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl);
    const dewSpec = powPos(ndh, 22.0) * fl * dewMask * 2.4;
    col[0] += L4[0] * dewSpec;
    col[1] += L4[1] * dewSpec;
    col[2] += L4[2] * dewSpec;
  } else if (mat === M_CURB || mat === M_STOP || mat === M_POLE_BASE) {
    // Weathered precast concrete: aggregate mottling, damp base staining, crisp AO in joints/notches
    const ao = depth === 0 ? calcAO(px, py, pz, n, 0.08) : 1.0;
    const tex = vnoise(px * 9.5, py * 11.0 + pz * 9.5, 15);
    const stain = 1 - 0.34 * (1 - sstep(0.0, 0.085, py)); // dark damp rainwater wicking along bottom edge
    const jointDark =
      mat === M_CURB
        ? 1 - 0.48 * (1 - sstep(0.0, 0.042, abs(fract((px + 1.3) / 2.6) - 0.5) * 2.6))
        : 1.0;
    const concreteAlb = (mat === M_STOP ? 0.34 : mat === M_CURB ? 0.36 + 0.10 * tex : 0.30 + 0.11 * tex) * stain * jointDark;
    const ambGain = mat === M_CURB ? 1.85 : 1.25;
    const flashGain = mat === M_CURB ? 2.15 : 1.25;
    const lit = concreteAlb * (fl * flashGain + twi * 0.085);
    col = [
      (concreteAlb * amb[0] * ambGain + lit) * ao,
      (concreteAlb * amb[1] * ambGain + lit) * ao,
      (concreteAlb * amb[2] * (ambGain + 0.05) + lit * 1.03) * ao,
    ];
  } else if (mat === M_REBAR) {
    // Dark oxidized iron rebar anchor pin heads recessed into wheel stops, catching a metallic flash glint
    const a = 0.045;
    const hx = fDir[0] - dx, hy = fDir[1] - dy, hz = fDir[2] - dz;
    const hl = len3(hx, hy, hz) || 1;
    const sp = powPos(max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl), 26.0) * fl * 0.65;
    col = [a * (amb[0] + fl * 1.1) + sp, a * (amb[1] + fl * 0.92) + sp * 0.88, a * (amb[2] + fl * 0.80) + sp * 0.78];
  } else if (mat === M_POLE) {
    // Weathered galvanized steel streetlamp pole & die-cast cobra-head housing
    const ao = depth === 0 ? calcAO(px, py, pz, n, 0.14) : 1.0;
    const patina = 0.86 + 0.24 * vnoise(px * 6.0, py * 3.5, 51);
    const a = 0.115 * patina;
    const hx = fDir[0] - dx, hy = fDir[1] - dy, hz = fDir[2] - dz;
    const hl = len3(hx, hy, hz) || 1;
    const metalSpec = powPos(max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl), 28.0) * fl * 0.72;
    // Crisp blue-hour rim gleam along the left twilight-facing edge of the pole & cobra-head hood
    const ndv = cl01(-(n[0] * dx + n[1] * dy + n[2] * dz));
    const rim = powPos(1 - ndv, 3.0) * (0.25 + 0.75 * twi) * 0.16;
    col = [
      (a * (amb[0] * 1.2 + fl * 1.25 + twi * 0.18) + metalSpec + L4[0] * rim) * ao,
      (a * (amb[1] * 1.2 + fl * 1.25 + twi * 0.20) + metalSpec + L4[1] * rim) * ao,
      (a * (amb[2] * 1.25 + fl * 1.28 + twi * 0.22) + metalSpec * 1.04 + L4[2] * rim) * ao,
    ];
  } else if (mat === M_LAMP_GLASS) {
    // Dead unlit glass refractor lens under the cobra-head: dark smoked glass with cool sky Fresnel + tiny flash glint
    const ndv = cl01(-(n[0] * dx + n[1] * dy + n[2] * dz));
    const fres = 0.08 + 0.62 * powPos(1 - ndv, 4.0);
    const hx = fDir[0] - dx, hy = fDir[1] - dy, hz = fDir[2] - dz;
    const hl = len3(hx, hy, hz) || 1;
    const flashGlint = powPos(max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl), 96.0) * fl * 4.5;
    col = [
      L3[0] * fres * 0.22 + flashGlint,
      L3[1] * fres * 0.24 + flashGlint,
      L3[2] * fres * 0.28 + flashGlint * 1.04,
    ];
  } else if (mat === M_MONO_EMIT) {
    // Faintly lit recessed inverted-ziggurat underside aperture (cool #EAF2F8 / #8AB8D0 eerie hum)
    const [lx, , lz] = monoLocal(px, py, pz);
    const core = 1 - sstep(0.15, 1.35, len2(lx * 0.72, lz * 1.15));
    const pulse = 1.0 + 0.18 * AUDIO_SUB;
    const emit = (0.48 + 0.56 * core) * pulse;
    col = [L4[0] * emit, L4[1] * emit * 1.01, L4[2] * emit * 1.04];
  } else {
    // M_MONO: Architectural brutalist concrete monolith
    // Board-formed plank grain, vertical panel seams, formwork tie-rod dimples, rain streaks, AO,
    // crisp blue-hour twilight grazing light, and subtle underside atmospheric bounce light!
    const [lx, ly, lz] = monoLocal(px, py, pz);
    const nl = monoLocalDir(n[0], n[1], n[2]);
    const u = abs(nl[0]) > abs(nl[2]) ? lz : lx;

    // Fine board-formed formwork plank banding & tie-rod dimples
    const plankId = floor(ly / 0.65);
    const panelId = floor(u / 2.25 + 30.0);
    const plankVar = hash2(plankId, panelId, 16);
    const seamY = 1 - sstep(0.0, 0.045, abs(fract(ly / 0.65) - 0.5) * 0.65);
    const tieX = abs(fract((u + 0.56) / 1.125) - 0.5) * 1.125;
    const tieY = abs(fract((ly + 0.65) / 1.30) - 0.5) * 1.30;
    const tieHole = (1 - sstep(0.025, 0.065, len2(tieX, tieY))) * (1 - abs(nl[1]));

    // Weathering rainwater vertical drip streaks from the cantilevered crown soffit
    const streak = vnoise(u * 2.4, 0.7, 17) * sstep(-13.5, 12.8, ly);
    const microTex = 0.86 + 0.28 * vnoise(u * 4.8, ly * 4.8, 18);

    // Rich dark monumental brutalist concrete albedo with bold sculptural relief against the blue-hour sky!
    let alb = 0.145 * (0.76 + 0.30 * plankVar) * (1 - 0.34 * streak) * microTex;
    alb *= 1 - 0.34 * seamY - 0.38 * tieHole;

    const ao = depth === 0 ? calcAO(px, py, pz, n, 0.44) : 0.85;
    // Directional blue-hour twilight grazing light on the left flank, crown cornice & chamfered fins
    const hemi = 0.34 + 0.66 * cl01(n[1] * 0.5 + 0.5);
    const crownBoost = sstep(11.8, 14.5, ly) * 0.24;
    const twilightKey = twi * (0.40 + crownBoost);
    // Crisp blue-hour chamfer edge rim along left-facing structural fins & cantilevered cornice lip
    const ndv = cl01(-(n[0] * dx + n[1] * dy + n[2] * dz));
    const rimEdge = powPos(1 - ndv, 2.7) * (0.24 + 0.76 * twi) * (0.18 + crownBoost * 0.75);

    col = [
      (alb * (amb[0] * hemi * 1.35 + L4[0] * twilightKey) + L4[0] * rimEdge) * (0.36 + 0.64 * ao),
      (alb * (amb[1] * hemi * 1.35 + L4[1] * twilightKey) + L4[1] * rimEdge) * (0.36 + 0.64 * ao),
      (alb * (amb[2] * hemi * 1.44 + L4[2] * twilightKey) + L4[2] * rimEdge) * (0.36 + 0.64 * ao),
    ];

    // Analytical underside bounce light from the inverted-ziggurat luminous aperture onto the stepped
    // chamfered ziggurat coffers, lower shaft fins, and subtle cold sheen under the cantilevered crown soffit!
    const pulse = 1.0 + 0.18 * AUDIO_SUB;
    const udX = UNDERSIDE_PT[0] - px;
    const udY = UNDERSIDE_PT[1] - py;
    const udZ = UNDERSIDE_PT[2] - pz;
    const udD2 = udX * udX + udY * udY + udZ * udZ + 2.4;
    const udD = sqrt(udD2);
    const udNdl = cl01((n[0] * udX + n[1] * udY + n[2] * udZ) / udD);
    // Underside horizontal soffit faces (-nl[1]) on ziggurat steps + subtle pale rim under crown soffit coffers
    const downCatch = cl01(-nl[1]) * sstep(-20.0, -13.0, ly) * (1 - sstep(-12.5, -5.0, ly));
    const crownSoffitCatch = cl01(-nl[1]) * sstep(12.2, 13.6, ly) * (1 - sstep(13.8, 14.8, ly)) * 0.34;
    const bounce =
      ((20.0 * (0.30 + 0.70 * udNdl)) / udD2) * sstep(-19.8, -17.0, ly) * (1 - sstep(-12.6, -2.5, ly)) +
      downCatch * 0.28 +
      crownSoffitCatch;
    const bounceStrength = cl01(bounce * 0.54) * pulse;
    col[0] += L4[0] * bounceStrength;
    col[1] += L4[1] * bounceStrength * 1.01;
    col[2] += L4[2] * bounceStrength * 1.04;
  }

    // Eerie blue-hour dusk aerial haze (keeps monolith dark & menacing, keeps dark lot crisp & pitch-dark)
  const hazeRate = mat === M_MONO || mat === M_MONO_EMIT ? 0.00145 : mat === M_ASPHALT || mat === M_GRASS ? 0.00085 : 0.0015;
  const f = 1 - exp(-t * hazeRate);
  const hz = sampleSky(dx, max(dy, 0) * 0.56 + 0.02, dz);
  return [mixV(col, hz, f * 0.62), t, mat];
}

// ============================================================================
// 7. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function baseToneSwatch(mat: number, px: number, py: number, pz: number, dist: number): C3 {
  if (mat === M_ASPHALT) {
    const asp = sampleAsphalt(px, pz, dist);
    if (asp.paint > 0.25) {
      return [
        mix(36, 224, asp.paint),
        mix(44, 232, asp.paint),
        mix(42, 238, asp.paint),
      ];
    }
    if (asp.puddle > 0.2) {
      return [
        mix(34, 108, asp.puddle),
        mix(42, 146, asp.puddle),
        mix(40, 174, asp.puddle),
      ];
    }
    const g = 32 + asp.baseAlb * 210;
    return [g * 0.92, g * 1.0, g * 0.96];
  }
  if (mat === M_GRASS) {
    const near = 1 - sstep(CURB_Z + 0.2, CURB_Z + 14.0, pz);
    return [mix(34, 76, near), mix(54, 120, near), mix(36, 56, near)];
  }
  if (mat === M_CURB || mat === M_STOP || mat === M_POLE_BASE) {
    return [142, 152, 150];
  }
  if (mat === M_REBAR) {
    return [68, 58, 52];
  }
  if (mat === M_POLE) {
    return [96, 108, 114];
  }
  if (mat === M_LAMP_GLASS) {
    return [56, 76, 92];
  }
  if (mat === M_MONO_EMIT) {
    return C_MIST;
  }
  // M_MONO board-formed concrete Base Tone
  const [lx, ly, lz] = monoLocal(px, py, pz);
  const plank = hash2(floor(ly / 0.65), floor((lx + lz) / 2.25 + 30), 16);
  const k = 0.86 + 0.20 * plank;
  return [64 * k, 74 * k, 76 * k];
}

function renderNonPrintPeel(
  W: number,
  H: number,
  peel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const focal = FOCAL_REF;
  const cxRef = CX_REF;
  const cyRef = CY_REF;

  const isBase = peel === 'base_tone';
  const isNorm = peel === 'normals_shadow';

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = unit3((rx - cxRef) / focal, -(ry - cyRef) / focal, 1.0);
      const t = march(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 400.0, 200);
      const o4 = (py * W + px) * 4;

      if (t < 0) {
        if (isBase) {
          const sk = sampleSky(d[0], d[1], d[2]);
          out[o4] = cl(Math.round(sqrt(cl01(sk[0])) * 255), 0, 255);
          out[o4 + 1] = cl(Math.round(sqrt(cl01(sk[1])) * 255), 0, 255);
          out[o4 + 2] = cl(Math.round(sqrt(cl01(sk[2])) * 255), 0, 255);
        } else if (isNorm) {
          out[o4] = 22;
          out[o4 + 1] = 28;
          out[o4 + 2] = 44;
        } else {
          const grad = cl01(0.16 + 0.14 * (1 - py / H));
          out[o4] = Math.round(grad * 215);
          out[o4 + 1] = Math.round(grad * 224);
          out[o4 + 2] = Math.round(grad * 232);
        }
        out[o4 + 3] = 255;
        continue;
      }

      const hx = CAM[0] + d[0] * t;
      const hy = CAM[1] + d[1] * t;
      const hz = CAM[2] + d[2] * t;
      mapScene(hx, hy, hz);
      const mat = HIT_MAT;

      let n: V3;
      if (mat === M_ASPHALT) {
        const asp = sampleAsphalt(hx, hz, t);
        n = [asp.nx, asp.ny, asp.nz];
      } else {
        const eps = mat === M_MONO || mat === M_MONO_EMIT ? 0.0014 * t + 0.01 : 0.0012 * t + 0.001;
        n = calcNormal(hx, hy, hz, eps);
      }

      if (isBase) {
        const sw = baseToneSwatch(mat, hx, hy, hz, t);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const edge = 0.88 + 0.12 * ndv;
        out[o4] = cl(Math.round(sw[0] * edge), 0, 255);
        out[o4 + 1] = cl(Math.round(sw[1] * edge), 0, 255);
        out[o4 + 2] = cl(Math.round(sw[2] * edge), 0, 255);
      } else if (isNorm) {
        // 3D world/camera-space normals modulated by raymarched flash offset-shadow + AO
        const lx = FLASH[0] - hx;
        const ly = FLASH[1] - hy;
        const lz = FLASH[2] - hz;
        const ld = len3(lx, ly, lz) || 1;
        const sh =
          ld < 36.0 && mat !== M_MONO && mat !== M_MONO_EMIT
            ? flashShadow(hx + n[0] * 0.015, hy + n[1] * 0.015, hz + n[2] * 0.015, lx / ld, ly / ld, lz / ld, ld)
            : 1.0;
        const ao =
          mat === M_ASPHALT
            ? 1.0
            : calcAO(hx, hy, hz, n, mat === M_MONO || mat === M_MONO_EMIT ? 0.45 : 0.12);
        const mod = 0.56 + 0.44 * ao * (0.46 + 0.54 * sh);
        out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * mod * 255), 0, 255);
      } else {
        // 'geometry': Sculpted 3D architectural monochrome clay + subtle contour highlight
        const keyDir = unit3(-0.54, 0.72, -0.44);
        const ndl = cl01(n[0] * keyDir[0] + n[1] * keyDir[1] + n[2] * keyDir[2]);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const ao =
          mat === M_ASPHALT
            ? 1.0
            : calcAO(hx, hy, hz, n, mat === M_MONO || mat === M_MONO_EMIT ? 0.45 : 0.12);
        const rim = powPos(1 - ndv, 2.6);
        const clayBase =
          mat === M_MONO || mat === M_MONO_EMIT
            ? 0.76
            : mat === M_POLE || mat === M_POLE_BASE || mat === M_LAMP_GLASS
              ? 0.74
              : mat === M_STOP || mat === M_CURB
                ? 0.68
                : mat === M_GRASS
                  ? 0.44
                  : 0.36;
        let lum = clayBase * (0.20 + 0.68 * ndl + 0.14 * (0.5 + 0.5 * n[1])) * (0.48 + 0.52 * ao);
        lum += rim * (mat === M_MONO || mat === M_POLE ? 0.24 : 0.10);
        // Subtle architectural seam line accent on monolith in geometry peel
        let wire = 0;
        if (mat === M_MONO || mat === M_MONO_EMIT) {
          const [mlx, mly, mlz] = monoLocal(hx, hy, hz);
          const gy = abs(fract(mly / 2.8) - 0.5);
          const gx = abs(fract((mlx + mlz) / 2.25) - 0.5);
          wire = max(1 - sstep(0.0, 0.032, gy), 1 - sstep(0.0, 0.028, gx)) * 0.16;
        }
        out[o4] = cl(Math.round((lum * 0.94 + wire * 0.55) * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((lum * 0.98 + wire * 0.80) * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((lum * 1.03 + wire * 0.95) * 255), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 8. AMBER ITALIC 7-SEGMENT '04 12 05 DATE IMPRINT (BEVELED LCD/LED GEOMETRY)
// ============================================================================
const SEGS_7: readonly (readonly [number, number, number, number])[] = [
  [0.95, 0.0, 5.05, 0.0],    // a (top)
  [6.0, 0.95, 6.0, 4.15],    // b (upper right)
  [6.0, 5.85, 6.0, 9.05],    // c (lower right)
  [0.95, 10.0, 5.05, 10.0],  // d (bottom)
  [0.0, 5.85, 0.0, 9.05],    // e (lower left)
  [0.0, 0.95, 0.0, 4.15],    // f (upper left)
  [0.95, 5.0, 5.05, 5.0],    // g (middle)
];

const DIGIT_MAP: Readonly<Record<string, string>> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '4': 'fgbc',
  '5': 'afgcd',
};

function dateStampDist(px: number, py: number, W: number, H: number, sc: number): number {
  const text = "'04 12 05";
  const totalW = 4.2 + 6 * 9.2 + 2 * 4.8;
  let x0 = W / sc - 13.5 - totalW;
  const y0 = H / sc - 22.5;
  const X = px / sc;
  const Y = py / sc;
  let best = 1e9;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const lx = X - x0 - (y0 + 10.0 - Y) * 0.17;
    const ly = Y - y0;
    if (ch === "'") {
      // Crisp apostrophe tick
      const ax = 0.75, ay = -0.3, bx = 0.25, by = 2.65;
      const dx = bx - ax, dy = by - ay;
      const hh = cl01(((lx - ax) * dx + (ly - ay) * dy) / (dx * dx + dy * dy));
      best = min(best, len2(lx - ax - dx * hh, ly - ay - dy * hh));
    } else if (ch !== ' ') {
      const code = DIGIT_MAP[ch] ?? '';
      for (let k = 0; k < code.length; k++) {
        const s = SEGS_7[code.charCodeAt(k) - 97];
        const dx = s[2] - s[0];
        const dy = s[3] - s[1];
        const hh = cl01(((lx - s[0]) * dx + (ly - s[1]) * dy) / (dx * dx + dy * dy));
        // Slight hexagonal taper near segment tips
        const tipTaper = 1 - 0.18 * (1 - min(hh, 1 - hh) * 4.0 > 0 ? 1 - min(hh, 1 - hh) * 4.0 : 0);
        best = min(best, len2(lx - s[0] - dx * hh, ly - s[1] - dy * hh) / tipTaper);
      }
    }
    x0 += ch === "'" ? 4.2 : ch === ' ' ? 4.8 : 9.2;
  }
  return best * sc;
}

// ============================================================================
// 9. GENUINE DETERMINISTIC YCbCr 4:2:0 8x8 DCT JPEG QUANTIZATION
// ============================================================================
const QY: readonly number[] = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];

const QC: readonly number[] = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

const DCT_MAT = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  const cu = u === 0 ? Math.SQRT1_2 : 1.0;
  for (let x = 0; x < 8; x++) {
    DCT_MAT[u * 8 + x] = cu * 0.5 * cos(((2 * x + 1) * u * PI) / 16);
  }
}

function jpegQuantizePlane(
  plane: Float64Array,
  w: number,
  h: number,
  table: readonly number[],
  quality: number,
): void {
  const s = quality < 50 ? 5000 / quality : 200 - quality * 2;
  const q = new Float64Array(64);
  for (let i = 0; i < 64; i++) {
    q[i] = min(255, max(1, floor((table[i] * s + 50) / 100)));
  }
  const blk = new Float64Array(64);
  const tmp = new Float64Array(64);

  for (let by = 0; by < h; by += 8) {
    for (let bx = 0; bx < w; bx += 8) {
      for (let y = 0; y < 8; y++) {
        const sy = min(h - 1, by + y) * w;
        for (let x = 0; x < 8; x++) {
          blk[y * 8 + x] = plane[sy + min(w - 1, bx + x)] - 128.0;
        }
      }
      // Forward 2D DCT (separable)
      for (let v = 0; v < 8; v++) {
        for (let x = 0; x < 8; x++) {
          let acc = 0;
          for (let y = 0; y < 8; y++) acc += DCT_MAT[v * 8 + y] * blk[y * 8 + x];
          tmp[v * 8 + x] = acc;
        }
      }
      for (let v = 0; v < 8; v++) {
        for (let u = 0; u < 8; u++) {
          let acc = 0;
          for (let x = 0; x < 8; x++) acc += DCT_MAT[u * 8 + x] * tmp[v * 8 + x];
          const qi = q[v * 8 + u];
          blk[v * 8 + u] = Math.round(acc / qi) * qi;
        }
      }
      // Inverse 2D DCT (separable)
      for (let y = 0; y < 8; y++) {
        for (let u = 0; u < 8; u++) {
          let acc = 0;
          for (let v = 0; v < 8; v++) acc += DCT_MAT[v * 8 + y] * blk[v * 8 + u];
          tmp[y * 8 + u] = acc;
        }
      }
      for (let y = 0; y < 8 && by + y < h; y++) {
        const dy = (by + y) * w;
        for (let x = 0; x < 8 && bx + x < w; x++) {
          let acc = 0;
          for (let u = 0; u < 8; u++) acc += DCT_MAT[u * 8 + x] * tmp[y * 8 + u];
          plane[dy + bx + x] = acc + 128.0;
        }
      }
    }
  }
}

// ============================================================================
// 10. FULL V14 MASTER RENDER PIPELINE
// ============================================================================
function renderE22(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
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
  const focal = FOCAL_REF;
  const cxRef = CX_REF;
  const cyRef = CY_REF;

  const R = new Float64Array(N);
  const G = new Float64Array(N);
  const B = new Float64Array(N);
  const matBuf = new Uint8Array(N);
  const depthBuf = new Float32Array(N);

  const auraPulse = 1.0 + 0.22 * AUDIO_SUB;

  // ---- PASS 1: TRUE 3D SDF RAYMARCH + DIRECT FLASH + WET PUDDLE REFLECTION ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = unit3((rx - cxRef) / focal, -(ry - cyRef) / focal, 1.0);
      const [col, t, mat] = shadeRay(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 0);

      // Faint cool pale mist aura breathing beneath the inverted-ziggurat underside
      const ax = UNDERSIDE_PT[0] - CAM[0];
      const ay = UNDERSIDE_PT[1] - CAM[1];
      const az = UNDERSIDE_PT[2] - CAM[2];
      const tc = ax * d[0] + ay * d[1] + az * d[2];
      if (tc > 0 && tc < t + 4.5) {
        const ex = ax - d[0] * tc;
        const ey = ay - d[1] * tc;
        const ez = az - d[2] * tc;
        const d2 = ex * ex + ey * ey * 0.52 + ez * ez;
        const aura = (0.14 * exp(-d2 / 26.0) + 0.11 * exp(-d2 / 4.2)) * auraPulse;
        col[0] += L4[0] * aura;
        col[1] += L4[1] * aura * 1.01;
        col[2] += L4[2] * aura * 1.04;
      }

      const k = py * W + px;
      R[k] = col[0];
      G[k] = col[1];
      B[k] = col[2];
      matBuf[k] = mat;
      depthBuf[k] = t > 500 ? 500 : t;
    }
  }

  // ---- PASS 1B: SELECTIVE 4x SILHOUETTE ANTI-ALIASING (Razor-Smooth Monolith, Pole & Curb) ----
  const aaOff: readonly (readonly [number, number])[] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];
  for (let py = 1; py < H - 1; py++) {
    for (let px = 1; px < W - 1; px++) {
      const k = py * W + px;
      const m0 = matBuf[k];
      const z0 = depthBuf[k];
      const isEdge =
        matBuf[k - 1] !== m0 ||
        matBuf[k + 1] !== m0 ||
        matBuf[k - W] !== m0 ||
        matBuf[k + W] !== m0 ||
        abs(depthBuf[k - 1] - z0) > max(0.35, z0 * 0.08) ||
        abs(depthBuf[k + 1] - z0) > max(0.35, z0 * 0.08) ||
        abs(depthBuf[k - W] - z0) > max(0.35, z0 * 0.08) ||
        abs(depthBuf[k + W] - z0) > max(0.35, z0 * 0.08);
      if (!isEdge) continue;

      let accR = 0;
      let accG = 0;
      let accB = 0;
      for (let s = 0; s < 4; s++) {
        const rx = view.ox + (px + 0.5 + aaOff[s][0]) * view.s;
        const ry = view.oy + (py + 0.5 + aaOff[s][1]) * view.s;
        const d = unit3((rx - cxRef) / focal, -(ry - cyRef) / focal, 1.0);
        const [col, t] = shadeRay(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 0);
        const ax = UNDERSIDE_PT[0] - CAM[0];
        const ay = UNDERSIDE_PT[1] - CAM[1];
        const az = UNDERSIDE_PT[2] - CAM[2];
        const tc = ax * d[0] + ay * d[1] + az * d[2];
        if (tc > 0 && tc < t + 4.5) {
          const ex = ax - d[0] * tc;
          const ey = ay - d[1] * tc;
          const ez = az - d[2] * tc;
          const d2 = ex * ex + ey * ey * 0.52 + ez * ez;
          const aura = (0.14 * exp(-d2 / 26.0) + 0.11 * exp(-d2 / 4.2)) * auraPulse;
          col[0] += L4[0] * aura;
          col[1] += L4[1] * aura * 1.01;
          col[2] += L4[2] * aura * 1.04;
        }
        accR += col[0];
        accG += col[1];
        accB += col[2];
      }
      R[k] = accR * 0.25;
      G[k] = accG * 0.25;
      B[k] = accB * 0.25;
    }
  }

  // ---- PASS 2: WIDE-ANGLE LENS VIGNETTE, SUBTLE LATERAL CHROMATIC FRINGE & CCD SENSOR GRADE ----
  // Apply subtle wide-angle lateral CA before sensor tone mapping
  const Rca = new Float64Array(N);
  const Bca = new Float64Array(N);
  const caScale = 0.0019;
  for (let py = 0; py < H; py++) {
    const ny = (py + 0.5) / H - 0.5;
    for (let px = 0; px < W; px++) {
      const nx = (px + 0.5) / W - 0.5;
      const r2 = nx * nx + ny * ny;
      const sxR = cl(px - nx * r2 * W * caScale, 0, W - 1);
      const syR = cl(py - ny * r2 * H * caScale, 0, H - 1);
      const sxB = cl(px + nx * r2 * W * caScale, 0, W - 1);
      const syB = cl(py + ny * r2 * H * caScale, 0, H - 1);

      const x0R = floor(sxR), y0R = floor(syR), fxR = sxR - x0R, fyR = syR - y0R;
      const x1R = min(W - 1, x0R + 1), y1R = min(H - 1, y0R + 1);
      Rca[py * W + px] =
        mix(mix(R[y0R * W + x0R], R[y0R * W + x1R], fxR), mix(R[y1R * W + x0R], R[y1R * W + x1R], fxR), fyR);

      const x0B = floor(sxB), y0B = floor(syB), fxB = sxB - x0B, fyB = syB - y0B;
      const x1B = min(W - 1, x0B + 1), y1B = min(H - 1, y0B + 1);
      Bca[py * W + px] =
        mix(mix(B[y0B * W + x0B], B[y0B * W + x1B], fxB), mix(B[y1B * W + x0B], B[y1B * W + x1B], fxB), fyB);
    }
  }

  // Soft shoulder highlight roll-off (preserves #FFFFFF flash highlights), gamma encode, and
  // authentic 2004 point-and-shoot auto-white-balance green-cast CCD palette grade!
  // Grading the whole frame through the canonical E22 5-color ramp (#000000 -> #1C2820 -> #4C7838
  // -> #8AB8D0 -> #EAF2F8) gives the unmistakable haunted greenish-slate nocturnal digicam fear factor!
  const PAL_RAMP: readonly V3[] = [P0, P1, P2, P3, P4];
  const PAL_STOPS: readonly number[] = [0.0, 0.15, 0.40, 0.69, 0.94];

  for (let py = 0; py < H; py++) {
    const vy = (py + 0.5) / H - 0.5;
    for (let px = 0; px < W; px++) {
      const vx = (px + 0.5) / W - 0.5;
      const k = py * W + px;
      // Heavy cheap 2004 wide-angle zoom lens vignette closing in dark & claustrophobic at the corners
      const vig = cl01(1.04 - 1.24 * (vx * vx + vy * vy));

      // Authentic 2004 compact-CCD S-curve with dark-current pedestal: tightly groups unlit night tarmac &
      // distant embankment into a dense dark-green CCD shadow floor (#0D140F..#1A261D) while keeping the
      // eerie green grainy dusk sky, crown rim, cold horizon glow, mirror puddle & direct flash vivid!
      const tone = (v: number): number => {
        const x = max(0, v * vig);
        const s = x < 0.70 ? x : 0.70 + 0.30 * (1 - exp(-(x - 0.70) * 4.0));
        const g = sqrt(cl01(s));
        const toe = sstep(0.15, 0.41, g);
        return cl01(g * (0.12 + 0.88 * toe) * 1.08);
      };
      const cr = tone(Rca[k]);
      const cg = tone(G[k]);
      const cb = tone(Bca[k]);

      const Y = 0.299 * cr + 0.587 * cg + 0.114 * cb;
      let target: V3 = P4;
      for (let s = 0; s < 4; s++) {
        if (Y < PAL_STOPS[s + 1]) {
          target = mixV(PAL_RAMP[s], PAL_RAMP[s + 1], (Y - PAL_STOPS[s]) / (PAL_STOPS[s + 1] - PAL_STOPS[s]));
          break;
        }
      }
      // Full eerie green-cast 2004 CCD white-balance grade across dusk shadows & upper sky,
      // while preserving crisp #FFFFFF direct-flash specular peaks above 0.90
      const hiPreserve = sstep(0.88, 0.98, Y);
      const blend = 0.52 * (1 - hiPreserve);

      // Authentic 2004 ISO-800 CCD dark-current pedestal anchors deep shadows cleanly at #0D140F
      const rGr = mix(cr, target[0], blend);
      const gGr = mix(cg, target[1], blend);
      const bGr = mix(cb, target[2], blend);
      R[k] = 0.044 + rGr * 0.956;
      G[k] = 0.064 + gGr * 0.936;
      B[k] = 0.048 + bGr * 0.952;
    }
  }

  // ---- PASS 2B: AUTHENTIC 2004 ISO-800 CCD GRAIN (LUMA + CHROMA NOISE IN SHADOWS + HOT PIXELS) ----
  const rng = new Xoshiro128(0xe22014c);
  for (let k = 0; k < N; k++) {
    const Y = 0.299 * R[k] + 0.587 * G[k] + 0.114 * B[k];
    const dark = (1 - Y) * (1 - Y);
    // Palpable cursed 2004 compact-CCD nocturnal grain (full eerie strength across green sky & dusk midtones,
    // gently bounded near the CCD dark-current floor so shadows stay dense & clean)
    const floorDamp = 0.28 + 0.72 * sstep(0.09, 0.24, Y);
    const lumaN = (rng.nextFloat() + rng.nextFloat() + rng.nextFloat() - 1.5) * (0.022 + 0.056 * dark) * floorDamp;
    const cbN = (rng.nextFloat() - 0.5) * 0.056 * dark * floorDamp;
    const crN = (rng.nextFloat() - 0.5) * 0.056 * dark * floorDamp;
    R[k] = max(0.036, R[k] + lumaN + crN);
    G[k] = max(0.054, G[k] + lumaN - 0.40 * (crN + cbN));
    B[k] = max(0.040, B[k] + lumaN + cbN);
    // Authentic tiny CCD stuck/hot sensor pixels scattered in the dark dusk exposure
    if (rng.nextFloat() < 0.00022) {
      R[k] += 0.55;
      G[k] += 0.34;
      B[k] += 0.46;
    }
  }

  // ---- PASS 2C: IN-CAMERA UNSHARP MASK HALO (CRUNCHY 2004 DIGICAM ACUTANCE) ----
  const w5: readonly number[] = [1, 4, 6, 4, 1];
  const unsharpAmt = 0.95;
  for (const P of [R, G, B]) {
    const tmp = new Float64Array(N);
    const blur = new Float64Array(N);
    for (let j = 0; j < H; j++) {
      const row = j * W;
      for (let i = 0; i < W; i++) {
        let a = 0;
        for (let o = -2; o <= 2; o++) a += w5[o + 2] * P[row + cl(i + o, 0, W - 1)];
        tmp[row + i] = a * 0.0625;
      }
    }
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        let a = 0;
        for (let o = -2; o <= 2; o++) a += w5[o + 2] * tmp[cl(j + o, 0, H - 1) * W + i];
        blur[j * W + i] = a * 0.0625;
      }
    }
    for (let k = 0; k < N; k++) {
      const diff = cl(P[k] - blur[k], -0.22, 0.22);
      P[k] = cl01(P[k] + unsharpAmt * diff);
    }
  }

  // ---- PASS 3: AMBER ITALIC 7-SEGMENT '04 12 05 DATE IMPRINT (BURNED IN BEFORE JPEG SO IT RINGS!) ----
  const stampSc = min(W / 320, H / 240);
  const yStart = max(0, floor(H - 38 * stampSc));
  const xStart = max(0, floor(W - 118 * stampSc));
  for (let j = yStart; j < H; j++) {
    for (let i = xStart; i < W; i++) {
      const d = dateStampDist(i + 0.5, j + 0.5, W, H, stampSc);
      if (d > 6.5 * stampSc) continue;
      const k = j * W + i;
      const core = 1 - sstep(0.68 * stampSc, 1.24 * stampSc, d);
      const innerHot = 1 - sstep(0.15 * stampSc, 0.65 * stampSc, d);
      const glow = exp(-d / (1.55 * stampSc)) * 0.42;
      // Rich phosphor amber (#FF9E24) with hot yellow-amber filament core (#FFD27A)
      const rCore = mix(1.0, 1.0, innerHot);
      const gCore = mix(0.58, 0.80, innerHot);
      const bCore = mix(0.11, 0.36, innerHot);
      R[k] = cl01(mix(R[k] + glow * 0.98, rCore, core));
      G[k] = cl01(mix(G[k] + glow * 0.40, gCore, core));
      B[k] = cl01(mix(B[k] + glow * 0.04, bCore, core));
    }
  }

  // ---- PASS 4: GENUINE DETERMINISTIC YCbCr 4:2:0 8x8 DCT JPEG QUANTIZATION ----
  // Authentic 2004 digicam compression: QY=36 keeps sculpted concrete detail & Gate 10 banding crisp,
  // while 4:2:0 chroma subsampling at QC=25 adds true digicam chroma ringing around the date imprint & edges.
  const Yp = new Float64Array(N);
  const cw = (W + 1) >> 1;
  const ch = (H + 1) >> 1;
  const Cb = new Float64Array(cw * ch);
  const Cr = new Float64Array(cw * ch);

  for (let k = 0; k < N; k++) {
    const r = cl01(R[k]) * 255.0;
    const g = cl01(G[k]) * 255.0;
    const b = cl01(B[k]) * 255.0;
    Yp[k] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      let sb = 0;
      let sr = 0;
      let cnt = 0;
      for (let y = 2 * j; y < min(H, 2 * j + 2); y++) {
        for (let x = 2 * i; x < min(W, 2 * i + 2); x++) {
          const k = y * W + x;
          const r = cl01(R[k]) * 255.0;
          const g = cl01(G[k]) * 255.0;
          const b = cl01(B[k]) * 255.0;
          sb += 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          sr += 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          cnt++;
        }
      }
      Cb[j * cw + i] = sb / cnt;
      Cr[j * cw + i] = sr / cnt;
    }
  }

  jpegQuantizePlane(Yp, W, H, QY, 24);
  jpegQuantizePlane(Cb, cw, ch, QC, 21);
  jpegQuantizePlane(Cr, cw, ch, QC, 21);

  const out = new Uint8Array(N * 4);
  for (let j = 0; j < H; j++) {
    const crow = (j >> 1) * cw;
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const ci = crow + (i >> 1);
      const y = Yp[k];
      const cb = Cb[ci] - 128.0;
      const cr = Cr[ci] - 128.0;
      const o4 = k * 4;
      out[o4] = cl(Math.round(y + 1.402 * cr), 0, 255);
      out[o4 + 1] = cl(Math.round(y - 0.344136 * cb - 0.714136 * cr), 0, 255);
      out[o4 + 2] = cl(Math.round(y + 1.772 * cb), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 5: RESTRAINED DIGICAM VIEWFINDER CORNER CHROME (`hud !== false`) ----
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

    // Whisper-thin viewfinder corner registration L-ticks (bottom-right kept well clear of '04 12 05)
    for (let k = 0; k < tick; k++) {
      blendPx(mX + k, mY, C_MIST, 0.48);
      blendPx(mX, mY + k, C_MIST, 0.48);

      blendPx(W - 1 - mX - k, mY, C_MIST, 0.48);
      blendPx(W - 1 - mX, mY + k, C_MIST, 0.48);

      blendPx(mX + k, H - 1 - mY, C_MIST, 0.34);
      blendPx(mX, H - 1 - mY - k, C_MIST, 0.34);
    }

    const capPx = max(5.5, min(10.0, H * 0.021));
    const slugX = mX + tick + 4;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 128 < W) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'E22 // LIMINAL-JPEG', [C_MIST[0], C_MIST[1], C_MIST[2]], {
        capHeightPx: capPx,
        weight: 0.14,
        trackingFrac: 0.14,
      });
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 2.8); x++) {
        blendPx(x, ruleY, C_TWILIGHT, 0.72);
      }
    }

    // Top-right canonical 5-color E22 palette micro-swatch bar
    const swatches: readonly C3[] = [C_VOID, C_SLATE, C_MOSS, C_TWILIGHT, C_MIST, C_FLASH_HI];
    const chipW = max(5, Math.round(min(W, H) * 0.017));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - swatches.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 128) {
      for (let sIdx = 0; sIdx < swatches.length; sIdx++) {
        const col = swatches[sIdx];
        const x0 = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = x0; xx < x0 + chipW; xx++) {
            blendPx(xx, yy, col, 0.90);
          }
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'E22',
  id: 'liminal_digicam_monolith',
  title: 'Liminal Digicam & JPEG Monolith',
  subject:
    'Lot 7, After Close: a direct-flash rain-wet parking lot at blue hour with sculpted concrete wheel stops, curb, dead cobra-head streetlamp, rippled puddle mirror, wet embankment grass rim, and a hanging brutalist monolith',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderE22(width, height, opts),
};
