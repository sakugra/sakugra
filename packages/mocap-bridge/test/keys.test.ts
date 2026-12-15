import { describe, expect, it } from 'vitest';
import { Xoshiro128 } from '@sakugra/contracts';
import {
  KEY_PICK_DEFAULTS, cartoonFilter, distinctnessMatrix, fitSpringSeries, pickKeys, relDurations, silhouettes, solveMaximin, synthSlashTruth, synthWalkTruth, texelChange, withKeyTicks,
} from '../src/index.ts';
import { slashTrack, walkLoop } from './helpers.ts';

describe('stage 6: the maximin dynamic programme', () => {
  /** Every K-subset, by brute force. */
  function brute(n: number, K: number, D: (a: number, b: number) => number, pins: number[], loop: boolean): { min: number; spread: number } {
    let best = { min: -Infinity, spread: -Infinity };
    const pick: number[] = [];
    const rec = (from: number): void => {
      if (pick.length === K) {
        if (pins.some((p) => !pick.includes(p))) return;
        if (!loop && (pick[0] !== 0 || pick[K - 1] !== n - 1)) return;
        let mn = Infinity, sp = 0;
        const pairs = loop ? K : K - 1;
        for (let k = 0; k < pairs; k++) {
          const d = D(pick[k], pick[(k + 1) % K]);
          mn = Math.min(mn, d);
          sp += Math.sqrt(d);
        }
        if (mn > best.min || (mn === best.min && sp > best.spread + 1e-12)) best = { min: mn, spread: sp };
        return;
      }
      for (let c = from; c < n; c++) {
        pick.push(c);
        rec(c + 1);
        pick.pop();
      }
    };
    rec(0);
    return best;
  }

  it('finds the same optimum as brute force, on loops and open paths, with and without pins', () => {
    const rng = new Xoshiro128(11);
    for (let trial = 0; trial < 12; trial++) {
      const n = 9 + (trial % 3);
      const M = new Float64Array(n * n);
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) M[a * n + b] = M[b * n + a] = 1 + Math.floor(rng.nextFloat() * 40);
      const D = (a: number, b: number): number => M[a * n + b];
      const pos = Array.from({ length: n }, (_, i) => i * 2);
      for (const loop of [true, false]) {
        const pins = trial % 2 === 0 ? [] : [3, 6];
        const allPins = loop ? pins : [0, ...pins, n - 1];
        const K = 4 + (trial % 2);
        const got = solveMaximin({ pos, dist: D, pins: allPins, keys: K, min_gap: 1, period: loop ? n * 2 : null })!;
        const want = brute(n, K, D, pins, loop);
        expect(got.min, `trial ${trial} loop ${loop}`).toBe(want.min);
        expect(got.spread).toBeCloseTo(want.spread, 9);
        for (const p of allPins) expect(got.chosen).toContain(p);
        expect(got.chosen.length).toBe(K);
      }
    }
  });

  it('respects the minimum gap and reports an impossible request', () => {
    const n = 10;
    const pos = Array.from({ length: n }, (_, i) => i);
    const D = (a: number, b: number): number => Math.abs(a - b);
    const r = solveMaximin({ pos, dist: D, pins: [0, n - 1], keys: 4, min_gap: 3, period: null })!;
    for (let k = 1; k < r.chosen.length; k++) expect(r.chosen[k] - r.chosen[k - 1]).toBeGreaterThanOrEqual(3);
    expect(r.min).toBe(3);
    // negative: 5 keys at least 3 apart do not fit on 10 ticks, and 3 pins do not fit in 2 keys
    expect(solveMaximin({ pos, dist: D, pins: [0, n - 1], keys: 5, min_gap: 3, period: null })).toBeNull();
    expect(solveMaximin({ pos, dist: D, pins: [0, 4, n - 1], keys: 2, min_gap: 1, period: null })).toBeNull();
  });
});

