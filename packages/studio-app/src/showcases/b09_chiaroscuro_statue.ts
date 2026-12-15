// B09 Chiaroscuro Raking-Light Statue — Baroque Tenebrism Atelier Bust (v14 Overhaul):
// Faithfully preserves the Before plate's raw Baroque tenebrism, intimate monumental bust
// framing, diagonal candle-gold clerestory light shaft, fluted marble column, dark oxblood
// drape, stepped architectural plinth, and recessed ashlar masonry while elevating every
// surface through a raymarched 3D SDF G-buffer with real cast shadows, ambient occlusion,
// carved Carrara marble micro-relief, terminator translucency, and volumetric umbra haze:
//   - Left-of-centre hero: Intimate monumental classical Greco-Roman Carrara marble portrait
//     bust turned ~39° toward the viewer-left raking light — crisp 3/4-profile silhouette of
//     brow, straight Grecian nasal bridge, finely chiseled Cupid's-bow lips, and noble chin;
//     sleek, deeply-undercut classical marble hair locks hugging the cranium and cascading to
//     the nape; anatomical sternocleidomastoid neck tendons and clavicles; compact classical
//     bust truncation seated on a lathe-turned marble socle and multi-tiered stepped plinth.
//   - Moody, low-value Baroque antique oxblood velvet mantle draped asymmetrically over the
//     far shoulder and lower chest with rich muted garnet grazing sheen (harmonious with the
//     candle-gold and umber tenebrism, never harsh saturated red).
//   - Image-right monumental 20-flute classical marble column with entasis taper, astragal
//     necking rings, flaring echinus, overhanging abacus, and Attic base, sliced diagonally
//     from upper-left to lower-right by the single clerestory light shaft.
//   - Recessed dressed ashlar stone wall with bevelled joints, subtle marble stone micro-grain,
//     warped Carrara mineral veining, refined claw-chisel half-tone hatching, and ordered
//     micro-dither eliminating banding with zero salt-and-pepper noise.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  exp,
  pow,
  drawGroteskTextRgba,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// Reference composition frame (480x360 = exact 4:3 showcase master)
const REF_W = 480;
const REF_H = 360;

// Canonical B09 palette anchors (tenebrist umber-black -> cool slate shadow -> warm ochre -> candle-gold -> Carrara ivory)
const BG_MAT: C3 = [9, 7, 6];
const INK_SLATE: C3 = [29, 28, 33]; // #1D1C21 cool slate shadow anchor
const UMBER_MID: C3 = [74, 52, 34]; // warm burnt-umber mid-shadow
const OCHRE_GOLD: C3 = [184, 126, 62]; // raking candle-ochre half-tone
const CANDLE_GOLD: C3 = [242, 189, 63]; // #F2BD3F canonical B09 accent
const MARBLE_IVORY: C3 = [242, 236, 228]; // #F2ECE4 warm Carrara highlight

// Material IDs
const M_WALL = 1;
const M_COLUMN = 2;
const M_PLINTH = 3;
const M_SOCLE = 4;
const M_BUST_SKIN = 5;
const M_BUST_HAIR = 6;
const M_CLOTH = 7;

// Helpers
const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sq = (x: number): number => x * x;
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
const dot3 = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number =>
  ax * bx + ay * by + az * bz;
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

// Deterministic 3D integer hash & value noise (zero Math.random)
function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const a00 = hash3(ix, iy, iz), a10 = hash3(ix + 1, iy, iz);
  const a01 = hash3(ix, iy + 1, iz), a11 = hash3(ix + 1, iy + 1, iz);
  const b00 = hash3(ix, iy, iz + 1), b10 = hash3(ix + 1, iy, iz + 1);
  const b01 = hash3(ix, iy + 1, iz + 1), b11 = hash3(ix + 1, iy + 1, iz + 1);
  const c0 = mix(mix(a00, a10, ux), mix(a01, a11, ux), uy);
  const c1 = mix(mix(b00, b10, ux), mix(b01, b11, ux), uy);
  return mix(c0, c1, uz);
}

function fbm3(x: number, y: number, z: number): number {
  return (
    0.55 * vnoise3(x, y, z) +
    0.30 * vnoise3(x * 2.09 + 5.1, y * 2.09 + 2.7, z * 2.09 + 8.3) +
    0.15 * vnoise3(x * 4.23 + 11.4, y * 4.23 + 7.9, z * 4.23 + 3.2)
  );
}

