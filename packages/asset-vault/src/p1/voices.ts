/**
 * Phase-accumulated instrument voices, promoted from P1 (`score_audio.ts`): felt piano, inharmonic
 * glass bell, heartbeat sub pulse and glass-organ pad. Every oscillator, vibrato and tremolo runs on
 * an integrated phase accumulator (`phase += TAU * f / sr`), so pitch glides are continuous and the
 * instantaneous frequency is exactly `f(t)` (S4: never multiply a time-varying f by t inside sin).
 * Deterministic: detMath transcendentals + integer-hash noise, no clock, same bits every run.
 */
import { TAU, cos, exp, hash01, pow, sin } from './det.ts';

export const VOICE_SR = 48000;

export interface StereoBus {
  l: Float32Array;
  r: Float32Array;
  sr: number;
}

export const stereoBus = (seconds: number, sr = VOICE_SR): StereoBus => ({ l: new Float32Array(Math.round(seconds * sr)), r: new Float32Array(Math.round(seconds * sr)), sr });

/** Equal-tempered pitch, A4 = 440 Hz. */
export const midiHz = (midi: number, cents = 0): number => 440 * pow(2, (midi - 69 + cents / 100) / 12);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (a: number, b: number, x: number): number => clamp01((x - a) / (b - a));
const sm = (t: number): number => t * t * (3 - 2 * t);
const asr = (t: number, t0: number, t1: number, a: number, r: number): number => (t < t0 || t > t1 ? 0 : sm(ramp(t0, t0 + a, t)) * sm(ramp(t1, t1 - r, t)));

/** Sine LFO on its own phase accumulator: `lfo.step()` returns sin(phase) then advances. */
function lfo(hz: number, sr: number, phase0 = 0): { step: () => number } {
  let ph = phase0 % TAU;
  const inc = (TAU * hz) / sr;
  return {
    step: () => {
      const v = sin(ph);
      ph += inc;
      if (ph > TAU) ph -= TAU;
      return v;
    },
  };
}

export interface ToneOpts {
  t0: number;
  dur: number;
  /** Fundamental (Hz) and amplitude at absolute time t (s). */
  f: (t: number) => number;
  amp: (t: number) => number;
  partials?: number;
  /** Amplitude ratio between successive partials (brightness), constant or per time. */
  q?: number | ((t: number) => number);
  /** Stiff-string inharmonicity and extra decay per partial index (1/s). */
  inharm?: number;
  decay?: number;
  pan?: number;
  /** Left / right copies detuned by +- this many cents (width). */
  spread?: number;
  /** Vibrato: fractional pitch depth at `hz`, on its own accumulator. */
  vibrato?: { hz: number; depth: number; phase?: number };
  /** Tremolo: amplitude depth at `hz`, on its own accumulator. */
  tremolo?: { hz: number; depth: number; phase?: number };
}

/** Additive voice into a stereo bus; every partial carries its own L/R phase accumulator. */
export function tone(b: StereoBus, o: ToneOpts): void {
  const SR = b.sr, N = b.l.length;
  const i0 = Math.max(0, Math.round(o.t0 * SR)), i1 = Math.min(N, Math.round((o.t0 + o.dur) * SR));
  const P = o.partials ?? 1;
  const ph = new Float64Array(P * 2);
  const run = new Float64Array(P).fill(1);
  const mul = Float64Array.from({ length: P }, (_, n) => exp((-(o.decay ?? 0) * n) / SR));
  const det = pow(2, (o.spread ?? 0) / 1200);
  const a = (((o.pan ?? 0) + 1) * TAU) / 8;
  const gl = cos(a), gr = sin(a);
  const inh = o.inharm ?? 0;
  const vib = o.vibrato ? lfo(o.vibrato.hz, SR, o.vibrato.phase) : null;
  const trem = o.tremolo ? lfo(o.tremolo.hz, SR, o.tremolo.phase) : null;
  for (let i = i0; i < i1; i++) {
    const t = i / SR;
    const f = o.f(t) * (vib ? 1 + o.vibrato!.depth * vib.step() : 1);
    const amp = o.amp(t) * (trem ? 1 + o.tremolo!.depth * trem.step() : 1);
    const q = typeof o.q === 'function' ? o.q(t) : o.q ?? 0.5;
    let sL = 0, sR = 0, g = 1;
    for (let n = 0; n < P; n++) {
      const k = n + 1;
      const fn = f * k * (1 + inh * k * k);
      if (fn > 15000) break;
      let p = ph[2 * n] + (TAU * fn * det) / SR;
      if (p > TAU) p -= TAU;
      ph[2 * n] = p;
      let pr = ph[2 * n + 1] + (TAU * fn) / det / SR;
      if (pr > TAU) pr -= TAU;
      ph[2 * n + 1] = pr;
      const gn = g * run[n];
      sL += gn * sin(p);
      sR += gn * sin(pr);
      g *= q;
      run[n] *= mul[n];
    }
    if (amp === 0) continue;
    b.l[i] += amp * sL * gl;
    b.r[i] += amp * sR * gr;
  }
}

