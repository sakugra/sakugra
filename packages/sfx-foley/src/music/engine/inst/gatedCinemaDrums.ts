/**
 * Deterministic Cinematic Synthwave & Industrial Drum Instrument in Float64 (`gatedCinemaDrums.ts`).
 *
 * MIDI drum map:
 *  - `36`             : punchy transient-shaped mono sub-kick
 *  - `38` / `40`      : 80s gated-reverb snare (deterministic 4-line Hadamard diffuse noise tank
 *                       hard-gated to tempo-synced length via `ctx.spqAt`)
 *  - `41`/`43`/`45`/`47`: pitched cinema toms with tempo-gated stereo bloom
 *  - `42` / `46`      : crisp stereo metallic closed / open hats (with `42` -> `46` choke in `renderTrack`)
 *  - `49`             : reverse-suck pre-hit swell + metallic stereo crash
 *
 * Pure `@sakugra/contracts` `detMath`; closure-free hot loops; zero `node:*` imports.
 */
import {
  NOTE_ART_CODE, PI, SAMPLE_RATE, SQRT1_2, TAU, Xoshiro128, clamp, clamp01, cos, exp, sin,
  type CompiledNote, type Instrument, type NoteCtx, type Voice,
} from '@sakugra/contracts';
import { detTanh } from '../fx/adaa.ts';
import { applyCosineTailFadeInPlace, applyDcBlockInPlace } from '../fx/triChorus.ts';
import { panGain } from './supersawV2.ts';
import { stepSvf2, type Svf2State } from './synthV2Common.ts';

export type GatedCinemaKitPreset = 'miami_noir_kit' | 'industrial_gate_kit' | 'chrome_synth_kit';
export type GatedDrumKind = 'kick' | 'snare' | 'rim_snare' | 'tom' | 'closed_hat' | 'open_hat' | 'crash_suck';

export interface GatedCinemaDrumsPatch {
  readonly preset?: GatedCinemaKitPreset;
  readonly drumKind?: GatedDrumKind;
  readonly gain?: number;
  readonly pan?: number;
  readonly gateBeats?: number;
  readonly gateCloseMs?: number;
  readonly reverbMix?: number;
  readonly drive?: number;
  readonly decayScale?: number;
  readonly brightness?: number;
}

interface KitConfig {
  readonly gateBeats: number;
  readonly gateCloseMs: number;
  readonly reverbMix: number;
  readonly drive: number;
  readonly decayScale: number;
  readonly brightness: number;
  readonly gain: number;
}

export const GATED_CINEMA_KIT_PRESETS: Readonly<Record<GatedCinemaKitPreset, KitConfig>> = {
  miami_noir_kit: { gateBeats: 0.5, gateCloseMs: 22, reverbMix: 0.68, drive: 0.35, decayScale: 1.0, brightness: 1.0, gain: 0.78 },
  industrial_gate_kit: { gateBeats: 0.65, gateCloseMs: 16, reverbMix: 0.84, drive: 1.45, decayScale: 1.12, brightness: 0.82, gain: 0.82 },
  chrome_synth_kit: { gateBeats: 0.375, gateCloseMs: 18, reverbMix: 0.52, drive: 0.22, decayScale: 0.9, brightness: 1.32, gain: 0.76 },
};

const TANK_PRIMES = [139, 223, 311, 419];
const HAT_FREQS = [305, 437, 581, 773, 1019, 1387];
const CRASH_FREQS = [278, 389, 517, 673, 863, 1109, 1451, 1907];

function resolveConfig(patch: Readonly<GatedCinemaDrumsPatch>): KitConfig {
  const base = GATED_CINEMA_KIT_PRESETS[patch.preset ?? 'miami_noir_kit'];
  return {
    gateBeats: clamp(patch.gateBeats ?? base.gateBeats, 0.1, 2.0),
    gateCloseMs: clamp(patch.gateCloseMs ?? base.gateCloseMs, 4, 90),
    reverbMix: clamp01(patch.reverbMix ?? base.reverbMix),
    drive: clamp(patch.drive ?? base.drive, 0, 3.0),
    decayScale: clamp(patch.decayScale ?? base.decayScale, 0.3, 2.5),
    brightness: clamp(patch.brightness ?? base.brightness, 0.4, 2.0),
    gain: clamp(patch.gain ?? base.gain, 0.05, 2.0),
  };
}

