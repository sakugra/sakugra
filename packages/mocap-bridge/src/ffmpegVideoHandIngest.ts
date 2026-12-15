/**
 * Zero-Python Node + `ffmpeg` RGB24 hand mocap video ingest and Acerola-style
 * edge-directed Sobel ASCII extractor.
 *
 * Exported via `@sakugra/mocap-bridge/video-ingest` so `@sakugra/mocap-bridge`
 * browser/Worker bundles remain 100% Node-free. Zero AI-generated pixels (`ai_generated_pixels: 0`).
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';

export interface ExtractMaskOptions {
  bgRef?: Uint8Array;
  bgThreshold?: number;
  lumaThreshold?: number;
  upperBgFrac?: number;
}

export interface SobelAsciiGrid {
  cols: number;
  rows: number;
  chars: string;
  edgeMag: Uint8Array;
  coverage: number;
}

export interface FfmpegRgbPipeOptions {
  fps?: number;
  outW?: number;
  outH?: number;
  startSec?: number;
  durationSec?: number;
  maxFrames?: number;
}

export interface VideoHandIngestOptions extends FfmpegRgbPipeOptions, ExtractMaskOptions {
  asciiCols?: number;
  asciiRows?: number;
  bgSampleFrames?: readonly number[];
  temporalSmooth?: number;
  emitAscii?: boolean;
  ffmpegPath?: string;
}

export interface VideoHandIngestFrame {
  frameIndex: number;
  tSec: number;
  luma: Uint8Array;
  mask: Uint8Array;
  coverage: number;
  ascii?: SobelAsciiGrid;
}

export interface VideoHandIngestProvenance {
  schema: 'sakugra.hand_mocap_ingest/1.0.0';
  ai_generated_pixels: 0;
  source_path: string;
  source_sha256: string;
  output_sha256: string;
  frame_count: number;
  width: number;
  height: number;
  fps: number;
}

export interface VideoHandIngestResult {
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  frames: VideoHandIngestFrame[];
  provenance: VideoHandIngestProvenance;
}

const ASCII_RAMP = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'] as const;

function assertDimensions(width: number, height: number, label = 'frame'): void {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error(`invalid ${label} dimensions: ${width}x${height}`);
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function assertRgb(rgb: Uint8Array, width: number, height: number, label = 'frame'): void {
  assertDimensions(width, height, label);
  if (rgb.length < width * height * 3) {
    throw new Error(`${label} rgb buffer too small for ${width}x${height}`);
  }
}

/**
 * Resize an RGB24 frame into `dstW x dstH` using bilinear sampling while preserving
 * exact source aspect ratio with black letterbox/pillarbox padding (never squashing).
 */
export function normalizeRgbFrameToAspect(
  rgb: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  assertRgb(rgb, srcW, srcH, 'source');
  assertDimensions(dstW, dstH, 'target');

  const out = new Uint8Array(dstW * dstH * 3);
  const scale = Math.min(dstW / srcW, dstH / srcH);
  const fitW = clampInt(Math.round(srcW * scale), 1, dstW);
  const fitH = clampInt(Math.round(srcH * scale), 1, dstH);
  const offX = Math.floor((dstW - fitW) / 2);
  const offY = Math.floor((dstH - fitH) / 2);

  for (let dy = 0; dy < fitH; dy++) {
    const syRaw = fitH === 1 ? 0 : ((dy + 0.5) * srcH) / fitH - 0.5;
    const sy = syRaw < 0 ? 0 : syRaw > srcH - 1 ? srcH - 1 : syRaw;
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    const wy0 = 1 - fy;

    for (let dx = 0; dx < fitW; dx++) {
      const sxRaw = fitW === 1 ? 0 : ((dx + 0.5) * srcW) / fitW - 0.5;
      const sx = sxRaw < 0 ? 0 : sxRaw > srcW - 1 ? srcW - 1 : sxRaw;
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;
      const wx0 = 1 - fx;

      const i00 = (y0 * srcW + x0) * 3;
      const i10 = (y0 * srcW + x1) * 3;
      const i01 = (y1 * srcW + x0) * 3;
      const i11 = (y1 * srcW + x1) * 3;

      const w00 = wx0 * wy0, w10 = fx * wy0, w01 = wx0 * fy, w11 = fx * fy;
      const dstIdx = ((offY + dy) * dstW + (offX + dx)) * 3;
      for (let c = 0; c < 3; c++) {
        out[dstIdx + c] = clampInt(
          Math.round(rgb[i00 + c] * w00 + rgb[i10 + c] * w10 + rgb[i01 + c] * w01 + rgb[i11 + c] * w11),
          0,
          255,
        );
      }
    }
  }

  return out;
}

