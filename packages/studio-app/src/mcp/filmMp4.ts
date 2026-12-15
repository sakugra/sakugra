import {
  constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FilmDoc, assertValid, hashFilm, resolveStyleCartridge } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { encodeMobileFromArchive, type MobileOutput } from '../encode/dualOutput.ts';
import { openFfmpegSink, runParallelFrames, x264Bt709Args } from '../encode/parallelFramePipe.ts';
import { listFilmStyleCuts, resolveFilmFrameState } from '../film/filmTimeline.ts';
import type { ReceiptMode } from '../film/receiptCardRender.ts';
import { assertRenderableDuration } from './filmPlanning.ts';
import { renderTimelineFrame, type FilmFrameInput } from './filmFrame.ts';
import { auditVisualReadabilityGate10 } from './readabilityGate.ts';
import { withProvenanceReceipt, type ReceiptArtifact } from './receiptMiddleware.ts';

export interface FilmMp4Options {
  filmDoc: FilmDoc;
  outPath: string;
  width: number;
  height: number;
  exactCpuProof?: boolean;
  alchemy?: boolean;
  media?: unknown;
  receiptMode?: ReceiptMode;
  profile?: 'master' | 'social';
}

interface FilmMp4SinkOptions {
  ffmpeg: string;
  outPath: string;
  width: number;
  height: number;
  fps: number;
  wavPath?: string;
  /** Audio codec when `wavPath` is supplied: `aac` (browser-compatible stereo 256k, default) or `alac` (sample-exact lossless archival opt-in). */
  audioCodec?: 'alac' | 'aac';
  preset?: string;
  /** x264 CRF (default 17; the dual-output archive uses 16). */
  crf?: number;
}

