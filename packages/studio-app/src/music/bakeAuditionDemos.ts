/**
 * Deterministic 6-Cartridge Audition Demo Baker (`bakeAuditionDemos.ts`).
 *
 * Composes and renders 15-second (900-frame, 720,000-sample) golden demos for all six
 * Sakugra sonic cartridges (`S-A1`, `S-B1`, `S-C1`, `S-D1`, `S-E1`, `S-F1`) into
 * `--out <dir>` (default `out/music_demos_v2/`) with:
 *   - `<slug>/master_48k24.wav`
 *   - `<slug>/acoustic_sight_plate.png`
 *   - `<slug>/score.json`
 *   - `<slug>/score.mid` (SMF Type 1)
 *   - `<slug>/loop_markers.json` (`sakugra.loops/1`)
 *   - `<slug>/receipt.json` (Receipt 1.1.0 with cross-cartridge symbolic similarity check)
 *   - `ab/<slug>_before.wav` & `ab/<slug>_after.wav` (loudness-matched by attenuating ONLY the louder file)
 *   - `ab/s_c1_v1groove_v2mix.wav` (S-C1 v1 rhythm + v2 comfort mix/master)
 *   - `ab/s_f1_pocket_off.wav` (S-F1 v2 with `usePocket: false`)
 *   - `manifest.json` & `COMPARE.md` (measured Before -> After table across all 6 packs)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  SAMPLE_RATE,
  canonicalJson,
  log,
  pow,
  type Score,
} from '@sakugra/contracts';
import { encodeWav24Stereo } from '../../../sfx-foley/src/music/engine/graph/wav24.ts';
import { runMusicGate } from '../../../../tools/sakugra-gate/src/musicGate.ts';
import { composeScore } from './compose/index.ts';
import { composeStandaloneScore, STANDALONE_DEFAULT_FRAMES, STANDALONE_MOODS } from './compose/standalone.ts';
import { encodeScoreToMidi } from './exportMidi.ts';
import { buildSimilarityCorpusEntry, type SimilarityCorpusEntry } from './lint/similarityGate.ts';
import { buildLoopableSectionMarkers, serializeLoopableSectionMap } from './loopMarkers.ts';
import { DEFAULT_TONAL_STATE } from './musicMixHelpers.ts';
import { renderMusicAudio } from './renderMusicAudio.ts';
import { readPcmWavFile } from './wavReader.ts';

const LN10 = 2.302585092994046;
const db10 = (p: number): number => (p > 1e-30 ? (10 * log(p)) / LN10 : -120);
const round2 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : -120);

export interface AuditionDemoSpec {
  readonly cartridgeId: string;
  readonly slug: string;
  readonly visualCartridgeId: string;
  readonly arc: string;
  readonly seed: number;
  readonly salt: string;
  readonly totalFrames: number;
}

export const AUDITION_DEMO_SPECS: readonly AuditionDemoSpec[] = [
  {
    cartridgeId: 'S-A1',
    slug: 's_a1_chrome_halo',
    visualCartridgeId: 'A01',
    arc: 'chrome light climbs, shimmer breaks open',
    seed: 2101,
    salt: 'p2_golden_s_a1_chrome_halo_00001',
    totalFrames: 900,
  },
  {
    cartridgeId: 'S-B1',
    slug: 's_b1_burin_felt',
    visualCartridgeId: 'B07',
    arc: 'ink dries, breath held, bell breaks',
    seed: 2207,
    salt: 'p2_golden_s_b1_burin_felt_000001',
    totalFrames: 900,
  },
  {
    cartridgeId: 'S-C1',
    slug: 's_c1_phosphor_break',
    visualCartridgeId: 'C11',
    arc: 'scanline snaps, pulse drops, signal surges',
    seed: 2311,
    salt: 'p2_golden_s_c1_phosphor_brk_0001',
    totalFrames: 900,
  },
  {
    cartridgeId: 'S-D1',
    slug: 's_d1_noir_widescreen',
    visualCartridgeId: 'D16',
    arc: 'wide frame darkens, swell holds, steel strikes',
    seed: 2416,
    salt: 'p2_golden_s_d1_noir_wide_0000001',
    totalFrames: 900,
  },
  {
    cartridgeId: 'S-E1',
    slug: 's_e1_liminal_hush',
    visualCartridgeId: 'E21',
    arc: 'hush draws inward, celesta blooms in mist',
    seed: 2521,
    salt: 'p2_golden_s_e1_liminal_hush_0001',
    totalFrames: 900,
  },
  {
    cartridgeId: 'S-F1',
    slug: 's_f1_gilded_grid',
    visualCartridgeId: 'F28',
    arc: 'gilded grid turns, brass plate rings',
    seed: 2628,
    salt: 'p2_golden_s_f1_gilded_grid_00001',
    totalFrames: 900,
  },
];

export interface MeasuredPackMetrics {
  readonly lufsI: number;
  readonly maxShortTermLufs: number;
  readonly maxMomentaryLufs: number;
  readonly truePeakDbtp: number;
  readonly plrDb: number;
  readonly maxGrDb: number;
  readonly p95GrDb: number;
  readonly spread400Db: number;
  readonly dropVsThemeLu: number;
  readonly dropOverPreDropLu: number;
  readonly deepest250msDbfs: number;
  readonly end250msDbfs: number;
  readonly eqMovesDb: {
    readonly lowShelfDb: number;
    readonly snapBellDb: number;
    readonly airShelfDb: number;
  };
  readonly gateV2Pass: boolean;
  readonly gateV2Failures: readonly string[];
}

export interface AuditionDemoSummary {
  readonly cartridgeId: string;
  readonly slug: string;
  readonly visualCartridgeId: string;
  readonly dir: string;
  readonly scoreSha256: string;
  readonly pcmSha256: string;
  readonly merkleRoot: string;
  readonly lufsI: number;
  readonly truePeakDbtp: number;
  readonly spread400Db: number;
  readonly sonicNegativeSpacePct: number;
  readonly tierTOk: boolean;
  readonly tierLOk: boolean;
  readonly similarityResult: 'no_match_in_corpus' | 'review' | 'not_run';
  readonly vaultPct: number;
  readonly midiBytes: number;
  readonly loopSections: number;
  readonly metricsV2: MeasuredPackMetrics;
  readonly metricsV1?: MeasuredPackMetrics;
  readonly abMatchTargetLufs?: number;
}

const V1_PRESET_EQ: Readonly<Record<string, { lowShelfDb: number; snapBellDb: number; airShelfDb: number }>> = {
  'S-A1': { lowShelfDb: -3.0, snapBellDb: 1.5, airShelfDb: 8.8 },
  'S-B1': { lowShelfDb: -1.4, snapBellDb: 3.4, airShelfDb: 7.5 },
  'S-C1': { lowShelfDb: -1.5, snapBellDb: 1.2, airShelfDb: 2.0 },
  'S-D1': { lowShelfDb: -0.6, snapBellDb: 10.5, airShelfDb: 16.5 },
  'S-E1': { lowShelfDb: -1.0, snapBellDb: 2.5, airShelfDb: 19.8 },
  'S-F1': { lowShelfDb: -0.6, snapBellDb: 4.5, airShelfDb: 11.5 },
};

/** Compute deepest interior 250 ms stereo RMS (dBFS) excluding declared vacuum windows. */
export function measureDeepestInterior250msDbfs(
  left: Float64Array,
  right: Float64Array,
  declaredSilences: readonly (readonly [number, number])[],
  sr: number = SAMPLE_RATE,
): number {
  const n = Math.min(left.length, right.length);
  const win = Math.round(0.25 * sr);
  const hop = Math.round(0.05 * sr);
  if (n < win) return -120;

  const pPre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    pPre[i + 1] = pPre[i] + 0.5 * (left[i] * left[i] + right[i] * right[i]);
  }

  // Interior span: 0.5 s after start through 0.75 s before end (inside active music body)
  const startMin = Math.min(n - win, Math.round(0.5 * sr));
  const endMax = Math.max(startMin + win, n - Math.round(0.75 * sr));
  const pad = Math.round(0.05 * sr);

  let deepest = Infinity;
  for (let a = startMin; a + win <= endMax; a += hop) {
    const b = a + win;
    let overlapsVac = false;
    for (let k = 0; k < declaredSilences.length; k++) {
      const vs = declaredSilences[k][0] - pad;
      const ve = declaredSilences[k][1] + pad;
      if (a < ve && b > vs) {
        overlapsVac = true;
        break;
      }
    }
    if (overlapsVac) continue;
    const p = Math.max(0, pPre[b] - pPre[a]) / win;
    const db = db10(p);
    if (db < deepest) deepest = db;
  }
  return round2(Number.isFinite(deepest) ? deepest : -120);
}

