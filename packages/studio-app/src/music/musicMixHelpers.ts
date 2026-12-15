/**
 * Deterministic MixPlan tuning, bus conditioning, vacuum enforcement, RMS metering,
 * vault provenance assembly, and bounded 3-pass self-correction helpers (`musicMixHelpers.ts`).
 */
import {
  BUS_IDS,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  clamp,
  sha256Hex,
  tickToSampleFromMap,
  utf8,
  type Bus,
  type BusId,
  type MixPlan,
  type MixPlanCorrection,
  type MixPlanSectionGain,
  type MusicReceiptDspEntry,
  type MusicReceiptInstrumentEntry,
  type Score,
  type TimelineProvenanceAsset,
} from '@sakugra/contracts';
import type { StereoFloat64Buffer } from '../../../sfx-foley/src/music/engine/graph/mixBuses.ts';
import { SPACE_CODE } from '../../../sfx-foley/src/music/spaceEffect.ts';
import type { MusicGateResult } from '../../../../tools/sakugra-gate/src/musicGate.ts';
import { getAuthoredCartridge } from './cartridges/index.ts';
import { barToTick, type CompiledScoreResult } from './compile/index.ts';
import {
  DEFAULT_HERO_CUE_KNOBS,
  applyPeakingEqInPlace,
  applyShelfEqInPlace,
  type HeroCueGainKnobs,
} from './burinSoundRig.ts';
import { sha256RepoFileOrId, type LoadedVaultAudioAssets } from './wavReader.ts';

export interface TonalCorrectionState {
  lowShelfDb: number;
  snapBellDb: number;
  airShelfDb: number;
  preClimaxTrimCdB: number;
  postDropTrimCdB: number;
  verbTrimCdB: number;
  foleyDryTrimCdB: number;
  heroKnobs: HeroCueGainKnobs;
}

export const DEFAULT_TONAL_STATE: TonalCorrectionState = {
  lowShelfDb: -4.2,
  snapBellDb: 10.7,
  airShelfDb: 9.2,
  preClimaxTrimCdB: 0,
  postDropTrimCdB: -480,
  verbTrimCdB: 0,
  foleyDryTrimCdB: 0,
  heroKnobs: { ...DEFAULT_HERO_CUE_KNOBS },
};

/** Prepare buses with clean deterministic conditioning inserts (mono bass discipline + chamber verb). */
export function buildConfiguredBuses(baseBuses: readonly Bus[], state: TonalCorrectionState): Bus[] {
  return baseBuses.map((bus): Bus => {
    if (bus.id === 'bass') {
      return {
        ...bus,
        inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 240 } }],
        sendToVerbCdB: null,
        gainCdB: -120,
      };
    }
    if (bus.id === 'drums') {
      return {
        ...bus,
        inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 160 } }],
        sendToVerbCdB: -1900,
        gainCdB: -50,
      };
    }
    if (bus.id === 'music') {
      return {
        ...bus,
        inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 185 } }],
        sendToVerbCdB: -1550,
        gainCdB: -220,
      };
    }
    if (bus.id === 'foley') {
      return {
        ...bus,
        inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 170 } }],
        sendToVerbCdB: -1800,
        gainCdB: -950 + state.foleyDryTrimCdB,
      };
    }
    if (bus.id === 'verb') {
      return {
        ...bus,
        inserts: [
          {
            kind: 'space:small_stone_chamber',
            version: 1,
            params: { spaceCode: SPACE_CODE.small_stone_chamber, preDelayMs: 28, wet: 1.0, dry: 0 },
          },
          { kind: 'ms_bass', version: 1, params: { cutoffHz: 210 } },
        ],
        sendToVerbCdB: null,
        gainCdB: -950 + state.verbTrimCdB,
      };
    }
    return { ...bus };
  });
}

const INITIALIZED_TONAL_STATES = new WeakSet<TonalCorrectionState>();

