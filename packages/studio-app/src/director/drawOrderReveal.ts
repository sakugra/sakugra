/**
 * Artist draw-order reveal + spring-zoom camera track (`drawOrderReveal.ts`).
 *
 *  - `sortStrokesByDrawOrder` orders any vector/rig stroke list the way an artist lays it down:
 *    guides -> mass -> cloth -> ink -> accent, then top-to-bottom, left-to-right inside a layer.
 *  - `evaluateDrawOrderReveal(strokes, t)` returns the partial strokes visible at `t` (0..1); each stroke
 *    gets screen time proportional to its arc length, so `drawingTimelapseFrames` renders the scene
 *    "drawing itself" from the same scene data.
 *  - `solveSpringZoomTrack` is a separate cursor/zoom metadata track: a critically damped spring toward
 *    each focus, with a mandatory 4-frame settle hold after every arrival. It never touches pixels; the
 *    compositor applies it (or not) downstream.
 * Pure, deterministic, browser-clean.
 */

export const DRAW_ORDER_LAYERS = ['guides', 'mass', 'cloth', 'ink', 'accent'] as const;
export type DrawOrderLayer = (typeof DRAW_ORDER_LAYERS)[number];
export type Pt = readonly [number, number];

export interface DrawStroke {
  readonly id: string;
  readonly layer: DrawOrderLayer;
  readonly points: readonly Pt[];
  readonly width?: number;
}

export interface RevealedStroke {
  readonly id: string;
  readonly layer: DrawOrderLayer;
  /** The drawn prefix of the polyline (last point interpolated). */
  readonly points: Pt[];
  readonly width?: number;
  /** 0..1 share of the stroke's arc length drawn. */
  readonly progress: number;
}

const RANK: Record<DrawOrderLayer, number> = { guides: 0, mass: 1, cloth: 2, ink: 3, accent: 4 };

function arcLength(pts: readonly Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

/** Stable artist order: layer rank, then top edge, then left edge, then input order. */
export function sortStrokesByDrawOrder<S extends DrawStroke>(strokes: readonly S[]): S[] {
  const key = strokes.map((s, i) => {
    if (!(s.layer in RANK)) throw new Error(`drawOrderReveal: unknown layer "${String(s.layer)}" on stroke ${s.id}`);
    let minY = Infinity, minX = Infinity;
    for (const [x, y] of s.points) { if (y < minY) minY = y; if (x < minX) minX = x; }
    return { s, i, r: RANK[s.layer], minY, minX };
  });
  key.sort((a, b) => a.r - b.r || a.minY - b.minY || a.minX - b.minX || a.i - b.i);
  return key.map((k) => k.s);
}

function prefix(pts: readonly Pt[], len: number): Pt[] {
  if (pts.length === 0) return [];
  const out: Pt[] = [pts[0]];
  let left = len;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (seg >= left) {
      if (left > 0) {
        const t = seg > 0 ? left / seg : 1;
        out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      }
      return out;
    }
    out.push(pts[i]);
    left -= seg;
  }
  return out;
}

/** Strokes (sorted into draw order) revealed at normalized time `t` in `0..1`; untouched strokes are omitted. */
export function evaluateDrawOrderReveal(strokes: readonly DrawStroke[], t: number): RevealedStroke[] {
  const order = sortStrokesByDrawOrder(strokes);
  // Dots and zero-length strokes still get a beat (1 unit) so they pop in order.
  const lens = order.map((s) => Math.max(1, arcLength(s.points)));
  const total = lens.reduce((a, b) => a + b, 0);
  let budget = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * total;
  const out: RevealedStroke[] = [];
  for (let i = 0; i < order.length && budget > 0; i++) {
    const s = order[i], k = Math.min(1, budget / lens[i]);
    const real = arcLength(s.points);
    out.push({ id: s.id, layer: s.layer, points: k >= 1 ? s.points.map((p) => [p[0], p[1]] as Pt) : prefix(s.points, real * k), width: s.width, progress: k });
    budget -= lens[i];
  }
  return out;
}

/** `frames` timelapse frames; frame `frames - 1` shows every stroke complete. */
export function drawingTimelapseFrames(strokes: readonly DrawStroke[], frames: number): RevealedStroke[][] {
  const n = Math.max(1, Math.floor(frames));
  return Array.from({ length: n }, (_, f) => evaluateDrawOrderReveal(strokes, n === 1 ? 1 : f / (n - 1)));
}

