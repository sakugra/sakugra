// A03 Haunted Phosphor Photobash — "Spillway B2, Tape 07: The Stag That Broadcasts" (v14 Cursed Night-Vision Overhaul):
// Raw, eerie 1998 found-footage night-vision camcorder still, fully procedural.
// Inside a flooded brutalist concrete formwork spillway tunnel, an impossibly gaunt, pale-waxy cryptid clings
// upside-down from the dark overhead ceiling pipes — its emaciated legs vanishing into the upper vault shadows,
// unnaturally long crooked arms dangling down beside its ribs, and a blinding static-drowned vintage CRT television
// skull hanging low above the black rippling water with gnarled branching antlers reaching toward its own distorted
// phosphor reflection.
// Pass 1: Accelerated 3D SDF raymarch (flooded formwork spillway, overhead pipes, ceiling-hanging CRT-stag cryptid,
//         handheld flashlight beam + volumetric tunnel mist, black mirror water reflection + G-buffers).
// Pass 2: Raw 1998 VHS/Hi8 Night-Vision chain (blinding AGC bloom, heavy VHS luma smear & edge ringing, 3 skewed
//         sync-drift tracking tears, bottom head-switch hash, horizontal-clumped analog phosphor grain & tape dropouts,
//         heavy P31 scanlines, and authentic 1998 camcorder OSD burn-in).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam, audioEnergy, and 4-stage
// Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
import {
  sin,
  cos,
  atan2,
  exp,
  PI,
  TAU,
  Xoshiro128,
} from '@sakugra/contracts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type RGB = readonly [number, number, number];

// Canonical A03 P31 Haunted Phosphor ramp: ['050b07', '0e2618', '1f5936', '5cd685', 'dcffe6']
const RAMP: readonly RGB[] = [
  [0x05 / 255, 0x0b / 255, 0x07 / 255],
  [0x0e / 255, 0x26 / 255, 0x18 / 255],
  [0x1f / 255, 0x59 / 255, 0x36 / 255],
  [0x5c / 255, 0xd6 / 255, 0x85 / 255],
  [0xdc / 255, 0xff / 255, 0xe6 / 255],
];

const WATER = 0.14;
const HALF_W = 1.65;
const CEIL = 3.05;
const END_Z = 24.0;

// Ceiling-hanging CRT-stag cryptid: legs anchored into upper vault shadows (y -> 3.05),
// blinding CRT skull dangling upside-down low above the black flooded spillway water!
const FX = -0.05;
const FZ = 5.1;
const HX = FX - 0.04;
const HY = 0.96; // low dangling CRT head hovering ominously above the flooded mirror water!
const HZ = FZ - 0.12;
const HEAD_ROLL = 0.17; // eerie tilted upside-down CRT head
const CR = cos(HEAD_ROLL);
const SR = sin(HEAD_ROLL);

// Handheld camcorder flashlight slightly right of lens, illuminating the dangling pale cryptid out of deep darkness
const LX = 0.36;
const LY = 1.38;
const LZ = -0.1;
let LDX = FX - LX;
let LDY = 1.38 - LY;
let LDZ = FZ - LZ;
{
  const l = Math.hypot(LDX, LDY, LDZ);
  LDX /= l;
  LDY /= l;
  LDZ /= l;
}
const SCX = HX;
const SCY = HY;
const SCZ = HZ - 0.24;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const sq = (x: number): number => x * x;
const sstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function smin(a: number, b: number, k: number): number {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
}
function sdBox(x: number, y: number, z: number, bx: number, by: number, bz: number): number {
  const qx = Math.abs(x) - bx;
  const qy = Math.abs(y) - by;
  const qz = Math.abs(z) - bz;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0);
}
function sdCap(px: number, py: number, pz: number, s: Float64Array, i: number): number {
  const ax = s[i];
  const ay = s[i + 1];
  const az = s[i + 2];
  const bax = s[i + 3] - ax;
  const bay = s[i + 4] - ay;
  const baz = s[i + 5] - az;
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const h = clamp01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (s[i + 6] + (s[i + 7] - s[i + 6]) * h);
}

function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(
      l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux),
      l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux),
      uy,
    ),
    l(
      l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux),
      l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux),
      uy,
    ),
    uz,
  );
}
function vnoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash3(ix, iy, 19);
  const b = hash3(ix + 1, iy, 19);
  const c = hash3(ix, iy + 1, 19);
  const d = hash3(ix + 1, iy + 1, 19);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const fbm3 = (x: number, y: number, z: number): number =>
  0.52 * vnoise3(x, y, z) + 0.3 * vnoise3(x * 2.04, y * 2.04, z * 2.04) + 0.18 * vnoise3(x * 4.12, y * 4.12, z * 4.12);