function resolveKind(note: CompiledNote, patch: Readonly<GatedCinemaDrumsPatch>): GatedDrumKind {
  if (patch.drumKind) return patch.drumKind;
  const midi = Math.round(note.midiCents / 100);
  if (midi === 38) return 'snare';
  if (midi === 40) return 'rim_snare';
  if (midi === 41 || midi === 43 || midi === 45 || midi === 47) return 'tom';
  if (midi === 42 || midi === 44) return 'closed_hat';
  if (midi === 46) return 'open_hat';
  if (midi === 49 || midi === 57) return 'crash_suck';
  return 'kick';
}

function tomPitchHz(midi: number): number {
  if (midi <= 41) return 68;
  if (midi <= 43) return 86;
  if (midi <= 45) return 108;
  return 136;
}

function initPartials(freqs: readonly number[], brightness: number, sr: number, ratioR: number, rng: Xoshiro128) {
  const m = freqs.length;
  const phL = new Float64Array(m);
  const phR = new Float64Array(m);
  const incL = new Float64Array(m);
  const incR = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    incL[k] = (freqs[k] * brightness) / sr;
    incR[k] = incL[k] * ratioR;
    phL[k] = rng.nextFloat();
    phR[k] = rng.nextFloat();
  }
  return { phL, phR, incL, incR };
}

/** Shared 4-line Hadamard diffuse noise tank gated to `gateSamples` + `closeSamples` (Law S4: 200 Hz wet HPF). */
function applyGatedTank(
  dryL: Float64Array, dryR: Float64Array, sr: number, gateSamples: number, closeSamples: number,
  reverbMix: number, brightness: number, seed: number,
): { l: Float64Array; r: Float64Array } {
  const totalLen = Math.max(dryL.length, gateSamples + closeSamples + Math.round(0.008 * sr));
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const rng = new Xoshiro128(((seed >>> 0) || 1) ^ 0x517cc1b7);
  const scale = sr / 48000;
  const len0 = Math.max(16, Math.round(TANK_PRIMES[0] * scale));
  const len1 = Math.max(16, Math.round(TANK_PRIMES[1] * scale));
  const len2 = Math.max(16, Math.round(TANK_PRIMES[2] * scale));
  const len3 = Math.max(16, Math.round(TANK_PRIMES[3] * scale));
  const d0 = new Float64Array(len0);
  const d1 = new Float64Array(len1);
  const d2 = new Float64Array(len2);
  const d3 = new Float64Array(len3);
  let i0 = 0, i1 = 0, i2 = 0, i3 = 0, lp0 = 0, lp1 = 0, lp2 = 0, lp3 = 0;
  const dampAlpha = clamp(0.45 * brightness, 0.15, 0.85);
  const fb = 0.86;
  const hpL: Svf2State = { ic1: 0, ic2: 0 };
  const hpR: Svf2State = { ic1: 0, ic2: 0 };
  const gateAttack = Math.max(1, Math.round(0.004 * sr));
  const gateEnd = gateSamples + closeSamples;

  for (let i = 0; i < totalLen; i++) {
    const inL = i < dryL.length ? dryL[i] : 0;
    const inR = i < dryR.length ? dryR[i] : 0;
    const monoIn = 0.5 * (inL + inR);
    const diffuse = i < gateSamples ? (rng.nextFloat() * 2 - 1) * exp(-i / (0.045 * sr)) * 0.25 : 0;
    const excite = monoIn + diffuse;

    const r0 = d0[i0], r1 = d1[i1], r2 = d2[i2], r3 = d3[i3];
    lp0 += (r0 - lp0) * dampAlpha;
    lp1 += (r1 - lp1) * dampAlpha;
    lp2 += (r2 - lp2) * dampAlpha;
    lp3 += (r3 - lp3) * dampAlpha;
    // 4x4 Hadamard orthogonal mix (factor 0.5)
    const a = lp0 + lp1, b = lp0 - lp1, c = lp2 + lp3, d = lp2 - lp3;
    d0[i0] = (a + c) * 0.5 * fb + excite;
    d1[i1] = (b + d) * 0.5 * fb - excite * 0.7;
    d2[i2] = (a - c) * 0.5 * fb + excite * 0.8;
    d3[i3] = (b - d) * 0.5 * fb - excite * 0.6;
    if (++i0 >= len0) i0 = 0;
    if (++i1 >= len1) i1 = 0;
    if (++i2 >= len2) i2 = 0;
    if (++i3 >= len3) i3 = 0;

    let gate = 0;
    if (i < gateAttack) gate = i / gateAttack;
    else if (i < gateSamples) gate = 1;
    else if (i < gateEnd) gate = 0.5 * (1 + cos((PI * (i - gateSamples)) / closeSamples));

    const wetL = stepSvf2(hpL, (r0 - r2) * 0.75, 220, SQRT1_2, sr, 'hp24') * gate;
    const wetR = stepSvf2(hpR, (r1 - r3) * 0.75, 220, SQRT1_2, sr, 'hp24') * gate;
    l[i] = inL + wetL * reverbMix;
    r[i] = inR + wetR * reverbMix;
  }
  return { l, r };
}

