/**
 * Effect adapter for the first-order ADAA sine wavefolder (`wavefolderFx.ts`).
 */
import { clamp, type Effect, type EffectSpec } from '@sakugra/contracts';
import { applyWavefoldInPlace } from '../dsp/wavefolder.ts';

export const wavefolderEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    const folds = clamp(p.folds ?? 1.5, 0, 8);
    const bias = clamp(p.bias ?? 0, -1, 1);
    const mix = clamp(p.mix ?? 1, 0, 1);
    const drive = clamp(p.drive ?? 1, 0.1, 4);
    const n = Math.min(l.length, r.length);
    if (drive !== 1) {
      for (let i = 0; i < n; i++) {
        l[i] *= drive;
        r[i] *= drive;
      }
    }
    applyWavefoldInPlace(l, folds, bias, mix);
    applyWavefoldInPlace(r, folds, bias, mix);
  },
};
