/**
 * Auto QA Proxy Generator (`qaProxy.ts`).
 *
 * Whenever a rendered master MP4 exceeds `maxMasterMiB` (default `90 MiB`), automatically
 * transcodes a lightweight `<= 720w` CRF 21 `< 85 MiB` review proxy (`<stem>_qa_proxy.mp4`)
 * using `-fps_mode vfr` (never legacy `-vsync`) and `-movflags +faststart`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, extname, join, basename } from 'node:path';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';

export interface QaProxyOptions {
  readonly maxMasterMiB?: number;
  readonly maxWidth?: number;
  readonly crf?: number;
  readonly outPath?: string;
  readonly ffmpegPath?: string;
}

export interface QaProxyResult {
  readonly generated: boolean;
  readonly reason: string;
  readonly masterBytes: number;
  readonly proxyPath: string | null;
  readonly proxyBytes: number | null;
}

/** Build deterministic FFmpeg CLI arguments for a `< 85 MiB` `720w` CRF 21 QA review proxy. */
export function buildQaProxyArgs(
  masterPath: string,
  proxyPath: string,
  opts: { readonly maxWidth?: number; readonly crf?: number } = {},
): string[] {
  const maxWidth = Math.max(320, Math.round(opts.maxWidth ?? 720) & ~1);
  const crf = Math.max(16, Math.min(32, Math.round(opts.crf ?? 21)));
  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    masterPath,
    '-vf',
    `scale='min(${maxWidth},iw)':-2:flags=lanczos`,
    '-fps_mode',
    'vfr',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(crf),
    '-maxrate',
    '4500k',
    '-bufsize',
    '9000k',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    proxyPath,
  ];
}

/** Generate a `<stem>_qa_proxy.mp4` automatically when `masterPath` exceeds `maxMasterMiB` (default `90 MiB`). */
export function ensureQaProxyIfLarge(masterPath: string, opts: QaProxyOptions = {}): QaProxyResult {
  if (!existsSync(masterPath)) {
    return { generated: false, reason: 'master file not found', masterBytes: 0, proxyPath: null, proxyBytes: null };
  }
  const masterBytes = statSync(masterPath).size;
  const thresholdBytes = Math.max(1, opts.maxMasterMiB ?? 90) * 1024 * 1024;
  if (masterBytes <= thresholdBytes) {
    return { generated: false, reason: 'master within size budget', masterBytes, proxyPath: null, proxyBytes: null };
  }
  const ffmpeg = opts.ffmpegPath ?? resolveFfmpegPath();
  if (!ffmpeg) {
    return { generated: false, reason: 'ffmpeg not found', masterBytes, proxyPath: null, proxyBytes: null };
  }
  const ext = extname(masterPath) || '.mp4';
  const stem = basename(masterPath, ext);
  const proxyPath = opts.outPath ?? join(dirname(masterPath), `${stem}_qa_proxy.mp4`);
  const args = buildQaProxyArgs(masterPath, proxyPath, { maxWidth: opts.maxWidth, crf: opts.crf });
  const run = spawnSync(ffmpeg, args, { encoding: 'utf8', timeout: 180_000, windowsHide: true });
  if (run.error || run.status !== 0 || !existsSync(proxyPath)) {
    return {
      generated: false,
      reason: `ffmpeg proxy transcode failed: ${run.error?.message ?? (run.stderr || '').slice(0, 200)}`,
      masterBytes,
      proxyPath: null,
      proxyBytes: null,
    };
  }
  return {
    generated: true,
    reason: 'master exceeded threshold; generated QA proxy',
    masterBytes,
    proxyPath,
    proxyBytes: statSync(proxyPath).size,
  };
}
