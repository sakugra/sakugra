// E21 Webcore Mixed-Res Cutout Collage: "Seraph of the Forgotten Homepage" (v14 Visual Art Overhaul).
// Preserves the raw late-90s personal homepage shrine collage soul in the canonical 5-color Webcore palette
// (#0B1026 midnight void, #2458D3 electric cobalt, #4CB848 retro lawn green, #F2E85C canary yellow,
// #FFFFFF alabaster white) plus #FF2A3C crimson accent and classic late-90s desktop bevel greys
// (#DFDFDF, #C0C0C0, #808080, #000000), rebuilt through the full v14 deterministic 3D-to-2D stack:
//   - Multi-Scale Mixed-Resolution Collage Grids (each layer locked to its own pixel scale):
//     * @4x Bayer-dithered sky sunburst radiating from behind the seraph's halo into restrained #0B1026
//       starry negative space, with a tight cobalt-green horizon glow band and crisp 1x horizon shimmer.
//     * @2x Raymarched 3D Classical Marble Seraph Statue: sculpted Greco-Roman 3/4 head with deeply carved
//       curling hair ringlets, visible brow, straight nasal bridge, Cupid's-bow lips, chin, sternocleidomastoid
//       neck tendons and clavicles; draped himation mantle with catenary folds and praying hands pressed at the
//       sternum; contrapposto fluted chiton skirt with deep multi-harmonic drapery pleats; 4-tier Baroque
//       feathered seraph wings (scalloped coverts, 12 curved secondary pinions, 14 grand arched primaries with
//       raised rachis spines, and 6 inner guardian plumes); and a stepped classical marble pedestal with dentil
//       cornice, fluted corner pilasters, recessed epigraphic cartouche, and true 3D-carved "1999" relief.
//       Shaded with raking key light, soft raymarched self-shadowing, 5-tap AO, ordered 4x4 Bayer marble
//       dither, hand-cut scissor sticker border, authentic 50% checkerboard drop shadow, and black censor bar.
//     * @3x / @2x / @1x Nearest-Upscaled Orbiting Winged Eyes (32x16 procedural pixel sprites with shaded
//       almond sclera, capillary glints, twin-catchlight irises, scalloped dual-tier golden-white wings,
//       ink outlines, scissor-cut borders on foreground eyes, and 50% checkerboard drop shadows).
//     * @1x Perspective Checkerboard Void Floor with vanishing point aligned behind the seraph, Bayer cobalt
//       horizon mist, and ground contact shadow beneath the marble plinth.
//     * @1x Late-90s Desktop Error Dialog ("MEMORY.EXE": "CANNOT FIND THE SUMMER OF 1999. RETRY FOREVER?"
//       with floppy icon, Bayer navy-to-cobalt titlebar, [?][X] caption buttons, glossy red X error orb,
//       segmented cobalt progress bar, twin "YES" buttons with default focus ring + arrow cursor, and 50%
//       checkerboard drop shadow) plus 1999 homepage furniture (marquee bar, 7-segment red LED visitor
//       counter "0000001", and "UNDER CONSTRUCTION" hazard tape).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy,
// and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  exp,
  Xoshiro128,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions, type ShowcaseView } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CANONICAL PALETTE, REFERENCE CONSTANTS & DETERMINISTIC HELPERS
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical E21 5-color Webcore palette + #FF2A3C accent + late-90s desktop bevel greys
const NIGHT_HEX = 0x0b1026;
const BLUE_HEX = 0x2458d3;
const GREEN_HEX = 0x4cb848;
const YEL_HEX = 0xf2e85c;
const WHITE_HEX = 0xffffff;
const RED_HEX = 0xff2a3c;

const LITE_HEX = 0xdfdfdf;
const SILVER_HEX = 0xc0c0c0;
const GRAY_HEX = 0x808080;
const DARK_GRAY_HEX = 0x404040;
const BLACK_HEX = 0x000000;

const hexToC3 = (h: number): C3 => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const c3ToHex = (r: number, g: number, b: number): number =>
  ((cl(Math.round(r), 0, 255) & 255) << 16) |
  ((cl(Math.round(g), 0, 255) & 255) << 8) |
  (cl(Math.round(b), 0, 255) & 255);

const C_NIGHT: C3 = hexToC3(NIGHT_HEX);
const C_BLUE: C3 = hexToC3(BLUE_HEX);
const C_GREEN: C3 = hexToC3(GREEN_HEX);
const C_YEL: C3 = hexToC3(YEL_HEX);
const C_WHITE: C3 = hexToC3(WHITE_HEX);
const C_RED: C3 = hexToC3(RED_HEX);
const C_SILVER: C3 = hexToC3(SILVER_HEX);
const C_GRAY: C3 = hexToC3(GRAY_HEX);
const C_LITE: C3 = hexToC3(LITE_HEX);
const C_BLACK: C3 = hexToC3(BLACK_HEX);

// Soft periwinkle marble mid-tint strictly on the NIGHT -> BLUE -> WHITE axis (used in Base Tone & smooth marble)
const C_MARBLE_LIGHT: C3 = [232, 238, 252];
const C_MARBLE_HAIR: C3 = [204, 218, 245];
const C_MARBLE_WING: C3 = [245, 248, 255];
const C_MARBLE_ROBE: C3 = [214, 224, 248];
const C_MARBLE_PLINTH: C3 = [184, 198, 232];
const C_MARBLE_CARVED: C3 = [72, 114, 214];
const C_MID_BLUE: C3 = [110, 146, 232]; // bridge tint for subtle marble contour nuance
const C_LED_GHOST: C3 = [26, 22, 44]; // dim unlit 7-segment LCD ghost inside visitor counter

// Composition anchors in 480x360 reference coordinates
const SX = 212; // Seraph horizontal anchor (slightly left of center for clean MEMORY.EXE clearance)
const SERAPH_OY = 160; // World y=0 mapped to ref Y
const SERAPH_SCALE = 91; // Ref pixels per 3D world unit (heroic monumentality with generous sky breathing room)
const SY_HEAD = Math.round(SERAPH_OY - 0.84 * SERAPH_SCALE); // Seraph halo & sunburst origin Y (~84)
const HZ = 226; // Perspective floor horizon Y

// 4x4 ordered Bayer threshold matrix
const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];
const bayer4 = (x: number, y: number): number => (BAYER_4X4[((y & 3) << 2) | (x & 3)] + 0.5) / 16;

// Helpers
const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return mix(b, a, h) - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

