/**
 * Deterministic PolyBLEP Dual-Oscillator Analog Synthwave Lead & Pad in Float64 (`analogDriftLead.ts`).
 *
 * Features `Xoshiro128`-seeded per-voice slow analog pitch & cutoff drift, pulse-width modulation
 * (`pulse_width`), PolyBLEP oscillator hard-sync (`sync_ratio`), stereo voice spread strictly mono
 * below 180 Hz, and the 4-pole ZDF transistor ladder filter (`stepLadderZdf`) with soft drive.
 * Pure `@sakugra/contracts` `detMath`; closure-free hot loop; zero `node:*` imports.
 */
import {
  NOTE_ART_CODE, SAMPLE_RATE, TAU, Xoshiro128, clamp, clamp01, evalMseg, pow, sin,
  type CompiledNote, type Instrument, type LfoSpec, type ModRoute, type MsegPoint, type NoteCtx, type Voice,
} from '@sakugra/contracts';
import { createLadderZdfState, stepLadderZdf, type LadderFilterMode } from '../dsp/ladderZdf.ts';
import { applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import { computeSupersawDetuneOffsets, panGain } from './supersawV2.ts';
import {
  createModMatrix, envFromSecs, evalEnvV2, evalRoute, noteModInputs, stepModLfos, stepSvf2,
  type ModFrame, type Svf2State,
} from './synthV2Common.ts';

export type AnalogDriftLeadPreset = 'vangelis_brass_lead' | 'carpenter_sync_scream' | 'midnight_pwm_pad';
export type AnalogOscShape = 'saw' | 'pulse' | 'mix';

export interface AnalogDriftLeadPatch {
  readonly preset?: AnalogDriftLeadPreset;
  readonly voices?: number;
  readonly detuneCents?: number;
  readonly osc1Shape?: AnalogOscShape;
  readonly osc2Shape?: AnalogOscShape;
  readonly osc2Semitones?: number;
  readonly osc2DetuneCents?: number;
  readonly osc2Mix?: number;
  readonly pulseWidth?: number;
  readonly pwmRateHz?: number;
  readonly pwmDepth?: number;
  readonly hardSync?: boolean;
  readonly syncRatio?: number;
  readonly syncEnvAmount?: number;
  readonly pitchDriftCents?: number;
  readonly cutoffDriftOct?: number;
  readonly spread?: number;
  readonly sideScale?: number;
  readonly monoBelowHz?: number;
  readonly subMix?: number;
  readonly filterMode?: LadderFilterMode;
  readonly cutoffHz?: number;
  readonly filterEnvHz?: number;
  readonly resonance?: number;
  readonly drive?: number;
  readonly oversample2x?: boolean;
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

export const ANALOG_DRIFT_LEAD_PRESETS: Readonly<Record<AnalogDriftLeadPreset, AnalogDriftLeadPatch>> = {
  vangelis_brass_lead: {
    voices: 4, detuneCents: 14, osc1Shape: 'saw', osc2Shape: 'saw', osc2Semitones: 0, osc2DetuneCents: 7, osc2Mix: 0.72,
    pulseWidth: 0.5, pwmRateHz: 0, pwmDepth: 0, hardSync: false, syncRatio: 1, syncEnvAmount: 0,
    pitchDriftCents: 8.5, cutoffDriftOct: 0.08, spread: 0.78, sideScale: 0.55, subMix: 0.14,
    filterMode: 'lp24', cutoffHz: 420, filterEnvHz: 5600, resonance: 0.34, drive: 0.45, oversample2x: false, keyTrack: 0.5,
    attackSec: 0.038, decaySec: 0.32, sustain: 0.82, releaseSec: 0.42, filterAttackSec: 0.09, filterDecaySec: 0.48, filterSustain: 0.46, gain: 0.5,
  },
  carpenter_sync_scream: {
    voices: 2, detuneCents: 9, osc1Shape: 'saw', osc2Shape: 'saw', osc2Semitones: 0, osc2DetuneCents: 0, osc2Mix: 0.92,
    pulseWidth: 0.5, pwmRateHz: 0, pwmDepth: 0, hardSync: true, syncRatio: 2.35, syncEnvAmount: 2.25,
    pitchDriftCents: 5, cutoffDriftOct: 0.05, spread: 0.58, sideScale: 0.45, subMix: 0.22,
    filterMode: 'lp24', cutoffHz: 1850, filterEnvHz: 6800, resonance: 0.48, drive: 1.05, oversample2x: true, keyTrack: 0.65,
    attackSec: 0.004, decaySec: 0.2, sustain: 0.85, releaseSec: 0.18, filterAttackSec: 0.004, filterDecaySec: 0.26, filterSustain: 0.54, gain: 0.48,
  },
  midnight_pwm_pad: {
    voices: 4, detuneCents: 17, osc1Shape: 'pulse', osc2Shape: 'pulse', osc2Semitones: -12, osc2DetuneCents: 5, osc2Mix: 0.64,
    pulseWidth: 0.48, pwmRateHz: 0.44, pwmDepth: 0.32, hardSync: false, syncRatio: 1, syncEnvAmount: 0,
    pitchDriftCents: 11, cutoffDriftOct: 0.1, spread: 0.9, sideScale: 0.62, subMix: 0.18,
    filterMode: 'lp24', cutoffHz: 620, filterEnvHz: 2400, resonance: 0.22, drive: 0.24, oversample2x: false, keyTrack: 0.35,
    attackSec: 0.22, decaySec: 0.48, sustain: 0.86, releaseSec: 0.56, filterAttackSec: 0.28, filterDecaySec: 0.58, filterSustain: 0.52, gain: 0.46,
  },
};

const MAX_VOICES = 8;
const SPQ_REFRESH = 256;
const DRIFT_STRIDE = 16;
const SIDE_HPF_HZ = 240;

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

function evalPolyBlepOsc(ph: number, dt: number, shapeCode: number, pw: number): number {
  if (shapeCode === 0) {
    return 2 * ph - 1 - polyBlep(ph, dt);
  }
  let ps = ph - pw;
  if (ps < 0) ps += 1;
  const pulse = (ph < pw ? 1 : -1) + polyBlep(ph, dt) - polyBlep(ps, dt);
  if (shapeCode === 1) return pulse;
  const saw = 2 * ph - 1 - polyBlep(ph, dt);
  return 0.5 * (saw + pulse);
}

export function renderAnalogDriftLeadNote(note: CompiledNote, patch: Readonly<AnalogDriftLeadPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const { vel01, keyTrack01, tension } = noteModInputs(note, ctx);
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const cfg: AnalogDriftLeadPatch = patch.preset ? { ...ANALOG_DRIFT_LEAD_PRESETS[patch.preset], ...patch } : patch;
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const isMonoNote = f0 < (cfg.monoBelowHz ?? 180);

  const numVoices = clamp(Math.round(cfg.voices ?? 3), 1, MAX_VOICES);
  const detuneCents = clamp(cfg.detuneCents ?? 14, 0, 80);
  const osc1Code = (cfg.osc1Shape ?? 'saw') === 'saw' ? 0 : cfg.osc1Shape === 'pulse' ? 1 : 2;
  const osc2Code = (cfg.osc2Shape ?? 'saw') === 'saw' ? 0 : cfg.osc2Shape === 'pulse' ? 1 : 2;
  const osc2BaseMul = pow(2, (clamp(cfg.osc2Semitones ?? 0, -24, 24) * 100 + clamp(cfg.osc2DetuneCents ?? 0, -100, 100)) / 1200);
  const osc2Mix = clamp01(cfg.osc2Mix ?? 0.7);

  const basePw = clamp(cfg.pulseWidth ?? 0.5, 0.05, 0.95);
  const pwmRateHz = clamp(cfg.pwmRateHz ?? 0, 0, 8);
  const pwmDepth = clamp(cfg.pwmDepth ?? 0, 0, 0.42);
  const baseHardSync = cfg.hardSync === true;
  const baseSyncRatio = clamp(cfg.syncRatio ?? 1, 1, 12);
  const syncEnvAmount = clamp(cfg.syncEnvAmount ?? 0, 0, 8);

  const pitchDriftCents = clamp(cfg.pitchDriftCents ?? 8, 0, 40);
  const cutoffDriftOct = clamp(cfg.cutoffDriftOct ?? 0.08, 0, 0.5);
  const spread = clamp01(cfg.spread ?? 0.75);
  const baseSide = isMonoNote ? 0 : clamp(cfg.sideScale ?? 0.55, 0, 0.75);
  const baseSubMix = clamp01(cfg.subMix ?? 0.15);

  const filterMode: LadderFilterMode = cfg.filterMode ?? 'lp24';
  const baseCutoffHz = clamp(cfg.cutoffHz ?? 800, 30, 18000);
  const filterEnvHz = clamp(cfg.filterEnvHz ?? 4800, 0, 18000);
  const baseRes = clamp01(cfg.resonance ?? 0.3);
  const baseDrive = clamp(cfg.drive ?? 0.4, 0, 4);
  const oversample2x = cfg.oversample2x === true;
  const keyTrack = clamp01(cfg.keyTrack ?? 0.45);
  const basePan = isMonoNote ? 0 : clamp(cfg.pan ?? 0, -1, 1);
  const baseGain = clamp(cfg.gain ?? 0.48, 0.01, 2.0);

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.22 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const artBright = note.art === NOTE_ART_CODE.accent ? 1.28 : note.art === NOTE_ART_CODE.ghost ? 0.65 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
  const noteSamples = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));

  const ampEnv = envFromSecs(cfg, sr, { attackSec: 0.02, decaySec: 0.32, sustain: 0.8, releaseSec: 0.35 }, cfg.ampMseg);
  const filtEnv = envFromSecs(
    { attackSec: cfg.filterAttackSec, decaySec: cfg.filterDecaySec, sustain: cfg.filterSustain, releaseSec: cfg.filterReleaseSec },
    sr,
    { attackSec: 0.02, decaySec: 0.38, sustain: 0.45, releaseSec: 0.3 },
    cfg.filterMseg,
  );
  const totalLen = noteSamples + Math.max(1, ampEnv.rel);

  const offsets = computeSupersawDetuneOffsets(numVoices, 'jp8k');
  const phA = new Float64Array(numVoices);
  const phB = new Float64Array(numVoices);
  const ratios = new Float64Array(numVoices);
  const gSide = new Float64Array(numVoices);
  const pDrift = new Float64Array(numVoices);
  const cDrift = new Float64Array(numVoices);

  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x9e3779b9);
  for (let v = 0; v < numVoices; v++) {
    phA[v] = rng.nextFloat();
    phB[v] = rng.nextFloat();
    ratios[v] = pow(2, (offsets[v] * detuneCents + (rng.nextFloat() * 2 - 1) * 1.4) / 1200);
    gSide[v] = numVoices === 1 ? 0 : offsets[v] * spread;
    pDrift[v] = (rng.nextFloat() * 2 - 1) * 0.45;
    cDrift[v] = (rng.nextFloat() * 2 - 1) * 0.45;
  }
  const normScale = 1 / Math.sqrt(numVoices);
  const driftAlpha = 0.0018;
  const driftDrive = 38.0;

  const mm = createModMatrix(cfg.lfos, cfg.modRoutes, cfg.macros, note.seed, 0x6c8e9cf5, sr, ctx);
  const routes = mm.routes;
  const hasRoutes = routes.length > 0;
  const hasLfos = mm.lfoStates.length > 0;
  const pb = note.pitchBend !== undefined && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const tb = note.timbre !== undefined && note.timbre.length > 0 ? note.timbre : undefined;
  const frame: ModFrame = { envAmp: 0, envFilt: 0, vel01, keyTrack01, tension, bendNorm: 0, timbre: 0, absSample: note.start };

  const keyTrackMul = pow(2, (keyTrack01 - 0.5) * 2.0 * keyTrack);
  const velBright = 0.48 + 0.52 * vel01;
  const ladM = createLadderZdfState();
  const ladS = createLadderZdfState();
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);

  const invNote = 1 / noteSamples;
  const basePanL = panGain(basePan, false);
  const basePanR = panGain(basePan, true);
  let spq = 24000;
  let subPhase = 0;
  let pwmPhase = rng.nextFloat();
  const pwmInc = pwmRateHz / sr;
  const sideHpPre1: Svf2State = { ic1: 0, ic2: 0 };
  const sideHpPre2: Svf2State = { ic1: 0, ic2: 0 };
  const sideHpPost: Svf2State = { ic1: 0, ic2: 0 };

  for (let i = 0; i < totalLen; i++) {
    const absSample = note.start + i;
    const uNote = clamp01(i * invNote);
    const envA = evalEnvV2(ampEnv, i, noteSamples);
    const envF = evalEnvV2(filtEnv, i, noteSamples);

    if (hasLfos) {
      if (i % SPQ_REFRESH === 0 && ctx.spqAt) spq = ctx.spqAt(absSample);
      stepModLfos(mm, sr, spq, absSample);
    }
    if ((i & (DRIFT_STRIDE - 1)) === 0) {
      for (let v = 0; v < numVoices; v++) {
        pDrift[v] = clamp(pDrift[v] * (1 - driftAlpha) + driftAlpha * (rng.nextFloat() * 2 - 1) * driftDrive, -1.4, 1.4);
        cDrift[v] = clamp(cDrift[v] * (1 - driftAlpha) + driftAlpha * (rng.nextFloat() * 2 - 1) * driftDrive, -1.4, 1.4);
      }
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
    let mSync = 0;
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
        else if (t === 'sync_ratio') mSync += d;
      }
      if (mDet !== 0) {
        const det = clamp(detuneCents * Math.max(0, 1 + mDet), 0, 80);
        for (let v = 0; v < numVoices; v++) ratios[v] = pow(2, (offsets[v] * det) / 1200);
      }
    }

    pwmPhase += pwmInc;
    if (pwmPhase >= 1) pwmPhase -= 1;
    const pwmOsc = pwmDepth > 0 ? sin(TAU * pwmPhase) * pwmDepth : 0;
    const pwNow = clamp(basePw + pwmOsc + mPw, 0.05, 0.95);

    const syncRatioNow = clamp(baseSyncRatio + syncEnvAmount * envF + mSync, 1.0, 12.0);
    const useSync = baseHardSync || mSync !== 0 || baseSyncRatio > 1.001;
    const fNow = mPitch !== 0 ? f0 * pow(2, mPitch / 1200) : f0;

    let sumM = 0;
    let sumS = 0;
    let cutDriftSum = 0;
    for (let v = 0; v < numVoices; v++) {
      const driftMul = pitchDriftCents > 0 ? pow(2, (pDrift[v] * pitchDriftCents) / 1200) : 1;
      const dtA = clamp((fNow * ratios[v] * driftMul) / sr, 1e-7, 0.45);
      const dtB = clamp(dtA * osc2BaseMul * (useSync ? syncRatioNow : 1), 1e-7, 0.45);

      let pA = phA[v] + dtA;
      let pB = phB[v] + dtB;
      let syncBlep = 0;
      if (pA >= 1) {
        pA -= 1;
        if (useSync) {
          const mu = pA / dtA;
          const pBReset = clamp01(phB[v] + (1 - mu) * dtB);
          pB = mu * dtB;
          if (pB >= 1) pB -= 1;
          syncBlep = -pBReset * polyBlep(pA, dtA);
        }
      } else if (pB >= 1) {
        pB -= 1;
      }
      if (pB >= 1) pB -= 1;
      phA[v] = pA;
      phB[v] = pB;

      const o1 = evalPolyBlepOsc(pA, dtA, osc1Code, pwNow);
      const o2 = evalPolyBlepOsc(pB, dtB, osc2Code, pwNow) + syncBlep;
      const mix = (o1 + o2 * osc2Mix) / (1 + osc2Mix);
      sumM += mix;
      sumS += mix * gSide[v];
      cutDriftSum += cDrift[v];
    }
    sumM *= normScale;
    sumS *= normScale;

    // Strictly mono below 180 Hz: 24 dB/oct SVF high-pass on side channel before + 12 dB/oct after ladder
    const sideNow = isMonoNote ? 0 : clamp(baseSide + mSide, 0, 0.75);
    let side = 0;
    if (sideNow > 0) {
      const h1 = stepSvf2(sideHpPre1, sumS, SIDE_HPF_HZ, 0.7071, sr, 'hp24');
      side = stepSvf2(sideHpPre2, h1, SIDE_HPF_HZ, 0.7071, sr, 'hp24') * sideNow;
    }

    const avgCutDrift = (cutDriftSum / numVoices) * cutoffDriftOct;
    const rawFc = (baseCutoffHz * keyTrackMul + filterEnvHz * envF * velBright * artBright) * (1 + timbre * 1.1);
    const fc = clamp(rawFc * pow(2, mCut + avgCutDrift), 30, sr * 0.44);
    const res = clamp01(baseRes + mRes);
    const drv = clamp(baseDrive + mDrive, 0, 4);

    let yM = stepLadderZdf(ladM, sumM, fc, res, drv, sr, filterMode, oversample2x);
    let yS = sideNow > 0 ? stepLadderZdf(ladS, side, fc, res, drv, sr, filterMode, oversample2x) : 0;
    if (sideNow > 0) yS = stepSvf2(sideHpPost, yS, SIDE_HPF_HZ, 0.7071, sr, 'hp24');

    const effSub = clamp01(baseSubMix + mSub);
    if (effSub > 1e-6) {
      subPhase += (TAU * fNow * 0.5) / sr;
      if (subPhase >= TAU) subPhase -= TAU;
      yM += sin(subPhase) * effSub * 0.55;
    }

    const amp = envA * vel01 * artAmp * baseGain * Math.max(0, 1 + mGain);
    const pl = mPan !== 0 && !isMonoNote ? panGain(basePan + mPan, false) : basePanL;
    const pr = mPan !== 0 && !isMonoNote ? panGain(basePan + mPan, true) : basePanR;
    l[i] = (yM + yS) * amp * pl;
    r[i] = (yM - yS) * amp * pr;
  }

  applyDcBlockInPlace(l, 20, sr);
  applyDcBlockInPlace(r, 20, sr);
  applyCosineTailFadeInPlace(l, r, Math.min(Math.round(0.01 * sr), Math.floor(totalLen * 0.25)));
  return { start: note.start, l, r };
}

export const analogDriftLeadInstrument: Instrument<AnalogDriftLeadPatch> = {
  kind: 'analog_drift_lead',
  version: 1,
  renderNote: renderAnalogDriftLeadNote,
};
