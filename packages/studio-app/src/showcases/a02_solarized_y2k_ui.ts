// A02 Solarized Y2K Media UI — "Icosa Heart FM" (v14 Biomorphic Y2K Overhaul):
// An inventive, asymmetrical sculpted translucent Bondi-blue polycarbonate & brushed-chrome Y2K audio sculpture
// floating in a velvety midnight-navy studio above a dark wet mirror floor. Smooth-min fused biomorphic shell reveals
// subtle internal silver chassis ribs, micro-PCB traces, and recessed titanium screw bosses beneath glossy acrylic.
// Centerpiece: a circular machined-chrome ocular chamber housing a 2x2 supersampled ray-cast prismatic glass
// icosahedron, glowing inner crystal heart, solarized crescent halftone disc, and a frame-breaking 3D shaded metallic
// 2:3 torus-knot ribbon that sweeps proud over the chrome bezel lip.
// Nested chronograph-style optical disc sub-dial (upper-left), tactile circular 4-way jog-wheel + glowing lime PLAY
// orb (lower-left), compact glowing EQ bridge (mid-left waist), and sweeping aero-visor wing enclosing crisp backlit
// dot-matrix Y2K LCD glass displays (right).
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
  evalVectorTextSdf,
  measureVectorTextWidth,
  type VectorTextOptions,
} from '@sakugra/contracts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type RGB = readonly [number, number, number];
type V3 = [number, number, number];
type SDF = (rx: number, ry: number) => number;

const hex = (h: string): RGB => [
  parseInt(h.slice(0, 2), 16) / 255,
  parseInt(h.slice(2, 4), 16) / 255,
  parseInt(h.slice(4, 6), 16) / 255,
];

// Canonical A02 Solarized Y2K palette ('07182b', '0f3c6e', '1d82b8', '7be858', 'f8ff9c') + midnight studio & aqua-ice
const VOID = hex('040c17');
const NAVY = hex('07182b');
const DEEP = hex('0f3c6e');
const BONDI = hex('1d82b8');
const AQUA = hex('3ec2ec');
const ICE = hex('bef3fd');
const LIME = hex('7be858');
const CREAM = hex('f8ff9c');
const WHITE: RGB = [1, 1, 1];
const LCD_BG = hex('061e24');
const CHROME_BASE = hex('708ea6');

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sq = (v: number): number => v * v;
const sstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mixc = (a: RGB, b: RGB, t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const len2 = (x: number, y: number): number => Math.sqrt(x * x + y * y);
const wrap = (a: number): number => ((a % TAU) + TAU) % TAU;
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (v: V3): V3 => {
  const l = Math.sqrt(dot3(v, v)) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const refl3 = (d: V3, n: V3): V3 => {
  const k = 2 * dot3(d, n);
  return [d[0] - k * n[0], d[1] - k * n[1], d[2] - k * n[2]];
};
const pow32 = (v: number): number => {
  let r = v;
  for (let i = 0; i < 5; i++) r *= r;
  return r;
};
const pow128 = (v: number): number => {
  let r = v;
  for (let i = 0; i < 7; i++) r *= r;
  return r;
};

// Polynomial smooth minimum for organic liquid-plastic Y2K hardware fillets
function smin(a: number, b: number, k: number): number {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

// 2D SDF primitives in reference coordinates (320x240)
const sdCircle = (x: number, y: number, cx: number, cy: number, r: number): number => len2(x - cx, y - cy) - r;

function sdRBox(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return len2(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay || 1e-12));
  return len2(pax - bax * h, pay - bay * h);
}

// Convex polyhedron builder
type Solid = {
  v: V3[];
  e: [number, number][];
  f: { n: V3; d: number; verts: [number, number, number] }[];
};

const rotYX = (v: V3, a: number, b: number): V3 => {
  const x = v[0] * cos(a) + v[2] * sin(a);
  const z = -v[0] * sin(a) + v[2] * cos(a);
  return [x, v[1] * cos(b) - z * sin(b), v[1] * sin(b) + z * cos(b)];
};

function buildIcosa(s: number, a: number, b: number): Solid {
  const P = (1 + Math.sqrt(5)) / 2;
  const raw: V3[] = [];
  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      raw.push([0, s1, s2 * P], [s1, s2 * P, 0], [s2 * P, 0, s1]);
    }
  }
  const adj = (i: number, j: number): boolean => {
    const dx = raw[i][0] - raw[j][0];
    const dy = raw[i][1] - raw[j][1];
    const dz = raw[i][2] - raw[j][2];
    return Math.abs(dx * dx + dy * dy + dz * dz - 4) < 1e-6;
  };
  const k = s / Math.sqrt(1 + P * P);
  const v = raw.map((p) => rotYX([p[0] * k, p[1] * k, p[2] * k], a, b));
  const e: [number, number][] = [];
  const f: { n: V3; d: number; verts: [number, number, number] }[] = [];
  for (let i = 0; i < 12; i++) {
    for (let j = i + 1; j < 12; j++) {
      if (!adj(i, j)) continue;
      e.push([i, j]);
      for (let m = j + 1; m < 12; m++) {
        if (adj(i, m) && adj(j, m)) {
          const n = norm3([v[i][0] + v[j][0] + v[m][0], v[i][1] + v[j][1] + v[m][1], v[i][2] + v[j][2] + v[m][2]]);
          f.push({ n, d: dot3(n, v[i]), verts: [i, j, m] });
        }
      }
    }
  }
  if (e.length !== 30 || f.length !== 20) throw new Error('icosahedron topology');
  return { v, e, f };
}