function scaleStereoWav24(left: Float64Array, right: Float64Array, gainDb: number): Uint8Array {
  const n = Math.min(left.length, right.length);
  const g = gainDb >= -0.001 ? 1.0 : pow(10, gainDb / 20);
  if (g === 1.0) {
    return encodeWav24Stereo(left, right, SAMPLE_RATE);
  }
  const sl = new Float64Array(n);
  const sr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    sl[i] = left[i] * g;
    sr[i] = right[i] * g;
  }
  return encodeWav24Stereo(sl, sr, SAMPLE_RATE);
}

function parseV1EqMoves(
  cartridgeId: string,
  corrections: readonly { readonly move: string }[],
): { lowShelfDb: number; snapBellDb: number; airShelfDb: number } {
  const base = V1_PRESET_EQ[cartridgeId] ?? {
    lowShelfDb: DEFAULT_TONAL_STATE.lowShelfDb,
    snapBellDb: DEFAULT_TONAL_STATE.snapBellDb,
    airShelfDb: DEFAULT_TONAL_STATE.airShelfDb,
  };
  let lowShelfDb = base.lowShelfDb;
  let snapBellDb = base.snapBellDb;
  let airShelfDb = base.airShelfDb;
  for (const c of corrections) {
    const mLow = /low_shelf_180hz:(-?\d+(?:\.\d+)?)dB/.exec(c.move);
    if (mLow) lowShelfDb = Number(mLow[1]);
    const mSnap = /snap_bell_3500hz:(-?\d+(?:\.\d+)?)dB/.exec(c.move);
    if (mSnap) snapBellDb = Number(mSnap[1]);
    const mAir = /air_shelf_9500hz:(-?\d+(?:\.\d+)?)dB/.exec(c.move);
    if (mAir) airShelfDb = Number(mAir[1]);
  }
  return {
    lowShelfDb: round2(lowShelfDb),
    snapBellDb: round2(snapBellDb),
    airShelfDb: round2(airShelfDb),
  };
}

