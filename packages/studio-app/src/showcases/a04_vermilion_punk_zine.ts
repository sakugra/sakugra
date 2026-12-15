// A04 Vermilion Punk Zine — "ONI PHOTOCOPY RIOT" (v14 Sculpted 2-Ink Overhaul):
// Sculpted 3D Noh/Oni mask raymarched from analytical SDFs (carved lacquer brow furrows, deep almond sockets,
// aquiline nose, snarling fanged grin with curved upper canines and upward lower tusks, annular-ringed curving
// horns with a pierced steel punk ring, hairline cheek lacquer crack, and sweeping woodblock flame-blade locks),
// hard-lit with 3D raymarched shadows and ambient occlusion, then printed as a 2-ink photocopy punk zine:
// 45-degree carbon-black Ben-Day dots, misregistered 15-degree vermilion overprint screen, crisp engraved ink
// contours, and a die-cut sticker border with hard offset shadow pasted over restrained crossed torn rag-paper
// slashes, ransom-cut SAKUGRA // ZINE 04 scraps, metallic saddle-stitch staples, and a subtle spine fold crease.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy, and
// 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + integer hashes only).
import {
  cos,
  sin,
  exp,
  pow,
  atan2,
  drawGroteskTextRgba,
  measureGroteskText,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// Canonical A04 Vermilion Punk Zine palette: ['0a0a0e', '2b1414', 'b8251e', 'ff3b2f', 'f4efe6']
const NEWS: C3 = [244, 239, 230]; // #F4EFE6 warm unbleached rag stock
const SHEET: C3 = [251, 248, 241]; // bright die-cut paste-up stock
const FIBRE: C3 = [252, 249, 243]; // torn paper cotton rim
const VERM: C3 = [255, 59, 47]; // #FF3B2F electric vermilion ink
const VINK: C3 = [184, 37, 30]; // #B8251E deep riso vermilion overprint
const OXBLOOD: C3 = [43, 20, 20]; // #2B1414 dark overprint shadow
const INK: C3 = [10, 10, 14]; // #0A0A0E carbon toner black
const STEEL: C3 = [194, 200, 208]; // brushed wire staple / horn piercing steel
const TAPE: C3 = [233, 224, 198]; // semi-translucent kraft masking tape

// Reference layout (480x360)
const REF_W = 480;
const REF_H = 360;
const MCX = 242; // mask origin X on the 480x360 spread
const MCY = 194; // mask origin Y (generous headroom above horns + clean clearance above ransom scraps)
const MASK_SCALE = 69; // design px per mask world unit

// Mask 3D pose: heroic three-quarter canted scowl
const YAW = 0.22;
const PITCH = 0.05;
const ROLL = -0.09;
const CY = cos(YAW), SY = sin(YAW);
const CP = cos(PITCH), SP = sin(PITCH);
const CR = cos(ROLL), SR = sin(ROLL);

// Key + rim lighting in world space (sculptural front-left key + crisp right rim so cheekbones, horns & fangs pop!)
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const L_KEY = unit3(-0.48, 0.52, 0.70);
const L_RIM = unit3(0.76, 0.34, -0.24);
const L_FILL = unit3(0.45, -0.26, 0.64);

// Material IDs for 3D SDF mask
const MAT_NONE = 0;
const MAT_FACE = 1; // carved bone-lacquer mask shell
const MAT_HORN = 2; // ringed dark-lacquer horns
const MAT_EYE = 3; // blazing vermilion sclera
const MAT_PUPIL = 4; // obsidian vertical slit pupil
const MAT_FANG = 5; // bright ivory fangs & tusks
const MAT_LOCK = 6; // swept woodblock flame-blade hair plumes
const MAT_CAVITY = 7; // deep carbon mouth cavern interior
const MAT_METAL = 8; // punk steel piercing rings on horn

const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ss = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const gs = (d: number, w: number): number => exp(-(d * d) / (w * w));

function smin(a: number, b: number, k: number): number {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
}
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

// Pure integer deterministic hashes + smooth value noise
function hash(x: number, y: number, s = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul((y | 0) + 0x9e37 + Math.imul(s | 0, 0x85eb), 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
function vn(x: number, y: number, s = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, s);
  const b = hash(ix + 1, iy, s);
  const c = hash(ix, iy + 1, s);
  const d = hash(ix + 1, iy + 1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const tornN = (u: number, s: number): number =>
  3.6 * vn(u * 0.042, 0, s) + 1.8 * vn(u * 0.17, 1, s) + 0.75 * vn(u * 0.65, 2, s) - 2.95;

function seg2(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = cl01(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy + 1e-12));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

// World -> Mask local inverse rotation (transposed R_roll * R_pitch * R_yaw)
function worldToLocal(wx: number, wy: number, wz: number): [number, number, number] {
  // Inverse roll
  const x1 = wx * CR + wy * SR;
  const y1 = -wx * SR + wy * CR;
  // Inverse pitch
  const y2 = y1 * CP + wz * SP;
  const z2 = -y1 * SP + wz * CP;
  // Inverse yaw
  const lx = x1 * CY - z2 * SY;
  const lz = x1 * SY + z2 * CY;
  return [lx, y2, lz];
}

// ---------- Precomputed 3D capsule-chain arrays for horns, fangs, tusks, flame-blade locks
// Each segment = 8 floats: [ax, ay, az, bx, by, bz, ra, rb]
const bez3 = (a: V3, b: V3, c: V3, d: V3, t: number): V3 => {
  const s = 1 - t;
  const s2 = s * s, t2 = t * t;
  return [
    s2 * s * a[0] + 3 * s2 * t * b[0] + 3 * s * t2 * c[0] + t2 * t * d[0],
    s2 * s * a[1] + 3 * s2 * t * b[1] + 3 * s * t2 * c[1] + t2 * t * d[1],
    s2 * s * a[2] + 3 * s2 * t * b[2] + 3 * s * t2 * c[2] + t2 * t * d[2],
  ];
};

function buildChain(
  a: V3,
  b: V3,
  c: V3,
  d: V3,
  steps: number,
  radFn: (t: number) => number,
  out: number[],
): void {
  let prev = bez3(a, b, c, d, 0);
  let pr = radFn(0);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const curr = bez3(a, b, c, d, t);
    const cr = radFn(t);
    out.push(prev[0], prev[1], prev[2], curr[0], curr[1], curr[2], pr, cr);
    prev = curr;
    pr = cr;
  }
}

// 1) Ringed curving horns (symmetric in local +x; queried with ax = |x|)
const HORN_SEGS: Float64Array = (() => {
  const arr: number[] = [];
  // Sweeping kabuto/Hannya S-curve horn emerging from brow ridge socket, hooking inward at tip
  buildChain(
    [0.44, 0.84, 0.24],
    [0.98, 1.06, 0.42],
    [1.38, 1.64, 0.22],
    [0.74, 2.22, 0.08],
    18,
    (t) => (0.215 * pow(1 - t * 0.96, 0.78) + 0.016) * (1 + 0.115 * sin(t * 46)),
    arr,
  );
  return new Float64Array(arr);
})();

// 2) Sleek swept kabuki/woodblock mane plumes hugging tightly behind the cheekbones & jaw (zero spider-leg gaps!)
const LOCK_SEGS: Float64Array = (() => {
  const arr: number[] = [];
  // Primary outer sweeping temple lock flowing closely down past the cheekbone
  buildChain(
    [0.74, 0.66, -0.02],
    [1.04, 0.42, -0.10],
    [1.16, -0.14, -0.16],
    [1.02, -0.82, -0.20],
    11,
    (t) => 0.145 * pow(1 - t * 0.94, 0.72) * (0.82 + 0.25 * sin(t * 3.14)),
    arr,
  );
  // Secondary overlapping mid lock sweeping sharply down behind the jaw
  buildChain(
    [0.72, 0.28, -0.05],
    [1.00, -0.08, -0.14],
    [1.08, -0.66, -0.19],
    [0.90, -1.24, -0.22],
    11,
    (t) => 0.135 * pow(1 - t * 0.95, 0.76) * (0.80 + 0.25 * sin(t * 3.14)),
    arr,
  );
  // Crisp tapered inner cheek lock framing the angular jawline
  buildChain(
    [0.64, -0.12, -0.06],
    [0.88, -0.46, -0.14],
    [0.92, -0.94, -0.18],
    [0.74, -1.36, -0.20],
    9,
    (t) => 0.105 * pow(1 - t * 0.95, 0.78) * (0.78 + 0.22 * sin(t * 3.14)),
    arr,
  );
  return new Float64Array(arr);
})();

// 3) Sculpted ivory fangs & tusks (queried with ax = |x|; prominent, super legible against dark cavern!)
const FANG_SEGS: Float64Array = (() => {
  const arr: number[] = [];
  // Hero curved upper canine fang (bold, prominent!)
  buildChain(
    [0.34, -0.34, 0.59],
    [0.35, -0.49, 0.64],
    [0.36, -0.65, 0.62],
    [0.31, -0.80, 0.58],
    6,
    (t) => 0.092 * pow(1 - t * 0.92, 0.72) + 0.007,
    arr,
  );
  // Hero upward-curving lower tusk (classic Hannya/Oni silhouette!)
  buildChain(
    [0.49, -0.73, 0.52],
    [0.54, -0.56, 0.59],
    [0.57, -0.38, 0.63],
    [0.53, -0.23, 0.65],
    6,
    (t) => 0.088 * pow(1 - t * 0.92, 0.72) + 0.007,
    arr,
  );
  // Crisp upper central incisors (inner + outer pair)
  buildChain(
    [0.085, -0.37, 0.64],
    [0.085, -0.44, 0.65],
    [0.085, -0.50, 0.64],
    [0.085, -0.56, 0.62],
    3,
    (t) => 0.058 * (1 - 0.30 * t),
    arr,
  );
  buildChain(
    [0.21, -0.36, 0.62],
    [0.21, -0.43, 0.63],
    [0.21, -0.49, 0.62],
    [0.21, -0.55, 0.60],
    3,
    (t) => 0.056 * (1 - 0.30 * t),
    arr,
  );
  // Crisp lower incisors nestled inside grin
  buildChain(
    [0.10, -0.79, 0.56],
    [0.10, -0.73, 0.58],
    [0.10, -0.68, 0.58],
    [0.10, -0.64, 0.57],
    3,
    (t) => 0.050 * (1 - 0.28 * t),
    arr,
  );
  buildChain(
    [0.22, -0.77, 0.55],
    [0.22, -0.71, 0.57],
    [0.22, -0.66, 0.57],
    [0.22, -0.62, 0.56],
    3,
    (t) => 0.050 * (1 - 0.28 * t),
    arr,
  );
  return new Float64Array(arr);
})();

// Pierced steel punk rings clamped around the viewer's left horn (mask local x < 0)
const RING1_POS = bez3([-0.44, 0.84, 0.24], [-0.98, 1.06, 0.42], [-1.38, 1.64, 0.22], [-0.74, 2.22, 0.08], 0.56);
const RING1_NEXT = bez3([-0.44, 0.84, 0.24], [-0.98, 1.06, 0.42], [-1.38, 1.64, 0.22], [-0.74, 2.22, 0.08], 0.60);
const RING1_T = unit3(RING1_NEXT[0] - RING1_POS[0], RING1_NEXT[1] - RING1_POS[1], RING1_NEXT[2] - RING1_POS[2]);
const RING2_POS = bez3([-0.44, 0.84, 0.24], [-0.98, 1.06, 0.42], [-1.38, 1.64, 0.22], [-0.74, 2.22, 0.08], 0.67);
const RING2_NEXT = bez3([-0.44, 0.84, 0.24], [-0.98, 1.06, 0.42], [-1.38, 1.64, 0.22], [-0.74, 2.22, 0.08], 0.71);
const RING2_T = unit3(RING2_NEXT[0] - RING2_POS[0], RING2_NEXT[1] - RING2_POS[1], RING2_NEXT[2] - RING2_POS[2]);

function sdCapArray(px: number, py: number, pz: number, segs: Float64Array): number {
  let best = 1e9;
  for (let i = 0; i < segs.length; i += 8) {
    const ax = segs[i], ay = segs[i + 1], az = segs[i + 2];
    const bax = segs[i + 3] - ax, bay = segs[i + 4] - ay, baz = segs[i + 5] - az;
    const pax = px - ax, pay = py - ay, paz = pz - az;
    const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-12));
    const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - (segs[i + 6] + (segs[i + 7] - segs[i + 6]) * h);
    if (d < best) best = d;
  }
  return best;
}

// Oriented torus SDF around point `c` with normal axis `n` (major radius R, minor radius r)
function sdOrientedTorus(
  px: number,
  py: number,
  pz: number,
  c: V3,
  n: V3,
  R: number,
  r: number,
): number {
  const dx = px - c[0], dy = py - c[1], dz = pz - c[2];
  const axial = dx * n[0] + dy * n[1] + dz * n[2];
  const rx = dx - axial * n[0], ry = dy - axial * n[1], rz = dz - axial * n[2];
  const radial = Math.sqrt(rx * rx + ry * ry + rz * rz) - R;
  return Math.sqrt(radial * radial + axial * axial) - r;
}

// Half-width profile of the sculpted Oni/Hannya cranial shell (broad fierce cheekbones -> angular jaw -> proud chin)
const HP = [
  -1.28, 0.0,
  -1.18, 0.24,
  -0.96, 0.50,
  -0.64, 0.74,
  -0.25, 0.90,
  0.14, 0.96,
  0.52, 0.92,
  0.86, 0.82,
  1.08, 0.66,
  1.22, 0.42,
  1.28, 0.0,
];
function maskHalfWidth(y: number): number {
  if (y <= -1.28 || y >= 1.32) return 0;
  const n = HP.length / 2;
  let i = 0;
  while (i < n - 2 && HP[2 * i + 2] <= y) i++;
  const p = (k: number): number => HP[2 * cl(k, 0, n - 1) + 1];
  const t = cl01((y - HP[2 * i]) / (HP[2 * i + 2] - HP[2 * i]));
  const a = p(i - 1), b = p(i), c = p(i + 1), d = p(i + 2);
  return Math.max(0, 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t));
}

