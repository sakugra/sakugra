/**
 * Pro Studio-Clean & Aggressive Serum-Style HyperSynth in Deterministic Float64 (`hyperSynth.ts`).
 *
 * Engineered around real-world Serum 2 / Vital / Hyperpop / Neuro / Complextro best practices:
 *  - **True Split-Band Architecture:** Independent mono Sine Sub (`< monoBelowHz`) completely
 *    BYPASSES distortion, Disperser, OTT, and stereo width, while the mid/high layer is strictly
 *    high-passed at `monoBelowHz` (default `150 Hz`) before distortion -> zero low-end mud!
 *  - **Clean Oscillator Foundations:** PolyBLEP Saw / Pulse or 11-octave mipmapped wavetables on
 *    Osc A (`1..9` voice JP-8000 / `super_exp` unison), paired with a **pure Sine/Tri/Saw/WT Osc B**
 *    for clean, glassy, musical audio-rate FM-from-B (zero chaotic noise intermodulation).
 *  - **Studio Air Noise Layer (`airNoiseMix`):** Subtle band-passed `6.5..13.5 kHz` stereo noise
 *    following the amp envelope for glossy hyperpop sheen without harsh distortion fizz.
 *  - **Legato Portamento Glide (`glideFromMidi` / `glideSec`):** Fast `15..35 ms` exponential
 *    pitch slides for bouncy modern hyperpop leads and neuro basses.
 *  - **Surgical Studio FX Rack (`applyHyperSynthRackInPlace`):**
 *      Split `< monoBelowHz` (clean mono sub) vs `>= monoBelowHz` (mid/high) ->
 *      Controlled Disperser -> Subtle Pre-Dist Hyper -> 4x Oversampled Saturation ->
 *      Surgical RBJ Peaking/Shelf EQ (`400 Hz` mud scoop, `3.2 kHz` harshness dip, `8.5 kHz` air shelf) ->
 *      Restrained Punchy OTT (`35%..55%`) -> Post-Clip LPF -> Re-sum with Clean Mono Sub!
 *
 * Pure `@sakugra/contracts` `detMath`; zero Node built-in imports.
 */
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  exp,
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
import {
  createCombFilterState,
  createFormantFilterState,
  stepCombFilter,
  stepFormantFilter,
  type CombFilterMode,
} from '../dsp/combFormantFilter.ts';
import { createLadderZdfState, stepLadderZdf, type LadderFilterMode } from '../dsp/ladderZdf.ts';
import { designButterworth2, stepBiquad } from '../dsp/lr4.ts';
import { createWavefoldState, stepWavefold } from '../dsp/wavefolder.ts';
import { detTanh as tanh } from '../fx/adaa.ts';
import { applyDisperserInPlace } from '../fx/disperser.ts';
import { applyHyperDimensionInPlace } from '../fx/hyperDimension.ts';
import { applyOttInPlace } from '../fx/ott.ts';
import { applySaturateInPlace, type SaturateMode } from '../fx/saturate.ts';
import { applyButterworth2InPlace, applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import { computeSupersawDetuneOffsets, panGain, type UnisonPhaseMode } from './supersawV2.ts';
import {
  createModMatrix,
  envFromSecs,
  evalEnvV2,
  evalRoute,
  noteModInputs,
  onePoleHpG,
  stepModLfos,
  type ModFrame,
  type ModMatrix,
} from './synthV2Common.ts';
import {
  applyPhaseWarp,
  getWavetableBank,
  phaseWarpBandwidth,
  sampleWavetableMip,
  type WavetableWarpMode,
} from './wavetableBank.ts';

export type HyperSynthPreset =
  | 'fm_monster_stack'
  | 'neuro_comb_reese'
  | 'hyperpop_razor_lead'
  | 'glitch_acid_chord'
  | 'cinema_soar_lead'
  | 'hoover_scream'
  | 'crushed_square_lead'
  | 'obxa_synth_brass';

export type HyperOscAWave = 'saw' | 'pulse' | 'pwm_saw' | 'wt' | 'saw_wt';
export type HyperOscBWave = 'sine' | 'tri' | 'saw' | 'wt';

export interface HyperSynthRackParams {
  /** Crossover below which the signal stays pure, clean, mono and bypasses ALL distortion/OTT (default `150 Hz`). */
  readonly monoBelowHz?: number;
  readonly disperserHz?: number;
  readonly disperserStages?: number;
  readonly disperserPinch?: number;
  readonly disperserMix?: number;
  readonly distMode?: SaturateMode;
  readonly distDriveDb?: number;
  readonly distMix?: number;
  readonly distDampHz?: number;
  /** Surgical boxy-mid mud scoop in dB around `mudHz` (default `-3.0 dB` @ `400 Hz`). */
  readonly mudScoopDb?: number;
  readonly mudHz?: number;
  /** Surgical presence harshness dip in dB around `harshHz` (default `-2.2 dB` @ `3200 Hz`). */
  readonly harshDipDb?: number;
  readonly harshHz?: number;
  /** Glossy studio air high-shelf boost in dB above `airHz` (default `+2.2 dB` @ `8500 Hz`). */
  readonly airShelfDb?: number;
  readonly airHz?: number;
  /** Restrained, punchy OTT depth (`0.35..0.55` recommended; default `0.45`). */
  readonly ottDepth?: number;
  readonly ottMidDb?: number;
  readonly ottHighDb?: number;
  readonly postMode?: SaturateMode;
  readonly postDriveDb?: number;
  readonly postDampHz?: number;
  readonly hyperMix?: number;
  readonly dimMix?: number;
  /** Sub-band trim in dB when recombining clean mono sub with sculpted mid/high (default `0`). */
  readonly subTrimDb?: number;
}

export interface HyperSynthPatch {
  readonly preset?: HyperSynthPreset;
  // Osc A (clean PolyBLEP saw/pulse or mipmapped wavetable carrier)
  readonly oscAWave?: HyperOscAWave;
  readonly sawBlend?: number; // for 'saw_wt': 0 = pure wt, 1 = pure PolyBLEP saw
  readonly pulseWidth?: number;
  readonly bankA?: string;
  readonly wtPosA?: number;
  readonly wtEnvA?: number;
  readonly warpModeA?: WavetableWarpMode;
  readonly warpAmountA?: number;
  readonly voices?: number;
  readonly detuneCents?: number;
  readonly detuneCurve?: UnisonDetuneCurve;
  readonly phaseMode?: UnisonPhaseMode;
  readonly spread?: number;
  readonly sideScale?: number;
  // Osc B (clean Sine/Tri/Saw/WT audio-rate FM modulator & octave edge layer)
  readonly oscBWave?: HyperOscBWave;
  readonly bankB?: string;
  readonly wtPosB?: number;
  readonly oscBSemi?: number;
  readonly oscBDetuneCents?: number;
  readonly fmFromB?: number; // clean musical FM index [0..1.2]
  readonly fmEnvFromB?: number;
  readonly rmFromB?: number;
  readonly oscBMix?: number;
  // Studio Air Noise Layer (glossy hyperpop sheen)
  readonly airNoiseMix?: number; // [0..0.15]
  // Legato Portamento Glide & Delayed Cinema Vibrato
  readonly glideFromMidi?: number;
  readonly glideSec?: number; // e.g. 0.018..0.045 s
  readonly vibRateHz?: number; // e.g. 5.2 Hz
  readonly vibDepthCents?: number; // e.g. 14 cents
  readonly vibDelaySec?: number; // seconds before vibrato starts blooming
  readonly vibRampSec?: number; // seconds to ramp vibrato from 0 to full depth
  // Independent Clean Mono Sub Anchor
  readonly subMix?: number;
  readonly subOctave?: number;
  readonly subDrive?: number;
  // Filter Stage 1: Vowel Formant (use sparingly — one signature character!)
  readonly formantMix?: number;
  readonly formantMorph?: number;
  readonly formantEnv?: number;
  readonly formantShiftOct?: number;
  readonly formantRes?: number;
  // Filter Stage 2: Comb+ / Comb- (use sparingly — never stack heavy Comb + Formant + Fold!)
  readonly combMode?: 'off' | CombFilterMode;
  readonly combSemi?: number;
  readonly combFreqHz?: number;
  readonly combKeyTrack?: number;
  readonly combRes?: number;
  readonly combDampHz?: number;
  readonly combMix?: number;
  // Filter Stage 3: ZDF 4-Pole Ladder + Optional Mild Wavefold
  readonly filterMode?: LadderFilterMode;
  readonly cutoffHz?: number;
  readonly filterEnvHz?: number;
  readonly resonance?: number;
  readonly filterDrive?: number;
  readonly fold?: number;
  readonly foldBias?: number;
  readonly keyTrack?: number;
  // Envelopes & Mod Matrix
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
  readonly rack?: HyperSynthRackParams;
  readonly pan?: number;
  readonly gain?: number;
}

export const HYPER_SYNTH_PRESETS: Readonly<Record<HyperSynthPreset, HyperSynthPatch>> = {
  /**
   * 1. Clean-Aggressive Modern Serum FM Bass/Riff (`fm_monster_stack`):
   *    - Clean PolyBLEP saw + spectral_monster_growl blend
   *    - Pure SINE Osc B (+12 semitones) for tight, glassy, musical FM punch (zero noise mud!)
   *    - Clean Mono Sub (bypasses rack distortion via split-band crossover!)
   *    - Snappy 0 ms filter pluck envelope + mild wavefold
   */
  fm_monster_stack: {
    oscAWave: 'saw_wt',
    sawBlend: 0.55,
    bankA: 'spectral_monster_growl',
    wtPosA: 0.18,
    wtEnvA: 0.48,
    warpModeA: 'bend',
    warpAmountA: 0.18,
    voices: 5,
    detuneCents: 16,
    detuneCurve: 'jp8k',
    spread: 0.72,
    sideScale: 0.52,
    oscBWave: 'sine', // Pure sine Osc B = clean, punchy, razor-defined Serum FM!
    oscBSemi: 12,
    oscBDetuneCents: 0,
    fmFromB: 0.28,
    fmEnvFromB: 0.42,
    rmFromB: 0.0,
    oscBMix: 0.12,
    airNoiseMix: 0.02,
    subMix: 0.62,
    subOctave: -1,
    subDrive: 1.12,
    formantMix: 0.0, // One clear character per patch: pure FM bite, zero formant mud!
    combMode: 'comb_pos',
    combSemi: 12,
    combKeyTrack: 1.0,
    combRes: 0.34,
    combDampHz: 5400,
    combMix: 0.18,
    filterMode: 'lp24',
    cutoffHz: 950,
    filterEnvHz: 6400,
    resonance: 0.22,
    filterDrive: 0.85,
    fold: 0.65,
    foldBias: 0.06,
    keyTrack: 0.45,
    attackSec: 0.003,
    decaySec: 0.20,
    sustain: 0.80,
    releaseSec: 0.12,
    filterAttackSec: 0.002,
    filterDecaySec: 0.22,
    filterSustain: 0.36,
    gain: 0.76,
  },

  /**
   * 2. Clean, Menacing Talking Neuro/Reese Bass (`neuro_comb_reese`):
   *    - Tight 5-voice PolyBLEP saw + acid_reese_fold (low 18c detune -> zero phasey thinness!)
   *    - ONE clear signature character: smooth Vowel Formant (`OO -> AH -> EH`) + pure Sine FM
   *    - Clean Mono Sub bypassing distortion + crisp midrange growl!
   */
  neuro_comb_reese: {
    oscAWave: 'saw_wt',
    sawBlend: 0.60,
    bankA: 'acid_reese_fold',
    wtPosA: 0.20,
    wtEnvA: 0.52,
    warpModeA: 'bend',
    warpAmountA: 0.22,
    voices: 5,
    detuneCents: 19,
    detuneCurve: 'jp8k',
    spread: 0.76,
    sideScale: 0.56,
    oscBWave: 'sine',
    oscBSemi: 7, // Fifth harmonic sine FM = dark neuro throat!
    oscBDetuneCents: 3,
    fmFromB: 0.22,
    fmEnvFromB: 0.32,
    rmFromB: 0.0,
    oscBMix: 0.08,
    airNoiseMix: 0.018,
    subMix: 0.66,
    subOctave: -1,
    subDrive: 1.15,
    formantMix: 0.54, // Hero character: rich talking throat vowel!
    formantMorph: 0.12,
    formantEnv: 0.62,
    formantShiftOct: -0.18,
    formantRes: 0.52, // Modest Q -> rich & vocal, zero ice-pick whistle!
    combMode: 'off', // Don't stack high-Q comb on top of vowel formant!
    filterMode: 'lp24',
    cutoffHz: 1100,
    filterEnvHz: 4800,
    resonance: 0.24,
    filterDrive: 0.90,
    fold: 0.45,
    foldBias: 0.08,
    keyTrack: 0.35,
    attackSec: 0.006,
    decaySec: 0.28,
    sustain: 0.86,
    releaseSec: 0.16,
    filterAttackSec: 0.008,
    filterDecaySec: 0.32,
    filterSustain: 0.42,
    gain: 0.78,
  },

  /**
   * 3. Glossy, Cutting Modern Hyperpop / Serum Supersaw Lead (`hyperpop_razor_lead`):
   *    - 7-voice JP-8000 Pure PolyBLEP Saw + +1 Octave Saw Osc B edge + subtle studio air noise
   *    - Snappy 0 ms filter pluck envelope + fast legato portamento glide
   *    - ZERO comb ringing or harsh wavefolding -> crystal-clean, huge, upfront hyperpop sheen!
   */
  hyperpop_razor_lead: {
    oscAWave: 'saw', // Pure PolyBLEP JP-8000 supersaw foundation!
    voices: 7,
    detuneCents: 22,
    detuneCurve: 'jp8k',
    spread: 0.90,
    sideScale: 0.62,
    oscBWave: 'saw', // +1 octave edge layer (Serum hyperpop recipe!)
    oscBSemi: 12,
    oscBDetuneCents: 6,
    fmFromB: 0.06, // Just a whisper of bright FM snap on attack
    fmEnvFromB: 0.12,
    rmFromB: 0.0,
    oscBMix: 0.22,
    airNoiseMix: 0.036, // Glossy white-noise studio sheen!
    subMix: 0.16,
    subOctave: -1,
    subDrive: 1.0,
    formantMix: 0.0,
    combMode: 'off',
    filterMode: 'lp24',
    cutoffHz: 1900,
    filterEnvHz: 9500, // Snappy hyperpop "pew/bite" transient!
    resonance: 0.18,
    filterDrive: 0.42,
    fold: 0.0,
    keyTrack: 0.65,
    attackSec: 0.002,
    decaySec: 0.16,
    sustain: 0.74,
    releaseSec: 0.14,
    filterAttackSec: 0.001,
    filterDecaySec: 0.14,
    filterSustain: 0.46,
    gain: 0.76,
  },

  /**
   * 4. Glossy Progressive Multi-Tone Hyperpop/Complextro Chord Wall (`glitch_acid_chord`):
   *    - 7-voice JP-8000 PolyBLEP Saw + pwm_acid_tear blend + studio air noise
   *    - Zero sub mud (`subMix: 0`), crystal chord-tone separation across 2 -> 8 stacked voices!
   */
  glitch_acid_chord: {
    oscAWave: 'saw_wt',
    sawBlend: 0.68,
    bankA: 'pwm_acid_tear',
    wtPosA: 0.22,
    wtEnvA: 0.45,
    warpModeA: 'bend',
    warpAmountA: 0.16,
    voices: 7,
    detuneCents: 20,
    detuneCurve: 'jp8k',
    spread: 0.96,
    sideScale: 0.70,
    oscBWave: 'sine',
    oscBSemi: 12,
    oscBDetuneCents: -4,
    fmFromB: 0.06,
    fmEnvFromB: 0.10,
    rmFromB: 0.0,
    oscBMix: 0.10,
    airNoiseMix: 0.028,
    subMix: 0.0,
    subOctave: -1,
    subDrive: 1.0,
    formantMix: 0.0,
    combMode: 'off',
    filterMode: 'lp24',
    cutoffHz: 2100,
    filterEnvHz: 8400,
    resonance: 0.16,
    filterDrive: 0.45,
    fold: 0.18,
    foldBias: 0.02,
    keyTrack: 0.65,
    attackSec: 0.003,
    decaySec: 0.18,
    sustain: 0.78,
    releaseSec: 0.15,
    filterAttackSec: 0.002,
    filterDecaySec: 0.18,
    filterSustain: 0.48,
    gain: 0.76,
  },

  /**
   * 5. Giant Pan-Out Soaring Cinema High Synth (`cinema_soar_lead`):
   *    - 9-voice JP-8000 PolyBLEP supersaw + loud +1 octave saw shimmer + warm -1 octave body
   *    - Delayed expressive cinema vibrato + bowed bloom envelope + silky air sheen
   *    - Built to scream loud, wide, and monumental over giant pan-out shots without ear fatigue!
   */
  cinema_soar_lead: {
    oscAWave: 'saw',
    voices: 9,
    detuneCents: 26,
    detuneCurve: 'jp8k',
    spread: 0.96,
    sideScale: 0.72,
    oscBWave: 'saw',
    oscBSemi: 12,
    oscBDetuneCents: 7,
    fmFromB: 0.04,
    fmEnvFromB: 0.06,
    rmFromB: 0.0,
    oscBMix: 0.34,
    airNoiseMix: 0.032,
    vibRateHz: 5.3,
    vibDepthCents: 15,
    vibDelaySec: 0.15,
    vibRampSec: 0.26,
    subMix: 0.30, // Warm -1 octave body so high notes feel giant instead of thin!
    subOctave: -1,
    subDrive: 1.25,
    formantMix: 0.0,
    combMode: 'off',
    filterMode: 'lp24',
    cutoffHz: 2600,
    filterEnvHz: 9600,
    resonance: 0.16,
    filterDrive: 0.58,
    fold: 0.0,
    keyTrack: 0.75,
    attackSec: 0.018,
    decaySec: 0.35,
    sustain: 0.92,
    releaseSec: 0.42,
    filterAttackSec: 0.055,
    filterDecaySec: 0.45,
    filterSustain: 0.78,
    filterReleaseSec: 0.38,
    gain: 0.80,
  },

  /**
   * 6. Alpha Juno Hoover Scream (`hoover_scream`):
   *    - PWM-Sawtooth (saw with LFO-swept flat sections) + thick stereo detune + octave sub
   *    - Pair with pitch glide + Hyper/Dimension chorus for the iconic groaning rave/cinema Hoover!
   */
  hoover_scream: {
    oscAWave: 'pwm_saw',
    pulseWidth: 0.52,
    voices: 7,
    detuneCents: 32,
    detuneCurve: 'jp8k',
    spread: 0.92,
    sideScale: 0.68,
    oscBWave: 'saw',
    oscBSemi: -12,
    oscBDetuneCents: 9,
    fmFromB: 0.04,
    fmEnvFromB: 0.06,
    rmFromB: 0.0,
    oscBMix: 0.34,
    airNoiseMix: 0.024,
    subMix: 0.42,
    subOctave: -1,
    subDrive: 1.25,
    formantMix: 0.0,
    combMode: 'off',
    filterMode: 'lp24',
    cutoffHz: 1800,
    filterEnvHz: 6200,
    resonance: 0.22,
    filterDrive: 1.05,
    fold: 0.18,
    keyTrack: 0.55,
    attackSec: 0.008,
    decaySec: 0.28,
    sustain: 0.90,
    releaseSec: 0.22,
    filterAttackSec: 0.015,
    filterDecaySec: 0.35,
    filterSustain: 0.68,
    filterReleaseSec: 0.22,
    lfos: [{ id: 'lfo1', shape: 'triangle', rateHz: 5.8 }],
    modRoutes: [{ source: 'lfo1', target: 'warp', amount: 0.78, bipolar: true }],
    gain: 0.80,
  },

  /**
   * 7. Crushed Raw Square / Pulse Lead (`crushed_square_lead`):
   *    - Hollow, aggressive, crushed odd-harmonic PolyBLEP Square/Pulse + +1 octave edge
   *    - Laser-straight pitch (zero spooky vibrato!) that cuts cleanly through giant brass walls!
   */
  crushed_square_lead: {
    oscAWave: 'pulse',
    pulseWidth: 0.42, // Crushed hollow square with sharp pulse bite!
    voices: 5,
    detuneCents: 18,
    detuneCurve: 'jp8k',
    spread: 0.86,
    sideScale: 0.62,
    oscBWave: 'saw',
    oscBSemi: 12,
    oscBDetuneCents: 5,
    fmFromB: 0.06,
    fmEnvFromB: 0.12,
    rmFromB: 0.0,
    oscBMix: 0.28,
    airNoiseMix: 0.036,
    subMix: 0.32, // Thick -1 octave body so high notes sound massive, never thin!
    subOctave: -1,
    subDrive: 1.30,
    formantMix: 0.0,
    combMode: 'off',
    filterMode: 'lp24',
    cutoffHz: 3200,
    filterEnvHz: 9400,
    resonance: 0.16,
    filterDrive: 1.10,
    fold: 0.12,
    keyTrack: 0.75,
    attackSec: 0.004,
    decaySec: 0.22,
    sustain: 0.92,
    releaseSec: 0.26,
    filterAttackSec: 0.004,
    filterDecaySec: 0.24,
    filterSustain: 0.76,
    filterReleaseSec: 0.24,
    gain: 0.82,
  },

  /**
   * 8. Oberheim OB-Xa Swelling Synth Brass (`obxa_synth_brass`):
   *    - Lush 7-voice PolyBLEP sawtooth into softer 2-pole (`lp12`) filter
   *    - Filter envelope opens 62 ms slower than note attack -> unmistakable monumental brass swell!
   */
  obxa_synth_brass: {
    oscAWave: 'saw',
    voices: 7,
    detuneCents: 22,
    detuneCurve: 'jp8k',
    spread: 0.96,
    sideScale: 0.72,
    oscBWave: 'saw',
    oscBSemi: 0,
    oscBDetuneCents: 11,
    fmFromB: 0.0,
    fmEnvFromB: 0.0,
    rmFromB: 0.0,
    oscBMix: 0.22,
    airNoiseMix: 0.022,
    subMix: 0.0,
    subOctave: -1,
    subDrive: 1.0,
    formantMix: 0.0,
    combMode: 'off',
    filterMode: 'lp12', // Signature OB-Xa 2-pole warm aggressive brass slope!
    cutoffHz: 780,
    filterEnvHz: 6800,
    resonance: 0.24,
    filterDrive: 0.78,
    fold: 0.0,
    keyTrack: 0.60,
    attackSec: 0.012,
    decaySec: 0.30,
    sustain: 0.90,
    releaseSec: 0.34,
    filterAttackSec: 0.062, // Swells from dark to bright brass right behind the note onset!
    filterDecaySec: 0.42,
    filterSustain: 0.56,
    filterReleaseSec: 0.30,
    gain: 0.78,
  },
};

// ---------------------------------------------------------------- Surgical RBJ Peaking & Shelf EQ

interface BiquadCoefs {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

function designPeakingEq(freqHz: number, gainDb: number, q: number, sr: number): BiquadCoefs {
  const fc = clamp(freqHz, 40, sr * 0.44);
  const a = pow(10.0, gainDb / 40.0);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2.0 * clamp(q, 0.3, 12.0));
  const a0 = 1.0 + alpha / a;
  const invA0 = 1.0 / a0;
  return {
    b0: (1.0 + alpha * a) * invA0,
    b1: (-2.0 * cw) * invA0,
    b2: (1.0 - alpha * a) * invA0,
    a1: (-2.0 * cw) * invA0,
    a2: (1.0 - alpha / a) * invA0,
  };
}

function designHighShelf(freqHz: number, gainDb: number, slope: number, sr: number): BiquadCoefs {
  const fc = clamp(freqHz, 800, sr * 0.44);
  const a = pow(10.0, gainDb / 40.0);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const alpha = (sw * 0.5) * Math.sqrt((a + 1.0 / a) * (1.0 / clamp(slope, 0.25, 2.0) - 1.0) + 2.0);
  const twoSqrtAAlpha = 2.0 * Math.sqrt(a) * alpha;
  const a0 = (a + 1.0) - (a - 1.0) * cw + twoSqrtAAlpha;
  const invA0 = 1.0 / a0;
  return {
    b0: a * ((a + 1.0) + (a - 1.0) * cw + twoSqrtAAlpha) * invA0,
    b1: -2.0 * a * ((a - 1.0) + (a + 1.0) * cw) * invA0,
    b2: a * ((a + 1.0) + (a - 1.0) * cw - twoSqrtAAlpha) * invA0,
    a1: 2.0 * ((a - 1.0) - (a + 1.0) * cw) * invA0,
    a2: ((a + 1.0) - (a - 1.0) * cw - twoSqrtAAlpha) * invA0,
  };
}

function applyBiquadCoefsInPlace(buf: Float64Array, c: BiquadCoefs): void {
  let z1 = 0;
  let z2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

/**
 * Pro Studio Split-Band Aggressive Synth FX Rack (`applyHyperSynthRackInPlace`):
 *   1. Splits cleanly at `monoBelowHz` (default `150 Hz`):
 *      - **Sub band (`< 150 Hz`)** is summed to pure mono and BYPASSES ALL distortion, Disperser & OTT!
 *      - **Mid/High band (`>= 150 Hz`)** gets:
 *          Subtle Pre-Dist Hyper -> Allpass Disperser -> 4x Oversampled Saturation ->
 *          Surgical EQ (`400 Hz` mud scoop, `3.2 kHz` harshness dip, `8.5 kHz` studio air shelf) ->
 *          Restrained Punchy OTT (`35%..55%`) -> Post-Damp -> Clean Re-sum with Pure Mono Sub!
 */
export function applyHyperSynthRackInPlace(
  l: Float64Array,
  r: Float64Array,
  params: Readonly<HyperSynthRackParams> = {},
  sr: typeof SAMPLE_RATE = SAMPLE_RATE,
): void {
  const n = Math.min(l.length, r.length);
  if (n <= 0) return;

  const monoHz = clamp(params.monoBelowHz ?? 150, 70, 260);

  // 1. TRUE SPLIT-BAND CROSSOVER: extract pure mono sub (< monoHz) BEFORE any distortion or OTT!
  const hiL = new Float64Array(l.subarray(0, n));
  const hiR = new Float64Array(r.subarray(0, n));
  applyButterworth2InPlace(hiL, 'hp', monoHz, sr);
  applyButterworth2InPlace(hiR, 'hp', monoHz, sr);

  const subMono = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Complementary mono low band = mid - hiMid (zero phase cancellation on re-sum!)
    const loL = l[i] - hiL[i];
    const loR = r[i] - hiR[i];
    subMono[i] = 0.5 * (loL + loR);
  }
  // Subsonic cleanup HPF at 30 Hz on mono sub
  applyButterworth2InPlace(subMono, 'hp', 30, sr);

  // 2. Subtle Pre-Distortion Hyper/Dimension width (Serum best practice: 10-20% before distortion)
  const hyperMix = clamp01(params.hyperMix ?? 0.16);
  const dimMix = clamp01(params.dimMix ?? 0.14);
  if (hyperMix > 1e-4 || dimMix > 1e-4) {
    applyHyperDimensionInPlace(
      hiL,
      hiR,
      {
        hyperMix,
        rateHz: 0.64,
        depthMs: 1.8,
        dimMix,
        sizeMs: 5.2,
        sideHpfHz: monoHz,
      },
      sr,
    );
  }

  // 3. Controlled Allpass Disperser strictly on Mid/High band (liquid transient zap!)
  const dispMix = clamp01(params.disperserMix ?? 0.70);
  if (dispMix > 1e-4) {
    applyDisperserInPlace(
      hiL,
      hiR,
      {
        freqHz: params.disperserHz ?? 260,
        stages: params.disperserStages ?? 10,
        pinch: params.disperserPinch ?? 1.15,
        mix: dispMix,
        stereoSpreadPct: 0,
      },
      sr,
    );
  }

  // 4. 4x Oversampled Pre-Filtered Distortion (ZERO sub mud enters here!)
  const distMix = clamp01(params.distMix ?? 0.68);
  const distDrive = params.distDriveDb ?? 8.5;
  if (distMix > 1e-4 && distDrive > 0.1) {
    applySaturateInPlace(
      hiL,
      hiR,
      {
        mode: params.distMode ?? 'asym_diode',
        oversample: 4,
        driveDb: distDrive,
        mix: distMix,
        outGainDb: -distDrive * 0.34,
        dampHz: params.distDampHz ?? 11800,
      },
      sr,
    );
  }

  // 5. SURGICAL STUDIO RACK EQ: scoop boxy 400 Hz mud, dip piercing 3.2 kHz harshness, lift glossy 8.5 kHz air!
  const mudDb = params.mudScoopDb ?? -3.2;
  if (Math.abs(mudDb) > 0.05) {
    const mudC = designPeakingEq(params.mudHz ?? 400, mudDb, 1.15, sr);
    applyBiquadCoefsInPlace(hiL, mudC);
    applyBiquadCoefsInPlace(hiR, mudC);
  }
  const harshDb = params.harshDipDb ?? -2.4;
  if (Math.abs(harshDb) > 0.05) {
    const harshC = designPeakingEq(params.harshHz ?? 3200, harshDb, 1.35, sr);
    applyBiquadCoefsInPlace(hiL, harshC);
    applyBiquadCoefsInPlace(hiR, harshC);
  }
  const airDb = params.airShelfDb ?? 2.2;
  if (Math.abs(airDb) > 0.05) {
    const airC = designHighShelf(params.airHz ?? 8500, airDb, 0.85, sr);
    applyBiquadCoefsInPlace(hiL, airC);
    applyBiquadCoefsInPlace(hiR, airC);
  }

  // 6. Restrained, Punchy OTT (35%..55% depth preserves snap while bringing studio presence upfront!)
  const ottDepth = clamp01(params.ottDepth ?? 0.46);
  if (ottDepth > 1e-4) {
    applyOttInPlace(
      hiL,
      hiR,
      {
        depth: ottDepth,
        lowMidHz: 180,
        midHighHz: 2600,
        downThreshDb: -16,
        downRatio: 3.6,
        upThreshDb: -34,
        upRatio: 2.5,
        maxUpBoostDb: 7.0,
        floorDb: -55,
        low: { gainDb: 0.0 },
        mid: { gainDb: params.ottMidDb ?? 1.6 },
        high: { gainDb: params.ottHighDb ?? 0.6 },
        outGainDb: -1.6,
      },
      sr,
    );
  }

  // 7. Optional Gentle Peak-Shaving Clipper + Smooth HF Fizz Trim (12.5 kHz)
  const postDrive = params.postDriveDb ?? 3.0;
  if (postDrive > 0.1) {
    applySaturateInPlace(
      hiL,
      hiR,
      {
        mode: params.postMode ?? 'soft_adaa2',
        oversample: 4,
        driveDb: postDrive,
        mix: 0.55,
        outGainDb: -postDrive * 0.35,
        dampHz: params.postDampHz ?? 12800,
      },
      sr,
    );
  }

  // Keep mid/high strictly > monoHz so nothing bleeds back into the clean mono sub pocket
  applyButterworth2InPlace(hiL, 'hp', monoHz, sr);
  applyButterworth2InPlace(hiR, 'hp', monoHz, sr);

  // 8. Re-sum Clean Pure Mono Sub + Sculpted Aggressive Mid/High!
  const subLin = pow(10.0, (params.subTrimDb ?? 0) / 20.0);
  for (let i = 0; i < n; i++) {
    const s = subMono[i] * subLin;
    l[i] = hiL[i] + s;
    r[i] = hiR[i] + s;
  }
}

// ---------------------------------------------------------------- PolyBLEP & Oscillator Helpers

function polyBlep(p: number, dt: number): number {
  if (p < dt) {
    const x = p / dt;
    return x + x - x * x - 1.0;
  }
  if (p > 1.0 - dt) {
    const x = (p - 1.0) / dt;
    return x * x + x + x + 1.0;
  }
  return 0.0;
}

function sampleCleanSaw(p: number, dt: number): number {
  return 2.0 * p - 1.0 - polyBlep(p, dt);
}

function sampleCleanPulse(p: number, pw: number, dt: number): number {
  let y = p < pw ? 1.0 : -1.0;
  y += polyBlep(p, dt);
  let p2 = p - pw;
  if (p2 < 0) p2 += 1.0;
  y -= polyBlep(p2, dt);
  return y;
}

function sampleAlphaJunoPwmSaw(p: number, pw: number, dt: number): number {
  const saw = sampleCleanSaw(p, dt);
  const gate = p < pw ? 1.0 : -0.35;
  let p2 = p - pw;
  if (p2 < 0) p2 += 1.0;
  return saw * gate - polyBlep(p2, dt) * 0.675 * saw;
}

const MAX_VOICES = 9;
const SPQ_REFRESH = 256;

function sumTargetMod(mm: ModMatrix, target: string, f: ModFrame): number {
  let acc = 0;
  for (let k = 0; k < mm.routes.length; k++) {
    const rt = mm.routes[k];
    if (rt.target === target) acc += evalRoute(mm, rt, f);
  }
  return acc;
}

export function renderHyperSynthNote(
  note: CompiledNote,
  patch: Readonly<HyperSynthPatch>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const { vel01, keyTrack01, tension } = noteModInputs(note, ctx);
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const cfg: HyperSynthPatch = patch.preset
    ? { ...HYPER_SYNTH_PRESETS[patch.preset], ...patch }
    : patch;

  const oscAWave: HyperOscAWave = cfg.oscAWave ?? 'saw_wt';
  const sawBlend = clamp01(cfg.sawBlend ?? 0.6);
  const pulseWidth = clamp(cfg.pulseWidth ?? 0.36, 0.08, 0.92);
  const bankA = oscAWave === 'wt' || oscAWave === 'saw_wt' ? getWavetableBank(cfg.bankA ?? 'spectral_monster_growl') : null;

  const oscBWave: HyperOscBWave = cfg.oscBWave ?? 'sine';
  const bankB = oscBWave === 'wt' ? getWavetableBank(cfg.bankB ?? 'metallic_comb_scrape') : null;

  const fTarget = 440.0 * pow(2.0, (note.midiCents - 6900) / 1200.0);
  const hasGlide = cfg.glideFromMidi !== undefined && (cfg.glideSec ?? 0) > 0.001;
  const fStart = hasGlide ? 440.0 * pow(2.0, (cfg.glideFromMidi! - 69.0) / 12.0) : fTarget;
  const glideTau = Math.max(0.004, cfg.glideSec ?? 0.022);
  const vibRateHz = clamp(cfg.vibRateHz ?? 0, 0, 20);
  const vibDepthCents = clamp(cfg.vibDepthCents ?? 0, 0, 120);
  const vibDelaySec = Math.max(0, cfg.vibDelaySec ?? 0.15);
  const vibRampSec = Math.max(0.01, cfg.vibRampSec ?? 0.25);

  const numVoices = clamp(Math.round(cfg.voices ?? 7), 1, MAX_VOICES);
  const detuneCents = clamp(cfg.detuneCents ?? 20, 0, 85);
  const detCurve: UnisonDetuneCurve = cfg.detuneCurve ?? 'jp8k';
  const phaseMode: UnisonPhaseMode = cfg.phaseMode ?? 'random';
  const spread = clamp01(cfg.spread ?? 0.85);
  const baseSide = clamp(cfg.sideScale ?? 0.60, 0, 0.75);

  const baseWtA = clamp01(cfg.wtPosA ?? 0.25);
  const wtEnvA = clamp(cfg.wtEnvA ?? 0.45, -1, 1);
  const warpModeA: WavetableWarpMode = cfg.warpModeA ?? 'bend';
  const baseWarpA = clamp01(cfg.warpAmountA ?? 0.18);

  const baseWtB = clamp01(cfg.wtPosB ?? 0.5);
  const oscBRatio = pow(2.0, ((cfg.oscBSemi ?? 12) * 100 + (cfg.oscBDetuneCents ?? 0)) / 1200.0);
  const baseFmB = clamp(cfg.fmFromB ?? 0.22, 0, 1.2);
  const fmEnvB = clamp(cfg.fmEnvFromB ?? 0.28, -1, 1.2);
  const baseRmB = clamp01(cfg.rmFromB ?? 0.0);
  const oscBMix = clamp01(cfg.oscBMix ?? 0.12);
  const airNoiseMix = clamp(cfg.airNoiseMix ?? 0.0, 0, 0.15);

  const subMix = clamp01(cfg.subMix ?? 0.45);
  const subRatio = pow(2.0, clamp(Math.round(cfg.subOctave ?? -1), -2, 0));
  const subDrive = clamp(cfg.subDrive ?? 1.12, 0.5, 2.5);

  const formantMix = clamp01(cfg.formantMix ?? 0);
  const baseFormantMorph = clamp01(cfg.formantMorph ?? 0.2);
  const formantEnv = clamp(cfg.formantEnv ?? 0.45, -1, 1);
  const formantShiftOct = clamp(cfg.formantShiftOct ?? 0, -1.2, 1.5);
  const formantRes = clamp01(cfg.formantRes ?? 0.52);

  const combMode = cfg.combMode ?? 'off';
  const combKeyTrack = clamp01(cfg.combKeyTrack ?? 1.0);
  const combSemiRatio = pow(2.0, (cfg.combSemi ?? 12) / 12.0);
  const baseCombHz = clamp(cfg.combFreqHz ?? 260, 35, 4000);
  const combRes = clamp(cfg.combRes ?? 0.38, 0, 0.88);
  const combDampHz = clamp(cfg.combDampHz ?? 5600, 800, 18000);
  const combMix = clamp01(cfg.combMix ?? 0.22);

  const filterMode: LadderFilterMode = cfg.filterMode ?? 'lp24';
  const baseCutoffHz = clamp(cfg.cutoffHz ?? 1600, 60, 18000);
  const filterEnvHz = clamp(cfg.filterEnvHz ?? 6400, 0, 16000);
  const baseRes = clamp01(cfg.resonance ?? 0.22);
  const baseFilterDrive = clamp(cfg.filterDrive ?? 0.75, 0, 4.0);
  const baseFold = clamp(cfg.fold ?? 0.0, 0, 4.0);
  const foldBias = clamp(cfg.foldBias ?? 0.05, -0.5, 0.5);
  const keyTrack = clamp01(cfg.keyTrack ?? 0.45);
  const basePan = clamp(cfg.pan ?? 0, -1, 1);
  const baseGain = clamp(cfg.gain ?? 0.75, 0.01, 2.0);

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.2 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;

  const ampEnv = envFromSecs(
    {
      attackSec: cfg.attackSec,
      decaySec: cfg.decaySec,
      sustain: cfg.sustain,
      releaseSec: cfg.releaseSec,
    },
    sr,
    { attackSec: 0.003, decaySec: 0.20, sustain: 0.80, releaseSec: 0.14 },
    cfg.ampMseg,
  );
  const filtEnv = envFromSecs(
    {
      attackSec: cfg.filterAttackSec,
      decaySec: cfg.filterDecaySec,
      sustain: cfg.filterSustain,
      releaseSec: cfg.filterReleaseSec ?? cfg.releaseSec,
    },
    sr,
    { attackSec: 0.002, decaySec: 0.20, sustain: 0.42, releaseSec: 0.14 },
    cfg.filterMseg,
  );

  const noteDur = Math.max(1, note.end - note.start);
  const gateSamples = Math.max(1, Math.round(noteDur * gateScale));
  const totalSamples = gateSamples + ampEnv.rel + 1;
  const outL = new Float64Array(totalSamples);
  const outR = new Float64Array(totalSamples);

  const noteSeed = (note.seed ^ (note.start * 2654435761) ^ (note.midiCents * 1597334677)) >>> 0;
  const rng = new Xoshiro128(noteSeed);
  const detOffsets = computeSupersawDetuneOffsets(numVoices, detCurve);
  const voiceRatios = new Float64Array(numVoices);
  const voicePhA = new Float64Array(numVoices);
  const voicePanL = new Float64Array(numVoices);
  const voicePanR = new Float64Array(numVoices);
  const invNorm = 1.0 / Math.sqrt(numVoices);

  for (let v = 0; v < numVoices; v++) {
    voiceRatios[v] = pow(2.0, (detOffsets[v] * detuneCents) / 1200.0);
    voicePhA[v] = phaseMode === 'retrig_spread' ? v / numVoices : rng.nextFloat();
    const vp = numVoices === 1 ? 0 : detOffsets[v] * spread;
    voicePanL[v] = Math.sqrt(0.5 * (1.0 - vp));
    voicePanR[v] = Math.sqrt(0.5 * (1.0 + vp));
  }

  let phB = phaseMode === 'retrig_spread' ? 0 : rng.nextFloat();
  let phSub = 0;

  const fmL = createFormantFilterState();
  const fmR = createFormantFilterState();
  const cbL = createCombFilterState();
  const cbR = createCombFilterState();
  const ladL = createLadderZdfState();
  const ladR = createLadderZdfState();
  const wfL = createWavefoldState();
  const wfR = createWavefoldState();

  // Studio white-noise air filter (6.5 kHz .. 13.5 kHz stereo sheen)
  const airHpC = designButterworth2('hp', 6500, sr);
  const airLpC = designButterworth2('lp', 13500, sr);
  const airHpL = { z1: 0, z2: 0 };
  const airHpR = { z1: 0, z2: 0 };
  const airLpL = { z1: 0, z2: 0 };
  const airLpR = { z1: 0, z2: 0 };

  const sideHpG = onePoleHpG(180, sr);
  let sideHpZ = 0;

  const mod = createModMatrix(cfg.lfos, cfg.modRoutes, cfg.macros, noteSeed, 0x9e3779b1, sr, ctx);
  const frame: ModFrame = {
    envAmp: 0,
    envFilt: 0,
    vel01,
    keyTrack01,
    tension,
    bendNorm: 0,
    timbre: 0.5,
    absSample: note.start,
  };

  let curSpq = ctx.spqAt ? ctx.spqAt(note.start) : 0.5;
  const invSr = 1.0 / sr;
  const panL = panGain(basePan, false);
  const panR = panGain(basePan, true);

  for (let i = 0; i < totalSamples; i++) {
    const absS = note.start + i;
    if (i % SPQ_REFRESH === 0 && ctx.spqAt) curSpq = ctx.spqAt(absS);
    const aEnv = evalEnvV2(ampEnv, i, gateSamples);
    const fEnv = evalEnvV2(filtEnv, i, gateSamples);

    frame.envAmp = aEnv;
    frame.envFilt = fEnv;
    frame.absSample = absS;
    frame.timbre = ctx.modAt ? ctx.modAt('timbre', absS) : 0.5;
    const bendCents = ctx.modAt ? ctx.modAt('pitchBend', absS) : 0;
    frame.bendNorm = clamp(bendCents / 200, -1, 1);
    stepModLfos(mod, sr, curSpq, absS);

    const tSec = i * invSr;
    let vibCents = 0;
    if (vibDepthCents > 1e-4 && vibRateHz > 1e-4 && tSec > vibDelaySec) {
      const ramp = clamp01((tSec - vibDelaySec) / vibRampSec);
      vibCents = sin(TAU * vibRateHz * (tSec - vibDelaySec)) * vibDepthCents * ramp * ramp;
    }
    const pitchMod = bendCents + vibCents + sumTargetMod(mod, 'pitch', frame);
    const fBase = hasGlide
      ? fTarget * pow(fStart / fTarget, exp(-tSec / glideTau))
      : fTarget;
    const fInst = fBase * (pitchMod !== 0 ? pow(2.0, pitchMod / 1200.0) : 1.0);

    // Step Osc B (clean sine/tri/saw/wt modulator)
    const fB = fInst * oscBRatio;
    const dtB = fB * invSr;
    phB += dtB;
    if (phB >= 1.0) phB -= Math.floor(phB);
    let sigB: number;
    if (oscBWave === 'sine') {
      sigB = sin(TAU * phB);
    } else if (oscBWave === 'tri') {
      sigB = 4.0 * Math.abs(phB - 0.5) - 1.0;
    } else if (oscBWave === 'saw') {
      sigB = sampleCleanSaw(phB, dtB);
    } else {
      sigB = sampleWavetableMip(bankB!, phB, baseWtB, fB);
    }

    const wtA = clamp01(baseWtA + wtEnvA * fEnv + sumTargetMod(mod, 'wt_pos', frame));
    const fmIdx = clamp(baseFmB + fmEnvB * fEnv + sumTargetMod(mod, 'fm_index', frame), 0, 1.2);
    const warpA = clamp01(baseWarpA + sumTargetMod(mod, 'warp', frame));
    const bwMult = phaseWarpBandwidth(warpModeA, warpA) * (1.0 + 1.8 * fmIdx * Math.max(1.0, oscBRatio * 0.5));

    // Osc A unison carrier (Clean PolyBLEP Saw / Pulse / Wavetable with clean FM-from-B!)
    let sumL = 0;
    let sumR = 0;
    for (let v = 0; v < numVoices; v++) {
      const fv = fInst * voiceRatios[v];
      const dtv = fv * invSr;
      voicePhA[v] += dtv;
      if (voicePhA[v] >= 1.0) voicePhA[v] -= Math.floor(voicePhA[v]);

      let pMod = voicePhA[v] + 0.30 * fmIdx * sigB;
      pMod -= Math.floor(pMod);

      let sv: number;
      if (oscAWave === 'saw') {
        sv = sampleCleanSaw(pMod, dtv);
      } else if (oscAWave === 'pulse') {
        const dynPw = clamp(pulseWidth + 0.30 * sumTargetMod(mod, 'warp', frame), 0.10, 0.90);
        sv = sampleCleanPulse(pMod, dynPw, dtv);
      } else if (oscAWave === 'pwm_saw') {
        const dynPw = clamp(pulseWidth + 0.36 * sumTargetMod(mod, 'warp', frame), 0.12, 0.90);
        sv = sampleAlphaJunoPwmSaw(pMod, dynPw, dtv);
      } else if (oscAWave === 'wt') {
        const pW = applyPhaseWarp(pMod, warpModeA, warpA);
        sv = sampleWavetableMip(bankA!, pW, wtA, fv * bwMult);
      } else {
        // 'saw_wt': clean PolyBLEP saw anchor blended with morphed wavetable character!
        const sawS = sampleCleanSaw(pMod, dtv);
        const pW = applyPhaseWarp(pMod, warpModeA, warpA);
        const wtS = sampleWavetableMip(bankA!, pW, wtA, fv * bwMult);
        sv = sawS * sawBlend + wtS * (1.0 - sawBlend);
      }

      if (baseRmB > 1e-4) {
        sv = sv * (1.0 - baseRmB) + sv * sigB * 1.35 * baseRmB;
      }
      sumL += sv * voicePanL[v];
      sumR += sv * voicePanR[v];
    }
    let yL = sumL * invNorm + sigB * oscBMix * 0.52;
    let yR = sumR * invNorm + sigB * oscBMix * 0.52;

    // Optional studio glossy white-noise air layer
    if (airNoiseMix > 1e-5) {
      const nL = stepBiquad(airLpL, airLpC, stepBiquad(airHpL, airHpC, rng.nextFloat() * 2.0 - 1.0));
      const nR = stepBiquad(airLpR, airLpC, stepBiquad(airHpR, airHpC, rng.nextFloat() * 2.0 - 1.0));
      yL += nL * airNoiseMix;
      yR += nR * airNoiseMix;
    }

    // Filter Stage 1: Vowel Formant (OO -> EE)
    if (formantMix > 1e-4) {
      const fMorph = clamp01(baseFormantMorph + formantEnv * fEnv + sumTargetMod(mod, 'formant', frame));
      yL = stepFormantFilter(fmL, yL, fMorph, formantShiftOct, formantRes, formantMix, sr);
      yR = stepFormantFilter(fmR, yR, fMorph, formantShiftOct, formantRes, formantMix, sr);
    }

    // Filter Stage 2: Comb+ / Comb-
    if (combMode !== 'off' && combMix > 1e-4) {
      const cHz =
        combKeyTrack > 1e-4
          ? baseCombHz * (1.0 - combKeyTrack) + fInst * combSemiRatio * combKeyTrack
          : baseCombHz;
      yL = stepCombFilter(cbL, yL, cHz, combRes, combDampHz, combMode, combMix, sr);
      yR = stepCombFilter(cbR, yR, cHz, combRes, combDampHz, combMode, combMix, sr);
    }

    // Filter Stage 3: ZDF 4-pole Ladder
    const ktRatio = keyTrack > 0 ? pow(fInst / 261.6256, keyTrack) : 1.0;
    const cutMod = sumTargetMod(mod, 'cutoff', frame);
    const cutHz = clamp((baseCutoffHz + filterEnvHz * fEnv) * ktRatio * pow(2.0, cutMod * 4.0), 55, 18500);
    const res = clamp(baseRes + sumTargetMod(mod, 'resonance', frame), 0, 0.90);
    yL = stepLadderZdf(ladL, yL, cutHz, res, baseFilterDrive, sr, filterMode, false);
    yR = stepLadderZdf(ladR, yR, cutHz, res, baseFilterDrive, sr, filterMode, false);

    // Optional Post-filter ADAA Wavefolder
    if (baseFold > 1e-4) {
      const fAmt = clamp(baseFold + sumTargetMod(mod, 'fold', frame), 0, 4.0);
      yL = stepWavefold(wfL, yL, fAmt, foldBias);
      yR = stepWavefold(wfR, yR, fAmt, foldBias);
    }

    // Mid/Side width control (high-pass side at 180 Hz)
    const mid = 0.5 * (yL + yR);
    const sideRaw = 0.5 * (yL - yR);
    sideHpZ += sideHpG * (sideRaw - sideHpZ);
    const side = (sideRaw - sideHpZ) * baseSide;

    // Independent phase-locked clean mono Sub Anchor
    let subSig = 0;
    if (subMix > 1e-4) {
      phSub += TAU * fInst * subRatio * invSr;
      if (phSub >= TAU) phSub -= TAU;
      subSig = tanh(sin(phSub) * subDrive) * subMix * 0.72;
    }

    const g = aEnv * vel01 * artAmp * baseGain * (1.0 + sumTargetMod(mod, 'amp', frame));
    outL[i] = (mid + side + subSig) * g * panL;
    outR[i] = (mid - side + subSig) * g * panR;
  }

  applyDcBlockInPlace(outL, sr);
  applyDcBlockInPlace(outR, sr);
  applyCosineTailFadeInPlace(outL, Math.min(256, totalSamples >> 2));
  applyCosineTailFadeInPlace(outR, Math.min(256, totalSamples >> 2));

  if (cfg.rack) {
    applyHyperSynthRackInPlace(outL, outR, cfg.rack, sr);
  }

  return { start: note.start, l: outL, r: outR };
}

export const hyperSynthInstrument: Instrument<HyperSynthPatch> = {
  kind: 'hyper_synth',
  version: 1,
  renderNote: renderHyperSynthNote,
};