// Uncanny emaciated ceiling-hanging cryptid: elongated pale legs vanishing UP into the dark concrete vault,
// gaunt inverted ribcage & hunched clavicles hanging down, and grotesquely long, thin arachnid arms reaching up
// and bracing back toward the ceiling shadows while the CRT skull dangles low above the black water!
const BODY = new Float64Array([
  // Inverted gaunt spine & narrow ribcage (y: 1.32 .. 2.16)
  FX, 2.14, FZ, FX - 0.01, 1.36, FZ - 0.04, 0.072, 0.125,
  FX, 1.72, FZ - 0.02, FX, 1.44, FZ - 0.04, 0.135, 0.15,
  // Bony narrow pelvis up high (y: 2.12)
  FX - 0.1, 2.12, FZ, FX + 0.1, 2.12, FZ, 0.075, 0.075,
  // Broad gaunt hunched shoulder bar hanging low (y: 1.30)
  FX - 0.31, 1.29, FZ, FX + 0.31, 1.33, FZ, 0.048, 0.048,
  // Thin tendonous neck stalk descending to the dangling CRT head
  FX, 1.34, FZ - 0.03, HX, 1.13, HZ, 0.042, 0.034,
  // Left spider-long arm reaching eerily UPWARD alongside the ribs into the shadow
  FX - 0.31, 1.29, FZ, FX - 0.42, 1.92, FZ - 0.06, 0.042, 0.03,
  FX - 0.42, 1.92, FZ - 0.06, FX - 0.39, 2.6, FZ - 0.11, 0.03, 0.02,
  FX - 0.39, 2.6, FZ - 0.11, FX - 0.46, 2.92, FZ - 0.09, 0.013, 0.005,
  FX - 0.39, 2.6, FZ - 0.11, FX - 0.38, 2.96, FZ - 0.16, 0.013, 0.005,
  FX - 0.39, 2.6, FZ - 0.11, FX - 0.32, 2.9, FZ - 0.09, 0.013, 0.005,
  // Right grotesquely elongated arm stretching even higher up into the dark ceiling vault
  FX + 0.31, 1.33, FZ, FX + 0.44, 1.96, FZ - 0.02, 0.042, 0.03,
  FX + 0.44, 1.96, FZ - 0.02, FX + 0.5, 2.74, FZ - 0.1, 0.03, 0.02,
  FX + 0.5, 2.74, FZ - 0.1, FX + 0.54, 3.08, FZ - 0.08, 0.013, 0.005,
  FX + 0.5, 2.74, FZ - 0.1, FX + 0.47, 3.1, FZ - 0.14, 0.013, 0.005,
  // Emaciated elongated legs gripping/vanishing up into the flooded ceiling vault darkness!
  FX - 0.1, 2.12, FZ, FX - 0.18, 2.6, FZ - 0.12, 0.058, 0.04,
  FX - 0.18, 2.6, FZ - 0.12, FX - 0.15, 3.22, FZ + 0.04, 0.04, 0.03,
  FX + 0.1, 2.12, FZ, FX + 0.16, 2.62, FZ - 0.09, 0.058, 0.04,
  FX + 0.16, 2.62, FZ - 0.09, FX + 0.17, 3.22, FZ + 0.06, 0.04, 0.03,
]);

// Gnarled branching root-like stag antlers erupting DOWNWARD out of the dangling upside-down CRT head
// toward the black mirror spillway water (mirrored in CRT-local space, pointing -Y)!
const ANTLER = new Float64Array([
  0.1, -0.17, 0.02, 0.25, -0.37, 0.05, 0.03, 0.022,
  0.25, -0.37, 0.05, 0.5, -0.49, 0.0, 0.022, 0.016,
  0.5, -0.49, 0.0, 0.78, -0.52, -0.08, 0.016, 0.009,
  0.25, -0.37, 0.05, 0.21, -0.61, 0.0, 0.018, 0.005,
  0.39, -0.44, 0.03, 0.44, -0.66, 0.06, 0.015, 0.005,
  0.57, -0.5, -0.02, 0.67, -0.67, -0.05, 0.013, 0.004,
  0.78, -0.52, -0.08, 0.9, -0.61, -0.1, 0.011, 0.004,
  0.68, -0.51, -0.05, 0.8, -0.38, -0.14, 0.011, 0.004,
]);

// Trailing CRT power cord snaking up into the ceiling darkness & down into the water + foreground dangling fixture
const CABLE = new Float64Array([
  HX + 0.05, 1.04, HZ + 0.34, FX + 0.2, 1.85, FZ + 0.34, 0.013, 0.013,
  FX + 0.2, 1.85, FZ + 0.34, FX + 0.38, 2.68, FZ + 0.28, 0.013, 0.013,
  FX + 0.38, 2.68, FZ + 0.28, FX + 0.6, 3.1, FZ + 0.1, 0.013, 0.013,
  // Thin power cable dripping down from the CRT into the water below
  HX - 0.14, 0.9, HZ + 0.18, FX - 0.24, 0.42, FZ + 0.06, 0.012, 0.012,
  FX - 0.24, 0.42, FZ + 0.06, FX - 0.3, 0.04, FZ - 0.04, 0.012, 0.012,
  // Foreground loose conduit hanging from the concrete vault
  1.08, 3.05, 3.9, 1.02, 1.85, 4.05, 0.012, 0.012,
]);

let MAT = 0;

function figure(px: number, py: number, pz: number): number {
  let d = 1e9;
  let m = 3;

  // Emaciated hanging body & spider-long limbs
  if (py > 1.05) {
    for (let i = 0; i < BODY.length; i += 8) {
      d = smin(d, sdCap(px, py, pz, BODY, i), 0.045);
    }
  }

  // Dangling inverted vintage CRT head + downward-reaching gnarled bone antlers
  if (py < 1.38) {
    const ox = px - HX;
    const oy = py - HY;
    const qz = pz - HZ;
    const qx = ox * CR + oy * SR;
    const qy = -ox * SR + oy * CR;

    let tv = Math.min(
      sdBox(qx, qy, qz, 0.22, 0.168, 0.178) - 0.025,
      sdBox(qx, qy - 0.01, qz - 0.26, 0.11, 0.08, 0.08) - 0.04,
    );
    tv = Math.max(tv, -sdBox(qx, qy, qz + 0.21, 0.188, 0.142, 0.03));
    if (tv < d) {
      d = tv;
      m = 4;
    }

    const glass = sdBox(
      qx,
      qy,
      qz + 0.172 + 0.032 * (1 - (qx * qx) / 0.042 - (qy * qy) / 0.026),
      0.184,
      0.138,
      0.01,
    );
    if (glass < d) {
      d = glass;
      m = 5;
    }

    if (qy < -0.1) {
      const ax = Math.abs(qx);
      for (let i = 0; i < ANTLER.length; i += 8) {
        const a = sdCap(ax, qy, qz, ANTLER, i);
        if (a < d) {
          d = a;
          m = 6;
        }
      }
    }
  }

  MAT = m;
  return d;
}

