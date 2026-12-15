// D17 32-Bit Affine Vertex Wobble: "The Chained Warden of Vault B3" (v14 Visual Art Overhaul).
// Preserves the raw 1997-era 32-bit software GPU soul while rebuilding every element through the
// full v14 deterministic 3D stack:
//   - Hero 3D Low-Poly Creature Sculpt (The Chained Warden): Brass-armored, bone-horned dragon
//     bursting out of a sunken fortress arch on a coiled S-curved neck clad in segmented ventral
//     scutes and overlapping pointed scales, encircled by a monumental riveted brass-and-iron
//     restraint collar, craning forward in a dramatic 3/4 roaring profile glaring down at the knight.
//     Features a faceted anatomical dragon skull, beveled riveted brass crest & brow armor plates,
//     flared armored nostrils, sweeping hexagonal ringed bone horns, cheek frill spurs, serrated
//     dorsal crest spines, articulated dropped lower jaw with upper & lower curved bone fangs,
//     ridged tongue, glowing molten-gold furnace throat, and blazing slitted eyes.
//   - Tensioned Forged-Iron Chains & Wall Shackles: True 3D alternating interlocking oval chain
//     links hanging under realistic catenary tension from heavy riveted iron wall-anchor plates and
//     a lower floor anchor ring directly into the Warden's collar D-rings.
//   - Heroic Low-Poly Knight: Wide battle-stance contrapposto in the cold overhead grate-light shaft,
//     sculpted faceted great-helm with visor ridge & flowing crest plume, flanged pauldrons, tapered
//     cuirass & fauld skirts, articulated greaves & sabatons, multi-panel billowing wool cloak with
//     brass hem trim, riveted heraldic heater shield, and raised diamond-section broadsword pointed
//     defiantly toward the Warden's roaring maw.
//   - Vault B3 Fortress Architecture: Sunken stepped masonry arch with 14 beveled voussoirs, brass-
//     collared keystone, deep shadowed barrel soffit, chamfered buttress piers with plinths and
//     capitals, arched ceiling vault ribs, forged iron wall sconces with additive low-poly flames,
//     recessed iron overhead portcullis grate casting a cold volumetric light shaft, and bold low-poly
//     flagstone floor quads showcasing authentic affine non-perspective UV texture warping.
//   - Genuine 1997 32-Bit Software GPU Engine: Per-vertex Gouraud lighting (smooth/crease normals),
//     Sutherland-Hodgman near-plane clipping, virtual-grid integer-snapped screen vertices with crisp
//     vertex wobble, affine (non-perspective) UV interpolation over bold low-poly faces, point-sampled
//     4bpp (16-color) CLUT textures, per-vertex depth-cue fog, additive sprite glow & embers, and
//     RGB555 quantization through a 4x4 ordered dither matrix in the canonical 5-color palette
//     (#0B0C14 -> #262B44 -> #5A6988 -> #C28D4C -> #EBE4D8) with #F2BD3F gold accent.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  Xoshiro128,
  drawGroteskTextRgba,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type V3 = [number, number, number];
type C3 = readonly [number, number, number];
type UV = [number, number];

interface Tex4bpp {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
  readonly clut: readonly V3[];
}

interface Tri {
  readonly p: readonly [V3, V3, V3];
  readonly n: readonly [V3, V3, V3];
  readonly uv: readonly [UV, UV, UV];
  readonly tex: Tex4bpp | null;
  /** 0 = Gouraud lit, 1 = emissive / unlit vertex color, 2 = additive transparent pass */
  readonly mode: 0 | 1 | 2;
  /** Optional per-vertex tint/emissive color (0..255 scale for mode 1/2, or multiplier for mode 0) */
  readonly c: readonly [V3, V3, V3] | null;
  /** Two-sided flag for thin cloth, flames, light shafts, and billboards */
  readonly twoSided: boolean;
  /** Material tag for passPeel differentiation (0=stone, 1=brass/dragon, 2=bone, 3=iron/chain, 4=knight, 5=emissive) */
  readonly mat: number;
}

interface PointLight {
  readonly p: V3;
  readonly c: V3;
  readonly r: number;
  readonly wrap: number;
}

// ============================================================================
// 0. CONSTANTS, CANONICAL PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical D17 paletteRamp: ['0b0c14', '262b44', '5a6988', 'c28d4c', 'ebe4d8'] + accent 'f2bd3f'
const COL_VOID: C3 = [0x0b, 0x0c, 0x14];
const COL_SLATE: C3 = [0x26, 0x2b, 0x44];
const COL_STEEL: C3 = [0x5a, 0x69, 0x88];
const COL_BRASS: C3 = [0xc2, 0x8d, 0x4c];
const COL_BONE: C3 = [0xeb, 0xe4, 0xd8];
const COL_GOLD: C3 = [0xf2, 0xbd, 0x3f];

// Classic 1997 32-bit hardware 4x4 ordered dither matrix for RGB555 quantization
const DITHER_4X4_32BIT: readonly number[] = [
  -4, 0, -3, 1,
  2, -2, 3, -1,
  -3, 1, -4, 0,
  3, -1, 2, -2,
];

