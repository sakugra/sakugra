// C11 Edge-Directed Sobel ASCII — "Ossuary Daemon" (v14 Visual Art Overhaul):
// MIT Free Core starter showcase. Elevates the iconic sleek cybernetic skull-over-vector-grid
// composition into a high-detail 96x60 (5x6 cell) structure-tensor Sobel ASCII render with
// authentic CRT phosphor glare, dynamic 3-point multi-temperature cyan-phosphor shading,
// deeply sculpted anatomical & cybernetic skull geometry, and three layered 3D orbital
// telemetry rings swirling around the head with real foreground/background occlusion:
//   - Pass 1 (3D SDF G-Buffer): Streamlined sculpted cybernetic skull (parietal vault, heavy
//     supraorbital brow ridges, deeply pinched temporal fossae, shadowed orbital cavities with
//     machined iris bezels & blazing pinpoint optic cores, crisp piriform nasal aperture with
//     recessed vomer septum, undercut zygomatic arches, sculpted upper dental arch, wide dark
//     open mouth, articulated ajar cybernetic mandible with lower teeth, chiseled chin & twin
//     slim chrome hydraulic pistons, stepped right-temple coaxial optical telemetry turret,
//     articulated ribbed cervical spine, 6 graceful curved Bezier data conduits grounded into
//     a sweeping perspective vector floor grid with concentric target ring & cast shadows, and
//     3 dynamically tilted 3D orbital telemetry rings + relay beacons swirling around the skull).
//   - Pass 2 (Sobel Structure Tensor): 3x3 weighted structure tensor over inverse depth, 3D
//     surface normals, material ID, and shaded luminance with coherence gating -> restrained
//     orientation voting ('|', '-', '/', '\') that guides the eye along true contours without
//     overpowering the smooth 10-step sculpted tonal shading (' .,:;=+*#%@').
//   - Pass 3 (Fine 96x60 CRT Phosphor Raster & Glare): Delicate 4x5 terminal glyphs (60% more
//     spatial detail than 80x45 so glyphs blend seamlessly into silky 3D shading), horizontal
//     CRT electron-beam warmth, lush two-scale CRT glass glare, multi-temperature cyan-phosphor
//     grading (#07080C -> #0B1B34 -> #1F6F8B -> #249AF0 rim -> #38F2FF -> #EAFFFF), gentle CRT
//     scanlines, and pristine zero-collision terminal telemetry HUD.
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
  Xoshiro128,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];
type M3 = readonly [number, number, number, number, number, number, number, number, number];

// ============================================================================
// 0. CONSTANTS, MULTI-TEMPERATURE PHOSPHOR PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;
// Fine-grain 96 x 60 terminal grid (exact 5 x 6 ref-px cells -> 5,760 cells, 60% more detail than 80x45!)
// Smaller, sleeker glyphs melt into silky 3D shading and guide the eye along true Sobel edges!
const REF_CW = 5;
const REF_CH = 6;
const SUB_X = 5;
const SUB_Y = 6;

// Canonical C11 paletteRamp: ['07080c', '102636', '1f6f8b', '38f2ff', 'eaffff']
// Plus rich sapphire-indigo shadow depth & azure-cobalt rim separation inside the cyan gamut!
const COL_BG: C3 = [0x07, 0x08, 0x0c];
const COL_ABYSS: C3 = [0x0b, 0x1a, 0x34]; // deep sapphire-indigo shadows
const COL_DEEP: C3 = [0x10, 0x26, 0x36];
const COL_MID: C3 = [0x1f, 0x6f, 0x8b];
const COL_AZURE: C3 = [0x22, 0x98, 0xf0]; // cool cobalt-azure rim & back-ring depth
const COL_CYAN: C3 = [0x38, 0xf2, 0xff]; // canonical electric cyan phosphor
const COL_HOT: C3 = [0xea, 0xff, 0xff]; // incandescent white-cyan speculars & optic cores

// Material IDs
const M_VOID = 0;
const M_BONE = 1;
const M_EMISSIVE = 2;
const M_DARK_METAL = 3;
const M_RING = 4;
const M_SEAM = 5;
const M_CHROME = 6;
const M_FLOOR = 7;

// 10-step perceptual ASCII tonal density ramp (silky shading across curved anatomical planes!)
const RAMP = ' .,:;=+*#%@';
const EDGE_DIRS = '|-/\\';

const BAYER_4X4 = new Int8Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]);

// Ultra-crisp 4x5 pixel terminal font (one hex digit per row, bit 3 = leftmost column of 4).
// Designed for 5x6 cells (96x60 grid): delicate, sleek, zero-bloat terminal typography!
const FONT: Readonly<Record<string, string>> = {
  ' ': '00000',
  '.': '00066',
  ',': '00064',
  ':': '06060',
  ';': '06064',
  '=': '0f0f0',
  '+': '04e40',
  '*': '0a4a0',
  '%': 'c2483',
  '#': 'afafa',
  '@': '69bd6',
  '|': '44444',
  '-': '00f00',
  '/': '12448',
  '\\': '84421',
  '>': '84248',
  '[': 'c888c',
  ']': '62226',
  '_': '0000f',
  '0': '6bb96',
  '1': '4c44e',
  '2': 'e168f',
  '3': 'e161e',
  '4': 'aaaf2',
  '5': 'f8e1e',
  '6': '68e96',
  '7': 'f1244',
  '8': '69696',
  '9': '69716',
  A: '69f99',
  B: 'e9e9e',
  C: '78887',
  D: 'e999e',
  E: 'f8e8f',
  F: 'f8e88',
  G: '78b97',
  H: '99f99',
  I: 'e444e',
  K: '9ac99',
  L: '8888f',
  M: '9ff99',
  N: '9dfb9',
  O: '69996',
  P: 'e9e88',
  R: 'e9ea9',
  S: '7861e',
  T: 'e4444',
  U: '99996',
  V: '99966',
  W: '99ff9',
  X: '99699',
  Y: '99644',
  Z: 'f248f',
};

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

function mul3(a: M3, b: M3): M3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}
const rotX = (a: number): M3 => [1, 0, 0, 0, cos(a), -sin(a), 0, sin(a), cos(a)];
const rotY = (a: number): M3 => [cos(a), 0, sin(a), 0, 1, 0, -sin(a), 0, cos(a)];
const rotZ = (a: number): M3 => [cos(a), -sin(a), 0, sin(a), cos(a), 0, 0, 0, 1];

// Rich multi-temperature cyan-phosphor ramp:
// Deep sapphire-indigo shadows -> pelagic teal midtones -> azure-cobalt rim -> electric cyan key -> ice-white crests!
function sampleDynamicPhosphor(tone: number, coolBias: number, out: Float32Array, o: number): void {
  const u = cl01(tone);
  let r: number;
  let g: number;
  let b: number;
  if (u < 0.22) {
    const f = u / 0.22;
    r = mix(COL_BG[0], COL_ABYSS[0], f);
    g = mix(COL_BG[1], COL_ABYSS[1], f);
    b = mix(COL_BG[2], COL_ABYSS[2], f);
  } else if (u < 0.48) {
    const f = (u - 0.22) / 0.26;
    r = mix(COL_ABYSS[0], COL_MID[0], f);
    g = mix(COL_ABYSS[1], COL_MID[1], f);
    b = mix(COL_ABYSS[2], COL_MID[2], f);
  } else if (u < 0.78) {
    const f = (u - 0.48) / 0.30;
    r = mix(COL_MID[0], COL_CYAN[0], f);
    g = mix(COL_MID[1], COL_CYAN[1], f);
    b = mix(COL_MID[2], COL_CYAN[2], f);
  } else {
    const f = (u - 0.78) / 0.22;
    r = mix(COL_CYAN[0], COL_HOT[0], f);
    g = mix(COL_CYAN[1], COL_HOT[1], f);
    b = mix(COL_CYAN[2], COL_HOT[2], f);
  }

  if (coolBias > 0.01) {
    const k = cl01(coolBias) * (1 - sstep(0.76, 0.98, u)) * 0.64;
    const sc = 0.40 + 0.60 * u;
    r = mix(r, COL_AZURE[0] * sc, k);
    g = mix(g, COL_AZURE[1] * sc, k);
    b = mix(b, COL_AZURE[2] * sc, k);
  }

  out[o] = r;
  out[o + 1] = g;
  out[o + 2] = b;
}

// ============================================================================
// 1. 3D SDF PRIMITIVES & SCENE RIGGING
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
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}

