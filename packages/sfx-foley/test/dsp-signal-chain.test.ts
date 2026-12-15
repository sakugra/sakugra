import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TAU, sha256Hex, type FoleyCueSpec } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { createWallStreetLightspeedCinemaDoc } from '../../cinema-gpu/src/presets.ts';
import {
  FOLEY_DROP_HZ,
  MAX_SAFE_PITCH_SHIFT_CENTS,
  applyStereoSpaceReverb,
  convolveMonoRealFft,
  decodeMonoOrStereoWavToFloat32,
  defaultPreDelayMs,
  getAcousticSpaceIr,
  loadFoleyStemBank,
  masterCueList,
  renderAndMasterCinemaAudio,
  resampleSinc,
  sweepPhase,
  synthesizeDarkReesePulseBed,
  synthesizeFoleyFromStem,
  tanh,
} from '../src/index.ts';
import { bandFraction, bandPower, centroidHz, powerSpectrum, sideMidDb, transientCrestDb } from './audioMetrics.ts';

const SR = 48000;
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const SPACES = ['tight_chronograph_booth', 'blasted_rock_tunnel', 'open_mountain_ridge', 'vast_sanctuary'] as const;
const rms = (a: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, a.length));
};
const sine = (hz: number, n: number, sr = SR): Float32Array => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sr));

