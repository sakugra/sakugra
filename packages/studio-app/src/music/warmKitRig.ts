/**
 * Warm v2 Percussion & Damped Modal Rig (`warmKitRig.ts`).
 *
 * Wires `atelierKitV2Instrument` across all percussion, foley, heartbeat, and clock-tick lanes,
 * and configures frequency-damped (`freqDampingHz <= 2400 Hz`), mallet-rolled-off, doublet-beating
 * `exciterModalInstrument` patches for all 6 Sakugra sonic cartridges (`S-A1..S-F1`) per §3.3 & §3.6.
 */
import type { Instrument, ModeName } from '@sakugra/contracts';
import {
  atelierKitV2Instrument,
  type AtelierKitV2Patch,
} from '../../../sfx-foley/src/music/engine/inst/atelierKitV2.ts';
import {
  exciterModalInstrument,
  type ExciterModalPatch,
} from '../../../sfx-foley/src/music/engine/inst/exciterModal.ts';
import type { LoadedVaultAudioAssets } from './wavReader.ts';

export type VaultBufferBank = Readonly<Record<string, Float64Array | Float32Array>>;

const LN1000 = 6.907755278982137;

function extractExciterBank(vaultBuffers: LoadedVaultAudioAssets | VaultBufferBank): VaultBufferBank {
  if (
    typeof (vaultBuffers as LoadedVaultAudioAssets).repoRoot === 'string' &&
    typeof (vaultBuffers as LoadedVaultAudioAssets).exciterBank === 'object' &&
    (vaultBuffers as LoadedVaultAudioAssets).exciterBank !== null
  ) {
    return (vaultBuffers as LoadedVaultAudioAssets).exciterBank;
  }
  return vaultBuffers as VaultBufferBank;
}

function getExciter(bank: VaultBufferBank, id: string, shortId: string): Float64Array | Float32Array | undefined {
  return bank[id] ?? bank[shortId];
}

/**
 * Register `atelierKitV2` percussion/foley/heartbeat voices and frequency-damped `exciterModal`
 * prop resonators for all 6 packs (`S-A1..S-F1`) on the supplied registries.
 */
