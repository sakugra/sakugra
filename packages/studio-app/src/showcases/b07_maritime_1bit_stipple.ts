// B07 1-Bit Maritime Stipple — "The Lashed Helm, Middle Watch: The Leviathan Opens Its Eye" (v14 Overhaul):
// Faithfully preserves the Before plate's raw storm-lashed quarterdeck soul, Dutch roll, and iconic silhouette
// choreography while unleashing a true 3D volumetric G-buffer into rich, tactile 1-bit maritime stipple craft:
//   - Pitching Dutch-rolled quarterdeck (`ROLL = -0.06`) frozen at the blinding instant of a lightning strike.
//   - Foreground left: true 3D tilted eight-spoke wooden ship's helm (toroidal felloe rim with brass inlay and
//     scarf joints, 8 lathe-turned wooden spokes & grooved handles, domed bolted brass hub, paneled oak helm
//     pedestal, and a braided 3D helical lashing rope with double-turn spoke knot sweeping down to the deck).
//   - Foreground right: sculpted 3D brass compass binnacle (metallic-shaded domed hood, recessed lighted compass
//     rose & needle, twin spherical iron quadrant corrector spheres on crossbar, fluted mahogany pedestal) +
//     wrought-iron gooseneck arm suspending a 3D caged hurricane lantern with glowing flame core, radial mist
//     halo, glowing deck light pool, and hard ray-cast shadows.
//   - Far right foreground: 3D swept muscular curling tentacle surging out of the storm swell over the starboard
//     rail into a tight lower-right spiral with glistening wet 3D stipple sheen and sculpted concave sucker cups.
//   - Midground: perspective rain-slicked caulked wooden deck planks, lathe-turned 3D balustrade, layered 3D
//     rolling storm swells with erupting lightning-strike spray plume, a colossal arching 3D tentacle framing a
//     branching forked lightning bolt, volumetric 3D billowing cumulonimbus thunderheads with stippled storm
//     bellies, and a sculpted 3D SDF Abyssal Leviathan head (furrowed overhanging brow, sculpted temple & cheek
//     musculature, beveled dorsal spines, volcanic barnacle craters, and a recessed 3D spherical eyeball with
//     engraved radial iris striations, vertical slit pupil & double wet catchlight).
//   - Print kernel: pure 2-color 1-bit maritime monochrome (`#12100E` pitch ink & `#EBE2D0` warm aged bone) with
//     fine ordered Bayer 8x8 volumetric stipple chiaroscuro, crisp object-ID inverse silhouette rims, and rain.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy,
// and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  sin,
  cos,
  atan2,
  exp,
  pow,
  PI,
  TAU,
  Xoshiro128,
  drawGroteskTextRgba,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// Canonical B07 1-Bit Maritime Stipple palette: ['12100e', 'ebe2d0']
const INK: C3 = [0x12, 0x10, 0x0e]; // #12100E pitch maritime ink
const BONE: C3 = [0xeb, 0xe2, 0xd0]; // #EBE2D0 warm aged bone parchment

// Reference composition canvas (480x360 = exact 1.5x of Before plate's 320x240)
const REF_W = 480;
const REF_H = 360;

// Iconic Dutch-rolled ship's quarterdeck framing & landmark anchors (exact 1.5x Before-plate placement)
const ROLL = -0.06;
const COS_ROLL = cos(ROLL);
const SIN_ROLL = sin(ROLL);

const LX = 408; // Hanging storm lantern glass center (272 * 1.5)
const LY = 187.5; // (125 * 1.5)
const LZ = 26; // 3D lantern light height in front of balustrade

const BX = 363; // Binnacle vertical axis (242 * 1.5)
const HX = 438; // Leviathan head center (292 * 1.5)
const HY = 192; // (128 * 1.5)
const HRX = 192; // (128 * 1.5)
const HRY = 150; // (100 * 1.5)
const EX = 354; // Leviathan eye center (236 * 1.5)
const EY = 117; // (78 * 1.5)

const WX = 168; // Helm center (112 * 1.5)
const WY = 225; // (150 * 1.5)
const PHI = 0.18; // Helm spoke roll angle

// Object / layer IDs ordered back-to-front (used for crisp 1-bit inverse silhouette rims)
const O_SKY = 0;
const O_CLOUD = 1;
const O_RIGGING = 2;
const O_SEA = 3;
const O_HEAD = 4;
const O_EYE = 5;
const O_TENT1 = 6;
const O_RAIL = 7;
const O_DECK = 8;
const O_CLEAT = 9;
const O_BINN = 10;
const O_LANT = 11;
const O_STAND = 12;
const O_SPOKE = 13;
const O_RIM = 14;
const O_HUB = 15;
const O_ROPE = 16;
const O_TENT2 = 17;

// Material IDs for rich Base Tone / Normals / Clay / Print rendering
const M_SKY = 0;
const M_CLOUD_LIT = 1;
const M_CLOUD_DARK = 2;
const M_BOLT = 3;
const M_SEA = 4;
const M_HEAD_SKIN = 5;
const M_BARNACLE = 6;
const M_EYE_SCLERA = 7;
const M_EYE_IRIS = 8;
const M_EYE_PUPIL = 9;
const M_TENT_DARK = 10;
const M_TENT_SUCKER = 11;
const M_RAIL_WOOD = 12;
const M_DECK_WOOD = 13;
const M_BRASS = 14;
const M_BINN_WOOD = 15;
const M_COMPASS = 16;
const M_IRON = 17;
const M_LANTERN_GLASS = 18;
const M_HELM_WOOD = 19;
const M_ROPE = 20;

// Helpers
const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sq = (v: number): number => v * v;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const fract = (x: number): number => x - Math.floor(x);
const len2 = (x: number, y: number): number => Math.hypot(x, y);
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

function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, s = 0): number {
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
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number, s = 0): number {
  return vnoise(x, y, s) * 0.65 + vnoise(x * 2.07 + 7.3, y * 2.07 + 13.1, s + 9) * 0.35;
}

// Rolling ocean horizon profile (exact 1.5x Before-plate frequency & wave height)
const horizonY = (u: number): number => 165 + 6 * sin(u * 0.0287 + 1.0) + 3 * sin(u * 0.0733);

// ============================================================================
// 1. 3D SWEPT BEZIER TUBES (TENTACLES, BRAIDED ROPE, WROUGHT-IRON BRACKET)
// ============================================================================
interface Tube3D {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly r: Float64Array;
  readonly s: Float64Array;
  readonly n: number;
  readonly loX: number;
  readonly loY: number;
  readonly hiX: number;
  readonly hiY: number;
}

function buildTube3D(
  pts: readonly (readonly [number, number, number])[],
  r0: number,
  r1: number,
  stepsPerSeg = 64,
): Tube3D {
  const segs = (pts.length - 1) / 3;
  const n = segs * stepsPerSeg + 1;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const z = new Float64Array(n);
  const r = new Float64Array(n);
  const s = new Float64Array(n);
  let loX = 1e9, loY = 1e9, hiX = -1e9, hiY = -1e9;

  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    const g = f * segs;
    const k = Math.min(segs - 1, Math.floor(g));
    const t = g - k;
    const m = 1 - t;
    const a = pts[3 * k];
    const b = pts[3 * k + 1];
    const c = pts[3 * k + 2];
    const d = pts[3 * k + 3];
    const m2 = m * m, m3 = m2 * m;
    const t2 = t * t, t3 = t2 * t;
    x[i] = m3 * a[0] + 3 * m2 * t * b[0] + 3 * m * t2 * c[0] + t3 * d[0];
    y[i] = m3 * a[1] + 3 * m2 * t * b[1] + 3 * m * t2 * c[1] + t3 * d[1];
    z[i] = m3 * a[2] + 3 * m2 * t * b[2] + 3 * m * t2 * c[2] + t3 * d[2];
    r[i] = r1 + (r0 - r1) * (1 - f) * (1 - 0.34 * f);
    if (i > 0) s[i] = s[i - 1] + len2(x[i] - x[i - 1], y[i] - y[i - 1]);
    loX = Math.min(loX, x[i] - r[i] - 3);
    loY = Math.min(loY, y[i] - r[i] - 3);
    hiX = Math.max(hiX, x[i] + r[i] + 3);
    hiY = Math.max(hiY, y[i] + r[i] + 3);
  }
  return { x, y, z, r, s, n, loX, loY, hiX, hiY };
}

// Arching Tentacle 1 behind the quarterdeck rail (exact 1.5x Before-plate Gothic arch, true 3D depth)
const TENT1_TUBE = buildTube3D(
  [
    [225, 194, -42],
    [234, 114, -46],
    [224, 44, -48],
    [168, 34, -44],
    [112, 24, -40],
    [57, 52, -36],
    [57, 110, -32],
    [57, 152, -30],
    [45, 184, -28],
    [30, 202, -26],
    [18, 217, -24],
    [36, 229, -22],
    [45, 214, -20],
  ],
  27.5,
  3.2,
  64,
);

// Foreground Starboard Curling Tentacle 2: rises organically out of the right-hand ocean (16:9!) and coils onto the lower-right deck!
const TENT2_TUBE = buildTube3D(
  [
    [665, 248, -18],
    [620, 178, -4],
    [568, 154, 10],
    [516, 158, 22],
    [480, 166, 28],
    [450, 186, 35],
    [447, 213, 41],
    [444, 240, 45],
    [426, 273, 49],
    [438, 306, 53],
    [447, 333, 56],
    [477, 336, 59],
    [471, 309, 61],
    [466.5, 291, 62],
    [450, 297, 63],
    [456, 310.5, 64],
  ],
  26.5,
  3.2,
  56,
);

// Braided Hemp Lashing Rope sweeping from lower-right helm rim down to the quarterdeck
const ROPE_TUBE = buildTube3D(
  [
    [253, 240, 46],
    [262, 294, 42],
    [278, 334, 38],
    [302, 346, 35],
  ],
  2.7,
  2.4,
  40,
);

// Double-turn rope lashing knot collar bound tightly around the lower-right helm rim!
const KNOT_TUBE = buildTube3D(
  [
    [244, 232, 48],
    [251, 236, 52],
    [257, 242, 50],
    [252, 247, 45],
  ],
  3.4,
  3.0,
  24,
);

// Wrought-Iron Gooseneck Bracket Arm supporting the hanging storm lantern
const ARM_TUBE = buildTube3D(
  [
    [BX + 8, 194, 24],
    [BX + 17, 156, 25],
    [LX - 9, 150, 26],
    [LX, 165, 26],
  ],
  2.2,
  1.9,
  36,
);

interface TubeHit {
  hit: boolean;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  across: number; // -1..+1 across tube width
  s: number;
  r: number;
  t: number;
}

