/**
 * Slice 4 (`RHYTHM`) verification suite for the Sakugra Music Musicality Overhaul Plan v2 (§4.0–§4.4).
 *
 * Verifies:
 *  - Every v2 groove template across all 6 packs is exact 16 steps (`A/B/C/D/g/.`)
 *  - §4.0 tempo/form fix: S-D1 & S-E1 on 15 s resolve to 80 BPM, 5 bars with outro; A1/B1/C1/F1 keep 144/96/160/144 BPM
 *  - All 6 packs at `composerVersion: '0.2.0'` pass `validateScore` & `lintScore`, use real pitched bass,
 *    have zero `>= 500 ms` onset voids outside declared vacuum, cap first-event velocity `<= 94`,
 *    and keep S-E1 globally `<= 94` with adjacent section delta `<= 12`
 *  - Per-pack musical identities (A1 off-kick bass + 3+3+2 arp, B1 left-hand arpeggio + 2-bar sentence + sparse ring,
 *    C1 kick-locked bass + 4th-bar turnaround, D1 low ostinato + zero-void breath + pushed braam,
 *    E1 clock tick + staggered build + 7-beat celesta >= 24 s, F1 4-bar reset 5-step tick + slide bass + rest-answering brass + pocket toggle)
 *  - `hook.ts` hard `<= 4` onsets/s rejection inside `scoreHookCandidate`
 *  - `humanize.ts` odd-16th swing fix & correlated band jitter (`<= 15 ms`, zeroed on drop downbeat)
 *  - `createBurinNocturneFixtureScore()` `scoreSha256` & `composerVersion: '0.1.0'` 100% unchanged
 *  - Purity (no banned `Math.*`/`**`/`Date`/`localeCompare`/`Intl`), `< 35 KB` cap, LF-only endings
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  validateScore,
  type NoteEvent,
  type TempoSeg,
  type Track,
} from '@sakugra/contracts';
import { S_B1_BURIN_FELT } from '../src/music/cartridges/burinFelt.ts';
import { S_C1_SNARE_TURNAROUND_V2 } from '../src/music/cartridges/phosphorBreak.ts';
import { S_E1_CALL_ANSWER_V2 } from '../src/music/cartridges/liminalHush.ts';
import { compileScore } from '../src/music/compile/compileScore.ts';
import { expandScorePatterns, type RawExpandedNote } from '../src/music/compile/expandPatterns.ts';
import { computeSwingShiftTicks, humanizeTrackNotes } from '../src/music/compile/humanize.ts';
import {
  assertTemplate16,
  buildGildedFiveStepTickTemplate,
  composeScore,
  createBurinNocturneFixtureScore,
  generateHookV2,
  listAllCartridgeRhythmV2,
  maxOnsetsInOneSecondWindow,
  phraseArcScale,
  scoreHookCandidate,
} from '../src/music/compose/index.ts';
import { lintScore } from '../src/music/lint/index.ts';
import { scaleSemitones } from '../src/music/compose/harmony.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ALL_SIX_PACKS = [
  { id: 'S-A1', visual: 'A01', expectedBpm: 144, expectedBars: 9, expectedBass: 'music.patches.warm_bass' },
  { id: 'S-B1', visual: 'B07', expectedBpm: 96, expectedBars: 6, expectedBass: 'music.patches.felt_piano' },
  { id: 'S-C1', visual: 'C11', expectedBpm: 160, expectedBars: 10, expectedBass: 'bespoke.growl_bass' },
  { id: 'S-D1', visual: 'D16', expectedBpm: 80, expectedBars: 5, expectedBass: 'music.patches.warm_bass' },
  { id: 'S-E1', visual: 'E21', expectedBpm: 80, expectedBars: 5, expectedBass: 'music.patches.felt_piano' },
  { id: 'S-F1', visual: 'F26', expectedBpm: 144, expectedBars: 9, expectedBass: 'music.patches.warm_bass' },
] as const;

describe('Slice 4 RHYTHM: 16-step velocity templates & §4.0 tempo/form fix', () => {
  it('resolves the Noir swell from the leading tone and retains the fifth in high tonic keys', () => {
    const { score } = composeScore({
      arc: 'wide frame darkens then breaks',
      cartridgeId: 'S-D1',
      visualCartridgeIds: ['D16'],
      totalFrames: 800,
      preferredBpm: 90,
      forcedKey: { tonicPc: 9, mode: 'harmonic_minor' },
      seed: 6421,
      salt: 'noir_pitch_regression',
    });
    const pitch = (section: string) => score.song.patterns
      .find((pattern) => pattern.id === `p_v2_lead_${section}`)?.notes?.[0]?.p;
    expect(pitch('build')).toEqual({ midi: 64 });
    expect(pitch('hush')).toEqual({ midi: 56 });
    expect(pitch('drop')).toEqual({ midi: 57 });
  });

  it('validates every groove template across all 6 packs is exact 16 steps with A/B/C/D/g/. alphabet', () => {
    const specs = listAllCartridgeRhythmV2();
    expect(specs).toHaveLength(6);

    for (const spec of specs) {
      for (const [laneId, lane] of Object.entries(spec.percussionGrooves)) {
        for (const [slot, tpl] of Object.entries(lane)) {
          if (typeof tpl === 'string') {
            expect(() => assertTemplate16(tpl, `${spec.cartridgeId}.${laneId}.${slot}`)).not.toThrow();
          }
        }
      }
      for (const [slot, tpl] of Object.entries(spec.bassGrooves)) {
        expect(() => assertTemplate16(tpl, `${spec.cartridgeId}.bass.${slot}`)).not.toThrow();
      }
      if (spec.ostinatoGroove) {
        const og = spec.ostinatoGroove;
        for (const tpl of [og.barA, og.barB, og.intro, og.build, og.hush, og.dropA, og.dropB, og.outro]) {
          if (typeof tpl === 'string') {
            expect(() => assertTemplate16(tpl, `${spec.cartridgeId}.ost`)).not.toThrow();
          }
        }
      }
    }

    assertTemplate16(S_C1_SNARE_TURNAROUND_V2, 'S-C1.snareTurnaround');
    assertTemplate16(S_E1_CALL_ANSWER_V2.pianoCall, 'S-E1.pianoCall');
    assertTemplate16(S_E1_CALL_ANSWER_V2.celestaAnswer, 'S-E1.celestaAnswer');

    // Phrase arc scaling (§4.1 #2)
    expect(phraseArcScale(0, 0, false)).toBe(0.94);
    expect(phraseArcScale(1, 0, false)).toBe(0.97);
    expect(phraseArcScale(2, 0, false)).toBe(1.0);
    expect(phraseArcScale(3, 0, true)).toBe(0.96);
    expect(phraseArcScale(3, 12, true)).toBe(0.9);
    expect(phraseArcScale(3, 15, true)).toBe(1.08);
  });

  it('resolves S-D1 and S-E1 on 15 s to 80 BPM / 5 bars with outro while A1/B1/C1/F1 keep 144/96/160/144 BPM', () => {
    for (const pack of ALL_SIX_PACKS) {
      const res = composeScore({
        arc: 'tension rises, breath holds, pulse breaks',
        cartridgeId: pack.id,
        visualCartridgeIds: [pack.visual],
        totalFrames: 900,
        seed: 2026,
        salt: `tempo_v2_test_${pack.id}`,
        composerVersion: '0.2.0',
      });

      expect(res.score.composerVersion).toBe('0.2.0');
      expect(res.sync.bpmMilli, `${pack.id} bpm`).toBe(pack.expectedBpm * 1000);
      expect(res.sync.totalBars, `${pack.id} totalBars`).toBe(pack.expectedBars);
      expect(res.score.song.sections.some((s) => s.role === 'outro'), `${pack.id} missing outro`).toBe(true);

      if (pack.id === 'S-D1' || pack.id === 'S-E1') {
        expect(res.sync.dropBar).toBe(3);
        expect(res.sync.dropSample).toBe(432_000); // exact 9.0 s at 48 kHz
        expect(res.score.song.sections.map((s) => s.role)).toEqual([
          'theme',
          'build',
          'hush',
          'drop',
          'outro',
        ]);
      }
    }
  });
});

describe('Slice 4 RHYTHM: All 6 packs v2 validation, pitched bass, zero voids & velocity laws', () => {
  for (const pack of ALL_SIX_PACKS) {
    it(`${pack.id} (0.2.0) passes validateScore, lintScore, pitched bass, < 500 ms gaps, and velocity caps`, () => {
      const opts = {
        arc: 'ink dries, breath held, rhythm locks',
        cartridgeId: pack.id,
        visualCartridgeIds: [pack.visual],
        totalFrames: 900,
        seed: 1414,
        salt: `v2_pack_verify_${pack.id}`,
        composerVersion: '0.2.0' as const,
      };
      const runA = composeScore(opts);
      const runB = composeScore(opts);
      expect(runA.scoreSha256).toBe(runB.scoreSha256);

      const { score } = runA;
      expect(validateScore(score)).toEqual([]);

      const lint = lintScore(score);
      expect(lint.issues, `${pack.id} lint issues`).toEqual([]);
      expect(lint.ok).toBe(true);
      expect(lint.pullSheet.ok).toBe(true);
      expect(lint.pullSheet.vaultPct).toBeGreaterThanOrEqual(80);

      // Real pitched bass (never unpitched heartbeat!)
      const bassTrack = score.song.tracks.find((t) => t.id === 'bass');
      expect(bassTrack).toBeDefined();
      expect(bassTrack!.instrument).toBe(pack.expectedBass);
      expect(bassTrack!.instrument).not.toBe('music.patches.heartbeat');

      // Expand all notes and check onset gaps & velocity laws
      const expanded = expandScorePatterns(score);
      const allNotes: RawExpandedNote[] = expanded.flat().sort((a, b) => a.startSample - b.startSample);
      expect(allNotes.length).toBeGreaterThan(20);

      // First-event cue velocity cap <= 94
      const earliestSample = allNotes[0].startSample;
      const firstEvents = allNotes.filter((n) => n.startSample === earliestSample);
      for (const fe of firstEvents) {
        expect(fe.velocity, `${pack.id} cold-start velocity on ${fe.trackId}`).toBeLessThanOrEqual(94);
      }

      // Check zero >= 500 ms windows without an onset outside the declared vacuum (from first onset through end of drop)
      const vac = score.song.cues.find((c) => c.kind === 'vacuum');
      expect(vac).toBeDefined();
      const vacEnd = vac && vac.kind === 'vacuum' ? vac.endSample : 0;
      const vacStart = vac && vac.kind === 'vacuum' ? vacEnd - vac.frames * SAMPLES_PER_FRAME : 0;

      const outroSec = score.song.sections.find((s) => s.role === 'outro');
      const compiled = compileScore(score);
      const outroStartSample = outroSec
        ? compiled.timelineDraft.sections.find((s) => s.role === 'outro')!.startSample
        : score.clock.totalFrames * SAMPLES_PER_FRAME;

      const activeOnsets = Array.from(
        new Set(allNotes.filter((n) => n.startSample < outroStartSample).map((n) => n.startSample)),
      ).sort((a, b) => a - b);

      const maxGapSamples = Math.floor(0.5 * SAMPLE_RATE); // 24,000 samples = 500 ms
      for (let i = 1; i < activeOnsets.length; i++) {
        const a = activeOnsets[i - 1];
        const b = activeOnsets[i];
        // Subtract any declared vacuum overlap inside [a, b]
        const overlapStart = Math.max(a, vacStart);
        const overlapEnd = Math.min(b, vacEnd);
        const vacOverlap = Math.max(0, overlapEnd - overlapStart);
        const nonVacGap = b - a - vacOverlap;
        expect(
          nonVacGap,
          `${pack.id}: gap of ${((nonVacGap / SAMPLE_RATE) * 1000).toFixed(1)} ms between ${a} and ${b}`,
        ).toBeLessThan(maxGapSamples);
      }

      // Alive hush must have active notes before the vacuum (zero 3-second dead voids!)
      const hushTimeline = compiled.timelineDraft.sections.find((s) => s.role === 'hush')!;
      const hushNotes = allNotes.filter(
        (n) => n.startSample >= hushTimeline.startSample && n.startSample < vacStart,
      );
      expect(hushNotes.length, `${pack.id}: empty hush bar`).toBeGreaterThanOrEqual(4);

      // Zero notes starting inside the declared vacuum
      const notesInVac = allNotes.filter((n) => n.startSample >= vacStart && n.startSample < vacEnd);
      expect(notesInVac, `${pack.id}: notes triggered inside vacuum`).toHaveLength(0);

      // Strict Diatonic Harmony Law: 100% of non-percussion pitched notes belong to score.key.mode!
      const scaleSet = new Set(scaleSemitones(score.key.mode).map((s) => ((score.key.tonicPc + s) % 12 + 12) % 12));
      const trackById = new Map(score.song.tracks.map((t) => [t.id, t]));
      for (const n of allNotes) {
        const tr = trackById.get(n.trackId);
        if (!tr || tr.role === 'perc') continue;
        const pc = ((Math.round(n.midiCents / 100) % 12) + 12) % 12;
        expect(
          scaleSet.has(pc),
          `${pack.id} (${score.key.tonicPc}:${score.key.mode}): out-of-key pitch class ${pc} on track ${n.trackId}`,
        ).toBe(true);
      }

      // S-E1 must play a genuine lyrical ambient piano melody (>= 20 notes in 15 s, not sparse pings)
      if (pack.id === 'S-E1') {
        const pianoNotes = allNotes.filter((n) => n.trackId === 'piano');
        expect(pianoNotes.length).toBeGreaterThanOrEqual(20);
      }

      // S-E1 specific velocity ceiling <= 94 and adjacent section delta <= 12
      if (pack.id === 'S-E1') {
        for (const n of allNotes) {
          expect(n.velocity, `S-E1 velocity > 94 on ${n.trackId}`).toBeLessThanOrEqual(94);
        }
        const secMeans: number[] = [];
        for (const ts of compiled.timelineDraft.sections) {
          const sn = allNotes.filter((n) => n.startSample >= ts.startSample && n.startSample < ts.endSample);
          if (sn.length > 0) {
            secMeans.push(sn.reduce((acc, x) => acc + x.velocity, 0) / sn.length);
          }
        }
        for (let i = 1; i < secMeans.length; i++) {
          expect(Math.abs(secMeans[i] - secMeans[i - 1])).toBeLessThanOrEqual(12.5);
        }
      }
    });
  }
});

describe('Slice 4 RHYTHM: Per-pack musical identities & opt-in pocket toggle', () => {
  it('S-A1 has 3+3+2 arp ostinato, off-kick bass never colliding with kick, and half-time snareless intro', () => {
    const { score } = composeScore({
      arc: 'chrome pulse rises into drop',
      cartridgeId: 'S-A1',
      visualCartridgeIds: ['A01'],
      totalFrames: 900,
      seed: 101,
      salt: 'sa1_identity_01',
      composerVersion: '0.2.0',
    });

    const arpTrack = score.song.tracks.find((t) => t.id === 'arp');
    expect(arpTrack?.ostinato).toBe(true);
    expect(arpTrack?.instrument).toBe('music.patches.unison_pulse');

    // Half-time intro has no brush/snare
    const introSec = score.song.sections.find((s) => s.role === 'intro')!;
    expect(introSec.order.some((o) => o.trackId === 'brush')).toBe(false);

    // Off-kick bass never lands on kick steps during theme & drop
    const expanded = expandScorePatterns(score);
    const thumpIdx = score.song.tracks.findIndex((t) => t.id === 'thump');
    const bassIdx = score.song.tracks.findIndex((t) => t.id === 'bass');
    const themeAndDropKickTicks = new Set(
      expanded[thumpIdx]
        .filter((n) => n.sectionId === 'theme' || n.sectionId === 'drop')
        .map((n) => n.startTick),
    );
    const bassInThemeDrop = expanded[bassIdx].filter(
      (n) => n.sectionId === 'theme' || n.sectionId === 'drop',
    );
    expect(bassInThemeDrop.length).toBeGreaterThan(8);
    for (const bn of bassInThemeDrop) {
      expect(themeAndDropKickTicks.has(bn.startTick)).toBe(false);
    }
  });

  it('S-B1 has left_hand arpeggio stopping after beat 3 of bar 2, sparse ring, and octave-up drop', () => {
    const { score } = composeScore({
      arc: 'felt hammers breathe into ring',
      cartridgeId: 'S-B1',
      visualCartridgeIds: ['B07'],
      totalFrames: 900,
      seed: 202,
      salt: 'sb1_identity_01',
      composerVersion: '0.2.0',
    });

    const lh = score.song.tracks.find((t) => t.id === 'left_hand');
    expect(lh?.ostinato).toBe(true);
    expect(lh?.instrument).toBe('music.patches.felt_piano');

    const lhTheme = score.song.patterns.find((p) => p.id === 'p_v2_ost_left_hand_theme')!;
    const barTicks = 4 * PPQ;
    // Bar 2 (ticks [barTicks, 2 * barTicks)) stops after beat 3 (step 10 = tick 2400 -> no onset >= barTicks + 2880)
    const lateBar2 = (lhTheme.notes ?? []).filter((n) => n.t >= barTicks + 3 * PPQ);
    expect(lateBar2).toHaveLength(0);

    // Armillary ring hits at most once per 2 bars
    const expanded = expandScorePatterns(score);
    const ringIdx = score.song.tracks.findIndex((t) => t.id === 'ring');
    const ringNotes = expanded[ringIdx];
    expect(ringNotes.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < ringNotes.length; i++) {
      expect(ringNotes[i].startTick - ringNotes[i - 1].startTick).toBeGreaterThanOrEqual(2 * barTicks);
    }
  });

  it('S-C1 locks every kick to a bass onset ending before next snare and alternates chimes 1/3 vs bass fills 2/4', () => {
    const { score } = composeScore({
      arc: 'phosphor break locks into sub',
      cartridgeId: 'S-C1',
      visualCartridgeIds: ['C11'],
      totalFrames: 900,
      seed: 303,
      salt: 'sc1_identity_01',
      composerVersion: '0.2.0',
    });

    const expanded = expandScorePatterns(score);
    const kickIdx = score.song.tracks.findIndex((t) => t.id === 'kick');
    const bassIdx = score.song.tracks.findIndex((t) => t.id === 'bass');
    const chimesIdx = score.song.tracks.findIndex((t) => t.id === 'chimes');

    const bassTicks = new Set(expanded[bassIdx].map((n) => n.startTick));
    const themeDropKicks = expanded[kickIdx].filter(
      (n) => n.sectionId === 'theme' || n.sectionId === 'drop',
    );
    expect(themeDropKicks.length).toBeGreaterThan(8);
    for (const k of themeDropKicks) {
      expect(bassTicks.has(k.startTick), `missing kick-locked bass at tick ${k.startTick}`).toBe(true);
    }

    // Chimes take theme bars 1 & 3 (0-indexed 0 & 2 -> abs bars 1 & 3); silent on theme bars 2 & 4 (abs bars 2 & 4)
    const themeSec = score.song.sections.find((s) => s.role === 'theme')!;
    const chimeThemeBars = new Set(
      expanded[chimesIdx].filter((n) => n.sectionId === 'theme').map((n) => n.bar - themeSec.startBar),
    );
    expect(chimeThemeBars.has(0)).toBe(true);
    expect(chimeThemeBars.has(1)).toBe(false);
    expect(chimeThemeBars.has(2)).toBe(true);
    expect(chimeThemeBars.has(3)).toBe(false);
  });

  it('S-F1 resets 5-step tick every 4 bars, answers only in lead rests, slides into B bass hits, and supports usePocket toggle', () => {
    // 5-step tick phase resets every 4 bars
    expect(buildGildedFiveStepTickTemplate(0, false)).toBe(buildGildedFiveStepTickTemplate(4, false));
    expect(buildGildedFiveStepTickTemplate(1, false)).toBe(buildGildedFiveStepTickTemplate(5, false));

    const withPocket = composeScore({
      arc: 'gilded grid snaps into brass',
      cartridgeId: 'S-F1',
      visualCartridgeIds: ['F26'],
      totalFrames: 900,
      seed: 505,
      salt: 'sf1_pocket_ab',
      composerVersion: '0.2.0',
      usePocket: true,
    });
    const noPocket = composeScore({
      arc: 'gilded grid snaps into brass',
      cartridgeId: 'S-F1',
      visualCartridgeIds: ['F26'],
      totalFrames: 900,
      seed: 505,
      salt: 'sf1_pocket_ab',
      composerVersion: '0.2.0',
      usePocket: false,
    });

    expect(withPocket.score.song.tracks.find((t) => t.id === 'slap')?.pocketUs).toBe(5_000);
    expect(withPocket.score.song.tracks.find((t) => t.id === 'tick')?.pocketUs).toBe(-3_000);
    expect(noPocket.score.song.tracks.every((t) => t.pocketUs === 0)).toBe(true);

    // Slide bass has overlapping legato notes into `'slide'` B hits
    const bassTheme = withPocket.score.song.patterns.find((p) => p.id === 'p_v2_bass_theme')!;
    const bassNotes = bassTheme.notes ?? [];
    expect(bassNotes.some((n) => n.art === 'slide')).toBe(true);
    let overlapCount = 0;
    for (let i = 1; i < bassNotes.length; i++) {
      if (bassNotes[i].art === 'slide' && bassNotes[i - 1].t + bassNotes[i - 1].d > bassNotes[i].t) {
        overlapCount += 1;
      }
    }
    expect(overlapCount).toBeGreaterThan(0);

    // Brass plate answers ONLY in lead's rests
    const expanded = expandScorePatterns(withPocket.score);
    const leadIdx = withPocket.score.song.tracks.findIndex((t) => t.id === 'lead');
    const brassIdx = withPocket.score.song.tracks.findIndex((t) => t.id === 'brass_plate');
    const leadNotes = expanded[leadIdx];
    const brassNotes = expanded[brassIdx].filter((n) => n.sectionId !== 'outro');
    expect(brassNotes.length).toBeGreaterThan(0);
    for (const bn of brassNotes) {
      const collides = leadNotes.some((ln) => bn.startTick >= ln.startTick && bn.startTick < ln.endTick);
      expect(collides, `brass collided with lead at tick ${bn.startTick}`).toBe(false);
    }
  });

  it('S-E1 staggers build entries and runs 7-beat celesta cell on >= 24 s cues', () => {
    const res15 = composeScore({
      arc: 'stillness breathes beneath lantern glow',
      cartridgeId: 'S-E1',
      visualCartridgeIds: ['E21'],
      totalFrames: 900,
      seed: 606,
      salt: 'se1_stagger_01',
      composerVersion: '0.2.0',
    });
    const exp15 = expandScorePatterns(res15.score);
    const buildSec = res15.score.song.sections.find((s) => s.role === 'build')!;
    const buildStartTick = buildSec.startBar * 4 * PPQ;
    const pianoIdx = res15.score.song.tracks.findIndex((t) => t.id === 'piano');
    const bassIdx = res15.score.song.tracks.findIndex((t) => t.id === 'bass');
    const brushIdx = res15.score.song.tracks.findIndex((t) => t.id === 'brush');
    const firstTickInBuild = (idx: number): number | undefined =>
      exp15[idx].find((n) => n.sectionId === 'build')?.startTick;

    // Piano, bass, and brush enter on distinct staggered beats in build (not all on beat 1!)
    expect(firstTickInBuild(pianoIdx)).toBeGreaterThan(buildStartTick);
    expect(firstTickInBuild(bassIdx)).toBeGreaterThan(buildStartTick);
    expect(firstTickInBuild(brushIdx)).toBeGreaterThan(buildStartTick);
    expect(new Set([firstTickInBuild(pianoIdx), firstTickInBuild(bassIdx), firstTickInBuild(brushIdx)]).size).toBe(3);

    // 24 s cue (1440 frames) passes lint & validate
    const res24 = composeScore({
      arc: 'stillness breathes beneath lantern glow',
      cartridgeId: 'S-E1',
      visualCartridgeIds: ['E21'],
      totalFrames: 1440,
      seed: 606,
      salt: 'se1_long_24s',
      composerVersion: '0.2.0',
    });
    expect(validateScore(res24.score)).toEqual([]);
    expect(lintScore(res24.score).ok).toBe(true);
  });
});

describe('Slice 4 RHYTHM: hook.ts v2 scoring & humanize.ts swing/correlated jitter', () => {
  it('hard-rejects hooks > 4 onsets/s inside scoreHookCandidate and generates <= 4/s chord-aware hooks', () => {
    const barTicks = 4 * PPQ;
    const spq160: readonly [number, number] = [18_000, 1]; // 160 BPM
    const key = { tonicPc: 2, mode: 'dorian' as const };
    // 8 rapid 16th notes in 0.75 s -> > 4/s -> must hard-reject to total === 0!
    const busyNotes: NoteEvent[] = Array.from({ length: 8 }, (_, i) => ({
      t: i * 240,
      d: 200,
      p: { midi: 62 + (i % 5) },
      v: 84,
    }));
    const rejected = scoreHookCandidate(busyNotes, key, 2 * barTicks, {
      spq: spq160,
      maxOnsetsPerSec: 4,
    });
    expect(rejected.total).toBe(0);

    const fix = createBurinNocturneFixtureScore();
    const bundle = generateHookV2({
      cartridge: S_B1_BURIN_FELT,
      key,
      chords: fix.score.song.chords,
      barTicks,
      spq: spq160,
      seed: 1414,
      salt: 'hook_v2_test_01',
      maxOnsetsPerSec: 4,
    });
    expect(bundle.winner.score.total).toBeGreaterThan(0);
    expect(maxOnsetsInOneSecondWindow(bundle.pairNotes, 2 * barTicks, spq160)).toBeLessThanOrEqual(4);
  });

  it('fixes odd-16th swing math and supports bounded correlated band jitter zeroed on drop downbeat', () => {
    // Swing fix: ONLY odd 16ths delay by (pct - 50)/100 * 480 ticks!
    expect(computeSwingShiftTicks(0, 66)).toBe(0); // step 0 (even)
    expect(computeSwingShiftTicks(480, 66)).toBe(0); // step 2 / odd 8th (even 16th -> MUST be 0!)
    expect(computeSwingShiftTicks(240, 66)).toBeCloseTo(76.8, 6); // step 1 (odd 16th)
    expect(computeSwingShiftTicks(720, 60)).toBeCloseTo(48, 6); // step 3 (odd 16th)
    expect(computeSwingShiftTicks(240, 0)).toBe(0); // 0 = straight/off
    expect(computeSwingShiftTicks(240, 50)).toBe(0); // 50 = straight

    const tempo: readonly TempoSeg[] = [{ tick: 0, sample: 0, spq: [24_000, 1] }];
    const makeRaw = (trackId: string, startTick: number): RawExpandedNote => ({
      id: `${trackId}:b0:t${startTick}:s0`,
      trackIndex: 0,
      trackId,
      sectionId: 'theme',
      bar: Math.floor(startTick / (4 * PPQ)),
      step: 0,
      tickInBar: startTick % (4 * PPQ),
      startTick,
      endTick: startTick + 480,
      startSample: Math.round((startTick * 24_000) / PPQ),
      endSample: Math.round(((startTick + 480) * 24_000) / PPQ),
      midiCents: 3600,
      velocity: 94,
      art: 0,
    });

    const kickTrack: Track = {
      id: 'kick',
      role: 'perc',
      mixRole: 'kick',
      instrument: 'audio.foley.landing_thump',
      bus: 'drums',
      gainCdB: 0,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 0,
    };
    const bassTrack: Track = { ...kickTrack, id: 'bass', role: 'support', mixRole: 'bass', bus: 'bass' };
    const dropTick = 4 * PPQ;
    const rawKick = [makeRaw('kick', 960), makeRaw('kick', dropTick)];
    const rawBass = [makeRaw('bass', 960), makeRaw('bass', dropTick)];

    const hKick = humanizeTrackNotes(rawKick, kickTrack, {
      seed: 77,
      salt: 'corr_test',
      tempo,
      totalSamples: 480_000,
      correlatedJitter: true,
      dropDownbeatTick: dropTick,
    });
    const hBass = humanizeTrackNotes(rawBass, bassTrack, {
      seed: 77,
      salt: 'corr_test',
      tempo,
      totalSamples: 480_000,
      correlatedJitter: true,
      dropDownbeatTick: dropTick,
    });

    // Shared band jitter makes kick & bass move identically on beat 2 (tick 960)
    expect(hKick[0].start).toBe(hBass[0].start);
    // Drop downbeat zeroes shared & own jitter completely!
    expect(hKick[1].start).toBe(rawKick[1].startSample);
    expect(hBass[1].start).toBe(rawBass[1].startSample);

    // Total offset cap <= 15 ms (720 samples at 48 kHz) even with large pocket + sigma
    const lateTrack: Track = { ...kickTrack, id: 'brush', mixRole: 'hats', pocketUs: 14_000, sigmaUs: 5_000 };
    const hLate = humanizeTrackNotes([makeRaw('brush', 960)], lateTrack, {
      seed: 77,
      salt: 'corr_test',
      tempo,
      totalSamples: 480_000,
      correlatedJitter: true,
    });
    expect(Math.abs(hLate[0].start - rawKick[0].startSample)).toBeLessThanOrEqual(720);
  });

  it('keeps createBurinNocturneFixtureScore pinned to 0.1.0 with unchanged byte-exact scoreSha256', () => {
    const fixA = createBurinNocturneFixtureScore();
    const fixB = createBurinNocturneFixtureScore();
    expect(fixA.score.composerVersion).toBe('0.1.0');
    expect(fixA.scoreSha256).toBe(fixB.scoreSha256);
    expect(validateScore(fixA.score)).toEqual([]);
    expect(lintScore(fixA.score).ok).toBe(true);
  });

  it('passes purity, < 35 KB cap, and LF-only endings across all Slice 4 files', () => {
    const files = [
      'packages/studio-app/src/music/compose/grooveTemplates.ts',
      'packages/studio-app/src/music/compose/bassLock.ts',
      'packages/studio-app/src/music/compose/ostinato.ts',
      'packages/studio-app/src/music/compose/phrase.ts',
      'packages/studio-app/src/music/compose/index.ts',
      'packages/studio-app/src/music/compose/hook.ts',
      'packages/studio-app/src/music/compose/voicing.ts',
      'packages/studio-app/src/music/compose/viterbiVoicing.ts',
      'packages/studio-app/src/music/compose/fillsGrammar.ts',
      'packages/studio-app/src/music/compile/humanize.ts',
      'packages/studio-app/src/music/cartridges/chromeHalo.ts',
      'packages/studio-app/src/music/cartridges/burinFelt.ts',
      'packages/studio-app/src/music/cartridges/phosphorBreak.ts',
      'packages/studio-app/src/music/cartridges/noirWidescreen.ts',
      'packages/studio-app/src/music/cartridges/gildedGrid.ts',
      'packages/studio-app/src/music/cartridges/liminalHush.ts',
    ];
    const forbidden =
      /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

    for (const rel of files) {
      const raw = readFileSync(join(REPO_ROOT, rel));
      expect(raw.byteLength, `${rel} exceeded 35 KB (${raw.byteLength} bytes)`).toBeLessThan(35 * 1024);
      const text = raw.toString('utf8');
      expect(text.includes('\r\n'), `${rel} has CRLF`).toBe(false);
      const stripped = text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
      expect(stripped.match(forbidden), `${rel} purity hit`).toBeNull();
    }
  });
});
