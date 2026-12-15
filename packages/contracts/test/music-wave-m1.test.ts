/**
 * Wave M1 Contract Pass M0 unit tests:
 *  - `MsegPoint`, `evalMseg`, `LfoSpec`, `ModRoute`, `UnisonDetuneCurve`
 *  - Optional `NoteCtx.modAt`/`spqAt` and MPE `pitchBend`/`timbre` on `CompiledNote`
 *  - `MixPlanDuck` `curve` / `mseg` / `bandSplitHz` / `highBandDepthCdB`
 *  - `CANONICAL_SPECTRAL_BANDS`, `'rave-hyperpop'` / `'S-rave'` comfort targets, `resolveComfortTargets()`, unified Gate 9 fields
 *  - `Score` `'S-rave'` cartridge support, authorship, and `ScorePumpSpec` validation
 */
import { describe, expect, it } from 'vitest';
import {
  CANONICAL_SPECTRAL_BANDS,
  COMFORT_PROFILE_IDS,
  LFO_SHAPES,
  MIX_PLAN_DUCK_CURVES,
  MOD_SOURCES,
  MOD_TARGETS,
  PPQ,
  SAMPLE_RATE,
  SCORE_AUTHORSHIPS,
  SHORT_CLIP_LRA_THRESHOLD_SEC,
  SONIC_CARTRIDGE_IDS,
  SONIC_COMFORT_TARGETS,
  UNISON_DETUNE_CURVES,
  evalMseg,
  getComfortTargetsForCartridge,
  getComfortTargetsForProfile,
  resolveComfortTargets,
  validateScore,
  type CompiledNote,
  type LfoSpec,
  type MixPlanDuck,
  type ModRoute,
  type MsegPoint,
  type NoteCtx,
  type Score,
  type ScorePumpSpec,
} from '../src/index.ts';

describe('Wave M1 M0: engine modulation & MPE contracts', () => {
  it('evaluates MSEG curves deterministically across linear, concave, convex, and step segments', () => {
    expect(evalMseg([], 0.5)).toBe(0);
    expect(evalMseg([{ t: 0.2, v: 0.75 }], 0.9)).toBe(0.75);

    const linear: readonly MsegPoint[] = [
      { t: 0, v: 0 },
      { t: 0.5, v: 1 },
      { t: 1, v: 0.2 },
    ];
    expect(evalMseg(linear, -0.5)).toBe(0);
    expect(evalMseg(linear, 0.25)).toBeCloseTo(0.5, 10);
    expect(evalMseg(linear, 0.5)).toBe(1);
    expect(evalMseg(linear, 0.75)).toBeCloseTo(0.6, 10);
    expect(evalMseg(linear, 1.5)).toBe(0.2);

    const concave: readonly MsegPoint[] = [
      { t: 0, v: 0, curve: 2 },
      { t: 1, v: 1 },
    ];
    const convex: readonly MsegPoint[] = [
      { t: 0, v: 0, curve: -2 },
      { t: 1, v: 1 },
    ];
    expect(evalMseg(concave, 0.5)).toBeLessThan(0.5);
    expect(evalMseg(convex, 0.5)).toBeGreaterThan(0.5);
    expect(evalMseg(concave, 0.5)).toBe(evalMseg(concave, 0.5));

    const step: readonly MsegPoint[] = [
      { t: 0, v: 0 },
      { t: 0.5, v: 0 },
      { t: 0.5, v: 1 },
      { t: 1, v: 1 },
    ];
    expect(evalMseg(step, 0.49)).toBe(0);
    expect(evalMseg(step, 0.5)).toBe(0);
    expect(evalMseg(step, 0.51)).toBe(1);
  });

  it('supports LfoSpec, ModRoute, optional NoteCtx.modAt/spqAt, and MPE CompiledNote fields', () => {
    expect(LFO_SHAPES).toContain('mseg');
    expect(MOD_SOURCES).toContain('timbre');
    expect(MOD_SOURCES).toContain('pitch_bend');
    expect(MOD_TARGETS).toContain('wt_pos');
    expect(UNISON_DETUNE_CURVES).toEqual(['linear', 'jp8k', 'super_exp']);

    const lfo: LfoSpec = {
      id: 'lfo1',
      shape: 'mseg',
      syncBeats: 0.5,
      bipolar: false,
      retrigger: true,
      mseg: [
        { t: 0, v: 0, curve: 1.5 },
        { t: 1, v: 1 },
      ],
    };
    const route: ModRoute = {
      source: lfo.id ?? 'lfo1',
      target: 'cutoff',
      amount: 2400,
      via: 'timbre',
    };
    const note: CompiledNote = {
      id: 'n0',
      track: 0,
      start: 0,
      end: 24000,
      midiCents: 6000,
      velocity: 112,
      seed: 42,
      art: 0,
      pitchBend: [
        { t: 0, v: -200, curve: -1 },
        { t: 0.2, v: 0 },
        { t: 1, v: 0 },
      ],
      timbre: [
        { t: 0, v: 0.2 },
        { t: 1, v: 0.9 },
      ],
    };
    const legacyCtx: NoteCtx = {
      sampleRate: SAMPLE_RATE,
      keyTonicPc: 9,
      tension: () => 0.5,
    };
    const v2Ctx: NoteCtx = {
      ...legacyCtx,
      modAt: (laneId, at) => (laneId === 'macro1' ? at / 48000 : 0),
      spqAt: () => 19200, // 150 BPM @ 48 kHz
    };

    expect(route.target).toBe('cutoff');
    expect(note.pitchBend?.length).toBe(3);
    expect(legacyCtx.modAt).toBeUndefined();
    expect(legacyCtx.spqAt).toBeUndefined();
    expect(v2Ctx.modAt?.('macro1', 24000)).toBeCloseTo(0.5, 10);
    expect(v2Ctx.spqAt?.(0)).toBe(19200);
  });
});

