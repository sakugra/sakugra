/**
 * Atelier Kit v2 warm, punchy percussive & foley synthesizer in Float64 (`atelierKitV2.ts`).
 *
 * Pure deterministic `detMath` + `Xoshiro128` + ADAA (`../fx/adaa.ts`) only:
 *  - Kick: pitch drop `48 + 110*e^(-t/16ms) + 40*e^(-t/3ms)`, 2 ms 3 kHz-LPF noise click, ADAA g=1.4
 *  - Membrane (S-D1): `52 + 30*e^(-t/30ms)` with modes 1.0, 1.59 (-12 dB), 2.14 (-18 dB) @ 420/180/90 ms
 *    + optional `landing_thump` exciter low-passed at `600 + 1800*v^2` Hz
 *  - Snare: 186 Hz (70 ms), 327 Hz (40 ms), 430 Hz shell (t60=60 ms, -18 dB) + 1.4..7.5 kHz wire
 *    with -3 dB anti-harsh dip at 3.5 kHz
 *  - Hats (`closed_hat`/`open_hat` with `renderTrack` choke): PolyBLEP squares, 10 kHz LPF, >= 8 dB under snare
 *  - Heartbeat (S-E1): `46 + 20*e^(-t/25ms)`, 140 ms decay, 8 ms attack, 400 Hz-LPF click, ADAA g=1.3, 20 ms fade
 *  - Clock tick (S-E1): delicate 1.2 kHz damped mode (18 ms decay), soft velocity scaling
 *  - Foley lanes (`brush_hit`, `paper_air`, `scrape`): 2..7 kHz band (2.5..7 kHz debris), shelves <= +4 dB
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  Xoshiro128,
  clamp,
  cos,
  exp,
  pow,
  sin,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { applyAdaaTanhInPlace } from '../fx/adaa.ts';

export type AtelierKitV2Kind =
  | 'kick'
  | 'long sine sub'
  | 'membrane'
  | 'low_drum'
  | 'snare'
  | 'closed_hat'
  | 'open_hat'
  | 'heartbeat'
  | 'clock_tick'
  | 'brush_hit'
  | 'paper_air'
  | 'scrape'
  | 'rim'
  | 'clap'
  | 'tom';

export interface AtelierKitV2Patch {
  readonly drumKind?: AtelierKitV2Kind;
  readonly gain?: number;
  readonly pan?: number;
  readonly decaySec?: number;
  readonly toneHz?: number;
  readonly subHz?: number;
  readonly hpfHz?: number;
  readonly lpfHz?: number;
  readonly shelfDb?: number;
  readonly transientAmount?: number;
  readonly exciter?: Float64Array | Float32Array;
  readonly exciterBank?: Readonly<Record<string, Float64Array | Float32Array>>;
}

const LN1000 = 6.907755278982137;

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

function applyButterworthInPlace(
  buf: Float64Array,
  mode: 'lp' | 'hp',
  cutoffHz: number,
  sr: number,
): void {
  if (buf.length === 0) return;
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

function applyPeakingEqInPlace(
  buf: Float64Array,
  centerHz: number,
  q: number,
  gainDb: number,
  sr: number,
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

function applyHighShelfInPlace(
  buf: Float64Array,
  shelfHz: number,
  gainDb: number,
  sr: number,
): void {
  if (Math.abs(gainDb) < 0.01 || buf.length === 0) return;
  const fc = clamp(shelfHz, 20, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const A = pow(10, gainDb / 40);
  const sqrtA = Math.sqrt(A);
  const alpha = (sw / 2) * 1.4142135623730951;

  const b0 = A * (A + 1 + (A - 1) * cw + 2 * sqrtA * alpha);
  const b1 = -2 * A * (A - 1 + (A + 1) * cw);
  const b2 = A * (A + 1 + (A - 1) * cw - 2 * sqrtA * alpha);
  const a0 = A + 1 - (A - 1) * cw + 2 * sqrtA * alpha;
  const a1 = 2 * (A - 1 - (A + 1) * cw);
  const a2 = A + 1 - (A - 1) * cw - 2 * sqrtA * alpha;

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

function applyCosineEdges(buf: Float64Array, atkSamples: number, fadeOutSamples: number): void {
  const n = buf.length;
  if (n === 0) return;
  const atk = Math.min(n, Math.max(2, atkSamples));
  const rel = Math.min(n, Math.max(2, fadeOutSamples));
  for (let i = 0; i < atk; i++) {
    buf[i] *= 0.5 * (1 - cos((PI * i) / Math.max(1, atk - 1)));
  }
  const fadeStart = n - rel;
  for (let i = fadeStart; i < n; i++) {
    const u = (n - 1 - i) / Math.max(1, rel - 1);
    buf[i] *= 0.5 * (1 - cos(PI * u));
  }
}

function panMonoToStereo(mono: Float64Array, pan: number): { l: Float64Array; r: Float64Array } {
  const n = mono.length;
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const clamped = clamp(pan, -0.5, 0.5);
  if (Math.abs(clamped) < 1e-6) {
    l.set(mono);
    r.set(mono);
    return { l, r };
  }
  const angle = (clamped + 1) * 0.25 * PI;
  const gL = cos(angle) * 1.4142135623730951;
  const gR = sin(angle) * 1.4142135623730951;
  for (let i = 0; i < n; i++) {
    l[i] = mono[i] * gL;
    r[i] = mono[i] * gR;
  }
  return { l, r };
}

function findPeakOffset(buf: Float64Array | Float32Array, thresholdRatio = 0.2): number {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  if (peak <= 1e-9) return 0;
  const thr = peak * thresholdRatio;
  for (let i = 0; i < buf.length; i++) {
    if (Math.abs(buf[i]) >= thr) return Math.max(0, i - 16);
  }
  return 0;
}

/**
 * Envelope-driven transient shaper (`gain = 1 + a * max(0, fast - slow)`).
 * Uses 1 ms fast and 20 ms slow envelope followers with `amount` clamped to `[0, 0.5]`.
 */
