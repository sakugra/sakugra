/**
 * Eclipse of the Iron Sky Synth Arsenal (`ironMonolith.ts`).
 *
 * Productizes all 6 confirmed *Eclipse of the Iron Sky* & *Exact Synth Replica* voices in
 * pure deterministic Float64 DSP (`detMath`, `Xoshiro128`, PolyBLEP saw/pulse, LadderZDF,
 * dual-BBD chorus, expressive pitch-bend wail curves, split-band microwave fry, and 24-voice
 * THX microtonal convergence):
 *   1. `saw_pulse_monolith`  - 82% PolyBLEP saw + 18% 25%-duty pulse punch-attack monolith
 *   2. `obxa_brass_wall`     - 5-voice OB-Xa 2-pole (`lp12`) swelling horizon brass wall
 *   3. `nes_sid_glitch_arp`  - 4-bit quantized multi-duty pulse arp + ping-pong tape delay
 *   4. `microwaved_wail_lead`- 9-layer agonized pitch-bend wail + split-band microwave fry
 *   5. `juno_bbd_cs80_pad`   - Juno-60 dual-BBD chorus PWM pad + CS-80 weeping solo swell
 *   6. `thx_convergence_riser`- 24-voice chaotic-to-harmonic microtonal convergence riser
 *
 * Pure `@sakugra/contracts` `detMath`; closure-free hot loops.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  evalMseg,
  exp,
  pow,
  sin,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { createLadderZdfState, stepLadderZdf } from '../dsp/ladderZdf.ts';
import { designButterworth2, stepBiquad } from '../dsp/lr4.ts';
import { detTanh } from '../fx/adaa.ts';
import { applyFdnReverb } from '../fx/fdn.ts';
import { applyMicrowaveFryInPlace } from '../fx/microwaveFry.ts';
import { applyPingPongTapeDelay } from '../fx/pingPongTapeDelay.ts';
import { applyButterworth2InPlace, applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import { panGain } from './supersawV2.ts';

export type IronMonolithPatchId =
  | 'saw_pulse_monolith'
  | 'obxa_brass_wall'
  | 'nes_sid_glitch_arp'
  | 'microwaved_wail_lead'
  | 'juno_bbd_cs80_pad'
  | 'thx_convergence_riser';

export const IRON_MONOLITH_PATCH_IDS: readonly IronMonolithPatchId[] = [
  'saw_pulse_monolith',
  'obxa_brass_wall',
  'nes_sid_glitch_arp',
  'microwaved_wail_lead',
  'juno_bbd_cs80_pad',
  'thx_convergence_riser',
];

export interface IronMonolithParams {
  /** Patch voice selector (default `'saw_pulse_monolith'`). */
  readonly patchId?: IronMonolithPatchId;
  /** Alias for `patchId`. */
  readonly preset?: IronMonolithPatchId;
  /** Output level multiplier (default patch-tuned `~0.75..1.0`). */
  readonly gain?: number;
  /** Stereo pan position in `[-1, 1]` (default `0`). */
  readonly pan?: number;
  /** Stereo width scaling in `[0, 1.2]` (default `0.75`). */
  readonly stereoWidth?: number;
  /** Filter brightness multiplier (default `1.0`). */
  readonly brightMul?: number;
  /** Key-punch onset boost in dB for `saw_pulse_monolith` (default `5.5`). */
  readonly punchDb?: number;
  /** Analog overdrive gain (default patch-tuned). */
  readonly drive?: number;
  /** Optional cutoff override in Hz. */
  readonly cutoffHz?: number;
  /** Optional LadderZDF resonance override in `[0, 0.85]`. */
  readonly resonance?: number;
  /** Starting MIDI pitch for `microwaved_wail_lead` onset bend (default `noteMidi - 2`). */
  readonly bendFromMidi?: number;
  /** Late note tragic pitch collapse in cents for `microwaved_wail_lead` (default `0`). */
  readonly collapseCents?: number;
  /** Pulse duty cycle override in `[0.05, 0.95]`. */
  readonly duty?: number;
  /** Microwave fry wet blend on `microwaved_wail_lead` (default `0.92`). */
  readonly microwaveMix?: number;
  /** Dual-BBD chorus wet blend on `juno_bbd_cs80_pad` (default `0.72`). */
  readonly chorusWet?: number;
  /** Number of convergence voices on `thx_convergence_riser` (default `24`). */
  readonly thxVoices?: number;
  /** Room tail wet blend (default patch-tuned). */
  readonly roomWet?: number;
}

