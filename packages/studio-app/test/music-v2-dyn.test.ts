/**
 * Slice 1 (`DYN`) Verification Suite: Signal Chain v3 Dynamics, Comfort Master,
 * Section Contour v2, Hero Cue Rig v2, 0.1.0 Byte Parity, Purity & File Size Caps
 * (`music-v2-dyn.test.ts`).
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SAMPLE_RATE,
  SONIC_COMFORT_TARGETS,
  TAU,
  exp,
  getComfortTargetsForCartridge,
  log,
  pow,
  sin,
  type Score,
} from '@sakugra/contracts';
import {
  applyGlueCompInPlace,
  resolveGlueReleaseMs,
} from '../../sfx-foley/src/music/engine/master/glueComp.ts';
import {
  applyTapeWarmthInPlace,
  tapeWarmthOptionsFromTargets,
} from '../../sfx-foley/src/music/engine/master/tapeWarmth.ts';
import { masterComfortV3 } from '../../sfx-foley/src/music/engine/master/comfortMaster.ts';
import {
  DEFAULT_BURIN_ARC,
  composeScore,
  renderMusicAudio,
} from '../src/music/index.ts';
import { loadVaultAudioAssets } from '../src/music/wavReader.ts';
import { buildMusicRegistries } from '../src/music/burinSoundRig.ts';
import { clampBloomShelfDb } from '../src/music/cartridgeSoundRig.ts';
import {
  HERO_BLOOM_MAX_SHELF_DB,
  synthesizeScoreHeroCuesV2,
} from '../src/music/heroCueRigV2.ts';
import {
  COMFORT_EQ_MAX_ABS_DB,
  COMFORT_SECTION_RAMP_MS,
  SECTION_CONTOUR_V2_DB,
  applyUniformBusTonalEqV2,
  buildBusSoftClipConfigV2,
  buildComfortMixPlanV2,
  computeComfortCorrectionMovesV2,
  createDefaultComfortMixStateV2,
} from '../src/music/mixContourV2.ts';
import { compileScore } from '../src/music/compile/index.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const LN10 = 2.302585092994046;
const linToDbfs = (x: number): number => (x > 1e-12 ? (20 * log(x)) / LN10 : -240);

const SLICE1_FILES = [
  'packages/sfx-foley/src/music/engine/master/glueComp.ts',
  'packages/sfx-foley/src/music/engine/master/tapeWarmth.ts',
  'packages/sfx-foley/src/music/engine/master/comfortMaster.ts',
  'packages/studio-app/src/music/mixContourV2.ts',
  'packages/studio-app/src/music/heroCueRigV2.ts',
  'packages/studio-app/src/music/musicMixHelpers.ts',
  'packages/studio-app/src/music/renderMusicAudio.ts',
  'packages/studio-app/src/music/burinSoundRig.ts',
  'packages/studio-app/src/music/cartridgeSoundRig.ts',
  'packages/studio-app/test/music-v2-dyn.test.ts',
] as const;

const FORBIDDEN_PURITY_RE =
  /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

/** Build a deterministic 15 s synthetic sparse cue (quiet body + drop pulse + sharp peaks). */
function buildSyntheticSparseCue15s(spikeGain = 0.55): { l: Float64Array; r: Float64Array } {
  const sr = SAMPLE_RATE;
  const n = 15 * sr;
  const l = new Float64Array(n);
  const r = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // Sparse musical phrasing: intro (0..2s), theme (2..7s), hush (7..9s), drop (9..13s), outro (13..15s)
    let env = 0.08;
    if (t >= 2 && t < 7) env = 0.14;
    else if (t >= 7 && t < 9) env = 0.05;
    else if (t >= 9 && t < 13) env = 0.24;
    else if (t >= 13) env = 0.08 * exp(-(t - 13) * 1.6);

    const chord =
      0.55 * sin(TAU * 220 * t) +
      0.3 * sin(TAU * 329.63 * t) +
      0.15 * sin(TAU * 440 * t);

    let lVal = chord * env;
    let rVal = chord * env * 0.96;

    // Periodic beat impulses (sharp crest on drop beats to exercise limiter & downward ratchet)
    if (t >= 9 && t < 13) {
      const beatFrac = (t - 9) % 0.5;
      if (beatFrac < 0.04) {
        const hit = spikeGain * exp(-beatFrac / 0.008) * sin(TAU * 180 * beatFrac + 0.3);
        lVal += hit;
        rVal += hit;
      }
    }

    l[i] = lVal;
    r[i] = rVal;
  }
  return { l, r };
}

