import { TAU, sha256Hex } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import * as browser from '../src/browser.ts';
import * as node from '../src/index.ts';
import {
  CARTRIDGE_SONIC_PALETTES,
  CytomicSvf,
  HERO_SUB_DROP_HZ,
  composeShowcaseScoreStereo,
  measureIntegratedLufs,
  measureTruePeakDbTp,
  renderHeroImpactChain,
  renderPolyBlepOsc,
  renderUnisonVoice,
  velocityToCutoffHz,
  type CartridgeGroup,
  type SvfMode,
} from '../src/browser.ts';
import { HAS_FFMPEG, bandFraction, bandPower, centroidHz, ffmpegR128, powerSpectrum, sideMidDb, transientCrestDb } from './audioMetrics.ts';

const SR = 48000;
const rms = (a: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, a.length));
};
const sine = (hz: number, n: number): Float32Array => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / SR));
const dur = (a: Float32Array): number => a.length / SR;

describe('5a. exports', () => {
  it('musicality primitives are exported from both the Node and the browser entry', () => {
    for (const name of ['renderPolyBlepOsc', 'renderUnisonVoice', 'CytomicSvf', 'velocityToCutoffHz', 'renderHeroImpactChain', 'CARTRIDGE_SONIC_PALETTES', 'composeShowcaseScoreStereo']) {
      expect((browser as Record<string, unknown>)[name], name).toBeTruthy();
      expect((node as Record<string, unknown>)[name], name).toBe((browser as Record<string, unknown>)[name]);
    }
  });
});

describe('5b. polyBLEP oscillators and stereo unison', () => {
  it('polyBLEP saw aliases far less than a naive saw', () => {
    const f = 2900; // aliases of 2900 Hz harmonics land off the harmonic grid
    const blep = renderPolyBlepOsc(f, SR);
    const naive = Float32Array.from({ length: SR }, (_, i) => 2 * (((f * i) / SR) % 1) - 1);
    const inharmonic = (x: Float32Array): number => {
      const ps = powerSpectrum(x, 1 << 15);
      const bin = SR / (1 << 15);
      let e = 0;
      for (let k = 1; k < ps.length; k++) {
        const hz = k * bin;
        if (hz < 20000 && Math.abs(hz / f - Math.round(hz / f)) * f > 60) e += ps[k];
      }
      return e;
    };
    expect(10 * Math.log10(inharmonic(blep) / inharmonic(naive))).toBeLessThan(-10);
    for (const shape of ['pulse', 'morph'] as const) {
      const x = renderPolyBlepOsc(220, SR / 4, { shape, pulseWidth: 0.3 });
      expect(Math.max(...x.map(Math.abs))).toBeLessThan(1.3);
      expect(rms(x)).toBeGreaterThan(0.3);
    }
  });

  it('a swept oscillator integrates its phase: zero-crossing rate follows f(t) with no chirp-back', () => {
    const f = (t: number): number => 200 * 2 ** (t * 2); // two octaves in one second
    const x = renderPolyBlepOsc(f, SR, { shape: 'pulse' });
    const rate = (a: number, b: number): number => {
      let c = 0;
      for (let i = Math.round(a * SR) + 1; i < Math.round(b * SR); i++) if (x[i - 1] < 0 && x[i] >= 0) c++;
      return c / (b - a);
    };
    for (const t of [0.1, 0.4, 0.7, 0.9]) expect(Math.abs(rate(t - 0.05, t + 0.05) / f(t) - 1)).toBeLessThan(0.05);
  });

  it('unison: 5-7 decorrelated voices spread wide; fundamentals under 90 Hz stay one mono voice', () => {
    const wide = renderUnisonVoice(220, SR, { detuneCents: 18 });
    expect(sideMidDb(wide.left, wide.right, 2000, 16000)).toBeGreaterThan(-6);
    // no sub content of its own: side power under 90 Hz is noise floor vs the voice's total mid power
    const S = wide.left.map((v, i) => (v - wide.right[i]) / 2), M = wide.left.map((v, i) => (v + wide.right[i]) / 2);
    expect(10 * Math.log10(bandPower(powerSpectrum(S), 20, 90) / bandPower(powerSpectrum(M), 20, 20000))).toBeLessThan(-60);
    const sub = renderUnisonVoice(55, SR);
    expect(sub.left.every((v, i) => v === sub.right[i])).toBe(true);
    expect(sha256Hex(new Uint8Array(sub.left.buffer))).toBe(sha256Hex(new Uint8Array(renderPolyBlepOsc(55, SR).buffer)));
    // voice count clamps to 5..7: asking for 3 renders the 5-voice stack
    const five = renderUnisonVoice(330, 4800, { voices: 3, seed: 1 });
    const fiveRef = renderUnisonVoice(330, 4800, { voices: 5, seed: 1 });
    expect(sha256Hex(new Uint8Array(five.left.buffer))).toBe(sha256Hex(new Uint8Array(fiveRef.left.buffer)));
    const narrow = renderUnisonVoice(330, SR / 2, { spread: 0 });
    expect(sideMidDb(narrow.left, narrow.right, 200, 16000)).toBeLessThan(-40);
  });
});

