/**
 * Wave 1B Buzz-to-Beat mechanical DSP. Phase accumulators + integer-hash noise only (detMath
 * transcendentals), no saturation: peaks are set by one final linear gain to <= -1 dBTP (0.88).
 * The same pawl grain is a ~256 Hz buzz when fused at speed and a crisp ratchet hit when slowed.
 */
import { TAU, clamp01, cos, exp, hash01, sin } from './p1/det.ts';
import type { MechanismImpulseEvent } from './p6/mechanismBeatTypes.ts';
import type { TourbillonPhaseEvent } from './p6/tourbillonTypes.ts';

const PEAK = 0.88;

/** Signed hashed noise in [-1, 1). */
const noise = (i: number, seed: number): number => hash01(i, 0, seed) * 2 - 1;
const lpA = (fc: number, sr: number): number => exp((-TAU * fc) / sr);

/** Stateful high-pass noise stream: x - lowpass(x) at `fc`, optional low-pass at `hi`. */
interface HpState { readonly aL: number; readonly aH: number; readonly seed: number; l: number; h: number }

function hpNoise(fc: number, hi: number, sr: number, seed: number): HpState {
  return { aL: lpA(fc, sr), aH: lpA(hi, sr), seed, l: 0, h: 0 };
}

/** Advance one sample of an `hpNoise` stream (closure-free; identical arithmetic). */
function hpNext(s: HpState, i: number): number {
  const x = noise(i, s.seed);
  s.l = (1 - s.aL) * x + s.aL * s.l;
  s.h = (1 - s.aH) * x + s.aH * s.h;
  return (s.h - s.l) * 1.8;
}

/** Crisp spring-loaded steel pawl snap + damped aluminium hub body ping (1.15 kHz) + air sparkle. */
export function renderFreehubPawlSnap(seconds = 0.12, sr = 48000): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const click = hpNoise(4000, 11000, sr, 0xf4eb);
  const air = hpNoise(9000, 16000, sr, 0xa17d);
  const outN = Math.round(0.015 * sr);
  let phB = 0, phS = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const att = 1 - exp(-t / 0.00006);
    const steel = hpNext(click, i) * exp(-t / 0.0014) * att; // < 12 ms
    const ping = sin(phS) * exp(-t / 0.0016) * att * 0.25; // hardened steel edge
    const body = sin(phB) * exp(-t / 0.022) * (1 - exp(-t / 0.0004)) * 0.2; // aluminium shell
    const spark = hpNext(air, i) * exp(-t / 0.003) * att * 0.25;
    const fade = i >= n - outN ? 0.5 - 0.5 * cos((TAU / 2) * (n - 1 - i) / outN) : 1;
    out[i] = (steel + ping + body + spark) * fade;
    phB += (TAU * 1150) / sr;
    phS += (TAU * 6800) / sr;
  }
  return finish(out);
}

function finish(x: Float32Array): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m += x[i];
  m /= x.length;
  let pk = 0;
  for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i] - m));
  const g = pk > 0 ? PEAK / pk : 0;
  for (let i = 0; i < x.length; i++) x[i] = (x[i] - m) * g;
  return x;
}

/** Add `v` to both channels (mono) or `l`/`r` separately at sample `at`. */
interface Bus { readonly l: Float64Array; readonly r: Float64Array }

