import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { createWallStreetLightspeedCinemaDoc } from '../../cinema-gpu/src/presets.ts';
import {
  FOLEY_SAMPLE_RATE,
  applyStereoSpaceReverb,
  getAcousticSpaceIr,
  renderAndMasterCinemaAudio,
  synthesizeFoleyCueMono,
} from '../src/index.ts';

const VENDOR_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'cc0');

function bandEnergy(samples: Float32Array, fLow: number, fHigh: number, sr = FOLEY_SAMPLE_RATE): number {
  // Goertzel multi-bin energy probe across [fLow..fHigh]
  const bins = 8;
  let total = 0;
  const n = Math.min(samples.length, 4096);
  for (let b = 0; b < bins; b++) {
    const freq = fLow + ((fHigh - fLow) * b) / Math.max(1, bins - 1);
    const k = Math.round((n * freq) / sr);
    const w = (2 * Math.PI * k) / n;
    const coeff = 2 * Math.cos(w);
    let s0 = 0, s1 = 0, s2 = 0;
    for (let i = 0; i < n; i++) {
      s0 = samples[i] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    total += (s1 * s1 + s2 * s2 - coeff * s1 * s2) / (n * n);
  }
  return total / bins;
}

describe('@sakugra/sfx-foley: CC0 bank integrity, broadband spectra, round-robin, reverse-shatter & -14 LUFS master', () => {
  it('verifies VENDOR.json SHA-256 hashes and < 1.5 MB compact offline size', () => {
    const manifest = JSON.parse(readFileSync(join(VENDOR_DIR, 'VENDOR.json'), 'utf8')) as {
      license: string;
      totalBytes: number;
      files: { file: string; bytes: number; sha256: string }[];
    };
    expect(manifest.license).toBe('CC0-1.0');
    expect(manifest.totalBytes).toBeLessThan(1.5 * 1024 * 1024);
    expect(manifest.files.length).toBeGreaterThanOrEqual(5);
    for (const f of manifest.files) {
      const bytes = new Uint8Array(readFileSync(join(VENDOR_DIR, f.file)));
      expect(bytes.byteLength).toBe(f.bytes);
      expect(sha256Hex(bytes)).toBe(f.sha256);
    }
  });

  it('produces broadband sub + mid crack + 8-15 kHz air energy, +-45c round-robin variation, and simTime reverse playback', () => {
    const shatter = synthesizeFoleyCueMono(
      { id: 'g1', kind: 'glass_shatter_heavy', startSec: 1.0, gainDb: 0, pan: 0 },
      0,
    );
    const lowE = bandEnergy(shatter.samples, 45, 140);
    const midE = bandEnergy(shatter.samples, 1400, 5200);
    const airE = bandEnergy(shatter.samples, 8500, 14500);
    expect(lowE).toBeGreaterThan(1e-6);
    expect(midE).toBeGreaterThan(1e-6);
    expect(airE).toBeGreaterThan(1e-7);

    // Round-robin micro-variation: consecutive watch ticks differ in pitch/waveform!
    const t0 = synthesizeFoleyCueMono({ id: 't0', kind: 'watch_escapement_tick', startSec: 0, gainDb: 0, pan: 0 }, 0);
    const t1 = synthesizeFoleyCueMono({ id: 't1', kind: 'watch_escapement_tick', startSec: 0.5, gainDb: 0, pan: 0 }, 1);
    expect(t0.pitchCentsApplied).not.toBe(t1.pitchCentsApplied);
    let tickDiff = 0;
    for (let i = 0; i < t0.samples.length; i++) tickDiff += Math.abs(t0.samples[i] - t1.samples[i]);
    expect(tickDiff).toBeGreaterThan(1.0);

    // Reverse-playback sync when followTimeWarp spans a negative-rate rewind window
    const rewound = synthesizeFoleyCueMono(
      { id: 'rev', kind: 'glass_shatter_heavy', startSec: 5.5, gainDb: 0, pan: 0, followTimeWarp: true },
      0,
      { timeWarp: [{ t: 4.0, simTime: 4.2 }, { t: 6.5, simTime: 3.0 }] },
    );
    expect(rewound.reversed).toBe(true);

    // Convolution reverb keeps the full tail and decorrelates L/R in blasted_rock_tunnel
    const revStereo = applyStereoSpaceReverb(t0.samples, t0.samples, 'blasted_rock_tunnel');
    expect(revStereo.left.length).toBe(t0.samples.length + getAcousticSpaceIr('blasted_rock_tunnel').left.length - 1);
    let diffEnergy = 0;
    for (let i = 0; i < revStereo.left.length; i++) {
      const d = revStereo.left[i] - revStereo.right[i];
      diffEnergy += d * d;
    }
    expect(diffEnergy).toBeGreaterThan(1e-5);
  });

  it('masters a full Wall Street vs. Speed of Light cinema mix to -14 LUFS and <= -0.95 dBTP true peak', () => {
    const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 6.0 });
    const master = renderAndMasterCinemaAudio(doc);
    expect(master.sampleRate).toBe(48000);
    expect(master.cuesRendered).toBe(doc.foleyCues.length);
    expect(master.integratedLufs).toBeGreaterThanOrEqual(-15.2);
    expect(master.integratedLufs).toBeLessThanOrEqual(-12.8);
    expect(master.truePeakDbTp).toBeLessThanOrEqual(-0.95);
    expect(master.wavBytes.byteLength).toBe(44 + Math.floor(6.0 * 48000) * 4);
  });
});
