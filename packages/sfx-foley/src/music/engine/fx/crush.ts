/**
 * Deterministic sample-rate hold + bit-depth quantizer in Float64 (`crush.ts`).
 *
 * v1 params (`bits`, `downsample`/`rateFactor`, `mix`) run the original loop untouched, so legacy
 * renders stay byte-identical. Optional Wave M1 extras, each off unless `> 0`:
 *  - `preFilterHz`: 4th-order Butterworth-cascade LPF on the wet path before the sample-hold
 *  - `postFilterHz`: 4th-order LPF smoothing the held/quantized staircase
 *  - `ditherBits`: TPDF dither of that many LSBs (peak) from a seeded `Xoshiro128` (`ditherSeed`)
 */
import { Xoshiro128, clamp, clamp01, pow, type Effect, type EffectSpec } from '@sakugra/contracts';
import { designButterworth2, stepBiquad, type BiquadCoeffs, type BiquadSection } from '../dsp/lr4.ts';

const U32_INV = 2.3283064365386963e-10;

interface Lp4 {
  readonly c: BiquadCoeffs;
  readonly s1: BiquadSection;
  readonly s2: BiquadSection;
}

function makeLp4(hz: number | undefined, sr: number): Lp4 | null {
  if (hz === undefined || !(hz > 0)) return null;
  const c = designButterworth2('lp', hz, sr);
  return { c, s1: { z1: 0, z2: 0 }, s2: { z1: 0, z2: 0 } };
}

function stepLp4(f: Lp4, x: number): number {
  return stepBiquad(f.s2, f.c, stepBiquad(f.s1, f.c, x));
}

export const crushEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const n = Math.min(l.length, r.length);
    if (n === 0) return;

    const p = spec.params;
    const bits = clamp(p.bits ?? 12, 2, 24);
    const holdLen = Math.max(1, Math.round(p.downsample ?? p.rateFactor ?? 4));
    const mix = clamp01(p.mix ?? 1);
    const levels = pow(2, bits - 1);
    const invLevels = 1 / levels;

    const sr = 48000;
    const preL = makeLp4(p.preFilterHz, sr);
    const preR = makeLp4(p.preFilterHz, sr);
    const postL = makeLp4(p.postFilterHz, sr);
    const postR = makeLp4(p.postFilterHz, sr);
    const ditherAmp = p.ditherBits !== undefined && p.ditherBits > 0 ? clamp(p.ditherBits, 0, 8) : 0;

    let holdL = 0;
    let holdR = 0;
    let counter = 0;

    if (preL === null && postL === null && ditherAmp === 0) {
      // v1 path: byte-identical to the legacy golden pins.
      for (let i = 0; i < n; i++) {
        const inL = l[i];
        const inR = r[i];
        if (counter === 0) {
          holdL = Math.round(clamp(inL, -1, 1) * levels) * invLevels;
          holdR = Math.round(clamp(inR, -1, 1) * levels) * invLevels;
        }
        counter++;
        if (counter >= holdLen) counter = 0;

        l[i] = inL + (holdL - inL) * mix;
        r[i] = inR + (holdR - inR) * mix;
      }
      return;
    }

    const rng = ditherAmp > 0 ? new Xoshiro128(Math.round(p.ditherSeed ?? 0x5a6b) >>> 0) : null;
    for (let i = 0; i < n; i++) {
      const inL = l[i];
      const inR = r[i];
      const srcL = preL !== null ? stepLp4(preL, inL) : inL;
      const srcR = preR !== null ? stepLp4(preR, inR) : inR;
      if (counter === 0) {
        let dL = 0;
        let dR = 0;
        if (rng !== null) {
          dL = (rng.nextU32() * U32_INV - rng.nextU32() * U32_INV) * ditherAmp;
          dR = (rng.nextU32() * U32_INV - rng.nextU32() * U32_INV) * ditherAmp;
        }
        holdL = Math.round(clamp(srcL, -1, 1) * levels + dL) * invLevels;
        holdR = Math.round(clamp(srcR, -1, 1) * levels + dR) * invLevels;
      }
      counter++;
      if (counter >= holdLen) counter = 0;

      const wetL = postL !== null ? stepLp4(postL, holdL) : holdL;
      const wetR = postR !== null ? stepLp4(postR, holdR) : holdR;
      l[i] = inL + (wetL - inL) * mix;
      r[i] = inR + (wetR - inR) * mix;
    }
  },
};
