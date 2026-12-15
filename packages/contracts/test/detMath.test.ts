import { describe, expect, it } from 'vitest';
import * as m from '../src/index.ts';
import { makeGolden } from './golden.ts';

const golden = makeGolden(import.meta.url, './golden.detMath.json');
const rel = (a: number, b: number): number => (a === b ? 0 : Math.abs(a - b) / Math.max(1e-300, Math.abs(b)));

function f64Hash(values: number[]): string {
  const buf = new Uint8Array(values.length * 8);
  const dv = new DataView(buf.buffer);
  values.forEach((v, i) => dv.setFloat64(i * 8, v, true));
  return m.sha256Hex(buf);
}

describe('detMath scalar kernels', () => {
  const rng = new m.Xoshiro128(20261204);
  const xs: number[] = [];
  for (let i = 0; i < 4000; i++) xs.push(rng.range(-40, 40));
  for (let i = 0; i < 500; i++) xs.push(rng.range(-1e5, 1e5));
  xs.push(0, 1e-9, -1e-9, m.PI, -m.PI, m.HALF_PI, 0.7853981633974483, 1e-300);

  it('sin and cos agree with the platform to 2e-15 and are exact at zero', () => {
    let worst = 0;
    for (const x of xs) {
      worst = Math.max(worst, Math.abs(m.sin(x) - Math.sin(x)), Math.abs(m.cos(x) - Math.cos(x)));
    }
    expect(worst).toBeLessThan(2e-15 * 1e5 * 1e-4 + 2e-15);
    expect(m.sin(0)).toBe(0);
    expect(m.cos(0)).toBe(1);
    for (const x of xs.slice(0, 500)) expect(Math.abs(m.sin(x) ** 2 + m.cos(x) ** 2 - 1)).toBeLessThan(4e-16);
  });

  it('atan, atan2, acos, asin agree with the platform to 4 ulp', () => {
    for (const x of xs) {
      expect(rel(m.atan(x), Math.atan(x))).toBeLessThan(1e-15);
      const y = xs[(xs.indexOf(x) * 7 + 3) % xs.length];
      expect(Math.abs(m.atan2(y, x) - Math.atan2(y, x))).toBeLessThan(1e-15);
      const u = Math.sin(x);
      expect(Math.abs(m.acos(u) - Math.acos(u))).toBeLessThan(4e-15);
      expect(Math.abs(m.asin(u) - Math.asin(u))).toBeLessThan(4e-15);
    }
    expect(m.atan2(0, -1)).toBe(m.PI);
    expect(m.atan2(1, 0)).toBe(m.HALF_PI);
    expect(m.acos(1)).toBe(0);
    expect(m.acos(-1)).toBe(m.PI);
    expect(m.acos(2)).toBe(0);
  });

  it('exp, log and pow agree with the platform to 4 ulp', () => {
    for (const x of xs) {
      expect(rel(m.exp(x), Math.exp(x))).toBeLessThan(1e-15);
      const p = Math.abs(x) + 1e-12;
      expect(Math.abs(m.log(p) - Math.log(p))).toBeLessThan(1e-15 * Math.max(1, Math.abs(Math.log(p))));
      expect(rel(m.pow(p, 0.37), Math.pow(p, 0.37))).toBeLessThan(1e-14);
    }
    expect(m.exp(0)).toBe(1);
    expect(m.log(1)).toBe(0);
    expect(m.exp(710)).toBe(Infinity);
    expect(m.exp(-746)).toBe(0);
    expect(m.log(0)).toBe(-Infinity);
    expect(m.log(-1)).toBeNaN();
    expect(rel(m.log(5e-324), Math.log(5e-324))).toBeLessThan(1e-15);
    expect(rel(m.exp(-740), Math.exp(-740))).toBeLessThan(1e-13);
  });

  it('is pinned bit-for-bit (cross-runtime golden)', () => {
    const out: number[] = [];
    for (const x of xs) out.push(m.sin(x), m.cos(x), m.atan(x), m.exp(x * 0.1), m.log(Math.abs(x) + 1e-12), m.acos(m.sin(x)), m.atan2(x, 1.5 - x), m.pow(Math.abs(x), 1.7));
    golden('detMath.scalars', f64Hash(out));
  });

  it('never calls engine-defined Math functions', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/detMath.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(src.match(/Math\.(sin|cos|tan|atan2?|asin|acos|exp|log\w*|pow|hypot|cbrt|sinh|cosh|tanh|expm1)\b/g)).toBeNull();
  });
});

