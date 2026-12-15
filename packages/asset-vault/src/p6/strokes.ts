/**
 * P6 master reference curves (`visual.vfx.p6_master_strokes`): parametric ornamental and calligraphic
 * `RefStroke`s with analytical stroke-width profiles (copperplate oval + swan-neck S, engraved burin
 * swell, golden-ratio compass spiral, Art Deco stepped sunburst fan), and master-subject
 * `ContourPolylineSet` builders for `founder_bust`, `peony_bouquet`, `penrose_totem` (traced from the p5
 * kit G-buffers), `gothic_vault` (p3 arch proportions) and `swallow_crane` (geometric feather / wing
 * curves). Sets feed `@sakugra/pixel-renderer` `renderContourSparkRevealFrame` directly and are
 * built lazily on first call, so importing this module does no work.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only.
 */
import { DEG2RAD, PI, TAU, atan2, cos, exp, log, sin } from '@sakugra/contracts';
import { extractImageContours, type ContourPolyline, type ContourPolylineSet } from '@sakugra/pixel-renderer';
import { ARCH } from '../p3/architecture.ts';
import { renderPenroseTotemGbuffer } from '../p5/penroseTotemKit.ts';
import { rasterizePeonyGbuffer } from '../p5/peonyStemKit.ts';
import { rasterizeFounderBustGbuffer } from '../p5/founderAtelierBust.ts';

export const PHI = (1 + Math.sqrt(5)) / 2;

export interface RefStroke {
  readonly id: string;
  readonly label: string;
  readonly tags: readonly string[];
  /** `x, y` pairs in a unit design box (`0..1`, y down). */
  readonly points: Float32Array;
  /** Cumulative arc length per point (design units), `cum[0] = 0`. */
  readonly cum: Float32Array;
  readonly length: number;
  readonly closed: boolean;
  /** Analytical stroke width (design units) per point. */
  readonly widths: Float32Array;
  /** Stroke width at arc fraction `s` in `0..1` (linear between samples). */
  widthAt(s: number): number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Burin swell `w(s) = wMax * sin(PI s)^0.7`, the power taken as `exp(0.7 log(.))` (detMath only). */
export function burinSwell(s: number, wMax = 1): number {
  return wMax * exp(0.7 * log(Math.max(1e-6, sin(PI * clamp01(s)))));
}

/** Copperplate shade `w(θ) = w0 |sin(θ - 30°)|`: full on the nib's downstroke, hairline at 30°. */
export function copperplateWidth(theta: number, w0 = 1): number {
  return w0 * Math.abs(sin(theta - 30 * DEG2RAD));
}

/** Cumulative arc length of `x, y` pairs (closing segment excluded). */
export function arcCum(pts: ArrayLike<number>): Float32Array {
  const n = pts.length >> 1, cum = new Float32Array(n);
  let acc = 0;
  for (let i = 1; i < n; i++) {
    acc += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    cum[i] = acc;
  }
  return cum;
}

/**
 * `n` points evenly spaced by arc length along `x, y` pairs (closed curves include the closing
 * segment and do not repeat the first point). Degenerate input returns `n` copies of the first point.
 */
export function resampleArc(pts: ArrayLike<number>, closed: boolean, n: number): Float64Array {
  const m = pts.length >> 1, out = new Float64Array(n * 2);
  if (m === 0) return out;
  const X = (i: number): number => pts[(i % m) * 2], Y = (i: number): number => pts[(i % m) * 2 + 1];
  const segs = closed ? m : m - 1;
  let total = 0;
  for (let i = 0; i < segs; i++) total += Math.hypot(X(i + 1) - X(i), Y(i + 1) - Y(i));
  if (!(total > 1e-12) || n < 2) {
    for (let k = 0; k < n; k++) { out[k * 2] = X(0); out[k * 2 + 1] = Y(0); }
    return out;
  }
  const step = total / (closed ? n : n - 1);
  let seg = 0, segStart = 0, segLen = Math.hypot(X(1) - X(0), Y(1) - Y(0));
  for (let k = 0; k < n; k++) {
    const d = Math.min(total, k * step);
    while (seg < segs - 1 && segStart + segLen < d) {
      segStart += segLen;
      seg++;
      segLen = Math.hypot(X(seg + 1) - X(seg), Y(seg + 1) - Y(seg));
    }
    const f = segLen > 1e-12 ? clamp01((d - segStart) / segLen) : 0;
    out[k * 2] = X(seg) + (X(seg + 1) - X(seg)) * f;
    out[k * 2 + 1] = Y(seg) + (Y(seg + 1) - Y(seg)) * f;
  }
  return out;
}

/** Uniformly scale + centre `x, y` pairs into the `[pad, 1 - pad]` unit box (in place). */
function fitUnit(p: number[], pad = 0.08): number[] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
  }
  const k = (1 - 2 * pad) / Math.max(x1 - x0, y1 - y0, 1e-9), ox = 0.5 - ((x0 + x1) / 2) * k, oy = 0.5 - ((y0 + y1) / 2) * k;
  for (let i = 0; i < p.length; i += 2) { p[i] = p[i] * k + ox; p[i + 1] = p[i + 1] * k + oy; }
  return p;
}

