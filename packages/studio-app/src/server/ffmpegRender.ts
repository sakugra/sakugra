/**
 * Lockstep `60.000 fps` Pure-Node `ffmpeg` MP4 Stage Renderer (`ffmpegRender.ts`).
 *
 * Streams raw `RGBA` frames from `StageFrameRenderer` into `resolveFfmpegPath()` (`@sakugra/contracts/node-host`)
 * alongside a stereo 16-bit PCM WAV audio bed (either provided or synthesized from `doc.bpm` & `doc.durationSec`).
 * Zero Python/FastAPI/OpenCV dependencies; portable across Windows 11 and CachyOS Linux.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  createRgbaHardwareH264Stream,
  type CinemaVideoEncoder,
  type ResolvedH264Encoder,
} from '@sakugra/cinema-gpu/node';
import { StageSceneDoc, validate, type AudioAnalysisSpec } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { analyzeBreakcorePcm, encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';
import { decodeAudioFileBundle } from '@sakugra/mocap-bridge/node-ingest';
import { StageFrameRenderer } from '../stage/fxCompositor.ts';
import { resolveRepoAudioPath } from './paths.ts';
import { REPO_ROOT } from './proc.ts';

export interface StageMp4RenderOptions {
  doc: StageSceneDoc;
  outPath: string;
  audio?: AudioAnalysisSpec | null;
  wavBytes?: Uint8Array | null;
  width?: number;
  height?: number;
  fps?: number;
  maxFrames?: number;
  videoEncoder?: CinemaVideoEncoder;
}

export interface StageMp4RenderResult {
  ok: true;
  outPath: string;
  bytes: number;
  sha256: string;
  frames: number;
  fps: number;
  width: number;
  height: number;
  videoEncoderUsed: ResolvedH264Encoder;
}

export async function renderStageMp4ToFile(opts: StageMp4RenderOptions): Promise<StageMp4RenderResult> {
  const errs = validate(StageSceneDoc, opts.doc);
  if (errs.length > 0) throw new Error(`StageSceneDoc invalid: ${errs[0]}`);

  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) throw new Error('ffmpeg binary not found (set CF_FFMPEG_BIN or install system ffmpeg)');

  const width = Math.max(64, Math.min(1920, (opts.width ?? 320) & ~1));
  const height = Math.max(64, Math.min(1920, (opts.height ?? 180) & ~1));
  const fps = opts.fps ?? opts.doc.fps ?? 60;
  const totalFrames = Math.max(2, Math.min(opts.maxFrames ?? 3600, Math.round(opts.doc.duration * fps)));
  const renderDurationSec = totalFrames / fps;

  let wavBytes = opts.wavBytes ?? null;
  let audio = opts.audio ?? null;
  if (!wavBytes || !audio) {
    if (opts.doc.audioFile) {
      const safeAudioPath = resolveRepoAudioPath(REPO_ROOT, opts.doc.audioFile);
      const decoded = decodeAudioFileBundle(safeAudioPath, { durationSec: renderDurationSec, fps });
      if (!wavBytes) wavBytes = decoded.wavBytes;
      if (!audio) audio = decoded.audio;
    } else {
      const pcm = synthesizeStarterBreakcoreStereo(renderDurationSec, 44100, Math.round(opts.doc.bpm || 196));
      if (!wavBytes) wavBytes = encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate);
      if (!audio) audio = analyzeBreakcorePcm(pcm.mono, pcm.sampleRate);
    }
  }

  const outDir = dirname(opts.outPath);
  mkdirSync(outDir, { recursive: true });
  const tmpWavPath = join(outDir, `.tmp_${process.pid}_${Date.now()}.wav`);
  writeFileSync(tmpWavPath, wavBytes);

  const renderer = new StageFrameRenderer({ width, height, fps });
  const stream = createRgbaHardwareH264Stream({
    width,
    height,
    fps,
    outPath: opts.outPath,
    wavPath: tmpWavPath,
    encoder: opts.videoEncoder ?? 'auto',
    ffmpegPath: ffmpeg,
    inputPixelFormat: 'rgba',
    computeMode: 'cpu_exact',
  });

  try {
    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      const rgba = renderer.renderFrame(opts.doc, audio, frameIdx);
      await stream.writeFrame(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength));
    }
    const fin = await stream.finish();
    return {
      ok: true,
      outPath: opts.outPath,
      bytes: fin.bytes,
      sha256: fin.sha256,
      frames: totalFrames,
      fps,
      width,
      height,
      videoEncoderUsed: fin.encoder,
    };
  } catch (err) {
    stream.abort(err instanceof Error ? err : new Error(String(err)));
    throw err;
  } finally {
    rmSync(tmpWavPath, { force: true });
  }
}