function evalTube(T: Tube3D, u: number, v: number): TubeHit {
  if (u < T.loX || v < T.loY || u > T.hiX || v > T.hiY) {
    return { hit: false, z: -1e9, nx: 0, ny: 0, nz: 1, across: 0, s: 0, r: 1, t: 0 };
  }
  let bestZ = -1e9;
  let bestPx = 0, bestPy = 0, bestR = 1, bestS = 0, bestTx = 1, bestTy = 0, bestT = 0;

  for (let i = 0; i < T.n - 1; i++) {
    const x0 = T.x[i], y0 = T.y[i];
    const dx = T.x[i + 1] - x0;
    const dy = T.y[i + 1] - y0;
    const l2 = dx * dx + dy * dy + 1e-8;
    const h = cl01(((u - x0) * dx + (v - y0) * dy) / l2);
    const px = x0 + dx * h;
    const py = y0 + dy * h;
    const rr = T.r[i] + (T.r[i + 1] - T.r[i]) * h;
    const ux = u - px;
    const uy = v - py;
    const d2 = ux * ux + uy * uy;
    if (d2 >= rr * rr) continue;
    const zBase = T.z[i] + (T.z[i + 1] - T.z[i]) * h;
    const zSurf = zBase + Math.sqrt(rr * rr - d2);
    if (zSurf > bestZ) {
      bestZ = zSurf;
      bestPx = px;
      bestPy = py;
      bestR = rr;
      bestS = T.s[i] + (T.s[i + 1] - T.s[i]) * h;
      const invL = 1 / Math.sqrt(l2);
      bestTx = dx * invL;
      bestTy = dy * invL;
      bestT = (i + h) / (T.n - 1);
    }
  }
  if (bestZ <= -1e8) {
    return { hit: false, z: -1e9, nx: 0, ny: 0, nz: 1, across: 0, s: 0, r: 1, t: 0 };
  }
  const perpX = -bestTy;
  const perpY = bestTx;
  const across = cl(((u - bestPx) * perpX + (v - bestPy) * perpY) / bestR, -0.995, 0.995);
  const nz = Math.sqrt(Math.max(0.02, 1 - across * across));
  return {
    hit: true,
    z: bestZ,
    nx: perpX * across,
    ny: perpY * across,
    nz,
    across,
    s: bestS,
    r: bestR,
    t: bestT,
  };
}

// Smooth, sculpted 3D concave sucker cups along a tentacle's pale ventral face
function evalSuckerCup(
  s: number,
  vent: number,
  r: number,
  nx: number,
  ny: number,
  nz: number,
): { nx: number; ny: number; nz: number; aux: number } {
  const sp = Math.max(8.5, 1.82 * r);
  const ds = (fract(s / sp) - 0.5) * sp;
  const da = (vent - 0.59) * r;
  const cupRx = Math.max(2.1, 0.36 * r);
  const cupRy = Math.max(1.8, 0.30 * r);
  const q = Math.hypot(ds / cupRx, da / cupRy);
  if (q < 1.08) {
    const radial = q > 0.62 ? 0.55 : -0.72;
    const cupN = unit3(nx + (ds / cupRx) * radial * 0.5, ny + (da / cupRy) * radial * 0.5, nz);
    // Deep recessed central pit (-1.0), stipple-shaded curved cup bowl (0.38), bright raised fleshy rim (1.0)
    const aux = q < 0.42 ? -1.0 : q < 0.78 ? 0.36 : q < 0.96 ? -0.6 : 1.0;
    return { nx: cupN[0], ny: cupN[1], nz: cupN[2], aux };
  }
  // Subtle ventral muscular ridge shading between cups
  const ridge = 0.84 + 0.16 * sin((s / sp) * TAU);
  return { nx, ny, nz, aux: ridge };
}

// ============================================================================
// 2. FORKED LIGHTNING BOLT (DETERMINISTIC BRANCHING RANDOM WALK THROUGH ARCH)
// ============================================================================
const BOLT_SEGS: readonly (readonly [number, number, number, number, number])[] = (() => {
  const rng = new Xoshiro128(0xb07);
  const segs: [number, number, number, number, number][] = [];
  const walk = (x: number, y: number, dx: number, steps: number, w: number): void => {
    for (let i = 0; i < steps; i++) {
      const nx = x + dx + rng.range(-8.5, 8.5);
      const ny = y + rng.range(9, 14.5);
      segs.push([x, y, nx, ny, w]);
      if (w > 1.2 && rng.nextFloat() < 0.38) {
        walk(nx, ny, (rng.nextFloat() < 0.5 ? -1 : 1) * 6.5, 3 + rng.nextInt(3), w * 0.54);
      }
      x = nx;
      y = ny;
    }
  };
  // High upper-sky thunderhead forks visible in 9:16 portrait feeding smoothly behind TENT1 arch
  segs.push([194, -185, 178, -132, 1.5]);
  segs.push([178, -132, 186, -86, 1.8]);
  segs.push([186, -86, 165, -42, 2.0]);
  segs.push([165, -42, 171, -6, 2.1]);
  segs.push([171, -6, 156, 33, 2.25]);
  segs.push([186, -86, 224, -56, 1.1]);
  segs.push([224, -56, 246, -24, 0.8]);
  segs.push([165, -42, 128, -14, 1.1]);
  segs.push([128, -14, 108, 12, 0.8]);
  walk(156, 33, -1.8, 12, 2.25);
  return segs;
})();

function boltDist(u: number, v: number): number {
  let best = 1e9;
  for (let i = 0; i < BOLT_SEGS.length; i++) {
    const [x0, y0, x1, y1, w] = BOLT_SEGS[i];
    const bx = x1 - x0;
    const by = y1 - y0;
    const h = cl01(((u - x0) * bx + (v - y0) * by) / (bx * bx + by * by + 1e-6));
    const d = len2(u - x0 - bx * h, v - y0 - by * h) - w;
    if (d < best) best = d;
  }
  return best;
}

// ============================================================================
// 3. VOLUMETRIC 3D CUMULONIMBUS THUNDERHEADS & MAMMATUS STORM CEILING
// ============================================================================
interface CloudDome {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly tier: number; // 1 = sculpted foreground cumulus puff dome, 0 = backing cloud mass
  readonly bank: number; // 0 = main flash-lit thunderhead behind Leviathan, 1 = distant upper-left storm rim
}

const CLOUD_DOMES: readonly CloudDome[] = [
  // Bank 0: Towering Volumetric Flash-Lit Cumulonimbus Thunderhead behind Leviathan!
  { cx: 244, cy: 84, rx: 40, ry: 34, tier: 1, bank: 0 },
  { cx: 298, cy: 48, rx: 44, ry: 38, tier: 1, bank: 0 }, // Hero sunlit-by-flash cumulus pinnacle!
  { cx: 346, cy: 70, rx: 40, ry: 34, tier: 1, bank: 0 },
  { cx: 404, cy: 52, rx: 46, ry: 36, tier: 1, bank: 0 }, // Second dramatic billowing crown!
  { cx: 458, cy: 72, rx: 46, ry: 36, tier: 1, bank: 0 },
  { cx: 314, cy: 112, rx: 96, ry: 54, tier: 0, bank: 0 },
  { cx: 418, cy: 114, rx: 106, ry: 56, tier: 0, bank: 0 },
  { cx: 528, cy: 90, rx: 82, ry: 52, tier: 1, bank: 0 }, // 16:9 far-right seamless continuation
  { cx: 616, cy: 104, rx: 88, ry: 54, tier: 0, bank: 0 },
  // Bank 1: Subtle distant flash-lit storm cloud bank low on far-left horizon behind TENT1!
  { cx: -16, cy: 122, rx: 52, ry: 32, tier: 1, bank: 1 },
  { cx: 32, cy: 132, rx: 44, ry: 28, tier: 1, bank: 1 },
];

function evalCloudField(u: number, v: number): { litH: number; bank: number; darkH: number } {
  const wx = (fbm2(u * 0.026, v * 0.026, 17) - 0.5) * 14;
  const wy = (fbm2(u * 0.026 + 6.4, v * 0.026 + 3.1, 23) - 0.5) * 10;
  const pu = u + wx;
  const pv = v + wy;
  let d0 = 999;
  let d1 = 999;
  let puff0 = 0;
  let puff1 = 0;

  for (let i = 0; i < CLOUD_DOMES.length; i++) {
    const c = CLOUD_DOMES[i];
    const ux = (pu - c.cx) / c.rx;
    const uy = (pv - c.cy) / c.ry;
    const r2 = ux * ux + uy * uy;
    const d = (Math.sqrt(r2) - 1.0) * Math.min(c.rx, c.ry);
    if (c.bank === 0) {
      d0 = smin(d0, d, 11);
      if (c.tier === 1 && r2 < 1.0) {
        const ph = Math.sqrt(1 - r2) * Math.min(c.rx, c.ry) * 0.58;
        if (ph > puff0) puff0 = ph;
      }
    } else {
      d1 = smin(d1, d, 10);
      if (c.tier === 1 && r2 < 1.0) {
        const ph = Math.sqrt(1 - r2) * Math.min(c.rx, c.ry) * 0.50;
        if (ph > puff1) puff1 = ph;
      }
    }
  }

  const archDip = 18 * ss(120, -20, u);
  const ceilBottom =
    18 + archDip + 12 * Math.abs(sin(u * 0.030 + 0.3)) + 7 * sin(u * 0.082) + 4 * sin(u * 0.19 + 1.0);
  const dDark = v - ceilBottom;

  const jag = (fbm2(u * 0.058, v * 0.058, 31) - 0.48) * 6.5;
  const d0f = d0 + jag;
  const d1f = d1 + jag * 0.8;

  let litH = 0;
  let bank = 0;
  if (d0f < 0) {
    litH = Math.sqrt(-d0f * 13 + sq(d0f) * 0.04) * 0.72 + puff0 * 0.78;
    bank = 0;
  } else if (d1f < 0) {
    litH = Math.sqrt(-d1f * 10 + sq(d1f) * 0.04) * 0.65 + puff1 * 0.65;
    bank = 1;
  }
  const darkH = dDark < 0 ? Math.sqrt(-dDark * 10 + sq(dDark) * 0.012) : 0;
  return { litH, bank, darkH };
}

// ============================================================================
// 4. SCULPTED 3D LEVIATHAN HEAD, FURROWED BROW, SPHERICAL EYEBALL & BARNACLES
// ============================================================================
interface Barnacle {
  readonly u: number;
  readonly v: number;
  readonly r: number;
  readonly h: number;
}

const BARNACLES: readonly Barnacle[] = (() => {
  const list: Barnacle[] = [];
  const rng = new Xoshiro128(0x77b07);
  const seeds: readonly [number, number, number][] = [
    [442, 82, 5.4], [456, 98, 6.2], [435, 114, 4.7], [468, 120, 5.8],
    [448, 136, 5.0], [418, 92, 4.4], [472, 86, 4.8], [424, 138, 4.2],
    [462, 152, 5.2], [406, 76, 4.0], [392, 74, 3.6], [486, 110, 5.6],
    [496, 134, 4.9], [438, 158, 4.4], [478, 164, 4.8], [308, 132, 4.0],
    [296, 148, 4.6], [322, 158, 3.8], [454, 70, 4.0], [426, 68, 3.8],
    [526, 102, 5.4], [546, 126, 5.8], [516, 146, 4.5],
  ];
  for (const [bu, bv, br] of seeds) {
    list.push({
      u: bu + rng.range(-3, 3),
      v: bv + rng.range(-3, 3),
      r: br * rng.range(0.88, 1.15),
      h: br * rng.range(0.65, 0.95),
    });
  }
  return list;
})();