function renderCinemaKick(sr: number, vel01: number, gain: number, cfg: KitConfig): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(0.38 * cfg.decayScale, 0.14, 1.1);
  const n = Math.max(32, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const fEnd = 46;
  const fDrop = 135;
  const pitchTau = 0.017;
  const ampTau = durSec * 0.3;
  const atk = Math.max(1, Math.round(0.0015 * sr));

  let ph = 0;
  let clickPh = 0;
  const clickFreq = (1750 + 950 * vel01) * cfg.brightness;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = fEnd + fDrop * exp(-t / pitchTau);
    ph += (TAU * f) / sr;
    clickPh += (TAU * clickFreq * exp(-t / 0.004)) / sr;
    if (ph >= TAU) ph -= TAU;
    if (clickPh >= TAU) clickPh -= TAU;

    const transient = 1 + 0.55 * exp(-t / 0.007);
    const body = sin(ph) * exp(-t / ampTau);
    const click = sin(clickPh) * exp(-t / 0.004) * (0.28 + 0.2 * vel01);
    const raw = (body + click) * transient;
    const shaped = cfg.drive > 0.01 ? detTanh(raw * (1 + cfg.drive * 0.85)) / (1 + cfg.drive * 0.35) : raw;
    const env = i < atk ? i / atk : 1;
    const s = shaped * env * gain;
    l[i] = s;
    r[i] = s;
  }
  return { l, r };
}

function renderGatedSnare(
  sr: number, vel01: number, gain: number, pan: number, seed: number, spq: number, isRim: boolean, cfg: KitConfig,
): { l: Float64Array; r: Float64Array } {
  const dryDur = clamp(0.24 * cfg.decayScale, 0.1, 0.6);
  const dryLen = Math.max(32, Math.ceil(dryDur * sr));
  const dryL = new Float64Array(dryLen);
  const dryR = new Float64Array(dryLen);
  const rng = new Xoshiro128(((seed >>> 0) || 1) ^ 0x9e3779b9);
  const f1 = isRim ? 228 : 192;
  const f2 = isRim ? 412 : 334;
  const hpHz = (isRim ? 2200 : 1550) * cfg.brightness + 1500 * vel01;
  const lpHz = (7600 + 3600 * vel01) * cfg.brightness;
  const svfHp: Svf2State = { ic1: 0, ic2: 0 };
  const svfLp: Svf2State = { ic1: 0, ic2: 0 };
  const pL = panGain(pan, false);
  const pR = panGain(pan, true);
  let ph1 = 0, ph2 = 0;
  for (let i = 0; i < dryLen; i++) {
    const t = i / sr;
    const drop = 1 + 0.65 * exp(-t / 0.012);
    ph1 += (TAU * f1 * drop) / sr;
    ph2 += (TAU * f2 * drop) / sr;
    if (ph1 >= TAU) ph1 -= TAU;
    if (ph2 >= TAU) ph2 -= TAU;
    const body = (sin(ph1) * 0.65 + sin(ph2) * 0.35) * exp(-t / (isRim ? 0.036 : 0.052));
    const wn = rng.nextFloat() * 2 - 1;
    const hp = stepSvf2(svfHp, wn, hpHz, 0.7071, sr, 'hp24');
    const wire = stepSvf2(svfLp, hp, lpHz, 0.85, sr, 'lp24') * exp(-t / (0.075 + 0.03 * vel01));
    const s = detTanh((body * 0.72 + wire * 0.92) * (1 + cfg.drive * 0.5)) * (i < 16 ? i / 16 : 1) * gain;
    dryL[i] = s * pL;
    dryR[i] = s * pR;
  }
  const gateSamples = Math.round(clamp((cfg.gateBeats * spq) / sr, 0.035, 1.5) * sr);
  const closeSamples = Math.max(8, Math.round(cfg.gateCloseMs * 0.001 * sr));
  return applyGatedTank(dryL, dryR, sr, gateSamples, closeSamples, cfg.reverbMix, cfg.brightness, seed);
}

