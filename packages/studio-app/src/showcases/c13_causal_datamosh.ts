// C13 Causal Datamosh & Slice-Tear — "Iai at Tower 196" (v14 Visual Art Overhaul):
// A kasa-hatted ronin mid quick-draw rips a pirate-radio broadcast in half on a rain-slicked
// rooftop under a slit crimson sun and 3D lattice transmitter tower. Rebuilt on the full v14
// deterministic 3D stack while preserving the raw breakcore broadcast soul, canonical 5-ink
// palette (#08090F -> #241438 -> #FF3B2F -> #38F2FF -> #F4EFE6), slit crimson sun, Tower 196
// lattice spire, neon skyline & vertical sign, wet-roof mirror reflection, blazing iai blade
// crescent, causal P-frame motion-vector trails, 16px macroblock/DCT-basis corruption, slice-tear
// shear bands & pure 5-ink crimson/cyan chromatic split:
//   - Pass 1 (3D Sculpted SDF Ronin, Lattice Tower 196, Slit Sun, Skyline & Wet Rooftop Mirror):
//     * Raymarched 3D SDF Kasa-hatted Ronin in a low athletic rightward iai lunge: seated woven
//       bamboo kasa with radial ribs & braided rim shadowing the brow, chiseled 3/4-right jaw
//       & piercing cyan eye glint peeking beneath the eaves, wind-whipped double crimson scarf
//       streaming across the slit sun, angled samurai torso with crossed kimono lapels & cinched
//       obi sash, sweeping split haori coat tails with fluid drapery waves, rear arm bracing the
//       lacquered saya mouth with a cyan koiguchi draw-spark, front arm snapped forward with a
//       draped bell-curtain tamoto sleeve gripping the diamond-wrapped tsuka hilt, iron tsuba
//       guard & curved shinogi-zukuri katana blade, wide-braced hakama with longitudinal leg
//       pleats, and grounded kyahan-wrapped tabi sandals on the rain-slicked concrete deck.
//     * True 3D perspective 4-leg tapered steel lattice radio transmitter ("Tower 196") with
//       X-bracing bays, cantilevered broadcast deck, parabolic microwave dish, twin dipoles,
//       aviation beacons, and concentric pirate-radio signal pulse arcs.
//     * Deep crimson-to-bone slit broadcast sun, multi-depth cyber-noir skyline with lit neon
//       windows & tall vertical glyph sign on the right, spiral volumetric iai crescent arc,
//       slanted neon rain, and perspective rain-slicked wet-rooftop puddle mirror reflection.
//   - Pass 2 (Causal P-Frame Motion-Vector Bloom Trails): Resolution-independent 9-ref-px strips
//     dragging hot wake pixels leftward behind the lunging ronin/scarf/haori and bursting cyan-bone
//     motion trails forward past the katana tip & iai crescent without smearing the hero interior.
//   - Pass 3 (Causal 16-ref-px Macroblock Displacements, 8x8 DCT-Basis Ringing & Column Melts):
//     Targeted along the blade shock corridor, lunge wake, tower broadcast flank, and wet mirror
//     reflection with strict hero face/kasa/blade protection for razor-sharp silhouette clarity.
//   - Pass 4 (Hero-Aware Slice-Tear Shear Bands & Pure 5-Ink Crimson/Cyan Chromatic Split):
//     Iconic horizontal shear bands (including a signature blade-altitude tear shearing the right
//     vertical neon sign) + rhythmic `(y>>3)%7===0` kernel bands + zero-green 5-ink dispersion.
//   - Pass 5 (5-Ink Broadcast Grade, Clean Scanline Bite & Scaled Breakcore HUD): Harmonized
//     canonical 5-ink grading with pure #08090F void negative space, clean Gate 10 readability,
//     and bold >REC 00:01:96 / C13//MOSH / P-FRAME 0X0C MV>>> / 196BPM broadcast chrome.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  sin,
  cos,
  atan2,
  exp,
  pow,
  Xoshiro128,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions, type ShowcaseView } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL 5-INK PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical C13 paletteRamp: ['08090f', '241438', 'ff3b2f', '38f2ff', 'f4efe6']
const hex = (h: number): C3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const INK: C3 = hex(0x08090f);
const VIO: C3 = hex(0x241438);
const RED: C3 = hex(0xff3b2f);
const CYAN: C3 = hex(0x38f2ff);
const BONE: C3 = hex(0xf4efe6);

// Harmonized dark undertones strictly interpolated from the 5 canonical inks
const VIO_DEEP: C3 = [0.068, 0.044, 0.112];
const VIO_MID: C3 = [0.145, 0.082, 0.228];
const VIO_HI: C3 = [0.230, 0.130, 0.340];
const RED_DEEP: C3 = [0.62, 0.11, 0.15];

// Scene anchors in 480x360 reference coordinates
const GROUND_Y = 294;
const SUN_X = 180;
const SUN_Y = 148;
const SUN_R = 92;
const TOWER_X = 104;
const TOWER_TOP_Y = 56;
const TOWER_SPIRE_Y = 26;

// Ronin origin (feet rest solidly on GROUND_Y = 294)
const RX0 = 232;
const RY0 = GROUND_Y;

// Iai swept spiral crescent pivot (sweeps from scabbard waist up-right onto katana tip)
const PIV_X = 264;
const PIV_Y = 154;
const A_TIP = -0.065;
const A_START = 1.46;
const ARC_R_TIP = 160;

// Material IDs for 3D SDF multi-material shading & Glass-Box pass peels
const M_SKY = 0;
const M_SUN = 1;
const M_TOWER = 2;
const M_SKYLINE = 3;
const M_SIGN = 4;
const M_ROOF = 5;
const M_PARAPET = 6;
const M_KASA = 7;
const M_SKIN = 8;
const M_SCARF = 9;
const M_HAORI = 10;
const M_KIMONO = 11;
const M_OBI = 12;
const M_HAKAMA = 13;
const M_FOOT = 14;
const M_HILT = 15;
const M_TSUBA = 16;
const M_BLADE = 17;
const M_SAYA = 18;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const fract = (x: number): number => x - Math.floor(x);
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
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Lighting directions (screen-right = +X, screen-down = +Y, toward viewer = +Z)
const L_BLADE: V3 = unit3(0.84, -0.22, 0.49); // Electric cyan key flash from the iai crescent
const L_SUN: V3 = unit3(-0.88, -0.32, -0.35); // Blazing crimson back-rim from the slit sun
const L_SKY: V3 = unit3(0.10, -0.90, 0.42); // Subtle zenith rim for top kasa/shoulder facets
const H_BLADE: V3 = unit3(L_BLADE[0], L_BLADE[1], L_BLADE[2] + 1);
const H_SUN: V3 = unit3(L_SUN[0], L_SUN[1], L_SUN[2] + 1);

function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise2(x: number, y: number, s = 0): number {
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
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function fbm2(x: number, y: number, s = 0): number {
  return (
    0.54 * vnoise2(x, y, s) +
    0.30 * vnoise2(x * 2.07 + 7.3, y * 2.07 + 11.1, s + 3) +
    0.16 * vnoise2(x * 4.19 + 19.4, y * 4.19 + 5.7, s + 7)
  );
}

function sdCap3D(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ra: number, rb: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz || 1;
  const h = cl01((pax * bax + pay * bay + paz * baz) / denom);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}

function sdEll3D(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / (k1 || 1);
}

// Smooth organic draped cloth limb SDF (flattened cloth cross-section, asymmetric front/back
// drapery fullness, and subtle flowing fabric creases — zero round pipes & zero Lego boxes!)
function sdDrapedLimb(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rFrontA: number, rFrontB: number,
  rBackA: number, rBackB: number,
  zHalfA: number, zHalfB: number,
  foldAmp = 0.42,
): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const L = Math.hypot(dx, dy, dz) || 1;
  const tx = dx / L, ty = dy / L, tz = dz / L;
  const pLen = Math.hypot(dx, dy) || 1;
  // Screen-plane normal pointing to the "back/underside" vs "front/top" of the limb
  const ux = -dy / pLen, uy = dx / pLen;
  const qx = -tz * uy, qy = tz * ux, qz = tx * uy - ty * ux;
  const qLen = Math.hypot(qx, qy, qz) || 1;
  const vx = qx / qLen, vy = qy / qLen, vz = qz / qLen;

  const rx = px - ax, ry = py - ay, rz = pz - az;
  const t = rx * tx + ry * ty + rz * tz;
  const s = cl01(t / L);
  const uP = rx * ux + ry * uy;
  const uQ = rx * vx + ry * vy + rz * vz;

  // Asymmetric front (taut) vs back (draped/flared) cloth envelope!
  const rPos = mix(rFrontA, rFrontB, s);
  const rNeg = mix(rBackA, rBackB, s);
  const centerU = (rPos - rNeg) * 0.5;
  const halfW = Math.max(1.2, (rPos + rNeg) * 0.5);
  let halfZ = Math.max(1.2, mix(zHalfA, zHalfB, s));

  // Subtle organic longitudinal cloth drapery folds (2 soft flowing ridges, never zebra stripes!)
  if (foldAmp > 0) {
    const nu = cl((uP - centerU) / halfW, -1, 1);
    const fold = sin(nu * PI * 1.85 + s * 0.6) * (1 - nu * nu) * sstep(0.04, 0.25, s);
    halfZ += fold * foldAmp;
  }

  // Smooth elliptical-flattened cloth cross-section with seamless rounded end-joints (ZERO flat-cut
  // knee notches or shoulder rims, while keeping organic flattened tailored cloth proportions!)
  const tClamped = cl(t, 0, L);
  const dt = t - tClamped;
  const minR = Math.min(halfW, halfZ);
  const du = (uP - centerU) / halfW;
  const dq = uQ / halfZ;
  const dAx = dt / minR;
  const radN = Math.hypot(du, dq, dAx);
  return (radN - 1.0) * minR;
}

// ============================================================================
// 1. 3D SCULPTED SDF KASA-HATTED RONIN MID QUICK-DRAW ("IAI AT TOWER 196")
// ============================================================================
// Local coords: u = rx - RX0, v = ry - RY0 (v = 0 on rooftop deck, negative UP), z toward viewer (+Z).
const KASA_TILT = 0.23; // low predatory forward-right tilt casting deep brow shadow
const KASA_CT = cos(KASA_TILT);
const KASA_ST = sin(KASA_TILT);

// Precomputed curved katana spine points (sleek diamond-beveled shinogi-zukuri steel blade)
const BLADE_N = 8;
const BLADE_PTS = new Float32Array((BLADE_N + 1) * 4); // x, y, z, halfWidth
for (let i = 0; i <= BLADE_N; i++) {
  const t = i / BLADE_N;
  const omt = 1 - t;
  const bx = omt * omt * 105 + 2 * omt * t * 150 + t * t * 193;
  const by = omt * omt * -118.5 + 2 * omt * t * -131 + t * t * -150;
  const bz = mix(15.0, 17.5, t);
  const bw = mix(2.55, 0.55, powPos(t, 1.45));
  BLADE_PTS[i * 4] = bx;
  BLADE_PTS[i * 4 + 1] = by;
  BLADE_PTS[i * 4 + 2] = bz;
  BLADE_PTS[i * 4 + 3] = bw;
}

// Precomputed flat wind-whipped double crimson scarf ribbon spines streaming across the slit sun
const SCARF1_N = 14;
const SCARF1 = new Float32Array((SCARF1_N + 1) * 4);
for (let i = 0; i <= SCARF1_N; i++) {
  const t = i / SCARF1_N;
  const su = 22 - 168 * t;
  const sv = -124 - 22 * powPos(t, 0.85) + 11.5 * sin(t * 7.6 - 0.5) * powPos(t, 0.85);
  const sz = -2.0 - 6.0 * t + 4.8 * sin(t * 6.0 + 0.8) * t;
  const sr = mix(5.2, 1.1, powPos(t, 0.88));
  SCARF1[i * 4] = su;
  SCARF1[i * 4 + 1] = sv;
  SCARF1[i * 4 + 2] = sz;
  SCARF1[i * 4 + 3] = sr;
}

const SCARF2_N = 10;
const SCARF2 = new Float32Array((SCARF2_N + 1) * 4);
for (let i = 0; i <= SCARF2_N; i++) {
  const t = i / SCARF2_N;
  const su = 18 - 118 * t;
  const sv = -120 - 7 * t + 7.5 * sin(t * 6.8 + 1.4) * t;
  const sz = -5.5 - 4.0 * t - 3.5 * cos(t * 5.2) * t;
  const sr = mix(2.8, 0.75, t);
  SCARF2[i * 4] = su;
  SCARF2[i * 4 + 1] = sv;
  SCARF2[i * 4 + 2] = sz;
  SCARF2[i * 4 + 3] = sr;
}

interface SdfEval {
  d: number;
  mat: number;
}
const _sdfOut: SdfEval = { d: 1e6, mat: M_SKY };

// Flat ribbon segment distance (produces crisp flat silk scarf ribbons instead of round worms!)
function sdFlatRibbonSeg(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  ha: number, hb: number, thick: number,
): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz || 1));
  const rx = pax - bax * h;
  const ry = pay - bay * h;
  const rz = paz - baz * h;
  const hh = mix(ha, hb, h);
  const dXY = Math.hypot(rx, ry) - hh;
  const dZ = Math.abs(rz) - thick;
  return Math.hypot(Math.max(dXY, 0), Math.max(dZ, 0)) + Math.min(Math.max(dXY, dZ), 0) - 0.35;
}