describe('Wave M1 M0: MixPlanDuck curve, MSEG, and multiband split', () => {
  it('supports additive curve/mseg/bandSplitHz fields while keeping v1 ducks valid', () => {
    expect(MIX_PLAN_DUCK_CURVES).toEqual(['cosine', 'exp', 'power', 'mseg']);

    const legacyDuck: MixPlanDuck = {
      target: 'music',
      onsets: [0, 24000],
      depthCdB: -600,
      leadSamples: 240,
      holdSamples: 1200,
      releaseSamples: 7200,
    };
    const ravePumpDuck: MixPlanDuck = {
      target: 'music',
      onsets: [0, 19200, 38400],
      depthCdB: -1200,
      leadSamples: 120,
      holdSamples: 0,
      releaseSamples: 14400,
      curve: 'mseg',
      mseg: [
        { t: 0, v: 0, curve: -1.5 },
        { t: 0.75, v: 0.92 },
        { t: 1, v: 1 },
      ],
      bandSplitHz: 220,
      highBandDepthCdB: -300,
    };

    expect(legacyDuck.curve).toBeUndefined();
    expect(ravePumpDuck.bandSplitHz).toBe(220);
    expect(ravePumpDuck.highBandDepthCdB).toBe(-300);
    expect(ravePumpDuck.mseg?.length).toBe(3);
  });
});

