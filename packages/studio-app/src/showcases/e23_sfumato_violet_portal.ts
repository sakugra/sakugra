// E23 Dark-Romantic Sfumato & Violet Portal: "The Last Pilgrim at the Drowned Threshold" (v14 Visual Art Overhaul).
// Preserves the raw dark-romantic inkless sfumato soul in the canonical 5-color E23 palette
// (#090712 void obsidian, #1B1433 abyssal indigo, #3D2C7A twilight amethyst, #7A68E8 spectral lavender,
// #E6E0FF pale threshold white) plus #9D7BFF violet glow accent, rebuilt through the full v14 deterministic 3D stack:
//   - Carved Eroded Megalithic Voussoir Portal Ring: colossal chamfered 3D masonry arch suspended above the
//     drowned horizon with 26 individually settled bevelled voussoir stone blocks, a projecting weathered keystone,
//     a concentric recessed rune/relief channel with carved glyph notches, a dramatic collapsed upper-left masonry
//     breach flanked by fractured levitating stone shards, recessed inner soffit barrel chamfers catching blazing
//     violet portal backlighting, and submerged mist-shrouded lower abutment plinths.
//   - Swirling White-Violet Threshold Vortex & Backlit Storm Sky: deep parallax spiral vortex with luminous
//     white-violet core, converging tunnel rings, incandescent inner plasma lip, storm clouds drawn inward toward
//     the threshold with dark brooding cores and silver-violet backlit rims, and volumetric crepuscular light rays
//     fanning through the arch and collapsed breach.
//   - Sculpted 3D Draped Hooded Pilgrim: solitary backlit figure standing on the flooded causeway facing the
//     threshold, featuring a pointed draped cowl hood, layered weathered shoulder mantle, billowing wind-swept
//     cloak with 7 deep 3D cloth folds and tattered hem, extended hand gripping a tall gnarled walking staff with
//     a crescent iron finial, razor-crisp violet rim light, and a long raymarched shadow down the wet stones.
//   - Cracked Flooded Causeway & Flanking Eroded Standing Monoliths: bevelled ashlar flagstones with running-bond
//     mortar channels, sunken/missing edge slabs, eroded left-flank collapse, glossy rainwater puddles reflecting
//     the portal, and 16 weathered leaning standing monoliths receding into lost-edge atmospheric perspective.
//   - Physically Grounded Black-Water Mirror & Velvety Sfumato Pipeline: Schlick-Fresnel black-water reflections
//     of the portal, storm sky, monoliths, and pilgrim with distance-filtered capillary ripples; thick horizon mist
//     bank, low crawling ground fog veiling the pilgrim's boots, luminous drifting embers, selective 4x silhouette
//     AA, depth-aware lost-edge sfumato Gaussian veil, multi-radius violet bloom, canonical 5-color + #9D7BFF grade,
//     subtle dark vignette, and delicate velvet grain.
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
// 0. CONSTANTS, CANONICAL E23 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
const FOCAL_REF = 360.0;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * 0.632; // Horizon line at ~63.2% height for monumental portal dominance

// Canonical E23 5-color palette: #090712, #1B1433, #3D2C7A, #7A68E8, #E6E0FF + #9D7BFF violet glow accent
const C_VOID: C3 = [0x09, 0x07, 0x12];
const C_ABYSS: C3 = [0x1b, 0x14, 0x33];
const C_AMETHYST: C3 = [0x3d, 0x2c, 0x7a];
const C_LAVENDER: C3 = [0x7a, 0x68, 0xe8];
const C_VIOLET_ACCENT: C3 = [0x9d, 0x7b, 0xff];
const C_THRESHOLD: C3 = [0xe6, 0xe0, 0xff];

const toNorm = (c: C3): V3 => [c[0] / 255, c[1] / 255, c[2] / 255];

const P0 = toNorm(C_VOID);
const P1 = toNorm(C_ABYSS);
const P2 = toNorm(C_AMETHYST);
const P3 = toNorm(C_LAVENDER);
const P_ACC = toNorm(C_VIOLET_ACCENT);
const P4 = toNorm(C_THRESHOLD);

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
const fract = (x: number): number => x - floor(x);
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

// Pure integer deterministic hashes (zero Math.random)
function hash1(n: number, s: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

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

function fbm(x: number, y: number, s: number, oct = 4): number {
  let acc = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    acc += amp * vnoise(x, y, s + i * 7);
    norm += amp;
    const nx = 1.62 * x - 1.18 * y + 11.3;
    const ny = 1.18 * x + 1.62 * y - 6.7;
    x = nx;
    y = ny;
    amp *= 0.5;
  }
  return acc / norm;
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

function sdEllipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const k0 = len3(x / rx, y / ry, z / rz);
  if (k0 < 1e-6) return -min(rx, ry, rz);
  const k1 = len3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return (k0 * (k0 - 1.0)) / k1;
}

// ============================================================================
// 2. WORLD LAYOUT, ANCHORS & AUDIO-REACTIVE MODULATION
// ============================================================================
const CAM: V3 = [0, 2.55, 0];

// Colossal ruined voussoir stone portal ring looming centered above the drowned horizon
const PORTAL_C: V3 = [0, 15.2, 48.0];
const PORTAL_R_IN = 10.15;
const PORTAL_THICK = 3.15;
const PORTAL_DEPTH = 1.95; // Half-depth along Z (total masonry barrel depth ~3.9m)
const BREACH_ANG = 2.18;   // Upper-left (~10:30) collapsed masonry breach angle in +y-up space

// The Last Pilgrim standing on the flooded stone causeway facing the threshold
const PILGRIM_X = 0.0;
const PILGRIM_Y = 0.16;
const PILGRIM_Z = 10.7;

// Material IDs
const M_SKY = 0;
const M_WATER = 1;
const M_CAUSEWAY = 2;
const M_PORTAL_STONE = 3;
const M_MONOLITH = 4;
const M_PILGRIM_CLOAK = 5;
const M_PILGRIM_STAFF = 6;
const M_SHARD = 7;

let AUDIO_SUB = 0;
let AUDIO_BODY = 0;
let AUDIO_TRANSIENT = 0;

let HIT_MAT = M_SKY;

// ============================================================================
// 3. SCULPTED 3D SDF: ERODED MEGALITHIC VOUSSOIR PORTAL RING + BREACH SHARDS
// ============================================================================
interface BreachShard {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly rot: number;
  readonly tilt: number;
}

// 4 fractured stone shards suspended/pulled gently outward from the collapsed upper-left breach
const BREACH_SHARDS: readonly BreachShard[] = [
  { x: -7.15, y: 25.05, z: 47.4, sx: 0.72, sy: 0.56, sz: 0.85, rot: 0.42, tilt: -0.25 },
  { x: -8.85, y: 26.45, z: 48.3, sx: 0.48, sy: 0.36, sz: 0.55, rot: -0.68, tilt: 0.31 },
  { x: -5.65, y: 26.95, z: 48.9, sx: 0.38, sy: 0.30, sz: 0.44, rot: 1.05, tilt: -0.18 },
  { x: -10.05, y: 23.80, z: 47.1, sx: 0.44, sy: 0.34, sz: 0.52, rot: -0.35, tilt: 0.42 },
];

let PORTAL_IS_SHARD = false;

