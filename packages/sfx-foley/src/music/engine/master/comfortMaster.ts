/**
 * Comfort Master Chain v3 (`comfortMaster.ts`).
 *
 * Pure deterministic Float64 DSP using `detMath` only (zero engine transcendentals,
 * zero `**`, zero `Math.random`, zero `Date`/`Intl`/`localeCompare`).
 *
 * Implements Musicality Overhaul Plan §2.2–§2.4:
 *  1. Single-pass raw measurement (`I_raw`, `STmax_raw`, `Mmax_raw`, `truePeak_raw`)
 *  2. One static loudness gain:
 *       `gainDb = min(I_nominal - I_raw, ST_cap - STmax_raw, M_cap - Mmax_raw, ceiling + 4.0 - truePeak_raw)`
 *     clamped to `[-40, 24]` dB (replaces the upward-pushing secant loop)
 *  3. Stereo-linked RMS glue compressor (100 Hz Butterworth side-chain HPF, zero makeup)
 *  4. First-order ADAA asymmetric tape-warmth saturator + 20 Hz DC block + 11 kHz high shelf
 *  5. Existing `masterChainV2(..., { staticGainDb: 0 })` true-peak limiter, hashing & WAV encoding
 *  6. Downward-only ratchet: if `maxGrDb > targets.limiterMaxGrDb`, lowers `gainDb` by
 *     `(maxGrDb - targets.limiterMaxGrDb) + 0.25` dB and re-runs ONCE. Gain NEVER goes up.
 */
import {
  SAMPLE_RATE,
  clamp,
  pow,
  type SonicComfortTargets,
} from '@sakugra/contracts';
import {
  masterChainV2,
  measureLoudnessV2,
  measureTruePeakDbtpV2,
  type MasterChainV2Result,
  type MasterProfile,
  type StereoBuffer64,
} from './chainV2.ts';
import { applyGlueCompInPlace } from './glueComp.ts';
import { applyTapeWarmthInPlace, tapeWarmthOptionsFromTargets } from './tapeWarmth.ts';

export interface MasterComfortV3Options {
  readonly targets: SonicComfortTargets;
  readonly profile?: MasterProfile;
  readonly bpm?: number;
  readonly sampleRate?: number;
  readonly ceilingDbtp?: number;
  readonly monoBelowHz?: number;
  readonly socialLowpassHz?: number;
  readonly bits?: 24 | 16;
  readonly seed?: number;
  readonly releaseMs?: number;
}

export interface MasterComfortV3Result extends MasterChainV2Result {
  readonly staticGainDb: number;
  readonly glueMeanGrDb: number;
  readonly glueMaxGrDb: number;
  readonly maxShortTermLufs: number;
  readonly maxMomentaryLufs: number;
  readonly plrDb: number;
  readonly ratcheted: boolean;
}

function arrayMaxOrFallback(arr: Float64Array, fallback: number): number {
  if (arr.length === 0) return fallback;
  let m = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (Number.isFinite(v) && v > m) m = v;
  }
  return Number.isFinite(m) ? m : fallback;
}

/**
 * Run Signal Chain v3 Comfort Mastering on a Float64 stereo premaster buffer.
 */
