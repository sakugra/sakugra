import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildVulkanBatchCliArgs,
  packVulkanPostFxParams,
  packVulkanUniforms,
  probeVulkanCompute,
  renderVulkanSdfBatch,
  renderVulkanSdfFrame,
  resolveVulkanPostFxDir,
  resolveVulkanRunnerPath,
  resolveVulkanShaderPath,
  serializeVulkanBatchJsonl,
  type VulkanPostFxBatchOptions,
  type VulkanPostFxParams,
  type VulkanSdfBatchFrame,
} from '../src/vulkanComputeBackend.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PROBE = probeVulkanCompute({ repoRoot: REPO_ROOT });

describe('@sakugra/cinema-gpu: Native Vulkan 1.4 Compute SDF Raytracer', () => {
  it('packs 256-byte (64-float) std140 uniforms deterministically', () => {
    const buf = packVulkanUniforms(
      {
        frame: 24,
        startFrame: 12,
        fps: 60,
        bpm: 133,
        kick: 0.9,
        bass: 0.75,
        rms: 0.6,
        foldAmount: 0.85,
        dispersionStrength: 1.3,
        portalTwist: 0.5,
        cameraYaw: 0.25,
        cameraPitch: 0.18,
        cameraZoom: 1.15,
        exposure: 1.25,
        custom: [0.11, 0.22, 0.33],
      },
      128,
      224,
    );

    expect(buf).toBeInstanceOf(Float32Array);
    expect(buf.length).toBe(64);
    expect(buf.byteLength).toBe(256);

    expect(buf[0]).toBe(128);
    expect(buf[1]).toBe(224);
    expect(buf[2]).toBe(24);
    expect(buf[3]).toBe(12);
    expect(buf[4]).toBe(60);
    expect(buf[5]).toBe(133);
    expect(buf[6]).toBeCloseTo(0.9, 5);
    expect(buf[7]).toBeCloseTo(0.75, 5);
    expect(buf[8]).toBeCloseTo(0.6, 5);
    expect(buf[9]).toBeCloseTo(0.85, 5);
    expect(buf[10]).toBeCloseTo(1.3, 5);
    expect(buf[11]).toBeCloseTo(0.5, 5);
    expect(buf[12]).toBeCloseTo(0.25, 5);
    expect(buf[13]).toBeCloseTo(0.18, 5);
    expect(buf[14]).toBeCloseTo(1.15, 5);
    expect(buf[15]).toBeCloseTo(1.25, 5);
    expect(buf[16]).toBeCloseTo(0.11, 5);
    expect(buf[17]).toBeCloseTo(0.22, 5);
    expect(buf[18]).toBeCloseTo(0.33, 5);
  });

  it('degrades gracefully with ok: false and zero-AI attestation when binary or shader is missing', () => {
    const missingRunner = join(REPO_ROOT, 'tools', 'vulkan-sdf-compute', 'bin', 'does_not_exist_vk_march');
    const missingProbe = probeVulkanCompute({ runnerPath: missingRunner, repoRoot: REPO_ROOT });
    expect(missingProbe.ok).toBe(false);
    expect(missingProbe.fallbackReason).toBeTruthy();

    const frameFallback = renderVulkanSdfFrame({
      width: 64,
      height: 64,
      runnerPath: missingRunner,
      repoRoot: REPO_ROOT,
    });
    expect(frameFallback.ok).toBe(false);
    expect(frameFallback.fallbackReason).toBeTruthy();
    expect(frameFallback.diffuseRgba.byteLength).toBe(0);
    expect(frameFallback.provenance.renderer).toBe('unavailable_fallback');
    expect(frameFallback.provenance.zero_ai_attestation).toEqual({
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
      cloud_compute_usd: 0,
      deterministic_reproducible: true,
    });

    const batchFallback = renderVulkanSdfBatch({
      width: 64,
      height: 64,
      frames: [{ uniforms: { frame: 0 } }],
      runnerPath: missingRunner,
      repoRoot: REPO_ROOT,
    });
    expect(batchFallback.ok).toBe(false);
    expect(batchFallback.frames).toEqual([]);
    expect(batchFallback.fallbackReason).toBeTruthy();

    const missingShaderFallback = renderVulkanSdfFrame({
      width: 64,
      height: 64,
      shaderPath: join(REPO_ROOT, 'tools', 'vulkan-sdf-compute', 'bin', 'missing_shader.spv'),
      repoRoot: REPO_ROOT,
    });
    expect(missingShaderFallback.ok).toBe(false);
    expect(missingShaderFallback.fallbackReason).toBeTruthy();
  });

  it('resolves built runner/shader cleanly or reports clean probe status', () => {
    const runner = resolveVulkanRunnerPath(REPO_ROOT);
    const shader = resolveVulkanShaderPath('refraction_chamber', REPO_ROOT);
    if (runner && shader) {
      expect(existsSync(runner)).toBe(true);
      expect(existsSync(shader)).toBe(true);
      expect(typeof PROBE.ok).toBe('boolean');
      if (PROBE.ok) {
        expect(PROBE.deviceName).toBeTruthy();
        expect(PROBE.apiVersion).toBeTruthy();
        expect(typeof PROBE.computeQueueFamily).toBe('number');
      } else {
        expect(PROBE.fallbackReason).toBeTruthy();
      }
    } else {
      expect(PROBE.ok).toBe(false);
    }
  });

  it.runIf(PROBE.ok)(
    'renders 128x224 Refraction Chamber twice with bit-exact SHA-256 and valid G-buffer variation',
    () => {
      const uniforms = {
        frame: 18,
        startFrame: 0,
        fps: 60,
        bpm: 133,
        kick: 0.85,
        bass: 0.72,
        rms: 0.58,
        foldAmount: 0.7,
        dispersionStrength: 1.25,
        portalTwist: 0.35,
        cameraYaw: 0.12,
        cameraPitch: 0.14,
        cameraZoom: 1.0,
        exposure: 1.2,
      } as const;

      const runA = renderVulkanSdfFrame({
        width: 128,
        height: 224,
        uniforms,
        repoRoot: REPO_ROOT,
      });
      const runB = renderVulkanSdfFrame({
        width: 128,
        height: 224,
        uniforms,
        repoRoot: REPO_ROOT,
      });

      expect(runA.ok).toBe(true);
      expect(runB.ok).toBe(true);
      expect(runA.fallbackReason).toBeNull();
      expect(runA.width).toBe(128);
      expect(runA.height).toBe(224);

      const n = 128 * 224;
      expect(runA.diffuseRgba.byteLength).toBe(n * 4);
      expect(runA.normalRgba.byteLength).toBe(n * 4);
      expect(runA.depth.length).toBe(n);
      expect(runA.partIds.byteLength).toBe(n);

      // Bit-exact deterministic SHA-256 across both runs
      expect(sha256Hex(runA.diffuseRgba)).toBe(sha256Hex(runB.diffuseRgba));
      expect(sha256Hex(runA.normalRgba)).toBe(sha256Hex(runB.normalRgba));
      expect(sha256Hex(new Uint8Array(runA.depth.buffer))).toBe(
        sha256Hex(new Uint8Array(runB.depth.buffer)),
      );
      expect(sha256Hex(runA.partIds)).toBe(sha256Hex(runB.partIds));

      // Provenance & Zero-AI attestation
      expect(runA.provenance.renderer).toBe('vulkan_1_4_sdf_compute');
      expect(runA.provenance.shaderName).toBe('refraction_chamber');
      expect(runA.provenance.shaderSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(runA.provenance.zero_ai_attestation).toEqual({
        ai_generated_pixels: 0,
        ai_generated_samples: 0,
        diffusion_weights_loaded: false,
        cloud_compute_usd: 0,
        deterministic_reproducible: true,
      });

      // Verify non-empty depth, normal, and RGB variation + semantic partIds
      let minDepth = Infinity;
      let maxDepth = -Infinity;
      const distinctParts = new Set<number>();
      const distinctNormals = new Set<number>();
      let minLuma = 255;
      let maxLuma = 0;

      for (let i = 0; i < n; i++) {
        const d = runA.depth[i];
        expect(Number.isFinite(d)).toBe(true);
        if (d < minDepth) minDepth = d;
        if (d > maxDepth) maxDepth = d;

        distinctParts.add(runA.partIds[i]);
        const o = i * 4;
        const normKey =
          (runA.normalRgba[o] << 16) | (runA.normalRgba[o + 1] << 8) | runA.normalRgba[o + 2];
        distinctNormals.add(normKey);

        const lum = Math.round(
          0.299 * runA.diffuseRgba[o] +
            0.587 * runA.diffuseRgba[o + 1] +
            0.114 * runA.diffuseRgba[o + 2],
        );
        if (lum < minLuma) minLuma = lum;
        if (lum > maxLuma) maxLuma = lum;
      }

      expect(maxDepth - minDepth).toBeGreaterThan(2.0);
      expect(distinctNormals.size).toBeGreaterThan(200);
      expect(maxLuma - minLuma).toBeGreaterThan(40);
      // Should contain water (1), chamber_arch (2), crystal_prism (3), and mirror_monolith (5)
      expect(distinctParts.has(1)).toBe(true);
      expect(distinctParts.has(2)).toBe(true);
      expect(distinctParts.has(3)).toBe(true);
      expect(distinctParts.size).toBeGreaterThanOrEqual(4);
    },
  );

  it.runIf(PROBE.ok)(
    'renders multiple frames on one persistent VkDevice/VkPipeline via --batch',
    () => {
      const batch = renderVulkanSdfBatch({
        width: 128,
        height: 224,
        frames: [
          { uniforms: { frame: 0, kick: 0.0, foldAmount: 0.0, portalTwist: 0.0 } },
          { uniforms: { frame: 30, kick: 1.0, foldAmount: 0.9, portalTwist: 0.8 } },
        ],
        repoRoot: REPO_ROOT,
      });

      expect(batch.ok).toBe(true);
      expect(batch.fallbackReason).toBeNull();
      expect(batch.frames.length).toBe(2);
      expect(batch.frames[0].diffuseRgba.byteLength).toBe(128 * 224 * 4);
      expect(batch.frames[1].diffuseRgba.byteLength).toBe(128 * 224 * 4);
      expect(sha256Hex(batch.frames[0].diffuseRgba)).not.toBe(
        sha256Hex(batch.frames[1].diffuseRgba),
      );
    },
  );

  it('packs 64-byte (16-float) post-FX uniforms and serializes batch CLI/JSONL cleanly', () => {
    const defaults = packVulkanPostFxParams();
    expect(defaults).toBeInstanceOf(Float32Array);
    expect(defaults.length).toBe(16);
    expect(defaults.byteLength).toBe(64);
    expect(defaults[0]).toBe(-1);
    expect(defaults[4]).toBeCloseTo(4.5, 5);
    expect(defaults[9]).toBeCloseTo(0.48, 5);
    expect(defaults[14]).toBeCloseTo(0.62, 5);
    expect(defaults[15]).toBeCloseTo(0.42, 5);

    const params: VulkanPostFxParams = {
      crtPartId: 7,
      overlayW: 480,
      overlayH: 360,
      dofStrength: 0.65,
      dofFocusDepth: 3.8,
      halationStrength: 0.85,
      anamorphicStrength: 0.4,
      chromAbPx: 2.5,
      asciiStrength: 0.72,
      trailDecay: 0.55,
      clearTrail: true,
      tapeGlitchAmt: 0.3,
      warmth: 0.75,
      timeSec: 12.5,
      highlightThreshold: 0.58,
      dofCocSlope: 0.45,
    };
    const packed = packVulkanPostFxParams(params);
    expect(packed[0]).toBe(7);
    expect(packed[1]).toBe(480);
    expect(packed[2]).toBe(360);
    expect(packed[3]).toBeCloseTo(0.65, 5);
    expect(packed[4]).toBeCloseTo(3.8, 5);
    expect(packed[5]).toBeCloseTo(0.85, 5);
    expect(packed[6]).toBeCloseTo(0.4, 5);
    expect(packed[7]).toBeCloseTo(2.5, 5);
    expect(packed[8]).toBeCloseTo(0.72, 5);
    expect(packed[9]).toBeCloseTo(0.55, 5);
    expect(packed[10]).toBe(1);
    expect(packed[11]).toBeCloseTo(0.3, 5);
    expect(packed[12]).toBeCloseTo(0.75, 5);
    expect(packed[13]).toBeCloseTo(12.5, 5);
    expect(packed[14]).toBeCloseTo(0.58, 5);
    expect(packed[15]).toBeCloseTo(0.45, 5);

    const fromArray = packVulkanPostFxParams([3, 64, 48, 0.5]);
    expect(fromArray[0]).toBe(3);
    expect(fromArray[1]).toBe(64);
    expect(fromArray[2]).toBe(48);
    expect(fromArray[3]).toBeCloseTo(0.5, 5);
    expect(fromArray[4]).toBeCloseTo(4.5, 5); // untouched slots keep defaults

    const cliWithout = buildVulkanBatchCliArgs({
      shaderPath: '/tmp/test.spv',
      width: 128,
      height: 224,
      batchPath: '/tmp/batch.jsonl',
      noGbufferWrite: true,
    });
    expect(cliWithout).not.toContain('--postfx-dir');
    expect(cliWithout).not.toContain('--no-gbuffer-write');

    const cliWith = buildVulkanBatchCliArgs({
      shaderPath: '/tmp/test.spv',
      width: 128,
      height: 224,
      batchPath: '/tmp/batch.jsonl',
      postfxDir: '/tmp/pfx',
      noGbufferWrite: true,
    });
    expect(cliWith).toContain('--postfx-dir');
    expect(cliWith).toContain('/tmp/pfx');
    expect(cliWith).toContain('--no-gbuffer-write');

    const frames: VulkanSdfBatchFrame[] = [
      {
        uniforms: { frame: 0 },
        postfx: params,
        overlayRawPath: '/tmp/crt_0000.raw',
      },
      {
        uniforms: { frame: 1 },
      },
    ];
    const rows = serializeVulkanBatchJsonl({
      width: 128,
      height: 224,
      workDir: '/tmp/work',
      frames,
      enablePostFx: true,
      defaultPostFx: { dofStrength: 0.25 },
    });
    expect(rows.length).toBe(2);
    const row0 = JSON.parse(rows[0].line) as { postfx?: number[]; overlayRawPath?: string };
    const row1 = JSON.parse(rows[1].line) as { postfx?: number[]; overlayRawPath?: string };
    expect(row0.postfx?.length).toBe(16);
    expect(row0.postfx?.[0]).toBe(7);
    expect(row0.postfx?.[10]).toBe(1);
    expect(row0.overlayRawPath).toBe(resolve('/tmp/crt_0000.raw'));
    expect(row1.postfx?.length).toBe(16);
    expect(row1.postfx?.[3]).toBeCloseTo(0.25, 5);
    expect(row1.overlayRawPath).toBeUndefined();

    // Missing post-FX directory degrades cleanly without throwing
    const missingPfx = renderVulkanSdfBatch({
      width: 64,
      height: 64,
      frames: [{ uniforms: { frame: 0 } }],
      postfxDir: join(REPO_ROOT, 'tools', 'vulkan-sdf-compute', 'bin', 'does_not_exist_pfx'),
      noGbufferWrite: true,
      repoRoot: REPO_ROOT,
    });
    expect(missingPfx.ok).toBe(false);
    expect(missingPfx.fallbackReason).toBeTruthy();
  });

  it.runIf(PROBE.ok)(
    'runs multi-pass GPU post-FX (--postfx-dir + --no-gbuffer-write + CRT overlay + temporal trail) deterministically',
    () => {
      const postfxDir = resolveVulkanPostFxDir(REPO_ROOT);
      expect(postfxDir).toBeTruthy();

      const tmpDir = mkdtempSync(join(tmpdir(), 'sakugra-vk-pfx-test-'));
      try {
        // Synthesize deterministic 64x48 RGBA8 CRT overlay texture
        const ovW = 64;
        const ovH = 48;
        const ovBuf = new Uint8Array(ovW * ovH * 4);
        for (let y = 0; y < ovH; y++) {
          for (let x = 0; x < ovW; x++) {
            const o = (y * ovW + x) * 4;
            ovBuf[o] = (x * 4) & 255;
            ovBuf[o + 1] = 220;
            ovBuf[o + 2] = (y * 5) & 255;
            ovBuf[o + 3] = 255;
          }
        }
        const overlayRawPath = join(tmpDir, 'overlay_64x48.raw');
        writeFileSync(overlayRawPath, ovBuf);

        const basePostFx: VulkanPostFxParams = {
          crtPartId: 3, // crystal_prism in refraction_chamber
          overlayW: ovW,
          overlayH: ovH,
          dofStrength: 0.75,
          dofFocusDepth: 3.6,
          halationStrength: 0.9,
          anamorphicStrength: 0.55,
          chromAbPx: 3.0,
          asciiStrength: 0.85,
          trailDecay: 0.75,
          clearTrail: false,
          tapeGlitchAmt: 0.25,
          warmth: 0.2,
          timeSec: 1.5,
          highlightThreshold: 0.45,
        };

        const outDirA = join(tmpDir, 'runA');
        const outDirB = join(tmpDir, 'runB');
        const makeOpts = (outDir: string, clearCutFrame: boolean): VulkanPostFxBatchOptions => ({
          width: 128,
          height: 224,
          postfxDir,
          noGbufferWrite: true,
          outDir,
          keepRawFiles: true,
          repoRoot: REPO_ROOT,
          frames: [
            {
              uniforms: { frame: 10, kick: 1.0, bass: 0.9, exposure: 1.6, foldAmount: 0.8 },
              postfx: { ...basePostFx, clearTrail: true },
              overlayRawPath,
            },
            {
              uniforms: { frame: 11, kick: 0.0, bass: 0.1, exposure: 0.35, foldAmount: 0.2 },
              postfx: { ...basePostFx, clearTrail: clearCutFrame },
              overlayRawPath,
            },
          ],
        });

        const runA = renderVulkanSdfBatch(makeOpts(outDirA, false));
        const runB = renderVulkanSdfBatch(makeOpts(outDirB, false));

        expect(runA.ok).toBe(true);
        expect(runB.ok).toBe(true);
        expect(runA.frames.length).toBe(2);

        const expectedBytes = 128 * 224 * 4;
        for (let i = 0; i < 2; i++) {
          const fA = runA.frames[i];
          const fB = runB.frames[i];
          expect(fA.finalRgba?.byteLength).toBe(expectedBytes);
          expect(fA.finalRawPath).toBeTruthy();
          expect(existsSync(fA.finalRawPath!)).toBe(true);
          // --no-gbuffer-write must skip writing raw G-buffer files
          expect(fA.diffuseRgba.byteLength).toBe(0);
          const prefix = fA.finalRawPath!.replace(/_final\.raw$/, '');
          expect(existsSync(`${prefix}_diffuse.raw`)).toBe(false);
          expect(existsSync(`${prefix}_normal.raw`)).toBe(false);
          expect(existsSync(`${prefix}_depth.f32`)).toBe(false);
          expect(existsSync(`${prefix}_part.u8`)).toBe(false);
          // Bit-exact determinism across runs
          expect(sha256Hex(fA.finalRgba!)).toBe(sha256Hex(fB.finalRgba!));
        }

        // Verify post-FX final output differs from raw Stage 1 diffuse
        const rawRef = renderVulkanSdfFrame({
          width: 128,
          height: 224,
          uniforms: { frame: 10, kick: 1.0, bass: 0.9, exposure: 1.6, foldAmount: 0.8 },
          repoRoot: REPO_ROOT,
        });
        expect(rawRef.ok).toBe(true);
        expect(sha256Hex(runA.frames[0].finalRgba!)).not.toBe(sha256Hex(rawRef.diffuseRgba));

        // Verify clearTrail: true on shot cut resets persistent VRAM trail vs clearTrail: false
        const outDirCut = join(tmpDir, 'runCut');
        const runCut = renderVulkanSdfBatch(makeOpts(outDirCut, true));
        expect(runCut.ok).toBe(true);
        expect(sha256Hex(runCut.frames[0].finalRgba!)).toBe(sha256Hex(runA.frames[0].finalRgba!));
        expect(sha256Hex(runCut.frames[1].finalRgba!)).not.toBe(sha256Hex(runA.frames[1].finalRgba!));
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );
});