function sdPortalRing(x: number, y: number, z: number): number {
  const lx = x - PORTAL_C[0];
  const ly = y - PORTAL_C[1];
  const lz = z - PORTAL_C[2];

  // Tight conservative outer bounding cylinder+slab reject so distant rays fly past
  const r2d = len2(lx, ly);
  const rOutBound = max(0, r2d - 16.2);
  const rInBound = max(0, 8.6 - r2d);
  const zOutBound = max(0, abs(lz) - 4.4);
  const boundD = len2(max(rOutBound, rInBound), zOutBound);
  if (boundD > 1.2) {
    PORTAL_IS_SHARD = false;
    return boundD + 0.25;
  }

  const ang = atan2(ly, lx); // [-PI, PI], 0 right, +PI/2 top, +2.18 upper-left

  // 26 individual megalithic voussoir stone blocks around the ring
  const nBlocks = 26;
  const uBlock = ((ang + PI) / TAU) * nBlocks;
  const bIdx = floor(uBlock);
  const fBlock = uBlock - bIdx - 0.5; // [-0.5, 0.5] across each voussoir wedge

  // Per-voussoir settling jitter (radial outer protrusion & axial step)
  const bRandR = hash1(bIdx, 13) - 0.5;
  const bRandZ = hash1(bIdx, 29) - 0.5;
  const bRandIn = hash1(bIdx, 47) - 0.5;

  // Macro organic megalithic rock erosion along the outer silhouette
  const ca = cos(ang);
  const sa = sin(ang);
  const erodeMacro = fbm(ca * 2.6 + 14.2, sa * 2.6 - 8.4, 21, 4);
  const erodeFine = vnoise(ca * 8.5 + 3.1, sa * 8.5 + 9.7, 37);

  // Keystone at 12 o'clock (ang ~ +PI/2): slightly prouder & taller crown stone
  const keyDelta = abs(ang - PI * 0.5);
  const isKeystone = exp(-((keyDelta / 0.14) * (keyDelta / 0.14)));

  // Collapsed upper-left masonry breach around BREACH_ANG (+2.18 rad)
  let dBreachAng = ang - BREACH_ANG;
  if (dBreachAng > PI) dBreachAng -= TAU;
  if (dBreachAng < -PI) dBreachAng += TAU;
  const breachCore = exp(-((dBreachAng / 0.22) * (dBreachAng / 0.22)));
  const breachJag = 0.72 + 0.56 * vnoise(ang * 14.0 + 4.1, lz * 0.9, 53);

  // Inner aperture radius stays taut & sacred (minor micro-chipping), outer edge eroded & majestic
  const rInner = PORTAL_R_IN + 0.10 * bRandIn - 0.08 * isKeystone;
  let rOuter =
    PORTAL_R_IN +
    PORTAL_THICK * (0.76 + 0.52 * erodeMacro + 0.14 * erodeFine) +
    0.34 * bRandR +
    0.85 * isKeystone;

  // Dramatic upper-left collapsed stone bite
  rOuter -= breachCore * breachJag * (PORTAL_THICK * 0.98);

  const halfW = max(0.32, (rOuter - rInner) * 0.5);
  const rMid = rInner + halfW;
  const halfD = PORTAL_DEPTH + 0.22 * bRandZ + 0.28 * isKeystone - 0.55 * breachCore * (0.5 + 0.5 * erodeFine);

  // Chamfered 3D cross-section of the stone barrel (octagonal bevelled masonry profile)
  const qr = r2d - rMid;
  const qz = lz;
  // Subtle stepped inner soffit molding facing the vortex
  const innerBevel = sstep(rInner + 0.75, rInner - 0.05, r2d) * 0.28;
  let d = sdRoundBox(qr, qz, 0, halfW, max(0.35, halfD - innerBevel), 10.0, 0.22);

  // Stepped outer architrave collar rib around the front/back perimeter
  const outerCollar = sdRoundBox(r2d - (rInner + 0.88), abs(lz) - (halfD - 0.28), 0, 0.42, 0.22, 10.0, 0.08);
  d = smin(d, outerCollar, 0.12);

  // Carved bevelled radial voussoir mortar joints between all 26 stone blocks
  const arcHalf = (0.5 - abs(fBlock)) * (TAU / nBlocks) * r2d;
  const jointGroove = (1.0 - sstep(0.035, 0.16, arcHalf)) * 0.22;
  d += jointGroove;

  // Recessed circular ancient rune / relief channel carved into the front (-lz) and back (+lz) faces
  const runeR = rInner + 1.56;
  const inFrontFace = sstep(halfD - 0.85, halfD - 0.10, abs(lz));
  const runeChannel = 1.0 - sstep(0.14, 0.34, abs(r2d - runeR));
  // Carved periodic megalithic sigil/glyph notches recessed inside the channel on each voussoir
  const glyphPhase = abs(fract(uBlock * 2.0 + 0.25) - 0.5);
  const glyphCut = (1.0 - sstep(0.12, 0.24, glyphPhase)) * (1.0 - sstep(0.08, 0.26, abs(r2d - runeR)));
  d += (runeChannel * 0.13 + glyphCut * 0.10) * inFrontFace * (1.0 - breachCore * 0.85);

  // Organic stone weathering & stratified rain-carved pitting
  const pit = (vnoise(lx * 0.95 + 3.2, ly * 0.95 + lz * 1.1, 61) - 0.5) * 0.14;
  const crack = (1.0 - sstep(0.0, 0.06, abs(vnoise(lx * 0.55 + lz * 0.4, ly * 0.55, 67) - 0.5))) * 0.10;
  d += pit + crack;

  // Conservative scaling factor for displaced stone SDF so raymarcher never overshoots
  d *= 0.72;

  // Fractured levitating stone shards drifting outward from the collapsed upper-left breach
  let isShard = false;
  if (lx < -3.5 && ly > 5.5) {
    for (let i = 0; i < BREACH_SHARDS.length; i++) {
      const sh = BREACH_SHARDS[i];
      const dx = x - sh.x;
      const dy = y - sh.y;
      const dz = z - sh.z;
      const c1 = cos(sh.rot);
      const s1 = sin(sh.rot);
      const rx = c1 * dx - s1 * dy;
      const ry = s1 * dx + c1 * dy;
      const c2 = cos(sh.tilt);
      const s2 = sin(sh.tilt);
      const ry2 = c2 * ry - s2 * dz;
      const rz2 = s2 * ry + c2 * dz;
      const chip = (vnoise(rx * 2.4 + i * 5.1, ry2 * 2.4 + rz2 * 2.1, 79) - 0.5) * 0.12;
      const ds = (sdRoundBox(rx, ry2, rz2, sh.sx, sh.sy, sh.sz, 0.09) + chip) * 0.82;
      if (ds < d) {
        d = ds;
        isShard = true;
      }
    }
  }

  PORTAL_IS_SHARD = isShard;
  return d;
}

// ============================================================================
// 4. SCULPTED 3D SDF: WEATHERED FLANKING STANDING MONOLITHS
// ============================================================================
interface MonolithSpec {
  readonly x: number;
  readonly z: number;
  readonly h: number;
  readonly rx: number;
  readonly rz: number;
  readonly yaw: number;
  readonly leanX: number;
  readonly leanZ: number;
  readonly cY: number;
  readonly sY: number;
  readonly seed: number;
  readonly spireSplit: boolean;
}

function buildMonoliths(): readonly MonolithSpec[] {
  // Hand-curated dark-romantic composition preserving v13's iconic asymmetric spire silhouettes:
  //   - Far-left jagged twin-spired eroded ruin rising from the black water
  //   - Far-right tall slender sentinel obelisk framing the edge of the abyss
  //   - Slender weathered standing stones flanking the drowned causeway wide enough to let the
  //     colossal suspended portal ring and its mirror reflection breathe majestically
  const raw: readonly [number, number, number, number, number, number, number, number, number, boolean][] = [
    // [x, z, h, rx, rz, yaw, leanX, leanZ, seed, spireSplit]
    // Iconic outer sentinels (left jagged twin spire, right tall slender obelisk cleanly framed inside 4:3)
    [-7.4, 14.8, 4.15, 0.54, 0.44, 0.35, 0.05, -0.02, 101, true],   // Far-left jagged twin-spired ruin
    [8.7, 15.8, 7.45, 0.34, 0.30, -0.28, -0.02, 0.02, 102, false],  // Far-right tall dark sentinel spire
    // Mid-avenue slender eroded needles flanking the causeway corridor
    [-5.1, 18.8, 4.95, 0.32, 0.28, 0.52, 0.03, 0.02, 103, false],
    [5.2, 19.4, 5.45, 0.30, 0.27, -0.44, -0.04, 0.01, 104, false],
    [-10.4, 22.0, 4.55, 0.50, 0.42, -0.18, 0.05, -0.02, 105, true],
    [8.2, 23.6, 4.85, 0.36, 0.32, 0.61, -0.03, 0.02, 106, false],
    // Inner receding standing stones dissolving softly into the luminous horizon mist
    [-5.9, 26.8, 5.75, 0.34, 0.30, -0.62, 0.04, 0.02, 107, false],
    [6.1, 27.6, 6.05, 0.33, 0.29, 0.38, -0.04, -0.02, 108, false],
    [-12.8, 29.5, 5.85, 0.64, 0.54, 0.24, 0.04, 0.01, 109, false],
    [12.5, 31.0, 5.40, 0.58, 0.50, -0.52, -0.03, 0.02, 110, true],
    // Distant threshold approach spires veiled in mist
    [-7.6, 34.8, 6.20, 0.44, 0.38, 0.19, 0.03, -0.02, 111, false],
    [7.8, 36.0, 5.95, 0.42, 0.36, -0.34, -0.04, 0.02, 112, false],
    [-11.2, 40.5, 6.80, 0.62, 0.52, 0.48, 0.02, 0.02, 113, false],
    [11.4, 41.2, 6.50, 0.58, 0.50, -0.41, -0.03, -0.02, 114, false],
  ];

  return raw.map(([x, z, h, rx, rz, yaw, leanX, leanZ, seed, spireSplit]) => ({
    x,
    z,
    h,
    rx,
    rz,
    yaw,
    leanX,
    leanZ,
    cY: cos(yaw),
    sY: sin(yaw),
    seed,
    spireSplit,
  }));
}

const MONOLITHS: readonly MonolithSpec[] = buildMonoliths();

function sdOneMonolith(m: MonolithSpec, x: number, y: number, z: number): number {
  const dx0 = x - m.x;
  const dz0 = z - m.z;
  const rHoriz = max(m.rx, m.rz) * 2.0 + abs(m.leanX) * m.h + 0.55;
  const hOut = max(0, len2(dx0, dz0) - rHoriz);
  const yOut = max(0, y - (m.h + 1.1));
  if (hOut > 0.30 || yOut > 0.30) return len2(hOut, yOut) + 0.12;

  // Apply subtle eerie megalithic lean & local yaw rotation
  const ly = max(0, y);
  const sx = dx0 - m.leanX * ly;
  const sz = dz0 - m.leanZ * ly;
  const lx = m.cY * sx - m.sY * sz;
  const lz = m.sY * sx + m.cY * sz;

  const t = cl01(y / m.h);
  // Slender weathered organic taper toward jagged summit
  const taper = 1.0 - 0.48 * t + 0.08 * sin(t * PI * 2.1 + m.seed);
  const wx = m.rx * taper;
  const wz = m.rz * taper;

  // Main chamfered monolith shaft
  let d = sdRoundBox(lx, y - m.h * 0.5, lz, wx, m.h * 0.52, wz, 0.075);

  // Clean diagonal fractured top crown + smooth eroded summit (strictly Lipschitz-safe)
  const fracSlope = (m.seed % 2 === 0 ? 1 : -1) * 0.58 * lx + 0.24 * lz;
  const jag = (vnoise(lx * 1.5 + m.seed, lz * 1.5, 89) - 0.5) * 0.24;
  const topCut = (y - (m.h - 0.22 + fracSlope + jag)) * 0.78;
  d = max(d, topCut);

  // Optional twin-spired eroded cleft (for iconic jagged left ruin)
  if (m.spireSplit && y > m.h * 0.46) {
    const cleft = sdBox(lx - 0.06, y - m.h * 0.88, lz, 0.14, m.h * 0.36, m.rz * 1.6);
    d = max(d, -cleft);
  }

  // Carved vertical weathered flutes & horizontal stone fracture seams
  const flute = (1.0 - sstep(0.0, 0.07, abs(lx) - wx * 0.42)) * 0.045;
  const strat = (1.0 - sstep(0.0, 0.05, abs(fract(y * 0.62 + m.seed * 0.13) - 0.5))) * 0.048;
  const rough = (vnoise(lx * 1.9 + m.seed, y * 1.1 + lz * 1.8, 97) - 0.5) * 0.052;
  d += flute + strat + rough;

  // Subtle submerged stone base collar at waterline
  if (y < 0.70) {
    const plinth = sdRoundBox(lx, y - 0.08, lz, m.rx * 1.24, 0.18, m.rz * 1.24, 0.05);
    d = smin(d, plinth, 0.10);
  }

  return d * 0.64;
}

