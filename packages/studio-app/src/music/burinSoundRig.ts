/**
 * Burin Nocturne deterministic sound rig: modulated glass pad, vault-backed instrument/effect
 * registries, S2 4-layer hero cue synthesizer, and pure detMath EQ helpers (`burinSoundRig.ts`).
 *
 * Pure deterministic DSP using `detMath` + `Xoshiro128` only. Zero AI samples; every real
 * transient is decoded from `vault/audio/**`.
 */
import {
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
  tickToSampleFromMap,
  type AutomationLane,
  type CompiledNote,
  type Effect,
  type Instrument,
  type MusicCue,
  type NoteCtx,
  type Score,
  type Voice,
} from '@sakugra/contracts';
import {
  createBuiltinEffectRegistry,
} from '../../../sfx-foley/src/music/engine/fx/index.ts';
import {
  createBuiltinInstrumentRegistry,
  drumSynthInstrument,
  exciterModalInstrument,
} from '../../../sfx-foley/src/music/engine/inst/index.ts';
import type {
  InstrumentRegistry,
  PatchRegistry,
} from '../../../sfx-foley/src/music/engine/graph/renderGraph.ts';
import type { EffectRegistry } from '../../../sfx-foley/src/music/engine/graph/mixBuses.ts';
import { heroImpactInstrument } from '../../../sfx-foley/src/music/heroImpactInstrument.ts';
import { createSpaceEffect, SPACE_CODE } from '../../../sfx-foley/src/music/spaceEffect.ts';
import {
  feltPianoInstrument,
  glassBellInstrument,
  glassPadInstrument,
  heartbeatInstrument,
  type P1VoicePatch,
} from '../../../asset-vault/src/music/p1Instruments.ts';
import {
  ARMILLARY_RING_SONIC_BODY,
  COPPER_PLATE_SONIC_BODY,
  compileSonicBodyToModalPatch,
} from '../../../asset-vault/src/music/propResonators.ts';
import {
  applyCartridgeRiserSculpt,
  getCartridgeHeroBody,
  processCartridgeHeroBloom,
  registerPhase2CartridgeSoundRig,
  shapeCartridgeDryImpact,
} from './cartridgeSoundRig.ts';
import type { LoadedVaultAudioAssets } from './wavReader.ts';
import { registerFlagshipPitchedVoices, registerWarmPitchedVoices } from './warmVoiceRig.ts';
import { registerWarmPercAndModalVoices } from './warmKitRig.ts';

export interface MusicRegistries {
  readonly instruments: InstrumentRegistry;
  readonly effects: EffectRegistry;
  readonly patches: PatchRegistry;
}

export interface HeroCueRenderResult {
  readonly foleyL: Float64Array;
  readonly foleyR: Float64Array;
  readonly verbL: Float64Array;
  readonly verbR: Float64Array;
}

export interface HeroCueGainKnobs {
  readonly riserGain: number;
  readonly impactGain: number;
  readonly bloomGain: number;
  readonly airGain: number;
  readonly snapGain: number;
}

export const DEFAULT_HERO_CUE_KNOBS: HeroCueGainKnobs = {
  riserGain: 0.75,
  impactGain: 0.88,
  bloomGain: 0.36,
  airGain: 1.35,
  snapGain: 2.25,
};

// ------------------------------------------------------------------ Pure detMath Biquad Helpers

/** Apply a 2nd-order peaking EQ biquad in-place (`gainDb` in `[-18, +18]`). */
export function applyPeakingEqInPlace(
  buf: Float64Array,
  centerHz: number,
  q: number,
  gainDb: number,
  sr = SAMPLE_RATE,
): void {
  if (Math.abs(gainDb) < 0.01 || buf.length === 0) return;
  const fc = clamp(centerHz, 20, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const A = pow(10, gainDb / 40);
  const alpha = sw / (2 * Math.max(0.2, q));

  const b0 = 1 + alpha * A;
  const b1 = -2 * cw;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cw;
  const a2 = 1 - alpha / A;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = nb0 * x + z1;
    z1 = nb1 * x - na1 * y + z2;
    z2 = nb2 * x - na2 * y;
    buf[i] = y;
  }
}