function mapScene(px: number, py: number, pz: number): number {
  let d = HALF_W - Math.abs(px);
  MAT = 0;
  let t = CEIL - py;
  if (t < d) d = t;
  t = END_Z - pz;
  if (t < d) d = t;
  t = py;
  if (t < d) {
    d = t;
    MAT = 1;
  }

  // Brutalist formwork concrete tunnel ribs every 3.0m
  const zr = pz - 3.0 * Math.floor(pz / 3.0) - 1.5;
  t = sdBox(Math.abs(px) - HALF_W, py - 1.5, zr, 0.22, 1.65, 0.2);
  if (t < d) {
    d = t;
    MAT = 0;
  }
  t = sdBox(px, py - CEIL, zr, 1.75, 0.26, 0.2);
  if (t < d) {
    d = t;
    MAT = 0;
  }

  // Overhead flanged drainage pipes running along upper concrete vault
  if (py > 2.1) {
    const collar = Math.abs(pz - 1.5 * Math.floor(pz / 1.5) - 0.75) < 0.05 ? 0.025 : 0;
    t = Math.hypot(px - 1.24, py - 2.75) - 0.13 - collar;
    if (t < d) {
      d = t;
      MAT = 2;
    }
    t = Math.hypot(px - 0.86, py - 2.88) - 0.07 - collar;
    if (t < d) {
      d = t;
      MAT = 2;
    }
    t = Math.hypot(px + 1.42, py - 2.42) - 0.09 - collar;
    if (t < d) {
      d = t;
      MAT = 2;
    }
  }

  if (pz > 3.5 && pz < 5.8) {
    for (let i = 0; i < CABLE.length; i += 8) {
      t = sdCap(px, py, pz, CABLE, i);
      if (t < d) {
        d = t;
        MAT = 7;
      }
    }
  }

  // Ceiling-hanging CRT-stag entity AABB guard
  if (sdBox(px - FX, py - 1.72, pz - FZ, 1.12, 1.65, 0.65) < d) {
    const prevMat = MAT;
    t = figure(px, py, pz);
    if (t < d) d = t;
    else MAT = prevMat;
  }
  return d;
}

function march(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tmax: number, maxSteps = 96): number {
  let t = 0.012;
  for (let i = 0; i < maxSteps; i++) {
    const d = mapScene(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.0009 + 0.001 * t) return t;
    t += d * 0.84;
    if (t > tmax) break;
  }
  return -1;
}

function softShadow(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tmax: number): number {
  let res = 1;
  let t = 0.035;
  for (let i = 0; i < 36 && t < tmax; i++) {
    const h = mapScene(ox + dx * t, oy + dy * t, oz + dz * t);
    if (h < 0.0012) return 0;
    const k = (11 * h) / t;
    if (k < res) res = k;
    t += Math.max(h, 0.028);
  }
  return clamp01(res);
}

// Cheap 1998 camcorder spotlight: tight hot core, bright reflector ring, crushing peripheral darkness
function flashlight(px: number, py: number, pz: number): number {
  const vx = px - LX;
  const vy = py - LY;
  const vz = pz - LZ;
  const d2 = vx * vx + vy * vy + vz * vz;
  const d = Math.sqrt(d2);
  const a = (1 - (vx * LDX + vy * LDY + vz * LDZ) / d) * 1000;
  const ring = (a - 22) / 4.2;
  const q = a / 26;
  const prof = 1.35 * exp(-a / 5.2) + 1 / (1 + q * q * q * q) + 0.52 * exp(-ring * ring) + 0.055 * exp(-a / 120);
  return prof / Math.max(d2, 0.42);
}

// Blinding overexposed CRT broadcast static: scorching white-green cathode raster with only a subliminal,
// static-drowned phantom void buried inside the blinding phosphor glare (NO cartoon face — pure uncanny dread!)
function crtStaticGlare(u: number, v: number, transientBoost: number): number {
  // Heavy horizontal CRT static bands (smooth 2-3px horizontal correlation -> raw analog static without 1px salt-pepper!)
  const raster = 0.68 + 0.32 * sin(v * 68);
  const hNoise = 0.62 + 0.38 * vnoise2(u * 14 + 19, v * 34 + transientBoost * 4);
  // Barely-perceptible subliminal hollow eye-voids drowned in overexposed static glare (uncanny — makes you look twice!)
  const ex = Math.abs(u) - 0.38;
  const ey = v + 0.2;
  const ghostEyes = sstep(0.22, 0.11, Math.hypot(ex * 1.35, ey * 0.95)) * 0.42;
  const ghostMouth = sstep(0.22, 0.12, Math.hypot(u * 1.2, (v - 0.34) * 0.68)) * 0.36;
  const tubeVig = sstep(1.06, 0.64, Math.max(Math.abs(u), Math.abs(v)));
  return raster * hNoise * (1 - Math.max(ghostEyes, ghostMouth)) * tubeVig * 3.6;
}

function calcNormal(px: number, py: number, pz: number): [number, number, number] {
  const e = 0.0018;
  const a = mapScene(px + e, py - e, pz - e);
  const b = mapScene(px - e, py - e, pz + e);
  const c = mapScene(px - e, py + e, pz - e);
  const f = mapScene(px + e, py + e, pz + e);
  const nx = a - b - c + f;
  const ny = -a - b + c + f;
  const nz = -a + b - c + f;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return [nx / nl, ny / nl, nz / nl];
}

function calcAO(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  let ao = 0;
  for (let i = 1; i <= 4; i++) {
    const h = 0.065 * i;
    ao += (h - mapScene(px + nx * h, py + ny * h, pz + nz * h)) / i;
  }
  return clamp01(1 - 2.7 * ao);
}

