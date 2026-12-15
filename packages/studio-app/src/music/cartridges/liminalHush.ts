/**
 * `S-E1` Liminal Hush — Pro-Studio Sonic Cartridge Specification & Authored Tables.
 *
 * Data-only typed module implementing `SonicCartridgeSpec` with slow felt piano,
 * `glass_pad` with tape wow modulation, music-box celesta bar modal `SonicBody`,
 * `heartbeat` sub pulse, reverse-reverb suction riser, hush section, and 8-frame vacuum.
 *
 * Strictly zero synthetic hiss/room-tone beds (banned until Phase 4 real recordings).
 * Every referenced vault asset ID matches canonical entries in `vault/index.json`.
 * Strictly trademark-clean titles and comments.
 */
import type {
  SonicBody,
  SonicCartridgeSpec,
} from '@sakugra/contracts';
import type {
  AuthoredProgression,
  BellAccentPattern,
  CartridgeRhythmV2Spec,
  HeroChainSpec,
  MotifArchetype,
  PercussionLaneSpec,
  VoiceTrackTemplate,
} from './burinFelt.ts';

/** Tape-wow modulation parameters for `glass_pad` in `S-E1`. */
export interface GlassPadWowSpec {
  readonly voices: 5;
  readonly detuneCents: number;
  readonly wowCents: number;
  readonly wowRateHz: number;
  readonly airShelfDb: number;
}

/** Reverse-reverb suction riser parameters feeding the pre-drop hush and vacuum. */
export interface ReverseTailCueSpec {
  readonly tailSamples: number;
  readonly decayRate: number;
  readonly preHpfHz: number;
}

/** Pre-drop hush section ceiling metadata (tails & room only, no new foreground onsets). */
export interface HushSectionSpec {
  readonly enabled: true;
  readonly maxCeilingCdB: number;
  readonly tailsOnly: true;
}

/** Complete authored `S-E1` Liminal Hush cartridge extending `SonicCartridgeSpec`. */
export interface LiminalHushCartridge extends SonicCartridgeSpec {
  readonly spaceEffect: 'vast_sanctuary';
  readonly roomToneBedAllowed: false;
  readonly defaultTonicPcs: readonly number[];
  readonly progressions: readonly AuthoredProgression[];
  readonly voiceTracks: readonly VoiceTrackTemplate[];
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly motifArchetypes: readonly MotifArchetype[];
  readonly bellPatterns: readonly BellAccentPattern[];
  readonly glassPadWow: GlassPadWowSpec;
  readonly reverseTailCue: ReverseTailCueSpec;
  readonly hushSection: HushSectionSpec;
  readonly heroChain: HeroChainSpec & { readonly spaceEffect: 'vast_sanctuary' };
  readonly propResonators: {
    readonly celestaBar: {
      readonly instrumentId: string;
      readonly body: SonicBody;
    };
  };
}