function buildCartridgeScore(
  cartridgeId: 'S-A1' | 'S-B1' | 'S-C1' | 'S-D1' | 'S-E1' | 'S-F1',
  totalFrames = 900,
): Score {
  const res = composeScore({
    arc: DEFAULT_BURIN_ARC,
    cartridgeId,
    visualCartridgeIds: ['B07'],
    totalFrames,
    seed: 2207,
    salt: `slice1_dyn_test_${cartridgeId.toLowerCase()}_0001`,
    composerVersion: '0.1.0',
  });
  return res.score;
}

describe('Slice 1 (DYN): glueComp, tapeWarmth, and masterComfortV3', () => {
  it('glueComp uses tempo-adaptive release, 100 Hz side-chain HPF, and stays <= 3 dB peak GR', () => {
    expect(resolveGlueReleaseMs(160)).toBe(100);
    expect(resolveGlueReleaseMs(144)).toBe(100);
    expect(resolveGlueReleaseMs(120)).toBe(150);
    expect(resolveGlueReleaseMs(96)).toBe(150);
    expect(resolveGlueReleaseMs(85)).toBe(250);
    expect(resolveGlueReleaseMs(64)).toBe(250);

    // 40 Hz sub-bass tone at -10 dBFS should trigger negligible glue GR thanks to 100 Hz HPF
    const n = SAMPLE_RATE * 2;
    const subL = new Float64Array(n);
    const subR = new Float64Array(n);
    const amp = pow(10, -10 / 20);
    for (let i = 0; i < n; i++) {
      const s = amp * sin((TAU * 40 * i) / SAMPLE_RATE);
      subL[i] = s;
      subR[i] = s;
    }
    const subRes = applyGlueCompInPlace(subL, subR, {
      thresholdDb: -16.5,
      ratio: 1.6,
      bpm: 120,
    });
    expect(subRes.maxGrDb).toBeLessThan(0.5);

    // 440 Hz tone at -10 dBFS (6.5 dB over -16.5 threshold) at 1.6:1 -> ~2.4 dB GR (<= 3 dB)
    const midL = new Float64Array(n);
    const midR = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = amp * sin((TAU * 440 * i) / SAMPLE_RATE);
      midL[i] = s;
      midR[i] = s;
    }
    const midRes = applyGlueCompInPlace(midL, midR, {
      thresholdDb: -16.5,
      ratio: 1.6,
      bpm: 144,
    });
    expect(midRes.maxGrDb).toBeGreaterThan(1.0);
    expect(midRes.maxGrDb).toBeLessThanOrEqual(3.0);
    expect(midRes.gainEnvelope.length).toBe(n);
  });

  it('tapeWarmth ADAA is finite, deterministic, blocks DC, and applies gentle 11 kHz shelf', () => {
    const targets = SONIC_COMFORT_TARGETS['gloss-pulse'];
    const opts = tapeWarmthOptionsFromTargets(targets, SAMPLE_RATE);
    const n = SAMPLE_RATE;
    const makeTone = (): { l: Float64Array; r: Float64Array } => {
      const l = new Float64Array(n);
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const t = i / SAMPLE_RATE;
        l[i] = 0.45 * sin(TAU * 440 * t) + 0.15 * sin(TAU * 13_000 * t);
        r[i] = 0.45 * sin(TAU * 440 * t + 0.2) + 0.15 * sin(TAU * 13_000 * t);
      }
      return { l, r };
    };

    const runA = makeTone();
    const runB = makeTone();
    applyTapeWarmthInPlace(runA.l, runA.r, opts);
    applyTapeWarmthInPlace(runB.l, runB.r, opts);

    let dcSum = 0;
    for (let i = 0; i < n; i++) {
      expect(Number.isFinite(runA.l[i])).toBe(true);
      expect(Number.isFinite(runA.r[i])).toBe(true);
      expect(runA.l[i]).toBe(runB.l[i]);
      expect(runA.r[i]).toBe(runB.r[i]);
      if (i > SAMPLE_RATE / 4) dcSum += runA.l[i];
    }
    expect(Math.abs(dcSum / (n * 0.75))).toBeLessThan(1e-3);
  });

  it('masterComfortV3 keeps sparse 15 s cue within limiterMaxGrDb, glue GR <= 3 dB, and downward-only ratchet', () => {
    const targets = SONIC_COMFORT_TARGETS['engraved-chamber']; // -17 LUFS, maxGrDb 2.5
    const sparse = buildSyntheticSparseCue15s(0.45);
    const res = masterComfortV3(sparse, {
      targets,
      profile: 'master',
      bpm: 96,
      bits: 24,
      seed: 1414,
    });

    expect(res.metrics.maxGrDb).toBeLessThanOrEqual(targets.limiterMaxGrDb + 0.05);
    expect(res.metrics.truePeakDbtp).toBeLessThanOrEqual(-1.0);
    expect(res.glueMaxGrDb).toBeLessThanOrEqual(3.0);
    expect(res.maxShortTermLufs).toBeLessThanOrEqual(targets.maxShortTermLufs + 0.5);
    expect(res.maxMomentaryLufs).toBeLessThanOrEqual(targets.maxMomentaryLufs + 0.5);
    expect(Number.isFinite(res.plrDb)).toBe(true);

    // Deterministic repeat check
    const res2 = masterComfortV3(sparse, {
      targets,
      profile: 'master',
      bpm: 96,
      bits: 24,
      seed: 1414,
    });
    expect(res2.pcmSha256).toBe(res.pcmSha256);

    // Extreme spiky transient cue forces downward-only ratchet (S-E1 has tight 1.5 dB limiterMaxGrDb)
    const hushTargets = SONIC_COMFORT_TARGETS['liminal-hush']; // maxGrDb 1.5
    const spiky = buildSyntheticSparseCue15s(1.6);
    const spikyRes = masterComfortV3(spiky, {
      targets: hushTargets,
      profile: 'master',
      bpm: 80,
      bits: 24,
      seed: 1414,
    });
    expect(spikyRes.ratcheted).toBe(true);
    expect(spikyRes.metrics.maxGrDb).toBeLessThanOrEqual(hushTargets.limiterMaxGrDb + 0.1);
    expect(spikyRes.metrics.truePeakDbtp).toBeLessThanOrEqual(-1.0);

    // Verify ratchet never goes upward: a quiet cue with 0 dB GR never ratchets
    const quietL = new Float64Array(SAMPLE_RATE * 5);
    const quietR = new Float64Array(SAMPLE_RATE * 5);
    for (let i = 0; i < quietL.length; i++) {
      const s = 0.01 * sin((TAU * 330 * i) / SAMPLE_RATE);
      quietL[i] = s;
      quietR[i] = s;
    }
    const quietRes = masterComfortV3({ l: quietL, r: quietR }, {
      targets: hushTargets,
      profile: 'master',
      bpm: 80,
    });
    expect(quietRes.ratcheted).toBe(false);
    expect(quietRes.staticGainDb).toBeLessThanOrEqual(24);
  });
});