function sdCylinderX(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  halfLen: number, rad: number, bevel: number,
): number {
  const dx = Math.abs(px - cx) - (halfLen - bevel);
  const dr = Math.hypot(py - cy, pz - cz) - (rad - bevel);
  return Math.hypot(Math.max(dx, 0), Math.max(dr, 0)) + Math.min(Math.max(dx, dr), 0) - bevel;
}

function sdCylinderY(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  halfLen: number, rad: number, bevel: number,
): number {
  const dy = Math.abs(py - cy) - (halfLen - bevel);
  const dr = Math.hypot(px - cx, pz - cz) - (rad - bevel);
  return Math.hypot(Math.max(dy, 0), Math.max(dr, 0)) + Math.min(Math.max(dy, dr), 0) - bevel;
}

// Heroic, sleek Ossuary Daemon framing:
// Commanding 3/4 skull turned viewer-left so right-temple coaxial implant faces camera cleanly,
// encircled by THREE layered 3D orbital telemetry rings swirling IN FRONT OF and BEHIND the head!
const SC: V3 = [0.20, 0.09, 0.0];
const SR: M3 = mul3(rotY(-0.42), mul3(rotX(-0.07), rotZ(0.065)));

// 3 layered 3D orbital ring orientations swirling genuinely AROUND the skull in 3D space!
// Ring 1: Primary bevelled gimbal ring wrapping IN FRONT of lower jaw/cheek & BEHIND crown/temple
const R1: M3 = mul3(rotZ(0.38), rotX(0.46));
// Ring 2: Counter-tilted segmented calibration arc ring wrapping BEHIND upper dome & IN FRONT of lower right cables
const R2: M3 = mul3(rotZ(-0.30), rotX(-0.62));
// Ring 3: Sleek inner equatorial gyro-ribbon arc sweeping diagonally past the right temple & behind the occiput
const R3: M3 = mul3(rotZ(-0.56), mul3(rotX(0.24), rotY(0.40)));

const FLOOR_Y = -1.92;
const JAW_ANGLE = 0.36;
const JAW_C = cos(JAW_ANGLE);
const JAW_S = sin(JAW_ANGLE);

// Pinpoint blazing cybernetic optic cores (left eye, right eye, right-temple coaxial lens)
const EMITTERS_LOCAL: readonly (readonly [number, number, number, number])[] = [
  [-0.295, 0.025, 0.705, 0.064],
  [0.295, 0.025, 0.705, 0.064],
  [0.925, 0.160, -0.035, 0.060],
];

function skullToWorld(p: readonly [number, number, number]): V3 {
  return [
    SC[0] + SR[0] * p[0] + SR[1] * p[1] + SR[2] * p[2],
    SC[1] + SR[3] * p[0] + SR[4] * p[1] + SR[5] * p[2],
    SC[2] + SR[6] * p[0] + SR[7] * p[1] + SR[8] * p[2],
  ];
}

// Orbiting micro-telemetry relay beacons riding on the 3D orbital tracks at foreground/mid/rear depths!
function ringToWorld(R: M3, radius: number, ang: number, yOff = 0): V3 {
  const lx = radius * cos(ang);
  const ly = 0;
  const lz = radius * sin(ang);
  return [
    SC[0] + R[0] * lx + R[1] * ly + R[2] * lz,
    SC[1] - yOff + R[3] * lx + R[4] * ly + R[5] * lz,
    SC[2] + R[6] * lx + R[7] * ly + R[8] * lz,
  ];
}

const ORBIT_NODES: readonly V3[] = [
  ringToWorld(R1, 1.42, 0.65, 0.18), // foreground lower-right telemetry node
  ringToWorld(R1, 1.42, 2.55, 0.18), // foreground lower-left telemetry node
  ringToWorld(R2, 1.66, -1.05, 0.04), // upper-right outer calibration beacon
  ringToWorld(R2, 1.66, 2.15, 0.04), // mid-left outer calibration beacon
];

const EMITTERS_WORLD: readonly (readonly [number, number, number, number])[] = [
  ...EMITTERS_LOCAL.map((e) => {
    const w = skullToWorld([e[0], e[1], e[2]]);
    return [w[0], w[1], w[2], e[3]] as const;
  }),
  ...ORBIT_NODES.map((n) => [n[0], n[1], n[2], 0.048] as const),
];

// Six graceful sweeping 3D Bezier conduit cables arcing from the skull base into the vector floor grid
interface CableSeg {
  readonly ax: number; readonly ay: number; readonly az: number;
  readonly bx: number; readonly by: number; readonly bz: number;
  readonly ra: number; readonly rb: number;
  readonly hasCollar: boolean;
  readonly mx: number; readonly my: number; readonly mz: number;
}
interface CableBundle {
  readonly cx: number; readonly cy: number; readonly cz: number; readonly boundR: number;
  readonly segs: readonly CableSeg[];
}

function buildCubicCable(
  p0: V3, p1: V3, p2: V3, p3: V3,
  rStart: number, rEnd: number, steps: number, collarMask: number,
): CableBundle {
  const pts: V3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;
    pts.push([
      b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
      b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
      b0 * p0[2] + b1 * p1[2] + b2 * p2[2] + b3 * p3[2],
    ]);
  }
  let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
  }
  const cx = 0.5 * (minX + maxX), cy = 0.5 * (minY + maxY), cz = 0.5 * (minZ + maxZ);
  const boundR = Math.hypot(maxX - cx, maxY - cy, maxZ - cz) + Math.max(rStart, rEnd) + 0.08;
  const segs: CableSeg[] = [];
  for (let i = 0; i < steps; i++) {
    const a = pts[i], b = pts[i + 1];
    const ra = mix(rStart, rEnd, i / steps);
    const rb = mix(rStart, rEnd, (i + 1) / steps);
    segs.push({
      ax: a[0], ay: a[1], az: a[2],
      bx: b[0], by: b[1], bz: b[2],
      ra, rb,
      hasCollar: ((collarMask >> i) & 1) === 1,
      mx: 0.5 * (a[0] + b[0]), my: 0.5 * (a[1] + b[1]), mz: 0.5 * (a[2] + b[2]),
    });
  }
  return { cx, cy, cz, boundR, segs };
}

const CABLES: readonly CableBundle[] = [
  // Primary right-mastoid conduit curving gracefully outward-down into floor socket
  buildCubicCable(
    [0.58, -0.32, -0.30], [0.98, -0.80, -0.40], [1.18, -1.48, -0.62], [1.12, -2.42, -0.82],
    0.048, 0.042, 6, 0b010100,
  ),
  // Primary left-mastoid conduit curving smoothly outward-down into floor socket
  buildCubicCable(
    [-0.52, -0.40, -0.36], [-0.90, -0.92, -0.48], [-1.08, -1.56, -0.70], [-1.02, -2.42, -0.94],
    0.048, 0.042, 6, 0b010100,
  ),
  // Secondary right-occipital telemetry fiber
  buildCubicCable(
    [0.26, -0.56, -0.48], [0.50, -1.14, -0.66], [0.64, -1.72, -0.88], [0.58, -2.42, -1.10],
    0.038, 0.034, 5, 0b00100,
  ),
  // Secondary left-occipital telemetry fiber
  buildCubicCable(
    [-0.26, -0.56, -0.48], [-0.46, -1.14, -0.68], [-0.58, -1.72, -0.90], [-0.52, -2.42, -1.12],
    0.038, 0.034, 5, 0b00100,
  ),
  // Deep dorsal spine-escort data cables
  buildCubicCable(
    [0.12, -0.64, -0.58], [0.22, -1.22, -0.82], [0.28, -1.80, -1.04], [0.24, -2.42, -1.26],
    0.032, 0.028, 5, 0b01000,
  ),
  buildCubicCable(
    [-0.12, -0.64, -0.58], [-0.20, -1.22, -0.82], [-0.26, -1.80, -1.04], [-0.22, -2.42, -1.26],
    0.032, 0.028, 5, 0b01000,
  ),
];

function sdToothRow(
  x: number, y: number, zz: number,
  arcRx: number, arcRz: number, yc: number, baseHy: number, countHalf: number,
): number {
  const ang = atan2(x / arcRx, zz / arcRz);
  const step = 0.21;
  const idx = Math.max(-countHalf, Math.min(countHalf, Math.round(ang / step)));
  const a0 = idx * step;
  const tx = arcRx * sin(a0);
  const tz = arcRz * cos(a0);
  const ca = cos(a0);
  const sa = sin(a0);
  const lx = (x - tx) * ca - (zz - tz) * sa;
  const lz = (x - tx) * sa + (zz - tz) * ca;
  const absIdx = Math.abs(idx);
  const halfW = absIdx <= 1 ? 0.046 : absIdx === 2 ? 0.040 : 0.046;
  const halfH = baseHy * (absIdx === 2 ? 1.15 : absIdx <= 1 ? 1.04 : 0.88);
  const halfD = absIdx <= 2 ? 0.038 : 0.044;
  return sdRoundBox(lx, y - yc, lz, 0, 0, 0, halfW, halfH, halfD, 0.014);
}

