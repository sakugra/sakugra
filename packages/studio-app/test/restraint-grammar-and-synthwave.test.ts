import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLES_PER_FRAME,
  validateScore,
  type NoteEvent,
  type Pattern,
  type Score,
  type Section,
} from '@sakugra/contracts';
import {
  applyBreathPhrasing,
  applyHalfTimeClimaxSwitch,
  applyPreDropSubtraction,
  buildCinematicAutomationLanes,
} from '../src/music/compose/restraintGrammar.ts';
import {
  CINEMATIC_SYNTHWAVE_PROFILE,
  buildCinematicSynthwaveScore,
} from '../src/music/cartridges/cinematicSynthwave.ts';
import { compileScore } from '../src/music/compile/compileScore.ts';
import { lintScore } from '../src/music/lint/index.ts';

const BAR_TICKS = PPQ * 4;

function countNotesInBarRange(score: Score, trackIds: ReadonlySet<string>, absBar: number): number {
  const patMap = new Map(score.song.patterns.map((p) => [p.id, p]));
  let total = 0;
  for (const sec of score.song.sections) {
    if (absBar < sec.startBar || absBar >= sec.startBar + sec.bars) continue;
    for (const entry of sec.order) {
      if (!trackIds.has(entry.trackId)) continue;
      const start = sec.startBar + entry.atBar;
      const end = start + Math.max(1, entry.repeat);
      if (absBar >= start && absBar < end) {
        const pat = patMap.get(entry.patternId);
        total += pat?.notes?.length ?? 0;
      }
    }
  }
  return total;
}

