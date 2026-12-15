/**
 * Slice 3 (`TONE-PERC`) verification suite:
 *  - Legacy `exciterModal` bit-exact invariance when v2 optional fields are unset
 *  - V2 `exciterModal` frequency-dependent damping (`t60(>3kHz) <= 0.4 * t60_fund`) across all 5 materials
 *  - Mallet velocity LPF, mono-safe mid doublets, 4 ms mallet pulse, 10 ms cosine fade
 *  - `atelierKitV2` voices + §3.7 fatigue guards (2.5-4.5 kHz, mono third-octave, < -80 dBFS, edges, determinism)
 *  - `warmKitRig` wiring for all 6 packs (`S-A1..S-F1`) + Lydian/Ionian tierce switching
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { decodeMonoOrStereoWavToFloat32 } from '../src/foleySynth.ts';
import {
  atelierKitV2Instrument,
  applyTransientShaper,
  type AtelierKitV2Kind,
  type AtelierKitV2Patch,
} from '../src/music/engine/inst/atelierKitV2.ts';
import {
  exciterModalInstrument,
  type ExciterModalPatch,
} from '../src/music/engine/inst/exciterModal.ts';
import { renderRenderGraph } from '../src/music/engine/graph/index.ts';
import { registerWarmPercAndModalVoices } from '../../studio-app/src/music/warmKitRig.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const DEFAULT_CTX: NoteCtx = {
  sampleRate: SAMPLE_RATE,
  keyTonicPc: 2,
  tension: () => 0.5,
};

function makeNote(
  id: string,
  midiCents: number,
  velocity: number,
  start = 0,
  durSamples = 24000,
  art: number = NOTE_ART_CODE.none,
  seed = 1414,
): CompiledNote {
  return { id, track: 0, start, end: start + durSamples, midiCents, velocity, seed, art };
}

function voiceBytesSha256(v: Voice): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

/** Measure narrowband DFT amplitude at `targetHz` over `[startSample, startSample + len)`. */
function measureToneMag(buf: Float64Array, targetHz: number, startSample: number, len: number, sr = SAMPLE_RATE): number {
  const end = Math.min(buf.length, startSample + len);
  const n = end - startSample;
  if (n <= 8) return 0;
  const w = (2 * Math.PI * targetHz) / sr;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    const s = buf[startSample + i] * win;
    re += s * Math.cos(w * i);
    im -= s * Math.sin(w * i);
  }
  return Math.sqrt(re * re + im * im) / n;
}

/** Estimate mode t60 from two early/late measurement windows of identical duration. */
function measureModeT60Sec(buf: Float64Array, targetHz: number, t1Sec: number, t2Sec: number, winSec: number, sr = SAMPLE_RATE): number {
  const winLen = Math.round(winSec * sr);
  const m1 = measureToneMag(buf, targetHz, Math.round(t1Sec * sr), winLen, sr);
  const m2 = measureToneMag(buf, targetHz, Math.round(t2Sec * sr), winLen, sr);
  if (m1 <= 1e-12 || m2 <= 1e-12 || m2 >= m1) return 0.001;
  const dt = t2Sec - t1Sec;
  const tau = dt / Math.log(m1 / m2);
  return tau * Math.log(1000);
}

/** Compute real FFT power spectrum via radix-2 DFT on zero-padded power-of-2 buffer. */
function computeSpectrumPower(x: Float64Array, fftSize: number): Float64Array {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const copy = Math.min(x.length, fftSize);
  for (let i = 0; i < copy; i++) re[i] = x[i];

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < fftSize; i++) {
    let bit = fftSize >> 1;
    for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
    }
  }

  for (let len = 2; len <= fftSize; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wReStep = Math.cos(ang);
    const wImStep = Math.sin(ang);
    for (let i = 0; i < fftSize; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = wRe * wReStep - wIm * wImStep;
        wIm = wRe * wImStep + wIm * wReStep;
        wRe = nextRe;
      }
    }
  }

  const bins = fftSize >> 1;
  const powSpec = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    powSpec[k] = re[k] * re[k] + im[k] * im[k];
  }
  return powSpec;
}