export function applyTransientShaper(buf: Float64Array, amount: number, sr: number = SAMPLE_RATE): void {
  const a = clamp(amount, 0, 0.5);
  if (a <= 1e-6 || buf.length === 0) return;
  const cFast = exp(-1 / (0.001 * sr));
  const cSlow = exp(-1 / (0.02 * sr));
  let fast = 0;
  let slow = 0;
  for (let i = 0; i < buf.length; i++) {
    const absX = Math.abs(buf[i]);
    fast = cFast * fast + (1 - cFast) * absX;
    slow = cSlow * slow + (1 - cSlow) * absX;
    const diff = fast > slow ? fast - slow : 0;
    const gain = 1 + a * diff;
    buf[i] *= gain;
  }
}

function resolveKind(note: CompiledNote, patch: Readonly<AtelierKitV2Patch>): AtelierKitV2Kind {
  if (patch.drumKind) return patch.drumKind;
  const midi = Math.round(note.midiCents / 100);
  if (midi === 35) return 'long sine sub';
  if (midi === 36) return 'kick';
  if (midi === 37) return 'rim';
  if (midi === 38 || midi === 40) return 'snare';
  if (midi === 39) return 'clap';
  if (midi === 41 || midi === 43 || midi === 45) return 'tom';
  if (midi === 42 || midi === 44) return 'closed_hat';
  if (midi === 46) return 'open_hat';
  if (midi === 47) return 'membrane';
  if (midi === 48) return 'brush_hit';
  if (midi === 49) return 'paper_air';
  if (midi === 50) return 'scrape';
  if (midi === 51) return 'clock_tick';
  if (midi === 52) return 'heartbeat';
  return 'kick';
}