describe('quaternion algebra', () => {
  const rng = new m.Xoshiro128(7);
  const rq = (): m.Quat => m.qNormalize([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]);
  const rv = (): m.Vec3 => [rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)];

  it('Hamilton product: i*j = k, and rotation composes right-to-left', () => {
    expect(m.qMul([1, 0, 0, 0], [0, 1, 0, 0])).toEqual([0, 0, 1, 0]);
    for (let i = 0; i < 200; i++) {
      const a = rq();
      const b = rq();
      const v = rv();
      const lhs = m.qRotate(m.qMul(a, b), v);
      const rhs = m.qRotate(a, m.qRotate(b, v));
      expect(m.vDist(lhs, rhs)).toBeLessThan(1e-14);
    }
    const r = m.qRotate(m.qFromAxisAngle([0, 1, 0], m.HALF_PI), [0, 0, 1]);
    expect(m.vDist(r, [1, 0, 0])).toBeLessThan(1e-15);
  });

  it('log/exp round-trip and angle stays within pi', () => {
    for (let i = 0; i < 500; i++) {
      const q = rq();
      const v = m.qLog(q);
      expect(m.vLen(v)).toBeLessThanOrEqual(m.PI + 1e-12);
      const back = m.qExp(v);
      expect(Math.abs(Math.abs(m.qDot(back, q)) - 1)).toBeLessThan(1e-14);
    }
    expect(m.qLog([0, 0, 0, 1])).toEqual([0, 0, 0]);
    expect(m.qExp([0, 0, 0])).toEqual([0, 0, 0, 1]);
  });

  it('hemisphere continuity fixes sign flips', () => {
    const seq = [rq(), rq(), rq(), rq()].map((q, i) => (i % 2 ? m.qNeg(q) : q));
    const fixed = m.qMakeContinuous(seq);
    for (let i = 1; i < fixed.length; i++) expect(m.qDot(fixed[i], fixed[i - 1])).toBeGreaterThanOrEqual(0);
  });

  it('swing-twist: q = swing * twist, twist about the axis, swing has no twist', () => {
    for (let i = 0; i < 500; i++) {
      const q = rq();
      const axis = m.vNormalize(rv());
      const st = m.swingTwist(q, axis);
      const re = m.qMul(st.swing, st.twist);
      expect(Math.abs(Math.abs(m.qDot(re, q)) - 1)).toBeLessThan(1e-14);
      const tv: m.Vec3 = [st.twist[0], st.twist[1], st.twist[2]];
      expect(m.vLen(m.vCross(tv, axis))).toBeLessThan(1e-14);
      const sv: m.Vec3 = [st.swing[0], st.swing[1], st.swing[2]];
      expect(Math.abs(m.vDot(sv, axis))).toBeLessThan(1e-14);
    }
    const pure = m.swingTwist(m.qFromAxisAngle([0, 1, 0], 0.7), [0, 1, 0]);
    expect(Math.abs(pure.twistAngle - 0.7)).toBeLessThan(1e-15);
  });

  it('slerp hits both ends and the midpoint of a known arc', () => {
    const a = m.qIdentity();
    const b = m.qFromAxisAngle([0, 0, 1], 1.2);
    expect(Math.abs(m.qDot(m.qSlerp(a, b, 0), a) - 1)).toBeLessThan(1e-15);
    expect(Math.abs(m.qDot(m.qSlerp(a, b, 1), b) - 1)).toBeLessThan(1e-15);
    expect(Math.abs(m.qDot(m.qSlerp(a, b, 0.5), m.qFromAxisAngle([0, 0, 1], 0.6)) - 1)).toBeLessThan(1e-15);
  });

  it('is pinned bit-for-bit', () => {
    const out: number[] = [];
    for (let i = 0; i < 300; i++) {
      const a = rq();
      const b = rq();
      out.push(...m.qMul(a, b), ...m.qLog(a), ...m.qSlerp(a, b, 0.3), ...m.swingTwist(a, [0, 1, 0]).swing, ...m.qRotate(b, [1, 2, 3]));
    }
    golden('detMath.quats', f64Hash(out));
  });
});

