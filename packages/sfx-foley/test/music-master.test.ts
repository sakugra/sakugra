/**
 * Phase 1 Slice V3 (`music-master`) verification suite:
 *  - EBU Tech 3341 cases 1-4 (BS.1770-4 integrated loudness & two-pass gating)
 *  - EBU Tech 3341 cases 15-19 (4x oversampled true-peak inter-sample overs)
 *  - Nearest-rank LRA and 400 ms momentary spread
 *  - Canonical s24le PCM / 24-bit WAV round-trip and seeded 16-bit TPDF WAV determinism
 *  - Canonical PCM hashing and bar-level Merkle tree edit-locality proofs
 *  - Master Chain v2 (`master` and `social` profiles) and stem null test (<= -90 dBFS)
 */
import {
  PI,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  SQRT2,
  TAU,
  cos,
  pow,
  sha256Hex,
  sin,
  utf8,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  computeBarMerkleTree,
  decodePcmS24le,
  diffBarMerkle,
  encodePcmS24le,
  encodeWav16StereoTpdf,
  encodeWav24Stereo,
  hashCanonicalPcm24,
  masterChainV2,
  measureIntegratedLufsV2,
  measureLoudnessV2,
  measureTruePeakDbtpV2,
  stemNullTestDbfs,
} from '../src/music/engine/master/index.ts';

function dbToAmp(db: number): number {
  return pow(10, db / 20);
}

/** Generate a stereo sine wave at `freqHz` with peak amplitude `amp` and optional smooth edge fades. */
function makeStereoSine(
  freqHz: number,
  amp: number,
  frames: number,
  phaseRad = 0,
  fadeSamples = 0,
  sampleRate = SAMPLE_RATE,
): { l: Float64Array; r: Float64Array } {
  const l = new Float64Array(frames);
  const r = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let env = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) env = 0.5 - 0.5 * cos((PI * i) / fadeSamples);
      else if (i >= frames - fadeSamples) env = 0.5 - 0.5 * cos((PI * (frames - 1 - i)) / fadeSamples);
    }
    const s = env * amp * sin((TAU * freqHz * i) / sampleRate + phaseRad);
    l[i] = s;
    r[i] = s;
  }
  return { l, r };
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) out += String.fromCharCode(bytes[start + i]);
  return out;
}