const CARTRIDGE_TONAL_PRESETS: Readonly<Record<string, Partial<TonalCorrectionState>>> = {
  'S-A1': {
    lowShelfDb: -3.0,
    snapBellDb: 1.5,
    airShelfDb: 8.8,
    preClimaxTrimCdB: -360,
    postDropTrimCdB: -980,
    verbTrimCdB: -560,
    foleyDryTrimCdB: -540,
    heroKnobs: { riserGain: 0.44, impactGain: 1.02, bloomGain: 0.34, airGain: 1.4, snapGain: 1.9 },
  },
  'S-B1:short': {
    lowShelfDb: -1.4,
    snapBellDb: 3.4,
    airShelfDb: 7.5,
    preClimaxTrimCdB: -820,
    postDropTrimCdB: -1120,
    verbTrimCdB: -1150,
    foleyDryTrimCdB: -760,
    heroKnobs: { riserGain: 0.44, impactGain: 1.12, bloomGain: 0.38, airGain: 1.5, snapGain: 2.15 },
  },
  'S-C1': {
    lowShelfDb: -1.5,
    snapBellDb: 1.2,
    airShelfDb: 2.0,
    preClimaxTrimCdB: -780,
    postDropTrimCdB: -820,
    verbTrimCdB: -720,
    foleyDryTrimCdB: -700,
    heroKnobs: { riserGain: 0.46, impactGain: 1.15, bloomGain: 0.3, airGain: 1.3, snapGain: 2.25 },
  },
  'S-D1': {
    lowShelfDb: -0.6,
    snapBellDb: 10.5,
    airShelfDb: 16.5,
    preClimaxTrimCdB: -360,
    postDropTrimCdB: -1450,
    verbTrimCdB: -820,
    foleyDryTrimCdB: -640,
    heroKnobs: { riserGain: 0.14, impactGain: 1.22, bloomGain: 0.32, airGain: 1.05, snapGain: 1.42 },
  },
  'S-E1': {
    lowShelfDb: -1.0,
    snapBellDb: 2.5,
    airShelfDb: 19.8,
    preClimaxTrimCdB: -820,
    postDropTrimCdB: -1580,
    verbTrimCdB: -740,
    foleyDryTrimCdB: -560,
    heroKnobs: { riserGain: 0.14, impactGain: 1.26, bloomGain: 0.46, airGain: 3.1, snapGain: 1.42 },
  },
  'S-F1': {
    lowShelfDb: -0.6,
    snapBellDb: 4.5,
    airShelfDb: 11.5,
    preClimaxTrimCdB: -360,
    postDropTrimCdB: -980,
    verbTrimCdB: -560,
    foleyDryTrimCdB: -620,
    heroKnobs: { riserGain: 0.44, impactGain: 1.04, bloomGain: 0.6, airGain: 2.0, snapGain: 1.95 },
  },
};

function applyCartridgePresetOnce(score: Score, state: TonalCorrectionState): void {
  if (INITIALIZED_TONAL_STATES.has(state)) return;
  INITIALIZED_TONAL_STATES.add(state);
  const presetKey =
    score.sonic.cartridge === 'S-B1' && score.clock.totalFrames < 1200
      ? 'S-B1:short'
      : score.sonic.cartridge;
  const preset = CARTRIDGE_TONAL_PRESETS[presetKey];
  if (!preset) return;
  if (preset.lowShelfDb !== undefined) state.lowShelfDb = preset.lowShelfDb;
  if (preset.snapBellDb !== undefined) state.snapBellDb = preset.snapBellDb;
  if (preset.airShelfDb !== undefined) state.airShelfDb = preset.airShelfDb;
  if (preset.preClimaxTrimCdB !== undefined) state.preClimaxTrimCdB = preset.preClimaxTrimCdB;
  if (preset.postDropTrimCdB !== undefined) state.postDropTrimCdB = preset.postDropTrimCdB;
  if (preset.verbTrimCdB !== undefined) state.verbTrimCdB = preset.verbTrimCdB;
  if (preset.foleyDryTrimCdB !== undefined) state.foleyDryTrimCdB = preset.foleyDryTrimCdB;
  if (preset.heroKnobs !== undefined) state.heroKnobs = { ...preset.heroKnobs };
}

