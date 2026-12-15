// B06 Gustave Dore Contour Engraving — "The Last Sentinel of the Riven Crag" (v14 Overhaul):
// Faithfully preserves the Before plate's iconic Romantic composition: a towering jagged foreground
// crag rising to the midline on the lower-left, an armored winged Archangel Sentinel in heroic 3/4
// martial stance raising a gleaming cruciform blade toward a high upper-right celestial sun-rift,
// dramatic crepuscular god-rays fanning across the parting storm heavens, an upper-left thunderhead
// canopy, a floating mid-right cumulus cloud bank parting over distant mist-veiled abyssal spires,
// and a surging lower-right abyssal storm sea.
// Rendered via a 2x2 supersampled 3D G-buffer (raymarched 3D SDF Archangel in Gothic plate armor
// with sculpted 3/4 crested helm + 68 individually sculpted 3D curved overlapping seraphic feathers
// + angular faceted basalt cliff relief + multi-bank volumetric baroque storm clouds + distant
// faceted cathedral spires) feeding a refined anti-aliased continuous swell-and-taper burin contour
// engraving kernel on warm archival cotton rag paper (#F4EFE6) in velvety lampblack (#0E0C0A) and
// warm sepia-umber (#2B241F) ink — zero isolated stipple dot-soup.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy,
// and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + integer hashes only).
import {
  sin,
  cos,
  atan2,
  exp,
  pow,
  PI,
  TAU,
  drawGroteskTextRgba,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// Canonical B06 Gustave Dore Contour Engraving palette:
// ['0e0c0a', '2b241f', '6e6052', 'bfb09c', 'f4efe6'], bg '12100e'
const INK: C3 = [14, 12, 10]; // #0E0C0A deep lampblack burin ink
const UMBER: C3 = [43, 36, 31]; // #2B241F warm sepia-charcoal ink feathering
const TAUPE: C3 = [110, 96, 82]; // #6E6052 warm engraving halftone / distant mist
const PARCHMENT: C3 = [191, 176, 156]; // #BFB09C aged plate bevel / deep sky tint
const PAPER: C3 = [244, 239, 230]; // #F4EFE6 warm archival cotton rag paper

// Reference composition canvas (480x360 = exact 1.5x of Before plate's 320x240)
const REF_W = 480;
const REF_H = 360;

// High upper-right celestial sun-rift (matches Before plate's 236,22 -> 354,34!)
const LX = 354;
const LY = 34;

// Material IDs
const M_SKY = 0;
const M_CLOUD = 1;
const M_SPIRE = 2;
const M_CRAG = 3;
const M_WING_VANE = 5;
const M_WING_QUILL = 6;
const M_ARMOR = 7;
const M_BLADE = 9;
const M_HILT = 10;

// Helpers
const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sq = (v: number): number => v * v;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const ss = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};

// Dramatic raking light from the high upper-right celestial rift (Y-down screen coords, +Z toward viewer)
const L_KEY = unit3(0.78, -0.48, 0.40);
const L_RIM = unit3(0.86, -0.36, -0.36);
const L_FILL = unit3(-0.26, -0.18, 0.95);
const H_KEY = unit3(L_KEY[0], L_KEY[1], L_KEY[2] + 1);