function evalRoninSDF(u: number, v: number, z: number, out: SdfEval): void {
  let dBest = 1e6;
  let matBest = M_SKY;

  const take = (d: number, m: number): void => {
    if (d < dBest) {
      dBest = d;
      matBest = m;
    }
  };

  // --- A. WIDE LOW-SLUNG CONICAL WOVEN BAMBOO KASA (SEATED DEEP OVER BROW) ---
  if (v < -116 && v > -186 && u > -40 && u < 114) {
    const lx0 = u - 33.5;
    const ly0 = v + 141.5;
    const lz = z - 4.0;
    const kx = lx0 * KASA_CT + ly0 * KASA_ST;
    const ky = -lx0 * KASA_ST + ly0 * KASA_CT;
    const rad = Math.hypot(kx, lz);
    const R = 58.5;
    const H = 22.5;
    const rn = cl01(rad / R);
    // Concave sugegasa silhouette with fine woven bamboo grain
    const coneY = -H * powPos(1 - rn, 1.26) + 2.2 * rn * (1 - rn);
    const ang = atan2(lz, kx);
    const ribs = 0.28 * cos(ang * 30) * sstep(0.10, 0.30, rn) * sstep(1.0, 0.90, rn);
    const rings = 0.18 * sin(rn * PI * 11.0) * sstep(0.10, 0.25, rn);
    const shellThick = mix(2.1, 1.25, rn);
    const dCone = Math.hypot(Math.max(0, rad - R), Math.abs(ky - coneY + ribs + rings) - shellThick * 0.5) - 0.65;
    const dRim = Math.hypot(rad - R, ky - 0.2) - 1.3;
    const dApex = sdEll3D(kx, ky + H + 1.1, lz, 4.8, 2.3, 4.8);
    const dCap = sdEll3D(kx, ky + H - 0.9, lz, 8.8, 2.8, 8.8);
    const dCrownFit = sdEll3D(kx, ky + 4.5, lz, 11.8, 6.0, 11.0);
    const dKasa = smin(Math.min(dCone, dRim), Math.min(dApex, Math.min(dCap, dCrownFit)), 1.0);
    take(dKasa, M_KASA);
  }

  // --- B. CHISELED 3/4-RIGHT JAW UNDER SHADOWED EAVES + WINDSWEPT HAIR LOCKS ---
  if (v < -114 && v > -148 && u > 12 && u < 56) {
    const dHeadCore = sdEll3D(u - 32.5, v + 137.0, z - 3.5, 9.2, 9.0, 9.0);
    const dJaw = sdCap3D(u, v, z, 31.5, -135.5, 4.0, 41.2, -129.2, 5.2, 5.4, 2.6);
    const dNose = sdCap3D(u, v, z, 40.8, -136.2, 5.6, 43.8, -132.8, 6.0, 1.3, 0.85);
    const dNeck = sdCap3D(u, v, z, 28.5, -131.0, 2.0, 23.5, -119.5, 1.5, 5.2, 5.8);
    let dHead = smin(dHeadCore, dJaw, 1.5);
    dHead = smin(dHead, dNose, 0.65);
    dHead = smin(dHead, dNeck, 1.6);
    take(dHead, M_SKIN);

    // Windswept dark hair locks flicking backward-left from beneath the rear kasa eaves
    const dHair1 = sdCap3D(u, v, z, 24.5, -137.5, 2.0, 13.5, -129.5, 3.0, 3.2, 0.7);
    const dHair2 = sdCap3D(u, v, z, 26.5, -135.5, 7.0, 18.5, -128.0, 7.6, 2.0, 0.6);
    take(Math.min(dHair1, dHair2), M_HAORI);
  }

  // --- C. FLAT SILK DOUBLE CRIMSON SCARF STREAMING ACROSS THE SLIT SUN ---
  if (u > -158 && u < 48 && v > -176 && v < -104) {
    // Snug layered silk neck-scarf wrap tucking seamlessly into kimono collar
    let dScarf = sdEll3D(u - 24.5, v + 123.5, z - 2.0, 11.4, 6.0, 9.8) + 0.35 * sin((v + 124) * 1.55);
    for (let i = 0; i < SCARF1_N; i++) {
      const o = i * 4;
      const dSeg = sdFlatRibbonSeg(
        u, v, z,
        SCARF1[o], SCARF1[o + 1], SCARF1[o + 2],
        SCARF1[o + 4], SCARF1[o + 5], SCARF1[o + 6],
        SCARF1[o + 3], SCARF1[o + 7], 1.1,
      );
      if (dSeg < dScarf) dScarf = dSeg;
    }
    for (let i = 0; i < SCARF2_N; i++) {
      const o = i * 4;
      const dSeg = sdFlatRibbonSeg(
        u, v, z,
        SCARF2[o], SCARF2[o + 1], SCARF2[o + 2],
        SCARF2[o + 4], SCARF2[o + 5], SCARF2[o + 6],
        SCARF2[o + 3], SCARF2[o + 7], 0.85,
      );
      if (dSeg < dScarf) dScarf = dSeg;
    }
    take(dScarf, M_SCARF);
  }

  // --- D. ORGANIC ATHLETIC SAMURAI TORSO, FLUID HAORI CAPE & WIND-SWEPT TAMOTO SLEEVE ---
  if (u > -114 && u < 114 && v > -134 && v < -32) {
    // Lean athletic V-tapered samurai torso leaning 30 deg forward into the draw (seamless rounded shoulder/hip flow!)
    const dTorso = sdDrapedLimb(u, v, z, 2.0, -78.0, 0.5, 24.5, -118.5, 2.2, 10.6, 15.0, 10.6, 14.0, 9.2, 11.4, 0.28);
    // Natural sloped athletic shoulders & draped kimono shoulder-line
    const dShR = sdCap3D(u, v, z, 22.0, -119.5, 2.5, 37.5, -114.5, 7.8, 7.0, 6.8);
    const dShL = sdCap3D(u, v, z, 20.5, -119.0, 0.0, 5.5, -113.5, -6.5, 6.8, 6.6);

    // Flush-seated crossed kimono V-collar (`eri`) hugging the upper chest cleanly (zero floating pill!)
    const dCollarR = sdCap3D(u, v, z, 28.5, -119.5, 6.8, 15.5, -94.5, 9.4, 2.4, 1.8);
    const dCollarL = sdCap3D(u, v, z, 16.0, -118.5, 5.8, 21.5, -100.0, 8.8, 2.1, 1.6);

    // SWEEPING WIND-BLOWN SAMURAI `HAORI` MANTLE flowing organically off his upper back shoulder!
    // Smooth fluid silk S-wave billows (NO hard striped zebra lines!)
    let dCoat = 1e6;
    if (u < 24 && u > -112 && v > -124 && v < -38) {
      const ct = cl01((18.0 - u) / 124.0);
      const topEdge = -117.5 + 22.5 * powPos(ct, 1.32) - 3.8 * sin(ct * 4.4) * ct;
      const botEdge = -54.0 - 15.0 * powPos(ct, 0.86) + 5.6 * sin(ct * 6.4 + 0.5) * powPos(ct, 0.78);
      const midV = (topEdge + botEdge) * 0.5;
      const halfH = Math.max(0.6, (botEdge - topEdge) * 0.5);
      // Gentle fluid sinusoidal silk drapery wave (organic curved normal shading!)
      const silkWave = 2.2 * sin((v - midV) * 0.11 - ct * 3.4);
      const waveZ = -4.2 - 3.2 * sin(ct * 4.2) + silkWave;
      const clothThick = mix(4.2, 1.25, powPos(ct, 0.68));
      const dV = Math.abs(v - midV) - halfH;
      const dZ = Math.abs(z - waveZ) - clothThick;
      const notch = 9.0 * sin((v + 74) * 0.22) + 3.5 * cos((v + 60) * 0.48);
      const dTip = -102.0 + notch - u;
      const dRoot = u - 19.0;
      dCoat =
        Math.hypot(Math.max(0, dV), Math.max(0, dZ), Math.max(0, dTip), Math.max(0, dRoot)) +
        Math.min(Math.max(dV, dZ, dTip, dRoot), 0) - 0.55;
    }

    // FRONT (RIGHT) SWORD-DRAWING ARM: athletic slight elbow flex + slender wrapped `kote` forearm!
    const dUpperR = sdDrapedLimb(u, v, z, 36.0, -115.5, 7.5, 62.5, -111.5, 11.5, 6.2, 5.2, 6.8, 5.6, 6.2, 5.2, 0.20);
    const dForeR = sdCap3D(u, v, z, 61.5, -111.5, 11.5, 94.5, -115.5, 14.5, 4.6, 3.2)
      + 0.18 * sin((u - 62) * 1.25);

    // FLUID WIND-SWEPT KIMONO `TAMOTO` SLEEVE curving organically backward-left beneath the thrusting arm!
    // Softly swept silk pouch with graceful curved trailing tip — zero rectangular cardboard block!
    let dTamotoR = 1e6;
    if (u > 22 && u < 76 && v > -118 && v < -74) {
      const st = cl01((u - 30.0) / 42.0);
      const topS = mix(-114.0, -112.0, st);
      // Graceful curved silk sleeve pocket deepest under shoulder/upper-arm, sweeping backward with momentum!
      const drop = 27.0 * sin(powPos(st, 0.72) * PI) * (1.05 - 0.25 * st);
      const botS = topS + drop;
      const midS = (topS + botS) * 0.5;
      const hhS = Math.max(0.4, (botS - topS) * 0.5);
      // Natural curved wind-sweep trailing leftward as the sleeve hangs lower!
      const sweepShift = powPos(cl01((v - topS) / 28.0), 1.3) * 11.0;
      const uLocal = u + sweepShift;
      const szCenter = mix(8.2, 11.6, st) + 1.2 * sin(st * PI * 2.0);
      const sThick = mix(4.6, 2.0, st) * (0.55 + 0.45 * cl01((botS - v) / Math.max(4, drop)));
      const dV = Math.abs(v - midS) - hhS;
      const dZ = Math.abs(z - szCenter) - sThick;
      const dX = Math.max(32.0 - uLocal, uLocal - 70.0);
      dTamotoR =
        Math.hypot(Math.max(0, dV), Math.max(0, dZ), Math.max(0, dX)) +
        Math.min(Math.max(dV, dZ, dX), 0) - 0.9;
    }

    // Sculpted gripping sword-hand & wrapped wrist
    const dHandR = sdEll3D(u - 97.5, v + 116.2, z - 15.0, 5.2, 4.4, 4.8);

    // REAR (LEFT) SCABBARD-BRACING ARM tucked naturally onto the saya mouth at hip
    const dUpperL = sdCap3D(u, v, z, 6.0, -113.5, -6.5, -13.5, -91.5, -6.0, 6.6, 5.6);
    const dForeL = sdCap3D(u, v, z, -13.5, -91.5, -6.0, 9.5, -78.5, 2.5, 5.0, 3.8);
    const dSleeveL = sdCap3D(u, v, z, -3.5, -102.5, -6.5, -19.5, -79.5, -5.5, 6.4, 3.4);

    let dHaori = smin(dTorso, dShR, 3.2);
    dHaori = smin(dHaori, dShL, 3.2);
    dHaori = smin(dHaori, dCoat, 4.0);
    dHaori = smin(dHaori, dUpperR, 2.6);
    dHaori = smin(dHaori, dTamotoR, 2.6);
    dHaori = smin(dHaori, dUpperL, 2.6);
    dHaori = smin(dHaori, dForeL, 2.0);
    dHaori = smin(dHaori, dSleeveL, 2.4);
    take(dHaori, M_HAORI);

    take(dForeR, M_HILT);
    take(Math.min(dCollarR, dCollarL), M_KIMONO);
    take(dHandR, M_SKIN);
  }

  // --- E. CINCHED WRAPPED SILK `OBI` WAIST SASH ---
  if (u > -22 && u < 24 && v > -86 && v < -66) {
    // Sleek tailored silk sash cinching the waist cleanly (organic curved band, subtle wrap folds)
    const obiRibs = 0.28 * sin((v + 77.0) * 1.45);
    const dObi = sdEll3D(u - 1.5, v + 76.5, z - 0.8, 14.2, 6.8, 11.2) + obiRibs;
    take(dObi, M_OBI);
  }

  // --- F. KATANA (DIAMOND-WRAPPED TSUKA, IRON TSUBA, FACETED SHINOGI BLADE) & LACQUERED SAYA ---
  if (u > -112 && u < 200 && v > -162 && v < -44) {
    const hAx = 76.5, hAy = -112.5, hAz = 13.5;
    const hBx = 103.5, hBy = -118.0, hBz = 15.0;
    const pax = u - hAx, pay = v - hAy, paz = z - hAz;
    const bax = hBx - hAx, bay = hBy - hAy, baz = hBz - hAz;
    const hh = cl01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
    const wrap = 0.28 * sin(hh * 26.0) * sstep(0.06, 0.14, hh) * sstep(0.95, 0.86, hh);
    const dHilt = Math.hypot(pax - bax * hh, pay - bay * hh, paz - baz * hh) - (2.75 - 0.25 * hh + wrap);
    take(dHilt, M_HILT);

    const tx = u - 105.0, ty = v + 118.4, tz = z - 15.0;
    const along = tx * 0.96 + ty * -0.27 + tz * 0.06;
    const rad = Math.sqrt(Math.max(0, tx * tx + ty * ty + tz * tz - along * along));
    const dTsuba = Math.hypot(Math.max(0, rad - 5.2), Math.max(0, Math.abs(along) - 0.85)) - 0.55;
    take(dTsuba, M_TSUBA);

    if (u > 102 && u < 198 && v > -158 && v < -112) {
      let dBlade = 1e6;
      for (let i = 0; i < BLADE_N; i++) {
        const o = i * 4;
        const dSeg = sdFlatRibbonSeg(
          u, v, z,
          BLADE_PTS[o], BLADE_PTS[o + 1], BLADE_PTS[o + 2],
          BLADE_PTS[o + 4], BLADE_PTS[o + 5], BLADE_PTS[o + 6],
          BLADE_PTS[o + 3], BLADE_PTS[o + 7], 0.85,
        );
        if (dSeg < dBlade) dBlade = dSeg;
      }
      take(dBlade, M_BLADE);
    }

    if (u > -110 && u < 20 && v > -88 && v < -44) {
      const sAx = 10.5, sAy = -78.0, sAz = 3.5;
      const sBx = -104.0, sBy = -51.5, sBz = -7.5;
      const spx = u - sAx, spy = v - sAy, spz = z - sAz;
      const sbx = sBx - sAx, sby = sBy - sAy, sbz = sBz - sAz;
      const sh = cl01((spx * sbx + spy * sby + spz * sbz) / (sbx * sbx + sby * sby + sbz * sbz));
      const sori = -3.8 * sh * (1 - sh);
      const dSaya = Math.hypot(spx - sbx * sh, spy - (sby * sh + sori), spz - sbz * sh) - mix(3.1, 2.2, sh);
      take(dSaya, M_SAYA);

      const dCord = sdCap3D(u, v, z, -24.0, -69.5, 0.5, -56.0, -56.0, 2.5, 1.0, 0.6);
      take(dCord, M_SCARF);
    }
  }

  // --- G. FLOWING DRAPED SAMURAI `HAKAMA`, SLENDER `KYAHAN` SHINS & SCULPTED SANDALS ---
  if (u > -100 && u < 92 && v > -78 && v < 4.5) {
    // FRONT (RIGHT) LUNGING HAKAMA LEG:
    // Seamless rounded knee bend — taut athletic leading edge, wide billowing flared trouser-skirt behind!
    const dThighR = sdDrapedLimb(u, v, z, 3.0, -71.0, 3.5, 46.5, -46.5, 9.0, 13.5, 12.0, 15.8, 15.2, 10.6, 10.4, 0.45);
    const dShinR = sdDrapedLimb(u, v, z, 46.5, -46.5, 9.0, 56.5, -13.5, 9.2, 12.0, 14.5, 15.2, 20.8, 10.4, 11.8, 0.52);
    let dLegR = smin(dThighR, dShinR, 5.2);
    // Crisp naturally curved wind-rippled hakama hem above slender wrapped ankle
    const hemR = v + 15.2 - 1.6 * sin((u - 50) * 0.22) - (u - 52) * 0.08;
    dLegR = smax(dLegR, hemR, 1.3);

    // BACK (LEFT) BRACED HAKAMA LEG:
    // Seamless taut lunge stretch with fluid flared lower hakama cuff!
    const dThighL = sdDrapedLimb(u, v, z, -4.5, -70.5, -2.5, -41.5, -39.5, -4.5, 14.8, 13.5, 12.5, 11.4, 10.2, 9.6, 0.42);
    const dShinL = sdDrapedLimb(u, v, z, -41.5, -39.5, -4.5, -70.0, -13.5, -4.8, 13.5, 18.6, 11.4, 13.4, 9.6, 10.8, 0.48);
    let dLegL = smin(dThighL, dShinL, 5.2);
    const hemL = v + 15.0 - 1.5 * sin((u + 68) * 0.22) + (u + 66) * 0.07;
    dLegL = smax(dLegL, hemL, 1.3);

    // Continuous fluid draped hakama hip-skirt seamlessly joining waist & both legs!
    const dHipSkirt = sdEll3D(u - 1.5, v + 65.5, z - 0.8, 17.8, 12.5, 11.8);
    const dHakama = smin(dHipSkirt, smin(dLegR, dLegL, 4.5), 5.2);
    take(dHakama, M_HAKAMA);

    // SLENDER WRAPPED `KYAHAN` SHINS & SCULPTED `WARAJI` / `TABI` BOOTS grounded firmly at v = 0!
    if (v > -19) {
      const dShinWrapR = sdCap3D(u, v, z, 55.5, -18.0, 9.2, 57.5, -3.2, 9.6, 5.0, 4.1) + 0.16 * sin(v * 1.45);
      const dShinWrapL = sdCap3D(u, v, z, -67.0, -18.0, -4.8, -73.0, -3.2, -4.6, 4.8, 3.9) + 0.16 * sin(v * 1.45);
      take(Math.min(dShinWrapR, dShinWrapL), M_HILT);

      const dFootR = sdDrapedLimb(u, v, z, 52.0, -2.8, 9.4, 75.5, -1.8, 10.3, 4.0, 2.2, 2.4, 1.8, 4.6, 3.6, 0.0);
      const dFootL = sdDrapedLimb(u, v, z, -83.5, -1.9, -4.8, -62.0, -2.8, -4.4, 2.2, 3.8, 1.8, 2.4, 3.6, 4.4, 0.0);
      take(smax(Math.min(dFootR, dFootL), v - 0.25, 0.45), M_FOOT);
    }
  }

  out.d = dBest;
  out.mat = matBest;
}

