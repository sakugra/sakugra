/**
 * Phase 4 Slice B (`music-p4-vault-tools`) comprehensive verification suite:
 *  - Atelier Sessions ingest CLI & deterministic 16-tap windowed-sinc 48 kHz resampler
 *  - Content-addressed local blob store with tamper/corruption detection
 *  - SFZ-subset compiler with strict +-300 cents anti-impersonation & license gates
 *  - Deterministic Float64 `samplerInstrument` (3 pitches x 2 velocities, loop crossfade, +-300c clamp)
 *  - Symbolic 7-token n-gram melodic similarity gate (transposition-invariant, rarity-weighted, never "cleared")
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  TAU,
  sha256Hex,
  sin,
  type CompiledNote,
  type NoteCtx,
  type Score,
} from '@sakugra/contracts';
import { samplerInstrument, type SamplerPatch } from '../../sfx-foley/src/music/engine/inst/sampler.ts';
import { composeScore, createBurinNocturneFixtureScore } from '../src/music/compose/index.ts';
import {
  buildSimilarityCorpusEntry,
  checkMelodicSimilarity,
  extractMelodicNgrams,
  extractMelodicTokens,
} from '../src/music/lint/similarityGate.ts';
import {
  EXCITER_MAX_BYTES,
  compileSfzSubset,
  createLocalBlobStore,
  encodeWav24Mono,
  ingestRecordingBuffer,
  parseAtelierCliArgs,
  resampleMonoSinc,
  validateAdmission,
} from '../src/music/vault/index.ts';
import { decodePcmWav } from '../src/music/wavReader.ts';

function encodeWav16(
  samplesL: Float64Array,
  sampleRate: number,
  samplesR?: Float64Array,
): Uint8Array {
  const channels = samplesR ? 2 : 1;
  const frames = samplesL.length;
  const blockAlign = channels * 2;
  const dataBytes = frames * blockAlign;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  dv.setUint32(4, 36 + dataBytes, true);
  out.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * blockAlign, true);
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, 16, true);
  out.set([0x64, 0x61, 0x74, 0x61], 36);
  dv.setUint32(40, dataBytes, true);
  for (let i = 0; i < frames; i++) {
    const qL = Math.max(-32768, Math.min(32767, Math.round(samplesL[i] * 32767)));
    const off = 44 + i * blockAlign;
    dv.setInt16(off, qL, true);
    if (samplesR) {
      const qR = Math.max(-32768, Math.min(32767, Math.round(samplesR[i] * 32767)));
      dv.setInt16(off + 2, qR, true);
    }
  }
  return out;
}

function makeSineBuffer(freqHz: number, durationSec: number, sampleRate: number, amp = 0.6): Float64Array {
  const len = Math.round(durationSec * sampleRate);
  const out = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * sin((TAU * freqHz * i) / sampleRate);
  }
  return out;
}

function estimateFreqHzByZeroCrossings(buf: Float64Array, sampleRate: number): number {
  const start = Math.floor(buf.length * 0.15);
  const end = Math.floor(buf.length * 0.85);
  let crossings = 0;
  for (let i = start + 1; i < end; i++) {
    if (buf[i - 1] <= 0 && buf[i] > 0) crossings += 1;
  }
  return (crossings * sampleRate) / Math.max(1, end - start);
}

function hashFloat64(buf: Float64Array): string {
  return sha256Hex(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
}

function transposeScoreHero(score: Score, deltaSemis: number): Score {
  const heroIds = new Set(
    score.song.tracks.filter((t) => t.role === 'hero' || t.mixRole === 'lead').map((t) => t.id),
  );
  return {
    ...score,
    id: `${score.id}-t${deltaSemis}`,
    song: {
      ...score.song,
      sections: score.song.sections.map((sec) => ({
        ...sec,
        order: sec.order.map((entry) =>
          heroIds.has(entry.trackId)
            ? { ...entry, transpose: (entry.transpose ?? 0) + deltaSemis }
            : entry,
        ),
      })),
    },
  };
}

describe('Phase 4 Slice B: Atelier Sessions ingest & 48 kHz sinc resampler', () => {
  it('resamples a 44.1 kHz stereo WAV deterministically to canonical 48 kHz / 24-bit mono and satisfies <= 32 KB exciter cap', () => {
    const srcL = makeSineBuffer(440, 0.16, 44100, 0.65);
    const srcR = makeSineBuffer(440, 0.16, 44100, 0.45);
    const wav44 = encodeWav16(srcL, 44100, srcR);

    const meta = {
      id: 'audio.foley.burin_copper_tap',
      license: 'LicenseRef-Sakugra-Studio-Original',
      recordedDate: '2026-12-09',
      mic: 'small-diaphragm condenser, 15 cm off-axis',
      source: 'Atelier Sessions take 04 copper plate tap',
      provides: ['foley:burin_tap', 'exciter:copper_plate'],
      isExciter: true,
    } as const;

    const r1 = ingestRecordingBuffer(wav44, meta);
    const r2 = ingestRecordingBuffer(wav44, meta);

    expect(r1.ok).toBe(true);
    expect(r1.errors).toEqual([]);
    expect(r1.bytes).toBeLessThanOrEqual(EXCITER_MAX_BYTES);
    expect(r1.sha256).toBe(r2.sha256);
    expect(r1.durationMs).toBeGreaterThanOrEqual(155);
    expect(r1.durationMs).toBeLessThanOrEqual(165);

    const decoded = decodePcmWav(r1.wav24Mono);
    expect(decoded.sampleRate).toBe(48000);
    expect(decoded.channels).toBe(1);
    expect(decoded.bitsPerSample).toBe(24);
    expect(decoded.length).toBe(Math.round((srcL.length * 48000) / 44100));

    const freq = estimateFreqHzByZeroCrossings(decoded.mono, 48000);
    expect(Math.abs(freq - 440)).toBeLessThan(8);

    expect(r1.manifestEntry).not.toBeNull();
    expect(r1.manifestEntry!.origin).toBe('human_recording');
    expect(r1.manifestEntry!.license).toBe('LicenseRef-Sakugra-Studio-Original');
    expect(r1.manifestEntry!.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(r1.manifestEntry!.zero_ai_attestation.ai_generated_samples).toBe(0);
    expect(r1.manifestEntry!.sha256).toBe(r1.sha256);
    expect(r1.manifestEntry!.session_notes.recorded_date).toBe('2026-12-09');
  });

  it('admits CC0-1.0 recordings as origin cc0_recording and trims silence cleanly when requested', () => {
    const tone = makeSineBuffer(880, 0.08, 44100, 0.5);
    const padded = new Float64Array(4410 + tone.length + 4410);
    padded.set(tone, 4410);
    const wav = encodeWav16(padded, 44100);

    const res = ingestRecordingBuffer(wav, {
      id: 'audio.foley.brass_ping_cc0',
      license: 'CC0-1.0',
      recordedDate: '2026-11-20',
      mic: 'handheld stereo recorder, mono sum',
      source: 'Public domain studio archive item 104',
      provides: ['foley:brass_ping'],
      isExciter: true,
      trimSilence: true,
    });

    expect(res.ok).toBe(true);
    expect(res.manifestEntry?.origin).toBe('cc0_recording');
    expect(res.durationMs).toBeLessThan(120);
    expect(res.bytes).toBeLessThanOrEqual(EXCITER_MAX_BYTES);
  });

  it('hard-rejects CC-BY, NC, GPL, Philharmonia, commercial makers, missing session notes, and > 32 KB exciters', () => {
    const validBase = {
      id: 'audio.foley.paper_snap',
      license: 'CC0-1.0',
      recordedDate: '2026-12-09',
      mic: 'cardioid condenser',
      source: 'Atelier session 2',
      provides: ['foley:paper_snap'],
    };

    expect(validateAdmission({ ...validBase, license: 'CC-BY-4.0' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, license: 'CC-BY-SA-4.0' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, license: 'CC-BY-NC-4.0' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, license: 'GPL-3.0' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, license: 'AGPL-3.0' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, source: 'Philharmonia orchestra cello pizzicato' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, source: 'Sonatina symphonic strings' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, source: 'Salamander grand piano v3' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, source: 'Vintage Roland drum machine snap' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, id: 'audio.piano.steinway_c4' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, mic: '' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, source: '' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, recordedDate: '' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, recordedDate: '2026-02-30' }).ok).toBe(false);
    expect(validateAdmission({ ...validBase, provides: [] }).ok).toBe(false);

    // > 32 KB exciter rejection: 0.4 s @ 48 kHz / 24-bit mono = 57,644 bytes > 32,768 bytes.
    const longTone = makeSineBuffer(220, 0.4, 48000, 0.5);
    const longWav = encodeWav24Mono(longTone, 48000);
    const exciterFail = ingestRecordingBuffer(longWav, { ...validBase, isExciter: true });
    expect(exciterFail.ok).toBe(false);
    expect(exciterFail.errors.some((e) => e.includes('32768'))).toBe(true);
    expect(exciterFail.manifestEntry).toBeNull();
  });

  it('preserves waveform energy on 96 kHz -> 48 kHz downsampling and parses CLI arguments cleanly', () => {
    const hi = makeSineBuffer(1000, 0.05, 96000, 0.5);
    const down = resampleMonoSinc(hi, 96000, 48000);
    expect(down.length).toBe(Math.round(hi.length / 2));
    const freq = estimateFreqHzByZeroCrossings(down, 48000);
    expect(Math.abs(freq - 1000)).toBeLessThan(25);

    const parsed = parseAtelierCliArgs([
      '--in', 'raw.wav',
      '--out', 'out.wav',
      '--id', 'audio.foley.press_clunk',
      '--license', 'LicenseRef-Sakugra-Studio-Original',
      '--mic', 'dynamic vocal mic',
      '--source', 'Atelier session 1',
      '--date', '2026-12-09',
      '--provides', 'foley:press_clunk,exciter:iron_press',
      '--exciter',
      '--trim',
    ]);
    expect(parsed.inPath).toBe('raw.wav');
    expect(parsed.outPath).toBe('out.wav');
    expect(parsed.meta.isExciter).toBe(true);
    expect(parsed.meta.trimSilence).toBe(true);
    expect(parsed.meta.provides).toEqual(['foley:press_clunk', 'exciter:iron_press']);
  });
});

describe('Phase 4 Slice B: Content-addressed local blob store', () => {
  it('stores, reads, and verifies blobs atomically, and fails loudly on 1-byte disk corruption', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sakugra-blobstore-'));
    try {
      const store = createLocalBlobStore(dir);
      const payloadA = encodeWav24Mono(makeSineBuffer(330, 0.05, 48000, 0.5), 48000);
      const payloadB = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

      const putA = store.put(payloadA, {
        mime: 'audio/wav',
        license: 'CC0-1.0',
        originalName: 'tone_e4.wav',
      });
      const putB = store.put(payloadB);

      expect(putA.sha256).toBe(sha256Hex(payloadA));
      expect(putA.bytes).toBe(payloadA.byteLength);
      expect(putA.path).toContain(join('sha256', putA.sha256.slice(0, 2), `${putA.sha256}.bin`));
      expect(store.has(putA.sha256)).toBe(true);
      expect(store.has('0'.repeat(64))).toBe(false);
      expect(store.get('0'.repeat(64))).toBeNull();

      const gotA = store.get(putA.sha256);
      expect(gotA).not.toBeNull();
      expect(sha256Hex(gotA!)).toBe(putA.sha256);

      const okReport = store.verifyAll();
      expect(okReport.ok).toBe(true);
      expect(okReport.checked).toBe(2);
      expect(okReport.corrupted).toEqual([]);

      // Corrupt 1 byte on disk in payloadA.
      const diskBytes = new Uint8Array(readFileSync(putA.path));
      diskBytes[Math.floor(diskBytes.length / 2)] ^= 0x01;
      writeFileSync(putA.path, diskBytes);

      expect(() => store.get(putA.sha256)).toThrow(/integrity check failed/i);
      const badReport = store.verifyAll();
      expect(badReport.ok).toBe(false);
      expect(badReport.checked).toBe(2);
      expect(badReport.corrupted).toHaveLength(1);
      expect(badReport.corrupted[0].sha256).toBe(putA.sha256);
      expect(badReport.corrupted[0].actualSha256).not.toBe(putA.sha256);

      // Clean blob B still reads cleanly.
      expect(store.get(putB.sha256)).toEqual(payloadB);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Phase 4 Slice B: SFZ-subset compiler (+-300 cents & license gate)', () => {
  const VALID_SFZ = `
// Vetted CC0 upright felt kit subset
<control>
default_path=samples/

<group>
ampeg_attack=0.004
ampeg_decay=0.35
ampeg_sustain=70
ampeg_release=0.22
loop_mode=no_loop

<region> sample=upright_c4_soft.wav lokey=58 hikey=62 pitch_keycenter=60 lovel=0 hivel=79 volume=-2.5
<region> sample=upright_c4_hard.wav lokey=58 hikey=62 pitch_keycenter=60 lovel=80 hivel=127 volume=0
<region> sample=upright_f4_all.wav lokey=63 hikey=67 pitch_keycenter=f4 lovel=0 hivel=127 tune=-15
`;

  it('compiles a valid multi-region SFZ deterministically with canonical SHA-256', () => {
    const hashes = {
      'samples/upright_c4_soft.wav': 'a'.repeat(64),
      'samples/upright_c4_hard.wav': 'b'.repeat(64),
      'samples/upright_f4_all.wav': 'c'.repeat(64),
    };
    const m1 = compileSfzSubset(VALID_SFZ, {
      instrumentId: 'music.multisample.upright_felt_cc0',
      license: 'CC0-1.0',
      source: 'FreePats upright piano CC0 subset',
      blobHashes: hashes,
    });
    const m2 = compileSfzSubset(VALID_SFZ, {
      instrumentId: 'music.multisample.upright_felt_cc0',
      license: 'CC0-1.0',
      source: 'FreePats upright piano CC0 subset',
      blobHashes: hashes,
    });

    expect(m1.schema).toBe('sakugra.sfz-manifest/1');
    expect(m1.maxPitchShiftCents).toBe(300);
    expect(m1.regions).toHaveLength(3);
    expect(m1.manifestSha256).toBe(m2.manifestSha256);
    expect(m1.canonicalJson).toBe(m2.canonicalJson);
    expect(m1.regions[0].sample).toBe('samples/upright_c4_soft.wav');
    expect(m1.regions[0].blobSha256).toBe('a'.repeat(64));
    expect(m1.regions[2].pitch_keycenter).toBe(65); // f4 = MIDI 65
    expect(m1.regions[2].tune).toBe(-15);
    expect(m1.zero_ai_attestation.ai_generated_samples).toBe(0);
  });

  it('hard-rejects any region exceeding +-300 cents pitch shift (5 semitones = 500c, or tune overflow)', () => {
    const fiveSemisSfz = `
<region> sample=c4.wav lokey=60 hikey=65 pitch_keycenter=60 lovel=0 hivel=127
`;
    expect(() =>
      compileSfzSubset(fiveSemisSfz, {
        instrumentId: 'music.multisample.stretched_bad',
        license: 'CC0-1.0',
        source: 'Vetted CC0 test source',
      }),
    ).toThrow(/300 cents|anti-impersonation/i);

    const tuneOverflowSfz = `
<region> sample=c4.wav lokey=60 hikey=63 pitch_keycenter=60 tune=50
`;
    expect(() =>
      compileSfzSubset(tuneOverflowSfz, {
        instrumentId: 'music.multisample.tune_overflow',
        license: 'CC0-1.0',
        source: 'Vetted CC0 test source',
      }),
    ).toThrow(/300 cents|anti-impersonation/i);
  });

  it('hard-rejects CC-BY licenses, Philharmonia sources, and commercial maker names', () => {
    expect(() =>
      compileSfzSubset(VALID_SFZ, {
        instrumentId: 'music.multisample.bad_license',
        license: 'CC-BY-4.0' as 'CC0-1.0',
        source: 'External archive',
      }),
    ).toThrow(/rejected license|CC-BY/i);

    expect(() =>
      compileSfzSubset(VALID_SFZ, {
        instrumentId: 'music.multisample.bad_source',
        license: 'CC0-1.0',
        source: 'Philharmonia strings subset',
      }),
    ).toThrow(/Philharmonia/i);
  });
});

describe('Phase 4 Slice B: Deterministic Float64 samplerInstrument', () => {
  const ctx: NoteCtx = {
    sampleRate: 48000,
    keyTonicPc: 0,
    tension: () => 0.5,
  };

  function makeTestSamplerPatch(): SamplerPatch {
    const sfz = `
<group>
ampeg_attack=0.004
ampeg_decay=0.08
ampeg_sustain=75
ampeg_release=0.06
loop_mode=loop_continuous
loop_start=1200
loop_end=4800

<region> sample=c4_soft.wav lokey=57 hikey=63 pitch_keycenter=60 lovel=0 hivel=79
<region> sample=c4_loud.wav lokey=57 hikey=63 pitch_keycenter=60 lovel=80 hivel=127 volume=1.5
`;
    const manifest = compileSfzSubset(sfz, {
      instrumentId: 'music.multisample.test_sine_kit',
      license: 'LicenseRef-Sakugra-Studio-Original',
      source: 'Atelier deterministic verification tone',
    });

    // Build two distinct timbres (soft pure fundamental vs loud fundamental + 2nd harmonic).
    const softBuf = makeSineBuffer(261.6256, 0.14, SAMPLE_RATE, 0.55);
    const loudBuf = new Float64Array(softBuf.length);
    for (let i = 0; i < loudBuf.length; i++) {
      loudBuf[i] =
        0.55 * sin((TAU * 261.6256 * i) / SAMPLE_RATE) +
        0.22 * sin((TAU * 523.2511 * i) / SAMPLE_RATE);
    }

    return {
      regions: manifest.regions,
      sampleBuffers: {
        'c4_soft.wav': softBuf,
        'c4_loud.wav': { l: loudBuf, r: loudBuf, sampleRate: SAMPLE_RATE },
      },
      gain: 0.9,
    };
  }

  it('renders 3 pitches x 2 velocities deterministically, finitely, and with velocity/pitch distinction', () => {
    const patch = makeTestSamplerPatch();
    const pitches = [5800, 6000, 6200]; // Bb3 (-200c), C4 (0c), D4 (+200c)
    const vels = [56, 112];

    const hashes = new Set<string>();
    for (const midiCents of pitches) {
      for (const velocity of vels) {
        const note: CompiledNote = {
          id: `n_${midiCents}_${velocity}`,
          track: 0,
          start: 0,
          end: 9600, // 200 ms -> exercises loop_continuous wraparound + crossfade past 140 ms buffer
          midiCents,
          velocity,
          seed: 42,
          art: NOTE_ART_CODE.none,
        };
        const v1 = samplerInstrument.renderNote(note, patch, ctx);
        const v2 = samplerInstrument.renderNote(note, patch, ctx);

        expect(v1.l.length).toBeGreaterThan(9600);
        expect(v1.l.length).toBe(v1.r.length);
        expect(hashFloat64(v1.l)).toBe(hashFloat64(v2.l));
        expect(hashFloat64(v1.r)).toBe(hashFloat64(v2.r));

        let peak = 0;
        for (let i = 0; i < v1.l.length; i++) {
          expect(Number.isFinite(v1.l[i])).toBe(true);
          expect(Number.isFinite(v1.r[i])).toBe(true);
          const a = Math.abs(v1.l[i]);
          if (a > peak) peak = a;
        }
        expect(peak).toBeGreaterThan(0.05);
        hashes.add(`${hashFloat64(v1.l)}:${hashFloat64(v1.r)}`);
      }
    }
    expect(hashes.size).toBe(6);
  });

  it('enforces the hard +-300 cents pitch-ratio clamp inside renderNote', () => {
    const buf = makeSineBuffer(261.6256, 0.15, SAMPLE_RATE, 0.5);
    const widePatch: SamplerPatch = {
      regions: [
        {
          sample: 'tone',
          buffer: buf,
          lokey: 40,
          hikey: 80,
          pitch_keycenter: 60,
          lovel: 0,
          hivel: 127,
          loop_mode: 'no_loop',
        },
      ],
    };
    const noteAt300: CompiledNote = {
      id: 'c300',
      track: 0,
      start: 0,
      end: 4800,
      midiCents: 6300, // +300 cents
      velocity: 100,
      seed: 1,
      art: 0,
    };
    const noteAt600: CompiledNote = {
      ...noteAt300,
      id: 'c600',
      midiCents: 6600, // +600 cents -> must clamp strictly to +300 cents
    };

    const v300 = samplerInstrument.renderNote(noteAt300, widePatch, ctx);
    const v600 = samplerInstrument.renderNote(noteAt600, widePatch, ctx);
    expect(hashFloat64(v600.l)).toBe(hashFloat64(v300.l));
    expect(hashFloat64(v600.r)).toBe(hashFloat64(v300.r));
  });
});

describe('Phase 4 Slice B: Symbolic 7-token n-gram similarity gate', () => {
  it('flags identical and transposed copies for review, and returns no_match_in_corpus (never cleared) for unrelated cues', () => {
    const burin = createBurinNocturneFixtureScore(1414, 'burin_salt_0001').score;
    const otherA = composeScore({
      arc: 'chrome light leaps across glass',
      cartridgeId: 'S-A1',
      totalFrames: 1440,
      seed: 9101,
      salt: 'unrelated_salt_alpha_9101',
    }).score;
    const otherC = composeScore({
      arc: 'phosphor grid snaps into motion',
      cartridgeId: 'S-C1',
      totalFrames: 1440,
      seed: 7331,
      salt: 'unrelated_salt_gamma_7331',
    }).score;

    const burinTokens = extractMelodicTokens(burin);
    const burinNgrams = extractMelodicNgrams(burinTokens, 7);
    expect(burinTokens.length).toBeGreaterThanOrEqual(7);
    expect(burinNgrams.length).toBeGreaterThan(0);

    const corpus = [
      buildSimilarityCorpusEntry('sakugra.published.burin_nocturne', burin),
      buildSimilarityCorpusEntry('sakugra.published.chrome_demo', otherA),
    ];

    // 1. Exact copy -> 'review' with 1000 permille overlap.
    const exactRes = checkMelodicSimilarity(burin, corpus);
    expect(exactRes.result).toBe('review');
    expect(exactRes.maxOverlapPermille).toBe(1000);
    expect(exactRes.matchedCueId).toBe('sakugra.published.burin_nocturne');
    expect(exactRes.matchedNgrams).toBe(exactRes.totalNgrams);
    expect(exactRes.note.toLowerCase()).toContain('not legal clearance');

    // 2. Transposed copy (+5 semitones on hero melody) -> still 'review' with 1000 permille overlap.
    const transposed = transposeScoreHero(burin, 5);
    const transRes = checkMelodicSimilarity(transposed, corpus);
    expect(transRes.result).toBe('review');
    expect(transRes.maxOverlapPermille).toBe(1000);
    expect(transRes.matchedCueId).toBe('sakugra.published.burin_nocturne');

    // 3. Unrelated cue -> 'no_match_in_corpus' (never 'cleared').
    const unrelatedRes = checkMelodicSimilarity(otherC, corpus);
    expect(unrelatedRes.result).toBe('no_match_in_corpus');
    expect(unrelatedRes.result as string).not.toBe('cleared');
    expect(unrelatedRes.maxOverlapPermille).toBeLessThan(350);
    expect(unrelatedRes.note.toLowerCase()).toContain('legal clearance');
  });

  it('weights rare corpus n-grams higher than common repeated n-grams', () => {
    const queryScore = createBurinNocturneFixtureScore(1414, 'burin_salt_0001').score;
    const queryNgrams = Array.from(new Set(extractMelodicNgrams(extractMelodicTokens(queryScore), 7)));
    expect(queryNgrams.length).toBeGreaterThanOrEqual(2);

    const commonGram = queryNgrams[0];
    const rareGram = queryNgrams[1];

    // commonGram appears in 5 corpus entries; rareGram appears in only 1 corpus entry.
    const corpus = [
      { cueId: 'cue_common_1', ngrams: [commonGram] },
      { cueId: 'cue_common_2', ngrams: [commonGram] },
      { cueId: 'cue_common_3', ngrams: [commonGram] },
      { cueId: 'cue_common_4', ngrams: [commonGram] },
      { cueId: 'cue_common_5', ngrams: [commonGram] },
      { cueId: 'cue_rare_only', ngrams: [rareGram] },
    ];

    const res = checkMelodicSimilarity(queryScore, corpus, { reviewThresholdPermille: 1 });
    expect(res.matchedCueId).toBe('cue_rare_only');
    expect(res.matchedNgrams).toBe(1);
    expect(res.maxOverlapPermille).toBeGreaterThan(0);
  });
});