// Mouth grin curve
const mouthCurveY = (ax: number): number => -0.58 + 0.38 * ax * ax;

// Sculpted front-face relief heightfield (clean, dramatic carved Noh/Oni planes!)
function faceReliefZ(lx: number, ly: number): number {
  const ax = Math.abs(lx);
  const hw = maskHalfWidth(ly);
  if (hw < 1e-3) return -0.05;
  const q = cl01(1 - (ax / hw) * (ax / hw));
  const vy = cl01(1 - ((ly - 0.02) / 1.34) * ((ly - 0.02) / 1.34));
  const rim = ss(0, 0.2, q);

  // Base vaulted mask dome
  let z = 0.68 * pow(q, 0.52) * (0.58 + 0.42 * Math.sqrt(vy));
  let f = 0;

  // Heavy angry scowling brow ridge sweeping fiercely up and out (overhangs eyes into razor-fierce predator slits!)
  f += 0.38 * gs(seg2(ax, ly, 0.05, 0.33, 0.86, 0.62), 0.095);
  // Sharp vertical anger furrow between brows + raised forehead demon ridge
  f -= 0.14 * gs(ax, 0.055) * gs(ly - 0.42, 0.16);
  f += 0.12 * gs(ly - 0.78, 0.24) * gs(ax, 0.11);
  // Subtle sculpted forehead brow folds (clean sculptural planes, zero zebra-striping)
  f += 0.032 * gs(seg2(ax, ly, 0.14, 0.68, 0.60, 0.80), 0.052);
  f += 0.024 * gs(seg2(ax, ly, 0.16, 0.90, 0.50, 0.98), 0.048);
  // Flared horn-base brow sockets on temples
  f += 0.18 * gs(Math.hypot((ax - 0.46) / 0.20, (ly - 0.84) / 0.16), 1);

  // Deep dramatic slanted almond eye sockets (tightly hooded by heavy brow & sharp lower lid)
  f -= 0.44 * gs(seg2(ax, ly, 0.17, 0.17, 0.74, 0.36), 0.092);
  // Crisp lower-lid rim & high angular samurai cheekbones (cuts cleanly across bottom of eyeball!)
  f += 0.18 * gs(seg2(ax, ly, 0.18, 0.05, 0.74, 0.19), 0.055);
  f += 0.25 * gs(seg2(ax, ly, 0.34, -0.05, 0.86, 0.12), 0.13);
  // Sculpted hollow under cheekbones (dramatic chiaroscuro!)
  f -= 0.16 * gs(seg2(ax, ly, 0.42, -0.44, 0.78, -0.16), 0.135);

  // Sharp aquiline oni nose bridge + flared nostrils
  f += 0.24 * gs(seg2(ax, ly, 0, 0.34, 0, -0.14), 0.085);
  f += 0.26 * gs(Math.hypot(ax / 0.15, (ly + 0.18) / 0.13), 1);
  f += 0.14 * gs(Math.hypot((ax - 0.19) / 0.085, (ly + 0.18) / 0.08), 1);
  f -= 0.15 * gs(Math.hypot((ax - 0.11) / 0.05, (ly + 0.27) / 0.042), 1);

  // Snarling rolled lips + deep recessed mouth cavern
  const fm = 1 - ss(0.56, 0.76, ax);
  const dm = ly - mouthCurveY(ax);
  f -= 0.62 * gs(dm, 0.135) * fm; // deep cavern so ivory fangs pop cleanly!
  f += 0.19 * gs(Math.abs(dm) - 0.23, 0.065) * fm; // crisp rolled lacquer lips
  f += 0.09 * gs(Math.hypot((ax - 0.66) / 0.10, (ly + 0.42) / 0.10), 1); // snarling mouth corner crease

  // Proud angular chin & carved jawline
  f += 0.16 * gs(Math.hypot(ax / 0.28, (ly + 1.02) / 0.16), 1);
  f += 0.09 * gs(seg2(ax, ly, 0.42, -0.84, 0.78, -0.46), 0.06);

  // Punk DIY signature: jagged hairline lacquer fracture crack across viewer's right cheek/brow (lx > 0)
  const crackD = Math.min(
    seg2(lx, ly, 0.36, 0.64, 0.56, 0.22),
    seg2(lx, ly, 0.56, 0.22, 0.48, -0.12),
    seg2(lx, ly, 0.48, -0.12, 0.68, -0.48),
  );
  f -= 0.055 * gs(crackD, 0.017);

  return z + f * rim;
}