describe('stage 6: key poses of the walk', () => {
  const walk = synthWalkTruth();
  const w = walkLoop(walk, walk.skeleton);
  const dense = cartoonFilter(w.info, w.limbs, w.track, w.contacts.contact).track;
  const N = dense.n;

  it('draws silhouettes that tell poses apart in all 8 directions', () => {
    const s = silhouettes(w.info, dense, [0, 0, N / 4, N / 2], KEY_PICK_DEFAULTS.silhouette);
    expect(texelChange(s, 0, 1)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    const c = texelChange(s, 0, 2);
    expect(c.length).toBe(8);
    for (const v of c) expect(v).toBeGreaterThan(20);
    for (let d = 0; d < 4; d++) expect(c[d]).toBe(c[d + 4]); // an orthographic view and its opposite are mirror images
    const D = distinctnessMatrix(s);
    expect(D[0 * 4 + 2]).toBe(Math.min(...c));
    expect(D[2 * 4 + 0]).toBe(D[0 * 4 + 2]);
  });

  it('picks 4 to 8 keys with exact T/2 symmetry, pinned on the contact strike', () => {
    for (const keys of [4, 6, 8, 'auto'] as const) {
      const k = pickKeys(w.info, dense, w.contacts, { keys });
      const K = k.keys.length;
      expect(K).toBe(keys === 'auto' ? 8 : keys);
      expect(k.symmetric).toBe(true);
      for (let i = 0; i < K / 2; i++) expect(k.keys[i + K / 2].tick - k.keys[i].tick).toBe(N / 2);
      expect(k.pins.length).toBe(1);
      expect(k.pins[0].reason).toBe('strike');
      const pinned = k.keys.filter((x) => x.pinned).map((x) => x.tick);
      expect(pinned).toEqual([k.pins[0].tick, k.pins[0].tick + N / 2]);
      // the pin sits on the detected strikes of both feet (within 15 ms of each)
      const near = (t: number, s: number): number => Math.min(Math.abs(t - s), N - Math.abs(t - s));
      expect(Math.min(near(pinned[0], w.contacts.strikes[0][0]), near(pinned[0], w.contacts.strikes[1][0]))).toBeLessThanOrEqual(3);
      expect(k.min_change).toBeGreaterThanOrEqual(12);
      expect(k.change.length).toBe(K);
      for (const key of k.keys) {
        expect(key.flags.contact_l).toBe(w.contacts.contact[0][key.tick] === 1);
        expect(key.flags.smear).toBe(false); // a walk has no blow fast enough to smear
        expect(key.flags.hit).toBe(false);
      }
      for (let i = 1; i < K; i++) expect(k.keys[i].tick - k.keys[i - 1].tick).toBeGreaterThanOrEqual(4);
    }
  });

  it('beats evenly spaced keys on the smallest change, which is what it optimises', () => {
    const dp = pickKeys(w.info, dense, w.contacts, { keys: 6 });
    const start = dp.keys[0].tick % (N / 6);
    const uniform = withKeyTicks(w.info, dense, w.contacts, dp, Array.from({ length: 6 }, (_, k) => start + (k * N) / 6), KEY_PICK_DEFAULTS.silhouette);
    expect(dp.min_change).toBeGreaterThanOrEqual(uniform.min_change);
  });

  it('negative: an odd key count cannot be symmetric, and a tick outside the clip cannot be a key', () => {
    expect(() => pickKeys(w.info, dense, w.contacts, { keys: 5 })).toThrow(/no selection/);
    const k = pickKeys(w.info, dense, w.contacts, { keys: 5, symmetry: false });
    expect(k.keys.length).toBe(5);
    expect(k.symmetric).toBe(false);
    expect(() => withKeyTicks(w.info, dense, w.contacts, k, [0, 10, 20, 30, N], KEY_PICK_DEFAULTS.silhouette)).toThrow(/outside/);
    expect(() => withKeyTicks(w.info, dense, w.contacts, k, [0, 10, 10, 30, 40], KEY_PICK_DEFAULTS.silhouette)).toThrow(/does not come after/);
  });

  it('honours extra pins and exclusions', () => {
    const base = pickKeys(w.info, dense, w.contacts, { keys: 6 });
    const free = base.keys.find((x) => !x.pinned)!.tick % (N / 2);
    const ex = pickKeys(w.info, dense, w.contacts, { keys: 6, exclude_ticks: [free] });
    expect(ex.keys.map((x) => x.tick % (N / 2))).not.toContain(free);
    const want = (base.pins[0].tick + 22) % (N / 2);
    const pinned = pickKeys(w.info, dense, w.contacts, { keys: 6, extra_pins: [want] });
    expect(pinned.keys.map((x) => x.tick)).toContain(want);
    expect(pinned.keys.find((x) => x.tick === want)!.reason).toBe('override');
    // a pin right next to a pin of higher priority is dropped, not silently merged
    const tight = pickKeys(w.info, dense, w.contacts, { keys: 6, extra_pins: [want, want + 1] });
    expect(tight.dropped_pins.map((p) => p.tick)).toContain(want + 1);
  });
});

describe('stage 6: key poses of the slash', () => {
  const slash = synthSlashTruth();
  const s = slashTrack(slash, slash.skeleton);
  const weapon = { bone: 'RightHand', tip: [0, 0.75, 0] as [number, number, number] };
  const dense = cartoonFilter(s.info, s.limbs, s.track, s.contacts.contact, { sigma_ms: 50, weapon }).track;
  const opts = { action_point: { bone: 'RightHand', local: weapon.tip }, silhouette: { ...KEY_PICK_DEFAULTS.silhouette, segments: [{ bone: 'RightHand', a: [0, 0, 0] as [number, number, number], b: weapon.tip, radius_m: 0.02 }] } };

  it('pins first, last, anticipation, peak and follow-through, flags the peak as smear and the next key as hit', () => {
    const k = pickKeys(s.info, dense, s.contacts, { ...opts, keys: 'auto' });
    expect(k.symmetric).toBe(false);
    expect(k.pins.map((p) => p.reason)).toEqual(['first', 'anticipation', 'smear', 'follow_through', 'last']);
    expect(k.keys[0].tick).toBe(0);
    expect(k.keys[k.keys.length - 1].tick).toBe(dense.n - 1);
    const smear = k.keys.findIndex((x) => x.flags.smear);
    expect(k.keys[smear].tick).toBe(k.peak_tick);
    expect(k.keys.filter((x) => x.flags.smear).length).toBe(1);
    expect(k.keys[smear + 1].flags.hit).toBe(true);
    expect(k.keys.filter((x) => x.flags.hit).length).toBe(1);
    // truth: the release is at 300 ms, so the wind-up extreme is near it and the peak follows within 150 ms
    const antic = k.pins.find((p) => p.reason === 'anticipation')!.tick * 5;
    expect(Math.abs(antic - 300)).toBeLessThan(60);
    expect(k.peak_tick * 5).toBeGreaterThan(antic);
    expect(k.peak_tick * 5).toBeLessThan(antic + 150);
    expect(k.peak_speed).toBeGreaterThan(15);
    expect(k.keys.length).toBeGreaterThanOrEqual(5);
    expect(k.keys.length).toBeLessThanOrEqual(8);
    expect(k.min_change).toBeGreaterThanOrEqual(12);
    for (const key of k.keys) expect(key.flags.contact_l && key.flags.contact_r).toBe(true);
  });

  it('negative: a slow threshold-less action is not smeared, and too few keys for the pins is an error', () => {
    const calm = pickKeys(s.info, dense, s.contacts, { ...opts, keys: 6, smear_speed: 1000 });
    expect(calm.keys.some((x) => x.flags.smear || x.flags.hit)).toBe(false);
    expect(calm.pins.map((p) => p.reason)).toEqual(['first', 'last']);
    expect(() => pickKeys(s.info, dense, s.contacts, { ...opts, keys: 4 })).toThrow(/no selection/);
  });
});

describe('stage 7: integer relative durations', () => {
  it('a loop keeps its period exactly and its symmetry', () => {
    const t = relDurations([0, 90, 150, 230, 300, 390, 450, 530], 600, true, new Array(8).fill(''));
    expect(t.rel_durations.reduce((a, b) => a + b, 0) * t.unit_ms).toBe(600);
    expect(t.unit_ms % 5).toBe(0);
    expect(t.fps).toBeCloseTo(1000 / t.unit_ms, 12);
    expect(t.rel_durations.slice(0, 4)).toEqual(t.rel_durations.slice(4));
    for (let k = 0; k < 8; k++) expect(Math.abs(t.rel_durations[k] * t.unit_ms - t.captured_ms[k])).toBeLessThanOrEqual(0.12 * t.captured_ms[k] + 1e-9);
    // evenly spaced keys collapse to one unit each
    const even = relDurations([0, 150, 300, 450], 600, true, ['', '', '', '']);
    expect(even.rel_durations).toEqual([1, 1, 1, 1]);
    expect(even.unit_ms).toBe(150);
  });

  it('a one-shot stretches the anticipation hold and shortens the smear', () => {
    const reasons = ['first', '', 'anticipation', 'smear', '', 'follow_through', 'last'];
    const t_ms = [0, 150, 300, 380, 430, 500, 900];
    const plain = relDurations(t_ms, 905, false, reasons, { exaggeration: 0 });
    const ex = relDurations(t_ms, 905, false, reasons, { exaggeration: 0.25 });
    expect(plain.intended_ms.slice(0, 6)).toEqual([150, 150, 80, 50, 70, 400]);
    expect(ex.intended_ms[2]).toBe(100);
    expect(ex.intended_ms[3]).toBe(40);
    expect(ex.rel_durations[2] * ex.unit_ms).toBeGreaterThan(plain.rel_durations[2] * plain.unit_ms);
    expect(ex.rel_durations[3] * ex.unit_ms).toBeLessThan(plain.rel_durations[3] * plain.unit_ms);
    for (const r of ex.rel_durations) expect(Number.isInteger(r) && r >= 1).toBe(true);
  });

  it('negative: a unit off the base tick is refused; a fixed unit is used as given', () => {
    expect(() => relDurations([0, 100], 200, true, ['', ''], { unit_ms: 12 })).toThrow(/base tick/);
    const fixed = relDurations([0, 90, 300, 390], 600, true, ['', '', '', ''], { unit_ms: 50 });
    expect(fixed.unit_ms).toBe(50);
    expect(fixed.rel_durations).toEqual([2, 4, 2, 4]);
  });
});

describe('stage 8: spring fit on a known settle', () => {
  const series = (wn: number, zeta: number, n: number, dt: number, noise = 0, seed = 1): Float64Array => {
    const rng = new Xoshiro128(seed);
    const x = new Float64Array(n * 2);
    const wd = wn * Math.sqrt(Math.abs(1 - zeta * zeta));
    for (let i = 0; i < n; i++) {
      const t = i * dt;
      const env = Math.exp(-zeta * wn * t);
      const r = zeta < 1 ? env * (Math.cos(wd * t) + ((zeta * wn) / wd) * Math.sin(wd * t)) : 0.5 * (Math.exp((-zeta * wn + wd) * t) + Math.exp((-zeta * wn - wd) * t));
      x[i * 2] = 0.3 + 1.2 * r + noise * (rng.nextFloat() - 0.5);
      x[i * 2 + 1] = -0.7 * r + noise * (rng.nextFloat() - 0.5);
    }
    return x;
  };

  it('recovers omega_n and zeta of underdamped and overdamped settles, whatever the rest value', () => {
    for (const [wn, zeta] of [[18, 0.35], [10, 0.15], [25, 0.7], [12, 1.6]] as const) {
      const f = fitSpringSeries(series(wn, zeta, 160, 0.005), 2, 0.005)!;
      expect(f.wn, `wn ${wn} zeta ${zeta}`).toBeCloseTo(wn, 3);
      expect(f.zeta).toBeCloseTo(zeta, 3);
      expect(f.error).toBeLessThan(1e-6);
    }
  });

  it('stays close under measurement noise and reports a poor fit for what is not a spring', () => {
    const f = fitSpringSeries(series(18, 0.35, 160, 0.005, 0.02, 5), 2, 0.005)!;
    expect(Math.abs(f.wn - 18)).toBeLessThan(1.5);
    expect(Math.abs(f.zeta - 0.35)).toBeLessThan(0.08);
    // negative: an oscillation that grows is not a settle
    const grow = new Float64Array(160 * 2);
    for (let i = 0; i < 160; i++) grow[i * 2] = Math.exp(0.02 * i) * Math.cos(0.3 * i);
    expect(fitSpringSeries(grow, 2, 0.005)).toBeNull();
    // negative: too short to fit
    expect(fitSpringSeries(series(18, 0.35, 12, 0.005), 2, 0.005)).toBeNull();
  });
});
