/**
 * Flagship Supersaw v2 Instrument in Deterministic Float64 (`supersawV2.ts`).
 *
 * 1..16-voice PolyBLEP saw/pulse/morph unison with `'jp8k'` (Roland JP-8000 asymmetric table at 7
 * voices), `'linear'` and `'super_exp'` detune curves up to 100 cents, `'random' | 'retrig_spread'`
 * start phases, a per-voice 1st-order HPF at `0.85 * f0`, an independent mono sine sub, mid/side
 * stereo (`L = M + S`, `R = M - S`) with the side 12 dB/oct high-passed at 220 Hz and scaled by
 * `sideScale <= 0.75` (strictly mono below `monoBelowHz`), a switchable `'svf2' | 'ladder4'` filter,
 * and the shared `LfoSpec` + `ModRoute[]` + `NoteCtx.modAt`/`spqAt` + MPE `pitchBend`/`timbre` matrix.
 *
 * `renderSupersawV2Note` is also the `patchVersion: 2` engine behind `subtractive.ts` and
 * `warmUnison.ts`. Pure `detMath`; closure-free hot sample loop; no `node:*` imports.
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
  evalMseg,
  pow,
  sin,
  type CompiledNote,
  type Instrument,
  type LfoSpec,
  type ModRoute,
  type MsegPoint,
  type NoteCtx,
  type UnisonDetuneCurve,
  type Voice,
} from '@sakugra/contracts';
import { applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import {
  createFilterV2State,
  createModMatrix,
  envFromSecs,
  evalEnvV2,
  evalRoute,
  noteModInputs,
  onePoleHpG,
  stepFilterV2,
  stepModLfos,
  type FilterTopology,
  type ModFrame,
  type SynthV2FilterMode,
} from './synthV2Common.ts';

export type SupersawV2Preset = 'rave_anthem' | 'hyper_lead' | 'chrome_chord' | 'dark_reese';
export type UnisonPhaseMode = 'random' | 'retrig_spread';
export type UnisonOscShape = 'saw' | 'pulse' | 'morph';

export const SUPERSAW_V2_MAX_VOICES = 16;
export const SUPERSAW_V2_MAX_DETUNE_CENTS = 100;
export const SUPERSAW_V2_MAX_SIDE_SCALE = 0.75;
export const SUPERSAW_V2_SIDE_HPF_HZ = 220;

export interface SupersawV2Patch {
  readonly preset?: SupersawV2Preset;
  /** 1..16 unison voices. */
  readonly voices?: number;
  /** 0..100 cents outer-voice detune. */
  readonly detuneCents?: number;
  readonly detuneCurve?: UnisonDetuneCurve;
  readonly phaseMode?: UnisonPhaseMode;
  /** Side-voice gain relative to the center voice. */
  readonly mixCenter?: number;
  /** Voice stereo position spread `[0..1]` feeding the side channel. */
  readonly spread?: number;
  /** Side-channel width `[0..0.75]` applied after the 220 Hz side HPF. */
  readonly sideScale?: number;
  /** Per-voice 1st-order HPF at `0.85 * f0` (default `true`). */
  readonly voiceHpf?: boolean;
  readonly oscShape?: UnisonOscShape;
  readonly pulseWidth?: number;
  /** Saw -> pulse blend for `oscShape: 'morph'`. */
  readonly morph?: number;
  readonly monoBelowHz?: number;
  readonly subMix?: number;
  readonly subOctave?: number;
  readonly filterTopology?: FilterTopology;
  readonly filterMode?: SynthV2FilterMode;
  readonly cutoffHz?: number;
  readonly filterEnvHz?: number;
  readonly resonance?: number;
  readonly drive?: number;
  readonly oversample2x?: boolean;
  readonly attackSec?: number;
  readonly decaySec?: number;
  readonly sustain?: number;
  readonly releaseSec?: number;
  readonly filterAttackSec?: number;
  readonly filterDecaySec?: number;
  readonly filterSustain?: number;
  readonly filterReleaseSec?: number;
  /** Optional MSEG replacing the amp ADSR attack/decay/sustain over the gate. */
  readonly ampMseg?: readonly MsegPoint[];
  /** Optional MSEG replacing the filter ADSR attack/decay/sustain over the gate. */
  readonly filterMseg?: readonly MsegPoint[];
  readonly keyTrack?: number;
  readonly lfos?: readonly LfoSpec[];
  readonly modRoutes?: readonly ModRoute[];
  readonly macros?: readonly [number, number, number, number];
  readonly pan?: number;
  readonly gain?: number;
}

