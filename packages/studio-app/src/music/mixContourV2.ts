/**
 * Comfort Mix Contour v2, ±2 dB Clamped Uniform Bus EQ, and Gain-Only Self-Correction
 * (`mixContourV2.ts`).
 *
 * Implements Musicality Overhaul Plan §2.5, §2.6 (ducks), and §2.8 for `composerVersion >= 0.2.0`:
 *  - Per-pack section contour table relative to drop (`0 dB`) ramped smoothly over `150 ms`
 *  - Deletes the legacy 450 ms `postDropTrim` hack and the fixed `-5.2 dB @ 520 Hz` cut
 *  - Uniform bus EQ clamped strictly to `+-2 dB` on all 3 bands, with all presets starting at `0 dB`
 *  - Impact ducks: `music -2 dB` (150 ms hold), `bass -4 dB` (250 ms hold, 200 ms release);
 *    **drums are NEVER ducked under the impact**
 *  - Bus ADAA soft-clip configuration: `drums: -6 dBFS`, `foley: -4.5 dBFS` (OFF for `S-E1`)
 *  - Gain-only correction loop (`max 3 passes`, `+-1.5 dB` section/bus gain only — NEVER touches
 *    EQ, `impactGain`, `snapGain`, `airGain`, or `riserGain`)
 */
import {
  BUS_IDS,
  PI,
  SAMPLE_RATE,
  clamp,
  cos,
  tickToSampleFromMap,
  type Bus,
  type BusId,
  type MixPlan,
  type MixPlanCorrection,
  type MixPlanDuck,
  type MixPlanSectionGain,
  type Score,
  type SonicComfortTargets,
} from '@sakugra/contracts';
import type {
  MixBusesOptions,
  StereoFloat64Buffer,
} from '../../../sfx-foley/src/music/engine/graph/mixBuses.ts';
import { SPACE_CODE } from '../../../sfx-foley/src/music/spaceEffect.ts';
import type { MusicGateResult } from '../../../../tools/sakugra-gate/src/musicGate.ts';
import { barToTick } from './compile/index.ts';
import { applyPeakingEqInPlace, applyShelfEqInPlace } from './burinSoundRig.ts';

/** Smooth section gain transition ramp in ms (§2.5; eliminates legacy 5 ms step clicks). */
export const COMFORT_SECTION_RAMP_MS = 150;

/** Strict uniform bus EQ bound in dB (§2.8 / Gate 9 L18). */
export const COMFORT_EQ_MAX_ABS_DB = 2.0;

/** Maximum per-pass gain-only self-correction move in centi-dB (`+-1.5 dB`, §2.8). */
export const COMFORT_CORRECTION_STEP_MAX_CDB = 150;

export interface SectionContourTableDb {
  readonly intro: number;
  readonly theme: number;
  readonly build: number;
  readonly hush: number;
  readonly drop: number;
  readonly outro: number;
  readonly break: number;
}

/** Exact Musicality Overhaul Plan §2.5 section contour table (dB relative to `drop = 0 dB`). */
export const SECTION_CONTOUR_V2_DB: Readonly<Record<string, SectionContourTableDb>> = {
  'S-rave': { intro: -6.0, theme: -2.5, build: -3.0, hush: -12.0, drop: 0, outro: -8.0, break: -5.5 },
  'S-A1': { intro: -4.5, theme: -1.5, build: -2.0, hush: -9.0, drop: 0, outro: -4.0, break: -3.5 },
  'S-C1': { intro: -4.5, theme: -1.5, build: -2.0, hush: -9.0, drop: 0, outro: -4.0, break: -3.5 },
  'S-F1': { intro: -5.0, theme: -2.0, build: -2.5, hush: -9.0, drop: 0, outro: -4.5, break: -4.0 },
  'S-B1': { intro: -6.0, theme: -2.0, build: -2.5, hush: -8.0, drop: 0, outro: -5.0, break: -4.5 },
  'S-D1': { intro: -6.0, theme: -2.5, build: -2.5, hush: -8.0, drop: 0, outro: -5.0, break: -4.5 },
  'S-E1': { intro: -5.0, theme: -1.5, build: -1.5, hush: -6.0, drop: 0, outro: -4.0, break: -3.5 },
};