describe('5c. Cytomic ZDF SVF', () => {
  const gainDb = (mode: SvfMode, fc: number, hz: number, opts: { q?: number; gainDb?: number } = {}): number => {
    const x = sine(hz, SR / 2);
    const y = new CytomicSvf({ mode, q: opts.q, gainDb: opts.gainDb }).processBuffer(x, fc);
    return 20 * Math.log10(rms(y.subarray(SR / 4)) / rms(x.subarray(SR / 4)));
  };

  it('lp / hp / bp / notch / bell / highshelf responses', () => {
    expect(Math.abs(gainDb('lp', 1000, 100))).toBeLessThan(0.3);
    expect(gainDb('lp', 1000, 10000)).toBeLessThan(-35);
    expect(Math.abs(gainDb('lp', 1000, 1000) + 3)).toBeLessThan(0.3);
    expect(Math.abs(gainDb('hp', 1000, 10000))).toBeLessThan(0.3);
    expect(gainDb('hp', 1000, 100)).toBeLessThan(-35);
    expect(Math.abs(gainDb('bp', 1000, 1000, { q: 4 }))).toBeLessThan(0.3);
    expect(gainDb('bp', 1000, 4000, { q: 4 })).toBeLessThan(-20);
    expect(gainDb('notch', 1000, 1000, { q: 2 })).toBeLessThan(-30);
    expect(Math.abs(gainDb('notch', 1000, 100, { q: 2 }))).toBeLessThan(0.3);
    expect(Math.abs(gainDb('bell', 1000, 1000, { gainDb: 6, q: 1 }) - 6)).toBeLessThan(0.3);
    expect(Math.abs(gainDb('bell', 1000, 50, { gainDb: 6, q: 1 }))).toBeLessThan(0.3);
    expect(Math.abs(gainDb('highshelf', 3000, 15000, { gainDb: 6 }) - 6)).toBeLessThan(0.5);
    expect(Math.abs(gainDb('highshelf', 3000, 100, { gainDb: 6 }))).toBeLessThan(0.3);
  });

  it('per-sample cutoff sweeps continuously (louder = brighter) without blowing up at high Q', () => {
    expect(velocityToCutoffHz(0)).toBe(300);
    expect(velocityToCutoffHz(1)).toBeCloseTo(8000, 6);
    expect(velocityToCutoffHz(0.5)).toBeGreaterThan(velocityToCutoffHz(0.4));
    const noise = Float32Array.from({ length: SR }, (_, i) => Math.sin(i * 12.9898) * 43758.5453 % 1);
    const swept = new CytomicSvf({ mode: 'lp', q: 8 }).processBuffer(noise, (t) => velocityToCutoffHz(t));
    expect(swept.every(Number.isFinite)).toBe(true);
    const c = [0, 0.25, 0.5, 0.75].map((a) => centroidHz(swept.subarray(a * SR, (a + 0.25) * SR)));
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThan(c[i - 1] * 1.1);
  });
});

