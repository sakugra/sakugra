/**
 * Band-limited PolyBLEP + Cytomic ZDF SVF + ADSR subtractive instrument in Float64 (`subtractive.ts`).
 *
 * Completely closure-free inner Float64 sample loops: supports 1..7 unison voices, `monoBelowHz`
 * bass centering, velocity-to-cutoff ("louder = brighter"), optional cubic soft saturation, and
 * mono-legato `renderTrack` with smooth pitch slides and accents.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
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
import {
  renderNotesSummed,
  renderSupersawV2Note,
  svfQToResonance,
  type SupersawV2Patch,
  type UnisonV2Extras,
} from './supersawV2.ts';

export type SubtractiveShape = 'saw' | 'pulse' | 'morph';
export type SubtractiveFilterMode = 'lp' | 'bp' | 'hp' | 'notch';

/**
 * `patchVersion` `1` (default) is the frozen v1 DSP below (golden `pcmSha256` byte-identical);
 * `2` renders through the Flagship v2 unison engine (`supersawV2.ts`): 1..16 voices, detune up to
 * 100 cents, detune curves, phase modes, per-voice HPF, mono sub, side width, `'svf2' | 'ladder4'`
 * filter, LFO/ModRoute matrix and MPE. The `UnisonV2Extras` fields are ignored in v1.
 */
export interface SubtractivePatch extends UnisonV2Extras {
  readonly patchVersion?: 1 | 2;
  /** v2 only: mono sine sub mix `[0..1]` (default `0`). */
  readonly subMix?: number;
  readonly shape?: SubtractiveShape;
  readonly pulseWidth?: number;
  readonly morph?: number;
  readonly voices?: number;
  readonly detuneCents?: number;
  readonly spread?: number;
  readonly monoBelowHz?: number;
  readonly filterMode?: SubtractiveFilterMode;
  readonly cutoffHz?: number;
  readonly filterEnvHz?: number;
  readonly filterQ?: number;
  readonly filterAttackSec?: number;
  readonly filterDecaySec?: number;
  readonly filterSustain?: number;
  readonly filterReleaseSec?: number;
  readonly attackSec?: number;
  readonly decaySec?: number;
  readonly sustain?: number;
  readonly releaseSec?: number;
  readonly slideMs?: number;
  readonly drive?: number;
  readonly pan?: number;
  readonly gain?: number;
}

function softClip(x: number, drive: number): number {
  if (drive <= 0) return x;
  const d = x * (1 + drive * 2.5);
  // Smooth algebraic saturation (bounded in (-1, 1), C1 continuous, zero transcendentals)
  return d / (1 + Math.abs(d));
}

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

const SUB_TO_V2_MODE = { lp: 'lp12', bp: 'bp12', hp: 'hp24', notch: 'notch' } as const;

/** Translate a subtractive patch into the v2 unison engine patch (`patchVersion: 2`). */
export function subtractivePatchToV2(p: Readonly<SubtractivePatch>): SupersawV2Patch {
  return {
    voices: p.voices ?? 1,
    detuneCents: p.detuneCents ?? 12,
    detuneCurve: p.detuneCurve ?? 'linear',
    phaseMode: p.phaseMode,
    mixCenter: 1,
    spread: p.spread ?? 0.8,
    sideScale: p.sideScale ?? 0.35,
    voiceHpf: p.voiceHpf,
    oscShape: p.shape ?? 'saw',
    pulseWidth: p.pulseWidth,
    morph: p.morph,
    monoBelowHz: p.monoBelowHz,
    subMix: p.subMix ?? 0,
    subOctave: p.subOctave,
    filterTopology: p.filterTopology ?? 'svf2',
    filterMode: SUB_TO_V2_MODE[p.filterMode ?? 'lp'],
    cutoffHz: p.cutoffHz ?? 900,
    filterEnvHz: p.filterEnvHz ?? 2600,
    resonance: p.resonance ?? svfQToResonance(p.filterQ ?? 0.85),
    drive: p.drive ?? 0,
    oversample2x: p.oversample2x,
    attackSec: p.attackSec ?? 0.008,
    decaySec: p.decaySec ?? 0.18,
    sustain: p.sustain ?? 0.72,
    releaseSec: p.releaseSec ?? 0.16,
    filterAttackSec: p.filterAttackSec ?? p.attackSec ?? 0.008,
    filterDecaySec: p.filterDecaySec ?? p.decaySec ?? 0.18,
    filterSustain: p.filterSustain ?? 0.35,
    filterReleaseSec: p.filterReleaseSec ?? p.releaseSec ?? 0.16,
    ampMseg: p.ampMseg,
    filterMseg: p.filterMseg,
    keyTrack: p.keyTrack ?? 0,
    lfos: p.lfos,
    modRoutes: p.modRoutes,
    macros: p.macros,
    pan: p.pan,
    gain: p.gain ?? 0.42,
  };
}

