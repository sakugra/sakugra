import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MAX_VAULT_FILE_BYTES } from '../src/node.ts';
import { renderChuckJawRatchet, renderClutchRatchetClick, renderContinuousMotorSweep, renderDcMotorWhine } from '../src/mechanicalAudio.ts';
import type { DrillKinematicsState } from '../src/p6/mechanicalTypes.ts';

const stats = (x: ArrayLike<number>) => {
  let pk = 0, sq = 0, sum = 0, bad = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) { bad++; continue; }
    pk = Math.max(pk, Math.abs(v)); sq += v * v; sum += v;
  }
  return { pk, bad, dc: sum / x.length, crestDb: 20 * Math.log10(pk / Math.sqrt(sq / x.length)) };
};
const sha = (x: Float32Array | Float64Array) => createHash('sha256').update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)).digest('hex');
const wavBytes = (x: Float32Array) => 44 + x.length * 2; // 16-bit mono WAV

const stems = [
  ['dc motor whine', renderDcMotorWhine, 0],
  ['clutch ratchet click', renderClutchRatchetClick, 8.5],
  ['chuck jaw ratchet', renderChuckJawRatchet, 7.5],
] as const;

describe('mechanical audio stems', () => {
  for (const [name, fn, crest] of stems) {
    it(`${name}: size, peak, DC, finiteness, crest, determinism`, () => {
      const a = fn();
      expect(wavBytes(a)).toBeLessThanOrEqual(MAX_VAULT_FILE_BYTES);
      const s = stats(a);
      expect(s.bad).toBe(0);
      expect(s.pk).toBeLessThanOrEqual(0.895);
      expect(s.pk).toBeGreaterThan(0.5);
      expect(Math.abs(s.dc)).toBeLessThan(0.01);
      expect(s.crestDb).toBeGreaterThanOrEqual(crest);
      expect(sha(fn())).toBe(sha(a));
    });
  }

  it('whine has its energy at 256 Hz', () => {
    const x = renderDcMotorWhine(), sr = 48000;
    const bin = (f: number) => { let re = 0, im = 0; for (let i = 0; i < x.length; i++) { const w = (2 * Math.PI * f * i) / sr; re += x[i] * Math.cos(w); im += x[i] * Math.sin(w); } return re * re + im * im; };
    expect(bin(256)).toBeGreaterThan(bin(300) * 4);
  });

  it('ratchet pulses sit at the spec times', () => {
    const x = renderChuckJawRatchet(), sr = 48000;
    const e = (a: number, b: number) => { let s = 0; for (let i = Math.round(a * sr); i < Math.round(b * sr); i++) s += x[i] * x[i]; return s; };
    for (const t of [0.005, 0.06, 0.115]) expect(e(t, t + 0.01)).toBeGreaterThan(e(t - 0.004, t) * 20 + 1e-9);
  });
});

const mk = (frame: number, motorRpm: number, speedScale = 1): DrillKinematicsState =>
  ({ frame, timeSec: frame / 60, simTimeSec: frame / 60, speedScale, motorRpm } as unknown as DrillKinematicsState);

describe('renderContinuousMotorSweep', () => {
  const states = Array.from({ length: 120 }, (_, i) => mk(i, i < 20 ? 0 : Math.min(15360, (i - 20) * 300), i > 100 ? 0.5 : 1));
  const a = renderContinuousMotorSweep(states);
  it('is sample-accurate in length, finite, bounded, DC-free and repeatable', () => {
    expect(a.l.length).toBe(96000);
    for (const ch of [a.l, a.r]) {
      const s = stats(ch);
      expect(s.bad).toBe(0);
      expect(s.pk).toBeLessThanOrEqual(0.891);
      expect(Math.abs(s.dc)).toBeLessThan(0.01);
    }
    const b = renderContinuousMotorSweep(states);
    expect(sha(new Float32Array(a.l))).toBe(sha(new Float32Array(b.l)));
    expect(sha(new Float32Array(a.r))).toBe(sha(new Float32Array(b.r)));
  });
  it('is silent while motorRpm <= 1 and decorrelated only in the fizz', () => {
    for (let i = 0; i < 20 * 800 - 800; i++) { expect(a.l[i]).toBe(0); expect(a.r[i]).toBe(0); }
    let mid = 0, diff = 0;
    for (let i = 60000; i < 70000; i++) { mid += a.l[i] ** 2; diff += (a.l[i] - a.r[i]) ** 2; }
    expect(diff).toBeGreaterThan(0);
    expect(diff).toBeLessThan(mid * 0.5);
  });
  it('tracks rpm: higher rpm makes a higher zero-crossing rate', () => {
    const zc = (x: Float64Array, a0: number, b0: number) => { let c = 0; for (let i = a0 + 1; i < b0; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) c++; return c; };
    expect(zc(a.l, 70000, 72000)).toBeGreaterThan(zc(a.l, 20000, 22000));
  });
});
