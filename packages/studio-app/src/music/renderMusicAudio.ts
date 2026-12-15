/**
 * End-to-end Sakugra Music Audio Render Pipeline (`renderMusicAudio.ts`).
 *
 * Orchestrates:
 *   Score -> compileScore (V1) -> vault-backed Registries & S2 Hero Cues ->
 *   renderRenderGraph (V2) -> bounded 3-pass self-correction -> masterChainV2 (V3, master + social) ->
 *   bar Merkle tree & measured AV timeline -> Gate 9 runMusicGate + Sight Plate (V4) ->
 *   Receipt 1.1.0 creation & verification.
 *
 * Pure deterministic arithmetic (`detMath` / `Xoshiro128` only). Zero AI samples.
 */
import {
  BUS_IDS,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  STANDALONE_COMPOSER_VERSION,
  canonicalJson,
  clamp,
  createMusicReceipt,
  exp,
  resolveComfortTargets as resolveContractComfortTargets,
  sha256Hex,
  spqToBpmMilli,
  tickToSampleFromMap,
  utf8,
  validateTimeline,
  verifyMusicReceipt,
  verifyProvenanceReceipt,
  type BusId,
  type MixPlan,
  type MixPlanCorrection,
  type ProvenanceAssetEntry,
  type RenderGraph,
  type SakugraMusicReceipt,
  type Score,
  type SonicComfortTargets,
  type Timeline,
  type TimelineStemRender,
} from '@sakugra/contracts';
import {
  renderRenderGraph,
  type RenderGraphResult,
} from '../../../sfx-foley/src/music/engine/graph/renderGraph.ts';
import type { StereoFloat64Buffer } from '../../../sfx-foley/src/music/engine/graph/mixBuses.ts';
import {
  computeBarMerkleTree,
  hashCanonicalPcm24,
  type BarMerkleTree,
} from '../../../sfx-foley/src/music/engine/graph/pcmHash.ts';
import { encodeWav24Stereo } from '../../../sfx-foley/src/music/engine/graph/wav24.ts';
import {
  masterChainV2,
  stemNullTestDbfs,
  type MasterChainV2Result,
} from '../../../sfx-foley/src/music/engine/master/chainV2.ts';
import {
  masterComfortV3,
  type MasterComfortV3Result,
} from '../../../sfx-foley/src/music/engine/master/comfortMaster.ts';
import {
  runMusicGate,
  type MusicGateResult,
  type MusicGateStemInput,
} from '../../../../tools/sakugra-gate/src/musicGate.ts';
import { barToTick, compileNoteContext, compileScore, type CompiledScoreResult } from './compile/index.ts';
import { attachMeasuredSignals } from './timeline/index.ts';
import {
  DEFAULT_HERO_CUE_KNOBS,
  buildMusicRegistries,
  synthesizeScoreHeroCues,
} from './burinSoundRig.ts';
import { synthesizeScoreHeroCuesV2 } from './heroCueRigV2.ts';
import {
  COMFORT_SECTION_RAMP_MS,
  applyUniformBusTonalEqV2,
  buildBusSoftClipConfigV2,
  buildComfortMixPlanV2,
  buildConfiguredBusesV2,
  cloneComfortMixStateV2,
  computeComfortCorrectionMovesV2,
  createDefaultComfortMixStateV2,
  enforceVacuumsAndResumV2,
  type ComfortEqMovesDb,
  type ComfortMixStateV2,
} from './mixContourV2.ts';
import {
  DEFAULT_TONAL_STATE,
  applyUniformBusTonalEq,
  buildConfiguredBuses,
  buildProvenanceMetadata,
  buildTunedMixPlan,
  computeNextCorrectionMoves,
  enforceVacuumsAndResum,
  isComfortV2Score,
  measurePerFrameBusRms,
  type TonalCorrectionState,
} from './musicMixHelpers.ts';
import { loadVaultAudioAssets } from './wavReader.ts';
import {
  checkMelodicSimilarity,
  type SimilarityCorpusEntry,
  type SimilarityGateResult,
} from './lint/similarityGate.ts';