function renderKick(
  sr: number,
  vel01: number,
  gain: number,
  seed: number,
  isLongSub: boolean,
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (isLongSub ? 0.68 : 0.38), 0.1, 2.0);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const clickBuf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x4b1c5e91) >>> 0);

  const fEnd = clamp(patch.subHz ?? (isLongSub ? 42 : 48), 28, 110);
  const ampTau = isLongSub ? durSec * 0.36 : 0.095;
  const clickLen = Math.min(n, Math.max(4, Math.round(0.002 * sr)));

  for (let i = 0; i < clickLen; i++) {
    const u = i / Math.max(1, clickLen - 1);
    const win = 0.5 * (1 - cos(TAU * u));
    clickBuf[i] = (rng.nextFloat() * 2 - 1) * win;
  }
  applyButterworthInPlace(clickBuf, 'lp', 3000, sr);

  const clickGain = (isLongSub ? 0.12 : 0.28 + 0.14 * vel01);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = fEnd + 110 * exp(-t / 0.016) + 40 * exp(-t / 0.003);
    ph += (TAU * f) / sr;
    if (ph > TAU) ph -= TAU;
    const body = sin(ph) * exp(-t / ampTau);
    buf[i] = (body + clickBuf[i] * clickGain) * gain;
  }

  applyAdaaTanhInPlace(buf, 1.4, 0.05);
  applyButterworthInPlace(buf, 'lp', 5000, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.025 * sr));

  const outR = new Float64Array(buf);
  return { l: buf, r: outR };
}

function renderMembrane(
  sr: number,
  vel01: number,
  gain: number,
  seed: number,
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? 0.65, 0.12, 2.0);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x3b9aca07) >>> 0);

  const baseHz = clamp(patch.toneHz ?? 52, 34, 140);
  const exc =
    patch.exciter ??
    (patch.exciterBank
      ? patch.exciterBank['audio.foley.landing_thump'] ?? patch.exciterBank['landing_thump']
      : undefined);

  const excLen = Math.min(n, Math.round(0.065 * sr));
  const excBuf = new Float64Array(n);
  if (exc && exc.length > 0) {
    const off = findPeakOffset(exc, 0.18);
    let pk = 0;
    const copy = Math.min(excLen, exc.length - off);
    for (let i = 0; i < copy; i++) {
      const v = exc[off + i];
      excBuf[i] = v;
      const a = Math.abs(v);
      if (a > pk) pk = a;
    }
    const norm = pk > 1e-9 ? 1 / pk : 0;
    for (let i = 0; i < copy; i++) {
      excBuf[i] *= norm * exp(-(i / sr) / 0.026);
    }
  } else {
    for (let i = 0; i < excLen; i++) {
      excBuf[i] = (rng.nextFloat() * 2 - 1) * exp(-(i / sr) / 0.012);
    }
  }
  const excLpfHz = 600 + 1800 * vel01 * vel01;
  applyButterworthInPlace(excBuf, 'lp', excLpfHz, sr);

  const amp2 = 0.251188643150958; // -12 dB
  const amp3 = 0.12589254117941673; // -18 dB
  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = baseHz + 30 * exp(-t / 0.03);
    ph1 += (TAU * f) / sr;
    ph2 += (TAU * f * 1.59) / sr;
    ph3 += (TAU * f * 2.14) / sr;
    if (ph1 > TAU) ph1 -= TAU;
    if (ph2 > TAU) ph2 -= TAU;
    if (ph3 > TAU) ph3 -= TAU;

    const m1 = sin(ph1) * exp(-t / 0.42);
    const m2 = amp2 * sin(ph2) * exp(-t / 0.18);
    const m3 = amp3 * sin(ph3) * exp(-t / 0.09);
    const thump = excBuf[i] * (0.32 + 0.28 * vel01);
    buf[i] = (m1 + m2 + m3 + thump) * 0.85 * gain;
  }

  applyAdaaTanhInPlace(buf, 1.25, 0.04);
  applyButterworthInPlace(buf, 'lp', 4500, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.045 * sr));
  return { l: buf, r: new Float64Array(buf) };
}