const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const sqrt = Math.sqrt;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mix3 = (a: C3, b: C3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const mul3 = (a: C3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const add3 = (a: C3, b: C3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: C3, b: C3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: C3, b: C3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: C3, b: C3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len3 = (a: C3): number => sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
const norm3 = (a: C3): V3 => {
  const l = len3(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// Deterministic integer hash & value noise (zero Math.random)
function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise2(x: number, y: number, seed: number): number {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

// ============================================================================
// 1. HANDCRAFTED 4BPP (16-COLOR) CLUT TEXTURES
// ============================================================================
function buildClut16(stops: readonly C3[]): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < 16; i++) {
    const t = (i / 15) * (stops.length - 1);
    const k = min(stops.length - 2, floor(t));
    out.push(mix3(stops[k], stops[k + 1], t - k));
  }
  return out;
}

function makeTex4bpp(w: number, h: number, clut: readonly V3[], fn: (x: number, y: number) => number): Tex4bpp {
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      px[y * w + x] = cl(Math.round(fn(x, y)), 0, 15);
    }
  }
  return { w, h, px, clut };
}

// Canonical 16-entry 4bpp CLUTs strictly anchored to the 5-color palette + #F2BD3F accent
const CLUT_STONE = buildClut16([
  COL_VOID,
  mix3(COL_VOID, COL_SLATE, 0.72),
  COL_SLATE,
  COL_STEEL,
  mix3(COL_STEEL, COL_BONE, 0.62),
]);

const CLUT_ARCH_TRIM = buildClut16([
  COL_VOID,
  COL_SLATE,
  COL_STEEL,
  mix3(COL_STEEL, COL_BRASS, 0.55),
  COL_BRASS,
  mix3(COL_BRASS, COL_BONE, 0.65),
]);

const CLUT_BRASS_SCALE = buildClut16([
  COL_VOID,
  mix3(COL_VOID, COL_BRASS, 0.36),
  mix3(COL_SLATE, COL_BRASS, 0.62),
  COL_BRASS,
  mix3(COL_BRASS, COL_GOLD, 0.65),
  mix3(COL_GOLD, COL_BONE, 0.52),
]);

const CLUT_BRASS_PLATE = buildClut16([
  COL_VOID,
  mix3(COL_SLATE, COL_BRASS, 0.42),
  COL_BRASS,
  COL_GOLD,
  COL_BONE,
]);

const CLUT_BONE = buildClut16([
  COL_VOID,
  mix3(COL_SLATE, COL_BRASS, 0.45),
  mix3(COL_BRASS, COL_BONE, 0.58),
  COL_BONE,
  mix3(COL_BONE, [255, 252, 245], 0.45),
]);

const CLUT_IRON = buildClut16([
  COL_VOID,
  COL_SLATE,
  mix3(COL_SLATE, COL_STEEL, 0.65),
  COL_STEEL,
  mix3(COL_STEEL, COL_BONE, 0.58),
  COL_BONE,
]);

const CLUT_CLOAK = buildClut16([
  COL_VOID,
  mix3(COL_VOID, COL_SLATE, 0.65),
  COL_SLATE,
  mix3(COL_SLATE, COL_STEEL, 0.52),
  COL_STEEL,
  COL_BRASS,
]);

const CLUT_SHIELD = buildClut16([
  COL_VOID,
  COL_SLATE,
  COL_STEEL,
  COL_BRASS,
  COL_GOLD,
  COL_BONE,
]);

// 1. Vault Flagstone Floor (128x128): bold bevelled flagstones with mortar seams & cracks
//    Designed so affine non-perspective UV warp reads crisply across foreground quads.
const TEX_FLAGSTONE = makeTex4bpp(128, 128, CLUT_STONE, (x, y) => {
  const row = y >> 5;
  const xShift = (x + (row & 1) * 16) & 127;
  const lx = xShift & 31;
  const ly = y & 31;
  const tx = xShift >> 5;
  const id = hash2(tx, row, 107);
  // Recessed dark mortar trench
  if (lx <= 1 || ly <= 1) return 0.6 + hash2(x, y, 101) * 1.4;
  // Base mottled chiseled slate
  let v = 5.8 + id * 3.8 + (vnoise2(x / 6, y / 6, 103) - 0.5) * 3.8 + (hash2(x, y, 102) - 0.5) * 1.4;
  // Crisp upper-left highlight bevel & lower-right shadow bevel
  if (lx === 2 || ly === 2) v += 3.6;
  else if (lx === 3 || ly === 3) v += 1.4;
  if (lx === 31 || ly === 31) v -= 3.2;
  else if (lx === 30 || ly === 30) v -= 1.2;
  // Organic slab fracture lines on select stones
  if (id > 0.58) {
    const crack = abs(ly - (lx * (0.45 + (id - 0.58) * 1.6) + 5) + (vnoise2(x / 3.5, y / 3.5, 109) - 0.5) * 5.2);
    if (crack < 0.78) v = 1.2;
    else if (crack < 1.55) v += 1.5;
  }
  return v;
});

// 2. Fortress Wall Masonry (64x64): heavy running-bond stone courses with chisel wear
const TEX_VAULT_BRICK = makeTex4bpp(64, 64, CLUT_STONE, (x, y) => {
  const row = y >> 3;
  const xo = (x + (row & 1) * 8) & 63;
  const lx = xo & 15;
  const ly = y & 7;
  const id = hash2(xo >> 4, row, 211);
  if (lx === 0 || ly === 0) return 0.5 + hash2(x, y, 204) * 1.2;
  let v = 4.2 + id * 4.2 + (vnoise2(x / 4.2, y / 4.2, 205) - 0.5) * 3.0 + (hash2(x, y, 206) - 0.5) * 1.2;
  if (ly === 1) v += 2.6;
  if (lx === 1) v += 1.2;
  if (ly === 7 || lx === 15) v -= 2.2;
  // Subtle damp vertical water stain
  const drip = vnoise2(x / 9, y / 28, 219);
  if (drip > 0.66) v -= (drip - 0.66) * 6.5;
  return id > 0.9 ? v - 2.6 : v;
});

// 3. Dressed Arch Voussoir (64x64): carved ashlar stone with recessed border & brass bolt studs
const TEX_ARCH_VOUSSOIR = makeTex4bpp(64, 64, CLUT_ARCH_TRIM, (x, y) => {
  const ex = min(x, 63 - x);
  const ey = min(y, 63 - y);
  const e = min(ex, ey);
  if (e <= 1) return 0.5;
  if (e === 2 || e === 3) return 8.8;
  // Brass iron-strap inlay channel along sides
  if (ey >= 6 && ey <= 10) {
    const rx = (x - 8) & 15;
    if (rx >= 6 && rx <= 9 && ey >= 7 && ey <= 9) return ey === 7 ? 15 : 11;
    return ey === 6 ? 12.5 : ey === 10 ? 3.0 : 9.8;
  }
  const grain = (vnoise2(x / 5.5, y / 5.5, 307) - 0.5) * 2.8 + (hash2(x, y, 308) - 0.5) * 1.0;
  return 5.4 + grain + (e === 4 ? 1.5 : 0);
});

// 4. Pointed Overlapping Dragon Brass Scales (64x64): diamond shield scales with central keel ridge
const TEX_DRAGON_SCALES = makeTex4bpp(64, 64, CLUT_BRASS_SCALE, (x, y) => {
  let bestRow = -99;
  let bx = 0;
  let by = 0;
  for (let r = (y >> 3) - 2; r <= (y >> 3) + 1; r++) {
    const off = (r & 1) * 6;
    for (let c = -1; c <= 6; c++) {
      let dx = x - (c * 12 + 6 - off);
      dx = (((dx % 64) + 96) % 64) - 32;
      const dy = y - (r * 8 + 2);
      // Pointed kite-shield scale profile
      const ny = dy / 7.5;
      if (ny < -0.55 || ny > 1.08) continue;
      const halfW = ny < 0.25 ? 6.2 : 6.2 * (1 - (ny - 0.25) / 0.92);
      if (abs(dx) <= halfW && r > bestRow) {
        bestRow = r;
        bx = dx / max(1, halfW);
        by = ny;
      }
    }
  }
  if (bestRow === -99) return 1.0;
  const edge = max(abs(bx), by * 0.92);
  if (edge > 0.87) return 1.4; // dark shadowed rim around each scale
  // Raised central keel spine down each brass scale
  const keel = max(0, 1 - abs(bx) * 4.5) * (1 - max(0, by) * 0.45);
  const sheen = (1 - edge * 0.72) * 9.5 + keel * 3.8 + (bx < 0 ? 1.2 : -0.8) - by * 1.5;
  return sheen + (hash2(x, y, 408) - 0.5) * 1.1;
});

// 5. Hammered Brass Warden Armor Plate (64x64): beveled frame, filigree flute, corner rivets
const TEX_BRASS_ARMOR = makeTex4bpp(64, 64, CLUT_BRASS_PLATE, (x, y) => {
  const e = min(x, y, 63 - x, 63 - y);
  if (e <= 1) return 1.0;
  if (e === 2 || e === 3) return 13.5; // crisp beveled brass catch-edge
  if (e === 4 || e === 5) return 3.2; // recessed inner groove
  if (e === 6) return 10.5;
  // Corner & edge raised rivets
  const rx = (x - 8) % 24;
  const ry = (y - 8) % 24;
  if (x >= 7 && y >= 7 && x <= 56 && y <= 56 && rx >= 0 && rx < 5 && ry >= 0 && ry < 5) {
    const dx = rx - 2;
    const dy = ry - 2;
    const d2 = dx * dx + dy * dy;
    if (d2 <= 4.2) return dx + dy < 0 ? 15 : d2 > 2.6 ? 3.5 : 11.5;
  }
  // Brushed directional hammering + recessed center crest band
  const centerBand = abs(x - 32) < 2 || abs(y - 32) < 2 ? -2.2 : abs(x - 32) === 3 ? 2.0 : 0;
  const brush = (vnoise2(x / 10, y / 2.2, 512) - 0.5) * 3.0 + (hash2(x, y, 513) - 0.5) * 1.0;
  return 8.6 + brush + centerBand;
});

// 6. Segmented Ventral Dragon Belly Scutes (32x64): broad horizontal overlapping armored plates
const TEX_VENTRAL_SCUTES = makeTex4bpp(32, 64, CLUT_BRASS_PLATE, (x, y) => {
  const ly = y & 7;
  const row = y >> 3;
  const arch = abs(x - 16) / 16;
  if (ly === 0) return 1.2;
  if (ly === 1) return 3.4;
  let v = 7.4 + (1 - arch * arch) * 3.8 + (ly === 6 ? 2.4 : ly === 7 ? 3.8 : 0);
  v += (hash2(x, row, 601) - 0.5) * 1.2 + (vnoise2(x / 4, y / 2, 602) - 0.5) * 1.8;
  return v;
});

// 7. Ringed Bone Horn & Fang Keratin (32x64): carved circumferential growth bands & flutes
const TEX_BONE_HORN = makeTex4bpp(32, 64, CLUT_BONE, (x, y) => {
  const ringPos = y & 7;
  const bandId = hash2(0, y >> 3, 714);
  const flute = sin((x / 32) * TAU * 4) * 1.4;
  // Darkened bone root near v=0, gleaming ivory toward tip v=1
  const tipGrad = (y / 63) * 3.4;
  if (ringPos === 0) return 2.8 + tipGrad * 0.6;
  if (ringPos === 1) return 5.4 + tipGrad * 0.8;
  if (ringPos === 2) return 12.2 + tipGrad * 0.7 + flute * 0.5;
  return 8.4 + bandId * 2.4 + tipGrad + flute + (hash2(x, y, 715) - 0.5) * 1.3;
});

// 8. Forged Iron (32x32): hammered cold steel for heavy tensioned chains, grate & knight plate
const TEX_FORGED_IRON = makeTex4bpp(32, 32, CLUT_IRON, (x, y) => {
  const e = min(x, y, 31 - x, 31 - y);
  if (e === 0) return 1.2;
  if (e === 1) return 12.4;
  const pit = vnoise2(x / 3.2, y / 3.2, 811);
  const sheen = (1 - abs(x - 12) / 20) * 3.6;
  return 6.6 + sheen + (pit - 0.5) * 4.4 + (hash2(x, y, 812) - 0.5) * 1.2;
});

// 9. Knight's Draped Wool Cloak (32x32): deep slate vertical folds with woven brass hem trim
const TEX_KNIGHT_CLOAK = makeTex4bpp(32, 32, CLUT_CLOAK, (x, y) => {
  // Woven brass border near bottom hem (y >= 26)
  if (y === 27 || y === 29) return 14.5;
  if (y === 28) return (x & 3) < 2 ? 15 : 8;
  const fold = sin((x / 32) * TAU * 3) * 3.6 + cos((x / 32) * TAU * 6) * 1.1;
  const weave = ((x ^ y) & 1) * 0.65;
  return 6.4 + fold + weave + (hash2(x, y, 901) - 0.5) * 0.9;
});

// 10. Knight's Heraldic Heater Shield (32x32): steel field, brass border, embossed vault cross
const TEX_SHIELD_HERALDRY = makeTex4bpp(32, 32, CLUT_SHIELD, (x, y) => {
  const e = min(x, y, 31 - x, 31 - y);
  if (e === 0) return 1.0;
  if (e <= 2) return 12.2; // riveted brass border
  if (e === 3) return 2.2;
  // Embossed central heraldic cross & brass boss
  const cx = abs(x - 16);
  const cy = abs(y - 14);
  if (cx * cx + cy * cy <= 10) return cx + cy < 2 ? 15 : 12.5;
  if (cx <= 2 || cy <= 2) return cx === 0 || cy === 0 ? 13.8 : 10.6;
  return 4.4 + (vnoise2(x / 4, y / 4, 955) - 0.5) * 2.2;
});

// ============================================================================
// 2. 3D GEOMETRY & MESH BUILDERS (SMOOTH/CREASE NORMALS + OUTWARD WINDING)
// ============================================================================
type XF = (p: V3) => V3;
type NXF = (n: V3) => V3;

interface TransformPair {
  readonly p: XF;
  readonly n: NXF;
}

function makeTransform(o: V3, scale: number, yaw = 0, pitch = 0, roll = 0): TransformPair {
  const cy = cos(yaw);
  const sy = sin(yaw);
  const cp = cos(pitch);
  const sp = sin(pitch);
  const cr = cos(roll);
  const sr = sin(roll);
  const rot = ([x, y, z]: V3): V3 => {
    const x1 = x * cr - y * sr;
    const y1 = x * sr + y * cr;
    const y2 = y1 * cp - z * sp;
    const z2 = y1 * sp + z * cp;
    return [x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy];
  };
  return {
    p: (v: V3): V3 => {
      const r = rot(v);
      return [o[0] + r[0] * scale, o[1] + r[1] * scale, o[2] + r[2] * scale];
    },
    n: (v: V3): V3 => norm3(rot(v)),
  };
}

function makeBasis(o: V3, X: V3, Y: V3, Z: V3): TransformPair {
  return {
    p: (v: V3): V3 => [
      o[0] + X[0] * v[0] + Y[0] * v[1] + Z[0] * v[2],
      o[1] + X[1] * v[0] + Y[1] * v[1] + Z[1] * v[2],
      o[2] + X[2] * v[0] + Y[2] * v[1] + Z[2] * v[2],
    ],
    n: (v: V3): V3 => norm3([
      X[0] * v[0] + Y[0] * v[1] + Z[0] * v[2],
      X[1] * v[0] + Y[1] * v[1] + Z[1] * v[2],
      X[2] * v[0] + Y[2] * v[1] + Z[2] * v[2],
    ]),
  };
}

function composeTransform(outer: TransformPair, inner: TransformPair): TransformPair {
  return {
    p: (v: V3): V3 => outer.p(inner.p(v)),
    n: (v: V3): V3 => outer.n(inner.n(v)),
  };
}

interface SceneBuilder {
  tris: Tri[];
  lights: PointLight[];
  camR: V3;
  camU: V3;
}

function pushTri(
  sb: SceneBuilder,
  a: V3,
  b: V3,
  c: V3,
  ua: UV,
  ub: UV,
  uc: UV,
  tex: Tex4bpp | null,
  mat: number,
  mode: 0 | 1 | 2 = 0,
  col: readonly [V3, V3, V3] | null = null,
  normals: readonly [V3, V3, V3] | null = null,
  twoSided = false,
): void {
  let n0: V3;
  let n1: V3;
  let n2: V3;
  if (normals) {
    [n0, n1, n2] = normals;
  } else {
    const fn = norm3(cross3(sub3(b, a), sub3(c, a)));
    n0 = fn;
    n1 = fn;
    n2 = fn;
  }
  sb.tris.push({
    p: [a, b, c],
    n: [n0, n1, n2],
    uv: [ua, ub, uc],
    tex,
    mode,
    c: col,
    twoSided,
    mat,
  });
}

function pushQuad(
  sb: SceneBuilder,
  a: V3,
  b: V3,
  c: V3,
  d: V3,
  tex: Tex4bpp | null,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  mat: number,
  mode: 0 | 1 | 2 = 0,
  col: readonly [V3, V3, V3, V3] | null = null,
  normals: readonly [V3, V3, V3, V3] | null = null,
  twoSided = false,
): void {
  pushTri(
    sb,
    a,
    b,
    c,
    [u0, v0],
    [u1, v0],
    [u1, v1],
    tex,
    mat,
    mode,
    col ? [col[0], col[1], col[2]] : null,
    normals ? [normals[0], normals[1], normals[2]] : null,
    twoSided,
  );
  pushTri(
    sb,
    a,
    c,
    d,
    [u0, v0],
    [u1, v1],
    [u0, v1],
    tex,
    mat,
    mode,
    col ? [col[0], col[2], col[3]] : null,
    normals ? [normals[0], normals[2], normals[3]] : null,
    twoSided,
  );
}

// Oriented box with strictly outward-facing normals & winding
function pushBox(
  sb: SceneBuilder,
  T: TransformPair,
  c: V3,
  h: V3,
  tex: Tex4bpp | null,
  us: number,
  mat: number,
  mode: 0 | 1 | 2 = 0,
  col: readonly [V3, V3, V3, V3] | null = null,
): void {
  const v = (sx: number, sy: number, sz: number): V3 =>
    T.p([c[0] + sx * h[0], c[1] + sy * h[1], c[2] + sz * h[2]]);
  const P = [
    v(-1, -1, -1), // 0
    v(1, -1, -1),  // 1
    v(1, 1, -1),   // 2
    v(-1, 1, -1),  // 3
    v(-1, -1, 1),  // 4
    v(1, -1, 1),   // 5
    v(1, 1, 1),    // 6
    v(-1, 1, 1),   // 7
  ];
  // Winding ordered so cross(b-a, c-a) points OUTWARD on every face
  const faces: readonly [number, number, number, number, number, number][] = [
    [0, 3, 2, 1, h[0], h[1]], // -Z front
    [5, 6, 7, 4, h[0], h[1]], // +Z back
    [4, 7, 3, 0, h[2], h[1]], // -X left
    [1, 2, 6, 5, h[2], h[1]], // +X right
    [3, 7, 6, 2, h[0], h[2]], // +Y top
    [4, 0, 1, 5, h[0], h[2]], // -Y bottom
  ];
  for (const f of faces) {
    pushQuad(
      sb,
      P[f[0]],
      P[f[1]],
      P[f[2]],
      P[f[3]],
      tex,
      0,
      0,
      f[4] * 2 * us,
      f[5] * 2 * us,
      mat,
      mode,
      col,
      null,
      false,
    );
  }
}

// Tapered 8-vertex trapezoidal prism (for sculpted pauldrons, helm wedges, brow ridges, blade tapers)
function pushFrustumBox(
  sb: SceneBuilder,
  T: TransformPair,
  y0: number,
  y1: number,
  hx0: number,
  hz0: number,
  hx1: number,
  hz1: number,
  tex: Tex4bpp | null,
  us: number,
  mat: number,
  ox1 = 0,
  oz1 = 0,
): void {
  const P: V3[] = [
    T.p([-hx0, y0, -hz0]),
    T.p([hx0, y0, -hz0]),
    T.p([hx1 + ox1, y1, -hz1 + oz1]),
    T.p([-hx1 + ox1, y1, -hz1 + oz1]),
    T.p([-hx0, y0, hz0]),
    T.p([hx0, y0, hz0]),
    T.p([hx1 + ox1, y1, hz1 + oz1]),
    T.p([-hx1 + ox1, y1, hz1 + oz1]),
  ];
  const h = abs(y1 - y0) * 0.5;
  const wx = (hx0 + hx1) * 0.5;
  const wz = (hz0 + hz1) * 0.5;
  const faces: readonly [number, number, number, number, number, number][] = [
    [0, 3, 2, 1, wx, h],
    [5, 6, 7, 4, wx, h],
    [4, 7, 3, 0, wz, h],
    [1, 2, 6, 5, wz, h],
    [3, 7, 6, 2, wx, wz],
    [4, 0, 1, 5, wx, wz],
  ];
  for (const f of faces) {
    pushQuad(sb, P[f[0]], P[f[1]], P[f[2]], P[f[3]], tex, 0, 0, f[4] * 2 * us, f[5] * 2 * us, mat);
  }
}

// Chamfered octagonal column along Y (for vaulted fortress pillars)
function pushOctaColumn(
  sb: SceneBuilder,
  T: TransformPair,
  y0: number,
  y1: number,
  r0: number,
  r1: number,
  tex: Tex4bpp,
  us: number,
  vs: number,
  mat: number,
  sides = 8,
): void {
  const ring0: V3[] = [];
  const ring1: V3[] = [];
  for (let k = 0; k < sides; k++) {
    const a = ((k + 0.5) / sides) * TAU;
    ring0.push(T.p([cos(a) * r0, y0, sin(a) * r0]));
    ring1.push(T.p([cos(a) * r1, y1, sin(a) * r1]));
  }
  for (let k = 0; k < sides; k++) {
    const kn = (k + 1) % sides;
    pushQuad(
      sb,
      ring0[k],
      ring1[k],
      ring1[kn],
      ring0[kn],
      tex,
      (k / sides) * us,
      0,
      ((k + 1) / sides) * us,
      vs,
      mat,
    );
  }
  // Top & bottom caps
  const cTop = T.p([0, y1, 0]);
  const cBot = T.p([0, y0, 0]);
  for (let k = 0; k < sides; k++) {
    const kn = (k + 1) % sides;
    pushTri(sb, cTop, ring1[kn], ring1[k], [0.5, 0.5], [1, 0], [0, 0], tex, mat);
    pushTri(sb, cBot, ring0[k], ring0[kn], [0.5, 0.5], [0, 0], [1, 0], tex, mat);
  }
}

// Sculpted loft with smooth-crease per-vertex Gouraud normals
// Station: [z, halfWidth, topHeight, bottomDepth, yCenter, archBias]
type LoftStation = readonly [number, number, number, number, number];

// 12-point anatomical reptilian cross-section (flat dorsal bridge, sharp brow/cheek ridges, tapered jaw/ventral keel)
const SKULL_RING: readonly [number, number][] = [
  [0.00, 1.00],  // 0: dorsal ridge crest
  [0.44, 0.94],  // 1: upper-right brow shelf
  [0.86, 0.62],  // 2: right temple / brow bevel
  [1.00, 0.14],  // 3: right cheek ridge
  [0.88, -0.38], // 4: right jaw edge
  [0.54, -0.84], // 5: right lower mandible / ventral edge
  [0.00, -1.00], // 6: ventral midline
  [-0.54, -0.84],// 7: left lower mandible / ventral edge
  [-0.88, -0.38],// 8: left jaw edge
  [-1.00, 0.14], // 9: left cheek ridge
  [-0.86, 0.62], // 10: left temple / brow bevel
  [-0.44, 0.94], // 11: upper-left brow shelf
];

function evalRingPoint(st: LoftStation, k: number, grow = 1): V3 {
  const [rx, ry] = SKULL_RING[((k % SKULL_RING.length) + SKULL_RING.length) % SKULL_RING.length];
  return [
    rx * st[1] * grow,
    st[4] + ry * (ry >= 0 ? st[2] : st[3]) * grow,
    st[0],
  ];
}

function evalStationAt(sts: readonly LoftStation[], z: number): LoftStation {
  for (let i = 0; i + 1 < sts.length; i++) {
    if (z <= sts[i + 1][0]) {
      const t = cl01((z - sts[i][0]) / (sts[i + 1][0] - sts[i][0]));
      return [
        mix(sts[i][0], sts[i + 1][0], t),
        mix(sts[i][1], sts[i + 1][1], t),
        mix(sts[i][2], sts[i + 1][2], t),
        mix(sts[i][3], sts[i + 1][3], t),
        mix(sts[i][4], sts[i + 1][4], t),
      ];
    }
  }
  return sts[sts.length - 1];
}

function pushSculptLoft(
  sb: SceneBuilder,
  T: TransformPair,
  sts: readonly LoftStation[],
  tex: Tex4bpp,
  us: number,
  vs: number,
  mat: number,
  subsetIndices: readonly number[] | null = null,
  grow = 1,
  capFront = true,
  capBack = false,
  smoothNormals = true,
  ventralTex: Tex4bpp | null = null,
): void {
  const ks = subsetIndices ?? [...Array.from({ length: SKULL_RING.length }, (_, i) => i), 0];
  const rows = sts.length;
  const cols = ks.length;
  const pts: V3[][] = [];
  const nrms: V3[][] = [];

  for (let i = 0; i < rows; i++) {
    const rowP: V3[] = [];
    const rowN: V3[] = [];
    for (let j = 0; j < cols; j++) {
      const lp = evalRingPoint(sts[i], ks[j], grow);
      rowP.push(T.p(lp));
      const [rx, ry] = SKULL_RING[((ks[j] % SKULL_RING.length) + SKULL_RING.length) % SKULL_RING.length];
      // Approximate outward radial normal blended with longitudinal slope
      const prevI = max(0, i - 1);
      const nextI = min(rows - 1, i + 1);
      const pPrev = evalRingPoint(sts[prevI], ks[j], grow);
      const pNext = evalRingPoint(sts[nextI], ks[j], grow);
      const dz = pNext[2] - pPrev[2] || 1;
      const dy = pNext[1] - pPrev[1];
      const rad = norm3([rx / max(0.08, sts[i][1]), ry / max(0.08, ry >= 0 ? sts[i][2] : sts[i][3]), -dy / dz * 0.35]);
      rowN.push(T.n(rad));
    }
    pts.push(rowP);
    nrms.push(rowN);
  }

  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j + 1 < cols; j++) {
      const kIdx = ks[j] % SKULL_RING.length;
      const isVentral = ventralTex !== null && (kIdx === 4 || kIdx === 5 || kIdx === 6 || kIdx === 7);
      const useTex = isVentral ? ventralTex : tex;
      const p00 = pts[i][j];
      const p01 = pts[i][j + 1];
      const p11 = pts[i + 1][j + 1];
      const p10 = pts[i + 1][j];
      // Winding: outward facing as z increases (ring goes clockwise in XY looking +Z)
      const quadN: readonly [V3, V3, V3, V3] | null = smoothNormals
        ? [nrms[i][j], nrms[i + 1][j], nrms[i + 1][j + 1], nrms[i][j + 1]]
        : null;
      pushQuad(
        sb,
        p00,
        p10,
        p11,
        p01,
        useTex,
        (j / (cols - 1)) * us,
        i * vs,
        ((j + 1) / (cols - 1)) * us,
        (i + 1) * vs,
        mat,
        0,
        null,
        quadN,
        subsetIndices !== null, // armor shells visible at edges
      );
    }
  }

  if (capFront && !subsetIndices) {
    const tip = T.p([0, sts[0][4] + 0.03, sts[0][0] - 0.14]);
    const tipN = T.n([0, 0.12, -1]);
    for (let j = 0; j < SKULL_RING.length; j++) {
      const jn = (j + 1) % SKULL_RING.length;
      pushTri(
        sb,
        tip,
        pts[0][j],
        pts[0][jn],
        [0.5, 0.0],
        [j / SKULL_RING.length, 0.35],
        [(j + 1) / SKULL_RING.length, 0.35],
        tex,
        mat,
        0,
        null,
        smoothNormals ? [tipN, nrms[0][j], nrms[0][jn]] : null,
      );
    }
  }

  if (capBack && !subsetIndices) {
    const last = rows - 1;
    const backC = T.p([0, sts[last][4], sts[last][0] + 0.08]);
    const backN = T.n([0, 0, 1]);
    for (let j = 0; j < SKULL_RING.length; j++) {
      const jn = (j + 1) % SKULL_RING.length;
      pushTri(
        sb,
        backC,
        pts[last][jn],
        pts[last][j],
        [0.5, 1.0],
        [(j + 1) / SKULL_RING.length, 0.8],
        [j / SKULL_RING.length, 0.8],
        tex,
        mat,
        0,
        null,
        smoothNormals ? [backN, nrms[last][jn], nrms[last][j]] : null,
      );
    }
  }
}