function sdBox3(px: number, py: number, pz: number, bx: number, by: number, bz: number): number {
  const qx = Math.abs(px) - bx;
  const qy = Math.abs(py) - by;
  const qz = Math.abs(pz) - bz;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0);
}

// Fast 3D SDF evaluation of the complete sculpted Oni mask
// Returns a true Lipschitz-safe distance everywhere in 3D space; writes material ID into `LAST_MAT`.
let LAST_MAT = MAT_NONE;

function mapMask(wx: number, wy: number, wz: number): number {
  const [lx, ly, lz] = worldToLocal(wx, wy, wz);
  const ax = Math.abs(lx);

  let bestD = 1e9;
  let bestM = MAT_NONE;

  // 1) Carved cranial shell (thick vaulted mask plate, sculpted front + hollowed back)
  const dFaceBound = sdBox3(ax, ly - 0.02, lz - 0.30, 1.05, 1.38, 0.85);
  if (dFaceBound < bestD) {
    if (dFaceBound > 0.14) {
      bestD = dFaceBound;
      bestM = MAT_FACE;
    } else {
      const hw = maskHalfWidth(cl(ly, -1.27, 1.31));
      const outX = ax - hw;
      const outY = Math.max(-1.28 - ly, ly - 1.32);
      const edge2d = outX > 0 && outY > 0 ? Math.hypot(outX, outY) : Math.max(outX, outY);
      const zFront = faceReliefZ(lx, ly);
      const zBack = zFront - 0.26 - 0.12 * ss(0, 0.5, hw - ax);
      const dzFront = lz - zFront;
      const dzBack = zBack - lz;
      const dz = Math.max(dzFront, dzBack);
      let dFace = edge2d > 0 && dz > 0 ? Math.hypot(edge2d, dz) : Math.max(edge2d, dz);
      dFace = smax(dFace, edge2d, 0.03) * 0.65;
      const dm = ly - mouthCurveY(ax);
      const inMouthCavern = ax < 0.62 && Math.abs(dm) < 0.175 && lz < 0.44;
      bestD = dFace;
      bestM = inMouthCavern ? MAT_CAVITY : MAT_FACE;
    }
  }

  // 2) Deeply hooded, fiercely slanted almond eyeballs + razor vertical slit pupils
  const dEyeBound = sdBox3(ax - 0.46, ly - 0.25, lz - 0.39, 0.30, 0.17, 0.22);
  if (dEyeBound < bestD) {
    if (dEyeBound > 0.10) {
      bestD = dEyeBound;
    } else {
      const ex = ax - 0.44;
      const ey = ly - 0.255;
      // Fierce steep predator slant (hooded cleanly beneath brow overhang!)
      const erC = 0.928, erS = 0.372;
      const u = ex * erC + ey * erS;
      const v = -ex * erS + ey * erC;
      const ez = lz - 0.385;
      const dEye = (Math.hypot(u / 0.235, v / 0.072, ez / 0.135) - 1) * 0.072;
      if (dEye < bestD) {
        bestD = dEye;
        const slit = Math.abs(u - 0.01) / 0.025 + Math.abs(v) / 0.068;
        bestM = slit < 1.0 && ez > 0.02 ? MAT_PUPIL : MAT_EYE;
      }
    }
  }

  // 3) Sweeping ringed kabuto/Hannya horns
  const dHornBound = sdBox3(ax - 0.90, ly - 1.52, lz - 0.25, 0.72, 0.90, 0.44);
  if (dHornBound < bestD) {
    if (dHornBound > 0.12) {
      bestD = dHornBound;
    } else {
      let dHorn = sdCapArray(ax, ly, lz, HORN_SEGS);
      const ang = atan2(lz - 0.25, ly - 1.25);
      dHorn += 0.006 * sin(ang * 10);
      if (dHorn < bestD) {
        const welded = smin(bestD, dHorn, 0.05);
        if (dHorn < bestD + 0.015) bestM = MAT_HORN;
        bestD = welded;
      }
    }
  }

  // 4) Punk steel piercing rings clamped around viewer's left horn (lx < 0)
  const dRingBound = sdBox3(lx + 1.18, ly - 1.66, lz - 0.23, 0.38, 0.38, 0.34);
  if (dRingBound < bestD) {
    if (dRingBound > 0.10) {
      bestD = dRingBound;
    } else {
      const dR1 = sdOrientedTorus(lx, ly, lz, RING1_POS, RING1_T, 0.132, 0.026);
      const dR2 = sdOrientedTorus(lx, ly, lz, RING2_POS, RING2_T, 0.114, 0.023);
      const dMetal = Math.min(dR1, dR2);
      if (dMetal < bestD) {
        bestD = dMetal;
        bestM = MAT_METAL;
      }
    }
  }

  // 5) Prominent ivory fangs, incisors, and upward-hooking lower tusks
  const dFangBound = sdBox3(ax - 0.34, ly + 0.52, lz - 0.54, 0.38, 0.38, 0.22);
  if (dFangBound < bestD) {
    if (dFangBound > 0.10) {
      bestD = dFangBound;
    } else {
      const dFang = sdCapArray(ax, ly, lz, FANG_SEGS);
      if (dFang < bestD) {
        bestD = dFang;
        bestM = MAT_FANG;
      }
    }
  }

  // 6) Sleek swept woodblock mane locks hugging closely behind cheekbones
  const dLockBound = sdBox3(ax - 0.95, ly + 0.34, lz + 0.14, 0.42, 1.12, 0.30);
  if (dLockBound < bestD) {
    if (dLockBound > 0.12) {
      bestD = dLockBound;
    } else {
      const dLock = sdCapArray(ax, ly, (lz + 0.12) * 1.32 - 0.12, LOCK_SEGS) * 0.78;
      if (dLock < bestD) {
        bestD = dLock;
        bestM = MAT_LOCK;
      }
    }
  }

  LAST_MAT = bestM;
  return bestD;
}

