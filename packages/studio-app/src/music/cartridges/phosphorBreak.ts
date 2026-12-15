/**
 * `S-C1` Phosphor Break — Free-Core Sonic Cartridge Specification & Authored Tables.
 *
 * Data-only typed module implementing Group C (`C11..C15`) break-telemetry tables:
 *  - Phrygian & Aeolian harmonic progressions with b2 / harmonic-minor tension cadences
 *  - Syncopated 16-step Atelier Kit slices + `drumSynth` kick & snare specs
 *  - Detuned-saw growl bass (`subtractive`, single-voice mono < 90 Hz, flagged `ostinato: true`)
 *  - `music.patches.glass_bell` chime motifs + `crush` & ping-pong micro-delay `music` bus FX
 *  - S2 hero chain: 0.8 s (38,400 samples) stutter-gate riser -> 8th-note hard mute
 *    (10 frames at 180 BPM = 8,000 samples = 166.7 ms, resolving the S5/S2 conflict) ->
 *    4-layer impact (snare + glass crack + metallic bar + mono sub) -> verified vault IR bloom
 *
 * Strictly trademark-clean titles, identifiers, and comments.
 */
import type {
  BusId,
  CdB,
  EffectSpec,
  MixRole,
  ModeName,
  SonicBody,
  SonicCartridgeSpec,
  TrackRole,
} from '@sakugra/contracts';
import type { DrumSynthPatch } from '../../../../sfx-foley/src/music/engine/inst/drumSynth.ts';
import type { SubtractivePatch } from '../../../../sfx-foley/src/music/engine/inst/subtractive.ts';
import type {
  AuthoredProgression,
  AuthoredSonicCartridge,
  BellAccentPattern,
  CartridgeRhythmV2Spec,
  HeroChainSpec,
  MotifArchetype,
  PercussionLaneSpec,
  VoiceTrackTemplate,
} from './burinFelt.ts';

/** Stutter-gate pitch riser timing and sweep parameters for `S-C1`. */
export interface StutterRiserSpec {
  /** Riser duration in samples (`38,400` = 0.8 s at 48 kHz). */
  readonly riserSamples: number;
  /** Peak rhythmic subdivision at the end of the stutter ramp. */
  readonly maxSubdivision: 16 | 32 | 64;
  /** Starting SVF cutoff frequency in Hz. */
  readonly startCutoffHz: number;
  /** Terminal SVF cutoff frequency in Hz entering the 8th-note vacuum. */
  readonly endCutoffHz: number;
  /** Upward pitch sweep in semitones across the 0.8 s riser. */
  readonly pitchRiseSemis: number;
}

/** Group C bus FX inserts and instrument patch recipes attached to `S-C1`. */
export interface PhosphorBreakCartridge extends SonicCartridgeSpec {
  readonly defaultTonicPcs: readonly number[];
  readonly progressions: readonly AuthoredProgression[];
  readonly voiceTracks: readonly VoiceTrackTemplate[];
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly motifArchetypes: readonly MotifArchetype[];
  readonly bellPatterns: readonly BellAccentPattern[];
  readonly heroChain: HeroChainSpec;
  readonly stutterRiser: StutterRiserSpec;
  readonly growlBassPatch: SubtractivePatch;
  readonly drumSynthPatches: {
    readonly kick: DrumSynthPatch;
    readonly snare: DrumSynthPatch;
  };
  readonly busEffects: {
    readonly music: readonly [EffectSpec, EffectSpec];
  };
  readonly propResonators: {
    readonly metallicBar: {
      readonly instrumentId: string;
      readonly body: SonicBody;
    };
  };
}

// Re-export imported contract/cartridge helper types so consumers can inspect `S-C1` cleanly.
export type { BusId, CdB, MixRole, ModeName, TrackRole };