export interface ComfortEqMovesDb {
  readonly lowShelfDb: number;
  readonly snapBellDb: number;
  readonly airShelfDb: number;
}

export interface ComfortMixStateV2 {
  /** Uniform low-shelf EQ in dB (starts at `0`, clamped to `[-2, +2]`, never moved by loop). */
  lowShelfDb: number;
  /** Uniform 3.5 kHz bell EQ in dB (starts at `0`, clamped to `[-2, +2]`, never moved by loop). */
  snapBellDb: number;
  /** Uniform air high-shelf EQ in dB (starts at `0`, clamped to `[-2, +2]`, never moved by loop). */
  airShelfDb: number;
  /** Section gain trims in centi-dB adjusted only by the gain-only correction loop. */
  introTrimCdB: number;
  themeTrimCdB: number;
  buildTrimCdB: number;
  hushTrimCdB: number;
  dropTrimCdB: number;
  outroTrimCdB: number;
  /** Bus gain trims in centi-dB adjusted only by the gain-only correction loop. */
  verbTrimCdB: number;
  foleyTrimCdB: number;
  musicTrimCdB: number;
  bassTrimCdB: number;
  drumsTrimCdB: number;
}

/** Create a clean Comfort v2 mix state: all EQ bands and trims start strictly at `0`. */
export function createDefaultComfortMixStateV2(): ComfortMixStateV2 {
  return {
    lowShelfDb: 0,
    snapBellDb: 0,
    airShelfDb: 0,
    introTrimCdB: 0,
    themeTrimCdB: 0,
    buildTrimCdB: 0,
    hushTrimCdB: 0,
    dropTrimCdB: 0,
    outroTrimCdB: 0,
    verbTrimCdB: 0,
    foleyTrimCdB: 0,
    musicTrimCdB: 0,
    bassTrimCdB: 0,
    drumsTrimCdB: 0,
  };
}

export function cloneComfortMixStateV2(state: Readonly<ComfortMixStateV2>): ComfortMixStateV2 {
  return { ...state };
}

/** Return the §2.5 section contour table for a sonic cartridge ID (defaults to `S-B1`). */
export function getSectionContourForCartridge(cartridgeId: string): SectionContourTableDb {
  return SECTION_CONTOUR_V2_DB[cartridgeId] ?? SECTION_CONTOUR_V2_DB['S-B1'];
}

/** Build the v2 bus soft-clip config (§2.4: drums `-6 dBFS`, foley `-4.5 dBFS`, OFF for `S-E1`). */
export function buildBusSoftClipConfigV2(
  targets: SonicComfortTargets,
): MixBusesOptions['busSoftClip'] {
  if (!targets.busSoftClipEnabled) return undefined;
  return {
    drums: { thresholdDb: -6.0, kneeRatio: 0.7 },
    foley: { thresholdDb: -4.5, kneeRatio: 0.7 },
  };
}

