/**
 * The hard clamps against each other. Found by the torture suite and pinned here in small:
 *
 * - a clamp correction hands the particle no speed (plain Verlet turns the whole correction
 *   into velocity, and a clamp that teleports then feeds the cloth energy every substep);
 * - the order of precedence when the clamps cannot all hold: tether, capsule, twist, with the
 *   substep counted as unsettled;
 * - a correction path that only grazes a capsule is left alone;
 * - a push out of one capsule that ends in another is followed round;
 * - the substep count also bounds the explicit drag rate;
 * - a quad with no rest area catches no wind (and divides nothing by zero).
 */
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@sakugra/contracts';
import { CONTACT_NONE, CONTACT_RADIAL, CONTACT_SWEPT, STABILITY_H_RATE, buildWorld, planSubsteps, resolveCapsule, segmentDistance, type ClothWorld } from '../src/index.ts';
import { MPT, boneTrack, chain, dist, ladder, multiTrack, runTicks } from './helpers.ts';

const still = boneTrack();
const speed = (w: ClothWorld, i: number): number => Math.hypot(w.x[i * 3] - w.prev[i * 3], w.x[i * 3 + 1] - w.prev[i * 3 + 1], w.x[i * 3 + 2] - w.prev[i * 3 + 2]) / w.h;
const put = (w: ClothWorld, i: number, p: Vec3): void => {
  w.x.set(p, i * 3);
  w.prev.set(p, i * 3);
};

describe('a clamp correction hands the particle no speed', () => {
  it('tether: a particle found far outside its tether is put on it and stays slow', () => {
    const w = buildWorld([chain(2, { stretch_k: 1, bend_k: 0 })], still, MPT);
    w.reset();
    put(w, 1, [0, 1.3 - 0.3, 0]);
    w.sampleWind(0);
    w.step(0);
    const max = 0.07 * 1.08;
    expect(dist(w.x, 0, 1)).toBeLessThanOrEqual(max + 1e-12);
    expect(w.pulled[1]).toBe(1);
    // plain Verlet would have turned the 22 cm correction into this much speed
    expect((0.3 - max) / w.h).toBeGreaterThan(40);
    expect(speed(w, 1)).toBeLessThan(0.5);
  });

  it('tether: a particle dragged by its anchor still takes the anchor\'s speed (the string is not made of rubber)', () => {
    // soft spring: the weight alone stretches the link past the tether, so the tether carries it
    const up = boneTrack({ n: 200, periodic: false, pos: (_ph, t) => [0, 1.3 + 0.005 * t, 0] });
    const w = buildWorld([chain(2, { stretch_k: 20, bend_k: 0, damping: 0 })], up, MPT);
    w.reset();
    runTicks(w, up.n_ticks, 150);
    expect(w.pulled[1]).toBe(1);
    const vy = (w.x[4] - w.prev[4]) / w.h;
    expect(vy).toBeGreaterThan(0.95);
    expect(vy).toBeLessThan(1.05);
  });

  it('twist: a rung found a third of a turn round is put on the limit and stays slow', () => {
    const w = buildWorld([ladder()], still, MPT);
    w.reset();
    const y = w.x[8 * 3 + 1];
    const a = (120 * Math.PI) / 180;
    put(w, 8, [-0.035 * Math.cos(a), y, -0.035 * Math.sin(a)]);
    put(w, 9, [0.035 * Math.cos(a), y, 0.035 * Math.sin(a)]);
    expect(w.audit(0).max_twist_rad).toBeCloseTo(a, 6);
    w.sampleWind(0);
    w.step(0);
    expect(w.audit(1).max_twist_rad).toBeLessThanOrEqual((35 * Math.PI) / 180 + 1e-9);
    expect(w.counters[0].twist).toBe(1);
    // plain Verlet would have turned the 85 degree correction into this much speed
    expect((2 * 0.035 * Math.sin(((120 - 35) / 2) * (Math.PI / 180))) / w.h).toBeGreaterThan(20);
    expect(Math.max(speed(w, 8), speed(w, 9))).toBeLessThan(2);
  });
});

