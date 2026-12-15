import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson, sha256Hex, utf8, validateScore, type Score } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { runHumanVerb } from '../src/humanMcpVerbs.ts';
import { getCachedMusicScore } from '../src/mcpMusicTools.ts';
import { expandScorePatterns } from '../src/music/compile/expandPatterns.ts';
import { encodeScoreToMidi, exportScoreToMidi, parseMidiSummary } from '../src/music/exportMidi.ts';
import { decodeSmf, encodeSmf, importMidiToScore, type SmfEvent } from '../src/music/midi/smfCodec.ts';

const header = (format: 0 | 1, tracks: number, division: number) => [
  0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, 0, tracks, division >>> 8, division & 255,
];
const trackChunk = (data: number[]) => [0x4d, 0x54, 0x72, 0x6b, 0, 0, data.length >>> 8, data.length & 255, ...data];
const conductor = [
  0, 0xff, 3, 4, ...utf8('Tape'),
  0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, // 500,000 µs/QN
  0, 0xff, 0x58, 4, 4, 2, 24, 8,
  0x8f, 0, 0xff, 0x51, 3, 0x06, 0xdd, 0xd0, // tick 1920: 450,000 µs/QN
  0, 0xff, 0x58, 4, 7, 3, 24, 8,
];
const notes = [
  0, 0xb0, 101, 0,
  0, 100, 6, // running status
  0, 6, 2, // lower zone on channels 1 and 2
  0, 1, 46,
  0, 0xb1, 101, 0,
  0, 100, 0,
  0, 6, 12, // member range: 12 semitones
  0, 38, 50, // plus 50 cents
  0, 0xe1, 1, 0x60, // 14-bit nontrivial initial bend
  0, 0xb1, 74, 17,
  0, 0x91, 60, 100,
  0, 0x92, 64, 90,
  0x78, 0xe1, 0, 0x20,
  0, 0xb1, 74, 100,
  0, 0xd1, 47,
  0x78, 99, // pressure with running status
  0, 0xe1, 0x7f, 0x7f, // final expression at note end
  0, 0x91, 60, 0, // velocity-zero NoteOn is NoteOff
  0, 62, 80, // reuse the member channel at the boundary
  0, 0xe1, 0, 0x40,
  0x78, 0x81, 62, 64,
  0, 0x82, 64, 0,
  0, 0xb0, 74, 125,
];
const end = [0, 0xff, 0x2f, 0];
const fixture = (format: 0 | 1) => format === 0
  ? Uint8Array.from([
    ...header(0, 1, 480),
    ...trackChunk([...conductor.slice(0, 23), ...notes, 0x8c, 0x18, ...conductor.slice(25), ...end]),
  ])
  : Uint8Array.from([...header(1, 2, 480), ...trackChunk([...conductor, ...end]), ...trackChunk([0, 0xff, 3, 4, ...utf8('Lead'), ...notes, ...end])]);

const musicEvents = (score: Score) => expandScorePatterns(score).flat().map((note) => ({
  start: note.startTick, end: note.endTick, pitch: note.midiCents, velocity: note.velocity,
  bend: note.pitchBend, timbre: note.timbre,
})).sort((a, b) => a.start - b.start || a.pitch - b.pitch);