const smoothstep01 = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3.0 - 2.0 * t);
};

const midiToHz = (midi: number): number => 440.0 * pow(2.0, (midi - 69.0) / 12.0);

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

function readRingTap(buf: Float64Array, wIdx: number, d: number, maxDelay: number): number {
  let p = wIdx - d;
  while (p < 0) p += maxDelay;
  const i0 = Math.floor(p) % maxDelay;
  const f = p - Math.floor(p);
  return buf[i0] * (1.0 - f) + buf[(i0 + 1) % maxDelay] * f;
}

function applyDualBbdChorusInPlace(l: Float64Array, r: Float64Array, sr: typeof SAMPLE_RATE, wet: number): void {
  const n = Math.min(l.length, r.length);
  if (n <= 0 || wet <= 0) return;
  const maxDelay = Math.ceil(0.018 * sr);
  const bufL = new Float64Array(maxDelay);
  const bufR = new Float64Array(maxDelay);
  let wIdx = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const xL = l[i];
    const xR = r[i];
    bufL[wIdx] = xL;
    bufR[wIdx] = xR;
    const mA = sin(TAU * 0.46 * t);
    const mB = sin(TAU * 0.77 * t + 1.1);
    const d1 = ((8.0 + 2.7 * mA) * 0.001) * sr;
    const d2 = ((9.4 + 2.0 * mB) * 0.001) * sr;
    const d3 = ((8.0 - 2.7 * mA) * 0.001) * sr;
    const d4 = ((9.4 - 2.0 * mB) * 0.001) * sr;
    const cL = 0.5 * (readRingTap(bufL, wIdx, d1, maxDelay) + readRingTap(bufR, wIdx, d2, maxDelay));
    const cR = 0.5 * (readRingTap(bufR, wIdx, d3, maxDelay) + readRingTap(bufL, wIdx, d4, maxDelay));
    l[i] = xL * (1.0 - wet * 0.42) + cL * wet;
    r[i] = xR * (1.0 - wet * 0.42) + cR * wet;
    wIdx = (wIdx + 1) % maxDelay;
  }
}

function addFdnRoomTail(
  l: Float64Array,
  r: Float64Array,
  wetAmt: number,
  rt60Sec: number,
  damping: number,
  preDelayMs: number,
  size: number,
  width: number,
  hpfHz: number,
): void {
  if (wetAmt <= 0) return;
  const revL = l.slice();
  const revR = r.slice();
  applyFdnReverb(revL, revR, {
    order: 8,
    rt60Sec,
    damping,
    preDelayMs,
    size,
    width,
    wet: 1.0,
    dry: 0.0,
    hpfHz,
  });
  for (let i = 0; i < l.length; i++) {
    l[i] += revL[i] * wetAmt;
    r[i] += revR[i] * wetAmt;
  }
}

function finalizeVoice(
  l: Float64Array,
  r: Float64Array,
  start: number,
  sr: typeof SAMPLE_RATE,
  pan: number,
  gain: number,
): Voice {
  const n = l.length;
  const pl = panGain(pan, false) * gain;
  const pr = panGain(pan, true) * gain;
  for (let i = 0; i < n; i++) {
    l[i] *= pl;
    r[i] *= pr;
  }
  applyDcBlockInPlace(l, 20, sr);
  applyDcBlockInPlace(r, 20, sr);
  applyCosineTailFadeInPlace(l, r, Math.min(Math.round(0.012 * sr), Math.floor(n * 0.25)));
  return { start, l, r };
}