const EYE_C = cos(-0.12);
const EYE_S = sin(-0.12);
const EYE_R = 61.65;
const EYE_K = 42.15;

function headHeightAt(uu: number, vv: number): number {
  const ddx = (uu - HX) / HRX;
  const ddy = (vv - HY) / HRY;
  const qq = Math.hypot(ddx, ddy);
  const a2 = atan2(ddy, ddx);
  const u2 = -ddy / (qq || 1);
  const s2 = sin(a2 * 19 + 0.6);
  const spk = u2 > 0.22 && s2 > 0 ? 0.082 * s2 * s2 * s2 * s2 * u2 : 0;
  const edg = 1 + spk;
  const qn = cl(qq / edg, 0, 0.999);
  const spineLocal = spk * 52 * ss(0.72, 0.98, qq);
  let h = Math.sqrt(Math.max(0, 1 - qn * qn)) * 64 + spineLocal;

  const ex2 = uu - EX;
  const ey2 = vv - EY;
  const ee1 = ex2 * EYE_C + ey2 * EYE_S;
  const ee2 = -ex2 * EYE_S + ey2 * EYE_C;
  const ddl = Math.max(len2(ee1, ee2 - EYE_K) - EYE_R, len2(ee1, ee2 + EYE_K) - EYE_R);

  // Heavy sculpted overhanging orbital brow ridge, deep eye socket trough, & concentric lid folds!
  h += exp(-sq((ddl - 21) / 10.5)) * ss(6, -12, ee2) * ss(84, 34, Math.abs(ee1)) * 18.5;
  h += exp(-sq((ddl - 5.6) / 2.3)) * ss(5, -2, ee2) * ss(62, 42, Math.abs(ee1)) * 5.2;
  h += exp(-sq((ddl - 13.0) / 2.7)) * ss(4, -4, ee2) * ss(64, 44, Math.abs(ee1)) * 5.8;
  h += exp(-sq((ddl - 8.4) / 2.3)) * ss(-2, 4, ee2) * ss(42, 24, Math.abs(ee1)) * 4.8;
  // Sculpted muscular cheekbone ridge & temporal ridge
  h += exp(-sq((ee1 - 14) / 56) - sq((ee2 - 28) / 22)) * 11.5;
  h += exp(-sq((ee1 + 42) / 36) - sq((ee2 - 14) / 24)) * 8.5;
  // Organic ancient scarred leviathan hide texture
  h += (fbm2(uu * 0.032, vv * 0.032, 47) - 0.5) * 5.2;

  for (let i = 0; i < BARNACLES.length; i++) {
    const B = BARNACLES[i];
    const bd = len2(uu - B.u, vv - B.v);
    if (bd < B.r) {
      const f = bd / B.r;
      const cone = (1 - f) * B.h * 2.5;
      const crater = f < 0.48 ? (0.48 - f) * B.h * 3.4 : 0;
      h += Math.max(0, cone - crater);
    }
  }
  return h;
}

function evalLeviathanHead(
  u: number,
  v: number,
  hz: number,
): {
  hit: boolean;
  obj: number;
  mat: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  aux: number;
} {
  if (v > hz + 4) return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };

  const dx = (u - HX) / HRX;
  const dy = (v - HY) / HRY;
  const q = Math.hypot(dx, dy);
  const ang = atan2(dy, dx);
  const up = -dy / (q || 1);

  const sp = sin(ang * 19 + 0.6);
  const spike = up > 0.22 && sp > 0 ? 0.082 * sp * sp * sp * sp * up : 0;
  const edge = 1 + spike;
  if (q > edge) return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };

  const ex = u - EX;
  const ey = v - EY;
  const e1 = ex * EYE_C + ey * EYE_S;
  const e2 = -ex * EYE_S + ey * EYE_C;
  const dTop = len2(e1, e2 - EYE_K) - EYE_R;
  const dBot = len2(e1, e2 + EYE_K) - EYE_R;
  const dl = Math.max(dTop, dBot);

  if (dl < 0) {
    const lidRimTop = len2(e1, e2 - EYE_K + 4.8) > EYE_R;
    const lidRimBot = len2(e1, e2 + EYE_K - 2.4) > EYE_R;
    if (lidRimTop || lidRimBot) {
      const bn = lidRimTop ? unit3(e1 * 0.012, 0.72, 0.68) : unit3(e1 * 0.012, -0.70, 0.70);
      return { hit: true, obj: O_EYE, mat: M_HEAD_SKIN, z: -96, nx: bn[0], ny: bn[1], nz: bn[2], aux: -1 };
    }
    const ballR = 46;
    const be1 = e1 - 4.5;
    const be2 = e2;
    const r2 = cl(be1 * be1 + be2 * be2, 0, ballR * ballR * 0.94);
    const bz = Math.sqrt(ballR * ballR - r2);
    const nEye = unit3(be1 / ballR, be2 / ballR, bz / ballR);
    const ir = len2(be1, be2);

    // Double wet corneal catchlights (primary lightning flash + smaller lantern reflection!)
    if (len2(e1 - 1.8, e2 + 7.4) < 3.0 || len2(e1 - 11.5, e2 - 4.8) < 1.6) {
      return { hit: true, obj: O_EYE, mat: M_EYE_SCLERA, z: -98 + bz * 0.25, nx: nEye[0], ny: nEye[1], nz: nEye[2], aux: 1.0 };
    }
    // Razor-sharp vertical abyssal slit pupil
    const slitHalfW = 4.9 * Math.sqrt(Math.max(0, 1 - sq(be2 / 18.4)));
    if (Math.abs(be1) < slitHalfW && Math.abs(be2) < 18.4) {
      return { hit: true, obj: O_EYE, mat: M_EYE_PUPIL, z: -98 + bz * 0.25, nx: nEye[0], ny: nEye[1], nz: nEye[2], aux: 0 };
    }
    // Engraved abyssal iris ring + subtle radial iris fiber striation
    if (ir < 19.2) {
      const iAng = atan2(be2, be1);
      const fiber = sin(iAng * 28) * 0.5 + 0.5;
      const isDarkRing = ir > 15.8 || (ir > 10.6 && ir < 11.8);
      if (isDarkRing) {
        return { hit: true, obj: O_EYE, mat: M_EYE_IRIS, z: -98 + bz * 0.25, nx: nEye[0], ny: nEye[1], nz: nEye[2], aux: 0.1 };
      }
      // Sculpted stippled iris ring around the slit pupil!
      return {
        hit: true,
        obj: O_EYE,
        mat: M_EYE_SCLERA,
        z: -98 + bz * 0.25,
        nx: nEye[0],
        ny: nEye[1],
        nz: nEye[2],
        aux: 0.64 + 0.28 * fiber,
      };
    }
    // Piercing curved bone sclera with smooth spherical upper-lid overhang & corner socket shading
    const lidShadow = ss(-9.0, -2.0, dTop);
    const cornerShad = ss(24, 48, Math.abs(e1)) * 0.36;
    return {
      hit: true,
      obj: O_EYE,
      mat: M_EYE_SCLERA,
      z: -98 + bz * 0.25,
      nx: nEye[0],
      ny: nEye[1],
      nz: nEye[2],
      aux: cl01(0.98 - 0.52 * lidShadow - cornerShad),
    };
  }

  const hTotal = headHeightAt(u, v);
  const eps = 1.4;
  const hx = (headHeightAt(u + eps, v) - headHeightAt(u - eps, v)) / (2 * eps);
  const hy = (headHeightAt(u, v + eps) - headHeightAt(u, v - eps)) / (2 * eps);
  const n = unit3(-hx, -hy, 1.0);

  let barnMat = M_HEAD_SKIN;
  let barnAux = 0;
  for (let i = 0; i < BARNACLES.length; i++) {
    const B = BARNACLES[i];
    const bd = len2(u - B.u, v - B.v);
    if (bd < B.r) {
      barnMat = M_BARNACLE;
      const f = bd / B.r;
      if (f < 0.42) barnAux = -1.0; // deep dark barnacle crater pit
      else if (Math.abs(f - 0.58) < 0.24) barnAux = 0.92; // bright volcanic crater rim!
      else barnAux = 0.45;
      break;
    }
  }

  // Crisp anatomical rim highlights + let 3D cranial normal shading flow smoothly in Pass 3!
  let cue = barnAux;
  if (q > edge - 0.028 && up > 0.16) cue = 1.0; // lightning back-rim on spiked crown
  else if (
    Math.abs(e1) < 60 &&
    ((e2 < 3 && ((dl > 4.4 && dl < 6.4) || (dl > 11.8 && dl < 13.8))) ||
      (e2 > 0 && Math.abs(e1) < 36 && dl > 7.4 && dl < 9.2))
  ) {
    cue = 0.94;
  } else if (e2 < -6 && dl > 19.5 && dl < 24.0 && Math.abs(e1) < 68) {
    cue = 0.96; // heavy overhanging orbital brow ridge catchlight
  }

  return {
    hit: true,
    obj: O_HEAD,
    mat: barnMat,
    z: -148 + hTotal,
    nx: n[0],
    ny: n[1],
    nz: n[2],
    aux: cue,
  };
}

// ============================================================================
// 5. TRUE 3D TILTED EIGHT-SPOKE SHIP'S HELM & PANELED OAK PEDESTAL
// ============================================================================
const HELM_YAW = -0.32;
const HELM_CY = cos(HELM_YAW);
const HELM_SY = sin(HELM_YAW);
const HELM_Z0 = 42;