/** Stream FilmDoc frames through software H.264. A supplied WAV is muxed with 256k stereo AAC (default) or ALAC (archival opt-in). */
export function openFilmMp4Sink({ ffmpeg, outPath, width, height, fps, wavPath, audioCodec = 'aac', preset, crf }: FilmMp4SinkOptions) {
  const audioArgs = wavPath
    ? audioCodec === 'aac'
      ? ['-i', wavPath, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-flags:a', '+bitexact']
      : ['-i', wavPath, '-map', '0:v', '-map', '1:a', '-c:a', 'alac', '-flags:a', '+bitexact']
    : ['-an'];
  return openFfmpegSink({
    ffmpeg, width, height, fps, label: 'FilmDoc',
    outArgs: [
      ...audioArgs,
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1',
      '-filter_threads', '1', '-threads:v', '1', '-movflags', '+faststart', ...x264Bt709Args(outPath, { preset, crf }),
    ],
  });
}

async function encodeTimeline(input: FilmFrameInput, outPath: string, ffmpeg: string, checkReadability: boolean) {
  const { film, width, height } = input;
  const { fps, durationFrames } = film.header;
  const sink = openFilmMp4Sink({ ffmpeg, outPath, width, height, fps });
  const proofFrame = film.lanes.shots.find((shot) => !shot.receiptCard || shot.receiptCard.fromFrame > shot.fromFrame)?.fromFrame ?? 0;
  let gate10: { status: string; subjectMaskedNegativeSpacePct: number } | undefined;
  const audit = (frame: number, { rgba }: { rgba: Uint8Array }) => {
    if (!checkReadability || frame !== proofFrame) return;
    const { shot, cartridge } = resolveFilmFrameState(film, proofFrame);
    const bgHex = shot.receiptCard?.fromFrame === frame ? '#F7F3EA' : `#${cartridge.bgHex}`;
    const { status, subjectMaskedNegativeSpacePct } = auditVisualReadabilityGate10({ width, height, rgba, bgHex });
    gate10 = { status, subjectMaskedNegativeSpacePct };
  };
  try {
    const worker = new URL('./filmFrameWorker.ts', import.meta.url);
    if (existsSync(fileURLToPath(worker))) {
      await runParallelFrames<{ rgba: Uint8Array }>({
        worker, workerData: input, workers: 2, totalFrames: durationFrames, frameBytes: width * height * 4,
        sinkFor: () => sink, onFrame: audit,
      });
    } else {
      // The single-file customer runtime embeds the same renderer but has no separate worker module.
      for (let frame = 0; frame < durationFrames; frame++) {
        const pixels = renderTimelineFrame(input, frame);
        await sink.write(pixels.rgba);
        audit(frame, pixels);
      }
      await sink.end();
    }
  } catch (error) {
    sink.kill();
    throw error;
  }
  return { rawFramesSha256: sink.rawSha256, gate10 };
}

/** Render a fixed 60 fps FilmDoc and publish its MP4 and verified zero-AI sidecar. */
export async function renderFilmMp4({ filmDoc, outPath, width, height, exactCpuProof, alchemy, media, receiptMode, profile }: FilmMp4Options) {
  assertValid(FilmDoc, filmDoc);
  assertRenderableDuration(filmDoc);
  if (![width, height].every((n) => Number.isInteger(n) && n >= 64 && n <= 1920 && n % 2 === 0)) {
    throw new Error('Film MP4 dimensions must be even integers from 64 to 1920');
  }
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) throw new Error('FFmpeg with libx264 is required to export a film');
  const film = structuredClone(filmDoc);
  const filmSha256 = hashFilm(film);
  const styleCuts = listFilmStyleCuts(film);
  const stageCartridges = alchemy ? film.lanes.stage?.layers.flatMap((layer) =>
    layer.cartridgeId ? [resolveStyleCartridge(layer.cartridgeId)!.id] : []) ?? [] : [];
  const cartridgeIds = [...new Set([...styleCuts.map((cut) => cut.cartridgeId), ...stageCartridges])];
  const input: FilmFrameInput = { film, filmSha256, width, height, cartridgeIds, alchemy, media, ...(receiptMode ? { receiptMode } : {}) };

  const dir = dirname(outPath);
  mkdirSync(dir, { recursive: true });
  const staging = mkdtempSync(join(dir, '.film-'));
  try {
    const mp4File = join(staging, 'film.mp4');
    const { rawFramesSha256, gate10 } = await encodeTimeline(input, mp4File, ffmpeg, true);
    const mp4 = new Uint8Array(readFileSync(mp4File));
    let exact: boolean | undefined;
    if (exactCpuProof) {
      const repeatFile = join(staging, 'repeat.mp4');
      const repeated = await encodeTimeline(input, repeatFile, ffmpeg, false);
      exact = rawFramesSha256 === repeated.rawFramesSha256 && Buffer.from(mp4).equals(readFileSync(repeatFile));
      if (!exact) throw new Error('Film MP4 failed the second-render determinism check');
    }
    const mobileFile = join(staging, 'film.mobile.mp4');
    const mobileOutPath = /\.mp4$/i.test(outPath) ? outPath.replace(/\.mp4$/i, '.mobile.mp4') : `${outPath}.mobile.mp4`;
    let mobileResult: MobileOutput | undefined;
    let mobileBytes: Uint8Array | undefined;
    if (profile === 'social') {
      mobileResult = encodeMobileFromArchive({
        ffmpeg,
        archivePath: mp4File,
        mobilePath: mobileFile,
        durationSec: film.header.durationFrames / film.header.fps,
        hasAudio: false,
      });
      mobileBytes = new Uint8Array(readFileSync(mobileFile));
    }
    const assetPath = `film/${film.header.slug}.mp4`;
    const artifacts: ReceiptArtifact[] = [
      { path: assetPath, buffer: mp4, dimensions: [width, height], format: 'mp4' },
      ...(mobileBytes ? [{ path: `film/${film.header.slug}.mobile.mp4`, buffer: mobileBytes, dimensions: [width, height] as [number, number], format: 'mp4' as const }] : []),
    ];
    const baseKernels = alchemy ? ['studio-app/alchemyPipeline', 'studio-app/parallelFramePipe', 'ffmpeg/libx264_bitexact'] : [
      'studio-app/resolveFilmFrameState', 'studio-app/renderFilmShotStyleCut', 'studio-app/renderShotPeelFrame',
      'studio-app/renderReceiptCardFrame', 'studio-app/parallelFramePipe', 'ffmpeg/libx264_bitexact',
    ];
    const { receipt, verified } = withProvenanceReceipt({
      bundleId: `sakugra-film-${filmSha256}`,
      seed: parseInt(filmSha256.slice(0, 8), 16),
      styleCartridges: cartridgeIds,
      kernels: mobileResult ? [...baseKernels, 'dualOutput/mobile_crf22_aac'] : baseKernels,
      computeMode: 'cpu_exact',
      renderBackend: 'cpu_detmath',
    }, artifacts);
    if (!verified) throw new Error('Film MP4 failed receipt verification');
    const sidecar = join(staging, 'film.mp4.receipt.json');
    const receiptPath = `${outPath}.receipt.json`;
    writeFileSync(sidecar, `${JSON.stringify(receipt, null, 2)}\n`);
    const previousMp4 = existsSync(outPath) ? join(staging, 'previous.mp4') : null;
    if (previousMp4) copyFileSync(outPath, previousMp4, constants.COPYFILE_FICLONE);
    renameSync(mp4File, outPath);
    try {
      renameSync(sidecar, receiptPath);
      if (mobileResult) renameSync(mobileFile, mobileOutPath);
    } catch (error) {
      if (previousMp4) renameSync(previousMp4, outPath);
      else unlinkSync(outPath);
      throw error;
    }
    return {
      outPath, receiptPath, receipt, verified, sha256: receipt.assets.find((asset) => asset.path === assetPath)!.sha256,
      filmSha256, rawFramesSha256, styleCuts, bytes: mp4.byteLength, frames: film.header.durationFrames,
      fps: film.header.fps, width, height, encoder: 'libx264' as const, gate10,
      ...(exact === undefined ? {} : { exactCpuProof: exact }),
      ...(mobileResult ? { mobilePath: mobileOutPath, mobile: { ...mobileResult, path: mobileOutPath } } : {}),
    };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