// ---------------------------------------------------------------------------
// 1. Saw-Pulse Monolith (82% PolyBLEP Saw + 18% 25%-Duty Pulse Punch-Attack)
// ---------------------------------------------------------------------------
function renderSawPulseMonolith(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  sr: typeof SAMPLE_RATE,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x10101);
  const midi = note.midiCents / 100.0;
  const isBass = midi < 48.0;
  const width = clamp(patch.stereoWidth ?? 0.55, 0, 1.2);
  const bright = clamp(patch.brightMul ?? 1.0, 0.35, 2.5);
  const punchDb = clamp(patch.punchDb ?? 5.5, 0, 12.0);
  const punchLin = pow(10.0, punchDb / 20.0) - 1.0;
  const drive = clamp(patch.drive ?? 2.15, 0.4, 8.0);
  const duty = clamp(patch.duty ?? 0.25, 0.05, 0.95);
  const roomWet = clamp01(patch.roomWet ?? 0.085);

  const relS = Math.round(0.14 * sr);
  const totalLen = durS + relS;
  const evL = new Float64Array(totalLen);
  const evR = new Float64Array(totalLen);

  // Tight 2-voice phase-coherent unison (+-2.5c bass, +-4.5c upper)
  const detCents = isBass ? [-2.5, 2.5] : [-4.5, 4.5];
  const pans = isBass ? [-0.1 * width, 0.1 * width] : [-0.54 * width, 0.54 * width];
  const phases = new Float64Array(2);
  phases[0] = isBass ? 0.0 : rng.nextFloat() * 0.04;
  phases[1] = isBass ? 0.015 : 0.06 + rng.nextFloat() * 0.04;

  const fc = clamp((patch.cutoffHz ?? (isBass ? 7500 : 10500)) * bright, 1800, sr * 0.42);
  const lpAlpha = 1.0 - exp((-TAU * fc) / sr);
  const f0 = midiToHz(midi);
  const pb = note.pitchBend && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const invDur = 1.0 / durS;

  let yL = 0;
  let yR = 0;
  for (let i = 0; i < totalLen; i++) {
    const t = i / sr;
    const u = clamp01(i * invDur);
    const atk = smoothstep01(t / 0.0025);
    const punch = 1.0 + punchLin * exp(-t / 0.046);
    const holdSwell = 0.96 + 0.08 * u;
    const rel = i <= durS ? 1.0 : exp(-(i - durS) / (0.02 * sr));
    const env = atk * punch * holdSwell * rel;

    const pDrop = punchDb > 1.0 ? 7.0 * exp(-t / 0.02) : 0.0;
    const bendCents = pb ? evalMseg(pb, u) : 0.0;
    const hzBase = f0 * pow(2.0, (pDrop + bendCents) / 1200.0);

    let aL = 0;
    let aR = 0;
    for (let k = 0; k < 2; k++) {
      const f = hzBase * pow(2.0, detCents[k] / 1200.0);
      const dt = clamp(f / sr, 1e-7, 0.45);
      phases[k] = (phases[k] + dt) % 1.0;
      const s = (polyBlepSaw(phases[k], dt) * 0.82 + polyBlepPulse(phases[k], dt, duty) * 0.18) * 0.5;
      aL += s * (0.5 - 0.5 * pans[k]);
      aR += s * (0.5 + 0.5 * pans[k]);
    }

    yL += lpAlpha * (aL * env - yL);
    yR += lpAlpha * (aR * env - yR);
    evL[i] = detTanh(yL * drive) / 1.72;
    evR[i] = detTanh(yR * drive) / 1.72;
  }

  // Exact spectral contour: 30 Hz HPF, 60-118 Hz trim, 140-1600 Hz body boost, 1.6-10 kHz buzz sheen
  const dcC = designButterworth2('hp', 30, sr);
  const lmHpC = designButterworth2('hp', 58, sr);
  const lmLpC = designButterworth2('lp', 118, sr);
  const bodyHpC = designButterworth2('hp', 140, sr);
  const bodyLpC = designButterworth2('lp', 1600, sr);
  const buzzHpC = designButterworth2('hp', 1600, sr);
  const buzzLpC = designButterworth2('lp', 10000, sr);

  const dcL = { z1: 0, z2: 0 }, dcR = { z1: 0, z2: 0 };
  const lHpL = { z1: 0, z2: 0 }, lHpR = { z1: 0, z2: 0 };
  const lLpL = { z1: 0, z2: 0 }, lLpR = { z1: 0, z2: 0 };
  const bHpL = { z1: 0, z2: 0 }, bHpR = { z1: 0, z2: 0 };
  const bLpL = { z1: 0, z2: 0 }, bLpR = { z1: 0, z2: 0 };
  const zHpL = { z1: 0, z2: 0 }, zHpR = { z1: 0, z2: 0 };
  const zLpL = { z1: 0, z2: 0 }, zLpR = { z1: 0, z2: 0 };

  for (let i = 0; i < totalLen; i++) {
    const xL = stepBiquad(dcL, dcC, evL[i]);
    const xR = stepBiquad(dcR, dcC, evR[i]);
    const lmL = stepBiquad(lLpL, lmLpC, stepBiquad(lHpL, lmHpC, xL));
    const lmR = stepBiquad(lLpR, lmLpC, stepBiquad(lHpR, lmHpC, xR));
    const bodyL = stepBiquad(bLpL, bodyLpC, stepBiquad(bHpL, bodyHpC, xL));
    const bodyR = stepBiquad(bLpR, bodyLpC, stepBiquad(bHpR, bodyHpC, xR));
    const buzzL = stepBiquad(zLpL, buzzLpC, stepBiquad(zHpL, buzzHpC, xL));
    const buzzR = stepBiquad(zLpR, buzzLpC, stepBiquad(zHpR, buzzHpC, xR));
    evL[i] = xL - lmL * 0.32 + bodyL * 0.72 + buzzL * 0.36;
    evR[i] = xR - lmR * 0.32 + bodyR * 0.72 + buzzR * 0.36;
  }

  addFdnRoomTail(evL, evR, roomWet, 0.72, 0.55, 12, 0.74, width > 0 ? 0.9 : 0.15, 180);

  return finalizeVoice(evL, evR, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.92));
}