// Pure integer deterministic 2D & 3D hashes (zero Math.random)
function hash2i(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul((y | 0) + 0x9e37 + Math.imul(seed | 0, 0x85eb), 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function hash3i(x: number, y: number, z: number): number {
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
  const a00 = hash3i(ix, iy, iz), a10 = hash3i(ix + 1, iy, iz);
  const a01 = hash3i(ix, iy + 1, iz), a11 = hash3i(ix + 1, iy + 1, iz);
  const b00 = hash3i(ix, iy, iz + 1), b10 = hash3i(ix + 1, iy, iz + 1);
  const b01 = hash3i(ix, iy + 1, iz + 1), b11 = hash3i(ix + 1, iy + 1, iz + 1);
  const c0 = mix(mix(a00, a10, ux), mix(a01, a11, ux), uy);
  const c1 = mix(mix(b00, b10, ux), mix(b01, b11, ux), uy);
  return mix(c0, c1, uz);
}

// ============================================================================
// 1. CRISP 5x7 BITMAP FONT (ZERO EXTERNAL FONT FILES)
// ============================================================================
const FONT_5X7: Readonly<Record<string, string>> = {
  ' ': '0000000',
  '.': '00000cc',
  ',': '0000044',
  ':': '0cc0cc0',
  '*': '04u4a00',
  '-': '000v000',
  '/': '122488g',
  '?': 'eh12404',
  '!': '4444404',
  '~': '008l200',
  '#': 'aavavaa',
  "'": '4480000',
  '0': 'ehjlphe',
  '1': '4c4444e',
  '2': 'eh1248v',
  '3': 'eh161he',
  '4': '26aiv22',
  '5': 'vgge1he',
  '6': 'ehguhh e'.replace(' ', ''),
  '7': 'v124444',
  '8': 'ehhehhe',
  '9': 'ehhf12c',
  A: 'ehhvhhh',
  B: 'uhhuhhu',
  C: 'ehggghe',
  D: 'sihhhis',
  E: 'vgguggv',
  F: 'vgguggg',
  G: 'ehgnhhf',
  H: 'hhhvhhh',
  I: 'e44444e',
  J: '72222ic',
  K: 'hikokih',
  L: 'ggggggv',
  M: 'hrllhhh',
  N: 'hhpljhh',
  O: 'ehhhhhe',
  P: 'uhhuggg',
  Q: 'ehhhlif',
  R: 'uhhukih',
  S: 'fgge11u',
  T: 'v444444',
  U: 'hhhhhhe',
  V: 'hhhhha4',
  W: 'hhhllla',
  X: 'hha4ahh',
  Y: 'hha4444',
  Z: 'v12488v',
};

// ============================================================================
// 2. 3D SCULPTED CLASSICAL MARBLE SERAPH SDF + CARVED "1999" PEDESTAL
// ============================================================================
const MAT_NONE = 0;
const MAT_SKIN = 1;       // Classical marble face, neck, shoulders, praying hands
const MAT_HAIR = 2;       // Carved curling marble hair locks
const MAT_ROBE = 3;       // Draped himation mantle & fluted chiton skirt
const MAT_WING_COVERT = 4;// Scalloped upper wing coverts & shoulder pinion bone
const MAT_WING_PINION = 5;// Swept curved primary, secondary & guardian feathers
const MAT_PLINTH = 6;     // Architectural classical cornice, pilasters & stepped base
const MAT_TABLET = 7;     // Recessed alabaster epigraphic cartouche backing
const MAT_INSCRIPTION = 8;// 3D-carved "1999" epigraphic relief numerals

const YAW = 0.22; // Heroic 3/4 classical contrapposto turn (~12.6 deg)
const CY = cos(YAW);
const SY = sin(YAW);

// Sculptural lighting rig (world space, +Y up, +Z toward viewer)
const L_KEY = unit3(-0.46, 0.56, 0.69); // Luminous upper-left gallery raking key light
const L_FILL = unit3(0.56, -0.10, 0.82); // Cool cobalt skylight fill keeping right marble sculpted
const L_RIM = unit3(0.68, 0.48, -0.55); // Radiant back-right rim separating wings from night sky

function sdEllip(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const k0 = len3(x / rx, y / ry, z / rz);
  const k1 = len3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

function sdRBox(x: number, y: number, z: number, bx: number, by: number, bz: number, r: number): number {
  const qx = Math.abs(x) - bx + r;
  const qy = Math.abs(y) - by + r;
  const qz = Math.abs(z) - bz + r;
  return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

function sdCap(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
  sz = 1,
): number {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-12));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = (paz - baz * h) * sz;
  return (len3(dx, dy, dz) - mix(ra, rb, h)) / sz;
}

function sdSeg2(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = cl01(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy + 1e-12));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

// Analytical 2D SDF for chiseled Roman/serif-hinted "1999" relief on the pedestal cartouche
function sdDigit1(u: number, v: number): number {
  let d = sdSeg2(u, v, 0.0, -0.92, 0.0, 0.92); // stem
  d = Math.min(d, sdSeg2(u, v, -0.34, 0.56, 0.0, 0.92)); // serif flag
  d = Math.min(d, sdSeg2(u, v, -0.36, -0.92, 0.36, -0.92)); // base serif
  return d;
}

function sdDigit9(u: number, v: number): number {
  // Generous open upper bowl oval centered at (-0.04, 0.36) so the white alabaster counter reads crisply at @2x
  const bx = (u + 0.04) / 0.50, by = (v - 0.36) / 0.52;
  const bowl = Math.abs(Math.hypot(bx, by) - 1.0) * 0.49;
  // Right descending curved spine from (0.46, 0.34) down to (-0.32, -0.88)
  const s1 = sdSeg2(u, v, 0.46, 0.34, 0.42, -0.44);
  const s2 = sdSeg2(u, v, 0.42, -0.44, 0.08, -0.88);
  const s3 = sdSeg2(u, v, 0.08, -0.88, -0.34, -0.86);
  return Math.min(bowl, s1, s2, s3);
}

function sdCarved1999(x: number, y: number): number {
  // Pedestal cartouche face spans x in [-0.26, +0.26], y in [-0.96, -0.78]
  const cy = -0.870;
  const hScale = 0.072; // half-height of numerals
  const v = (y - cy) / hScale;
  if (Math.abs(v) > 1.35 || Math.abs(x) > 0.28) return 1.0;

  const centers = [-0.184, -0.066, 0.056, 0.178];
  const wScale = 0.064;
  let d = 1e6;
  d = Math.min(d, sdDigit1((x - centers[0]) / wScale, v) * wScale);
  d = Math.min(d, sdDigit9((x - centers[1]) / wScale, v) * wScale);
  d = Math.min(d, sdDigit9((x - centers[2]) / wScale, v) * wScale);
  d = Math.min(d, sdDigit9((x - centers[3]) / wScale, v) * wScale);
  return d - 0.0068; // crisp chiseled stroke width leaving open counters inside every "9"
}

// Precomputed 4-tier Baroque feathered wing geometry (curved 2-segment tapered feathers + rachis ridges)
interface FeatherDef {
  readonly tier: number; // 0 = covert, 1 = secondary, 2 = primary, 3 = lower guardian
  readonly ax: number; readonly ay: number; readonly az: number;
  readonly mx: number; readonly my: number; readonly mz: number;
  readonly bx: number; readonly by: number; readonly bz: number;
  readonly r0: number; readonly r1: number; readonly r2: number;
  readonly sz: number;
  readonly minX: number; readonly maxX: number;
  readonly minY: number; readonly maxY: number;
}

const WING_FEATHERS: FeatherDef[] = [];
{
  // Graceful cathedral wing-arch spline from shoulder blade -> muscular elbow -> sweeping outer crest
  const wingSpine = (t: number): V3 => {
    const u = cl01(t);
    const omt = 1 - u;
    // Cubic Bezier control points arching gracefully upward into pointed cathedral tips
    const p0x = 0.11, p0y = 0.56, p0z = -0.11;
    const p1x = 0.40, p1y = 0.94, p1z = -0.18;
    const p2x = 0.72, p2y = 1.14, p2z = -0.26;
    const p3x = 0.96, p3y = 1.11, p3z = -0.34;
    const w0 = omt * omt * omt;
    const w1 = 3 * omt * omt * u;
    const w2 = 3 * omt * u * u;
    const w3 = u * u * u;
    return [
      w0 * p0x + w1 * p1x + w2 * p2x + w3 * p3x,
      w0 * p0y + w1 * p1y + w2 * p2y + w3 * p3y,
      w0 * p0z + w1 * p1z + w2 * p2z + w3 * p3z,
    ];
  };

  const pushFeather = (
    tier: number,
    ax: number, ay: number, az: number,
    mx: number, my: number, mz: number,
    bx: number, by: number, bz: number,
    r0: number, r1: number, r2: number,
    sz: number,
  ) => {
    const pad = Math.max(r0, r1, r2) + 0.03;
    WING_FEATHERS.push({
      tier, ax, ay, az, mx, my, mz, bx, by, bz, r0, r1, r2, sz,
      minX: Math.min(ax, mx, bx) - pad,
      maxX: Math.max(ax, mx, bx) + pad,
      minY: Math.min(ay, my, by) - pad,
      maxY: Math.max(ay, my, by) + pad,
    });
  };

  // Tier 2: 14 Grand Primary Flight Feathers (pointed cathedral wingtip sweep with visible inter-feather tips)
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const p = wingSpine(0.16 + t * 0.80);
    // Angle sweeps gracefully from steep downward-out (-104 deg) to heroic pointed upward wingtip (+22 deg)
    const th0 = (-104 + 122 * t) * (PI / 180);
    const curve = (-8 + 16 * t) * (PI / 180);
    const tipTaper = 1 - 0.36 * sstep(0.72, 1.0, t);
    const L = (0.37 + 0.31 * sin(t * PI * 0.78 + 0.30)) * tipTaper;
    const mx = p[0] + L * 0.54 * cos(th0);
    const my = p[1] + L * 0.54 * sin(th0);
    const mz = p[2] - 0.025 - 0.008 * i;
    const bx = mx + L * 0.46 * cos(th0 + curve);
    const by = my + L * 0.46 * sin(th0 + curve);
    const bz = mz - 0.035;
    pushFeather(2, p[0], p[1], p[2] - 0.008 * i, mx, my, mz, bx, by, bz, 0.046, 0.038, 0.013, 1.95);
  }

  // Tier 1: 11 Curved Secondary Pinions (overlapping middle rank)
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const p = wingSpine(0.08 + t * 0.78);
    const th0 = (-106 + 96 * t) * (PI / 180);
    const curve = -8 * (PI / 180);
    const L = 0.28 + 0.16 * sin(t * PI * 0.82 + 0.25);
    const mx = p[0] + L * 0.55 * cos(th0);
    const my = p[1] + L * 0.55 * sin(th0);
    const mz = p[2] + 0.028 - 0.005 * i;
    const bx = mx + L * 0.45 * cos(th0 + curve);
    const by = my + L * 0.45 * sin(th0 + curve);
    const bz = mz - 0.018;
    pushFeather(1, p[0], p[1], p[2] + 0.038 - 0.004 * i, mx, my, mz, bx, by, bz, 0.056, 0.048, 0.024, 1.75);
  }

  // Tier 0: 9 Scalloped Upper Coverts (plump overlapping shoulder/arch feathers)
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const p = wingSpine(0.02 + t * 0.72);
    const th0 = (-100 + 82 * t) * (PI / 180);
    const L = 0.14 + 0.06 * sin(t * PI);
    const mx = p[0] + L * 0.55 * cos(th0);
    const my = p[1] + L * 0.55 * sin(th0);
    const mz = p[2] + 0.062;
    const bx = p[0] + L * cos(th0);
    const by = p[1] + L * sin(th0);
    const bz = p[2] + 0.048;
    pushFeather(0, p[0], p[1], p[2] + 0.068, mx, my, mz, bx, by, bz, 0.054, 0.046, 0.030, 1.5);
  }

  // Tier 3: 5 Lower Guardian Plumes (soft inner feathers cascading behind the waist)
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const ax = 0.14 + 0.16 * t;
    const ay = 0.44 - 0.06 * t;
    const az = -0.14 - 0.02 * t;
    const th0 = (-102 + 24 * t) * (PI / 180);
    const L = 0.44 - 0.06 * t;
    const mx = ax + L * 0.52 * cos(th0);
    const my = ay + L * 0.52 * sin(th0);
    const mz = az - 0.02;
    const bx = mx + L * 0.48 * cos(th0 - 0.12);
    const by = my + L * 0.48 * sin(th0 - 0.12);
    const bz = mz - 0.03;
    pushFeather(3, ax, ay, az, mx, my, mz, bx, by, bz, 0.046, 0.042, 0.018, 1.85);
  }
}

// Sculpted classical curling hair lock endpoints (mirrored symmetrically around cranium)
const HAIR_LOCKS: readonly (readonly [number, number, number, number, number, number, number, number])[] = [
  // Crown parted wave locks sweeping back over temples
  [0.018, 0.945, 0.058, 0.088, 0.905, 0.022, 0.036, 0.032],
  [0.084, 0.902, 0.022, 0.108, 0.825, -0.025, 0.033, 0.029],
  [0.098, 0.855, 0.010, 0.116, 0.768, -0.030, 0.030, 0.025],
  // Cascading nape curls framing the jawline & neck
  [0.102, 0.785, -0.028, 0.106, 0.708, -0.048, 0.028, 0.022],
  [0.072, 0.755, -0.068, 0.082, 0.678, -0.068, 0.030, 0.024],
  // Upper crown braided/wreath volume
  [0.035, 0.960, 0.012, 0.096, 0.918, -0.045, 0.036, 0.032],
];

// Full 3D SDF evaluator returning [distance, materialId]
// Mutates reusable tuple to avoid per-step heap allocations during raymarch!
const sdfOut: [number, number] = [0, 0];

// Box distance helper for exact Lipschitz-safe sub-volume culling
function sdBoxDist(
  x: number, y: number, z: number,
  x0: number, x1: number, y0: number, y1: number, z0: number, z1: number,
): number {
  const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
  const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
  const dz = z < z0 ? z0 - z : z > z1 ? z - z1 : 0;
  return len3(dx, dy, dz);
}