describe('5d. Law S2 hero impact chain', () => {
  const chain = renderHeroImpactChain();
  const { stems } = chain;
  const at = (i: number): number => i / SR;

  it('riser: 0.6-1.8 s, pitch + ZDF sweep that brightens and narrows toward centre', () => {
    expect(at(chain.vacuumStartIndex)).toBeCloseTo(1.2, 3);
    expect(at(renderHeroImpactChain({ riserSec: 5 }).vacuumStartIndex)).toBeCloseTo(1.8, 3);
    expect(at(renderHeroImpactChain({ riserSec: 0.1 }).vacuumStartIndex)).toBeCloseTo(0.6, 3);
    const q = Math.floor(stems.riser.left.length / 4);
    const first = { l: stems.riser.left.subarray(0, q), r: stems.riser.right.subarray(0, q) };
    const last = { l: stems.riser.left.subarray(3 * q), r: stems.riser.right.subarray(3 * q) };
    expect(centroidHz(last.l)).toBeGreaterThan(2 * centroidHz(first.l));
    expect(sideMidDb(first.l, first.r, 100, 20000) - sideMidDb(last.l, last.r, 100, 20000)).toBeGreaterThan(6);
    expect(rms(last.l)).toBeGreaterThan(4 * rms(first.l)); // crescendo
  });

  it('vacuum: 60-200 ms of silence before the hit and a -30 dB duck mask for every other bus', () => {
    const vac = chain.impactIndex - chain.vacuumStartIndex;
    expect(at(vac)).toBeCloseTo(0.12, 3);
    for (let i = chain.vacuumStartIndex; i < chain.impactIndex; i++) {
      expect(chain.left[i]).toBe(0);
      expect(chain.right[i]).toBe(0);
      expect(20 * Math.log10(chain.duck[i])).toBeLessThanOrEqual(-29.9);
    }
    expect(chain.duck[0]).toBe(1);
    expect(at(renderHeroImpactChain({ vacuumMs: 10 }).impactIndex - renderHeroImpactChain({ vacuumMs: 10 }).vacuumStartIndex)).toBeCloseTo(0.06, 3);
    // sidechain: -6 dB under the hit, back to unity after the release
    expect(chain.duck[chain.impactIndex + SR / 10]).toBeCloseTo(0.5, 6);
    expect(chain.duck[chain.impactIndex + SR]).toBeGreaterThan(0.98);
  });

  it('4-layer stack: dry 3-10 kHz snap < 25 ms, wide 10-18 kHz air, 150-1200 Hz body, mono 30-85 Hz sub', () => {
    expect(dur(stems.snap)).toBeLessThanOrEqual(0.025);
    expect(bandFraction(stems.snap, stems.snap, 3000, 10000)).toBeGreaterThan(0.85);
    expect(dur(stems.air.left)).toBeGreaterThanOrEqual(0.05);
    expect(dur(stems.air.left)).toBeLessThanOrEqual(0.25);
    expect(bandFraction(stems.air.left, stems.air.right, 10000, 18000)).toBeGreaterThan(0.8);
    expect(sideMidDb(stems.air.left, stems.air.right, 8000, 20000)).toBeGreaterThanOrEqual(-4);
    expect(dur(stems.body)).toBeGreaterThanOrEqual(0.08);
    expect(dur(stems.body)).toBeLessThanOrEqual(0.3);
    expect(bandFraction(stems.body, stems.body, 150, 1200)).toBeGreaterThan(0.8);
    expect(dur(stems.sub)).toBeGreaterThanOrEqual(0.25);
    expect(dur(stems.sub)).toBeLessThanOrEqual(0.6);
    expect(bandFraction(stems.sub, stems.sub, 28, 90)).toBeGreaterThan(0.9);
    expect(sideMidDb(chain.left, chain.right, 20, 90)).toBeLessThanOrEqual(-24);
    // sub-drop pitch law: 85 -> 32 Hz, phase-integrated, monotonic
    let p = 0, prev = Infinity;
    for (let i = 0; i < stems.sub.length; i++) {
      const next = p + (TAU * HERO_SUB_DROP_HZ(i / SR)) / SR;
      const hz = ((next - p) * SR) / TAU;
      expect(hz).toBeLessThanOrEqual(prev);
      expect(hz).toBeGreaterThanOrEqual(32);
      prev = hz;
      p = next;
    }
    expect(HERO_SUB_DROP_HZ(0)).toBeCloseTo(85, 6);
    expect(transientCrestDb(chain.left)).toBeGreaterThanOrEqual(7.5);
  });

  it('bloom: 25-50 ms pre-delayed, true-stereo wide, 200 Hz high-passed, 1.5-3.5 s', () => {
    const pre = Math.floor(0.035 * SR);
    for (let i = 0; i < pre; i++) expect(Math.abs(stems.bloom.left[i])).toBeLessThan(1e-9);
    expect(rms(stems.bloom.left.subarray(pre, pre + SR / 10))).toBeGreaterThan(1e-3);
    expect(sideMidDb(stems.bloom.left, stems.bloom.right, 8000, 20000)).toBeGreaterThanOrEqual(-4);
    expect(bandFraction(stems.bloom.left, stems.bloom.right, 1, 150)).toBeLessThan(0.05);
    expect(dur(stems.bloom.left)).toBeGreaterThanOrEqual(1.5);
    expect(dur(stems.bloom.left)).toBeLessThanOrEqual(3.5);
    expect(rms(stems.bloom.left.subarray(SR, SR + SR / 4))).toBeGreaterThan(1e-4); // still ringing at +1 s
  });
});

