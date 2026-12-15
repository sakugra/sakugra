/**
 * Side-only tri-chorus stereo width enhancer, seeded micro-drift, and pure detMath
 * biquad / tail-fade utilities (`triChorus.ts`).
 *
 * Implements §3.0 Universal Rule 1 (`L = M + S`, `R = M - S` so mono sum is exact `2M`):
 *   S = k * HPF220(D(tau1(t)) * M - D(tau2(t)) * M)
 * where `tau = 3.5 ms +- 1.5 ms`, `0.51 Hz` triangle LFOs `180 deg` apart, `k = 0.25..0.35`,
 * using 4-point cubic Hermite fractional delay interpolation.
 *
 * Pure Float64 `detMath` + `Xoshiro128` only. Closure-free hot loops.
 */
import {
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  Xoshiro128,
  clamp,
  cos,
  exp,
  pow,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

const LN2_OVER_1200 = 0.6931471805599453 / 1200;

export interface TriChorusOptions {
  /** Side width gain `k` (default `0.30`; typical range `0.25..0.35`). */
  readonly k?: number;
  /** Center delay in ms (default `3.5`). */
  readonly centerDelayMs?: number;
  /** LFO delay excursion in ms (default `1.5`, giving `2.0..5.0 ms`). */
  readonly depthMs?: number;
  /** Triangle LFO frequency in Hz (default `0.51`). */
  readonly rateHz?: number;
  /** High-pass cutoff on chorus side in Hz (default `220`). */
  readonly hpfHz?: number;
  /** Seed for deterministic initial LFO phase (default `0x5a17c309`). */
  readonly seed?: number;
  /** Optional smooth cosine fade length on added chorus side at buffer end (default `0`). */
  readonly tailFadeSamples?: number;
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
}

/** Apply a 2nd-order Butterworth HPF or LPF in-place on a mono Float64 buffer. */
export function applyButterworth2InPlace(
  buf: Float64Array,
  mode: 'hp' | 'lp',
  cutoffHz: number,
  sr: number = SAMPLE_RATE,
  q = SQRT1_2,
): void {
  const n = buf.length;
  if (n === 0) return;
  const fc = clamp(cutoffHz, 15, sr * 0.46);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * Math.max(0.2, q));
  const a0 = 1 + alpha;
  const b0 = mode === 'hp' ? (1 + cw) / (2 * a0) : (1 - cw) / (2 * a0);
  const b1 = mode === 'hp' ? -(1 + cw) / a0 : (1 - cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

/** Apply a 2nd-order RBJ peaking EQ biquad in-place (`gainDb` in `[-18, +18]`). */
export function applyPeakingEq2InPlace(
  buf: Float64Array,
  centerHz: number,
  q: number,
  gainDb: number,
  sr: number = SAMPLE_RATE,
): void {
  const n = buf.length;
  if (n === 0 || Math.abs(gainDb) < 0.01) return;
  const fc = clamp(centerHz, 20, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const A = pow(10, clamp(gainDb, -18, 18) / 40);
  const alpha = sw / (2 * Math.max(0.2, q));

  const b0 = 1 + alpha * A;
  const b1 = -2 * cw;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cw;
  const a2 = 1 - alpha / A;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    const y = nb0 * x + z1;
    z1 = nb1 * x - na1 * y + z2;
    z2 = nb2 * x - na2 * y;
    buf[i] = y;
  }
}

/** Apply a 1-pole low-pass filter in-place on a mono Float64 buffer. */
export function applyOnePoleLpfInPlace(
  buf: Float64Array,
  cutoffHz: number,
  sr: number = SAMPLE_RATE,
): void {
  const n = buf.length;
  if (n === 0) return;
  const fc = clamp(cutoffHz, 20, sr * 0.46);
  const alpha = 1 - exp((-TAU * fc) / sr);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y += (buf[i] - y) * alpha;
    buf[i] = y;
  }
}

/** Apply a 20 Hz 1-pole DC blocker in-place on a mono Float64 buffer. */
export function applyDcBlockInPlace(
  buf: Float64Array,
  cutoffHz = 20,
  sr: number = SAMPLE_RATE,
): void {
  const n = buf.length;
  if (n === 0) return;
  const coeff = exp((-TAU * clamp(cutoffHz, 5, 80)) / sr);
  let xPrev = 0;
  let yPrev = 0;
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    const y = coeff * (yPrev + x - xPrev);
    xPrev = x;
    yPrev = y;
    buf[i] = y;
  }
}