function renderCinemaTom(
  sr: number, vel01: number, gain: number, pan: number, midi: number, seed: number, spq: number, cfg: KitConfig,
): { l: Float64Array; r: Float64Array } {
  const baseHz = tomPitchHz(midi);
  const dryDur = clamp(0.36 * cfg.decayScale, 0.14, 0.9);
  const dryLen = Math.max(32, Math.ceil(dryDur * sr));
  const dryL = new Float64Array(dryLen);
  const dryR = new Float64Array(dryLen);
  const rng = new Xoshiro128(((seed >>> 0) || 1) ^ 0x3b9aca07);
  const pL = panGain(pan, false);
  const pR = panGain(pan, true);
  let ph1 = 0, ph2 = 0;
  for (let i = 0; i < dryLen; i++) {
    const t = i / sr;
    const f = baseHz + baseHz * 0.78 * exp(-t / 0.02);
    ph1 += (TAU * f) / sr;
    ph2 += (TAU * f * 1.58) / sr;
    if (ph1 >= TAU) ph1 -= TAU;
    if (ph2 >= TAU) ph2 -= TAU;
    const mem = sin(ph1) * exp(-t / (dryDur * 0.34)) + 0.25 * sin(ph2) * exp(-t / (dryDur * 0.16));
    const thump = (rng.nextFloat() * 2 - 1) * 0.24 * exp(-t / 0.006) * (0.6 + 0.4 * vel01);
    const s = detTanh((mem + thump) * (1 + cfg.drive * 0.4)) * (i < 24 ? i / 24 : 1) * gain;
    dryL[i] = s * pL;
    dryR[i] = s * pR;
  }
  const gateSamples = Math.round(clamp((cfg.gateBeats * 1.15 * spq) / sr, 0.045, 1.5) * sr);
  const closeSamples = Math.max(8, Math.round(cfg.gateCloseMs * 1.25 * 0.001 * sr));
  return applyGatedTank(dryL, dryR, sr, gateSamples, closeSamples, cfg.reverbMix * 0.75, cfg.brightness, seed ^ 0x77);
}