// ---------------------------------------------------------------------------
// 2. OB-Xa Swelling Brass Wall (5-voice LP12 Brass Swell)
// ---------------------------------------------------------------------------
function renderObxaBrassWall(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  sr: typeof SAMPLE_RATE,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x20202);
  const width = clamp(patch.stereoWidth ?? 0.85, 0, 1.2);
  const bright = clamp(patch.brightMul ?? 1.0, 0.35, 2.5);
  const res = clamp(patch.resonance ?? 0.24, 0, 0.85);
  const drive = clamp(patch.drive ?? 1.9, 0.3, 6.0);
  const roomWet = clamp01(patch.roomWet ?? 0.26);

  const dets = [-22, -9, 0, 10, 23];
  const pans = [-0.85 * width, -0.42 * width, 0, 0.42 * width, 0.85 * width];
  const phases = new Float64Array(5);
  for (let k = 0; k < 5; k++) phases[k] = rng.nextFloat();

  const relS = Math.round(0.32 * sr);
  const totalLen = durS + relS;
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const fL = createLadderZdfState();
  const fR = createLadderZdfState();
  const f0 = midiToHz(note.midiCents / 100.0);
  const pb = note.pitchBend && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const invDur = 1.0 / durS;

  for (let i = 0; i < totalLen; i++) {
    const t = i / sr;
    const u = clamp01(i * invDur);
    const env = smoothstep01(t / 0.085) * (i <= durS ? 1.0 : exp(-(i - durS) / (0.14 * sr)));
    const bendCents = pb ? evalMseg(pb, u) : 0.0;
    const hz = f0 * pow(2.0, bendCents / 1200.0);

    let aL = 0;
    let aR = 0;
    for (let k = 0; k < 5; k++) {
      const f = hz * pow(2.0, dets[k] / 1200.0);
      const dt = clamp(f / sr, 1e-7, 0.45);
      phases[k] = (phases[k] + dt) % 1.0;
      const s = polyBlepSaw(phases[k], dt) * 0.2;
      aL += s * (0.5 - 0.5 * pans[k]);
      aR += s * (0.5 + 0.5 * pans[k]);
    }

    const swell = smoothstep01(t / 0.14) * (0.65 + 0.35 * exp(-Math.max(0, t - 0.14) / 0.75));
    const cut = clamp((patch.cutoffHz ?? 850) + 5200 * bright * swell, 180, sr * 0.42);
    l[i] = stepLadderZdf(fL, detTanh(aL * env * drive), cut, res, 0.7, sr, 'lp12', false);
    r[i] = stepLadderZdf(fR, detTanh(aR * env * drive), cut, res, 0.7, sr, 'lp12', false);
  }

  const hpCut = f0 < 140 ? 90 : 185;
  applyButterworth2InPlace(l, 'hp', hpCut, sr);
  applyButterworth2InPlace(r, 'hp', hpCut, sr);

  addFdnRoomTail(l, r, roomWet, 1.9, 0.32, 22, 0.9, 1.0, 320);

  return finalizeVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.95));
}