export interface RenderMusicAudioOptions {
  /** Optional explicit repo root containing `vault/index.json`. */
  readonly repoRoot?: string;
  /** Optional bundle ID for the 1.1.0 provenance receipt. */
  readonly bundleId?: string;
  /** Maximum deterministic self-correction passes (default `3`, capped at `3` per Plan §6.2). */
  readonly maxCorrectionPasses?: number;
  /** Render the Copperplate `acoustic_sight_plate.png` (default `true`). */
  readonly renderSightPlate?: boolean;
  /** Custom title rendered on `acoustic_sight_plate.png`. */
  readonly sightPlateTitle?: string;
  /** Optional repeat PCM SHA-256 to actively verify Tier T7. */
  readonly repeatPcmSha256?: string;
  /** Additional external assets (e.g. MP4s) to include in Receipt 1.1.0 when finalizing AV output. */
  readonly extraReceiptAssets?: readonly ProvenanceAssetEntry[];
  /** Optional skip of strict S0-S3 lint failure throw (for negative testing only). */
  readonly allowLintWarnings?: boolean;
  /** Optional symbolic melodic similarity corpus (published cues / prior scores). */
  readonly similarityCorpus?: readonly SimilarityCorpusEntry[];
  /** Explicit override for Signal Chain v3 comfort mode (`undefined` auto-selects on `composerVersion !== '0.1.0'`). */
  readonly comfortV2?: boolean;
  /** Throw an Error if Gate 9 fails (defaults `true` for `0.2.0` when `allowLintWarnings !== true`, `false` for `0.1.0`). */
  readonly throwOnGateFailure?: boolean;
  /** Skip WAV encoding, bar Merkle tree, social master pass, and sight-plate PNG for fast LUFS/GR/L8/L17 preflight. */
  readonly dryRun?: boolean;
}

export interface ComfortMasterMetrics {
  readonly staticGainDb: number;
  readonly glueMeanGrDb: number;
  readonly glueMaxGrDb: number;
  readonly maxShortTermLufs: number;
  readonly maxMomentaryLufs: number;
  readonly plrDb: number;
}

export interface RenderedStemOutput {
  readonly bus: BusId;
  readonly path: string;
  readonly l: Float64Array;
  readonly r: Float64Array;
  readonly wav24: Uint8Array;
  readonly pcmSha256: string;
  readonly wavSha256: string;
}

export interface RenderMusicAudioResult {
  readonly score: Score;
  readonly scoreSha256: string;
  readonly compiled: CompiledScoreResult;
  readonly mixPlan: MixPlan;
  readonly graph: RenderGraph;
  readonly premaster: StereoFloat64Buffer;
  readonly buses: Record<BusId, StereoFloat64Buffer>;
  readonly stems: readonly RenderedStemOutput[];
  readonly master: MasterChainV2Result;
  readonly social: MasterChainV2Result;
  readonly stemNullDbfs: number;
  readonly merkle: BarMerkleTree;
  readonly barBoundaries: readonly number[];
  readonly timeline: Timeline;
  readonly gate: MusicGateResult;
  readonly receipt: SakugraMusicReceipt;
  readonly receiptAssets: readonly ProvenanceAssetEntry[];
  readonly similarity?: SimilarityGateResult;
  readonly eqMovesDb?: ComfortEqMovesDb;
  readonly comfortMetrics?: ComfortMasterMetrics;
}

function evalTensionAtSample(score: Score, totalSamples: number, sample: number): number {
  const pts = score.tension;
  if (pts.length === 0) return 0.5;
  const posPermille = (clamp(sample, 0, Math.max(1, totalSamples)) * 1000) / Math.max(1, totalSamples);
  if (posPermille <= pts[0][0]) return pts[0][1] / 1000;
  for (let i = 1; i < pts.length; i++) {
    if (posPermille <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const span = x1 - x0;
      if (span <= 0) return y1 / 1000;
      return (y0 + ((y1 - y0) * (posPermille - x0)) / span) / 1000;
    }
  }
  return pts[pts.length - 1][1] / 1000;
}

/** Build exact bar-start sample offsets `[bar0, bar1, ..., totalSamples]` for the bar Merkle tree. */
export function computeScoreBarBoundaries(score: Score, totalSamples: number): number[] {
  const totalBars = score.song.sections.reduce(
    (acc, sec) => Math.max(acc, sec.startBar + sec.bars),
    0,
  );
  const bounds: number[] = [];
  for (let b = 0; b < totalBars; b++) {
    const tick = barToTick(score.meter, b);
    bounds.push(clamp(tickToSampleFromMap(score.tempo, tick), 0, totalSamples));
  }
  bounds.push(totalSamples);
  return bounds;
}

function extractMusicalNonPercOnsetsSec(score: Score, graph: RenderGraph): number[] {
  const trackMeta = new Map(score.song.tracks.map((t) => [t.id, t]));
  const rawSec: number[] = [];
  for (let i = 0; i < graph.tracks.length; i++) {
    const tr = graph.tracks[i];
    const meta = trackMeta.get(tr.id);
    if (!meta) continue;
    if (meta.role === 'perc' || meta.role === 'bed' || meta.ostinato) continue;
    if (
      meta.mixRole === 'kick' ||
      meta.mixRole === 'snare' ||
      meta.mixRole === 'hats' ||
      meta.mixRole === 'pad' ||
      meta.mixRole === 'room'
    ) {
      continue;
    }
    for (let n = 0; n < tr.notes.length; n++) {
      rawSec.push(tr.notes[n].start / SAMPLE_RATE);
    }
  }
  rawSec.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (let i = 0; i < rawSec.length; i++) {
    if (deduped.length === 0 || rawSec[i] - deduped[deduped.length - 1] >= 0.02) {
      deduped.push(rawSec[i]);
    }
  }
  return deduped;
}

