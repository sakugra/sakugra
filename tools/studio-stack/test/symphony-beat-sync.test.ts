import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { decodeSmf, readMidiTempo } from '../../../packages/studio-app/src/music/midi/smfCodec.ts';
import { renderSymphony } from '../render_symphony_sfz.ts';

const out = mkdtempSync(fileURLToPath(new URL('../.sync-', import.meta.url)));
const read = (name: string) => readFileSync(join(out, name));
const hash = (name: string) => createHash('sha256').update(read(name)).digest('hex');
const render = () => renderSymphony(out, { dspOnly: true });
beforeAll(() => { render(); }, 120000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

test('rubato preserves picture time and staggers expressive string entries', () => {
  const { tracks, division } = decodeSmf(read('score.mid'));
  const tempos = tracks[0].flatMap(e => e.kind === 'meta' && e.type === 81
    ? [{ tick: e.tick, us: readMidiTempo(e.data) }] : []);
  expect(new Set(tempos.map(t => t.us)).size).toBeGreaterThan(30);
  function seconds(tick: number) {
    return tempos.reduce((sum, t, i) => sum + t.us / 1e6 / division *
      Math.max(0, Math.min(tick, tempos[i + 1]?.tick ?? tick) - t.tick), 0);
  }
  expect(tracks).toHaveLength(5);
  const starts = tracks.slice(1).map(track => {
    expect(seconds(track.at(-1)!.tick)).toBeCloseTo(34, 3);
    const notes = track.filter(e => e.kind === 'channel' && e.status >> 4 === 9);
    for (const note of notes) {
      for (const cc of [1, 11]) {
        const values = track.filter(e => e.tick >= note.tick && seconds(e.tick) < seconds(note.tick) + 1 &&
          e.kind === 'channel' && e.status >> 4 === 11 && e.data[0] === cc);
        expect(new Set(values.map(e => e.data[1])).size).toBeGreaterThan(2);
      }
    }
    return notes.map(e => seconds(e.tick));
  });
  expect(starts[0]).toHaveLength(13);
  for (const [i, t] of starts[1].entries()) {
    for (const v of [2, 3]) {
      expect(starts[v][i] - t).toBeGreaterThanOrEqual(.012);
      expect(starts[v][i] - t).toBeLessThanOrEqual(.028);
    }
  }
});

test('wipers stay exactly 72 frames apart through the last half-frame tie', () => {
  const m = JSON.parse(read('beat_markers.json').toString());
  expect(m.fps).toBe(30);
  expect(m.wiperSweeps).toEqual(Array.from({ length: 14 }, (_, i) =>
    ({ seconds: (85 + 240 * i) / 100, frame: 26 + 72 * i })));
  expect(m.shotCuts).toEqual([0, 6.5, 13.5, 19.5, 26.5, 30.5].map(seconds =>
    ({ seconds, frame: seconds * 30 })));
  expect(m.violinSwellPeaks).toHaveLength(13);
  expect(m.violinSwellPeaks[7]).toEqual({ seconds: 21.835, frame: 655 });
});

test('Gate 9 describes the delivered master and hashes the sight plate', () => {
  const report = JSON.parse(read('gate9_report.json').toString());
  expect(report).toMatchObject({
    durationSec: 34, sampleRate: 48000, channels: 2, ai_generated_samples: 0,
    pass: true, failures: [], checks: expect.any(Array), sha256: hash('acoustic_sight_plate.png'),
    pngBytes: read('acoustic_sight_plate.png').length,
  });
  expect(report.integratedLufs).toBeCloseTo(-15, 1);
  expect(report.truePeakDbTp).toBeLessThanOrEqual(-1.6);
  expect(report.lraLu).toBeGreaterThanOrEqual(8);
  expect(report.subSideMidDb).toBeLessThan(-40);
});

test('two offline renders produce identical stereo 48 kHz PCM24 WAVs', () => {
  const wav = read('symphony.wav');
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ');
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  expect(wav.readUInt16LE(20)).toBe(1);
  expect(wav.readUInt16LE(22)).toBe(2);
  expect(wav.readUInt32LE(24)).toBe(48000);
  expect(wav.readUInt16LE(34)).toBe(24);
  expect(wav.readUInt32LE(40)).toBe(34 * 48000 * 6);
  const first = hash('symphony.wav');
  render();
  expect(hash('symphony.wav')).toBe(first);
});
