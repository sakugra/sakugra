/**
 * Warm Unison v2 in deterministic Float64 (`warmUnison.ts`).
 *
 * Implements §3.4 asymmetric 7-voice / 3-voice unison with side-only stereo width
 * (`L = M + S`, `R = M - S`), ADAA `tanh(g, b)` waveshaping, 20 Hz DC block, and 2-pole
 * post-LPF. Serves S-D1 (`noir_braam`) and S-A1 (`chrome_lead`, `chrome_arp`), leaving
 * `braamUnison.ts` untouched.
 *
 * Pure Float64 `detMath` + `Xoshiro128` only. Closure-free hot loops.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  SQRT1_2,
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
import { evalAsymTanh, evalAsymTanhAntideriv } from '../fx/adaa.ts';
import {
  applyButterworth2InPlace,
  applyCosineTailFadeInPlace,
  applyDcBlockInPlace,
} from '../fx/triChorus.ts';
import {
  renderSupersawV2Note,
  svfQToResonance,
  type SupersawV2Patch,
  type UnisonV2Extras,
} from './supersawV2.ts';

export type WarmUnisonPreset = 'noir_braam' | 'chrome_lead' | 'chrome_arp';

/**
 * `patchVersion` `1` (default) is the frozen v1 asymmetric 7/3-voice DSP (golden `pcmSha256`
 * byte-identical); `2` renders the resolved preset through the Flagship v2 unison engine
 * (`supersawV2.ts`): 1..16 voices, detune up to 100 cents, `sideScale <= 0.75`, `'svf2' | 'ladder4'`,
 * LFO/ModRoute matrix and MPE. The `UnisonV2Extras` fields are ignored in v1.
 */
export interface WarmUnisonPatch extends UnisonV2Extras {
  readonly patchVersion?: 1 | 2;
  /** Preset recipe (`'noir_braam' | 'chrome_lead' | 'chrome_arp'`, default `'chrome_lead'`). */
  readonly preset?: WarmUnisonPreset;
  /** Number of unison voices (`7` or `3`). */
  readonly voices?: number;
  /** Detune spread in cents. */
  readonly detuneCents?: number;
  /** Side stereo spread in `[0, 1]`. */
  readonly spread?: number;
  /** Pulse blend `[0, 1]` (`0` = saw, `1` = pulse). */
  readonly pulseMix?: number;
  /** Pulse width `[0.1, 0.9]`. */
  readonly pulseWidth?: number;
  /** Base SVF cutoff in Hz. */
  readonly cutoffHz?: number;
  /** SVF filter envelope depth in Hz. */
  readonly filterEnvHz?: number;
  /** SVF resonance Q. */
  readonly filterQ?: number;
  /** ADAA drive `g` base. */
  readonly adaaG?: number;
  /** ADAA envelope-modulated drive increment (`g = adaaG + adaaGEnv * filtEnv`). */
  readonly adaaGEnv?: number;
  /** ADAA asymmetry `b`. */
  readonly adaaB?: number;
  /** Post-ADAA 2-pole LPF cutoff in Hz. */
  readonly postLpfHz?: number;
  /** Mono sine sub mix `[0, 1]` (`0.5` for `'noir_braam'`). */
  readonly subMix?: number;
  /** Attack time in seconds. */
  readonly attackSec?: number;
  /** Decay time in seconds. */
  readonly decaySec?: number;
  /** Sustain level `[0, 1]`. */
  readonly sustain?: number;
  /** Release time in seconds. */
  readonly releaseSec?: number;
  /** Filter attack time in seconds. */
  readonly filterAttackSec?: number;
  /** Filter decay time in seconds. */
  readonly filterDecaySec?: number;
  /** Filter sustain `[0, 1]`. */
  readonly filterSustain?: number;
  /** Gate length scale `[0.1, 1.0]` (`0.55` for `'chrome_arp'`). */
  readonly gateScale?: number;
  /** Master output gain. */
  readonly gain?: number;
}

