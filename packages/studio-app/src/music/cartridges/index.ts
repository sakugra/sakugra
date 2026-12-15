/**
 * Unified registry for the Sakugra sonic cartridges (`S-A1..S-F1` and `S-rave`) and all 33 Visual Pairings (`A01..F33`).
 *
 * Normalizes `S-A1` Chrome Halo, `S-B1` Burin & Felt, `S-C1` Phosphor Break,
 * `S-D1` Noir Widescreen, `S-E1` Liminal Hush, and `S-F1` Gilded Grid into a single
 * `UnifiedAuthoredSonicCartridge` interface consumed by `composeScore` and the sound rig.
 */
import {
  LEGACY_STYLE_CARTRIDGE_ID_ALIASES,
  STYLE_CARTRIDGES,
  type EffectSpec,
  type ModeName,
  type SonicBody,
  type SonicCartridgeSpec,
} from '@sakugra/contracts';
import { S_RAVE_HYPERPOP } from './raveHyperpop.ts';
import type { BraamUnisonPatch } from '../../../../sfx-foley/src/music/engine/inst/braamUnison.ts';
import type { DrumSynthPatch } from '../../../../sfx-foley/src/music/engine/inst/drumSynth.ts';
import type { SubtractivePatch } from '../../../../sfx-foley/src/music/engine/inst/subtractive.ts';
import {
  S_B1_BURIN_FELT,
  type AuthoredProgression,
  type AuthoredSonicCartridge,
  type BellAccentPattern,
  type HeroChainSpec,
  type MotifArchetype,
  type PercussionLaneSpec,
  type ProgressionStep,
  type VoiceTrackTemplate,
} from './burinFelt.ts';
import {
  S_A1_CHROME_HALO,
  type ChromeHaloCartridge,
  type ChromeUnisonLeadSpec,
  type ResonantArpSpec,
  type TapeStopCueSpec,
} from './chromeHalo.ts';
import {
  GILDED_GRID_FDN_SPEC,
  GILDED_MONO_LINE_PATCH,
  GILDED_POLYRHYTHM_GRIDS,
  GILDED_VISUAL_ACCENT_MODES,
  S_F1_GILDED_GRID,
  type GildedGridCartridge,
} from './gildedGrid.ts';
import {
  S_E1_LIMINAL_HUSH,
  type GlassPadWowSpec,
  type HushSectionSpec,
  type LiminalHushCartridge,
  type ReverseTailCueSpec,
} from './liminalHush.ts';
import {
  NOIR_WIDESCREEN_BRAAM_PATCH,
  NOIR_WIDESCREEN_FDN_SPEC,
  S_D1_NOIR_WIDESCREEN,
  type NoirWidescreenCartridge,
} from './noirWidescreen.ts';
import {
  S_C1_PHOSPHOR_BREAK,
  asAuthoredSonicCartridge,
  type PhosphorBreakCartridge,
  type StutterRiserSpec,
} from './phosphorBreak.ts';

export type SonicSpaceEffectName =
  | 'small_stone_chamber'
  | 'open_mountain_ridge'
  | 'vast_sanctuary'
  | 'tight_chronograph_booth'
  | 'blasted_rock_tunnel';

export interface PropResonatorEntry {
  readonly instrumentId: string;
  readonly propVaultId?: string;
  readonly body: SonicBody;
}

/**
 * Unified authored sonic cartridge view extending `AuthoredSonicCartridge` with
 * normalized track-ID routing, DSP/FX specs, prop resonators, and composer options.
 */
export interface UnifiedAuthoredSonicCartridge extends AuthoredSonicCartridge {
  readonly leadTrackId: string;
  readonly supportTrackId: string | null;
  readonly padTrackId: string | null;
  readonly bassTrackId: string | null;
  readonly spaceEffect: SonicSpaceEffectName;
  readonly roomToneBedAllowed: boolean;
  readonly heroPropInstrumentId: string;
  readonly heroPropBody: SonicBody;
  readonly allPropResonators: readonly PropResonatorEntry[];
  readonly modulePath: string;
  readonly useBreakProgrammer?: boolean;
  readonly useEighthNoteVacuum?: boolean;
  readonly usePolymeterDrums?: boolean;
  readonly visualAccentModes?: Readonly<Record<string, ModeName>>;
  readonly fdnEffect?: EffectSpec;
  readonly musicBusEffects?: readonly EffectSpec[];
  readonly tapeStopCue?: TapeStopCueSpec;
  readonly reverseTailCue?: ReverseTailCueSpec;
  readonly stutterRiser?: StutterRiserSpec;
  readonly growlBassPatch?: SubtractivePatch;
  readonly monoLinePatch?: SubtractivePatch;
  readonly braamPatch?: BraamUnisonPatch;
  readonly drumSynthPatches?: {
    readonly kick: DrumSynthPatch;
    readonly snare: DrumSynthPatch;
  };
  readonly unisonLead?: ChromeUnisonLeadSpec;
  readonly resonantArp?: ResonantArpSpec;
  readonly glassPadWow?: GlassPadWowSpec;
  readonly hushSection?: HushSectionSpec;
}