export const SETTLE_HOLD_FRAMES = 4;

export interface ZoomFocus {
  /** Earliest frame this focus may start pulling the camera. */
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface CameraKey {
  readonly frame: number;
  readonly cursor: Pt;
  readonly zoom: number;
  readonly focusIndex: number;
  /** True while inside a mandatory settle hold (camera parked exactly on the focus). */
  readonly holding: boolean;
}

export interface SpringZoomTrack {
  readonly fps: number;
  readonly omega: number;
  readonly settleHoldFrames: typeof SETTLE_HOLD_FRAMES;
  readonly keys: CameraKey[];
  /** First frame each focus was reached (`-1` if never within the track). */
  readonly arrivals: number[];
}

export interface SpringZoomOptions {
  readonly fps: number;
  readonly frames: number;
  /** Natural frequency (rad/s); default 12 (~0.4 s to arrive). */
  readonly omega?: number;
  /** Arrival tolerance in cursor px; default 0.5. Zoom tolerance is `epsPx / 250`. */
  readonly epsPx?: number;
  readonly start?: { readonly x: number; readonly y: number; readonly zoom: number };
}

/**
 * Critically damped spring (`x'' = -w^2 (x - target) - 2w x'`, stepped with the exact closed form) on cursor
 * x/y and zoom. A focus is "arrived" once position and velocity fall inside tolerance; the camera then snaps,
 * holds 4 frames, and only after that may the next focus (whose `frame` has come) take over.
 */
export function solveSpringZoomTrack(focuses: readonly ZoomFocus[], opts: SpringZoomOptions): SpringZoomTrack {
  const fps = opts.fps, frames = Math.max(0, Math.floor(opts.frames));
  if (!(fps > 0)) throw new Error('solveSpringZoomTrack: fps must be > 0');
  const w = opts.omega ?? 12, eps = opts.epsPx ?? 0.5, epsZ = eps / 250, dt = 1 / fps;
  const order = [...focuses].sort((a, b) => a.frame - b.frame);
  const s0 = opts.start ?? order[0] ?? { x: 0, y: 0, zoom: 1 };
  const pos = [s0.x, s0.y, s0.zoom], vel = [0, 0, 0];
  const e = Math.exp(-w * dt);
  const arrivals = order.map(() => -1);
  const keys: CameraKey[] = [];
  let idx = -1, hold = 0, arrived = true;
  for (let f = 0; f < frames; f++) {
    if (arrived && hold === 0 && idx + 1 < order.length && order[idx + 1].frame <= f) {
      idx++;
      arrived = false;
    }
    if (idx >= 0 && !arrived) {
      const tgt = [order[idx].x, order[idx].y, order[idx].zoom];
      for (let c = 0; c < 3; c++) {
        const c1 = pos[c] - tgt[c], c2 = vel[c] + w * c1;
        pos[c] = tgt[c] + (c1 + c2 * dt) * e;
        vel[c] = (c2 - w * (c1 + c2 * dt)) * e;
      }
      const near = Math.abs(pos[0] - tgt[0]) < eps && Math.abs(pos[1] - tgt[1]) < eps && Math.abs(pos[2] - tgt[2]) < epsZ;
      const slow = Math.abs(vel[0]) * dt < eps && Math.abs(vel[1]) * dt < eps && Math.abs(vel[2]) * dt < epsZ;
      if (near && slow) {
        pos[0] = tgt[0]; pos[1] = tgt[1]; pos[2] = tgt[2];
        vel[0] = vel[1] = vel[2] = 0;
        arrived = true;
        arrivals[idx] = f;
        hold = SETTLE_HOLD_FRAMES;
      }
      keys.push({ frame: f, cursor: [pos[0], pos[1]], zoom: pos[2], focusIndex: idx, holding: false });
      continue;
    }
    const holding = hold > 0;
    if (holding) hold--;
    keys.push({ frame: f, cursor: [pos[0], pos[1]], zoom: pos[2], focusIndex: idx, holding });
  }
  return { fps, omega: w, settleHoldFrames: SETTLE_HOLD_FRAMES, keys, arrivals };
}
