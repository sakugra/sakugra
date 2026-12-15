import { TAU } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { BREAKCORE_DROP_HZ, breakcorePadWow, synthesizeStarterBreakcoreStereo } from '../src/index.ts';

/** Instantaneous frequency d(phase)/dt * sr / TAU of `phase += TAU * f(t) / sr` over `sec` seconds. */
function integratedInstHz(f: (t: number) => number, sec: number, sr = 48000): number[] {
  const out: number[] = [];
  let p = 0;
  for (let i = 0; i < Math.round(sec * sr); i++) {
    const next = p + (TAU * f(i / sr)) / sr;
    out.push(((next - p) * sr) / TAU);
    p = next;
  }
  return out;
}

/** What the old `sin(TAU * f(t) * t)` actually played: d/dt(f(t) * t) = f(t) + t * f'(t). */
function buggyInstHz(f: (t: number) => number, sec: number, sr = 48000): number[] {
  const out: number[] = [];
  for (let i = 1; i < Math.round(sec * sr); i++) {
    const t0 = (i - 1) / sr, t1 = i / sr;
    out.push((f(t1) * t1 - f(t0) * t0) * sr);
  }
  return out;
}

/** Hann-windowed DTFT peak frequency of `x[t0, t0 + win)` within `[lo, hi]` Hz at 0.02 Hz resolution. */
function peakHz(x: Float32Array, sr: number, t0: number, win: number, lo: number, hi: number): number {
  const i0 = Math.round(t0 * sr), n = Math.round(win * sr);
  let best = 0, bestF = 0;
  for (let f = lo; f <= hi; f += 0.02) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      const a = (2 * Math.PI * f * i) / sr;
      re += x[i0 + i] * w * Math.cos(a);
      im -= x[i0 + i] * w * Math.sin(a);
    }
    if (re * re + im * im > best) {
      best = re * re + im * im;
      bestF = f;
    }
  }
  return bestF;
}

describe('breakcore phase-integrated oscillators (no sin(TAU * f(t) * t) chirps)', () => {
  const drops: [string, (t: number) => number, number, number][] = [
    ['kick', BREAKCORE_DROP_HZ.kick, 0.14, 46],
    ['snare', (t) => BREAKCORE_DROP_HZ.snare(t, 230), 0.09, 0],
    ['snare roll (highest pitch)', (t) => BREAKCORE_DROP_HZ.snare(t, 230 * 1.3), 0.09, 0],
    ['impact boom', BREAKCORE_DROP_HZ.boom, 0.85, 38],
  ];

  it.each(drops)('%s: instantaneous frequency stays positive and falls monotonically to its floor', (_, f, sec, floor) => {
    const hz = integratedInstHz(f, sec);
    expect(Math.min(...hz)).toBeGreaterThan(Math.max(0, floor));
    for (let i = 1; i < hz.length; i++) expect(hz[i]).toBeLessThanOrEqual(hz[i - 1]);
  });

  it('documents the old bug: the 230 -> 78 Hz snare went through 0 Hz (laser "pew")', () => {
    expect(Math.min(...buggyInstHz((t) => BREAKCORE_DROP_HZ.snare(t, 230), 0.09))).toBeLessThan(-5);
  });

  it('pad wow is +-4.3 cents and never accumulates', () => {
    for (let t = 0; t <= 30; t += 0.01) expect(Math.abs(1200 * Math.log2(breakcorePadWow(t)))).toBeLessThanOrEqual(4.4);
  });

  it('a rendered pad partial stays within +-10 cents after 10 s of sustain (old code drifted to +-240 cents)', () => {
    const sr = 8000;
    // The last chord starts at 10.2 s, so 20.2 s is 10 s into its sustain; 138.59 Hz is its lowest partial.
    const { mono } = synthesizeStarterBreakcoreStereo(21, sr);
    for (const t of [15.0, 17.0, 19.6, 20.0, 20.3]) {
      const cents = 1200 * Math.log2(peakHz(mono, sr, t, 0.4, 110, 170) / 138.59);
      expect(Math.abs(cents), `t=${t}s`).toBeLessThanOrEqual(10);
    }
  });
});