function renderSnare(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? 0.28, 0.08, 1.0);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const bodyBuf = new Float64Array(n);
  const wireBuf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x9e3779b9) >>> 0);

  const f1 = clamp(patch.toneHz ?? 186, 120, 320);
  const f2 = 327;
  const f3 = 430;
  const shellAmp = 0.12589254117941673; // -18 dB
  const shellTau = 0.06 / LN1000; // t60 = 60 ms
  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const drop = 1 + 0.35 * exp(-t / 0.012);
    ph1 += (TAU * f1 * drop) / sr;
    ph2 += (TAU * f2 * drop) / sr;
    ph3 += (TAU * f3) / sr;
    if (ph1 > TAU) ph1 -= TAU;
    if (ph2 > TAU) ph2 -= TAU;
    if (ph3 > TAU) ph3 -= TAU;

    bodyBuf[i] =
      0.62 * sin(ph1) * exp(-t / 0.07) +
      0.42 * sin(ph2) * exp(-t / 0.04) +
      shellAmp * sin(ph3) * exp(-t / shellTau);
    wireBuf[i] = (rng.nextFloat() * 2 - 1) * exp(-t / (0.065 + 0.025 * vel01));
  }

  applyButterworthInPlace(wireBuf, 'hp', 1400, sr);
  applyButterworthInPlace(wireBuf, 'lp', 7500, sr);
  applyPeakingEqInPlace(wireBuf, 3500, 1.1, -3.0, sr);

  const buf = new Float64Array(n);
  const wireScale = 0.42 * (0.6 + 0.4 * vel01);
  for (let i = 0; i < n; i++) {
    buf[i] = (bodyBuf[i] * 0.85 + wireBuf[i] * wireScale) * gain;
  }

  applyAdaaTanhInPlace(buf, 1.15, 0.03);
  applyButterworthInPlace(buf, 'lp', 9000, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.02 * sr));
  return panMonoToStereo(buf, pan);
}

function renderHat(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  isOpen: boolean,
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (isOpen ? 0.36 : 0.09), 0.03, 1.5);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x6a09e667) >>> 0);

  const freqs = [296, 421, 563, 749, 987, 1341];
  const ph = new Float64Array(6);
  const dt = new Float64Array(6);
  for (let m = 0; m < 6; m++) {
    dt[m] = clamp(freqs[m] / sr, 0, 0.49);
    ph[m] = rng.nextFloat();
  }

  const ampTau = isOpen ? durSec * 0.3 : durSec * 0.24;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let metal = 0;
    for (let m = 0; m < 6; m++) {
      let p = ph[m];
      const d = dt[m];
      let pShift = p - 0.5;
      if (pShift < 0) pShift += 1;
      metal += (p < 0.5 ? 1 : -1) + inlineBlep(p, d) - inlineBlep(pShift, d);
      p += d;
      if (p >= 1) p -= 1;
      ph[m] = p;
    }
    const raw = metal * (1 / 6) * 0.72 + (rng.nextFloat() * 2 - 1) * 0.28;
    // Mixed >= 8 dB under snare
    buf[i] = raw * exp(-t / ampTau) * gain * 0.22;
  }

  const hpHz = 6600 + 800 * vel01;
  applyButterworthInPlace(buf, 'hp', hpHz, sr);
  applyButterworthInPlace(buf, 'hp', hpHz, sr);
  applyButterworthInPlace(buf, 'lp', 10000, sr);
  applyAdaaTanhInPlace(buf, 1.05, 0.02);
  applyButterworthInPlace(buf, 'lp', 10000, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.012 * sr));
  return panMonoToStereo(buf, pan);
}

