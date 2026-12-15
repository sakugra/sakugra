/**
 * P6 intent conductor (`visual.vfx.p6_intent_conductor`): non-artist mocap intent snapping. A noisy
 * 2D/3D hand trajectory keeps only the four expressive human signals (arc-length timing curve, chord
 * angle + sweep sign, pinch / curl / release gates, foley transient markers); its *shape* is replaced by
 * the nearest master `RefStroke` / subject contour set via a closed-form Protractor match (rotation
 * clamped to +-20°), fitted into the 9:16 or 16:9 safe zone. The result feeds
 * `renderContourSparkRevealFrame({ contours: polylines, progress: evalProgressAtTime(t) })`, so the
 * human's rhythm drives a clean master line: zero amateur squiggles reach the frame.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only.
 */
import { DEG2RAD, atan2, cos, sin } from '@sakugra/contracts';
import type { ContourPolylineSet } from '@sakugra/pixel-renderer';
import {
  SUBJECT_IDS, SUBJECT_TAGS, burinSwell, masterStrokes, principalPolyline, refStrokeContours, resampleArc, subjectContours,
  transformContourSet, type SubjectId,
} from './strokes.ts';

export interface GesturePoint {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  /** Seconds. */
  readonly t: number;
  /** `0` open hand .. `1` full pinch. */
  readonly pinch?: number;
}

export interface SafeZone { readonly w: number; readonly h: number; readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }
export const SAFE_ZONE_9X16: SafeZone = { w: 1080, h: 1920, x0: 90, x1: 990, y0: 220, y1: 1520 };
export const SAFE_ZONE_16X9: SafeZone = { w: 1920, h: 1080, x0: 160, x1: 1760, y0: 110, y1: 970 };
/** +-20° Protractor rotation clamp (0.349 rad). */
export const MAX_SNAP_ROTATION_RAD = 20 * DEG2RAD;
export const SNAP_RESAMPLE_N = 64;

export type HandState = 'pinch' | 'curl' | 'release';
export type FoleyMarkerKind = 'whip' | 'snap_stop' | 'pinch' | 'release';
/** Vault capability each marker cues (all four are real human recordings in `vault/audio/foley/`). */
export const FOLEY_FOR_MARKER: Readonly<Record<FoleyMarkerKind, string>> = {
  whip: 'foley:brush_swatter', snap_stop: 'foley:landing_thump', pinch: 'foley:pen_scratch', release: 'foley:paper_crumple',
};

export interface FoleyMarker { readonly t: number; readonly kind: FoleyMarkerKind; readonly need: string; readonly strength: number }