describe('EBU Tech 3341 BS.1770-4 integrated loudness (cases 1-4)', () => {
  it('case 1: 1 kHz stereo sine at -23.0 dBFS measures -23.0 LUFS within +-0.1 LU', () => {
    const { l, r } = makeStereoSine(1000, dbToAmp(-23.0), SAMPLE_RATE * 5);
    const lufs = measureIntegratedLufsV2(l, r, SAMPLE_RATE);
    expect(Math.abs(lufs - -23.0)).toBeLessThanOrEqual(0.1);
  });

  it('case 2: 1 kHz stereo sine at -33.0 dBFS measures -33.0 LUFS within +-0.1 LU', () => {
    const { l, r } = makeStereoSine(1000, dbToAmp(-33.0), SAMPLE_RATE * 5);
    const lufs = measureIntegratedLufsV2(l, r, SAMPLE_RATE);
    expect(Math.abs(lufs - -33.0)).toBeLessThanOrEqual(0.1);
  });

  it('case 3: 1 kHz stereo sine at -14.0 dBFS measures -14.0 LUFS within +-0.1 LU', () => {
    const { l, r } = makeStereoSine(1000, dbToAmp(-14.0), SAMPLE_RATE * 5);
    const lufs = measureIntegratedLufsV2(l, r, SAMPLE_RATE);
    expect(Math.abs(lufs - -14.0)).toBeLessThanOrEqual(0.1);
  });

  it('case 4: 50% duty cycle burst with gated silence and relative-gated quiet floor holds -23.0 LUFS', () => {
    // Part A: 10 s at -23.0 dBFS + 10 s digital silence (50% duty cycle; ungated RMS would be -26.0 dB)
    const half = SAMPLE_RATE * 10;
    const total = half * 2;
    const lA = new Float64Array(total);
    const rA = new Float64Array(total);
    const amp23 = dbToAmp(-23.0);
    for (let i = 0; i < half; i++) {
      const s = amp23 * sin((TAU * 1000 * i) / SAMPLE_RATE);
      lA[i] = s;
      rA[i] = s;
    }
    const lufsSilence = measureIntegratedLufsV2(lA, rA, SAMPLE_RATE);
    expect(Math.abs(lufsSilence - -23.0)).toBeLessThanOrEqual(0.1);

    // Part B: 10 s at -23.0 dBFS + 10 s at -36.0 dBFS (-13 LU below loud section, rejected by -10 LU relative gate)
    const lB = new Float64Array(total);
    const rB = new Float64Array(total);
    const amp36 = dbToAmp(-36.0);
    for (let i = 0; i < total; i++) {
      const amp = i < half ? amp23 : amp36;
      const s = amp * sin((TAU * 1000 * i) / SAMPLE_RATE);
      lB[i] = s;
      rB[i] = s;
    }
    const lufsRelGated = measureIntegratedLufsV2(lB, rB, SAMPLE_RATE);
    expect(Math.abs(lufsRelGated - -23.0)).toBeLessThanOrEqual(0.1);

    // Pure silence returns -70 LUFS floor
    const silent = new Float64Array(SAMPLE_RATE);
    expect(measureIntegratedLufsV2(silent, silent, SAMPLE_RATE)).toBe(-70);
  });

  it('measures nearest-rank LRA and 400 ms spread accurately on dynamic two-level signals', () => {
    const half = SAMPLE_RATE * 5;
    const total = half * 2;
    const l = new Float64Array(total);
    const r = new Float64Array(total);
    const ampQuiet = dbToAmp(-26.0);
    const ampLoud = dbToAmp(-12.0);
    for (let i = 0; i < total; i++) {
      const amp = i < half ? ampQuiet : ampLoud;
      const s = amp * sin((TAU * 1000 * i) / SAMPLE_RATE);
      l[i] = s;
      r[i] = s;
    }
    const m = measureLoudnessV2(l, r, SAMPLE_RATE);
    expect(m.lraLu).toBeGreaterThan(12.5);
    expect(m.lraLu).toBeLessThan(15.5);
    expect(m.spread400Db).toBeGreaterThan(13.0);
    expect(m.spread400Db).toBeLessThan(15.0);

    // Constant tone has near-zero LRA and spread
    const steady = makeStereoSine(1000, dbToAmp(-18.0), SAMPLE_RATE * 5);
    const ms = measureLoudnessV2(steady.l, steady.r, SAMPLE_RATE);
    expect(ms.lraLu).toBeLessThan(0.1);
    expect(ms.spread400Db).toBeLessThan(0.1);
  });
});

describe('EBU Tech 3341 true-peak inter-sample overs (cases 15-19)', () => {
  it('case 15: fs/4 (12 kHz) at pi/4 phase detects +3.01 dB inter-sample peak within +-0.3 dB', () => {
    // Sample peak = 0.7071 (-3.01 dBFS), analytical true peak = 1.0 (0.0 dBTP)
    const { l, r } = makeStereoSine(12000, 1.0, 4096, PI / 4, 64);
    let maxSample = 0;
    for (let i = 0; i < l.length; i++) maxSample = Math.max(maxSample, Math.abs(l[i]));
    expect(maxSample).toBeCloseTo(1 / SQRT2, 3);
    const tp = measureTruePeakDbtpV2(l, r);
    expect(Math.abs(tp - 0.0)).toBeLessThanOrEqual(0.3);

    // Even un-faded hard edge stays within +-0.3 dB
    const hard = makeStereoSine(12000, 1.0, 4096, PI / 4, 0);
    expect(Math.abs(measureTruePeakDbtpV2(hard.l, hard.r) - 0.0)).toBeLessThanOrEqual(0.3);
  });

  it('case 16: fs/4 (12 kHz) at pi/4 phase, -6.0 dBTP analytical peak', () => {
    const { l, r } = makeStereoSine(12000, dbToAmp(-6.0), 4096, PI / 4, 64);
    const tp = measureTruePeakDbtpV2(l, r);
    expect(Math.abs(tp - -6.0)).toBeLessThanOrEqual(0.3);
  });

  it('case 17: fs/4 (12 kHz) at pi/4 phase, full-scale samples (+3.01 dBTP inter-sample over)', () => {
    const { l, r } = makeStereoSine(12000, SQRT2, 4096, PI / 4, 64);
    const tp = measureTruePeakDbtpV2(l, r);
    expect(Math.abs(tp - 3.0103)).toBeLessThanOrEqual(0.3);
  });

  it('case 18: fs/8 (6 kHz) at pi/8 phase detects +0.69 dB inter-sample peak within +-0.3 dB', () => {
    const { l, r } = makeStereoSine(6000, 1.0, 4096, PI / 8, 64);
    const tp = measureTruePeakDbtpV2(l, r);
    expect(Math.abs(tp - 0.0)).toBeLessThanOrEqual(0.3);
  });

  it('case 19: fs/6 (8 kHz) at phase 0 detects +1.25 dB inter-sample peak within +-0.3 dB', () => {
    const { l, r } = makeStereoSine(8000, 1.0, 4096, 0, 64);
    const tp = measureTruePeakDbtpV2(l, r);
    expect(Math.abs(tp - 0.0)).toBeLessThanOrEqual(0.3);
  });
});

