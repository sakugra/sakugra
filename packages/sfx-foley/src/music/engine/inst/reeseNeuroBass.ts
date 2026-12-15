/**
 * Deterministic Split-Band Reese & Dark Cinematic Bass in Float64 (`reeseNeuroBass.ts`).
 *
 * Architecture:
 *  - Phase-locked mono sine/triangle sub (< 100 Hz LPF, strictly mono L === R, `subMix`)
 *  - Detuned stereo PolyBLEP saw/pulse mid-high layer (> 120 Hz HPF)
 *  - Dual moving RBJ notch biquads (`notch_hz` ModRoute + internal LFO sweep)
 *  - Soft first-order ADAA `tanh` saturation (`stepAdaaTanh`) + ZDF ladder tone shaper
 *  - Post-saturation 135 Hz side HPF guaranteeing sub-100 Hz mono phase coherence
 *
 * Pure `@sakugra/contracts` `detMath`; closure-free hot loop; zero `node:*` imports.
 */
import {
  NOTE_ART_CODE, SAMPLE_RATE, TAU, Xoshiro128, clamp, clamp01, cos, evalMseg, pow, sin,
  type CompiledNote, type Instrument, type LfoSpec, type ModRoute, type MsegPoint, type NoteCtx, type Voice,
} from '@sakugra/contracts';
import { createLadderZdfState, stepLadderZdf } from '../dsp/ladderZdf.ts';
import { createAdaaTanhState, stepAdaaTanh } from '../fx/adaa.ts';
import { applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import { computeSupersawDetuneOffsets, panGain } from './supersawV2.ts';
import {
  createModMatrix, envFromSecs, evalEnvV2, evalRoute, noteModInputs, onePoleHpG, stepModLfos, stepSvf2,
  type ModFrame, type Svf2State,
} from './synthV2Common.ts';

export type ReeseNeuroBassPreset = 'refraction_reese' | 'gesaffelstein_growl' | 'sub_monolith';

export interface ReeseNeuroBassPatch {
  readonly preset?: ReeseNeuroBassPreset;
  readonly voices?: number;
  readonly detuneCents?: number;
  readonly oscMorph?: number;
  readonly pulseWidth?: number;
  readonly subMix?: number;
  readonly subTriBlend?: number;
  readonly subOctave?: number;
  readonly notchHz?: number;
  readonly notch2Ratio?: number;
  readonly notchQ?: number;
  readonly notchSweepRateHz?: number;
  readonly notchSweepOct?: number;
  readonly adaaDrive?: number;
  readonly adaaBias?: number;
  readonly cutoffHz?: number;
  readonly filterEnvHz?: number;
  readonly resonance?: number;
  readonly spread?: number;
  readonly sideScale?: number;
  readonly keyTrack?: number;
  readonly attackSec?: number;
  readonly decaySec?: number;
  readonly sustain?: number;
  readonly releaseSec?: number;
  readonly filterAttackSec?: number;
  readonly filterDecaySec?: number;
  readonly filterSustain?: number;
  readonly filterReleaseSec?: number;
  readonly ampMseg?: readonly MsegPoint[];
  readonly filterMseg?: readonly MsegPoint[];
  readonly lfos?: readonly LfoSpec[];
  readonly modRoutes?: readonly ModRoute[];
  readonly macros?: readonly [number, number, number, number];
  readonly pan?: number;
  readonly gain?: number;
}

export const REESE_NEURO_BASS_PRESETS: Readonly<Record<ReeseNeuroBassPreset, ReeseNeuroBassPatch>> = {
  refraction_reese: {
    voices: 5, detuneCents: 26, oscMorph: 0.25, pulseWidth: 0.45, subMix: 0.58, subTriBlend: 0.08, subOctave: 0,
    notchHz: 460, notch2Ratio: 2.35, notchQ: 2.6, notchSweepRateHz: 0.48, notchSweepOct: 1.35,
    adaaDrive: 1.4, adaaBias: 0.06, cutoffHz: 1850, filterEnvHz: 2600, resonance: 0.28, spread: 0.85, sideScale: 0.62, keyTrack: 0.35,
    attackSec: 0.018, decaySec: 0.38, sustain: 0.85, releaseSec: 0.3, filterAttackSec: 0.025, filterDecaySec: 0.42, filterSustain: 0.42, gain: 0.56,
  },
  gesaffelstein_growl: {
    voices: 3, detuneCents: 18, oscMorph: 0.68, pulseWidth: 0.34, subMix: 0.44, subTriBlend: 0.35, subOctave: 0,
    notchHz: 780, notch2Ratio: 1.85, notchQ: 2.2, notchSweepRateHz: 1.15, notchSweepOct: 1.05,
    adaaDrive: 1.6, adaaBias: 0.14, cutoffHz: 3200, filterEnvHz: 4400, resonance: 0.38, spread: 0.68, sideScale: 0.52, keyTrack: 0.45,
    attackSec: 0.006, decaySec: 0.24, sustain: 0.82, releaseSec: 0.18, filterAttackSec: 0.005, filterDecaySec: 0.28, filterSustain: 0.48, gain: 0.54,
  },
  sub_monolith: {
    voices: 3, detuneCents: 11, oscMorph: 0.0, pulseWidth: 0.5, subMix: 0.88, subTriBlend: 0.0, subOctave: 0,
    notchHz: 280, notch2Ratio: 2.0, notchQ: 1.6, notchSweepRateHz: 0.22, notchSweepOct: 0.55,
    adaaDrive: 0.85, adaaBias: 0.02, cutoffHz: 560, filterEnvHz: 850, resonance: 0.18, spread: 0.22, sideScale: 0.18, keyTrack: 0.2,
    attackSec: 0.024, decaySec: 0.45, sustain: 0.9, releaseSec: 0.36, filterAttackSec: 0.02, filterDecaySec: 0.42, filterSustain: 0.3, gain: 0.62,
  },
};

const MAX_VOICES = 9;
const SPQ_REFRESH = 256;
const SUB_LPF_HZ = 100;
const MID_HPF_HZ = 130;
const SIDE_HPF_HZ = 145;

interface NotchState {
  z1: number;
  z2: number;
}

function stepNotch(st: NotchState, x: number, fc: number, q: number, sr: number): number {
  const w0 = (TAU * clamp(fc, 35, sr * 0.44)) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * Math.max(0.5, q));
  const invA0 = 1 / (1 + alpha);
  const b0 = invA0;
  const b1 = -2 * cw * invA0;
  const a2 = (1 - alpha) * invA0;
  const y = b0 * x + st.z1;
  st.z1 = b1 * x - b1 * y + st.z2;
  st.z2 = b0 * x - a2 * y;
  return y;
}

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