export interface GestureSignals {
  /** Signal 1: `s(t) = cumLen_G(t) / totalLen_G` on the de-jittered path `G`; monotone, `0..1`. */
  readonly timing: { readonly t: Float64Array; readonly s: Float64Array };
  readonly totalLength: number;
  readonly duration: number;
  /** Signal 2: start -> end chord angle (y-down screen radians) and the summed signed turning. */
  readonly chordAngleRad: number;
  readonly sweepRad: number;
  readonly curvatureSign: -1 | 0 | 1;
  /** Signal 3: hand-state gates (state entered at `t`), hysteresis 0.05 around 0.35 / 0.65. */
  readonly gates: readonly { readonly t: number; readonly state: HandState }[];
  /** Signal 4: foley transient alignment markers, time-ordered. */
  readonly foleyMarkers: readonly FoleyMarker[];
  /** De-jittered path `G` as `x, y` pairs. */
  readonly path: Float64Array;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Two passes of a `[1, 2, 1] / 4` binomial filter (end points pinned): removes tremor, keeps whips. */
function dejitter(v: Float64Array): Float64Array {
  let a = v;
  for (let pass = 0; pass < 2; pass++) {
    const b = Float64Array.from(a);
    for (let i = 1; i < a.length - 1; i++) b[i] = (a[i - 1] + 2 * a[i] + a[i + 1]) / 4;
    a = b;
  }
  return a;
}

/** Next hand state: bands split at 0.35 / 0.65, each crossing needs a further 0.05 (hysteresis). */
function stateOf(p: number, prev: HandState): HandState {
  if (prev === 'pinch') return p < 0.3 ? 'release' : p < 0.6 ? 'curl' : 'pinch';
  if (prev === 'release') return p >= 0.7 ? 'pinch' : p >= 0.4 ? 'curl' : 'release';
  return p >= 0.7 ? 'pinch' : p < 0.3 ? 'release' : 'curl';
}

/** Extracts the four expressive human signals from a hand trajectory (time-ordered, `>= 2` points). */
export function extractGestureSignals(pts: readonly GesturePoint[]): GestureSignals {
  const g = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.t));
  if (g.length < 2) throw new Error('p6.extractGestureSignals: need at least 2 finite gesture points');
  const n = g.length;
  const X = dejitter(Float64Array.from(g, (p) => p.x)), Y = dejitter(Float64Array.from(g, (p) => p.y)), Z = dejitter(Float64Array.from(g, (p) => p.z ?? 0));
  const t = Float64Array.from(g, (p) => p.t), s = new Float64Array(n), speed = new Float64Array(n), path = new Float64Array(n * 2);
  let total = 0;
  for (let i = 0; i < n; i++) {
    path[i * 2] = X[i];
    path[i * 2 + 1] = Y[i];
    if (i === 0) continue;
    const d = Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1], Z[i] - Z[i - 1]), dt = t[i] - t[i - 1];
    total += d;
    s[i] = total;
    speed[i] = dt > 0 ? d / dt : speed[i - 1];
  }
  const duration = t[n - 1] - t[0];
  for (let i = 0; i < n; i++) s[i] = total > 1e-12 ? s[i] / total : duration > 0 ? (t[i] - t[0]) / duration : i / (n - 1);
  for (let i = 1; i < n; i++) if (s[i] < s[i - 1]) s[i] = s[i - 1];
  s[n - 1] = 1;

  let sweep = 0;
  for (let i = 1; i < n - 1; i++) {
    const ax = X[i] - X[i - 1], ay = Y[i] - Y[i - 1], bx = X[i + 1] - X[i], by = Y[i + 1] - Y[i];
    if (ax * ax + ay * ay > 1e-18 && bx * bx + by * by > 1e-18) sweep += atan2(ax * by - ay * bx, ax * bx + ay * by);
  }

  const gates: { t: number; state: HandState }[] = [];
  const markers: FoleyMarker[] = [];
  let state: HandState | undefined;
  for (let i = 0; i < n; i++) {
    const p = g[i].pinch;
    if (p === undefined || !Number.isFinite(p)) continue;
    const next = state === undefined ? (p >= 0.65 ? 'pinch' : p < 0.35 ? 'release' : 'curl') : stateOf(p, state);
    if (next !== state) {
      gates.push({ t: t[i], state: next });
      if (state !== undefined && (next === 'pinch' || next === 'release')) markers.push({ t: t[i], kind: next, need: FOLEY_FOR_MARKER[next], strength: 1 });
      state = next;
    }
  }

  let vmax = 0;
  for (let i = 1; i < n; i++) vmax = Math.max(vmax, speed[i]);
  if (vmax > 0) {
    for (let i = 2; i < n - 1; i++) {
      const v = speed[i];
      if (v >= 0.75 * vmax && v >= speed[i - 1] && v > speed[i + 1]) markers.push({ t: t[i], kind: 'whip', need: FOLEY_FOR_MARKER.whip, strength: v / vmax });
    }
    let armedAt = -1;
    for (let i = 1; i < n; i++) {
      if (speed[i] >= 0.5 * vmax) armedAt = i;
      else if (armedAt >= 0 && speed[i] <= 0.12 * vmax && t[i] - t[armedAt] <= 0.12) {
        markers.push({ t: t[i], kind: 'snap_stop', need: FOLEY_FOR_MARKER.snap_stop, strength: speed[armedAt] / vmax });
        armedAt = -1;
      }
    }
  }
  markers.sort((a, b) => a.t - b.t || a.kind.localeCompare(b.kind));
  return {
    timing: { t, s }, totalLength: total, duration,
    chordAngleRad: atan2(Y[n - 1] - Y[0], X[n - 1] - X[0]), sweepRad: sweep,
    curvatureSign: Math.abs(sweep) < 0.05 ? 0 : sweep > 0 ? 1 : -1,
    gates, foleyMarkers: markers, path,
  };
}

/** `s(t)` from a timing curve: linear between samples, clamped to `0..1` outside the take. */
export function evalTimingAt(timing: GestureSignals['timing'], t: number): number {
  const T = timing.t, S = timing.s, n = T.length;
  if (!(t > T[0])) return 0;
  if (t >= T[n - 1]) return 1;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
  const span = T[hi] - T[lo];
  return clamp01(span > 0 ? S[lo] + (S[hi] - S[lo]) * ((t - T[lo]) / span) : S[hi]);
}

