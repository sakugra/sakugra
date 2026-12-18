/**
 * Full Audio-Visual Sakugra Music Pipeline & CLI Entrypoint (`renderMusicVideo.ts`).
 *
 * Composes (or accepts) a `Score`, renders and gate-verifies the 24-bit master + 6 stems +
 * `timeline.avtl.json` + `acoustic_sight_plate.png`, renders all 60 fps Copperplate frames
 * via `renderBurinNocturneFrame`, pipes into `moviePipe.ts` to produce `video_master.mp4`
 * (FLAC lossless, exact length) and `video_social.mp4` (AAC 256k from 16 kHz / -2.2 dBTP social
 * master), verifies 0-sample FLAC impact sync & decoded AAC LUFS/dBTP, and seals Receipt 1.1.0.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  VIDEO_FPS,
  canonicalJson,
  createMusicReceipt,
  sha256Hex,
  utf8,
  verifyMusicReceipt,
  verifyProvenanceReceipt,
  type PictureAnchor,
  type ProvenanceAssetEntry,
  type SakugraMusicReceipt,
  type Score,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import {
  createRgbaHardwareH264Stream,
  type CinemaVideoEncoder,
  type ResolvedH264Encoder,
} from '../../../cinema-gpu/src/moviePipe.ts';
import {
  measureLoudnessV2,
  measureTruePeakDbtpV2,
} from '../../../sfx-foley/src/music/engine/master/chainV2.ts';
import { decodePcmS24le } from '../../../sfx-foley/src/music/engine/graph/wav24.ts';
import {
  composeScore,
  createBurinNocturneFixtureScore,
} from './compose/index.ts';
import {
  renderMusicAudio,
  type RenderMusicAudioResult,
} from './renderMusicAudio.ts';
import {
  createStageTimelineQuery,
  renderBurinNocturneFrame,
} from './video/index.ts';

export const DEFAULT_BURIN_SEED = 1414;
export const DEFAULT_BURIN_SALT = 'burin_nocturne_v1_salt_000000001';
export const DEFAULT_BURIN_ARC = 'ink dries, breath held, bell breaks';
export const DEFAULT_BURIN_OUT_DIR = 'out/music_slice/burin_nocturne';

export interface RenderMusicVideoOptions {
  /** Optional explicit `Score` (when omitted, composes `S-B1` Burin Nocturne via `composeScore`). */
  readonly score?: Score;
  /** Use `createBurinNocturneFixtureScore` instead of `composeScore` when `score` is omitted. */
  readonly useFixture?: boolean;
  /** S0 story arc (<= 7 words) when composing a score. */
  readonly arc?: string;
  /** Seed (default `1414`). */
  readonly seed?: number;
  /** Project salt (default `'burin_nocturne_v1_salt_000000001'`). */
  readonly salt?: string;
  /** Output directory (default `'out/music_slice/burin_nocturne'`). */
  readonly outDir?: string;
  /** Video dimensions (default `1080x1920`). */
  readonly width?: number;
  readonly height?: number;
  /** H.264 encoder preference (default `'auto'`). */
  readonly encoder?: CinemaVideoEncoder;
  /** Explicit repo root containing `vault/index.json`. */
  readonly repoRoot?: string;
  /** Also run a second audio render pass to verify T7 repeat PCM hash determinism. */
  readonly verifyRepeatAudio?: boolean;
  /** Throw on a changed score or PCM hash after replay (defaults to true). */
  readonly throwOnReplayMismatch?: boolean;
  /** Skip MP4 muxing (audio + artifacts only; useful for fast unit tests). */
  readonly skipVideo?: boolean;
  /** Optional override for `renderMusicAudio` Gate 9 fail-closed throw (defaults to `true` on `0.2.0`). */
  readonly throwOnGateFailure?: boolean;
  /** Optional override for bounded self-correction passes (`0` preserves strict per-stem Merkle edit locality). */
  readonly maxCorrectionPasses?: number;
}

