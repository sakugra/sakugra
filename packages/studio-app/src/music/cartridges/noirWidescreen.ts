/**
 * `S-D1` Noir Widescreen — Pro Studio Sonic Cartridge Specification & Authored Tables.
 *
 * Pairs with Group D visual cartridges (`D16..D20`: Cauchy Noir, Affine 32-Bit, Halftone 12F,
 * Sakuga Impact, CAD Blueprint). Features widescreen `braamUnison` swells (honestly labeled
 * `"unison swell"` / `"braam"`), membrane ensemble from `audio.foley.landing_thump`, dispersive
 * `music.patches.glass_bell` harmonics, Aeolian & harmonic-minor chromatic mediant progressions,
 * a 1.5 s coaxial riser -> 7-frame hitstop vacuum (116.7 ms) -> 4-layer impact, and `fdn16`
 * widest-bloom reverb send.
 *
 * Every concrete vault asset ID is verified in `vault/index.json`. Strictly trademark-clean.
 */
import type {
  EffectSpec,
  SonicBody,
  SonicCartridgeSpec,
} from '@sakugra/contracts';
import type { BraamUnisonPatch } from '../../../../sfx-foley/src/music/engine/inst/braamUnison.ts';
import type {
  AuthoredProgression,
  BellAccentPattern,
  CartridgeRhythmV2Spec,
  HeroChainSpec,
  MotifArchetype,
  PercussionLaneSpec,
  VoiceTrackTemplate,
} from './burinFelt.ts';

export interface NoirWidescreenCartridge extends SonicCartridgeSpec {
  readonly defaultTonicPcs: readonly number[];
  readonly progressions: readonly AuthoredProgression[];
  readonly voiceTracks: readonly VoiceTrackTemplate[];
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly motifArchetypes: readonly MotifArchetype[];
  readonly bellPatterns: readonly BellAccentPattern[];
  readonly heroChain: HeroChainSpec;
  readonly propResonators: {
    readonly steelRing: {
      readonly instrumentId: string;
      readonly propVaultId: string;
      readonly body: SonicBody;
    };
    readonly membraneEnsemble: {
      readonly instrumentId: string;
      readonly propVaultId: string;
      readonly body: SonicBody;
    };
  };
}

/** Default `braamUnison` patch for S-D1 Noir Widescreen (`"unison swell"` / `"braam"`). */
export const NOIR_WIDESCREEN_BRAAM_PATCH: BraamUnisonPatch = {
  label: 'unison swell',
  voices: 7,
  detuneCents: 18,
  spread: 0.88,
  pulseMix: 0.4,
  pulseWidth: 0.41,
  subMix: 0.66,
  subCoreHzCap: 95,
  cutoffHz: 145,
  filterEnvHz: 2150,
  filterQ: 1.35,
  drive: 0.58,
  attackSec: 0.34,
  decaySec: 0.48,
  sustain: 0.85,
  releaseSec: 0.68,
  filterAttackSec: 0.48,
  filterDecaySec: 0.58,
  filterSustain: 0.52,
  gain: 0.5,
};

/** Widest-bloom `fdn16` reverb send parameters for S-D1 (200 Hz wet HPF enforced). */
export const NOIR_WIDESCREEN_FDN_SPEC: EffectSpec = {
  kind: 'fdn16',
  version: 1,
  params: {
    rt60Sec: 3.6,
    damping: 0.28,
    preDelayMs: 40,
    size: 1.12,
    width: 1.0,
    wet: 1.0,
    hpfHz: 200,
  },
};

