/**
 * Velvet Cloud Ethereal Trap & Analog Organ-Pad Suite (`velvetCloudSuite.ts`).
 *
 * Five deterministic Float64 DSP voices modeled for our flagship
 * woodcut-palette Short (`ref_C9YjvO3yjzQ`, 148 BPM / 74 BPM half-time):
 *   1. `velvet_organ_pad`  - 5-voice asymmetric-detune analog organ-string pad with
 *                            6.65 Hz rotary shimmer, dual-BBD stereo chorus (`S/M ~ 0 dB`),
 *                            warm 1-pole + ladder rolloff, and dark-damped FDN hall send.
 *   2. `velvet_glide_sub`  - Strictly mono (`L === R`) phase-accumulated warm sine sub-bass
 *                            with asymmetric soft saturation (`H2 ~ -17 dB`, `H3 ~ -26 dB`)
 *                            and smooth exponential portamento glide (`glideFromMidi`).
 *   3. `velvet_clip_kick`  - Strictly mono earthquake trap kick: 172 -> 47 Hz two-stage
 *                            pitch sweep, crisp beater knock, and flat-top soft-hard
 *                            clipping over 120 ms handing cleanly off to the sustained sub.
 *   4. `velvet_wide_snare` - Layered 205 Hz wooden-body trap snare + 4-tap decorrelated
 *                            wide stereo clap (`S/M ~ 0 dB`), 2.65 / 7.2 kHz snap, and
 *                            tight stereo room bloom.
 *   5. `velvet_trap_hat`   - 6-oscillator inharmonic metallic cluster + seeded noise,
 *                            4-pole 3.8 kHz HPF, 6.3 / 12.6 kHz shimmer peaks, with
 *                            closed (`42`), fast-roll (`44`), and open (`46`) modes.
 *   6. `velvet_trap_kit`   - Unified MIDI drum map combining kick (`36`), wide snare
 *                            (`38`/`39`/`40`), and closed/roll/open hats (`42`/`44`/`46`).
 *
 * Pure `@sakugra/contracts` `detMath` + `Xoshiro128`; phase-accumulator oscillators
 * only; closure-free hot loops; zero `node:*` imports (`ai_generated_samples: 0`).
 */
