import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { fftRadix2InPlace } from '../../sfx-foley/src/music/engine/inst/wavetableBank.ts';
import { decodePcmWav } from '../src/music/wavReader.ts';
import {
  buildPaeoniaPullSheet, PAEONIA_CLIMAX_FRAME, PAEONIA_VACUUM_FRAME, renderPaeoniaScore,
} from '../src/film/paeoniaTenebraeScore.ts';

const hash = (wav: Uint8Array) => createHash('sha256').update(wav).digest('hex');
let audio: ReturnType<typeof renderPaeoniaScore>;

beforeAll(() => {
  audio = renderPaeoniaScore();
}, 60_000);

describe('Paeonia Tenebrae S-B1 score', () => {
  it('pulls 13 of 15 capabilities from the vault', () => {
    const sheet = buildPaeoniaPullSheet();
    expect(sheet.ok).toBe(true);
    expect(sheet.vault_hits).toHaveLength(13);
    expect(sheet.bespoke).toHaveLength(2);
    expect(sheet.stagingPct).toBeGreaterThanOrEqual(80);
  });

  it('renders exactly eight bars as 48 kHz stereo PCM24', () => {
    const wav = decodePcmWav(audio.wav24);
    expect([wav.left.length, wav.right.length]).toEqual([1_152_000, 1_152_000]);
    expect([wav.sampleRate, wav.channels, wav.bitsPerSample]).toEqual([48_000, 2, 24]);
  });

  it('repeats the WAV SHA-256', () => {
    expect(hash(audio.wav24)).toBe('0b7787ecbbcb20964ff387a5e3e4d40255f58da2bb73b00816ee705a513b5827');
    expect(hash(renderPaeoniaScore().wav24)).toBe(hash(audio.wav24));
  }, 60_000);

  it('holds exact silence over the eight frames before the impact', () => {
    for (const channel of [audio.left, audio.right]) {
      expect(channel.subarray(PAEONIA_VACUUM_FRAME * 800, PAEONIA_CLIMAX_FRAME * 800).every((x) => x === 0)).toBe(true);
    }
  });

  it('keeps broadband hiss out of the sustained music', () => {
    const wav = decodePcmWav(audio.wav24);
    const size = 8192;
    const window = Float64Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / size));
    for (const channel of [wav.left, wav.right]) {
      for (let frame = 30; frame < 1410; frame += 12) {
        // Skip the recorded gestures and the start of their chamber bloom.
        if ((frame >= 84 && frame <= 108) || (frame >= 960 && frame <= 1020)) continue;
        const re = window.map((gain, i) => gain * channel[frame * 800 + i]);
        const im = new Float64Array(size);
        fftRadix2InPlace(re, im, false);
        const power = re.subarray(0, size / 2).map((value, i) => value ** 2 + im[i] ** 2);
        const total = power.reduce((sum, value) => sum + value, 0);
        for (const [low, high] of [[6000, 8000], [8000, 17500], [17500, 20100]]) {
          const band = power.slice(Math.ceil(low * size / wav.sampleRate), Math.floor(high * size / wav.sampleRate) + 1);
          // Ignore narrow bell and piano peaks. The remaining bins measure the broadband floor.
          const floor = band.sort().subarray(0, band.length - 48).reduce((sum, value) => sum + value, 0);
          expect(floor / Math.max(total, 1e-20), `frame ${frame}, ${low}–${high} Hz`).toBeLessThan(.003);
        }
      }
    }
  });

  it('puts the largest delivered peak on F990', () => {
    let peak = 0;
    let peakSample = 0;
    for (let i = 0; i < audio.left.length; i++) {
      const amplitude = Math.max(Math.abs(audio.left[i]), Math.abs(audio.right[i]));
      if (amplitude > peak) {
        peak = amplitude;
        peakSample = i;
      }
    }
    expect(Math.floor(peakSample / 800)).toBe(990);
  });

  it('provides normalized RMS and onset envelopes on the frame clock', () => {
    for (const envelope of [audio.frameRms, audio.frameTransient]) {
      expect(envelope).toHaveLength(1440);
      expect(envelope.every((x) => x >= 0 && x <= 1)).toBe(true);
      expect(envelope.subarray(982, 990).every((x) => x === 0)).toBe(true);
      expect(Math.max(...envelope)).toBe(1);
    }
    expect(audio.frameTransient[990]).toBe(1);
  });
});