/** Configure the 6 mix buses for Signal Chain v3 (clean headroom + gain-only trims). */
export function buildConfiguredBusesV2(
  baseBuses: readonly Bus[],
  state: Readonly<ComfortMixStateV2>,
): Bus[] {
  return baseBuses.map((bus): Bus => {
    if (bus.id === 'bass') {
      return {
        ...bus,
        inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 240 } }],
        sendToVerbCdB: null,
        gainCdB: -120 + state.bassTrimCdB,
      };
    }
    if (bus.id === 'drums') {
      return {
        ...bus,
        inserts: [...bus.inserts, { kind: 'ms_bass', version: 1, params: { cutoffHz: 160 } }],
        sendToVerbCdB: -1900,
        gainCdB: -50 + state.drumsTrimCdB,
      };
    }
    if (bus.id === 'music') {
      return {
        ...bus,
        inserts: [...bus.inserts, { kind: 'ms_bass', version: 1, params: { cutoffHz: 185 } }],
        sendToVerbCdB: -1550,
        gainCdB: -220 + state.musicTrimCdB,
      };
    }
    if (bus.id === 'foley') {
      return {
        ...bus,
        inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 170 } }],
        sendToVerbCdB: -1800,
        gainCdB: -950 + state.foleyTrimCdB,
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
        gainCdB: -1150 + state.verbTrimCdB,
      };
    }
    return { ...bus };
  });
}

/** Build impact ducks per §2.6: music -2 dB (150 ms), bass -4 dB (250 ms, 200 ms rel); NEVER drums. */
export function buildHeroImpactDucksV2(impactHits: readonly number[]): MixPlanDuck[] {
  if (impactHits.length === 0) return [];
  const leadSamples = Math.round(0.003 * SAMPLE_RATE); // 3 ms raised-cosine lead-in
  return [
    {
      target: 'music',
      onsets: [...impactHits],
      depthCdB: -200,
      leadSamples,
      holdSamples: Math.round(0.15 * SAMPLE_RATE),
      releaseSamples: Math.round(0.12 * SAMPLE_RATE),
    },
    {
      target: 'bass',
      onsets: [...impactHits],
      depthCdB: -400,
      leadSamples,
      holdSamples: Math.round(0.25 * SAMPLE_RATE),
      releaseSamples: Math.round(0.2 * SAMPLE_RATE),
    },
  ];
}

/**
 * Build a Comfort v2 `MixPlan` using the §2.5 section contour table (zero 450 ms `postDropTrim`
 * hack), §2.6 drum-safe ducks, and the pack's `integratedNominalLufs`.
 */
export function buildComfortMixPlanV2(
  score: Score,
  basePlan: MixPlan,
  state: Readonly<ComfortMixStateV2>,
  corrections: readonly MixPlanCorrection[],
  targets: SonicComfortTargets,
): MixPlan {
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

    return {
      ...s,
      foreground: isFg,
      ...(hpfHz !== undefined ? { hpfHz } : {}),
      panPermille,
    };
  });

  const contour = getSectionContourForCartridge(score.sonic.cartridge);
  const sectionGainCdB: MixPlanSectionGain[] = [];
  for (let i = 0; i < score.song.sections.length; i++) {
    const sec = score.song.sections[i];
    const startTick = barToTick(score.meter, sec.startBar);
    const endTick = barToTick(score.meter, sec.startBar + sec.bars);
    const from = tickToSampleFromMap(score.tempo, startTick);
    const to = tickToSampleFromMap(score.tempo, endTick);

    let db = 0;
    let trimCdB = 0;
    if (sec.role === 'intro') {
      db = contour.intro;
      trimCdB = state.introTrimCdB;
    } else if (sec.role === 'theme') {
      db = contour.theme;
      trimCdB = state.themeTrimCdB;
    } else if (sec.role === 'build') {
      db = contour.build;
      trimCdB = state.buildTrimCdB;
    } else if (sec.role === 'hush') {
      db = contour.hush;
      trimCdB = state.hushTrimCdB;
    } else if (sec.role === 'drop') {
      db = contour.drop;
      trimCdB = state.dropTrimCdB;
    } else if (sec.role === 'outro') {
      db = contour.outro;
      trimCdB = state.outroTrimCdB;
    } else {
      db = contour.break;
      trimCdB = state.themeTrimCdB;
    }
    sectionGainCdB.push({ from, to, cdB: Math.round(db * 100) + trimCdB });
  }

  // Advance hush -> drop gain step to the start of the declared vacuum (where audio is already exact 0.0)
  // so the 150 ms causal section ramp finishes reaching 0 dB BEFORE the drop downbeat hits!
  if (basePlan.impacts.length > 0 && sectionGainCdB.length >= 2) {
    for (let i = 1; i < score.song.sections.length; i++) {
      if (score.song.sections[i].role !== 'drop') continue;
      const dropSeg = sectionGainCdB[i];
      const prevSeg = sectionGainCdB[i - 1];
      const matchingImp = basePlan.impacts.find((imp) => Math.abs(imp.hit - dropSeg.from) <= 1600);
      if (matchingImp && matchingImp.vacuumStart < dropSeg.from && matchingImp.vacuumStart >= prevSeg.from) {
        sectionGainCdB[i - 1] = { ...prevSeg, to: matchingImp.vacuumStart };
        sectionGainCdB[i] = { ...dropSeg, from: matchingImp.vacuumStart };
      }
    }
  }

  const impactHits = basePlan.impacts.map((imp) => imp.hit);
  // Preserve any non-drum base ducks (e.g. kick-sidechain bass/pad ducks), add §2.6 impact ducks
  const nonDrumBaseDucks = basePlan.ducks.filter((d) => d.target !== 'drums');
  const ducks: MixPlanDuck[] =
    impactHits.length > 0
      ? [...nonDrumBaseDucks, ...buildHeroImpactDucksV2(impactHits)]
      : nonDrumBaseDucks;

  return {
    ...basePlan,
    master: {
      ...basePlan.master,
      targetLufsCenti: Math.round(targets.integratedNominalLufs * 100),
    },
    stems,
    ducks,
    sectionGainCdB,
    corrections: [...corrections],
  };
}