/** Canonical `S-C1` Phosphor Break sonic cartridge (pairs with `C11..C15`). */
export const S_C1_PHOSPHOR_BREAK: PhosphorBreakCartridge = {
  id: 'S-C1',
  title: 'Phosphor Break',
  group: 'C',
  tier: 'free_core',
  pairs: ['C11', 'C12', 'C13', 'C14', 'C15'],
  tempo: {
    minBpm: 160,
    maxBpm: 180,
    picksBpm: [180, 150],
  },
  modes: ['phrygian', 'aeolian'],
  mixProfile: 'break-telemetry',
  spaceId: 'audio.ir.small_stone_chamber',
  defaultHeroVaultIds: ['music.patches.glass_bell', 'music.patches.glass_pad', 'audio.impacts.sub_drop_85_30'],
  accents: {
    C11: { heroMaterial: 'phosphor_wire', tempoPickBpm: 180, spaceId: 'audio.ir.small_stone_chamber' },
    C12: { heroMaterial: 'reticle_steel', tempoPickBpm: 180, spaceId: 'audio.ir.small_stone_chamber' },
    C13: { heroMaterial: 'glitched_glass', tempoPickBpm: 180, spaceId: 'audio.ir.small_stone_chamber' },
    C14: { heroMaterial: 'cathode_bar', tempoPickBpm: 150, spaceId: 'audio.ir.small_stone_chamber' },
    C15: { heroMaterial: 'quartz_plate', tempoPickBpm: 150, spaceId: 'audio.ir.small_stone_chamber' },
  },

  // E, D, A, G, C — dark break-telemetry centers whose root bass octaves sit strictly < 90 Hz.
  defaultTonicPcs: [4, 2, 9, 7, 0],

  progressions: [
    // Phrygian progressions (flat-2 tension & crisp minor cadence)
    {
      id: 'phr_telemetry_01',
      mode: 'phrygian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 1, quality: 'maj7' },
        { degree: 6, quality: 'm7' },
        { degree: 0, quality: 'sus2' },
      ],
      preDropCadence: { degree: 1, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    {
      id: 'phr_phosphor_02',
      mode: 'phrygian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 1, quality: 'maj7' },
        { degree: 3, quality: 'm7' },
        { degree: 1, quality: '7' },
      ],
      preDropCadence: { degree: 1, quality: '7' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    {
      id: 'phr_raster_03',
      mode: 'phrygian',
      steps: [
        { degree: 0, quality: 'sus2' },
        { degree: 2, quality: '7' },
        { degree: 1, quality: 'maj7' },
        { degree: 0, quality: 'm7' },
      ],
      preDropCadence: { degree: 6, quality: 'm7' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    {
      id: 'phr_cathode_04',
      mode: 'phrygian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 5, quality: 'maj7' },
        { degree: 6, quality: 'm7' },
        { degree: 1, quality: 'maj7' },
      ],
      preDropCadence: { degree: 1, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'sus2' },
    },
    // Aeolian progressions (driving minor break loops)
    {
      id: 'aeo_break_01',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 5, quality: 'maj7' },
        { degree: 6, quality: '7' },
        { degree: 3, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: 'm7' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_vector_02',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 2, quality: 'maj7' },
        { degree: 5, quality: 'maj7' },
        { degree: 6, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_scanline_03',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 6, quality: 'sus2' },
        { degree: 5, quality: 'maj7' },
        { degree: 4, quality: 'm7' },
      ],
      preDropCadence: { degree: 5, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    {
      id: 'aeo_reticle_04',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 3, quality: 'm7' },
        { degree: 5, quality: 'maj7' },
        { degree: 6, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
  ],

  // S1 budget: `chimes` (lead), `kick`, `snare` occupy the 3 foreground streams.
  // `bass` is flagged `ostinato: true` (S1 ostinato clause) so 16th-note growl bass stays legal,
  // and `pad` / `paper` / `scrape` sit outside the foreground stream budget.
  voiceTracks: [
    {
      id: 'chimes',
      role: 'hero',
      mixRole: 'lead',
      instrument: 'music.patches.glass_bell',
      bus: 'music',
      gainCdB: -250,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 900,
    },
    {
      id: 'pad',
      role: 'bed',
      mixRole: 'pad',
      instrument: 'music.patches.glass_pad',
      bus: 'music',
      gainCdB: -820,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1000,
    },
    {
      id: 'bass',
      role: 'support',
      mixRole: 'bass',
      instrument: 'bespoke.growl_bass',
      bus: 'bass',
      gainCdB: -180,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 600,
      ostinato: true,
    },
  ],

  // Syncopated 16-step breakbeat grids combining `drumSynth` kick/snare (`~` = ghost snare)
  // with real Atelier Kit slices (`paper_crumple`, `pen_scratch`, `landing_thump`, `brush_swatter`).
  percussionKit: [
    {
      trackId: 'kick',
      need: 'perc:low_drum',
      vaultId: 'audio.foley.landing_thump',
      mixRole: 'kick',
      bus: 'drums',
      drumKey: 36,
      gainCdB: -80,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 600,
      grids: {
        theme: ['X.....x...X..x..', 'X..x..x...X.....', 'X.....x..x..x...'],
        build: ['X..x..x.X.x.x.x.', 'X.x...x.X..xx.x.', 'X..x.x..X.x.x.xx'],
        drop: ['X.....x..xX..x..', 'X..x..x...X.x...', 'X.....x.x.X..x.x'],
      },
    },
    {
      trackId: 'snare',
      need: 'perc:brush_hit',
      vaultId: 'audio.foley.brush_swatter',
      mixRole: 'snare',
      bus: 'drums',
      drumKey: 38,
      gainCdB: -160,
      swingPct: 0,
      pocketUs: 500,
      sigmaUs: 750,
      grids: {
        theme: ['....X..~.~..X..~', '....X..~....X.~.', '....X....~..X..~'],
        build: ['....X.~.x.~.X.xx', '..~.X..~.~..Xxxx', '....X.x~.~..X.xx'],
        drop: ['....X..~.~..X..~', '....X..~.x~.X.~.', '..~.X..~....X..~'],
      },
    },
    {
      trackId: 'paper',
      need: 'perc:paper_air',
      vaultId: 'audio.foley.paper_crumple',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 42,
      gainCdB: -520,
      swingPct: 0,
      pocketUs: 400,
      sigmaUs: 800,
      grids: {
        theme: ['x.x.x.x.x.x.x.x.', 'x..xx.x.x..xx.x.', 'x.x..xx.x.x..xx.'],
        build: ['x.xxx.xxx.xxx.xx', 'xxxxxxxxxxxxxxxx', 'xx.xxx.xxx.xxx.x'],
        drop: ['X.x.x.x.X.x.x.xx', 'x.xxX.x.x.xxX.xx', 'X.x.xxX.x.x.xxxx'],
      },
    },
    {
      trackId: 'scrape',
      need: 'perc:pen_scrape',
      vaultId: 'audio.foley.pen_scratch',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 44,
      gainCdB: -640,
      swingPct: 0,
      pocketUs: -400,
      sigmaUs: 900,
      grids: {
        theme: ['..x.......x..x..', '......x.....x...', '..x.....x.....x.'],
        build: ['..x.x...x.x.x.x.', 'x...x.x...x.x.xx', '..x...x.x.x.x.x.'],
        drop: ['..x...x...x...x.', '....x..x....x..x', 'x.....x...x..x..'],
      },
    },
  ],

  motifArchetypes: [
    {
      id: 'phosphor_pulse',
      contourSteps: [0, 1, 4, 3, 1, 5, 4, 0],
      rhythmSlots: [0, 3, 4, 6, 8, 11, 12, 14],
      apexSlot: 5,
    },
    {
      id: 'cathode_leap',
      contourSteps: [0, 4, 3, 1, 5, 7, 4, 0],
      rhythmSlots: [0, 2, 5, 6, 9, 10, 13, 14],
      apexSlot: 5,
    },
    {
      id: 'raster_cascade',
      contourSteps: [5, 4, 3, 1, 0, 2, 1, 0],
      rhythmSlots: [0, 2, 4, 7, 8, 10, 12, 14],
      apexSlot: 0,
    },
    {
      id: 'telemetry_step',
      contourSteps: [0, 1, 0, 4, 5, 4, 1, 0],
      rhythmSlots: [0, 3, 6, 8, 10, 12, 13, 15],
      apexSlot: 4,
    },
    {
      id: 'vector_bounce',
      contourSteps: [0, 2, 4, 1, 5, 3, 2, 0],
      rhythmSlots: [0, 2, 3, 7, 8, 11, 12, 14],
      apexSlot: 4,
    },
    {
      id: 'scanline_echo',
      contourSteps: [4, 5, 4, 1, 3, 2, 1, 0],
      rhythmSlots: [0, 2, 5, 8, 10, 11, 13, 14],
      apexSlot: 1,
    },
    {
      id: 'reticle_snap',
      contourSteps: [0, 3, 5, 4, 6, 4, 1, 0],
      rhythmSlots: [0, 2, 4, 6, 9, 11, 13, 15],
      apexSlot: 4,
    },
    {
      id: 'shard_arpeggio',
      contourSteps: [0, 2, 4, 7, 5, 4, 1, 0],
      rhythmSlots: [0, 3, 5, 6, 8, 10, 12, 14],
      apexSlot: 3,
    },
  ],

  bellPatterns: [
    {
      id: 'chime_drop_anchor',
      slots: [0, 6, 10],
      degrees: [0, 4, 1],
      velocities: [116, 92, 102],
    },
    {
      id: 'chime_drop_telemetry',
      slots: [0, 3, 8, 12],
      degrees: [0, 4, 7, 1],
      velocities: [118, 84, 104, 88],
    },
    {
      id: 'chime_cadence_ping',
      slots: [0, 9],
      degrees: [4, 0],
      velocities: [96, 82],
    },
  ],

  // S2 hero chain: 0.8 s (38,400 samples) stutter-gate pitch riser ->
  // 8th-note hard mute (10 frames at 180 BPM = 8,000 samples = 166.7 ms inside S2 60..200 ms) ->
  // 4-layer impact (snare + glass crack + metallic bar + mono sub) -> small_stone_chamber bloom.
  heroChain: {
    riserSamples: 38_400,
    vacuumFrames: 10,
    impactLayers: [
      'audio.foley.brush_swatter',
      'music.patches.glass_bell',
      'music.props.metallic_bar',
      'audio.impacts.sub_drop_85_30',
    ],
    preDelaySamples: 960,
    bloomSamples: 72_000,
    spaceId: 'audio.ir.small_stone_chamber',
    communicatesPool: [
      'scanline locks and shatters into glass',
      'stutter gate snaps into clear sub weight',
      'phosphor trace breaks past the eighth mute',
      'cathode tension drops into iron resonance',
    ],
  },

  stutterRiser: {
    riserSamples: 38_400,
    maxSubdivision: 64,
    startCutoffHz: 320,
    endCutoffHz: 6800,
    pitchRiseSemis: 12,
  },

  // Detuned-saw growl bass using `subtractive` + Cytomic ZDF SVF, locked strictly mono < 90 Hz.
  growlBassPatch: {
    shape: 'saw',
    voices: 5,
    detuneCents: 18,
    spread: 0.65,
    monoBelowHz: 90,
    filterMode: 'lp',
    cutoffHz: 340,
    filterEnvHz: 2400,
    filterQ: 2.4,
    filterAttackSec: 0.004,
    filterDecaySec: 0.14,
    filterSustain: 0.28,
    filterReleaseSec: 0.08,
    attackSec: 0.003,
    decaySec: 0.12,
    sustain: 0.78,
    releaseSec: 0.09,
    slideMs: 32,
    drive: 0.55,
    pan: 0,
    gain: 0.48,
  },

  drumSynthPatches: {
    kick: {
      drumKind: 'kick',
      gain: 0.92,
      pan: 0,
      decaySec: 0.24,
      subHz: 50,
      pitchDropHz: 120,
      pitchEnvMs: 18,
    },
    snare: {
      drumKind: 'snare',
      gain: 0.84,
      pan: 0.04,
      decaySec: 0.19,
      toneHz: 196,
    },
  },

  // `music` bus FX chain: bit/rate crush into asymmetric ping-pong micro-delay.
  busEffects: {
    music: [
      {
        kind: 'crush',
        version: 1,
        params: {
          bits: 10,
          downsample: 3,
          mix: 0.28,
        },
      },
      {
        kind: 'delay',
        version: 1,
        params: {
          delaySamples: 3000,
          delaySamplesR: 4500,
          pingPong: 1,
          feedback: 0.26,
          mix: 0.22,
          hpfHz: 320,
          lpfHz: 5200,
          width: 0.85,
        },
      },
    ],
  },

  propResonators: {
    metallicBar: {
      instrumentId: 'music.props.metallic_bar',
      body: {
        material: 'iron',
        shape: 'bar',
        sizeMm: 240,
        dampingPermille: 260,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [1, 2.76, 5.4, 8.93],
      },
    },
  },
};

/**
 * Project `PhosphorBreakCartridge` into the `AuthoredSonicCartridge` view expected by
 * Phase 1 composer helpers (`planHarmony`, `generateHook`, `buildTransitions`) without
 * modifying `burinFelt.ts`.
 */
export function asAuthoredSonicCartridge(
  cartridge: PhosphorBreakCartridge = S_C1_PHOSPHOR_BREAK,
): AuthoredSonicCartridge {
  return {
    ...cartridge,
    propResonators: {
      armillaryRing: {
        instrumentId: cartridge.propResonators.metallicBar.instrumentId,
        propVaultId: 'visual.props.armillary_sphere',
        body: cartridge.propResonators.metallicBar.body,
      },
      copperPlate: {
        instrumentId: cartridge.propResonators.metallicBar.instrumentId,
        body: cartridge.propResonators.metallicBar.body,
      },
    },
  };
}

/** Canonical `S-C1` Phosphor Break v2 rhythm, pocket, and kick-locked bass tables (§4.2–§4.3). */
export const S_C1_RHYTHM_V2: CartridgeRhythmV2Spec = {
  cartridgeId: 'S-C1',
  bassInstrument: 'bespoke.growl_bass',
  pocketUsByTrack: {
    kick: 0,
    snare: 3_000,
    bass: 1_000,
    paper: -3_000,
    scrape: -2_000,
    chimes: 0,
    pad: 0,
  },
  percussionGrooves: {
    kick: {
      barA: 'A.........B.....',
      barB: 'A.....C...B.....',
      intro: '................',
      build: 'A...C...A.C.B.C.',
      hush: 'D.....g.D.g.C...',
      dropA: 'A.........B.....',
      dropB: 'A.....C...B.....',
      outro: '................',
    },
    snare: {
      barA: '....A..g.g..A..g',
      barB: '....A..g.g..A.gC',
      intro: '................',
      build: '....A..g.g..A.BA',
      hush: '....g..g.g.gCC..',
      dropA: '....A..g.g..A..g',
      dropB: '....A..g.g..A.gC',
      outro: '....g..g........',
    },
    paper: {
      barA: 'C.D.B.D.C.D.B.D.',
      barB: 'C.D.B.D.C.D.BgDB',
      intro: 'C...D...C...D...',
      build: 'C.D.B.D.C.D.BgDB',
      hush: 'D.g.D.g.D.g.C...',
      dropA: 'C.D.B.D.C.D.B.D.',
      dropB: 'C.D.B.D.C.D.BgDB',
      outro: 'D...g...........',
    },
    scrape: {
      barA: '..D.......D.....',
      barB: '......D.......C.',
      intro: '....g.......g...',
      build: '..D...D...D..gC.',
      hush: '..g.......g.....',
      dropA: '..D.......D.....',
      dropB: '......D.......C.',
      outro: '..g.............',
    },
  },
  bassGrooves: {
    themeA: 'A.....C...B.....',
    themeB: 'A.....C...B...C.',
    dropA: 'A.....C...B.....',
    dropB: 'A.....C...B...C.',
    hush: 'D...............',
  },
  v2ThemeDegrees: [0, 0, 1, 6],
};

/** Every-4th-bar snare turnaround: locks beat 4 cleanly and drives a crisp 16th turnaround into bar 1. */
export const S_C1_SNARE_TURNAROUND_V2 = '....A..g.g..A.BA' as const;
