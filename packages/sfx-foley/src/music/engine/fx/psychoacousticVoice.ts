/**
 * Deterministic Behind-Camera Psychoacoustic Horror Voice FX (`psychoacousticVoice.ts`).
 *
 * Productizes the Catacomb v5 horror behind-camera voice chain in pure Float64 `detMath`:
 *   1. Behind-camera shadow 2-pole Butterworth LPF (`shadowLpfHz`, default `1180 Hz`)
 *   2. Vocal-formant / intelligibility notch (`-14 dB` RBJ peaking biquad at `2500 Hz`, `1.8-3.4 kHz`)
 *   3. Quadrature 4-stage all-pass Hilbert SSB frequency shifter (`ssbShiftHz`, default `-95 Hz`,
 *      with optional dual-layer `-95 / +195 Hz` eerie harmonic ghosting)
 *   4. Optional subtle dark FDN room tail (`roomWet`)
 *
 * Pure Float64 `detMath` only. Closure-free hot sample loops.
 */
import {
  SAMPLE_RATE,
  TAU,
  clamp,
  clamp01,
  cos,
  pow,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';
import { designButterworth2, stepBiquad, type BiquadCoeffs } from '../dsp/lr4.ts';
import { applyFdnReverb } from './fdn.ts';

export const PSYCHOACOUSTIC_VOICE_KIND = 'psychoacoustic_voice' as const;

// Olli Niemitalo 4-stage (per branch) all-pass Hilbert phase-splitter pole coefficients (squared)
const HILBERT_C_A: readonly number[] = [
  0.6923878 * 0.6923878,
  0.9360654322959 * 0.9360654322959,
  0.988229522686 * 0.988229522686,
  0.9987488452737 * 0.9987488452737,
];
const HILBERT_C_B: readonly number[] = [
  0.4021921162426 * 0.4021921162426,
  0.856171088242 * 0.856171088242,
  0.9722909545651 * 0.9722909545651,
  0.9952884791278 * 0.9952884791278,
];

export interface PsychoacousticVoiceParams {
  /** Behind-camera shadow 2-pole Butterworth LPF cutoff in Hz (default `1180`, `<= 0` bypasses). */
  readonly shadowLpfHz?: number;
  /** Vocal-formant intelligibility notch center frequency in Hz (default `2500`). */
  readonly notchHz?: number;
  /** Vocal-formant notch gain in dB (default `-14`). */
  readonly notchDb?: number;
  /** Vocal-formant notch Q factor (`1.45` spans ~1.8-3.4 kHz; default `1.45`). */
  readonly notchQ?: number;
  /** Primary Hilbert SSB frequency shift in Hz (default `-95`). */
  readonly ssbShiftHz?: number;
  /** Optional secondary Hilbert SSB layer shift in Hz (default `195`). */
  readonly dualShiftHz?: number;
  /** Dual-layer blend in `[0, 1]` (`0` = single `-95 Hz` shift, `> 0` = `-95 / +195 Hz`; default `0`). */
  readonly dualMix?: number;
  /** Optional subtle dark room reverb tail level in `[0, 1]` (default `0.16`). */
  readonly roomWet?: number;
  /** Dark room RT60 decay in seconds (default `1.45`). */
  readonly roomRt60Sec?: number;
  /** Wet/dry blend in `[0, 1]` (default `1.0`). */
  readonly mix?: number;
}

interface HilbertChannelState {
  z1A: number;
  readonly xA1: Float64Array;
  readonly xA2: Float64Array;
  readonly yA1: Float64Array;
  readonly yA2: Float64Array;
  readonly xB1: Float64Array;
  readonly xB2: Float64Array;
  readonly yB1: Float64Array;
  readonly yB2: Float64Array;
  inPhase: number;
  quad: number;
}

function createHilbertChannelState(): HilbertChannelState {
  return {
    z1A: 0,
    xA1: new Float64Array(4),
    xA2: new Float64Array(4),
    yA1: new Float64Array(4),
    yA2: new Float64Array(4),
    xB1: new Float64Array(4),
    xB2: new Float64Array(4),
    yB1: new Float64Array(4),
    yB2: new Float64Array(4),
    inPhase: 0,
    quad: 0,
  };
}

/** Step 4-stage quadrature all-pass Hilbert splitter; writes `(inPhase, quad)` with 90-deg separation. */
function stepHilbert(st: HilbertChannelState, x: number): void {
  // Branch A carries the 1-sample alignment delay z^-1 so arg(A) - arg(B) = -90 deg across 40 Hz..18 kHz
  let q = st.z1A;
  st.z1A = x;
  for (let k = 0; k < 4; k++) {
    const c = HILBERT_C_A[k];
    const y = c * (q + st.yA2[k]) - st.xA2[k];
    st.xA2[k] = st.xA1[k];
    st.xA1[k] = q;
    st.yA2[k] = st.yA1[k];
    st.yA1[k] = y;
    q = y;
  }

  let p = x;
  for (let k = 0; k < 4; k++) {
    const c = HILBERT_C_B[k];
    const y = c * (p + st.yB2[k]) - st.xB2[k];
    st.xB2[k] = st.xB1[k];
    st.xB1[k] = p;
    st.yB2[k] = st.yB1[k];
    st.yB1[k] = y;
    p = y;
  }

  st.inPhase = p;
  st.quad = q;
}

function designPeakingNotch(freqHz: number, gainDb: number, q: number, sr: number): BiquadCoeffs {
  const fc = clamp(freqHz, 80, sr * 0.44);
  const a = pow(10.0, clamp(gainDb, -24.0, 12.0) / 40.0);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2.0 * clamp(q, 0.3, 12.0));
  const invA0 = 1.0 / (1.0 + alpha / a);
  return {
    b0: (1.0 + alpha * a) * invA0,
    b1: (-2.0 * cw) * invA0,
    b2: (1.0 - alpha * a) * invA0,
    a1: (-2.0 * cw) * invA0,
    a2: (1.0 - alpha / a) * invA0,
  };
}