function renderSubtractiveNote(note: CompiledNote, patch: Readonly<SubtractivePatch>, ctx: NoteCtx): Voice {
  if (patch.patchVersion === 2) return renderSupersawV2Note(note, subtractivePatchToV2(patch), ctx);
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const monoBelowHz = patch.monoBelowHz ?? 90;
  const isMonoSub = f0 < monoBelowHz;

  const shape = patch.shape ?? 'saw';
  const pw = clamp(patch.pulseWidth ?? 0.5, 0.05, 0.95);
  const morph = shape === 'saw' ? 0 : shape === 'pulse' ? 1 : clamp01(patch.morph ?? 0.5);

  const requestedVoices = isMonoSub ? 1 : clamp(Math.round(patch.voices ?? 1), 1, 7);
  const detuneCents = clamp(patch.detuneCents ?? 12, 0, 30);
  const spread = isMonoSub ? 0 : clamp01(patch.spread ?? 0.8);
  const basePan = isMonoSub ? 0 : clamp(patch.pan ?? 0, -1, 1);

  const artAmp =
    note.art === NOTE_ART_CODE.accent ? 1.25
    : note.art === NOTE_ART_CODE.ghost ? 0.45
    : 1.0;
  const artBright =
    note.art === NOTE_ART_CODE.accent ? 1.35
    : note.art === NOTE_ART_CODE.ghost ? 0.55
    : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;

  const noteSamples = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));
  const atkSec = Math.max(0.001, patch.attackSec ?? 0.008);
  const decSec = Math.max(0.005, patch.decaySec ?? 0.18);
  const sus = clamp01(patch.sustain ?? 0.72);
  const relSec = Math.max(0.005, patch.releaseSec ?? 0.16);

  const atkSamples = Math.max(1, Math.round(atkSec * sr));
  const decSamples = Math.max(1, Math.round(decSec * sr));
  const relSamples = Math.max(1, Math.round(relSec * sr));
  const totalLen = noteSamples + relSamples;

  const fAtkSamples = Math.max(1, Math.round(Math.max(0.001, patch.filterAttackSec ?? atkSec) * sr));
  const fDecSamples = Math.max(1, Math.round(Math.max(0.005, patch.filterDecaySec ?? decSec) * sr));
  const fSus = clamp01(patch.filterSustain ?? 0.35);
  const fRelSamples = Math.max(1, Math.round(Math.max(0.005, patch.filterReleaseSec ?? relSec) * sr));

  const baseCutoff = clamp((patch.cutoffHz ?? 900) * (0.55 + 0.75 * vel01) * artBright, 30, sr * 0.45);
  const envCutoff = Math.max(0, (patch.filterEnvHz ?? 2600) * vel01 * artBright);
  const filterQ = clamp(patch.filterQ ?? 0.85, 0.5, 12);
  const filterMode = patch.filterMode ?? 'lp';
  const drive = clamp(patch.drive ?? 0, 0, 4);
  const gain = (patch.gain ?? 0.42) * vel01 * artAmp;

  const rng = new Xoshiro128((note.seed ^ 0x243f6a88) >>> 0);
  const phases = new Float64Array(requestedVoices);
  const dts = new Float64Array(requestedVoices);
  const gL = new Float64Array(requestedVoices);
  const gR = new Float64Array(requestedVoices);
  const voiceNorm = 1 / Math.sqrt(requestedVoices);

  for (let v = 0; v < requestedVoices; v++) {
    const x = requestedVoices === 1 ? 0 : (2 * v) / (requestedVoices - 1) - 1;
    const ratio = pow(2, (x * detuneCents) / 1200);
    dts[v] = clamp((f0 * ratio) / sr, 0, 0.49);
    phases[v] = requestedVoices === 1 ? 0 : rng.nextFloat();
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

  // Separate SVF states for L and R (or shared if mono)
  let ic1L = 0;
  let ic2L = 0;
  let ic1R = 0;
  let ic2R = 0;
  const kSvf = 1 / filterQ;
  const maxFc = sr * 0.46;

  // Exponential decay multipliers per sample for decay and release
  const decMul = exp(-3.5 / decSamples);
  const relMul = exp(-5.0 / relSamples);
  const fDecMul = exp(-3.5 / fDecSamples);
  const fRelMul = exp(-5.0 / fRelSamples);
  let ampEnv = 0;
  let filtEnv = 0;

  for (let i = 0; i < totalLen; i++) {
    // Amplitude ADSR
    if (i < noteSamples) {
      if (i < atkSamples) {
        ampEnv = i / atkSamples;
      } else {
        ampEnv = sus + (ampEnv - sus) * decMul;
      }
      if (i < fAtkSamples) {
        filtEnv = i / fAtkSamples;
      } else {
        filtEnv = fSus + (filtEnv - fSus) * fDecMul;
      }
    } else {
      ampEnv *= relMul;
      filtEnv *= fRelMul;
    }

    let sL = 0;
    let sR = 0;
    for (let v = 0; v < requestedVoices; v++) {
      let p = phases[v];
      const dt = dts[v];
      const saw = morph === 1 ? 0 : 2 * p - 1 - inlineBlep(p, dt);
      let pulse = 0;
      if (morph > 0) {
        let pShift = p - pw;
        if (pShift < 0) pShift += 1;
        pulse = (p < pw ? 1 : -1) + inlineBlep(p, dt) - inlineBlep(pShift, dt);
      }
      const osc = (1 - morph) * saw + morph * pulse;
      sL += osc * gL[v];
      sR += osc * gR[v];
      p += dt;
      if (p >= 1) p -= 1;
      phases[v] = p;
    }

    const fc = clamp(baseCutoff + envCutoff * filtEnv, 20, maxFc);
    const g = tan((PI * fc) / sr);
    const a1 = 1 / (1 + g * (g + kSvf));
    const a2 = g * a1;
    const a3 = g * a2;

    const v3L = sL - ic2L;
    const v1L = a1 * ic1L + a2 * v3L;
    const v2L = ic2L + a2 * ic1L + a3 * v3L;
    ic1L = 2 * v1L - ic1L;
    ic2L = 2 * v2L - ic2L;

    const v3R = sR - ic2R;
    const v1R = a1 * ic1R + a2 * v3R;
    const v2R = ic2R + a2 * ic1R + a3 * v3R;
    ic1R = 2 * v1R - ic1R;
    ic2R = 2 * v2R - ic2R;

    const outL =
      filterMode === 'lp' ? v2L
      : filterMode === 'bp' ? kSvf * v1L
      : filterMode === 'hp' ? sL - kSvf * v1L - v2L
      : sL - kSvf * v1L;
    const outR =
      filterMode === 'lp' ? v2R
      : filterMode === 'bp' ? kSvf * v1R
      : filterMode === 'hp' ? sR - kSvf * v1R - v2R
      : sR - kSvf * v1R;

    let tailFade = 1.0;
    if (i > totalLen - 64) {
      tailFade = (totalLen - i) / 64;
    }
    const gAmp = ampEnv * gain * tailFade;
    l[i] = softClip(outL, drive) * gAmp;
    r[i] = softClip(outR, drive) * gAmp;
  }

  return { start: note.start, l, r };
}

