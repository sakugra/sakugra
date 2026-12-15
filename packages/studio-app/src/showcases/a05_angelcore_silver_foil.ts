// A05 Angelcore Silver Foil — "The Ophanim Reliquary" (v14 Embossed Silver-Foil Overhaul):
// Monumental hot-stamped sterling-silver foil reliquary embossed over deep midnight-indigo cardstock (#0D101A)
// with visible blind-debossed Gothic rose-window tracery & radiant cathedral rays.
// Six grandly sweeping, organically curved seraphic wings (chalice-arched upper & middle pinions plus draped
// lower guardian wings) chased with luminous filigree scroll-veins, pearl-beaded quills, and oxidized sterling
// depth shadows; three bold interlocked 3D ray-traced ophanim armillary eye-wheels with antique oxidized channels,
// beaded filigree rails, and hypnotic sapphire-silver watch-eyes weaving over and under a hollow-ground diamond
// greatsword with a winged Gothic crossguard, blazing central Throne-Eye, spiral-fluted grip, and floating tilted
// double-band crown halo piercing a monumental carved Gothic lancet reliquary altar.
// Shaded with 2x2 supersampled analytical 3D normals, hammered silver-foil micro-emboss, high-contrast studio
// foil reflections, circular-brushed anisotropy, holographic icy-cyan/pearl-lilac edge dispersion, and signature
// blazing 4-point silver_starburst flares & jewel sparkles (zero coarse Bayer dither soup).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy, and
// 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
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

// Canonical A05 Angelcore Silver Foil palette: ['0d101a', '293147', '6e7b9c', 'c9d4ec', 'ffffff'], accent 'e6f1ff'
const VELVET: C3 = [13, 16, 26]; // #0D101A midnight indigo cardstock
const INDIGO: C3 = [41, 49, 71]; // #293147 deep oxidized sterling / cathedral shadow
const PEWTER: C3 = [110, 123, 156]; // #6E7B9C cool brushed pewter
const SILVER: C3 = [201, 212, 236]; // #C9D4EC bright sterling foil
const WHITE: C3 = [255, 255, 255]; // #FFFFFF blinding platinum highlight
const ICE: C3 = [230, 241, 255]; // #E6F1FF icy sapphire-foil accent

// Reference composition canvas (480x360) — monumental reliquary presence with clean breathing margins
const REF_W = 480;
const REF_H = 360;
const CX = 240;
const CY_EYE = 148; // Central Throne-Eye & crossguard heart
const CY_RING = 166; // Ophanim armillary wheel center
const PLINTH_TOP = 294;
const PLINTH_BOT = 338;

// Material IDs
const M_BG = 0;
const M_NIMBUS = 1;
const M_FEATHER_VANE = 2;
const M_FEATHER_WIRE = 3;
const M_RING_BODY = 4;
const M_RING_FILIGREE = 5;
const M_EYE_BEZEL = 6;
const M_SCLERA = 7;
const M_IRIS = 8;
const M_PUPIL = 9;
const M_BLADE = 10;
const M_HILT = 11;
const M_HALO = 12;
const M_PLINTH = 13;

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

// Studio silver-foil lighting rig (Y-down screen coords, +Z toward viewer)
const L_KEY = unit3(-0.48, -0.58, 0.66);
const L_RIM = unit3(0.68, -0.22, 0.70);
const L_BOT = unit3(0.06, 0.74, 0.67);
const H_KEY = unit3(L_KEY[0], L_KEY[1], L_KEY[2] + 1);
const H_RIM = unit3(L_RIM[0], L_RIM[1], L_RIM[2] + 1);

// 3x3 Euler rotation basis for tilted 3D ophanim rings & halo
interface RingBasis {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly R: number;
  readonly tube: number;
  readonly ux: number; readonly uy: number; readonly uz: number;
  readonly vx: number; readonly vy: number; readonly vz: number;
  readonly wx: number; readonly wy: number; readonly wz: number;
  readonly beads: number;
  readonly eyes: number;
  readonly eyePhase: number;
  readonly isHalo: boolean;
}

function makeRingBasis(
  cx: number,
  cy: number,
  cz: number,
  R: number,
  ax: number,
  ay: number,
  az: number,
  tube: number,
  eyes: number,
  beads: number,
  eyePhase = 0.5,
  isHalo = false,
): RingBasis {
  const cA = cos(ax), sA = sin(ax);
  const cB = cos(ay), sB = sin(ay);
  const cC = cos(az), sC = sin(az);
  const rot = (x: number, y: number, z: number): V3 => {
    const y1 = y * cA - z * sA;
    const z1 = y * sA + z * cA;
    const x2 = x * cB + z1 * sB;
    const z2 = -x * sB + z1 * cB;
    const x3 = x2 * cC - y1 * sC;
    const y3 = x2 * sC + y1 * cC;
    return [x3, y3, z2];
  };
  const u = rot(1, 0, 0);
  const v = rot(0, 1, 0);
  const w = rot(0, 0, 1);
  return {
    cx, cy, cz, R, tube,
    ux: u[0], uy: u[1], uz: u[2],
    vx: v[0], vy: v[1], vz: v[2],
    wx: w[0], wy: w[1], wz: w[2],
    beads, eyes, eyePhase, isHalo,
  };
}

function ringPoint(rb: RingBasis, t: number): V3 {
  const ct = cos(t), st = sin(t);
  return [
    rb.cx + rb.R * (ct * rb.ux + st * rb.vx),
    rb.cy + rb.R * (ct * rb.uy + st * rb.vy),
    rb.cz + rb.R * (ct * rb.uz + st * rb.vz),
  ];
}

function ringTangent(rb: RingBasis, t: number): V3 {
  const ct = cos(t), st = sin(t);
  return unit3(
    -st * rb.ux + ct * rb.vx,
    -st * rb.uy + ct * rb.vy,
    -st * rb.uz + ct * rb.vz,
  );
}