describe('W4-M3: Knowing When Restraint Grammar & Cinematic Synthwave', () => {
  it('buildCinematicSynthwaveScore produces a valid Score with deterministic scoreSha256 across repeat calls', () => {
    const a = buildCinematicSynthwaveScore({ preset: 'refraction_dark', seed: 101 });
    const b = buildCinematicSynthwaveScore({ preset: 'refraction_dark', seed: 101 });

    expect(validateScore(a.score)).toEqual([]);
    expect(a.scoreSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.scoreSha256).toBe(b.scoreSha256);

    // Default 45s = 2,700 frames = 24 bars @ 128 BPM with 6-section narrative arc.
    expect(a.score.clock.totalFrames).toBe(2700);
    expect(a.totalBars).toBe(24);
    expect(a.score.song.sections.map((s) => s.id)).toEqual([
      'void_pulse',
      'ascent',
      'refraction_drop',
      'suspension',
      'halftime_climax',
      'afterglow',
    ]);
    expect(a.hitstops.map((h) => h.sec)).toEqual([15, 30]);
    expect(a.sectionMarkers.length).toBe(6);

    // Full S0..S3 + Vault Pull-Sheet + Score compiler check.
    const lint = lintScore(a.score);
    expect(lint.ok).toBe(true);
    const compiled = compileScore(a.score);
    expect(compiled.scoreSha256).toBe(a.scoreSha256);

    // Presets: blade_odyssey (124 BPM, 23 bars, D dorian) & darksynth_assault.
    const blade = buildCinematicSynthwaveScore({ preset: 'blade_odyssey', seed: 7 });
    expect(validateScore(blade.score)).toEqual([]);
    expect(blade.bpm).toBe(124);
    expect(blade.totalBars).toBe(23);
    expect(blade.score.key).toEqual({ tonicPc: 2, mode: 'dorian' });

    const assault = buildCinematicSynthwaveScore({ preset: 'darksynth_assault', seed: 9 });
    expect(validateScore(assault.score)).toEqual([]);
    expect(assault.score.key).toEqual({ tonicPc: 4, mode: 'harmonic_minor' });
    expect(CINEMATIC_SYNTHWAVE_PROFILE.presets.darksynth_assault.id).toBe('darksynth_assault');
  });

  it('pre-drop subtraction measurably reduces drum/bass note density before drops and creates vacuum + dry-mute', () => {
    const res = buildCinematicSynthwaveScore({ preset: 'refraction_dark', seed: 42 });
    const drumAndBass = new Set(['kick', 'snare', 'hats', 'bass']);
    const exposed = new Set(['arp', 'pad']);

    // Bar 7 (last bar of `ascent` before `refraction_drop` at bar 8) and bar 15 (`suspension` before `halftime_climax` at bar 16).
    expect(countNotesInBarRange(res.score, drumAndBass, 7)).toBe(0);
    expect(countNotesInBarRange(res.score, drumAndBass, 15)).toBe(0);
    expect(countNotesInBarRange(res.score, drumAndBass, 8)).toBeGreaterThan(10);
    expect(countNotesInBarRange(res.score, drumAndBass, 16)).toBeGreaterThan(4);

    // Exposed arp/pad survives in the stripped pre-drop bars, with a 100..180 ms vacuum before the drop downbeat.
    expect(countNotesInBarRange(res.score, exposed, 7)).toBeGreaterThan(0);
    expect(countNotesInBarRange(res.score, exposed, 15)).toBeGreaterThan(0);

    const vacuums = res.score.song.cues.filter((c) => c.kind === 'vacuum');
    expect(vacuums.length).toBe(2);
    for (const vac of vacuums) {
      if (vac.kind !== 'vacuum') continue;
      const ms = (vac.frames * SAMPLES_PER_FRAME * 1000) / 48000;
      expect(ms).toBeGreaterThanOrEqual(100);
      expect(ms).toBeLessThanOrEqual(180);
    }

    // Dry-mute markers (`shimmer` and `delay_send` -> 0 on beat 1 of drops).
    const dropTicks = res.hitstops.map((h) => h.tick);
    for (const param of ['shimmer', 'delay_send'] as const) {
      const lane = res.score.song.automation.find((l) => l.param === param)!;
      expect(lane).toBeDefined();
      for (const tick of dropTicks) {
        const pt = lane.points.find(([t]) => t === tick);
        expect(pt?.[1]).toBe(0);
      }
    }

    // Direct unit check on a synthetic Score where build bar has drums/bass before drop.
    const synthScore: Score = {
      ...res.score,
      song: {
        ...res.score.song,
        sections: [
          {
            id: 'build',
            role: 'build',
            startBar: 0,
            bars: 2,
            energy: 750,
            order: [
              { trackId: 'kick', patternId: 'p_k', atBar: 0, repeat: 2 },
              { trackId: 'bass', patternId: 'p_b', atBar: 0, repeat: 2 },
              { trackId: 'arp', patternId: 'p_a', atBar: 0, repeat: 2 },
            ],
          },
          {
            id: 'drop',
            role: 'drop',
            startBar: 2,
            bars: 2,
            energy: 1000,
            order: [
              { trackId: 'kick', patternId: 'p_k', atBar: 0, repeat: 2 },
              { trackId: 'bass', patternId: 'p_b', atBar: 0, repeat: 2 },
            ],
          },
        ],
        patterns: [
          { id: 'p_k', lengthTicks: BAR_TICKS, notes: [0, 960, 1920, 2880].map((t) => ({ t, d: 240, p: { midi: 36 }, v: 115 })) },
          { id: 'p_b', lengthTicks: BAR_TICKS, notes: [0, 480, 960, 1440].map((t) => ({ t, d: 360, p: { midi: 40 }, v: 105 })) },
          { id: 'p_a', lengthTicks: BAR_TICKS, notes: [0, 960, 1920, 2880].map((t) => ({ t, d: 840, p: { midi: 64 }, v: 90 })) },
        ],
        cues: [],
      },
    };
    const stripped = applyPreDropSubtraction(synthScore, { stripBars: 1, vacuumMs: 140 });
    expect(countNotesInBarRange(stripped, new Set(['kick', 'bass']), 0)).toBe(8);
    expect(countNotesInBarRange(stripped, new Set(['kick', 'bass']), 1)).toBe(0);
    expect(countNotesInBarRange(stripped, new Set(['kick', 'bass']), 2)).toBe(8);
  });

  it('breath phrasing introduces silence rests on alternating 2-bar phrases and generates targeted delay_send spikes', () => {
    const fourNotes = (): NoteEvent[] => [
      { t: 0, d: 900, p: { midi: 64 }, v: 100 },
      { t: 960, d: 900, p: { midi: 67 }, v: 98 },
      { t: 1920, d: 900, p: { midi: 71 }, v: 106 },
      { t: 2880, d: 900, p: { midi: 69 }, v: 94 },
    ];
    const heroBars: Pattern[] = [
      { id: 'h0', lengthTicks: BAR_TICKS, notes: fourNotes() },
      { id: 'h1', lengthTicks: BAR_TICKS, notes: fourNotes() },
      { id: 'h2', lengthTicks: BAR_TICKS, notes: fourNotes() },
      { id: 'h3', lengthTicks: BAR_TICKS, notes: fourNotes() },
    ];

    const res = applyBreathPhrasing(heroBars, { barTicks: BAR_TICKS, phraseBars: 2, restBeats: 1.5 });
    expect(res.carvedPatternIds).toEqual(['h1', 'h3']);
    // Call bars (h0, h2) keep all 4 beats; response bars (h1, h3) rest across the final 1.5 beats (>= 2400 ticks).
    expect(res.patterns[0].notes?.length).toBe(4);
    expect(res.patterns[2].notes?.length).toBe(4);

    const cutoff = BAR_TICKS - Math.round(1.5 * PPQ); // 3840 - 1440 = 2400
    for (const idx of [1, 3]) {
      const notes = res.patterns[idx].notes ?? [];
      expect(notes.length).toBeLessThan(4);
      for (const n of notes) {
        expect(n.t + n.d).toBeLessThanOrEqual(cutoff);
      }
    }

    expect(res.throwTicks.length).toBe(2);
    expect(res.throwTicks[0]).toBe(BAR_TICKS + 1920);
    expect(res.throwTicks[1]).toBe(3 * BAR_TICKS + 1920);

    // Verify targeted delay_send spikes align with throwTicks while baseline stays dry (0).
    const sections: Section[] = [
      { id: 'drop', role: 'drop', startBar: 0, bars: 4, energy: 950, order: [] },
    ];
    const lanes = buildCinematicAutomationLanes({
      sections,
      totalBars: 4,
      barTicks: BAR_TICKS,
      throwTicks: res.throwTicks,
      hitstopTicks: [0],
    });
    const delayLane = lanes.find((l) => l.param === 'delay_send')!;
    expect(delayLane.points[0][1]).toBe(0);
    for (const tick of res.throwTicks) {
      const spike = delayLane.points.find(([t]) => t === tick);
      expect(spike?.[1]).toBeGreaterThan(500);
    }
  });

  it('dynamic automation lanes rise from intro to climax and drop cleanly at hitstop downbeats', () => {
    const res = buildCinematicSynthwaveScore({ preset: 'refraction_dark', seed: 55 });
    const lanes = res.score.song.automation;

    const cutoff = lanes.find((l) => l.param === 'cutoff')!;
    const width = lanes.find((l) => l.param === 'width')!;
    const shimmer = lanes.find((l) => l.param === 'shimmer')!;
    const delaySend = lanes.find((l) => l.param === 'delay_send')!;
    const notch = lanes.find((l) => l.param === 'notch_hz')!;

    expect(cutoff).toBeDefined();
    expect(width).toBeDefined();
    expect(shimmer).toBeDefined();
    expect(delaySend).toBeDefined();
    expect(notch).toBeDefined();

    // Intro dark & narrow (~0.22 cutoff, ~0.30 width) rising to bright wide climax (~0.92 cutoff, ~0.95 width).
    const introCut = cutoff.points[0][1];
    const climaxCut = Math.max(...cutoff.points.map(([, v]) => v));
    expect(introCut).toBeLessThanOrEqual(250);
    expect(climaxCut).toBeGreaterThanOrEqual(900);

    const introWidth = width.points[0][1];
    const climaxWidth = Math.max(...width.points.map(([, v]) => v));
    expect(introWidth).toBeLessThanOrEqual(320);
    expect(climaxWidth).toBeGreaterThanOrEqual(930);

    // Hitstop downbeats (bars 8 and 16) drop shimmer and delay_send cleanly to 0 after pre-hit rise.
    for (const hs of res.hitstops) {
      const preShim = shimmer.points.find(([t]) => t === hs.tick - 1);
      const atShim = shimmer.points.find(([t]) => t === hs.tick);
      const atDelay = delaySend.points.find(([t]) => t === hs.tick);
      expect(preShim?.[1]).toBeGreaterThan(400);
      expect(atShim?.[1]).toBe(0);
      expect(atDelay?.[1]).toBe(0);
    }
  });

  it('half-time climax switch moves snare hits to beat 3 on the final climax section while preserving earlier drops', () => {
    const res = buildCinematicSynthwaveScore({ preset: 'refraction_dark', seed: 42 });
    const patMap = new Map(res.score.song.patterns.map((p) => [p.id, p]));

    const drop1 = res.score.song.sections.find((s) => s.id === 'refraction_drop')!;
    const climax = res.score.song.sections.find((s) => s.id === 'halftime_climax')!;

    const drop1Snare = patMap.get(drop1.order.find((o) => o.trackId === 'snare')!.patternId)!;
    expect(drop1Snare.notes?.map((n) => n.t)).toEqual([PPQ, PPQ * 3]); // beats 2 & 4

    const climaxSnare = patMap.get(climax.order.find((o) => o.trackId === 'snare')!.patternId)!;
    expect(climaxSnare.notes?.map((n) => n.t)).toEqual([PPQ * 2]); // beat 3 ONLY!

    const climaxKick = patMap.get(climax.order.find((o) => o.trackId === 'kick')!.patternId)!;
    expect(climaxKick.notes?.map((n) => n.t)).toEqual([0, Math.round(PPQ * 0.75)]); // beat 1 + dotted-8th push

    // Direct unit check with shared pattern IDs across two drop sections.
    const sharedPatterns: Pattern[] = [
      { id: 'kick_4f', lengthTicks: BAR_TICKS, notes: [0, 960, 1920, 2880].map((t) => ({ t, d: 240, p: { midi: 36 }, v: 118 })) },
      { id: 'snare_24', lengthTicks: BAR_TICKS, notes: [960, 2880].map((t) => ({ t, d: 240, p: { midi: 38 }, v: 112 })) },
    ];
    const drops: Section[] = [
      {
        id: 'drop_1',
        role: 'drop',
        startBar: 4,
        bars: 4,
        energy: 900,
        order: [
          { trackId: 'kick', patternId: 'kick_4f', atBar: 0, repeat: 4 },
          { trackId: 'snare', patternId: 'snare_24', atBar: 0, repeat: 4 },
        ],
      },
      {
        id: 'drop_2',
        role: 'drop',
        startBar: 10,
        bars: 4,
        energy: 1000,
        order: [
          { trackId: 'kick', patternId: 'kick_4f', atBar: 0, repeat: 4 },
          { trackId: 'snare', patternId: 'snare_24', atBar: 0, repeat: 4 },
        ],
      },
    ];
    const switched = applyHalfTimeClimaxSwitch(sharedPatterns, drops, { barTicks: BAR_TICKS });
    expect(switched.climaxSectionId).toBe('drop_2');
    const swMap = new Map(switched.patterns.map((p) => [p.id, p]));
    expect(swMap.get('snare_24')?.notes?.map((n) => n.t)).toEqual([960, 2880]);
    const drop2SnareId = switched.sections[1].order.find((o) => o.trackId === 'snare')!.patternId;
    expect(swMap.get(drop2SnareId)?.notes?.map((n) => n.t)).toEqual([PPQ * 2]);
  });
});