// ---------------------------------------------------------------------------
// 3. Crushed NES/SID Glitch Arp (4-bit Multi-Duty Pulse + Ping-Pong Delay)
// ---------------------------------------------------------------------------
function renderNesSidGlitchArp(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  ctx: NoteCtx,
  sr: typeof SAMPLE_RATE,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x30303);
  const width = clamp(patch.stereoWidth ?? 0.85, 0, 1.2);
  const drive = clamp(patch.drive ?? 3.2, 0.5, 8.0);
  const spq = ctx.spqAt ? Math.max(4000, ctx.spqAt(note.start)) : sr * 0.46875;
  const stepSamples = Math.max(Math.round(0.06 * sr), Math.round(spq * 0.25));
  const tailS = Math.round(0.36 * sr);
  const totalLen = durS + tailS;

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const duties = [0.125, 0.25, 0.5, 0.25];
  const arpSemis = [0, 7, 12, 7];
  const baseMidi = note.midiCents / 100.0;
  const pb = note.pitchBend && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const invDur = 1.0 / durS;

  let stepIdx = 0;
  for (let s0 = 0; s0 < durS; s0 += stepSamples) {
    const s1 = Math.min(durS, s0 + stepSamples);
    const semi = arpSemis[stepIdx % arpSemis.length] + (stepIdx % 8 === 6 ? 12 : 0);
    const duty = clamp(patch.duty ?? duties[stepIdx % duties.length], 0.05, 0.95);
    const stepPan = (((stepIdx % 4) - 1.5) * 0.52) * width;
    let ph = 0;

    for (let i = s0; i < s1; i++) {
      const rel = (i - s0) / sr;
      const u = clamp01(i * invDur);
      const bendCents = pb ? evalMseg(pb, u) : 0.0;
      const hz = midiToHz(baseMidi + semi + bendCents / 100.0);
      const dt = clamp(hz / sr, 1e-7, 0.45);
      ph = (ph + dt) % 1.0;
      const env = smoothstep01(rel / 0.0025) * exp(-rel / 0.072);
      const raw = (Math.round(polyBlepPulse(ph, dt, duty) * env * 7.5) / 7.5) * 0.52;
      l[i] += raw * (0.5 - 0.5 * stepPan);
      r[i] += raw * (0.5 + 0.5 * stepPan);
    }
    stepIdx++;
  }

  const beatMs = (spq / sr) * 1000.0;
  applyPingPongTapeDelay(l, r, {
    delayMs: beatMs * 0.5,
    feedback: 0.34,
    mix: 0.3,
    hpfHz: 520,
    lpfHz: 14500,
    wowDepthMs: 0.25,
    wowRateHz: 0.6,
    sampleRate: sr,
  });

  const snapHpC = designButterworth2('hp', 2800, sr);
  const hpL = { z1: 0, z2: 0 };
  const hpR = { z1: 0, z2: 0 };
  for (let i = 0; i < totalLen; i++) {
    const cL = detTanh(l[i] * drive);
    const cR = detTanh(r[i] * drive);
    const spL = stepBiquad(hpL, snapHpC, cL + (rng.nextFloat() * 2.0 - 1.0) * Math.abs(cL) * 0.12);
    const spR = stepBiquad(hpR, snapHpC, cR + (rng.nextFloat() * 2.0 - 1.0) * Math.abs(cR) * 0.12);
    l[i] = cL * 0.78 + spL * 0.75;
    r[i] = cR * 0.78 + spR * 0.75;
  }

  const hpCut = Math.min(320, midiToHz(baseMidi) * 0.75);
  applyButterworth2InPlace(l, 'hp', hpCut, sr);
  applyButterworth2InPlace(r, 'hp', hpCut, sr);

  return finalizeVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.86));
}