const OFFSETS_7: readonly number[] = [-1, -0.59, -0.18, 0, 0.19, 0.6, 1];
const GAINS_7: readonly number[] = [0.5, 0.5, 0.5, 1.0, 0.5, 0.5, 0.5];
const OFFSETS_3: readonly number[] = [-1, 0, 1];
const GAINS_3: readonly number[] = [0.5, 1.0, 0.5];
const ADAA_EPS = 1e-5;

interface ResolvedUnisonConfig {
  readonly preset: WarmUnisonPreset;
  readonly voices: 3 | 7;
  readonly detuneCents: number;
  readonly spread: number;
  readonly pulseMix: number;
  readonly pulseWidth: number;
  readonly cutoffHz: number;
  readonly filterEnvHz: number;
  readonly filterQ: number;
  readonly adaaG: number;
  readonly adaaGEnv: number;
  readonly adaaB: number;
  readonly postLpfHz: number;
  readonly subMix: number;
  readonly attackSec: number;
  readonly decaySec: number;
  readonly sustain: number;
  readonly releaseSec: number;
  readonly filterAttackSec: number;
  readonly filterDecaySec: number;
  readonly filterSustain: number;
  readonly gateScale: number;
  readonly keyTrackCutoff: boolean;
  readonly gain: number;
}