import {
  NOTE_ART_CODE,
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
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { createLadderZdfState, stepLadderZdf } from '../dsp/ladderZdf.ts';
import { detTanh } from '../fx/adaa.ts';
import { applyFdnReverb } from '../fx/fdn.ts';
import {
  applyButterworth2InPlace,
  applyCosineTailFadeInPlace,
  applyDcBlockInPlace,
  applyPeakingEq2InPlace,
} from '../fx/triChorus.ts';
import { panGain } from './supersawV2.ts';

export type VelvetCloudPatchId =
  | 'velvet_organ_pad'
  | 'velvet_glide_sub'
  | 'velvet_clip_kick'
  | 'velvet_wide_snare'
  | 'velvet_trap_hat'
  | 'velvet_trap_kit';

export const VELVET_CLOUD_PATCH_IDS: readonly VelvetCloudPatchId[] = [
  'velvet_organ_pad',
  'velvet_glide_sub',
  'velvet_clip_kick',
  'velvet_wide_snare',
  'velvet_trap_hat',
  'velvet_trap_kit',
];

export type VelvetHatMode = 'closed' | 'roll' | 'open';

export interface VelvetCloudParams {
  /** Voice selector (default `'velvet_organ_pad'`). */
  readonly patchId?: VelvetCloudPatchId;
  /** Alias for `patchId`. */
  readonly preset?: VelvetCloudPatchId;
  /** Output level multiplier. */
  readonly gain?: number;
  /** Stereo pan in `[-1, 1]` (ignored on strictly mono sub/kick). */
  readonly pan?: number;
  /** Brightness / cutoff multiplier in `[0.4, 2.0]` (default `1.0`). */
  readonly brightness?: number;
  /** Stereo width scaling in `[0, 1.3]` for pad/snare/hat (default `1.0`). */
  readonly stereoWidth?: number;
  /** Unison detune multiplier for `velvet_organ_pad` (default `1.0`). */
  readonly detuneScale?: number;
  /** Rotary shimmer depth in `[0, 1.5]` for `velvet_organ_pad` (default `1.0`). */
  readonly shimmerDepth?: number;
  /** Dual-BBD stereo chorus wet blend in `[0, 1]` for `velvet_organ_pad` (default `0.78`). */
  readonly chorusWet?: number;
  /** Dark hall reverb wet blend in `[0, 0.8]` (pad default `0.34`, snare default `0.26`). */
  readonly roomWet?: number;
  /** Dark hall RT60 in seconds (pad default `0.90`, snare default `0.42`). */
  readonly roomRt60Sec?: number;
  /** Attack time in seconds (pad default `0.045`, sub default `0.006`). */
  readonly attackSec?: number;
  /** Release time in seconds (pad default `0.18`, sub default `0.038`). */
  readonly releaseSec?: number;
  /** Starting MIDI pitch for `velvet_glide_sub` portamento slide. */
  readonly glideFromMidi?: number;
  /** Portamento glide time in seconds for `velvet_glide_sub` (default `0.28`). */
  readonly glideSec?: number;
  /** Asymmetric saturation drive (`sub` default `1.42`, `kick` default `3.2`). */
  readonly drive?: number;
  /** Kick settled body frequency in Hz (default `47`). */
  readonly bodyHz?: number;
  /** Kick peak pitch start in Hz (default `172`). */
  readonly sweepStartHz?: number;
  /** Kick body hold duration in seconds before handover decay (default `0.125`). */
  readonly kickHoldSec?: number;
  /** Snare wooden body center frequency in Hz (default `205`). */
  readonly snareBodyHz?: number;
  /** Multi-tap clap spread multiplier for `velvet_wide_snare` (default `1.0`). */
  readonly clapSpread?: number;
  /** Explicit hi-hat mode override (`'closed' | 'roll' | 'open'`). */
  readonly hatMode?: VelvetHatMode;
  /** Decay multiplier for snare/hat (default `1.0`). */
  readonly decayScale?: number;
  /** Tape pitch offset in cents (default `-4` matching vintage tape warmth; set `0` for concert A440). */
  readonly tapeCents?: number;
}

export interface VelvetCloudVaultPayload {
  readonly instrument: 'velvet_cloud';
  readonly patch: VelvetCloudParams;
}

/** Vaulted preset payloads embedded into `vault/music/patches/*.json` and `vault/music/kits/*.json`. */
export const VELVET_CLOUD_VAULT_PATCHES: Readonly<Record<VelvetCloudPatchId, VelvetCloudVaultPayload>> = {
  velvet_organ_pad: {
    instrument: 'velvet_cloud',
    patch: {
      patchId: 'velvet_organ_pad',
      brightness: 1.0,
      stereoWidth: 1.05,
      detuneScale: 1.0,
      shimmerDepth: 1.0,
      chorusWet: 0.78,
      roomWet: 0.34,
      roomRt60Sec: 0.90,
      attackSec: 0.045,
      releaseSec: 0.18,
      tapeCents: -4,
      gain: 0.78,
    },
  },
  velvet_glide_sub: {
    instrument: 'velvet_cloud',
    patch: {
      patchId: 'velvet_glide_sub',
      drive: 1.42,
      glideSec: 0.28,
      attackSec: 0.006,
      releaseSec: 0.038,
      tapeCents: 0,
      gain: 0.88,
    },
  },
  velvet_clip_kick: {
    instrument: 'velvet_cloud',
    patch: {
      patchId: 'velvet_clip_kick',
      sweepStartHz: 172,
      bodyHz: 47,
      kickHoldSec: 0.125,
      drive: 3.2,
      gain: 0.96,
    },
  },
  velvet_wide_snare: {
    instrument: 'velvet_cloud',
    patch: {
      patchId: 'velvet_wide_snare',
      snareBodyHz: 205,
      clapSpread: 1.0,
      stereoWidth: 1.0,
      roomWet: 0.26,
      roomRt60Sec: 0.42,
      decayScale: 1.0,
      brightness: 1.0,
      gain: 0.86,
    },
  },
  velvet_trap_hat: {
    instrument: 'velvet_cloud',
    patch: {
      patchId: 'velvet_trap_hat',
      hatMode: 'closed',
      brightness: 1.0,
      stereoWidth: 0.72,
      decayScale: 1.0,
      gain: 0.72,
    },
  },
  velvet_trap_kit: {
    instrument: 'velvet_cloud',
    patch: {
      patchId: 'velvet_trap_kit',
      sweepStartHz: 172,
      bodyHz: 47,
      kickHoldSec: 0.125,
      drive: 3.2,
      snareBodyHz: 205,
      clapSpread: 1.0,
      stereoWidth: 1.0,
      roomWet: 0.26,
      roomRt60Sec: 0.42,
      brightness: 1.0,
      decayScale: 1.0,
      gain: 0.9,
    },
  },
};

const PAD_DETUNE_CENTS = [-7.2, -3.1, 0.0, 4.0, 13.5] as const;
const PAD_VOICE_PANS = [-0.92, -0.45, 0.0, 0.48, 0.90] as const;
const PAD_VOICE_GAINS = [0.84, 0.96, 1.0, 0.94, 0.78] as const;
const CLAP_TAP_MS = [0.0, 8.2, 16.5, 25.4] as const;
const CLAP_TAP_GAINS = [0.68, 0.86, 0.78, 1.0] as const;
const HAT_OSC_FREQS = [324.0, 468.5, 635.2, 819.7, 1086.4, 1455.8] as const;

const midiCentsToHz = (midiCents: number): number =>
  440.0 * pow(2.0, (midiCents - 6900.0) / 1200.0);

function polyBlep(t: number, dt: number): number {
  if (dt <= 0) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1.0;
  }
  if (t > 1.0 - dt) {
    const x = (t - 1.0) / dt;
    return x * x + x + x + 1.0;
  }
  return 0.0;
}

function polyBlepSaw(phase: number, dt: number): number {
  return 2.0 * phase - 1.0 - polyBlep(phase, dt);
}

function polyBlepPulse(phase: number, dt: number, duty: number): number {
  const raw = phase < duty ? 1.0 : -1.0;
  let p2 = phase - duty;
  if (p2 < 0) p2 += 1.0;
  return raw + polyBlep(phase, dt) - polyBlep(p2, dt);
}

function readFracLinear(buf: Float64Array, mask: number, writeIdx: number, delaySamples: number): number {
  const d = Math.max(1.0, delaySamples);
  const dInt = Math.floor(d);
  const frac = d - dInt;
  const idx0 = (writeIdx - dInt) & mask;
  const idx1 = (idx0 - 1) & mask;
  return buf[idx0] + (buf[idx1] - buf[idx0]) * frac;
}