/** Canonical `S-E1` Liminal Hush sonic cartridge (pairs with E21..E25). */
export const S_E1_LIMINAL_HUSH: LiminalHushCartridge = {
  id: 'S-E1',
  title: 'Liminal Hush',
  group: 'E',
  tier: 'pro_studio',
  pairs: ['E21', 'E22', 'E23', 'E24', 'E25'],
  tempo: {
    minBpm: 55,
    maxBpm: 80,
    picksBpm: [60, 75, 80],
  },
  modes: ['dorian', 'aeolian', 'lydian'],
  mixProfile: 'liminal-hush',
  spaceId: 'audio.ir.small_stone_chamber',
  spaceEffect: 'vast_sanctuary',
  roomToneBedAllowed: false,
  defaultHeroVaultIds: [
    'music.patches.felt_piano',
    'music.patches.glass_pad',
    'music.patches.heartbeat',
  ],
  accents: {
    E21: { heroMaterial: 'wool_felt_piano', tempoPickBpm: 60, spaceId: 'audio.ir.small_stone_chamber' },
    E22: { heroMaterial: 'celesta_glass_bar', tempoPickBpm: 75, spaceId: 'audio.ir.small_stone_chamber' },
    E23: { heroMaterial: 'wow_tape_pad', tempoPickBpm: 60, spaceId: 'audio.ir.small_stone_chamber' },
    E24: { heroMaterial: 'torch_amber_bell', tempoPickBpm: 80, spaceId: 'audio.ir.small_stone_chamber' },
    E25: { heroMaterial: 'sunken_archive_chime', tempoPickBpm: 75, spaceId: 'audio.ir.small_stone_chamber' },
  },

  // E, C, A, B, D — misty nocturnal centers from S5 palette E
  defaultTonicPcs: [4, 0, 9, 11, 2],

  progressions: [
    // Dorian progressions (wistful suspended stillness)
    {
      id: 'dor_hush_01',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 3, quality: 'sus2' },
        { degree: 5, quality: 'maj7' },
        { degree: 4, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: 'sus4' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'dor_lantern_02',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 6, quality: 'maj7' },
        { degree: 3, quality: 'maj7' },
        { degree: 0, quality: 'sus2' },
      ],
      preDropCadence: { degree: 4, quality: 'm7' },
      dropResolution: { degree: 0, quality: 'madd9' },
    },
    // Aeolian progressions (sunken nocturnal gravity)
    {
      id: 'aeo_archive_01',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 5, quality: 'maj7' },
        { degree: 2, quality: 'maj7' },
        { degree: 4, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: 'sus2' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'aeo_sfumato_02',
      mode: 'aeolian',
      steps: [
        { degree: 0, quality: 'madd9' },
        { degree: 6, quality: 'sus2' },
        { degree: 5, quality: 'maj9' },
        { degree: 3, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: 'm7' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    // Lydian progressions (bioluminescent shimmer)
    {
      id: 'lyd_biolum_01',
      mode: 'lydian',
      steps: [
        { degree: 0, quality: 'maj9' },
        { degree: 1, quality: 'maj7' },
        { degree: 6, quality: 'm7' },
        { degree: 4, quality: 'sus2' },
      ],
      preDropCadence: { degree: 4, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
    {
      id: 'lyd_torch_02',
      mode: 'lydian',
      steps: [
        { degree: 0, quality: 'maj7' },
        { degree: 4, quality: 'add9' },
        { degree: 2, quality: 'm7' },
        { degree: 1, quality: 'sus2' },
      ],
      preDropCadence: { degree: 1, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
  ],

  // Zero synthetic hiss/room-tone bed tracks: only felt_piano, celesta_bar, glass_pad, and low felt bass.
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
      sigmaUs: 3200,
    },
    {
      id: 'celesta',
      role: 'support',
      mixRole: 'support',
      instrument: 'music.props.celesta_bar',
      bus: 'music',
      gainCdB: -350,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1400,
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
      sigmaUs: 1600,
    },
    {
      id: 'bass',
      role: 'support',
      mixRole: 'bass',
      instrument: 'music.patches.felt_piano',
      bus: 'bass',
      gainCdB: -450,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 2400,
      ostinato: true,
    },
  ],

  // Heartbeat pulse + sparse real brush accent (zero synthetic noise beds).
  percussionKit: [
    {
      trackId: 'heartbeat',
      need: 'perc:heartbeat_pulse',
      vaultId: 'music.patches.heartbeat',
      mixRole: 'kick',
      bus: 'drums',
      drumKey: 36,
      gainCdB: -200,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 1800,
      grids: {
        theme: ['X..x............', 'X.......x.......', 'X..x....X.......'],
        build: ['X..x....X..x....', 'X..x..x.X..x....', 'X...x...X..x..x.'],
        drop: ['X..x............', 'X.......X..x....', 'X..x....x.......'],
      },
    },
    {
      trackId: 'brush',
      need: 'perc:brush_hit',
      vaultId: 'audio.foley.brush_swatter',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 38,
      gainCdB: -800,
      swingPct: 0,
      pocketUs: 3000,
      sigmaUs: 2800,
      grids: {
        theme: ['........x.......', '............x...', '....x...........'],
        build: ['....x.......x...', '........x...x...', '..x.........x...'],
        drop: ['........X.......', '....x.......x...', '........x.....x.'],
      },
    },
  ],

  // Sparse liminal motifs leaving wide breathing intervals between notes.
  motifArchetypes: [
    {
      id: 'liminal_breath_pair',
      contourSteps: [0, 2, 4, 3, 1, 0],
      rhythmSlots: [0, 4, 8, 10, 12, 14],
      apexSlot: 2,
    },
    {
      id: 'celesta_echo_drop',
      contourSteps: [4, 2, 0, 3, 2, 0],
      rhythmSlots: [0, 3, 6, 8, 12, 14],
      apexSlot: 3,
    },
    {
      id: 'sunken_step_sigh',
      contourSteps: [0, 1, 3, 5, 3, 0],
      rhythmSlots: [0, 4, 6, 8, 11, 14],
      apexSlot: 3,
    },
    {
      id: 'torch_halo_turn',
      contourSteps: [0, 4, 5, 4, 2, 0],
      rhythmSlots: [0, 2, 6, 8, 12, 14],
      apexSlot: 2,
    },
    {
      id: 'drift_pendulum',
      contourSteps: [2, 0, 2, 4, 2, 0],
      rhythmSlots: [0, 4, 8, 10, 13, 14],
      apexSlot: 3,
    },
    {
      id: 'sanctuary_bell_call',
      contourSteps: [0, 3, 4, 6, 4, 0],
      rhythmSlots: [0, 3, 8, 10, 12, 14],
      apexSlot: 3,
    },
  ],

  bellPatterns: [
    {
      id: 'celesta_drop_shimmer',
      slots: [0, 8],
      degrees: [0, 4],
      velocities: [108, 82],
    },
    {
      id: 'celesta_octave_dew',
      slots: [0, 10],
      degrees: [0, 7],
      velocities: [112, 76],
    },
    {
      id: 'celesta_outro_stillness',
      slots: [0, 12],
      degrees: [0, 4],
      velocities: [84, 64],
    },
  ],

  glassPadWow: {
    voices: 5,
    detuneCents: 20,
    wowCents: 6,
    wowRateHz: 0.45,
    airShelfDb: 2,
  },

  reverseTailCue: {
    tailSamples: 86_400, // 1.8 s reverse-reverb suction riser
    decayRate: 3.6,
    preHpfHz: 200,
  },

  hushSection: {
    enabled: true,
    maxCeilingCdB: -2400,
    tailsOnly: true,
  },

  heroChain: {
    riserSamples: 86_400, // 1.8 s reverse-reverb suction riser
    vacuumFrames: 8, // 8 * 800 = 6,400 samples = 133.33 ms (inside S2 60..200 ms)
    impactLayers: [
      'audio.foley.brush_swatter',
      'music.patches.heartbeat',
      'music.props.celesta_bar',
      'audio.impacts.sub_drop_85_30',
    ],
    preDelaySamples: 1_920, // 40 ms pre-delay
    bloomSamples: 134_400, // 2.8 s long shimmer tail
    spaceId: 'audio.ir.small_stone_chamber',
    spaceEffect: 'vast_sanctuary',
    communicatesPool: [
      'reverse suction draws the breath inward',
      'stillness breaks into soft sub and celesta shimmer',
      'slow felt hammers settle into sanctuary air',
      'pulse returns beneath a bioluminescent bloom',
    ],
  },

  propResonators: {
    celestaBar: {
      instrumentId: 'music.props.celesta_bar',
      body: {
        material: 'glass',
        shape: 'bar',
        sizeMm: 190,
        dampingPermille: 160,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [1, 2.76, 5.4, 8.93],
      },
    },
  },
};

/** Canonical `S-E1` Liminal Hush v2 rhythm, pocket, heartbeat, clock tick, and velocity-cap tables (§4.2–§4.3). */
export const S_E1_RHYTHM_V2: CartridgeRhythmV2Spec = {
  cartridgeId: 'S-E1',
  bassInstrument: 'music.patches.felt_piano',
  globalVelocityCap: 94,
  maxAdjacentSectionVelDelta: 12,
  pocketUsByTrack: {
    heartbeat: 0,
    clock_tick: 0,
    brush: 14_000,
    celesta: 10_000,
    piano: -8_000,
    bass: 0,
    pad: 0,
  },
  percussionGrooves: {
    heartbeat: {
      barA: 'D.g.....D.g.....',
      barB: 'D.g.....D.g.....',
      build: 'D.g.....D.g.....',
      hush: 'D.g.....g...g...',
      dropA: 'C.g.....C.g.....',
      dropB: 'C.g.....C.g.....',
      outro: 'D.g.............',
    },
    brush: {
      barA: '................',
      barB: '........g.......',
      build: '........g.......',
      hush: '............g...',
      dropA: '................',
      dropB: '........g.......',
      outro: '................',
    },
  },
  bassGrooves: {
    themeA: 'D.......D.......',
    themeB: 'D.......D.......',
    dropA: 'C.......C.......',
    dropB: 'C.......C.......',
    hush: 'D...............',
  },
  ostinatoGroove: {
    trackId: 'clock_tick',
    instrument: 'audio.foley.pen_scratch',
    bus: 'foley',
    role: 'perc',
    mixRole: 'hats',
    gainCdB: -820,
    drumKey: 44,
    barA: 'g...g...g...g...',
    barB: 'g...g...g...g...',
    build: 'g...g...g...g...',
    hush: 'g...g...g...g...',
    dropA: 'g...g...g...g...',
    dropB: 'g...g...g...g...',
    outro: 'g...g...........',
  },
  v2ThemeDegrees: [0, 0, 5, 6],
};

/** Exact §4.2 S-E1 piano call & celesta answer 16-step templates. */
export const S_E1_CALL_ANSWER_V2 = {
  pianoCall: 'C.....D.........',
  celestaAnswer: '..........D...g.',
} as const;