function evalHelm(
  u: number,
  v: number,
): {
  hit: boolean;
  obj: number;
  mat: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  aux: number;
} {
  const du = u - WX;
  const dv = v - WY;
  if (du * du + dv * dv > 128 * 128) {
    return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
  }

  const lx = du / HELM_CY;
  const ly = dv;
  const rr = Math.hypot(lx, ly);
  if (rr > 124) {
    return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
  }

  const th = atan2(ly, lx);
  const ru = lx / (rr || 1);
  const rv = ly / (rr || 1);
  const planeZ = HELM_Z0 - lx * HELM_SY;
  const toCamN = (nlx: number, nly: number, nlz: number): V3 =>
    unit3(nlx * HELM_CY + nlz * HELM_SY, nly, -nlx * HELM_SY + nlz * HELM_CY);

  // 1) 3D Domed Brass Central Hub
  if (rr < 20.5) {
    const f = rr / 20.5;
    const domeZ = Math.sqrt(Math.max(0.01, 1 - f * f)) * 12.5;
    const n = toCamN(ru * f * 0.72, rv * f * 0.72, Math.sqrt(Math.max(0.1, 1 - f * f * 0.52)));
    let cue = 0;
    const capRing = Math.abs(rr - 10.0) < 1.1;
    const centerPin = rr < 3.4;
    const boltAngle = Math.round((th - PHI) / (PI / 4)) * (PI / 4) + PHI;
    const boltDist = len2(lx - cos(boltAngle) * 15.2, ly - sin(boltAngle) * 15.2);
    if (centerPin || capRing) cue = -1;
    else if (rr < 10.0) cue = 1;
    else if (boltDist < 1.65) cue = 0.92;
    return { hit: true, obj: O_HUB, mat: M_BRASS, z: planeZ + domeZ + 4, nx: n[0], ny: n[1], nz: n[2], aux: cue };
  }

  // 2) 3D Toroidal Wooden Felloe Rim with Brass Binding Inlay & Scarf Joints
  if (rr > 74.0 && rr < 90.0) {
    const tubeR = 8.0;
    const q = (rr - 82.0) / tubeR;
    const arch = Math.sqrt(Math.max(0.02, 1 - q * q));
    const n = toCamN(ru * q * 0.92, rv * q * 0.92, arch);
    const brassRing = Math.abs(rr - 82.0) < 1.25;
    const felloeJoint = (Math.abs(sin(4 * (th - PHI) - PI / 2)) * rr) / 4 < 0.85;
    return {
      hit: true,
      obj: O_RIM,
      mat: brassRing ? M_BRASS : M_HELM_WOOD,
      z: planeZ + arch * tubeR + 2,
      nx: n[0],
      ny: n[1],
      nz: n[2],
      aux: brassRing ? -2.5 : felloeJoint ? -2 : 0,
    };
  }

  // 3) 8 True 3D Lathe-Turned Wooden Spokes & Grooved Handles
  const k = Math.round((th - PHI) / (PI / 4));
  const ang = PHI + (k * PI) / 4;
  const ca = cos(ang);
  const sa = sin(ang);
  const al = lx * ca + ly * sa;
  const pp = -lx * sa + ly * ca;

  let hw = 0;
  if (al > 18 && al < 75.5) hw = 5.7 - (al - 18) * 0.024;
  else if (al >= 75.5 && al < 90.0) hw = 4.6;
  else if (al >= 90.0 && al < 95.0) hw = 5.8 - Math.abs(al - 92.4) * 0.42;
  else if (al >= 95.0 && al < 99.5) hw = 3.7;
  else if (al >= 99.5 && al < 115.0) hw = 3.7 + 2.4 * sin((PI * (al - 99.5)) / 15.5);
  else if (al >= 115.0 && al < 121.5) hw = 4.4 * Math.sqrt(Math.max(0, 1 - sq((al - 115.0) / 6.5)));

  if (al > 18 && hw > 0.3 && Math.abs(pp) < hw) {
    const q = pp / hw;
    const arch = Math.sqrt(Math.max(0.04, 1 - q * q));
    const n = toCamN(-sa * q, ca * q, arch);
    const groove =
      al > 89 &&
      (Math.abs(al - 94.2) < 0.78 || Math.abs(al - 99.5) < 0.78 || Math.abs(al - 114.6) < 0.78);
    return {
      hit: true,
      obj: O_SPOKE,
      mat: M_HELM_WOOD,
      z: planeZ + arch * hw,
      nx: n[0],
      ny: n[1],
      nz: n[2],
      aux: groove ? -2 : 0,
    };
  }

  return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
}