const _nTmp: SdfEval = { d: 0, mat: 0 };
function roninNormal(u: number, v: number, z: number): V3 {
  const e = 0.34;
  evalRoninSDF(u + e, v, z, _nTmp); const dx1 = _nTmp.d;
  evalRoninSDF(u - e, v, z, _nTmp); const dx0 = _nTmp.d;
  evalRoninSDF(u, v + e, z, _nTmp); const dy1 = _nTmp.d;
  evalRoninSDF(u, v - e, z, _nTmp); const dy0 = _nTmp.d;
  evalRoninSDF(u, v, z + e, _nTmp); const dz1 = _nTmp.d;
  evalRoninSDF(u, v, z - e, _nTmp); const dz0 = _nTmp.d;
  return unit3(dx1 - dx0, dy1 - dy0, dz1 - dz0);
}

function roninShadow(u: number, v: number, z: number, lDir: V3): number {
  let sh = 1.0;
  let t = 2.4;
  for (let i = 0; i < 12; i++) {
    evalRoninSDF(u + lDir[0] * t, v + lDir[1] * t, z + lDir[2] * t, _nTmp);
    const h = _nTmp.d;
    sh = Math.min(sh, cl01((6.2 * h) / t));
    if (sh < 0.05) return 0.05;
    t += cl(h, 2.4, 15.0);
    if (t > 82.0) break;
  }
  return sh;
}

function roninAO(u: number, v: number, z: number, n: V3): number {
  let occ = 0;
  let w = 0.56;
  for (let i = 1; i <= 3; i++) {
    const h = i * 3.2;
    evalRoninSDF(u + n[0] * h, v + n[1] * h, z + n[2] * h, _nTmp);
    occ += w * cl01((h - _nTmp.d) / h);
    w *= 0.52;
  }
  return cl01(1 - occ * 0.85);
}

interface RoninHit {
  hit: boolean;
  z: number;
  mat: number;
  nx: number;
  ny: number;
  nz: number;
  ao: number;
  shBlade: number;
  shSun: number;
}
const _rHit: RoninHit = { hit: false, z: -1e9, mat: M_SKY, nx: 0, ny: 0, nz: 1, ao: 1, shBlade: 1, shSun: 1 };

function traceRonin(rx: number, ry: number, out: RoninHit, fullLight: boolean): void {
  const u = rx - RX0;
  const v = ry - RY0;
  if (u < -158 || u > 200 || v < -190 || v > 5.0) {
    out.hit = false;
    return;
  }
  let z = 62.0;
  const zMin = -28.0;
  const maxSteps = fullLight ? 48 : 34;
  for (let step = 0; step < maxSteps; step++) {
    evalRoninSDF(u, v, z, _sdfOut);
    if (_sdfOut.d < 0.18) {
      out.hit = true;
      out.z = z;
      out.mat = _sdfOut.mat;
      if (fullLight) {
        const n = roninNormal(u, v, z);
        out.nx = n[0];
        out.ny = n[1];
        out.nz = n[2];
        out.ao = roninAO(u, v, z, n);
        out.shBlade = roninShadow(u + n[0] * 0.9, v + n[1] * 0.9, z + n[2] * 0.9, L_BLADE);
        out.shSun = roninShadow(u + n[0] * 0.9, v + n[1] * 0.9, z + n[2] * 0.9, L_SUN);
      }
      return;
    }
    z -= _sdfOut.d * 0.92;
    if (z < zMin) break;
  }
  out.hit = false;
}

function roninBaseAlbedo(mat: number, u: number, v: number, z: number, out: Float32Array): void {
  switch (mat) {
    case M_KASA: {
      const ang = atan2(z - 4.0, u - 35.0);
      const rib = 0.5 + 0.5 * cos(ang * 24);
      const t = 0.16 + 0.22 * rib;
      out[0] = mix(VIO_DEEP[0], VIO_HI[0], t);
      out[1] = mix(VIO_DEEP[1], VIO_HI[1], t);
      out[2] = mix(VIO_DEEP[2], VIO_HI[2], t);
      return;
    }
    case M_SKIN:
      out[0] = mix(VIO_MID[0], BONE[0], 0.30);
      out[1] = mix(VIO_MID[1], BONE[1], 0.26);
      out[2] = mix(VIO_MID[2], BONE[2], 0.30);
      return;
    case M_SCARF: {
      const fold = 0.5 + 0.5 * sin(u * 0.16 + v * 0.12);
      out[0] = mix(RED_DEEP[0], RED[0], 0.55 + 0.45 * fold);
      out[1] = mix(RED_DEEP[1], RED[1], 0.55 + 0.45 * fold);
      out[2] = mix(RED_DEEP[2], RED[2], 0.55 + 0.45 * fold);
      return;
    }
    case M_HAORI: {
      out[0] = mix(INK[0], VIO[0], 0.58);
      out[1] = mix(INK[1], VIO[1], 0.58);
      out[2] = mix(INK[2], VIO[2], 0.65);
      return;
    }
    case M_KIMONO:
      out[0] = mix(VIO[0], RED[0], 0.32);
      out[1] = mix(VIO[1], RED[1], 0.14);
      out[2] = mix(VIO[2], RED[2], 0.18);
      return;
    case M_OBI:
      out[0] = mix(VIO[0], RED_DEEP[0], 0.55);
      out[1] = mix(VIO[1], RED_DEEP[1], 0.35);
      out[2] = mix(VIO[2], RED_DEEP[2], 0.40);
      return;
    case M_HAKAMA:
      out[0] = mix(INK[0], VIO[0], 0.44);
      out[1] = mix(INK[1], VIO[1], 0.44);
      out[2] = mix(INK[2], VIO[2], 0.52);
      return;
    case M_FOOT:
      out[0] = mix(VIO[0], BONE[0], 0.24);
      out[1] = mix(VIO[1], BONE[1], 0.24);
      out[2] = mix(VIO[2], BONE[2], 0.30);
      return;
    case M_HILT: {
      const dia = ((Math.floor(u * 0.55 + v * 0.55) ^ Math.floor(u * 0.55 - v * 0.55)) & 1) ? 0.55 : 0.14;
      out[0] = mix(VIO[0], BONE[0], dia * 0.65);
      out[1] = mix(VIO[1], BONE[1], dia * 0.65);
      out[2] = mix(VIO[2], BONE[2], dia * 0.65);
      return;
    }
    case M_TSUBA:
      out[0] = mix(VIO[0], CYAN[0], 0.25);
      out[1] = mix(VIO[1], CYAN[1], 0.30);
      out[2] = mix(VIO[2], CYAN[2], 0.38);
      return;
    case M_BLADE:
      out[0] = mix(CYAN[0], BONE[0], 0.80);
      out[1] = mix(CYAN[1], BONE[1], 0.84);
      out[2] = mix(CYAN[2], BONE[2], 0.86);
      return;
    case M_SAYA:
      out[0] = mix(INK[0], VIO[0], 0.38);
      out[1] = mix(INK[1], VIO[1], 0.38);
      out[2] = mix(INK[2], VIO[2], 0.46);
      return;
    default:
      out[0] = INK[0];
      out[1] = INK[1];
      out[2] = INK[2];
  }
}

// ============================================================================
// 2. 3D PERSPECTIVE LATTICE TOWER 196, SLIT CRIMSON SUN & CYBER-NOIR SKYLINE
// ============================================================================
interface TowerSample {
  hit: boolean;
  isRear: boolean;
  isDish: boolean;
  nx: number;
  ny: number;
  nz: number;
  depth: number;
}
const _twrTmp: TowerSample = { hit: false, isRear: false, isDish: false, nx: 0, ny: 0, nz: 1, depth: 0.2 };

