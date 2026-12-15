/**
 * The torture harness: seeded adversarial bone tracks, the three-piece test wardrobe, and the
 * runner that audits every substep. Shared by test/torture.test.ts and the dev scripts.
 */
import { Xoshiro128, type ClothSpec, type PosedRigTrack, type Quat, type Vec3 } from '@sakugra/contracts';
import { buildWorld, frameToLocal, segmentDistance, type ClothPiece, type ClothWorld } from '../src/index.ts';
import { MPT, boneTrack, chain, grid, ladder } from './helpers.ts';

export const TICKS = 25_000;
/** Ticks of stillness after a run (3 seconds). */
export const REST_TICKS = 600;

// ---------------------------------------------------------------- harness

export interface Report {
  ticks: number;
  substeps: number;
  nonfinite: number;
  /** Largest distance past a tether length, metres. */
  tetherExcess: number;
  /** Largest rung twist past the piece's limit, radians, in substeps where the piece's clamps settled. */
  twistExcess: number;
  /** The same as a distance: how far a rung end sits past the limit, metres (every rung, however narrow). */
  twistExcessArc: number;
  /** The angle in substeps where they did not settle: tether and capsule had precedence over the twist limit. */
  twistExcessUnsettled: number;
  /** Piece-substeps in which the clamps did not settle, and all piece-substeps. */
  unsettled: number;
  pieceSubsteps: number;
  /** Deepest a particle sat inside a capsule in a substep where its tether did not act on it and its piece's clamps settled. */
  freeInside: number;
  /** The same in substeps where they did not settle (a particle pinched between two capsules). */
  freeInsideUnsettled: number;
  /** Deepest a particle sat inside a capsule in a substep where its tether pulled it there. */
  tetheredInside: number;
  /** Substeps in which a particle not held by its tether went from outside to outside through a capsule's core. */
  tunnels: number;
  tunnelsBy: Record<string, number>;
  maxSpeed: number;
  maxStretch: number;
  /** After the run the bones and the wind field are frozen for REST_TICKS: top speed over the last tenth, m/s, and the stretch left. */
  restSpeed: number;
  restStretch: number;
  contacts: number;
  swept: number;
  tetherClamps: number;
  twistClamps: number;
}

/** Smallest distance between segments p + s u and q + t v (s, t in [0, 1]). */
export function segSegDistance(p: ArrayLike<number>, po: number, u: number[], q: number[], v: number[]): number {
  const w = [p[po] - q[0], p[po + 1] - q[1], p[po + 2] - q[2]];
  const a = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
  const b = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const c = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const d = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  const e = v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
  const den = a * c - b * b;
  const clamp = (z: number): number => (z < 0 ? 0 : z > 1 ? 1 : z);
  let s = den > 1e-18 ? clamp((b * e - c * d) / den) : 0;
  let t = c > 1e-18 ? clamp((b * s + e) / c) : 0;
  s = a > 1e-18 ? clamp((b * t - d) / a) : 0;
  t = c > 1e-18 ? clamp((b * s + e) / c) : 0;
  return Math.hypot(w[0] + s * u[0] - t * v[0], w[1] + s * u[1] - t * v[1], w[2] + s * u[2] - t * v[2]);
}

/**
 * Largest twist of a rung past the piece's limit against the rung above it, about the line
 * through the two rung midpoints: as an angle, and as the distance the rung's end sits past
 * the limit. Written out here on its own, apart from the solver's clamp and audit.
 */
