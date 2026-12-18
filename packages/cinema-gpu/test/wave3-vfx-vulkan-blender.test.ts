/**
 * Wave 3 Test Suite:
 *  - Unified VFX & AOV Stylization Engine (8 looks, characterOnly masking, 3 optics, 7 operators, 4 cel cards)
 *  - Single-source WGSL compute shader library
 *  - Hardened Blender 5.3 RDNA 4 Multi-Shard Orchestrator (sanitized env, use_hiprt=False, 3 shards, 5-pass AOV)
 *  - Auto QA proxy FFmpeg builder (-fps_mode vfr, zero -vsync)
 *  - Live Vulkan 1.4 zero-disk `--stream-rgba` -> MP4 streaming pipe (when runner + GPU present)
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import {
  ANIME_CEL_CARD_KINDS,
  VFX_OPERATOR_IDS,
  VFX_OPTICAL_IDS,
  VFX_STYLE_LOOK_IDS,
  WGSL_VFX_SHADERS,
  runVfxPassGraph,
  type VfxAovBuffers,
} from '../src/index.ts';
import { buildQaProxyArgs, ensureQaProxyIfLarge } from '../src/qaProxy.ts';
import { buildBlenderCyclesScript } from '../src/blenderCyclesPasses.ts';
import {
  DEFAULT_BLENDER_SHARDS,
  EEVEE_5PASS_AOVS,
  RDNA4_MAX_SHADERS_SAFE,
  buildEglGpuStylesEnv,
  buildHardenedBlenderShardScript,
  buildSanitizedBlenderEnv,
  planBlenderShards,
  probeBlenderHealthSanitized,
} from '../src/blenderOrchestrator.ts';
import { probeVulkanCompute, streamVulkanSdfToMp4 } from '../src/vulkanComputeBackend.ts';

function makeSyntheticAov(w = 64, h = 64): VfxAovBuffers {
  const n = w * h;
  const beautyRgba = new Uint8Array(n * 4);
  const normalRgba = new Uint8Array(n * 4);
  const depth = new Float32Array(n);
  const charMask = new Uint8Array(n * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const dx = (x - w * 0.5) / (w * 0.3);
      const dy = (y - h * 0.5) / (h * 0.3);
      const r2 = dx * dx + dy * dy;
      const inChar = r2 < 1;
      beautyRgba[o] = inChar ? Math.min(255, Math.round(180 + dx * 55)) : Math.round((x / w) * 90 + 25);
      beautyRgba[o + 1] = inChar ? Math.min(255, Math.round(125 - dy * 45)) : Math.round((y / h) * 80 + 35);
      beautyRgba[o + 2] = inChar ? 110 : 120;
      beautyRgba[o + 3] = 255;

      const nz = inChar ? Math.sqrt(Math.max(0.05, 1 - r2)) : 1;
      normalRgba[o] = Math.round(((inChar ? dx : 0) * 0.5 + 0.5) * 255);
      normalRgba[o + 1] = Math.round(((inChar ? dy : 0) * 0.5 + 0.5) * 255);
      normalRgba[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalRgba[o + 3] = 255;

      depth[i] = inChar ? 2.5 : 9.0;
      const m = inChar ? 255 : 0;
      charMask[o] = m;
      charMask[o + 1] = m;
      charMask[o + 2] = m;
      charMask[o + 3] = 255;
    }
  }
  return { width: w, height: h, beautyRgba, normalRgba, depth, charMask };
}

describe('Wave 3: Unified Deterministic GPU/CPU VFX Engine & WGSL Shaders', () => {
  it('runs all 8 AOV stylization looks deterministically with Zero-AI attestation and pass peels', () => {
    const aov = makeSyntheticAov(48, 48);
    expect(VFX_STYLE_LOOK_IDS).toHaveLength(8);
    const hashes = new Set<string>();
    for (const look of VFX_STYLE_LOOK_IDS) {
      const r1 = runVfxPassGraph(aov, { passes: [{ kind: 'aov_style', look, seed: 42 }], capturePassPeels: true });
      const r2 = runVfxPassGraph(aov, { passes: [{ kind: 'aov_style', look, seed: 42 }] });
      expect(r1.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(sha256Hex(r1.rgba)).toBe(sha256Hex(r2.rgba));
      expect(r1.passPeels.map((p) => p.name)).toContain(`aov_style:${look}`);
      hashes.add(sha256Hex(r1.rgba));
    }
    expect(hashes.size).toBe(8);
  });

  it('respects characterOnly masking via charMask (background pixels remain bit-identical)', () => {
    const aov = makeSyntheticAov(48, 48);
    const res = runVfxPassGraph(aov, {
      passes: [{ kind: 'aov_style', look: 'riso_woodblock', characterOnly: true, intensity: 1 }],
    });
    // Corner pixel (0,0) has charMask = 0 -> must match beautyRgba bit-for-bit
    expect(Array.from(res.rgba.subarray(0, 4))).toEqual(Array.from(aov.beautyRgba.subarray(0, 4)));
    // Center pixel (24,24) has charMask = 255 -> must be styled
    const cOff = (24 * 48 + 24) * 4;
    expect(Array.from(res.rgba.subarray(cOff, cOff + 3))).not.toEqual(Array.from(aov.beautyRgba.subarray(cOff, cOff + 3)));
  });

  it('runs all 3 analog optical passes, 7 beat-drop operators, 4 anime cel cards, and exports WGSL compute shaders', () => {
    const aov = makeSyntheticAov(48, 48);
    expect(VFX_OPTICAL_IDS).toEqual(['minidv_2000s', 'vhs_1998_nightshot', 'rov_abyssal_dome']);
    expect(VFX_OPERATOR_IDS).toHaveLength(7);
    expect(ANIME_CEL_CARD_KINDS).toHaveLength(4);
    for (const effect of VFX_OPTICAL_IDS) {
      const r = runVfxPassGraph(aov, { passes: [{ kind: 'optical', effect, frame: 3 }] });
      expect(sha256Hex(r.rgba)).not.toBe(sha256Hex(aov.beautyRgba));
    }
    for (const op of VFX_OPERATOR_IDS) {
      const r = runVfxPassGraph(aov, { passes: [{ kind: 'operator', op, frame: 4, intensity: 0.9 }] });
      expect(r.passesApplied).toEqual([`operator:${op}`]);
      expect(sha256Hex(r.rgba)).not.toBe(sha256Hex(aov.beautyRgba));
    }
    for (const card of ANIME_CEL_CARD_KINDS) {
      const r = runVfxPassGraph(aov, { passes: [{ kind: 'cel_card', card, anchorX: 0.5, anchorY: 0.5 }] });
      expect(r.passesApplied).toEqual([`cel_card:${card}`]);
      expect(sha256Hex(r.rgba)).not.toBe(sha256Hex(aov.beautyRgba));
    }
    expect(Object.keys(WGSL_VFX_SHADERS).sort()).toEqual(['sakugra_aov_stylize', 'sakugra_beat_fx', 'sakugra_optical_pass']);
    for (const s of Object.values(WGSL_VFX_SHADERS)) {
      expect(s.source).toContain('@compute @workgroup_size(8, 8, 1)');
    }
  });
});

describe('Wave 3: Hardened Blender 5.3 RDNA 4 Orchestrator & Auto QA Proxy', () => {
  it('sanitizes Blender env, slices 3 parallel shards, enforces use_hiprt=False & <= 32 shader budget', () => {
    const env = buildSanitizedBlenderEnv({ PATH: '/custom/venv/bin:/usr/bin', PYTHONPATH: '/bad/venv', VIRTUAL_ENV: '/bad/venv' });
    expect(env.PYTHONPATH).toBeUndefined();
    expect(env.VIRTUAL_ENV).toBeUndefined();
    const egl = buildEglGpuStylesEnv({});
    expect(egl).toMatchObject({ EGL_PLATFORM: 'surfaceless', PYOPENGL_PLATFORM: 'egl' });

    const shards = planBlenderShards(1, 10, DEFAULT_BLENDER_SHARDS);
    expect(shards).toHaveLength(3);
    expect(shards.flatMap((s) => [...s.frames]).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const shardPy = buildHardenedBlenderShardScript({
      engine: 'cycles_hip',
      width: 1080,
      height: 1920,
      samples: 32,
      seed: 1337,
      useHiprt: false,
      maxShadersSafe: RDNA4_MAX_SHADERS_SAFE,
      eevee5PassAov: true,
    });
    expect(shardPy).toContain('prefs.use_hiprt = bool(job.get("useHiprt", False))');
    expect(shardPy).toContain('SAKUGRA_SHADER_AUDIT_WARN');
    expect(shardPy).toContain('char_normal_');
    expect(shardPy).not.toContain('subsurface_bounces');
    expect(shardPy).not.toContain('use_hair_bvh');
    expect(EEVEE_5PASS_AOVS).toEqual(['beauty', 'char_normal', 'depth_mist', 'char_mask', 'fx_mask']);

    const cyclesPy = buildBlenderCyclesScript({ engine: 'cycles_hip' });
    expect(cyclesPy).toContain('prefs.use_hiprt = bool(cycles_cfg.get("useHiprt", False))');

    const health = probeBlenderHealthSanitized();
    expect(typeof health.ok).toBe('boolean');
  });

  it('builds QA proxy args with -fps_mode vfr (never -vsync) and skips small files', () => {
    const args = buildQaProxyArgs('/tmp/master.mp4', '/tmp/master_qa_proxy.mp4');
    expect(args).toContain('-fps_mode');
    expect(args).toContain('vfr');
    expect(args).not.toContain('-vsync');
    expect(ensureQaProxyIfLarge('/tmp/does-not-exist-sakugra.mp4').generated).toBe(false);
  });
});

describe('Wave 3: Live Zero-Disk Vulkan 1.4 Compute -> MP4 Stream', () => {
  it('streams 12 frames directly from sakugra_vk_march --stream-rgba to MP4 with live progress when GPU present', async () => {
    const probe = probeVulkanCompute();
    if (!probe.ok) return;
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-vk-mp4-test-'));
    try {
      const outMp4 = join(tmp, 'zero_disk_test.mp4');
      const seenFrames: number[] = [];
      const frames = Array.from({ length: 12 }, (_, i) => ({
        uniforms: { frame: i, fps: 60, cameraYaw: i * 0.08, exposure: 1.2 },
      }));
      const res = await streamVulkanSdfToMp4({
        width: 320,
        height: 180,
        fps: 60,
        outPath: outMp4,
        frames,
        shaderName: 'refraction_chamber',
        profile: 'social_master',
        onProgress: (ev) => seenFrames.push(ev.frame),
      });
      expect(res.ok, res.fallbackReason ?? '').toBe(true);
      expect(res.framesRendered).toBe(12);
      expect(res.bytes).toBeGreaterThan(1500);
      expect(res.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(existsSync(outMp4)).toBe(true);
      expect(seenFrames.length).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