// ---------------------------------------------------------------------------
// 4. 9-Layer Microwaved Wailing Pain-Lead
// ---------------------------------------------------------------------------
function renderMicrowavedWailLead(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  sr: typeof SAMPLE_RATE,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x40404);
  const width = clamp(patch.stereoWidth ?? 0.9, 0, 1.2);
  const offsets = [-46, -33, -20, -9, 0, 9, 21, 34, 48];
  const pans = [-0.9, -0.68, -0.44, -0.18, 0, 0.18, 0.44, 0.68, 0.9];

  const relS = Math.round(0.24 * sr);
  const totalLen = durS + relS;
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);

  const targetMidi = note.midiCents / 100.0;
  const bendFrom = patch.bendFromMidi ?? targetMidi - 2.0;
  const collapseCents = patch.collapseCents ?? 0.0;
  const pb = note.pitchBend && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const invDur = 1.0 / durS;

  for (let k = 0; k < 9; k++) {
    let ph = rng.nextFloat();
    const speedMul = 0.86 + (k / 8.0) * 0.28;
    const pan = pans[k] * width;
    const gL = 0.5 - 0.5 * pan;
    const gR = 0.5 + 0.5 * pan;

    for (let i = 0; i < totalLen; i++) {
      const rel = i / sr;
      const u = clamp01(i * invDur);
      const env = smoothstep01(rel / 0.022) * (i <= durS ? 1.0 : exp(-(i - durS) / (0.09 * sr)));
      const bendT = smoothstep01((rel * speedMul) / 0.2);
      const ragePush = u > 0.35 && u < 0.82 ? sin(((u - 0.35) / 0.47) * PI) * 16.0 : 0.0;
      const collapse = collapseCents !== 0 && u > 0.7 ? collapseCents * pow((u - 0.7) / 0.3, 1.5) : 0.0;
      const tremble = rel > 0.28
        ? sin(TAU * (4.1 * speedMul) * (rel - 0.28)) * 10.5 * smoothstep01((rel - 0.28) / 0.2)
        : 0.0;
      const mpeCents = pb ? evalMseg(pb, u) : 0.0;

      const curMidi = bendFrom + (targetMidi - bendFrom) * bendT;
      const hz = midiToHz(curMidi) * pow(2.0, (offsets[k] + ragePush + collapse + tremble + mpeCents) / 1200.0);
      const dt = clamp(hz / sr, 1e-7, 0.45);
      ph = (ph + dt) % 1.0;
      const s = (polyBlepSaw(ph, dt) * 0.65 + polyBlepPulse(ph, dt, 0.42) * 0.35) * env * 0.14;
      l[i] += s * gL;
      r[i] += s * gR;
    }
  }

  applyMicrowaveFryInPlace(
    l,
    r,
    sr,
    {
      crossoverHz: 320,
      drive: clamp(patch.drive ?? 5.6, 0.5, 16.0),
      spkFreqHz: 1550,
      spkEnvHz: 650,
      spkRes: 0.28,
      spkGain: 0.55,
      noiseMix: 0.22,
      holdSamples: 2,
      bitLevels: 56,
      airExciterGain: 0.48,
      airExciterHz: 4200,
      outGain: 0.74,
      mix: clamp01(patch.microwaveMix ?? 0.92),
    },
    note.seed,
  );

  addFdnRoomTail(l, r, clamp01(patch.roomWet ?? 0.26), 1.8, 0.3, 22, 0.9, 1.0, 520);

  return finalizeVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.88));
}

