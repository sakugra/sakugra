import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { acquireCooperativeWorkerSlot, hasFfmpeg, hasLocalBrowser, resolveVaapiDevice } from '@sakugra/contracts/node-host';
import { renderGlslFragmentShaderToMp4 } from '../src/encode/headlessGpuVideoBaker.ts';
import { renderStageMp4ToFile } from '../src/server/ffmpegRender.ts';
import { createStarterStageBundle } from '../src/stage/starterScene.ts';

const TMP = mkdtempSync(join(tmpdir(), 'sakugra-gpu-vaapi-test-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

describe('Cooperative multi-video CPU worker-slot allocator', () => {
  it('divides (totalCores - reserveCores) fairly across 1..4 concurrent renders and prunes dead PIDs', () => {
    const slotDir = join(TMP, 'slots');
    const s1 = acquireCooperativeWorkerSlot({ slotDir, totalCores: 16, reserveCores: 2, maxWorkers: 12, env: {} });
    expect(s1.activeJobs).toBe(1);
    expect(s1.hostThreadBudget).toBe(14);
    expect(s1.workers).toBe(12); // capped at maxWorkers=12

    // Simulate a stale dead PID slot file left behind by a killed job
    writeFileSync(join(slotDir, '99999999-stale.slot.json'), JSON.stringify({ pid: 99999999, label: 'dead' }));

    const s2 = acquireCooperativeWorkerSlot({ slotDir, totalCores: 16, reserveCores: 2, maxWorkers: 12, env: {} });
    expect(s2.activeJobs).toBe(2); // stale PID pruned!
    expect(s2.workers).toBe(7); // floor(14 / 2)

    const s3 = acquireCooperativeWorkerSlot({ slotDir, totalCores: 16, reserveCores: 2, maxWorkers: 12, env: {} });
    const s4 = acquireCooperativeWorkerSlot({ slotDir, totalCores: 16, reserveCores: 2, maxWorkers: 12, env: {} });
    expect(s3.activeJobs).toBe(3);
    expect(s3.workers).toBe(4); // floor(14 / 3)
    expect(s4.activeJobs).toBe(4);
    expect(s4.workers).toBe(3); // floor(14 / 4) -> 4 * 3 = 12 threads total instead of 48!

    // Explicit env override is honored
    const sEnv = acquireCooperativeWorkerSlot({
      slotDir,
      totalCores: 16,
      reserveCores: 2,
      maxWorkers: 12,
      env: { SAKUGRA_WORKERS: '5' },
    });
    expect(sEnv.overriddenByEnv).toBe(true);
    expect(sEnv.workers).toBe(5);

    s1.release();
    s2.release();
    s3.release();
    s4.release();
    sEnv.release();

    // Once all 4 finish, the next solo render gets full 12 workers back
    const soloAgain = acquireCooperativeWorkerSlot({ slotDir, totalCores: 16, reserveCores: 2, maxWorkers: 12, env: {} });
    expect(soloAgain.activeJobs).toBe(1);
    expect(soloAgain.workers).toBe(12);
    soloAgain.release();
  });
});

describe('Hardware VAAPI / NVENC Stage MP4 & Headless Discrete-GPU WebGL2 Baker', () => {
  it.skipIf(!hasFfmpeg())('renderStageMp4ToFile auto-selects hardware H.264 (h264_vaapi on RX 9070 XT) when available', async () => {
    const { doc } = createStarterStageBundle();
    const outPath = join(TMP, 'stage_hw.mp4');
    const res = await renderStageMp4ToFile({
      doc,
      outPath,
      width: 320,
      height: 180,
      maxFrames: 12,
    });
    expect(res.ok).toBe(true);
    expect(existsSync(outPath)).toBe(true);
    expect(res.bytes).toBeGreaterThan(500);
    if (resolveVaapiDevice()) {
      expect(['h264_vaapi', 'h264_nvenc']).toContain(res.videoEncoderUsed);
    }
  });

  it.skipIf(!hasFfmpeg() || !hasLocalBrowser())(
    'bakes a 9:16 2x2-SSAA GLSL 3D SDF shader on the real discrete GPU (not SwiftShader) via 3-slot PBO + hardware H.264',
    async () => {
      const frag = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_flash;
out vec4 fragColor;

vec3 sampleScene(vec2 uv) {
  vec2 p = (uv - 0.5) * vec2(u_resolution.x / u_resolution.y, 1.0);
  float moon = length(p - vec2(0.04, 0.14 + 0.02 * sin(u_time * 2.0))) - 0.24;
  float bridge = p.y + 0.16 + 0.18 * p.x * p.x;
  vec3 indigo = vec3(0.055, 0.122, 0.239);
  vec3 vermilion = mix(vec3(1.0, 0.231, 0.184), vec3(1.0, 0.408, 0.329), u_flash);
  vec3 cream = vec3(0.965, 0.937, 0.886);
  vec3 col = indigo;
  if (moon < 0.0) col = vermilion;
  else if (moon < 0.008) col = cream;
  if (bridge < 0.0) col = vec3(0.031, 0.071, 0.149);
  return col;
}

void main() {
  vec2 px = 1.0 / u_resolution;
  vec3 acc = vec3(0.0);
  acc += sampleScene(v_uv + vec2(-0.25, -0.25) * px);
  acc += sampleScene(v_uv + vec2( 0.25, -0.25) * px);
  acc += sampleScene(v_uv + vec2(-0.25,  0.25) * px);
  acc += sampleScene(v_uv + vec2( 0.25,  0.25) * px);
  fragColor = vec4(acc * 0.25, 1.0);
}
`;
      const outA = join(TMP, 'gpu_9x16_a.mp4');
      const outB = join(TMP, 'gpu_9x16_b.mp4');
      const uniformFn = (f: number) => ({ u_flash: f % 12 === 0 ? 1.0 : 0.0 });

      const rA = await renderGlslFragmentShaderToMp4({
        width: 540,
        height: 960,
        fps: 24,
        totalFrames: 48,
        outPath: outA,
        fragmentShaderSource: frag,
        frameUniforms: uniformFn,
      });
      const rB = await renderGlslFragmentShaderToMp4({
        width: 540,
        height: 960,
        fps: 24,
        totalFrames: 48,
        outPath: outB,
        fragmentShaderSource: frag,
        frameUniforms: uniformFn,
      });

      expect(rA.frames).toBe(48);
      expect(rA.bytes).toBeGreaterThan(2000);
      expect(rA.rawFramesSha256).toBe(rB.rawFramesSha256);
      if (resolveVaapiDevice()) {
        expect(rA.isHardwareGpu).toBe(true);
        expect(rA.gpuRenderer.toLowerCase()).not.toContain('swiftshader');
        expect(['h264_vaapi', 'h264_nvenc']).toContain(rA.encoderUsed);
      }
    },
    45000,
  );
});