function sampleTower196(rx: number, ry: number, out: TowerSample): void {
  out.hit = false;
  out.isRear = false;
  out.isDish = false;
  if (Math.abs(rx - TOWER_X) > 68 || ry < TOWER_SPIRE_Y - 2 || ry > GROUND_Y) return;

  if (ry < TOWER_TOP_Y) {
    const dx = rx - TOWER_X;
    if (Math.abs(dx) < 1.4 && ry >= TOWER_SPIRE_Y) {
      out.hit = true;
      out.nx = cl(dx / 1.4, -1, 1);
      out.ny = 0;
      out.nz = Math.sqrt(Math.max(0.05, 1 - out.nx * out.nx));
      out.depth = 0.28;
      return;
    }
    if ((Math.abs(ry - 35) < 1.15 && Math.abs(dx) < 8.0) || (Math.abs(ry - 46) < 1.25 && Math.abs(dx) < 11.5)) {
      out.hit = true;
      out.nx = 0;
      out.ny = cl((ry - (ry < 40 ? 35 : 46)) / 1.2, -1, 1);
      out.nz = 0.85;
      out.depth = 0.28;
      return;
    }
    return;
  }

  const tt = cl01((ry - TOWER_TOP_Y) / (GROUND_Y - TOWER_TOP_Y));
  const halfW = 5.5 + 38.0 * powPos(tt, 1.15);
  const frontL = TOWER_X - halfW;
  const frontR = TOWER_X + halfW;
  const rearShift = 2.6 + 3.2 * tt;
  const rearL = frontL + rearShift;
  const rearR = frontR - rearShift;

  // Cantilevered broadcast platform deck + guardrail at ry = 98
  if (ry >= 90 && ry <= 104 && Math.abs(rx - TOWER_X) < halfW + 12.5) {
    const deckSpan = halfW + 11.5;
    const isFloor = Math.abs(ry - 101) < 2.2 && Math.abs(rx - TOWER_X) <= deckSpan;
    const isTopRail = Math.abs(ry - 93) < 1.0 && Math.abs(rx - TOWER_X) <= deckSpan;
    const postDist = Math.abs(((rx - TOWER_X + deckSpan) % 6.8 + 6.8) % 6.8 - 3.4);
    const isPost = ry >= 93 && ry <= 101 && Math.abs(rx - TOWER_X) <= deckSpan && (postDist > 2.6 || Math.abs(Math.abs(rx - TOWER_X) - deckSpan) < 1.3);
    if (isFloor || isTopRail || isPost) {
      out.hit = true;
      out.nx = isFloor ? 0 : cl((rx - TOWER_X) / deckSpan, -1, 1) * 0.5;
      out.ny = isFloor ? cl((ry - 101) / 2.2, -1, 1) : -0.35;
      out.nz = 0.85;
      out.depth = 0.30;
      return;
    }
  }

  // 3D Parabolic Microwave Relay Dish mounted on right flank at ry = 132
  const dishX = frontR + 6.5;
  const dishY = 132;
  const ddx = (rx - dishX) / 8.5;
  const ddy = (ry - dishY) / 11.5;
  if (ddx * ddx + ddy * ddy <= 1.0 && rx > frontR - 1.5) {
    out.hit = true;
    out.isDish = true;
    out.nx = cl(ddx * 0.85 + 0.35, -1, 1);
    out.ny = cl(ddy * 0.8, -1, 1);
    out.nz = Math.sqrt(Math.max(0.1, 1 - out.nx * out.nx - out.ny * out.ny));
    out.depth = 0.31;
    return;
  }

  const bayH = 22.0;
  const bayPos = (ry - TOWER_TOP_Y) / bayH;
  const bayIdx = Math.floor(bayPos);
  const f = bayPos - bayIdx;

  const legW = 2.0 + 0.9 * tt;
  const dFL = Math.abs(rx - frontL);
  const dFR = Math.abs(rx - frontR);
  if (dFL < legW || dFR < legW) {
    out.hit = true;
    const dx = dFL < dFR ? (rx - frontL) / legW : (rx - frontR) / legW;
    out.nx = cl(dx, -1, 1);
    out.ny = -0.12;
    out.nz = Math.sqrt(Math.max(0.08, 1 - out.nx * out.nx));
    out.depth = 0.29;
    return;
  }

  const wFront = frontR - frontL;
  const sF = (rx - frontL) / wFront;
  if (sF >= 0 && sF <= 1) {
    const braceW = 1.25 + 0.25 * tt;
    const dDiag1 = Math.abs(sF - f) * wFront / Math.hypot(wFront, bayH) * bayH;
    const dDiag2 = Math.abs(sF - (1 - f)) * wFront / Math.hypot(wFront, bayH) * bayH;
    const dGirder = Math.min(f, 1 - f) * bayH;
    if (dDiag1 < braceW || dDiag2 < braceW || dGirder < 1.25) {
      out.hit = true;
      out.nx = dGirder < 1.25 ? 0 : dDiag1 < dDiag2 ? 0.55 : -0.55;
      out.ny = dGirder < 1.25 ? -0.45 : -0.35;
      out.nz = 0.78;
      out.depth = 0.28;
      return;
    }
  }

  const rearLegW = 1.25 + 0.45 * tt;
  if (Math.abs(rx - rearL) < rearLegW || Math.abs(rx - rearR) < rearLegW) {
    out.hit = true;
    out.isRear = true;
    out.nx = 0;
    out.ny = -0.1;
    out.nz = 0.65;
    out.depth = 0.22;
    return;
  }
  const fR = fract(bayPos + 0.45);
  const wRear = Math.max(2, rearR - rearL);
  const sR = (rx - rearL) / wRear;
  if (sR >= 0 && sR <= 1) {
    const dR1 = Math.abs(sR - fR) * wRear / Math.hypot(wRear, bayH) * bayH;
    const dR2 = Math.abs(sR - (1 - fR)) * wRear / Math.hypot(wRear, bayH) * bayH;
    if (dR1 < 0.85 || dR2 < 0.85) {
      out.hit = true;
      out.isRear = true;
      out.nx = 0;
      out.ny = -0.2;
      out.nz = 0.55;
      out.depth = 0.21;
      return;
    }
  }
}

interface BgSample {
  r: number;
  g: number;
  b: number;
  baseR: number;
  baseG: number;
  baseB: number;
  nx: number;
  ny: number;
  nz: number;
  mat: number;
  depth: number;
  heat: number;
}

function sampleSkyAndCity(rx: number, ry: number, subBass: number, out: BgSample): void {
  const horizonT = sstep(168, GROUND_Y, ry);
  const hazeW = horizonT * horizonT * 0.44;
  let r = mix(INK[0], VIO[0], hazeW);
  let g = mix(INK[1], VIO[1], hazeW);
  let b = mix(INK[2], VIO[2], hazeW);
  let baseR = r, baseG = g, baseB = b;
  let nx = 0, ny = 0, nz = 1, mat = M_SKY, depth = 0.0, heat = 0;

  // 2. Rich Blazing Crimson Slit Sun (deep #FF3B2F crimson body + crisp #F4EFE6 incandescent top crown)
  const dSun = Math.hypot(rx - SUN_X, ry - SUN_Y);
  const coronaGain = 0.48 + 0.14 * subBass;
  if (dSun > SUN_R) {
    const glow = exp(-(dSun - SUN_R) / 26.0) * coronaGain;
    if (glow > 0.014) {
      const g2 = glow * sstep(0.014, 0.065, glow);
      r += RED[0] * g2 * 0.96;
      g += RED[1] * g2 * 0.36;
      b += RED[2] * g2 * 0.42;
    }
  } else {
    const rel = ry - (SUN_Y - 18);
    const period = 13.5;
    const slitH = 1.8 + rel * 0.095;
    const inSlit = rel > 0 && ((rel % period) + period) % period < slitH;
    const edgeAA = sstep(SUN_R, SUN_R - 1.4, dSun);
    if (!inSlit) {
      // Richer crimson body with bone-white crown focused cleanly in top third!
      const crown = powPos(cl01((SUN_Y - 12 - ry) / (SUN_R * 0.92)), 1.95);
      const sr = mix(RED[0] * 1.02, BONE[0], 0.90 * crown);
      const sg = mix(RED[1] * 0.88, BONE[1], 0.88 * crown);
      const sb = mix(RED[2] * 0.84, BONE[2], 0.84 * crown);
      r = mix(r, sr, edgeAA);
      g = mix(g, sg, edgeAA);
      b = mix(b, sb, edgeAA);
      baseR = sr; baseG = sg; baseB = sb;
      mat = M_SUN;
      depth = 0.05;
      heat = Math.max(heat, 0.38 * crown + 0.14);
    } else {
      r = mix(INK[0], VIO[0], 0.40);
      g = mix(INK[1], VIO[1], 0.38);
      b = mix(INK[2], VIO[2], 0.48);
    }
  }

  // Subtle concentric pirate-radio signal wave arcs pulsing from Tower 196 spire
  const dSpire = Math.hypot(rx - TOWER_X, ry - TOWER_SPIRE_Y);
  if (dSpire > 10 && dSpire < 114 && ry < 140) {
    const wave = sin(dSpire * 0.28);
    const ring = powPos(cl01(wave), 15.0) * exp(-dSpire / 68.0) * (0.28 + 0.14 * subBass);
    const ang = atan2(ry - TOWER_SPIRE_Y, rx - TOWER_X);
    const lobe = 0.55 + 0.45 * cos(ang * 2);
    const sig = ring * lobe;
    if (sig > 0.008) {
      r += RED[0] * sig * 0.78 + CYAN[0] * sig * 0.22;
      g += RED[1] * sig * 0.36 + CYAN[1] * sig * 0.42;
      b += RED[2] * sig * 0.44 + CYAN[2] * sig * 0.56;
    }
  }

  // 3. 3D Lattice Transmitter Tower 196 silhouetted across the slit sun
  sampleTower196(rx, ry, _twrTmp);
  if (_twrTmp.hit) {
    const tCol = _twrTmp.isRear ? 0.12 : 0.24;
    let tr = mix(INK[0], VIO[0], tCol);
    let tg = mix(INK[1], VIO[1], tCol);
    let tb = mix(INK[2], VIO[2], tCol);
    const sunRim = cl01(_twrTmp.nx * 0.85 - _twrTmp.ny * 0.35) * sstep(175, 45, dSun);
    const cyanGlint = cl01(_twrTmp.nx * 0.9 + _twrTmp.nz * 0.2) * (_twrTmp.isDish ? 0.55 : 0.12);
    tr += RED[0] * sunRim * 0.58 + CYAN[0] * cyanGlint * 0.32;
    tg += RED[1] * sunRim * 0.28 + CYAN[1] * cyanGlint * 0.52;
    tb += RED[2] * sunRim * 0.32 + CYAN[2] * cyanGlint * 0.62;
    r = tr; g = tg; b = tb;
    baseR = mix(INK[0], VIO[0], _twrTmp.isDish ? 0.65 : 0.42);
    baseG = mix(INK[1], VIO[1], _twrTmp.isDish ? 0.65 : 0.42);
    baseB = mix(INK[2], VIO[2], _twrTmp.isDish ? 0.75 : 0.50);
    nx = _twrTmp.nx; ny = _twrTmp.ny; nz = _twrTmp.nz;
    mat = M_TOWER;
    depth = _twrTmp.depth;
  }

  // Tower 196 aviation warning beacons
  for (const [bx, by, rad] of [
    [TOWER_X, TOWER_SPIRE_Y, 3.8],
    [TOWER_X - 24.5, 92.5, 3.0],
    [TOWER_X + 24.5, 92.5, 3.0],
  ] as readonly [number, number, number][]) {
    const db = Math.hypot(rx - bx, ry - by);
    if (db < 22) {
      const pulse = 1.0 + 0.25 * subBass;
      const halo = exp(-db / rad) * 1.15 * pulse;
      const core = exp(-db / 1.15) * 0.95 * pulse;
      r += RED[0] * halo + BONE[0] * core;
      g += RED[1] * halo * 0.50 + BONE[1] * core;
      b += RED[2] * halo * 0.45 + BONE[2] * core;
    }
  }

  // 4. Layered Cyber-Noir Skyline + Vertical Right Neon Broadcast Sign
  const farCell = Math.floor((rx + 17) / 24);
  const farH = hash2(farCell, 19);
  const farTop = GROUND_Y - 24 - 76 * farH * farH;
  if (ry > farTop && ry <= GROUND_Y) {
    const fShade = 0.26 + 0.14 * farH;
    r = mix(INK[0], VIO[0], fShade);
    g = mix(INK[1], VIO[1], fShade);
    b = mix(INK[2], VIO[2], fShade);
    if (ry < farTop + 1.5) {
      const sunProx = sstep(210, 70, dSun);
      r += mix(CYAN[0] * 0.18, RED[0] * 0.36, sunProx);
      g += mix(CYAN[1] * 0.24, RED[1] * 0.16, sunProx);
      b += mix(CYAN[2] * 0.28, RED[2] * 0.18, sunProx);
    }
    baseR = r; baseG = g; baseB = b;
    nx = 0; ny = ry < farTop + 2 ? -0.7 : 0; nz = 0.85;
    mat = M_SKYLINE;
    depth = 0.14;
  }

  const nearCell = Math.floor(rx / 21);
  const hb = hash2(nearCell, 7);
  const localU = rx - nearCell * 21;
  let nearTop = GROUND_Y - 18 - 64 * hb * hb - (rx > 370 && rx < 486 ? 42 : 0);
  if (rx > 135 && rx < 360) nearTop = Math.max(nearTop, GROUND_Y - 46);
  const inSignTower = rx > 420 && rx < 462;
  if (inSignTower) nearTop = 52;

  if (ry > nearTop && ry <= GROUND_Y) {
    const sideFacet = localU < 3.5 ? 0.16 : localU > 17.5 ? 0.40 : 0.28;
    r = mix(INK[0], VIO[0], sideFacet + 0.08 * hb);
    g = mix(INK[1], VIO[1], sideFacet + 0.08 * hb);
    b = mix(INK[2], VIO[2], sideFacet + 0.10 * hb);
    baseR = mix(INK[0], VIO[0], 0.42);
    baseG = mix(INK[1], VIO[1], 0.42);
    baseB = mix(INK[2], VIO[2], 0.48);
    nx = localU < 3.5 ? -0.65 : localU > 17.5 ? 0.65 : 0;
    ny = ry < nearTop + 2.2 ? -0.85 : 0;
    nz = 0.72;
    mat = M_SKYLINE;
    depth = 0.22;

    if (ry < nearTop + 1.8) {
      const rightSide = sstep(220, 360, rx);
      r += mix(RED[0] * 0.56, CYAN[0] * 0.52, rightSide);
      g += mix(RED[1] * 0.26, CYAN[1] * 0.58, rightSide);
      b += mix(RED[2] * 0.30, CYAN[2] * 0.65, rightSide);
    }

    const wx = Math.floor(rx / 4.5);
    const wy = Math.floor((ry - nearTop) / 6.0);
    const ux = ((rx % 4.5) + 4.5) % 4.5;
    const uy = (((ry - nearTop) % 6.0) + 6.0) % 6.0;
    if (!inSignTower && ux < 2.2 && uy < 2.8 && ry > nearTop + 6 && hash2(wx, wy + nearCell * 31) > 0.79) {
      const k = hash2(wx + 5, wy, 2);
      const wc = k < 0.56 ? CYAN : k < 0.84 ? BONE : RED;
      r = mix(r, wc[0], 0.62);
      g = mix(g, wc[1], 0.62);
      b = mix(b, wc[2], 0.62);
    }

    // Tall vertical broadcast neon sign on the right
    if (rx > 426 && rx < 456 && ry > 64 && ry < 226) {
      const frame = rx < 428.2 || rx > 453.8 || ry < 66.2 || ry > 223.8;
      r = mix(INK[0], VIO[0], 0.55);
      g = mix(INK[1], VIO[1], 0.55);
      b = mix(INK[2], VIO[2], 0.65);
      baseR = VIO[0]; baseG = VIO[1]; baseB = VIO[2];
      mat = M_SIGN;
      depth = 0.25;
      if (frame) {
        r = CYAN[0] * 0.98; g = CYAN[1] * 0.98; b = CYAN[2] * 0.98;
        baseR = CYAN[0]; baseG = CYAN[1]; baseB = CYAN[2];
        heat = Math.max(heat, 0.55);
      } else {
        const gx = Math.floor((rx - 430) / 7.5);
        const gy = Math.floor((ry - 70) / 6.2);
        const fx = ((rx - 430) % 7.5 + 7.5) % 7.5;
        const fy = ((ry - 70) % 6.2 + 6.2) % 6.2;
        if (gx >= 0 && gx < 3 && (gy % 4) < 3 && fx < 5.4 && fy < 4.2 && hash2(gx, gy * 3 + 11) > 0.44) {
          r = RED[0] * 1.04; g = RED[1] * 0.94; b = RED[2] * 0.92;
          baseR = RED[0]; baseG = RED[1]; baseB = RED[2];
          heat = Math.max(heat, 0.65);
        }
      }
    }
  }

  out.r = r; out.g = g; out.b = b;
  out.baseR = baseR; out.baseG = baseG; out.baseB = baseB;
  out.nx = nx; out.ny = ny; out.nz = nz;
  out.mat = mat; out.depth = depth; out.heat = heat;
}