export function masterComfortV3(
  premaster: StereoBuffer64,
  options: MasterComfortV3Options,
): MasterComfortV3Result {
  const sampleRate = options.sampleRate ?? SAMPLE_RATE;
  const profile: MasterProfile = options.profile ?? 'master';
  const targets = options.targets;
  const bpm = options.bpm ?? 120;
  const ceilingDbtp = options.ceilingDbtp ?? (profile === 'social' ? -2.2 : -1.0);
  const monoBelowHz = options.monoBelowHz ?? 120;
  const bits = options.bits ?? 24;
  const seed = options.seed ?? 1414;
  const releaseMs = options.releaseMs ?? 60;

  const n = Math.min(premaster.l.length, premaster.r.length);
  const baseL = new Float64Array(n);
  const baseR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    baseL[i] = Number.isFinite(premaster.l[i]) ? premaster.l[i] : 0;
    baseR[i] = Number.isFinite(premaster.r[i]) ? premaster.r[i] : 0;
  }

  // 1. Measure raw loudness & true peak once
  const rawLoudness = measureLoudnessV2(baseL, baseR, sampleRate);
  const iRaw = rawLoudness.lufsI;
  const stMaxRaw = arrayMaxOrFallback(rawLoudness.shortTermLufs, -120);
  const mMaxRaw = arrayMaxOrFallback(rawLoudness.momentaryLufs, -120);
  const truePeakRaw = measureTruePeakDbtpV2(baseL, baseR);

  // 2. Compute ONE static gain per Plan §2.3 (bounded [-40, 24] dB)
  let gainDb = 0;
  if (n > 0 && iRaw > -70 && truePeakRaw > -120) {
    let minGain = targets.integratedNominalLufs - iRaw;
    const peakGain = ceilingDbtp + 4.0 - truePeakRaw;
    if (peakGain < minGain) minGain = peakGain;
    if (stMaxRaw > -70) {
      const stGain = targets.maxShortTermLufs - stMaxRaw;
      if (stGain < minGain) minGain = stGain;
    }
    if (mMaxRaw > -70) {
      const mGain = targets.maxMomentaryLufs - mMaxRaw;
      if (mGain < minGain) minGain = mGain;
    }
    gainDb = clamp(minGain, -40, 24);
  }

  const tapeOpts = tapeWarmthOptionsFromTargets(targets, sampleRate);
  const glueThresholdDb = targets.integratedNominalLufs - 1.5;

  const executePass = (
    appliedGainDb: number,
  ): {
    readonly masterResult: MasterChainV2Result;
    readonly glueMeanGrDb: number;
    readonly glueMaxGrDb: number;
  } => {
    const workL = new Float64Array(n);
    const workR = new Float64Array(n);
    const linGain = pow(10, appliedGainDb / 20);
    for (let i = 0; i < n; i++) {
      workL[i] = baseL[i] * linGain;
      workR[i] = baseR[i] * linGain;
    }

    const glue = applyGlueCompInPlace(workL, workR, {
      sampleRate,
      thresholdDb: glueThresholdDb,
      ratio: targets.glueRatio,
      kneeDb: 6.0,
      attackMs: 30,
      bpm,
      rmsMs: 12,
      sidechainHpHz: 100,
    });

    applyTapeWarmthInPlace(workL, workR, tapeOpts);

    const masterResult = masterChainV2(
      { l: workL, r: workR },
      {
        sampleRate,
        profile,
        targetLufs: targets.integratedNominalLufs,
        ceilingDbtp,
        monoBelowHz,
        socialLowpassHz: options.socialLowpassHz,
        bits,
        seed,
        releaseMs,
        staticGainDb: 0,
      },
    );

    return {
      masterResult,
      glueMeanGrDb: glue.meanGrDb,
      glueMaxGrDb: glue.maxGrDb,
    };
  };

  let pass = executePass(gainDb);
  let ratcheted = false;

  // 3. Downward-only ratchet: if limiter GR exceeds pack cap, lower gain ONCE and never raise
  if (pass.masterResult.metrics.maxGrDb > targets.limiterMaxGrDb) {
    const excessDb = pass.masterResult.metrics.maxGrDb - targets.limiterMaxGrDb;
    const loweredGainDb = clamp(gainDb - (excessDb + 0.25), -40, gainDb);
    if (loweredGainDb < gainDb) {
      gainDb = loweredGainDb;
      pass = executePass(gainDb);
      ratcheted = true;
    }
  }

  const finalLoudness = measureLoudnessV2(pass.masterResult.l, pass.masterResult.r, sampleRate);
  const maxShortTermLufs = arrayMaxOrFallback(finalLoudness.shortTermLufs, pass.masterResult.metrics.lufsI);
  const maxMomentaryLufs = arrayMaxOrFallback(finalLoudness.momentaryLufs, pass.masterResult.metrics.lufsI);
  const plrDb = pass.masterResult.metrics.truePeakDbtp - pass.masterResult.metrics.lufsI;

  return {
    ...pass.masterResult,
    staticGainDb: gainDb,
    glueMeanGrDb: pass.glueMeanGrDb,
    glueMaxGrDb: pass.glueMaxGrDb,
    maxShortTermLufs,
    maxMomentaryLufs,
    plrDb,
    ratcheted,
  };
}
