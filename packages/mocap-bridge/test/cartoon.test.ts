import { describe, expect, it } from 'vitest';
import { PI, SQRT2, cos, qFromAxisAngle, qLog, sin, vDist, vLen, type Quat } from '@sakugra/contracts';
import {
  CARTOON_DEFAULTS, cartoonFilter, cartoonFilterPositions, cartoonFilterRotations, contactMask, fkTrack, logKernel, measureFootSlide, pointPath, synthSlashTruth, synthWalkTruth,
  trackColumns, boneTail,
} from '../src/index.ts';
import { slashTrack, walkLoop } from './helpers.ts';

const TAU = 2 * PI;

describe('stage 5: the Laplacian-of-Gaussian kernel', () => {
  it('spans 3 sigma, is symmetric and exactly zero-sum, and answers its peak frequency with -1', () => {
    for (const sigma of [4, 16, 20.5]) {
      const L = logKernel(sigma);
      const R = (L.length - 1) / 2;
      expect(R).toBe(Math.ceil(3 * sigma));
      let sum = 0, H = 0;
      for (let k = -R; k <= R; k++) {
        expect(L[R + k]).toBe(L[R - k]);
        sum += L[R + k];
        H += L[R + k] * cos((SQRT2 / sigma) * k);
      }
      expect(Math.abs(sum)).toBeLessThan(1e-12);
      expect(H).toBeCloseTo(-1, 9);
      expect(L[R]).toBeLessThan(0); // negative centre, positive skirt: a second derivative
      expect(L[R + Math.round(2 * sigma)]).toBeGreaterThan(0);
    }
    expect(() => logKernel(0)).toThrow();
  });
});

describe('stage 5: Euclidean filter', () => {
  const sigma = 16;
  const L = logKernel(sigma);

  it('amplifies motion at the peak period by exactly 1 + A and leaves rest and steady travel alone', () => {
    const period = Math.round((TAU * sigma) / SQRT2);
    const w = TAU / period;
    const n = period * 4;
    const x = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) x[i * 3] = sin(w * i);
    const y = cartoonFilterPositions(x, L, 0.5, true);
    let amp = 0;
    for (let i = 0; i < n; i++) amp = Math.max(amp, Math.abs(y[i * 3]));
    // the integer period is a hair off the continuous peak, so the gain is a hair under 1.5
    expect(amp).toBeGreaterThan(1.49);
    expect(amp).toBeLessThanOrEqual(1.5 + 1e-9);
    const ramp = new Float64Array(600);
    for (let i = 0; i < 200; i++) ramp.set([2, 0.01 * i, -3 + 0.02 * i], i * 3);
    const yr = cartoonFilterPositions(ramp, L, 0.8, false);
    for (let i = 60; i < 140; i++) for (let c = 0; c < 3; c++) expect(yr[i * 3 + c]).toBeCloseTo(ramp[i * 3 + c], 10);
    // negative: A = 0 is the identity
    expect(Array.from(cartoonFilterPositions(x, L, 0, true))).toEqual(Array.from(x));
  });

  it('turns a plain move into anticipation, overshoot and settle', () => {
    const n = 400;
    const x = new Float64Array(n * 3);
    const smooth = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
    for (let i = 0; i < n; i++) x[i * 3] = smooth((i - 180) / 40);
    const y = cartoonFilterPositions(x, L, 0.6, false);
    let lo = 0, hi = 1;
    for (let i = 0; i < n; i++) {
      lo = Math.min(lo, y[i * 3]);
      hi = Math.max(hi, y[i * 3]);
    }
    expect(lo).toBeLessThan(-0.03); // dips back before it goes
    expect(hi).toBeGreaterThan(1.03); // overshoots before it settles
    expect(y[20 * 3]).toBeCloseTo(0, 9);
    expect(y[380 * 3]).toBeCloseTo(1, 9);
  });

  it('a contact mask zeroes the correction inside stance and eases it back outside', () => {
    const c = new Uint8Array(100);
    for (let i = 30; i < 60; i++) c[i] = 1;
    const m = contactMask(c, 10, false);
    expect(m[30]).toBe(0);
    expect(m[59]).toBe(0);
    expect(m[60]).toBeGreaterThan(0);
    expect(m[60]).toBeLessThan(m[65]);
    expect(m[75]).toBe(1);
    const wrap = contactMask(c, 10, true);
    expect(wrap[0]).toBe(1);
    const x = new Float64Array(300);
    for (let i = 0; i < 100; i++) x[i * 3 + 1] = sin(i * 0.2);
    const y = cartoonFilterPositions(x, L, 0.7, true, m);
    for (let i = 30; i < 60; i++) expect(y[i * 3 + 1]).toBe(x[i * 3 + 1]);
    expect(Math.abs(y[80 * 3 + 1] - x[80 * 3 + 1])).toBeGreaterThan(1e-3);
  });
});