function addRatchet(bus: Bus, ev: MechanismImpulseEvent, sr: number): void {
  const w = clamp01((40 - ev.rateHz) / 24); // 0 at >=40 Hz (buzz grain) .. 1 at <=16 Hz (open ring)
  const len = Math.round(sr * (0.003 + 0.045 * w));
  const acc = 0.55 + 0.45 * clamp01(ev.accent01);
  const seed = 0x9e37 + (ev.impulseIndex | 0) * 7;
  const hp = hpNoise(2500, 11000, sr, seed);
  const sideL = hpNoise(2000, 14000, sr, seed + 1);
  const sideR = hpNoise(2000, 14000, sr, seed + 2);
  const fRing = 2800 + 1200 * w;
  let ph1 = 0, ph2 = 0, phB = 0;
  const tauClick = 0.0004 + 0.0012 * w, tauRing = 0.0007 + 0.014 * w, tauSide = 0.0008 + 0.02 * w;
  for (let j = 0; j < len; j++) {
    const i = ev.sampleIndex + j;
    if (i < 0 || i >= bus.l.length) { ph1 += (TAU * fRing) / sr; ph2 += (TAU * fRing * 1.93) / sr; phB += (TAU * 110) / sr; continue; }
    const t = j / sr;
    const att = 1 - exp(-t / 0.00005);
    const fade = j > len - 24 ? (len - j) / 24 : 1;
    const mono = (hpNext(hp, j) * exp(-t / tauClick) * 0.9 + (sin(ph1) * 0.5 + sin(ph2) * 0.25) * exp(-t / tauRing) * (0.5 + 0.5 * w)
      + sin(phB) * exp(-t / 0.01) * 0.35 * w) * att * fade * acc; // low end (110 Hz) is identical in L and R
    const side = 0.5 * w * exp(-t / tauSide) * att * fade * acc; // > 2 kHz only
    bus.l[i] += mono + side * hpNext(sideL, j);
    bus.r[i] += mono + side * hpNext(sideR, j);
    ph1 += (TAU * fRing) / sr; ph2 += (TAU * fRing * 1.93) / sr; phB += (TAU * 110) / sr;
  }
}

/** Heavy 3-pawl steel engagement slam: mono 65 Hz thud + 3-layer lock clack + aluminium ring. */
function addTorqueLock(bus: Bus, ev: MechanismImpulseEvent, sr: number): void {
  const len = Math.round(sr * 0.3);
  const seed = 0x7c01 + (ev.impulseIndex | 0) * 11;
  const clacks = [{ t: 0, f: 1900, g: 1 }, { t: 0.007, f: 3100, g: 0.85 }, { t: 0.015, f: 4300, g: 0.7 }];
  const hp = hpNoise(1500, 9000, sr, seed);
  const g = 1.6 * (0.7 + 0.3 * clamp01(ev.accent01));
  // One phase accumulator per clack voice; each starts at 0 on its own onset and advances every sample after it.
  const phases = clacks.map(() => 0);
  for (let j = 0; j < len; j++) {
    const i = ev.sampleIndex + j;
    const inRange = i >= 0 && i < bus.l.length;
    const t = j / sr;
    const att = 1 - exp(-t / 0.0003);
    let s = sin(TAU * 65 * t) * exp(-t / 0.06) * att * 0.9;
    s += sin(TAU * 1150 * t) * exp(-t / 0.05) * att * 0.18; // aluminium ring
    const nz = hpNext(hp, j);
    for (let v = 0; v < clacks.length; v++) {
      const c = clacks[v];
      const d = t - c.t;
      if (d < 0) continue;
      const a = 1 - exp(-d / 0.00008);
      s += c.g * a * exp(-d / 0.003) * (0.45 * nz + 0.35 * sin(phases[v]));
      phases[v] += (TAU * c.f) / sr;
    }
    if (!inRange) continue;
    const fade = j > len - 48 ? (len - j) / 48 : 1;
    s *= g * fade * 0.5;
    bus.l[i] += s;
    bus.r[i] += s;
  }
}

/**
 * Render every impulse at its exact sample index. Fast events are short grains that overlap into
 * the continuous freehub buzz; slow events open into a metallic ring with stereo air. Samples inside
 * `vacuumRanges` ([start, end) sample indices) are exactly zero; a 4 ms cosine ramp fades the
 * signal out before each range, and it releases instantly at the end so the first hit stays crisp.
 */
