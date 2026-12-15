/**
 * Collision: the closed-form swept capsule test, the no-tunnel guarantee and its negative
 * control (`ccd: false`), Coulomb friction, the texel margin, and the derived substep count.
 */
import { describe, expect, it } from 'vitest';
import { ClothSpec, Xoshiro128, validate, type PosedRigTrack, type Vec3 } from '@sakugra/contracts';
import { CONTACT_NONE, CONTACT_RADIAL, CONTACT_SWEPT, MAX_SUBSTEPS, STABILITY_H_OMEGA, TRAVEL_RADIUS_RATIO, buildWorld, maxCapsuleTravelPerTick, planSubsteps, rayCapsuleEntry, resolveCapsule, segmentDistance, withCapsules, type ClothPiece } from '../src/index.ts';
import { MPT, TAU, boneTrack, chain, ladder, multiTrack, runTicks, yaw } from './helpers.ts';

// A capsule standing on the Y axis from y = 0 to y = 1, radius 0.1.
const A: Vec3 = [0, 0, 0], E: Vec3 = [0, 1, 0], R = 0.1;
const entry = (q0: Vec3, d: Vec3): number => rayCapsuleEntry(q0[0], q0[1], q0[2], d[0], d[1], d[2], A[0], A[1], A[2], E[0], E[1], E[2], R);
const resolve = (q0: Vec3, q1: Vec3, ccd = true): { mode: number; p: Vec3; n: Vec3 } => {
  const out = new Float64Array(6);
  const mode = resolveCapsule(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], A[0], A[1], A[2], E[0], E[1], E[2], R, ccd, out);
  return { mode, p: [out[0], out[1], out[2]], n: [out[3], out[4], out[5]] };
};
const depth = (p: Vec3): number => segmentDistance(p[0], p[1], p[2], A[0], A[1], A[2], E[0], E[1], E[2]);

describe('closed-form path against a capsule', () => {
  it('finds the entry time on the cylinder side and on both end spheres', () => {
    expect(entry([1, 0.5, 0], [-2, 0, 0])).toBeCloseTo(0.45, 12);
    expect(entry([0, 2, 0], [0, -2, 0])).toBeCloseTo(0.45, 12);
    expect(entry([0, -1, 0], [0, 2, 0])).toBeCloseTo(0.45, 12);
    expect(entry([1, 1.05, 0], [-2, 0, 0])).toBeCloseTo((1 - Math.sqrt(0.01 - 0.0025)) / 2, 12);
  });

  it('negative: a path that misses, stops short or leads away never enters', () => {
    expect(entry([1, 0.5, 0.2], [-2, 0, 0])).toBe(-1);
    expect(entry([1, 0.5, 0], [-0.5, 0, 0])).toBe(-1);
    expect(entry([1, 0.5, 0], [2, 0, 0])).toBe(-1);
    expect(entry([1, 1.2, 0], [-2, 0, 0])).toBe(-1);
    expect(entry([1, 0.5, 0], [0, 0, 0])).toBe(-1);
  });

  it('agrees with a brute-force march on 400 seeded random paths', () => {
    const rng = new Xoshiro128(99);
    let hits = 0;
    for (let i = 0; i < 400; i++) {
      const q0: Vec3 = [rng.range(-0.6, 0.6), rng.range(-0.5, 1.5), rng.range(-0.6, 0.6)];
      if (depth(q0) < R + 1e-3) continue;
      // aimed at the capsule's neighbourhood, overshooting by half, so that many paths enter
      const aim: Vec3 = [rng.range(-0.15, 0.15), rng.range(-0.2, 1.2), rng.range(-0.15, 0.15)];
      const d: Vec3 = [(aim[0] - q0[0]) * 1.5, (aim[1] - q0[1]) * 1.5, (aim[2] - q0[2]) * 1.5];
      const t = entry(q0, d);
      let march = -1;
      const N = 4000;
      for (let k = 1; k <= N && march < 0; k++) if (depth([q0[0] + (d[0] * k) / N, q0[1] + (d[1] * k) / N, q0[2] + (d[2] * k) / N]) < R) march = k / N;
      if (march < 0) {
        // the march can step over a graze shallower than its own step; the closed form may still report it
        if (t >= 0) expect(depth([q0[0] + d[0] * t, q0[1] + d[1] * t, q0[2] + d[2] * t])).toBeCloseTo(R, 9);
      } else {
        hits++;
        expect(t).toBeGreaterThanOrEqual(0);
        expect(t).toBeLessThanOrEqual(march);
        expect(t).toBeGreaterThan(march - 2 / N);
        expect(depth([q0[0] + d[0] * t, q0[1] + d[1] * t, q0[2] + d[2] * t])).toBeCloseTo(R, 9);
      }
    }
    expect(hits).toBeGreaterThan(80);
  });
});

