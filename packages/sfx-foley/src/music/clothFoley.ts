/**
 * Sim-true Verlet cloth foley stem synthesizer (`clothFoley.ts`).
 *
 * Follows S1 Grouping Rule strictly: synthesizes ONE continuous evolving fabric stem
 * (`exact length = frames.length * 800` samples at 48 kHz Float64) articulating the
 * first motion onset (crisp flutter attack) and the final settle (soft downward damped
 * rustle tail), driven directly by Verlet velocity, strain, and whip-impulse telemetry.
 * Never spawns discrete per-collision click spam.
 */
import {
  PI,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  detHash3U32,
  detHashStringU32,
  exp,
  sin,
  tan,
  type Voice,
} from '@sakugra/contracts';

export type ClothFoleyMaterial = 'silk' | 'linen' | 'canvas' | 'leather';

export interface ClothFoleyFrame {
  readonly frame: number;
  readonly velocityMps: number;
  readonly strain01: number;
  readonly whipImpulse01: number;
  readonly material?: ClothFoleyMaterial;
}

export interface RenderVerletClothFoleyOptions {
  readonly seed: number;
  readonly salt?: string;
  readonly material?: ClothFoleyMaterial;
  readonly panPermille?: number;
}

interface ClothMaterialProfile {
  readonly bpBaseHz: number;
  readonly bpSpanHz: number;
  readonly bpQ: number;
  readonly hpfHz: number;
  readonly pinkMix: number;
  readonly flutterHz: readonly [number, number, number];
  readonly flutterDecaysSec: readonly [number, number, number];
  readonly flutterGain: number;
  readonly settleTailSec: number;
  readonly outputGain: number;
}

const CLOTH_PROFILES: Readonly<Record<ClothFoleyMaterial, ClothMaterialProfile>> = {
  silk: {
    bpBaseHz: 2500,
    bpSpanHz: 3200,
    bpQ: 1.35,
    hpfHz: 180,
    pinkMix: 0.28,
    flutterHz: [195, 340, 560],
    flutterDecaysSec: [0.075, 0.055, 0.038],
    flutterGain: 0.24,
    settleTailSec: 0.13,
    outputGain: 0.44,
  },
  linen: {
    bpBaseHz: 1550,
    bpSpanHz: 2350,
    bpQ: 1.15,
    hpfHz: 140,
    pinkMix: 0.46,
    flutterHz: [145, 255, 420],
    flutterDecaysSec: [0.085, 0.062, 0.042],
    flutterGain: 0.28,
    settleTailSec: 0.15,
    outputGain: 0.48,
  },
  canvas: {
    bpBaseHz: 940,
    bpSpanHz: 1750,
    bpQ: 1.0,
    hpfHz: 100,
    pinkMix: 0.62,
    flutterHz: [98, 178, 295],
    flutterDecaysSec: [0.095, 0.07, 0.048],
    flutterGain: 0.34,
    settleTailSec: 0.17,
    outputGain: 0.54,
  },
  leather: {
    bpBaseHz: 620,
    bpSpanHz: 1180,
    bpQ: 1.5,
    hpfHz: 90,
    pinkMix: 0.72,
    flutterHz: [78, 148, 260],
    flutterDecaysSec: [0.068, 0.05, 0.034],
    flutterGain: 0.36,
    settleTailSec: 0.12,
    outputGain: 0.5,
  },
};

const ACTIVITY_THRESHOLD = 0.045;
const CONTROL_BLOCK = 32;

function resolveFrameActivity(frame: ClothFoleyFrame): {
  readonly velNorm: number;
  readonly strain: number;
  readonly whip: number;
  readonly energy: number;
} {
  const vPos = Math.max(0, Number.isFinite(frame.velocityMps) ? frame.velocityMps : 0);
  const velNorm = vPos / (vPos + 2.4);
  const strain = clamp01(Number.isFinite(frame.strain01) ? frame.strain01 : 0);
  const whip = clamp01(Number.isFinite(frame.whipImpulse01) ? frame.whipImpulse01 : 0);
  const energy = clamp01(velNorm * 0.72 + strain * 0.16 + whip * 0.44);
  return { velNorm, strain, whip, energy };
}