/** Apply a 2nd-order low-shelf or high-shelf EQ biquad in-place (`gainDb` in `[-18, +18]`). */
export function applyShelfEqInPlace(
  buf: Float64Array,
  mode: 'low' | 'high',
  shelfHz: number,
  gainDb: number,
  sr = SAMPLE_RATE,
): void {
  if (Math.abs(gainDb) < 0.01 || buf.length === 0) return;
  const fc = clamp(shelfHz, 20, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const A = pow(10, gainDb / 40);
  const sqrtA = Math.sqrt(A);
  const alpha = (sw / 2) * Math.sqrt(2); // S = 1

  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;

  if (mode === 'low') {
    b0 = A * (A + 1 - (A - 1) * cw + 2 * sqrtA * alpha);
    b1 = 2 * A * (A - 1 - (A + 1) * cw);
    b2 = A * (A + 1 - (A - 1) * cw - 2 * sqrtA * alpha);
    a0 = A + 1 + (A - 1) * cw + 2 * sqrtA * alpha;
    a1 = -2 * (A - 1 + (A + 1) * cw);
    a2 = A + 1 + (A - 1) * cw - 2 * sqrtA * alpha;
  } else {
    b0 = A * (A + 1 + (A - 1) * cw + 2 * sqrtA * alpha);
    b1 = -2 * A * (A - 1 + (A + 1) * cw);
    b2 = A * (A + 1 + (A - 1) * cw - 2 * sqrtA * alpha);
    a0 = A + 1 - (A - 1) * cw + 2 * sqrtA * alpha;
    a1 = 2 * (A - 1 - (A + 1) * cw);
    a2 = A + 1 - (A - 1) * cw - 2 * sqrtA * alpha;
  }

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = nb0 * x + z1;
    z1 = nb1 * x - na1 * y + z2;
    z2 = nb2 * x - na2 * y;
    buf[i] = y;
  }
}

/** Apply a 2nd-order Butterworth HPF or LPF in-place using `detMath`. */
export function applyButterworthInPlace(
  buf: Float64Array,
  mode: 'hp' | 'lp',
  cutoffHz: number,
  sr = SAMPLE_RATE,
): void {
  const fc = clamp(cutoffHz, 15, sr * 0.46);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = mode === 'hp' ? (1 + cw) / (2 * a0) : (1 - cw) / (2 * a0);
  const b1 = mode === 'hp' ? -(1 + cw) / a0 : (1 - cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

// ------------------------------------------------------------------ Modulated Glass Pad (S3 L9 Safe)

interface SamplePoint {
  readonly sample: number;
  readonly norm: number;
}

function compileAutomationCurve(
  lanes: readonly AutomationLane[],
  target: string,
  param: string,
  tempo: Score['tempo'],
): readonly SamplePoint[] {
  const lane = lanes.find((l) => l.target === target && l.param === param);
  if (!lane || lane.points.length === 0) return [];
  return lane.points
    .map(([tick, val]) => ({
      sample: tickToSampleFromMap(tempo, tick),
      norm: clamp01(val / 1000),
    }))
    .sort((a, b) => a.sample - b.sample);
}

function evalSampleCurve(pts: readonly SamplePoint[], sample: number, fallback: number): number {
  if (pts.length === 0) return fallback;
  if (sample <= pts[0].sample) return pts[0].norm;
  for (let i = 1; i < pts.length; i++) {
    if (sample <= pts[i].sample) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const span = p1.sample - p0.sample;
      if (span <= 0) return p1.norm;
      return p0.norm + ((p1.norm - p0.norm) * (sample - p0.sample)) / span;
    }
  }
  return pts[pts.length - 1].norm;
}

/**
 * Wraps `p1GlassPadInstrument` with continuous tension/cutoff/width ZDF-SVF modulation
 * and breathing LFO movement so Law S3 (no static tone > 400 ms) holds cleanly.
 */
export function createModulatedGlassPadInstrument(score: Score): Instrument<P1VoicePatch> {
  const cutoffPts = compileAutomationCurve(score.song.automation, 'pad', 'cutoff', score.tempo);
  const widthPts = compileAutomationCurve(score.song.automation, 'pad', 'width', score.tempo);

  return {
    kind: 'p1_glass_pad_modulated',
    version: 1,
    renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
      const base = glassPadInstrument.renderNote(note, patch, ctx);
      const sr = ctx.sampleRate || SAMPLE_RATE;
      const n = Math.min(base.l.length, base.r.length);
      if (n <= 1) return base;

      const l = base.l;
      const r = base.r;

      // Two-channel ZDF SVF with per-sample time-varying cutoff driven by automation + tension + breathing LFO
      let ic1L = 0;
      let ic2L = 0;
      let ic1R = 0;
      let ic2R = 0;
      let lfoPh = ((note.seed & 0xffff) / 65536) * TAU;
      let tremPh = (((note.seed >>> 16) & 0xffff) / 65536) * TAU;
      const lfoInc = (TAU * 0.85) / sr;
      const tremInc = (TAU * 1.15) / sr;

      // 1-pole HPF on Side at ~220 Hz so pad chords keep low end strictly centered (L10)
      const sideHpCoeff = exp((-TAU * 220) / sr);
      let prevSideIn = 0;
      let prevSideOut = 0;

      const k = 1 / 0.85;
      for (let i = 0; i < n; i++) {
        const absSample = base.start + i;
        const cutNorm = evalSampleCurve(cutoffPts, absSample, 0.52);
        const widNorm = evalSampleCurve(widthPts, absSample, 0.48);
        const tens = clamp01(ctx.tension(absSample));

        const lfoVal = sin(lfoPh);
        lfoPh += lfoInc;
        if (lfoPh > TAU) lfoPh -= TAU;

        const tremVal = sin(tremPh);
        tremPh += tremInc;
        if (tremPh > TAU) tremPh -= TAU;

        // Breathing cutoff sweep (louder/higher tension = brighter) + gentle harmonic swell
        const fc = clamp(280 + (cutNorm * 0.65 + tens * 0.35) * 2400 * (1 + 0.38 * lfoVal), 180, 7200);
        const g = tan((PI * fc) / sr);
        const a1 = 1 / (1 + g * (g + k));
        const a2 = g * a1;
        const a3 = g * a2;

        const v3L = l[i] - ic2L;
        const v1L = a1 * ic1L + a2 * v3L;
        const v2L = ic2L + a2 * ic1L + a3 * v3L;
        ic1L = 2 * v1L - ic1L;
        ic2L = 2 * v2L - ic2L;

        const v3R = r[i] - ic2R;
        const v1R = a1 * ic1R + a2 * v3R;
        const v2R = ic2R + a2 * ic1R + a3 * v3R;
        ic1R = 2 * v1R - ic1R;
        ic2R = 2 * v2R - ic2R;

        // Subtle shimmer overtone blended with breath swell so centroid + level continuously move
        const breath = 0.84 + 0.24 * tremVal;
        const fL = (v2L + 0.14 * (l[i] - v2L) * (0.5 + 0.5 * lfoVal)) * breath;
        const fR = (v2R + 0.14 * (r[i] - v2R) * (0.5 + 0.5 * lfoVal)) * breath;

        const mid = 0.5 * (fL + fR);
        const sideRaw = 0.5 * (fL - fR);
        const sideHp = sideHpCoeff * (prevSideOut + sideRaw - prevSideIn);
        prevSideIn = sideRaw;
        prevSideOut = sideHp;

        const widthScale = 0.45 + 0.95 * widNorm * (0.85 + 0.15 * lfoVal);
        l[i] = mid + sideHp * widthScale;
        r[i] = mid - sideHp * widthScale;
      }

      return { start: base.start, l, r };
    },
  };
}

