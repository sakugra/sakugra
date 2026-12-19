/**
 * Sakugra v4.1 Cinema Sequencer Slice 2 (`seq-audio`) test suite:
 * 60s & 12s masters (clock, determinism, Gate 9 PASS, bridges, signal coupling),
 * 80/20 Vault pull-sheet blocking, committed failing known-bad fixtures, and file/purity rules.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CINEMA_SEQUENCE_SCHEMA_VERSION,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  TAU,
  VIDEO_FPS,
  Xoshiro128,
  exp,
  frameToSample,
  sin,
  validateCinemaSequenceDoc,
  type CinemaSequenceDoc,
} from '@sakugra/contracts';
import { compileCinemaSequencePcm } from '@sakugra/sfx-foley/cinema-sequence';
import {
  CinemaAudioPullSheetError,
  auditCinemaSequencePullSheet,
  cinemaRulesToSignalDrivers,
  compileCinemaSequenceAudio,
  toSignalCouplingAudioEnvelopes,
} from '../src/film/cinemaSequenceAudioAudit.ts';
import { evaluateSignalDrivers } from '../src/film/signalCoupling.ts';
import { measureAcousticSight } from '../src/mcp/acousticSight.ts';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(THIS_DIR, '..', '..', '..');
const TMP_ROOT = mkdtempSync(join(tmpdir(), 'sakugra-seq-audio-'));

afterAll(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
});

function buildCinemaSequenceFixture(opts: {
  readonly durationFrames: number;
  readonly sonicCartridgeId?: string;
  readonly includeBridges?: boolean;
  readonly includeSoundfont?: boolean;
  readonly pullSheetSpecs?: CinemaSequenceDoc['soundBrief']['pullSheetSpecs'];
}): CinemaSequenceDoc {
  const N = opts.durationFrames;
  const climaxFrame = Math.round(N * 0.7);
  const s1End = Math.round(N * 0.25) - 1;
  const s2End = climaxFrame - 1;
  const s3End = Math.round(N * 0.88) - 1;
  const vacStart = Math.max(10, climaxFrame - 7); // ~117 ms vacuum window
  const riserStart = Math.max(2, vacStart - 78); // 1.3 s riser

  return {
    schema_version: CINEMA_SEQUENCE_SCHEMA_VERSION,
    id: `seq-audio-test-${N}`,
    slug: `seq-audio-test-${N}`,
    title: `Sakugra Sequence Audio ${Math.round(N / VIDEO_FPS)}s`,
    seed: 20261219,
    fps: VIDEO_FPS,
    width: 1280,
    height: 720,
    durationFrames: N,
    aspect: '16:9',
    soundBrief: {
      emotionalArc: 'hushed breath rises to glass release',
      heroSounds: [
        { name: 'Impact Body', vaultAssetId: 'audio.foley.landing_thump', role: 'physical impact body' },
        { name: 'Mono Sub Drop', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'strictly mono sub anchor' },
        { name: 'Riser Brush', vaultAssetId: 'audio.foley.brush_swatter', role: 'reversed anticipation breath' },
      ],
      climaxDropFrame: climaxFrame,
      sonicCartridgeId: opts.sonicCartridgeId ?? 'S-D1',
      gate9Profile: 'cinematic_impact',
      pullSheetSpecs: opts.pullSheetSpecs ?? [
        { need: 'impact:sub_drop' },
        { need: 'foley:landing_thump' },
        { need: 'foley:brush_swatter' },
        { need: 'foley:paper_crumple' },
        { need: 'ir:stone_room' },
        { need: 'music:warm_bass' },
      ],
    },
    beatGrid: {
      bpm: 120,
      timeSigNumerator: 4,
      timeSigDenominator: 4,
      offsetFrames: 0,
      climaxDropFrame: climaxFrame,
    },
    shots: [
      { id: 'shot_act1', label: 'Act I Threshold', act: 'I', fromFrame: 0, toFrame: s1End, source: { backend: 'unified_scene', scene: { subject: 'arch' } }, cartridgeId: 'E23', transition: { kind: 'HARD_CUT' } },
      { id: 'shot_act2', label: 'Act II Ascent', act: 'II', fromFrame: s1End + 1, toFrame: s2End, source: { backend: 'unified_scene', scene: { subject: 'monolith' } }, cartridgeId: 'D16', transition: { kind: 'WHIP_BLUR', durationFrames: 8 } },
      {
        id: 'shot_climax', label: 'Act III Impact Release', act: 'III', fromFrame: s2End + 1, toFrame: s3End,
        source: { backend: 'unified_scene', scene: { subject: 'bust' } }, cartridgeId: 'A01', heroReveal: true,
        camera: { keyframes: [{ frame: 0, pos: [0, 1.4, 4.4], target: [0, 0.8, 0] }, { frame: Math.max(10, s3End - s2End - 8), pos: [0.4, 1.3, 3.2], target: [0, 0.85, 0] }], settleHoldFrames: 6 },
        transition: { kind: 'NEGATIVE_FLASH', durationFrames: 3 },
      },
      { id: 'shot_outro', label: 'Act IV Settle', act: 'IV', fromFrame: s3End + 1, toFrame: N - 1, source: { backend: 'unified_scene', scene: { subject: 'seal' } }, cartridgeId: 'E25', transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 12 } },
    ],
    audioStems: [
      {
        id: 'foley_accent_scratch',
        kind: 'vault_foley',
        vaultAssetId: 'audio.foley.pen_scratch',
        gainDb: -10,
        pan: -0.35,
        startFrame: s1End + 1,
        endFrame: s2End,
        notes: [{ midi: 60, startBeat: Math.round((s1End + 1) / 30), durationBeats: 0.5, velocity: 88 }],
      },
      ...(opts.includeSoundfont
        ? [
            {
              id: 'sf_piano_chords',
              kind: 'soundfont_midi' as const,
              program: 0,
              channel: 0,
              gainDb: -14,
              startFrame: 0,
              endFrame: s1End,
              notes: [
                { midi: 62, startBeat: 0, durationBeats: 3.5, velocity: 72 },
                { midi: 69, startBeat: 0, durationBeats: 3.5, velocity: 68 },
                { midi: 65, startBeat: 4, durationBeats: 3.5, velocity: 74 },
              ],
            },
          ]
        : []),
    ],
    hitMarkers: [
      { id: 'mk_cut1', frame: s1End + 1, kind: 'style_swap_kick', gainDb: -4, communicates: 'scene shifts into rising momentum' },
      { id: 'mk_riser', frame: riserStart, kind: 'riser', riserMs: 1300, communicates: 'tension coils toward breaking point' },
      { id: 'mk_vac', frame: vacStart, kind: 'silence_vacuum', vacuumMs: 120, communicates: 'breath freezes before the strike' },
      { id: 'mk_climax', frame: climaxFrame, kind: 'hero_impact', vacuumMs: 120, bloomMs: 2400, communicates: 'the decisive release lands' },
      { id: 'mk_outro_thunk', frame: s3End + 1, kind: 'print_thunk', gainDb: -5, communicates: 'final proof plate stamps home' },
    ],
    audioBridges: opts.includeBridges === false
      ? []
      : [
          { shotId: 'shot_act1', kind: 'l_cut', offsetFrames: 24, stemRef: 'audio.foley.paper_crumple' },
          { shotId: 'shot_outro', kind: 'j_cut', offsetFrames: 24, stemRef: 'audio.foley.brush_swatter' },
        ],
    signalCoupling: [
      { id: 'sig_sub_bloom', source: 'sub_bass', target: 'bloom', gain: 0.65, bias: 0.1 },
      { id: 'sig_tr_rim', source: 'transient', target: 'rim_light', gain: 0.85, threshold: 0.15 },
      { id: 'sig_rms_ink', source: 'rms', target: 'ink_weight', gain: 0.5, bias: 0.2 },
      { id: 'sig_bp_cam', source: 'beat_phase', target: 'camera_impulse', gain: 0.3 },
    ],
  };
}

function windowRms(l: Float32Array, r: Float32Array, startFrame: number, endFrame: number): number {
  const s0 = frameToSample(startFrame);
  const s1 = frameToSample(endFrame);
  let acc = 0;
  const count = Math.max(1, s1 - s0);
  for (let i = s0; i < s1; i++) {
    acc += l[i] * l[i] + r[i] * r[i];
  }
  return Math.sqrt(acc / (2 * count));
}

describe('Sakugra v4.1 Cinema Sequence Audio Compiler & Gate 9 Audit (Slice 2)', () => {
  it('compiles 60s (3600f) and 12s (720f) masters with exact clock, bit-exact hash, Gate 9 PASS, bridges, and signal coupling', async () => {
    const doc60 = buildCinemaSequenceFixture({ durationFrames: 3600, sonicCartridgeId: 'S-D1', includeBridges: true });
    expect(validateCinemaSequenceDoc(doc60)).toMatchObject({ ok: true, errors: [] });

    const out60 = join(TMP_ROOT, 'master-60s');
    const res60 = await compileCinemaSequenceAudio(doc60, { outDir: out60, repoRoot: REPO_ROOT });

    expect(res60.sampleRate).toBe(SAMPLE_RATE);
    expect(res60.durationFrames).toBe(3600);
    expect(res60.totalSamples).toBe(3600 * SAMPLES_PER_FRAME);
    expect(res60.ai_generated_samples).toBe(0);
    expect(res60.pullSheetOk).toBe(true);
    expect(res60.stagingPct).toBeGreaterThanOrEqual(80);

    // Exact 24-bit stereo WAV byte count = 44-byte header + totalSamples * 6 bytes
    expect(existsSync(res60.wavPath)).toBe(true);
    expect(statSync(res60.wavPath).size).toBe(44 + 3600 * SAMPLES_PER_FRAME * 6);
    expect(res60.sightPlatePath).toBeTruthy();
    expect(existsSync(res60.sightPlatePath!)).toBe(true);
    const pngHead = readFileSync(res60.sightPlatePath!).subarray(0, 4);
    expect([...pngHead]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // Loudness, True Peak, LRA, and Gate 9 full PASS on 60s master
    expect(res60.integratedLufs).toBeGreaterThanOrEqual(-14.6);
    expect(res60.integratedLufs).toBeLessThanOrEqual(-13.4);
    expect(res60.truePeakDbTp).toBeLessThanOrEqual(-1.0);
    expect(res60.lraLu).toBeGreaterThanOrEqual(8.0);
    expect(res60.gate9Failures).toEqual([]);
    expect(res60.gate9Pass).toBe(true);

    // Independent Gate 9 check directly on disk WAV bytes
    const sight60 = measureAcousticSight(new Uint8Array(readFileSync(res60.wavPath)), { gate9Profile: 'cinematic_impact' });
    expect(sight60.pass, `60s Gate 9 failures: ${sight60.failures.join(' | ')}`).toBe(true);
    expect(sight60.sub250Pct).toBeLessThan(65);
    expect(sight60.subSideMidDb).toBeLessThanOrEqual(-24);
    expect(sight60.airSideMidDb).toBeGreaterThanOrEqual(-4);
    expect(sight60.vacuumCount).toBeGreaterThanOrEqual(1);
    expect(sight60.lraLu).toBeGreaterThanOrEqual(8.0);
    expect(sight60.spread400Db).toBeGreaterThanOrEqual(12.0);

    // Fast 12-second (720f) master + SoundFont MIDI stem + bit-exact determinism across two runs
    const doc12 = buildCinemaSequenceFixture({ durationFrames: 720, sonicCartridgeId: 'S-A1', includeBridges: true, includeSoundfont: true });
    expect(validateCinemaSequenceDoc(doc12)).toMatchObject({ ok: true, errors: [] });

    const runA = await compileCinemaSequenceAudio(doc12, { outDir: join(TMP_ROOT, 'master-12s-a'), repoRoot: REPO_ROOT });
    const runB = await compileCinemaSequenceAudio(doc12, { outDir: join(TMP_ROOT, 'master-12s-b'), repoRoot: REPO_ROOT });

    expect(runA.totalSamples).toBe(720 * SAMPLES_PER_FRAME);
    expect(runA.pcmSha256).toBe(runB.pcmSha256);
    expect(runA.wavSha256).toBe(runB.wavSha256);
    expect(runA.integratedLufs).toBeGreaterThanOrEqual(-14.6);
    expect(runA.integratedLufs).toBeLessThanOrEqual(-13.4);
    expect(runA.truePeakDbTp).toBeLessThanOrEqual(-1.0);
    expect(runA.gate9Failures).toEqual([]);
    expect(runA.gate9Pass).toBe(true);

    // L-cut & J-cut audio bridges deterministically alter cross-boundary energy
    const doc12NoBridge = buildCinemaSequenceFixture({ durationFrames: 720, sonicCartridgeId: 'S-A1', includeBridges: false });
    const pcmWith = compileCinemaSequencePcm(buildCinemaSequenceFixture({ durationFrames: 720, sonicCartridgeId: 'S-A1', includeBridges: true }));
    const pcmWithout = compileCinemaSequencePcm(doc12NoBridge);
    expect(pcmWith.pcmSha256).not.toBe(pcmWithout.pcmSha256);

    const cut1Frame = doc12NoBridge.shots[0].toFrame + 1;
    const cut4Frame = doc12NoBridge.shots[3].fromFrame;
    const lCutDiff = Math.abs(
      windowRms(pcmWith.left, pcmWith.right, cut1Frame, cut1Frame + 24)
      - windowRms(pcmWithout.left, pcmWithout.right, cut1Frame, cut1Frame + 24),
    );
    const jCutDiff = Math.abs(
      windowRms(pcmWith.left, pcmWith.right, cut4Frame - 24, cut4Frame)
      - windowRms(pcmWithout.left, pcmWithout.right, cut4Frame - 24, cut4Frame),
    );
    expect(lCutDiff).toBeGreaterThan(1e-4);
    expect(jCutDiff).toBeGreaterThan(1e-4);

    // Per-frame signal envelopes (60 fps, 0..1) + direct integration with `signalCoupling.ts`
    const env = runA.envelopes;
    expect(env.fps).toBe(VIDEO_FPS);
    expect(env.totalFrames).toBe(720);
    for (const lane of [env.subBass, env.transient, env.rms, env.beatPhase]) {
      expect(lane.length).toBe(720);
      let lo = Infinity;
      let hi = -Infinity;
      for (const v of lane) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      expect(hi - lo).toBeGreaterThan(0.5);
    }

    const coupled = toSignalCouplingAudioEnvelopes(env, 'cinema_audio');
    const drivers = cinemaRulesToSignalDrivers(doc12.signalCoupling, 'cinema_audio');
    const climaxHit = evaluateSignalDrivers(drivers, { frame: doc12.beatGrid.climaxDropFrame, audioEnvelopes: coupled });
    const quietIntro = evaluateSignalDrivers(drivers, { frame: 12, audioEnvelopes: coupled });
    expect(climaxHit.length).toBe(4);
    for (const ev of climaxHit) {
      expect(typeof ev.value).toBe('number');
      expect(Number.isFinite(ev.value as number)).toBe(true);
    }
    // Transient rim light triggers cleanly on climax impact vs quiet intro
    expect(climaxHit[1].value as number).toBeGreaterThan(quietIntro[1].value as number);
  }, 60_000);

  it('enforces 80/20 Premade Asset Vault pull-sheet law and blocks < 80%, gaps, and > +-300c impersonation', async () => {
    // Case A: < 80% vault staging (3 vault + 2 bespoke = 60%)
    const lowStagingDoc = buildCinemaSequenceFixture({
      durationFrames: 360,
      pullSheetSpecs: [
        { need: 'impact:sub_drop' },
        { need: 'foley:landing_thump' },
        { need: 'ir:stone_room' },
        { need: 'hero:custom_blade_shimmer', bespoke: true },
        { need: 'hero:custom_glass_choir', bespoke: true },
      ],
    });
    const lowSheet = auditCinemaSequencePullSheet(lowStagingDoc);
    expect(lowSheet.ok).toBe(false);
    expect(lowSheet.stagingPct).toBe(60);
    await expect(compileCinemaSequenceAudio(lowStagingDoc, { outDir: join(TMP_ROOT, 'block-low'), repoRoot: REPO_ROOT }))
      .rejects.toBeInstanceOf(CinemaAudioPullSheetError);

    // Case B: > +-300 cent pitch-shift impersonation (e.g. -1200 cents)
    const widePitchDoc = buildCinemaSequenceFixture({
      durationFrames: 360,
      pullSheetSpecs: [
        { need: 'impact:sub_drop' },
        { need: 'foley:landing_thump' },
        { need: 'ir:stone_room' },
        { need: 'foley:pen_scratch', substitute: 'audio.foley.pen_scratch', pitchCents: -1200 },
      ],
    });
    const pitchSheet = auditCinemaSequencePullSheet(widePitchDoc);
    expect(pitchSheet.ok).toBe(false);
    expect(pitchSheet.rejected.some((r) => r.reason.includes('300'))).toBe(true);
    await expect(compileCinemaSequenceAudio(widePitchDoc, { outDir: join(TMP_ROOT, 'block-pitch'), repoRoot: REPO_ROOT }))
      .rejects.toBeInstanceOf(CinemaAudioPullSheetError);

    // Case C: Cross-capability impersonation hack (pen_scratch masquerading as landing_thump)
    const imposterDoc = buildCinemaSequenceFixture({
      durationFrames: 360,
      pullSheetSpecs: [
        { need: 'impact:sub_drop' },
        { need: 'ir:stone_room' },
        { need: 'foley:landing_thump', substitute: 'audio.foley.pen_scratch', pitchCents: 0 },
      ],
    });
    const imposterSheet = auditCinemaSequencePullSheet(imposterDoc);
    expect(imposterSheet.ok).toBe(false);
    expect(imposterSheet.rejected.some((r) => r.reason.includes('impersonation'))).toBe(true);

    // Case D: Unfulfilled vault gap
    const gapDoc = buildCinemaSequenceFixture({
      durationFrames: 360,
      pullSheetSpecs: [
        { need: 'impact:sub_drop' },
        { need: 'foley:unrecorded_obsidian_gong' },
      ],
    });
    const gapSheet = auditCinemaSequencePullSheet(gapDoc);
    expect(gapSheet.ok).toBe(false);
    expect(gapSheet.vault_gaps).toContain('foley:unrecorded_obsidian_gong');
  });

  it('explicitly FAILS Gate 9 on committed known-bad audio fixtures (55 Hz drone, inverted stereo, flat LRA, whistle, and vacuum hiss)', () => {
    // Known-bad Fixture 1 (60 s): static 55 Hz inverted-wide drone + constant mono > 6 kHz hiss
    // + persistent 4.4 kHz narrowband whistle + zero vacuum + zero dynamic range.
    const n60 = 60 * SAMPLE_RATE;
    const badL = new Float32Array(n60);
    const badR = new Float32Array(n60);
    const rng = new Xoshiro128(99991);
    let phDrone = 0;
    let phWhistle = 0;
    let prevNoise = 0;
    const dDrone = (TAU * 55) / SAMPLE_RATE;
    const dWhistle = (TAU * 4400) / SAMPLE_RATE;

    for (let i = 0; i < n60; i++) {
      // Opposite-phase 55 Hz drone => huge sub/low mud AND inverted wide sub (S/M >> -24 dB)
      const drone = 0.42 * sin(phDrone);
      // Mono-only high-frequency hiss => mono air (S/M ~ -60 dB)
      const raw = rng.nextFloat() * 2 - 1;
      const hfMono = (raw - prevNoise) * 0.025;
      prevNoise = raw;
      // Persistent narrowband 4.4 kHz whistle => triggers spectral.narrowband_whistle
      const whistle = 0.045 * sin(phWhistle);
      badL[i] = drone + hfMono + whistle;
      badR[i] = -drone + hfMono + whistle;
      phDrone += dDrone;
      if (phDrone >= TAU) phDrone -= TAU;
      phWhistle += dWhistle;
      if (phWhistle >= TAU) phWhistle -= TAU;
    }

    const badMetrics = measureAcousticSight(
      { left: badL, right: badR, sampleRate: SAMPLE_RATE },
      { gate9Profile: 'cinematic_impact' },
    );
    expect(badMetrics.pass).toBe(false);
    expect(badMetrics.invertedWidth).toBe(true);
    expect(badMetrics.spread400Db).toBeLessThan(2.0);
    const failedIds = new Set(badMetrics.checks.filter((c) => c.hard && !c.ok).map((c) => c.id));
    expect(failedIds.has('spectral.sub250_pct')).toBe(true);
    expect(failedIds.has('dynamics.vacuum_count')).toBe(true);
    expect(failedIds.has('dynamics.lra_lu')).toBe(true);
    expect(failedIds.has('dynamics.transient_crest_db')).toBe(true);
    expect(failedIds.has('stereo.sub_side_mid_db')).toBe(true);
    expect(failedIds.has('stereo.air_side_mid_db')).toBe(true);
    expect(failedIds.has('spectral.narrowband_whistle')).toBe(true);

    // Known-bad Fixture 2 (4 s): fake pre-impact vacuum containing constant > 6 kHz hiss (-46 dBFS)
    const n4 = 4 * SAMPLE_RATE;
    const hissL = new Float32Array(n4);
    const hissR = new Float32Array(n4);
    const rng2 = new Xoshiro128(424242);
    const vacStart = Math.round(1.5 * SAMPLE_RATE);
    const hitAt = Math.round(1.62 * SAMPLE_RATE); // 120 ms gap
    let prev = 0;
    let phR = 0;
    for (let i = 0; i < n4; i++) {
      const w = rng2.nextFloat() * 2 - 1;
      const hf = (w - prev) * 0.5;
      prev = w;
      if (i < vacStart) {
        // Audible pre-vacuum riser
        const v = 0.25 * sin(phR);
        phR += (TAU * (240 + 400 * (i / vacStart))) / SAMPLE_RATE;
        hissL[i] = v;
        hissR[i] = v;
      } else if (i < hitAt) {
        // Constant > 6 kHz hiss floor (~ -46 dBFS) inside vacuum!
        const hiss = hf * 0.006;
        hissL[i] = hiss;
        hissR[i] = hiss;
      } else {
        // Sharp dry impulse crest at hitAt
        const dt = (i - hitAt) / SAMPLE_RATE;
        const crack = dt < 0.015 ? hf * 0.9 * exp(-dt / 0.0025) : 0;
        const tail = 0.08 * sin((TAU * 180) * dt) * exp(-dt / 0.3);
        hissL[i] = crack + tail;
        hissR[i] = crack + tail;
      }
    }
    const hissMetrics = measureAcousticSight(
      { left: hissL, right: hissR, sampleRate: SAMPLE_RATE },
      { gate9Profile: 'cinematic_impact' },
    );
    expect(hissMetrics.pass).toBe(false);
    expect(hissMetrics.vacuumCount).toBeGreaterThanOrEqual(1);
    const hissFailIds = new Set(hissMetrics.checks.filter((c) => c.hard && !c.ok).map((c) => c.id));
    expect(hissFailIds.has('spectral.vacuum_hiss')).toBe(true);
  });

  it('satisfies slice file size (<= 35 KB), LF-only, browser-safe, and detMath purity rules', () => {
    const FORBIDDEN_PURITY =
      /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/;

    const audioFile = join(REPO_ROOT, 'packages/sfx-foley/src/cinemaSequenceAudio.ts');
    const auditFile = join(REPO_ROOT, 'packages/studio-app/src/film/cinemaSequenceAudioAudit.ts');
    const testFile = join(REPO_ROOT, 'packages/studio-app/test/cinema-sequence-audio.test.ts');

    for (const f of [audioFile, auditFile, testFile]) {
      const text = readFileSync(f, 'utf8');
      expect(statSync(f).size, f).toBeLessThanOrEqual(35_840);
      expect(text.includes('\r'), f).toBe(false);
    }

    const audioSrc = readFileSync(audioFile, 'utf8');
    expect(audioSrc).not.toMatch(/from\s+['"]node:/);
    expect(audioSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')).not.toMatch(FORBIDDEN_PURITY);

    const auditSrc = readFileSync(auditFile, 'utf8');
    expect(auditSrc).not.toMatch(/(from|import\()\s*['"][^'"]*(sakugra-gate|tools\/)/);
    expect(auditSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')).not.toMatch(FORBIDDEN_PURITY);
  });
});