describe('precedence when the clamps cannot all hold: tether, then capsule, then twist', () => {
  // A ball on its own bone is driven straight over the point a short strand hangs from. While
  // it covers the anchor there is nowhere outside the ball inside the tether.
  const sweep = multiTrack(
    { Spine: {}, Arm: { pos: (ph) => [-0.4 + 0.8 * ph, 1.3, 0] } },
    { n: 200, periodic: false, capsules: [{ id: 'ball', bone: 'Arm', a: [0, -0.05, 0], b: [0, 0.05, 0], radius: 0.12 }] },
  );

  it('the tether wins, the particle it holds inside is flagged, the substep is counted, and nothing is flung', () => {
    const w = buildWorld([chain(2)], sweep, MPT);
    w.reset();
    let tether = 0, heldInside = 0, freeInside = 0, top = 0, unsettledSteps = 0;
    runTicks(w, sweep.n_ticks, 199, 0, (k) => {
      const a = w.audit(k);
      tether = Math.max(tether, a.max_tether_excess_m);
      if (w.unsettled[0]) unsettledSteps++;
      if (w.pulled[1]) heldInside = Math.max(heldInside, a.max_penetration_m);
      else freeInside = Math.max(freeInside, a.max_penetration_m);
      top = Math.max(top, speed(w, 1));
    });
    expect(tether).toBeLessThanOrEqual(1e-12);
    expect(heldInside).toBeGreaterThan(0.03);
    expect(freeInside).toBeLessThan(1e-9);
    expect(unsettledSteps).toBeGreaterThan(10);
    expect(w.counters[0].unsettled).toBe(unsettledSteps);
    // the ball moves at 0.8 m/s; the strand is shoved round its anchor, not shot away
    expect(top).toBeLessThan(5);
    // afterwards the ball is gone and the clamps are at rest again
    expect(w.unsettled[0]).toBe(0);
    expect(w.audit(199 * w.plan.substeps).max_penetration_m).toBeLessThan(1e-9);
  });

  it('a quiet ladder never has an unsettled substep', () => {
    const sway = boneTrack({ pos: (ph) => [0.05 * Math.sin(2 * Math.PI * ph), 1.3, 0] });
    const w = buildWorld([ladder()], sway, MPT);
    w.reset();
    runTicks(w, sway.n_ticks, 480);
    expect(w.counters[0].unsettled).toBe(0);
  });
});

describe('a correction path that only grazes a capsule', () => {
  const out = new Float64Array(6);
  // capsule along Y through the origin, radius 0.1
  const hit = (q0: Vec3, q1: Vec3, graze: boolean): number => resolveCapsule(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], 0, 0, 0, 0, 1, 0, 0.1, true, out, graze);

  it('the particle\'s own path that clips the capsule is stopped; the same path as a clamp correction is left alone', () => {
    // a chord at x = 0.09: in at z = -0.044, out at z = +0.044, both ends outside on the +x side
    expect(hit([0.09, 0.5, -0.08], [0.09, 0.5, 0.08], false)).toBe(CONTACT_SWEPT);
    expect(hit([0.09, 0.5, -0.08], [0.09, 0.5, 0.08], true)).toBe(CONTACT_NONE);
  });

  it('negative: a correction that ends on the far side, or inside, is still resolved', () => {
    expect(hit([0.15, 0.5, 0], [-0.15, 0.5, 0], true)).toBe(CONTACT_SWEPT);
    expect(Math.hypot(out[0], out[2])).toBeCloseTo(0.1, 12);
    expect(out[0]).toBeGreaterThan(0);
    expect(hit([0.15, 0.5, 0], [0.05, 0.5, 0.01], true)).toBe(CONTACT_RADIAL);
    expect(Math.hypot(out[0], out[2])).toBeCloseTo(0.1, 12);
    const strict = Array.from(out);
    expect(hit([0.15, 0.5, 0], [0.05, 0.5, 0.01], false)).toBe(CONTACT_RADIAL);
    expect(Array.from(out)).toEqual(strict);
  });
});

