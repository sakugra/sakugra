/**
 * Dual output: a bit-reproducible archival MP4 (libx264 CRF 16, lossless ALAC audio) plus a mobile shareable MP4
 * transcoded from that archive (CRF 22 VBV-capped, 256k AAC). The mobile file is size-guarded for social upload.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import type { FrameSink } from './parallelFramePipe.ts';

const MB = 1024 * 1024;
export const MOBILE_SOFT_LIMIT_BYTES = 100 * MB;
export const MOBILE_HARD_LIMIT_BYTES = 200 * MB;
export const MOBILE_TARGET_BYTES = 95 * MB;
const MOBILE_AUDIO_BPS = 256_000;
const MOBILE_DEFAULT_MAXRATE_BPS = 14_000_000;

export interface MobileLimits { softBytes?: number; hardBytes?: number }

export interface MobileOutput {
  path: string; sha256: string; bytes: number; crf: 22; audioCodec: 'aac' | null;
  maxrate: string; reencoded: boolean;
}

export interface DualOutputOptions {
  ffmpeg: string;
  width: number;
  height: number;
  fps: number;
  /** Mastered audio muxed losslessly (ALAC) into the archive, then re-encoded to AAC for mobile. */
  wavPath?: string;
  archivePath: string;
  mobilePath: string;
  /** Used to derive the size-guard bitrate. */
  durationSec: number;
  preset?: string;
  /** Feed every raw frame to `sink` in order; do not call `sink.end()` (it is called for you). */
  writeFrames: (sink: FrameSink) => Promise<void>;
  /** Test seam: override the 100 MB re-encode and 200 MB failure thresholds. */
  limits?: MobileLimits;
}

export interface DualOutputResult {
  archive: { path: string; sha256: string; bytes: number; rawFramesSha256: string; crf: 16; audioCodec: 'alac' | null };
  mobile: MobileOutput;
}

/** The mobile transcode argument vector (archive in, mobile out). */
export function mobileMp4Args(archivePath: string, mobilePath: string, rate: { maxrate: string; bufsize: string } = { maxrate: '14M', bufsize: '28M' }): string[] {
  return ['-y', '-v', 'error', '-i', archivePath,
    '-c:v', 'libx264', '-crf', '22', '-maxrate', rate.maxrate, '-bufsize', rate.bufsize, '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-flags:a', '+bitexact',
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', '-threads:v', '1', mobilePath];
}

/** Size-guard bitrate (bits/s) that lands a `durationSec` clip near 95 MiB including 256 kbps audio. */
export function guardMaxrateBps(durationSec: number): number {
  return Math.max(1, Math.floor((MOBILE_TARGET_BYTES * 8) / durationSec - MOBILE_AUDIO_BPS));
}

function transcode(ffmpeg: string, args: string[]): void {
  const r = spawnSync(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`ffmpeg mobile transcode failed: ${(r.stderr ?? '').slice(0, 400)}`);
}

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Transcode `archivePath` to the mobile MP4; re-encode once above the soft limit, throw above the hard limit. */
export function encodeMobileFromArchive(o: {
  ffmpeg: string; archivePath: string; mobilePath: string; durationSec: number; hasAudio?: boolean; limits?: MobileLimits;
}): MobileOutput {
  if (!(o.durationSec > 0)) throw new RangeError('encodeMobileFromArchive requires durationSec > 0');
  const soft = o.limits?.softBytes ?? MOBILE_SOFT_LIMIT_BYTES;
  const hard = o.limits?.hardBytes ?? MOBILE_HARD_LIMIT_BYTES;
  transcode(o.ffmpeg, mobileMp4Args(o.archivePath, o.mobilePath));
  let maxrate = '14M';
  let reencoded = false;
  let bytes = statSync(o.mobilePath).size;
  if (bytes > soft) {
    // The guard only ever lowers the rate; very short clips would otherwise overflow x264's maxrate range.
    const bps = Math.min(guardMaxrateBps(o.durationSec), MOBILE_DEFAULT_MAXRATE_BPS);
    maxrate = String(bps);
    transcode(o.ffmpeg, mobileMp4Args(o.archivePath, o.mobilePath, { maxrate, bufsize: String(bps * 2) }));
    reencoded = true;
    bytes = statSync(o.mobilePath).size;
    if (bytes > hard) {
      rmSync(o.mobilePath, { force: true });
      throw new Error(`Mobile MP4 is ${bytes} bytes after the size-guard re-encode (hard limit ${hard}); shorten the film or lower the resolution`);
    }
  }
  return { path: o.mobilePath, sha256: sha256(o.mobilePath), bytes, crf: 22, audioCodec: o.hasAudio === false ? null : 'aac', maxrate, reencoded };
}

export async function encodeDualOutput(o: DualOutputOptions): Promise<DualOutputResult> {
  if (!(o.durationSec > 0)) throw new RangeError('encodeDualOutput requires durationSec > 0');
  const sink = openFilmMp4Sink({
    ffmpeg: o.ffmpeg, outPath: o.archivePath, width: o.width, height: o.height, fps: o.fps,
    wavPath: o.wavPath, audioCodec: 'alac', preset: o.preset, crf: 16,
  });
  try {
    await o.writeFrames(sink);
    await sink.end();
  } catch (error) {
    sink.kill();
    throw error;
  }
  const mobile = encodeMobileFromArchive({
    ffmpeg: o.ffmpeg, archivePath: o.archivePath, mobilePath: o.mobilePath, durationSec: o.durationSec,
    hasAudio: Boolean(o.wavPath), limits: o.limits,
  });
  return {
    archive: {
      path: o.archivePath, sha256: sha256(o.archivePath), bytes: statSync(o.archivePath).size,
      rawFramesSha256: sink.rawSha256, crf: 16, audioCodec: o.wavPath ? 'alac' : null,
    },
    mobile,
  };
}