function assertFatigueGuards(v: Voice, label: string, sr = SAMPLE_RATE): void {
  const n = v.l.length;
  expect(n, `${label}: empty`).toBeGreaterThan(10);
  expect(v.r.length, `${label}: L/R mismatch`).toBe(n);

  // Finite & active check
  let totalEnergy = 0;
  for (let i = 0; i < n; i++) {
    expect(Number.isFinite(v.l[i]) && Number.isFinite(v.r[i]), `${label}: NaN/Inf at ${i}`).toBe(true);
    totalEnergy += 0.5 * (v.l[i] * v.l[i] + v.r[i] * v.r[i]);
  }
  expect(totalEnergy, `${label}: silent`).toBeGreaterThan(1e-8);

  // Truncation guard: final sample < -80 dBFS (1e-4)
  const lastAmp = Math.max(Math.abs(v.l[n - 1]), Math.abs(v.r[n - 1]));
  expect(lastAmp, `${label}: last sample >= -80 dBFS (${lastAmp})`).toBeLessThan(1e-4);

  // Spectrum & third-octave mono safety
  let fftSize = 1024;
  while (fftSize < n && fftSize < 32768) fftSize <<= 1;
  const specL = computeSpectrumPower(v.l, fftSize);
  const specR = computeSpectrumPower(v.r, fftSize);
  const mid = new Float64Array(n);
  for (let i = 0; i < n; i++) mid[i] = 0.5 * (v.l[i] + v.r[i]);
  const specM = computeSpectrumPower(mid, fftSize);

  const binHz = sr / fftSize;
  let fullPow = 0;
  let harshPow = 0;
  for (let k = 1; k < specM.length; k++) {
    const f = k * binHz;
    const stereoP = 0.5 * (specL[k] + specR[k]);
    fullPow += stereoP;
    if (f >= 2500 && f <= 4500) {
      harshPow += stereoP;
    }
  }
  const harshRelDb = 10 * Math.log10(Math.max(1e-18, harshPow) / Math.max(1e-18, fullPow));
  expect(harshRelDb, `${label}: 2.5-4.5 kHz build-up ${harshRelDb.toFixed(2)} dB`).toBeLessThanOrEqual(-10.0);

  // Third-octave mono safety across 31.5 Hz .. 16 kHz (bands with >= 1% of peak band power)
  const thirdOctCenters: number[] = [];
  for (let idx = -15; idx <= 12; idx++) {
    thirdOctCenters.push(1000 * Math.pow(2, idx / 3));
  }
  const factor = Math.pow(2, 1 / 6);
  const bandStereo: number[] = [];
  const bandMono: number[] = [];
  let maxBandStereo = 0;
  for (const fc of thirdOctCenters) {
    const fLo = fc / factor;
    const fHi = fc * factor;
    let sP = 0;
    let mP = 0;
    for (let k = 1; k < specM.length; k++) {
      const f = k * binHz;
      if (f >= fLo && f < fHi) {
        sP += 0.5 * (specL[k] + specR[k]);
        mP += specM[k];
      }
    }
    bandStereo.push(sP);
    bandMono.push(mP);
    if (sP > maxBandStereo) maxBandStereo = sP;
  }
  for (let b = 0; b < thirdOctCenters.length; b++) {
    if (bandStereo[b] >= maxBandStereo * 0.01) {
      const diffDb = 10 * Math.log10(Math.max(1e-18, bandMono[b]) / Math.max(1e-18, bandStereo[b]));
      expect(diffDb, `${label}: mono drop ${diffDb.toFixed(2)} dB at ${thirdOctCenters[b].toFixed(0)} Hz`).toBeGreaterThanOrEqual(-3.0);
    }
  }
}

