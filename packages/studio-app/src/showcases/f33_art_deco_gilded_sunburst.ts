// F33 // ART-DECO-GILT: "Art Deco Sunburst & Gilded Brass Relief" (v14 Visual Art Overhaul).
// Preserves the unmistakable F33 identity, framing, canon subject (a 3-point worm's-eye
// black-paper dark-deco metropolis of fluted setback skyscrapers raked by upward gilded brass
// floodlights and twin searchlights across a deep crimson nocturnal sky, framed by a foreground
// carved eagle-gargoyle stone cornice spire and cloaked nocturnal sentinel silhouette), and
// canonical palette (black-paper obsidian ground #06060A, deep umbra #1C1016, crimson nocturne
// #30080C / #6E1216 / #7A2320 / #C42820, gilded brass #DEB352 / #F0BE49, archival cream
// #FFF3CF, and nocturnal slate highlight #8AA6CC), rebuilt through the v14 deterministic 3D
// architectural, SDF sculpture, and optical print pipeline:
//   - Crimson Nocturne Sky, Full Moon, Sweeping Noir Clouds & Gilded Brass Sunburst Relief:
//       * Deep crimson-to-obsidian nocturnal sky with fine etched Art Deco gilded brass sunburst
//         relief rays and delicate concentric scalloped foil arcs radiating behind the skyline,
//         luminous FBM-shaded full moon with crimson-gold corona, bold sweeping diagonal noir
//         storm clouds, and twin crossing volumetric brass searchlights.
//   - True 3D Fluted Art Deco Setback Skyscrapers & Upward Floodlights:
//       * Converging 3-point worm's-eye stepped ziggurat towers with ray-traced rotated setback
//         tiers, chamfered limestone corner piers, 3D fluted pilasters and recessed mullioned
//         window bays, embossed Art Deco chevron and dentil friezes, fluted crown beacon lanterns,
//         and tapered needle finial spires.
//       * Multi-cone upward gilded brass floodlights raking each setback terrace, warm paired
//         mullioned Deco windows, and cool nocturnal slate moonlight on shadowed upper arrises.
//   - Raymarched 3D Sculpted Eagle-Gargoyle Cornice Spire & Cloaked Nocturnal Sentinel:
//       * Cantilevered stepped black-granite Art Deco cornice with deeply carved vertical flutes,
//         double gilded brass reveal moldings, and an embossed stepped chevron-sunburst medallion.
//       * Monumental faceted 3D Art Deco granite eagle-gargoyle jutting leftward with hooked
//         raptor beak, fierce overhanging brow, swept aerodynamic crest plumes, and tapered
//         swept-back stepped pinion wings sculpted in deep black-paper granite chiaroscuro.
//       * Perched 3D sculpted cloaked nocturnal sentinel in a chiseled pinched-crown noir fedora
//         and high upturned coat collar, wrapped in a pitch-obsidian cloak billowing leftward in
//         sculpted wind-whipped folds with razor-crisp gilded brass, crimson bounce, and cool
//         nocturnal slate rim highlights, shaded with 4-tap SDF AO and soft cast shadows.
//   - Optical Bloom, Black-Paper Print Tooth & Grotesk Titling:
//       * Thresholded dual-radius warm optical bloom over moon, searchlights, and spire beacons;
//         subtle black-paper laid cotton-rag tooth and metallic brass micro-sheen; crisp
//         `F33 // ART-DECO-GILT` grotesk titling inside a stepped brass cartouche (cleanly
//         suppressed when `hud === false`).
// Full ShowcaseRenderOptions: 4:3 / 16:9 / 9:16 (cover & contain), hud, cam, audioEnergy, and
// 4-stage Glass-Box passPeel (`base_tone` = Base Tone albedo, `normals_shadow`, `geometry`,
// `print`). Byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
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
  measureGroteskText,
  encodePng,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type V3 = readonly [number, number, number];
type C3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL F33 PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical F33 palette anchors (sRGB 0..255)
const C_PAPER: C3 = [6, 6, 10];         // #06060A black-paper obsidian ground
const C_UMBRA: C3 = [28, 16, 22];       // #1C1016 deep umbra stone
const C_CRIM_LO: C3 = [48, 8, 12];      // #30080C deepest crimson nocturne
const C_CRIM_MID: C3 = [110, 18, 22];   // #6E1216 nocturnal crimson sky
const C_FLOOD_CRIM: C3 = [122, 35, 32]; // #7A2320 warm crimson bounce
const C_CRIM_HI: C3 = [196, 40, 32];    // #C42820 radiant crimson horizon/corona
const C_BRASS_DK: C3 = [142, 98, 36];   // antique burnished brass shadow
const C_BRASS: C3 = [222, 179, 82];     // #DEB352 gilded brass
const C_BRASS_HI: C3 = [240, 190, 73];  // #F0BE49 radiant gilded brass accent
const C_CREAM: C3 = [255, 243, 207];    // #FFF3CF archival cream specular
const C_SLATE: C3 = [138, 166, 204];    // #8AA6CC nocturnal slate moonlight highlight

const toLin = (c: C3): V3 => [
  pow(c[0] / 255, 2.2),
  pow(c[1] / 255, 2.2),
  pow(c[2] / 255, 2.2),
];

const L_PAPER = toLin(C_PAPER);
const L_UMBRA = toLin(C_UMBRA);
const L_CRIM_LO = toLin(C_CRIM_LO);
const L_CRIM_MID = toLin(C_CRIM_MID);
const L_FLOOD_CRIM = toLin(C_FLOOD_CRIM);
const L_CRIM_HI = toLin(C_CRIM_HI);
const L_BRASS_DK = toLin(C_BRASS_DK);
const L_BRASS = toLin(C_BRASS);
const L_BRASS_HI = toLin(C_BRASS_HI);
const L_CREAM = toLin(C_CREAM);
const L_SLATE = toLin(C_SLATE);

const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const ceil = Math.ceil;
const round = Math.round;

const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const sstep = (a: number, b: number, x: number): number => {
  if (abs(b - a) < 1e-12) return x >= b ? 1 : 0;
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
  const l = sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
};