function makeStroke(id: string, label: string, tags: string[], pts: number[], widths: number[], closed: boolean): RefStroke {
  const points = Float32Array.from(pts), cum = arcCum(points), w = Float32Array.from(widths);
  const length = cum[cum.length - 1];
  return {
    id, label, tags, points, cum, length, closed, widths: w,
    widthAt(s: number): number {
      const d = clamp01(s) * length;
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
      const span = cum[hi] - cum[lo];
      return span > 0 ? w[lo] + (w[hi] - w[lo]) * ((d - cum[lo]) / span) : w[lo];
    },
  };
}

/** Cubic Bézier chain: `[p0, c1, c2, p1, c1, c2, p2, ...]` as `[x, y]` pairs; returns samples + tangent angles. */
function bezierChain(ctrl: readonly (readonly [number, number])[], per: number): { pts: number[]; ang: number[] } {
  const pts: number[] = [], ang: number[] = [];
  for (let s = 0; s + 3 < ctrl.length; s += 3) {
    const [a, b, c, d] = [ctrl[s], ctrl[s + 1], ctrl[s + 2], ctrl[s + 3]];
    for (let i = s === 0 ? 0 : 1; i <= per; i++) {
      const t = i / per, u = 1 - t;
      pts.push(u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]);
      const dx = 3 * u * u * (b[0] - a[0]) + 6 * u * t * (c[0] - b[0]) + 3 * t * t * (d[0] - c[0]);
      const dy = 3 * u * u * (b[1] - a[1]) + 6 * u * t * (c[1] - b[1]) + 3 * t * t * (d[1] - c[1]);
      ang.push(atan2(-dy, dx)); // y-up nib angle
    }
  }
  return { pts, ang };
}

// ------------------------------------------------------------------ master strokes

function copperplateOval(): RefStroke {
  const n = 128, a = 0.3, b = 0.48, lean = 35 * DEG2RAD, cl = cos(lean), sl = sin(lean), w0 = 0.07;
  const pts: number[] = [], w: number[] = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * TAU, x = a * cos(th), y = b * sin(th);
    // lean the major axis 35° off vertical toward the right (copperplate 55° slant), y down
    pts.push(0.5 + x * cl + y * sl, 0.5 - x * sl + y * cl);
    w.push(copperplateWidth(th, w0));
  }
  return makeStroke('copperplate_oval', 'Copperplate oval', ['copperplate', 'oval', 'calligraphy', 'closed', 'loop'], fitUnit(pts), w, true);
}

function swanNeck(): RefStroke {
  const { pts, ang } = bezierChain([[0.12, 0.8], [0.04, 0.3], [0.44, 0.1], [0.52, 0.42], [0.6, 0.72], [0.96, 0.66], [0.88, 0.26], [0.84, 0.1], [0.68, 0.12], [0.73, 0.24]], 40);
  return makeStroke('swan_neck_s', 'Flourishing swan-neck S', ['copperplate', 'flourish', 's_curve', 'calligraphy', 'open'], fitUnit(pts), ang.map((a) => copperplateWidth(a, 0.06)), false);
}

function burinLine(): RefStroke {
  const n = 96, pts: number[] = [], w: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    pts.push(0.08 + 0.84 * s, 0.5 - 0.07 * sin(PI * s));
    w.push(burinSwell(s, 0.05));
  }
  return makeStroke('burin_swell', 'Engraved burin swell', ['engraving', 'burin', 'swell', 'line', 'open'], pts, w, false);
}

