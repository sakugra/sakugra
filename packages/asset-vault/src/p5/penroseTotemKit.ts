/**
 * P5 Isometric Penrose Totem kit (F31 vector surrealism). Painter's-algorithm flat vector plate
 * authored on a 720x900 design canvas: iso brick plinth with mortar coursing, an impossible 3-bar
 * Penrose brick loop, watcher eyeball orbs, ringed striped planets, an emerald vine and a flaming
 * chalice. Every layer paints the crisp 2.5px-stroked poster AND a multi-part `CartridgeGbuffer`
 * (flat / pattern diffuse, part ids, interior crease = stroke coverage). `phase` 0..1 loops seamlessly.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only.
 */
import {
  TAU, atan2, cos, sin, drawIsoBrickRgba, evalPenroseTriangleBarSdf, fillAndStrokeSdfRgba, isoBrickFaces,
  sdPolyFlat, strokeSdfLayer, type IsoBrick, type PosterFill, type PosterRgb,
} from '@sakugra/contracts';
import type { CartridgeGbuffer } from '@sakugra/pixel-renderer';

export const PENROSE_PART = { BG: 0, PLINTH: 1, BAR_A: 2, BAR_B: 3, BAR_C: 4, EYE: 5, IRIS: 6, PLANET: 7, RING: 8, VINE: 9, LEAF: 10, CHALICE: 11, FLAME: 12 } as const;

const INK: PosterRgb = [8, 8, 13], CREAM: PosterRgb = [255, 246, 224], PINK: PosterRgb = [255, 181, 208], MINT: PosterRgb = [52, 209, 162];
const BUTTER: PosterRgb = [255, 240, 153], COBALT: PosterRgb = [36, 71, 232], DEEP: PosterRgb = [22, 48, 158], CORAL: PosterRgb = [255, 107, 94];
const CRIMSON: PosterRgb = [224, 25, 63], GOLD: PosterRgb = [255, 201, 60], EMERALD: PosterRgb = [18, 184, 134], HALO: PosterRgb = [20, 24, 56];

/** Declarative layout (design px, 720x900) shared by the renderer, tests and docs. */
export function buildPenroseTotemSpec() {
  return {
    design: { w: 720, h: 900 },
    strokePx: 2.5,
    palette: { INK, CREAM, PINK, MINT, BUTTER, COBALT, DEEP, CORAL, CRIMSON, GOLD, EMERALD, HALO },
    parts: PENROSE_PART,
    halo: { x: 360, y: 470, r: 300 },
    plinth: { cx: 360, cy: 695, scale: 46, bricks: [{ x: -1.5, y: -1.5, z: -1, sx: 3, sy: 3, sz: 1 }, { x: -1, y: -1, z: 0, sx: 2, sy: 2, sz: 1.2 }] as readonly IsoBrick[] },
    penrose: { cx: 360, cy: 520, size: 400, barFrac: 0.2, colors: [PINK, MINT, BUTTER] as readonly PosterRgb[], coursePx: 14, brickPx: 26, mortarPx: 1.7 },
    eyes: [{ x: 360, y: 520, r: 38, seed: 0 }, { x: 600, y: 300, r: 30, seed: 2.1 }, { x: 118, y: 724, r: 26, seed: 4.2 }],
    planets: [
      { x: 140, y: 250, r: 46, tilt: -0.35, a: COBALT, b: CORAL, bands: 3.5 },
      { x: 604, y: 700, r: 34, tilt: 0.4, a: CORAL, b: BUTTER, bands: 2.5 },
    ],
    vine: { from: [168, 650] as const, to: [342, 292] as const, amp: 18, waves: 3, width: 6, leaves: [0.14, 0.32, 0.5, 0.68, 0.86] },
    chalice: { dy: 27, flicker: 0.08 },
  };
}
export type PenroseTotemSpec = ReturnType<typeof buildPenroseTotemSpec>;

type Sd = (x: number, y: number) => number;
const len = (x: number, y: number): number => Math.sqrt(x * x + y * y);
function bounds(p: readonly number[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  return [x0, y0, x1, y1];
}
function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay, t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12)));
  return len(wx - ex * t, wy - ey * t);
}