function evalHelmStand(u: number, v: number): { hit: boolean; z: number; nx: number; ny: number; nz: number; aux: number } {
  const du = u - WX;
  if (Math.abs(du) < 26 && v > 306 && v < 328) {
    const bevelTop = v < 310.5;
    const rightSide = du > 18.0;
    const n = bevelTop ? unit3(0.1, -0.82, 0.56) : rightSide ? unit3(0.84, 0, 0.54) : unit3(du / 36, 0, 0.94);
    return { hit: true, z: 22, nx: n[0], ny: n[1], nz: n[2], aux: bevelTop || rightSide ? 1 : 0.25 };
  }
  if (Math.abs(du) < 15.0 && v > 224 && v <= 306) {
    const rightBevel = du > 8.5;
    const panelRim = Math.abs(Math.abs(du) - 7.0) < 1.2 && v > 250 && v < 298;
    const n = rightBevel ? unit3(0.84, 0, 0.54) : unit3(du / 22, 0, 0.96);
    return { hit: true, z: 20, nx: n[0], ny: n[1], nz: n[2], aux: rightBevel ? 1 : panelRim ? 0.55 : 0.15 };
  }
  return { hit: false, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
}

// ============================================================================
// 6. SCULPTED 3D BRASS BINNACLE, QUADRANT CORRECTOR SPHERES & HURRICANE LANTERN
// ============================================================================
function evalBinnacleAndLantern(
  u: number,
  v: number,
): {
  hit: boolean;
  obj: number;
  mat: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  aux: number;
} {
  // 1) 3D Caged Hanging Maritime Hurricane Lantern at (LX, LY)
  if (Math.abs(u - LX) < 12 && v > 157 && v < 208) {
    const dx = u - LX;
    if (v < 169) {
      const dr = Math.abs(len2(dx, v - 164.5) - 4.0);
      if (dr < 1.25) {
        return { hit: true, obj: O_LANT, mat: M_IRON, z: LZ + 4, nx: dx / 5, ny: (v - 164.5) / 5, nz: 0.85, aux: -1 };
      }
      return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
    }
    if (v < 177.5) {
      const capHW = 3.8 + (v - 169) * 0.85;
      if (Math.abs(dx) < capHW) {
        const q = dx / capHW;
        const n = unit3(q * 0.78, -0.45, Math.sqrt(Math.max(0.05, 1 - q * q * 0.6)));
        return { hit: true, obj: O_LANT, mat: M_BRASS, z: LZ + 6, nx: n[0], ny: n[1], nz: n[2], aux: -1 };
      }
      return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
    }
    const bodyHW = v > 199.5 ? 9.6 : 8.8;
    if (Math.abs(dx) < bodyHW) {
      const q = dx / bodyHW;
      const nz = Math.sqrt(Math.max(0.06, 1 - q * q));
      if (v > 199.5 || Math.abs(dx) > 7.6 || Math.abs(dx) < 0.85) {
        const n = unit3(q * 0.85, v > 202 ? 0.25 : 0, nz);
        return { hit: true, obj: O_LANT, mat: v > 199.5 ? M_BRASS : M_IRON, z: LZ + 7 + nz * 4, nx: n[0], ny: n[1], nz: n[2], aux: -1 };
      }
      const n = unit3(q * 0.6, (v - LY) * 0.02, nz);
      return { hit: true, obj: O_LANT, mat: M_LANTERN_GLASS, z: LZ + 5 + nz * 5, nx: n[0], ny: n[1], nz: n[2], aux: 1.0 };
    }
  }

  // 2) Wrought-Iron Gooseneck Bracket Arm
  const arm = evalTube(ARM_TUBE, u, v);
  if (arm.hit) {
    return { hit: true, obj: O_BINN, mat: M_IRON, z: arm.z, nx: arm.nx, ny: arm.ny, nz: arm.nz, aux: -1 };
  }

  const du = u - BX;

  // 3) Twin 3D Spherical Quadrant Corrector Spheres on Iron Crossbar
  for (const ox of [-40.5, 40.5]) {
    const sx = du - ox;
    const sy = v - 229.5;
    const R = 10.8;
    const d2 = sx * sx + sy * sy;
    if (d2 < R * R) {
      const sz = Math.sqrt(R * R - d2);
      const n = unit3(sx / R, sy / R, sz / R);
      return { hit: true, obj: O_BINN, mat: M_BRASS, z: 24 + sz, nx: n[0], ny: n[1], nz: n[2], aux: 0.45 };
    }
  }
  if (Math.abs(du) < 40.5 && Math.abs(v - 229.5) < 2.6) {
    const q = (v - 229.5) / 2.6;
    const n = unit3(0, q * 0.9, Math.sqrt(Math.max(0.1, 1 - q * q * 0.81)));
    return { hit: true, obj: O_BINN, mat: M_IRON, z: 20, nx: n[0], ny: n[1], nz: n[2], aux: q < -0.35 ? 1 : 0 };
  }

  // 4) Domed Brass Binnacle Hood with Recessed Illuminated Compass Aperture & Top Finial
  const hx = du / 30.0;
  const hy = (v - 225.0) / 33.0;
  const dh = Math.hypot(hx, hy);
  if (v < 225.0 && dh < 1.0) {
    const finD = len2(du, v - 190.5);
    if (finD < 4.5) {
      const fz = Math.sqrt(Math.max(0.01, 4.5 * 4.5 - finD * finD));
      const n = unit3(du / 4.5, (v - 190.5) / 4.5, fz / 4.5);
      return { hit: true, obj: O_BINN, mat: M_BRASS, z: 32 + fz, nx: n[0], ny: n[1], nz: n[2], aux: 1.0 };
    }
    const domeZ = Math.sqrt(Math.max(0.02, 1 - dh * dh));
    const n = unit3(hx * 0.92, hy * 0.92, domeZ);

    const cwx = (du + 4.5) / 12.6;
    const cwy = (v - 211.5) / 8.0;
    const cw = Math.hypot(cwx, cwy);
    if (cw < 1.0) {
      const rimFrame = cw > 0.78;
      const needle = Math.abs(v - 211.5 - (du + 4.5) * 0.30) < 0.95 && cw < 0.70;
      const tick = cw > 0.62 && cw <= 0.76 && Math.abs(sin(atan2(cwy, cwx) * 4)) < 0.14;
      return {
        hit: true,
        obj: O_BINN,
        mat: rimFrame || needle || tick ? M_IRON : M_COMPASS,
        z: 24 + domeZ * 24,
        nx: n[0],
        ny: n[1],
        nz: n[2],
        aux: rimFrame || needle || tick ? -1 : 1.0,
      };
    }

    return {
      hit: true,
      obj: O_BINN,
      mat: M_BRASS,
      z: 24 + domeZ * 26,
      nx: n[0],
      ny: n[1],
      nz: n[2],
      aux: hy < -0.88 ? 1.0 : 0.4,
    };
  }

  // 5) Molded Brass Shoulder Collar
  if (v >= 225 && v < 235.5 && Math.abs(du) < 24.5) {
    const q = du / 24.5;
    const nz = Math.sqrt(Math.max(0.08, 1 - q * q));
    const n = unit3(q * 0.9, v < 227.5 ? -0.45 : 0, nz);
    return { hit: true, obj: O_BINN, mat: M_BRASS, z: 22 + nz * 18, nx: n[0], ny: n[1], nz: n[2], aux: v < 227.5 ? 1 : 0.3 };
  }

  // 6) Fluted Mahogany Binnacle Pedestal & Flared Molded Plinth
  if (v >= 235.5 && v < 324) {
    const hw = v > 307.5 ? 15.5 + (v - 307.5) * 0.72 : 15.5;
    if (Math.abs(du) < hw) {
      const q = du / hw;
      const nz = Math.sqrt(Math.max(0.08, 1 - q * q));
      const flute = v < 307.5 ? sin(q * PI * 3.5) * 0.18 : 0;
      const n = unit3(cl(q * 0.88 + flute, -0.98, 0.98), v > 307.5 && v < 310.5 ? -0.45 : 0, nz);
      return {
        hit: true,
        obj: O_BINN,
        mat: M_BINN_WOOD,
        z: 18 + nz * hw,
        nx: n[0],
        ny: n[1],
        nz: n[2],
        aux: v > 307.5 && v < 310.0 ? 1.0 : 0.2,
      };
    }
  }

  return { hit: false, obj: O_SKY, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
}

// ============================================================================
// 7. 9:16 FOREGROUND COIL OF HEMP ROPE & TWIN-HORNED DECK CLEAT + 16:9 RIGGING
// ============================================================================
function evalDeckCoilAndCleat(u: number, v: number): { hit: boolean; mat: number; z: number; nx: number; ny: number; nz: number; aux: number } {
  if (v < 375 || v > 505) return { hit: false, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };

  const dx = (u - 318) / 56;
  const dy = (v - 414) / 22;
  const r = Math.hypot(dx, dy);
  if (r > 0.24 && r < 1.02) {
    const turn = fract(r * 4.5);
    const tubeQ = (turn - 0.5) * 2;
    const arch = Math.sqrt(Math.max(0.05, 1 - tubeQ * tubeQ));
    const ang = atan2(dy, dx);
    const n = unit3(cos(ang) * tubeQ * 0.72, sin(ang) * tubeQ * 0.72 - 0.35, arch);
    const twist = sin(ang * 14 + turn * 4) > 0 ? 0.12 : -0.12;
    return {
      hit: true,
      mat: M_ROPE,
      z: 56 + arch * 6,
      nx: n[0],
      ny: n[1],
      nz: n[2],
      aux: Math.abs(tubeQ) > 0.82 ? -1 : 0.7 + twist,
    };
  }

  const cx = u - 124;
  const cy = v - 438;
  if (Math.abs(cx) < 34 && cy > -10 && cy < -1) {
    const endTaper = 1 - 0.55 * ss(14, 34, Math.abs(cx));
    const halfH = 4.6 * endTaper;
    if (Math.abs(cy + 5.5) < halfH) {
      const q = (cy + 5.5) / (halfH || 1);
      const n = unit3(cx / 60, q * 0.85, Math.sqrt(Math.max(0.1, 1 - q * q * 0.72)));
      return { hit: true, mat: M_IRON, z: 65, nx: n[0], ny: n[1], nz: n[2], aux: q < -0.35 ? 1 : 0 };
    }
  }
  if (Math.abs(cx) < 18 && cy >= -1 && cy < 11) {
    const leg = Math.abs(cx) < 11 && cy < 5;
    const base = cy >= 4 && Math.hypot(cx / 18, (cy - 7.5) / 4.2) < 1.0;
    if (leg || base) {
      const n = unit3(cx / 22, cy > 6 ? -0.4 : 0.1, 0.9);
      return { hit: true, mat: M_IRON, z: 62, nx: n[0], ny: n[1], nz: n[2], aux: base && cy < 6.2 ? 1 : 0 };
    }
  }
  return { hit: false, mat: M_SKY, z: -1e9, nx: 0, ny: 0, nz: 1, aux: 0 };
}

function evalFarLeftRigging(u: number, v: number): boolean {
  if (u > -8 || v > 205) return false;
  for (const xBase of [-28, -56, -84]) {
    const xLine = xBase + (205 - v) * 0.14;
    if (Math.abs(u - xLine) < 1.35) return true;
  }
  const xL = -84 + (205 - v) * 0.14;
  const xR = -28 + (205 - v) * 0.14;
  if (u > xL && u < xR && Math.abs(fract(v / 18) - 0.5) * 18 < 0.85) return true;
  return false;
}

// ============================================================================
// 8. CLASSIC 8x8 ORDERED BAYER THRESHOLD MATRIX (CRISP 1-BIT MARITIME STIPPLE)
// ============================================================================
const BAYER8: readonly (readonly number[])[] = (() => {
  let m = [[0]];
  for (let n = 1; n < 8; n *= 2) {
    const r: number[][] = [];
    for (let y = 0; y < n * 2; y++) {
      r.push([]);
      for (let x = 0; x < n * 2; x++) {
        r[y].push(4 * m[y % n][x % n] + [[0, 2], [3, 1]][(y / n) | 0][(x / n) | 0]);
      }
    }
    m = r;
  }
  return m.map((row) => row.map((v) => (v + 0.5) / 64));
})();

// ============================================================================
// MAIN RENDER PIPELINE
// ============================================================================
function render(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = width;
  const H = height;
  const N = W * H;
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && passPeel === 'print';
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const mTop = showHud ? Math.max(15, Math.round(H * 0.048)) : 0;
  const mBot = showHud ? Math.max(8, Math.round(H * 0.026)) : 0;
  const mSide = showHud ? Math.max(8, Math.round(W * 0.020)) : 0;
  const artW = Math.max(1, W - mSide * 2);
  const artH = Math.max(1, H - mTop - mBot);
  const view = showcaseView(artW, artH, opts, REF_W, REF_H);
  const pxScale = Math.max(1, Math.round(Math.min(W, H) / 360));

  const OBJ = new Uint8Array(N);
  const MAT = new Uint8Array(N);
  const ZB = new Float32Array(N);
  const NX = new Float32Array(N);
  const NY = new Float32Array(N);
  const NZ = new Float32Array(N);
  const AUX = new Float32Array(N);
  const US = new Float32Array(N);
  const VS = new Float32Array(N);
  const SHADOW = new Float32Array(N);
  const BIT = new Uint8Array(N);

  const L_FLASH = unit3(-0.60, -0.68, 0.42);
  const L_SKY_FILL = unit3(-0.22, -0.58, 0.78);

  // ==========================================================================
  // PASS 1: POPULATE TRUE 3D G-BUFFER IN DUTCH-ROLLED QUARTERDECK SPACE
  // ==========================================================================
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py - mTop + 0.5) * view.s;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px - mSide + 0.5) * view.s;
      const idx = row + px;

      const cx = rx - 240;
      const cy = ry - 180;
      const u = 240 + cx * COS_ROLL - cy * SIN_ROLL;
      const v = 180 + cx * SIN_ROLL + cy * COS_ROLL;
      US[idx] = u;
      VS[idx] = v;

      let obj = O_SKY;
      let mat = M_SKY;
      let z = -300;
      let nx = 0, ny = 0, nz = 1;
      let aux = 0;
      let shadow = 1.0;

      const hzu = horizonY(u);

      // ---- 1. Foreground Starboard Curling Tentacle 2 ----
      const t2 = evalTube(TENT2_TUBE, u, v);
      if (t2.hit) {
        obj = O_TENT2;
        z = t2.z;
        nx = t2.nx;
        ny = t2.ny;
        nz = t2.nz;
        const vent = -t2.across;
        if (vent > 0.18 && t2.r > 3.6) {
          mat = M_TENT_SUCKER;
          const sc = evalSuckerCup(t2.s, vent, t2.r, nx, ny, nz);
          nx = sc.nx;
          ny = sc.ny;
          nz = sc.nz;
          aux = sc.aux;
        } else {
          mat = M_TENT_DARK;
          // Tactile transverse muscular hide rings along dorsal flank
          aux = 0.5 + 0.5 * sin(t2.s * 0.42 + t2.across * 1.4);
        }
      }

      // ---- 2. Braided 3D Lashing Rope + Double-Turn Spoke Knot Collar ----
      if (obj === O_SKY) {
        const kn = evalTube(KNOT_TUBE, u, v);
        const rp = kn.hit ? kn : evalTube(ROPE_TUBE, u, v);
        if (rp.hit) {
          obj = O_ROPE;
          mat = M_ROPE;
          z = rp.z;
          const twist = sin(rp.s * 0.85 + rp.across * 2.4) * 0.36;
          const rn = unit3(rp.nx + twist * 0.45, rp.ny - twist * 0.3, rp.nz);
          nx = rn[0];
          ny = rn[1];
          nz = rn[2];
          aux = 0.72 + 0.28 * sin(rp.s * 0.85 + rp.across * 2.4);
        }
      }

      // ---- 3. True 3D Tilted Eight-Spoke Ship's Helm ----
      if (obj === O_SKY) {
        const h = evalHelm(u, v);
        if (h.hit) {
          obj = h.obj;
          mat = h.mat;
          z = h.z;
          nx = h.nx;
          ny = h.ny;
          nz = h.nz;
          aux = h.aux;
        }
      }

      // ---- 4. 3D Paneled Oak Helm Stand ----
      if (obj === O_SKY) {
        const st = evalHelmStand(u, v);
        if (st.hit) {
          obj = O_STAND;
          mat = M_HELM_WOOD;
          z = st.z;
          nx = st.nx;
          ny = st.ny;
          nz = st.nz;
          aux = st.aux;
        }
      }

      // ---- 5. 3D Brass Binnacle, Corrector Spheres & Hanging Storm Lantern ----
      if (obj === O_SKY) {
        const bn = evalBinnacleAndLantern(u, v);
        if (bn.hit) {
          obj = bn.obj;
          mat = bn.mat;
          z = bn.z;
          nx = bn.nx;
          ny = bn.ny;
          nz = bn.nz;
          aux = bn.aux;
        }
      }

      // ---- 6. 9:16 Foreground Coiled Mooring Rope & Twin-Horned Deck Cleat ----
      if (obj === O_SKY) {
        const clt = evalDeckCoilAndCleat(u, v);
        if (clt.hit) {
          obj = O_CLEAT;
          mat = clt.mat;
          z = clt.z;
          nx = clt.nx;
          ny = clt.ny;
          nz = clt.nz;
          aux = clt.aux;
        }
      }

      // ---- 7. 3D Perspective Rain-Slicked Caulked Quarterdeck Planks (v > 259.5) ----
      if (obj === O_SKY && v > 259.5) {
        obj = O_DECK;
        mat = M_DECK_WOOD;
        const dv = Math.max(8, v - 150);
        z = -12 + (v - 259.5) * 0.48;
        const pk = 1350 / dv;
        const rowId = Math.floor(pk);
        const fPlank = fract(pk);
        const seamW = 1350 / (dv * dv);
        const buttFrac = fract(((u - 240) / dv) * 2.2 + hash2(rowId, 5));
        const isSeam = fPlank < seamW * 1.15 || buttFrac < 2.2 / dv;
        const bevelY = fPlank < seamW * 2.8 ? -0.26 : fPlank > 1 - seamW * 2.2 ? 0.18 : 0;
        const grain = (vnoise(u * 0.09, rowId * 2.7, 77) - 0.5) * 0.08;
        const dn = unit3(grain, -0.84 + bevelY, 0.54);
        nx = dn[0];
        ny = dn[1];
        nz = dn[2];

        // Crisp 3D hard cast shadows on the deck from binnacle pedestal & helm stand
        const fx = u - LX;
        const fy = v - 312;
        const da = atan2(fy, fx) - (PI - 0.197);
        const wrapDa = Math.abs(da - TAU * Math.round(da / TAU));
        if (len2(fx, fy) > 38 && wrapDa < 0.42) shadow = 0.0;
        const hxS = u - WX;
        const hyS = v - 318;
        if (hxS < -10 && hyS > -6 && Math.abs(hyS - -hxS * 0.42) < 16) shadow = Math.min(shadow, 0.15);

        const wetGlint =
          isSeam && ((v < 318 && hash2(rowId, Math.floor(u / 28), 3) > 0.76) || (v >= 355 && hash2(rowId, Math.floor(u / 34), 7) > 0.70))
            ? 1.0
            : 0.0;
        aux = isSeam ? (wetGlint > 0 ? 2.0 : -1.0) : hash2(rowId, 13);
      }

      // ---- 8. 3D Turned Wooden Balustrade / Quarterdeck Rail (v = 202.5..259.5) ----
      if (obj === O_SKY && v >= 202.5 && v <= 259.5) {
        if (v < 213.0) {
          obj = O_RAIL;
          mat = M_RAIL_WOOD;
          z = -10;
          const q = (v - 207.8) / 5.2;
          const rn = unit3(0, q * 0.85, Math.sqrt(Math.max(0.12, 1 - q * q * 0.72)));
          nx = rn[0];
          ny = rn[1];
          nz = rn[2];
          aux = v < 205.2 ? 1.0 : 0;
        } else if (v > 250.5) {
          obj = O_RAIL;
          mat = M_RAIL_WOOD;
          z = -10;
          const q = (v - 255.0) / 4.5;
          const rn = unit3(0, q * 0.82, Math.sqrt(Math.max(0.15, 1 - q * q * 0.67)));
          nx = rn[0];
          ny = rn[1];
          nz = rn[2];
          aux = v < 252.5 ? 1.0 : 0;
        } else {
          const spacing = 25.5;
          const cb = Math.round((u - 9) / spacing);
          const du = u - 9 - spacing * cb;
          const tt = (v - 213.0) / 37.5;
          const isPost = cb === -2 || cb === 19;
          const hw = isPost
            ? 7.2
            : tt < 0.12 || tt > 0.88
              ? 4.9
              : 3.1 + 2.4 * sin(PI * tt) + 0.6 * sin(PI * tt * 3);
          if (Math.abs(du) < hw) {
            obj = O_RAIL;
            mat = M_RAIL_WOOD;
            const q = du / hw;
            const nzB = Math.sqrt(Math.max(0.08, 1 - q * q));
            const slopeY = !isPost && tt >= 0.12 && tt <= 0.88 ? -cos(PI * tt) * 0.25 : 0;
            const rn = unit3(q * 0.90, slopeY, nzB);
            z = -14 + nzB * hw;
            nx = rn[0];
            ny = rn[1];
            nz = rn[2];
            aux = 0;
          }
        }
      }

      // ---- 9. Colossal Arching 3D Tentacle 1 Behind the Rail ----
      if (obj === O_SKY) {
        const t1 = evalTube(TENT1_TUBE, u, v);
        if (t1.hit) {
          obj = O_TENT1;
          z = t1.z;
          nx = t1.nx;
          ny = t1.ny;
          nz = t1.nz;
          const vent = -t1.across;
          if (vent > 0.18 && t1.r > 3.6) {
            mat = M_TENT_SUCKER;
            const sc = evalSuckerCup(t1.s, vent, t1.r, nx, ny, nz);
            nx = sc.nx;
            ny = sc.ny;
            nz = sc.nz;
            aux = sc.aux;
          } else {
            mat = M_TENT_DARK;
            aux = vent < -0.78 ? 2.0 : 0.5 + 0.5 * sin(t1.s * 0.36 + t1.across * 1.6);
          }
        }
      }

      // ---- 10. Sculpted 3D Leviathan Head & Iconic Almond Slit Eye ----
      if (obj === O_SKY) {
        const hd = evalLeviathanHead(u, v, hzu);
        if (hd.hit) {
          obj = hd.obj;
          mat = hd.mat;
          z = hd.z;
          nx = hd.nx;
          ny = hd.ny;
          nz = hd.nz;
          aux = hd.aux;
        }
      }

      // ---- 11. 3D Sculpted Rolling Storm Swells & Lightning-Strike Spray Plume ----
      if (obj === O_SKY && v >= hzu) {
        obj = O_SEA;
        mat = M_SEA;
        const w = v - hzu;
        z = -180 + w * 0.95;
        // Intersecting rolling storm swells with sculpted sloped faces & foaming crests!
        const rowW = Math.floor(w / 7.5);
        const swellShift = 3.2 * sin(u * 0.042 + rowW * 1.45) + 1.4 * sin(u * 0.11 - rowW * 0.8);
        const ph = fract((w + swellShift) / 7.5);
        const wn = unit3(
          0.36 * cos(u * 0.042 + rowW * 1.45),
          -0.86 + 0.42 * (ph - 0.5),
          0.52 + 0.25 * (1 - ph),
        );
        nx = wn[0];
        ny = wn[1];
        nz = wn[2];
        // Churning spray & violent whitecaps under the lightning strike (`u ≈ 132`) + sculpted wave-face foam!
        const strikeProx = exp(-sq((u - 134) / 26)) * exp(-w / 28);
        const crestBreak = sin(u * 0.036 + rowW * 2.5) + 0.35 * sin(u * 0.095 - rowW * 1.7) + strikeProx * 1.3;
        const isFoam = ph < 0.24 && crestBreak > 0.22;
        const isSlope = ph >= 0.24 && ph < 0.62 && crestBreak > -0.15;
        aux = isFoam ? 1.0 : isSlope ? cl01((0.62 - ph) * 1.45) * (0.42 + 0.48 * strikeProx) : 0;
      }

      // ---- 12. 16:9 Far-Left Pitched Shrouds & Ratline Rigging ----
      if (obj === O_SKY && evalFarLeftRigging(u, v)) {
        obj = O_RIGGING;
        mat = M_IRON;
        z = -120;
        nx = 0.65;
        ny = -0.25;
        nz = 0.72;
        aux = 0;
      }

      // ---- 13. Volumetric Mammatus Storm Ceiling, Billowing Cumulonimbus & Forked Lightning ----
      if (obj === O_SKY) {
        const bd = boltDist(u, v);
        const clF = evalCloudField(u, v);
        if (bd < 0) {
          obj = O_SKY;
          mat = M_BOLT;
          z = -210;
          nx = 0;
          ny = 0;
          nz = 1;
          aux = 1.0;
        } else if (clF.darkH > 0) {
          obj = O_CLOUD;
          mat = M_CLOUD_DARK;
          z = -240 + clF.darkH * 1.4;
          const eps = 2.0;
          const clR = evalCloudField(u + eps, v).darkH;
          const clD = evalCloudField(u, v + eps).darkH;
          const cn = unit3(-(clR - clF.darkH) * 0.32, -(clD - clF.darkH) * 0.32, 1.0);
          nx = cn[0];
          ny = cn[1];
          nz = cn[2];
          aux = clF.darkH;
        } else if (clF.litH > 0) {
          obj = O_SKY;
          mat = M_CLOUD_LIT;
          z = -265 + clF.litH * 1.4;
          const eps = 2.2;
          const clR = evalCloudField(u + eps, v).litH;
          const clD = evalCloudField(u, v + eps).litH;
          const cn = unit3(-(clR - clF.litH) * 0.46, -(clD - clF.litH) * 0.46, 1.0);
          nx = cn[0];
          ny = cn[1];
          nz = cn[2];
          // Encode bank + dome height into aux (`bank 0 -> +litH`, `bank 1 -> -litH`)
          aux = clF.bank === 0 ? clF.litH : -clF.litH;
        } else {
          obj = O_SKY;
          mat = M_SKY;
          z = -300;
          aux = bd;
        }
      }

      OBJ[idx] = obj;
      MAT[idx] = mat;
      ZB[idx] = z;
      NX[idx] = nx;
      NY[idx] = ny;
      NZ[idx] = nz;
      AUX[idx] = aux;
      SHADOW[idx] = shadow;
    }
  }

  // ==========================================================================
  // PASS 2: GLASS-BOX PASS PEELS (`base_tone`, `normals_shadow`, `geometry`)
  // ==========================================================================
  const out = new Uint8Array(N * 4);
  const aoTap = Math.max(1, Math.round(2.4 * pxScale));

  if (passPeel !== 'print') {
    for (let py = 0; py < H; py++) {
      const row = py * W;
      for (let px = 0; px < W; px++) {
        const idx = row + px;
        const m = MAT[idx];
        const obj = OBJ[idx];
        const z = ZB[idx];
        const nx = NX[idx];
        const ny = NY[idx];
        const nz = NZ[idx];
        const aux = AUX[idx];
        const sh = SHADOW[idx];
        const u = US[idx];
        const v = VS[idx];

        let ao = 1.0;
        if (obj !== O_SKY && obj !== O_CLOUD) {
          const zL = ZB[row + Math.max(0, px - aoTap)];
          const zR = ZB[row + Math.min(W - 1, px + aoTap)];
          const zU = ZB[Math.max(0, py - aoTap) * W + px];
          const zD = ZB[Math.min(H - 1, py + aoTap) * W + px];
          const occ =
            cl01((zL - z - 1.5) / 18) +
            cl01((zR - z - 1.5) / 18) +
            cl01((zU - z - 1.5) / 18) +
            cl01((zD - z - 1.5) / 18);
          ao = cl(1 - 0.16 * occ, 0.36, 1.0);
        }

        let r = 0, g = 0, b = 0;
        if (passPeel === 'base_tone') {
          switch (m) {
            case M_SKY: r = 0.09; g = 0.11; b = 0.14; break;
            case M_CLOUD_DARK: r = 0.14; g = 0.16; b = 0.19; break;
            case M_CLOUD_LIT: r = aux >= 0 ? 0.86 : 0.48; g = aux >= 0 ? 0.84 : 0.50; b = aux >= 0 ? 0.77 : 0.52; break;
            case M_BOLT: r = 0.98; g = 0.97; b = 0.92; break;
            case M_SEA: r = aux > 0.7 ? 0.80 : 0.12; g = aux > 0.7 ? 0.82 : 0.19; b = aux > 0.7 ? 0.78 : 0.24; break;
            case M_HEAD_SKIN: r = 0.16; g = 0.21; b = 0.22; break;
            case M_BARNACLE: r = 0.62; g = 0.60; b = 0.54; break;
            case M_EYE_SCLERA: r = 0.93; g = 0.90; b = 0.80; break;
            case M_EYE_IRIS: r = 0.42; g = 0.38; b = 0.30; break;
            case M_EYE_PUPIL: r = 0.06; g = 0.06; b = 0.06; break;
            case M_TENT_DARK: r = 0.21; g = 0.24; b = 0.25; break;
            case M_TENT_SUCKER: r = 0.82; g = 0.77; b = 0.68; break;
            case M_RAIL_WOOD: r = 0.36; g = 0.26; b = 0.19; break;
            case M_DECK_WOOD: r = aux < -0.5 ? 0.14 : 0.38; g = aux < -0.5 ? 0.10 : 0.29; b = aux < -0.5 ? 0.08 : 0.21; break;
            case M_BRASS: r = 0.74; g = 0.61; b = 0.34; break;
            case M_BINN_WOOD: r = 0.32; g = 0.20; b = 0.14; break;
            case M_COMPASS: r = 0.92; g = 0.89; b = 0.80; break;
            case M_IRON: r = 0.20; g = 0.21; b = 0.23; break;
            case M_LANTERN_GLASS: r = 0.98; g = 0.93; b = 0.74; break;
            case M_HELM_WOOD: r = 0.48; g = 0.31; b = 0.19; break;
            case M_ROPE: r = 0.78; g = 0.70; b = 0.55; break;
          }
        } else if (passPeel === 'normals_shadow') {
          const sMod = obj === O_SKY ? 0.88 : (0.50 + 0.50 * ao) * (0.62 + 0.38 * sh);
          r = (nx * 0.5 + 0.5) * sMod;
          g = (ny * 0.5 + 0.5) * sMod;
          b = (nz * 0.5 + 0.5) * sMod;
        } else {
          if (m === M_BOLT || m === M_LANTERN_GLASS) {
            r = 0.96; g = 0.95; b = 0.91;
          } else if (obj === O_SKY && m === M_SKY) {
            const dL = len2(u - LX, v - LY);
            const bg = 0.11 + 0.14 * exp(-dL / 85);
            r = bg * 0.96; g = bg * 0.95; b = bg * 0.93;
          } else {
            const toLx = LX - u;
            const toLy = LY - v;
            const toLz = LZ - z;
            const dl = Math.hypot(toLx, toLy, toLz) || 1;
            const ndl = cl01((nx * toLx + ny * toLy + nz * toLz) / dl);
            const atten = exp(-dl / 270);
            const ndf = cl01(nx * L_FLASH[0] + ny * L_FLASH[1] + nz * L_FLASH[2]);
            const rim = sq(1 - cl01(nz)) * (0.4 + 0.6 * ndf);
            const clay =
              (0.14 + 0.68 * ndl * atten * sh + 0.24 * cl01(nx * L_SKY_FILL[0] + ny * L_SKY_FILL[1] + nz * L_SKY_FILL[2])) * ao +
              0.22 * rim;
            r = cl01(clay * 0.99);
            g = cl01(clay * 0.96);
            b = cl01(clay * 0.91);
          }
        }

        const o = idx * 4;
        out[o] = cl(Math.round(r * 255), 0, 255);
        out[o + 1] = cl(Math.round(g * 255), 0, 255);
        out[o + 2] = cl(Math.round(b * 255), 0, 255);
        out[o + 3] = 255;
      }
    }
    return out;
  }

  // ==========================================================================
  // PASS 3: SCULPTURAL 3D TWO-LIGHT CHIAROSCURO -> PURE 1-BIT BAYER STIPPLE
  // ==========================================================================
  const flashBoost = 1 + 0.18 * transient;
  const lanternBoost = 1 + 0.12 * bodyEnergy;

  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const idx = row + px;
      const obj = OBJ[idx];
      const m = MAT[idx];
      const z = ZB[idx];
      const nx = NX[idx];
      const ny = NY[idx];
      const nz = NZ[idx];
      const aux = AUX[idx];
      const sh = SHADOW[idx];
      const u = US[idx];
      const v = VS[idx];

      // 3D vector to hanging storm lantern & half-vector for metallic brass/wet speculars
      const lx = LX - u;
      const ly = LY - v;
      const lz = LZ - z;
      const lDist2D = len2(lx, ly);
      const lDist3D = Math.hypot(lx, ly, lz) || 1;
      const lDirX = lx / lDist3D;
      const lDirY = ly / lDist3D;
      const lDirZ = lz / lDist3D;
      const ndLantern = cl01(nx * lDirX + ny * lDirY + nz * lDirZ);
      const ndLantern2D = (nx * lx + ny * ly) / (lDist2D || 1);
      const hVec = unit3(lDirX, lDirY, lDirZ + 1.0);
      const specL = powPos(cl01(nx * hVec[0] + ny * hVec[1] + nz * hVec[2]), 10);

      // Lightning bolt directional light from upper-left arch strike heart (156, 75, -180)
      const flx = 156 - u;
      const fly = 72 - v;
      const flz = -80 - z;
      const flDist = Math.hypot(flx, fly, flz) || 1;
      const ndFlash = cl01((nx * flx + ny * fly + nz * flz) / flDist);

      let t = 0;

      if (m === M_BOLT || m === M_LANTERN_GLASS) {
        t = 1.0;
      } else if (m === M_CLOUD_DARK) {
        // Brooding pitch-dark mammatus storm ceiling with subtle lightning under-lobe glow!
        const bd = boltDist(u, v);
        const upperBoltGlow = v < 28 ? 0.56 * cl01(1 - bd / (9.5 * flashBoost)) : 0;
        const underLobe = ss(4.2, 0.5, aux) * cl01(ny * 0.75 + 0.35) * 0.26 * flashBoost;
        t = Math.max(upperBoltGlow, underLobe > 0.14 ? underLobe : 0);
      } else if (m === M_CLOUD_LIT) {
        if (aux >= 0) {
          // Towering 3D Cumulonimbus Thunderhead behind Leviathan:
          // Blazing pure-bone flash-lit upper crowns rolling through crisp 1-bit stipple into sculpted brooding storm bellies!
          const cloudLit = cl01(nx * -0.58 + ny * -0.68 + nz * 0.44);
          const edgeRim = ss(7.0, 1.2, aux) * cl01(ny * -0.85 + nx * -0.45 + 0.35) * 0.55;
          const bellyDark = ss(62, 138, v) * 0.44;
          const vTone = cl01((0.36 + 0.96 * powPos(cloudLit, 1.15) + edgeRim - bellyDark) * flashBoost);
          t = vTone > 0.80 ? 1.0 : vTone < 0.08 ? 0 : cl01((vTone - 0.08) / 0.74);
        } else {
          // Subtle distant flash-lit storm cloud rim behind TENT1 on the far-left horizon!
          const cloudLit = cl01(nx * 0.55 + ny * -0.72 + nz * 0.40);
          const dH = -aux;
          const rim = ss(6.0, 0.8, dH) * 0.42 + powPos(cloudLit, 1.5) * 0.34;
          t = rim > 0.16 ? cl01(rim * flashBoost) : 0;
        }
      } else if (m === M_SKY) {
        // Pitch-black storm sky pierced by tight forked lightning electric corona & splash mist at horizon!
        const bGlow = 0.68 * cl01(1 - aux / (8.5 * flashBoost));
        const dFlash = len2((u - 154) / 34, (v - 82) / 56);
        const archFlash = 0.38 * cl01(1 - dFlash) * flashBoost;
        // Erupting lightning-strike mist & foam spray rising above the sea horizon right under the strike!
        const sprayDist = len2((u - 134) / 28, (v - (horizonY(u) - 4)) / 18);
        const sprayMist = 0.62 * cl01(1 - sprayDist) * (0.55 + 0.45 * vnoise(u * 0.18, v * 0.18, 99));
        t = Math.max(bGlow, archFlash, sprayMist);
      } else if (m === M_SEA) {
        // Rolling 3D sculpted tempest swells: crisp breaking whitecaps + stippled flash/lantern wave faces!
        const lantWater = cl01(ndLantern) * cl01(1 - lDist2D / 165) * 0.46;
        const flashWater = cl01(ndFlash) * exp(-sq((u - 150) / 145)) * 0.42;
        if (aux >= 0.95) t = 1.0;
        else {
          const face = aux * (0.65 + 0.65 * Math.max(lantWater, flashWater));
          t = Math.max(face, lantWater * 0.65);
          if (t < 0.14) t = 0;
        }
      } else if (obj === O_RIGGING) {
        t = 0;
      } else if (obj === O_EYE) {
        if (m === M_EYE_PUPIL || m === M_EYE_IRIS || m === M_HEAD_SKIN) {
          t = 0;
        } else {
          // Curved 3D eyeball sclera + sculpted radial iris ring + upper-lid overhang stipple!
          t = aux >= 0.94 ? 1.0 : aux;
        }
      } else if (obj === O_HEAD) {
        // Truly 3D Sculpted Abyssal Leviathan Head:
        // Heavy overhanging orbital brow ridge, muscular temple/cheek chiaroscuro, dorsal spine bevels & barnacle cones!
        if (aux <= -0.5) {
          t = 0; // dark volcanic barnacle crater pit
        } else if (aux >= 0.88) {
          t = 1.0; // razor-sharp bone crown rim, lid folds, brow crest & barnacle crater lips
        } else {
          // Dramatic dual-light 3D cranial modeling: lightning grazing the brow/crown + lantern wrapping the wet cheek!
          const crownLit = powPos(cl01(nx * -0.68 + ny * -0.62 + nz * 0.36), 1.65) * 0.66 * flashBoost;
          const cheekLant = powPos(ndLantern, 1.35) * cl01(1 - lDist2D / 155) * 0.72 * lanternBoost;
          const barnSlope = m === M_BARNACLE ? 0.32 * cl01(nx * -0.5 - ny * 0.7 + nz * 0.5) : 0;
          const wetSpec = powPos(cl01(nx * -0.42 - ny * 0.52 + nz * 0.74), 9) * 0.38;
          const raw = Math.max(crownLit, cheekLant) + barnSlope + wetSpec;
          t = raw > 0.15 ? cl01(raw) : 0;
        }
      } else if (obj === O_TENT1 || obj === O_TENT2) {
        if (m === M_TENT_SUCKER) {
          // Sculpted 3D concave sucker cups: deep dark pit (-1), outer cup shadow (-0.6), stipple bowl (0.36), bright fleshy rim (1.0)!
          if (aux <= -0.8) t = 0;
          else if (aux < -0.2) t = 0;
          else if (aux < 0.55) t = 0.42; // delicate stipple shading inside every concave cup bowl!
          else t = aux > 0.90 ? 1.0 : aux;
        } else if (obj === O_TENT1) {
          // Colossal arching tentacle: blazing lightning outer rim + sculpted wet cylindrical stipple roll facing the bolt!
          if (aux >= 1.8) {
            t = 1.0;
          } else {
            const boltRoll = powPos(cl01(nx * -0.66 + ny * -0.44 + nz * 0.42), 1.6) * 0.56 * flashBoost;
            const ringTex = 0.84 + 0.16 * aux;
            const vRoll = boltRoll * ringTex;
            t = vRoll > 0.16 ? cl01(vRoll) : 0;
          }
        } else {
          // Foreground starboard tentacle: dramatic warm lantern highlight crest rolling smoothly via stipple around the wet cylinder!
          const lRoll = cl01(ndLantern2D * 0.82 + nz * 0.25) * cl01(1 - lDist2D / 215) * lanternBoost;
          const wetSpec = specL * cl01(1 - lDist2D / 185) * 0.85;
          const ringTex = 0.86 + 0.14 * aux;
          const vRoll = (powPos(lRoll, 1.25) * 0.92 + wetSpec) * ringTex;
          t = vRoll > 0.68 ? 1.0 : vRoll > 0.16 ? cl01((vRoll - 0.12) / 0.62) : 0;
        }
      } else if (obj === O_ROPE) {
        // 3D braided hemp rope with helical strand shading!
        t = aux > 0.62 ? 1.0 : 0.45;
      } else if (obj === O_CLEAT) {
        if (m === M_ROPE) {
          const coilLit = cl01(ndLantern * 0.65 + nz * 0.35) * cl01(1 - len2(u - 340, v - 360) / 185);
          t = aux < -0.5 ? 0 : coilLit > 0.38 ? 1.0 : coilLit > 0.14 ? cl01((coilLit - 0.12) / 0.28) : 0;
        } else {
          t = aux > 0.5 ? 1.0 : 0;
        }
      } else if (obj === O_HUB || obj === O_RIM || obj === O_SPOKE) {
        // Museum-grade 3D Ship's Helm: continuous cylindrical/toroidal 1-bit stipple chiaroscuro + gleaming brass inlay!
        const need = 0.18 + lDist2D / 820;
        if (obj === O_HUB) {
          if (aux < -0.5) t = 0;
          else if (aux > 0.82) t = 1;
          else {
            const hubLit = cl01((ndLantern2D - need + 0.38) / 0.62) + specL * 0.55;
            t = hubLit > 0.78 ? 1.0 : hubLit > 0.18 ? cl01(hubLit) : 0;
          }
        } else {
          // Smooth 3D lantern-lit wooden spoke & rim curve (bright specular ridge -> stippled turn -> deep ink shadow!)
          const woodLit = cl01((ndLantern2D - need + 0.24) / 0.46) * (0.95 - lDist2D / 900) + specL * 0.38;
          let base = woodLit > 0.72 ? 1.0 : woodLit > 0.16 ? cl01(woodLit * 0.92) : 0;
          if (aux < -2.2) base = base > 0.45 ? 0 : 1.0; // crisp recessed brass binding inlay ring
          else if (aux < -1.5) base = base > 0.5 ? 0 : 1; // felloe joints & lathe grooves
          t = base;
        }
      } else if (obj === O_STAND) {
        if (aux >= 0.9) t = 1.0;
        else {
          const stLit = cl01(ndLantern) * 0.58 + aux * 0.35;
          t = stLit > 0.22 ? cl01(stLit) : 0;
        }
      } else if (obj === O_BINN || obj === O_LANT) {
        if (m === M_COMPASS) {
          t = 1.0;
        } else if (aux < -0.5) {
          t = 0;
        } else if (aux >= 0.95) {
          t = 1.0;
        } else if (m === M_BRASS) {
          // Rich 3D metallic spherical chiaroscuro on brass binnacle hood & twin quadrant corrector spheres!
          const topRim = ny < -0.82 ? 1.0 : 0;
          const metalBody = powPos(cl01(ndLantern2D * 0.85 + nz * 0.22), 1.1) * 0.95 + specL * 0.85;
          const rimBounce = powPos(cl01(-nx * 0.7 - ny * 0.35), 2.5) * 0.34 * flashBoost;
          const val = Math.max(topRim, metalBody, rimBounce);
          t = val > 0.72 ? 1.0 : val > 0.16 ? cl01(val) : 0;
        } else {
          // Fluted mahogany binnacle pedestal: smooth 3D cylindrical lantern wrap + crisp right highlight!
          const colLit = cl01(nx * 0.95 + nz * 0.18) * 0.92;
          t = colLit > 0.68 ? 1.0 : colLit > 0.20 ? cl01((colLit - 0.16) / 0.56) : 0;
        }
      } else if (obj === O_DECK) {
        // Foreshortened rain-slicked wooden deck: glowing lantern pool + smooth stipple falloff + dark seams + wet lightning reflections!
        const poolDist = len2((u - 388) / 128, (v - 304) / 40);
        const lit = cl01((1.14 - poolDist) / 0.30) * lanternBoost * sh;
        if (aux >= 1.5) {
          t = 1.0; // wet plank caulk seams catching the overhead lightning flash!
        } else if (aux < -0.5) {
          t = 0; // crisp dark caulked plank seams inside the lantern pool
        } else {
          // Subtle wet rain-slicked shimmer reflecting the overhead lightning flash on the dark port-side planks!
          const wetStreak =
            exp(-sq((u - 160) / 95)) *
            ss(262, 295, v) *
            ss(355, 295, v) *
            powPos(vnoise(u * 0.045, v * 0.22, 61), 2.2) *
            0.34 *
            flashBoost *
            sh;
          const deckVal = Math.max(lit, wetStreak);
          t = deckVal >= 0.92 ? 1.0 : deckVal <= 0.10 ? 0 : deckVal;
        }
      } else if (obj === O_RAIL) {
        // 3D lathe-turned balusters & beveled cap rail with smooth cylindrical lantern stipple!
        const railLit = cl01((126 - lDist2D) / 36) * lanternBoost;
        if (aux >= 0.95) {
          t = 1.0;
        } else {
          const cylLit = cl01(nx * lDirX + nz * 0.42);
          const balVal = railLit * (0.20 + 0.95 * cylLit) + cl01(ndFlash) * 0.22 * flashBoost;
          t = balVal > 0.78 ? 1.0 : balVal > 0.15 ? cl01(balVal) : 0;
        }
      }

      // Silky radial atmospheric mist halo glowing behind the hanging hurricane lantern!
      if (obj <= O_DECK && obj !== O_EYE) {
        if (lDist2D > 12) {
          const halo = 0.94 * cl01(1 - (lDist2D - 12) / (30 * lanternBoost));
          if (halo > t) t = halo;
        }
      }

      if (obj <= O_SEA && m !== M_BOLT && subBass > 0.01) {
        t = cl01(t - 0.06 * subBass);
      }

      // Pure 1-bit monochrome quantization via crisp native-pixel Bayer 8x8 ordered maritime stipple
      BIT[idx] = t >= 0.98 ? 1 : t <= 0.02 ? 0 : t > BAYER8[py & 7][px & 7] ? 1 : 0;
    }
  }

  // ==========================================================================
  // PASS 4: OBJECT-ID INVERSE SILHOUETTE RIMS + SLASHING WIND-DRIVEN RAIN
  // ==========================================================================
  const rimRad = pxScale;
  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const idx = row + px;
      let on = BIT[idx];
      const myObj = OBJ[idx];

      if (myObj > O_SKY) {
        let hitBehind = -1;
        if (px >= rimRad && OBJ[idx - rimRad] < myObj) hitBehind = idx - rimRad;
        else if (px + rimRad < W && OBJ[idx + rimRad] < myObj) hitBehind = idx + rimRad;
        else if (py >= rimRad && OBJ[idx - rimRad * W] < myObj) hitBehind = idx - rimRad * W;
        else if (py + rimRad < H && OBJ[idx + rimRad * W] < myObj) hitBehind = idx + rimRad * W;
        if (hitBehind >= 0) {
          on = 1 - BIT[hitBehind];
        }
      }

      // Crisp slashing wind-driven storm rain streaks (avoiding eye, lantern glass, compass & lightning core!)
      if (myObj !== O_EYE && myObj !== O_LANT && MAT[idx] !== M_BOLT && MAT[idx] !== M_COMPASS) {
        const u = US[idx];
        const v = VS[idx];
        const a = u + 0.32 * v;
        const col = Math.floor(a / 13.0);
        const h = hash2(col, 91, 1);
        const rainW = 0.62 * view.s * pxScale;
        const streakFrac = 0.19 + 0.05 * bodyEnergy;
        if (Math.abs(a - col * 13.0 - 1.5 - h * 9.5) < rainW && fract((v + h * 360) / 76) < streakFrac) {
          on = 1 - on;
        }
      }

      const c = on ? BONE : INK;
      const o = idx * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }

  // ==========================================================================
  // PASS 5: PURE 1-BIT MARITIME LOGBOOK PLATE BORDER & HUD (`hud !== false`)
  // ==========================================================================
  if (showHud) {
    const setBit = (x: number, y: number, isBone: boolean): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const c = isBone ? BONE : INK;
      const o = (y * W + x) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    };

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < mSide || x >= W - mSide || y < mTop || y >= H - mBot) {
          setBit(x, y, false);
        }
      }
    }

    const xL = mSide;
    const xR = W - 1 - mSide;
    const yT = mTop;
    const yB = H - 1 - mBot;
    for (let x = xL; x <= xR; x++) {
      setBit(x, yT, true);
      setBit(x, yB, true);
    }
    for (let y = yT; y <= yB; y++) {
      setBit(xL, y, true);
      setBit(xR, y, true);
    }

    const tick = Math.max(3, Math.round(mSide * 0.45));
    for (let d = 1; d <= tick; d++) {
      setBit(xL - d, yT, true);
      setBit(xR + d, yT, true);
      setBit(xL - d, yB, true);
      setBit(xR + d, yB, true);
    }

    const capPx = Math.max(5.5, Math.min(11, mTop * 0.46));
    const slugX = mSide + 1;
    const slugY = Math.max(2, Math.round((mTop - capPx) * 0.44));
    if (slugX + 110 < W) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'B07 // 1BIT-STIPPLE', [BONE[0], BONE[1], BONE[2]], {
        capHeightPx: capPx,
        weight: 0.18,
        trackingFrac: 0.14,
      });
    }

    const chipW = Math.max(6, Math.round(Math.min(W, H) * 0.020));
    const chipH = Math.max(4, Math.round(capPx * 0.66));
    const barRight = xR;
    const barLeft = barRight - chipW * 2 - 2;
    const barTop = Math.max(2, Math.round((mTop - chipH) * 0.48));
    if (barLeft > slugX + 125) {
      for (let yy = barTop; yy < barTop + chipH; yy++) {
        for (let xx = barLeft; xx < barLeft + chipW; xx++) setBit(xx, yy, true);
      }
      const x2 = barLeft + chipW + 2;
      for (let yy = barTop; yy < barTop + chipH; yy++) {
        for (let xx = x2; xx < x2 + chipW; xx++) {
          const border = yy === barTop || yy === barTop + chipH - 1 || xx === x2 || xx === x2 + chipW - 1;
          setBit(xx, yy, border);
        }
      }
    }

    for (let y = 0; y < mTop; y++) {
      const rOff = y * W;
      for (let x = 0; x < W; x++) {
        const o = (rOff + x) * 4;
        const c = out[o] > 96 ? BONE : INK;
        out[o] = c[0];
        out[o + 1] = c[1];
        out[o + 2] = c[2];
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'B07',
  id: 'maritime_1bit_stipple',
  title: '1-Bit Maritime Stipple',
  subject:
    'The Lashed Helm, Middle Watch: The Leviathan Opens Its Eye — a Dutch-rolled storm-lashed ship quarterdeck frozen at a lightning flash, featuring a 3D tilted eight-spoke wooden helm with double-knotted braided lashing rope, sculpted brass compass binnacle with metallic-shaded quadrant corrector spheres and glowing caged hurricane lantern, turned balustrade, foreshortened rain-slicked deck planks with hard shadows, two 3D swept tentacles with wet specular stipple sheen and sculpted concave sucker cups framing a branching forked lightning bolt, volumetric cumulonimbus thunderheads, rolling 3D storm swells, and an abyssal Leviathan head with an engraved almond slit eye in pure 2-color 1-bit maritime monochrome stipple',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => render(width, height, opts),
};
