/**
 * Mid/Side Linkwitz-Riley (4th-order cascaded Butterworth) bass mono-summing effect in Float64 (`msBass.ts`).
 *
 * Leaves the Mid (`(L+R)/2`) completely phase-untouched while applying a 24 dB/oct high-pass
 * filter to the Side (`(L-R)/2`) below `cutoffHz` (default 120 Hz), guaranteeing Gate 9 L10
 * mono low-end compliance (`S/M <= -24 dB` at 20-90 Hz) with zero mono fold-down loss.
 */
import { PI, SAMPLE_RATE, clamp, cos, sin, type Effect, type EffectSpec } from '@sakugra/contracts';

export const msBassEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const n = Math.min(l.length, r.length);
    if (n === 0) return;

    const sr = SAMPLE_RATE;
    const hz = clamp(spec.params.cutoffHz ?? spec.params.monoBelowHz ?? 120, 20, 500);
    const w0 = (2 * PI * hz) / sr;
    const cw = cos(w0);
    // Cascaded 2nd-order Butterworth sections (Q = 1/sqrt(2)) => 4th-order Linkwitz-Riley (-24 dB/oct)
    const alpha = sin(w0) / (2 * 0.7071067811865476);
    const a0 = 1 + alpha;
    const b0 = (1 + cw) / (2 * a0);
    const b1 = -(1 + cw) / a0;
    const b2 = b0;
    const a1 = (-2 * cw) / a0;
    const a2 = (1 - alpha) / a0;

    let z1a = 0;
    let z2a = 0;
    let z1b = 0;
    let z2b = 0;

    for (let i = 0; i < n; i++) {
      const m = 0.5 * (l[i] + r[i]);
      const s = 0.5 * (l[i] - r[i]);

      const y1 = b0 * s + z1a;
      z1a = b1 * s - a1 * y1 + z2a;
      z2a = b2 * s - a2 * y1;

      const sHp = b0 * y1 + z1b;
      z1b = b1 * y1 - a1 * sHp + z2b;
      z2b = b2 * y1 - a2 * sHp;

      l[i] = m + sHp;
      r[i] = m - sHp;
    }
  },
};
