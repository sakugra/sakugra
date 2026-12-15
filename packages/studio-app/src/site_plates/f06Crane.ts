/**
 * Hero Plate I: F06 Copperplate Crane-Nib, recomposed as a 4:3 museum plate.
 * Ported from the F06 finalist colophon: a swallow-crane banks across an off-registered riso sun; the far
 * wing and tail are a lit soy-cobalt CAD mesh, the body transmutes rig -> burin along its axis, and the near
 * wing is six engraved calligraphy feathers. Adds an engraved sky, a plate mark, registration targets and
 * bounding-box culling so the 1440x1080 retina plate presses fast. Feathers are cut as burin barbs (slanted,
 * rib-swelled, cross-hatched barbules in shadow, paper rachis); the rig -> burin transition runs through
 * flick-and-dot work; a cobalt compass arc with degree ticks records how the feather fan was laid out.
 * Pure SDF math, zero AI pixels.
 */
import { PI, atan2, exp, sin } from '@sakugra/contracts';
import { aa, clamp01, hairline, makeVnoise, newDrums, plateFurniture, press, smooth, vellum, type PressedPlate } from './ink.ts';

type P3 = readonly [number, number, number];
type Tri = readonly [number, number, number];

// ---- Geometry (bird units, centre 0, y down; z only lights the mesh facets) -------------------------------

const WING_V: readonly P3[] = [
  [0.09, -0.05, 0.02], [0.0, 0.03, 0.0], [-0.13, -0.045, 0.05], [-0.1, 0.075, -0.01], [-0.25, 0.085, -0.02],
  [-0.425, 0.045, 0.0], [-0.27, -0.035, 0.04], [-0.06, 0.09, 0.03], [-0.035, 0.125, 0.0], [-0.175, 0.15, 0.04],
  [-0.165, 0.22, 0.0], [-0.09, 0.235, 0.03], [-0.365, 0.305, -0.02], [-0.205, 0.405, -0.02],
];
const WING_T: readonly Tri[] = [
  [0, 2, 1], [1, 2, 3], [2, 6, 4], [2, 4, 3], [6, 5, 4],
  [7, 9, 10], [7, 10, 8], [8, 10, 11], [9, 12, 10], [10, 13, 11],
];
const BODY_V: readonly P3[] = [
  [0.34, -0.165, 0.0], [0.25, -0.148, 0.02], [0.252, -0.12, 0.0], [0.205, -0.142, 0.04], [0.2, -0.085, 0.0],
  [0.12, -0.075, 0.06], [0.155, 0.0, 0.0], [0.03, 0.01, 0.06], [0.065, 0.085, 0.0], [-0.06, 0.09, 0.03], [-0.035, 0.125, 0.0],
];
const BODY_T: readonly Tri[] = [[0, 1, 2], [1, 3, 2], [3, 4, 2], [3, 5, 4], [5, 6, 4], [5, 7, 6], [7, 8, 6], [7, 9, 8], [9, 10, 8]];

const TAIL_U = -0.05;
const TAIL_V = 0.11;
const AXL = Math.sqrt(0.39 * 0.39 + 0.275 * 0.275);
const AX = 0.39 / AXL;
const AY = -0.275 / AXL;
const EYE_U = 0.232; // the crane's own eye: a tiny paper dot on the head
const EYE_V = -0.133;

const FEATHERS: readonly (readonly number[])[] = [
  [0.15, -0.085, 0.215, -0.27, 0.075, -0.425, 0.04],
  [0.125, -0.065, 0.15, -0.27, -0.03, -0.405, 0.04],
  [0.1, -0.05, 0.085, -0.24, -0.12, -0.355, 0.038],
  [0.075, -0.035, 0.03, -0.2, -0.19, -0.285, 0.036],
  [0.05, -0.02, -0.01, -0.14, -0.23, -0.2, 0.032],
  [0.025, -0.005, -0.03, -0.08, -0.23, -0.12, 0.028],
];
const FN = 14;
const FS = FEATHERS.map(([x0, y0, cx, cy, x1, y1, W]) => {
  const s = new Float64Array((FN + 1) * 5); // x, y, half-width, arc length from the root, unused
  for (let i = 0; i <= FN; i++) {
    const t = i / FN;
    const a = (1 - t) * (1 - t);
    const b = 2 * t * (1 - t);
    const c = t * t;
    s.set([a * x0 + b * cx + c * x1, a * y0 + b * cy + c * y1, W * sin(PI * (0.12 + 0.88 * t)), 0, 0], i * 5);
    if (i > 0) s[i * 5 + 3] = s[i * 5 - 2] + Math.hypot(s[i * 5] - s[i * 5 - 5], s[i * 5 + 1] - s[i * 5 - 4]);
  }
  return s;
});

