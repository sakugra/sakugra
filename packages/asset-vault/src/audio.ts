/**
 * Deterministic DSP renders for the two seed audio assets in `vault/audio/`. Phase accumulators
 * only, integer-hash noise, detMath transcendentals: identical bits on every machine.
 */
import { TAU, exp, hash01, sin } from './p1/det.ts';

/** S2 layer 4: strictly mono sub drop, instantaneous frequency `30 + 55 e^(-t/tau)` Hz (85 -> ~30). */
export function renderSubDrop(seconds = 0.34, sr = 48000): Float32Array {
  const n = Math.round(seconds * sr);
  const fadeN = Math.round(0.05 * sr); // 50 ms: longer than one 30 Hz cycle, so the tail ends without a click
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 30 + 55 * exp(-t / 0.07);
    const env = Math.min(1, t / 0.004) * exp(-t / 0.12) * (i > n - fadeN ? (n - i) / fadeN : 1);
    out[i] = 0.89 * env * sin(ph);
    ph += (TAU * f) / sr;
    if (ph > TAU) ph -= TAU;
  }
  return out;
}

/**
 * Decorrelated stereo stone-chamber IR with frequency-dependent decay: noise is split by one-pole
 * crossovers at 500 Hz / 4 kHz and each band decays to -60 dB in its own RT60, plus a few hashed
 * early reflections. Peak-normalised to -1 dBFS.
 */
export function renderStoneChamberIr(seconds = 0.17, sr = 48000, rt60 = { low: 0.3, mid: 0.2, high: 0.1 }): { l: Float32Array; r: Float32Array } {
  const n = Math.round(seconds * sr);
  const chans = [new Float32Array(n), new Float32Array(n)];
  const aLo = 1 - exp((-TAU * 500) / sr), aHi = 1 - exp((-TAU * 4000) / sr);
  const k = (rt: number): number => exp(-6.907755 / (rt * sr)); // -60 dB after rt seconds
  const dLo = k(rt60.low), dMid = k(rt60.mid), dHi = k(rt60.high);
  let peak = 0;
  chans.forEach((out, ch) => {
    let lo = 0, lp4 = 0, gLo = 1, gMid = 1, gHi = 1;
    for (let i = 0; i < n; i++) {
      const x = hash01(i, ch + 11, 4099) * 2 - 1;
      lo += (x - lo) * aLo;
      lp4 += (x - lp4) * aHi;
      const hi = x - lp4, mid = lp4 - lo;
      const fade = i > n - 960 ? (n - i) / 960 : 1;
      out[i] = (lo * gLo * 1.4 + mid * gMid + hi * gHi * 0.8) * fade * Math.min(1, i / 48);
      gLo *= dLo;
      gMid *= dMid;
      gHi *= dHi;
    }
    // Early reflections: 6 hashed taps in 7..41 ms, different per channel (width).
    for (let e = 0; e < 6; e++) {
      const at = Math.round((0.007 + 0.034 * hash01(e, ch + 1, 733)) * sr);
      out[at] += (hash01(e, ch + 3, 733) < 0.5 ? -1 : 1) * (0.9 - e * 0.1);
    }
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  });
  const g = 0.891 / peak;
  for (const c of chans) for (let i = 0; i < n; i++) c[i] *= g;
  return { l: chans[0], r: chans[1] };
}