/**
 * Apply clamped uniform bus EQ (`+-2 dB` on all 3 bands, NO `-5.2 dB @ 520 Hz` cut) across all 6
 * buses so `sum(buses) === premaster` holds identically.
 */
export function applyUniformBusTonalEqV2(
  buses: Record<BusId, StereoFloat64Buffer>,
  state: Readonly<ComfortMixStateV2>,
): {
  readonly premaster: StereoFloat64Buffer;
  readonly eqMovesDb: ComfortEqMovesDb;
} {
  const lowShelfDb = clamp(state.lowShelfDb, -COMFORT_EQ_MAX_ABS_DB, COMFORT_EQ_MAX_ABS_DB);
  const snapBellDb = clamp(state.snapBellDb, -COMFORT_EQ_MAX_ABS_DB, COMFORT_EQ_MAX_ABS_DB);
  const airShelfDb = clamp(state.airShelfDb, -COMFORT_EQ_MAX_ABS_DB, COMFORT_EQ_MAX_ABS_DB);

  const length = buses.drums.l.length;
  const applyLow = Math.abs(lowShelfDb) >= 0.05;
  const applySnap = Math.abs(snapBellDb) >= 0.05;
  const applyAir = Math.abs(airShelfDb) >= 0.05;

  if (applyLow || applySnap || applyAir) {
    for (let b = 0; b < BUS_IDS.length; b++) {
      const buf = buses[BUS_IDS[b]];
      if (applyLow) {
        applyShelfEqInPlace(buf.l, 'low', 175, lowShelfDb, SAMPLE_RATE);
        applyShelfEqInPlace(buf.r, 'low', 175, lowShelfDb, SAMPLE_RATE);
      }
      if (applySnap) {
        applyPeakingEqInPlace(buf.l, 3500, 0.72, snapBellDb, SAMPLE_RATE);
        applyPeakingEqInPlace(buf.r, 3500, 0.72, snapBellDb, SAMPLE_RATE);
      }
      if (applyAir) {
        applyShelfEqInPlace(buf.l, 'high', 9500, airShelfDb, SAMPLE_RATE);
        applyShelfEqInPlace(buf.r, 'high', 9500, airShelfDb, SAMPLE_RATE);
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

  return {
    premaster: { l: premasterL, r: premasterR },
    eqMovesDb: { lowShelfDb, snapBellDb, airShelfDb },
  };
}

/**
 * Re-zero exact declared vacuum windows across all 6 buses with smooth 2 ms raised-cosine edges
 * (no legacy 240 ms pre-vacuum mute hack) and re-sum `premaster` identically.
 */
export function enforceVacuumsAndResumV2(
  buses: Record<BusId, StereoFloat64Buffer>,
  declaredSilences: readonly (readonly [number, number])[],
): StereoFloat64Buffer {
  const length = buses.drums.l.length;
  const fade = Math.max(1, Math.round(0.002 * SAMPLE_RATE));
  const postFade = Math.max(1, Math.round(0.0005 * SAMPLE_RATE));

  for (let k = 0; k < declaredSilences.length; k++) {
    const vacStart = clamp(Math.round(declaredSilences[k][0]), 0, length);
    const vacEnd = clamp(Math.round(declaredSilences[k][1]), vacStart, length);
    const pre0 = Math.max(0, vacStart - fade);
    const post1 = Math.min(length, vacEnd + postFade);

    // Pre-fade low-frequency sub buses (`bass`, `drums`) and the post-reverb `verb` bus 28 ms before
    // vacStart so the 20 Hz master HPF / reverb tail settle cleanly below -85 dBFS across the full
    // declared vacuum (riser stays intact; dry buses keep notes up to the 2 ms edge)
    const subFade = Math.round(0.028 * SAMPLE_RATE);
    const subPre0 = Math.max(0, vacStart - subFade);
    for (const subBus of ['bass', 'drums', 'verb'] as const) {
      const sbuf = buses[subBus];
      for (let i = subPre0; i < vacStart; i++) {
        const u = (i - subPre0) / Math.max(1, subFade);
        const g = 0.5 * (1 + cos(PI * u));
        sbuf.l[i] *= g;
        sbuf.r[i] *= g;
      }
    }

    for (let b = 0; b < BUS_IDS.length; b++) {
      const buf = buses[BUS_IDS[b]];
      for (let i = pre0; i < vacStart; i++) {
        const u = (i - (vacStart - fade)) / fade;
        const g = 0.5 * (1 + cos(PI * u));
        buf.l[i] *= g;
        buf.r[i] *= g;
      }
      for (let i = vacStart; i < vacEnd; i++) {
        buf.l[i] = 0;
        buf.r[i] = 0;
      }
      for (let i = vacEnd; i < post1; i++) {
        const u = (i - vacEnd) / postFade;
        const g = 0.5 * (1 - cos(PI * u));
        buf.l[i] *= g;
        buf.r[i] *= g;
      }
    }
  }

  // Smooth musical ending taper over the final 420 ms across all 6 buses identically (clean L19 resolve, sum(buses) === premaster)
  const endFade = Math.min(length, Math.round(0.42 * SAMPLE_RATE));
  if (endFade > 1024 && length > SAMPLE_RATE) {
    const startIdx = length - endFade;
    for (let b = 0; b < BUS_IDS.length; b++) {
      const buf = buses[BUS_IDS[b]];
      for (let i = 0; i < endFade; i++) {
        const u = i / Math.max(1, endFade - 1);
        const g = 0.5 * (1 + cos(PI * u));
        buf.l[startIdx + i] *= g * g;
        buf.r[startIdx + i] *= g * g;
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

/**
 * Comfort v2 gain-only deterministic self-correction (§2.8).
 *
 * Rules:
 *  - Section or bus gain trims ONLY, strictly bounded to `+-1.5 dB` (`+-150 cdB`) per pass
 *  - NEVER touches EQ (`lowShelfDb`, `snapBellDb`, `airShelfDb`)
 *  - NEVER touches hero cue gains (`impactGain`, `snapGain`, `airGain`, `riserGain`)
 *  - Caller must reject the pass if `maxGrDb` increases
 */
export function computeComfortCorrectionMovesV2(
  gate: MusicGateResult,
  state: ComfortMixStateV2,
  pass: number,
): MixPlanCorrection[] {
  const moves: MixPlanCorrection[] = [];
  const failedIds = new Set(gate.checks.filter((c) => !c.ok).map((c) => c.id));
  const step = (deltaCdB: number): number =>
    clamp(Math.round(deltaCdB), -COMFORT_CORRECTION_STEP_MAX_CDB, COMFORT_CORRECTION_STEP_MAX_CDB);

  // Drop vs theme / pre-drop early spike contrast: adjust pre-drop sections cleanly toward target contrast
  if (failedIds.has('L1') || failedIds.has('L2') || failedIds.has('L8') || failedIds.has('L17')) {
    const prevTheme = state.themeTrimCdB;
    const prevBuild = state.buildTrimCdB;
    const contrastTooHigh =
      failedIds.has('L8') &&
      !failedIds.has('L1') &&
      !failedIds.has('L2') &&
      !failedIds.has('L17') &&
      (gate.tierL.metrics.sectionContrastLu ?? 0) > 5.0;
    const delta = step(contrastTooHigh ? 120 : -120);
    state.themeTrimCdB = clamp(state.themeTrimCdB + delta, -450, 300);
    state.buildTrimCdB = clamp(state.buildTrimCdB + delta, -450, 300);
    if (state.themeTrimCdB !== prevTheme || state.buildTrimCdB !== prevBuild) {
      moves.push({
        pass,
        move: `section_contrast_trim:theme=${state.themeTrimCdB}cdB,build=${state.buildTrimCdB}cdB`,
      });
    }
  }

  // Spread400 window adjustment using gentle section trim
  if (failedIds.has('L7')) {
    const spread = gate.tierL.metrics.spread400Db;
    const prevHush = state.hushTrimCdB;
    const prevTheme = state.themeTrimCdB;
    if (spread < 7) {
      state.hushTrimCdB = clamp(state.hushTrimCdB + step(-100), -300, 300);
    } else if (spread > 14) {
      state.hushTrimCdB = clamp(state.hushTrimCdB + step(150), -300, 450);
      state.themeTrimCdB = clamp(state.themeTrimCdB + step(100), -450, 300);
    }
    if (state.hushTrimCdB !== prevHush || state.themeTrimCdB !== prevTheme) {
      moves.push({
        pass,
        move: `section_spread_trim:hush=${state.hushTrimCdB}cdB,theme=${state.themeTrimCdB}cdB`,
      });
    }
  }

  // Active stream budget (L3): gently trim verb/foley buses only
  if (failedIds.has('L3')) {
    const prevVerb = state.verbTrimCdB;
    const prevFoley = state.foleyTrimCdB;
    const delta = step(-150);
    state.verbTrimCdB = clamp(state.verbTrimCdB + delta, -450, 0);
    state.foleyTrimCdB = clamp(state.foleyTrimCdB + delta, -450, 0);
    if (state.verbTrimCdB !== prevVerb || state.foleyTrimCdB !== prevFoley) {
      moves.push({
        pass,
        move: `bus_stream_trim:verb=${state.verbTrimCdB}cdB,foley=${state.foleyTrimCdB}cdB`,
      });
    }
  }

  // Ending level check (L19): gently trim outro section
  if (failedIds.has('L19')) {
    const prevOutro = state.outroTrimCdB;
    state.outroTrimCdB = clamp(state.outroTrimCdB + step(-150), -450, 0);
    if (state.outroTrimCdB !== prevOutro) {
      moves.push({
        pass,
        move: `outro_tail_trim:outro=${state.outroTrimCdB}cdB`,
      });
    }
  }

  return moves;
}
