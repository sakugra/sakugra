import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildBlenderCyclesScript,
  buildBlenderSpawnEnv,
  computeCyclesFrameCacheKey,
  normalizeCyclesPassConfig,
  parseBlenderHealthOutput,
  probeBlenderHealth,
  renderBlenderHeadlessTurntableOrStage,
  runBlenderCinema,
} from '../src/blenderCinemaBackend.ts';

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function makeValidPng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const idat = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

describe('@sakugra/cinema-gpu: Blender 5.3 Cycles multi-pass bridge & health diagnostics', () => {
  it('generates deterministic Cycles HIP & CPU scripts with locked seed, glass bounces, G-buffer compositor nodes, and Zero-AI attestation', () => {
    const hipScript = buildBlenderCyclesScript({
      engine: 'cycles_hip',
      config: {
        samples: 96,
        seed: 4242,
        useDenoise: false,
        maxBounces: 16,
        transmissionBounces: 14,
        volumeBounces: 3,
        passes: ['combined', 'depth', 'normal', 'object_index', 'transmission'],
      },
    });

    expect(hipScript).toContain('scn.render.engine = "CYCLES"');
    expect(hipScript).toContain('compute_device_type = "HIP"');
    expect(hipScript).toContain('scn.cycles.device = "GPU"');
    expect(hipScript).toContain('scn.cycles.device = "CPU"'); // graceful HIP-empty fallback
    expect(hipScript).toContain('scn.cycles.seed = int(cycles_cfg.get("seed", 4242))');
    expect(hipScript).toContain('scn.cycles.use_animated_seed = False');
    expect(hipScript).toContain('scn.cycles.samples = max(1, int(cycles_cfg.get("samples", 96)))');
    expect(hipScript).toContain('scn.cycles.max_bounces = max(1, int(cycles_cfg.get("maxBounces", 16)))');
    expect(hipScript).toContain('scn.cycles.transmission_bounces = max(0, int(cycles_cfg.get("transmissionBounces", 14)))');
    expect(hipScript).toContain('scn.cycles.volume_bounces = max(0, int(cycles_cfg.get("volumeBounces", 3)))');
    expect(hipScript).toContain('vl.use_pass_z = ("depth" in enabled_passes)');
    expect(hipScript).toContain('vl.use_pass_normal = ("normal" in enabled_passes)');
    expect(hipScript).toContain('vl.use_pass_object_index = ("object_index" in enabled_passes)');
    expect(hipScript).toContain('vl.use_pass_transmission_direct = ("transmission" in enabled_passes)');
    expect(hipScript).toContain('CompositorNodeRLayers');
    expect(hipScript).toContain('CompositorNodeOutputFile');
    expect(hipScript).toContain('"ai_generated_pixels": 0');
    expect(hipScript).toContain('"ai_generated_samples": 0');
    expect(hipScript).toContain('"diffusion_weights_loaded": False');

    const cpuScript = buildBlenderCyclesScript({
      engine: 'cycles_cpu',
      config: { seed: 777, samples: 32, passes: ['combined', 'depth'] },
    });
    expect(cpuScript).toContain('requested_engine = job.get("engine", "cycles_cpu")');
    expect(cpuScript).toContain('scn.cycles.seed = int(cycles_cfg.get("seed", 777))');

    expect(normalizeCyclesPassConfig({ samples: 0, passes: [] })).toMatchObject({
      samples: 1,
      passes: ['combined'],
    });
  });

  it('parses healthy Blender 5.3 --version output and detects missing shared libraries like libhiprt0300264.so', () => {
    const healthy = parseBlenderHealthOutput(
      0,
      'Blender 5.3.0\n\tbuild date: 2026-10-01\n\tbuild platform: Linux\n',
      '',
      '/usr/bin/blender',
    );
    expect(healthy).toEqual({
      ok: true,
      blenderPath: '/usr/bin/blender',
      version: '5.3.0',
      error: null,
      missingSharedLib: null,
    });

    const brokenHiprt = parseBlenderHealthOutput(
      127,
      '',
      '/usr/bin/blender: error while loading shared libraries: libhiprt0300264.so: cannot open shared object file: No such file or directory\n',
      '/usr/bin/blender',
    );
    expect(brokenHiprt.ok).toBe(false);
    expect(brokenHiprt.blenderPath).toBe('/usr/bin/blender');
    expect(brokenHiprt.version).toBeNull();
    expect(brokenHiprt.missingSharedLib).toBe('libhiprt0300264.so');
    expect(brokenHiprt.error).toContain('libhiprt0300264.so');

    const genericFail = parseBlenderHealthOutput(1, '', 'Segmentation fault', '/usr/bin/blender');
    expect(genericFail.ok).toBe(false);
    expect(genericFail.missingSharedLib).toBeNull();
    expect(genericFail.error).toContain('Segmentation fault');
  });

  it('falls back cleanly to standalone when host Blender fails health probe (missing shared library)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-blender-broken-'));
    try {
      const brokenStub = join(tmp, 'blender-broken.sh');
      writeFileSync(
        brokenStub,
        [
          '#!/bin/sh',
          'echo "/usr/bin/blender: error while loading shared libraries: libhiprt0300264.so: cannot open shared object file: No such file or directory" >&2',
          'exit 127',
        ].join('\n'),
        'utf8',
      );
      chmodSync(brokenStub, 0o755);

      const probe = probeBlenderHealth(brokenStub);
      expect(probe.ok).toBe(false);
      expect(probe.missingSharedLib).toBe('libhiprt0300264.so');

      const missingProbe = probeBlenderHealth(null);
      expect(missingProbe.ok).toBe(false);
      expect(missingProbe.missingSharedLib).toBeNull();

      const res = runBlenderCinema({
        outDir: join(tmp, 'out'),
        blenderPath: brokenStub,
        blenderEngine: 'cycles_hip',
        width: 160,
        height: 120,
        frames: 2,
      });
      expect(res.ok).toBe(true);
      expect(res.requestedBackend).toBe('blender');
      expect(res.activeBackend).toBe('standalone');
      expect(res.fellBack).toBe(true);
      expect(res.fallbackReason).toBe('blender-shared-lib-missing:libhiprt0300264.so');
      expect(res.provenance.renderer).toBe('standalone_fallback');
      expect(res.provenance.ai_generated_pixels).toBe(0);
      expect(res.provenance.diffusion_weights_loaded).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('wires cycles_hip, cycles_cpu, and workbench scripts + provenance on healthy Blender 5.3 binaries', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-blender-cycles-ok-'));
    try {
      const templatePng = join(tmp, 'template.png');
      writeFileSync(templatePng, makeValidPng(64, 64));

      const okStub = join(tmp, 'blender-ok.sh');
      writeFileSync(
        okStub,
        [
          '#!/bin/sh',
          'if [ "$1" = "--version" ]; then',
          '  echo "Blender 5.3.0"',
          '  exit 0',
          'fi',
          `cp "${templatePng}" "${join(tmp, 'out-hip', 'frames', 'frame_0000.png')}" 2>/dev/null || true`,
          `cp "${templatePng}" "${join(tmp, 'out-hip', 'frames', 'frame_0001.png')}" 2>/dev/null || true`,
          `cp "${templatePng}" "${join(tmp, 'out-cpu', 'frames', 'frame_0000.png')}" 2>/dev/null || true`,
          `cp "${templatePng}" "${join(tmp, 'out-wb', 'frames', 'frame_0000.png')}" 2>/dev/null || true`,
          'exit 0',
        ].join('\n'),
        'utf8',
      );
      chmodSync(okStub, 0o755);

      const hipRes = runBlenderCinema({
        outDir: join(tmp, 'out-hip'),
        blenderPath: okStub,
        blenderEngine: 'cycles_hip',
        cyclesConfig: { seed: 2026, samples: 24, transmissionBounces: 10 },
        width: 64,
        height: 64,
        frames: 2,
      });
      expect(hipRes.ok).toBe(true);
      expect(hipRes.activeBackend).toBe('blender');
      expect(hipRes.fellBack).toBe(false);
      expect(hipRes.provenance.renderer).toBe('blender_5_3_cycles_hip');
      expect(hipRes.provenance.ai_generated_pixels).toBe(0);
      expect(existsSync(join(tmp, 'out-hip', 'sakugra_headless_cinema.py'))).toBe(true);
      const hipPy = readFileSync(join(tmp, 'out-hip', 'sakugra_headless_cinema.py'), 'utf8');
      expect(hipPy).toContain('CompositorNodeOutputFile');
      expect(hipPy).toContain('scn.render.engine = "CYCLES"');
      const hipJob = JSON.parse(readFileSync(join(tmp, 'out-hip', 'blender_cinema_job.json'), 'utf8'));
      expect(hipJob.engine).toBe('cycles_hip');
      expect(hipJob.cyclesConfig.seed).toBe(2026);

      const cpuRes = runBlenderCinema({
        outDir: join(tmp, 'out-cpu'),
        blenderPath: okStub,
        blenderEngine: 'cycles_cpu',
        width: 64,
        height: 64,
        frames: 1,
      });
      expect(cpuRes.provenance.renderer).toBe('blender_5_3_cycles_cpu');

      const wbRes = renderBlenderHeadlessTurntableOrStage({
        outDir: join(tmp, 'out-wb'),
        blenderPath: okStub,
        width: 64,
        height: 64,
        frames: 1,
      });
      expect(wbRes.provenance.renderer).toBe('blender_5_3_workbench');
      const wbPy = readFileSync(join(tmp, 'out-wb', 'sakugra_headless_cinema.py'), 'utf8');
      expect(wbPy).toContain('BLENDER_WORKBENCH');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('hardens buildBlenderSpawnEnv for uv/VIRTUAL_ENV, portable vs system PYTHONHOME, and /opt/rocm/lib LD_LIBRARY_PATH', () => {
    const home = join(tmpdir(), 'sakugra-home');
    const baseEnv: NodeJS.ProcessEnv = {
      HOME: home,
      PYTHONPATH: '/tmp/.venv/lib/python3.14/site-packages',
      PYTHONHOME: '/tmp/.venv',
      VIRTUAL_ENV: join(home, 'projects', 'demo', '.venv'),
      PATH: `${join(home, '.venv', 'bin')}:/usr/local/bin:/usr/bin:/bin`,
      LD_LIBRARY_PATH: '/usr/local/lib',
    };

    const sysDefaultEnv = buildBlenderSpawnEnv(baseEnv, undefined, { rocmLibExists: true });
    expect(sysDefaultEnv.PYTHONPATH).toBeUndefined();
    expect(sysDefaultEnv.VIRTUAL_ENV).toBeUndefined();
    expect(sysDefaultEnv.HOME).toBe(home);
    if (process.platform === 'linux') {
      expect(sysDefaultEnv.PYTHONHOME).toBe('/usr');
      expect(sysDefaultEnv.PATH).toBe('/usr/bin:/bin');
      expect(sysDefaultEnv.LD_LIBRARY_PATH).toBe('/usr/local/lib:/opt/rocm/lib');
    }

    const sysUsrEnv = buildBlenderSpawnEnv(baseEnv, '/usr/bin/blender', { rocmLibExists: true });
    const sysBareEnv = buildBlenderSpawnEnv(baseEnv, 'blender', { rocmLibExists: true });
    if (process.platform === 'linux') {
      expect(sysUsrEnv.PYTHONHOME).toBe('/usr');
      expect(sysBareEnv.PYTHONHOME).toBe('/usr');
    }

    const portableEnv = buildBlenderSpawnEnv(
      { ...baseEnv, LD_LIBRARY_PATH: '/usr/local/lib:/opt/rocm/lib:/opt/custom/lib' },
      '/opt/blender-5.3/blender',
      { rocmLibExists: true },
    );
    expect(portableEnv.PYTHONPATH).toBeUndefined();
    expect(portableEnv.VIRTUAL_ENV).toBeUndefined();
    if (process.platform === 'linux') {
      expect(portableEnv.PYTHONHOME).toBeUndefined();
      expect(portableEnv.PATH).toBe('/usr/bin:/bin');
      expect(portableEnv.LD_LIBRARY_PATH).toBe('/usr/local/lib:/opt/rocm/lib:/opt/custom/lib');
    }

    const emptyLdEnv = buildBlenderSpawnEnv({ HOME: '/tmp/h' }, '/opt/blender-5.3/blender', { rocmLibExists: true });
    if (process.platform === 'linux') {
      expect(emptyLdEnv.LD_LIBRARY_PATH).toBe('/opt/rocm/lib');
    }

    const noRocmEnv = buildBlenderSpawnEnv({ LD_LIBRARY_PATH: '/usr/local/lib' }, '/opt/blender-5.3/blender', {
      rocmLibExists: false,
    });
    if (process.platform === 'linux') {
      expect(noRocmEnv.LD_LIBRARY_PATH).toBe('/usr/local/lib');
    }
  });

  it('computes deterministic per-frame Cycles cache keys with proper invariance and sensitivity', () => {
    const baseInput = {
      engine: 'cycles_hip' as const,
      width: 320,
      height: 180,
      mode: 'turntable' as const,
      clayColor: [0.76, 0.66, 0.56] as const,
      glbIdentity: 'sha256:abc123',
      frameIndex: 1,
      totalFrames: 4,
      cyclesConfig: {
        seed: 1337,
        samples: 64,
        useDenoise: false,
        maxBounces: 12,
        transmissionBounces: 12,
        volumeBounces: 2,
        passes: ['combined', 'depth', 'normal'] as const,
      },
      scriptSha256: 'deadbeef01',
    };

    const keyA = computeCyclesFrameCacheKey(baseInput);
    const keyB = computeCyclesFrameCacheKey({
      ...baseInput,
      cyclesConfig: {
        ...baseInput.cyclesConfig,
        passes: ['normal', 'combined', 'depth'],
      },
    });
    expect(keyA).toMatch(/^[0-9a-f]{64}$/);
    expect(keyB).toBe(keyA);

    expect(computeCyclesFrameCacheKey({ ...baseInput, frameIndex: 2 })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, totalFrames: 8 })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, engine: 'cycles_cpu' })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, width: 640 })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, mode: 'stage' })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, clayColor: [0.5, 0.5, 0.5] })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, glbIdentity: 'sha256:changed' })).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, rotationEuler: [0, 0, 1.23] })).not.toBe(keyA);
    expect(
      computeCyclesFrameCacheKey({
        ...baseInput,
        cyclesConfig: { ...baseInput.cyclesConfig, seed: 9999 },
      }),
    ).not.toBe(keyA);
    expect(computeCyclesFrameCacheKey({ ...baseInput, scriptSha256: 'deadbeef02' })).not.toBe(keyA);
  });

  it('fulfills 100% cacheDir hits via os.link hardlinks without spawning Blender and wires frame_cache_map on misses', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-cycles-cache-'));
    try {
      const cacheDir = join(tmp, 'cache');
      const outHit = join(tmp, 'out-hit');
      const outMiss = join(tmp, 'out-miss');
      const spyLog = join(tmp, 'blender-invocations.log');
      const templatePng = makeValidPng(64, 64);

      const spyBlender = join(tmp, 'blender-spy.sh');
      writeFileSync(
        spyBlender,
        [
          '#!/bin/sh',
          `echo "$@" >> "${spyLog}"`,
          'if [ "$1" = "--version" ]; then',
          '  echo "Blender 5.3.0"',
          '  exit 0',
          'fi',
          `mkdir -p "${join(outMiss, 'frames')}"`,
          `cp "${join(tmp, 'template.png')}" "${join(outMiss, 'frames', 'frame_0000.png')}"`,
          `cp "${join(tmp, 'template.png')}" "${join(tmp, 'out-miss', 'frames', 'frame_0001.png')}"`,
          'exit 0',
        ].join('\n'),
        'utf8',
      );
      chmodSync(spyBlender, 0o755);
      writeFileSync(join(tmp, 'template.png'), templatePng);

      const cyclesConfig = {
        seed: 2026,
        samples: 16,
        useDenoise: false,
        maxBounces: 8,
        transmissionBounces: 6,
        volumeBounces: 1,
        passes: ['combined', 'depth'] as const,
      };
      const engine = 'cycles_hip' as const;
      const script = buildBlenderCyclesScript({ engine, config: cyclesConfig });
      expect(script).toContain('frame_cache_map');
      expect(script).toContain('os.link');
      expect(script).toContain('shutil.copy2');
      expect(script).toContain('os.replace');

      const scriptSha256 = createHash('sha256').update(script).digest('hex');
      const clayColor = [0.76, 0.66, 0.56] as const;

      for (let k = 0; k < 2; k += 1) {
        const key = computeCyclesFrameCacheKey({
          engine,
          width: 64,
          height: 64,
          mode: 'turntable',
          clayColor,
          glbIdentity: null,
          frameIndex: k,
          totalFrames: 2,
          cyclesConfig,
          scriptSha256,
        });
        const entryDir = join(cacheDir, key);
        mkdirSync(join(entryDir, 'passes'), { recursive: true });
        writeFileSync(join(entryDir, 'frame.png'), templatePng);
        writeFileSync(join(entryDir, 'passes', 'combined.png'), templatePng);
        writeFileSync(join(entryDir, 'passes', 'depth.png'), templatePng);
      }

      const hitRes = runBlenderCinema({
        outDir: outHit,
        blenderPath: spyBlender,
        blenderEngine: engine,
        cyclesConfig,
        cacheDir,
        width: 64,
        height: 64,
        frames: 2,
      });

      expect(hitRes.ok).toBe(true);
      expect(hitRes.activeBackend).toBe('blender');
      expect(hitRes.fellBack).toBe(false);
      expect(hitRes.cacheHits).toBe(2);
      expect(hitRes.cacheMisses).toBe(0);
      expect(hitRes.framePaths).toHaveLength(2);
      expect(existsSync(spyLog)).toBe(false); // zero Blender spawn!

      // Verify hardlink (same inode) into frames/ and passes/.
      const key0 = computeCyclesFrameCacheKey({
        engine,
        width: 64,
        height: 64,
        mode: 'turntable',
        clayColor,
        glbIdentity: null,
        frameIndex: 0,
        totalFrames: 2,
        cyclesConfig,
        scriptSha256,
      });
      expect(statSync(join(outHit, 'frames', 'frame_0000.png')).ino).toBe(
        statSync(join(cacheDir, key0, 'frame.png')).ino,
      );
      expect(statSync(join(outHit, 'passes', 'depth', 'depth_0000.png')).ino).toBe(
        statSync(join(cacheDir, key0, 'passes', 'depth.png')).ino,
      );

      const manifest = JSON.parse(readFileSync(join(outHit, 'cycles_passes_manifest.json'), 'utf8'));
      expect(manifest.cache_hits).toBe(2);
      expect(manifest.cache_misses).toBe(0);
      expect(manifest.ai_generated_pixels).toBe(0);

      // On cache miss (different seed), Blender is invoked and job.json carries frame_cache_map.
      const missRes = runBlenderCinema({
        outDir: outMiss,
        blenderPath: spyBlender,
        blenderEngine: engine,
        cyclesConfig: { ...cyclesConfig, seed: 9999 },
        cacheDir,
        width: 64,
        height: 64,
        frames: 2,
      });
      expect(missRes.ok).toBe(true);
      expect(existsSync(spyLog)).toBe(true);
      const missJob = JSON.parse(readFileSync(join(outMiss, 'blender_cinema_job.json'), 'utf8'));
      expect(Object.keys(missJob.frame_cache_map)).toEqual(['0', '1']);
      expect(missJob.frame_cache_map['0'].dir).toContain(cacheDir);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
