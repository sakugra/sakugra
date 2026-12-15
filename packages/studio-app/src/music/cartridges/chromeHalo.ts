/**
 * `S-A1` Chrome Halo — Pro-Studio Sonic Cartridge Specification & Authored Tables.
 *
 * Data-only typed module implementing `SonicCartridgeSpec` with authored Lydian/Dorian/Ionian
 * progressions, resonant arp & 7-voice saw unison (18 cents detune) lead specs, tape-stop cue
 * metadata, bright steel-bar modal `SonicBody`, S2 5-frame vacuum + long sine sub impact chain,
 * and `A01..A05` visual accents.
 *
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

/** 7-voice unison supersaw & resonant arp synthesis metadata for `S-A1`. */
export interface ChromeUnisonLeadSpec {
  readonly shape: 'saw';
  readonly voices: 7;
  readonly detuneCents: number;
  readonly wowCents: number;
  readonly spread: number;
  readonly cutoffHz: number;
  readonly filterEnvHz: number;
  readonly filterQ: number;
  readonly airShelfDb: number;
}

/** Resonant 16th-note arpeggio configuration for glossy pulse textures. */
export interface ResonantArpSpec {
  readonly rateDivision: '16th';
  readonly gatePermille: number;
  readonly cutoffHz: number;
  readonly filterQ: number;
  readonly envDepthHz: number;
  readonly chordDegreeOrder: readonly number[];
}

/** Deterministic tape-stop deceleration cue placed into pre-drop transitions. */
export interface TapeStopCueSpec {
  readonly preVacuumDurationSamples: number;
  readonly curvePower: number;
  readonly stopFadeFrac: number;
  readonly targetBus: 'music';
}

/** Complete authored `S-A1` Chrome Halo cartridge extending `SonicCartridgeSpec`. */
export interface ChromeHaloCartridge extends SonicCartridgeSpec {
  readonly spaceEffect: 'open_mountain_ridge';
  readonly defaultTonicPcs: readonly number[];
  readonly progressions: readonly AuthoredProgression[];
  readonly voiceTracks: readonly VoiceTrackTemplate[];
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly motifArchetypes: readonly MotifArchetype[];
  readonly bellPatterns: readonly BellAccentPattern[];
  readonly unisonLead: ChromeUnisonLeadSpec;
  readonly resonantArp: ResonantArpSpec;
  readonly tapeStopCue: TapeStopCueSpec;
  readonly heroChain: HeroChainSpec & { readonly spaceEffect: 'open_mountain_ridge' };
  readonly propResonators: {
    readonly steelBar: {
      readonly instrumentId: string;
      readonly body: SonicBody;
    };
  };
}

