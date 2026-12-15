import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTE_ART_CODE, SAMPLE_RATE, TAU, sha256Hex, sin, type CompiledNote, type NoteCtx, type Voice } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  WAVETABLE_MIPS,
  WAVETABLE_MIP_MAX_FREQ_HZ,
  WAVETABLE_PRESETS,
  WAVETABLE_RECIPES,
  WAVETABLE_RECIPE_IDS,
  WAVETABLE_RECIPE_MAX_BYTES,
  WAVETABLE_SIZE,
  WAVETABLE_WARP_MODES,
  applyPhaseWarp,
  buildWavetableBankFromBytes,
  fftRadix2InPlace,
  getWavetableBank,
  phaseWarpBandwidth,
  registerWavetableBankBytes,
  resolveWavetableBank,
  sampleWavetableMip,
  selectWavetableMip,
  validateWavetableRecipe,
  wavetableInstrument,
  wavetableMipMaxHarmonic,
  wavetablePatchReceipt,
  type WavetableBank,
  type WavetablePatch,
} from '../src/music/engine/inst/index.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CTX: NoteCtx = { sampleRate: SAMPLE_RATE, keyTonicPc: 0, tension: () => 0.4 };

function note(midiCents: number, extra?: Partial<CompiledNote>): CompiledNote {
  return { id: 'n', track: 0, start: 0, end: 7200, midiCents, velocity: 108, seed: 909, art: NOTE_ART_CODE.none, ...extra };
}

