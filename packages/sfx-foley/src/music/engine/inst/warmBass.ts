/**
 * Warm Bass v2 in deterministic Float64 (`warmBass.ts`).
 *
 * Strictly mono (`L === R`) with a 30 Hz 2-pole Butterworth HPF, ADAA waveshaping +
 * post-LPF, and `renderTrack` support for smooth legato / 40 ms pitch glide (§3.5):
 *  - `'chrome_bass'` (S-A1): saw + sine sub (`-6 dB`), cutoff `f0*(4 + 6*env)`, 180 ms decay, ADAA `g=1.3`
 *  - `'noir_bass'` (S-D1): sine sub + triangle body (`-8 dB`), cutoff `3*f0`, legato, ADAA `g=1.4`
 *  - `'gilded_bass'` (S-F1): saw + pulse, cutoff `f0*(3 + 8*env)` Q `1.6`, 40 ms glide, sine sub (`-8 dB`), ADAA `g=1.5`
 *  - `'phosphor_growl'` (S-C1): 5-voice saw growl (`90 Hz` HPF, SVF Q `1.8`, ADAA `g=1.35`) + phase-locked sine sub (`-6 dB`)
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
import { createAdaaTanhState, stepAdaaTanh } from '../fx/adaa.ts';
import {
  applyButterworth2InPlace,
  applyCosineTailFadeInPlace,
  applyDcBlockInPlace,
} from '../fx/triChorus.ts';

export type WarmBassPreset = 'chrome_bass' | 'noir_bass' | 'gilded_bass' | 'phosphor_growl';

export interface WarmBassPatch {
  /** Bass preset recipe (default `'chrome_bass'`). */
  readonly preset?: WarmBassPreset;
  /** Master gain. */
  readonly gain?: number;
  /** Glide / portamento time in ms for legato & slide notes (default `40`). */
  readonly slideMs?: number;
  /** Filter Q override. */
  readonly filterQ?: number;
  /** ADAA drive `g` override. */
  readonly adaaG?: number;
  /** ADAA asymmetry `b` override. */
  readonly adaaB?: number;
  /** Post-ADAA 2-pole LPF cutoff in Hz override. */
  readonly postLpfHz?: number;
  /** Attack time in seconds override (`>= 0.002`). */
  readonly attackSec?: number;
  /** Decay time in seconds override. */
  readonly decaySec?: number;
  /** Sustain level `[0, 1]` override. */
  readonly sustain?: number;
  /** Release time in seconds override. */
  readonly releaseSec?: number;
}

const GROWL_OFFSETS_5: readonly number[] = [-1, -0.48, 0, 0.49, 1];
const GROWL_GAINS_5: readonly number[] = [0.5, 0.5, 1.0, 0.5, 0.5];
const DB_MINUS_6 = 0.5011872336272722;
const DB_MINUS_8 = 0.3981071705534972;

interface ResolvedBassConfig {
  readonly preset: WarmBassPreset;
  readonly bodyKind: 'saw' | 'triangle' | 'saw_pulse' | 'growl_5';
  readonly subGain: number;
  readonly bodyGain: number;
  readonly cutoffMult: number;
  readonly filterEnvMult: number;
  readonly cutoffFixedHz: number;
  readonly filterEnvFixedHz: number;
  readonly filterQ: number;
  readonly adaaG: number;
  readonly adaaB: number;
  readonly postLpfHz: number;
  readonly attackSec: number;
  readonly decaySec: number;
  readonly sustain: number;
  readonly releaseSec: number;
  readonly filterAttackSec: number;
  readonly filterDecaySec: number;
  readonly filterSustain: number;
  readonly slideMs: number;
  readonly gain: number;
}