/** Centroid to origin, then scale the whole `2n` vector to unit length (Protractor normalisation). */
function protractorVector(p: Float64Array): Float64Array {
  const n = p.length >> 1;
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += p[i * 2]; cy += p[i * 2 + 1]; }
  cx /= n; cy /= n;
  const v = new Float64Array(p.length);
  let mag = 0;
  for (let i = 0; i < n; i++) {
    v[i * 2] = p[i * 2] - cx;
    v[i * 2 + 1] = p[i * 2 + 1] - cy;
    mag += v[i * 2] * v[i * 2] + v[i * 2 + 1] * v[i * 2 + 1];
  }
  mag = Math.sqrt(mag);
  if (mag > 1e-12) for (let i = 0; i < v.length; i++) v[i] /= mag;
  return v;
}

/**
 * Closed-form Protractor match of unit vectors `g` (gesture) onto `r` (reference):
 * `θ* = atan2(Σ gx ry - gy rx, Σ gx rx + gy ry)` clamped to `±maxRot`; cosine at the clamped angle.
 */
export function protractorMatch(g: Float64Array, r: Float64Array, maxRot = MAX_SNAP_ROTATION_RAD): { theta: number; thetaFree: number; cosine: number } {
  let a = 0, b = 0;
  for (let i = 0; i < g.length; i += 2) {
    a += g[i] * r[i] + g[i + 1] * r[i + 1];
    b += g[i] * r[i + 1] - g[i + 1] * r[i];
  }
  const thetaFree = atan2(b, a), theta = Math.max(-maxRot, Math.min(maxRot, thetaFree));
  return { theta, thetaFree, cosine: a * cos(theta) + b * sin(theta) };
}

interface Candidate { id: string; kind: 'stroke' | 'subject'; tags: readonly string[]; closed: boolean; sig: Float64Array; set: () => ContourPolylineSet; width: (s: number) => number }

function candidates(targetSubject: string | undefined): Candidate[] {
  const out: Candidate[] = [];
  for (const st of masterStrokes()) {
    if (targetSubject && targetSubject !== st.id) continue;
    out.push({ id: st.id, kind: 'stroke', tags: st.tags, closed: st.closed, sig: resampleArc(st.points, st.closed, SNAP_RESAMPLE_N), set: () => refStrokeContours(st, 1, 1), width: (s) => st.widthAt(s) });
  }
  for (const id of SUBJECT_IDS) {
    if (targetSubject && targetSubject !== id) continue;
    const set = subjectContours(id), main = principalPolyline(set);
    if (!main) continue;
    const wMax = 0.012 * Math.max(set.w, set.h);
    out.push({ id, kind: 'subject', tags: SUBJECT_TAGS[id as SubjectId], closed: main.closed, sig: resampleArc(main.points, main.closed, SNAP_RESAMPLE_N), set: () => set, width: (s) => burinSwell(s, wMax) });
  }
  if (!out.length) throw new Error(`p6.snapGestureToReference: unknown targetSubject ${targetSubject}`);
  return out;
}

/** Reference variants a human may have drawn: both directions, and every start point when closed. */
function variants(sig: Float64Array, closed: boolean): Float64Array[] {
  const n = sig.length >> 1, out: Float64Array[] = [];
  const rev = new Float64Array(sig.length);
  for (let i = 0; i < n; i++) { rev[i * 2] = sig[(n - 1 - i) * 2]; rev[i * 2 + 1] = sig[(n - 1 - i) * 2 + 1]; }
  for (const base of [sig, rev]) {
    for (let shift = 0; shift < (closed ? n : 1); shift++) {
      const v = new Float64Array(sig.length);
      for (let i = 0; i < n; i++) { v[i * 2] = base[((i + shift) % n) * 2]; v[i * 2 + 1] = base[((i + shift) % n) * 2 + 1]; }
      out.push(protractorVector(v));
    }
  }
  return out;
}

export interface SnapOptions {
  readonly tags?: readonly string[];
  readonly aspect?: '9:16' | '16:9';
  /** Restrict matching to one master stroke or subject id. */
  readonly targetSubject?: string;
  /** Fraction of the safe zone the fitted master fills. Default 0.92. */
  readonly fill?: number;
}

export interface SnapRanking { readonly id: string; readonly kind: 'stroke' | 'subject'; readonly score: number; readonly cosine: number; readonly l2: number; readonly rotationRad: number }