function sha(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function expectActive(v: Voice): void {
  let e = 0;
  for (let i = 0; i < v.l.length; i++) {
    expect(Number.isFinite(v.l[i]) && Number.isFinite(v.r[i])).toBe(true);
    e += v.l[i] * v.l[i] + v.r[i] * v.r[i];
  }
  expect(e).toBeGreaterThan(1e-3);
}

/** Magnitude spectrum (bins 0..N/2) of a real signal via the module's own radix-2 FFT. */
function magnitudes(x: Float64Array): Float64Array {
  const re = Float64Array.from(x);
  const im = new Float64Array(x.length);
  fftRadix2InPlace(re, im, false);
  const out = new Float64Array(x.length / 2 + 1);
  for (let k = 0; k < out.length; k++) out[k] = Math.hypot(re[k], im[k]);
  return out;
}

const db = (a: number, ref: number): number => 20 * Math.log10(Math.max(a, 1e-300) / ref);

/** Frame `f` of mip `m` as a plain `WAVETABLE_SIZE` cycle (strip the wrap guards). */
const cycle = (bank: WavetableBank, m: number, f: number): Float64Array => bank.mips[m][f].slice(1, WAVETABLE_SIZE + 1);

describe('11-octave mipmapped wavetable banks', () => {
  it('has 11 octave mips (A0..A10) whose stored harmonics never exceed Nyquist', () => {
    expect(WAVETABLE_MIPS).toBe(11);
    expect(WAVETABLE_MIP_MAX_FREQ_HZ).toEqual(Array.from({ length: 11 }, (_, k) => 27.5 * 2 ** k));
    for (let m = 0; m < WAVETABLE_MIPS; m++) {
      const h = wavetableMipMaxHarmonic(m);
      if (h > 1) expect(h * WAVETABLE_MIP_MAX_FREQ_HZ[m]).toBeLessThanOrEqual(SAMPLE_RATE / 2);
    }
    expect(wavetableMipMaxHarmonic(0)).toBe(872);
  });

  it('round-trips the detMath radix-2 FFT and rejects non power-of-two lengths', () => {
    const x = Float64Array.from({ length: 256 }, (_, i) => sin((TAU * 5 * i) / 256) + 0.25 * sin((TAU * 17 * i) / 256 + 0.3));
    const re = Float64Array.from(x);
    const im = new Float64Array(256);
    fftRadix2InPlace(re, im, false);
    fftRadix2InPlace(re, im, true);
    for (let i = 0; i < 256; i++) expect(re[i] / 256).toBeCloseTo(x[i], 12);
    expect(() => fftRadix2InPlace(new Float64Array(100), new Float64Array(100), false)).toThrow(/power of two/);
  });

  it('band-limits every mip of every bank: energy above the mip cutoff is below -90 dB', () => {
    for (const id of [...WAVETABLE_PRESETS, ...WAVETABLE_RECIPE_IDS]) {
      const bank = getWavetableBank(id);
      expect(bank.numMips).toBe(11);
      for (let m = 0; m < bank.numMips; m++) {
        const maxH = wavetableMipMaxHarmonic(m);
        const f = m % 2 === 0 ? 0 : bank.numFrames - 1;
        const mag = magnitudes(cycle(bank, m, f));
        let peak = 0;
        for (let k = 1; k <= maxH; k++) peak = Math.max(peak, mag[k]);
        let stray = 0;
        for (let k = maxH + 1; k < mag.length; k++) stray = Math.max(stray, mag[k]);
        expect(db(stray, peak), `${id} mip ${m}`).toBeLessThan(-90);
      }
    }
  });

  it('plays high notes free of aliasing foldback (non-harmonic bins < -90 dB)', () => {
    const N = 4096;
    for (const id of ['hyper_saw_morph', 'acid_reese_fold', 'chrome_glass']) {
      const bank = getWavetableBank(id);
      for (const bin of [257, 357, 611]) {
        const f = (SAMPLE_RATE * bin) / N; // 3011.7, 4183.6 (~C8), 7160.2 Hz
        const x = new Float64Array(N);
        for (let n = 0; n < N; n++) x[n] = sampleWavetableMip(bank, (bin * n) / N, 0.8, f);
        const mag = magnitudes(x);
        const harmonic = new Set<number>();
        for (let h = 1; h * bin <= N / 2; h++) harmonic.add(h * bin);
        const fund = mag[bin];
        let stray = 0;
        for (let k = 1; k < mag.length; k++) if (!harmonic.has(k)) stray = Math.max(stray, mag[k]);
        expect(fund).toBeGreaterThan(0);
        expect(db(stray, fund), `${id} @ ${f.toFixed(1)} Hz`).toBeLessThan(-90);
      }
    }
  });

  it('interpolates phase with cubic Hermite (exact at table points) and morphs frames linearly', () => {
    const bank = getWavetableBank('glass_formant_arp');
    const m = selectWavetableMip(bank, 100);
    for (const i of [0, 17, 1024, 2047]) {
      expect(sampleWavetableMip(bank, i / WAVETABLE_SIZE, 0, 100)).toBeCloseTo(bank.mips[m][0][i + 1], 14);
    }
    const half = 0.5 / (bank.numFrames - 1);
    for (const p of [0.1, 0.37, 0.9]) {
      const a = sampleWavetableMip(bank, p, 0, 100);
      const b = sampleWavetableMip(bank, p, 1 / (bank.numFrames - 1), 100);
      expect(sampleWavetableMip(bank, p, half, 100)).toBeCloseTo(0.5 * (a + b), 12);
    }
  });
});

describe('vaulted harmonic wavetable recipes', () => {
  it('ships 4 valid recipes <= 16 KB whose vault JSON matches the code recipe', () => {
    expect([...WAVETABLE_RECIPE_IDS]).toEqual(['hyper_saw_morph', 'acid_reese_fold', 'glass_formant_arp', 'digital_bell_sync']);
    for (const id of WAVETABLE_RECIPE_IDS) {
      const r = validateWavetableRecipe(WAVETABLE_RECIPES[id]);
      expect(new TextEncoder().encode(JSON.stringify(r)).length).toBeLessThanOrEqual(WAVETABLE_RECIPE_MAX_BYTES);
      const bytes = readFileSync(join(REPO, 'vault/music/wavetables', `${id}.json`));
      expect(bytes.length).toBeLessThanOrEqual(16 * 1024);
      const doc = JSON.parse(bytes.toString('utf8')) as { recipe: unknown; origin: string; zero_ai_attestation: { ai_generated_samples: number } };
      expect(doc.recipe).toEqual(r);
      expect(doc.origin).toBe('deterministic_code');
      expect(doc.zero_ai_attestation.ai_generated_samples).toBe(0);
      expect(getWavetableBank(id).numFrames).toBe(r.frames);
    }
  });

  it('renders an inline JSON recipe bit-identically to the same recipe by bank id', () => {
    const doc = JSON.parse(readFileSync(join(REPO, 'vault/music/wavetables/digital_bell_sync.json'), 'utf8')) as { recipe: WavetablePatch['recipe'] };
    const a = wavetableInstrument.renderNote(note(7200), { recipe: doc.recipe, voices: 3 }, CTX);
    const b = wavetableInstrument.renderNote(note(7200), { bank: 'digital_bell_sync', voices: 3 }, CTX);
    expectActive(a);
    expect(sha(a)).toBe(sha(b));
    expect(wavetablePatchReceipt({ bank: 'digital_bell_sync' })).toMatchObject({ bespoke: false, sha256: null, numMips: 11, tableSize: 2048 });
  });

  it('rejects malformed or oversized recipes', () => {
    const ok = WAVETABLE_RECIPES.hyper_saw_morph;
    expect(() => validateWavetableRecipe({ ...ok, frames: 1 })).toThrow(/frames/);
    expect(() => validateWavetableRecipe({ ...ok, keyframes: [] })).toThrow(/keyframes/);
    const huge = { ...ok, keyframes: [{ partials: Array.from({ length: 900 }, (_, i) => [i + 1, 0.001, 0.123456789] as const) }] };
    expect(() => validateWavetableRecipe(huge)).toThrow(/16 KB/);
  });
});

describe('phase warp modes', () => {
  it('maps phase into [0, 1) for every mode and widens the bandwidth used for mip selection', () => {
    for (const mode of WAVETABLE_WARP_MODES) {
      for (let i = 0; i < 200; i++) {
        const w = applyPhaseWarp(i / 200, mode, 0.7);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
      }
      if (mode !== 'none') expect(phaseWarpBandwidth(mode, 1)).toBeGreaterThan(1);
    }
    expect(applyPhaseWarp(0.3, 'sync', 0)).toBe(0.3);
  });

  it('renders none | bend | sync | fm | fold as five distinct, finite, deterministic voices', () => {
    const hashes = new Set<string>();
    for (const warpMode of WAVETABLE_WARP_MODES) {
      const p: WavetablePatch = { bank: 'acid_reese_fold', warpMode, warpAmount: 0.6, voices: 4, filterTopology: 'svf2' };
      const v = wavetableInstrument.renderNote(note(5700), p, CTX);
      expectActive(v);
      expect(sha(v)).toBe(sha(wavetableInstrument.renderNote(note(5700), p, CTX)));
      hashes.add(sha(v));
    }
    expect(hashes.size).toBe(5);
  });
});

/** Single-cycle saw-ish frames (harmonics 1..8, 1/h) as a 16-bit mono RIFF WAV. */
function makeWav(frames: number, size: number): Uint8Array {
  const n = frames * size;
  const out = new Uint8Array(44 + n * 2);
  const dv = new DataView(out.buffer);
  const tag = (o: number, s: string): void => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 48000, true); dv.setUint32(28, 96000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  tag(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < size; i++) {
      let s = 0;
      for (let h = 1; h <= 8; h++) s += (f === 0 || h % 2 === 1 ? 1 : 0) * sin((TAU * h * i) / size) / h;
      dv.setInt16(44 + (f * size + i) * 2, Math.round(s * 0.5 * 32767), true);
    }
  }
  return out;
}