function measureV1Pack(
  spec: AuditionDemoSpec,
  beforeRoot: string,
  repoRoot: string | undefined,
): { readonly metrics: MeasuredPackMetrics; readonly left: Float64Array; readonly right: Float64Array } | null {
  const v1Dir = join(beforeRoot, spec.slug);
  const wavPath = join(v1Dir, 'master_48k24.wav');
  const scorePath = join(v1Dir, 'score.json');
  if (!existsSync(wavPath) || !existsSync(scorePath)) return null;

  const wav = readPcmWavFile(wavPath);
  const v1Score = JSON.parse(readFileSync(scorePath, 'utf8')) as Score;
  // Re-render v1 0.1.0 score to recover exact limiter maxGrDb, p95GrDb, and EQ moves (not logged in v1 manifest)
  const v1Rendered = renderMusicAudio(v1Score, {
    repoRoot,
    comfortV2: false,
    renderSightPlate: false,
    throwOnGateFailure: false,
  });
  const eqMovesDb = parseV1EqMoves(spec.cartridgeId, v1Rendered.mixPlan.corrections);
  const v2GateOnV1 = runMusicGate({
    left: wav.left,
    right: wav.right,
    sampleRate: wav.sampleRate,
    expectedFrames: v1Score.clock.totalFrames,
    profile: v1Rendered.mixPlan.profile,
    exportProfile: 'master',
    mixPlan: v1Rendered.mixPlan,
    score: v1Score,
    limiterGrDb: {
      maxDb: v1Rendered.master.metrics.maxGrDb,
      p95Db: v1Rendered.master.metrics.p95GrDb,
    },
    eqMovesDb: [eqMovesDb.lowShelfDb, eqMovesDb.snapBellDb, eqMovesDb.airShelfDb],
    gateVersion: 2,
    renderSightPlate: false,
  });

  const tm = v2GateOnV1.tierT.metrics;
  const lm = v2GateOnV1.tierL.metrics;
  const cm = lm.comfort;
  const deepest250msDbfs = measureDeepestInterior250msDbfs(
    wav.left,
    wav.right,
    v1Rendered.mixPlan.declaredSilences,
    wav.sampleRate,
  );

  return {
    left: wav.left,
    right: wav.right,
    metrics: {
      lufsI: round2(tm.integratedLufs),
      maxShortTermLufs: round2(cm?.maxShortTermLufs ?? -120),
      maxMomentaryLufs: round2(cm?.maxMomentaryLufs ?? lm.momentaryMaxLufs),
      truePeakDbtp: round2(tm.truePeakDbtp),
      plrDb: round2(tm.truePeakDbtp - tm.integratedLufs),
      maxGrDb: round2(v1Rendered.master.metrics.maxGrDb),
      p95GrDb: round2(v1Rendered.master.metrics.p95GrDb),
      spread400Db: round2(lm.spread400Db),
      dropVsThemeLu: round2(lm.sectionContrastLu),
      dropOverPreDropLu: round2(cm?.dropOverPreDropLu ?? 0),
      deepest250msDbfs,
      end250msDbfs: round2(cm?.final250msRmsDbfs ?? -120),
      eqMovesDb,
      gateV2Pass: v2GateOnV1.pass,
      gateV2Failures: v2GateOnV1.checks.filter((c) => !c.ok && c.tier !== 'A').map((c) => c.id),
    },
  };
}

