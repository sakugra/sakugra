// A01 Cybersigil Chrome — "The Mercury Heart Reliquary" (v14 Dark-Chrome Overhaul):
// Jagged, aggressive, razor-sharp obsidian-chrome cybersigilism offset by blinding pinpoint chrome sparkles.
// A needle-slim faceted dark-steel stiletto pierces a barbed calligraphic black-mercury heart and smoked-obsidian
// gothic rose window, flanked by jagged double-barbed cybersigil wings suspended inside a pitch-dark obsidian
// cathedral above a mirror-wet black floor. 4x4 supersampled for razor-clean spikes with zero random grain.
import { sin, cos, atan2, exp, PI, TAU } from '@sakugra/contracts';
import { buildStarterReliefPlate, sampleMediumRelief } from '@sakugra/pixel-renderer';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type Pt = [number, number];
type Stroke = { x: number[]; y: number[]; w: number[]; z: number[]; ridge: number };
type Spec = {
  c: Pt[]; // right-half control polygon (x >= 0); mirrored unless solo
  w: number; // max half-width (kept lean, razor-sharp, aggressive)
  z: number; // base relief height
  thin?: number; // broad-nib razor pinch ratio
  head?: number; // start taper length in t
  belly?: number; // swell before needle tail
  wave?: number; // over/under braid amplitude around the stiletto
  ridge?: number; // chiseled blade-spine sharpness (0=tube, 0.7=razor ridge)
  thorns?: readonly { t: number; side: number; len?: number; back?: boolean }[];
  twin?: boolean; // sleek aggressive echo filament
  solo?: boolean;
};

const sq = (x: number) => x * x;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const unit = (x: number, y: number, z: number): [number, number, number] => {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
};

const NONE = -1e9;
const NIB = 0.78;
const TUBE = 0.72;
const SMK = 0.0055; // crisp liquid-metal weld (preserves aggressive razor creases)
const HZ = -0.04;
const SS = 4; // 4x4 supersampling keeps razor-thin aggressive thorns silky smooth with zero jaggies
const RED: readonly [number, number, number] = [1.0, 56 / 255, 42 / 255]; // #FF382A
const K1 = unit(-0.52, 0.6, 0.61);
const K2 = unit(0.66, 0.32, 0.68);
const WIN = [-2.25, -1.25, -0.58, 0.58, 1.25, 2.25];

const SLATE_PLATE = buildStarterReliefPlate('brushed_brass', 64);

// Clamped uniform cubic B-spline: C2 continuous, interpolates endpoints cleanly
function bspline(ctrl: Pt[], per = 40): Pt[] {
  const c = [ctrl[0], ctrl[0], ...ctrl, ctrl[ctrl.length - 1], ctrl[ctrl.length - 1]];
  const out: Pt[] = [];
  for (let i = 0; i + 3 < c.length; i++) {
    for (let k = 0; k < per; k++) {
      const u = k / per;
      const v = 1 - u;
      const b0 = (v * v * v) / 6;
      const b1 = (3 * u * u * u - 6 * u * u + 4) / 6;
      const b2 = (-3 * u * u * u + 3 * u * u + 3 * u + 1) / 6;
      const b3 = (u * u * u) / 6;
      out.push([
        b0 * c[i][0] + b1 * c[i + 1][0] + b2 * c[i + 2][0] + b3 * c[i + 3][0],
        b0 * c[i][1] + b1 * c[i + 1][1] + b2 * c[i + 2][1] + b3 * c[i + 3][1],
      ]);
    }
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}

function ribbon(s: Spec, m: number, out: Stroke[]): void {
  const pts = bspline(s.c.map(([x, y]) => [x * m, y] as Pt));
  const n = pts.length;
  const L = [0];
  for (let i = 1; i < n; i++) {
    L.push(L[i - 1] + Math.sqrt(sq(pts[i][0] - pts[i - 1][0]) + sq(pts[i][1] - pts[i - 1][1])));
  }
  const st: Stroke = { x: [], y: [], w: [], z: [], ridge: s.ridge ?? 0.52 };
  const tx: number[] = [];
  const ty: number[] = [];
  const nib = m > 0 ? NIB : PI - NIB;
  const thin = s.thin ?? 0.32;
  const belly = s.belly ?? 1.15;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    tx.push(dx / l);
    ty.push(dy / l);
    const t = L[i] / (L[n - 1] || 1);
    const head = s.head ? sstep(0, s.head, t) : 1;
    // Needle-sharp aggressive tail taper
    const tail = Math.pow(Math.max(0, 1 - t), 1.05) * (1 + belly * t);
    st.x.push(pts[i][0]);
    st.y.push(pts[i][1]);
    st.w.push(s.w * head * tail * (thin + (1 - thin) * Math.abs(sin(atan2(dy, dx) - nib))));
    st.z.push(s.z + m * (s.wave ?? 0) * cos(11.6 * (pts[i][1] + 0.43)));
  }
  out.push(st);

  // Wicked jagged hooked thorns & reverse barbs
  for (const th of s.thorns ?? []) {
    const i = Math.round(th.t * (n - 1));
    const wk = st.w[i];
    const dir = th.back ? -1 : 1;
    const side = th.side * m;
    const Lt = (0.06 + 3.6 * wk) * (th.len ?? 1);
    const Nx = -ty[i] * side;
    const Ny = tx[i] * side;
    const Tx = tx[i] * dir;
    const Ty = ty[i] * dir;
    const bx = pts[i][0] + Nx * wk * 0.22;
    const by = pts[i][1] + Ny * wk * 0.22;
    const at = (n0: number, t0: number): Pt => [bx + (Nx * n0 + Tx * t0) * Lt, by + (Ny * n0 + Ty * t0) * Lt];
    ribbon(
      {
        c: [at(0, -0.12), at(0.42, 0.08), at(0.82, 0.48), at(1.06, 1.12)],
        w: Math.max(0.0085, wk * 0.85),
        z: st.z[i] - 0.002,
        thin: 0.65,
        belly: 0.15,
        ridge: 0.65,
        solo: true,
      },
      1,
      out,
    );
  }

  // Sleek parallel needle echo filament
  if (s.twin) {
    const tw: Stroke = { x: [], y: [], w: [], z: [], ridge: 0.55 };
    const start = Math.floor(n * 0.08);
    const end = Math.floor(n * 0.86);
    for (let i = start; i < end; i++) {
      const t = (i - start) / Math.max(1, end - start);
      const off = st.w[i] + 0.015;
      tw.x.push(pts[i][0] + m * ty[i] * off);
      tw.y.push(pts[i][1] - m * tx[i] * off);
      tw.w.push(0.0055 * sstep(0, 0.18, t) * (1 - t));
      tw.z.push(st.z[i] - 0.005);
    }
    out.push(tw);
  }
}