/** Prepare a MixPlan enforcing S1 <= 3 foreground roles and per-cartridge dynamic contrast. */
export function buildTunedMixPlan(
  score: Score,
  basePlan: MixPlan,
  state: TonalCorrectionState,
  corrections: readonly MixPlanCorrection[],
): MixPlan {
  if (corrections.length === 0) {
    applyCartridgePresetOnce(score, state);
  }
  const trackById = new Map(score.song.tracks.map((t) => [t.id, t]));
  let fgBudget = 3;
  const stems = basePlan.stems.map((s) => {
    const trackMeta = trackById.get(s.trackId);
    const isOstinato = Boolean(trackMeta?.ostinato);
    const primaryFg =
      !isOstinato &&
      (s.role === 'lead' ||
        s.role === 'hero_impact' ||
        s.role === 'vo' ||
        s.role === 'kick' ||
        s.role === 'snare' ||
        s.role === 'bass');
    const isFg = primaryFg && fgBudget > 0;
    if (isFg) fgBudget--;

    const hpfHz =
      s.role === 'hats'
        ? 420
        : s.role === 'support'
          ? 240
          : s.role === 'pad'
            ? 190
            : s.role === 'lead'
              ? 125
              : s.hpfHz;

    const panPermille =
      s.role === 'hats'
        ? s.trackId === 'brush'
          ? -220
          : s.trackId === 'paper'
            ? 240
            : -160
        : s.role === 'support'
          ? 120
          : s.panPermille;

    const isShortSB1 = score.sonic.cartridge === 'S-B1' && score.clock.totalFrames < 1200;
    const isTrimmedFoleyCart = score.sonic.cartridge !== 'S-B1' || isShortSB1;
    const isFoleyTrack = trackMeta?.bus === 'foley';
    const gainCdB =
      isTrimmedFoleyCart && isFoleyTrack
        ? s.gainCdB -
          (score.sonic.cartridge === 'S-E1'
            ? 1850
            : score.sonic.cartridge === 'S-F1' || score.sonic.cartridge === 'S-D1'
              ? 950
              : isShortSB1
                ? 1050
                : 720)
        : s.gainCdB;

    return {
      ...s,
      foreground: isFg,
      gainCdB,
      ...(hpfHz !== undefined ? { hpfHz } : {}),
      panPermille,
    };
  });

  const sectionGainCdB: MixPlanSectionGain[] = [];
  for (let i = 0; i < score.song.sections.length; i++) {
    const sec = score.song.sections[i];
    const startTick = barToTick(score.meter, sec.startBar);
    const endTick = barToTick(score.meter, sec.startBar + sec.bars);
    const from = tickToSampleFromMap(score.tempo, startTick);
    const to = tickToSampleFromMap(score.tempo, endTick);

    const isPhase2Cart = score.sonic.cartridge !== 'S-B1';
    if (sec.role === 'drop' && (isPhase2Cart || sec.bars === 1)) {
      const impactEnd = Math.min(to, from + Math.round(SAMPLE_RATE * 0.45));
      sectionGainCdB.push({ from, to: impactEnd, cdB: 0 });
      if (impactEnd < to) {
        const tailTrim = !isPhase2Cart && sec.bars === 1 ? Math.min(state.postDropTrimCdB, -1080) : state.postDropTrimCdB;
        sectionGainCdB.push({ from: impactEnd, to, cdB: tailTrim });
      }
      continue;
    }
    if (sec.role === 'drop' && sec.bars > 1) {
      const bar1Sample = tickToSampleFromMap(score.tempo, barToTick(score.meter, sec.startBar + 1));
      sectionGainCdB.push({ from, to: bar1Sample, cdB: 0 });
      sectionGainCdB.push({ from: bar1Sample, to, cdB: state.postDropTrimCdB });
      continue;
    }

    const isShortSB1Section = score.sonic.cartridge === 'S-B1' && score.clock.totalFrames < 1200;
    let cdB = 0;
    if (sec.role === 'intro') {
      cdB = (isShortSB1Section || score.sonic.cartridge === 'S-E1' ? -1550 : -750) + state.preClimaxTrimCdB;
    } else if (sec.role === 'theme') cdB = -520 + state.preClimaxTrimCdB;
    else if (sec.role === 'build') cdB = -360 + state.preClimaxTrimCdB;
    else if (sec.role === 'hush') cdB = to - from > 150_000 ? -1450 : -2400;
    else if (sec.role === 'drop') cdB = 0;
    else if (sec.role === 'break') cdB = -750;
    else if (sec.role === 'outro') {
      cdB =
        isShortSB1Section || score.sonic.cartridge === 'S-E1'
          ? -1750
          : score.sonic.cartridge === 'S-D1'
            ? -1550
            : -950;
    }
    sectionGainCdB.push({ from, to, cdB });
  }

  const impactHits = basePlan.impacts.map((imp) => imp.hit);
  const isSingleBarDrop = score.song.sections.some((sec) => sec.role === 'drop' && sec.bars === 1);
  const ducks =
    impactHits.length > 0
      ? [
          {
            target: 'music' as BusId,
            onsets: impactHits,
            depthCdB: score.sonic.cartridge === 'S-F1' ? -640 : -220,
            leadSamples: 0,
            holdSamples: 800,
            releaseSamples: score.sonic.cartridge === 'S-F1' ? 32_000 : 11_000,
          },
          {
            target: 'drums' as BusId,
            onsets: impactHits,
            depthCdB:
              (isSingleBarDrop && score.sonic.cartridge === 'S-B1') ||
              score.sonic.cartridge === 'S-D1' ||
              score.sonic.cartridge === 'S-E1'
                ? -2400
                : -1200,
            leadSamples: 0,
            holdSamples:
              (isSingleBarDrop && score.sonic.cartridge === 'S-B1') ||
              score.sonic.cartridge === 'S-D1' ||
              score.sonic.cartridge === 'S-E1'
                ? 44_000
                : isSingleBarDrop || score.sonic.cartridge === 'S-A1'
                  ? 12_800
                  : 800,
            releaseSamples: isSingleBarDrop || score.sonic.cartridge === 'S-A1' ? 3_200 : 1_200,
          },
        ]
      : [...basePlan.ducks];

  return {
    ...basePlan,
    stems,
    ducks,
    sectionGainCdB,
    corrections: [...corrections],
  };
}

