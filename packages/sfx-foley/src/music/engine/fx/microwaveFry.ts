/**
 * Deterministic Split-Band Microwave Fry Distortion & Exciter (`microwaveFry.ts`).
 *
 * Splits cleanly at `crossoverHz` (enforced `>= 240 Hz`) via a 4th-order Linkwitz-Riley
 * crossover plus secondary sub-band rejection so mono sub energy (`< 240 Hz`) remains
 * completely clean and untouched. Above the crossover, drives an envelope-tracked
 * speaker-cone bandpass LadderZDF stage, subtle analog static, asymmetric
 * `tanh(pre) + 0.14 * sin(clamp(pre, -6, 6))` waveshaper, sample-and-hold bit-depth
 * quantizer, `6.8 kHz` sparkling glossy air exciter, and smooth `18.5 kHz` LP output.
 *
 * Pure Float64 `detMath` + `Xoshiro128` only. Closure-free hot sample loop.
 */
import {
  SAMPLE_RATE,
  Xoshiro128,
  clamp,
  clamp01,
  exp,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';
import { createLadderZdfState, stepLadderZdf } from '../dsp/ladderZdf.ts';
import { createLr4SplitState, designButterworth2, stepBiquad, stepLr4Split } from '../dsp/lr4.ts';
import { detTanh } from './adaa.ts';

export const MICROWAVE_FRY_KIND = 'microwave_fry' as const;

export interface MicrowaveFryParams {
  /** Split-band crossover frequency in Hz (enforced `>= 240 Hz`, default `240`). */
  readonly crossoverHz?: number;
  /** Pre-shaper drive gain (default `6.4`). */
  readonly drive?: number;
  /** Base speaker-cone bandpass LadderZDF frequency in Hz (default `1550`). */
  readonly spkFreqHz?: number;
  /** Envelope-tracked sweep range added to `spkFreqHz` in Hz (default `900`). */
  readonly spkEnvHz?: number;
  /** Speaker-cone LadderZDF resonance in `[0, 0.85]` (default `0.32`). */
  readonly spkRes?: number;
  /** Speaker-cone bandpass mix injected before waveshaper (default `0.65`). */
  readonly spkGain?: number;
  /** Envelope-scaled analog static noise level (default `0.18`). */
  readonly noiseMix?: number;
  /** Sample-and-hold decimation length in samples (`>= 1`, default `2`). */
  readonly holdSamples?: number;
  /** Bit-depth quantizer discrete amplitude levels per half-scale (`>= 4`, default `48`). */
  readonly bitLevels?: number;
  /** Smooth output low-pass cutoff in Hz (default `18500`). */
  readonly lpfHz?: number;
  /** Sparkling `6.8 kHz` glossy air exciter gain (default `0.35`). */
  readonly airExciterGain?: number;
  /** Air exciter high-pass corner in Hz (default `6800`). */
  readonly airExciterHz?: number;
  /** Output trim multiplier on the wet high band (default `0.72`). */
  readonly outGain?: number;
  /** Wet/dry blend in `[0, 1]` (default `1.0`). */
  readonly mix?: number;
}

/**
 * Apply deterministic split-band microwave fry FX in-place on stereo `(l, r)`.
 */
export function applyMicrowaveFryInPlace(
  l: Float64Array,
  r: Float64Array,
  sr: number = SAMPLE_RATE,
  params: Readonly<MicrowaveFryParams> = {},
  seed = 0x4d494352,
): void {
  const n = Math.min(l.length, r.length);
  if (n <= 0) return;

  const mix = clamp01(params.mix ?? 1.0);
  if (mix <= 0) return;

  const sampleRate = (sr > 0 ? sr : SAMPLE_RATE) as typeof SAMPLE_RATE;
  const xoverHz = clamp(Math.max(240, params.crossoverHz ?? 240), 240, sampleRate * 0.28);
  const drive = clamp(params.drive ?? 6.4, 0.5, 24.0);
  const spkFreqHz = clamp(params.spkFreqHz ?? 1550, 260, sampleRate * 0.35);
  const spkEnvHz = clamp(params.spkEnvHz ?? 900, 0, 5000);
  const spkRes = clamp(params.spkRes ?? 0.32, 0, 0.85);
  const spkGain = clamp(params.spkGain ?? 0.65, 0, 2.0);
  const noiseMix = clamp(params.noiseMix ?? 0.18, 0, 0.85);
  const holdSamples = Math.max(1, Math.round(clamp(params.holdSamples ?? 2, 1, 32)));
  const bitLevels = params.bitLevels !== undefined && params.bitLevels <= 0
    ? 0
    : Math.round(clamp(params.bitLevels ?? 48, 4, 4096));
  const invBitLevels = bitLevels > 0 ? 1.0 / bitLevels : 0;
  const lpfHz = clamp(params.lpfHz ?? 18500, 2200, sampleRate * 0.45);
  const airGain = clamp(params.airExciterGain ?? 0.35, 0, 1.5);
  const airHz = clamp(params.airExciterHz ?? 6800, 3200, sampleRate * 0.42);
  const outGain = clamp(params.outGain ?? 0.72, 0.05, 2.0);

  const splitL = createLr4SplitState(xoverHz, sampleRate);
  const splitR = createLr4SplitState(xoverHz, sampleRate);
  // Extra 2nd-order sub-guard HPF at 0.75 * xoverHz keeps 60 Hz sub < -67 dB out of nonlinear stages
  const subGuardC = designButterworth2('hp', xoverHz * 0.75, sampleRate);
  const sgL = { z1: 0, z2: 0 };
  const sgR = { z1: 0, z2: 0 };

  const spkL = createLadderZdfState();
  const spkR = createLadderZdfState();

  const airHpC = designButterworth2('hp', airHz, sampleRate);
  const airL = { z1: 0, z2: 0 };
  const airR = { z1: 0, z2: 0 };

  const outLpC = designButterworth2('lp', lpfHz, sampleRate);
  const lpL = { z1: 0, z2: 0 };
  const lpR = { z1: 0, z2: 0 };

  const dcC = designButterworth2('hp', 28, sampleRate);
  const dcL = { z1: 0, z2: 0 };
  const dcR = { z1: 0, z2: 0 };

  const envAtk = 1.0 - exp(-1.0 / Math.max(1, 0.002 * sampleRate));
  const envRel = 1.0 - exp(-1.0 / Math.max(1, 0.055 * sampleRate));
  const rng = new Xoshiro128(((seed >>> 0) ^ 0x9e3779b9) >>> 0);

  let env = 0;
  let holdL = 0;
  let holdR = 0;
  let holdCounter = 0;
  const dryScale = 1.0 - mix;

  for (let i = 0; i < n; i++) {
    const inL = l[i];
    const inR = r[i];

    stepLr4Split(splitL, inL);
    stepLr4Split(splitR, inR);

    // Clean, untouched mono sub below crossover
    const subMono = 0.5 * (splitL.low + splitR.low);
    const hiAlignedL = splitL.high;
    const hiAlignedR = splitR.high;

    const xL = stepBiquad(sgL, subGuardC, hiAlignedL);
    const xR = stepBiquad(sgR, subGuardC, hiAlignedR);

    const absX = 0.5 * (Math.abs(xL) + Math.abs(xR));
    env += (absX - env) * (absX > env ? envAtk : envRel);

    const dynFreq = clamp(spkFreqHz + spkEnvHz * clamp01(env * 2.6), 250, sampleRate * 0.4);
    const bpL = stepLadderZdf(spkL, xL, dynFreq, spkRes, 0.35, sampleRate, 'bp12', false);
    const bpR = stepLadderZdf(spkR, xR, dynFreq, spkRes, 0.35, sampleRate, 'bp12', false);

    const nzL = (rng.nextFloat() * 2.0 - 1.0) * env * noiseMix;
    const nzR = (rng.nextFloat() * 2.0 - 1.0) * env * noiseMix;

    const preL = (xL + bpL * spkGain + nzL) * drive;
    const preR = (xR + bpR * spkGain + nzR) * drive;

    // Asymmetric waveshaper: bias tracks envelope so exact zero stays zero
    const bias = 0.08 * clamp01(env * 4.0);
    const biasTanh = detTanh(bias);
    const shL = detTanh(preL + bias) - biasTanh + 0.14 * sin(clamp(preL, -6.0, 6.0));
    const shR = detTanh(preR + bias) - biasTanh + 0.14 * sin(clamp(preR, -6.0, 6.0));

    // Sample-and-hold bit-depth quantizer
    if (holdCounter === 0) {
      if (bitLevels > 0) {
        holdL = Math.round(clamp(shL, -1.25, 1.25) * bitLevels) * invBitLevels;
        holdR = Math.round(clamp(shR, -1.25, 1.25) * bitLevels) * invBitLevels;
      } else {
        holdL = shL;
        holdR = shR;
      }
    }
    holdCounter++;
    if (holdCounter >= holdSamples) holdCounter = 0;

    // Sparkling 6.8 kHz glossy air exciter
    let excL = holdL;
    let excR = holdR;
    if (airGain > 0) {
      const airBandL = stepBiquad(airL, airHpC, holdL);
      const airBandR = stepBiquad(airR, airHpC, holdR);
      excL += detTanh(airBandL * 1.65) * airGain;
      excR += detTanh(airBandR * 1.65) * airGain;
    }

    // Smooth 18.5 kHz LP output + DC guard
    const wetL = stepBiquad(dcL, dcC, stepBiquad(lpL, outLpC, excL)) * outGain;
    const wetR = stepBiquad(dcR, dcC, stepBiquad(lpR, outLpC, excR)) * outGain;

    // Sub stays pure mono & untouched; dry/wet blend above crossover is phase-aligned
    l[i] = subMono + hiAlignedL * dryScale + wetL * mix;
    r[i] = subMono + hiAlignedR * dryScale + wetR * mix;
  }
}

export const microwaveFryEffect: Effect & {
  readonly kind: typeof MICROWAVE_FRY_KIND;
  readonly id: typeof MICROWAVE_FRY_KIND;
} = {
  kind: MICROWAVE_FRY_KIND,
  id: MICROWAVE_FRY_KIND,
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyMicrowaveFryInPlace(
      l,
      r,
      SAMPLE_RATE,
      {
        crossoverHz: p.crossoverHz,
        drive: p.drive,
        spkFreqHz: p.spkFreqHz,
        spkEnvHz: p.spkEnvHz,
        spkRes: p.spkRes,
        spkGain: p.spkGain,
        noiseMix: p.noiseMix,
        holdSamples: p.holdSamples,
        bitLevels: p.bitLevels,
        lpfHz: p.lpfHz,
        airExciterGain: p.airExciterGain,
        airExciterHz: p.airExciterHz,
        outGain: p.outGain,
        mix: p.mix,
      },
      p.seed ?? 0x4d494352,
    );
  },
};