export interface SnapResult {
  readonly matchedId: string;
  readonly kind: 'stroke' | 'subject';
  /** Rotation (clamped to ±20°) that maps the gesture onto the master; the output master is drawn at `-rotationRad`, i.e. in the human's orientation. */
  readonly rotationRad: number;
  /** Unclamped Protractor optimum for diagnostics. */
  readonly rotationFreeRad: number;
  readonly score: number;
  readonly cosine: number;
  /** Protractor L2 distance between unit vectors at the clamped rotation: `sqrt(2 - 2 cos)`. */
  readonly l2: number;
  /** Master contours fitted into the safe zone of the `aspect` frame (`1080x1920` or `1920x1080`). */
  readonly polylines: ContourPolylineSet;
  readonly safeZone: SafeZone;
  readonly signals: GestureSignals;
  /** Human-timed reveal progress `s(t)` for `renderContourSparkRevealFrame`; `t` in the take's seconds. */
  evalProgressAtTime(t: number): number;
  /** Stroke width in frame px at arc fraction `s`. */
  widthProfile(s: number): number;
  readonly ranking: readonly SnapRanking[];
}

/**
 * Snap a noisy hand gesture to the nearest master curve. Score = Protractor cosine at the clamped
 * rotation + `0.1 x` the fraction of `opts.tags` the candidate carries.
 */
export function snapGestureToReference(gesturePts: readonly GesturePoint[], opts: SnapOptions = {}): SnapResult {
  const signals = extractGestureSignals(gesturePts);
  const g = protractorVector(resampleArc(signals.path, false, SNAP_RESAMPLE_N));
  const want = opts.tags ?? [];
  const ranking: (SnapRanking & { c: Candidate; free: number })[] = [];
  for (const c of candidates(opts.targetSubject)) {
    let best = { theta: 0, thetaFree: 0, cosine: -Infinity };
    for (const r of variants(c.sig, c.closed)) {
      const m = protractorMatch(g, r);
      if (m.cosine > best.cosine) best = m;
    }
    const tagFrac = want.length ? want.filter((t) => c.tags.includes(t)).length / want.length : 0;
    ranking.push({ id: c.id, kind: c.kind, score: best.cosine + 0.1 * tagFrac, cosine: best.cosine, l2: Math.sqrt(Math.max(0, 2 - 2 * best.cosine)), rotationRad: best.theta, c, free: best.thetaFree });
  }
  ranking.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const top = ranking[0], c = top.c;
  const zone = opts.aspect === '16:9' ? SAFE_ZONE_16X9 : SAFE_ZONE_9X16;
  const src = c.set();
  // Rotate the master by -θ about its bbox centre (into the gesture's orientation), then fit the safe zone.
  const rot = -top.rotationRad, cr = cos(rot), sr = sin(rot);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of src.polylines) for (let i = 0; i < p.points.length; i += 2) {
    x0 = Math.min(x0, p.points[i]); x1 = Math.max(x1, p.points[i]); y0 = Math.min(y0, p.points[i + 1]); y1 = Math.max(y1, p.points[i + 1]);
  }
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const R = (x: number, y: number): [number, number] => [(x - mx) * cr - (y - my) * sr, (x - mx) * sr + (y - my) * cr];
  let rx0 = Infinity, ry0 = Infinity, rx1 = -Infinity, ry1 = -Infinity;
  for (const p of src.polylines) for (let i = 0; i < p.points.length; i += 2) {
    const [x, y] = R(p.points[i], p.points[i + 1]);
    rx0 = Math.min(rx0, x); rx1 = Math.max(rx1, x); ry0 = Math.min(ry0, y); ry1 = Math.max(ry1, y);
  }
  const fill = opts.fill ?? 0.92;
  const k = fill * Math.min((zone.x1 - zone.x0) / Math.max(rx1 - rx0, 1e-9), (zone.y1 - zone.y0) / Math.max(ry1 - ry0, 1e-9));
  const zx = (zone.x0 + zone.x1) / 2 - ((rx0 + rx1) / 2) * k, zy = (zone.y0 + zone.y1) / 2 - ((ry0 + ry1) / 2) * k;
  const polylines = transformContourSet(src, (x, y) => { const [a, b] = R(x, y); return [zx + a * k, zy + b * k]; }, zone.w, zone.h);
  return {
    matchedId: top.id, kind: top.kind, rotationRad: top.rotationRad, rotationFreeRad: top.free,
    score: top.score, cosine: top.cosine, l2: top.l2, polylines, safeZone: zone, signals,
    evalProgressAtTime: (t) => evalTimingAt(signals.timing, t),
    widthProfile: (s) => c.width(s) * k,
    ranking: ranking.map(({ id, kind, score, cosine, l2, rotationRad }) => ({ id, kind, score, cosine, l2, rotationRad })),
  };
}