describe('stage 5: SO(3) tangent-space filter', () => {
  const sigma = 16;
  const L = logKernel(sigma);

  it('equals the scalar filter for a rotation about one axis', () => {
    const period = Math.round((TAU * sigma) / SQRT2);
    const n = period * 3;
    const ang = Float64Array.from({ length: n }, (_, i) => 0.4 * sin((TAU * i) / period));
    const q: Quat[] = Array.from(ang, (a) => qFromAxisAngle([0, 0, 1], a));
    const r = cartoonFilterRotations(q, L, 0.5, true);
    const x = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) x[i * 3] = ang[i];
    const y = cartoonFilterPositions(x, L, 0.5, true);
    for (let i = 0; i < n; i++) {
      const v = qLog(r.out[i]);
      expect(v[2]).toBeCloseTo(y[i * 3], 9);
      expect(Math.abs(v[0]) + Math.abs(v[1])).toBeLessThan(1e-12);
    }
    expect(r.stats.guarded).toBe(0);
    expect(r.stats.max_rad).toBeGreaterThan(0.15);
  });

  it('guards the log at pi and clamps the correction (a spin faster than the window can follow)', () => {
    const n = 200;
    const spin: Quat[] = Array.from({ length: n }, (_, i) => qFromAxisAngle([0, 1, 0], i * 0.2)); // pi is reached 16 ticks away
    const r = cartoonFilterRotations(spin, L, 0.5, false);
    expect(r.stats.guarded).toBeGreaterThan(0);
    expect(r.stats.max_rad).toBeLessThanOrEqual(CARTOON_DEFAULTS.max_rotation_rad);
    for (let i = 0; i < n; i++) {
      for (const c of r.out[i]) expect(Number.isFinite(c)).toBe(true);
    }
    // hemisphere continuity of the output
    for (let i = 1; i < n; i++) expect(r.out[i][0] * r.out[i - 1][0] + r.out[i][1] * r.out[i - 1][1] + r.out[i][2] * r.out[i - 1][2] + r.out[i][3] * r.out[i - 1][3]).toBeGreaterThanOrEqual(0);
    // negative: a slow turn far from pi is never guarded
    const slow: Quat[] = Array.from({ length: n }, (_, i) => qFromAxisAngle([0, 1, 0], i * 0.01));
    expect(cartoonFilterRotations(slow, L, 0.5, false).stats.guarded).toBe(0);
  });
});