function stepBandpass2(
  st: { z1: number; z2: number },
  x: number,
  fc: number,
  q: number,
  sr: number,
): number {
  const w0 = (TAU * clamp(fc, 40, sr * 0.45)) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const alpha = sw / (2.0 * Math.max(0.3, q));
  const invA0 = 1.0 / (1.0 + alpha);
  const b0 = alpha * invA0;
  const b2 = -alpha * invA0;
  const a1 = -2.0 * cw * invA0;
  const a2 = (1.0 - alpha) * invA0;
  const y = b0 * x + st.z1;
  st.z1 = -a1 * y + st.z2;
  st.z2 = b2 * x - a2 * y;
  return y;
}

function finalizeStereoVoice(
  l: Float64Array,
  r: Float64Array,
  start: number,
  sr: number,
  pan: number,
  gain: number,
  forceMono = false,
): Voice {
  applyDcBlockInPlace(l, sr);
  if (forceMono) {
    const fadeN = Math.min(Math.max(16, Math.round(0.004 * sr)), Math.floor(l.length / 4));
    applyCosineTailFadeInPlace(l, fadeN);
    for (let i = 0; i < l.length; i++) {
      const s = l[i] * gain;
      l[i] = s;
      r[i] = s;
    }
    l[l.length - 1] = 0;
    r[r.length - 1] = 0;
    return { start, l, r };
  }

  applyDcBlockInPlace(r, sr);
  const fadeN = Math.min(Math.max(24, Math.round(0.006 * sr)), Math.floor(l.length / 4));
  applyCosineTailFadeInPlace(l, fadeN);
  applyCosineTailFadeInPlace(r, fadeN);
  const p = clamp(pan, -1, 1);
  const sL = panGain(p, false) * gain;
  const sR = panGain(p, true) * gain;
  for (let i = 0; i < l.length; i++) {
    l[i] *= sL;
    r[i] *= sR;
  }
  l[l.length - 1] = 0;
  r[r.length - 1] = 0;
  return { start, l, r };
}

/**
 * 1. `velvet_organ_pad`: Ethereal vintage organ-string chorus pad (`S/M ~ 0 dB`).
 */
