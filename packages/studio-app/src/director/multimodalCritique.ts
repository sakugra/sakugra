/**
 * True `60 fps` Lightweight Multimodal Review Clip (`multimodalCritique.ts`).
 *
 * Emits a compact `60 fps` (`360x640` or `640x360`, `-crf 24 -maxrate 1300k -bufsize 2600k`, `~5 MB/30s`)
 * review `.mp4` + `.wav` audio slice—NEVER downsampling to `30 fps`—so multimodal models can watch true
 * `60 fps` camera/shatter timing and hear `-14 LUFS` foley directly via `read_file`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CinemaSceneDoc, sha256Hex, validate } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { createWallStreetLightspeedCinemaDoc } from '@sakugra/cinema-gpu';
import { defaultAspectResolution, renderCinemaSceneVulkan } from '@sakugra/cinema-gpu/node';
import { renderAndMasterCinemaAudio } from '@sakugra/sfx-foley';
import { critiqueCutIntention, type IntentionCritiqueReport } from './intentionCritique.ts';

export interface MultimodalCritiqueResult {
  ok: true;
  reviewMp4Path: string;
  reviewWavPath: string;
  bytes: number;
  sha256: string;
  fps: number;
  width: number;
  height: number;
  integratedLufs: number;
  intentionCritique: IntentionCritiqueReport;
}

export async function createMultimodalReviewCut(opts: {
  cinemaDoc?: CinemaSceneDoc;
  sourceMp4Path?: string | null;
  exportRoot: string;
  repoRoot: string;
  startSec?: number;
  durationSec?: number;
  maxFrames?: number;
  allowRawOverride?: boolean;
}): Promise<MultimodalCritiqueResult> {
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) throw new Error('ffmpeg binary not found (set CF_FFMPEG)');

  const doc = opts.cinemaDoc ?? createWallStreetLightspeedCinemaDoc({ durationSec: opts.durationSec ?? 6.0 });
  const errs = validate(CinemaSceneDoc, doc);
  if (errs.length > 0) throw new Error(`CinemaSceneDoc invalid: ${errs[0]}`);

  const [revW, revH] = defaultAspectResolution(doc.aspect, true);
  const fps = 60;
  const reviewsDir = join(opts.exportRoot, '_reviews');
  mkdirSync(reviewsDir, { recursive: true });
  const reviewMp4Path = join(reviewsDir, `${doc.slug}_review_60fps.mp4`);
  const reviewWavPath = join(reviewsDir, `${doc.slug}_review_48k.wav`);

  const mastered = renderAndMasterCinemaAudio(doc, { repoRoot: opts.repoRoot });
  writeFileSync(reviewWavPath, mastered.wavBytes);

  if (opts.sourceMp4Path && existsSync(opts.sourceMp4Path)) {
    mkdirSync(dirname(reviewMp4Path), { recursive: true });
    const trimArgs: string[] = ['-y', '-v', 'error'];
    if (opts.startSec !== undefined && opts.startSec > 0) trimArgs.push('-ss', String(opts.startSec));
    trimArgs.push('-i', opts.sourceMp4Path);
    if (opts.durationSec !== undefined && opts.durationSec > 0) trimArgs.push('-t', String(opts.durationSec));
    trimArgs.push(
      '-vf',
      `scale=${revW}:${revH}:flags=lanczos`,
      '-r',
      '60',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-maxrate',
      '1300k',
      '-bufsize',
      '2600k',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      reviewMp4Path,
    );
    const ff = spawnSync(ffmpeg, trimArgs, { encoding: 'utf8', windowsHide: true });
    if (ff.status !== 0) throw new Error(`ffmpeg review transcode failed: ${ff.stderr}`);
  } else {
    renderCinemaSceneVulkan({
      doc,
      outPath: reviewMp4Path,
      repoRoot: opts.repoRoot,
      width: revW,
      height: revH,
      maxFrames: opts.maxFrames,
      wavBytes: mastered.wavBytes,
    });
  }

  const mp4Bytes = new Uint8Array(readFileSync(reviewMp4Path));
  const intentionCritique = critiqueCutIntention({
    cinemaDoc: doc,
    allowRawOverride: opts.allowRawOverride,
  });

  return {
    ok: true,
    reviewMp4Path: reviewMp4Path.replace(/\\/g, '/'),
    reviewWavPath: reviewWavPath.replace(/\\/g, '/'),
    bytes: statSync(reviewMp4Path).size,
    sha256: sha256Hex(mp4Bytes),
    fps,
    width: revW,
    height: revH,
    integratedLufs: mastered.integratedLufs,
    intentionCritique,
  };
}