function renderStereoHat(
  sr: number, vel01: number, gain: number, pan: number, seed: number, isOpen: boolean, cfg: KitConfig,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp((isOpen ? 0.42 : 0.075) * cfg.decayScale, 0.025, 1.4);
  const n = Math.max(24, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const rng = new Xoshiro128(((seed >>> 0) || 1) ^ 0x6a09e667);
  const { phL, phR, incL, incR } = initPartials(HAT_FREQS, cfg.brightness, sr, 1.011, rng);
  const hpHz = clamp((6600 + 1800 * vel01) * cfg.brightness, 2800, sr * 0.42);
  const svfL: Svf2State = { ic1: 0, ic2: 0 };
  const svfR: Svf2State = { ic1: 0, ic2: 0 };
  const ampTau = isOpen ? durSec * 0.34 : durSec * 0.24;
  const pL = panGain(pan, false);
  const pR = panGain(pan, true);

  for (let i = 0; i < n; i++) {
    let mL = 0, mR = 0;
    for (let m = 0; m < 6; m++) {
      let a = phL[m] + incL[m];
      let b = phR[m] + incR[m];
      if (a >= 1) a -= 1;
      if (b >= 1) b -= 1;
      phL[m] = a;
      phR[m] = b;
      mL += a < 0.5 ? 1 : -1;
      mR += b < 0.5 ? 1 : -1;
    }
    const hpL = stepSvf2(svfL, mL * (1 / 6) * 0.7 + (rng.nextFloat() * 2 - 1) * 0.3, hpHz, 0.85, sr, 'hp24');
    const hpR = stepSvf2(svfR, mR * (1 / 6) * 0.7 + (rng.nextFloat() * 2 - 1) * 0.3, hpHz, 0.85, sr, 'hp24');
    const env = exp(-(i / sr) / ampTau) * (i < 10 ? i / 10 : 1);
    l[i] = hpL * env * gain * 0.65 * pL;
    r[i] = hpR * env * gain * 0.65 * pR;
  }
  return { l, r };
}

function renderReverseSuckCrash(
  sr: number, vel01: number, gain: number, pan: number, seed: number, spq: number, cfg: KitConfig,
): { l: Float64Array; r: Float64Array } {
  const suckSamples = Math.round(clamp((0.35 * spq) / sr, 0.08, 0.28) * sr);
  const vacSamples = Math.round(0.012 * sr);
  const crashStart = suckSamples + vacSamples;
  const tailSamples = Math.round(clamp(1.05 * cfg.decayScale, 0.35, 2.2) * sr);
  const n = crashStart + tailSamples;
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const rng = new Xoshiro128(((seed >>> 0) || 1) ^ 0xbb67ae85);
  const { phL, phR, incL, incR } = initPartials(CRASH_FREQS, cfg.brightness, sr, 1.008, rng);
  const svfSuckL: Svf2State = { ic1: 0, ic2: 0 };
  const svfSuckR: Svf2State = { ic1: 0, ic2: 0 };
  const svfCrashL: Svf2State = { ic1: 0, ic2: 0 };
  const svfCrashR: Svf2State = { ic1: 0, ic2: 0 };
  const pL = panGain(pan, false);
  const pR = panGain(pan, true);
  const crashTau = (tailSamples / sr) * 0.32;

  for (let i = 0; i < n; i++) {
    let mL = 0, mR = 0;
    for (let m = 0; m < 8; m++) {
      let a = phL[m] + incL[m];
      let b = phR[m] + incR[m];
      if (a >= 1) a -= 1;
      if (b >= 1) b -= 1;
      phL[m] = a;
      phR[m] = b;
      mL += a < 0.5 ? 1 : -1;
      mR += b < 0.5 ? 1 : -1;
    }
    const nL = rng.nextFloat() * 2 - 1;
    const nR = rng.nextFloat() * 2 - 1;
    if (i < suckSamples) {
      const u = i / suckSamples;
      const suckEnv = u * u * u * 0.52;
      const sweepHz = 500 + 5200 * u * u;
      l[i] = stepSvf2(svfSuckL, nL * 0.7 + mL * 0.08, sweepHz, 1.4, sr, 'bp12') * suckEnv * gain * pL;
      r[i] = stepSvf2(svfSuckR, nR * 0.7 + mR * 0.08, sweepHz, 1.4, sr, 'bp12') * suckEnv * gain * pR;
    } else if (i >= crashStart) {
      const k = i - crashStart;
      const t = k / sr;
      const env = exp(-t / crashTau) * (k < 12 ? k / 12 : 1) * (0.7 + 0.3 * vel01);
      const hpHz = 2800 * cfg.brightness + 2400 * exp(-t / 0.14);
      l[i] = stepSvf2(svfCrashL, mL * (1 / 8) * 0.65 + nL * 0.35, hpHz, 0.85, sr, 'hp24') * env * gain * 0.72 * pL;
      r[i] = stepSvf2(svfCrashR, mR * (1 / 8) * 0.65 + nR * 0.35, hpHz, 0.85, sr, 'hp24') * env * gain * 0.72 * pR;
    }
  }
  return { l, r };
}

export function renderGatedCinemaDrumNote(note: CompiledNote, patch: Readonly<GatedCinemaDrumsPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };

  const cfg = resolveConfig(patch);
  const artScale = note.art === NOTE_ART_CODE.accent ? 1.24 : note.art === NOTE_ART_CODE.ghost ? 0.44 : 1.0;
  const gain = cfg.gain * vel01 * artScale;
  const pan = clamp(patch.pan ?? 0, -1, 1);
  const kind = resolveKind(note, patch);
  const spq = ctx.spqAt ? ctx.spqAt(note.start) : 24000;
  const midi = Math.round(note.midiCents / 100);

  let out: { l: Float64Array; r: Float64Array };
  if (kind === 'kick') out = renderCinemaKick(sr, vel01, gain, cfg);
  else if (kind === 'snare' || kind === 'rim_snare') out = renderGatedSnare(sr, vel01, gain, pan, note.seed, spq, kind === 'rim_snare', cfg);
  else if (kind === 'tom') out = renderCinemaTom(sr, vel01, gain, pan, midi, note.seed, spq, cfg);
  else if (kind === 'closed_hat' || kind === 'open_hat') out = renderStereoHat(sr, vel01, gain, pan, note.seed, kind === 'open_hat', cfg);
  else out = renderReverseSuckCrash(sr, vel01, gain, pan, note.seed, spq, cfg);

  applyDcBlockInPlace(out.l, 20, sr);
  applyDcBlockInPlace(out.r, 20, sr);
  applyCosineTailFadeInPlace(out.l, out.r, Math.min(Math.round(0.008 * sr), Math.floor(out.l.length * 0.25)));
  return { start: note.start, l: out.l, r: out.r };
}