function sdMonoliths(x: number, y: number, z: number): number {
  // Exact conservative outer slab distance so rays never overstep into a monolith
  const zOut = max(0, max(12.2 - z, z - 43.2));
  const yOut = max(0, y - 9.2);
  const xIn = max(0, 3.6 - abs(x));
  if (zOut > 0.4 || yOut > 0.4 || xIn > 0.4) {
    return len3(xIn, yOut, zOut) + 0.12;
  }
  let best = 1e5;
  for (let i = 0; i < MONOLITHS.length; i++) {
    const d = sdOneMonolith(MONOLITHS[i], x, y, z);
    if (d < best) best = d;
  }
  return best;
}

// ============================================================================
// 5. SCULPTED 3D SDF: CRACKED FLOODED STONE CAUSEWAY
// ============================================================================
// Returns causeway surface info for both geometry and wet-stone shading
interface CausewayCell {
  readonly u: number;
  readonly v: number;
  readonly fx: number;
  readonly fz: number;
  readonly hTop: number;
  readonly missing: boolean;
  readonly edgeDist: number;
}

function sampleCausewayCell(x: number, z: number): CausewayCell {
  // Organic ragged causeway half-width (~1.52m near foreground, narrowing subtly, eroded left bite around z~16)
  const edgeWave = (vnoise(z * 0.55, 3.7, 131) - 0.5) * 0.36;
  const leftCollapse = x < 0 ? 0.55 * exp(-((z - 16.5) / 2.2) * ((z - 16.5) / 2.2)) : 0;
  const rightCollapse = x > 0 ? 0.34 * exp(-((z - 25.0) / 2.5) * ((z - 25.0) / 2.5)) : 0;
  const halfW = 1.54 + edgeWave - leftCollapse - rightCollapse;
  const edgeDist = halfW - abs(x);

  // Staggered running-bond megalithic ashlar flagstones
  const rowPitch = 0.86;
  const colPitch = 0.68;
  const v = floor(z / rowPitch);
  const rowStagger = (v & 1) !== 0 ? 0.5 * colPitch : 0.0;
  const xs = x + rowStagger;
  const u = floor(xs / colPitch);
  const fx = fract(xs / colPitch) - 0.5;
  const fz = fract(z / rowPitch) - 0.5;

  const hCell = hash2(u, v, 137);
  const hMiss = hash2(u, v, 149);

  // Keep central pilgrim path intact while letting outer slabs sink or fracture into the black lake
  const nearPilgrim = abs(x) < 0.72 && abs(z - PILGRIM_Z) < 2.2;
  const missing = !nearPilgrim && z > 4.2 && abs(x) > 0.62 && hMiss < 0.14;

  // Individual flagstone settling height above water (y = 0)
  const sinkEdge = sstep(0.45, -0.05, edgeDist) * 0.11;
  const farSink = sstep(30.0, 44.5, z) * 0.14;
  const slabTilt = (hash2(u, v, 157) - 0.5) * 0.032 * fx + (hash2(u, v, 163) - 0.5) * 0.026 * fz;
  const hTop = 0.165 + (hCell - 0.5) * 0.042 + slabTilt - sinkEdge - farSink;

  return { u, v, fx, fz, hTop, missing, edgeDist };
}

function sdCauseway(x: number, y: number, z: number): number {
  if (z < 0.5 || z > 46.0 || abs(x) > 2.35 || y > 0.75) {
    const dx = max(0, abs(x) - 2.1);
    const dy = max(0, y - 0.35);
    const dz = max(0, max(0.5 - z, z - 45.5));
    return len3(dx, dy, dz) + 0.08;
  }

  const c = sampleCausewayCell(x, z);
  let d = 1e5;

  if (!c.missing && c.edgeDist > -0.18) {
    // Bevelled 3D flagstone top with recessed mortar grooves between slabs
    const gapX = max(0, abs(c.fx) - 0.455) * 0.68;
    const gapZ = max(0, abs(c.fz) - 0.460) * 0.86;
    const mortarDip = max(gapX, gapZ) * 2.15;
    const microStone = (vnoise(x * 5.2, z * 4.8, 173) - 0.5) * 0.012;
    const slabY = y - (c.hTop - mortarDip + microStone);
    const edgeD = -c.edgeDist;
    // Chamfered outer stone margin dropping cleanly into the dark water
    d = len2(max(slabY, 0), max(edgeD, 0)) + min(max(slabY, edgeD), 0);
  }

  // Two low broken weathered curb stones resting along the flooded causeway edge
  if (abs(z - 7.1) < 1.2 && abs(x + 1.38) < 0.9) {
    const curbL = sdRoundBox(x + 1.38, y - 0.24, z - 7.1, 0.20, 0.22, 0.52, 0.045);
    d = min(d, curbL);
  }
  if (abs(z - 13.8) < 1.2 && abs(x - 1.42) < 0.9) {
    const curbR = sdRoundBox(x - 1.42, y - 0.22, z - 13.8, 0.19, 0.20, 0.48, 0.045);
    d = min(d, curbR);
  }

  return d * 0.78;
}

// ============================================================================
// 6. SCULPTED 3D SDF: THE LAST PILGRIM (HOOD, BILLOWING CLOAK & STAFF)
// ============================================================================
let PILGRIM_IS_STAFF = false;

function sdPilgrim(x: number, y: number, z: number): number {
  const lx = x - PILGRIM_X;
  const ly = y - PILGRIM_Y;
  const lz = z - PILGRIM_Z;

  // Tight bounding box reject so 98% of scene rays skip pilgrim sculpt in 4 ops
  const bx = max(0, abs(lx - 0.12) - 1.05);
  const by = max(0, abs(ly - 1.02) - 1.25);
  const bz = max(0, abs(lz) - 0.85);
  const bDist = len3(bx, by, bz);
  if (bDist > 0.18) {
    PILGRIM_IS_STAFF = false;
    return bDist + 0.08;
  }

  // --- A. Billowing Wind-Swept Cloak Body (y = 0.00 .. 1.36) ---
  // Portal wind gently sweeps the lower hem to the right (+lx) and slightly forward (+lz)
  const hFrac = cl01(ly / 1.36); // 0 at wet stone hem, 1 at shoulders
  const invH = 1.0 - hFrac;
  const windX = 0.145 * invH * invH + 0.035 * sin(invH * PI * 1.4);
  const windZ = 0.065 * invH * invH;

  const cx = lx - windX;
  const cz = lz - windZ;
  const ang = atan2(cz, cx);

  // Sculpted 3D flowing cloth pleats/folds growing deeper toward the flared hem
  const foldA = sin(ang * 5.0 + 0.55 - invH * 1.15) * 0.042 * (0.25 + 0.75 * invH);
  const foldB = sin(ang * 8.0 - 1.10 + invH * 0.85) * 0.022 * invH;
  const foldC = cos(ang * 3.0 + 0.30) * 0.028 * (0.35 + 0.65 * invH);
  const folds = foldA + foldB + foldC;

  // Base elliptical cloak cross-section: narrow waist/shoulders flaring smoothly to a dramatic hem
  const rxCloak = mix(0.39, 0.22, powPos(hFrac, 0.72)) + folds;
  const rzCloak = mix(0.29, 0.155, powPos(hFrac, 0.72)) + folds * 0.78;
  const rEll = len2(cx / max(0.08, rxCloak), cz / max(0.08, rzCloak));
  const radialD = (rEll - 1.0) * min(rxCloak, rzCloak);

  // Subtle tattered scalloped lower hem resting just above the wet flagstone
  const hemTatter = 0.028 * sin(ang * 7.0 + 1.2) + 0.018 * cos(ang * 11.0 - 0.6);
  const bottomCut = (0.01 + hemTatter) - ly;
  const topCut = ly - 1.38;
  let dCloak = max(radialD, max(bottomCut, topCut));

  // --- B. Layered Weathered Shoulder Mantle / Capelet (y = 0.96 .. 1.44) ---
  const mFrac = cl01((ly - 0.96) / 0.48);
  const mRx = mix(0.335, 0.185, mFrac * mFrac) + 0.016 * sin(ang * 6.0 + 0.4) * (1.0 - mFrac);
  const mRz = mix(0.215, 0.135, mFrac * mFrac) + 0.012 * cos(ang * 5.0) * (1.0 - mFrac);
  const mEll = (len2(lx / mRx, (lz - 0.01) / mRz) - 1.0) * min(mRx, mRz);
  const mantle = max(mEll, max(0.96 - ly + 0.025 * sin(ang * 4.0), ly - 1.44));
  dCloak = smin(dCloak, mantle, 0.065);

  // --- C. Sculpted 3D Draped Hood & Cowl Collar (y = 1.34 .. 1.72) ---
  // Smooth rounded shoulder-to-neck cowl wrap
  const cowl = sdEllipsoid(lx, ly - 1.39, lz, 0.235, 0.105, 0.175);
  // Main domed hood enveloping the head, gazing slightly upward into the colossal portal
  const hoodDome = sdEllipsoid(lx, ly - 1.54, lz - 0.015, 0.148, 0.175, 0.165);
  // Draped pointed rear hood tip trailing gently back-right in the threshold draft
  const hoodTip = sdTapCap(lx, ly, lz, 0.0, 1.58, 0.01, 0.055, 1.48, -0.155, 0.115, 0.026);
  const hood = smin(smin(cowl, hoodDome, 0.055), hoodTip, 0.045);
  dCloak = smin(dCloak, hood, 0.05);

  // --- D. Extended Right Arm & Sleeved Hand Gripping the Walking Staff ---
  const rArm = sdTapCap(lx, ly, lz, 0.21, 1.28, 0.02, 0.44, 1.04, 0.06, 0.078, 0.052);
  dCloak = smin(dCloak, rArm, 0.045);

  // --- E. Tall Gnarled Pilgrim Walking Staff + Carved Iron Crescent Finial ---
  // Held right, planted firmly on the wet flagstone at (0.50, 0.0, 0.05), rising cleanly past hood with clear air below the portal
  const bowX = 0.015 * sin(ly * 2.9 + 0.5);
  const bowZ = 0.011 * cos(ly * 2.4 - 0.4);
  let dStaff = sdTapCap(
    lx - bowX, ly, lz - bowZ,
    0.50, -0.02, 0.05,
    0.43, 1.84, 0.08,
    0.024, 0.019,
  );
  // Carved iron ferrule ring & open crescent finial crowning the staff top (catches bright violet rim glint!)
  const collar = sdEllipsoid(lx - 0.435, ly - 1.79, lz - 0.08, 0.036, 0.024, 0.036);
  const fx = lx - 0.43;
  const fy = ly - 1.91;
  const fz = lz - 0.08;
  const ringR = abs(len2(fx, fy) - 0.082);
  const finialRing = len2(ringR, fz) - 0.015;
  // Open upper gap on the crescent finial so it reads as an ancient pilgrim crook/crescent
  const finialCut = sdEllipsoid(fx - 0.03, fy - 0.072, fz, 0.052, 0.052, 0.08);
  const finial = max(finialRing, -finialCut);
  dStaff = min(dStaff, min(collar, finial));

  dCloak *= 0.82;
  if (dStaff < dCloak) {
    PILGRIM_IS_STAFF = true;
    return dStaff;
  }
  PILGRIM_IS_STAFF = false;
  return dCloak;
}

