/**
 * Kaiser-windowed polyphase 4x/8x oversampler in Float64 (`oversample.ts`).
 *
 * One linear-phase prototype lowpass `h` of odd length `M = T * L + 1` (centre `c = T * L / 2`)
 * serves both the polyphase interpolator and the decimator, so the round trip
 * `upsample -> decimate` is a pure delay of exactly `T` base-rate samples (integer latency,
 * trivially compensated). Pure arithmetic + `detMath` `sin` only.
 */
import { PI, sin } from '@sakugra/contracts';

/** Taps per polyphase branch; sets the round-trip latency in base-rate samples. */
export const OVERSAMPLE_TAPS_PER_PHASE = 48;
/** Kaiser `beta` for ~80 dB stopband rejection. */
export const OVERSAMPLE_KAISER_BETA = 7.857;
/** Prototype cutoff as a fraction of the base sample rate (`21.5 kHz` at `48 kHz`). */
const CUTOFF_REL = 0.4479;

/** Zeroth-order modified Bessel function of the first kind (power series). */
export function besselI0(x: number): number {
  const q = 0.25 * x * x;
  let term = 1;
  let sum = 1;
  for (let k = 1; k < 64; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

/** Kaiser-windowed sinc lowpass of odd length `taps`, cutoff `fc` in cycles/sample, unity DC gain. */
export function designKaiserLowpass(taps: number, fc: number, beta = OVERSAMPLE_KAISER_BETA): Float64Array {
  const h = new Float64Array(taps);
  const c = (taps - 1) / 2;
  const i0b = besselI0(beta);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const t = i - c;
    const r = c > 0 ? t / c : 0;
    const w = besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0b;
    const s = t === 0 ? 2 * fc : sin(2 * PI * fc * t) / (PI * t);
    h[i] = s * w;
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  return h;
}

export interface PolyphaseOversampler {
  readonly factor: number;
  /** Round-trip latency in base-rate samples (`= OVERSAMPLE_TAPS_PER_PHASE`). */
  readonly latency: number;
  /** `phases[p][k] = L * h[k * L + p]`, `k = 0..T`. */
  readonly phases: readonly Float64Array[];
  readonly h: Float64Array;
  /** Doubled ring of base-rate inputs (newest first from `xPos`). */
  readonly xBuf: Float64Array;
  xPos: number;
  /** Doubled ring of high-rate samples (newest first from `vPos`). */
  readonly vBuf: Float64Array;
  vPos: number;
}

const KERNEL_CACHE = new Map<number, { h: Float64Array; phases: Float64Array[] }>();

function kernelFor(factor: number): { h: Float64Array; phases: Float64Array[] } {
  const hit = KERNEL_CACHE.get(factor);
  if (hit) return hit;
  const T = OVERSAMPLE_TAPS_PER_PHASE;
  const M = T * factor + 1;
  const h = designKaiserLowpass(M, CUTOFF_REL / factor);
  const phases: Float64Array[] = [];
  for (let p = 0; p < factor; p++) {
    const ph = new Float64Array(T + 1);
    for (let k = 0; k <= T; k++) {
      const idx = k * factor + p;
      ph[k] = idx < M ? factor * h[idx] : 0;
    }
    phases.push(ph);
  }
  const out = { h, phases };
  KERNEL_CACHE.set(factor, out);
  return out;
}

/** Create a streaming oversampler for `factor` in `{2, 4, 8}` (other values snap to 4). */
export function createPolyphaseOversampler(factor: number): PolyphaseOversampler {
  const L = factor === 8 ? 8 : factor === 2 ? 2 : 4;
  const { h, phases } = kernelFor(L);
  const T = OVERSAMPLE_TAPS_PER_PHASE;
  return {
    factor: L,
    latency: T,
    phases,
    h,
    xBuf: new Float64Array(2 * (T + 1)),
    xPos: 0,
    vBuf: new Float64Array(2 * h.length),
    vPos: 0,
  };
}

/** Push one base-rate sample and write its `factor` interpolated high-rate samples into `out`. */
export function oversampleUp(st: PolyphaseOversampler, x: number, out: Float64Array): void {
  const R = st.xBuf.length >> 1;
  st.xPos = st.xPos === 0 ? R - 1 : st.xPos - 1;
  st.xBuf[st.xPos] = x;
  st.xBuf[st.xPos + R] = x;
  const base = st.xPos;
  for (let p = 0; p < st.factor; p++) {
    const ph = st.phases[p];
    let acc = 0;
    for (let k = 0; k < ph.length; k++) acc += ph[k] * st.xBuf[base + k];
    out[p] = acc;
  }
}

/**
 * Push `factor` high-rate samples (one base-rate block) and return the decimated base-rate sample.
 * The output is taken at the block's phase-0 instant so the round trip delay is exactly `latency`.
 */
export function oversampleDown(st: PolyphaseOversampler, block: Float64Array): number {
  const R = st.h.length;
  const h = st.h;
  let y = 0;
  for (let p = 0; p < st.factor; p++) {
    st.vPos = st.vPos === 0 ? R - 1 : st.vPos - 1;
    st.vBuf[st.vPos] = block[p];
    st.vBuf[st.vPos + R] = block[p];
    if (p === 0) {
      const base = st.vPos;
      for (let i = 0; i < R; i++) y += h[i] * st.vBuf[base + i];
    }
  }
  return y;
}