function evalSeraphSDF(px: number, py: number, pz: number, withMat: boolean): [number, number] {
  // Apply graceful 3/4 classical yaw rotation
  const x = CY * px + SY * pz;
  const z = -SY * px + CY * pz;
  const y = py;
  const ax = Math.abs(x);

  // Exact coarse bounding box distance for Lipschitz-safe empty-space skipping
  const dCoarse = sdBoxDist(ax, y, z, 0, 1.48, -1.18, 1.28, -0.70, 0.48);
  if (dCoarse > 0.04) {
    sdfOut[0] = dCoarse;
    sdfOut[1] = MAT_NONE;
    return sdfOut;
  }

  let dBest = 0.24; // safe fallback bound inside coarse volume if between sub-AABBs
  let mBest = MAT_NONE;

  // ---- 1. CLASSICAL HEAD, FACIAL ANATOMY, NECK & CLAVICLES ----
  const dHeadBox = sdBoxDist(ax, y, z, 0, 0.30, 0.50, 1.04, -0.24, 0.28);
  if (dHeadBox < dBest) {
    // Cranium + tapered classical jaw + zygomatic cheekbones
    let dHead = sdEllip(x, y - 0.848, z + 0.008, 0.098, 0.120, 0.110);
    const dJaw = sdEllip(x, y - 0.768, z - 0.022, 0.070, 0.064, 0.084);
    dHead = smin(dHead, dJaw, 0.034);
    // Cheekbone planes
    dHead = smin(dHead, sdEllip(ax - 0.052, y - 0.808, z - 0.048, 0.034, 0.026, 0.038), 0.026);
    // Forehead / supraorbital brow ridge (reads cleanly above the black censor bar)
    dHead = smin(dHead, sdEllip(x, y - 0.878, z - 0.064, 0.068, 0.024, 0.042), 0.020);
    // Straight classical Grecian nasal bridge + nose tip + subtle alar wings (below censor bar)
    const dNose = sdCap(x, y, z, 0, 0.858, 0.086, 0, 0.794, 0.118, 0.015, 0.017, 1.0);
    dHead = smin(dHead, dNose, 0.014);
    dHead = smin(dHead, sdEllip(ax - 0.015, y - 0.788, z - 0.098, 0.013, 0.010, 0.014), 0.008);
    // Sculpted Cupid's-bow upper & lower marble lips + defined rounded chin
    const dUpperLip = sdEllip(x, y - 0.761, z - 0.095, 0.026, 0.009, 0.016);
    const dLowerLip = sdEllip(x, y - 0.747, z - 0.092, 0.022, 0.009, 0.015);
    const dChin = sdEllip(x, y - 0.724, z - 0.082, 0.026, 0.020, 0.024);
    dHead = smin(dHead, dUpperLip, 0.007);
    dHead = smin(dHead, dLowerLip, 0.007);
    dHead = smin(dHead, dChin, 0.015);
    // Subtle philtrum & lip parting groove
    const dMouthGroove = sdEllip(x, y - 0.754, z - 0.104, 0.025, 0.0035, 0.010);
    dHead = smax(dHead, -dMouthGroove, 0.003);
    // Neck column + anatomical sternocleidomastoid tendons + clavicles
    const dNeck = sdCap(x, y, z, 0, 0.59, -0.010, 0, 0.735, -0.012, 0.056, 0.048, 1.0);
    const dScm = sdCap(ax, y, z, 0.014, 0.618, 0.042, 0.044, 0.732, -0.002, 0.016, 0.013, 1.0);
    const dClav = sdCap(ax, y, z, 0.020, 0.608, 0.046, 0.168, 0.592, 0.012, 0.020, 0.017, 1.0);
    dHead = smin(dHead, dNeck, 0.026);
    dHead = smin(dHead, dScm, 0.016);
    dHead = smin(dHead, dClav, 0.022);

    if (dHead < dBest) {
      dBest = dHead;
      mBest = MAT_SKIN;
    }

    // ---- Sculpted Classical Marble Curling Hair Locks ----
    const lockWave = 0.0065 * sin(atan2(z + 0.01, x) * 16 + y * 24) + 0.004 * cos(x * 52 + y * 44);
    let dHair = sdEllip(x, y - 0.872, z + 0.036, 0.116, 0.118, 0.122) + lockWave;
    // Carve out the open face ellipse so hair frames the forehead & cheeks cleanly
    const faceOpening = sdEllip(x, y - 0.798, z - 0.088, 0.088, 0.102, 0.095);
    dHair = smax(dHair, -faceOpening, 0.018);
    // Layered coiled marble ringlets along temples and nape
    for (let i = 0; i < HAIR_LOCKS.length; i++) {
      const L = HAIR_LOCKS[i];
      const dl = sdCap(ax, y, z, L[0], L[1], L[2], L[3], L[4], L[5], L[6], L[7], 1.0) + lockWave * 0.7;
      dHair = smin(dHair, dl, 0.014);
    }
    if (dHair < dBest) {
      dBest = dHair;
      mBest = MAT_HAIR;
    }
  }

  // ---- 2. UPPER TORSO, PRAYING ARMS & HANDS, DRAPED MANTLE & FLUTED CHITON SKIRT ----
  const dTorsoBox = sdBoxDist(ax, y, z, 0, 0.50, -0.66, 0.64, -0.32, 0.32);
  if (dTorsoBox < dBest) {
    // Upper torso & deltoid shoulders
    let dBody = sdEllip(x, y - 0.44, z + 0.005, 0.175, 0.175, 0.112);
    dBody = smin(dBody, sdCap(x, y, z, -0.175, 0.562, -0.006, 0.175, 0.562, -0.006, 0.064, 0.064, 1.0), 0.050);

    // Draped himation mantle slung diagonally across chest + catenary fold across waist
    const diagFolds = 0.011 * sin((x * 18 + y * 22) + 0.9 * sin(z * 14));
    const dMantle = sdCap(x, y, z, -0.185, 0.575, 0.025, 0.165, 0.295, 0.088, 0.062, 0.056, 1.1) + diagFolds;
    const dSash = sdEllip(x, y - 0.278, z - 0.018, 0.168, 0.036, 0.116) + 0.007 * sin(x * 28);
    let dRobe = smin(dBody, dMantle, 0.032);
    dRobe = smin(dRobe, dSash, 0.024);

    // Contrapposto fluted classical chiton skirt (y in [-0.62, +0.30])
    if (y < 0.36) {
      const t = cl01((0.30 - y) / 0.92);
      const tSmooth = t * t * (3 - 2 * t);
      // Contrapposto hip sway + subtle forward right knee press
      const hipShift = -0.022 * sin(t * PI);
      const sx = x - hipShift;
      const rxBase = 0.158 + 0.205 * tSmooth + 0.038 * t;
      const rzBase = 0.105 + 0.118 * tSmooth + 0.022 * t;
      const ang = atan2(z, sx);
      // Multi-harmonic carved marble drapery flutes (deep columnar folds + fine secondary pleats)
      const primaryPleats = (0.014 + 0.026 * t) * sin(ang * 9.0 + 1.35 * sin(y * 4.4 + 0.6));
      const finePleats = (0.005 + 0.011 * t) * cos(ang * 19.0 - 0.85 * y * 5.2);
      // Subtle forward knee silhouette pushing through front-right drapery
      const kneeDist = len3(x - 0.072, (y + 0.14) * 0.72, z - 0.125);
      const kneePush = 0.032 * exp(-kneeDist * kneeDist * 42);
      const rEll = Math.sqrt((sx * sx) / (rxBase * rxBase) + (z * z) / (rzBase * rzBase));
      const skirtBody = ((rEll - 1.0) * Math.min(rxBase, rzBase) - primaryPleats - finePleats - kneePush) * 0.62;
      const dSkirt = Math.max(skirtBody, y - 0.30, -0.628 - y);
      dRobe = smin(dRobe, dSkirt, 0.042);

      // Overhanging classical apoptygma (tunic overfold lip around hip)
      const apoWave = 0.018 * sin(ang * 7.0);
      const dApo = Math.max(
        ((Math.hypot(sx / 0.205, z / 0.132) - 1.0) * 0.13 - primaryPleats * 0.65) * 0.68,
        y - 0.28,
        0.04 + apoWave - y,
      );
      dRobe = smin(dRobe, dApo, 0.020);
    }

    // Draped upper-arm sleeves & elbow folds
    const dUpperArm = sdCap(ax, y, z, 0.188, 0.545, -0.005, 0.212, 0.338, 0.068, 0.055, 0.049, 1.0);
    const dSleeveDrape = sdCap(ax, y, z, 0.195, 0.415, 0.025, 0.216, 0.268, 0.065, 0.048, 0.032, 1.25);
    dRobe = smin(dRobe, dUpperArm, 0.034);
    dRobe = smin(dRobe, dSleeveDrape, 0.025);

    if (dRobe < dBest) {
      dBest = dRobe;
      mBest = MAT_ROBE;
    }

    // Tapered forearms & sculpted praying hands clasped at sternum
    if (y > 0.26 && y < 0.60 && z > 0.02) {
      let dHands = sdCap(ax, y, z, 0.206, 0.338, 0.072, 0.048, 0.416, 0.165, 0.044, 0.032, 1.0);
      // Twin praying palms rising gracefully toward the throat with subtle finger flutes
      const fingerRib = 0.0025 * sin((y - 0.48) * 95 + (z - 0.18) * 45);
      const dPalm = sdCap(ax, y, z, 0.032, 0.420, 0.172, 0.015, 0.525, 0.192, 0.032, 0.017, 1.25) + fingerRib;
      const dThumb = sdCap(ax, y, z, 0.036, 0.432, 0.166, 0.022, 0.495, 0.162, 0.014, 0.010, 1.0);
      dHands = smin(dHands, dPalm, 0.014);
      dHands = smin(dHands, dThumb, 0.008);
      if (dHands < dBest) {
        dBest = dHands;
        mBest = MAT_SKIN;
      }
    }
  }

  // ---- 3. MONUMENTAL 4-TIER FEATHERED BAROQUE SERAPH WINGS ----
  const dWingBox = sdBoxDist(ax, y, z, 0.06, 1.50, -0.22, 1.30, -0.64, 0.06);
  if (dWingBox < dBest) {
    // Muscular wing shoulder & curved pinion bone arch
    let dArch = sdCap(ax, y, z, 0.10, 0.56, -0.11, 0.48, 0.94, -0.18, 0.066, 0.058, 1.15);
    dArch = smin(dArch, sdCap(ax, y, z, 0.48, 0.94, -0.18, 0.88, 1.11, -0.27, 0.056, 0.038, 1.2), 0.040);
    dArch = smin(dArch, sdCap(ax, y, z, 0.88, 1.11, -0.27, 1.06, 1.04, -0.34, 0.038, 0.022, 1.3), 0.030);
    if (dArch < dBest) {
      dBest = dArch;
      mBest = MAT_WING_COVERT;
    }

    // Individual sculpted curved feathers (tight per-feather AABB culling keeps raymarch fast!)
    for (let i = 0; i < WING_FEATHERS.length; i++) {
      const f = WING_FEATHERS[i];
      if (ax < f.minX || ax > f.maxX || y < f.minY || y > f.maxY) continue;
      // 2-segment gracefully bent feather vane
      const d1 = sdCap(ax, y, z, f.ax, f.ay, f.az, f.mx, f.my, f.mz, f.r0, f.r1, f.sz);
      const d2 = sdCap(ax, y, z, f.mx, f.my, f.mz, f.bx, f.by, f.bz, f.r1, f.r2, f.sz);
      let dF = Math.min(d1, d2);
      // Raised central rachis (quill spine) along primary & secondary pinions so raking light catches every feather
      if (f.tier >= 1) {
        const dQuill = sdCap(ax, y, z, f.ax, f.ay, f.az + 0.012, f.mx, f.my, f.mz + 0.008, 0.011, 0.007, 1.0);
        dF = smin(dF, dQuill, 0.006);
      }
      if (dF < dBest) {
        dBest = dF;
        mBest = f.tier === 0 ? MAT_WING_COVERT : MAT_WING_PINION;
      }
    }
  }

  // ---- 4. ARCHITECTURAL CLASSICAL MARBLE PEDESTAL WITH 3D-CARVED "1999" RELIEF ----
  const dPlinthBox = sdBoxDist(ax, y, z, 0, 0.54, -1.20, -0.58, -0.38, 0.38);
  if (dPlinthBox < dBest) {
    // Upper cornice abacus + ogee cove molding
    let dPlinth = sdRBox(x, y + 0.646, z, 0.445, 0.024, 0.305, 0.008);
    dPlinth = Math.min(dPlinth, sdRBox(x, y + 0.684, z, 0.405, 0.018, 0.278, 0.008));

    // Classical dentil blocks tucked under front cornice
    if (y > -0.735 && y < -0.685 && z > 0.21 && ax < 0.38) {
      const dentilCell = ((x + 0.35) % 0.088 + 0.088) % 0.088 - 0.044;
      const dDentil = sdRBox(dentilCell, y + 0.708, z - 0.258, 0.022, 0.015, 0.020, 0.003);
      dPlinth = Math.min(dPlinth, dDentil);
    }

    // Central die shaft (slightly wider so carved "1999" breathes cleanly inside its recessed cartouche)
    let dDie = sdRBox(x, y + 0.870, z, 0.388, 0.168, 0.246, 0.008);

    // Recessed epigraphic cartouche tablet on front +Z face
    const dRecess = sdRBox(x, y + 0.870, z - 0.244, 0.264, 0.114, 0.020, 0.005);
    dDie = Math.max(dDie, -dRecess);

    // Beveled inner frame trim around the recessed cartouche
    const dFrameOuter = sdRBox(x, y + 0.870, z - 0.245, 0.284, 0.130, 0.012, 0.004);
    const dFrameInner = sdRBox(x, y + 0.870, z - 0.245, 0.258, 0.106, 0.030, 0.004);
    dDie = Math.min(dDie, Math.max(dFrameOuter, -dFrameInner));

    // Twin fluted corner pilasters flanking the epigraphic tablet
    if (ax > 0.285 && ax < 0.405 && y > -1.03 && y < -0.71 && z > 0.16) {
      const flute = 0.0055 * cos((ax - 0.342) * 145);
      const dPil = sdRBox(ax - 0.342, y + 0.870, z - 0.242, 0.042, 0.150, 0.020, 0.005) + flute;
      dDie = Math.min(dDie, dPil);
    }

    dPlinth = Math.min(dPlinth, dDie);

    // Stepped base torus/scotia molding + solid lower marble footing
    dPlinth = Math.min(dPlinth, sdRBox(x, y + 1.062, z, 0.435, 0.028, 0.288, 0.010));
    dPlinth = Math.min(dPlinth, sdRBox(x, y + 1.124, z, 0.495, 0.038, 0.335, 0.008));

    if (dPlinth < dBest) {
      dBest = dPlinth;
      // Distinguish recessed epigraphic cartouche tablet face so "1999" pops on bright alabaster marble
      const inTablet = ax < 0.258 && y > -0.978 && y < -0.762 && z > 0.210;
      mBest = inTablet ? MAT_TABLET : MAT_PLINTH;
    }

    // True 3D-carved raised beveled "1999" numerals inside the recessed front cartouche
    if (y > -0.975 && y < -0.765 && ax < 0.264 && z > 0.205 && z < 0.275) {
      const d2d = sdCarved1999(x, y);
      const dz = Math.abs(z - 0.236) - 0.011;
      const dRelief = Math.max(d2d, dz) - 0.0016;
      if (dRelief < dBest) {
        dBest = dRelief;
        mBest = MAT_INSCRIPTION;
      }
    }
  }

  sdfOut[0] = dBest;
  sdfOut[1] = withMat ? mBest : MAT_NONE;
  return sdfOut;
}

