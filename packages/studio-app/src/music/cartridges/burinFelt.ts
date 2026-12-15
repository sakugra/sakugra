/**
 * `S-B1` Burin & Felt — Free-Core Sonic Cartridge Specification & Authored Tables.
 *
 * Data-only typed module implementing `SonicCartridgeSpec` plus authored progressions,
 * Atelier Kit 3+3+2 groove grids, felt-piano motif archetypes, armillary ring bell patterns,
 * scene-struck `SonicBody` descriptors, S2 hero impact chain, and B06..B10 visual accents.
 *
 * Every referenced vault asset ID matches canonical entries in `vault/index.json`.
 * Strictly trademark-clean titles and comments.
 */
import type {
  BusId,
  CdB,
  MixRole,
  ModeName,
  SonicBody,
  SonicCartridgeSpec,
  TrackRole,
} from '@sakugra/contracts';

/** Single step in an authored chord progression table. */
export interface ProgressionStep {
  /** Scale degree offset in `0..6`. */
  readonly degree: number;
  /** Chord quality identifier (e.g. `'m7'`, `'m9'`, `'maj7'`, `'7'`, `'sus2'`). */
  readonly quality: string;
  /** Optional chromatic root alteration in semitones (default `0`). */
  readonly alterSemis?: number;
  /** Optional mode override for cadential dominant bars (e.g. `'harmonic_minor'`). */
  readonly cadenceMode?: ModeName;
}

/** Authored 4-bar harmonic progression loop. */
export interface AuthoredProgression {
  readonly id: string;
  readonly mode: ModeName;
  readonly steps: readonly [ProgressionStep, ProgressionStep, ProgressionStep, ProgressionStep];
  /** Cadential bar placed immediately before `drop` (during `hush` / pre-drop preparation). */
  readonly preDropCadence: ProgressionStep;
  /** Resolution chord on the `drop` downbeat. */
  readonly dropResolution: ProgressionStep;
}

/** Honest percussion lane entry for the Atelier Kit (zero impersonation). */
export interface PercussionLaneSpec {
  readonly trackId: string;
  readonly need: string;
  readonly vaultId: string;
  readonly mixRole: MixRole;
  readonly bus: BusId;
  readonly drumKey: number;
  readonly gainCdB: CdB;
  readonly swingPct: number;
  readonly pocketUs: number;
  readonly sigmaUs: number;
  /** 16-step grids (`X` = accent, `x` = standard hit, `.` = rest) indexed by section feel. */
  readonly grids: {
    readonly theme: readonly string[];
    readonly build: readonly string[];
    readonly drop: readonly string[];
  };
}

/** Authored felt-piano motif contour archetype for the 64-candidate hook generator. */
export interface MotifArchetype {
  readonly id: string;
  /** Target contour curve in scale steps relative to the starting degree (8 anchor slots). */
  readonly contourSteps: readonly number[];
  /** Preferred 8th-note onset positions across 2 bars (`0..15`). */
  readonly rhythmSlots: readonly number[];
  /** Phrase apex slot index in `0..7` (normalized timing of melodic peak). */
  readonly apexSlot: number;
}

/** Armillary ring bell accent pattern triggered on drop and outro cadences. */
export interface BellAccentPattern {
  readonly id: string;
  /** Eighth-note onset offsets within a 2-bar span (`0..15`). */
  readonly slots: readonly number[];
  /** Scale degree offsets relative to tonic (`0` = tonic, `4` = fifth, `7` = octave). */
  readonly degrees: readonly number[];
  /** Base velocities in `1..127`. */
  readonly velocities: readonly number[];
}

/** S2 hero impact chain specification (riser -> vacuum -> 4-layer impact -> bloom). */
export interface HeroChainSpec {
  /** Riser duration in samples (72,000 = 1.5 s at 48 kHz). */
  readonly riserSamples: number;
  /** Exact whole-frame vacuum count (8 frames = 6,400 samples = 133.3 ms, inside 60..200 ms). */
  readonly vacuumFrames: number;
  /** Four deterministic impact layers: [snap, air, body/resonator, mono sub]. */
  readonly impactLayers: readonly [string, string, string, string];
  /** Reverb bloom pre-delay in samples (1,680 = 35 ms at 48 kHz). */
  readonly preDelaySamples: number;
  /** Reverb bloom tail in samples (120,000 = 2.5 s at 48 kHz). */
  readonly bloomSamples: number;
  /** Vault IR / space asset ID. */
  readonly spaceId: string;
  /** Expressive story-first impact descriptions for `MusicCue.communicates`. */
  readonly communicatesPool: readonly string[];
}

