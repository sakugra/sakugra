/**
 * Off-Screen Godot 4.7.2 Forward+ Vulkan `--write-movie` & FFmpeg VBV Pipe (`moviePipe.ts`).
 *
 * Node-only entry (`@sakugra/cinema-gpu/node`):
 *  - Bakes `60 Hz` `EvaluatedCinemaCamera` frames (`SPLINE_DOLLY`, `BULLET_TIME_ORBIT` + `simTime(t)`, `VERTIGO_DOLLY_ZOOM`).
 *  - Runs Godot 4.7.2 Forward+ (`vulkan`) `--write-movie <raw.avi> --fixed-fps <fps>` off-screen (`-4000,-4000`)
 *    eliminating the `75%` Playwright screenshot IPC bottleneck.
 *  - Encodes both a VBV-capped H.264 master MP4 (`-crf 19 -maxrate 16M -bufsize 32M`) and an optional
 *    true `60 fps` lightweight review MP4 (`360x640` / `640x360`, `-crf 24 -maxrate 1300k -bufsize 2600k`, `~5 MB/30s`).
 */
import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CinemaSceneDoc, sha256Hex, validate, type AudioAnalysisSpec, type EffectiveComputeMode } from '@sakugra/contracts';
import {
  godotOffscreenDisplayArgs,
  isolatedToolEnv,
  resolveFfmpegPath,
  resolveGodotPath,
  resolveVaapiDevice,
} from '@sakugra/contracts/node-host';
import { analyzeBreakcorePcm, encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';
import { bakeCameraTrackFrames, type EvaluatedCinemaCamera } from './cameraRig.ts';

const RUNTIME_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'godot-runtime');

export type CinemaVideoEncoder = 'auto' | 'libx264' | 'h264_nvenc' | 'h264_videotoolbox' | 'h264_amf' | 'h264_vaapi';
export type ResolvedH264Encoder = Exclude<CinemaVideoEncoder, 'auto'>;
export type MoviePipeProfile = 'archival' | 'social_master' | 'qa_proxy';

/** Compute duration-aware VBV `-maxrate` (kbps) targeting `<= 185 MiB` (`social_master`) or `<= 90 MiB` (`qa_proxy`). */
export function computeProfileBitrateKbps(
  profile: MoviePipeProfile,
  durationSec = 60,
  audioBitrateKbps = profile === 'qa_proxy' ? 128 : 256,
): number {
  if (profile === 'archival') return 16_000;
  const budgetMiB = profile === 'qa_proxy' ? 90 : 185;
  const capKbps = profile === 'qa_proxy' ? 12_000 : 28_000;
  const dur = Math.max(1, Number.isFinite(durationSec) ? durationSec : 60);
  const audioBps = Math.max(0, audioBitrateKbps) * 1000;
  const maxBps = Math.floor((budgetMiB * 1024 * 1024 * 8) / dur - audioBps);
  return Math.max(250, Math.min(capKbps, Math.floor(maxBps / 1000)));
}

const PROBEABLE_H264_ENCODERS: readonly ResolvedH264Encoder[] = [
  'h264_nvenc',
  'h264_videotoolbox',
  'h264_amf',
  'h264_vaapi',
  'libx264',
];
const encoderProbeCache = new Map<string, Set<ResolvedH264Encoder>>();

/** Probe FFmpeg for available H.264 encoders (memoized per `ffmpegPath` when using default `spawnSync`). */
export function probeAvailableH264Encoders(
  ffmpegPath?: string,
  opts?: { spawnFn?: typeof spawnSync; env?: NodeJS.ProcessEnv },
): Set<ResolvedH264Encoder> {
  const bin = ffmpegPath ?? resolveFfmpegPath();
  if (!bin) return new Set(['libx264']);
  if (!opts?.spawnFn && encoderProbeCache.has(bin)) {
    return new Set(encoderProbeCache.get(bin)!);
  }
  const found = new Set<ResolvedH264Encoder>();
  try {
    const run = (opts?.spawnFn ?? spawnSync)(bin, ['-hide_banner', '-encoders'], {
      env: opts?.env,
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    });
    if (!run.error && (run.status === 0 || run.status === null)) {
      for (const line of String(run.stdout ?? '').split(/\r?\n/)) {
        for (const enc of PROBEABLE_H264_ENCODERS) {
          if (new RegExp(`\\b${enc}\\b`).test(line)) found.add(enc);
        }
      }
    }
  } catch {
    // Fall back safely below
  }
  if (found.size === 0) found.add('libx264');
  if (!opts?.spawnFn) encoderProbeCache.set(bin, new Set(found));
  return found;
}