// ============================================================================
// 7. MASTER SCENE SDF, RAYMARCHER, NORMALS, SHADOWS & AO
// ============================================================================
function mapSolids(x: number, y: number, z: number): number {
  let d = 1e5;
  let mat = M_SKY;

  const dp = sdPilgrim(x, y, z);
  if (dp < d) {
    d = dp;
    mat = PILGRIM_IS_STAFF ? M_PILGRIM_STAFF : M_PILGRIM_CLOAK;
  }

  const dc = sdCauseway(x, y, z);
  if (dc < d) {
    d = dc;
    mat = M_CAUSEWAY;
  }

  const dr = sdPortalRing(x, y, z);
  if (dr < d) {
    d = dr;
    mat = PORTAL_IS_SHARD ? M_SHARD : M_PORTAL_STONE;
  }

  const dm = sdMonoliths(x, y, z);
  if (dm < d) {
    d = dm;
    mat = M_MONOLITH;
  }

  HIT_MAT = mat;
  return d;
}

function mapScene(x: number, y: number, z: number): number {
  let d = y; // Endless black-water mirror plane at y = 0
  let mat = M_WATER;

  const ds = mapSolids(x, y, z);
  if (ds < d) {
    d = ds;
    mat = HIT_MAT;
  }

  HIT_MAT = mat;
  return d;
}

function march(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number,
  maxSteps = 180,
): number {
  let t = 0.03;
  // Analytical water plane intersection limit for downward rays so empty lake rays never waste steps
  const tWater = dy < -1e-4 ? -oy / dy : 1e9;
  const limit = min(tMax, tWater + 0.05);

  for (let i = 0; i < maxSteps; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = mapScene(px, py, pz);
    if (d < 0.0007 * t + 0.0005) return t;
    t += d;
    if (t > limit) {
      // Snap cleanly to water plane if ray reached tWater without hitting a solid above water
      if (tWater > 0.03 && tWater < tMax) {
        const wx = ox + dx * tWater;
        const wz = oz + dz * tWater;
        const ds = mapSolids(wx, 0.0, wz);
        if (ds >= 0.002) {
          HIT_MAT = M_WATER;
          return tWater;
        }
      }
      break;
    }
  }
  return -1;
}

// Fast reflection raymarch (solids only: portal ring, monoliths, pilgrim)
function marchReflection(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number,
): number {
  let t = 0.08;
  for (let i = 0; i < 88; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    const d = mapSolids(px, py, pz);
    if (d < 0.0022 * t + 0.003) return t;
    t += max(d, 0.04);
    if (t > tMax || py < -0.5) break;
  }
  return -1;
}

function calcNormal(x: number, y: number, z: number, e: number): V3 {
  const a = mapSolids(x + e, y - e, z - e);
  const b = mapSolids(x - e, y - e, z + e);
  const c = mapSolids(x - e, y + e, z - e);
  const d = mapSolids(x + e, y + e, z + e);
  return unit3(a - b - c + d, -a - b + c + d, -a + b - c + d);
}

// Soft raymarched shadow cast by the Pilgrim & monoliths from the colossal portal light
function portalShadow(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  tMax: number,
): number {
  let t = 0.06;
  let res = 1.0;
  for (let i = 0; i < 36 && t < tMax; i++) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    // Only test pilgrim + monoliths for crisp dramatic ground shadows (avoid self-shadowing on portal)
    const d = min(sdPilgrim(px, py, pz), sdMonoliths(px, py, pz));
    if (d < 0.004) return 0.0;
    res = min(res, (7.5 * d) / t);
    t += max(d, 0.06);
  }
  return cl01(res);
}

function calcAO(px: number, py: number, pz: number, n: V3, stepScale: number): number {
  let occ = 0;
  let w = 1.0;
  for (let k = 1; k <= 4; k++) {
    const h = stepScale * k;
    const d = mapScene(px + n[0] * h, py + n[1] * h, pz + n[2] * h);
    occ += (h - d) * w;
    w *= 0.54;
  }
  return cl01(1.0 - (1.85 * occ) / stepScale);
}

// ============================================================================
// 8. SWIRLING WHITE-VIOLET VORTEX, BACKLIT STORM SKY & VOLUMETRIC CREPUSCULAR RAYS
// ============================================================================
// Evaluates the portal-plane coordinates where a world ray (ox,oy,oz) + t*(dx,dy,dz) crosses z = PORTAL_C[2]
interface SkySample {
  readonly L: number;       // Luminance value (~0 .. 1.6)
  readonly accent: number;  // Violet glow accent weight (0 .. 1)
}

function sampleVortexAndSky(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
): SkySample {
  const pulse = 1.0 + 0.14 * AUDIO_SUB;
  const swirlShift = 0.35 * AUDIO_BODY;

  // Intersect ray with the portal plane z = PORTAL_C[2]
  const tPlane = dz > 1e-4 ? (PORTAL_C[2] - oz) / dz : 48.0;
  const px = ox + dx * tPlane - PORTAL_C[0];
  const py = oy + dy * tPlane - PORTAL_C[1];
  const dist = len2(px, py);
  const r = dist / PORTAL_R_IN;
  const ang = atan2(py, px);

  // Soft atmospheric portal halo spreading across the brooding night sky
  const haloNear = exp(-max(0, dist - PORTAL_R_IN) / 7.8) * 0.78;
  const haloWide = exp(-dist / 22.0) * 0.24;
  const halo = (haloNear + haloWide) * pulse;

  // Deep obsidian-violet dusk gradient keeping outer void spacious & dramatic
  const horizonGlow = exp(-abs(dy) * 8.5) * 0.14 * exp(-abs(dx) * 3.0);
  let L = 0.018 + 0.026 * sstep(0.42, -0.02, dy) + horizonGlow;
  let accent = halo * 0.72;

  // --- A. Swirling Backlit Storm Clouds drawn toward the threshold ---
  if (r > 0.94) {
    const twist = 1.85 * exp(-dist / 21.0) + swirlShift * 0.25;
    const ca = cos(ang + twist);
    const sa = sin(ang + twist);
    const qx = (dist * ca) / 12.6;
    const qy = (dist * sa) / 7.6;

    const warp = fbm(qx * 1.35 + 3.4, qy * 1.35 - 1.9, 211, 3);
    const c = fbm(qx + 1.85 * warp, qy + 1.25 * warp + 6.8, 223, 4);
    const cloudMask = sstep(0.35, 0.70, c);
    const skyBase = L + halo * 0.74;

    // Thin storm cloud fringes burn with backlit violet scattering; thick storm cores stay dark & brooding
    const cloudEdgeLit = 1.50 - 1.26 * sstep(0.45, 0.78, c);
    const cloudL = 0.014 + halo * max(0.08, cloudEdgeLit);
    L = mix(skyBase, cloudL, cloudMask * 0.92);
    accent = max(accent, halo * cloudEdgeLit * cloudMask * 0.65);

    // Volumetric crepuscular god rays fanning radially from the threshold & pouring through the collapsed breach
    const rn =
      vnoise(cos(ang) * 6.2 + 41.0, sin(ang) * 6.2 + 41.0, 239) * 0.58 +
      vnoise(cos(ang) * 15.5 + 9.2, sin(ang) * 15.5 + 9.2, 241) * 0.42;

    // Dramatic brighter ray burst escaping through the collapsed upper-left masonry breach
    let dBAng = ang - BREACH_ANG;
    if (dBAng > PI) dBAng -= TAU;
    if (dBAng < -PI) dBAng += TAU;
    const breachRayBoost = 1.0 + 1.85 * exp(-((dBAng / 0.28) * (dBAng / 0.28)));

    const rayMask = sstep(0.46, 0.80, rn) * breachRayBoost;
    const rayFalloff = exp(-max(0, dist - PORTAL_R_IN - 1.6) / 17.5);
    const rayVal = rayMask * rayFalloff * 0.28 * (1.0 - cloudMask * 0.48) * pulse;
    L += rayVal;
    accent += rayVal * 1.6;
  }

  // --- B. Swirling White-Violet Vortex inside the Megalithic Aperture ---
  if (r < 1.06) {
    // Multi-layered 3D parallax vortex funnel: outer vortex arms + deeper core swirl
    const tw1 = 2.55 / (r + 0.22) + swirlShift;
    const va1 = ang + tw1;
    const arms1 = fbm(cos(va1) * r * 3.1 + 11.2, sin(va1) * r * 3.1 + 4.8, 251, 4);

    // Secondary deeper counter-shaded spiral filaments for painterly dimensional depth
    const tw2 = 3.85 / (r + 0.34) - swirlShift * 0.5;
    const va2 = ang + tw2;
    const arms2 = fbm(cos(va2) * r * 4.4 - 5.1, sin(va2) * r * 4.4 + 8.3, 263, 3);

    const spiral = 0.5 + 0.5 * sin(2.0 * va1 + r * 5.2);
    const tunnel = 0.5 + 0.5 * sin(16.5 / (r + 0.34));
    const core = exp(-r * r * 4.4);
    // Razor-bright incandescent plasma lip hugging the inner bevelled voussoir stones
    const lip = exp(-(((1.0 - r) / 0.056) * ((1.0 - r) / 0.056))) * (1.0 + 0.22 * AUDIO_TRANSIENT);
    const innerEdgeShadow = sstep(0.86, 1.01, r) * 0.12;

    const vLum =
      (0.32 +
        0.42 * arms1 * (1.0 - 0.28 * r) +
        0.18 * arms2 * (1.0 - 0.42 * r) +
        0.19 * spiral * arms1 +
        0.07 * tunnel * (1.0 - r) +
        0.96 * core +
        0.58 * lip -
        innerEdgeShadow) *
      pulse;

    const vMask = sstep(1.04, 0.965, r);
    L = mix(L, vLum, vMask);
    // Violet glow accent peaks in the swirling vortex mid-band & fiery inner plasma lip
    const vAcc = cl01((1.0 - core * 0.78) * (0.62 + 0.38 * spiral) + lip * 0.80);
    accent = mix(accent, vAcc, vMask);
  }

  return { L, accent: cl01(accent) };
}