function resolveUnisonConfig(patch: Readonly<WarmUnisonPatch>): ResolvedUnisonConfig {
  const preset: WarmUnisonPreset = patch.preset ?? 'chrome_lead';
  if (preset === 'noir_braam') {
    return {
      preset,
      voices: patch.voices === 3 ? 3 : 7,
      detuneCents: clamp(patch.detuneCents ?? 16, 0, 35),
      spread: clamp01(patch.spread ?? 0.65),
      pulseMix: clamp01(patch.pulseMix ?? 0),
      pulseWidth: clamp(patch.pulseWidth ?? 0.42, 0.1, 0.9),
      cutoffHz: clamp(patch.cutoffHz ?? 140, 30, 12000),
      filterEnvHz: Math.max(0, patch.filterEnvHz ?? 1300),
      filterQ: clamp(patch.filterQ ?? 0.8, 0.4, 8),
      adaaG: clamp(patch.adaaG ?? 1.0, 0, 4),
      adaaGEnv: clamp(patch.adaaGEnv ?? 0.8, 0, 4),
      adaaB: clamp(patch.adaaB ?? 0.2, 0, 0.5),
      postLpfHz: clamp(patch.postLpfHz ?? 3500, 500, 12000),
      subMix: clamp01(patch.subMix ?? 0.5),
      attackSec: Math.max(0.002, patch.attackSec ?? 0.28),
      decaySec: Math.max(0.01, patch.decaySec ?? 0.55),
      sustain: clamp01(patch.sustain ?? 0.82),
      releaseSec: Math.max(0.03, patch.releaseSec ?? 0.68),
      filterAttackSec: Math.max(0.002, patch.filterAttackSec ?? 0.32),
      filterDecaySec: Math.max(0.01, patch.filterDecaySec ?? 0.65),
      filterSustain: clamp01(patch.filterSustain ?? 0.32),
      gateScale: clamp(patch.gateScale ?? 1.0, 0.1, 1.0),
      keyTrackCutoff: false,
      gain: patch.gain ?? 0.5,
    };
  }
  if (preset === 'chrome_arp') {
    return {
      preset,
      voices: patch.voices === 7 ? 7 : 3,
      detuneCents: clamp(patch.detuneCents ?? 6, 0, 35),
      spread: clamp01(patch.spread ?? 0.55),
      pulseMix: clamp01(patch.pulseMix ?? 1.0),
      pulseWidth: clamp(patch.pulseWidth ?? 0.35, 0.1, 0.9),
      cutoffHz: clamp(patch.cutoffHz ?? 600, 30, 12000),
      filterEnvHz: Math.max(0, patch.filterEnvHz ?? 2000),
      filterQ: clamp(patch.filterQ ?? 1.4, 0.4, 8),
      adaaG: clamp(patch.adaaG ?? 1.1, 0, 4),
      adaaGEnv: clamp(patch.adaaGEnv ?? 0, 0, 4),
      adaaB: clamp(patch.adaaB ?? 0.1, 0, 0.5),
      postLpfHz: clamp(patch.postLpfHz ?? 5000, 500, 12000),
      subMix: clamp01(patch.subMix ?? 0),
      attackSec: Math.max(0.002, patch.attackSec ?? 0.003),
      decaySec: Math.max(0.01, patch.decaySec ?? 0.16),
      sustain: clamp01(patch.sustain ?? 0.6),
      releaseSec: Math.max(0.03, patch.releaseSec ?? 0.14),
      filterAttackSec: Math.max(0.002, patch.filterAttackSec ?? 0.003),
      filterDecaySec: Math.max(0.01, patch.filterDecaySec ?? 0.18),
      filterSustain: clamp01(patch.filterSustain ?? 0.28),
      gateScale: clamp(patch.gateScale ?? 0.55, 0.1, 1.0),
      keyTrackCutoff: true,
      gain: patch.gain ?? 0.36,
    };
  }
  // 'chrome_lead'
  return {
    preset: 'chrome_lead',
    voices: patch.voices === 3 ? 3 : 7,
    detuneCents: clamp(patch.detuneCents ?? 14, 0, 35),
    spread: clamp01(patch.spread ?? 0.65),
    pulseMix: clamp01(patch.pulseMix ?? 0),
    pulseWidth: clamp(patch.pulseWidth ?? 0.5, 0.1, 0.9),
    cutoffHz: clamp(patch.cutoffHz ?? 900, 30, 12000),
    filterEnvHz: Math.max(0, patch.filterEnvHz ?? 2200),
    filterQ: clamp(patch.filterQ ?? 0.8, 0.4, 8),
    adaaG: clamp(patch.adaaG ?? 1.2, 0, 4),
    adaaGEnv: clamp(patch.adaaGEnv ?? 0, 0, 4),
    adaaB: clamp(patch.adaaB ?? 0.1, 0, 0.5),
    postLpfHz: clamp(patch.postLpfHz ?? 5000, 500, 12000),
    subMix: clamp01(patch.subMix ?? 0),
    attackSec: Math.max(0.002, patch.attackSec ?? 0.012),
    decaySec: Math.max(0.01, patch.decaySec ?? 0.24),
    sustain: clamp01(patch.sustain ?? 0.74),
    releaseSec: Math.max(0.03, patch.releaseSec ?? 0.22),
    filterAttackSec: Math.max(0.002, patch.filterAttackSec ?? 0.012),
    filterDecaySec: Math.max(0.01, patch.filterDecaySec ?? 0.28),
    filterSustain: clamp01(patch.filterSustain ?? 0.38),
    gateScale: clamp(patch.gateScale ?? 1.0, 0.1, 1.0),
    keyTrackCutoff: false,
    gain: patch.gain ?? 0.42,
  };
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

/** Translate a warm-unison patch (preset-resolved) into the v2 unison engine patch. */
export function warmUnisonPatchToV2(patch: Readonly<WarmUnisonPatch>): SupersawV2Patch {
  const cfg = resolveUnisonConfig(patch);
  return {
    voices: patch.voices ?? cfg.voices,
    detuneCents: patch.detuneCents ?? cfg.detuneCents,
    detuneCurve: patch.detuneCurve ?? 'jp8k',
    phaseMode: patch.phaseMode,
    mixCenter: 0.5,
    spread: 1,
    sideScale: patch.sideScale ?? cfg.spread * 0.75,
    voiceHpf: patch.voiceHpf,
    oscShape: 'morph',
    morph: cfg.pulseMix,
    pulseWidth: cfg.pulseWidth,
    subMix: cfg.subMix,
    subOctave: patch.subOctave,
    filterTopology: patch.filterTopology ?? 'svf2',
    filterMode: 'lp12',
    cutoffHz: cfg.cutoffHz,
    filterEnvHz: cfg.filterEnvHz,
    resonance: patch.resonance ?? svfQToResonance(cfg.filterQ),
    drive: cfg.adaaG * 0.5,
    oversample2x: patch.oversample2x,
    attackSec: cfg.attackSec,
    decaySec: cfg.decaySec,
    sustain: cfg.sustain,
    releaseSec: cfg.releaseSec,
    filterAttackSec: cfg.filterAttackSec,
    filterDecaySec: cfg.filterDecaySec,
    filterSustain: cfg.filterSustain,
    filterReleaseSec: cfg.releaseSec,
    ampMseg: patch.ampMseg,
    filterMseg: patch.filterMseg,
    keyTrack: patch.keyTrack ?? (cfg.keyTrackCutoff ? 0.5 : 0),
    lfos: patch.lfos,
    modRoutes: patch.modRoutes,
    macros: patch.macros,
    gain: cfg.gain,
  };
}

function renderWarmUnisonNote(
  note: CompiledNote,
  patch: Readonly<WarmUnisonPatch>,
  ctx: NoteCtx,
): Voice {
  if (patch.patchVersion === 2) {
    const v2 = warmUnisonPatchToV2(patch);
    const gate = resolveUnisonConfig(patch).gateScale;
    const end = gate < 1 ? note.start + Math.max(1, Math.round((note.end - note.start) * gate)) : note.end;
    return renderSupersawV2Note(end === note.end ? note : { ...note, end }, v2, ctx);
  }
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const cfg = resolveUnisonConfig(patch);
  const m = note.midiCents / 100;
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const tensionVal = clamp01(ctx.tension(note.start));

  const artAmp =
    note.art === NOTE_ART_CODE.accent
      ? 1.2
      : note.art === NOTE_ART_CODE.ghost
        ? 0.48
        : 1.0;
  const artBright =
    note.art === NOTE_ART_CODE.accent
      ? 1.22
      : note.art === NOTE_ART_CODE.ghost
        ? 0.65
        : 1.0;
  const gateScale =
    note.art === NOTE_ART_CODE.staccato ? Math.min(cfg.gateScale, 0.5) : cfg.gateScale;

  const rawNoteSamples = Math.max(1, note.end - note.start);
  const noteSamples = Math.max(Math.round(0.01 * sr), Math.round(rawNoteSamples * gateScale));

  const atkSamples = Math.max(Math.round(0.002 * sr), Math.round(cfg.attackSec * sr));
  const decSamples = Math.max(1, Math.round(cfg.decaySec * sr));
  const relSamples = Math.max(Math.round(0.2 * sr), Math.round(cfg.releaseSec * 2.1 * sr));
  const totalLen = noteSamples + relSamples;

  const fAtkSamples = Math.max(Math.round(0.002 * sr), Math.round(cfg.filterAttackSec * sr));
  const fDecSamples = Math.max(1, Math.round(cfg.filterDecaySec * sr));

  const voiceCount = cfg.voices;
  const offsets = voiceCount === 3 ? OFFSETS_3 : OFFSETS_7;
  const vGains = voiceCount === 3 ? GAINS_3 : GAINS_7;
  const midNorm = voiceCount === 3 ? 0.48 : 0.32;
  const sideScale = cfg.spread * (voiceCount === 3 ? 0.28 : 0.22);

  const rng = new Xoshiro128((note.seed ^ 0x85ebca6b) >>> 0);
  const phases = new Float64Array(voiceCount);
  const dts = new Float64Array(voiceCount);
  for (let v = 0; v < voiceCount; v++) {
    const ratio = pow(2, (offsets[v] * cfg.detuneCents) / 1200);
    dts[v] = clamp((f0 * ratio) / sr, 0, 0.48);
    phases[v] = v === Math.floor(voiceCount / 2) ? 0 : rng.nextFloat();
  }

  // Sub frequency in 35..70 Hz for noir_braam
  let subHz = f0 * 0.5;
  while (subHz > 70 && subHz > 35) {
    subHz *= 0.5;
  }
  subHz = clamp(subHz, 35, 70);
  const subDt = clamp(subHz / sr, 0, 0.45);
  let subPhase = 0;

  const keyScale = cfg.keyTrackCutoff ? pow(2, (m - 69) / 24) : 1.0;
  const baseCutoff = cfg.cutoffHz * keyScale * (0.72 + 0.35 * vel01) * artBright;
  const envCutoff =
    cfg.filterEnvHz * keyScale * (0.55 + 0.45 * vel01) * (0.88 + 0.24 * tensionVal) * artBright;
  const kSvf = 1 / cfg.filterQ;
  const maxFc = sr * 0.44;

  // HPF at 0.8 * f0 on mid oscillator stack (2nd-order Butterworth)
  const midHpHz = clamp(0.8 * f0, 20, sr * 0.38);
  const mw0 = (TAU * midHpHz) / sr;
  const mcw = cos(mw0);
  const malpha = sin(mw0) / (2 * SQRT1_2);
  const ma0 = 1 + malpha;
  const mb0 = (1 + mcw) / (2 * ma0);
  const mb1 = -(1 + mcw) / ma0;
  const mb2 = mb0;
  const ma1 = (-2 * mcw) / ma0;
  const ma2 = (1 - malpha) / ma0;
  let mz1 = 0;
  let mz2 = 0;

  // HPF at 220 Hz on side (odd - even voices)
  const sw0 = (TAU * 220) / sr;
  const scw = cos(sw0);
  const salpha = sin(sw0) / (2 * SQRT1_2);
  const sa0 = 1 + salpha;
  const sb0 = (1 + scw) / (2 * sa0);
  const sb1 = -(1 + scw) / sa0;
  const sb2 = sb0;
  const sa1 = (-2 * scw) / sa0;
  const sa2 = (1 - salpha) / sa0;
  let sz1 = 0;
  let sz2 = 0;

  const mid = new Float64Array(totalLen);
  const side = new Float64Array(totalLen);
  const subBuf = new Float64Array(totalLen);

  const decMul = exp(-3.5 / decSamples);
  const relTauSamples = (cfg.releaseSec / 5.2) * sr;
  const relMul = exp(-1 / Math.max(1, relTauSamples));
  const fDecMul = exp(-3.5 / fDecSamples);
  const fRelMul = exp(-1 / Math.max(1, relTauSamples * 0.9));

  let ampEnv = 0;
  let freezeAmp = 1;
  let relAmp = 1;
  let filtEnv = 0;
  let freezeFilt = 1;
  let relFilt = 1;

  let ic1M = 0;
  let ic2M = 0;
  let ic1S = 0;
  let ic2S = 0;
  let adaaXPrev = 0;

  const pulseMix = cfg.pulseMix;
  const sawWeight = 1 - pulseMix;
  const pw = cfg.pulseWidth;
  const masterGain = cfg.gain * (0.3 + 0.7 * vel01) * artAmp;

  for (let i = 0; i < totalLen; i++) {
    if (i < noteSamples) {
      if (i < atkSamples) {
        ampEnv = 0.5 * (1 - cos((PI * i) / atkSamples));
      } else {
        ampEnv = cfg.sustain + (ampEnv - cfg.sustain) * decMul;
      }
      freezeAmp = ampEnv;

      if (i < fAtkSamples) {
        filtEnv = 0.5 * (1 - cos((PI * i) / fAtkSamples));
      } else {
        filtEnv = cfg.filterSustain + (filtEnv - cfg.filterSustain) * fDecMul;
      }
      freezeFilt = filtEnv;
    } else {
      relAmp *= relMul;
      ampEnv = freezeAmp * relAmp;
      relFilt *= fRelMul;
      filtEnv = freezeFilt * relFilt;
    }

    let sumM = 0;
    let sumS = 0;
    for (let v = 0; v < voiceCount; v++) {
      let p = phases[v];
      const dt = dts[v];
      const saw = sawWeight > 0 ? 2 * p - 1 - inlineBlep(p, dt) : 0;
      let pulse = 0;
      if (pulseMix > 0) {
        let pShift = p - pw;
        if (pShift < 0) pShift += 1;
        pulse = (p < pw ? 1 : -1) + inlineBlep(p, dt) - inlineBlep(pShift, dt);
      }
      const osc = sawWeight * saw + pulseMix * pulse;
      const wg = vGains[v];
      sumM += osc * wg;
      sumS += osc * wg * (v % 2 === 1 ? 1 : -1);

      p += dt;
      if (p >= 1) p -= 1;
      phases[v] = p;
    }

    const mRaw = sumM * midNorm;
    const sRaw = sumS * sideScale;

    // HPF 0.8*f0 on mid, HPF 220 Hz on side
    const mHp = mb0 * mRaw + mz1;
    mz1 = mb1 * mRaw - ma1 * mHp + mz2;
    mz2 = mb2 * mRaw - ma2 * mHp;

    const sHp = sb0 * sRaw + sz1;
    sz1 = sb1 * sRaw - sa1 * sHp + sz2;
    sz2 = sb2 * sRaw - sa2 * sHp;

    // Shared Cytomic SVF LPF on mid and side
    const fc = clamp(baseCutoff + envCutoff * filtEnv, 35, maxFc);
    const g = tan((PI * fc) / sr);
    const a1 = 1 / (1 + g * (g + kSvf));
    const a2 = g * a1;
    const a3 = g * a2;

    const v3M = mHp - ic2M;
    const v1M = a1 * ic1M + a2 * v3M;
    const v2M = ic2M + a2 * ic1M + a3 * v3M;
    ic1M = 2 * v1M - ic1M;
    ic2M = 2 * v2M - ic2M;

    const v3S = sHp - ic2S;
    const v1S = a1 * ic1S + a2 * v3S;
    const v2S = ic2S + a2 * ic1S + a3 * v3S;
    ic1S = 2 * v1S - ic1S;
    ic2S = 2 * v2S - ic2S;

    // Apply amplitude envelope before ADAA on mid so saturation swells naturally
    const xM = v2M * ampEnv;
    const gDrive = cfg.adaaG + cfg.adaaGEnv * filtEnv;
    let yM: number;
    if (gDrive <= 1e-6) {
      yM = xM;
    } else {
      const dx = xM - adaaXPrev;
      if (Math.abs(dx) <= ADAA_EPS) {
        yM = evalAsymTanh(0.5 * (xM + adaaXPrev), gDrive, cfg.adaaB);
      } else {
        const fCur = evalAsymTanhAntideriv(xM, gDrive, cfg.adaaB);
        const fPrev = evalAsymTanhAntideriv(adaaXPrev, gDrive, cfg.adaaB);
        yM = (fCur - fPrev) / dx;
      }
    }
    adaaXPrev = xM;

    mid[i] = yM * masterGain;
    side[i] = v2S * ampEnv * masterGain;

    if (cfg.subMix > 0) {
      subBuf[i] = sin(TAU * subPhase) * cfg.subMix * 0.48 * ampEnv * masterGain;
      subPhase += subDt;
      if (subPhase >= 1) subPhase -= 1;
    }
  }

  // 20 Hz DC block on mid, then 2-pole post-LPF on both mid & side
  applyDcBlockInPlace(mid, 20, sr);
  applyButterworth2InPlace(mid, 'lp', cfg.postLpfHz, sr);
  applyButterworth2InPlace(side, 'lp', cfg.postLpfHz, sr);

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  for (let i = 0; i < totalLen; i++) {
    const mOut = mid[i] + subBuf[i];
    const sOut = side[i];
    l[i] = mOut + sOut;
    r[i] = mOut - sOut;
  }

  applyCosineTailFadeInPlace(l, r, Math.round(0.015 * sr));
  return { start: note.start, l, r };
}

export const warmUnisonInstrument: Instrument<WarmUnisonPatch> = {
  kind: 'warm_unison',
  version: 1,
  renderNote: renderWarmUnisonNote,
};