function renderHeartbeat(
  sr: number,
  gain: number,
  seed: number,
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? 0.65, 0.15, 2.0);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const clickBuf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x13572468) >>> 0);

  const clickLen = Math.min(n, Math.round(0.025 * sr));
  for (let i = 0; i < clickLen; i++) {
    clickBuf[i] = (rng.nextFloat() * 2 - 1) * exp(-(i / sr) / 0.004);
  }
  applyButterworthInPlace(clickBuf, 'lp', 400, sr);

  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 46 + 20 * exp(-t / 0.025);
    ph += (TAU * f) / sr;
    if (ph > TAU) ph -= TAU;
    const pulse = sin(ph) * exp(-t / 0.14);
    buf[i] = (pulse + clickBuf[i] * 0.22) * gain;
  }

  applyAdaaTanhInPlace(buf, 1.3, 0.04);
  applyButterworthInPlace(buf, 'lp', 2400, sr);
  applyCosineEdges(buf, Math.round(0.008 * sr), Math.round(0.02 * sr));
  return { l: buf, r: new Float64Array(buf) };
}

function renderClockTick(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? 0.12, 0.04, 0.5);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x24681357) >>> 0);

  const fTick = clamp(patch.toneHz ?? 1200, 600, 2200);
  const fWood = fTick * 0.48;
  const velScale = 0.45 + 0.55 * vel01;
  let ph1 = 0;
  let ph2 = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph1 += (TAU * fTick) / sr;
    ph2 += (TAU * fWood) / sr;
    if (ph1 > TAU) ph1 -= TAU;
    if (ph2 > TAU) ph2 -= TAU;
    const tone = 0.72 * sin(ph1) * exp(-t / 0.018) + 0.36 * sin(ph2) * exp(-t / 0.014);
    const tap = (rng.nextFloat() * 2 - 1) * 0.14 * exp(-t / 0.002);
    buf[i] = (tone + tap) * gain * velScale * 0.35;
  }

  applyAdaaTanhInPlace(buf, 1.05, 0.02);
  applyButterworthInPlace(buf, 'lp', 2200, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.015 * sr));
  return panMonoToStereo(buf, pan);
}

function renderFoleyLane(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  kind: 'brush_hit' | 'paper_air' | 'scrape',
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (kind === 'paper_air' ? 0.18 : 0.15), 0.05, 0.8);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0xa54ff53a) >>> 0);

  const bankKey =
    kind === 'brush_hit' ? 'audio.foley.brush_swatter'
    : kind === 'paper_air' ? 'audio.foley.paper_crumple'
    : 'audio.foley.pen_scratch';
  const shortKey =
    kind === 'brush_hit' ? 'brush_swatter'
    : kind === 'paper_air' ? 'paper_crumple'
    : 'pen_scratch';
  const exc =
    patch.exciter ??
    (patch.exciterBank ? patch.exciterBank[bankKey] ?? patch.exciterBank[shortKey] : undefined);

  const tau = kind === 'paper_air' ? 0.044 : kind === 'brush_hit' ? 0.036 : 0.028;
  const off = exc && exc.length > 0 ? findPeakOffset(exc, 0.12) : 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const raw =
      exc && off + i < exc.length
        ? exc[off + i]
        : (rng.nextFloat() * 2 - 1) * (kind === 'scrape' && rng.nextFloat() > 0.86 ? 1.8 : 0.7);
    buf[i] = raw * exp(-t / tau);
  }

  const hpfHz = clamp(patch.hpfHz ?? 2000, 1800, 3500);
  const lpfHz = clamp(patch.lpfHz ?? 7000, 4500, 8000);
  const shelfDb = clamp(patch.shelfDb ?? (kind === 'paper_air' ? 2.5 : 2.0), -6, 4.0);

  applyButterworthInPlace(buf, 'hp', hpfHz, sr);
  applyButterworthInPlace(buf, 'lp', lpfHz, sr);
  applyPeakingEqInPlace(buf, 3050, 0.85, -11.5, sr);
  applyPeakingEqInPlace(buf, 4050, 0.95, -11.0, sr);
  applyHighShelfInPlace(buf, 4800, shelfDb, sr);
  applyTransientShaper(buf, patch.transientAmount ?? 0.25, sr);

  // Calibrate RMS cleanly so real foley sits naturally without limiter spikes
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += buf[i] * buf[i];
  const rms = Math.sqrt(sumSq / n);
  const targetRms = kind === 'paper_air' ? 0.16 : 0.12;
  const scale = rms > 1e-9 ? (targetRms * gain * (0.65 + 0.35 * vel01)) / rms : 0;
  for (let i = 0; i < n; i++) {
    buf[i] *= scale;
  }

  applyAdaaTanhInPlace(buf, 1.1, 0.02);
  applyButterworthInPlace(buf, 'lp', lpfHz, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.016 * sr));
  return panMonoToStereo(buf, pan);
}