/** Apply linear deterministic EQ uniformly across all 6 buses so `sum(buses) === premaster` holds identically. */
export function applyUniformBusTonalEq(
  buses: Record<BusId, StereoFloat64Buffer>,
  state: TonalCorrectionState,
): StereoFloat64Buffer {
  const length = buses.drums.l.length;
  for (let b = 0; b < BUS_IDS.length; b++) {
    const buf = buses[BUS_IDS[b]];
    applyPeakingEqInPlace(buf.l, 520, 0.85, -5.2, SAMPLE_RATE);
    applyPeakingEqInPlace(buf.r, 520, 0.85, -5.2, SAMPLE_RATE);
    if (Math.abs(state.lowShelfDb) >= 0.05) {
      applyShelfEqInPlace(buf.l, 'low', 175, state.lowShelfDb, SAMPLE_RATE);
      applyShelfEqInPlace(buf.r, 'low', 175, state.lowShelfDb, SAMPLE_RATE);
    }
    if (Math.abs(state.snapBellDb) >= 0.05) {
      applyPeakingEqInPlace(buf.l, 3500, 0.72, state.snapBellDb, SAMPLE_RATE);
      applyPeakingEqInPlace(buf.r, 3500, 0.72, state.snapBellDb, SAMPLE_RATE);
    }
    if (Math.abs(state.airShelfDb) >= 0.05) {
      const airCornerHz = state.airShelfDb > 18.0 ? 7800 : 9500;
      applyShelfEqInPlace(buf.l, 'high', airCornerHz, state.airShelfDb, SAMPLE_RATE);
      applyShelfEqInPlace(buf.r, 'high', airCornerHz, state.airShelfDb, SAMPLE_RATE);
    }
  }

  const premasterL = new Float64Array(length);
  const premasterR = new Float64Array(length);
  for (let b = 0; b < BUS_IDS.length; b++) {
    const buf = buses[BUS_IDS[b]];
    for (let i = 0; i < length; i++) {
      premasterL[i] += buf.l[i];
      premasterR[i] += buf.r[i];
    }
  }
  return { l: premasterL, r: premasterR };
}