describe('Canonical 24-bit PCM, 24-bit WAV, and seeded 16-bit TPDF WAV', () => {
  it('round-trips s24le PCM with < 1e-6 error and exact byte sizing', () => {
    const frames = 2048;
    const l = new Float64Array(frames);
    const r = new Float64Array(frames);
    l[0] = 0;
    r[0] = 0;
    l[1] = 1;
    r[1] = -1;
    l[2] = 1.5; // should clamp to +1
    r[2] = -2.0; // should clamp to -1
    for (let i = 3; i < frames; i++) {
      l[i] = sin((TAU * 431 * i) / SAMPLE_RATE);
      r[i] = cos((TAU * 997 * i) / SAMPLE_RATE) * 0.75;
    }

    const pcm = encodePcmS24le(l, r);
    expect(pcm.length).toBe(frames * 6);

    const decoded = decodePcmS24le(pcm);
    expect(decoded.l.length).toBe(frames);
    expect(decoded.r.length).toBe(frames);
    expect(decoded.l[0]).toBe(0);
    expect(decoded.r[0]).toBe(0);
    expect(decoded.l[1]).toBe(1);
    expect(decoded.r[1]).toBe(-1);
    expect(decoded.l[2]).toBe(1);
    expect(decoded.r[2]).toBe(-1);

    let maxErr = 0;
    for (let i = 3; i < frames; i++) {
      maxErr = Math.max(maxErr, Math.abs(decoded.l[i] - l[i]), Math.abs(decoded.r[i] - r[i]));
    }
    expect(maxErr).toBeLessThan(1e-6);
  });

  it('writes a valid 24-bit stereo RIFF/WAVE header matching encodePcmS24le', () => {
    const { l, r } = makeStereoSine(440, 0.5, 1024);
    const wav = encodeWav24Stereo(l, r, SAMPLE_RATE);
    const pcm = encodePcmS24le(l, r);
    expect(wav.length).toBe(44 + pcm.length);

    const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(readAscii(wav, 0, 4)).toBe('RIFF');
    expect(dv.getUint32(4, true)).toBe(36 + pcm.length);
    expect(readAscii(wav, 8, 8)).toBe('WAVEfmt ');
    expect(dv.getUint32(16, true)).toBe(16);
    expect(dv.getUint16(20, true)).toBe(1);
    expect(dv.getUint16(22, true)).toBe(2);
    expect(dv.getUint32(24, true)).toBe(SAMPLE_RATE);
    expect(dv.getUint32(28, true)).toBe(SAMPLE_RATE * 6);
    expect(dv.getUint16(32, true)).toBe(6);
    expect(dv.getUint16(34, true)).toBe(24);
    expect(readAscii(wav, 36, 4)).toBe('data');
    expect(dv.getUint32(40, true)).toBe(pcm.length);
    expect(wav.subarray(44)).toEqual(pcm);
  });

  it('produces deterministic seeded 16-bit TPDF WAV (same seed identical, different seed differs in LSBs)', () => {
    const { l, r } = makeStereoSine(440, 0.25, 2048);
    const wavA1 = encodeWav16StereoTpdf(l, r, 1414, SAMPLE_RATE);
    const wavA2 = encodeWav16StereoTpdf(l, r, 1414, SAMPLE_RATE);
    const wavB = encodeWav16StereoTpdf(l, r, 9999, SAMPLE_RATE);

    expect(wavA1.length).toBe(44 + 2048 * 4);
    expect(wavA1).toEqual(wavA2);

    const dv = new DataView(wavA1.buffer, wavA1.byteOffset, wavA1.byteLength);
    expect(dv.getUint16(32, true)).toBe(4);
    expect(dv.getUint16(34, true)).toBe(16);
    expect(dv.getUint32(28, true)).toBe(SAMPLE_RATE * 4);

    // Different seed must differ in LSBs only (max diff <= 2 LSBs)
    const dvB = new DataView(wavB.buffer, wavB.byteOffset, wavB.byteLength);
    let diffCount = 0;
    let maxLsbDiff = 0;
    for (let i = 0; i < 2048 * 2; i++) {
      const a = dv.getInt16(44 + i * 2, true);
      const b = dvB.getInt16(44 + i * 2, true);
      const d = Math.abs(a - b);
      if (d > 0) diffCount++;
      if (d > maxLsbDiff) maxLsbDiff = d;
    }
    expect(diffCount).toBeGreaterThan(100);
    expect(maxLsbDiff).toBeLessThanOrEqual(2);
  });
});