describe('resolving one particle against one capsule', () => {
  it('a particle that ends inside on the side it came from is pushed straight out', () => {
    const r = resolve([0.2, 0.5, 0], [0.05, 0.5, 0.01]);
    expect(r.mode).toBe(CONTACT_RADIAL);
    expect(depth(r.p)).toBeCloseTo(R, 12);
    expect(r.p[0]).toBeGreaterThan(0);
    expect(Math.hypot(...r.n)).toBeCloseTo(1, 12);
    expect(r.n[0]).toBeGreaterThan(0.9);
  });

  it('a path straight through the capsule is stopped at the entry point: no tunnel', () => {
    const r = resolve([1, 0.5, 0], [-1, 0.5, 0]);
    expect(r.mode).toBe(CONTACT_SWEPT);
    expect(r.p[0]).toBeCloseTo(0.1, 12);
    expect(r.p[1]).toBeCloseTo(0.5, 12);
    expect(r.n).toEqual([1, 0, 0]);
  });

  it('negative: the discrete test (ccd off) lets the same path through, and pushes a deep end point out the far side', () => {
    expect(resolve([1, 0.5, 0], [-1, 0.5, 0], false).mode).toBe(CONTACT_NONE);
    const wrong = resolve([1, 0.5, 0], [-0.05, 0.5, 0], false);
    expect(wrong.mode).toBe(CONTACT_RADIAL);
    expect(wrong.p[0]).toBeLessThan(0);
    const right = resolve([1, 0.5, 0], [-0.05, 0.5, 0], true);
    expect(right.mode).toBe(CONTACT_SWEPT);
    expect(right.p[0]).toBeGreaterThan(0);
  });

  it('a stopped particle keeps a capped tangential slide and stays on the surface', () => {
    const r = resolve([1, 0.5, 0], [-1, 0.9, 0]);
    expect(r.mode).toBe(CONTACT_SWEPT);
    expect(depth(r.p)).toBeCloseTo(R, 12);
    // entry at t = 0.45, y = 0.68; the rest of the step would slide 0.22 along the axis, capped at R / 2
    expect(r.p[1]).toBeGreaterThan(0.68);
    expect(r.p[1]).toBeLessThanOrEqual(0.68 + 0.5 * R + 1e-9);
    expect(r.p[0]).toBeGreaterThan(0);
  });

  it('handles the degenerate ends: on the axis, started inside, zero-length capsule, no motion', () => {
    const onAxis = resolve([1, 0.5, 0], [0, 0.5, 0]);
    expect(onAxis.mode).toBe(CONTACT_SWEPT);
    expect(onAxis.p[0]).toBeCloseTo(0.1, 12);
    const inside = resolve([0.02, 0.5, 0], [0.03, 0.5, 0]);
    expect(inside.mode).toBe(CONTACT_RADIAL);
    expect(inside.p[0]).toBeCloseTo(0.1, 12);
    const dead = resolve([0, 0.5, 0], [0, 0.5, 0]);
    expect(dead.mode).toBe(CONTACT_RADIAL);
    expect(depth(dead.p)).toBeCloseTo(R, 12);
    expect(resolve([1, 0.5, 0], [1, 0.5, 0]).mode).toBe(CONTACT_NONE);
    const out = new Float64Array(6);
    expect(resolveCapsule(1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0.1, true, out)).toBe(CONTACT_SWEPT);
    expect(out[0]).toBeCloseTo(0.1, 12);
  });

  it('property, 3000 seeded paths: whatever comes back is on or outside the surface, and "no contact" means the whole path stayed outside', () => {
    const rng = new Xoshiro128(7);
    let swept = 0, radial = 0, none = 0;
    for (let i = 0; i < 3000; i++) {
      const q0: Vec3 = [rng.range(-0.4, 0.4), rng.range(-0.3, 1.3), rng.range(-0.4, 0.4)];
      const q1: Vec3 = [rng.range(-0.4, 0.4), rng.range(-0.3, 1.3), rng.range(-0.4, 0.4)];
      const r = resolve(q0, q1);
      if (r.mode === CONTACT_NONE) {
        none++;
        expect(depth(q1)).toBeGreaterThanOrEqual(R);
        if (depth(q0) >= R) for (let k = 1; k < 200; k++) expect(depth([q0[0] + ((q1[0] - q0[0]) * k) / 200, q0[1] + ((q1[1] - q0[1]) * k) / 200, q0[2] + ((q1[2] - q0[2]) * k) / 200])).toBeGreaterThan(R - 1e-6);
      } else {
        if (r.mode === CONTACT_SWEPT) swept++;
        else radial++;
        expect(depth(r.p)).toBeGreaterThan(R - 1e-12);
        expect(depth(r.p)).toBeLessThan(R + 1e-12);
        expect(Math.hypot(...r.n)).toBeCloseTo(1, 9);
      }
    }
    expect(swept).toBeGreaterThan(200);
    expect(radial).toBeGreaterThan(50);
    expect(none).toBeGreaterThan(500);
  });
});