/** Canonical `S-A1` Chrome Halo sonic cartridge (pairs with A01..A05). */
export const S_A1_CHROME_HALO: ChromeHaloCartridge = {
  id: 'S-A1',
  title: 'Chrome Halo',
  group: 'A',
  tier: 'pro_studio',
  pairs: ['A01', 'A02', 'A03', 'A04', 'A05'],
  tempo: {
    minBpm: 120,
    maxBpm: 150,
    picksBpm: [120, 144, 150],
  },
  modes: ['lydian', 'dorian', 'ionian'],
  mixProfile: 'gloss-pulse',
  // Only `audio.ir.small_stone_chamber` exists in `vault/index.json`; DSP routing uses `spaceEffect`.
  spaceId: 'audio.ir.small_stone_chamber',
  spaceEffect: 'open_mountain_ridge',
  defaultHeroVaultIds: ['music.patches.glass_bell', 'audio.impacts.sub_drop_85_30'],
  accents: {
    A01: { heroMaterial: 'chrome_steel_bar', tempoPickBpm: 144, spaceId: 'audio.ir.small_stone_chamber' },
    A02: { heroMaterial: 'anodized_glass_bell', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
    A03: { heroMaterial: 'gloss_halftone_bar', tempoPickBpm: 150, spaceId: 'audio.ir.small_stone_chamber' },
    A04: { heroMaterial: 'liquid_crystal_bell', tempoPickBpm: 144, spaceId: 'audio.ir.small_stone_chamber' },
    A05: { heroMaterial: 'prism_steel_bar', tempoPickBpm: 120, spaceId: 'audio.ir.small_stone_chamber' },
  },

  // F, C, G, D, A — bright raised-fourth & glossy open fifth tonal centers
  defaultTonicPcs: [5, 0, 7, 2, 9],

  progressions: [
    // Lydian progressions (bright #4 lift)
    {
      id: 'lyd_chrome_01',
      mode: 'lydian',
      steps: [
        { degree: 0, quality: 'maj7' },
        { degree: 1, quality: '7' },
        { degree: 6, quality: 'm7' },
        { degree: 4, quality: 'maj7' },
      ],
      preDropCadence: { degree: 1, quality: '7', cadenceMode: 'lydian' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
    {
      id: 'lyd_ridge_02',
      mode: 'lydian',
      steps: [
        { degree: 0, quality: 'maj9' },
        { degree: 4, quality: 'sus2' },
        { degree: 1, quality: 'maj7' },
        { degree: 5, quality: 'm7' },
      ],
      preDropCadence: { degree: 4, quality: '7' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
    // Dorian progressions (sleek kinetic drive)
    {
      id: 'dor_halo_01',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm7' },
        { degree: 3, quality: '7' },
        { degree: 5, quality: 'maj7' },
        { degree: 6, quality: 'maj7' },
      ],
      preDropCadence: { degree: 4, quality: '7' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    {
      id: 'dor_prism_02',
      mode: 'dorian',
      steps: [
        { degree: 0, quality: 'm9' },
        { degree: 2, quality: 'maj7' },
        { degree: 3, quality: '7' },
        { degree: 1, quality: 'm7' },
      ],
      preDropCadence: { degree: 6, quality: 'maj7' },
      dropResolution: { degree: 0, quality: 'm9' },
    },
    // Ionian progressions (glossy pop-kinetic uplift)
    {
      id: 'ion_glint_01',
      mode: 'ionian',
      steps: [
        { degree: 0, quality: 'maj7' },
        { degree: 4, quality: 'sus2' },
        { degree: 5, quality: 'm7' },
        { degree: 3, quality: 'maj7' },
      ],
      preDropCadence: { degree: 4, quality: '7' },
      dropResolution: { degree: 0, quality: 'maj9' },
    },
    {
      id: 'ion_vector_02',
      mode: 'ionian',
      steps: [
        { degree: 3, quality: 'maj7' },
        { degree: 4, quality: '7' },
        { degree: 2, quality: 'm7' },
        { degree: 5, quality: 'm9' },
      ],
      preDropCadence: { degree: 4, quality: '7' },
      dropResolution: { degree: 0, quality: 'maj7' },
    },
  ],

  voiceTracks: [
    {
      id: 'lead',
      role: 'hero',
      mixRole: 'lead',
      instrument: 'music.patches.glass_bell',
      bus: 'music',
      gainCdB: -150,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 900,
    },
    {
      id: 'steel',
      role: 'support',
      mixRole: 'support',
      instrument: 'music.props.steel_bar',
      bus: 'music',
      gainCdB: -250,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 700,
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
      sigmaUs: 800,
    },
    {
      id: 'bass',
      role: 'support',
      mixRole: 'bass',
      instrument: 'music.patches.felt_piano',
      bus: 'bass',
      gainCdB: -250,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 800,
      ostinato: true,
    },
  ],

  // Atelier Kit percussion: driving gloss-pulse 4-on-floor & crisp syncopated hats
  percussionKit: [
    {
      trackId: 'thump',
      need: 'perc:low_drum',
      vaultId: 'audio.foley.landing_thump',
      mixRole: 'kick',
      bus: 'drums',
      drumKey: 36,
      gainCdB: -50,
      swingPct: 0,
      pocketUs: 0,
      sigmaUs: 800,
      grids: {
        theme: ['X...X...X...X...', 'X..x....X..x....', 'X...X...X..x..x.'],
        build: ['X...X...X.x.X.x.', 'X.x.X.x.X.x.X.xx', 'X...X.x.X...X.x.'],
        drop: ['X...X...X...X...', 'X...X..xX...X.x.', 'X..xX...X..xX...'],
      },
    },
    {
      trackId: 'brush',
      need: 'perc:brush_hit',
      vaultId: 'audio.foley.brush_swatter',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 38,
      gainCdB: -350,
      swingPct: 0,
      pocketUs: 1000,
      sigmaUs: 1200,
      grids: {
        theme: ['....X.......X...', '....X.....x.X...', '....X.......X..x'],
        build: ['....X...x...X.x.', '..x.X...x.x.X.xx', '....X..x....X.x.'],
        drop: ['....X.......X...', '....X..x....X..x', '....X.....x.X...'],
      },
    },
    {
      trackId: 'paper',
      need: 'perc:paper_air',
      vaultId: 'audio.foley.paper_crumple',
      mixRole: 'hats',
      bus: 'drums',
      drumKey: 42,
      gainCdB: -550,
      swingPct: 0,
      pocketUs: 800,
      sigmaUs: 1100,
      grids: {
        theme: ['..x...x...x...x.', 'x.x.x.x.x.x.x.x.', '..x.x...x.x...x.'],
        build: ['x.x.x.x.x.x.x.x.', 'xx.xxx.xxx.xxx.x', 'x..xx..xx..xx..x'],
        drop: ['..x...x...x..xx.', 'x.x.x.x.x.x.x.x.', '..x.x.x...x.x.x.'],
      },
    },
    {
      trackId: 'scrape',
      need: 'perc:pen_scrape',
      vaultId: 'audio.foley.pen_scratch',
      mixRole: 'hats',
      bus: 'foley',
      drumKey: 44,
      gainCdB: -650,
      swingPct: 0,
      pocketUs: -600,
      sigmaUs: 1400,
      grids: {
        theme: ['......x.......x.', '........x.....x.', '..x.......x.....'],
        build: ['x...x.x...x.x.x.', '..x.x...x.x.x.xx', 'x.....x.x...x.x.'],
        drop: ['...x......x.....', '......x.....x..x', '..x.......x...x.'],
      },
    },
  ],

  motifArchetypes: [
    {
      id: 'chrome_arp_cascade',
      contourSteps: [0, 2, 4, 6, 7, 4, 2, 0],
      rhythmSlots: [0, 1, 2, 4, 6, 8, 10, 14],
      apexSlot: 4,
    },
    {
      id: 'halo_unison_hook',
      contourSteps: [0, 4, 3, 5, 7, 6, 4, 2],
      rhythmSlots: [0, 2, 4, 5, 8, 10, 12, 14],
      apexSlot: 4,
    },
    {
      id: 'lydian_glint_lift',
      contourSteps: [0, 1, 3, 4, 6, 7, 5, 4],
      rhythmSlots: [0, 2, 3, 6, 8, 9, 12, 14],
      apexSlot: 5,
    },
    {
      id: 'mirror_arp_pulse',
      contourSteps: [4, 2, 4, 7, 5, 3, 2, 0],
      rhythmSlots: [0, 2, 4, 6, 8, 10, 11, 14],
      apexSlot: 3,
    },
    {
      id: 'ridge_crest_line',
      contourSteps: [0, 2, 4, 7, 6, 4, 3, 0],
      rhythmSlots: [0, 3, 4, 7, 8, 10, 12, 14],
      apexSlot: 3,
    },
    {
      id: 'kinetic_step_glide',
      contourSteps: [0, 1, 2, 4, 6, 4, 2, 0],
      rhythmSlots: [0, 2, 4, 6, 8, 10, 13, 14],
      apexSlot: 4,
    },
  ],

  bellPatterns: [
    {
      id: 'steel_shing_drop',
      slots: [0, 4, 8],
      degrees: [0, 4, 7],
      velocities: [124, 92, 108],
    },
    {
      id: 'chrome_octave_spark',
      slots: [0, 6, 12],
      degrees: [0, 7, 4],
      velocities: [122, 98, 86],
    },
    {
      id: 'halo_cadence_ping',
      slots: [0, 8],
      degrees: [0, 4],
      velocities: [96, 78],
    },
  ],

  unisonLead: {
    shape: 'saw',
    voices: 7,
    detuneCents: 18,
    wowCents: 3,
    spread: 0.9,
    cutoffHz: 2400,
    filterEnvHz: 4200,
    filterQ: 1.6,
    airShelfDb: 3,
  },

  resonantArp: {
    rateDivision: '16th',
    gatePermille: 620,
    cutoffHz: 1850,
    filterQ: 2.8,
    envDepthHz: 3600,
    chordDegreeOrder: [0, 2, 3, 1, 0, 3, 2, 4],
  },

  tapeStopCue: {
    preVacuumDurationSamples: 14_400,
    curvePower: 2.2,
    stopFadeFrac: 0.08,
    targetBus: 'music',
  },

  heroChain: {
    riserSamples: 48_000, // 1.0 s at 48 kHz
    vacuumFrames: 5, // 5 * 800 = 4,000 samples = 83.33 ms (inside S2 60..200 ms)
    impactLayers: [
      'audio.foley.pen_scratch',
      'audio.foley.paper_crumple',
      'music.props.steel_bar',
      'audio.impacts.sub_drop_85_30', // long sine sub
    ],
    preDelaySamples: 2_160, // 45 ms pre-delay
    bloomSamples: 64_800, // 1.35 s bright open-air tail
    spaceId: 'audio.ir.small_stone_chamber',
    spaceEffect: 'open_mountain_ridge',
    communicatesPool: [
      'chrome halo shatters the held tape',
      'bright steel shing cuts across the ridge',
      'seven-voice shimmer locks into open air',
      'long sine sub grounds the chrome flash',
    ],
  },

  propResonators: {
    steelBar: {
      instrumentId: 'music.props.steel_bar',
      body: {
        material: 'iron',
        shape: 'bar',
        sizeMm: 260,
        dampingPermille: 140,
        exciterVaultId: 'audio.foley.pen_scratch',
        modeRatios: [1, 2.76, 5.4, 8.93],
      },
    },
  },
};

/** Canonical `S-A1` Chrome Halo v2 rhythm, pocket, off-kick bass, and 3+3+2 arp tables (§4.2–§4.3). */
export const S_A1_RHYTHM_V2: CartridgeRhythmV2Spec = {
  cartridgeId: 'S-A1',
  bassInstrument: 'music.patches.warm_bass',
  leadInstrument: 'music.patches.unison_pulse',
  pocketUsByTrack: {
    thump: 0,
    paper: 0,
    arp: 0,
    brush: 6_000,
    bass: 2_000,
    scrape: 0,
    lead: 0,
    steel: 0,
    pad: 0,
  },
  percussionGrooves: {
    thump: {
      barA: 'A...B...A...B...',
      barB: 'A...B...A...B.C.',
      intro: 'B.......C.......',
      build: 'A...B...A.C.B.C.',
      hush: 'D...D...D.C.CC..',
      dropA: 'A...B...A...B...',
      dropB: 'A...B...A...B.C.',
      outro: 'B...............',
    },
    brush: {
      barA: '....A.......A...',
      barB: '....A.......A.gC',
      intro: '................',
      build: '....A.......A.BC',
      hush: '........g..g.C..',
      dropA: '....A.......A...',
      dropB: '....A.......A.gC',
      outro: '................',
    },
    paper: {
      barA: 'DgBgDgBgDgBgDgBg',
      barB: 'DgBgDgBgDgBgCCBB',
      intro: 'D.g.D.g.D.g.D.g.',
      build: 'DgBgDgBgCgBgCCBB',
      hush: 'D.g.D.g.D.g.C.C.',
      dropA: 'DgBgDgBgDgBgDgBg',
      dropB: 'DgBgDgBgDgBgCCBB',
      outro: 'D.g.............',
    },
    scrape: {
      barA: '......g.......g.',
      barB: '......g.....g.C.',
      intro: '................',
      build: '....g...g...g.C.',
      hush: '................',
      dropA: '......g.......g.',
      dropB: '......g.....g.C.',
      outro: '................',
    },
  },
  bassGrooves: {
    themeA: '..B...B...B...B.',
    themeB: '..B...B...B..CB.',
    dropA: '.CBC.CBC.CBC.CBC',
    dropB: '.CBC.CBC.CBC.CBA',
    hush: 'D...............',
  },
  ostinatoGroove: {
    trackId: 'arp',
    instrument: 'music.patches.unison_pulse',
    bus: 'music',
    role: 'bed',
    mixRole: 'support',
    gainCdB: -460,
    barA: 'C.DC.DC.C.DC.DC.',
    barB: 'C.DC.DC.C.DCDCDC',
    intro: 'D..D..D.D..D..D.',
    build: 'C.DC.DC.C.DCDCDC',
    hush: 'D..D..D.D.D.C...',
    dropA: 'B.CB.CB.B.CB.CB.',
    dropB: 'B.CB.CB.B.CBCBCB',
    outro: 'D..D............',
  },
  v2ThemeDegrees: [0, 0, 3, 4],
};