// Curved swept tube with smooth parallel-transport frame & consistent outward winding (horns, fangs, plumes, spikes)
function pushSweptTube(
  sb: SceneBuilder,
  T: TransformPair,
  path: readonly V3[],
  rad: readonly number[],
  sides: number,
  tex: Tex4bpp | null,
  mat: number,
  mode: 0 | 1 | 2 = 0,
  col: readonly [V3, V3, V3, V3] | null = null,
  smooth = true,
  uvScaleV = 1,
): void {
  const nPts = path.length;
  const rings: V3[][] = [];
  const rnrms: V3[][] = [];

  // Parallel-transport initial frame
  let t0 = norm3(sub3(path[1], path[0]));
  let ref: V3 = abs(t0[1]) < 0.88 ? [0, 1, 0] : [1, 0, 0];
  let a = norm3(cross3(t0, ref));
  let b = cross3(t0, a);

  for (let i = 0; i < nPts; i++) {
    const ti = norm3(sub3(path[min(i + 1, nPts - 1)], path[max(i - 1, 0)]));
    if (i > 0) {
      // Project previous frame orthogonal to new tangent
      const proj = dot3(a, ti);
      const aCand = sub3(a, mul3(ti, proj));
      a = len3(aCand) > 1e-4 ? norm3(aCand) : norm3(cross3(ti, abs(ti[1]) < 0.88 ? [0, 1, 0] : [1, 0, 0]));
      b = cross3(ti, a);
    }
    const rP: V3[] = [];
    const rN: V3[] = [];
    for (let k = 0; k < sides; k++) {
      const th = (k / sides) * TAU + 0.35;
      const dir = add3(mul3(a, cos(th)), mul3(b, sin(th)));
      rP.push(T.p(add3(path[i], mul3(dir, rad[i]))));
      rN.push(T.n(dir));
    }
    rings.push(rP);
    rnrms.push(rN);
  }

  for (let i = 0; i + 1 < nPts; i++) {
    const v0 = (i / (nPts - 1)) * uvScaleV;
    const v1 = ((i + 1) / (nPts - 1)) * uvScaleV;
    for (let k = 0; k < sides; k++) {
      const kn = (k + 1) % sides;
      const quadN: readonly [V3, V3, V3, V3] | null = smooth
        ? [rnrms[i][k], rnrms[i][kn], rnrms[i + 1][kn], rnrms[i + 1][k]]
        : null;
      pushQuad(
        sb,
        rings[i][k],
        rings[i][kn],
        rings[i + 1][kn],
        rings[i + 1][k],
        tex,
        k / sides,
        v0,
        (k + 1) / sides,
        v1,
        mat,
        mode,
        col,
        quadN,
      );
    }
  }
}

// True 3D faceted oval forged-iron chain link (interlocking stadium ring!)
function pushChainLink(
  sb: SceneBuilder,
  center: V3,
  dir: V3,
  planeU: V3,
  planeV: V3,
  halfLen: number,
  halfWid: number,
  wireR: number,
): void {
  const T = makeBasis(center, dir, planeU, planeV);
  // 8-segment stadium loop in local XY plane (dir=X, planeU=Y, planeV=Z thickness)
  const loopPts: [number, number][] = [
    [-halfLen, 0],
    [-halfLen * 0.68, halfWid],
    [halfLen * 0.68, halfWid],
    [halfLen, 0],
    [halfLen * 0.68, -halfWid],
    [-halfLen * 0.68, -halfWid],
  ];
  const segs = loopPts.length;
  for (let i = 0; i < segs; i++) {
    const [x0, y0] = loopPts[i];
    const [x1, y1] = loopPts[(i + 1) % segs];
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const segLen = sqrt(dx * dx + dy * dy);
    if (segLen < 1e-4) continue;
    const lx = dx / segLen;
    const ly = dy / segLen;
    // Local frame along bar segment
    const barX = norm3(add3(mul3(dir, lx), mul3(planeU, ly)));
    const barY = norm3(add3(mul3(dir, -ly), mul3(planeU, lx)));
    const barT = makeBasis(T.p([mx, my, 0]), barX, barY, planeV);
    pushBox(sb, barT, [0, 0, 0], [segLen * 0.56, wireR, wireR * 0.92], TEX_FORGED_IRON, 2.2, 3);
  }
}

// Additive billboard glow sprite (8-triangle fan)
function pushGlow(sb: SceneBuilder, p: V3, radius: number, color: V3): void {
  for (let k = 0; k < 8; k++) {
    const a0 = (k / 8) * TAU;
    const a1 = ((k + 1) / 8) * TAU;
    const q0 = add3(p, add3(mul3(sb.camR, cos(a0) * radius), mul3(sb.camU, sin(a0) * radius)));
    const q1 = add3(p, add3(mul3(sb.camR, cos(a1) * radius), mul3(sb.camU, sin(a1) * radius)));
    pushTri(sb, p, q0, q1, [0, 0], [0, 0], [0, 0], null, 5, 2, [color, [0, 0, 0], [0, 0, 0]], null, true);
  }
}

// Forged iron wall torch sconce with additive diamond flame
function pushWallTorch(sb: SceneBuilder, x: number, y: number, z: number, wallSide: number, fireBoost: number): void {
  const T = makeTransform([x, y, z], 1);
  // Wall bracket plate + forged iron arm + flared iron brazier cup
  pushBox(sb, T, [wallSide * 0.28, -0.18, 0], [0.06, 0.34, 0.16], TEX_FORGED_IRON, 2.0, 3);
  pushBox(sb, T, [wallSide * 0.14, -0.22, 0], [0.18, 0.05, 0.06], TEX_FORGED_IRON, 2.0, 3);
  pushFrustumBox(sb, T, -0.24, 0.18, 0.08, 0.08, 0.18, 0.18, TEX_FORGED_IRON, 2.4, 3);
  pushBox(sb, T, [0, 0.19, 0], [0.21, 0.04, 0.21], TEX_BRASS_ARMOR, 1.5, 1);

  // Crisp low-poly crossed flame planes (additive)
  const base: V3 = [x, y + 0.20, z];
  const flameH = 0.72 * fireBoost;
  for (const [dx, dz] of [[0.20, 0], [0, 0.20]] as const) {
    const L: V3 = [x - dx, y + 0.44, z - dz];
    const R: V3 = [x + dx, y + 0.44, z + dz];
    const top: V3 = [x + dz * 0.32, y + 0.24 + flameH, z + dx * 0.25];
    pushTri(sb, base, L, R, [0, 0], [0, 0], [0, 0], null, 5, 2, [mul3(COL_BONE, 0.95), mul3(COL_GOLD, 0.9), mul3(COL_GOLD, 0.9)], null, true);
    pushTri(sb, L, R, top, [0, 0], [0, 0], [0, 0], null, 5, 2, [mul3(COL_GOLD, 0.85), mul3(COL_GOLD, 0.85), mul3(COL_BRASS, 0.12)], null, true);
  }
  pushGlow(sb, [x, y + 0.52, z], 1.15 * fireBoost, mul3(COL_GOLD, 0.32 * fireBoost));
  sb.lights.push({
    p: [x - wallSide * 0.45, y + 0.55, z],
    c: [1.55 * fireBoost, 0.98 * fireBoost, 0.42 * fireBoost],
    r: 6.4,
    wrap: 0.2,
  });
}