/**
 * Build a pixelwise median RGB24 static background reference for the upper `upperFrac`
 * rows across closed-fist / rest frames so static stands or tripods are cleanly rejected.
 */
export function buildStaticBackgroundRef(
  frames: readonly Uint8Array[],
  width: number,
  height: number,
  upperFrac = 0.5,
): Uint8Array {
  assertDimensions(width, height, 'background');
  const frameBytes = width * height * 3;
  const out = new Uint8Array(frameBytes);
  const n = frames.length;
  if (n === 0) return out;

  for (let k = 0; k < n; k++) assertRgb(frames[k], width, height, `frame ${k}`);

  const upperRows = Math.round(height * clamp01(upperFrac));
  if (upperRows <= 0) return out;

  const upperBytes = upperRows * width * 3;
  if (n === 1) {
    out.set(frames[0].subarray(0, upperBytes));
    return out;
  }

  const scratch = new Uint8Array(n);
  const mid = n >> 1;
  const isEven = (n & 1) === 0;

  for (let b = 0; b < upperBytes; b++) {
    for (let k = 0; k < n; k++) scratch[k] = frames[k][b];
    scratch.sort();
    out[b] = isEven ? (scratch[mid - 1] + scratch[mid]) >> 1 : scratch[mid];
  }

  return out;
}

function morphStep(
  src: Uint8Array, dst: Uint8Array, width: number, height: number, rejectedBg: Uint8Array, dilate: boolean,
): void {
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0, yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (rejectedBg[i]) { dst[i] = 0; continue; }
      const xm = x > 0 ? x - 1 : 0, xp = x < width - 1 ? x + 1 : width - 1;
      const a = src[i], b = src[y * width + xm], c = src[y * width + xp], d = src[ym * width + x], e = src[yp * width + x];
      dst[i] = dilate ? a | b | c | d | e : a & b & c & d & e;
    }
  }
}

function floodComponent(
  mask: Uint8Array, mark: Uint8Array, queue: Int32Array, seed: number, width: number, height: number,
): number {
  let qh = 0, qt = 0;
  queue[qt++] = seed;
  mark[seed] = 1;
  while (qh < qt) {
    const cur = queue[qh++];
    const cy = (cur / width) | 0, cx = cur - cy * width;
    for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nb = ny * width + nx;
      if (mask[nb] && !mark[nb]) { mark[nb] = 1; queue[qt++] = nb; }
    }
  }
  return qt;
}

/**
 * Segment a hand silhouette (`0..255`) from an RGB24 frame using optional upper-half
 * static background subtraction, BT.709 luma + YCbCr skin chrominance classification,
 * 3x3 morphological closing, largest connected component filtering, and soft feathering.
 */