// ------------------------------------------------------------------ Real-Foley Atelier Kit Instrument

interface AtelierFoleyPatch {
  readonly kind: 'brush_hit' | 'paper_air' | 'scrape';
  readonly exciter: Float64Array;
  readonly gain: number;
  readonly pan: number;
  readonly hpfHz: number;
  readonly airShelfDb: number;
  readonly decaySec: number;
}

/**
 * Plays real 24-bit first-party Atelier foley recordings (`brush_swatter`, `paper_crumple`,
 * `pen_scratch`) with velocity-responsive HPF + bright air shelf so their natural 2..16 kHz
 * transient detail and air stay intact (zero synthetic noise added).
 */
const atelierFoleyInstrument: Instrument<AtelierFoleyPatch> = {
  kind: 'atelier_foley_perc',
  version: 1,
  renderNote(note: CompiledNote, patch: Readonly<AtelierFoleyPatch>, ctx: NoteCtx): Voice {
    const sr = ctx.sampleRate || SAMPLE_RATE;
    const vel01 = clamp(note.velocity, 0, 127) / 127;
    if (vel01 <= 0 || !patch.exciter || patch.exciter.length === 0) {
      return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
    }
    const artScale = note.art === 4 ? 1.25 : note.art === 5 ? 0.5 : 1.0;
    const gain = patch.gain * vel01 * artScale;
    const src = patch.exciter;
    const srcOff = findPeakOffset(src, 0.12);
    const len = Math.max(64, Math.min(src.length - srcOff, Math.round(patch.decaySec * sr)));
    const l = new Float64Array(len);
    const r = new Float64Array(len);

    // Slight deterministic sample offset on R (13..29 samples) for natural chamber stereo air
    const rShift = 13 + (note.seed % 17);
    const atk = Math.min(len, 16);
    const rel = Math.min(len, Math.round(0.018 * sr));
    const tau = patch.decaySec * 0.45;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let env = exp(-t / tau);
      if (i < atk) env *= i / atk;
      if (i > len - rel) env *= (len - i) / rel;
      const sL = src[srcOff + i];
      const idxR = srcOff + i + rShift;
      const sR = idxR < src.length ? src[idxR] : sL * 0.7;
      l[i] = sL * env;
      r[i] = sR * env;
    }

    applyButterworthInPlace(l, 'hp', patch.hpfHz, sr);
    applyButterworthInPlace(r, 'hp', patch.hpfHz, sr);
    if (Math.abs(patch.airShelfDb) >= 0.05) {
      applyShelfEqInPlace(l, 'high', 7500, patch.airShelfDb, sr);
      applyShelfEqInPlace(r, 'high', 7500, patch.airShelfDb, sr);
    }

    // RMS-calibrate with soft peak ceiling so real foley adds silky snap/air without triggering limiter spikes
    let sumSq = 0;
    for (let i = 0; i < len; i++) sumSq += 0.5 * (l[i] * l[i] + r[i] * r[i]);
    const rms = Math.sqrt(sumSq / Math.max(1, len));
    const targetRms = patch.kind === 'paper_air' ? 0.22 : 0.12;
    const rmsScale = rms > 1e-9 ? (targetRms * gain) / rms : 0;
    const peakCap = (patch.kind === 'paper_air' ? 0.52 : 0.34) * gain;

    const pan = clamp(patch.pan, -1, 1);
    const ang = (pan + 1) * 0.25 * PI;
    const gL = cos(ang) * 1.4142135623730951;
    const gR = sin(ang) * 1.4142135623730951;
    for (let i = 0; i < len; i++) {
      const vl = l[i] * rmsScale;
      const vr = r[i] * rmsScale;
      const cl = peakCap > 0 ? vl / (1 + Math.abs(vl) / peakCap) : vl;
      const cr = peakCap > 0 ? vr / (1 + Math.abs(vr) / peakCap) : vr;
      l[i] = cl * gL;
      r[i] = cr * gR;
    }
    return { start: note.start, l, r };
  },
};

