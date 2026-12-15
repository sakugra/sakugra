/**
 * Unified parallel frame runner (Node) shared by every reel driver: jobs [0..totalFrames) fan out over N
 * `worker_threads` (`renderFramePool`), come back strictly in job order with a bounded in-flight window, and stream
 * into zero or more `FrameSink`s (backpressure-safe ffmpeg stdin pipes that hash every byte they are fed):
 * - `openHardwareSink`: rgb24 -> `spawnHardwareH264Pipe` (NVENC -> VAAPI -> VideoToolbox -> libx264, smoke-tested).
 * - `openFfmpegSink` + `x264Bt709Args`: deterministic software libx264 CRF (rgba or rgb24 in, bt709 tv-range tagged).
 * - `openHashSink` / no sink: headless frame extraction (per-job SHA-256 + stream SHA-256, no encoder).
 * A worker module answers jobs with `serveFrameSlices` returning `{ rgb }` or `{ rgba }` (extra fields ride along).
 * `renderParallelFramesToMp4` is the one-sink hardware wrapper; `runWorkerOnce` runs a one-shot worker (a score).
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { Worker } from 'node:worker_threads';
import { renderFramePool } from '@sakugra/asset-vault/node';
import { createRgbaHardwareH264Stream, spawnHardwareH264Pipe, type HardwareH264PipeOptions, type ResolvedH264Encoder } from '@sakugra/cinema-gpu/node';
import { acquireCooperativeWorkerSlot } from '@sakugra/contracts/node-host';

export { rgbaToRgb } from './frameBlit.ts';

/** What a frame worker posts back: `rgb` (rgb24) or `rgba` pixels; extra fields ride along to `onFrame`. */
export interface ParallelFrame {
  rgb: Uint8Array;
}
export type FramePixels = { rgb: Uint8Array; rgba?: undefined } | { rgba: Uint8Array; rgb?: undefined };

/** In-order raw frame sink with backpressure; `rawSha256` covers every byte written (read it after `end`). */
export interface FrameSink<E extends string = string> {
  readonly encoder: E;
  write(px: Uint8Array): Promise<void>;
  /** Close the input and wait for the encoder; rejects on a non-zero exit. */
  end(): Promise<void>;
  kill(): void;
  readonly rawSha256: string;
}

function hashed<E extends string>(encoder: E, write: (px: Uint8Array) => Promise<void>, end: () => Promise<void>, kill: () => void): FrameSink<E> {
  const h = createHash('sha256');
  let hex = '';
  return {
    encoder,
    write: (px) => { h.update(px); return write(px); },
    end,
    kill,
    get rawSha256() { return hex || (hex = h.digest('hex')); },
  };
}

function childSink<E extends string>(child: ChildProcessByStdio<Writable, null, Readable>, encoder: E, closed: Promise<void>): FrameSink<E> {
  closed.catch(() => {}); // observed by `end` / the early-exit race; only keeps it from being unhandled
  child.stdin.on('error', () => {}); // EPIPE surfaces through `closed`
  const early = closed.then(() => Promise.reject(new Error('ffmpeg exited before all frames were written')));
  early.catch(() => {});
  return hashed(encoder,
    async (px) => { if (!child.stdin.write(px)) await Promise.race([once(child.stdin, 'drain'), early]); },
    async () => { child.stdin.end(); await closed; },
    () => void child.kill());
}

/** Headless sink: hashes the stream, encodes nothing. */
export function openHashSink(): FrameSink<'none'> {
  return hashed('none', async () => {}, async () => {}, () => {});
}