function circleStroke(cx: number, cy: number, r: number, w: number, z: number, ridge = 0.48): Stroke {
  const st: Stroke = { x: [], y: [], w: [], z: [], ridge };
  for (let k = 0; k <= 128; k++) {
    const a = (k / 128) * TAU;
    st.x.push(cx + r * cos(a));
    st.y.push(cy + r * sin(a));
    st.w.push(w);
    st.z.push(z);
  }
  return st;
}

const RC: Pt = [0, 0.1];
const RR = 0.168; // Sleek obsidian-glass rose window

// Lean, jagged, aggressive cybersigil filigree — sharp hooked barbs, razor tails, zero puffy tubes
const SPECS: Spec[] = [
  // Primary razor-edged liquid-mercury heart braiding tightly down the stiletto blade
  {
    c: [
      [0, 0.3],
      [0.06, 0.46],
      [0.21, 0.53],
      [0.39, 0.44],
      [0.44, 0.21],
      [0.35, -0.02],
      [0.19, -0.22],
      [0.05, -0.39],
      [-0.06, -0.52],
      [-0.07, -0.64],
      [0.03, -0.74],
      [0.065, -0.84],
      [0.012, -0.95],
    ],
    w: 0.031,
    z: 0.056,
    head: 0.04,
    belly: 0.5,
    wave: 0.015,
    ridge: 0.56,
    thorns: [
      { t: 0.18, side: 1, len: 1.25 },
      { t: 0.31, side: 1, len: 1.15 },
      { t: 0.46, side: -1, len: 0.9, back: true },
    ],
    twin: true,
  },
  // Jagged cathedral crown-thorns flanking the stiletto grip
  {
    c: [
      [0.09, 0.47],
      [0.15, 0.62],
      [0.1, 0.76],
      [0.16, 0.89],
      [0.25, 0.98],
    ],
    w: 0.018,
    z: 0.038,
    ridge: 0.64,
    thorns: [
      { t: 0.34, side: -1, len: 1.2 },
      { t: 0.62, side: 1, len: 1.05 },
    ],
  },
  {
    c: [
      [0.26, 0.5],
      [0.32, 0.64],
      [0.3, 0.74],
      [0.42, 0.83],
      [0.54, 0.85],
    ],
    w: 0.014,
    z: 0.034,
    ridge: 0.62,
    thorns: [{ t: 0.5, side: 1, len: 1.1 }],
  },
  // Great aggressive upper cybersigil wing with double barbs
  {
    c: [
      [0.39, 0.4],
      [0.52, 0.56],
      [0.68, 0.61],
      [0.83, 0.5],
      [0.98, 0.52],
      [1.09, 0.68],
      [1.14, 0.89],
    ],
    w: 0.027,
    z: 0.044,
    belly: 0.75,
    ridge: 0.58,
    thorns: [
      { t: 0.28, side: 1, len: 1.25 },
      { t: 0.52, side: -1, len: 1.15, back: true },
      { t: 0.74, side: 1, len: 1.15 },
    ],
    twin: true,
  },
  // Sweeping razor mid-wing slicing horizontally out to needle tips
  {
    c: [
      [0.43, 0.2],
      [0.58, 0.26],
      [0.77, 0.19],
      [0.94, 0.06],
      [1.12, 0.04],
      [1.26, 0.14],
      [1.35, 0.32],
    ],
    w: 0.023,
    z: 0.038,
    ridge: 0.6,
    thorns: [
      { t: 0.38, side: -1, len: 1.2 },
      { t: 0.66, side: 1, len: 1.05 },
    ],
    twin: true,
  },
  // Lower jagged sickle wing
  {
    c: [
      [0.33, -0.04],
      [0.47, -0.14],
      [0.58, -0.32],
      [0.73, -0.48],
      [0.92, -0.47],
      [1.03, -0.33],
      [0.97, -0.18],
    ],
    w: 0.024,
    z: 0.042,
    ridge: 0.58,
    thorns: [
      { t: 0.34, side: -1, len: 1.2 },
      { t: 0.62, side: 1, len: 1.1 },
    ],
    twin: true,
  },
  // Lower barbed root talon
  {
    c: [
      [0.2, -0.22],
      [0.31, -0.37],
      [0.33, -0.54],
      [0.45, -0.69],
      [0.6, -0.75],
      [0.7, -0.66],
    ],
    w: 0.017,
    z: 0.034,
    ridge: 0.62,
    thorns: [{ t: 0.48, side: -1, len: 1.15 }],
  },
  // Razor swept stiletto crossguard needles (aggressive downward-swept Gothic fangs, zero cartoon T-bar!)
  {
    c: [
      [0.01, 0.39],
      [0.09, 0.36],
      [0.19, 0.32],
      [0.28, 0.37],
      [0.34, 0.46],
    ],
    w: 0.015,
    z: 0.052,
    belly: 0.2,
    ridge: 0.68,
    thorns: [{ t: 0.55, side: -1, len: 0.9 }],
  },
  // Needle pommel finial spike
  {
    c: [
      [0, 0.82],
      [0, 0.91],
      [0, 1.01],
    ],
    w: 0.015,
    z: 0.052,
    belly: 0,
    ridge: 0.72,
    solo: true,
  },
];