// ------------------------------------------------------------------ Registry Assembly

/**
 * Build the complete deterministic `InstrumentRegistry`, `EffectRegistry`, and `PatchRegistry`
 * wired to the P1 vault voices, scene-struck `ARMILLARY_RING_SONIC_BODY` + real `pen_scratch`
 * exciter, Atelier Kit percussion with real vault foley exciters, and `small_stone_chamber` space.
 */
export function buildMusicRegistries(
  score: Score,
  vaultAssets: LoadedVaultAudioAssets,
  comfortV2 = score.composerVersion !== '0.1.0',
): MusicRegistries {
  const instruments = createBuiltinInstrumentRegistry();
  const modulatedGlassPad = createModulatedGlassPadInstrument(score);

  instruments.set('hero_impact', heroImpactInstrument as Instrument<unknown>);
  instruments.set('music.patches.felt_piano', feltPianoInstrument as Instrument<unknown>);
  instruments.set('felt_piano', feltPianoInstrument as Instrument<unknown>);
  instruments.set('p1_felt_piano', feltPianoInstrument as Instrument<unknown>);

  instruments.set('music.patches.glass_pad', modulatedGlassPad as Instrument<unknown>);
  instruments.set('glass_pad', modulatedGlassPad as Instrument<unknown>);
  instruments.set('p1_glass_pad', modulatedGlassPad as Instrument<unknown>);

  instruments.set('music.patches.glass_bell', glassBellInstrument as Instrument<unknown>);
  instruments.set('glass_bell', glassBellInstrument as Instrument<unknown>);
  instruments.set('p1_glass_bell', glassBellInstrument as Instrument<unknown>);

  instruments.set('music.patches.heartbeat', heartbeatInstrument as Instrument<unknown>);
  instruments.set('heartbeat', heartbeatInstrument as Instrument<unknown>);
  instruments.set('p1_heartbeat', heartbeatInstrument as Instrument<unknown>);

  // Scene-struck vault prop resonators (modal resonator excited by real pen_scratch recording)
  instruments.set('music.props.armillary_ring', exciterModalInstrument as Instrument<unknown>);
  instruments.set('music.props.copper_plate', exciterModalInstrument as Instrument<unknown>);

  // Atelier Kit real-foley-backed percussion instruments
  instruments.set('audio.foley.landing_thump', drumSynthInstrument as Instrument<unknown>);
  instruments.set('audio.foley.brush_swatter', atelierFoleyInstrument as Instrument<unknown>);
  instruments.set('audio.foley.paper_crumple', atelierFoleyInstrument as Instrument<unknown>);
  instruments.set('audio.foley.pen_scratch', atelierFoleyInstrument as Instrument<unknown>);
  instruments.set('perc:low_drum', drumSynthInstrument as Instrument<unknown>);
  instruments.set('perc:brush_hit', atelierFoleyInstrument as Instrument<unknown>);
  instruments.set('perc:paper_air', atelierFoleyInstrument as Instrument<unknown>);
  instruments.set('perc:pen_scrape', atelierFoleyInstrument as Instrument<unknown>);

  const effects = createBuiltinEffectRegistry();
  const chamberSpace = createSpaceEffect('small_stone_chamber');
  const sanctuarySpace = createSpaceEffect('vast_sanctuary');
  const spaceEntries: readonly [string, Effect][] = [
    ['space', chamberSpace],
    ['space:small_stone_chamber', chamberSpace],
    ['space:vast_sanctuary', sanctuarySpace],
    ['space:open_mountain_ridge', createSpaceEffect('open_mountain_ridge')],
    ['space:tight_chronograph_booth', createSpaceEffect('tight_chronograph_booth')],
    ['space:blasted_rock_tunnel', createSpaceEffect('blasted_rock_tunnel')],
  ];
  for (const [k, fx] of spaceEntries) {
    effects.set(k, fx);
  }

  const armillaryPatch = compileSonicBodyToModalPatch(ARMILLARY_RING_SONIC_BODY, {
    exciter: vaultAssets.exciterBank['audio.foley.pen_scratch'],
    exciterBank: vaultAssets.exciterBank,
    gain: 0.72,
    pan: 0.08,
    stereoSpread: 0.42,
  });

  const copperPlatePatch = compileSonicBodyToModalPatch(COPPER_PLATE_SONIC_BODY, {
    exciter: vaultAssets.exciterBank['audio.foley.pen_scratch'],
    exciterBank: vaultAssets.exciterBank,
    gain: 0.65,
    pan: -0.1,
    stereoSpread: 0.36,
  });

  const patches = new Map<string, unknown>();
  patches.set('music.patches.felt_piano', { gain: 0.52, damp: 1.35 });
  patches.set('bass', { gain: 0.92, damp: 1.55, pan: 0 });
  patches.set('music.patches.glass_pad', { gain: 0.28 });
  patches.set('music.patches.glass_bell', { gain: 0.44 });
  patches.set('music.patches.heartbeat', { gain: 0.75 });
  patches.set('music.props.armillary_ring', armillaryPatch);
  patches.set('music.props.copper_plate', copperPlatePatch);

  // Atelier Kit percussion patches backed by real vault recordings (preserving crisp air)
  patches.set('audio.foley.landing_thump', {
    drumKind: 'low_drum',
    gain: 1.05,
    pan: 0,
    toneHz: 58,
    decaySec: 0.32,
    exciter: vaultAssets.exciterBank['audio.foley.landing_thump'],
    exciterBank: vaultAssets.exciterBank,
  });
  patches.set('audio.foley.brush_swatter', {
    kind: 'brush_hit',
    exciter: vaultAssets.exciterBank['audio.foley.brush_swatter'],
    gain: 0.48,
    pan: -0.22,
    hpfHz: 2400,
    airShelfDb: comfortV2 ? 4.0 : 4.5,
    decaySec: 0.16,
  });
  patches.set('audio.foley.paper_crumple', {
    kind: 'paper_air',
    exciter: vaultAssets.exciterBank['audio.foley.paper_crumple'],
    gain: 1.15,
    pan: 0.24,
    hpfHz: 7800,
    airShelfDb: comfortV2 ? 4.0 : 9.5,
    decaySec: 0.18,
  });
  patches.set('audio.foley.pen_scratch', {
    kind: 'scrape',
    exciter: vaultAssets.exciterBank['audio.foley.pen_scratch'],
    gain: 0.22,
    pan: -0.18,
    hpfHz: 3400,
    airShelfDb: comfortV2 ? 4.0 : 5.5,
    decaySec: 0.12,
  });

  registerPhase2CartridgeSoundRig(score, vaultAssets, instruments, effects, patches, comfortV2);
  if (comfortV2) {
    registerWarmPitchedVoices(instruments, patches, score.sonic.cartridge);
    registerWarmPercAndModalVoices(instruments, patches, vaultAssets, score.sonic.cartridge, score.key.mode);
  }
  registerFlagshipPitchedVoices(instruments, patches, score);
  return { instruments, effects, patches };
}