function mixV3(a: V3, b: V3, t: number): V3 {
  const u = cl01(t);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

function hash2(ix: number, iy: number, seed = 1337): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash3(ix: number, iy: number, iz: number): number {
  let h =
    Math.imul(ix | 0, 374761393) ^
    Math.imul(iy | 0, 668265263) ^
    Math.imul(iz | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise2(x: number, y: number, seed = 1337): number {
  const ix = floor(x), iy = floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy;
}

function fbm2(x: number, y: number, oct = 4, seed = 1337): number {
  let acc = 0, amp = 0.5, freq = 1.0, norm = 0;
  for (let i = 0; i < oct; i++) {
    acc += vnoise2(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return acc / norm;
}

function vnoise3(x: number, y: number, z: number): number {
  const ix = floor(x), iy = floor(y), iz = floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const c000 = hash3(ix, iy, iz), c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz), c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1), c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1), c111 = hash3(ix + 1, iy + 1, iz + 1);
  const x00 = c000 + (c100 - c000) * fx;
  const x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx;
  const x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

function fbm3(x: number, y: number, z: number): number {
  return (
    vnoise3(x, y, z) * 0.56 +
    vnoise3(x * 2.07 + 3.1, y * 2.07 + 1.7, z * 2.07 + 5.3) * 0.29 +
    vnoise3(x * 4.19 + 7.4, y * 4.19 + 4.9, z * 4.19 + 2.1) * 0.15
  );
}

// ============================================================================
// 1. 3D METROPOLIS ARCHITECTURE (SETBACK FLUTED ART DECO TOWERS)
// ============================================================================
interface TierBox {
  readonly tw: number;
  readonly tr: number;
  readonly cx: number;
  readonly cz: number;
  readonly y0: number;
  readonly y1: number;
  readonly h: number;
  readonly cy: number;
  readonly sy: number;
  readonly lf: number;     // lit face index (0:-x, 1:+x, 2:-z, 3:+z)
  readonly gf: number;     // upward brass floodlight gain
  readonly sp: boolean;    // gilded spire / crown lantern
  readonly bg: boolean;    // deep distant canyon silhouette tower
  x0: number;
  x1: number;
  yMin: number;
  yMax: number;
}

function buildMetropolisBoxes(): TierBox[] {
  const out: TierBox[] = [];
  const add = (
    tw: number,
    cx: number,
    cz: number,
    yaw: number,
    lf: number,
    gf: number,
    bg: boolean,
    tiers: readonly (readonly [number, number, number, boolean?])[],
  ) => {
    const cy = cos(yaw), sy = sin(yaw);
    tiers.forEach(([y0, y1, h, sp], tr) =>
      out.push({
        tw, tr, cx, cz, y0, y1, h, cy, sy, lf, gf, sp: !!sp, bg,
        x0: 0, x1: 0, yMin: 0, yMax: 0,
      }),
    );
  };

  // 4 Hero converging 3-point worm's-eye fluted Art Deco setback skyscrapers
  // Preserves exact canonical F33 silhouettes & spire finials, extended down to y=-140 for 9:16
  add(0, -19.8, -0.5, -0.54, 1, 0.84, false, [
    [-140, 21.0, 7.5],
    [21.0, 40.0, 5.9],
    [40.0, 53.0, 4.3],
    [53.0, 60.0, 2.7],
    [60.0, 65.2, 1.30, true],
    [65.2, 72.4, 0.34, true],
  ]);
  add(1, -6.2, 20.0, 0.72, 2, 1.02, false, [
    [-140, 33.0, 8.2],
    [33.0, 56.0, 6.5],
    [56.0, 73.0, 4.8],
    [73.0, 85.0, 3.1],
    [85.0, 93.2, 1.60, true],
    [93.2, 106.5, 0.38, true],
  ]);
  add(2, 10.8, 13.5, -0.66, 2, 0.90, false, [
    [-140, 27.0, 7.8],
    [27.0, 49.0, 6.1],
    [49.0, 64.0, 4.5],
    [64.0, 75.0, 2.9],
    [75.0, 82.2, 1.40, true],
    [82.2, 94.5, 0.36, true],
  ]);
  add(3, 24.5, 0.5, -0.50, 2, 0.94, false, [
    [-140, 20.0, 7.4],
    [20.0, 39.0, 5.8],
    [39.0, 52.0, 4.2],
    [52.0, 61.0, 2.55],
    [61.0, 64.8, 1.18, true],
    [64.8, 71.8, 0.34, true],
  ]);

  // Flanking outer framing towers (anchor 4:3 edges & expand naturally into 16:9 contain)
  add(4, -37.2, 11.5, 0.44, 1, 0.36, false, [
    [-140, 27.0, 8.6],
    [27.0, 42.5, 6.2],
    [42.5, 51.0, 4.0],
    [51.0, 57.2, 0.34, true],
  ]);
  add(5, 39.8, 13.5, -0.46, 2, 0.38, false, [
    [-140, 26.0, 8.6],
    [26.0, 41.5, 6.2],
    [41.5, 50.0, 4.0],
    [50.0, 56.2, 0.34, true],
  ]);

  // Distant atmospheric background towers (visible in canyon gaps & 16:9 wide extensions)
  add(6, -54.0, 28.0, 0.36, 1, 0.22, true, [
    [-140, 36.0, 9.2],
    [36.0, 54.0, 6.4],
    [54.0, 65.0, 3.8],
  ]);
  add(7, 56.5, 29.0, -0.38, 2, 0.22, true, [
    [-140, 34.0, 9.2],
    [34.0, 52.0, 6.4],
    [52.0, 63.0, 3.8],
  ]);
  add(8, 2.2, 46.0, 0.32, 2, 0.24, true, [
    [-140, 42.0, 7.6],
    [42.0, 64.0, 5.2],
    [64.0, 76.0, 3.0],
  ]);

  return out;
}

// ============================================================================
// 2. FOREGROUND 3D SDF: ART DECO CORNICE, CARVED EAGLE-GARGOYLE & SENTINEL
// ============================================================================
const FG_NONE = 0;
const FG_CORNICE = 1;    // Carved obsidian black-granite cornice plinth
const FG_BRASS_TRIM = 2; // Gilded brass architectural inlays & Deco chevron medallion
const FG_GARGOYLE = 3;   // Monumental faceted Art Deco granite eagle-gargoyle
const FG_EYE = 4;        // Gargoyle golden-cream catchlit ocular gem
const FG_SENTINEL = 5;   // Cloaked nocturnal sentinel body, upturned collar & pinched fedora
const FG_CLOAK = 6;      // Wind-whipped billowing multi-fold obsidian cloak

function sdBox3(px: number, py: number, pz: number, bx: number, by: number, bz: number, r = 0): number {
  const qx = abs(px) - bx;
  const qy = abs(py) - by;
  const qz = abs(pz) - bz;
  const mx = max(qx, 0), my = max(qy, 0), mz = max(qz, 0);
  return sqrt(mx * mx + my * my + mz * mz) + min(max(qx, max(qy, qz)), 0) - r;
}

function sdCapsule3(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rA: number, rB: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const h = l2 > 1e-9 ? cl01((pax * bax + pay * bay + paz * baz) / l2) : 0;
  const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
  return sqrt(dx * dx + dy * dy + dz * dz) - mix(rA, rB, h);
}

function sdEllipsoid3(
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
): number {
  const k0 = sqrt((px / rx) ** 2 + (py / ry) ** 2 + (pz / rz) ** 2);
  if (k0 < 1e-8) return -min(rx, min(ry, rz));
  const k1 = sqrt((px / (rx * rx)) ** 2 + (py / (ry * ry)) ** 2 + (pz / (rz * rz)) ** 2);
  return (k0 * (k0 - 1)) / max(1e-8, k1);
}

/** Tapered geometric prism blade (for swept Art Deco eagle pinion wings & crest fins). */
function sdTaperedWingFin(
  px: number, py: number, pz: number,
  lenX: number, baseH: number, tipH: number, halfZ: number,
): number {
  // Runs along local +x from -lenX (tip) to +lenX (root), tapering cleanly toward tip
  const u = cl01((px + lenX) / (2 * lenX)); // 0 at sharp left/rear tip, 1 at broad root
  const hy = mix(tipH, baseH, powPos(u, 0.85));
  const hz = mix(halfZ * 0.45, halfZ, u);
  return sdBox3(px, py, pz, lenX, hy, hz, 0.007);
}

function rot2(x: number, y: number, ang: number): readonly [number, number] {
  const c = cos(ang), s = sin(ang);
  return [x * c - y * s, x * s + y * c];
}

interface FgHit {
  d: number;
  mat: number;
}
const fgRes: FgHit = { d: 1e9, mat: FG_NONE };

/**
 * Evaluates the unified 3D foreground SDF in local spire coordinates:
 *   +x right, +y UP, +z toward camera.
 *   Cornice top ledge sits at y = -0.04; sculpted granite eagle-gargoyle projects leftward
 *   to x ~ -0.82; cloaked nocturnal sentinel perches at y = -0.04..+0.91 with wind-whipped
 *   billowing cloak sweeping leftward to x ~ -1.10.
 */
function evalForegroundSDF(px: number, py: number, pz: number, windBoost: number): FgHit {
  let dBest = 1e9;
  let mBest = FG_NONE;

  // ------------------------------------------------------------------
  // A. CANTILEVERED STEPPED ART DECO BLACK-GRANITE CORNICE & SPIRE PLINTH
  // ------------------------------------------------------------------
  let dCorn = sdBox3(px - 1.38, py + 1.56, pz + 0.08, 1.54, 1.50, 0.56, 0.012);
  // Projecting top coping slab
  dCorn = min(dCorn, sdBox3(px - 1.32, py + 0.072, pz + 0.035, 1.60, 0.040, 0.62, 0.007));
  // Recessed Art Deco stepped fascia molding
  dCorn = min(dCorn, sdBox3(px - 1.35, py + 0.160, pz + 0.055, 1.56, 0.048, 0.58, 0.007));
  // Lower projecting plinth shoulder
  dCorn = min(dCorn, sdBox3(px - 1.39, py + 0.285, pz + 0.078, 1.51, 0.078, 0.55, 0.007));

  // Deeply carved vertical Art Deco architectural flutes on the lower granite wall
  if (py < -0.22 && px > -0.14 && pz > 0.34) {
    const fluteWave = sin((px + 0.10) * 30.0);
    const fluteCarve = sstep(0.05, 0.85, fluteWave) * 0.018 * sstep(-0.22, -0.32, py);
    dCorn += fluteCarve;
  }

  // Sharp chamfered Art Deco corner bevel along left plinth edge
  if (py < -0.20) {
    const bevelPlane = -(px + pz * 0.55 - 0.10);
    dCorn = smax(dCorn, bevelPlane * 0.45 - 0.18, 0.012);
  }

  dBest = dCorn;
  mBest = FG_CORNICE;

  // Crisp double gilded brass architectural reveal moldings + stepped Deco chevron emblem
  let dTrim = sdBox3(px - 1.32, py + 0.114, pz + 0.030, 1.606, 0.009, 0.628, 0.002);
  dTrim = min(dTrim, sdBox3(px - 1.36, py + 0.210, pz + 0.052, 1.564, 0.008, 0.586, 0.002));
  if (px > 0.04 && px < 0.76 && py > -0.58 && py < -0.18 && pz > 0.36) {
    const mx = px - 0.36;
    const my = py + 0.34;
    // Stepped Art Deco winged chevron-sunburst architectural relief medallion
    const dCh1 = max(abs(mx) - 0.24, max(abs(my + abs(mx) * 0.32) - 0.010, abs(pz - 0.49) - 0.018));
    const dCh2 = max(abs(mx) - 0.16, max(abs(my - 0.038 + abs(mx) * 0.32) - 0.009, abs(pz - 0.495) - 0.018));
    const dCh3 = max(abs(mx) - 0.09, max(abs(my - 0.072 + abs(mx) * 0.32) - 0.008, abs(pz - 0.498) - 0.018));
    const dKeystone = max(abs(mx) + abs(my + 0.012) * 1.15 - 0.044, abs(pz - 0.50) - 0.020);
    dTrim = min(dTrim, min(min(dCh1, dCh2), min(dCh3, dKeystone)));
  }
  if (dTrim < dBest) {
    dBest = dTrim;
    mBest = FG_BRASS_TRIM;
  }

  // ------------------------------------------------------------------
  // B. MONUMENTAL FACETED ART DECO GRANITE EAGLE-GARGOYLE
  // ------------------------------------------------------------------
  if (px > -0.96 && px < 0.30 && py > -0.44 && py < 0.24 && abs(pz) < 0.64) {
    // 1. Sleek monumental hunched granite eagle torso & chest prow emerging from cornice
    let dGarg = sdCapsule3(px, py, pz, 0.06, -0.14, 0.05, -0.46, -0.085, 0.085, 0.138, 0.092);
    // Bold sculpted aerodynamic granite chest keel beneath throat
    const [kx, ky] = rot2(px + 0.36, py + 0.175, -0.22);
    const dKeel = sdTaperedWingFin(kx, ky, pz - 0.075, 0.25, 0.044, 0.012, 0.052);
    dGarg = smin(dGarg, dKeel, 0.024);

    // 2. Powerful forward-thrusting granite eagle neck
    const dNeck = sdCapsule3(px, py, pz, -0.36, -0.075, 0.082, -0.58, -0.028, 0.095, 0.090, 0.074);
    dGarg = smin(dGarg, dNeck, 0.026);

    // 3. Chiseled Art Deco granite eagle cranium & fierce overhanging angular brow
    const dSkull = sdEllipsoid3(px + 0.60, py + 0.022, pz - 0.098, 0.128, 0.078, 0.082);
    const [bx, by] = rot2(px + 0.625, py - 0.024, 0.12);
    const dBrow = sdBox3(bx, by, pz - 0.104, 0.112, 0.022, 0.090, 0.006);
    dGarg = smin(dGarg, min(dSkull, dBrow), 0.014);

    // 4. Fierce hooked Art Deco raptor beak (bold chiseled granite curve)
    const dBeakTop = sdCapsule3(px, py, pz, -0.66, -0.004, 0.098, -0.835, -0.052, 0.102, 0.052, 0.016);
    const dBeakTip = sdCapsule3(px, py, pz, -0.812, -0.044, 0.102, -0.848, -0.118, 0.102, 0.022, 0.008);
    const dBeakJaw = sdCapsule3(px, py, pz, -0.63, -0.068, 0.094, -0.755, -0.092, 0.098, 0.032, 0.012);
    const dMouthCut = sdCapsule3(px, py, pz, -0.67, -0.054, 0.100, -0.790, -0.088, 0.104, 0.014, 0.010);
    const dBeak = smax(min(smin(dBeakTop, dBeakTip, 0.014), dBeakJaw), -dMouthCut, 0.007);
    dGarg = smin(dGarg, dBeak, 0.014);

    // 5. Swept-back streamlined Art Deco aerodynamic head crest (broad root at brow, sharp tip sweeping back right!)
    const [c1x, c1y] = rot2(px + 0.45, py - 0.042, -0.14);
    const dCrest1 = sdTaperedWingFin(-c1x, c1y, pz - 0.090, 0.17, 0.030, 0.007, 0.044);
    const [c2x, c2y] = rot2(px + 0.40, py - 0.016, -0.18);
    const dCrest2 = sdTaperedWingFin(-c2x, c2y, pz - 0.084, 0.19, 0.028, 0.007, 0.040);
    dGarg = smin(dGarg, min(dCrest1, dCrest2), 0.018);

    // 6. Sculpted hunched Art Deco folded pinion wing mantle (broad root at shoulder, sharp tips sweeping back into cornice!)
    const absZ = abs(pz - 0.065);
    const [w1x, w1y] = rot2(px + 0.24, py + 0.042, -0.12);
    const dWing1 = sdTaperedWingFin(-w1x, w1y, absZ - 0.088, 0.26, 0.042, 0.012, 0.042);
    const [w2x, w2y] = rot2(px + 0.20, py + 0.094, -0.16);
    const dWing2 = sdTaperedWingFin(-w2x, w2y, absZ - 0.096, 0.28, 0.038, 0.010, 0.038);
    const [w3x, w3y] = rot2(px + 0.16, py + 0.144, -0.20);
    const dWing3 = sdTaperedWingFin(-w3x, w3y, absZ - 0.102, 0.26, 0.034, 0.009, 0.034);
    dGarg = smin(dGarg, min(dWing1, min(dWing2, dWing3)), 0.022);

    // Deeply recessed angular eagle eye socket beneath the overhanging brow
    const dSocket = sdEllipsoid3(px + 0.648, py + 0.008, pz - 0.164, 0.028, 0.015, 0.022);
    dGarg = smax(dGarg, -dSocket, 0.005);

    if (dGarg < dBest) {
      dBest = dGarg;
      mBest = FG_GARGOYLE;
    }

    // Crisp gleaming golden-cream eye catchlight recessed beneath the brow
    const dEye = sdEllipsoid3(px + 0.650, py + 0.008, pz - 0.150, 0.015, 0.008, 0.011);
    if (dEye < dBest) {
      dBest = dEye;
      mBest = FG_EYE;
    }
  }

  // ------------------------------------------------------------------
  // C. CLOAKED NOCTURNAL SENTINEL & WIND-WHIPPED BILLOWING CAPE
  // ------------------------------------------------------------------
  if (px > -1.24 && px < 0.36 && py > -0.08 && py < 1.02 && abs(pz) < 0.70) {
    // 1. Sleek classic 1930s wide-brimmed noir fedora (chiseled trapezoidal crown + snapped brim)
    const [hx, hy] = rot2(px + 0.022, py - 0.785, -0.07);
    const hz = pz - 0.028;
    // Tapered chiseled fedora crown (distinct flat-pinched silhouette, NOT a round bowler!)
    const crownT = cl01((hy + 0.01) / 0.105);
    const crownRx = mix(0.104, 0.072, crownT);
    const crownRz = mix(0.096, 0.066, crownT);
    let dCrown = sdBox3(hx, hy - 0.044, hz, crownRx * 0.72, 0.048, crownRz * 0.72, 0.026);
    // Classic subtle fedora top-ridge center dent
    const dTopCrease = sdCapsule3(hx, hy, hz, -0.056, 0.116, 0.0, 0.056, 0.118, 0.0, 0.014, 0.014);
    dCrown = smax(dCrown, -dTopCrease, 0.010);

    // Classic angled wide noir fedora brim snapping down boldly at front-left (-x) and lifting slightly at rear
    const brimDip = -0.038 * sstep(-0.02, -0.22, hx) + 0.016 * sstep(0.04, 0.20, hx) - 0.012 * hz * hz;
    const dBrim = sdEllipsoid3(hx + 0.016, (hy + 0.008 - brimDip) * 4.5, hz, 0.218, 0.076, 0.175) / 3.8;
    const dHat = smin(dCrown, dBrim, 0.009);

    // 2. Shadowed jaw/head tucked into a dramatic high upturned noir coat collar
    const dHead = sdEllipsoid3(px + 0.020, py - 0.706, pz - 0.022, 0.068, 0.088, 0.074);
    const dCollar = sdCapsule3(px, py, pz, -0.094, 0.642, 0.038, 0.102, 0.652, 0.014, 0.072, 0.072);

    // 3. Monumental broad-shouldered draped noir greatcoat silhouette (strong graphic stance!)
    const dShoulderL = sdCapsule3(px, py, pz, -0.035, 0.628, 0.032, -0.176, 0.568, 0.048, 0.088, 0.074);
    const dShoulderR = sdCapsule3(px, py, pz, 0.020, 0.628, 0.022, 0.168, 0.578, -0.006, 0.090, 0.078);
    // Broad tailored overcoat silhouette cascading boldly down to the stone cornice (no hourglass waist!)
    const dGreatcoat = sdCapsule3(px, py, pz, 0.015, 0.58, 0.015, 0.068, 0.08, -0.004, 0.148, 0.168);
    const dBackCloak = sdCapsule3(px, py, pz, 0.105, 0.54, -0.012, 0.155, 0.04, -0.016, 0.102, 0.118);
    // Dynamic forward-braced crouched knee tucked cleanly beneath the draped greatcoat
    const dKneeDrape = sdCapsule3(px, py, pz, -0.01, 0.24, 0.052, -0.170, 0.11, 0.094, 0.092, 0.062);
    const dCoatBase = sdCapsule3(px, py, pz, -0.15, 0.015, 0.06, 0.185, 0.015, -0.006, 0.062, 0.068);

    let dSent = smin(dHead, dHat, 0.009);
    dSent = smin(dSent, dCollar, 0.020);
    dSent = smin(dSent, min(dShoulderL, dShoulderR), 0.032);
    dSent = smin(dSent, dGreatcoat, 0.042);
    dSent = smin(dSent, dBackCloak, 0.044);
    dSent = smin(dSent, dKneeDrape, 0.036);
    dSent = smin(dSent, dCoatBase, 0.026);

    // Smoothly feathered vertical wool-greatcoat drape folds (zero sharp seams!)
    const foldEnv = sstep(0.02, 0.14, py) * sstep(0.58, 0.40, py) * sstep(-0.22, -0.10, px) * sstep(0.24, 0.14, px);
    if (foldEnv > 0.001) {
      dSent += sin(px * 24.0 + py * 2.5) * 0.008 * foldEnv;
    }

    if (dSent < dBest) {
      dBest = dSent;
      mBest = FG_SENTINEL;
    }

    // 4. Dramatic 3D Multi-Fold Wind-Whipped Billowing Cloak Sweeping Leftward
    // Flowing seamlessly out of the sentinel's hunched shoulders across the skyscraper canyon!
    const uCloak = cl01((0.05 - px) / 1.19);
    const windLift = windBoost * 0.032 * uCloak;

    const upperArch =
      0.648 -
      0.205 * powPos(uCloak, 1.30) -
      0.175 * powPos(uCloak, 2.50) +
      0.038 * sin(uCloak * PI * 1.42) +
      windLift;
    const hemBase =
      0.055 +
      0.210 * powPos(uCloak, 1.10) +
      0.044 * sin(uCloak * PI * 4.5 + 0.55) * sstep(0.15, 0.42, uCloak) * (1.0 - sstep(0.84, 1.0, uCloak));

    if (px > -1.18 && px < 0.12 && py > hemBase - 0.12 && py < upperArch + 0.12) {
      const dxS = px + 0.04;
      const dyS = py - 0.62;
      const rayAng = atan2(dyS, dxS);
      const radDist = sqrt(dxS * dxS + dyS * dyS);

      const foldWave =
        sin(rayAng * 9.8 + radDist * 2.1) * 0.058 * sstep(0.08, 0.42, uCloak) +
        sin(rayAng * 18.0 - radDist * 1.6) * 0.020 * sstep(0.16, 0.52, uCloak);
      const zSurf = 0.045 + 0.105 * sin(uCloak * PI * 0.85) + foldWave;

      const dTop = py - upperArch;
      const dBot = hemBase - py;
      const dLeft = -1.11 - px + 0.14 * abs(py - (0.28 + windLift));
      const rightEdgeX = mix(0.02, -0.05, sstep(0.58, 0.10, py));
      const dRight = px - rightEdgeX;
      const dBound2D = max(max(dTop, dBot), max(dLeft, dRight));

      const thick = mix(0.032, 0.014, uCloak);
      const dSheet = abs(pz - zSurf) - thick;
      const oSheet = max(dSheet, 0);
      const oBound = max(dBound2D, 0);
      const dCloak =
        (dSheet > 0 && dBound2D > 0 ? sqrt(oSheet * oSheet + oBound * oBound) : max(dSheet, dBound2D)) - 0.007;

      if (dCloak < dBest) {
        dBest = dCloak;
        mBest = FG_CLOAK;
      }
    }
  }

  fgRes.d = dBest;
  fgRes.mat = mBest;
  return fgRes;
}

function calcForegroundNormal(px: number, py: number, pz: number, windBoost: number): V3 {
  const e = 0.0022;
  const d1 = evalForegroundSDF(px + e, py - e, pz - e, windBoost).d;
  const d2 = evalForegroundSDF(px - e, py - e, pz + e, windBoost).d;
  const d3 = evalForegroundSDF(px - e, py + e, pz - e, windBoost).d;
  const d4 = evalForegroundSDF(px + e, py + e, pz + e, windBoost).d;
  return unit3(d1 - d2 - d3 + d4, -d1 - d2 + d3 + d4, -d1 + d2 - d3 + d4);
}

function calcForegroundAO(
  px: number, py: number, pz: number,
  nx: number, ny: number, nz: number,
  windBoost: number,
): number {
  let occ = 0;
  let sca = 1.0;
  for (let i = 1; i <= 4; i++) {
    const h = 0.020 + 0.046 * i;
    const d = evalForegroundSDF(px + nx * h, py + ny * h, pz + nz * h, windBoost).d;
    occ += (h - d) * sca;
    sca *= 0.62;
  }
  return cl01(1.0 - 2.4 * occ);
}

function calcForegroundSoftShadow(
  ox: number, oy: number, oz: number,
  lx: number, ly: number, lz: number,
  windBoost: number,
): number {
  let res = 1.0;
  let t = 0.028;
  for (let i = 0; i < 12; i++) {
    const h = evalForegroundSDF(ox + lx * t, oy + ly * t, oz + lz * t, windBoost).d;
    if (h < 0.001) return 0.0;
    res = min(res, (5.5 * h) / t);
    t += cl(h, 0.020, 0.15);
    if (t > 1.15) break;
  }
  return cl01(res);
}

// ============================================================================
// 3. SKY, MOON, FINE ETCHED GILDED SUNBURST RELIEF, NOIR CLOUDS & SEARCHLIGHTS
// ============================================================================
function evalNocturneSky(
  su: number,
  sv: number,
  dx: number,
  dy: number,
  dz: number,
  halfW: number,
  moonDir: V3,
  moonRad: number,
  bassBoost: number,
  transientBoost: number,
  peelMode: number,
): readonly [number, number, number, number, number, number] {
  // Deep crimson nocturne gradient (iconic 1930s black-paper crimson sky)
  const skyT = cl01((dy - 0.07) / 0.72);
  let c: V3 =
    skyT < 0.22
      ? mixV3(L_PAPER, L_CRIM_LO, skyT / 0.22)
      : skyT < 0.56
        ? mixV3(L_CRIM_LO, L_CRIM_MID, (skyT - 0.22) / 0.34)
        : mixV3(L_CRIM_MID, L_CRIM_HI, sstep(0.56, 0.90, skyT));

  // Rich zenith & lateral black-paper atmospheric vignette:
  // Preserves vibrant crimson nocturne behind the 4:3 skyline while fading tall 9:16 zenith sky
  // smoothly into deep nocturnal midnight obsidian (#06060A -> #18060A) overhead!
  const zenithObsidian = sstep(0.74, 0.92, dy);
  const vig = cl01((abs(su) / (halfW * 1.02)) * 0.46 + max(0, dy - 0.64) * 2.10) * 0.78;
  c = mixV3(c, [L_PAPER[0] * 1.25, L_PAPER[1] * 0.85, L_PAPER[2] * 1.05], vig);
  if (zenithObsidian > 0.001) {
    c = mixV3(c, L_PAPER, zenithObsidian * 0.965);
  }

  if (peelMode === 1) {
    const mDot = dx * moonDir[0] + dy * moonDir[1] + dz * moonDir[2];
    const mAng = sqrt(max(0, 2 - 2 * min(1, mDot)));
    if (mAng < moonRad) {
      return [C_CREAM[0] / 255, C_CREAM[1] / 255, C_CREAM[2] / 255, 0, 0, 0];
    }
    return [powPos(c[0], 1 / 2.2), powPos(c[1], 1 / 2.2), powPos(c[2], 1 / 2.2), 0, 0, 0];
  }
  if (peelMode === 2) {
    return [0.5, 0.5, 1.0, 0, 0, 0];
  }
  if (peelMode === 3) {
    const bg = 0.05 + 0.04 * skyT;
    return [bg * 0.96, bg * 0.95, bg * 1.02, 0, 0, 0];
  }

  let br = 0, bg = 0, bb = 0;

  // ------------------------------------------------------------------
  // A. REFINED ETCHED ART DECO GILDED BRASS SUNBURST RELIEF
  // ------------------------------------------------------------------
  // Delicate museum-grade 1930s gold-foil sunburst rays & scalloped crown arcs
  // radiating behind the metropolis in physically accurate additive linear HDR!
  const sunOx = -0.05;
  const sunOy = -0.24;
  const rsx = su - sunOx;
  const rsy = sv - sunOy;
  const sunR = sqrt(rsx * rsx + rsy * rsy);
  const sunAng = atan2(rsy, rsx);

  // Fine high-frequency Art Deco sunburst rays (40 sharp foil needles + 80 delicate hairlines)
  const ray40 = cos(sunAng * 40.0);
  const ray80 = cos(sunAng * 80.0);
  const fineNeedle = sstep(0.86, 0.992, ray40);
  const microNeedle = sstep(0.93, 0.998, ray80) * 0.48;
  const softBeam = sstep(0.25, 0.96, ray40) * 0.14;
  const radialFade = sstep(0.16, 0.34, sunR) * exp(-max(0, sunR - 0.26) * 1.55) * sstep(0.10, 0.32, skyT) * (1.0 - zenithObsidian * 0.78);

  // Delicate engraved concentric Art Deco scalloped brass arcs behind the spires
  const arc1 = 1.0 - sstep(0.0014, 0.0038, abs(sunR - 0.48));
  const arc2 = 1.0 - sstep(0.0012, 0.0034, abs(sunR - 0.62));
  const arc3 = 1.0 - sstep(0.0010, 0.0030, abs(sunR - 0.76));
  const arcFiligree = (arc1 * 0.55 + arc2 * 0.42 + arc3 * 0.30) * sstep(0.14, 0.36, skyT) * (0.45 + 0.55 * fineNeedle);

  const sunburst = ((fineNeedle * 0.26 + microNeedle * 0.15 + softBeam) * radialFade + arcFiligree * 0.20) * (1.0 + bassBoost * 0.18);
  if (sunburst > 0.001) {
    const giltTint = mixV3(L_BRASS_DK, L_BRASS_HI, cl01(fineNeedle * 0.72 + arcFiligree * 0.65));
    c = [
      c[0] + giltTint[0] * sunburst * 0.62,
      c[1] + giltTint[1] * sunburst * 0.48,
      c[2] + giltTint[2] * sunburst * 0.22,
    ];
  }

  // ------------------------------------------------------------------
  // B. LUMINOUS FULL MOON WITH LUNAR MARIA & CRIMSON-GOLD CORONA
  // ------------------------------------------------------------------
  const mDot = dx * moonDir[0] + dy * moonDir[1] + dz * moonDir[2];
  const mAng = sqrt(max(0, 2 - 2 * min(1, mDot)));
  const corona = exp(-max(0, mAng - moonRad) * 11.5) * 0.36 + exp(-mAng * 3.8) * 0.12;
  c = [
    c[0] + (L_CRIM_HI[0] * 0.70 + L_BRASS_HI[0] * 0.30) * corona,
    c[1] + (L_CRIM_HI[1] * 0.55 + L_BRASS_HI[1] * 0.36) * corona,
    c[2] + (L_CRIM_HI[2] * 0.45 + L_BRASS_HI[2] * 0.22) * corona,
  ];

  if (mAng < moonRad * 1.04) {
    const limb = cl01((dy - moonDir[1]) / (moonRad * 1.50) + 0.56);
    const radialLimb = sstep(moonRad * 1.02, moonRad * 0.24, mAng);
    const maria = fbm2(su * 19.0 + 3.7, sv * 19.0 - 2.1, 4, 412);
    const mariaMask = sstep(0.45, 0.74, maria) * 0.26;
    const discBase = mixV3(
      mixV3(L_CRIM_HI, L_BRASS, 0.55),
      mixV3(L_BRASS_HI, L_CREAM, limb * 0.78 + radialLimb * 0.22),
      cl01(0.42 + limb * 0.58 - mariaMask),
    );
    const discCov = sstep(moonRad * 1.025, moonRad * 0.96, mAng);
    c = mixV3(c, discBase, discCov);
    br += discBase[0] * discCov * 0.88;
    bg += discBase[1] * discCov * 0.80;
    bb += discBase[2] * discCov * 0.58;
  }

  // ------------------------------------------------------------------
  // C. BOLD SWEEPING DIAGONAL BLACK-PAPER NOIR STORM CLOUDS
  // ------------------------------------------------------------------
  const diag = su * 0.76 + sv * 1.36;
  const warp = (fbm2(su * 3.9 - sv * 2.0 + 7.3, diag * 5.2, 3, 919) - 0.5) * 0.064;
  const fineEdge = (fbm2(su * 9.2 + 1.2, sv * 9.2 - 4.4, 3, 521) - 0.5) * 0.020;
  const wDiag = diag + warp + fineEdge;

  const cl1 = sstep(0.092, 0.016, abs(wDiag - 0.34)) * 0.96;
  const cl2 = sstep(0.050, 0.010, abs(diag + warp * 0.8 + fineEdge * 0.6 - 0.125)) * 0.88;
  const cl3 = sstep(0.118, 0.018, abs(diag - warp * 0.9 + fineEdge + 0.17)) * 0.97;
  const cl4 = sstep(0.108, 0.018, abs(wDiag + 0.48)) * 0.95;
  const cl5 = sstep(0.148, 0.024, abs(diag - warp - 0.62)) * 0.96;
  const clMask = max(cl1, max(cl2, max(cl3, max(cl4, cl5)))) * sstep(0.05, 0.22, skyT);

  if (clMask > 0.01) {
    // Deep black-paper cloud bodies with warm crimson-amber scatter where clouds cross the moon!
    const moonScatter = exp(-mAng * 6.5) * (1.0 - clMask * 0.58);
    const cloudLit = mixV3(
      L_PAPER,
      mixV3(L_CRIM_HI, L_BRASS_HI, moonScatter * 0.48),
      cl01(moonScatter * 0.52),
    );
    c = mixV3(c, cloudLit, clMask * 0.94);
    br *= 1.0 - clMask * 0.82;
    bg *= 1.0 - clMask * 0.82;
    bb *= 1.0 - clMask * 0.82;
  }

  // ------------------------------------------------------------------
  // D. TWIN CROSSING VOLUMETRIC BRASS SEARCHLIGHTS (ADDITIVE LINEAR HDR!)
  // ------------------------------------------------------------------
  const beamBoost = 1.0 + bassBoost * 0.18 + transientBoost * 0.28;
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const ox = sIdx === 0 ? -0.44 : 0.28;
    const oy = -0.52;
    const ang = sIdx === 0 ? 0.98 : 2.16;
    const bx = cos(ang), by = sin(ang);
    const rx = su - ox, ry = sv - oy;
    const along = rx * bx + ry * by;
    if (along > 0) {
      const perp = abs(rx * by - ry * bx);
      const hw = 0.008 + along * 0.025;
      if (perp < hw * 2.5) {
        const dust = 0.88 + 0.20 * vnoise2(su * 16.0 + sIdx * 7.1, sv * 16.0, 777);
        const soft = exp(-((perp / (hw * 0.82)) ** 2)) * exp(-along * 1.15);
        const core = exp(-((perp / (hw * 0.34)) ** 2)) * exp(-along * 1.45);
        const cloudAtten = 1.0 - clMask * 0.48;
        const beamCol = mixV3(L_BRASS_HI, L_CREAM, cl01(0.25 + core * 0.75));
        const energy = (soft * 0.14 + core * 0.18) * cloudAtten * dust * (sIdx === 0 ? 1.0 : 0.88) * beamBoost;
        // True additive volumetric light shaft — luminous golden haze that never turns opaque!
        c = [
          c[0] + beamCol[0] * energy,
          c[1] + beamCol[1] * energy * 0.88,
          c[2] + beamCol[2] * energy * 0.56,
        ];
        br += beamCol[0] * energy * 0.95;
        bg += beamCol[1] * energy * 0.82;
        bb += beamCol[2] * energy * 0.48;
      }
    }
  }

  return [c[0], c[1], c[2], br, bg, bb];
}

// ============================================================================
// 4. OPTICAL BLOOM BLUR (SEPARABLE GAUSSIAN)
// ============================================================================
function blurChannel(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const rad = max(1, ceil(sigma * 2.4));
  const kern = new Float32Array(rad * 2 + 1);
  let ksum = 0;
  for (let i = -rad; i <= rad; i++) {
    const v = exp(-(i * i) / (2 * sigma * sigma));
    kern[i + rad] = v;
    ksum += v;
  }
  for (let i = 0; i < kern.length; i++) kern[i] /= ksum;

  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i;
        acc += src[row + xx] * kern[i + rad];
      }
      tmp[row + x] = acc;
    }
  }

  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i;
        acc += tmp[yy * w + x] * kern[i + rad];
      }
      dst[row + x] = acc;
    }
  }
  return dst;
}

