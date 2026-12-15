/**
 * Deterministic 4-Operator Cinema FM Synthesizer in Float64 (`fmCinema.ts`).
 *
 * Supports `'bell_parallel'`, `'stack_dark'`, and `'dual_carrier'` phase-modulation algorithms,
 * per-operator ratio/level/ADSR/velocity scaling, stereo spread above `monoBelowHz`, optional
 * mono sub and ZDF/SVF post-filter, and `ModRoute` (`fm_index`, `cutoff`, `amp`, `pitch`, etc.).
 * Pure `@sakugra/contracts` `detMath`; closure-free hot sample loop; zero `node:*` imports.
 */
import {
  NOTE_ART_CODE, SAMPLE_RATE, TAU, clamp, clamp01, evalMseg, pow, sin,
  type CompiledNote, type Instrument, type LfoSpec, type ModRoute, type MsegPoint, type NoteCtx, type Voice,
} from '@sakugra/contracts';
import { applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import { panGain } from './supersawV2.ts';
import {
  createFilterV2State, createModMatrix, envFromSecs, evalEnvV2, evalRoute, noteModInputs, onePoleHpG,
  stepFilterV2, stepModLfos, type EnvV2, type FilterTopology, type ModFrame, type SynthV2FilterMode,
} from './synthV2Common.ts';

export type FmCinemaAlgorithm = 'bell_parallel' | 'stack_dark' | 'dual_carrier';
export type FmCinemaPreset = 'blade_glass_bell' | 'darksynth_metal_lead' | 'obsidian_fm_bass';

export interface FmOpSpec {
  readonly ratio?: number;
  readonly level?: number;
  readonly detuneCents?: number;
  readonly feedback?: number;
  readonly attackSec?: number;
  readonly decaySec?: number;
  readonly sustain?: number;
  readonly releaseSec?: number;
  readonly velScale?: number;
}

export interface FmCinemaPatch {
  readonly preset?: FmCinemaPreset;
  readonly algorithm?: FmCinemaAlgorithm;
  readonly ops?: readonly [FmOpSpec?, FmOpSpec?, FmOpSpec?, FmOpSpec?];
  readonly fmIndex?: number;
  readonly velModScale?: number;
  readonly subMix?: number;
  readonly stereoSpread?: number;
  readonly monoBelowHz?: number;
  readonly filterTopology?: FilterTopology;
  readonly filterMode?: SynthV2FilterMode;
  readonly cutoffHz?: number;
  readonly filterEnvHz?: number;
  readonly resonance?: number;
  readonly drive?: number;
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

export const FM_CINEMA_PRESETS: Readonly<Record<FmCinemaPreset, FmCinemaPatch>> = {
  blade_glass_bell: {
    algorithm: 'bell_parallel', fmIndex: 1.35, velModScale: 0.65, subMix: 0, stereoSpread: 0.42,
    filterTopology: 'svf2', filterMode: 'lp24', cutoffHz: 11500, filterEnvHz: 4500, resonance: 0.14, drive: 0.08, keyTrack: 0.45,
    attackSec: 0.002, decaySec: 1.15, sustain: 0.16, releaseSec: 0.68, filterAttackSec: 0.002, filterDecaySec: 0.85, filterSustain: 0.25, gain: 0.56,
    ops: [
      { ratio: 1.0, level: 1.0, detuneCents: 0, attackSec: 0.002, decaySec: 1.15, sustain: 0.16, releaseSec: 0.68, velScale: 0.2 },
      { ratio: 3.5, level: 2.1, detuneCents: 3, attackSec: 0.001, decaySec: 0.42, sustain: 0.08, releaseSec: 0.35, velScale: 0.75 },
      { ratio: 2.0, level: 0.62, detuneCents: -4, attackSec: 0.003, decaySec: 0.92, sustain: 0.12, releaseSec: 0.58, velScale: 0.3 },
      { ratio: 7.01, level: 1.45, detuneCents: 5, feedback: 0.18, attackSec: 0.001, decaySec: 0.22, sustain: 0.04, releaseSec: 0.25, velScale: 0.85 },
    ],
  },
  darksynth_metal_lead: {
    algorithm: 'stack_dark', fmIndex: 1.85, velModScale: 0.55, subMix: 0.15, stereoSpread: 0.38,
    filterTopology: 'ladder4', filterMode: 'lp24', cutoffHz: 2600, filterEnvHz: 5200, resonance: 0.34, drive: 0.62, keyTrack: 0.55,
    attackSec: 0.006, decaySec: 0.28, sustain: 0.8, releaseSec: 0.22, filterAttackSec: 0.005, filterDecaySec: 0.3, filterSustain: 0.48, gain: 0.52,
    ops: [
      { ratio: 1.0, level: 1.0, detuneCents: 0, attackSec: 0.006, decaySec: 0.28, sustain: 0.82, releaseSec: 0.22, velScale: 0.2 },
      { ratio: 1.0, level: 1.45, detuneCents: 5, attackSec: 0.004, decaySec: 0.24, sustain: 0.68, releaseSec: 0.18, velScale: 0.6 },
      { ratio: 2.0, level: 1.2, detuneCents: -5, attackSec: 0.003, decaySec: 0.2, sustain: 0.52, releaseSec: 0.16, velScale: 0.7 },
      { ratio: 3.0, level: 0.95, detuneCents: 2, feedback: 0.44, attackSec: 0.002, decaySec: 0.14, sustain: 0.38, releaseSec: 0.12, velScale: 0.85 },
    ],
  },
  obsidian_fm_bass: {
    algorithm: 'dual_carrier', fmIndex: 1.55, velModScale: 0.6, subMix: 0.42, stereoSpread: 0,
    filterTopology: 'ladder4', filterMode: 'lp24', cutoffHz: 480, filterEnvHz: 2400, resonance: 0.28, drive: 0.72, keyTrack: 0.25,
    attackSec: 0.004, decaySec: 0.26, sustain: 0.78, releaseSec: 0.18, filterAttackSec: 0.003, filterDecaySec: 0.22, filterSustain: 0.28, gain: 0.58,
    ops: [
      { ratio: 1.0, level: 1.0, detuneCents: 0, attackSec: 0.004, decaySec: 0.26, sustain: 0.8, releaseSec: 0.18, velScale: 0.2 },
      { ratio: 1.0, level: 1.65, detuneCents: 0, attackSec: 0.002, decaySec: 0.15, sustain: 0.36, releaseSec: 0.12, velScale: 0.75 },
      { ratio: 0.5, level: 0.55, detuneCents: 0, attackSec: 0.004, decaySec: 0.28, sustain: 0.72, releaseSec: 0.18, velScale: 0.25 },
      { ratio: 2.0, level: 1.1, detuneCents: 0, feedback: 0.32, attackSec: 0.002, decaySec: 0.11, sustain: 0.2, releaseSec: 0.1, velScale: 0.8 },
    ],
  },
};

const DEFAULT_OP: Required<FmOpSpec> = {
  ratio: 1, level: 1, detuneCents: 0, feedback: 0, attackSec: 0.005, decaySec: 0.3, sustain: 0.7, releaseSec: 0.2, velScale: 0.5,
};

const SPQ_REFRESH = 256;
const SIDE_HPF_HZ = 180;

function resolveOp(base: FmOpSpec | undefined, over: FmOpSpec | undefined, globalEnv: FmCinemaPatch): Required<FmOpSpec> {
  const m = { ...DEFAULT_OP, ...base, ...over };
  return {
    ratio: clamp(m.ratio, 0.125, 24),
    level: clamp(m.level, 0, 8),
    detuneCents: clamp(m.detuneCents, -100, 100),
    feedback: clamp(m.feedback, 0, 1.2),
    attackSec: over?.attackSec ?? base?.attackSec ?? globalEnv.attackSec ?? DEFAULT_OP.attackSec,
    decaySec: over?.decaySec ?? base?.decaySec ?? globalEnv.decaySec ?? DEFAULT_OP.decaySec,
    sustain: over?.sustain ?? base?.sustain ?? globalEnv.sustain ?? DEFAULT_OP.sustain,
    releaseSec: over?.releaseSec ?? base?.releaseSec ?? globalEnv.releaseSec ?? DEFAULT_OP.releaseSec,
    velScale: clamp01(m.velScale),
  };
}

export function renderFmCinemaNote(note: CompiledNote, patch: Readonly<FmCinemaPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const { vel01, keyTrack01, tension } = noteModInputs(note, ctx);
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const pre = patch.preset ? FM_CINEMA_PRESETS[patch.preset] : undefined;
  const cfg: FmCinemaPatch = pre ? { ...pre, ...patch } : patch;
  const algo: FmCinemaAlgorithm = cfg.algorithm ?? 'bell_parallel';
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const isMonoNote = f0 < (cfg.monoBelowHz ?? 110);

  const opSpecs: readonly Required<FmOpSpec>[] = [
    resolveOp(pre?.ops?.[0], patch.ops?.[0], cfg),
    resolveOp(pre?.ops?.[1], patch.ops?.[1], cfg),
    resolveOp(pre?.ops?.[2], patch.ops?.[2], cfg),
    resolveOp(pre?.ops?.[3], patch.ops?.[3], cfg),
  ];

  const baseFmIndex = clamp(cfg.fmIndex ?? 1.25, 0, 8);
  const velModScale = clamp01(cfg.velModScale ?? 0.6);
  const baseSubMix = clamp01(cfg.subMix ?? 0);
  const baseSpread = isMonoNote ? 0 : clamp(cfg.stereoSpread ?? 0.35, 0, 1);

  const topology: FilterTopology = cfg.filterTopology ?? 'ladder4';
  const filterMode: SynthV2FilterMode = cfg.filterMode ?? 'lp24';
  const baseCutoffHz = clamp(cfg.cutoffHz ?? 8000, 40, 18500);
  const filterEnvHz = clamp(cfg.filterEnvHz ?? 3200, 0, 18000);
  const baseRes = clamp01(cfg.resonance ?? 0.2);
  const baseDrive = clamp(cfg.drive ?? 0.25, 0, 4);
  const keyTrack = clamp01(cfg.keyTrack ?? 0.45);
  const basePan = isMonoNote ? 0 : clamp(cfg.pan ?? 0, -1, 1);
  const baseGain = clamp(cfg.gain ?? 0.54, 0.01, 2.0);

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.22 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const artBright = note.art === NOTE_ART_CODE.accent ? 1.3 : note.art === NOTE_ART_CODE.ghost ? 0.65 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
  const noteSamples = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));

  const ampEnv = envFromSecs(cfg, sr, { attackSec: 0.005, decaySec: 0.35, sustain: 0.65, releaseSec: 0.25 }, cfg.ampMseg);
  const filtEnv = envFromSecs(
    { attackSec: cfg.filterAttackSec, decaySec: cfg.filterDecaySec, sustain: cfg.filterSustain, releaseSec: cfg.filterReleaseSec },
    sr,
    { attackSec: 0.004, decaySec: 0.3, sustain: 0.35, releaseSec: 0.22 },
    cfg.filterMseg,
  );
  const opEnvs: readonly EnvV2[] = [
    envFromSecs(opSpecs[0], sr, { attackSec: 0.005, decaySec: 0.35, sustain: 0.65, releaseSec: 0.25 }),
    envFromSecs(opSpecs[1], sr, { attackSec: 0.003, decaySec: 0.25, sustain: 0.4, releaseSec: 0.2 }),
    envFromSecs(opSpecs[2], sr, { attackSec: 0.005, decaySec: 0.35, sustain: 0.6, releaseSec: 0.25 }),
    envFromSecs(opSpecs[3], sr, { attackSec: 0.002, decaySec: 0.18, sustain: 0.25, releaseSec: 0.15 }),
  ];

  let maxRel = ampEnv.rel;
  for (let o = 0; o < 4; o++) if (opEnvs[o].rel > maxRel) maxRel = opEnvs[o].rel;
  const totalLen = noteSamples + Math.max(1, maxRel);

  const opMul = new Float64Array(4);
  const opEffGain = new Float64Array(4);
  const opFeedback = new Float64Array(4);
  for (let o = 0; o < 4; o++) {
    const sp = opSpecs[o];
    opMul[o] = sp.ratio * pow(2, sp.detuneCents / 1200);
    const vScale = (1 - sp.velScale) + sp.velScale * vel01;
    opEffGain[o] = sp.level * vScale;
    opFeedback[o] = sp.feedback;
  }

  const mm = createModMatrix(cfg.lfos, cfg.modRoutes, cfg.macros, note.seed, 0x2c1b3c6d, sr, ctx);
  const routes = mm.routes;
  const hasRoutes = routes.length > 0;
  const hasLfos = mm.lfoStates.length > 0;
  const pb = note.pitchBend !== undefined && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const tb = note.timbre !== undefined && note.timbre.length > 0 ? note.timbre : undefined;
  const frame: ModFrame = { envAmp: 0, envFilt: 0, vel01, keyTrack01, tension, bendNorm: 0, timbre: 0, absSample: note.start };

  const keyTrackMul = pow(2, (keyTrack01 - 0.5) * 2.0 * keyTrack);
  const velMod = (1 - velModScale) + velModScale * vel01;
  const velBright = 0.5 + 0.5 * vel01;
  const sideHpG = onePoleHpG(SIDE_HPF_HZ, sr);
  const fM = createFilterV2State();
  const fS = createFilterV2State();
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);

  const invNote = 1 / noteSamples;
  const basePanL = panGain(basePan, false);
  const basePanR = panGain(basePan, true);
  let spq = 24000;
  let ph0 = 0;
  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;
  let ph2R = 0;
  let subPhase = 0;
  let fbPrev = 0;
  let fbPrev2 = 0;
  let sideHp1 = 0;
  let sideHp2 = 0;

  const algoCode = algo === 'bell_parallel' ? 0 : algo === 'stack_dark' ? 1 : 2;
  const stereoDelta = baseSpread > 0 ? 1 + baseSpread * 0.0028 : 1;

  for (let i = 0; i < totalLen; i++) {
    const absSample = note.start + i;
    const uNote = clamp01(i * invNote);
    const envA = evalEnvV2(ampEnv, i, noteSamples);
    const envF = evalEnvV2(filtEnv, i, noteSamples);
    const e0 = evalEnvV2(opEnvs[0], i, noteSamples);
    const e1 = evalEnvV2(opEnvs[1], i, noteSamples);
    const e2 = evalEnvV2(opEnvs[2], i, noteSamples);
    const e3 = evalEnvV2(opEnvs[3], i, noteSamples);

    if (hasLfos) {
      if (i % SPQ_REFRESH === 0 && ctx.spqAt) spq = ctx.spqAt(absSample);
      stepModLfos(mm, sr, spq, absSample);
    }
    const bendCents = pb ? evalMseg(pb, uNote) : 0;
    const timbre = tb ? clamp01(evalMseg(tb, uNote)) : 0;

    let mFm = 0;
    let mCut = 0;
    let mRes = 0;
    let mPitch = bendCents;
    let mDrive = 0;
    let mGain = 0;
    let mPan = 0;
    let mSpread = 0;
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
        if (t === 'fm_index') mFm += d;
        else if (t === 'cutoff') mCut += d;
        else if (t === 'resonance') mRes += d;
        else if (t === 'pitch') mPitch += d;
        else if (t === 'drive') mDrive += d;
        else if (t === 'amp' || t === 'gain') mGain += d;
        else if (t === 'pan') mPan += d;
        else if (t === 'spread') mSpread += d;
      }
    }

    const fNow = mPitch !== 0 ? f0 * pow(2, mPitch / 1200) : f0;
    const baseInc = (TAU * fNow) / sr;
    ph0 += baseInc * opMul[0];
    ph1 += baseInc * opMul[1];
    ph2 += baseInc * opMul[2];
    ph3 += baseInc * opMul[3];
    if (ph0 >= TAU) ph0 -= TAU;
    if (ph1 >= TAU) ph1 -= TAU;
    if (ph2 >= TAU) ph2 -= TAU;
    if (ph3 >= TAU) ph3 -= TAU;
    if (baseSpread > 0) {
      ph2R += baseInc * opMul[2] * stereoDelta;
      if (ph2R >= TAU) ph2R -= TAU;
    }

    const idxNow = Math.max(0, baseFmIndex + mFm) * velMod * (1 + timbre * 0.65);

    // Operator 3 (top modulator with self-feedback)
    const fbSig = 0.5 * (fbPrev + fbPrev2) * opFeedback[3];
    const op3 = sin(ph3 + fbSig) * e3 * opEffGain[3];
    fbPrev2 = fbPrev;
    fbPrev = op3;

    let outM = 0;
    let outS = 0;

    if (algoCode === 0) {
      // 'bell_parallel': (Op1 -> Op0) + (Op3 -> Op2)
      const op1 = sin(ph1) * e1 * opEffGain[1] * idxNow;
      const op0 = sin(ph0 + op1) * e0 * opEffGain[0];
      const op2L = sin(ph2 + op3 * idxNow) * e2 * opEffGain[2];
      const op2R = baseSpread > 0 ? sin(ph2R + op3 * idxNow) * e2 * opEffGain[2] : op2L;
      outM = (op0 + 0.5 * (op2L + op2R)) * 0.65;
      outS = 0.5 * (op2L - op2R) * baseSpread;
    } else if (algoCode === 1) {
      // 'stack_dark': Op3 -> Op2 -> Op1 -> Op0
      const op2 = sin(ph2 + op3 * idxNow) * e2 * opEffGain[2];
      const op1 = sin(ph1 + op2 * idxNow) * e1 * opEffGain[1];
      const op0 = sin(ph0 + op1 * idxNow) * e0 * opEffGain[0];
      const op0R = baseSpread > 0 ? sin(ph0 + (ph2R - ph2) * 0.35 + op1 * idxNow) * e0 * opEffGain[0] : op0;
      outM = 0.5 * (op0 + op0R);
      outS = 0.5 * (op0 - op0R) * baseSpread;
    } else {
      // 'dual_carrier': Op3 -> (Op1, Op2); Op1 -> Op0; Carriers = Op0 + Op2
      const mod3 = op3 * idxNow;
      const op2L = sin(ph2 + mod3) * e2 * opEffGain[2];
      const op2R = baseSpread > 0 ? sin(ph2R + mod3) * e2 * opEffGain[2] : op2L;
      const op1 = sin(ph1 + mod3) * e1 * opEffGain[1];
      const op0 = sin(ph0 + op1 * idxNow) * e0 * opEffGain[0];
      outM = (op0 + 0.5 * (op2L + op2R)) * 0.68;
      outS = 0.5 * (op2L - op2R) * baseSpread;
    }

    const effSpread = isMonoNote ? 0 : clamp01(1 + mSpread);
    let side = 0;
    if (baseSpread > 0 && effSpread > 0) {
      const v1 = (outS - sideHp1) * sideHpG;
      const lp1 = v1 + sideHp1;
      sideHp1 = lp1 + v1;
      const h1 = outS - lp1;
      const v2 = (h1 - sideHp2) * sideHpG;
      const lp2 = v2 + sideHp2;
      sideHp2 = lp2 + v2;
      side = (h1 - lp2) * effSpread;
    }

    const rawFc = (baseCutoffHz * keyTrackMul + filterEnvHz * envF * velBright * artBright) * (1 + timbre * 0.85);
    const fc = clamp(mCut !== 0 ? rawFc * pow(2, mCut) : rawFc, 35, sr * 0.45);
    const res = clamp01(baseRes + mRes);
    const drv = clamp(baseDrive + mDrive, 0, 4);
    let yM = stepFilterV2(fM, outM, fc, res, drv, sr, topology, filterMode, false);
    const yS = side !== 0 ? stepFilterV2(fS, side, fc, res, drv, sr, topology, filterMode, false) : 0;

    if (baseSubMix > 1e-6) {
      subPhase += (TAU * fNow * 0.5) / sr;
      if (subPhase >= TAU) subPhase -= TAU;
      yM += sin(subPhase) * baseSubMix * envA * 0.55;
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

export const fmCinemaInstrument: Instrument<FmCinemaPatch> = {
  kind: 'fm_cinema',
  version: 1,
  renderNote: renderFmCinemaNote,
};