function makeFallbackPropResonators(
  primary: PropResonatorEntry,
  secondary?: PropResonatorEntry,
): AuthoredSonicCartridge['propResonators'] {
  return {
    armillaryRing: {
      instrumentId: primary.instrumentId,
      propVaultId: primary.propVaultId ?? 'visual.props.armillary_sphere',
      body: primary.body,
    },
    copperPlate: {
      instrumentId: (secondary ?? primary).instrumentId,
      body: (secondary ?? primary).body,
    },
  };
}

const UNIFIED_S_A1: UnifiedAuthoredSonicCartridge = {
  ...S_A1_CHROME_HALO,
  propResonators: makeFallbackPropResonators(S_A1_CHROME_HALO.propResonators.steelBar),
  leadTrackId: 'lead',
  supportTrackId: 'steel',
  padTrackId: 'pad',
  bassTrackId: 'bass',
  spaceEffect: 'open_mountain_ridge',
  roomToneBedAllowed: true,
  heroPropInstrumentId: S_A1_CHROME_HALO.propResonators.steelBar.instrumentId,
  heroPropBody: S_A1_CHROME_HALO.propResonators.steelBar.body,
  allPropResonators: [S_A1_CHROME_HALO.propResonators.steelBar],
  modulePath: 'packages/studio-app/src/music/cartridges/chromeHalo.ts',
  tapeStopCue: S_A1_CHROME_HALO.tapeStopCue,
  unisonLead: S_A1_CHROME_HALO.unisonLead,
  resonantArp: S_A1_CHROME_HALO.resonantArp,
};

const UNIFIED_S_B1: UnifiedAuthoredSonicCartridge = {
  ...S_B1_BURIN_FELT,
  leadTrackId: 'piano',
  supportTrackId: 'ring',
  padTrackId: 'pad',
  bassTrackId: 'bass',
  spaceEffect: 'small_stone_chamber',
  roomToneBedAllowed: true,
  heroPropInstrumentId: S_B1_BURIN_FELT.propResonators.armillaryRing.instrumentId,
  heroPropBody: S_B1_BURIN_FELT.propResonators.armillaryRing.body,
  allPropResonators: [
    S_B1_BURIN_FELT.propResonators.armillaryRing,
    S_B1_BURIN_FELT.propResonators.copperPlate,
  ],
  modulePath: 'packages/studio-app/src/music/cartridges/burinFelt.ts',
};

const UNIFIED_S_C1: UnifiedAuthoredSonicCartridge = {
  ...asAuthoredSonicCartridge(S_C1_PHOSPHOR_BREAK),
  leadTrackId: 'chimes',
  supportTrackId: null,
  padTrackId: 'pad',
  bassTrackId: 'bass',
  spaceEffect: 'small_stone_chamber',
  roomToneBedAllowed: true,
  heroPropInstrumentId: S_C1_PHOSPHOR_BREAK.propResonators.metallicBar.instrumentId,
  heroPropBody: S_C1_PHOSPHOR_BREAK.propResonators.metallicBar.body,
  allPropResonators: [S_C1_PHOSPHOR_BREAK.propResonators.metallicBar],
  modulePath: 'packages/studio-app/src/music/cartridges/phosphorBreak.ts',
  useBreakProgrammer: true,
  useEighthNoteVacuum: true,
  musicBusEffects: S_C1_PHOSPHOR_BREAK.busEffects.music,
  stutterRiser: S_C1_PHOSPHOR_BREAK.stutterRiser,
  growlBassPatch: S_C1_PHOSPHOR_BREAK.growlBassPatch,
  drumSynthPatches: S_C1_PHOSPHOR_BREAK.drumSynthPatches,
};

const UNIFIED_S_D1: UnifiedAuthoredSonicCartridge = {
  ...S_D1_NOIR_WIDESCREEN,
  propResonators: makeFallbackPropResonators(
    S_D1_NOIR_WIDESCREEN.propResonators.steelRing,
    S_D1_NOIR_WIDESCREEN.propResonators.membraneEnsemble,
  ),
  leadTrackId: 'braam',
  supportTrackId: 'ring',
  padTrackId: 'pad',
  bassTrackId: 'bass',
  spaceEffect: 'vast_sanctuary',
  roomToneBedAllowed: true,
  heroPropInstrumentId: S_D1_NOIR_WIDESCREEN.propResonators.steelRing.instrumentId,
  heroPropBody: S_D1_NOIR_WIDESCREEN.propResonators.steelRing.body,
  allPropResonators: [
    S_D1_NOIR_WIDESCREEN.propResonators.steelRing,
    S_D1_NOIR_WIDESCREEN.propResonators.membraneEnsemble,
  ],
  modulePath: 'packages/studio-app/src/music/cartridges/noirWidescreen.ts',
  fdnEffect: NOIR_WIDESCREEN_FDN_SPEC,
  braamPatch: NOIR_WIDESCREEN_BRAAM_PATCH,
};