// ============================================================================
// 5. MAIN V14 RENDER PIPELINE
// ============================================================================
/** Raw RGBA8 hero frame (`width * height * 4`) honoring full `ShowcaseRenderOptions`. */
export function renderF33Rgba(
  width: number,
  height: number,
  opts: ShowcaseRenderOptions = {},
): Uint8Array {
  const w = max(1, round(width));
  const h = max(1, round(height));
  const nPx = w * h;
  const out = new Uint8Array(nPx * 4);

  const peelStr = opts.passPeel ?? 'print';
  const peelMode =
    peelStr === 'base_tone' ? 1 : peelStr === 'normals_shadow' ? 2 : peelStr === 'geometry' ? 3 : 0;
  const showHud = opts.hud !== false && peelMode === 0;

  const view = showcaseView(w, h, opts, REF_W, REF_H);
  const pxPerRef = 1 / view.s;

  const bassBoost = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyBoost = cl01(opts.audioEnergy?.body ?? 0);
  const transientBoost = cl01(opts.audioEnergy?.transient ?? 0);
  const windBoost = bodyBoost * 0.75 + transientBoost * 0.45;

  // Deterministic Xoshiro128 PRNG for fine black-paper laid fiber phase
  const rng = new Xoshiro128(0x46333301);
  const fiberPhaseA = rng.nextFloat() * TAU;
  const fiberPhaseB = rng.nextFloat() * TAU;

  // 2x2 supersampling on standard / peel resolutions; crisp fast 1x on high-res 960x720+
  const SS = w <= 560 && h <= 560 ? 2 : 1;
  const invSS = 1 / (SS * SS);

  // ------------------------------------------------------------------
  // 3-Point Worm's-Eye Metropolis Camera (Isotropic in 4:3 Reference Frame)
  // ------------------------------------------------------------------
  const halfH = 0.47;
  const halfW = halfH * (REF_W / REF_H);
  const camO: V3 = [0, 8, -42];
  const F = unit3(-0.025, 0.54, 0.83);
  const R = unit3(F[2], 0, -F[0]);
  const U: V3 = [
    F[1] * R[2] - F[2] * R[1],
    F[2] * R[0] - F[0] * R[2],
    F[0] * R[1] - F[1] * R[0],
  ];

  // Full moon nestled cleanly in the upper-left-center skyscraper gap
  const moonDir = unit3(-0.23, 0.66, 0.71);
  const moonRad = 0.089;

  const boxes = buildMetropolisBoxes();
  for (const b of boxes) {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let sx = -1; sx <= 1; sx += 2) {
      for (let sy = 0; sy <= 1; sy++) {
        for (let sz = -1; sz <= 1; sz += 2) {
          const lx = sx * b.h, lz = sz * b.h;
          const wx = b.cx + lx * b.cy - lz * b.sy - camO[0];
          const wy = (sy ? b.y1 : b.y0) - camO[1];
          const wz = b.cz + lx * b.sy + lz * b.cy - camO[2];
          const zf = wx * F[0] + wy * F[1] + wz * F[2];
          if (zf <= 0.2) {
            x0 = 0; x1 = w - 1; y0 = 0; y1 = h - 1;
            continue;
          }
          const su = (wx * R[0] + wy * R[1] + wz * R[2]) / zf;
          const sv = (wx * U[0] + wy * U[1] + wz * U[2]) / zf;
          const rx = (su / halfW * 0.5 + 0.5) * REF_W;
          const ry = (0.5 - sv / halfH * 0.5) * REF_H;
          const px = (rx - view.ox) / view.s;
          const py = (ry - view.oy) / view.s;
          if (px < x0) x0 = px;
          if (px > x1) x1 = px;
          if (py < y0) y0 = py;
          if (py > y1) y1 = py;
        }
      }
    }
    b.x0 = max(0, floor(x0 - 3));
    b.x1 = min(w - 1, ceil(x1 + 3));
    b.yMin = max(0, floor(y0 - 3));
    b.yMax = min(h - 1, ceil(y1 + 3));
  }

  // Foreground 3D SDF Anchor in Reference Space (matches canonical F33 composition)
  const FG_OX = 361.2;
  const FG_OY = 270.0;
  const FG_SCALE = 136.8;
  const FG_CAM_Z = 3.85;
  const FG_PERSP = 0.20;

  const fgMinRx = FG_OX - 1.24 * FG_SCALE;
  const fgMinRy = FG_OY - 1.04 * FG_SCALE;
  const fgX0 = max(0, floor((fgMinRx - view.ox) / view.s) - 2);
  const fgY0 = max(0, floor((fgMinRy - view.oy) / view.s) - 2);

  // Foreground dark-deco sculptural rim & bounce lighting directions
  const FG_L_KEY = unit3(-0.80, 0.52, 0.30);
  const FG_L_UP = unit3(-0.36, -0.86, 0.36);
  const FG_L_SLATE = unit3(0.86, 0.34, 0.38);
  const FG_H_KEY = unit3(FG_L_KEY[0], FG_L_KEY[1], FG_L_KEY[2] + 1.0);

  const linR = new Float32Array(nPx);
  const linG = new Float32Array(nPx);
  const linB = new Float32Array(nPx);
  const bloomR = new Float32Array(nPx);
  const bloomG = new Float32Array(nPx);
  const bloomB = new Float32Array(nPx);
  const brassMask = new Float32Array(nPx);

  // ------------------------------------------------------------------
  // STEP A: RAY-TRACE METROPOLIS + RAYMARCH SCULPTED FOREGROUND SDF
  // ------------------------------------------------------------------
  for (let py = 0; py < h; py++) {
    const row = py * w;
    for (let px = 0; px < w; px++) {
      const idx = row + px;
      let accR = 0, accG = 0, accB = 0;
      let accBR = 0, accBG = 0, accBB = 0;
      let accBrass = 0;

      const inFgScreen = px >= fgX0 && py >= fgY0;

      for (let sy = 0; sy < SS; sy++) {
        const sry = view.oy + (py + (sy + 0.5) / SS) * view.s;
        const sv = (1.0 - (sry / REF_H) * 2.0) * halfH;
        for (let sx = 0; sx < SS; sx++) {
          const srx = view.ox + (px + (sx + 0.5) / SS) * view.s;
          const su = ((srx / REF_W) * 2.0 - 1.0) * halfW;

          // ----------------------------------------------------------------
          // 1. FOREGROUND 3D SCULPTED EAGLE-GARGOYLE & CLOAKED SENTINEL SDF
          // ----------------------------------------------------------------
          let fgHit = false;
          if (inFgScreen) {
            const qx = (srx - FG_OX) / FG_SCALE;
            const qy = (FG_OY - sry) / FG_SCALE;

            // Fast 2D conservative silhouette gate (skips empty upper-left sky & lower-left canyon!)
            const inFgMask =
              qx > -1.22 &&
              qy < 1.02 &&
              !(qx < -0.26 && qy < -0.34) &&
              !(qx < -0.32 && qy > 0.72) &&
              !(qx > 0.34 && qy > 0.06);

            if (inFgMask) {
              const rox = qx * (1.0 - FG_PERSP * 0.24);
              const roy = qy * (1.0 - FG_PERSP * 0.24);
              const roz = FG_CAM_Z;
              const [rdx, rdy, rdz] = unit3(qx * FG_PERSP * 0.24, qy * FG_PERSP * 0.24, -1.0);

              let t = (0.68 - roz) / rdz;
              const tMax = (-0.68 - roz) / rdz;
              let hitM = FG_NONE;
              let hitT = 0;

              for (let st = 0; st < 46; st++) {
                const wx = rox + rdx * t;
                const wy = roy + rdy * t;
                const wz = roz + rdz * t;
                const res = evalForegroundSDF(wx, wy, wz, windBoost);
                if (res.d < 0.0015) {
                  hitM = res.mat;
                  hitT = t;
                  break;
                }
                t += res.d * 0.90;
                if (t > tMax) break;
              }

              if (hitM !== FG_NONE) {
                fgHit = true;
                const hx = rox + rdx * hitT;
                const hy = roy + rdy * hitT;
                const hz = roz + rdz * hitT;
                const [gnx, gny, gnz] = calcForegroundNormal(hx, hy, hz, windBoost);

                if (peelMode === 1) {
                  if (hitM === FG_BRASS_TRIM) {
                    accR += C_BRASS[0] / 255; accG += C_BRASS[1] / 255; accB += C_BRASS[2] / 255;
                  } else if (hitM === FG_EYE) {
                    accR += C_CREAM[0] / 255; accG += C_CREAM[1] / 255; accB += C_CREAM[2] / 255;
                  } else if (hitM === FG_GARGOYLE) {
                    accR += 0.19; accG += 0.15; accB += 0.18;
                  } else if (hitM === FG_CORNICE) {
                    accR += 0.12; accG += 0.10; accB += 0.13;
                  } else if (hitM === FG_CLOAK) {
                    accR += 0.09; accG += 0.07; accB += 0.11;
                  } else {
                    accR += 0.07; accG += 0.07; accB += 0.10;
                  }
                } else if (peelMode === 2) {
                  const ao = calcForegroundAO(hx, hy, hz, gnx, gny, gnz, windBoost);
                  const shd = 0.36 + 0.64 * ao;
                  accR += (gnx * 0.5 + 0.5) * shd;
                  accG += (gny * 0.5 + 0.5) * shd;
                  accB += (gnz * 0.5 + 0.5) * shd;
                } else if (peelMode === 3) {
                  const ao = calcForegroundAO(hx, hy, hz, gnx, gny, gnz, windBoost);
                  const ndl = max(0, dot3(gnx, gny, gnz, FG_L_KEY[0], FG_L_KEY[1], FG_L_KEY[2]));
                  const nup = max(0, dot3(gnx, gny, gnz, FG_L_UP[0], FG_L_UP[1], FG_L_UP[2]));
                  const nsl = max(0, dot3(gnx, gny, gnz, FG_L_SLATE[0], FG_L_SLATE[1], FG_L_SLATE[2]));
                  const rim = powPos(1.0 - max(0, gnz), 2.8) * 0.24;
                  const clay = (0.11 + 0.62 * ndl + 0.20 * nup + 0.14 * nsl) * ao + rim;
                  accR += clay * 0.98;
                  accG += clay * 0.96;
                  accB += clay * 0.92;
                } else {
                  // FULL `print` PASS: TRUE 1930s BLACK-PAPER DARK-DECO CHIAROSCURO
                  // Deep obsidian core shadows (#06060A) carved by razor-crisp gilded brass,
                  // warm crimson canyon uplight, and cool nocturnal slate edge highlights!
                  const grainAmp =
                    hitM === FG_GARGOYLE || hitM === FG_CORNICE ? 0.048
                    : hitM === FG_CLOAK ? 0.028
                    : hitM === FG_BRASS_TRIM ? 0.015
                    : 0.020;
                  const n1 = fbm3(hx * 18.0 + 1.1, hy * 18.0 + 2.7, hz * 18.0) - 0.5;
                  const n2 = fbm3(hx * 18.0 + 6.3, hy * 18.0 + 9.2, hz * 18.0 + 4.1) - 0.5;
                  const [nx, ny, nz] = unit3(gnx + n1 * grainAmp, gny + n2 * grainAmp, gnz);

                  const ao = calcForegroundAO(hx, hy, hz, gnx, gny, gnz, windBoost);
                  const shKey = mix(
                    0.22,
                    1.0,
                    calcForegroundSoftShadow(hx + gnx * 0.008, hy + gny * 0.008, hz + gnz * 0.008, FG_L_KEY[0], FG_L_KEY[1], FG_L_KEY[2], windBoost),
                  );

                  const ndlKey = max(0, dot3(nx, ny, nz, FG_L_KEY[0], FG_L_KEY[1], FG_L_KEY[2]));
                  const ndlUp = max(0, dot3(nx, ny, nz, FG_L_UP[0], FG_L_UP[1], FG_L_UP[2]));
                  const ndlSlate = max(0, dot3(nx, ny, nz, FG_L_SLATE[0], FG_L_SLATE[1], FG_L_SLATE[2]));
                  const ndv = max(0, nz);
                  const fresnel = powPos(1.0 - ndv, 3.1); // Tight razor-sharp graphic rim!
                  const specKey = powPos(max(0, dot3(nx, ny, nz, FG_H_KEY[0], FG_H_KEY[1], FG_H_KEY[2])), hitM === FG_BRASS_TRIM ? 46 : 30) * shKey;

                  let fc: V3 = L_PAPER;

                  if (hitM === FG_EYE) {
                    fc = L_CREAM;
                    accBR += L_CREAM[0] * 0.85;
                    accBG += L_CREAM[1] * 0.78;
                    accBB += L_CREAM[2] * 0.50;
                    accBrass += 1.0;
                  } else if (hitM === FG_BRASS_TRIM) {
                    // Gleaming burnished gilded brass trim & Art Deco stepped chevron plaque
                    const metalKey = cl01((0.20 + 0.72 * ndlKey * shKey + 0.32 * ndlUp) * ao + specKey * 0.75 + fresnel * 0.35);
                    fc = metalKey < 0.42
                      ? mixV3(L_UMBRA, L_BRASS_DK, metalKey / 0.42)
                      : metalKey < 0.78
                        ? mixV3(L_BRASS_DK, L_BRASS_HI, (metalKey - 0.42) / 0.36)
                        : mixV3(L_BRASS_HI, L_CREAM, (metalKey - 0.78) / 0.22);
                    accBrass += 1.0;
                  } else if (hitM === FG_GARGOYLE) {
                    // Monumental carved black-granite Art Deco eagle-gargoyle
                    // Deep pitch-obsidian core with razor-crisp gilded brass bevels & wing edges!
                    const windDir = dot3(gnx, gny, gnz, -0.76, 0.62, 0.14);
                    const topBevel = sstep(0.32, 0.82, windDir);
                    const rimWind = fresnel * sstep(0.08, 0.62, windDir);
                    const upUnderside = powPos(sstep(0.28, 0.88, -gny), 1.4) * ao;
                    const slateEdge = fresnel * sstep(0.22, 0.76, ndlSlate) * ao;
                    const chiselStep = powPos(ndlKey, 2.2) * shKey * ao;

                    // Base granite stays dark obsidian-umbra so carved facets read like black-paper sculpture
                    fc = mixV3(L_PAPER, L_UMBRA, cl01(chiselStep * 0.65 + upUnderside * 0.45));
                    // Warm crimson-brass canyon bounce tucked cleanly on lower beak, throat & wing undersides
                    fc = mixV3(fc, mixV3(L_FLOOD_CRIM, L_BRASS_DK, upUnderside * 0.65), cl01(upUnderside * 0.68));
                    // Razor-bright gilded brass & cream highlight along upper-left chiseled beak, brow, crest & wing rims
                    const giltBevel = cl01(rimWind * 1.55 + topBevel * chiselStep * 0.78 + specKey * 0.72);
                    fc = mixV3(fc, mixV3(L_BRASS, L_CREAM, cl01(rimWind * 0.95 + specKey * 0.8)), giltBevel * 0.94);
                    // Cool nocturnal slate edge catchlight on shadowed upper-right stone bevels
                    fc = mixV3(fc, L_SLATE, cl01(slateEdge * 0.56));
                    accBrass += giltBevel * 0.75;
                  } else if (hitM === FG_CORNICE) {
                    // Cantilevered stepped black-granite Art Deco cornice plinth
                    // Front wall stays true deep black-paper obsidian (#06060A) so flutes & brass inlays sing!
                    const topSlab = sstep(0.62, 0.95, gny);
                    const leftArris = sstep(0.45, 0.92, -gnx);
                    const fluteHighlight = sstep(0.35, 0.88, -gnx) * (1.0 - topSlab) * sstep(-0.22, -0.34, hy);
                    const upRim = powPos(sstep(0.45, 0.92, -gny), 1.5) * ao;

                    fc = mixV3(L_PAPER, L_UMBRA, cl01(fluteHighlight * 0.52 * ao + topSlab * 0.25));
                    // Subtle warm crimson-brass street bounce strictly on underside soffit ledges
                    fc = mixV3(fc, L_FLOOD_CRIM, cl01(upRim * 0.62));
                    // Crisp gilded brass rim along left granite coping corner & vertical fluted ribs
                    const brassEdge = cl01((leftArris * (0.48 + 0.52 * fresnel) + fluteHighlight * 0.28) * shKey + specKey * 0.35);
                    fc = mixV3(fc, mixV3(L_BRASS_DK, L_BRASS_HI, cl01(leftArris * 0.9)), brassEdge * 0.88);
                    // Cool nocturnal slate moonlit sheen across the horizontal top granite ledge
                    fc = mixV3(fc, L_SLATE, cl01(topSlab * (0.18 + 0.34 * fresnel) * ao));
                    accBrass += brassEdge * 0.5;
                  } else if (hitM === FG_CLOAK) {
                    // Pitch-obsidian billowing wind-whipped noir cloak (black-paper mass + crisp rim & fold ridges!)
                    const windDir = dot3(gnx, gny, gnz, -0.74, 0.66, 0.10);
                    const rimWind = fresnel * sstep(0.18, 0.68, windDir);
                    // Tight sculpted 3D fold highlights ONLY on the sharpest billowing ridges (broad body stays pitch obsidian!)
                    const creaseRidge = powPos(sstep(0.58, 0.92, ndlKey), 3.0) * shKey * ao;
                    const underFold = powPos(sstep(0.46, 0.90, ndlUp), 2.4) * ao;
                    const slateEdge = fresnel * sstep(0.28, 0.78, ndlSlate) * ao;

                    fc = mixV3(L_PAPER, L_UMBRA, cl01(creaseRidge * 0.35 + underFold * 0.22));
                    // Warm crimson-brass city bounce tracing ONLY the narrow lower-facing fold troughs
                    fc = mixV3(fc, mixV3(L_FLOOD_CRIM, L_BRASS_DK, cl01(underFold * 0.75)), cl01(underFold * 0.48));
                    // Razor-bright gilded cream & brass windward silhouette rim along upper sweeping cape arch!
                    const windGilt = cl01(rimWind * 1.55 + creaseRidge * 0.24 + specKey * 0.28);
                    fc = mixV3(fc, mixV3(L_BRASS_HI, L_CREAM, cl01(rimWind * 0.96)), windGilt * 0.95);
                    fc = mixV3(fc, L_SLATE, cl01(slateEdge * 0.44));
                    accBrass += windGilt * 0.50;
                  } else {
                    // Cloaked nocturnal sentinel body, upturned collar & pinched noir fedora
                    // Iconic pitch-obsidian black-paper silhouette with crisp rim sculpting!
                    const windDir = dot3(gnx, gny, gnz, -0.78, 0.58, 0.12);
                    const rimWind = fresnel * sstep(0.12, 0.64, windDir);
                    const slateRim = fresnel * sstep(0.18, 0.74, ndlSlate) * ao;
                    const hatBrimRim = hy > 0.72 && hy < 0.82 ? fresnel * 0.55 : 0;
                    const underL = powPos(sstep(0.45, 0.90, ndlUp), 2.0) * ao;

                    fc = mixV3(L_PAPER, L_UMBRA, cl01(powPos(ndlKey, 2.8) * 0.32 * shKey * ao));
                    // Razor-sharp gilded cream-brass rim along left fedora brim, crown pinch, lapel & perched shoulder
                    const sentGilt = cl01(rimWind * 1.65 + hatBrimRim * 0.55 + specKey * 0.48);
                    fc = mixV3(fc, mixV3(L_BRASS_HI, L_CREAM, cl01(rimWind * 0.95)), sentGilt * 0.96);
                    // Crisp cool nocturnal slate back-rim along right hat crown, shoulder & draped greatcoat edge
                    fc = mixV3(fc, L_SLATE, cl01(slateRim * 0.78));
                    // Subtle warm crimson canyon bounce strictly on underside of fedora brim & coat hem
                    fc = mixV3(fc, L_FLOOD_CRIM, cl01(underL * 0.42));
                    accBrass += sentGilt * 0.45;
                  }

                  accR += fc[0];
                  accG += fc[1];
                  accB += fc[2];
                }
              }
            }
          }

          if (fgHit) continue;

          // ----------------------------------------------------------------
          // 2. 3-POINT WORM'S-EYE METROPOLIS RAY-TRACE & SKY
          // ----------------------------------------------------------------
          let dx = F[0] + su * R[0] + sv * U[0];
          let dy = F[1] + su * R[1] + sv * U[1];
          let dz = F[2] + su * R[2] + sv * U[2];
          const invD = 1 / sqrt(dx * dx + dy * dy + dz * dz);
          dx *= invD;
          dy *= invD;
          dz *= invD;

          let bestT = 1e9;
          let hit: TierBox | null = null;
          let hitFace = 0;
          let hlx = 0, hly = 0, hlz = 0;

          for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i];
            if (px < b.x0 || px > b.x1 || py < b.yMin || py > b.yMax) continue;
            const ox = camO[0] - b.cx, oy = camO[1], oz = camO[2] - b.cz;
            const lox = ox * b.cy + oz * b.sy;
            const loz = -ox * b.sy + oz * b.cy;
            const ldx = dx * b.cy + dz * b.sy;
            const ldz = -dx * b.sy + dz * b.cy;

            let t0 = 0.1, t1 = bestT, fIn = -1, miss = false;
            if (abs(ldx) < 1e-8) {
              if (lox < -b.h || lox > b.h) miss = true;
            } else {
              let ta = (-b.h - lox) / ldx, tb = (b.h - lox) / ldx, fa = 0;
              if (ta > tb) { const t = ta; ta = tb; tb = t; fa = 1; }
              if (ta > t0) { t0 = ta; fIn = fa; }
              if (tb < t1) t1 = tb;
              if (t0 > t1) miss = true;
            }
            if (miss) continue;
            if (abs(ldz) < 1e-8) {
              if (loz < -b.h || loz > b.h) miss = true;
            } else {
              let ta = (-b.h - loz) / ldz, tb = (b.h - loz) / ldz, fa = 2;
              if (ta > tb) { const t = ta; ta = tb; tb = t; fa = 3; }
              if (ta > t0) { t0 = ta; fIn = fa; }
              if (tb < t1) t1 = tb;
              if (t0 > t1) miss = true;
            }
            if (miss) continue;
            if (abs(dy) < 1e-8) {
              if (oy < b.y0 || oy > b.y1) miss = true;
            } else {
              let ta = (b.y0 - oy) / dy, tb = (b.y1 - oy) / dy, fa = 4;
              if (ta > tb) { const t = ta; ta = tb; tb = t; fa = 5; }
              if (ta > t0) { t0 = ta; fIn = fa; }
              if (tb < t1) t1 = tb;
              if (t0 > t1) miss = true;
            }

            if (!miss && t0 < bestT && fIn >= 0) {
              bestT = t0;
              hit = b;
              hitFace = fIn;
              hlx = lox + ldx * t0;
              hly = oy + dy * t0;
              hlz = loz + ldz * t0;
            }
          }

          if (!hit) {
            const [sr, sg, sb, sbr, sbg, sbb] = evalNocturneSky(
              su, sv, dx, dy, dz, halfW, moonDir, moonRad, bassBoost, transientBoost, peelMode,
            );
            accR += sr; accG += sg; accB += sb;
            accBR += sbr; accBG += sbg; accBB += sbb;
            continue;
          }

          // ----------------------------------------------------------------
          // 3. TRUE 3D FLUTED ART DECO SKYSCRAPER SHADING & RELIEF NORMALS
          // ----------------------------------------------------------------
          const b = hit;
          const isLit = hitFace === b.lf;

          let lnx = 0, lny = 0, lnz = 0;
          if (hitFace === 0) lnx = -1;
          else if (hitFace === 1) lnx = 1;
          else if (hitFace === 2) lnz = -1;
          else if (hitFace === 3) lnz = 1;
          else if (hitFace === 4) lny = -1;
          else lny = 1;

          const uFace = hitFace <= 1 ? hlz : hlx;
          const tierH = max(1.0, b.y1 - b.y0);
          const yAbove = max(0, hly - b.y0);
          const yTop = max(0, b.y1 - hly);
          const corner = b.h - abs(uFace);

          const bayPitch = b.h > 5.0 ? 1.34 : 1.16;
          const inBays = hitFace <= 3 && !b.sp && corner > 0.92 && yTop > 1.45;
          const bayPhase = ((uFace / bayPitch) % 1 + 1) % 1;
          const bayCentered = bayPhase - 0.5;
          const isRecess = inBays && abs(bayCentered) < 0.27;

          let slopeU = 0;
          let slopeY = 0;
          let recessAO = 1.0;

          if (hitFace <= 3 && !b.sp) {
            const bevelW = 0.26;
            if (corner < bevelW) {
              const sgn = uFace >= 0 ? 1 : -1;
              slopeU += sgn * sstep(bevelW, 0.0, corner) * 0.72;
            }
            if (corner >= bevelW && corner < 0.92) {
              slopeU += sin((corner - bevelW) * 14.0) * 0.22;
            }
            if (inBays) {
              const bayDist = abs(bayCentered);
              if (bayDist < 0.27) {
                recessAO = 0.42 + 0.38 * sstep(0.18, 0.27, bayDist);
                const jamb = sstep(0.20, 0.27, bayDist);
                slopeU += (bayCentered > 0 ? -1 : 1) * jamb * 0.65;
                const flrF = ((hly / 2.45) % 1 + 1) % 1;
                if (flrF < 0.28 || flrF > 0.84) {
                  const spSlope = sin((abs(bayCentered) * 12.0 + flrF * 6.0) * PI);
                  slopeY += spSlope * 0.26;
                  recessAO = mix(recessAO, 0.74, 0.65);
                }
              } else {
                const pilPos = (bayDist - 0.27) / 0.23;
                slopeU += (bayCentered > 0 ? 1 : -1) * sin(pilPos * PI) * 0.42;
                recessAO = 0.96;
              }
            }
            if (yTop <= 1.45) {
              const dentilPhase = ((uFace / 0.66) % 1 + 1) % 1;
              const isDentil = abs(dentilPhase - 0.5) > 0.22;
              slopeY += yTop < 0.42 ? 0.55 : isDentil ? 0.34 : -0.18;
              recessAO *= isDentil ? 1.0 : 0.66;
            }
            if (yTop > 1.45 && yTop < 2.65 && corner > 0.85) {
              const cf = abs((((uFace / 1.4) % 1 + 1) % 1) - 0.5) * 2.0;
              slopeY += sin((yTop - 1.45 + cf * 0.65) * 8.5) * 0.28;
            }
          } else if (b.sp && hitFace <= 3) {
            slopeU += sin(uFace * (b.h > 0.7 ? 9.0 : 18.0)) * 0.35;
          }

          let pnx = lnx, pny = lny + slopeY, pnz = lnz;
          if (hitFace <= 1) pnz += slopeU;
          else if (hitFace <= 3) pnx += slopeU;
          const [plnx, plny, plnz] = unit3(pnx, pny, pnz);
          const wnx = plnx * b.cy - plnz * b.sy;
          const wny = plny;
          const wnz = plnx * b.sy + plnz * b.cy;

          if (peelMode === 1) {
            if (b.sp) {
              accR += C_BRASS[0] / 255; accG += C_BRASS[1] / 255; accB += C_BRASS[2] / 255;
            } else if (yTop < 0.42 && hitFace <= 3) {
              accR += C_BRASS_DK[0] / 255; accG += C_BRASS_DK[1] / 255; accB += C_BRASS_DK[2] / 255;
            } else {
              const tone = b.bg ? 0.08 : isRecess ? 0.10 : 0.16;
              accR += tone * 1.15; accG += tone * 0.85; accB += tone * 0.95;
            }
            continue;
          }
          if (peelMode === 2) {
            const cnx = wnx * R[0] + wny * R[1] + wnz * R[2];
            const cny = wnx * U[0] + wny * U[1] + wnz * U[2];
            const cnz = -(wnx * F[0] + wny * F[1] + wnz * F[2]);
            const shd = 0.35 + 0.65 * recessAO;
            accR += (cnx * 0.5 + 0.5) * shd;
            accG += (cny * 0.5 + 0.5) * shd;
            accB += (cnz * 0.5 + 0.5) * shd;
            continue;
          }
          if (peelMode === 3) {
            const cKey = max(0, dot3(wnx, wny, wnz, -0.45, 0.55, -0.70));
            const cFill = max(0, dot3(wnx, wny, wnz, 0.65, -0.45, -0.60));
            const clay = (0.10 + 0.58 * cKey + 0.22 * cFill) * recessAO * (b.bg ? 0.65 : 1.0);
            accR += clay * 0.96;
            accG += clay * 0.95;
            accB += clay * 0.92;
            continue;
          }

          // FULL `print` PASS SHADING FOR 3D ART DECO SKYSCRAPER
          // Shadowed facades stay lush black-paper obsidian (#06060A) while upward gilded brass
          // floodlights carve sculpted fluted pilasters & Art Deco setback crowns!
          const fog = cl01((bestT - 64.0) / 76.0) * (b.bg ? 0.55 : 0.22);
          const fogCol = mixV3(L_CRIM_LO, L_CRIM_MID, cl01((hly - 12) / 72));

          let tc: V3 = L_PAPER;

          if (b.sp) {
            // Fluted gilded Art Deco crown beacon lantern & needle finial spire
            const hf = cl01((hly - b.y0) / max(0.5, b.y1 - b.y0));
            const crownBand = b.h > 0.7 ? sstep(0.18, 0.42, abs(sin(hf * PI * 4.0))) : 1.0;
            const spireRib = b.h > 0.7 ? (0.45 + 0.55 * abs(cos((uFace / b.h) * PI * 2.5))) : 0.92;
            const litCrown = isLit || hitFace === 2;
            if (litCrown) {
              const gVal = cl01(0.28 + 0.62 * hf) * spireRib * (0.62 + 0.38 * crownBand);
              tc = gVal < 0.48
                ? mixV3(L_BRASS_DK, L_BRASS, gVal / 0.48)
                : mixV3(L_BRASS_HI, L_CREAM, (gVal - 0.48) / 0.52);
              const spireGlow = (0.28 + 0.58 * hf) * crownBand * (1.0 + transientBoost * 0.35);
              accBR += tc[0] * spireGlow * 0.56;
              accBG += tc[1] * spireGlow * 0.46;
              accBB += tc[2] * spireGlow * 0.26;
              accBrass += 1.0;
            } else {
              tc = mixV3(L_PAPER, mixV3(L_FLOOD_CRIM, L_BRASS_DK, hf * 0.72), (0.22 + 0.42 * hf) * (0.65 + 0.35 * crownBand));
              if (corner < 0.22) tc = mixV3(tc, L_SLATE, 0.34);
            }
          } else if (hitFace === 4) {
            tc = mixV3(L_UMBRA, L_BRASS, 0.42);
          } else if (hitFace <= 3) {
            let flood = 0;
            if (isLit && b.gf > 0) {
              const c1 = exp(-(((uFace + b.h * 0.36) / (b.h * 0.29)) ** 2));
              const c2 = exp(-(((uFace - b.h * 0.36) / (b.h * 0.29)) ** 2));
              const cMid = b.h > 5.5 ? exp(-((uFace / (b.h * 0.24)) ** 2)) * 0.62 : 0;
              const terrace =
                b.tr > 0
                  ? exp(-yAbove / (tierH * 0.72))
                  : exp(-max(0, hly - 2.0) / 18.0) * (hly > -12 ? 0.76 : 0.22 * exp(-(-12 - hly) / 14));
              flood = terrace * (0.14 + 0.94 * max(cMid, max(c1, c2))) * b.gf * (1.0 + bassBoost * 0.14);
            }

            const upAlign = cl01(0.66 - slopeY * 0.48 + (isLit ? 0.18 : 0) + abs(slopeU) * 0.22);
            const dentilCatch =
              yTop <= 1.45 && abs((((uFace / 0.66) % 1 + 1) % 1) - 0.5) > 0.22
                ? (isLit ? 0.22 : 0.04)
                : 0;
            const friezeCatch =
              yTop > 1.45 && yTop < 2.65 && corner > 0.85 && isLit
                ? max(0, slopeY) * 0.22 * (0.35 + 0.65 * flood)
                : 0;

            const fluteFactor = isRecess ? 0.30 : 1.0 + (inBays ? 0.18 * max(0, 1.0 - abs(slopeU)) : 0);
            const key = cl01(flood * fluteFactor * upAlign + dentilCatch + friezeCatch);

            if (key >= 0.15) {
              if (key < 0.34) tc = mixV3(L_PAPER, L_UMBRA, (key - 0.15) / 0.19);
              else if (key < 0.56) tc = mixV3(L_UMBRA, L_FLOOD_CRIM, (key - 0.34) / 0.22);
              else if (key < 0.79) tc = mixV3(L_FLOOD_CRIM, L_BRASS, (key - 0.56) / 0.23);
              else tc = mixV3(L_BRASS_HI, L_CREAM, (key - 0.79) / 0.21);
            }

            // Subtle floodlight bloom hugging the setback terrace lamps
            if (isLit && key > 0.68 && b.tr > 0 && yAbove < 4.2) {
              const lampBloom = sstep(0.68, 0.96, key) * exp(-yAbove * 0.50) * 0.38;
              accBR += L_BRASS_HI[0] * lampBloom;
              accBG += L_BRASS_HI[1] * lampBloom;
              accBB += L_BRASS_HI[2] * lampBloom;
              accBrass += lampBloom * 1.4;
            }

            // Articulated Deco mullioned office windows (disciplined paired amber bays)
            if (isRecess && key < 0.38 && !b.bg && hly > 10.0) {
              const bi = floor(uFace / bayPitch + 48);
              const fi = floor(hly / 2.45 + 64);
              const ff = ((hly / 2.45) % 1 + 1) % 1;
              const inGlassY = ff > 0.32 && ff < 0.78;
              const inGlassX = abs(bayCentered) < 0.15 && abs(bayCentered) > 0.028;
              if (inGlassY && inGlassX) {
                const winHash = hash2(bi * 13 + b.tw * 7, fi * 17 + b.tr, 3301);
                if (winHash > 0.942) {
                  const wTone = mixV3(L_FLOOD_CRIM, L_BRASS_HI, 0.66 + 0.30 * ((winHash - 0.942) / 0.058));
                  tc = mixV3(tc, wTone, 0.90);
                  accBR += wTone[0] * 0.20;
                  accBG += wTone[1] * 0.16;
                  accBB += wTone[2] * 0.08;
                }
              }
            }

            // Sculpted Art Deco chamfered gilded brass corner arrises & setback cornice ledges
            // Modulated naturally by upward floodlight & height (zero neon wireframe on dark shadow boxes!)
            const pixWorld = (bestT * 2.0 * halfW) / (w * view.s / (REF_W / w));
            const bevelW = max(0.18, pixWorld * 1.05);
            const topTrimW = max(0.20, pixWorld * 0.95);

            const onCornerBevel = 1.0 - sstep(bevelW * 0.35, bevelW * 1.05, corner);
            const onTopCoping = 1.0 - sstep(topTrimW * 0.35, topTrimW * 1.05, yTop);

            if (onCornerBevel > 0.01) {
              const facesCenter = isLit || (uFace < 0 && b.cx > 0) || (uFace > 0 && b.cx < 0);
              if (isLit) {
                // Lit face chamfer: warm burnished brass -> glowing cream strictly where floodlights hit!
                const litBevel = mixV3(L_BRASS_DK, mixV3(L_BRASS_HI, L_CREAM, cl01(flood * 0.85)), cl01(0.26 + flood * 0.74));
                tc = mixV3(tc, litBevel, onCornerBevel * (0.62 + 0.36 * cl01(flood * 1.1)));
                accBrass += onCornerBevel * 0.85;
              } else if (facesCenter) {
                // Shadow face canyon arris: restrained deep crimson-brass bounce (never neon white)
                const shadowBevel = mixV3(L_UMBRA, L_FLOOD_CRIM, 0.58 * sstep(6, 56, hly));
                tc = mixV3(tc, shadowBevel, onCornerBevel * 0.64);
              } else if (!b.bg && hly > 24.0) {
                // Upper shadowed silhouette edge: delicate cool nocturnal slate moonlight kiss!
                const moonBevel = mixV3(L_UMBRA, L_SLATE, 0.36 * sstep(24, 68, hly));
                tc = mixV3(tc, moonBevel, onCornerBevel * 0.52);
              }
            }

            if (onTopCoping > 0.01) {
              if (isLit) {
                const copingCol = mixV3(L_BRASS, L_CREAM, cl01(0.28 + flood * 0.55));
                tc = mixV3(tc, copingCol, onTopCoping * (0.68 + 0.28 * cl01(flood)));
                accBrass += onTopCoping * 0.85;
              } else if (!b.bg && hly > 22.0) {
                const slateCoping = mixV3(L_UMBRA, L_SLATE, 0.28 * sstep(22, 62, hly));
                tc = mixV3(tc, slateCoping, onTopCoping * 0.45);
              }
            }

            // Subtle Art Deco horizontal gilded brass setback reveal line below dentils on hero towers
            if (!b.bg && isLit && abs(yTop - 1.48) < topTrimW * 0.58 && corner > 0.55) {
              const bandCov = 1.0 - sstep(topTrimW * 0.20, topTrimW * 0.58, abs(yTop - 1.48));
              tc = mixV3(tc, L_BRASS, bandCov * 0.52 * (0.35 + 0.65 * flood));
              accBrass += bandCov * 0.5;
            }
          }

          if (fog > 0.005) {
            tc = mixV3(tc, fogCol, fog);
          }

          accR += tc[0];
          accG += tc[1];
          accB += tc[2];
        }
      }

      linR[idx] = accR * invSS;
      linG[idx] = accG * invSS;
      linB[idx] = accB * invSS;
      bloomR[idx] = accBR * invSS;
      bloomG[idx] = accBG * invSS;
      bloomB[idx] = accBB * invSS;
      brassMask[idx] = accBrass * invSS;
    }
  }

  // ------------------------------------------------------------------
  // STEP B: NON-PRINT PASSES OUTPUT DIRECTLY (BASE TONE / NORMALS / CLAY)
  // ------------------------------------------------------------------
  if (peelMode !== 0) {
    for (let i = 0; i < nPx; i++) {
      const o = i * 4;
      out[o] = round(cl01(linR[i]) * 255);
      out[o + 1] = round(cl01(linG[i]) * 255);
      out[o + 2] = round(cl01(linB[i]) * 255);
      out[o + 3] = 255;
    }
    return out;
  }

  // ------------------------------------------------------------------
  // STEP C: CONTROLLED DUAL-RADIUS OPTICAL HALATION (MOON, BEAMS, SPIRES)
  // ------------------------------------------------------------------
  const sigTight = max(1.0, 2.0 * pxPerRef);
  const sigWide = max(2.8, 7.8 * pxPerRef);

  const tightR = blurChannel(bloomR, w, h, sigTight);
  const tightG = blurChannel(bloomG, w, h, sigTight);
  const tightB = blurChannel(bloomB, w, h, sigTight);

  const wideR = blurChannel(bloomR, w, h, sigWide);
  const wideG = blurChannel(bloomG, w, h, sigWide);
  const wideB = blurChannel(bloomB, w, h, sigWide);

  // ------------------------------------------------------------------
  // STEP D: FILMIC TONE MAP + FINE BLACK-PAPER TOOTH & METALLIC SHEEN
  // ------------------------------------------------------------------
  const filmic = (v: number): number => {
    const x = max(0, v);
    return (x * (2.52 * x + 0.032)) / (x * (2.42 * x + 0.64) + 0.048);
  };

  for (let py = 0; py < h; py++) {
    const row = py * w;
    const bRow = (py & 3) * 4;
    const refY = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < w; px++) {
      const i = row + px;
      const refX = view.ox + (px + 0.5) * view.s;

      const rLin = linR[i] + tightR[i] * 0.22 + wideR[i] * 0.20;
      const gLin = linG[i] + tightG[i] * 0.19 + wideG[i] * 0.16;
      const bLin = linB[i] + tightB[i] * 0.14 + wideB[i] * 0.10;

      let sr = powPos(filmic(rLin), 1 / 2.2);
      let sg = powPos(filmic(gLin), 1 / 2.2);
      let sb = powPos(filmic(bLin), 1 / 2.2);

      // Tactile 1930s black-paper laid cotton-rag tooth (restrained so pitch-obsidian stays deep!)
      const laidH = sin(refY * 2.15 + fiberPhaseA) * 0.5 + 0.5;
      const laidV = sin(refX * 0.55 + fiberPhaseB) * 0.5 + 0.5;
      const paperNoise = (vnoise2(refX * 0.85, refY * 0.85, 8821) - 0.5) * 2.0;
      const luma = 0.299 * sr + 0.587 * sg + 0.114 * sb;
      const tooth = (paperNoise * 0.65 + (laidH - 0.5) * 0.25 + (laidV - 0.5) * 0.10) * (0.008 + 0.010 * luma);

      // Subtle metallic gilded-brass micro-stipple sheen strictly on gilded highlights
      const bM = brassMask[i];
      const brassSparkle = bM > 0.05
        ? (vnoise2(refX * 1.9 + 5.1, refY * 1.9 - 3.3, 4419) - 0.5) * 0.032 * bM
        : 0;

      const dither = (BAYER4[bRow + (px & 3)] / 15 - 0.5) * (1.15 / 255);

      sr = cl01(sr + tooth + brassSparkle + dither);
      sg = cl01(sg + tooth * 0.90 + brassSparkle * 0.86 + dither * 0.92);
      sb = cl01(sb + tooth * 0.95 + brassSparkle * 0.45 + dither * 0.96);

      const o = i * 4;
      out[o] = round(sr * 255);
      out[o + 1] = round(sg * 255);
      out[o + 2] = round(sb * 255);
      out[o + 3] = 255;
    }
  }

  // ------------------------------------------------------------------
  // STEP E: CRISP ART DECO STEPPED BRASS FRAME TICKS & GROTESK TITLING
  //         (CLEANLY SUPPRESSED WHEN `hud === false`)
  // ------------------------------------------------------------------
  if (showHud) {
    const minDim = min(w, h);
    const u = minDim / 360;
    const label = 'F33 // ART-DECO-GILT';
    let cap = max(7, round(minDim * 0.024));
    let tm = measureGroteskText(label, { capHeightPx: cap, trackingEm: 0.10 });
    if (tm.widthPx > w * 0.52) {
      cap = max(6, floor((cap * w * 0.52) / tm.widthPx));
      tm = measureGroteskText(label, { capHeightPx: cap, trackingEm: 0.10 });
    }

    const padX = max(12, round(w * 0.032));
    const padY = max(12, round(h * 0.036));
    const tx = padX + round(7 * u);
    const ty = h - padY - ceil(tm.heightPx);
    const bx0 = max(4, tx - round(8 * u));
    const by0 = max(4, ty - round(5 * u));
    const bx1 = min(w - 4, ceil(tx + tm.widthPx + 9 * u));
    const by1 = min(h - 4, ceil(ty + tm.heightPx + 5 * u));
    const rw = max(1, round(1.15 * u));

    for (let py = by0; py <= by1; py++) {
      for (let px = bx0; px <= bx1; px++) {
        const o = (py * w + px) * 4;
        const isTopRule = py < by0 + rw;
        const isLeftBar = px < bx0 + rw * 2;
        const isBottomHair = py > by1 - max(1, round(rw * 0.7)) && px < bx0 + round((bx1 - bx0) * 0.36);
        if (isTopRule || isLeftBar) {
          out[o] = C_BRASS_HI[0];
          out[o + 1] = C_BRASS_HI[1];
          out[o + 2] = C_BRASS_HI[2];
        } else if (isBottomHair) {
          out[o] = round(out[o] * 0.35 + C_BRASS[0] * 0.65);
          out[o + 1] = round(out[o + 1] * 0.35 + C_BRASS[1] * 0.65);
          out[o + 2] = round(out[o + 2] * 0.35 + C_BRASS[2] * 0.65);
        } else {
          out[o] = round(out[o] * 0.12 + C_PAPER[0] * 0.88);
          out[o + 1] = round(out[o + 1] * 0.12 + C_PAPER[1] * 0.88);
          out[o + 2] = round(out[o + 2] * 0.12 + C_PAPER[2] * 0.88);
        }
      }
    }

    drawGroteskTextRgba(out, w, h, tx, ty, label, C_CREAM, {
      capHeightPx: cap,
      trackingEm: 0.10,
      opacity: 0.98,
    });

    // Subtle stepped Art Deco brass corner registration ticks
    const m = max(8, round(minDim * 0.025));
    const tickL = max(8, round(minDim * 0.036));
    const setTick = (x: number, y: number, a: number) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const o = (y * w + x) * 4;
      out[o] = round(out[o] * (1 - a) + C_BRASS[0] * a);
      out[o + 1] = round(out[o + 1] * (1 - a) + C_BRASS[1] * a);
      out[o + 2] = round(out[o + 2] * (1 - a) + C_BRASS[2] * a);
    };
    const drawCorner = (cx: number, cy: number, dxS: number, dyS: number) => {
      for (let t = 0; t < tickL; t++) {
        const fade = 0.72 * (1 - t / tickL);
        setTick(cx + dxS * t, cy, fade);
        setTick(cx, cy + dyS * t, fade);
      }
      for (let s = 0; s < 3; s++) {
        setTick(cx + dxS * (s + 2), cy + dyS * (s + 2), 0.55);
      }
    };
    drawCorner(m, m, 1, 1);
    drawCorner(w - 1 - m, m, -1, 1);
    drawCorner(w - 1 - m, h - 1 - m, -1, -1);
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'F33',
  id: 'art_deco_gilded_sunburst',
  title: 'Art Deco Sunburst & Gilded Brass Relief',
  subject:
    "Three-point worm's-eye black-paper dark-deco metropolis of fluted setback skyscrapers raked by upward gilded brass floodlights and twin searchlights across a deep crimson nocturnal sky with radial brass sunburst relief, framed by a sculpted foreground eagle-gargoyle stone cornice spire and cloaked nocturnal sentinel",
  render: (width = 640, height = 480, opts?: ShowcaseRenderOptions): Uint8Array =>
    renderF33Rgba(width, height, opts),
};

/** PNG bytes of the hero frame (backward-compatible signature accepting optional `ShowcaseRenderOptions`). */
export const renderF33Png = (
  width = 640,
  height = 480,
  opts?: ShowcaseRenderOptions,
): Uint8Array => encodePng(width, height, renderF33Rgba(width, height, opts));
