/**
 * Phase 1 Slice V1 (`music-compile`) verification suite.
 *
 * Tests the §3.4 "Burin Nocturne" fixture compilation, cue/signal/query math,
 * Sound Law S0-S3 + 80/20 pull-sheet violation detection, bar-level edit locality,
 * legacy 5-band adapter, and deterministic purity / file-size hygiene.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLES_PER_FRAME,
  validateTimeline,
  type Score,
} from '@sakugra/contracts';
import { compileScore } from '../src/music/compile/index.ts';
import { lintScore } from '../src/music/lint/index.ts';
import { renderMusicAudio, sealFoleyOverlayMaster } from '../src/music/renderMusicAudio.ts';
import {
  attachMeasuredSignals,
  createTimelineQuery,
  encodeRmsU16,
  toLegacyBands,
} from '../src/music/timeline/index.ts';

function buildBurinNocturneFixture(): Score {
  return {
    schema: 'sakugra.score/1',
    id: 'burin-nocturne-fixture',
    seed: 1414,
    salt: '0123456789abcdef0123456789abcdef',
    composerVersion: '0.1.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: 1440 },
    tempo: [{ tick: 0, sample: 0, spq: [24000, 1] }],
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 2, mode: 'dorian' },
    brief: {
      arc: 'ink dries, breath held, bell breaks',
      heroes: ['music.patches.felt_piano', 'music.props.armillary_ring'],
      climaxTick: 8 * 4 * PPQ,
    },
    sonic: { cartridge: 'S-B1', visual: ['B07'] },
    tension: [
      [0, 150],
      [500, 620],
      [667, 1000],
      [1000, 200],
    ],
    anchors: [{ frame: 960, kind: 'hitstop', want: 'impact', weight: 100 }],
    song: {
      sections: [
        {
          id: 'intro',
          role: 'intro',
          startBar: 0,
          bars: 2,
          energy: 250,
          order: [{ trackId: 'piano', patternId: 'p_intro', atBar: 0, repeat: 2 }],
        },
        {
          id: 'theme',
          role: 'theme',
          startBar: 2,
          bars: 4,
          energy: 550,
          order: [
            { trackId: 'piano', patternId: 'p_theme', atBar: 0, repeat: 2 },
            { trackId: 'thump', patternId: 'p_perc', atBar: 0, repeat: 4 },
          ],
        },
        {
          id: 'build',
          role: 'build',
          startBar: 6,
          bars: 1,
          energy: 750,
          order: [{ trackId: 'piano', patternId: 'p_theme', atBar: 0, repeat: 1 }],
        },
        { id: 'hush', role: 'hush', startBar: 7, bars: 1, energy: 120, order: [] },
        {
          id: 'drop',
          role: 'drop',
          startBar: 8,
          bars: 3,
          energy: 1000,
          order: [
            { trackId: 'ring', patternId: 'p_drop', atBar: 0, repeat: 1 },
            { trackId: 'thump', patternId: 'p_perc', atBar: 0, repeat: 3 },
          ],
        },
        { id: 'outro', role: 'outro', startBar: 11, bars: 1, energy: 200, order: [] },
      ],
      patterns: [
        {
          id: 'p_intro',
          lengthTicks: 4 * PPQ,
          notes: [{ t: 0, d: 2 * PPQ, p: { degree: 0, octave: 4 }, v: 72 }],
        },
        {
          id: 'p_theme',
          lengthTicks: 8 * PPQ,
          notes: [{ t: 0, d: PPQ, p: { chordTone: 0, octave: 4 }, v: 88, art: 'legato' }],
        },
        {
          id: 'p_drop',
          lengthTicks: 12 * PPQ,
          notes: [{ t: 0, d: 4 * PPQ, p: { midi: 62 }, v: 120, art: 'accent' }],
        },
        { id: 'p_perc', lengthTicks: 4 * PPQ, grid: 'X..x..x.X..x..x.' },
      ],
      tracks: [
        {
          id: 'piano',
          role: 'hero',
          mixRole: 'lead',
          instrument: 'music.patches.felt_piano',
          bus: 'music',
          gainCdB: -200,
          swingPct: 0,
          pocketUs: 0,
          sigmaUs: 2500,
        },
        {
          id: 'ring',
          role: 'support',
          mixRole: 'support',
          instrument: 'music.props.armillary_ring',
          bus: 'music',
          gainCdB: -300,
          swingPct: 0,
          pocketUs: 0,
          sigmaUs: 1000,
        },
        {
          id: 'thump',
          role: 'perc',
          mixRole: 'kick',
          instrument: 'audio.foley.landing_thump',
          bus: 'drums',
          drumKey: 36,
          gainCdB: -100,
          swingPct: 0,
          pocketUs: 0,
          sigmaUs: 1500,
        },
      ],
      chords: [
        { tick: 0, durationTicks: 8 * PPQ, rootPc: 2, quality: 'm7', midi: [50, 57, 62, 65] },
        { tick: 8 * 4 * PPQ, durationTicks: 12 * PPQ, rootPc: 2, quality: 'm9', midi: [50, 57, 62, 65, 69] },
      ],
      automation: [
        {
          id: 'pad_cut',
          target: 'pad',
          param: 'cutoff',
          unit: 'log2(Hz/20)/10',
          points: [
            [0, 390],
            [8 * 4 * PPQ, 820],
          ],
        },
      ],
      cues: [
        { kind: 'riser', endSample: 761600, samples: 72000 },
        { kind: 'vacuum', endSample: 768000, frames: 8 },
        {
          kind: 'impact',
          atSample: 768000,
          layers: [
            'audio.foley.pen_scratch',
            'audio.foley.paper_crumple',
            'music.props.armillary_ring',
            'audio.impacts.sub_drop_85_30',
          ],
          bloomSamples: 120000,
          preDelaySamples: 1680,
          communicates: 'the held line finally lets go',
        },
      ],
    },
    takes: [],
    locks: [],
    authorship: 'rule_engine',
  };
}

describe('V1 music-compile: Burin Nocturne fixture compilation & timeline query', () => {
  it('compiles exact §3.4 section boundaries, cue positions, MixPlan, and valid Timeline', () => {
    const score = buildBurinNocturneFixture();
    const res = compileScore(score);

    expect(res.scoreSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.lints.ok).toBe(true);
    expect(res.lints.issues).toEqual([]);
    expect(res.pullSheet.ok).toBe(true);
    expect(res.pullSheet.vaultPct).toBe(100);

    expect(validateTimeline(res.timelineDraft)).toEqual([]);
    expect(res.timelineDraft.clock.totalFrames).toBe(1440);
    expect(res.timelineDraft.clock.totalSamples).toBe(1_152_000);
    expect(res.graph.length).toBe(1_152_000);

    // Exact §3.4 sections
    expect(res.timelineDraft.sections).toEqual([
      { id: 'intro', role: 'intro', startSample: 0, endSample: 192_000 },
      { id: 'theme', role: 'theme', startSample: 192_000, endSample: 576_000 },
      { id: 'build', role: 'build', startSample: 576_000, endSample: 672_000 },
      { id: 'hush', role: 'hush', startSample: 672_000, endSample: 768_000 },
      { id: 'drop', role: 'drop', startSample: 768_000, endSample: 1_056_000 },
      { id: 'outro', role: 'outro', startSample: 1_056_000, endSample: 1_152_000 },
    ]);

    // Exact §3.4 cues
    const riser = res.timelineDraft.events.find((e) => e.type === 'riser');
    const vacuum = res.timelineDraft.events.find((e) => e.type === 'vacuum');
    const impact = res.timelineDraft.events.find((e) => e.type === 'impact');
    expect(riser).toMatchObject({ sample: 689_600, dur: 72_000, frame: 862 });
    expect(vacuum).toMatchObject({ sample: 761_600, dur: 6_400, frame: 952, vel: 0 });
    expect(impact).toMatchObject({
      sample: 768_000,
      frame: 960,
      vel: 127,
      communicates: 'the held line finally lets go',
    });

    expect(res.mixPlan.declaredSilences).toEqual([[761_600, 768_000]]);
    expect(res.mixPlan.impacts).toEqual([
      { riserStart: 689_600, vacuumStart: 761_600, hit: 768_000, bloomEnd: 888_000 },
    ]);
    expect(res.timelineDraft.anchors[0].errorFrames).toBe(0);

    // Intent signal channels
    expect(res.timelineDraft.signals.channels.tension.data.length).toBe(1440);
    expect(res.timelineDraft.signals.channels.duck.data.length).toBe(1440);
    expect(res.timelineDraft.signals.channels['pad.cutoff'].data.length).toBe(1440);
    expect(res.timelineDraft.signals.channels.duck.data[952]).toBe(0);
    expect(res.timelineDraft.signals.channels.duck.data[959]).toBe(0);

    // PitchRef resolution check: D4 = midi 62 = 6200 cents
    const pianoTrack = res.graph.tracks.find((t) => t.id === 'piano')!;
    const ringTrack = res.graph.tracks.find((t) => t.id === 'ring')!;
    const thumpTrack = res.graph.tracks.find((t) => t.id === 'thump')!;
    expect(pianoTrack.notes.length).toBeGreaterThan(0);
    expect(pianoTrack.notes[0].midiCents).toBe(6200);
    expect(ringTrack.notes[0].midiCents).toBe(6200);
    // 4 bars theme (6 hits/bar = 24) + 3 bars drop (6 hits/bar = 18) = 42 hits
    expect(thumpTrack.notes.length).toBe(42);
    expect(thumpTrack.notes[0].midiCents).toBe(3600);
  });

  it('resolves TimelineQuery next, since, sig, and cubic anticipation at exact frame points', () => {
    const score = buildBurinNocturneFixture();
    const { timelineDraft } = compileScore(score);
    const q = createTimelineQuery(timelineDraft);

    const impactEv = timelineDraft.events.find((e) => e.type === 'impact')!;
    expect(q.next('impact', 900)).toEqual({ id: impactEv.id, framesUntil: 60 });
    expect(q.since('impact', 970)).toBe(10);
    expect(q.since('impact', 900)).toBeNull();
    expect(q.anticipation('impact', 930, 60)).toBeCloseTo(0.125, 12);
    expect(q.anticipation('impact', 960, 60)).toBe(1);
    expect(q.anticipation('impact', 899, 60)).toBe(0);

    const t0 = q.sig('tension', 0);
    const tDrop = q.sig('tension', 960);
    expect(t0).toBeGreaterThanOrEqual(0);
    expect(t0).toBeLessThanOrEqual(1);
    expect(tDrop).toBeGreaterThan(t0);
  });

  it('attaches measured RMS signals with fixed-reference dBFS encoding and emits valid legacy bands', () => {
    const score = buildBurinNocturneFixture();
    const { timelineDraft } = compileScore(score);

    const nFrames = timelineDraft.clock.totalFrames;
    const drumsRms = new Float64Array(nFrames);
    const musicRms = new Float64Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
      if (f >= 952 && f < 960) continue; // vacuum
      drumsRms[f] = f === 960 ? 0.5 : 0.05;
      musicRms[f] = f >= 960 ? 0.25 : 0.03;
    }

    const finalized = attachMeasuredSignals(
      timelineDraft,
      { 'drums.rms': drumsRms, 'music.rms': musicRms },
      {
        master: { path: 'master_48k24.wav', pcmSha256: 'a'.repeat(64), lufsCenti: -1400, truePeakCdBtp: -110 },
        stems: [{ bus: 'drums', path: 'stems/drums.wav', pcmSha256: 'b'.repeat(64) }],
      },
      { chunk: 'bar', leaves: 72, root: 'c'.repeat(64) },
    );

    expect(validateTimeline(finalized)).toEqual([]);
    expect(finalized.signals.channels['drums.rms'].source).toBe('measured');
    expect(encodeRmsU16(1.0)).toBe(65535);
    expect(encodeRmsU16(0)).toBe(0);
    expect(finalized.signals.channels['drums.rms'].data[960]).toBe(encodeRmsU16(0.5));
    expect(finalized.signals.channels['drums.rms'].data[955]).toBe(0);

    const bands = toLegacyBands(finalized);
    expect(bands.length).toBe(nFrames);
    for (let f = 0; f < bands.length; f++) {
      const b = bands[f];
      for (const v of [b.sub, b.low, b.mid, b.high, b.energy]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(bands[955]).toEqual({ frame: 955, sub: 0, low: 0, mid: 0, high: 0, energy: 0 });
    expect(bands[960].energy).toBeGreaterThan(0);
  });
});

describe('V1 music-compile: Sound Law S0-S3 & 80/20 pull-sheet lints', () => {
  it('catches >= 8 distinct injected violations cleanly', () => {
    const base = buildBurinNocturneFixture();

    // 1. arc > 7 words
    {
      const s: Score = { ...base, brief: { ...base.brief, arc: 'one two three four five six seven eight' } };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S0_ARC_TOO_LONG')).toBe(true);
    }

    // 2. 0 heroes
    {
      const s: Score = { ...base, brief: { ...base.brief, heroes: [] } };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S0_HERO_COUNT')).toBe(true);
    }

    // 3. climax < 60%
    {
      const s: Score = { ...base, brief: { ...base.brief, climaxTick: 2 * 4 * PPQ } };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S0_CLIMAX_WINDOW')).toBe(true);
    }

    // 4. > 3 simultaneous foreground streams
    {
      const s: Score = {
        ...base,
        song: {
          ...base.song,
          tracks: [
            ...base.song.tracks,
            { id: 'lead2', role: 'hero', mixRole: 'vo', instrument: 'music.patches.glass_bell', bus: 'vo', gainCdB: 0, swingPct: 0, pocketUs: 0, sigmaUs: 0 },
            { id: 'lead3', role: 'support', mixRole: 'support', instrument: 'music.patches.felt_piano', bus: 'music', gainCdB: 0, swingPct: 0, pocketUs: 0, sigmaUs: 0 },
          ],
          sections: base.song.sections.map((sec) =>
            sec.id === 'theme'
              ? {
                  ...sec,
                  order: [
                    ...sec.order,
                    { trackId: 'ring', patternId: 'p_theme', atBar: 0, repeat: 1 },
                    { trackId: 'lead2', patternId: 'p_theme', atBar: 0, repeat: 1 },
                    { trackId: 'lead3', patternId: 'p_theme', atBar: 0, repeat: 1 },
                  ],
                }
              : sec,
          ),
        },
      };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S1_TOO_MANY_FOREGROUND_STREAMS')).toBe(true);
    }

    // 5. > 4 non-percussion, non-ostinato onsets/s (and exempt when ostinato: true)
    {
      const sFail: Score = {
        ...base,
        song: {
          ...base.song,
          patterns: [
            ...base.song.patterns,
            {
              id: 'p_fast',
              lengthTicks: 4 * PPQ,
              notes: Array.from({ length: 16 }, (_, idx) => ({
                t: idx * (PPQ / 4),
                d: PPQ / 8,
                p: { degree: idx % 5, octave: 4 },
                v: 80,
              })),
            },
          ],
          sections: base.song.sections.map((sec) =>
            sec.id === 'theme' ? { ...sec, order: [{ trackId: 'piano', patternId: 'p_fast', atBar: 0, repeat: 1 }] } : sec,
          ),
        },
      };
      const rFail = lintScore(sFail);
      expect(rFail.ok).toBe(false);
      expect(rFail.issues.some((i) => i.code === 'S1_ONSET_DENSITY_EXCEEDED')).toBe(true);

      const sOstinatoOk: Score = {
        ...sFail,
        song: {
          ...sFail.song,
          tracks: sFail.song.tracks.map((t) => (t.id === 'piano' ? { ...t, ostinato: true } : t)),
        },
      };
      const rOstinatoOk = lintScore(sOstinatoOk);
      expect(rOstinatoOk.issues.some((i) => i.code === 'S1_ONSET_DENSITY_EXCEEDED')).toBe(false);
    }

    // 6. missing vacuum
    {
      const s: Score = {
        ...base,
        song: { ...base.song, cues: base.song.cues.filter((c) => c.kind !== 'vacuum') },
      };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S2_MISSING_VACUUM')).toBe(true);
    }

    // 7. vacuum > 200 ms (15 frames = 250 ms)
    {
      const s: Score = {
        ...base,
        song: {
          ...base.song,
          cues: base.song.cues.map((c) => (c.kind === 'vacuum' ? { ...c, frames: 15 } : c)),
        },
      };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S2_VACUUM_DURATION')).toBe(true);
    }

    // 8. missing riser
    {
      const s: Score = {
        ...base,
        song: { ...base.song, cues: base.song.cues.filter((c) => c.kind !== 'riser') },
      };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S2_MISSING_RISER')).toBe(true);
    }

    // 9. static sustained note > 400 ms on unmodulated bed/drone
    {
      const s: Score = {
        ...base,
        song: {
          ...base.song,
          tracks: [
            ...base.song.tracks,
            { id: 'drone', role: 'bed', mixRole: 'room', instrument: 'music.patches.glass_pad', bus: 'music', gainCdB: -600, swingPct: 0, pocketUs: 0, sigmaUs: 0 },
          ],
          sections: base.song.sections.map((sec) =>
            sec.id === 'theme'
              ? { ...sec, order: [...sec.order, { trackId: 'drone', patternId: 'p_intro', atBar: 0, repeat: 1 }] }
              : sec,
          ),
        },
      };
      const r = lintScore(s);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => i.code === 'S3_STATIC_BED_NOTE')).toBe(true);
    }

    // 10. bespoke > 20% pull-sheet failure
    {
      const s: Score = {
        ...base,
        song: {
          ...base.song,
          tracks: base.song.tracks.map((t, i) =>
            i < 2 ? { ...t, instrument: `bespoke.synth.custom_${i}` } : t,
          ),
        },
      };
      const r = lintScore(s);
      expect(r.pullSheet.ok).toBe(false);
      expect(r.pullSheet.vaultPct).toBeLessThan(80);
      expect(r.issues.some((i) => i.code === 'VAULT_BELOW_80_PCT')).toBe(true);
    }
  });
});

describe('V1 music-compile: bar-level edit locality, pattern grids, and purity', () => {
  it('keeps bar 9 compiled notes byte-identical when bar 3 is edited', () => {
    const fixture = buildBurinNocturneFixture();
    const base: Score = {
      ...fixture,
      song: {
        ...fixture.song,
        patterns: [
          ...fixture.song.patterns,
          {
            id: 'p_bar',
            lengthTicks: 4 * PPQ,
            notes: [
              { t: 0, d: PPQ, p: { degree: 0, octave: 4 }, v: 85 },
              { t: 2 * PPQ, d: PPQ, p: { degree: 2, octave: 4 }, v: 90 },
            ],
          },
          {
            id: 'p_bar3_edited',
            lengthTicks: 4 * PPQ,
            notes: [
              { t: 0, d: PPQ / 2, p: { degree: 4, octave: 5 }, v: 110 },
              { t: PPQ, d: PPQ / 2, p: { degree: 3, octave: 5 }, v: 95 },
              { t: 2 * PPQ, d: PPQ, p: { degree: 1, octave: 4 }, v: 76 },
            ],
          },
        ],
        tracks: fixture.song.tracks.map((t) =>
          t.id === 'piano' ? { ...t, swingPct: 35, pocketUs: 1200, sigmaUs: 3000 } : t,
        ),
        sections: [
          { id: 'intro', role: 'intro', startBar: 0, bars: 2, energy: 250, order: [] },
          {
            id: 'theme',
            role: 'theme',
            startBar: 2,
            bars: 4,
            energy: 550,
            order: [{ trackId: 'piano', patternId: 'p_bar', atBar: 0, repeat: 4 }],
          },
          { id: 'build', role: 'build', startBar: 6, bars: 1, energy: 750, order: [] },
          { id: 'hush', role: 'hush', startBar: 7, bars: 1, energy: 120, order: [] },
          {
            id: 'drop',
            role: 'drop',
            startBar: 8,
            bars: 3,
            energy: 1000,
            order: [{ trackId: 'piano', patternId: 'p_bar', atBar: 0, repeat: 3 }],
          },
          { id: 'outro', role: 'outro', startBar: 11, bars: 1, energy: 200, order: [] },
        ],
      },
    };

    const edited: Score = {
      ...base,
      song: {
        ...base.song,
        sections: base.song.sections.map((sec) =>
          sec.id === 'theme'
            ? {
                ...sec,
                order: [
                  { trackId: 'piano', patternId: 'p_bar', atBar: 0, repeat: 1 }, // bar 2
                  { trackId: 'piano', patternId: 'p_bar3_edited', atBar: 1, repeat: 1 }, // bar 3 edited
                  { trackId: 'piano', patternId: 'p_bar', atBar: 2, repeat: 2 }, // bars 4-5
                ],
              }
            : sec,
        ),
      },
    };

    const c1 = compileScore(base);
    const c2 = compileScore(edited);

    const notes1 = c1.graph.tracks.find((t) => t.id === 'piano')!.notes;
    const notes2 = c2.graph.tracks.find((t) => t.id === 'piano')!.notes;

    const bar9Notes1 = notes1.filter((n) => n.id.startsWith('piano:b9:'));
    const bar9Notes2 = notes2.filter((n) => n.id.startsWith('piano:b9:'));

    expect(bar9Notes1.length).toBe(2);
    expect(JSON.stringify(bar9Notes2)).toBe(JSON.stringify(bar9Notes1));

    const bar3Notes1 = notes1.filter((n) => n.id.startsWith('piano:b3:'));
    const bar3Notes2 = notes2.filter((n) => n.id.startsWith('piano:b3:'));
    expect(JSON.stringify(bar3Notes2)).not.toBe(JSON.stringify(bar3Notes1));
  });

  it('expands grid ties/ghosts and PitchRef transpose deterministically', () => {
    const base = buildBurinNocturneFixture();
    const s: Score = {
      ...base,
      song: {
        ...base.song,
        patterns: [
          ...base.song.patterns,
          { id: 'p_tie_grid', lengthTicks: 4 * PPQ, grid: 'x~..X..~' },
        ],
        sections: base.song.sections.map((sec) =>
          sec.id === 'intro'
            ? {
                ...sec,
                order: [
                  { trackId: 'piano', patternId: 'p_tie_grid', atBar: 0, repeat: 1, transpose: 12 },
                  { trackId: 'thump', patternId: 'p_tie_grid', atBar: 1, repeat: 1 },
                ],
              }
            : sec,
        ),
      },
    };
    const res = compileScore(s);
    const pianoIntro = res.graph.tracks[0].notes.filter((n) => n.id.startsWith('piano:b0:'));
    // piano (non-perc): x~ ties step 0+1, X at step 4, ghost ~ at step 7
    expect(pianoIntro.length).toBe(3);
    expect(pianoIntro[0].midiCents).toBe(7400); // D4 + 12 semitones = D5 = 7400 cents
    expect(pianoIntro[2].velocity).toBe(42);
    // thump (perc): ~ after x emits ghost note (4 hits total)
    const thumpIntro = res.graph.tracks[2].notes.filter((n) => n.id.startsWith('thump:b1:'));
    expect(thumpIntro.length).toBe(4);
    expect(SAMPLES_PER_FRAME).toBe(800);
  });

  it('satisfies audio purity, size cap (<35 KB), and LF line endings across src/music/**', () => {
    const musicDir = resolve(dirname(fileURLToPath(import.meta.url)), '../src/music');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) files.push(full);
      }
    };
    walk(musicDir);
    expect(files.length).toBeGreaterThanOrEqual(15);

    const forbidden =
      /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

    for (const f of files) {
      const buf = readFileSync(f);
      expect(buf.byteLength).toBeLessThan(35 * 1024);
      const text = buf.toString('utf8');
      expect(text.includes('\r\n')).toBe(false);
      const stripped = text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
      expect(stripped.match(forbidden)).toBeNull();
    }
  });
});

describe('W5-B: sealFoleyOverlayMaster localized ceiling & renderMusicAudio dryRun', () => {
  const rmsRange = (l: Float64Array, r: Float64Array, start: number, end: number): number => {
    let s = 0;
    for (let i = start; i < end; i++) s += l[i] * l[i] + r[i] * r[i];
    return Math.sqrt(s / (2 * (end - start)));
  };

  it('dryRun matches gate telemetry and master PCM while skipping PNG, stem WAVs, Merkle, and social pass', () => {
    const score = buildBurinNocturneFixture();
    const full = renderMusicAudio(score, { maxCorrectionPasses: 1, renderSightPlate: true });
    const dry = renderMusicAudio(score, { maxCorrectionPasses: 1, dryRun: true });

    expect(dry.master.pcmSha256).toBe(full.master.pcmSha256);
    expect(dry.gate.pass).toBe(full.gate.pass);
    expect(dry.gate.tierT.metrics).toEqual(full.gate.tierT.metrics);
    expect(dry.gate.tierL.metrics).toEqual(full.gate.tierL.metrics);
    expect(dry.gate.plate).toBeUndefined();
    expect(dry.stems.every((s) => s.wav24.byteLength === 0)).toBe(true);
    expect(dry.merkle.leaves.length).toBe(0);
    expect(dry.social.wav24.byteLength).toBe(0);
  }, 60_000);

  it('sealFoleyOverlayMaster preserves quiet-region RMS within 0.1 dB under a loud transient spike and holds <= -1.0 dBTP', () => {
    const score = buildBurinNocturneFixture();
    const base = renderMusicAudio(score, { maxCorrectionPasses: 1, renderSightPlate: true });
    const n = base.master.l.length;
    const foleyLeft = new Float64Array(n);
    const foleyRight = new Float64Array(n);

    // Inject a loud transient drum spike around t = 4.5s (well away from the 0.5..2.5s quiet measurement window)
    const spikeAt = 48000 * 4 + 24000;
    for (let k = 0; k < 2400 && spikeAt + k < n; k++) {
      const burst = 1.05 * Math.exp(-k / 400) * Math.sin((2 * Math.PI * 120 * k) / 48000);
      foleyLeft[spikeAt + k] = burst;
      foleyRight[spikeAt + k] = burst;
    }

    const quietStart = 24000;
    const quietEnd = 120000;
    const baseQuietRms = rmsRange(base.master.l, base.master.r, quietStart, quietEnd);

    const sealed = sealFoleyOverlayMaster(base, {
      foleyLeft,
      foleyRight,
      sightPlateTitle: 'W5-B OVERLAY TEST',
    });

    const sealedQuietRms = rmsRange(sealed.master.l, sealed.master.r, quietStart, quietEnd);
    const quietDeltaDb = Math.abs(20 * Math.log10(sealedQuietRms / baseQuietRms));

    expect(quietDeltaDb).toBeLessThan(0.1);
    expect(sealed.gate.tierT.metrics.truePeakDbtp).toBeLessThanOrEqual(-1.0);
    expect(sealed.gate.plate?.png.byteLength).toBeGreaterThan(0);
  }, 60_000);
});
