// B10 Risograph 2-Ink Overprint — "The Koi Comet over the Glasshouse Observatory" (v14 Overhaul):
// Faithfully preserves the Before plate's raw two-drum Soy-Blue & Fluorescent-Red overprint charm,
// composition, mood, and sub-bass-reactive foreshortened canal shimmer while elevating every element
// through a true 3D G-buffer, raymarched SDF sculpture, and museum-grade 2-drum Risograph printmaking:
//   - Drum 1 (Soy-Blue #1B365D / deep #13294B) & Drum 2 (Fluorescent-Red #FF4838) printed over
//     Cold-Press Cream Rag paper (#F6F1E7) with Beer-Lambert translucent overprint multiplication
//     into velvety Riso Plum (#1D1326), physical Red-drum misregistration (+2.4px X, +0.9px Y,
//     0.16 deg skew in 480x360 reference space), angled 15 deg / 75 deg soft-edged Risograph halftone
//     dot screens for tonal gradients, and calm cotton-tooth soy ink washes for breathing negative space.
//   - Hero 1 — 3D Raymarched SDF Celestial Kohaku Koi Comet: sculpted anatomical fuselage sweeping
//     along a 3D Catmull-Rom spine toward the moon, domed cranium, sculpted operculum gill plates,
//     raised glossy eyes, twin flowing 3D barbels, undulating 3D translucent pectoral/pelvic/dorsal/
//     forked-caudal veil-fins with radiating soy-blue rays, luminous cream rag scales, bold Kohaku Hi
//     & Tancho crown markings, 5 rising 3D specular bubbles, and swept stardust comet spray.
//   - Hero 2 — 3D Sculpted Fluorescent-Red Lunar Hemisphere: real 3D normal-mapped lunar mare basins
//     (Procellarum, Imbrium, Serenitatis, Tranquillitatis, Crisium) & south-west highland crater rim,
//     angled Soy-Blue halftone terminator overprinting to Plum, soft moon halo, and restrained dashed
//     red celestial chart arcs.
//   - Hero 3 — 3D Botanical Glasshouse Observatory: sculpted 3D iron meridian ribs & purlin rings,
//     crowning cupola finial, warm glowing conservatory interior with 3D fan palms silhouetted in Plum,
//     diagonal moonlit glass glints, beveled shutter turret + tapered 3D brass observatory telescope,
//     and stone masonry drum base with cornice & 5 deeply recessed glowing lancet arched windows.
//   - Hero 4 — 3D Raymarched SDF Rooftop Astronomer & Tiled Terrace: stovepipe top hat with red band,
//     3/4-left upturned profile, raised arms gripping a tapered 3D brass hand-telescope, billowing
//     tailored overcoat, wind-swept Fluorescent-Red scarf, grounded boots on a 3D scalloped-tile roof
//     parapet with far-right 3D brick chimney stack.
//   - Hero 5 — 5 Sculpted 3D Ribbed Paper Lanterns on a catenary cable above the Foreshortened Lantern
//     Canal powered by `evalForeshortenedWaterShimmer` (Warm-White cores, Fluorescent-Red crests,
//     Soy-Blue troughs reacting to `audioEnergy.subBass`), framed by 3D fenestrated Monstera leaves.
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
  evalGroteskTextSdf,
  measureGroteskText,
} from '@sakugra/contracts';
import { evalForeshortenedWaterShimmer } from '@sakugra/pixel-renderer';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// Canonical B10 Risograph 2-Ink Overprint palette (exact calibrated 5-state Burnt Riso press states):
// ['13294b', '1b365d', 'ff4838', 'f6f1e7'], bg 'f6f1e7'
const PAPER: C3 = [0xfa, 0xf6, 0xee]; // #FAF6EE crisp high-contrast warm cotton rag paper
const BLUE_MID: C3 = [0x16, 0x2e, 0x52]; // #162E52 deep saturated royal soy-blue ink
const BLUE_DEEP: C3 = [0x0d, 0x12, 0x1e]; // #0D121E true deep midnight ink-black anchor (outlines & heavy overprint)
const PLUM_INK: C3 = [0x23, 0x15, 0x2b]; // #23152B velvety Blue x Red risograph plum overprint
const RED_INK: C3 = [0xf9, 0x48, 0x39]; // #F94839 electric fluorescent vermilion-red ink

// Reference composition canvas (480x360 = exact 1.5x of legacy 320x240)
const REF_W = 480;
const REF_H = 360;
const LEGACY_SCALE = 1.5;

// Iconic composition anchors (exact 1.5x of Before plate)
const MX = 348; // Moon center X (232 * 1.5)
const MY = 111; // Moon center Y (74 * 1.5)
const MR = 81; // Moon radius (54 * 1.5)
const DX = 132; // Glasshouse dome center X (88 * 1.5)
const DY = 306; // Glasshouse dome springline Y (204 * 1.5)
const DR = 84; // Glasshouse dome radius (56 * 1.5)

// Screen modes packed into G-buffer `screenMode`
const SM_WASH = 0; // Solid deadzone-clamped ink wash (deep Soy-Blue sky, solid Kohaku patches)
const SM_BURNT_FM = 1; // Thermal-burned R2 quasirandom Risograph FM stochastic grain (moon terminator, ember halos, koi shadow)
const SM_CRISP = 2; // Razor-crisp locked ink edge (line art, typography, ribs, astronomer rim)
const SM_CANAL = 3; // Foreshortened water shimmer (pure Warm-White cores, electric red crests, deep soy-blue troughs)

