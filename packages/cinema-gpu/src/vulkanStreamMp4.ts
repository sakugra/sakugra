/**
 * Zero-Disk Vulkan 1.4 Compute -> FFmpeg H.264 MP4 Streamer (`vulkanStreamMp4.ts`).
 *
 * Streams raw RGBA8 frames directly from `sakugra_vk_march --batch --stream-rgba` stdout
 * into FFmpeg (`h264_vaapi` -> `libx264`), skipping per-frame `.raw` disk writes entirely
 * and firing live `onProgress` callbacks for real-time per-thread MCP chat updates.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { sha256Hex } from '@sakugra/contracts';
import {
  createRgbaHardwareH264Stream,
  type CinemaVideoEncoder,
  type MoviePipeProfile,
  type ResolvedH264Encoder,
} from './moviePipe.ts';
import { ensureQaProxyIfLarge, type QaProxyResult } from './qaProxy.ts';
import {
  buildVulkanBatchCliArgs,
  probeVulkanCompute,
  resolveVulkanShaderPath,
  serializeVulkanBatchJsonl,
  type VulkanBatchFrameRequest,
  type VulkanComputeProvenance,
  type VulkanPostFxParams,
} from './vulkanComputeBackend.ts';

export interface VulkanStreamMp4Options {
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly outPath: string;
  readonly frames: readonly VulkanBatchFrameRequest[];
  readonly wavPath?: string;
  readonly profile?: MoviePipeProfile;
  readonly encoder?: CinemaVideoEncoder;
  readonly shaderName?: string;
  readonly shaderPath?: string | null;
  readonly runnerPath?: string | null;
  readonly repoRoot?: string;
  readonly postfxDir?: string | null;
  readonly postfx?: VulkanPostFxParams | readonly number[];
  readonly ffmpegPath?: string;
  readonly autoQaProxy?: boolean;
  readonly onProgress?: (ev: { frame: number; totalFrames: number; fps: number }) => void;
}

export interface VulkanStreamMp4Result {
  readonly ok: boolean;
  readonly fallbackReason: string | null;
  readonly outPath: string;
  readonly bytes: number;
  readonly sha256: string | null;
  readonly framesRendered: number;
  readonly elapsedMs: number;
  readonly effectiveFps: number;
  readonly encoder: ResolvedH264Encoder | null;
  readonly qaProxy: QaProxyResult | null;
  readonly provenance: VulkanComputeProvenance;
}

const ZERO_AI = {
  ai_generated_pixels: 0 as const,
  ai_generated_samples: 0 as const,
  diffusion_weights_loaded: false as const,
  cloud_compute_usd: 0 as const,
  deterministic_reproducible: true as const,
};

const REQUIRED_POSTFX_SPVS = ['postfx_extract_crt.spv', 'postfx_blur_sep.spv', 'postfx_composite_ascii.spv'] as const;

export async function streamVulkanSdfToMp4(opts: VulkanStreamMp4Options): Promise<VulkanStreamMp4Result> {
  const width = Math.max(2, Math.round(opts.width) & ~1);
  const height = Math.max(2, Math.round(opts.height) & ~1);
  const fps = Math.max(1, Math.round(opts.fps ?? 60));
  const shaderName = opts.shaderName ?? 'refraction_chamber';
  const probe = probeVulkanCompute({ runnerPath: opts.runnerPath, repoRoot: opts.repoRoot });
  const fail = (
    fallbackReason: string,
    shaderSha256: string | null = null,
    encoder: ResolvedH264Encoder | null = null,
    framesRendered = 0,
    elapsedMs = 0,
  ): VulkanStreamMp4Result => ({
    ok: false,
    fallbackReason,
    outPath: opts.outPath,
    bytes: 0,
    sha256: null,
    framesRendered,
    elapsedMs,
    effectiveFps: 0,
    encoder,
    qaProxy: null,
    provenance: {
      schema: 'sakugra.vulkan_compute_provenance.v1',
      studio: 'Sakugra Atelier',
      renderer: probe.ok ? 'vulkan_1_4_sdf_compute' : 'unavailable_fallback',
      deviceName: probe.deviceName,
      apiVersion: probe.apiVersion,
      computeQueueFamily: probe.computeQueueFamily,
      shaderName,
      shaderSha256,
      zero_ai_attestation: ZERO_AI,
    },
  });

  if (!probe.ok || !probe.runnerPath) return fail(probe.fallbackReason ?? 'Vulkan compute unavailable.');
  const shaderPath = opts.shaderPath !== undefined ? opts.shaderPath : resolveVulkanShaderPath(shaderName, opts.repoRoot);
  if (!shaderPath || !existsSync(shaderPath)) return fail(`Compiled SPIR-V shader not found for "${shaderName}".`);
  const shaderSha256 = sha256Hex(readFileSync(shaderPath));
  const enablePostFx = Boolean(opts.postfxDir);
  if (enablePostFx) {
    const dir = resolve(opts.postfxDir!);
    for (const spv of REQUIRED_POSTFX_SPVS) {
      if (!existsSync(join(dir, spv))) return fail(`Missing post-FX shader "${spv}" in "${dir}".`, shaderSha256);
    }
  }
  if (opts.frames.length === 0) return fail('No frames supplied for Vulkan MP4 stream.', shaderSha256);

  const provenance: VulkanComputeProvenance = {
    schema: 'sakugra.vulkan_compute_provenance.v1',
    studio: 'Sakugra Atelier',
    renderer: 'vulkan_1_4_sdf_compute',
    deviceName: probe.deviceName,
    apiVersion: probe.apiVersion,
    computeQueueFamily: probe.computeQueueFamily,
    shaderName: basename(shaderPath, '.spv'),
    shaderSha256,
    zero_ai_attestation: ZERO_AI,
  };

  const workDir = mkdtempSync(join(tmpdir(), 'sakugra-vk-stream-'));
  const batchPath = join(workDir, 'batch.jsonl');
  const t0 = performance.now();
  const totalFrames = opts.frames.length;
  const frameBytes = width * height * 4;
  try {
    const jobs = serializeVulkanBatchJsonl({
      width,
      height,
      workDir,
      frames: opts.frames,
      enablePostFx,
      defaultPostFx: opts.postfx,
    });
    writeFileSync(batchPath, `${jobs.map((j) => j.line).join('\n')}\n`, 'utf8');
    const cliArgs = buildVulkanBatchCliArgs({
      shaderPath,
      width,
      height,
      batchPath,
      postfxDir: opts.postfxDir,
      noGbufferWrite: true,
      streamRgba: true,
    });
    const writer = createRgbaHardwareH264Stream({
      width,
      height,
      fps,
      outPath: opts.outPath,
      wavPath: opts.wavPath,
      profile: opts.profile ?? 'social_master',
      durationSec: totalFrames / fps,
      encoder: opts.encoder ?? 'auto',
      inputPixelFormat: 'rgba',
      ffmpegPath: opts.ffmpegPath,
      computeMode: 'gpu_fast',
    });

    const child = spawn(probe.runnerPath, cliArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderrTail = '';
    let errBuf = '';
    let streamedFrames = 0;
    child.stderr.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stderrTail = (stderrTail + s).slice(-1200);
      errBuf += s;
      for (let nl = errBuf.indexOf('\n'); nl >= 0; nl = errBuf.indexOf('\n')) {
        const line = errBuf.slice(0, nl).trim();
        errBuf = errBuf.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        try {
          const ev = JSON.parse(line) as { event?: string; index?: number };
          if (ev.event === 'frame' && typeof ev.index === 'number') {
            const elapsedSec = Math.max(0.001, (performance.now() - t0) / 1000);
            opts.onProgress?.({ frame: ev.index, totalFrames, fps: Math.round((ev.index / elapsedSec) * 10) / 10 });
          }
        } catch {
          // Ignore non-JSON Vulkan driver warnings
        }
      }
    });

    const pending: Buffer[] = [];
    let pendingBytes = 0;
    const drainFullFrames = async (): Promise<void> => {
      while (pendingBytes >= frameBytes) {
        const joined = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingBytes);
        const frameBuf = joined.subarray(0, frameBytes);
        const rest = joined.subarray(frameBytes);
        pending.length = 0;
        if (rest.byteLength > 0) pending.push(rest);
        pendingBytes = rest.byteLength;
        await writer.writeFrame(new Uint8Array(frameBuf.buffer, frameBuf.byteOffset, frameBuf.byteLength));
        streamedFrames += 1;
      }
    };

    try {
      for await (const chunk of child.stdout) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        pending.push(buf);
        pendingBytes += buf.byteLength;
        if (pendingBytes >= frameBytes) await drainFullFrames();
      }
      await drainFullFrames();
      const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
        if (child.exitCode !== null) return resolveExit(child.exitCode);
        child.once('error', rejectExit);
        child.once('close', resolveExit);
      });
      if (exitCode !== 0) {
        throw new Error(`sakugra_vk_march --stream-rgba exited ${exitCode}: ${stderrTail.slice(-300)}`);
      }
      const enc = await writer.finish();
      const elapsedMs = Math.round(performance.now() - t0);
      const effectiveFps = Math.round((streamedFrames / Math.max(0.001, elapsedMs / 1000)) * 10) / 10;
      const qaProxy = opts.autoQaProxy !== false ? ensureQaProxyIfLarge(enc.outPath, { ffmpegPath: opts.ffmpegPath }) : null;
      return {
        ok: true,
        fallbackReason: null,
        outPath: enc.outPath,
        bytes: enc.bytes,
        sha256: enc.sha256,
        framesRendered: streamedFrames,
        elapsedMs,
        effectiveFps,
        encoder: enc.encoder,
        qaProxy,
        provenance,
      };
    } catch (err) {
      child.kill('SIGKILL');
      writer.abort(err instanceof Error ? err : new Error(String(err)));
      return fail(
        `Vulkan zero-disk MP4 stream failed: ${(err as Error).message}`,
        shaderSha256,
        writer.encoder,
        streamedFrames,
        Math.round(performance.now() - t0),
      );
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
