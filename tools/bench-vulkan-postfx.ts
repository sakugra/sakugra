#!/usr/bin/env node
/**
 * Track W6-D: End-to-End Vulkan 1.4 SDF + Multi-Pass Post-FX + `moviePipe.ts` Benchmark.
 *
 * Runs a 60-frame 1080x1920 batch via `nocturne_crt_meadow.spv` (fallback `refraction_chamber.spv`)
 * with `--postfx-dir` + `--no-gbuffer-write` driven by `evalCatmullRomCamera`, then pipes raw RGBA8
 * frames through `createRgbaHardwareH264Stream` for both `social_master` and `qa_proxy` into
 * `/tmp/w6-bench-vulkan/`, reporting GPU fps, encode fps, MP4 byte sizes, and stream SHA-256.
 *
 * Usage:
 *   bash tools/vulkan-sdf-compute/build.sh && node tools/bench-vulkan-postfx.ts
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cos, sin } from '../packages/contracts/src/index.ts';
import {
  probeVulkanCompute,
  renderVulkanSdfBatch,
  resolveVulkanPostFxDir,
  resolveVulkanShaderPath,
  type VulkanBatchFrameRequest,
  type VulkanPostFxParams,
} from '../packages/cinema-gpu/src/vulkanComputeBackend.ts';
import {
  createRgbaHardwareH264Stream,
  type MoviePipeProfile,
} from '../packages/cinema-gpu/src/moviePipe.ts';
import {
  evalCatmullRomCamera,
  type CameraKnot,
} from '../packages/studio-app/src/film/multiShotGrammar.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 60;
const FRAME_COUNT = 60;
const OUT_DIR = '/tmp/w6-bench-vulkan';

function buildOverlayRaw(outPath: string, w: number, h: number): void {
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const scan = (y & 1) === 0 ? 1.0 : 0.72;
      const grid = x % 16 === 0 || y % 16 === 0 ? 45 : 0;
      buf[o] = Math.min(255, Math.round((32 + (x * 160) / w + grid) * scan));
      buf[o + 1] = Math.min(255, Math.round((190 + 40 * sin((x / w) * 6.283)) * scan));
      buf[o + 2] = Math.min(255, Math.round((210 + (y * 35) / h) * scan));
      buf[o + 3] = 255;
    }
  }
  writeFileSync(outPath, buf);
}

function makeNocturneCustomUniforms(
  target: readonly [number, number, number],
  sec: number,
  frameIdx: number,
): number[] {
  const u = new Array<number>(48).fill(0);
  // u4 (f[16..19]): camTarget.xyz, focal
  u[0] = target[0];
  u[1] = target[1];
  u[2] = target[2];
  u[3] = 1.38;
  // u5 (f[20..23]): sec, vineGrowth, bloomOpen, meadowMix
  u[4] = sec;
  u[5] = 0.88;
  u[6] = 0.85;
  u[7] = 0.72;
  // u6 (f[24..27]): reelAngle, vuL, vuR, crtCollapse
  u[8] = sec * 2.4;
  u[9] = 0.55 + 0.35 * sin(sec * 8.0);
  u[10] = 0.50 + 0.35 * cos(sec * 7.5);
  u[11] = 0.0;
  // u7 (f[28..31]): camRoll, shockwavePhase, lightLeakAmt, tapeGlitchAmt
  u[12] = 0.0;
  u[13] = 0.0;
  u[14] = 0.18;
  u[15] = 0.05;
  // u8 (f[32..35]): fireflyMix, crtPower, lissajousMix, chromAbAmt
  u[16] = 0.85;
  u[17] = 1.0;
  u[18] = 0.65;
  u[19] = 0.3;
  // u9 (f[36..39]): windPhase, outroFade (must be >0!), godRayAmt, cutFlash
  u[20] = sec * 1.4;
  u[21] = 1.0;
  u[22] = 0.55;
  u[23] = frameIdx === 0 ? 0.15 : 0.0;
  // u10..u13 (f[40..55]): waveform[0..15]
  for (let w = 0; w < 16; w++) {
    u[24 + w] = 0.4 * sin(sec * 12 + w * 0.55);
  }
  // u14 (f[56..59]): lissajousStereo, starStreakPhase, focusDist, shotId
  u[40] = 0.45;
  u[41] = 0.25;
  u[42] = 2.6;
  u[43] = 1.0;
  // u15 (f[60..63]): rainMistAmt, vignetteBoost, handMix, candleFlicker
  u[44] = 0.35;
  u[45] = 0.2;
  u[46] = 0.0;
  u[47] = 0.75 + 0.2 * sin(sec * 15.0);
  return u;
}

async function encodeProfile(
  profile: MoviePipeProfile,
  outPath: string,
  frames: readonly Uint8Array[],
) {
  const t0 = performance.now();
  const writer = createRgbaHardwareH264Stream({
    width: WIDTH,
    height: HEIGHT,
    fps: FPS,
    outPath,
    encoder: 'auto',
    profile,
    durationSec: FRAME_COUNT / FPS,
    inputPixelFormat: 'rgba',
    computeMode: 'gpu_fast',
  });
  for (const frameBytes of frames) {
    await writer.writeFrame(frameBytes);
  }
  const result = await writer.finish();
  const encodeElapsedMs = Math.round((performance.now() - t0) * 100) / 100;
  const encodeFps = Math.round((FRAME_COUNT / Math.max(0.001, encodeElapsedMs / 1000)) * 100) / 100;
  return { profile, encodeElapsedMs, encodeFps, ...result };
}

async function main() {
  const probe = probeVulkanCompute({ repoRoot: REPO_ROOT });
  if (!probe.ok) {
    throw new Error(`Vulkan compute unavailable: ${probe.fallbackReason}`);
  }
  const nocturnePath = resolveVulkanShaderPath('nocturne_crt_meadow', REPO_ROOT);
  const shaderPath = nocturnePath ?? resolveVulkanShaderPath('refraction_chamber', REPO_ROOT);
  if (!shaderPath) {
    throw new Error('Neither nocturne_crt_meadow.spv nor refraction_chamber.spv found (run bash tools/vulkan-sdf-compute/build.sh)');
  }
  const postfxDir = resolveVulkanPostFxDir(REPO_ROOT);
  if (!postfxDir) {
    throw new Error('Compiled post-FX shaders missing (run bash tools/vulkan-sdf-compute/build.sh)');
  }

  rmSync(OUT_DIR, { recursive: true, force: true });
  const rawDir = join(OUT_DIR, 'frames');
  mkdirSync(rawDir, { recursive: true });

  const overlayW = 128;
  const overlayH = 96;
  const overlayRawPath = join(OUT_DIR, 'crt_overlay_128x96.raw');
  buildOverlayRaw(overlayRawPath, overlayW, overlayH);

  const camKnots: CameraKnot[] = [
    { t: 0.0, pos: [-0.95, 1.48, 3.65], target: [0, 0.96, 0], fovDeg: 46, rollDeg: -1.5 },
    { t: 0.34, pos: [-0.22, 1.24, 2.85], target: [0, 0.98, 0.04], fovDeg: 40, rollDeg: 0.5 },
    { t: 0.68, pos: [0.42, 1.14, 2.38], target: [0, 1.0, 0.06], fovDeg: 35, rollDeg: 1.5 },
    { t: 1.0, pos: [0.78, 1.26, 2.55], target: [0, 0.96, 0], fovDeg: 38, rollDeg: 0 },
  ];

  const batchFrames: VulkanBatchFrameRequest[] = [];
  for (let i = 0; i < FRAME_COUNT; i++) {
    const sec = i / FPS;
    const cam = evalCatmullRomCamera(camKnots, sec);
    const pfx: VulkanPostFxParams = {
      crtPartId: 3,
      overlayW,
      overlayH,
      dofStrength: 0.45,
      dofFocusDepth: 2.6,
      halationStrength: 0.55,
      anamorphicStrength: 0.4,
      chromAbPx: 1.8,
      asciiStrength: 0.35,
      trailDecay: 0.48,
      clearTrail: i === 0,
      tapeGlitchAmt: 0.08,
      warmth: 0.15,
      timeSec: sec,
      highlightThreshold: 0.58,
    };
    batchFrames.push({
      uniforms: {
        frame: i,
        startFrame: 0,
        fps: FPS,
        bpm: 128,
        kick: i % 15 === 0 ? 1.0 : 0.25,
        bass: 0.65,
        rms: 0.55,
        cameraYaw: cam.pos[0],
        cameraPitch: cam.pos[1],
        cameraZoom: cam.pos[2],
        exposure: 1.25,
        custom: makeNocturneCustomUniforms(cam.target, sec, i),
      },
      postfx: pfx,
      overlayRawPath,
    });
  }

  const tGpu0 = performance.now();
  const batch = renderVulkanSdfBatch({
    width: WIDTH,
    height: HEIGHT,
    frames: batchFrames,
    shaderPath,
    postfxDir,
    noGbufferWrite: true,
    outDir: rawDir,
    keepRawFiles: true,
    repoRoot: REPO_ROOT,
  });
  const gpuElapsedMs = Math.round((performance.now() - tGpu0) * 100) / 100;
  if (!batch.ok || batch.frames.length !== FRAME_COUNT) {
    throw new Error(`Vulkan batch failed: ${batch.fallbackReason ?? `got ${batch.frames.length} frames`}`);
  }

  const rgbaStreamHasher = createHash('sha256');
  const rawRgbaFrames: Uint8Array[] = [];
  const expectedBytes = WIDTH * HEIGHT * 4;
  for (const f of batch.frames) {
    if (!f.finalRgba || f.finalRgba.byteLength !== expectedBytes) {
      throw new Error(`Missing/bad finalRgba length: ${f.finalRgba?.byteLength ?? 0} !== ${expectedBytes}`);
    }
    rgbaStreamHasher.update(f.finalRgba);
    rawRgbaFrames.push(f.finalRgba);
  }
  const rgbaStreamSha256 = rgbaStreamHasher.digest('hex');
  const gpuFps = Math.round((FRAME_COUNT / Math.max(0.001, gpuElapsedMs / 1000)) * 100) / 100;

  const socialMaster = await encodeProfile('social_master', join(OUT_DIR, 'bench_social_master.mp4'), rawRgbaFrames);
  const qaProxy = await encodeProfile('qa_proxy', join(OUT_DIR, 'bench_qa_proxy.mp4'), rawRgbaFrames);

  const summary = {
    deviceName: probe.deviceName,
    apiVersion: probe.apiVersion,
    shaderPath,
    shaderSha256: batch.provenance.shaderSha256,
    postfxDir,
    noGbufferWrite: true,
    resolution: `${WIDTH}x${HEIGHT}`,
    frames: FRAME_COUNT,
    fps: FPS,
    gpuElapsedMs,
    gpuFps,
    rgbaStreamSha256,
    profiles: {
      social_master: {
        outPath: socialMaster.outPath,
        encoder: socialMaster.encoder,
        encodeElapsedMs: socialMaster.encodeElapsedMs,
        encodeFps: socialMaster.encodeFps,
        bytes: socialMaster.bytes,
        sha256: socialMaster.sha256,
      },
      qa_proxy: {
        outPath: qaProxy.outPath,
        encoder: qaProxy.encoder,
        encodeElapsedMs: qaProxy.encodeElapsedMs,
        encodeFps: qaProxy.encodeFps,
        bytes: qaProxy.bytes,
        sha256: qaProxy.sha256,
      },
    },
  };

  writeFileSync(join(OUT_DIR, 'bench_summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