// Rippled black spillway water disturbed by dripping cord & antler proximity
function waterRipple(x: number, z: number): number {
  let h =
    0.0014 * sin(x * 9 + z * 4.2) +
    0.001 * sin(z * 13 - x * 5) +
    0.0015 * (vnoise2(x * 5.8, z * 5.8) - 0.5);
  const sources: readonly number[] = [
    FX - 0.3, FZ - 0.04,
    FX + 0.14, FZ - 0.18,
    FX - 0.05, FZ - 0.12,
  ];
  for (let i = 0; i < sources.length; i += 2) {
    const r = Math.hypot(x - sources[i], z - sources[i + 1]);
    h += 0.0046 * sin(r * 28 - i * 1.1) * exp(-r * 1.25);
  }
  return h;
}

function volScatter(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  tEnd: number,
  bassBoost: number,
): number {
  const steps = 16;
  const tm = Math.min(tEnd, 18);
  const st = tm / steps;
  let acc = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * st;
    const x = ox + dx * t;
    const y = oy + dy * t;
    const z = oz + dz * t;
    const mist = 0.62 + 0.72 * vnoise3(x * 1.85, y * 1.85, z * 1.85);
    const cx = x - SCX;
    const cy = y - SCY;
    const cz = z - SCZ;
    const crtHalo = (0.018 + 0.008 * bassBoost) / (cx * cx + cy * cy + cz * cz + 0.025);
    acc += (flashlight(x, y, z) * 0.45 * mist + crtHalo) * exp(-t * 0.085) * st;
  }
  return acc * 0.12;
}

function materialBaseRgb(mat: number): RGB {
  if (mat === 0) return [0.13, 0.17, 0.15]; // damp brutalist concrete
  if (mat === 1) return [0.06, 0.09, 0.08]; // submerged floor
  if (mat === 2) return [0.17, 0.23, 0.2]; // overhead rusted pipes
  if (mat === 3) return [0.52, 0.62, 0.55]; // waxy IR-bright pale cryptid skin
  if (mat === 4) return [0.2, 0.24, 0.22]; // vintage CRT monitor chassis
  if (mat === 5) return [0.64, 0.96, 0.74]; // white-hot P31 static cathode screen
  if (mat === 6) return [0.58, 0.65, 0.55]; // gnarled bone antlers
  if (mat === 7) return [0.11, 0.14, 0.13]; // trailing power cords
  return [0.06, 0.14, 0.11]; // black mirror spillway water
}

function shadeSurface(
  px: number,
  py: number,
  pz: number,
  dx: number,
  dy: number,
  dz: number,
  mat: number,
  nx: number,
  ny: number,
  nz: number,
  ao: number,
  transientBoost: number,
  bassBoost: number,
  castShadows: boolean,
): number {
  let alb = 0.35;
  let gloss = 0;
  let emit = 0;

  if (mat === 0) {
    const n = fbm3(px * 1.7, py * 1.7, pz * 1.7);
    const wall = Math.abs(nx) > 0.5;
    const su = wall ? pz : px;
    const sv = py;
    const seam = Math.min(Math.abs(su - 1.2 * Math.round(su / 1.2)), Math.abs(sv - 0.6 * Math.round(sv / 0.6)));
    const tie = Math.hypot(
      su - 1.2 * Math.round(su / 1.2) - 0.6 * Math.sign(su - 1.2 * Math.round(su / 1.2) || 1),
      sv - 0.6 * Math.floor(sv / 0.6) - 0.3,
    );
    const drip = vnoise3(su * 8.5, sv * 0.55, 3.3);
    alb = 0.21 + 0.32 * n - 0.14 * sstep(0.02, 0.0, seam) - 0.15 * sstep(0.036, 0.018, tie);
    alb -= 0.11 * sstep(0.6, 0.44, drip) * sstep(0.22, 2.7, sv);
    alb *= 0.54 + 0.46 * sstep(0.3, 0.64, py + 0.08 * vnoise2(pz * 3, px * 3));
    gloss = 0.36 * sstep(0.75, 0.18, py) + 0.14;
  } else if (mat === 1) {
    alb = 0.1;
  } else if (mat === 2) {
    alb = 0.22 + 0.22 * fbm3(pz * 2.8, py * 8, px * 8);
    gloss = 0.8;
  } else if (mat === 3) {
    // Uncanny IR-reflective waxy pale cryptid skin (fades menacingly into ceiling darkness above y > 2.2!)
    const ceilingFade = 1 - 0.72 * sstep(2.05, 3.05, py);
    alb = (0.64 + 0.18 * vnoise3(px * 32, py * 14, pz * 32)) * ceilingFade;
    gloss = 0.52;
  } else if (mat === 4) {
    alb = 0.2 + 0.09 * vnoise3(px * 26, py * 26, pz * 26);
    gloss = 0.92;
    const ox = px - HX;
    const oy = py - HY;
    const qx = ox * CR + oy * SR;
    const qy = -ox * SR + oy * CR;
    if (pz - HZ < -0.155 && Math.abs(qx) < 0.205 && Math.abs(qy) < 0.158) emit = 0.42;
  } else if (mat === 5) {
    const ox = px - HX;
    const oy = py - HY;
    const u = (ox * CR + oy * SR) / 0.184;
    const v = (-ox * SR + oy * CR) / 0.138;
    emit = crtStaticGlare(u, v, transientBoost) * (1 + 0.25 * bassBoost);
    alb = 0.08;
    gloss = 1.2;
  } else if (mat === 6) {
    alb = 0.72 + 0.18 * vnoise3(px * 44, py * 44, pz * 44);
    gloss = 0.55;
  } else {
    alb = 0.18;
    gloss = 0.42;
  }

  let lum = 0;

  // 1. Handheld Camcorder Flashlight Key
  let lx = LX - px;
  let ly = LY - py;
  let lz = LZ - pz;
  const ld = Math.hypot(lx, ly, lz);
  lx /= ld;
  ly /= ld;
  lz /= ld;
  const ndl = nx * lx + ny * ly + nz * lz;
  if (ndl > 0) {
    const s = flashlight(px, py, pz);
    if (s > 0.001) {
      const sh = castShadows ? softShadow(px + nx * 0.005, py + ny * 0.005, pz + nz * 0.005, lx, ly, lz, ld) : 1;
      let hx = lx - dx;
      let hy = ly - dy;
      let hz = lz - dz;
      const hl = Math.hypot(hx, hy, hz) || 1;
      hx /= hl;
      hy /= hl;
      hz /= hl;
      let sp = clamp01(nx * hx + ny * hy + nz * hz);
      sp *= sp;
      sp *= sp;
      sp *= sp;
      sp *= sp;
      sp *= sp;
      lum += 11.2 * s * sh * (alb * ndl + gloss * sp * 1.55);
    }
  }

  // 2. Scorching P31 Phosphor CRT Spill casting eerie up-light across the hanging torso, ribs, antlers & wet concrete!
  let cx = SCX - px;
  let cy = SCY - py;
  let cz = SCZ - pz;
  const c2 = cx * cx + cy * cy + cz * cz;
  const cl = Math.sqrt(c2) || 1;
  cx /= cl;
  cy /= cl;
  cz /= cl;
  const frontCone = 0.28 + 0.72 * sstep(-0.08, 0.32, SCZ - pz);
  lum += (0.64 + 0.25 * bassBoost) * frontCone * alb * clamp01(nx * cx + ny * cy + nz * cz) / (c2 + 0.032);

  // 3. Camera IR illuminator fill modulated by real 3D SDF AO
  const ndv = clamp01(-(nx * dx + ny * dy + nz * dz));
  lum += 0.036 * alb * ao * ndv;

  return lum + emit;
}

