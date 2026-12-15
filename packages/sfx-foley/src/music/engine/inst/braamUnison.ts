/**
 * Deterministic Float64 stacked saw + pulse unison braam voice (`braamUnison.ts`).
 *
 * Designed for `S-D1` Noir Widescreen: honestly named `"unison swell"` / `"braam"`
 * (never fake orchestral strings). Combines a 1..9-voice PolyBLEP saw+pulse unison
 * stack through a slow Cytomic ZDF SVF swell, asymmetric harmonic brassy saturation
 * with a 20 Hz DC blocker, and a strictly-mono sub-octave core (< 100 Hz).
 *
 * Completely closure-free hot sample loop using `detMath` only.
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
  tan,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';

/** Honest synthesis label for S-D1 Noir Widescreen unison brassy swells. */
export const BRAAM_UNISON_LABEL = 'unison swell' as const;

export interface BraamUnisonPatch {
  /** Honest label (defaults to `'unison swell'`). */
  readonly label?: string;
  /** Number of unison saw+pulse oscillators in `1..9` (default `7`). */
  readonly voices?: number;
  /** Unison detune spread in cents (default `18`). */
  readonly detuneCents?: number;
  /** Stereo unison pan spread in `[0, 1]` (default `0.85`). */
  readonly spread?: number;
  /** Pulse blend weight against saw `[0, 1]` (default `0.38`). */
  readonly pulseMix?: number;
  /** Pulse width `[0.1, 0.9]` (default `0.42`). */
  readonly pulseWidth?: number;
  /** Sub-octave mono core blend `[0, 1]` (default `0.62`). */
  readonly subMix?: number;
  /** Maximum sub-octave core frequency in Hz (default `95`, strictly `< 100 Hz`). */
  readonly subCoreHzCap?: number;
  /** Base Cytomic SVF low-pass cutoff in Hz (default `150`). */
  readonly cutoffHz?: number;
  /** Velocity-scaled filter swell sweep range in Hz (default `2100`). */
  readonly filterEnvHz?: number;
  /** Cytomic SVF resonance Q (default `1.35`). */
  readonly filterQ?: number;
  /** Asymmetric brassy harmonic drive in `[0, 3]` (default `0.55`). */
  readonly drive?: number;
  /** Slow swell amplitude attack in seconds (default `0.32`). */
  readonly attackSec?: number;
  /** Amplitude decay in seconds (default `0.45`). */
  readonly decaySec?: number;
  /** Amplitude sustain in `[0, 1]` (default `0.84`). */
  readonly sustain?: number;
  /** Amplitude release in seconds (default `0.62`). */
  readonly releaseSec?: number;
  /** Slow SVF filter swell attack in seconds (default `0.46`). */
  readonly filterAttackSec?: number;
  /** Filter decay in seconds (default `0.55`). */
  readonly filterDecaySec?: number;
  /** Filter sustain in `[0, 1]` (default `0.52`). */
  readonly filterSustain?: number;
  /** Stereo center pan `[-1, 1]` for frequencies >= 100 Hz (default `0`). */
  readonly pan?: number;
  /** Master output gain (default `0.48`). */
  readonly gain?: number;
}

export const DEFAULT_BRAAM_UNISON_PATCH: Required<BraamUnisonPatch> = {
  label: BRAAM_UNISON_LABEL,
  voices: 7,
  detuneCents: 18,
  spread: 0.85,
  pulseMix: 0.38,
  pulseWidth: 0.42,
  subMix: 0.62,
  subCoreHzCap: 95,
  cutoffHz: 150,
  filterEnvHz: 2100,
  filterQ: 1.35,
  drive: 0.55,
  attackSec: 0.32,
  decaySec: 0.45,
  sustain: 0.84,
  releaseSec: 0.62,
  filterAttackSec: 0.46,
  filterDecaySec: 0.55,
  filterSustain: 0.52,
  pan: 0,
  gain: 0.48,
};