// ============================================================================
// 3. BLAZING SPIRAL IAI BLADE CRESCENT & RAZOR-RIM CYBER-NOIR RONIN SHADING
// ============================================================================
function evalIaiCrescent(rx: number, ry: number, transient: number): [number, number] {
  const ax = rx - PIV_X;
  const ay = ry - PIV_Y;
  const rr = Math.hypot(ax, ay);
  if (rr < 50 || rr > ARC_R_TIP + 22) return [0, 0];
  const a = atan2(ay, ax);
  if (a < A_TIP - 0.06 || a > A_START + 0.04) return [0, 0];

  const w = cl01(1 - (a - A_TIP) / (A_START - A_TIP));
  const rOuter = ARC_R_TIP * (0.68 + 0.32 * powPos(w, 0.56));
  const thick = 6.5 + 72.0 * powPos(w, 1.25);
  const rInner = rOuter - thick;

  let I = 0;
  // Luminous sweeping ionized blade ribbon
  if (rr > rInner && rr < rOuter) {
    const radial = (rr - rInner) / thick;
    I = powPos(radial, 2.05) * powPos(w, 0.55) * 1.02;
  }
  // Blazing white-hot razor outer arc
  const edgeD = Math.abs(rr - rOuter);
  const tipFade = sstep(A_TIP - 0.05, A_TIP + 0.015, a);
  I += 1.22 * powPos(w, 0.45) * tipFade * exp(-edgeD / 2.4);

  // Crisp concentric velocity shock lanes
  if (rr > rInner + 2 && rr < rOuter - 2) {
    const dr = rOuter - rr;
    const lane = Math.floor(dr / 7.2);
    const fracLane = dr - lane * 7.2;
    if (lane > 0 && lane < 9 && hash2(lane, 13) > 0.44 && a < A_TIP + (A_START - A_TIP) * (0.35 + 0.65 * hash2(lane, 29))) {
      const fMask = exp(-Math.abs(fracLane - 3.0) / 0.90);
      I += 0.46 * w * fMask * tipFade;
    }
  }

  // Intense supersonic kissaki tip slash flare & horizontal cut-beam across the right neon sign!
  const tipDist = Math.hypot(rx - 424, ry - 144);
  const tipFlare =
    exp(-tipDist / 12.5) * 0.85 +
    exp(-Math.abs(ry - 144) / 2.0) * exp(-Math.abs(rx - 432) / 48.0) * 1.05;
  I += tipFlare;

  const gain = 1.0 + 0.30 * transient;
  return [I * gain, cl01(I * 1.18)];
}

// Sculpted Cyber-Noir Chiaroscuro Ronin Shading:
// Commandingly dark obsidian-violet silhouette interior with RAZOR-TIGHT electric cyan right-rim
// from the iai blade flash + blazing crimson left back-rim from the slit sun!
const _albTmp = new Float32Array(3);
function shadeRonin(
  rx: number, ry: number, hit: RoninHit, transient: number, subBass: number,
  outRgb: Float32Array, o3: number,
): number {
  const u = rx - RX0;
  const v = ry - RY0;
  roninBaseAlbedo(hit.mat, u, v, hit.z, _albTmp);
  const n: V3 = [hit.nx, hit.ny, hit.nz];
  const ndBlade = Math.max(0, dot3(n, L_BLADE));
  const ndSun = Math.max(0, dot3(n, L_SUN));
  const ndSky = Math.max(0, dot3(n, L_SKY));
  const fr = cl01(1 - Math.abs(hit.nz));
  const fresTight = powPos(fr, 2.35);

  const bladeProx = exp(-Math.hypot(rx - 365, ry - 180) / 108.0);
  const bladeGain = 1.0 + 0.25 * transient;
  const sunGain = 1.0 + 0.20 * subBass;

  let r: number, g: number, b: number;
  let heat = 0.56;

  if (hit.mat === M_BLADE) {
    // Razor gleaming katana steel: bone-white cutting edge + cyan reflection
    const ridge = sstep(-0.32, 0.32, hit.ny);
    const spec = powPos(cl01(dot3(n, H_BLADE)), 38);
    r = mix(CYAN[0] * 0.72, BONE[0] * 1.28, 0.62 + 0.32 * ridge) + BONE[0] * spec * 0.70;
    g = mix(CYAN[1] * 0.94, BONE[1] * 1.25, 0.62 + 0.32 * ridge) + BONE[1] * spec * 0.70;
    b = mix(CYAN[2] * 1.06, BONE[2] * 1.20, 0.62 + 0.32 * ridge) + BONE[2] * spec * 0.70;
    heat = 1.0;
  } else if (hit.mat === M_SCARF) {
    // Wind-whipped crimson scarf catching molten red-bone sunlight
    const sunRim = powPos(ndSun, 1.15) * (0.55 + 0.45 * hit.shSun) + fresTight * cl01(-hit.nx * 0.8 + 0.35) * 1.10;
    const keyFill = powPos(ndBlade, 1.8) * hit.shBlade * bladeProx * 0.30;
    const lit = (0.34 + 0.58 * sunRim * sunGain + 0.16 * ndSky) * (0.52 + 0.48 * hit.ao);
    r = _albTmp[0] * lit + RED[0] * sunRim * 0.72 + BONE[0] * powPos(sunRim, 2.8) * 0.34 + CYAN[0] * keyFill * 0.28;
    g = _albTmp[1] * lit + RED[1] * sunRim * 0.24 + BONE[1] * powPos(sunRim, 2.8) * 0.26 + CYAN[1] * keyFill * 0.52;
    b = _albTmp[2] * lit + RED[2] * sunRim * 0.28 + BONE[2] * powPos(sunRim, 2.8) * 0.24 + CYAN[2] * keyFill * 0.62;
    heat = 0.90;
  } else {
    // Crisp sculpted cloth & steel chiaroscuro (subtle graphic shadow break + sharp crease rims, zero plastic-doll look!)
    const specPow = hit.mat === M_KASA ? 28 : hit.mat === M_TSUBA || hit.mat === M_SAYA ? 44 : 26;
    const specB = powPos(cl01(dot3(n, H_BLADE)), specPow) * hit.shBlade * (hit.mat === M_KASA ? 0.52 : 0.24);
    const specS = powPos(cl01(dot3(n, H_SUN)), 22) * (hit.mat === M_KASA ? 0.38 : 0.20);

    // Graphic cel-sculpted directional key break + razor Fresnel edge rims!
    const keyBreakB = sstep(0.18, 0.72, ndBlade) * (0.25 + 0.75 * hit.shBlade) * (0.30 + 0.70 * bladeProx);
    const cyanEdge = fresTight * cl01(hit.nx * 0.94 - hit.ny * 0.26) * 1.72;
    const cyanRim = (keyBreakB * 0.54 + cyanEdge) * bladeGain;

    const keyBreakS = sstep(0.14, 0.68, ndSun) * (0.30 + 0.70 * hit.shSun);
    const redEdge = fresTight * cl01(-hit.nx * 0.95 - hit.ny * 0.26) * 1.80;
    const redRim = (keyBreakS * 0.58 + redEdge) * sunGain;

    // Deep obsidian-violet core with crisp AO crevice definition on obi, hakama pleats, & kasa eaves
    const kasaFaceShade = hit.mat === M_SKIN ? sstep(-140, -129, v) * 0.62 + 0.16 : 1.0;
    const amb = (0.28 + 0.16 * ndSky) * (0.36 + 0.64 * hit.ao) * kasaFaceShade;

    r = _albTmp[0] * amb + CYAN[0] * (cyanRim * 0.44 + specB * 0.38) + RED[0] * (redRim * 0.98 + specS * 0.42) + BONE[0] * (specB * 0.42 + powPos(cyanEdge, 2.4) * 0.18);
    g = _albTmp[1] * amb + CYAN[1] * (cyanRim * 0.86 + specB * 0.62) + RED[1] * (redRim * 0.26 + specS * 0.14) + BONE[1] * (specB * 0.44 + powPos(cyanEdge, 2.4) * 0.18);
    b = _albTmp[2] * amb + CYAN[2] * (cyanRim * 0.98 + specB * 0.72) + RED[2] * (redRim * 0.28 + specS * 0.16) + BONE[2] * (specB * 0.46 + powPos(cyanEdge, 2.4) * 0.18);

    // Crisp crimson silk obi & kimono lapel inner glow
    if (hit.mat === M_OBI || hit.mat === M_KIMONO) {
      const sheen = (0.35 + 0.65 * hit.ao) * (0.35 + 0.65 * cl01(hit.nz));
      r += RED[0] * 0.24 * sheen;
      g += RED[1] * 0.08 * sheen;
      b += RED[2] * 0.10 * sheen;
    }

    if (hit.mat === M_KASA) {
      const kEdge = sstep(0.40, 0.92, fr);
      r += CYAN[0] * kEdge * cl01(hit.nx) * 0.30 + RED[0] * kEdge * cl01(-hit.nx) * 0.52;
      g += CYAN[1] * kEdge * cl01(hit.nx) * 0.48 + RED[1] * kEdge * cl01(-hit.nx) * 0.16;
      b += CYAN[2] * kEdge * cl01(hit.nx) * 0.56 + RED[2] * kEdge * cl01(-hit.nx) * 0.18;
      heat = 0.72;
    } else if (hit.mat === M_HAORI && u < -12) {
      heat = 0.84;
    }
  }

  outRgb[o3] = r;
  outRgb[o3 + 1] = g;
  outRgb[o3 + 2] = b;
  return heat;
}

// ============================================================================
// 4. FULL SCENE EVALUATOR (SKY/CITY + 3D RONIN + IAI CRESCENT + WET MIRROR)
// ============================================================================
const _bgTmp: BgSample = {
  r: 0, g: 0, b: 0, baseR: 0, baseG: 0, baseB: 0,
  nx: 0, ny: 0, nz: 1, mat: M_SKY, depth: 0, heat: 0,
};
const _roninRgbTmp = new Float32Array(3);