export function renderPitchToBeatImpulseTrain(
  events: readonly MechanismImpulseEvent[],
  totalSamples: number,
  opts: { sr?: number; vacuumRanges?: readonly (readonly [number, number])[] } = {},
): { l: Float64Array; r: Float64Array } {
  const sr = opts.sr ?? 48000;
  const n = Math.max(0, totalSamples | 0);
  const bus: Bus = { l: new Float64Array(n), r: new Float64Array(n) };
  for (const ev of events) {
    if (ev.kind === 'torque_lock') addTorqueLock(bus, ev, sr);
    else addRatchet(bus, ev, sr);
  }
  const rampN = Math.max(1, Math.round(0.004 * sr));
  for (const [a0, b0] of opts.vacuumRanges ?? []) {
    const a = Math.max(0, Math.min(n, a0 | 0)), b = Math.max(0, Math.min(n, b0 | 0));
    for (let i = Math.max(0, a - rampN); i < a; i++) {
      const g = 0.5 + 0.5 * cos((TAU / 2) * (i - (a - rampN) + 1) / rampN);
      bus.l[i] *= g; bus.r[i] *= g;
    }
    for (let i = a; i < b; i++) { bus.l[i] = 0; bus.r[i] = 0; }
  }
  let pk = 0;
  for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(bus.l[i]), Math.abs(bus.r[i]));
  if (pk > 0) {
    const g = PEAK / pk;
    for (let i = 0; i < n; i++) { bus.l[i] *= g; bus.r[i] *= g; }
  }
  return bus;
}

/**
 * Authentic 3-phase Swiss Lever escapement tick (0.14 s mono, <= -1 dBTP):
 * 0 ms: sub-2 ms steel unlock click (4.2..9.5 kHz)
 * 7 ms: synthetic ruby impulse ping (6.8 kHz + 11.4 kHz crystalline shimmer)
 * 15 ms: dry banking-pin drop & brass case body (1.8 kHz + 420 Hz)
 */
export function renderEscapementTripleTick(
  seconds = 0.14,
  sr = 48000,
  bell: 'low' | 'none' | 'legacy' = 'legacy',
): Float32Array {
  // legacy = 1 (bit-exact); low = 6.8 kHz -12 dB, 11.4 kHz removed; none = no tonal rings at all
  const g68 = bell === 'none' ? 0 : bell === 'low' ? 0.251188643150958 : 1;
  const g114 = bell === 'legacy' ? 1 : 0;
  const gTone = bell === 'none' ? 0 : 1;
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const click = hpNoise(4200, 10500, sr, 0x1800);
  const air = hpNoise(9500, 16500, sr, 0x2400);
  const outN = Math.round(0.014 * sr);
  let phR1 = 0, phR2 = 0, phDrop = 0, phCase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const nz = hpNext(click, i);
    const sp = hpNext(air, i);
    // 1. Unlock click at t = 0
    const attU = 1 - exp(-t / 0.00005);
    const unlock = nz * exp(-t / 0.0011) * attU * 0.85;
    // 2. Ruby impulse ping at t = 0.007 s
    let impulse = 0;
    const tI = t - 0.007;
    if (tI >= 0) {
      const attI = 1 - exp(-tI / 0.00004);
      impulse = ((sin(phR1) * 0.55 * g68 + sin(phR2) * 0.35 * g114) * exp(-tI / 0.0042)
        + sp * exp(-tI / 0.0028) * 0.45) * attI;
      phR1 += (TAU * 6800) / sr;
      phR2 += (TAU * 11400) / sr;
    }
    // 3. Banking-pin drop & brass plate resonance at t = 0.015 s
    let drop = 0;
    const tD = t - 0.015;
    if (tD >= 0) {
      const attD = 1 - exp(-tD / 0.00008);
      drop = (nz * exp(-tD / 0.0015) * 0.5 + sin(phDrop) * exp(-tD / 0.0075) * 0.42 * gTone
        + sin(phCase) * exp(-tD / 0.022) * 0.24 * gTone) * attD;
      phDrop += (TAU * 1820) / sr;
      phCase += (TAU * 420) / sr;
    }
    const fade = i >= n - outN ? 0.5 - 0.5 * cos((TAU / 2) * (n - 1 - i) / outN) : 1;
    out[i] = (unlock + impulse + drop) * fade;
  }
  return finish(out);
}