// ============================================================================
// 1. PRIMITIVE 3D SDF HELPERS
// ============================================================================
function sdEllipsoid(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  rx: number, ry: number, rz: number,
): number {
  const qx = (px - cx) / rx;
  const qy = (py - cy) / ry;
  const qz = (pz - cz) / rz;
  const k0 = Math.hypot(qx, qy, qz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(qx / rx, qy / ry, qz / rz);
  return (k0 * (k0 - 1)) / k1;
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
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.hypot(dx, dy, dz) - (ra + (rb - ra) * h);
}

function sdRoundBox(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  const qx = Math.abs(px - cx) - bx;
  const qy = Math.abs(py - cy) - by;
  const qz = Math.abs(pz - cz) - bz;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

function sdQuadStrand(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  r0: number, r1: number, r2: number,
): number {
  let best = 1e6;
  let x0 = ax, y0 = ay, z0 = az, rad0 = r0;
  for (let i = 1; i <= 3; i++) {
    const t = i / 3;
    const mt = 1 - t;
    const x1 = mt * mt * ax + 2 * mt * t * bx + t * t * cx;
    const y1 = mt * mt * ay + 2 * mt * t * by + t * t * cy;
    const z1 = mt * mt * az + 2 * mt * t * bz + t * t * cz;
    const rad1 = mt * mt * r0 + 2 * mt * t * r1 + t * t * r2;
    const d = sdCapsule(px, py, pz, x0, y0, z0, x1, y1, z1, rad0, rad1);
    if (d < best) best = d;
    x0 = x1; y0 = y1; z0 = z1; rad0 = rad1;
  }
  return best;
}

// ============================================================================
// 2. WORLD LAYOUT & CAMERA (INTIMATE MONUMENTAL BEFORE-PLATE PORTRAIT FRAMING!)
//    World space: +X = viewer-right, +Y = up, +Z = toward camera
// ============================================================================
const BUST_X = -0.25;
const BUST_HEAD_Y = 0.25;
const BUST_Z = 0.08;
// Monumental portrait head scale (1.16x larger head vs. compact classical shoulders!)
const HEAD_SCALE = 1.16;

// Noble classical 3/4-profile turn (~39° toward viewer-left directly into the raking light!)
// Exposes the iconic Grecian brow -> nose -> lips -> chin profile silhouette against the dark!
const HEAD_TURN_LEFT = 0.68;
const HEAD_TILT_UP = -0.025; // subtle contemplative downcast composure
const HT_C = cos(HEAD_TURN_LEFT), HT_S = sin(HEAD_TURN_LEFT);
const HP_C = cos(HEAD_TILT_UP), HP_S = sin(HEAD_TILT_UP);

// Contrapposto shoulders turned gentler (~16°) so neck twists gracefully into the raking light!
const BODY_TURN_LEFT = 0.28;
const BT_C = cos(BODY_TURN_LEFT), BT_S = sin(BODY_TURN_LEFT);

// Monumental fluted classical column on image-right (sits at Z=+0.02 so bust shadow falls cleanly behind onto wall, letting all lower-left flutes blaze!)
const COL_X = 0.54;
const COL_Z = 0.02;
const COL_R = 0.375;

// Deeply recessed ashlar masonry wall
const WALL_Z = -1.65;

// Steep Baroque raking clerestory light from upper-left (`-X, +Y`) grazing sharply across the marble!
// More grazing (+0.14 Z) so the lit profile gleams ivory-gold while the near cheek turns into deep shadow!
const L_KEY = unit3(-0.86, 0.49, 0.14);
// Warm reflected ochre bounce off the lit column flutes back into the shadowed half of the bust
const L_BOUNCE = unit3(0.76, -0.32, 0.56);
// Subtle cool slate atelier skylight in deep crevices
const L_COOL = unit3(0.24, 0.80, 0.55);

// Orthogonal cross-section axis Q_SHAFT perpendicular to L_KEY (~-38° diagonal shaft!)
const Q_RAW: V3 = [0.54, 0.84, 0.0];
const Q_DOT = dot3(Q_RAW[0], Q_RAW[1], Q_RAW[2], L_KEY[0], L_KEY[1], L_KEY[2]);
const Q_SHAFT = unit3(
  Q_RAW[0] - L_KEY[0] * Q_DOT,
  Q_RAW[1] - L_KEY[1] * Q_DOT,
  Q_RAW[2] - L_KEY[2] * Q_DOT,
);

const SHAFT_OX = -0.10;
const SHAFT_OY = -0.08;
const SHAFT_OZ = 0.0;
const SHAFT_HALF_W = 0.62;

function bandAt(wx: number, wy: number, wz: number): number {
  const dx = wx - SHAFT_OX;
  const dy = wy - SHAFT_OY;
  const dz = wz - SHAFT_OZ;
  const s = dot3(dx, dy, dz, Q_SHAFT[0], Q_SHAFT[1], Q_SHAFT[2]);
  const along = dot3(dx, dy, dz, L_KEY[0], L_KEY[1], L_KEY[2]);
  const upperCut = sstep(SHAFT_HALF_W + 0.035, SHAFT_HALF_W - 0.035, s);
  const lowerCut = sstep(-SHAFT_HALF_W - 0.14, -SHAFT_HALF_W + 0.05, s);
  const falloff = 0.74 + 0.26 * sstep(-1.4, 1.4, along);
  return upperCut * lowerCut * falloff;
}

// ============================================================================
// 3. SLEEK, SHARPLY-CARVED GRECO-ROMAN MARBLE HAIR LOCKS (ZERO COLONIAL WIG PUFF!)
//    Local head space (pre-scale): +X = statue's left (near camera-right side!), +Y = up, +Z = nose
//    Tight to the skull with rhythmic carved classical S-curls & distinct lock valleys!
// ============================================================================
interface HairLock {
  readonly ax: number; readonly ay: number; readonly az: number;
  readonly bx: number; readonly by: number; readonly bz: number;
  readonly cx: number; readonly cy: number; readonly cz: number;
  readonly r0: number; readonly r1: number; readonly r2: number;
}

const GRECO_LOCKS: readonly HairLock[] = [
  // Crown-to-brow sweeping classical locks (Hellenistic / Roman portrait waves — sleek & sculpted!)
  // Near camera-right side (+X) — fully visible in 3/4-profile turn, catching raking chiaroscuro!
  { ax: 0.005, ay: 0.172, az: 0.105, bx: 0.088, by: 0.168, bz: 0.082, cx: 0.148, cy: 0.072, cz: 0.025, r0: 0.030, r1: 0.034, r2: 0.026 },
  { ax: 0.048, ay: 0.145, az: 0.125, bx: 0.118, by: 0.122, bz: 0.085, cx: 0.155, cy: 0.022, cz: 0.012, r0: 0.026, r1: 0.030, r2: 0.024 },
  { ax: 0.008, ay: 0.194, az: 0.048, bx: 0.115, by: 0.176, bz: -0.012, cx: 0.162, cy: 0.048, cz: -0.082, r0: 0.034, r1: 0.038, r2: 0.030 },
  { ax: 0.014, ay: 0.198, az: -0.032, bx: 0.128, by: 0.152, bz: -0.095, cx: 0.148, cy: -0.025, cz: -0.145, r0: 0.036, r1: 0.038, r2: 0.030 },
  { ax: 0.105, ay: 0.085, az: -0.042, bx: 0.152, by: -0.005, bz: -0.075, cx: 0.118, cy: -0.118, cz: -0.105, r0: 0.032, r1: 0.034, r2: 0.024 },
  // Delicate classical temple lock curving neatly in front of the sculpted ear!
  { ax: 0.102, ay: 0.118, az: 0.092, bx: 0.140, by: 0.055, bz: 0.058, cx: 0.128, cy: -0.032, cz: 0.028, r0: 0.022, r1: 0.024, r2: 0.016 },

  // Far lit side (-X) — frames the noble lit forehead in crisp golden-ivory relief!
  { ax: -0.008, ay: 0.168, az: 0.110, bx: -0.092, by: 0.158, bz: 0.082, cx: -0.146, cy: 0.062, cz: 0.012, r0: 0.028, r1: 0.032, r2: 0.026 },
  { ax: -0.048, ay: 0.142, az: 0.126, bx: -0.115, by: 0.115, bz: 0.082, cx: -0.148, cy: 0.018, cz: 0.005, r0: 0.024, r1: 0.028, r2: 0.022 },
  { ax: -0.010, ay: 0.192, az: 0.045, bx: -0.116, by: 0.172, bz: -0.018, cx: -0.156, cy: 0.042, cz: -0.085, r0: 0.034, r1: 0.036, r2: 0.028 },
  { ax: -0.014, ay: 0.195, az: -0.035, bx: -0.125, by: 0.148, bz: -0.098, cx: -0.142, cy: -0.028, cz: -0.148, r0: 0.035, r1: 0.036, r2: 0.028 },

  // Forehead hairline curls (delicate classical marble comma-locks framing the upper brow!)
  { ax: -0.015, ay: 0.152, az: 0.132, bx: -0.045, by: 0.126, bz: 0.146, cx: -0.082, cy: 0.106, cz: 0.134, r0: 0.018, r1: 0.019, r2: 0.014 },
  { ax: 0.012, ay: 0.154, az: 0.134, bx: 0.048, by: 0.128, bz: 0.146, cx: 0.088, cy: 0.108, cz: 0.130, r0: 0.019, r1: 0.021, r2: 0.015 },

  // Occipital & nape classical curls curving down the back of the head
  { ax: 0.000, ay: 0.196, az: -0.045, bx: 0.015, by: 0.165, bz: -0.152, cx: 0.022, cy: 0.035, cz: -0.188, r0: 0.038, r1: 0.042, r2: 0.036 },
  { ax: 0.058, ay: 0.075, az: -0.138, bx: 0.076, by: -0.025, bz: -0.175, cx: 0.056, cy: -0.128, cz: -0.132, r0: 0.038, r1: 0.038, r2: 0.028 },
  { ax: -0.058, ay: 0.075, az: -0.138, bx: -0.074, by: -0.025, bz: -0.175, cx: -0.052, cy: -0.128, cz: -0.132, r0: 0.038, r1: 0.036, r2: 0.026 },
];

// ============================================================================
// 4. SCULPTED 3D SDF SCENE COMPONENTS (CRISP CLASSICAL MARBLE PLANES — ZERO WAX!)
// ============================================================================

// A. Greco-Roman Classical Marble Portrait Head (3/4-profile masterpiece!)
function evalHeadSDF(hx: number, hy: number, hz: number): { d: number; mat: number } {
  const rHead = Math.hypot(hx, hy - 0.015, hz + 0.015);
  if (rHead > 0.31) return { d: rHead - 0.25, mat: M_BUST_SKIN };

  const ax = Math.abs(hx);

  // --- 1. NOBLE CLASSICAL SKULL, SLEEK CHEEKBONE PLANES, TAPERED JAWLINE & REFINED CHIN ---
  const dCranium = sdEllipsoid(hx, hy, hz, 0, 0.058, -0.022, 0.140, 0.160, 0.166);
  const dForehead = sdEllipsoid(hx, hy, hz, 0, 0.084, 0.056, 0.118, 0.084, 0.116);
  // Sleeker facial oval (`rx = 0.106`) so the far cheek recedes cleanly BEHIND the straight Grecian nose!
  const dMidFace = sdEllipsoid(hx, hy, hz, 0, -0.018, 0.036, 0.106, 0.106, 0.122);

  // Refined tapered classical jawline converging cleanly into a poised, sculpted oval chin (`y = -0.132`)
  const dJaw = sdCapsule(ax, hy, hz, 0.086, -0.064, 0.012, 0.012, -0.130, 0.112, 0.038, 0.028);
  const dChin = sdEllipsoid(hx, hy, hz, 0, -0.132, 0.126, 0.033, 0.025, 0.034);
  // Subtle sculpted cheekbone recessed back in Z (`z = 0.086`) — catches raking light without bulging past the nose!
  const dCheek = sdEllipsoid(ax, hy, hz, 0.058, -0.024, 0.086, 0.044, 0.036, 0.040);

  let dFace = smin(dCranium, dForehead, 0.042);
  dFace = smin(dFace, dMidFace, 0.046);
  dFace = smin(dFace, dJaw, 0.036);
  dFace = smin(dFace, dChin, 0.028);
  dFace = smin(dFace, dCheek, 0.040);

  // Sleek classical side-of-head temple plane
  const dTemple = sdEllipsoid(ax, hy, hz, 0.142, 0.058, 0.058, 0.028, 0.048, 0.048);
  dFace = smax(dFace, -dTemple, 0.026);

  // --- 2. ARCHITECTURAL GRECIAN BROW RIDGE & CLASSICAL OPEN MARBLE EYES ---
  // Sharp, noble classical brow shelf overhanging the orbital plane cleanly
  const dBrow = sdQuadStrand(
    ax, hy, hz,
    0.002, 0.044, 0.168,
    0.048, 0.050, 0.158,
    0.094, 0.036, 0.116,
    0.013, 0.0135, 0.010,
  );
  dFace = smin(dFace, dBrow, 0.018);

  // Clean recessed orbital cavity beneath the brow overhang
  const dOrbit = sdEllipsoid(ax, hy, hz, 0.049, 0.014, 0.162, 0.034, 0.020, 0.022);
  dFace = smax(dFace, -dOrbit, 0.016);

  // Smooth marble eyeball seated calmly back inside the socket (`z = 0.136`) with delicate Bernini iris engraving!
  let dEye = sdEllipsoid(ax, hy, hz, 0.049, 0.014, 0.136, 0.020, 0.015, 0.018);
  const irisR = Math.hypot(ax - 0.048, hy - 0.014);
  if (hz > 0.142 && irisR < 0.012) {
    // Whisper-fine classical sculpted iris ring + subtle pupil crescent so eye looks gazing & alive, never blind!
    dEye += exp(-sq((irisR - 0.0075) / 0.0014)) * 0.0010 + sstep(0.0042, 0.0015, irisR) * 0.0011;
  }
  dFace = smin(dFace, dEye, 0.004);

  // Crisp overhanging beveled upper eyelid (`z = 0.158`) casting a poetic line of shadow onto the cornea!
  const dUpperLid = sdQuadStrand(
    ax, hy, hz,
    0.025, 0.014, 0.153,
    0.049, 0.025, 0.158,
    0.074, 0.015, 0.136,
    0.0044, 0.0056, 0.0040,
  );
  // Subtle RECESSED lower eyelid rim (`z = 0.149` — 6-9mm back behind upper lid, ZERO puffy bags!)
  const dLowerLid = sdQuadStrand(
    ax, hy, hz,
    0.026, 0.010, 0.148,
    0.049, 0.004, 0.149,
    0.072, 0.012, 0.134,
    0.0038, 0.0042, 0.0034,
  );
  dFace = smin(dFace, dUpperLid, 0.006);
  dFace = smin(dFace, dLowerLid, 0.009);

  // --- 3. NOBLE STRAIGHT GRECIAN NOSE (PERFECTED CLASSICAL PROPORTIONS!) ---
  const dBridge = sdCapsule(hx, hy, hz, 0, 0.045, 0.163, 0, -0.037, 0.197, 0.011, 0.0115);
  const dTip = sdEllipsoid(hx, hy, hz, 0, -0.039, 0.198, 0.0135, 0.0115, 0.014);
  const dSeptum = sdCapsule(hx, hy, hz, 0, -0.041, 0.191, 0, -0.053, 0.172, 0.0070, 0.0064);
  const dAla = sdEllipsoid(ax, hy, hz, 0.0170, -0.045, 0.173, 0.011, 0.0088, 0.0115);
  let dNose = smin(dBridge, dTip, 0.009);
  dNose = smin(dNose, dSeptum, 0.007);
  dNose = smin(dNose, dAla, 0.008);
  dFace = smin(dFace, dNose, 0.012);

  // Subtle philtrum valley between nose base and Cupid's bow
  const dPhiltrum = sdCapsule(hx, hy, hz, 0, -0.057, 0.173, 0, -0.069, 0.174, 0.0036, 0.0036);
  dFace = smax(dFace, -dPhiltrum, 0.006);

  // --- 4. FINELY CHISELED GRECO-ROMAN LIPS (POISED, FULL, SILKY SMOOTH PROFILE!) ---
  const dMouthBarrel = sdEllipsoid(hx, hy, hz, 0, -0.082, 0.122, 0.050, 0.038, 0.044);
  dFace = smin(dFace, dMouthBarrel, 0.022);

  // Crisp Cupid's-bow upper lip subtly projecting ahead of the lower lip
  const dUpperLip = sdQuadStrand(
    ax, hy, hz,
    0.000, -0.074, 0.175,
    0.012, -0.071, 0.173,
    0.033, -0.081, 0.153,
    0.0076, 0.0074, 0.0044,
  );
  // Full, gracefully curved lower lip catching a crisp highlight bead above the mentolabial curve!
  const dLowerLip = sdQuadStrand(
    ax, hy, hz,
    0.000, -0.087, 0.171,
    0.013, -0.088, 0.168,
    0.030, -0.082, 0.152,
    0.0092, 0.0084, 0.0042,
  );
  dFace = smin(dFace, Math.min(dUpperLip, dLowerLip), 0.0065);

  // Clean silky mentolabial curve well below lower lip (zero pinhole shadow!)
  const dChinDip = sdEllipsoid(hx, hy, hz, 0, -0.109, 0.173, 0.030, 0.010, 0.013);
  dFace = smax(dFace, -dChinDip, 0.016);

  // --- 5. SCULPTED ANATOMICAL EAR (CLEANLY VISIBLE IN 3/4-PROFILE!) ---
  const dEarOuter = sdEllipsoid(ax, hy, hz, 0.138, -0.014, -0.022, 0.016, 0.040, 0.024);
  const dEarBowl = sdEllipsoid(ax, hy, hz, 0.148, -0.014, -0.016, 0.011, 0.022, 0.014);
  dFace = smin(dFace, smax(dEarOuter, -dEarBowl, 0.007), 0.010);

  // --- 6. SLEEK, DEEPLY-CARVED GRECO-ROMAN MARBLE HAIR LOCKS ---
  const dHairCap = sdEllipsoid(hx, hy, hz, 0.0, 0.076, -0.032, 0.164, 0.164, 0.180);
  let dHair = dHairCap;
  if (dHairCap < 0.07) {
    // Crisp arched classical forehead & temple hairline (reveals ear & crisp jaw!)
    const dFaceWin = sdEllipsoid(hx, hy, hz, 0, -0.016, 0.136, 0.144, 0.152, 0.150);
    const dEarWin = sdEllipsoid(ax, hy, hz, 0.145, -0.022, -0.018, 0.034, 0.046, 0.038);
    dHair = smax(dHairCap, -dFaceWin, 0.020);
    dHair = smax(dHair, -dEarWin, 0.018);

    // Union the 15 crisp classical curls with tighter blending (`0.014`) so distinct sculpted locks read sharply!
    let dLocks = 1e6;
    for (let i = 0; i < GRECO_LOCKS.length; i++) {
      const L = GRECO_LOCKS[i];
      const dL = sdQuadStrand(hx, hy, hz, L.ax, L.ay, L.az, L.bx, L.by, L.bz, L.cx, L.cy, L.cz, L.r0, L.r1, L.r2);
      dLocks = smin(dLocks, dL, 0.014);
    }
    dHair = smin(dHair, dLocks, 0.016);

    // Crisp carved stone chisel-fluting along the sweeping locks
    const ang = atan2(hy - 0.02, hx);
    const groove =
      (sin(ang * 14 + hz * 18 + 1.6 * sin(hy * 11)) * 0.0026 +
        sin(ang * 28 - hz * 22) * 0.0010) *
      sstep(0.04, 0.0, dHair);
    dHair += groove;
  }

  if (dHair < dFace) return { d: dHair, mat: M_BUST_HAIR };
  return { d: dFace, mat: M_BUST_SKIN };
}

// B. Anatomical Neck, Compact Classical Bust Torso, Turned Socle & Moody Antique Oxblood Mantle
function evalBustAndDrapeSDF(wx: number, wy: number, wz: number): { d: number; mat: number } {
  const rx0 = wx - BUST_X;
  const ry0 = wy - BUST_HEAD_Y;
  const rz0 = wz - BUST_Z;
  const dBox = sdRoundBox(rx0, ry0, rz0, 0.01, -0.24, 0.0, 0.44, 0.60, 0.38, 0.08);
  if (dBox > 0.08) return { d: dBox, mat: M_BUST_SKIN };

  // 1) Scaled head frame (monumental portrait head turned 39° toward viewer-left into the light!)
  let dBest = 1e6;
  let matBest = M_BUST_SKIN;
  if (ry0 > -0.26) {
    const invS = 1 / HEAD_SCALE;
    const hx = (rx0 * HT_C + rz0 * HT_S) * invS;
    const hz1 = (-rx0 * HT_S + rz0 * HT_C) * invS;
    const hy = (ry0 * HP_C + hz1 * HP_S) * invS;
    const hz = (-ry0 * HP_S + hz1 * HP_C) * invS;
    const head = evalHeadSDF(hx, hy, hz);
    dBest = head.d * HEAD_SCALE;
    matBest = head.mat;
  }

  // 2) Compact classical museum bust torso, sculpted neck & antique oxblood velvet mantle
  if (ry0 < 0.02) {
    const tx = rx0 * BT_C + rz0 * BT_S;
    const ty = ry0;
    const tz = -rx0 * BT_S + rz0 * BT_C;
    const atx = Math.abs(tx);

    // Sculpted anatomical neck with strong contrapposto sternocleidomastoid tendons!
    const dNeckCore = sdCapsule(tx, ty, tz, 0, -0.145, -0.025, 0, -0.355, -0.010, 0.088, 0.104);
    const dSCMRight = sdCapsule(tx, ty, tz, 0.078, -0.162, -0.005, 0.016, -0.352, 0.088, 0.024, 0.020);
    const dSCMLeft = sdCapsule(tx, ty, tz, -0.072, -0.165, -0.025, -0.020, -0.354, 0.086, 0.022, 0.018);
    // Compact, authentic Roman portrait bust shoulders (`~0.58m` wide — NOT giant wide mannequin shoulders!)
    const dTrap = sdCapsule(atx, ty, tz, 0.052, -0.255, -0.036, 0.235, -0.388, -0.014, 0.056, 0.062);
    const dClav = sdCapsule(atx, ty, tz, 0.026, -0.360, 0.095, 0.218, -0.372, 0.040, 0.018, 0.020);

    const dChest = sdEllipsoid(tx, ty, tz, 0, -0.462, 0.012, 0.305, 0.172, 0.172);
    const dDeltoid = sdEllipsoid(atx, ty, tz, 0.252, -0.442, -0.008, 0.092, 0.095, 0.100);

    let dTorso = smin(dNeckCore, dSCMRight, 0.022);
    dTorso = smin(dTorso, dSCMLeft, 0.022);
    dTorso = smin(dTorso, dTrap, 0.044);
    dTorso = smin(dTorso, dChest, 0.048);
    dTorso = smin(dTorso, dDeltoid, 0.034);
    dTorso = smin(dTorso, dClav, 0.016);

    const dNotch = sdEllipsoid(tx, ty, tz, 0, -0.358, 0.112, 0.024, 0.020, 0.024);
    dTorso = smax(dTorso, -dNotch, 0.013);

    // Classic Roman museum-bust arched lower truncation
    const cutY = -0.625 + 0.34 * sq(tx / 0.35) + 0.05 * cl01(-tz / 0.18);
    const dBustBody = smax(dTorso, cutY - ty, 0.022);

    if (matBest === M_BUST_SKIN) {
      dBest = smin(dBest, dBustBody, 0.026);
    } else if (dBustBody < dBest) {
      dBest = dBustBody;
      matBest = M_BUST_SKIN;
    }

    // --- 3. LATHE-TURNED CLASSICAL MARBLE SOCLE ---
    const sy = ty + 0.706;
    const sr = Math.hypot(rx0, rz0);
    let profR = 0.108;
    if (sy > 0.052) {
      const t = cl01((sy - 0.052) / 0.088);
      profR = mix(0.106, 0.165, t * t);
    } else if (sy > -0.022) {
      const t = (sy + 0.022) / 0.074;
      profR = 0.106 + 0.046 * sq(1 - t);
    } else if (sy > -0.076) {
      const t = (sy + 0.049) / 0.027;
      profR = 0.158 + 0.042 * Math.sqrt(Math.max(0.0, 1 - cl(t * t, 0, 1)));
    } else {
      profR = 0.202;
    }
    const dSocleR = sr - profR;
    const dSocleY = Math.max(sy - 0.140, -0.112 - sy);
    const dSocle =
      Math.hypot(Math.max(0, dSocleR), Math.max(0, dSocleY)) +
      Math.min(Math.max(dSocleR, dSocleY), 0) - 0.006;
    if (dSocle < dBest) {
      dBest = dSocle;
      matBest = M_SOCLE;
    }

    // --- 4. BAROQUE ANTIQUE OXBLOOD VELVET MANTLE (SUBTLE, ARCHITECTURAL, SEAMLESS!) ---
    // Wraps gracefully across the far (right) shoulder and lower chest with deep carved drapery
    // folds — ZERO sticking-out nub on the left, ZERO poke-through, dark museum-authentic garnet!
    if (ty < -0.26) {
      const uDiag = tx * 0.86 + (ty + 0.48) * 0.50;
      const vDiag = -tx * 0.50 + (ty + 0.48) * 0.86;
      const foldWave =
        0.013 * sin(vDiag * 36.0 + 1.4 * sin(uDiag * 5.0)) +
        0.006 * cos(vDiag * 70.0 - uDiag * 9.0);
      const dShell = Math.abs(dBustBody - 0.022 - foldWave * 0.50) - 0.018;

      const diagSlope = -0.535 + 0.205 * sstep(-0.26, 0.28, tx) + 0.015 * sin(tx * 7.0);
      const dUpperHem = ty - diagSlope;
      const lowerCurve = -0.630 + 0.28 * sq((tx - 0.02) / 0.36);
      const dLowerHem = lowerCurve - ty;
      const dLeftHem = -0.24 - tx;

      let dCloth = smax(dShell, dUpperHem, 0.022);
      dCloth = smax(dCloth, dLowerHem, 0.022);
      dCloth = smax(dCloth, dLeftHem, 0.026);

      // Sleek tapered folded lapel hem hugging strictly inside the chest contour (no sticking-out knob!)
      const dLapel = smax(
        sdQuadStrand(
          tx, ty, tz,
          0.265, -0.358, 0.048,
          0.065, -0.460, 0.188,
          -0.165, -0.525, 0.142,
          0.024, 0.026, 0.014,
        ),
        dLeftHem,
        0.016,
      );
      dCloth = smin(dCloth, dLapel, 0.020);

      if (dCloth < dBest) {
        dBest = dCloth;
        matBest = M_CLOTH;
      }
    }
  }

  return { d: dBest, mat: matBest };
}

// C. Prominent Multi-Tiered Stepped Architectural Plinth (matches Before plate's golden stepped slabs!)
function evalPlinthSDF(wx: number, wy: number, wz: number): number {
  const px = wx - BUST_X;
  const pz = wz - BUST_Z;
  if (wy > -0.44 || Math.abs(px) > 0.72 || Math.abs(pz) > 0.62) {
    return Math.hypot(Math.max(0, Math.abs(px) - 0.56), Math.max(0, wy + 0.52), Math.max(0, Math.abs(pz) - 0.46)) + 0.02;
  }

  const cP = cos(0.22), sP = sin(0.22);
  const lx = px * cP - pz * sP;
  const lz = px * sP + pz * cP;

  // Bold multi-tiered museum cornice slabs catching crisp horizontal candle-gold ribbons!
  const dCornice = sdRoundBox(lx, wy, lz, 0, -0.578, 0, 0.445, 0.032, 0.350, 0.005);
  const dFillet = sdRoundBox(lx, wy, lz, 0, -0.630, 0, 0.390, 0.020, 0.305, 0.005);
  const dStep2 = sdRoundBox(lx, wy, lz, 0, -0.678, 0, 0.430, 0.024, 0.335, 0.005);
  const dNeckMold = sdRoundBox(lx, wy, lz, 0, -0.726, 0, 0.360, 0.022, 0.278, 0.005);
  let dShaft = sdRoundBox(lx, wy, lz, 0, -1.34, 0, 0.332, 0.60, 0.255, 0.008);
  const dPanelCut = sdRoundBox(lx, wy, lz, 0, -1.14, 0.257, 0.220, 0.32, 0.018, 0.006);
  dShaft = smax(dShaft, -dPanelCut, 0.006);
  const dBase = sdRoundBox(lx, wy, lz, 0, -1.90, 0, 0.43, 0.06, 0.34, 0.008);

  let d = Math.min(dCornice, dFillet);
  d = Math.min(d, dStep2);
  d = Math.min(d, dNeckMold);
  d = Math.min(d, dShaft);
  d = Math.min(d, dBase);
  return d;
}

// D. Monumental Fluted Classical Marble Column on image-right (20 concave flutes + astragal crown!)
function evalColumnSDF(wx: number, wy: number, wz: number): number {
  const dx = wx - COL_X;
  const dz = wz - COL_Z;
  const r = Math.hypot(dx, dz);
  const boundR = wy > 0.50 || wy < -0.98 ? COL_R * 1.92 : COL_R + 0.16;
  if (r > boundR) return r - (boundR - 0.05);

  const taper = 1 - 0.030 * cl((wy + 0.7) / 2.4, -0.4, 1.2);
  const ang = atan2(dz, dx) + 0.18;

  const flutePhase = Math.abs(sin(10 * ang));
  const fluteMask = sstep(0.62, 0.52, wy) * sstep(-1.14, -0.98, wy);
  const fluteDepth = 0.039 * sstep(0.14, 0.72, flutePhase) * fluteMask;
  const shaftR = COL_R * taper - fluteDepth;
  let d = r - shaftR;

  if (wy > 0.52) {
    const dAst1 = Math.hypot(r - COL_R * 0.99, wy - 0.610) - 0.024;
    const dAst2 = Math.hypot(r - COL_R * 1.045, wy - 0.672) - 0.032;
    const eT = cl01((wy - 0.69) / 0.18);
    const echR = COL_R * (1.03 + 0.19 * powPos(eT, 0.72));
    const dEch = Math.max(r - echR, Math.max(0.68 - wy, wy - 0.88));
    const dAbacus = sdRoundBox(dx, wy, dz, 0, 0.975, 0, COL_R * 1.26, 0.095, COL_R * 1.26, 0.012);
    const dArch = sdRoundBox(dx, wy, dz, 0, 1.38, 0, COL_R * 1.38, 0.32, COL_R * 1.30, 0.010);
    d = smin(d, dAst1, 0.008);
    d = smin(d, dAst2, 0.008);
    d = Math.min(d, dEch);
    d = Math.min(d, dAbacus);
    d = Math.min(d, dArch);
  }

  if (wy < -1.00) {
    const dBaseTorus = Math.hypot(r - COL_R * 1.12, wy + 1.18) - 0.058;
    const dBasePlinth = sdRoundBox(dx, wy, dz, 0, -1.36, 0, COL_R * 1.26, 0.12, COL_R * 1.26, 0.012);
    d = smin(d, dBaseTorus, 0.012);
    d = Math.min(d, dBasePlinth);
  }

  return d * 0.78;
}

// Fast coarse proxy SDF strictly for volumetric air-haze shadow striping
function evalHazeProxySDF(wx: number, wy: number, wz: number): number {
  const dH = Math.hypot(wx - BUST_X, (wy - BUST_HEAD_Y) * 0.92, wz - BUST_Z) - 0.22;
  const dT = sdEllipsoid(wx, wy, wz, BUST_X, BUST_HEAD_Y - 0.44, BUST_Z, 0.32, 0.22, 0.20);
  const dC = Math.hypot(wx - COL_X, wz - COL_Z) - COL_R;
  return Math.min(dH, dT, dC);
}

// Combined foreground solids SDF
function evalSolidsSDF(wx: number, wy: number, wz: number): { d: number; mat: number } {
  const b = evalBustAndDrapeSDF(wx, wy, wz);
  let d = b.d;
  let mat = b.mat;

  const dp = evalPlinthSDF(wx, wy, wz);
  if (dp < d) {
    d = dp;
    mat = M_PLINTH;
  }

  const dc = evalColumnSDF(wx, wy, wz);
  if (dc < d) {
    d = dc;
    mat = M_COLUMN;
  }

  return { d, mat };
}

function calcNormal(wx: number, wy: number, wz: number, eps: number): V3 {
  const d1 = evalSolidsSDF(wx + eps, wy - eps, wz - eps).d;
  const d2 = evalSolidsSDF(wx - eps, wy - eps, wz + eps).d;
  const d3 = evalSolidsSDF(wx - eps, wy + eps, wz - eps).d;
  const d4 = evalSolidsSDF(wx + eps, wy + eps, wz + eps).d;
  return unit3(d1 - d2 - d3 + d4, -d1 - d2 + d3 + d4, -d1 + d2 - d3 + d4);
}

function calcShadow(ox: number, oy: number, oz: number, maxDist: number, kSoft: number): number {
  let res = 1.0;
  let t = 0.016;
  for (let i = 0; i < 30; i++) {
    const px = ox + L_KEY[0] * t;
    const py = oy + L_KEY[1] * t;
    const pz = oz + L_KEY[2] * t;
    const h = evalSolidsSDF(px, py, pz).d;
    if (h < 0.0009) return 0.0;
    const pen = (kSoft * h) / t;
    if (pen < res) res = pen;
    t += cl(h, 0.014, 0.24);
    if (t > maxDist) break;
  }
  return cl01(res);
}

function calcAO(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  let occ = 0;
  let w = 0.56;
  const steps = [0.018, 0.050, 0.115, 0.215];
  for (let i = 0; i < 4; i++) {
    const h = steps[i];
    const d = evalSolidsSDF(px + nx * h, py + ny * h, pz + nz * h).d;
    occ += w * cl01((h - d) / h);
    w *= 0.52;
  }
  return cl01(1 - occ * 0.88);
}

// ============================================================================
// 5. AUTHENTIC CARRARA MARBLE, ANTIQUE OXBLOOD VELVET & ASHLAR STONE MATERIALS
// ============================================================================
function carraraMarbleAlbedo(px: number, py: number, pz: number, mat: number): C3 {
  const warp = fbm3(px * 2.2 + 4.3, py * 2.2 + 1.1, pz * 2.2 + 2.7);
  const v1 = 1 - Math.abs(sin(3.4 * px + 2.5 * py + 1.7 * pz + 5.6 * warp));
  const v2 = 1 - Math.abs(sin(8.8 * px - 5.4 * py + 4.9 * pz + 8.4 * warp + 1.8));
  const cloud = 0.92 + 0.10 * fbm3(px * 5.6, py * 5.6, pz * 5.6);
  // Genuine visible Carrara mineral veining across face, curls, chest & column (like carved antique marble!)
  const veinAmt = mat === M_BUST_SKIN ? 0.34 : mat === M_BUST_HAIR ? 0.36 : 0.46;
  const vein = 1 - veinAmt * powPos(v1, 16) - veinAmt * 0.45 * powPos(v2, 32);
  const baseTone =
    mat === M_BUST_SKIN
      ? 0.87
      : mat === M_BUST_HAIR
        ? 0.82
        : mat === M_COLUMN
          ? 0.86
          : mat === M_SOCLE
            ? 0.81
            : 0.78;
  const c = baseTone * cloud * vein;
  if (mat === M_PLINTH) return [c * 0.99, c * 0.93, c * 0.84];
  return [c, c * 0.955, c * 0.885];
}

// Subtle carved marble micro-grain normal perturbation (kills sterile CG plastic smoothness!)
function perturbMarbleNormal(px: number, py: number, pz: number, nx: number, ny: number, nz: number, amp: number): V3 {
  const n1 = fbm3(px * 18.0 + 1.7, py * 18.0 + 3.1, pz * 18.0 + 5.3) - 0.5;
  const n2 = fbm3(px * 18.0 + 9.4, py * 18.0 + 6.2, pz * 18.0 + 2.8) - 0.5;
  const n3 = fbm3(px * 18.0 + 4.8, py * 18.0 + 11.7, pz * 18.0 + 8.1) - 0.5;
  return unit3(nx + n1 * amp, ny + n2 * amp, nz + n3 * amp);
}

function ashlarWallSample(px: number, py: number, pz: number): { albedo: C3; nrm: V3; joint: number } {
  const yy = (py + 2.4) / 0.52;
  const row = Math.floor(yy);
  const xx = (px + 4.0 + (row & 1) * 0.44) / 0.88;
  const col = Math.floor(xx);
  const fy = yy - row;
  const fx = xx - col;
  const jy = Math.abs(fy - 0.5) * 2;
  const jx = Math.abs(fx - 0.5) * 2;
  const jY = sstep(0.945, 0.985, jy);
  const jX = sstep(0.955, 0.99, jx);
  const joint = Math.max(jY, jX);

  const blockTone = 0.88 + 0.20 * hash3(col, row, 17);
  const grain = 0.78 + 0.22 * fbm3(px * 2.8, py * 2.8, pz * 1.4);
  const bevelX = (fx < 0.5 ? -1 : 1) * jX * 0.80;
  const bevelY = (fy < 0.5 ? 1 : -1) * jY * 0.80;
  const nrm = unit3(bevelX + (grain - 0.88) * 0.12, bevelY, 1.0);

  const pl = 0.16 * blockTone * grain * (1 - 0.72 * joint);
  return { albedo: [pl, pl * 0.82, pl * 0.64], nrm, joint };
}

// Deep, aristocratic antique Venetian oxblood-umber velvet (harmonious museum tone, zero bright plastic red!)
function clothAlbedo(px: number, py: number, pz: number): C3 {
  const weave = 0.82 + 0.18 * sin(TAU * 11 * (px * 0.65 + py * 0.35) + 2.6 * fbm3(px * 4.2, py * 4.2, pz * 4.2));
  return [0.105 * weave, 0.013 * weave, 0.012 * weave];
}

function baseToneFor(mat: number, px: number, py: number, pz: number): C3 {
  if (mat === M_WALL) {
    const w = ashlarWallSample(px, py, pz);
    return [cl01(w.albedo[0] * 2.1), cl01(w.albedo[1] * 2.1), cl01(w.albedo[2] * 2.1)];
  }
  if (mat === M_CLOTH) {
    const c = clothAlbedo(px, py, pz);
    return [cl01(c[0] * 3.6), cl01(c[1] * 3.8), cl01(c[2] * 3.8)];
  }
  return carraraMarbleAlbedo(px, py, pz, mat);
}

// ============================================================================
// 6. FULL V14 RENDER PIPELINE (RAYMARCHED 3D G-BUFFER + BAROQUE TENEBRISM)
// ============================================================================
const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function renderB09(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && passPeel === 'print';

  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);

  // 2x2 supersampling at standard/peel resolutions; fast crisp 1x at high-res 960x720
  const SS = W <= 560 && H <= 560 ? 2 : 1;
  const GW = W * SS;
  const GH = H * SS;

  // Intimate monumental portrait framing showing bust + stepped plinth + fluted column!
  const CAM_Z = 4.6;
  const CAM_Y = -0.08;
  const WORLD_H_AT_Z0 = 1.38;
  const WORLD_PER_REF = WORLD_H_AT_Z0 / REF_H;

  const cr = new Float32Array(GW * GH);
  const cg = new Float32Array(GW * GH);
  const cb = new Float32Array(GW * GH);

  const caH = cos(0.72);
  const saH = sin(0.72);
  const hatchPitchRef = 2.75;

  const KEY_R = 1.00 * (1 + 0.08 * bodyEnergy);
  const KEY_G = 0.69 * (1 + 0.05 * bodyEnergy);
  const KEY_B = 0.37 * (1 + 0.04 * transient);

  const isPrint = passPeel === 'print';
  const isBase = passPeel === 'base_tone';
  const isNrm = passPeel === 'normals_shadow';

  for (let gy = 0; gy < GH; gy++) {
    const ry = view.oy + ((gy + 0.5) / SS) * view.s;
    const wy0 = CAM_Y - (ry - REF_H * 0.5) * WORLD_PER_REF;
    const rowOff = gy * GW;

    for (let gx = 0; gx < GW; gx++) {
      const rx = view.ox + ((gx + 0.5) / SS) * view.s;
      const wx0 = (rx - REF_W * 0.5) * WORLD_PER_REF;
      const idx = rowOff + gx;

      const rdx0 = wx0;
      const rdy0 = wy0 - CAM_Y;
      const rdz0 = -CAM_Z;
      const rLen = Math.hypot(rdx0, rdy0, rdz0);
      const rdx = rdx0 / rLen;
      const rdy = rdy0 / rLen;
      const rdz = rdz0 / rLen;

      const tWall = (WALL_Z - CAM_Z) / rdz;
      let t = (0.70 - CAM_Z) / rdz;
      let hitMat = M_WALL;
      let px = 0, py = 0, pz = WALL_Z;
      let hitT = tWall;

      for (let step = 0; step < 82; step++) {
        const cx = rdx * t;
        const cy = CAM_Y + rdy * t;
        const cz = CAM_Z + rdz * t;
        const res = evalSolidsSDF(cx, cy, cz);
        if (res.d < 0.00080) {
          hitMat = res.mat;
          hitT = t;
          px = cx;
          py = cy;
          pz = cz;
          break;
        }
        t += res.d;
        if (t >= tWall) break;
      }

      if (hitMat === M_WALL) {
        px = rdx * tWall;
        py = CAM_Y + rdy * tWall;
        pz = WALL_Z;
        hitT = tWall;
      }

      if (isBase) {
        const c = baseToneFor(hitMat, px, py, pz);
        cr[idx] = c[0];
        cg[idx] = c[1];
        cb[idx] = c[2];
        continue;
      }

      let nx = 0, ny = 0, nz = 1;
      let wallInfo: { albedo: C3; nrm: V3; joint: number } | null = null;
      if (hitMat === M_WALL) {
        wallInfo = ashlarWallSample(px, py, pz);
        nx = wallInfo.nrm[0];
        ny = wallInfo.nrm[1];
        nz = wallInfo.nrm[2];
      } else {
        const n = calcNormal(px, py, pz, hitMat === M_BUST_SKIN || hitMat === M_BUST_HAIR ? 0.0011 : 0.0018);
        if (isPrint && hitMat !== M_CLOTH) {
          // Subtle tactile stone micro-tooth so marble reads as real carved Carrara stone, not wax!
          const pn = perturbMarbleNormal(px, py, pz, n[0], n[1], n[2], hitMat === M_BUST_SKIN ? 0.036 : 0.055);
          nx = pn[0];
          ny = pn[1];
          nz = pn[2];
        } else {
          nx = n[0];
          ny = n[1];
          nz = n[2];
        }
      }

      const ao = hitMat === M_WALL ? 0.88 - 0.35 * (wallInfo ? wallInfo.joint : 0) : calcAO(px, py, pz, nx, ny, nz);
      const bnd = bandAt(px, py, pz);
      const shN = hitMat === M_WALL ? 0.020 : 0.008;
      const shL = hitMat === M_COLUMN ? 0.014 : 0.006;
      const shRaw =
        bnd > 0.002 || isNrm || !isPrint
          ? calcShadow(
              px + nx * shN + L_KEY[0] * shL,
              py + ny * shN + L_KEY[1] * shL,
              pz + nz * shN + L_KEY[2] * shL,
              hitMat === M_WALL ? 2.4 : 1.7,
              hitMat === M_WALL ? 11 : 18,
            )
          : 0.0;
      const vis = shRaw * bnd;

      if (isNrm) {
        const shMod = 0.56 + 0.44 * ao * (0.50 + 0.50 * shRaw);
        cr[idx] = cl01((nx * 0.5 + 0.5) * shMod);
        cg[idx] = cl01((ny * 0.5 + 0.5) * shMod);
        cb[idx] = cl01((nz * 0.5 + 0.5) * shMod);
        continue;
      }

      const vx = -rdx, vy = -rdy, vz = -rdz;
      const Hk = unit3(L_KEY[0] + vx, L_KEY[1] + vy, L_KEY[2] + vz);
      const ndl = dot3(nx, ny, nz, L_KEY[0], L_KEY[1], L_KEY[2]);
      const ndv = cl01(dot3(nx, ny, nz, vx, vy, vz));
      const ndh = Math.max(0, dot3(nx, ny, nz, Hk[0], Hk[1], Hk[2]));

      if (passPeel === 'geometry') {
        const keyClay = cl01(ndl) * (0.28 + 0.72 * shRaw);
        const rimClay = powPos(1 - ndv, 2.4) * cl01(dot3(nx, ny, nz, L_BOUNCE[0], L_BOUNCE[1], L_BOUNCE[2]) * 0.5 + 0.5);
        const fillClay = cl01(dot3(nx, ny, nz, L_COOL[0], L_COOL[1], L_COOL[2]) * 0.5 + 0.5) * 0.22;
        const specClay = powPos(ndh, 24) * 0.16 * shRaw;
        const matBase = hitMat === M_WALL ? 0.22 : hitMat === M_CLOTH ? 0.48 : hitMat === M_PLINTH ? 0.72 : 0.86;
        const lum = cl01((matBase * (0.12 + 0.76 * keyClay + fillClay) + 0.18 * rimClay + specClay) * (0.46 + 0.54 * ao));
        cr[idx] = lum;
        cg[idx] = lum * 0.985;
        cb[idx] = lum * 0.96;
        continue;
      }

      // ======================================================================
      // FULL BAROQUE TENEBRISM CHIAROSCURO SHADING KERNEL (`passPeel === 'print'`)
      // ======================================================================
      const isWall = hitMat === M_WALL;
      const isCloth = hitMat === M_CLOTH;
      const isBust = hitMat === M_BUST_SKIN || hitMat === M_BUST_HAIR;

      let ar: number, ag: number, ab: number;
      if (isWall) {
        ar = wallInfo!.albedo[0];
        ag = wallInfo!.albedo[1];
        ab = wallInfo!.albedo[2];
      } else if (isCloth) {
        const c = clothAlbedo(px, py, pz);
        ar = c[0];
        ag = c[1];
        ab = c[2];
      } else {
        const c = carraraMarbleAlbedo(px, py, pz, hitMat);
        ar = c[0];
        ag = c[1];
        ab = c[2];
      }

      const wallHalo = isWall
        ? 0.21 * exp(-(sq((rx / REF_W - 0.39) * 1.9) + sq((ry / REF_H - 0.33) * 2.5)) / 0.10) * (1 + 0.18 * bodyEnergy)
        : 0;
      const wallKeyAtten = isWall ? 0.22 : 1.0;

      // Richer non-clipped exposure: tighter wrap so raking chiaroscuro carves deep tonal relief!
      const wrap = isCloth ? 0.06 : isWall ? 0.08 : 0.12;
      const diff = cl01((ndl + wrap) / (1 + wrap)) * vis * wallKeyAtten + wallHalo;
      const term = 1 - sstep(-0.04, 0.48, ndl);
      const sssBand = !isWall && !isCloth ? exp(-sq((ndl - 0.07) / 0.20)) * vis * (isBust ? 0.16 : 0.07) : 0;

      // Tactile sculptor's claw-chisel hatching in the half-tones (distinct Before-plate patina!)
      let hatch = 1.0;
      if (!isWall && !isCloth) {
        const halfBand = sstep(0.05, 0.20, diff) * (1 - sstep(0.38, 0.64, diff));
        const ph = ((rx * caH + ry * saH) / hatchPitchRef + 0.92 * nx + 0.62 * ny) * TAU;
        const hatchDepth = hitMat === M_BUST_SKIN ? 0.105 : 0.135;
        hatch = 1 - hatchDepth * halfBand * sstep(0.20, 0.85, 0.5 + 0.5 * sin(ph));
      }

      // Disciplined Old Master exposure (`K = 1.72`) — preserves golden ochre midtones & Carrara veins
      // so highlights only kiss ivory-cream along the sharpest sculptural crests!
      const K = 1.72 * (1 + 0.06 * transient);
      const kr = KEY_R * K;
      const kg = mix(KEY_G * 0.74, KEY_G, 1 - term) * K;
      const kb = mix(KEY_B * 0.48, KEY_B, 1 - term) * K;

      const bounce = cl01(dot3(nx, ny, nz, L_BOUNCE[0], L_BOUNCE[1], L_BOUNCE[2]) * 0.5 + 0.5) * (isBust ? 0.095 : isWall ? 0.012 : 0.065) * ao;
      const coolAmb = cl01(dot3(nx, ny, nz, L_COOL[0], L_COOL[1], L_COOL[2]) * 0.5 + 0.5) * (isWall ? 0.004 : 0.014) * ao;

      let r = ar * hatch * (kr * diff + 0.76 * bounce + 0.55 * coolAmb) + sssBand * 0.34;
      let g = ag * hatch * (kg * diff + 0.48 * bounce + 0.58 * coolAmb) + sssBand * 0.15;
      let b = ab * hatch * (kb * diff + 0.23 * bounce + 0.74 * coolAmb) + sssBand * 0.06;

      const fres = powPos(1 - ndv, 3.2) * ao;
      const backRimMask = cl01(dot3(nx, ny, nz, L_BOUNCE[0], L_BOUNCE[1], L_BOUNCE[2]) * 0.75 + 0.25);
      if (isCloth) {
        // Muted aristocratic oxblood-garnet grazing velvet sheen (never bright plastic cherry!)
        const velvet = powPos(1 - ndv, 2.4) * (0.18 * vis + 0.11 * backRimMask) * ao;
        r += velvet * 0.82;
        g += velvet * 0.14;
        b += velvet * 0.09;
      } else if (!isWall) {
        const rimAmt = (isBust ? 0.105 : 0.075) * backRimMask * (1 + 0.22 * transient);
        r += fres * rimAmt * 0.88;
        g += fres * rimAmt * 0.54;
        b += fres * rimAmt * 0.26;
      }

      if (isCloth) {
        const sp = powPos(ndh, 9) * 0.18 * vis * ao;
        r += sp * 0.78;
        g += sp * 0.20;
        b += sp * 0.12;
      } else if (!isWall) {
        // Satin-honed antique marble specular (restrained so highlights sculpt ridges without plastic gloss)
        const shininess = hitMat === M_BUST_SKIN ? 42 : hitMat === M_COLUMN ? 32 : 26;
        const sp = powPos(ndh, shininess) * (hitMat === M_BUST_SKIN ? 0.36 : 0.32) * vis * (1 + 0.18 * transient);
        r += sp * 1.00;
        g += sp * 0.87;
        b += sp * 0.64;
      }

      const dk = isWall ? 1.0 : 0.34 + 0.66 * ao;
      r *= dk;
      g *= dk;
      b *= dk;

      // Restrained volumetric clerestory dust-shaft haze with umbra striping
      let haze = 0;
      const H_STEPS = 10;
      const tHazeStart = Math.max(0.5, (1.10 - CAM_Z) / rdz);
      const tHazeEnd = Math.min(hitT, (WALL_Z + 0.45 - CAM_Z) / rdz);
      if (tHazeEnd > tHazeStart) {
        const span = tHazeEnd - tHazeStart;
        for (let s = 0; s < H_STEPS; s++) {
          const th = tHazeStart + ((s + 0.5) / H_STEPS) * span;
          const sx = rdx * th;
          const sy = CAM_Y + rdy * th;
          const sz = CAM_Z + rdz * th;
          const sb = bandAt(sx, sy, sz);
          if (sb > 0.02) {
            let litAir = 1.0;
            let st = 0.08;
            for (let j = 0; j < 7; j++) {
              const sd = evalHazeProxySDF(sx + L_KEY[0] * st, sy + L_KEY[1] * st, sz + L_KEY[2] * st);
              if (sd < 0.01) {
                litAir = 0.0;
                break;
              }
              st += Math.max(0.08, sd);
              if (st > 1.7) break;
            }
            if (litAir > 0) {
              const mote = 0.86 + 0.28 * vnoise3(sx * 3.8 + 1.2, sy * 3.8, sz * 3.8);
              haze += sb * mote;
            }
          }
        }
        haze = (haze / H_STEPS) * sstep(0.0, 1.5, span) * (0.095 + 0.055 * bodyEnergy);
      }

      r += haze * KEY_R;
      g += haze * 0.65;
      b += haze * 0.30;

      cr[idx] = r;
      cg[idx] = g;
      cb[idx] = b;
    }
  }

  // ==========================================================================
  // PASS 2: DOWNSAMPLE + FILMIC BAROQUE TENEBRISM GRADE + ORDERED MICRO-DITHER
  // ==========================================================================
  const out = new Uint8Array(W * H * 4);
  const invSS2 = 1 / (SS * SS);
  const contrastBoost = 1 + 0.14 * subBass;

  for (let y = 0; y < H; y++) {
    const gy0 = y * SS;
    for (let x = 0; x < W; x++) {
      const gx0 = x * SS;
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        const ro = (gy0 + sy) * GW + gx0;
        for (let sx = 0; sx < SS; sx++) {
          const k = ro + sx;
          r += cr[k];
          g += cg[k];
          b += cb[k];
        }
      }
      r *= invSS2;
      g *= invSS2;
      b *= invSS2;

      const o4 = (y * W + x) * 4;
      if (!isPrint) {
        out[o4] = cl(Math.round(r * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(g * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(b * 255), 0, 255);
        out[o4 + 3] = 255;
        continue;
      }

      const vxu = x / Math.max(1, W) - 0.45;
      const vyu = y / Math.max(1, H) - 0.43;
      const vig = cl01(1.18 - 1.44 * (vxu * vxu * 1.15 + vyu * vyu));
      const dither = BAYER_4X4[(y & 3) * 4 + (x & 3)] / 16 - 0.47;

      const grade = (c: number, lo: number, hi: number): number => {
        let t = 1 - exp(-Math.max(0, c) * 1.80 * vig * contrastBoost);
        t = mix(t, t * t * (3 - 2 * t), 0.64);
        return cl(Math.round(mix(lo, hi, t) + dither), 0, 255);
      };

      out[o4] = grade(r, 8, 246);
      out[o4 + 1] = grade(g, 6, 222);
      out[o4 + 2] = grade(b, 5, 182);
      out[o4 + 3] = 255;
    }
  }

  // ==========================================================================
  // PASS 3: DARK MUSEUM GALLERY MAT, FINE BRASS KEYLINE & COLOPHON HUD (`hud !== false`)
  // ==========================================================================
  if (showHud) {
    const setPx = (x: number, y: number, c: C3, a = 1): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = Math.round(mix(out[o], c[0], a));
      out[o + 1] = Math.round(mix(out[o + 1], c[1], a));
      out[o + 2] = Math.round(mix(out[o + 2], c[2], a));
    };

    const mTop = Math.max(14, Math.round(H * 0.048));
    const mBot = Math.max(8, Math.round(H * 0.026));
    const mSide = Math.max(8, Math.round(W * 0.020));

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < mSide || x >= W - mSide || y < mTop || y >= H - mBot) {
          setPx(x, y, BG_MAT, 1);
        }
      }
    }

    const xL = mSide;
    const xR = W - 1 - mSide;
    const yT = mTop;
    const yB = H - 1 - mBot;
    for (let x = xL; x <= xR; x++) {
      setPx(x, yT, OCHRE_GOLD, 0.58);
      setPx(x, yB, OCHRE_GOLD, 0.58);
    }
    for (let y = yT; y <= yB; y++) {
      setPx(xL, y, OCHRE_GOLD, 0.58);
      setPx(xR, y, OCHRE_GOLD, 0.58);
    }

    const capPx = Math.max(5.5, Math.min(11, mTop * 0.46));
    const slugX = mSide + 1;
    const slugY = Math.max(2, Math.round((mTop - capPx) * 0.44));
    if (slugX + 125 < W) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'B09 // CHIAROSCURO', [MARBLE_IVORY[0], MARBLE_IVORY[1], MARBLE_IVORY[2]], {
        capHeightPx: capPx,
        weight: 0.15,
        trackingFrac: 0.14,
      });
    }

    const swCols: readonly C3[] = [INK_SLATE, UMBER_MID, OCHRE_GOLD, CANDLE_GOLD, MARBLE_IVORY];
    const chipW = Math.max(5, Math.round(Math.min(W, H) * 0.018));
    const chipH = Math.max(3, Math.round(capPx * 0.64));
    const barRight = W - 1 - mSide;
    const barLeft = barRight - swCols.length * chipW;
    const barTop = Math.max(2, Math.round((mTop - chipH) * 0.48));
    if (barLeft > slugX + 125) {
      for (let sIdx = 0; sIdx < swCols.length; sIdx++) {
        const col = swCols[sIdx];
        const xStart = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = xStart; xx < xStart + chipW; xx++) {
            setPx(xx, yy, col, 0.92);
          }
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'B09',
  id: 'chiaroscuro_statue',
  title: 'Chiaroscuro Raking-Light Statue',
  subject:
    'Monumental classical Carrara marble portrait bust turned 3/4 into a single diagonal shaft of candle-gold clerestory light, with deeply carved Greco-Roman hair locks, turned marble socle, stepped architectural plinth, antique oxblood velvet mantle, and a 20-flute marble column falling away into Baroque tenebrism',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => renderB09(width, height, opts),
};