/**
 * Smooth raised-cosine fade-out to exact `0` at the final sample of `l` and `r`
 * so no rendered `Voice` ends with a truncation click or sample `>= -80 dBFS`.
 * Also accepts a single mono buffer: `applyCosineTailFadeInPlace(buf, fadeSamples)`.
 */
export function applyCosineTailFadeInPlace(buf: Float64Array, fadeSamples: number): void;
export function applyCosineTailFadeInPlace(l: Float64Array, r: Float64Array, fadeSamples: number): void;
export function applyCosineTailFadeInPlace(
  l: Float64Array,
  rOrFade: Float64Array | number,
  fadeSamples?: number,
): void {
  const mono = typeof rOrFade === 'number';
  const r = mono ? l : rOrFade;
  const fade = mono ? rOrFade : (fadeSamples ?? 0);
  const n = Math.min(l.length, r.length);
  if (n === 0) return;
  const span = Math.min(n, Math.max(2, Math.round(fade)));
  const start = n - span;
  const denom = Math.max(1, span - 1);
  for (let i = 0; i < span; i++) {
    const g = 0.5 * (1 + cos((PI * i) / denom));
    const idx = start + i;
    l[idx] *= g;
    if (!mono) r[idx] *= g;
  }
}

/**
 * Add side-only tri-chorus stereo width in-place (`L = M + S`, `R = M - S`).
 * Mono fold-down (`0.5 * (L + R)`) equals the original `M` bit-for-bit up to IEEE-754 rounding.
 */
export function applyTriChorusSideInPlace(
  l: Float64Array,
  r: Float64Array,
  options?: TriChorusOptions,
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = options?.sampleRate ?? SAMPLE_RATE;
  const k = clamp(options?.k ?? 0.3, 0, 0.8);
  if (k <= 0) return;

  const centerDelayMs = clamp(options?.centerDelayMs ?? 3.5, 0.5, 20);
  const depthMs = clamp(options?.depthMs ?? 1.5, 0, centerDelayMs - 0.1);
  const rateHz = clamp(options?.rateHz ?? 0.51, 0.05, 2.5);
  const hpfHz = clamp(options?.hpfHz ?? 220, 40, 2000);
  const tailFade = Math.max(0, Math.round(options?.tailFadeSamples ?? 0));

  const maxDelaySamples = Math.ceil(((centerDelayMs + depthMs) * 0.001) * sr) + 8;
  let bufLen = 1024;
  while (bufLen < maxDelaySamples) {
    bufLen <<= 1;
  }
  const mask = bufLen - 1;
  const delayBuf = new Float64Array(bufLen);

  // 2nd-order Butterworth HPF on the chorus side difference signal
  const w0 = (TAU * hpfHz) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;
  let z1 = 0;
  let z2 = 0;

  const rng = new Xoshiro128(((options?.seed ?? 0x5a17c309) ^ 0x6c8e9cf5) >>> 0);
  let lfoPhase = rng.nextFloat();
  const lfoInc = rateHz / sr;
  const msToSamples = 0.001 * sr;

  let writeIdx = 0;
  const fadeStart = tailFade > 0 ? Math.max(0, n - tailFade) : n;
  const fadeDenom = Math.max(1, n - fadeStart - 1);

  for (let i = 0; i < n; i++) {
    const m = 0.5 * (l[i] + r[i]);
    const sIn = 0.5 * (l[i] - r[i]);

    delayBuf[writeIdx & mask] = m;

    // 0.51 Hz triangle LFOs 180 deg apart: tri(p + 0.5) = -tri(p)
    const p = lfoPhase;
    const tri1 = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    const tri2 = -tri1;
    lfoPhase = p + lfoInc;
    if (lfoPhase >= 1) lfoPhase -= 1;

    const tau1 = (centerDelayMs + depthMs * tri1) * msToSamples;
    const tau2 = (centerDelayMs + depthMs * tri2) * msToSamples;

    // Tap 1: 4-point cubic Hermite interpolation
    const rp1 = writeIdx - tau1;
    const i1 = Math.floor(rp1);
    const f1 = rp1 - i1;
    const y1m1 = delayBuf[(i1 - 1) & mask];
    const y10 = delayBuf[i1 & mask];
    const y11 = delayBuf[(i1 + 1) & mask];
    const y12 = delayBuf[(i1 + 2) & mask];
    const c11 = 0.5 * (y11 - y1m1);
    const c12 = y1m1 - 2.5 * y10 + 2.0 * y11 - 0.5 * y12;
    const c13 = 0.5 * (y12 - y1m1) + 1.5 * (y10 - y11);
    const tap1 = ((c13 * f1 + c12) * f1 + c11) * f1 + y10;

    // Tap 2: 4-point cubic Hermite interpolation
    const rp2 = writeIdx - tau2;
    const i2 = Math.floor(rp2);
    const f2 = rp2 - i2;
    const y2m1 = delayBuf[(i2 - 1) & mask];
    const y20 = delayBuf[i2 & mask];
    const y21 = delayBuf[(i2 + 1) & mask];
    const y22 = delayBuf[(i2 + 2) & mask];
    const c21 = 0.5 * (y21 - y2m1);
    const c22 = y2m1 - 2.5 * y20 + 2.0 * y21 - 0.5 * y22;
    const c23 = 0.5 * (y22 - y2m1) + 1.5 * (y20 - y21);
    const tap2 = ((c23 * f2 + c22) * f2 + c21) * f2 + y20;

    const diff = tap1 - tap2;
    const hpDiff = b0 * diff + z1;
    z1 = b1 * diff - a1 * hpDiff + z2;
    z2 = b2 * diff - a2 * hpDiff;

    let sChorus = k * hpDiff;
    if (i >= fadeStart && tailFade > 0) {
      sChorus *= 0.5 * (1 + cos((PI * (i - fadeStart)) / fadeDenom));
    }

    const sTotal = sIn + sChorus;
    l[i] = m + sTotal;
    r[i] = m - sTotal;
    writeIdx++;
  }
}