/**
 * Precision watchmaker crown mainspring winding ratchet (0.22 s mono, <= -1 dBTP):
 * 6 tight rising-pitch brass ratchet clicks simulating manual winding tension.
 */
export function renderMainspringWindRatchet(seconds = 0.22, sr = 48000): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const click = hpNoise(3200, 11500, sr, 0x3b12);
  const outN = Math.round(0.016 * sr);
  const pulses = [0.004, 0.036, 0.068, 0.098, 0.128, 0.158];
  const ph = new Float64Array(pulses.length);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const nz = hpNext(click, i);
    let s = 0;
    for (let k = 0; k < pulses.length; k++) {
      const dt = t - pulses[k];
      if (dt < 0) continue;
      const att = 1 - exp(-dt / 0.00005);
      const gain = 0.62 + 0.075 * k;
      const freq = 3400 + 340 * k;
      s += gain * att * (nz * exp(-dt / 0.0014) * 0.65 + sin(ph[k]) * exp(-dt / 0.0048) * 0.5);
      ph[k] += (TAU * freq) / sr;
    }
    const fade = i >= n - outN ? 0.5 - 0.5 * cos((TAU / 2) * (n - 1 - i) / outN) : 1;
    out[i] = s * fade;
  }
  return finish(out);
}

/** Render one ultra-dry, precision Swiss Lever micro-tick (strict zero-cowbell: crisp air-click, zero mid-band clang). */
function addTourbillonPhaseVoice(bus: Bus, ev: TourbillonPhaseEvent, sr: number): void {
  const slow = clamp01((1 - ev.speedScale) / 0.85); // 0 at real speed -> 1 in 1/12x slow-mo loupe
  const seed = 0x51a0 + (ev.beatIndex | 0) * 13 + (ev.phase === 'unlock' ? 1 : ev.phase === 'impulse' ? 2 : 3);
  const hp = hpNoise(4800, 13500, sr, seed);
  const airL = hpNoise(8500, 17000, sr, seed + 17);
  const airR = hpNoise(8500, 17000, sr, seed + 31);
  const pan = ev.activePallet === 'entry' ? -0.45 : 0.45;
  const gL = 1 - pan * (0.5 + 0.5 * slow);
  const gR = 1 + pan * (0.5 + 0.5 * slow);
  const acc = 0.58 + 0.42 * clamp01(ev.accent01);

  if (ev.phase === 'master_lock') {
    // Master Impulse Lock at climax: razor-sharp dry transient snap + wide crystalline air breath (no bell clang).
    const len = Math.round(sr * 0.12);
    for (let j = 0; j < len; j++) {
      const i = ev.sampleIndex + j;
      if (i < 0 || i >= bus.l.length) continue;
      const t = j / sr;
      const att = 1 - exp(-t / 0.00004);
      const fade = j > len - 48 ? (len - j) / 48 : 1;
      const snap = hpNext(hp, j) * exp(-t / 0.0016) * att * fade * 0.72;
      const sp = 0.78 * exp(-t / 0.022) * att * fade;
      bus.l[i] += snap + sp * hpNext(airL, j);
      bus.r[i] += snap - sp * hpNext(airR, j);
    }
    return;
  }

  // Ultra-tight dry mechanical micro-click (1.0..2.8 ms): audible during Act I & Act III slow-mo, never clanging!
  const len = Math.round(sr * (0.006 + 0.016 * slow));
  const tauClick = ev.phase === 'unlock' ? 0.00065 + 0.0006 * slow
    : ev.phase === 'impulse' ? 0.0010 + 0.0014 * slow
      : 0.0008 + 0.0010 * slow;
  const phaseGain = ev.phase === 'impulse' ? 1.0 : ev.phase === 'unlock' ? 0.62 : 0.72;
  for (let j = 0; j < len; j++) {
    const i = ev.sampleIndex + j;
    if (i < 0 || i >= bus.l.length) continue;
    const t = j / sr;
    const att = 1 - exp(-t / 0.00003);
    const fade = j > len - 16 ? (len - j) / 16 : 1;
    const dry = hpNext(hp, j) * exp(-t / tauClick) * att * fade * acc * phaseGain;
    const airEnv = (ev.phase === 'impulse' ? 0.34 : 0.14) * (0.25 + 0.75 * slow) * exp(-t / (0.002 + 0.006 * slow)) * att * fade * acc;
    bus.l[i] += dry * gL + airEnv * hpNext(airL, j);
    bus.r[i] += dry * gR + airEnv * hpNext(airR, j);
  }
}

