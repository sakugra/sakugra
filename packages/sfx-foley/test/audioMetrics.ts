/** Test-only acoustic meters (plain Math is fine here: none of this ships in the browser graph). */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0;

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < len / 2; j++) {
        const wr = Math.cos(ang * j), wi = Math.sin(ang * j);
        const a = i + j, b = a + len / 2;
        const vr = re[b] * wr - im[b] * wi, vi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - vr; im[b] = im[a] - vi;
        re[a] += vr; im[a] += vi;
      }
    }
  }
}

/** Welch power spectrum (Hann, 4096-point, 50 % overlap): power per bin, bin width `sr / 4096`. */
export function powerSpectrum(x: Float32Array, size = 4096): Float64Array {
  const ps = new Float64Array(size / 2 + 1);
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  for (let off = 0; off + size <= Math.max(size, x.length); off += size / 2) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = (x[off + i] ?? 0) * win[i];
    fft(re, im);
    for (let k = 0; k <= size / 2; k++) ps[k] += re[k] * re[k] + im[k] * im[k];
  }
  return ps;
}

export function bandPower(ps: Float64Array, lo: number, hi: number, sr = 48000): number {
  const bin = sr / ((ps.length - 1) * 2);
  let e = 0;
  for (let k = Math.ceil(lo / bin); k <= Math.min(ps.length - 1, Math.floor(hi / bin)); k++) e += ps[k];
  return e;
}

const mid = (l: Float32Array, r: Float32Array): Float32Array => l.map((v, i) => (v + r[i]) / 2);
const side = (l: Float32Array, r: Float32Array): Float32Array => l.map((v, i) => (v - r[i]) / 2);

/** Fraction of total (L + R) power in `[lo, hi]` Hz. */
export function bandFraction(l: Float32Array, r: Float32Array, lo: number, hi: number, sr = 48000): number {
  const pl = powerSpectrum(l), pr = powerSpectrum(r);
  return (bandPower(pl, lo, hi, sr) + bandPower(pr, lo, hi, sr)) / (bandPower(pl, 1, sr / 2, sr) + bandPower(pr, 1, sr / 2, sr));
}

/** Side / mid power ratio in `[lo, hi]` Hz, dB. */
export function sideMidDb(l: Float32Array, r: Float32Array, lo: number, hi: number, sr = 48000): number {
  return 10 * Math.log10(bandPower(powerSpectrum(side(l, r)), lo, hi, sr) / Math.max(1e-30, bandPower(powerSpectrum(mid(l, r)), lo, hi, sr)));
}

/** Spectral centroid (Hz). */
export function centroidHz(x: Float32Array, sr = 48000): number {
  const ps = powerSpectrum(x);
  const bin = sr / ((ps.length - 1) * 2);
  let num = 0, den = 0;
  for (let k = 1; k < ps.length; k++) {
    num += k * bin * ps[k];
    den += ps[k];
  }
  return num / den;
}

/**
 * 5 ms / 50 ms transient crest (dB): max over time of trailing-5 ms RMS over trailing-50 ms RMS, counted only where
 * the 5 ms RMS is within 20 dB of its maximum. A hit out of silence scores up to 10 dB; steady sound scores 0.
 */
export function transientCrestDb(x: Float32Array, sr = 48000): number {
  const w5 = Math.round(0.005 * sr), w50 = Math.round(0.05 * sr);
  const p = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) p[i + 1] = p[i] + x[i] * x[i];
  let max5 = 0;
  for (let i = w5; i <= x.length; i++) max5 = Math.max(max5, (p[i] - p[i - w5]) / w5);
  let best = -Infinity;
  for (let i = w50; i <= x.length; i++) {
    const e5 = (p[i] - p[i - w5]) / w5;
    if (e5 < max5 * 0.01) continue;
    best = Math.max(best, 10 * Math.log10(e5 / ((p[i] - p[i - w50]) / w50)));
  }
  return best;
}

/** ffmpeg ebur128 summary: integrated loudness, loudness range, true peak. */
export function ffmpegR128(wav: Uint8Array): { I: number; LRA: number; TP: number } {
  const dir = mkdtempSync(join(tmpdir(), 'sfx-r128-'));
  try {
    const file = join(dir, 'a.wav');
    writeFileSync(file, wav);
    const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (r.status !== 0) throw new Error(r.stderr);
    const summary = r.stderr.split('Summary:').pop() ?? '';
    return {
      I: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]),
      LRA: Number(/LRA:\s+(-?[\d.]+) LU/.exec(summary)?.[1]),
      TP: Number(/True peak:\s+Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