describe('Canonical PCM hashing and bar-level Merkle tree', () => {
  it('hashes canonical s24le PCM deterministically and detects 1-LSB edits', () => {
    const { l, r } = makeStereoSine(220, 0.4, 4800);
    const h1 = hashCanonicalPcm24(l, r, SAMPLE_RATE);
    const h2 = hashCanonicalPcm24(l, r, SAMPLE_RATE);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);

    const lMod = l.slice();
    lMod[100] += 1 / 8388607;
    const hMod = hashCanonicalPcm24(lMod, r, SAMPLE_RATE);
    expect(hMod).not.toBe(h1);

    const hRate = hashCanonicalPcm24(l, r, 44100);
    expect(hRate).not.toBe(h1);
  });

  it('proves edit locality: editing bar 3 of music changes only music:3 leaf', () => {
    const barSamples = 4800; // 100 ms bar for fast unit test
    const numBars = 6;
    const total = barSamples * numBars;
    const barBoundaries = Array.from({ length: numBars + 1 }, (_, b) => b * barSamples);

    const drums = makeStereoSine(90, 0.3, total);
    const bass = makeStereoSine(55, 0.35, total);
    const music = makeStereoSine(440, 0.25, total);

    // Object insertion order must not affect tree or root
    const treeA = computeBarMerkleTree({ music, drums, bass }, barBoundaries, SAMPLE_RATE);
    const treeB = computeBarMerkleTree({ drums, bass, music }, barBoundaries, SAMPLE_RATE);
    expect(treeA.chunk).toBe('bar');
    expect(treeA.leaves.length).toBe(3 * numBars);
    expect(treeA).toEqual(treeB);
    expect(diffBarMerkle(treeA, treeB)).toEqual([]);

    // Edit ONLY bar 3 of stem 'music'
    const musicEdited = { l: music.l.slice(), r: music.r.slice() };
    musicEdited.l[3 * barSamples + 123] += 0.05;

    const treeEdited = computeBarMerkleTree(
      { drums, bass, music: musicEdited },
      barBoundaries,
      SAMPLE_RATE,
    );

    expect(treeEdited.root).not.toBe(treeA.root);
    expect(diffBarMerkle(treeA, treeEdited)).toEqual(['music:3']);

    // Verify every drums & bass leaf and music bars 0,1,2,4,5 stayed byte-identical
    for (let i = 0; i < treeA.leaves.length; i++) {
      const prevLeaf = treeA.leaves[i];
      const nextLeaf = treeEdited.leaves[i];
      expect(nextLeaf.stemId).toBe(prevLeaf.stemId);
      expect(nextLeaf.bar).toBe(prevLeaf.bar);
      if (prevLeaf.stemId === 'music' && prevLeaf.bar === 3) {
        expect(nextLeaf.hash).not.toBe(prevLeaf.hash);
      } else {
        expect(nextLeaf.hash).toBe(prevLeaf.hash);
      }
    }
  });

  it('handles empty leaf sets and odd leaf counts deterministically', () => {
    const emptyTree = computeBarMerkleTree({}, [0, 4800], SAMPLE_RATE);
    expect(emptyTree.leaves).toEqual([]);
    expect(emptyTree.root).toBe(sha256Hex(utf8('sakugra.merkle.empty/1')));

    const single = makeStereoSine(330, 0.2, 4800 * 3);
    const oddTree = computeBarMerkleTree({ lead: single }, [0, 4800, 9600, 14400], SAMPLE_RATE);
    expect(oddTree.leaves).toHaveLength(3);
    expect(oddTree.root).toHaveLength(64);
  });
});