export function worstTwist(w: ClothWorld, p: ClothWorld['pieces'][number]): { rad: number; arc_m: number } {
  const x = w.x;
  const limit = (p.spec.twist_limit_deg * Math.PI) / 180;
  const worst = { rad: 0, arc_m: 0 };
  for (let r = 1; r < p.rows; r++) {
    const a0 = (p.offset + (r - 1) * 2) * 3, a1 = a0 + 3, b0 = (p.offset + r * 2) * 3, b1 = b0 + 3;
    const axis = [0, 1, 2].map((d) => (x[b0 + d] + x[b1 + d] - x[a0 + d] - x[a1 + d]) / 2);
    const al = Math.hypot(...axis);
    if (al < 1e-12) continue;
    const u = axis.map((v) => v / al);
    const flat = (i: number, j: number): number[] => {
      const rung = [0, 1, 2].map((d) => x[j + d] - x[i + d]);
      const along = rung[0] * u[0] + rung[1] * u[1] + rung[2] * u[2];
      return rung.map((v, d) => v - along * u[d]);
    };
    const ra = flat(a0, a1), rb = flat(b0, b1);
    const la = Math.hypot(...ra), lb = Math.hypot(...rb);
    if (la < 1e-12 || lb < 1e-12) continue;
    const c = (ra[0] * rb[0] + ra[1] * rb[1] + ra[2] * rb[2]) / (la * lb);
    const sn = (u[0] * (ra[1] * rb[2] - ra[2] * rb[1]) + u[1] * (ra[2] * rb[0] - ra[0] * rb[2]) + u[2] * (ra[0] * rb[1] - ra[1] * rb[0])) / (la * lb);
    const over = Math.abs(Math.atan2(sn, c)) - limit;
    // the angle of a rung that has lost its width (under a millimetre across the axis) is noise
    if (la >= 1e-3 && lb >= 1e-3) worst.rad = Math.max(worst.rad, over);
    worst.arc_m = Math.max(worst.arc_m, (over * lb) / 2);
  }
  return worst;
}