// ============================================================================
// 9. PHYSICAL BLACK-WATER RIPPLES, SURFACE SHADING & ATMOSPHERIC PERSPECTIVE
// ============================================================================
function waterNormal(x: number, z: number, dist: number): V3 {
  // Silky obsidian-glass black mirror water touched by a faint organic breeze (zero staircase ripples!)
  const atten = 1.0 / (1.0 + 0.068 * dist);
  const amp = (0.011 + 0.005 * AUDIO_BODY) * atten;
  const eps = 0.22;
  const h0 =
    0.62 * vnoise(x * 0.32, z * 0.95, 307) +
    0.26 * vnoise(x * 0.82 + 4.3, z * 2.15 - 2.1, 311) +
    0.12 * vnoise(x * 1.75 - 1.7, z * 4.10 + 3.4, 313);
  const hx =
    0.62 * vnoise((x + eps) * 0.32, z * 0.95, 307) +
    0.26 * vnoise((x + eps) * 0.82 + 4.3, z * 2.15 - 2.1, 311) +
    0.12 * vnoise((x + eps) * 1.75 - 1.7, z * 4.10 + 3.4, 313);
  const hz =
    0.62 * vnoise(x * 0.32, (z + eps) * 0.95, 307) +
    0.26 * vnoise(x * 0.82 + 4.3, (z + eps) * 2.15 - 2.1, 311) +
    0.12 * vnoise(x * 1.75 - 1.7, (z + eps) * 4.10 + 3.4, 313);
  return unit3((hx - h0) * (amp / eps) * 1.35, 1.0, (hz - h0) * (amp / eps) * 1.55);
}

interface ShadeResult {
  readonly L: number;
  readonly accent: number;
  readonly t: number;
  readonly mat: number;
  readonly sharp: number; // 1 = preserve razor detail through sfumato veil, 0 = velvety lost-edge blur
}

function shadeSolidSurface(
  mat: number,
  hx: number, hy: number, hz: number,
  dx: number, dy: number, dz: number,
  t: number,
  depthBounce: number,
): [number, number, number] {
  // Returns [L, accent, sharp]
  const eps = mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF ? 0.0025 : 0.0016 * t + 0.004;
  const n = calcNormal(hx, hy, hz, eps);
  const ndv = cl01(-(n[0] * dx + n[1] * dy + n[2] * dz));

  // Primary key light direction from the colossal glowing threshold vortex
  const plx = PORTAL_C[0] - hx;
  const ply = PORTAL_C[1] - hy;
  const plz = PORTAL_C[2] - hz;
  const pDist = len3(plx, ply, plz) || 1;
  const pl = [plx / pDist, ply / pDist, plz / pDist] as const;
  const ndl = cl01(n[0] * pl[0] + n[1] * pl[1] + n[2] * pl[2]);

  // Ambient sky zenith lift
  const skyFill = 0.5 + 0.5 * n[1];

  // Background atmosphere sampled along the same view ray (for lost-edge sfumato fog)
  const bg = sampleVortexAndSky(CAM[0], CAM[1], CAM[2], dx, dy, dz);

  if (mat === M_PORTAL_STONE || mat === M_SHARD) {
    const lx = hx - PORTAL_C[0];
    const ly = hy - PORTAL_C[1];
    const lz = hz - PORTAL_C[2];
    const r2d = len2(lx, ly);
    const ang = atan2(ly, lx);
    const ao = depthBounce === 0 ? calcAO(hx, hy, hz, n, 0.34) : 0.72;

    // Direction radially inward toward the glowing vortex aperture center
    const inX = -lx / (r2d || 1);
    const inY = -ly / (r2d || 1);
    const facingInner = cl01(n[0] * inX + n[1] * inY);
    const facingBack = cl01(n[2]);

    // Stone grain & dark basalt-violet base tone
    const grain = fbm(lx * 0.65 + lz * 0.4, ly * 0.65, 331, 3);
    const uBlock = ((ang + PI) / TAU) * 26.0;
    const bShade = (hash1(floor(uBlock), 337) - 0.5) * 0.032;
    let L = (0.044 + 0.038 * grain + bShade) * (0.42 + 0.58 * ao);

    // Taut, sculptural inner-rim portal backlighting preserving carved stone joints & bevels
    const distFromLip = max(0, r2d - PORTAL_R_IN);
    const innerRim =
      exp(-distFromLip * 2.45) * (0.28 + 0.64 * facingInner + 0.20 * (1.0 - ndv)) * (0.52 + 0.48 * ao);
    // Subtle violet scatter grazing the recessed rune channel & carved bevels
    const runeGlow =
      (1.0 - sstep(0.16, 0.46, abs(r2d - (PORTAL_R_IN + 1.56)))) *
      exp(-distFromLip * 0.34) *
      0.16 *
      (0.45 + 0.55 * vnoise(ang * 18.0, 2.0, 347));
    // Outer backlit halo rim where the eroded arch silhouette meets the glowing storm clouds
    const outerRim = powPos(1.0 - ndv, 2.5) * (0.26 + 0.24 * facingBack) * exp(-max(0, distFromLip - 2.4) * 0.44);
    // Floating breach shards catch vivid violet rim light on their portal-facing facets
    const shardBoost = mat === M_SHARD ? 0.32 * powPos(1.0 - ndv, 1.8) + 0.22 * facingInner : 0;

    const rimTotal = (innerRim * 0.82 + runeGlow + outerRim + shardBoost) * (1.0 + 0.16 * AUDIO_SUB);
    L += rimTotal;
    const accent = cl01(rimTotal * 1.25);

    // Distance haze: the colossal ring sits far across the lake, partially veiled in its own luminous mist
    const mistMelt = 0.24 * (1.0 - cl01(innerRim * 1.6));
    L = mix(L, 0.055 + bg.L * 0.44, mistMelt);
    return [L, accent, cl01(0.58 + innerRim * 0.42)];
  }

  if (mat === M_MONOLITH) {
    const ao = depthBounce === 0 ? calcAO(hx, hy, hz, n, 0.20) : 0.75;
    const tex = fbm(hx * 1.4 + hz * 0.9, hy * 0.85, 353, 3);
    const portalProx = exp(-pDist / 40.0);
    // Grazing violet rim light on the facets turned toward the glowing threshold
    const rim = (powPos(1.0 - ndv, 2.5) * (0.38 + 0.62 * ndl) + ndl * 0.26) * (0.38 + 0.88 * portalProx);
    const wetBase = sstep(0.9, 0.0, hy) * 0.18;
    let L = (0.022 + 0.028 * tex) * (0.48 + 0.52 * ao) * (1.0 - wetBase) + rim * 0.56 + skyFill * 0.014;
    const accent = cl01(rim * 1.0);

    // Authentic sfumato atmospheric perspective: farther monoliths dissolve gracefully into the violet sky behind them
    const fogK = (1.0 - exp(-t * 0.044)) * 0.90;
    const fogTarget = 0.062 + bg.L * 0.68;
    L = mix(L, fogTarget, fogK);
    return [L, mix(accent, bg.accent, fogK), cl01(0.50 * (1.0 - fogK))];
  }

  if (mat === M_CAUSEWAY) {
    const c = sampleCausewayCell(hx, hz);
    const cellVar = hash2(c.u, c.v, 367);
    const microAtten = 1.0 / (1.0 + 0.08 * t);
    const stoneGrain = fbm(hx * 3.8, hz * 3.4, 373, 3);
    const gap = max(sstep(0.42, 0.49, abs(c.fx)), sstep(0.43, 0.49, abs(c.fz))) * exp(-t * 0.085);

    // Base dark wet slate-stone flagstone tone
    let L = 0.036 + 0.032 * cellVar + 0.032 * stoneGrain * microAtten - 0.030 * gap;
    // Eroded crumbling outer margins darken into the black water
    L -= 0.024 * sstep(0.32, 0.0, c.edgeDist);

    // Flagstone top puddles & wet specular glaze reflecting the colossal portal overhead
    const puddleNoise = fbm(hx * 1.55 + 2.4, hz * 0.72 - 1.3, 383, 3);
    const puddle = sstep(0.40, 0.66, puddleNoise) * (1.0 - gap * 0.8);
    const fres = mix(0.22, 0.86, powPos(1.0 - ndv, 2.6));

    // Mirror reflection of the portal vortex on the wet flagstones
    const ndr = n[0] * dx + n[1] * dy + n[2] * dz;
    const rdx = dx - 2.0 * ndr * n[0];
    const rdy = max(0.01, dy - 2.0 * ndr * n[1]);
    const rdz = dz - 2.0 * ndr * n[2];
    const reflSky = sampleVortexAndSky(hx, hy, hz, rdx, rdy, rdz);

    // Portal specular highlight + grazing bevel catchlight on stone edges
    const hxV = pl[0] - dx;
    const hyV = pl[1] - dy;
    const hzV = pl[2] - dz;
    const hLen = len3(hxV, hyV, hzV) || 1;
    const ndh = cl01((n[0] * hxV + n[1] * hyV + n[2] * hzV) / hLen);
    const spec = powPos(ndh, mix(14.0, 56.0, puddle)) * (0.34 + 0.62 * puddle);

    // Real raymarched cast shadow from the backlit Pilgrim stretching down the wet causeway toward the viewer
    let sh = 1.0;
    if (depthBounce === 0 && hz < PILGRIM_Z + 0.4 && abs(hx) < 2.1) {
      sh = portalShadow(hx + n[0] * 0.02, hy + n[1] * 0.02, hz + n[2] * 0.02, pl[0], pl[1], pl[2], pDist);
    }

    const portalLight = (ndl * 0.16 + spec * 0.62) * (0.22 + 0.78 * sh);
    const reflContrib = reflSky.L * fres * (0.32 + 0.62 * puddle) * (0.26 + 0.74 * sh);
    L = max(0.008, L * (0.52 + 0.48 * sh) + portalLight + reflContrib);

    // Subtle dark reflection of the pilgrim immediately beneath their boots on the wet stones
    if (depthBounce === 0 && hz < PILGRIM_Z && hz > PILGRIM_Z - 3.8 && abs(hx - PILGRIM_X) < 0.75) {
      const distP = PILGRIM_Z - hz;
      const pilReflMask = exp(-((hx - PILGRIM_X) / 0.34) * ((hx - PILGRIM_X) / 0.34)) * exp(-distP * 0.72);
      L *= 1.0 - 0.56 * pilReflMask;
    }

    const fogK = (1.0 - exp(-t * 0.036)) * 0.86;
    const horizonRef = sampleVortexAndSky(CAM[0], CAM[1], CAM[2], dx, 0.02, dz);
    L = mix(L, 0.08 + horizonRef.L * 0.66, fogK);
    const accent = mix(cl01(reflSky.accent * fres * 0.95 + spec * 0.85), horizonRef.accent, fogK);
    return [L, accent, cl01(0.88 * (1.0 - fogK))];
  }

  if (mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF) {
    const ao = depthBounce === 0 ? calcAO(hx, hy, hz, n, 0.065) : 0.75;
    // Heavy velvet-dark backlit silhouette with razor-crisp violet rim light around hood, folds & staff!
    const fresRim = powPos(1.0 - ndv, 1.95);
    const upFacing = cl01(n[1] * 0.75 + 0.35);
    const portalGrazing = cl01(0.44 + 0.56 * ndl);

    if (mat === M_PILGRIM_STAFF) {
      // Dark weathered wood catching a crisp bright violet edge highlight + glowing crescent finial glint
      const isFinial = sstep(1.74, 1.84, hy - PILGRIM_Y);
      const staffRim = fresRim * (0.86 + 0.52 * isFinial) + isFinial * 0.46 * (0.48 + 0.52 * ndl);
      const L = 0.015 + staffRim * 0.96 + ndl * 0.09;
      return [L, cl01(staffRim * 1.2), 1.0];
    }

    // Sculpted cloak folds: obsidian valleys, subtle dark amethyst cloth sheen, razor-crisp violet silhouette rim
    const clothTex = vnoise(hx * 16.0, hy * 14.0, 397) * 0.008;
    const hoodGlow = exp(-((hy - (PILGRIM_Y + 1.56)) / 0.25) * ((hy - (PILGRIM_Y + 1.56)) / 0.25)) * 0.32;
    const foldHighlight = powPos(1.0 - ndv, 2.7) * (0.52 + 0.48 * upFacing) * portalGrazing;
    const L =
      (0.010 + clothTex) * (0.52 + 0.48 * ao) +
      (fresRim * (0.64 + hoodGlow) * portalGrazing + foldHighlight * 0.54) * (1.0 + 0.14 * AUDIO_TRANSIENT);
    const accent = cl01((fresRim + foldHighlight) * 1.35);
    // Pilgrim stays razor-crisp (sharp = 1.0) through the sfumato veil!
    return [L, accent, 1.0];
  }

  return [bg.L, bg.accent, 0.0];
}