/**
 * Render the complete Calibre I 3-phase Swiss Lever escapement train + optional Act IV winding ratchet
 * on the 24.0 s stereo bus, enforcing exact digital silence inside `vacuumRanges`.
 */
export function renderTourbillonEscapementTrain(
  events: readonly TourbillonPhaseEvent[],
  totalSamples: number,
  opts: {
    sr?: number;
    vacuumRanges?: readonly (readonly [number, number])[];
    windRiserRange?: readonly [number, number];
    /** Tonal ring in the wind-riser clicks: "legacy" (default, bit-exact), "low" (-12 dB), "none" (hashed-noise clicks only). */
    bell?: 'low' | 'none' | 'legacy';
  } = {},
): { l: Float64Array; r: Float64Array } {
  const sr = opts.sr ?? 48000;
  const ringG = opts.bell === 'none' ? 0 : opts.bell === 'low' ? 0.251188643150958 : 1;
  const n = Math.max(0, totalSamples | 0);
  const bus: Bus = { l: new Float64Array(n), r: new Float64Array(n) };
  for (const ev of events) addTourbillonPhaseVoice(bus, ev, sr);

  if (opts.windRiserRange) {
    const [w0, w1] = opts.windRiserRange;
    const span = Math.max(1, w1 - w0);
    const windNoise = hpNoise(3400, 12000, sr, 0x77b1);
    // Rising-cadence precision crown ratchet clicks across the 1.2 s riser.
    const clicks = 18;
    for (let k = 0; k < clicks; k++) {
      const u = k / (clicks - 1);
      const start = Math.round(w0 + span * (u * 0.72 + u * u * 0.25));
      const clickLen = Math.round(sr * 0.018);
      const freq = 3200 + 2800 * u;
      let ph = 0;
      const gain = (0.18 + 0.52 * u * u);
      for (let j = 0; j < clickLen; j++) {
        const i = start + j;
        if (i < 0 || i >= n || i >= w1) break;
        const t = j / sr;
        const att = 1 - exp(-t / 0.00005);
        const s = gain * att * (hpNext(windNoise, k * 1024 + j) * exp(-t / 0.0012) * 0.92 + sin(ph) * exp(-t / 0.0015) * 0.08 * ringG);
        const stereo = (k % 2 === 0 ? 0.12 : -0.12);
        bus.l[i] += s * (1 - stereo);
        bus.r[i] += s * (1 + stereo);
        ph += (TAU * freq) / sr;
      }
    }
  }

  const rampN = Math.max(1, Math.round(0.004 * sr));
  for (const [a0, b0] of opts.vacuumRanges ?? []) {
    const a = Math.max(0, Math.min(n, a0 | 0));
    const b = Math.max(0, Math.min(n, b0 | 0));
    for (let i = Math.max(0, a - rampN); i < a; i++) {
      const g = 0.5 + 0.5 * cos((TAU / 2) * (i - (a - rampN) + 1) / rampN);
      bus.l[i] *= g;
      bus.r[i] *= g;
    }
    for (let i = a; i < b; i++) {
      bus.l[i] = 0;
      bus.r[i] = 0;
    }
  }

  let pk = 0;
  for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(bus.l[i]), Math.abs(bus.r[i]));
  if (pk > 0) {
    const g = PEAK / pk;
    for (let i = 0; i < n; i++) { bus.l[i] *= g; bus.r[i] *= g; }
  }
  return bus;
}