/** Additive `patchVersion: 2` fields that `subtractive.ts` / `warmUnison.ts` forward to this engine. */
export type UnisonV2Extras = Pick<
  SupersawV2Patch,
  | 'detuneCurve' | 'phaseMode' | 'sideScale' | 'voiceHpf' | 'subOctave' | 'filterTopology' | 'resonance'
  | 'oversample2x' | 'keyTrack' | 'lfos' | 'modRoutes' | 'macros' | 'ampMseg' | 'filterMseg'
>;

/** Map an SVF `Q` (`0.5..12`) to the v2 normalized resonance used by `stepFilterV2`. */
export function svfQToResonance(q: number): number {
  return Math.sqrt(clamp(q - 0.5, 0, 11.5) / 11.5);
}

/** Normalized asymmetric Roland JP-8000 7-voice detune curve offsets in `[-1..+1]`. */
const JP8K_7: readonly number[] = [-1.0, -0.571556, -0.17745, 0.0, 0.180982, 0.565021, 0.976635];

/** Deterministic normalized unison detune offsets in `[-1..+1]` for 1..16 `voices` and `curve`. */
export function computeSupersawDetuneOffsets(voices: number, curve: UnisonDetuneCurve = 'jp8k'): Float64Array {
  const n = clamp(Math.round(voices), 1, SUPERSAW_V2_MAX_VOICES);
  const out = new Float64Array(n);
  if (n === 1) return out;
  if (curve === 'jp8k' && n === 7) {
    for (let i = 0; i < 7; i++) out[i] = JP8K_7[i];
    return out;
  }
  const half = (n - 1) * 0.5;
  for (let i = 0; i < n; i++) {
    const lin = (i - half) / half;
    const a = Math.abs(lin);
    if (curve === 'linear') {
      out[i] = lin;
    } else if (curve === 'jp8k') {
      const shaped = a * (0.35 + 0.65 * a);
      out[i] = lin >= 0 ? shaped * 0.985 : -shaped;
    } else {
      // 'super_exp': tight dense core + wide outer wings
      const shaped = pow(a, 1.85);
      out[i] = lin >= 0 ? shaped : -shaped;
    }
  }
  return out;
}

export const SUPERSAW_V2_PRESETS: Readonly<Record<SupersawV2Preset, SupersawV2Patch>> = {
  rave_anthem: {
    voices: 7, detuneCents: 24, detuneCurve: 'jp8k', mixCenter: 0.72, spread: 0.92, sideScale: 0.55, subMix: 0.32, subOctave: -1,
    filterMode: 'lp24', cutoffHz: 1100, filterEnvHz: 6800, resonance: 0.24, drive: 0.45,
    attackSec: 0.008, decaySec: 0.24, sustain: 0.78, releaseSec: 0.22,
    filterAttackSec: 0.006, filterDecaySec: 0.32, filterSustain: 0.42, keyTrack: 0.5, gain: 0.48,
  },
  hyper_lead: {
    voices: 9, detuneCents: 18, detuneCurve: 'super_exp', mixCenter: 0.85, spread: 0.8, sideScale: 0.45, subMix: 0.18, subOctave: -1,
    filterMode: 'lp24', cutoffHz: 1600, filterEnvHz: 7500, resonance: 0.34, drive: 0.55,
    attackSec: 0.004, decaySec: 0.18, sustain: 0.72, releaseSec: 0.16,
    filterAttackSec: 0.004, filterDecaySec: 0.22, filterSustain: 0.38, keyTrack: 0.65, gain: 0.46,
  },
  chrome_chord: {
    voices: 7, detuneCents: 15, detuneCurve: 'jp8k', mixCenter: 0.68, spread: 0.95, sideScale: 0.6, subMix: 0.12, subOctave: -1,
    filterMode: 'lp24', cutoffHz: 900, filterEnvHz: 4600, resonance: 0.18, drive: 0.28,
    attackSec: 0.025, decaySec: 0.35, sustain: 0.82, releaseSec: 0.36,
    filterAttackSec: 0.03, filterDecaySec: 0.45, filterSustain: 0.45, keyTrack: 0.4, gain: 0.42,
  },
  dark_reese: {
    voices: 5, detuneCents: 28, detuneCurve: 'linear', mixCenter: 0.6, spread: 0.55, sideScale: 0.3, subMix: 0.55, subOctave: -1,
    filterMode: 'lp24', cutoffHz: 320, filterEnvHz: 1400, resonance: 0.42, drive: 0.8,
    attackSec: 0.015, decaySec: 0.3, sustain: 0.85, releaseSec: 0.24,
    filterAttackSec: 0.02, filterDecaySec: 0.4, filterSustain: 0.3, keyTrack: 0.25, gain: 0.52,
  },
};