/** Resolve requested H.264 encoder against host capabilities with zero-crash software fallback. */
export function resolveH264Encoder(
  requested?: CinemaVideoEncoder,
  opts?: { available?: ReadonlySet<string>; platform?: NodeJS.Platform; vaapiDevice?: string | null; ffmpegPath?: string },
): { encoder: ResolvedH264Encoder; fallbackFrom: CinemaVideoEncoder | null; reason: string } {
  const platform = opts?.platform ?? process.platform;
  const available = opts?.available ?? probeAvailableH264Encoders(opts?.ffmpegPath);
  const vaapiDevice = opts && 'vaapiDevice' in opts ? opts.vaapiDevice : (platform === 'linux' ? resolveVaapiDevice() : null);

  if (requested === 'auto') {
    let encoder: ResolvedH264Encoder = 'libx264';
    if (platform === 'darwin') {
      encoder = available.has('h264_videotoolbox') ? 'h264_videotoolbox' : 'libx264';
    } else if (platform === 'linux') {
      if (available.has('h264_nvenc')) encoder = 'h264_nvenc';
      else if (available.has('h264_vaapi') && vaapiDevice) encoder = 'h264_vaapi';
      else if (available.has('h264_amf')) encoder = 'h264_amf';
    } else if (platform === 'win32') {
      if (available.has('h264_nvenc')) encoder = 'h264_nvenc';
      else if (available.has('h264_amf')) encoder = 'h264_amf';
    }
    return { encoder, fallbackFrom: null, reason: `auto selected ${encoder} on ${platform}` };
  }

  if (!requested || requested === 'libx264') {
    return { encoder: 'libx264', fallbackFrom: null, reason: 'software libx264 selected' };
  }

  if (available.has(requested) && (requested !== 'h264_vaapi' || Boolean(vaapiDevice))) {
    return { encoder: requested, fallbackFrom: null, reason: `${requested} available` };
  }

  return {
    encoder: 'libx264',
    fallbackFrom: requested,
    reason: `${requested} unavailable on host; fell back to libx264`,
  };
}

