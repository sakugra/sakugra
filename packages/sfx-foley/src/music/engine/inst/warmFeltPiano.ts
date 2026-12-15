/**
 * Warm Felt Piano v2 in deterministic Float64 (`warmFeltPiano.ts`).
 *
 * Implements §3.1 physical-inspired felt piano:
 *  - Stiff-string inharmonicity `B(m) = max(1e-4, 1e-4 * 10^((m-60)/24))`
 *  - Partials `k = 1..16`, `f_k = k * f0 * sqrt((1 + B*k^2)/(1 + B))`, dropping `f_k > 6 kHz`
 *  - Hammer felt LPF `fc = clamp(700 * 2^((m-60)/24) * (0.6 + 2.2*v^2), 350, fcMax)`
 *  - 1/8 strike point `A_k = |sin(pi*k/8)| / k / sqrt(1 + (f_k/fc)^4)`
 *  - Two-stage frequency-dependent decay `env_k = 0.75*e^(-2.2*sig_k*t) + 0.25*e^(-0.5*sig_k*t)`
 *  - Two strings detuned `+-0.6 cents` summed in mid, plus seeded 1.2 kHz LPF hammer thump
 *  - Soundboard EQ (+2 dB @ 110 Hz, +1.5 dB @ 230 Hz, +1 dB @ 420 Hz) + 7 kHz 1-pole LPF
 *  - Sympathetic key tonic & fifth resonance (`t60 = 1.5 s`, `-26 dB`)
 *  - Gentle MIDI pan `clamp((m - 60) / 48, -0.35, 0.35)` keeping `L + R = 2M`
 *
 * Pure Float64 `detMath` + `Xoshiro128` only. Closure-free hot loops.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  exp,
  pow,
  sin,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import {
  applyButterworth2InPlace,
  applyCosineTailFadeInPlace,
  applyOnePoleLpfInPlace,
  applyPeakingEq2InPlace,
} from '../fx/triChorus.ts';

export interface WarmFeltPianoPatch {
  /** Master gain (default `0.55`). */
  readonly gain?: number;
  /** Velocity multiplier (default `1.0`; `0.80` for S-B1, `0.65` for S-E1). */
  readonly velocityScale?: number;
  /** Hammer felt LPF ceiling in Hz (default `3200`; `3200` for S-B1, `2200` for S-E1). */
  readonly fcMax?: number;
  /** Hammer thump level in dB relative to dry strings (default `-26`; `-22` for S-E1). */
  readonly thumpDb?: number;
  /** Optional minimum attack time in ms (e.g. `14` for S-E1 call phrases). */
  readonly minAttackMs?: number;
  /** Sympathetic resonance level in dB (default `-26`). */
  readonly sympatheticDb?: number;
  /** Sympathetic resonance T60 in seconds (default `1.5`). */
  readonly sympatheticT60Sec?: number;
  /** Decay multiplier (default `1.0`). */
  readonly damp?: number;
  /** Optional pan override `[-1, 1]`; defaults to `clamp((m - 60) / 48, -0.35, 0.35)`. */
  readonly pan?: number;
  /** Optional mono sub-fundamental sine level in dB (e.g. `-14` for S-E1 low register). */
  readonly subDb?: number;
  /** Optional note sustain duration override in seconds. */
  readonly durSec?: number;
}

const MAX_PARTIALS = 16;
const LN10_TIMES_6_OVER_10 = 6.907755278982137; // ln(1000) for t60