function renderTomOrRimOrClap(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  note: CompiledNote,
  kind: 'tom' | 'rim' | 'clap',
  patch: Readonly<AtelierKitV2Patch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (kind === 'tom' ? 0.32 : kind === 'clap' ? 0.22 : 0.1), 0.05, 1.2);
  const n = Math.max(64, Math.ceil(durSec * sr));
  const buf = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0xbb67ae85) >>> 0);

  if (kind === 'tom') {
    const midi = Math.round(note.midiCents / 100);
    const baseHz = clamp(patch.toneHz ?? (midi === 45 ? 128 : midi === 43 ? 102 : 82), 50, 240);
    let ph1 = 0;
    let ph2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = baseHz + baseHz * 0.65 * exp(-t / 0.022);
      ph1 += (TAU * f) / sr;
      ph2 += (TAU * f * 1.59) / sr;
      if (ph1 > TAU) ph1 -= TAU;
      if (ph2 > TAU) ph2 -= TAU;
      buf[i] = (sin(ph1) * exp(-t / (durSec * 0.32)) + 0.25 * sin(ph2) * exp(-t / (durSec * 0.16))) * gain;
    }
    applyAdaaTanhInPlace(buf, 1.2, 0.03);
    applyButterworthInPlace(buf, 'lp', 4500, sr);
    applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.02 * sr));
    return { l: buf, r: new Float64Array(buf) };
  }

  if (kind === 'rim') {
    let ph1 = 0;
    let ph2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TAU * 465) / sr;
      ph2 += (TAU * 1680) / sr;
      if (ph1 > TAU) ph1 -= TAU;
      if (ph2 > TAU) ph2 -= TAU;
      const body = sin(ph1) * exp(-t / 0.014) * 0.6 + sin(ph2) * exp(-t / 0.006) * 0.35;
      const click = (rng.nextFloat() * 2 - 1) * exp(-t / 0.002) * 0.25;
      buf[i] = (body + click) * gain * 0.8;
    }
    applyAdaaTanhInPlace(buf, 1.1, 0.02);
    applyButterworthInPlace(buf, 'lp', 5000, sr);
    applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.015 * sr));
    return panMonoToStereo(buf, pan);
  }

  // Clap
  const b1 = Math.round(0.011 * sr);
  const b2 = Math.round(0.022 * sr);
  const b3 = Math.round(0.034 * sr);
  for (let i = 0; i < n; i++) {
    let env = 0;
    if (i < b1) env = exp(-i / (0.0035 * sr));
    else if (i < b2) env = exp(-(i - b1) / (0.0035 * sr));
    else if (i < b3) env = exp(-(i - b2) / (0.0035 * sr));
    else env = exp(-(i - b3) / (0.04 * sr)) * 0.85;
    buf[i] = (rng.nextFloat() * 2 - 1) * env * gain;
  }
  applyButterworthInPlace(buf, 'hp', 950, sr);
  applyButterworthInPlace(buf, 'lp', 6500, sr);
  applyPeakingEqInPlace(buf, 3400, 0.8, -4.0, sr);
  applyAdaaTanhInPlace(buf, 1.15, 0.02);
  applyButterworthInPlace(buf, 'lp', 6500, sr);
  applyCosineEdges(buf, Math.round(0.002 * sr), Math.round(0.018 * sr));
  return panMonoToStereo(buf, pan);
}