describe('Wave M1 M0: CANONICAL_SPECTRAL_BANDS, S-rave targets & resolveComfortTargets()', () => {
  it('defines a gapless 5-band partition of [20, 20000] Hz and 60 s LRA short-clip threshold', () => {
    expect(CANONICAL_SPECTRAL_BANDS.full).toEqual([20, 20000]);
    expect(CANONICAL_SPECTRAL_BANDS.sub[0]).toBe(CANONICAL_SPECTRAL_BANDS.full[0]);
    expect(CANONICAL_SPECTRAL_BANDS.sub[1]).toBe(CANONICAL_SPECTRAL_BANDS.low[0]);
    expect(CANONICAL_SPECTRAL_BANDS.low[1]).toBe(CANONICAL_SPECTRAL_BANDS.body[0]);
    expect(CANONICAL_SPECTRAL_BANDS.body[1]).toBe(CANONICAL_SPECTRAL_BANDS.snap[0]);
    expect(CANONICAL_SPECTRAL_BANDS.snap[1]).toBe(CANONICAL_SPECTRAL_BANDS.air[0]);
    expect(CANONICAL_SPECTRAL_BANDS.air[1]).toBe(CANONICAL_SPECTRAL_BANDS.full[1]);
    expect(CANONICAL_SPECTRAL_BANDS.subLow).toEqual([20, 250]);
    expect(CANONICAL_SPECTRAL_BANDS.lowBassStereo).toEqual([90, 150]);
    expect(SHORT_CLIP_LRA_THRESHOLD_SEC).toBe(60);
  });

  it('resolves rave-hyperpop / S-rave and all 6 legacy profiles cleanly with unified Gate 9 fields', () => {
    expect(COMFORT_PROFILE_IDS).toContain('rave-hyperpop');
    expect(COMFORT_PROFILE_IDS.length).toBe(7);

    const byProfile = resolveComfortTargets('rave-hyperpop');
    const byCartridge = resolveComfortTargets('S-rave');
    const bySecondArg = resolveComfortTargets(undefined, 'S-rave');
    const byCaseInsensitive = resolveComfortTargets('S-RAVE');

    expect(byProfile.profile).toBe('rave-hyperpop');
    expect(byProfile.cartridgeId).toBe('S-rave');
    expect(byCartridge).toEqual(byProfile);
    expect(bySecondArg).toEqual(byProfile);
    expect(byCaseInsensitive).toEqual(byProfile);
    expect(getComfortTargetsForProfile('rave-hyperpop')).toEqual(byProfile);
    expect(getComfortTargetsForCartridge('S-rave')).toEqual(byProfile);

    // S-rave targets allow hotter club loudness, brighter snap/air, tighter LRA, 0 vacuums, and faster non-perc onsets
    expect(byProfile.integratedNominalLufs).toBe(-10.0);
    expect(byProfile.lraMinLu).toBe(4);
    expect(byProfile.minVacuums).toBe(0);
    expect(byProfile.subSideMidMaxDb).toBe(-24);
    expect(byProfile.lowBassSideMidMaxDb).toBe(-15);
    expect(byProfile.airSideMidMinDb).toBe(-4);
    expect(byProfile.maxNonPercOnsetsPerSec).toBe(16);

    // Legacy 6 profiles preserve exact baseline numbers
    expect(resolveComfortTargets('S-A1').integratedNominalLufs).toBe(-15.0);
    expect(resolveComfortTargets('S-B1').integratedNominalLufs).toBe(-17.0);
    expect(resolveComfortTargets('S-D1').lraMinLu).toBe(11);
    expect(resolveComfortTargets('S-E1').busSoftClipEnabled).toBe(false);
    expect(resolveComfortTargets('unknown-profile').profile).toBe('engraved-chamber');

    for (const id of COMFORT_PROFILE_IDS) {
      const t = SONIC_COMFORT_TARGETS[id];
      expect(t.bodyPctRange[0]).toBeLessThan(t.bodyPctRange[1]);
      expect(t.snapDbRange[0]).toBeLessThan(t.snapDbRange[1]);
      expect(t.airDbRange[0]).toBeLessThan(t.airDbRange[1]);
      expect(t.centroidHzRange[0]).toBeLessThan(t.centroidHzRange[1]);
      expect(t.bloomAirSideMidRangeDb[0]).toBeLessThan(t.bloomAirSideMidRangeDb[1]);
      expect(t.sonicNegativeSpaceRangePct[0]).toBeLessThan(t.sonicNegativeSpaceRangePct[1]);
    }
  });
});