const SUN_U = 0.06;
const SUN_V = 0.0;
const SUN_R = 0.27;
const MIS_U = 0.0035; // vermilion drum off-register vs the key plate
const MIS_V = 0.0025;
const SQ = Math.SQRT1_2;
const DOT = 0.0105;
const SC = 0.9659258262890683; // cos 15deg: cobalt screen at 15deg, vermilion at 45deg, no moire
const SS = 0.25881904510252074;
const VR = 0.0085;
const VR0 = 0.0042;
const GAP = 0.0115;
const HALO = 0.011;
const FGAP = 0.0045;
const BARB = 0.0078; // barb pitch along the shaft (bird units)
const SLANT = 1.35; // barbs sweep toward the tip
const BARB_N = BARB / Math.sqrt(1 + SLANT * SLANT); // pitch across the barbs (~4px at 1080)
const XGAP = 0.0046; // barbule cross-hatch pitch, parallel to the shaft
const DASH = 0.009; // flick-and-dot period along the body axis
// Compass the engraver swung from the shoulder to lay out the feather fan (cobalt construction drum).
const PIV_U = 0.09;
const PIV_V = -0.045;
const ARC_R = 0.405;
const TIP_A = FEATHERS.map((f) => atan2(f[5] - PIV_V, f[4] - PIV_U));
const ARC_A0 = Math.min(...TIP_A) - 0.12;
const ARC_A1 = Math.max(...TIP_A) + 0.12;

const bodyT = (u: number, v: number): number => smooth(0.08, 0.3, (u - TAIL_U) * AX + (v - TAIL_V) * AY);

const tones = (V: readonly P3[], T: readonly Tri[]): number[] =>
  T.map(([a, b, c]) => {
    const ax = V[b][0] - V[a][0], ay = V[b][1] - V[a][1], az = V[b][2] - V[a][2];
    const bx = V[c][0] - V[a][0], by = V[c][1] - V[a][1], bz = V[c][2] - V[a][2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) * (nz < 0 ? -1 : 1);
    const lam = (-0.45 * nx - 0.6 * ny + 0.66 * nz) / l;
    return Math.min(0.8, Math.max(0.08, 0.08 + 1.4 * (0.86 - lam)));
  });
const WING_TONE = tones(WING_V, WING_T);
const BODY_TONE = tones(BODY_V, BODY_T);

// ---- Bounding boxes for culling: [u0, v0, u1, v1] ---------------------------------------------------------

type Box = readonly [number, number, number, number];
const boxOf = (pts: readonly (readonly number[])[], pad = 0): Box => {
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const p of pts) {
    u0 = Math.min(u0, p[0] - pad);
    v0 = Math.min(v0, p[1] - pad);
    u1 = Math.max(u1, p[0] + pad);
    v1 = Math.max(v1, p[1] + pad);
  }
  return [u0, v0, u1, v1];
};
const WING_BOX = boxOf(WING_V);
const BODY_BOX = boxOf(BODY_V);
const FEATHER_BOX = FS.map((s) => {
  const pts: number[][] = [];
  for (let i = 0; i <= FN; i++) pts.push([s[i * 5], s[i * 5 + 1]]);
  return boxOf(pts, Math.max(...FEATHERS.map((f) => f[6])));
});
/** Lower bound of the Euclidean distance from (u, v) to a box (0 inside). */
const boxDist = (u: number, v: number, b: Box): number => Math.max(b[0] - u, u - b[2], b[1] - v, v - b[3], 0);

// ---- SDF samplers -----------------------------------------------------------------------------------------

function segD2(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const wx = x - ax;
  const wy = y - ay;
  const h = clamp01((wx * ex + wy * ey) / (ex * ex + ey * ey));
  const dx = wx - ex * h;
  const dy = wy - ey * h;
  return dx * dx + dy * dy;
}