describe('5e. Law S5 palettes and the mastered showcase score (Table 2.1 commercial targets)', () => {
  it('every cartridge group A-E has an in-law palette', () => {
    expect(Object.keys(CARTRIDGE_SONIC_PALETTES).sort()).toEqual(['A', 'B', 'C', 'D', 'E']);
    for (const p of Object.values(CARTRIDGE_SONIC_PALETTES)) {
      expect(p.unisonVoices).toBeGreaterThanOrEqual(5);
      expect(p.unisonVoices).toBeLessThanOrEqual(7);
      expect(p.detuneCents).toBeGreaterThanOrEqual(8);
      expect(p.detuneCents).toBeLessThanOrEqual(22);
      expect(p.riserSec).toBeGreaterThanOrEqual(0.6);
      expect(p.riserSec).toBeLessThanOrEqual(1.8);
      expect(p.vacuumMs).toBeGreaterThanOrEqual(60);
      expect(p.vacuumMs).toBeLessThanOrEqual(200);
      expect(p.chords.length).toBe(4);
      expect(p.label && p.musicalPalette && p.heroImpact && p.spatial).toBeTruthy();
    }
  });

  const runs: [CartridgeGroup, number][] = [['A', 12], ['B', 16], ['C', 13], ['D', 14], ['E', 15]];
  it.each(runs)('group %s, %s s: hits every Table 2.1 target', (group, sec) => {
    const s = composeShowcaseScoreStereo({ group, durationSec: sec });
    expect(s.left.length).toBe(Math.floor(sec * SR));
    expect(s.climaxSec / sec).toBeGreaterThanOrEqual(0.6);
    expect(s.climaxSec / sec).toBeLessThanOrEqual(0.85);
    expect(s.cueSheet.every((c) => c.communicates.length > 8)).toBe(true);
    for (const layer of ['riser', 'vacuum', 'impact', 'bloom', 'pad', 'bass'] as const) expect(s.cueSheet.some((c) => c.layer === layer), layer).toBe(true);

    expect(Math.abs(measureIntegratedLufs(s.left, s.right) + 14)).toBeLessThanOrEqual(0.05);
    expect(measureTruePeakDbTp(s.left, s.right)).toBeLessThanOrEqual(-1.0);
    expect(bandFraction(s.left, s.right, 1, 250)).toBeLessThan(0.65);
    expect(sideMidDb(s.left, s.right, 20, 90)).toBeLessThanOrEqual(-24);
    expect(sideMidDb(s.left, s.right, 8000, 20000)).toBeGreaterThanOrEqual(-4);
    expect(transientCrestDb(s.left.map((v, i) => (v + s.right[i]) / 2))).toBeGreaterThanOrEqual(7.5);
    if (HAS_FFMPEG) {
      const r = ffmpegR128(s.wavBytes);
      expect(Math.abs(r.I + 14)).toBeLessThanOrEqual(0.15);
      expect(r.TP).toBeLessThanOrEqual(-1.0);
      expect(r.LRA).toBeGreaterThanOrEqual(8.0);
    }
  }, 60000);

  it('is deterministic', () => {
    const a = composeShowcaseScoreStereo({ group: 'C', durationSec: 12 });
    const b = composeShowcaseScoreStereo({ group: 'C', durationSec: 12 });
    expect(sha256Hex(a.wavBytes)).toBe(sha256Hex(b.wavBytes));
  }, 60000);
});