/** Build FFmpeg pre-input and codec arguments for a resolved H.264 encoder. */
export function buildH264EncodeArgs(
  encoder: ResolvedH264Encoder,
  vaapiDevice?: string | null,
  opts?: { readonly profile?: MoviePipeProfile; readonly durationSec?: number; readonly audioBitrateKbps?: number },
): { preInputArgs: string[]; codecArgs: string[] } {
  const profile: MoviePipeProfile = opts?.profile ?? 'archival';
  const archival = profile === 'archival';
  const crf = archival ? '19' : profile === 'qa_proxy' ? '21' : '20';
  const maxKbps = archival ? 16_000 : computeProfileBitrateKbps(profile, opts?.durationSec, opts?.audioBitrateKbps);
  const avg = archival ? '12M' : `${Math.max(200, Math.round(maxKbps * 0.8))}k`;
  const maxrate = archival ? '16M' : `${maxKbps}k`;
  const bufsize = archival ? '32M' : `${maxKbps * 2}k`;
  switch (encoder) {
    case 'h264_nvenc':
      return { preInputArgs: [], codecArgs: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', crf, '-b:v', avg, '-maxrate', maxrate, '-bufsize', bufsize, '-pix_fmt', 'yuv420p'] };
    case 'h264_videotoolbox':
      return { preInputArgs: [], codecArgs: ['-c:v', 'h264_videotoolbox', '-b:v', avg, '-maxrate', maxrate, '-bufsize', bufsize, '-pix_fmt', 'yuv420p'] };
    case 'h264_amf':
      return { preInputArgs: [], codecArgs: ['-c:v', 'h264_amf', '-rc', 'vbr_peak', '-b:v', avg, '-maxrate', maxrate, '-bufsize', bufsize, '-pix_fmt', 'yuv420p'] };
    case 'h264_vaapi':
      return {
        preInputArgs: vaapiDevice ? ['-vaapi_device', vaapiDevice] : [],
        codecArgs: ['-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-rc_mode', 'VBR', '-b:v', avg, '-maxrate', maxrate, ...(archival ? [] : ['-bufsize', bufsize])],
      };
    case 'libx264':
      return { preInputArgs: [], codecArgs: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', crf, '-maxrate', maxrate, '-bufsize', bufsize, '-pix_fmt', 'yuv420p'] };
  }
}

/** Streaming pipe preference: NVIDIA -> VAAPI (AMD/Intel, e.g. RX 9070 XT) -> Apple -> software. */
export const HARDWARE_H264_PIPE_CHAIN: readonly ResolvedH264Encoder[] = ['h264_nvenc', 'h264_vaapi', 'h264_videotoolbox', 'libx264'];
const smokeCache = new Map<string, boolean>();

export interface HardwareH264PipeOptions {
  /** Raw rgb24 frame size arriving on stdin. */
  width: number;
  height: number;
  fps: number;
  outPath: string;
  /** Muxed as AAC 256k 48 kHz (`-shortest`) unless `audioCodec` / `exactLengthMatch` override. */
  wavPath?: string;
  /** Audio codec when `wavPath` is provided (`'aac'` default; `'flac'` for lossless master muxing). */
  audioCodec?: 'aac' | 'flac';
  /** AAC audio bitrate in kbps when `audioCodec` is `'aac'` (default `256`). */
  audioBitrateKbps?: number;
  /** When `true`, omit `-shortest` (caller already asserted `totalSamples === totalFrames * 800`). */
  exactLengthMatch?: boolean;
  /** Nearest-neighbour output size (pixel-art upscale), e.g. `[1080, 1920]`. */
  scale?: readonly [number, number];
  /** `auto` (default) walks `HARDWARE_H264_PIPE_CHAIN`; a named encoder still falls back to libx264 if its smoke test fails. */
  encoder?: CinemaVideoEncoder;
  ffmpegPath?: string;
  /** Output preset: `'archival'` (default, bit-exact), `'social_master'` (`<= 185 MiB`), or `'qa_proxy'` (`<= 720w`, `<= 90 MiB`). */
  profile?: MoviePipeProfile;
  /** Duration in seconds for duration-aware VBV budgeting when `profile !== 'archival'`. */
  durationSec?: number;
}

/** ffmpeg args (no output) for rgb24 on stdin -> optional nearest scale -> bt709 tv-range -> `encoder` (+ WAV audio). */
export function buildHardwarePipeArgs(encoder: ResolvedH264Encoder, o: Omit<HardwareH264PipeOptions, 'outPath'>, vaapiDevice?: string | null): string[] {
  const profile: MoviePipeProfile = o.profile ?? 'archival';
  const audioBitrateKbps = o.audioBitrateKbps ?? (profile === 'qa_proxy' ? 128 : 256);
  const { preInputArgs, codecArgs } = buildH264EncodeArgs(encoder, vaapiDevice, { profile, durationSec: o.durationSec, audioBitrateKbps });
  const vi = codecArgs.indexOf('-vf');
  const hw = vi >= 0 ? codecArgs.splice(vi, 2)[1] : null;
  // frame-threaded libx264 + VBV is not bit-reproducible run to run; plain CRF is, so the mp4 SHA-256 stays checkable
  if (encoder === 'libx264' && profile === 'archival') {
    for (const f of ['-maxrate', '-bufsize']) codecArgs.splice(codecArgs.indexOf(f), 2);
  }
  const srcW = o.scale ? o.scale[0] : o.width;
  const srcH = o.scale ? o.scale[1] : o.height;
  const proxyScale = profile === 'qa_proxy' && srcW > 720
    ? `scale=720:${Math.max(2, Math.round((srcH * 720) / srcW / 2) * 2)}:flags=lanczos`
    : null;
  const scaleFilter = o.scale
    ? `scale=${o.scale[0]}:${o.scale[1]}:flags=neighbor${proxyScale ? `,${proxyScale}` : ''},format=rgb24`
    : proxyScale ?? 'pad=ceil(iw/2)*2:ceil(ih/2)*2';
  const vf = [
    scaleFilter,
    'scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    hw,
  ].filter(Boolean).join(',');
  const audioArgs: string[] = [];
  if (o.wavPath) {
    if (o.audioCodec === 'flac') {
      audioArgs.push('-c:a', 'flac', '-ar', '48000');
    } else {
      audioArgs.push('-c:a', 'aac', '-b:a', `${audioBitrateKbps}k`, '-ar', '48000');
    }
    if (!o.exactLengthMatch) {
      audioArgs.push('-shortest');
    }
  }
  return ['-y', '-hide_banner', '-loglevel', 'error', ...preInputArgs, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', 'pipe:0',
    ...(o.wavPath ? ['-i', o.wavPath] : []), '-vf', vf, ...codecArgs, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-r', String(o.fps),
    ...audioArgs, '-fflags', '+bitexact', '-map_metadata', '-1'];
}

/**
 * First encoder of the chain (or `requested`) that is compiled in AND survives a 1-frame 256x256 encode on this host
 * (a listed `h264_nvenc` with no NVIDIA GPU, or VAAPI without a render node, fails here instead of mid-bake). Memoized.
 */
export function pickHardwareH264Encoder(requested: CinemaVideoEncoder = 'auto', ffmpegPath = resolveFfmpegPath()): ResolvedH264Encoder {
  if (!ffmpegPath) return 'libx264';
  const listed = probeAvailableH264Encoders(ffmpegPath);
  const chain = requested === 'auto' ? HARDWARE_H264_PIPE_CHAIN : [requested];
  for (const enc of chain) {
    if (enc === 'libx264') return enc;
    if (!listed.has(enc)) continue;
    const key = `${ffmpegPath}|${enc}`;
    if (!smokeCache.has(key)) {
      const dev = enc === 'h264_vaapi' ? resolveVaapiDevice() : null;
      if (enc === 'h264_vaapi' && !dev) { smokeCache.set(key, false); continue; }
      const args = [...buildHardwarePipeArgs(enc, { width: 256, height: 256, fps: 1 }, dev), '-frames:v', '1', '-f', 'null', '-'];
      const r = spawnSync(ffmpegPath, args, { input: new Uint8Array(256 * 256 * 3), timeout: 15000, windowsHide: true });
      smokeCache.set(key, !r.error && r.status === 0);
    }
    if (smokeCache.get(key)) return enc;
  }
  return 'libx264';
}

/** Spawn the streaming encoder; write rgb24 frames to `child.stdin`, end it, then await `closed`. */
export function spawnHardwareH264Pipe(o: HardwareH264PipeOptions): { child: ChildProcessByStdio<Writable, null, Readable>; encoder: ResolvedH264Encoder; closed: Promise<void> } {
  const ffmpeg = o.ffmpegPath ?? resolveFfmpegPath();
  if (!ffmpeg) throw new Error('ffmpeg binary not found (set CF_FFMPEG_BIN or install system ffmpeg)');
  const encoder = pickHardwareH264Encoder(o.encoder ?? 'auto', ffmpeg);
  const args = [...buildHardwarePipeArgs(encoder, o, encoder === 'h264_vaapi' ? resolveVaapiDevice() : null), '-movflags', '+faststart', o.outPath];
  const child = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  const err: Buffer[] = [];
  child.stderr.on('data', (c: Buffer) => err.push(c));
  const closed = new Promise<void>((done, fail) => {
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(`ffmpeg (${encoder}) exited ${code}: ${Buffer.concat(err).toString('utf8').slice(-400)}`))));
  });
  return { child, encoder, closed };
}