describe('Slice 3 TONE-PERC: exciterModal legacy bit-exactness & v2 damping', () => {
  it('legacy exciterModal with v2 optional fields unset is bit-for-bit identical to baseline', () => {
    const n1 = makeNote('n1', 6000, 100, 0, 24000, NOTE_ART_CODE.none, 1414);
    const n2 = makeNote('n2', 6900, 48, 100, 18000 - 100, NOTE_ART_CODE.accent, 777);
    const patches: readonly ExciterModalPatch[] = [
      { exciterKind: 'pen_scratch', modeRatios: [1, 2.76, 5.4, 8.93], baseDecaySec: 1.1 },
      { exciterKind: 'landing_thump', modeRatios: [1, 1.59, 2.14, 2.3, 2.65], baseDecaySec: 0.7 },
      { modeRatios: [0.5, 1, 1.2, 1.5, 2], baseDecaySec: 1.4, pan: 0.1, stereoSpread: 0.42 },
    ];
    const expected = [
      '36c8ce3205bc49a88138f434986b98ae84d2e443a8397922abcdbc7a04d86055',
      '332ef6b7a038a5adf3d82f0b28dad6393661112be902f8b0d56379036b5198f3',
      '31fa0c58df1751f865984f676481fa46f7d867acf8be83bd0c603b5f024c890d',
      '91b7260f57253232d1f3d9b8d16fe2264a69718dc8c1cd19e5e23f3db8b98845',
      'd586391f31137f2787e8aa070442e898cbdc0fefb84ff45cc047ca2643300ae7',
      'dc4a2e8bff8e099b1ccc137545c81731e25e9dce331c6b4d7e0355decd646e51',
    ];
    let idx = 0;
    for (const n of [n1, n2]) {
      for (const p of patches) {
        const v = exciterModalInstrument.renderNote(n, p, DEFAULT_CTX);
        expect(voiceBytesSha256(v)).toBe(expected[idx++]);
      }
    }
  });

  it('every mode above 3 kHz has t60 <= 0.4 * t60_fundamental across all 5 materials', () => {
    const materials = [
      { name: 'steel', fd: 2400 },
      { name: 'glass', fd: 2200 },
      { name: 'brass', fd: 2000 },
      { name: 'copper', fd: 1700 },
      { name: 'celesta', fd: 2200 },
    ] as const;

    // Test both natural bar ratios [1, 4, 10] @ A4 (440 Hz -> mode 3 = 4400 Hz)
    // and worst-case flat modeDecaysSec @ A5 (880 Hz -> mode 2 = 3080 Hz > 3 kHz)
    for (const mat of materials) {
      const impulse = new Float64Array(256);
      impulse[8] = 1.0;

      const vBar = exciterModalInstrument.renderNote(
        makeNote(`${mat.name}_bar`, 6900, 110, 0, 48000),
        {
          modeRatios: [1, 4, 10],
          modeAmps: [1, 0.5, 0.5],
          baseDecaySec: 0.35,
          freqDampingHz: mat.fd,
          dryExciterGain: 0,
          exciter: impulse,
        },
        DEFAULT_CTX,
      );
      const t60Fund = measureModeT60Sec(vBar.l, 440, 0.04, 0.24, 0.04);
      const t60High = measureModeT60Sec(vBar.l, 4400, 0.02, 0.08, 0.02);
      expect(t60High, `${mat.name} 4.4 kHz t60 (${t60High.toFixed(3)}) vs fund (${t60Fund.toFixed(3)})`).toBeLessThanOrEqual(0.4 * t60Fund);

      const vFlat = exciterModalInstrument.renderNote(
        makeNote(`${mat.name}_flat`, 8100, 110, 0, 48000),
        {
          modeRatios: [1, 3.5],
          modeAmps: [1, 0.8],
          modeDecaysSec: [0.35, 0.35],
          freqDampingHz: mat.fd,
          dryExciterGain: 0,
          exciter: impulse,
        },
        DEFAULT_CTX,
      );
      const t60FundFlat = measureModeT60Sec(vFlat.l, 880, 0.04, 0.24, 0.04);
      const t60HighFlat = measureModeT60Sec(vFlat.l, 3080, 0.02, 0.1, 0.02);
      expect(t60HighFlat, `${mat.name} flat 3.08 kHz t60`).toBeLessThanOrEqual(0.4 * t60FundFlat);
    }
  });

  it('malletLpf, mid doublets, mallet_pulse (S-E1 celesta), and 10 ms fade work cleanly & pass fatigue guards', () => {
    const celestaPatch: ExciterModalPatch = {
      modeRatios: [1, 4, 10],
      modeAmps: [1, 0.18, 0.04],
      baseDecaySec: 0.32,
      freqDampingHz: 2200,
      malletLpf: true,
      doubletDetuneHz: 0.7,
      dryExciterGain: 0.08,
      exciterMode: 'mallet_pulse',
      exciterWindowMs: 4,
      gain: 0.6,
      // Pass a dummy pen_scratch buffer to prove mallet_pulse ignores it
      exciter: new Float64Array(400).fill(0.9),
    };

    const soft = exciterModalInstrument.renderNote(makeNote('cel_soft', 6000, 36, 0, 24000), celestaPatch, DEFAULT_CTX);
    const loud = exciterModalInstrument.renderNote(makeNote('cel_loud', 6000, 120, 0, 24000), celestaPatch, DEFAULT_CTX);
    assertFatigueGuards(soft, 'celesta_soft');
    assertFatigueGuards(loud, 'celesta_loud');

    // Louder velocity gives brighter 4th harmonic relative to fundamental
    const ratioSoft = measureToneMag(soft.l, 261.63 * 4, 480, 4096) / Math.max(1e-9, measureToneMag(soft.l, 261.63, 480, 4096));
    const ratioLoud = measureToneMag(loud.l, 261.63 * 4, 480, 4096) / Math.max(1e-9, measureToneMag(loud.l, 261.63, 480, 4096));
    expect(ratioLoud).toBeGreaterThan(ratioSoft * 1.4);

    // Doublet beating keeps modes 1 and 2 in mid -> mono-safe
    const doubletOnly = exciterModalInstrument.renderNote(
      makeNote('doublet', 6000, 100, 0, 48000),
      {
        modeRatios: [1, 2],
        modeAmps: [1, 0.5],
        baseDecaySec: 0.5,
        freqDampingHz: 2000,
        doubletDetuneHz: 1.0,
        dryExciterGain: 0,
        exciterMode: 'mallet_pulse',
        pan: 0,
      },
      DEFAULT_CTX,
    );
    assertFatigueGuards(doubletOnly, 'doublet_only');
    for (let i = 0; i < doubletOnly.l.length; i++) {
      expect(doubletOnly.l[i]).toBe(doubletOnly.r[i]);
    }
  });
});

