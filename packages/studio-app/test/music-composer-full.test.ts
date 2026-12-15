/**
 * Phase 2 Slice `music-composer-full` test suite:
 *  - Viterbi DP 4-voice chord voicer (L1 smoothness, zero parallel 5ths/8ves, determinism)
 *  - Contrary/oblique counter-melody generator (majority contrary/oblique, zero unison, S1 <= 4/s)
 *  - Exact integer Bjorklund Euclidean rhythms (`(3,8)` tresillo, `(5,16)`) & polymeter (`5/16`, `7/16`, `3+3+2`)
 *  - Section transition fills grammar (`roll`, `dropout`, `pickup`, hush protection, determinism)
 *  - All 9 typed MCP-safe `arrangeOps` + diff/invalidation + lock-aware regeneration + taste translator
 *  - Multi-variant deterministic composer (`composeScoreVariants(..., 5)`)
 *  - Purity, `< 35 KB` file cap, and LF-only hygiene across all 6 new modules
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLES_PER_FRAME,
  tickToSample,
  validateScore,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type PictureAnchor,
  type ScoreKey,
  type Section,
  type Track,
} from '@sakugra/contracts';
import {
  S_B1_BURIN_FELT,
  composeScore,
  createBurinNocturneFixtureScore,
  generateHook,
  planForm,
  voiceChords,
} from '../src/music/compose/index.ts';
import {
  applyArrangeOps,
  translateMusicAdjustPhrase,
  type ArrangeOp,
} from '../src/music/compose/arrangeOps.ts';
import { generateCounterMelody } from '../src/music/compose/counterMelody.ts';
import {
  applySectionFills,
  buildDropoutFillPattern,
  buildPickupFillPattern,
  buildRollFillPattern,
} from '../src/music/compose/fillsGrammar.ts';
import {
  POLYMETER_PRESETS,
  bjorklund,
  expandPolymetricGrid,
  lcmInt,
} from '../src/music/compose/polymeter.ts';
import {
  composeScoreVariants,
  extractScoreHookFingerprint,
} from '../src/music/compose/variants.ts';
import {
  measureVoicingMetrics,
  viterbiVoiceChords,
  viterbiVoiceChordsForSections,
} from '../src/music/compose/viterbiVoicing.ts';
import { lintS1 } from '../src/music/lint/s1.ts';
import { lintS2 } from '../src/music/lint/s2.ts';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const COMPOSE_DIR = join(THIS_DIR, '..', 'src', 'music', 'compose');

const BURIN_ANCHORS: readonly PictureAnchor[] = [
  { frame: 960, kind: 'hitstop', want: 'impact', weight: 10 },
];

describe('Viterbi DP 4-voice chord voicer (viterbiVoicing.ts)', () => {
  const barTicks = 4 * PPQ;
  const fourChordProg: readonly ChordEvent[] = [
    { tick: 0 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'm7', bassPc: 2 }, // Dm7
    { tick: 1 * barTicks, durationTicks: barTicks, rootPc: 7, quality: '7', bassPc: 7 }, // G7
    { tick: 2 * barTicks, durationTicks: barTicks, rootPc: 0, quality: 'maj7', bassPc: 0 }, // Cmaj7
    { tick: 3 * barTicks, durationTicks: barTicks, rootPc: 9, quality: 'm7', bassPc: 9 }, // Am7
  ];

  const parallelProneTriads: readonly ChordEvent[] = [
    { tick: 0 * barTicks, durationTicks: barTicks, rootPc: 0, quality: 'min', bassPc: 0 }, // Cm
    { tick: 1 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'min', bassPc: 2 }, // Dm
    { tick: 2 * barTicks, durationTicks: barTicks, rootPc: 4, quality: 'min', bassPc: 4 }, // Em
    { tick: 3 * barTicks, durationTicks: barTicks, rootPc: 5, quality: 'maj', bassPc: 5 }, // F
  ];

  it('produces smoother (lower or equal L1 motion) voicings with zero parallel fifths/octaves', () => {
    const sections = planForm(4, 3);
    const greedy = voiceChords(fourChordProg, sections, barTicks);
    const greedyMetrics = measureVoicingMetrics(greedy.voicedChords);

    const vitA = viterbiVoiceChords(fourChordProg);
    const vitB = viterbiVoiceChords(fourChordProg);

    // Deterministic tie-breaking & exact repeatability.
    expect(vitA).toEqual(vitB);
    expect(vitA.voicedChords).toHaveLength(4);

    // Every chord has 4 strictly ascending MIDI pitches inside default 48..76 bounds.
    for (const ch of vitA.voicedChords) {
      expect(ch.midi).toBeDefined();
      expect(ch.midi!).toHaveLength(4);
      for (let i = 0; i < ch.midi!.length; i++) {
        expect(ch.midi![i]).toBeGreaterThanOrEqual(48);
        expect(ch.midi![i]).toBeLessThanOrEqual(76);
        if (i > 0) expect(ch.midi![i]).toBeGreaterThan(ch.midi![i - 1]);
      }
    }

    // Smoother or equal L1 voice-leading motion vs greedy voicer, zero parallel 5ths/8ves, zero crossings.
    expect(vitA.metrics.totalL1Motion).toBeLessThanOrEqual(greedyMetrics.totalL1Motion);
    expect(vitA.metrics.parallelOuterCount).toBe(0);
    expect(vitA.metrics.parallelAnyCount).toBe(0);
    expect(vitA.metrics.voiceCrossings).toBe(0);
    expect(vitA.metrics.maxVoiceLeap).toBeLessThanOrEqual(7);
  });

  it('eliminates parallel fifths/octaves on stepwise parallel-prone triads and builds pad patterns', () => {
    const vit = viterbiVoiceChords(parallelProneTriads, { minMidi: 48, maxMidi: 76 });
    expect(vit.metrics.parallelOuterCount).toBe(0);
    expect(vit.metrics.parallelAnyCount).toBe(0);
    expect(vit.metrics.voiceCrossings).toBe(0);

    // Every 4-voice triad stays strictly within 48..76.
    for (const ch of vit.voicedChords) {
      expect(ch.midi).toHaveLength(4);
      expect(ch.midi![0]).toBeGreaterThanOrEqual(48);
      expect(ch.midi![3]).toBeLessThanOrEqual(76);
    }

    const sections = planForm(4, 3);
    const withPats = viterbiVoiceChordsForSections(fourChordProg, sections, barTicks);
    expect(withPats.sectionOrders.hush).toEqual([]);
    expect(withPats.patterns.length).toBeGreaterThan(0);
  });
});

describe('Contrary/oblique counter-melody generator (counterMelody.ts)', () => {
  it('maintains contrary/oblique motion majority, zero unison collisions, and S1 <= 4 onsets/sec', () => {
    const barTicks = 4 * PPQ;
    const key: ScoreKey = { tonicPc: 2, mode: 'dorian' };
    const sections = planForm(12, 8);
    const fix = createBurinNocturneFixtureScore();
    const hookRes = generateHook({
      cartridge: S_B1_BURIN_FELT,
      sections,
      key,
      barTicks,
      seed: 1414,
      salt: 'counter_test_salt_01',
    });

    const resA = generateCounterMelody(
      hookRes.winner.notes,
      fix.score.song.chords,
      key,
      sections,
      {
        barTicks,
        seed: 1414,
        salt: 'counter_test_salt_01',
        tempoSeg: { tick: 0, sample: 0, spq: [24000, 1] },
      },
    );
    const resB = generateCounterMelody(
      hookRes.winner.notes,
      fix.score.song.chords,
      key,
      sections,
      {
        barTicks,
        seed: 1414,
        salt: 'counter_test_salt_01',
        tempoSeg: { tick: 0, sample: 0, spq: [24000, 1] },
      },
    );

    expect(resA).toEqual(resB);
    expect(resA.notes.length).toBeGreaterThanOrEqual(8);

    // Majority contrary + oblique motion over similar motion.
    const { contraryCount, obliqueCount, similarCount, unisonCollisions, maxOnsetsPerSec } = resA.metrics;
    expect(contraryCount + obliqueCount).toBeGreaterThan(similarCount);
    expect(unisonCollisions).toBe(0);
    expect(maxOnsetsPerSec).toBeLessThanOrEqual(4);

    // Hush section remains completely silent.
    expect(resA.sectionOrders.hush).toEqual([]);

    // Verify zero onset-density S1 violations when attached to a Score.
    const counterTrack: Track = {
      id: 'counter',
      role: 'bed',
      mixRole: 'support',
      instrument: 'music.patches.felt_piano',
      bus: 'music',
      gainCdB: -500,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1500,
    };
    const scoreWithCounter = {
      ...fix.score,
      song: {
        ...fix.score.song,
        tracks: [...fix.score.song.tracks, counterTrack],
        patterns: [...fix.score.song.patterns, ...resA.patterns],
        sections: fix.score.song.sections.map((s) => ({
          ...s,
          order: [...s.order, ...(resA.sectionOrders[s.id] ?? [])],
        })),
      },
    };
    const s1Issues = lintS1(scoreWithCounter).filter((i) => i.code === 'S1_ONSET_DENSITY_EXCEEDED');
    expect(s1Issues).toEqual([]);
  });

  it('rests during rhythmically dense hero hook half-bars', () => {
    const barTicks = 4 * PPQ;
    const key: ScoreKey = { tonicPc: 2, mode: 'dorian' };
    const sections = [{ id: 'theme', role: 'theme' as const, startBar: 0, bars: 2, energy: 600 }];
    const chords: ChordEvent[] = [
      { tick: 0, durationTicks: barTicks, rootPc: 2, quality: 'm7', midi: [50, 57, 62, 65] },
      { tick: barTicks, durationTicks: barTicks, rootPc: 7, quality: '7', midi: [50, 55, 59, 65] },
    ];
    // Bar 0 first half is very dense (4 eighth-note hero onsets); bar 1 is sparse.
    const denseHook: NoteEvent[] = [
      { t: 0, d: 480, p: { midi: 69 }, v: 90 },
      { t: 480, d: 480, p: { midi: 71 }, v: 85 },
      { t: 960, d: 480, p: { midi: 72 }, v: 88 },
      { t: 1440, d: 480, p: { midi: 74 }, v: 92 },
      { t: barTicks, d: 1920, p: { midi: 72 }, v: 90 },
    ];
    const res = generateCounterMelody(denseHook, chords, key, sections, {
      barTicks,
      seed: 7,
      salt: 'dense_rest_test',
    });
    // Zero counter-melody attacks inside the dense first half of bar 0 [0, 1920).
    const attacksInDenseHalf = res.notes.filter((n) => n.t >= 0 && n.t < barTicks / 2);
    expect(attacksInDenseHalf).toHaveLength(0);
    // Counter-melody answers cleanly during the sparse bar 1.
    const attacksInSparseBar = res.notes.filter((n) => n.t >= barTicks);
    expect(attacksInSparseBar.length).toBeGreaterThan(0);
  });
});

describe('Bjorklund Euclidean rhythms & polymeter (polymeter.ts)', () => {
  it('generates exact E(3,8) tresillo X..X..X. and E(5,16) Euclidean patterns', () => {
    const e38 = bjorklund(3, 8);
    expect(e38.grid).toBe('X..X..X.');
    expect(e38.pattern).toEqual([true, false, false, true, false, false, true, false]);
    expect(e38.grid16).toBe('X..x..x.X..x..x.');

    const e516 = bjorklund(5, 16);
    expect(e516.pattern).toHaveLength(16);
    expect(e516.pattern.filter(Boolean)).toHaveLength(5);
    expect(e516.grid).toBe('X..X..X..X..X...');
    expect(e516.grid16).toHaveLength(16);
    expect(e516.grid16.replace(/\./g, '')).toHaveLength(5);

    // Rotation shifts circularly and preserves pulse count.
    const e38Rot1 = bjorklund(3, 8, 1);
    expect(e38Rot1.grid).toBe('.X..X..X');
    expect(e38Rot1.pattern.filter(Boolean)).toHaveLength(3);
  });

  it('expands polymetric 5/16, 7/16, and 3+3+2 grids with exact integer LCM cycles for S-F1 and S-C1', () => {
    const p5 = POLYMETER_PRESETS.gilded_5_16();
    const exp5 = expandPolymetricGrid(p5.pattern, 32, 5, 16);
    expect(exp5.grid).toHaveLength(32);
    expect(exp5.barGrids).toHaveLength(2);
    expect(exp5.barGrids[0]).toHaveLength(16);
    expect(exp5.cycleLengthSteps).toBe(lcmInt(5, 16)); // 80
    expect(exp5.phaseOffsetAtEnd).toBe(32 % 5); // 2

    const p7 = POLYMETER_PRESETS.gilded_7_16();
    const exp7 = expandPolymetricGrid(p7.grid, 64, 7, 16);
    expect(exp7.grid).toHaveLength(64);
    expect(exp7.barGrids).toHaveLength(4);
    expect(exp7.cycleLengthSteps).toBe(lcmInt(7, 16)); // 112
    expect(exp7.phaseOffsetAtEnd).toBe(64 % 7); // 1

    const expTresillo = expandPolymetricGrid('X..X..X.', 16, 8, 16);
    expect(expTresillo.grid).toBe('X..x..x.X..x..x.');
    expect(expTresillo.cycleLengthSteps).toBe(16);
    expect(expTresillo.phaseOffsetAtEnd).toBe(0);
  });
});

describe('Deterministic section transition fills grammar (fillsGrammar.ts)', () => {
  it('generates deterministic roll, dropout, and pickup fills while protecting hush sections', () => {
    const fix = createBurinNocturneFixtureScore().score;
    const barTicks = 4 * PPQ;

    const runA = applySectionFills(
      fix.song.sections,
      fix.song.patterns,
      fix.song.tracks,
      1414,
      'fills_salt_001',
      { barTicks },
    );
    const runB = applySectionFills(
      fix.song.sections,
      fix.song.patterns,
      fix.song.tracks,
      1414,
      'fills_salt_001',
      { barTicks },
    );

    expect(runA).toEqual(runB);

    const kinds = new Set(runA.appliedFills.map((f) => f.fill));
    expect(kinds.has('pickup')).toBe(true); // intro -> theme
    expect(kinds.has('roll')).toBe(true); // theme -> build
    expect(kinds.has('dropout')).toBe(true); // build -> hush

    // Never injects fills inside `hush`.
    expect(runA.appliedFills.some((f) => f.sectionId === 'hush')).toBe(false);
    expect(runA.sections.find((s) => s.role === 'hush')?.order).toEqual([]);

    // Verify concrete pattern mechanics for each fill type.
    const snareTrack: Track = {
      id: 'snare',
      role: 'perc',
      mixRole: 'snare',
      instrument: 'audio.foley.brush_swatter',
      bus: 'drums',
      drumKey: 38,
      gainCdB: -300,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1000,
    };
    const notePat: Pattern = {
      id: 'p_base_notes',
      lengthTicks: barTicks,
      notes: [
        { t: 0, d: 960, p: { midi: 62 }, v: 80 },
        { t: 1920, d: 960, p: { midi: 65 }, v: 82 },
        { t: 2880, d: 960, p: { midi: 67 }, v: 84 },
      ],
    };

    // Roll: 4 ascending 16ths on beat 4 with crescendo velocities.
    const rollPat = buildRollFillPattern(notePat, snareTrack, barTicks, 42, 'salt_r', 5, 'p_roll_test');
    const rollBeat4 = (rollPat.notes ?? []).filter((n) => n.t >= 2880);
    expect(rollBeat4).toHaveLength(4);
    for (let i = 1; i < rollBeat4.length; i++) {
      expect(rollBeat4[i].v).toBeGreaterThan(rollBeat4[i - 1].v);
    }

    // Dropout: zero events on beat 4 (>= 2880 ticks).
    const dropPat = buildDropoutFillPattern(notePat, barTicks, 'p_drop_test');
    expect((dropPat.notes ?? []).every((n) => n.t < 2880 && n.t + n.d <= 2880)).toBe(true);

    const gridDrop = buildDropoutFillPattern(
      { id: 'p_g', lengthTicks: barTicks, grid: 'X..x..x.X..x..x.' },
      barTicks,
      'p_g_drop',
    );
    expect(gridDrop.grid!.endsWith('....')).toBe(true);

    // Pickup: 2-note anacrusis on beat 4 (2880 and 3360).
    const pickupPat = buildPickupFillPattern(notePat, snareTrack, barTicks, 42, 'salt_p', 1, 'p_pickup_test');
    const pickupBeat4 = (pickupPat.notes ?? []).filter((n) => n.t >= 2880);
    expect(pickupBeat4).toHaveLength(2);
    expect(pickupBeat4[1].v).toBeGreaterThan(pickupBeat4[0].v);

    // Section list remains schema-valid when plugged into the Score.
    const filledScore = {
      ...fix,
      song: {
        ...fix.song,
        sections: runA.sections,
        patterns: runA.patterns,
      },
    };
    expect(validateScore(filledScore)).toEqual([]);
  });
});

describe('All 9 MCP-safe arrangeOps, lock-aware regen, diff/invalidation & taste translator (arrangeOps.ts)', () => {
  it('enforces NO setNotes operation and rejects unknown ops', () => {
    const base = createBurinNocturneFixtureScore().score;
    expect(() =>
      applyArrangeOps(base, [{ op: 'setNotes', trackId: 'piano', notes: [] } as unknown as ArrangeOp]),
    ).toThrow(/unsupported operation "setNotes"/);
  });

  it('1. moveDrop clamps inside 60..85%, shifts hush/drop/outro, and moves riser/vacuum/impact atomically', () => {
    const base = createBurinNocturneFixtureScore().score;
    const totalSamples = base.clock.totalFrames * SAMPLES_PER_FRAME;
    const barTicks = 4 * PPQ;

    // Move drop from bar 8 -> bar 9 (75%, legal inside 60..85%).
    const moved = applyArrangeOps(base, [{ op: 'moveDrop', toBar: 9 }]);
    expect(validateScore(moved.score)).toEqual([]);
    expect(moved.score.brief.climaxTick).toBe(9 * barTicks);
    const dropSec = moved.score.song.sections.find((s) => s.role === 'drop')!;
    const hushSec = moved.score.song.sections.find((s) => s.role === 'hush')!;
    expect(dropSec.startBar).toBe(9);
    expect(hushSec.startBar).toBe(8);

    const expectedDropSample = tickToSample(moved.score.tempo[0], 9 * barTicks);
    const imp = moved.score.song.cues.find((c) => c.kind === 'impact')!;
    const vac = moved.score.song.cues.find((c) => c.kind === 'vacuum')!;
    const ris = moved.score.song.cues.find((c) => c.kind === 'riser')!;
    expect(imp.kind === 'impact' && imp.atSample).toBe(expectedDropSample);
    expect(vac.kind === 'vacuum' && vac.endSample).toBe(expectedDropSample);
    expect(ris.kind === 'riser' && vac.kind === 'vacuum' && ris.endSample).toBe(
      expectedDropSample - vac.frames * SAMPLES_PER_FRAME,
    );
    expect(lintS2(moved.score)).toEqual([]);

    // Clamp under-range (toBar: 1) and over-range (toBar: 11) strictly inside 60..85%.
    const clampedLo = applyArrangeOps(base, [{ op: 'moveDrop', toBar: 1 }]);
    const loSample = tickToSample(clampedLo.score.tempo[0], clampedLo.score.brief.climaxTick);
    expect(loSample / totalSamples).toBeGreaterThanOrEqual(0.6);
    expect(loSample / totalSamples).toBeLessThanOrEqual(0.85);

    const clampedHi = applyArrangeOps(base, [{ op: 'moveDrop', toBar: 11 }]);
    const hiSample = tickToSample(clampedHi.score.tempo[0], clampedHi.score.brief.climaxTick);
    expect(hiSample / totalSamples).toBeGreaterThanOrEqual(0.6);
    expect(hiSample / totalSamples).toBeLessThanOrEqual(0.85);
  });

  it('2 & 3. setSectionEnergy and swapInstrument update score and invalidate only affected bus:bars', () => {
    const base = createBurinNocturneFixtureScore().score;

    const energyRes = applyArrangeOps(base, [
      { op: 'setSectionEnergy', sectionId: 'build', energy: 420 },
    ]);
    expect(energyRes.score.song.sections.find((s) => s.id === 'build')?.energy).toBe(420);
    // Build is bar 6 only; every invalidated key must end in ':6'.
    expect(energyRes.diff.stemBarsInvalidated.length).toBeGreaterThan(0);
    expect(energyRes.diff.stemBarsInvalidated.every((k) => k.endsWith(':6'))).toBe(true);

    // Clamp out-of-bounds energy to 0..1000.
    const clampHi = applyArrangeOps(base, [
      { op: 'setSectionEnergy', sectionId: 'drop', energy: 1500 },
    ]);
    expect(clampHi.score.song.sections.find((s) => s.id === 'drop')?.energy).toBe(1000);

    // swapInstrument on `bass` only invalidates `bass:*` bars.
    const swapRes = applyArrangeOps(base, [
      { op: 'swapInstrument', trackId: 'bass', vaultId: 'music.patches.glass_pad' },
    ]);
    expect(swapRes.score.song.tracks.find((t) => t.id === 'bass')?.instrument).toBe(
      'music.patches.glass_pad',
    );
    expect(swapRes.diff.stemBarsInvalidated.length).toBeGreaterThan(0);
    expect(swapRes.diff.stemBarsInvalidated.every((k) => k.startsWith('bass:'))).toBe(true);
  });

  it('4, 5 & 6. lock + regenerate preserves locked target byte-identically; unlocked hook regen only invalidates music:*', () => {
    const base = createBurinNocturneFixtureScore().score;

    // Lock `hook`, then regenerate `hook` -> byte-identical hook events & zero invalidations.
    const locked = applyArrangeOps(base, [{ op: 'lock', id: 'hook' }]);
    expect(locked.score.locks).toContain('hook');
    expect(locked.diff.stemBarsInvalidated).toEqual([]);

    const lockedRegen = applyArrangeOps(locked.score, [
      { op: 'regenerate', target: 'hook', seed: 98765 },
    ]);
    expect(lockedRegen.scoreSha256).toBe(locked.scoreSha256);
    expect(lockedRegen.diff.eventsAdded).toBe(0);
    expect(lockedRegen.diff.eventsRemoved).toBe(0);
    expect(lockedRegen.diff.eventsChanged).toBe(0);
    expect(lockedRegen.diff.stemBarsInvalidated).toEqual([]);

    // Unlock `hook`, then regenerate `hook` -> changes hook events, invalidates ONLY `music:*` (no drums/bass).
    const unlocked = applyArrangeOps(locked.score, [{ op: 'unlock', id: 'hook' }]);
    expect(unlocked.score.locks).not.toContain('hook');

    const regenHook = applyArrangeOps(unlocked.score, [
      { op: 'regenerate', target: 'hook', seed: 98765 },
    ]);
    expect(regenHook.scoreSha256).not.toBe(unlocked.scoreSha256);
    expect(
      regenHook.diff.eventsAdded + regenHook.diff.eventsRemoved + regenHook.diff.eventsChanged,
    ).toBeGreaterThan(0);
    expect(regenHook.diff.stemBarsInvalidated.length).toBeGreaterThan(0);
    expect(regenHook.diff.stemBarsInvalidated.every((k) => k.startsWith('music:'))).toBe(true);
    expect(regenHook.diff.stemBarsInvalidated.some((k) => k.startsWith('drums:'))).toBe(false);
    expect(regenHook.diff.stemBarsInvalidated.some((k) => k.startsWith('bass:'))).toBe(false);

    // Regenerating `drums`, `bass`, and `harmony` respects isolation as well.
    const regenDrums = applyArrangeOps(base, [{ op: 'regenerate', target: 'drums', seed: 555 }]);
    expect(regenDrums.diff.stemBarsInvalidated.length).toBeGreaterThan(0);
    expect(
      regenDrums.diff.stemBarsInvalidated.every(
        (k) => k.startsWith('drums:') || k.startsWith('foley:'),
      ),
    ).toBe(true);

    const regenBass = applyArrangeOps(base, [{ op: 'regenerate', target: 'bass', seed: 777 }]);
    expect(regenBass.diff.stemBarsInvalidated.every((k) => k.startsWith('bass:'))).toBe(true);

    const regenHarmony = applyArrangeOps(base, [{ op: 'regenerate', target: 'harmony', seed: 888 }]);
    expect(regenHarmony.diff.stemBarsInvalidated.length).toBeGreaterThan(0);
    expect(regenHarmony.diff.stemBarsInvalidated.every((k) => k.startsWith('music:'))).toBe(true);
  });

  it('7, 8 & 9. setTempo, setVacuum (clamped 3..12), and mute/unmute behave cleanly', () => {
    const base = createBurinNocturneFixtureScore().score;

    // 7. setTempo converts BPM to exact rational spq and shifts cues atomically.
    const tempoRes = applyArrangeOps(base, [{ op: 'setTempo', bpm: 90 }]);
    expect(tempoRes.score.tempo[0].spq).toEqual([32000, 1]);
    const expectedDrop90 = tickToSample(tempoRes.score.tempo[0], tempoRes.score.brief.climaxTick);
    const imp90 = tempoRes.score.song.cues.find((c) => c.kind === 'impact')!;
    const vac90 = tempoRes.score.song.cues.find((c) => c.kind === 'vacuum')!;
    expect(imp90.kind === 'impact' && imp90.atSample).toBe(expectedDrop90);
    expect(vac90.kind === 'vacuum' && vac90.endSample).toBe(expectedDrop90);
    expect(lintS2(tempoRes.score)).toEqual([]);

    // 8. setVacuum clamps to S2-legal 3..12 frames and updates riser.endSample cleanly.
    const vacLow = applyArrangeOps(base, [{ op: 'setVacuum', frames: 1 }]);
    const vacHigh = applyArrangeOps(base, [{ op: 'setVacuum', frames: 25 }]);
    const vacMid = applyArrangeOps(base, [{ op: 'setVacuum', frames: 6 }]);

    const getVac = (s: typeof base) => s.song.cues.find((c) => c.kind === 'vacuum')!;
    const getRis = (s: typeof base) => s.song.cues.find((c) => c.kind === 'riser')!;
    expect(getVac(vacLow.score).kind === 'vacuum' && (getVac(vacLow.score) as { frames: number }).frames).toBe(3);
    expect(getVac(vacHigh.score).kind === 'vacuum' && (getVac(vacHigh.score) as { frames: number }).frames).toBe(12);
    expect(getVac(vacMid.score).kind === 'vacuum' && (getVac(vacMid.score) as { frames: number }).frames).toBe(6);
    expect(
      getRis(vacMid.score).kind === 'riser' &&
        (getRis(vacMid.score) as { endSample: number }).endSample,
    ).toBe(768_000 - 6 * SAMPLES_PER_FRAME);
    expect(lintS2(vacLow.score)).toEqual([]);
    expect(lintS2(vacMid.score)).toEqual([]);
    expect(lintS2(vacHigh.score)).toEqual([]);

    // 9. mute removes track only from target section and unmute restores it.
    const muted = applyArrangeOps(base, [
      { op: 'mute', trackId: 'brush', sectionId: 'theme', muted: true },
    ]);
    const themeOrders = muted.score.song.sections.find((s) => s.id === 'theme')!.order;
    const dropOrders = muted.score.song.sections.find((s) => s.id === 'drop')!.order;
    expect(themeOrders.some((o) => o.trackId === 'brush')).toBe(false);
    expect(dropOrders.some((o) => o.trackId === 'brush')).toBe(true);
    expect(muted.diff.eventsRemoved).toBeGreaterThan(0);
    expect(muted.diff.stemBarsInvalidated.every((k) => k.startsWith('drums:'))).toBe(true);

    const unmuted = applyArrangeOps(muted.score, [
      { op: 'mute', trackId: 'brush', sectionId: 'theme', muted: false },
    ]);
    expect(
      unmuted.score.song.sections.find((s) => s.id === 'theme')!.order.some((o) => o.trackId === 'brush'),
    ).toBe(true);
    expect(unmuted.diff.eventsAdded).toBeGreaterThan(0);
  });

  it('translates all 8 creative taste phrases cleanly into legal ArrangeOp[]', () => {
    const base = createBurinNocturneFixtureScore().score;
    const phrases = [
      'hit harder',
      'more air',
      'later drop',
      'earlier drop',
      'more space',
      'tighter vacuum',
      'lock hook',
      'new hook',
    ];

    for (const phrase of phrases) {
      const ops = translateMusicAdjustPhrase(phrase, base);
      expect(ops.length, `phrase "${phrase}" returned no ops`).toBeGreaterThan(0);
      const applied = applyArrangeOps(base, ops);
      expect(validateScore(applied.score), `phrase "${phrase}" yielded invalid score`).toEqual([]);
      expect(lintS2(applied.score), `phrase "${phrase}" broke S2`).toEqual([]);
    }
  });
});

describe('Multi-variant deterministic composer (variants.ts)', () => {
  it('composeScoreVariants(..., 5) produces 5 valid, distinct scores deterministically', () => {
    const opts = {
      arc: 'ink dries, breath held, bell breaks',
      cartridgeId: 'S-B1',
      visualCartridgeIds: ['B07'],
      totalFrames: 1440,
      seed: 1414,
      salt: 'variants_test_salt_0001',
      anchors: BURIN_ANCHORS,
    };

    const runA = composeScoreVariants(opts, 5);
    const runB = composeScoreVariants(opts, 5);

    expect(runA.variants).toHaveLength(5);
    expect(runA.distinctFingerprints).toBe(5);
    expect(runA.variants.map((v) => v.scoreSha256)).toEqual(runB.variants.map((v) => v.scoreSha256));
    expect(runA.variants.map((v) => v.hookFingerprint)).toEqual(
      runB.variants.map((v) => v.hookFingerprint),
    );

    const hashes = new Set(runA.variants.map((v) => v.scoreSha256));
    const fps = new Set(runA.variants.map((v) => v.hookFingerprint));
    expect(hashes.size).toBe(5);
    expect(fps.size).toBe(5);

    for (const v of runA.variants) {
      expect(validateScore(v.score)).toEqual([]);
      expect(extractScoreHookFingerprint(v.score)).toBe(v.hookFingerprint);
      expect(lintS2(v.score)).toEqual([]);
    }

    // Reject counts outside 1..5.
    expect(() => composeScoreVariants(opts, 0)).toThrow(/1\.\.5/);
    expect(() => composeScoreVariants(opts, 6)).toThrow(/1\.\.5/);
  });
});

describe('Phase 2 music-composer-full purity, size cap (< 35 KB), and LF hygiene', () => {
  const NEW_FILES = [
    'viterbiVoicing.ts',
    'counterMelody.ts',
    'fillsGrammar.ts',
    'polymeter.ts',
    'arrangeOps.ts',
    'variants.ts',
  ] as const;

  const FORBIDDEN =
    /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

  function stripCommentsAndStrings(src: string): string {
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
      const ch = src[i];
      const next = i + 1 < n ? src[i + 1] : '';
      if (ch === '/' && next === '*') {
        out += '  ';
        i += 2;
        while (i < n) {
          if (src[i] === '*' && i + 1 < n && src[i + 1] === '/') {
            out += '  ';
            i += 2;
            break;
          }
          out += src[i] === '\n' ? '\n' : ' ';
          i++;
        }
        continue;
      }
      if (ch === '/' && next === '/') {
        out += '  ';
        i += 2;
        while (i < n && src[i] !== '\n') {
          out += ' ';
          i++;
        }
        continue;
      }
      if (ch === '\'' || ch === '"') {
        const quote = ch;
        out += ' ';
        i++;
        while (i < n) {
          if (src[i] === '\\' && i + 1 < n) {
            out += src[i + 1] === '\n' ? ' \n' : '  ';
            i += 2;
            continue;
          }
          const cur = src[i];
          out += cur === '\n' ? '\n' : ' ';
          i++;
          if (cur === quote) break;
        }
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  it('passes zero forbidden math/random/Date/localeCompare/Intl, < 35 KB cap, and LF-only endings', () => {
    for (const file of NEW_FILES) {
      const fullPath = join(COMPOSE_DIR, file);
      const raw = readFileSync(fullPath, 'utf8');
      const byteLen = Buffer.byteLength(raw, 'utf8');
      expect(byteLen, `${file} exceeded 35 KB cap (${byteLen} bytes)`).toBeLessThan(35_000);
      expect(raw.includes('\r'), `${file} contains CRLF`).toBe(false);

      const cleaned = stripCommentsAndStrings(raw);
      const matches = cleaned.match(FORBIDDEN);
      expect(matches, `${file} contains forbidden purity tokens`).toBeNull();
    }
  });
});