function evalSceneUpper(
  rx: number, ry: number, transient: number, subBass: number, isRefl: boolean,
  outRgb: Float32Array, o3: number,
): [number, number, number] {
  sampleSkyAndCity(rx, ry, subBass, _bgTmp);
  let r = _bgTmp.r;
  let g = _bgTmp.g;
  let b = _bgTmp.b;
  let heat = _bgTmp.heat;
  let hero = 0;
  let protect = 0;

  traceRonin(rx, ry, _rHit, !isRefl);
  if (_rHit.hit) {
    hero = 1;
    const u = rx - RX0;
    const v = ry - RY0;
    if (_rHit.mat === M_KASA || _rHit.mat === M_SKIN || _rHit.mat === M_BLADE || _rHit.mat === M_HILT || _rHit.mat === M_TSUBA || (u > -18 && u < 110 && v > -136 && v < -56)) {
      protect = 1;
    } else if (u > -62 && v > -78) {
      protect = 0.74;
    }

    if (isRefl) {
      if (_rHit.mat === M_BLADE) {
        r = BONE[0]; g = BONE[1]; b = BONE[2];
      } else if (_rHit.mat === M_SCARF) {
        r = RED[0] * 0.90; g = RED[1] * 0.42; b = RED[2] * 0.44;
      } else {
        const rightRim = sstep(14, 72, u);
        r = mix(VIO_DEEP[0], RED[0] * 0.58, sstep(16, -58, u)) + CYAN[0] * rightRim * 0.36;
        g = mix(VIO_DEEP[1], RED[1] * 0.22, sstep(16, -58, u)) + CYAN[1] * rightRim * 0.54;
        b = mix(VIO_DEEP[2], RED[2] * 0.26, sstep(16, -58, u)) + CYAN[2] * rightRim * 0.62;
      }
    } else {
      const rHeat = shadeRonin(rx, ry, _rHit, transient, subBass, _roninRgbTmp, 0);
      r = _roninRgbTmp[0];
      g = _roninRgbTmp[1];
      b = _roninRgbTmp[2];
      heat = Math.max(heat, rHeat);
    }
  }

  // Razor-thin squinted Electric Cyan Eye Glint slashing out right beneath the low kasa eaves!
  const eyeX = RX0 + 41.2;
  const eyeY = RY0 - 134.8;
  const dEye = Math.hypot(rx - eyeX, ry - eyeY);
  if (dEye < 14) {
    const slit = exp(-Math.abs(ry - eyeY) / 0.52) * exp(-Math.abs(rx - eyeX) / 2.2) * 1.65;
    const streak = exp(-Math.abs(ry - eyeY) / 0.60) * exp(-Math.abs(rx - eyeX) / 10.5) * 0.95;
    r += CYAN[0] * (slit * 0.45 + streak * 0.65) + BONE[0] * slit * 0.85;
    g += CYAN[1] * (slit * 0.92 + streak * 0.95) + BONE[1] * slit * 0.85;
    b += CYAN[2] * (slit * 1.02 + streak * 1.02) + BONE[2] * slit * 0.85;
  }

  // Crisp Cyan Koiguchi Scabbard-Draw Spark at hip mouth (razor-tight star glint, zero hazy waist blotch!)
  const koiX = RX0 + 10.5;
  const koiY = RY0 - 78.0;
  const dKoi = Math.hypot(rx - koiX, ry - koiY);
  if (dKoi < 20) {
    const kGlow = exp(-dKoi / 2.6) * 0.85 + exp(-dKoi / 1.05) * 0.95;
    const star = (exp(-Math.abs(rx - koiX) / 0.85) * exp(-Math.abs(ry - koiY) / 9.5) + exp(-Math.abs(ry - koiY) / 0.85) * exp(-Math.abs(rx - koiX) / 13.0)) * 0.78;
    r += CYAN[0] * (kGlow * 0.45 + star * 0.58) + BONE[0] * (exp(-dKoi / 1.3) * 0.82 + star * 0.42);
    g += CYAN[1] * (kGlow * 0.92 + star * 0.92) + BONE[1] * (exp(-dKoi / 1.3) * 0.82 + star * 0.42);
    b += CYAN[2] * (kGlow * 1.05 + star * 1.02) + BONE[2] * (exp(-dKoi / 1.3) * 0.82 + star * 0.42);
  }

  // Blazing Volumetric Spiral Iai Blade Crescent
  const [crI, crHeat] = evalIaiCrescent(rx, ry, transient);
  if (crI > 0.015) {
    const atten = hero > 0.5 && _rHit.mat !== M_BLADE ? 0.18 : 1.0;
    const wCore = cl01(crI * crI * 1.28);
    const cr = mix(CYAN[0], BONE[0], wCore);
    const cg = mix(CYAN[1], BONE[1], wCore);
    const cb = mix(CYAN[2], BONE[2], wCore);
    r += cr * crI * 1.22 * atten;
    g += cg * crI * 1.22 * atten;
    b += cb * crI * 1.22 * atten;
    heat = Math.max(heat, crHeat * atten);
  }

  // Subtle slanted wind-driven neon rain
  if (!isRefl && hero < 0.5) {
    const ru = rx + ry * 0.26;
    const col = Math.floor(ru / 5.5);
    const fx = ((ru % 5.5) + 5.5) % 5.5;
    if (fx < 0.85 && hash2(col, 41) < 0.28) {
      const yOff = ((ry + hash2(col, 47) * 360) % 72 + 72) % 72;
      if (yOff < 15) {
        const streakFade = sin((yOff / 15) * PI);
        const isRed = hash2(col, 53) < 0.34 && rx < 250;
        const rc = isRed ? RED : CYAN;
        const k = 0.14 * streakFade;
        r += rc[0] * k;
        g += rc[1] * k;
        b += rc[2] * k;
      }
    }
  }

  outRgb[o3] = r;
  outRgb[o3 + 1] = g;
  outRgb[o3 + 2] = b;
  return [heat, hero, protect];
}