function triSdf(x: number, y: number, a: P3, b: P3, c: P3): number {
  const d = Math.min(segD2(x, y, a[0], a[1], b[0], b[1]), segD2(x, y, b[0], b[1], c[0], c[1]), segD2(x, y, c[0], c[1], a[0], a[1]));
  const c1 = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
  const c2 = (c[0] - b[0]) * (y - b[1]) - (c[1] - b[1]) * (x - b[0]);
  const c3 = (a[0] - c[0]) * (y - c[1]) - (a[1] - c[1]) * (x - c[0]);
  const inside = (c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0);
  return inside ? -Math.sqrt(d) : Math.sqrt(d);
}

const FAR = 1e3;
// Mesh sample: coverage, union sdf, nearest-edge distance, facet density, nearest-vertex distance.
const M = new Float64Array(5);
function mesh(V: readonly P3[], T: readonly Tri[], TONE: readonly number[], x: number, y: number, px: number): void {
  let cov = 0;
  let dU = Infinity;
  let dE = Infinity;
  let tone = 0;
  let dV = Infinity;
  for (let k = 0; k < T.length; k++) {
    const t = T[k];
    const d = triSdf(x, y, V[t[0]], V[t[1]], V[t[2]]);
    cov += aa(d, px);
    if (d < dU) {
      dU = d;
      tone = TONE[k];
    }
    if (Math.abs(d) < dE) dE = Math.abs(d);
  }
  for (const p of V) {
    const dx = x - p[0];
    const dy = y - p[1];
    if (dx * dx + dy * dy < dV) dV = dx * dx + dy * dy;
  }
  M[0] = Math.min(1, cov);
  M[1] = dU;
  M[2] = dE;
  M[3] = tone;
  M[4] = Math.sqrt(dV);
}
const meshFar = (): void => {
  M[0] = 0;
  M[1] = FAR;
  M[2] = FAR;
  M[3] = 0;
  M[4] = FAR;
};

function rigInk(x: number, y: number, px: number): number {
  const hu = (x * SC + y * SS) / DOT;
  const hv = (y * SC - x * SS) / DOT;
  const fu = hu - Math.round(hu);
  const fv = hv - Math.round(hv);
  const fill = aa((Math.sqrt(fu * fu + fv * fv) - 0.56 * Math.sqrt(M[3])) * DOT, px);
  const wire = Math.max(hairline(M[2], 0.0014, px), fill);
  return Math.max(M[0] * wire, hairline(M[1], 0.0022, px), aa(M[4] - VR, px));
}

const F = new Float64Array(4); // sdf, half-width, signed lateral offset, arc length
function feather(s: Float64Array, x: number, y: number): void {
  let best = Infinity;
  let bw = 1;
  let bs = 0;
  let ba = 0;
  for (let i = 0; i < FN; i++) {
    const o = i * 5;
    const ax = s[o];
    const ay = s[o + 1];
    const ex = s[o + 5] - ax;
    const ey = s[o + 6] - ay;
    const wx = x - ax;
    const wy = y - ay;
    const ee = ex * ex + ey * ey;
    const h = clamp01((wx * ex + wy * ey) / ee);
    const dx = wx - ex * h;
    const dy = wy - ey * h;
    const w = s[o + 2] + (s[o + 7] - s[o + 2]) * h;
    const d = Math.sqrt(dx * dx + dy * dy) - w;
    if (d < best) {
      const l = Math.sqrt(ee);
      best = d;
      bw = w;
      bs = (ex * wy - ey * wx) / l;
      ba = s[o + 3] + h * l;
    }
  }
  F[0] = best;
  F[1] = bw;
  F[2] = bs;
  F[3] = ba;
}

/** Cobalt compass arc over the feather tips: 2deg / 10deg ticks and a long tick on every feather axis. */
function compass(u: number, v: number, px: number): number {
  const cu = u - PIV_U;
  const cv = v - PIV_V;
  const cr = Math.sqrt(cu * cu + cv * cv);
  if (Math.abs(cr - ARC_R) > 0.04) return 0;
  const th = atan2(cv, cu);
  const span = aa((ARC_A0 - th) * cr, px) * aa((th - ARC_A1) * cr, px);
  if (span === 0) return 0;
  const tick = (step: number, r1: number, h: number): number => {
    const k = Math.round(th / step);
    return hairline((th - k * step) * cr, h, px) * aa(ARC_R - cr, px) * aa(cr - ARC_R - r1, px);
  };
  let c = Math.max(hairline(cr - ARC_R, 0.0008, px), hairline(cr - ARC_R - 0.011, 0.0004, px), tick(PI / 90, 0.007, 0.0004), tick(PI / 18, 0.016, 0.0006));
  for (const a of TIP_A) c = Math.max(c, hairline((th - a) * cr, 0.0007, px) * aa(Math.abs(cr - ARC_R - 0.006) - 0.024, px));
  return c * span;
}