/** Felt piano: soft attack, stiff-string partials, upper partials die first. */
export function feltPiano(b: StereoBus, t0: number, midi: number, gain: number, o: { cents?: number; dur?: number; pan?: number; damp?: number } = {}): void {
  const f = midiHz(midi, o.cents ?? 0);
  const damp = o.damp ?? 1.1;
  tone(b, { t0, dur: o.dur ?? 3.2, f: () => f, amp: (t) => gain * sm(ramp(t0, t0 + 0.012, t)) * exp(-(t - t0) * damp), partials: 8, q: 0.52, inharm: 0.00035, decay: 2.2, pan: o.pan ?? 0, spread: 2.5 });
}

/** Glass-organ pad tone: few partials, slow bloom, chorus width, slow vibrato drift. */
export function glassPad(b: StereoBus, t0: number, t1: number, midi: number, gain: number, pan = 0): void {
  const f = midiHz(midi);
  tone(b, { t0, dur: t1 - t0, f: () => f, amp: (t) => gain * asr(t, t0, t1, 1.3, 0.7), partials: 5, q: 0.34, pan, spread: 5, vibrato: { hz: 0.21, depth: 0.0009, phase: midi } });
}

/** Mirror resonance: an inharmonic glass bell (1, 2.76, 5.40, 8.93) with a long tremolo shimmer. */
export function glassBell(b: StereoBus, t0: number, midi: number, gain: number, pan = 0): void {
  const f = midiHz(midi);
  [[1, 1, 1.0], [2.76, 0.55, 1.6], [5.4, 0.32, 2.6], [8.93, 0.18, 3.8]].forEach(([r, g, d], k) => {
    tone(b, { t0, dur: 3.2, f: () => f * r, amp: (t) => gain * g * sm(ramp(t0, t0 + 0.004, t)) * exp(-(t - t0) * d), tremolo: { hz: 3.1 + k, depth: 0.25 }, pan: pan * (k % 2 ? -1 : 1), spread: 6 });
  });
}

/** Heartbeat sub pulse: lub (58 -> 40 Hz, phase-integrated drop) then a softer dub, with a felt click. */
export function heartbeat(b: StereoBus, t0: number, gain: number): void {
  const SR = b.sr, N = b.l.length;
  for (const [dt, g] of [[0, 1], [0.17, 0.62]] as const) {
    const s = t0 + dt;
    tone(b, { t0: s, dur: 0.32, f: (t) => 40 + 18 * exp(-(t - s) * 22), amp: (t) => gain * g * sm(ramp(s, s + 0.006, t)) * exp(-(t - s) * 13), partials: 3, q: 0.28 });
    const i0 = Math.round(s * SR);
    let lp = 0;
    for (let i = 0; i < 0.05 * SR && i0 + i < N; i++) {
      lp += (hash01(i0 + i, 7, 991) - 0.5 - lp) * 0.08;
      const v = lp * gain * g * 0.9 * exp(-i / (0.008 * SR));
      b.l[i0 + i] += v;
      b.r[i0 + i] += v;
    }
  }
}