function resolveScoreBpm(score: Score): number {
  const spq = score.tempo[0]?.spq;
  if (!spq || spq[0] <= 0 || spq[1] <= 0) return 120;
  return spqToBpmMilli(spq) / 1000;
}

function resolveComfortTargets(score: Score, mixPlan: MixPlan): SonicComfortTargets {
  return resolveContractComfortTargets(mixPlan.profile, score.sonic.cartridge);
}

/**
 * Compile, render, master, gate-verify, and receipt-seal a Sakugra Music `Score` end-to-end.
 */
export function renderMusicAudio(
  score: Score,
  options: RenderMusicAudioOptions = {},
): RenderMusicAudioResult {
  const vaultAssets = loadVaultAudioAssets(options.repoRoot);
  const compiled = compileScore(score);

  if (!options.allowLintWarnings && !compiled.lints.ok) {
    const msgs = compiled.lints.issues.map((i) => `${i.code}: ${i.message}`).join('; ');
    throw new Error(`renderMusicAudio: Score failed S0-S3 lints: ${msgs}`);
  }
  if (!compiled.pullSheet.ok) {
    throw new Error(
      `renderMusicAudio: Pull-sheet failed (vaultPct=${compiled.pullSheet.vaultPct}%, ok=${String(compiled.pullSheet.ok)})`,
    );
  }

  const totalFrames = score.clock.totalFrames;
  const totalSamples = totalFrames * SAMPLES_PER_FRAME;
  if (compiled.graph.length !== totalSamples) {
    throw new Error(
      `renderMusicAudio: graph length ${compiled.graph.length} !== expected ${totalSamples} (${totalFrames} * 800)`,
    );
  }

  const useComfortV2 = score.sonic.cartridge === 'S-rave' || isComfortV2Score(score, options.comfortV2);
  const isStandalone = score.composerVersion === STANDALONE_COMPOSER_VERSION;
  const registries = useComfortV2
    ? buildMusicRegistries(score, vaultAssets, true)
    : buildMusicRegistries(score, vaultAssets);
  const noteCtx = compileNoteContext(score, (at) => evalTensionAtSample(score, totalSamples, at));

  const nonPercOnsetsSec = extractMusicalNonPercOnsetsSec(score, compiled.graph);
  const dryRun = options.dryRun === true;
  const wantPlate = !dryRun && options.renderSightPlate !== false;
  const maxPasses = clamp(Math.round(options.maxCorrectionPasses ?? 3), 0, 3);
  const corrections: MixPlanCorrection[] = [];

  let currentGraph: RenderGraph = compiled.graph;
  let currentMixPlan: MixPlan = compiled.mixPlan;
  let rendered!: RenderGraphResult;
  let premaster!: StereoFloat64Buffer;
  let master!: MasterChainV2Result;
  let social!: MasterChainV2Result;
  let gate!: MusicGateResult;
  let eqMovesDb: ComfortEqMovesDb | undefined;
  let comfortMetrics: ComfortMasterMetrics | undefined;

  const evalGate = (
    busStems: readonly MusicGateStemInput[],
    renderSightPlate: boolean,
  ): MusicGateResult =>
    runMusicGate({
      left: master.l,
      right: master.r,
      sampleRate: SAMPLE_RATE,
      expectedFrames: totalFrames,
      profile: currentMixPlan.profile,
      exportProfile: 'master',
      mixPlan: currentMixPlan,
      pcmSha256: master.pcmSha256,
      repeatPcmSha256: options.repeatPcmSha256,
      stems: busStems,
      premaster: { left: premaster.l, right: premaster.r },
      pullSheet: { vaultPct: compiled.pullSheet.vaultPct, ok: compiled.pullSheet.ok },
      score,
      nonPercOnsetsSec,
      limiterGrDb: {
        maxDb: master.metrics.maxGrDb,
        p95Db: master.metrics.p95GrDb,
        traceDb: master.metrics.limiterGrPerFrameDb,
      },
      ...(useComfortV2
        ? {
            gateVersion: 2 as const,
            eqMovesDb: eqMovesDb
              ? [eqMovesDb.lowShelfDb, eqMovesDb.snapBellDb, eqMovesDb.airShelfDb]
              : [0, 0, 0],
          }
        : { gateVersion: 1 as const }),
      renderSightPlate,
      sightPlateTitle: options.sightPlateTitle ?? `${score.id} (${currentMixPlan.profile})`,
    });

  if (!useComfortV2) {
    // Legacy v1 path (`score.composerVersion === '0.1.0'`): 100% byte-identical
    const state: TonalCorrectionState = {
      ...DEFAULT_TONAL_STATE,
      heroKnobs: { ...DEFAULT_HERO_CUE_KNOBS },
    };

    for (let pass = 0; pass <= maxPasses; pass++) {
      currentGraph = {
        ...compiled.graph,
        buses: buildConfiguredBuses(compiled.graph.buses, state),
      };
      currentMixPlan = buildTunedMixPlan(score, compiled.mixPlan, state, corrections);

      rendered = renderRenderGraph(currentGraph, {
        instruments: registries.instruments,
        effects: registries.effects,
        patches: registries.patches,
        mixPlan: currentMixPlan,
        noteCtx,
      });

      const heroCues = synthesizeScoreHeroCues(score, totalSamples, vaultAssets, state.heroKnobs);
      for (let i = 0; i < totalSamples; i++) {
        rendered.buses.foley.l[i] += heroCues.foleyL[i];
        rendered.buses.foley.r[i] += heroCues.foleyR[i];
        rendered.buses.verb.l[i] += heroCues.verbL[i];
        rendered.buses.verb.r[i] += heroCues.verbR[i];
      }

      applyUniformBusTonalEq(rendered.buses, state);
      premaster = enforceVacuumsAndResum(rendered.buses, currentMixPlan.declaredSilences);

      master = masterChainV2(premaster, {
        sampleRate: SAMPLE_RATE,
        profile: 'master',
        targetLufs: currentMixPlan.master.targetLufsCenti / 100,
        ceilingDbtp: currentMixPlan.master.ceilingCdBtp / 100,
        monoBelowHz: currentMixPlan.master.monoBelowHz,
        bits: 24,
        seed: score.seed,
      });

      const busStemsForGate: MusicGateStemInput[] = BUS_IDS.map((busId) => ({
        id: busId,
        bus: busId,
        left: rendered.buses[busId].l,
        right: rendered.buses[busId].r,
      }));

      const isFinalPass = pass === maxPasses;
      gate = evalGate(busStemsForGate, isFinalPass ? wantPlate : false);

      if (gate.pass) {
        if (!isFinalPass && wantPlate) {
          gate = evalGate(busStemsForGate, true);
        }
        break;
      }

      if (pass < maxPasses) {
        const moves = computeNextCorrectionMoves(gate, state, pass + 1);
        if (moves.length === 0) {
          if (wantPlate) {
            gate = evalGate(busStemsForGate, true);
          }
          break;
        }
        corrections.push(...moves);
      }
    }

    social = dryRun
      ? { ...master, wav24: new Uint8Array(0) }
      : masterChainV2(premaster, {
          sampleRate: SAMPLE_RATE,
          profile: 'social',
          targetLufs: currentMixPlan.master.targetLufsCenti / 100,
          ceilingDbtp: currentMixPlan.master.deliveryCeilingCdBtp / 100,
          monoBelowHz: currentMixPlan.master.monoBelowHz,
          socialLowpassHz: 16_000,
          bits: 24,
          seed: score.seed,
        });
  } else {
    // Signal Chain v3 Comfort path (`score.composerVersion >= '0.2.0'` or `options.comfortV2 === true`)
    const targets = resolveComfortTargets(score, compiled.mixPlan);
    const bpm = resolveScoreBpm(score);
    const stateV2: ComfortMixStateV2 = createDefaultComfortMixStateV2();
    const heroV2 = synthesizeScoreHeroCuesV2(score, totalSamples, vaultAssets);
    const busSoftClip = buildBusSoftClipConfigV2(targets);

    interface PassSnapshot {
      readonly graph: RenderGraph;
      readonly mixPlan: MixPlan;
      readonly rendered: RenderGraphResult;
      readonly premaster: StereoFloat64Buffer;
      readonly comfortResult: MasterComfortV3Result;
      readonly eqMovesDb: ComfortEqMovesDb;
      readonly gate: MusicGateResult;
      readonly stateV2: ComfortMixStateV2;
      readonly correctionCount: number;
    }

    let prevSnap: PassSnapshot | null = null;
    let comfortMaster!: MasterComfortV3Result;

    for (let pass = 0; pass <= maxPasses; pass++) {
      const buses = buildConfiguredBusesV2(compiled.graph.buses, stateV2);
      currentGraph = {
        ...compiled.graph,
        chainVersion: 3,
        buses: isStandalone ? buses.map((b) => ({ ...b, sendToVerbCdB: null })) : buses,
      };
      currentMixPlan = buildComfortMixPlanV2(score, compiled.mixPlan, stateV2, corrections, targets);

      rendered = renderRenderGraph(currentGraph, {
        instruments: registries.instruments,
        effects: registries.effects,
        patches: registries.patches,
        mixPlan: currentMixPlan,
        noteCtx,
        postBusInjects: heroV2.postBusInjects,
        sectionRampMs: COMFORT_SECTION_RAMP_MS,
        busSoftClip,
      });

      const eqApplied = applyUniformBusTonalEqV2(rendered.buses, stateV2);
      eqMovesDb = eqApplied.eqMovesDb;
      premaster = enforceVacuumsAndResumV2(rendered.buses, currentMixPlan.declaredSilences);

      comfortMaster = masterComfortV3(premaster, {
        targets,
        profile: 'master',
        bpm,
        ceilingDbtp: currentMixPlan.master.ceilingCdBtp / 100,
        monoBelowHz: currentMixPlan.master.monoBelowHz,
        bits: 24,
        seed: score.seed,
      });
      master = comfortMaster;

      // Reject any candidate gain move that materially raises limiter maxGrDb (§2.8)
      if (
        pass > 0 &&
        prevSnap &&
        comfortMaster.metrics.maxGrDb >
          Math.max(targets.limiterMaxGrDb * 0.45, prevSnap.comfortResult.metrics.maxGrDb + 0.05)
      ) {
        currentGraph = prevSnap.graph;
        currentMixPlan = prevSnap.mixPlan;
        rendered = prevSnap.rendered;
        premaster = prevSnap.premaster;
        comfortMaster = prevSnap.comfortResult;
        master = comfortMaster;
        eqMovesDb = prevSnap.eqMovesDb;
        gate = prevSnap.gate;
        Object.assign(stateV2, prevSnap.stateV2);
        corrections.length = prevSnap.correctionCount;
        if (wantPlate && !gate.plate) {
          const restoredStems: MusicGateStemInput[] = BUS_IDS.map((busId) => ({
            id: busId,
            bus: busId,
            left: rendered.buses[busId].l,
            right: rendered.buses[busId].r,
          }));
          gate = evalGate(restoredStems, true);
        }
        break;
      }

      const busStemsForGate: MusicGateStemInput[] = BUS_IDS.map((busId) => ({
        id: busId,
        bus: busId,
        left: rendered.buses[busId].l,
        right: rendered.buses[busId].r,
      }));

      const isFinalPass = pass === maxPasses;
      gate = evalGate(busStemsForGate, isFinalPass ? wantPlate : false);

      if (gate.pass) {
        if (!isFinalPass && wantPlate) {
          gate = evalGate(busStemsForGate, true);
        }
        break;
      }

      if (pass < maxPasses) {
        prevSnap = {
          graph: currentGraph,
          mixPlan: currentMixPlan,
          rendered,
          premaster,
          comfortResult: comfortMaster,
          eqMovesDb,
          gate,
          stateV2: cloneComfortMixStateV2(stateV2),
          correctionCount: corrections.length,
        };
        const moves = computeComfortCorrectionMovesV2(gate, stateV2, pass + 1);
        if (moves.length === 0) {
          if (wantPlate) {
            gate = evalGate(busStemsForGate, true);
          }
          break;
        }
        corrections.push(...moves);
      }
    }

    comfortMetrics = {
      staticGainDb: comfortMaster.staticGainDb,
      glueMeanGrDb: comfortMaster.glueMeanGrDb,
      glueMaxGrDb: comfortMaster.glueMaxGrDb,
      maxShortTermLufs: comfortMaster.maxShortTermLufs,
      maxMomentaryLufs: comfortMaster.maxMomentaryLufs,
      plrDb: comfortMaster.plrDb,
    };

    social = dryRun
      ? { ...master, wav24: new Uint8Array(0) }
      : masterComfortV3(premaster, {
          targets,
          profile: 'social',
          bpm,
          ceilingDbtp: currentMixPlan.master.deliveryCeilingCdBtp / 100,
          monoBelowHz: currentMixPlan.master.monoBelowHz,
          socialLowpassHz: 16_000,
          bits: 24,
          seed: score.seed,
        });
  }

  const shouldThrowOnGate = options.throwOnGateFailure ?? (useComfortV2 && !options.allowLintWarnings);
  if (shouldThrowOnGate && !gate.pass) {
    const failSummary = gate.checks
      .filter((c) => !c.ok)
      .map((c) => `${c.id} (${c.name}: got ${String(c.value)}, want ${c.want})`)
      .join('; ');
    throw new Error(`renderMusicAudio: Gate 9 failed: ${failSummary}`);
  }

  const zeroHash = '0'.repeat(64);
  const stems: RenderedStemOutput[] = BUS_IDS.map((busId) => {
    const buf = rendered.buses[busId];
    if (dryRun) {
      return {
        bus: busId,
        path: `stems/${busId}.wav`,
        l: buf.l,
        r: buf.r,
        wav24: new Uint8Array(0),
        pcmSha256: zeroHash,
        wavSha256: zeroHash,
      };
    }
    const wav24 = encodeWav24Stereo(buf.l, buf.r, SAMPLE_RATE);
    const pcmSha256 = hashCanonicalPcm24(buf.l, buf.r, SAMPLE_RATE);
    const wavSha256 = sha256Hex(wav24);
    return {
      bus: busId,
      path: `stems/${busId}.wav`,
      l: buf.l,
      r: buf.r,
      wav24,
      pcmSha256,
      wavSha256,
    };
  });

  const stemNullDbfs = stemNullTestDbfs(
    BUS_IDS.map((b) => rendered.buses[b]),
    premaster,
  );
  const barBoundaries = dryRun ? [] : computeScoreBarBoundaries(score, totalSamples);
  const merkle: BarMerkleTree = dryRun
    ? { chunk: 'bar', leaves: [], root: zeroHash }
    : computeBarMerkleTree(rendered.buses, barBoundaries, SAMPLE_RATE);

  const provenanceMeta = buildProvenanceMetadata(score, compiled, vaultAssets, useComfortV2);
  const measuredRms = measurePerFrameBusRms(rendered.buses, totalFrames);
  const timelineStems: TimelineStemRender[] = stems.map((s) => ({
    bus: s.bus,
    path: s.path,
    pcmSha256: s.pcmSha256,
  }));

  const timeline = attachMeasuredSignals(
    compiled.timelineDraft,
    measuredRms,
    {
      master: {
        path: 'master_48k24.wav',
        pcmSha256: master.pcmSha256,
        lufsCenti: Math.round(master.metrics.lufsI * 100),
        truePeakCdBtp: Math.round(master.metrics.truePeakDbtp * 100),
      },
      stems: timelineStems,
    },
    {
      chunk: 'bar',
      leaves: merkle.leaves.length,
      root: merkle.root,
    },
    provenanceMeta.timelineAssets,
  );

  const tlErrors = validateTimeline(timeline);
  if (tlErrors.length > 0) {
    throw new Error(`renderMusicAudio: finalized timeline invalid: ${tlErrors.join('; ')}`);
  }

  const scoreBytes = utf8(`${canonicalJson(score)}\n`);
  const timelineBytes = utf8(`${canonicalJson(timeline)}\n`);
  const receiptAssets: ProvenanceAssetEntry[] = [
    {
      path: 'score.json',
      bytes: scoreBytes.byteLength,
      sha256: sha256Hex(scoreBytes),
      format: 'json',
    },
    {
      path: 'timeline.avtl.json',
      bytes: timelineBytes.byteLength,
      sha256: sha256Hex(timelineBytes),
      format: 'json',
    },
    {
      path: 'master_48k24.wav',
      bytes: master.wav24.byteLength,
      sha256: sha256Hex(master.wav24),
      format: 'wav',
    },
    ...stems.map(
      (s): ProvenanceAssetEntry => ({
        path: s.path,
        bytes: s.wav24.byteLength,
        sha256: s.wavSha256,
        format: 'wav',
      }),
    ),
    ...(gate.plate
      ? [
          {
            path: 'acoustic_sight_plate.png',
            bytes: gate.plate.png.byteLength,
            sha256: sha256Hex(gate.plate.png),
            dimensions: [gate.plate.width, gate.plate.height] as const,
            format: 'png' as const,
          },
        ]
      : []),
    ...(options.extraReceiptAssets ?? []),
  ];

  const similarity =
    options.similarityCorpus !== undefined
      ? checkMelodicSimilarity(score, options.similarityCorpus)
      : undefined;

  const receipt = createMusicReceipt({
    bundleId: options.bundleId ?? `${score.id}-${score.seed}`,
    seed: score.seed,
    projectSalt: score.salt,
    engineBuild: {
      composer: score.composerVersion,
      engine: currentGraph.engineVersion,
      chain: currentGraph.chainVersion,
    },
    authorship: {
      composition: score.authorship,
      human_inputs: [...score.takes],
    },
    styleCartridges: [...score.sonic.visual, score.sonic.cartridge],
    kernels: useComfortV2
      ? [
          'burin_nocturne_b07_copperplate',
          'warm_felt_piano_v2',
          'warm_pad_v2',
          'warm_unison_v2',
          'warm_bass_v2',
          'exciter_modal_damped_v2',
          'atelier_kit_v2',
          ...(isStandalone ? [] : ['small_stone_chamber_reverb']),
          'comfort_master_v3',
          'glue_comp',
          'tape_warmth_adaa',
        ]
      : [
          'burin_nocturne_b07_copperplate',
          'p1_felt_piano',
          'p1_glass_pad_modulated',
          'exciter_modal_armillary_ring',
          'atelier_kit_drum_synth',
          'small_stone_chamber_reverb',
          'master_chain_v2',
        ],
    assets: receiptAssets,
    audio: {
      score_sha256: compiled.scoreSha256,
      master: {
        pcm_sha256: master.pcmSha256,
        pcm_format: 's24le',
        lufs_i: Math.round(master.metrics.lufsI * 100) / 100,
        true_peak_dbtp: Math.round(master.metrics.truePeakDbtp * 100) / 100,
      },
      instruments: provenanceMeta.instruments,
      dsp: provenanceMeta.dsp,
      pull_sheet: {
        vault_pct: compiled.pullSheet.vaultPct,
        ok: compiled.pullSheet.ok,
      },
      merkle: {
        chunk: 'bar',
        root: merkle.root,
      },
      similarity: { result: similarity ? similarity.result : 'not_run' },
    },
    computeMode: 'cpu_exact',
    renderBackend: 'sakugra-music-float64-cpu',
    crossVendorBitExact: true,
  });

  const musicReceiptErrs = verifyMusicReceipt(receipt);
  const provReceiptErrs = verifyProvenanceReceipt(receipt);
  if (musicReceiptErrs.length > 0 || provReceiptErrs.length > 0) {
    throw new Error(
      `renderMusicAudio: receipt verification failed: ${[...musicReceiptErrs, ...provReceiptErrs].join('; ')}`,
    );
  }

  return {
    score,
    scoreSha256: compiled.scoreSha256,
    compiled,
    mixPlan: currentMixPlan,
    graph: currentGraph,
    premaster,
    buses: rendered.buses,
    stems,
    master,
    social,
    stemNullDbfs,
    merkle,
    barBoundaries,
    timeline,
    gate,
    receipt,
    receiptAssets,
    ...(similarity ? { similarity } : {}),
    ...(eqMovesDb ? { eqMovesDb } : {}),
    ...(comfortMetrics ? { comfortMetrics } : {}),
  };
}