// ============================================================================
// 3. SCENE CONSTRUCTION: "THE CHAINED WARDEN OF VAULT B3"
// ============================================================================
function buildVaultB3Scene(
  sb: SceneBuilder,
  audioSub: number,
  audioBody: number,
  audioTransient: number,
): void {
  sb.tris.length = 0;
  sb.lights.length = 0;
  const rng = new Xoshiro128(0xd17014);

  const fireBoost = 1 + 0.22 * audioTransient + 0.1 * audioBody;
  const jawOpen = -0.58 - 0.14 * audioBody;

  // --------------------------------------------------------------------------
  // A. VAULT B3 FLOOR (Bold 2x2 quads -> signature affine UV warp on grout!)
  // --------------------------------------------------------------------------
  for (let z = -3; z < 15; z += 2) {
    for (let x = -6; x < 6; x += 2) {
      pushQuad(
        sb,
        [x, 0, z],
        [x, 0, z + 2],
        [x + 2, 0, z + 2],
        [x + 2, 0, z],
        TEX_FLAGSTONE,
        x / 4,
        z / 4,
        (x + 2) / 4,
        (z + 2) / 4,
        0,
      );
    }
  }
  // Raised perimeter stone kerbs along left & right walls
  for (const s of [-1, 1] as const) {
    for (let z = -2; z < 14; z += 4) {
      pushBox(sb, makeTransform([s * 4.9, 0, z + 2], 1), [0, 0.16, 0], [0.55, 0.16, 2.0], TEX_VAULT_BRICK, 0.45, 0);
    }
  }

  // --------------------------------------------------------------------------
  // B. VAULT WALLS, CHAMFERED BUTTRESS PIERS, ARCHED RIBS & OVERHEAD GRATE
  // --------------------------------------------------------------------------
  const CEIL_Y = 7.65;
  for (let z = -3; z < 14; z += 2.25) {
    for (let y = 0; y < CEIL_Y; y += 2.55) {
      // Left wall (x = -5.35, normal faces +X into chamber)
      pushQuad(
        sb,
        [-5.35, y, z],
        [-5.35, y + 2.55, z],
        [-5.35, y + 2.55, z + 2.25],
        [-5.35, y, z + 2.25],
        TEX_VAULT_BRICK,
        z / 2.25,
        y / 2.2,
        z / 2.25 + 1,
        y / 2.2 + 1.15,
        0,
      );
      // Right wall (x = +5.35, normal faces -X into chamber)
      pushQuad(
        sb,
        [5.35, y, z + 2.25],
        [5.35, y + 2.55, z + 2.25],
        [5.35, y + 2.55, z],
        [5.35, y, z],
        TEX_VAULT_BRICK,
        z / 2.25,
        y / 2.2,
        z / 2.25 + 1,
        y / 2.2 + 1.15,
        0,
      );
    }
  }

  // Vaulted ceiling panels (skipping the grate aperture directly above the knight: gx=1.52, gz=5.45)
  const gx = 1.52;
  const gz = 5.45;
  const gHalf = 0.72;
  for (let z = -3; z < 13; z += 2.25) {
    for (let x = -5.5; x < 5.5; x += 2.2) {
      const cxCell = x + 1.1;
      const czCell = z + 1.125;
      if (abs(cxCell - gx) < 1.18 && abs(czCell - gz) < 1.18) continue;
      // Ceiling normal faces -Y downward into chamber
      pushQuad(
        sb,
        [x, CEIL_Y, z],
        [x + 2.2, CEIL_Y, z],
        [x + 2.2, CEIL_Y, z + 2.25],
        [x, CEIL_Y, z + 2.25],
        TEX_VAULT_BRICK,
        x * 0.5,
        z * 0.5,
        (x + 2.2) * 0.5,
        (z + 2.25) * 0.5,
        0,
      );
    }
  }

  // Heavy chamfered octagonal buttress pillars + stepped bases + capitals + arched vault ribs
  for (const pz of [1.4, 6.4, 10.6]) {
    for (const s of [-1, 1] as const) {
      const px = s * 4.65;
      const PT = makeTransform([px, 0, pz], 1);
      // Two-tier stepped stone & brass-rimmed plinth
      pushBox(sb, PT, [0, 0.22, 0], [0.84, 0.22, 0.84], TEX_VAULT_BRICK, 0.5, 0);
      pushBox(sb, PT, [0, 0.50, 0], [0.70, 0.08, 0.70], TEX_ARCH_VOUSSOIR, 0.65, 1);
      // Chamfered octagonal shaft
      pushOctaColumn(sb, PT, 0.58, CEIL_Y - 0.85, 0.56, 0.52, TEX_VAULT_BRICK, 2.4, 4.0, 0, 8);
      // Forged iron masonry band mid-column
      pushOctaColumn(sb, PT, 3.45, 3.72, 0.58, 0.58, TEX_FORGED_IRON, 3.0, 0.5, 3, 8);
      // Flared capital corbel
      pushFrustumBox(sb, PT, CEIL_Y - 0.85, CEIL_Y - 0.15, 0.54, 0.54, 0.82, 0.74, TEX_ARCH_VOUSSOIR, 0.6, 0);
    }
    // Transverse overhead stone vault ribs at front (z=1.4) and back (z=10.6); leave z=6.4 open so the sunken arch & grate read cleanly!
    if (pz !== 6.4) {
      const ribSegs = 6;
      for (let k = 0; k < ribSegs; k++) {
        const t0 = k / ribSegs;
        const t1 = (k + 1) / ribSegs;
        const x0 = mix(-4.6, 4.6, t0);
        const x1 = mix(-4.6, 4.6, t1);
        const y0 = CEIL_Y - 0.36 + sin(t0 * PI) * 0.36;
        const y1 = CEIL_Y - 0.36 + sin(t1 * PI) * 0.36;
        const mid: V3 = [(x0 + x1) * 0.5, (y0 + y1) * 0.5, pz];
        const segD = norm3([x1 - x0, y1 - y0, 0]);
        const segU = norm3([-segD[1], segD[0], 0]);
        const segL = sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2);
        pushBox(sb, makeBasis(mid, segD, segU, [0, 0, 1]), [0, 0, 0], [segL * 0.54, 0.26, 0.26], TEX_VAULT_BRICK, 0.5, 0);
      }
    }
  }

  // Flanking forged-iron wall sconces (restrained warm accent on mid pillars at z=6.4)
  pushWallTorch(sb, -3.86, 3.25, 6.4, -1, fireBoost * 0.90);
  pushWallTorch(sb, 3.86, 3.25, 6.4, 1, fireBoost * 0.84);

  // --------------------------------------------------------------------------
  // C. SUNKEN VAULT B3 ARCHWAY (z = 11.4): 14 beveled voussoirs + abyssal soffit
  // --------------------------------------------------------------------------
  const ARCH_R = 2.92;
  const ARCH_Y = 2.75;
  const ARCH_Z = 11.4;
  const ARCH_CX = -0.35; // centered behind the Warden

  // Dark inner abyssal back-vault cylinder & deep rear plane (creates clean negative space behind dragon!)
  for (let k = 0; k < 14; k++) {
    const a0 = (k / 14) * PI;
    const a1 = ((k + 1) / 14) * PI;
    const pArch = (a: number, r: number, z: number): V3 => [ARCH_CX + cos(a) * r, ARCH_Y + sin(a) * r, z];

    // Spandrel masonry above the arch ring (normal faces -Z toward camera)
    pushQuad(
      sb,
      pArch(a0, ARCH_R + 0.72, ARCH_Z),
      pArch(a0, 9.2, ARCH_Z),
      pArch(a1, 9.2, ARCH_Z),
      pArch(a1, ARCH_R + 0.72, ARCH_Z),
      TEX_VAULT_BRICK,
      k * 0.65,
      0,
      (k + 1) * 0.65,
      2.6,
      0,
    );

    // Individual protruding beveled 3D stone voussoir wedge (right-handed basis: vRad x vTan = +Z!)
    const aMid = (a0 + a1) * 0.5;
    const vRad = norm3([cos(aMid), sin(aMid), 0]);
    const vTan: V3 = [-vRad[1], vRad[0], 0];
    const rMid = ARCH_R + 0.36;
    const arcW = (PI / 14) * rMid * 0.48;
    const vPos: V3 = [ARCH_CX + vRad[0] * rMid, ARCH_Y + vRad[1] * rMid, ARCH_Z - 0.32];
    const isKeystone = k === 6 || k === 7;
    pushBox(
      sb,
      makeBasis(vPos, vRad, vTan, [0, 0, 1]),
      [isKeystone ? 0.08 : 0, 0, isKeystone ? -0.12 : 0],
      [isKeystone ? 0.46 : 0.36, arcW, isKeystone ? 0.42 : 0.34],
      TEX_ARCH_VOUSSOIR,
      0.85,
      isKeystone ? 1 : 0,
    );

    // Recessed inner arch soffit tunnel extending into deep darkness (inward normal)
    pushQuad(
      sb,
      pArch(a0, ARCH_R, ARCH_Z - 0.15),
      pArch(a1, ARCH_R, ARCH_Z - 0.15),
      pArch(a1, ARCH_R, ARCH_Z + 5.0),
      pArch(a0, ARCH_R, ARCH_Z + 5.0),
      TEX_VAULT_BRICK,
      0,
      0,
      0.55,
      1.8,
      0,
    );
  }

  // Massive decorative brass-and-iron Vault B3 central keystone crest
  pushBox(sb, makeTransform([ARCH_CX, ARCH_Y + ARCH_R + 0.44, ARCH_Z - 0.68], 1), [0, 0, 0], [0.42, 0.52, 0.24], TEX_BRASS_ARMOR, 1.1, 1);
  pushBox(sb, makeTransform([ARCH_CX, ARCH_Y + ARCH_R + 0.44, ARCH_Z - 0.88], 1), [0, 0, 0], [0.22, 0.26, 0.08], TEX_FORGED_IRON, 1.4, 3);

  // Arch jamb piers & lower back wall flanks (normals facing -Z toward camera)
  for (const s of [-1, 1] as const) {
    const jx = ARCH_CX + s * (ARCH_R + 0.36);
    pushBox(sb, makeTransform([jx, 0, ARCH_Z - 0.32], 1), [0, ARCH_Y * 0.5, 0], [0.44, ARCH_Y * 0.5, 0.44], TEX_ARCH_VOUSSOIR, 0.55, 0);
    pushBox(sb, makeTransform([jx, ARCH_Y, ARCH_Z - 0.36], 1), [0, 0, 0], [0.56, 0.16, 0.54], TEX_BRASS_ARMOR, 0.9, 1);
    const xInner = ARCH_CX + s * (ARCH_R + 0.70);
    const xOuter = s * 6.8;
    if (s > 0) {
      pushQuad(sb, [xInner, 0, ARCH_Z], [xOuter, 0, ARCH_Z], [xOuter, ARCH_Y, ARCH_Z], [xInner, ARCH_Y, ARCH_Z], TEX_VAULT_BRICK, 0, 0, 1.6, 1.6, 0);
    } else {
      pushQuad(sb, [xOuter, 0, ARCH_Z], [xInner, 0, ARCH_Z], [xInner, ARCH_Y, ARCH_Z], [xOuter, ARCH_Y, ARCH_Z], TEX_VAULT_BRICK, 0, 0, 1.6, 1.6, 0);
    }
    // Deep recessed tunnel side walls (inward facing)
    const tx = ARCH_CX + s * ARCH_R;
    if (s > 0) {
      pushQuad(sb, [tx, 0, ARCH_Z - 0.15], [tx, ARCH_Y, ARCH_Z - 0.15], [tx, ARCH_Y, ARCH_Z + 5.0], [tx, 0, ARCH_Z + 5.0], TEX_VAULT_BRICK, 0, 0, 2, 1.5, 0);
    } else {
      pushQuad(sb, [tx, 0, ARCH_Z + 5.0], [tx, ARCH_Y, ARCH_Z + 5.0], [tx, ARCH_Y, ARCH_Z - 0.15], [tx, 0, ARCH_Z - 0.15], TEX_VAULT_BRICK, 0, 0, 2, 1.5, 0);
    }
  }
  // Abyssal void backplate deep inside the arch (pure #0B0C14 shadow, facing -Z)
  pushQuad(
    sb,
    [ARCH_CX - ARCH_R - 0.5, 0, ARCH_Z + 4.8],
    [ARCH_CX + ARCH_R + 0.5, 0, ARCH_Z + 4.8],
    [ARCH_CX + ARCH_R + 0.5, ARCH_Y + ARCH_R + 0.5, ARCH_Z + 4.8],
    [ARCH_CX - ARCH_R - 0.5, ARCH_Y + ARCH_R + 0.5, ARCH_Z + 4.8],
    null,
    0,
    0,
    1,
    1,
    0,
    1,
    [COL_VOID as V3, COL_VOID as V3, COL_VOID as V3, COL_VOID as V3],
  );

  // --------------------------------------------------------------------------
  // D. THE CHAINED WARDEN OF VAULT B3 (Hero Low-Poly Armored Dragon Sculpt)
  // --------------------------------------------------------------------------
  // Dramatic 3/4 roaring pose: bursting out of the sunken arch, craning forward & glaring
  // DOWNWARD and RIGHT directly at the lone knight standing at (1.52, 1.2, 4.85)!
  // Note: local snout axis is -Z, so yaw < 0 turns snout RIGHT (+X) and pitch < 0 dips snout DOWN (-Y)!
  const headOrigin: V3 = [-0.62, 3.68, 8.15];
  const HT = makeTransform(headOrigin, 1.12, -0.44, -0.24 - 0.04 * audioSub, 0.06);

  // 1. S-Curved Muscular Armored Neck sweeping gracefully downward & back into the sunken arch!
  const neckStations: LoftStation[] = [
    [0.92, 0.88, 0.80, 0.68, 0.10],
    [1.62, 0.94, 0.86, 0.78, -0.04],
    [2.48, 1.04, 0.94, 0.88, -0.34],
    [3.48, 1.16, 1.02, 0.94, -0.82],
    [4.60, 1.28, 1.10, 1.02, -1.42],
    [5.85, 1.40, 1.18, 1.10, -2.02],
  ];
  pushSculptLoft(sb, HT, neckStations, TEX_DRAGON_SCALES, 2.4, 0.75, 1, null, 1.0, false, false, true, TEX_VENTRAL_SCUTES);

  // Monumental Riveted Brass & Iron Restraint Collar clamping the Warden's neck!
  const collarStations: LoftStation[] = [
    [1.46, 0.96, 0.88, 0.80, -0.02],
    [1.76, 1.14, 1.04, 0.96, -0.10],
    [2.30, 1.16, 1.06, 0.98, -0.28],
    [2.56, 1.02, 0.94, 0.88, -0.38],
  ];
  pushSculptLoft(sb, HT, collarStations, TEX_BRASS_ARMOR, 4.0, 0.85, 1, null, 1.07, false, false, false);
  // Heavy iron rim bands flanking the brass collar
  for (const cz of [1.60, 2.42]) {
    const st = evalStationAt(collarStations, cz);
    const ringSt: LoftStation[] = [
      [cz - 0.10, st[1] * 1.10, st[2] * 1.10, st[3] * 1.10, st[4]],
      [cz + 0.10, st[1] * 1.10, st[2] * 1.10, st[3] * 1.10, st[4]],
    ];
    pushSculptLoft(sb, HT, ringSt, TEX_FORGED_IRON, 5.0, 0.6, 3, null, 1.0, false, false, false);
  }
  // Forged iron collar anchor D-ring lugs (left, right, and lower-left)
  const collarLugL = HT.p([-1.28, -0.16, 2.02]);
  const collarLugR = HT.p([1.28, -0.16, 2.02]);
  const collarLugLow = HT.p([-0.92, -1.04, 2.08]);
  for (const [lx, ly, lz] of [[-1.18, -0.16, 2.02], [1.18, -0.16, 2.02], [-0.84, -0.96, 2.08]] as const) {
    pushBox(sb, HT, [lx, ly, lz], [0.22, 0.20, 0.24], TEX_FORGED_IRON, 2.0, 3);
  }

  // 2. Sculpted Anatomical Upper Dragon Skull & Snout (snout points toward -Z in local frame!)
  const skullStations: LoftStation[] = [
    [-3.18, 0.34, 0.28, 0.10, 0.10], // fierce tapered snout tip
    [-2.62, 0.56, 0.48, 0.14, 0.16], // flared armored nostrils
    [-1.88, 0.66, 0.52, 0.16, 0.18], // sculpted bridge of snout
    [-1.08, 0.90, 0.72, 0.20, 0.26], // pre-orbital cheek widening
    [-0.24, 1.18, 1.02, 0.30, 0.36], // wide armored brow & cranium dome
    [0.54, 1.14, 0.96, 0.46, 0.28],  // rear skull & horn sockets
    [1.12, 0.92, 0.84, 0.64, 0.12],  // occipital join into neck
  ];
  pushSculptLoft(sb, HT, skullStations, TEX_DRAGON_SCALES, 2.2, 0.68, 1, null, 1.0, true, false, true);

  // Dark inner upper palate plate so the roaring mouth interior reads as a deep fiery cavity!
  pushQuad(
    sb,
    HT.p([-0.42, 0.04, -2.85]),
    HT.p([0.42, 0.04, -2.85]),
    HT.p([0.78, 0.02, 0.25]),
    HT.p([-0.78, 0.02, 0.25]),
    null,
    0,
    0,
    1,
    1,
    5,
    1,
    [mul3(COL_SLATE, 0.45), mul3(COL_SLATE, 0.45), mul3(COL_BRASS, 0.55), mul3(COL_BRASS, 0.55)],
    null,
    true,
  );

  // Riveted Brass Crown / Helm Armor Plates bolted over the cranium and nasal bridge
  pushSculptLoft(sb, HT, skullStations.slice(0, 6), TEX_BRASS_ARMOR, 2.2, 0.80, 1, [10, 11, 0, 1, 2], 1.08, false, false, false);
  // Central sculpted brass nasal crest keel running down the snout
  for (let i = 0; i < 4; i++) {
    const z0 = -2.68 + i * 0.74;
    const st = evalStationAt(skullStations, z0);
    pushFrustumBox(
      sb,
      composeTransform(HT, makeTransform([0, st[4] + st[2] * 0.98, z0], 1, 0, -0.18, 0)),
      0,
      0.26 + i * 0.05,
      0.15,
      0.34,
      0.04,
      0.18,
      TEX_BRASS_ARMOR,
      1.6,
      1,
      0,
      0.12,
    );
  }
  // Flared armored nostril ridges + dark recessed nostril vents on snout tip
  for (const s of [-1, 1] as const) {
    pushBox(
      sb,
      composeTransform(HT, makeTransform([s * 0.42, 0.44, -2.56], 1, s * 0.20, -0.16, s * 0.22)),
      [0, 0, 0],
      [0.14, 0.15, 0.26],
      TEX_BRASS_ARMOR,
      1.8,
      1,
    );
    // Dark recessed nostril cavity beneath the armored ridge
    pushQuad(
      sb,
      HT.p([s * 0.36, 0.34, -2.86]),
      HT.p([s * 0.54, 0.38, -2.62]),
      HT.p([s * 0.52, 0.26, -2.60]),
      HT.p([s * 0.34, 0.24, -2.82]),
      null,
      0,
      0,
      1,
      1,
      5,
      1,
      [COL_VOID as V3, COL_VOID as V3, COL_VOID as V3, COL_VOID as V3],
      null,
      true,
    );
  }

  // Heavy Swept-Back Angry Brass Brow Wedges framing the recessed blazing eyes
  for (const s of [-1, 1] as const) {
    const browT = composeTransform(HT, makeTransform([s * 0.94, 1.00, -0.54], 1, s * -0.24, -0.16, s * -0.24));
    pushFrustumBox(sb, browT, -0.09, 0.16, 0.24, 0.76, 0.16, 0.56, TEX_BRASS_ARMOR, 1.5, 1, s * 0.06, 0.14);
    // Cheekbone brass armor flanges below the eye socket
    const cheekT = composeTransform(HT, makeTransform([s * 1.00, 0.36, -0.30], 1, s * -0.16, 0.14, s * 0.15));
    pushBox(sb, cheekT, [0, 0, 0], [0.16, 0.16, 0.56], TEX_BRASS_ARMOR, 1.6, 1);

    // Blazing Emissive Slitted Dragon Eye tucked fiercely beneath the brow ridge!
    const eyePts: V3[] = [
      HT.p([s * 0.90, 0.76, -1.04]),
      HT.p([s * 1.15, 0.88, -0.34]),
      HT.p([s * 1.13, 0.64, -0.30]),
      HT.p([s * 0.90, 0.58, -0.96]),
    ];
    // Dark orbital recess frame behind the blazing eye
    const sockPts: V3[] = [
      HT.p([s * 0.84, 0.80, -1.12]),
      HT.p([s * 1.12, 0.94, -0.26]),
      HT.p([s * 1.10, 0.56, -0.24]),
      HT.p([s * 0.84, 0.52, -1.04]),
    ];
    pushQuad(sb, sockPts[0], sockPts[1], sockPts[2], sockPts[3], null, 0, 0, 1, 1, 5, 1, [COL_VOID as V3, COL_VOID as V3, COL_VOID as V3, COL_VOID as V3], null, true);
    pushQuad(
      sb,
      eyePts[0],
      eyePts[1],
      eyePts[2],
      eyePts[3],
      null,
      0,
      0,
      1,
      1,
      5,
      1,
      [COL_BONE as V3, COL_GOLD as V3, COL_GOLD as V3, COL_BONE as V3],
      null,
      true,
    );
    // Razor-sharp vertical reptilian slit pupil staring down at the knight (offset slightly outward of sclera!)
    const slitPts: V3[] = [
      HT.p([s * 1.12, 0.83, -0.76]),
      HT.p([s * 1.18, 0.85, -0.60]),
      HT.p([s * 1.17, 0.60, -0.58]),
      HT.p([s * 1.11, 0.58, -0.74]),
    ];
    pushQuad(sb, slitPts[0], slitPts[1], slitPts[2], slitPts[3], null, 0, 0, 1, 1, 5, 1, [COL_VOID as V3, COL_VOID as V3, COL_VOID as V3, COL_VOID as V3], null, true);
    pushGlow(sb, HT.p([s * 1.12, 0.74, -0.66]), 0.66 * fireBoost, mul3(COL_GOLD, 0.56 * fireBoost));
  }

  // 3. Articulated Dropped Lower Jaw (fierce controlled roaring snarl, ~28 deg open!)
  const jawHingeLocal: V3 = [0, -0.14, 0.55];
  const jawAngle = jawOpen * 0.66; // tighter roaring angle so skull & jaw read as one cohesive beast!
  const JT: TransformPair = {
    p: (v: V3): V3 => {
      const rel = sub3(v, jawHingeLocal);
      const cp = cos(jawAngle);
      const sp = sin(jawAngle);
      const rot: V3 = [rel[0], rel[1] * cp - rel[2] * sp, rel[1] * sp + rel[2] * cp];
      return HT.p(add3(rot, jawHingeLocal));
    },
    n: (v: V3): V3 => {
      const cp = cos(jawAngle);
      const sp = sin(jawAngle);
      return HT.n([v[0], v[1] * cp - v[2] * sp, v[1] * sp + v[2] * cp]);
    },
  };

  const jawStations: LoftStation[] = [
    [-2.94, 0.26, 0.08, 0.18, -0.22], // chin tip
    [-2.06, 0.50, 0.12, 0.28, -0.20], // mid mandible
    [-0.86, 0.76, 0.16, 0.36, -0.18], // rear mandible
    [0.68, 0.98, 0.22, 0.44, -0.12],  // jaw hinge / masseter
  ];
  pushSculptLoft(sb, JT, jawStations, TEX_DRAGON_SCALES, 2.0, 0.70, 1, null, 1.0, true, false, true, TEX_VENTRAL_SCUTES);
  // Sleek fitted brass chin guard & bearded chin spikes!
  pushSculptLoft(sb, JT, jawStations.slice(0, 3), TEX_BRASS_ARMOR, 2.0, 0.70, 1, [5, 6, 7], 1.03, false, false, false);
  for (let i = 0; i < 3; i++) {
    const zc = -2.68 + i * 0.68;
    const sp0: V3 = [0, -0.42 - i * 0.04, zc];
    pushSweptTube(sb, JT, [sp0, [0, sp0[1] - 0.32 - i * 0.05, zc + 0.30]], [0.11, 0.014], 4, TEX_BONE_HORN, 2);
  }

  // 4. Molten Furnace Gullet, Inner Palate Glow & Ridged Tongue
  const gulletTopL = HT.p([-0.68, 0.02, 0.35]);
  const gulletTopR = HT.p([0.68, 0.02, 0.35]);
  const gulletBotR = JT.p([0.64, -0.02, 0.28]);
  const gulletBotL = JT.p([-0.64, -0.02, 0.28]);
  pushQuad(
    sb,
    gulletTopL,
    gulletTopR,
    gulletBotR,
    gulletBotL,
    null,
    0,
    0,
    1,
    1,
    5,
    1,
    [COL_GOLD as V3, COL_GOLD as V3, COL_BONE as V3, COL_BONE as V3],
    null,
    true,
  );
  // Incandescent inner furnace core glow inside the roaring maw
  pushGlow(sb, HT.p([0, -0.38, -0.25]), 1.95 * fireBoost, mul3(COL_GOLD, 0.38 * fireBoost));
  pushGlow(sb, HT.p([0, -0.44, -0.95]), 1.20 * fireBoost, mul3(COL_BONE, 0.22 * fireBoost));
  // Curved muscular tongue emerging over lower jaw
  pushSweptTube(
    sb,
    JT,
    [[0, -0.04, 0.28], [0.06, 0.06, -0.62], [0.08, 0.10, -1.55], [0.02, 0.00, -2.18]],
    [0.26, 0.21, 0.14, 0.04],
    5,
    TEX_BRASS_ARMOR,
    5,
    1,
    [mul3(COL_BRASS, 0.78), mul3(COL_GOLD, 0.72), mul3(COL_BRASS, 0.48), mul3(COL_GOLD, 0.65)],
  );
  // Dramatic warm maw furnace light illuminating the fangs, snout, collar, brass plates & chains!
  sb.lights.push({
    p: HT.p([0, -0.55, -1.55]),
    c: [2.85 * fireBoost, 2.02 * fireBoost, 0.80 * fireBoost],
    r: 9.2,
    wrap: 0.32,
  });
  // Focused warm key rim light grazing the Warden's top brass helm & horns so the skull pops dramatically!
  sb.lights.push({
    p: [-0.2, 6.2, 6.0],
    c: [1.35, 1.05, 0.68],
    r: 7.5,
    wrap: 0.25,
  });

  // 5. Articulated Upper & Lower Curved Bone Fangs (Razor-sharp silhouette against glowing maw!)
  for (let idx = 0; idx < 6; idx++) {
    const z = -2.86 + idx * 0.48;
    const uSt = evalStationAt(skullStations, z);
    const lSt = evalStationAt(jawStations, z + 0.08);
    const isCanine = idx === 1;
    const isRear = idx >= 4;
    const scaleF = isCanine ? 1.75 : isRear ? 0.78 : 1.02;
    for (const s of [-1, 1] as const) {
      const ub: V3 = [s * uSt[1] * 0.84, uSt[4] - uSt[3] * 0.55, z];
      const uMid: V3 = [s * uSt[1] * 0.82, ub[1] - 0.16 * scaleF, z - 0.02];
      const uTip: V3 = [s * uSt[1] * 0.75, ub[1] - 0.31 * scaleF, z + 0.05];
      pushSweptTube(sb, HT, [ub, uMid, uTip], [0.088 * scaleF, 0.050 * scaleF, 0.008], 4, TEX_BONE_HORN, 2);

      const lb: V3 = [s * lSt[1] * 0.82, lSt[4] + lSt[2] * 0.50, z + 0.08];
      const lMid: V3 = [s * lSt[1] * 0.80, lb[1] + 0.14 * scaleF, z + 0.06];
      const lTip: V3 = [s * lSt[1] * 0.74, lb[1] + 0.27 * scaleF, z + 0.12];
      pushSweptTube(sb, JT, [lb, lMid, lTip], [0.076 * scaleF, 0.044 * scaleF, 0.008], 4, TEX_BONE_HORN, 2);
    }
  }

  // 6. Monumental Sweeping Curved Bone Horns (with brass root cuffs!) + Cheek Spurs + Dorsal Spine Crest
  for (const s of [-1, 1] as const) {
    const hPath: V3[] = [];
    const hRad: number[] = [];
    for (let i = 0; i <= 9; i++) {
      const t = i / 9;
      hPath.push([
        s * (0.70 + 1.12 * t + 0.44 * sin(t * PI) - 0.18 * t * t),
        0.98 + 1.48 * t + 1.32 * t * t,
        0.34 + 2.25 * t - 1.25 * t * t * t,
      ]);
      hRad.push(0.35 * (1 - t * 0.94) + 0.012);
    }
    pushSweptTube(sb, HT, hPath, hRad, 6, TEX_BONE_HORN, 2, 0, null, true, 2.2);
    pushSweptTube(sb, HT, hPath.slice(0, 3), [0.43, 0.39, 0.32], 6, TEX_BRASS_ARMOR, 1, 0, null, false, 1.0);

    // Secondary lower temporal / brow horns sweeping back
    const shPath: V3[] = [
      [s * 1.04, 0.44, 0.42],
      [s * 1.56, 0.52, 1.12],
      [s * 1.88, 0.76, 1.82],
    ];
    pushSweptTube(sb, HT, shPath, [0.18, 0.11, 0.015], 5, TEX_BONE_HORN, 2);

    // 4 serrated cheek/jaw frill spurs fanning out behind the jaw hinge
    for (let i = 0; i < 4; i++) {
      const b0: V3 = [s * (1.02 - i * 0.06), 0.16 - i * 0.25, 0.52 + i * 0.32];
      const b1: V3 = [b0[0] + s * (0.74 - i * 0.10), b0[1] - 0.06 - i * 0.08, b0[2] + 0.84];
      pushSweptTube(sb, HT, [b0, b1], [0.14 - i * 0.018, 0.012], 4, TEX_BONE_HORN, 2);
    }
  }

  // Serrated Dorsal Spine Crest marching from the crown down the S-curved neck
  for (let i = 0; i < 8; i++) {
    const z = -0.20 + i * 0.66;
    const st = z < 1.05 ? evalStationAt(skullStations, z) : evalStationAt(neckStations, z);
    const yBase = st[4] + st[2] * 0.98;
    const hSp = 0.70 - i * 0.04;
    pushSweptTube(
      sb,
      HT,
      [[0, yBase - 0.06, z], [0, yBase + hSp * 0.62, z + 0.22], [0, yBase + hSp, z + 0.56]],
      [0.16, 0.09, 0.012],
      4,
      TEX_BONE_HORN,
      2,
    );
  }

  // --------------------------------------------------------------------------
  // E. HEAVY TENSIONED FORGED-IRON CHAINS & WALL SHACKLE ANCHORS
  // --------------------------------------------------------------------------
  const chainSpecs: readonly { a: V3; b: V3; sag: number; links: number; wallNormal: V3 }[] = [
    // Upper-left heavy pillar-bolted anchor chain pulling taut to Warden's left collar lug
    { a: [-4.22, 5.95, 10.65], b: collarLugL, sag: 0.62, links: 14, wallNormal: [1, 0, 0] },
    // Upper-right heavy pillar-bolted anchor chain sweeping across vault space to Warden's right collar lug
    { a: [4.22, 5.85, 10.75], b: collarLugR, sag: 0.72, links: 15, wallNormal: [-1, 0, 0] },
    // Lower-left anchor chain bolted firmly into the left stone wall kerb at z=8.8
    { a: [-4.82, 0.72, 8.80], b: collarLugLow, sag: 0.34, links: 13, wallNormal: [1, 0.2, 0] },
  ];

  for (const ch of chainSpecs) {
    // Riveted iron wall/pillar anchor plate & brass shackle bracket
    const wn = norm3(ch.wallNormal);
    const wu = abs(wn[1]) < 0.85 ? norm3(cross3([0, 1, 0], wn)) : [1, 0, 0] as V3;
    const wv = cross3(wn, wu);
    const anchorT = makeBasis(ch.a, wn, wu, wv);
    pushBox(sb, anchorT, [-0.08, 0, 0], [0.14, 0.44, 0.44], TEX_FORGED_IRON, 1.4, 3);
    pushBox(sb, anchorT, [0.07, 0, 0], [0.11, 0.17, 0.17], TEX_BRASS_ARMOR, 1.8, 1);

    for (let i = 0; i < ch.links; i++) {
      const t0 = i / ch.links;
      const t1 = (i + 1) / ch.links;
      const p0 = add3(mix3(ch.a, ch.b, t0), [0, -ch.sag * 4 * t0 * (1 - t0), 0]);
      const p1 = add3(mix3(ch.a, ch.b, t1), [0, -ch.sag * 4 * t1 * (1 - t1), 0]);
      const seg = sub3(p1, p0);
      const segLen = len3(seg);
      const d = norm3(seg);
      const side = norm3(cross3(d, abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const up = cross3(side, d);
      const odd = (i & 1) === 1;
      // Both orientations strictly right-handed (d x up = +side, d x side = -up)
      pushChainLink(
        sb,
        mix3(p0, p1, 0.5),
        d,
        odd ? up : side,
        odd ? side : mul3(up, -1),
        segLen * 0.64,
        0.155,
        0.044,
      );
    }
  }

  // --------------------------------------------------------------------------
  // F. THE LONE KNIGHT IN THE COLD GRATE-LIGHT SHAFT (Heroic Low-Poly Sculpt)
  // --------------------------------------------------------------------------
  // Planted lower-right foreground inside the overhead grate-light pool, facing left-upward at the Warden!
  const knightPos: V3 = [1.52, 0.0, 4.85];
  const KT = makeTransform(knightPos, 1.12, -0.54, 0, 0);

  // 1. Wide heroic battle-stance legs: left leg braced forward, right leg planted back
  const legLT = composeTransform(KT, makeTransform([-0.22, 0.0, 0.16], 1, 0.14, 0.08, -0.06));
  pushFrustumBox(sb, legLT, 0.0, 0.12, 0.09, 0.14, 0.08, 0.10, TEX_FORGED_IRON, 2.8, 4, 0, 0.04);
  pushFrustumBox(sb, legLT, 0.12, 0.50, 0.08, 0.08, 0.10, 0.10, TEX_FORGED_IRON, 2.6, 4);
  pushBox(sb, legLT, [0, 0.51, 0.06], [0.10, 0.08, 0.08], TEX_BRASS_ARMOR, 2.2, 4);
  pushFrustumBox(sb, legLT, 0.52, 0.86, 0.10, 0.10, 0.12, 0.12, TEX_FORGED_IRON, 2.5, 4);

  const legRT = composeTransform(KT, makeTransform([0.24, 0.0, -0.14], 1, -0.18, -0.10, 0.07));
  pushFrustumBox(sb, legRT, 0.0, 0.12, 0.09, 0.14, 0.08, 0.10, TEX_FORGED_IRON, 2.8, 4, 0, 0.04);
  pushFrustumBox(sb, legRT, 0.12, 0.50, 0.08, 0.08, 0.10, 0.10, TEX_FORGED_IRON, 2.6, 4);
  pushBox(sb, legRT, [0, 0.51, 0.06], [0.10, 0.08, 0.08], TEX_BRASS_ARMOR, 2.2, 4);
  pushFrustumBox(sb, legRT, 0.52, 0.86, 0.10, 0.10, 0.12, 0.12, TEX_FORGED_IRON, 2.5, 4);

  // 2. Sculpted Armored Torso: flared fauld tassets, cinched brass belt, broad V-tapered cuirass
  pushFrustumBox(sb, KT, 0.72, 0.90, 0.28, 0.18, 0.22, 0.15, TEX_FORGED_IRON, 2.4, 4);
  pushBox(sb, KT, [0, 0.91, 0], [0.24, 0.045, 0.165], TEX_BRASS_ARMOR, 2.2, 4);
  pushFrustumBox(sb, KT, 0.94, 1.40, 0.21, 0.14, 0.30, 0.18, TEX_FORGED_IRON, 2.2, 4);
  pushBox(sb, KT, [0, 1.41, 0.02], [0.22, 0.06, 0.15], TEX_BRASS_ARMOR, 2.0, 4);

  // Layered Flanged Pauldrons
  for (const s of [-1, 1] as const) {
    const pT = composeTransform(KT, makeTransform([s * 0.35, 1.36, 0.0], 1, 0, 0, s * -0.26));
    pushFrustumBox(sb, pT, -0.08, 0.12, 0.17, 0.17, 0.12, 0.13, TEX_FORGED_IRON, 2.2, 4);
    pushBox(sb, pT, [s * 0.06, 0.12, 0], [0.10, 0.035, 0.15], TEX_BRASS_ARMOR, 2.0, 4);
  }

  // 3. Sculpted Faceted Great-Helm / Armet + Visor Ridge + Flowing Crest Plume
  const helmT = composeTransform(KT, makeTransform([0.0, 1.48, 0.04], 1, 0.12, 0.14, 0));
  pushFrustumBox(sb, helmT, 0.0, 0.24, 0.14, 0.16, 0.13, 0.15, TEX_FORGED_IRON, 2.4, 4);
  pushFrustumBox(sb, helmT, 0.24, 0.35, 0.13, 0.15, 0.05, 0.10, TEX_FORGED_IRON, 2.4, 4);
  pushBox(sb, helmT, [0, 0.20, 0.02], [0.028, 0.16, 0.18], TEX_BRASS_ARMOR, 2.0, 4);
  pushFrustumBox(sb, composeTransform(helmT, makeTransform([0, 0.12, 0.14], 1, 0, 0.55, 0)), -0.06, 0.08, 0.11, 0.06, 0.03, 0.03, TEX_FORGED_IRON, 2.6, 4);
  pushSweptTube(
    sb,
    helmT,
    [[0, 0.33, 0.02], [-0.03, 0.45, -0.14], [-0.08, 0.39, -0.34], [-0.12, 0.24, -0.48]],
    [0.055, 0.065, 0.048, 0.010],
    4,
    TEX_BONE_HORN,
    2,
  );

  // 4. Multi-Panel Billowing Knight's Cloak (swept down-right by dragon roar, offset cleanly behind torso!)
  const cloakCols = 5;
  const cloakRows = 4;
  const cGrid: V3[][] = [];
  for (let r = 0; r <= cloakRows; r++) {
    const tv = r / cloakRows;
    const row: V3[] = [];
    for (let c = 0; c <= cloakCols; c++) {
      const tu = c / cloakCols;
      const sx = mix(-0.34, 0.32, tu) * (1 + tv * 0.72) + tv * 0.24;
      const sy = mix(1.38, 0.16, tv);
      const wave = sin(tu * PI * 3.0 + tv * 1.4) * (0.04 + 0.09 * tv);
      const sz = -0.22 - tv * 0.40 + wave;
      row.push(KT.p([sx, sy, sz]));
    }
    cGrid.push(row);
  }
  for (let r = 0; r < cloakRows; r++) {
    for (let c = 0; c < cloakCols; c++) {
      pushQuad(
        sb,
        cGrid[r][c],
        cGrid[r][c + 1],
        cGrid[r + 1][c + 1],
        cGrid[r + 1][c],
        TEX_KNIGHT_CLOAK,
        c / cloakCols,
        r / cloakRows,
        (c + 1) / cloakCols,
        (r + 1) / cloakRows,
        4,
        0,
        null,
        null,
        true,
      );
    }
  }

  // 5. Left Shield Arm & Riveted Heraldic Heater Shield (braced toward the Warden!)
  const armLT = composeTransform(KT, makeTransform([-0.38, 1.12, 0.12], 1, 0.18, 0.35, -0.16));
  pushBox(sb, armLT, [0, 0, 0], [0.075, 0.22, 0.075], TEX_FORGED_IRON, 2.6, 4);
  const shieldT = composeTransform(KT, makeTransform([-0.50, 1.04, 0.28], 1, 0.62, -0.06, -0.08));
  pushFrustumBox(sb, shieldT, 0.0, 0.36, 0.22, 0.045, 0.26, 0.045, TEX_SHIELD_HERALDRY, 1.2, 4);
  pushFrustumBox(sb, shieldT, -0.28, 0.0, 0.03, 0.035, 0.22, 0.045, TEX_SHIELD_HERALDRY, 1.2, 4);
  pushBox(sb, shieldT, [0, 0.12, 0.06], [0.07, 0.07, 0.03], TEX_BRASS_ARMOR, 2.0, 1);

  // 6. Right Sword Arm & Iconic Raised Broadsword cleanly framed in the cold grate shaft (zero snout tangent!)
  const armRT = composeTransform(KT, makeTransform([0.46, 1.16, 0.06], 1, -0.10, 0.18, 0.62));
  pushBox(sb, armRT, [0, 0, 0], [0.075, 0.22, 0.075], TEX_FORGED_IRON, 2.6, 4);
  const handPos = KT.p([0.62, 1.22, 0.08]);
  // Held outward & upward diagonally to the right-top of the knight in crisp heroic broadside silhouette!
  const SWT = makeTransform(handPos, 1.08, -0.12, 0.16, -0.34);
  pushBox(sb, SWT, [0, -0.22, 0], [0.062, 0.062, 0.062], TEX_BRASS_ARMOR, 2.2, 1);
  pushBox(sb, SWT, [0, -0.10, 0], [0.036, 0.11, 0.036], TEX_KNIGHT_CLOAK, 2.0, 4);
  pushBox(sb, SWT, [0, 0.04, 0], [0.30, 0.045, 0.052], TEX_BRASS_ARMOR, 1.8, 1);
  pushFrustumBox(sb, SWT, 0.07, 1.44, 0.072, 0.024, 0.044, 0.016, TEX_FORGED_IRON, 0.8, 4);
  pushFrustumBox(sb, SWT, 1.44, 1.76, 0.044, 0.016, 0.004, 0.004, TEX_FORGED_IRON, 0.8, 4);
  // Crisp bright edge specular strip along the steel fuller + glint at tip
  pushQuad(
    sb,
    SWT.p([-0.020, 0.10, -0.026]),
    SWT.p([0.020, 0.10, -0.026]),
    SWT.p([0.006, 1.70, -0.010]),
    SWT.p([-0.006, 1.70, -0.010]),
    null,
    0,
    0,
    1,
    1,
    5,
    1,
    [mul3(COL_STEEL, 0.92), mul3(COL_BONE, 1.0), mul3(COL_BONE, 1.0), mul3(COL_STEEL, 0.92)],
    null,
    true,
  );
  pushGlow(sb, SWT.p([0, 1.68, 0]), 0.38 * fireBoost, mul3(COL_BONE, 0.50 * fireBoost));

  // --------------------------------------------------------------------------
  // G. OVERHEAD IRON PORTCULLIS GRATE, COLD VOLUMETRIC SHAFT, DUST & EMBERS
  // --------------------------------------------------------------------------
  // Recessed stone chimney rim above ceiling aperture
  pushBox(sb, makeTransform([gx, CEIL_Y + 0.18, gz - gHalf - 0.12], 1), [0, 0, 0], [gHalf + 0.24, 0.40, 0.14], TEX_VAULT_BRICK, 0.6, 0);
  pushBox(sb, makeTransform([gx, CEIL_Y + 0.18, gz + gHalf + 0.12], 1), [0, 0, 0], [gHalf + 0.24, 0.40, 0.14], TEX_VAULT_BRICK, 0.6, 0);
  pushBox(sb, makeTransform([gx - gHalf - 0.12, CEIL_Y + 0.18, gz], 1), [0, 0, 0], [0.14, 0.40, gHalf + 0.12], TEX_VAULT_BRICK, 0.6, 0);
  pushBox(sb, makeTransform([gx + gHalf + 0.12, CEIL_Y + 0.18, gz], 1), [0, 0, 0], [0.14, 0.40, gHalf + 0.12], TEX_VAULT_BRICK, 0.6, 0);

  // Bright cold moonlit sky backplate above the iron grate bars
  pushQuad(
    sb,
    [gx - gHalf, CEIL_Y + 0.56, gz - gHalf],
    [gx + gHalf, CEIL_Y + 0.56, gz - gHalf],
    [gx + gHalf, CEIL_Y + 0.56, gz + gHalf],
    [gx - gHalf, CEIL_Y + 0.56, gz + gHalf],
    null,
    0,
    0,
    1,
    1,
    5,
    1,
    [COL_BONE as V3, COL_BONE as V3, COL_STEEL as V3, COL_STEEL as V3],
    null,
    true,
  );
  // Heavy forged iron grate bars (longitudinal + cross-bars) visible at top-right of frame!
  for (let i = 0; i < 5; i++) {
    const ox = -0.58 + i * 0.29;
    pushBox(sb, makeTransform([gx + ox, CEIL_Y + 0.02, gz], 1), [0, 0, 0], [0.042, 0.08, gHalf], TEX_FORGED_IRON, 1.2, 3);
  }
  for (const oz of [-0.30, 0.30]) {
    pushBox(sb, makeTransform([gx, CEIL_Y + 0.04, gz + oz], 1), [0, 0, 0], [gHalf, 0.055, 0.042], TEX_FORGED_IRON, 1.2, 3);
  }

  // Tight dramatic cold volumetric grate-light shaft (high chiaroscuro contrast, never washes out flanks!)
  const shaftLayers: readonly [number, number, number, number][] = [
    [0.64, 1.22, 0.17, 0.03], // outer atmospheric cone
    [0.40, 0.78, 0.16, 0.04], // crisp inner shaft core
  ];
  for (const [rTop, rBot, aTop, aBot] of shaftLayers) {
    const topRing: V3[] = [
      [gx - rTop, CEIL_Y - 0.04, gz - rTop],
      [gx + rTop, CEIL_Y - 0.04, gz - rTop],
      [gx + rTop, CEIL_Y - 0.04, gz + rTop],
      [gx - rTop, CEIL_Y - 0.04, gz + rTop],
    ];
    const botRing: V3[] = [
      [gx - rBot + 0.08, 0.02, gz - rBot],
      [gx + rBot + 0.08, 0.02, gz - rBot],
      [gx + rBot + 0.08, 0.02, gz + rBot],
      [gx - rBot + 0.08, 0.02, gz + rBot],
    ];
    const cTop = mix3(COL_STEEL, COL_BONE, 0.42);
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      pushQuad(
        sb,
        topRing[k],
        topRing[kn],
        botRing[kn],
        botRing[k],
        null,
        0,
        0,
        1,
        1,
        5,
        2,
        [mul3(cTop, aTop), mul3(cTop, aTop), mul3(COL_STEEL, aBot), mul3(COL_STEEL, aBot)],
        null,
        true,
      );
    }
  }

  // Cold overhead grate shaft point lights illuminating the knight, flagstones & right chain!
  sb.lights.push({ p: [gx - 0.15, 4.4, gz - 0.3], c: [1.02, 1.24, 1.72], r: 6.4, wrap: 0.22 });
  sb.lights.push({ p: [gx + 0.15, 2.2, gz - 0.65], c: [0.82, 1.02, 1.42], r: 4.4, wrap: 0.30 });

  // Focused rim bounce light in front of the sunken arch keystone so the 14 stone voussoirs & bone horns read cleanly!
  sb.lights.push({ p: [ARCH_CX, 5.4, ARCH_Z - 1.65], c: [0.88, 0.96, 1.28], r: 7.8, wrap: 0.28 });

  // Restrained floating dust motes strictly inside the cold grate shaft
  for (let i = 0; i < 28; i++) {
    const t = rng.nextFloat();
    const rad = 0.52 + (1.05 - 0.52) * (1 - t);
    const p: V3 = [
      gx + rng.range(-rad, rad) * 0.72 + (1 - t) * 0.08,
      0.7 + (CEIL_Y - 1.1) * t,
      gz + rng.range(-rad, rad) * 0.72,
    ];
    pushGlow(sb, p, rng.range(0.030, 0.054), mul3(COL_BONE, rng.range(0.32, 0.56)));
  }

  // Glowing golden furnace embers drifting from the Warden's roaring maw
  for (let i = 0; i < 22; i++) {
    const p = HT.p([rng.range(-0.95, 0.95), rng.range(-1.25, 0.25), rng.range(-3.4, -0.8)]);
    const col = mix3(COL_GOLD, COL_BONE, rng.nextFloat() * 0.65);
    pushGlow(sb, p, rng.range(0.034, 0.072), mul3(col, rng.range(0.48, 0.85) * fireBoost));
  }
}

