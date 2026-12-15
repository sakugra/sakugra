/**
 * `S-F1` Gilded Grid — Pro Studio Sonic Cartridge Specification & Authored Tables.
 *
 * Pairs with Group F visual cartridges (`F26..F33`: Acid Chrome, K-Design Bento, Dream Portal,
 * Hyper Flute, NeoSwiss Grid, Vector Totem, Spark Contour, Art Deco Gilt). Combines a resonant
 * mono-legato line with slide/accent (`subtractive.renderTrack`), Euclidean & polymetric grid
 * percussion (`5/16`, `7/16`, `3+3+2`), tuned brass-plate modal strikes (`[1, 2.76, 5.40, 8.93]`),
 * long-exposure `music.patches.glass_pad` shimmer, Phrygian/Dorian/Lydian progressions (Lydian
 * for `F28`/`F29`), and a 1.2 s filter-open riser -> 6-frame vacuum (100 ms) -> plate-bloom hit.
 *
 * Every concrete vault asset ID is verified in `vault/index.json`. Strictly trademark-clean.
 */
import type {
  EffectSpec,
  ModeName,
  SonicBody,
  SonicCartridgeSpec,
} from '@sakugra/contracts';
import type { SubtractivePatch } from '../../../../sfx-foley/src/music/engine/inst/subtractive.ts';
import type {
  AuthoredProgression,
  BellAccentPattern,
  CartridgeRhythmV2Spec,
  HeroChainSpec,
  MotifArchetype,
  PercussionLaneSpec,
  VoiceTrackTemplate,
} from './burinFelt.ts';

export interface GildedGridCartridge extends SonicCartridgeSpec {
  readonly defaultTonicPcs: readonly number[];
  readonly progressions: readonly AuthoredProgression[];
  readonly voiceTracks: readonly VoiceTrackTemplate[];
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly motifArchetypes: readonly MotifArchetype[];
  readonly bellPatterns: readonly BellAccentPattern[];
  readonly heroChain: HeroChainSpec;
  readonly propResonators: {
    readonly brassPlate: {
      readonly instrumentId: string;
      readonly propVaultId: string;
      readonly body: SonicBody;
    };
  };
}

/** Resonant mono-legato line patch for `subtractiveInstrument.renderTrack` with slides & accents. */
export const GILDED_MONO_LINE_PATCH: SubtractivePatch = {
  shape: 'saw',
  pulseWidth: 0.44,
  voices: 1,
  monoBelowHz: 90,
  filterMode: 'lp',
  cutoffHz: 520,
  filterEnvHz: 2800,
  filterQ: 2.8,
  filterAttackSec: 0.008,
  filterDecaySec: 0.19,
  filterSustain: 0.3,
  attackSec: 0.005,
  decaySec: 0.16,
  sustain: 0.72,
  releaseSec: 0.15,
  slideMs: 42,
  drive: 0.45,
  pan: 0,
  gain: 0.48,
};

/** Plate-like `fdn8` reverb send parameters for S-F1 (200 Hz wet HPF enforced). */
export const GILDED_GRID_FDN_SPEC: EffectSpec = {
  kind: 'fdn8',
  version: 1,
  params: {
    rt60Sec: 2.0,
    damping: 0.42,
    preDelayMs: 30,
    size: 0.88,
    width: 0.9,
    wet: 1.0,
    hpfHz: 200,
  },
};

/** Canonical Euclidean & polymetric grid templates (`5/16`, `7/16`, `3+3+2`). */
export const GILDED_POLYRHYTHM_GRIDS = {
  euclid5of16: 'X..x..x..x..x...',
  euclid7of16: 'X.x.x..x.x.x..x.',
  tresillo332: 'X..x..x.X..x..x.',
} as const;

/** Preferred modal centers per Group F visual cartridge (kept separate from `accents` <= 3 rule). */
export const GILDED_VISUAL_ACCENT_MODES: Readonly<Record<string, ModeName>> = {
  F26: 'phrygian',
  F27: 'dorian',
  F28: 'lydian',
  F29: 'lydian',
  F30: 'dorian',
  F31: 'phrygian',
  F32: 'dorian',
  F33: 'phrygian',
};