// ---------- Precomputed Wing Feather Geometry (Sweeping Curving Chalice-Arched Seraphim Wings!) ----------
interface FeatherSpine {
  readonly n: number;
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly tx: Float64Array;
  readonly ty: Float64Array;
  readonly w: Float64Array;
  readonly z: Float64Array;
  readonly scrollFreq: number;
  readonly isCovert: boolean;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function buildSeraphWings(): FeatherSpine[] {
  const out: FeatherSpine[] = [];

  interface WingSpec {
    readonly rootX: number;
    readonly rootY: number;
    readonly degStart: number;
    readonly degEnd: number;
    readonly len: number;
    readonly width: number;
    readonly count: number;
    readonly bend: number; // strong graceful upward/downward seraphic sweep!
    readonly bendPow: number;
    readonly zBase: number;
    readonly zStep: number;
    readonly scrollFreq: number;
    readonly isCovert: boolean;
    readonly lenProfile: (fNorm: number) => number;
  }

  // Preserves the iconic lush enveloping 6-wing cathedral silhouette of the v13 Before plate
  // while keeping generous margins inside 480x360 so zero wingtips clip!
  const specs: WingSpec[] = [
    // 1. Upper Crown Seraph Pair — gracefully arching upward & subtly inward like Gothic lancets behind the halo
    {
      rootX: 14,
      rootY: 136,
      degStart: -84,
      degEnd: -44,
      len: 108,
      width: 11.4,
      count: 7,
      bend: -0.34,
      bendPow: 1.5,
      zBase: -108,
      zStep: 3.4,
      scrollFreq: 8.5,
      isCovert: false,
      lenProfile: (u) => 0.80 + 0.22 * sin(u * PI * 0.92 + 0.14),
    },
    // Upper covert tier
    {
      rootX: 15,
      rootY: 138,
      degStart: -78,
      degEnd: -46,
      len: 64,
      width: 9.0,
      count: 4,
      bend: -0.22,
      bendPow: 1.4,
      zBase: -82,
      zStep: 2.8,
      scrollFreq: 5.5,
      isCovert: true,
      lenProfile: (u) => 0.82 + 0.18 * sin(u * PI),
    },
    // 2. Grand Primary Chalice-Swept Middle Pair — lush enveloping arc curving OUT then SOARING UPWARD!
    {
      rootX: 20,
      rootY: 158,
      degStart: -36,
      degEnd: 24,
      len: 186,
      width: 13.0,
      count: 10,
      bend: -0.68, // Sweeps wide outward then curls gracefully UPWARD like the Before plate's seraph wings!
      bendPow: 1.55,
      zBase: -120,
      zStep: 3.4,
      scrollFreq: 11.0,
      isCovert: false,
      // Sweeping scalloped envelope: longest along the soaring mid-upper arc, tapering gracefully below
      lenProfile: (u) => 0.68 + 0.34 * powPos(sin((1 - u) * PI * 0.88 + 0.16), 0.72),
    },
    // Middle covert tier (nested ornate silver plumage bridging the shoulder)
    {
      rootX: 20,
      rootY: 158,
      degStart: -32,
      degEnd: 20,
      len: 114,
      width: 10.6,
      count: 6,
      bend: -0.44,
      bendPow: 1.45,
      zBase: -82,
      zStep: 3.0,
      scrollFreq: 7.5,
      isCovert: true,
      lenProfile: (u) => 0.78 + 0.22 * sin(u * PI * 0.92 + 0.12),
    },
    // 3. Lower Draped Guardian Pair — lush seraph robes sweeping outward & curving DOWNWARD to cradle the blade & plinth!
    {
      rootX: 16,
      rootY: 174,
      degStart: 22,
      degEnd: 70,
      len: 124,
      width: 11.2,
      count: 8,
      bend: 0.44,
      bendPow: 1.5,
      zBase: -106,
      zStep: 3.2,
      scrollFreq: 9.0,
      isCovert: false,
      lenProfile: (u) => 0.76 + 0.25 * sin(u * PI * 0.92 + 0.14),
    },
    // Lower covert tier
    {
      rootX: 16,
      rootY: 174,
      degStart: 26,
      degEnd: 66,
      len: 72,
      width: 9.0,
      count: 5,
      bend: 0.28,
      bendPow: 1.4,
      zBase: -78,
      zStep: 2.8,
      scrollFreq: 6.0,
      isCovert: true,
      lenProfile: (u) => 0.80 + 0.20 * sin(u * PI),
    },
  ];

  const NSEG = 24;
  for (const sp of specs) {
    for (const side of [1, -1]) {
      for (let f = 0; f < sp.count; f++) {
        const fNorm = sp.count > 1 ? f / (sp.count - 1) : 0.5;
        const deg = mix(sp.degStart, sp.degEnd, fNorm);
        const baseRad = (deg * PI) / 180;
        const L = sp.len * sp.lenProfile(fNorm);
        const Wmax = sp.width * (0.88 + 0.18 * sin(fNorm * PI));
        // Graceful overlapping depth stack so outer & upper tiers cast crisp shadow depth on deeper plumes
        const z0 = sp.zBase + (sp.count - 1 - f) * sp.zStep;

        const px = new Float64Array(NSEG + 1);
        const py = new Float64Array(NSEG + 1);
        const tx = new Float64Array(NSEG + 1);
        const ty = new Float64Array(NSEG + 1);
        const w = new Float64Array(NSEG + 1);
        const z = new Float64Array(NSEG + 1);

        let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
        let xCur = CX + side * sp.rootX;
        let yCur = sp.rootY;
        const ds = L / NSEG;

        for (let k = 0; k <= NSEG; k++) {
          const u = k / NSEG;
          // Progressive organic curve (chalice sweep upward on middle/upper, robe drape downward on lower)
          const curveAmt = sp.bend * powPos(u, sp.bendPow) * (0.84 + 0.28 * fNorm);
          const ang = baseRad + curveAmt;
          const dx = side * cos(ang);
          const dy = sin(ang);
          px[k] = xCur;
          py[k] = yCur;
          tx[k] = dx;
          ty[k] = dy;
          // Lush sculpted seraph plume silhouette: full rounded body tapering to a graceful arched tip
          const swell = powPos(sin(cl01(u) * PI), 0.58) * (0.76 + 0.30 * (1 - u));
          const wk = Wmax * swell + (1 - u) * 0.9;
          w[k] = wk;
          // Slight graceful bow forward so sweeping wing crests catch blazing foil highlights
          z[k] = z0 + 11.0 * sin(u * PI * 0.85);

          if (xCur - wk - 2 < minX) minX = xCur - wk - 2;
          if (xCur + wk + 2 > maxX) maxX = xCur + wk + 2;
          if (yCur - wk - 2 < minY) minY = yCur - wk - 2;
          if (yCur + wk + 2 > maxY) maxY = yCur + wk + 2;

          const uMid = cl01(u + 0.5 / NSEG);
          const angMid = baseRad + sp.bend * powPos(uMid, sp.bendPow) * (0.84 + 0.28 * fNorm);
          xCur += side * cos(angMid) * ds;
          yCur += sin(angMid) * ds;
        }

        out.push({
          n: NSEG,
          px,
          py,
          tx,
          ty,
          w,
          z,
          scrollFreq: sp.scrollFreq,
          isCovert: sp.isCovert,
          minX,
          maxX,
          minY,
          maxY,
        });
      }
    }
  }
  return out;
}

const FEATHERS = buildSeraphWings();

// Precomputed 3 bold interlocked Ophanim armillary eye-wheels + floating tilted crown halo
const OPHANIM_RINGS: readonly RingBasis[] = [
  // Outer sweeping hero wheel (diagonal /) — slightly bolder antique silver band!
  makeRingBasis(CX, CY_RING, 0, 74, 1.04, 0.16, 0.44, 5.4, 8, 38, 0.35, false),
  // Mid counter-tilted wheel (diagonal \)
  makeRingBasis(CX, CY_RING, 0, 65, 1.06, -0.18, -0.52, 4.9, 8, 34, 0.15, false),
  // Inner steep gyroscopic wheel weaving over & under the greatsword blade
  makeRingBasis(CX, CY_RING + 2, 0, 56, 0.46, 1.12, 0.18, 4.4, 6, 30, 0.5, false),
];

const HALO_OUTER = makeRingBasis(CX, 52, 16, 30, 1.24, 0.04, -0.05, 2.25, 0, 26, 0, true);
const HALO_INNER = makeRingBasis(CX, 52, 16, 23.5, 1.24, 0.04, -0.05, 1.05, 0, 0, 0, true);

// Precomputed winged Gothic crossguard spline points (symmetric left/right)
interface GuardPt {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly u: number;
}

function buildCrossguardArm(side: number): GuardPt[] {
  const pts: GuardPt[] = [];
  const N = 36;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    let gx: number, gy: number, gz: number, gw: number;
    if (t <= 0.82) {
      const u = t / 0.82;
      gx = 11 + u * 48;
      gy = -12.0 * u * u + 3.0 * sin(u * PI * 1.4);
      gz = 38 - 4.5 * u;
      gw = 5.8 * (1 - 0.55 * u) + 1.3 * exp(-sq((u - 0.55) / 0.12));
    } else {
      const u = (t - 0.82) / 0.18;
      const a = -0.35 + u * TAU * 0.74;
      const r = 5.6 * (1 - 0.54 * u);
      gx = 59 + r * cos(a) - 4.0;
      gy = -12.0 - 3.8 - r * sin(a);
      gz = 33.5 - 1.5 * u;
      gw = 2.3 * (1 - 0.52 * u);
    }
    pts.push({ x: CX + side * gx, y: CY_EYE + gy, z: gz, w: gw, u: t });
  }
  return pts;
}

const GUARD_RIGHT = buildCrossguardArm(1);
const GUARD_LEFT = buildCrossguardArm(-1);

// High-contrast embossed sterling-foil environment reflection map
// Rich oxidized-indigo dark bands contrasting against blazing icy-platinum studio highlights + subtle angel-prism iridescence!
function sampleSilverEnv(rx: number, ry: number, rz: number, dispShift: number): [number, number, number] {
  const sky = cl01(-ry * 0.58 + 0.44);
  const softTop = exp(-sq((ry + 0.66) / 0.30)) * (0.68 + 0.32 * exp(-sq((rx + 0.22) / 0.48)));
  const softLeft = exp(-sq((rx + 0.70) / 0.26)) * exp(-sq((ry + 0.14) / 0.54));
  const softRight = exp(-sq((rx - 0.72) / 0.25)) * exp(-sq((ry + 0.08) / 0.52));
  const horizonDark = exp(-sq((ry - 0.17) / 0.25));
  const frontGlint = exp(-sq((rz - 0.90) / 0.24)) * 0.48;

  let base = 0.12 + 0.34 * sky + 0.96 * softTop + 0.74 * softLeft + 0.54 * softRight + frontGlint;
  // Crisp oxidized-indigo reflection trough gives genuine hot-stamped foil depth & metallic liquid pop
  base *= 1 - 0.58 * horizonDark;
  base = cl(base, 0.05, 1.52);

  // Subtle iridescent holographic silver-foil shift (glacial cyan <-> pure platinum <-> ethereal pearl-lavender)
  const irid = sin((rx * 3.0 - ry * 2.4 + rz * 1.6) * PI);
  const r = base * (0.87 + 0.11 * irid * dispShift);
  const g = base * (0.93 - 0.02 * irid * dispShift);
  const b = base * (1.08 + 0.07 * (1 - irid) * dispShift);
  return [r, g, b];
}

// Atmospheric cathedral midnight-velvet cardstock (#0D101A) with visible blind-debossed Gothic rose-window & holy light rays!
function evalBackdrop(
  rx: number,
  ry: number,
  subBass: number,
  bodyEnergy: number,
): [number, number, number] {
  const dx = rx - CX;
  const dy = ry - CY_RING;
  const r = Math.hypot(dx, dy);
  const a = atan2(dy, dx);

  // Sacred radial cathedral aureole & soft silver-blue rays behind the wings (restores Before plate's mystic aura!)
  const haloGlow = exp(-(r * r) / (168 * 168)) * (0.21 + 0.06 * bodyEnergy);
  const rays = (0.5 + 0.5 * cos(a * 12)) * exp(-r / 155) * 0.115;

  // Crisp blind-debossed Gothic rose-window tracery + trefoil petals + outer lancet cathedral shafts
  const band = (v: number, w: number): number => Math.max(0, 1 - Math.abs(v) / w);
  let deboss = 0;
  deboss += band(r - 134, 1.6) * 0.85;
  deboss += band(r - 144, 1.15) * 0.65;
  deboss += band(r - 92, 1.25) * 0.52;
  if (r > 92 && r < 134) {
    // 16 Gothic rose mullions + scalloped trefoil petals
    const ang16 = Math.abs(sin(a * 8));
    deboss += Math.max(0, 1 - (ang16 * r) / 1.35) * 0.68;
    const petalR = 113 + 18 * cos(a * 16);
    deboss += band(r - petalR, 1.25) * 0.65;
  }
  // Subtle cathedral lancet arches at the left & right flanks (extends seamlessly into 16:9 & 9:16!)
  if (r > 148) {
    const colDist = Math.abs((((rx - CX + 3200) % 58) + 58) % 58 - 29);
    const lancet = band(colDist - 22, 1.2) * ss(28, 92, ry) * (1 - ss(PLINTH_BOT + 10, PLINTH_BOT + 48, ry));
    deboss += lancet * 0.42;
  }
  const dbLift = deboss * (0.145 + 0.04 * subBass) * exp(-Math.max(0, r - 144) / 165);

  // Subtle foil-stock matte shimmer (low-frequency velvet grain, zero salt-pepper!)
  const vGrad = 1 - 0.09 * cl01(Math.abs(ry - 172) / 215);
  const tooth = (vnoise(rx * 0.16, ry * 0.16, 11) - 0.5) * 0.015;

  const baseR = (VELVET[0] / 255) * vGrad + haloGlow * 0.34 + rays * 0.40 + dbLift * 0.62 + tooth;
  const baseG = (VELVET[1] / 255) * vGrad + haloGlow * 0.42 + rays * 0.49 + dbLift * 0.74 + tooth;
  const baseB = (VELVET[2] / 255) * vGrad + haloGlow * 0.66 + rays * 0.74 + dbLift * 1.12 + tooth * 1.2;
  return [cl01(baseR), cl01(baseG), cl01(baseB)];
}