/**
 * Deterministic localized lookahead peak limiter for foley-overlaid masters.
 * Only attenuates within the smooth attack/release window around overshoots
 * (`max(|L|, |R|) > ceiling`), keeping gain `=== 1.0` everywhere else.
 */
export function applyLocalizedOverlayCeiling(
  left: Float64Array,
  right: Float64Array,
  ceiling: number,
  sampleRate: number = SAMPLE_RATE,
): StereoFloat64Buffer {
  const n = Math.min(left.length, right.length);
  const outL = Float64Array.from(left.subarray(0, n));
  const outR = Float64Array.from(right.subarray(0, n));
  if (n === 0 || ceiling <= 0) return { l: outL, r: outR };

  let maxPk = 0;
  for (let i = 0; i < n; i++) {
    const pk = Math.max(Math.abs(outL[i]), Math.abs(outR[i]));
    if (pk > maxPk) maxPk = pk;
  }
  if (maxPk <= ceiling) return { l: outL, r: outR };

  const need = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const pk = Math.max(Math.abs(outL[i]), Math.abs(outR[i]));
    need[i] = pk > ceiling ? ceiling / pk : 1;
  }

  const holdHalf = Math.max(1, Math.round(0.00075 * sampleRate));
  const g = new Float64Array(n);
  const dq = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n + holdHalf; i++) {
    if (i < n) {
      const v = need[i];
      while (tail > head && need[dq[tail - 1]] >= v) tail--;
      dq[tail++] = i;
    }
    const outIdx = i - holdHalf;
    if (outIdx >= 0) {
      const lo = outIdx - holdHalf;
      while (head < tail && dq[head] < lo) head++;
      g[outIdx] = need[dq[head]];
    }
  }

  const attCoeff = exp(-1000 / (2 * sampleRate));
  const relCoeff = exp(-1000 / (25 * sampleRate));
  for (let i = n - 2; i >= 0; i--) {
    const cand = 1 - (1 - g[i + 1]) * attCoeff;
    if (cand < g[i]) g[i] = cand < 1 - 1e-5 ? cand : 1;
  }
  for (let i = 1; i < n; i++) {
    const cand = 1 - (1 - g[i - 1]) * relCoeff;
    if (cand < g[i]) g[i] = cand < 1 - 1e-5 ? cand : 1;
  }

  for (let i = 0; i < n; i++) {
    const gi = g[i];
    if (gi < 1) {
      outL[i] *= gi;
      outR[i] *= gi;
    }
  }
  return { l: outL, r: outR };
}