function shadeRay(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
): ShadeResult {
  const t = march(ox, oy, oz, dx, dy, dz, 110.0, 175);

  if (t < 0) {
    const sk = sampleVortexAndSky(ox, oy, oz, dx, dy, dz);
    return { L: sk.L, accent: sk.accent, t: 500.0, mat: M_SKY, sharp: 0.0 };
  }

  const hx = ox + dx * t;
  const hy = oy + dy * t;
  const hz = oz + dz * t;
  const mat = HIT_MAT;

  if (mat === M_WATER) {
    const wn = waterNormal(hx, hz, t);
    const ndv = cl01(-(wn[0] * dx + wn[1] * dy + wn[2] * dz));
    const ndr = wn[0] * dx + wn[1] * dy + wn[2] * dz;
    const rdx = dx - 2.0 * ndr * wn[0];
    const rdy = max(0.005, dy - 2.0 * ndr * wn[1]);
    const rdz = dz - 2.0 * ndr * wn[2];

    // Trace reflected ray into the 3D scene (monoliths + colossal portal ring + pilgrim)
    const tr = marchReflection(hx, 0.03, hz, rdx, rdy, rdz, 95.0);
    let reflL: number;
    let reflAcc: number;
    if (tr > 0) {
      const rMat = HIT_MAT;
      const rx = hx + rdx * tr;
      const ry = 0.03 + rdy * tr;
      const rz = hz + rdz * tr;
      const [sL, sA] = shadeSolidSurface(rMat, rx, ry, rz, rdx, rdy, rdz, t + tr, 1);
      reflL = sL;
      reflAcc = sA;
    } else {
      const rSky = sampleVortexAndSky(hx, 0.03, hz, rdx, rdy, rdz);
      reflL = rSky.L;
      reflAcc = rSky.accent;
    }

    // Schlick Fresnel on endless black mirror water: velvety obsidian near corners, luminous mirror portal shimmer
    const fres = mix(0.18, 0.78, powPos(1.0 - ndv, 1.85));
    let L = 0.016 + reflL * fres;

    // Subtle distance mist blending near the far lake horizon
    const fogK = (1.0 - exp(-t * 0.028)) * 0.78;
    const hzAtmos = sampleVortexAndSky(CAM[0], CAM[1], CAM[2], dx, 0.015, dz);
    L = mix(L, 0.075 + hzAtmos.L * 0.60, fogK);
    const accent = mix(reflAcc * fres * 1.25, hzAtmos.accent, fogK);
    return { L, accent: cl01(accent), t, mat: M_WATER, sharp: 0.20 };
  }

  const [L, accent, sharp] = shadeSolidSurface(mat, hx, hy, hz, dx, dy, dz, t, 0);
  return { L, accent, t, mat, sharp };
}

// ============================================================================
// 10. LAYERED VOLUMETRIC HORIZON MIST BANK & CRAWLING GROUND FOG
// ============================================================================
function applyAtmosphereFogLayers(
  L: number,
  accent: number,
  rx: number,
  ry: number,
  tHit: number,
  mat: number,
): [number, number] {
  // 1. Thick luminous swirling horizon mist bank swallowing the base of the portal ring & far causeway
  const swirlX = rx / 66.0 + 0.60 * sin(ry * 0.046);
  const mistNoise = fbm(swirlX + 4.2, ry / 17.0 - 2.1, 409, 4);
  const hzBand = exp(-(((ry - (CY_REF - 1.5)) / 21.0) * ((ry - (CY_REF - 1.5)) / 21.0)));
  const portalGlowX = exp(-abs(rx - CX_REF) / 96.0) * 0.86 + 0.05;
  // Smooth depth gate so the mist rises naturally behind the pilgrim while enveloping the portal foot & distant lake
  const depthGate = mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF ? 0.0 : sstep(11.8, 22.0, tHit);
  const mistAlpha = hzBand * sstep(0.28, 0.72, mistNoise) * 0.90 * depthGate;
  const mistL = 0.048 + portalGlowX * 0.78 * (1.0 + 0.12 * AUDIO_SUB);
  L = mix(L, mistL, mistAlpha);
  accent = mix(accent, portalGlowX * 0.94, mistAlpha * 0.80);

  // 2. Low crawling ground fog drifting over the dark water & softly veiling the pilgrim's boots
  if (ry > CY_REF + 5.0) {
    const zApprox = (FOCAL_REF * CAM[1]) / max(4.0, ry - CY_REF);
    const wxApprox = ((rx - CX_REF) * zApprox) / FOCAL_REF;
    const fogTex = fbm(wxApprox * 0.72 + 8.4, zApprox * 0.24 - 1.7, 421, 4);

    // Pilgrim boot-level reference y (~304px in 480x360)
    const bootY = CY_REF + (FOCAL_REF * (CAM[1] - PILGRIM_Y)) / PILGRIM_Z;
    const lowBand =
      sstep(CY_REF + 8.0, CY_REF + 38.0, ry) *
      (0.26 + 0.74 * exp(-(((ry - (bootY + 1.0)) / 14.5) * ((ry - (bootY + 1.0)) / 14.5))));
    // Gently veil the pilgrim's lower hem/boots while keeping upper body & hood razor-clear
    const pilgrimMask =
      mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF
        ? sstep(bootY - 12.0, bootY + 2.0, ry) * 0.52
        : 1.0;
    const crawlAlpha = lowBand * sstep(0.40, 0.78, fogTex) * 0.52 * pilgrimMask;
    const crawlL = 0.042 + 0.42 * exp(-abs(rx - CX_REF) / 88.0) * exp(-(ry - CY_REF) / 108.0);
    L = mix(L, crawlL, crawlAlpha);
    accent = mix(accent, 0.58 * exp(-abs(rx - CX_REF) / 98.0), crawlAlpha * 0.72);
  }

  return [L, cl01(accent)];
}

// ============================================================================
// 11. SEPARABLE GAUSSIAN BLUR (SFUMATO VEIL + MULTI-RADIUS PORTAL BLOOM)
// ============================================================================
function gaussianBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const s = max(0.35, sigma);
  const rad = min(max(1, Math.ceil(s * 2.8)), 42);
  const k = new Float32Array(rad * 2 + 1);
  let sum = 0;
  const inv2s2 = 1.0 / (2.0 * s * s);
  for (let i = -rad; i <= rad; i++) {
    const v = exp(-(i * i) * inv2s2);
    k[i + rad] = v;
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum;

  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const sx = x + i;
        acc += src[row + (sx < 0 ? 0 : sx >= w ? w - 1 : sx)] * k[i + rad];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const sy = y + i;
        acc += tmp[(sy < 0 ? 0 : sy >= h ? h - 1 : sy) * w + x] * k[i + rad];
      }
      out[row + x] = acc;
    }
  }
  return out;
}