export interface RgbaHardwarePipeOptions extends HardwareH264PipeOptions {
  /** Raw input pixel format arriving on stdin (`'rgba'` default for WebGL2/PBO/CPU frames, or `'rgb24'`). */
  readonly inputPixelFormat?: 'rgba' | 'rgb24';
  /** Optional `ComputeMode` recorded on the streaming receipt (`'gpu_fast'` vs `'cpu_exact'`). */
  readonly computeMode?: EffectiveComputeMode;
}

export interface RgbaHardwareStreamResult {
  readonly outPath: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly framesWritten: number;
  readonly encoder: ResolvedH264Encoder;
  readonly computeMode: EffectiveComputeMode;
}

export interface RgbaHardwareStreamWriter {
  readonly encoder: ResolvedH264Encoder;
  readonly computeMode: EffectiveComputeMode;
  writeFrame(frameBytes: Uint8Array): Promise<void>;
  finish(): Promise<RgbaHardwareStreamResult>;
  abort(reason?: Error): void;
}

/** Build FFmpeg args accepting direct `rgba` (or `rgb24`) frames on `pipe:0` into `h264_nvenc` / `h264_vaapi` / `h264_videotoolbox` / `libx264`. */
export function buildRgbaHardwarePipeArgs(
  encoder: ResolvedH264Encoder,
  o: Omit<RgbaHardwarePipeOptions, 'outPath'>,
  vaapiDevice?: string | null,
): string[] {
  const pixFmt = o.inputPixelFormat ?? 'rgba';
  const base = buildHardwarePipeArgs(encoder, o, vaapiDevice);
  const idx = base.indexOf('rgb24');
  if (idx >= 0 && base[idx - 1] === '-pix_fmt') {
    base[idx] = pixFmt;
  }
  return base;
}

/**
 * Open a backpressure-safe streaming RGBA8 -> hardware H.264 pipe (`h264_nvenc` -> `h264_vaapi` -> `h264_videotoolbox` -> `libx264`).
 */
