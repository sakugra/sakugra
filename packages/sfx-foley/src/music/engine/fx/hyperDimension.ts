/**
 * Deterministic Hyper-Dimension Stereo Ensemble & Micro-Delay Widener (`hyperDimension.ts`).
 *
 * Combines:
 *  1. Hyper chorus: 4 quadrature-phased modulated fractional micro-delays injected strictly
 *     into the high-passed Side channel (`sideHpfHz`, default `160 Hz`) so sub bass below
 *     90 Hz remains strictly mono (Sound Law L10 compliant).
 *  2. Dimension expander: 4-tap decorrelated Haas/all-pass micro-diffuser (`sizeMs`, `dimMix`)
 *     for lush stereo air width without comb-filtering the mono sum.
 *
 * Pure Float64 `detMath` only; mirrors `faust/hyper_dimension.dsp`.
 */
import {
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  clamp01,
  cos,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

export interface HyperDimensionParams {
  /** Hyper chorus wet mix `[0..1]` (default `0.35`). */
  readonly hyperMix?: number;
  /** Hyper LFO rate in Hz (default `0.55`). */
  readonly rateHz?: number;
  /** Hyper modulation depth in milliseconds (default `2.8`). */
  readonly depthMs?: number;
  /** Dimension micro-delay expander mix `[0..1]` (default `0.25`). */
  readonly dimMix?: number;
  /** Dimension base delay size in milliseconds (default `7.5`). */
  readonly sizeMs?: number;
  /** High-pass cutoff on wet Side channel in Hz to keep sub strictly mono (default `160`). */
  readonly sideHpfHz?: number;
}

/** Read fractional delay line with linear interpolation (closure-free helper). */
function readFrac(buf: Float64Array, mask: number, writeIdx: number, delaySamples: number): number {
  const pos = writeIdx - delaySamples;
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  const s0 = buf[i0 & mask];
  const s1 = buf[(i0 + 1) & mask];
  return s0 + (s1 - s0) * frac;
}

/** Apply Hyper-Dimension stereo widening in place on stereo Float64 buffers. */
export function applyHyperDimensionInPlace(
  l: Float64Array,
  r: Float64Array,
  params: HyperDimensionParams = {},
  sr = SAMPLE_RATE,
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const hyperMix = clamp01(params.hyperMix ?? 0.35);
  const dimMix = clamp01(params.dimMix ?? 0.25);
  if (hyperMix <= 1e-6 && dimMix <= 1e-6) return;

  const rateHz = clamp(params.rateHz ?? 0.55, 0.05, 8.0);
  const depthSamples = clamp(params.depthMs ?? 2.8, 0.1, 12.0) * 0.001 * sr;
  const sizeSamples = clamp(params.sizeMs ?? 7.5, 1.5, 28.0) * 0.001 * sr;
  const sideHpfHz = clamp(params.sideHpfHz ?? 160, 80, 600);

  // Power-of-two ring buffer >= 60 ms at 48 kHz (4096 samples = 85.3 ms)
  const bufSize = 4096;
  const mask = bufSize - 1;
  const ringMid = new Float64Array(bufSize);

  // 2nd-order Butterworth HPF on injected Side channel so sub stays strictly mono
  const w0 = (2 * PI * sideHpfHz) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;
  let hpZ1 = 0;
  let hpZ2 = 0;

  const baseDelay0 = 0.006 * sr;
  const baseDelay1 = 0.0095 * sr;
  const baseDelay2 = 0.013 * sr;
  const baseDelay3 = 0.0165 * sr;

  const dimTap0 = sizeSamples * 0.67;
  const dimTap1 = sizeSamples * 1.0;
  const dimTap2 = sizeSamples * 1.41;
  const dimTap3 = sizeSamples * 1.89;

  const phInc0 = (TAU * rateHz) / sr;
  const phInc1 = (TAU * rateHz * 1.13) / sr;
  const phInc2 = (TAU * rateHz * 0.89) / sr;
  const phInc3 = (TAU * rateHz * 1.27) / sr;

  let ph0 = 0.0;
  let ph1 = PI * 0.5;
  let ph2 = PI;
  let ph3 = PI * 1.5;

  for (let i = 0; i < n; i++) {
    const xL = l[i];
    const xR = r[i];
    const mid = 0.5 * (xL + xR);
    ringMid[i & mask] = mid;

    // 4-voice quadrature Hyper chorus differential side signal
    let sideInject = 0;
    if (hyperMix > 1e-6) {
      const c0 = readFrac(ringMid, mask, i, baseDelay0 + depthSamples * (0.5 + 0.5 * sin(ph0)));
      const c1 = readFrac(ringMid, mask, i, baseDelay1 + depthSamples * (0.5 + 0.5 * sin(ph1)));
      const c2 = readFrac(ringMid, mask, i, baseDelay2 + depthSamples * (0.5 + 0.5 * sin(ph2)));
      const c3 = readFrac(ringMid, mask, i, baseDelay3 + depthSamples * (0.5 + 0.5 * sin(ph3)));
      sideInject += hyperMix * 0.35 * ((c0 - c1) + (c2 - c3));

      ph0 += phInc0;
      if (ph0 >= TAU) ph0 -= TAU;
      ph1 += phInc1;
      if (ph1 >= TAU) ph1 -= TAU;
      ph2 += phInc2;
      if (ph2 >= TAU) ph2 -= TAU;
      ph3 += phInc3;
      if (ph3 >= TAU) ph3 -= TAU;
    }

    // 4-tap decorrelated Dimension micro-diffuser injected into Side
    if (dimMix > 1e-6) {
      const d0 = readFrac(ringMid, mask, i, dimTap0);
      const d1 = readFrac(ringMid, mask, i, dimTap1);
      const d2 = readFrac(ringMid, mask, i, dimTap2);
      const d3 = readFrac(ringMid, mask, i, dimTap3);
      sideInject += dimMix * 0.28 * (d0 - d1 + d2 - d3);
    }

    // High-pass the injected Side signal to keep sub (< 90 Hz) strictly untouched/mono
    const hpOut = b0 * sideInject + hpZ1;
    hpZ1 = b1 * sideInject - a1 * hpOut + hpZ2;
    hpZ2 = b2 * sideInject - a2 * hpOut;

    l[i] = xL + hpOut;
    r[i] = xR - hpOut;
  }
}

export const hyperDimensionEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyHyperDimensionInPlace(l, r, {
      hyperMix: p.hyperMix,
      rateHz: p.rateHz,
      depthMs: p.depthMs,
      dimMix: p.dimMix,
      sizeMs: p.sizeMs,
      sideHpfHz: p.sideHpfHz,
    });
  },
};