export function registerWarmPercAndModalVoices(
  instruments: Map<string, Instrument<unknown>>,
  patches: Map<string, unknown>,
  vaultBuffers: LoadedVaultAudioAssets | VaultBufferBank,
  cartridgeId: string,
  keyMode: ModeName | string = 'dorian',
): void {
  const bank = extractExciterBank(vaultBuffers);
  const penScratch = getExciter(bank, 'audio.foley.pen_scratch', 'pen_scratch');
  const brushSwatter = getExciter(bank, 'audio.foley.brush_swatter', 'brush_swatter');
  const paperCrumple = getExciter(bank, 'audio.foley.paper_crumple', 'paper_crumple');
  const landingThump = getExciter(bank, 'audio.foley.landing_thump', 'landing_thump');

  const isMajorTierce = keyMode === 'lydian' || keyMode === 'ionian';
  const tierceRatio = isMajorTierce ? 1.25 : 1.2;

  // 1. Wire `atelierKitV2` for all percussion, foley, heartbeat, clock tick, and v2 drum_synth lanes
  const percKeys = [
    'atelier_kit_v2',
    'drum_synth',
    'music.patches.heartbeat',
    'heartbeat',
    'p1_heartbeat',
    'audio.foley.landing_thump',
    'audio.foley.brush_swatter',
    'audio.foley.paper_crumple',
    'audio.foley.pen_scratch',
    'perc:low_drum',
    'perc:brush_hit',
    'perc:paper_air',
    'perc:pen_scrape',
    'perc:clock_tick',
    'clock_tick',
  ] as const;
  for (const key of percKeys) {
    instruments.set(key, atelierKitV2Instrument as Instrument<unknown>);
  }

  // 2. Wire `exciterModalInstrument` for all scene-struck prop resonators
  const modalKeys = [
    'exciter_modal',
    'music.props.steel_bar',
    'music.props.armillary_ring',
    'music.props.copper_plate',
    'music.props.metallic_bar',
    'music.props.steel_ring',
    'music.props.membrane_ensemble',
    'music.props.celesta_bar',
    'music.props.brass_plate',
  ] as const;
  for (const key of modalKeys) {
    instruments.set(key, exciterModalInstrument as Instrument<unknown>);
  }

  // 3. Configure warm, punchy, musical percussion & subtle foley patches (shelves strictly <= +4 dB)
  const heartbeatPatch: AtelierKitV2Patch = {
    drumKind: 'heartbeat',
    gain: cartridgeId === 'S-E1' ? 0.88 : 0.75,
    pan: 0,
    decaySec: 0.65,
  };
  const kickPatch: AtelierKitV2Patch = {
    drumKind: cartridgeId === 'S-D1' ? 'membrane' : 'kick',
    gain:
      cartridgeId === 'S-C1'
        ? 0.80
        : cartridgeId === 'S-A1'
          ? 0.58
          : cartridgeId === 'S-F1'
            ? 0.82
            : cartridgeId === 'S-D1'
              ? 0.36
              : 0.76,
    pan: 0,
    subHz: cartridgeId === 'S-C1' ? 50 : cartridgeId === 'S-F1' ? 52 : 48,
    toneHz: 52,
    decaySec: cartridgeId === 'S-D1' ? 0.46 : cartridgeId === 'S-F1' ? 0.26 : 0.30,
    exciter: landingThump,
    exciterBank: bank,
  };
  const membranePatch: AtelierKitV2Patch = {
    drumKind: 'membrane',
    gain: 0.36,
    pan: 0,
    toneHz: 52,
    decaySec: 0.46,
    exciter: landingThump,
    exciterBank: bank,
  };
  const snarePatch: AtelierKitV2Patch = {
    drumKind: 'snare',
    gain: cartridgeId === 'S-C1' ? 0.82 : 0.74,
    pan: 0.04,
    toneHz: cartridgeId === 'S-C1' ? 196 : 186,
    decaySec: cartridgeId === 'S-C1' ? 0.22 : 0.25,
  };
  const clapPatch: AtelierKitV2Patch = {
    drumKind: 'clap',
    gain: 0.82,
    pan: 0.04,
    decaySec: 0.18,
  };
  const brushPatch: AtelierKitV2Patch = {
    drumKind: cartridgeId === 'S-C1' || cartridgeId === 'S-A1' ? 'snare' : 'brush_hit',
    gain: cartridgeId === 'S-E1' ? 0.32 : cartridgeId === 'S-A1' ? 0.72 : 0.46,
    pan: cartridgeId === 'S-A1' ? 0.04 : -0.18,
    toneHz: 186,
    hpfHz: 2000,
    lpfHz: 7000,
    shelfDb: 2.0,
    decaySec: cartridgeId === 'S-A1' ? 0.22 : 0.16,
    transientAmount: 0.24,
    exciter: brushSwatter,
    exciterBank: bank,
  };
  const paperPatch: AtelierKitV2Patch = {
    drumKind: 'paper_air',
    gain: cartridgeId === 'S-D1' ? 0.24 : cartridgeId === 'S-F1' ? 0.18 : 0.28,
    pan: 0.22,
    hpfHz: cartridgeId === 'S-D1' ? 2500 : 2200,
    lpfHz: 7000,
    shelfDb: 2.0,
    decaySec: 0.15,
    transientAmount: 0.2,
    exciter: paperCrumple,
    exciterBank: bank,
  };
  const scrapePatch: AtelierKitV2Patch = {
    drumKind: 'scrape',
    gain: cartridgeId === 'S-D1' ? 0.22 : 0.16,
    pan: -0.15,
    hpfHz: 2200,
    lpfHz: 7000,
    shelfDb: 1.5,
    decaySec: 0.11,
    transientAmount: 0.22,
    exciter: penScratch,
    exciterBank: bank,
  };
  const clockTickPatch: AtelierKitV2Patch = {
    drumKind: 'clock_tick',
    gain: 0.44,
    pan: 0.12,
    toneHz: 1200,
    decaySec: 0.11,
  };
  const hatClosedPatch: AtelierKitV2Patch = {
    drumKind: 'closed_hat',
    gain: cartridgeId === 'S-C1' ? 1.35 : cartridgeId === 'S-A1' ? 0.95 : 0.78,
    pan: 0.18,
    decaySec: cartridgeId === 'S-F1' ? 0.055 : 0.08,
  };

  patches.set('drum_synth', { gain: 0.8, exciterBank: bank } satisfies AtelierKitV2Patch);
  patches.set('music.patches.heartbeat', heartbeatPatch);
  patches.set('heartbeat', heartbeatPatch);
  patches.set('audio.foley.landing_thump', kickPatch);
  patches.set('audio.foley.brush_swatter', brushPatch);
  patches.set('audio.foley.paper_crumple', paperPatch);
  patches.set('audio.foley.pen_scratch', cartridgeId === 'S-E1' ? clockTickPatch : scrapePatch);

  // Track-ID percussion bindings across all 6 packs
  patches.set('kick', kickPatch);
  patches.set('thump', kickPatch);
  patches.set('pulse', kickPatch);
  patches.set('membrane', membranePatch);
  patches.set('snare', snarePatch);
  patches.set('brush', brushPatch);
  patches.set('slap', cartridgeId === 'S-F1' ? clapPatch : brushPatch);
  patches.set('whoosh', brushPatch);
  patches.set('paper', cartridgeId === 'S-C1' || cartridgeId === 'S-A1' ? hatClosedPatch : paperPatch);
  patches.set('air', paperPatch);
  patches.set('debris', paperPatch);
  patches.set('scrape', scrapePatch);
  patches.set('transient', scrapePatch);
  patches.set('tick', cartridgeId === 'S-E1' ? clockTickPatch : cartridgeId === 'S-F1' ? hatClosedPatch : scrapePatch);
  patches.set('clock_tick', clockTickPatch);

  // 4. Frequency-damped `exciterModal` patches for all 6 packs (§3.3)
  const steelBarPatch: ExciterModalPatch = {
    modeRatios: [1, 4, 10],
    baseDecaySec: 1.8 / LN1000, // fundamental t60 = 1.8 s
    freqDampingHz: 2400,
    malletLpf: true,
    doubletDetuneHz: 0.7,
    dryExciterGain: 0.1,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.pen_scratch',
    exciterKind: 'pen_scratch',
    exciter: penScratch,
    exciterBank: bank,
    gain: 0.65,
    pan: 0.08,
    stereoSpread: 0.38,
  };

  const armillaryRingPatch: ExciterModalPatch = {
    modeRatios: [0.5, 1, tierceRatio, 1.5, 2],
    baseDecaySec: 0.34,
    freqDampingHz: 2000,
    malletLpf: true,
    doubletDetuneHz: 0.8,
    dryExciterGain: 0.1,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.pen_scratch',
    exciterKind: 'pen_scratch',
    exciter: penScratch,
    exciterBank: bank,
    gain: 0.68,
    pan: 0.08,
    stereoSpread: 0.38,
  };

  const copperPlatePatch: ExciterModalPatch = {
    modeRatios: [1, 2.76, 5.4, 8.93],
    baseDecaySec: 0.28,
    freqDampingHz: 1700,
    malletLpf: true,
    doubletDetuneHz: 0.6,
    dryExciterGain: 0.1,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.pen_scratch',
    exciterKind: 'pen_scratch',
    exciter: penScratch,
    exciterBank: bank,
    gain: 0.62,
    pan: -0.1,
    stereoSpread: 0.35,
  };

  const metallicBarPatch: ExciterModalPatch = {
    modeRatios: [1, 2.76, 5.4, 8.93],
    baseDecaySec: 1.6 / LN1000,
    freqDampingHz: 2400,
    malletLpf: true,
    doubletDetuneHz: 0.7,
    dryExciterGain: 0.1,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.pen_scratch',
    exciterKind: 'pen_scratch',
    exciter: penScratch,
    exciterBank: bank,
    gain: 0.64,
    pan: 0.06,
    stereoSpread: 0.36,
  };

  const steelRingPatch: ExciterModalPatch = {
    modeRatios: [0.5, 1, tierceRatio, 1.5, 2],
    baseDecaySec: 0.35,
    freqDampingHz: 2400,
    malletLpf: true,
    doubletDetuneHz: 0.9,
    dryExciterGain: 0.1,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.pen_scratch',
    exciterKind: 'pen_scratch',
    exciter: penScratch,
    exciterBank: bank,
    gain: 0.88,
    pan: 0.04,
    stereoSpread: 0.4,
  };

  const membraneModalPatch: ExciterModalPatch = {
    modeRatios: [1, 1.59, 2.14, 2.3, 2.65],
    modeAmps: [1.0, 0.251188643150958, 0.12589254117941673, 0.08, 0.05],
    modeDecaysSec: [0.42, 0.18, 0.09, 0.06, 0.04],
    baseDecaySec: 0.42,
    freqDampingHz: 1700,
    malletLpf: true,
    dryExciterGain: 0.09,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.landing_thump',
    exciterKind: 'landing_thump',
    exciter: landingThump,
    exciterBank: bank,
    gain: 0.82,
    pan: 0,
    stereoSpread: 0.15,
  };

  const celestaPatch: ExciterModalPatch = {
    modeRatios: [1, 4, 10],
    modeAmps: [1, 0.18, 0.04],
    baseDecaySec: 0.32,
    freqDampingHz: 2200,
    malletLpf: true,
    doubletDetuneHz: 0.6,
    dryExciterGain: 0.08,
    exciterMode: 'mallet_pulse',
    exciterWindowMs: 4,
    gain: 0.6,
    pan: 0.14,
    stereoSpread: 0.4,
  };

  const brassPlatePatch: ExciterModalPatch = {
    modeRatios: [1, 2, 3, 4.16],
    baseDecaySec: 0.3,
    freqDampingHz: 2000,
    malletLpf: true,
    doubletDetuneHz: 0.75,
    dryExciterGain: 0.1,
    exciterMode: 'buffer',
    exciterVaultId: 'audio.foley.pen_scratch',
    exciterKind: 'pen_scratch',
    exciter: penScratch,
    exciterBank: bank,
    gain: 0.65,
    pan: -0.08,
    stereoSpread: 0.38,
  };

  patches.set('music.props.steel_bar', steelBarPatch);
  patches.set('music.props.armillary_ring', armillaryRingPatch);
  patches.set('music.props.copper_plate', copperPlatePatch);
  patches.set('music.props.metallic_bar', metallicBarPatch);
  patches.set('music.props.steel_ring', steelRingPatch);
  patches.set('music.props.membrane_ensemble', membraneModalPatch);
  patches.set('music.props.celesta_bar', celestaPatch);
  patches.set('music.props.brass_plate', brassPlatePatch);

  // Track-ID modal bindings for cartridge voice tracks
  patches.set('steel', steelBarPatch);
  patches.set('celesta', { ...celestaPatch, gain: 0.88 });
  patches.set('brass_plate', brassPlatePatch);
  if (cartridgeId === 'S-D1') {
    patches.set('ring', steelRingPatch);
  } else if (cartridgeId === 'S-B1') {
    patches.set('ring', armillaryRingPatch);
  }
}