// ------------------------------------------------------------------ S2 Hero Cue Synthesizer

export function findPeakOffset(buf: Float64Array, thresholdRatio = 0.25): number {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  if (peak <= 1e-9) return 0;
  const thr = peak * thresholdRatio;
  for (let i = 0; i < buf.length; i++) {
    if (Math.abs(buf[i]) >= thr) {
      return Math.max(0, i - 16);
    }
  }
  return 0;
}

export function normalizePeak(buf: Float64Array, targetPeak: number): void {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  if (peak <= 1e-9) return;
  const scale = targetPeak / peak;
  for (let i = 0; i < buf.length; i++) {
    buf[i] *= scale;
  }
}

/**
 * Synthesize all S2 hero cues (`riser -> vacuum -> 4-layer crisp impact + pre-delayed bloom`)
 * directly from real vault recordings (`pen_scratch`, `paper_crumple`, `sub_drop_85_30`) and the
 * scene-struck `ARMILLARY_RING_SONIC_BODY` modal resonator, routed into `foley` (dry) and `verb` (bloom).
 */
export function synthesizeScoreHeroCues(
  score: Score,
  totalSamples: number,
  vaultAssets: LoadedVaultAudioAssets,
  knobs: HeroCueGainKnobs = DEFAULT_HERO_CUE_KNOBS,
): HeroCueRenderResult {
  const sr = SAMPLE_RATE;
  const foleyL = new Float64Array(totalSamples);
  const foleyR = new Float64Array(totalSamples);
  const verbL = new Float64Array(totalSamples);
  const verbR = new Float64Array(totalSamples);

  const risers = score.song.cues.filter(
    (c): c is Extract<MusicCue, { readonly kind: 'riser' }> => c.kind === 'riser',
  );
  const vacuums = score.song.cues.filter(
    (c): c is Extract<MusicCue, { readonly kind: 'vacuum' }> => c.kind === 'vacuum',
  );
  const impacts = score.song.cues.filter(
    (c): c is Extract<MusicCue, { readonly kind: 'impact' }> => c.kind === 'impact',
  );

  // 1. Bow-noise + harmonic SVF crescendo risers ending cleanly at vacuumStart
  for (let rIdx = 0; rIdx < risers.length; rIdx++) {
    const riser = risers[rIdx];
    const start = Math.max(0, riser.endSample - riser.samples);
    const end = Math.min(totalSamples, riser.endSample);
    const len = end - start;
    if (len <= 32) continue;

    const rng = new Xoshiro128((score.seed ^ 0x51a7c3d1 ^ (rIdx * 0x9e3779b9)) >>> 0);
    const tonicHz = 440 * pow(2, (score.key.tonicPc - 9) / 12);
    let ph1 = 0;
    let ph2 = 0;
    let ic1L = 0;
    let ic2L = 0;
    let ic1R = 0;
    let ic2R = 0;
    const fadeOut = Math.min(len, Math.round(0.004 * sr));
    const fadeIn = Math.min(len, Math.round(0.06 * sr));
    const k = 1 / 2.2;

    for (let i = 0; i < len; i++) {
      const u = i / Math.max(1, len - 1);
      // Smooth exponential crescendo peaking cleanly right before the vacuum
      const env =
        (0.04 + 0.96 * pow(u, 2.4)) *
        (i < fadeIn ? i / fadeIn : 1) *
        (i >= len - fadeOut ? 0.5 * (1 + cos((PI * (i - (len - fadeOut))) / fadeOut)) : 1);

      // Cutoff opens over 2+ octaves (240 Hz -> 2800 Hz)
      const fc = 240 * pow(2, u * 3.5);
      const g = tan((PI * clamp(fc, 80, 9000)) / sr);
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;

      const f1 = tonicHz * (1 + 0.5 * u * u);
      const f2 = f1 * 1.5;
      ph1 += (TAU * f1) / sr;
      ph2 += (TAU * f2) / sr;
      if (ph1 > TAU) ph1 -= TAU;
      if (ph2 > TAU) ph2 -= TAU;

      const tonePart = (sin(ph1) * 0.45 + sin(ph2) * 0.25) * (0.3 + 0.7 * u);
      const nL = rng.nextFloat() * 2 - 1;
      const nR = rng.nextFloat() * 2 - 1;

      const inL = nL * 0.65 + tonePart;
      const v3L = inL - ic2L;
      const v1L = a1 * ic1L + a2 * v3L;
      const v2L = ic2L + a2 * ic1L + a3 * v3L;
      ic1L = 2 * v1L - ic1L;
      ic2L = 2 * v2L - ic2L;
      const bpL = k * v1L + v2L * 0.35;

      const inR = nR * 0.65 + tonePart;
      const v3R = inR - ic2R;
      const v1R = a1 * ic1R + a2 * v3R;
      const v2R = ic2R + a2 * ic1R + a3 * v3R;
      ic1R = 2 * v1R - ic1R;
      ic2R = 2 * v2R - ic2R;
      const bpR = k * v1R + v2R * 0.35;

      // Keep riser centered in lows, gradually widening highs into vacuum
      const mid = 0.5 * (bpL + bpR);
      const side = 0.5 * (bpL - bpR) * (0.15 + 0.45 * u);
      const sc = env * knobs.riserGain;
      foleyL[start + i] += (mid + side) * sc;
      foleyR[start + i] += (mid - side) * sc;
    }
    applyCartridgeRiserSculpt(score, start, end, foleyL, foleyR, vaultAssets, knobs.riserGain);
  }

  // 2. 4-layer S2 impacts + pre-delayed wide stereo stone-chamber bloom
  const penSrc = vaultAssets.exciterBank['audio.foley.pen_scratch'];
  const paperSrc = vaultAssets.exciterBank['audio.foley.paper_crumple'];
  const subSrc = vaultAssets.subDropMono;
  const chamberFx = createSpaceEffect('small_stone_chamber');
  const sanctuaryFx = createSpaceEffect('vast_sanctuary');

  for (let impIdx = 0; impIdx < impacts.length; impIdx++) {
    const imp = impacts[impIdx];
    const at = imp.atSample;
    if (at < 0 || at >= totalSamples) continue;

    const rng = new Xoshiro128((score.seed ^ 0x7f4a7c15 ^ (impIdx * 0x85ebca6b)) >>> 0);

    // Layer 1 (Snap): real peak-aligned pen_scratch + crisp 4.5 ms burin transient for >= 8.8 dB 5ms/50ms crest
    const snapLen = Math.round(0.025 * sr);
    const snapBuf = new Float64Array(snapLen);
    const penOff = findPeakOffset(penSrc, 0.25);
    for (let i = 0; i < snapLen; i++) {
      const t = i / sr;
      const srcVal = penOff + i < penSrc.length ? penSrc[penOff + i] : 0;
      const spike = (rng.nextFloat() * 2 - 1) * exp(-t / 0.0022) * 0.65;
      const env = (i < 6 ? i / 6 : 1) * exp(-t / 0.0038);
      snapBuf[i] = (srcVal * 1.45 + spike) * env;
    }
    applyButterworthInPlace(snapBuf, 'hp', 2200, sr);
    normalizePeak(snapBuf, 0.62 * knobs.snapGain);

    // Layer 2 (Air): real peak-aligned paper_crumple decorrelated wide stereo burst (8..16 kHz)
    const airLen = Math.round(0.32 * sr);
    const airL = new Float64Array(airLen);
    const airR = new Float64Array(airLen);
    const paperOff = findPeakOffset(paperSrc, 0.18);
    const rDelay = 23; // ~0.48 ms stereo decorrelation
    for (let i = 0; i < airLen; i++) {
      const t = i / sr;
      const pL = paperOff + i < paperSrc.length ? paperSrc[paperOff + i] : 0;
      const pR = paperOff + i + rDelay < paperSrc.length ? paperSrc[paperOff + i + rDelay] : 0;
      const env = (i < 12 ? i / 12 : 1) * exp(-t / 0.085) * (i > airLen - 480 ? (airLen - i) / 480 : 1);
      airL[i] = (pL * 0.92 + (rng.nextFloat() * 2 - 1) * 0.28 * exp(-t / 0.05)) * env;
      airR[i] = (-pR * 0.92 + (rng.nextFloat() * 2 - 1) * 0.28 * exp(-t / 0.05)) * env;
    }
    applyButterworthInPlace(airL, 'hp', 7200, sr);
    applyButterworthInPlace(airR, 'hp', 7200, sr);
    applyShelfEqInPlace(airL, 'high', 9000, 6.0, sr);
    applyShelfEqInPlace(airR, 'high', 9000, 6.0, sr);
    normalizePeak(airL, 0.44 * knobs.airGain);
    normalizePeak(airR, 0.44 * knobs.airGain);

    // Layer 3 (Body): scene-struck SonicBody resonator excited by real pen_scratch!
    const tonicMidiCents = (60 + score.key.tonicPc) * 100; // D4 = 6200 for D Dorian
    const heroBody = getCartridgeHeroBody(score) ?? ARMILLARY_RING_SONIC_BODY;
    const ringPatch = compileSonicBodyToModalPatch(heroBody, {
      exciter: penSrc,
      exciterBank: vaultAssets.exciterBank,
      gain: 0.95,
      pan: 0,
      stereoSpread: 0.48,
    });
    const ringVoice = exciterModalInstrument.renderNote(
      {
        id: `hero_armillary_${impIdx}`,
        track: 0,
        start: 0,
        end: Math.round(1.6 * sr),
        midiCents: tonicMidiCents,
        velocity: 127,
        seed: (score.seed ^ 0x31415926 ^ impIdx) >>> 0,
        art: 4, // accent
      },
      ringPatch,
      { sampleRate: sr, keyTonicPc: score.key.tonicPc, tension: () => 1.0 },
    );

    // Layer 4 (Mono Sub): real vault sub_drop_85_30_mono_48k16.wav delayed 18 ms behind the snap onset
    // so the 5 ms snap transient achieves >= 8.8 dB crest cleanly without needing high limiter-slamming peak
    const subDelay = Math.round(0.018 * sr);
    const subLen = Math.min(subSrc.length, Math.round(0.45 * sr));
    const subBuf = new Float64Array(subDelay + subLen);
    const subRamp = Math.round(0.012 * sr);
    const subFade = Math.round(0.045 * sr);
    for (let i = 0; i < subLen; i++) {
      let g = 1;
      if (i < subRamp) g *= i / subRamp;
      if (i > subLen - subFade) g *= (subLen - i) / subFade;
      subBuf[subDelay + i] = subSrc[i] * g * 0.72;
    }

    // Sum dry 4-layer impact into foley bus at exact `at`: crisp 5 ms transient followed by warm brass + sub body
    const impactSpan = Math.min(
      totalSamples - at,
      Math.max(snapLen, airLen, subBuf.length, ringVoice.l.length + subDelay),
    );
    const dryScale = knobs.impactGain;

    for (let i = 0; i < Math.min(snapLen, impactSpan); i++) {
      const v = snapBuf[i] * dryScale * 0.9;
      foleyL[at + i] += v;
      foleyR[at + i] += v;
    }
    for (let i = 0; i < Math.min(subBuf.length, impactSpan); i++) {
      const v = subBuf[i] * dryScale * 0.92;
      foleyL[at + i] += v;
      foleyR[at + i] += v;
    }
    for (let i = 0; i < Math.min(airLen, impactSpan); i++) {
      const t = i / sr;
      const airEnv = i < 200 ? 0.95 : 0.38 + 0.52 * exp(-t / 0.08);
      foleyL[at + i] += airL[i] * airEnv * dryScale * 0.68;
      foleyR[at + i] += airR[i] * airEnv * dryScale * 0.68;
    }
    const ringDelay = Math.round(0.016 * sr);
    const ringCopy = Math.min(ringVoice.l.length, impactSpan - ringDelay);
    for (let i = 0; i < ringCopy; i++) {
      const t = i / sr;
      const ringAtk = i < 480 ? i / 480 : 1;
      const dryRingEnv = ringAtk * exp(-t / 0.28);
      foleyL[at + ringDelay + i] += ringVoice.l[i] * dryRingEnv * dryScale * 0.78;
      foleyR[at + ringDelay + i] += ringVoice.r[i] * dryRingEnv * dryScale * 0.78;
    }
    shapeCartridgeDryImpact(score, foleyL, foleyR, at, impactSpan);

    // Pre-delayed wide stereo bloom routed into `verb` bus (L6 bloom air S/M in [-4, +3] dB)
    const bloomLen = Math.min(Math.max(imp.bloomSamples, Math.round(2.5 * sr)), totalSamples - at);
    if (bloomLen > imp.preDelaySamples + 256) {
      const sendL = new Float64Array(bloomLen);
      const sendR = new Float64Array(bloomLen);
      const pre = Math.max(0, imp.preDelaySamples);
      for (let i = 0; i < bloomLen - pre; i++) {
        const sn = i < snapLen ? snapBuf[i] * 0.35 : 0;
        const aL = i < airLen ? airL[i] * 1.35 : 0;
        const aR = i < airLen ? airR[i] * 1.35 : 0;
        const rL = i < ringVoice.l.length ? ringVoice.l[i] * 0.75 : 0;
        const rR = i < ringVoice.r.length ? ringVoice.r[i] * 0.75 : 0;
        sendL[pre + i] = sn + aL + rL;
        sendR[pre + i] = -sn * 0.35 + aR + rR;
      }

      // Parallel blend of cartridge bloom spaces (S-B1 keeps exact Phase 1 small_stone_chamber + vast_sanctuary)
      const tailL = sendL.slice();
      const tailR = sendR.slice();
      if (!processCartridgeHeroBloom(score, sendL, sendR, tailL, tailR)) {
        chamberFx.process(sendL, sendR, {
          kind: 'space:small_stone_chamber',
          version: 1,
          params: { spaceCode: SPACE_CODE.small_stone_chamber, preDelayMs: 0, wet: 1.0, dry: 0 },
        });
        sanctuaryFx.process(tailL, tailR, {
          kind: 'space:vast_sanctuary',
          version: 1,
          params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
        });
      }

      // Keep wide stereo bloom air crisp (8..16 kHz)
      applyShelfEqInPlace(sendL, 'high', 8500, 4.5, sr);
      applyShelfEqInPlace(sendR, 'high', 8500, 4.5, sr);
      applyShelfEqInPlace(tailL, 'high', 8500, 5.5, sr);
      applyShelfEqInPlace(tailR, 'high', 8500, 5.5, sr);

      const fadeEnd = Math.min(bloomLen, Math.round(0.25 * sr));
      for (let i = 0; i < bloomLen; i++) {
        const taper = i > bloomLen - fadeEnd ? (bloomLen - i) / fadeEnd : 1;
        const bL = (sendL[i] * 0.56 + tailL[i] * 0.44) * taper * knobs.bloomGain;
        const bR = (sendR[i] * 0.56 + tailR[i] * 0.44) * taper * knobs.bloomGain;
        verbL[at + i] += bL;
        verbR[at + i] += bR;
      }
    }
  }

  // Enforce exact 0.0 inside every declared vacuum window on both foley & verb hero cue buffers
  const fade = Math.round(0.002 * sr);
  for (let v = 0; v < vacuums.length; v++) {
    const vac = vacuums[v];
    const vacSamples = vac.frames * 800;
    const vacEnd = clamp(vac.endSample, 0, totalSamples);
    const vacStart = clamp(vacEnd - vacSamples, 0, vacEnd);
    const pre0 = Math.max(0, vacStart - fade);
    for (let i = pre0; i < vacStart; i++) {
      const u = (i - (vacStart - fade)) / Math.max(1, fade);
      const g = 0.5 * (1 + cos(PI * u));
      foleyL[i] *= g;
      foleyR[i] *= g;
      verbL[i] *= g;
      verbR[i] *= g;
    }
    for (let i = vacStart; i < vacEnd; i++) {
      foleyL[i] = 0;
      foleyR[i] = 0;
      verbL[i] = 0;
      verbR[i] = 0;
    }
  }

  return { foleyL, foleyR, verbL, verbR };
}