describe('Slice 1 (DYN): heroCueRigV2, mixContourV2, and cartridgeSoundRig caps', () => {
  it('heroCueRigV2 calibrates composite impact at -6 +- 1.5 dBFS (S-E1 <= -10 dBFS), riser -16 dBFS, bloom shelves <= +3 dB', () => {
    const vaultAssets = loadVaultAudioAssets(REPO_ROOT);

    const scoreB1 = buildCartridgeScore('S-B1', 900);
    const scoreV2B1: Score = { ...scoreB1, composerVersion: '0.2.0' };
    const totalSamples = scoreV2B1.clock.totalFrames * 800;
    const heroB1 = synthesizeScoreHeroCuesV2(scoreV2B1, totalSamples, vaultAssets);

    expect(heroB1.telemetry.snapEnabled).toBe(true);
    expect(heroB1.telemetry.maxBloomShelfDb).toBeLessThanOrEqual(HERO_BLOOM_MAX_SHELF_DB);
    expect(heroB1.telemetry.compositeImpactPeakDbfs).toBeGreaterThanOrEqual(-7.5);
    expect(heroB1.telemetry.compositeImpactPeakDbfs).toBeLessThanOrEqual(-5.95);
    expect(heroB1.telemetry.riserPeakDbfs).toBeGreaterThanOrEqual(-16.5);
    expect(heroB1.telemetry.riserPeakDbfs).toBeLessThanOrEqual(-15.5);

    const scoreE1 = buildCartridgeScore('S-E1', 900);
    const scoreV2E1: Score = { ...scoreE1, composerVersion: '0.2.0' };
    const heroE1 = synthesizeScoreHeroCuesV2(scoreV2E1, totalSamples, vaultAssets);

    expect(heroE1.telemetry.snapEnabled).toBe(false);
    expect(heroE1.telemetry.compositeImpactPeakDbfs).toBeLessThanOrEqual(-10.0);
    expect(heroE1.telemetry.maxBloomShelfDb).toBeLessThanOrEqual(3.0);

    // Bloom shelf cap helper strictly bounds +14 dB and +8 dB to +3.0 dB on 0.2.0
    expect(clampBloomShelfDb(14.0, true)).toBe(3.0);
    expect(clampBloomShelfDb(8.0, true)).toBe(3.0);
    expect(clampBloomShelfDb(14.0, false)).toBe(14.0);

    // Integrated v2 sound rig wires Atelier Kit v2 (`shelfDb <= +4 dB`, `gain <= 1.0`) and S-F1 FDN damping >= 0.35
    const regE1 = buildMusicRegistries(scoreV2E1, vaultAssets, true);
    const brushPatch = (regE1.patches as ReadonlyMap<string, unknown>).get('brush') as {
      gain: number;
      shelfDb?: number;
      airShelfDb?: number;
    };
    expect(brushPatch.gain).toBeLessThanOrEqual(1.0);
    expect(brushPatch.shelfDb ?? brushPatch.airShelfDb ?? 0).toBeLessThanOrEqual(4.0);

    const scoreV2F1: Score = { ...buildCartridgeScore('S-F1', 900), composerVersion: '0.2.0' };
    const regF1 = buildMusicRegistries(scoreV2F1, vaultAssets, true);
    const airPatch = (regF1.patches as ReadonlyMap<string, unknown>).get('air') as {
      gain: number;
      shelfDb?: number;
      airShelfDb?: number;
    };
    expect(airPatch.shelfDb ?? airPatch.airShelfDb ?? 0).toBeLessThanOrEqual(4.0);
    // Verify S-F1 FDN8 damping >= 0.35 by checking HF decay is darker than legacy 0.1
    const regF1Legacy = buildMusicRegistries({ ...scoreV2F1, composerVersion: '0.1.0' }, vaultAssets, false);
    const impulseLen = SAMPLE_RATE;
    const v2L = new Float64Array(impulseLen);
    const v2R = new Float64Array(impulseLen);
    const v1L = new Float64Array(impulseLen);
    const v1R = new Float64Array(impulseLen);
    v2L[0] = 1;
    v2R[0] = 1;
    v1L[0] = 1;
    v1R[0] = 1;
    const fxV2 = (regF1.effects as ReadonlyMap<string, { process: (l: Float64Array, r: Float64Array, s: unknown) => void }>).get('space:small_stone_chamber')!;
    const fxV1 = (regF1Legacy.effects as ReadonlyMap<string, { process: (l: Float64Array, r: Float64Array, s: unknown) => void }>).get('space:small_stone_chamber')!;
    fxV2.process(v2L, v2R, { kind: 'space:small_stone_chamber', version: 1, params: {} });
    fxV1.process(v1L, v1R, { kind: 'space:small_stone_chamber', version: 1, params: {} });
    // High-frequency proxy (first-difference energy in tail) is strictly lower with damping >= 0.35
    let hfV2 = 0;
    let hfV1 = 0;
    for (let i = 4800; i < impulseLen; i++) {
      const d2 = v2L[i] - v2L[i - 1];
      const d1 = v1L[i] - v1L[i - 1];
      hfV2 += d2 * d2;
      hfV1 += d1 * d1;
    }
    expect(hfV2).toBeLessThan(hfV1);
  });

  it('mixContourV2 enforces exact §2.5 table, 150 ms ramp, zero drum ducking, +-2 dB EQ clamp, and gain-only loop', () => {
    expect(COMFORT_SECTION_RAMP_MS).toBe(150);
    expect(COMFORT_EQ_MAX_ABS_DB).toBe(2.0);
    expect(SECTION_CONTOUR_V2_DB['S-A1']).toMatchObject({
      intro: -4.5, theme: -1.5, build: -2.0, hush: -9.0, drop: 0, outro: -4.0,
    });
    expect(SECTION_CONTOUR_V2_DB['S-C1']).toMatchObject({
      intro: -4.5, theme: -1.5, build: -2.0, hush: -9.0, drop: 0, outro: -4.0,
    });
    expect(SECTION_CONTOUR_V2_DB['S-F1']).toMatchObject({
      intro: -5.0, theme: -2.0, build: -2.5, hush: -9.0, drop: 0, outro: -4.5,
    });
    expect(SECTION_CONTOUR_V2_DB['S-B1']).toMatchObject({
      intro: -6.0, theme: -2.0, build: -2.5, hush: -8.0, drop: 0, outro: -5.0,
    });
    expect(SECTION_CONTOUR_V2_DB['S-D1']).toMatchObject({
      intro: -6.0, theme: -2.5, build: -2.5, hush: -8.0, drop: 0, outro: -5.0,
    });
    expect(SECTION_CONTOUR_V2_DB['S-E1']).toMatchObject({
      intro: -5.0, theme: -1.5, build: -1.5, hush: -6.0, drop: 0, outro: -4.0,
    });

    // Bus soft-clip config: ON for S-A1..S-D1/S-F1, OFF for S-E1
    const clipA1 = buildBusSoftClipConfigV2(getComfortTargetsForCartridge('S-A1'));
    expect(clipA1?.drums?.thresholdDb).toBe(-6.0);
    expect(clipA1?.foley?.thresholdDb).toBe(-4.5);
    expect(buildBusSoftClipConfigV2(getComfortTargetsForCartridge('S-E1'))).toBeUndefined();

    // MixPlan v2: zero drum ducking, music -2 dB / bass -4 dB, whole drop at 0 dB (no 450 ms split!)
    const score = { ...buildCartridgeScore('S-B1', 900), composerVersion: '0.2.0' };
    const compiled = compileScore(score);
    const state = createDefaultComfortMixStateV2();
    expect(state.lowShelfDb).toBe(0);
    expect(state.snapBellDb).toBe(0);
    expect(state.airShelfDb).toBe(0);

    const plan = buildComfortMixPlanV2(
      score,
      compiled.mixPlan,
      state,
      [],
      getComfortTargetsForCartridge('S-B1'),
    );
    expect(plan.ducks.some((d) => d.target === 'drums')).toBe(false);
    expect(plan.ducks.some((d) => d.target === 'music' && d.depthCdB === -200)).toBe(true);
    expect(plan.ducks.some((d) => d.target === 'bass' && d.depthCdB === -400)).toBe(true);
    // Drop sections are NOT split into 450 ms + postDropTrim
    expect(plan.sectionGainCdB.length).toBe(score.song.sections.length);

    // EQ clamp strictly enforces +-2 dB even if caller injects extreme values
    const extremeState = { ...state, lowShelfDb: -12, snapBellDb: 10, airShelfDb: 19 };
    const emptyBuf = () => ({ l: new Float64Array(64), r: new Float64Array(64) });
    const buses = {
      drums: emptyBuf(),
      bass: emptyBuf(),
      music: emptyBuf(),
      foley: emptyBuf(),
      vo: emptyBuf(),
      verb: emptyBuf(),
    };
    const eqRes = applyUniformBusTonalEqV2(buses, extremeState);
    expect(eqRes.eqMovesDb).toEqual({ lowShelfDb: -2, snapBellDb: 2, airShelfDb: 2 });

    // Gain-only correction loop NEVER touches EQ
    const fakeFailGate = {
      pass: false,
      tierTPass: true,
      tierLPass: false,
      failures: ['L8', 'L3', 'L19'],
      checks: [
        { id: 'L8', tier: 'L', name: 'contrast', ok: false, value: 0.5, want: '>= 1.5' },
        { id: 'L3', tier: 'L', name: 'streams', ok: false, value: 4, want: '<= 3' },
        { id: 'L19', tier: 'L', name: 'ending', ok: false, value: -24, want: '<= -36' },
      ],
      tierL: { metrics: { spread400Db: 10 } },
    } as never;
    const moves = computeComfortCorrectionMovesV2(fakeFailGate, state, 1);
    expect(moves.length).toBeGreaterThan(0);
    expect(state.lowShelfDb).toBe(0);
    expect(state.snapBellDb).toBe(0);
    expect(state.airShelfDb).toBe(0);
    expect(Math.abs(state.themeTrimCdB)).toBeLessThanOrEqual(150);
    expect(Math.abs(state.verbTrimCdB)).toBeLessThanOrEqual(150);
    expect(Math.abs(state.outroTrimCdB)).toBeLessThanOrEqual(150);
  });
});

