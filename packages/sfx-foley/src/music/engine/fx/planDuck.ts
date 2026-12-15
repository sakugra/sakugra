/**
 * Plan-driven lookahead ducking & sidechain pump envelope in Float64 (`planDuck.ts`).
 *
 * Uses declared `MixPlanDuck` onsets with deterministic curve shaping:
 *  - `'cosine'` / `'raised_cosine'` (default): smooth raised-cosine lead-in/release (100% v1 bit-exact)
 *  - `'exp'`: exponential concave pump recovery (`curvePower` default `4.0`)
 *  - `'power'`: power-law pump curve (`curvePower` default `2.0`)
 *  - `'mseg'`: arbitrary breakpoint curve via `evalMseg` (`0` = full duck, `1` = unity)
 *
 * Supports optional LR4 multiband splitting (`bandSplitHz`, `highBandDepthCdB`) so bass/sub
 * can pump cleanly under a kick while highs stay open and crystalline.
 */
import {
  PI,
  SAMPLE_RATE,
  clamp,
  clamp01,
  cos,
  evalMseg,
  exp,
  pow,
  type Effect,
  type EffectSpec,
  type MixPlanDuck,
} from '@sakugra/contracts';
import { createLr4SplitState, stepLr4Split } from '../dsp/lr4.ts';

function applyDuckLaneToEnvelope(
  env: Float64Array,
  length: number,
  duck: MixPlanDuck,
  overrideDepthCdB?: number,
): void {
  const rawDepth = overrideDepthCdB !== undefined ? overrideDepthCdB : duck.depthCdB;
  const depthDb = Math.abs(rawDepth) / 100;
  if (depthDb <= 0) return;
  const minGain = pow(10, -depthDb / 20);
  const span = 1 - minGain;
  // `'raised_cosine'` is accepted as an alias of the v1 `'cosine'` shape.
  const rawCurve = (duck.curve as string | undefined) ?? 'cosine';
  const curve = rawCurve === 'raised_cosine' ? 'cosine' : rawCurve;

  // Precompute curve parameters outside the sample loop
  const expK = curve === 'exp' ? clamp(duck.curvePower ?? 4.0, 0.25, 16) : 0;
  const invExpDenom = curve === 'exp' ? 1 / (1 - exp(-expK)) : 1;
  const powP = curve === 'power' ? clamp(duck.curvePower ?? 2.0, 0.2, 8) : 1;
  const hasMseg = curve === 'mseg' && duck.mseg !== undefined && duck.mseg.length > 0;

  for (let k = 0; k < duck.onsets.length; k++) {
    const onset = Math.round(duck.onsets[k]);
    const timing = duck.timings?.[k] ?? duck;
    const lead = Math.max(0, Math.round(timing.leadSamples));
    const hold = Math.max(0, Math.round(timing.holdSamples));
    const rel = Math.max(0, Math.round(timing.releaseSamples));
    const leadStart = onset - lead;
    const holdEnd = onset + hold;
    const relEnd = holdEnd + rel;

    if (hasMseg) {
      const totalSpan = Math.max(1, relEnd - leadStart);
      const i0 = Math.max(0, leadStart);
      const i1 = Math.min(length, relEnd);
      const pts = duck.mseg!;
      for (let i = i0; i < i1; i++) {
        const u = clamp01((i - leadStart) / totalSpan);
        const shape = clamp01(evalMseg(pts, u));
        const g = minGain + span * shape;
        if (g < env[i]) env[i] = g;
      }
      continue;
    }

    // 1. Raised-cosine lead-in ramp: 1 -> minGain over [leadStart, onset)
    if (lead > 0) {
      const i0 = Math.max(0, leadStart);
      const i1 = Math.min(length, onset);
      for (let i = i0; i < i1; i++) {
        const u = (i - leadStart) / lead;
        const g = minGain + span * 0.5 * (1 + cos(PI * u));
        if (g < env[i]) env[i] = g;
      }
    }

    // 2. Hold floor: minGain over [onset, holdEnd)
    {
      const i0 = Math.max(0, onset);
      const i1 = Math.min(length, holdEnd);
      for (let i = i0; i < i1; i++) {
        if (minGain < env[i]) env[i] = minGain;
      }
    }

    // 3. Release ramp: minGain -> 1 over [holdEnd, relEnd)
    if (rel > 0) {
      const i0 = Math.max(0, holdEnd);
      const i1 = Math.min(length, relEnd);
      if (curve === 'cosine') {
        for (let i = i0; i < i1; i++) {
          const u = (i - holdEnd) / rel;
          const g = minGain + span * 0.5 * (1 - cos(PI * u));
          if (g < env[i]) env[i] = g;
        }
      } else if (curve === 'exp') {
        for (let i = i0; i < i1; i++) {
          const u = (i - holdEnd) / rel;
          const shaped = (1 - exp(-expK * u)) * invExpDenom;
          const g = minGain + span * shaped;
          if (g < env[i]) env[i] = g;
        }
      } else {
        // 'power' (or fallback when mseg points omitted)
        for (let i = i0; i < i1; i++) {
          const u = (i - holdEnd) / rel;
          const g = minGain + span * pow(u, powP);
          if (g < env[i]) env[i] = g;
        }
      }
    }
  }
}