/**
 * Apply behind-camera shadow LPF, vocal-formant intelligibility notch, 4-stage Hilbert SSB
 * pitch-formant shift, and optional dark room tail in-place on stereo `(l, r)`.
 */
export function applyPsychoacousticVoiceInPlace(
  l: Float64Array,
  r: Float64Array,
  sr: number = SAMPLE_RATE,
  params: Readonly<PsychoacousticVoiceParams> = {},
  seed = 0x50535943,
): void {
  const n = Math.min(l.length, r.length);
  if (n <= 0) return;

  const mix = clamp01(params.mix ?? 1.0);
  if (mix <= 0) return;

  const sampleRate = sr > 0 ? sr : SAMPLE_RATE;
  const useShadowLpf = params.shadowLpfHz === undefined || params.shadowLpfHz > 0;
  const shadowLpfHz = useShadowLpf
    ? clamp(params.shadowLpfHz ?? 1180, 180, sampleRate * 0.44)
    : 0;
  const notchHz = clamp(params.notchHz ?? 2500, 200, sampleRate * 0.42);
  const notchDb = clamp(params.notchDb ?? -14.0, -24.0, 6.0);
  const notchQ = clamp(params.notchQ ?? 1.45, 0.3, 12.0);
  const ssbShiftHz = clamp(params.ssbShiftHz ?? -95.0, -1200.0, 1200.0);
  const dualShiftHz = clamp(params.dualShiftHz ?? 195.0, -1200.0, 1200.0);
  const dualMix = clamp01(params.dualMix ?? 0.0);
  const roomWet = clamp01(params.roomWet ?? 0.16);
  const roomRt60Sec = clamp(params.roomRt60Sec ?? 1.45, 0.2, 6.0);

  const shadowC = useShadowLpf ? designButterworth2('lp', shadowLpfHz, sampleRate) : null;
  const shadowL = { z1: 0, z2: 0 };
  const shadowR = { z1: 0, z2: 0 };

  const hasNotch = Math.abs(notchDb) > 0.02;
  const notchC = hasNotch ? designPeakingNotch(notchHz, notchDb, notchQ, sampleRate) : null;
  const notchL = { z1: 0, z2: 0 };
  const notchR = { z1: 0, z2: 0 };

  const hilbL = createHilbertChannelState();
  const hilbR = createHilbertChannelState();

  const wetL = new Float64Array(n);
  const wetR = new Float64Array(n);

  const dPh1 = (TAU * ssbShiftHz) / sampleRate;
  const dPh2 = (TAU * dualShiftHz) / sampleRate;
  let ph1 = 0;
  let ph2 = ((seed >>> 0) & 0x3ff) * (TAU / 1024);

  const primaryScale = 1.0 - 0.35 * dualMix;

  for (let i = 0; i < n; i++) {
    let xL = l[i];
    let xR = r[i];

    if (shadowC !== null) {
      xL = stepBiquad(shadowL, shadowC, xL);
      xR = stepBiquad(shadowR, shadowC, xR);
    }
    if (notchC !== null) {
      xL = stepBiquad(notchL, notchC, xL);
      xR = stepBiquad(notchR, notchC, xR);
    }

    stepHilbert(hilbL, xL);
    stepHilbert(hilbR, xR);

    const c1 = cos(ph1);
    const s1 = sin(ph1);
    let outL = hilbL.inPhase * c1 - hilbL.quad * s1;
    let outR = hilbR.inPhase * c1 - hilbR.quad * s1;

    if (dualMix > 0) {
      const c2 = cos(ph2);
      const s2 = sin(ph2);
      const layer2L = hilbL.inPhase * c2 - hilbL.quad * s2;
      const layer2R = hilbR.inPhase * c2 - hilbR.quad * s2;
      outL = outL * primaryScale + layer2L * dualMix;
      outR = outR * primaryScale + layer2R * dualMix;
      ph2 += dPh2;
      if (ph2 >= TAU) ph2 -= TAU;
      else if (ph2 < -TAU) ph2 += TAU;
    }

    ph1 += dPh1;
    if (ph1 >= TAU) ph1 -= TAU;
    else if (ph1 < -TAU) ph1 += TAU;

    wetL[i] = outL;
    wetR[i] = outR;
  }

  if (roomWet > 0) {
    const revL = wetL.slice();
    const revR = wetR.slice();
    applyFdnReverb(revL, revR, {
      order: 8,
      rt60Sec: roomRt60Sec,
      damping: 0.68,
      preDelayMs: 18,
      size: 0.72,
      width: 0.88,
      wet: 1.0,
      dry: 0.0,
      hpfHz: 240,
    });
    for (let i = 0; i < n; i++) {
      wetL[i] += revL[i] * roomWet;
      wetR[i] += revR[i] * roomWet;
    }
  }

  const dryScale = 1.0 - mix;
  for (let i = 0; i < n; i++) {
    l[i] = l[i] * dryScale + wetL[i] * mix;
    r[i] = r[i] * dryScale + wetR[i] * mix;
  }
}

export const psychoacousticVoiceEffect: Effect & {
  readonly kind: typeof PSYCHOACOUSTIC_VOICE_KIND;
  readonly id: typeof PSYCHOACOUSTIC_VOICE_KIND;
} = {
  kind: PSYCHOACOUSTIC_VOICE_KIND,
  id: PSYCHOACOUSTIC_VOICE_KIND,
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyPsychoacousticVoiceInPlace(
      l,
      r,
      SAMPLE_RATE,
      {
        shadowLpfHz: p.shadowLpfHz,
        notchHz: p.notchHz,
        notchDb: p.notchDb,
        notchQ: p.notchQ,
        ssbShiftHz: p.ssbShiftHz,
        dualShiftHz: p.dualShiftHz,
        dualMix: p.dualMix,
        roomWet: p.roomWet,
        roomRt60Sec: p.roomRt60Sec,
        mix: p.mix,
      },
      p.seed ?? 0x50535943,
    );
  },
};