/** Surge-style `vawt` float32 `.wt` with a pure 3rd-harmonic sine per frame. */
function makeWt(frames: number, size: number): Uint8Array {
  const out = new Uint8Array(12 + frames * size * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = 'vawt'.charCodeAt(i);
  dv.setUint32(4, size, true);
  dv.setUint16(8, frames, true);
  dv.setUint16(10, 0, true);
  for (let i = 0; i < frames * size; i++) dv.setFloat32(12 + i * 4, 0.8 * sin((TAU * 3 * (i % size)) / size), true);
  return out;
}

describe('bespoke external .wt / .wav banks (SHA-256 pinned)', () => {
  it('analyses a .wav single-cycle bank, pins its SHA-256 in the receipt, and plays alias-free', () => {
    const wav = makeWav(2, 2048);
    const digest = sha256Hex(wav);
    const patch: WavetablePatch = { external: { bytes: wav, sha256: digest, frameSize: 2048 }, voices: 2 };
    const r = wavetablePatchReceipt(patch);
    expect(r).toMatchObject({ bespoke: true, sha256: digest, numFrames: 2, numMips: 11 });
    const bank = resolveWavetableBank(patch);
    // Frame 0 keeps harmonics 1..8; frame 1 (odd-only) has no 2nd harmonic.
    const m0 = magnitudes(cycle(bank, 0, 0));
    const m1 = magnitudes(cycle(bank, 0, 1));
    expect(db(m0[2], m0[1])).toBeCloseTo(db(0.5, 1), 1);
    expect(db(m1[2], m1[1])).toBeLessThan(-70);
    expect(db(Math.max(...m0.slice(9)), m0[1])).toBeLessThan(-70);
    const v = wavetableInstrument.renderNote(note(6900), patch, CTX);
    expectActive(v);
  });

  it('parses vawt .wt bytes, resolves registered paths, and rejects SHA-256 mismatches', () => {
    const wt = makeWt(4, 512);
    const digest = sha256Hex(wt);
    registerWavetableBankBytes('banks/harm3.wt', wt);
    const bank = buildWavetableBankFromBytes({ path: 'banks/harm3.wt', sha256: digest });
    expect(bank).toMatchObject({ bespoke: true, sha256: digest, source: 'banks/harm3.wt', numFrames: 4 });
    const mag = magnitudes(cycle(bank, 0, 2));
    let off = 0;
    for (let k = 1; k < mag.length; k++) if (k !== 3) off = Math.max(off, mag[k]);
    expect(db(off, mag[3])).toBeLessThan(-100);
    expect(() => buildWavetableBankFromBytes({ bytes: wt, sha256: '0'.repeat(64) })).toThrow(/SHA-256 mismatch/);
    expect(() => buildWavetableBankFromBytes({ path: 'banks/missing.wt', sha256: '1'.repeat(64) })).toThrow(/not provided/);
    expect(() => buildWavetableBankFromBytes({ bytes: new Uint8Array(16), sha256: sha256Hex(new Uint8Array(16)) })).toThrow(/expected a vawt/);
  });
});

describe('wavetable synth voice', () => {
  it('renders 1..16 voices, dual ADSR/MSEG, LFO + ModRoute + MPE + modAt, both filters', () => {
    const lanes = new Set<string>();
    const ctx: NoteCtx = { ...CTX, modAt: (lane) => (lanes.add(lane), 0.5), spqAt: () => 18000 };
    for (const voices of [1, 16]) {
      for (const filterTopology of ['svf2', 'ladder4'] as const) {
        const p: WavetablePatch = {
          bank: 'hyper_saw_morph', voices, detuneCents: 100, detuneCurve: 'super_exp', filterTopology, fold: 1.2,
          ampMseg: [{ t: 0, v: 0 }, { t: 0.05, v: 1 }, { t: 1, v: 0.6 }],
          lfos: [{ id: 'lfo1', shape: 'sine', syncBeats: 0.5 }],
          modRoutes: [{ source: 'lfo1', target: 'wt_pos', amount: 0.3 }, { source: 'scene_bright', target: 'cutoff', amount: 1 }],
        };
        const n = note(6400, { pitchBend: [{ t: 0, v: -100 }, { t: 1, v: 100 }], timbre: [{ t: 0, v: 0 }, { t: 1, v: 1 }] });
        const v = wavetableInstrument.renderNote(n, p, ctx);
        expectActive(v);
        expect(sha(v)).toBe(sha(wavetableInstrument.renderNote(n, p, ctx)));
      }
    }
    expect([...lanes]).toEqual(['scene_bright']);
  });

  it('is bit-exact mono below 90 Hz and 2x deterministic at the top of the keyboard', () => {
    const low = wavetableInstrument.renderNote(note(3300), { bank: 'acid_reese_fold', voices: 8, sideScale: 0.75 }, CTX);
    expectActive(low);
    for (let i = 0; i < low.l.length; i++) expect(low.l[i]).toBe(low.r[i]);
    const p: WavetablePatch = { bank: 'digital_bell_sync', voices: 5, warpMode: 'sync', warpAmount: 0.5, cutoffHz: 18000 };
    const hi = wavetableInstrument.renderNote(note(10800), p, CTX);
    expectActive(hi);
    expect(sha(hi)).toBe(sha(wavetableInstrument.renderNote(note(10800), p, CTX)));
  });
});