describe('Slice 3 TONE-PERC: atelierKitV2 fatigue guards, choke, & transient shaper', () => {
  const loadBank = (): Record<string, Float64Array> => {
    const loadWav = (rel: string): Float64Array => {
      const dec = decodeMonoOrStereoWavToFloat32(new Uint8Array(readFileSync(join(REPO_ROOT, rel))));
      return Float64Array.from(dec.samples);
    };
    return {
      'audio.foley.brush_swatter': loadWav('vault/audio/foley/brush_swatter_mono_48k24.wav'),
      'audio.foley.paper_crumple': loadWav('vault/audio/foley/paper_crumple_mono_48k24.wav'),
      'audio.foley.pen_scratch': loadWav('vault/audio/foley/pen_scratch_mono_48k24.wav'),
      'audio.foley.landing_thump': loadWav('vault/audio/foley/landing_thump_mono_48k24.wav'),
    };
  };

  it('all atelierKitV2 voices pass §3.7 fatigue guards and repeat determinism', () => {
    const bank = loadBank();
    const kinds: readonly AtelierKitV2Kind[] = [
      'kick',
      'long sine sub',
      'membrane',
      'snare',
      'closed_hat',
      'open_hat',
      'heartbeat',
      'clock_tick',
      'brush_hit',
      'paper_air',
      'scrape',
    ];
    for (const drumKind of kinds) {
      const patch: AtelierKitV2Patch = { drumKind, gain: 0.8, exciterBank: bank };
      const note = makeNote(`v2_${drumKind}`, 4800, 108, 0, 16000, NOTE_ART_CODE.none, 9001);
      const v1 = atelierKitV2Instrument.renderNote(note, patch, DEFAULT_CTX);
      const v2 = atelierKitV2Instrument.renderNote(note, patch, DEFAULT_CTX);
      expect(voiceBytesSha256(v1), `${drumKind}: deterministic`).toBe(voiceBytesSha256(v2));
      assertFatigueGuards(v1, `atelierKitV2(${drumKind})`);
    }
  });

  it('hats mix >= 8 dB under snare and renderTrack chokes open_hat cleanly', () => {
    const snare = atelierKitV2Instrument.renderNote(makeNote('sn', 3800, 110, 0, 12000), { drumKind: 'snare', gain: 0.8 }, DEFAULT_CTX);
    const closedHat = atelierKitV2Instrument.renderNote(makeNote('ch', 4200, 110, 0, 12000), { drumKind: 'closed_hat', gain: 0.8 }, DEFAULT_CTX);
    const openHat = atelierKitV2Instrument.renderNote(makeNote('oh', 4600, 110, 0, 12000), { drumKind: 'open_hat', gain: 0.8 }, DEFAULT_CTX);

    const rms = (buf: Float64Array): number => {
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      return Math.sqrt(s / buf.length);
    };
    const snRms = rms(snare.l);
    const chDb = 20 * Math.log10(rms(closedHat.l) / snRms);
    const ohDb = 20 * Math.log10(rms(openHat.l) / snRms);
    expect(chDb).toBeLessThanOrEqual(-8.0);
    expect(ohDb).toBeLessThanOrEqual(-8.0);

    // Choke test
    const notes: CompiledNote[] = [
      makeNote('open1', 4600, 110, 0, 18000, NOTE_ART_CODE.none, 1),
      makeNote('closed1', 4200, 100, 2400, 4000, NOTE_ART_CODE.none, 2),
    ];
    const choked = atelierKitV2Instrument.renderTrack!(notes, {}, DEFAULT_CTX);
    const unchoked = atelierKitV2Instrument.renderNote(notes[0], {}, DEFAULT_CTX);
    let tailChoked = 0;
    let tailUnchoked = 0;
    for (let i = 6000; i < 12000; i++) {
      tailChoked += choked.l[i] * choked.l[i];
      tailUnchoked += unchoked.l[i] * unchoked.l[i];
    }
    expect(tailChoked).toBeLessThan(tailUnchoked * 0.05);
  });

  it('applyTransientShaper clamps amount <= 0.5 and enhances onset without steps', () => {
    const buf = new Float64Array(2400);
    for (let i = 100; i < buf.length; i++) {
      buf[i] = 0.5 * Math.exp(-(i - 100) / 800);
    }
    const copyA = buf.slice();
    const copyB = buf.slice();
    applyTransientShaper(copyA, 0.5, SAMPLE_RATE);
    applyTransientShaper(copyB, 2.0, SAMPLE_RATE);
    expect(voiceBytesSha256({ start: 0, l: copyA, r: copyA })).toBe(voiceBytesSha256({ start: 0, l: copyB, r: copyB }));
    expect(copyA[150]).toBeGreaterThan(buf[150]);
    expect(copyA[2000]).toBeCloseTo(buf[2000], 3);
  });
});