export function extractHandSilhouetteMask(
  rgb: Uint8Array,
  width: number,
  height: number,
  opts: ExtractMaskOptions = {},
): Uint8Array {
  assertRgb(rgb, width, height, 'mask');
  const pxCount = width * height;
  const bgRef = opts.bgRef;
  if (bgRef) assertRgb(bgRef, width, height, 'bgRef');

  const bgThreshold = opts.bgThreshold ?? 42;
  const lumaThreshold = opts.lumaThreshold ?? 78;
  const shadowLumaThreshold = Math.max(40, lumaThreshold - 20);
  const upperRows = Math.round(height * clamp01(opts.upperBgFrac ?? 0.5));

  const rawMask = new Uint8Array(pxCount);
  const rejectedBg = new Uint8Array(pxCount);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 3;
      const r = rgb[o];
      const g = rgb[o + 1];
      const b = rgb[o + 2];

      if (bgRef && y < upperRows) {
        const bgDiff =
          Math.abs(r - bgRef[o]) + Math.abs(g - bgRef[o + 1]) + Math.abs(b - bgRef[o + 2]);
        if (bgDiff < bgThreshold) {
          rejectedBg[i] = 1;
          continue;
        }
      }

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      const isWarmSkin =
        r > 96 && g > 72 && b > 54 &&
        r - b >= 14 && r - g >= 5 &&
        cr >= 133 && cr <= 176 && cb >= 82 && cb <= 128 &&
        luma > lumaThreshold;

      const isShadowSkin =
        r > 76 && r - b >= 12 && r - g >= 6 &&
        cr >= 135 && cr <= 178 &&
        luma > shadowLumaThreshold;

      if (isWarmSkin || isShadowSkin) rawMask[i] = 1;
    }
  }

  // Morphological closing (dilate 1 -> erode 1), then keep largest connected component.
  const closedMask = new Uint8Array(pxCount);
  morphStep(rawMask, closedMask, width, height, rejectedBg, true);
  morphStep(closedMask, rawMask, width, height, rejectedBg, false);

  const visited = new Uint8Array(pxCount);
  const queue = new Int32Array(pxCount);
  let bestCount = 0;
  let bestSeed = -1;
  for (let i = 0; i < pxCount; i++) {
    if (!rawMask[i] || visited[i]) continue;
    const count = floodComponent(rawMask, visited, queue, i, width, height);
    if (count > bestCount) {
      bestCount = count;
      bestSeed = i;
    }
  }

  closedMask.fill(0);
  const minComponentPixels = Math.max(1, Math.min(8, Math.floor(pxCount * 0.001)));
  if (bestSeed >= 0 && bestCount >= minComponentPixels) {
    floodComponent(rawMask, closedMask, queue, bestSeed, width, height);
  }

  // Soft cross-feather into 0..255 while keeping static-background-rejected pixels strictly 0.
  const outMask = new Uint8Array(pxCount);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0, yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (rejectedBg[i]) continue;
      const xm = x > 0 ? x - 1 : 0, xp = x < width - 1 ? x + 1 : width - 1;
      const m = (closedMask[i] * 4 + closedMask[y * width + xm] + closedMask[y * width + xp] + closedMask[ym * width + x] + closedMask[yp * width + x]) / 8;
      outMask[i] = clampInt(Math.round(m * 255), 0, 255);
    }
  }
  return outMask;
}

/**
 * Quantize a `0..255` foreground mask into an Acerola-style directional Sobel ASCII
 * grid (`cols x rows`, default `80x45`) with quantized edge magnitudes and exact coverage.
 */
export function quantizeMaskToSobelAscii(
  mask: Uint8Array,
  width: number,
  height: number,
  cols = 80,
  rows = 45,
): SobelAsciiGrid {
  assertDimensions(width, height, 'mask');
  assertDimensions(cols, rows, 'ascii grid');
  const pxCount = width * height;
  if (mask.length < pxCount) {
    throw new Error(`mask buffer too small for ${width}x${height}: got ${mask.length}`);
  }

  const norm = new Float32Array(pxCount);
  let fgPixels = 0;
  for (let i = 0; i < pxCount; i++) {
    norm[i] = mask[i] / 255;
    if (mask[i] >= 128) fgPixels++;
  }
  const coverage = fgPixels / pxCount;
  const sample = (x: number, y: number): number =>
    norm[clampInt(y, 0, height - 1) * width + clampInt(x, 0, width - 1)];

  const edgeMag = new Uint8Array(cols * rows);
  const lines: string[] = [];

  for (let cy = 0; cy < rows; cy++) {
    const y0 = Math.floor((cy * height) / rows), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * height) / rows));
    let rowStr = '';

    for (let cx = 0; cx < cols; cx++) {
      const x0 = Math.floor((cx * width) / cols), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * width) / cols));
      let sumMask = 0, count = 0, peakMag = -1, peakGx = 0, peakGy = 0;

      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          sumMask += norm[py * width + px];
          count++;
          const tl = sample(px - 1, py - 1), tc = sample(px, py - 1), tr = sample(px + 1, py - 1);
          const ml = sample(px - 1, py), mr = sample(px + 1, py);
          const bl = sample(px - 1, py + 1), bc = sample(px, py + 1), br = sample(px + 1, py + 1);
          const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
          const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);
          const m = Math.hypot(gx, gy);
          if (m > peakMag) { peakMag = m; peakGx = gx; peakGy = gy; }
        }
      }

      const avgMask = count > 0 ? sumMask / count : 0;
      edgeMag[cy * cols + cx] = clampInt(Math.round((Math.max(0, peakMag) / 4) * 255), 0, 255);

      let ch = ' ';
      if (peakMag > 0.72) {
        const ang = (Math.atan2(peakGx, peakGy) + Math.PI) % Math.PI;
        if (ang < Math.PI * 0.125 || ang >= Math.PI * 0.875) ch = '-';
        else if (ang < Math.PI * 0.375) ch = '/';
        else if (ang < Math.PI * 0.625) ch = '|';
        else ch = '\\';
      } else if (avgMask > 0.35) {
        ch = ASCII_RAMP[clampInt(Math.round(avgMask * (ASCII_RAMP.length - 1)), 1, ASCII_RAMP.length - 1)];
      }
      rowStr += ch;
    }
    lines.push(rowStr);
  }

  return { cols, rows, chars: lines.join('\n'), edgeMag, coverage };
}

