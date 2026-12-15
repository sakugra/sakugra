/**
 * Deterministic screen-space Voronoi glass fracture, promoted from P1 (`film.ts` `shardMask`).
 * Jittered-grid seeds (one per `cellPx` cell, 3x3 neighbourhood search); shards release outward
 * from `origin` as `t` goes 0 -> 1, and `crack` lights the boundary of shards that just let go.
 */
import { hash01, ramp } from './det.ts';

export interface GlassFractureSpec {
  /** Crack origin (px). */
  origin: { x: number; y: number };
  /** Seed cell size (px). */
  cellPx: number;
  /** Distance (px) at which the last shards release. */
  reachPx: number;
  /** Crack line width (px). */
  crackPx?: number;
  seed?: number;
}

export interface GlassFracture {
  /** Stable shard id of the pixel. */
  shard: (x: number, y: number) => number;
  /** 1 where the shard has released by time t (0..1). */
  mask: (x: number, y: number, t: number) => number;
  /** 0..1 bright fracture line on boundaries of freshly released shards. */
  crack: (x: number, y: number, t: number) => number;
}

export function voronoiGlassFracture(spec: GlassFractureSpec): GlassFracture {
  const { origin: o, cellPx: C, reachPx } = spec;
  const seed0 = spec.seed ?? 71;
  const crackPx = spec.crackPx ?? 3.2;
  const site = (cx: number, cy: number): [number, number] => [(cx + 0.15 + 0.7 * hash01(cx, cy, seed0)) * C, (cy + 0.15 + 0.7 * hash01(cx, cy, seed0 + 1)) * C];
  const eval2 = (x: number, y: number): { id: number; r: number; edge: number } => {
    const cx = Math.floor(x / C), cy = Math.floor(y / C);
    let d1 = 1e18, d2 = 1e18, sx = 0, sy = 0, tx = 0, ty = 0, id = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const p = site(cx + i, cy + j);
        const d = (x - p[0]) * (x - p[0]) + (y - p[1]) * (y - p[1]);
        if (d < d1) {
          d2 = d1;
          tx = sx;
          ty = sy;
          d1 = d;
          sx = p[0];
          sy = p[1];
          id = (cx + i) * 131 + (cy + j);
        } else if (d < d2) {
          d2 = d;
          tx = p[0];
          ty = p[1];
        }
      }
    }
    const r = Math.sqrt((sx - o.x) * (sx - o.x) + (sy - o.y) * (sy - o.y)) / reachPx;
    // Distance to the bisector of the two nearest sites, so `crackPx` is a uniform line width
    // (sqrt(d2) - sqrt(d1) thinned near sites and swelled between close ones: hairline to ~3x).
    const ex = tx - sx, ey = ty - sy, el = Math.sqrt(ex * ex + ey * ey) || 1;
    const edge = Math.abs(((x - (sx + tx) / 2) * ex + (y - (sy + ty) / 2) * ey) / el);
    return { id, r: r + 0.25 * hash01(id, 3, seed0 + 2) + 0.05, edge };
  };
  return {
    shard: (x, y) => eval2(x, y).id,
    mask: (x, y, t) => (t * 1.4 - eval2(x, y).r > 0 ? 1 : 0),
    crack: (x, y, t) => {
      const e = eval2(x, y);
      const flip = t * 1.4 - e.r;
      return flip > -0.03 && flip < 0.3 ? (1 - ramp(0, crackPx, e.edge)) * (1 - ramp(0.12, 0.3, flip)) : 0;
    },
  };
}