const UNIFIED_S_E1: UnifiedAuthoredSonicCartridge = {
  ...S_E1_LIMINAL_HUSH,
  propResonators: makeFallbackPropResonators(S_E1_LIMINAL_HUSH.propResonators.celestaBar),
  leadTrackId: 'piano',
  supportTrackId: 'celesta',
  padTrackId: 'pad',
  bassTrackId: 'bass',
  spaceEffect: 'vast_sanctuary',
  roomToneBedAllowed: false,
  heroPropInstrumentId: S_E1_LIMINAL_HUSH.propResonators.celestaBar.instrumentId,
  heroPropBody: S_E1_LIMINAL_HUSH.propResonators.celestaBar.body,
  allPropResonators: [S_E1_LIMINAL_HUSH.propResonators.celestaBar],
  modulePath: 'packages/studio-app/src/music/cartridges/liminalHush.ts',
  reverseTailCue: S_E1_LIMINAL_HUSH.reverseTailCue,
  glassPadWow: S_E1_LIMINAL_HUSH.glassPadWow,
  hushSection: S_E1_LIMINAL_HUSH.hushSection,
};

const UNIFIED_S_F1: UnifiedAuthoredSonicCartridge = {
  ...S_F1_GILDED_GRID,
  propResonators: makeFallbackPropResonators(S_F1_GILDED_GRID.propResonators.brassPlate),
  leadTrackId: 'lead',
  supportTrackId: 'brass_plate',
  padTrackId: 'pad',
  bassTrackId: 'bass',
  spaceEffect: 'small_stone_chamber',
  roomToneBedAllowed: true,
  heroPropInstrumentId: S_F1_GILDED_GRID.propResonators.brassPlate.instrumentId,
  heroPropBody: S_F1_GILDED_GRID.propResonators.brassPlate.body,
  allPropResonators: [S_F1_GILDED_GRID.propResonators.brassPlate],
  modulePath: 'packages/studio-app/src/music/cartridges/gildedGrid.ts',
  usePolymeterDrums: true,
  visualAccentModes: GILDED_VISUAL_ACCENT_MODES,
  fdnEffect: GILDED_GRID_FDN_SPEC,
  monoLinePatch: GILDED_MONO_LINE_PATCH,
};

/** Canonical ordered list of Sakugra sonic cartridges. */
export const ALL_SONIC_CARTRIDGES: readonly UnifiedAuthoredSonicCartridge[] = [
  UNIFIED_S_A1,
  UNIFIED_S_B1,
  UNIFIED_S_C1,
  UNIFIED_S_D1,
  UNIFIED_S_E1,
  UNIFIED_S_F1,
  S_RAVE_HYPERPOP,
] as const;

/** Canonical lookup map from sonic cartridge ID to unified authored cartridge. */
export const SONIC_CARTRIDGE_BY_ID: Readonly<Record<string, UnifiedAuthoredSonicCartridge>> = {
  'S-A1': UNIFIED_S_A1,
  'S-B1': UNIFIED_S_B1,
  'S-C1': UNIFIED_S_C1,
  'S-D1': UNIFIED_S_D1,
  'S-E1': UNIFIED_S_E1,
  'S-F1': UNIFIED_S_F1,
  'S-rave': S_RAVE_HYPERPOP,
};

/** Explicit mapping of all 33 visual cartridges (`A01..F33`) to their paired sonic cartridge (`S-A1..S-F1`). */
export const VISUAL_TO_SONIC_CARTRIDGE: Readonly<Record<string, string>> = (() => {
  const map: Record<string, string> = {};
  for (const cart of ALL_SONIC_CARTRIDGES) {
    for (const code of cart.pairs) {
      map[code] = cart.id;
    }
  }
  return map;
})();

const VISUAL_ID_TO_CODE: Readonly<Record<string, string>> = (() => {
  const map: Record<string, string> = {};
  for (const sc of STYLE_CARTRIDGES) {
    const code = sc.shortCode.slice(0, 3).toUpperCase();
    map[sc.id.toLowerCase()] = code;
    map[code.toLowerCase()] = code;
  }
  for (const [legacy, canonical] of Object.entries(LEGACY_STYLE_CARTRIDGE_ID_ALIASES)) {
    const target = map[canonical.toLowerCase()];
    if (target) {
      map[legacy.toLowerCase()] = target;
    }
  }
  return map;
})();