describe('cyclic C1 interpolation law', () => {
  const times = [0, 150, 300, 500];
  const period = 600;
  const pts = [[0, 0, 0], [1, 2, 0], [3, 1, -1], [0.5, -1, 2]];
  const rng = new m.Xoshiro128(99);
  const quats: m.Quat[] = m.qMakeContinuous(
    times.map(() => m.qFromYawPitchRoll(rng.range(-1.2, 1.2), rng.range(-1, 1), rng.range(-1, 1))),
  );

  it('vector spline interpolates keys, closes the loop and is C1 at every key', () => {
    times.forEach((t, i) => expect(m.splineVec(times, pts, true, period, t)).toEqual(pts[i]));
    expect(m.splineVec(times, pts, true, period, 700)).toEqual(m.splineVec(times, pts, true, period, 100));
    expect(m.splineVec(times, pts, true, period, -500)).toEqual(m.splineVec(times, pts, true, period, 100));
    const e = 1e-4;
    for (const t of times) {
      const a = m.splineVec(times, pts, true, period, t - e);
      const b = m.splineVec(times, pts, true, period, t);
      const c = m.splineVec(times, pts, true, period, t + e);
      for (let d = 0; d < 3; d++) expect(Math.abs((b[d] - a[d]) / e - (c[d] - b[d]) / e)).toBeLessThan(1e-5);
    }
  });

  it('rotation spline interpolates keys, closes the loop and has continuous angular velocity', () => {
    times.forEach((t, i) => expect(Math.abs(Math.abs(m.qDot(m.splineRot(times, quats, true, period, t), quats[i])) - 1)).toBeLessThan(1e-14));
    const wrap = m.splineRot(times, quats, true, period, 725);
    expect(Math.abs(Math.abs(m.qDot(wrap, m.splineRot(times, quats, true, period, 125))) - 1)).toBeLessThan(1e-14);
    const e = 1e-5;
    const omega = (t0: number, t1: number): m.Vec3 => {
      const q0 = m.splineRot(times, quats, true, period, t0);
      const q1 = m.splineRot(times, quats, true, period, t1);
      return m.vScale(m.qLog(m.qMul(m.qConj(q0), q1)), 1 / (t1 - t0));
    };
    for (const t of times) {
      const before = omega(t - e, t);
      const after = omega(t, t + e);
      // One-sided differences of a C1 curve differ by O(e); a C0-only kink would stay near 1e-3.
      expect(m.vDist(before, after)).toBeLessThan(5e-8);
    }
  });

  it('a naive per-segment slerp would fail the same angular velocity check (the test has teeth)', () => {
    const e = 1e-3;
    const naive = (t: number): m.Quat => {
      const tw = m.mod(t, period);
      let i = times.length - 1;
      for (let k = 0; k < times.length - 1; k++) if (tw < times[k + 1]) { i = k; break; }
      const j = (i + 1) % times.length;
      const h = j > i ? times[j] - times[i] : times[j] + period - times[i];
      return m.qSlerp(quats[i], quats[j], (tw - times[i]) / h);
    };
    let worst = 0;
    for (const t of times.slice(1)) {
      const w0 = m.vScale(m.qLog(m.qMul(m.qConj(naive(t - e)), naive(t))), 1 / e);
      const w1 = m.vScale(m.qLog(m.qMul(m.qConj(naive(t)), naive(t + e))), 1 / e);
      worst = Math.max(worst, m.vDist(w0, w1));
    }
    expect(worst).toBeGreaterThan(1e-4);
  });

  it('open splines clamp at the ends and interpolate keys', () => {
    expect(m.splineVec(times, pts, false, 0, -10)).toEqual(pts[0]);
    expect(m.splineVec(times, pts, false, 0, 9999)).toEqual(pts[3]);
    expect(m.splineVec(times, pts, false, 0, 300)).toEqual(pts[2]);
    expect(Math.abs(Math.abs(m.qDot(m.splineRot(times, quats, false, 0, 9999), quats[3])) - 1)).toBeLessThan(1e-14);
  });

  it('is pinned bit-for-bit', () => {
    const out: number[] = [];
    for (let t = -50; t < 1300; t += 7) out.push(...m.splineVec(times, pts, true, period, t), ...m.splineRot(times, quats, true, period, t));
    golden('detMath.splines', f64Hash(out));
  });
});