const DROPS: readonly [number, number, number][] = [
  [0.86, -0.59, 0.018],
  [1.22, -0.05, 0.014],
  [0.61, -0.82, 0.012],
];

// Sleek, lethal, jagged dark-steel stiletto blade:
// Razor-clean longitudinal diamond facets (zero horizontal zebra bands!) + wicked angled ricasso fangs
function bladeH(x: number, y: number): number {
  if (y > 0.41 || y < -0.97) return NONE;
  const ax = Math.abs(x);
  // Base slim needle-tapered stiletto profile
  let wb = y > -0.48 ? 0.044 - 0.007 * (0.41 - y) : (0.0378 * (y + 0.97)) / 0.49;
  // Two wicked crisp gothic side-barbs flaring out near the lower ricasso (silhouette-jagged without bending blade face normals!)
  const fang1 = y > -0.22 && y < -0.1 ? 0.022 * clamp01((-0.1 - y) / 0.12) : 0;
  const fang2 = y > -0.37 && y < -0.26 ? 0.017 * clamp01((-0.26 - y) / 0.11) : 0;
  const outerW = wb + fang1 + fang2;
  const e = outerW - ax;
  if (e <= 0) return NONE;
  // Keep inner blade diamond plane smoothly tilted (zero y-wobble -> silky stealth dark-chrome steel!)
  const innerE = Math.max(0, wb - ax);
  const k = 0.34 * wb;
  const mainBevel = innerE > 0 ? (innerE < k ? innerE * 1.35 : k * 1.35 + (innerE - k) * 0.48) : 0;
  const fangBevel = e * 0.85;
  const bevel = Math.max(mainBevel, fangBevel * 0.65);
  const fuller = y > -0.45 && y < 0.34 ? 0.0085 * exp(-sq(x / 0.008)) : 0;
  // Smooth slight downward tilt keeps the blade in stealth obsidian-chrome with a sharp vertical mirror edge
  return 0.018 + bevel - fuller - 0.014 * y;
}

// Slim dark fluted stiletto grip
function gripH(x: number, y: number): number {
  if (y < 0.35 || y > 0.72 || Math.abs(x) > 0.019) return NONE;
  return 0.032 + 0.65 * Math.sqrt(Math.max(0, 0.019 * 0.019 - x * x)) + 0.0038 * sin((y + 0.4 * Math.abs(x)) * 130);
}

// Sharp elongated obsidian-diamond dagger pommel
function pommelH(x: number, y: number): number {
  const m = Math.abs(x) / 0.046 + Math.abs(y - 0.77) / 0.082;
  if (m >= 1) return NONE;
  return 0.046 + 0.052 * Math.min(1 - m, 0.42);
}

// Deep smoked-obsidian glass rose panes (dark glass core, sharp Fresnel reflections)
function paneH(x: number, y: number): number {
  const dx = x - RC[0];
  const dy = y - RC[1];
  const r = Math.sqrt(dx * dx + dy * dy);
  if (r >= RR) return NONE;
  const ring = r < 0.062 ? 0 : r < 0.12 ? 1 : 2;
  const sec = TAU / 8;
  const kk = Math.floor(atan2(dy, dx) / sec);
  const ak = (kk + 0.5) * sec;
  const sg = (kk + ring) & 1 ? 1 : -1;
  return 0.066 + 0.11 * sg * (dx * cos(ak) + dy * sin(ak) - [0.032, 0.092, 0.145][ring]);
}

// Razor 8-point black-chrome star boss
function bossH(x: number, y: number): number {
  const dx = x - RC[0];
  const dy = y - RC[1];
  const r = Math.sqrt(dx * dx + dy * dy);
  const c = Math.abs(cos(4 * atan2(dy, dx)));
  const rs = 0.028 + 0.026 * c * c * c;
  return r < rs ? 0.095 + 0.52 * (rs - r) : NONE;
}

// TRUE DARK LIQUID-CHROME STUDIO DOME:
// 80% deep obsidian mirror darkness sliced by razor-thin platinum lancet lights, a crisp silver horizon wire,
// a fierce vermilion laser reflection, and blinding pinpoint specular caustics -> sleek BLACK CHROME, NEVER white!
function darkChromeEnv(
  rx: number,
  ry: number,
  rz: number,
  expoMul: number,
  redMul: number,
  sparkMul: number,
  o: number[],
): void {
  let r: number;
  let g: number;
  let b: number;
  const az = atan2(rx, rz);
  if (ry > HZ) {
    const e = ry - HZ;
    // Pitch-dark steel-obsidian upper dome (keeps chrome body dark, stealthy, aggressive!)
    const dome = 0.012 + 0.075 * exp(-e * 6.5) + 0.025 * exp(-sq((ry - 0.48) * 4.5));
    // Narrow zenith specular strip (only catches steep top bevels!)
    const zenith = sstep(0.74, 0.84, ry) * (1.85 + 0.25 * cos(az * 3));
    // Razor gothic lancet light slits reflecting sharply across curved black chrome
    let lancet = 0;
    for (const c of WIN) {
      const u = Math.abs(az - c) / 0.095;
      if (u < 1 && ry > 0.08 && ry < 0.38 + 0.18 * Math.sqrt(1 - u)) {
        const edge = sstep(1, 0.62, u) * sstep(0.08, 0.14, ry);
        const mullion = sstep(0.04, 0.14, u);
        lancet += 2.35 * edge * (0.2 + 0.8 * mullion);
      }
    }
    const lum = dome + zenith + lancet;
    r = lum * 0.86;
    g = lum * 0.93;
    b = lum * 1.1;
  } else {
    const d = HZ - ry;
    // Pure obsidian black below horizon + fierce narrow crimson laser reflection band
    const base = 0.005 + 0.02 * exp(-d * 9);
    const laser = (1.35 * exp(-sq((d - 0.26) * 20)) + 0.18 * exp(-sq((d - 0.26) * 5.5))) * redMul;
    r = base * 0.8 + laser * RED[0];
    g = base * 0.88 + laser * RED[1];
    b = base * 1.15 + laser * RED[2];
  }
  // Razor-thin liquid-mercury horizon gleam (creates the classic thin bright line slicing dark chrome!)
  const hz = 2.45 * exp(-sq((ry - HZ) * 34)) + 0.18 * exp(-Math.abs(ry - HZ) * 14);
  r += hz * 0.94;
  g += hz * 0.97;
  b += hz * 1.06;
  // Crimson under-rim reflection on steep backward-curving barbs
  if (rz < 0.05) {
    const rim = 0.78 * clamp01((0.05 - rz) / 0.7) * sstep(0.25, -0.35, ry) * redMul;
    r += rim * RED[0];
    g += rim * RED[1];
    b += rim * RED[2];
  }
  // Intense pinpoint specular caustics (creates the crisp sparkly chrome glint maxima!)
  let s1 = Math.max(0, rx * K1[0] + ry * K1[1] + rz * K1[2]);
  let s2 = Math.max(0, rx * K2[0] + ry * K2[1] + rz * K2[2]);
  for (let i = 0; i < 8; i++) {
    s1 *= s1;
    if (i < 7) s2 *= s2;
  } // ^256, ^128 pinpoint mirror glints
  const sp = (18.0 * s1 + 7.5 * s2) * sparkMul;
  o[0] = (r + sp) * expoMul;
  o[1] = (g + sp) * expoMul;
  o[2] = (b + sp * 1.06) * expoMul;
}