/**
 * Render a single continuous stereo Float64 cloth foley stem driven by Verlet telemetry.
 *
 * Length is always strictly `frames.length * 800` samples at 48 kHz.
 */
export function renderVerletClothFoley(
  frames: readonly ClothFoleyFrame[],
  opts: RenderVerletClothFoleyOptions,
): Voice {
  const frameCount = frames.length;
  if (frameCount === 0) {
    return { start: 0, l: new Float64Array(0), r: new Float64Array(0) };
  }

  const startFrame = Math.max(0, Math.floor(frames[0].frame));
  const startSample = startFrame * SAMPLES_PER_FRAME;
  const totalSamples = frameCount * SAMPLES_PER_FRAME;
  const l = new Float64Array(totalSamples);
  const r = new Float64Array(totalSamples);

  const defaultMaterial: ClothFoleyMaterial = opts.material ?? frames[0].material ?? 'linen';
  const baseProfile = CLOTH_PROFILES[defaultMaterial];

  // Extract per-frame telemetry and locate S1 first-onset and final-settle anchors
  const velArr = new Float64Array(frameCount);
  const strainArr = new Float64Array(frameCount);
  const whipArr = new Float64Array(frameCount);
  const energyArr = new Float64Array(frameCount);

  let firstActiveFrame = -1;
  let lastActiveFrame = -1;
  let lastActiveEnergy = 0;

  for (let f = 0; f < frameCount; f++) {
    const m = resolveFrameActivity(frames[f]);
    velArr[f] = m.velNorm;
    strainArr[f] = m.strain;
    whipArr[f] = m.whip;
    energyArr[f] = m.energy;
    if (m.energy >= ACTIVITY_THRESHOLD) {
      if (firstActiveFrame < 0) firstActiveFrame = f;
      lastActiveFrame = f;
      lastActiveEnergy = m.energy;
    }
  }

  // Completely motionless cloth produces exact silence (zero idle hiss per S3)
  if (firstActiveFrame < 0) {
    return { start: startSample, l, r };
  }

  // Deterministic identity-keyed RNG streams for center fabric texture and stereo width air
  const salt = opts.salt ?? 'cloth_foley';
  const saltHash = detHashStringU32(salt, opts.seed >>> 0);
  const matHash = detHashStringU32(defaultMaterial, saltHash);
  const seedCore = detHash3U32(opts.seed | 0, saltHash | 0, matHash | 0, 0x13579bdf);
  const seedSide = detHash3U32(opts.seed | 0, matHash | 0, saltHash | 0, 0x2468ace0);
  const rngCore = new Xoshiro128(seedCore || 1);
  const rngSide = new Xoshiro128(seedSide || 2);

  // Constant-power pan
  const panNorm = clamp(opts.panPermille ?? 0, -1000, 1000) / 1000;
  const panAngle = (panNorm + 1) * 0.25 * PI;
  const panL = cos(panAngle) * 1.4142135623730951;
  const panR = sin(panAngle) * 1.4142135623730951;

  // Paul Kellet pink-noise IIR states (pure add/mul)
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  // Stereo SVF bandpass states (core L & R)
  let ic1L = 0;
  let ic2L = 0;
  let ic1R = 0;
  let ic2R = 0;

  // 1-pole high-pass states to keep sub-bass clean
  const hpCoeff = exp((-TAU * baseProfile.hpfHz) / SAMPLE_RATE);
  let hpPrevInL = 0;
  let hpPrevOutL = 0;
  let hpPrevInR = 0;
  let hpPrevOutR = 0;

  // 3 damped fabric flutter coupled-form modal resonators
  const modeX = new Float64Array(3);
  const modeY = new Float64Array(3);
  const modeC = new Float64Array(3);
  const modeS = new Float64Array(3);
  const modeWeights = [0.56, 0.30, 0.14] as const;

  // One-pole smoothers for continuous click-free modulation
  const envAtkCoeff = 1 - exp(-1 / (0.014 * SAMPLE_RATE));
  const envRelCoeff = 1 - exp(-1 / (0.048 * SAMPLE_RATE));
  const paramSmoothCoeff = 1 - exp(-1 / (0.022 * SAMPLE_RATE));

  let envSmooth = 0;
  let velSmooth = 0;
  let strainSmooth = 0;
  let whipSmooth = 0;
  let cutoffSmooth = baseProfile.bpBaseHz;

  // Active SVF coefficients (updated every CONTROL_BLOCK samples)
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let kSvf = 1 / baseProfile.bpQ;

  const firstOnsetSample = firstActiveFrame * SAMPLES_PER_FRAME;
  const settleStartSample = (lastActiveFrame + 1) * SAMPLES_PER_FRAME;
  const onsetRiseSamples = Math.round(0.016 * SAMPLE_RATE);
  const onsetDecaySamples = Math.round(0.115 * SAMPLE_RATE);
  const settleTailSamples = Math.max(SAMPLES_PER_FRAME, Math.round(baseProfile.settleTailSec * SAMPLE_RATE));
  const endFadeSamples = Math.min(totalSamples, Math.round(0.008 * SAMPLE_RATE));
  const endFadeStart = totalSamples - endFadeSamples;

  for (let i = 0; i < totalSamples; i++) {
    const frameIdx = (i - (i % SAMPLES_PER_FRAME)) / SAMPLES_PER_FRAME;
    const frameFrac = (i - frameIdx * SAMPLES_PER_FRAME) / SAMPLES_PER_FRAME;
    const nextIdx = frameIdx + 1 < frameCount ? frameIdx + 1 : frameIdx;

    // Linearly interpolate telemetry across 60 fps frame steps
    const velTarget = velArr[frameIdx] + (velArr[nextIdx] - velArr[frameIdx]) * frameFrac;
    const strainTarget = strainArr[frameIdx] + (strainArr[nextIdx] - strainArr[frameIdx]) * frameFrac;
    const whipTarget = whipArr[frameIdx] + (whipArr[nextIdx] - whipArr[frameIdx]) * frameFrac;
    const rawEnergy = energyArr[frameIdx] + (energyArr[nextIdx] - energyArr[frameIdx]) * frameFrac;

    const frameMat = frames[frameIdx].material ?? defaultMaterial;
    const prof = CLOTH_PROFILES[frameMat];

    // S1 First-Onset articulation: crisp flutter accent right when motion begins
    let onsetBoost = 0;
    const sinceOnset = i - firstOnsetSample;
    if (sinceOnset >= 0 && sinceOnset < onsetRiseSamples + onsetDecaySamples) {
      if (sinceOnset < onsetRiseSamples) {
        onsetBoost = sinceOnset / onsetRiseSamples;
      } else {
        onsetBoost = exp(-(sinceOnset - onsetRiseSamples) / (0.042 * SAMPLE_RATE));
      }
    }

    // S1 Final-Settle articulation: soft downward damped rustle tail after last active frame
    let settleTail = 0;
    let settleCutoffScale = 1.0;
    if (i >= settleStartSample) {
      const dtSettle = i - settleStartSample;
      const decay = exp(-dtSettle / settleTailSamples);
      settleTail = lastActiveEnergy * 0.42 * decay;
      settleCutoffScale = 0.42 + 0.58 * decay;
    }

    const targetEnv = clamp01(rawEnergy + onsetBoost * 0.32 * Math.max(0.25, rawEnergy) + settleTail);
    const eCoeff = targetEnv > envSmooth ? envAtkCoeff : envRelCoeff;
    envSmooth += (targetEnv - envSmooth) * eCoeff;
    velSmooth += (velTarget - velSmooth) * paramSmoothCoeff;
    strainSmooth += (strainTarget - strainSmooth) * paramSmoothCoeff;
    whipSmooth += (whipTarget - whipSmooth) * paramSmoothCoeff;

    const targetCutoff = clamp(
      (prof.bpBaseHz + prof.bpSpanHz * clamp01(velSmooth * 0.65 + whipSmooth * 0.45 + onsetBoost * 0.25)) *
        settleCutoffScale,
      180,
      SAMPLE_RATE * 0.41,
    );
    cutoffSmooth += (targetCutoff - cutoffSmooth) * paramSmoothCoeff;

    // Update SVF and 3-mode flutter coefficients every CONTROL_BLOCK samples
    if ((i & (CONTROL_BLOCK - 1)) === 0) {
      const g = tan((PI * cutoffSmooth) / SAMPLE_RATE);
      kSvf = 1 / clamp(prof.bpQ * (1 + strainSmooth * 0.28), 0.7, 3.2);
      a1 = 1 / (1 + g * (g + kSvf));
      a2 = g * a1;
      a3 = g * a2;

      const tensionShift = (1 + strainSmooth * 0.24 + whipSmooth * 0.34) * (0.72 + 0.28 * settleCutoffScale);
      for (let m = 0; m < 3; m++) {
        const freq = clamp(prof.flutterHz[m] * tensionShift, 45, SAMPLE_RATE * 0.38);
        const omega = (TAU * freq) / SAMPLE_RATE;
        const decaySec = prof.flutterDecaysSec[m] * (0.8 + 0.35 * (1 - strainSmooth));
        const rad = exp(-1 / (decaySec * SAMPLE_RATE));
        modeC[m] = rad * cos(omega);
        modeS[m] = rad * sin(omega);
      }
    }

    // Deterministic white + Paul Kellet pink fabric noise
    const white = rngCore.nextFloat() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.14;
    b6 = white * 0.115926;

    const coreNoise = pink * prof.pinkMix + white * (1 - prof.pinkMix);
    const sideNoise = (rngSide.nextFloat() * 2 - 1) * 0.18;
    const inL = coreNoise + sideNoise;
    const inR = coreNoise - sideNoise;

    // Bandpass SVF for stereo fabric air
    const v3L = inL - ic2L;
    const v1L = a1 * ic1L + a2 * v3L;
    const v2L = ic2L + a2 * ic1L + a3 * v3L;
    ic1L = 2 * v1L - ic1L;
    ic2L = 2 * v2L - ic2L;
    const bpL = kSvf * v1L;

    const v3R = inR - ic2R;
    const v1R = a1 * ic1R + a2 * v3R;
    const v2R = ic2R + a2 * ic1R + a3 * v3R;
    ic1R = 2 * v1R - ic1R;
    ic2R = 2 * v2R - ic2R;
    const bpR = kSvf * v1R;

    // 3 damped fabric flutter modes driven smoothly by motion/whip energy (no impulse click spam)
    const flutterDrive = coreNoise * (0.12 + 0.55 * velSmooth + 0.72 * whipSmooth + 0.45 * onsetBoost) * envSmooth;
    let flutterSum = 0;
    for (let m = 0; m < 3; m++) {
      const xm = modeX[m];
      const ym = modeY[m];
      const nx = modeC[m] * xm - modeS[m] * ym + flutterDrive * modeWeights[m] * 0.08;
      const ny = modeS[m] * xm + modeC[m] * ym;
      modeX[m] = nx;
      modeY[m] = ny;
      flutterSum += ny;
    }

    const noiseLevel = envSmooth * (0.62 + 0.38 * velSmooth);
    const rawL = bpL * noiseLevel + flutterSum * prof.flutterGain;
    const rawR = bpR * noiseLevel + flutterSum * prof.flutterGain;

    // Clean 1-pole HPF
    const hpL = hpCoeff * (hpPrevOutL + rawL - hpPrevInL);
    hpPrevInL = rawL;
    hpPrevOutL = hpL;

    const hpR = hpCoeff * (hpPrevOutR + rawR - hpPrevInR);
    hpPrevInR = rawR;
    hpPrevOutR = hpR;

    let outScale = prof.outputGain;
    if (i >= endFadeStart && endFadeSamples > 0) {
      outScale *= (totalSamples - i) / endFadeSamples;
    }

    l[i] = clamp(hpL * outScale * panL, -0.98, 0.98);
    r[i] = clamp(hpR * outScale * panR, -0.98, 0.98);
  }

  return { start: startSample, l, r };
}