/** Track template for melodic/harmonic voices. */
export interface VoiceTrackTemplate {
  readonly id: string;
  readonly role: TrackRole;
  readonly mixRole: MixRole;
  readonly instrument: string;
  readonly bus: BusId;
  readonly gainCdB: CdB;
  readonly swingPct: number;
  readonly pocketUs: number;
  readonly sigmaUs: number;
  readonly ostinato?: boolean;
}

/** Complete authored sonic cartridge extending the base contract `SonicCartridgeSpec`. */
export interface AuthoredSonicCartridge extends SonicCartridgeSpec {
  readonly defaultTonicPcs: readonly number[];
  readonly progressions: readonly AuthoredProgression[];
  readonly voiceTracks: readonly VoiceTrackTemplate[];
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly motifArchetypes: readonly MotifArchetype[];
  readonly bellPatterns: readonly BellAccentPattern[];
  readonly heroChain: HeroChainSpec;
  readonly propResonators: {
    readonly armillaryRing: {
      readonly instrumentId: string;
      readonly propVaultId: string;
      readonly body: SonicBody;
    };
    readonly copperPlate: {
      readonly instrumentId: string;
      readonly body: SonicBody;
    };
  };
}

/** Canonical `S-B1` Burin & Felt sonic cartridge (pairs with B06..B10). */
export const S_B1_BURIN_FELT: AuthoredSonicCartridge = {
  id: 'S-B1',
  title: 'Burin & Felt',
  group: 'B',
  tier: 'free_core',
  pairs: ['B06', 'B07', 'B08', 'B09', 'B10'],
  tempo: {
    minBpm: 60,
    maxBpm: 120,
    picksBpm: [75, 80, 90, 120],
  },
  modes: ['dorian', 'aeolian', 'harmonic_minor'],
  mixProfile: 'engraved-chamber',
  spaceId: 'audio.ir.small_stone_chamber',
  defaultHeroVaultIds: ['music.patches.felt_piano', 'music.props.armillary_ring'],
  accents: {
    B06: { heroMaterial: 'copper_plate', tempoPickBpm: 90, spaceId: 'audio.ir.small_stone_chamber' },
    B07: { heroMaterial: 'armillary_brass', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
    B08: { heroMaterial: 'carved_woodblock', tempoPickBpm: 80, spaceId: 'audio.ir.small_stone_chamber' },
    B09: { heroMaterial: 'stone_resonator', tempoPickBpm: 75, spaceId: 'audio.ir.small_stone_chamber' },
    B10: { heroMaterial: 'pressed_copper', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
  },

  // D, A, E, G, C — warm chamber minor centers (D Dorian is index 0 for Burin Nocturne)
  defaultTonicPcs: [2, 9, 4, 7, 0],

  progressions: [
    // Dorian progressions (raised 6th lends engraved candlelight warmth)
    {
      id: 'dor_nocturne_01',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 3, quality: '7' },
        { degree: 6, quality: 'maj7' },
        { degree: 4, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'dor_drafting_02',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 1, quality: 'm7' },
        { degree: 2, quality: 'maj7' },
        { degree: 3, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'dor_copperplate_03',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 6, quality: 'maj7' },
        { degree: 3, quality: '7' },
        { degree: 0, quality: 'sus2' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'dor_meridian_04',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 2, quality: 'maj7' },
        { degree: 1, quality: 'm7' },
        { degree: 3, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
    // Aeolian progressions with harmonic-minor V7 cadence into the drop
    {
      id: 'aeo_inkwell_01',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 5, quality: 'maj7' },
        { degree: 2, quality: 'maj7' },
        { degree: 6, quality: '7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_cloister_02',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 3, quality: 'm7' },
        { degree: 5, quality: 'maj7' },
        { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_stipple_03',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 6, quality: 'sus2' },
        { degree: 5, quality: 'maj7' },
        { degree: 1, quality: 'm7b5' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_burin_04',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 2, quality: 'maj7' },
        { degree: 3, quality: 'm7' },
        { degree: 5, quality: 'maj7' },
      ],
      preDropCadence: { degree: 4, quality: '7', cadenceMode: 'harmonic_minor' },
      dropResolution: { degree: 0, quality: 'm7' },
    },
  ],

  voiceTracks: [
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
      id: 'pad',
      role: 'bed',
      mixRole: 'pad',
      instrument: 'music.patches.glass_pad',
      bus: 'music',
      gainCdB: -750,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1200,
    },
    {
      id: 'bass',
      role: 'support',
      mixRole: 'bass',
      instrument: 'music.patches.felt_piano',
      bus: 'bass',
      gainCdB: -350,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1800,
      ostinato: true,
    },
  ],

  // Atelier Kit: honest physical need labels, 3+3+2 core pulse (`X..x..x.X..x..x.`).
  // Only `thump` uses a foreground mix role (`kick`); brush/paper/scrape sit in `hats`
  // so simultaneous foreground streams never exceed S1's <= 3 budget.
  percussionKit: [
    {
      trackId: 'thump',
      need: 'perc:low_drum',
      vaultId: 'audio.foley.landing_thump',
      mixRole: 'kick',
      bus: 'drums',
      drumKey: 36,
      gainCdB: -100,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1500,
      grids: {
        theme: ['X..x..x.X..x..x.', 'X..x..x...x...x.', 'X..x....X..x..x.'],
        build: ['X..x..x.X.xx.xx.', 'X.x.x.x.X.x.X.x.', 'X..x..x.X..x.xx.'],
        drop: ['X..x..x.X..x..x.', 'X..x..x.X..x.xx.', 'X..x..x.X.x...x.'],
      },
    },
    {
      trackId: 'brush',
      need: 'perc:brush_hit',
      vaultId: 'audio.foley.brush_swatter',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 38,
      gainCdB: -450,
      swingPct: 0,
      pocketUs: 2500,
      sigmaUs: 2200,
      grids: {
        theme: ['....X.......X...', '....X.....x.X...', '....x.......X...'],
        build: ['....X...x...X.x.', '..x.X...x.x.X.x.', '....X..x....X.x.'],
        drop: ['....X.......X..x', '....X..x....X...', '....X.....x.X..x'],
      },
    },
    {
      trackId: 'paper',
      need: 'perc:paper_air',
      vaultId: 'audio.foley.paper_crumple',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 42,
      gainCdB: -650,
      swingPct: 0,
      pocketUs: 1500,
      sigmaUs: 2000,
      grids: {
        theme: ['..x...x...x...x.', '..x.....x...x...', 'x...x...x...x...'],
        build: ['x.x.x.x.x.x.x.x.', '..x.x.x...x.x.x.', 'x..xx..xx..xx..x'],
        drop: ['..x...x...x..xx.', 'x...x.x.x...x.x.', '..x..x..x..x..x.'],
      },
    },
    {
      trackId: 'scrape',
      need: 'perc:pen_scrape',
      vaultId: 'audio.foley.pen_scratch',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 44,
      gainCdB: -700,
      swingPct: 0,
      pocketUs: -1000,
      sigmaUs: 2400,
      grids: {
        theme: ['......x.......x.', 'x.........x.....', '........x.....x.'],
        build: ['x...x...x.x.x...', '..x...x.x..x..x.', 'x.....x.x...x.x.'],
        drop: ['...x......x.....', '......x.....x...', '..x.......x...x.'],
      },
    },
  ],

  motifArchetypes: [
    {
      id: 'arch_burin',
      contourSteps: [0, 1, 2, 4, 3, 2, 1, 0],
      rhythmSlots: [0, 2, 3, 6, 8, 10, 12, 14],
      apexSlot: 3,
    },
    {
      id: 'pendulum_felt',
      contourSteps: [0, 2, 1, 3, 5, 4, 2, 0],
      rhythmSlots: [0, 3, 6, 8, 10, 11, 13, 14],
      apexSlot: 4,
    },
    {
      id: 'lantern_climb',
      contourSteps: [0, 1, 3, 2, 4, 6, 4, 2],
      rhythmSlots: [0, 2, 4, 6, 9, 11, 13, 14],
      apexSlot: 5,
    },
    {
      id: 'sigil_rebound',
      contourSteps: [4, 2, 1, 3, 5, 3, 1, 0],
      rhythmSlots: [0, 2, 5, 6, 8, 11, 12, 14],
      apexSlot: 4,
    },
    {
      id: 'engraved_step',
      contourSteps: [0, 2, 4, 3, 5, 4, 2, 0],
      rhythmSlots: [0, 3, 4, 7, 8, 10, 12, 14],
      apexSlot: 4,
    },
    {
      id: 'nocturne_sigh',
      contourSteps: [2, 4, 5, 3, 4, 2, 1, 0],
      rhythmSlots: [0, 2, 4, 7, 8, 10, 13, 14],
      apexSlot: 2,
    },
    {
      id: 'compass_turn',
      contourSteps: [0, -1, 1, 3, 4, 2, 1, 0],
      rhythmSlots: [0, 2, 3, 6, 9, 10, 12, 14],
      apexSlot: 4,
    },
    {
      id: 'chamber_call',
      contourSteps: [0, 3, 2, 4, 6, 5, 3, 0],
      rhythmSlots: [0, 2, 5, 8, 10, 12, 13, 14],
      apexSlot: 4,
    },
  ],

  bellPatterns: [
    {
      id: 'ring_drop_anchor',
      slots: [0, 6, 8],
      degrees: [0, 4, 7],
      velocities: [118, 86, 104],
    },
    {
      id: 'ring_drop_octave',
      slots: [0, 8, 12],
      degrees: [0, 7, 4],
      velocities: [120, 96, 82],
    },
    {
      id: 'ring_cadence_halo',
      slots: [0, 10],
      degrees: [0, 4],
      velocities: [92, 74],
    },
  ],

  heroChain: {
    riserSamples: 72_000,
    vacuumFrames: 8,
    impactLayers: [
      'audio.foley.pen_scratch',
      'audio.foley.paper_crumple',
      'music.props.armillary_ring',
      'audio.impacts.sub_drop_85_30',
    ],
    preDelaySamples: 1_680,
    bloomSamples: 120_000,
    spaceId: 'audio.ir.small_stone_chamber',
    communicatesPool: [
      'the held line finally lets go',
      'brass ring breaks the chamber hush',
      'burin pressure splits into resonant stone',
      'suspended ink settles across the vault',
    ],
  },

  propResonators: {
    armillaryRing: {
      instrumentId: 'music.props.armillary_ring',
      propVaultId: 'visual.props.armillary_sphere',
      body: {
        material: 'brass',
        shape: 'ring',
        sizeMm: 220,
        dampingPermille: 180,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [0.5, 1, 1.2, 1.5, 2],
      },
    },
    copperPlate: {
      instrumentId: 'music.props.copper_plate',
      body: {
        material: 'copper',
        shape: 'plate',
        sizeMm: 310,
        dampingPermille: 240,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [1, 2.76, 5.4, 8.93],
      },
    },
  },
};

/** V2 16-step groove lane spec using 5-level velocity alphabet (`A/B/C/D/g/.`). */
export interface GrooveLaneV2 {
  readonly barA: string;
  readonly barB: string;
  readonly intro?: string;
  readonly build?: string;
  readonly hush?: string;
  readonly dropA?: string;
  readonly dropB?: string;
  readonly outro?: string;
}

/** Per-cartridge v2 rhythm, pocket, bass, ostinato, and harmony configuration (`0.2.0`). */
export interface CartridgeRhythmV2Spec {
  readonly cartridgeId: string;
  /** Real pitched bass instrument ID for `0.2.0` scores (never unpitched `heartbeat`). */
  readonly bassInstrument: string;
  /** Optional lead instrument ID override for `0.2.0` scores. */
  readonly leadInstrument?: string;
  /** Optional global velocity cap (e.g. `94` for `S-E1`). */
  readonly globalVelocityCap?: number;
  /** Optional max adjacent section mean velocity delta (e.g. `12` for `S-E1`). */
  readonly maxAdjacentSectionVelDelta?: number;
  /** Microtiming pocket offsets in microseconds (`ms * 1000`, positive = late), keyed by trackId. */
  readonly pocketUsByTrack: Readonly<Record<string, number>>;
  /** Exact 16-step percussion groove templates keyed by trackId. */
  readonly percussionGrooves: Readonly<Record<string, GrooveLaneV2>>;
  /** Exact 16-step bass templates (theme & drop Bar A / Bar B). */
  readonly bassGrooves: {
    readonly themeA: string;
    readonly themeB: string;
    readonly dropA: string;
    readonly dropB: string;
    readonly hush: string;
  };
  /** Optional 16-step ostinato template (arp, left-hand felt piano, low tension ostinato, or clock tick). */
  readonly ostinatoGroove?: GrooveLaneV2 & {
    readonly trackId: string;
    readonly instrument: string;
    readonly bus: BusId;
    readonly role: TrackRole;
    readonly mixRole: MixRole;
    readonly gainCdB: CdB;
    readonly drumKey?: number;
  };
  /** Preferred v2 theme 4-bar chord degree targets (`i, i, VI|IV, VII` in 0-based scale degrees). */
  readonly v2ThemeDegrees: readonly [number, number, number, number];
}

/** Canonical `S-B1` Burin & Felt v2 rhythm, pocket, and arpeggiated felt-piano tables (§4.2–§4.3). */
export const S_B1_RHYTHM_V2: CartridgeRhythmV2Spec = {
  cartridgeId: 'S-B1',
  bassInstrument: 'music.patches.felt_piano',
  pocketUsByTrack: {
    left_hand: 0,
    thump: 0,
    bass: 0,
    brush: 12_000,
    paper: 8_000,
    scrape: 8_000,
    piano: 0,
    ring: 0,
    pad: 0,
  },
  percussionGrooves: {
    thump: {
      barA: 'D...............',
      barB: 'D.........g.....',
      build: 'C.......D...g...',
      hush: 'D.......g...g...',
      dropA: 'B.......D.......',
      dropB: 'B.........g.....',
      outro: 'D...............',
    },
    brush: {
      barA: '........D.......',
      barB: '....g...D.....g.',
      build: '....g...C...g.D.',
      hush: '....g...D...g.g.',
      dropA: '........C.......',
      dropB: '....g...C.....g.',
      outro: '................',
    },
    paper: {
      barA: '................',
      barB: '............g...',
      build: '............D.g.',
      hush: '..........g...g.',
      dropA: '............g...',
      dropB: '............D.g.',
      outro: '................',
    },
    scrape: {
      barA: '................',
      barB: '..............g.',
      build: '..............g.',
      hush: '................',
      dropA: '..............g.',
      dropB: '..............g.',
      outro: '................',
    },
  },
  bassGrooves: {
    themeA: 'C...............',
    themeB: 'C.......D.......',
    dropA: 'B.......C.......',
    dropB: 'B.......C...D...',
    hush: 'D...............',
  },
  ostinatoGroove: {
    trackId: 'left_hand',
    instrument: 'music.patches.felt_piano',
    bus: 'music',
    role: 'bed',
    mixRole: 'support',
    gainCdB: -420,
    barA: 'B.D.C.D.C.D.D.D.',
    barB: 'B.D.C.D.C.D.....',
    build: 'B.D.C.D.C.D.C.D.',
    hush: 'D.g.D.g.D.g.g...',
    dropA: 'A.C.B.C.B.C.C.C.',
    dropB: 'A.C.B.C.B.C.....',
    outro: 'C.D.D...........',
  },
  v2ThemeDegrees: [0, 0, 3, 6],
};

/** Exact §4.2 S-B1 two-bar neoclassical melody sentence grid (ticks out of 7680). */
export const S_B1_SENTENCE_V2 = [
  { t: 480, d: 480, v: 68, role: 'pickup' as const, rubatoMs: 0 },
  { t: 960, d: 1440, v: 88, role: 'goal' as const, rubatoMs: -15 },
  { t: 2400, d: 480, v: 72, role: 'link' as const, rubatoMs: 0 },
  { t: 2880, d: 960, v: 80, role: 'cadence' as const, rubatoMs: 0 },
  { t: 4320, d: 480, v: 70, role: 'answer' as const, rubatoMs: 0 },
  { t: 4800, d: 720, v: 94, role: 'apex' as const, rubatoMs: 12 },
  { t: 5520, d: 240, v: 70, role: 'turn' as const, rubatoMs: 20 },
  { t: 5760, d: 1680, v: 74, role: 'resolve' as const, rubatoMs: 40 },
] as const;

const CARTRIDGE_REGISTRY: Readonly<Record<string, AuthoredSonicCartridge>> = {
  'S-B1': S_B1_BURIN_FELT,
};

/** Look up an authored sonic cartridge by canonical ID (defaults to `S-B1`). */
export function getSonicCartridge(id = 'S-B1'): AuthoredSonicCartridge {
  const found = CARTRIDGE_REGISTRY[id];
  if (!found) {
    throw new Error(`Unknown sonic cartridge "${id}". Available: ${Object.keys(CARTRIDGE_REGISTRY).join(', ')}`);
  }
  return found;
}
