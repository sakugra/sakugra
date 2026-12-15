/**
 * Deterministic Float64 tape-stop deceleration effect (`tapeStop.ts`).
 *
 * Uses integrated read-pointer phase deceleration (`rate(u) = minRate + (1 - minRate) * (1 - u)^curvePower`)
 * with 4-point Catmull-Rom cubic Hermite interpolation. Built strictly on `detMath` and exact
 * IEEE-754 arithmetic (zero engine transcendentals or `**`).
 */
import {
  PI,
  SAMPLE_RATE,
  clamp,
  clamp01,
  cos,
  pow,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

export interface TapeStopOptions {
  /** Sample index where deceleration begins. */
  readonly startSample: number;
  /** Length of the deceleration sweep in samples (> 0). */
  readonly durationSamples: number;
  /** Deceleration curve exponent in `[0.25, 8]` (default `2.0`). */
  readonly curvePower?: number;
  /** Minimum playback rate floor at the end of the stop in `[0, 0.5]` (default `0`). */
  readonly minRate?: number;
  /** Tail cosine fade-out fraction at the end of the stop in `[0, 0.5]` (default `0.08`). */
  readonly stopFadeFrac?: number;
  /** Dry/wet mix in `[0, 1]` (default `1`). */
  readonly mix?: number;
  /** When true, zero samples after `startSample + durationSamples` (default `false`). */
  readonly silenceAfterStop?: boolean;
}

/** 4-point Catmull-Rom cubic Hermite interpolation on `buf` at fractional index `pos`. */
function cubicHermiteSample(buf: Float64Array, pos: number): number {
  const len = buf.length;
  if (len === 0) return 0;
  const i1 = Math.floor(pos);
  const t = pos - i1;
  const i0 = i1 - 1 < 0 ? 0 : i1 - 1 >= len ? len - 1 : i1 - 1;
  const i1c = i1 < 0 ? 0 : i1 >= len ? len - 1 : i1;
  const i2 = i1 + 1 < 0 ? 0 : i1 + 1 >= len ? len - 1 : i1 + 1;
  const i3 = i1 + 2 < 0 ? 0 : i1 + 2 >= len ? len - 1 : i1 + 2;

  const y0 = buf[i0];
  const y1 = buf[i1c];
  const y2 = buf[i2];
  const y3 = buf[i3];

  const c0 = y1;
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * t + c2) * t + c1) * t + c0;
}

/**
 * Apply a deterministic tape-stop deceleration in-place across `[startSample, startSample + durationSamples)`.
 */
export function applyTapeStop(
  l: Float64Array,
  r: Float64Array,
  opts: TapeStopOptions,
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const start = clamp(Math.round(opts.startSample), 0, n);
  const dur = Math.round(opts.durationSamples);
  if (dur <= 0 || start >= n) return;

  const end = Math.min(n, start + dur);
  const activeLen = end - start;
  if (activeLen <= 0) return;

  const curvePower = clamp(opts.curvePower ?? 2.0, 0.25, 8.0);
  const minRate = clamp(opts.minRate ?? 0, 0, 0.5);
  const stopFadeFrac = clamp(opts.stopFadeFrac ?? 0.08, 0, 0.5);
  const mix = clamp01(opts.mix ?? 1);
  if (mix <= 0) return;

  const srcStart = Math.max(0, start - 2);
  const srcEnd = Math.min(n, end + 3);
  const srcLen = srcEnd - srcStart;
  const srcL = new Float64Array(srcLen);
  const srcR = new Float64Array(srcLen);
  for (let i = 0; i < srcLen; i++) {
    srcL[i] = l[srcStart + i];
    srcR[i] = r[srcStart + i];
  }

  let readPos = start - srcStart;
  const invDur = 1 / dur;
  const fadeStartU = 1 - stopFadeFrac;

  for (let k = 0; k < activeLen; k++) {
    const i = start + k;
    const u = k * invDur;
    const oneMinusU = clamp01(1 - u);
    const rate = minRate + (1 - minRate) * pow(oneMinusU, curvePower);

    let wetL = cubicHermiteSample(srcL, readPos);
    let wetR = cubicHermiteSample(srcR, readPos);

    if (stopFadeFrac > 0 && u > fadeStartU) {
      const fu = clamp01((u - fadeStartU) / stopFadeFrac);
      const fade = 0.5 * (1 + cos(PI * fu));
      wetL *= fade;
      wetR *= fade;
    }

    l[i] = l[i] + (wetL - l[i]) * mix;
    r[i] = r[i] + (wetR - r[i]) * mix;
    readPos += rate;
  }

  if (opts.silenceAfterStop) {
    const dryKeep = 1 - mix;
    for (let i = end; i < n; i++) {
      l[i] *= dryKeep;
      r[i] *= dryKeep;
    }
  }
}

export const tapeStopEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    const startSample = p.startSample ?? 0;
    const durationSamples =
      p.durationSamples ?? Math.round(((p.durationMs ?? 300) * SAMPLE_RATE) / 1000);
    applyTapeStop(l, r, {
      startSample,
      durationSamples,
      curvePower: p.curvePower ?? 2.0,
      minRate: p.minRate ?? 0,
      stopFadeFrac: p.stopFadeFrac ?? 0.08,
      mix: p.mix ?? 1,
      silenceAfterStop: (p.silenceAfterStop ?? 0) >= 0.5,
    });
  },
};