// ---------------------------------------------------------------------------
// 5. Juno-60 Dual-BBD Chorus Pad + CS-80 Weeping Solo Swell
// ---------------------------------------------------------------------------
function renderJunoBbdCs80Pad(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  sr: typeof SAMPLE_RATE,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x50505);
  const width = clamp(patch.stereoWidth ?? 0.85, 0, 1.2);
  const bright = clamp(patch.brightMul ?? 1.0, 0.35, 2.5);
  const chorusWet = clamp01(patch.chorusWet ?? 0.72);
  const roomWet = clamp01(patch.roomWet ?? 0.32);

  const relS = Math.round(0.45 * sr);
  const totalLen = durS + relS;
  const padL = new Float64Array(totalLen);
  const padR = new Float64Array(totalLen);
  const csL = new Float64Array(totalLen);
  const csR = new Float64Array(totalLen);

  const baseMidi = note.midiCents / 100.0;
  const pb = note.pitchBend && note.pitchBend.length > 0 ? note.pitchBend : undefined;
  const invDur = 1.0 / durS;

  let pSaw = rng.nextFloat();
  let pSub = rng.nextFloat();
  const lfoOff = rng.nextFloat() * TAU;
  const csDet = [-18, -7, 0, 8, 19];
  const csPan = [-0.65 * width, -0.28 * width, 0, 0.28 * width, 0.65 * width];
  const csPh = new Float64Array([0.1, 0.32, 0.55, 0.77, 0.92]);

  const pfL = createLadderZdfState();
  const pfR = createLadderZdfState();
  const cfL = createLadderZdfState();
  const cfR = createLadderZdfState();

  for (let i = 0; i < totalLen; i++) {
    const t = i / sr;
    const u = clamp01(i * invDur);
    const bendCents = pb ? evalMseg(pb, u) : 0.0;
    const hz = midiToHz(baseMidi) * pow(2.0, bendCents / 1200.0);

    // Juno PWM + Saw + Sub layer
    const padEnv = smoothstep01(t / 0.16) * (i <= durS ? 1.0 : exp(-(i - durS) / (0.24 * sr)));
    const dt = clamp(hz / sr, 1e-7, 0.45);
    pSaw = (pSaw + dt) % 1.0;
    pSub = (pSub + dt * 0.5) % 1.0;
    const duty = 0.5 + 0.26 * sin(TAU * 0.62 * t + lfoOff);
    const junoRaw = (polyBlepSaw(pSaw, dt) * 0.55 + polyBlepPulse(pSaw, dt, duty) * 0.45 + (pSub < 0.5 ? 0.24 : -0.24)) * padEnv * 0.46;
    const junoCut = clamp((patch.cutoffHz ?? 1450) + 950 * sin(TAU * 0.14 * t), 240, sr * 0.4) * bright;
    padL[i] = stepLadderZdf(pfL, junoRaw, junoCut, 0.22, 0.35, sr, 'lp24', false);
    padR[i] = stepLadderZdf(pfR, junoRaw, junoCut, 0.22, 0.35, sr, 'lp24', false);

    // CS-80 5-voice weeping saw layer
    const csEnv = smoothstep01(t / 0.2) * (i <= durS ? 1.0 : exp(-(i - durS) / (0.22 * sr)));
    const vib = sin(TAU * 4.4 * t) * (10.0 * smoothstep01((t - 0.22) / 0.35));
    const csBaseHz = hz * pow(2.0, vib / 1200.0);
    let vL = 0;
    let vR = 0;
    for (let k = 0; k < 5; k++) {
      const f = csBaseHz * pow(2.0, csDet[k] / 1200.0);
      const cdt = clamp(f / sr, 1e-7, 0.45);
      csPh[k] = (csPh[k] + cdt) % 1.0;
      const s = polyBlepSaw(csPh[k], cdt);
      vL += s * (0.5 - 0.5 * csPan[k]);
      vR += s * (0.5 + 0.5 * csPan[k]);
    }
    const csCut = clamp(1100 + 4200 * (0.5 + 0.5 * sin(TAU * 0.24 * t)), 280, sr * 0.42) * bright;
    csL[i] = stepLadderZdf(cfL, vL * 0.22 * csEnv, csCut, 0.28, 0.8, sr, 'lp12', false);
    csR[i] = stepLadderZdf(cfR, vR * 0.22 * csEnv, csCut, 0.28, 0.8, sr, 'lp12', false);
  }

  applyDualBbdChorusInPlace(padL, padR, sr, chorusWet);
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  for (let i = 0; i < totalLen; i++) {
    l[i] = padL[i] * 0.78 + csL[i] * 0.65;
    r[i] = padR[i] * 0.78 + csR[i] * 0.65;
  }

  const hpCut = midiToHz(baseMidi) < 140 ? 85 : 155;
  applyButterworth2InPlace(l, 'hp', hpCut, sr);
  applyButterworth2InPlace(r, 'hp', hpCut, sr);

  addFdnRoomTail(l, r, roomWet, 2.4, 0.26, 28, 0.94, 1.0, 340);

  return finalizeVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.92));
}