export function createRgbaHardwareH264Stream(o: RgbaHardwarePipeOptions): RgbaHardwareStreamWriter {
  const ffmpeg = o.ffmpegPath ?? resolveFfmpegPath();
  if (!ffmpeg) throw new Error('ffmpeg binary not found (set CF_FFMPEG_BIN or install system ffmpeg)');
  const pixFmt = o.inputPixelFormat ?? 'rgba';
  const bytesPerFrame = o.width * o.height * (pixFmt === 'rgba' ? 4 : 3);
  const computeMode: EffectiveComputeMode = o.computeMode ?? 'gpu_fast';

  mkdirSync(dirname(o.outPath), { recursive: true });
  const encoder = pickHardwareH264Encoder(o.encoder ?? 'auto', ffmpeg);
  const vaapiDev = encoder === 'h264_vaapi' ? resolveVaapiDevice() : null;
  const args = [...buildRgbaHardwarePipeArgs(encoder, o, vaapiDev), '-movflags', '+faststart', o.outPath];
  const child = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  const err: Buffer[] = [];
  let pipeErr: Error | null = null;
  child.stderr.on('data', (c: Buffer) => err.push(c));
  child.stdin.on('error', (e: Error) => { pipeErr = e; });

  const closed = new Promise<void>((done, fail) => {
    child.on('error', fail);
    child.on('close', (code) =>
      code === 0 ? done() : fail(new Error(`ffmpeg (${encoder}) exited ${code}: ${Buffer.concat(err).toString('utf8').slice(-400)}`)),
    );
  });

  let framesWritten = 0;
  let ended = false;

  return {
    encoder,
    computeMode,
    async writeFrame(frameBytes: Uint8Array): Promise<void> {
      if (ended) throw new Error('createRgbaHardwareH264Stream: stream already finished');
      if (frameBytes.byteLength !== bytesPerFrame) {
        throw new Error(`createRgbaHardwareH264Stream: expected ${bytesPerFrame} bytes (${pixFmt} ${o.width}x${o.height}), got ${frameBytes.byteLength}`);
      }
      if (pipeErr) throw pipeErr;
      const ok = child.stdin.write(frameBytes);
      framesWritten++;
      if (!ok) {
        await new Promise<void>((resolveDrain, rejectDrain) => {
          const onDrain = () => { cleanup(); resolveDrain(); };
          const onErr = (e: Error) => { cleanup(); rejectDrain(e); };
          const cleanup = () => {
            child.stdin.off('drain', onDrain);
            child.stdin.off('error', onErr);
          };
          child.stdin.once('drain', onDrain);
          child.stdin.once('error', onErr);
        });
      }
    },
    async finish(): Promise<RgbaHardwareStreamResult> {
      if (!ended) {
        ended = true;
        child.stdin.end();
      }
      await closed;
      const fileBytes = new Uint8Array(readFileSync(o.outPath));
      return {
        outPath: o.outPath,
        bytes: fileBytes.byteLength,
        sha256: sha256Hex(fileBytes),
        framesWritten,
        encoder,
        computeMode,
      };
    },
    abort(reason?: Error): void {
      if (!ended) {
        ended = true;
        child.kill('SIGKILL');
      }
      if (reason) pipeErr = reason;
    },
  };
}

/** Stream an iterable or async-iterable sequence of RGBA8 frames directly into a hardware H.264 MP4. */
export async function streamRgbaFramesToHardwareH264(
  opts: RgbaHardwarePipeOptions & { readonly frames: Iterable<Uint8Array> | AsyncIterable<Uint8Array> },
): Promise<RgbaHardwareStreamResult> {
  const writer = createRgbaHardwareH264Stream(opts);
  try {
    for await (const frame of opts.frames) {
      await writer.writeFrame(frame);
    }
    return await writer.finish();
  } catch (err) {
    writer.abort(err instanceof Error ? err : new Error(String(err)));
    throw err;
  }
}

/**
 * Copy the tracked runtime to `<repoRoot>/.tools/godot-cinema/<runId>` (or `runtimeDir`) with an
 * `override.cfg` pinning the job size, so Godot's `.godot/` cache never lands in the package tree.
 */
function stageRuntime(repoRoot: string, runId: string, width: number, height: number, runtimeDir?: string): string {
  const dir = runtimeDir ? resolve(runtimeDir) : join(resolve(repoRoot), '.tools', 'godot-cinema', runId);
  mkdirSync(dir, { recursive: true });
  cpSync(RUNTIME_DIR, dir, { recursive: true, filter: (src) => basename(src) !== '.godot' });
  writeFileSync(
    join(dir, 'override.cfg'),
    [
      '[display]',
      '',
      `window/size/viewport_width=${width}`,
      `window/size/viewport_height=${height}`,
      `window/size/window_width_override=${width}`,
      `window/size/window_height_override=${height}`,
      'window/stretch/mode="viewport"',
      'window/stretch/aspect="ignore"',
      '',
    ].join('\n'),
  );
  return dir;
}