// ============================================================================
// 2. SLEEK SCULPTED CYBERNETIC SKULL + 3 SWIRLING ORBITAL RINGS SDF
// ============================================================================
let hitMat = M_VOID;

function evalSkullLocal(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let best = 1e9;
  let m = M_BONE;

  const headBound = Math.hypot(x, y + 0.14, z + 0.02) - 1.42;
  if (headBound < 0.24) {
    // 1) Sleek Anatomical Neurocranium: noble parietal dome, occipital sweep & smooth frontal plane
    let cr = sdEllipsoid(x, y, z, 0, 0.26, -0.11, 0.80, 0.78, 0.94);
    cr = smin(cr, sdEllipsoid(ax, y, z, 0.42, 0.34, -0.26, 0.36, 0.42, 0.54), 0.26);
    cr = smin(cr, sdEllipsoid(x, y, z, 0, 0.32, 0.35, 0.56, 0.42, 0.48), 0.20);

    // 2) Sharp Supraorbital Brow Ridge overhanging deep menacing orbital hollows
    const brow = sdCapsule(ax, y, z, 0.07, 0.23, 0.77, 0.52, 0.19, 0.59, 0.086, 0.070);
    cr = smin(cr, brow, 0.09);

    // 3) Facial Mask: High Zygomatic Cheekbones, True Undercut Arches, Nasal Bridge & Maxilla
    cr = smin(cr, sdEllipsoid(x, y, z, 0, -0.24, 0.38, 0.50, 0.34, 0.48), 0.16);
    cr = smin(cr, sdCapsule(x, y, z, 0, 0.14, 0.80, 0, -0.05, 0.88, 0.068, 0.052), 0.055);
    cr = smin(cr, sdEllipsoid(ax, y, z, 0.50, -0.10, 0.46, 0.22, 0.16, 0.26), 0.095);
    cr = smin(cr, sdCapsule(ax, y, z, 0.56, -0.11, 0.36, 0.71, -0.10, -0.08, 0.060, 0.050), 0.055);
    const qAx = Math.hypot(x / 0.44, (z - 0.26) / 0.49) - 1.0;
    const alv = Math.hypot(Math.max(Math.abs(qAx) * 0.45 - 0.060, 0), Math.max(Math.abs(y + 0.48) - 0.076, 0)) - 0.025;
    cr = smin(cr, Math.max(alv, -(z - 0.15)), 0.068);

    // 4) Bold Anatomical Hollows (deep shadowed eyes, piriform nose, temporal pinch, cheek concavity)
    cr = smax(cr, -0.54 - y, 0.028);
    cr = smax(cr, -sdEllipsoid(x, y, z, 0, -0.55, 0.30, 0.34, 0.20, 0.38), 0.032);
    cr = smax(cr, -sdEllipsoid(ax, y, z, 0.94, 0.12, 0.03, 0.22, 0.32, 0.42), 0.075);
    cr = smax(cr, -sdEllipsoid(ax, y, z, 0.56, -0.35, 0.24, 0.21, 0.20, 0.30), 0.060);

    // Wide shadowed trapezoidal-oval orbital cavities
    const ox = ax - 0.295;
    const oy = y - 0.025;
    const oz = z - 0.82;
    const orx = ox * 0.97 + oy * 0.24;
    const ory = -ox * 0.24 + oy * 0.97;
    cr = smax(cr, -sdRoundBox(orx, ory, oz, 0, 0, 0, 0.172, 0.136, 0.32, 0.082), 0.034);

    // Bold piriform nasal cavity + recessed vomer septum
    const nasalTop = sdEllipsoid(x, y, z, 0, -0.16, 0.88, 0.072, 0.125, 0.28);
    const nasalBase = sdEllipsoid(ax, y, z, 0.058, -0.305, 0.87, 0.075, 0.100, 0.28);
    cr = smax(cr, -smin(nasalTop, nasalBase, 0.038), 0.024);
    cr = Math.min(cr, sdRoundBox(x, y, z, 0, -0.24, 0.72, 0.011, 0.10, 0.065, 0.006));

    // Refined cybernetic cranial armor seams (sagittal + coronal + occipital)
    const sagittalSeam = Math.max(ax - 0.015, 0.32 - y, -(z + 0.80));
    const coronalSeam = Math.max(Math.abs(z + 0.08) - 0.015, 0.26 - y);
    const seamCut = Math.min(sagittalSeam, coronalSeam);
    const inSeam = seamCut < 0.017 && cr < 0.045 && cr > -0.045;
    cr = Math.max(cr, -Math.max(seamCut, -(cr + 0.042)));

    // Gleaming sculpted upper tooth row
    cr = Math.min(cr, sdToothRow(x, y, z - 0.26, 0.43, 0.48, -0.605, 0.068, 4));

    // 5) Sleek Articulated Cybernetic Mandible (hinged cleanly OPEN ajar!)
    const jy = y + 0.36;
    const jz = z + 0.10;
    const y2 = jy * JAW_C + jz * JAW_S - 0.36;
    const z2 = -jy * JAW_S + jz * JAW_C - 0.10;
    const zz2 = z2 - 0.22;
    const jRad = Math.hypot(x / 0.44, zz2 / 0.48) - 1.0;
    const jx = Math.abs(jRad) * 0.45 - 0.060;
    const jyy = Math.abs(y2 + 0.86) - 0.076;
    let jaw = Math.hypot(Math.max(jx, 0), Math.max(jyy, 0)) + Math.min(Math.max(jx, jyy), 0) - 0.024;
    jaw = Math.max(jaw, -(zz2 + 0.08));
    jaw = smin(jaw, sdRoundBox(x, y2, z2, 0, -0.90, 0.675, 0.155, 0.080, 0.066, 0.032), 0.052);
    jaw = smin(jaw, sdCapsule(ax, y2, z2, 0.445, -0.84, 0.10, 0.555, -0.36, -0.08, 0.060, 0.054), 0.060);
    jaw = Math.min(jaw, sdToothRow(x, y2, zz2, 0.41, 0.45, -0.730, 0.058, 4));

    best = Math.min(cr, jaw);
    m = inSeam && cr <= jaw + 0.01 ? M_SEAM : M_BONE;

    // 6) Stepped Right-Temple Coaxial Telemetry Turret (+x side, facing camera cleanly!)
    const ty = y - 0.160;
    const tz = z + 0.035;
    const tr = Math.hypot(ty, tz);
    let turret = sdCylinderX(x, y, z, 0.78, 0.160, -0.035, 0.130, 0.280, 0.024);
    const ringGroove = Math.max(Math.abs(tr - 0.195) - 0.020, 0.855 - x);
    const tAng = atan2(tz, ty);
    const finCut = Math.max(Math.abs(tr - 0.245) - 0.025, Math.abs(sin(tAng * 6.0)) - 0.42, 0.83 - x);
    turret = Math.max(turret, -ringGroove);
    turret = Math.max(turret, -finCut);
    const lensBarrel = sdCylinderX(x, y, z, 0.880, 0.160, -0.035, 0.062, 0.140, 0.015);
    const barrelBore = sdCylinderX(x, y, z, 0.938, 0.160, -0.035, 0.050, 0.088, 0.008);
    turret = Math.min(turret, Math.max(lensBarrel, -barrelBore));
    if (turret < best) { best = turret; m = M_DARK_METAL; }

    // Slim recessed iris bezel rings inside orbital sockets
    const eyeBezel = Math.hypot(Math.hypot(ax - 0.295, y - 0.025) - 0.095, z - 0.700) - 0.020;
    if (eyeBezel < best) { best = eyeBezel; m = M_DARK_METAL; }

    // Twin sleek telescoping hydraulic jaw pistons + TMJ actuators
    const tmjBarrel = sdCylinderX(ax, y, z, 0.590, -0.36, -0.08, 0.068, 0.068, 0.014);
    const pistOuter = sdCapsule(ax, y, z, 0.625, -0.18, -0.02, 0.545, -0.56, 0.09, 0.040, 0.038);
    const pistRod = sdCapsule(ax, y, z, 0.545, -0.54, 0.09, 0.485, -0.92, 0.23, 0.024, 0.024);
    const mechJaw = Math.min(tmjBarrel, pistOuter);
    if (mechJaw < best) { best = mechJaw; m = M_DARK_METAL; }
    if (pistRod < best) { best = pistRod; m = M_CHROME; }

    // 7) Blazing Pinpoint Eye Cores & Temple Lens
    for (let k = 0; k < EMITTERS_LOCAL.length; k++) {
      const e = EMITTERS_LOCAL[k];
      const g = Math.hypot(x - e[0], y - e[1], z - e[2]) - e[3];
      if (g < best) { best = g; m = M_EMISSIVE; }
    }
  } else {
    best = headBound;
  }

  // 8) Articulated Cervical Spine (C1..C7 machined vertebrae descending cleanly INTO floor grid)
  const spineBound = Math.hypot(x, y + 1.50, z + 0.64) - 1.16;
  if (spineBound < best) {
    const tRaw = (-0.66 - y) / 1.66;
    const idx = Math.max(0, Math.min(7, Math.round(tRaw * 7)));
    const tf = idx / 7;
    const vy = -0.66 - tf * 1.66;
    const vz = -0.38 - tf * 0.42 - 0.07 * sin(tf * PI);
    const vBody = sdCylinderY(x, y, z, 0, vy, vz, 0.064, 0.132 - 0.010 * tf, 0.020);
    const vWings = sdRoundBox(x, y, z, 0, vy, vz - 0.04, 0.200 - 0.012 * tf, 0.032, 0.048, 0.014);
    const vert = Math.min(vBody, vWings);
    if (vert < best) { best = vert; m = M_DARK_METAL; }
    const spineCore = sdCapsule(x, y, z, 0, -0.60, -0.36, 0, -2.42, -0.84, 0.056, 0.052);
    if (spineCore < best) { best = spineCore; m = M_CHROME; }
  }

  // 9) Six Graceful Curved Bezier Conduit Cables with Machined Collars
  for (let ci = 0; ci < CABLES.length; ci++) {
    const bundle = CABLES[ci];
    const bDist = Math.hypot(x - bundle.cx, y - bundle.cy, z - bundle.cz) - bundle.boundR;
    if (bDist >= best) continue;
    const segs = bundle.segs;
    for (let si = 0; si < segs.length; si++) {
      const s = segs[si];
      const c = sdCapsule(x, y, z, s.ax, s.ay, s.az, s.bx, s.by, s.bz, s.ra, s.rb);
      if (c < best) { best = c; m = M_DARK_METAL; }
      if (s.hasCollar) {
        const col = Math.hypot(x - s.mx, y - s.my, z - s.mz) - s.ra * 1.44;
        if (col < best) { best = col; m = M_CHROME; }
      }
    }
  }

  hitMat = m;
  return best;
}