describe('no tunnelling in the solver', () => {
  // A thin post on its own bone sweeps across a hanging strand faster than its own width per
  // step, pushes the strand aside and goes back. The strand must stay on the side it was on.
  const post = (speed: number): PosedRigTrack =>
    multiTrack(
      {
        Spine: {},
        Arm: { pos: (ph) => [-0.1 + 0.125 * (1 - Math.cos(TAU * ph * speed)) / 2, 1.3, 0] },
      },
      // taller than the strand can reach in any direction, so the only way past it is through it
      { capsules: [{ id: 'post', bone: 'Arm', a: [0, -0.6, 0], b: [0, 0.6, 0], radius: 0.02 }] },
    );
  const run = (speed: number, o: { ccd: boolean; substeps?: number }): { wrongSide: number; penetration: number; contacts: number; swept: number; substeps: number; travel: number } => {
    const tr = post(speed);
    // the tether is opened so that it never presses a particle against the post: this is the collision alone
    const w = buildWorld([chain(5, { damping: 6, tether_ratio: 50, collision: { margin_texels: 0.5, friction: 0 } })], tr, MPT, o);
    w.reset();
    let wrongSide = 0;
    let penetration = 0;
    const arm = w.frames.slot('Arm');
    const p = new Float64Array(3);
    runTicks(w, tr.n_ticks, 240, 0, (k) => {
      // the frame table is the source of truth for the post's position at substep k
      p[0] = w.frames.pos[(w.frames.row(k) * w.frames.bones.length + arm) * 3];
      for (let i = 1; i < 5; i++) if (w.x[i * 3] - p[0] < 0) wrongSide++;
      penetration = Math.max(penetration, w.audit(k).max_penetration_m);
    });
    return { wrongSide, penetration, contacts: w.counters[0].contacts, swept: w.counters[0].swept, substeps: w.plan.substeps, travel: w.plan.max_travel_per_tick_m };
  };

  it('with one substep per tick the post moves more than its width per step, and the swept test still holds the strand', () => {
    const r = run(15, { ccd: true, substeps: 1 });
    expect(r.travel).toBeGreaterThan(2 * 0.02);
    expect(r.swept).toBeGreaterThan(0);
    expect(r.wrongSide).toBe(0);
    expect(r.penetration).toBeLessThan(1e-9);
  });

  it('negative: the discrete push-out tunnels in the same run', () => {
    const r = run(15, { ccd: false, substeps: 1 });
    expect(r.wrongSide).toBeGreaterThan(0);
  });

  it('the derived substep count alone already keeps the discrete test safe (two independent guards)', () => {
    const auto = run(15, { ccd: false });
    expect(auto.substeps).toBeGreaterThan(1);
    expect(auto.travel / auto.substeps).toBeLessThan(0.5 * 0.02);
    expect(auto.wrongSide).toBe(0);
    const both = run(15, { ccd: true });
    expect(both.wrongSide).toBe(0);
    expect(both.penetration).toBeLessThan(1e-9);
  });
});