/** Normalize a visual cartridge reference (short code `B07`, prefix `B07 // ...`, or full ID) to `A01..F33`. */
export function normalizeVisualCartridgeCode(visualId: string): string | null {
  const trimmed = visualId.trim();
  if (trimmed.length === 0) return null;
  const upper3 = trimmed.slice(0, 3).toUpperCase();
  if (upper3 in VISUAL_TO_SONIC_CARTRIDGE && (trimmed.length === 3 || /^([A-F]\d\d)\b/.test(trimmed.toUpperCase()))) {
    return upper3;
  }
  const byId = VISUAL_ID_TO_CODE[trimmed.toLowerCase()];
  if (byId && byId in VISUAL_TO_SONIC_CARTRIDGE) {
    return byId;
  }
  return null;
}

/** Resolve any of the 33 visual cartridges (`A01..F33` or full cartridge ID) to its paired sonic cartridge ID (`S-A1..S-F1`). */
export function resolveSonicCartridgeForVisual(visualId: string): string {
  const code = normalizeVisualCartridgeCode(visualId);
  if (code && code in VISUAL_TO_SONIC_CARTRIDGE) {
    return VISUAL_TO_SONIC_CARTRIDGE[code];
  }
  throw new Error(
    `Unknown visual cartridge "${visualId}". Expected one of A01..F33 or a canonical StyleCartridgeSpec id.`,
  );
}

/** Look up a unified authored sonic cartridge (`S-A1..S-F1`, defaulting to `'S-B1'`). */
export function getAuthoredCartridge(id = 'S-B1'): UnifiedAuthoredSonicCartridge {
  const found = SONIC_CARTRIDGE_BY_ID[id];
  if (!found) {
    throw new Error(
      `Unknown sonic cartridge "${id}". Available: ${ALL_SONIC_CARTRIDGES.map((c) => c.id).join(', ')}`,
    );
  }
  return found;
}

/** Project a `UnifiedAuthoredSonicCartridge` to the lean `SonicCartridgeSpec` contract view. */
export function getSonicCartridgeSpec(id = 'S-B1'): SonicCartridgeSpec {
  const c = getAuthoredCartridge(id);
  return {
    id: c.id,
    title: c.title,
    group: c.group,
    tier: c.tier,
    pairs: c.pairs,
    tempo: c.tempo,
    modes: c.modes,
    mixProfile: c.mixProfile,
    spaceId: c.spaceId,
    defaultHeroVaultIds: c.defaultHeroVaultIds,
    ...(c.accents ? { accents: c.accents } : {}),
  };
}

/**
 * List canonical `SonicCartridgeSpec` entries.
 * When `visualCartridgeId` is provided, returns the paired sonic cartridge spec for that visual cartridge.
 */
export function listSonicCartridges(visualCartridgeId?: string): readonly SonicCartridgeSpec[] {
  if (visualCartridgeId !== undefined && visualCartridgeId.trim().length > 0) {
    const sonicId = resolveSonicCartridgeForVisual(visualCartridgeId);
    return [getSonicCartridgeSpec(sonicId)];
  }
  return ALL_SONIC_CARTRIDGES.map((c) => getSonicCartridgeSpec(c.id));
}

export {
  S_A1_CHROME_HALO,
  S_B1_BURIN_FELT,
  S_C1_PHOSPHOR_BREAK,
  S_D1_NOIR_WIDESCREEN,
  S_E1_LIMINAL_HUSH,
  S_F1_GILDED_GRID,
  S_RAVE_HYPERPOP,
  NOIR_WIDESCREEN_BRAAM_PATCH,
  NOIR_WIDESCREEN_FDN_SPEC,
  GILDED_MONO_LINE_PATCH,
  GILDED_GRID_FDN_SPEC,
  GILDED_POLYRHYTHM_GRIDS,
  GILDED_VISUAL_ACCENT_MODES,
  asAuthoredSonicCartridge,
};

export type {
  AuthoredProgression,
  AuthoredSonicCartridge,
  BellAccentPattern,
  ChromeHaloCartridge,
  ChromeUnisonLeadSpec,
  GildedGridCartridge,
  GlassPadWowSpec,
  HeroChainSpec,
  HushSectionSpec,
  LiminalHushCartridge,
  MotifArchetype,
  NoirWidescreenCartridge,
  PercussionLaneSpec,
  PhosphorBreakCartridge,
  ProgressionStep,
  ResonantArpSpec,
  ReverseTailCueSpec,
  StutterRiserSpec,
  TapeStopCueSpec,
  VoiceTrackTemplate,
};