/** Canonical `S-F1` Gilded Grid sonic cartridge (pairs with F26..F33). */
export const S_F1_GILDED_GRID: GildedGridCartridge = {
  id: 'S-F1',
  title: 'Gilded Grid',
  group: 'F',
  tier: 'pro_studio',
  pairs: ['F26', 'F27', 'F28', 'F29', 'F30', 'F31', 'F32', 'F33'],
  tempo: {
    minBpm: 100,
    maxBpm: 144,
    picksBpm: [100, 120, 144],
  },
  modes: ['phrygian', 'dorian', 'lydian'],
  mixProfile: 'poster-optical',
  spaceId: 'audio.ir.small_stone_chamber',
  defaultHeroVaultIds: [
    'music.patches.glass_pad',
    'music.patches.glass_bell',
    'audio.impacts.sub_drop_85_30',
  ],
  accents: {
    F26: { heroMaterial: 'resonant_mono_line', tempoPickBpm: 144, spaceId: 'audio.ir.small_stone_chamber' },
    F27: { heroMaterial: 'bento_polymetric_grid', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
    F28: { heroMaterial: 'lydian_shimmer_pad', tempoPickBpm: 100, spaceId: 'audio.ir.small_stone_chamber' },
    F29: { heroMaterial: 'lydian_flute_shimmer', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
    F30: { heroMaterial: 'swiss_grid_plate', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
    F31: { heroMaterial: 'totem_brass_strike', tempoPickBpm: 100, spaceId: 'audio.ir.small_stone_chamber' },
    F32: { heroMaterial: 'contour_glass_harmonics', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
    F33: { heroMaterial: 'gilded_brass_relief', tempoPickBpm: 100, spaceId: 'audio.ir.small_stone_chamber' },
  },

  // F, D, C, G, A — crisp poster-optical modal centers
  defaultTonicPcs: [5, 2, 0, 7, 9],

  progressions: [
    // Phrygian progressions (poster edge & geometric tension)
    {
      id: 'phr_gilded_01',
      mode: 'phrygian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 1, quality: 'maj7' },
        { degree: 6, quality: 'm7' },
        { degree: 1, quality: 'maj9' },
      ],
      preDropCadence: { degree: 1, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    {
      id: 'phr_swiss_02',
      mode: 'phrygian',
      steps: [
        { degree: 0, quality: 'sus2' },
        { degree: 3, quality: 'm7' },
        { degree: 1, quality: 'maj7' },
        { degree: 5, quality: 'maj7' },
      ],
      preDropCadence: { degree: 4, quality: 'm7b5' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    // Dorian progressions (bento & contour geometry)
    {
      id: 'dor_bento_01',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 3, quality: '7' },
        { degree: 2, quality: 'maj7' },
        { degree: 1, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: 'm7' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'dor_relief_02',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 6, quality: 'maj7' },
        { degree: 3, quality: 'sus2' },
        { degree: 4, quality: 'm7' },
      ],
      preDropCadence: { degree: 3, quality: '7' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    // Lydian progressions (tailored for F28 Dream Portal & F29 Hyper Flute shimmer pad)
    {
      id: 'lyd_dreamscape_01',
      mode: 'lydian',
      steps: [
        { degree: 0, quality: 'maj9' },
        { degree: 1, quality: '7' },
        { degree: 4, quality: 'maj7' },
        { degree: 6, quality: 'm7' },
      ],
      preDropCadence: { degree: 1, quality: 'add9' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
    {
      id: 'lyd_shimmer_02',
      mode: 'lydian',
      steps: [
        { degree: 0, quality: 'maj7' },
        { degree: 2, quality: 'm7' },
        { degree: 1, quality: 'maj7' },
        { degree: 4, quality: 'add9' },
      ],
      preDropCadence: { degree: 4, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
  ],

  // S1 budget: max 3 foreground streams (`lead` mono line + `brass_plate` support + `pulse` kick).
  voiceTracks: [
    {
      id: 'lead',
      role: 'hero',
      mixRole: 'lead',
      instrument: 'bespoke.subtractive_mono_line',
      bus: 'music',
      gainCdB: -200,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 900,
    },
    {
      id: 'brass_plate',
      role: 'support',
      mixRole: 'support',
      instrument: 'music.props.brass_plate',
      bus: 'music',
      gainCdB: -250,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 800,
    },
    {
      id: 'pad',
      role: 'bed',
      mixRole: 'pad',
      instrument: 'music.patches.glass_pad',
      bus: 'music',
      gainCdB: -650,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1000,
    },
    {
      id: 'bass',
      role: 'support',
      mixRole: 'bass',
      instrument: 'music.patches.heartbeat',
      bus: 'bass',
      gainCdB: -200,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 900,
      ostinato: true,
    },
  ],

  // Euclidean 5/16, 7/16, and 3+3+2 polymetric grid percussion
  percussionKit: [
    {
      trackId: 'pulse',
      need: 'perc:low_drum',
      vaultId: 'audio.foley.landing_thump',
      mixRole: 'kick',
      bus: 'drums',
      drumKey: 36,
      gainCdB: -100,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 800,
      grids: {
        theme: [
          GILDED_POLYRHYTHM_GRIDS.tresillo332,
          GILDED_POLYRHYTHM_GRIDS.euclid5of16,
          'X..x..x...x..x..',
        ],
        build: [
          GILDED_POLYRHYTHM_GRIDS.euclid7of16,
          'X..x..x.X.xx.x..',
          GILDED_POLYRHYTHM_GRIDS.euclid5of16,
        ],
        drop: [
          GILDED_POLYRHYTHM_GRIDS.tresillo332,
          GILDED_POLYRHYTHM_GRIDS.euclid5of16,
          GILDED_POLYRHYTHM_GRIDS.euclid7of16,
        ],
      },
    },
    {
      trackId: 'slap',
      need: 'perc:brush_slap',
      vaultId: 'audio.foley.brush_swatter',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 38,
      gainCdB: -350,
      swingPct: 0,
      pocketUs: 1200,
      sigmaUs: 1200,
      grids: {
        theme: ['....X.......X...', '..x...X...x...X.', '....X.....x.X...'],
        build: ['..x.X..x..x.X.x.', '....X.x.x...X.x.', '..x.X...x.x.X.x.'],
        drop: ['....X..x....X...', '....X.....x.X..x', '..x.X..x....X...'],
      },
    },
    {
      trackId: 'tick',
      need: 'perc:pen_tick',
      vaultId: 'audio.foley.pen_scratch',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 42,
      gainCdB: -550,
      swingPct: 0,
      pocketUs: -600,
      sigmaUs: 900,
      grids: {
        theme: [
          GILDED_POLYRHYTHM_GRIDS.euclid5of16,
          GILDED_POLYRHYTHM_GRIDS.euclid7of16,
          'x..x..x.x..x..x.',
        ],
        build: [
          GILDED_POLYRHYTHM_GRIDS.euclid7of16,
          'x.x.x.x.x.x.x.x.',
          GILDED_POLYRHYTHM_GRIDS.euclid5of16,
        ],
        drop: [
          GILDED_POLYRHYTHM_GRIDS.euclid7of16,
          GILDED_POLYRHYTHM_GRIDS.euclid5of16,
          'x.xx..x.x.xx..x.',
        ],
      },
    },
    {
      trackId: 'air',
      need: 'perc:paper_air',
      vaultId: 'audio.foley.paper_crumple',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 44,
      gainCdB: -650,
      swingPct: 0,
      pocketUs: 800,
      sigmaUs: 1300,
      grids: {
        theme: ['..x.......x.....', '......x.......x.', '....x.......x...'],
        build: ['x...x...x..xx...', '..x.x...x.x.x...', 'x..x..x...x..x..'],
        drop: ['..x...x...x...x.', 'x...x...x..x..x.', '..x..x....x..x..'],
      },
    },
  ],

  motifArchetypes: [
    {
      id: 'gilded_step_slide',
      contourSteps: [0, 1, 3, 5, 4, 2, 1, 0],
      rhythmSlots: [0, 2, 3, 6, 8, 11, 13, 14],
      apexSlot: 3,
    },
    {
      id: 'euclid_contour',
      contourSteps: [0, 2, 4, 6, 5, 3, 2, 0],
      rhythmSlots: [0, 3, 6, 9, 10, 12, 14, 15],
      apexSlot: 3,
    },
    {
      id: 'lydian_prism',
      contourSteps: [0, 3, 4, 6, 7, 5, 3, 1],
      rhythmSlots: [0, 2, 5, 8, 10, 12, 13, 15],
      apexSlot: 4,
    },
    {
      id: 'deco_lattice',
      contourSteps: [4, 2, 0, 3, 5, 4, 2, 0],
      rhythmSlots: [0, 2, 4, 7, 9, 11, 13, 14],
      apexSlot: 4,
    },
  ],

  bellPatterns: [
    {
      id: 'brass_plate_drop_01',
      slots: [0, 5, 10],
      degrees: [0, 4, 7],
      velocities: [120, 96, 106],
    },
    {
      id: 'brass_plate_euclid_02',
      slots: [0, 6, 12],
      degrees: [0, 7, 4],
      velocities: [116, 94, 88],
    },
    {
      id: 'brass_plate_outro_03',
      slots: [0, 8],
      degrees: [0, 4],
      velocities: [92, 74],
    },
  ],

  // S2 hero chain: 1.2 s filter-open riser -> 6-frame vacuum (100 ms) -> brass-plate + sub + slap -> plate bloom
  heroChain: {
    riserSamples: 57_600,
    vacuumFrames: 6,
    impactLayers: [
      'audio.foley.pen_scratch',
      'audio.foley.paper_crumple',
      'music.props.brass_plate',
      'audio.impacts.sub_drop_85_30',
    ],
    preDelaySamples: 1_440,
    bloomSamples: 96_000,
    spaceId: 'audio.ir.small_stone_chamber',
    communicatesPool: [
      'brass relief locks onto the gilded grid',
      'resonant line cuts open into optical bloom',
      'polymetric pulse snaps clean after six-frame hush',
      'gilded plate rings out across poster geometry',
    ],
  },

  propResonators: {
    brassPlate: {
      instrumentId: 'music.props.brass_plate',
      propVaultId: 'visual.environments.dreamscape_courtyard',
      body: {
        material: 'brass',
        shape: 'plate',
        sizeMm: 280,
        dampingPermille: 220,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [1, 2.76, 5.4, 8.93],
      },
    },
  },
};

/** Canonical `S-F1` Gilded Grid v2 rhythm, pocket, and pulse-locked slide bass tables (§4.2–§4.3). */
export const S_F1_RHYTHM_V2: CartridgeRhythmV2Spec = {
  cartridgeId: 'S-F1',
  bassInstrument: 'music.patches.warm_bass',
  pocketUsByTrack: {
    pulse: 0,
    slap: 5_000,
    air: 4_000,
    bass: 2_000,
    tick: -3_000,
    lead: 0,
    brass_plate: 0,
    pad: 0,
  },
  percussionGrooves: {
    pulse: {
      barA: 'A.....B.A...C...',
      barB: 'A.....B.A..C..B.',
      intro: 'B.......B.......',
      build: 'A.....B.A.C.B.C.',
      hush: 'D.....D.D...C...',
      dropA: 'A.....B.A...C...',
      dropB: 'A.....B.A..C..B.',
      outro: 'B...............',
    },
    slap: {
      barA: '....A.......A...',
      barB: '....A.....C.A.gC',
      intro: '................',
      build: '....A.....C.A.BC',
      hush: '........g....C..',
      dropA: '....A.......A...',
      dropB: '....A.....C.A.gC',
      outro: '................',
    },
    air: {
      barA: '..D.......D.....',
      barB: '......D.......C.',
      intro: '..g.......g.....',
      build: '..D...D...D...C.',
      hush: '..g...g...g...g.',
      dropA: '..D.......D.....',
      dropB: '......D.......C.',
      outro: '..g.............',
    },
  },
  bassGrooves: {
    themeA: 'A...C.B.A...C.B.',
    themeB: 'A...C.B.A..CC.B.',
    dropA: 'A...C.B.A...C.B.',
    dropB: 'A...C.B.A..CC.B.',
    hush: 'D...............',
  },
  v2ThemeDegrees: [0, 1, 5, 4],
};