function renderWarmFeltPianoNote(
  note: CompiledNote,
  patch: Readonly<WarmFeltPianoPatch>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const rawVel = clamp(note.velocity, 0, 127) / 127;
  if (rawVel <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const velScale = clamp(patch.velocityScale ?? 1.0, 0.1, 1.5);
  const artVelScale =
    note.art === NOTE_ART_CODE.accent
      ? 1.15
      : note.art === NOTE_ART_CODE.ghost
        ? 0.55
        : 1.0;
  const v = clamp01(rawVel * velScale * artVelScale);
  const m = note.midiCents / 100;
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const damp = clamp(patch.damp ?? 1.0, 0.25, 4.0) * (note.art === NOTE_ART_CODE.staccato ? 1.8 : 1.0);

  // Stiff-string inharmonicity & hammer felt LPF
  const B = Math.max(1e-4, 1e-4 * pow(10, (m - 60) / 24));
  const fcMax = clamp(patch.fcMax ?? 3200, 400, 8000);
  const fc = clamp(700 * pow(2, (m - 60) / 24) * (0.6 + 2.2 * v * v), 350, fcMax);

  const rawNoteSamples = Math.max(1, note.end - note.start);
  const durOverride = patch.durSec !== undefined ? Math.max(0.04, Math.round(patch.durSec * sr)) : rawNoteSamples;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.55 : 1.0;
  const noteSamples = Math.max(1, Math.round(durOverride * gateScale));

  const baseAtkMs = clamp(16 - 11 * v, 5, 14);
  const atkMs = clamp(Math.max(baseAtkMs, patch.minAttackMs ?? 0), 2, 30);
  const atkSamples = Math.max(Math.round(0.002 * sr), Math.round(atkMs * 0.001 * sr));

  // Release exp(-t/0.12) over 1.45 s reaches -105 dB, plus 10 ms cosine to 0
  const relSamples = Math.round(1.45 * sr);
  const totalLen = noteSamples + relSamples;

  // Build active partials (k = 1..16, dropping f_k > 6 kHz or near Nyquist)
  const fCap = Math.min(6000, sr * 0.44);
  const twoPowReg = pow(2, (m - 60) / 24);
  const detuneMinus = pow(2, -0.6 / 1200);
  const detunePlus = pow(2, 0.6 / 1200);

  const amps = new Float64Array(MAX_PARTIALS);
  const cA = new Float64Array(MAX_PARTIALS);
  const sA = new Float64Array(MAX_PARTIALS);
  const cB = new Float64Array(MAX_PARTIALS);
  const sB = new Float64Array(MAX_PARTIALS);
  const r1Arr = new Float64Array(MAX_PARTIALS);
  const r2Arr = new Float64Array(MAX_PARTIALS);

  let pCount = 0;
  let ampSqSum = 0;
  for (let k = 1; k <= MAX_PARTIALS; k++) {
    const fk = k * f0 * Math.sqrt((1 + B * k * k) / (1 + B));
    if (fk > fCap || fk < 15) continue;

    const strike = Math.abs(sin((PI * k) / 8));
    if (strike < 1e-6) continue; // exact node at k = 8, 16

    const ratioFc = fk / fc;
    const r2 = ratioFc * ratioFc;
    const ak = strike / k / Math.sqrt(1 + r2 * r2);
    if (ak < 1e-5) continue;

    const sigK = (0.7 * twoPowReg + 0.35 * (fk / 1000) * (fk / 1000)) * damp;
    const wA = (TAU * fk * detuneMinus) / sr;
    const wB = (TAU * fk * detunePlus) / sr;

    amps[pCount] = ak;
    cA[pCount] = cos(wA);
    sA[pCount] = sin(wA);
    cB[pCount] = cos(wB);
    sB[pCount] = sin(wB);
    r1Arr[pCount] = exp((-2.2 * sigK) / sr);
    r2Arr[pCount] = exp((-0.5 * sigK) / sr);
    ampSqSum += ak * ak;
    pCount++;
  }

  const masterGain =
    (patch.gain ?? 0.55) *
    (0.3 + 0.7 * v) *
    (note.art === NOTE_ART_CODE.accent ? 1.18 : note.art === NOTE_ART_CODE.ghost ? 0.52 : 1.0);
  const strNorm = ampSqSum > 1e-12 ? 0.42 / Math.sqrt(ampSqSum) : 0;

  const xA = new Float64Array(pCount);
  const yA = new Float64Array(pCount);
  const xB = new Float64Array(pCount);
  const yB = new Float64Array(pCount);
  const e1 = new Float64Array(pCount);
  const e2 = new Float64Array(pCount);
  for (let p = 0; p < pCount; p++) {
    xA[p] = 1;
    xB[p] = 1;
    e1[p] = 1;
    e2[p] = 1;
  }

  // Hammer thump buffer (seeded noise, 1.2 kHz LPF, 2 ms rise, 6 ms decay)
  const thumpLen = Math.min(totalLen, Math.round(0.06 * sr));
  const thumpBuf = new Float64Array(thumpLen);
  const rng = new Xoshiro128((note.seed ^ 0x517cc1b7) >>> 0);
  for (let i = 0; i < thumpLen; i++) {
    thumpBuf[i] = rng.nextFloat() * 2 - 1;
  }
  applyButterworth2InPlace(thumpBuf, 'lp', 1200, sr);
  const thumpGain = pow(10, clamp(patch.thumpDb ?? -26, -60, 0) / 20) * (0.45 + 0.55 * v);
  const thumpAtk = Math.max(1, Math.round(0.002 * sr));
  for (let i = 0; i < thumpLen; i++) {
    const t = i / sr;
    const rise = i < thumpAtk ? 0.5 * (1 - cos((PI * i) / thumpAtk)) : 1;
    thumpBuf[i] *= rise * exp(-t / 0.006) * thumpGain * 1.8;
  }

  const subAmp = patch.subDb !== undefined ? pow(10, clamp(patch.subDb, -40, 0) / 20) * 0.6 : 0;
  const subDt = clamp(f0 / sr, 0, 0.45);
  let subPhase = 0;

  const mid = new Float64Array(totalLen);
  const relMul = exp(-1 / (0.12 * sr));
  let noteEnv = 0;
  let relEnv = 1;
  let freezeEnv = 1;

  for (let i = 0; i < totalLen; i++) {
    if (i < noteSamples) {
      noteEnv = i < atkSamples ? 0.5 * (1 - cos((PI * i) / atkSamples)) : 1;
      freezeEnv = noteEnv;
    } else {
      relEnv *= relMul;
      noteEnv = freezeEnv * relEnv;
    }

    let sumStrings = 0;
    for (let p = 0; p < pCount; p++) {
      const xa = xA[p];
      const ya = yA[p];
      const nxa = cA[p] * xa - sA[p] * ya;
      const nya = sA[p] * xa + cA[p] * ya;
      xA[p] = nxa;
      yA[p] = nya;

      const xb = xB[p];
      const yb = yB[p];
      const nxb = cB[p] * xb - sB[p] * yb;
      const nyb = sB[p] * xb + cB[p] * yb;
      xB[p] = nxb;
      yB[p] = nyb;

      const ev1 = e1[p] * r1Arr[p];
      const ev2 = e2[p] * r2Arr[p];
      e1[p] = ev1;
      e2[p] = ev2;

      sumStrings += amps[p] * (0.75 * ev1 + 0.25 * ev2) * (nya + nyb);
    }

    // Periodic phasor renormalization every 512 samples prevents any long-note radius drift
    if ((i & 511) === 511) {
      for (let p = 0; p < pCount; p++) {
        const ra = xA[p] * xA[p] + yA[p] * yA[p];
        if (ra > 1e-12) {
          const invA = 1 / Math.sqrt(ra);
          xA[p] *= invA;
          yA[p] *= invA;
        }
        const rb = xB[p] * xB[p] + yB[p] * yB[p];
        if (rb > 1e-12) {
          const invB = 1 / Math.sqrt(rb);
          xB[p] *= invB;
          yB[p] *= invB;
        }
      }
    }

    let sampleVal = sumStrings * strNorm * noteEnv;
    if (i < thumpLen) {
      sampleVal += thumpBuf[i];
    }
    if (subAmp > 0) {
      sampleVal += sin(TAU * subPhase) * subAmp * noteEnv;
      subPhase += subDt;
      if (subPhase >= 1) subPhase -= 1;
    }
    mid[i] = sampleVal * masterGain;
  }

  // Soundboard body EQ + 7 kHz 1-pole LPF
  applyPeakingEq2InPlace(mid, 110, 1.2, 2.0, sr);
  applyPeakingEq2InPlace(mid, 230, 2.0, 1.5, sr);
  applyPeakingEq2InPlace(mid, 420, 1.4, 1.0, sr);
  applyOnePoleLpfInPlace(mid, 7000, sr);

  // Subtle sympathetic resonance on key tonic & fifth (t60 = 1.5 s, -26 dB)
  const tonicPc = ((ctx.keyTonicPc % 12) + 12) % 12;
  const tonicMidi = 48 + tonicPc;
  const fifthMidi = tonicMidi + 7;
  const fTonic = 440 * pow(2, (tonicMidi - 69) / 12);
  const fFifth = 440 * pow(2, (fifthMidi - 69) / 12);

  const sympT60 = clamp(patch.sympatheticT60Sec ?? 1.5, 0.2, 4.0);
  const sympGain = pow(10, clamp(patch.sympatheticDb ?? -26, -60, -6) / 20);
  const sympR = exp(-LN10_TIMES_6_OVER_10 / (sympT60 * sr));
  const sympIn = (1 - sympR) * sympGain;

  const wT = (TAU * fTonic) / sr;
  const rcT = sympR * cos(wT);
  const rsT = sympR * sin(wT);
  const wF = (TAU * fFifth) / sr;
  const rcF = sympR * cos(wF);
  const rsF = sympR * sin(wF);

  let sxT = 0;
  let syT = 0;
  let sxF = 0;
  let syF = 0;
  for (let i = 0; i < totalLen; i++) {
    const x = mid[i];
    const nxT = rcT * sxT - rsT * syT + sympIn * x;
    const nyT = rsT * sxT + rcT * syT;
    sxT = nxT;
    syT = nyT;

    const nxF = rcF * sxF - rsF * syF + sympIn * x;
    const nyF = rsF * sxF + rcF * syF;
    sxF = nxF;
    syF = nyF;

    mid[i] = x + sxT + sxF;
  }

  // Gentle MIDI pan: L = M * (1 - pan), R = M * (1 + pan) so mono sum L + R = 2M
  const pan = clamp(patch.pan ?? clamp((m - 60) / 48, -0.35, 0.35), -0.85, 0.85);
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const gL = 1 - pan;
  const gR = 1 + pan;
  for (let i = 0; i < totalLen; i++) {
    const s = mid[i];
    l[i] = s * gL;
    r[i] = s * gR;
  }

  // Final 10 ms cosine fade to exact 0 so last sample is strictly < -80 dBFS
  applyCosineTailFadeInPlace(l, r, Math.round(0.01 * sr));
  return { start: note.start, l, r };
}

export const warmFeltPianoInstrument: Instrument<WarmFeltPianoPatch> = {
  kind: 'warm_felt_piano',
  version: 1,
  renderNote: renderWarmFeltPianoNote,
};