describe('Slice 3 TONE-PERC: warmKitRig all 6 packs & RenderGraph smoke', () => {
  it('wires all 6 packs per §3.3 and §3.6, including Lydian/Ionian 1.25 tierce and S-E1 celesta', () => {
    const bank: Record<string, Float64Array> = {
      'audio.foley.pen_scratch': new Float64Array(4000).fill(0.05),
      'audio.foley.brush_swatter': new Float64Array(4000).fill(0.05),
      'audio.foley.paper_crumple': new Float64Array(4000).fill(0.05),
      'audio.foley.landing_thump': new Float64Array(4000).fill(0.05),
    };

    for (const cart of ['S-A1', 'S-B1', 'S-C1', 'S-D1', 'S-E1', 'S-F1'] as const) {
      const instruments = new Map<string, Instrument<unknown>>();
      const patches = new Map<string, unknown>();
      registerWarmPercAndModalVoices(instruments, patches, bank, cart, 'dorian');

      expect(instruments.get('music.patches.heartbeat')?.kind).toBe('atelier_kit_v2');
      expect(instruments.get('audio.foley.landing_thump')?.kind).toBe('atelier_kit_v2');
      expect(instruments.get('audio.foley.brush_swatter')?.kind).toBe('atelier_kit_v2');
      expect(instruments.get('audio.foley.paper_crumple')?.kind).toBe('atelier_kit_v2');
      expect(instruments.get('audio.foley.pen_scratch')?.kind).toBe('atelier_kit_v2');
      expect(instruments.get('drum_synth')?.kind).toBe('atelier_kit_v2');

      const paperPatch = patches.get('audio.foley.paper_crumple') as AtelierKitV2Patch;
      expect(paperPatch.shelfDb ?? 0).toBeLessThanOrEqual(4.0);
      if (cart === 'S-D1') {
        expect(paperPatch.hpfHz).toBe(2500);
        expect((patches.get('audio.foley.landing_thump') as AtelierKitV2Patch).drumKind).toBe('membrane');
      }
    }

    const instLyd = new Map<string, Instrument<unknown>>();
    const patchLyd = new Map<string, unknown>();
    registerWarmPercAndModalVoices(instLyd, patchLyd, bank, 'S-B1', 'lydian');
    expect((patchLyd.get('music.props.armillary_ring') as ExciterModalPatch).modeRatios).toEqual([0.5, 1, 1.25, 1.5, 2]);
    expect((patchLyd.get('music.props.armillary_ring') as ExciterModalPatch).freqDampingHz).toBe(2000);

    const instDor = new Map<string, Instrument<unknown>>();
    const patchDor = new Map<string, unknown>();
    registerWarmPercAndModalVoices(instDor, patchDor, bank, 'S-B1', 'dorian');
    expect((patchDor.get('music.props.armillary_ring') as ExciterModalPatch).modeRatios).toEqual([0.5, 1, 1.2, 1.5, 2]);

    const cel = patchDor.get('music.props.celesta_bar') as ExciterModalPatch;
    expect(cel.freqDampingHz).toBe(2200);
    expect(cel.modeRatios).toEqual([1, 4, 10]);
    expect(cel.modeAmps).toEqual([1, 0.18, 0.04]);
    expect(cel.exciterMode).toBe('mallet_pulse');
    expect(cel.gain).toBe(0.6);

    const brassPlate = patchDor.get('music.props.brass_plate') as ExciterModalPatch;
    expect(brassPlate.freqDampingHz).toBe(2000);
    expect(brassPlate.modeRatios).toEqual([1, 2, 3, 4.16]);

    // RenderGraph integration smoke for S-E1 heartbeat + clock_tick + celesta
    const res = renderRenderGraph(
      {
        engineVersion: '0.2.0',
        chainVersion: 3,
        seed: 42,
        length: 48000,
        buses: [
          { id: 'drums', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
          { id: 'bass', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
          { id: 'music', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
          { id: 'foley', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
          { id: 'vo', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
          { id: 'verb', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
        ],
        tracks: [
          {
            id: 'heartbeat',
            instrument: 'music.patches.heartbeat',
            patchSha256: 'hb',
            bus: 'drums',
            notes: [makeNote('hb1', 3600, 88, 0, 12000)],
          },
          {
            id: 'clock_tick',
            instrument: 'perc:clock_tick',
            patchSha256: 'ct',
            bus: 'foley',
            notes: [makeNote('ct1', 4200, 64, 12000, 4000)],
          },
          {
            id: 'celesta',
            instrument: 'music.props.celesta_bar',
            patchSha256: 'cel',
            bus: 'music',
            notes: [makeNote('cel1', 6400, 92, 6000, 24000)],
          },
        ],
      },
      { instruments: instDor, patches: patchDor },
    );
    let peak = 0;
    for (let i = 0; i < res.premaster.l.length; i++) {
      peak = Math.max(peak, Math.abs(res.premaster.l[i]), Math.abs(res.premaster.r[i]));
    }
    expect(peak).toBeGreaterThan(0.01);
  });
});