function evalScene(x: number, y: number, z: number): number {
  const dx = x - SC[0];
  const dy = y - SC[1];
  const dz = z - SC[2];

  const lx = SR[0] * dx + SR[3] * dy + SR[6] * dz;
  const ly = SR[1] * dx + SR[4] * dy + SR[7] * dz;
  const lz = SR[2] * dx + SR[5] * dy + SR[8] * dz;

  let d = evalSkullLocal(lx, ly, lz);
  let m = hitMat;

  // Three layered 3D orbital telemetry rings swirling genuinely AROUND the skull in 3D space!
  const rCenter = Math.hypot(dx, dy + 0.12, dz);
  if (rCenter > 1.05 && rCenter < 2.02) {
    // Ring 1: Primary bevelled gimbal ring (R = 1.42) wrapping IN FRONT of lower jaw & BEHIND crown,
    // featuring 4 machined vernier clamp blocks!
    const dy1 = dy + 0.18;
    const ix = R1[0] * dx + R1[3] * dy1 + R1[6] * dz;
    const iy = R1[1] * dx + R1[4] * dy1 + R1[7] * dz;
    const iz = R1[2] * dx + R1[5] * dy1 + R1[8] * dz;
    const ir = Math.hypot(ix, iz);
    const q1x = Math.abs(ir - 1.42) - 0.032;
    const q1y = Math.abs(iy) - 0.018;
    let ring1 = Math.hypot(Math.max(q1x, 0), Math.max(q1y, 0)) + Math.min(Math.max(q1x, q1y), 0) - 0.010;
    const a1 = atan2(iz, ix);
    const qCard = Math.abs((a1 / (PI * 0.5) - Math.round(a1 / (PI * 0.5))) * 1.42 * (PI * 0.5));
    const clamp1 = sdRoundBox(ir - 1.42, iy, qCard, 0, 0, 0, 0.058, 0.038, 0.068, 0.009);
    ring1 = Math.min(ring1, clamp1);
    if (ring1 < d) { d = ring1; m = M_RING; }

    // Ring 2: Counter-tilted outer segmented calibration ring (R = 1.66, 30 crisp orbital dashes!)
    const dy2 = dy + 0.04;
    const ox = R2[0] * dx + R2[3] * dy2 + R2[6] * dz;
    const oy = R2[1] * dx + R2[4] * dy2 + R2[7] * dz;
    const oz = R2[2] * dx + R2[5] * dy2 + R2[8] * dz;
    const or = Math.hypot(ox, oz);
    const q2x = Math.abs(or - 1.66) - 0.024;
    const q2y = Math.abs(oy) - 0.015;
    let ring2 = Math.hypot(Math.max(q2x, 0), Math.max(q2y, 0)) + Math.min(Math.max(q2x, q2y), 0) - 0.008;
    const a2 = atan2(oz, ox);
    const segPhase = (a2 / TAU) * 30.0;
    ring2 = Math.max(ring2, (Math.abs(segPhase - Math.floor(segPhase) - 0.5) - 0.27) * 0.34);
    if (ring2 < d) { d = ring2; m = M_RING; }

    // Ring 3: Sleek inner partial orbital slipstream ribbon (R = 1.26, open 160-deg sweeping kinetic arc!)
    const gx = R3[0] * dx + R3[3] * dy + R3[6] * dz;
    const gy = R3[1] * dx + R3[4] * dy + R3[7] * dz;
    const gz = R3[2] * dx + R3[5] * dy + R3[8] * dz;
    const gr = Math.hypot(gx, gz);
    let ring3 = Math.hypot(gr - 1.26, gy) - 0.020;
    // Open sweeping arc wrapping cleanly around the right side & back without crowding the face!
    const a3 = atan2(gz, gx);
    const arcGap = Math.max(a3 - 1.35, -1.65 - a3) * 0.45;
    ring3 = Math.max(ring3, arcGap);
    if (ring3 < d) { d = ring3; m = M_CHROME; }

    // 4 Orbiting Micro-Telemetry Relay Beacons riding directly on the 3D orbital rings!
    for (let k = 0; k < ORBIT_NODES.length; k++) {
      const n = ORBIT_NODES[k];
      const nd = Math.hypot(x - n[0], y - n[1], z - n[2]) - 0.056;
      if (nd < d) { d = nd; m = M_EMISSIVE; }
    }
  }

  hitMat = m;
  return d;
}

function calcNormal(x: number, y: number, z: number): V3 {
  const e = 0.0016;
  const k1 = evalScene(x + e, y - e, z - e);
  const k2 = evalScene(x - e, y - e, z + e);
  const k3 = evalScene(x - e, y + e, z - e);
  const k4 = evalScene(x + e, y + e, z + e);
  return unit3(k1 - k2 - k3 + k4, -k1 - k2 + k3 + k4, -k1 + k2 - k3 + k4);
}

function calcShadow(ox: number, oy: number, oz: number, lx: number, ly: number, lz: number): number {
  let res = 1.0;
  let t = 0.032;
  for (let i = 0; i < 32 && t < 5.8; i++) {
    const h = evalScene(ox + lx * t, oy + ly * t, oz + lz * t);
    if (h < 0.0012) return 0.0;
    res = Math.min(res, (10.0 * h) / t);
    t += Math.min(Math.max(h, 0.022), 0.38);
  }
  return cl01(res);
}

function calcAO(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  let ao = 0.0;
  for (let a = 1; a <= 4; a++) {
    const h = a * 0.062;
    ao += (h - evalScene(px + nx * h, py + ny * h, pz + nz * h)) / (a * a);
  }
  return cl01(1.0 - 2.30 * ao);
}

// Dramatic raking 3-point lighting: high-left key + crisp cobalt-azure right-rear rim + subtle under-bounce!
const L_KEY = unit3(-0.60, 0.68, 0.54);
const L_RIM = unit3(0.78, 0.28, -0.56);
const L_FILL = unit3(0.28, -0.45, 0.72);