function distPtSeg3(p: V3, a: V3, b: V3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const apz = p[2] - a[2];
  const t = clamp01((apx * abx + apy * aby + apz * abz) / (abx * abx + aby * aby + abz * abz || 1e-12));
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Key studio lighting for 2.5D aqua-glass domes (screen space: +X right, +Y down, +Z out of screen)
const LX = -0.44;
const LY = -0.62;
const LZ = 0.65;
const HL = Math.sqrt(LX * LX + LY * LY + (LZ + 1) * (LZ + 1));
const HX = LX / HL;
const HY = LY / HL;
const HZ = (LZ + 1) / HL;

// Studio environment for glossy glass & chrome reflections (3D world space: +X right, +Y up, +Z into screen)
const LIT3: V3 = norm3([-0.46, 0.78, -0.42]);
function studioEnv(r: V3, limeBoost: number): [number, number, number] {
  const y = r[1];
  let c = y > 0 ? mixc(BONDI, NAVY, clamp01(y * 2.05)) : mixc(DEEP, LIME, clamp01(-y * 1.9) * (0.5 + 0.24 * limeBoost));
  const hz = exp(-y * y * 240);
  c = mixc(c, CREAM, hz * 0.88);
  const sb1 = r[0] * -0.52 + r[1] * 0.68 + r[2] * -0.51;
  if (sb1 > 0.58) {
    const t = sstep(0.58, 0.72, sb1);
    c = [c[0] + (1.38 - c[0]) * t, c[1] + (1.45 - c[1]) * t, c[2] + (1.52 - c[2]) * t];
  }
  const sb2 = r[0] * 0.76 + r[1] * 0.34 + r[2] * -0.55;
  if (sb2 > 0.68) {
    const t = sstep(0.68, 0.82, sb2) * 0.68;
    c = [c[0] + ICE[0] * t, c[1] + ICE[1] * t, c[2] + ICE[2] * t];
  }
  return c;
}

// 7-segment bitmasks for dot-matrix backlit LCD numerals
const SEG7: Record<string, number> = {
  '0': 0b0111111,
  '1': 0b0000110,
  '2': 0b1011011,
  '3': 0b1001111,
  '4': 0b1100110,
  '5': 0b1101101,
  '6': 0b1111101,
  '7': 0b0000111,
  '8': 0b1111111,
  '9': 0b1101111,
};

function sd7SegDigit(px: number, py: number, x0: number, y0: number, w: number, h: number, mask: number): number {
  const pad = w * 0.14;
  const midY = y0 + h * 0.5;
  const segs: readonly [number, number, number, number][] = [
    [x0 + pad, y0, x0 + w - pad, y0],
    [x0 + w, y0 + pad, x0 + w, midY - pad],
    [x0 + w, midY + pad, x0 + w, y0 + h - pad],
    [x0 + pad, y0 + h, x0 + w - pad, y0 + h],
    [x0, midY + pad, x0, y0 + h - pad],
    [x0, y0 + pad, x0, midY - pad],
    [x0 + pad, midY, x0 + w - pad, midY],
  ];
  let best = 1e4;
  for (let b = 0; b < 7; b++) {
    if ((mask & (1 << b)) === 0) continue;
    const s = segs[b];
    const d = sdSegment(px, py, s[0], s[1], s[2], s[3]);
    if (d < best) best = d;
  }
  return best;
}

// 3x5 crisp dot-matrix LCD glyphs for authentic tactile Y2K backlit screen charm (inside hi-res smooth acrylic!)
const DOT_GLYPHS: Record<string, string> = {
  A: '010101111101101',
  B: '110101110101110',
  C: '011100100100011',
  D: '110101101101110',
  E: '111100110100111',
  F: '111100110100100',
  G: '011100101101011',
  H: '101101111101101',
  I: '111010010010111',
  K: '101101110101101',
  L: '100100100100111',
  M: '101111111101101',
  N: '110101101101101',
  O: '010101101101010',
  P: '110101110100100',
  R: '110101110101101',
  S: '011100010001110',
  T: '111010010010010',
  U: '101101101101111',
  V: '101101101101010',
  W: '101101111111101',
  X: '101101010101101',
  Y: '101101010010010',
  Z: '111001010100111',
  '0': '111101101101111',
  '1': '010110010010111',
  '2': '110001010100111',
  '3': '110001010001110',
  '4': '101101111001001',
  '5': '111100110001110',
  '6': '011100111101111',
  '7': '111001010010010',
  '8': '111101111101111',
  '9': '111101111001110',
  ':': '000010000010000',
  '.': '000000000000010',
  '-': '000000111000000',
  '>': '100010001010100',
  '/': '001001010100100',
  ' ': '000000000000000',
};

export const SHOWCASE = {
  code: 'A02',
  id: 'solarized_y2k_ui',
  title: 'Solarized Y2K Media UI',
  subject:
    'Icosa Heart FM — an asymmetrical biomorphic translucent Bondi-blue and brushed-chrome Y2K audio sculpture revealing internal PCB traces, circular ocular hologram chamber with prismatic ray-cast glass icosahedron and frame-breaking 2:3 torus-knot ribbon, nested chronograph optical disc sub-dial, circular jog-wheel transport orb, and backlit dot-matrix LCD visor',
  render(width = 320, height = 240, opts: ShowcaseRenderOptions = {}): Uint8Array {
    const view = showcaseView(width, height, opts, 320, 240);
    const invS = 1 / view.s;
    const passPeel = opts.passPeel ?? 'print';
    const subBass = clamp01(opts.audioEnergy?.subBass ?? 0);
    const bodyEnergy = clamp01(opts.audioEnergy?.body ?? 0);
    const transient = clamp01(opts.audioEnergy?.transient ?? 0);

    const N = width * height;
    const fb = new Float32Array(N * 3);
    const baseR = new Float32Array(N);
    const baseG = new Float32Array(N);
    const baseB = new Float32Array(N);
    const normX = new Float32Array(N);
    const normY = new Float32Array(N);
    const normZ = new Float32Array(N);
    const cavAO = new Float32Array(N).fill(1);
    const geomWire = new Float32Array(N);
    const fgMask = new Float32Array(N);
    const lcdMask = new Uint8Array(N);

    const toRx = (px: number): number => view.ox + (px + 0.5) * view.s;
    const toRy = (py: number): number => view.oy + (py + 0.5) * view.s;
    const toPx = (rx: number): number => (rx - view.ox) * invS - 0.5;
    const toPy = (ry: number): number => (ry - view.oy) * invS - 0.5;
    const covRef = (dRef: number): number => clamp01(0.5 - dRef * invS);

    const blendFb = (x: number, y: number, c: RGB, a: number): void => {
      if (a <= 0 || x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 3;
      const k = a > 1 ? 1 : a;
      fb[i] += (c[0] - fb[i]) * k;
      fb[i + 1] += (c[1] - fb[i + 1]) * k;
      fb[i + 2] += (c[2] - fb[i + 2]) * k;
    };
    const addFb = (x: number, y: number, c: RGB, a: number): void => {
      if (a <= 0 || x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 3;
      fb[i] += c[0] * a;
      fb[i + 1] += c[1] * a;
      fb[i + 2] += c[2] * a;
    };
    const setGbuf = (
      x: number,
      y: number,
      br: number,
      bg: number,
      bb: number,
      nx: number,
      ny: number,
      nz: number,
      ao: number,
      cov: number,
      fg = 1,
      wire = 0,
    ): void => {
      if (cov <= 0 || x < 0 || y < 0 || x >= width || y >= height) return;
      const idx = y * width + x;
      const k = cov > 1 ? 1 : cov;
      baseR[idx] += (br - baseR[idx]) * k;
      baseG[idx] += (bg - baseG[idx]) * k;
      baseB[idx] += (bb - baseB[idx]) * k;
      const nyUp = -ny;
      const tx = normX[idx] + (nx - normX[idx]) * k;
      const ty = normY[idx] + (nyUp - normY[idx]) * k;
      const tz = normZ[idx] + (nz - normZ[idx]) * k;
      const l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      normX[idx] = tx / l;
      normY[idx] = ty / l;
      normZ[idx] = tz / l;
      cavAO[idx] += (ao - cavAO[idx]) * k;
      if (fg > 0) fgMask[idx] = Math.min(1, Math.max(fgMask[idx], k * fg));
      if (wire > geomWire[idx]) geomWire[idx] = wire;
    };

    const paintRef = (
      rx0: number,
      ry0: number,
      rx1: number,
      ry1: number,
      fn: (px: number, py: number, rx: number, ry: number) => void,
    ): void => {
      const x0 = Math.max(0, Math.floor(toPx(rx0) - 1));
      const x1 = Math.min(width - 1, Math.ceil(toPx(rx1) + 1));
      const y0 = Math.max(0, Math.floor(toPy(ry0) - 1));
      const y1 = Math.min(height - 1, Math.ceil(toPy(ry1) + 1));
      for (let py = y0; py <= y1; py++) {
        const ry = toRy(py);
        for (let px = x0; px <= x1; px++) {
          fn(px, py, toRx(px), ry);
        }
      }
    };

    const domeNormal = (f: SDF, rx: number, ry: number, bevel: number) => {
      const eps = Math.max(0.18, view.s * 0.45);
      const d = f(rx, ry);
      const gx = f(rx + eps, ry) - f(rx - eps, ry);
      const gy = f(rx, ry + eps) - f(rx, ry - eps);
      const gl = len2(gx, gy) || 1;
      const s = 1 - clamp01(-d / bevel);
      const sl = s * s * 0.35 + s * 0.65;
      return {
        d,
        nx: (gx / gl) * sl,
        ny: (gy / gl) * sl,
        nz: Math.sqrt(Math.max(0, 1 - sl * sl)),
        s,
      };
    };

    const drawAquaGlass = (
      rx0: number,
      ry0: number,
      rx1: number,
      ry1: number,
      f: SDF,
      tint: RGB,
      alpha: number,
      bevel: number,
      caustic: RGB = LIME,
      glare = 1.0,
      writeFg = 1,
    ): void => {
      const inset = Math.max(1.3, bevel * 0.28);
      const gTop = ry0 + (ry1 - ry0) * 0.055;
      const gBot = ry0 + (ry1 - ry0) * 0.42;
      paintRef(rx0 - 2, ry0 - 2, rx1 + 2, ry1 + 2, (px, py, rx, ry) => {
        const n = domeNormal(f, rx, ry, bevel);
        const c = covRef(n.d);
        if (c <= 0) return;
        const rimWire = covRef(Math.abs(n.d + 0.5) - 0.45) * 0.52;
        const ao = 1 - 0.28 * n.s * n.s;
        setGbuf(px, py, tint[0], tint[1], tint[2], n.nx, n.ny, n.nz, ao, c, writeFg, rimWire);
        if (passPeel !== 'print') return;
        const diff = Math.max(0, n.nx * LX + n.ny * LY + n.nz * LZ);
        const fres = n.s * n.s;
        const bodyCol = mixc(tint, ICE, 0.24 * diff + 0.18 * fres);
        blendFb(px, py, bodyCol, (alpha + (1 - alpha) * n.s * 0.88) * c);
        if (n.d > -1.05) {
          blendFb(px, py, NAVY, 0.56 * covRef(Math.abs(n.d + 0.35) - 0.55) * c);
        }
        if (ry > gTop && ry < gBot && n.d < -inset) {
          const gFade = 1 - (ry - gTop) / (gBot - gTop);
          const gCov = covRef(n.d + inset);
          addFb(px, py, WHITE, glare * 0.36 * gFade * gFade * gCov);
        }
        const sp = pow32(Math.max(0, n.nx * HX + n.ny * HY + n.nz * HZ));
        addFb(px, py, WHITE, sp * 0.95 * c);
        if (n.ny > 0) {
          addFb(px, py, caustic, n.ny * n.s * (0.52 + 0.18 * subBass) * c);
        }
      });
    };

    const drawJewelSphere = (cx: number, cy: number, r: number, base: RGB, caustic: RGB = CREAM, glare = 0.85): void => {
      drawAquaGlass(
        cx - r,
        cy - r,
        cx + r,
        cy + r,
        (rx, ry) => sdCircle(rx, ry, cx, cy, r),
        base,
        0.88,
        r,
        caustic,
        glare,
      );
    };

    const drawInsetBay = (
      rx0: number,
      ry0: number,
      rx1: number,
      ry1: number,
      r: number,
      fillCol: RGB,
      isLcd = false,
    ): void => {
      const cx = (rx0 + rx1) * 0.5;
      const cy = (ry0 + ry1) * 0.5;
      const hw = (rx1 - rx0) * 0.5;
      const hh = (ry1 - ry0) * 0.5;
      paintRef(rx0 - 1.5, ry0 - 1.5, rx1 + 1.5, ry1 + 1.5, (px, py, rx, ry) => {
        const d = sdRBox(rx, ry, cx, cy, hw, hh, r);
        const c = covRef(d);
        if (c <= 0) return;
        const rim = clamp01(1 - -d / 2.2);
        const edgeWire = covRef(Math.abs(d + 0.4) - 0.35) * 0.38;
        setGbuf(px, py, fillCol[0], fillCol[1], fillCol[2], 0, 0, 1, 1 - 0.45 * rim, c, 1, edgeWire);
        if (isLcd && c > 0.5) lcdMask[py * width + px] = 1;
        if (passPeel !== 'print') return;
        blendFb(px, py, fillCol, 0.96 * c);
        if (d > -1.8) {
          const topLip = ry < cy;
          blendFb(px, py, topLip ? VOID : BONDI, (topLip ? 0.72 : 0.45) * rim * c);
        }
      });
    };

    // Resolution-independent smooth vector typography (for machined chassis engravings & HUD)
    const drawTextRef = (
      str: string,
      rx0: number,
      ry0: number,
      capHRef: number,
      col: RGB,
      alpha = 1,
      optsTxt: { weight?: number; tracking?: number; glow?: number; shadow?: boolean; align?: 'left' | 'center' | 'right' } = {},
    ): void => {
      if (passPeel !== 'print') return;
      const capPx = capHRef * invS;
      const vOpts: VectorTextOptions = {
        capHeightPx: capPx,
        weightFrac: optsTxt.weight ?? 0.165,
        trackingFrac: optsTxt.tracking ?? 0.2,
      };
      const wPx = measureVectorTextWidth(str, vOpts);
      let x0Px = toPx(rx0);
      if (optsTxt.align === 'center') x0Px -= wPx * 0.5;
      else if (optsTxt.align === 'right') x0Px -= wPx;
      const y0Px = toPy(ry0);
      const pad = Math.ceil(capPx * 0.5 + 4);
      const bx0 = Math.max(0, Math.floor(x0Px - pad));
      const by0 = Math.max(0, Math.floor(y0Px - pad));
      const bx1 = Math.min(width - 1, Math.ceil(x0Px + wPx + pad));
      const by1 = Math.min(height - 1, Math.ceil(y0Px + capPx * 1.2 + pad));
      const glowAmt = optsTxt.glow ?? 0;

      for (let py = by0; py <= by1; py++) {
        for (let px = bx0; px <= bx1; px++) {
          if (optsTxt.shadow) {
            const ds = evalVectorTextSdf(px + 0.5 - 0.65 * invS, py + 0.5 - 0.65 * invS, x0Px, y0Px, str, vOpts);
            if (ds < 1.2) {
              const sc = (1 - sstep(-0.6, 0.6, ds)) * 0.68 * alpha;
              blendFb(px, py, VOID, sc);
            }
          }
          const d = evalVectorTextSdf(px + 0.5, py + 0.5, x0Px, y0Px, str, vOpts);
          if (d < 1.2) {
            const fc = (1 - sstep(-0.65, 0.65, d)) * alpha;
            if (fc > 0.005) blendFb(px, py, col, fc);
          }
          if (glowAmt > 0 && d > -0.5 && d < capPx * 0.75) {
            addFb(px, py, col, glowAmt * exp(-Math.max(0, d) / (capPx * 0.28)) * 0.22 * alpha);
          }
        }
      }
    };

    // Tactile Y2K Dot-Matrix LCD Text: crisp backlit rounded micro-cells inside smooth hi-res LCD glass!
    const drawDotMatrixText = (
      str: string,
      rx0: number,
      ry0: number,
      cellRef: number,
      col: RGB,
      alpha = 1,
      glow = 0.25,
    ): void => {
      if (passPeel !== 'print') return;
      const upper = str.toUpperCase();
      const halfCell = cellRef * 0.4;
      for (let ci = 0; ci < upper.length; ci++) {
        const g = DOT_GLYPHS[upper[ci]] ?? DOT_GLYPHS[' '];
        const gx0 = rx0 + ci * 4 * cellRef;
        for (let bit = 0; bit < 15; bit++) {
          if (g[bit] !== '1') continue;
          const cx = gx0 + (bit % 3 + 0.5) * cellRef;
          const cy = ry0 + (Math.floor(bit / 3) + 0.5) * cellRef;
          paintRef(cx - cellRef * 1.1, cy - cellRef * 1.1, cx + cellRef * 1.1, cy + cellRef * 1.1, (px, py, rx, ry) => {
            const d = sdRBox(rx, ry, cx, cy, halfCell, halfCell, halfCell * 0.35);
            const c = covRef(d);
            if (c > 0) blendFb(px, py, col, alpha * c);
            if (glow > 0 && d > 0 && d < cellRef * 1.2) {
              addFb(px, py, col, glow * exp(-d / (cellRef * 0.55)) * 0.16 * alpha);
            }
          });
        }
      }
    };

    const rng = new Xoshiro128(0xa02_2027);

    // =========================================================================
    // PASS 1: Midnight-Navy Studio Void + Restrained Obsidian Perspective Floor
    // =========================================================================
    const FLOOR_Y = 204;
    for (let py = 0; py < height; py++) {
      const ry = toRy(py);
      const isFloor = ry >= FLOOR_Y;
      for (let px = 0; px < width; px++) {
        const rx = toRx(px);
        const idx = py * width + px;
        if (!isFloor) {
          const dx = (rx - 154) / 148;
          const dy = (ry - 108) / 106;
          const aura = exp(-(dx * dx + dy * dy) * 1.15);
          const bg = mixc(VOID, NAVY, 0.44 * aura);
          baseR[idx] = bg[0];
          baseG[idx] = bg[1];
          baseB[idx] = bg[2];
          normX[idx] = 0;
          normY[idx] = 0;
          normZ[idx] = 1;
          cavAO[idx] = 1;
          if (passPeel === 'print') {
            const studioGlow = exp(-(dx * dx * 1.65 + dy * dy * 1.85)) * 0.085;
            fb[idx * 3] = bg[0] + BONDI[0] * studioGlow;
            fb[idx * 3 + 1] = bg[1] + BONDI[1] * studioGlow;
            fb[idx * 3 + 2] = bg[2] + BONDI[2] * studioGlow;
          }
        } else {
          const depth = ry - FLOOR_Y;
          const persp = 1 / (depth + 10);
          const wx = (rx - 156) * persp * 1.65;
          const wz = persp * 115;
          const gx = Math.abs(wx - Math.floor(wx + 0.5)) / (persp * 1.65);
          const gz = Math.abs(wz - Math.floor(wz + 0.5)) / (persp * persp * 115);
          const gridLine = Math.max(covRef(gx - 0.35), covRef(gz - 0.45)) * sstep(0, 12, depth) * exp(-depth * 0.026);
          const horizonLine = exp(-sq((depth - 0.6) / 0.85)) * exp(-sq((rx - 158) / 172));
          const floorBase = mixc(VOID, NAVY, 0.32 * exp(-depth * 0.03));

          baseR[idx] = floorBase[0];
          baseG[idx] = floorBase[1];
          baseB[idx] = floorBase[2];
          normX[idx] = 0;
          normY[idx] = 0.92;
          normZ[idx] = 0.39;
          cavAO[idx] = 1;
          geomWire[idx] = gridLine * 0.45 + horizonLine * 0.4;

          if (passPeel === 'print') {
            const gCol = mixc(BONDI, LIME, 0.38);
            const gAmp = gridLine * 0.17 * exp(-sq((rx - 158) / 165));
            fb[idx * 3] = floorBase[0] + gCol[0] * gAmp + BONDI[0] * horizonLine * 0.16;
            fb[idx * 3 + 1] = floorBase[1] + gCol[1] * gAmp + BONDI[1] * horizonLine * 0.16;
            fb[idx * 3 + 2] = floorBase[2] + gCol[2] * gAmp + BONDI[2] * horizonLine * 0.16;
          }
        }
      }
    }

    // =========================================================================
    // PASS 2: Unified Biomorphic Translucent Bondi-Polycarbonate Sculpture
    //         (Smooth-min fused lobes + visible internal aluminum ribs & PCB traces!)
    // =========================================================================
    const CX3 = 132;
    const CY3 = 106;
    const R_CHAMBER = 51.5;

    const MD_CX = 57;
    const MD_CY = 65;
    const MD_R = 18.5;

    const JOG_CX = 64;
    const JOG_CY = 154;
    const JOG_R = 17.5;

    // Unified organic Y2K injection-molded translucent shell SDF (clean waist bridge + smooth chin junction!)
    const shellSdf: SDF = (rx, ry) => {
      const dMain = sdCircle(rx, ry, CX3, CY3, 64.5);
      const dDiscLobe = sdCircle(rx, ry, MD_CX, MD_CY, 30.5);
      const dJogLobe = sdCircle(rx, ry, JOG_CX, JOG_CY, 26.5);
      // Smooth sculpted waist bridge enclosing the mid-left 400RPM micro-EQ cleanly
      const dWaist = sdRBox(rx, ry, 58, 111.5, 22.5, 19.5, 12);
      // Slight aerodynamic taper on right aero-visor wing
      const wingTaper = clamp01((rx - 185) / 110) * 5.0;
      const dWing = sdRBox(rx, ry, 238, 114, 54, 52 - wingTaper, 20);
      // Curved structural chin bridging jog-wheel beneath main circular lens to right visor (zero pinched gap)
      const dChin = sdRBox(rx, ry, 152, 175, 76, 13.5, 13.5);
      let d = smin(dMain, dDiscLobe, 12);
      d = smin(d, dJogLobe, 11);
      d = smin(d, dWaist, 9);
      d = smin(d, dWing, 14);
      d = smin(d, dChin, 14);
      return d;
    };

    // Internal smoked-polycarbonate chassis ribs & subtle translucent PCB circuit traces (pure Bondi-iMac Y2K magic!)
    const internalTraces: readonly [number, number, number, number][] = [
      // Left waist PCB bus connecting optical disc sub-dial to jog wheel & main chamber
      [44, 96, 44, 128],
      [44, 128, 52, 136],
      [50, 94, 50, 124],
      [50, 124, 62, 132],
      [62, 132, 78, 132],
      [74, 86, 86, 98],
      // Right wing internal bus under translucent shell
      [188, 72, 202, 72],
      [194, 66, 268, 66],
      [268, 66, 282, 80],
      [284, 92, 284, 146],
      [284, 146, 272, 160],
      [192, 166, 264, 166],
      // Chin internal rib traces
      [96, 180, 118, 180],
      [182, 180, 212, 180],
    ];
    const screwPosts: readonly [number, number][] = [
      [34, 72],
      [44, 168],
      [284, 74],
      [280, 154],
      [152, 184],
    ];

    paintRef(20, 28, 300, 198, (px, py, rx, ry) => {
      const n = domeNormal(shellSdf, rx, ry, 10.5);
      const c = covRef(n.d);
      if (c <= 0) return;

      // Subtle internal translucent structural depth (internal shell wall rim + PCB traces + faint radial ribbing)
      const innerWall = covRef(Math.abs(n.d + 5.8) - 0.85);
      let traceAmt = 0;
      for (let t = 0; t < internalTraces.length; t++) {
        const s = internalTraces[t];
        const dt = sdSegment(rx, ry, s[0], s[1], s[2], s[3]);
        if (dt < 1.8) {
          const hit = covRef(dt - 0.45);
          if (hit > traceAmt) traceAmt = hit;
        }
      }
      const rimWire = Math.max(covRef(Math.abs(n.d + 0.55) - 0.45) * 0.62, innerWall * 0.28, traceAmt * 0.25);
      const ao = 1 - 0.3 * n.s * n.s;

      const shellBase = mixc(DEEP, BONDI, 0.36 + 0.14 * traceAmt);
      setGbuf(px, py, shellBase[0], shellBase[1], shellBase[2], n.nx, n.ny, n.nz, ao, c, 1, rimWire);

      if (passPeel !== 'print') return;
      const diff = Math.max(0, n.nx * LX + n.ny * LY + n.nz * LZ);
      const fres = n.s * n.s;
      // Smoked translucent Bondi-blue polycarbonate shell: deeper cobalt center -> bright aqua rim
      let col = mixc(hex('09284b'), BONDI, 0.26 * diff + 0.52 * fres);
      col = mixc(col, ICE, 0.22 * fres * clamp01(-n.ny * 0.6 + 0.5));
      // Subtle translucent internal aluminum rib wall & glowing silver-aqua circuit traces seen *inside* the shell!
      if (innerWall > 0) col = mixc(col, AQUA, innerWall * 0.24);
      if (traceAmt > 0) col = mixc(col, mixc(ICE, LIME, 0.32), traceAmt * 0.28 * (1 - fres * 0.5));
      // Subtle molded polycarbonate contour sheen lines
      const rib = 0.5 + 0.5 * sin((rx * 0.12 - ry * 0.18) * 1.4);
      col = mixc(col, BONDI, rib * 0.05 * (1 - fres));

      blendFb(px, py, col, (0.91 + 0.09 * n.s) * c);
      // Dark outer seam rim
      if (n.d > -1.2) {
        blendFb(px, py, VOID, 0.62 * covRef(Math.abs(n.d + 0.35) - 0.55) * c);
      }
      // Glossy top-left curved acrylic specular highlight sweep
      if (n.ny < -0.15 && n.d < -1.8) {
        const topGlare = clamp01((-n.ny - 0.15) * 1.25) * sstep(-11, -2.5, n.d);
        addFb(px, py, WHITE, 0.32 * topGlare * c);
      }
      // Crisp Blinn-Phong liquid-acrylic glint
      addFb(px, py, WHITE, pow32(Math.max(0, n.nx * HX + n.ny * HY + n.nz * HZ)) * 0.88 * c);
      // Warm solar-lime & aqua caustic bounce along the lower curved underside
      if (n.ny > 0.08) {
        addFb(px, py, mixc(AQUA, LIME, 0.58), n.ny * n.s * (0.58 + 0.18 * subBass) * c);
      }
    });

    // Recessed internal titanium hex-screw posts gleaming beneath the translucent polycarbonate shell
    for (const [sx, sy] of screwPosts) {
      paintRef(sx - 3.5, sy - 3.5, sx + 3.5, sy + 3.5, (px, py, rx, ry) => {
        const d = sdCircle(rx, ry, sx, sy, 2.3);
        const c = covRef(d);
        if (c <= 0) return;
        const ring = covRef(Math.abs(d + 0.6) - 0.5);
        setGbuf(px, py, CHROME_BASE[0], CHROME_BASE[1], CHROME_BASE[2], 0, 0, 1, 0.72, c, 1, ring * 0.45);
        if (passPeel !== 'print') return;
        blendFb(px, py, NAVY, 0.55 * c);
        blendFb(px, py, ICE, 0.48 * ring * c);
        const slot = covRef(sdRBox(rx, ry, sx, sy, 1.1, 0.25, 0.1));
        if (slot > 0) blendFb(px, py, VOID, 0.75 * slot);
      });
    }

    // =========================================================================
    // PASS 3: Left Chronograph Modules — Optical Disc Sub-Dial, Waist Micro-EQ & Circular Jog-Wheel
    // =========================================================================
    // ---- 3a: Upper-Left Optical Disc Chronograph Sub-Dial (cx=57, cy=65, r=18.5) ----
    const MD_SPIN = 2.25;
    // Recessed dark cavity + slim brushed-chrome ring
    paintRef(MD_CX - MD_R - 6, MD_CY - MD_R - 6, MD_CX + MD_R + 6, MD_CY + MD_R + 6, (px, py, rx, ry) => {
      const r = len2(rx - MD_CX, ry - MD_CY);
      const cavC = covRef(r - (MD_R + 2.2));
      if (cavC > 0) {
        setGbuf(px, py, LCD_BG[0], LCD_BG[1], LCD_BG[2], 0, 0, 1, 0.75, cavC, 1, 0);
        if (passPeel === 'print') blendFb(px, py, LCD_BG, 0.96 * cavC);
      }
      const ringSdf: SDF = (x, y) => Math.abs(sdCircle(x, y, MD_CX, MD_CY, MD_R + 3.2)) - 1.65;
      const n = domeNormal(ringSdf, rx, ry, 1.65);
      const rc = covRef(n.d);
      if (rc > 0) {
        setGbuf(px, py, CHROME_BASE[0], CHROME_BASE[1], CHROME_BASE[2], n.nx, n.ny, n.nz, 0.9, rc, 1, 0.5);
        if (passPeel === 'print') {
          const k = -n.nx * 0.42 - n.ny * 0.9;
          const col = k > 0.12 ? mixc(ICE, WHITE, clamp01(k * 1.5)) : k > -0.15 ? mixc(NAVY, DEEP, 0.45) : mixc(BONDI, LIME, clamp01(-k - 0.25) * 0.75);
          blendFb(px, py, col, rc);
        }
      }
    });

    // Iridescent spinning optical disc platter
    paintRef(MD_CX - MD_R - 1, MD_CY - MD_R - 1, MD_CX + MD_R + 1, MD_CY + MD_R + 1, (px, py, rx, ry) => {
      const dx = rx - MD_CX;
      const dy = ry - MD_CY;
      const r = len2(dx, dy);
      const c = covRef(r - MD_R);
      if (c <= 0) return;
      const a = atan2(dy, dx);
      const rim = clamp01((r - 5.2) / (MD_R - 5.2));
      const isHub = r < 5.6;
      const nx = isHub ? (dx / 5.6) * 0.36 : (dx / MD_R) * 0.2;
      const ny = isHub ? (dy / 5.6) * 0.36 : (dy / MD_R) * 0.2;
      const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
      const trackRing = r > 6.2 && Math.abs(r - Math.round(r / 2.2) * 2.2) < 0.22 ? 0.34 : 0;
      setGbuf(
        px,
        py,
        isHub ? CHROME_BASE[0] : BONDI[0] * 0.85,
        isHub ? CHROME_BASE[1] : BONDI[1] * 0.95,
        isHub ? CHROME_BASE[2] : ICE[2] * 0.84,
        nx,
        ny,
        nz,
        isHub ? 0.95 : 0.88,
        c,
        1,
        Math.max(trackRing, covRef(Math.abs(r - MD_R) - 0.4) * 0.5),
      );
      if (passPeel !== 'print') return;
      const sheen = 0.5 + 0.5 * cos(2 * a - 1.6);
      const sheen2 = 0.5 + 0.5 * cos(2 * a + 0.6);
      let col = mixc(DEEP, ICE, sheen * sheen * rim * 0.94);
      col = mixc(col, AQUA, 0.34 * sheen2 * rim);
      col = mixc(col, LIME, 0.46 * rim * exp(-sq(a + 0.52) * 4.5));
      blendFb(px, py, col, c);
      if (r > 6.2 && r < MD_R - 1.1) {
        blendFb(px, py, NAVY, 0.13 * (0.5 + 0.5 * cos(r * 3.9)) * c);
      }
      const trail = exp(-wrap(MD_SPIN - a) * 1.55);
      if (r > 10.6 && r < 14.0) {
        const arcCov = covRef(Math.abs(r - 12.3) - 1.6);
        blendFb(px, py, mixc(BONDI, CREAM, trail), (0.16 + 0.8 * trail) * c * arcCov);
      }
      if (isHub) {
        blendFb(px, py, mixc(ICE, NAVY, clamp01((r - 1.9) / 3.7)), c);
        for (let g = 2; g >= 0; g--) {
          for (let spk = 0; spk < 3; spk++) {
            const sa = MD_SPIN - g * 0.16 + (spk * TAU) / 3;
            const along = dx * cos(sa) + dy * sin(sa);
            const across = -dx * sin(sa) + dy * cos(sa);
            if (along > 1.5 && along < 5.1 && Math.abs(across) < 0.7) {
              blendFb(px, py, g ? LIME : CREAM, g ? 0.4 / g : 0.96);
            }
          }
        }
        if (r < 1.6) blendFb(px, py, VOID, covRef(r - 1.6));
      }
    });
    // Domed glass lens cover over optical disc
    drawAquaGlass(
      MD_CX - MD_R,
      MD_CY - MD_R,
      MD_CX + MD_R,
      MD_CY + MD_R,
      (rx, ry) => sdCircle(rx, ry, MD_CX, MD_CY, MD_R),
      BONDI,
      0.09,
      5.2,
      LIME,
      0.72,
    );
    // 20 glowing RPM comet beads orbiting the disc bezel
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * TAU;
      const h = exp(-wrap(MD_SPIN - a) * 1.55);
      drawJewelSphere(
        MD_CX + (MD_R + 6.4) * cos(a),
        MD_CY + (MD_R + 6.4) * sin(a),
        1.1,
        h > 0.62 ? CREAM : h > 0.24 ? LIME : DEEP,
        CREAM,
        0.55,
      );
    }

    // ---- 3b: Mid-Left Waist Compact Dot-Matrix Mini-EQ Bay (snugly enclosed inside sculpted waist bridge, y: 100..123) ----
    drawInsetBay(41, 100, 74, 123, 5, LCD_BG, true);
    if (passPeel === 'print') {
      drawDotMatrixText('400RPM', 44.2, 103.2, 1.08, LIME, 0.94, 0.32);
      const miniEq = [0.42, 0.85, 0.68, 0.48, 0.76, 0.54, 0.35];
      for (let b = 0; b < 7; b++) {
        const bx = 44.8 + b * 4.0;
        const lit = Math.max(1, Math.round(miniEq[b] * 5));
        for (let s = 0; s < 5; s++) {
          const sy = 119.5 - s * 2.1;
          const on = s < lit;
          const col = !on ? hex('09252d') : s >= 4 ? CREAM : s >= 2 ? LIME : BONDI;
          paintRef(bx - 1.5, sy - 0.9, bx + 1.5, sy + 0.9, (px, py, rx, ry) => {
            const c = covRef(sdRBox(rx, ry, bx, sy, 1.3, 0.68, 0.22));
            if (c > 0) blendFb(px, py, col, (on ? 0.95 : 0.45) * c);
          });
        }
      }
    }

    // ---- 3c: Lower-Left Sculpted Tactile Circular 4-Way Jog-Wheel + Glowing Lime PLAY Orb (cx=64, cy=154) ----
    paintRef(JOG_CX - JOG_R - 4, JOG_CY - JOG_R - 4, JOG_CX + JOG_R + 4, JOG_CY + JOG_R + 4, (px, py, rx, ry) => {
      const dx = rx - JOG_CX;
      const dy = ry - JOG_CY;
      const r = len2(dx, dy);
      const outerC = covRef(r - (JOG_R + 1.6));
      if (outerC <= 0) return;

      // Dark sunken moat around jog ring
      if (r > JOG_R - 0.5) {
        setGbuf(px, py, VOID[0], VOID[1], VOID[2], 0, 0, 1, 0.6, outerC, 1, 0.3);
        if (passPeel === 'print') blendFb(px, py, VOID, 0.94 * outerC);
        return;
      }

      // Sculpted 4-quadrant metallic aqua-chrome tactile ring (r: 8.8..17.2) with 45-deg machined divider grooves
      const ringF: SDF = (x, y) => Math.abs(sdCircle(x, y, JOG_CX, JOG_CY, 13.0)) - 4.2;
      const n = domeNormal(ringF, rx, ry, 3.8);
      const rc = covRef(n.d);
      if (rc > 0) {
        // 4 diagonal seam grooves separating Prev / Pause / Next / Stop quadrants
        const diagDist = Math.min(Math.abs(dx - dy), Math.abs(dx + dy)) * 0.7071;
        const groove = covRef(diagDist - 0.55);
        setGbuf(px, py, mixc(BONDI, CHROME_BASE, 0.55)[0], mixc(BONDI, CHROME_BASE, 0.55)[1], mixc(BONDI, CHROME_BASE, 0.55)[2], n.nx, n.ny, n.nz, 1 - 0.35 * groove, rc, 1, Math.max(groove * 0.5, covRef(Math.abs(n.d + 0.3) - 0.35) * 0.45));
        if (passPeel === 'print') {
          const k = -n.nx * 0.42 - n.ny * 0.88;
          let col = k > 0.14 ? mixc(ICE, WHITE, clamp01((k - 0.14) * 1.4)) : k > -0.15 ? mixc(DEEP, BONDI, 0.62) : mixc(BONDI, AQUA, 0.6);
          col = mixc(col, VOID, groove * 0.72);
          blendFb(px, py, col, rc);
          addFb(px, py, WHITE, pow32(Math.max(0, n.nx * HX + n.ny * HY + n.nz * HZ)) * 0.68 * rc * (1 - groove));
        }
      }
    });

    // Crisp icons engraved onto the 4 tactile jog-wheel quadrants (Left |<, Right >|, Top ||, Bottom [])
    if (passPeel === 'print') {
      const drawJogIcon = (cx: number, cy: number, kind: 'prev' | 'next' | 'pause' | 'stop') => {
        paintRef(cx - 3.5, cy - 3.5, cx + 3.5, cy + 3.5, (px, py, rx, ry) => {
          const dx = rx - cx;
          const dy = ry - cy;
          let d = 1e4;
          if (kind === 'prev') {
            d = Math.min(sdRBox(dx, dy, -1.6, 0, 0.45, 1.5, 0.1), Math.max(dx - 1.8, Math.abs(dy) - (dx + 0.9) * 0.65, -dx - 0.9));
          } else if (kind === 'next') {
            d = Math.min(sdRBox(dx, dy, 1.6, 0, 0.45, 1.5, 0.1), Math.max(-dx - 1.8, Math.abs(dy) - (0.9 - dx) * 0.65, dx - 0.9));
          } else if (kind === 'pause') {
            d = Math.min(sdRBox(dx, dy, -0.95, 0, 0.5, 1.5, 0.15), sdRBox(dx, dy, 0.95, 0, 0.5, 1.5, 0.15));
          } else {
            d = sdRBox(dx, dy, 0, 0, 1.4, 1.4, 0.25);
          }
          const c = covRef(d);
          if (c > 0) blendFb(px, py, CREAM, 0.94 * c);
        });
      };
      drawJogIcon(JOG_CX - 13.0, JOG_CY, 'prev');
      drawJogIcon(JOG_CX + 13.0, JOG_CY, 'next');
      drawJogIcon(JOG_CX, JOG_CY - 13.0, 'pause');
      drawJogIcon(JOG_CX, JOG_CY + 13.0, 'stop');
    }

    // Center glowing solar-lime PLAY jewel orb inside the jog-wheel!
    drawAquaGlass(
      JOG_CX - 8.0,
      JOG_CY - 8.0,
      JOG_CX + 8.0,
      JOG_CY + 8.0,
      (rx, ry) => sdCircle(rx, ry, JOG_CX, JOG_CY, 7.6),
      LIME,
      0.94,
      6.8,
      CREAM,
      0.75,
    );
    if (passPeel === 'print') {
      paintRef(JOG_CX - 4, JOG_CY - 4, JOG_CX + 4, JOG_CY + 4, (px, py, rx, ry) => {
        const dx = rx - (JOG_CX + 0.4);
        const dy = ry - JOG_CY;
        const d = Math.max(-dx - 2.3, Math.abs(dy) - (2.7 - dx) * 0.62, dx - 2.7);
        const c = covRef(d);
        if (c > 0) blendFb(px, py, VOID, 0.96 * c);
      });
    }

    // =========================================================================
    // PASS 4: Sweeping Right Aero-Visor Wing — Backlit Dot-Matrix Solarized LCD + Spectrum + Seek
    // =========================================================================
    const LCD_X0 = 200;
    const LCD_X1 = 283;
    // Recessed dark-teal dot-matrix LCD glass visor (y: 70..109)
    drawInsetBay(LCD_X0, 70, LCD_X1, 109, 8, LCD_BG, true);
    if (passPeel === 'print') {
      // Subtle tactile dot-matrix substrate pixel grid inside the backlit LCD glass (gives genuine Y2K LCD charm!)
      paintRef(LCD_X0 + 2, 72, LCD_X1 - 2, 107, (px, py, rx, ry) => {
        const dBay = sdRBox(rx, ry, (LCD_X0 + LCD_X1) * 0.5, 89.5, (LCD_X1 - LCD_X0) * 0.5 - 1.8, 17.5, 6.5);
        if (dBay > 0) return;
        const cell = 1.65;
        const fx = ((rx % cell) + cell) % cell;
        const fy = ((ry % cell) + cell) % cell;
        const isCell = fx > 0.25 && fx < cell - 0.25 && fy > 0.25 && fy < cell - 0.25;
        if (isCell) addFb(px, py, hex('0d363e'), 0.16);
      });

      // Crisp 7-segment backlit clock "03:14" with subtle ghost "88:88" + dot-matrix micro-gutter texture
      const digits = [
        { ch: '0', x: LCD_X0 + 8.5 },
        { ch: '3', x: LCD_X0 + 18.8 },
        { ch: '1', x: LCD_X0 + 30.8 },
        { ch: '4', x: LCD_X0 + 41.5 },
      ];
      const digY = 74.5;
      const digW = 7.2;
      const digH = 13.0;
      paintRef(LCD_X0 + 6, 72, LCD_X0 + 53, 90, (px, py, rx, ry) => {
        // Subtle dot-matrix modulation across the lit LCD segments
        const cell = 1.35;
        const mx = Math.abs((((rx % cell) + cell) % cell) - cell * 0.5) / (cell * 0.5);
        const my = Math.abs((((ry % cell) + cell) % cell) - cell * 0.5) / (cell * 0.5);
        const lcdGrid = 0.86 + 0.14 * (1 - sstep(0.68, 0.95, Math.max(mx, my)));

        for (const d of digits) {
          if (rx < d.x - 1.5 || rx > d.x + digW + 1.5) continue;
          const dGhost = sd7SegDigit(rx, ry, d.x, digY, digW, digH, 0b1111111) - 0.68;
          const gCov = covRef(dGhost);
          if (gCov > 0) blendFb(px, py, hex('0e3840'), 0.44 * gCov);
          const dLit = sd7SegDigit(rx, ry, d.x, digY, digW, digH, SEG7[d.ch]) - 0.68;
          const lCov = covRef(dLit);
          if (lCov > 0) blendFb(px, py, [LIME[0] * lcdGrid, LIME[1] * lcdGrid, LIME[2] * lcdGrid], 0.98 * lCov);
          if (dLit > -0.5 && dLit < 2.4) addFb(px, py, LIME, 0.2 * exp(-Math.max(0, dLit) * 1.35));
        }
        const cxCol = LCD_X0 + 28.8;
        const cc = Math.max(covRef(sdCircle(rx, ry, cxCol, digY + 3.9, 0.78)), covRef(sdCircle(rx, ry, cxCol, digY + 9.1, 0.78)));
        if (cc > 0) blendFb(px, py, CREAM, 0.96 * cc);
      });

      // Right-hand stacked dot-matrix LCD badges next to clock (zero overlap!)
      drawDotMatrixText('128K', LCD_X0 + 55.5, 74.8, 1.18, ICE, 0.92, 0.2);
      drawDotMatrixText('44.1', LCD_X0 + 55.5, 82.8, 1.18, AQUA, 0.88, 0.18);

      // Active track inverted backlit lime strip inside the LCD visor
      paintRef(LCD_X0 + 5, 95, LCD_X1 - 5, 104.5, (px, py, rx, ry) => {
        const d = sdRBox(rx, ry, (LCD_X0 + LCD_X1) * 0.5, 99.8, (LCD_X1 - LCD_X0) * 0.5 - 5.5, 4.4, 2.2);
        const c = covRef(d);
        if (c > 0) {
          const t = (rx - (LCD_X0 + 5)) / (LCD_X1 - LCD_X0 - 10);
          blendFb(px, py, mixc(LIME, CREAM, t * 0.42), 0.96 * c);
        }
      });
      drawDotMatrixText('>07 ICOSA HEART', LCD_X0 + 8.5, 97.1, 1.1, VOID, 0.98, 0);
    }
    // Crisp glowing ST stereo badge nestled cleanly in the right LCD telemetry column
    drawAquaGlass(
      LCD_X0 + 55.5,
      89.2,
      LCD_X0 + 69.5,
      93.8,
      (rx, ry) => sdRBox(rx, ry, LCD_X0 + 62.5, 91.5, 7.0, 2.3, 2.3),
      LIME,
      0.95,
      2.0,
      CREAM,
      0.2,
    );
    drawTextRef('ST', LCD_X0 + 62.5, 90.2, 2.7, VOID, 0.98, { align: 'center', weight: 0.22 });

    // ---- 4b: Dot-Matrix 18-Band Backlit LED Spectrum Analyzer Bay (y: 113..149) ----
    drawInsetBay(LCD_X0, 113, LCD_X1, 149, 7, VOID, true);
    if (passPeel === 'print') {
      const spX0 = LCD_X0 + 5.5;
      const spY0 = 116;
      const spH = 30;
      const nBands = 18;
      const bandStep = (LCD_X1 - LCD_X0 - 11) / nBands;
      const barW = bandStep * 0.68;
      for (let b = 0; b < nBands; b++) {
        const f = b / (nBands - 1);
        const bassBoost = f < 0.35 ? 1 + 0.3 * subBass : 1 + 0.2 * bodyEnergy;
        const shape = 0.92 * exp(-sq((f - 0.14) / 0.18)) + 0.56 * exp(-sq((f - 0.58) / 0.16)) + 0.2;
        const lvl = clamp01(shape * bassBoost * (0.74 + 0.3 * rng.nextFloat()) - f * 0.1);
        const segCount = 11;
        const litSegs = Math.max(1, Math.round(lvl * segCount));
        const peakSeg = Math.min(segCount - 1, litSegs + 1 + Math.floor(rng.nextFloat() * 2));
        const segStep = spH / segCount;
        const segH = segStep * 0.65;
        const bx = spX0 + b * bandStep;

        for (let s = 0; s < segCount; s++) {
          const isLit = s < litSegs;
          const isPeak = s === peakSeg;
          const sy = spY0 + spH - (s + 1) * segStep + (segStep - segH) * 0.5;
          const t = s / (segCount - 1);
          const col = isPeak
            ? CREAM
            : isLit
              ? t < 0.55
                ? mixc(BONDI, LIME, t / 0.55)
                : mixc(LIME, CREAM, (t - 0.55) / 0.45)
              : hex('092130');
          const alpha = isPeak ? 0.98 : isLit ? 0.95 : 0.44;
          paintRef(bx, sy, bx + barW, sy + segH, (px, py, rx, ry) => {
            const c = covRef(sdRBox(rx, ry, bx + barW * 0.5, sy + segH * 0.5, barW * 0.5, segH * 0.5, 0.35));
            if (c > 0) blendFb(px, py, col, alpha * c);
          });
        }
      }
    }

    // ---- 4c: Right Wing Seek Bar (y: 153..160) ----
    drawInsetBay(LCD_X0 + 2, 153.5, LCD_X1 - 2, 159.5, 3, VOID, false);
    const seekThumbX = LCD_X0 + 2 + (LCD_X1 - LCD_X0 - 4) * 0.64;
    if (passPeel === 'print') {
      paintRef(LCD_X0 + 3, 154.5, seekThumbX, 158.5, (px, py, rx, ry) => {
        const d = sdRBox(rx, ry, (LCD_X0 + LCD_X1) * 0.5, 156.5, (LCD_X1 - LCD_X0) * 0.5 - 3, 2.0, 2);
        const c = covRef(d);
        if (c > 0) {
          const t = clamp01((rx - (LCD_X0 + 3)) / (seekThumbX - (LCD_X0 + 3) || 1));
          blendFb(px, py, mixc(BONDI, LIME, t), 0.94 * c);
        }
      });
    }
    drawJewelSphere(seekThumbX, 156.5, 3.6, AQUA, CREAM, 0.95);

    // ---- 4d: Lower Sculpted Chin Telemetry Strip (Fader + Twin Stereo VU + Dot-Matrix KNOT 2:3 Badge, y: 170..183) ----
    drawInsetBay(98, 170, 218, 182.5, 6, hex('061928'), true);
    drawInsetBay(104, 174.8, 140, 177.8, 1.5, VOID, false);
    drawAquaGlass(116, 172.0, 124, 180.4, (rx, ry) => sdRBox(rx, ry, 120, 176.2, 4.0, 4.2, 4.0), CREAM, 0.94, 3.6, LIME, 0.85);
    for (let k = 0; k < 9; k++) {
      const lx = 148 + k * 3.8;
      const cTop = k < 5 ? LIME : k < 7 ? CREAM : DEEP;
      const cBot = k < 6 ? LIME : DEEP;
      drawJewelSphere(lx, 174.1, 1.1, cTop, CREAM, 0.55);
      drawJewelSphere(lx, 178.3, 1.1, cBot, CREAM, 0.55);
    }
    drawDotMatrixText('2:3 KNOT', 185.5, 173.9, 0.92, LIME, 0.9, 0.2);

    // Sculpted aqua-glass title pill riding the top shoulder of the Right Aero-Visor Wing (zero glare washout!)
    drawAquaGlass(
      213,
      57.5,
      263,
      66.5,
      (rx, ry) => sdRBox(rx, ry, 238, 62, 25, 4.5, 4.5),
      mixc(DEEP, BONDI, 0.56),
      0.94,
      4.2,
      LIME,
      0.42,
    );
    drawTextRef('SPECTRA', 235.5, 60.2, 3.7, CREAM, 0.98, { align: 'center', shadow: true, weight: 0.19 });
    drawJewelSphere(256.5, 62, 1.65, LIME, CREAM, 0.9);

    // =========================================================================
    // PASS 5: Center Circular Chrome Ocular Chamber — Solarized Crescent Halftone,
    //         Ray-Cast Prismatic Glass Icosahedron, Frame-Breaking 3D 2:3 Torus-Knot Ribbon,
    //         Orbital Telemetry Arcs & 48-Band Holographic Spectrum Halo
    // =========================================================================
    const F3 = 172;
    const DIST = 6.25;
    const PITCH = 0.27;
    const cp = cos(PITCH);
    const sp = sin(PITCH);
    const CAM: V3 = [0, DIST * sp, -DIST * cp];
    const PY_HALO = -1.58;
    const BR_HALO = 1.48;
    const NB = 48;

    const proj3 = (p: V3): V3 => {
      const rx = p[0] - CAM[0];
      const ry = p[1] - CAM[1];
      const rz = p[2] - CAM[2];
      const zv = -ry * sp + rz * cp;
      return [CX3 + (F3 * rx) / zv, CY3 - 4 - (F3 * (ry * cp + rz * sp)) / zv, zv];
    };
    const depthCue = (z: number): number => clamp01(0.38 + 0.62 * ((DIST + 1.8 - z) / 3.4));
    const chamberSdf: SDF = (rx, ry) => sdCircle(rx, ry, CX3, CY3, R_CHAMBER);
    const insideChamber = (rx: number, ry: number): number => covRef(chamberSdf(rx, ry) + 0.5);

    // Step 5a: Circular dark-cobalt chamber interior + iconic Solarized Y2K Crescent Halftone + Sonar Crosshairs
    paintRef(CX3 - R_CHAMBER - 2, CY3 - R_CHAMBER - 2, CX3 + R_CHAMBER + 2, CY3 + R_CHAMBER + 2, (px, py, rx, ry) => {
      const d = chamberSdf(rx, ry);
      const c = covRef(d);
      if (c <= 0) return;
      const dx = rx - CX3;
      const dy = ry - (CY3 - 4);
      const r = len2(dx, dy);
      setGbuf(px, py, NAVY[0] * 0.55, NAVY[1] * 0.62, NAVY[2] * 0.82, 0, 0, 1, 0.85, c, 1, 0);
      if (passPeel !== 'print') return;

      let col = mixc(hex('030b16'), hex('0a2748'), exp(-(r * r) / 3200) * 0.8);

      // Bold Solarized Y2K Crescent Halftone Sun Disc behind the crystal (smooth large rotated dots!)
      const cdx = rx - (CX3 + 8);
      const cdy = ry - (CY3 - 12);
      const cr = len2(cdx, cdy);
      if (cr < 44) {
        const u = (rx + ry) * 0.7071;
        const v = (rx - ry) * 0.7071;
        const cell = 4.6;
        const cu = u - (Math.floor(u / cell) * cell + cell * 0.5);
        const cv = v - (Math.floor(v / cell) * cell + cell * 0.5);
        // Sculpted solar crescent mask (bright upper-right rim, hollow core behind crystal)
        const crescent = sstep(44, 16, cr) * (0.35 + 0.65 * clamp01((cdx * 0.5 - cdy * 0.86) / 34 + 0.45));
        const dotCov = covRef(len2(cu, cv) - crescent * 1.9);
        const discCol = mixc(BONDI, LIME, clamp01(-cdy / 40 + 0.25) * 0.6);
        col = mixc(col, discCol, dotCov * 0.64);
      }

      // Precision faint sonar-compass calibration rings inside the circular glass chamber
      const sonarR = Math.min(Math.abs(r - 39), Math.abs(r - 46.5));
      const sonarLine = covRef(sonarR - 0.25) * 0.18;
      if (sonarLine > 0) col = mixc(col, AQUA, sonarLine);

      // Floor caustic pool beneath spectrum halo
      const gy = proj3([0, PY_HALO, 0])[1];
      const floorPool = exp(-sq((rx - CX3) / 30) - sq((ry - gy) / 10));
      col = [
        col[0] + LIME[0] * floorPool * (0.16 + 0.08 * subBass),
        col[1] + LIME[1] * floorPool * (0.16 + 0.08 * subBass),
        col[2] + LIME[2] * floorPool * (0.16 + 0.08 * subBass),
      ];
      const lipAO = 1 - 0.58 * sstep(-8.5, 0, d);
      blendFb(px, py, [col[0] * lipAO, col[1] * lipAO, col[2] * lipAO], c);
    });

    // Step 5b: Ray-Cast Prismatic Solarized Glass Icosahedron (2x2 supersampled + subtle RGB spectral edge dispersion!)
    const ico = buildIcosa(1.02, 0.44, 0.31);
    const innerIco = buildIcosa(0.44, -0.58, 0.88);
    const lv: number[] = [];
    for (let i = 0; i < NB; i++) {
      const f = Math.abs((((i / NB) * 2 + 0.16) % 2) - 1);
      const shape = 0.86 * exp(-sq((f - 0.12) / 0.14)) + 0.52 * exp(-sq((f - 0.6) / 0.12)) + 0.2;
      const energyBoost = f < 0.35 ? 1 + 0.25 * subBass : 1 + 0.18 * bodyEnergy;
      lv.push(clamp01(shape * energyBoost * (0.72 + 0.32 * rng.nextFloat())));
    }

    const glassZ = new Float32Array(N).fill(Infinity);
    const glassT = new Float32Array(N).fill(1);
    const glassR = new Float32Array(N);
    const glassG = new Float32Array(N);
    const glassB = new Float32Array(N);
    const glassNX = new Float32Array(N);
    const glassNY = new Float32Array(N);
    const glassNZ = new Float32Array(N);
    const glassEdge = new Float32Array(N);
    const glassHit = new Float32Array(N);

    let ix0 = 320;
    let ix1 = 0;
    let iy0 = 240;
    let iy1 = 0;
    for (const p of ico.v) {
      const [X, Y] = proj3(p);
      ix0 = Math.min(ix0, X);
      ix1 = Math.max(ix1, X);
      iy0 = Math.min(iy0, Y);
      iy1 = Math.max(iy1, Y);
    }
    const camD = ico.f.map((q) => q.d - dot3(q.n, CAM));
    const camDInner = innerIco.f.map((q) => q.d - dot3(q.n, CAM));

    paintRef(ix0 - 2, iy0 - 2, ix1 + 2, iy1 + 2, (px, py) => {
      let T = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let zMin = Infinity;
      let anx = 0;
      let any = 0;
      let anz = 0;
      let eAcc = 0;
      let hits = 0;

      for (let s = 0; s < 4; s++) {
        const rx = view.ox + (px + 0.25 + 0.5 * (s & 1)) * view.s;
        const ry = view.oy + (py + 0.25 + 0.5 * (s >> 1)) * view.s;
        const qx = (rx - CX3) / F3;
        const qy = -(ry - (CY3 - 4)) / F3;
        const dir = norm3([qx, qy * cp - sp, qy * sp + cp]);

        let tn = -1e9;
        let tf = 1e9;
        let fn = -1;
        let ff = -1;
        for (let k = 0; k < ico.f.length; k++) {
          const den = dot3(ico.f[k].n, dir);
          const t = camD[k] / den;
          if (den < 0) {
            if (t > tn) {
              tn = t;
              fn = k;
            }
          } else if (t < tf) {
            tf = t;
            ff = k;
          }
        }
        if (fn < 0 || ff < 0 || tn >= tf) {
          T += 0.25;
          continue;
        }

        hits++;
        const face = ico.f[fn];
        const n = face.n;
        const hitP: V3 = [CAM[0] + dir[0] * tn, CAM[1] + dir[1] * tn, CAM[2] + dir[2] * tn];
        const [v0, v1, v2] = face.verts;
        const dEdge = Math.min(
          distPtSeg3(hitP, ico.v[v0], ico.v[v1]),
          distPtSeg3(hitP, ico.v[v1], ico.v[v2]),
          distPtSeg3(hitP, ico.v[v2], ico.v[v0]),
        );
        const edgeBevel = exp(-sq(dEdge / 0.036));
        eAcc += edgeBevel * 0.25;

        const vnx = n[0];
        const vny = n[1] * cp + n[2] * sp;
        const vnz = -(-n[1] * sp + n[2] * cp);
        anx += vnx * 0.25;
        any += vny * 0.25;
        anz += vnz * 0.25;

        const ct = clamp01(-dot3(n, dir));
        const om = 1 - ct;
        const fresnel = 0.14 + 0.86 * om * om * om;
        const rf = refl3(dir, n);
        // Subtle solarized prismatic dispersion across Fresnel grazing reflections (aqua-lime-cream split!)
        const envR = studioEnv(norm3([rf[0] + 0.03 * om, rf[1] - 0.02 * om, rf[2]]), subBass)[0];
        const envG = studioEnv(rf, subBass)[1];
        const envB = studioEnv(norm3([rf[0] - 0.035 * om, rf[1] + 0.025 * om, rf[2]]), subBass)[2];
        const envBack = studioEnv(refl3(dir, ico.f[ff].n), subBass);
        const thickness = tf - tn;
        const tr = 0.78 * exp(-thickness * 0.58);
        const diff = Math.max(0, dot3(n, LIT3));
        const bodyTint = mixc(DEEP, mixc(BONDI, AQUA, 0.48 * diff), 0.22 + 0.78 * diff);
        const spec1 = pow128(Math.max(0, dot3(rf, LIT3))) * (0.95 + 0.4 * transient);
        const spec2 = pow32(Math.max(0, dot3(rf, LIT3))) * 0.38;
        const caustic = n[1] < 0 ? -n[1] * (0.36 + 0.15 * subBass) : 0;

        // Glowing inner counter-rotated crystal core
        let innerGlow = 0;
        let itn = -1e9;
        let itf = 1e9;
        let ifn = -1;
        for (let k = 0; k < innerIco.f.length; k++) {
          const den = dot3(innerIco.f[k].n, dir);
          const t = camDInner[k] / den;
          if (den < 0) {
            if (t > itn) {
              itn = t;
              ifn = k;
            }
          } else if (t < itf) {
            itf = t;
          }
        }
        if (ifn >= 0 && itn < itf) {
          const inN = innerIco.f[ifn].n;
          const inFace = Math.max(0.25, dot3(inN, LIT3));
          const inEdge = 1 - clamp01(-dot3(inN, dir));
          innerGlow = (0.48 + 0.52 * inFace + 0.68 * inEdge * inEdge) * (0.85 + 0.3 * subBass);
        }

        const envDisp: RGB = [envR, envG, envB];
        const coreCol = mixc(LIME, CREAM, 0.58);
        for (let ch = 0; ch < 3; ch++) {
          const v =
            bodyTint[ch] * (1 - tr) * 0.92 +
            envDisp[ch] * fresnel * 0.94 +
            envBack[ch] * 0.12 +
            (spec1 + spec2) * (ch === 2 ? 1.06 : 1) +
            LIME[ch] * caustic +
            ICE[ch] * edgeBevel * 0.44 +
            coreCol[ch] * innerGlow * tr * 0.78;
          if (ch === 0) r += v * 0.25;
          else if (ch === 1) g += v * 0.25;
          else b += v * 0.25;
        }
        T += tr * 0.25;
        const zView = tn * (-sp * dir[1] + cp * dir[2]);
        if (zView < zMin) zMin = zView;
      }

      if (hits > 0) {
        const idx = py * width + px;
        glassHit[idx] = hits * 0.25;
        glassT[idx] = T;
        glassR[idx] = r;
        glassG[idx] = g;
        glassB[idx] = b;
        glassZ[idx] = zMin;
        const nl = Math.sqrt(anx * anx + any * any + anz * anz) || 1;
        glassNX[idx] = anx / nl;
        glassNY[idx] = any / nl;
        glassNZ[idx] = anz / nl;
        glassEdge[idx] = eAcc;
      }
    });

    // Orbital telemetry rings & sculpted 2:3 torus-knot ribbon (NOTE: ribbon breaks proud OVER the circular chrome bezel on Pass 1!)
    type Ring = { n: V3; r: number; c: RGB; a: number; dash: number; ticks: number; bead: number };
    const RINGS: readonly Ring[] = [
      { n: norm3([0.14, 1, 0.22]), r: 2.02, c: LIME, a: 0.82, dash: 0, ticks: 48, bead: 4.18 },
      { n: norm3([0.82, 0.42, -0.38]), r: 1.84, c: ICE, a: 0.65, dash: 44, ticks: 12, bead: 1.05 },
    ];
    const ringPt = (R: Ring, a: number, rad = R.r): V3 => {
      const u = norm3(cross3(R.n, [0, 0, 1]));
      const w = cross3(R.n, u);
      return [
        (u[0] * cos(a) + w[0] * sin(a)) * rad,
        (u[1] * cos(a) + w[1] * sin(a)) * rad,
        (u[2] * cos(a) + w[2] * sin(a)) * rad,
      ];
    };

    const KR = 1.38;
    const KW = 0.106;
    // Tilted so the 2:3 metallic ribbon sweeps dramatically proud across the left & right chrome lens rims while clearing the top crown pill!
    const knotRot = (p: V3): V3 => rotYX(p, 0.42, -0.46);
    const knotCenter = (t: number): V3 => {
      const a = t * TAU;
      const rr = KR + 0.36 * cos(3 * a);
      return [rr * cos(2 * a), rr * sin(2 * a) * 0.88, -0.36 * sin(3 * a)];
    };
    const knotSample = (t: number): { c: V3; left: V3; right: V3; n: V3 } => {
      const p = knotCenter(t);
      const q = knotCenter(t + 1e-4);
      const tg = norm3([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
      const rad = norm3([p[0], p[1], 0]);
      const bn = norm3(cross3(tg, rad));
      const ph = t * TAU * 3.0;
      const sideDir: V3 = [
        rad[0] * cos(ph) + bn[0] * sin(ph),
        rad[1] * cos(ph) + bn[1] * sin(ph),
        rad[2] * cos(ph) + bn[2] * sin(ph),
      ];
      const nLocal = norm3(cross3(tg, sideDir));
      const cW = knotRot(p);
      const lW = knotRot([p[0] - sideDir[0] * KW, p[1] - sideDir[1] * KW, p[2] - sideDir[2] * KW]);
      const rW = knotRot([p[0] + sideDir[0] * KW, p[1] + sideDir[1] * KW, p[2] + sideDir[2] * KW]);
      const nW = norm3(knotRot(nLocal));
      return { c: cW, left: lW, right: rW, n: nW };
    };

    type KnotQuad = { p0: V3; p1: V3; p2: V3; p3: V3; zAvg: number; n: V3; facing: number; t: number };
    const KNOT_STEPS = 360;
    const knotQuads: KnotQuad[] = [];
    let prevKS = knotSample(0);
    for (let k = 1; k <= KNOT_STEPS; k++) {
      const t = k / KNOT_STEPS;
      const curKS = knotSample(t);
      const p0 = proj3(prevKS.left);
      const p1 = proj3(prevKS.right);
      const p2 = proj3(curKS.right);
      const p3 = proj3(curKS.left);
      const zAvg = (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25;
      let n = curKS.n;
      const toCam = norm3([CAM[0] - curKS.c[0], CAM[1] - curKS.c[1], CAM[2] - curKS.c[2]]);
      const dCam = dot3(n, toCam);
      if (dCam < 0) n = [-n[0], -n[1], -n[2]];
      knotQuads.push({ p0, p1, p2, p3, zAvg, n, facing: Math.abs(dCam), t });
      prevKS = curKS;
    }
    knotQuads.sort((a, b) => b.zAvg - a.zAvg);

    const drawSeg3 = (
      p: V3,
      q: V3,
      col: RGB,
      alpha: number,
      widthRef: number,
      pass: 0 | 1,
      wireBoost = 0,
      allowBreakFrame = false,
    ): void => {
      const A = proj3(p);
      const B = proj3(q);
      const x0 = Math.min(A[0], B[0]) - widthRef - 1;
      const x1 = Math.max(A[0], B[0]) + widthRef + 1;
      const y0 = Math.min(A[1], B[1]) - widthRef - 1;
      const y1 = Math.max(A[1], B[1]) + widthRef + 1;
      const abx = B[0] - A[0];
      const aby = B[1] - A[1];
      const l2 = abx * abx + aby * aby || 1e-9;

      paintRef(x0, y0, x1, y1, (px, py, rx, ry) => {
        const ch = allowBreakFrame ? covRef(sdCircle(rx, ry, CX3, CY3, R_CHAMBER + 12.5)) : insideChamber(rx, ry);
        if (ch <= 0) return;
        const h = clamp01(((rx - A[0]) * abx + (ry - A[1]) * aby) / l2);
        const z = A[2] + (B[2] - A[2]) * h;
        const idx = py * width + px;
        const behindGlass = glassZ[idx] < z - 0.1;
        if (behindGlass !== (pass === 0)) return;
        const d = len2(rx - (A[0] + abx * h), ry - (A[1] + aby * h));
        const c = covRef(d - widthRef * 0.5) * ch;
        if (c <= 0) return;
        if (wireBoost > 0) geomWire[idx] = Math.max(geomWire[idx], c * wireBoost);
        if (passPeel === 'print') {
          addFb(px, py, col, alpha * depthCue(z) * c);
        }
      });
    };

    const drawCurve3 = (
      fn: (t: number) => V3,
      steps: number,
      col: RGB,
      alpha: number,
      widthRef: number,
      pass: 0 | 1,
      dash = 0,
      wireBoost = 0.35,
      allowBreakFrame = false,
    ): void => {
      let prev = fn(0);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const cur = fn(t);
        if (dash === 0 || Math.floor(t * dash) % 2 === 0) {
          drawSeg3(prev, cur, col, alpha, widthRef, pass, wireBoost, allowBreakFrame);
        }
        prev = cur;
      }
    };

    const drawKnotRibbon = (pass: 0 | 1, allowBreakFrame = false): void => {
      for (const q of knotQuads) {
        const x0 = Math.min(q.p0[0], q.p1[0], q.p2[0], q.p3[0]) - 1.1;
        const x1 = Math.max(q.p0[0], q.p1[0], q.p2[0], q.p3[0]) + 1.1;
        const y0 = Math.min(q.p0[1], q.p1[1], q.p2[1], q.p3[1]) - 1.1;
        const y1 = Math.max(q.p0[1], q.p1[1], q.p2[1], q.p3[1]) + 1.1;

        const phase = 0.5 + 0.5 * sin(q.t * TAU * 3);
        const baseTint = mixc(BONDI, LIME, 0.42 + 0.58 * phase);
        const rawNdl = dot3(q.n, LIT3);
        const wrapDiff = 0.35 + 0.65 * (0.5 * Math.abs(rawNdl) + 0.5 * clamp01(rawNdl * 0.5 + 0.5));
        const rimFres = Math.pow(1 - clamp01(q.facing), 1.8);
        const viewDir: V3 = [0, 0, -1];
        const rf = refl3(viewDir, q.n);
        const envCol = studioEnv(rf, bodyEnergy);
        const spec = pow32(Math.abs(dot3(rf, LIT3))) * (0.75 + 0.35 * transient) * q.facing;
        const litCol: [number, number, number] = [
          baseTint[0] * (0.32 + 0.62 * wrapDiff) + envCol[0] * (0.28 + 0.34 * rimFres) + CREAM[0] * (spec + 0.22 * rimFres),
          baseTint[1] * (0.32 + 0.62 * wrapDiff) + envCol[1] * (0.28 + 0.34 * rimFres) + CREAM[1] * (spec + 0.22 * rimFres),
          baseTint[2] * (0.32 + 0.62 * wrapDiff) + envCol[2] * (0.28 + 0.34 * rimFres) + CREAM[2] * (spec + 0.22 * rimFres),
        ];
        const cue = depthCue(q.zAvg);

        const tris: readonly [V3, V3, V3][] = [
          [q.p0, q.p1, q.p2],
          [q.p0, q.p2, q.p3],
        ];
        const vnx = q.n[0];
        const vny = q.n[1] * cp + q.n[2] * sp;
        const vnz = Math.max(0.28, Math.abs(-q.n[1] * sp + q.n[2] * cp));
        const nl = Math.sqrt(vnx * vnx + vny * vny + vnz * vnz) || 1;
        const gnx = vnx / nl;
        const gny = vny / nl;
        const gnz = vnz / nl;

        paintRef(x0, y0, x1, y1, (px, py, rx, ry) => {
          const ch = allowBreakFrame ? covRef(sdCircle(rx, ry, CX3, CY3, R_CHAMBER + 12)) : insideChamber(rx, ry);
          if (ch <= 0) return;
          const idx = py * width + px;
          const behindGlass = glassZ[idx] < q.zAvg - 0.1;
          if (behindGlass !== (pass === 0)) return;

          let inside = false;
          for (const [a, b, c] of tris) {
            const d1 = (rx - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (ry - b[1]);
            const d2 = (rx - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (ry - c[1]);
            const d3 = (rx - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (ry - a[1]);
            if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) {
              inside = true;
              break;
            }
          }
          const dRail0 = sdSegment(rx, ry, q.p0[0], q.p0[1], q.p3[0], q.p3[1]);
          const dRail1 = sdSegment(rx, ry, q.p1[0], q.p1[1], q.p2[0], q.p2[1]);
          const dRail = Math.min(dRail0, dRail1);
          const edgeCov = inside ? 1 : covRef(dRail - 0.25);
          if (edgeCov <= 0) return;

          const cov = edgeCov * ch;
          const railHi = exp(-sq(dRail / 0.45));

          if (pass === 1 || glassHit[idx] < 0.5) {
            setGbuf(px, py, baseTint[0], baseTint[1], baseTint[2], gnx, -gny, gnz, 0.94, cov, 1, railHi * 0.72);
          }
          if (passPeel !== 'print') return;
          const rCol: RGB = [
            (litCol[0] + CREAM[0] * railHi * 0.58) * cue,
            (litCol[1] + CREAM[1] * railHi * 0.58) * cue,
            (litCol[2] + CREAM[2] * railHi * 0.58) * cue,
          ];
          blendFb(px, py, rCol, 0.94 * cov);
        });
      }
    };

    const drawSpectrumHalo = (back: boolean): void => {
      const order = lv
        .map((_, i) => i)
        .sort(
          (p, q) =>
            proj3([BR_HALO * cos((q / NB) * TAU), PY_HALO, BR_HALO * sin((q / NB) * TAU)])[2] -
              proj3([BR_HALO * cos((p / NB) * TAU), PY_HALO, BR_HALO * sin((p / NB) * TAU)])[2] || p - q,
        );
      for (const i of order) {
        const a = (i / NB) * TAU;
        const bx = BR_HALO * cos(a);
        const bz = BR_HALO * sin(a);
        const [X, Y0, z] = proj3([bx, PY_HALO, bz]);
        if ((z > DIST) !== back) continue;
        const Yf = proj3([bx, PY_HALO + 0.84, bz])[1];
        const Yt = proj3([bx, PY_HALO + 0.84 * lv[i], bz])[1];
        const Yp = proj3([bx, PY_HALO + 0.84 * lv[i] + 0.1, bz])[1];
        const barW = Math.max(0.9, (F3 * 0.064) / z);
        const cue = depthCue(z);

        if (passPeel === 'print') {
          const segPitch = 1.95;
          for (let rySeg = Y0; rySeg > Yt; rySeg -= segPitch) {
            const f = clamp01((Y0 - rySeg) / (Y0 - Yf || 1));
            const col = f < 0.5 ? mixc(BONDI, LIME, f * 2) : mixc(LIME, CREAM, (f - 0.5) * 2);
            const lit: RGB = [col[0] * cue, col[1] * cue, col[2] * cue];
            paintRef(X - barW * 0.6, rySeg - 1.2, X + barW * 0.6, rySeg + 0.2, (px, py, rx, ry) => {
              const ch = insideChamber(rx, ry);
              if (ch <= 0) return;
              const c = covRef(sdRBox(rx, ry, X, rySeg - 0.55, barW * 0.45, 0.52, 0.18)) * ch;
              if (c > 0) blendFb(px, py, lit, 0.92 * c);
            });
          }
          paintRef(X - barW * 0.6, Yp - 0.8, X + barW * 0.6, Yp + 0.8, (px, py, rx, ry) => {
            const ch = insideChamber(rx, ry);
            if (ch <= 0) return;
            const c = covRef(sdRBox(rx, ry, X, Yp, barW * 0.45, 0.42, 0.18)) * ch;
            if (c > 0) blendFb(px, py, [CREAM[0] * cue, CREAM[1] * cue, CREAM[2] * cue], 0.95 * c);
          });
        } else {
          paintRef(X - barW * 0.5, Yt, X + barW * 0.5, Y0, (px, py, rx, ry) => {
            const ch = insideChamber(rx, ry);
            if (ch <= 0) return;
            const c = covRef(sdRBox(rx, ry, X, (Y0 + Yt) * 0.5, barW * 0.42, (Y0 - Yt) * 0.5, 0.18)) * ch;
            if (c > 0) setGbuf(px, py, LIME[0] * 0.8, LIME[1] * 0.8, LIME[2] * 0.8, 0, 0, 1, 0.9, c, 1, 0.28);
          });
        }
      }
    };

    const drawRingBeads = (pass: 0 | 1): void => {
      for (const R of RINGS) {
        const [X, Y, z] = proj3(ringPt(R, R.bead));
        if (insideChamber(X, Y) <= 0.35) continue;
        const px0 = Math.max(0, Math.min(width - 1, Math.round(toPx(X))));
        const py0 = Math.max(0, Math.min(height - 1, Math.round(toPy(Y))));
        const behindGlass = glassZ[py0 * width + px0] < z - 0.1;
        if (behindGlass !== (pass === 0)) continue;
        drawJewelSphere(X, Y, 16 / z, R.c === LIME ? LIME : AQUA, CREAM, 0.9);
      }
    };

    // ---- 3D Core Pass 0 (Strictly Behind Glass & Inside Chamber) ----
    drawSpectrumHalo(true);
    for (const rad of [1.28, 1.7]) {
      drawCurve3((t) => [rad * cos(t * TAU), PY_HALO, rad * sin(t * TAU)], 96, BONDI, 0.65, 0.52, 0, 0, 0.35, false);
    }
    for (const R of RINGS) {
      drawCurve3((t) => ringPt(R, t * TAU), 120, R.c, R.a * 0.85, 0.5, 0, R.dash, 0.4, false);
    }
    drawKnotRibbon(0, false);
    for (const [i, j] of ico.e) drawSeg3(ico.v[i], ico.v[j], ICE, 0.48, 0.44, 0, 0.4, false);
    drawRingBeads(0);

    // Emissive solar-lime heart aura inside the glass icosahedron
    if (passPeel === 'print') {
      paintRef(CX3 - 26, CY3 - 30, CX3 + 26, CY3 + 22, (px, py, rx, ry) => {
        const ch = insideChamber(rx, ry);
        if (ch <= 0) return;
        const r2 = sq(rx - CX3) + sq(ry - (CY3 - 4));
        const pulse = 1 + 0.25 * subBass;
        addFb(px, py, LIME, 0.36 * pulse * exp(-r2 / 180) * ch);
        addFb(px, py, CREAM, 0.54 * pulse * exp(-r2 / 26) * ch);
      });
    }

    // ---- Composite Ray-Cast Prismatic Glass Icosahedron ----
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const idx = py * width + px;
        const hit = glassHit[idx];
        if (hit <= 0) continue;
        setGbuf(
          px,
          py,
          mixc(BONDI, ICE, 0.48)[0],
          mixc(BONDI, ICE, 0.48)[1],
          mixc(BONDI, ICE, 0.48)[2],
          glassNX[idx],
          -glassNY[idx],
          glassNZ[idx],
          0.95,
          hit,
          1,
          glassEdge[idx] * 0.92,
        );
        if (passPeel === 'print') {
          const i3 = idx * 3;
          fb[i3] = fb[i3] * glassT[idx] + glassR[idx];
          fb[i3 + 1] = fb[i3 + 1] * glassT[idx] + glassG[idx];
          fb[i3 + 2] = fb[i3 + 2] * glassT[idx] + glassB[idx];
        }
      }
    }

    // ---- Draw Sculpted Circular Brushed-Chrome Ocular Bezel BEFORE Pass 1 (so front 3D hologram breaks OVER the bezel!) ----
    const lensRingSdf: SDF = (rx, ry) => Math.abs(sdCircle(rx, ry, CX3, CY3, R_CHAMBER + 3.2)) - 3.3;
    paintRef(CX3 - R_CHAMBER - 11, CY3 - R_CHAMBER - 11, CX3 + R_CHAMBER + 11, CY3 + R_CHAMBER + 11, (px, py, rx, ry) => {
      const r = len2(rx - CX3, ry - CY3);
      if (passPeel === 'print' && r < R_CHAMBER + 0.5 && r > R_CHAMBER - 7) {
        blendFb(px, py, VOID, 0.48 * sstep(R_CHAMBER - 7, R_CHAMBER + 0.2, r));
      }
      const n = domeNormal(lensRingSdf, rx, ry, 3.3);
      const c = covRef(n.d);
      if (c <= 0) return;
      // 4 machined chrome notch lugs at 45/135/225/315 deg
      const ang = atan2(ry - CY3, rx - CX3);
      const lug = Math.abs(cos(2 * ang)) < 0.14 ? 1 : 0;
      const rimWire = Math.max(covRef(Math.abs(n.d + 0.3) - 0.35) * 0.68, lug * 0.25);
      setGbuf(px, py, CHROME_BASE[0], CHROME_BASE[1], CHROME_BASE[2], n.nx, n.ny, n.nz, 1 - 0.24 * n.s * n.s, c, 1, rimWire);
      if (passPeel !== 'print') return;
      const k = -n.nx * 0.42 - n.ny * 0.9;
      let col =
        k > 0.14
          ? mixc(ICE, WHITE, clamp01((k - 0.14) * 1.65))
          : k > -0.14
            ? mixc(NAVY, DEEP, 0.48)
            : mixc(BONDI, LIME, clamp01(-k - 0.32) * 0.78);
      if (lug) col = mixc(col, NAVY, 0.22);
      blendFb(px, py, col, c);
      addFb(px, py, WHITE, pow32(Math.max(0, n.nx * HX + n.ny * HY + n.nz * HZ)) * 0.75 * c);
    });

    // Arched Bondi-chrome crown nameplate riding the top of the circular lens bezel (100% clear of the ribbon!)
    drawAquaGlass(
      CX3 - 30,
      CY3 - R_CHAMBER - 12.2,
      CX3 + 30,
      CY3 - R_CHAMBER - 1.8,
      (rx, ry) => sdRBox(rx, ry, CX3, CY3 - R_CHAMBER - 7.0, 30, 5.2, 5.2),
      mixc(DEEP, BONDI, 0.56),
      0.95,
      4.6,
      LIME,
      0.42,
    );
    drawTextRef('ICOSA CORE', CX3 - 2.5, CY3 - R_CHAMBER - 9.0, 4.1, CREAM, 0.98, { align: 'center', shadow: true, weight: 0.19 });
    drawJewelSphere(CX3 + 23.5, CY3 - R_CHAMBER - 7.0, 1.9, LIME, CREAM, 0.95);

    // ---- 3D Core Pass 1 (In Front of Glass — Torus-Knot Ribbon & Telemetry Arc BREAK PROUD Over the Chrome Bezel!) ----
    drawSpectrumHalo(false);
    for (const rad of [1.28, 1.7]) {
      drawCurve3((t) => [rad * cos(t * TAU), PY_HALO, rad * sin(t * TAU)], 96, BONDI, 0.72, 0.55, 1, 0, 0.35, false);
    }
    for (const R of RINGS) {
      drawCurve3((t) => ringPt(R, t * TAU), 120, R.c, R.a, 0.55, 1, R.dash, 0.45, true);
      for (let k = 0; k < R.ticks; k++) {
        const a = (k / R.ticks) * TAU;
        const major = R.ticks < 20 || k % 6 === 0;
        drawSeg3(ringPt(R, a), ringPt(R, a, R.r + (major ? 0.13 : 0.06)), R.c, major ? 0.75 : 0.4, 0.42, 1, 0.25, true);
      }
    }
    // Frame-breaking 3D shaded metallic 2:3 torus-knot ribbon sweeping proudly over the bezel!
    drawKnotRibbon(1, true);
    for (const [i, j] of ico.e) drawSeg3(ico.v[i], ico.v[j], CREAM, 0.8, 0.48, 1, 0.82, false);
    ico.v.forEach((v, k) => {
      const tip = 1.04 + 0.3 * lv[(k * 4) % NB];
      drawSeg3([v[0] * 1.02, v[1] * 1.02, v[2] * 1.02], [v[0] * tip, v[1] * tip, v[2] * tip], LIME, 0.76, 0.44, 1, 0.35, false);
    });
    drawRingBeads(1);

    // Keep the circular ocular chamber pure hologram + crescent halftone (telemetry lives cleanly on the LCD & chin bay!)

    // =========================================================================
    // PASS 6: Post-Processing (Wet Obsidian Mirror Reflection, Selective Bloom,
    //         Crystal Pinpoint Glints, LCD Scanlines, Filmic Tone Map & 4-Pass Peel)
    // =========================================================================
    const out = new Uint8Array(N * 4);

    if (passPeel !== 'print') {
      for (let i = 0; i < N; i++) {
        let r = 0;
        let g = 0;
        let b = 0;
        if (passPeel === 'base_tone') {
          r = baseR[i];
          g = baseG[i];
          b = baseB[i];
        } else if (passPeel === 'normals_shadow') {
          const ao = 0.48 + 0.52 * cavAO[i];
          r = (normX[i] * 0.5 + 0.5) * ao;
          g = (normY[i] * 0.5 + 0.5) * ao;
          b = (normZ[i] * 0.5 + 0.5) * ao;
        } else {
          const ndl = clamp01(normX[i] * -0.45 + normY[i] * 0.55 + normZ[i] * 0.72);
          const clay = (0.12 + 0.58 * ndl) * cavAO[i];
          const w = geomWire[i];
          if (fgMask[i] < 0.2) {
            r = 0.05 + w * 0.35;
            g = 0.07 + w * 0.45;
            b = 0.11 + w * 0.62;
          } else {
            r = clay * 0.88 + w * 0.48;
            g = clay * 0.96 + w * 0.62;
            b = clay * 1.1 + w * 0.72;
          }
        }
        out[i * 4] = Math.round(clamp01(r) * 255);
        out[i * 4 + 1] = Math.round(clamp01(g) * 255);
        out[i * 4 + 2] = Math.round(clamp01(b) * 255);
        out[i * 4 + 3] = 255;
      }
      return out;
    }

    // 6a: Dark wet obsidian mirror reflection on studio floor
    const floorPy = Math.round(toPy(FLOOR_Y));
    for (let py = Math.max(0, floorPy); py < height; py++) {
      const dy = py - floorPy;
      const srcPy = Math.round(floorPy - dy * 1.25);
      if (srcPy < 0 || srcPy >= height) continue;
      const fade = 0.28 * exp(-dy / (height * 0.135));
      for (let px = 0; px < width; px++) {
        const dst = py * width + px;
        if (fgMask[dst] > 0.35) continue;
        const src = srcPy * width + px;
        if (fgMask[src] <= 0.08) continue;
        const refAmt = fade * fgMask[src];
        fb[dst * 3] += fb[src * 3] * refAmt * 0.82;
        fb[dst * 3 + 1] += fb[src * 3 + 1] * refAmt * 0.92;
        fb[dst * 3 + 2] += fb[src * 3 + 2] * refAmt * 1.06;
      }
    }

    // 6b: Selective separable Gaussian bloom on solar-lime, cream & specular highlights
    const bRad = Math.max(3, Math.round(4.5 * invS));
    const sigma = Math.max(1.8, bRad * 0.46);
    const wts = new Float32Array(bRad * 2 + 1);
    let wSum = 0;
    for (let k = -bRad; k <= bRad; k++) {
      const w = exp(-sq(k / sigma));
      wts[k + bRad] = w;
      wSum += w;
    }
    for (let k = 0; k < wts.length; k++) wts[k] /= wSum;

    const blSrc = new Float32Array(N * 3);
    const blTmp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const l = fb[i3] * 0.299 + fb[i3 + 1] * 0.587 + fb[i3 + 2] * 0.114;
      const k = clamp01((l - 0.68) * 1.85);
      blSrc[i3] = fb[i3] * k;
      blSrc[i3 + 1] = fb[i3 + 1] * k;
      blSrc[i3 + 2] = fb[i3 + 2] * k;
    }
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let k = -bRad; k <= bRad; k++) {
          const xx = Math.min(width - 1, Math.max(0, x + k));
          const o = (row + xx) * 3;
          const w = wts[k + bRad];
          sr += blSrc[o] * w;
          sg += blSrc[o + 1] * w;
          sb += blSrc[o + 2] * w;
        }
        const o = (row + x) * 3;
        blTmp[o] = sr;
        blTmp[o + 1] = sg;
        blTmp[o + 2] = sb;
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let k = -bRad; k <= bRad; k++) {
          const yy = Math.min(height - 1, Math.max(0, y + k));
          const o = (yy * width + x) * 3;
          const w = wts[k + bRad];
          sr += blTmp[o] * w;
          sg += blTmp[o + 1] * w;
          sb += blTmp[o + 2] * w;
        }
        const o = (y * width + x) * 3;
        fb[o] += sr * 0.58;
        fb[o + 1] += sg * 0.62;
        fb[o + 2] += sb * 0.68;
      }
    }

    // 6c: Pinpoint Y2K diamond lens-glints focused strictly on the hero prismatic glass icosahedron
    const stars: [number, number, number][] = [];
    const minSep2 = sq(Math.min(width, height) * 0.1);
    const cand: { x: number; y: number; l: number }[] = [];
    const sxMin = Math.max(6, Math.floor(toPx(CX3 - 38)));
    const sxMax = Math.min(width - 7, Math.ceil(toPx(CX3 + 38)));
    const syMin = Math.max(6, Math.floor(toPy(CY3 - 42)));
    const syMax = Math.min(height - 7, Math.ceil(toPy(CY3 + 34)));
    for (let y = syMin; y <= syMax; y += 2) {
      for (let x = sxMin; x <= sxMax; x += 2) {
        const idx = y * width + x;
        if (glassHit[idx] < 0.25) continue;
        const l = fb[idx * 3] * 0.3 + fb[idx * 3 + 1] * 0.59 + fb[idx * 3 + 2] * 0.11;
        if (l > 1.05) cand.push({ x, y, l });
      }
    }
    cand.sort((a, b) => b.l - a.l);
    for (const pt of cand) {
      if (stars.length >= 3) break;
      if (stars.every((s) => sq(s[0] - pt.x) + sq(s[1] - pt.y) > minSep2)) {
        stars.push([pt.x, pt.y, clamp01((pt.l - 1.0) / 0.85)]);
      }
    }
    const scalePx = Math.min(width, height) / 360;
    stars.forEach(([sx, sy, st], idx) => {
      const Ln = Math.round((9 + 11 * st) * (idx < 2 ? 1.25 : 0.82) * scalePx);
      for (let y = Math.max(0, sy - Ln); y <= Math.min(height - 1, sy + Ln); y++) {
        for (let x = Math.max(0, sx - Ln); x <= Math.min(width - 1, sx + Ln); x++) {
          const dx = Math.abs(x - sx);
          const dy = Math.abs(y - sy);
          const core = 0.85 * exp(-(dx * dx + dy * dy) / (2.4 * scalePx * scalePx));
          const cross =
            exp(-dy / (0.8 * scalePx)) * clamp01(1 - dx / Ln) +
            exp(-dx / (0.8 * scalePx)) * clamp01(1 - dy / Ln);
          const v = (0.35 + 0.5 * st) * (core + cross * 0.72);
          addFb(x, y, ICE, v * 0.85);
          addFb(x, y, CREAM, v * 0.32);
        }
      }
    });

    // 6d: Filmic highlight shoulder + crisp Y2K LCD scanline texture inside recessed LCD cavities
    const shoulder = (v: number): number => {
      const x = Math.max(0, v);
      return x < 0.82 ? x : 0.82 + 0.18 * (1 - exp(-(x - 0.82) * 4.5));
    };
    const scanPeriod = Math.max(2, Math.round(1.6 * invS));
    for (let py = 0; py < height; py++) {
      const ry = toRy(py);
      const vy = (ry - 120) / 145;
      const isScanRow = py % scanPeriod === 1;
      for (let px = 0; px < width; px++) {
        const rx = toRx(px);
        const vx = (rx - 160) / 185;
        const idx = py * width + px;
        const vig = 1 - 0.18 * clamp01(vx * vx + vy * vy);
        const scan = isScanRow ? (lcdMask[idx] ? 0.88 : 0.985) : 1.0;
        const o = idx * 4;
        const i3 = idx * 3;
        out[o] = Math.round(clamp01(shoulder(fb[i3] * vig * scan)) * 255);
        out[o + 1] = Math.round(clamp01(shoulder(fb[i3 + 1] * vig * scan)) * 255);
        out[o + 2] = Math.round(clamp01(shoulder(fb[i3 + 2] * vig * scan)) * 255);
        out[o + 3] = 255;
      }
    }

    // 6e: Optional sleek studio HUD corner ticks & plate callout (`opts.hud !== false`)
    if (opts.hud !== false) {
      const put = (x: number, y: number, col: RGB, a = 0.9): void => {
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const o = (y * width + x) * 4;
        out[o] = Math.round(out[o] + (col[0] * 255 - out[o]) * a);
        out[o + 1] = Math.round(out[o + 1] + (col[1] * 255 - out[o + 1]) * a);
        out[o + 2] = Math.round(out[o + 2] + (col[2] * 255 - out[o + 2]) * a);
      };
      const m = Math.max(6, Math.round(Math.min(width, height) * 0.022));
      const tickLen = Math.max(8, Math.round(Math.min(width, height) * 0.032));
      for (let i = 0; i < tickLen; i++) {
        for (const [cx, cy, sx, sy] of [
          [m, m, 1, 1],
          [width - 1 - m, m, -1, 1],
          [m, height - 1 - m, 1, -1],
          [width - 1 - m, height - 1 - m, -1, -1],
        ]) {
          put(cx + sx * i, cy, i < tickLen * 0.45 ? LIME : BONDI, 0.85);
          put(cx, cy + sy * i, i < tickLen * 0.45 ? LIME : BONDI, 0.85);
        }
      }
      const capPx = Math.max(5.5, Math.min(width, height) * 0.019);
      const hudOpts: VectorTextOptions = { capHeightPx: capPx, weightFrac: 0.16, trackingFrac: 0.22 };
      const drawHudText = (s: string, x0: number, y0: number, col: RGB, rightAlign = false) => {
        const w = measureVectorTextWidth(s, hudOpts);
        const sx = rightAlign ? x0 - w : x0;
        const pad = Math.ceil(capPx * 0.5 + 2);
        for (let py = Math.max(0, Math.floor(y0 - pad)); py <= Math.min(height - 1, Math.ceil(y0 + capPx * 1.2 + pad)); py++) {
          for (let px = Math.max(0, Math.floor(sx - pad)); px <= Math.min(width - 1, Math.ceil(sx + w + pad)); px++) {
            const d = evalVectorTextSdf(px + 0.5, py + 0.5, sx, y0, s, hudOpts);
            if (d < 1.1) {
              const a = (1 - sstep(-0.6, 0.6, d)) * 0.82;
              if (a > 0.01) put(px, py, col, a);
            }
          }
        }
      };
      drawHudText('SAKUGRA AMP // ICOSA HEART FM', m + tickLen + 5, m + 1, ICE, false);
      drawHudText('A02 // Y2K-SOLAR', width - 1 - m - tickLen - 5, m + 1, LIME, true);
    }

    return out;
  },
};
