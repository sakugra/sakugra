/**
 * First-order ADAA West-Coast sine wavefolder in Float64 (`wavefolder.ts`).
 *
 * Implements `f(x) = sin(k * (x + bias))` with exact analytical first antiderivative
 * `F(x) = -cos(k * (x + bias)) / k` using `detMath` `sin`/`cos` only. Mirrors the canonical
 * Faust reference `faust/wavefolder_adaa.dsp`.
 */
import { HALF_PI, clamp, cos, sin } from '@sakugra/contracts';

const ADAA_EPS = 1e-5;

/** Stateless wavefolder `f(x)` with gain `k = 1 + folds * HALF_PI` and symmetry bias. */
export function evalWavefold(x: number, folds: number, bias = 0): number {
  const f = clamp(folds, 0, 8);
  if (f <= 1e-6) return x;
  const k = 1 + f * HALF_PI;
  return sin(k * (x + bias)) - sin(k * bias);
}

/** Exact first antiderivative `F(x)` of `evalWavefold(x, folds, bias)`. */
export function evalWavefoldAntideriv(x: number, folds: number, bias = 0): number {
  const f = clamp(folds, 0, 8);
  if (f <= 1e-6) return 0.5 * x * x;
  const k = 1 + f * HALF_PI;
  return -cos(k * (x + bias)) / k - x * sin(k * bias);
}

export interface WavefoldState {
  xPrev: number;
  fPrev: number;
  initialized: boolean;
}

export function createWavefoldState(): WavefoldState {
  return { xPrev: 0, fPrev: 0, initialized: false };
}

/** Advance first-order ADAA sine wavefolder by one sample (closure-free, zero allocations). */
export function stepWavefold(
  st: WavefoldState,
  x: number,
  folds: number,
  bias = 0,
): number {
  const f = clamp(folds, 0, 8);
  if (f <= 1e-6) {
    st.xPrev = x;
    st.fPrev = 0.5 * x * x;
    st.initialized = true;
    return x;
  }
  const k = 1 + f * HALF_PI;
  const sb = sin(k * bias);
  const fCur = -cos(k * (x + bias)) / k - x * sb;
  if (!st.initialized) {
    st.xPrev = x;
    st.fPrev = fCur;
    st.initialized = true;
    return sin(k * (x + bias)) - sb;
  }
  const dx = x - st.xPrev;
  let y: number;
  if (Math.abs(dx) <= ADAA_EPS) {
    const mid = 0.5 * (x + st.xPrev);
    y = sin(k * (mid + bias)) - sb;
  } else {
    y = (fCur - st.fPrev) / dx;
  }
  st.xPrev = x;
  st.fPrev = fCur;
  return y;
}

/** Apply ADAA wavefolder with wet/dry mix in place on a mono Float64 buffer. */
export function applyWavefoldInPlace(
  buf: Float64Array,
  folds: number,
  bias = 0,
  mix = 1,
): void {
  if (buf.length === 0 || folds <= 1e-6 || mix <= 0) return;
  const wet = clamp(mix, 0, 1);
  const dry = 1 - wet;
  const st = createWavefoldState();
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = stepWavefold(st, x, folds, bias);
    buf[i] = dry * x + wet * y;
  }
}