// ============================================================================
// 3. SHARED 3D RAY EVALUATION (POWERS PASS PEEL + FULL SOBEL G-BUFFER)
// ============================================================================
interface RaySample {
  hit: boolean;
  mat: number;
  t: number;
  lum: number;
  coolBias: number;
  emissive: number;
  invZ: number;
  nx: number;
  ny: number;
  nz: number;
  sobelId: number;
  baseR: number;
  baseG: number;
  baseB: number;
  clayLum: number;
}

const RO: V3 = [0.0, 0.28, 5.16];
const CAM_FW = unit3(0.08 - RO[0], -0.15 - RO[1], 0.0 - RO[2]);
const CAM_RT = unit3(-CAM_FW[2], 0, CAM_FW[0]);
const CAM_UP: V3 = [
  CAM_RT[1] * CAM_FW[2] - CAM_RT[2] * CAM_FW[1],
  CAM_RT[2] * CAM_FW[0] - CAM_RT[0] * CAM_FW[2],
  CAM_RT[0] * CAM_FW[1] - CAM_RT[1] * CAM_FW[0],
];
const CAM_FOCAL = 3.12;

function evalFloorGrid(x: number, z: number, t: number, subBass: number): { line: number; ringLine: number } {
  const spacing = 0.80;
  const gx = Math.abs(x / spacing - Math.round(x / spacing)) * spacing;
  const gz = Math.abs(z / spacing - Math.round(z / spacing)) * spacing;
  const w = 0.032 + 0.011 * t;
  const gridLine = Math.max(cl01(1 - gx / w), cl01(1 - gz / w));

  const rad = Math.hypot(x - SC[0], z + 0.20);
  const wR = 0.034 + 0.009 * t;
  const c1 = cl01(1 - Math.abs(rad - 1.45) / wR);
  const pulse = subBass > 0.01 ? cl01(1 - Math.abs(rad - (1.45 + 0.72 * subBass)) / (wR * 1.4)) * subBass * 0.65 : 0;
  const ringLine = Math.max(c1, pulse);
  return { line: Math.max(gridLine, ringLine), ringLine };
}

function traceRay(
  rx: number, ry: number,
  out: RaySample,
  wantBaseTone: boolean,
  wantClay: boolean,
  subBass: number,
  transient: number,
): void {
  const u = (2 * rx - REF_W) / REF_H;
  const v = -(2 * ry - REF_H) / REF_H;
  const dx = CAM_FW[0] * CAM_FOCAL + CAM_RT[0] * u + CAM_UP[0] * v;
  const dy = CAM_FW[1] * CAM_FOCAL + CAM_RT[1] * u + CAM_UP[1] * v;
  const dz = CAM_FW[2] * CAM_FOCAL + CAM_RT[2] * u + CAM_UP[2] * v;
  const invLen = 1 / Math.hypot(dx, dy, dz);
  const rdx = dx * invLen, rdy = dy * invLen, rdz = dz * invLen;

  const ocx = RO[0] - 0.18, ocy = RO[1] + 0.22, ocz = RO[2] + 0.12;
  const bDot = ocx * rdx + ocy * rdy + ocz * rdz;
  const cVal = ocx * ocx + ocy * ocy + ocz * ocz - 2.75 * 2.75;
  const disc = bDot * bDot - cVal;

  let t = 0;
  let hit = false;
  let m = M_VOID;

  if (disc > 0) {
    const sqD = Math.sqrt(disc);
    const tMin = Math.max(0.2, -bDot - sqD);
    const tMax = Math.min(12.0, -bDot + sqD);
    t = tMin;
    for (let s = 0; s < 120 && t < tMax; s++) {
      const d = evalScene(RO[0] + rdx * t, RO[1] + rdy * t, RO[2] + rdz * t);
      if (d < 0.0012 * t) {
        hit = true;
        m = hitMat;
        break;
      }
      t += d * 0.86;
    }
  }

  const tf = rdy < -0.003 ? (FLOOR_Y - RO[1]) / rdy : 1e9;
  let lum = 0;
  let coolBias = 0;
  let emissive = 0;

  if (hit && t < tf) {
    const px = RO[0] + rdx * t, py = RO[1] + rdy * t, pz = RO[2] + rdz * t;
    const N = calcNormal(px, py, pz);
    const nx = N[0], ny = N[1], nz = N[2];
    const ndlRaw = dot3(nx, ny, nz, L_KEY[0], L_KEY[1], L_KEY[2]);
    const ndl = Math.max(0, ndlRaw);
    const sh = ndl > 0.01 ? calcShadow(px + nx * 0.011, py + ny * 0.011, pz + nz * 0.011, L_KEY[0], L_KEY[1], L_KEY[2]) : 0.0;
    const ao = calcAO(px, py, pz, nx, ny, nz);
    const ndv = Math.max(0, -(nx * rdx + ny * rdy + nz * rdz));
    const fres = powPos(1 - ndv, 2.8);
    const hx = L_KEY[0] - rdx, hy = L_KEY[1] - rdy, hz = L_KEY[2] - rdz;
    const hLen = Math.hypot(hx, hy, hz) || 1;
    const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
    const rim = Math.max(0, dot3(nx, ny, nz, L_RIM[0], L_RIM[1], L_RIM[2]));
    const fill = Math.max(0, dot3(nx, ny, nz, L_FILL[0], L_FILL[1], L_FILL[2]));

    if (m === M_EMISSIVE) {
      lum = 1.75 + 0.30 * transient;
      emissive = 1.0;
    } else if (m === M_SEAM) {
      lum = (0.02 + 0.16 * ndl * sh + 0.22 * rim * rim) * ao;
      coolBias = 0.60;
    } else if (m === M_DARK_METAL) {
      lum = (0.025 + 0.32 * ndl * sh + 0.88 * powPos(ndh, 48) * sh + 0.56 * rim * rim + 0.20 * fres) * ao;
      coolBias = cl01(0.45 + 0.52 * rim);
    } else if (m === M_CHROME) {
      lum = (0.08 + 0.48 * ndl * sh + 1.02 * powPos(ndh, 34) * sh + 0.62 * rim * rim + 0.28 * fres) * (0.45 + 0.55 * ao);
      coolBias = cl01(0.22 + 0.45 * rim);
    } else if (m === M_RING) {
      // Strong 3D depth parallax shading: near foreground arcs blaze bright electric cyan-white,
      // far back arcs passing behind the skull drop smoothly into deep sapphire-azure!
      const depthBright = sstep(6.6, 3.5, t);
      lum = (0.34 + 0.40 * ndl + 0.54 * powPos(ndh, 24) + 0.22 * fres + 0.14 * subBass) * (0.42 + 0.58 * depthBright);
      coolBias = cl01(0.14 + 0.78 * (1 - depthBright));
    } else {
      // M_BONE: silky, rich sculptural chiaroscuro across ALL 10 tonal tiers!
      const ndlWrap = cl01((ndlRaw + 0.10) / 1.10);
      const floorBounce = Math.max(0, -ny) * 0.10;
      lum = (0.02 + 0.74 * ndlWrap * (0.12 + 0.88 * sh) + 0.50 * powPos(ndh, 24) * sh + 0.50 * powPos(rim, 2.2) + 0.10 * fres + floorBounce + 0.05 * fill) * ao * ao;
      coolBias = cl01(powPos(rim, 1.25) * (1 - ndl * sh * 0.85) * 1.02 + floorBounce * 2.5);
    }

    out.hit = true;
    out.mat = m;
    out.t = t;
    out.invZ = 1 / t;
    out.nx = nx;
    out.ny = ny;
    out.nz = nz;
    out.sobelId = m === M_SEAM ? 1.6 : m;

    if (wantBaseTone) {
      if (m === M_EMISSIVE) {
        out.baseR = 0.92; out.baseG = 1.0; out.baseB = 1.0;
      } else if (m === M_RING) {
        out.baseR = 0.22; out.baseG = 0.78; out.baseB = 0.90;
      } else if (m === M_CHROME) {
        out.baseR = 0.56; out.baseG = 0.72; out.baseB = 0.80;
      } else if (m === M_DARK_METAL) {
        out.baseR = 0.14; out.baseG = 0.23; out.baseB = 0.31;
      } else if (m === M_SEAM) {
        out.baseR = 0.07; out.baseG = 0.13; out.baseB = 0.19;
      } else {
        out.baseR = 0.72; out.baseG = 0.81; out.baseB = 0.86;
      }
    }
    if (wantClay) {
      const matAlb = m === M_EMISSIVE ? 1.0 : m === M_BONE ? 0.88 : m === M_CHROME ? 0.78 : m === M_RING ? 0.80 : m === M_SEAM ? 0.24 : 0.44;
      const keyClay = ndl * (0.20 + 0.80 * sh);
      const specClay = powPos(ndh, 24) * 0.22 * sh;
      out.clayLum = m === M_EMISSIVE
        ? 0.98
        : cl01((matAlb * (0.09 + 0.80 * keyClay + 0.16 * fill) + 0.22 * fres * rim + specClay) * (0.40 + 0.60 * ao));
    }
  } else if (tf < 18.0) {
    t = tf;
    const fx = RO[0] + rdx * t;
    const fz = RO[2] + rdz * t;
    const { line, ringLine } = evalFloorGrid(fx, fz, t, subBass);
    const sh = calcShadow(fx, FLOOR_Y + 0.015, fz, L_KEY[0], L_KEY[1], L_KEY[2]);
    const fade = exp(-0.19 * Math.max(t - 4.0, 0)) * sstep(17.5, 9.5, t);
    lum = (0.64 * line + 0.20 * ringLine) * (0.30 + 0.70 * sh) * fade;
    coolBias = cl01(0.46 + 0.44 * (1 - fade));

    out.hit = true;
    out.mat = M_FLOOR;
    out.t = t;
    out.invZ = 1 / t;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.sobelId = 6.0 + 4.8 * line * fade;

    if (wantBaseTone) {
      const gAmt = line * fade;
      out.baseR = mix(COL_BG[0] / 255, 0.14, gAmt);
      out.baseG = mix(COL_BG[1] / 255, 0.48, gAmt);
      out.baseB = mix(COL_BG[2] / 255, 0.60, gAmt);
    }
    if (wantClay) {
      out.clayLum = cl01(mix(0.05, 0.28, line * fade) * (0.42 + 0.58 * sh));
    }
  } else {
    t = 18.0;
    out.hit = false;
    out.mat = M_VOID;
    out.t = t;
    out.invZ = 1 / 42;
    out.nx = 0;
    out.ny = 0;
    out.nz = 1;
    out.sobelId = 0;
    if (wantBaseTone) {
      out.baseR = COL_BG[0] / 255;
      out.baseG = COL_BG[1] / 255;
      out.baseB = COL_BG[2] / 255;
    }
    if (wantClay) {
      out.clayLum = 0.04;
    }
  }

  // Analytic eye-core, temple reticle & orbital relay beacon glow along ray segment
  for (let k = 0; k < EMITTERS_WORLD.length; k++) {
    const E = EMITTERS_WORLD[k];
    const tc = cl((E[0] - RO[0]) * rdx + (E[1] - RO[1]) * rdy + (E[2] - RO[2]) * rdz, 0, t);
    const dd = sq(RO[0] + rdx * tc - E[0]) + sq(RO[1] + rdy * tc - E[1]) + sq(RO[2] + rdz * tc - E[2]);
    const isOrbNode = k >= EMITTERS_LOCAL.length;
    const g = ((isOrbNode ? 0.46 : 0.72) + 0.22 * transient) * exp(-dd * (isOrbNode ? 220.0 : 145.0));
    lum += g;
    if (m === M_EMISSIVE) emissive = 1.0;
    else emissive = Math.max(emissive, g * 0.45);
  }

  out.lum = lum;
  out.coolBias = cl01(coolBias);
  out.emissive = cl01(emissive);
}