// ============================================================================
// 12. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function baseToneSwatch(mat: number, hx: number, hy: number, hz: number): C3 {
  if (mat === M_PORTAL_STONE || mat === M_SHARD) {
    const lx = hx - PORTAL_C[0];
    const ly = hy - PORTAL_C[1];
    const ang = atan2(ly, lx);
    const bVar = hash1(floor(((ang + PI) / TAU) * 26.0), 501);
    const v = 0.82 + 0.34 * bVar;
    return [cl(Math.round(52 * v), 0, 255), cl(Math.round(44 * v), 0, 255), cl(Math.round(86 * v), 0, 255)];
  }
  if (mat === M_MONOLITH) {
    return [36, 30, 62];
  }
  if (mat === M_CAUSEWAY) {
    const c = sampleCausewayCell(hx, hz);
    const v = 0.85 + 0.30 * hash2(c.u, c.v, 509);
    return [cl(Math.round(44 * v), 0, 255), cl(Math.round(38 * v), 0, 255), cl(Math.round(70 * v), 0, 255)];
  }
  if (mat === M_WATER) {
    return [18, 14, 34];
  }
  if (mat === M_PILGRIM_CLOAK) {
    return [26, 20, 48];
  }
  if (mat === M_PILGRIM_STAFF) {
    const isFinial = hy - PILGRIM_Y > 1.76;
    return isFinial ? [157, 123, 255] : [76, 62, 102];
  }
  return C_ABYSS;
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
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = unit3((rx - CX_REF) / FOCAL_REF, -(ry - CY_REF) / FOCAL_REF, 1.0);
      const t = march(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2], 110.0, 155);
      const o4 = (py * W + px) * 4;

      if (t < 0) {
        // Check if inside the portal aperture for base_tone visual clarity
        const tP = d[2] > 1e-4 ? (PORTAL_C[2] - CAM[2]) / d[2] : 48.0;
        const pRad = len2(CAM[0] + d[0] * tP - PORTAL_C[0], CAM[1] + d[1] * tP - PORTAL_C[1]);
        const inAperture = pRad < PORTAL_R_IN * 1.01;
        if (isBase) {
          if (inAperture) {
            const core = exp(-((pRad / PORTAL_R_IN) * (pRad / PORTAL_R_IN)) * 3.0);
            out[o4] = cl(Math.round(mix(C_LAVENDER[0], C_THRESHOLD[0], core)), 0, 255);
            out[o4 + 1] = cl(Math.round(mix(C_LAVENDER[1], C_THRESHOLD[1], core)), 0, 255);
            out[o4 + 2] = cl(Math.round(mix(C_LAVENDER[2], C_THRESHOLD[2], core)), 0, 255);
          } else {
            const g = cl01(1.0 - py / H);
            out[o4] = cl(Math.round(mix(27, 15, g)), 0, 255);
            out[o4 + 1] = cl(Math.round(mix(20, 11, g)), 0, 255);
            out[o4 + 2] = cl(Math.round(mix(51, 30, g)), 0, 255);
          }
        } else if (isNorm) {
          out[o4] = inAperture ? 44 : 18;
          out[o4 + 1] = inAperture ? 34 : 16;
          out[o4 + 2] = inAperture ? 88 : 34;
        } else {
          // Clean dark studio clay backdrop with subtle aperture ring glow
          const grad = cl01(0.14 + 0.11 * (1.0 - py / H)) + (inAperture ? 0.10 : 0.0);
          out[o4] = cl(Math.round(grad * 212), 0, 255);
          out[o4 + 1] = cl(Math.round(grad * 208), 0, 255);
          out[o4 + 2] = cl(Math.round(grad * 228), 0, 255);
        }
        out[o4 + 3] = 255;
        continue;
      }

      const hx = CAM[0] + d[0] * t;
      const hy = CAM[1] + d[1] * t;
      const hz = CAM[2] + d[2] * t;
      const mat = HIT_MAT;

      let n: V3;
      if (mat === M_WATER) {
        n = waterNormal(hx, hz, t);
      } else {
        const eps = mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF ? 0.0025 : 0.0018 * t + 0.004;
        n = calcNormal(hx, hy, hz, eps);
      }

      if (isBase) {
        const sw = baseToneSwatch(mat, hx, hy, hz);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const edge = 0.86 + 0.14 * ndv;
        out[o4] = cl(Math.round(sw[0] * edge), 0, 255);
        out[o4 + 1] = cl(Math.round(sw[1] * edge), 0, 255);
        out[o4 + 2] = cl(Math.round(sw[2] * edge), 0, 255);
      } else if (isNorm) {
        // World-space 3D normals modulated by AO & real raymarched portal shadow
        const plx = PORTAL_C[0] - hx;
        const ply = PORTAL_C[1] - hy;
        const plz = PORTAL_C[2] - hz;
        const pd = len3(plx, ply, plz) || 1;
        const sh =
          mat === M_CAUSEWAY && hz < PILGRIM_Z + 0.4
            ? portalShadow(hx + n[0] * 0.02, hy + n[1] * 0.02, hz + n[2] * 0.02, plx / pd, ply / pd, plz / pd, pd)
            : 1.0;
        const ao =
          mat === M_WATER
            ? 1.0
            : calcAO(hx, hy, hz, n, mat === M_PORTAL_STONE ? 0.34 : mat === M_PILGRIM_CLOAK ? 0.07 : 0.16);
        const mod = 0.56 + 0.44 * ao * (0.48 + 0.52 * sh);
        out[o4] = cl(Math.round((n[0] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((n[1] * 0.5 + 0.5) * mod * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((-n[2] * 0.5 + 0.5) * mod * 255), 0, 255);
      } else {
        // 'geometry': Studio monochrome sculpted clay maquette showing voussoirs, runes, cloak folds & flagstones
        const keyDir = unit3(-0.48, 0.72, -0.50);
        const fillDir = unit3(0.55, 0.25, 0.80);
        const ndl = cl01(n[0] * keyDir[0] + n[1] * keyDir[1] + n[2] * keyDir[2]);
        const ndf = cl01(n[0] * fillDir[0] + n[1] * fillDir[1] + n[2] * fillDir[2]);
        const ndv = cl01(-(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]));
        const ao =
          mat === M_WATER
            ? 1.0
            : calcAO(hx, hy, hz, n, mat === M_PORTAL_STONE ? 0.36 : mat === M_PILGRIM_CLOAK ? 0.07 : 0.18);
        const rim = powPos(1.0 - ndv, 2.5);
        const clayBase =
          mat === M_PORTAL_STONE || mat === M_SHARD
            ? 0.78
            : mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF
              ? 0.80
              : mat === M_MONOLITH
                ? 0.68
                : mat === M_CAUSEWAY
                  ? 0.64
                  : 0.30;
        let lum = clayBase * (0.18 + 0.66 * ndl + 0.16 * ndf + 0.10 * (0.5 + 0.5 * n[1])) * (0.44 + 0.56 * ao);
        lum += rim * (mat === M_PORTAL_STONE || mat === M_PILGRIM_CLOAK || mat === M_PILGRIM_STAFF ? 0.26 : 0.10);

        // Subtle sculptural contour wire emphasis along voussoir seams & causeway flagstones
        let wire = 0;
        if (mat === M_PORTAL_STONE) {
          const ang = atan2(hy - PORTAL_C[1], hx - PORTAL_C[0]);
          const seam = abs(fract(((ang + PI) / TAU) * 26.0) - 0.5);
          wire = (1.0 - sstep(0.0, 0.045, seam)) * 0.18;
        } else if (mat === M_CAUSEWAY) {
          const c = sampleCausewayCell(hx, hz);
          wire = max(sstep(0.44, 0.50, abs(c.fx)), sstep(0.44, 0.50, abs(c.fz))) * 0.14;
        }
        out[o4] = cl(Math.round((lum * 0.96 + wire * 0.62) * 255), 0, 255);
        out[o4 + 1] = cl(Math.round((lum * 0.94 + wire * 0.55) * 255), 0, 255);
        out[o4 + 2] = cl(Math.round((lum * 1.02 + wire * 0.96) * 255), 0, 255);
      }
      out[o4 + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 13. CANONICAL E23 5-COLOR + #9D7BFF VIOLET ACCENT PALETTE GRADE
// ============================================================================
const RAMP_STOPS: readonly (readonly [number, V3])[] = [
  [0.00, P0], // #090712 void obsidian
  [0.18, P1], // #1B1433 abyssal indigo
  [0.44, P2], // #3D2C7A twilight amethyst
  [0.73, P3], // #7A68E8 spectral lavender
  [1.00, P4], // #E6E0FF pale threshold white
];

function gradeE23(L: number, accent: number): [number, number, number] {
  const v = cl01(L);
  let idx = 1;
  while (idx < RAMP_STOPS.length - 1 && v > RAMP_STOPS[idx][0]) idx++;
  const a = RAMP_STOPS[idx - 1];
  const b = RAMP_STOPS[idx];
  const rawT = (v - a[0]) / max(1e-6, b[0] - a[0]);
  const t = 0.5 * rawT + 0.5 * (rawT * rawT * (3.0 - 2.0 * rawT));

  let r = mix(a[1][0], b[1][0], t);
  let g = mix(a[1][1], b[1][1], t);
  let bl = mix(a[1][2], b[1][2], t);

  // Subtle chromatic lift toward canonical #9D7BFF violet glow accent in mid-high portal bloom & rims
  const midBell = sstep(0.24, 0.62, v) * sstep(0.99, 0.78, v);
  const accW = cl01(accent) * midBell * 0.42;
  r = mix(r, P_ACC[0], accW);
  g = mix(g, P_ACC[1], accW);
  bl = mix(bl, P_ACC[2], accW);

  return [r, g, bl];
}

// ============================================================================
// 14. FULL V14 MASTER RENDER PIPELINE
// ============================================================================
function renderE23(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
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

  const Lb = new Float32Array(N);
  const accBuf = new Float32Array(N);
  const sharpBuf = new Float32Array(N);
  const matBuf = new Uint8Array(N);
  const depthBuf = new Float32Array(N);

  // ---- PASS 1: TRUE 3D SDF RAYMARCH + BLACK-WATER REFLECTIONS + VOLUMETRIC FOG ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const d = unit3((rx - CX_REF) / FOCAL_REF, -(ry - CY_REF) / FOCAL_REF, 1.0);
      const res = shadeRay(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2]);
      const [Lfog, afog] = applyAtmosphereFogLayers(res.L, res.accent, rx, ry, res.t, res.mat);

      const k = py * W + px;
      Lb[k] = Lfog;
      accBuf[k] = afog;
      sharpBuf[k] = res.sharp;
      matBuf[k] = res.mat;
      depthBuf[k] = res.t;
    }
  }

  // ---- PASS 1B: SELECTIVE 4x SILHOUETTE ANTI-ALIASING (Razor-Smooth Pilgrim, Staff, Portal & Monoliths) ----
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
      const isPilgrim = m0 === M_PILGRIM_CLOAK || m0 === M_PILGRIM_STAFF;
      const isEdge =
        isPilgrim ||
        matBuf[k - 1] !== m0 ||
        matBuf[k + 1] !== m0 ||
        matBuf[k - W] !== m0 ||
        matBuf[k + W] !== m0 ||
        abs(depthBuf[k - 1] - z0) > max(0.45, z0 * 0.09) ||
        abs(depthBuf[k + 1] - z0) > max(0.45, z0 * 0.09) ||
        abs(depthBuf[k - W] - z0) > max(0.45, z0 * 0.09) ||
        abs(depthBuf[k + W] - z0) > max(0.45, z0 * 0.09);
      if (!isEdge) continue;

      let accL = 0;
      let accA = 0;
      let accS = 0;
      for (let s = 0; s < 4; s++) {
        const rx = view.ox + (px + 0.5 + aaOff[s][0]) * view.s;
        const ry = view.oy + (py + 0.5 + aaOff[s][1]) * view.s;
        const d = unit3((rx - CX_REF) / FOCAL_REF, -(ry - CY_REF) / FOCAL_REF, 1.0);
        const res = shadeRay(CAM[0], CAM[1], CAM[2], d[0], d[1], d[2]);
        const [Lfog, afog] = applyAtmosphereFogLayers(res.L, res.accent, rx, ry, res.t, res.mat);
        accL += Lfog;
        accA += afog;
        accS += res.sharp;
      }
      Lb[k] = accL * 0.25;
      accBuf[k] = accA * 0.25;
      sharpBuf[k] = accS * 0.25;
    }
  }

  // ---- PASS 2: LUMINOUS DRIFTING EMBERS / MOTES PULLED TOWARD THE THRESHOLD ----
  const portalScreenX = CX_REF;
  const portalScreenY = CY_REF - (FOCAL_REF * (PORTAL_C[1] - CAM[1])) / PORTAL_C[2];
  const portalScreenR = (FOCAL_REF * PORTAL_R_IN) / PORTAL_C[2];
  const rngEmber = new Xoshiro128(0xe23a5f);
  const emberBoost = 1.0 + 0.35 * AUDIO_TRANSIENT;

  for (let n = 0; n < 82; n++) {
    const ang = rngEmber.range(0, TAU);
    const rad = portalScreenR * rngEmber.range(0.88, 2.75) * (0.58 + 0.42 * rngEmber.nextFloat());
    const ex = portalScreenX + cos(ang) * rad * 1.32;
    const ey = min(CY_REF + 108.0, portalScreenY + sin(ang) * rad * 0.92 + rngEmber.range(-6.0, 56.0));
    const er = rngEmber.range(0.55, 1.45);
    const eb = rngEmber.range(0.16, 0.56) * emberBoost;

    const ci = (ex - view.ox) / view.s;
    const cj = (ey - view.oy) / view.s;
    const rr = (er * 3.2) / view.s;
    const j0 = max(0, floor(cj - rr));
    const j1 = min(H - 1, floor(cj + rr));
    const i0 = max(0, floor(ci - rr));
    const i1 = min(W - 1, floor(ci + rr));
    for (let j = j0; j <= j1; j++) {
      const row = j * W;
      const dyP = (j + 0.5 - cj) * view.s;
      for (let i = i0; i <= i1; i++) {
        const dxP = (i + 0.5 - ci) * view.s;
        const dd = dxP * dxP + dyP * dyP;
        const w = exp(-dd / (er * er));
        if (w > 1e-4) {
          Lb[row + i] += eb * w;
          accBuf[row + i] = min(1.0, accBuf[row + i] + 0.65 * w);
        }
      }
    }
  }

  // ---- PASS 3: DEPTH-AWARE LOST-EDGE SFUMATO GAUSSIAN VEIL + MULTI-RADIUS PORTAL BLOOM ----
  // Soft painterly sfumato veil (scaled cleanly to pixel resolution via view.s)
  const sfumatoVeil = gaussianBlur(Lb, W, H, 1.35 / view.s);

  // Extract bright portal vortex & rim highlights for layered ethereal violet bloom
  const bright = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    bright[k] = max(0, Lb[k] - 0.50);
  }
  const bloomTight = gaussianBlur(bright, W, H, 6.2 / view.s);
  const bloomWide = gaussianBlur(bloomTight, W, H, 11.5 / view.s);
  const bloomPulse = 1.0 + 0.16 * AUDIO_SUB;

  // ---- PASS 4: CANONICAL 5-COLOR + #9D7BFF GRADE, VIGNETTE & DELICATE VELVET GRAIN ----
  const out = new Uint8Array(N * 4);
  const rngGrain = new Xoshiro128(0xe23e23);

  for (let py = 0; py < H; py++) {
    const v = (py + 0.5) / H;
    const vy = v - 0.44;
    for (let px = 0; px < W; px++) {
      const u = (px + 0.5) / W;
      const vx = u - 0.5;
      const k = py * W + px;

      // Lost-edge sfumato blend: dissolves distant clouds/monoliths into velvety haze while keeping
      // the sculpted Pilgrim, foreground flagstones, and blazing inner ring rims razor-crisp!
      const veilAmt = 0.42 * (1.0 - sharpBuf[k]);
      let L = mix(Lb[k], sfumatoVeil[k], veilAmt);

      const bloomAdd = (bloomTight[k] * 0.48 + bloomWide[k] * 0.36) * bloomPulse;
      L += bloomAdd;

      // Dark-romantic chiaroscuro framing vignette anchoring spacious outer void in rich #090712..#140E27
      const vig = max(0.06, 1.0 - 1.24 * (vx * vx * 1.22 + vy * vy * 1.56));
      L *= vig;

      // Velvety dark-romantic chiaroscuro S-curve: anchors deep void corners cleanly in #090712..#16102B
      // so the blazing threshold, crepuscular rays, wet reflections & violet-rimmed pilgrim pop with authority!
      const toe = sstep(0.09, 0.24, L);
      L = L * (0.14 + 0.98 * toe);

      // Delicate velvety oil-glaze micro-grain (subtle & clean for Gate 10)
      L += (rngGrain.nextFloat() + rngGrain.nextFloat() - 1.0) * 0.008;

      const accent = cl01(accBuf[k] * 0.80 + bloomAdd * 1.50);
      const [r, g, b] = gradeE23(L, accent);

      const o4 = k * 4;
      out[o4] = cl(Math.round(r * 255), 0, 255);
      out[o4 + 1] = cl(Math.round(g * 255), 0, 255);
      out[o4 + 2] = cl(Math.round(b * 255), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 5: RESTRAINED ATELIER CORNER CHROME (`hud !== false`) ----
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

    // Whisper-thin corner registration L-ticks
    for (let k = 0; k < tick; k++) {
      blendPx(mX + k, mY, C_THRESHOLD, 0.44);
      blendPx(mX, mY + k, C_THRESHOLD, 0.44);

      blendPx(W - 1 - mX - k, mY, C_THRESHOLD, 0.44);
      blendPx(W - 1 - mX, mY + k, C_THRESHOLD, 0.44);

      blendPx(mX + k, H - 1 - mY, C_THRESHOLD, 0.34);
      blendPx(mX, H - 1 - mY - k, C_THRESHOLD, 0.34);

      blendPx(W - 1 - mX - k, H - 1 - mY, C_THRESHOLD, 0.34);
      blendPx(W - 1 - mX, H - 1 - mY - k, C_THRESHOLD, 0.34);
    }

    const capPx = max(5.5, min(10.0, H * 0.021));
    const slugX = mX + tick + 4;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 138 < W) {
      drawGroteskTextRgba(
        out,
        W,
        H,
        slugX,
        slugY,
        'E23 // SFUMATO-PORTAL',
        [C_THRESHOLD[0], C_THRESHOLD[1], C_THRESHOLD[2]],
        {
          capHeightPx: capPx,
          weight: 0.14,
          trackingFrac: 0.14,
        },
      );
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 3.0); x++) {
        blendPx(x, ruleY, C_VIOLET_ACCENT, 0.78);
      }
    }

    // Top-right canonical E23 palette micro-swatch bar (5-color ramp + #9D7BFF glow accent)
    const swatches: readonly C3[] = [C_VOID, C_ABYSS, C_AMETHYST, C_LAVENDER, C_VIOLET_ACCENT, C_THRESHOLD];
    const chipW = max(5, Math.round(min(W, H) * 0.017));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - swatches.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 138) {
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
  code: 'E23',
  id: 'sfumato_violet_portal',
  title: 'Dark-Romantic Sfumato & Violet Portal',
  subject:
    'The Last Pilgrim at the Drowned Threshold: a colossal carved voussoir stone portal ring with a collapsed upper-left breach and swirling white-violet vortex suspended over a flooded flagstone causeway, weathered standing monoliths, black-water reflections, crawling mist, drifting embers, and a solitary backlit cloaked pilgrim',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderE23(width, height, opts),
};