describe('Wave M1 M0: Score S-rave cartridge, authorship, and pump spec validation', () => {
  const makeRaveScore = (pump?: readonly ScorePumpSpec[]): Score => ({
    schema: 'sakugra.score/1',
    id: 'neon-rave-fixture',
    seed: 909,
    salt: 'abcdef0123456789abcdef0123456789',
    composerVersion: '0.3.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: 960 },
    tempo: [{ tick: 0, sample: 0, spq: [19200, 1] }],
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 9, mode: 'aeolian' },
    brief: {
      arc: 'strobe build, vacuum drop, euphoric supersaw release',
      heroes: ['music.patches.rave_supersaw_lead', 'music.patches.rave_acid_bass'],
      climaxTick: 4 * 4 * PPQ,
    },
    sonic: { cartridge: 'S-rave', visual: ['A01'] },
    tension: [
      [0, 300],
      [600, 1000],
      [1000, 750],
    ],
    anchors: [{ frame: 480, kind: 'cut', want: 'impact', weight: 100 }],
    song: {
      sections: [
        { id: 'drop', role: 'drop', startBar: 0, bars: 4, energy: 1000, order: [] },
      ],
      patterns: [
        {
          id: 'p_lead',
          lengthTicks: 4 * PPQ,
          notes: [
            {
              t: 0,
              d: 2 * PPQ,
              p: { midi: 69 },
              v: 118,
              pitchBend: [
                { t: 0, v: -100 },
                { t: 0.15, v: 0 },
              ],
              timbre: [
                { t: 0, v: 0.3 },
                { t: 1, v: 1.0 },
              ],
            },
          ],
        },
      ],
      tracks: [
        {
          id: 'lead',
          role: 'hero',
          mixRole: 'lead',
          instrument: 'music.patches.rave_supersaw_lead',
          bus: 'music',
          gainCdB: -200,
          swingPct: 0,
          pocketUs: 0,
          sigmaUs: 0,
        },
      ],
      chords: [{ tick: 0, durationTicks: 4 * PPQ, rootPc: 9, quality: 'm7' }],
      automation: [],
      cues: [],
    },
    takes: [],
    locks: [],
    authorship: 'midi_import',
    authorshipNote: 'Hand-authored MIDI motif with deterministic S-rave synthesis',
    pump,
  });

  it('accepts S-rave cartridge, midi_import authorship, and valid ScorePumpSpec lanes', () => {
    expect(SONIC_CARTRIDGE_IDS).toContain('S-rave');
    expect(SCORE_AUTHORSHIPS).toContain('midi_import');

    const score = makeRaveScore([
      {
        target: 'music',
        periodTicks: PPQ,
        depthCdB: -1000,
        leadSamples: 120,
        holdSamples: 0,
        releaseSamples: 14400,
        curve: 'exp',
        curvePower: 3.5,
        bandSplitHz: 220,
        highBandDepthCdB: -300,
        activeRoles: ['drop', 'build'],
      },
      {
        target: 'verb',
        periodTicks: PPQ,
        depthCdB: -1400,
        curve: 'mseg',
        mseg: [
          { t: 0, v: 0, curve: -2 },
          { t: 1, v: 1 },
        ],
      },
    ]);
    expect(validateScore(score)).toEqual([]);
  });

  it('rejects malformed ScorePumpSpec entries cleanly', () => {
    const bad = makeRaveScore([
      {
        target: 'invalid_bus' as 'music',
        periodTicks: 0,
        depthCdB: -9.5,
        curve: 'warp' as 'exp',
        bandSplitHz: -50,
        mseg: [],
      },
    ]);
    const errs = validateScore(bad);
    expect(errs.some((e) => e.includes('pump[0].target'))).toBe(true);
    expect(errs.some((e) => e.includes('pump[0].periodTicks'))).toBe(true);
    expect(errs.some((e) => e.includes('pump[0].depthCdB'))).toBe(true);
    expect(errs.some((e) => e.includes('pump[0].curve'))).toBe(true);
    expect(errs.some((e) => e.includes('pump[0].bandSplitHz'))).toBe(true);
    expect(errs.some((e) => e.includes('pump[0].mseg'))).toBe(true);
  });
});