function resolveBassConfig(patch: Readonly<WarmBassPatch>): ResolvedBassConfig {
  const preset: WarmBassPreset = patch.preset ?? 'chrome_bass';
  if (preset === 'noir_bass') {
    return {
      preset,
      bodyKind: 'triangle',
      subGain: 0.66,
      bodyGain: 0.66 * 0.56,
      cutoffMult: 4.2,
      filterEnvMult: 1.8,
      cutoffFixedHz: 0,
      filterEnvFixedHz: 0,
      filterQ: clamp(patch.filterQ ?? 0.75, 0.5, 6),
      adaaG: clamp(patch.adaaG ?? 1.4, 0, 4),
      adaaB: clamp(patch.adaaB ?? 0.08, 0, 0.5),
      postLpfHz: clamp(patch.postLpfHz ?? 2800, 400, 10000),
      attackSec: Math.max(0.002, patch.attackSec ?? 0.01),
      decaySec: Math.max(0.01, patch.decaySec ?? 0.35),
      sustain: clamp01(patch.sustain ?? 0.78),
      releaseSec: Math.max(0.02, patch.releaseSec ?? 0.18),
      filterAttackSec: 0.012,
      filterDecaySec: 0.3,
      filterSustain: 0.65,
      slideMs: Math.max(2, patch.slideMs ?? 40),
      gain: patch.gain ?? 0.56,
    };
  }
  if (preset === 'gilded_bass') {
    return {
      preset,
      bodyKind: 'saw_pulse',
      subGain: 0.68 * DB_MINUS_8,
      bodyGain: 0.68,
      cutoffMult: 3.0,
      filterEnvMult: 8.0,
      cutoffFixedHz: 0,
      filterEnvFixedHz: 0,
      filterQ: clamp(patch.filterQ ?? 1.6, 0.5, 6),
      adaaG: clamp(patch.adaaG ?? 1.5, 0, 4),
      adaaB: clamp(patch.adaaB ?? 0.08, 0, 0.5),
      postLpfHz: clamp(patch.postLpfHz ?? 4000, 400, 10000),
      attackSec: Math.max(0.002, patch.attackSec ?? 0.004),
      decaySec: Math.max(0.01, patch.decaySec ?? 0.18),
      sustain: clamp01(patch.sustain ?? 0.7),
      releaseSec: Math.max(0.02, patch.releaseSec ?? 0.12),
      filterAttackSec: 0.005,
      filterDecaySec: 0.18,
      filterSustain: 0.25,
      slideMs: Math.max(2, patch.slideMs ?? 40),
      gain: patch.gain ?? 0.5,
    };
  }
  if (preset === 'phosphor_growl') {
    return {
      preset,
      bodyKind: 'growl_5',
      subGain: 0.68 * DB_MINUS_6,
      bodyGain: 0.68,
      cutoffMult: 0,
      filterEnvMult: 0,
      cutoffFixedHz: 340,
      filterEnvFixedHz: 2400,
      filterQ: clamp(patch.filterQ ?? 1.8, 0.5, 6),
      adaaG: clamp(patch.adaaG ?? 1.35, 0, 4),
      adaaB: clamp(patch.adaaB ?? 0.1, 0, 0.5),
      postLpfHz: clamp(patch.postLpfHz ?? 4200, 400, 10000),
      attackSec: Math.max(0.002, patch.attackSec ?? 0.003),
      decaySec: Math.max(0.01, patch.decaySec ?? 0.14),
      sustain: clamp01(patch.sustain ?? 0.76),
      releaseSec: Math.max(0.02, patch.releaseSec ?? 0.1),
      filterAttackSec: 0.004,
      filterDecaySec: 0.15,
      filterSustain: 0.28,
      slideMs: Math.max(2, patch.slideMs ?? 32),
      gain: patch.gain ?? 0.48,
    };
  }
  // 'chrome_bass'
  return {
    preset: 'chrome_bass',
    bodyKind: 'saw',
    subGain: 0.68 * DB_MINUS_6,
    bodyGain: 0.68,
    cutoffMult: 4.0,
    filterEnvMult: 6.0,
    cutoffFixedHz: 0,
    filterEnvFixedHz: 0,
    filterQ: clamp(patch.filterQ ?? 0.85, 0.5, 6),
    adaaG: clamp(patch.adaaG ?? 1.3, 0, 4),
    adaaB: clamp(patch.adaaB ?? 0.08, 0, 0.5),
    postLpfHz: clamp(patch.postLpfHz ?? 3600, 400, 10000),
    attackSec: Math.max(0.002, patch.attackSec ?? 0.004),
    decaySec: Math.max(0.01, patch.decaySec ?? 0.18),
    sustain: clamp01(patch.sustain ?? 0.55),
    releaseSec: Math.max(0.02, patch.releaseSec ?? 0.11),
    filterAttackSec: 0.004,
    filterDecaySec: 0.18,
    filterSustain: 0.25,
    slideMs: Math.max(2, patch.slideMs ?? 40),
    gain: patch.gain ?? 0.52,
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

function renderWarmBassNotes(
  notes: readonly CompiledNote[],
  patch: Readonly<WarmBassPatch>,
  ctx: NoteCtx,
): Voice {
  if (notes.length === 0) {
    return { start: 0, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const sr = ctx.sampleRate || SAMPLE_RATE;
  const sorted =
    notes.length === 1
      ? notes
      : [...notes].sort((a, b) =>
          a.start !== b.start ? a.start - b.start : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        );

  const trackStart = sorted[0].start;
  let maxEnd = sorted[0].end;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].end > maxEnd) maxEnd = sorted[i].end;
  }

  const cfg = resolveBassConfig(patch);
  const relSamples = Math.max(Math.round(0.22 * sr), Math.round(cfg.releaseSec * 2.2 * sr));
  const totalLen = Math.max(1, maxEnd - trackStart + relSamples);

  const atkSamples = Math.max(Math.round(0.002 * sr), Math.round(cfg.attackSec * sr));
  const decSamples = Math.max(1, Math.round(cfg.decaySec * sr));
  const fAtkSamples = Math.max(Math.round(0.002 * sr), Math.round(cfg.filterAttackSec * sr));
  const fDecSamples = Math.max(1, Math.round(cfg.filterDecaySec * sr));

  const decMul = exp(-3.5 / decSamples);
  const relTauSamples = (cfg.releaseSec / 5.2) * sr;
  const relMul = exp(-1 / Math.max(1, relTauSamples));
  const fDecMul = exp(-3.5 / fDecSamples);
  const fRelMul = exp(-1 / Math.max(1, relTauSamples * 0.9));
  const slideTau = Math.max(0.002, cfg.slideMs / 1000);
  const glideCoeff = 1 - exp(-1 / (slideTau * sr));

  const isGrowl = cfg.bodyKind === 'growl_5';
  const rng = new Xoshiro128(((sorted[0].seed || 1) ^ 0x4b72e119) >>> 0);
  const growlPhases = new Float64Array(5);
  const growlRatios = new Float64Array(5);
  for (let v = 0; v < 5; v++) {
    growlRatios[v] = pow(2, (GROWL_OFFSETS_5[v] * 18) / 1200);
    growlPhases[v] = v === 2 ? 0 : rng.nextFloat();
  }

  // 90 Hz 2-pole Butterworth HPF on growl layer before SVF
  const gW0 = (TAU * 90) / sr;
  const gCw = cos(gW0);
  const gAlpha = sin(gW0) / (2 * SQRT1_2);
  const ga0 = 1 + gAlpha;
  const gb0 = (1 + gCw) / (2 * ga0);
  const gb1 = -(1 + gCw) / ga0;
  const gb2 = gb0;
  const ga1 = (-2 * gCw) / ga0;
  const ga2 = (1 - gAlpha) / ga0;
  let gz1 = 0;
  let gz2 = 0;

  // Breathing modulation on growl at 2.15 Hz & organic breath on sustained bass at 1.85/1.45 Hz (< 3 Hz wobble guard)
  let growlLfoPh = rng.nextFloat() * TAU;
  const growlLfoInc = (TAU * 2.15) / sr;
  let breathFiltPh = rng.nextFloat() * TAU;
  const breathFiltInc = (TAU * 1.85) / sr;
  let breathAmpPh = rng.nextFloat() * TAU;
  const breathAmpInc = (TAU * 1.45) / sr;

  const kSvf = 1 / cfg.filterQ;
  const maxFc = sr * 0.44;
  const adaaSt = createAdaaTanhState(cfg.adaaG, cfg.adaaB);

  const growlOut = new Float64Array(totalLen);
  const subOut = new Float64Array(totalLen);

  let noteIdx = 0;
  let activeEndRel = -1;
  let curFreq = 440 * pow(2, (sorted[0].midiCents - 6900) / 1200);
  let targetFreq = curFreq;
  let curVel01 = 0;
  let curArt = NOTE_ART_CODE.none as number;
  let noteAge = 0;
  let mainPhase = 0;
  let ampEnv = 0;
  let ampStart = 0;
  let filtEnv = 0;
  let filtStart = 0;
  let freezeAmp = 0;
  let freezeFilt = 0;
  let relAmp = 1;
  let relFilt = 1;
  let wasOpen = false;
  let ic1 = 0;
  let ic2 = 0;

  for (let i = 0; i < totalLen; i++) {
    const absSample = trackStart + i;
    while (noteIdx < sorted.length && sorted[noteIdx].start <= absSample) {
      const n = sorted[noteIdx];
      const nextFreq = 440 * pow(2, (n.midiCents - 6900) / 1200);
      const isLegatoOrSlide =
        noteIdx > 0 &&
        (n.art === NOTE_ART_CODE.slide ||
          n.art === NOTE_ART_CODE.legato ||
          absSample < activeEndRel + trackStart);
      targetFreq = nextFreq;
      if (!isLegatoOrSlide) {
        curFreq = nextFreq;
        noteAge = 0;
        ampStart = ampEnv;
        filtStart = filtEnv;
        if (ampEnv < 0.004) {
          mainPhase = 0;
          for (let v = 0; v < 5; v++) {
            growlPhases[v] = v === 2 ? 0 : rng.nextFloat();
          }
        }
      } else {
        // Legato/slide re-articulates gently without resetting phase or snapping pitch
        noteAge = Math.min(noteAge, atkSamples);
      }
      curVel01 = clamp(n.velocity, 0, 127) / 127;
      curArt = n.art;
      const gateScale = n.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
      activeEndRel =
        Math.max(1, Math.round(Math.max(1, n.end - n.start) * gateScale)) + (n.start - trackStart);
      noteIdx++;
    }

    curFreq += (targetFreq - curFreq) * glideCoeff;
    const isGateOpen = i < activeEndRel && curVel01 > 0;

    if (isGateOpen) {
      if (noteAge < atkSamples) {
        const ramp = 0.5 * (1 - cos((PI * noteAge) / atkSamples));
        ampEnv = ampStart + (1 - ampStart) * ramp;
      } else {
        ampEnv = cfg.sustain + (ampEnv - cfg.sustain) * decMul;
      }
      if (noteAge < fAtkSamples) {
        const fRamp = 0.5 * (1 - cos((PI * noteAge) / fAtkSamples));
        filtEnv = filtStart + (1 - filtStart) * fRamp;
      } else {
        filtEnv = cfg.filterSustain + (filtEnv - cfg.filterSustain) * fDecMul;
      }
      freezeAmp = ampEnv;
      freezeFilt = filtEnv;
      relAmp = 1;
      relFilt = 1;
      wasOpen = true;
      noteAge++;
    } else {
      if (wasOpen) {
        relAmp = 1;
        relFilt = 1;
        wasOpen = false;
      }
      relAmp *= relMul;
      relFilt *= fRelMul;
      ampEnv = freezeAmp * relAmp;
      filtEnv = freezeFilt * relFilt;
    }

    const dt = clamp(curFreq / sr, 0, 0.48);
    // Phase-locked sine sub (uses mainPhase directly; growl's center voice v=2 tracks mainPhase)
    const subSample = sin(TAU * mainPhase) * cfg.subGain;

    let bodyRaw = 0;
    if (cfg.bodyKind === 'saw') {
      bodyRaw = (2 * mainPhase - 1 - inlineBlep(mainPhase, dt)) * cfg.bodyGain;
    } else if (cfg.bodyKind === 'triangle') {
      // Smooth symmetric triangle wave (-1..1)
      const tri = mainPhase < 0.5 ? 4 * mainPhase - 1 : 3 - 4 * mainPhase;
      bodyRaw = tri * cfg.bodyGain;
    } else if (cfg.bodyKind === 'saw_pulse') {
      const saw = 2 * mainPhase - 1 - inlineBlep(mainPhase, dt);
      const pw = 0.44;
      let pShift = mainPhase - pw;
      if (pShift < 0) pShift += 1;
      const pulse = (mainPhase < pw ? 1 : -1) + inlineBlep(mainPhase, dt) - inlineBlep(pShift, dt);
      bodyRaw = (0.5 * saw + 0.5 * pulse) * cfg.bodyGain;
    } else {
      // 5-voice saw growl (center voice v=2 phase-locked to mainPhase)
      let gSum = 0;
      for (let v = 0; v < 5; v++) {
        const pv = v === 2 ? mainPhase : growlPhases[v];
        const dtv = clamp(dt * growlRatios[v], 0, 0.48);
        const s = 2 * pv - 1 - inlineBlep(pv, dtv);
        gSum += s * GROWL_GAINS_5[v];
        if (v !== 2) {
          let np = pv + dtv;
          if (np >= 1) np -= 1;
          growlPhases[v] = np;
        }
      }
      const gScaled = gSum * 0.36 * cfg.bodyGain;
      // 90 Hz HPF on growl layer so sub owns < 90 Hz cleanly
      const gHp = gb0 * gScaled + gz1;
      gz1 = gb1 * gScaled - ga1 * gHp + gz2;
      gz2 = gb2 * gScaled - ga2 * gHp;
      bodyRaw = gHp;
    }

    mainPhase += dt;
    if (mainPhase >= 1) mainPhase -= 1;

    const artAmp =
      curArt === NOTE_ART_CODE.accent
        ? 1.18
        : curArt === NOTE_ART_CODE.ghost
          ? 0.52
          : 1.0;
    const artBright =
      curArt === NOTE_ART_CODE.accent
        ? 1.2
        : curArt === NOTE_ART_CODE.ghost
          ? 0.65
          : 1.0;

    let fc =
      cfg.cutoffFixedHz > 0
        ? cfg.cutoffFixedHz + cfg.filterEnvFixedHz * filtEnv
        : curFreq * (cfg.cutoffMult + cfg.filterEnvMult * filtEnv);
    fc = clamp(fc * (0.72 + 0.35 * curVel01) * artBright, 35, maxFc);

    let breathAmpMul = 1.0;
    if (isGrowl) {
      const m1 = sin(growlLfoPh);
      growlLfoPh += growlLfoInc;
      if (growlLfoPh >= TAU) growlLfoPh -= TAU;
      fc = clamp(fc * (1 + 0.14 * m1), 35, maxFc);
    } else {
      const bf = sin(breathFiltPh);
      const ba = sin(breathAmpPh);
      breathFiltPh += breathFiltInc;
      if (breathFiltPh >= TAU) breathFiltPh -= TAU;
      breathAmpPh += breathAmpInc;
      if (breathAmpPh >= TAU) breathAmpPh -= TAU;
      fc = clamp(fc * (1 + 0.24 * bf), 35, maxFc);
      breathAmpMul = 1 + 0.095 * ba;
    }

    const g = tan((PI * fc) / sr);
    const a1 = 1 / (1 + g * (g + kSvf));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = bodyRaw - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;

    const gAmp = ampEnv * cfg.gain * curVel01 * artAmp * breathAmpMul;
    const xDrive = v2 * gAmp;
    growlOut[i] = stepAdaaTanh(adaaSt, xDrive);
    subOut[i] = subSample * gAmp;
  }

  // DC block & post-ADAA 2-pole LPF on saturated body, then combine with phase-locked sub + 30 Hz HPF
  applyDcBlockInPlace(growlOut, 20, sr);
  applyButterworth2InPlace(growlOut, 'lp', cfg.postLpfHz, sr);

  const mono = new Float64Array(totalLen);
  for (let i = 0; i < totalLen; i++) {
    mono[i] = growlOut[i] + subOut[i];
  }
  applyButterworth2InPlace(mono, 'hp', 30, sr);

  // Strictly mono: L === R
  const l = mono;
  const r = mono.slice();
  applyCosineTailFadeInPlace(l, r, Math.round(0.012 * sr));
  return { start: trackStart, l, r };
}

export const warmBassInstrument: Instrument<WarmBassPatch> = {
  kind: 'warm_bass',
  version: 1,
  renderNote(note: CompiledNote, patch: Readonly<WarmBassPatch>, ctx: NoteCtx): Voice {
    return renderWarmBassNotes([note], patch, ctx);
  },
  renderTrack(notes: readonly CompiledNote[], patch: Readonly<WarmBassPatch>, ctx: NoteCtx): Voice {
    return renderWarmBassNotes(notes, patch, ctx);
  },
};