function renderVelvetOrganPad(
  note: CompiledNote,
  patch: Readonly<VelvetCloudParams>,
  sr: number,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128((note.seed ^ 0x51a7c001) >>> 0);
  const bright = clamp(patch.brightness ?? 1.0, 0.4, 2.0);
  const width = clamp(patch.stereoWidth ?? 1.05, 0.0, 1.3);
  const detScale = clamp(patch.detuneScale ?? 1.0, 0.0, 2.5);
  const shimDepth = clamp(patch.shimmerDepth ?? 1.0, 0.0, 1.5);
  const chorusWet = clamp01(patch.chorusWet ?? 0.78);
  const roomWet = clamp(patch.roomWet ?? 0.34, 0.0, 0.8);
  const rt60 = clamp(patch.roomRt60Sec ?? 0.90, 0.2, 4.0);
  const atkSec = clamp(patch.attackSec ?? 0.045, 0.004, 1.2);
  const relSec = clamp(patch.releaseSec ?? 0.18, 0.03, 2.0);
  const tapeCents = clamp(patch.tapeCents ?? -4, -50, 50);

  const tailSec = roomWet > 0.01 ? Math.max(relSec + 0.15, Math.min(2.2, rt60 * 1.25)) : relSec + 0.04;
  const totalS = durS + Math.round(tailSec * sr);
  const l = new Float64Array(totalS);
  const r = new Float64Array(totalS);

  const baseHz = midiCentsToHz(note.midiCents + tapeCents);
  const nV = PAD_DETUNE_CENTS.length;
  const phases = new Float64Array(nV);
  const octPhases = new Float64Array(nV);
  const detRatios = new Float64Array(nV);
  const vL = new Float64Array(nV);
  const vR = new Float64Array(nV);
  const vGain = new Float64Array(nV);

  for (let k = 0; k < nV; k++) {
    phases[k] = rng.nextFloat();
    octPhases[k] = rng.nextFloat();
    const jitter = (rng.nextFloat() * 2.0 - 1.0) * 0.65;
    const cents = PAD_DETUNE_CENTS[k] * detScale + jitter;
    detRatios[k] = pow(2.0, cents / 1200.0);
    const p = clamp(PAD_VOICE_PANS[k] * width, -1.0, 1.0);
    vL[k] = panGain(p, false) * SQRT1_2;
    vR[k] = panGain(p, true) * SQRT1_2;
    vGain[k] = PAD_VOICE_GAINS[k];
  }

  // Dual-BBD stereo chorus delay lines (2048 samples = 42.6 ms @ 48 kHz)
  const bbdLen = 2048;
  const bbdMask = bbdLen - 1;
  const bbdL = new Float64Array(bbdLen);
  const bbdR = new Float64Array(bbdLen);
  let bbdW = 0;

  // Phase-accumulated LFOs (zero sin(TAU * f * t))
  let vibPhase = rng.nextFloat();
  let bbdPhaseL = rng.nextFloat();
  let bbdPhaseR = (bbdPhaseL + 0.37) % 1.0;
  let breathPhase = rng.nextFloat();

  const vibInc = 6.65 / sr;
  const bbdIncL = 0.43 / sr;
  const bbdIncR = 0.61 / sr;
  const breathInc = 0.36 / sr;

  const atkS = Math.max(1, Math.round(atkSec * sr));
  const relTauS = Math.max(1.0, relSec * sr * 0.38);

  const ladL = createLadderZdfState();
  const ladR = createLadderZdfState();
  // Gentle 1-pole analog warmth low-pass state
  let lp1L = 0.0;
  let lp1R = 0.0;
  const lp1Cut = clamp(2400.0 * bright, 900, 9500);
  const lp1Alpha = 1.0 - exp((-TAU * lp1Cut) / sr);
  // Subtle tape air hiss filter state
  let airZ = 0.0;

  const norm = 0.95 / nV;

  for (let i = 0; i < totalS; i++) {
    let env: number;
    if (i < atkS) {
      const u = i / atkS;
      env = u * u * (3.0 - 2.0 * u);
    } else if (i < durS) {
      env = 1.0;
    } else {
      env = exp(-(i - durS) / relTauS);
    }

    vibPhase += vibInc;
    if (vibPhase >= 1.0) vibPhase -= 1.0;
    bbdPhaseL += bbdIncL;
    if (bbdPhaseL >= 1.0) bbdPhaseL -= 1.0;
    bbdPhaseR += bbdIncR;
    if (bbdPhaseR >= 1.0) bbdPhaseR -= 1.0;
    breathPhase += breathInc;
    if (breathPhase >= 1.0) breathPhase -= 1.0;

    const vibSin = sin(TAU * vibPhase);
    const vibRatio = pow(2.0, (vibSin * 4.2 * shimDepth) / 1200.0);
    const rotL = 1.0 + 0.105 * shimDepth * vibSin;
    const rotR = 1.0 - 0.105 * shimDepth * vibSin;
    const breath = 0.5 + 0.5 * sin(TAU * breathPhase);

    let sumL = 0.0;
    let sumR = 0.0;

    if (env > 1e-6) {
      for (let k = 0; k < nV; k++) {
        const f = baseHz * detRatios[k] * vibRatio;
        const dt = clamp(f / sr, 1e-7, 0.42);
        let ph = phases[k] + dt;
        if (ph >= 1.0) ph -= 1.0;
        phases[k] = ph;

        const dt2 = clamp(dt * 2.0, 1e-7, 0.44);
        let ph2 = octPhases[k] + dt2;
        if (ph2 >= 1.0) ph2 -= 1.0;
        octPhases[k] = ph2;

        // Hybrid analog organ-string timbre: PolyBLEP saw + organ drawbars (1x/2x/3x) + 36% pulse
        const saw = polyBlepSaw(ph, dt);
        const pulse = polyBlepPulse(ph, dt, 0.36);
        const org1 = sin(TAU * ph);
        const org2 = sin(TAU * ph2);
        const org3 = sin(TAU * ((ph * 3.0) % 1.0));
        const organBody = 0.64 * org1 + 0.26 * org2 + 0.10 * org3;

        const sample = (0.50 * saw + 0.34 * organBody + 0.16 * pulse) * vGain[k];
        sumL += sample * vL[k];
        sumR += sample * vR[k];
      }

      // Subtle warm vintage tape air (high-passed seeded noise)
      const nRaw = rng.nextFloat() * 2.0 - 1.0;
      const nHp = nRaw - airZ;
      airZ = 0.72 * airZ + 0.28 * nRaw;
      const airAmp = 0.0085 * bright;
      sumL = (sumL * norm * rotL + nHp * airAmp) * env;
      sumR = (sumR * norm * rotR - nHp * airAmp) * env;
    }

    // 12 dB/oct warm ladder filter breathing gently with slow LFO
    const cutHz = clamp((1550.0 + 950.0 * breath + baseHz * 1.15) * bright, 420.0, 11500.0);
    const fL = stepLadderZdf(ladL, sumL, cutHz, 0.12, 0.28, SAMPLE_RATE, 'lp12', false);
    const fR = stepLadderZdf(ladR, sumR, cutHz, 0.12, 0.28, SAMPLE_RATE, 'lp12', false);

    // Gentle 1-pole analog shelf warmth (keeps 1.5..9 kHz sheen alive)
    lp1L += (fL - lp1L) * lp1Alpha;
    lp1R += (fR - lp1R) * lp1Alpha;
    const warmL = 0.62 * lp1L + 0.38 * fL;
    const warmR = 0.62 * lp1R + 0.38 * fR;

    // Dual-BBD cross-stereo chorus producing lush S/M ~ 0 dB image
    bbdL[bbdW] = warmL;
    bbdR[bbdW] = warmR;
    const dL = (10.5 + 2.8 * sin(TAU * bbdPhaseL)) * (sr / 1000.0);
    const dR = (13.4 + 3.1 * sin(TAU * bbdPhaseR)) * (sr / 1000.0);
    const cL = readFracLinear(bbdR, bbdMask, bbdW, dL);
    const cR = readFracLinear(bbdL, bbdMask, bbdW, dR);
    bbdW = (bbdW + 1) & bbdMask;

    const dry = 1.0 - 0.38 * chorusWet;
    // Slight cross-polarity chorus blend enriches wide stereo sides cleanly
    const outL = dry * warmL + chorusWet * (0.68 * cL - 0.24 * cR * width);
    const outR = dry * warmR + chorusWet * (0.68 * cR - 0.24 * cL * width);

    l[i] = detTanh(outL * 1.15);
    r[i] = detTanh(outR * 1.15);
  }

  // Clean sub-85 Hz trim so pad never collides with mono sub-bass / clipped kick
  applyButterworth2InPlace(l, 'hp', 88, sr, SQRT1_2);
  applyButterworth2InPlace(r, 'hp', 88, sr, SQRT1_2);
  // Warm low-mid presence shelf around 380 Hz (matches 250-600 Hz core in forensic profile)
  applyPeakingEq2InPlace(l, 380, 0.9, 2.2, sr);
  applyPeakingEq2InPlace(r, 380, 0.9, 2.2, sr);

  // Dark-damped stereo FDN hall send (HF dies much faster than low-mid -> clean vacuum tail!)
  if (roomWet > 0.01) {
    applyFdnReverb(l, r, {
      order: 8,
      rt60Sec: rt60,
      damping: 0.76,
      preDelayMs: 18,
      size: 1.05,
      width: clamp01(width),
      wet: roomWet,
      dry: 1.0 - roomWet * 0.25,
      hpfHz: 205,
    });
  }

  return finalizeStereoVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.78), false);
}