// Pitch-obsidian gothic sanctuary with ghostly carved stone bays, faint sigil astrolabe & wet black floor
function darkCathedralBackground(
  x: number,
  y: number,
  pxScreen: number,
  pyScreen: number,
  ppu: number,
  redMul: number,
  o: number[],
): void {
  const floorY = -0.8;
  const relief = sampleMediumRelief(SLATE_PLATE, pxScreen * 0.65, pyScreen * 0.65, 1);
  const stoneMod = 0.92 + 0.16 * relief.cavityAO;

  const ry = y - RC[1];
  const rr = Math.sqrt(x * x + ry * ry);
  const ang = atan2(x, ry);
  const aura = 0.045 * exp(-rr * rr * 2.2);

  let r = (0.008 + aura * 0.35) * stoneMod;
  let g = (0.01 + aura * 0.46) * stoneMod;
  let b = (0.016 + aura * 0.78) * stoneMod;

  if (y >= floorY) {
    const ax = Math.abs(x);
    let archLum = 0;
    let pierShade = 1.0;

    // Receding pitch-obsidian pointed cathedral bays (whisper-subtle cool stone ribs)
    const bays: readonly [number, number, number, number][] = [
      [1.14, 1.44, 0.11, 0.045],
      [0.82, 1.08, 0.075, 0.036],
      [0.54, 0.74, 0.045, 0.026],
    ];
    for (const [span, rad, colW, rimAmp] of bays) {
      const springY = -0.22;
      if (y > springY) {
        const dArch = Math.sqrt(sq(ax - (span - rad)) + sq(y - springY)) - rad;
        if (dArch > 0 && dArch < colW * 1.3) {
          pierShade *= 0.55;
          archLum += rimAmp * exp(-sq(dArch / 0.012));
        }
      } else {
        const dPier = ax - span;
        if (dPier > 0 && dPier < colW * 1.4) {
          pierShade *= 0.52;
          archLum += rimAmp * exp(-sq(dPier / 0.012));
        }
      }
    }

    // Whisper-faint cyber-astrolabe ring behind the heart (authentic Y2K cybersigilism detail!)
    let sigilLine = 0;
    for (const [rad, dash] of [
      [0.64, 18],
      [0.77, 44],
    ]) {
      sigilLine += clamp01(1 - Math.abs(rr - rad) * ppu * 0.85) * (sin(ang * dash) > -0.15 ? 0.028 : 0);
    }

    r = r * pierShade + (archLum + sigilLine) * 0.58;
    g = g * pierShade + (archLum + sigilLine) * 0.74;
    b = b * pierShade + (archLum + sigilLine) * 1.12;

    // Iconic crimson laser scan line cutting horizontally behind the dark chrome crest
    const dMid = Math.abs(y + 0.05);
    const midLas = (0.42 * exp(-sq(dMid / 0.0045)) + 0.075 * exp(-dMid * 26)) * redMul;
    // Whisper-sharp floor threshold seam
    const dFloor = Math.abs(y - (floorY + 0.008));
    const floorLine = 0.14 * exp(-sq(dFloor / 0.005)) * exp(-sq(x / 1.15));

    r += midLas * RED[0] + floorLine * 0.55;
    g += midLas * RED[1] + floorLine * 0.65;
    b += midLas * RED[2] + floorLine * 0.9;
  } else {
    // Deep mirror-black obsidian floor (dark stealthy reflection, zero red-carpet flooding!)
    const depth = floorY - y;
    const persp = 1 / (depth + 0.075);
    const floorFade = exp(-depth * 4.2);
    const tileU = Math.abs((((x * persp * 0.45) % 1) + 1) % 1 - 0.5);
    const tileV = Math.abs((((persp * 0.25) % 1) + 1) % 1 - 0.5);
    const seam = (sstep(0.475, 0.5, tileU) + sstep(0.465, 0.5, tileV)) * 0.025 * floorFade;
    const redGlint = 0.08 * exp(-depth * 14) * exp(-sq(x / 0.75)) * redMul;
    r = (0.005 + seam * 0.48 + redGlint * RED[0]) * stoneMod;
    g = (0.006 + seam * 0.62 + redGlint * RED[1]) * stoneMod;
    b = (0.01 + seam * 0.95 + redGlint * RED[2]) * stoneMod;
  }

  o[0] = r;
  o[1] = g;
  o[2] = b;
}