function renderSubtractiveTrack(
  notes: readonly CompiledNote[],
  patch: Readonly<SubtractivePatch>,
  ctx: NoteCtx,
): Voice {
  if (notes.length === 0) {
    return { start: 0, l: new Float64Array(1), r: new Float64Array(1) };
  }
  if (patch.patchVersion === 2) {
    const v2 = subtractivePatchToV2(patch);
    return renderNotesSummed(notes, (n) => renderSupersawV2Note(n, v2, ctx));
  }
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const sorted = [...notes].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const trackStart = sorted[0].start;
  const relSec = Math.max(0.005, patch.releaseSec ?? 0.16);
  const relSamples = Math.max(1, Math.round(relSec * sr));

  let maxEnd = sorted[0].end;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].end > maxEnd) maxEnd = sorted[i].end;
  }
  const totalLen = Math.max(1, maxEnd - trackStart + relSamples);
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);

  const shape = patch.shape ?? 'saw';
  const pw = clamp(patch.pulseWidth ?? 0.5, 0.05, 0.95);
  const morph = shape === 'saw' ? 0 : shape === 'pulse' ? 1 : clamp01(patch.morph ?? 0.5);
  const filterMode = patch.filterMode ?? 'lp';
  const filterQ = clamp(patch.filterQ ?? 1.1, 0.5, 12);
  const drive = clamp(patch.drive ?? 0.2, 0, 4);
  const basePan = clamp(patch.pan ?? 0, -1, 1);
  let gPanL = 1;
  let gPanR = 1;
  if (basePan !== 0) {
    const panAngle = (basePan + 1) * 0.25 * PI;
    gPanL = cos(panAngle) * 1.4142135623730951;
    gPanR = sin(panAngle) * 1.4142135623730951;
  }

  const atkSamples = Math.max(1, Math.round(Math.max(0.001, patch.attackSec ?? 0.006) * sr));
  const decSamples = Math.max(1, Math.round(Math.max(0.005, patch.decaySec ?? 0.16) * sr));
  const sus = clamp01(patch.sustain ?? 0.75);
  const fAtkSamples = Math.max(1, Math.round(Math.max(0.001, patch.filterAttackSec ?? 0.008) * sr));
  const fDecSamples = Math.max(1, Math.round(Math.max(0.005, patch.filterDecaySec ?? 0.18) * sr));
  const fSus = clamp01(patch.filterSustain ?? 0.35);

  const decMul = exp(-3.5 / decSamples);
  const relMul = exp(-5.0 / relSamples);
  const fDecMul = exp(-3.5 / fDecSamples);
  const fRelMul = exp(-5.0 / Math.max(1, Math.round(Math.max(0.005, patch.filterReleaseSec ?? relSec) * sr)));
  const slideTau = Math.max(0.003, (patch.slideMs ?? 45) / 1000);
  const glideCoeff = 1 - exp(-1 / (slideTau * sr));

  let noteIdx = 0;
  let activeEndRel = -1;
  let curFreq = 440 * pow(2, (sorted[0].midiCents - 6900) / 1200);
  let targetFreq = curFreq;
  let curVel01 = 0;
  let curArt = NOTE_ART_CODE.none as number;
  let noteAge = 0;
  let phase = 0;
  let ampEnv = 0;
  let filtEnv = 0;
  let ic1 = 0;
  let ic2 = 0;
  const kSvf = 1 / filterQ;
  const maxFc = sr * 0.46;
  const monoBelowHz = patch.monoBelowHz ?? 90;
  const baseGain = patch.gain ?? 0.45;
  const baseCutoffParam = patch.cutoffHz ?? 750;
  const envCutoffParam = patch.filterEnvHz ?? 2600;

  for (let i = 0; i < totalLen; i++) {
    const absSample = trackStart + i;
    while (noteIdx < sorted.length && sorted[noteIdx].start <= absSample) {
      const n = sorted[noteIdx];
      const nextFreq = 440 * pow(2, (n.midiCents - 6900) / 1200);
      const isLegatoOrSlide =
        noteIdx > 0 &&
        (n.art === NOTE_ART_CODE.slide || n.art === NOTE_ART_CODE.legato || absSample < activeEndRel + trackStart);
      targetFreq = nextFreq;
      if (!isLegatoOrSlide) {
        curFreq = nextFreq;
        noteAge = 0;
        if (ampEnv < 0.005) phase = 0;
      } else if (n.art === NOTE_ART_CODE.legato) {
        curFreq = nextFreq;
      }
      curVel01 = clamp(n.velocity, 0, 127) / 127;
      curArt = n.art;
      const gateScale = n.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
      activeEndRel = Math.max(1, Math.round(Math.max(1, n.end - n.start) * gateScale)) + (n.start - trackStart);
      noteIdx++;
    }

    curFreq += (targetFreq - curFreq) * glideCoeff;
    const isGateOpen = i < activeEndRel && curVel01 > 0;

    if (isGateOpen) {
      if (noteAge < atkSamples) {
        ampEnv = Math.max(ampEnv, noteAge / atkSamples);
      } else {
        ampEnv = sus + (ampEnv - sus) * decMul;
      }
      if (noteAge < fAtkSamples) {
        filtEnv = Math.max(filtEnv, noteAge / fAtkSamples);
      } else {
        filtEnv = fSus + (filtEnv - fSus) * fDecMul;
      }
      noteAge++;
    } else {
      ampEnv *= relMul;
      filtEnv *= fRelMul;
    }

    if (ampEnv < 1e-7 && !isGateOpen) {
      continue;
    }

    const dt = clamp(curFreq / sr, 0, 0.49);
    const saw = morph === 1 ? 0 : 2 * phase - 1 - inlineBlep(phase, dt);
    let pulse = 0;
    if (morph > 0) {
      let pShift = phase - pw;
      if (pShift < 0) pShift += 1;
      pulse = (phase < pw ? 1 : -1) + inlineBlep(phase, dt) - inlineBlep(pShift, dt);
    }
    const osc = (1 - morph) * saw + morph * pulse;
    phase += dt;
    if (phase >= 1) phase -= 1;

    const artAmp =
      curArt === NOTE_ART_CODE.accent ? 1.25
      : curArt === NOTE_ART_CODE.ghost ? 0.45
      : 1.0;
    const artBright =
      curArt === NOTE_ART_CODE.accent ? 1.4
      : curArt === NOTE_ART_CODE.ghost ? 0.55
      : 1.0;

    const fc = clamp(
      baseCutoffParam * (0.55 + 0.75 * curVel01) * artBright + envCutoffParam * curVel01 * artBright * filtEnv,
      20,
      maxFc,
    );
    const g = tan((PI * fc) / sr);
    const a1 = 1 / (1 + g * (g + kSvf));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = osc - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;

    const filtOut =
      filterMode === 'lp' ? v2
      : filterMode === 'bp' ? kSvf * v1
      : filterMode === 'hp' ? osc - kSvf * v1 - v2
      : osc - kSvf * v1;

    const sat = softClip(filtOut, drive * (curArt === NOTE_ART_CODE.accent ? 1.35 : 1.0));
    const tailFade = i > totalLen - 64 ? (totalLen - i) / 64 : 1.0;
    const s = sat * ampEnv * baseGain * curVel01 * artAmp * tailFade;
    if (curFreq < monoBelowHz) {
      l[i] = s;
      r[i] = s;
    } else {
      l[i] = s * gPanL;
      r[i] = s * gPanR;
    }
  }

  return { start: trackStart, l, r };
}

export const subtractiveInstrument: Instrument<SubtractivePatch> = {
  kind: 'subtractive',
  version: 1,
  renderNote: renderSubtractiveNote,
  renderTrack: renderSubtractiveTrack,
};