/** Width/height from a PNG IHDR chunk; throws if the bytes are not a PNG. */
export function pngDimensions(bytes: Uint8Array): [number, number] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.byteLength < 24 || sig.some((b, i) => bytes[i] !== b) || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') {
    throw new Error('not a PNG (missing signature/IHDR)');
  }
  return [dv.getUint32(16), dv.getUint32(20)];
}

/** Width/height from an AVI `avih` MainAVIHeader (dwWidth/dwHeight at +32/+36 of the chunk data). */
export function aviDimensions(path: string): [number, number] {
  const head = Buffer.alloc(4096);
  const fd = openSync(path, 'r');
  let n: number;
  try {
    n = readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const at = head.subarray(0, n).indexOf('avih');
  if (head.toString('ascii', 0, 4) !== 'RIFF' || at < 0 || at + 8 + 40 > n) throw new Error(`no AVI avih header in ${path}`);
  return [head.readUInt32LE(at + 8 + 32), head.readUInt32LE(at + 8 + 36)];
}

function assertRenderedSize(what: string, [w, h]: [number, number], width: number, height: number): void {
  if (w !== width || h !== height) {
    throw new Error(`${what} rendered ${w}x${h}, but ${width}x${height} was requested (window clamp/stretch?)`);
  }
}

export interface CinemaVulkanRenderOptions {
  doc: CinemaSceneDoc;
  outPath: string;
  reviewOutPath?: string | null;
  repoRoot: string;
  width?: number;
  height?: number;
  maxFrames?: number;
  audio?: AudioAnalysisSpec | null;
  wavBytes?: Uint8Array | null;
  videoEncoder?: CinemaVideoEncoder;
  /** Staged Godot project dir (kept); default `<repoRoot>/.tools/godot-cinema/<runId>` (removed after the run). */
  runtimeDir?: string;
}

export interface CinemaVulkanRenderResult {
  ok: true;
  outPath: string;
  bytes: number;
  sha256: string;
  reviewOutPath: string | null;
  reviewBytes: number | null;
  frames: number;
  fps: number;
  width: number;
  height: number;
  godotElapsedMs: number;
  encodeElapsedMs: number;
  effectiveRenderFps: number;
  cameraFrames: EvaluatedCinemaCamera[];
  videoEncoderUsed?: ResolvedH264Encoder;
  videoEncoderFallbackFrom?: CinemaVideoEncoder | null;
}

export function defaultAspectResolution(aspect: CinemaSceneDoc['aspect'], preview = false): [number, number] {
  if (aspect === '9:16') return preview ? [360, 640] : [1080, 1920];
  if (aspect === '1:1') return preview ? [480, 480] : [1080, 1080];
  return preview ? [640, 360] : [1920, 1080];
}

export function renderCinemaSceneVulkan(opts: CinemaVulkanRenderOptions): CinemaVulkanRenderResult {
  const errs = validate(CinemaSceneDoc, opts.doc);
  if (errs.length > 0) throw new Error(`CinemaSceneDoc invalid: ${errs[0]}`);

  const godot = resolveGodotPath();
  if (!godot || !existsSync(godot)) {
    throw new Error(`Godot 4.7.2 binary not found at ${godot} (set CF_GODOT)`);
  }
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) {
    throw new Error('ffmpeg binary not found (set CF_FFMPEG or install system ffmpeg)');
  }

  const [defW, defH] = defaultAspectResolution(opts.doc.aspect, false);
  const width = Math.max(64, Math.min(2160, (opts.width ?? defW) & ~1));
  const height = Math.max(64, Math.min(2160, (opts.height ?? defH) & ~1));
  const fps = opts.doc.fps || 60;
  const totalFrames = Math.max(2, Math.min(opts.maxFrames ?? Math.round(opts.doc.duration * fps), Math.round(opts.doc.duration * fps)));
  const renderDurationSec = totalFrames / fps;

  let wavBytes = opts.wavBytes ?? null;
  let audio = opts.audio ?? null;
  if (!wavBytes || !audio) {
    // Third arg is the RNG seed, not a tempo: keep the starter loop's default seed.
    const pcm = synthesizeStarterBreakcoreStereo(renderDurationSec, 48000);
    if (!wavBytes) wavBytes = encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate);
    if (!audio) audio = analyzeBreakcorePcm(pcm.mono, pcm.sampleRate, fps);
  }

  const cameraFrames = bakeCameraTrackFrames(opts.doc, audio, totalFrames);
  const runId = `cinema_${process.pid}_${Date.now()}`;
  const workDir = join(resolve(opts.repoRoot), '.tools', 'tmp', 'cinema-gpu', runId);
  mkdirSync(workDir, { recursive: true });
  mkdirSync(dirname(opts.outPath), { recursive: true });

  const jobJsonPath = join(workDir, 'job.json');
  const rawAviPath = join(workDir, 'raw_vulkan.avi');
  const wavPath = join(workDir, 'master_audio.wav');

  writeFileSync(
    jobJsonPath,
    JSON.stringify({ width, height, doc: opts.doc, cameraFrames }, null, 2) + '\n',
  );
  writeFileSync(wavPath, wavBytes);

  const env = isolatedToolEnv(opts.repoRoot, 'godot-cinema');
  const runtimeDir = stageRuntime(opts.repoRoot, runId, width, height, opts.runtimeDir);

  try {
    const t0 = performance.now();
    const gRun = spawnSync(
      godot,
      [
        ...godotOffscreenDisplayArgs(),
        '--rendering-driver',
        'vulkan',
        '--resolution',
        `${width}x${height}`,
        '--position',
        '-4000,-4000',
        '--path',
        runtimeDir,
        'res://cinema_stage.tscn',
        '--write-movie',
        rawAviPath,
        '--fixed-fps',
        String(fps),
        '--',
        '--job',
        jobJsonPath,
      ],
      {
        cwd: runtimeDir,
        env,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        timeout: 180_000,
        windowsHide: true,
      },
    );
    const godotElapsedMs = Math.round(performance.now() - t0);

    if (gRun.error) throw new Error(`Godot Vulkan movie render failed: ${gRun.error.message}`);
    if (gRun.status !== 0 || !existsSync(rawAviPath)) {
      throw new Error(`Godot Vulkan exited ${gRun.status}: ${(gRun.stderr || gRun.stdout || '').slice(0, 600)}`);
    }
    assertRenderedSize('Godot Movie Maker AVI', aviDimensions(rawAviPath), width, height);

    const tEnc0 = performance.now();
    const chosen = resolveH264Encoder(opts.videoEncoder ?? 'libx264', { ffmpegPath: ffmpeg });
    const vaapiDev = chosen.encoder === 'h264_vaapi' ? resolveVaapiDevice() : null;
    const runMasterEncode = (encoder: ResolvedH264Encoder) => {
      const { preInputArgs, codecArgs } = buildH264EncodeArgs(encoder, vaapiDev);
      return spawnSync(
        ffmpeg,
        [
          '-y',
          '-v',
          'error',
          ...preInputArgs,
          '-i',
          rawAviPath,
          '-i',
          wavPath,
          ...codecArgs,
          '-r',
          String(fps),
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-shortest',
          '-movflags',
          '+faststart',
          opts.outPath,
        ],
        { env, encoding: 'utf8', windowsHide: true },
      );
    };

    let videoEncoderUsed: ResolvedH264Encoder = chosen.encoder;
    let videoEncoderFallbackFrom: CinemaVideoEncoder | null = chosen.fallbackFrom;
    let ffMaster = runMasterEncode(chosen.encoder);
    if (chosen.encoder !== 'libx264' && (ffMaster.error || ffMaster.status !== 0)) {
      videoEncoderUsed = 'libx264';
      videoEncoderFallbackFrom = opts.videoEncoder ?? chosen.encoder;
      ffMaster = runMasterEncode('libx264');
    }
    if (ffMaster.error || ffMaster.status !== 0) {
      throw new Error(`ffmpeg master encode exited ${ffMaster.status}: ${ffMaster.error?.message ?? ffMaster.stderr}`);
    }

    let reviewBytes: number | null = null;
    if (opts.reviewOutPath) {
      mkdirSync(dirname(opts.reviewOutPath), { recursive: true });
      const [revW, revH] = defaultAspectResolution(opts.doc.aspect, true);
      const ffRev = spawnSync(
        ffmpeg,
        [
          '-y',
          '-v',
          'error',
          '-i',
          rawAviPath,
          '-i',
          wavPath,
          '-vf',
          `scale=${revW}:${revH}:flags=lanczos`,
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
          '-r',
          String(fps),
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-shortest',
          '-movflags',
          '+faststart',
          opts.reviewOutPath,
        ],
        { env, encoding: 'utf8', windowsHide: true },
      );
      if (ffRev.status !== 0) {
        throw new Error(`ffmpeg review encode exited ${ffRev.status}: ${ffRev.stderr}`);
      }
      reviewBytes = statSync(opts.reviewOutPath).size;
    }
    const encodeElapsedMs = Math.round(performance.now() - tEnc0);

    const bytes = statSync(opts.outPath).size;
    const sha256 = sha256Hex(new Uint8Array(readFileSync(opts.outPath)));
    const effectiveRenderFps = Math.round((totalFrames / Math.max(0.001, godotElapsedMs / 1000)) * 10) / 10;

    return {
      ok: true,
      outPath: opts.outPath,
      bytes,
      sha256,
      reviewOutPath: opts.reviewOutPath ?? null,
      reviewBytes,
      frames: totalFrames,
      fps,
      width,
      height,
      godotElapsedMs,
      encodeElapsedMs,
      effectiveRenderFps,
      cameraFrames,
      videoEncoderUsed,
      videoEncoderFallbackFrom,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    if (!opts.runtimeDir) rmSync(runtimeDir, { recursive: true, force: true });
  }
}