/** Optional choreography; every default reproduces the original looping poster byte for byte. */
export interface PenroseTotemOpts {
  /** 0..1 seamless loop (mortar crawl, vine sway, iris wander, planet bands, flame flicker). */
  phase?: number;
  /** Camera: px per design px + offset (default contain-fit). Outlines stay 2.5 px at any `k`. */
  view?: { k: number; ox: number; oy: number };
  /** 0..1 course-by-course laying of the Penrose loop, bar A then B then C, brick by brick (default 1). */
  build?: number;
  /** 0..1 vine growth from the plinth up to the chalice (default 1). */
  vine?: number;
  /** Planet orbit about the halo centre, radians (default 0). */
  orbit?: number;
  /** Per-eye iris offset in -1..1 (default: phase wander); `[0, 0]` stares straight at the viewer. */
  gaze?: (eye: number) => readonly [number, number];
  /** Per-eye lid closure 0 (open) .. 1 (shut). */
  lids?: readonly number[];
  /** Chalice flame scale (0 = unlit, default 1). */
  flame?: number;
  /** Anti-aliased brick mortar on the Penrose bars (default false: nearest-sample poster mortar). */
  aaMortar?: boolean;
}

/** Course rows of a Penrose bar (design space, 2 px sampling, cached): row span and each row's `u` extent. */
const ROWS = new Map<number, { r0: number; r1: number; umin: number[]; umax: number[] }>();
function barRows(bar: number, sd: Sd, ax: number, ay: number, cp: number, x0: number, y0: number, x1: number, y1: number) {
  let R = ROWS.get(bar);
  if (R) return R;
  const hit: [number, number][] = [];
  for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) if (sd(x, y) < 0) hit.push([Math.floor((-ay * x + ax * y) / cp), ax * x + ay * y]);
  const r0 = hit.reduce((m, h) => Math.min(m, h[0]), Infinity), r1 = hit.reduce((m, h) => Math.max(m, h[0]), -Infinity), umin = Array<number>(r1 - r0 + 1).fill(Infinity), umax = umin.map(() => -Infinity);
  for (const [r, u] of hit) { umin[r - r0] = Math.min(umin[r - r0], u); umax[r - r0] = Math.max(umax[r - r0], u); }
  ROWS.set(bar, (R = { r0, r1, umin, umax }));
  return R;
}