export const SHOWCASE = {
  code: 'A01',
  id: 'cybersigil_chrome',
  title: 'Cybersigil Chrome',
  subject:
    'The Mercury Heart Reliquary: a jagged obsidian-chrome cybersigil crest and needle-slim gothic stiletto over a smoked-obsidian rose window, offset by blinding liquid-chrome specular sparkles',
  render(width = 320, height = 240, opts: ShowcaseRenderOptions = {}): Uint8Array {
    const view = showcaseView(width, height, opts);
    const ppu = 120 / view.s;
    const X0 = (160 - view.ox) / view.s;
    const Y0 = (120 - view.oy) / view.s;
    const GW = width * SS;
    const GH = height * SS;
    const GN = GW * GH;
    const CELL = 1 / (ppu * SS);
    const H = new Float64Array(GN).fill(NONE);
    const T = new Float64Array(GN).fill(NONE);
    const ID = new Uint8Array(GN); // 0=bg, 1=black-chrome cybersigil, 2=obsidian glass rose, 3=stiletto blade/hilt
    const wx = (i: number) => ((i + 0.5) / SS - X0) / ppu;
    const wy = (j: number) => (Y0 - (j + 0.5) / SS) / ppu;
    const gi = (x: number) => (x * ppu + X0) * SS - 0.5;
    const gj = (y: number) => (Y0 - y * ppu) * SS - 0.5;

    const passPeel = opts.passPeel ?? 'print';
    const subBass = clamp01(opts.audioEnergy?.subBass ?? 0);
    const bodyEnergy = clamp01(opts.audioEnergy?.body ?? 0);
    const transient = clamp01(opts.audioEnergy?.transient ?? 0);
    const expoMul = 1.0 + 0.25 * bodyEnergy;
    const redMul = 1.0 + 0.45 * subBass;
    const sparkMul = 1.0 + 0.9 * transient;

    // ---- Pass 1: 4x supersampled jagged relief with crisp liquid-mercury welds
    const box = (x0: number, y0: number, x1: number, y1: number) => [
      Math.max(0, Math.floor(gi(x0))),
      Math.min(GW - 1, Math.ceil(gi(x1))),
      Math.max(0, Math.floor(gj(y1))),
      Math.min(GH - 1, Math.ceil(gj(y0))),
    ];
    const merge = ([i0, i1, j0, j1]: number[], id: number, smoothK = SMK) => {
      for (let j = j0; j <= j1; j++) {
        const row = j * GW;
        for (let i = i0; i <= i1; i++) {
          const c = row + i;
          const a = T[c];
          const h = H[c];
          if (a === NONE) continue;
          if (h === NONE) {
            H[c] = a;
            ID[c] = id;
            continue;
          }
          if (smoothK > 0) {
            const k = Math.max(smoothK - Math.abs(a - h), 0);
            H[c] = Math.max(a, h) + (k * k) / (4 * smoothK);
          } else if (a > h) {
            H[c] = a;
          }
          if (a > h) ID[c] = id;
        }
      }
    };
    const field = (x0: number, y0: number, x1: number, y1: number, id: number, f: (x: number, y: number) => number, smoothK = SMK) => {
      const bb = box(x0, y0, x1, y1);
      for (let j = bb[2]; j <= bb[3]; j++) {
        const row = j * GW;
        const y = wy(j);
        for (let i = bb[0]; i <= bb[1]; i++) T[row + i] = f(wx(i), y);
      }
      merge(bb, id, smoothK);
    };
    const stampStroke = (s: Stroke, id = 1) => {
      let x0 = 1e9;
      let y0 = 1e9;
      let x1 = -1e9;
      let y1 = -1e9;
      for (let k = 0; k < s.x.length; k++) {
        x0 = Math.min(x0, s.x[k] - s.w[k]);
        x1 = Math.max(x1, s.x[k] + s.w[k]);
        y0 = Math.min(y0, s.y[k] - s.w[k]);
        y1 = Math.max(y1, s.y[k] + s.w[k]);
      }
      const bb = box(x0, y0, x1, y1);
      const [i0, , j0] = bb;
      for (let j = bb[2]; j <= bb[3]; j++) {
        const row = j * GW;
        for (let i = bb[0]; i <= bb[1]; i++) T[row + i] = NONE;
      }
      const ridgeMix = s.ridge;
      for (let k = 0; k + 1 < s.x.length; k++) {
        const ax = s.x[k];
        const ay = s.y[k];
        const bx = s.x[k + 1];
        const by = s.y[k + 1];
        const w0 = s.w[k];
        const w1 = s.w[k + 1];
        const wm = Math.max(w0, w1);
        if (wm <= 0) continue;
        const ex = bx - ax;
        const ey = by - ay;
        const l2 = ex * ex + ey * ey || 1e-12;
        const si0 = Math.max(i0, Math.floor(gi(Math.min(ax, bx) - wm)));
        const si1 = Math.min(GW - 1, Math.ceil(gi(Math.max(ax, bx) + wm)));
        const sj0 = Math.max(j0, Math.floor(gj(Math.max(ay, by) + wm)));
        const sj1 = Math.min(GH - 1, Math.ceil(gj(Math.min(ay, by) - wm)));
        for (let j = sj0; j <= sj1; j++) {
          const row = j * GW;
          const y = wy(j);
          for (let i = si0; i <= si1; i++) {
            const px = wx(i) - ax;
            const py = y - ay;
            const h = clamp01((px * ex + py * ey) / l2);
            const d2 = sq(px - ex * h) + sq(py - ey * h);
            const w = w0 + (w1 - w0) * h;
            if (d2 >= w * w) continue;
            const u = Math.sqrt(d2) / w;
            // Aggressive sharp-spined forged chrome cross-section
            const profile = (1 - ridgeMix) * Math.sqrt(1 - u * u) + ridgeMix * (1 - u);
            const hh = s.z[k] + (s.z[k + 1] - s.z[k]) * h + TUBE * w * profile;
            const c = row + i;
            if (hh > T[c]) T[c] = hh;
          }
        }
      }
      merge(bb, id, SMK);
    };

    // Slim, lethal dark-steel stiletto blade (wider bbox to accommodate wicked side-fangs), fluted grip, diamond pommel
    field(-0.072, -0.98, 0.072, 0.42, 3, bladeH, 0.0015);
    field(-0.022, 0.34, 0.022, 0.73, 3, gripH, 0.002);
    field(-0.05, 0.68, 0.05, 0.86, 3, pommelH, 0.0015);

    // Smoked-obsidian rose window mounted cleanly in front of the stiletto spine
    field(-RR, RC[1] - RR, RR, RC[1] + RR, 2, paneH, 0);
    for (const [r, w, z] of [
      [RR, 0.015, 0.084],
      [0.064, 0.0085, 0.078],
    ]) {
      stampStroke(circleStroke(RC[0], RC[1], r, w, z, 0.46), 1);
    }
    for (let k = 0; k < 8; k++) {
      const a = (k * TAU) / 8;
      const a2 = a + PI / 8;
      stampStroke(
        {
          x: [0.062 * cos(a), RR * cos(a)],
          y: [RC[1] + 0.062 * sin(a), RC[1] + RR * sin(a)],
          w: [0.006, 0.007],
          z: [0.076, 0.08],
          ridge: 0.45,
        },
        1,
      );
      stampStroke(circleStroke(0.118 * cos(a2), RC[1] + 0.118 * sin(a2), 0.032, 0.0055, 0.075, 0.42), 1);
    }
    field(-0.06, RC[1] - 0.06, 0.06, RC[1] + 0.06, 3, bossH, 0.002);

    // Jagged barbed liquid-mercury heart & cybersigil wings
    const strokes: Stroke[] = [];
    for (const s of SPECS) {
      ribbon(s, 1, strokes);
      if (!s.solo) ribbon(s, -1, strokes);
    }
    for (const s of strokes) stampStroke(s, 1);

    for (const [dx, dy, r] of DROPS) {
      for (const m of [1, -1]) {
        field(
          dx * m - r,
          dy - r,
          dx * m + r,
          dy + r,
          1,
          (x, y) => {
            const d2 = sq(x - dx * m) + sq(y - dy);
            return d2 < r * r ? 0.035 + Math.sqrt(r * r - d2) : NONE;
          },
          0.002,
        );
      }
    }

    let HMAX = 0;
    for (let c = 0; c < GN; c++) if (H[c] > HMAX) HMAX = H[c];

    // ---- Pass 2: Step-rejecting normals + chrome-in-chrome reflection + dark obsidian studio
    const d1 = (hm: number, h0: number, hp: number) => {
      if (hm === NONE && hp === NONE) return 0;
      if (hm === NONE) return hp - h0;
      if (hp === NONE) return h0 - hm;
      const dm = h0 - hm;
      const dp = hp - h0;
      const am = Math.abs(dm);
      const ap = Math.abs(dp);
      if (am > 2.8 * ap + 0.0015) return dp;
      if (ap > 2.8 * am + 0.0015) return dm;
      return 0.5 * (dm + dp);
    };
    const NX = new Float64Array(GN);
    const NY = new Float64Array(GN);
    const NZ = new Float64Array(GN);
    for (let j = 0; j < GH; j++) {
      const row = j * GW;
      for (let i = 0; i < GW; i++) {
        const c = row + i;
        if (ID[c] === 0) continue;
        const lim = (v: number) => Math.max(-13, Math.min(13, v / CELL));
        const gx = lim(d1(i > 0 ? H[c - 1] : NONE, H[c], i < GW - 1 ? H[c + 1] : NONE));
        const gy = lim(d1(j < GH - 1 ? H[c + GW] : NONE, H[c], j > 0 ? H[c - GW] : NONE));
        const il = 1 / Math.sqrt(gx * gx + gy * gy + 1);
        NX[c] = -gx * il;
        NY[c] = -gy * il;
        NZ[c] = il;
      }
    }

    const CR = new Float64Array(GN);
    const CG = new Float64Array(GN);
    const CB = new Float64Array(GN);
    const e = [0, 0, 0];

    for (let j = 0; j < GH; j++) {
      const row = j * GW;
      const y = wy(j);
      const pyScreen = j / SS;
      for (let i = 0; i < GW; i++) {
        const c = row + i;
        const x = wx(i);
        const pxScreen = i / SS;
        const id = ID[c];

        if (id === 0) {
          if (passPeel === 'base_tone') {
            const isFloor = y < -0.8;
            CR[c] = isFloor ? 0.045 : 0.03;
            CG[c] = isFloor ? 0.05 : 0.035;
            CB[c] = isFloor ? 0.08 : 0.06;
          } else if (passPeel === 'normals_shadow') {
            const isFloor = y < -0.8;
            CR[c] = isFloor ? 0.45 : 0.48;
            CG[c] = isFloor ? 0.85 : 0.5;
            CB[c] = isFloor ? 0.65 : 0.92;
          } else if (passPeel === 'geometry') {
            const isFloor = y < -0.8;
            const grid = isFloor ? 0.05 * sstep(0.45, 0.5, Math.abs((((x * 4) % 1) + 1) % 1 - 0.5)) : 0;
            CR[c] = 0.06 + grid;
            CG[c] = 0.065 + grid;
            CB[c] = 0.09 + grid * 1.4;
          } else {
            darkCathedralBackground(x, y, pxScreen, pyScreen, ppu, redMul, e);
            CR[c] = e[0];
            CG[c] = e[1];
            CB[c] = e[2];
          }
          continue;
        }

        const nx = NX[c];
        const ny = NY[c];
        const nz = NZ[c];

        let up = 0;
        for (const o of [-4, 4, -4 * GW, 4 * GW]) {
          const q = c + o;
          if (q >= 0 && q < GN && H[q] - H[c] > up) up = H[q] - H[c];
        }
        const ao = 1 - 0.58 * clamp01(up / 0.024);

        if (passPeel === 'base_tone') {
          if (id === 2) {
            CR[c] = 0.14;
            CG[c] = 0.05;
            CB[c] = 0.06;
          } else if (id === 3) {
            CR[c] = 0.34;
            CG[c] = 0.38;
            CB[c] = 0.46;
          } else {
            CR[c] = 0.48;
            CG[c] = 0.54;
            CB[c] = 0.64;
          }
          continue;
        }
        if (passPeel === 'normals_shadow') {
          CR[c] = (nx * 0.5 + 0.5) * (0.45 + 0.55 * ao);
          CG[c] = (ny * 0.5 + 0.5) * (0.45 + 0.55 * ao);
          CB[c] = (nz * 0.5 + 0.5) * (0.45 + 0.55 * ao);
          continue;
        }
        if (passPeel === 'geometry') {
          const ndl = clamp01(nx * -0.45 + ny * 0.55 + nz * 0.7);
          const crease = clamp01((1 - nz) * 1.5);
          const clay = (0.18 + 0.58 * ndl) * ao;
          CR[c] = clay + crease * 0.35;
          CG[c] = clay + crease * 0.38;
          CB[c] = clay * 1.08 + crease * 0.55;
          continue;
        }

        // Mirror reflection ray + self-interreflection across the jagged chrome crest
        let rx = 2 * nz * nx;
        let ry = 2 * nz * ny;
        let rz = 2 * nz * nz - 1;
        let att = 1.0;
        if (rz < 0.9) {
          const rl = Math.sqrt(rx * rx + ry * ry) || 1e-6;
          const sx = rx / rl;
          const sy = ry / rl;
          const dz = rz / rl;
          for (let k = 1; k <= 36; k++) {
            const s = k * CELL * 1.6;
            const qz = H[c] + 0.002 + dz * s;
            if (qz > HMAX) break;
            const qi = Math.floor(gi(x + sx * s) + 0.5);
            const qj = Math.floor(gj(y + sy * s) + 0.5);
            if (qi < 0 || qj < 0 || qi >= GW || qj >= GH) break;
            const q = qj * GW + qi;
            if (H[q] > qz) {
              const dn = rx * NX[q] + ry * NY[q] + rz * NZ[q];
              rx -= 2 * dn * NX[q];
              ry -= 2 * dn * NY[q];
              rz -= 2 * dn * NZ[q];
              att = ID[q] === 2 ? 0.25 : 0.76;
              break;
            }
          }
        }

        darkChromeEnv(rx, ry, rz, expoMul, redMul, sparkMul, e);

        const fr = 1 - nz;
        const f5 = sq(sq(fr)) * fr;

        if (id === 2) {
          // Dark smoked-obsidian rose glass: pitch-black core, subtle blood-crimson ember, sharp Fresnel glass glint
          const dr = Math.sqrt(sq(x - RC[0]) + sq(y - RC[1])) / RR;
          const ember = (0.095 * exp(-dr * dr * 3.0) + 0.015) * redMul;
          const F = (0.045 + 0.955 * f5) * att * ao;
          CR[c] = e[0] * F + ember * RED[0];
          CG[c] = e[1] * F + ember * RED[1] * 0.4;
          CB[c] = e[2] * F + ember * RED[2] * 0.4;
        } else if (id === 3) {
          // Stealth forged dark-obsidian stiletto steel: razor hairline platinum bevel + dark gunmetal body
          const F = (0.58 + 0.42 * f5) * att * ao;
          const bevelSplit = x < -0.003 ? 0.92 : x > 0.003 ? 0.34 : 0.65;
          // Crisp razor metallic edge highlight along the stiletto's outer cutting edge
          const edgeGleam = 0.46 * f5 * ao;
          CR[c] = e[0] * F * 0.9 * bevelSplit + edgeGleam * 0.85;
          CG[c] = e[1] * F * 0.94 * bevelSplit + edgeGleam * 0.92;
          CB[c] = e[2] * F * 1.05 * bevelSplit + edgeGleam * 1.08;
        } else {
          // True dark black-mercury chrome: dark mirror interior + razor-bright Fresnel rim & specular spine!
          const F = (0.72 + 0.28 * f5) * att * ao;
          const rimGleam = 0.28 * f5 * ao;
          CR[c] = e[0] * F * 0.92 + rimGleam * 0.85;
          CG[c] = e[1] * F * 0.96 + rimGleam * 0.92;
          CB[c] = e[2] * F * 1.05 + rimGleam * 1.08;
        }
      }
    }

    // ---- Pass 3: 4x4 downsample + dark wet mirror reflection + sparkly chrome glints
    const N = width * height;
    const R = new Float64Array(N);
    const G = new Float64Array(N);
    const B = new Float64Array(N);
    const FG = new Float64Array(N);
    const SS2 = SS * SS;
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let fg = 0;
        for (let sy = 0; sy < SS; sy++) {
          const row = (py * SS + sy) * GW + px * SS;
          for (let sx = 0; sx < SS; sx++) {
            const c = row + sx;
            r += CR[c];
            g += CG[c];
            b += CB[c];
            if (ID[c] > 0) fg += 1;
          }
        }
        const k = py * width + px;
        R[k] = r / SS2;
        G[k] = g / SS2;
        B[k] = b / SS2;
        FG[k] = fg / SS2;
      }
    }

    if (passPeel === 'print') {
      // Wet obsidian mirror reflection of the dark-chrome crest on the floor
      const floorPy = Math.round(Y0 - -0.8 * ppu);
      for (let py = Math.max(0, floorPy); py < height; py++) {
        const dy = py - floorPy;
        const srcPy = Math.round(floorPy - dy * 1.35);
        if (srcPy < 0 || srcPy >= height) continue;
        const fade = 0.34 * exp(-dy / (height * 0.14));
        for (let px = 0; px < width; px++) {
          const k = py * width + px;
          if (FG[k] > 0.5) continue;
          const sk = srcPy * width + px;
          if (FG[sk] <= 0.05) continue;
          const refAmt = fade * FG[sk];
          R[k] += R[sk] * refAmt * 0.9;
          G[k] += G[sk] * refAmt * 0.95;
          B[k] += B[sk] * refAmt * 1.1;
        }
      }

      // Crisp specular bloom on blinding chrome highlights
      const lum = (k: number) => 0.299 * R[k] + 0.587 * G[k] + 0.114 * B[k];
      const rad = 8;
      const wts: number[] = [];
      for (let o = -rad; o <= rad; o++) wts.push(exp(-sq(o / 3.8)));
      const wsum = wts.reduce((a, b) => a + b, 0);
      const blooms = [R, G, B].map((P) => {
        const S = new Float64Array(N);
        const U = new Float64Array(N);
        for (let k = 0; k < N; k++) {
          const L = lum(k);
          S[k] = L > 0.85 ? (P[k] * (L - 0.85)) / L : 0;
        }
        for (let y = 0; y < height; y++) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            let a = 0;
            for (let o = -rad; o <= rad; o++) a += wts[o + rad] * S[row + Math.min(width - 1, Math.max(0, x + o))];
            U[row + x] = a / wsum;
          }
        }
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            let a = 0;
            for (let o = -rad; o <= rad; o++) a += wts[o + rad] * U[Math.min(height - 1, Math.max(0, y + o)) * width + x];
            S[y * width + x] = a / wsum;
          }
        }
        return S;
      });

      // Signature sparkly chrome caustics: 7 well-spaced razor diamond flares (varied hero + micro glints)
      const cand: number[] = [];
      for (let y = 8; y < height - 8; y++) {
        for (let x = 8; x < width - 8; x++) {
          const k = y * width + x;
          if (FG[k] < 0.35) continue;
          const L = lum(k);
          if (L < 0.95) continue;
          let peak = true;
          for (let oy = -4; oy <= 4 && peak; oy++) {
            for (let ox = -4; ox <= 4; ox++) {
              if (lum(k + oy * width + ox) > L) {
                peak = false;
                break;
              }
            }
          }
          if (peak) cand.push(k);
        }
      }
      cand.sort((a, b) => lum(b) - lum(a) || a - b);
      const minSep2 = sq(Math.min(width, height) * 0.14);
      const stars: [number, number, number][] = [];
      for (const k of cand) {
        const x = k % width;
        const y = (k - x) / width;
        if (stars.length < 7 && stars.every((s) => sq(s[0] - x) + sq(s[1] - y) > minSep2)) {
          stars.push([x, y, Math.min(1, (lum(k) - 0.95) / 1.6)]);
        }
      }

      for (let k = 0; k < N; k++) {
        R[k] += 0.65 * blooms[0][k];
        G[k] += 0.65 * blooms[1][k];
        B[k] += 0.72 * blooms[2][k];
      }

      const scalePx = Math.min(width, height) / 360;
      stars.forEach(([sx, sy, s], idx) => {
        // First 3 sparkles are dramatic long razor chrome flares; remaining 4 are crisp pinpoint diamond glints
        const heroScale = idx < 3 ? 1.35 : 0.78;
        const Ln = Math.round((10 + 14 * s) * heroScale * scalePx);
        for (let y = Math.max(0, sy - Ln); y <= Math.min(height - 1, sy + Ln); y++) {
          for (let x = Math.max(0, sx - Ln); x <= Math.min(width - 1, sx + Ln); x++) {
            const dx = Math.abs(x - sx);
            const dy = Math.abs(y - sy);
            const r2 = dx * dx + dy * dy;
            // Blinding diamond core + razor 4-point cross + subtle diagonal X-glint
            const core = 1.15 * exp(-r2 / (2.6 * scalePx * scalePx));
            const cross =
              exp(-dy / (0.85 * scalePx)) * clamp01(1 - dx / Ln) +
              exp(-dx / (0.85 * scalePx)) * clamp01(1 - dy / Ln);
            const diag = 0.28 * exp(-Math.abs(dx - dy) / (0.75 * scalePx)) * clamp01(1 - (dx + dy) / (Ln * 0.85));
            const v = (0.52 + 0.68 * s) * (core + cross + diag);
            const k = y * width + x;
            R[k] += v;
            G[k] += v * 1.02;
            B[k] += v * 1.1;
          }
        }
      });
    }

    // Filmic shoulder tone map preserving deep black chrome & blinding icy sparkles (ZERO random noise!)
    const rgba = new Uint8Array(N * 4);
    const shoulder = (v: number) => {
      if (passPeel !== 'print') return clamp01(v);
      const x = Math.max(0, v);
      return x < 0.78 ? x : 0.78 + 0.22 * (1 - exp(-(x - 0.78) * 4.2));
    };
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const k = py * width + px;
        const x = (px + 0.5 - width / 2) / ppu;
        const y = (height / 2 - py - 0.5) / ppu;
        const vig = passPeel === 'print' ? 1 - 0.24 * sq(x / 1.4) - 0.2 * sq(y / 1.15) : 1;
        rgba[k * 4] = Math.round(clamp01(shoulder(R[k] * vig)) * 255);
        rgba[k * 4 + 1] = Math.round(clamp01(shoulder(G[k] * vig)) * 255);
        rgba[k * 4 + 2] = Math.round(clamp01(shoulder(B[k] * vig)) * 255);
        rgba[k * 4 + 3] = 255;
      }
    }

    if (opts.hud === false || passPeel !== 'print') return rgba;

    const put = (x: number, y: number, r: number, g: number, b: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const o = (y * width + x) * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
    };
    const m = Math.max(6, Math.round(Math.min(width, height) * 0.02));
    const len = Math.max(8, Math.round(Math.min(width, height) * 0.032));
    for (let i = 0; i < len; i++) {
      for (const [cx, cy, sx, sy] of [
        [m, m, 1, 1],
        [width - 1 - m, m, -1, 1],
        [m, height - 1 - m, 1, -1],
        [width - 1 - m, height - 1 - m, -1, -1],
      ]) {
        put(cx + sx * i, cy, 214, 54, 31);
        put(cx, cy + sy * i, 214, 54, 31);
      }
    }
    return rgba;
  },
};
