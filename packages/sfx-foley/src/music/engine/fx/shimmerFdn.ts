/**
 * Deterministic Float64 Hadamard FDN8 Shimmer Reverb (`shimmerFdn.ts`).
 *
 * Combines an 8-line pairwise-coprime Hadamard FDN with a deterministic dual-head
 * Hann-windowed pitch shifter (`+12` octave or `+7` fifth) inside the feedback loop,
 * per-line 1-pole HF damping, stereo width, and a mandatory >= 200 Hz 2nd-order
 * Butterworth wet HPF (Law S2 + S4).
 *
 * Pure Float64 `detMath` only, closure-free hot loop, zero allocations per sample.
 */
import {
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  clamp01,
  cos,
  exp,
  pow,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';
import { FDN8_DELAY_PRIMES } from './fdn.ts';

export const SHIMMER_FDN_KIND = 'shimmer_fdn' as const;

const FDN_ORDER = 8;
const LN_1000 = 6.907755278982137; // ln(1000) for exact -60 dB RT60 decay
const HADAMARD_NORM = 0.3535533905932738; // 1 / sqrt(8)
const IN_SCALE = 0.5; // 1 / sqrt(4)
const OUT_SCALE = 0.5;
const MIN_WET_HPF_HZ = 200;
const MAX_SHIMMER_MIX = 0.65;

export interface ShimmerFdnOptions {
  /** Reverb decay time to -60 dB in seconds (default `3.2`). */
  readonly rt60Sec?: number;
  /** High-frequency damping amount in `[0, 1]` (default `0.35`). */
  readonly damping?: number;
  /** Pre-delay time in milliseconds (default `24` ms). */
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
  /** Shimmer pitch-shifter feedback mix in `[0, 0.65]` (default `0.38`). */
  readonly shimmerMix?: number;
  /** Shimmer pitch shift in semitones (e.g. `12` octave or `7` fifth; default `12`). */
  readonly shimmerSemitones?: number;
  /** Hann pitch-shifter grain window duration in ms (default `48` ms). */
  readonly grainMs?: number;
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
}

/** Read linearly interpolated sample from a power-of-two ring buffer. */
function readLinearRing(
  buf: Float64Array,
  mask: number,
  writeIdx: number,
  delaySamples: number,
): number {
  const pos = writeIdx - delaySamples;
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  const s0 = buf[i0 & mask];
  const s1 = buf[(i0 + 1) & mask];
  return s0 + (s1 - s0) * frac;
}

/**
 * Apply deterministic Float64 Hadamard FDN8 shimmer reverb in-place on stereo `(l, r)` buffers.
 * Enforces a >= 200 Hz 2nd-order Butterworth HPF on the wet output.
 */
export function applyShimmerFdn(
  l: Float64Array,
  r: Float64Array,
  opts: ShimmerFdnOptions = {},
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = opts.sampleRate ?? SAMPLE_RATE;
  const rt60Sec = clamp(opts.rt60Sec ?? 3.2, 0.2, 14.0);
  const damping = clamp01(opts.damping ?? 0.35);
  const preDelayMs = clamp(opts.preDelayMs ?? 24, 0, 150);
  const size = clamp(opts.size ?? 1.0, 0.35, 2.0);
  const width = clamp01(opts.width ?? 1.0);
  const wet = clamp01(opts.wet ?? 1.0);
  const dry = clamp01(opts.dry ?? (wet >= 0.999 ? 0 : 1 - wet * 0.35));
  const hpfHz = clamp(Math.max(MIN_WET_HPF_HZ, opts.hpfHz ?? MIN_WET_HPF_HZ), MIN_WET_HPF_HZ, 2000);
  const shimmerMix = clamp(opts.shimmerMix ?? 0.38, 0, MAX_SHIMMER_MIX);
  const shimmerSemitones = clamp(opts.shimmerSemitones ?? 12, -12, 24);
  const grainMs = clamp(opts.grainMs ?? 48, 15, 120);

  const preSamples = Math.max(0, Math.min(sr, Math.round((preDelayMs * sr) / 1000)));
  const preBufL = preSamples > 0 ? new Float64Array(preSamples) : null;
  const preBufR = preSamples > 0 ? new Float64Array(preSamples) : null;
  let preIdx = 0;

  const lengths = new Int32Array(FDN_ORDER);
  const offsets = new Int32Array(FDN_ORDER);
  const writeIdx = new Int32Array(FDN_ORDER);
  const lineGain = new Float64Array(FDN_ORDER);
  const lpAlpha = new Float64Array(FDN_ORDER);
  const lpState = new Float64Array(FDN_ORDER);
  const mixed = new Float64Array(FDN_ORDER);
  const fbVec = new Float64Array(FDN_ORDER);

  let totalDelay = 0;
  let maxDelay = 1;
  for (let k = 0; k < FDN_ORDER; k++) {
    const d = Math.max(16, Math.round(FDN8_DELAY_PRIMES[k] * size));
    lengths[k] = d;
    offsets[k] = totalDelay;
    totalDelay += d;
    if (d > maxDelay) maxDelay = d;
  }

  for (let k = 0; k < FDN_ORDER; k++) {
    const d = lengths[k];
    lineGain[k] = clamp(exp((-LN_1000 * d) / (sr * rt60Sec)), 0, 0.9995);
    lpAlpha[k] = clamp(1 - damping * 0.72 * (d / maxDelay), 0.15, 1.0);
  }

  const delayBuf = new Float64Array(totalDelay);

  // Dual-head Hann-windowed pitch-shifter ring buffers inside the FDN feedback loop
  const winSamples = Math.max(64, Math.round((grainMs * sr) / 1000));
  let shimBufLen = 256;
  while (shimBufLen < winSamples + 16) {
    shimBufLen <<= 1;
  }
  const shimMask = shimBufLen - 1;
  const shimBufL = new Float64Array(shimBufLen);
  const shimBufR = new Float64Array(shimBufLen);
  const pitchRatio = pow(2, shimmerSemitones / 12);
  const shimPhaseInc = (pitchRatio - 1) / winSamples;
  const shimHpCoeff = exp((-TAU * hpfHz) / sr);
  let shimHpInL = 0;
  let shimHpOutL = 0;
  let shimHpInR = 0;
  let shimHpOutR = 0;
  let shimPhase = 0;
  let shimWriteIdx = 0;

  // Mandatory >= 200 Hz 2nd-order Butterworth wet HPF (Law S2 + S4)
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

  const dryFbScale = 1 - shimmerMix;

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
    for (let k = 0; k < FDN_ORDER; k++) {
      const idx = writeIdx[k];
      const tap = delayBuf[offsets[k] + idx];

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

    // 2. Orthogonal Fast Walsh-Hadamard Transform across all 8 lines
    for (let step = 1; step < FDN_ORDER; step <<= 1) {
      const stride = step << 1;
      for (let base = 0; base < FDN_ORDER; base += stride) {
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

    // 3. Extract orthogonal stereo feedback and run dual-head Hann pitch shifter
    let fbRawL = 0;
    let fbRawR = 0;
    for (let k = 0; k < FDN_ORDER; k++) {
      const fbVal = mixed[k] * HADAMARD_NORM;
      fbVec[k] = fbVal;
      const sign = (k & 2) === 0 ? 1 : -1;
      if ((k & 1) === 0) {
        fbRawL += fbVal * sign;
      } else {
        fbRawR += fbVal * sign;
      }
    }
    const fbL = fbRawL * IN_SCALE;
    const fbR = fbRawR * IN_SCALE;

    const hpFbL = shimHpCoeff * (shimHpOutL + fbL - shimHpInL);
    shimHpInL = fbL;
    shimHpOutL = hpFbL;

    const hpFbR = shimHpCoeff * (shimHpOutR + fbR - shimHpInR);
    shimHpInR = fbR;
    shimHpOutR = hpFbR;

    shimBufL[shimWriteIdx & shimMask] = hpFbL;
    shimBufR[shimWriteIdx & shimMask] = hpFbR;

    let shL = 0;
    let shR = 0;
    if (shimmerMix > 0) {
      const p0 = shimPhase;
      const p1 = p0 >= 0.5 ? p0 - 0.5 : p0 + 0.5;
      const hann0 = 0.5 * (1 - cos(TAU * p0));
      const hann1 = 0.5 * (1 - cos(TAU * p1));
      const tau0 = (1 - p0) * winSamples + 2;
      const tau1 = (1 - p1) * winSamples + 2;

      shL =
        hann0 * readLinearRing(shimBufL, shimMask, shimWriteIdx, tau0) +
        hann1 * readLinearRing(shimBufL, shimMask, shimWriteIdx, tau1);
      shR =
        hann0 * readLinearRing(shimBufR, shimMask, shimWriteIdx, tau0) +
        hann1 * readLinearRing(shimBufR, shimMask, shimWriteIdx, tau1);
    }

    shimPhase += shimPhaseInc;
    if (shimPhase >= 1) shimPhase -= 1;
    else if (shimPhase < 0) shimPhase += 1;
    shimWriteIdx++;

    // 4. Re-inject blended dry/shimmer feedback + stereo input into delay lines
    for (let k = 0; k < FDN_ORDER; k++) {
      const sign = (k & 2) === 0 ? 1 : -1;
      const isEven = (k & 1) === 0;
      const inj = (isEven ? inL : inR) * sign * IN_SCALE;
      const shimInj = (isEven ? shL : shR) * sign * IN_SCALE;
      const w = writeIdx[k];
      delayBuf[offsets[k] + w] = dryFbScale * fbVec[k] + shimmerMix * shimInj + inj;
      const nextW = w + 1;
      writeIdx[k] = nextW >= lengths[k] ? 0 : nextW;
    }

    const scaledL = rawOutL * OUT_SCALE;
    const scaledR = rawOutR * OUT_SCALE;
    const mid = 0.5 * (scaledL + scaledR);
    const side = 0.5 * (scaledL - scaledR) * width;
    const widthL = mid + side;
    const widthR = mid - side;

    // 5. Mandatory >= 200 Hz wet HPF (Law S2 + S4)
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

export const shimmerFdnEffect: Effect & { readonly kind: typeof SHIMMER_FDN_KIND } = {
  kind: SHIMMER_FDN_KIND,
  tailSamples: SAMPLE_RATE * 4,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyShimmerFdn(l, r, {
      rt60Sec: p.rt60Sec,
      damping: p.damping,
      preDelayMs: p.preDelayMs,
      size: p.size,
      width: p.width,
      wet: p.wet,
      dry: p.dry,
      hpfHz: p.hpfHz,
      shimmerMix: p.shimmerMix,
      shimmerSemitones: p.shimmerSemitones,
      grainMs: p.grainMs,
    });
  },
};
