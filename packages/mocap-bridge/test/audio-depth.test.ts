import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AudioAnalysisSpec, decodePng, validate } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { analyzeBreakcorePcm, encodeStereoWav16, silhouetteDistanceDome, synthesizeStarterBreakcoreStereo } from '../src/index.ts';
import { analyzeAudioFile } from '../src/videoIngestNode.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('pure-TS Breakcore audio synth & analyzer', () => {
  it('synthesizes deterministic 196 BPM Breakcore audio and detects transients & 60fps envelopes', () => {
    const a = synthesizeStarterBreakcoreStereo(6.5, 44100, 196);
    const b = synthesizeStarterBreakcoreStereo(6.5, 44100, 196);
    expect(a.mono.length).toBe(Math.floor(6.5 * 44100));
    expect(Buffer.compare(Buffer.from(a.mono.buffer), Buffer.from(b.mono.buffer))).toBe(0);

    const spec = analyzeBreakcorePcm(a.mono, 44100, 60, 160);
    expect(validate(AudioAnalysisSpec, spec)).toEqual([]);
    expect(spec.duration).toBeCloseTo(6.5, 2);
    expect(spec.envelopes.sub.length).toBe(spec.envelopes.snare.length);
    expect(spec.envelopes.snare.length).toBeGreaterThanOrEqual(380);
    // 1.48s impact crash + 4.2..6.5s 196 BPM Amen drum transients
    expect(spec.transients.length).toBeGreaterThanOrEqual(8);
    expect(spec.transients.some((t) => Math.abs(t.t - 1.48) < 0.08)).toBe(true);
    expect(spec.transients.filter((t) => t.t >= 4.18).length).toBeGreaterThanOrEqual(6);
  });

  it('encodes 16-bit stereo WAV and round-trips through system ffmpeg when available', () => {
    const synth = synthesizeStarterBreakcoreStereo(2.2, 44100, 77);
    const wav = encodeStereoWav16(synth.left, synth.right, 44100);
    expect(Buffer.from(wav.subarray(0, 4)).toString('ascii')).toBe('RIFF');

    const ffmpeg = resolveFfmpegPath();
    if (!ffmpeg) return;
    const tmp = join(REPO, '.tools', 'tmp', 'audio-test');
    mkdirSync(tmp, { recursive: true });
    try {
      const wavPath = join(tmp, 'test.wav');
      writeFileSync(wavPath, wav);
      const fromFfmpeg = analyzeAudioFile(wavPath, { ffmpegPath: ffmpeg });
      expect(validate(AudioAnalysisSpec, fromFfmpeg)).toEqual([]);
      expect(fromFfmpeg.duration).toBeCloseTo(2.2, 2);
      expect(fromFfmpeg.transients.some((t) => Math.abs(t.t - 1.48) < 0.08)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('pure-TS exact 2D Euclidean distance dome', () => {
  it('computes zero on background, positive dome peak at silhouette centre, and deterministic output', () => {
    const W = 32, H = 40;
    const mask = new Uint8Array(W * H);
    for (let y = 6; y < 34; y++) {
      for (let x = 8; x < 24; x++) mask[y * W + x] = 255;
    }
    const dome = silhouetteDistanceDome(mask, W, H);
    expect(dome[0]).toBe(0);
    expect(dome[6 * W + 8]).toBeGreaterThan(0);
    expect(dome[20 * W + 16]).toBeGreaterThan(dome[6 * W + 8]);
    expect(dome[20 * W + 16]).toBeGreaterThan(200);
    expect(Array.from(silhouetteDistanceDome(mask, W, H))).toEqual(Array.from(dome));
    void existsSync;
    void decodePng;
  });
});