describe('texel margin', () => {
  // A strand draped over a horizontal bar just below and beside its anchor.
  const bar = boneTrack({ capsules: [{ id: 'bar', bone: 'Spine', a: [-0.3, -0.1, 0.03], b: [0.3, -0.1, 0.03], radius: 0.05 }] });
  const drape = (margin: number): { closest: number; penetration: number; contacts: number } => {
    const w = buildWorld([chain(6, { damping: 6, collision: { margin_texels: margin, friction: 0.3 } })], bar, MPT);
    w.reset();
    runTicks(w, bar.n_ticks, 600);
    w.clearCounters();
    runTicks(w, bar.n_ticks, 40);
    let closest = Infinity;
    for (let i = 1; i < 6; i++) closest = Math.min(closest, segmentDistance(w.x[i * 3], w.x[i * 3 + 1] - 1.3, w.x[i * 3 + 2], -0.3, -0.1, 0.03, 0.6, 0, 0));
    return { closest, penetration: w.audit(0).max_penetration_m, contacts: w.counters[0].contacts };
  };

  it('cloth rests half a texel off the capsule surface, never closer', () => {
    const r = drape(0.5);
    expect(r.contacts).toBeGreaterThan(0);
    expect(r.closest).toBeGreaterThanOrEqual(0.05 + 0.5 * MPT - 1e-9);
    expect(r.closest).toBeLessThan(0.05 + 0.5 * MPT + 1e-6);
    expect(r.penetration).toBeLessThan(1e-9);
  });

  it('a larger margin lifts the cloth by that much; negative: the contract refuses a margin under 0.5 texels', () => {
    const r = drape(1.5);
    expect(r.closest).toBeGreaterThanOrEqual(0.05 + 1.5 * MPT - 1e-9);
    expect(r.closest).toBeLessThan(0.05 + 1.5 * MPT + 1e-6);
    expect(validate(ClothSpec, { ...chain(6), collision: { margin_texels: 0.4, friction: 0.3 } }).length).toBeGreaterThan(0);
    expect(validate(ClothSpec, { ...chain(6), collision: { margin_texels: 0.5, friction: 0.3 } })).toEqual([]);
  });
});