function renderGatedCinemaDrumTrack(notes: readonly CompiledNote[], patch: Readonly<GatedCinemaDrumsPatch>, ctx: NoteCtx): Voice {
  if (notes.length === 0) return { start: 0, l: new Float64Array(1), r: new Float64Array(1) };
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const sorted = [...notes].sort((a, b) => (a.start !== b.start ? a.start - b.start : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const trackStart = sorted[0].start;
  const rendered: { voice: Voice; kind: GatedDrumKind }[] = [];
  let maxEnd = trackStart + 1;

  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const kind = resolveKind(n, patch);
    const v = renderGatedCinemaDrumNote(n, patch, ctx);
    rendered.push({ voice: v, kind });
    const vEnd = v.start + v.l.length;
    if (vEnd > maxEnd) maxEnd = vEnd;
  }

  // Closed hat (42) chokes active earlier open hat (46) with 4 ms fade
  const chokeFade = Math.max(1, Math.round(0.004 * sr));
  for (let i = 0; i < rendered.length; i++) {
    if (rendered[i].kind !== 'open_hat') continue;
    const openV = rendered[i].voice;
    for (let j = i + 1; j < rendered.length; j++) {
      if (rendered[j].kind !== 'closed_hat') continue;
      const rel = rendered[j].voice.start - openV.start;
      if (rel >= 0 && rel < openV.l.length) {
        const endFade = Math.min(openV.l.length, rel + chokeFade);
        for (let k = rel; k < endFade; k++) {
          const g = 1 - (k - rel) / chokeFade;
          openV.l[k] *= g;
          openV.r[k] *= g;
        }
        for (let k = endFade; k < openV.l.length; k++) {
          openV.l[k] = 0;
          openV.r[k] = 0;
        }
        break;
      }
    }
  }

  const l = new Float64Array(Math.max(1, maxEnd - trackStart));
  const r = new Float64Array(l.length);
  for (let i = 0; i < rendered.length; i++) {
    const v = rendered[i].voice;
    const off = v.start - trackStart;
    for (let k = 0; k < v.l.length; k++) {
      l[off + k] += v.l[k];
      r[off + k] += v.r[k];
    }
  }
  return { start: trackStart, l, r };
}

export const gatedCinemaDrumsInstrument: Instrument<GatedCinemaDrumsPatch> = {
  kind: 'gated_cinema_drums',
  version: 1,
  renderNote: renderGatedCinemaDrumNote,
  renderTrack: renderGatedCinemaDrumTrack,
};