describe('Standard MIDI File and MPE score interchange', () => {
  it('decodes running status, SysEx, multibyte VLQs and type 0/1 headers without losing event data', () => {
    const sysex = Uint8Array.from([
      ...header(0, 1, 1000), ...trackChunk([0, 0xf0, 2, 0x7d, 0xf7, 0x81, 0, 0x90, 60, 81, 1, 60, 0, ...end]),
    ]);
    for (const bytes of [fixture(0), fixture(1), sysex]) {
      const smf = decodeSmf(bytes);
      const explicit = encodeSmf(smf);
      expect(decodeSmf(explicit)).toEqual(smf);
      expect(encodeSmf(decodeSmf(explicit))).toEqual(explicit);
    }
    expect(musicEvents(importMidiToScore(sysex))[0]).toMatchObject({ start: 123, end: 124 });
    expect(() => decodeSmf(sysex.subarray(0, -1))).toThrow('truncated chunk');
    const badVlq = Uint8Array.from([...header(0, 1, 960), ...trackChunk([128, 128, 128, 128, ...end])]);
    expect(() => decodeSmf(badVlq)).toThrow('VLQ exceeds four bytes');
  });

  it('rescales the conductor and RPN-controlled expression, with matching musical events after re-export', () => {
    const bytes = fixture(1);
    const score = importMidiToScore(bytes, { authorship: 'human' });
    expect(validateScore(score)).toEqual([]);
    expect(score.authorship).toBe('human');
    expect(score.takes).toEqual([{ kind: 'midi', sha256: sha256Hex(bytes) }]);
    expect(score.tempo).toEqual([
      { tick: 0, sample: 0, spq: [3000000, 125] }, { tick: 3840, sample: 96000, spq: [2700000, 125] },
    ]);
    expect(score.meter).toEqual([{ tick: 0, num: 4, den: 4 }, { tick: 3840, num: 7, den: 8 }]);
    expect(musicEvents(importMidiToScore(fixture(0)))).toEqual(musicEvents(score));
    expect(importMidiToScore(fixture(0)).tempo).toEqual(score.tempo);
    expect(parseMidiSummary(bytes).trackNames).toEqual(['Tape', 'Lead']);
    const [lead, upper, reuse] = musicEvents(score);
    expect(lead).toEqual({
      start: 0, end: 480, pitch: 6000, velocity: 100,
      bend: [{ t: 0, v: 4097 * 1250 / 8192 }, { t: 0.5, v: -625 }, { t: 1, v: 8191 * 1250 / 8192 }],
      timbre: [{ t: 0, v: 17 / 127 }, { t: 0.5, v: 100 / 127 }],
    });
    expect(upper).toMatchObject({ start: 0, end: 720, pitch: 6400, velocity: 90, bend: undefined, timbre: undefined });
    expect(reuse).toMatchObject({ start: 480, end: 720, pitch: 6200, bend: [{ t: 0, v: 0 }] });
    expect(score.song.automation).toEqual(expect.arrayContaining([
      expect.objectContaining({ param: 'cc1', points: [[0, 46]] }),
      expect.objectContaining({ param: 'cc74', points: [[720, 125]] }),
      expect.objectContaining({ param: 'channelPressure', points: [[240, 47], [480, 99]] }),
      expect.objectContaining({ param: 'pitchBendRange', points: [[0, 1250]] }),
    ]));

    for (const format of [0, 1] as const) {
      const exported = exportScoreToMidi(score, { format });
      expect(exportScoreToMidi(score, { format })).toEqual(exported);
      const imported = importMidiToScore(exported);
      expect(imported.authorship).toBe('midi_import');
      expect(imported.tempo).toEqual(score.tempo);
      expect(imported.meter).toEqual(score.meter);
      expect(musicEvents(imported)).toEqual(musicEvents(score));
      expect(imported.song.automation.find((lane) => lane.param === 'channelPressure')?.points).toEqual([[240, 47], [480, 99]]);
      expect(parseMidiSummary(exported)).toMatchObject({ format, division: 960, noteCount: 3 });
    }
  });

  it('keeps the legacy default bytes on a plain score and allocates separate members for polyphonic curves', () => {
    const { midi: _source, ...base } = importMidiToScore(encodeSmf({ format: 0, division: 960, tracks: [[
      { kind: 'channel', tick: 0, status: 0x90, data: Uint8Array.of(60, 100) },
      { kind: 'channel', tick: 960, status: 0x80, data: Uint8Array.of(60, 0) },
    ]] }));
    const track = {
      id: 'keys', role: 'bed', mixRole: 'pad', instrument: 'felt_piano', bus: 'music', gainCdB: 0,
      swingPct: 0, pocketUs: 0, sigmaUs: 0,
    } as const;
    const plain: Score = {
      ...base, id: 'plain',
      song: {
        ...base.song, tracks: [track],
        sections: [{ ...base.song.sections[0], order: [{ ...base.song.sections[0].order[0], trackId: track.id }] }],
      },
    };
    const legacyBytes = Uint8Array.from([
      ...header(1, 2, 960),
      ...trackChunk([
        0, 0xff, 3, 12, ...utf8('plain [S-B1]'),
        0, 0xff, 0x59, 2, 0, 0,
        0, 0xff, 0x51, 3, 7, 0xa1, 0x20,
        0, 0xff, 0x58, 4, 4, 2, 24, 8,
        0, 0xff, 6, 15, ...utf8('midi_take:theme'),
        ...end,
      ]),
      ...trackChunk([
        0, 0xff, 3, 4, ...utf8('keys'),
        0, 0xff, 4, 10, ...utf8('felt_piano'),
        0, 0x90, 60, 100,
        0x87, 0x40, 0x80, 60, 0,
        ...end,
      ]),
    ]);
    expect(encodeScoreToMidi(plain)).toEqual(legacyBytes);
    expect(parseMidiSummary(encodeScoreToMidi(plain)).channelsUsed).toEqual([0]);
    const score: Score = {
      ...plain,
      song: {
        ...plain.song,
        automation: [{ id: 'wheel', target: track.id, param: 'cc1', points: [[120, 500]] }],
        patterns: [{ ...plain.song.patterns[0], notes: [
          { t: 0, d: 960, p: { midi: 60 }, v: 99, pitchBend: [{ t: 0, v: 0 }, { t: 0.5, v: 150 }] },
          { t: 0, d: 480, p: { midi: 64 }, v: 90, timbre: [{ t: 0, v: 1 }, { t: 1, v: 0 }] },
        ] }],
      },
    };
    for (const format of [0, 1] as const) {
      const bytes = exportScoreToMidi(score, { format });
      const channelEvents = decodeSmf(bytes).tracks.flat().filter((event): event is Extract<SmfEvent, { kind: 'channel' }> => event.kind === 'channel');
      expect(channelEvents.filter((ev) => (ev.status & 0xf0) === 0x90).map((ev) => ev.status & 15)).toEqual([1, 2]);
      expect(musicEvents(importMidiToScore(bytes))).toEqual(musicEvents(score));
      expect(importMidiToScore(bytes).song.automation.find((lane) => lane.param === 'cc1')?.points).toEqual([[120, 64]]);
    }
  });

  it('preserves channel-wide pitch bend, off-bar meter changes and trailing beats', () => {
    const msg = (tick: number, status: number, ...data: number[]): SmfEvent =>
      ({ kind: 'channel', tick, status, data: Uint8Array.from(data) });
    const bytes = encodeSmf({ format: 0, division: 960, tracks: [[
      msg(0, 0x90, 57, 90),
      msg(100, 0xe0, 0x23, 0x62),
      { kind: 'meta', type: 0x58, tick: 200, data: Uint8Array.of(3, 2, 24, 8) },
      msg(640, 0x80, 57, 0),
      { kind: 'meta', type: 0x2f, tick: 1990, data: new Uint8Array() },
    ]] });
    const score = importMidiToScore(bytes);
    const roundTrip = importMidiToScore(exportScoreToMidi(score));
    expect(roundTrip.meter).toEqual(score.meter);
    expect(roundTrip.clock).toEqual(score.clock);
    expect(roundTrip.song.patterns[0].notes).toEqual([{ t: 0, d: 640, p: { midi: 57 }, v: 90 }]);
    expect(roundTrip.song.automation.find((lane) => lane.param === 'pitchBend')?.points).toEqual([[100, 0x23 + 128 * 0x62]]);
  });

  it('imports a human take by Base64 and project path and writes a hash-verified MIDI receipt', async () => {
    const exportRoot = mkdtempSync(join(tmpdir(), 'sakugra-midi-'));
    const sessionId = 'smfCodec-mcp';
    const deps = { ctx: { exportRoot }, dispatch: async () => { throw new Error('unexpected delegated tool'); }, studioJson: async () => null };
    const bytes = fixture(1);
    try {
      const imported = await runHumanVerb('sakugra_import', {
        kind: 'take', sessionId, take: { kind: 'midi', authorship: 'human', base64: Buffer.from(bytes).toString('base64') },
      }, deps);
      expect(imported.structured).toMatchObject({ ok: true, authorship: 'human', zero_ai_attestation: { ai_generated_samples: 0 } });
      const cached = getCachedMusicScore(sessionId, String(imported.structured.scoreRef))!;
      expect(sha256Hex(utf8(canonicalJson(cached.score)))).toBe(imported.structured.scoreSha256);
      const exported = await runHumanVerb('sakugra_export', { format: 'midi', sessionId, name: 'Take' }, deps);
      expect(exported.structured).toMatchObject({ ok: true, zero_ai_attestation: { ai_generated_samples: 0 } });
      const file = readFileSync(String(exported.structured.path));
      expect(file).toEqual(Buffer.from(exportScoreToMidi(cached.score)));
      expect(JSON.parse(readFileSync(String(exported.structured.receiptUri), 'utf8'))).toMatchObject({
        score_sha256: cached.scoreSha256, midi_sha256: sha256Hex(file), zero_ai_attestation: { ai_generated_samples: 0 },
      });
      writeFileSync(join(exportRoot, 'source.mid'), bytes);
      const fromPath = await runHumanVerb('sakugra_import', { kind: 'take', sessionId, take: { kind: 'midi', path: 'source.mid' } }, deps);
      expect(fromPath.structured).toMatchObject({ ok: true, authorship: 'midi_import', takeRef: { sha256: sha256Hex(bytes) } });
    } finally {
      rmSync(exportRoot, { recursive: true, force: true });
    }
  });
});
