/**
 * Periodic orbit: Poincare period-map convergence in 12 to 16 cycles below 1e-5 texels with no
 * ramp or blend, the 2T period-doubling guard (10% damping raises, then re-convergence),
 * honest telemetry when it does not close, and the defined one-shot behaviour.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ClothBake, cos, sha256Hex, sin, validate, type ClothSpec } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { CREEP_WINDOW, DAMPING_RAISE, DOUBLING_RATIO, ORBIT_MAX_CYCLES, ORBIT_MIN_CYCLES, ORBIT_TOL_TEXELS, buildWorld, simulateClothPiece, simulateClothSet, type ClothPiece } from '../src/index.ts';
import { MPT, TAU, boneTrack, chain, ladder, runTicks, stripComments } from './helpers.ts';

const golden = makeGolden(import.meta.url, './golden.orbit.json');
const bytes = (a: Float64Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const maxDiffTexels = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let m = 0;
  for (let i = 0; i < a.length; i += 3) m = Math.max(m, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
  return m / MPT;
};

const sway = boneTrack({ pos: (ph) => [0.08 * sin(TAU * ph), 1.3 + 0.02 * cos(2 * TAU * ph), 0], nominal_velocity: [0, 0, 1.2] });
const streamer = (over: Partial<ClothSpec> = {}): ClothSpec =>
  ladder({ damping: 5.5, aero: { drag: 0.2, lift: 0.2 }, rest_hang: { dir: [0, -1, -0.3], k: 0.25 }, wind: { base: [0, 0, 0], curl_amp: 0.35, curl_scale: 0.6, rho: 0.6, seed: 5 }, ...over });

describe('Poincare period map', () => {
  const r = simulateClothPiece(streamer(), sway, MPT);

  it('the constants are the ones the scope names', () => {
    expect([ORBIT_MIN_CYCLES, ORBIT_MAX_CYCLES, ORBIT_TOL_TEXELS, DAMPING_RAISE]).toEqual([12, 16, 1e-5, 1.1]);
    expect(DOUBLING_RATIO).toBeLessThan(0.5);
    expect(CREEP_WINDOW).toBeGreaterThan(2);
  });

  it('closes below 1e-5 texels in 12 to 16 cycles, positions and velocities, with no damping raise', () => {
    expect(validate(ClothBake, r.bake)).toEqual([]);
    expect(r.telemetry.converged).toBe(true);
    expect(r.bake.telemetry.cycles).toBeGreaterThanOrEqual(12);
    expect(r.bake.telemetry.cycles).toBeLessThanOrEqual(16);
    expect(r.telemetry.total_cycles).toBe(r.bake.telemetry.cycles);
    expect(r.bake.telemetry.residual_texels).toBeLessThan(1e-5);
    expect(r.telemetry.velocity_residual_texels).toBeLessThan(1e-5);
    expect(r.bake.telemetry.damping_scale).toBe(1);
    expect(r.bake.telemetry.period_doubling_detected).toBe(false);
    expect(r.telemetry.damping_raises).toBe(0);
    expect(r.telemetry.residual_history_texels.length).toBe(r.bake.telemetry.cycles);
    expect(r.telemetry.residual_history_texels[0]).toBeGreaterThan(0.1);
  });

  it('the loop proof is real: +T and +2T land on the start, and the reported residual covers the baked period', () => {
    expect(r.loop).not.toBeNull();
    expect(maxDiffTexels(r.loop!.afterT, r.loop!.start)).toBeLessThan(1e-5);
    expect(r.loop!.residual_2T_texels).toBeLessThan(1e-5);
    expect(maxDiffTexels(r.loop!.after2T, r.loop!.start)).toBeCloseTo(r.loop!.residual_2T_texels, 12);
    expect(r.bake.telemetry.residual_texels).toBeGreaterThanOrEqual(maxDiffTexels(r.loop!.afterT, r.loop!.start));
    // the bake is a moving loop, not a frozen pose
    expect(maxDiffTexels(r.dense.subarray(0, 30), r.dense.subarray(60 * 30, 61 * 30))).toBeGreaterThan(1);
  });

  it('no ramp, no blend: the baked loop is the plain iteration of the map from the rest hang, bit for bit', () => {
    const w = buildWorld([streamer()], sway, MPT);
    w.reset();
    runTicks(w, sway.n_ticks, r.telemetry.total_cycles * sway.n_ticks);
    expect(sha256Hex(bytes(w.x))).toBe(sha256Hex(bytes(r.loop!.start)));
    // and every baked tick is where the same plain stepping goes next
    for (let t = 0; t < sway.n_ticks; t++) {
      if (t % 17 === 0 || t === sway.n_ticks - 1) expect(Array.from(w.x)).toEqual(Array.from(r.dense.subarray(t * 30, (t + 1) * 30)));
      runTicks(w, sway.n_ticks, 1, t);
    }
    expect(Array.from(w.x)).toEqual(Array.from(r.loop!.afterT));
    // keys are samples of that same track
    r.bake.key_ticks.forEach((tick, k) => expect(Array.from(r.bake.positions.subarray(k * 30, (k + 1) * 30))).toEqual(Array.from(r.dense.subarray(tick * 30, (tick + 1) * 30))));
    expect(r.bake.key_ticks).toEqual(sway.key_ticks);
  });

  it('no ramp, no blend: the orbit source has no interpolation toward closure', () => {
    const code = stripComments(readFileSync(fileURLToPath(new URL('../src/orbit.ts', import.meta.url)), 'utf8'));
    expect(code).not.toMatch(/lerp|ramp|blend|mix\(|crossfade|smoothstep/i);
  });

  it('negative: stopped after 3 cycles it has not closed, and says so instead of hiding the gap', () => {
    const early = simulateClothPiece(streamer(), sway, MPT, { min_cycles: 3, max_cycles: 3, max_damping_raises: 0 });
    expect(early.telemetry.converged).toBe(false);
    expect(early.bake.telemetry.cycles).toBe(3);
    expect(early.bake.telemetry.residual_texels).toBeGreaterThan(1e-5);
    const gap = maxDiffTexels(early.loop!.afterT, early.loop!.start);
    expect(gap).toBeGreaterThan(1e-5);
    expect(early.bake.telemetry.residual_texels).toBeGreaterThanOrEqual(gap);
    expect(early.bake.telemetry.damping_scale).toBe(1);
  });

  it('respects the cycle budget and tolerance options, and a set of one is the piece', () => {
    const loose = simulateClothPiece(streamer(), sway, MPT, { tol_texels: 1e-2, min_cycles: 2, max_cycles: 16 });
    expect(loose.telemetry.converged).toBe(true);
    expect(loose.bake.telemetry.cycles).toBeLessThan(12);
    expect(loose.bake.telemetry.cycles).toBeGreaterThanOrEqual(2);
    const set = simulateClothSet([streamer()], sway, MPT);
    expect(set.converged).toBe(true);
    expect(set.cycles).toBe(r.bake.telemetry.cycles);
    expect(set.substeps_per_tick).toBe(r.bake.telemetry.substeps_per_tick);
    expect(Array.from(set.pieces[0].bake.positions)).toEqual(Array.from(r.bake.positions));
    expect(() => simulateClothPiece(streamer(), sway, MPT, { initial: { x: new Float64Array(3), prev: new Float64Array(3) } })).toThrow(/initial/);
    expect(() => simulateClothPiece({ ...streamer(), cols: 3 }, sway, MPT)).toThrow();
  });

  it('is deterministic and pinned', () => {
    const again = simulateClothPiece(streamer(), sway, MPT);
    expect(sha256Hex(bytes(again.bake.positions))).toBe(sha256Hex(bytes(r.bake.positions)));
    golden('streamer on sway, key positions', sha256Hex(bytes(r.bake.positions)));
    golden('streamer on sway, dense track', sha256Hex(bytes(r.dense)));
  });
});

describe('2T period-doubling guard', () => {
  // A pendulum whose pivot bobs once per period T while its own period is 2T: the classic
  // parametric resonance. Under light damping the swing locks into a 2T subharmonic.
  const L = 9.81 * (1.2 / TAU) ** 2;
  const bob = boneTrack({ pos: (ph) => [0, 1.3 + 0.03 * Math.cos(TAU * ph), 0] });
  const pendulum = (damping: number): ClothPiece => ({ spec: chain(2, { seg_len_m: L, stretch_k: 2000, bend_k: 0, damping, tether_ratio: 1.5 }), ext: { spring_zeta: 0.05 } });
  const tilted = (damping: number): { x: Float64Array; prev: Float64Array } => {
    const w = buildWorld([pendulum(damping)], bob, MPT);
    w.reset();
    const x = w.x.slice();
    x[3] = x[0] + L * Math.sin(0.3);
    x[4] = x[1] - L * Math.cos(0.3);
    return { x, prev: x.slice() };
  };

  it('negative: with the guard off the subharmonic never closes, and the telemetry says so', () => {
    const r = simulateClothPiece(pendulum(0.2), bob, MPT, { initial: tilted(0.2), max_damping_raises: 0 });
    expect(r.telemetry.converged).toBe(false);
    expect(r.bake.telemetry.cycles).toBe(16);
    expect(r.bake.telemetry.residual_texels).toBeGreaterThan(0.1);
    expect(r.bake.telemetry.damping_scale).toBe(1);
    expect(maxDiffTexels(r.loop!.afterT, r.loop!.start)).toBeGreaterThan(0.1);
  });

  const guarded = simulateClothPiece(pendulum(0.2), bob, MPT, { initial: tilted(0.2) });

  it('detects the 2T lock, raises the damping in 10% steps and converges again inside the cycle budget', () => {
    const t = guarded.bake.telemetry;
    expect(t.period_doubling_detected).toBe(true);
    expect(guarded.telemetry.damping_raises).toBeGreaterThan(3);
    expect(t.damping_scale).toBeCloseTo(1.1 ** guarded.telemetry.damping_raises, 9);
    expect(guarded.telemetry.converged).toBe(true);
    expect(t.cycles).toBeGreaterThanOrEqual(12);
    expect(t.cycles).toBeLessThanOrEqual(16);
    expect(t.residual_texels).toBeLessThan(1e-5);
    expect(guarded.loop!.residual_2T_texels).toBeLessThan(1e-5);
    // every attempt before the last one used its whole budget
    expect(guarded.telemetry.total_cycles).toBe(guarded.telemetry.damping_raises * 16 + t.cycles);
  });

  it('the run is capped: with too few raises allowed it stops and reports the open orbit', () => {
    const r = simulateClothPiece(pendulum(0.2), bob, MPT, { initial: tilted(0.2), max_damping_raises: 2 });
    expect(r.telemetry.converged).toBe(false);
    expect(r.telemetry.damping_raises).toBe(2);
    expect(r.bake.telemetry.damping_scale).toBeCloseTo(1.21, 12);
    expect(r.telemetry.total_cycles).toBe(48);
  });

  it('negative: the same pendulum with enough damping of its own needs no raise and shows no 2T', () => {
    const r = simulateClothPiece(pendulum(9), bob, MPT, { initial: tilted(9) });
    expect(r.telemetry.converged).toBe(true);
    expect(r.bake.telemetry.period_doubling_detected).toBe(false);
    expect(r.bake.telemetry.damping_scale).toBe(1);
  });

  it('only the piece that is open is raised: a quiet neighbour keeps its damping', () => {
    const quiet = chain(3, { id: 'quiet', damping: 6 });
    const init = tilted(0.2);
    const w = buildWorld([pendulum(0.2), quiet], bob, MPT);
    w.reset();
    const x = w.x.slice();
    x.set(init.x, 0);
    const set = simulateClothSet([pendulum(0.2), quiet], bob, MPT, { initial: { x, prev: x.slice() } });
    expect(set.converged).toBe(true);
    expect(set.pieces[0].bake.telemetry.damping_scale).toBeGreaterThan(1.3);
    expect(set.pieces[0].bake.telemetry.period_doubling_detected).toBe(true);
    expect(set.pieces[1].bake.telemetry.damping_scale).toBe(1);
    expect(set.pieces[1].bake.telemetry.period_doubling_detected).toBe(false);
    expect(set.pieces[1].telemetry.damping_raises).toBe(0);
  });
});

describe('a map that creeps instead of ringing', () => {
  // A strand in thick air: the swing mode is over-damped and decays by a few percent a period.
  // More velocity damping cannot help it; the solver must notice, stop and report.
  const still = boneTrack();
  const thick = chain(4, { damping: 0.5, particle_mass: 0.01, aero: { drag: 3, lift: 0 } });
  const tilted = (): { x: Float64Array; prev: Float64Array } => {
    const w = buildWorld([thick], still, MPT);
    w.reset();
    const x = w.x.slice();
    for (let r = 1; r < 4; r++) {
      x[r * 3] = x[0] + 0.07 * r * Math.sin(0.5);
      x[r * 3 + 1] = x[1] - 0.07 * r * Math.cos(0.5);
    }
    return { x, prev: x.slice() };
  };

  it('is reported as an over-damped stall once a raise has not helped: not closed, not raised forty times', () => {
    const r = simulateClothPiece(thick, still, MPT, { initial: tilted() });
    expect(r.telemetry.converged).toBe(false);
    expect(r.telemetry.slow_contraction_detected).toBe(true);
    expect(r.telemetry.overdamped_stall).toBe(true);
    expect(r.bake.telemetry.period_doubling_detected).toBe(false);
    // a raise is tried, seen not to improve the contraction, and the solver stops (40 are allowed)
    expect(r.telemetry.damping_raises).toBeGreaterThanOrEqual(1);
    expect(r.telemetry.damping_raises).toBeLessThanOrEqual(3);
    expect(r.telemetry.total_cycles).toBe((r.telemetry.damping_raises + 1) * 16);
    expect(r.bake.telemetry.residual_texels).toBeGreaterThan(1e-5);
    const h = r.telemetry.residual_history_texels;
    for (let i = 1; i < h.length; i++) expect(h[i]).toBeLessThan(h[i - 1]);
  });

  it('negative: the same strand in thin air closes without any of that', () => {
    const r = simulateClothPiece({ ...thick, damping: 6, aero: { drag: 0.01, lift: 0 } }, still, MPT, { initial: tilted() });
    expect(r.telemetry.converged).toBe(true);
    expect(r.telemetry.overdamped_stall).toBe(false);
    expect(r.telemetry.damping_raises).toBe(0);
  });
});

describe('one-shot clips', () => {
  const lunge = boneTrack({ periodic: false, pos: (ph) => [0, 1.3 - 0.2 * ph, 0.6 * ph * ph], nominal_velocity: [0, 0, 0], keys: [0, 40, 80, 119] });
  const r = simulateClothPiece(streamer(), lunge, MPT);

  it('has no orbit: zero cycles, no loop proof, no damping raise, and a valid bake', () => {
    expect(validate(ClothBake, r.bake)).toEqual([]);
    expect(r.loop).toBeNull();
    expect(r.bake.telemetry.cycles).toBe(0);
    expect(r.telemetry.total_cycles).toBe(0);
    expect(r.bake.telemetry.damping_scale).toBe(1);
    expect(r.bake.telemetry.period_doubling_detected).toBe(false);
    expect(r.telemetry.periodic).toBe(false);
    expect(r.telemetry.converged).toBe(true);
    expect(r.n_dense_ticks).toBe(120);
    expect(r.bake.telemetry.tip_nyquist_ratio).toBeGreaterThanOrEqual(0);
    expect(r.bake.telemetry.tip_nyquist_ratio).toBeLessThan(1);
  });

  it('starts settled on the first pose from the rest hang, then is simulated forward once', () => {
    // the same thing by hand: hold tick 0 for the settle time, then step through the clip
    const w = buildWorld([streamer()], lunge, MPT);
    w.reset();
    const S = w.plan.substeps;
    for (let t = 0; t < 300; t++) {
      w.sampleWind(0);
      for (let s = 0; s < S; s++) w.step(0, true);
    }
    expect(Array.from(w.x)).toEqual(Array.from(r.dense.subarray(0, 30)));
    runTicks(w, lunge.n_ticks, 119);
    expect(Array.from(w.x)).toEqual(Array.from(r.dense.subarray(119 * 30, 120 * 30)));
    // settled: the last settle tick moved the cloth by less than a thousandth of a texel
    expect(r.telemetry.settle_residual_texels).toBeLessThan(1e-3);
    expect(r.bake.telemetry.residual_texels).toBe(r.telemetry.settle_residual_texels);
    // forward: the cloth follows the lunge and ends somewhere else
    expect(maxDiffTexels(r.dense.subarray(0, 30), r.dense.subarray(119 * 30, 120 * 30))).toBeGreaterThan(5);
    r.bake.key_ticks.forEach((tick, k) => expect(Array.from(r.bake.positions.subarray(k * 30, (k + 1) * 30))).toEqual(Array.from(r.dense.subarray(tick * 30, (tick + 1) * 30))));
  });

  it('negative: without the settle the first frame is the raw rest hang, still falling into place', () => {
    const raw = simulateClothPiece(streamer(), lunge, MPT, { settle_ms: 5 });
    expect(raw.telemetry.settle_residual_texels).toBeGreaterThan(1e-3);
    expect(maxDiffTexels(raw.dense.subarray(0, 30), r.dense.subarray(0, 30))).toBeGreaterThan(0.5);
  });

  it('is deterministic and pinned', () => {
    golden('streamer on lunge, key positions', sha256Hex(bytes(r.bake.positions)));
  });
});