/**
 * Overlay deterministic Zero-AI foley buffers onto a rendered music master, apply localized peak ceiling +
 * Gate 9 re-audit on the final sum, and re-seal the music provenance receipt against the final WAV & plate.
 */
export function sealFoleyOverlayMaster(
  base: RenderMusicAudioResult,
  input: {
    readonly foleyLeft: Float64Array;
    readonly foleyRight: Float64Array;
    readonly sightPlateTitle: string;
    readonly ceilingLin?: number;
  },
): RenderMusicAudioResult {
  const n = base.master.l.length;
  let ceiling = input.ceilingLin ?? 0.886;
  const rawL = new Float64Array(n);
  const rawR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawL[i] = base.master.l[i] + input.foleyLeft[i];
    rawR[i] = base.master.r[i] + input.foleyRight[i];
  }

  const buses = { ...base.buses };
  const premaster = { l: Float64Array.from(base.premaster.l), r: Float64Array.from(base.premaster.r) };
  const fl = Float64Array.from(base.buses.foley.l);
  const fr = Float64Array.from(base.buses.foley.r);
  for (let i = 0; i < n; i++) {
    fl[i] += input.foleyLeft[i];
    fr[i] += input.foleyRight[i];
    premaster.l[i] += input.foleyLeft[i];
    premaster.r[i] += input.foleyRight[i];
  }
  buses.foley = { l: fl, r: fr };
  const stems: MusicGateStemInput[] = BUS_IDS.map((id) => ({ id, bus: id, left: buses[id].l, right: buses[id].r }));

  let mixed = applyLocalizedOverlayCeiling(rawL, rawR, ceiling);
  let pcmSha256 = hashCanonicalPcm24(mixed.l, mixed.r, SAMPLE_RATE);
  const runOverlayGate = (renderSightPlate: boolean): MusicGateResult =>
    runMusicGate({
      left: mixed.l,
      right: mixed.r,
      sampleRate: SAMPLE_RATE,
      expectedFrames: base.score.clock.totalFrames,
      profile: base.mixPlan.profile,
      exportProfile: 'master',
      mixPlan: base.mixPlan,
      pcmSha256,
      stems,
      premaster: { left: premaster.l, right: premaster.r },
      pullSheet: { vaultPct: base.compiled.pullSheet.vaultPct, ok: base.compiled.pullSheet.ok },
      score: base.score,
      limiterGrDb: {
        maxDb: base.master.metrics.maxGrDb,
        p95Db: base.master.metrics.p95GrDb,
        traceDb: base.master.metrics.limiterGrPerFrameDb,
      },
      gateVersion: 2,
      eqMovesDb: base.eqMovesDb
        ? [base.eqMovesDb.lowShelfDb, base.eqMovesDb.snapBellDb, base.eqMovesDb.airShelfDb]
        : [0, 0, 0],
      renderSightPlate,
      sightPlateTitle: input.sightPlateTitle,
    });

  let gate = base.gate;
  for (let pass = 0; ; pass++) {
    if (pass > 0) {
      mixed = applyLocalizedOverlayCeiling(rawL, rawR, ceiling);
      pcmSha256 = hashCanonicalPcm24(mixed.l, mixed.r, SAMPLE_RATE);
    }
    gate = runOverlayGate(false);
    if (gate.pass || pass >= 6 || !gate.failures.some((f) => f.startsWith('T2'))) break;
    ceiling *= 0.966;
  }
  gate = runOverlayGate(true);

  const wav24 = encodeWav24Stereo(mixed.l, mixed.r, SAMPLE_RATE);
  const wavSha256 = sha256Hex(wav24);
  const receiptAssets: ProvenanceAssetEntry[] = base.receiptAssets.map((a) => {
    if (a.path === 'master_48k24.wav') return { ...a, bytes: wav24.byteLength, sha256: wavSha256 };
    if (a.path === 'acoustic_sight_plate.png' && gate.plate) {
      return {
        ...a,
        bytes: gate.plate.png.byteLength,
        sha256: sha256Hex(gate.plate.png),
        dimensions: [gate.plate.width, gate.plate.height] as const,
      };
    }
    return a;
  });
  if (gate.plate && !receiptAssets.some((a) => a.path === 'acoustic_sight_plate.png')) {
    receiptAssets.push({
      path: 'acoustic_sight_plate.png',
      bytes: gate.plate.png.byteLength,
      sha256: sha256Hex(gate.plate.png),
      dimensions: [gate.plate.width, gate.plate.height] as const,
      format: 'png',
    });
  }

  const receipt = createMusicReceipt({
    bundleId: base.receipt.bundle_id,
    seed: base.receipt.seed,
    projectSalt: base.receipt.project_salt,
    engineBuild: base.receipt.engine_build,
    authorship: base.receipt.authorship,
    styleCartridges: [...base.receipt.style_cartridges],
    kernels: [...base.receipt.kernels, 'mechanical_foley_overlay_dsp'],
    assets: receiptAssets,
    audio: {
      ...base.receipt.audio,
      master: {
        ...base.receipt.audio.master,
        pcm_sha256: pcmSha256,
        lufs_i: Math.round(gate.tierT.metrics.integratedLufs * 100) / 100,
        true_peak_dbtp: Math.round(gate.tierT.metrics.truePeakDbtp * 100) / 100,
      },
    },
    computeMode: 'cpu_exact',
    renderBackend: 'sakugra-music-float64-cpu',
    crossVendorBitExact: true,
  });

  const musicReceiptErrs = verifyMusicReceipt(receipt);
  const provReceiptErrs = verifyProvenanceReceipt(receipt);
  if (musicReceiptErrs.length > 0 || provReceiptErrs.length > 0) {
    throw new Error(`sealFoleyOverlayMaster: receipt verification failed: ${[...musicReceiptErrs, ...provReceiptErrs].join('; ')}`);
  }

  return {
    ...base,
    buses,
    premaster,
    gate,
    receipt,
    receiptAssets,
    master: { ...base.master, l: mixed.l, r: mixed.r, wav24, pcmSha256 },
  };
}