// ============================================================================
// 4. GLASS-BOX PASS PEELS (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number, H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const out = new Uint8Array(W * H * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  const invZ = isGeom ? new Float32Array(W * H) : null;
  const clay = isGeom ? new Float32Array(W * H) : null;
  const mId = isGeom ? new Float32Array(W * H) : null;
  const gNx = isGeom ? new Float32Array(W * H) : null;
  const gNy = isGeom ? new Float32Array(W * H) : null;
  const gNz = isGeom ? new Float32Array(W * H) : null;

  const sample: RaySample = {
    hit: false, mat: 0, t: 0, lum: 0, coolBias: 0, emissive: 0, invZ: 0,
    nx: 0, ny: 0, nz: 1, sobelId: 0, baseR: 0, baseG: 0, baseB: 0, clayLum: 0,
  };

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      traceRay(rx, ry, sample, isBase, isGeom, subBass, transient);
      const idx = py * W + px;
      const o4 = idx * 4;

      if (isBase) {
        out[o4] = cl(Math.round(sample.baseR * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(sample.baseG * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(sample.baseB * 255), 0, 255);
        out[o4 + 3] = 255;
      } else if (isNorm) {
        if (!sample.hit) {
          out[o4] = 10; out[o4 + 1] = 14; out[o4 + 2] = 26; out[o4 + 3] = 255;
        } else {
          const shMod = sample.mat === M_FLOOR ? 0.50 + 0.45 * cl01(sample.lum * 2.2) : 0.62 + 0.38 * cl01(sample.lum);
          out[o4] = cl(Math.round((sample.nx * 0.5 + 0.5) * shMod * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((sample.ny * 0.5 + 0.5) * shMod * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((sample.nz * 0.5 + 0.5) * shMod * 255), 0, 255);
          out[o4 + 3] = 255;
        }
      } else if (isGeom) {
        invZ![idx] = sample.invZ;
        clay![idx] = sample.clayLum;
        mId![idx] = sample.sobelId;
        gNx![idx] = sample.nx;
        gNy![idx] = sample.ny;
        gNz![idx] = sample.nz;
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
        acc(invZ!, 15.0);
        acc(gNx!, 0.45);
        acc(gNy!, 0.45);
        acc(gNz!, 0.45);
        acc(mId!, 0.55);
        const edge = sstep(1.25, 3.10, Math.sqrt(sxx + syy));
        const c = clay![idx];
        const o4 = idx * 4;
        const baseR = mix(10, 228, c);
        const baseG = mix(13, 236, c);
        const baseB = mix(19, 242, c);
        out[o4] = cl(Math.round(mix(baseR, COL_CYAN[0], edge * 0.56)), 0, 255);
        out[o4 + 1] = cl(Math.round(mix(baseG, COL_CYAN[1], edge * 0.56)), 0, 255);
        out[o4 + 2] = cl(Math.round(mix(baseB, COL_CYAN[2], edge * 0.56)), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  return out;
}

// ============================================================================
// 5. FULL 4-PASS FINE-GRAIN 96x60 EDGE-DIRECTED SOBEL ASCII + CRT GLARE
// ============================================================================
function renderC11(W = REF_W, H = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const view = showcaseView(W, H, opts, REF_W, REF_H);

  const rxMin = view.ox;
  const rxMax = view.ox + W * view.s;
  const ryMin = view.oy;
  const ryMax = view.oy + H * view.s;

  const colMin = Math.floor(rxMin / REF_CW);
  const colMax = Math.ceil(rxMax / REF_CW);
  const rowMin = Math.floor(ryMin / REF_CH);
  const rowMax = Math.ceil(ryMax / REF_CH);
  const cols = Math.max(1, colMax - colMin);
  const rows = Math.max(1, rowMax - rowMin);

  const gw = cols * SUB_X;
  const gh = rows * SUB_Y;
  const gn = gw * gh;

  const lumBuf = new Float32Array(gn);
  const coolBuf = new Float32Array(gn);
  const invBuf = new Float32Array(gn);
  const nxBuf = new Float32Array(gn);
  const nyBuf = new Float32Array(gn);
  const nzBuf = new Float32Array(gn);
  const idBuf = new Float32Array(gn);
  const matBuf = new Uint8Array(gn);

  const sample: RaySample = {
    hit: false, mat: 0, t: 0, lum: 0, coolBias: 0, emissive: 0, invZ: 0,
    nx: 0, ny: 0, nz: 1, sobelId: 0, baseR: 0, baseG: 0, baseB: 0, clayLum: 0,
  };

  // PASS 1: Raymarch 3D SDF G-buffer at 96x60 cell-aligned sub-resolution (exact 480x360 in 4:3!)
  const stepRx = REF_CW / SUB_X;
  const stepRy = REF_CH / SUB_Y;
  const startRx = colMin * REF_CW;
  const startRy = rowMin * REF_CH;

  for (let gy = 0; gy < gh; gy++) {
    const ry = startRy + (gy + 0.5) * stepRy;
    const rowOff = gy * gw;
    for (let gx = 0; gx < gw; gx++) {
      const rx = startRx + (gx + 0.5) * stepRx;
      traceRay(rx, ry, sample, false, false, subBass, transient);
      const i = rowOff + gx;
      lumBuf[i] = sample.lum;
      coolBuf[i] = sample.coolBias;
      invBuf[i] = sample.invZ;
      nxBuf[i] = sample.nx;
      nyBuf[i] = sample.ny;
      nzBuf[i] = sample.nz;
      idBuf[i] = sample.sobelId;
      matBuf[i] = sample.mat;
    }
  }

  // PASS 2: Multi-Channel Sobel Structure Tensor over depth, normals, material ID & luma
  // Balanced weights so true silhouettes, orbital rings, cables & grid rails snap to '|' '-' '/' '\'
  // while smooth sculpted skull planes flow continuously through tonal shading!
  const edgeMag = new Float32Array(gn);
  const edgeCoh = new Float32Array(gn);
  const edgeBin = new Int8Array(gn);

  const chans: readonly [Float32Array, number][] = [
    [invBuf, 15.5],
    [nxBuf, 0.36],
    [nyBuf, 0.36],
    [nzBuf, 0.36],
    [idBuf, 0.58],
    [lumBuf, 0.60],
  ];

  for (let y = 0; y < gh; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < gh - 1 ? y + 1 : gh - 1;
    const rM = ym * gw;
    const r0 = y * gw;
    const rP = yp * gw;
    for (let x = 0; x < gw; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < gw - 1 ? x + 1 : gw - 1;
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (let ci = 0; ci < chans.length; ci++) {
        const c = chans[ci][0];
        const wgt = chans[ci][1];
        const gx = (c[rM + xp] + 2 * c[r0 + xp] + c[rP + xp] - c[rM + xm] - 2 * c[r0 + xm] - c[rP + xm]) * wgt;
        const gy = (c[rP + xm] + 2 * c[rP + x] + c[rP + xp] - c[rM + xm] - 2 * c[rM + x] - c[rM + xp]) * wgt;
        sxx += gx * gx;
        syy += gy * gy;
        sxy += gx * gy;
      }
      const tr = sxx + syy;
      const diff = sxx - syy;
      const disc = Math.sqrt(diff * diff + 4 * sxy * sxy);
      const l1 = 0.5 * (tr + disc);
      const l2 = Math.max(0, 0.5 * (tr - disc));
      const i = r0 + x;
      edgeMag[i] = Math.sqrt(l1);
      edgeCoh[i] = l1 > 1e-6 ? (l1 - l2) / (l1 + l2 + 1e-6) : 0;

      const phi = 0.5 * atan2(2 * sxy, diff);
      const a = Math.abs(phi);
      edgeBin[i] = a < PI / 8 ? 0 : a > (3 * PI) / 8 ? 1 : phi > 0 ? 2 : 3;
    }
  }

  // PASS 3: Weighted Per-Cell Orientation Voting ('|', '-', '/', '\') + Silky 10-Step Tonal Ramp
  const nCells = cols * rows;
  const cellGlyph: string[] = new Array(nCells);
  const cellTone = new Float32Array(nCells);
  const cellCool = new Float32Array(nCells);
  const cellKind = new Uint8Array(nCells); // 0=fill, 1=edge, 2=emissive, 3=hud_muted, 4=hud_bright
  const cellOcc = new Uint8Array(nCells);

  const T_EDGE = 1.62;
  const MIN_VOTES = 10; // out of 30 sub-samples per 5x6 cell
  let edgeCells = 0;

  for (let cy = 0; cy < rows; cy++) {
    const gy0 = cy * SUB_Y;
    for (let cx = 0; cx < cols; cx++) {
      const gx0 = cx * SUB_X;
      let v0 = 0, v1 = 0, v2 = 0, v3 = 0;
      let edgeHits = 0;
      let sumLum = 0;
      let peakLum = 0;
      let sumCool = 0;
      let emHits = 0;
      let subjectHits = 0;
      let floorHits = 0;

      for (let sy = 0; sy < SUB_Y; sy++) {
        const ro = (gy0 + sy) * gw + gx0;
        for (let sx = 0; sx < SUB_X; sx++) {
          const i = ro + sx;
          const L = lumBuf[i];
          const M = matBuf[i];
          sumLum += L;
          sumCool += coolBuf[i];
          if (L > peakLum) peakLum = L;
          if (M === M_EMISSIVE) emHits++;
          if (M > M_VOID && M < M_FLOOR) subjectHits++;
          else if (M === M_FLOOR && L > 0.03) floorHits++;

          const mag = edgeMag[i];
          if (mag > T_EDGE) {
            edgeHits++;
            const w = 0.40 + 0.60 * edgeCoh[i];
            const b = edgeBin[i];
            if (b === 0) v0 += w;
            else if (b === 1) v1 += w;
            else if (b === 2) v2 += w;
            else v3 += w;
          }
        }
      }

      const c = cy * cols + cx;
      const avgLum = sumLum / (SUB_X * SUB_Y);
      const avgCool = sumCool / (SUB_X * SUB_Y);
      const isFloorOnly = subjectHits === 0 && floorHits > 0;
      if (subjectHits > 2) cellOcc[c] = 1;
      cellCool[c] = avgCool;

      if (emHits >= 5) {
        cellGlyph[c] = emHits >= 12 ? '@' : '#';
        cellKind[c] = 2;
        cellTone[c] = cl01(0.94 + 0.06 * transient);
        cellCool[c] = 0;
      } else if (edgeHits >= MIN_VOTES && peakLum > 0.04) {
        let bestBin = 0;
        let bestVal = v0;
        if (v1 > bestVal) { bestVal = v1; bestBin = 1; }
        if (v2 > bestVal) { bestVal = v2; bestBin = 2; }
        if (v3 > bestVal) { bestVal = v3; bestBin = 3; }

        cellGlyph[c] = EDGE_DIRS[bestBin];
        cellKind[c] = 1;
        edgeCells++;

        if (isFloorOnly) {
          cellTone[c] = cl01(0.30 + 0.42 * cl01(peakLum * 1.35));
        } else {
          const edgeL = mix(avgLum, peakLum, 0.72);
          cellTone[c] = cl01(0.36 + 0.64 * powPos(cl01(edgeL * 1.24), 0.84) + 0.06 * transient);
        }
      } else {
        cellKind[c] = 0;
        if (avgLum < 0.030 || (isFloorOnly && avgLum < 0.14)) {
          cellGlyph[c] = ' ';
          cellTone[c] = 0;
        } else {
          const mapped = powPos(cl01(avgLum * 1.48), 0.74);
          const rIdx = cl(Math.floor(mapped * RAMP.length), 1, RAMP.length - 1);
          cellGlyph[c] = RAMP[rIdx];
          cellTone[c] = isFloorOnly
            ? cl01(0.24 + 0.34 * mapped)
            : cl01(0.22 + 0.78 * mapped);
        }
      }
    }
  }

  // PASS 3B: Sleek Zero-Collision 96x60 Terminal Telemetry HUD
  if (showHud && cols >= 42 && rows >= 20) {
    for (let cx = 0; cx < cols; cx++) {
      cellGlyph[cx] = ' '; cellKind[cx] = 0; cellTone[cx] = 0;
      const b = (rows - 1) * cols + cx;
      cellGlyph[b] = ' '; cellKind[b] = 0; cellTone[b] = 0;
    }

    const putHud = (cx: number, cy: number, s: string, force: boolean): void => {
      if (cy < 0 || cy >= rows) return;
      for (let k = 0; k < s.length; k++) {
        const xx = cx + k;
        if (xx < 0 || xx >= cols) continue;
        const c = cy * cols + xx;
        if (force || (!cellOcc[c] && cellKind[c] === 0 && cellTone[c] < 0.24)) {
          cellGlyph[c] = s[k];
          cellKind[c] = force ? 4 : 3;
          cellTone[c] = force ? 0.76 : 0.34;
          cellCool[c] = force ? 0.0 : 0.60;
        }
      }
    };

    const rng = new Xoshiro128(0xc11);
    for (let cy = 2; cy < rows - 2; cy++) {
      putHud(1, cy, rng.nextInt(65536).toString(16).toUpperCase().padStart(4, '0'), false);
    }
    for (let cy = 2; cy < rows - 2; cy++) {
      putHud(cols - 2, cy, rng.nextFloat() < 0.5 ? '|' : ':', false);
    }

    putHud(1, 0, '> C11 SOBEL ASCII // OSSUARY DAEMON ONLINE_', true);
    if (cols >= 74) {
      const rTop = '[TENSOR 4-DIR]';
      putHud(cols - 1 - rTop.length, 0, rTop, true);
    }

    const pct = cl01((edgeCells / Math.max(1, nCells)) * 2.5);
    const fillBars = cl(Math.round(pct * 12), 1, 12);
    const barStr = `${'#'.repeat(fillBars)}${'-'.repeat(12 - fillBars)}`;
    putHud(1, rows - 1, `YAW 324 PIT 006 EDGE ${String(edgeCells).padStart(4, '0')} [${barStr}]`, true);
    if (cols >= 74) {
      const rBot = '0-AI DET';
      putHud(cols - 1 - rBot.length, rows - 1, rBot, true);
    }
  }

  // PASS 4: Fine 4x5 Terminal Rasterization + Authentic Two-Scale CRT Phosphor Glare
  const nPx = W * H;
  const baseR = new Float32Array(nPx);
  const baseG = new Float32Array(nPx);
  const baseB = new Float32Array(nPx);
  const litMask = new Uint8Array(nPx);
  const bloomR = new Float32Array(nPx);
  const bloomG = new Float32Array(nPx);
  const bloomB = new Float32Array(nPx);
  const wideR = new Float32Array(nPx);
  const wideG = new Float32Array(nPx);
  const wideB = new Float32Array(nPx);
  const colTmp = new Float32Array(3);

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const fRow = ry / REF_CH;
    const rowIdx = Math.floor(fRow) - rowMin;
    const localY = Math.floor((fRow - Math.floor(fRow)) * REF_CH);
    const pRow = py * W;

    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const fCol = rx / REF_CW;
      const colIdx = Math.floor(fCol) - colMin;
      const localX = Math.floor((fCol - Math.floor(fCol)) * REF_CW);
      const idx = pRow + px;

      if (rowIdx < 0 || rowIdx >= rows || colIdx < 0 || colIdx >= cols) {
        baseR[idx] = COL_BG[0];
        baseG[idx] = COL_BG[1];
        baseB[idx] = COL_BG[2];
        continue;
      }

      const c = rowIdx * cols + colIdx;
      const ch = cellGlyph[c];
      if (ch === ' ') {
        baseR[idx] = COL_BG[0];
        baseG[idx] = COL_BG[1];
        baseB[idx] = COL_BG[2];
        continue;
      }

      const bitsStr = FONT[ch] ?? FONT[' '];
      const hitCenter =
        localX >= 0 && localX < 4 && localY >= 0 && localY < 5 &&
        (parseInt(bitsStr[localY], 16) & (8 >> localX)) !== 0;

      if (hitCenter) {
        litMask[idx] = 1;
        const kind = cellKind[c];
        const tone = cellTone[c];
        sampleDynamicPhosphor(tone, cellCool[c], colTmp, 0);
        baseR[idx] = colTmp[0];
        baseG[idx] = colTmp[1];
        baseB[idx] = colTmp[2];

        // Rich CRT phosphor glare: fuses dense lit glyphs into silky shaded 3D form!
        const emGain =
          kind === 2 ? 2.25 :
          kind === 1 ? 0.96 * sstep(0.20, 0.92, tone) :
          kind === 4 ? 0.62 :
          kind === 3 ? 0.24 :
          1.10 * sstep(0.18, 0.90, tone);
        bloomR[idx] = (colTmp[0] - COL_BG[0]) * emGain;
        bloomG[idx] = (colTmp[1] - COL_BG[1]) * emGain;
        bloomB[idx] = (colTmp[2] - COL_BG[2]) * emGain;

        const wGain =
          kind === 2 ? 2.50 :
          kind === 1 ? 0.70 * sstep(0.45, 0.95, tone) :
          0.80 * sstep(0.46, 0.94, tone);
        if (wGain > 0.002) {
          wideR[idx] = (colTmp[0] - COL_BG[0]) * wGain;
          wideG[idx] = (colTmp[1] - COL_BG[1]) * wGain;
          wideB[idx] = (colTmp[2] - COL_BG[2]) * wGain;
        }
      } else {
        baseR[idx] = COL_BG[0];
        baseG[idx] = COL_BG[1];
        baseB[idx] = COL_BG[2];
      }
    }
  }

  // O(N) separable two-scale CRT phosphor glare (tight tube halation + wide glass glow)
  const tmpBuf = new Float32Array(nPx);
  const blurChannel = (buf: Float32Array, rad: number, passes: number): void => {
    const r = Math.max(1, rad);
    const inv = 1 / (2 * r + 1);
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < H; y++) {
        const ro = y * W;
        let sum = buf[ro] * (r + 1);
        for (let k = 1; k <= r; k++) sum += buf[ro + Math.min(W - 1, k)];
        for (let x = 0; x < W; x++) {
          tmpBuf[ro + x] = sum * inv;
          const addX = Math.min(W - 1, x + r + 1);
          const subX = Math.max(0, x - r);
          sum += buf[ro + addX] - buf[ro + subX];
        }
      }
      for (let x = 0; x < W; x++) {
        let sum = tmpBuf[x] * (r + 1);
        for (let k = 1; k <= r; k++) sum += tmpBuf[Math.min(H - 1, k) * W + x];
        for (let y = 0; y < H; y++) {
          buf[y * W + x] = sum * inv;
          const addY = Math.min(H - 1, y + r + 1);
          const subY = Math.max(0, y - r);
          sum += tmpBuf[addY * W + x] - tmpBuf[subY * W + x];
        }
      }
    }
  };

  const radTight = Math.max(2, Math.round(3.8 / Math.max(0.45, view.s)));
  const radWide = Math.max(5, Math.round(10.5 / Math.max(0.45, view.s)));
  blurChannel(bloomR, radTight, 2);
  blurChannel(bloomG, radTight, 2);
  blurChannel(bloomB, radTight, 2);
  blurChannel(wideR, radWide, 2);
  blurChannel(wideG, radWide, 2);
  blurChannel(wideB, radWide, 2);

  // Final CRT phosphor composite: silky fine-grain 96x60 ASCII + lush two-scale CRT glass glare!
  const out = new Uint8Array(nPx * 4);
  const litTight = 0.92 + 0.16 * bodyEnergy + 0.10 * transient;
  const litWide = 0.46 + 0.14 * bodyEnergy + 0.08 * transient;
  const gapTight = 1.08 + 0.14 * bodyEnergy + 0.08 * transient;
  const gapWide = 0.72 + 0.16 * bodyEnergy + 0.10 * transient;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const ny = (py + 0.5) / H - 0.5;
    const scan = (Math.floor(ry) & 1) === 1 ? 0.945 : 1.0;
    const pRow = py * W;
    for (let px = 0; px < W; px++) {
      const nx = (px + 0.5) / W - 0.5;
      const vig = cl01(1.05 - 0.44 * (nx * nx + ny * ny));
      const idx = pRow + px;
      const dither = (BAYER_4X4[((py & 3) << 2) | (px & 3)] / 16 - 0.5) * 0.45;

      let bR: number;
      let bG: number;
      let bB: number;
      if (litMask[idx]) {
        bR = bloomR[idx] * litTight + wideR[idx] * litWide;
        bG = bloomG[idx] * litTight + wideG[idx] * litWide;
        bB = bloomB[idx] * litTight + wideB[idx] * litWide;
      } else {
        bR = bloomR[idx] * gapTight + wideR[idx] * gapWide;
        bG = bloomG[idx] * gapTight + wideG[idx] * gapWide;
        bB = bloomB[idx] * gapTight + wideB[idx] * gapWide;
        const mag = Math.hypot(bR, bG, bB);
        if (mag > 0.001) {
          const cap = 23.4;
          const sc = (cap * (1 - exp(-mag / 12.5))) / mag;
          bR *= sc;
          bG *= sc;
          bB *= sc;
        }
      }

      const rVal = COL_BG[0] + ((baseR[idx] - COL_BG[0]) + bR) * vig * scan + dither;
      const gVal = COL_BG[1] + ((baseG[idx] - COL_BG[1]) + bG) * vig * scan + dither;
      const bVal = COL_BG[2] + ((baseB[idx] - COL_BG[2]) + bB) * vig * scan + dither;

      const o4 = idx * 4;
      out[o4] = cl(Math.round(rVal), 0, 255);
      out[o4 + 1] = cl(Math.round(gVal), 0, 255);
      out[o4 + 2] = cl(Math.round(bVal), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'C11',
  id: 'sobel_ascii',
  title: 'Edge-Directed Sobel ASCII',
  subject:
    'Ossuary Daemon: sleek sculpted cybernetic skull with articulated ajar mandible, hydraulic pistons, right-temple optical telemetry turret, glowing eye cores, curved spine conduits, and three layered 3D orbital telemetry rings with relay beacons swirling over a perspective vector grid rendered via fine-grain 96x60 structure-tensor Sobel ASCII with CRT phosphor glare',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderC11(width, height, opts),
};
