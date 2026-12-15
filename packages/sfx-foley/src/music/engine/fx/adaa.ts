/**
 * First-order Anti-Derivative Anti-Aliasing (ADAA) nonlinear kernels (`adaa.ts`).
 *
 * Pure Float64 `detMath` implementations of:
 *   1. Asymmetric unity-small-signal `tanh` saturator (tape warmth, instrument warmth)
 *   2. Rational knee soft clipper (drums & foley bus transient conditioning)
 *
 * Note: first-order ADAA introduces a 0.5-sample group delay; never blend ADAA output
 * in parallel with an undelayed dry copy without matching delay.
 */
import { exp, log, pow } from '@sakugra/contracts';

const LN2 = 0.6931471805599453;
const ADAA_EPS = 1e-5;

/** Numerically stable `tanh(u)` using `detMath.exp` only. */
export function detTanh(u: number): number {
  if (u > 20) return 1;
  if (u < -20) return -1;
  const e2 = exp(-2 * Math.abs(u));
  const t = (1 - e2) / (1 + e2);
  return u >= 0 ? t : -t;
}

/** Numerically stable `ln(cosh(u)) = |u| + ln(1 + e^(-2|u|)) - ln(2)` using `detMath`. */
export function detLnCosh(u: number): number {
  const a = Math.abs(u);
  if (a > 24) return a - LN2;
  return a + log(1 + exp(-2 * a)) - LN2;
}

/** Unity-small-signal asymmetric `tanh` waveshaper `f(x)` (§2.4). */
export function evalAsymTanh(x: number, g: number, b: number): number {
  if (g <= 1e-6) return x;
  const tgb = detTanh(g * b);
  const denom = g * (1 - tgb * tgb);
  if (denom <= 1e-9) return x;
  return (detTanh(g * (x + b)) - tgb) / denom;
}

/** First antiderivative `F(x)` of `evalAsymTanh` (§2.4). */
export function evalAsymTanhAntideriv(x: number, g: number, b: number): number {
  if (g <= 1e-6) return 0.5 * x * x;
  const tgb = detTanh(g * b);
  const denom = g * (1 - tgb * tgb);
  if (denom <= 1e-9) return 0.5 * x * x;
  return (detLnCosh(g * (x + b)) / g - x * tgb) / denom;
}

/** Stateful single-channel first-order ADAA asymmetric `tanh` processor. */
export interface AdaaTanhState {
  xPrev: number;
  fPrev: number;
  readonly g: number;
  readonly b: number;
  readonly tgb: number;
  readonly invDenom: number;
}

export function createAdaaTanhState(g: number, b: number): AdaaTanhState {
  const safeG = Math.max(0, g);
  const tgb = safeG > 1e-6 ? detTanh(safeG * b) : 0;
  const denom = safeG > 1e-6 ? safeG * (1 - tgb * tgb) : 1;
  const invDenom = denom > 1e-9 ? 1 / denom : 1;
  const f0 = safeG > 1e-6 ? (detLnCosh(safeG * b) / safeG) * invDenom : 0;
  return { xPrev: 0, fPrev: f0, g: safeG, b, tgb, invDenom };
}

export function stepAdaaTanh(st: AdaaTanhState, x: number): number {
  const g = st.g;
  if (g <= 1e-6) {
    st.xPrev = x;
    return x;
  }
  const fCur = (detLnCosh(g * (x + st.b)) / g - x * st.tgb) * st.invDenom;
  const dx = x - st.xPrev;
  let y: number;
  if (Math.abs(dx) <= ADAA_EPS) {
    const mid = 0.5 * (x + st.xPrev);
    y = (detTanh(g * (mid + st.b)) - st.tgb) * st.invDenom;
  } else {
    y = (fCur - st.fPrev) / dx;
  }
  st.xPrev = x;
  st.fPrev = fCur;
  return y;
}

/** Apply first-order ADAA asymmetric `tanh` in-place to a mono Float64 buffer. */
export function applyAdaaTanhInPlace(buf: Float64Array, g: number, b: number): void {
  if (g <= 1e-6 || buf.length === 0) return;
  const st = createAdaaTanhState(g, b);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = stepAdaaTanh(st, buf[i]);
  }
}

/**
 * Rational knee soft-clipper `f(x)` with threshold `T > 0` and linear knee `a = 0.7 * T` (§2.4):
 *   |x| <= a : y = x
 *   |x| >  a : u = (|x| - a) / c, c = T - a, y = sign(x) * (a + c * u / (1 + u))
 */
export function evalRationalSoftClip(x: number, thresholdLin: number, kneeRatio = 0.7): number {
  const T = Math.max(1e-4, thresholdLin);
  const a = T * kneeRatio;
  const ax = Math.abs(x);
  if (ax <= a) return x;
  const c = Math.max(1e-6, T - a);
  const u = (ax - a) / c;
  const mag = a + (c * u) / (1 + u);
  return x >= 0 ? mag : -mag;
}

/** First antiderivative `F(x)` of `evalRationalSoftClip` (even function, `F(0) = 0`). */
export function evalRationalSoftClipAntideriv(x: number, thresholdLin: number, kneeRatio = 0.7): number {
  const T = Math.max(1e-4, thresholdLin);
  const a = T * kneeRatio;
  const ax = Math.abs(x);
  if (ax <= a) return 0.5 * ax * ax;
  const c = Math.max(1e-6, T - a);
  const excess = ax - a;
  const u = excess / c;
  return 0.5 * a * a + a * excess + c * c * (u - log(1 + u));
}

export interface AdaaSoftClipState {
  xPrev: number;
  fPrev: number;
  readonly T: number;
  readonly a: number;
  readonly c: number;
  readonly invC: number;
  readonly halfA2: number;
  readonly c2: number;
}

export function createAdaaSoftClipState(thresholdLin: number, kneeRatio = 0.7): AdaaSoftClipState {
  const T = Math.max(1e-4, thresholdLin);
  const a = T * kneeRatio;
  const c = Math.max(1e-6, T - a);
  return {
    xPrev: 0,
    fPrev: 0,
    T,
    a,
    c,
    invC: 1 / c,
    halfA2: 0.5 * a * a,
    c2: c * c,
  };
}

export function stepAdaaSoftClip(st: AdaaSoftClipState, x: number): number {
  const ax = Math.abs(x);
  let fCur: number;
  if (ax <= st.a) {
    fCur = 0.5 * ax * ax;
  } else {
    const excess = ax - st.a;
    const u = excess * st.invC;
    fCur = st.halfA2 + st.a * excess + st.c2 * (u - log(1 + u));
  }

  const dx = x - st.xPrev;
  let y: number;
  if (Math.abs(dx) <= ADAA_EPS) {
    const mid = 0.5 * (x + st.xPrev);
    const am = Math.abs(mid);
    if (am <= st.a) {
      y = mid;
    } else {
      const um = (am - st.a) * st.invC;
      const mag = st.a + (st.c * um) / (1 + um);
      y = mid >= 0 ? mag : -mag;
    }
  } else {
    y = (fCur - st.fPrev) / dx;
  }

  st.xPrev = x;
  st.fPrev = fCur;
  return y;
}

/** Apply first-order ADAA rational soft clipping in-place using a threshold in dBFS. */
export function applyAdaaSoftClipInPlace(
  buf: Float64Array,
  thresholdDb: number,
  kneeRatio = 0.7,
): void {
  if (buf.length === 0) return;
  const thresholdLin = pow(10, thresholdDb / 20);
  const st = createAdaaSoftClipState(thresholdLin, kneeRatio);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = stepAdaaSoftClip(st, buf[i]);
  }
}