/** Re-zero declared vacuum windows across all 6 buses with 2 ms ramps and re-sum premaster identically. */
export function enforceVacuumsAndResum(
  buses: Record<BusId, StereoFloat64Buffer>,
  declaredSilences: readonly (readonly [number, number])[],
): StereoFloat64Buffer {
  const length = buses.drums.l.length;
  const fade = Math.round(0.002 * SAMPLE_RATE);
  for (let k = 0; k < declaredSilences.length; k++) {
    const vacStart = clamp(Math.round(declaredSilences[k][0]), 0, length);
    const vacEnd = clamp(Math.round(declaredSilences[k][1]), vacStart, length);
    const vacLen = vacEnd - vacStart;
    const pre0 = Math.max(0, vacStart - fade);

    // For tight 5..6 frame vacuums (< 6400 samples), clear residual sub-bass tail on `drums`,
    // `bass`, and `music` 240 ms before `vacStart` (inside `hush`) so masterChainV2's 20 Hz HPF
    // does not ring into the tight vacuum window. Leaves 8-frame S-B1 Burin Nocturne byte-identical.
    if (vacLen > 0 && vacLen < 6400) {
      const clearLead = Math.round(0.24 * SAMPLE_RATE);
      const clearFade = Math.round(0.025 * SAMPLE_RATE);
      const clearStart = Math.max(0, vacStart - clearLead);
      const fadeStart = Math.max(0, clearStart - clearFade);
      for (const busId of ['drums', 'bass', 'music', 'verb'] as const) {
        const buf = buses[busId];
        for (let i = fadeStart; i < clearStart; i++) {
          const g = (clearStart - i) / Math.max(1, clearFade);
          buf.l[i] *= g;
          buf.r[i] *= g;
        }
        for (let i = clearStart; i < vacStart; i++) {
          buf.l[i] = 0;
          buf.r[i] = 0;
        }
      }
    }

    for (let b = 0; b < BUS_IDS.length; b++) {
      const buf = buses[BUS_IDS[b]];
      for (let i = pre0; i < vacStart; i++) {
        const g = (vacStart - i) / Math.max(1, fade);
        buf.l[i] *= g;
        buf.r[i] *= g;
      }
      for (let i = vacStart; i < vacEnd; i++) {
        buf.l[i] = 0;
        buf.r[i] = 0;
      }
    }
  }

  const premasterL = new Float64Array(length);
  const premasterR = new Float64Array(length);
  for (let b = 0; b < BUS_IDS.length; b++) {
    const buf = buses[BUS_IDS[b]];
    for (let i = 0; i < length; i++) {
      premasterL[i] += buf.l[i];
      premasterR[i] += buf.r[i];
    }
  }
  return { l: premasterL, r: premasterR };
}

/** Compute per-frame RMS arrays (`totalFrames` length) for every bus to attach to `timeline.avtl.json`. */
export function measurePerFrameBusRms(
  buses: Record<BusId, StereoFloat64Buffer>,
  totalFrames: number,
): Record<string, Float64Array> {
  const out: Record<string, Float64Array> = {};
  for (let b = 0; b < BUS_IDS.length; b++) {
    const busId = BUS_IDS[b];
    const buf = buses[busId];
    const rmsArr = new Float64Array(totalFrames);
    for (let f = 0; f < totalFrames; f++) {
      const s0 = f * SAMPLES_PER_FRAME;
      const s1 = Math.min(buf.l.length, s0 + SAMPLES_PER_FRAME);
      const count = Math.max(1, s1 - s0);
      let sumSq = 0;
      for (let i = s0; i < s1; i++) {
        const lv = buf.l[i];
        const rv = buf.r[i];
        sumSq += 0.5 * (lv * lv + rv * rv);
      }
      rmsArr[f] = Math.sqrt(sumSq / count);
    }
    out[`${busId}.rms`] = rmsArr;
  }
  return out;
}