function fmtEq(eq: { lowShelfDb: number; snapBellDb: number; airShelfDb: number }): string {
  return `${eq.lowShelfDb}/${eq.snapBellDb}/${eq.airShelfDb}`;
}

function buildCompareMarkdown(
  summaries: readonly AuditionDemoSummary[],
  extras: {
    readonly sc1V1GrooveV2Mix: { readonly lufsI: number; readonly maxGrDb: number; readonly gateV2Pass: boolean };
    readonly sf1PocketOff: { readonly lufsI: number; readonly maxGrDb: number; readonly gateV2Pass: boolean; readonly pcmSha256: string };
  },
): string {
  const lines: string[] = [
    '# Sakugra Music v2 Audition Comparison (`out/music_demos` vs `out/music_demos_v2`)',
    '',
    'All metrics below are measured directly from rendered 48 kHz / 24-bit PCM masters.',
    'Loudness-matched A/B WAV pairs live in `ab/<slug>_before.wav` and `ab/<slug>_after.wav`',
    '(ONLY the louder file of each pair is attenuated to match integrated LUFS so louder never wins by default).',
    '',
    '## Measured Before -> After Table (All 6 Packs)',
    '',
    '| Pack | LUFS-I (v1 -> v2) | STmax (v1 -> v2) | Mmax (v1 -> v2) | TP dBTP (v1 -> v2) | PLR dB (v1 -> v2) | Max GR dB (v1 -> v2) | P95 GR dB (v1 -> v2) | Spread400 dB (v1 -> v2) | Drop-Theme LU (v1 -> v2) | Drop-Pre1s LU (v1 -> v2) | Deepest 250ms dBFS (v1 -> v2) | End 250ms dBFS (v1 -> v2) | EQ Low/Snap/Air dB (v1 -> v2) | Gate v2 (v1 -> v2) |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];

  for (const s of summaries) {
    const b = s.metricsV1;
    const a = s.metricsV2;
    const cell = (v1Val: string | number | undefined, v2Val: string | number): string =>
      v1Val !== undefined ? `${v1Val} -> ${v2Val}` : `n/a -> ${v2Val}`;
    lines.push(
      `| ${s.cartridgeId} | ${cell(b?.lufsI, a.lufsI)} | ${cell(b?.maxShortTermLufs, a.maxShortTermLufs)} | ${cell(b?.maxMomentaryLufs, a.maxMomentaryLufs)} | ${cell(b?.truePeakDbtp, a.truePeakDbtp)} | ${cell(b?.plrDb, a.plrDb)} | ${cell(b?.maxGrDb, a.maxGrDb)} | ${cell(b?.p95GrDb, a.p95GrDb)} | ${cell(b?.spread400Db, a.spread400Db)} | ${cell(b?.dropVsThemeLu, a.dropVsThemeLu)} | ${cell(b?.dropOverPreDropLu, a.dropOverPreDropLu)} | ${cell(b?.deepest250msDbfs, a.deepest250msDbfs)} | ${cell(b?.end250msDbfs, a.end250msDbfs)} | ${cell(b ? fmtEq(b.eqMovesDb) : undefined, fmtEq(a.eqMovesDb))} | ${cell(b ? (b.gateV2Pass ? 'PASS' : `FAIL (${b.gateV2Failures.join(',')})`) : undefined, a.gateV2Pass ? 'PASS' : `FAIL (${a.gateV2Failures.join(',')})`)} |`,
    );
  }

  lines.push(
    '',
    '## Special Diagnostic Audition Renders (`ab/`)',
    '',
    `- \`ab/s_c1_v1groove_v2mix.wav\`: S-C1 v1 (\`0.1.0\`) score rendered through v2 comfort mix/master (LUFS-I=${extras.sc1V1GrooveV2Mix.lufsI}, maxGR=${extras.sc1V1GrooveV2Mix.maxGrDb} dB, gateV2=${extras.sc1V1GrooveV2Mix.gateV2Pass ? 'PASS' : 'FAIL'}). Isolates rhythm vs mix on Phosphor Break.`,
    `- \`ab/s_f1_pocket_off.wav\`: S-F1 v2 (\`0.2.0\`) with \`usePocket: false\` (LUFS-I=${extras.sf1PocketOff.lufsI}, maxGR=${extras.sf1PocketOff.maxGrDb} dB, gateV2=${extras.sf1PocketOff.gateV2Pass ? 'PASS' : 'FAIL'}, sha256=${extras.sf1PocketOff.pcmSha256.slice(0, 16)}...). Direct microtiming A/B against \`s_f1_gilded_grid/master_48k24.wav\`.`,
    '',
  );

  return `${lines.join('\n')}\n`;
}

export function bakeAllCartridgeDemos(options: {
  readonly outRoot: string;
  readonly repoRoot?: string;
  readonly beforeRoot?: string;
  readonly composerVersion?: '0.1.0' | '0.2.0';
}): readonly AuditionDemoSummary[] {
  const outRoot = resolve(options.outRoot);
  const abDir = join(outRoot, 'ab');
  mkdirSync(outRoot, { recursive: true });
  mkdirSync(abDir, { recursive: true });

  const composerVersion = options.composerVersion ?? '0.2.0';
  const beforeRoot = options.beforeRoot ? resolve(options.beforeRoot) : undefined;

  // Compose all 6 scores first so each pack can be cross-checked against the other 5 via similarityGate.
  const composed = AUDITION_DEMO_SPECS.map((spec) => ({
    spec,
    result: composeScore({
      arc: spec.arc,
      cartridgeId: spec.cartridgeId,
      visualCartridgeIds: [spec.visualCartridgeId],
      totalFrames: spec.totalFrames,
      seed: spec.seed,
      salt: spec.salt,
      composerVersion,
    }),
  }));

  const corpusEntries: SimilarityCorpusEntry[] = composed.map(({ spec, result }) =>
    buildSimilarityCorpusEntry(spec.slug, result.score),
  );

  const summaries: AuditionDemoSummary[] = [];
  for (let i = 0; i < composed.length; i++) {
    const { spec, result } = composed[i];
    const otherCorpus = corpusEntries.filter((_, idx) => idx !== i);
    const rendered = renderMusicAudio(result.score, {
      repoRoot: options.repoRoot,
      bundleId: `${spec.slug}_${spec.seed}`,
      renderSightPlate: true,
      similarityCorpus: otherCorpus,
      throwOnGateFailure: composerVersion === '0.2.0',
    });

    const dir = join(outRoot, spec.slug);
    mkdirSync(dir, { recursive: true });

    const midiBytes = encodeScoreToMidi(result.score);
    const loopMap = buildLoopableSectionMarkers(result.score, rendered.timeline);

    writeFileSync(join(dir, 'master_48k24.wav'), rendered.master.wav24);
    if (rendered.gate.plate) {
      writeFileSync(join(dir, 'acoustic_sight_plate.png'), rendered.gate.plate.png);
    }
    writeFileSync(join(dir, 'score.json'), `${canonicalJson(result.score)}\n`, 'utf8');
    writeFileSync(join(dir, 'score.mid'), midiBytes);
    writeFileSync(join(dir, 'loop_markers.json'), serializeLoopableSectionMap(loopMap), 'utf8');
    writeFileSync(join(dir, 'receipt.json'), `${canonicalJson(rendered.receipt)}\n`, 'utf8');

    const tm = rendered.gate.tierT.metrics;
    const lm = rendered.gate.tierL.metrics;
    const cm = lm.comfort;
    const eqV2 = rendered.eqMovesDb ?? { lowShelfDb: 0, snapBellDb: 0, airShelfDb: 0 };
    const deepest250 = measureDeepestInterior250msDbfs(
      rendered.master.l,
      rendered.master.r,
      rendered.mixPlan.declaredSilences,
      SAMPLE_RATE,
    );

    const metricsV2: MeasuredPackMetrics = {
      lufsI: round2(tm.integratedLufs),
      maxShortTermLufs: round2(cm?.maxShortTermLufs ?? rendered.comfortMetrics?.maxShortTermLufs ?? -120),
      maxMomentaryLufs: round2(cm?.maxMomentaryLufs ?? lm.momentaryMaxLufs),
      truePeakDbtp: round2(tm.truePeakDbtp),
      plrDb: round2(tm.truePeakDbtp - tm.integratedLufs),
      maxGrDb: round2(rendered.master.metrics.maxGrDb),
      p95GrDb: round2(rendered.master.metrics.p95GrDb),
      spread400Db: round2(lm.spread400Db),
      dropVsThemeLu: round2(lm.sectionContrastLu),
      dropOverPreDropLu: round2(cm?.dropOverPreDropLu ?? 0),
      deepest250msDbfs: deepest250,
      end250msDbfs: round2(cm?.final250msRmsDbfs ?? -120),
      eqMovesDb: eqV2,
      gateV2Pass: rendered.gate.pass,
      gateV2Failures: rendered.gate.checks.filter((c) => !c.ok && c.tier !== 'A').map((c) => c.id),
    };

    const v1Data = beforeRoot ? measureV1Pack(spec, beforeRoot, options.repoRoot) : null;
    let abMatchTargetLufs: number | undefined;
    if (v1Data) {
      // Loudness-match A/B pair by attenuating ONLY the louder file down to min(v1Lufs, v2Lufs)
      const targetLufs = Math.min(v1Data.metrics.lufsI, metricsV2.lufsI);
      abMatchTargetLufs = round2(targetLufs);
      const beforeGainDb = targetLufs - v1Data.metrics.lufsI; // <= 0
      const afterGainDb = targetLufs - metricsV2.lufsI; // <= 0
      writeFileSync(join(abDir, `${spec.slug}_before.wav`), scaleStereoWav24(v1Data.left, v1Data.right, beforeGainDb));
      writeFileSync(
        join(abDir, `${spec.slug}_after.wav`),
        scaleStereoWav24(rendered.master.l, rendered.master.r, afterGainDb),
      );
    }

    summaries.push({
      cartridgeId: spec.cartridgeId,
      slug: spec.slug,
      visualCartridgeId: spec.visualCartridgeId,
      dir,
      scoreSha256: rendered.scoreSha256,
      pcmSha256: rendered.master.pcmSha256,
      merkleRoot: rendered.merkle.root,
      lufsI: metricsV2.lufsI,
      truePeakDbtp: metricsV2.truePeakDbtp,
      spread400Db: metricsV2.spread400Db,
      sonicNegativeSpacePct: Math.round(lm.sonicNegativeSpacePct * 10) / 10,
      tierTOk: rendered.gate.tierTPass,
      tierLOk: rendered.gate.tierLPass,
      similarityResult: rendered.receipt.audio.similarity.result,
      vaultPct: rendered.compiled.pullSheet.vaultPct,
      midiBytes: midiBytes.byteLength,
      loopSections: loopMap.loops.length,
      metricsV2,
      ...(v1Data ? { metricsV1: v1Data.metrics, abMatchTargetLufs } : {}),
    });
  }

  // Diagnostic A/B #1 (§5.3 #6): S-C1 v1 groove (`0.1.0`) rendered through v2 comfort mix/master
  const sc1Spec = AUDITION_DEMO_SPECS.find((s) => s.cartridgeId === 'S-C1')!;
  const sc1V1Score = composeScore({
    arc: sc1Spec.arc,
    cartridgeId: sc1Spec.cartridgeId,
    visualCartridgeIds: [sc1Spec.visualCartridgeId],
    totalFrames: sc1Spec.totalFrames,
    seed: sc1Spec.seed,
    salt: sc1Spec.salt,
    composerVersion: '0.1.0',
  }).score;
  const sc1V1GrooveV2Mix = renderMusicAudio(sc1V1Score, {
    repoRoot: options.repoRoot,
    comfortV2: true,
    renderSightPlate: false,
    throwOnGateFailure: false,
  });
  writeFileSync(join(abDir, 's_c1_v1groove_v2mix.wav'), sc1V1GrooveV2Mix.master.wav24);

  // Diagnostic A/B #2 (§5.5 #3): S-F1 v2 (`0.2.0`) with `usePocket: false`
  const sf1Spec = AUDITION_DEMO_SPECS.find((s) => s.cartridgeId === 'S-F1')!;
  const sf1PocketOffScore = composeScore({
    arc: sf1Spec.arc,
    cartridgeId: sf1Spec.cartridgeId,
    visualCartridgeIds: [sf1Spec.visualCartridgeId],
    totalFrames: sf1Spec.totalFrames,
    seed: sf1Spec.seed,
    salt: sf1Spec.salt,
    composerVersion: '0.2.0',
    usePocket: false,
  }).score;
  const sf1PocketOff = renderMusicAudio(sf1PocketOffScore, {
    repoRoot: options.repoRoot,
    comfortV2: true,
    renderSightPlate: false,
    throwOnGateFailure: false,
  });
  writeFileSync(join(abDir, 's_f1_pocket_off.wav'), sf1PocketOff.master.wav24);

  const extras = {
    sc1V1GrooveV2Mix: {
      lufsI: round2(sc1V1GrooveV2Mix.gate.tierT.metrics.integratedLufs),
      maxGrDb: round2(sc1V1GrooveV2Mix.master.metrics.maxGrDb),
      gateV2Pass: sc1V1GrooveV2Mix.gate.pass,
    },
    sf1PocketOff: {
      lufsI: round2(sf1PocketOff.gate.tierT.metrics.integratedLufs),
      maxGrDb: round2(sf1PocketOff.master.metrics.maxGrDb),
      gateV2Pass: sf1PocketOff.gate.pass,
      pcmSha256: sf1PocketOff.master.pcmSha256,
    },
  };

  writeFileSync(
    join(outRoot, 'manifest.json'),
    `${JSON.stringify({ composerVersion, demos: summaries, diagnostics: extras }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(outRoot, 'COMPARE.md'), buildCompareMarkdown(summaries, extras), 'utf8');
  return summaries;
}

/** The three standalone moods at 96 BPM: the default music when no picture sync is asked for. */
export function bakeStandaloneDemos(options: { readonly outRoot: string; readonly repoRoot?: string }) {
  return STANDALONE_MOODS.map((mood, i) => {
    const seed = [2718, 1414, 1415][i];
    const { score } = composeStandaloneScore({
      arc: 'question asked, answered, home again',
      totalFrames: STANDALONE_DEFAULT_FRAMES,
      seed,
      salt: `sakugra-standalone-${mood}`,
      mood,
    });
    const rendered = renderMusicAudio(score, { repoRoot: options.repoRoot, renderSightPlate: true });
    const dir = join(resolve(options.outRoot), `standalone_${mood}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'master_48k24.wav'), rendered.master.wav24);
    if (rendered.gate.plate) writeFileSync(join(dir, 'acoustic_sight_plate.png'), rendered.gate.plate.png);
    writeFileSync(join(dir, 'score.json'), `${canonicalJson(score)}\n`, 'utf8');
    writeFileSync(join(dir, 'score.mid'), encodeScoreToMidi(score));
    writeFileSync(join(dir, 'receipt.json'), `${canonicalJson(rendered.receipt)}\n`, 'utf8');
    return { mood, dir, gatePass: rendered.gate.pass, pcmSha256: rendered.master.pcmSha256 };
  });
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const defaultRepoRoot = resolve(here, '../../../..');
  const args = process.argv.slice(2);
  let outRoot = join(defaultRepoRoot, 'out/music_demos_v2');
  let repoRoot = defaultRepoRoot;
  let beforeRoot: string | undefined = join(defaultRepoRoot, 'out/music_demos');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) {
      outRoot = resolve(args[++i]);
    } else if (args[i] === '--repo-root' && args[i + 1]) {
      repoRoot = resolve(args[++i]);
    } else if (args[i] === '--before' && args[i + 1]) {
      beforeRoot = resolve(args[++i]);
    }
  }
  for (const d of bakeStandaloneDemos({ outRoot, repoRoot })) {
    process.stdout.write(`standalone ${d.mood}: gate=${d.gatePass ? 'PASS' : 'FAIL'} pcm=${d.pcmSha256.slice(0, 16)} ${d.dir}\n`);
  }
  if (args.includes('--standalone-only')) return;
  const summaries = bakeAllCartridgeDemos({ outRoot, repoRoot, beforeRoot });
  for (const s of summaries) {
    const m = s.metricsV2;
    process.stdout.write(
      `${s.cartridgeId} (${s.visualCartridgeId}): T=${s.tierTOk ? 'PASS' : 'FAIL'} L=${s.tierLOk ? 'PASS' : 'FAIL'} ` +
        `LUFS=${m.lufsI} ST=${m.maxShortTermLufs} M=${m.maxMomentaryLufs} TP=${m.truePeakDbtp} PLR=${m.plrDb} ` +
        `maxGR=${m.maxGrDb} p95GR=${m.p95GrDb} spr400=${m.spread400Db} dropTheme=${m.dropVsThemeLu} ` +
        `deep250=${m.deepest250msDbfs} end250=${m.end250msDbfs} vault=${s.vaultPct}%\n`,
    );
  }
}

if (process.argv[1] && /bakeAuditionDemos\.[cm]?[jt]s$/.test(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