describe('Coulomb friction', () => {
  // A free particle sliding along the top of a long, very thick horizontal capsule (a straight
  // floor along the capsule axis). Its link to the anchor is slack beyond feeling.
  const floor = boneTrack({ capsules: [{ id: 'floor', bone: 'Spine', a: [0, -1, -5], b: [0, -1, 5], radius: 1 }] });
  const slide = (mu: number, seconds: number): { travel: number; speed: number; lateral: number } => {
    const top = 0.5 * MPT;
    const piece: ClothPiece = {
      spec: chain(2, { anchor: { bone: 'Spine', points: [[0, top, 0]] }, stretch_k: 1e-9, bend_k: 0, damping: 0, tether_ratio: 1e6, rest_hang: { dir: [0, 0, 1], k: 0 }, collision: { margin_texels: 0.5, friction: mu } }),
      ext: { spring_zeta: 0 },
    };
    const w = buildWorld([piece], floor, MPT);
    w.reset();
    const z0 = w.x[5];
    w.prev[5] = w.x[5] - 1 * w.h; // 1 m/s along the capsule axis
    runTicks(w, floor.n_ticks, Math.round((seconds * 1000) / floor.tick_ms));
    return { travel: w.x[5] - z0, speed: (w.x[5] - w.prev[5]) / w.h, lateral: Math.abs(w.x[3]) };
  };

  it('a sliding particle is decelerated by mu * g and stops after v^2 / (2 mu g)', () => {
    const half = slide(0.5, 0.6);
    expect(half.speed).toBeCloseTo(0, 9);
    expect(half.travel).toBeGreaterThan(0.97 / (2 * 0.5 * 9.81));
    expect(half.travel).toBeLessThan(1.03 / (2 * 0.5 * 9.81));
    const quarter = slide(0.25, 0.6);
    expect(quarter.travel / half.travel).toBeGreaterThan(1.9);
    expect(quarter.travel / half.travel).toBeLessThan(2.1);
    expect(half.lateral).toBeLessThan(1e-12);
  });

  it('negative: without friction it never slows down', () => {
    const r = slide(0, 0.6);
    expect(r.speed).toBeCloseTo(1, 6);
    expect(r.travel).toBeCloseTo(0.6, 6);
  });

  it('a moving surface drags the cloth lying on it, more with more friction, not at all with none', () => {
    // The bar slides along its own axis under a draped strand.
    const tr = multiTrack(
      { Spine: {}, Bar: { pos: (ph) => [0.2 * Math.sin(TAU * ph), 1.2, 0.03] } },
      { capsules: [{ id: 'bar', bone: 'Bar', a: [-1, 0, 0], b: [1, 0, 0], radius: 0.05 }] },
    );
    const drag = (mu: number): number => {
      const w = buildWorld([chain(6, { damping: 6, collision: { margin_texels: 0.5, friction: mu } })], tr, MPT);
      w.reset();
      let worst = 0;
      runTicks(w, tr.n_ticks, 360, 0, () => {
        for (let i = 1; i < 6; i++) worst = Math.max(worst, Math.abs(w.x[i * 3]));
      });
      return worst;
    };
    const none = drag(0);
    const some = drag(0.3);
    const lots = drag(1);
    expect(none).toBeLessThan(1e-12);
    expect(some).toBeGreaterThan(1e-4);
    expect(lots).toBeGreaterThan(some);
  });
});