export function renderPenroseTotemGbuffer(w: number, h: number, opts: PenroseTotemOpts = {}): CartridgeGbuffer & { posterRgba: Uint8Array } {
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) throw new Error(`renderPenroseTotemGbuffer: bad size ${w}x${h}`);
  const S = buildPenroseTotemSpec(), P = PENROSE_PART, phase = opts.phase ?? 0, ph = phase * TAU;
  const fit = Math.min(w / S.design.w, h / S.design.h);
  const { k, ox, oy } = opts.view ?? { k: fit, ox: (w - S.design.w * fit) / 2, oy: (h - S.design.h * fit) / 2 };
  const n = w * h, posterRgba = new Uint8Array(n * 4), diffuseRgba = new Uint8Array(n * 4), partIds = new Uint8Array(n), crease = new Uint8Array(n);
  for (let i = 0; i < n; i++) { posterRgba.set(INK, i * 4); posterRgba[i * 4 + 3] = 255; }

  /** Gbuffer only (px space): inside -> part + diffuse (crease reset to own stroke); halo -> max crease. */
  const mark = (part: number, x0: number, y0: number, x1: number, y1: number, sd: Sd, fill: PosterFill): void => {
    for (let y = Math.max(0, Math.floor(y0 - 2)); y < Math.min(h, Math.ceil(y1 + 2)); y++) {
      for (let x = Math.max(0, Math.floor(x0 - 2)); x < Math.min(w, Math.ceil(x1 + 2)); x++) {
        const d = sd(x + 0.5, y + 0.5);
        if (d > 2) continue;
        const i = y * w + x, s = Math.round(strokeSdfLayer(d, S.strokePx) * 255);
        if (d < 0) {
          partIds[i] = part;
          diffuseRgba.set(typeof fill === 'function' ? fill(x + 0.5, y + 0.5) : fill, i * 4);
          diffuseRgba[i * 4 + 3] = 255;
          crease[i] = s;
        } else if (s > crease[i]) crease[i] = s;
      }
    }
  };
  const X = (x: number): number => ox + x * k, Y = (y: number): number => oy + y * k;
  /** Design-space layer: poster fill + 2.5px stroke, then gbuffer mark (`part` 0 = poster only). */
  const shape = (part: number, x0: number, y0: number, x1: number, y1: number, sdD: Sd, fillD: PosterFill, stroke: PosterRgb | null = INK): void => {
    const sd: Sd = (x, y) => sdD((x - ox) / k, (y - oy) / k) * k;
    const fill: PosterFill = typeof fillD === 'function' ? (x, y) => fillD((x - ox) / k, (y - oy) / k) : fillD;
    fillAndStrokeSdfRgba(posterRgba, w, h, X(x0), Y(y0), X(x1), Y(y1), sd, { fill, stroke, strokeWidthPx: S.strokePx });
    if (part) mark(part, X(x0), Y(y0), X(x1), Y(y1), sd, fill);
  };
  const circle = (part: number, cx: number, cy: number, r: number, fill: PosterFill, stroke: PosterRgb | null = INK): void =>
    shape(part, cx - r, cy - r, cx + r, cy + r, (x, y) => len(x - cx, y - cy) - r, fill, stroke);
  const poly = (part: number, p: readonly number[], fill: PosterFill, stroke: PosterRgb | null = INK): void => {
    const [x0, y0, x1, y1] = bounds(p);
    shape(part, x0, y0, x1, y1, (x, y) => sdPolyFlat(x, y, p), fill, stroke);
  };

  circle(P.BG, S.halo.x, S.halo.y, S.halo.r, HALO, null);

  // Ringed striped planets: back ring, banded sphere, front ring clipped to the disc's lower half.
  const oc = cos(opts.orbit ?? 0), os = sin(opts.orbit ?? 0), hx = S.halo.x, hy = S.halo.y;
  for (const p0 of S.planets) {
    const pl = opts.orbit ? { ...p0, x: hx + (p0.x - hx) * oc - (p0.y - hy) * os, y: hy + (p0.x - hx) * os + (p0.y - hy) * oc } : p0;
    const ct = cos(pl.tilt), st = sin(pl.tilt), R = pl.r * 1.6, tk = pl.r * 0.3, e = 0.28, ext = R + tk;
    const lu = (x: number, y: number): number => (x - pl.x) * ct + (y - pl.y) * st, lv = (x: number, y: number): number => -(x - pl.x) * st + (y - pl.y) * ct;
    const ring: Sd = (x, y) => { const u = lu(x, y), v = lv(x, y), q = len(u, v / e) || 1e-6; return (Math.abs(q - R) - tk) / (len(u, v / (e * e)) / q || 1); };
    const ringFill: PosterFill = (x, y) => (Math.floor(len(lu(x, y), lv(x, y) / e) / (pl.r * 0.2)) & 1 ? GOLD : BUTTER);
    shape(P.RING, pl.x - ext, pl.y - ext, pl.x + ext, pl.y + ext, ring, ringFill, CREAM);
    circle(P.PLANET, pl.x, pl.y, pl.r, (x, y) => {
      const dx = lu(x, y) / pl.r, dy = lv(x, y) / pl.r;
      return Math.floor((dy / Math.sqrt(Math.max(1e-3, 1 - dx * dx)) + 1) * pl.bands + phase * 2) & 1 ? pl.a : pl.b;
    }, CREAM);
    circle(P.PLANET, pl.x - pl.r * 0.38, pl.y - pl.r * 0.42, pl.r * 0.15, CREAM, null);
    shape(P.RING, pl.x - ext, pl.y - ext, pl.x + ext, pl.y + ext, (x, y) => Math.max(ring(x, y), len(x - pl.x, y - pl.y) - pl.r, -lv(x, y)), ringFill, CREAM);
  }

  // Iso brick plinth (running-bond mortar on both side faces).
  const pc = S.plinth, pcx = X(pc.cx), pcy = Y(pc.cy), psc = pc.scale * k;
  for (const b of pc.bricks) {
    drawIsoBrickRgba(posterRgba, w, h, b, pcx, pcy, psc, {
      top: PINK, left: COBALT, right: CORAL, strokeWidthPx: S.strokePx, mortar: { rgb: INK, coursePx: 12 * k, brickPx: 24 * k, linePx: Math.max(1, 1.7 * k) },
    });
    const f = isoBrickFaces(b, pcx, pcy, psc);
    for (const [face, c] of [[f.left, COBALT], [f.right, CORAL], [f.top, PINK]] as const) {
      const [x0, y0, x1, y1] = bounds(face);
      mark(P.PLINTH, x0, y0, x1, y1, (x, y) => sdPolyFlat(x, y, face), c);
    }
  }

  // Impossible 3-bar Penrose loop; mortar courses run along each bar and crawl with `phase`.
  const pr = S.penrose, hgt = (pr.size * Math.sqrt(3)) / 2, s3 = Math.sqrt(3) / 2;
  const dirs = [[1, 0], [-0.5, -s3], [-0.5, s3]] as const, build = opts.build ?? 1, cp = pr.coursePx, bp = pr.brickPx, mp = pr.mortarPx;
  const bx0 = pr.cx - pr.size / 2, by0 = pr.cy - (hgt * 2) / 3, bx1 = pr.cx + pr.size / 2, by1 = pr.cy + hgt / 3;
  for (let bar = 0; bar < 3; bar++) {
    const [ax, ay] = dirs[bar], col = pr.colors[bar], crawl = phase * bp, pb = build * 3 - bar;
    const sdBar: Sd = (x, y) => evalPenroseTriangleBarSdf(x, y, pr.cx, pr.cy, pr.size, bar, pr.barFrac);
    const shift = (row: number): number => crawl + (row & 1 ? bp / 2 : 0);
    const fill: PosterFill = (x, y) => {
      const v = -ay * x + ax * y, row = Math.floor(v / cp), mv = v - row * cp, u = ax * x + ay * y + crawl + (row & 1 ? bp / 2 : 0), mu = u - Math.floor(u / bp) * bp;
      if (!opts.aaMortar) return mv < mp || mu < mp ? INK : col;
      const sd = Math.min(Math.abs(mv - mp / 2), cp + mp / 2 - mv, Math.abs(mu - mp / 2), bp + mp / 2 - mu) - mp / 2, a = Math.max(0, Math.min(1, 0.5 - sd * k));
      return a ? [col[0] + (INK[0] - col[0]) * a, col[1] + (INK[1] - col[1]) * a, col[2] + (INK[2] - col[2]) * a] : col;
    };
    if (pb >= 1) { shape(P.BAR_A + bar, bx0, by0, bx1, by1, sdBar, fill); continue; }
    // Blueprint ghost of the unlaid bar, then the laid courses (top row last, its bricks popping in along the bar).
    fillAndStrokeSdfRgba(posterRgba, w, h, X(bx0), Y(by0), X(bx1), Y(by1), (x, y) => sdBar((x - ox) / k, (y - oy) / k) * k, { fill: null, stroke: DEEP, strokeWidthPx: S.strokePx, opacity: 0.85 });
    if (pb <= 0) continue;
    const R = barRows(bar, sdBar, ax, ay, cp, bx0, by0, bx1, by1), n = R.r1 - R.r0 + 1, c = pb * n, row = R.r1 - Math.floor(c), fr = c - Math.floor(c);
    const ui = row - R.r0, lim = fr > 0 && ui >= 0 ? Math.ceil((R.umin[ui] + fr * (R.umax[ui] - R.umin[ui]) + shift(row)) / bp) * bp : -Infinity;
    shape(P.BAR_A + bar, bx0, by0, bx1, by1, (x, y) => {
      const v = -ay * x + ax * y, u = ax * x + ay * y + shift(row);
      return Math.max(sdBar(x, y), Math.min((row + 1) * cp - v, Math.max(row * cp - v, u - lim)));
    }, fill);
  }

  // Emerald vine winding up the left bar to the chalice: vesica leaves, then a capsule-chain stem.
  const V = S.vine, ex = V.to[0] - V.from[0], ey = V.to[1] - V.from[1], el = len(ex, ey), nx = ey / el, ny = -ex / el;
  const vp = (t: number): [number, number] => { const o = V.amp * sin(t * V.waves * TAU + ph); return [V.from[0] + ex * t + nx * o, V.from[1] + ey * t + ny * o]; };
  const grow = opts.vine ?? 1;
  V.leaves.forEach((t, i) => {
    const sc = grow >= 1 ? 1 : Math.max(0, Math.min(1, (grow - t) / 0.1));
    if (sc <= 0) return;
    const [bx, by] = vp(t), ang = atan2(ey, ex) + (i & 1 ? 0.95 : -0.95), L = (54 - i * 4) * sc, wd = 13 * sc;
    const ca = cos(ang), sa = sin(ang), R = (L * L) / 4 / (2 * wd) + wd / 2, o = R - wd;
    shape(P.LEAF, bx - L, by - L, bx + L, by + L, (x, y) => {
      const u = (x - bx) * ca + (y - by) * sa - L / 2, v = -(x - bx) * sa + (y - by) * ca;
      return Math.max(len(u, v - o), len(u, v + o)) - R;
    }, i % 3 === 2 ? MINT : EMERALD);
  });
  const pts: number[] = [], segs = grow >= 1 ? 32 : Math.ceil(32 * grow);
  for (let i = 0; i <= segs; i++) pts.push(...vp(grow >= 1 ? i / 32 : (i / Math.max(1, segs)) * grow));
  const [vx0, vy0, vx1, vy1] = bounds(pts);
  if (grow > 0) shape(P.VINE, vx0 - V.width, vy0 - V.width, vx1 + V.width, vy1 + V.width, (x, y) => {
    let d = Infinity;
    for (let i = 0; i + 3 < pts.length; i += 2) d = Math.min(d, segDist(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]));
    return d - V.width / 2;
  }, EMERALD);

  // Watcher eyeball orbs: sclera, rayed iris looking around the loop, coral ring, pupil, glints.
  S.eyes.forEach((E, e) => {
    const a = ph + E.seed, g = opts.gaze?.(e), lx = E.x + (g ? g[0] : cos(a)) * E.r * 0.28, ly = E.y + (g ? g[1] : sin(a)) * E.r * 0.2, ir = E.r * 0.56;
    circle(P.EYE, E.x, E.y, E.r, CREAM, GOLD);
    circle(P.IRIS, lx, ly, ir, (x, y) => (Math.floor((atan2(y - ly, x - lx) / TAU) * 24 + 24) & 1 ? COBALT : DEEP));
    circle(P.IRIS, lx, ly, ir * 0.62, CORAL);
    circle(P.IRIS, lx, ly, ir * 0.42, INK, GOLD);
    circle(P.IRIS, lx - ir * 0.32, ly - ir * 0.36, ir * 0.2, CREAM, null);
    // Cobalt lids closing to a lens-shaped aperture (r x r * (1 - lid)).
    const lid = opts.lids?.[e] ?? 0, ay = Math.max(1e-3, E.r * 1.06 * (1 - lid));
    if (lid > 0) shape(P.EYE, E.x - E.r, E.y - E.r, E.x + E.r, E.y + E.r,
      (x, y) => Math.max(len(x - E.x, y - E.y) - E.r, -(len((x - E.x) / (E.r * 1.06), (y - E.y) / ay) - 1) * Math.min(E.r, ay)), DEEP, GOLD);
  });

  // Flaming chalice crowning the Penrose apex.
  const fw = opts.flame ?? 1, dy = S.chalice.dy, fs = (1 + S.chalice.flicker * sin(ph * 2)) * fw, base = 132 + dy;
  const flame = [306, 132, 294, 92, 318, 108, 320, 58, 344, 90, 360, 26, 378, 88, 400, 56, 402, 108, 426, 90, 414, 132];
  const fl = (s: number): number[] => flame.map((v, i) => (i & 1 ? base + (v - 132) * s * fs : 360 + (v - 360) * s * fw));
  if (fw > 0.02) {
    poly(P.FLAME, fl(1), CRIMSON, CREAM);
    poly(P.FLAME, fl(0.68), CORAL);
    poly(P.FLAME, fl(0.44), GOLD);
    poly(P.FLAME, fl(0.2), CREAM, null);
  }
  const cup = [298, 130, 422, 130, 404, 186, 373, 206, 373, 234, 400, 250, 400, 262, 320, 262, 320, 250, 347, 234, 347, 206, 316, 186];
  poly(P.CHALICE, cup.map((v, i) => (i & 1 ? v + dy : v)), (_x, y) => {
    const v = y - dy;
    return v > 146 && v < 162 ? CRIMSON : v > 168 && v < 174 ? COBALT : v > 250 ? CRIMSON : GOLD;
  }, CREAM);
  poly(P.CHALICE, [298, 130 + dy, 422, 130 + dy, 418, 142 + dy, 302, 142 + dy], CRIMSON, CREAM);
  circle(P.CHALICE, 360, 220 + dy, 7, COBALT, CREAM);

  return { width: w, height: h, diffuseRgba, partIds, crease, posterRgba };
}