// ---------------------------------------------------------------------------
// 6. 24-Voice THX Microtonal Convergence Riser
// ---------------------------------------------------------------------------
function renderThxConvergenceRiser(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  sr: typeof SAMPLE_RATE,
  durS: number,
  ampScale: number,
): Voice {
  const rng = new Xoshiro128(((note.seed >>> 0) || 1) ^ 0x60606);
  const nVoices = clamp(Math.round(patch.thxVoices ?? 24), 8, 32);
  const width = clamp(patch.stereoWidth ?? 0.9, 0, 1.2);
  const bright = clamp(patch.brightMul ?? 1.0, 0.4, 2.5);
  const chordOffsets = [-24, -12, -12, -5, 0, 0, 0, 7, 12, 12, 19, 24];

  const baseHz = midiToHz(note.midiCents / 100.0);
  const startsHz = new Float64Array(nVoices);
  const targetsHz = new Float64Array(nVoices);
  const pans = new Float64Array(nVoices);
  const phases = new Float64Array(nVoices);
  const wanderHz = new Float64Array(nVoices);

  for (let k = 0; k < nVoices; k++) {
    startsHz[k] = 110.0 + rng.nextFloat() * 195.0;
    const semi = chordOffsets[k % chordOffsets.length];
    const microCents = ((k / Math.max(1, nVoices - 1)) - 0.5) * 6.0;
    targetsHz[k] = clamp(baseHz * pow(2.0, (semi * 100.0 + microCents) / 1200.0), 28.0, sr * 0.42);
    pans[k] = (-0.9 + (1.8 * k) / Math.max(1, nVoices - 1)) * width;
    phases[k] = rng.nextFloat();
    wanderHz[k] = 0.35 + k * 0.04;
  }

  const tailS = Math.round(0.08 * sr);
  const totalLen = durS + tailS;
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const fL = createLadderZdfState();
  const fR = createLadderZdfState();
  const norm = 1.4 / Math.sqrt(nVoices);
  const invDur = 1.0 / durS;

  for (let i = 0; i < totalLen; i++) {
    const t = i / sr;
    const u = clamp01(i * invDur);
    const conv = smoothstep01(u / 0.86);
    const env = i <= durS
      ? smoothstep01(t / 0.015) * pow(Math.max(0.02, u), 1.35)
      : exp(-(i - durS) / (0.016 * sr));

    let vL = 0;
    let vR = 0;
    for (let k = 0; k < nVoices; k++) {
      const f = startsHz[k] * (1.0 - conv)
        + targetsHz[k] * conv
        + sin(TAU * wanderHz[k] * t) * 11.0 * (1.0 - conv);
      const dt = clamp(f / sr, 1e-7, 0.45);
      phases[k] = (phases[k] + dt) % 1.0;
      const s = polyBlepSaw(phases[k], dt);
      vL += s * (0.5 - 0.5 * pans[k]);
      vR += s * (0.5 + 0.5 * pans[k]);
    }

    const cut = clamp((420 + 9400 * pow(u, 1.55)) * bright, 220, sr * 0.42);
    l[i] = stepLadderZdf(fL, vL * norm * env, cut, 0.25, 0.7, sr, 'lp24', false);
    r[i] = stepLadderZdf(fR, vR * norm * env, cut, 0.25, 0.7, sr, 'lp24', false);
  }

  return finalizeVoice(l, r, note.start, sr, patch.pan ?? 0, ampScale * (patch.gain ?? 0.9));
}

export function renderIronMonolithNote(
  note: CompiledNote,
  patch: Readonly<IronMonolithParams>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp01(note.velocity / 127.0);
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const artAmp = note.art === NOTE_ART_CODE.accent ? 1.2 : note.art === NOTE_ART_CODE.ghost ? 0.45 : 1.0;
  const gateScale = note.art === NOTE_ART_CODE.staccato ? 0.5 : 1.0;
  const durS = Math.max(1, Math.round(Math.max(1, note.end - note.start) * gateScale));
  const ampScale = vel01 * artAmp;

  const id: IronMonolithPatchId = patch.patchId ?? patch.preset ?? 'saw_pulse_monolith';
  if (id === 'obxa_brass_wall') return renderObxaBrassWall(note, patch, sr, durS, ampScale);
  if (id === 'nes_sid_glitch_arp') return renderNesSidGlitchArp(note, patch, ctx, sr, durS, ampScale);
  if (id === 'microwaved_wail_lead') return renderMicrowavedWailLead(note, patch, sr, durS, ampScale);
  if (id === 'juno_bbd_cs80_pad') return renderJunoBbdCs80Pad(note, patch, sr, durS, ampScale);
  if (id === 'thx_convergence_riser') return renderThxConvergenceRiser(note, patch, sr, durS, ampScale);
  return renderSawPulseMonolith(note, patch, sr, durS, ampScale);
}

export const ironMonolithInstrument: Instrument<IronMonolithParams> & {
  readonly id: 'iron_monolith';
} = {
  kind: 'iron_monolith',
  id: 'iron_monolith',
  version: 1,
  renderNote: renderIronMonolithNote,
};