/** Canonical `S-D1` Noir Widescreen sonic cartridge (pairs with D16..D20). */
export const S_D1_NOIR_WIDESCREEN: NoirWidescreenCartridge = {
  id: 'S-D1',
  title: 'Noir Widescreen',
  group: 'D',
  tier: 'pro_studio',
  pairs: ['D16', 'D17', 'D18', 'D19', 'D20'],
  tempo: {
    minBpm: 60,
    maxBpm: 90,
    picksBpm: [75, 90],
  },
  modes: ['aeolian', 'harmonic_minor'],
  mixProfile: 'widescreen-noir',
  spaceId: 'audio.ir.small_stone_chamber',
  defaultHeroVaultIds: [
    'music.patches.glass_bell',
    'audio.foley.landing_thump',
    'audio.impacts.sub_drop_85_30',
  ],
  accents: {
    D16: { heroMaterial: 'cauchy_glass_braam', tempoPickBpm: 75, spaceId: 'audio.ir.small_stone_chamber' },
    D17: { heroMaterial: '32bit_steel_ring', tempoPickBpm: 90, spaceId: 'audio.ir.small_stone_chamber' },
    D18: { heroMaterial: 'halftone_membrane', tempoPickBpm: 75, spaceId: 'audio.ir.small_stone_chamber' },
    D19: { heroMaterial: 'sakuga_impact_braam', tempoPickBpm: 90, spaceId: 'audio.ir.small_stone_chamber' },
    D20: { heroMaterial: 'blueprint_glass_harmonic', tempoPickBpm: 75, spaceId: 'audio.ir.small_stone_chamber' },
  },

  // D, A, C, F, G — wide cinema noir centers (D Aeolian / Harmonic Minor default)
  defaultTonicPcs: [2, 9, 0, 5, 7],

  // Chromatic mediant shifts (`alterSemis` producing bVI <-> III and i <-> #iii/bvi shadows)
  progressions: [
    {
      id: 'aeo_noir_mediant_01',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 5, quality: 'maj7' },
        { degree: 2, quality: 'maj7', alterSemis: 1 }, // chromatic mediant III maj7
        { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_searchlight_02',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 2, quality: 'maj7' },
        { degree: 5, quality: 'm7', alterSemis: 1 }, // chromatic mediant vi m7
        { degree: 1, quality: 'maj7', alterSemis: -1 }, // bII Neapolitan shadow
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    {
      id: 'aeo_monolith_03',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'sus2' },
        { degree: 5, quality: 'maj9' },
        { degree: 3, quality: 'm7' },
        { degree: 2, quality: 'maj7', alterSemis: 1 },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'hmin_eclipse_01',
      mode: 'harmonic_minor',
      steps: [
        { degree: 0, quality: 'madd9' },
        { degree: 5, quality: 'maj7' },
        { degree: 5, quality: 'm7', alterSemis: -1 }, // chromatic mediant #v / bvi shadow
        { degree: 4, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'madd9' },
    },
    {
      id: 'hmin_cathedral_02',
      mode: 'harmonic_minor',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 3, quality: 'm9' },
        { degree: 1, quality: 'maj7', alterSemis: -1 }, // bII chromatic approach
        { degree: 4, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'hmin_rain_03',
      mode: 'harmonic_minor',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 6, quality: 'dim' },
        { degree: 5, quality: 'maj7' },
        { degree: 2, quality: 'maj7', alterSemis: 1 },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
  ],

  // S1 budget: max 3 foreground streams (`braam` lead + `ring` support + `membrane` kick).
  voiceTracks: [
    {
      id: 'braam',
      role: 'hero',
      mixRole: 'lead',
      instrument: 'bespoke.braam_unison',
      bus: 'music',
      gainCdB: -150,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1800,
    },
    {
      id: 'ring',
      role: 'support',
      mixRole: 'support',
      instrument: 'music.patches.glass_bell',
      bus: 'music',
      gainCdB: -350,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1200,
    },
    {
      id: 'pad',
      role: 'bed',
      mixRole: 'pad',
      instrument: 'music.patches.glass_pad',
      bus: 'music',
      gainCdB: -700,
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
      gainCdB: -250,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1400,
      ostinato: true,
    },
  ],

  percussionKit: [
    {
      trackId: 'membrane',
      need: 'perc:membrane_ensemble',
      vaultId: 'audio.foley.landing_thump',
      mixRole: 'kick',
      bus: 'drums',
      drumKey: 36,
      gainCdB: -50,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1400,
      grids: {
        theme: ['X.......X.......', 'X.....x.X.......', 'X.......x...X...'],
        build: ['X...x...X..x.x..', 'X..x..x.X.xx.x..', 'X...x.x.X.x.x.x.'],
        drop: ['X..x....X..x..x.', 'X.....x.X..x....', 'X..x..x.X.....x.'],
      },
    },
    {
      trackId: 'whoosh',
      need: 'perc:brush_whoosh',
      vaultId: 'audio.foley.brush_swatter',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 38,
      gainCdB: -400,
      swingPct: 0,
      pocketUs: 2000,
      sigmaUs: 2000,
      grids: {
        theme: ['........X.......', '....x.......X...', '........x.......'],
        build: ['....X.......X.x.', '..x.X...x...X...', '....X..x....X.x.'],
        drop: ['....X.......X...', '....X.....x.X...', '....X.......X..x'],
      },
    },
    {
      trackId: 'transient',
      need: 'perc:crisp_transient',
      vaultId: 'audio.foley.pen_scratch',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 42,
      gainCdB: -650,
      swingPct: 0,
      pocketUs: -1200,
      sigmaUs: 1800,
      grids: {
        theme: ['..x.......x.....', '......x.......x.', 'x.......x.......'],
        build: ['x...x...x..xx...', '..x.x...x.x.x.x.', 'x..x..x.x..x..x.'],
        drop: ['..x...x...x...x.', 'x...x.....x...x.', '..x.....x...x..x'],
      },
    },
    {
      trackId: 'debris',
      need: 'perc:paper_air',
      vaultId: 'audio.foley.paper_crumple',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 44,
      gainCdB: -750,
      swingPct: 0,
      pocketUs: 1200,
      sigmaUs: 2200,
      grids: {
        theme: ['......x.........', '............x...', '..x.............'],
        build: ['..x.....x...x.x.', 'x.....x...x...x.', '....x...x...x.x.'],
        drop: ['......x.....x...', '..x.......x.....', '....x.......x...'],
      },
    },
  ],

  motifArchetypes: [
    {
      id: 'noir_horizon',
      contourSteps: [0, 2, 4, 5, 4, 2, 1, 0],
      rhythmSlots: [0, 4, 6, 8, 10, 12, 14, 15],
      apexSlot: 3,
    },
    {
      id: 'rain_pillar',
      contourSteps: [0, -1, 0, 3, 4, 2, 0, -1],
      rhythmSlots: [0, 3, 6, 8, 11, 12, 14, 15],
      apexSlot: 4,
    },
    {
      id: 'shadow_sweep',
      contourSteps: [4, 5, 3, 2, 4, 6, 4, 0],
      rhythmSlots: [0, 2, 5, 8, 10, 12, 13, 14],
      apexSlot: 5,
    },
    {
      id: 'cauchy_arc',
      contourSteps: [0, 3, 5, 4, 2, 1, 2, 0],
      rhythmSlots: [0, 3, 6, 8, 10, 12, 14, 15],
      apexSlot: 2,
    },
  ],

  bellPatterns: [
    {
      id: 'glass_drop_shimmer',
      slots: [0, 6, 10],
      degrees: [0, 4, 7],
      velocities: [118, 92, 104],
    },
    {
      id: 'glass_mediant_halo',
      slots: [0, 8, 12],
      degrees: [0, 5, 4],
      velocities: [114, 96, 84],
    },
    {
      id: 'glass_outro_beacon',
      slots: [0, 10],
      degrees: [0, 7],
      velocities: [88, 68],
    },
  ],

  // S2 hero chain: 1.5 s coaxial riser -> 7-frame hitstop vacuum (116.7 ms) -> 4-layer impact -> widest bloom
  heroChain: {
    riserSamples: 72_000,
    vacuumFrames: 7,
    impactLayers: [
      'audio.foley.brush_swatter',
      'music.props.steel_ring',
      'audio.impacts.sub_drop_85_30',
      'audio.foley.pen_scratch',
    ],
    preDelaySamples: 1_920,
    bloomSamples: 168_000,
    spaceId: 'audio.ir.small_stone_chamber',
    communicatesPool: [
      'coaxial beam splits the dark wide frame',
      'unison swell breaks after hitstop stillness',
      'steel ring and sub boom anchor the abyss',
      'dispersive glass harmonics settle across rain',
    ],
  },

  propResonators: {
    steelRing: {
      instrumentId: 'music.props.steel_ring',
      propVaultId: 'visual.props.winged_victory_statue',
      body: {
        material: 'iron',
        shape: 'ring',
        sizeMm: 260,
        dampingPermille: 160,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [0.5, 1, 1.2, 1.5, 2],
      },
    },
    membraneEnsemble: {
      instrumentId: 'music.props.membrane_ensemble',
      propVaultId: 'visual.props.mirror_bust',
      body: {
        material: 'membrane',
        shape: 'membrane',
        sizeMm: 420,
        dampingPermille: 580,
        exciterVaultId: 'audio.foley.landing_thump',
        modeRatios: [1, 1.59, 2.14, 2.3, 2.65],
      },
    },
  },
};

/** Canonical `S-D1` Noir Widescreen v2 rhythm, pocket, low ostinato, and zero-void breath tables (§4.2–§4.3). */
export const S_D1_RHYTHM_V2: CartridgeRhythmV2Spec = {
  cartridgeId: 'S-D1',
  bassInstrument: 'music.patches.warm_bass',
  pocketUsByTrack: {
    membrane: 0,
    ostinato: 0,
    whoosh: 8_000,
    debris: 6_000,
    transient: -4_000,
    bass: 0,
    braam: 0,
    ring: 0,
    pad: 0,
  },
  percussionGrooves: {
    membrane: {
      barA: 'A.....g.B.......',
      barB: 'A.....g.B.......',
      build: 'A.....C.B..C.C..',
      hush: 'D.......g...g.gg',
      dropA: 'A..C..B.A..C..B.',
      dropB: 'A..C..B.A..C..B.',
      outro: 'C...............',
    },
    transient: {
      barA: '....g.......g...',
      barB: '....g.......g...',
      build: '..g.g...g.g.gggg',
      hush: '....g...g...g...',
      dropA: '..D...D...D...D.',
      dropB: '..D...D...D...D.',
      outro: '....g...........',
    },
    whoosh: {
      barA: '................',
      barB: '................',
      build: '............C...',
      hush: '................',
      dropA: '............D...',
      dropB: '............D...',
      outro: '................',
    },
    debris: {
      barA: '................',
      barB: '................',
      build: '................',
      hush: '................',
      dropA: '......g.......g.',
      dropB: '......g.......g.',
      outro: '................',
    },
  },
  bassGrooves: {
    themeA: 'B.......C.......',
    themeB: 'B.......C...D...',
    dropA: 'A.......B.......',
    dropB: 'A.......B...C...',
    hush: 'D...............',
  },
  ostinatoGroove: {
    trackId: 'ostinato',
    instrument: 'music.patches.warm_bass',
    bus: 'music',
    role: 'bed',
    mixRole: 'support',
    gainCdB: -520,
    barA: 'C.D.D.C.D.D.C.D.',
    barB: 'C.D.D.C.D.D.C.D.',
    build: 'C.D.C.D.C.D.CCCC',
    hush: 'D.g.g.D.g.g.D.g.',
    dropA: 'B.C.C.B.C.C.B.C.',
    dropB: 'B.C.C.B.C.C.B.C.',
    outro: 'D.g.g...........',
  },
  v2ThemeDegrees: [0, 0, 5, 6],
};