/**
 * 2. `velvet_glide_sub`: Strictly mono (`L === R`) portamento warm sine sub-bass.
 */
function renderVelvetGlideSub(
  note: CompiledNote,
  patch: Readonly<VelvetCloudParams>,
  sr: number,
  durS: number,
  ampScale: number,
): Voice {
  const drive = clamp(patch.drive ?? 1.42, 0.5, 3.2);
  const atkSec = clamp(patch.attackSec ?? 0.006, 0.002, 0.12);
  const relSec = clamp(patch.releaseSec ?? 0.038, 0.01, 0.45);
  const glideSec = clamp(patch.glideSec ?? 0.28, 0.0, 1.5);
  const tapeCents = clamp(patch.tapeCents ?? 0, -50, 50);

  const relS = Math.round(relSec * sr);
  const totalS = durS + relS + Math.round(0.015 * sr);
  const l = new Float64Array(totalS);
  const r = new Float64Array(totalS);

  const targetMidiCents = note.midiCents + tapeCents;
  const startMidiCents = patch.glideFromMidi !== undefined
    ? patch.glideFromMidi * 100.0 + tapeCents
    : targetMidiCents;
  const glideS = Math.max(1, Math.round(glideSec * sr));

  const atkS = Math.max(1, Math.round(atkSec * sr));
  const relTauS = Math.max(1.0, relS * 0.34);

  const asym = 0.085;
  const dcOffset = detTanh(asym);
  const normGain = 1.0 / Math.max(0.25, detTanh(drive));

  let phase = 0.0;
  let breathPhase = 0.0;
  const breathInc = 0.55 / sr;

  for (let i = 0; i < totalS; i++) {
    let env: number;
    if (i < atkS) {
      env = 0.5 - 0.5 * cos((0.5 * TAU * i) / atkS);
    } else if (i < durS) {
      env = 1.0;
    } else {
      env = exp(-(i - durS) / relTauS);
    }

    // Smooth S-curve portamento glide in pitch (cents)
    let curMidiCents = targetMidiCents;
    if (startMidiCents !== targetMidiCents && i < glideS) {
      const u = i / glideS;
      const g = u * u * (3.0 - 2.0 * u);
      curMidiCents = startMidiCents + (targetMidiCents - startMidiCents) * g;
    }

    breathPhase += breathInc;
    if (breathPhase >= 1.0) breathPhase -= 1.0;
    // Gentle dynamic harmonic breath so long sustained bass slabs stay alive (S3)
    const dynDrive = drive * (0.94 + 0.09 * sin(TAU * breathPhase));

    const hz = midiCentsToHz(curMidiCents);
    phase += clamp(hz / sr, 1e-7, 0.25);
    if (phase >= 1.0) phase -= 1.0;

    const raw = sin(TAU * phase);
    const shaped = (detTanh(dynDrive * raw + asym) - dcOffset) * normGain;
    l[i] = shaped * env;
  }

  // Sculpt strictly clean mono sub (< 235 Hz LPF, > 26 Hz subsonic HPF)
  applyButterworth2InPlace(l, 'hp', 26, sr, SQRT1_2);
  applyButterworth2InPlace(l, 'lp', 235, sr, SQRT1_2);

  return finalizeStereoVoice(l, r, note.start, sr, 0, ampScale * (patch.gain ?? 0.88), true);
}

/**
 * 3. `velvet_clip_kick`: Strictly mono flat-top clipped earthquake trap kick.
 */