// Fast soft raymarched self-shadow along light direction (sculpts wing-on-robe & cornice-on-plinth shadows)
function evalSoftShadow(ox: number, oy: number, oz: number, lx: number, ly: number, lz: number): number {
  let res = 1.0;
  let t = 0.032;
  for (let i = 0; i < 16; i++) {
    const h = evalSeraphSDF(ox + lx * t, oy + ly * t, oz + lz * t, false)[0];
    if (h < 0.0025) return 0.16;
    res = Math.min(res, (5.5 * h) / t);
    t += cl(h * 0.85, 0.025, 0.14);
    if (t > 1.35) break;
  }
  return cl(res, 0.16, 1.0);
}

// ============================================================================
// 3. SERAPH @2x G-BUFFER RAYMARCHER (FIXED IN REFERENCE SPACE)
// ============================================================================
// Fixed @2x grid covering the entire sculpted seraph + sticker margin + drop shadow (generous bounds, zero clipping)
const SER_GX0 = 18;  // ref X = 36
const SER_GY0 = 8;   // ref Y = 16
const SER_GW = 182;  // spans ref X = 36..400
const SER_GH = 142;  // spans ref Y = 16..300

interface SeraphGrid {
  readonly mat: Uint8Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly nz: Float32Array;
  readonly depth: Float32Array;
  readonly luma: Float32Array;
  readonly ao: Float32Array;
  readonly tone: Int8Array; // -1 = miss, 0 = NIGHT, 1 = BLUE, 2 = WHITE
  readonly sticker: Uint8Array; // 1 = inside scissor-cut white border
  readonly shadow: Uint8Array;  // 1 = inside offset collage drop shadow
}

function renderSeraphGrid(): SeraphGrid {
  const N = SER_GW * SER_GH;
  const mat = new Uint8Array(N);
  const nxArr = new Float32Array(N);
  const nyArr = new Float32Array(N);
  const nzArr = new Float32Array(N);
  const depth = new Float32Array(N);
  const luma = new Float32Array(N);
  const aoArr = new Float32Array(N);
  const tone = new Int8Array(N).fill(-1);
  const sticker = new Uint8Array(N);
  const shadow = new Uint8Array(N);

  for (let cy = 0; cy < SER_GH; cy++) {
    const ry = (SER_GY0 + cy) * 2 + 1;
    const wy = (SERAPH_OY - ry) / SERAPH_SCALE;
    for (let cx = 0; cx < SER_GW; cx++) {
      const rx = (SER_GX0 + cx) * 2 + 1;
      const wx = (rx - SX) / SERAPH_SCALE;
      const idx = cy * SER_GW + cx;

      let tz = 0;
      let hit = false;
      let hitMat = MAT_NONE;
      for (let s = 0; s < 120 && tz < 3.6; s++) {
        const res = evalSeraphSDF(wx, wy, 1.8 - tz, false);
        const d = res[0];
        if (d < 0.0022) {
          hit = true;
          hitMat = evalSeraphSDF(wx, wy, 1.8 - tz, true)[1];
          break;
        }
        tz += d * 0.78;
      }
      if (!hit) continue;

      const pz = 1.8 - tz;
      const e = 0.0038;
      // Tetrahedral SDF gradient (4 taps instead of 6 for crisp, fast analytical normals)
      const d1 = evalSeraphSDF(wx + e, wy - e, pz - e, false)[0];
      const d2 = evalSeraphSDF(wx - e, wy - e, pz + e, false)[0];
      const d3 = evalSeraphSDF(wx - e, wy + e, pz - e, false)[0];
      const d4 = evalSeraphSDF(wx + e, wy + e, pz + e, false)[0];
      let nx = d1 - d2 - d3 + d4;
      let ny = -d1 - d2 + d3 + d4;
      let nz = -d1 + d2 - d3 + d4;
      const nl = len3(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;

      // 5-tap Ambient Occlusion carving deep feather, curl, drapery & inscription crevices
      let ao = 1.0;
      for (let k = 1; k <= 5; k++) {
        const h = 0.028 * k;
        const dd = evalSeraphSDF(wx + nx * h, wy + ny * h, pz + nz * h, false)[0];
        ao -= (h - dd) * (2.1 / k);
      }
      ao = cl(ao, 0.14, 1.0);

      // Raymarched self-shadow along key light
      const sh = evalSoftShadow(wx + nx * 0.01, wy + ny * 0.01, pz + nz * 0.01, L_KEY[0], L_KEY[1], L_KEY[2]);

      // Sculpted Carrara marble illumination (key + cool sky fill + strong silhouette rim + subtle mineral veining)
      const ndl = Math.max(0, nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
      const ndf = Math.max(0, nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
      const ndr = Math.max(0, nx * L_RIM[0] + ny * L_RIM[1] + nz * L_RIM[2]);
      const fres = 1 - Math.max(0, nz);
      const rim = fres * fres * (0.45 + 0.55 * ndr);

      // Subtle classical Carrara mineral veining modulation (never noisy)
      const vein = sin(wx * 9.5 + wy * 6.0 + 2.4 * vnoise3(wx * 4.2, wy * 4.2, pz * 4.2));
      const marbleMod = 1.0 - 0.05 * sstep(0.68, 0.98, Math.abs(vein));

      // Luminous Carrara marble value curve: preserves crisp NIGHT crevices while keeping anatomy radiant
      let v = (0.14 + 0.88 * ndl * (0.35 + 0.65 * sh) * ao + 0.26 * ndf * ao + 0.36 * rim * cl01(ny + 0.55)) * marbleMod;

      // Material-specific tonal sculpting
      if (hitMat === MAT_SKIN) {
        // Keep sculpted marble face, chin, collarbones & praying hands luminous
        v = cl01(v * 1.10 + 0.05);
      } else if (hitMat === MAT_WING_PINION || hitMat === MAT_WING_COVERT) {
        // Keep grand feathered wings luminous with crisp shadow crevices between quills
        v = cl01(v * 1.08 + 0.05 * rim);
      } else if (hitMat === MAT_TABLET) {
        // Pure luminous honed marble cartouche backing so 3D-carved "1999" numerals read with razor clarity
        v = cl01(0.86 + 0.14 * ndl * ao);
      } else if (hitMat === MAT_INSCRIPTION) {
        // High-contrast chiseled "1999" numerals in deep NIGHT ink
        v = cl01(v * 0.12);
      } else if (hitMat === MAT_PLINTH) {
        v = cl01(v * 0.98);
      }

      mat[idx] = hitMat;
      nxArr[idx] = nx;
      nyArr[idx] = ny;
      nzArr[idx] = nz;
      depth[idx] = tz;
      aoArr[idx] = ao * (0.42 + 0.58 * sh);
      luma[idx] = cl01(v);

      // 3-tone canonical ordered Bayer quantization on the @2x grid (NIGHT -> BLUE -> WHITE)
      const th = bayer4(SER_GX0 + cx, SER_GY0 + cy);
      let tq = Math.min(2, Math.floor(cl01(v) * 2.18 + th * 0.90));
      if (hitMat === MAT_TABLET) {
        tq = v > 0.84 || th < 0.86 ? 2 : 1;
      } else if (hitMat === MAT_INSCRIPTION) {
        tq = 0; // crisp unmistakable carved "1999" numerals against the alabaster cartouche
      }
      tone[idx] = tq;
    }
  }

  // Hand-cut scissor sticker border: crisp ~1.55-cell (3.1px ref) die-cut margin hugging individual feather tips cleanly!
  const hasHit = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < SER_GW && y < SER_GH && mat[y * SER_GW + x] !== MAT_NONE;

  for (let cy = 0; cy < SER_GH; cy++) {
    for (let cx = 0; cx < SER_GW; cx++) {
      const idx = cy * SER_GW + cx;
      if (mat[idx] !== MAT_NONE) {
        sticker[idx] = 1;
        continue;
      }
      // Subtle hand-cut scissor micro-facets while keeping feather notches razor-clear
      const jitter = (hash2i(cx >> 2, cy >> 2, 21) - 0.5) * 0.30;
      const rLim = 1.52 + jitter;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx * dx + dy * dy <= rLim * rLim && hasHit(cx + dx, cy + dy)) {
            near = true;
            break;
          }
        }
      }
      if (near) sticker[idx] = 1;
    }
  }

  // Offset collage drop shadow mask (+4 cells right, +3 cells down = +8px, +6px ref)
  for (let cy = 0; cy < SER_GH; cy++) {
    for (let cx = 0; cx < SER_GW; cx++) {
      const sx = cx - 4;
      const sy = cy - 3;
      if (sx >= 0 && sy >= 0 && sx < SER_GW && sy < SER_GH && sticker[sy * SER_GW + sx] && !sticker[cy * SER_GW + cx]) {
        shadow[cy * SER_GW + cx] = 1;
      }
    }
  }

  return { mat, nx: nxArr, ny: nyArr, nz: nzArr, depth, luma, ao: aoArr, tone, sticker, shadow };
}

// ============================================================================
// 4. PROCEDURAL PIXEL-ART WINGED EYE SPRITE (32x16 NEAREST-UPSCALED)
// ============================================================================
const EYE_W = 32;
const EYE_H = 16;

interface WingedEyeInstance {
  readonly ox: number;     // ref X of top-left
  readonly oy: number;     // ref Y of top-left
  readonly scale: number;  // integer nearest-upscale factor (3, 2, or 1)
  readonly irisHex: number;
  readonly flip: boolean;
  readonly lookX: number;  // pupil gaze offset in sprite cells
  readonly lookY: number;
  readonly stickerBorder: boolean; // foreground eyes get crisp white scissor-cut border
  readonly layer: 'back' | 'front';
}

const WINGED_EYES: readonly WingedEyeInstance[] = [
  // Distant @1x eyes orbiting behind/beside the shrine
  { ox: 416, oy: 148, scale: 1, irisHex: GREEN_HEX, flip: true, lookX: -1.1, lookY: 0.2, stickerBorder: false, layer: 'back' },
  { ox: 112, oy: 186, scale: 1, irisHex: RED_HEX, flip: false, lookX: 1.0, lookY: -0.4, stickerBorder: false, layer: 'back' },
  // Midground @2x lower-left green eye
  { ox: 20, oy: 168, scale: 2, irisHex: GREEN_HEX, flip: false, lookX: 1.4, lookY: -0.5, stickerBorder: true, layer: 'back' },
  // Foreground @3x hero blue eye in open left sky under left wing
  { ox: 12, oy: 102, scale: 3, irisHex: BLUE_HEX, flip: false, lookX: 1.7, lookY: -0.2, stickerBorder: true, layer: 'front' },
  // Foreground @2x red eye in open right sky well above MEMORY.EXE
  { ox: 382, oy: 94, scale: 2, irisHex: RED_HEX, flip: true, lookX: -1.6, lookY: 0.1, stickerBorder: true, layer: 'front' },
];

interface WingedEyeSprite {
  readonly w: number; // padded width with outline & optional sticker margin
  readonly h: number;
  readonly pad: number;
  readonly px: Int32Array;   // -1 = transparent, >= 0 = 24-bit hex color
  readonly kind: Uint8Array; // 0 = empty, 1 = sticker border, 2 = ink outline, 3 = sclera/iris, 4 = wing
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly nz: Float32Array;
}