function polyBlep(p: number, dt: number): number {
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

/** Equal-power pan gain normalized to exactly `1` at center (keeps mono notes bit-exact `L === R`). */
export function panGain(p: number, right: boolean): number {
  if (p === 0) return 1;
  const a = (clamp(p, -1, 1) + 1) * 0.25 * PI;
  return (right ? sin(a) : cos(a)) * Math.SQRT2;
}

const SPQ_REFRESH = 256;

/**
 * Render one note through the v2 unison engine. `patch.preset` (if set) seeds every unset field;
 * otherwise only the explicit fields + engine defaults apply.
 */
export function renderSupersawV2Note(note: CompiledNote, patch: Readonly<SupersawV2Patch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const { vel01, keyTrack01, tension } = noteModInputs(note, ctx);
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const cfg: SupersawV2Patch = patch.preset ? { ...SUPERSAW_V2_PRESETS[patch.preset], ...patch } : patch;
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const isMonoNote = f0 < (cfg.monoBelowHz ?? 90);

  const numVoices = clamp(Math.round(cfg.voices ?? 7), 1, SUPERSAW_V2_MAX_VOICES);
  const detuneCents = clamp(cfg.detuneCents ?? 22, 0, SUPERSAW_V2_MAX_DETUNE_CENTS);
  const mixCenter = clamp01(cfg.mixCenter ?? 0.72);
  const spread = clamp01(cfg.spread ?? 0.9);
  const baseSide = isMonoNote ? 0 : clamp(cfg.sideScale ?? 0.5, 0, SUPERSAW_V2_MAX_SIDE_SCALE);
  const voiceHpf = cfg.voiceHpf !== false;
  const shape: UnisonOscShape = cfg.oscShape ?? 'saw';
  const baseMorph = shape === 'saw' ? 0 : shape === 'pulse' ? 1 : clamp01(cfg.morph ?? 0.5);
  const basePw = clamp(cfg.pulseWidth ?? 0.5, 0.05, 0.95);
  const baseSubMix = clamp01(cfg.subMix ?? 0.25);
  const subRatio = pow(2, clamp(Math.round(cfg.subOctave ?? -1), -2, 0));

  const topology: FilterTopology = cfg.filterTopology ?? 'ladder4';
  const filterMode: SynthV2FilterMode = cfg.filterMode ?? 'lp24';
  const baseCutoffHz = clamp(cfg.cutoffHz ?? 1100, 30, 18000);
  const filterEnvHz = clamp(cfg.filterEnvHz ?? 6000, 0, 18000);
  const baseRes = clamp01(cfg.resonance ?? 0.25);
  const baseDrive = clamp(cfg.drive ?? 0.4, 0, 4);
  const oversample2x = cfg.oversample2x === true;
  const keyTrack = clamp01(cfg.keyTrack ?? 0.5);
  const basePan = isMonoNote ? 0 : clamp(cfg.pan ?? 0, -1, 1);
  const baseGain = clamp(cfg.gain ?? 0.48, 0.01, 2.0);

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.22 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const artBright = note.art === NOTE_ART_CODE.accent ? 1.3 : note.art === NOTE_ART_CODE.ghost ? 0.6 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
  const noteSamples = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));
  const ampEnv = envFromSecs(cfg, sr, { attackSec: 0.008, decaySec: 0.24, sustain: 0.78, releaseSec: 0.22 }, cfg.ampMseg);
  const filtEnv = envFromSecs(
    { attackSec: cfg.filterAttackSec, decaySec: cfg.filterDecaySec, sustain: cfg.filterSustain, releaseSec: cfg.filterReleaseSec },
    sr, { attackSec: 0.006, decaySec: 0.32, sustain: 0.4, releaseSec: 0.22 }, cfg.filterMseg,
  );
  const totalLen = noteSamples + Math.max(ampEnv.rel, 1);

  // Voice layout: detune offsets, start phases, mid/side gains.
  const offsets = computeSupersawDetuneOffsets(numVoices, cfg.detuneCurve ?? 'jp8k');
  const phases = new Float64Array(numVoices);
  const ratios = new Float64Array(numVoices);
  const gMid = new Float64Array(numVoices);
  const gSide = new Float64Array(numVoices);
  const hpS = new Float64Array(numVoices);
  const rng = new Xoshiro128((note.seed >>> 0) || 1);
  const randomPhase = (cfg.phaseMode ?? 'random') === 'random';
  const centerIdx = numVoices % 2 === 1 ? (numVoices - 1) / 2 : -1;
  let gainSumSq = 0;
  for (let v = 0; v < numVoices; v++) {
    const isCenter = v === centerIdx;
    phases[v] = randomPhase ? rng.nextFloat() : isCenter ? 0 : v / numVoices;
    ratios[v] = pow(2, (offsets[v] * detuneCents) / 1200);
    const vg = isCenter || numVoices === 1 ? 1.0 : mixCenter;
    gMid[v] = vg;
    gSide[v] = isCenter ? 0 : vg * offsets[v] * spread;
    gainSumSq += vg * vg;
  }
  const normScale = 1 / Math.sqrt(Math.max(1, gainSumSq));
  const voiceHpG = onePoleHpG(0.85 * f0, sr);
  const sideHpG = onePoleHpG(SUPERSAW_V2_SIDE_HPF_HZ, sr);

  const mm = createModMatrix(cfg.lfos, cfg.modRoutes, cfg.macros, note.seed, 0x45d9f3b, sr, ctx);
  const routes = mm.routes;
  const hasRoutes = routes.length > 0;
  const hasLfos = mm.lfoStates.length > 0;
  const pb = note.pitchBend !== undefined && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const tb = note.timbre !== undefined && note.timbre.length > 0 ? note.timbre : undefined;
  const frame: ModFrame = { envAmp: 0, envFilt: 0, vel01, keyTrack01, tension, bendNorm: 0, timbre: 0, absSample: note.start };

  const keyTrackMul = pow(2, (keyTrack01 - 0.5) * 2.0 * keyTrack);
  const velBright = 0.45 + 0.55 * vel01;
  const fM = createFilterV2State();
  const fS = createFilterV2State();
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const invNote = 1 / noteSamples;
  let spq = 24000;
  let subPhase = 0;
  let sideHp1 = 0;
  let sideHp2 = 0;
  const basePanL = panGain(basePan, false);
  const basePanR = panGain(basePan, true);

  for (let i = 0; i < totalLen; i++) {
    const absSample = note.start + i;
    const uNote = clamp01(i * invNote);
    const envA = evalEnvV2(ampEnv, i, noteSamples);
    const envF = evalEnvV2(filtEnv, i, noteSamples);
    if (hasLfos) {
      if (i % SPQ_REFRESH === 0 && ctx.spqAt) spq = ctx.spqAt(absSample);
      stepModLfos(mm, sr, spq, absSample);
    }
    const bendCents = pb ? evalMseg(pb, uNote) : 0;
    const timbre = tb ? clamp01(evalMseg(tb, uNote)) : 0;

    let mCut = 0;
    let mRes = 0;
    let mPitch = bendCents;
    let mDet = 0;
    let mSide = 0;
    let mDrive = 0;
    let mSub = 0;
    let mGain = 0;
    let mPan = 0;
    let mPw = 0;
    let mMorph = 0;
    if (hasRoutes) {
      frame.envAmp = envA;
      frame.envFilt = envF;
      frame.bendNorm = clamp(bendCents / 200, -1, 1);
      frame.timbre = timbre;
      frame.absSample = absSample;
      for (let k = 0; k < routes.length; k++) {
        const rt = routes[k];
        const d = evalRoute(mm, rt, frame);
        const t = rt.target;
        if (t === 'cutoff') mCut += d;
        else if (t === 'resonance') mRes += d;
        else if (t === 'pitch') mPitch += d;
        else if (t === 'detune') mDet += d;
        else if (t === 'spread') mSide += d;
        else if (t === 'drive') mDrive += d;
        else if (t === 'sub_mix') mSub += d;
        else if (t === 'gain' || t === 'amp') mGain += d;
        else if (t === 'pan') mPan += d;
        else if (t === 'pulse_width') mPw += d;
        else if (t === 'morph') mMorph += d;
      }
      if (mDet !== 0) {
        const det = clamp(detuneCents * Math.max(0, 1 + mDet), 0, SUPERSAW_V2_MAX_DETUNE_CENTS);
        for (let v = 0; v < numVoices; v++) ratios[v] = pow(2, (offsets[v] * det) / 1200);
      }
    }

    const fNow = mPitch !== 0 ? f0 * pow(2, mPitch / 1200) : f0;
    const morph = mMorph !== 0 ? clamp01(baseMorph + mMorph) : baseMorph;
    const pw = mPw !== 0 ? clamp(basePw + mPw, 0.05, 0.95) : basePw;
    let sumM = 0;
    let sumS = 0;
    for (let v = 0; v < numVoices; v++) {
      const dt = clamp((fNow * ratios[v]) / sr, 1e-7, 0.45);
      let ph = phases[v] + dt;
      if (ph >= 1) ph -= 1;
      phases[v] = ph;
      let osc = morph < 1 ? (1 - morph) * (2 * ph - 1 - polyBlep(ph, dt)) : 0;
      if (morph > 0) {
        let ps = ph - pw;
        if (ps < 0) ps += 1;
        osc += morph * ((ph < pw ? 1 : -1) + polyBlep(ph, dt) - polyBlep(ps, dt));
      }
      if (voiceHpf) {
        const vv = (osc - hpS[v]) * voiceHpG;
        const lp = vv + hpS[v];
        hpS[v] = lp + vv;
        osc -= lp;
      }
      sumM += osc * gMid[v];
      sumS += osc * gSide[v];
    }
    sumM *= normScale;
    sumS *= normScale;

    // Side: 12 dB/oct HPF at 220 Hz (two cascaded TPT one-poles), then sideScale width.
    const sideNow = isMonoNote ? 0 : clamp(baseSide + mSide, 0, SUPERSAW_V2_MAX_SIDE_SCALE);
    let side = 0;
    if (sideNow > 0) {
      const v1 = (sumS - sideHp1) * sideHpG;
      const lp1 = v1 + sideHp1;
      sideHp1 = lp1 + v1;
      const h1 = sumS - lp1;
      const v2 = (h1 - sideHp2) * sideHpG;
      const lp2 = v2 + sideHp2;
      sideHp2 = lp2 + v2;
      side = (h1 - lp2) * sideNow;
    }

    const rawFc = (baseCutoffHz * keyTrackMul + filterEnvHz * envF * velBright * artBright) * (1 + timbre * 1.4);
    const fc = clamp(mCut !== 0 ? rawFc * pow(2, mCut) : rawFc, 30, sr * 0.44);
    const res = clamp01(baseRes + mRes);
    const drv = clamp(baseDrive + mDrive, 0, 4);
    let yM = stepFilterV2(fM, sumM, fc, res, drv, sr, topology, filterMode, oversample2x);
    const yS = sideNow > 0 ? stepFilterV2(fS, side, fc, res, drv, sr, topology, filterMode, oversample2x) : 0;

    const effSub = clamp01(baseSubMix + mSub);
    if (effSub > 1e-6) {
      subPhase += (TAU * fNow * subRatio) / sr;
      if (subPhase >= TAU) subPhase -= TAU;
      yM += sin(subPhase) * effSub * 0.65;
    }

    const amp = envA * vel01 * artAmp * baseGain * Math.max(0, 1 + mGain);
    const pl = mPan !== 0 && !isMonoNote ? panGain(basePan + mPan, false) : basePanL;
    const pr = mPan !== 0 && !isMonoNote ? panGain(basePan + mPan, true) : basePanR;
    l[i] = (yM + yS) * amp * pl;
    r[i] = (yM - yS) * amp * pr;
  }

  applyDcBlockInPlace(l, 20, sr);
  applyDcBlockInPlace(r, 20, sr);
  applyCosineTailFadeInPlace(l, r, Math.min(Math.round(0.008 * sr), Math.floor(totalLen * 0.25)));
  return { start: note.start, l, r };
}

/** Polyphonic track render: each note through `render`, summed into one buffer at `notes[0..].start`. */
export function renderNotesSummed(
  notes: readonly CompiledNote[],
  render: (n: CompiledNote) => Voice,
): Voice {
  if (notes.length === 0) return { start: 0, l: new Float64Array(1), r: new Float64Array(1) };
  const voices = notes.map(render);
  let start = voices[0].start;
  let end = 0;
  for (const v of voices) {
    if (v.start < start) start = v.start;
    if (v.start + v.l.length > end) end = v.start + v.l.length;
  }
  const l = new Float64Array(Math.max(1, end - start));
  const r = new Float64Array(l.length);
  for (const v of voices) {
    const o = v.start - start;
    for (let i = 0; i < v.l.length; i++) {
      l[o + i] += v.l[i];
      r[o + i] += v.r[i];
    }
  }
  return { start, l, r };
}

export const supersawV2Instrument: Instrument<SupersawV2Patch> = {
  kind: 'supersaw_v2',
  version: 2,
  renderNote: renderSupersawV2Note,
};