// ============================================================================
// 5. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number, H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const N = W * H;
  const out = new Uint8Array(N * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  const depthBuf = isGeom ? new Float32Array(N) : null;
  const clayBuf = isGeom ? new Float32Array(N) : null;
  const matBuf = isGeom ? new Float32Array(N) : null;
  const gNx = isGeom ? new Float32Array(N) : null;
  const gNy = isGeom ? new Float32Array(N) : null;
  const gNz = isGeom ? new Float32Array(N) : null;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const idx = py * W + px;
      const o4 = idx * 4;

      if (ry >= GROUND_Y) {
        const dy = ry - GROUND_Y;
        const isParapet = dy < 4.5;
        const perspZ = 140 / Math.max(14, dy + 14);
        const gx = (rx - REF_W * 0.5) * perspZ * 0.055;
        const gz = perspZ * 0.32;
        // Fade concrete seams smoothly near horizon so zero aliasing moire!
        const seamVis = sstep(6, 22, dy);
        const seam = seamVis * ((Math.abs(fract(gx * 0.55) - 0.5) > 0.475 || Math.abs(fract(gz * 0.55) - 0.5) > 0.475) ? 1 : 0);
        const puddle = sstep(0.42, 0.58, fbm2(gx * 0.72 + 3.1, gz * 0.95 + 7.4, 9));

        const shR = exp(-Math.hypot((rx - (RX0 + 60)) / 24, (dy - 3) / 6));
        const shL = exp(-Math.hypot((rx - (RX0 - 72)) / 22, (dy - 3) / 6));
        const footSh = cl01(1 - 0.68 * Math.max(shR, shL));

        if (isBase) {
          const base = isParapet ? VIO_HI : puddle > 0.5 ? VIO : VIO_DEEP;
          const k = 1.0 - 0.24 * seam;
          out[o4] = cl(Math.round(base[0] * k * 255), 0, 255);
          out[o4 + 1] = cl(Math.round(base[1] * k * 255), 0, 255);
          out[o4 + 2] = cl(Math.round(base[2] * k * 255), 0, 255);
          out[o4 + 3] = 255;
        } else {
          const rNx = isParapet ? 0 : (vnoise2(gx * 4, gz * 4, 17) - 0.5) * 0.14 * (1 - puddle) * seamVis;
          const rNy = isParapet ? -0.52 : -0.96;
          const rNz = isParapet ? 0.85 : 0.28;
          if (isNorm) {
            const m = (0.45 + 0.42 * footSh) * (1.0 - 0.18 * seam);
            out[o4] = cl(Math.round((rNx * 0.5 + 0.5) * m * 255), 0, 255);
            out[o4 + 1] = cl(Math.round((-rNy * 0.5 + 0.5) * m * 255), 0, 255);
            out[o4 + 2] = cl(Math.round((rNz * 0.5 + 0.5) * m * 255), 0, 255);
            out[o4 + 3] = 255;
          } else {
            depthBuf![idx] = 0.55 + 0.35 * cl01(dy / 70);
            clayBuf![idx] = cl01((0.26 + 0.22 * (1 - puddle) + (isParapet ? 0.20 : 0)) * footSh * (1 - 0.20 * seam));
            matBuf![idx] = isParapet ? M_PARAPET : M_ROOF;
            gNx![idx] = rNx; gNy![idx] = rNy; gNz![idx] = rNz;
          }
        }
        continue;
      }

      traceRonin(rx, ry, _rHit, !isBase);
      if (_rHit.hit) {
        const u = rx - RX0;
        const v = ry - RY0;
        if (isBase) {
          roninBaseAlbedo(_rHit.mat, u, v, _rHit.z, _albTmp);
          out[o4] = cl(Math.round(_albTmp[0] * 255), 0, 255);
          out[o4 + 1] = cl(Math.round(_albTmp[1] * 255), 0, 255);
          out[o4 + 2] = cl(Math.round(_albTmp[2] * 255), 0, 255);
          out[o4 + 3] = 255;
        } else if (isNorm) {
          const ndl = Math.max(0, _rHit.nx * L_BLADE[0] + _rHit.ny * L_BLADE[1] + _rHit.nz * L_BLADE[2]);
          const shMod = (0.44 + 0.56 * (0.25 + 0.75 * ndl * _rHit.shBlade)) * (0.52 + 0.48 * _rHit.ao);
          out[o4] = cl(Math.round((_rHit.nx * 0.5 + 0.5) * shMod * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((-_rHit.ny * 0.5 + 0.5) * shMod * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((_rHit.nz * 0.5 + 0.5) * shMod * 255), 0, 255);
          out[o4 + 3] = 255;
        } else {
          const ndB = Math.max(0, _rHit.nx * L_BLADE[0] + _rHit.ny * L_BLADE[1] + _rHit.nz * L_BLADE[2]);
          const ndS = Math.max(0, _rHit.nx * L_SUN[0] + _rHit.ny * L_SUN[1] + _rHit.nz * L_SUN[2]);
          const ndSky = Math.max(0, -_rHit.ny);
          const fr = 1 - Math.abs(_rHit.nz);
          depthBuf![idx] = 0.70 + (_rHit.z + 30) / 140;
          clayBuf![idx] = cl01((0.18 + 0.54 * ndB * _rHit.shBlade + 0.24 * ndS + 0.18 * ndSky + 0.20 * fr * fr) * (0.48 + 0.52 * _rHit.ao));
          matBuf![idx] = _rHit.mat;
          gNx![idx] = _rHit.nx; gNy![idx] = _rHit.ny; gNz![idx] = _rHit.nz;
        }
        continue;
      }

      sampleSkyAndCity(rx, ry, 0, _bgTmp);
      if (isBase) {
        out[o4] = cl(Math.round(_bgTmp.baseR * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(_bgTmp.baseG * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(_bgTmp.baseB * 255), 0, 255);
        out[o4 + 3] = 255;
      } else if (isNorm) {
        if (_bgTmp.mat === M_SKY || _bgTmp.mat === M_SUN) {
          const m = _bgTmp.mat === M_SUN ? 0.24 : 0.08;
          out[o4] = cl(Math.round(m * 110 + 10), 0, 255);
          out[o4 + 1] = cl(Math.round(m * 95 + 12), 0, 255);
          out[o4 + 2] = cl(Math.round(m * 165 + 22), 0, 255);
          out[o4 + 3] = 255;
        } else {
          const m = _bgTmp.mat === M_TOWER ? 0.78 : 0.52;
          out[o4] = cl(Math.round((_bgTmp.nx * 0.5 + 0.5) * m * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((-_bgTmp.ny * 0.5 + 0.5) * m * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((_bgTmp.nz * 0.5 + 0.5) * m * 255), 0, 255);
          out[o4 + 3] = 255;
        }
      } else {
        depthBuf![idx] = _bgTmp.depth;
        clayBuf![idx] = _bgTmp.mat === M_TOWER ? 0.50 : _bgTmp.mat === M_SKYLINE || _bgTmp.mat === M_SIGN ? 0.26 : _bgTmp.mat === M_SUN ? 0.14 : 0.04;
        matBuf![idx] = _bgTmp.mat;
        gNx![idx] = _bgTmp.nx; gNy![idx] = _bgTmp.ny; gNz![idx] = _bgTmp.nz;
      }
    }
  }

  if (isGeom) {
    const at = (arr: Float32Array, x: number, y: number): number => arr[cl(y, 0, H - 1) * W + cl(x, 0, W - 1)];
    for (let y = 0; y < H; y++) {
      const ry = view.oy + (y + 0.5) * view.s;
      for (let x = 0; x < W; x++) {
        const rx = view.ox + (x + 0.5) * view.s;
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
        acc(depthBuf!, 5.2);
        acc(gNx!, 0.55);
        acc(gNy!, 0.55);
        acc(gNz!, 0.55);
        acc(matBuf!, 0.35);
        const edge = sstep(0.90, 2.55, Math.sqrt(sxx + syy));
        const c = clayBuf![idx];
        const gx = Math.abs(fract(rx / 16) - 0.5);
        const gy = Math.abs(fract(ry / 16) - 0.5);
        const grid = matBuf![idx] <= M_SUN && (gx > 0.47 || gy > 0.47) ? 0.08 : 0;
        const isHero = matBuf![idx] >= M_KASA;
        const br = mix(10, 232, c) + grid * 36;
        const bg = mix(11, 228, c) + grid * 22;
        const bb = mix(20, 240, c) + grid * 64;
        const edgeCol = isHero ? CYAN : RED;
        const o4 = idx * 4;
        out[o4] = cl(Math.round(mix(br, edgeCol[0] * 255, edge * 0.72)), 0, 255);
        out[o4 + 1] = cl(Math.round(mix(bg, edgeCol[1] * 255, edge * 0.72)), 0, 255);
        out[o4 + 2] = cl(Math.round(mix(bb, edgeCol[2] * 255, edge * 0.72)), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }
  return out;
}

// ============================================================================
// 6. RESOLUTION-INDEPENDENT 3x5 BREAKCORE BROADCAST HUD FONT
// ============================================================================
const GLYPH: Readonly<Record<string, string>> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
  '5': '111100111001111', '6': '111100111101111', '7': '111001010010010', '8': '111101111101111', '9': '111101111001111',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', H: '101101111101101', I: '111010010010111', M: '101111111101101', O: '010101101101010',
  P: '110101110100100', R: '110101110101101', S: '011100010001110', T: '111010010010010', V: '101101101101010',
  W: '101101111111101', X: '101101010101101', '/': '001001010100100', ':': '000010000010000', '-': '000000111000000',
  '>': '100010001010100', ' ': '000000000000000',
};

function drawHudText(
  buf: Float32Array, W: number, H: number,
  x0: number, y0: number, scale: number, s: string, col: C3, alpha = 1, alignRight = false,
): void {
  const p = Math.max(1, Math.round(scale));
  const totalW = (s.length * 4 - 1) * p;
  const startX = Math.round(alignRight ? x0 - totalW : x0);
  const startY = Math.round(y0);
  for (let ci = 0; ci < s.length; ci++) {
    const g = GLYPH[s[ci]] ?? GLYPH[' '];
    for (let i = 0; i < 15; i++) {
      if (g[i] !== '1') continue;
      const gx = i % 3;
      const gy = (i / 3) | 0;
      const px0 = startX + (ci * 4 + gx) * p;
      const py0 = startY + gy * p;
      for (let yy = 0; yy < p; yy++) {
        const y = py0 + yy;
        if (y < 0 || y >= H) continue;
        for (let xx = 0; xx < p; xx++) {
          const x = px0 + xx;
          if (x < 0 || x >= W) continue;
          const o3 = (y * W + x) * 3;
          buf[o3] = mix(buf[o3], col[0], alpha);
          buf[o3 + 1] = mix(buf[o3 + 1], col[1], alpha);
          buf[o3 + 2] = mix(buf[o3 + 2], col[2], alpha);
        }
      }
    }
  }
}

function fillRect(
  buf: Float32Array, W: number, H: number,
  x0: number, y0: number, rw: number, rh: number, col: C3, alpha = 1,
): void {
  const ix0 = Math.max(0, Math.round(x0));
  const iy0 = Math.max(0, Math.round(y0));
  const ix1 = Math.min(W, Math.round(x0 + rw));
  const iy1 = Math.min(H, Math.round(y0 + rh));
  for (let y = iy0; y < iy1; y++) {
    for (let x = ix0; x < ix1; x++) {
      const o3 = (y * W + x) * 3;
      buf[o3] = mix(buf[o3], col[0], alpha);
      buf[o3 + 1] = mix(buf[o3 + 1], col[1], alpha);
      buf[o3 + 2] = mix(buf[o3 + 2], col[2], alpha);
    }
  }
}

// ============================================================================
// 7. FULL v14 5-PASS CAUSAL DATAMOSH & SLICE-TEAR RENDERER
// ============================================================================
function renderC13(W = REF_W, H = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const view: ShowcaseView = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1 / Math.max(1e-4, view.s);
  const N = W * H;

  const base = new Float32Array(N * 3);
  const heat = new Float32Array(N);
  const heroMask = new Float32Array(N);
  const protectMask = new Float32Array(N);

  const tmpRgb = new Float32Array(3);

  // ---- PASS 1: 3D Sculpted Scene + Perspective Wet-Rooftop Mirror Reflection ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const i = py * W + px;
      const o3 = i * 3;

      if (ry >= GROUND_Y) {
        const dy = ry - GROUND_Y;
        const depth = cl01(dy / 78.0);
        const perspZ = 140 / Math.max(14, dy + 14);
        const gx = (rx - REF_W * 0.5) * perspZ * 0.055;
        const gz = perspZ * 0.32;

        const puddle = sstep(0.32, 0.58, fbm2(gx * 0.72 + 2.7, gz * 0.95 + 6.4, 9));
        const seamVis = sstep(6, 22, dy);
        const seam = seamVis * ((Math.abs(fract(gx * 0.55) - 0.5) > 0.48 || Math.abs(fract(gz * 0.55) - 0.5) > 0.48) ? 1 : 0);

        const ripple =
          (2.6 * sin(dy * 0.92 + rx * 0.03) + 1.3 * sin(dy * 2.0 - rx * 0.07)) * (0.28 + 0.72 * depth) +
          (hash2(Math.floor(ry * 0.5), 9) < 0.22 ? 3.2 * (hash2(Math.floor(ry * 0.5), 11) - 0.5) : 0);

        const mirY = 2 * GROUND_Y - ry;
        const [rHeat] = evalSceneUpper(rx + ripple, mirY, transient, subBass, true, tmpRgb, 0);

        const footShR = exp(-Math.hypot((rx - (RX0 + 60)) / 24, (dy - 2) / 5.5));
        const footShL = exp(-Math.hypot((rx - (RX0 - 72)) / 22, (dy - 2) / 5.5));
        const contactSh = cl01(1 - 0.80 * Math.max(footShR, footShL));

        const reflAmt = (0.30 + 0.46 * puddle) * cl01(1.06 - depth * 0.58) * contactSh;
        let cr = mix(INK[0], tmpRgb[0], reflAmt);
        let cg = mix(INK[1], tmpRgb[1], reflAmt);
        let cb = mix(INK[2], tmpRgb[2], reflAmt);

        if (seam > 0.01) {
          const sk = 1.0 - 0.28 * seam;
          cr *= sk; cg *= sk; cb *= sk;
        }

        // Crisp rooftop parapet lip rim highlight (crimson on sun side, blazing cyan on blade side!)
        if (dy < 3.6) {
          const lip = sstep(3.6, 0.0, dy) * contactSh;
          const sideT = sstep(185, 340, rx);
          cr += mix(RED[0] * 0.50, CYAN[0] * 0.72, sideT) * lip;
          cg += mix(RED[1] * 0.22, CYAN[1] * 0.86, sideT) * lip;
          cb += mix(RED[2] * 0.26, CYAN[2] * 0.92, sideT) * lip;
        }

        // Subtle splash rings around the ronin's planted front foot
        const dSplash = Math.hypot((rx - (RX0 + 62)) / 1.0, (dy - 3.0) / 0.24);
        if (dSplash > 14 && dSplash < 40) {
          const ring = exp(-Math.abs(dSplash - 26) / 1.4) * 0.36;
          cr += CYAN[0] * ring;
          cg += CYAN[1] * ring;
          cb += CYAN[2] * ring;
        }

        base[o3] = cr;
        base[o3 + 1] = cg;
        base[o3 + 2] = cb;
        heat[i] = rHeat * 0.48 * puddle;
      } else {
        const [h, hr, pr] = evalSceneUpper(rx, ry, transient, subBass, false, base, o3);
        heat[i] = h;
        heroMask[i] = hr;
        protectMask[i] = pr;
      }
    }
  }

  // ---- PASS 2: CAUSAL P-FRAME MOTION-VECTOR BLOOM TRAILS ----
  // Resolution-independent 9-ref-px strips:
  //   - Ronin lunge wake trails LEFTWARD behind his scarf, haori & crimson back-rim
  //   - Blazing iai blade & crescent corridor bursts RIGHTWARD past the blade tip into the neon sign!
  const A = base.slice();
  const stripRefH = 9.0;
  const stairPx = Math.max(3, Math.round(7.5 * invS));
  const trailGain = 1.0 + 0.18 * subBass + 0.16 * transient;

  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    const stripId = Math.floor(ry / stripRefH);
    const pStrip = hash2(stripId, 101);
    const inActiveZone = ry > 88 && ry < 292;
    const inBladeBand = ry > 114 && ry < 224;
    if (!(inActiveZone ? pStrip < 0.68 : pStrip < 0.08)) continue;

    const dir = inBladeBand && hash2(stripId, 109) < 0.68 ? 1 : -1;
    const decayPerRefPx = (0.988 + 0.006 * hash2(stripId, 113)) * cl(0.996 + 0.003 * trailGain, 0.98, 0.997);
    const dr = powPos(decayPerRefPx, view.s);
    const stair = hash2(stripId, 127) < 0.62;

    let cr = 0, cg = 0, cb = 0, s = 0;
    for (let n = 0; n < W; n++) {
      const x = dir > 0 ? n : W - 1 - n;
      const i = y * W + x;
      const o3 = i * 3;
      const h = heat[i];
      const rx = view.ox + (x + 0.5) * view.s;

      // Seed causal P-frame sample-and-hold from blade tip / outer crescent (avoid mid-blade stubby tooth!)
      // and from the ronin's trailing wake (scarf, haori tail, crimson back-rim).
      const validSeed = dir > 0 ? (h > 0.40 && rx > 382) : (h > 0.44 && rx < 318);
      if (validSeed) {
        if (!stair || (x % stairPx === 0) || s < 0.08) {
          cr = base[o3];
          cg = base[o3 + 1];
          cb = base[o3 + 2];
        }
        s = Math.max(s, cl01((h - 0.28) * 1.48));
        continue;
      }

      s *= dr;
      if (s > 0.015 && heroMask[i] < 0.5) {
        const m = cl01(s * 0.90) * 0.76;
        A[o3] += (cr - A[o3]) * m;
        A[o3 + 1] += (cg - A[o3 + 1]) * m;
        A[o3 + 2] += (cb - A[o3 + 2]) * m;
      }
    }
  }

  // ---- PASS 3: CAUSAL 16-REF-PX MACROBLOCK DISPLACEMENTS, 8x8 DCT-BASIS RINGING & COLUMN MELTS ----
  const B = A.slice();
  const getClamp = (src: Float32Array, x: number, y: number, c: number): number => {
    const cx = cl(x, 0, W - 1);
    const cy = cl(y, 0, H - 1);
    return src[(cy * W + cx) * 3 + c];
  };

  const MB_REF = 16.0;
  const gx0 = Math.floor(view.ox / MB_REF);
  const gx1 = Math.ceil((view.ox + W * view.s) / MB_REF);
  const gy0 = Math.floor(view.oy / MB_REF);
  const gy1 = Math.ceil((view.oy + H * view.s) / MB_REF);
  const dctGain = 0.28 + 0.10 * bodyEnergy;

  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const uc = (gx + 0.5) * MB_REF;
      const vc = (gy + 0.5) * MB_REF;

      // 3 causal corruption zones (leaving upper night sky void pure #08090F!)
      const zBlade = exp(-(((uc - 394) / 82) ** 2) - (((vc - 166) / 72) ** 2));
      const zWake = exp(-(((uc - 148) / 78) ** 2) - (((vc - 208) / 68) ** 2));
      const zRefl = vc > GROUND_Y + 6 ? 0.60 * exp(-(((uc - 255) / 172) ** 2)) : 0;
      const causalProb = 0.014 + 0.48 * Math.max(zBlade, zWake, zRefl);

      if (hash2(gx, gy + 99) > causalProb) continue;

      const px0 = Math.max(0, Math.floor((gx * MB_REF - view.ox) * invS));
      const py0 = Math.max(0, Math.floor((gy * MB_REF - view.oy) * invS));
      const px1 = Math.min(W, Math.ceil(((gx + 1) * MB_REF - view.ox) * invS));
      const py1 = Math.min(H, Math.ceil(((gy + 1) * MB_REF - view.oy) * invS));
      if (px0 >= px1 || py0 >= py1) continue;

      // Strict Hero Protection check
      let maxProt = 0;
      let heroSum = 0;
      let cnt = 0;
      for (let y = py0; y < py1; y += 2) {
        for (let x = px0; x < px1; x += 2) {
          const i = y * W + x;
          if (protectMask[i] > maxProt) maxProt = protectMask[i];
          heroSum += heroMask[i];
          cnt++;
        }
      }
      if (maxProt > 0.20 || (cnt > 0 && heroSum / cnt > 0.34)) continue;

      const mode = hash2(gx, gy + 7);
      const h3 = hash2(gx + 11, gy);
      const h4 = hash2(gx, gy + 23);

      if (mode < 0.48) {
        // 3A. Displaced P-Frame Macroblock Copy + crisp codec bracket edge
        const dirSign = uc > 300 ? -1 : 1;
        const ox = Math.round((1 + Math.floor(h3 * 4)) * 8 * invS) * (h4 < 0.72 ? dirSign : -dirSign);
        const oy = Math.round((Math.floor(hash2(gx + 3, gy + 3) * 3) - 1) * 6 * invS);
        const borderCol = uc > 280 ? CYAN : RED;
        for (let y = py0; y < py1; y++) {
          for (let x = px0; x < px1; x++) {
            const i = y * W + x;
            if (heroMask[i] > 0.5) continue;
            const o3 = i * 3;
            const sr = getClamp(A, x + ox, y + oy, 0);
            const sg = getClamp(A, x + ox, y + oy, 1);
            const sb = getClamp(A, x + ox, y + oy, 2);
            const srcE = sr + sg + sb;
            const dstE = A[o3] + A[o3 + 1] + A[o3 + 2];
            const isEdge = (y === py0 && (x - px0) < (px1 - px0) * 0.50) || (x === px0 && (y - py0) < (py1 - py0) * 0.40);
            if (isEdge && srcE > 0.34 && Math.abs(srcE - dstE) > 0.14) {
              B[o3] = mix(sr, borderCol[0], 0.70);
              B[o3 + 1] = mix(sg, borderCol[1], 0.70);
              B[o3 + 2] = mix(sb, borderCol[2], 0.70);
            } else {
              B[o3] = sr;
              B[o3 + 1] = sg;
              B[o3 + 2] = sb;
            }
          }
        }
      } else if (mode < 0.80) {
        // 3B. Smooth 8x8 DCT-Basis Ringing Sub-Blocks (pure 5-ink crimson/cyan tint!)
        const subN = 2;
        const sw = Math.max(2, Math.floor((px1 - px0) / subN));
        const sh = Math.max(2, Math.floor((py1 - py0) / subN));
        for (let syi = 0; syi < subN; syi++) {
          for (let sxi = 0; sxi < subN; sxi++) {
            const xA = px0 + sxi * sw;
            const yA = py0 + syi * sh;
            const xB = sxi === subN - 1 ? px1 : Math.min(px1, xA + sw);
            const yB = syi === subN - 1 ? py1 : Math.min(py1, yA + sh);
            let ar = 0, ag = 0, ab = 0, nn = 0;
            for (let y = yA; y < yB; y++) {
              for (let x = xA; x < xB; x++) {
                const o3 = (y * W + x) * 3;
                ar += A[o3]; ag += A[o3 + 1]; ab += A[o3 + 2];
                nn++;
              }
            }
            if (nn === 0) continue;
            ar /= nn; ag /= nn; ab /= nn;
            if (ar + ag + ab < 0.15) continue;
            const hs = hash2(gx * 2 + sxi, gy * 2 + syi, 31);
            const fu = 1 + Math.floor(hs * 2.5);
            const fv = Math.floor(hash2(gy * 2 + syi, gx * 2 + sxi, 37) * 2.5);
            const tint = uc > 290 ? CYAN : hs < 0.58 ? RED : CYAN;
            const bw = Math.max(1, xB - xA);
            const bh = Math.max(1, yB - yA);
            for (let y = yA; y < yB; y++) {
              const cv = cos((PI * fv * (2 * (y - yA) + 1)) / (2 * bh));
              for (let x = xA; x < xB; x++) {
                const i = y * W + x;
                if (heroMask[i] > 0.5) continue;
                const basis = cos((PI * fu * (2 * (x - xA) + 1)) / (2 * bw)) * cv;
                const t = cl01(0.5 + basis * 0.5);
                const o3 = i * 3;
                // Strictly blend toward INK or canonical tint (zero off-palette green/yellow!)
                const tgt = basis >= 0 ? tint : VIO_DEEP;
                const amt = Math.abs(basis) * dctGain * (0.45 + 0.55 * t);
                B[o3] = mix(ar, tgt[0], amt);
                B[o3 + 1] = mix(ag, tgt[1], amt);
                B[o3 + 2] = mix(ab, tgt[2], amt);
              }
            }
          }
        }
      } else {
        // 3C. Vertical Column Melt Drip
        const meltPx = Math.round(MB_REF * (1.2 + h3 * 2.4) * invS);
        for (let x = px0; x < px1; x++) {
          const yStart = Math.min(H - 1, py0 + Math.floor(hash2(x, gy, 17) * 3));
          const sr = A[(yStart * W + x) * 3];
          const sg = A[(yStart * W + x) * 3 + 1];
          const sb = A[(yStart * W + x) * 3 + 2];
          if (sr + sg + sb < 0.16) continue;
          const yEnd = Math.min(H, yStart + meltPx);
          for (let y = yStart; y < yEnd; y++) {
            const i = y * W + x;
            if (heroMask[i] > 0.5) break;
            const t = (y - yStart) / Math.max(1, meltPx);
            const fade = (1 - 0.52 * t) * 0.76;
            const o3 = i * 3;
            B[o3] = mix(B[o3], sr * (1 - 0.28 * t), fade);
            B[o3 + 1] = mix(B[o3 + 1], sg * (1 - 0.28 * t), fade);
            B[o3 + 2] = mix(B[o3 + 2], sb * (1 - 0.28 * t), fade);
          }
        }
      }
    }
  }

  // ---- PASS 4: HERO-AWARE SLICE-TEAR SHEAR BANDS & PURE 5-INK CRIMSON/CYAN CHROMATIC SPLIT ----
  // Uses true 5-ink spectral edge dispersion (pure #FF3B2F crimson ghost right + #38F2FF cyan ghost left)
  // so ZERO muddy yellow or neon-green RGB artifacts ever contaminate the canonical 5-ink palette!
  const tearGain = 1.0 + 0.32 * transient + 0.16 * subBass;
  // [y0Ref, heightRef, offsetRef, shearSlope, heroSlipScale]
  const TEAR_BANDS: readonly (readonly [number, number, number, number, number])[] = [
    [76, 8, -24, 0.3, 0.0],    // Upper slit-sun crown & top neon sign tear (0 slip on kasa!)
    [104, 5, 18, -0.4, 0.0],   // High tower deck shear
    [138, 12, 36, 0.8, 0.05],  // HERO BLADE-ALTITUDE SHEAR: rips right vertical neon sign & iai shockwave!
    [174, 6, -26, -0.5, 0.08], // Mid scarf/tower wake tear
    [206, 9, 28, 0.4, 0.10],   // Lower iai crescent / scabbard wake tear
    [248, 5, -20, 0.0, 0.12],  // Lower hakama / skyline tear
    [282, 4, 16, 0.0, 0.06],   // Rooftop parapet micro-shear
    [310, 11, -30, -0.6, 0.25],// Wet rooftop puddle mirror tear
    [334, 5, 22, 0.3, 0.25],   // Lower reflection glitch bar
  ];

  const rng = new Xoshiro128(0xc13d47a);
  const bandJit = TEAR_BANDS.map(() => (rng.nextFloat() - 0.5) * 4.0);

  const lumaOf = (src: Float32Array, x: number, y: number): number => {
    const cx = cl(x, 0, W - 1);
    const o3 = (y * W + cx) * 3;
    return src[o3] * 0.30 + src[o3 + 1] * 0.55 + src[o3 + 2] * 0.15;
  };

  const C = new Float32Array(N * 3);
  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    const rowBin = Math.floor(ry) >> 3;
    const kband = ((rowBin % 7) + 7) % 7 === 0;

    let bgDx = 0;
    let heroSlip = 0;
    let boost = 0;
    let isSeam = false;

    if (kband && ry > 36 && ry < 344) {
      bgDx += (hash2(rowBin, 41) - 0.5) * 20.0 * tearGain;
      boost = 0.14;
    }

    for (let bi = 0; bi < TEAR_BANDS.length; bi++) {
      const [y0, bh, ox, sh, hSlip] = TEAR_BANDS[bi];
      if (ry >= y0 && ry < y0 + bh) {
        const d = (ox + bandJit[bi] + sh * (ry - y0)) * tearGain;
        bgDx += d;
        heroSlip = Math.max(heroSlip, hSlip);
        if (ry - y0 < 1.1 || y0 + bh - ry < 1.1) {
          boost = Math.max(boost, 0.22);
          isSeam = true;
        }
      }
    }

    const absBgDx = Math.abs(bgDx);
    const bgOffPx = Math.round(bgDx * invS);
    const bgCaPx = Math.max(1, Math.round((1.5 + 0.15 * absBgDx) * tearGain * invS));
    const heroCaPx = Math.max(1, Math.round(1.3 * invS));

    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const o3 = i * 3;
      const hm = heroMask[i];
      const pm = protectMask[i];

      if (hm > 0.5) {
        const slipPx = pm > 0.65 ? 0 : Math.round(bgDx * heroSlip * invS);
        const sx = cl(x - slipPx, 0, W - 1);
        const so3 = (y * W + sx) * 3;
        let r = B[so3];
        let g = B[so3 + 1];
        let b = B[so3 + 2];
        const lm = r * 0.30 + g * 0.55 + b * 0.15;
        const dRed = Math.max(0, lumaOf(B, sx + heroCaPx, y) - lm);
        const dCyn = Math.max(0, lumaOf(B, sx - heroCaPx, y) - lm);
        // Tight pure crimson/cyan micro-fringe on razor silhouette edges only!
        r += RED[0] * dRed * 0.45 + CYAN[0] * dCyn * 0.32;
        g += RED[1] * dRed * 0.28 + CYAN[1] * dCyn * 0.48;
        b += RED[2] * dRed * 0.30 + CYAN[2] * dCyn * 0.52;
        C[o3] = r;
        C[o3 + 1] = g;
        C[o3 + 2] = b;
      } else {
        const rx = view.ox + (x + 0.5) * view.s;
        let sx = cl(x - bgOffPx, 0, W - 1);
        // Keep mid-katana shaft and front kasa brim silhouette razor-clean from stray shear echoes!
        if (heroMask[y * W + sx] > 0.5 && ((rx > 325 && rx < 404 && ry > 152 && ry < 182) || (rx > 282 && rx < 368 && ry > 132 && ry < 156))) {
          sx = x;
        }
        const so3 = (y * W + sx) * 3;
        let r = B[so3];
        let g = B[so3 + 1];
        let b = B[so3 + 2];

        // Pure 5-ink crimson-right / cyan-left chromatic dispersion (ZERO neon green or yellow!)
        const lm = r * 0.30 + g * 0.55 + b * 0.15;
        const lR = lumaOf(B, sx + bgCaPx, y);
        const lL = lumaOf(B, sx - bgCaPx, y);
        const dRed = Math.max(0, lR - lm);
        const dCyn = Math.max(0, lL - lm);
        const caGain = absBgDx > 4 ? 0.82 : 0.48;
        r += RED[0] * dRed * caGain + CYAN[0] * dCyn * caGain * 0.60;
        g += RED[1] * dRed * caGain * 0.45 + CYAN[1] * dCyn * caGain * 0.92;
        b += RED[2] * dRed * caGain * 0.48 + CYAN[2] * dCyn * caGain * 1.00;

        // Canonical `(y>>3)%7===0` & shear-seam signal boost (keeps pure #08090F void pristine!)
        if (boost > 0) {
          const sig = cl01((r + g + b - 0.16) * 2.4);
          if (sig > 0.02) {
            const bAmt = boost * sig;
            const seamCol = isSeam ? (r > b ? RED : CYAN) : BONE;
            r += seamCol[0] * bAmt * 0.72;
            g += seamCol[1] * bAmt * 0.65;
            b += seamCol[2] * bAmt * 0.78;
          }
        }
        C[o3] = r;
        C[o3 + 1] = g;
        C[o3 + 2] = b;
      }
    }
  }

  // ---- PASS 5: CANONICAL 5-INK BROADCAST GRADE, CLEAN SCANLINE BITE & BOLD BREAKCORE HUD ----
  if (showHud) {
    const k = Math.max(1, invS * 1.72);
    const padX = Math.round(9 * invS);
    const topY = Math.round(8 * invS);

    // Top-left: crimson REC indicator + >REC 00:01:96 with tight cyan broadcast ghost
    fillRect(C, W, H, padX, topY + 1.0 * k, 3.0 * k, 3.0 * k, RED, 1.0);
    drawHudText(C, W, H, padX + 5.2 * k + 1.4 * invS, topY, k, '>REC 00:01:96', CYAN, 0.36);
    drawHudText(C, W, H, padX + 5.2 * k, topY, k, '>REC 00:01:96', RED, 1.0);

    // Top-right: C13//MOSH in electric cyan + tight crimson broadcast ghost
    drawHudText(C, W, H, W - padX - 1.4 * invS, topY, k, 'C13//MOSH', RED, 0.34, true);
    drawHudText(C, W, H, W - padX, topY, k, 'C13//MOSH', CYAN, 1.0, true);

    // Bottom broadcast timeline scrub bar & P-frame telemetry
    const barY = H - Math.round(28 * invS);
    const barW = W - padX * 2;
    fillRect(C, W, H, padX, barY, barW, Math.max(1, Math.round(1.6 * invS)), VIO_HI, 0.94);
    for (let t = 1; t < 8; t++) {
      const tx = padX + (barW * t) / 8;
      fillRect(C, W, H, tx, barY - 1.5 * invS, Math.max(1, Math.round(invS)), Math.round(4.6 * invS), CYAN, 0.45);
    }
    const playX = padX + barW * 0.62;
    fillRect(C, W, H, playX - 1.6 * invS, barY - 4.2 * invS, Math.max(2, Math.round(3.2 * invS)), Math.round(10.0 * invS), RED, 1.0);

    const botY = H - Math.round(17 * invS);
    drawHudText(C, W, H, padX, botY, k, 'P-FRAME 0X0C  MV>>>', BONE, 0.98);
    drawHudText(C, W, H, W - padX, botY, k, '196BPM', RED, 1.0, true);
  }

  // Final RGBA conversion: clean broadcast scanline bite + soft-shoulder highlight protection
  const out = new Uint8Array(N * 4);
  for (let y = 0; y < H; y++) {
    const ry = view.oy + (y + 0.5) * view.s;
    const scanOdd = (Math.floor(ry * 0.75) & 1) === 1;
    const scanDim = scanOdd ? 0.925 : 1.0;

    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const o3 = i * 3;
      const o4 = i * 4;
      let r = C[o3];
      let g = C[o3 + 1];
      let b = C[o3 + 2];

      const energy = r + g + b;
      const dim = energy > 0.14 ? scanDim : 1.0;
      r *= dim;
      g *= dim;
      b *= dim;

      if (r > 0.93) r = 0.93 + 0.07 * (1 - exp(-(r - 0.93) * 3.8));
      if (g > 0.93) g = 0.93 + 0.07 * (1 - exp(-(g - 0.93) * 3.8));
      if (b > 0.93) b = 0.93 + 0.07 * (1 - exp(-(b - 0.93) * 3.8));

      r = Math.max(INK[0], r);
      g = Math.max(INK[1], g);
      b = Math.max(INK[2], b);

      out[o4] = r >= 1 ? 255 : Math.round(r * 255);
      out[o4 + 1] = g >= 1 ? 255 : Math.round(g * 255);
      out[o4 + 2] = b >= 1 ? 255 : Math.round(b * 255);
      out[o4 + 3] = 255;
    }
  }
  return out;
}

export const SHOWCASE: Showcase = {
  code: 'C13',
  id: 'causal_datamosh',
  title: 'Causal Datamosh & Slice-Tear',
  subject:
    'Iai at Tower 196 — a sculpted 3D kasa-hatted ronin mid quick-draw ripping a pirate-radio broadcast on a rain-slicked rooftop beneath a slit crimson sun and 3D lattice transmitter tower, rendered with causal P-frame motion-vector bloom trails, macroblock/DCT-basis corruption, and hero-aware slice-tear crimson/cyan chromatic shear',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderC13(width, height, opts),
};