function renderVelvetClipKick(
  note: CompiledNote,
  patch: Readonly<VelvetCloudParams>,
  sr: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128((note.seed ^ 0x6b1cc003) >>> 0);
  const startHz = clamp(patch.sweepStartHz ?? 172, 85, 420);
  // Allow tuning body pitch via explicit bodyHz or non-GM-kick MIDI note
  const noteMidi = Math.round(note.midiCents / 100);
  const defaultBodyHz = noteMidi >= 24 && noteMidi <= 44 && noteMidi !== 36
    ? clamp(midiCentsToHz(note.midiCents), 34, 82)
    : 47.0;
  const bodyHz = clamp(patch.bodyHz ?? defaultBodyHz, 34, 85);
  const holdSec = clamp(patch.kickHoldSec ?? 0.125, 0.05, 0.28);
  const drive = clamp(patch.drive ?? 3.2, 1.0, 6.0);

  const totalSec = holdSec + 0.095;
  const totalS = Math.round(totalSec * sr);
  const l = new Float64Array(totalS);
  const r = new Float64Array(totalS);

  const atkS = Math.max(1, Math.round(0.0012 * sr));
  const holdS = Math.round(holdSec * sr);
  const tailTauS = Math.max(1.0, 0.024 * sr);
  const fastTauS = 0.014 * sr;
  const slowTauS = 0.042 * sr;
  const clickTauS = 0.006 * sr;

  let bodyPhase = 0.0;
  let knockPhase = 0.0;
  const clickBp = { z1: 0, z2: 0 };

  for (let i = 0; i < totalS; i++) {
    // Two-stage exponential pitch sweep matching forensic 172 -> 95 -> 68 -> 47 Hz curve
    const fastTerm = exp(-i / fastTauS);
    const slowTerm = exp(-i / slowTauS);
    const f = bodyHz + (startHz - bodyHz) * (0.62 * fastTerm + 0.38 * slowTerm);
    bodyPhase += clamp(f / sr, 1e-7, 0.45);
    if (bodyPhase >= 1.0) bodyPhase -= 1.0;

    // 200..320 Hz beater knock body during first 18 ms
    const knockF = 175.0 + 165.0 * fastTerm;
    knockPhase += clamp(knockF / sr, 1e-7, 0.45);
    if (knockPhase >= 1.0) knockPhase -= 1.0;
    const knock = sin(TAU * knockPhase) * exp(-i / (0.011 * sr)) * 0.42;

    // Crisp transient click in 1.6..3.2 kHz (first 8 ms)
    const nRaw = rng.nextFloat() * 2.0 - 1.0;
    const click = stepBandpass2(clickBp, nRaw, 2250, 1.35, sr) * exp(-i / clickTauS) * 0.36;

    // Amplitude envelope: instant punch -> full saturated plateau over holdSec -> crisp release
    let env: number;
    if (i < atkS) {
      env = i / atkS;
    } else if (i < holdS) {
      const u = (i - atkS) / Math.max(1, holdS - atkS);
      env = 1.0 - 0.14 * u;
    } else {
      env = 0.86 * exp(-(i - holdS) / tailTauS);
    }

    const pre = (sin(TAU * bodyPhase) + knock) * env;
    // Signature flat-top soft-hard clip (6 thick wall-shaking cycles!)
    const clipped = detTanh(pre * drive) * 0.96 + click * env;
    l[i] = clamp(clipped, -0.99, 0.99);
  }

  // Keep sub punch super tight and remove subsonic DC
  applyButterworth2InPlace(l, 'hp', 28, sr, SQRT1_2);
  applyButterworth2InPlace(l, 'lp', 4200, sr, SQRT1_2);

  return finalizeStereoVoice(l, r, note.start, sr, 0, ampScale * (patch.gain ?? 0.96), true);
}

/**
 * 4. `velvet_wide_snare`: Layered 205 Hz wooden trap snare + 4-tap wide stereo clap.
 */
