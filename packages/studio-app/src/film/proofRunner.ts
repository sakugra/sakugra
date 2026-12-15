import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { workerData } from 'node:worker_threads';
import { serveFrameSlices, verifyVaultIntegrity } from '@sakugra/asset-vault/node';
import {
  FilmDoc, SAMPLE_RATE, VIDEO_FPS, assertValid, createMusicReceipt, createProvenanceReceipt, encodePng,
  frameToSample, serializeFilm, verifyMusicReceipt, verifyProvenanceReceipt,
  type Image, type ProvenanceAssetEntry,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { renderFilmHitPointAudio } from '@sakugra/sfx-foley';
import { encodeMobileFromArchive } from '../encode/dualOutput.ts';
import { runParallelFrames } from '../encode/parallelFramePipe.ts';
import { renderAcousticSightPlate } from '../mcp/acousticSight.ts';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import { auditVisualReadabilityGate10, GATE10_MIN_NEGATIVE_SPACE_PCT } from '../mcp/readabilityGate.ts';
import { S_RAVE_DEFAULT_BPM } from '../music/cartridges/raveHyperpop.ts';
import { composeScore } from '../music/compose/index.ts';
import { renderMusicAudio } from '../music/renderMusicAudio.ts';
import { loadVaultAudioAssets, resolveVaultRepoRoot } from '../music/wavReader.ts';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import { listFilmStyleCuts } from './filmTimeline.ts';
import {
  buildFlagshipAssetPullSheet, flagshipFilmBuilders, flagshipPlateSources,
  type FlagshipFilmKind, type FlagshipFilmOptions,
} from './flagshipFilmDocs.ts';

export type { FlagshipFilmKind, FlagshipFilmOptions } from './flagshipFilmDocs.ts';

export interface FlagshipProofOptions extends FlagshipFilmOptions {
  readonly encodeMp4?: boolean;
  readonly repoRoot?: string;
  readonly workers?: number;
  readonly onProgress?: (rendered: number, total: number) => void;
  /** Single streaming traversal for the full-resolution delivery. Scaled proofs default to two. */
  readonly repeat?: boolean;
  /** With `encodeMp4`: also transcode a size-guarded mobile MP4 (`<kind>.mobile.mp4`) from the archive. */
  readonly mobileMp4?: boolean;
}

const KEYFRAMES: Record<FlagshipFilmKind, Readonly<Record<string, number>>> = {
  'find-the-ai-pixel': {
    'b06-engraving': 22, 'b07-stipple': 56, 'c11-ascii': 105, 'a01-chrome': 149,
    'a03-phosphor': 196, 'b09-chiaroscuro': 241, 'c13-datamosh': 283, 'd16-noir': 335,
    'd18-halftone': 379, 'e21-collage': 422, 'e25-depth-relight': 466, 'f31-vector': 574,
    'peel': 654, 'bare-rig': 710, 'receipt-card': 760,
  },
  'mixed-media-essay': { 'thermal-stage': 64, 'ring-turn': 117 },
  'diegetic-hud-blackout': { 'riser-black': 40, 'scan-motion': 88, 'downbeat-black': 125, 'signal-return': 269 },
  'raw-to-poster-alchemy': { 'raw-bust': 15, 'stone-poster': 45, 'raw-peony': 75, 'bloom-poster': 105 },
};

const BACKGROUNDS: Record<FlagshipFilmKind, string> = {
  'find-the-ai-pixel': 'F7F3EA',
  'mixed-media-essay': '141311',
  'diegetic-hud-blackout': '141311',
  'raw-to-poster-alchemy': 'F7F3EA',
};

const READABILITY_FRAME = {
  'find-the-ai-pixel': { name: 'b09-chiaroscuro', profile: 'print_grain', layer: 'leaping-figure' },
  'mixed-media-essay': { name: 'thermal-stage', profile: 'analog_grit', layer: 'thermal-silhouette' },
  'diegetic-hud-blackout': { name: 'scan-motion', profile: 'analog_grit', layer: undefined },
  'raw-to-poster-alchemy': { name: 'stone-poster', profile: 'print_grain', layer: undefined },
} as const;

/** The proof MP4 is the archival copy: lossless audio, never the AAC default. */
const ARCHIVE_AUDIO_CODEC = 'alac' as const;

const hashBytes = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function describeAsset(root: string, path: string, format: ProvenanceAssetEntry['format'], dimensions?: [number, number]) {
  const bytes = readFileSync(join(root, path));
  return { bytes, entry: { path, format, bytes: bytes.length, sha256: hashBytes(bytes), ...(dimensions && { dimensions }) } };
}

function writePng(root: string, name: string, image: Image): void {
  writeFileSync(join(root, name), encodePng(image.width, image.height, image.rgba));
}

const verifiedRoots = new Set<string>();

function verifyInputs(explicitRoot?: string): string {
  const repoRoot = resolveVaultRepoRoot(explicitRoot);
  if (!verifiedRoots.has(repoRoot)) {
    const vault = verifyVaultIntegrity(repoRoot);
    if (!vault.ok) throw new Error(`Sakugra vault integrity failed: ${vault.errors.join(', ')}`);
    verifiedRoots.add(repoRoot);
  }
  return repoRoot;
}

/** Film hit points use original vault recordings plus the shared deterministic cue synthesizer. */
export function renderFlagshipHitAudio(film: FilmDoc, explicitRoot?: string) {
  const vault = loadVaultAudioAssets(verifyInputs(explicitRoot));
  const stems = Object.fromEntries(Object.entries({
    ...vault.exciterBank,
    'audio.impacts.sub_drop_85_30': vault.subDropMono,
  }).map(([id, samples]) => [id, Float32Array.from(samples)]));
  return renderFilmHitPointAudio(film, { stems });
}

function alchemyOptions(kind: FlagshipFilmKind, width: number, height: number, audio: ReturnType<typeof renderFlagshipHitAudio>): DeclarativeAlchemyOptions {
  return {
    width, height, pixelsPerUnit: height / 4.1,
    backgroundHex: BACKGROUNDS[kind], platesByLayerId: flagshipPlateSources(kind),
    audioEnvelopes: { film_hits: { frameRms: audio.frameRms, frameTransient: audio.frameTransient } },
    waveform: audio.frameRms,
  };
}

type FrameContext = Omit<DeclarativeAlchemyOptions, 'platesByLayerId' | 'cache'>;

interface FrameJob {
  readonly frame: number;
  readonly encode: boolean;
}

interface ProofWorkerData {
  readonly flagshipFrameWorker: true;
  readonly film: FilmDoc;
  readonly kind: FlagshipFilmKind;
  readonly jobs: readonly FrameJob[];
  readonly opts: FrameContext;
}

// Use the same frame renderer in the CLI workers and direct test path.
const workerInput = workerData as ProofWorkerData | null;
if (workerInput?.flagshipFrameWorker) {
  const { film, jobs, kind, opts } = workerInput;
  const settings = { ...opts, platesByLayerId: flagshipPlateSources(kind) };
  serveFrameSlices((index) => ({ rgba: renderDeclarativeAlchemyFrame(film, jobs[index].frame, settings).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer]);
}

function planFrames(durationFrames: number, fps: number, encode: boolean, stills: Record<string, number>): FrameJob[] {
  const frames = new Map(Object.values(stills).map((frame) => [frame, false]));
  if (encode) {
    const count = durationFrames * fps / VIDEO_FPS;
    if (!Number.isInteger(count)) throw new Error(`The film duration does not land on a frame at ${fps} fps`);
    for (let i = 0; i < count; i++) frames.set(Math.floor(i * VIDEO_FPS / fps), true);
  }
  return [...frames].sort(([a], [b]) => a - b).map(([frame, encode]) => ({ frame, encode }));
}

async function renderFrames(input: {
  film: FilmDoc;
  kind: FlagshipFilmKind;
  settings: DeclarativeAlchemyOptions;
  jobs: FrameJob[];
  workers?: number;
  encode?: { ffmpeg: string; path: string; wavPath: string; fps: number };
  onFrame?: (frame: number, image: Image) => void;
}) {
  const { kind, film, settings, jobs, encode, onFrame } = input;
  const { width, height } = settings;
  const sink = encode && openFilmMp4Sink({
    ffmpeg: encode.ffmpeg, outPath: encode.path, width, height, fps: encode.fps, wavPath: encode.wavPath,
    audioCodec: ARCHIVE_AUDIO_CODEC, preset: width >= 1080 ? 'fast' : 'medium',
  });
  const hash = createHash('sha256');
  const consume = (index: number, { rgba }: { rgba: Uint8Array }) => {
    hash.update(rgba);
    onFrame?.(jobs[index].frame, { width, height, rgba });
  };
  try {
    if ((input.workers ?? 1) > 1) {
      const { platesByLayerId: _plates, cache: _cache, ...opts } = settings;
      const workerData: ProofWorkerData = { flagshipFrameWorker: true, kind, film, jobs, opts };
      await runParallelFrames<{ rgba: Uint8Array }>({
        worker: new URL(import.meta.url), workerData, workers: input.workers, totalFrames: jobs.length,
        frameBytes: width * height * 4, sinkFor: (index) => jobs[index].encode ? sink : undefined, onFrame: consume,
      });
    } else {
      for (const [index, job] of jobs.entries()) {
        const image = renderDeclarativeAlchemyFrame(film, job.frame, settings);
        if (job.encode) await sink!.write(image.rgba);
        consume(index, image);
      }
      await sink?.end();
    }
    return hash.digest('hex');
  } catch (error) {
    sink?.kill();
    throw error;
  }
}

function assertFilmAudio(audio: ReturnType<typeof renderFlagshipHitAudio>, film: FilmDoc): void {
  if (audio.metrics.ai_generated_samples !== 0 || !(audio.metrics.peakDbtp <= -1) ||
      audio.left.length !== frameToSample(film.header.durationFrames) || audio.left.length !== audio.right.length) {
    throw new Error(`Film audio failed zero-AI, true peak, or sample-exact sync: ${film.header.slug}`);
  }
}

/** Render independently twice and compare the RGBA, PCM and, when available, complete MP4 bitstreams. */
export async function renderFlagshipFilmProof(kind: FlagshipFilmKind, outDir: string, opts: FlagshipProofOptions = {}) {
  const pullSheet = buildFlagshipAssetPullSheet();
  if (!pullSheet.ok) throw new Error(`Flagship asset pull sheet failed: ${JSON.stringify(pullSheet)}`);
  if (!Object.hasOwn(flagshipFilmBuilders, kind)) throw new RangeError(`Unknown flagship film: ${kind}`);
  const film = flagshipFilmBuilders[kind](opts);
  assertValid(FilmDoc, film);
  const { width, height, fps } = film.output!;
  if (width < 64 || height < 64 || width % 2 || height % 2) {
    throw new RangeError('Flagship proofs require even raster dimensions of at least 64 pixels');
  }
  const ffmpeg = opts.encodeMp4 ? resolveFfmpegPath() : undefined;
  const stills = KEYFRAMES[kind];
  const jobs = planFrames(film.header.durationFrames, fps, Boolean(ffmpeg), stills);
  const audio = renderFlagshipHitAudio(film, opts.repoRoot);
  assertFilmAudio(audio, film);
  const settings = alchemyOptions(kind, width, height, audio);
  const sight = renderAcousticSightPlate(audio.wav24, { title: film.header.title });

  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  const stage = mkdtempSync(join(dir, '.flagship-'));
  try {
    const wavName = `${kind}.wav`;
    const wavPath = join(stage, wavName);
    const docName = `${kind}.film.json`;
    const mp4Name = `${kind}.mp4`;
    const cardName = 'acoustic_sight_plate.png';
    const mp4Path = join(stage, mp4Name);
    writeFileSync(wavPath, audio.wav24);
    writeFileSync(join(stage, docName), serializeFilm(film));
    writeFileSync(join(stage, cardName), sight.png);

    const names = new Map(Object.entries(stills).map(([name, frame]) => [frame, name]));
    let gate10: ReturnType<typeof auditVisualReadabilityGate10> | undefined;
    let rendered = 0;
    const render = { kind, film, settings, jobs, workers: opts.workers };
    const rawSha256 = await renderFrames({
      ...render, encode: ffmpeg ? { ffmpeg, path: mp4Path, wavPath, fps } : undefined,
      onFrame(frame, image) {
        opts.onProgress?.(++rendered, jobs.length);
        const name = names.get(frame);
        if (name === undefined) return;
        writePng(stage, `${name}.png`, image);
        const audit = READABILITY_FRAME[kind];
        if (name === audit.name) {
          const auditImage = audit.layer
            ? renderDeclarativeAlchemyFrame(film, frame, { ...settings, auditLayerId: audit.layer }) : image;
          gate10 = auditVisualReadabilityGate10({
            ...auditImage, bgHex: `#${settings.backgroundHex}`, vibeProfile: audit.profile,
            thresholds: { minNegativeSpacePct: GATE10_MIN_NEGATIVE_SPACE_PCT },
          });
        }
      },
    });
    if (gate10?.status !== 'pass') throw new Error(`${kind} failed Gate 10: ${JSON.stringify(gate10)}`);

    const studioAudioHash = hashBytes(audio.wav24);
    let processProof: string | undefined;
    if (kind === 'mixed-media-essay') {
      processProof = 'process-proof.png';
      const proofFilm = { ...film, lanes: { ...film.lanes, stage: { ...film.lanes.stage!, processProof4Panel: true } } };
      const frame = renderDeclarativeAlchemyFrame(proofFilm, stills['thermal-stage'], settings);
      writePng(stage, processProof, frame);
      if (opts.repeat !== false) {
        const repeated = renderDeclarativeAlchemyFrame(proofFilm, stills['thermal-stage'], settings);
        if (hashBytes(frame.rgba) !== hashBytes(repeated.rgba)) throw new Error('Essay process proof changed on repeat render');
      }
    }

    const mp4 = ffmpeg ? describeAsset(stage, mp4Name, 'mp4', [width, height]) : undefined;
    const repeated = opts.repeat !== false;
    if (repeated) {
      const repeatAudio = renderFlagshipHitAudio(film, opts.repoRoot);
      if (audio.metrics.sampleSha256 !== repeatAudio.metrics.sampleSha256 || studioAudioHash !== hashBytes(repeatAudio.wav24)) {
        throw new Error(`${kind} audio changed on repeat render`);
      }
      const repeatPath = join(stage, 'repeat.mp4');
      const repeatHash = await renderFrames({
        ...render, settings: alchemyOptions(kind, width, height, repeatAudio),
        encode: ffmpeg ? { ffmpeg, path: repeatPath, wavPath, fps } : undefined,
      });
      if (repeatHash !== rawSha256 || (mp4 && hashBytes(readFileSync(repeatPath)) !== mp4.entry.sha256)) {
        throw new Error(`${kind} picture or mux changed on repeat render`);
      }
      if (mp4) rmSync(repeatPath);
    }

    const mobileName = `${kind}.mobile.mp4`;
    const mobileResult = mp4 && ffmpeg && opts.mobileMp4
      ? encodeMobileFromArchive({
        ffmpeg, archivePath: join(stage, mp4Name), mobilePath: join(stage, mobileName),
        durationSec: film.header.durationFrames / VIDEO_FPS,
      })
      : undefined;
    const mobile = mobileResult && describeAsset(stage, mobileName, 'mp4', [width, height]);

    const styleCuts = listFilmStyleCuts(film);
    const assets = [
      describeAsset(stage, docName, 'json'), describeAsset(stage, wavName, 'wav'),
      describeAsset(stage, cardName, 'png', [sight.width, sight.height]),
      ...Object.keys(stills).map((name) => describeAsset(stage, `${name}.png`, 'png', [width, height])),
      ...(processProof ? [describeAsset(stage, processProof, 'png', [width * 2, height * 2])] : []),
      ...(mp4 ? [mp4] : []),
      ...(mobile ? [mobile] : []),
    ];
    const provenance = createProvenanceReceipt({
      bundleId: kind, seed: 0, assets: assets.map(({ entry }) => entry),
      styleCartridges: [...new Set(styleCuts.map(({ cartridgeId }) => cartridgeId))],
      kernels: ['declarative-alchemy', 'film-hit-points', ...(mp4 ? ['libx264-bitexact', ARCHIVE_AUDIO_CODEC] : []), ...(mobile ? ['aac'] : [])],
      computeMode: 'cpu_exact', renderBackend: 'film-alchemy',
    });
    const receipt = {
      ...provenance, zero_ai_attestation: { ...provenance.zero_ai_attestation, ai_generated_samples: audio.metrics.ai_generated_samples },
    };
    const errors = verifyProvenanceReceipt(receipt, Object.fromEntries(assets.map(({ entry, bytes }) => [entry.path, bytes])));
    if (errors.length || receipt.zero_ai_attestation.ai_generated_pixels !== 0 || receipt.zero_ai_attestation.ai_generated_samples !== 0) {
      throw new Error(`Film receipt verification failed: ${errors.join(', ')}`);
    }
    const receiptName = `${mp4 ? mp4Name : kind}.receipt.json`;
    writeJson(join(stage, receiptName), receipt);
    for (const file of readdirSync(stage)) renameSync(join(stage, file), join(dir, file));
    return {
      kind, width, height, fps, frames: film.header.durationFrames * fps / VIDEO_FPS, timelineFrames: film.header.durationFrames,
      rawSha256, repeatBitExact: repeated, gate10, audio: audio.metrics, acousticSight: sight.report, pullSheet,
      keyframes: stills, processProof, styleCuts, receipt, receiptPath: join(dir, receiptName),
      mp4: mp4 && { path: join(dir, mp4Name), sha256: mp4.entry.sha256, encoder: 'libx264' as const, audioCodec: ARCHIVE_AUDIO_CODEC },
      mp4_mobile: mobile && mobileResult && {
        path: join(dir, mobileName), sha256: mobile.entry.sha256, encoder: 'libx264' as const, audioCodec: 'aac' as const,
        bytes: mobileResult.bytes, maxrate: mobileResult.maxrate, reencoded: mobileResult.reencoded,
      },
    };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export const SRAVE_TITLE = 'S-rave / Gathering Sparks';
export const SRAVE_WAV = 's-rave-133bpm-15s.wav';

export function renderSraveAuditionProof(outDir: string, opts: { repoRoot?: string } = {}) {
  const repoRoot = verifyInputs(opts.repoRoot);
  const { score, sync } = composeScore({
    arc: 'Restless sparks lift into light',
    sonicCartridge: 'S-rave', totalFrames: 15 * VIDEO_FPS, seed: 133, salt: 'rave-hyperpop',
  });
  if (sync.bpmMilli !== S_RAVE_DEFAULT_BPM * 1000) throw new Error('S-rave audition tempo drifted from 133 BPM');
  // renderMusicAudio runs the shared Gate 9 Music law on the master, stems and MixPlan.
  const first = renderMusicAudio(score, { repoRoot, sightPlateTitle: SRAVE_TITLE });
  const second = renderMusicAudio(score, { repoRoot, renderSightPlate: false, repeatPcmSha256: first.master.pcmSha256 });
  const { master } = first;
  const copperplate = first.gate.plate;
  if (!first.gate.pass || !second.gate.pass || !copperplate || master.pcmSha256 !== second.master.pcmSha256
      || hashBytes(master.wav24) !== hashBytes(second.master.wav24) || master.l.length !== 15 * SAMPLE_RATE) {
    throw new Error('S-rave master failed Gate 9, duration or repeat PCM verification');
  }
  const studio = renderAcousticSightPlate(master.wav24, { cartridgeId: 'S-rave', title: SRAVE_TITLE });
  if (!studio.report.pass || studio.report.pass !== first.gate.pass) {
    throw new Error(`S-rave failed Studio Acoustic Sight parity: ${studio.report.failures.join(', ')}`);
  }

  const plateName = 'acoustic_sight_plate.png';
  const wavSha256 = hashBytes(master.wav24);
  const source = first.receipt;
  const receipt = createMusicReceipt({
    bundleId: source.bundle_id, seed: source.seed, projectSalt: source.project_salt,
    engineBuild: source.engine_build, authorship: source.authorship, audio: source.audio,
    styleCartridges: source.style_cartridges, kernels: source.kernels,
    computeMode: source.compute_mode, renderBackend: source.render_backend,
    assets: [
      { path: SRAVE_WAV, format: 'wav', bytes: master.wav24.length, sha256: wavSha256 },
      { path: plateName, format: 'png', bytes: copperplate.png.length, sha256: copperplate.sha256,
        dimensions: [copperplate.width, copperplate.height] },
    ],
  });
  const errors = verifyMusicReceipt(receipt, { [SRAVE_WAV]: master.wav24, [plateName]: copperplate.png });
  if (errors.length || receipt.zero_ai_attestation.ai_generated_samples !== 0) {
    throw new Error(`S-rave music receipt verification failed: ${errors.join(', ')}`);
  }
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  const wavPath = join(dir, SRAVE_WAV);
  const platePath = join(dir, plateName);
  const receiptPath = join(dir, 's-rave-133bpm-15s.receipt.json');
  const summary = {
    bpm: sync.bpmMilli / 1000, durationSec: 15, pcmSha256: master.pcmSha256, repeatPcmSha256: second.master.pcmSha256,
    wavSha256, acousticSight: studio.report, copperplateSha256: copperplate.sha256, musicGatePass: first.gate.pass, receipt,
  };
  writeFileSync(wavPath, master.wav24);
  writeFileSync(platePath, copperplate.png);
  writeJson(receiptPath, receipt);
  return { ...summary, wavPath, platePath, receiptPath };
}