describe('Master Chain v2 and stem null test', () => {
  /** Build a 4-second dynamic multi-stem fixture with DC offset, wide 60 Hz sub, transients, and 18 kHz air. */
  function buildDynamicPremaster(): {
    stems: { l: Float64Array; r: Float64Array }[];
    premaster: { l: Float64Array; r: Float64Array };
  } {
    const n = SAMPLE_RATE * 4;
    const subL = new Float64Array(n);
    const subR = new Float64Array(n);
    const midL = new Float64Array(n);
    const midR = new Float64Array(n);
    const airL = new Float64Array(n);
    const airR = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      // Dynamic envelope: quiet first 2 s, louder climax in second 2 s with transient hits
      const sectionGain = t < 2.0 ? 0.15 : 0.65;
      const hitPhase = t % 0.5;
      const transient = hitPhase < 0.02 ? 0.85 * (1 - hitPhase / 0.02) : 0;

      // Wide 60 Hz sub (inverted phase R to test mono folding!) + artificial DC offset +0.04
      const subTone = sin(TAU * 60 * t) * 0.12 * sectionGain;
      subL[i] = subTone + 0.04;
      subR[i] = -subTone * 0.5 + 0.04;

      // Mid musical tone + transients
      const midTone = (sin(TAU * 440 * t) * 0.3 + sin(TAU * 880 * t) * 0.15) * (sectionGain + transient);
      midL[i] = midTone;
      midR[i] = midTone * 0.9;

      // 18 kHz air tone (to verify social 16 kHz LPF attenuation)
      const airTone = sin(TAU * 18000 * t) * 0.08 * sectionGain;
      airL[i] = airTone;
      airR[i] = -airTone;
    }

    const premasterL = new Float64Array(n);
    const premasterR = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      premasterL[i] = subL[i] + midL[i] + airL[i];
      premasterR[i] = subR[i] + midR[i] + airR[i];
    }

    return {
      stems: [
        { l: subL, r: subR },
        { l: midL, r: midR },
        { l: airL, r: airR },
      ],
      premaster: { l: premasterL, r: premasterR },
    };
  }

  it('passes stemNullTestDbfs <= -90 dBFS on lossless sum and flags mismatched premaster', () => {
    const { stems, premaster } = buildDynamicPremaster();
    const nullDb = stemNullTestDbfs(stems, premaster);
    expect(nullDb).toBeLessThanOrEqual(-90);

    const broken = { l: premaster.l.map((v) => v * 0.9), r: premaster.r.slice() };
    expect(stemNullTestDbfs(stems, broken)).toBeGreaterThan(-60);
  });

  it('masters to -14.0 +-0.5 LUFS, <= -1.0 dBTP (master) and <= -2.2 dBTP (social), with identical repeat pcmSha256', () => {
    const { premaster } = buildDynamicPremaster();
    const expectedFrames = Math.ceil(premaster.l.length / SAMPLES_PER_FRAME);

    const master1 = masterChainV2(premaster, { profile: 'master', targetLufs: -14.0, bits: 24 });
    const master2 = masterChainV2(premaster, { profile: 'master', targetLufs: -14.0, bits: 24 });

    // Repeat render produces identical canonical PCM hash and WAV bytes
    expect(master1.pcmSha256).toBe(master2.pcmSha256);
    expect(master1.wav24).toEqual(master2.wav24);
    expect(master1.wav16).toBeUndefined();

    // Loudness and true-peak ceilings
    expect(Math.abs(master1.metrics.lufsI - -14.0)).toBeLessThanOrEqual(0.5);
    expect(master1.metrics.truePeakDbtp).toBeLessThanOrEqual(-1.0);
    expect(master1.metrics.limiterGrPerFrameDb.length).toBe(expectedFrames);
    expect(master1.metrics.maxGrDb).toBeGreaterThanOrEqual(master1.metrics.p95GrDb);
    expect(master1.metrics.p95GrDb).toBeGreaterThanOrEqual(0);

    // DC offset removed (<= 0.001 per channel)
    let meanL = 0;
    let meanR = 0;
    for (let i = 0; i < master1.l.length; i++) {
      meanL += master1.l[i];
      meanR += master1.r[i];
    }
    expect(Math.abs(meanL / master1.l.length)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(meanR / master1.r.length)).toBeLessThanOrEqual(0.001);

    // Social profile: <= -2.2 dBTP, -14.0 +-0.5 LUFS, delivery wav16 emitted, 18 kHz attenuated by 16 kHz LPF
    const social = masterChainV2(premaster, {
      profile: 'social',
      targetLufs: -14.0,
      bits: 16,
      seed: 1414,
    });
    expect(Math.abs(social.metrics.lufsI - -14.0)).toBeLessThanOrEqual(0.5);
    expect(social.metrics.truePeakDbtp).toBeLessThanOrEqual(-2.2);
    expect(social.wav16).toBeDefined();
    expect(social.wav16?.length).toBe(44 + premaster.l.length * 4);

    // Verify social 16 kHz LPF attenuates 18 kHz side energy relative to master
    const measure18kAmp = (bufL: Float64Array, bufR: Float64Array): number => {
      let re = 0;
      let im = 0;
      const start = SAMPLE_RATE * 2;
      const len = bufL.length - start;
      for (let i = start; i < bufL.length; i++) {
        const side = 0.5 * (bufL[i] - bufR[i]);
        const a = (TAU * 18000 * i) / SAMPLE_RATE;
        re += side * cos(a);
        im += side * sin(a);
      }
      return (2 * Math.sqrt(re * re + im * im)) / len;
    };
    expect(measure18kAmp(social.l, social.r)).toBeLessThan(measure18kAmp(master1.l, master1.r) * 0.7);
  });

  it('folds sub-bass side energy below 120 Hz cleanly to mono', () => {
    // Pure anti-phase 60 Hz sine (100% side energy, 0% mid energy) + 1 kHz mid reference
    const n = SAMPLE_RATE * 2;
    const l = new Float64Array(n);
    const r = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const subSide = 0.25 * sin((TAU * 60 * i) / SAMPLE_RATE);
      const midRef = 0.15 * sin((TAU * 1000 * i) / SAMPLE_RATE);
      l[i] = midRef + subSide;
      r[i] = midRef - subSide;
    }
    const mastered = masterChainV2({ l, r }, { profile: 'master', monoBelowHz: 120 });

    // Measure remaining 60 Hz side energy in steady-state second half via DFT bin correlation
    let re = 0;
    let im = 0;
    const start = SAMPLE_RATE;
    const len = n - start;
    for (let i = start; i < n; i++) {
      const side = 0.5 * (mastered.l[i] - mastered.r[i]);
      const angle = (TAU * 60 * i) / SAMPLE_RATE;
      re += side * cos(angle);
      im += side * sin(angle);
    }
    const side60Amp = (2 * Math.sqrt(re * re + im * im)) / len;
    // LR4 HPF at 120 Hz attenuates 60 Hz by ~24 dB (factor < 0.08 relative to input)
    expect(side60Amp).toBeLessThan(0.03);
  });
});