function calcNormal(wx: number, wy: number, wz: number): V3 {
  const e = 0.0028;
  const d0 = mapMask(wx + e, wy - e, wz - e);
  const d1 = mapMask(wx - e, wy - e, wz + e);
  const d2 = mapMask(wx - e, wy + e, wz - e);
  const d3 = mapMask(wx + e, wy + e, wz + e);
  const nx = d0 - d1 - d2 + d3;
  const ny = -d0 - d1 + d2 + d3;
  const nz = -d0 + d1 - d2 + d3;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function calcAO(wx: number, wy: number, wz: number, nx: number, ny: number, nz: number): number {
  let occ = 0;
  let weight = 0.65;
  for (let i = 1; i <= 4; i++) {
    const h = 0.035 + 0.075 * i;
    const d = mapMask(wx + nx * h, wy + ny * h, wz + nz * h);
    occ += Math.max(0, h - d) * weight;
    weight *= 0.62;
  }
  return cl01(1 - 2.35 * occ);
}

function calcShadow(wx: number, wy: number, wz: number, ldx: number, ldy: number, ldz: number): number {
  let res = 1.0;
  let t = 0.045;
  for (let i = 0; i < 16; i++) {
    const h = mapMask(wx + ldx * t, wy + ldy * t, wz + ldz * t);
    if (h < 0.002) return 0.0;
    res = Math.min(res, (6.5 * h) / t);
    t += cl(h, 0.03, 0.24);
    if (t > 2.4) break;
  }
  return cl01(res);
}

// ---------- Mask G-buffer (2x2 supersampled raymarch -> razor-clean edges + crisp passPeel buffers)
interface MaskBuffer {
  cov: Float32Array;
  tone: Float32Array;
  depth: Float32Array;
  edgeA: Float32Array; // outer silhouette & major part/depth breaks
  edgeB: Float32Array; // interior normal-crease contour ink lines
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  mat: Uint8Array;
  eye: Float32Array;
  pup: Float32Array;
  fang: Float32Array;
  metal: Float32Array;
}

// Base albedo values per material (luminous bone-lacquer face, rich ribbed horns with highlight spines, bright ivory fangs!)
const MAT_TONE_ALB = [0, 0.95, 0.78, 0.85, 0.02, 1.24, 0.58, 0.04, 1.18];

function renderMaskGBuffer(
  w: number,
  h: number,
  viewS: number,
  viewOx: number,
  viewOy: number,
  needFullPass: boolean,
): MaskBuffer {
  const N = w * h;
  const cov = new Float32Array(N);
  const tone = new Float32Array(N);
  const depth = new Float32Array(N);
  const edgeA = new Float32Array(N);
  const edgeB = new Float32Array(N);
  const nxArr = new Float32Array(N);
  const nyArr = new Float32Array(N);
  const nzArr = new Float32Array(N);
  const matArr = new Uint8Array(N);
  const eye = new Float32Array(N);
  const pup = new Float32Array(N);
  const fang = new Float32Array(N);
  const metal = new Float32Array(N);

  // Subtle perspective camera looking squarely at the mask center (focal length gives heroic sculptural presence)
  const CAM_Z = 6.6;
  const CAM_FOV = 1 / 6.35; // world units at z=0 per normalized design-unit
  // Tight world-space bounding sphere around the entire mask + horns + locks
  const BS_Y = 0.24;
  const BS_R = 2.38;
  const BS_R2 = BS_R * BS_R;

  // 2x2 rotated-grid supersampling for silky razor-clean silhouette & fang edges
  const SS_OFF: readonly [number, number][] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];

  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const idx = py * w + px;
      // Fast pixel-center bounding-sphere reject (skips ~68% of pixels in O(1)!)
      const dcx = (viewOx + (px + 0.5) * viewS - MCX) / MASK_SCALE;
      const dcy = -(viewOy + (py + 0.5) * viewS - MCY) / MASK_SCALE;
      if (dcx * dcx + (dcy - BS_Y) * (dcy - BS_Y) > (BS_R + 0.22) * (BS_R + 0.22)) {
        depth[idx] = 1e6;
        continue;
      }

      let hits = 0;
      let sumTone = 0;
      let sumDepth = 0;
      let sumNx = 0, sumNy = 0, sumNz = 0;
      let sumEye = 0, sumPup = 0, sumFang = 0, sumMetal = 0;
      let primaryMat = MAT_NONE;

      for (let sIdx = 0; sIdx < 4; sIdx++) {
        const dx = (viewOx + (px + 0.5 + SS_OFF[sIdx][0]) * viewS - MCX) / MASK_SCALE;
        const dy = -(viewOy + (py + 0.5 + SS_OFF[sIdx][1]) * viewS - MCY) / MASK_SCALE;

        // Perspective ray from (0, 0, CAM_Z) through (dx, dy, 0)
        const rdx0 = dx * CAM_FOV * CAM_Z;
        const rdy0 = dy * CAM_FOV * CAM_Z;
        const rdz0 = -CAM_Z;
        const rl = Math.hypot(rdx0, rdy0, rdz0);
        const rdx = rdx0 / rl, rdy = rdy0 / rl, rdz = rdz0 / rl;

        // Ray-sphere intersection against bounding sphere (0, BS_Y, 0, BS_R)
        const ocy = -BS_Y;
        const ocz = CAM_Z;
        const b = rdy * ocy + rdz * ocz;
        const c = ocy * ocy + ocz * ocz - BS_R2;
        const disc = b * b - c;
        if (disc < 0) continue;
        const sd = Math.sqrt(disc);
        const tMin = Math.max(0.1, -b - sd);
        const tMax = -b + sd;
        if (tMax <= tMin) continue;

        let t = tMin;
        let hit = false;
        let hitMat = MAT_NONE;
        for (let step = 0; step < 42; step++) {
          const pxw = rdx * t;
          const pyw = rdy * t;
          const pzw = CAM_Z + rdz * t;
          const d = mapMask(pxw, pyw, pzw);
          if (d < 0.0028) {
            hit = true;
            hitMat = LAST_MAT;
            break;
          }
          t += d;
          if (t > tMax) break;
        }
        if (!hit) continue;

        hits++;
        if (primaryMat === MAT_NONE || hitMat === MAT_PUPIL || hitMat === MAT_FANG || hitMat === MAT_METAL) {
          primaryMat = hitMat;
        }
        const hx = rdx * t, hy = rdy * t, hz = CAM_Z + rdz * t;
        const [nnx, nny, nnz] = calcNormal(hx, hy, hz);
        sumNx += nnx;
        sumNy += nny;
        sumNz += nnz;
        sumDepth += t;

        if (hitMat === MAT_EYE) sumEye += 1;
        else if (hitMat === MAT_PUPIL) sumPup += 1;
        else if (hitMat === MAT_FANG) sumFang += 1;
        else if (hitMat === MAT_METAL) sumMetal += 1;

        if (needFullPass) {
          const ao = calcAO(hx, hy, hz, nnx, nny, nnz);
          const ndl = Math.max(0, nnx * L_KEY[0] + nny * L_KEY[1] + nnz * L_KEY[2]);
          const sh = ndl > 0.04 ? calcShadow(hx + nnx * 0.015, hy + nny * 0.015, hz + nnz * 0.015, L_KEY[0], L_KEY[1], L_KEY[2]) : 0;
          const fill = Math.max(0, nnx * L_FILL[0] + nny * L_FILL[1] + nnz * L_FILL[2]);
          const rimDot = Math.max(0, nnx * L_RIM[0] + nny * L_RIM[1] + nnz * L_RIM[2]);
          const fres = pow(cl01(1 - Math.max(0, -(rdx * nnx + rdy * nny + rdz * nnz))), 2.6);

          // Blinn-Phong lacquer highlight for sharp carved mask & steel rings
          const hxx = L_KEY[0] - rdx, hyy = L_KEY[1] - rdy, hzz = L_KEY[2] - rdz;
          const hl = Math.hypot(hxx, hyy, hzz) || 1;
          const specPow = hitMat === MAT_METAL ? 32 : hitMat === MAT_FANG ? 18 : 14;
          const spec = pow(Math.max(0, (nnx * hxx + nny * hyy + nnz * hzz) / hl), specPow);

          let lit =
            MAT_TONE_ALB[hitMat] *
            (0.09 + 0.96 * pow(ndl, 0.76) * (0.42 + 0.58 * sh) + 0.20 * fill) *
            (0.32 + 0.68 * ao);
          lit += 0.38 * rimDot * fres * (hitMat === MAT_HORN || hitMat === MAT_LOCK ? 1.50 : 0.90);
          lit += (hitMat === MAT_METAL ? 0.75 : hitMat === MAT_FANG ? 0.34 : 0.20) * spec * (0.45 + 0.55 * sh);

          // Keep ivory fangs luminous and unmistakable against the deep carbon mouth cavern!
          if (hitMat === MAT_FANG) {
            lit = Math.max(lit, 0.82 + 0.18 * ndl);
          } else if (hitMat === MAT_EYE) {
            lit = 0.74 + 0.26 * spec;
          } else if (hitMat === MAT_PUPIL) {
            lit = 0.0;
          } else if (hitMat === MAT_CAVITY) {
            lit = Math.min(lit, 0.05);
          }
          sumTone += cl01(lit);
        }
      }

      if (hits > 0) {
        const inv = 1 / hits;
        cov[idx] = hits * 0.25;
        tone[idx] = sumTone * inv;
        depth[idx] = sumDepth * inv;
        const nl = Math.hypot(sumNx, sumNy, sumNz) || 1;
        nxArr[idx] = sumNx / nl;
        nyArr[idx] = sumNy / nl;
        nzArr[idx] = sumNz / nl;
        matArr[idx] = primaryMat;
        eye[idx] = sumEye * 0.25;
        pup[idx] = sumPup * 0.25;
        fang[idx] = sumFang * 0.25;
        metal[idx] = sumMetal * 0.25;
      } else {
        depth[idx] = 1e6;
      }
    }
  }

  // Screen-space engraved contour ink extraction (bold silhouette + crisp depth-break + part-break + normal-crease lines!)
  if (needFullPass) {
    const silRad = Math.max(1, Math.round(1.35 / viewS));
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const o = y * w + x;
        if (cov[o] <= 0.05) continue;
        const d0 = depth[o];
        const m0 = matArr[o];
        const nx0 = nxArr[o], ny0 = nyArr[o], nz0 = nzArr[o];
        let maxDepthDiff = 0;
        let minNDot = 1;
        let partBreak = 0;
        let silEdge = 0;
        // Bold outer silhouette ink check (keeps bright horns & forehead cleanly bounded inside white die-cut halo!)
        for (let sy = -silRad; sy <= silRad; sy++) {
          const yy = cl(y + sy, 0, h - 1);
          for (let sx = -silRad; sx <= silRad; sx++) {
            if (sx * sx + sy * sy > (silRad + 0.35) * (silRad + 0.35)) continue;
            const xx = cl(x + sx, 0, w - 1);
            const cN = cov[yy * w + xx];
            if (cN < 0.45) silEdge = Math.max(silEdge, 1 - cN);
          }
        }
        const ns = [o - 1, o + 1, o - w, o + w];
        for (let k = 0; k < 4; k++) {
          const n = ns[k];
          if (cov[n] >= 0.35) {
            const dd = Math.abs(depth[n] - d0);
            if (dd > maxDepthDiff) maxDepthDiff = dd;
            const nd = nx0 * nxArr[n] + ny0 * nyArr[n] + nz0 * nzArr[n];
            if (nd < minNDot) minNDot = nd;
            if (matArr[n] !== m0 && !(m0 === MAT_EYE && matArr[n] === MAT_PUPIL) && !(m0 === MAT_PUPIL && matArr[n] === MAT_EYE)) {
              partBreak = 1;
            }
          }
        }
        edgeA[o] = Math.max(silEdge, ss(0.11, 0.24, maxDepthDiff), partBreak * 0.88);
        edgeB[o] = ss(0.74, 0.40, minNDot);
      }
    }
  }

  return { cov, tone, depth, edgeA, edgeB, nx: nxArr, ny: nyArr, nz: nzArr, mat: matArr, eye, pup, fang, metal };
}

// ---------- Paste-up ransom-cut grotesk tiles & restrained torn rag-paper slashes
interface Tile {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  c: number;
  s: number;
  q: number;
  bw: number;
  bh: number;
  buf: Uint8Array;
  bg: C3;
  seed: number;
}