/**
 * Render a fast single-frame (or micro-burst) Vulkan shot preview PNG at timestamp `tSec` in `< 2s`.
 */
export function renderCinemaShotPreviewVulkan(opts: {
  doc: CinemaSceneDoc;
  tSec: number;
  repoRoot: string;
  width?: number;
  height?: number;
  audio?: AudioAnalysisSpec | null;
  runtimeDir?: string;
}): { pngBytes: Uint8Array; width: number; height: number; camera: EvaluatedCinemaCamera; elapsedMs: number; godotLog: string } {
  const errs = validate(CinemaSceneDoc, opts.doc);
  if (errs.length > 0) throw new Error(`CinemaSceneDoc invalid: ${errs[0]}`);

  const godot = resolveGodotPath();
  if (!godot || !existsSync(godot)) {
    throw new Error(`Godot 4.7.2 binary not found at ${godot}`);
  }

  const [defW, defH] = defaultAspectResolution(opts.doc.aspect, true);
  const width = Math.max(64, Math.min(1920, (opts.width ?? defW) & ~1));
  const height = Math.max(64, Math.min(1920, (opts.height ?? defH) & ~1));
  const fps = opts.doc.fps || 60;
  const clampedT = Math.max(0, Math.min(opts.doc.duration - 1 / fps, opts.tSec));
  // Render 2 frames so Godot SubViewport screen_texture mipmap is populated cleanly on frame 1!
  const f0 = bakeCameraTrackFrames(opts.doc, opts.audio)[Math.min(Math.round(clampedT * fps), Math.max(0, Math.round(opts.doc.duration * fps) - 1))];
  const runId = `shot_${process.pid}_${Date.now()}`;
  const workDir = join(resolve(opts.repoRoot), '.tools', 'tmp', 'cinema-gpu', runId);
  mkdirSync(workDir, { recursive: true });

  const jobJsonPath = join(workDir, 'job.json');
  const pngPatternPath = join(workDir, 'shot.png');
  writeFileSync(jobJsonPath, JSON.stringify({ width, height, doc: opts.doc, cameraFrames: [f0, f0] }, null, 2) + '\n');

  const env = isolatedToolEnv(opts.repoRoot, 'godot-cinema');
  const runtimeDir = stageRuntime(opts.repoRoot, runId, width, height, opts.runtimeDir);
  try {
    const t0 = performance.now();
    const gRun = spawnSync(
      godot,
      [
        ...godotOffscreenDisplayArgs(),
        '--rendering-driver',
        'vulkan',
        '--resolution',
        `${width}x${height}`,
        '--position',
        '-4000,-4000',
        '--path',
        runtimeDir,
        'res://cinema_stage.tscn',
        '--write-movie',
        pngPatternPath,
        '--fixed-fps',
        String(fps),
        '--',
        '--job',
        jobJsonPath,
      ],
      { cwd: runtimeDir, env, encoding: 'utf8', timeout: 60_000, windowsHide: true },
    );
    const elapsedMs = Math.round(performance.now() - t0);
    // Godot --write-movie with `.png` writes `shot00000000.png`, `shot00000001.png`!
    const frame1 = join(workDir, 'shot00000001.png');
    const frame0 = join(workDir, 'shot00000000.png');
    const picked = existsSync(frame1) ? frame1 : existsSync(frame0) ? frame0 : null;
    if (gRun.status !== 0 || !picked) {
      throw new Error(`Godot Vulkan shot preview exited ${gRun.status}: ${(gRun.stderr || gRun.stdout || '').slice(0, 500)}`);
    }
    const pngBytes = new Uint8Array(readFileSync(picked));
    assertRenderedSize('Godot shot preview PNG', pngDimensions(pngBytes), width, height);
    return {
      pngBytes,
      width,
      height,
      camera: f0,
      elapsedMs,
      godotLog: gRun.stdout ?? '',
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    if (!opts.runtimeDir) rmSync(runtimeDir, { recursive: true, force: true });
  }
}

export { buildQaProxyArgs, ensureQaProxyIfLarge, type QaProxyOptions, type QaProxyResult } from './qaProxy.ts';