export interface FlacSyncVerification {
  readonly decodedSamples: number;
  readonly expectedSamples: number;
  readonly impactSample: number;
  readonly offsetSamples: number;
  readonly maxSampleDiff: number;
  readonly exactMatch: boolean;
}

export interface SocialDecodeVerification {
  readonly decodedSamples: number;
  readonly lufsI: number;
  readonly truePeakDbtp: number;
  readonly lufsOk: boolean;
  readonly truePeakOk: boolean;
}

export interface RenderMusicVideoResult {
  readonly outDir: string;
  readonly audio: RenderMusicAudioResult;
  readonly repeatPcmSha256?: string;
  readonly repeatScoreSha256?: string;
  readonly encoder?: ResolvedH264Encoder;
  readonly flacSync?: FlacSyncVerification;
  readonly socialDecode?: SocialDecodeVerification;
  readonly receipt: SakugraMusicReceipt;
  readonly files: Readonly<Record<string, string>>;
}

// ------------------------------------------------------------------ FFmpeg Audio Decode Verification

function decodeMp4AudioS24Le(ffmpeg: string, mp4Path: string): { l: Float64Array; r: Float64Array } {
  const res = spawnSync(
    ffmpeg,
    ['-v', 'error', '-i', mp4Path, '-map', '0:a:0', '-f', 's24le', '-acodec', 'pcm_s24le', '-ar', String(SAMPLE_RATE), '-ac', '2', 'pipe:1'],
    { encoding: null, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  if (res.error || res.status !== 0) {
    const errText = res.error?.message ?? (res.stderr?.toString('utf8').slice(-400).trim() || String(res.signal ?? res.status));
    throw new Error(`decodeMp4AudioS24Le(${mp4Path}) failed: ${errText}`);
  }
  const buf = res.stdout as Buffer;
  return decodePcmS24le(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
}

function decodeMp4AudioF32Le(ffmpeg: string, mp4Path: string): { l: Float64Array; r: Float64Array } {
  const res = spawnSync(
    ffmpeg,
    ['-v', 'error', '-i', mp4Path, '-map', '0:a:0', '-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', String(SAMPLE_RATE), '-ac', '2', 'pipe:1'],
    { encoding: null, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  if (res.error || res.status !== 0) {
    const errText = res.error?.message ?? (res.stderr?.toString('utf8').slice(-400).trim() || String(res.signal ?? res.status));
    throw new Error(`decodeMp4AudioF32Le(${mp4Path}) failed: ${errText}`);
  }
  const buf = res.stdout as Buffer;
  const totalFloats = Math.floor(buf.byteLength / 4);
  const frames = Math.floor(totalFloats / 2);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const l = new Float64Array(frames);
  const r = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    l[i] = dv.getFloat32(i * 8, true);
    r[i] = dv.getFloat32(i * 8 + 4, true);
  }
  return { l, r };
}

/**
 * Cross-correlate decoded FLAC audio from `video_master.mp4` against canonical `master_48k24.wav`
 * around `impactSample` and verify exact 0-sample offset and exact sample fidelity.
 */
export function verifyFlacMasterSync(
  ffmpeg: string,
  videoMasterPath: string,
  masterWav24: Uint8Array,
  impactSample: number,
): FlacSyncVerification {
  const expected = decodePcmS24le(masterWav24.subarray(44));
  const decoded = decodeMp4AudioS24Le(ffmpeg, videoMasterPath);
  const expectedSamples = expected.l.length;
  const decodedSamples = decoded.l.length;

  // Cross-correlate in a +-2400 sample window around impactSample using a 9600-sample (200 ms) correlation slice
  const winLen = Math.min(9_600, expectedSamples - impactSample);
  const maxLag = 2400;
  let bestLag = 0;
  let bestCorr = -Infinity;

  if (winLen > 64 && decodedSamples > impactSample + 64) {
    for (let lag = -maxLag; lag <= maxLag; lag++) {
      let corr = 0;
      const decBase = impactSample + lag;
      if (decBase < 0 || decBase + winLen > decodedSamples) continue;
      for (let i = 0; i < winLen; i += 2) {
        const el = expected.l[impactSample + i];
        const er = expected.r[impactSample + i];
        const dl = decoded.l[decBase + i];
        const dr = decoded.r[decBase + i];
        corr += el * dl + er * dr;
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
  }

  let maxSampleDiff = 0;
  const cmpLen = Math.min(expectedSamples, decodedSamples);
  for (let i = 0; i < cmpLen; i++) {
    const dl = Math.abs(expected.l[i] - decoded.l[i]);
    const dr = Math.abs(expected.r[i] - decoded.r[i]);
    if (dl > maxSampleDiff) maxSampleDiff = dl;
    if (dr > maxSampleDiff) maxSampleDiff = dr;
  }

  const exactMatch = decodedSamples === expectedSamples && bestLag === 0 && maxSampleDiff < 1e-6;
  return {
    decodedSamples,
    expectedSamples,
    impactSample,
    offsetSamples: bestLag,
    maxSampleDiff,
    exactMatch,
  };
}

/** Decode `video_social.mp4` AAC audio and re-measure ITU-R BS.1770 LUFS & 4x true peak. */
export function verifySocialDecodedAudio(ffmpeg: string, videoSocialPath: string): SocialDecodeVerification {
  const decoded = decodeMp4AudioF32Le(ffmpeg, videoSocialPath);
  const loudness = measureLoudnessV2(decoded.l, decoded.r, SAMPLE_RATE);
  const truePeakDbtp = measureTruePeakDbtpV2(decoded.l, decoded.r);
  const lufsI = Math.round(loudness.lufsI * 100) / 100;
  const tp = Math.round(truePeakDbtp * 100) / 100;
  return {
    decodedSamples: decoded.l.length,
    lufsI,
    truePeakDbtp: tp,
    lufsOk: Number.isFinite(lufsI) && Math.abs(lufsI + 14.0) <= 0.5,
    truePeakOk: Number.isFinite(tp) && tp <= -1.0,
  };
}

// ------------------------------------------------------------------ Public AV Pipeline

/**
 * Build and verify the full 24 s Burin Nocturne Audio-Visual milestone:
 * writes `score.json`, `timeline.avtl.json`, `master_48k24.wav`, 6 `stems/*.wav`,
 * `acoustic_sight_plate.png`, `video_master.mp4` (FLAC), `video_social.mp4` (AAC), and `receipt.json`.
 */
export async function renderMusicVideo(
  options: RenderMusicVideoOptions = {},
): Promise<RenderMusicVideoResult> {
  const seed = options.seed ?? DEFAULT_BURIN_SEED;
  const salt = options.salt ?? DEFAULT_BURIN_SALT;
  const arc = options.arc ?? DEFAULT_BURIN_ARC;
  const width = options.width ?? 1080;
  const height = options.height ?? 1920;
  const outDir = resolve(options.outDir ?? DEFAULT_BURIN_OUT_DIR);
  const stemsDir = join(outDir, 'stems');
  mkdirSync(stemsDir, { recursive: true });

  // 1. Score generation (or explicit Score)
  let score: Score;
  if (options.score) {
    score = options.score;
  } else if (options.useFixture) {
    score = createBurinNocturneFixtureScore(seed, salt).score;
  } else {
    const anchors: readonly PictureAnchor[] = [
      { frame: 960, kind: 'hitstop', want: 'impact', weight: 10 },
    ];
    score = composeScore({
      arc,
      cartridgeId: 'S-B1',
      visualCartridgeIds: ['B07'],
      totalFrames: 1440,
      seed,
      salt,
      anchors,
    }).score;
  }

  // Optional repeat verification pass for T7 deterministic hash proof
  let repeatPcmSha256: string | undefined;
  let repeatScoreSha256: string | undefined;
  if (options.verifyRepeatAudio) {
    const checkRun = renderMusicAudio(score, {
      repoRoot: options.repoRoot,
      renderSightPlate: false,
      throwOnGateFailure: options.throwOnGateFailure,
      maxCorrectionPasses: options.maxCorrectionPasses,
    });
    repeatPcmSha256 = checkRun.master.pcmSha256;
    repeatScoreSha256 = checkRun.scoreSha256;
  }

  // 2. Render & gate-verify audio pipeline
  const audio = renderMusicAudio(score, {
    repoRoot: options.repoRoot,
    renderSightPlate: true,
    repeatPcmSha256,
    throwOnGateFailure: options.throwOnGateFailure,
    maxCorrectionPasses: options.maxCorrectionPasses,
  });

  if (options.throwOnReplayMismatch !== false) {
    if (repeatPcmSha256 !== undefined && audio.master.pcmSha256 !== repeatPcmSha256) {
      throw new Error(
        `renderMusicVideo: nondeterministic master PCM hash (${audio.master.pcmSha256} !== ${repeatPcmSha256})`,
      );
    }
    if (repeatScoreSha256 !== undefined && audio.scoreSha256 !== repeatScoreSha256) {
      throw new Error(
        `renderMusicVideo: nondeterministic score hash (${audio.scoreSha256} !== ${repeatScoreSha256})`,
      );
    }
  }

  // 3. Assert exact integer frame-to-sample lock: totalSamples === totalFrames * 800
  const totalFrames = score.clock.totalFrames;
  const totalSamples = audio.master.l.length;
  if (totalSamples !== totalFrames * SAMPLES_PER_FRAME) {
    throw new Error(
      `renderMusicVideo: audio/video length mismatch: totalSamples=${totalSamples} !== totalFrames*800=${totalFrames * SAMPLES_PER_FRAME}`,
    );
  }

  // 4. Write audio, score, timeline, stems, and sight plate to outDir
  const scorePath = join(outDir, 'score.json');
  const timelinePath = join(outDir, 'timeline.avtl.json');
  const masterWavPath = join(outDir, 'master_48k24.wav');
  const sightPlatePath = join(outDir, 'acoustic_sight_plate.png');
  const receiptPath = join(outDir, 'receipt.json');
  const videoMasterPath = join(outDir, 'video_master.mp4');
  const videoSocialPath = join(outDir, 'video_social.mp4');
  const tempSocialWavPath = join(outDir, '.social_premaster_48k24.wav');

  const scoreBytes = utf8(`${canonicalJson(score)}\n`);
  const timelineBytes = utf8(`${canonicalJson(audio.timeline)}\n`);
  writeFileSync(scorePath, scoreBytes);
  writeFileSync(timelinePath, timelineBytes);
  writeFileSync(masterWavPath, audio.master.wav24);
  for (const stem of audio.stems) {
    writeFileSync(join(outDir, stem.path), stem.wav24);
  }
  if (audio.gate.plate) {
    writeFileSync(sightPlatePath, audio.gate.plate.png);
  }

  const files: Record<string, string> = {
    'score.json': scorePath,
    'timeline.avtl.json': timelinePath,
    'master_48k24.wav': masterWavPath,
    ...(audio.gate.plate ? { 'acoustic_sight_plate.png': sightPlatePath } : {}),
    'receipt.json': receiptPath,
  };
  for (const stem of audio.stems) {
    files[stem.path] = join(outDir, stem.path);
  }

  const extraVideoAssets: ProvenanceAssetEntry[] = [];
  let encoderUsed: ResolvedH264Encoder | undefined;
  let flacSync: FlacSyncVerification | undefined;
  let socialDecode: SocialDecodeVerification | undefined;

  // 5. Render 1,440 Copperplate frames (driven strictly by timeline.avtl.json) and pipe to both MP4s
  if (!options.skipVideo) {
    const ffmpeg = resolveFfmpegPath();
    if (!ffmpeg) {
      throw new Error('renderMusicVideo: ffmpeg binary not found');
    }

    writeFileSync(tempSocialWavPath, audio.social.wav24);
    try {
      const masterStream = createRgbaHardwareH264Stream({
        width,
        height,
        fps: VIDEO_FPS,
        outPath: videoMasterPath,
        wavPath: masterWavPath,
        audioCodec: 'flac',
        exactLengthMatch: true,
        inputPixelFormat: 'rgba',
        encoder: options.encoder ?? 'auto',
        ffmpegPath: ffmpeg,
      });

      const socialStream = createRgbaHardwareH264Stream({
        width,
        height,
        fps: VIDEO_FPS,
        outPath: videoSocialPath,
        wavPath: tempSocialWavPath,
        audioCodec: 'aac',
        audioBitrateKbps: 256,
        exactLengthMatch: true,
        inputPixelFormat: 'rgba',
        encoder: options.encoder ?? 'auto',
        ffmpegPath: ffmpeg,
      });

      encoderUsed = masterStream.encoder;
      const query = createStageTimelineQuery(audio.timeline);

      for (let f = 0; f < totalFrames; f++) {
        const rgba = renderBurinNocturneFrame(f, width, height, audio.timeline, { query });
        await Promise.all([masterStream.writeFrame(rgba), socialStream.writeFrame(rgba)]);
      }

      const [masterVideoRes, socialVideoRes] = await Promise.all([
        masterStream.finish(),
        socialStream.finish(),
      ]);

      files['video_master.mp4'] = videoMasterPath;
      files['video_social.mp4'] = videoSocialPath;

      extraVideoAssets.push(
        {
          path: 'video_master.mp4',
          bytes: masterVideoRes.bytes,
          sha256: masterVideoRes.sha256,
          dimensions: [width, height] as const,
          format: 'mp4',
        },
        {
          path: 'video_social.mp4',
          bytes: socialVideoRes.bytes,
          sha256: socialVideoRes.sha256,
          dimensions: [width, height] as const,
          format: 'mp4',
        },
      );

      // 6. Verify 0-sample FLAC impact sync & decoded AAC social LUFS / true peak
      const impactSample = audio.mixPlan.impacts[0]?.hit ?? audio.mixPlan.climaxSample;
      flacSync = verifyFlacMasterSync(ffmpeg, videoMasterPath, audio.master.wav24, impactSample);
      socialDecode = verifySocialDecodedAudio(ffmpeg, videoSocialPath);
    } finally {
      rmSync(tempSocialWavPath, { force: true });
    }
  }

  // 7. Seal & verify final Receipt 1.1.0 against on-disk bytes of every shipped artifact
  const finalAssets: ProvenanceAssetEntry[] = [...audio.receiptAssets, ...extraVideoAssets];
  const receipt = createMusicReceipt({
    bundleId: audio.receipt.bundle_id,
    seed: audio.receipt.seed,
    projectSalt: audio.receipt.project_salt,
    engineBuild: audio.receipt.engine_build,
    authorship: audio.receipt.authorship,
    styleCartridges: audio.receipt.style_cartridges,
    kernels: audio.receipt.kernels,
    assets: finalAssets,
    audio: audio.receipt.audio,
    computeMode: 'cpu_exact',
    renderBackend: encoderUsed ? `sakugra-music-float64-cpu+${encoderUsed}` : 'sakugra-music-float64-cpu',
    crossVendorBitExact: true,
  });

  const fileBytesByPath: Record<string, Uint8Array> = {};
  for (const asset of receipt.assets) {
    const buf = readFileSync(join(outDir, asset.path));
    fileBytesByPath[asset.path] = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const verifyErrs = [
    ...verifyMusicReceipt(receipt, fileBytesByPath),
    ...verifyProvenanceReceipt(receipt, fileBytesByPath),
  ];
  if (verifyErrs.length > 0) {
    throw new Error(`renderMusicVideo: final receipt verification failed: ${verifyErrs.join('; ')}`);
  }

  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');

  return {
    outDir,
    audio,
    repeatPcmSha256,
    repeatScoreSha256,
    encoder: encoderUsed,
    flacSync,
    socialDecode,
    receipt,
    files,
  };
}

// ------------------------------------------------------------------ CLI Runner

function parseCliArgs(argv: readonly string[]): RenderMusicVideoOptions {
  let seed = DEFAULT_BURIN_SEED;
  let salt = DEFAULT_BURIN_SALT;
  let outDir = DEFAULT_BURIN_OUT_DIR;
  let arc = DEFAULT_BURIN_ARC;
  let useFixture = false;
  let verifyRepeatAudio = true;
  let skipVideo = false;
  let encoder: CinemaVideoEncoder = 'auto';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--seed' && argv[i + 1] !== undefined) {
      seed = Number.parseInt(argv[++i], 10);
    } else if (arg === '--salt' && argv[i + 1] !== undefined) {
      salt = argv[++i];
    } else if (arg === '--out' && argv[i + 1] !== undefined) {
      outDir = argv[++i];
    } else if (arg === '--arc' && argv[i + 1] !== undefined) {
      arc = argv[++i];
    } else if (arg === '--encoder' && argv[i + 1] !== undefined) {
      encoder = argv[++i] as CinemaVideoEncoder;
    } else if (arg === '--fixture') {
      useFixture = true;
    } else if (arg === '--no-repeat') {
      verifyRepeatAudio = false;
    } else if (arg === '--skip-video') {
      skipVideo = true;
    }
  }

  return { seed, salt, outDir, arc, useFixture, verifyRepeatAudio, skipVideo, encoder };
}

async function runCli(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  const t0 = performance.now();
  const res = await renderMusicVideo(opts);
  const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);

  const tm = res.audio.gate.tierT.metrics;
  const lm = res.audio.gate.tierL.metrics;
  console.log(
    JSON.stringify(
      {
        status: res.audio.gate.pass ? 'PASS' : 'FAIL',
        elapsedSec,
        outDir: res.outDir,
        seed: res.audio.score.seed,
        salt: res.audio.score.salt,
        scoreSha256: res.audio.scoreSha256,
        masterPcmSha256: res.audio.master.pcmSha256,
        repeatPcmMatch:
          res.repeatPcmSha256 !== undefined ? res.repeatPcmSha256 === res.audio.master.pcmSha256 : null,
        merkleRoot: res.audio.merkle.root,
        merkleLeaves: res.audio.merkle.leaves.length,
        stemNullDbfs: res.audio.stemNullDbfs,
        tierTPass: res.audio.gate.tierTPass,
        tierLPass: res.audio.gate.tierLPass,
        failures: res.audio.gate.failures,
        advisories: res.audio.gate.advisories,
        corrections: res.audio.mixPlan.corrections,
        metrics: {
          lufsI: tm.integratedLufs,
          truePeakDbtp: tm.truePeakDbtp,
          spread400Db: lm.spread400Db,
          lraLu: lm.lraLu,
          sectionContrastLu: lm.sectionContrastLu,
          sonicNegativeSpacePct: lm.sonicNegativeSpacePct,
          climaxPct: lm.momentaryMaxPosPct,
          climaxDeltaSec: lm.climaxDeltaSec,
          minHitCrestDb: lm.minHitCrestDb,
          bloomAirSideMidDb: lm.bloomAirSideMidDb,
          maxStaticToneRunMs: lm.maxStaticToneRunMs,
          subSideMidDb: lm.subSideMidDb,
          lowBassSideMidDb: lm.lowBassSideMidDb,
          sub250Pct: lm.sub250Pct,
          bodyPct: lm.bodyPct,
          snapDb: lm.snapDb,
          airDb: lm.airDb,
          maxActiveForegroundStems: lm.maxActiveForegroundStems,
          maxNonPercOnsetsPerSec: lm.maxNonPercOnsetsPerSec,
          vaultPct: lm.vaultPct,
        },
        encoder: res.encoder ?? null,
        flacSync: res.flacSync ?? null,
        socialDecode: res.socialDecode ?? null,
      },
      null,
      2,
    ),
  );

  if (!res.audio.gate.pass) {
    process.exitCode = 1;
  }
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] !== undefined &&
  /renderMusicVideo\.[cm]?[jt]s$/.test(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