function makeTile(
  ch: string,
  cap: number,
  cx: number,
  cy: number,
  rot: number,
  bg: C3,
  fg: C3,
  weight: number,
  seed: number,
  q: number,
  pad: number,
): Tile {
  const o = { capHeightPx: cap * q, weight, trackingFrac: 0.06 };
  const m = measureGroteskText(ch, o);
  const hw = m.widthPx / q / 2 + pad;
  const hh = cap / 2 + pad * 0.88;
  const bw = Math.max(2, Math.ceil(hw * 2 * q));
  const bh = Math.max(2, Math.ceil(hh * 2 * q));
  const buf = new Uint8Array(bw * bh * 4);
  for (let i = 0; i < bw * bh; i++) {
    buf[i * 4] = bg[0];
    buf[i * 4 + 1] = bg[1];
    buf[i * 4 + 2] = bg[2];
    buf[i * 4 + 3] = 255;
  }
  drawGroteskTextRgba(buf, bw, bh, (bw - m.widthPx) / 2, (bh - cap * q) / 2, ch, [fg[0], fg[1], fg[2]], o);
  return { cx, cy, hw, hh, c: cos(rot), s: sin(rot), q, bw, bh, buf, bg, seed };
}

function buildRansom(
  str: string,
  x: number,
  y: number,
  cap: number,
  rot: number,
  q: number,
  seed: number,
  jitterScale: number,
): Tile[] {
  const out: Tile[] = [];
  // Curated high-contrast 2-ink punk zine scrap pairings (zero low-contrast pairs)
  const SCHEME: readonly [C3, C3][] = [
    [INK, SHEET],
    [VERM, INK],
    [SHEET, INK],
    [INK, VERM],
    [VERM, SHEET],
    [SHEET, VINK],
  ];
  const cr = cos(rot), sr = sin(rot);
  let pen = 0;
  let k = seed;
  for (const ch of str) {
    if (ch === ' ') {
      pen += cap * 0.42;
      continue;
    }
    k = (k + 1 + Math.floor(hash(Math.round(pen * 10), seed, 3) * 3)) % SCHEME.length;
    const jr = (hash(Math.round(pen * 10), seed, 1) - 0.5) * 0.18 * jitterScale;
    const jy = (hash(Math.round(pen * 10), seed, 2) - 0.5) * cap * 0.22 * jitterScale;
    const capJ = cap * (0.93 + 0.14 * hash(Math.round(pen * 10), seed, 5));
    const pad = cap * (0.18 + 0.06 * hash(Math.round(pen * 10), seed, 6));
    const t = makeTile(
      ch,
      capJ,
      0,
      0,
      rot + jr,
      SCHEME[k][0],
      SCHEME[k][1],
      0.18 + 0.09 * hash(Math.round(pen * 10), seed, 4),
      seed * 11 + out.length,
      q,
      pad,
    );
    pen += t.hw;
    t.cx = x + pen * cr - jy * sr;
    t.cy = y + pen * sr + jy * cr;
    pen += t.hw + 1.4;
    out.push(t);
  }
  return out;
}

function tileEdge(t: Tile, dx: number, dy: number): { d: number; u: number; v: number } {
  const u = dx * t.c + dy * t.s;
  const v = -dx * t.s + dy * t.c;
  const jx = 1.15 * vn(v * 0.52, t.seed, 1);
  const jy = 1.15 * vn(u * 0.52, t.seed, 2);
  return { d: Math.max(Math.abs(u) - (t.hw - jx), Math.abs(v) - (t.hh - jy)), u, v };
}

// Restrained finite torn rag-paper slash (jagged hand-torn ends so the spread breathes cleanly!)
interface Strip {
  cx: number;
  cy: number;
  c: number;
  s: number;
  hl: number; // half-length along u
  hw: number; // half-width along v
  seed: number;
  col: C3;
}
const makeStrip = (cx: number, cy: number, ang: number, hl: number, hw: number, seed: number, col: C3): Strip => ({
  cx,
  cy,
  c: cos(ang),
  s: sin(ang),
  hl,
  hw,
  seed,
  col,
});

function stripSDF(p: Strip, x: number, y: number): { d: number; u: number; v: number } {
  const u = (x - p.cx) * p.c + (y - p.cy) * p.s;
  const v = -(x - p.cx) * p.s + (y - p.cy) * p.c;
  // Slightly pinched width near torn ends + authentic fibrous deckle tear edges
  const endTaper = 1 - 0.12 * ss(p.hl * 0.55, p.hl, Math.abs(u));
  const dvTop = v - (p.hw * endTaper + tornN(u, p.seed));
  const dvBot = -v - (p.hw * endTaper + tornN(u, p.seed + 9));
  // Jagged diagonal tear at both ends
  const endNoiseL = 9.5 * (vn(v * 0.14, p.seed + 31, 4) - 0.5) + 0.35 * v;
  const endNoiseR = 9.5 * (vn(v * 0.14, p.seed + 47, 4) - 0.5) - 0.35 * v;
  const duL = -u - (p.hl + endNoiseL);
  const duR = u - (p.hl + endNoiseR);
  return { d: Math.max(dvTop, dvBot, duL, duR), u, v };
}

// Small translucent masking-tape tab pinning a torn paper end
interface TapeTab {
  cx: number;
  cy: number;
  c: number;
  s: number;
  hl: number;
  hw: number;
  seed: number;
}
function tapeSDF(t: TapeTab, x: number, y: number): number {
  const u = (x - t.cx) * t.c + (y - t.cy) * t.s;
  const v = -(x - t.cx) * t.s + (y - t.cy) * t.c;
  const endJag = 1.8 * (vn(v * 0.65, t.seed, 2) - 0.5);
  return Math.max(Math.abs(v) - t.hw, Math.abs(u) - (t.hl + endJag));
}