describe('stage 5: cartoon filter on the dense rig track', () => {
  const walk = synthWalkTruth();
  const w = walkLoop(walk, walk.skeleton);

  const range = (path: Float64Array, c: number): number => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < path.length / 3; i++) {
      lo = Math.min(lo, path[i * 3 + c]);
      hi = Math.max(hi, path[i * 3 + c]);
    }
    return hi - lo;
  };

  it('widens the arm swing and keeps every planted foot exactly planted', () => {
    const f = cartoonFilter(w.info, w.limbs, w.track, w.contacts.contact, { amplitude: 0.5 });
    const hand = w.info.index.LeftHand;
    const before = pointPath(w.info, w.track, hand, [0, 0, 0]), after = pointPath(w.info, f.track, hand, [0, 0, 0]);
    expect(range(after, 2)).toBeGreaterThan(1.15 * range(before, 2));
    expect(measureFootSlide(w.info, w.limbs, f.track, w.contacts)).toBeLessThan(1e-9);
    expect(f.diagnostics.rotation_bones).toEqual(['Spine', 'Chest', 'UpperChest', 'Neck', 'Head']);
    expect(f.effectors.map((e) => e.id).sort()).toEqual(['arm_l', 'arm_r', 'leg_l', 'leg_r']);
    // the swing foot lifts higher but never digs under the floor
    const foot = w.info.index.LeftFoot;
    const fb = pointPath(w.info, w.track, foot, [0, 0, 0]), fa = pointPath(w.info, f.track, foot, [0, 0, 0]);
    let minY = Infinity, maxA = -Infinity, maxB = -Infinity;
    for (let i = 0; i < w.track.n; i++) {
      minY = Math.min(minY, fa[i * 3 + 1]);
      maxA = Math.max(maxA, fa[i * 3 + 1]);
      maxB = Math.max(maxB, fb[i * 3 + 1]);
    }
    expect(minY).toBeGreaterThan(0.07 - 1e-6);
    expect(maxA).toBeGreaterThan(maxB);
  });

  it('holds the reach and hinge clamps however hard it is pushed', () => {
    for (const amplitude of [0.35, 3]) {
      const f = cartoonFilter(w.info, w.limbs, w.track, w.contacts.contact, { amplitude });
      const cols = trackColumns(w.info, f.track);
      let worstReach = 0;
      for (let i = 0; i < f.track.n; i += 2) {
        const p = fkTrack(w.info, f.track, cols, i);
        for (const l of w.limbs) {
          const end = l.end >= 0 ? p.pos[l.end] : boneTail(w.info, p, l.lower);
          worstReach = Math.max(worstReach, vDist(p.pos[l.upper], end) / (l.l1 + l.l2));
        }
      }
      expect(worstReach).toBeLessThanOrEqual(0.98 + 1e-9);
      expect(f.diagnostics.flex_deg[0]).toBeLessThanOrEqual(150 + 1e-6);
      expect(f.diagnostics.flex_deg[1]).toBeGreaterThanOrEqual(5 - 1e-6);
      expect(measureFootSlide(w.info, w.limbs, f.track, w.contacts)).toBeLessThan(1e-9);
      if (amplitude === 3) expect(f.diagnostics.ik_clamped).toBeGreaterThan(0); // the clamp is what stopped it
    }
  });

  it('negative: amplitude 0 changes nothing, and without the contact mask the planted foot would slide', () => {
    const off = cartoonFilter(w.info, w.limbs, w.track, w.contacts.contact, { amplitude: 0 });
    expect(Array.from(off.track.pose)).toEqual(Array.from(w.track.pose));
    const noMask = cartoonFilter(w.info, w.limbs, w.track, null, { amplitude: 0.5 });
    expect(measureFootSlide(w.info, w.limbs, noMask.track, w.contacts)).toBeGreaterThan(1e-3);
  });

  it('filters the weapon tip and carries the wrist with it (slash)', () => {
    const slash = synthSlashTruth();
    const s = slashTrack(slash, slash.skeleton);
    const weapon = { bone: 'RightHand', tip: [0, 0.75, 0] as [number, number, number] };
    const f = cartoonFilter(s.info, s.limbs, s.track, s.contacts.contact, { amplitude: 0.5, sigma_ms: 50, weapon });
    const tip = f.effectors.find((e) => e.id === 'weapon_tip')!;
    expect(tip).toBeDefined();
    const before = pointPath(s.info, s.track, s.info.index.RightHand, weapon.tip), after = pointPath(s.info, f.track, s.info.index.RightHand, weapon.tip);
    // the solved tip lands on the filtered tip, and the blade keeps its length
    let follow = 0, moved = 0;
    const dist = (a: Float64Array, b: Float64Array, i: number): number => Math.hypot(a[i * 3] - b[i * 3], a[i * 3 + 1] - b[i * 3 + 1], a[i * 3 + 2] - b[i * 3 + 2]);
    for (let i = 0; i < s.track.n; i++) {
      follow = Math.max(follow, dist(after, tip.filtered, i));
      moved = Math.max(moved, dist(after, before, i));
    }
    expect(moved).toBeGreaterThan(0.05);
    expect(follow).toBeLessThan(0.03);
    const wristB = pointPath(s.info, f.track, s.info.index.RightHand, [0, 0, 0]);
    for (let i = 0; i < s.track.n; i += 5) expect(dist(after, wristB, i)).toBeCloseTo(0.75, 9);
    // anticipation and follow-through make the tip travel further than the capture did
    let lenB = 0, lenA = 0;
    for (let i = 1; i < s.track.n; i++) {
      lenB += Math.hypot(before[i * 3] - before[i * 3 - 3], before[i * 3 + 1] - before[i * 3 - 2], before[i * 3 + 2] - before[i * 3 - 1]);
      lenA += Math.hypot(after[i * 3] - after[i * 3 - 3], after[i * 3 + 1] - after[i * 3 - 2], after[i * 3 + 2] - after[i * 3 - 1]);
    }
    expect(lenA).toBeGreaterThan(1.04 * lenB);
    // a one-shot starts and ends on the poses it was given
    for (const i of [0, s.track.n - 1]) expect(dist(after, before, i)).toBeLessThan(1e-9);
    // (the limbs are re-solved as pure hinges, which moves a pose component by a hair at most)
    for (let k = 0; k < f.track.bones.length * 4; k++) expect(Math.abs(Math.abs(f.track.pose[k]) - Math.abs(s.track.pose[k]))).toBeLessThan(3e-3);
    expect(measureFootSlide(s.info, s.limbs, f.track, s.contacts)).toBeLessThan(1e-9);
  });
});