function renderAtelierKitV2Note(
  note: CompiledNote,
  patch: Readonly<AtelierKitV2Patch>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const artScale =
    note.art === NOTE_ART_CODE.accent ? 1.22
    : note.art === NOTE_ART_CODE.ghost ? 0.42
    : 1.0;
  const gain = (patch.gain ?? 0.75) * vel01 * artScale;
  const pan = clamp(patch.pan ?? 0, -0.5, 0.5);
  const kind = resolveKind(note, patch);

  if (kind === 'kick' || kind === 'long sine sub') {
    const { l, r } = renderKick(sr, vel01, gain, note.seed, kind === 'long sine sub', patch);
    return { start: note.start, l, r };
  }
  if (kind === 'membrane' || kind === 'low_drum') {
    const { l, r } = renderMembrane(sr, vel01, gain, note.seed, patch);
    return { start: note.start, l, r };
  }
  if (kind === 'snare') {
    const { l, r } = renderSnare(sr, vel01, gain, pan, note.seed, patch);
    return { start: note.start, l, r };
  }
  if (kind === 'closed_hat' || kind === 'open_hat') {
    const { l, r } = renderHat(sr, vel01, gain, pan, note.seed, kind === 'open_hat', patch);
    return { start: note.start, l, r };
  }
  if (kind === 'heartbeat') {
    const { l, r } = renderHeartbeat(sr, gain, note.seed, patch);
    return { start: note.start, l, r };
  }
  if (kind === 'clock_tick') {
    const { l, r } = renderClockTick(sr, vel01, gain, pan, note.seed, patch);
    return { start: note.start, l, r };
  }
  if (kind === 'brush_hit' || kind === 'paper_air' || kind === 'scrape') {
    const { l, r } = renderFoleyLane(sr, vel01, gain, pan, note.seed, kind, patch);
    return { start: note.start, l, r };
  }
  const { l, r } = renderTomOrRimOrClap(sr, vel01, gain, pan, note.seed, note, kind, patch);
  return { start: note.start, l, r };
}

function renderAtelierKitV2Track(
  notes: readonly CompiledNote[],
  patch: Readonly<AtelierKitV2Patch>,
  ctx: NoteCtx,
): Voice {
  if (notes.length === 0) {
    return { start: 0, l: new Float64Array(1), r: new Float64Array(1) };
  }
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const sorted = [...notes].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const trackStart = sorted[0].start;
  const rendered: { voice: Voice; kind: AtelierKitV2Kind }[] = [];
  let maxEnd = trackStart + 1;

  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const kind = resolveKind(n, patch);
    const v = renderAtelierKitV2Note(n, patch, ctx);
    rendered.push({ voice: v, kind });
    const vEnd = v.start + v.l.length;
    if (vEnd > maxEnd) maxEnd = vEnd;
  }

  // Smooth >= 4 ms raised-cosine hi-hat choke when closed_hat follows open_hat
  const chokeFade = Math.max(2, Math.round(0.004 * sr));
  for (let i = 0; i < rendered.length; i++) {
    if (rendered[i].kind !== 'open_hat') continue;
    const openV = rendered[i].voice;
    for (let j = i + 1; j < rendered.length; j++) {
      if (rendered[j].kind !== 'closed_hat') continue;
      const rel = rendered[j].voice.start - openV.start;
      if (rel >= 0 && rel < openV.l.length) {
        const endFade = Math.min(openV.l.length, rel + chokeFade);
        const span = Math.max(1, endFade - rel - 1);
        for (let k = rel; k < endFade; k++) {
          const u = (endFade - 1 - k) / span;
          const g = 0.5 * (1 - cos(PI * u));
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

  const totalLen = Math.max(1, maxEnd - trackStart);
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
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

export const atelierKitV2Instrument: Instrument<AtelierKitV2Patch> = {
  kind: 'atelier_kit_v2',
  version: 1,
  renderNote: renderAtelierKitV2Note,
  renderTrack: renderAtelierKitV2Track,
};
