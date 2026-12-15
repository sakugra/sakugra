/**
 * Deterministic Float64 Hadamard Feedback Delay Network (FDN8 / FDN16) reverb (`fdn.ts`).
 *
 * Uses pairwise-coprime prime delay lengths at 48 kHz, an orthogonal Fast Walsh-Hadamard
 * mixing matrix (norm-preserving, strictly contractive), per-line one-pole high-frequency
 * damping, optional pre-delay, stereo width, and a mandatory 200 Hz 2nd-order Butterworth
 * wet high-pass filter (satisfying both Law S2 and Law S4).
 *
 * Completely closure-free hot sample loop using `detMath` only.
 */
import {
  PI,
  SAMPLE_RATE,
  clamp,
  clamp01,
  cos,
  exp,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

/** Pairwise-coprime prime delay line lengths (samples at 48 kHz) for 8-line FDN. */
export const FDN8_DELAY_PRIMES: readonly number[] = [
  557, 733, 941, 1181, 1453, 1747, 2081, 2441,
];

/** Pairwise-coprime prime delay line lengths (samples at 48 kHz) for 16-line FDN. */
export const FDN16_DELAY_PRIMES: readonly number[] = [
  521, 617, 733, 859, 997, 1151, 1307, 1483,
  1667, 1871, 2081, 2309, 2543, 2791, 3049, 3313,
];

const LN_1000 = 6.907755278982137; // ln(1000) for exact -60 dB RT60 decay
const SQRT1_2 = 0.7071067811865476;
const MIN_WET_HPF_HZ = 200;

export interface FdnReverbOptions {
  /** FDN order (`8` or `16`, defaults to `8`). */
  readonly order?: 8 | 16;
  /** Reverb decay time to -60 dB in seconds (default `2.2` for FDN8, `3.4` for FDN16). */
  readonly rt60Sec?: number;
  /** High-frequency damping amount in `[0, 1]` (default `0.35`). */
  readonly damping?: number;
  /** Pre-delay time in milliseconds (default `28` ms). */
  readonly preDelayMs?: number;
  /** Room size multiplier applied to base prime delay lines (default `1.0`). */
  readonly size?: number;
  /** Stereo width in `[0, 1]` (default `1.0`). */
  readonly width?: number;
  /** Wet output level in `[0, 1]` (default `1.0`). */
  readonly wet?: number;
  /** Dry passthrough level in `[0, 1]` (default `0` when `wet >= 0.999`, else `1 - wet * 0.35`). */
  readonly dry?: number;
  /** Wet high-pass cutoff in Hz (enforced `>= 200 Hz` per Law S2/S4). */
  readonly hpfHz?: number;
}

function resolveOptionsFromSpec(order: 8 | 16, spec: EffectSpec): FdnReverbOptions {
  const p = spec.params;
  return {
    order,
    rt60Sec: p.rt60Sec,
    damping: p.damping,
    preDelayMs: p.preDelayMs,
    size: p.size,
    width: p.width,
    wet: p.wet,
    dry: p.dry,
    hpfHz: p.hpfHz,
  };
}

/**
 * Apply deterministic Float64 Hadamard FDN8 or FDN16 reverb in-place on stereo `(l, r)` buffers.
 * Enforces a >= 200 Hz 2nd-order Butterworth HPF on the wet signal.
 */
export function applyFdnReverb(
  l: Float64Array,
  r: Float64Array,
  opts: FdnReverbOptions = {},
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = SAMPLE_RATE;
  const order: 8 | 16 = opts.order === 16 ? 16 : 8;
  const primes = order === 16 ? FDN16_DELAY_PRIMES : FDN8_DELAY_PRIMES;
  const defaultRt60 = order === 16 ? 3.4 : 2.2;
  const rt60Sec = clamp(opts.rt60Sec ?? defaultRt60, 0.15, 12.0);
  const damping = clamp01(opts.damping ?? 0.35);
  const preDelayMs = clamp(opts.preDelayMs ?? 28, 0, 150);
  const size = clamp(opts.size ?? 1.0, 0.35, 2.0);
  const width = clamp01(opts.width ?? 1.0);
  const wet = clamp01(opts.wet ?? 1.0);
  const dry = clamp01(opts.dry ?? (wet >= 0.999 ? 0 : 1 - wet * 0.35));
  const hpfHz = clamp(Math.max(MIN_WET_HPF_HZ, opts.hpfHz ?? MIN_WET_HPF_HZ), MIN_WET_HPF_HZ, 2000);

  const preSamples = Math.max(0, Math.min(sr, Math.round((preDelayMs * sr) / 1000)));
  const preBufL = preSamples > 0 ? new Float64Array(preSamples) : null;
  const preBufR = preSamples > 0 ? new Float64Array(preSamples) : null;
  let preIdx = 0;

  const lengths = new Int32Array(order);
  const offsets = new Int32Array(order);
  const writeIdx = new Int32Array(order);
  const lineGain = new Float64Array(order);
  const lpAlpha = new Float64Array(order);
  const lpState = new Float64Array(order);
  const taps = new Float64Array(order);
  const mixed = new Float64Array(order);

  let totalDelay = 0;
  let maxDelay = 1;
  for (let k = 0; k < order; k++) {
    const d = Math.max(16, Math.round(primes[k] * size));
    lengths[k] = d;
    offsets[k] = totalDelay;
    totalDelay += d;
    if (d > maxDelay) maxDelay = d;
  }

  for (let k = 0; k < order; k++) {
    const d = lengths[k];
    lineGain[k] = clamp(exp((-LN_1000 * d) / (sr * rt60Sec)), 0, 0.9995);
    // Longer lines receive slightly stronger per-visit 1-pole damping for uniform HF decay.
    lpAlpha[k] = clamp(1 - damping * 0.72 * (d / maxDelay), 0.15, 1.0);
  }

  const delayBuf = new Float64Array(totalDelay);
  const hadamardNorm = order === 16 ? 0.25 : 0.3535533905932738; // 1 / sqrt(order)
  const inScale = order === 16 ? 0.3535533905932738 : 0.5; // 1 / sqrt(order / 2)
  const outScale = inScale;

  // 2nd-order Butterworth 200 Hz wet HPF coefficients
  const w0 = (2 * PI * hpfHz) / sr;
  const cw = cos(w0);
  const alphaHp = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alphaHp;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alphaHp) / a0;

  let hpZ1L = 0;
  let hpZ2L = 0;
  let hpZ1R = 0;
  let hpZ2R = 0;

  for (let i = 0; i < n; i++) {
    const dryL = l[i];
    const dryR = r[i];

    let inL = dryL;
    let inR = dryR;
    if (preBufL !== null && preBufR !== null && preSamples > 0) {
      inL = preBufL[preIdx];
      inR = preBufR[preIdx];
      preBufL[preIdx] = dryL;
      preBufR[preIdx] = dryR;
      preIdx++;
      if (preIdx >= preSamples) preIdx = 0;
    }

    let rawOutL = 0;
    let rawOutR = 0;

    // 1. Read delay lines, apply per-line 1-pole HF damping and RT60 decay
    for (let k = 0; k < order; k++) {
      const idx = writeIdx[k];
      const tap = delayBuf[offsets[k] + idx];
      taps[k] = tap;

      const a = lpAlpha[k];
      const damped = a * tap + (1 - a) * lpState[k];
      lpState[k] = damped;
      mixed[k] = damped * lineGain[k];

      const sign = (k & 2) === 0 ? 1 : -1;
      if ((k & 1) === 0) {
        rawOutL += tap * sign;
      } else {
        rawOutR += tap * sign;
      }
    }

    // 2. Orthogonal Fast Walsh-Hadamard Transform across all delay lines
    for (let step = 1; step < order; step <<= 1) {
      const stride = step << 1;
      for (let base = 0; base < order; base += stride) {
        for (let j = 0; j < step; j++) {
          const idxA = base + j;
          const idxB = idxA + step;
          const u = mixed[idxA];
          const v = mixed[idxB];
          mixed[idxA] = u + v;
          mixed[idxB] = u - v;
        }
      }
    }

    // 3. Inject stereo input and write normalized feedback back into delay lines
    for (let k = 0; k < order; k++) {
      const sign = (k & 2) === 0 ? 1 : -1;
      const inj = ((k & 1) === 0 ? inL : inR) * sign * inScale;
      const w = writeIdx[k];
      delayBuf[offsets[k] + w] = mixed[k] * hadamardNorm + inj;
      const nextW = w + 1;
      writeIdx[k] = nextW >= lengths[k] ? 0 : nextW;
    }

    const scaledL = rawOutL * outScale;
    const scaledR = rawOutR * outScale;
    const mid = 0.5 * (scaledL + scaledR);
    const side = 0.5 * (scaledL - scaledR) * width;
    const widthL = mid + side;
    const widthR = mid - side;

    // 4. Mandatory 200 Hz wet HPF (Law S2 + S4)
    const wetL = b0 * widthL + hpZ1L;
    hpZ1L = b1 * widthL - a1 * wetL + hpZ2L;
    hpZ2L = b2 * widthL - a2 * wetL;

    const wetR = b0 * widthR + hpZ1R;
    hpZ1R = b1 * widthR - a1 * wetR + hpZ2R;
    hpZ2R = b2 * widthR - a2 * wetR;

    l[i] = dryL * dry + wetL * wet;
    r[i] = dryR * dry + wetR * wet;
  }
}

export const fdn8Effect: Effect = {
  tailSamples: SAMPLE_RATE * 3,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    applyFdnReverb(l, r, resolveOptionsFromSpec(8, spec));
  },
};

export const fdn16Effect: Effect = {
  tailSamples: SAMPLE_RATE * 4,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    applyFdnReverb(l, r, resolveOptionsFromSpec(16, spec));
  },
};