function buildWingedEyeSprite(eye: WingedEyeInstance): WingedEyeSprite {
  const pad = eye.stickerBorder ? 2 : 1;
  const tw = EYE_W + pad * 2;
  const th = EYE_H + pad * 2;
  const raw = new Int32Array(EYE_W * EYE_H).fill(-1);
  const rawKind = new Uint8Array(EYE_W * EYE_H);
  const rawNx = new Float32Array(EYE_W * EYE_H);
  const rawNy = new Float32Array(EYE_W * EYE_H);
  const rawNz = new Float32Array(EYE_W * EYE_H);

  for (let j = 0; j < EYE_H; j++) {
    for (let i = 0; i < EYE_W; i++) {
      const dx = i - (EYE_W - 1) * 0.5;
      const dy = j - (EYE_H - 1) * 0.5;
      const ad = Math.abs(dx);
      const wx = ad - 7.4;
      const idx = j * EYE_W + i;
      let col = -1;
      let knd = 0;
      let nx = 0, ny = 0, nz = 1;

      // Almond eyeball core (ad <= 8.2)
      const halfH = 4.65 * (1 - (dx / 8.5) * (dx / 8.5));
      if (ad <= 8.2 && Math.abs(dy) <= halfH) {
        const ix = dx - eye.lookX;
        const iy = dy - eye.lookY;
        const r2 = ix * ix + iy * iy;
        // Spherical eyeball normal for Base Tone / Normals peel
        nx = cl(dx / 8.2, -0.9, 0.9);
        ny = cl(-dy / 5.2, -0.9, 0.9);
        nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
        knd = 3;

        if (r2 <= 2.35) {
          col = NIGHT_HEX; // bold dark pupil
        } else if (r2 <= 10.4) {
          // Crisp dark limbal ring + clean luminous iris
          col = r2 > 8.6 ? NIGHT_HEX : eye.irisHex;
        } else {
          // Crisp alabaster sclera with subtle crimson capillary glint near outer corner
          col = WHITE_HEX;
          if (ad > 5.4 && Math.abs(dy) < 1.3 && ((i * 5 + j * 3) % 4 === 0)) {
            col = RED_HEX;
          }
        }
        // Single sharp upper-left specular catchlight on iris/pupil edge
        if (Math.abs(ix + 1.35) < 0.72 && Math.abs(iy + 1.15) < 0.72) col = WHITE_HEX;
      } else if (wx > -0.2 && wx < 8.4) {
        // Swept scalloped dual-tier pixel wing sprouting from each corner
        const u = wx / 8.4;
        const top = -1.6 - wx * 0.74 + u * u * 1.1;
        const notch = Math.floor(wx * 0.95) & 1;
        const bot = 3.2 - wx * 0.44 + notch * 1.25;
        if (dy >= top && dy <= bot) {
          knd = 4;
          // Angled wing plane normal
          nx = (dx > 0 ? 0.35 : -0.35);
          ny = 0.25 - dy * 0.06;
          nz = 0.88;
          if (dy < top + 1.25) {
            col = YEL_HEX; // golden upper wing covert trim
          } else if (notch && dy > top + 2.65) {
            col = BLUE_HEX; // cobalt inter-feather shadow
          } else {
            col = WHITE_HEX; // alabaster flight feather
          }
        }
      }

      raw[idx] = col;
      rawKind[idx] = knd;
      rawNx[idx] = nx;
      rawNy[idx] = ny;
      rawNz[idx] = nz;
    }
  }

  // Assemble padded sprite with 1-cell NIGHT ink outline + optional 1-cell WHITE scissor-cut sticker border
  const px = new Int32Array(tw * th).fill(-1);
  const kind = new Uint8Array(tw * th);
  const nxOut = new Float32Array(tw * th);
  const nyOut = new Float32Array(tw * th);
  const nzOut = new Float32Array(tw * th);

  const getRaw = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= EYE_W || y >= EYE_H ? -1 : raw[y * EYE_W + x];

  // Pass 1: copy interior & 4-connected NIGHT ink outline
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const rx = (eye.flip ? tw - 1 - x : x) - pad;
      const ry = y - pad;
      const dst = y * tw + x;
      const c = getRaw(rx, ry);
      if (c >= 0) {
        const src = ry * EYE_W + rx;
        px[dst] = c;
        kind[dst] = rawKind[src];
        nxOut[dst] = eye.flip ? -rawNx[src] : rawNx[src];
        nyOut[dst] = rawNy[src];
        nzOut[dst] = rawNz[src];
      } else if (
        getRaw(rx - 1, ry) >= 0 ||
        getRaw(rx + 1, ry) >= 0 ||
        getRaw(rx, ry - 1) >= 0 ||
        getRaw(rx, ry + 1) >= 0
      ) {
        px[dst] = NIGHT_HEX;
        kind[dst] = 2;
        nxOut[dst] = 0;
        nyOut[dst] = 0;
        nzOut[dst] = 1;
      }
    }
  }

  // Pass 2: optional white scissor-cut sticker border around the ink outline
  if (eye.stickerBorder) {
    const snap = new Int32Array(px);
    const hasSnap = (x: number, y: number): boolean =>
      x >= 0 && y >= 0 && x < tw && y < th && snap[y * tw + x] >= 0;
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const dst = y * tw + x;
        if (snap[dst] >= 0) continue;
        if (
          hasSnap(x - 1, y) || hasSnap(x + 1, y) || hasSnap(x, y - 1) || hasSnap(x, y + 1) ||
          hasSnap(x - 1, y - 1) || hasSnap(x + 1, y - 1) || hasSnap(x - 1, y + 1) || hasSnap(x + 1, y + 1)
        ) {
          px[dst] = WHITE_HEX;
          kind[dst] = 1;
          nxOut[dst] = 0;
          nyOut[dst] = 0;
          nzOut[dst] = 1;
        }
      }
    }
  }

  return { w: tw, h: th, pad, px, kind, nx: nxOut, ny: nyOut, nz: nzOut };
}

// ============================================================================
// 5. LATE-90s DESKTOP ERROR DIALOG ("MEMORY.EXE") & 1999 HOMEPAGE FURNITURE
// ============================================================================
// Pixel-art cursor sprite (12x17) hovering over the second "YES" button
const CURSOR_ARROW: readonly string[] = [
  'X           ',
  'XX          ',
  'XWX         ',
  'XWWX        ',
  'XWWWX       ',
  'XWWWWX      ',
  'XWWWWWX     ',
  'XWWWWWWX    ',
  'XWWWWWWWX   ',
  'XWWWWWWWWX  ',
  'XWWWWWXXXXX ',
  'XWWXWWX     ',
  'XWX XWWX    ',
  'XX  XWWX    ',
  'X    XWWX   ',
  '     XWWX   ',
  '      XX    ',
];

interface CanvasPainter {
  readonly W: number;
  readonly H: number;
  readonly out: Uint8Array;
  put(x: number, y: number, c: C3): void;
  putHex(x: number, y: number, h: number): void;
  rect(x: number, y: number, w: number, h: number, c: C3): void;
  checkerShadow(x: number, y: number, w: number, h: number): void;
  bevel(x: number, y: number, w: number, h: number, sunken: boolean, face: C3): void;
  text(s: string, x: number, y: number, c: C3, sc?: number, bold?: boolean): void;
}

function makePainter(out: Uint8Array, W: number, H: number): CanvasPainter {
  const put = (x: number, y: number, c: C3): void => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
    const o = (iy * W + ix) * 4;
    out[o] = c[0];
    out[o + 1] = c[1];
    out[o + 2] = c[2];
    out[o + 3] = 255;
  };
  const putHex = (x: number, y: number, h: number): void => {
    put(x, y, [(h >> 16) & 255, (h >> 8) & 255, h & 255]);
  };
  const rect = (x0: number, y0: number, rw: number, rh: number, c: C3): void => {
    const xStart = Math.max(0, Math.floor(x0));
    const yStart = Math.max(0, Math.floor(y0));
    const xEnd = Math.min(W, Math.floor(x0 + rw));
    const yEnd = Math.min(H, Math.floor(y0 + rh));
    for (let y = yStart; y < yEnd; y++) {
      let o = (y * W + xStart) * 4;
      for (let x = xStart; x < xEnd; x++) {
        out[o] = c[0];
        out[o + 1] = c[1];
        out[o + 2] = c[2];
        out[o + 3] = 255;
        o += 4;
      }
    }
  };
  const checkerShadow = (x0: number, y0: number, rw: number, rh: number): void => {
    const xStart = Math.max(0, Math.floor(x0));
    const yStart = Math.max(0, Math.floor(y0));
    const xEnd = Math.min(W, Math.floor(x0 + rw));
    const yEnd = Math.min(H, Math.floor(y0 + rh));
    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) {
        if (((x + y) & 1) === 0) {
          const o = (y * W + x) * 4;
          out[o] = 0;
          out[o + 1] = 0;
          out[o + 2] = 0;
          out[o + 3] = 255;
        }
      }
    }
  };
  const bevel = (x: number, y: number, bw: number, bh: number, sunken: boolean, face: C3): void => {
    const x0 = Math.floor(x), y0 = Math.floor(y), w = Math.floor(bw), h = Math.floor(bh);
    if (w <= 0 || h <= 0) return;
    rect(x0, y0, w, h, face);
    const o1 = sunken ? C_GRAY : C_LITE;
    const i1 = sunken ? C_BLACK : C_WHITE;
    const i2 = sunken ? C_LITE : C_GRAY;
    const o2 = sunken ? C_WHITE : C_BLACK;
    rect(x0, y0, w, 1, o1);
    rect(x0, y0, 1, h, o1);
    rect(x0 + 1, y0 + 1, Math.max(0, w - 2), 1, i1);
    rect(x0 + 1, y0 + 1, 1, Math.max(0, h - 2), i1);
    rect(x0 + 1, y0 + h - 2, Math.max(0, w - 2), 1, i2);
    rect(x0 + w - 2, y0 + 1, 1, Math.max(0, h - 2), i2);
    rect(x0, y0 + h - 1, w, 1, o2);
    rect(x0 + w - 1, y0, 1, h, o2);
  };
  const text = (s: string, x0: number, y0: number, c: C3, sc = 1, bold = false): void => {
    const isc = Math.max(1, Math.round(sc));
    const ix0 = Math.floor(x0);
    const iy0 = Math.floor(y0);
    for (let i = 0; i < s.length; i++) {
      const g = FONT_5X7[s[i]] ?? FONT_5X7['?'];
      for (let r = 0; r < 7; r++) {
        const bits = parseInt(g[r], 32);
        for (let col = 0; col < 5; col++) {
          if (bits & (16 >> col)) {
            rect(ix0 + (i * 6 + col) * isc, iy0 + r * isc, isc, isc, c);
            if (bold) rect(ix0 + (i * 6 + col) * isc + isc, iy0 + r * isc, isc, isc, c);
          }
        }
      }
    }
  };
  return { W, H, out, put, putHex, rect, checkerShadow, bevel, text };
}