function inlineBlep(p: number, dt: number): number {
  if (dt <= 0) return 0;
  if (p < dt) {
    const x = p / dt;
    return x + x - x * x - 1;
  }
  if (p > 1 - dt) {
    const x = (p - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function brassySaturate(x: number, drive: number): number {
  if (drive <= 0) return x;
  const d = x * (1 + drive * 2.2);
  const odd = d / (1 + Math.abs(d));
  // Subtle even-harmonic brassy warmth (2nd harmonic + gentle 3rd compression)
  const warm = odd + 0.16 * drive * (odd * odd - 0.32 * odd * odd * odd);
  return warm / (1 + 0.25 * Math.abs(warm));
}

function renderBraamNote(note: CompiledNote, patch: Readonly<BraamUnisonPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const subCap = clamp(patch.subCoreHzCap ?? DEFAULT_BRAAM_UNISON_PATCH.subCoreHzCap, 45, 98);
  let subHz = f0 * 0.5;
  while (subHz > subCap && subHz > 32) {
    subHz *= 0.5;
  }
  subHz = clamp(subHz, 26, subCap);
  const subDt = clamp(subHz / sr, 0, 0.45);

  const artAmp =
    note.art === NOTE_ART_CODE.accent
      ? 1.22
      : note.art === NOTE_ART_CODE.ghost
        ? 0.48
        : 1.0;
  const artBright =
    note.art === NOTE_ART_CODE.accent
      ? 1.32
      : note.art === NOTE_ART_CODE.ghost
        ? 0.58
        : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.55 : 1.0;

  const rawNoteSamples = Math.max(1, note.end - note.start);
  const noteSamples = Math.max(1, Math.round(rawNoteSamples * gateScale));

  const atkSec = Math.max(0.01, patch.attackSec ?? DEFAULT_BRAAM_UNISON_PATCH.attackSec);
  const decSec = Math.max(0.01, patch.decaySec ?? DEFAULT_BRAAM_UNISON_PATCH.decaySec);
  const sus = clamp01(patch.sustain ?? DEFAULT_BRAAM_UNISON_PATCH.sustain);
  const relSec = Math.max(0.02, patch.releaseSec ?? DEFAULT_BRAAM_UNISON_PATCH.releaseSec);

  const atkSamples = Math.max(1, Math.min(noteSamples, Math.round(atkSec * sr)));
  const decSamples = Math.max(1, Math.round(decSec * sr));
  const relSamples = Math.max(1, Math.round(relSec * sr));
  const totalLen = noteSamples + relSamples;

  const fAtkSec = Math.max(0.01, patch.filterAttackSec ?? DEFAULT_BRAAM_UNISON_PATCH.filterAttackSec);
  const fDecSec = Math.max(0.01, patch.filterDecaySec ?? DEFAULT_BRAAM_UNISON_PATCH.filterDecaySec);
  const fAtkSamples = Math.max(1, Math.min(noteSamples, Math.round(fAtkSec * sr)));
  const fDecSamples = Math.max(1, Math.round(fDecSec * sr));
  const fSus = clamp01(patch.filterSustain ?? DEFAULT_BRAAM_UNISON_PATCH.filterSustain);

  const tensionVal = clamp01(ctx.tension(note.start));
  const voices = f0 < 100 ? 1 : clamp(Math.round(patch.voices ?? DEFAULT_BRAAM_UNISON_PATCH.voices), 1, 9);
  const detuneCents = clamp(patch.detuneCents ?? DEFAULT_BRAAM_UNISON_PATCH.detuneCents, 0, 35);
  const spread = f0 < 100 ? 0 : clamp01(patch.spread ?? DEFAULT_BRAAM_UNISON_PATCH.spread);
  const basePan = f0 < 100 ? 0 : clamp(patch.pan ?? DEFAULT_BRAAM_UNISON_PATCH.pan, -1, 1);
  const pulseMix = clamp01(patch.pulseMix ?? DEFAULT_BRAAM_UNISON_PATCH.pulseMix);
  const basePw = clamp(patch.pulseWidth ?? DEFAULT_BRAAM_UNISON_PATCH.pulseWidth, 0.1, 0.9);
  const subMix = clamp01(patch.subMix ?? DEFAULT_BRAAM_UNISON_PATCH.subMix);

  const baseCutoff = clamp(
    (patch.cutoffHz ?? DEFAULT_BRAAM_UNISON_PATCH.cutoffHz) * (0.6 + 0.65 * vel01) * artBright,
    40,
    sr * 0.4,
  );
  const envCutoff = Math.max(
    0,
    (patch.filterEnvHz ?? DEFAULT_BRAAM_UNISON_PATCH.filterEnvHz) * (0.45 + 0.55 * vel01) * (0.85 + 0.3 * tensionVal) * artBright,
  );
  const filterQ = clamp(patch.filterQ ?? DEFAULT_BRAAM_UNISON_PATCH.filterQ, 0.5, 8);
  const drive = clamp(patch.drive ?? DEFAULT_BRAAM_UNISON_PATCH.drive, 0, 3);
  const gain = (patch.gain ?? DEFAULT_BRAAM_UNISON_PATCH.gain) * vel01 * artAmp;

  const rng = new Xoshiro128((note.seed ^ 0x9e3779b9) >>> 0);
  const phases = new Float64Array(voices);
  const dts = new Float64Array(voices);
  const pws = new Float64Array(voices);
  const gL = new Float64Array(voices);
  const gR = new Float64Array(voices);
  const voiceNorm = 1 / Math.sqrt(voices);

  for (let v = 0; v < voices; v++) {
    const x = voices === 1 ? 0 : (2 * v) / (voices - 1) - 1;
    const ratio = pow(2, (x * detuneCents) / 1200);
    dts[v] = clamp((f0 * ratio) / sr, 0, 0.49);
    phases[v] = voices === 1 ? 0 : rng.nextFloat();
    pws[v] = clamp(basePw + x * 0.08, 0.1, 0.9);
    const pan = clamp(basePan + x * (v % 2 === 0 ? 1 : -1) * spread, -1, 1);
    if (pan === 0) {
      gL[v] = voiceNorm;
      gR[v] = voiceNorm;
    } else {
      const angle = (pan + 1) * 0.25 * PI;
      gL[v] = cos(angle) * 1.4142135623730951 * voiceNorm;
      gR[v] = sin(angle) * 1.4142135623730951 * voiceNorm;
    }
  }

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);

  // Cytomic SVF states (L & R)
  let ic1L = 0;
  let ic2L = 0;
  let ic1R = 0;
  let ic2R = 0;
  const kSvf = 1 / filterQ;
  const maxFc = sr * 0.44;

  // 100 Hz 1-pole HPF on unison stereo side so < 100 Hz stays strictly mono
  const sideHpCoeff = exp((-TAU * 100) / sr);
  let sideHpIn = 0;
  let sideHpOut = 0;

  // 20 Hz DC blocker after asymmetric brassy saturation
  const dcCoeff = exp((-TAU * 20) / sr);
  let dcInL = 0;
  let dcOutL = 0;
  let dcInR = 0;
  let dcOutR = 0;

  const decMul = exp(-3.5 / decSamples);
  const relMul = exp(-5.0 / relSamples);
  const fDecMul = exp(-3.5 / fDecSamples);
  const fRelMul = exp(-4.5 / relSamples);

  let ampEnv = 0;
  let filtEnv = 0;
  let subPhase = 0;
  const sawWeight = 1 - pulseMix;

  for (let i = 0; i < totalLen; i++) {
    if (i < noteSamples) {
      if (i < atkSamples) {
        ampEnv = 0.5 * (1 - cos((PI * i) / atkSamples));
      } else {
        ampEnv = sus + (ampEnv - sus) * decMul;
      }
      if (i < fAtkSamples) {
        filtEnv = 0.5 * (1 - cos((PI * i) / fAtkSamples));
      } else {
        filtEnv = fSus + (filtEnv - fSus) * fDecMul;
      }
    } else {
      ampEnv *= relMul;
      filtEnv *= fRelMul;
    }

    let uL = 0;
    let uR = 0;
    for (let v = 0; v < voices; v++) {
      let p = phases[v];
      const dt = dts[v];
      const saw = 2 * p - 1 - inlineBlep(p, dt);
      let pulse = 0;
      if (pulseMix > 0) {
        const pw = pws[v];
        let pShift = p - pw;
        if (pShift < 0) pShift += 1;
        pulse = (p < pw ? 1 : -1) + inlineBlep(p, dt) - inlineBlep(pShift, dt);
      }
      const osc = sawWeight * saw + pulseMix * pulse;
      uL += osc * gL[v];
      uR += osc * gR[v];
      p += dt;
      if (p >= 1) p -= 1;
      phases[v] = p;
    }

    const fc = clamp(baseCutoff + envCutoff * filtEnv, 30, maxFc);
    const g = tan((PI * fc) / sr);
    const a1 = 1 / (1 + g * (g + kSvf));
    const a2 = g * a1;
    const a3 = g * a2;

    const v3L = uL - ic2L;
    const v1L = a1 * ic1L + a2 * v3L;
    const v2L = ic2L + a2 * ic1L + a3 * v3L;
    ic1L = 2 * v1L - ic1L;
    ic2L = 2 * v2L - ic2L;

    const v3R = uR - ic2R;
    const v1R = a1 * ic1R + a2 * v3R;
    const v2R = ic2R + a2 * ic1R + a3 * v3R;
    ic1R = 2 * v1R - ic1R;
    ic2R = 2 * v2R - ic2R;

    const satL = brassySaturate(v2L, drive);
    const satR = brassySaturate(v2R, drive);

    // Block any DC from asymmetric saturation
    const cleanL = dcCoeff * (dcOutL + satL - dcInL);
    dcInL = satL;
    dcOutL = cleanL;

    const cleanR = dcCoeff * (dcOutR + satR - dcInR);
    dcInR = satR;
    dcOutR = cleanR;

    // Keep unison stereo side above 100 Hz so low end stays strictly mono
    const uMid = 0.5 * (cleanL + cleanR);
    const uSideRaw = 0.5 * (cleanL - cleanR);
    const uSide = sideHpCoeff * (sideHpOut + uSideRaw - sideHpIn);
    sideHpIn = uSideRaw;
    sideHpOut = uSide;

    // Strictly mono sub-octave core (< 100 Hz)
    const subAngle = TAU * subPhase;
    const subOsc = sin(subAngle) + 0.1 * sin(2 * subAngle);
    subPhase += subDt;
    if (subPhase >= 1) subPhase -= 1;
    const subVal = subOsc * subMix * 0.65;

    const tailFade = i > totalLen - 128 ? (totalLen - i) / 128 : 1.0;
    const gAmp = ampEnv * gain * tailFade;
    l[i] = (uMid + uSide + subVal) * gAmp;
    r[i] = (uMid - uSide + subVal) * gAmp;
  }

  return { start: note.start, l, r };
}

export const braamUnisonInstrument: Instrument<BraamUnisonPatch> = {
  kind: 'braam_unison',
  version: 1,
  renderNote: renderBraamNote,
};