export function torture(pieces: (ClothPiece | ClothSpec)[], track: PosedRigTrack, ticks = TICKS): Report {
  const w: ClothWorld = buildWorld(pieces, track, MPT);
  w.reset();
  const S = w.plan.substeps;
  const caps = track.capsules.map((c) => ({ slot: w.frames.slot(c.bone), a: [c.a[0], c.a[1], c.a[2]], e: [c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]] }));
  const nc = caps.length;
  // particle position in every capsule's frame at the previous substep
  const before = new Float64Array(w.n * nc * 3);
  const now = new Float64Array(3);
  const owner = new Int32Array(w.n);
  w.pieces.forEach((p, pi) => owner.fill(pi, p.offset, p.offset + p.n));
  const local = (k: number, into: Float64Array | null, rep: Report | null): void => {
    const row = w.frames.row(k);
    for (let i = 0; i < w.n; i++) {
      const p = w.pieces[owner[i]];
      if (i < p.offset + p.cols) continue;
      for (let ci = 0; ci < nc; ci++) {
        const c = caps[ci];
        frameToLocal(w.frames, row, c.slot, w.x[i * 3], w.x[i * 3 + 1], w.x[i * 3 + 2], now, 0);
        const o = (i * nc + ci) * 3;
        if (rep) {
          const R = p.capR[ci];
          const d1 = segmentDistance(now[0], now[1], now[2], c.a[0], c.a[1], c.a[2], c.e[0], c.e[1], c.e[2]);
          const d0 = segmentDistance(before[o], before[o + 1], before[o + 2], c.a[0], c.a[1], c.a[2], c.e[0], c.e[1], c.e[2]);
          if (R - d1 > 0) {
            if (w.pulled[i]) rep.tetheredInside = Math.max(rep.tetheredInside, R - d1);
            else if (w.unsettled[owner[i]]) rep.freeInsideUnsettled = Math.max(rep.freeInsideUnsettled, R - d1);
            else rep.freeInside = Math.max(rep.freeInside, R - d1);
          }
          if (!w.pulled[i] && d0 >= R - 1e-9 && d1 >= R - 1e-9) {
            const core = segSegDistance(before, o, [now[0] - before[o], now[1] - before[o + 1], now[2] - before[o + 2]], c.a, c.e);
            if (core < 0.5 * R) {
              rep.tunnels++;
              rep.tunnelsBy[`${p.spec.id}/${track.capsules[ci].id}`] = (rep.tunnelsBy[`${p.spec.id}/${track.capsules[ci].id}`] ?? 0) + 1;
            }
          }
        }
        if (into) into.set(now, o);
      }
    }
  };
  const rep: Report = { ticks, substeps: S, nonfinite: 0, tetherExcess: -Infinity, twistExcess: -Infinity, twistExcessArc: -Infinity, twistExcessUnsettled: -Infinity, unsettled: 0, pieceSubsteps: 0, freeInside: 0, freeInsideUnsettled: 0, tetheredInside: 0, restSpeed: 0, restStretch: 0, tunnels: 0, tunnelsBy: {}, maxSpeed: 0, maxStretch: 0, contacts: 0, swept: 0, tetherClamps: 0, twistClamps: 0 };
  local(0, before, null);
  for (let t = 0; t < ticks; t++) {
    w.sampleWind(t % track.n_ticks);
    for (let s = 0; s < S; s++) {
      const k = t * S + s;
      w.step(k);
      const a = w.audit(k + 1);
      rep.nonfinite += a.nonfinite;
      rep.tetherExcess = Math.max(rep.tetherExcess, a.max_tether_excess_m);
      rep.maxStretch = Math.max(rep.maxStretch, a.max_stretch_ratio);
      w.pieces.forEach((p, pi) => {
        rep.pieceSubsteps++;
        if (w.unsettled[pi]) rep.unsettled++;
        if (p.cols !== 2) return;
        const over = worstTwist(w, p);
        if (w.unsettled[pi]) rep.twistExcessUnsettled = Math.max(rep.twistExcessUnsettled, over.rad);
        else {
          rep.twistExcess = Math.max(rep.twistExcess, over.rad);
          rep.twistExcessArc = Math.max(rep.twistExcessArc, over.arc_m);
        }
      });
      for (let i = 0; i < w.n * 3; i++) {
        const v = Math.abs(w.x[i] - w.prev[i]) / w.h;
        if (v > rep.maxSpeed) rep.maxSpeed = v;
      }
      local(k + 1, before, rep);
    }
  }
  // the aftermath: bones and wind field frozen where the run ended
  const last = ticks * S;
  for (let t = 0; t < REST_TICKS; t++) {
    for (let s = 0; s < S; s++) w.step(last, true);
    if (t < REST_TICKS * 0.9) continue;
    for (let i = 0; i < w.n * 3; i++) {
      const v = Math.abs(w.x[i] - w.prev[i]) / w.h;
      if (v > rep.restSpeed) rep.restSpeed = v;
    }
  }
  const end = w.audit(last);
  rep.nonfinite += end.nonfinite;
  rep.restStretch = end.max_stretch_ratio;
  for (const c of w.counters) {
    rep.contacts += c.contacts;
    rep.swept += c.swept;
    rep.tetherClamps += c.tether;
    rep.twistClamps += c.twist;
  }
  return rep;
}

// ---------------------------------------------------------------- adversarial tracks

export const qmul = (a: Quat, b: Quat): Quat => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];

export interface Chaos {
  /** Top speed, m/s, and the largest single-tick jump, m. */
  vmax: number;
  jerk: number;
  /** Top spin, rad/s. */
  wmax: number;
  /** Half size of the box the bone is kept in, and its centre. */
  box: number;
  centre: Vec3;
}