/**
 * Build deterministic `ffmpeg` CLI arguments that auto-rotate via display matrix,
 * scale + pad preserving exact aspect ratio, use `-fps_mode passthrough`, and emit
 * raw `rgb24` frames to `pipe:1`.
 */
export function buildFfmpegRgbPipeArgs(
  videoPath: string,
  opts: FfmpegRgbPipeOptions = {},
): string[] {
  const outW = opts.outW ?? 160;
  const outH = opts.outH ?? 120;
  assertDimensions(outW, outH, 'ffmpeg output');

  const args: string[] = ['-v', 'error'];
  if (opts.startSec !== undefined && opts.startSec > 0) {
    args.push('-ss', String(opts.startSec));
  }
  args.push('-i', resolve(videoPath));
  if (opts.durationSec !== undefined && opts.durationSec > 0) {
    args.push('-t', String(opts.durationSec));
  }

  const vfParts: string[] = [];
  if (opts.fps !== undefined && opts.fps > 0) {
    vfParts.push(`fps=${opts.fps}`);
  }
  vfParts.push(
    `scale=${outW}:${outH}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:black`,
    'format=rgb24',
  );

  args.push('-vf', vfParts.join(','));
  if (opts.maxFrames !== undefined && opts.maxFrames > 0) {
    args.push('-frames:v', String(Math.floor(opts.maxFrames)));
  }
  args.push('-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
  return args;
}

async function sha256FileHex(filePath: string): Promise<string> {
  return await new Promise<string>((resolveHash, rejectHash) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', (err) => rejectHash(err));
    stream.on('end', () => resolveHash(hash.digest('hex')));
  });
}

async function streamFfmpegRgbFrames(
  ffmpeg: string,
  args: string[],
  frameBytes: number,
  maxFrames?: number,
): Promise<Uint8Array[]> {
  return await new Promise<Uint8Array[]>((resolveFrames, rejectFrames) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const frames: Uint8Array[] = [];
    const stderrChunks: Buffer[] = [];
    let carry = Buffer.alloc(0);
    let stoppedEarly = false;

    child.stdout.on('data', (chunk: Buffer) => {
      if (stoppedEarly) return;
      const buf = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
      let offset = 0;
      while (offset + frameBytes <= buf.length) {
        const frameCopy = new Uint8Array(frameBytes);
        frameCopy.set(buf.subarray(offset, offset + frameBytes));
        frames.push(frameCopy);
        offset += frameBytes;
        if (maxFrames !== undefined && frames.length >= maxFrames) {
          stoppedEarly = true;
          child.kill('SIGTERM');
          break;
        }
      }
      carry = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
    });

    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', (err) => rejectFrames(new Error(`ffmpeg hand ingest spawn failed: ${err.message}`)));
    child.on('close', (code) => {
      if (!stoppedEarly && code !== 0) {
        const msg = Buffer.concat(stderrChunks).toString('utf8').trim();
        rejectFrames(new Error(`ffmpeg exited ${code}: ${msg || 'unknown error'}`));
        return;
      }
      resolveFrames(frames);
    });
  });
}