const noise = makeVnoise(0xf006);

// ---- Plate composition ------------------------------------------------------------------------------------

const ZOOM = 0.86; // bird units -> plate units (plate height = 1)
const BIRD_CU = -0.0425; // bird bbox centre lands on the plate centre
const BIRD_CV = -0.01;

/** Press F06 at `width x height` (4:3; the site ships 1440x1080). `cull: false` is the reference path for benchmarks. */
export function renderF06CranePlate(width = 1440, height = 1080, opts: { cull?: boolean } = {}): PressedPlate {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) throw new RangeError(`renderF06CranePlate: bad size ${width}x${height}`);
  const cull = opts.cull ?? true;
  const d = newDrums(width, height);
  const ppx = 1 / height; // plate-unit pixel
  const px = ppx / ZOOM; // bird-unit pixel
  const hu = width / height / 2;
  const reach = HALO + VR + 3 * px; // past this every layer's coverage is exactly 0
  const fur = new Float64Array(3);
  const skyU = hu - 0.085;
  const skyV = 0.5 - 0.085;

  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const pu = (i + 0.5 - width / 2) * ppx;
      const pv = (j + 0.5 - height / 2) * ppx;
      const u = pu / ZOOM + BIRD_CU;
      const v = pv / ZOOM + BIRD_CV;
      const k0 = j * width + i;
      d.shade[k0] = vellum(noise, (pu + hu) * 0.75, (pv + 0.5) * 0.75);

      plateFurniture(pu, pv, hu, ppx, fur);
      let cob = fur[1];
      const red0 = fur[2];

      // Engraved sky: ruled lines that thin from zenith to the horizon, knocked out around the sun.
      const su = u - SUN_U;
      const sv = v - SUN_V;
      const sr = Math.sqrt(su * su + sv * sv);
      const lineV = pv / 0.0105;
      const skyH = 0.0002 + 0.0012 * clamp01((0.28 - pv) / 0.72);
      let ink =
        hairline((lineV - Math.round(lineV)) * 0.0105, skyH, ppx) *
        aa(Math.abs(pu) - skyU, ppx) * aa(Math.abs(pv) - skyV, ppx) * aa(pv - 0.28, ppx) * aa(SUN_R + 0.055 - sr, px);
      ink = Math.max(ink, fur[0]);

      // Vermilion drum: off-registered sun + 45deg halftone glow; registered key limb rule.
      const ru = su - MIS_U;
      const rv = sv - MIS_V;
      const rr = Math.sqrt(ru * ru + rv * rv);
      let red = aa(rr - SUN_R, px);
      if (rr > SUN_R - px && rr < SUN_R + 0.11) {
        // glow screen stops where dots would shrink below a pixel (no stray specks across the rag)
        const g = 0.62 * exp(-(rr - SUN_R) / 0.028);
        const qu = ((ru + rv) * SQ) / DOT;
        const qv = ((rv - ru) * SQ) / DOT;
        const fu = qu - Math.round(qu);
        const fv = qv - Math.round(qv);
        red = Math.max(red, aa(Math.sqrt(fu * fu + fv * fv) * DOT - DOT * 0.56 * Math.sqrt(g), px));
      }
      ink = Math.max(ink, hairline(sr - SUN_R, 0.0016, px));
      cob = Math.max(cob, compass(u, v, px));

      // Layer 1: far wing + tail, pure cobalt rig.
      if (cull && boxDist(u, v, WING_BOX) > reach) meshFar();
      else mesh(WING_V, WING_T, WING_TONE, u, v, px);
      const dWing = Math.min(M[1], M[4] - VR);
      let kn = aa(dWing - HALO, px);
      ink *= 1 - kn;
      cob = Math.max(cob * (1 - kn), rigInk(u, v, px));
      cob *= 1 - aa(M[4] - VR0, px);

      // Layer 2: body, rig at the tail transmutes into burin lines that swell solid toward the head.
      if (cull && boxDist(u, v, BODY_BOX) > reach) meshFar();
      else mesh(BODY_V, BODY_T, BODY_TONE, u, v, px);
      const dBody = Math.min(M[1], M[4] - VR);
      kn = aa(dBody - HALO, px);
      ink *= 1 - kn;
      cob *= 1 - kn;
      const t = bodyT(u, v);
      const lat = (u - TAIL_U) * -AY + (v - TAIL_V) * AX;
      const dc = lat - Math.round(lat / GAP) * GAP;
      if (M[0] > 0) {
        // Burin lines swell toward the head but never close up; through the transition they break into
        // flicks with lozenge dots between them, and the head/neck gets a crossing family for depth.
        const al = (u - TAIL_U) * AX + (v - TAIL_V) * AY;
        const on = 0.3 + 0.9 * smooth(0.1, 0.32, t);
        const df = al / DASH - Math.floor(al / DASH);
        const lines = hairline(dc, GAP * Math.min(0.44, 0.06 + 0.58 * t), px) * aa((Math.abs(df - 0.5) - on / 2) * DASH, px);
        const mid = smooth(0.05, 0.18, t) * (1 - smooth(0.3, 0.5, t));
        const dl = lat - (Math.round(lat / GAP - 0.5) + 0.5) * GAP;
        const da = (df - Math.round(df)) * DASH;
        const dot = mid > 0 ? aa(Math.sqrt(dl * dl + da * da) - 0.0013 * mid, px) : 0;
        const xl = (lat * 0.5 + al * 0.866) / (GAP * 0.9);
        const cross = hairline((xl - Math.round(xl)) * GAP * 0.9, GAP * 0.9 * 0.2 * smooth(0.55, 0.95, t), px);
        ink = Math.max(ink, M[0] * Math.max(lines, dot, cross) * smooth(0.02, 0.25, t));
      }
      cob = Math.max(cob, rigInk(u, v, px) * (1 - t));
      const eu = u - EYE_U;
      const ev = v - EYE_V;
      const hole = Math.max(aa(M[4] - VR0, px) * (1 - t), aa(Math.sqrt(eu * eu + ev * ev) - 0.0075, px));
      ink *= 1 - hole;
      cob *= 1 - hole;

      // Layer 3: near wing, engraved feathers back to front, each cut free by a paper gap.
      let dF = Infinity;
      for (let k = FS.length - 1; k >= 0; k--) {
        if (cull && boxDist(u, v, FEATHER_BOX[k]) > reach) continue;
        feather(FS[k], u, v);
        const fd = F[0];
        if (fd < dF) dF = fd;
        if (fd > FGAP + px) continue;
        kn = aa(fd - FGAP, px);
        ink *= 1 - kn;
        cob *= 1 - kn;
        // Burin barbs: slanted toward the tip, curling at the vane edge, swelling mid-vane (rib modulation),
        // heavier on the shadowed trailing vane and toward the root; barbule cross-hatch only in deep shadow;
        // a paper rachis with a keyline. Line half-widths stay under half their pitch: no solid cutouts.
        const lat = F[2];
        const al = Math.abs(lat);
        const n = clamp01(al / F[1]);
        const tf = F[3] / FS[k][FN * 5 + 3];
        const lit = clamp01((-lat / F[1] + 0.1) / 1.1);
        const shade = clamp01(0.18 + 0.55 * (1 - lit) + 0.3 * (1 - tf) * (1 - tf) + 0.05 * k);
        const ph = (F[3] - SLANT * al - 0.5 * al * n) / BARB;
        const rib = 0.35 + 0.65 * sin(PI * (0.1 + 0.8 * n));
        let fi = hairline((ph - Math.round(ph)) * BARB_N, BARB_N * (0.08 + 0.34 * shade) * rib, px);
        const xd = lat - Math.round(lat / XGAP) * XGAP;
        fi = Math.max(fi, hairline(xd, XGAP * 0.22 * smooth(0.5, 0.95, shade), px));
        const rw = 0.0026 * (1 - 0.75 * tf);
        fi = Math.max(fi * aa(rw + 0.0009 - al, px), hairline(al - rw, 0.0006, px));
        ink = Math.max(ink, aa(fd, px) * fi, hairline(fd, 0.0016, px));
      }

      // The whole bird knocks the sun out; riso drum mottle on vermilion and cobalt.
      red *= 1 - aa(Math.min(dWing, dBody, dF) - HALO, px);
      red *= 1 - 0.12 * noise(u * 90 + 3.3, v * 90 + 5.1);
      cob *= 1 - 0.1 * noise(u * 90 + 41.7, v * 90 + 17.2);

      d.red[k0] = Math.max(red, red0);
      d.cob[k0] = cob;
      d.ink[k0] = ink;
    }
  }
  return press(width, height, d);
}