describe('several capsules', () => {
  it('a strand that hangs into the groove between two overlapping capsules rests on both, inside neither', () => {
    // two bars along X, 10 cm apart, padded radius 7.3 cm: they overlap, and the groove between them is 7.2 cm under the anchor
    const bars = (['near', 'far'] as const).map((id, i) => ({ id, bone: 'Spine', a: [-0.3, -0.125, i ? 0.05 : -0.05] as Vec3, b: [0.3, -0.125, i ? 0.05 : -0.05] as Vec3, radius: 0.06 }));
    const track = boneTrack({ capsules: bars });
    // soft spring: the weight carries the particle down into the groove
    const w = buildWorld([chain(2, { stretch_k: 20, bend_k: 0, anchor: { bone: 'Spine', points: [[0, 0, 0.004]] } })], track, MPT);
    w.reset();
    runTicks(w, track.n_ticks, 600);
    const R = w.pieces[0].capR[0];
    const gap = bars.map((c) => segmentDistance(w.x[3], w.x[4] - 1.3, w.x[5], c.a[0], c.a[1], c.a[2], c.b[0] - c.a[0], 0, 0) - R);
    expect(gap[0]).toBeGreaterThan(-1e-9);
    expect(gap[1]).toBeGreaterThan(-1e-9);
    // it touches both, to within the few micrometres it falls in one substep (g h^2)
    expect(gap[0]).toBeLessThan(5e-5);
    expect(gap[1]).toBeLessThan(5e-5);
    expect(speed(w, 1)).toBeLessThan(1e-3);
    expect(w.unsettled[0]).toBe(0);
  });
});

describe('explicit drag and the substep count', () => {
  it('the substep is short enough for the fastest drag rate: h * rate <= 1', () => {
    expect(STABILITY_H_RATE).toBe(1);
    expect(planSubsteps(still, 0, 0).substeps).toBe(1);
    expect(planSubsteps(still, 0, 200).for_stability).toBe(1);
    expect(planSubsteps(still, 0, 1000).for_stability).toBe(5);
    expect(planSubsteps(still, 0, 1001).for_stability).toBe(6);
  });

  it('light cloth with heavy drag asks for more substeps than its springs do, and stays finite in a gale', () => {
    const wind = { base: [0, 0, -30] as Vec3, curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 };
    const heavy = ladder({ aero: { drag: 0.02, lift: 0.02 }, wind });
    const light = ladder({ particle_mass: 0.0005, stretch_k: 10, bend_k: 1, aero: { drag: 1, lift: 1 }, wind });
    const a = buildWorld([heavy], still, MPT);
    const b = buildWorld([light], still, MPT);
    // the light piece's springs are no stiffer per unit mass, yet it needs the finer step
    expect(b.plan.for_stability).toBeGreaterThan(a.plan.for_stability);
    expect(b.h * ((2 * (1 + 1)) / 0.0005)).toBeLessThanOrEqual(1 + 1e-12);
    const topSpeed = (w: ClothWorld): number => {
      w.reset();
      let top = 0;
      runTicks(w, still.n_ticks, 400, 0, () => {
        top = Math.max(top, speed(w, 8), speed(w, 9));
      });
      expect(w.audit(0).nonfinite).toBe(0);
      return top;
    };
    // nothing outruns the 30 m/s wind
    expect(topSpeed(b)).toBeLessThan(30);
    // negative: at the count the springs alone ask for, the drag term is unstable and the cloth
    // is thrown about at several times the wind speed (only the tether keeps it in place)
    const coarse = buildWorld([light], still, MPT, { substeps: a.plan.substeps });
    expect(topSpeed(coarse)).toBeGreaterThan(100);
  });
});

describe('a quad with no rest area', () => {
  it('catches no wind and divides nothing by zero', () => {
    const wind = { base: [3, 0, -5] as Vec3, curl_amp: 2, curl_scale: 0.5, rho: 1, seed: 3 };
    const flat = ladder({ anchor: { bone: 'Spine', points: [[0, 0, 0], [0, 0, 0]] }, aero: { drag: 0.3, lift: 0.3 }, wind });
    const w = buildWorld([flat], still, MPT);
    w.reset();
    const before = Array.from(w.x);
    runTicks(w, still.n_ticks, 240);
    expect(w.audit(0).nonfinite).toBe(0);
    // no area, no force but gravity along the hang: it has not moved sideways
    for (let i = 0; i < w.n; i++) {
      expect(Math.abs(w.x[i * 3] - before[i * 3])).toBeLessThan(1e-9);
      expect(Math.abs(w.x[i * 3 + 2] - before[i * 3 + 2])).toBeLessThan(1e-9);
    }
  });
});