function renderVelvetWideSnare(
  note: CompiledNote,
  patch: Readonly<VelvetCloudParams>,
  sr: number,
  ampScale: number,
): Voice {
  const rngL = new Xoshiro128((note.seed ^ 0x5aa3e004) >>> 0);
  const rngR = new Xoshiro128((note.seed ^ 0x91e7b005) >>> 0);
  const bodyHz = clamp(patch.snareBodyHz ?? 205, 130, 320);
  const clapSpread = clamp(patch.clapSpread ?? 1.0, 0.25, 2.0);
  const width = clamp(patch.stereoWidth ?? 1.0, 0.0, 1.3);
  const decayScale = clamp(patch.decayScale ?? 1.0, 0.4, 2.2);
  const bright = clamp(patch.brightness ?? 1.0, 0.5, 1.8);
  const roomWet = clamp(patch.roomWet ?? 0.26, 0.0, 0.75);
  const rt60 = clamp(patch.roomRt60Sec ?? 0.42, 0.15, 1.8);

  const bodyDurSec = 0.26 * decayScale;
  const totalSec = Math.max(bodyDurSec + 0.08, roomWet > 0.01 ? rt60 * 1.15 : bodyDurSec + 0.08);
  const totalS = Math.round(totalSec * sr);
  const l = new Float64Array(totalS);
  const r = new Float64Array(totalS);

  const bodyTauS = 0.056 * decayScale * sr;
  const pitchTauS = 0.016 * sr;
  const wireHoldS = Math.round(0.068 * decayScale * sr);
  const wireTauS = 0.062 * decayScale * sr;

  let p1 = 0.0;
  let p2 = 0.0;
  const bpClapL = { z1: 0, z2: 0 };
  const bpClapR = { z1: 0, z2: 0 };
  const bpSnapL = { z1: 0, z2: 0 };
  const bpSnapR = { z1: 0, z2: 0 };
  const bpAirL = { z1: 0, z2: 0 };
  const bpAirR = { z1: 0, z2: 0 };

  const tapStarts = [
    Math.round(CLAP_TAP_MS[0] * clapSpread * sr * 0.001),
    Math.round(CLAP_TAP_MS[1] * clapSpread * sr * 0.001),
    Math.round(CLAP_TAP_MS[2] * clapSpread * sr * 0.001),
    Math.round(CLAP_TAP_MS[3] * clapSpread * sr * 0.001),
  ];
  const tapTauS = 0.0095 * sr;

  for (let i = 0; i < totalS; i++) {
    // 1) Mono woody snare shell body (290 -> 205 Hz + secondary 345 Hz overtone)
    const f1 = bodyHz + 85.0 * exp(-i / pitchTauS);
    p1 += clamp(f1 / sr, 1e-7, 0.45);
    if (p1 >= 1.0) p1 -= 1.0;

    const f2 = bodyHz * 1.68;
    p2 += clamp(f2 / sr, 1e-7, 0.45);
    if (p2 >= 1.0) p2 -= 1.0;

    const bodyEnv = (i < 48 ? i / 48.0 : 1.0) * exp(-i / bodyTauS);
    const body = (0.82 * sin(TAU * p1) + 0.24 * sin(TAU * p2)) * bodyEnv * 0.72;

    // 2) 4-tap wide stereo clap burst (decorrelated L/R streams!)
    let clapEnvL = 0.0;
    let clapEnvR = 0.0;
    for (let t = 0; t < 4; t++) {
      const dtL = i - tapStarts[t];
      // Slight 0.9 ms inter-channel micro-offset on taps 1..3 for authentic wide clap width
      const dtR = i - (tapStarts[t] + (t > 0 ? Math.round(0.0009 * sr * width) : 0));
      if (dtL >= 0) clapEnvL += CLAP_TAP_GAINS[t] * exp(-dtL / tapTauS);
      if (dtR >= 0) clapEnvR += CLAP_TAP_GAINS[t] * exp(-dtR / tapTauS);
    }

    const nL = rngL.nextFloat() * 2.0 - 1.0;
    const nR = rngR.nextFloat() * 2.0 - 1.0;
    const monoN = 0.5 * (nL + nR);
    const sideMix = clamp(width, 0.0, 1.0);
    const srcL = monoN * (1.0 - sideMix) + nL * sideMix;
    const srcR = monoN * (1.0 - sideMix) + nR * sideMix;

    const clapL = stepBandpass2(bpClapL, srcL, 1850 * bright, 0.95, sr) * clapEnvL * 0.56;
    const clapR = stepBandpass2(bpClapR, srcR, 1920 * bright, 0.95, sr) * clapEnvR * 0.56;

    // 3) Dense crispy snare wires (2.65 kHz crunch + 7.2 kHz shimmer)
    const wireEnv = i < wireHoldS
      ? (i < 96 ? i / 96.0 : 1.0 - 0.18 * (i / wireHoldS))
      : 0.82 * exp(-(i - wireHoldS) / wireTauS);

    const snapL = stepBandpass2(bpSnapL, srcL, 2650 * bright, 0.85, sr) * wireEnv * 0.42;
    const snapR = stepBandpass2(bpSnapR, srcR, 2720 * bright, 0.85, sr) * wireEnv * 0.42;
    const airL = stepBandpass2(bpAirL, srcL, 7200 * bright, 1.05, sr) * wireEnv * 0.34;
    const airR = stepBandpass2(bpAirR, srcR, 7350 * bright, 1.05, sr) * wireEnv * 0.34;

    l[i] = detTanh((body + clapL + snapL + airL) * 1.25);
    r[i] = detTanh((body + clapR + snapR + airR) * 1.25);
  }

  // Clean < 150 Hz HPF so snare never clashes with sub-bass, gentle > 12.5 kHz tame
  applyButterworth2InPlace(l, 'hp', 150, sr, SQRT1_2);
  applyButterworth2InPlace(r, 'hp', 150, sr, SQRT1_2);
  applyButterworth2InPlace(l, 'lp', clamp(12500 * bright, 7000, 18500), sr, SQRT1_2);
  applyButterworth2InPlace(r, 'lp', clamp(12500 * bright, 7000, 18500), sr, SQRT1_2);

  if (roomWet > 0.01) {
    applyFdnReverb(l, r, {
      order: 8,
      rt60Sec: rt60,
      damping: 0.52,
      preDelayMs: 9,
      size: 0.72,
      width: clamp01(width),
      wet: roomWet,
      dry: 1.0,
      hpfHz: 280,
    });
  }

  return finalizeStereoVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.86), false);
}

/**
 * 5. `velvet_trap_hat`: Crisp metallic trap hi-hat (closed / roll / open).
 */