/** Hardware H.264 auto-chain: rgb24 stdin (`spawnHardwareH264Pipe`, default) or `inputPixelFormat: 'rgba'` frames. */
export function openHardwareSink(o: HardwareH264PipeOptions & { inputPixelFormat?: 'rgba' | 'rgb24' }): FrameSink<ResolvedH264Encoder> {
  if (o.inputPixelFormat === 'rgba') {
    const s = createRgbaHardwareH264Stream(o);
    return hashed(s.encoder, (px) => s.writeFrame(px), async () => void (await s.finish()), () => s.abort());
  }
  const { child, encoder, closed } = spawnHardwareH264Pipe(o);
  return childSink(child, encoder, closed);
}

export interface FfmpegSinkOptions {
  ffmpeg?: string;
  width: number;
  height: number;
  fps: number;
  /** Raw stdin pixel format (default `rgba`). */
  pixFmt?: 'rgba' | 'rgb24';
  /** Everything after `-i -` (filters, codec, output path), e.g. `x264Bt709Args(out)`. */
  outArgs: readonly string[];
  /** Named in the failure message (`ffmpeg <label> failed: ...`). */
  label?: string;
}

/** `ffmpeg -f rawvideo -pix_fmt <fmt> -s WxH -r fps -i - <outArgs>` as a frame sink. */
export function openFfmpegSink(o: FfmpegSinkOptions): FrameSink {
  const ff = spawn(o.ffmpeg ?? 'ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', o.pixFmt ?? 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', '-', ...o.outArgs], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  ff.stderr.on('data', (d: Buffer) => { err += d; });
  const closed = new Promise<void>((res, rej) => {
    ff.once('error', rej);
    ff.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg${o.label ? ` ${o.label}` : ''} failed: ${err.slice(0, 400)}`))));
  });
  const ci = o.outArgs.indexOf('-c:v');
  return childSink(ff, ci >= 0 ? o.outArgs[ci + 1] : 'ffmpeg', closed);
}

/** Software libx264 CRF tail for `openFfmpegSink` (bt709 tv-range; CRF without VBV is bit-reproducible run to run). */
export function x264Bt709Args(outPath: string, o: { vf?: string; profile?: string; preset?: string; crf?: number } = {}): string[] {
  return ['-vf', o.vf ?? 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', ...(o.profile ? ['-profile:v', o.profile] : []),
    '-preset', o.preset ?? 'medium', '-crf', String(o.crf ?? 17), '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', outPath];
}

export interface ParallelFrameRunOptions<D extends FramePixels> {
  /** Worker module URL (calls `serveFrameSlices`). */
  worker: URL;
  workerData?: unknown;
  /** Jobs 0..totalFrames-1, delivered in order. */
  totalFrames: number;
  /** Default: a cooperative slot (every core but one, shared with other bakes). */
  workers?: number;
  /** Jobs rendered ahead of `onFrame` (default 2 per worker): caps memory at ~maxInFlight frames. */
  maxInFlight?: number;
  /** Expected bytes per job; a mismatch rejects the run. */
  frameBytes?: number | ((job: number) => number);
  /** Sink fed job j (undefined: headless). Each sink is closed right after its last job; all closes are awaited. */
  sinkFor?: (job: number) => FrameSink | undefined;
  /** Record per-job SHA-256 in `frameSha` (all jobs, or those the predicate picks). */
  hashFrames?: boolean | ((job: number) => boolean);
  /** In job order, after the job's pixels reached its sink (`pipeMs` = write + backpressure wait). */
  onFrame?: (job: number, d: D, info: { px: Uint8Array; pipeMs: number }) => void | Promise<void>;
  /** Cooperative-slot label. */
  label?: string;
}

export interface ParallelFrameRunResult {
  frames: number;
  workers: number;
  /** Sparse: set for hashed jobs only. */
  frameSha: string[];
  elapsedMs: number;
}

export async function runParallelFrames<D extends FramePixels>(o: ParallelFrameRunOptions<D>): Promise<ParallelFrameRunResult> {
  const t0 = performance.now();
  const n = o.totalFrames, sinkOf = Array.from({ length: n }, (_, j) => o.sinkFor?.(j)), lastJob = new Map<FrameSink, number>();
  sinkOf.forEach((s, j) => s && lastJob.set(s, j));
  const hashOn = o.hashFrames, frameSha: string[] = [], ends: Promise<void>[] = [];
  const slot = o.workers === undefined ? acquireCooperativeWorkerSlot({ label: o.label ?? 'parallel-frames' }) : null;
  const workers = Math.max(1, Math.floor(o.workers ?? slot!.workers));
  try {
    await renderFramePool<D>({
      worker: o.worker,
      workerData: o.workerData,
      workers,
      maxInFlight: o.maxInFlight,
      frames: Array.from({ length: n }, (_, j) => j),
      onFrame: async (j, d) => {
        const px = (d.rgb ?? d.rgba)!;
        const want = typeof o.frameBytes === 'function' ? o.frameBytes(j) : o.frameBytes;
        if (want !== undefined && px.byteLength !== want) throw new Error(`frame ${j}: ${px.byteLength} bytes, expected ${want}`);
        if (hashOn === true || (typeof hashOn === 'function' && hashOn(j))) frameSha[j] = createHash('sha256').update(px).digest('hex');
        const sink = sinkOf[j], tp = performance.now();
        if (sink) {
          await sink.write(px);
          if (lastJob.get(sink) === j) { const e = sink.end(); e.catch(() => {}); ends.push(e); }
        }
        await o.onFrame?.(j, d, { px, pipeMs: performance.now() - tp });
      },
    });
  } catch (e) {
    for (const s of lastJob.keys()) s.kill();
    throw e;
  } finally {
    slot?.release();
  }
  await Promise.all(ends);
  return { frames: n, workers, frameSha, elapsedMs: Math.round(performance.now() - t0) };
}

export interface ParallelFramePipeOptions<D extends ParallelFrame> extends HardwareH264PipeOptions {
  /** Worker module URL (calls `serveFrameSlices`). */
  worker: URL;
  workerData?: unknown;
  totalFrames: number;
  /** Default: every core but one. */
  workers?: number;
  /** Frames rendered ahead of the encoder (default 2 per worker): caps memory at ~maxInFlight x W x H x 3 bytes. */
  maxInFlight?: number;
  /** Called in frame order once the frame is written. */
  onFrame?: (frame: number, done: D) => void;
}

export interface ParallelFramePipeResult {
  frames: number;
  workers: number;
  encoderUsed: ResolvedH264Encoder;
  rawFramesSha256: string;
  mp4Sha256: string;
  elapsedMs: number;
}

/** rgb24 worker frames -> one hardware-chain H.264 MP4 (`runParallelFrames` + `openHardwareSink`). */
export async function renderParallelFramesToMp4<D extends ParallelFrame = ParallelFrame>(o: ParallelFramePipeOptions<D>): Promise<ParallelFramePipeResult> {
  const sink = openHardwareSink(o);
  const r = await runParallelFrames<D>({
    worker: o.worker, workerData: o.workerData, totalFrames: o.totalFrames, workers: o.workers, maxInFlight: o.maxInFlight, label: o.outPath,
    frameBytes: o.width * o.height * 3, sinkFor: () => sink, onFrame: o.onFrame && ((f, d) => o.onFrame!(f, d)),
  });
  return {
    frames: r.frames,
    workers: r.workers,
    encoderUsed: sink.encoder,
    rawFramesSha256: sink.rawSha256,
    mp4Sha256: createHash('sha256').update(readFileSync(o.outPath)).digest('hex'),
    elapsedMs: r.elapsedMs,
  };
}

/** Spawn `worker` once and resolve with its first message (then terminate it): e.g. a score composed off-thread. */
export function runWorkerOnce<T>(worker: URL, workerData: unknown): Promise<T> {
  return new Promise<T>((res, rej) => {
    const w = new Worker(worker, { workerData });
    w.once('message', (m: T) => { res(m); void w.terminate(); });
    w.once('error', rej);
  });
}