// ============================================================================
// 6. MAIN RENDERER (4-STAGE GLASS-BOX PEEL + FULL ShowcaseRenderOptions)
// ============================================================================
function renderE21(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = Math.max(1, Math.floor(width));
  const H = Math.max(1, Math.floor(height));
  const peel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && peel === 'print';
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const view: ShowcaseView = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1 / view.s;
  const refToPxX = (rx: number): number => (rx - view.ox) * invS;
  const refToPxY = (ry: number): number => (ry - view.oy) * invS;

  // Pre-compute @2x sculpted marble seraph G-buffer and winged eye sprites
  const seraph = renderSeraphGrid();
  const eyeSprites = WINGED_EYES.map((e) => buildWingedEyeSprite(e));

  // Deterministic GIF twinkle stars scattered in open sky (zero collision with seraph silhouette or eyes)
  const rng = new Xoshiro128(0xe21a);
  interface StarSpec {
    readonly rx: number;
    readonly ry: number;
    readonly big: boolean;
  }
  const stars: StarSpec[] = [];
  for (let i = 0; i < 42; i++) {
    const rx = -90 + rng.nextFloat() * (REF_W + 180);
    const ry = 22 + rng.nextFloat() * (HZ - 34);
    const big = rng.nextFloat() < 0.34;
    // Skip stars sitting directly over the seraph cutout
    const sgx = Math.floor(rx / 2) - SER_GX0;
    const sgy = Math.floor(ry / 2) - SER_GY0;
    if (sgx >= 0 && sgy >= 0 && sgx < SER_GW && sgy < SER_GH && seraph.sticker[sgy * SER_GW + sgx]) continue;
    stars.push({ rx, ry, big });
  }

  const out = new Uint8Array(W * H * 4);
  const p = makePainter(out, W, H);

  // Dialog anchor in reference space (lower-right, crisp proportions with generous breathing space)
  const DLG_X = 266;
  const DLG_Y = 198;
  const DLG_W = 200;
  const DLG_H = 122;

  // Helper to evaluate a winged eye sprite at ref coords (rx, ry)
  const sampleEyes = (
    rx: number,
    ry: number,
    layer: 'back' | 'front',
    outRes: [number, number, number, number, number], // [hitHex, kind, nx, ny, nz]
  ): boolean => {
    for (let i = WINGED_EYES.length - 1; i >= 0; i--) {
      const e = WINGED_EYES[i];
      if (e.layer !== layer) continue;
      const sp = eyeSprites[i];
      const lx = Math.floor((rx - e.ox) / e.scale) + sp.pad;
      const ly = Math.floor((ry - e.oy) / e.scale) + sp.pad;
      if (lx >= 0 && ly >= 0 && lx < sp.w && ly < sp.h) {
        const k = ly * sp.w + lx;
        const c = sp.px[k];
        if (c >= 0) {
          outRes[0] = c;
          outRes[1] = sp.kind[k];
          outRes[2] = sp.nx[k];
          outRes[3] = sp.ny[k];
          outRes[4] = sp.nz[k];
          return true;
        }
      }
    }
    return false;
  };

  // Helper to check if (rx, ry) falls inside a winged eye's offset 50% collage drop shadow
  const inEyeShadow = (rx: number, ry: number, layer: 'back' | 'front'): boolean => {
    for (let i = 0; i < WINGED_EYES.length; i++) {
      const e = WINGED_EYES[i];
      if (e.layer !== layer) continue;
      const sp = eyeSprites[i];
      const shOff = e.scale >= 2 ? 5 : 3;
      const lx = Math.floor((rx - shOff - e.ox) / e.scale) + sp.pad;
      const ly = Math.floor((ry - shOff * 0.75 - e.oy) / e.scale) + sp.pad;
      if (lx >= 0 && ly >= 0 && lx < sp.w && ly < sp.h && sp.px[ly * sp.w + lx] >= 0) {
        return true;
      }
    }
    return false;
  };

  const eyeSample: [number, number, number, number, number] = [0, 0, 0, 0, 1];

  // ==========================================================================
  // PASS 1: PER-PIXEL MULTI-SCALE COLLAGE COMPOSITION (SKY @4x, FLOOR @1x,
  // HALO @1x, SERAPH @2x, ORBITING WINGED EYES @3x/@2x/@1x)
  // ==========================================================================
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const o = (py * W + px) * 4;
      const chk1x = ((px + py) & 1) === 0;

      let r = C_NIGHT[0], g = C_NIGHT[1], b = C_NIGHT[2];

      // ---- 1A. BACKGROUND: SKY SUNBURST (@4x BAYER) OR PERSPECTIVE CHECKERBOARD FLOOR (@1x) ----
      if (ry < HZ) {
        if (peel === 'print') {
          // Strict @4x reference-unit cell grid for Webcore sky sunburst
          const b4x = Math.floor(rx / 4);
          const b4y = Math.floor(ry / 4);
          const cx4 = b4x * 4 + 2;
          const cy4 = b4y * 4 + 2;
          const dx = cx4 - SX;
          const dy = cy4 - SY_HEAD;
          const dist = Math.hypot(dx, dy);
          const ang = atan2(dy, dx);
          // 22 crisp restrained cobalt sunburst rays decaying into deep #0B1026 starry negative space
          const rayPhase = ((ang + PI) / TAU) * 22 + dist * 0.0020;
          const rayFrac = rayPhase - Math.floor(rayPhase);
          const ray = rayFrac < 0.42;
          const th = bayer4(b4x, b4y);
          const rayDecay = exp(-dist / (76 + 16 * subBass)) * (1 - sstep(112, 162, dist));

          let skyHex = NIGHT_HEX;
          if (ray && rayDecay > th * 0.96) skyHex = BLUE_HEX;

          // Tight atmospheric cobalt-to-green horizon glow band (restrained to bottom ~16px of sky)
          if (cy4 > HZ - 16) {
            const glow = cl01((cy4 - (HZ - 16)) / 16);
            if (glow * glow * 0.82 > th) {
              skyHex = cy4 > HZ - 6 && glow > th + 0.44 ? GREEN_HEX : BLUE_HEX;
            }
          }
          r = (skyHex >> 16) & 255;
          g = (skyHex >> 8) & 255;
          b = skyHex & 255;
        } else if (peel === 'base_tone') {
          r = C_NIGHT[0]; g = C_NIGHT[1]; b = C_NIGHT[2];
        } else if (peel === 'normals_shadow') {
          r = 14; g = 18; b = 34;
        } else {
          // geometry peel: show the subtle @4x sky collage grid lines
          const gx = ((Math.floor(rx) % 16) + 16) % 16;
          const gy = ((Math.floor(ry) % 16) + 16) % 16;
          const onGrid = gx === 0 || gy === 0;
          r = onGrid ? 24 : 11;
          g = onGrid ? 46 : 16;
          b = onGrid ? 96 : 38;
        }
      } else if (Math.abs(ry - HZ) < 0.75 * view.s && peel === 'print') {
        // Crisp 1x shimmering white/yellow horizon seam
        const hc = (px & 1) === 0 ? C_WHITE : C_YEL;
        r = hc[0]; g = hc[1]; b = hc[2];
      } else {
        // Perspective checkerboard void floor (@1x) with dramatic dark-void channel weighting
        const dz = Math.max(0.6, ry - HZ);
        const u = ((rx - SX) / dz) * 1.65;
        const v = 96 / dz;
        const fu = u - Math.floor(u);
        const fv = v - Math.floor(v);
        const isGreenTile = ((Math.floor(u) + Math.floor(v)) & 1) === 1 && fu > 0.07 && fu < 0.93 && fv > 0.06 && fv < 0.94;

        if (peel === 'print') {
          let fc: C3 = isGreenTile ? C_GREEN : C_NIGHT;
          // Crisp Bayer cobalt horizon mist band right below HZ
          if (dz < 14 && exp(-dz / 6.2) > bayer4(px, py)) {
            fc = C_BLUE;
          }
          // Ground contact shadow beneath the carved marble plinth footing
          const footY = SERAPH_OY + 1.15 * SERAPH_SCALE;
          const shDx = (rx - (SX - 4)) / 58;
          const shDy = (ry - (footY + 2)) / 10;
          if (shDx * shDx + shDy * shDy <= 1.0 && chk1x) {
            fc = C_BLACK;
          }
          r = fc[0]; g = fc[1]; b = fc[2];
        } else if (peel === 'base_tone') {
          const fc = isGreenTile ? C_GREEN : C_NIGHT;
          r = fc[0]; g = fc[1]; b = fc[2];
        } else if (peel === 'normals_shadow') {
          const footY = SERAPH_OY + 1.15 * SERAPH_SCALE;
          const shDx = (rx - (SX - 4)) / 58;
          const shDy = (ry - (footY + 2)) / 10;
          const occ = shDx * shDx + shDy * shDy <= 1.0 ? 0.42 : 0.78;
          r = Math.round(128 * occ);
          g = Math.round(236 * occ);
          b = Math.round(148 * occ);
        } else {
          // geometry peel: perspective wireframe grid lines on dark void
          const fu = Math.abs(u - Math.round(u));
          const fv = Math.abs(v - Math.round(v));
          const wire = fu < 0.045 || fv < 0.045;
          r = wire ? 76 : 11;
          g = wire ? 184 : 16;
          b = wire ? 72 : 38;
        }
      }

      // ---- 1B. BACK-LAYER ORBITING WINGED EYES (@1x & LOWER-LEFT @2x) ----
      if (peel === 'print' && chk1x && inEyeShadow(rx, ry, 'back')) {
        r = 0; g = 0; b = 0;
      }
      if (sampleEyes(rx, ry, 'back', eyeSample)) {
        if (peel === 'print' || peel === 'base_tone') {
          const h = eyeSample[0];
          r = (h >> 16) & 255; g = (h >> 8) & 255; b = h & 255;
        } else if (peel === 'normals_shadow') {
          r = Math.round((eyeSample[2] * 0.5 + 0.5) * 255);
          g = Math.round((eyeSample[3] * 0.5 + 0.5) * 255);
          b = Math.round((eyeSample[4] * 0.5 + 0.5) * 255);
        } else {
          const knd = eyeSample[1];
          r = knd <= 2 ? 242 : 120;
          g = knd <= 2 ? 232 : 175;
          b = knd <= 2 ? 92 : 255;
        }
      }

      // ---- 1C. CRISP GOLDEN ICON HALO RING BEHIND SERAPH HEAD ----
      {
        const hdx = rx - SX;
        const hdy = ry - SY_HEAD;
        const hr = Math.hypot(hdx, hdy);
        // Halo drop shadow
        const shHr = Math.hypot(rx - 4.5 - SX, ry - 3.5 - SY_HEAD);
        if (peel === 'print' && chk1x && shHr >= 19.0 && shHr <= 24.4) {
          r = 0; g = 0; b = 0;
        }
        // Refined radiant double-ringed golden halo
        if (hr >= 19.0 && hr <= 24.4) {
          if (peel === 'print') {
            const isOutline = hr < 19.7 || hr > 23.7;
            const isInnerSpark = hr >= 20.5 && hr <= 21.7;
            const hc = isOutline ? C_NIGHT : isInnerSpark ? C_WHITE : C_YEL;
            r = hc[0]; g = hc[1]; b = hc[2];
          } else if (peel === 'base_tone') {
            r = C_YEL[0]; g = C_YEL[1]; b = C_YEL[2];
          } else if (peel === 'normals_shadow') {
            const nxH = hdx / Math.max(1, hr);
            const nyH = -hdy / Math.max(1, hr);
            r = Math.round((nxH * 0.5 + 0.5) * 255);
            g = Math.round((nyH * 0.5 + 0.5) * 255);
            b = 232;
          } else {
            r = C_YEL[0]; g = C_YEL[1]; b = C_YEL[2];
          }
        }
      }

      // ---- 1D. SCULPTED 3D MARBLE SERAPH (@2x GRID + STICKER BORDER + 50% SHADOW) ----
      const sgx = Math.floor(rx / 2) - SER_GX0;
      const sgy = Math.floor(ry / 2) - SER_GY0;
      if (sgx >= 0 && sgy >= 0 && sgx < SER_GW && sgy < SER_GH) {
        const sIdx = sgy * SER_GW + sgx;
        // 50% checkerboard collage drop shadow behind sticker border
        if (peel === 'print' && seraph.shadow[sIdx] && chk1x) {
          r = 0; g = 0; b = 0;
        }
        const m = seraph.mat[sIdx];
        if (m !== MAT_NONE) {
          if (peel === 'print') {
            const tq = seraph.tone[sIdx];
            const c = tq === 0 ? C_NIGHT : tq === 1 ? C_BLUE : C_WHITE;
            r = c[0]; g = c[1]; b = c[2];
          } else if (peel === 'base_tone') {
            const bt =
              m === MAT_HAIR ? C_MARBLE_HAIR :
              m === MAT_WING_PINION || m === MAT_WING_COVERT ? C_MARBLE_WING :
              m === MAT_ROBE ? C_MARBLE_ROBE :
              m === MAT_TABLET ? C_MARBLE_LIGHT :
              m === MAT_PLINTH ? C_MARBLE_PLINTH :
              m === MAT_INSCRIPTION ? C_MARBLE_CARVED :
              C_MARBLE_LIGHT;
            r = bt[0]; g = bt[1]; b = bt[2];
          } else if (peel === 'normals_shadow') {
            const occ = 0.25 + 0.75 * seraph.ao[sIdx];
            r = Math.round((seraph.nx[sIdx] * 0.5 + 0.5) * 255 * occ);
            g = Math.round((seraph.ny[sIdx] * 0.5 + 0.5) * 255 * occ);
            b = Math.round((seraph.nz[sIdx] * 0.5 + 0.5) * 255 * occ);
          } else {
            // geometry peel: crisp clay shading + depth/normal silhouette creases & elevation rings
            let edge = 0;
            if (sgx > 0 && sgy > 0 && sgx < SER_GW - 1 && sgy < SER_GH - 1) {
              const iL = sIdx - 1, iR = sIdx + 1, iU = sIdx - SER_GW, iD = sIdx + SER_GW;
              const dzMax = Math.max(
                Math.abs(seraph.depth[sIdx] - seraph.depth[iL]),
                Math.abs(seraph.depth[sIdx] - seraph.depth[iR]),
                Math.abs(seraph.depth[sIdx] - seraph.depth[iU]),
                Math.abs(seraph.depth[sIdx] - seraph.depth[iD]),
              );
              const dnMax = Math.max(
                Math.abs(seraph.nx[sIdx] - seraph.nx[iR]) + Math.abs(seraph.ny[sIdx] - seraph.ny[iR]),
                Math.abs(seraph.nx[sIdx] - seraph.nx[iD]) + Math.abs(seraph.ny[sIdx] - seraph.ny[iD]),
              );
              const matDiff =
                seraph.mat[iL] !== m || seraph.mat[iR] !== m || seraph.mat[iU] !== m || seraph.mat[iD] !== m;
              if (dzMax > 0.085 || dnMax > 0.48 || matDiff) edge = 1;
            }
            const clay = 0.35 + 0.52 * seraph.luma[sIdx];
            if (edge) {
              r = m === MAT_INSCRIPTION ? C_YEL[0] : 88;
              g = m === MAT_INSCRIPTION ? C_YEL[1] : 228;
              b = m === MAT_INSCRIPTION ? C_YEL[2] : 255;
            } else {
              r = Math.round(clay * 170);
              g = Math.round(clay * 184);
              b = Math.round(clay * 214);
            }
          }
        } else if (seraph.sticker[sIdx]) {
          // Scissor-cut white die-cut sticker border around the sculpted marble seraph
          if (peel === 'print') {
            // Crisp 1-cell inner dark seam on shadow edge? Keep pure crisp white sticker border!
            r = C_WHITE[0]; g = C_WHITE[1]; b = C_WHITE[2];
          } else if (peel === 'geometry') {
            // Dashed yellow scissor cutline around the cutout
            const dash = ((sgx + sgy) & 3) < 2;
            if (dash) {
              r = C_YEL[0]; g = C_YEL[1]; b = C_YEL[2];
            }
          }
        }
      }

      // ---- 1E. ICONIC BLACK CENSOR BAR OVER THE SERAPH'S EYES ----
      // Locked mathematically to world eye-socket height (wy in [0.812, 0.884]) so curls/brow & nose/lips/chin read cleanly!
      const cBarX0 = SX - 15.5;
      const cBarX1 = SX + 14.0;
      const cBarY0 = SERAPH_OY - 0.884 * SERAPH_SCALE;
      const cBarY1 = SERAPH_OY - 0.810 * SERAPH_SCALE;
      if (rx >= cBarX0 && rx <= cBarX1 && ry >= cBarY0 && ry <= cBarY1) {
        if (peel === 'print' || peel === 'base_tone') {
          r = 0; g = 0; b = 0;
        } else if (peel === 'normals_shadow') {
          r = 128; g = 128; b = 255;
        } else {
          const border = rx < cBarX0 + 1.5 || rx > cBarX1 - 1.5 || ry < cBarY0 + 1.5 || ry > cBarY1 - 1.5;
          r = border ? C_RED[0] : 18;
          g = border ? C_RED[1] : 18;
          b = border ? C_RED[2] : 24;
        }
      }

      // ---- 1F. FOREGROUND ORBITING WINGED EYES (@3x BLUE LEFT, @2x RED RIGHT) ----
      if (peel === 'print' && chk1x && inEyeShadow(rx, ry, 'front')) {
        r = 0; g = 0; b = 0;
      }
      if (sampleEyes(rx, ry, 'front', eyeSample)) {
        if (peel === 'print' || peel === 'base_tone') {
          const h = eyeSample[0];
          r = (h >> 16) & 255; g = (h >> 8) & 255; b = h & 255;
        } else if (peel === 'normals_shadow') {
          r = Math.round((eyeSample[2] * 0.5 + 0.5) * 255);
          g = Math.round((eyeSample[3] * 0.5 + 0.5) * 255);
          b = Math.round((eyeSample[4] * 0.5 + 0.5) * 255);
        } else {
          const knd = eyeSample[1];
          r = knd <= 2 ? C_YEL[0] : 136;
          g = knd <= 2 ? C_YEL[1] : 196;
          b = knd <= 2 ? C_YEL[2] : 255;
        }
      }

      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }

  // ==========================================================================
  // PASS 2: CRISP @1x RETRO GIF TWINKLE STARS (PRINT MODE ONLY)
  // ==========================================================================
  if (peel === 'print') {
    const scStar = Math.max(1, Math.round(invS));
    for (const st of stars) {
      const px = Math.round(refToPxX(st.rx));
      const py = Math.round(refToPxY(st.ry));
      if (px < 2 || py < 2 || px >= W - 2 || py >= H - 2) continue;
      // Don't draw over seraph, eyes, or dialog
      if (st.rx >= DLG_X - 4 && st.rx <= DLG_X + DLG_W + 8 && st.ry >= DLG_Y - 4) continue;
      p.rect(px, py, scStar, scStar, C_WHITE);
      const arm = st.big ? 3 : 1;
      for (let k = 1; k <= arm; k++) {
        const col = k === 1 ? C_WHITE : C_YEL;
        p.rect(px + k * scStar, py, scStar, scStar, col);
        p.rect(px - k * scStar, py, scStar, scStar, col);
        p.rect(px, py + k * scStar, scStar, scStar, col);
        p.rect(px, py - k * scStar, scStar, scStar, col);
      }
    }
  }

  // ==========================================================================
  // PASS 3: CRISP @1x LATE-90s DESKTOP ERROR DIALOG ("MEMORY.EXE")
  // ==========================================================================
  {
    const uiSc = Math.max(1, Math.round(invS));
    const dx = Math.round(refToPxX(DLG_X));
    const dy = Math.round(refToPxY(DLG_Y));
    const dw = Math.round(DLG_W * invS);
    const dh = Math.round(DLG_H * invS);

    if (peel === 'print') {
      // Authentic 50% checkerboard collage drop shadow
      p.checkerShadow(dx + 6 * invS, dy + 6 * invS, dw, dh);
      // Classic 3D raised desktop bevel panel
      p.bevel(dx, dy, dw, dh, false, C_SILVER);

      // Bayer-dithered navy-to-cobalt titlebar gradient
      const tbX = dx + Math.round(3 * invS);
      const tbY = dy + Math.round(3 * invS);
      const tbW = dw - Math.round(6 * invS);
      const tbH = Math.round(18 * invS);
      for (let y = 0; y < tbH; y++) {
        for (let x = 0; x < tbW; x++) {
          const t = x / Math.max(1, tbW - 1);
          const rr = mix(C_NIGHT[0], C_BLUE[0], t);
          const gg = mix(C_NIGHT[1], C_BLUE[1], t);
          const bb = mix(C_NIGHT[2], C_BLUE[2], t);
          const d = (bayer4(x, y) - 0.5) * 14;
          p.putHex(tbX + x, tbY + y, c3ToHex(rr + d, gg + d, bb + d));
        }
      }

      // Crisp 12x12 pixel-art floppy disk icon inside titlebar
      const fx = tbX + Math.round(4 * invS);
      const fy = tbY + Math.round(3 * invS);
      const fs = Math.max(1, Math.round(invS));
      p.rect(fx, fy, 12 * fs, 12 * fs, C_NIGHT);
      p.rect(fx + fs, fy + fs, 10 * fs, 10 * fs, C_BLUE);
      p.rect(fx + 3 * fs, fy + fs, 6 * fs, 4 * fs, C_SILVER); // metal shutter
      p.rect(fx + 7 * fs, fy + fs, 1 * fs, 3 * fs, C_NIGHT);  // shutter notch
      p.rect(fx + 2 * fs, fy + 6 * fs, 8 * fs, 5 * fs, C_WHITE); // paper label
      p.rect(fx + 3 * fs, fy + 8 * fs, 6 * fs, 1 * fs, C_RED);   // ruled red line

      // Bold title "MEMORY.EXE"
      p.text('MEMORY.EXE', tbX + Math.round(20 * invS), tbY + Math.round(5.5 * invS), C_WHITE, uiSc, true);

      // Raised bevel [?] and [X] caption buttons
      const btnW = Math.round(15 * invS);
      const btnH = Math.round(13 * invS);
      const btnY = tbY + Math.round(2.5 * invS);
      const qBtnX = tbX + tbW - btnW * 2 - Math.round(5 * invS);
      const xBtnX = tbX + tbW - btnW - Math.round(2.5 * invS);
      p.bevel(qBtnX, btnY, btnW, btnH, false, C_SILVER);
      p.text('?', qBtnX + Math.round(5 * invS), btnY + Math.round(3 * invS), C_BLACK, uiSc, false);
      p.bevel(xBtnX, btnY, btnW, btnH, false, C_SILVER);
      p.text('X', xBtnX + Math.round(5 * invS), btnY + Math.round(3 * invS), C_BLACK, uiSc, false);

      // Glossy red error orb with dark outline, 50% shadow & crisp white X
      const orbCx = dx + Math.round(26 * invS);
      const orbCy = dy + Math.round(45 * invS);
      const orbR = 13.5 * invS;
      const rInt = Math.ceil(orbR + 3 * invS);
      for (let oy = -rInt; oy <= rInt; oy++) {
        for (let ox = -rInt; ox <= rInt; ox++) {
          const px = orbCx + ox;
          const py = orbCy + oy;
          const shD = Math.hypot(ox - 2 * invS, oy - 2 * invS);
          const d = Math.hypot(ox, oy);
          if (d > orbR && shD <= orbR && ((px + py) & 1) === 0) {
            p.put(px, py, C_GRAY);
          }
          if (d <= orbR) {
            const ax = Math.abs(ox);
            const ay = Math.abs(oy);
            const onX = Math.abs(ax - ay) <= 1.75 * invS && ax <= 6.1 * invS;
            const rim = d > orbR - 1.3 * invS;
            const spec = !onX && d > orbR - 3.6 * invS && d < orbR - 1.9 * invS && ox < -2 * invS && oy < -2 * invS;
            const oc = rim ? C_NIGHT : onX ? C_WHITE : spec ? C_WHITE : C_RED;
            p.put(px, py, oc);
          }
        }
      }

      // Crisp late-90s dialog copy
      const copyX = dx + Math.round(48 * invS);
      p.text('CANNOT FIND THE', copyX, dy + Math.round(29 * invS), C_BLACK, uiSc, false);
      p.text('SUMMER OF 1999.', copyX, dy + Math.round(41 * invS), C_BLACK, uiSc, false);
      p.text('RETRY FOREVER?', copyX, dy + Math.round(53 * invS), C_RED, uiSc, true);

      // Sunken bevel segmented cobalt progress bar (audio-reactive extra block on transient!)
      const pbX = dx + Math.round(11 * invS);
      const pbY = dy + Math.round(70 * invS);
      const pbW = dw - Math.round(22 * invS);
      const pbH = Math.round(14 * invS);
      p.bevel(pbX, pbY, pbW, pbH, true, C_WHITE);
      const segCount = Math.min(15, 11 + Math.round(transient * 3 + bodyEnergy));
      const segW = Math.round(8.5 * invS);
      const segStep = Math.round(11 * invS);
      const segH = Math.max(2, pbH - Math.round(6 * invS));
      for (let sIdx = 0; sIdx < segCount; sIdx++) {
        const sx = pbX + Math.round(4 * invS) + sIdx * segStep;
        if (sx + segW < pbX + pbW - Math.round(3 * invS)) {
          p.rect(sx, pbY + Math.round(3 * invS), segW, segH, C_BLUE);
        }
      }

      // Twin "YES" buttons: left = default-focused (outer black ring + dotted focus box), right = hovered by arrow
      const bW = Math.round(70 * invS);
      const bH = Math.round(21 * invS);
      const bY = dy + Math.round(92 * invS);
      const b1X = dx + Math.round(22 * invS);
      const b2X = dx + Math.round(106 * invS);

      // Default outer black focus border on left YES
      p.rect(b1X - 1, bY - 1, bW + 2, bH + 2, C_BLACK);
      p.bevel(b1X, bY, bW, bH, false, C_SILVER);
      // Dotted focus rectangle inside left YES
      const fx0 = b1X + Math.round(4 * invS);
      const fy0 = bY + Math.round(4 * invS);
      const fx1 = b1X + bW - Math.round(5 * invS);
      const fy1 = bY + bH - Math.round(5 * invS);
      for (let x = fx0; x <= fx1; x += 2) {
        p.put(x, fy0, C_BLACK);
        p.put(x, fy1, C_BLACK);
      }
      for (let y = fy0; y <= fy1; y += 2) {
        p.put(fx0, y, C_BLACK);
        p.put(fx1, y, C_BLACK);
      }
      p.text('YES', b1X + Math.round(26 * invS), bY + Math.round(7 * invS), C_BLACK, uiSc, false);

      // Right YES button
      p.bevel(b2X, bY, bW, bH, false, C_SILVER);
      p.text('YES', b2X + Math.round(26 * invS), bY + Math.round(7 * invS), C_BLACK, uiSc, false);

      // Crisp late-90s arrow cursor hovering over the right YES button
      const curX = b2X + Math.round(49 * invS);
      const curY = bY + Math.round(11 * invS);
      for (let cy = 0; cy < CURSOR_ARROW.length; cy++) {
        const row = CURSOR_ARROW[cy];
        for (let cx = 0; cx < row.length; cx++) {
          const ch = row[cx];
          if (ch === ' ') continue;
          // Subtle 50% shadow behind arrow
          if (ch === 'X') {
            p.checkerShadow(curX + (cx + 1) * uiSc, curY + (cy + 1) * uiSc, uiSc, uiSc);
          }
        }
      }
      for (let cy = 0; cy < CURSOR_ARROW.length; cy++) {
        const row = CURSOR_ARROW[cy];
        for (let cx = 0; cx < row.length; cx++) {
          const ch = row[cx];
          if (ch === ' ') continue;
          p.rect(curX + cx * uiSc, curY + cy * uiSc, uiSc, uiSc, ch === 'X' ? C_BLACK : C_WHITE);
        }
      }
    } else if (peel === 'base_tone') {
      p.rect(dx, dy, dw, dh, C_SILVER);
      p.rect(dx + Math.round(3 * invS), dy + Math.round(3 * invS), dw - Math.round(6 * invS), Math.round(18 * invS), C_BLUE);
      p.rect(dx + Math.round(14 * invS), dy + Math.round(34 * invS), Math.round(28 * invS), Math.round(28 * invS), C_RED);
      p.rect(dx + Math.round(12 * invS), dy + Math.round(74 * invS), dw - Math.round(24 * invS), Math.round(15 * invS), C_WHITE);
    } else if (peel === 'normals_shadow') {
      // Flat UI plane normal with crisp raised bevel normal slopes along edges
      p.rect(dx, dy, dw, dh, [128, 128, 245]);
      p.rect(dx, dy, dw, Math.max(2, Math.round(2 * invS)), [128, 232, 200]); // top bevel up
      p.rect(dx, dy, Math.max(2, Math.round(2 * invS)), dh, [24, 128, 200]);  // left bevel left
      p.rect(dx, dy + dh - Math.max(2, Math.round(2 * invS)), dw, Math.max(2, Math.round(2 * invS)), [128, 24, 200]);
      p.rect(dx + dw - Math.max(2, Math.round(2 * invS)), dy, Math.max(2, Math.round(2 * invS)), dh, [232, 128, 200]);
    } else {
      // geometry peel: crisp 1x dialog wireframe bounding box + inner layout rects
      p.rect(dx, dy, dw, dh, [16, 24, 48]);
      const drawBox = (bx: number, by: number, bw: number, bh: number, col: C3) => {
        p.rect(bx, by, bw, 1, col);
        p.rect(bx, by + bh - 1, bw, 1, col);
        p.rect(bx, by, 1, bh, col);
        p.rect(bx + bw - 1, by, 1, bh, col);
      };
      drawBox(dx, dy, dw, dh, C_WHITE);
      drawBox(dx + Math.round(3 * invS), dy + Math.round(3 * invS), dw - Math.round(6 * invS), Math.round(18 * invS), C_MID_BLUE);
      drawBox(dx + Math.round(12 * invS), dy + Math.round(74 * invS), dw - Math.round(24 * invS), Math.round(15 * invS), C_YEL);
      drawBox(dx + Math.round(24 * invS), dy + Math.round(97 * invS), Math.round(74 * invS), Math.round(22 * invS), C_GREEN);
      drawBox(dx + Math.round(112 * invS), dy + Math.round(97 * invS), Math.round(74 * invS), Math.round(22 * invS), C_GREEN);
    }
  }

  // ==========================================================================
  // PASS 4: 1999 PERSONAL HOMEPAGE FURNITURE (MARQUEE, VISITOR COUNTER, TAPE)
  // ==========================================================================
  if (peel === 'print') {
    const uiSc = Math.max(1, Math.round(invS));

    // 4A. Top Cobalt Marquee Bar (pinned flush to viewport top edge across all aspect ratios!)
    const marqH = Math.max(12, Math.round(16 * invS));
    p.rect(0, 0, W, marqH, C_BLUE);
    p.rect(0, marqH, W, Math.max(1, Math.round(invS)), C_WHITE);
    p.rect(0, marqH + Math.max(1, Math.round(invS)), W, Math.max(1, Math.round(invS)), C_NIGHT);
    const marqMsg = '*~ WELCOME 2 MY SHRINE ~* SIGN MY GUESTBOOK *~ YOU HAVE BEEN HERE BEFORE ';
    const msgPxW = marqMsg.length * 6 * uiSc;
    const marqY = Math.max(2, Math.floor((marqH - 7 * uiSc) * 0.5));
    for (let tx = -Math.round(14 * invS); tx < W; tx += msgPxW) {
      p.text(marqMsg, tx, marqY, C_YEL, uiSc, false);
    }

    // 4B. Bottom "UNDER CONSTRUCTION" Caution Tape (pinned flush to viewport bottom edge!)
    const tapeH = Math.max(10, Math.round(14 * invS));
    const tapeY = H - tapeH;
    p.rect(0, tapeY - 1, W, 1, C_BLACK);
    const stripePeriod = Math.max(4, Math.round(7 * invS));
    for (let y = tapeY; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const isYel = (Math.floor((x + y) / stripePeriod) & 1) === 1;
        p.put(x, y, isYel ? C_YEL : C_BLACK);
      }
    }
    const ucLabel = 'UNDER CONSTRUCTION';
    const ucTextW = ucLabel.length * 6 * uiSc;
    const ucPad = Math.round(7 * invS);
    const ucBoxW = ucTextW + ucPad * 2;
    const ucBoxX = Math.floor((W - ucBoxW) * 0.5);
    p.rect(ucBoxX, tapeY, ucBoxW, tapeH, C_BLACK);
    p.text(ucLabel, ucBoxX + ucPad, tapeY + Math.max(1, Math.floor((tapeH - 7 * uiSc) * 0.5)), C_YEL, uiSc, false);

    // 4C. Bottom-Left Crimson LED Visitor Counter ("VISITOR # 0000001")
    const vcBoxH = Math.round(19 * invS);
    const vcY = tapeY - vcBoxH - Math.round(8 * invS);
    const vcX = cl(Math.round(refToPxX(12)), 8, Math.max(8, Math.round(refToPxX(DLG_X)) - Math.round(166 * invS)));
    // Drop-shadowed crisp "VISITOR #" label so it pops cleanly over green or dark floor tiles
    const lblY = vcY + Math.round(6 * invS);
    p.text('VISITOR #', vcX + uiSc, lblY + uiSc, C_BLACK, uiSc, false);
    p.text('VISITOR #', vcX, lblY, C_WHITE, uiSc, false);

    const lcdX = vcX + Math.max(Math.round(60 * invS), 56 * uiSc);
    const digStep = 8 * uiSc;
    const lcdPadX = 6 * uiSc;
    const lcdW = 7 * digStep + lcdPadX * 2 - 2 * uiSc;
    p.checkerShadow(lcdX + Math.round(3 * invS), vcY + Math.round(3 * invS), lcdW, vcBoxH);
    p.bevel(lcdX, vcY, lcdW, vcBoxH, true, C_BLACK);
    // Crisp ghost "8888888" + unmistakable crimson LED "0000001"
    const digits = '0000001';
    const digStartX = lcdX + lcdPadX;
    const digY = vcY + Math.floor((vcBoxH - 7 * uiSc) * 0.5);
    for (let i = 0; i < 7; i++) {
      p.text('8', digStartX + i * digStep, digY, C_LED_GHOST, uiSc, false);
      p.text(digits[i], digStartX + i * digStep, digY, C_RED, uiSc, false);
    }

    // 4D. Optional Studio Colophon & Palette Chips (`hud !== false`) tucked in calm upper sky corners
    if (showHud) {
      const hudY = marqH + Math.round(6 * invS);
      const hudX = Math.round(10 * invS);
      const badgeSc = Math.max(1, Math.round(invS));
      // Subtle crisp dark-pill micro-badge in upper-left calm sky negative space
      const badgeStr = 'E21 // WEBCORE';
      const bw = badgeStr.length * 6 * badgeSc + 4 * badgeSc;
      const bh = 7 * badgeSc + 4 * badgeSc;
      p.rect(hudX - 2 * badgeSc, hudY - 2 * badgeSc, bw, bh, C_NIGHT);
      p.text(badgeStr, hudX, hudY, C_WHITE, badgeSc, false);

      // Canonical 5-color + accent swatch strip tucked neatly in upper-right calm sky margin
      const swatches: readonly C3[] = [C_NIGHT, C_BLUE, C_GREEN, C_YEL, C_WHITE, C_RED];
      const swW = Math.max(5, Math.round(7 * invS));
      const swH = Math.max(4, Math.round(5 * invS));
      const swTotalW = swatches.length * swW + 2;
      const swX0 = W - Math.round(10 * invS) - swTotalW;
      p.rect(swX0, hudY, swTotalW, swH + 2, C_GRAY);
      for (let i = 0; i < swatches.length; i++) {
        p.rect(swX0 + 1 + i * swW, hudY + 1, swW, swH, swatches[i]);
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'E21',
  id: 'webcore_mixed_collage',
  title: 'Webcore Mixed-Res Cutout Collage',
  subject:
    'Seraph of the Forgotten Homepage: sculpted 3D classical marble seraph with multi-tier feathered wings, draped chiton folds, black censor bar and 3D-carved 1999 pedestal relief, scissor-cut with 50% checkerboard drop shadows over a @4x cobalt sky sunburst and @1x perspective checkerboard void, orbited by @3x/@2x/@1x nearest-upscaled winged eyes alongside the MEMORY.EXE late-90s desktop error dialog and 1999 personal homepage chrome',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => renderE21(width, height, opts),
};