function renderVelvetTrapHat(
  note: CompiledNote,
  patch: Readonly<VelvetCloudParams>,
  sr: number,
  ampScale: number,
  modeOverride?: VelvetHatMode,
): Voice {
  const rngL = new Xoshiro128((note.seed ^ 0x4a770006) >>> 0);
  const rngR = new Xoshiro128((note.seed ^ 0x7c310007) >>> 0);
  const midi = Math.round(note.midiCents / 100);
  const mode: VelvetHatMode = modeOverride
    ?? patch.hatMode
    ?? (midi === 46 ? 'open' : midi === 44 || note.art === NOTE_ART_CODE.ghost ? 'roll' : 'closed');

  const bright = clamp(patch.brightness ?? 1.0, 0.5, 1.8);
  const width = clamp(patch.stereoWidth ?? (mode === 'open' ? 0.92 : 0.65), 0.0, 1.2);
  const decayScale = clamp(patch.decayScale ?? 1.0, 0.35, 2.5);

  const baseDecaySec = mode === 'open' ? 0.195 : mode === 'roll' ? 0.028 : 0.048;
  const decaySec = baseDecaySec * decayScale;
  const totalS = Math.max(256, Math.round((decaySec * 5.2 + 0.02) * sr));
  const l = new Float64Array(totalS);
  const r = new Float64Array(totalS);

  const nOsc = HAT_OSC_FREQS.length;
  const phases = new Float64Array(nOsc);
  const incs = new Float64Array(nOsc);
  const pitchShift = 0.94 + 0.12 * rngL.nextFloat();
  for (let k = 0; k < nOsc; k++) {
    phases[k] = rngL.nextFloat();
    incs[k] = clamp((HAT_OSC_FREQS[k] * pitchShift * bright) / sr, 1e-6, 0.45);
  }

  const atkS = Math.max(1, Math.round(0.0008 * sr));
  const tauS = Math.max(1.0, decaySec * sr);
  const clickTauS = 0.004 * sr;

  for (let i = 0; i < totalS; i++) {
    let metal = 0.0;
    for (let k = 0; k < nOsc; k++) {
      let ph = phases[k] + incs[k];
      if (ph >= 1.0) ph -= 1.0;
      phases[k] = ph;
      metal += ph < 0.5 ? 1.0 : -1.0;
    }
    metal /= nOsc;

    const nL = rngL.nextFloat() * 2.0 - 1.0;
    const nR = rngR.nextFloat() * 2.0 - 1.0;
    const monoN = 0.5 * (nL + nR);
    const sMix = clamp01(width);
    const noiseL = monoN * (1.0 - sMix) + nL * sMix;
    const noiseR = monoN * (1.0 - sMix) + nR * sMix;

    const atk = i < atkS ? i / atkS : 1.0;
    const env = atk * (0.76 * exp(-i / tauS) + 0.24 * exp(-i / clickTauS));
    const mixL = (0.44 * metal * (0.4 + 0.6 * noiseL) + 0.56 * noiseL) * env;
    const mixR = (0.44 * metal * (0.4 + 0.6 * noiseR) + 0.56 * noiseR) * env;
    l[i] = mixL;
    r[i] = mixR;
  }

  // Steep 4-pole 3.8 kHz HPF (two cascaded Butterworth2 passes -> zero low-end bleed!)
  const hpHz = clamp(3800 * bright, 2600, 6200);
  applyButterworth2InPlace(l, 'hp', hpHz, sr, SQRT1_2);
  applyButterworth2InPlace(l, 'hp', hpHz, sr, SQRT1_2);
  applyButterworth2InPlace(r, 'hp', hpHz, sr, SQRT1_2);
  applyButterworth2InPlace(r, 'hp', hpHz, sr, SQRT1_2);

  // Forensic spectral peaks at 6.3 kHz and 12.6 kHz
  applyPeakingEq2InPlace(l, clamp(6300 * bright, 4500, 9500), 1.4, 3.8, sr);
  applyPeakingEq2InPlace(r, clamp(6300 * bright, 4500, 9500), 1.4, 3.8, sr);
  applyPeakingEq2InPlace(l, clamp(12600 * bright, 9000, 16500), 1.6, 2.8, sr);
  applyPeakingEq2InPlace(r, clamp(12600 * bright, 9000, 16500), 1.6, 2.8, sr);
  applyButterworth2InPlace(l, 'lp', 18000, sr, SQRT1_2);
  applyButterworth2InPlace(r, 'lp', 18000, sr, SQRT1_2);

  // Slight deterministic micro-panning on fast trap rolls
  const rollPan = mode === 'roll' ? (rngL.nextFloat() * 2.0 - 1.0) * 0.28 : 0.0;
  const basePan = clamp((patch.pan ?? 0.0) + rollPan, -1.0, 1.0);
  return finalizeStereoVoice(l, r, note.start, sr, basePan, ampScale * (patch.gain ?? 0.72), false);
}

export function renderVelvetCloudNote(
  note: CompiledNote,
  patch: Readonly<VelvetCloudParams>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp01(note.velocity / 127.0);
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.18 : note.art === NOTE_ART_CODE.ghost ? 0.52 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.55 : 1.0;
  const durS = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));
  const ampScale = vel01 * artAmp;

  const id: VelvetCloudPatchId = patch.patchId ?? patch.preset ?? 'velvet_organ_pad';
  if (id === 'velvet_glide_sub') return renderVelvetGlideSub(note, patch, sr, durS, ampScale);
  if (id === 'velvet_clip_kick') return renderVelvetClipKick(note, patch, sr, ampScale);
  if (id === 'velvet_wide_snare') return renderVelvetWideSnare(note, patch, sr, ampScale);
  if (id === 'velvet_trap_hat') return renderVelvetTrapHat(note, patch, sr, ampScale);
  if (id === 'velvet_trap_kit') {
    const midi = Math.round(note.midiCents / 100);
    if (midi === 38 || midi === 39 || midi === 40) return renderVelvetWideSnare(note, patch, sr, ampScale);
    if (midi === 42) return renderVelvetTrapHat(note, patch, sr, ampScale, 'closed');
    if (midi === 44) return renderVelvetTrapHat(note, patch, sr, ampScale, 'roll');
    if (midi === 46) return renderVelvetTrapHat(note, patch, sr, ampScale, 'open');
    return renderVelvetClipKick(note, patch, sr, ampScale);
  }
  return renderVelvetOrganPad(note, patch, sr, durS, ampScale);
}

export const velvetCloudInstrument: Instrument<VelvetCloudParams> & {
  readonly id: 'velvet_cloud';
} = {
  kind: 'velvet_cloud',
  id: 'velvet_cloud',
  version: 1,
  renderNote: renderVelvetCloudNote,
};