/** Compass-drawn golden spiral: quarter arcs whose radii shrink by `1/PHI`, tangent-continuous. */
function goldenSpiral(): RefStroke {
  const arcs = 7, per = 24, pts: number[] = [], w: number[] = [];
  let r = 1, cx = 0, cy = 0, a0 = PI; // start on the left of the first centre, y up
  for (let k = 0; k < arcs; k++) {
    for (let i = k === 0 ? 0 : 1; i <= per; i++) {
      const a = a0 - (i / per) * (PI / 2); // clockwise in y-up
      pts.push(cx + r * cos(a), -(cy + r * sin(a)));
      w.push(0.06 * Math.sqrt(r));
    }
    const ae = a0 - PI / 2, ex = cx + r * cos(ae), ey = cy + r * sin(ae), rn = r / PHI;
    cx = ex + (cx - ex) * (rn / r);
    cy = ey + (cy - ey) * (rn / r);
    r = rn;
    a0 = ae;
  }
  return makeStroke('golden_spiral', 'Golden-ratio compass spiral', ['golden_ratio', 'spiral', 'compass', 'ornament', 'open'], fitUnit(pts), w, false);
}

/** Art Deco stepped sunburst: a fan arc over the top whose radius steps between two rings per ray. */
function decoSunburst(): RefStroke {
  const rays = 9, per = 10, r1 = 0.44, r2 = 0.34, from = 160 * DEG2RAD, to = 20 * DEG2RAD, pts: number[] = [], w: number[] = [];
  for (let k = 0; k < rays; k++) {
    const r = k % 2 ? r2 : r1;
    for (let i = 0; i <= per; i++) {
      const a = from + ((to - from) * (k + i / per)) / rays;
      pts.push(0.5 + r * cos(a), 0.62 - r * sin(a));
      w.push(k % 2 ? 0.025 : 0.04);
    }
  }
  return makeStroke('deco_sunburst', 'Art Deco stepped sunburst fan', ['art_deco', 'sunburst', 'fan', 'stepped', 'open'], fitUnit(pts), w, false);
}

let strokes: readonly RefStroke[] | undefined;
/** The master stroke library (built once, on first call). */
export function masterStrokes(): readonly RefStroke[] {
  return (strokes ??= [copperplateOval(), swanNeck(), burinLine(), goldenSpiral(), decoSunburst()]);
}
export const MASTER_STROKE_IDS = ['copperplate_oval', 'swan_neck_s', 'burin_swell', 'golden_spiral', 'deco_sunburst'] as const;
export type MasterStrokeId = (typeof MASTER_STROKE_IDS)[number];
export const getMasterStroke = (id: string): RefStroke | undefined => masterStrokes().find((s) => s.id === id);

// ------------------------------------------------------------------ contour sets

/**
 * One `ContourPolyline` from px pairs in the `extractSurfaceContours` convention: an open chain starts
 * at its end nearest `focus`; a closed one starts at its point nearest `focus` and repeats it last.
 */