// ============================================================================
// 4. 1997 32-BIT SOFTWARE GPU RASTERIZER + 4-PASS PEEL + HUD
// ============================================================================
interface ClipVert {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly u: number;
  readonly v: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
}

interface ScreenVert extends ClipVert {
  readonly sx: number;
  readonly sy: number;
  readonly iz: number;
  readonly fog: number;
}

function renderD17(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(1, Math.round(width));
  const H = max(1, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false;
  const view = showcaseView(W, H, opts, REF_W, REF_H);

  const audioSub = cl01(opts.audioEnergy?.subBass ?? 0);
  const audioBody = cl01(opts.audioEnergy?.body ?? 0);
  const audioTransient = cl01(opts.audioEnergy?.transient ?? 0);

  // Hero low dungeon-vault camera: wide dramatic 3/4 view capturing the Warden, chains, arch, grate shaft & knight
  const camPos: V3 = [-1.42, 1.78, -1.85];
  const camTgt: V3 = [0.22, 3.16, 8.85];
  const fw = norm3(sub3(camTgt, camPos));
  const camR = norm3([fw[2], 0, -fw[0]]);
  const camU = cross3(fw, camR);

  const sb: SceneBuilder = { tris: [], lights: [], camR, camU };
  buildVaultB3Scene(sb, audioSub, audioBody, audioTransient);

  // Projection in canonical 480x360 reference coordinates, mapped cleanly via showcaseView
  const fRef = (REF_H * 0.5) / 0.58;
  const refCx = REF_W * 0.5;
  const refCy = REF_H * 0.5;
  const invScale = 1 / view.s;
  // Virtual 320x240 integer GTE vertex snap grid in reference-frame coordinates
  // Yields authentic 1997 32-bit vertex quantization & subtle seam wobble consistently across 480x360 & 960x720!
  const gteGrid = 1.45 + 0.35 * audioSub;

  const NEAR = 0.2;
  const FOG_START = 6.2;
  const FOG_END = 22.5;

  const fb = new Float32Array(W * H * 3);
  const zb = new Float32Array(W * H);

  // Background clear color per peel mode
  for (let y = 0; y < H; y++) {
    const ty = y / H;
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      if (passPeel === 'normals_shadow') {
        fb[o] = 18;
        fb[o + 1] = 20;
        fb[o + 2] = 32;
      } else if (passPeel === 'geometry') {
        const bg = 24 + ty * 12;
        fb[o] = bg;
        fb[o + 1] = bg + 2;
        fb[o + 2] = bg + 5;
      } else {
        fb[o] = COL_VOID[0] + (COL_SLATE[0] - COL_VOID[0]) * ty * 0.22;
        fb[o + 1] = COL_VOID[1] + (COL_SLATE[1] - COL_VOID[1]) * ty * 0.22;
        fb[o + 2] = COL_VOID[2] + (COL_SLATE[2] - COL_VOID[2]) * ty * 0.22;
      }
    }
  }

  // Per-vertex Gouraud lighting evaluator
  const shadeVertex = (p: V3, n: V3, mat: number): V3 => {
    const hemi = 0.5 + 0.5 * n[1];
    // Deep nocturnal vault ambient (dark flanks preserve generous negative space & crisp foreground separation!)
    const ambScale = mat === 0 ? 0.68 : mat === 1 || mat === 2 ? 1.32 : mat === 4 ? 1.24 : 1.08;
    let r = (0.048 + 0.040 * hemi) * ambScale;
    let g = (0.056 + 0.046 * hemi) * ambScale;
    let b = (0.102 + 0.080 * hemi) * ambScale;

    for (let li = 0; li < sb.lights.length; li++) {
      const L = sb.lights[li];
      const dx = L.p[0] - p[0];
      const dy = L.p[1] - p[1];
      const dz = L.p[2] - p[2];
      const dl = sqrt(dx * dx + dy * dy + dz * dz) || 1e-4;
      if (dl >= L.r) continue;
      const falloff = 1 - dl / L.r;
      const ndlRaw = (n[0] * dx + n[1] * dy + n[2] * dz) / dl;
      const ndl = cl01((ndlRaw + L.wrap) / (1 + L.wrap));
      const heroBoost = mat === 0 ? 0.92 : 1.14;
      const att = falloff * falloff * ndl * heroBoost;
      r += L.c[0] * att;
      g += L.c[1] * att;
      b += L.c[2] * att;
    }

    // Crisp rim highlight on hero knight, forged chains & dragon brass/bone for unmistakable silhouette pop
    if (mat === 1 || mat === 2 || mat === 3 || mat === 4) {
      const vx = camPos[0] - p[0];
      const vy = camPos[1] - p[1];
      const vz = camPos[2] - p[2];
      const vl = sqrt(vx * vx + vy * vy + vz * vz) || 1;
      const ndv = cl01((n[0] * vx + n[1] * vy + n[2] * vz) / vl);
      const rim = (1 - ndv) * (1 - ndv) * (mat === 4 ? 0.42 : mat === 2 ? 0.34 : 0.24);
      r += rim * 0.64;
      g += rim * 0.74;
      b += rim * 0.96;
    }
    return [r, g, b];
  };

  // Studio clay directional key for `geometry` peel
  const clayKey = norm3([0.36, 0.78, -0.51]);

  // Two passes: opaque geometry first (pass 0), additive semi-transparent shafts/flames/embers second (pass 1)
  const passes = passPeel === 'print' ? [0, 1] : [0];

  for (const pass of passes) {
    for (let ti = 0; ti < sb.tris.length; ti++) {
      const tri = sb.tris[ti];
      if ((tri.mode === 2) !== (pass === 1)) continue;
      if (passPeel !== 'print' && tri.mode === 2) continue;

      // Geometric face normal for backface culling on closed meshes
      const e1 = sub3(tri.p[1], tri.p[0]);
      const e2 = sub3(tri.p[2], tri.p[0]);
      const faceN = norm3(cross3(e1, e2));
      const toCam = sub3(camPos, tri.p[0]);
      const facing = dot3(faceN, toCam);
      if (!tri.twoSided && facing < 0) continue;
      const flipN = facing < 0 ? -1 : 1;

      // Transform triangle vertices to camera space + compute Gouraud per-vertex lighting
      let poly: ClipVert[] = [];
      for (let k = 0; k < 3; k++) {
        const wp = tri.p[k];
        const wn: V3 = [tri.n[k][0] * flipN, tri.n[k][1] * flipN, tri.n[k][2] * flipN];
        const d = sub3(wp, camPos);
        let col: V3;
        if (passPeel === 'base_tone') {
          col = tri.mode === 0 ? [1.0, 1.0, 1.0] : (tri.c ? tri.c[k] : (COL_BONE as V3));
        } else if (passPeel === 'normals_shadow') {
          const sh = cl01(0.32 + 0.68 * max(0, dot3(wn, clayKey)));
          col = [
            (0.5 + 0.5 * wn[0]) * 255 * sh,
            (0.5 + 0.5 * wn[1]) * 255 * sh,
            (0.5 + 0.5 * wn[2]) * 255 * sh,
          ];
        } else if (passPeel === 'geometry') {
          const ndl = cl01(dot3(wn, clayKey));
          const hemi = 0.5 + 0.5 * wn[1];
          const clayBase = tri.mat === 0 ? 0.42 : tri.mat === 1 || tri.mat === 2 ? 0.78 : tri.mat === 4 ? 0.74 : 0.64;
          const lum = clayBase * (0.24 + 0.68 * ndl + 0.16 * hemi) * 255;
          col = [lum * 0.96, lum * 0.97, lum * 1.02];
        } else {
          col = tri.mode === 0 ? shadeVertex(wp, wn, tri.mat) : (tri.c ? tri.c[k] : (COL_BONE as V3));
        }

        poly.push({
          x: dot3(d, camR),
          y: dot3(d, camU),
          z: dot3(d, fw),
          u: tri.uv[k][0],
          v: tri.uv[k][1],
          r: col[0],
          g: col[1],
          b: col[2],
          nx: wn[0],
          ny: wn[1],
          nz: wn[2],
        });
      }

      // Sutherland-Hodgman near-plane clip (z >= NEAR)
      const clipped: ClipVert[] = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k];
        const b = poly[(k + 1) % poly.length];
        const aIn = a.z >= NEAR;
        const bIn = b.z >= NEAR;
        if (aIn) clipped.push(a);
        if (aIn !== bIn) {
          const t = (NEAR - a.z) / (b.z - a.z);
          clipped.push({
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            z: NEAR,
            u: a.u + (b.u - a.u) * t,
            v: a.v + (b.v - a.v) * t,
            r: a.r + (b.r - a.r) * t,
            g: a.g + (b.g - a.g) * t,
            b: a.b + (b.b - a.b) * t,
            nx: a.nx + (b.nx - a.nx) * t,
            ny: a.ny + (b.ny - a.ny) * t,
            nz: a.nz + (b.nz - a.nz) * t,
          });
        }
      }
      if (clipped.length < 3) continue;

      // Project to canonical reference space, snap to 32-bit virtual GTE integer grid, map to output px!
      const sv: ScreenVert[] = clipped.map((p) => {
        const refX = refCx + (fRef * p.x) / p.z;
        const refY = refCy - (fRef * p.y) / p.z;
        const snappedRefX = passPeel === 'print' ? Math.round(refX / gteGrid) * gteGrid : refX;
        const snappedRefY = passPeel === 'print' ? Math.round(refY / gteGrid) * gteGrid : refY;
        const sx = Math.round((snappedRefX - view.ox) * invScale);
        const sy = Math.round((snappedRefY - view.oy) * invScale);
        const fog = cl01((p.z - FOG_START) / (FOG_END - FOG_START)) * 0.90;
        return { ...p, sx, sy, iz: 1 / p.z, fog };
      });

      // Triangle fan rasterization with AFFINE (linear screen-space, non-perspective) UV interpolation
      for (let k = 1; k + 1 < sv.length; k++) {
        const A = sv[0];
        const B = sv[k];
        const C = sv[k + 1];
        const area = (B.sx - A.sx) * (C.sy - A.sy) - (C.sx - A.sx) * (B.sy - A.sy);
        if (area === 0) continue;
        const invArea = 1 / area;

        const x0 = max(0, min(A.sx, B.sx, C.sx));
        const x1 = min(W - 1, max(A.sx, B.sx, C.sx));
        const y0 = max(0, min(A.sy, B.sy, C.sy));
        const y1 = min(H - 1, max(A.sy, B.sy, C.sy));
        if (x0 > x1 || y0 > y1) continue;

        const tx = tri.tex;
        const isPrint = passPeel === 'print';
        const isBaseTone = passPeel === 'base_tone';
        const isGeo = passPeel === 'geometry';

        for (let y = y0; y <= y1; y++) {
          const py = y + 0.5;
          for (let x = x0; x <= x1; x++) {
            const px = x + 0.5;
            const w0 = ((B.sx - px) * (C.sy - py) - (C.sx - px) * (B.sy - py)) * invArea;
            if (w0 < 0) continue;
            const w1 = ((C.sx - px) * (A.sy - py) - (A.sx - px) * (C.sy - py)) * invArea;
            if (w1 < 0) continue;
            const w2 = 1 - w0 - w1;
            if (w2 < 0) continue;

            const iz = w0 * A.iz + w1 * B.iz + w2 * C.iz;
            const pi = y * W + x;
            if (iz <= zb[pi]) continue;

            const o = pi * 3;
            const fog = w0 * A.fog + w1 * B.fog + w2 * C.fog;
            let r = w0 * A.r + w1 * B.r + w2 * C.r;
            let g = w0 * A.g + w1 * B.g + w2 * C.g;
            let b = w0 * A.b + w1 * B.b + w2 * C.b;

            if (tri.mode === 2) {
              // Additive semi-transparent volumetric shaft, flame, glow, dust & embers
              const vis = 1 - fog * 0.72;
              fb[o] += r * vis;
              fb[o + 1] += g * vis;
              fb[o + 2] += b * vis;
              continue;
            }

            if (isPrint || isBaseTone) {
              if (tx) {
                // AFFINE UV interpolation (linear in screen space) -> point-sampled 4bpp CLUT lookup!
                const u = w0 * A.u + w1 * B.u + w2 * C.u;
                const v = w0 * A.v + w1 * B.v + w2 * C.v;
                const tu = ((floor(u * tx.w) % tx.w) + tx.w) % tx.w;
                const tv = ((floor(v * tx.h) % tx.h) + tx.h) % tx.h;
                const c = tx.clut[tx.px[tv * tx.w + tu]];
                if (tri.mode === 0) {
                  r *= c[0];
                  g *= c[1];
                  b *= c[2];
                } else {
                  r *= c[0] / 255;
                  g *= c[1] / 255;
                  b *= c[2] / 255;
                }
              } else if (tri.mode === 0) {
                r *= COL_STEEL[0];
                g *= COL_STEEL[1];
                b *= COL_STEEL[2];
              }
              const fk = isBaseTone ? fog * 0.25 : tri.mode === 1 ? fog * 0.35 : fog;
              fb[o] = r + (COL_VOID[0] - r) * fk;
              fb[o + 1] = g + (COL_VOID[1] - g) * fk;
              fb[o + 2] = b + (COL_VOID[2] - b) * fk;
            } else if (isGeo) {
              // Subtle low-poly facet wireframe highlight along triangle edges for Glass-Box Geometry peel!
              const minW = min(w0, w1, w2);
              const edgeBoost = minW < 0.045 ? (1 - minW / 0.045) * 0.35 : 0;
              const fk = fog * 0.42;
              const cr = r + edgeBoost * (tri.mat === 1 || tri.mat === 2 ? COL_GOLD[0] * 0.65 : COL_BONE[0] * 0.45);
              const cg = g + edgeBoost * (tri.mat === 1 || tri.mat === 2 ? COL_GOLD[1] * 0.65 : COL_BONE[1] * 0.45);
              const cb = b + edgeBoost * (tri.mat === 1 || tri.mat === 2 ? COL_GOLD[2] * 0.55 : COL_BONE[2] * 0.48);
              fb[o] = cr + (26 - cr) * fk;
              fb[o + 1] = cg + (28 - cg) * fk;
              fb[o + 2] = cb + (34 - cb) * fk;
            } else {
              // Normals & Shadow peel
              fb[o] = r;
              fb[o + 1] = g;
              fb[o + 2] = b;
            }
            zb[pi] = iz;
          }
        }
      }
    }
  }

  // Output encode: RGB555 quantization through 4x4 ordered dither matrix on `print`, direct 8-bit on peels
  const rgba = new Uint8Array(W * H * 4);
  const ditherCell = max(1, Math.round(H / 360));
  const applyRgb555 = passPeel === 'print';

  for (let y = 0; y < H; y++) {
    const dy = (floor(y / ditherCell) & 3) * 4;
    const vy = y / H - 0.5;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const o3 = i * 3;
      const o4 = i * 4;
      if (applyRgb555) {
        const d = DITHER_4X4_32BIT[dy + (floor(x / ditherCell) & 3)];
        const vx = x / W - 0.48;
        // Gentle architectural edge vignette keeping flanks deep #0B0C14 negative space
        const vig = cl(1.06 - 0.52 * (vx * vx + vy * vy), 0.72, 1.05);
        for (let c = 0; c < 3; c++) {
          const val = fb[o3 + c] * vig;
          // Soft highlight shoulder above 240 so glowing maw & eyes never clip harshly
          const soft = val > 235 ? 235 + (val - 235) * 0.35 : val;
          const q = cl(floor(soft + d) >> 3, 0, 31);
          rgba[o4 + c] = (q << 3) | (q >> 2);
        }
      } else {
        rgba[o4] = cl(Math.round(fb[o3]), 0, 255);
        rgba[o4 + 1] = cl(Math.round(fb[o3 + 1]), 0, 255);
        rgba[o4 + 2] = cl(Math.round(fb[o3 + 2]), 0, 255);
      }
      rgba[o4 + 3] = 255;
    }
  }

  // ---- MINIMAL 32-BIT VIEWFINDER CORNER HUD (`hud !== false` and `passPeel === 'print'`) ----
  if (showHud && passPeel === 'print') {
    const blendPx = (x: number, y: number, c: C3, a: number): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      rgba[o] = cl(Math.round(mix(rgba[o], c[0], a)), 0, 255);
      rgba[o + 1] = cl(Math.round(mix(rgba[o + 1], c[1], a)), 0, 255);
      rgba[o + 2] = cl(Math.round(mix(rgba[o + 2], c[2], a)), 0, 255);
    };

    const mX = max(8, Math.round(W * 0.022));
    const mY = max(8, Math.round(H * 0.026));
    const tick = max(6, Math.round(min(W, H) * 0.024));

    for (let k = 0; k < tick; k++) {
      blendPx(mX + k, mY, COL_BONE, 0.56);
      blendPx(mX, mY + k, COL_BONE, 0.56);

      blendPx(W - 1 - mX - k, mY, COL_BONE, 0.56);
      blendPx(W - 1 - mX, mY + k, COL_BONE, 0.56);

      blendPx(mX + k, H - 1 - mY, COL_STEEL, 0.44);
      blendPx(mX, H - 1 - mY - k, COL_STEEL, 0.44);

      blendPx(W - 1 - mX - k, H - 1 - mY, COL_STEEL, 0.44);
      blendPx(W - 1 - mX, H - 1 - mY - k, COL_STEEL, 0.44);
    }

    const capPx = max(5.5, min(10.5, H * 0.022));
    const slugX = mX + tick + 4;
    const slugY = max(4, Math.round(mY - 1));
    if (slugX + 135 < W) {
      drawGroteskTextRgba(rgba, W, H, slugX, slugY, 'D17 // AFFINE-32BIT', [COL_BONE[0], COL_BONE[1], COL_BONE[2]], {
        capHeightPx: capPx,
        weight: 0.14,
        trackingFrac: 0.14,
      });
      const ruleY = Math.round(slugY + capPx + 3);
      for (let x = slugX; x < slugX + Math.round(capPx * 3.1); x++) {
        blendPx(x, ruleY, COL_GOLD, 0.85);
      }
    }

    // Top-right canonical 5-color + gold accent micro-swatch bar
    const swatches: readonly C3[] = [COL_VOID, COL_SLATE, COL_STEEL, COL_BRASS, COL_BONE, COL_GOLD];
    const chipW = max(5, Math.round(min(W, H) * 0.017));
    const chipH = max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mX - tick - 3;
    const barLeft = barRight - swatches.length * chipW;
    const barTop = slugY + 1;
    if (barLeft > slugX + 135) {
      for (let sIdx = 0; sIdx < swatches.length; sIdx++) {
        const col = swatches[sIdx];
        const x0 = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = x0; xx < x0 + chipW; xx++) {
            blendPx(xx, yy, col, 0.94);
          }
        }
      }
    }
  }

  return rgba;
}

export const SHOWCASE: Showcase = {
  code: 'D17',
  id: 'affine_vertex_wobble',
  title: '32-Bit Affine Vertex Wobble',
  subject:
    'The Chained Warden of Vault B3: a brass-armored, bone-horned dragon bursting in a roaring 3/4 profile from a sunken riveted stone arch, bound by heavy tensioned iron chains to the vault piers, glaring down at a lone broadsword knight standing in a cold overhead grate-light shaft',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderD17(width, height, opts),
};