// Helpers
const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sq = (v: number): number => v * v;
const frac = (x: number): number => x - Math.floor(x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const ss = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

// Primary moonlight vector from the upper-right Fluorescent Moon + soft upper-left sky fill
const L_MOON = unit3(0.56, -0.52, 0.64);
const L_FILL = unit3(-0.48, -0.58, 0.66);
const L_RIM = unit3(0.72, -0.35, -0.60);
const H_MOON = unit3(L_MOON[0], L_MOON[1], L_MOON[2] + 1);

// ============================================================================
// 1. DETERMINISTIC SEEDED NOISE & HASHING (ZERO Math.random)
// ============================================================================
const rng = new Xoshiro128(0xb10);
const PERM = new Uint8Array(512);
const VAL = new Float64Array(256);
{
  const p: number[] = [];
  for (let i = 0; i < 256; i++) {
    p.push(i);
    VAL[i] = rng.nextFloat();
  }
  for (let i = 255; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}
const lat = (x: number, y: number): number => VAL[PERM[PERM[x & 255] + (y & 255)]];
function noise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = lat(ix, iy);
  const b = lat(ix + 1, iy);
  const c = lat(ix, iy + 1);
  const d = lat(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const fbm = (x: number, y: number): number =>
  (noise(x, y) * 4 + noise(x * 2.03 + 7.1, y * 2.03 + 3.7) * 2 + noise(x * 4.11 + 13.3, y * 4.11 + 9.2)) / 7;

function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul((y | 0) + 0x9e37, 0x165667b1) ^ Math.imul(s | 0, 0x85ebca6b)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// 2D & 3D signed distance primitives
let SEG_H = 0;
function seg2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const qx = px - ax;
  const qy = py - ay;
  const l2 = dx * dx + dy * dy || 1e-8;
  const h = cl01((qx * dx + qy * dy) / l2);
  SEG_H = h;
  return Math.hypot(qx - dx * h, qy - dy * h);
}

function sdCap3D(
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

function sdEll3D(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const qx = px / rx, qy = py / ry, qz = pz / rz;
  const k0 = Math.hypot(qx, qy, qz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(qx / rx, qy / ry, qz / rz);
  return (k0 * (k0 - 1)) / k1;
}

function sdBox3D(px: number, py: number, pz: number, bx: number, by: number, bz: number, r = 0): number {
  const qx = Math.abs(px) - bx;
  const qy = Math.abs(py) - by;
  const qz = Math.abs(pz) - bz;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// ============================================================================
// 2. 3D CELESTIAL KOHAKU KOI SPINE, ANATOMY & VEIL-FINS
// ============================================================================
// Exact Before-plate sweeping arc scaled 1.5x into 480x360 reference coordinates, with graceful 3D Z-arc
const KOI_CTRL: readonly (readonly [number, number, number])[] = [
  [324, 126, 2], // Snout / head approaching moon
  [288, 148.5, 11], // Gill / shoulder crest
  [243, 163.5, 16], // Mid-body belly closest to viewer
  [195, 156, 13], // Mid-rear flank
  [153, 132, 6], // Rear taper
  [123, 108, -2], // Peduncle curve
  [102, 91.5, -8], // Tail root
];
const KN = 56;
const KSX = new Float64Array(KN + 1);
const KSY = new Float64Array(KN + 1);
const KSZ = new Float64Array(KN + 1);
const KSL = new Float64Array(KN + 1);
for (let i = 0; i <= KN; i++) {
  const g = (i / KN) * (KOI_CTRL.length - 1);
  const k = Math.min(Math.floor(g), KOI_CTRL.length - 2);
  const f = g - k;
  const p0 = KOI_CTRL[Math.max(k - 1, 0)];
  const p1 = KOI_CTRL[k];
  const p2 = KOI_CTRL[k + 1];
  const p3 = KOI_CTRL[Math.min(k + 2, KOI_CTRL.length - 1)];
  for (let c = 0; c < 3; c++) {
    const v =
      0.5 *
      (2 * p1[c] +
        (p2[c] - p0[c]) * f +
        (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * f * f +
        (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * f * f * f);
    if (c === 0) KSX[i] = v;
    else if (c === 1) KSY[i] = v;
    else KSZ[i] = v;
  }
  if (i > 0) {
    KSL[i] = KSL[i - 1] + Math.hypot(KSX[i] - KSX[i - 1], KSY[i] - KSY[i - 1], (KSZ[i] - KSZ[i - 1]) * 0.4);
  }
}

function koiRad(t: number): number {
  if (t < 0.04) {
    // Tapered rounded snout tip
    return 7.5 + 10.5 * Math.sqrt(cl01(t / 0.04));
  }
  if (t < 0.28) {
    const u = (t - 0.04) / 0.24;
    return 18 + 10.5 * sin(u * PI * 0.5);
  }
  const q = (t - 0.28) / 0.72;
  return 6.2 + 22.3 * (1 - q * Math.sqrt(q));
}

function spineAt(t: number): readonly [number, number, number, number, number] {
  const i = Math.max(1, Math.min(KN - 1, Math.round(t * KN)));
  const tx = KSX[i + 1] - KSX[i - 1];
  const ty = KSY[i + 1] - KSY[i - 1];
  const l = Math.hypot(tx, ty) || 1;
  return [KSX[i], KSY[i], KSZ[i], tx / l, ty / l]; // tangent points head -> tail
}

interface VeilFin {
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly dx: number;
  readonly dy: number;
  readonly L: number;
  readonly half: number;
  readonly rays: number;
  readonly notch: boolean;
  readonly ph: number;
  readonly isDorsal?: boolean;
}

const KOI_FINS: VeilFin[] = [];
function addVeilFin(
  rx: number, ry: number, rz: number,
  dx: number, dy: number,
  L: number, half: number, rays: number, notch: boolean, ph: number, isDorsal = false,
): void {
  const l = Math.hypot(dx, dy) || 1;
  KOI_FINS.push({ rx, ry, rz, dx: dx / l, dy: dy / l, L, half, rays, notch, ph, isDorsal });
}

// Flowing pectoral and pelvic veil fins (exact Before-plate placement, enhanced silhouette)
for (const [t, back, out, L, half, rays] of [
  [0.21, 0.56, 0.86, 39, 0.64, 12],
  [0.54, 0.84, 0.54, 23, 0.52, 9],
] as const) {
  const [x, y, z, tx, ty] = spineAt(t);
  const r = koiRad(t) * 0.72;
  for (const s of [-1, 1]) {
    addVeilFin(
      x - ty * s * r,
      y + tx * s * r,
      z - 4,
      tx * back - ty * s * out,
      ty * back + tx * s * out,
      L,
      half,
      rays,
      false,
      s * 1.4 + t * 7,
    );
  }
}

// Grand forked bilobed caudal tail-fin sweeping into upper-left sky
const KTAIL = spineAt(1);
addVeilFin(KSX[KN] - KTAIL[3] * 3, KSY[KN] - KTAIL[4] * 3, KSZ[KN], KTAIL[3], KTAIL[4], 84, 1.06, 19, true, 3.1);
const KHEAD = spineAt(0.03);

// Closest-point query along 3D Koi spine
interface KoiEval {
  readonly hit: boolean;
  readonly sd: number;
  readonly t: number;
  readonly s: number;
  readonly w: number; // signed lateral normalized -1..1
  readonly rad: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly depthZ: number;
  readonly gillRelief: number;
  readonly eyeDist: number;
  readonly eyeSide: number;
}

function evalKoiBody3D(px: number, py: number): KoiEval {
  // Fast bounding box reject around Koi body
  if (px < 86 || px > 362 || py < 74 || py > 202) {
    return { hit: false, sd: 1e6, t: 0, s: 0, w: 0, rad: 1, nx: 0, ny: 0, nz: 1, depthZ: -100, gillRelief: 0, eyeDist: 99, eyeSide: 0 };
  }
  let sd = 1e9;
  let bestT = 0;
  let bestS = 0;
  let bestLa = 0;
  let bestRad = 1;
  let bestTx = 1;
  let bestTy = 0;
  let bestZ = 0;

  for (let i = 0; i < KN; i++) {
    const ax = KSX[i], ay = KSY[i], bx = KSX[i + 1], by = KSY[i + 1];
    const d = seg2D(px, py, ax, ay, bx, by);
    const tt = (i + SEG_H) / KN;
    const r = koiRad(tt);
    if (d - r < sd) {
      sd = d - r;
      bestT = tt;
      bestRad = r;
      bestS = KSL[i] + SEG_H * (KSL[i + 1] - KSL[i]);
      const dx = bx - ax;
      const dy = by - ay;
      const l = Math.hypot(dx, dy) || 1;
      bestTx = dx / l;
      bestTy = dy / l;
      const cr = dx * (py - ay) - dy * (px - ax);
      bestLa = cr < 0 ? -d : d;
      bestZ = KSZ[i] + SEG_H * (KSZ[i + 1] - KSZ[i]);
    }
  }

  if (sd >= 1.6) {
    return { hit: false, sd, t: 0, s: 0, w: 0, rad: 1, nx: 0, ny: 0, nz: 1, depthZ: -100, gillRelief: 0, eyeDist: 99, eyeSide: 0 };
  }

  const w = cl(bestLa / bestRad, -1, 1);
  // Sculpted anatomical cross-section: gently arched dorsal spine ridge + full cheeks + rounded ventral belly
  const zDome = Math.sqrt(Math.max(0.002, 1 - w * w));
  const dorsalArch = 0.16 * exp(-sq(w / 0.32)) * ss(0.12, 0.30, bestT) * ss(0.95, 0.72, bestT);
  const gillCurve = bestT - (0.142 + 0.036 * w * w);
  const gillRelief =
    Math.abs(w) < 0.90 && Math.abs(gillCurve) < 0.022
      ? sin(((gillCurve + 0.022) / 0.044) * PI) * (gillCurve < 0 ? 1 : -0.65)
      : 0;

  // Raised orbital eye mounds near snout flanks
  let eyeDist = 99;
  let eyeSide = 0;
  let eyeNx = 0;
  let eyeNy = 0;
  for (const sgn of [-1, 1]) {
    const ex = KHEAD[0] - KHEAD[4] * sgn * 13.8 + KHEAD[3] * 2.5;
    const ey = KHEAD[1] + KHEAD[3] * sgn * 13.8 + KHEAD[4] * 2.5;
    const de = Math.hypot(px - ex, py - ey);
    if (de < eyeDist) {
      eyeDist = de;
      eyeSide = sgn;
      if (de < 5.5) {
        eyeNx = (px - ex) / 5.5;
        eyeNy = (py - ey) / 5.5;
      }
    }
  }

  // Local 3D tangent frame: tangent T = (bestTx, bestTy, 0), lateral N_lat = (-bestTy, bestTx, 0)
  const lx = -bestTy;
  const ly = bestTx;
  // Normal derivative from cross-section dome + dorsal crest + gill plate bevel + eye dome
  let nx = lx * (w * 0.94 - dorsalArch * w * 1.4) + bestTx * (gillRelief * 0.42);
  let ny = ly * (w * 0.94 - dorsalArch * w * 1.4) + bestTy * (gillRelief * 0.42);
  let nz = zDome * 0.96 + 0.18;

  // Snout dome wrap forward along -tangent
  if (bestT < 0.12) {
    const snoutW = ss(0.12, 0.0, bestT);
    nx -= bestTx * snoutW * 0.72;
    ny -= bestTy * snoutW * 0.72;
  }
  // Subtle scale relief perturbation along 3D flank for authentic normals_shadow & geometry clay texture
  if (bestT > 0.16 && bestT < 0.92 && Math.abs(w) < 0.86) {
    const lane = (w * bestRad) / 5.1;
    const row = Math.floor(lane);
    const fx = frac(bestS / 6.4 + (row & 1 ? 0.5 : 0));
    const fy = frac(lane) - 0.5;
    const sc = Math.hypot(fx - 0.12, fy * 1.12);
    if (sc < 0.76) {
      const bevel = ss(0.55, 0.74, sc) * (1 - ss(0.74, 0.78, sc));
      nx -= bestTx * bevel * 0.18;
      ny -= bestTy * bevel * 0.18;
    }
  }
  if (eyeDist < 4.8) {
    const ew = ss(4.8, 2.2, eyeDist);
    nx = mix(nx, eyeNx * 0.88, ew);
    ny = mix(ny, eyeNy * 0.88, ew);
    nz = mix(nz, Math.sqrt(Math.max(0.08, 1 - eyeNx * eyeNx - eyeNy * eyeNy)), ew);
  }
  const [unx, uny, unz] = unit3(nx, ny, nz);

  return {
    hit: true,
    sd,
    t: bestT,
    s: bestS,
    w,
    rad: bestRad,
    nx: unx,
    ny: uny,
    nz: unz,
    depthZ: bestZ + zDome * bestRad * 0.85,
    gillRelief,
    eyeDist,
    eyeSide,
  };
}

interface FinEval {
  readonly hit: boolean;
  readonly fr: number; // radial 0..1 from root to tip
  readonly rayVal: number; // 0..1 fin ray ridge
  readonly edgeDist: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly depthZ: number;
  readonly isTail: boolean;
}

function evalKoiFins3D(px: number, py: number): FinEval {
  let best: FinEval = { hit: false, fr: 0, rayVal: 0, edgeDist: 99, nx: 0, ny: 0, nz: 1, depthZ: -100, isTail: false };
  for (let i = 0; i < KOI_FINS.length; i++) {
    const f = KOI_FINS[i];
    const qx = px - f.rx;
    const qy = py - f.ry;
    const al = qx * f.dx + qy * f.dy;
    const r = Math.hypot(qx, qy);
    if (al <= -3 || r > f.L * 1.12) continue;
    const ac = qy * f.dx - qx * f.dy;
    const waveOff = 0.14 * sin(r * 0.075 + f.ph);
    const a = atan2(ac, Math.max(0.1, al)) + waveOff;
    const q = Math.abs(a) / f.half;
    if (q >= 1) continue;
    const q4 = q * q * q * q;
    let Lr = f.notch
      ? f.L * (0.48 + 0.52 * sin(q * PI * 0.82)) * Math.sqrt(Math.max(0, 1 - q4 * q4))
      : f.L * Math.sqrt(Math.max(0, 1 - q4)) * (0.86 + 0.14 * cos(q * 3));
    Lr += 4.2 * (noise(a * 6.5 + f.ph * 5, 1.7) - 0.5);
    const edgeDist = Lr - r;
    if (edgeDist < 0) continue;

    const fr = cl01(r / Math.max(1, Lr));
    // Undulating 3D silk veil folds + delicate radiating bone rays
    const foldPhase = a * 4.5 + r * 0.065 + f.ph;
    const rayWave = cos(a * f.rays);
    const rayVal = ss(0.68, 0.96, Math.abs(rayWave)) * ss(0.06, 0.22, fr);
    const perpX = -f.dy;
    const perpY = f.dx;
    const slopeAcross = 0.42 * cos(foldPhase) * (0.35 + 0.65 * fr) + 0.22 * sin(a * f.rays) * rayVal;
    const slopeAlong = -0.22 * sin(r * 0.055 + f.ph) * fr;
    const [nx, ny, nz] = unit3(perpX * slopeAcross + f.dx * slopeAlong, perpY * slopeAcross + f.dy * slopeAlong, 0.88);
    const zHere = f.rz + 8 * sin(foldPhase) * fr;

    if (!best.hit || zHere > best.depthZ) {
      best = { hit: true, fr, rayVal, edgeDist, nx, ny, nz, depthZ: zHere, isTail: f.notch };
    }
  }
  return best;
}

// ============================================================================
// 3. 3D LUNAR RELIEF (ORGANIC ASYMMETRIC MARIA + HIGHLAND CRATER RIMS)
// ============================================================================
function lunarHeightAt(nx: number, ny: number, nz: number, rx: number, ry: number): number {
  const u = rx / LEGACY_SCALE;
  const v = ry / LEGACY_SCALE;
  const wx = nx + 0.13 * (fbm(u * 0.052 + 4.2, v * 0.052 + 1.7) - 0.5);
  const wy = ny + 0.13 * (fbm(u * 0.052 + 9.1, v * 0.052 + 6.3) - 0.5);
  const lobe = (cx: number, cy: number, ax: number, ay: number, rot: number, depth: number): number => {
    const c = cos(rot), sn = sin(rot), dx = wx - cx, dy = wy - cy;
    const qx = (dx * c + dy * sn) / ax;
    const qy = (-dx * sn + dy * c) / ay;
    const q2 = qx * qx + qy * qy;
    if (q2 >= 1) return 0;
    const t = 1 - q2;
    return depth * t * Math.sqrt(t);
  };
  let mare =
    lobe(-0.26, -0.18, 0.44, 0.34, 0.42, 0.46) +
    lobe(0.14, -0.12, 0.28, 0.23, -0.35, 0.42) +
    lobe(0.32, 0.11, 0.31, 0.22, 0.55, 0.38) +
    lobe(0.58, -0.06, 0.16, 0.21, 0.18, 0.44) +
    lobe(-0.08, 0.26, 0.25, 0.16, -0.22, 0.28);
  mare = Math.min(0.64, mare) * (0.80 + 0.36 * fbm(u * 0.085 + 11, v * 0.085 + 3));

  // Sculpted highland craters with raised rims & sunken bowls
  const crater = (cx: number, cy: number, cr: number, amp: number): number => {
    const dx = nx - cx;
    const dy = (ny - cy) / Math.max(0.38, nz);
    const d = Math.hypot(dx, dy) / cr;
    if (d > 1.35) return 0;
    const bowl = -amp * ss(0.92, 0.15, d);
    const rim = amp * 0.72 * exp(-sq((d - 0.96) / 0.16));
    return bowl + rim;
  };
  const craters =
    crater(-0.12, 0.44, 0.16, 0.30) +
    crater(0.38, -0.38, 0.11, 0.20) +
    crater(-0.48, 0.18, 0.13, 0.22);

  return -mare * 0.55 + craters;
}

// ============================================================================
// 4. 3D RAYMARCHED SDF ROOFTOP ASTRONOMER (VICTORIAN SILHOUETTE + TELESCOPE)
// ============================================================================
// Anchored at exact 1.5x Before-plate rooftop stance (rx = 357, ry = 294 ground)
const ASTRO_X = 357;
const ASTRO_Y = 294;
const ASTRO_SCALE = 68; // world units -> reference pixels

// Material IDs inside Astronomer SDF
const AM_COAT = 1;
const AM_SCARF = 2;
const AM_SCOPE = 3;
const AM_SCOPE_RING = 4;
const AM_HATBAND = 5;
const AM_SKIN = 6;

let ASTRO_MAT = AM_COAT;

function evalAstronomerSDF(px: number, py: number, pz: number): number {
  // Local space: (0,0,0) = feet on terrace parapet, +Y = UP, +X = right, +Z = toward viewer
  // Slight heroic 3/4 turn facing left-upward toward the Koi Comet
  let d = 1e6;
  let mat = AM_COAT;
  const pick = (cand: number, m: number): void => {
    if (cand < d) {
      d = cand;
      mat = m;
    }
  };

  // Boots & tailored trouser legs (planted firmly on parapet)
  const legL = sdCap3D(px, py, pz, -0.055, 0.03, 0.02, -0.04, 0.20, 0.01, 0.030, 0.036);
  const legR = sdCap3D(px, py, pz, 0.075, 0.03, -0.02, 0.045, 0.20, -0.01, 0.030, 0.036);
  const bootL = sdEll3D(px + 0.072, py - 0.022, pz - 0.02, 0.048, 0.022, 0.030);
  const bootR = sdEll3D(px - 0.058, py - 0.022, pz + 0.02, 0.045, 0.022, 0.030);
  pick(Math.min(legL, legR, bootL, bootR), AM_COAT);

  // Billowing tailored Victorian overcoat with subtle 3D vertical drapery folds
  const coatT = cl01((py - 0.14) / 0.44);
  const coatCx = mix(0.035, -0.005, coatT);
  const coatRx = mix(0.165, 0.095, coatT) + 0.014 * sin(atan2(pz, px - coatCx) * 5 + 0.7) * (1 - coatT);
  const coatRz = mix(0.115, 0.082, coatT);
  const coatBody = Math.max(
    Math.hypot((px - coatCx) / coatRx, pz / coatRz) * Math.min(coatRx, coatRz) - Math.min(coatRx, coatRz),
    Math.max(0.135 - py, py - 0.59),
  );
  // Broad sculpted shoulders & capelet mantle
  const shoulders = sdEll3D(px + 0.004, py - 0.555, pz, 0.125, 0.075, 0.092);
  const coat = smin(coatBody, shoulders, 0.045);
  pick(coat, AM_COAT);

  // Raised arms gripping the brass hand-telescope aimed up-left at the Koi Comet
  const armFront = sdCap3D(px, py, pz, -0.05, 0.54, 0.055, -0.175, 0.62, 0.045, 0.034, 0.026);
  const forearm = sdCap3D(px, py, pz, -0.175, 0.62, 0.045, -0.24, 0.675, 0.035, 0.025, 0.022);
  const armBack = sdCap3D(px, py, pz, 0.03, 0.54, -0.045, -0.14, 0.615, -0.01, 0.032, 0.025);
  pick(smin(Math.min(armFront, forearm), armBack, 0.02), AM_COAT);

  // Sculpted 3/4-left head & noble chin tilted ~22 deg upward gazing through telescope
  const neck = sdCap3D(px, py, pz, 0.0, 0.58, 0.0, -0.015, 0.655, 0.005, 0.036, 0.034);
  const cranium = sdEll3D(px + 0.016, py - 0.71, pz, 0.068, 0.078, 0.068);
  const jaw = sdEll3D(px + 0.048, py - 0.688, pz - 0.008, 0.046, 0.042, 0.042);
  const nose = sdCap3D(px, py, pz, -0.062, 0.715, 0.012, -0.092, 0.728, 0.014, 0.014, 0.009);
  const head = smin(smin(neck, cranium, 0.025), smin(jaw, nose, 0.016), 0.02);
  pick(head, AM_SKIN);

  // Tall Victorian stovepipe top hat (tilted gently back with head)
  const hcx = px + 0.002;
  const hcy = py - 0.775;
  const tiltC = cos(-0.14);
  const tiltS = sin(-0.14);
  const hx = hcx * tiltC - hcy * tiltS;
  const hy = hcx * tiltS + hcy * tiltC;
  // Curved elliptical brim
  const brimCurve = 0.018 * sq(hx / 0.14);
  const brim = Math.max(
    Math.hypot(hx / 0.148, pz / 0.118) * 0.118 - 0.118,
    Math.abs(hy - brimCurve) - 0.014,
  );
  // Gently flared stovepipe crown
  const crownT = cl01(hy / 0.175);
  const crownR = mix(0.072, 0.084, crownT);
  const crown = Math.max(Math.hypot(hx, pz) - crownR, Math.max(-hy, hy - 0.175)) - 0.006;
  pick(smin(brim, crown, 0.012), AM_COAT);

  // Crisp Fluorescent-Red silk hatband wrapping the crown base
  const hatband = Math.max(Math.hypot(hx, pz) - 0.078, Math.abs(hy - 0.028) - 0.018);
  pick(hatband, AM_HATBAND);

  // Wind-swept 3D Fluorescent-Red scarf fluttering gracefully to the right
  const scarfCollar = sdEll3D(px - 0.004, py - 0.612, pz, 0.082, 0.032, 0.078);
  // Two trailing scarf ribbons rippling in the night breeze
  let scarfTail = 1e6;
  const segs = 5;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const x0 = 0.055 + t0 * 0.34;
    const y0 = 0.605 + 0.045 * t0 + 0.028 * sin(t0 * 5.2 + 0.4);
    const z0 = 0.025 + 0.035 * cos(t0 * 4.1);
    const x1 = 0.055 + t1 * 0.34;
    const y1 = 0.605 + 0.045 * t1 + 0.028 * sin(t1 * 5.2 + 0.4);
    const z1 = 0.025 + 0.035 * cos(t1 * 4.1);
    scarfTail = Math.min(scarfTail, sdCap3D(px, py, pz, x0, y0, z0, x1, y1, z1, mix(0.029, 0.011, t0), mix(0.029, 0.011, t1)));
  }
  pick(smin(scarfCollar, scarfTail, 0.015), AM_SCARF);

  // Tapered 3D Brass Hand-Telescope pointed up-left toward the Koi Comet
  const ax = -0.095, ay = 0.695, az = 0.035;
  const bx = -0.495, by = 0.995, bz = 0.065;
  const scopeTube = sdCap3D(px, py, pz, ax, ay, az, bx, by, bz, 0.022, 0.045);
  // Stepped brass draw-tube collars along telescope
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const sh = cl01((pax * bax + pay * bay + paz * baz) / l2);
  const ringBand = Math.abs(frac(sh * 4.5 + 0.15) - 0.5) < 0.085 && sh > 0.12 && sh < 0.96;
  const ringR = mix(0.022, 0.045, sh) + (ringBand ? 0.006 : 0);
  const dTube = Math.hypot(pax - bax * sh, pay - bay * sh, paz - baz * sh) - ringR;
  const scopeFinal = Math.min(scopeTube, dTube);
  pick(scopeFinal, ringBand ? AM_SCOPE_RING : AM_SCOPE);

  ASTRO_MAT = mat;
  return d;
}

interface AstroHit {
  readonly hit: boolean;
  readonly mat: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly rimLeft: number;
  readonly ao: number;
}

function raymarchAstronomer(rx: number, ry: number): AstroHit {
  // Tight screen-space bounding box around astronomer + brass telescope + fluttering scarf
  if (rx < 312 || rx > 395 || ry < 214 || ry > 298) {
    return { hit: false, mat: 0, nx: 0, ny: 0, nz: 1, rimLeft: 0, ao: 1 };
  }
  const lx = (rx - ASTRO_X) / ASTRO_SCALE;
  const ly = (ASTRO_Y - ry) / ASTRO_SCALE; // +Y up
  // Orthographic ray marching from z = +0.55 toward z = -0.45
  let z = 0.52;
  let hit = false;
  for (let step = 0; step < 34; step++) {
    const d = evalAstronomerSDF(lx, ly, z);
    if (d < 0.0022) {
      hit = true;
      break;
    }
    z -= d;
    if (z < -0.42) break;
  }
  if (!hit) return { hit: false, mat: 0, nx: 0, ny: 0, nz: 1, rimLeft: 0, ao: 1 };

  const mat = ASTRO_MAT;
  const eps = 0.0045;
  const gx = evalAstronomerSDF(lx + eps, ly, z) - evalAstronomerSDF(lx - eps, ly, z);
  const gy = evalAstronomerSDF(lx, ly + eps, z) - evalAstronomerSDF(lx, ly - eps, z);
  const gz = evalAstronomerSDF(lx, ly, z + eps) - evalAstronomerSDF(lx, ly, z - eps);
  // Convert normal to screen space (+X right, +Y down, +Z toward viewer)
  const [nx, ny, nz] = unit3(gx, -gy, gz);

  // Quick 2-tap AO along surface normal
  const ao1 = cl01(evalAstronomerSDF(lx + nx * 0.04, ly - ny * 0.04, z + nz * 0.04) / 0.04);
  const ao2 = cl01(evalAstronomerSDF(lx + nx * 0.11, ly - ny * 0.11, z + nz * 0.11) / 0.11);
  const ao = 0.45 + 0.55 * (0.6 * ao1 + 0.4 * ao2);

  // Left-facing lunar/observatory silhouette rim light
  const rimLeft = cl01(ss(0.18, 0.78, -nx) * (1 - nz * 0.65));
  return { hit: true, mat, nx, ny, nz, rimLeft, ao };
}

// ============================================================================
// 5. BOTANICAL GLASSHOUSE PALMS & FOREGROUND 3D MONSTERA LEAVES
// ============================================================================
function evalConservatoryPalms(rx: number, ry: number): { readonly hit: boolean; readonly nx: number; readonly ny: number; readonly nz: number } {
  const palms: readonly (readonly [number, number, number, number])[] = [
    [105, 306, 96, 252],
    [168, 306, 177, 264],
    [138, 306, 135, 279],
  ];
  for (let pi = 0; pi < palms.length; pi++) {
    const [bx, by, tx, ty] = palms[pi];
    const dt = seg2D(rx, ry, bx, by, tx, ty);
    const trunkR = 3.3 - 1.3 * SEG_H;
    if (dt < trunkR) {
      const side = cl((rx - (bx + (tx - bx) * SEG_H)) / Math.max(0.5, trunkR), -1, 1);
      const [nx, ny, nz] = unit3(side * 0.85, -0.15, Math.sqrt(Math.max(0.05, 1 - side * side)));
      return { hit: true, nx, ny, nz };
    }
    for (let k = 0; k < 7; k++) {
      const a = -PI / 2 + (k - 3) * 0.48;
      const L = (33 - Math.abs(k - 3) * 2.3) * (pi === 2 ? 0.88 : 1.0);
      const ca = cos(a);
      const sa = sin(a);
      let px = tx;
      let py = ty;
      for (let j = 1; j <= 5; j++) {
        const s = j / 5;
        const fx = tx + ca * s * L;
        const fy = ty + sa * s * L + 13.5 * s * s;
        const d = seg2D(rx, ry, px, py, fx, fy);
        const sv = (j - 1 + SEG_H) / 5;
        const frondW = (3.5 * (1 - sv) + 0.75) * (0.76 + 0.24 * Math.abs(sin(sv * 35)));
        if (d < frondW) {
          const [nx, ny, nz] = unit3(ca * 0.45, sa * 0.45 - 0.25, 0.85);
          return { hit: true, nx, ny, nz };
        }
        px = fx;
        py = fy;
      }
    }
  }
  return { hit: false, nx: 0, ny: 0, nz: 1 };
}

interface LeafHit {
  readonly hit: boolean;
  readonly vein: boolean;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly q: number;
}

function evalMonsteraLeaf3D(rx: number, ry: number, x0: number, y0: number, ang: number, L: number, W: number): LeafHit {
  const c = cos(ang);
  const sn = sin(ang);
  const qx = rx - x0;
  const qy = ry - y0;
  const al = qx * c + qy * sn;
  const ac = qy * c - qx * sn;
  const x = al / L;
  if (x <= 0 || x >= 1) return { hit: false, vein: false, nx: 0, ny: 0, nz: 1, q: 1 };
  const hw = W * Math.sqrt(Math.max(0, sin(PI * x))) * (x < 0.12 ? 0.58 + 3.5 * x : 1);
  const aw = Math.abs(ac);
  const q = aw / Math.max(0.5, hw);
  if (q >= 1) return { hit: false, vein: false, nx: 0, ny: 0, nz: 1, q: 1 };

  // Authentic tropical monstera fenestrations (slits + elliptical holes letting observatory windows peek through)
  const vt = frac((al - aw * 0.74) / 12.8);
  if ((q > 0.46 && q < 0.80 && Math.abs(vt - 0.5) < 0.17) || (q > 0.84 && Math.abs(vt - 0.5) < 0.08)) {
    return { hit: false, vein: false, nx: 0, ny: 0, nz: 1, q: 1 };
  }
  const midrib = aw < 1.35 * (1 - 0.45 * x);
  const latVein = vt < 0.085 && q < 0.92;
  const vein = midrib || latVein;
  // 3D arched camber normal across blade + raised vein bevel
  const camberX = (ac / Math.max(1, hw)) * 0.62;
  const camberY = (x - 0.42) * 0.48;
  const veinBump = vein ? 0.28 : 0;
  const wx = c * camberY - sn * camberX;
  const wy = sn * camberY + c * camberX;
  const [nx, ny, nz] = unit3(wx, wy, 0.85 + veinBump);
  return { hit: true, vein, nx, ny, nz, q };
}

function roofTopRef(rx: number): number {
  // Exact 1.5x of legacy roofTop(u): u < 200 -> 196 + (200-u)*0.62; u > 290 -> 196 + (u-290)*0.9; else 196
  const u = rx / LEGACY_SCALE;
  const v = u < 200 ? 196 + (200 - u) * 0.62 : u > 290 ? 196 + (u - 290) * 0.9 : 196;
  return v * LEGACY_SCALE;
}

// ============================================================================
// 6. BURNT THERMAL-STENCIL 2-DRUM RISOGRAPH FM ENGINE (ZERO POLKA-DOTS, ZERO TV-SNOW)
// ============================================================================
/**
 * High-Clarity Burnt Risograph Tonal Curve (adapted from Sakugra B10 print core):
 *  - Deadzones eliminate glitches & TV-snow: `d <= 0.08` -> pure Cotton White (`0.0`);
 *    `d >= 0.85` -> 100% solid saturated Soy-Blue / Red (`1.0`).
 *  - Focal clarity (`c` in 0..1) tightens the stochastic midtone band so silhouettes & type stay razor-crisp.
 */
function shapeRisoDensity(d: number, clarity: number): number {
  if (d <= 0.08) return 0;
  if (d >= 0.85) return 1;
  const lo = 0.08 + 0.22 * clarity;
  const hi = 0.85 - 0.20 * clarity;
  const t = cl01((d - lo) / Math.max(0.05, hi - lo));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates a single Risograph ink drum's binary/velvet burn coverage using coherent
 * thermal-stencil FM micro-grain (R2 low-discrepancy quasirandom screen on a ~1.7px
 * master-mesh lattice so burned pores feel organic & tactile without isolated 1px noise).
 */
function evalBurntRisoDrum(
  d: number,
  mode: number,
  clarity: number,
  rx: number,
  ry: number,
  drum: 0 | 1,
  refPerPx: number,
): boolean {
  if (d <= 0.02) return false;
  const seed = drum === 0 ? 1 : 2;
  // Authentic Risograph drum ink starvation streak (gentle vertical roller variation)
  const streak = 0.968 + 0.050 * noise(rx * 0.045 + seed * 3.1, ry * 0.34);

  if (mode === SM_CRISP || clarity >= 0.85) {
    return cl01(d * streak) >= 0.48;
  }

  if (mode === SM_CANAL) {
    if (clarity > 0.45) return d >= 0.5;
    // Coherent horizontal-wave-aligned R2 FM grain so shimmer crests sear bright coral & troughs stay rich Soy-Blue
    const gx = Math.floor(rx * 0.58);
    const gy = Math.floor(ry * 0.88);
    const fm = frac(gx * 0.7548776662 + gy * 0.569840291 + 0.30 * hash2(gx + seed * 977, gy, seed));
    const shaped = shapeRisoDensity(d, 0.25) * streak;
    return shaped >= 0.99 ? true : shaped > 0.01 && shaped > fm;
  }

  // Scale-aware thermal-burned master-stencil FM grain:
  // Keeps crisp ~1.65px organic thermal pores at 480x360 AND stays razor-fine (~1.7px output) at 960x720!
  const outGrainPx = mode === SM_WASH ? 1.75 : 1.65;
  const grainPitch = Math.max(0.82, Math.min(1.75, refPerPx * outGrainPx));
  const warpX = 0.28 * (noise(rx * 0.09 + seed * 7, ry * 0.09) - 0.5);
  const warpY = 0.28 * (noise(rx * 0.09 - seed * 5, ry * 0.09 + 4.3) - 0.5);
  const ux = Math.floor((rx + warpX) / grainPitch);
  const uy = Math.floor((ry + warpY) / grainPitch);
  const fm = frac(ux * 0.7548776662 + uy * 0.569840291 + 0.34 * hash2(ux + seed * 977, uy - seed * 31, seed));

  const effC = mode === SM_WASH ? Math.max(clarity, 0.35) : clarity;
  // Solid dark ink deadzone: eliminates unintended white pinholes on deep Soy-Blue sky, masonry & rooftop
  if (d >= 0.88) return true;
  const shaped = shapeRisoDensity(d, effC) * streak;
  return shaped >= 0.992 ? true : shaped > 0.008 && shaped > fm;
}

// ============================================================================
// 7. MAIN V14 RENDER PIPELINE (3D G-BUFFER + 2-DRUM MISREGISTERED RISO PRESS)
// ============================================================================
function renderB10(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = Math.max(16, Math.round(width));
  const H = Math.max(16, Math.round(height));
  const asp = W / H;
  const showHud = opts.hud !== false;
  const passPeel = opts.passPeel ?? 'print';
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  // Aspect-safe framing: keep exact 4:3 framing on 4:3; gently adapt on tall 9:16 or wide 16:9
  const effOpts: ShowcaseRenderOptions =
    opts.cam || opts.aspectMode === 'contain'
      ? opts
      : asp < 1
        ? { ...opts, cam: { zoom: 1 - 0.34 * cl01((1 - asp) / (1 - 9 / 16)), panX: 7 * cl01((1 - asp) / (1 - 9 / 16)) } }
        : asp > 4 / 3 + 0.01
          ? { ...opts, cam: { zoom: 1 - 0.12 * cl01((asp - 4 / 3) / (16 / 9 - 4 / 3)), panY: 3 * cl01((asp - 4 / 3) / (16 / 9 - 4 / 3)) } }
          : opts;

  const { s, ox, oy } = showcaseView(W, H, effOpts, REF_W, REF_H);
  const rxMin = ox;
  const rxMax = ox + W * s;
  const ryMin = oy;
  const ryMax = oy + H * s;
  const vIn1Legacy = ryMax / LEGACY_SCALE;

  // Masthead layout (crisp vector Swiss grotesk poster typography inside open upper Soy-Blue sky, clear of Moon!)
  const titleOpts = { capHeightPx: 18.5, weight: 0.21, trackingFrac: 0.17 } as const;
  const subOpts = { capHeightPx: 7.8, weight: 0.19, trackingFrac: 0.21 } as const;
  const titleMetrics = measureGroteskText('KOI COMET', titleOpts);
  const subMetrics = measureGroteskText('OBSERVATORY NO. 10', subOpts);
  const mastCenterX = cl(214, rxMin + titleMetrics.widthPx * 0.56 + 12, rxMax - titleMetrics.widthPx * 0.56 - 12);
  const mastTopY = Math.max(ryMin + 17, 17);
  const titleX0 = mastCenterX - titleMetrics.widthPx * 0.5;
  const titleY0 = mastTopY;
  const subX0 = mastCenterX - subMetrics.widthPx * 0.5;
  const subY0 = titleY0 + 23.0;

  // Foreground monstera anchors (anchored gracefully to bottom-left of active sheet)
  const leafAnchorY = Math.max(354, ryMax + 8);
  const leaf1X = Math.max(8, rxMin + 4);
  const leaf2X = Math.max(76, rxMin + 72);

  // Allocate G-buffers (dual Risograph drums + passPeel buffers)
  const N = W * H;
  const isPrint = passPeel === 'print';
  const drumB = isPrint ? new Float32Array(N) : null;
  const drumR = isPrint ? new Float32Array(N) : null;
  const modeB = isPrint ? new Uint8Array(N) : null;
  const modeR = isPrint ? new Uint8Array(N) : null;
  const clarB = isPrint ? new Float32Array(N) : null;
  const clarR = isPrint ? new Float32Array(N) : null;
  const out = new Uint8Array(N * 4);

  // ==========================================================================
  // PASS 1: FULL 3D G-BUFFER EVALUATION (ALBEDO, NORMALS, CLAY, DUAL RISO DRUMS)
  // ==========================================================================
  for (let py = 0; py < H; py++) {
    const ry = oy + (py + 0.5) * s;
    const vLeg = ry / LEGACY_SCALE;
    const rowOff = py * W;

    for (let px = 0; px < W; px++) {
      const rx = ox + (px + 0.5) * s;
      const uLeg = rx / LEGACY_SCALE;
      const idx = rowOff + px;

      // Default background: Deep saturated Royal Soy-Blue upper night sky burning cleanly down into
      // luminous warm cotton-paper & fiery Fluorescent-Red ember mist near the observatory, lanterns & rooftops!
      const skyGrad = cl01((ry - Math.min(12, ryMin)) / Math.max(250, 315 - Math.min(12, ryMin)));
      const cloudSoft = fbm(rx * 0.012 + 2.3, ry * 0.024 + 1.1);
      // Upper sky (>= 0.92) locks 100% solid saturated Royal Soy-Blue (zero stray pinholes -> clean negative space!),
      // then burns smoothly through thermal FM grain toward luminous cotton paper behind the lanterns & astronomer!
      const horizonBurn = ss(0.45, 0.98, skyGrad);
      let B = 0.93 - 0.74 * horizonBurn * horizonBurn - 0.09 * horizonBurn * ss(0.38, 0.78, cloudSoft);
      let R = 0.0;
      let mB = horizonBurn > 0.08 ? SM_BURNT_FM : SM_WASH;
      let mR = SM_BURNT_FM;
      let cB = 0;
      let cR = 0;

      // 3D G-buffer values for Base Tone / Normals / Geometry Clay passes
      let alR = 0.09, alG = 0.19, alB = 0.35; // Deep indigo night sky
      let nx = 0, ny = 0, nz = 1;
      let clayAo = 0.72;
      let clayLit = 0.20 + 0.10 * (1 - skyGrad);

      // Scorching warm conservatory glow burning out above the glasshouse dome (carves blue so ember pops!)
      const dDomeSq = sq(rx - DX) + sq(ry - DY);
      const domeGlow = exp(-dDomeSq / 10500) * (0.64 + 0.12 * bodyEnergy);
      if (domeGlow > 0.04 && ry < 312) {
        R = Math.max(R, domeGlow * 0.90);
        B = Math.max(0.14, B - domeGlow * 0.62);
        mB = SM_BURNT_FM;
        mR = SM_BURNT_FM;
      }

      // Electric Fluorescent-Red burnt-ember moon corona (just like the hot ember bloom in B10 reels!)
      const mdx = rx - MX;
      const mdy = ry - MY;
      const dm = Math.hypot(mdx, mdy);
      if (dm > MR && dm < MR + 58) {
        const halo = exp(-(dm - MR) / 18.0) * (0.86 + 0.12 * transient);
        R = Math.max(R, halo);
        // Carve Soy-Blue right along the scorching moon rim so the corona burns blazing coral-red, not muddy plum!
        B = Math.min(B, mix(0.88, 0.26, halo * halo));
        mB = SM_BURNT_FM;
        mR = SM_BURNT_FM;
        alR = mix(alR, 0.76, halo * 0.45);
        alG = mix(alG, 0.28, halo * 0.45);
        alB = mix(alB, 0.25, halo * 0.45);
      }

      // Restrained celestial chart: 2 crisp dashed Fluorescent-Red orbital declination rings + minimal compass ticks
      const ma = atan2(mdy, mdx);
      if (dm > MR + 18 && dm < 215) {
        for (const ri of [112, 152]) {
          if (Math.abs(dm - ri) < 0.85 && frac((ma * ri) / 15) < 0.46) {
            R = Math.max(R, 0.82);
            mR = SM_CRISP;
            cR = 0.85;
          }
        }
        // Subtle 12-hour cardinal tick marks along the outer orbital ring
        const spokeAng = Math.abs(frac(ma / (TAU / 12) + 0.5) - 0.5) * (TAU / 12) * dm;
        if (spokeAng < 0.62 && Math.abs(dm - 152) < 5.2) {
          R = Math.max(R, 0.78);
          mR = SM_CRISP;
          cR = 0.85;
        }
      }

      // Restrained, poetic stars: crisp 4-point paper-knockout stars & rare Fluorescent-Red glints (skip masthead zone!)
      const inMastZone = ry >= titleY0 - 8 && ry <= subY0 + 18 && rx >= titleX0 - 16 && rx <= titleX0 + titleMetrics.widthPx + 16;
      if (ry < 292 && !inMastZone) {
        const cell = 28;
        const cx = Math.floor(rx / cell);
        const cy = Math.floor(ry / cell);
        const h = hash2(cx, cy, 77);
        if (h < 0.30) {
          const sx = cx * cell + 6 + (cell - 12) * hash2(cx + 5, cy, 13);
          const sy = cy * cell + 6 + (cell - 12) * hash2(cx, cy + 3, 29);
          const ax = Math.abs(rx - sx);
          const ay = Math.abs(ry - sy);
          const dr = Math.hypot(ax, ay);
          if (h < 0.065) {
            // Crisp 4-point celestial sparkle (connected cross arms >= 1.6px thick so zero salt-pepper bleed)
            const starCross = (ax < 0.85 && ay < 5.0) || (ay < 0.85 && ax < 5.0);
            if (dr < 1.65) {
              B = 0; R = 0; cB = 1; cR = 1; mB = SM_CRISP; mR = SM_CRISP;
              alR = 0.96; alG = 0.94; alB = 0.90;
            } else if (starCross) {
              B = 0.15; R = 0.88; cB = 1; cR = 1; mB = SM_CRISP; mR = SM_CRISP;
              alR = 0.98; alG = 0.35; alB = 0.28;
            }
          } else if (dr < 1.55) {
            B = 0; R = 0; cB = 1; cR = 1; mB = SM_CRISP; mR = SM_CRISP;
            alR = 0.95; alG = 0.93; alB = 0.89;
          }
        }
      }

      // Swept comet stardust wake behind the koi's forked tail-fin
      {
        const qx = rx - KSX[KN];
        const qy = ry - KSY[KN];
        const al = qx * KTAIL[3] + qy * KTAIL[4];
        const ac = qy * KTAIL[3] - qx * KTAIL[4];
        if (al > 52 && al < 180 && Math.abs(ac) < al * 0.44) {
          const lane = Math.floor(ac / 6.2);
          const off = hash2(lane, 11, 3) * 28;
          const sg = Math.floor((al + off) / 18);
          if (
            hash2(lane + 40, sg, 5) < 0.42 * (1 - al / 180) &&
            frac((al + off) / 18) < 0.52 &&
            Math.abs(ac - (lane + 0.5) * 6.2) < 0.92
          ) {
            R = Math.max(R, 0.92);
            mR = SM_CRISP;
            cR = 0.9;
            alR = 0.96; alG = 0.34; alB = 0.26;
          }
        }
      }

      // ----------------------------------------------------------------------
      // HERO 2: 3D SCULPTED FLUORESCENT-RED FULL MOON
      // ----------------------------------------------------------------------
      if (dm < MR) {
        const mnx0 = mdx / MR;
        const mny0 = mdy / MR;
        const mnz0 = Math.sqrt(Math.max(0.001, 1 - mnx0 * mnx0 - mny0 * mny0));
        // Finite-difference 3D lunar topography normal perturbation (maria basins + crater rims!)
        const h0 = lunarHeightAt(mnx0, mny0, mnz0, rx, ry);
        const epsM = 1.6;
        const hx = lunarHeightAt((mdx + epsM) / MR, mny0, mnz0, rx + epsM, ry) - h0;
        const hy = lunarHeightAt(mnx0, (mdy + epsM) / MR, mnz0, rx, ry + epsM) - h0;
        const [mnx, mny, mnz] = unit3(mnx0 - hx * 2.4, mny0 - hy * 2.4, mnz0);
        nx = mnx; ny = mny; nz = mnz;

        // Upper-left sunlight illuminating the lunar hemisphere -> lower-right dramatic Burnt FM Soy-Blue/Plum/Ink-Black terminator
        const moonSun = -0.58 * mnx - 0.34 * mny + 0.74 * mnz;
        const mareShade = cl01(-h0 * 1.45);
        const termShade = ss(0.52, -0.22, moonSun);
        const moonBlue = cl01(termShade * 0.94 + mareShade * (0.30 + 0.40 * termShade) + ss(MR - 2.2, MR, dm) * 0.62);

        R = 0.96;
        B = moonBlue;
        mR = SM_WASH;
        mB = dm > MR - 1.8 ? SM_CRISP : SM_BURNT_FM;
        cR = 0.85;
        cB = dm > MR - 1.8 ? 0.92 : 0;

        alR = mix(0.96, 0.70, mareShade * 0.55);
        alG = mix(0.32, 0.22, mareShade * 0.55);
        alB = mix(0.25, 0.22, mareShade * 0.55);
        clayAo = 1.0 - mareShade * 0.25;
        clayLit = cl01(0.18 + 0.84 * cl01(moonSun * 0.82 + 0.25));
      }

      // ----------------------------------------------------------------------
      // RISING 3D SPECULAR BUBBLES FROM KOI'S MOUTH ACROSS THE MOON
      // ----------------------------------------------------------------------
      const bubbles: readonly (readonly [number, number, number])[] = [
        [351, 105, 3.2],
        [360, 90, 4.7],
        [370.5, 72, 3.8],
        [385.5, 54, 6.2],
        [396, 33, 4.1],
      ];
      for (let bi = 0; bi < bubbles.length; bi++) {
        const [bx, by, br] = bubbles[bi];
        const db = Math.hypot(rx - bx, ry - by);
        if (db < br + 1.0) {
          const bnx = (rx - bx) / Math.max(1, br);
          const bny = (ry - by) / Math.max(1, br);
          const bnz = Math.sqrt(Math.max(0.04, 1 - Math.min(0.98, bnx * bnx + bny * bny)));
          nx = bnx; ny = bny; nz = bnz;
          const isRim = db > br - 1.05;
          B = isRim ? 0.96 : 0;
          R = isRim ? 0.15 : 0;
          mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
          alR = 0.96; alG = 0.94; alB = 0.91;
          clayAo = 0.95;
          clayLit = cl01(0.32 + 0.72 * cl01(bnx * L_MOON[0] + bny * L_MOON[1] + bnz * L_MOON[2]));
        }
      }

      // ----------------------------------------------------------------------
      // HERO 1: 3D SCULPTED CELESTIAL KOHAKU KOI COMET (VEIL-FINS + BODY + BARBELS)
      // ----------------------------------------------------------------------
      const finHit = evalKoiFins3D(rx, ry);
      if (finHit.hit) {
        nx = finHit.nx; ny = finHit.ny; nz = finHit.nz;
        const ndl = cl01(nx * L_MOON[0] + ny * L_MOON[1] + nz * L_MOON[2]);
        // Translucent silk veil-fin: luminous warm-cream base glowing into vivid Fluorescent-Red scalloped tips
        // with burnt thermal-stencil FM shimmer & delicate airy Soy-Blue fin rays
        const finRed = cl01(0.24 + 0.74 * powPos(finHit.fr, 1.12));
        const isEdge = finHit.edgeDist < 1.55;
        const isRay = finHit.rayVal > 0.74 && finHit.fr > 0.14;
        const finBlue = isEdge
          ? 0.97
          : isRay
            ? cl01(0.58 - 0.18 * finHit.fr)
            : cl01(0.20 * (1 - ndl) * finHit.fr);
        R = Math.max(R * 0.25, finRed);
        B = finBlue;
        mR = finHit.fr > 0.58 ? SM_WASH : SM_BURNT_FM;
        mB = isEdge ? SM_CRISP : isRay ? SM_WASH : SM_BURNT_FM;
        cR = finHit.fr > 0.65 ? 0.85 : 0.1;
        cB = isEdge ? 0.95 : 0.1;

        alR = mix(0.96, 0.98, finHit.fr);
        alG = mix(0.86, 0.34, finHit.fr);
        alB = mix(0.78, 0.28, finHit.fr);
        clayAo = 0.84;
        clayLit = cl01(0.28 + 0.65 * ndl + 0.14 * finHit.rayVal);
      }

      const koi = evalKoiBody3D(rx, ry);
      if (koi.hit && koi.sd < 0) {
        nx = koi.nx; ny = koi.ny; nz = koi.nz;
        const ndl = cl01(nx * L_MOON[0] + ny * L_MOON[1] + nz * L_MOON[2]);
        const ndf = cl01(nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
        const ndh = cl01(nx * H_MOON[0] + ny * H_MOON[1] + nz * H_MOON[2]);
        const spec = powPos(ndh, 24) * 0.42;

        // Luminous warm cotton-white Kohaku body lit by the moon, with burnt thermal FM Soy-Blue belly shading
        const bellyShadow = cl01(ss(0.54, -0.08, ndl) * 0.72 + ss(0.08, 0.92, koi.w) * 0.22 * (1 - ndl));
        let kb = bellyShadow * 0.80;
        let kr = 0;
        let kmb = SM_BURNT_FM;
        let kmr = SM_WASH;
        let kcb = 0.15;
        let kcr = 0;

        // Bold, smooth organic Kohaku Hi saddle patches + iconic Tancho crown medallion on head
        const pat = noise(koi.s * 0.036 + 2.4, koi.w * 0.76 + 4.8) + 0.16 * noise(koi.s * 0.085, koi.w * 1.4 + 9.0);
        const tanchoDist = Math.hypot(rx - KHEAD[0] - KHEAD[3] * 8.2, ry - KHEAD[1] - KHEAD[4] * 8.2);
        const isHiPatch = (pat > 0.71 && koi.t > 0.17 && koi.t < 0.86) || tanchoDist < 11.6;
        if (isHiPatch) {
          kr = 0.97;
          kmr = SM_WASH;
          kcr = 0.94;
          // Carve blue under red Kohaku saddles so Fluorescent-Red glows pure and electric!
          kb *= 0.45;
        }

        // Clean calligraphic overlapping Nishikigoi scale arcs
        if (koi.t > 0.17 && koi.t < 0.88 && Math.abs(koi.w) < 0.84) {
          const lane = (koi.w * koi.rad) / 7.2;
          const row = Math.floor(lane);
          const fx = frac(koi.s / 9.2 + (row & 1 ? 0.5 : 0));
          const fy = frac(lane) - 0.5;
          const arcDist = Math.abs(Math.hypot(fx - 0.08, fy * 1.08) - 0.68);
          const scaleVis = ss(0.86, 0.36, ndl);
          if (arcDist < 0.095 && scaleVis > 0.22) {
            kb = Math.min(0.92, Math.max(kb, (0.58 + 0.28 * (1 - ndl)) * scaleVis));
            kmb = SM_CRISP;
            kcb = 0.85;
          }
        }

        // Subtle dorsal spine accent & sculpted operculum gill-plate ink curve
        if (Math.abs(koi.w) < 0.055 && koi.t > 0.19 && koi.t < 0.82) {
          kb = Math.max(kb, 0.50);
        }
        if (Math.abs(koi.gillRelief) > 0.52) {
          kb = 0.97;
          kmb = SM_CRISP;
          kcb = 0.98;
        }

        // Glossy raised 3D koi eyes with crisp cream specular catchlight
        if (koi.eyeDist < 3.8) {
          if (koi.eyeDist < 1.45) {
            kb = 0; kr = 0; kmb = SM_CRISP; kmr = SM_CRISP; kcb = 1; kcr = 1;
          } else {
            kb = 0.98; kr = 0.20; kmb = SM_CRISP; kmr = SM_CRISP; kcb = 1; kcr = 1;
          }
        }

        // Crisp Midnight Ink-Black Risograph contour keyline around Koi silhouette
        if (koi.sd > -1.75) {
          kb = 0.98;
          kmb = SM_CRISP;
          kcb = 0.98;
        }

        B = kb; R = kr; mB = kmb; mR = kmr; cB = kcb; cR = kcr;
        alR = isHiPatch ? 0.95 : 0.95;
        alG = isHiPatch ? 0.28 : 0.92;
        alB = isHiPatch ? 0.22 : 0.86;
        if (koi.eyeDist < 3.8) {
          alR = koi.eyeDist < 1.45 ? 0.98 : 0.09;
          alG = koi.eyeDist < 1.45 ? 0.98 : 0.14;
          alB = koi.eyeDist < 1.45 ? 0.95 : 0.22;
        }
        clayAo = 0.78 + 0.22 * nz;
        clayLit = cl01(0.18 + 0.66 * ndl + 0.18 * ndf + spec);
      }

      // Twin curved 3D sensory barbels sweeping gracefully from the koi's snout
      for (const sgn of [-1, 1]) {
        const hx = KSX[0] - KHEAD[3] * 9.5;
        const hy = KSY[0] - KHEAD[4] * 9.5;
        const bx0 = hx - KHEAD[4] * sgn * 4.5;
        const by0 = hy + KHEAD[3] * sgn * 4.5;
        const bx1 = hx - KHEAD[3] * 10.5 - KHEAD[4] * sgn * 14.5;
        const by1 = hy - KHEAD[4] * 10.5 + KHEAD[3] * sgn * 14.5;
        const db = seg2D(rx, ry, bx0, by0, bx1, by1);
        if (db < 1.15 - 0.45 * SEG_H) {
          B = 0.96; R = 0.15; mB = SM_CRISP; cB = 1;
          alR = 0.14; alG = 0.24; alB = 0.40;
          nx = 0; ny = -0.3; nz = 0.95;
          clayLit = 0.55;
        }
      }

      // ----------------------------------------------------------------------
      // HERO 5A: CATENARY CABLE & 5 SCULPTED 3D RIBBED PAPER LANTERNS
      // ----------------------------------------------------------------------
      if (rx > 206 && rx < 452 && ry > 240 && ry < 316) {
        const ls = (rx - 210) / 240;
        const cableY = 273 + (264 - 273) * ls + 30 * ls * (1 - ls);
        if (Math.abs(ry - cableY) < 0.85 && ls >= 0 && ls <= 1) {
          B = 0.94; R = 0; mB = SM_CRISP; cB = 1;
          alR = 0.12; alG = 0.20; alB = 0.34;
        }
        const lanternSlots = [0.12, 0.30, 0.47, 0.70, 0.88];
        for (let li = 0; li < lanternSlots.length; li++) {
          const tL = lanternSlots[li];
          const lx = 210 + 240 * tL;
          const topY = 273 - 9 * tL + 30 * tL * (1 - tL);
          const ly = topY + 12.5;
          // Hanging cord
          if (Math.abs(rx - lx) < 0.75 && ry >= topY && ry <= ly - 7.5) {
            B = 0.92; R = 0; mB = SM_CRISP; cB = 1;
          }
          const e = Math.hypot((rx - lx) / 6.8, (ry - ly) / 8.4);
          if (e < 1.0) {
            const lnx = (rx - lx) / 6.8;
            const lny = (ry - ly) / 8.4;
            const lnz = Math.sqrt(Math.max(0.04, 1 - Math.min(0.98, lnx * lnx + lny * lny)));
            // Horizontal bamboo ribs perturb normal slightly
            const ribWave = cos((ry - ly) * 1.55);
            const [unx, uny, unz] = unit3(lnx * 0.9, lny * 0.82 + 0.18 * ribWave, lnz);
            nx = unx; ny = uny; nz = unz;
            const isCap = Math.abs(ry - ly) > 6.6;
            const isRib = Math.abs(frac((ry - ly) / 3.9) - 0.5) < 0.11;
            const coreGlow = ss(0.72, 0.0, e);
            if (isCap) {
              B = 0.98; R = 0.25; mB = SM_CRISP; cB = 1;
              alR = 0.13; alG = 0.18; alB = 0.29;
            } else {
              R = cl01(0.98 - 0.48 * coreGlow);
              B = isRib ? 0.72 : 0;
              mR = SM_WASH; mB = SM_CRISP; cR = 0.88; cB = isRib ? 0.9 : 1;
              alR = 0.99; alG = mix(0.32, 0.88, coreGlow); alB = mix(0.24, 0.72, coreGlow);
            }
            clayAo = 0.9;
            clayLit = cl01(0.45 + 0.55 * lnz);
          } else if (e < 3.4) {
            // Scorching burnt-ember thermal FM lantern halo (carves sky blue so lanterns glow hot on cream paper!)
            const lHalo = ((3.4 - e) / 2.4) * (0.76 + 0.16 * bodyEnergy);
            R = Math.max(R, lHalo);
            B = Math.min(B, mix(B, 0.12, lHalo * 0.72));
            mB = SM_BURNT_FM;
            mR = SM_BURNT_FM;
          }
          // Subtle bottom tassel
          if (Math.abs(rx - lx) < 0.85 && ry > ly + 8.0 && ry < ly + 12.2) {
            R = 0.95; B = 0.15; mR = SM_CRISP; cR = 0.9;
          }
        }
      }

      // ----------------------------------------------------------------------
      // HERO 3: 3D BOTANICAL GLASSHOUSE OBSERVATORY (DOME + PALMS + TELESCOPE + DRUM)
      // ----------------------------------------------------------------------
      const ddx = rx - DX;
      const ddy = DY - ry;
      const dd = Math.hypot(ddx, ddy);
      if (ddy > 0 && dd < DR) {
        const dnx = ddx / DR;
        const dny = -ddy / DR;
        const dnz = Math.sqrt(Math.max(0.01, 1 - dnx * dnx - dny * dny));
        const lon = atan2(dnx, dnz);
        const latt = atan2(-dny, Math.hypot(dnx, dnz));
        const sl = PI / 10;
        const st = PI / 12;
        const ilon = Math.floor(lon / sl + 0.5);
        const ilat = Math.floor(latt / st + 0.5);

        nx = dnx; ny = dny; nz = dnz;
        const ndl = cl01(dnx * L_MOON[0] + dny * L_MOON[1] + dnz * L_MOON[2]);

        // Glowing warm conservatory interior transitioning to deep soy-blue shadowed glass rim
        const glow = exp(-(sq(rx - DX) + sq(ry - 294)) / 3600) * (0.94 + 0.12 * bodyEnergy);
        const paneIdxX = Math.floor(lon / sl) + 9;
        const paneIdxY = Math.floor(latt / st) + 9;
        const paneVar = hash2(paneIdxX, paneIdxY, 41);

        R = cl01(0.32 + 0.72 * glow);
        B = cl01(0.24 - 0.22 * glow + 0.18 * paneVar + 0.30 * (1 - dnz));
        mR = SM_BURNT_FM;
        mB = SM_BURNT_FM;
        cR = 0; cB = 0;

        alR = mix(0.24, 0.94, glow);
        alG = mix(0.32, 0.44, glow);
        alB = mix(0.45, 0.34, glow);
        clayAo = 0.74 + 0.26 * dnz;
        clayLit = cl01(0.22 + 0.68 * ndl + 0.14 * glow);

        // 3D Botanical conservatory palms silhouetted in deep Riso Plum inside the glowing glasshouse
        const palmHit = evalConservatoryPalms(rx, ry);
        if (palmHit.hit) {
          B = 0.94; R = 0.88;
          mB = SM_WASH; mR = SM_WASH; cB = 0.85; cR = 0.85;
          alR = 0.16; alG = 0.22; alB = 0.24;
          nx = palmHit.nx; ny = palmHit.ny; nz = palmHit.nz;
          clayLit = 0.24;
        }

        // Diagonal moonlit glass specular glints on select panes
        if (paneVar > 0.76 && Math.abs(frac((rx + ry) / 13.5) - 0.5) < 0.11) {
          B = 0; R *= 0.22; mB = SM_CRISP; cB = 1;
          alR = 0.96; alG = 0.94; alB = 0.90;
        }

        // Sculpted 3D iron meridian ribs & horizontal purlin rings + outer structural arch
        const ribDistLon = Math.abs(lon - ilon * sl) * DR * dnz;
        const ribDistLat = Math.abs(latt - ilat * st) * DR * cos(latt);
        const onRib = ribDistLon < 1.05 || ribDistLat < 1.05 || dd > DR - 2.1;
        if (onRib) {
          B = 0.98; R = 0.04;
          mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
          alR = 0.11; alG = 0.20; alB = 0.35;
          // Raised rounded 3D iron rib bevel normal
          const [rnx, rny, rnz] = unit3(dnx * 1.15, dny * 1.15 - 0.15, dnz + 0.25);
          nx = rnx; ny = rny; nz = rnz;
          clayLit = cl01(0.30 + 0.70 * cl01(rnx * L_MOON[0] + rny * L_MOON[1] + rnz * L_MOON[2]));
        }
      }

      // Crowning 3D dome cupola finial spire
      if (Math.abs(rx - DX) < 10 && ry > DY - DR - 14 && ry <= DY - DR + 3) {
        const capW = ry < DY - DR - 6 ? 1.4 : 6.2 * ss(DY - DR - 7, DY - DR + 2, ry);
        if (Math.abs(rx - DX) < capW) {
          B = 0.98; R = 0.18; mB = SM_CRISP; cB = 1;
          alR = 0.14; alG = 0.22; alB = 0.36;
          nx = (rx - DX) / Math.max(1, capW); ny = -0.3; nz = 0.85;
          clayLit = 0.65;
        }
      }

      // 3D Observatory Telescope Shutter Turret & Tapered Brass Equatorial Telescope
      const dTurret = Math.hypot(rx - 138, ry - 226.5);
      if (dTurret < 12.2 && ry < 230) {
        const tnx = (rx - 138) / 12.2;
        const tny = (ry - 226.5) / 12.2;
        const tnz = Math.sqrt(Math.max(0.05, 1 - tnx * tnx - tny * tny));
        nx = tnx; ny = tny; nz = tnz;
        B = 0.98; R = 0.26; mB = SM_CRISP; mR = SM_WASH; cB = 1;
        alR = 0.16; alG = 0.23; alB = 0.36;
        clayLit = cl01(0.24 + 0.72 * cl01(tnx * L_MOON[0] + tny * L_MOON[1] + tnz * L_MOON[2]));
      }
      {
        // Tapered 3D cylindrical brass observatory telescope aiming up-right toward the Koi Comet (clean gap before belly!)
        const tx0 = 138, ty0 = 225, tx1 = 185, ty1 = 188;
        const dScope = seg2D(rx, ry, tx0, ty0, tx1, ty1);
        const radScope = 4.6 + 2.1 * SEG_H;
        if (dScope < radScope) {
          const sx = tx1 - tx0, sy = ty1 - ty0, slen = Math.hypot(sx, sy);
          const side = cl(((rx - tx0) * -sy + (ry - ty0) * sx) / (slen * radScope), -1, 1);
          const snz = Math.sqrt(Math.max(0.06, 1 - side * side));
          const [unx, uny, unz] = unit3((-sy / slen) * side, (sx / slen) * side, snz);
          nx = unx; ny = uny; nz = unz;
          // Two crisp brass draw-tube collars + sleek sunlit metallic rim along upper edge
          const isBrassRing = Math.abs(SEG_H - 0.36) < 0.042 || Math.abs(SEG_H - 0.78) < 0.048;
          const isRimLit = side < -0.52;
          B = isBrassRing ? 0.25 : 0.98;
          R = isBrassRing ? 0.96 : isRimLit ? 0.82 : 0.06;
          mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 0.95;
          alR = isBrassRing ? 0.88 : 0.16; alG = isBrassRing ? 0.56 : 0.24; alB = isBrassRing ? 0.26 : 0.38;
          clayLit = cl01(0.26 + 0.74 * cl01(unx * L_MOON[0] + uny * L_MOON[1] + unz * L_MOON[2]));
        }
        // Gleaming flanged objective lens ring at telescope mouth
        const dLens = Math.hypot(rx - 186, ry - 187.2);
        if (dLens < 5.4 && dLens > 2.2) {
          B = 0.22; R = 0.96; mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
          alR = 0.96; alG = 0.42; alB = 0.32;
        }
      }

      // Extended stone garden/terrace wall left of the observatory drum for seamless 16:9 / 9:16 margins
      if (rx <= 45 && ry >= 304) {
        const isCoping = ry < 309;
        B = isCoping ? 0.98 : 0.92;
        R = isCoping ? 0.08 : 0.04;
        mB = SM_WASH; mR = SM_WASH; cB = isCoping ? 1 : 0.7; cR = 0;
        alR = 0.14; alG = 0.22; alB = 0.36;
        nx = 0; ny = isCoping ? -0.55 : 0; nz = 0.85;
        clayLit = isCoping ? 0.62 : 0.36;
      }

      // 3D Stone Masonry Drum Base with Sculpted Cornice & 5 Recessed Glowing Lancet Arched Windows
      const archBot = Math.min(ryMax - 3, 392);
      if (rx > 44 && rx < 219 && ry >= 303) {
        // Ashlar stone blocks with crisp Midnight Ink-Black mortar recesses over solid Royal Soy-Blue stone
        const courseY = frac(ry / 6.2);
        const rowI = Math.floor(ry / 6.2);
        const jointX = frac(rx / 13.8 + (rowI & 1 ? 0.5 : 0));
        const mortar = courseY < 0.18 || jointX < 0.065;
        B = mortar ? 0.98 : 0.91;
        R = 0.04;
        mB = mortar ? SM_CRISP : SM_WASH; mR = SM_WASH; cB = mortar ? 0.95 : 0.65; cR = 0;
        alR = mortar ? 0.11 : 0.18; alG = mortar ? 0.18 : 0.27; alB = mortar ? 0.30 : 0.42;
        nx = mortar ? 0 : (jointX - 0.5) * 0.12;
        ny = mortar ? 0.38 : (courseY - 0.5) * 0.18;
        nz = 0.92;
        clayAo = mortar ? 0.52 : 0.86;
        clayLit = mortar ? 0.18 : 0.46;

        // 5 recessed glowing lancet arched windows
        for (let k = 0; k < 5; k++) {
          const wcx = 66 + k * 33;
          const springY = 322.5;
          const hw = 8.2;
          const dx = Math.abs(rx - wcx);
          const inLancet = ry > springY ? dx < hw : Math.hypot(dx * 1.05, (springY - ry) * 0.78) < hw;
          const inVoussoir = ry > springY ? dx < hw + 1.8 : Math.hypot(dx * 1.05, (springY - ry) * 0.78) < hw + 1.8;
          if (ry < archBot && inVoussoir && !inLancet) {
            B = 0.98; R = 0.22; mB = SM_CRISP; cB = 1;
            alR = 0.14; alG = 0.22; alB = 0.36;
            nx = (rx - wcx) / (hw + 2); ny = ry < springY ? -0.45 : 0; nz = 0.82;
            clayLit = 0.62;
          } else if (ry < archBot && inLancet) {
            const mullion =
              dx < 0.72 ||
              Math.abs(dx - 3.9) < 0.52 ||
              Math.abs(ry - 330) < 0.72 ||
              (ry > 342 && Math.abs(frac((ry - 330) / 13.5) - 0.5) < 0.065);
            const warmHeart = exp(-(sq((rx - wcx) / 6.5) + sq((ry - 334) / 14))) * 0.55;
            if (mullion) {
              B = 0.96; R = 0.18; mB = SM_CRISP; cB = 1;
              alR = 0.12; alG = 0.20; alB = 0.34;
              nx = 0; ny = 0; nz = 0.98;
              clayLit = 0.32;
            } else {
              R = cl01(0.98 - warmHeart * 0.32);
              B = 0.0;
              mR = SM_WASH; mB = SM_CRISP; cR = 0.92; cB = 1;
              alR = 0.98; alG = mix(0.32, 0.72, warmHeart); alB = mix(0.24, 0.52, warmHeart);
              nx = 0; ny = 0; nz = 1;
              clayAo = 0.65;
              clayLit = 0.78;
            }
          }
        }
        // Sculpted stone cornice molding separating glasshouse dome from drum base
        if (ry < 308.5) {
          const isTopBevel = ry < 305.2;
          B = isTopBevel ? 0.98 : 0.88;
          R = 0.0;
          mB = SM_CRISP; cB = 1;
          alR = isTopBevel ? 0.24 : 0.13; alG = isTopBevel ? 0.34 : 0.22; alB = isTopBevel ? 0.50 : 0.36;
          nx = 0; ny = isTopBevel ? -0.68 : 0.42; nz = 0.72;
          clayLit = isTopBevel ? 0.74 : 0.28;
        }
      }

      // ----------------------------------------------------------------------
      // HERO 5B: FORESHORTENED LANTERN CANAL (EXACT WATER OPTICS + SUB-BASS REACTIVE)
      // ----------------------------------------------------------------------
      if (uLeg >= 146 && vLeg > 207) {
        const w = evalForeshortenedWaterShimmer({
          u: uLeg,
          v: Math.min(vLeg, 246),
          horizonY: 207,
          bottomY: Math.max(230, Math.min(246, vIn1Legacy)),
          waveSpeedT: 0,
          emitterX: 159.2,
          emitterRadius: 12,
          subBass,
        });
        // In extended 9:16 deep foreground (vLeg > 240), fade seamlessly into calm deep moonlit Soy-Blue canal swells
        const deepFade = vLeg > 240 ? ss(240, 272, vLeg) : 0;
        const deepWave = 0.5 + 0.5 * sin(vLeg * 0.24 + 1.6 * sin(uLeg * 0.045));
        B = deepFade > 0 ? mix(w.blue, 0.95 - 0.09 * deepWave, deepFade) : w.blue;
        R = deepFade > 0 ? mix(w.red, 0.12 * deepWave * exp(-sq((uLeg - 160) / 30)), deepFade) : w.red;
        mB = deepFade > 0.25 ? SM_WASH : SM_CANAL;
        mR = deepFade > 0.25 ? SM_WASH : SM_CANAL;
        cB = deepFade > 0.05 ? 0 : w.clarity;
        cR = deepFade > 0.05 ? 0 : w.clarity;

        // 3D foreshortened wave normals for Normals/Shadow & Clay Geometry pass peels!
        const wSlope = w.wave * (0.28 + 0.34 * w.depth);
        const [wnx, wny, wnz] = unit3(0.16 * sin(uLeg * 0.12), -0.45 + wSlope, 0.84);
        nx = wnx; ny = wny; nz = wnz;
        if (w.core && deepFade < 0.1) {
          alR = 0.98; alG = 0.95; alB = 0.90;
        } else if (R > 0.55) {
          alR = 0.95; alG = 0.34; alB = 0.28;
        } else {
          alR = 0.12; alG = 0.22; alB = 0.38;
        }
        clayAo = 0.78;
        clayLit = cl01(0.24 + 0.56 * cl01(wnx * L_MOON[0] + wny * L_MOON[1] + wnz * L_MOON[2]) + (w.core && deepFade < 0.1 ? 0.28 : 0));

        // Crisp beveled stone quay wall along the far waterline
        if (vLeg < 208.5) {
          B = 0.98; R = 0; mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
          alR = 0.14; alG = 0.22; alB = 0.36;
          nx = 0; ny = -0.65; nz = 0.76;
          clayLit = 0.62;
        }
      }

      // ----------------------------------------------------------------------
      // HERO 4B: 3D TILED ROOFTOP PARAPET & FAR-RIGHT BRICK CHIMNEY STACK
      // ----------------------------------------------------------------------
      if (rx > 438 && rx < 456 && ry > 258 && ry < 302) {
        const isCrown = ry < 263;
        const cnx = (rx - 447) / 10;
        B = isCrown ? 0.98 : 0.92;
        R = isCrown ? 0.10 : 0.34;
        mB = SM_CRISP; mR = SM_WASH; cB = 0.95; cR = 0;
        alR = 0.22; alG = 0.24; alB = 0.34;
        nx = cnx * 0.35; ny = isCrown ? -0.55 : 0; nz = 0.88;
        clayLit = isCrown ? 0.64 : 0.38;
      }

      const rt = roofTopRef(rx);
      if (rx > 294 && ry > rt) {
        const rv = ry - rt;
        // Bold dark Royal Soy-Blue sculpted slate-shingle parapet with burnt red moonlight grazing the ridge
        const tileRow = Math.floor(rv / 7.5);
        const tileV = frac(rv / 7.5);
        const tileU = frac(rx / 11.5 + (tileRow & 1 ? 0.5 : 0)) - 0.5;
        const tileShadow = tileV < 0.22;
        const glaze = cl01(1 - rv / 34);
        B = tileShadow ? 0.98 : 0.92;
        R = 0.04 + 0.44 * glaze * glaze;
        mB = tileShadow ? SM_CRISP : SM_WASH;
        mR = SM_BURNT_FM;
        cB = tileShadow ? 0.95 : 0.7;
        cR = 0;

        alR = mix(0.15, 0.36, glaze * 0.5);
        alG = 0.22;
        alB = 0.35;
        const [tnx, tny, tnz] = unit3(tileU * 0.55, -0.35 + (tileV - 0.5) * 0.55, 0.84);
        nx = tnx; ny = tny; nz = tnz;
        clayAo = tileShadow ? 0.58 : 0.88;
        clayLit = cl01(0.24 + 0.60 * cl01(tnx * L_MOON[0] + tny * L_MOON[1] + tnz * L_MOON[2]));

        // Crisp beveled stone parapet coping ledge along the roof ridge
        if (rv < 4.2) {
          B = 0.98; R = 0.54; mB = SM_CRISP; mR = SM_WASH; cB = 1;
          nx = 0; ny = -0.66; nz = 0.75;
          clayLit = 0.72;
        }
      }

      // ----------------------------------------------------------------------
      // HERO 4A: 3D RAYMARCHED SDF ROOFTOP ASTRONOMER
      // ----------------------------------------------------------------------
      const astro = raymarchAstronomer(rx, ry);
      if (astro.hit) {
        nx = astro.nx; ny = astro.ny; nz = astro.nz;
        const ndl = cl01(nx * L_MOON[0] + ny * L_MOON[1] + nz * L_MOON[2]);
        const ndr = cl01(nx * L_RIM[0] + ny * L_RIM[1] + nz * L_RIM[2]);
        clayAo = astro.ao;
        clayLit = cl01(0.16 + 0.68 * ndl + 0.24 * astro.rimLeft + 0.14 * ndr);

        if (astro.mat === AM_SCARF || astro.mat === AM_HATBAND) {
          // Electric Fluorescent-Red silk scarf & hatband
          B = cl01(0.06 + 0.22 * (1 - ndl));
          R = 0.98;
          mB = SM_BURNT_FM; mR = SM_CRISP; cB = 0.2; cR = 1;
          alR = 0.98; alG = 0.30; alB = 0.24;
        } else if (astro.mat === AM_SCOPE || astro.mat === AM_SCOPE_RING) {
          // Tapered 3D brass hand-telescope with dark midnight ink stepped rings
          const isRing = astro.mat === AM_SCOPE_RING;
          B = isRing ? 0.98 : cl01(0.18 + 0.24 * (1 - ndl));
          R = 0.98;
          mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
          alR = isRing ? 0.22 : 0.88; alG = isRing ? 0.22 : 0.56; alB = isRing ? 0.32 : 0.26;
        } else {
          // Commanding Midnight Ink-Black / Riso Plum silhouette + razor-sharp electric Fluorescent-Red rim!
          const isRim = astro.rimLeft > 0.36;
          B = isRim ? 0.0 : 0.98;
          R = isRim ? 0.98 : 0.86;
          mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
          alR = astro.mat === AM_SKIN ? 0.82 : 0.16;
          alG = astro.mat === AM_SKIN ? 0.64 : 0.15;
          alB = astro.mat === AM_SKIN ? 0.54 : 0.24;
        }
      }

      // ----------------------------------------------------------------------
      // HERO 6: FOREGROUND 3D FENESTRATED MONSTERA LEAVES (BOTTOM-LEFT CORNER)
      // ----------------------------------------------------------------------
      if (rx < 150 && ry > 225) {
        let leafHit = evalMonsteraLeaf3D(rx, ry, leaf1X, leafAnchorY, -0.85, 96, 45);
        const leaf2 = evalMonsteraLeaf3D(rx, ry, leaf2X, leafAnchorY + 3, -1.35, 58, 24);
        if (leaf2.hit) leafHit = leaf2;
        if (leafHit.hit) {
          nx = leafHit.nx; ny = leafHit.ny; nz = leafHit.nz;
          const ndl = cl01(nx * L_MOON[0] + ny * L_MOON[1] + nz * L_MOON[2]);
          if (leafHit.vein) {
            // Luminous Fluorescent-Red raised leaf veins
            B = 0.08; R = 0.96;
            mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
            alR = 0.94; alG = 0.34; alB = 0.26;
          } else {
            // Deep Riso Plum tropical leaf blade with gentle 3D camber shading
            B = cl01(0.92 - 0.18 * leafHit.q * leafHit.q);
            R = 0.88;
            mB = SM_WASH; mR = SM_WASH; cB = 0.82; cR = 0.82;
            alR = 0.16; alG = 0.26; alB = 0.24;
          }
          clayAo = 0.86;
          clayLit = cl01(0.20 + 0.68 * ndl + (leafHit.vein ? 0.14 : 0));
        }
      }

      // ----------------------------------------------------------------------
      // POSTER MASTHEAD (`KOI COMET` / `OBSERVATORY NO. 10`) — PRINT PASS ONLY
      // (Strict `< 0` SDF inside ink -> zero bounding-box artifacts! Crisp paper knockout + Electric Fluorescent-Red drop shadow)
      // ----------------------------------------------------------------------
      if (isPrint && ry >= titleY0 - 4 && ry <= subY0 + 13 && rx >= titleX0 - 8 && rx <= titleX0 + titleMetrics.widthPx + 10) {
        const dTitle = evalGroteskTextSdf(rx, ry, titleX0, titleY0, 'KOI COMET', titleOpts);
        const dSub = evalGroteskTextSdf(rx, ry, subX0, subY0, 'OBSERVATORY NO. 10', subOpts);
        const dShad = evalGroteskTextSdf(rx - 2.0, ry - 1.6, titleX0, titleY0, 'KOI COMET', titleOpts);
        if (dTitle < 0 || dSub < 0) {
          B = 0; R = 0; mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
        } else if (dShad < 0) {
          // Carve Soy-Blue behind the red drop-shadow so it blazes electric Fluorescent-Red off the night sky!
          B = 0; R = 0.98; mB = SM_CRISP; mR = SM_CRISP; cB = 1; cR = 1;
        }
      }

      // Write G-buffer or intermediate passPeel output
      if (isPrint) {
        drumB![idx] = B;
        drumR![idx] = R;
        modeB![idx] = mB;
        modeR![idx] = mR;
        clarB![idx] = cB;
        clarR![idx] = cR;
      } else {
        const o4 = idx * 4;
        if (passPeel === 'base_tone') {
          out[o4] = cl(Math.round(alR * 255), 0, 255);
          out[o4 + 1] = cl(Math.round(alG * 255), 0, 255);
          out[o4 + 2] = cl(Math.round(alB * 255), 0, 255);
        } else if (passPeel === 'normals_shadow') {
          const sh = 0.72 + 0.28 * clayAo;
          out[o4] = cl(Math.round((nx * 0.5 + 0.5) * sh * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((-ny * 0.5 + 0.5) * sh * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((nz * 0.5 + 0.5) * sh * 255), 0, 255);
        } else {
          // 'geometry' — studio 3D clay maquette with crisp ambient occlusion
          const v = cl01(clayLit * (0.48 + 0.52 * clayAo));
          const c = cl(Math.round((0.12 + 0.84 * v) * 255), 0, 255);
          out[o4] = c;
          out[o4 + 1] = c;
          out[o4 + 2] = cl(Math.round(c * 1.02), 0, 255);
        }
        out[o4 + 3] = 255;
      }
    }
  }

  // ==========================================================================
  // PASS 2: 5-STATE BURNT THERMAL-STENCIL 2-DRUM RISOGRAPH PRESS
  //         Pure Warm Cotton White (#FAF6EE), Electric Fluorescent Red (#F94839),
  //         Deep Saturated Soy-Blue (#162E52), Velvety Plum Overprint (#23152B),
  //         & True Midnight Ink-Black (#0D121E) with deliberate Red-drum slip!
  // ==========================================================================
  if (isPrint) {
    // Physical Red-drum misregistration in reference coords: +2.2px right, +0.8px down, 0.15 deg skew
    const skewCos = cos(0.0026);
    const skewSin = sin(0.0026);
    const shiftRefX = 2.2;
    const shiftRefY = 0.8;

    for (let py = 0; py < H; py++) {
      const ry = oy + (py + 0.5) * s;
      const rowOff = py * W;
      for (let px = 0; px < W; px++) {
        const rx = ox + (px + 0.5) * s;
        const idx = rowOff + px;

        const rawB = drumB![idx];
        const mBHere = modeB![idx];
        const cBHere = clarB![idx];

        // Lock registration on ultra-crisp fine focal lines (eyes, astronomer rim, lancet mullions, canal white cores)
        // while keeping authentic physical 2-drum Red misregistration across glows, moon, koi red saddles & masthead!
        const lockReg = (mBHere === SM_CRISP && cBHere >= 0.96 && clarR![idx] >= 0.96) || (mBHere === SM_CANAL && cBHere > 0.5);
        let rIdx = idx;
        let mrx = rx;
        let mry = ry;
        if (!lockReg) {
          mrx = REF_W * 0.5 + (rx - REF_W * 0.5) * skewCos + (ry - REF_H * 0.5) * skewSin - shiftRefX;
          mry = REF_H * 0.5 - (rx - REF_W * 0.5) * skewSin + (ry - REF_H * 0.5) * skewCos - shiftRefY;
          const rpx = cl(Math.round((mrx - ox) / s - 0.5), 0, W - 1);
          const rpy = cl(Math.round((mry - oy) / s - 0.5), 0, H - 1);
          rIdx = rpy * W + rpx;
        }
        const rawR = drumR![rIdx];
        const mRHere = modeR![rIdx];
        const cRHere = clarR![rIdx];

        let col: C3;
        // True Deep Midnight Ink-Black anchor for crisp graphic outlines & abyssal heavy overprints
        if ((rawB >= 0.965 && cBHere >= 0.92 && rawR < 0.55) || (rawB >= 0.93 && rawR >= 0.72)) {
          col = BLUE_DEEP;
        } else {
          const inkB = evalBurntRisoDrum(rawB, mBHere, cBHere, rx, ry, 0, s);
          const inkR = evalBurntRisoDrum(rawR, mRHere, cRHere, mrx, mry, 1, s);
          if (inkB && inkR) col = PLUM_INK;
          else if (inkB) col = BLUE_MID;
          else if (inkR) col = RED_INK;
          else col = PAPER;
        }

        // Authentic subtle vertical cotton-rag paper fiber (matching b10_print_core.ts — zero dirty speckle!)
        const fib = noise(rx * 0.36, ry * 0.06);
        const mul = fib > 0.60 ? 0.972 : 1.0;

        const o4 = idx * 4;
        out[o4] = cl(Math.round(col[0] * mul), 0, 255);
        out[o4 + 1] = cl(Math.round(col[1] * mul), 0, 255);
        out[o4 + 2] = cl(Math.round(col[2] * mul), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  // ==========================================================================
  // PASS 3: RISOGRAPH PRINT MARGIN, 4 MISREGISTERED CORNER REGISTRATION TARGETS
  //         & PLATE COLOPHON HUD (`hud !== false`)
  //         Strictly outside the 320x240 inner picture box (14..305, 12..227)!
  // ==========================================================================
  if (showHud) {
    const setPx = (x: number, y: number, c: C3, a = 1): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = Math.round(mix(out[o], c[0], a));
      out[o + 1] = Math.round(mix(out[o + 1], c[1], a));
      out[o + 2] = Math.round(mix(out[o + 2], c[2], a));
    };

    // At 320x240: mTop=10 (<12), mBot=9 (240-9=231>228), mSide=10 (<14, 320-10=310>306)
    // At 480x360: mTop=15, mBot=13, mSide=15 (generous studio print margin!)
    const mTop = Math.max(9, Math.min(Math.round(H * 0.042), 20));
    const mBot = Math.max(8, Math.min(Math.round(H * 0.036), 18));
    const mSide = Math.max(8, Math.min(Math.round(W * 0.031), 20));

    // Warm cream cotton-rag print border strictly outside the active image area
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < mSide || x >= W - mSide || y < mTop || y >= H - mBot) {
          const grain = 1 - 0.018 * (noise(x * 0.22, y * 0.08) - 0.5);
          setPx(
            x,
            y,
            [
              cl(Math.round(PAPER[0] * grain), 0, 255),
              cl(Math.round(PAPER[1] * grain), 0, 255),
              cl(Math.round(PAPER[2] * grain), 0, 255),
            ],
            1,
          );
        }
      }
    }

    // Crisp 1px Soy-Blue border keyline right along the inner margin edge (still strictly outside inner!)
    const xL = mSide - 1;
    const xR = W - mSide;
    const yT = mTop - 1;
    const yB = H - mBot;
    for (let x = xL; x <= xR; x++) {
      setPx(x, yT, BLUE_MID, 0.92);
      setPx(x, yB, BLUE_MID, 0.92);
    }
    for (let y = yT; y <= yB; y++) {
      setPx(xL, y, BLUE_MID, 0.92);
      setPx(xR, y, BLUE_MID, 0.92);
    }

    // 4 Iconic 2-Drum Misregistered Corner Registration Targets (Soy-Blue + slightly shifted Fluorescent-Red!)
    const drawRegTarget = (cx: number, cy: number, r: number): void => {
      const box = Math.ceil(r + 3);
      for (let dy = -box; dy <= box; dy++) {
        for (let dx = -box; dx <= box; dx++) {
          const x = Math.round(cx + dx);
          const y = Math.round(cy + dy);
          if (x >= mSide && x < W - mSide && y >= mTop && y < H - mBot) continue; // never bleed into inner art!
          const dB = Math.hypot(x - cx, y - cy);
          const hitB = Math.abs(dB - r * 0.56) < 0.65 || (dB < r && (Math.abs(x - cx) < 0.55 || Math.abs(y - cy) < 0.55));
          const rcx = cx + Math.max(1, r * 0.28);
          const rcy = cy + Math.max(0.5, r * 0.14);
          const dR = Math.hypot(x - rcx, y - rcy);
          const hitR = Math.abs(dR - r * 0.56) < 0.65 || (dR < r && (Math.abs(x - rcx) < 0.55 || Math.abs(y - rcy) < 0.55));
          if (hitB && hitR) setPx(x, y, [0x26, 0x16, 0x24], 0.95);
          else if (hitB) setPx(x, y, BLUE_DEEP, 0.95);
          else if (hitR) setPx(x, y, RED_INK, 0.92);
        }
      }
    };
    const tr = Math.max(3.4, Math.min(mSide, mTop) * 0.42);
    drawRegTarget(mSide * 0.46, mTop * 0.48, tr);
    drawRegTarget(W - 1 - mSide * 0.46, mTop * 0.48, tr);
    drawRegTarget(mSide * 0.46, H - 1 - mBot * 0.48, tr);
    drawRegTarget(W - 1 - mSide * 0.46, H - 1 - mBot * 0.48, tr);

    // Top margin colophon (`B10 // RISO-2INK`) & canonical 4-swatch proof bar (strictly inside y < mTop - 1)
    const capPx = Math.max(4.5, Math.min(9.5, (mTop - 3) * 0.62));
    const slugX = mSide + 1;
    const slugY = Math.max(1, Math.round((mTop - 1 - capPx) * 0.46));
    if (slugX + 100 < W - mSide && slugY + capPx < mTop - 1) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'B10 // RISO-2INK', [BLUE_DEEP[0], BLUE_DEEP[1], BLUE_DEEP[2]], {
        capHeightPx: capPx,
        weight: 0.16,
        trackingFrac: 0.14,
      });
    }

    const swCols: readonly C3[] = [BLUE_DEEP, BLUE_MID, RED_INK, PAPER];
    const chipW = Math.max(5, Math.round(Math.min(W, H) * 0.018));
    const chipH = Math.max(3, Math.min(mTop - 4, Math.round(capPx * 0.72)));
    const barRight = W - mSide;
    const barLeft = barRight - swCols.length * chipW;
    const barTop = Math.max(1, Math.round((mTop - 1 - chipH) * 0.5));
    if (barLeft > slugX + 105 && barTop + chipH <= mTop - 1) {
      for (let sIdx = 0; sIdx < swCols.length; sIdx++) {
        const col = swCols[sIdx];
        const xStart = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = xStart; xx < xStart + chipW; xx++) {
            const isPaperEdge =
              sIdx === 3 && (yy === barTop || yy === barTop + chipH - 1 || xx === xStart || xx === xStart + chipW - 1);
            setPx(xx, yy, isPaperEdge ? BLUE_MID : col, 0.94);
          }
        }
      }
    }

    // Bottom-right plate stamp (`B10`) echoing the Before plate's signature corner mark
    const botCap = Math.max(4.2, Math.min(7.5, (mBot - 3) * 0.65));
    const b10Metrics = measureGroteskText('B10', { capHeightPx: botCap, weight: 0.17, trackingFrac: 0.14 });
    const b10X = W - mSide - b10Metrics.widthPx - 2;
    const b10Y = H - mBot + Math.max(2, Math.round((mBot - botCap) * 0.45));
    if (b10Y > yB && b10Y + botCap < H) {
      drawGroteskTextRgba(out, W, H, b10X, b10Y, 'B10', [BLUE_DEEP[0], BLUE_DEEP[1], BLUE_DEEP[2]], {
        capHeightPx: botCap,
        weight: 0.17,
        trackingFrac: 0.14,
      });
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'B10',
  id: 'risograph_2ink',
  title: 'Risograph 2-Ink Overprint',
  subject:
    'The Koi Comet over the Glasshouse Observatory: a 3D SDF-sculpted celestial kohaku koi with undulating translucent veil-fins and rising bubbles swims across a calm Soy-Blue night sky past a 3D cratered Fluorescent-Red moon, while a raymarched rooftop astronomer with stovepipe top hat, wind-swept red scarf, and brass hand-telescope tracks it above a ribbed botanical glasshouse conservatory and sub-bass-reactive lantern canal in two-drum misregistered Risograph overprint',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => renderB10(width, height, opts),
};