// Deterministic integer hash & smooth value noise (zero Math.random)
function hash2(x: number, y: number, s = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul((y | 0) + 0x9e37 + Math.imul(s | 0, 0x85eb), 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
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
  return vnoise(x, y, s) * 0.64 + vnoise(x * 2.08 + 11.3, y * 2.08 + 5.7, s + 5) * 0.36;
}

// ============================================================================
// 1. HIGH CELESTIAL RIFT & DRAMATIC CREPUSCULAR GOD-RAY FAN (BEFORE-PLATE SOUL)
// ============================================================================
function beamAt(rx: number, ry: number, bodyBoost: number): number {
  const dx = rx - LX;
  const dy = ry - LY;
  const dist = Math.hypot(dx, dy);
  // Central beam axis from high rift (354,34) straight across the Archangel's blade, brow & wings (142,118)
  const cAng = atan2(116 - LY, 142 - LX);
  const ang = atan2(dy, dx);
  let rel = ang - cAng;
  while (rel > PI) rel -= TAU;
  while (rel < -PI) rel += TAU;

  // Dramatic alternating crepuscular god-rays fanning boldly across the entire plate (like Before!)
  let b =
    1.18 * exp(-sq((rel - 0.00) / 0.095)) + // Primary glory beam piercing directly onto the Archangel & blade!
    0.88 * exp(-sq((rel + 0.30) / 0.068)) + // Sweeping diagonal ray across central chasm
    0.84 * exp(-sq((rel + 0.62) / 0.068)) + // Bright shaft piercing between mid-right clouds onto distant spires
    0.78 * exp(-sq((rel + 0.96) / 0.064)) + // Steep downward glory ray illuminating lower chasm
    0.70 * exp(-sq((rel + 1.32) / 0.062)) + // Far-right shaft grazing right cloud crest
    0.72 * exp(-sq((rel - 0.28) / 0.062)) + // High leftward shaft parting the upper-left storm canopy
    0.52 * exp(-sq((rel - 0.62) / 0.065)); // Upward zenith ray (visible in 9:16 portrait)

  const stria = 0.85 + 0.20 * sin(rel * 38 + 0.5) * 0.5 + 0.14 * (vnoise(rel * 22, 2.5, 11) - 0.5);
  b *= stria;
  const atten = exp(-dist / 520);
  return cl01(b * atten * (1 + 0.22 * bodyBoost));
}

// ============================================================================
// 2. MULTI-DEPTH BAROQUE STORM-CLOUD BANKS (MATCHING BEFORE PLATE'S 3-ZONE VALLEY)
// ============================================================================
interface CloudLobe {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly bank: number; // 0 = upper-left canopy, 1 = upper-right framing cloud, 2 = mid-right floating cumulus bank, 3 = lower-right abyssal sea
  readonly tier: number; // 0 = unified backing core, 1 = billowing cumulus turret head
}

const CLOUD_LOBES: readonly CloudLobe[] = [
  // Bank 0: Upper-Left Storm Canopy (pressing low over the upper-left corner & parting cleanly above the wing!)
  { cx: -46, cy: 14, rx: 64, ry: 46, bank: 0, tier: 0 },
  { cx: 18, cy: 6, rx: 52, ry: 36, bank: 0, tier: 0 },
  { cx: 78, cy: -4, rx: 48, ry: 32, bank: 0, tier: 0 },
  { cx: 142, cy: -8, rx: 46, ry: 30, bank: 0, tier: 0 },
  { cx: 204, cy: -16, rx: 44, ry: 28, bank: 0, tier: 0 },
  // Sculpted foreground thunderhead puffs along Bank 0 rim (framing top-left cleanly without clipping the sword tip!)
  { cx: -10, cy: 62, rx: 36, ry: 26, bank: 0, tier: 1 },
  { cx: 36, cy: 40, rx: 32, ry: 24, bank: 0, tier: 1 },
  { cx: 88, cy: 24, rx: 30, ry: 20, bank: 0, tier: 1 },
  { cx: 140, cy: 14, rx: 28, ry: 18, bank: 0, tier: 1 },
  { cx: 186, cy: 2, rx: 26, ry: 16, bank: 0, tier: 1 },
  { cx: 226, cy: -2, rx: 24, ry: 18, bank: 0, tier: 1 },
  // 9:16 portrait overhead storm ceiling
  { cx: 40, cy: -58, rx: 112, ry: 54, bank: 0, tier: 0 },
  { cx: 164, cy: -66, rx: 104, ry: 52, bank: 0, tier: 0 },
  { cx: 268, cy: -88, rx: 98, ry: 50, bank: 0, tier: 0 },

  // Bank 1: Upper-Right Framing Storm Bank (tucked neatly at far right beside the high rift!)
  { cx: 492, cy: 42, rx: 52, ry: 46, bank: 1, tier: 0 },
  { cx: 468, cy: 84, rx: 36, ry: 32, bank: 1, tier: 1 },
  { cx: 472, cy: 12, rx: 32, ry: 26, bank: 1, tier: 1 },
  // 9:16 upper-right cloud continuation
  { cx: 472, cy: -56, rx: 94, ry: 58, bank: 1, tier: 0 },
  { cx: 386, cy: -94, rx: 90, ry: 50, bank: 1, tier: 0 },

  // Bank 2: Iconic Mid-Right Floating Cumulus Cloud Bank (sweeping diagonally across right-mid sky, open rift above & spires below!)
  { cx: 292, cy: 188, rx: 36, ry: 30, bank: 2, tier: 1 },
  { cx: 256, cy: 168, rx: 24, ry: 20, bank: 2, tier: 1 },
  { cx: 368, cy: 146, rx: 46, ry: 38, bank: 2, tier: 1 }, // Hero sunlit cumulus crown right under the glory rays!
  { cx: 424, cy: 176, rx: 44, ry: 36, bank: 2, tier: 1 },
  { cx: 334, cy: 178, rx: 36, ry: 30, bank: 2, tier: 0 },
  { cx: 466, cy: 156, rx: 48, ry: 40, bank: 2, tier: 0 },
  { cx: 518, cy: 186, rx: 66, ry: 52, bank: 2, tier: 0 }, // 16:9 far-right seamless continuation
  { cx: 544, cy: 126, rx: 64, ry: 48, bank: 2, tier: 0 },

  // Bank 3: Surging Lower-Right Abyssal Cloud Sea (rolling vapor banks filling the bottom-right chasm below the spires!)
  { cx: 214, cy: 310, rx: 32, ry: 26, bank: 3, tier: 1 },
  { cx: 264, cy: 326, rx: 38, ry: 30, bank: 3, tier: 1 },
  { cx: 308, cy: 294, rx: 34, ry: 28, bank: 3, tier: 1 },
  { cx: 354, cy: 306, rx: 40, ry: 32, bank: 3, tier: 1 },
  { cx: 416, cy: 296, rx: 42, ry: 34, bank: 3, tier: 1 },
  { cx: 464, cy: 318, rx: 46, ry: 36, bank: 3, tier: 1 },
  { cx: 294, cy: 364, rx: 78, ry: 46, bank: 3, tier: 0 },
  { cx: 404, cy: 366, rx: 94, ry: 52, bank: 3, tier: 0 },
  { cx: 530, cy: 324, rx: 82, ry: 60, bank: 3, tier: 0 }, // 16:9 extension
  // 9:16 deep abyssal storm sea continuing cleanly down to bottom edge
  { cx: 274, cy: 446, rx: 148, ry: 88, bank: 3, tier: 0 },
  { cx: 420, cy: 460, rx: 164, ry: 96, bank: 3, tier: 0 },
  { cx: 340, cy: 558, rx: 228, ry: 126, bank: 3, tier: 0 },
];

function evalCloudSample(rx: number, ry: number): { h: number; bank: number } {
  const wx = (fbm2(rx * 0.028, ry * 0.028, 21) - 0.5) * 14;
  const wy = (fbm2(rx * 0.028 + 9.4, ry * 0.028 + 4.2, 29) - 0.5) * 12;
  const px = rx + wx;
  const py = ry + wy;

  let d0 = 999, d1 = 999, d2 = 999, d3 = 999;
  let domeMax = 0;

  for (let i = 0; i < CLOUD_LOBES.length; i++) {
    const L = CLOUD_LOBES[i];
    const ux = (px - L.cx) / L.rx;
    const uy = (py - L.cy) / L.ry;
    const r2 = ux * ux + uy * uy;
    const d = (Math.sqrt(r2) - 1.0) * Math.min(L.rx, L.ry);
    if (L.bank === 0) d0 = smin(d0, d, 11.0);
    else if (L.bank === 1) d1 = smin(d1, d, 10.5);
    else if (L.bank === 2) d2 = smin(d2, d, 11.5);
    else d3 = smin(d3, d, 12.0);

    // Sculpted billowing cauliflower cumulus puff dome height
    if (L.tier === 1 && r2 < 1.0) {
      const puffH = Math.sqrt(1.0 - r2) * Math.min(L.rx, L.ry) * 0.52;
      if (puffH > domeMax) domeMax = puffH;
    }
  }

  let bestD = d0;
  let bank = 0;
  if (d1 < bestD) { bestD = d1; bank = 1; }
  if (d2 < bestD) { bestD = d2; bank = 2; }
  if (d3 < bestD) { bestD = d3; bank = 3; }

  const curl = (fbm2(rx * 0.056 + 3.1, ry * 0.056 + 8.7, 37) - 0.48) * 6.8;
  const dFinal = bestD + curl * ss(-18, 6, bestD);
  if (dFinal >= 0) return { h: 0, bank };

  const depthIn = -dFinal;
  const baseDome = Math.sqrt(depthIn * 22 + depthIn * depthIn * 0.07);
  const h = baseDome * 0.72 + domeMax * 0.72 + 2.6 * (fbm2(rx * 0.064, ry * 0.064, 43) - 0.5);
  return { h: Math.max(0.05, h), bank };
}

// ============================================================================
// 3. DISTANT ABYSSAL GOTHIC MOUNTAIN SPIRES (RISING BETWEEN MID & LOWER CLOUDS)
// ============================================================================
interface SpireDef {
  readonly x0: number;
  readonly peakY: number;
  readonly slopeL: number;
  readonly slopeR: number;
  readonly zBase: number;
}

const SPIRES: readonly SpireDef[] = [
  { x0: 256, peakY: 244, slopeL: 2.35, slopeR: 1.95, zBase: -134 },
  { x0: 306, peakY: 214, slopeL: 1.95, slopeR: 1.70, zBase: -142 },
  { x0: 356, peakY: 236, slopeL: 2.25, slopeR: 1.85, zBase: -148 },
  { x0: 408, peakY: 210, slopeL: 1.85, slopeR: 1.95, zBase: -152 },
  { x0: 456, peakY: 234, slopeL: 2.05, slopeR: 2.15, zBase: -156 },
];

function evalSpire(rx: number, ry: number): { hit: boolean; z: number; nx: number; ny: number; nz: number; aux: number; id: number } {
  let bestZ = -1e9;
  let bestId = -1;
  let bnx = 0, bny = -0.3, bnz = 0.9;
  let bAux = 0;

  for (let i = 0; i < SPIRES.length; i++) {
    const s = SPIRES[i];
    const dx = rx - s.x0;
    const ridgeWarp = 4.2 * (vnoise(ry * 0.075 + i * 3.7, 1.4, 51) - 0.5);
    const dRidge = dx - ridgeWarp;
    const edgeY = s.peakY + (dRidge < 0 ? -dRidge * s.slopeL : dRidge * s.slopeR) + 2.8 * (vnoise(rx * 0.11, ry * 0.06, 55 + i) - 0.5);
    if (ry <= edgeY) continue;
    const depthBelow = ry - edgeY;
    const z = s.zBase + Math.min(28, depthBelow * 0.22);
    if (z > bestZ) {
      bestZ = z;
      bestId = i;
      const sideSign = dRidge >= 0 ? 1 : -1;
      const facetNoise = (fbm2(rx * 0.09, ry * 0.09, 61 + i) - 0.5) * 0.24;
      const n = unit3(sideSign * 0.74 + facetNoise, -0.32 + facetNoise * 0.4, 0.58);
      bnx = n[0];
      bny = n[1];
      bnz = n[2];
      bAux = cl01((ry - s.peakY) / 115);
    }
  }
  return { hit: bestId >= 0, z: bestZ, nx: bnx, ny: bny, nz: bnz, aux: bAux, id: bestId };
}

// ============================================================================
// 4. MONUMENTAL RIVEN FOREGROUND CRAG (MATCHING BEFORE PLATE'S MIDLINE PINNACLE!)
// ============================================================================
const CRAG_PROFILE: readonly [number, number][] = [
  [-110, 260],
  [-60, 240],
  [-10, 228],
  [20, 212],
  [39, 221],
  [60, 200],
  [78, 207],
  [96, 189],
  [114, 194],
  [128, 181], // Towering hero summit pinnacle at exact Before-plate height (y = 181 = 50.3%!)
  [150, 182],
  [160, 193],
  [169, 208],
  [176, 236],
  [183, 266],
  [190, 300],
  [197, 336],
  [203, 368],
  [214, 435],
  [230, 525],
  [248, 640],
];

function cragTopY(rx: number): number {
  let baseY: number;
  if (rx <= CRAG_PROFILE[0][0]) {
    baseY = CRAG_PROFILE[0][1] + (CRAG_PROFILE[0][0] - rx) * 0.28;
  } else if (rx >= CRAG_PROFILE[CRAG_PROFILE.length - 1][0]) {
    return 1e9;
  } else {
    baseY = 1e9;
    for (let i = 1; i < CRAG_PROFILE.length; i++) {
      const [x0, y0] = CRAG_PROFILE[i - 1];
      const [x1, y1] = CRAG_PROFILE[i];
      if (rx <= x1) {
        const t = (rx - x0) / (x1 - x0);
        baseY = y0 + (y1 - y0) * t;
        break;
      }
    }
  }
  const footQuiet = 1 - 0.85 * ss(118, 129, rx) * (1 - ss(148, 158, rx));
  const jag = (fbm2(rx * 0.085, 4.2, 71) - 0.5) * 6.5 * footQuiet;
  return baseY + jag;
}

function evalCragHeight(rx: number, ry: number, topY: number): number {
  const below = ry - topY;
  const edgeDrop = ss(0, 22, below);

  // Monumental angular basalt cliff buttresses plunging steeply into the chasm
  const rib1 = exp(-sq((rx - 142 + below * 0.20) / 26)) * 28;
  const rib2 = exp(-sq((rx - 90 + below * 0.16) / 32)) * 22;
  const rib3 = exp(-sq((rx - 32 + below * 0.12) / 38)) * 18;
  const rib4 = exp(-sq((rx - 170 + below * 0.24) / 16)) * 18;

  // Crisp fractured granite cleavage planes (coherent angular stone relief)
  const f1 = 1 - Math.abs(vnoise(rx * 0.030 + ry * 0.012, ry * 0.022 - rx * 0.008, 79) * 2 - 1);
  const f2 = 1 - Math.abs(vnoise(rx * 0.056 + 11.4, ry * 0.044 + 6.2, 83) * 2 - 1);
  const f3 = vnoise(rx * 0.020, ry * 0.036, 73);
  const cleavage = f1 * f1 * 18 + f2 * f2 * 7.5 + f3 * 6.5;

  return (rib1 + rib2 + rib3 + rib4 + cleavage) * (0.36 + 0.64 * edgeDrop);
}

// ============================================================================
// 5. MAJESTIC SWEEPING 3D ARCHANGEL WINGS (FAITHFUL TO BEFORE PLATE'S SOARING SPAN!)
// ============================================================================
interface FeatherDef {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly cx: number;
  readonly cy: number;
  readonly width: number;
  readonly zAnchor: number;
  readonly zTip: number;
  readonly tier: number; // 0 = covert, 1 = secondary, 2 = primary
  readonly side: number; // -1 = left grand wing, +1 = right swept wing
  readonly idx: number;
}

const FEATHERS: FeatherDef[] = [];

function buildWings(): void {
  const addTier = (
    side: number,
    tier: number,
    count: number,
    a0x: number, a0y: number, a1x: number, a1y: number,
    t0x: number, t0y: number, t1x: number, t1y: number,
    bowAmt: number,
    w0: number, w1: number,
    zA: number, zT: number,
  ): void => {
    for (let i = 0; i < count; i++) {
      const f = count > 1 ? i / (count - 1) : 0.5;
      const ax = mix(a0x, a1x, f);
      const ay = mix(a0y, a1y, f);
      const arcLift = sin(f * PI) * (tier === 2 ? -14 : -7);
      const cxTip = mix(t0x, t1x, f) + side * sin(f * PI) * (tier === 2 ? 9 : 4.5);
      const cyTip = mix(t0y, t1y, f) + arcLift;
      const mx = (ax + cxTip) * 0.5;
      const my = (ay + cyTip) * 0.5;
      const dx = cxTip - ax;
      const dy = cyTip - ay;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const bow = bowAmt * (0.72 + 0.48 * (1 - f)) * side;
      const bx = mx + nx * bow;
      const by = my + ny * bow;
      const w = mix(w0, w1, f);
      const zOff = (tier === 0 ? 7.0 : tier === 1 ? 3.0 : -1.0) - f * 1.9;
      FEATHERS.push({
        ax, ay, bx, by, cx: cxTip, cy: cyTip,
        width: w,
        zAnchor: zA + zOff,
        zTip: zT + zOff,
        tier,
        side,
        idx: i,
      });
    }
  };

  // --- LEFT GRAND WING (sweeping high & broad into upper-left sky, matching Before plate's iconic arc!) ---
  addTier(-1, 2, 15, 125, 112, 118, 134, 46, 36, 94, 154, 15, 7.6, 5.2, -10, -20);
  addTier(-1, 1, 11, 130, 114, 124, 132, 74, 62, 104, 142, 9.5, 6.8, 5.0, -5, -12);
  addTier(-1, 0, 9, 134, 117, 128, 129, 102, 86, 116, 132, 5.5, 5.8, 4.6, 0, -5);

  // --- RIGHT SWEPT WING (arching proudly behind the raised blade, backlit by the blazing glory rift!) ---
  addTier(1, 2, 14, 150, 113, 154, 134, 218, 52, 184, 152, -13, 7.2, 5.0, -14, -24);
  addTier(1, 1, 10, 147, 115, 150, 132, 194, 76, 174, 140, -8.5, 6.4, 4.8, -9, -15);
  addTier(1, 0, 8, 144, 117, 147, 129, 172, 96, 162, 131, -5.0, 5.4, 4.4, -4, -9);
}
buildWings();

// ============================================================================
// 6. 3D SDF-SCULPTED ARCHANGEL SENTINEL (HEROIC 3/4 MARTIAL SILHOUETTE — NO CAPE!)
//    Positioned at exact Before-plate scale & crag summit (feet y=182, head y=102)
// ============================================================================
function sdCapsule3(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r0: number, r1: number,
): { d: number; t: number } {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const t = l2 > 1e-8 ? cl01((pax * bax + pay * bay + paz * baz) / l2) : 0;
  const dx = pax - bax * t;
  const dy = pay - bay * t;
  const dz = paz - baz * t;
  const r = r0 + (r1 - r0) * t;
  return { d: Math.hypot(dx, dy, dz) - r, t };
}

function sdEllipsoid3(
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

function evalArchangelSDF(px: number, py: number, pz: number): { d: number; mat: number; aux: number } {
  // Heroic knight-archangel proportions (broad armored chest, strong gorget, sculpted close-helm, athletic braced stance!)
  // 1) Sculpted V-taper Gothic Plate Cuirass (classic heroic torso proportions — zero stretched cylinder!)
  const chest = sdEllipsoid3(px, py, pz, 139.4, 123.0, 10.2, 10.6, 11.2, 8.2);
  const sternum = sdCapsule3(px, py, pz, 139.8, 115.5, 16.8, 139.4, 133.5, 14.8, 2.0, 1.4).d;
  let dArmor = smin(chest, sternum, 2.5);

  const waist = sdCapsule3(px, py, pz, 139.4, 129.5, 9.8, 139.5, 139.5, 9.4, 7.6, 6.8).d;
  dArmor = smin(dArmor, waist, 2.2);

  // Flared Gothic fauld & armored tasset skirt
  const tasset = sdCapsule3(px, py, pz, 139.5, 138.0, 9.4, 139.5, 152.0, 9.0, 7.2, 10.0).d;
  dArmor = smin(dArmor, tasset, 1.8);

  // Solid armored gorget & strong neck seated heroically between the pauldrons (no skinny giraffe neck!)
  const neck = sdCapsule3(px, py, pz, 139.5, 109.5, 9.8, 139.4, 116.5, 10.2, 4.1, 5.4).d;
  dArmor = smin(dArmor, neck, 1.8);

  // 2) Noble Sculpted Gothic Close-Helm / Armet (clean heroic knightly skull & subtle brow ridge — zero beak!)
  const helmDome = sdEllipsoid3(px, py, pz, 139.6, 103.2, 10.4, 5.8, 6.8, 6.4);
  const helmVisor = sdEllipsoid3(px, py, pz, 141.6, 104.2, 13.4, 3.6, 4.0, 3.4); // sleek subtle knightly visor face-guard
  const helmCrest1 = sdCapsule3(px, py, pz, 141.4, 97.2, 11.4, 137.8, 95.6, 9.6, 1.7, 1.6).d;
  const helmCrest2 = sdCapsule3(px, py, pz, 137.8, 95.6, 9.6, 133.8, 99.6, 7.2, 1.5, 0.9).d;
  let dHelm = smin(helmDome, helmVisor, 1.4);
  dHelm = smin(dHelm, smin(helmCrest1, helmCrest2, 1.2), 1.3);
  dArmor = smin(dArmor, dHelm, 1.5);

  // 3) Bold Layered Gothic Pauldrons framing the head heroically
  const paulL = sdEllipsoid3(px, py, pz, 128.2, 118.2, 9.8, 6.6, 5.6, 6.2);
  const paulR = sdEllipsoid3(px, py, pz, 150.2, 116.8, 10.6, 6.6, 5.6, 6.4);
  dArmor = smin(dArmor, paulL, 1.8);
  dArmor = smin(dArmor, paulR, 1.8);

  // 4) Raised Right Sword Arm thrust boldly upward-right toward the blazing rift
  const rUpper = sdCapsule3(px, py, pz, 150.4, 117.4, 10.6, 159.6, 108.4, 13.2, 4.0, 3.2).d;
  const rFore = sdCapsule3(px, py, pz, 159.6, 108.4, 13.2, 167.2, 95.8, 15.4, 3.2, 2.5).d;
  const rGaunt = sdEllipsoid3(px, py, pz, 167.8, 94.8, 15.8, 2.9, 3.1, 3.0);
  let dRArm = smin(rUpper, rFore, 1.3);
  dRArm = smin(dRArm, rGaunt, 1.1);
  dArmor = smin(dArmor, dRArm, 1.5);

  // 5) Left Arm held solidly along the armored left flank (strong natural silhouette, no spindly elbow bow!)
  const lUpper = sdCapsule3(px, py, pz, 128.0, 119.5, 9.6, 126.4, 133.5, 10.4, 3.9, 3.1).d;
  const lFore = sdCapsule3(px, py, pz, 126.4, 133.5, 10.4, 128.6, 146.5, 12.2, 3.0, 2.4).d;
  const lGaunt = sdEllipsoid3(px, py, pz, 129.0, 148.0, 12.6, 2.7, 2.8, 2.7);
  let dLArm = smin(lUpper, lFore, 1.3);
  dLArm = smin(dLArm, lGaunt, 1.1);
  dArmor = smin(dArmor, dLArm, 1.5);

  // 6) Athletic Braced Armored Legs planted solidly on the summit rock (y = 181..183)
  const lThigh = sdCapsule3(px, py, pz, 134.8, 149.0, 9.6, 132.0, 165.4, 11.4, 4.4, 3.5).d;
  const lKnee = sdEllipsoid3(px, py, pz, 132.0, 165.8, 12.0, 3.7, 3.9, 3.7);
  const lShin = sdCapsule3(px, py, pz, 132.0, 165.8, 11.2, 129.6, 181.2, 9.8, 3.3, 2.5).d;
  const lFoot = sdCapsule3(px, py, pz, 129.6, 181.4, 9.8, 126.2, 182.2, 12.0, 2.4, 1.8).d;
  let dLLeg = smin(lThigh, lKnee, 1.2);
  dLLeg = smin(dLLeg, lShin, 1.2);
  dLLeg = smin(dLLeg, lFoot, 1.1);

  const rThigh = sdCapsule3(px, py, pz, 144.2, 149.0, 10.0, 147.0, 165.6, 12.0, 4.4, 3.5).d;
  const rKnee = sdEllipsoid3(px, py, pz, 147.2, 166.0, 12.6, 3.7, 3.9, 3.7);
  const rShin = sdCapsule3(px, py, pz, 147.0, 166.0, 11.6, 149.6, 181.6, 10.4, 3.3, 2.5).d;
  const rFoot = sdCapsule3(px, py, pz, 149.6, 181.8, 10.4, 154.0, 182.8, 12.4, 2.4, 1.8).d;
  let dRLeg = smin(rThigh, rKnee, 1.2);
  dRLeg = smin(dRLeg, rShin, 1.2);
  dRLeg = smin(dRLeg, rFoot, 1.1);

  dArmor = smin(dArmor, dLLeg, 1.5);
  dArmor = smin(dArmor, dRLeg, 1.5);

  // 7) Gleaming Cruciform Archangelic Longsword soaring cleanly into the open celestial glory sky!
  const gx = 170.2, gy = 90.8, gz = 16.2;
  const tx = 208.5, ty = 26.5, tz = 19.0;
  const bx = tx - gx, by = ty - gy, bz = tz - gz;
  const bLen = Math.hypot(bx, by, bz);
  const ux = bx / bLen, uy = by / bLen, uz = bz / bLen;
  const vx = -uy, vy = ux, vz = 0;
  const wx = uy * vz - uz * vy;
  const wy = uz * vx - ux * vz;
  const wz = ux * vy - uy * vx;
  const wLen = Math.hypot(wx, wy, wz) || 1;
  const nwx = wx / wLen, nwy = wy / wLen, nwz = wz / wLen;

  const qx = px - gx, qy = py - gy, qz = pz - gz;
  const su = qx * ux + qy * uy + qz * uz;
  const sv = qx * vx + qy * vy + qz * vz;
  const sw = qx * nwx + qy * nwy + qz * nwz;

  const bladeT = cl01(su / bLen);
  const halfW = 2.6 * (1 - 0.34 * bladeT) * (1 - 0.86 * ss(0.82, 1.0, bladeT));
  const halfTh = 1.3 * (1 - 0.45 * bladeT);
  const dDiamond =
    (Math.abs(sv) / Math.max(0.26, halfW) + Math.abs(sw) / Math.max(0.20, halfTh) - 1.0) *
    Math.min(halfW, halfTh) *
    0.72;
  const dBlade = Math.max(dDiamond, Math.max(-su, su - bLen));

  const dGrip = sdCapsule3(px, py, pz, 169.6, 90.4, 15.9, 162.6, 102.0, 15.4, 1.45, 1.3).d;
  const dPommel = sdEllipsoid3(px, py, pz, 161.6, 103.6, 15.3, 2.3, 2.3, 2.3);
  const dGuardL = sdCapsule3(px, py, pz, 169.8, 90.0, 16.0, 162.2, 83.8, 16.6, 1.6, 0.95).d;
  const dGuardR = sdCapsule3(px, py, pz, 169.8, 90.0, 16.0, 178.2, 94.8, 16.6, 1.6, 0.95).d;
  const dGuardCenter = sdEllipsoid3(px, py, pz, 169.8, 90.0, 16.1, 2.3, 2.3, 2.1);
  let dHilt = smin(dGrip, dPommel, 0.8);
  dHilt = smin(dHilt, smin(dGuardL, dGuardR, 0.8), 0.8);
  dHilt = smin(dHilt, dGuardCenter, 0.8);

  let d = dArmor;
  let mat = M_ARMOR;
  let aux = 0;
  if (dHelm < dArmor + 0.15) aux = 0.85;
  if (dHilt < d) {
    d = dHilt;
    mat = M_HILT;
    aux = 0.85;
  }
  if (dBlade < d) {
    d = dBlade;
    mat = M_BLADE;
    aux = cl01(0.5 + sv / Math.max(0.35, halfW * 2));
  }
  return { d, mat, aux };
}

function archangelNormal(px: number, py: number, pz: number): V3 {
  const e = 0.30;
  const dx = evalArchangelSDF(px + e, py, pz).d - evalArchangelSDF(px - e, py, pz).d;
  const dy = evalArchangelSDF(px, py + e, pz).d - evalArchangelSDF(px, py - e, pz).d;
  const dz = evalArchangelSDF(px, py, pz + e).d - evalArchangelSDF(px, py, pz - e).d;
  return unit3(dx, dy, dz);
}

// ============================================================================
// MAIN RENDER PIPELINE
// ============================================================================
function render(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = width;
  const H = height;
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && passPeel === 'print';
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const pxPerRef = 1 / Math.max(1e-4, view.s);

  const SS = 2;
  const GW = W * SS;
  const GH = H * SS;
  const GN = GW * GH;

  const ZB = new Float32Array(GN);
  const NX = new Float32Array(GN);
  const NY = new Float32Array(GN);
  const NZ = new Float32Array(GN);
  const MAT = new Uint8Array(GN);
  const AUX = new Float32Array(GN);
  const SURF = new Int32Array(GN);
  const P1 = new Float32Array(GN);
  const P2 = new Float32Array(GN);
  const EDGE = new Float32Array(GN);

  const CL_H = new Float32Array(GN);
  const CR_H = new Float32Array(GN);

  ZB.fill(-1e9);

  // ==========================================================================
  // PASS 1A: SKY, DISTANT SPIRES, BAROQUE CLOUD BANKS & MIDLINE RIVEN CRAG
  // ==========================================================================
  for (let gy = 0; gy < GH; gy++) {
    const ry = view.oy + ((gy + 0.5) / SS) * view.s;
    const row = gy * GW;
    for (let gx = 0; gx < GW; gx++) {
      const rx = view.ox + ((gx + 0.5) / SS) * view.s;
      const idx = row + gx;

      // Default: Celestial Sky & High Rift Glory
      ZB[idx] = -260;
      NX[idx] = 0;
      NY[idx] = 0;
      NZ[idx] = 1;
      MAT[idx] = M_SKY;
      SURF[idx] = 0;
      // Fine, brooding Doré wood-engraving horizontal sky ruling bowing around the blazing rift
      const skyBow = 1.6 * sin((rx - LX) * 0.014) * exp(-sq((ry - LY) / 210));
      P1[idx] = (ry + skyBow) / 3.25;
      P2[idx] = (rx * 0.34 + ry * 0.94) / 4.8;

      // Distant Abyssal Mountain Spires
      const sp = evalSpire(rx, ry);
      if (sp.hit) {
        ZB[idx] = sp.z;
        NX[idx] = sp.nx;
        NY[idx] = sp.ny;
        NZ[idx] = sp.nz;
        MAT[idx] = M_SPIRE;
        AUX[idx] = sp.aux;
        SURF[idx] = 10 + sp.id;
        P1[idx] = (ry + 0.9 * sin(rx * 0.06)) / 3.20;
        P2[idx] = (rx * 0.48 + ry * 0.88) / 4.6;
      }

      // Multi-Depth Baroque Volumetric Storm-Cloud Banks
      const clS = evalCloudSample(rx, ry);
      if (clS.h > 0) {
        CL_H[idx] = clS.h;
        const cloudZ =
          clS.bank === 3
            ? -62 + clS.h * 1.15
            : clS.bank === 2
              ? -96 + clS.h * 1.12
              : clS.bank === 1
                ? -90 + clS.h * 1.08
                : -86 + clS.h * 1.08;
        if (cloudZ > ZB[idx]) {
          ZB[idx] = cloudZ;
          MAT[idx] = M_CLOUD;
          AUX[idx] = clS.h;
          SURF[idx] = 20 + clS.bank;
          // Silky curved latitude contour lines wrapping across each billowing thunderhead!
          const swell = clS.h * 0.32 + 1.6 * fbm2(rx * 0.032, ry * 0.032, 91);
          P1[idx] = (ry * 0.97 - rx * 0.10 + swell) / 3.30;
          P2[idx] = (ry * 0.72 + rx * 0.69 - swell * 0.45) / 4.8;
        }
      }

      // Monumental Midline Riven Foreground Crag
      const cTop = cragTopY(rx);
      if (ry > cTop) {
        const hC = evalCragHeight(rx, ry, cTop);
        CR_H[idx] = hC;
        const cragZ = -8 + hC * 0.85;
        if (cragZ > ZB[idx]) {
          ZB[idx] = cragZ;
          MAT[idx] = M_CRAG;
          AUX[idx] = cl01((ry - cTop) / 14);
          SURF[idx] = 30;
          const rockWarp = hC * 0.095;
          P1[idx] = (rx * 0.24 + ry * 0.97 + rockWarp) / 3.30;
          P2[idx] = (-rx * 0.28 + ry * 0.96 - rockWarp * 0.45) / 4.8;
        }
      }
    }
  }

  // PASS 1B: FAST BUFFER-DIFFERENTIATED 3D NORMALS FOR CLOUDS & CRAG
  const nScaleCl = 0.54 * pxPerRef * SS;
  const nScaleCr = 0.46 * pxPerRef * SS;
  for (let gy = 0; gy < GH; gy++) {
    const row = gy * GW;
    const rowU = Math.max(0, gy - 1) * GW;
    const rowD = Math.min(GH - 1, gy + 1) * GW;
    for (let gx = 0; gx < GW; gx++) {
      const idx = row + gx;
      const m = MAT[idx];
      if (m !== M_CLOUD && m !== M_CRAG) continue;
      const xL = Math.max(0, gx - 1);
      const xR = Math.min(GW - 1, gx + 1);
      const buf = m === M_CLOUD ? CL_H : CR_H;
      const sc = m === M_CLOUD ? nScaleCl : nScaleCr;
      const hx = (buf[row + xR] - buf[row + xL]) * sc;
      const hy = (buf[rowD + gx] - buf[rowU + gx]) * sc;
      const invL = 1 / Math.hypot(-hx, -hy, 1.0);
      NX[idx] = -hx * invL;
      NY[idx] = -hy * invL;
      NZ[idx] = invL;
    }
  }

  // ==========================================================================
  // PASS 2: SCULPTED 3D ARCHANGEL WINGS (SILKY LAYERED SERAPHIC PINIONS)
  // ==========================================================================
  for (let fi = 0; fi < FEATHERS.length; fi++) {
    const F = FEATHERS[fi];
    const pad = F.width + 4;
    const minRx = Math.min(F.ax, F.bx, F.cx) - pad;
    const maxRx = Math.max(F.ax, F.bx, F.cx) + pad;
    const minRy = Math.min(F.ay, F.by, F.cy) - pad;
    const maxRy = Math.max(F.ay, F.by, F.cy) + pad;
    const x0 = Math.max(0, Math.floor((minRx - view.ox) * pxPerRef * SS));
    const x1 = Math.min(GW - 1, Math.ceil((maxRx - view.ox) * pxPerRef * SS));
    const y0 = Math.max(0, Math.floor((minRy - view.oy) * pxPerRef * SS));
    const y1 = Math.min(GH - 1, Math.ceil((maxRy - view.oy) * pxPerRef * SS));
    if (x0 > x1 || y0 > y1) continue;

    const SEGS = 8;
    const sx = new Float32Array(SEGS + 1);
    const sy = new Float32Array(SEGS + 1);
    for (let s = 0; s <= SEGS; s++) {
      const t = s / SEGS;
      const mt = 1 - t;
      sx[s] = mt * mt * F.ax + 2 * mt * t * F.bx + t * t * F.cx;
      sy[s] = mt * mt * F.ay + 2 * mt * t * F.by + t * t * F.cy;
    }

    for (let gy = y0; gy <= y1; gy++) {
      const ry = view.oy + ((gy + 0.5) / SS) * view.s;
      const row = gy * GW;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = view.ox + ((gx + 0.5) / SS) * view.s;

        let bestD2 = 1e9;
        let bestT = 0;
        let bestS = 0;
        let bestTx = 1, bestTy = 0;
        for (let s = 0; s < SEGS; s++) {
          const xA = sx[s], yA = sy[s];
          const dx = sx[s + 1] - xA;
          const dy = sy[s + 1] - yA;
          const l2 = dx * dx + dy * dy + 1e-8;
          const u = cl01(((rx - xA) * dx + (ry - yA) * dy) / l2);
          const px = xA + dx * u;
          const py = yA + dy * u;
          const d2 = sq(rx - px) + sq(ry - py);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestT = (s + u) / SEGS;
            const invL = 1 / Math.sqrt(l2);
            bestTx = dx * invL;
            bestTy = dy * invL;
            bestS = (rx - px) * -bestTy + (ry - py) * bestTx;
          }
        }

        const env = sin(powPos(bestT, 0.72) * PI);
        const halfW = F.width * (0.30 + 0.75 * env) * (1 - 0.88 * ss(0.86, 1.0, bestT));
        if (halfW < 0.35) continue;
        const absS = Math.abs(bestS);
        if (absS > halfW) continue;

        const q = bestS / halfW;
        const arch = Math.sqrt(Math.max(0, 1 - q * q));
        const quillT = exp(-sq(q / 0.14)) * (1 - 0.65 * bestT);
        const fz = mix(F.zAnchor, F.zTip, bestT) + arch * 2.5 + quillT * 1.0;

        const idx = row + gx;
        if (fz <= ZB[idx]) continue;

        const barbPhase = bestT * 20 - absS * 0.32;
        const barbSlope = cos(barbPhase) * 0.08 * (1 - quillT);
        const nxPerp = -bestTy;
        const nyPerp = bestTx;
        const tilt = q * 0.70 + barbSlope * (q >= 0 ? 1 : -1);
        const n = unit3(nxPerp * tilt + bestTx * -0.16, nyPerp * tilt + bestTy * -0.16, Math.max(0.30, arch));

        ZB[idx] = fz;
        NX[idx] = n[0];
        NY[idx] = n[1];
        NZ[idx] = n[2];
        MAT[idx] = quillT > 0.58 ? M_WING_QUILL : M_WING_VANE;
        AUX[idx] = bestT;
        SURF[idx] = 50 + (F.side < 0 ? 0 : 40) + F.tier * 15 + F.idx;

        // Silky longitudinal feather vane burin strokes curving smoothly along every pinion
        P1[idx] = (q * 2.3 + bestT * 1.1) / 1.0;
        P2[idx] = (bestT * 9.5 + q * 1.4) / 1.0;
        const edgeProx = ss(0.80, 0.99, Math.abs(q));
        EDGE[idx] = Math.max(EDGE[idx], edgeProx * 0.78);
      }
    }
  }

  // ==========================================================================
  // PASS 3: RAYMARCHED 3D SDF ARCHANGEL SENTINEL & RAISED CRUCIFORM LONGSWORD
  // ==========================================================================
  {
    const x0 = Math.max(0, Math.floor((116 - view.ox) * pxPerRef * SS));
    const x1 = Math.min(GW - 1, Math.ceil((214 - view.ox) * pxPerRef * SS));
    const y0 = Math.max(0, Math.floor((18 - view.oy) * pxPerRef * SS));
    const y1 = Math.min(GH - 1, Math.ceil((188 - view.oy) * pxPerRef * SS));
    for (let gy = y0; gy <= y1; gy++) {
      const ry = view.oy + ((gy + 0.5) / SS) * view.s;
      const row = gy * GW;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = view.ox + ((gx + 0.5) / SS) * view.s;

        if (ry < 84 && rx < 154) continue;
        if (ry > 122 && rx > 164) continue;

        let pz = 30;
        let hit = false;
        let hitMat = M_ARMOR;
        let hitAux = 0;
        for (let step = 0; step < 34; step++) {
          const res = evalArchangelSDF(rx, ry, pz);
          if (res.d < 0.07) {
            hit = true;
            hitMat = res.mat;
            hitAux = res.aux;
            break;
          }
          pz -= Math.max(0.16, res.d);
          if (pz < -12) break;
        }
        if (!hit) continue;

        const idx = row + gx;
        if (pz <= ZB[idx]) continue;

        const n = archangelNormal(rx, ry, pz);
        ZB[idx] = pz;
        NX[idx] = n[0];
        NY[idx] = n[1];
        NZ[idx] = n[2];
        MAT[idx] = hitMat;
        AUX[idx] = hitAux;
        SURF[idx] = hitMat === M_BLADE ? 160 : hitMat === M_HILT ? 161 : 150;

        if (hitMat === M_BLADE) {
          P1[idx] = (rx * 0.84 + ry * 0.55) / 2.2;
          P2[idx] = (rx * 0.55 - ry * 0.84) / 6.0;
        } else {
          // Fine, subtle sculpted armor engraving lines (high chiaroscuro contrast, zero zebra belly stripes!)
          const bow = (1 - cl01(n[2])) * 1.4;
          P1[idx] = (ry * 0.96 + bow) / 2.65;
          P2[idx] = (rx * 0.85 + ry * 0.35) / 3.6;
        }
        EDGE[idx] = 0;
      }
    }
  }

  // ==========================================================================
  // PASS 4: SCREEN-SPACE AO, CAST SHADOWS, CHIAROSCURO TONE & GLASS-BOX PEELS
  // ==========================================================================
  const TONE = new Float32Array(GN);
  const CR = new Float32Array(GN);
  const CG = new Float32Array(GN);
  const CB = new Float32Array(GN);

  const tapNear = Math.max(1, Math.round(2.2 * pxPerRef * SS));
  const tapFar = Math.max(2, Math.round(5.8 * pxPerRef * SS));
  const shDx = Math.round(L_KEY[0] * 10 * pxPerRef * SS);
  const shDy = Math.round(L_KEY[1] * 10 * pxPerRef * SS);
  const shDx2 = Math.round(L_KEY[0] * 22 * pxPerRef * SS);
  const shDy2 = Math.round(L_KEY[1] * 22 * pxPerRef * SS);

  for (let gy = 0; gy < GH; gy++) {
    const ry = view.oy + ((gy + 0.5) / SS) * view.s;
    const row = gy * GW;
    for (let gx = 0; gx < GW; gx++) {
      const rx = view.ox + ((gx + 0.5) / SS) * view.s;
      const idx = row + gx;
      const m = MAT[idx];
      const z = ZB[idx];
      const nx = NX[idx];
      const ny = NY[idx];
      const nz = NZ[idx];
      const aux = AUX[idx];

      let ao = 1;
      let shadow = 1;
      if (m !== M_SKY) {
        const sampleZ = (ox: number, oy: number): number => {
          const sx = cl(gx + ox, 0, GW - 1);
          const sy = cl(gy + oy, 0, GH - 1);
          return ZB[sy * GW + sx];
        };
        let occ = 0;
        occ +=
          cl01((sampleZ(0, -tapNear) - z - 1.1) / 14) +
          cl01((sampleZ(0, tapNear) - z - 1.1) / 14) +
          cl01((sampleZ(-tapNear, 0) - z - 1.1) / 14) +
          cl01((sampleZ(tapNear, 0) - z - 1.1) / 14);
        occ +=
          0.62 *
          (cl01((sampleZ(-tapFar, -tapFar) - z - 2.4) / 28) +
            cl01((sampleZ(tapFar, -tapFar) - z - 2.4) / 28) +
            cl01((sampleZ(-tapFar, tapFar) - z - 2.4) / 28) +
            cl01((sampleZ(tapFar, tapFar) - z - 2.4) / 28));
        ao = cl(1 - 0.14 * occ, 0.30, 1.0);

        const s1 = cl01((sampleZ(shDx, shDy) - z - 4.5) / 18);
        const s2 = cl01((sampleZ(shDx2, shDy2) - z - 9.0) / 30);
        shadow = 1 - 0.44 * Math.max(s1, s2 * 0.72);
      }

      // ---- Pass Peel Stage 1: Base Tone ----
      if (passPeel === 'base_tone') {
        let r = PAPER[0] / 255, g = PAPER[1] / 255, b = PAPER[2] / 255;
        switch (m) {
          case M_SKY: {
            const dL = Math.hypot(rx - LX, ry - LY);
            const gGlow = exp(-dL / 120);
            r = mix(0.84, 0.97, gGlow);
            g = mix(0.80, 0.95, gGlow);
            b = mix(0.73, 0.91, gGlow);
            break;
          }
          case M_CLOUD: r = 0.62; g = 0.57; b = 0.51; break;
          case M_SPIRE: r = 0.52; g = 0.47; b = 0.42; break;
          case M_CRAG: r = 0.27; g = 0.23; b = 0.19; break;
          case M_WING_VANE: r = 0.87; g = 0.83; b = 0.76; break;
          case M_WING_QUILL: r = 0.96; g = 0.93; b = 0.87; break;
          case M_ARMOR: r = 0.42; g = 0.40; b = 0.39; break;
          case M_BLADE: r = 0.96; g = 0.95; b = 0.92; break;
          case M_HILT: r = 0.74; g = 0.64; b = 0.46; break;
        }
        CR[idx] = r;
        CG[idx] = g;
        CB[idx] = b;
        continue;
      }

      // ---- Pass Peel Stage 2: 3D Normals & Shadow ----
      if (passPeel === 'normals_shadow') {
        const sMod = m === M_SKY ? 0.92 : (0.48 + 0.52 * ao) * (0.68 + 0.32 * shadow);
        CR[idx] = (nx * 0.5 + 0.5) * sMod;
        CG[idx] = (ny * 0.5 + 0.5) * sMod;
        CB[idx] = (nz * 0.5 + 0.5) * sMod;
        continue;
      }

      // ---- Pass Peel Stage 3: Pure 3D Clay Geometry Relief ----
      if (passPeel === 'geometry') {
        if (m === M_SKY) {
          const dL = Math.hypot(rx - LX, ry - LY);
          const bgC = 0.12 + 0.18 * exp(-dL / 120) + 0.10 * beamAt(rx, ry, bodyEnergy);
          CR[idx] = bgC * 0.96;
          CG[idx] = bgC * 0.95;
          CB[idx] = bgC * 0.93;
        } else {
          const ndl = cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
          const rim = sq(cl01(1 - nz)) * cl01(nx * L_RIM[0] + ny * L_RIM[1] + 0.45);
          const clay = (0.14 + 0.66 * ndl * shadow) * ao + 0.24 * rim;
          CR[idx] = cl01(clay * 0.99);
          CG[idx] = cl01(clay * 0.97);
          CB[idx] = cl01(clay * 0.93);
        }
        continue;
      }

      // ---- Pass Peel Stage 4: Physical Chiaroscuro Luminance TONE[idx] ----
      const beam = beamAt(rx, ry, bodyEnergy);
      const dL = Math.hypot(rx - LX, ry - LY);
      const ndl = cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
      const ndf = cl01(nx * L_FILL[0] + ny * L_FILL[1] + nz * L_FILL[2]);
      const ndh = cl01(nx * H_KEY[0] + ny * H_KEY[1] + nz * H_KEY[2]);
      const rim = powPos(1 - cl01(nz), 1.9) * cl01(nx * 0.78 - ny * 0.44 + 0.30);

      let t = 0.5;
      if (m === M_SKY) {
        // Brooding apocalyptic tempest sky pierced by a tight blazing celestial sun-rift & piercing god-ray shafts!
        const sunOrb = 1.85 * exp(-sq(dL / 38)) + 0.34 * exp(-dL / 118);
        const dHero = Math.hypot((rx - 154) * 0.88, (ry - 102) * 1.08);
        const heroGlow = 0.22 * exp(-sq(dHero / 62));
        const stormEdge = 0.20 * ss(195, 345, ry) + 0.18 * ss(150, 8, rx) * ss(180, 30, ry);
        t = cl01(0.14 + sunOrb + 0.68 * beam + heroGlow - stormEdge - 0.08 * subBass);
      } else if (m === M_CLOUD) {
        // Heavy dark brooding Doré thunderheads with glowing silver-paper sunlit crowns facing the rift!
        const toLx = LX - rx;
        const toLy = LY - ry;
        const invDL = 1 / (Math.hypot(toLx, toLy, 65) || 1);
        const dirLit = cl01((nx * toLx + ny * toLy + nz * 65) * invDL);
        const prox = 0.32 + 0.68 * exp(-dL / 220);
        const silverRim = ss(8.5, 0.9, aux) * cl01(dirLit * 1.45 + 0.15) * prox * 0.62;
        const crownLit = powPos(dirLit, 1.38) * 0.72 * prox * (0.42 + 0.58 * ao);
        t = cl01(0.04 + crownLit + silverRim + 0.22 * beam - 0.08 * subBass);
      } else if (m === M_SPIRE) {
        // Shadowy gothic cathedral spires rising dimly out of the dark chasm mist, lit only on their rift-facing ridges
        const mist = ss(230, 355, ry) * 0.08;
        t = cl01(0.14 + 0.34 * powPos(ndl, 1.15) + 0.24 * beam + mist);
      } else if (m === M_CRAG) {
        // Monumental pitch-dark brooding basalt precipice with a sharp raking sunlit eastern summit crest!
        const ridgeSun = (1 - aux) * ss(72, 154, rx) * 0.58;
        const depthDark = 0.62 * ss(195, 340, ry);
        const dBoots = Math.hypot((rx - 140) * 0.78, (ry - 183) * 2.2);
        const bootShad = 1 - 0.56 * exp(-sq(dBoots / 14));
        t = cl01((0.02 + 0.48 * powPos(ndl, 1.25) * shadow * ao + ridgeSun + 0.12 * beam) * (1 - depthDark) * bootShad);
      } else if (m === M_WING_VANE || m === M_WING_QUILL) {
        // Dramatic tenebrous seraphic plumage: brooding dark shadowed coverts blazing into silver-etched sunlit pinion rims!
        const tipLum = 0.22 * powPos(aux, 1.2);
        const quillBoost = m === M_WING_QUILL ? 0.22 : 0;
        const backRim = 0.42 * rim + 0.22 * beam * aux;
        t = cl01(0.06 + 0.50 * powPos(ndl, 1.25) * shadow * ao + 0.08 * ndf + tipLum + quillBoost + backRim);
      } else if (m === M_BLADE) {
        // Blazing pure-white celestial greatsword cutting sharply against the dark storm sky!
        const facetT = aux > 0.45 ? 0.98 : 0.18 + 0.30 * ndl;
        t = cl01(facetT);
      } else if (m === M_HILT) {
        const spec = powPos(ndh, 16) * 0.62;
        t = cl01(0.18 + 0.52 * ndl * shadow * ao + spec + 0.26 * rim);
      } else {
        // Dramatic dark-steel Gothic plate armor with BLAZING sunlit right rim facing the celestial rift!
        const spec = powPos(ndh, 18) * 0.90;
        const riftRim = powPos(cl01(nx * 0.86 - ny * 0.35), 1.5) * 0.84;
        t = cl01(0.04 + 0.38 * powPos(ndl, 1.4) * shadow * ao + spec + riftRim + 0.24 * rim);
      }
      TONE[idx] = t;
    }
  }

  // ==========================================================================
  // PASS 5: REFINED GUSTAVE DORE CRISP SWELL-AND-TAPER BURIN ENGRAVING KERNEL
  // ==========================================================================
  if (passPeel === 'print') {
    const grad = (P: Float32Array, i: number, gx: number, gy: number): number => {
      const sId = SURF[i];
      const gxD =
        gx + 1 < GW && SURF[i + 1] === sId
          ? P[i + 1] - P[i]
          : gx > 0 && SURF[i - 1] === sId
            ? P[i] - P[i - 1]
            : 0.14;
      const gyD =
        gy + 1 < GH && SURF[i + GW] === sId
          ? P[i + GW] - P[i]
          : gy > 0 && SURF[i - GW] === sId
            ? P[i] - P[i - GW]
            : 0.14;
      const g = Math.hypot(gxD, gyD);
      return g < 0.06 ? 0.06 : g;
    };

    const burinLine = (phase: number, g: number, cov: number): number => {
      if (cov <= 0.002) return 0;
      const f = phase - Math.floor(phase);
      const d = Math.min(f, 1 - f);
      // Crisp, decisive copperplate burin cut edge
      const a = cl01(0.5 - (d - cov * 0.5) / Math.max(0.045, g * 0.66));
      return g > 0.38 ? mix(a, cov, ss(0.38, 0.60, g)) : a;
    };

    const pR = PAPER[0] / 255, pG = PAPER[1] / 255, pB = PAPER[2] / 255;
    const uR = UMBER[0] / 255, uG = UMBER[1] / 255, uB = UMBER[2] / 255;
    const iR = INK[0] / 255, iG = INK[1] / 255, iB = INK[2] / 255;

    for (let gy = 0; gy < GH; gy++) {
      const ry = view.oy + ((gy + 0.5) / SS) * view.s;
      const row = gy * GW;
      for (let gx = 0; gx < GW; gx++) {
        const rx = view.ox + ((gx + 0.5) / SS) * view.s;
        const idx = row + gx;
        const m = MAT[idx];
        const t = TONE[idx];
        const D = 1 - t;

        let ink = 0;
        const startD =
          m === M_SKY ? 0.14 : m === M_BLADE ? 0.14 : m === M_ARMOR ? 0.18 : m === M_CLOUD ? 0.12 : m === M_SPIRE ? 0.10 : 0.10;

        if (D > startD) {
          const g1 = grad(P1, idx, gx, gy);
          const normD = cl01((D - startD) / (0.88 - startD));
          const cov1 = normD * (m === M_SKY ? 0.88 : 0.90);
          const l1 = burinLine(P1[idx], g1, cov1);

          // Restrained acute-angle lozenge cross-hatch strictly in deep sculpted shadow turns
          let l2 = 0;
          const crossStart =
            m === M_SKY || m === M_SPIRE || m === M_ARMOR || m === M_HILT ? 0.82 : m === M_CRAG ? 0.72 : m === M_WING_VANE ? 0.74 : 0.70;
          if (D > crossStart) {
            const g2 = grad(P2, idx, gx, gy);
            const cov2 = cl01((D - crossStart) / (0.94 - crossStart)) * 0.48;
            l2 = burinLine(P2[idx], g2, cov2) * 0.74;
          }

          ink = 1 - (1 - l1) * (1 - l2);

          // Deep, brooding velvety Doré lampblack core shadows (carved white-line wood-engraving aesthetic!)
          const coreStart = m === M_SKY ? 0.76 : m === M_ARMOR ? 0.48 : m === M_CRAG ? 0.50 : m === M_CLOUD ? 0.56 : 0.62;
          const coreEnd = m === M_SKY ? 0.89 : m === M_ARMOR ? 0.66 : m === M_CRAG ? 0.68 : m === M_CLOUD ? 0.74 : 0.80;
          const coreBlack = ss(coreStart, coreEnd, D);
          ink = mix(ink, 1.0, coreBlack * 0.99);
        }

        // Crisp authoritative engraved silhouette & crease outlines on Archangel, sword, wings & crag ridge
        if (m >= M_CRAG) {
          let isOuterEdge = false;
          const checkN = (ni: number): boolean => {
            const nm = MAT[ni];
            if (m >= M_WING_VANE && nm < M_WING_VANE) return true;
            if (m >= M_ARMOR && nm < M_ARMOR) return true;
            if (m === M_BLADE && nm !== M_BLADE) return true;
            if (m === M_CRAG && nm < M_CRAG) return true;
            return false;
          };
          if (
            (gx > 0 && checkN(idx - 1)) ||
            (gx + 1 < GW && checkN(idx + 1)) ||
            (gy > 0 && checkN(idx - GW)) ||
            (gy + 1 < GH && checkN(idx + GW))
          ) {
            isOuterEdge = true;
          }
          if (isOuterEdge) {
            const keyInk = m === M_BLADE ? 0.88 : mix(0.94, 0.58, cl01(t));
            ink = Math.max(ink, keyInk);
          }
          if (EDGE[idx] > 0) {
            ink = Math.max(ink, EDGE[idx] * mix(0.90, 0.46, t));
          }
        }

        // Subtle drypoint rim on shadowed cloud outlines (sunlit crowns melt luminously into heaven)
        if (m === M_CLOUD && AUX[idx] < 1.9 && D > 0.28) {
          const rimInk = ss(1.9, 0.35, AUX[idx]) * ss(0.28, 0.62, D) * 0.56;
          ink = Math.max(ink, rimInk);
        }

        // Audio-reactive transient sunburst glint at the raised sword tip (207.5, 24.0)
        if (transient > 0.01) {
          const dsx = rx - 207.5;
          const dsy = ry - 24.0;
          const flare =
            (exp(-Math.abs(dsx) / (18 * transient + 2)) * exp(-Math.abs(dsy) / 1.4) +
              exp(-Math.abs(dsy) / (18 * transient + 2)) * exp(-Math.abs(dsx) / 1.4)) *
            transient;
          ink *= cl01(1 - flare * 1.4);
        }

        // Ultra-gentle archival cotton rag paper micro-grain (<= +-2 RGB)
        const paperGrain = (vnoise(rx * 0.42, ry * 0.42, 113) - 0.5) * 0.010;
        const pr = cl01(pR + paperGrain);
        const pg = cl01(pG + paperGrain * 0.96);
        const pb = cl01(pB + paperGrain * 0.88);

        const deepMix = ss(0.28, 0.80, ink);
        const inkR = mix(uR, iR, deepMix);
        const inkG = mix(uG, iG, deepMix);
        const inkB = mix(uB, iB, deepMix);

        CR[idx] = mix(pr, inkR, ink);
        CG[idx] = mix(pg, inkG, ink);
        CB[idx] = mix(pb, inkB, ink);
      }
    }
  }

  // ==========================================================================
  // PASS 6: 2x2 BOX DOWNSAMPLE TO TARGET RESOLUTION
  // ==========================================================================
  const N = W * H;
  const out = new Uint8Array(N * 4);
  for (let py = 0; py < H; py++) {
    const gy0 = py * SS;
    for (let px = 0; px < W; px++) {
      const gx0 = px * SS;
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        const rOff = (gy0 + sy) * GW + gx0;
        for (let sx = 0; sx < SS; sx++) {
          const c = rOff + sx;
          r += CR[c];
          g += CG[c];
          b += CB[c];
        }
      }
      const k = py * W + px;
      const edge = Math.max(Math.abs(px / Math.max(1, W) - 0.5) * 2, Math.abs(py / Math.max(1, H) - 0.5) * 2);
      const vig = passPeel === 'print' ? 1 - 0.020 * ss(0.86, 1.05, edge) : 1;
      out[k * 4] = cl(Math.round(r * 0.25 * vig * 255), 0, 255);
      out[k * 4 + 1] = cl(Math.round(g * 0.25 * vig * 255), 0, 255);
      out[k * 4 + 2] = cl(Math.round(b * 0.25 * vig * 255), 0, 255);
      out[k * 4 + 3] = 255;
    }
  }

  // ==========================================================================
  // PASS 7: ARCHIVAL COPPERPLATE PLATE-MARK BORDER & COLOPHON HUD (`hud !== false`)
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
    const mBot = Math.max(8, Math.round(H * 0.028));
    const mSide = Math.max(8, Math.round(W * 0.022));

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < mSide || x >= W - mSide || y < mTop || y >= H - mBot) {
          setPx(x, y, PAPER, 1);
        }
      }
    }

    const pmL = Math.max(2, mSide - 3);
    const pmR = Math.min(W - 3, W - mSide + 2);
    const pmT = Math.max(2, mTop - 3);
    const pmB = Math.min(H - 3, H - mBot + 2);
    for (let x = pmL; x <= pmR; x++) {
      setPx(x, pmT, PARCHMENT, 0.36);
      setPx(x, pmB, PARCHMENT, 0.28);
    }
    for (let y = pmT; y <= pmB; y++) {
      setPx(pmL, y, PARCHMENT, 0.36);
      setPx(pmR, y, PARCHMENT, 0.28);
    }

    const drawRect = (x0: number, y0: number, x1: number, y1: number, col: C3, a: number): void => {
      for (let x = x0; x <= x1; x++) {
        setPx(x, y0, col, a);
        setPx(x, y1, col, a);
      }
      for (let y = y0; y <= y1; y++) {
        setPx(x0, y, col, a);
        setPx(x1, y, col, a);
      }
    };
    drawRect(mSide, mTop, W - 1 - mSide, H - 1 - mBot, INK, 0.94);
    drawRect(mSide + 2, mTop + 2, W - 3 - mSide, H - 3 - mBot, UMBER, 0.45);

    const capPx = Math.max(5.5, Math.min(11, mTop * 0.46));
    const slugX = mSide + 1;
    const slugY = Math.max(2, Math.round((mTop - capPx) * 0.44));
    if (slugX + 95 < W) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'B06 // DORE-ETCH', [INK[0], INK[1], INK[2]], {
        capHeightPx: capPx,
        weight: 0.16,
        trackingFrac: 0.14,
      });
    }

    const swCols: readonly C3[] = [INK, UMBER, TAUPE, PARCHMENT];
    const chipW = Math.max(5, Math.round(Math.min(W, H) * 0.018));
    const chipH = Math.max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - mSide;
    const barLeft = barRight - swCols.length * chipW;
    const barTop = Math.max(2, Math.round((mTop - chipH) * 0.48));
    if (barLeft > slugX + 96) {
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
  code: 'B06',
  id: 'dore_engraving',
  title: 'Gustave Dore Contour Engraving',
  subject:
    'The Last Sentinel of the Riven Crag: a 3D SDF-sculpted winged Archangel in burnished Gothic plate armor and 3/4 sallet helm with layered soaring seraphic pinions standing atop a towering midline mountain precipice, raising a gleaming cruciform longsword toward a high celestial rift parting multi-depth baroque storm clouds with dramatic crepuscular god-rays and distant abyssal spires in continuous swell-and-taper burin contour engraving on archival rag paper',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => render(width, height, opts),
};