describe('Slice 1 (DYN): Version switch (0.1.0 byte parity & 0.2.0 Signal Chain v3)', () => {
  it('renders composerVersion 0.1.0 through the untouched legacy path and 0.2.0 through Signal Chain v3', () => {
    const score010 = buildCartridgeScore('S-B1', 900);
    expect(score010.composerVersion).toBe('0.1.0');

    const run010A = renderMusicAudio(score010, { maxCorrectionPasses: 0, renderSightPlate: false });
    const run010B = renderMusicAudio(score010, { maxCorrectionPasses: 0, renderSightPlate: false });
    expect(run010A.master.pcmSha256).toBe(run010B.master.pcmSha256);
    expect(run010A.comfortMetrics).toBeUndefined();
    expect(run010A.eqMovesDb).toBeUndefined();
    expect(run010A.stemNullDbfs).toBeLessThanOrEqual(-90);

    // 0.2.0 runs Signal Chain v3 and records comfortMetrics + eqMovesDb
    const score020: Score = { ...score010, composerVersion: '0.2.0' };
    const targetsB1 = getComfortTargetsForCartridge('S-B1');
    const run020 = renderMusicAudio(score020, {
      maxCorrectionPasses: 0,
      renderSightPlate: false,
      throwOnGateFailure: false,
    });
    expect(run020.comfortMetrics).toBeDefined();
    expect(run020.eqMovesDb).toEqual({ lowShelfDb: 0, snapBellDb: 0, airShelfDb: 0 });
    expect(run020.master.metrics.maxGrDb).toBeLessThanOrEqual(targetsB1.limiterMaxGrDb + 0.1);
    expect(run020.master.metrics.truePeakDbtp).toBeLessThanOrEqual(-1.0);
    expect(run020.stemNullDbfs).toBeLessThanOrEqual(-90);
    expect(run020.master.pcmSha256).not.toBe(run010A.master.pcmSha256);

    // Repeat 0.2.0 render is byte-identical
    const run020Repeat = renderMusicAudio(score020, {
      maxCorrectionPasses: 0,
      renderSightPlate: false,
      throwOnGateFailure: false,
    });
    expect(run020Repeat.master.pcmSha256).toBe(run020.master.pcmSha256);
    expect(linToDbfs(1)).toBeCloseTo(0, 6);

    // Default throwOnGateFailure is true for 0.2.0 when gate fails (legacy Gate 9 rejects -17 LUFS comfort master)
    if (!run020.gate.pass) {
      expect(() =>
        renderMusicAudio(score020, {
          maxCorrectionPasses: 0,
          renderSightPlate: false,
        }),
      ).toThrow(/Gate 9 failed/);
    }
  }, 120_000);
});

describe('Slice 1 (DYN): Purity, < 35 KB file size cap, and LF-only endings', () => {
  it('enforces pure detMath, < 35 KB per file (especially burinSoundRig.ts), and LF-only line endings', () => {
    for (const rel of SLICE1_FILES) {
      const abs = join(REPO_ROOT, rel);
      const sizeBytes = statSync(abs).size;
      expect(sizeBytes, `${rel} exceeds 35 KB (${sizeBytes} bytes)`).toBeLessThan(35 * 1024);

      const raw = readFileSync(abs, 'utf8');
      expect(raw.includes('\r\n'), `${rel} contains CRLF`).toBe(false);

      // Pure DSP check on all Slice 1 source files (skip the test file's regex literal)
      if (!rel.endsWith('.test.ts')) {
        const stripped = raw
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/[^\n]*/g, '')
          .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, "''")
          .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '""');
        const matches = stripped.match(FORBIDDEN_PURITY_RE) ?? [];
        expect(matches, `${rel} has forbidden purity tokens: ${matches.join(', ')}`).toEqual([]);
      }
    }
  });
});
