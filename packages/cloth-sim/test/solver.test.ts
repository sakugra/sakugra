/**
 * Solver core: position-Verlet integration, Hookean stretch and skip-1 bend springs with a
 * dashpot, the pinned anchor row, the rung-twist clamp, the hard tether clamp, panel
 * aerodynamics with the apparent wind of the clip's nominal velocity, and determinism.
 */
import { describe, expect, it } from 'vitest';
import { cos, sha256Hex, sin, type ClothSpec, type Vec3 } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { buildWorld, type ClothPiece, type ClothWorld } from '../src/index.ts';
import { MPT, P, TAU, boneTrack, chain, dist, grid, ladder, runTicks, yaw } from './helpers.ts';

const golden = makeGolden(import.meta.url, './golden.solver.json');
const DEG = Math.PI / 180;
const bytes = (a: Float64Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const still = boneTrack();
const settle = (w: ClothWorld, seconds: number): void => runTicks(w, still.n_ticks, Math.round((seconds * 1000) / still.tick_ms));

describe('position-Verlet integration', () => {
  // One particle on a stiff link: a pendulum of length L, no damping anywhere.
  const L = 0.07;
  const pendulum = (damping: number): { t: number[]; x: number[] } => {
    const piece: ClothPiece = { spec: chain(2, { stretch_k: 5000, bend_k: 0, damping, seg_len_m: L, tether_ratio: 2 }), ext: { spring_zeta: 0 } };
    const w = buildWorld([piece], still, MPT);
    w.reset();
    const th = 0.05;
    for (const z of [w.x, w.prev]) {
      z[3] = z[0] + L * Math.sin(th);
      z[4] = z[1] - L * Math.cos(th);
      z[5] = z[2];
    }
    const t: number[] = [];
    const x: number[] = [];
    runTicks(w, still.n_ticks, 640, 0, (k) => {
      t.push(k * w.h);
      x.push(w.x[3] - w.x[0]);
    });
    return { t, x };
  };
  const peaks = (s: { t: number[]; x: number[] }): { t: number; x: number }[] => {
    const out: { t: number; x: number }[] = [];
    for (let i = 1; i + 1 < s.x.length; i++) if (s.x[i] > s.x[i - 1] && s.x[i] >= s.x[i + 1] && s.x[i] > 0) out.push({ t: s.t[i], x: s.x[i] });
    return out;
  };

  it('a pendulum swings at 2 pi sqrt(L / g) and keeps its amplitude (no hidden damping, no drift)', () => {
    const pk = peaks(pendulum(0));
    expect(pk.length).toBeGreaterThanOrEqual(5);
    const T0 = TAU * Math.sqrt(L / 9.81);
    const T = (pk[4].t - pk[0].t) / 4;
    expect(Math.abs(T - T0) / T0).toBeLessThan(0.005);
    expect(pk[4].x / (L * Math.sin(0.05))).toBeGreaterThan(0.99);
    expect(pk[4].x / (L * Math.sin(0.05))).toBeLessThan(1.01);
  });

  it('velocity damping d decays the swing as exp(-d t / 2); negative: without it there is no decay', () => {
    const d = 2;
    const pk = peaks(pendulum(d));
    const ratio = pk[2].x / (L * Math.sin(0.05));
    const want = Math.exp((-d * pk[2].t) / 2);
    expect(Math.abs(ratio - want) / want).toBeLessThan(0.05);
    expect(ratio).toBeLessThan(0.5);
  });
});

describe('Hookean springs', () => {
  const hang = (mass: number): number[] => {
    const w = buildWorld([chain(3, { stretch_k: 400, bend_k: 0, damping: 8, particle_mass: mass, tether_ratio: 2 })], still, MPT);
    w.reset();
    settle(w, 4);
    return [dist(w.x, 0, 1) - 0.07, dist(w.x, 1, 2) - 0.07];
  };

  it('a hanging chain stretches by weight / k per link: force is linear in extension', () => {
    const e = hang(0.02);
    expect(e[0]).toBeCloseTo((2 * 0.02 * 9.81) / 400, 7);
    expect(e[1]).toBeCloseTo((0.02 * 9.81) / 400, 7);
    const e2 = hang(0.04);
    expect(e2[0] / e[0]).toBeCloseTo(2, 5);
    expect(e2[1] / e[1]).toBeCloseTo(2, 5);
  });

  it('skip-1 bend springs straighten a kinked strand and share its load; negative: bend_k 0 leaves the kink', () => {
    // Three nodes folded into a right angle, no gravity: only a spring from node 0 to node 2
    // (rest length two links) can open the fold.
    const unfold = (bend_k: number): number => {
      const w = buildWorld([chain(3, { bend_k, damping: 6, gravity: [0, 0, 0], tether_ratio: 2 })], still, MPT);
      w.reset();
      for (const z of [w.x, w.prev]) {
        z[6] = z[3] + 0.07;
        z[7] = z[4];
        z[8] = z[5];
      }
      settle(w, 6);
      return dist(w.x, 0, 2);
    };
    expect(unfold(0)).toBeCloseTo(0.07 * Math.SQRT2, 9);
    expect(unfold(40)).toBeCloseTo(0.14, 5);
    // and in a straight hang the skip-1 spring shares the weight: less stretch than without it
    const stretch = (bend_k: number): number => {
      const w = buildWorld([chain(3, { stretch_k: 400, bend_k, damping: 8, tether_ratio: 2 })], still, MPT);
      w.reset();
      settle(w, 4);
      return dist(w.x, 0, 2) - 0.14;
    };
    expect(stretch(200)).toBeLessThan(0.8 * stretch(0));
  });

  it('a grid has skip-1 bend springs across its rows too, at bend_k unless cross_bend_k says otherwise', () => {
    // Structural: the springs across the rows add to the stiffness sum that sets the stable
    // substep, so their presence shows in the derived substep count.
    const need = (ext: ClothPiece['ext'], bend_k = 3000): number => buildWorld([{ spec: grid(4, 5, { bend_k }), ext }], still, MPT).plan.for_stability;
    const chainNeed = buildWorld([chain(4, { bend_k: 3000 })], still, MPT).plan.for_stability;
    expect(need({})).toBe(need({ cross_bend_k: 3000 }));
    expect(need({ cross_bend_k: 0 })).toBeLessThan(need({}));
    expect(need({ cross_bend_k: 12000 })).toBeGreaterThan(need({}));
    // negative: a grid with no bend springs at all needs fewer still, a chain has none across
    expect(need({ cross_bend_k: 0 }, 0)).toBeLessThan(need({ cross_bend_k: 0 }));
    expect(chainNeed).toBeLessThan(need({}));
  });
});

describe('hard clamps', () => {
  it('the pinned row follows its bone exactly, rotation included', () => {
    const tr = boneTrack({ pos: (ph) => [0.1 * Math.sin(TAU * ph), 1.3 + 0.03 * Math.cos(2 * TAU * ph), 0.05 * Math.cos(TAU * ph)], rot: (ph) => yaw(0.8 * Math.sin(TAU * ph)) });
    const s = ladder();
    const w = buildWorld([s], tr, MPT);
    w.reset();
    const S = w.plan.substeps;
    for (let t = 0; t < 150; t++) {
      w.sampleWind(t % tr.n_ticks);
      for (let k = 0; k < S; k++) w.step(t * S + k);
      const n = (t + 1) % tr.n_ticks;
      const a = 0.8 * Math.sin((TAU * n) / tr.n_ticks);
      for (let c = 0; c < 2; c++) {
        const [px, , pz] = s.anchor.points[c];
        // yaw by a: x' = x cos a + z sin a, z' = -x sin a + z cos a
        expect(w.x[c * 3]).toBeCloseTo(tr.pos[n * 3] + px * Math.cos(a) + pz * Math.sin(a), 9);
        expect(w.x[c * 3 + 1]).toBeCloseTo(tr.pos[n * 3 + 1], 12);
        expect(w.x[c * 3 + 2]).toBeCloseTo(tr.pos[n * 3 + 2] - px * Math.sin(a) + pz * Math.cos(a), 9);
      }
    }
  });

  // A spinning anchor winds the ladder up: the rungs below lag the rungs above.
  const spin = boneTrack({ rot: (ph) => yaw(4 * TAU * ph) });
  const worstTwist = (limit: number): { worst: number; clamps: number } => {
    const w = buildWorld([ladder({ twist_limit_deg: limit, bend_k: 4, aero: { drag: 0.3, lift: 0 } })], spin, MPT);
    w.reset();
    let worst = 0;
    runTicks(w, spin.n_ticks, 480, 0, (k) => {
      worst = Math.max(worst, w.audit(k).max_twist_rad);
    });
    return { worst, clamps: w.counters[0].twist };
  };

  it('rung twist never passes 35 degrees between neighbouring rungs, at every substep', () => {
    const r = worstTwist(35);
    expect(r.clamps).toBeGreaterThan(100);
    expect(r.worst).toBeLessThanOrEqual(35 * DEG + 1e-9);
  });

  it('negative: the same wind-up with the clamp opened to 90 degrees twists well past 35', () => {
    const r = worstTwist(90);
    expect(r.worst).toBeGreaterThan(45 * DEG);
  });

  // Springs far too soft for the load, and an anchor that jerks half a metre in one tick.
  const jerk = boneTrack({ pos: (_ph, t) => [t % 40 < 20 ? 0 : 0.4, 1.3 + (t % 30 < 15 ? 0 : 0.5), 0] });
  const worstTether = (ratio: number): { excess: number; reach: number; clamps: number } => {
    const w = buildWorld([chain(5, { stretch_k: 30, bend_k: 0, tether_ratio: ratio })], jerk, MPT, { substeps: 4 });
    w.reset();
    let excess = -Infinity;
    let reach = 0;
    runTicks(w, jerk.n_ticks, 360, 0, (k) => {
      excess = Math.max(excess, w.audit(k).max_tether_excess_m);
      reach = Math.max(reach, dist(w.x, 0, 4) / (4 * 0.07));
    });
    return { excess, reach, clamps: w.counters[0].tether };
  };

  it('the tether length is never exceeded, however soft the springs and violent the anchor', () => {
    const r = worstTether(1.08);
    expect(r.clamps).toBeGreaterThan(100);
    expect(r.excess).toBeLessThanOrEqual(1e-12);
    expect(r.reach).toBeLessThanOrEqual(1.08 + 1e-9);
  });

  it('negative: with the tether opened up the same strand stretches far past 1.08', () => {
    const r = worstTether(50);
    expect(r.reach).toBeGreaterThan(1.3);
  });
});

describe('panel aerodynamics and apparent wind', () => {
  const trail = (vz: number, over: Partial<ClothSpec> = {}): number => {
    const tr = boneTrack({ nominal_velocity: [0, 0, vz] });
    const w = buildWorld([ladder({ aero: { drag: 0.2, lift: 0 }, ...over })], tr, MPT);
    w.reset();
    runTicks(w, tr.n_ticks, 800);
    return (w.x[8 * 3 + 2] + w.x[9 * 3 + 2]) / 2;
  };

  it('the clip travelling along +Z streams the cloth to -Z (apparent wind = -nominal_velocity)', () => {
    const back = trail(1.5);
    expect(back).toBeLessThan(-0.02);
    expect(Math.abs(trail(0))).toBeLessThan(1e-9);
    expect(trail(-1.5)).toBeCloseTo(-back, 9);
  });

  it('negative: no drag, no stream', () => {
    expect(Math.abs(trail(1.5, { aero: { drag: 0, lift: 0 } }))).toBeLessThan(1e-9);
  });

  it('the normal-force term sees the quad normal: a panel facing the wind is pushed harder than one edge-on', () => {
    const wind = { base: [0, 0, -3] as Vec3, curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 };
    const edgeOn: ClothSpec['anchor'] = { bone: 'Spine', points: [[0, 0, -0.035], [0, 0, 0.035]] };
    const push = (lift: number, anchor?: ClothSpec['anchor']): number => {
      const w = buildWorld([ladder({ aero: { drag: 0.02, lift }, wind, ...(anchor ? { anchor } : {}) })], still, MPT);
      w.reset();
      settle(w, 4);
      return -(w.x[8 * 3 + 2] + w.x[9 * 3 + 2]) / 2 + (w.x[2] + w.x[5]) / 2;
    };
    // face-on, the normal term adds to the plain drag
    expect(push(0)).toBeGreaterThan(0.001);
    expect(push(0.3)).toBeGreaterThan(1.5 * push(0));
    // negative: edge-on the wind has no component along the normal, and the term adds nothing
    expect(push(0, edgeOn)).toBeGreaterThan(0.0002);
    expect(push(0.3, edgeOn) / push(0, edgeOn)).toBeCloseTo(1, 3);
  });
});

describe('determinism and the multi-piece world', () => {
  const tr = boneTrack({ pos: (ph) => [0.08 * sin(TAU * ph), 1.3 + 0.02 * cos(2 * TAU * ph), 0], nominal_velocity: [0, 0, 1.2] });
  const windy = (id: string, seed: number): ClothSpec => ladder({ id, aero: { drag: 0.2, lift: 0.2 }, rest_hang: { dir: [0, -1, -0.2], k: 0.3 }, wind: { base: [0, 0, 0], curl_amp: 0.5, curl_scale: 0.6, rho: 0.6, seed } });
  const run = (specs: (ClothSpec | ClothPiece)[], substeps?: number): ClothWorld => {
    const w = buildWorld(specs, tr, MPT, { substeps });
    w.reset();
    runTicks(w, tr.n_ticks, 240);
    return w;
  };

  it('two runs are byte-identical, and the state is pinned', () => {
    const a = run([windy('a', 3)]);
    const b = run([windy('a', 3)]);
    expect(sha256Hex(bytes(a.x))).toBe(sha256Hex(bytes(b.x)));
    expect(sha256Hex(bytes(a.prev))).toBe(sha256Hex(bytes(b.prev)));
    golden('windy ladder, 240 ticks, x', sha256Hex(bytes(a.x)));
    expect(sha256Hex(bytes(run([windy('a', 4)]).x))).not.toBe(sha256Hex(bytes(a.x)));
  });

  it('pieces without a shared separation group do not feel each other', () => {
    const solo = run([windy('a', 3)], 4);
    const both = run([windy('a', 3), chain(4, { id: 'b', aero: { drag: 0.1, lift: 0 } }), grid(3, 3, { id: 'c' })], 4);
    expect(both.pieces.map((p) => p.spec.id)).toEqual(['a', 'b', 'c']);
    expect(both.n).toBe(10 + 4 + 9);
    expect(Array.from(both.x.subarray(0, 30))).toEqual(Array.from(solo.x));
  });

  it('rejects an empty set and duplicate ids', () => {
    expect(() => buildWorld([], tr, MPT)).toThrow(/no pieces/);
    expect(() => buildWorld([windy('a', 1), windy('a', 2)], tr, MPT)).toThrow(/duplicate/);
  });

  it('nothing in the state is NaN or infinite after a long run', () => {
    const w = run([windy('a', 3), chain(4, { id: 'b' })]);
    expect(w.audit(0).nonfinite).toBe(0);
  });
});