/** A seeded bone path of straight runs, sudden jumps, spins and stops, reflected inside a box. */
export function chaosPath(seed: number, n: number, c: Chaos): { pos: Float64Array; rot: Float64Array } {
  const rng = new Xoshiro128(seed);
  const pos = new Float64Array(n * 3);
  const rot = new Float64Array(n * 4);
  const p: Vec3 = [...c.centre];
  let q: Quat = [0, 0, 0, 1];
  let v: Vec3 = [0, 0, 0];
  let wv: Vec3 = [0, 0, 0];
  let left = 0;
  for (let t = 0; t < n; t++) {
    if (left-- <= 0) {
      left = Math.floor(rng.range(3, 60));
      const mode = rng.range(0, 1);
      const sp = mode < 0.15 ? 0 : rng.range(0, c.vmax);
      v = [rng.range(-1, 1) * sp, rng.range(-1, 1) * sp * 0.5, rng.range(-1, 1) * sp];
      const ws = mode > 0.8 ? c.wmax : rng.range(0, c.wmax * 0.3);
      wv = [rng.range(-1, 1) * ws * 0.3, rng.range(-1, 1) * ws, rng.range(-1, 1) * ws * 0.3];
      if (mode > 0.9) for (let d = 0; d < 3; d++) p[d] += rng.range(-1, 1) * c.jerk * 0.57;
    }
    for (let d = 0; d < 3; d++) {
      p[d] += v[d] * 0.005;
      if (p[d] > c.centre[d] + c.box) { p[d] = c.centre[d] + c.box; v[d] = -v[d]; }
      if (p[d] < c.centre[d] - c.box) { p[d] = c.centre[d] - c.box; v[d] = -v[d]; }
    }
    const wl = Math.hypot(...wv);
    if (wl > 0) {
      const half = (wl * 0.005) / 2;
      const sh = Math.sin(half) / wl;
      q = qmul([wv[0] * sh, wv[1] * sh, wv[2] * sh, Math.cos(half)], q);
      const ql = Math.hypot(...q);
      q = [q[0] / ql, q[1] / ql, q[2] / ql, q[3] / ql];
    }
    pos.set(p, t * 3);
    rot.set(q, t * 4);
  }
  return { pos, rot };
}

export function chaosTrack(seed: number, bones: Record<string, Chaos>, capsules: PosedRigTrack['capsules']): PosedRigTrack {
  const names = Object.keys(bones);
  // one-shot: the path does not close, and a wrap from its end to its start would be one more (unbounded) jump
  const base = boneTrack({ n: TICKS, keys: [0], periodic: false });
  const pos = new Float64Array(TICKS * names.length * 3);
  const rot = new Float64Array(TICKS * names.length * 4);
  names.forEach((name, b) => {
    const path = chaosPath(seed + 17 * b, TICKS, bones[name]);
    for (let t = 0; t < TICKS; t++) {
      pos.set(path.pos.subarray(t * 3, t * 3 + 3), (t * names.length + b) * 3);
      rot.set(path.rot.subarray(t * 4, t * 4 + 4), (t * names.length + b) * 4);
    }
  });
  return { ...base, bones: names, pos, rot, capsules };
}

export const gale = (seed: number, amp: number, base: Vec3 = [1, 0, -2]): ClothSpec['wind'] => ({ base, curl_amp: amp, curl_scale: 0.4, rho: 1.5, seed });
export const TORSO = { id: 'torso', bone: 'Spine', a: [0, -0.4, 0] as Vec3, b: [0, 0.1, 0] as Vec3, radius: 0.1 };
/** Three pieces pinned around the torso capsule, outside it. */
export const trio = (over: Partial<ClothSpec>, seed: number, amp: number): ClothSpec[] => [
  ladder({ id: 'ribbon', rows: 7, anchor: { bone: 'Spine', points: [[-0.03, 0.05, -0.13], [0.03, 0.05, -0.13]] }, aero: { drag: 0.2, lift: 0.2 }, wind: gale(seed, amp), ...over }),
  chain(6, { id: 'strand', anchor: { bone: 'Spine', points: [[0.13, 0.05, 0]] }, aero: { drag: 0.05, lift: 0.05 }, wind: gale(seed + 1, amp), ...over }),
  grid(4, 3, { id: 'panel', anchor: { bone: 'Spine', points: [[-0.07, 0.05, 0.13], [0, 0.05, 0.14], [0.07, 0.05, 0.13]] }, aero: { drag: 0.2, lift: 0.2 }, wind: gale(seed + 2, amp), ...over }),
];