describe('derived substeps', () => {
  const moving = (amp: number, radius: number): PosedRigTrack =>
    boneTrack({ pos: (ph) => [amp * Math.sin(TAU * ph), 1.3, 0], capsules: [{ id: 'c', bone: 'Spine', a: [0, -0.2, 0], b: [0, 0.2, 0], radius }] });

  it('capsule travel per substep is strictly below half the smallest radius, for slow and fast bones', () => {
    for (const amp of [0.01, 0.2, 0.8, 2]) {
      for (const radius of [0.03, 0.14]) {
        const tr = moving(amp, radius);
        const plan = planSubsteps(tr, 0);
        expect(plan.max_travel_per_tick_m).toBe(maxCapsuleTravelPerTick(tr));
        expect(plan.min_capsule_radius_m).toBe(radius);
        expect(plan.max_travel_per_tick_m / plan.for_travel).toBeLessThan(TRAVEL_RADIUS_RATIO * radius);
        // negative: one substep fewer breaks the bound (the count is the smallest that holds)
        if (plan.for_travel > 1) expect(plan.max_travel_per_tick_m / (plan.for_travel - 1)).toBeGreaterThanOrEqual(TRAVEL_RADIUS_RATIO * radius);
        expect(plan.substeps).toBe(plan.for_travel);
      }
    }
    expect(planSubsteps(moving(2, 0.03), 0).for_travel).toBeGreaterThan(4);
  });

  it('a capsule end swung by rotation counts as travel, and the smallest capsule sets the bound', () => {
    const still = boneTrack({ capsules: [{ id: 'c', bone: 'Spine', a: [0, 0, 0], b: [0, 0.5, 0], radius: 0.03 }] });
    expect(planSubsteps(still, 0).for_travel).toBe(1);
    const swing = boneTrack({ rot: (ph) => [0, 0, Math.sin(Math.sin(TAU * ph)), Math.cos(Math.sin(TAU * ph))], capsules: [{ id: 'c', bone: 'Spine', a: [0, 0, 0], b: [0, 0.5, 0], radius: 0.03 }] });
    expect(planSubsteps(swing, 0).for_travel).toBeGreaterThan(1);
    const two = withCapsules(moving(0.8, 0.14), [{ id: 'thin', bone: 'Spine', a: [0, 0, 0], b: [0, 0.1, 0], radius: 0.02 }]);
    expect(planSubsteps(two, 0).min_capsule_radius_m).toBe(0.02);
    expect(planSubsteps(two, 0).for_travel).toBeGreaterThan(planSubsteps(moving(0.8, 0.14), 0).for_travel);
    expect(() => withCapsules(still, [{ id: 'x', bone: 'Nope', a: [0, 0, 0], b: [0, 1, 0], radius: 0.1 }])).toThrow(/Nope/);
  });

  it('stiff springs raise the count until h * omega_max <= 0.6', () => {
    const tr = boneTrack();
    const soft = buildWorld([ladder({ stretch_k: 100 })], tr, MPT);
    const stiff = buildWorld([ladder({ stretch_k: 4000 })], tr, MPT);
    expect(stiff.plan.for_stability).toBeGreaterThan(soft.plan.for_stability);
    for (const w of [soft, stiff]) {
      expect(w.plan.substeps).toBe(Math.max(w.plan.for_stability, w.plan.for_travel));
      // for_stability = ceil(tick * omega_max / 0.6): the smallest count with h * omega_max <= 0.6
      const omegaAt = (n: number): number => (STABILITY_H_OMEGA * n) / (tr.tick_ms / 1000);
      expect(planSubsteps(tr, omegaAt(w.plan.for_stability - 0.5)).for_stability).toBe(w.plan.for_stability);
      expect(planSubsteps(tr, omegaAt(w.plan.for_stability + 0.5)).for_stability).toBe(w.plan.for_stability + 1);
    }
  });

  it('the substep divides the period exactly, and an absurd demand is refused instead of clamped', () => {
    for (const tr of [boneTrack(), boneTrack({ n: 86, tick_ms: 5 }), moving(0.8, 0.03)]) {
      const w = buildWorld([ladder()], tr, MPT);
      expect(Number.isInteger(w.plan.substeps)).toBe(true);
      expect(w.plan.substeps).toBeGreaterThanOrEqual(1);
      expect(w.h * w.plan.substeps * tr.n_ticks * 1000).toBeCloseTo(tr.period_ms, 9);
      expect(w.frames.row(w.plan.substeps * tr.n_ticks)).toBe(w.frames.row(0));
    }
    expect(() => planSubsteps(moving(40, 0.02), 0)).toThrow(/substeps/);
    expect(MAX_SUBSTEPS).toBe(64);
  });

  it('the anchor bone turning does not confuse the capsule frame: a strand hung beside a spinning body keeps clear of it', () => {
    const tr = boneTrack({ rot: (ph) => yaw(TAU * ph), capsules: [{ id: 'body', bone: 'Spine', a: [0, -0.4, 0], b: [0, 0.1, 0], radius: 0.1 }] });
    const w = buildWorld([chain(5, { anchor: { bone: 'Spine', points: [[0.13, 0.05, 0]] }, damping: 5 })], tr, MPT);
    w.reset();
    let worst = 0;
    runTicks(w, tr.n_ticks, 360, 0, (k) => {
      worst = Math.max(worst, w.audit(k).max_penetration_m);
    });
    expect(worst).toBeLessThan(1e-9);
    expect(w.counters[0].contacts).toBeGreaterThan(0);
  });
});