export const triChorusEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    applyTriChorusSideInPlace(l, r, {
      k: spec.params.k ?? 0.3,
      centerDelayMs: spec.params.centerDelayMs ?? 3.5,
      depthMs: spec.params.depthMs ?? 1.5,
      rateHz: spec.params.rateHz ?? 0.51,
      hpfHz: spec.params.hpfHz ?? 220,
      seed: spec.params.seed ?? 0x5a17c309,
    });
  },
};

/** Seeded `0.6 Hz` low-passed noise micro-drift generator (`+-2 cents` default). */
export interface MicroDriftState {
  readonly rng: Xoshiro128;
  readonly alpha1: number;
  readonly alpha2: number;
  readonly scale: number;
  readonly maxCents: number;
  y1: number;
  y2: number;
}

export function createMicroDriftState(
  seed: number,
  cutoffHz = 0.6,
  maxCents = 2.0,
  sr: number = SAMPLE_RATE,
): MicroDriftState {
  const fc = clamp(cutoffHz, 0.1, 2.5);
  const alpha1 = 1 - exp((-TAU * fc) / sr);
  const alpha2 = 1 - exp((-TAU * 12) / sr);
  // 1-pole LPF variance of uniform [-1, 1] noise is (1/3) * alpha / (2 - alpha); 3*sigma covers +-1
  const sigma = Math.sqrt((alpha1 / (2 - alpha1)) / 3);
  const scale = sigma > 1e-9 ? maxCents / (3 * sigma) : 0;
  return {
    rng: new Xoshiro128((seed ^ 0x9e3779b9) >>> 0),
    alpha1,
    alpha2,
    scale,
    maxCents: Math.max(0, maxCents),
    y1: 0,
    y2: 0,
  };
}

export function stepMicroDriftCents(st: MicroDriftState): number {
  const white = st.rng.nextFloat() * 2 - 1;
  st.y1 += (white - st.y1) * st.alpha1;
  st.y2 += (st.y1 - st.y2) * st.alpha2;
  return clamp(st.y2 * st.scale, -st.maxCents, st.maxCents);
}

export function stepMicroDriftRatio(st: MicroDriftState): number {
  return exp(stepMicroDriftCents(st) * LN2_OVER_1200);
}