/**
 * Build a gain envelope `[0..1]` of `length` samples from one or more `MixPlanDuck` lanes.
 * Overlapping ducks compose via `Math.min` so simultaneous hits never over-attenuate linearly.
 */
export function buildPlanDuckEnvelope(length: number, ducks: readonly MixPlanDuck[]): Float64Array {
  const env = new Float64Array(length);
  env.fill(1.0);
  if (length === 0 || ducks.length === 0) return env;

  for (let d = 0; d < ducks.length; d++) {
    applyDuckLaneToEnvelope(env, length, ducks[d]);
  }
  return env;
}

/** Apply `MixPlanDuck` attenuation directly to stereo Float64 buffers in place (supports LR4 multiband splits). */
export function applyPlanDuck(
  l: Float64Array,
  r: Float64Array,
  ducks: readonly MixPlanDuck[],
  sr = SAMPLE_RATE,
): void {
  if (ducks.length === 0) return;
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  // Partition full-band vs multiband ducks so v1 full-band paths stay 100% bit-exact
  let hasMultiband = false;
  for (let d = 0; d < ducks.length; d++) {
    const hz = ducks[d].bandSplitHz;
    if (hz !== undefined && Number.isFinite(hz) && hz > 0) {
      hasMultiband = true;
      break;
    }
  }

  if (!hasMultiband) {
    const env = buildPlanDuckEnvelope(n, ducks);
    for (let i = 0; i < n; i++) {
      const g = env[i];
      l[i] *= g;
      r[i] *= g;
    }
    return;
  }

  const fullBandDucks: MixPlanDuck[] = [];
  const multiBandDucks: MixPlanDuck[] = [];
  for (let d = 0; d < ducks.length; d++) {
    const hz = ducks[d].bandSplitHz;
    if (hz !== undefined && Number.isFinite(hz) && hz > 0) {
      multiBandDucks.push(ducks[d]);
    } else {
      fullBandDucks.push(ducks[d]);
    }
  }

  if (fullBandDucks.length > 0) {
    const env = buildPlanDuckEnvelope(n, fullBandDucks);
    for (let i = 0; i < n; i++) {
      const g = env[i];
      l[i] *= g;
      r[i] *= g;
    }
  }

  for (let d = 0; d < multiBandDucks.length; d++) {
    const duck = multiBandDucks[d];
    const loEnv = new Float64Array(n);
    loEnv.fill(1.0);
    applyDuckLaneToEnvelope(loEnv, n, duck, duck.depthCdB);

    const hiDepth = duck.highBandDepthCdB ?? 0;
    const hiEnv = new Float64Array(n);
    hiEnv.fill(1.0);
    if (Math.abs(hiDepth) > 0) {
      applyDuckLaneToEnvelope(hiEnv, n, duck, hiDepth);
    }

    const stL = createLr4SplitState(duck.bandSplitHz!, sr);
    const stR = createLr4SplitState(duck.bandSplitHz!, sr);
    for (let i = 0; i < n; i++) {
      stepLr4Split(stL, l[i]);
      stepLr4Split(stR, r[i]);
      const gLo = loEnv[i];
      const gHi = hiEnv[i];
      l[i] = stL.low * gLo + stL.high * gHi;
      r[i] = stR.low * gLo + stR.high * gHi;
    }
  }
}

/** Effect adapter for single-onset or periodic `EffectSpec` invocation. */
export const planDuckEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    const onset = p.onsetSample ?? 0;
    const curveCode = p.curveCode ?? 0;
    const curve = curveCode === 1 ? 'exp' : curveCode === 2 ? 'power' : 'cosine';
    const duck: MixPlanDuck = {
      target: 'music',
      onsets: [onset],
      depthCdB: p.depthCdB ?? -600,
      leadSamples: p.leadSamples ?? 240,
      holdSamples: p.holdSamples ?? 4800,
      releaseSamples: p.releaseSamples ?? 7200,
      ...(curveCode > 0 ? { curve, curvePower: p.curvePower } : {}),
      ...(p.bandSplitHz !== undefined && p.bandSplitHz > 0
        ? { bandSplitHz: p.bandSplitHz, highBandDepthCdB: p.highBandDepthCdB ?? 0 }
        : {}),
    };
    applyPlanDuck(l, r, [duck]);
  },
};