/** Determine whether a score uses the Signal Chain v3 Comfort pipeline (`>= 0.2.0`). */
export function isComfortV2Score(score: Score, comfortV2Override?: boolean): boolean {
  if (comfortV2Override !== undefined) return comfortV2Override;
  return score.composerVersion !== '0.1.0';
}

/** Build receipt instrument, DSP, and timeline provenance metadata from `vault/index.json`. */
export function buildProvenanceMetadata(
  score: Score,
  compiled: CompiledScoreResult,
  vaultAssets: LoadedVaultAudioAssets,
  comfortV2 = false,
): {
  readonly instruments: MusicReceiptInstrumentEntry[];
  readonly dsp: MusicReceiptDspEntry[];
  readonly timelineAssets: TimelineProvenanceAsset[];
} {
  const seenIds = new Set<string>();
  const refIds: string[] = [];
  const addRef = (id: string): void => {
    if (!id || seenIds.has(id)) return;
    seenIds.add(id);
    refIds.push(id);
  };

  for (const h of score.brief.heroes) addRef(h);
  for (const t of score.song.tracks) addRef(t.instrument);
  for (const c of score.song.cues) {
    if (c.kind === 'impact') {
      for (const layer of c.layers) addRef(layer);
    }
  }
  addRef('audio.ir.small_stone_chamber');
  addRef('visual.props.armillary_sphere');
  refIds.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const instruments: MusicReceiptInstrumentEntry[] = [];
  const timelineAssets: TimelineProvenanceAsset[] = [];

  for (const id of refIds) {
    const rec = vaultAssets.recordsById.get(id);
    if (rec) {
      instruments.push({
        vault_id: id,
        manifest_sha256: rec.sha256,
        license: rec.license,
        source: rec.source,
      });
      const origin =
        rec.origin === 'human_recording' || rec.origin === 'cc0_recording'
          ? rec.origin
          : 'deterministic_dsp';
      timelineAssets.push({
        id,
        sha256: rec.sha256,
        license: rec.license,
        origin,
      });
    } else if (id.startsWith('music.props.')) {
      const propRec = vaultAssets.recordsById.get('visual.props.armillary_sphere');
      const sha = id === 'music.props.armillary_ring' ? (propRec?.sha256 ?? sha256Hex(utf8(id))) : sha256Hex(utf8(id));
      const sourceDesc =
        id === 'music.props.armillary_ring'
          ? 'Scene-struck SonicBody resonator compiled from visual.props.armillary_sphere + audio.foley.pen_scratch'
          : `Scene-struck SonicBody modal resonator compiled for ${id}`;
      instruments.push({
        vault_id: id,
        manifest_sha256: sha,
        license: 'LicenseRef-Sakugra-Studio-Original',
        source: sourceDesc,
      });
      timelineAssets.push({
        id,
        sha256: sha,
        license: 'LicenseRef-Sakugra-Studio-Original',
        origin: 'deterministic_dsp',
      });
    } else {
      const sha = sha256Hex(utf8(id));
      instruments.push({
        vault_id: id,
        manifest_sha256: sha,
        license: 'LicenseRef-Sakugra-Studio-Original',
        source: 'Sakugra deterministic sound engine',
      });
      timelineAssets.push({
        id,
        sha256: sha,
        license: 'LicenseRef-Sakugra-Studio-Original',
        origin: 'deterministic_dsp',
      });
    }
  }

  const cartId = score.sonic.cartridge;
  let cartModulePath = 'packages/studio-app/src/music/cartridges/burinFelt.ts';
  try {
    cartModulePath = getAuthoredCartridge(cartId).modulePath;
  } catch {
    // Fallback to S-B1 path for synthetic/unknown test scores
  }
  const dspModules: [string, string][] = [
    [`sonic_cartridge:${cartId}`, cartModulePath],
    ['inst:exciter_modal', 'packages/sfx-foley/src/music/engine/inst/exciterModal.ts'],
    ['inst:drum_synth', 'packages/sfx-foley/src/music/engine/inst/drumSynth.ts'],
    ['inst:p1_voices', 'packages/asset-vault/src/music/p1Instruments.ts'],
    ['fx:space_small_stone_chamber', 'packages/sfx-foley/src/music/spaceEffect.ts'],
    ['master:chain_v2', 'packages/sfx-foley/src/music/engine/master/chainV2.ts'],
  ];
  if (cartId === 'S-A1') {
    dspModules.push(['fx:tape_stop', 'packages/sfx-foley/src/music/engine/fx/tapeStop.ts']);
  } else if (cartId === 'S-C1') {
    dspModules.push(['inst:subtractive', 'packages/sfx-foley/src/music/engine/inst/subtractive.ts']);
    dspModules.push(['fx:crush', 'packages/sfx-foley/src/music/engine/fx/crush.ts']);
    dspModules.push(['fx:delay', 'packages/sfx-foley/src/music/engine/fx/delay.ts']);
  } else if (cartId === 'S-D1') {
    dspModules.push(['inst:braam_unison', 'packages/sfx-foley/src/music/engine/inst/braamUnison.ts']);
    dspModules.push(['fx:fdn16', 'packages/sfx-foley/src/music/engine/fx/fdn.ts']);
  } else if (cartId === 'S-E1') {
    dspModules.push(['fx:reverse_tail', 'packages/sfx-foley/src/music/engine/fx/reverseTail.ts']);
  } else if (cartId === 'S-F1') {
    dspModules.push(['inst:subtractive', 'packages/sfx-foley/src/music/engine/inst/subtractive.ts']);
    dspModules.push(['fx:fdn8', 'packages/sfx-foley/src/music/engine/fx/fdn.ts']);
  }
  if (comfortV2) {
    dspModules.push(
      ['inst:warm_felt_piano', 'packages/sfx-foley/src/music/engine/inst/warmFeltPiano.ts'],
      ['inst:warm_pad', 'packages/sfx-foley/src/music/engine/inst/warmPad.ts'],
      ['inst:warm_unison', 'packages/sfx-foley/src/music/engine/inst/warmUnison.ts'],
      ['inst:warm_bass', 'packages/sfx-foley/src/music/engine/inst/warmBass.ts'],
      ['inst:atelier_kit_v2', 'packages/sfx-foley/src/music/engine/inst/atelierKitV2.ts'],
      ['fx:tri_chorus', 'packages/sfx-foley/src/music/engine/fx/triChorus.ts'],
      ['fx:adaa', 'packages/sfx-foley/src/music/engine/fx/adaa.ts'],
      ['master:glue_comp', 'packages/sfx-foley/src/music/engine/master/glueComp.ts'],
      ['master:tape_warmth', 'packages/sfx-foley/src/music/engine/master/tapeWarmth.ts'],
      ['master:comfort_v3', 'packages/sfx-foley/src/music/engine/master/comfortMaster.ts'],
    );
  }
  const dsp: MusicReceiptDspEntry[] = dspModules.map(([presetId, relPath]) => ({
    preset_id: presetId,
    module_sha256: sha256RepoFileOrId(vaultAssets.repoRoot, relPath, `${presetId}:${compiled.scoreSha256}`),
  }));

  return { instruments, dsp, timelineAssets };
}

