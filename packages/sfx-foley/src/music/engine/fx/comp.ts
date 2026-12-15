/**
 * Feed-forward stereo-linked RMS/peak bus compressor in Float64 (`comp.ts`).
 *
 * Smooth soft-knee gain computer with independent attack/release ballistics and
 * parallel dry/wet mix. Zero closures inside the sample loop.
 */
import { SAMPLE_RATE, clamp, clamp01, exp, log, pow, type Effect, type EffectSpec } from '@sakugra/contracts';

const LN10 = 2.302585092994046;
const LOG10_E = 1 / LN10;
const DB_TO_LN = LN10 / 20;

export const compEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const n = Math.min(l.length, r.length);
    if (n === 0) return;

    const p = spec.params;
    const sr = SAMPLE_RATE;
    const thresholdDb = clamp(p.thresholdDb ?? -18, -60, 0);
    const ratio = Math.max(1, p.ratio ?? 3);
    const attackMs = Math.max(0.2, p.attackMs ?? 10);
    const releaseMs = Math.max(5, p.releaseMs ?? 120);
    const kneeDb = Math.max(0, p.kneeDb ?? 4);
    const makeupLin = pow(10, clamp(p.makeupDb ?? 0, -24, 24) / 20);
    const rmsMix = clamp01(p.rmsMix ?? 0.5);
    const mix = clamp01(p.mix ?? 1);

    const atkCoeff = exp(-1000 / (attackMs * sr));
    const relCoeff = exp(-1000 / (releaseMs * sr));
    const rmsCoeff = 1 - exp(-1000 / (12 * sr));
    const halfKnee = kneeDb * 0.5;
    const slope = 1 - 1 / ratio;

    let envPeak = 0;
    let envRmsSq = 0;

    for (let i = 0; i < n; i++) {
      const xL = l[i];
      const xR = r[i];
      const absL = xL < 0 ? -xL : xL;
      const absR = xR < 0 ? -xR : xR;
      const pk = absL > absR ? absL : absR;

      const sq = 0.5 * (xL * xL + xR * xR);
      envRmsSq += (sq - envRmsSq) * rmsCoeff;
      const rms = Math.sqrt(envRmsSq);

      const det = pk * (1 - rmsMix) + rms * rmsMix;
      const coeff = det > envPeak ? atkCoeff : relCoeff;
      envPeak = det + (envPeak - det) * coeff;

      let grDb = 0;
      if (envPeak > 1e-12) {
        const levelDb = 20 * log(envPeak) * LOG10_E;
        const over = levelDb - thresholdDb;
        if (kneeDb > 0 && over > -halfKnee && over < halfKnee) {
          const u = over + halfKnee;
          grDb = -(slope * u * u) / (2 * kneeDb);
        } else if (over >= halfKnee) {
          grDb = -slope * over;
        }
      }

      const g = exp(grDb * DB_TO_LN) * makeupLin;
      const wL = xL * g;
      const wR = xR * g;
      l[i] = xL + (wL - xL) * mix;
      r[i] = xR + (wR - xR) * mix;
    }
  },
};