export function makeContourPolyline(px: ArrayLike<number>, closed: boolean, focus: readonly [number, number], strength = 1): ContourPolyline {
  let n = px.length >> 1;
  if (closed && n > 1 && Math.abs(px[0] - px[n * 2 - 2]) < 1e-6 && Math.abs(px[1] - px[n * 2 - 1]) < 1e-6) n--;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(px[i * 2] - focus[0], px[i * 2 + 1] - focus[1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  const flip = !closed && Math.hypot(px[n * 2 - 2] - focus[0], px[n * 2 - 1] - focus[1]) < Math.hypot(px[0] - focus[0], px[1] - focus[1]);
  const m = closed ? n + 1 : n, points = new Float32Array(m * 2);
  for (let k = 0; k < m; k++) {
    const i = closed ? (best + k) % n : flip ? n - 1 - k : k;
    points[k * 2] = px[i * 2];
    points[k * 2 + 1] = px[i * 2 + 1];
  }
  const cum = arcCum(points);
  return { points, cum, length: cum[m - 1], closed, focusDist: bestD, strength };
}

/** A `ContourPolylineSet` sorted by focus distance (ties: longer first), as `extractSurfaceContours` returns it. */
export function makeContourSet(w: number, h: number, focus: readonly [number, number], polys: readonly ContourPolyline[]): ContourPolylineSet {
  const polylines = [...polys].sort((a, b) => a.focusDist - b.focusDist || b.length - a.length);
  let totalLength = 0;
  for (const p of polylines) totalLength += p.length;
  return { w, h, focus: [focus[0], focus[1]], polylines, totalLength };
}

/** Map every point of a set through `f` into a `w x h` frame (focus mapped too); lengths are recomputed. */
export function transformContourSet(set: ContourPolylineSet, f: (x: number, y: number) => readonly [number, number], w: number, h: number): ContourPolylineSet {
  const focus = f(set.focus[0], set.focus[1]);
  return makeContourSet(w, h, focus, set.polylines.map((p) => {
    const out = new Float32Array(p.points.length);
    for (let i = 0; i < out.length; i += 2) { const q = f(p.points[i], p.points[i + 1]); out[i] = q[0]; out[i + 1] = q[1]; }
    return makeContourPolyline(out, p.closed, focus, p.strength);
  }));
}

/** A `RefStroke` as a one-polyline set in a `w x h` frame (design box scaled to `min(w, h)`, centred). */
export function refStrokeContours(stroke: RefStroke, w: number, h: number): ContourPolylineSet {
  const k = Math.min(w, h), ox = (w - k) / 2, oy = (h - k) / 2, px = new Float32Array(stroke.points.length);
  for (let i = 0; i < px.length; i += 2) { px[i] = ox + stroke.points[i] * k; px[i + 1] = oy + stroke.points[i + 1] * k; }
  const focus: [number, number] = [px[0], px[1]];
  return makeContourSet(w, h, focus, [makeContourPolyline(px, stroke.closed, focus)]);
}

export const SUBJECT_IDS = ['founder_bust', 'zeus_bust', 'peony_bouquet', 'penrose_totem', 'gothic_vault', 'swallow_crane'] as const;
export type SubjectId = (typeof SUBJECT_IDS)[number];
export const SUBJECT_TAGS: Readonly<Record<SubjectId, readonly string[]>> = {
  founder_bust: ['bust', 'portrait', 'atelier', 'sculpture', 'closed'],
  zeus_bust: ['bust', 'portrait', 'atelier', 'sculpture', 'closed'],
  peony_bouquet: ['botanical', 'flower', 'bouquet', 'organic'],
  penrose_totem: ['isometric', 'impossible', 'geometric', 'poster'],
  gothic_vault: ['architecture', 'gothic', 'arch', 'vault'],
  swallow_crane: ['bird', 'crane', 'feather', 'wing', 'flight'],
};

/** Analytic gothic vault in unit space: equilateral pointed arch rings (p3 `ARCH` ring ratio), ribs, boss. */
function gothicVaultUnit(): { pts: number[]; closed: boolean }[] {
  const out: { pts: number[]; closed: boolean }[] = [];
  const ys = 0.78, floor = 0.96;
  const ring = (xl: number, xr: number, jambs: boolean): number[] => {
    const S = xr - xl, p: number[] = [];
    if (jambs) p.push(xl, floor);
    for (let i = 0; i <= 24; i++) { const a = PI - (i / 24) * (PI / 3); p.push(xr + S * cos(a), ys - S * sin(a)); }
    for (let i = 23; i >= 0; i--) { const a = (i / 24) * (PI / 3); p.push(xl + S * cos(a), ys - S * sin(a)); }
    if (jambs) p.push(xr, floor);
    return p;
  };
  const ratio = ARCH.rInner / ARCH.rOuter, outerHalf = 0.36, innerHalf = outerHalf * ratio;
  out.push({ pts: ring(0.5 - outerHalf, 0.5 + outerHalf, true), closed: false });
  out.push({ pts: ring(0.5 - innerHalf, 0.5 + innerHalf, true), closed: false });
  const apexY = ys - 2 * innerHalf * sin(PI / 3), bossY = ys - 0.35 * (ys - apexY), bossR = 0.035;
  out.push({ pts: [0.5 - innerHalf, ys, 0.5 - bossR, bossY], closed: false }, { pts: [0.5 + innerHalf, ys, 0.5 + bossR, bossY], closed: false });
  out.push({ pts: [0.5, apexY, 0.5, bossY - bossR], closed: false });
  const boss: number[] = [];
  for (let i = 0; i < 24; i++) boss.push(0.5 + bossR * cos((i / 24) * TAU), bossY + bossR * sin((i / 24) * TAU));
  out.push({ pts: boss, closed: true }, { pts: [0.04, floor, 0.96, floor], closed: false });
  return out;
}

/** Analytic swallow-crane in unit space: vermilion sun ring, S neck + body, two six-feather wings, forked tail. */
function swallowCraneUnit(): { pts: number[]; closed: boolean }[] {
  const out: { pts: number[]; closed: boolean }[] = [];
  const sun: number[] = [];
  for (let i = 0; i < 48; i++) sun.push(0.6 + 0.2 * cos((i / 48) * TAU), 0.36 + 0.2 * sin((i / 48) * TAU));
  out.push({ pts: sun, closed: true });
  out.push({ pts: bezierChain([[0.2, 0.22], [0.26, 0.3], [0.22, 0.4], [0.34, 0.46], [0.46, 0.52], [0.6, 0.54], [0.72, 0.62]], 24).pts, closed: false });
  for (const side of [-1, 1]) {
    const root: [number, number] = [0.42, 0.5];
    for (let f = 0; f < 6; f++) {
      const spread = (side < 0 ? 200 : 300) * DEG2RAD + side * f * 9 * DEG2RAD, len = 0.34 - f * 0.025, bend = side * 0.06;
      const tip: [number, number] = [root[0] + len * cos(spread), root[1] + len * sin(spread)];
      const mid: [number, number] = [(root[0] + tip[0]) / 2 - bend * sin(spread), (root[1] + tip[1]) / 2 + bend * cos(spread)];
      out.push({ pts: bezierChain([root, mid, mid, tip], 16).pts, closed: false });
    }
  }
  for (const fork of [-1, 1]) out.push({ pts: bezierChain([[0.72, 0.62], [0.8, 0.68], [0.86, 0.72 + fork * 0.04], [0.95, 0.74 + fork * 0.1]], 16).pts, closed: false });
  return out;
}

function analyticSet(parts: { pts: number[]; closed: boolean }[], size: number, focusRel: readonly [number, number]): ContourPolylineSet {
  const focus: [number, number] = [focusRel[0] * size, focusRel[1] * size];
  return makeContourSet(size, size, focus, parts.map((p) => makeContourPolyline(p.pts.map((v) => v * size), p.closed, focus)));
}

const subjectCache = new Map<string, ContourPolylineSet>();

/**
 * Master subject contours in a `size x size` frame, cached per `(id, size)`. Raster subjects trace the
 * p5 kit G-buffer (alpha silhouette + Sobel ridges) with `extractImageContours`.
 */
export function subjectContours(id: SubjectId, size = 128): ContourPolylineSet {
  const key = `${id}@${size}`;
  const hit = subjectCache.get(key);
  if (hit) return hit;
  const opts = { maxPolylines: 64, minPoints: 6 };
  let set: ContourPolylineSet;
  if (id === 'founder_bust' || id === 'zeus_bust') set = extractImageContours(rasterizeFounderBustGbuffer(size, size).diffuseRgba, size, size, opts);
  else if (id === 'peony_bouquet') set = extractImageContours(rasterizePeonyGbuffer(size, size).diffuseRgba, size, size, opts);
  else if (id === 'penrose_totem') set = extractImageContours(renderPenroseTotemGbuffer(size, size).diffuseRgba, size, size, opts);
  else if (id === 'gothic_vault') set = analyticSet(gothicVaultUnit(), size, [0.5, 0.42]);
  else if (id === 'swallow_crane') set = analyticSet(swallowCraneUnit(), size, [0.42, 0.5]);
  else throw new Error(`p6.subjectContours: unknown subject ${String(id)}`);
  subjectCache.set(key, set);
  return set;
}

/** The longest polyline of a set (the silhouette for raster subjects), used as its gesture signature. */
export function principalPolyline(set: ContourPolylineSet): ContourPolyline | undefined {
  let best: ContourPolyline | undefined;
  for (const p of set.polylines) if (!best || p.length > best.length) best = p;
  return best;
}