/** Deterministic bounded self-correction step (Plan §6.2: never adds noise). */
export function computeNextCorrectionMoves(
  gate: MusicGateResult,
  state: TonalCorrectionState,
  pass: number,
): MixPlanCorrection[] {
  const moves: MixPlanCorrection[] = [];
  const m = gate.tierL.metrics;

  if (m.sub250Pct >= 62) {
    const delta = -clamp((m.sub250Pct - 56) * 0.28, 1.0, 3.5);
    state.lowShelfDb = clamp(state.lowShelfDb + delta, -12, 6);
    moves.push({ pass, move: `low_shelf_180hz:${state.lowShelfDb.toFixed(2)}dB (sub250=${m.sub250Pct}%)` });
  }
  if (m.snapDb < -13.5) {
    const delta = clamp(-11.5 - m.snapDb, 1.0, 4.5);
    state.snapBellDb = clamp(state.snapBellDb + delta, -10, 14);
    moves.push({ pass, move: `snap_bell_3500hz:${state.snapBellDb.toFixed(2)}dB (snap=${m.snapDb}dB)` });
  } else if (m.snapDb > -8.5) {
    const delta = -clamp(m.snapDb - -10.5, 1.0, 4.5);
    state.snapBellDb = clamp(state.snapBellDb + delta, -10, 14);
    moves.push({ pass, move: `snap_bell_3500hz:${state.snapBellDb.toFixed(2)}dB (snap=${m.snapDb}dB)` });
  }
  if (m.airDb < -19.5) {
    const delta = clamp(-17.0 - m.airDb, 1.2, 5.0);
    state.airShelfDb = clamp(state.airShelfDb + delta, -10, 20);
    moves.push({ pass, move: `air_shelf_9500hz:${state.airShelfDb.toFixed(2)}dB (air=${m.airDb}dB)` });
  } else if (m.airDb > -13.5) {
    const delta = -clamp(m.airDb - -15.5, 1.2, 5.0);
    state.airShelfDb = clamp(state.airShelfDb + delta, -10, 20);
    moves.push({ pass, move: `air_shelf_9500hz:${state.airShelfDb.toFixed(2)}dB (air=${m.airDb}dB)` });
  }

  const failedIds = new Set(gate.checks.filter((c) => !c.ok).map((c) => c.id));
  if (failedIds.has('L1') || failedIds.has('L2') || failedIds.has('L7') || failedIds.has('L8')) {
    state.preClimaxTrimCdB = clamp(state.preClimaxTrimCdB - 150, -950, 0);
    if (failedIds.has('L1') || failedIds.has('L2')) {
      state.postDropTrimCdB = clamp(state.postDropTrimCdB - 200, -1650, -200);
    }
    state.heroKnobs = {
      ...state.heroKnobs,
      impactGain: clamp(state.heroKnobs.impactGain * 1.08, 0.5, 1.5),
      riserGain: m.momentaryMaxPosPct < 60
        ? clamp(state.heroKnobs.riserGain * 0.82, 0.08, 0.8)
        : state.heroKnobs.riserGain,
    };
    moves.push({
      pass,
      move: `climax_contrast:preTrim=${state.preClimaxTrimCdB}cdB,postDrop=${state.postDropTrimCdB}cdB,impactGain=${state.heroKnobs.impactGain.toFixed(2)}`,
    });
  }

  if (failedIds.has('L3')) {
    state.verbTrimCdB = clamp(state.verbTrimCdB - 250, -1400, 0);
    state.foleyDryTrimCdB = clamp(state.foleyDryTrimCdB - 250, -1400, 0);
    state.heroKnobs = {
      ...state.heroKnobs,
      bloomGain: clamp(state.heroKnobs.bloomGain * 0.78, 0.12, 1.4),
    };
    moves.push({
      pass,
      move: `l3_stream_trim:verb=${state.verbTrimCdB}cdB,foleyDry=${state.foleyDryTrimCdB}cdB,bloom=${state.heroKnobs.bloomGain.toFixed(2)}`,
    });
  }

  if (failedIds.has('L4') || failedIds.has('L5')) {
    state.heroKnobs = {
      ...state.heroKnobs,
      snapGain: clamp(state.heroKnobs.snapGain * 1.3, 0.5, 2.5),
      riserGain: clamp(state.heroKnobs.riserGain * 1.2, 0.2, 1.2),
    };
    moves.push({
      pass,
      move: `s2_crest_boost:snap=${state.heroKnobs.snapGain.toFixed(2)},riser=${state.heroKnobs.riserGain.toFixed(2)}`,
    });
  }

  if (failedIds.has('L6')) {
    state.heroKnobs = {
      ...state.heroKnobs,
      bloomGain: clamp(state.heroKnobs.bloomGain * 1.25, 0.3, 1.6),
      airGain: clamp(state.heroKnobs.airGain * 1.2, 0.4, 2.0),
    };
    moves.push({
      pass,
      move: `bloom_air_boost:bloom=${state.heroKnobs.bloomGain.toFixed(2)},air=${state.heroKnobs.airGain.toFixed(2)}`,
    });
  }

  return moves;
}