describe('1. phase-integrated sweeps: no negative-Hz chirps, no sub-audible overshoot', () => {
  const cases = [
    ['glass sub', FOLEY_DROP_HZ.glass_sub, 0.95, 42],
    ['rock sub', FOLEY_DROP_HZ.rock_sub, 1.25, 31],
    ['sub braam drop', FOLEY_DROP_HZ.braam, 1.45, 33],
  ] as const;

  it.each(cases)('%s: d(phase)/dt * sr / TAU stays positive, monotonic, and never below its %s Hz floor', (_, f, sec, floor) => {
    const ph = sweepPhase(f, Math.round(sec * SR), SR);
    let prev = Infinity;
    for (let i = 1; i < ph.length; i++) {
      const hz = ((ph[i] - ph[i - 1]) * SR) / TAU;
      expect(hz).toBeGreaterThan(floor);
      expect(hz).toBeLessThanOrEqual(prev);
      prev = hz;
    }
    // The old sin(TAU * f(t) * t) played f + t * f', which dived 9-12 Hz under the floor (21-30 Hz rumble).
    let buggyMin = Infinity;
    for (let i = 1; i < ph.length; i++) buggyMin = Math.min(buggyMin, (f(i / SR) * (i / SR) - f((i - 1) / SR) * ((i - 1) / SR)) * SR);
    expect(buggyMin).toBeLessThan(floor - 5);
  });

  it('the rendered braam is exactly the phase-integrated waveform (no f(t) * t left in the synth)', () => {
    const cue: FoleyCueSpec = { id: 'b', kind: 'sub_braam_drop', startSec: 0, gainDb: 0, pan: 0, durationSec: 1.2 };
    const out = synthesizeFoleyFromStem(cue, new Float32Array(0), 0).samples;
    const ph = sweepPhase(FOLEY_DROP_HZ.braam, out.length, SR);
    let maxErr = 0;
    for (let i = 0; i < out.length; i++) {
      const p = ph[i];
      const ref = tanh((0.65 * Math.sin(p) + 0.35 * Math.sin(2 * p) + 0.2 * Math.sin(3.01 * p)) * 1.6) * Math.exp((-i / SR) * 1.8) * 0.85;
      maxErr = Math.max(maxErr, Math.abs(out[i] - ref));
    }
    expect(maxErr).toBeLessThan(1e-5);
  });

  it('no swept site in sfx-foley or the breakcore synth multiplies a time-varying frequency by t', () => {
    const files = ['foleySynth.ts', 'cinemaMixer.ts', 'convolutionReverb.ts', 'musicality.ts'].map((f) => join(SRC, f));
    files.push(resolve(SRC, '..', '..', 'mocap-bridge', 'src', 'audioBreakcore.ts'));
    for (const f of files) {
      const code = readFileSync(f, 'utf8');
      // e.g. sin(TAU * (68 * exp(-t * 2.4) + 31) * t) or sin(TAU * pitch * exp(-st * 12) * st)
      expect(code, f).not.toMatch(/sin\((?:TAU|2 \* PI)\s*\*[^;]*exp\([^;]*\*\s*\w*[tT]\)/);
      expect(code, f).not.toMatch(/\*\s*segT\s*\*\s*wow/);
    }
  });
});

/** Minimal RIFF writer for decoder tests. */
function wav(opts: { format: number; bits: number; channels: number; sr: number; frames: number[][]; extensible?: boolean; fmtAfterData?: boolean }): Uint8Array {
  const bps = opts.bits >> 3;
  const data = new Uint8Array(opts.frames.length * opts.channels * bps);
  const dv = new DataView(data.buffer);
  opts.frames.forEach((fr, i) =>
    fr.forEach((v, ch) => {
      const p = (i * opts.channels + ch) * bps;
      if (opts.format === 3 && opts.bits === 32) dv.setFloat32(p, v, true);
      else if (opts.format === 3) dv.setFloat64(p, v, true);
      else if (opts.bits === 8) dv.setUint8(p, Math.round(v * 127) + 128);
      else if (opts.bits === 16) dv.setInt16(p, Math.round(v * 32767), true);
      else if (opts.bits === 24) {
        const s = Math.round(v * 8388607);
        dv.setUint8(p, s & 0xff);
        dv.setUint8(p + 1, (s >> 8) & 0xff);
        dv.setInt8(p + 2, s >> 16);
      } else dv.setInt32(p, Math.round(v * 2147483647), true);
    }),
  );
  const fmtLen = opts.extensible ? 40 : 16;
  const fmt = new Uint8Array(8 + fmtLen);
  const fv = new DataView(fmt.buffer);
  fmt.set([0x66, 0x6d, 0x74, 0x20]);
  fv.setUint32(4, fmtLen, true);
  fv.setUint16(8, opts.extensible ? 0xfffe : opts.format, true);
  fv.setUint16(10, opts.channels, true);
  fv.setUint32(12, opts.sr, true);
  fv.setUint32(16, opts.sr * opts.channels * bps, true);
  fv.setUint16(20, opts.channels * bps, true);
  fv.setUint16(22, opts.bits, true);
  if (opts.extensible) {
    fv.setUint16(24, 22, true);
    fv.setUint16(26, opts.bits, true);
    fv.setUint16(32, opts.format, true); // SubFormat GUID's first two bytes
  }
  const dataHdr = new Uint8Array(8);
  dataHdr.set([0x64, 0x61, 0x74, 0x61]);
  new DataView(dataHdr.buffer).setUint32(4, data.length, true);
  const body = opts.fmtAfterData ? [dataHdr, data, fmt] : [fmt, dataHdr, data];
  const total = 12 + body.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(total);
  out.set([0x52, 0x49, 0x46, 0x46]);
  new DataView(out.buffer).setUint32(4, total - 8, true);
  out.set([0x57, 0x41, 0x56, 0x45], 8);
  let o = 12;
  for (const b of body) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

describe('2a. WAV decoder: 8/16/24/32-bit PCM, Float32/64, WAVE_FORMAT_EXTENSIBLE, multichannel downmix', () => {
  const ramp = Array.from({ length: 64 }, (_, i) => 0.9 * Math.sin(i * 0.37));
  const encodings = [
    [1, 8, 0.012],
    [1, 16, 1e-4],
    [1, 24, 1e-6],
    [1, 32, 1e-7], // output is Float32, so 32-bit and 64-bit sources resolve to float32 precision
    [3, 32, 1e-7],
    [3, 64, 1e-7],
  ] as const;

  it.each(encodings)('audioFormat %s, %s-bit decodes to the source signal', (format, bits, tol) => {
    for (const extensible of [false, true]) {
      const d = decodeMonoOrStereoWavToFloat32(wav({ format, bits, channels: 1, sr: SR, frames: ramp.map((v) => [v]), extensible }));
      expect(d.samples.length).toBe(ramp.length);
      expect(d.channels).toBe(1);
      ramp.forEach((v, i) => expect(Math.abs(d.samples[i] - v)).toBeLessThanOrEqual(tol));
    }
  });

  it('a 24-bit studio stereo WAV is no longer read as Float32 garbage; channels are averaged', () => {
    const frames = ramp.map((v) => [v, -0.5 * v, 0.25, 0]);
    const d = decodeMonoOrStereoWavToFloat32(wav({ format: 1, bits: 24, channels: 4, sr: 44100, frames, extensible: true }));
    expect(d.sampleRate).toBe(44100);
    expect(d.channels).toBe(4);
    frames.forEach((fr, i) => expect(Math.abs(d.samples[i] - (fr[0] + fr[1] + fr[2]) / 4)).toBeLessThan(1e-6));
    const st = decodeMonoOrStereoWavToFloat32(wav({ format: 1, bits: 24, channels: 2, sr: SR, frames: ramp.map((v) => [v, v]) }));
    expect(Math.max(...st.samples.map(Math.abs))).toBeLessThanOrEqual(1);
    ramp.forEach((v, i) => expect(Math.abs(st.samples[i] - v)).toBeLessThan(1e-6));
  });

  it('rejects unsupported encodings and a data chunk before fmt', () => {
    const bad = wav({ format: 1, bits: 16, channels: 1, sr: SR, frames: ramp.map((v) => [v]) });
    new DataView(bad.buffer).setUint16(34, 12, true); // 12-bit
    expect(() => decodeMonoOrStereoWavToFloat32(bad)).toThrow(/Unsupported/);
    new DataView(bad.buffer).setUint16(34, 16, true);
    new DataView(bad.buffer).setUint16(20, 2, true); // MS ADPCM
    expect(() => decodeMonoOrStereoWavToFloat32(bad)).toThrow(/Unsupported/);
    expect(() => decodeMonoOrStereoWavToFloat32(wav({ format: 1, bits: 16, channels: 1, sr: SR, frames: ramp.map((v) => [v]), fmtAfterData: true }))).toThrow(/before fmt/);
  });

  it('a 44.1 kHz 24-bit local override stem is decoded and sinc-resampled to 48 kHz at the right pitch', () => {
    const root = mkdtempSync(join(tmpdir(), 'foley-local-'));
    try {
      mkdirSync(join(root, '.tools', 'foley-local'), { recursive: true });
      const n = 44100 / 2;
      const src = sine(1000, n, 44100).map((v) => v * 0.5);
      writeFileSync(join(root, '.tools', 'foley-local', 'watch_escapement_tick.wav'), wav({ format: 1, bits: 24, channels: 2, sr: 44100, frames: Array.from(src, (v) => [v, v]), extensible: true }));
      const stem = loadFoleyStemBank(root).watch_escapement_tick!;
      expect(Math.abs(stem.length - Math.floor((n * SR) / 44100))).toBeLessThanOrEqual(1);
      let crossings = 0;
      for (let i = 1000; i < stem.length - 1000; i++) if (stem[i - 1] < 0 && stem[i] >= 0) crossings++;
      expect(Math.abs(crossings / ((stem.length - 2000) / SR) - 1000)).toBeLessThan(5);
      expect(Math.abs(rms(stem.subarray(1000, -1000)) - 0.5 / Math.SQRT2)).toBeLessThan(0.005);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('2b. windowed-sinc resampler, +-300 cent cap, no per-cue tanh', () => {
  it('upward shifts do not alias 13-16 kHz into the band; downward shifts keep 16 kHz', () => {
    const x14 = sine(14000, SR);
    // +1200 cents: 14 kHz -> 28 kHz is above Nyquist; linear interpolation folds it to 20 kHz at about -6 dB.
    expect(20 * Math.log10(rms(resampleSinc(x14, 2).subarray(200, -200)) / rms(x14))).toBeLessThan(-60);
    const x16 = sine(16000, SR);
    expect(Math.abs(20 * Math.log10(rms(resampleSinc(x16, 2 ** (-300 / 1200)).subarray(200, -200)) / rms(x16)))).toBeLessThan(0.1);
    const x1k = sine(1000, SR);
    const up = resampleSinc(x1k, 2 ** (300 / 1200));
    expect(Math.abs(20 * Math.log10(rms(up.subarray(200, -200)) / rms(x1k)))).toBeLessThan(0.05);
  });

  it(`clamps cue pitch to +-${MAX_SAFE_PITCH_SHIFT_CENTS} cents unless unsafeAllowWidePitchShift is set`, () => {
    const stem = sine(500, 4800);
    const cue: FoleyCueSpec = { id: 'p', kind: 'cloth_whip_fast', startSec: 0, gainDb: 0, pan: 0, pitchCents: 1200 };
    expect(synthesizeFoleyFromStem(cue, stem, 0).pitchCentsApplied).toBe(300);
    expect(synthesizeFoleyFromStem({ ...cue, pitchCents: -1200 }, stem, 0).pitchCentsApplied).toBe(-300);
    expect(synthesizeFoleyFromStem(cue, stem, 0, { unsafeAllowWidePitchShift: true }).pitchCentsApplied).toBe(1200 - 38);
    expect(synthesizeFoleyFromStem({ ...cue, pitchCents: 100 }, stem, 1).pitchCentsApplied).toBe(129);
  });

  it('cue output is linear in the stem (no per-cue tanh soft-clip)', () => {
    const stem = sine(700, 9600).map((v) => v * 3); // far past 0 dBFS: a tanh stage would squash it
    for (const kind of ['rock_dynamite_blast', 'glass_shatter_heavy', 'watch_escapement_tick'] as const) {
      const cue: FoleyCueSpec = { id: 'l', kind, startSec: 0, gainDb: 0, pan: 0 };
      const withStem = synthesizeFoleyFromStem(cue, stem, 2).samples;
      const without = synthesizeFoleyFromStem(cue, new Float32Array(0), 2).samples;
      const rs = resampleSinc(stem, 2 ** (-17 / 1200));
      for (let i = 0; i < Math.min(withStem.length, rs.length); i++) expect(Math.abs(withStem[i] - without[i] - 0.82 * rs[i])).toBeLessThan(1e-5);
    }
  });

  it('a dry watch-tick snap keeps >= 7.5 dB 5 ms / 50 ms crest', () => {
    const tick = synthesizeFoleyFromStem({ id: 't', kind: 'watch_escapement_tick', startSec: 0, gainDb: 0, pan: 0 }, loadFoleyStemBank().watch_escapement_tick!, 0).samples;
    const padded = new Float32Array(0.06 * SR + tick.length);
    padded.set(tick, 0.06 * SR);
    expect(transientCrestDb(padded)).toBeGreaterThanOrEqual(7.5);
  });
});

describe('3. pan-preserving true-stereo, HF-damped, pre-delayed, high-passed reverb with full tails', () => {
  const burst = Float32Array.from({ length: 2400 }, (_, i) => Math.sin(i * 1.7) * Math.sin(i * 0.013) * Math.exp(-i / 600));

  it.each(SPACES)('%s: a hard-left source keeps its tail on the left', (space) => {
    const out = applyStereoSpaceReverb(burst, new Float32Array(burst.length), space);
    const wetL = out.left.subarray(burst.length), wetR = out.right.subarray(burst.length);
    expect(20 * Math.log10(rms(wetL) / rms(wetR))).toBeGreaterThan(12);
  });

  it.each(SPACES)('%s: pre-delay 28-45 ms keeps < 25 ms snaps dry, and preDelayMs is configurable', (space) => {
    const pre = defaultPreDelayMs(space);
    expect(pre).toBeGreaterThanOrEqual(28);
    expect(pre).toBeLessThanOrEqual(45);
    const ir = getAcousticSpaceIr(space);
    const firstNonZero = (a: Float32Array): number => a.findIndex((v) => Math.abs(v) > 1e-9);
    expect(Math.min(firstNonZero(ir.left), firstNonZero(ir.right))).toBeGreaterThanOrEqual(Math.floor((pre / 1000) * SR));
    const custom = getAcousticSpaceIr(space, SR, 50);
    expect(Math.min(firstNonZero(custom.left), firstNonZero(custom.right))).toBeGreaterThanOrEqual(Math.floor(0.05 * SR));
    const impulse = new Float32Array(SR / 10);
    impulse[0] = 1;
    const out = applyStereoSpaceReverb(impulse, impulse, space, undefined, SR, { preDelayMs: 50 });
    for (let i = 1; i < Math.floor(0.05 * SR); i++) expect(Math.abs(out.left[i])).toBeLessThan(1e-9);
  });

  it.each(SPACES)('%s: wet is high-passed at 200 Hz and its HF decays faster than the warm body', (space) => {
    const ir = getAcousticSpaceIr(space);
    const ps = powerSpectrum(ir.left, 1 << 15);
    expect(10 * Math.log10(bandPower(ps, 20, 90) / bandPower(ps, 400, 800))).toBeLessThan(-12);
    const pre = Math.floor((defaultPreDelayMs(space) / 1000) * SR);
    const late = ir.left.subarray(pre + Math.floor((ir.left.length - pre) / 2));
    const early = ir.left.subarray(pre, pre + Math.floor((ir.left.length - pre) / 2));
    expect(centroidHz(late)).toBeLessThan(0.75 * centroidHz(early));
  });

  it('convolution and reverb keep the whole tail of a cue that ends before the buffer does', () => {
    const k = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i * 0.31) * Math.exp(-i / 900));
    const x = Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i * 0.05));
    const y = convolveMonoRealFft(x, k);
    expect(y.length).toBe(x.length + k.length - 1);
    for (const i of [0, 4999, 6000, 7998]) {
      let ref = 0;
      for (let j = Math.max(0, i - x.length + 1); j <= Math.min(i, k.length - 1); j++) ref += x[i - j] * k[j];
      expect(Math.abs(y[i] - ref)).toBeLessThan(1e-4);
    }
    const ir = getAcousticSpaceIr('vast_sanctuary');
    const out = applyStereoSpaceReverb(burst, burst, 'vast_sanctuary');
    expect(out.left.length).toBe(burst.length + ir.left.length - 1);
    expect(rms(out.left.subarray(burst.length + SR))).toBeGreaterThan(1e-4); // still ringing 1 s after the cue ended
  });
});

describe('4. no silent 55 Hz drone', () => {
  it('renderAndMasterCinemaAudio without musicBed is foley-only (bit-identical to masterCueList with no bed)', () => {
    const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 4.0 });
    const a = renderAndMasterCinemaAudio(doc);
    const b = masterCueList({ cues: doc.foleyCues, durationSec: doc.duration, timeWarp: doc.timeWarp, acousticSpace: doc.acousticSpace, stemBank: loadFoleyStemBank() });
    expect(sha256Hex(a.wavBytes)).toBe(sha256Hex(b.wavBytes));
    expect(readFileSync(join(SRC, 'foleyBank.ts'), 'utf8')).not.toContain('synthesizeDarkReesePulseBed');
  });

  it('synthesizeDarkReesePulseBed, when called explicitly, is strictly mono below 90 Hz', () => {
    const bed = synthesizeDarkReesePulseBed(3, 120, SR);
    expect(bed.left.every((v, i) => v === bed.right[i])).toBe(true);
    expect(bandFraction(bed.left, bed.right, 1, 250)).toBeGreaterThan(0.5); // still the same sub bed, just mono
    expect(sideMidDb(bed.left, bed.right, 20, 90)).toBeLessThanOrEqual(-24);
  });
});