/**
 * Stream RGB24 frames from `ffmpeg -> pipe:1` directly into Node, segment hand silhouettes,
 * quantize directional Sobel ASCII grids, and return deterministic frames + SHA-256 provenance.
 */
export async function extractHandMocapFromVideo(
  videoPath: string,
  opts: VideoHandIngestOptions = {},
): Promise<VideoHandIngestResult> {
  const resolvedPath = resolve(videoPath);
  const ffmpeg = opts.ffmpegPath ?? resolveFfmpegPath();
  if (!ffmpeg) throw new Error('ffmpeg not found on PATH (set SAKUGRA_FFMPEG or CF_FFMPEG)');

  const outW = opts.outW ?? 160;
  const outH = opts.outH ?? 120;
  const fps = opts.fps ?? 60;
  const asciiCols = opts.asciiCols ?? 80;
  const asciiRows = opts.asciiRows ?? 45;
  const emitAscii = opts.emitAscii ?? true;
  const temporalSmooth = clamp01(opts.temporalSmooth ?? 0.28);

  const args = buildFfmpegRgbPipeArgs(resolvedPath, {
    fps,
    outW,
    outH,
    startSec: opts.startSec,
    durationSec: opts.durationSec,
    maxFrames: opts.maxFrames,
  });

  const frameBytes = outW * outH * 3;
  const [sourceSha256, rawFrames] = await Promise.all([
    sha256FileHex(resolvedPath),
    streamFfmpegRgbFrames(ffmpeg, args, frameBytes, opts.maxFrames),
  ]);

  if (rawFrames.length === 0) {
    throw new Error(`no RGB24 frames decoded from ${resolvedPath}`);
  }

  let bgRef = opts.bgRef;
  if (!bgRef && opts.bgSampleFrames && opts.bgSampleFrames.length > 0) {
    const picked = opts.bgSampleFrames
      .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < rawFrames.length)
      .map((idx) => rawFrames[idx]);
    if (picked.length > 0) {
      bgRef = buildStaticBackgroundRef(picked, outW, outH, opts.upperBgFrac ?? 0.5);
    }
  }

  const pxCount = outW * outH;
  const prevMask = new Float32Array(pxCount);
  const outHash = createHash('sha256');
  const frames: VideoHandIngestFrame[] = [];

  for (let f = 0; f < rawFrames.length; f++) {
    const rgb = rawFrames[f];
    const luma = new Uint8Array(pxCount);
    for (let i = 0, o = 0; i < pxCount; i++, o += 3) {
      luma[i] = clampInt(Math.round(0.2126 * rgb[o] + 0.7152 * rgb[o + 1] + 0.0722 * rgb[o + 2]), 0, 255);
    }
    const rawSeg = extractHandSilhouetteMask(rgb, outW, outH, {
      bgRef,
      bgThreshold: opts.bgThreshold,
      lumaThreshold: opts.lumaThreshold,
      upperBgFrac: opts.upperBgFrac,
    });

    const mask = new Uint8Array(pxCount);
    let fgCount = 0;
    for (let i = 0; i < pxCount; i++) {
      const m = rawSeg[i] / 255;
      const sm = f === 0 || temporalSmooth <= 0 ? m : prevMask[i] * temporalSmooth + m * (1 - temporalSmooth);
      prevMask[i] = sm;
      const u8 = clampInt(Math.round(sm * 255), 0, 255);
      mask[i] = u8;
      if (u8 >= 128) fgCount++;
    }

    outHash.update(luma);
    outHash.update(mask);

    const ascii = emitAscii ? quantizeMaskToSobelAscii(mask, outW, outH, asciiCols, asciiRows) : undefined;
    frames.push({
      frameIndex: f,
      tSec: f / fps,
      luma,
      mask,
      coverage: fgCount / pxCount,
      ...(ascii ? { ascii } : {}),
    });
  }

  return {
    width: outW,
    height: outH,
    fps,
    frameCount: frames.length,
    frames,
    provenance: {
      schema: 'sakugra.hand_mocap_ingest/1.0.0',
      ai_generated_pixels: 0,
      source_path: resolvedPath,
      source_sha256: sourceSha256,
      output_sha256: outHash.digest('hex'),
      frame_count: frames.length,
      width: outW,
      height: outH,
      fps,
    },
  };
}
