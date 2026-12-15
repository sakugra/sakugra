/**
 * Flagship 11-Octave Mipmapped Wavetable Synth in Float64 (`wavetable.ts`).
 *
 *  - Banks from legacy presets, vaulted harmonic recipes (`bank: '<recipe id>'` or inline `recipe`),
 *    or bespoke external `.wt`/`.wav` bytes (`external`, SHA-256 pinned in `wavetablePatchReceipt`)
 *  - Cubic Hermite phase interpolation, linear frame `morph` (`wtPos` in `[0..1]`)
 *  - In-loop phase warp `none | bend | sync | fm | fold` (mip picked from the warped bandwidth)
 *  - Optional post ADAA wavefolder (`fold`), 1..16-voice unison with detune curves + phase modes,
 *    mid/side width (220 Hz side HPF, `sideScale <= 0.75`) and a strictly mono sine sub
 *  - Dual ADSR/MSEG envelopes, `LfoSpec[]` + `ModRoute[]` + `NoteCtx.modAt`/`spqAt`, MPE
 *    `pitchBend`/`timbre`, and the `'svf2' | 'ladder4'` filter
 *
 * Pure `detMath` only; closure-free inner sample loop; no `node:*` imports.
 */
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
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
import { createWavefoldState, stepWavefold } from '../dsp/wavefolder.ts';
import { applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import {
  SUPERSAW_V2_MAX_DETUNE_CENTS,
  SUPERSAW_V2_MAX_SIDE_SCALE,
  SUPERSAW_V2_MAX_VOICES,
  SUPERSAW_V2_SIDE_HPF_HZ,
  computeSupersawDetuneOffsets,
  panGain,
  type UnisonPhaseMode,
} from './supersawV2.ts';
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
import {
  applyPhaseWarp,
  buildWavetableBankFromBytes,
  buildWavetableBankFromRecipe,
  getWavetableBank,
  phaseWarpBandwidth,
  sampleWavetableMip,
  wavetableBankReceipt,
  type ExternalWavetableRef,
  type WavetableBank,
  type WavetableBankReceipt,
  type WavetableRecipe,
  type WavetableWarpMode,
} from './wavetableBank.ts';

export interface WavetablePatch {
  /** Legacy preset id (`chrome_glass`, ...) or vaulted recipe id (`hyper_saw_morph`, ...). */
  readonly bank?: string;
  /** Inline vaulted harmonic recipe (the `recipe` field of `vault/music/wavetables/*.json`). */
  readonly recipe?: WavetableRecipe;
  /** Bespoke external `.wt`/`.wav` single-cycle bank (`bespoke: true`, SHA-256 pinned). */
  readonly external?: ExternalWavetableRef;
  /** Initial wavetable morph position in `[0..1]`. */
  readonly wtPos?: number;
  /** Filter-envelope sweep added to `wtPos`. */
  readonly wtEnvAmount?: number;
  readonly warpMode?: WavetableWarpMode;
  readonly warpAmount?: number;
  /** Modulator ratio for `warpMode: 'fm'` (default `2`). */
  readonly fmRatio?: number;
  /** Post ADAA wavefolder amount `[0..6]` (default `0`). */
  readonly fold?: number;
  readonly foldBias?: number;
  readonly voices?: number;
  readonly detuneCents?: number;
  readonly detuneCurve?: UnisonDetuneCurve;
  readonly phaseMode?: UnisonPhaseMode;
  readonly spread?: number;
  readonly sideScale?: number;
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
  readonly ampMseg?: readonly MsegPoint[];
  readonly filterMseg?: readonly MsegPoint[];
  readonly keyTrack?: number;
  readonly lfos?: readonly LfoSpec[];
  readonly modRoutes?: readonly ModRoute[];
  readonly macros?: readonly [number, number, number, number];
  readonly pan?: number;
  readonly gain?: number;
}

const RECIPE_BANKS = new Map<string, WavetableBank>();

/** Resolve the patch's bank: `external` > inline `recipe` > `bank` id (default `chrome_glass`). */
export function resolveWavetableBank(patch: Readonly<WavetablePatch>): WavetableBank {
  if (patch.external) return buildWavetableBankFromBytes(patch.external);
  if (patch.recipe) {
    const key = JSON.stringify(patch.recipe);
    let bank = RECIPE_BANKS.get(key);
    if (!bank) {
      bank = buildWavetableBankFromRecipe(patch.recipe);
      RECIPE_BANKS.set(key, bank);
    }
    return bank;
  }
  return getWavetableBank(patch.bank ?? 'chrome_glass');
}

/** Render receipt for the bank a patch uses (`bespoke` + `sha256` for external banks). */
export function wavetablePatchReceipt(patch: Readonly<WavetablePatch>): WavetableBankReceipt {
  return wavetableBankReceipt(resolveWavetableBank(patch));
}

const SPQ_REFRESH = 256;

function renderWavetableNote(note: CompiledNote, patch: Readonly<WavetablePatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const { vel01, keyTrack01, tension } = noteModInputs(note, ctx);
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const bank = resolveWavetableBank(patch);
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const isMonoNote = f0 < (patch.monoBelowHz ?? 90);

  const numVoices = clamp(Math.round(patch.voices ?? 3), 1, SUPERSAW_V2_MAX_VOICES);
  const detuneCents = clamp(patch.detuneCents ?? 14, 0, SUPERSAW_V2_MAX_DETUNE_CENTS);
  const spread = clamp01(patch.spread ?? 0.8);
  const baseSide = isMonoNote ? 0 : clamp(patch.sideScale ?? 0.5, 0, SUPERSAW_V2_MAX_SIDE_SCALE);
  const baseWtPos = clamp01(patch.wtPos ?? 0.25);
  const wtEnvAmount = clamp(patch.wtEnvAmount ?? 0.45, -1, 1);
  const warpMode: WavetableWarpMode = patch.warpMode ?? 'none';
  const baseWarp = clamp01(patch.warpAmount ?? 0);
  const fmRatio = clamp(patch.fmRatio ?? 2, 0.5, 8);
  const baseFold = clamp(patch.fold ?? 0, 0, 6);
  const foldBias = clamp(patch.foldBias ?? 0, -1, 1);
  const baseSubMix = clamp01(patch.subMix ?? 0.2);
  const subRatio = pow(2, clamp(Math.round(patch.subOctave ?? -1), -2, 0));

  const topology: FilterTopology = patch.filterTopology ?? 'ladder4';
  const filterMode: SynthV2FilterMode = patch.filterMode ?? 'lp24';
  const baseCutoffHz = clamp(patch.cutoffHz ?? 1400, 30, 18000);
  const filterEnvHz = clamp(patch.filterEnvHz ?? 5200, 0, 18000);
  const baseRes = clamp01(patch.resonance ?? 0.22);
  const baseDrive = clamp(patch.drive ?? 0.25, 0, 4);
  const oversample2x = patch.oversample2x === true;
  const keyTrack = clamp01(patch.keyTrack ?? 0.5);
  const basePan = isMonoNote ? 0 : clamp(patch.pan ?? 0, -1, 1);
  const baseGain = clamp(patch.gain ?? 0.48, 0.01, 2.0);

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.22 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const artBright = note.art === NOTE_ART_CODE.accent ? 1.3 : note.art === NOTE_ART_CODE.ghost ? 0.6 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
  const noteSamples = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));
  const ampEnv = envFromSecs(patch, sr, { attackSec: 0.01, decaySec: 0.26, sustain: 0.74, releaseSec: 0.24 }, patch.ampMseg);
  const filtEnv = envFromSecs(
    { attackSec: patch.filterAttackSec, decaySec: patch.filterDecaySec, sustain: patch.filterSustain, releaseSec: patch.filterReleaseSec },
    sr, { attackSec: 0.008, decaySec: 0.3, sustain: 0.38, releaseSec: 0.24 }, patch.filterMseg,
  );
  const totalLen = noteSamples + ampEnv.rel;

  const offsets = computeSupersawDetuneOffsets(numVoices, patch.detuneCurve ?? 'jp8k');
  const phases = new Float64Array(numVoices);
  const ratios = new Float64Array(numVoices);
  const gSide = new Float64Array(numVoices);
  const rng = new Xoshiro128((note.seed >>> 0) || 1);
  const randomPhase = (patch.phaseMode ?? 'random') === 'random';
  for (let v = 0; v < numVoices; v++) {
    phases[v] = randomPhase ? rng.nextFloat() : v / numVoices;
    ratios[v] = pow(2, (offsets[v] * detuneCents) / 1200);
    gSide[v] = offsets[v] * spread;
  }
  const normScale = 1 / Math.sqrt(numVoices);
  const sideHpG = onePoleHpG(SUPERSAW_V2_SIDE_HPF_HZ, sr);

  const mm = createModMatrix(patch.lfos, patch.modRoutes, patch.macros, note.seed, 0x517cc1b7, sr, ctx);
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
  const wfM = createWavefoldState();
  const wfS = createWavefoldState();
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const invNote = 1 / noteSamples;
  const basePanL = panGain(basePan, false);
  const basePanR = panGain(basePan, true);
  let spq = 24000;
  let subPhase = 0;
  let sideHp1 = 0;
  let sideHp2 = 0;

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

    let mWt = 0;
    let mWarp = 0;
    let mFold = 0;
    let mCut = 0;
    let mRes = 0;
    let mPitch = bendCents;
    let mDet = 0;
    let mSide = 0;
    let mDrive = 0;
    let mSub = 0;
    let mGain = 0;
    let mPan = 0;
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
        if (t === 'wt_pos' || t === 'morph') mWt += d;
        else if (t === 'warp' || t === 'pulse_width') mWarp += d;
        else if (t === 'fold') mFold += d;
        else if (t === 'cutoff') mCut += d;
        else if (t === 'resonance') mRes += d;
        else if (t === 'pitch') mPitch += d;
        else if (t === 'detune') mDet += d;
        else if (t === 'spread') mSide += d;
        else if (t === 'drive') mDrive += d;
        else if (t === 'sub_mix') mSub += d;
        else if (t === 'gain' || t === 'amp') mGain += d;
        else if (t === 'pan') mPan += d;
      }
      if (mDet !== 0) {
        const det = clamp(detuneCents * Math.max(0, 1 + mDet), 0, SUPERSAW_V2_MAX_DETUNE_CENTS);
        for (let v = 0; v < numVoices; v++) ratios[v] = pow(2, (offsets[v] * det) / 1200);
      }
    }

    const fNow = mPitch !== 0 ? f0 * pow(2, mPitch / 1200) : f0;
    const morphNow = clamp01(baseWtPos + wtEnvAmount * envF + timbre * 0.5 + mWt);
    const warpNow = clamp01(baseWarp + mWarp);
    const bw = phaseWarpBandwidth(warpMode, warpNow, fmRatio);
    const foldNow = clamp(baseFold + mFold, 0, 6);

    let sumM = 0;
    let sumS = 0;
    for (let v = 0; v < numVoices; v++) {
      const fv = fNow * ratios[v];
      const dt = clamp(fv / sr, 1e-7, 0.45);
      let ph = phases[v] + dt;
      if (ph >= 1) ph -= 1;
      phases[v] = ph;
      const wph = warpMode === 'none' ? ph : applyPhaseWarp(ph, warpMode, warpNow, fmRatio);
      const s = sampleWavetableMip(bank, wph, morphNow, fv * bw);
      sumM += s;
      sumS += s * gSide[v];
    }
    sumM *= normScale;
    sumS *= normScale;

    if (foldNow > 1e-6) {
      sumM = stepWavefold(wfM, sumM, foldNow, foldBias);
      sumS = stepWavefold(wfS, sumS, foldNow, 0);
    }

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

    const rawFc = (baseCutoffHz * keyTrackMul + filterEnvHz * envF * velBright * artBright) * (1 + timbre * 0.8);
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

export const wavetableInstrument: Instrument<WavetablePatch> = {
  kind: 'wavetable',
  version: 2,
  renderNote: renderWavetableNote,
};