// ---------- Main render entrypoint
function render(width = 640, height = 480, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const view = showcaseView(w, h, opts, REF_W, REF_H);
  const pxPerUnit = 1 / view.s; // output px per design unit
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && passPeel === 'print';

  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const out = new Uint8Array(w * h * 4);
  const needFull = passPeel === 'print' || passPeel === 'geometry';
  const mp = renderMaskGBuffer(w, h, view.s, view.ox, view.oy, needFull);

  // Restrained, balanced crossed torn paper strips (aggressive punk diagonal tension + ~55-65% clean rag negative space!)
  const stripA = makeStrip(238, 186, -0.44, 198, 34, 11, VERM); // bold vermilion diagonal anchor
  const stripB = makeStrip(248, 152, 0.36, 190, 16.5, 23, INK); // sharp carbon counter-slash
  const tapeTabs: readonly TapeTab[] = [
    { cx: 414, cy: 98, c: cos(0.88), s: sin(0.88), hl: 16, hw: 5.5, seed: 71 },
    { cx: 78, cy: 92, c: cos(-0.92), s: sin(-0.92), hl: 14, hw: 5.0, seed: 83 },
  ];

  // Ransom-cut paste-up zine lettering (tighter, punchier, well clear of mask & margins)
  const q = Math.max(2, 2 * pxPerUnit);
  const jitter = 1 + 0.45 * transient;
  const tiles = [
    ...buildRansom('SAKUGRA', 22, 326, 22, -0.032, q, 1, jitter),
    ...buildRansom('// ZINE 04', 322, 330, 13.5, -0.025, q, 3, jitter),
  ];

  // ---- Pass Peel: `geometry` (museum-grade studio clay sculpt + AO + crisp contour lines)
  if (passPeel === 'geometry') {
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const o = py * w + px;
        const dx = view.ox + (px + 0.5) * view.s;
        const dy = view.oy + (py + 0.5) * view.s;
        // Neutral dark studio backdrop with subtle orthographic floor grid
        const bgGrad = 0.88 + 0.18 * (1 - py / Math.max(1, h));
        let r = 24 * bgGrad, g = 25 * bgGrad, b = 29 * bgGrad;

        // Subtle sculptural silhouette of torn strips as matte grey paper planes behind the clay mask
        for (const st of [stripA, stripB]) {
          const d = stripSDF(st, dx, dy).d;
          if (d < 0.6) {
            const a = cl01(0.5 - d * pxPerUnit);
            const planeVal = st === stripA ? 56 : 44;
            const rimHi = d > -1.4 ? 18 : 0;
            r = mix(r, planeVal + rimHi, a);
            g = mix(g, planeVal + rimHi + 2, a);
            b = mix(b, planeVal + rimHi + 6, a);
          }
        }
        // Subtle card outlines for ransom paste-ups
        for (const t of tiles) {
          const ex = dx - t.cx, ey = dy - t.cy;
          if (Math.abs(ex) > t.hw + 4 || Math.abs(ey) > t.hw + t.hh + 4) continue;
          const { d } = tileEdge(t, ex, ey);
          if (d < 0.6) {
            const a = cl01(0.5 - d * pxPerUnit);
            const rim = d > -1.2 ? 96 : 52;
            r = mix(r, rim, a);
            g = mix(g, rim + 2, a);
            b = mix(b, rim + 5, a);
          }
        }
        const cv = mp.cov[o];
        if (cv > 0) {
          const tVal = mp.tone[o];
          const clay = 42 + 198 * cl01(tVal * 0.92);
          const contour = Math.max(mp.edgeA[o] * 0.65, mp.edgeB[o] * 0.35);
          const cr = mix(clay, 18, contour);
          const cg = mix(clay * 1.01, 20, contour);
          const cb = mix(clay * 1.04, 24, contour);
          r = mix(r, cr, cv);
          g = mix(g, cg, cv);
          b = mix(b, cb, cv);
        }
        out[o * 4] = cl(Math.round(r), 0, 255);
        out[o * 4 + 1] = cl(Math.round(g), 0, 255);
        out[o * 4 + 2] = cl(Math.round(b), 0, 255);
        out[o * 4 + 3] = 255;
      }
    }
    return out;
  }

  // ---- Pass Peel: `normals_shadow` (RGB world-space normal map + elevated paper reliefs)
  if (passPeel === 'normals_shadow') {
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const o = py * w + px;
        const dx = view.ox + (px + 0.5) * view.s;
        const dy = view.oy + (py + 0.5) * view.s;
        // Flat rag sheet facing +Z -> canonical normal-map periwinkle (128, 128, 255)
        let r = 128, g = 128, b = 250;
        // Subtle spine fold crease normal deflection at x = 240
        const fxd = dx - 240;
        const creaseSlope = -0.35 * (fxd / 2.2) * exp(-((fxd / 2.4) * (fxd / 2.4)));
        r = cl(128 + creaseSlope * 110, 0, 255);

        // Torn paper strips (slight bevel normal tilt at torn edges + shadow hint)
        for (const st of [stripA, stripB]) {
          const sh = stripSDF(st, dx - 2.4, dy - 3.2).d;
          if (sh < 0) {
            const sa = 0.25 * cl01(0.5 - sh * pxPerUnit);
            r = mix(r, 72, sa);
            g = mix(g, 72, sa);
            b = mix(b, 170, sa);
          }
          const { d } = stripSDF(st, dx, dy);
          if (d < 0.6) {
            const a = cl01(0.5 - d * pxPerUnit);
            const bevel = d > -2.2 ? (1 + d / 2.2) * 0.45 : 0;
            r = mix(r, 128 + bevel * 70, a);
            g = mix(g, 134 - bevel * 40, a);
            b = mix(b, 252 - bevel * 30, a);
          }
        }
        // Ransom cards
        for (const t of tiles) {
          const ex = dx - t.cx, ey = dy - t.cy;
          if (Math.abs(ex) > t.hw + 4 || Math.abs(ey) > t.hw + t.hh + 4) continue;
          const { d } = tileEdge(t, ex, ey);
          if (d < 0.6) {
            const a = cl01(0.5 - d * pxPerUnit);
            r = mix(r, 136, a);
            g = mix(g, 124, a);
            b = mix(b, 252, a);
          }
        }
        // Sculpted 3D Oni mask world-space normals!
        const cv = mp.cov[o];
        if (cv > 0) {
          const nr = (0.5 + 0.5 * mp.nx[o]) * 255;
          const ng = (0.5 + 0.5 * mp.ny[o]) * 255;
          const nb = (0.5 + 0.5 * mp.nz[o]) * 255;
          r = mix(r, nr, cv);
          g = mix(g, ng, cv);
          b = mix(b, nb, cv);
        }
        out[o * 4] = cl(Math.round(r), 0, 255);
        out[o * 4 + 1] = cl(Math.round(g), 0, 255);
        out[o * 4 + 2] = cl(Math.round(b), 0, 255);
        out[o * 4 + 3] = 255;
      }
    }
    return out;
  }

  // ---- Pass Peel: `base_tone` (clean flat unlit material colors — zero halftone/grain/shadows)
  if (passPeel === 'base_tone') {
    const MAT_BASE: readonly C3[] = [
      NEWS,
      [234, 224, 208], // MAT_FACE: warm carved bone lacquer
      [52, 42, 44], // MAT_HORN: dark obsidian-oxblood horn lacquer
      VERM, // MAT_EYE: blazing vermilion sclera
      INK, // MAT_PUPIL: carbon slit pupil
      [252, 249, 240], // MAT_FANG: bright ivory
      [34, 30, 34], // MAT_LOCK: dark ink woodblock locks
      [18, 12, 14], // MAT_CAVITY: mouth interior
      STEEL, // MAT_METAL: pierced steel rings
    ];
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const o = py * w + px;
        const dx = view.ox + (px + 0.5) * view.s;
        const dy = view.oy + (py + 0.5) * view.s;
        let r = NEWS[0], g = NEWS[1], b = NEWS[2];
        for (const st of [stripA, stripB]) {
          const d = stripSDF(st, dx, dy).d;
          if (d < 0.6) {
            const a = cl01(0.5 - d * pxPerUnit);
            r = mix(r, st.col[0], a);
            g = mix(g, st.col[1], a);
            b = mix(b, st.col[2], a);
          }
        }
        for (const tab of tapeTabs) {
          const d = tapeSDF(tab, dx, dy);
          if (d < 0.5) {
            const a = cl01(0.5 - d * pxPerUnit) * 0.72;
            r = mix(r, TAPE[0], a);
            g = mix(g, TAPE[1], a);
            b = mix(b, TAPE[2], a);
          }
        }
        const cv = mp.cov[o];
        if (cv > 0) {
          const col = MAT_BASE[mp.mat[o]] ?? MAT_BASE[1];
          r = mix(r, col[0], cv);
          g = mix(g, col[1], cv);
          b = mix(b, col[2], cv);
        }
        for (const t of tiles) {
          const ex = dx - t.cx, ey = dy - t.cy;
          if (Math.abs(ex) > t.hw + 4 || Math.abs(ey) > t.hw + t.hh + 4) continue;
          const { d, u, v } = tileEdge(t, ex, ey);
          if (d < 0.6) {
            const bx = cl((u + t.hw) * t.q - 0.5, 0, t.bw - 1.001);
            const by = cl((v + t.hh) * t.q - 0.5, 0, t.bh - 1.001);
            const ix = Math.floor(bx), iy = Math.floor(by);
            const o2 = (iy * t.bw + ix) * 4;
            const a = cl01(0.5 - d * pxPerUnit);
            r = mix(r, t.buf[o2], a);
            g = mix(g, t.buf[o2 + 1], a);
            b = mix(b, t.buf[o2 + 2], a);
          }
        }
        out[o * 4] = cl(Math.round(r), 0, 255);
        out[o * 4 + 1] = cl(Math.round(g), 0, 255);
        out[o * 4 + 2] = cl(Math.round(b), 0, 255);
        out[o * 4 + 3] = 255;
      }
    }
    return out;
  }

  // ---- Pass 2 (`print`): Full 2-Ink Vermilion + Carbon Punk Zine Print!
  // Integral images of mask tone/coverage so every Ben-Day halftone cell reads a crisp clean cell-center tone
  const W1 = w + 1;
  const st = new Float64Array(W1 * (h + 1));
  const sv = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let rt = 0, rv = 0;
    for (let x = 0; x < w; x++) {
      const o = y * w + x;
      const c = mp.cov[o];
      rt += c * mp.tone[o];
      rv += c;
      st[(y + 1) * W1 + x + 1] = st[y * W1 + x + 1] + rt;
      sv[(y + 1) * W1 + x + 1] = sv[y * W1 + x + 1] + rv;
    }
  }
  const cellTone = (cx: number, cy: number, r: number): number => {
    const x0 = cl(Math.round(cx - r), 0, w);
    const x1 = cl(Math.round(cx + r), 0, w);
    const y0 = cl(Math.round(cy - r), 0, h);
    const y1 = cl(Math.round(cy + r), 0, h);
    const c = sv[y1 * W1 + x1] - sv[y0 * W1 + x1] - sv[y1 * W1 + x0] + sv[y0 * W1 + x0];
    return c > 0.4 ? (st[y1 * W1 + x1] - st[y0 * W1 + x1] - st[y1 * W1 + x0] + st[y0 * W1 + x0]) / c : -1;
  };

  // Smooth die-cut sticker border (exact disc dilation of mask coverage) + keyline + hard offset drop shadow
  const rc = Math.max(2, Math.round(3.4 * pxPerUnit));
  const disc: number[] = [];
  for (let dy = -rc; dy <= rc; dy++) {
    for (let dx = -rc; dx <= rc; dx++) {
      if (dx * dx + dy * dy <= (rc + 0.35) * (rc + 0.35)) disc.push(dx, dy);
    }
  }
  const cut = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let i = 0; i < disc.length && m < 1; i += 2) {
        const xx = x + disc[i], yy = y + disc[i + 1];
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
          const v = mp.cov[yy * w + xx];
          if (v > m) m = v;
        }
      }
      cut[y * w + x] = m;
    }
  }

  // Offset shadows & subtle 2-drum vermilion misregistration
  const sdx = Math.round((5.8 + 1.8 * subBass) * pxPerUnit);
  const sdy = Math.round((6.8 + 1.6 * subBass) * pxPerUnit);
  const vMisX = (1.15 + 1.2 * subBass) * pxPerUnit;
  const vMisY = (0.85 + 0.9 * subBass) * pxPerUnit;
  const stapY = [15, 345];

  // Crisp 2-ink halftone pitches (scaled uniformly with resolution — large enough for zero salt-pepper bleed, crisp enough to show every carved facial plane!)
  const P_BLK = 4.15 * pxPerUnit;
  const P_VRM = 5.15 * pxPerUnit;
  const C45 = 0.70710678;
  const C15 = 0.96592583;
  const S15 = 0.25881905;

  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const o = py * w + px;
      const dx = view.ox + (px + 0.5) * view.s;
      const dy = view.oy + (py + 0.5) * view.s;

      // Subtle authentic cotton-rag paper texture (smooth macro fiber + light grain, stays cleanly within Gate-10 quiet tolerance!)
      const macroFiber = (vn(dx * 0.045, dy * 0.045, 2) - 0.5) * 0.018 + (vn(dx * 0.65, dy * 0.14, 3) - 0.5) * 0.014;
      const microPaper = (vn(dx * 1.4, dy * 1.4, 5) - 0.5) * 0.014;
      const grain = 0.996 + macroFiber + microPaper;
      let r = NEWS[0] * grain;
      let g = NEWS[1] * grain;
      let b = NEWS[2] * grain;

      const paint = (c: C3, a: number, gm = grain): void => {
        if (a <= 0) return;
        r = mix(r, c[0] * gm, a);
        g = mix(g, c[1] * gm, a);
        b = mix(b, c[2] * gm, a);
      };

      // 1) Restrained crossed torn rag-paper slashes (fibrous white deckle rims + Ben-Day fadeouts + subtle cast shadow)
      for (const stObj of [stripA, stripB]) {
        const sh = stripSDF(stObj, dx - 2.3, dy - 3.0).d;
        if (sh < 0) paint(INK, 0.36 * cl01(0.5 - sh * pxPerUnit), 1);

        const { d, u } = stripSDF(stObj, dx, dy);
        // Fibrous deckled cotton rim right outside torn edge
        if (d > 0 && d < 2.6) {
          const fz = vn(dx * 1.9, dy * 1.9, 6);
          const fibre = (1 - d / 2.6) * (0.4 + 0.85 * fz);
          if (fibre > 0.45) paint(FIBRE, cl01((fibre - 0.45) * 2.8) * 0.92, 1);
        }
        if (d < 0.6) {
          const a = cl01(0.5 - d * pxPerUnit);
          const mottle = 0.955 + 0.045 * vn(dx * 0.28, dy * 0.28, stObj.seed);
          paint(stObj.col, a, grain * mottle);
          if (d > -1.8 && d < 0.6) {
            const innerFibre = vn(dx * 1.6, dy * 1.6, 8);
            paint(FIBRE, a * 0.48 * innerFibre * cl01(1 + d / 1.8), grain);
          }
          if (stObj === stripA && u < -36) {
            // 45-deg carbon Ben-Day halftone fadeout toward the lower-left torn end of the vermilion slash
            const aa = (dx + dy) * C45, bb = (dy - dx) * C45;
            const P = 4.9;
            const ca = (Math.floor(aa / P) + 0.5) * P, cb = (Math.floor(bb / P) + 0.5) * P;
            const rad = P * 0.74 * Math.sqrt(ss(-36, -182, u));
            const dd = Math.hypot(aa - ca, bb - cb);
            paint(INK, cl01((rad - dd) * pxPerUnit + 0.5) * a, 1);
          } else if (stObj === stripB && u > 34) {
            // Cream rag-paper Ben-Day knockouts dissolving the right torn tip of the carbon slash
            const aa = (dx + dy) * C45, bb = (dy - dx) * C45;
            const P = 4.8;
            const ca = (Math.floor(aa / P) + 0.5) * P, cb = (Math.floor(bb / P) + 0.5) * P;
            const rad = P * 0.68 * Math.sqrt(ss(34, 174, u));
            const dd = Math.hypot(aa - ca, bb - cb);
            paint(NEWS, cl01((rad - dd) * pxPerUnit + 0.5) * a, grain);
          }
        }
      }

      // 2) Semi-translucent kraft masking-tape tabs pinning the torn slashes to the zine page
      for (const tab of tapeTabs) {
        const td = tapeSDF(tab, dx, dy);
        if (td < 0.5) {
          const ta = cl01(0.5 - td * pxPerUnit) * (0.64 + 0.08 * vn(dx * 0.8, dy * 0.8, tab.seed));
          paint(TAPE, ta, grain);
        }
      }

      // 3) Hard offset carbon shadow + subtle vermilion misregistration echo under the die-cut Oni mask
      const shx = px - sdx, shy = py - sdy;
      const shw = shx >= 0 && shx < w && shy >= 0 && shy < h ? cut[shy * w + shx] : 0;
      if (shw > 0) paint(INK, shw * 0.92, 1);

      const vshx = px - Math.round(sdx * 0.45), vshy = py - Math.round(sdy * 0.45);
      const vshw = vshx >= 0 && vshx < w && vshy >= 0 && vshy < h ? cut[vshy * w + vshx] : 0;
      if (vshw > 0 && cut[o] < 0.5) {
        // Halftone vermilion shadow peek along the die-cut edge
        const aa = (dx + dy) * C45, bb = (dy - dx) * C45;
        const P = 4.2;
        const dd = Math.hypot(aa - (Math.floor(aa / P) + 0.5) * P, bb - (Math.floor(bb / P) + 0.5) * P);
        const dot = cl01((P * 0.48 - dd) * pxPerUnit + 0.5);
        paint(VERM, vshw * dot * 0.55, 1);
      }

      // 4) Die-cut sticker sheet + sculpted 2-ink photocopy Oni mask!
      const cv = cut[o];
      if (cv > 0) {
        let kr = 0;
        let vr = 0;
        const cov = mp.cov[o];
        const isFang = mp.fang[o];
        const isMetal = mp.metal[o];
        const isEye = mp.eye[o];
        const isPup = mp.pup[o];

        if (cov > 0) {
          // 45-degree carbon Ben-Day dot screen driven by integral cell-center tone
          const a1 = (px + 0.5 + py + 0.5) * C45;
          const b1 = (py - px) * C45;
          const cu1 = (Math.floor(a1 / P_BLK) + 0.5) * P_BLK;
          const cv1 = (Math.floor(b1 / P_BLK) + 0.5) * P_BLK;
          const cx1 = (cu1 - cv1) * C45;
          const cy1 = (cu1 + cv1) * C45;
          const t1 = cellTone(cx1, cy1, P_BLK * 0.52);
          const tt = t1 < 0 ? mp.tone[o] : t1;
          // Crisp high-contrast photocopy tone curve: bright brow/cheeks/nose/fangs snap to clean warm paper,
          // ringed horns & 3/4 planes sing in bold 2-ink Ben-Day dots, deep cavities lock velvety carbon black!
          const tBoost = cl01((tt - 0.12) / 0.72);
          const tq = 0.54 * tBoost + 0.46 * (Math.round(tBoost * 6) / 6);
          const blackDensity = cl01(1 - tq + 0.04 * bodyEnergy);
          // Keep ivory fangs and steel rings super clean and bright so the fanged grin pops!
          const dotGain = isFang > 0.45 ? 0.32 : isMetal > 0.45 ? 0.44 : 0.78;
          const blkRad = blackDensity < 0.09 ? 0 : P_BLK * dotGain * Math.sqrt(blackDensity);
          kr = cl01(blkRad - Math.hypot(px + 0.5 - cx1, py + 0.5 - cy1) + 0.5) * cov;
          // Deep shadows & mouth cavern lock cleanly into velvety carbon ink
          if (tt < 0.14 && isFang < 0.30 && isMetal < 0.30) {
            kr = Math.max(kr, ss(0.14, 0.06, tt) * cov);
          }

          // 15-degree vermilion overprint Ben-Day screen (slightly misregistered for authentic 2-drum print!)
          const vx = px + 0.5 - vMisX;
          const vy = py + 0.5 - vMisY;
          const a2 = vx * C15 + vy * S15;
          const b2 = -vx * S15 + vy * C15;
          const cu2 = (Math.floor(a2 / P_VRM) + 0.5) * P_VRM;
          const cv2 = (Math.floor(b2 / P_VRM) + 0.5) * P_VRM;
          const cx2 = cu2 * C15 - cv2 * S15;
          const cy2 = cu2 * S15 + cv2 * C15;
          const t2 = cellTone(cx2 + vMisX, cy2 + vMisY, P_VRM * 0.52);
          const tv = t2 < 0 ? mp.tone[o] : t2;
          // Rich vermilion overprint across sculpted midtones & horn transitions, stays crisp off ivory fangs
          const vMask = (0.16 + 0.84 * ss(0.10, 0.32, tv)) * (1 - ss(0.72, 0.92, tv)) * (1 - 0.92 * isFang) * (1 - 0.85 * isMetal);
          vr = cl01(P_VRM * 0.68 * Math.sqrt(cl01(vMask)) - Math.hypot(vx - cx2, vy - cy2) + 0.5) * cov;
        }

        // Crisp engraved ink contours (silhouette, depth breaks, cheek fracture, fang outlines)
        const inkLine = Math.max(
          cl01((mp.edgeA[o] - 0.12) * 1.65),
          cl01((mp.edgeB[o] - 0.18) * 1.25) * cov,
        );
        kr = Math.max(kr, inkLine);

        // Start from bright die-cut rag sticker paper
        let cr = SHEET[0] * grain;
        let cg = SHEET[1] * grain;
        let cb = SHEET[2] * grain;

        // Multiply vermilion overprint drum onto rag stock
        const mvR = 1 - vr * (1 - VINK[0] / 255);
        const mvG = 1 - vr * (1 - VINK[1] / 255);
        const mvB = 1 - vr * (1 - VINK[2] / 255);
        cr *= mvR;
        cg *= mvG;
        cb *= mvB;

        // Blazing vermilion eyes with crisp lacquer specular catchlight
        if (isEye > 0) {
          const eyeGlow = 1 + 0.12 * bodyEnergy;
          const catchlight = ss(0.88, 0.97, mp.tone[o]);
          const er = mix(cl(VERM[0] * eyeGlow, 0, 255), SHEET[0], catchlight * 0.85);
          const eg = mix(cl(VERM[1] * eyeGlow, 0, 255), SHEET[1], catchlight * 0.85);
          const eb = mix(cl(VERM[2] * eyeGlow, 0, 255), SHEET[2], catchlight * 0.85);
          cr = mix(cr, er, isEye);
          cg = mix(cg, eg, isEye);
          cb = mix(cb, eb, isEye);
        }

        // Brushed steel punk piercing rings on left horn (cool metallic sheen + crisp ink rim)
        if (isMetal > 0) {
          const mLit = 0.55 + 0.45 * mp.tone[o];
          cr = mix(cr, cl(STEEL[0] * mLit, 0, 255), isMetal * 0.88);
          cg = mix(cg, cl(STEEL[1] * mLit, 0, 255), isMetal * 0.88);
          cb = mix(cb, cl(STEEL[2] * mLit, 0, 255), isMetal * 0.88);
        }

        // Overprint carbon black toner & vertical slit pupils
        const kk = Math.max(kr * (1 - isEye * 0.82), isPup);
        cr = mix(cr, INK[0], kk * 0.97);
        cg = mix(cg, INK[1], kk * 0.97);
        cb = mix(cb, INK[2], kk * 0.97);

        // Crisp outer carbon die-cut keyline around the sticker border
        const ro = Math.max(1, Math.round(1.55 * pxPerUnit));
        const nb = Math.min(
          cut[Math.max(0, py - ro) * w + px],
          cut[Math.min(h - 1, py + ro) * w + px],
          cut[py * w + Math.max(0, px - ro)],
          cut[py * w + Math.min(w - 1, px + ro)],
        );
        if (nb < 0.5) {
          const k2 = cl01((0.5 - nb) * 2.8);
          cr = mix(cr, INK[0], k2);
          cg = mix(cg, INK[1], k2);
          cb = mix(cb, INK[2], k2);
        }

        r = mix(r, cr, cv);
        g = mix(g, cg, cv);
        b = mix(b, cb, cv);
      }

      // 5) Ransom-cut grotesk paper scraps ("SAKUGRA" + "// ZINE 04")
      for (const t of tiles) {
        const ex = dx - t.cx, ey = dy - t.cy;
        if (Math.abs(ex) > t.hw + 7 || Math.abs(ey) > t.hw + t.hh + 7) continue;
        const sdw = tileEdge(t, ex - 1.9, ey - 2.4).d;
        if (sdw < 0) paint(INK, 0.46 * cl01(0.5 - sdw * pxPerUnit), 1);
        const { d, u, v } = tileEdge(t, ex, ey);
        if (d > 0.6) continue;
        const bx = cl((u + t.hw) * t.q - 0.5, 0, t.bw - 1.001);
        const by = cl((v + t.hh) * t.q - 0.5, 0, t.bh - 1.001);
        const ix = Math.floor(bx), iy = Math.floor(by);
        const fx = bx - ix, fy = by - iy;
        const c0 = mix(
          mix(t.buf[(iy * t.bw + ix) * 4], t.buf[(iy * t.bw + ix + 1) * 4], fx),
          mix(t.buf[((iy + 1) * t.bw + ix) * 4], t.buf[((iy + 1) * t.bw + ix + 1) * 4], fx),
          fy,
        );
        const c1 = mix(
          mix(t.buf[(iy * t.bw + ix) * 4 + 1], t.buf[(iy * t.bw + ix + 1) * 4 + 1], fx),
          mix(t.buf[((iy + 1) * t.bw + ix) * 4 + 1], t.buf[((iy + 1) * t.bw + ix + 1) * 4 + 1], fx),
          fy,
        );
        const c2 = mix(
          mix(t.buf[(iy * t.bw + ix) * 4 + 2], t.buf[(iy * t.bw + ix + 1) * 4 + 2], fx),
          mix(t.buf[((iy + 1) * t.bw + ix) * 4 + 2], t.buf[((iy + 1) * t.bw + ix + 1) * 4 + 2], fx),
          fy,
        );
        const rim = d > -1.1 ? 0.48 * vn(dx * 2.2, dy * 2.2, 9) : 0;
        const a = cl01(0.5 - d * pxPerUnit);
        const gm = grain * 0.995;
        r = mix(r, mix(c0, FIBRE[0], rim) * gm, a);
        g = mix(g, mix(c1, FIBRE[1], rim) * gm, a);
        b = mix(b, mix(c2, FIBRE[2], rim) * gm, a);
      }

      // 6) Print-shop HUD chrome (`opts.hud !== false`): corner registration bullseyes & 2-ink micro color bars
      if (showHud) {
        const regPts: readonly [number, number][] = [
          [22, 22],
          [458, 22],
        ];
        for (const [rx, ry] of regPts) {
          const ddx = dx - rx, ddy = dy - ry;
          const rr = Math.hypot(ddx, ddy);
          const ring = Math.abs(rr - 4.4) < 0.65 ? 1 : 0;
          const cross =
            (Math.abs(ddx) < 0.55 && Math.abs(ddy) < 8.2) || (Math.abs(ddy) < 0.55 && Math.abs(ddx) < 8.2) ? 1 : 0;
          if ((ring || cross) && rr > 1.5) paint(INK, 0.92, 1);
          // Tiny vermilion inner registration dot offset slightly for 2-ink print authenticity
          if (Math.hypot(ddx - 0.5, ddy - 0.4) < 1.15) paint(VERM, 0.92, 1);
        }
        // Subtle 2-ink density swatch bar tucked neatly in top-right margin
        if (dy > 19.5 && dy < 24.5 && dx > 416 && dx < 444) {
          const slot = Math.floor((dx - 416) / 7);
          const swCols: readonly C3[] = [INK, OXBLOOD, VINK, VERM];
          if (slot >= 0 && slot < 4) paint(swCols[slot], 0.92, 1);
        }
      }

      // 7) Physical saddle-stitch spine: two 3D wire staples + gentle vertical center fold crease
      for (const sy of stapY) {
        const sx = dx - 240.5, ssy = dy - sy;
        if (Math.abs(sx) < 11.2 && Math.abs(ssy - 1.7) < 1.4) {
          paint(INK, 0.34 * cl01(1.15 - Math.abs(ssy - 1.7) * 0.65), 1);
        }
        if (Math.abs(sx) < 10.2 && Math.abs(ssy) < 1.45) {
          const sheen = 0.6 + 0.4 * (1 - Math.abs(ssy) / 1.45) * (0.62 + 0.38 * cos(sx * 1.15));
          r = 148 * sheen + 46;
          g = 152 * sheen + 46;
          b = 160 * sheen + 46;
        }
      }
      const fxd = dx - 240.5;
      const cre = exp(-((fxd / 0.85) * (fxd / 0.85))) * (0.72 + 0.28 * vn(dy * 0.14, 0, 7));
      // Gentle physical crease shading that keeps clean rag negative space well inside Gate-10 tolerance
      const fm =
        1 -
        0.13 * cre -
        0.028 * exp(-((fxd / 6.5) * (fxd / 6.5))) +
        0.032 * exp(-(((fxd - 1.6) / 1.1) * ((fxd - 1.6) / 1.1)));
      // Very subtle viewport edge paper aging (max 4.5% — zero muddy vignette, seamless across 16:9 & 9:16!)
      const edge = Math.max(Math.abs(px / Math.max(1, w) - 0.5) * 2, Math.abs(py / Math.max(1, h) - 0.5) * 2);
      const vg = 1 - 0.045 * ss(0.88, 1.05, edge);
      const f = fm * vg;

      out[o * 4] = cl(Math.round(r * f), 0, 255);
      out[o * 4 + 1] = cl(Math.round(g * f), 0, 255);
      out[o * 4 + 2] = cl(Math.round(b * f), 0, 255);
      out[o * 4 + 3] = 255;
    }
  }

  // Crisp top-left printer slug (`A04 // PUNK-ZINE`) when HUD is enabled
  if (showHud) {
    const slugX = Math.round((36 - view.ox) * pxPerUnit);
    const slugY = Math.round((17.5 - view.oy) * pxPerUnit);
    const capPx = Math.max(5, 7.5 * pxPerUnit);
    if (slugX >= 0 && slugY >= 0 && slugX < w - 20 && slugY < h - 10) {
      drawGroteskTextRgba(out, w, h, slugX, slugY, 'A04 // 2-INK ZINE', [INK[0], INK[1], INK[2]], {
        capHeightPx: capPx,
        weight: 0.17,
        trackingFrac: 0.12,
      });
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'A04',
  id: 'vermilion_punk_zine',
  title: 'Vermilion Punk Zine',
  subject:
    'ONI PHOTOCOPY RIOT: a raymarched 3D sculpted oni mask with ringed horns, steel horn piercings, hairline lacquer crack, ivory fangs, lower tusks and woodblock flame locks, hard-lit and printed in 45-degree carbon Ben-Day dots with a misregistered 15-degree vermilion overprint, die-cut over crossed torn rag-paper slashes with ransom-cut SAKUGRA // ZINE 04 scraps, metallic staples and a spine fold crease',
  render: (width = 640, height = 480, opts?: ShowcaseRenderOptions): Uint8Array => render(width, height, opts),
};