function render(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = width;
  const H = height;
  const asp = W / Math.max(1, H);
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && passPeel === 'print';
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const effOpts: ShowcaseRenderOptions =
    opts.cam || opts.aspectMode === 'contain' || asp <= 4 / 3 + 0.01
      ? opts
      : { ...opts, cam: { panY: -8 * Math.min(1, (asp - 4 / 3) / (16 / 9 - 4 / 3)) } };

  const view = showcaseView(W, H, effOpts, REF_W, REF_H);
  const pxPerRef = 1 / view.s;

  // 2x2 supersampled geometric G-buffer
  const SS = 2;
  const GW = W * SS;
  const GH = H * SS;
  const GN = GW * GH;
  const stepS = view.s / SS;
  const ox0 = view.ox + 0.5 * stepS;
  const oy0 = view.oy + 0.5 * stepS;

  const refX = (gx: number): number => ox0 + gx * stepS;
  const refY = (gy: number): number => oy0 + gy * stepS;
  const gxOf = (rx: number): number => (rx - ox0) / stepS;
  const gyOf = (ry: number): number => (ry - oy0) / stepS;

  const ZB = new Float32Array(GN).fill(-1e6);
  const NX = new Float32Array(GN);
  const NY = new Float32Array(GN);
  const NZ = new Float32Array(GN).fill(1);
  const MAT = new Uint8Array(GN);
  const AUX = new Float32Array(GN);

  const writeSample = (
    idx: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    mat: number,
    aux = 0,
  ): void => {
    if (z <= ZB[idx]) return;
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    ZB[idx] = z;
    NX[idx] = nx * inv;
    NY[idx] = ny * inv;
    NZ[idx] = nz * inv;
    MAT[idx] = mat;
    AUX[idx] = aux;
  };

  // =========================================================================
  // PASS 1: OUTER CELESTIAL SILVER NIMBUS ASTROLABE RING (behind the wings)
  // =========================================================================
  {
    const R1 = 126;
    const R2 = 133;
    const x0 = Math.max(0, Math.floor(gxOf(CX - R2 - 12)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(CX + R2 + 12)));
    const y0 = Math.max(0, Math.floor(gyOf(CY_RING - R2 - 12)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(CY_RING + R2 + 12)));
    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      const dy = ry - CY_RING;
      const row = gy * GW;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const dx = rx - CX;
        const r = Math.hypot(dx, dy);
        if (r < R1 - 9 || r > R2 + 10) continue;
        const dr1 = r - R1;
        const dr2 = r - R2;
        const a = atan2(dy, dx);
        const tickA = Math.abs(sin(a * 4));
        const tick = tickA < 0.030 && r > R1 - 6 && r < R2 + 7 ? (1 - tickA / 0.030) * (1 - Math.abs(r - (R1 + R2) * 0.5) / 9.5) : 0;
        let zRel = 0;
        let nr = 0;
        let bright = 0.72;
        if (Math.abs(dr1) <= 1.55) {
          const q = dr1 / 1.55;
          zRel = 1.75 * Math.sqrt(Math.max(0, 1 - q * q));
          nr = q * 0.82;
          bright = 0.94;
        }
        if (Math.abs(dr2) <= 0.85) {
          const q = dr2 / 0.85;
          const z2 = 1.2 * Math.sqrt(Math.max(0, 1 - q * q));
          if (z2 > zRel) { zRel = z2; nr = q * 0.75; bright = 0.68; }
        }
        if (tick > 0.16) {
          zRel = Math.max(zRel, 1.65 * tick);
          bright = 1.0;
        }
        if (zRel > 0.08) {
          const invR = 1 / (r || 1);
          writeSample(row + gx, -132 + zRel, dx * invR * nr, dy * invR * nr, 0.76, M_NIMBUS, bright);
        }
      }
    }
  }

  // =========================================================================
  // PASS 2: SIX SWEEPING CHASED-FILIGREE SERAPHIC WINGS
  // =========================================================================
  for (const ft of FEATHERS) {
    const fx0 = Math.max(0, Math.floor(gxOf(ft.minX)));
    const fx1 = Math.min(GW - 1, Math.ceil(gxOf(ft.maxX)));
    const fy0 = Math.max(0, Math.floor(gyOf(ft.minY)));
    const fy1 = Math.min(GH - 1, Math.ceil(gyOf(ft.maxY)));
    if (fx0 > fx1 || fy0 > fy1) continue;

    for (let k = 0; k < ft.n; k++) {
      const ax = ft.px[k], ay = ft.py[k];
      const bx = ft.px[k + 1], by = ft.py[k + 1];
      const wMax = Math.max(ft.w[k], ft.w[k + 1]) + 1.2;
      const sx0 = Math.max(fx0, Math.floor(gxOf(Math.min(ax, bx) - wMax)));
      const sx1 = Math.min(fx1, Math.ceil(gxOf(Math.max(ax, bx) + wMax)));
      const sy0 = Math.max(fy0, Math.floor(gyOf(Math.min(ay, by) - wMax)));
      const sy1 = Math.min(fy1, Math.ceil(gyOf(Math.max(ay, by) + wMax)));
      if (sx0 > sx1 || sy0 > sy1) continue;

      const sdx = bx - ax, sdy = by - ay;
      const segLen2 = sdx * sdx + sdy * sdy + 1e-9;
      const invLen = 1 / Math.sqrt(segLen2);
      const t0x = ft.tx[k], t0y = ft.ty[k];
      const t1x = ft.tx[k + 1], t1y = ft.ty[k + 1];

      for (let gy = sy0; gy <= sy1; gy++) {
        const ry = refY(gy);
        const row = gy * GW;
        for (let gx = sx0; gx <= sx1; gx++) {
          const rx = refX(gx);
          const vx = rx - ax;
          const vy = ry - ay;
          const proj = (vx * sdx + vy * sdy) / segLen2;
          if (proj < -0.15 || proj > 1.15) continue;
          const t = cl01(proj);
          const u = (k + t) / ft.n;

          const cxS = ax + sdx * t;
          const cyS = ay + sdy * t;
          const tnx = t0x + (t1x - t0x) * t;
          const tny = t0y + (t1y - t0y) * t;
          const tl = Math.hypot(tnx, tny) || 1;
          const ux = tnx / tl;
          const uy = tny / tl;
          const lnx = -uy;
          const lny = ux;

          const offX = rx - cxS;
          const offY = ry - cyS;
          const along = offX * ux + offY * uy;
          if (Math.abs(along) > 0.65 / invLen + 1.2) continue;

          const lat = offX * lnx + offY * lny;
          const hw = ft.w[k] + (ft.w[k + 1] - ft.w[k]) * t;
          if (hw < 0.28) continue;
          const v = lat / hw;
          const av = Math.abs(v);
          if (av > 1.0) continue;

          // Subtle Gothic scalloped notch near 74% on primary plumes
          if (!ft.isCovert && v > 0.64 && Math.abs(u - 0.74) < 0.032) {
            const notch = (1 - Math.abs(u - 0.74) / 0.032) * 0.24;
            if (av > 1.0 - notch) continue;
          }

          const baseZ = ft.z[k] + (ft.z[k + 1] - ft.z[k]) * t;

          // 1) Vaulted sterling-silver feather plate (slightly recessed dark-oxidized backing between filigree ribs!)
          const vaneH = 2.6 * Math.sqrt(Math.max(0, 1 - v * v));
          const dvVane = -1.85 * v / Math.max(0.32, Math.sqrt(Math.max(0.10, 1 - v * v)));

          // 2) Raised spun-silver central rachis (quill) with delicate pearl-bead rhythm
          const qW = 0.21 * (1 - 0.36 * u) + 0.06;
          const qArg = v / qW;
          const qExp = exp(-qArg * qArg);
          const qBead = 0.90 + 0.14 * cos(u * ft.scrollFreq * TAU);
          const quillH = 2.15 * (1 - 0.56 * u) * qExp * qBead;
          const dvQuill = quillH * (-1.45 * qArg / qW);

          // 3) Raised cloisonne silver filigree wire contour border along both outer edges of the feather!
          const rimArg = (av - 0.87) / 0.12;
          const rimExp = exp(-rimArg * rimArg);
          const rimH = 0.82 * rimExp;
          const dvRim = rimH * (-1.4 * rimArg / 0.12) * (v >= 0 ? 1 : -1);

          // 4) Ornate repousse filigree scroll-barbs (coherent sweeping silver lace curls echoing the Before plate!)
          const barbMask = ss(0.16, 0.30, av) * ss(0.94, 0.78, av) * ss(0.08, 0.20, u) * ss(0.96, 0.82, u);
          const scrollCurve = u * ft.scrollFreq - av * 1.45 - 0.24 * sin(av * PI);
          const barbPhase = scrollCurve * PI;
          const barbSin = sin(barbPhase);
          const barbCos = cos(barbPhase);
          // Smooth sculpted silver scroll ridge sitting above darker oxidized filigree troughs
          const ridge = 0.5 + 0.5 * barbSin;
          const barbH = 0.28 * barbMask * barbSin;
          const dvBarb = 0.17 * barbMask * barbCos * (-1.45 * PI * (v >= 0 ? 1 : -1));
          const duBarb = 0.17 * barbMask * barbCos * (ft.scrollFreq * PI);

          const zFinal = baseZ + vaneH + quillH + rimH + barbH;
          const idx = row + gx;
          if (zFinal <= ZB[idx]) continue;

          const dzDlat = (dvVane + dvQuill + dvRim + dvBarb) / Math.max(2.1, hw);
          const dzDalong = duBarb * 0.009;
          const nnx = -(lnx * dzDlat + ux * dzDalong);
          const nny = -(lny * dzDlat + uy * dzDalong);
          const nnz = 1.0;

          // Continuous silver-lace contrast: bright raised filigree ribs + quill + rim over deeper oxidized silver plate!
          const laceBright = cl01(Math.max(qExp * 0.98, rimExp * 0.86, barbMask * ridge * 0.62));
          const isWire = qExp > 0.62 || rimExp > 0.72;
          writeSample(
            idx,
            zFinal,
            nnx,
            nny,
            nnz,
            isWire ? M_FEATHER_WIRE : M_FEATHER_VANE,
            cl01(laceBright * 0.78 + (ft.isCovert ? 0.20 : 0.10)),
          );
        }
      }
    }
  }

  // =========================================================================
  // PASS 3: MONUMENTAL 3-TIER GOTHIC RELIQUARY ALTAR PLINTH (Cleanly grounded!)
  // =========================================================================
  {
    const x0 = Math.max(0, Math.floor(gxOf(CX - 122)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(CX + 122)));
    const y0 = Math.max(0, Math.floor(gyOf(PLINTH_TOP - 1)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(PLINTH_BOT + 1)));
    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      if (ry < PLINTH_TOP || ry > PLINTH_BOT) continue;
      const row = gy * GW;

      let tier: number;
      let hw: number;
      let tTop: number;
      let tBot: number;
      let baseZ: number;
      if (ry < 304) {
        tier = 0; hw = 68; tTop = PLINTH_TOP; tBot = 304; baseZ = 18;
      } else if (ry < 317) {
        tier = 1; hw = 94; tTop = 304; tBot = 317; baseZ = 21;
      } else {
        tier = 2; hw = 120; tTop = 317; tBot = PLINTH_BOT; baseZ = 24;
      }

      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const dx = rx - CX;
        const adx = Math.abs(dx);
        if (adx > hw) continue;

        let z = baseZ;
        let nx = 0;
        let ny = 0;
        let aux = 0.28;

        const edgeDist = hw - adx;
        if (edgeDist < 3.4) {
          const b = 1 - edgeDist / 3.4;
          z -= b * 2.8;
          nx += (dx >= 0 ? 1 : -1) * b * 0.85;
        }
        const topDist = ry - tTop;
        const botDist = tBot - ry;
        if (topDist < 2.2) {
          const b = 1 - topDist / 2.2;
          z += b * 1.15;
          ny -= b * 0.78;
          aux = 0.88;
        } else if (botDist < 1.8) {
          const b = 1 - botDist / 1.8;
          z -= b * 1.1;
          ny += b * 0.68;
        }

        if (tier === 0) {
          if (adx < 16 && topDist < 4.8) {
            const ringD = Math.abs(adx - 8.5);
            if (ringD < 2.4) {
              z += (1 - ringD / 2.4) * 1.5;
              aux = 0.96;
            }
          }
        } else if (tier === 1) {
          const cell = (((dx + 400) % 12) + 12) % 12 - 6;
          const rib = exp(-sq(cell / 2.2));
          z += rib * 1.1;
          nx += (cell / 2.4) * rib * 0.52;
          aux = Math.max(aux, 0.26 + 0.48 * rib);
        } else {
          // Tier 2: 15 sculpted pointed Gothic lancet niches across the broad altar base
          const pitch = 15.4;
          const cell = (((dx + pitch * 100.5) % pitch) + pitch) % pitch - pitch * 0.5;
          const ac = Math.abs(cell);
          const localY = ry - tTop;
          const archW = 4.6 * ss(3.8, 10.4, localY);
          if (adx < hw - 5 && localY > 4.0 && localY < 19.2 && ac < archW) {
            const inset = cl01((archW - ac) / 1.65);
            z -= 3.8 * inset;
            if (inset < 0.95) {
              nx -= (cell >= 0 ? 1 : -1) * (1 - inset) * 0.95;
              ny -= (1 - ss(3.8, 10.4, localY)) * 0.5;
            }
            aux = 0.05;
          } else if (adx < hw - 4 && ac > 5.4 && localY > 3.2 && localY < 19.4) {
            const pil = cl01((ac - 5.4) / 1.5);
            z += 0.95 * pil;
            aux = 0.76;
          }
        }

        writeSample(row + gx, z, nx, ny, 1.0, M_PLINTH, aux);
      }
    }
  }

  // =========================================================================
  // PASS 4: THE SACRED PIERCED GREATSWORD (Blade, Grip, Pommel, Crossguard)
  // =========================================================================
  // 4A. Hollow-ground diamond-section blade (y = 158 .. 295, Z = 0..11)
  {
    const yTop = 158;
    const yTip = 295;
    const x0 = Math.max(0, Math.floor(gxOf(CX - 16)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(CX + 16)));
    const y0 = Math.max(0, Math.floor(gyOf(yTop)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(yTip)));
    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      if (ry < yTop || ry > yTip) continue;
      const u = (ry - yTop) / (yTip - yTop);
      const tipTaper = cl01((yTip - ry) / 30);
      const hw = (12.0 - 2.6 * u) * powPos(tipTaper, 0.84);
      if (hw < 0.2) continue;
      const row = gy * GW;

      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const dx = rx - CX;
        const adx = Math.abs(dx);
        if (adx > hw) continue;

        const side = dx < 0 ? -1 : 1;
        const frac = adx / hw;

        let z = 1.5 + (1 - frac) * 10.0;
        let nx = side * (0.64 + 0.24 * frac);
        let ny = tipTaper < 1 ? 0.34 * (1 - tipTaper) : 0;
        let aux = side < 0 ? 0.85 : 0.30;

        const fullerFade = ss(0.68, 0.56, u);
        if (fullerFade > 0 && adx < 3.1) {
          const fq = adx / 3.1;
          const depth = Math.sqrt(Math.max(0, 1 - fq * fq)) * fullerFade;
          z -= 3.4 * depth;
          nx = -side * fq * 0.85 * fullerFade + nx * (1 - fullerFade);
          if (adx > 2.3 && adx < 3.1) {
            z += 0.6 * fullerFade;
            aux = 0.96;
          }
        }

        // Delicate chased celestial diamond pips flanking the fuller
        if (u > 0.14 && u < 0.56 && adx > 3.8 && adx < 6.4) {
          const pipY = (((ry - yTop) % 12) + 12) % 12 - 6;
          const pipD = Math.abs(adx - 5.0) + Math.abs(pipY) * 0.65;
          if (pipD < 1.45) {
            const rp = 1 - pipD / 1.45;
            z += 0.5 * rp;
            aux = Math.max(aux, 0.96);
          }
        }

        if (frac > 0.86) aux = 1.0;

        writeSample(row + gx, z, nx, ny, 0.84, M_BLADE, aux);
      }
    }
  }

  // 4B. Fluted spiral silver-wire grip (y = 76 .. 138, Z = +20..+26)
  {
    const yTop = 76;
    const yBot = 138;
    const x0 = Math.max(0, Math.floor(gxOf(CX - 10)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(CX + 10)));
    const y0 = Math.max(0, Math.floor(gyOf(yTop)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(yBot)));
    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      if (ry < yTop || ry > yBot) continue;
      const u = (ry - yTop) / (yBot - yTop);
      const collar = exp(-sq((u - 0.48) / 0.055));
      const hw = 4.4 + 0.95 * Math.abs(u - 0.5) * 2 + 1.8 * collar;
      const row = gy * GW;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const dx = rx - CX;
        if (Math.abs(dx) > hw) continue;
        const q = dx / hw;
        const cyl = Math.sqrt(Math.max(0, 1 - q * q));
        const twistPhase = ry * 0.92 + dx * 0.52;
        const wire = 0.58 * cos(twistPhase) * (1 - collar);
        const z = 20 + cyl * (hw * 0.95) + wire + collar * 1.5;
        const nx = q * 0.92 - 0.22 * sin(twistPhase) * (1 - collar);
        const ny = -0.35 * sin(twistPhase) * (1 - collar) + (u - 0.48) * collar * 4.5;
        writeSample(row + gx, z, nx, ny, Math.max(0.25, cyl), M_HILT, 0.5 + 0.4 * wire + collar * 0.4);
      }
    }
  }

  // 4C. Sculpted Faceted Gothic Medallion Pommel (center CX, 66)
  {
    const pcx = CX;
    const pcy = 66;
    const rX = 11.2;
    const rY = 12.8;
    const x0 = Math.max(0, Math.floor(gxOf(pcx - rX - 2)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(pcx + rX + 2)));
    const y0 = Math.max(0, Math.floor(gyOf(pcy - rY - 4)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(pcy + rY + 2)));
    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      const dy = (ry - pcy) / rY;
      const row = gy * GW;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const dx = (rx - pcx) / rX;
        const d = Math.hypot(dx * 1.05, dy) + 0.14 * Math.abs(dx) + 0.12 * Math.max(0, -dy);
        if (d > 1.0) continue;
        const h = Math.sqrt(Math.max(0, 1 - d * d));
        const rim = exp(-sq((d - 0.84) / 0.10));
        const z = 22 + h * 7.8 + rim * 1.5;
        writeSample(row + gx, z, dx * 0.9, dy * 0.85, Math.max(0.25, h), M_HILT, 0.55 + rim * 0.45);
      }
    }
  }

  // 4D. Ornate Winged Gothic Crossguard Arms
  for (const arm of [GUARD_RIGHT, GUARD_LEFT]) {
    for (let i = 0; i < arm.length - 1; i++) {
      const a = arm[i], b = arm[i + 1];
      const wMax = Math.max(a.w, b.w) + 1.2;
      const sx0 = Math.max(0, Math.floor(gxOf(Math.min(a.x, b.x) - wMax)));
      const sx1 = Math.min(GW - 1, Math.ceil(gxOf(Math.max(a.x, b.x) + wMax)));
      const sy0 = Math.max(0, Math.floor(gyOf(Math.min(a.y, b.y) - wMax)));
      const sy1 = Math.min(GH - 1, Math.ceil(gyOf(Math.max(a.y, b.y) + wMax)));
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy + 1e-9;
      for (let gy = sy0; gy <= sy1; gy++) {
        const ry = refY(gy);
        const row = gy * GW;
        for (let gx = sx0; gx <= sx1; gx++) {
          const rx = refX(gx);
          const t = cl01(((rx - a.x) * dx + (ry - a.y) * dy) / len2);
          const px = a.x + dx * t;
          const py = a.y + dy * t;
          const hw = a.w + (b.w - a.w) * t;
          const ox = rx - px;
          const oy = ry - py;
          const dist = Math.hypot(ox, oy);
          if (dist > hw) continue;
          const q = dist / hw;
          const h = (1 - q * q * 0.82) * hw * 0.88;
          const u = a.u + (b.u - a.u) * t;
          const stud = exp(-sq((u - 0.45) / 0.04)) * (1 - q) * 1.45;
          const z = a.z + (b.z - a.z) * t + h + stud;
          const invD = 1 / (dist || 1);
          writeSample(
            row + gx,
            z,
            ox * invD * q * 0.9,
            oy * invD * q * 0.9,
            Math.max(0.28, 1 - q * 0.7),
            M_HILT,
            0.6 + 0.4 * (1 - q) + stud * 0.3,
          );
        }
      }
    }
  }

  // =========================================================================
  // PASS 5: TRUE 3D RAY-TRACED OPHANIM ARMILLARY EYE-WHEELS & TILTED CROWN HALO
  // =========================================================================
  const rasterEye = (
    ecx: number,
    ecy: number,
    ecz: number,
    rad: number,
    rotAngle: number,
    tiltX = 0,
    tiltY = 0,
    isHero = false,
  ): void => {
    const pad = rad * 1.42 + 2;
    const x0 = Math.max(0, Math.floor(gxOf(ecx - pad)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(ecx + pad)));
    const y0 = Math.max(0, Math.floor(gyOf(ecy - pad)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(ecy + pad)));
    const ca = cos(-rotAngle), sa = sin(-rotAngle);
    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      const row = gy * GW;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const ox = (rx - ecx) / rad;
        const oy = (ry - ecy) / rad;
        const lx = ox * ca - oy * sa;
        const ly = ox * sa + oy * ca;

        const ax = Math.abs(lx);
        if (ax > 1.28) continue;
        const innerLid = 0.56 * Math.max(0, 1 - lx * lx * 0.95);
        const outerLid = 0.88 * Math.max(0, 1 - (lx / 1.26) * (lx / 1.26));
        const aly = Math.abs(ly);

        if (ax < 1.02 && aly < innerLid) {
          const r2 = lx * lx + ly * ly * 1.12;
          const dome = Math.sqrt(Math.max(0.02, 1 - cl(r2 * 0.82, 0, 0.98)));
          const z = ecz + rad * (0.48 * dome + 0.14);
          const irisR = isHero ? 0.46 : 0.49;
          const pupilR = isHero ? 0.21 : 0.23;
          const dIris = Math.hypot(lx, ly);

          let m: number;
          let aux = 0;
          const clDist = Math.hypot(lx + 0.15, ly + 0.14);
          if (clDist < (isHero ? 0.095 : 0.115)) {
            m = M_SCLERA;
            aux = 1.75; // blazing jewel catchlight
          } else if (dIris < pupilR) {
            m = M_PUPIL;
            aux = 0;
          } else if (dIris < irisR) {
            m = M_IRIS;
            const ia = atan2(ly, lx);
            const spoke = 0.5 + 0.5 * cos(ia * (isHero ? 20 : 14));
            const limbal = ss(irisR - 0.09, irisR, dIris);
            aux = (0.32 + 0.68 * spoke) * (1 - 0.80 * limbal);
          } else {
            m = M_SCLERA;
            const lidShade = ss(innerLid - 0.22, innerLid, aly) * (ly < 0 ? 0.56 : 0.30);
            aux = 1.0 - lidShade;
          }
          const nx = lx * 0.65 + tiltX * 0.35;
          const ny = ly * 0.65 + tiltY * 0.35;
          writeSample(row + gx, z, nx, ny, dome, m, aux);
        } else if (aly < outerLid) {
          // Sculpted antique-silver almond bezel rim with crisp oxidized inner crease
          const rimT = cl01((aly - innerLid) / Math.max(0.08, outerLid - innerLid));
          const arch = Math.sqrt(Math.max(0, 1 - (rimT * 2 - 1) * (rimT * 2 - 1)));
          const z = ecz + rad * (0.30 + 0.48 * arch);
          const nSide = (rimT * 2 - 1) * (ly >= 0 ? 1 : -1);
          const nxL = lx * 0.35;
          const nyL = nSide * 0.84;
          const nx = nxL * ca + nyL * sa + tiltX * 0.2;
          const ny = -nxL * sa + nyL * ca + tiltY * 0.2;
          const notch = isHero ? 0.22 * cos(atan2(ly, lx) * 16) : 0;
          // Dark oxidized eyeliner seam right where lid meets sclera
          const crease = ss(0.0, 0.22, rimT);
          writeSample(row + gx, z + notch, nx, ny, Math.max(0.32, arch), M_EYE_BEZEL, (0.35 + 0.65 * crease) * (0.72 + 0.28 * arch));
        }
      }
    }
  };

  const rasterTorus = (rb: RingBasis): void => {
    const boundR = rb.R + rb.tube + 2.8;
    const x0 = Math.max(0, Math.floor(gxOf(rb.cx - boundR)));
    const x1 = Math.min(GW - 1, Math.ceil(gxOf(rb.cx + boundR)));
    const y0 = Math.max(0, Math.floor(gyOf(rb.cy - boundR)));
    const y1 = Math.min(GH - 1, Math.ceil(gyOf(rb.cy + boundR)));

    const { cx, cy, cz, R, tube, ux, uy, uz, vx, vy, vz, wx, wy, wz, beads, isHalo } = rb;
    const matBody = isHalo ? M_HALO : M_RING_BODY;
    const matCrest = isHalo ? M_HALO : M_RING_FILIGREE;

    for (let gy = y0; gy <= y1; gy++) {
      const ry = refY(gy);
      const dy = ry - cy;
      const dy2 = dy * dy;
      const row = gy * GW;

      for (let gx = x0; gx <= x1; gx++) {
        const rx = refX(gx);
        const dx = rx - cx;
        const r2 = dx * dx + dy2;
        if (r2 > boundR * boundR) continue;

        const idx = row + gx;
        const zSpan = Math.sqrt(Math.max(0, boundR * boundR - r2));
        let z = cz + zSpan;
        const zExit = Math.max(cz - zSpan, ZB[idx]);
        if (z <= zExit) continue;

        const du0 = dx * ux + dy * uy;
        const dv0 = dx * vx + dy * vy;
        const dw0 = dx * wx + dy * wy;

        let hit = false;
        let lx = 0, ly = 0, lz = 0, rho = 0, q = 0;

        for (let step = 0; step < 26; step++) {
          const dz = z - cz;
          lx = du0 + dz * uz;
          ly = dv0 + dz * vz;
          lz = dw0 + dz * wz;
          rho = Math.hypot(lx, ly);
          q = rho - R;
          const d = Math.hypot(q, lz) - tube;
          if (d < 0.045) {
            hit = true;
            break;
          }
          z -= d * 0.94;
          if (z < zExit) break;
        }

        if (!hit || z <= ZB[idx]) continue;

        const invRho = 1 / (rho || 1);
        const rxU = lx * invRho;
        const ryV = ly * invRho;
        const nLocalU = q * rxU;
        const nLocalV = q * ryV;
        const nLocalW = lz;
        const nLen = Math.hypot(nLocalU, nLocalV, nLocalW) || 1;
        const nu = nLocalU / nLen;
        const nv = nLocalV / nLen;
        const nw = nLocalW / nLen;

        // Bold antique-silver filigree channel: twin blazing silver rails + recessed oxidized channel + pearl beads!
        const theta = atan2(ly, lx);
        const phi = atan2(lz, q);
        const beadWave = beads > 0 ? cos(theta * beads) : 0;
        const rail = exp(-sq((Math.abs(sin(phi)) - 0.72) / 0.19));
        const centerRidge = exp(-sq(sin(phi) / 0.24));

        const tu = -ryV;
        const tv = rxU;
        const beadSlope = beads > 0 ? -sin(theta * beads) * 0.18 * (1 - rail * 0.45) : 0;
        const railSlope = !isHalo ? -sin(phi * 4) * 0.22 : 0;

        const pU = nu + tu * beadSlope + rxU * railSlope * 0.42;
        const pV = nv + tv * beadSlope + ryV * railSlope * 0.42;
        const pW = nw + railSlope * 0.58;

        const wnx = pU * ux + pV * vx + pW * wx;
        const wny = pU * uy + pV * vy + pW * wy;
        const wnz = pU * uz + pV * vz + pW * wz;

        // Continuous antique-silver contrast factor: oxidized recessed trough (0.28) vs raised silver beads/rails (1.0)
        const crestFactor = isHalo ? 0.95 : cl01(0.28 + 0.52 * rail + 0.36 * centerRidge * (0.5 + 0.5 * beadWave));
        const isCrest = !isHalo && crestFactor > 0.78;
        const zBoost = !isHalo ? 0.38 * rail + 0.30 * centerRidge * beadWave : 0.15 * beadWave;
        writeSample(
          idx,
          z + zBoost,
          wnx,
          wny,
          wnz,
          isCrest ? matCrest : matBody,
          crestFactor,
        );
      }
    }
  };

  for (const rb of OPHANIM_RINGS) {
    rasterTorus(rb);
    for (let e = 0; e < rb.eyes; e++) {
      const t = ((e + rb.eyePhase) / rb.eyes) * TAU;
      const pt = ringPoint(rb, t);
      const tan = ringTangent(rb, t);
      if (Math.hypot(pt[0] - CX, pt[1] - CY_EYE) < 23 && pt[2] > 10) continue;
      const rot = atan2(tan[1], tan[0]);
      const eyeR = rb.tube * 2.1 * (0.90 + 0.10 * cl01((pt[2] + rb.R) / (2 * rb.R)));
      rasterEye(pt[0], pt[1], pt[2] + rb.tube * 0.74, eyeR, rot, tan[0] * 0.2, tan[1] * 0.2, false);
    }
  }

  rasterTorus(HALO_OUTER);
  rasterTorus(HALO_INNER);
  rasterEye(CX, 66, 31, 7.2, 0, 0, 0, false);
  rasterEye(CX, CY_EYE, 47, 14.8, 0, 0, 0, true);

  // =========================================================================
  // PASS 6: CONTACT AO, CAST SHADOW & EMBOSSED SILVER-FOIL SHADING (2x2 SS)
  // =========================================================================
  const CR = new Float32Array(GN);
  const CG = new Float32Array(GN);
  const CB = new Float32Array(GN);

  const tapNear = Math.max(2, Math.round(2.4 * pxPerRef * SS));
  const tapFar = Math.max(4, Math.round(5.8 * pxPerRef * SS));
  const shDx = -Math.round(3.8 * pxPerRef * SS);
  const shDy = -Math.round(4.8 * pxPerRef * SS);
  const shDx2 = -Math.round(7.8 * pxPerRef * SS);
  const shDy2 = -Math.round(9.8 * pxPerRef * SS);

  const dispStrength = 0.28 + 0.16 * bodyEnergy; // Authentic iridescent angelcore foil edge shimmer

  for (let gy = 0; gy < GH; gy++) {
    const ry = refY(gy);
    const row = gy * GW;
    for (let gx = 0; gx < GW; gx++) {
      const idx = row + gx;
      const m = MAT[idx];
      const rx = refX(gx);

      if (m === M_BG) {
        if (passPeel === 'base_tone') {
          CR[idx] = VELVET[0] / 255;
          CG[idx] = VELVET[1] / 255;
          CB[idx] = VELVET[2] / 255;
        } else if (passPeel === 'normals_shadow') {
          CR[idx] = 0.48;
          CG[idx] = 0.50;
          CB[idx] = 0.92;
        } else if (passPeel === 'geometry') {
          CR[idx] = 0.065;
          CG[idx] = 0.072;
          CB[idx] = 0.105;
        } else {
          const [br, bg, bb] = evalBackdrop(rx, ry, subBass, bodyEnergy);
          CR[idx] = br;
          CG[idx] = bg;
          CB[idx] = bb;
        }
        continue;
      }

      const z = ZB[idx];
      const nx = NX[idx];
      const ny = NY[idx];
      const nz = NZ[idx];
      const aux = AUX[idx];

      let occ = 0;
      const sampleZ = (ox: number, oy: number): number => {
        const sx = cl(gx + ox, 0, GW - 1);
        const sy = cl(gy + oy, 0, GH - 1);
        return ZB[sy * GW + sx];
      };
      occ += cl01((sampleZ(0, -tapNear) - z - 0.8) / 14) + cl01((sampleZ(0, tapNear) - z - 0.8) / 14) +
        cl01((sampleZ(-tapNear, 0) - z - 0.8) / 14) + cl01((sampleZ(tapNear, 0) - z - 0.8) / 14);
      occ += 0.68 * (
        cl01((sampleZ(-tapFar, -tapFar) - z - 2.0) / 28) +
        cl01((sampleZ(tapFar, -tapFar) - z - 2.0) / 28) +
        cl01((sampleZ(-tapFar, tapFar) - z - 2.0) / 28) +
        cl01((sampleZ(tapFar, tapFar) - z - 2.0) / 28)
      );
      const ao = cl(1 - 0.16 * occ, 0.24, 1.0);

      const sh1 = cl01((sampleZ(shDx, shDy) - z - 4.5) / 16);
      const sh2 = cl01((sampleZ(shDx2, shDy2) - z - 9.0) / 26);
      const shadow = 1 - 0.48 * Math.max(sh1, sh2 * 0.74);

      if (passPeel === 'base_tone') {
        let cr: number, cg: number, cb: number;
        switch (m) {
          case M_NIMBUS: cr = 0.44; cg = 0.50; cb = 0.66; break;
          case M_FEATHER_VANE: cr = 0.48; cg = 0.55; cb = 0.70; break;
          case M_FEATHER_WIRE: cr = 0.86; cg = 0.90; cb = 0.98; break;
          case M_RING_BODY: cr = 0.42; cg = 0.49; cb = 0.64; break;
          case M_RING_FILIGREE: cr = 0.88; cg = 0.92; cb = 0.99; break;
          case M_EYE_BEZEL: cr = 0.78; cg = 0.84; cb = 0.94; break;
          case M_SCLERA: cr = 0.96; cg = 0.98; cb = 1.00; break;
          case M_IRIS: cr = 0.20; cg = 0.32; cb = 0.56; break;
          case M_PUPIL: cr = 0.04; cg = 0.05; cb = 0.09; break;
          case M_BLADE: cr = 0.82; cg = 0.87; cb = 0.96; break;
          case M_HILT: cr = 0.68; cg = 0.74; cb = 0.86; break;
          case M_HALO: cr = 0.94; cg = 0.96; cb = 1.00; break;
          default: cr = 0.36; cg = 0.42; cb = 0.56; break;
        }
        CR[idx] = cr; CG[idx] = cg; CB[idx] = cb;
        continue;
      }

      if (passPeel === 'normals_shadow') {
        const sMod = (0.46 + 0.54 * ao) * (0.66 + 0.34 * shadow);
        CR[idx] = (nx * 0.5 + 0.5) * sMod;
        CG[idx] = (ny * 0.5 + 0.5) * sMod;
        CB[idx] = (nz * 0.5 + 0.5) * sMod;
        continue;
      }

      if (passPeel === 'geometry') {
        const ndl = cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
        const rim = sq(cl01(1 - nz));
        const clay = (0.14 + 0.64 * ndl * shadow) * ao + 0.26 * rim;
        CR[idx] = cl01(clay * 0.95);
        CG[idx] = cl01(clay * 0.97);
        CB[idx] = cl01(clay * 1.06);
        continue;
      }

      // ----- Pass Peel Stage 4: Tactile Embossed & Hammered Angelcore Silver Foil -----
      // Smooth hammered-foil micro-crinkle (coherent medium-scale wave giving real hot-stamped foil luster!)
      const foilWave = (vnoise(rx * 0.24, ry * 0.24, 3) - 0.5) * 0.14 + (vnoise(rx * 0.52, ry * 0.52, 7) - 0.5) * 0.06;
      const fnx = nx + foilWave;
      const fny = ny - foilWave * 0.65;
      const fnz = nz;
      const invFn = 1 / (Math.hypot(fnx, fny, fnz) || 1);
      const nnx = fnx * invFn, nny = fny * invFn, nnz = fnz * invFn;

      const ndv = cl01(nnz);
      const rvx = 2 * ndv * nnx;
      const rvy = 2 * ndv * nny;
      const rvz = 2 * ndv * nnz - 1;
      const [er, eg, eb] = sampleSilverEnv(rvx, rvy, rvz, dispStrength);

      const ndl1 = cl01(nnx * L_KEY[0] + nny * L_KEY[1] + nnz * L_KEY[2]);
      const ndl2 = cl01(nnx * L_RIM[0] + nny * L_RIM[1] + nnz * L_RIM[2]);
      const ndl3 = cl01(nnx * L_BOT[0] + nny * L_BOT[1] + nnz * L_BOT[2]);

      const ndh1 = cl01(nnx * H_KEY[0] + nny * H_KEY[1] + nnz * H_KEY[2]);
      const ndh2 = cl01(nnx * H_RIM[0] + nny * H_RIM[1] + nnz * H_RIM[2]);
      const specSharp = powPos(ndh1, 44) * 1.05 + powPos(ndh2, 34) * 0.54;

      // Signature circular-brushed foil anisotropy centered on the Throne-Eye!
      const bdx = rx - CX;
      const bdy = ry - CY_EYE;
      const blen = Math.hypot(bdx, bdy) + 1e-6;
      const btx = -bdy / blen;
      const bty = bdx / blen;
      const tdh = btx * H_KEY[0] + bty * H_KEY[1];
      const aniso = powPos(cl01(1 - tdh * tdh) * ndh1, 9) * 0.68;

      const fres = powPos(1 - ndv, 2.8);
      const depthFade = cl(0.66 + 0.36 * cl01((z + 122) / 164), 0.56, 1.08);

      let r = 0, g = 0, b = 0;

      if (m === M_PUPIL) {
        const pSpec = powPos(ndh1, 64) * 0.42;
        r = 0.02 + pSpec * 0.85;
        g = 0.025 + pSpec * 0.92;
        b = 0.05 + pSpec * 1.12;
      } else if (m === M_IRIS) {
        // Luminous haunting sapphire-silver iris with bright crystalline sunburst
        const caustic = ss(-0.1, 0.7, nny) * 0.50 + 0.16;
        const irisI = (0.18 + 0.62 * aux + caustic) * (0.78 + 0.22 * ndl1) + powPos(ndh1, 30) * 0.62;
        r = irisI * 0.58;
        g = irisI * 0.76;
        b = irisI * 1.16;
      } else if (m === M_SCLERA) {
        if (aux > 1.2) {
          r = 1.35; g = 1.40; b = 1.54;
        } else {
          const sc = (0.56 + 0.44 * ndl1) * aux * ao;
          r = sc * 0.92 + specSharp * 0.28;
          g = sc * 0.96 + specSharp * 0.30;
          b = sc * 1.08 + specSharp * 0.36;
        }
      } else if (m === M_BLADE) {
        const facetBoost = 0.62 + 0.52 * aux;
        const envW = 0.80 * facetBoost;
        const difW = (0.12 + 0.44 * ndl1 + 0.18 * ndl2) * facetBoost;
        const metal = shadow * ao;
        r = (er * envW + difW * 0.80 + (specSharp + aniso * 0.72) * 0.80 + fres * 0.42) * metal;
        g = (eg * envW + difW * 0.86 + (specSharp + aniso * 0.72) * 0.86 + fres * 0.46) * metal;
        b = (eb * envW + difW * 0.98 + (specSharp + aniso * 0.72) * 0.96 + fres * 0.54) * metal;
      } else if (m === M_HALO) {
        const metal = (0.62 + 0.38 * shadow) * ao;
        r = (er * 0.84 + 0.26 * ndl1 + 0.18 * ndl2 + (specSharp + aniso) * 0.92 + fres * 0.48) * metal * 1.18;
        g = (eg * 0.88 + 0.28 * ndl1 + 0.20 * ndl2 + (specSharp + aniso) * 0.98 + fres * 0.52) * metal * 1.18;
        b = (eb * 0.96 + 0.32 * ndl1 + 0.24 * ndl2 + (specSharp + aniso) * 1.06 + fres * 0.60) * metal * 1.18;
      } else if (m === M_FEATHER_VANE || m === M_FEATHER_WIRE) {
        // Ornate oxidized-and-burnished silver lace plumage: dramatic contrast between dark silver backing & blazing filigree!
        const sheen = cl01(aux);
        const baseAlb = mix(0.42, 0.94, sheen);
        const envAmt = mix(0.46, 0.84, sheen);
        const metal = shadow * ao * depthFade;
        r = (baseAlb * (0.14 + 0.48 * ndl1 + 0.18 * ndl2 + 0.08 * ndl3) + er * envAmt + specSharp * mix(0.42, 0.85, sheen) + aniso * 0.86 + fres * 0.38) * metal;
        g = (baseAlb * (0.16 + 0.52 * ndl1 + 0.21 * ndl2 + 0.10 * ndl3) + eg * envAmt + specSharp * mix(0.46, 0.90, sheen) + aniso * 0.92 + fres * 0.42) * metal;
        b = (baseAlb * (0.22 + 0.62 * ndl1 + 0.28 * ndl2 + 0.14 * ndl3) + eb * envAmt + specSharp * mix(0.54, 1.02, sheen) + aniso * 1.04 + fres * 0.52) * metal;
      } else if (m === M_RING_BODY || m === M_RING_FILIGREE) {
        // Bold antique-oxidized sterling ophanim rings with blazing burnished silver filigree rails & pearl beads!
        const crest = cl01(aux);
        const baseAlb = mix(0.38, 0.92, crest);
        const envAmt = mix(0.48, 0.84, crest);
        const metal = shadow * ao * depthFade;
        r = (baseAlb * (0.14 + 0.48 * ndl1 + 0.18 * ndl2 + 0.08 * ndl3) + er * envAmt + (specSharp * mix(0.48, 0.88, crest) + aniso * 0.64) + fres * 0.38) * metal;
        g = (baseAlb * (0.16 + 0.52 * ndl1 + 0.21 * ndl2 + 0.10 * ndl3) + eg * envAmt + (specSharp * mix(0.52, 0.94, crest) + aniso * 0.68) + fres * 0.42) * metal;
        b = (baseAlb * (0.22 + 0.62 * ndl1 + 0.28 * ndl2 + 0.14 * ndl3) + eb * envAmt + (specSharp * mix(0.60, 1.06, crest) + aniso * 0.78) + fres * 0.52) * metal;
      } else if (m === M_PLINTH) {
        // Monumental dark obsidian-slate & brushed silver Gothic altar stonework
        const trimT = ss(0.45, 0.88, aux);
        const nicheT = ss(0.20, 0.04, aux);
        const alb = mix(mix(0.28, 0.60, trimT), 0.08, nicheT);
        const metal = shadow * ao;
        const tipGlow = exp(-(sq((rx - CX) / 34) + sq((ry - PLINTH_TOP) / 16))) * 0.48;
        r = (alb * (0.14 + 0.44 * ndl1 + 0.18 * ndl2 + 0.08 * ndl3) + er * mix(0.16, 0.42, trimT) + specSharp * mix(0.18, 0.48, trimT) + fres * 0.16 + tipGlow * 0.86) * metal;
        g = (alb * (0.17 + 0.48 * ndl1 + 0.21 * ndl2 + 0.10 * ndl3) + eg * mix(0.19, 0.46, trimT) + specSharp * mix(0.21, 0.52, trimT) + fres * 0.20 + tipGlow * 0.94) * metal;
        b = (alb * (0.24 + 0.58 * ndl1 + 0.28 * ndl2 + 0.15 * ndl3) + eb * mix(0.28, 0.58, trimT) + specSharp * mix(0.28, 0.62, trimT) + fres * 0.28 + tipGlow * 1.14) * metal;
      } else if (m === M_NIMBUS) {
        const glow = (0.42 + 0.48 * ndl1 + 0.40 * specSharp + 0.18 * bodyEnergy) * aux;
        r = glow * 0.76;
        g = glow * 0.84;
        b = glow * 1.06;
      } else {
        // Sculpted sterling bezel (M_EYE_BEZEL) & winged Gothic hilt (M_HILT)
        const baseAlb = m === M_EYE_BEZEL ? mix(0.32, 0.90, cl01(aux)) : 0.78;
        const metal = shadow * ao * depthFade;
        r = (baseAlb * (0.15 + 0.48 * ndl1 + 0.18 * ndl2 + 0.08 * ndl3) + er * 0.72 + (specSharp * 0.72 + aniso * 0.62) + fres * 0.36) * metal;
        g = (baseAlb * (0.17 + 0.52 * ndl1 + 0.21 * ndl2 + 0.10 * ndl3) + eg * 0.74 + (specSharp * 0.76 + aniso * 0.66) + fres * 0.40) * metal;
        b = (baseAlb * (0.22 + 0.62 * ndl1 + 0.28 * ndl2 + 0.14 * ndl3) + eb * 0.80 + (specSharp * 0.86 + aniso * 0.74) + fres * 0.50) * metal;
      }

      CR[idx] = r;
      CG[idx] = g;
      CB[idx] = b;
    }
  }

  // =========================================================================
  // PASS 7: 2x2 BOX DOWNSAMPLE TO TARGET RESOLUTION
  // =========================================================================
  const N = W * H;
  const R = new Float32Array(N);
  const G = new Float32Array(N);
  const B = new Float32Array(N);
  const FG = new Float32Array(N);
  for (let py = 0; py < H; py++) {
    const gy0 = py * SS;
    for (let px = 0; px < W; px++) {
      const gx0 = px * SS;
      let r = 0, g = 0, b = 0, fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        const row = (gy0 + sy) * GW + gx0;
        for (let sx = 0; sx < SS; sx++) {
          const c = row + sx;
          r += CR[c];
          g += CG[c];
          b += CB[c];
          if (MAT[c] !== M_BG) fg += 1;
        }
      }
      const k = py * W + px;
      R[k] = r * 0.25;
      G[k] = g * 0.25;
      B[k] = b * 0.25;
      FG[k] = fg * 0.25;
    }
  }

  // =========================================================================
  // PASS 8: SIGNATURE ANGELCORE OPTICAL PASS (Lush Silver Bloom, Blazing
  //         4-Point Starbursts, Prismatic Shimmer, Ground Mist & Star Sparkles)
  // =========================================================================
  if (passPeel === 'print') {
    // 8A. Subtle atmospheric silver-velvet grounding shadow & faint obsidian sheen below plinth (seamless in 9:16!)
    const floorPy = Math.round((PLINTH_BOT - view.oy) * pxPerRef);
    if (floorPy < H) {
      const fadeLen = Math.max(10, 26 * pxPerRef);
      for (let py = Math.max(0, floorPy); py < H; py++) {
        const dy = py - floorPy;
        const srcPy = Math.round(floorPy - dy * 1.35 - 1);
        if (srcPy < 0 || srcPy >= H) continue;
        const fade = 0.15 * exp(-dy / fadeLen);
        if (fade < 0.004) continue;
        for (let px = 0; px < W; px++) {
          const k = py * W + px;
          if (FG[k] > 0.3) continue;
          const sk = srcPy * W + px;
          if (FG[sk] < 0.08) continue;
          const a = fade * FG[sk];
          R[k] += R[sk] * a * 0.72;
          G[k] += G[sk] * a * 0.80;
          B[k] += B[sk] * a * 1.04;
        }
      }
    }

    // 8B. Rich angelic silver-foil bloom (honors glslPreset.bloom = 0.85!)
    const rad = Math.max(4, Math.round(7.5 * pxPerRef));
    const wts = new Float32Array(rad * 2 + 1);
    let wsum = 0;
    for (let o = -rad; o <= rad; o++) {
      const wv = exp(-sq(o / (rad * 0.50)));
      wts[o + rad] = wv;
      wsum += wv;
    }
    const invW = 1 / wsum;
    const bloomGain = 0.52 + 0.18 * bodyEnergy;
    const tmpU = new Float32Array(N);
    const tmpS = new Float32Array(N);
    const chArr = [R, G, B];
    const chMul = [0.92, 0.98, 1.15];

    for (let ch = 0; ch < 3; ch++) {
      const P = chArr[ch];
      for (let k = 0; k < N; k++) {
        const lum = 0.299 * R[k] + 0.587 * G[k] + 0.114 * B[k];
        tmpS[k] = lum > 0.82 ? (P[k] * (lum - 0.82)) / lum : 0;
      }
      for (let y = 0; y < H; y++) {
        const row = y * W;
        for (let x = 0; x < W; x++) {
          let acc = 0;
          for (let o = -rad; o <= rad; o++) {
            acc += wts[o + rad] * tmpS[row + cl(x + o, 0, W - 1)];
          }
          tmpU[row + x] = acc * invW;
        }
      }
      for (let y = 0; y < H; y++) {
        const row = y * W;
        for (let x = 0; x < W; x++) {
          let acc = 0;
          for (let o = -rad; o <= rad; o++) {
            acc += wts[o + rad] * tmpU[cl(y + o, 0, H - 1) * W + x];
          }
          P[row + x] += acc * invW * bloomGain * chMul[ch];
        }
      }
    }

    // 8C. BLAZING SIGNATURE A05 `silver_starburst` FLARES — restores the iconic Y2K Angelcore Silver-Foil drama!
    // Dramatic sweeping anamorphic cross-starbursts + jewel cores + icy-cyan/pearl-lilac chromatic dispersion!
    const flareBoost = 1 + 0.35 * transient;
    const flares: readonly [number, number, number, number, number, number, number][] = [
      // [refX, refY, intensity, hLen, vLen, coreAmt, hollowRadiusRef]
      // 1. HERO BLAZING CROSS-STARBURST radiating across the entire Throne-Eye nexus (blinding beams + readable Throne-Eye gaze!)
      [CX, CY_EYE, 1.54 * flareBoost, 174, 98, 0.34, 5.2],
      // 2. Blinding pinpoint diamond catchlight tucked on the upper-left corner of the Throne-Eye iris
      [CX - 2.8, CY_EYE - 2.2, 0.68 * flareBoost, 28, 22, 0.72, 0],
      // 3. Radiant Crown Halo / Pommel Jewel starburst (sweeping vertical spire + regal horizontal beam)
      [CX, 55, 1.16 * flareBoost, 96, 62, 1.25, 0],
      // 4. Blazing Sword-Tip / Altar Pierce starburst (pure white holy impact flash!)
      [CX, PLINTH_TOP + 0.5, 1.24 * flareBoost, 108, 48, 1.32, 0],
      // 5. Sparkling Ophanim Ring & Sweeping Wing-Hollow Y2K silver foil glints!
      [CX + 66, CY_RING - 28, 0.88 * flareBoost, 46, 32, 1.18, 0], // Upper-right ophanim bezel jewel glint
      [CX - 62, CY_RING + 34, 0.82 * flareBoost, 42, 30, 1.15, 0], // Lower-left ophanim bezel jewel glint
      [CX - 154, 148, 0.74 * flareBoost, 36, 28, 1.10, 0], // Left wing hollow silver sparkle (echoes Before plate!)
      [CX + 158, 136, 0.72 * flareBoost, 36, 26, 1.10, 0], // Right wing sweep silver sparkle
      [CX - 134, 72, 0.56 * flareBoost, 24, 20, 0.95, 0], // Upper-left soaring pinion crest glint
      [CX + 136, 74, 0.56 * flareBoost, 24, 20, 0.95, 0], // Upper-right soaring pinion crest glint
    ];

    for (const [frx, fry, k, hLen, vLen, coreAmt, hollowR] of flares) {
      const fpx = (frx - view.ox) * pxPerRef;
      const fpy = (fry - view.oy) * pxPerRef;
      const reachX = (hLen * 1.9 + 16) * pxPerRef;
      const reachY = (vLen * 1.9 + 16) * pxPerRef;
      const x0 = Math.max(0, Math.floor(fpx - reachX));
      const x1 = Math.min(W - 1, Math.ceil(fpx + reachX));
      const y0 = Math.max(0, Math.floor(fpy - reachY));
      const y1 = Math.min(H - 1, Math.ceil(fpy + reachY));

      for (let py = y0; py <= y1; py++) {
        const dyRef = Math.abs((py + 0.5 - fpy) * view.s);
        const row = py * W;
        for (let px = x0; px <= x1; px++) {
          const dxRef = Math.abs((px + 0.5 - fpx) * view.s);
          const dist = Math.hypot(dxRef, dyRef);
          const mask = hollowR > 0 ? 0.18 + 0.82 * ss(hollowR * 0.50, hollowR * 1.65, dist) : 1.0;

          // Razor-luminous anamorphic horizontal gleam + cathedral vertical spire + crisp 45-deg diamond X-rays + soft halo glow
          const horiz = (exp(-dyRef * 0.88) * 0.72 + exp(-dyRef * 0.28) * 0.24) * exp(-dxRef / (hLen * 0.54)) * ss(hLen * 1.9, hLen * 1.15, dxRef);
          const vert = (exp(-dxRef * 0.94) * 0.68 + exp(-dxRef * 0.32) * 0.20) * exp(-dyRef / (vLen * 0.54)) * ss(vLen * 1.9, vLen * 1.15, dyRef);
          const diag = exp(-Math.abs(dxRef - dyRef) * 1.25) * exp(-(dxRef + dyRef) / (15 * k)) * 0.58;
          const core = exp(-(dist * dist) / (16 * k * k)) * coreAmt + exp(-(dist * dist) / (260 * k * k)) * 0.24;
          const val = (horiz + vert + diag + core) * k * mask;
          if (val < 0.004) continue;

          // Authentic Angelcore holographic prismatic dispersion (icy cyan & ethereal pearl-lilac fringes along rays!)
          const distFrac = cl01(dist / (hLen * 0.65 + 1));
          const prism = sin((dxRef - dyRef) * 0.13) * 0.18 * distFrac;
          const o = row + px;
          R[o] += val * (0.94 + prism);
          G[o] += val * (0.98 - prism * 0.12);
          B[o] += val * (1.16 - prism * 0.45);
        }
      }
    }

    // 8D. Shimmering Y2K silver-foil micro-stars & celestial diamond glints in the midnight velvet margins
    for (let i = 0; i < 48; i++) {
      const mx = 16 + hash2(i, 7, 41) * (REF_W - 32);
      const my = 16 + hash2(i, 19, 41) * (REF_H - 32);
      const mpx = (mx - view.ox) * pxPerRef;
      const mpy = (my - view.oy) * pxPerRef;
      const isStar = i % 5 === 0;
      const radM = Math.max(2, Math.ceil((isStar ? 5.2 : 2.6) * pxPerRef));
      const cxI = Math.round(mpx);
      const cyI = Math.round(mpy);
      if (cxI < 0 || cxI >= W || cyI < 0 || cyI >= H) continue;
      if (FG[cyI * W + cxI] > 0.08) continue;
      const amp = (isStar ? 0.68 : 0.36) + 0.36 * hash2(i, 31, 41);
      for (let oy = -radM; oy <= radM; oy++) {
        const yy = cyI + oy;
        if (yy < 0 || yy >= H) continue;
        for (let ox = -radM; ox <= radM; ox++) {
          const xx = cxI + ox;
          if (xx < 0 || xx >= W) continue;
          const o = yy * W + xx;
          if (FG[o] > 0.08) continue;
          const dxR = Math.abs(ox) * view.s;
          const dyR = Math.abs(oy) * view.s;
          let gVal: number;
          if (isStar) {
            // Tiny crisp 4-point silver-foil sparkle cross in the velvet night!
            gVal = amp * (exp(-dyR * 1.9) * exp(-dxR * 0.48) * 0.62 + exp(-dxR * 1.9) * exp(-dyR * 0.48) * 0.62 + exp(-(dxR * dxR + dyR * dyR) * 0.9) * 0.55);
          } else {
            const dRef = dxR + dyR;
            gVal = amp * exp(-(dRef * dRef) / 1.05);
          }
          if (gVal < 0.005) continue;
          R[o] += gVal * 0.86;
          G[o] += gVal * 0.94;
          B[o] += gVal * 1.15;
        }
      }
    }
  }

  // =========================================================================
  // PASS 9: FILMIC SHOULDER TONE MAP + SUBTLE VELVET EDGE DEPTH
  // =========================================================================
  const out = new Uint8Array(N * 4);
  const shoulder = (v: number): number => {
    if (passPeel !== 'print') return cl01(v);
    const x = Math.max(0, v);
    return x < 0.80 ? x : 0.80 + 0.20 * (1 - exp(-(x - 0.80) * 4.2));
  };

  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const k = py * W + px;
      const edge = Math.max(Math.abs(px / Math.max(1, W) - 0.5) * 2, Math.abs(py / Math.max(1, H) - 0.5) * 2);
      const vig = passPeel === 'print' ? 1 - 0.08 * ss(0.84, 1.06, edge) : 1;
      out[k * 4] = Math.round(cl01(shoulder(R[k] * vig)) * 255);
      out[k * 4 + 1] = Math.round(cl01(shoulder(G[k] * vig)) * 255);
      out[k * 4 + 2] = Math.round(cl01(shoulder(B[k] * vig)) * 255);
      out[k * 4 + 3] = 255;
    }
  }

  // =========================================================================
  // PASS 10: EDITORIAL SILVER-FOIL PRINT HUD (`opts.hud !== false`)
  // =========================================================================
  if (showHud) {
    const blendPx = (x: number, y: number, c: C3, a: number): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = Math.round(mix(out[o], c[0], a));
      out[o + 1] = Math.round(mix(out[o + 1], c[1], a));
      out[o + 2] = Math.round(mix(out[o + 2], c[2], a));
    };

    const m = Math.max(8, Math.round(Math.min(W, H) * 0.028));
    const len = Math.max(9, Math.round(Math.min(W, H) * 0.036));
    for (let i = 0; i < len; i++) {
      const a = i === 0 ? 0.84 : 0.64;
      for (const [cxB, cyB, sxB, syB] of [
        [m, m, 1, 1],
        [W - 1 - m, m, -1, 1],
        [m, H - 1 - m, 1, -1],
        [W - 1 - m, H - 1 - m, -1, -1],
      ]) {
        blendPx(cxB + sxB * i, cyB, SILVER, a);
        blendPx(cxB, cyB + syB * i, SILVER, a);
      }
    }

    const capPx = Math.max(5.5, Math.min(12, Math.min(W, H) * 0.021));
    const slugX = m + len + Math.max(5, Math.round(capPx * 0.7));
    const slugY = m - Math.round(capPx * 0.12);
    if (slugX + 90 < W && slugY >= 2) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'A05 // SILVER-FOIL', [SILVER[0], SILVER[1], SILVER[2]], {
        capHeightPx: capPx,
        weight: 0.14,
        trackingFrac: 0.14,
      });
    }

    const swCols: readonly C3[] = [INDIGO, PEWTER, SILVER, ICE, WHITE];
    const chipW = Math.max(4, Math.round(Math.min(W, H) * 0.017));
    const chipH = Math.max(3, Math.round(capPx * 0.62));
    const barRight = W - 1 - m - len - Math.max(5, Math.round(capPx * 0.7));
    const barLeft = barRight - swCols.length * chipW;
    const barTop = m + Math.round((capPx - chipH) * 0.25);
    if (barLeft > slugX + 80) {
      for (let sIdx = 0; sIdx < swCols.length; sIdx++) {
        const col = swCols[sIdx];
        const xStart = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = xStart; xx < xStart + chipW; xx++) {
            blendPx(xx, yy, col, 0.88);
          }
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'A05',
  id: 'angelcore_silver_foil',
  title: 'Angelcore Silver Foil',
  subject:
    'The Ophanim Reliquary: six chalice-swept chased filigree sterling-silver seraphic wings, three interlocked 3D armillary eye-wheels weaving around a hollow-ground pierced greatsword with a winged Gothic crossguard, blazing central Throne-Eye and floating crown halo over a sculpted lancet-arcade altar plinth on deep midnight velvet with debossed rose-window tracery and radiant anisotropic silver starbursts',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => render(width, height, opts),
};