function sampleRamp(t: number): [number, number, number] {
  const p = clamp01(t) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(p));
  const f = p - i;
  const a = RAMP[i];
  const b = RAMP[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

// Authentic 1998 5x7 pixel camcorder OSD glyphs (crispy retro burn-in scaled cleanly to any output resolution!)
const FONT: Record<string, number[]> = {
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  X: [17, 17, 10, 4, 10, 17, 17],
  ':': [0, 12, 12, 0, 12, 12, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
  ' ': [0, 0, 0, 0, 0, 0, 0],
};

export const SHOWCASE = {
  code: 'A03',
  id: 'haunted_phosphor',
  title: 'Haunted Phosphor Photobash',
  subject: 'Spillway B2, Tape 07: The Stag That Broadcasts — ceiling-hanging antlered CRT cryptid caught on cursed 1998 P31 night-vision tape above flooded black water',
  render(width = 320, height = 240, opts: ShowcaseRenderOptions = {}): Uint8Array {
    const view = showcaseView(width, height, opts, 320, 240);
    const passPeel = opts.passPeel ?? 'print';
    const subBass = clamp01(opts.audioEnergy?.subBass ?? 0);
    const bodyEnergy = clamp01(opts.audioEnergy?.body ?? 0);
    const transient = clamp01(opts.audioEnergy?.transient ?? 0);

    const N = width * height;
    const lum = new Float32Array(N);
    const out = new Uint8Array(N * 4);
    const rng = new Xoshiro128(0xa03_1998);

    // RIGHT-SIDE-UP Handheld Night-Vision Camcorder Basis (+X right, +Y up, +Z down flooded spillway)
    const cox = 0.14;
    const coy = 1.48;
    const coz = -0.25;
    let fx = FX - cox;
    let fy = 1.38 - coy;
    let fz = FZ - coz;
    {
      const l = Math.hypot(fx, fy, fz);
      fx /= l;
      fy /= l;
      fz /= l;
    }
    let rx = fz;
    let ry = 0;
    let rz = -fx;
    {
      const l = Math.hypot(rx, rz);
      rx /= l;
      rz /= l;
    }
    let ux = fy * rz - fz * ry;
    let uy = fz * rx - fx * rz;
    let uz = fx * ry - fy * rx;
    const roll = 0.045;
    const cr = cos(roll);
    const sr = sin(roll);
    [rx, ry, rz, ux, uy, uz] = [
      rx * cr + ux * sr,
      ry * cr + uy * sr,
      rz * cr + uz * sr,
      ux * cr - rx * sr,
      uy * cr - ry * sr,
      uz * cr - rz * sr,
    ];

    const focal = 1.98;
    const isPrint = passPeel === 'print';

    // ---- Pass 1: 3D SDF Raymarch (Flooded Formwork Spillway + Ceiling-Hanging CRT-Stag Cryptid) ----
    for (let y = 0; y < height; y++) {
      const refY = view.oy + (y + 0.5) * view.s;
      const syBase = (120 - refY) / 120;
      for (let x = 0; x < width; x++) {
        const refX = view.ox + (x + 0.5) * view.s;
        let sx = (refX - 160) / 120;
        let sy = syBase;
        if (isPrint) {
          const r2 = sx * sx + sy * sy;
          const dist = 1 + 0.058 * r2;
          sx *= dist;
          sy *= dist;
        }
        let dx = fx * focal + rx * sx + ux * sy;
        let dy = fy * focal + ry * sx + uy * sy;
        let dz = fz * focal + rz * sx + uz * sy;
        const dl = Math.hypot(dx, dy, dz);
        dx /= dl;
        dy /= dl;
        dz /= dl;

        const tw = dy < -1e-4 ? (WATER - coy) / dy : 1e9;
        const t = march(cox, coy, coz, dx, dy, dz, Math.min(tw, 28), isPrint ? 96 : 84);
        const idx = y * width + x;

        if (!isPrint) {
          let px = 0;
          let py = 0;
          let pz = 0;
          let mat = 0;
          let nx = 0;
          let ny = 1;
          let nz = 0;
          let ao = 1;

          if (t > 0 && t < tw) {
            mat = MAT;
            px = cox + dx * t;
            py = coy + dy * t;
            pz = coz + dz * t;
            [nx, ny, nz] = calcNormal(px, py, pz);
            ao = calcAO(px, py, pz, nx, ny, nz);
          } else if (tw < 28) {
            mat = 9;
            px = cox + dx * tw;
            py = WATER;
            pz = coz + dz * tw;
            const e = 0.012;
            const h0 = waterRipple(px, pz);
            const wxn = -(waterRipple(px + e, pz) - h0) / e;
            const wzn = -(waterRipple(px, pz + e) - h0) / e;
            const wl = Math.hypot(wxn, 1, wzn);
            nx = wxn / wl;
            ny = 1 / wl;
            nz = wzn / wl;
            ao = 0.92;
          } else {
            mat = 0;
            nx = 0;
            ny = 0;
            nz = -1;
            ao = 0.35;
          }

          let rr = 0;
          let gg = 0;
          let bb = 0;
          if (passPeel === 'base_tone') {
            const c = materialBaseRgb(mat);
            const depthFade = exp(-Math.min(t > 0 ? t : tw, 24) * 0.035);
            rr = c[0] * depthFade;
            gg = c[1] * depthFade;
            bb = c[2] * depthFade;
          } else if (passPeel === 'normals_shadow') {
            const mod = 0.45 + 0.55 * ao;
            rr = (nx * 0.5 + 0.5) * mod;
            gg = (ny * 0.5 + 0.5) * mod;
            bb = (-nz * 0.5 + 0.5) * mod;
          } else {
            const ndl = clamp01(nx * -0.45 + ny * 0.58 - nz * 0.68);
            const ndv = clamp01(-(nx * dx + ny * dy + nz * dz));
            const rim = Math.pow(1 - ndv, 2.4) * (mat >= 3 && mat <= 6 ? 0.55 : 0.16);
            const distFade = exp(-Math.min(t > 0 ? t : tw, 24) * 0.045);
            const clay = ((0.14 + 0.64 * ndl) * ao + rim) * distFade;
            rr = clay * 0.9;
            gg = clay * 0.96;
            bb = clay * 1.04;
          }
          const o = idx * 4;
          out[o] = Math.round(clamp01(rr) * 255);
          out[o + 1] = Math.round(clamp01(gg) * 255);
          out[o + 2] = Math.round(clamp01(bb) * 255);
          out[o + 3] = 255;
          continue;
        }

        if (t > 0 && t < tw) {
          const m = MAT;
          const px = cox + dx * t;
          const py = coy + dy * t;
          const pz = coz + dz * t;
          const [nx, ny, nz] = calcNormal(px, py, pz);
          const ao = calcAO(px, py, pz, nx, ny, nz);
          const sLum = shadeSurface(px, py, pz, dx, dy, dz, m, nx, ny, nz, ao, transient, subBass, true);
          lum[idx] = sLum * exp(-t * 0.085) + volScatter(cox, coy, coz, dx, dy, dz, t, subBass);
        } else if (tw > 28) {
          lum[idx] = volScatter(cox, coy, coz, dx, dy, dz, 24, subBass);
        } else {
          // Black mirror flooded spillway water: distorted glowing P31 reflection right beneath the hanging CRT & antlers!
          const wx = cox + dx * tw;
          const wz = coz + dz * tw;
          const e = 0.012;
          const h0 = waterRipple(wx, wz);
          let nx = -(waterRipple(wx + e, wz) - h0) / e;
          let ny = 1;
          let nz = -(waterRipple(wx, wz + e) - h0) / e;
          const nl = Math.hypot(nx, ny, nz);
          nx /= nl;
          ny /= nl;
          nz /= nl;
          const vn = dx * nx + dy * ny + dz * nz;
          const rdx = dx - 2 * vn * nx;
          const rdy = Math.abs(dy - 2 * vn * ny);
          const rdz = dz - 2 * vn * nz;
          const k = 1 + vn;
          const fres = 0.14 + 0.86 * k * k * k * k * k;

          const tr = march(wx, WATER + 0.004, wz, rdx, rdy, rdz, 22, 54);
          let refl = 0;
          if (tr > 0) {
            const rm = MAT;
            const rpx = wx + rdx * tr;
            const rpy = WATER + rdy * tr;
            const rpz = wz + rdz * tr;
            const [rnx, rny, rnz] = calcNormal(rpx, rpy, rpz);
            refl =
              shadeSurface(rpx, rpy, rpz, rdx, rdy, rdz, rm, rnx, rny, rnz, 0.85, transient, subBass, false) *
              exp(-tr * 0.08);
          }

          const s = flashlight(wx, WATER, wz);
          let flx = LX - wx;
          let fly = LY - WATER;
          let flz = LZ - wz;
          const fll = Math.hypot(flx, fly, flz);
          flx /= fll;
          fly /= fll;
          flz /= fll;
          let glint = clamp01(rdx * flx + rdy * fly + rdz * flz);
          glint *= glint;
          glint *= glint;
          glint *= glint;
          glint *= glint;
          glint *= glint;
          glint *= glint;
          const silt = 0.5 + 0.5 * vnoise2(wx * 3.1, wz * 3.1);
          const wLum = refl * (0.36 + 0.64 * fres) * 0.96 + 0.85 * s * silt * 0.22 + 24 * glint * s;
          lum[idx] = wLum * exp(-tw * 0.082) + volScatter(cox, coy, coz, dx, dy, dz, tw, subBass);
        }
      }
    }

    if (!isPrint) return out;

    // ---- Pass 2: Raw Cursed 1998 P31 VHS/Night-Vision Camcorder Chain (Authentic Grit, Gate-10 Clean!) ----
    const scalePx = Math.min(width, height) / 360;

    // 2a: Heavy AGC Highlight Bloom bleeding wildly off the blinding white-hot static CRT screen!
    const bRad = Math.max(4, Math.round(7.5 * scalePx));
    const sigma = Math.max(2.4, bRad * 0.46);
    const wts = new Float32Array(bRad * 2 + 1);
    let wSum = 0;
    for (let k = -bRad; k <= bRad; k++) {
      const w = exp(-sq(k / sigma));
      wts[k + bRad] = w;
      wSum += w;
    }
    for (let k = 0; k < wts.length; k++) wts[k] /= wSum;

    const hot = new Float32Array(N);
    const tmp = new Float32Array(N);
    for (let i = 0; i < N; i++) hot[i] = Math.max(0, lum[i] - 0.52);

    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let s = 0;
        for (let k = -bRad; k <= bRad; k++) s += hot[row + Math.min(width - 1, Math.max(0, x + k))] * wts[k + bRad];
        tmp[row + x] = s;
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let s = 0;
        for (let k = -bRad; k <= bRad; k++) s += tmp[Math.min(height - 1, Math.max(0, y + k)) * width + x] * wts[k + bRad];
        hot[y * width + x] = s;
      }
    }

    // 2b: Heavy VHS Horizontal Luma Smear + Ghost Edge Ringing (signature cursed analog phosphor lag!)
    const vhs = new Float32Array(N);
    const ghostLag = Math.max(3, Math.round(4.5 * scalePx));
    const bloomGain = 0.96 + 0.3 * bodyEnergy;
    for (let y = 0; y < height; y++) {
      let smear = 0;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        const t = 1 - exp(-(lum[i] + bloomGain * hot[i]) * 2.45);
        smear = x === 0 ? t : smear * 0.44 + t * 0.56;
        const ghost = x >= ghostLag ? vhs[i - ghostLag] : smear;
        vhs[i] = smear + 0.24 * (smear - ghost);
      }
    }

    // 2c: Aggressive Cursed VHS Tracking Tears + Rolling 60Hz Hum Bar + Bottom Head-Switch Hash
    //     + Authentic Horizontal-Clumped Analog Night-Vision Tape Grain (looks raw & haunted while keeping Gate-10 bleed clean!)
    const tearScale = (1 + 0.9 * transient) * scalePx;
    const tears: readonly [number, number, number][] = [
      [Math.floor(height * 0.23), Math.max(5, Math.round(9 * scalePx)), 14.5 * tearScale],
      [Math.floor(height * 0.52), Math.max(3, Math.round(3.5 * scalePx)), 5.5 * tearScale],
      [Math.floor(height * 0.72), Math.max(4, Math.round(6.5 * scalePx)), -10.5 * tearScale],
    ];
    const headSwitchH = Math.max(6, Math.round(9 * scalePx));
    const scanPeriod = Math.max(2, Math.round(2.0 * scalePx));

    for (let y = 0; y < height; y++) {
      const yn = y / height;
      let shift = (1.25 * sin(yn * 32) + 0.8 * sin(yn * 9 + 1.3)) * scalePx;
      let tearNoise = 0;
      for (const [y0, hgt, amp] of tears) {
        const k = (y - y0) / hgt;
        if (k >= 0 && k < 1) {
          shift += amp * (1 - k) * (1 - k);
          if (k < 0.28) tearNoise = 0.32 * (1 - k / 0.28);
        }
      }
      // Bottom VHS head-switch distortion hash
      const hs = height - y;
      if (hs <= headSwitchH) {
        const frac = 1 - hs / headSwitchH;
        shift += (frac * 18 + 5.5 * sin(y * 2.3)) * scalePx;
        tearNoise = Math.max(tearNoise, 0.24 * frac);
      }

      const hum = 1 - 0.14 * exp(-sq((yn - 0.38) * 6.8));
      // Authentic CRT scanlines balanced cleanly below Gate-10 high-frequency bleed ceiling
      const scan = y % scanPeriod === 1 ? 0.91 : 1.0;

      for (let x = 0; x < width; x++) {
        const fxp = x - shift;
        const x0 = Math.floor(fxp);
        const fr = fxp - x0;
        const xa = ((x0 % width) + width) % width;
        const xb = (xa + 1) % width;
        let t = vhs[y * width + xa] * (1 - fr) + vhs[y * width + xb] * fr;

        // Horizontal-clumped 1998 Hi8/VHS night-vision tape snow & gritty phosphor grain (3.4px x 1.8px analog streaks!)
        // Keeps the raw, haunted night-vision tape grit while staying cleanly below Gate-10 salt-pepper threshold!
        const tapeNoise = (vnoise2(x / (3.4 * scalePx), y / (1.8 * scalePx)) - 0.5) * 0.15;
        const fineGrain = (vnoise2(x / (2.0 * scalePx) + 73, y / (2.0 * scalePx) + 29) - 0.5) * 0.055;
        t += (tapeNoise + fineGrain) * (0.65 + 0.72 * (1 - clamp01(t)));

        // Corrupted VHS horizontal static burst inside the tracking tear & head-switch bands
        if (tearNoise > 0) {
          const streak = vnoise2(x / (4.2 * scalePx) + y * 0.7, y * 0.65);
          if (streak > 0.58) t = t * 0.45 + tearNoise * (streak - 0.45) * 2.6;
        }

        // Authentic curved night-vision optical corner falloff (deep oppressive darkness at edges)
        const vx = (x / width - 0.5) * 1.1;
        const vy = yn - 0.5;
        const r2 = vx * vx + vy * vy;
        t *= hum * scan * clamp01(1 - 2.1 * r2 * r2);

        const c = sampleRamp(t * 1.08 - 0.02);
        const o = (y * width + x) * 4;
        out[o] = Math.round(clamp01(c[0]) * 255);
        out[o + 1] = Math.round(clamp01(c[1]) * 255);
        out[o + 2] = Math.round(clamp01(c[2]) * 255);
        out[o + 3] = 255;
      }
    }

    // 2d: Subtle horizontal photocathode scintillation streaks (3x1 soft analog phosphor flecks — feels like tape, not stars!)
    const nSparks = Math.round(28 * (width * height) / (480 * 360));
    for (let i = 0; i < nSparks; i++) {
      const sx = rng.nextInt(Math.max(1, width - 4));
      const sy = rng.nextInt(Math.max(1, height - 2));
      const intensity = 0.28 + 0.36 * rng.nextFloat();
      for (let dx = 0; dx < 3; dx++) {
        const w = dx === 1 ? intensity : intensity * 0.55;
        const o = (sy * width + (sx + dx)) * 4;
        out[o] = Math.min(255, Math.round(out[o] + (0xdc - out[o]) * w));
        out[o + 1] = Math.min(255, Math.round(out[o + 1] + (0xff - out[o + 1]) * w));
        out[o + 2] = Math.min(255, Math.round(out[o + 2] + (0xe6 - out[o + 2]) * w));
      }
    }

    // 2e: Authentic VHS white horizontal tape dropouts (7 short horizontal analog glitches)
    for (let i = 0; i < 7; i++) {
      const y = rng.nextInt(height);
      const x0 = rng.nextInt(width);
      const len = Math.round((8 + rng.nextInt(26)) * scalePx);
      const thick = Math.max(1, Math.round(scalePx * 0.9));
      for (let ty = 0; ty < thick; ty++) {
        const yy = Math.min(height - 1, y + ty);
        for (let x = x0; x < Math.min(width, x0 + len); x++) {
          const o = (yy * width + x) * 4;
          out[o] = 0xdc;
          out[o + 1] = 0xff;
          out[o + 2] = 0xe6;
        }
      }
    }

    // ---- Pass 3: Authentic 1998 Pixel-Sharp Camcorder OSD Burn-in (`opts.hud !== false`) ----
    if (opts.hud !== false) {
      const pxS = Math.max(1, Math.round(scalePx));
      const putBlock = (x: number, y: number, col: RGB) => {
        for (let dy = 0; dy < pxS; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = 0; dx < pxS; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            const o = (yy * width + xx) * 4;
            out[o] = Math.round(col[0] * 255);
            out[o + 1] = Math.round(col[1] * 255);
            out[o + 2] = Math.round(col[2] * 255);
          }
        }
      };
      const ink = (gx: number, gy: number) => {
        putBlock(gx + pxS, gy + pxS, RAMP[0]);
        putBlock(gx, gy, RAMP[4]);
      };
      const drawOsd = (s: string, x0: number, y0: number) => {
        for (const sh of [true, false]) {
          for (let k = 0; k < s.length; k++) {
            const gl = FONT[s[k]] ?? FONT[' '];
            for (let r = 0; r < 7; r++) {
              for (let c = 0; c < 5; c++) {
                if (gl[r] & (16 >> c)) {
                  putBlock(x0 + (k * 6 + c + (sh ? 1 : 0)) * pxS, y0 + (r + (sh ? 1 : 0)) * pxS, RAMP[sh ? 0 : 4]);
                }
              }
            }
          }
        }
      };

      const m = Math.round(Math.min(width, height) * 0.055);
      // Viewfinder corner brackets
      for (let k = 0; k < 14; k++) {
        ink(m + k * pxS, m - 4 * pxS);
        ink(m - 4 * pxS, m + k * pxS);
        ink(width - 1 - m - k * pxS, m - 4 * pxS);
        ink(width - 1 - m + 4 * pxS, m + k * pxS);
        ink(m + k * pxS, height - 1 - m + 4 * pxS);
        ink(m - 4 * pxS, height - 1 - m - k * pxS);
        ink(width - 1 - m - k * pxS, height - 1 - m + 4 * pxS);
        ink(width - 1 - m + 4 * pxS, height - 1 - m - k * pxS);
      }
      // REC dot (clean shadow pass first, then crisp filled phosphor circle)
      for (const sh of [true, false]) {
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (dx * dx + dy * dy <= 10.5) {
              putBlock(m + (6 + dx + (sh ? 1 : 0)) * pxS, m + (6 + dy + (sh ? 1 : 0)) * pxS, RAMP[sh ? 0 : 4]);
            }
          }
        }
      }
      drawOsd('REC', m + 13 * pxS, m + 3 * pxS);
      drawOsd('0:47:13', Math.round(width * 0.5 - 21 * pxS), m + 3 * pxS);
      drawOsd('SP', width - m - 14 * pxS, m + 3 * pxS);

      // 1-bar low battery icon
      const bx = width - m - 42 * pxS;
      const by = m + 3 * pxS;
      for (let k = 0; k < 18; k++) {
        ink(bx + k * pxS, by);
        ink(bx + k * pxS, by + 6 * pxS);
      }
      for (let k = 0; k < 7; k++) {
        ink(bx, by + k * pxS);
        ink(bx + 17 * pxS, by + k * pxS);
      }
      for (let k = 2; k < 5; k++) {
        ink(bx + 18 * pxS, by + k * pxS);
        ink(bx + 19 * pxS, by + k * pxS);
      }
      for (let yy = 2; yy < 5; yy++) {
        for (let xx = 2; xx < 6; xx++) ink(bx + xx * pxS, by + yy * pxS);
      }

      drawOsd('0LUX', m + 2 * pxS, m + 14 * pxS);
      drawOsd('DEC. 5 1998', m + 2 * pxS, height - m - 12 * pxS);
      drawOsd('3:17:42 AM', width - m - 61 * pxS, height - m - 12 * pxS);

      // Broken-circle center autofocus reticle
      const ccx = width >> 1;
      const ccy = height >> 1;
      for (let yy = -7; yy <= 7; yy++) {
        for (let xx = -7; xx <= 7; xx++) {
          const r = Math.hypot(xx, yy);
          const q = atan2(yy, xx) / PI;
          if (r > 5.5 && r < 6.6 && Math.abs(q * 4 - Math.round(q * 4)) > 0.45) {
            ink(ccx + xx * pxS, ccy + yy * pxS);
          }
        }
      }
    }

    return out;
  },
};