export function renderReeseNeuroBassNote(note: CompiledNote, patch: Readonly<ReeseNeuroBassPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const { vel01, keyTrack01, tension } = noteModInputs(note, ctx);
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const cfg: ReeseNeuroBassPatch = patch.preset ? { ...REESE_NEURO_BASS_PRESETS[patch.preset], ...patch } : patch;
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);

  const numVoices = clamp(Math.round(cfg.voices ?? 5), 1, MAX_VOICES);
  const detuneCents = clamp(cfg.detuneCents ?? 24, 0, 80);
  const baseMorph = clamp01(cfg.oscMorph ?? 0.25);
  const basePw = clamp(cfg.pulseWidth ?? 0.45, 0.08, 0.92);
  const baseSubMix = clamp01(cfg.subMix ?? 0.55);
  const subTriBlend = clamp01(cfg.subTriBlend ?? 0.1);
  const subRatio = pow(2, clamp(Math.round(cfg.subOctave ?? 0), -2, 0));

  const baseNotchHz = clamp(cfg.notchHz ?? 460, 60, 12000);
  const notch2Ratio = clamp(cfg.notch2Ratio ?? 2.2, 1.1, 6.0);
  const notchQ = clamp(cfg.notchQ ?? 2.5, 0.6, 10.0);
  const notchSweepRate = clamp(cfg.notchSweepRateHz ?? 0.5, 0, 12);
  const notchSweepOct = clamp(cfg.notchSweepOct ?? 1.2, 0, 3.0);

  const adaaDrive = clamp(cfg.adaaDrive ?? 1.4, 0, 4.0);
  const adaaBias = clamp(cfg.adaaBias ?? 0.06, -0.4, 0.4);
  const baseCutoffHz = clamp(cfg.cutoffHz ?? 1850, 60, 18000);
  const filterEnvHz = clamp(cfg.filterEnvHz ?? 2600, 0, 16000);
  const baseRes = clamp01(cfg.resonance ?? 0.28);
  const spread = clamp01(cfg.spread ?? 0.8);
  const baseSide = clamp(cfg.sideScale ?? 0.55, 0, 0.75);
  const keyTrack = clamp01(cfg.keyTrack ?? 0.35);
  const basePan = clamp(cfg.pan ?? 0, -1, 1);
  const baseGain = clamp(cfg.gain ?? 0.56, 0.01, 2.0);

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.2 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const artBright = note.art === NOTE_ART_CODE.accent ? 1.25 : note.art === NOTE_ART_CODE.ghost ? 0.65 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
  const noteSamples = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));

  const ampEnv = envFromSecs(cfg, sr, { attackSec: 0.015, decaySec: 0.36, sustain: 0.85, releaseSec: 0.28 }, cfg.ampMseg);
  const filtEnv = envFromSecs(
    { attackSec: cfg.filterAttackSec, decaySec: cfg.filterDecaySec, sustain: cfg.filterSustain, releaseSec: cfg.filterReleaseSec },
    sr,
    { attackSec: 0.02, decaySec: 0.4, sustain: 0.4, releaseSec: 0.25 },
    cfg.filterMseg,
  );
  const totalLen = noteSamples + Math.max(1, ampEnv.rel);

  const offsets = computeSupersawDetuneOffsets(numVoices, 'jp8k');
  const phases = new Float64Array(numVoices);
  const ratios = new Float64Array(numVoices);
  const gSide = new Float64Array(numVoices);
  const rng = new Xoshiro128((note.seed >>> 0) || 1);
  for (let v = 0; v < numVoices; v++) {
    phases[v] = rng.nextFloat();
    ratios[v] = pow(2, (offsets[v] * detuneCents) / 1200);
    gSide[v] = numVoices === 1 ? 0 : offsets[v] * spread;
  }
  const normScale = 1 / Math.sqrt(numVoices);

  const mm = createModMatrix(cfg.lfos, cfg.modRoutes, cfg.macros, note.seed, 0x3c6ef372, sr, ctx);
  const routes = mm.routes;
  const hasRoutes = routes.length > 0;
  const hasLfos = mm.lfoStates.length > 0;
  const pb = note.pitchBend !== undefined && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const tb = note.timbre !== undefined && note.timbre.length > 0 ? note.timbre : undefined;
  const frame: ModFrame = { envAmp: 0, envFilt: 0, vel01, keyTrack01, tension, bendNorm: 0, timbre: 0, absSample: note.start };

  const keyTrackMul = pow(2, (keyTrack01 - 0.5) * 2.0 * keyTrack);
  const velBright = 0.5 + 0.5 * vel01;

  const subLpf: Svf2State = { ic1: 0, ic2: 0 };
  const midHpf: Svf2State = { ic1: 0, ic2: 0 };
  const sideHpfPre: Svf2State = { ic1: 0, ic2: 0 };
  const sideHpG = onePoleHpG(SIDE_HPF_HZ, sr);
  let postSideHp1 = 0;
  let postSideHp2 = 0;

  const notch1M: NotchState = { z1: 0, z2: 0 };
  const notch2M: NotchState = { z1: 0, z2: 0 };
  const notch1S: NotchState = { z1: 0, z2: 0 };
  const notch2S: NotchState = { z1: 0, z2: 0 };
  const adaaM = createAdaaTanhState(adaaDrive, adaaBias);
  const adaaS = createAdaaTanhState(adaaDrive, adaaBias * 0.5);
  const ladM = createLadderZdfState();
  const ladS = createLadderZdfState();

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const invNote = 1 / noteSamples;
  const basePanL = panGain(basePan, false);
  const basePanR = panGain(basePan, true);

  let spq = 24000;
  let subPhase = 0;
  let notchPhase = rng.nextFloat();
  const notchInc = notchSweepRate / sr;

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

    let mNotch = 0;
    let mCut = 0;
    let mRes = 0;
    let mPitch = bendCents;
    let mDet = 0;
    let mSide = 0;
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
        if (t === 'notch_hz') mNotch += d;
        else if (t === 'cutoff') mCut += d;
        else if (t === 'resonance') mRes += d;
        else if (t === 'pitch') mPitch += d;
        else if (t === 'detune') mDet += d;
        else if (t === 'spread') mSide += d;
        else if (t === 'sub_mix') mSub += d;
        else if (t === 'gain' || t === 'amp') mGain += d;
        else if (t === 'pan') mPan += d;
        else if (t === 'pulse_width') mPw += d;
        else if (t === 'morph') mMorph += d;
      }
      if (mDet !== 0) {
        const det = clamp(detuneCents * Math.max(0, 1 + mDet), 0, 80);
        for (let v = 0; v < numVoices; v++) ratios[v] = pow(2, (offsets[v] * det) / 1200);
      }
    }

    const fNow = mPitch !== 0 ? f0 * pow(2, mPitch / 1200) : f0;
    const morph = mMorph !== 0 ? clamp01(baseMorph + mMorph) : baseMorph;
    const pw = mPw !== 0 ? clamp(basePw + mPw, 0.08, 0.92) : basePw;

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
      sumM += osc;
      sumS += osc * gSide[v];
    }
    sumM *= normScale;
    sumS *= normScale;

    // Split-band crossover: high-pass mid-high layer > 120 Hz
    const sideNow = clamp(baseSide + mSide, 0, 0.75);
    const midHp = stepSvf2(midHpf, sumM, MID_HPF_HZ, 0.7071, sr, 'hp24');
    const sideHp = sideNow > 0 ? stepSvf2(sideHpfPre, sumS * sideNow, SIDE_HPF_HZ, 0.7071, sr, 'hp24') : 0;

    // Pre-warmth ADAA -> dual moving notch biquads -> soft ADAA tail + ZDF ladder shaping
    const midDriven = stepAdaaTanh(adaaM, midHp * 1.35);
    const sideDriven = sideNow > 0 ? stepAdaaTanh(adaaS, sideHp * 1.2) : 0;

    notchPhase += notchInc;
    if (notchPhase >= 1) notchPhase -= 1;
    const lfoNotch = sin(TAU * notchPhase) * notchSweepOct;
    const fc1 = clamp(baseNotchHz * pow(2, lfoNotch + mNotch + envF * 0.45 + timbre * 0.6), 70, sr * 0.4);
    const fc2 = clamp(baseNotchHz * notch2Ratio * pow(2, -lfoNotch * 0.75 + mNotch + envF * 0.35), 90, sr * 0.42);

    let yM = stepNotch(notch2M, stepNotch(notch1M, midDriven, fc1, notchQ, sr), fc2, notchQ, sr);
    let yS = sideNow > 0 ? stepNotch(notch2S, stepNotch(notch1S, sideDriven, fc1, notchQ, sr), fc2, notchQ, sr) : 0;

    const rawFc = (baseCutoffHz * keyTrackMul + filterEnvHz * envF * velBright * artBright) * (1 + timbre * 1.1);
    const fc = clamp(mCut !== 0 ? rawFc * pow(2, mCut) : rawFc, 80, sr * 0.44);
    const res = clamp01(baseRes + mRes);
    yM = stepLadderZdf(ladM, yM, fc, res, 0.22, sr, 'lp24', false);
    if (sideNow > 0) {
      yS = stepLadderZdf(ladS, yS, fc, res, 0.1, sr, 'lp24', false);
      // Post-nonlinear safety HPF on side so < 100 Hz remains strictly mono
      const v1 = (yS - postSideHp1) * sideHpG;
      const l1 = v1 + postSideHp1;
      postSideHp1 = l1 + v1;
      const h1 = yS - l1;
      const v2 = (h1 - postSideHp2) * sideHpG;
      const l2 = v2 + postSideHp2;
      postSideHp2 = l2 + v2;
      yS = h1 - l2;
    }

    // Phase-locked mono sine/triangle sub (< 100 Hz, strictly mono L === R)
    const effSub = clamp01(baseSubMix + mSub);
    let subOut = 0;
    if (effSub > 1e-6) {
      const subDt = clamp((fNow * subRatio) / sr, 1e-7, 0.45);
      subPhase += subDt;
      if (subPhase >= 1) subPhase -= 1;
      const subSine = sin(TAU * subPhase);
      const subTri = 1 - 4 * Math.abs(subPhase - 0.5);
      const rawSub = subTriBlend > 0 ? subSine * (1 - subTriBlend) + subTri * subTriBlend : subSine;
      subOut = stepSvf2(subLpf, rawSub, SUB_LPF_HZ, 0.7071, sr, 'lp24') * effSub * 0.72;
    }

    const amp = envA * vel01 * artAmp * baseGain * Math.max(0, 1 + mGain);
    const pl = mPan !== 0 ? panGain(basePan + mPan, false) : basePanL;
    const pr = mPan !== 0 ? panGain(basePan + mPan, true) : basePanR;
    l[i] = (subOut + yM * pl + yS * pl) * amp;
    r[i] = (subOut + yM * pr - yS * pr) * amp;
  }

  applyDcBlockInPlace(l, 20, sr);
  applyDcBlockInPlace(r, 20, sr);
  applyCosineTailFadeInPlace(l, r, Math.min(Math.round(0.01 * sr), Math.floor(totalLen * 0.25)));
  return { start: note.start, l, r };
}

export const reeseNeuroBassInstrument: Instrument<ReeseNeuroBassPatch> = {
  kind: 'reese_neuro_bass',
  version: 1,
  renderNote: renderReeseNeuroBassNote,
};
