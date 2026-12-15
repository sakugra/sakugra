/**
 * Headless Blender 5.3 Cinema & Turntable Backend (`blenderCinemaBackend.ts`).
 *
 * Provides a working 3D-artist alternative to Godot's Vulkan movie pipe and gracefully
 * resolves/falls back to Sakugra's native `'standalone'` backend whenever Blender or Godot
 * is not installed on the host machine.
 *
 * Node-only module (`ai_generated_pixels: 0`, `diffusion_weights_loaded: false`).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { resolveFfmpegPath, resolveGodotPath } from '@sakugra/contracts/node-host';
import {
  DEFAULT_TARGET_BACKEND,
  normalizeTargetBackend,
  type SakugraTargetBackend,
} from '@sakugra/contracts';
import {
  buildBlenderCyclesScript,
  computeCyclesFrameCacheKey,
  computeCyclesFrameRotationEuler,
  computeGlbIdentity,
  normalizeCyclesPassConfig,
  parseBlenderHealthOutput,
  tryFulfillCyclesFromCache,
  type BlenderCyclesPassConfig,
  type BlenderCyclesPassesOptions,
  type BlenderHealthProbe,
  type BlenderRenderEngine,
  type CyclesCacheFulfillmentResult,
  type CyclesFrameCacheEntry,
  type CyclesFrameCacheKeyInput,
} from './blenderCyclesPasses.ts';

export {
  buildBlenderCyclesScript,
  computeCyclesFrameCacheKey,
  computeCyclesFrameRotationEuler,
  computeGlbIdentity,
  normalizeCyclesPassConfig,
  parseBlenderHealthOutput,
  tryFulfillCyclesFromCache,
  type BlenderCyclesPassConfig,
  type BlenderCyclesPassesOptions,
  type BlenderHealthProbe,
  type BlenderRenderEngine,
  type CyclesCacheFulfillmentResult,
  type CyclesFrameCacheEntry,
  type CyclesFrameCacheKeyInput,
};

export interface HostRenderAvailability {
  readonly blenderPath: string | null;
  readonly godotPath: string | null;
  readonly ffmpegPath: string | null;
}

export interface ResolvedRenderBackend {
  readonly requested: SakugraTargetBackend;
  readonly active: SakugraTargetBackend;
  readonly fellBack: boolean;
  readonly reason: string;
  readonly executablePath: string | null;
}

export interface BlenderCinemaOptions {
  readonly outDir: string;
  readonly glbPath?: string | null;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly frames?: number;
  readonly mode?: 'turntable' | 'stage';
  readonly encodeMp4?: boolean;
  readonly clayColor?: readonly [number, number, number];
  readonly blenderPath?: string | null;
  readonly ffmpegPath?: string | null;
  readonly blenderEngine?: BlenderRenderEngine;
  readonly cyclesConfig?: Partial<BlenderCyclesPassConfig>;
  readonly cacheDir?: string;
}

export interface BlenderCinemaProvenance {
  readonly schema: 'sakugra.blender_cinema_provenance.v1';
  readonly studio: 'Sakugra Atelier';
  readonly renderer:
    | 'blender_5_3_workbench'
    | 'blender_5_3_cycles_hip'
    | 'blender_5_3_cycles_cpu'
    | 'standalone_fallback';
  readonly ai_generated_pixels: 0;
  readonly ai_generated_samples: 0;
  readonly diffusion_weights_loaded: false;
}

export interface BlenderCinemaResult {
  readonly ok: boolean;
  readonly requestedBackend: SakugraTargetBackend;
  readonly activeBackend: SakugraTargetBackend;
  readonly fellBack: boolean;
  readonly fallbackReason: string | null;
  readonly framesDir: string;
  readonly framePaths: readonly string[];
  readonly mp4Path: string | null;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly provenance: BlenderCinemaProvenance;
  readonly cacheHits?: number;
  readonly cacheMisses?: number;
}

function whichBinary(name: string): string | null {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const r = spawnSync(cmd, [name], { encoding: 'utf8', timeout: 4000, windowsHide: true });
  if (r.status !== 0) return null;
  const line = (r.stdout || '').trim().split(/\r?\n/).find((l) => l.trim().length > 0);
  return line && existsSync(line.trim()) ? line.trim() : null;
}

/** Resolve a local Blender 5.3+ executable across Linux, macOS, and Windows. */
export function resolveBlenderPath(): string | null {
  const envCandidates = [process.env.SAKUGRA_BLENDER, process.env.BLENDER].filter((v): v is string => Boolean(v));
  const osCandidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe',
          'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe',
          'C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe',
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Blender.app/Contents/MacOS/Blender']
        : ['/usr/bin/blender', '/usr/local/bin/blender'];

  for (const c of [...envCandidates, ...osCandidates]) {
    if (existsSync(c)) return c;
  }
  return whichBinary('blender');
}

export interface BuildBlenderSpawnEnvOptions {
  readonly rocmLibExists?: boolean;
}

/**
 * Sanitize environment for headless Blender 5.3 launches.
 * Always deletes `PYTHONPATH`, `PYTHONHOME`, and `VIRTUAL_ENV` so `uv` / `.venv` shims never
 * collide with Blender's embedded Python runtime. On Linux, sets `PYTHONHOME=/usr` only for
 * system `/usr/bin/blender` / `blender` binaries (leaving portable tarballs unset), keeps
 * `PATH=/usr/bin:/bin`, and ensures `/opt/rocm/lib` is present in `LD_LIBRARY_PATH` when available.
 */
export function buildBlenderSpawnEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  blenderPath?: string | null,
  options?: BuildBlenderSpawnEnvOptions,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined) continue;
    if (k === 'PYTHONPATH' || k === 'PYTHONHOME' || k === 'VIRTUAL_ENV') continue;
    env[k] = v;
  }
  if (process.platform === 'linux') {
    if (!blenderPath || blenderPath === '/usr/bin/blender' || blenderPath === 'blender') {
      env.PYTHONHOME = '/usr';
    }
    env.PATH = '/usr/bin:/bin';
    const hasRocmLib = options?.rocmLibExists ?? existsSync('/opt/rocm/lib');
    if (hasRocmLib) {
      const existing = (env.LD_LIBRARY_PATH ?? '')
        .split(':')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      if (!existing.includes('/opt/rocm/lib')) {
        existing.push('/opt/rocm/lib');
      }
      env.LD_LIBRARY_PATH = existing.join(':');
    }
  }
  return env;
}

/** Probe host availability for optional Blender 5.3 / Godot 4 targets plus FFmpeg. */
export function probeHostRenderAvailability(): HostRenderAvailability {
  const godot = resolveGodotPath();
  return {
    blenderPath: resolveBlenderPath(),
    godotPath: existsSync(godot) ? godot : null,
    ffmpegPath: resolveFfmpegPath(),
  };
}

/**
 * Probe whether a Blender 5.3+ binary actually starts via `blender --version`,
 * catching missing shared libraries (e.g. `libhiprt0300264.so`) without throwing.
 */
export function probeBlenderHealth(blenderPath?: string | null): BlenderHealthProbe {
  const targetPath = blenderPath === undefined ? resolveBlenderPath() : blenderPath;
  if (!targetPath || !existsSync(targetPath)) {
    return {
      ok: false,
      blenderPath: targetPath ?? null,
      version: null,
      error: 'Blender executable not found on host.',
      missingSharedLib: null,
    };
  }
  try {
    const res = spawnSync(targetPath, ['--version'], {
      encoding: 'utf8',
      env: buildBlenderSpawnEnv(process.env, targetPath),
      timeout: 8000,
      windowsHide: true,
    });
    const stderr = [res.stderr, res.error?.message].filter((v): v is string => Boolean(v)).join('\n');
    return parseBlenderHealthOutput(res.status, res.stdout ?? '', stderr, targetPath);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return parseBlenderHealthOutput(null, '', message, targetPath);
  }
}

/**
 * Resolve the effective render backend. Always degrades gracefully to `'standalone'`
 * (never throws) when an opt-in `'blender'` or `'godot'` binary is missing on the host.
 */
export function resolveTargetRenderBackend(
  preferred: SakugraTargetBackend | string,
  availability: HostRenderAvailability = probeHostRenderAvailability(),
): ResolvedRenderBackend {
  const requested = normalizeTargetBackend(preferred);
  if (requested === 'standalone') {
    return {
      requested,
      active: 'standalone',
      fellBack: false,
      reason: 'Native TypeScript + WebGL2 + WebCodecs Standalone engine active (zero external software required).',
      executablePath: null,
    };
  }
  if (requested === 'blender') {
    if (availability.blenderPath && existsSync(availability.blenderPath)) {
      return {
        requested,
        active: 'blender',
        fellBack: false,
        reason: `Headless Blender 5.3 target active (${availability.blenderPath}).`,
        executablePath: availability.blenderPath,
      };
    }
    return {
      requested,
      active: DEFAULT_TARGET_BACKEND,
      fellBack: true,
      reason: 'Blender 5.3 not found on host; gracefully fell back to Standalone native renderer.',
      executablePath: null,
    };
  }
  if (availability.godotPath && existsSync(availability.godotPath)) {
    return {
      requested,
      active: 'godot',
      fellBack: false,
      reason: `Opt-in Godot 4 target active (${availability.godotPath}).`,
      executablePath: availability.godotPath,
    };
  }
  return {
    requested,
    active: DEFAULT_TARGET_BACKEND,
    fellBack: true,
    reason: 'Godot 4 not found on host; gracefully fell back to Standalone native renderer.',
    executablePath: null,
  };
}

function buildHeadlessBlenderScript(): string {
  return [
    'import json, math, os, sys',
    'import bpy',
    'from mathutils import Vector',
    '',
    'job = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))',
    'for ob in list(bpy.data.objects):',
    '    bpy.data.objects.remove(ob, do_unlink=True)',
    '',
    'scn = bpy.context.scene',
    'scn.render.engine = "BLENDER_WORKBENCH"',
    'sh = scn.display.shading',
    'sh.light = "MATCAP"',
    'try:',
    '    sh.studio_light = "clay_studio.exr"',
    'except Exception:',
    '    pass',
    'sh.color_type = "SINGLE"',
    'sh.single_color = tuple(job.get("clayColor", [0.76, 0.66, 0.56]))',
    'sh.show_cavity = True',
    'sh.cavity_type = "BOTH"',
    'scn.display.render_aa = "8"',
    'if scn.world is None:',
    '    scn.world = bpy.data.worlds.new("World")',
    'scn.world.color = (0.04, 0.038, 0.036)',
    'scn.render.image_settings.file_format = "PNG"',
    'scn.render.resolution_x = int(job["width"])',
    'scn.render.resolution_y = int(job["height"])',
    'scn.render.resolution_percentage = 100',
    '',
    'glb = job.get("glbPath")',
    'imported = []',
    'if glb and os.path.isfile(glb):',
    '    bpy.ops.import_scene.gltf(filepath=glb)',
    '    imported = [o for o in bpy.context.scene.objects if o.type == "MESH"]',
    'if not imported:',
    '    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.85, location=(0.0, 0.0, 0.9))',
    '    ob_head = bpy.context.active_object',
    '    ob_head.name = "SakugraStageSubject"',
    '    for p in ob_head.data.polygons:',
    '        p.use_smooth = True',
    '    imported = [ob_head]',
    '',
    'mins = Vector((1e9, 1e9, 1e9))',
    'maxs = Vector((-1e9, -1e9, -1e9))',
    'for o in imported:',
    '    for corner in o.bound_box:',
    '        wc = o.matrix_world @ Vector(corner)',
    '        for i in range(3):',
    '            mins[i] = min(mins[i], wc[i])',
    '            maxs[i] = max(maxs[i], wc[i])',
    'center = 0.5 * (mins + maxs)',
    'span = max((maxs - mins).length, 0.5)',
    '',
    'piv = bpy.data.objects.new("SakugraPivot", None)',
    'scn.collection.objects.link(piv)',
    'piv.location = center',
    'bpy.context.view_layer.update()',
    'for o in imported:',
    '    o.parent = piv',
    '    o.matrix_parent_inverse = piv.matrix_world.inverted()',
    '',
    'cd = bpy.data.cameras.new("SakugraCam")',
    'cd.lens = 50.0',
    'cam = bpy.data.objects.new("SakugraCam", cd)',
    'scn.collection.objects.link(cam)',
    'scn.camera = cam',
    'cam.location = center + Vector((0.0, -span * 1.9, span * 0.22))',
    'direction = (center - cam.location).normalized()',
    'cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()',
    '',
    'frames_dir = job["framesDir"]',
    'os.makedirs(frames_dir, exist_ok=True)',
    'n_frames = max(1, int(job["frames"]))',
    'mode = job.get("mode", "turntable")',
    'for k in range(n_frames):',
    '    t = k / max(n_frames, 1)',
    '    if mode == "stage":',
    '        piv.rotation_euler = (0.0, 0.0, math.radians(-18.0 + 36.0 * t))',
    '    else:',
    '        piv.rotation_euler = (0.0, 0.0, 2.0 * math.pi * t)',
    '    scn.render.filepath = os.path.join(frames_dir, f"frame_{k:04d}.png")',
    '    bpy.ops.render.render(write_still=True)',
    'print(f"SAKUGRA_BLENDER_DONE {n_frames}", flush=True)',
    '',
  ].join('\n');
}

function readPngHeaderSize(filePath: string): [number, number] | null {
  const buf = readFileSync(filePath);
  if (buf.byteLength < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

function encodeFramesToMp4(
  ffmpegPath: string,
  framesDir: string,
  outDir: string,
  mode: 'turntable' | 'stage',
  fps: number,
): string {
  const targetMp4 = join(outDir, `sakugra_blender_${mode}_${fps}fps.mp4`);
  const enc = spawnSync(
    ffmpegPath,
    [
      '-y',
      '-loglevel',
      'error',
      '-framerate',
      String(fps),
      '-i',
      join(framesDir, 'frame_%04d.png'),
      '-vf',
      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '18',
      targetMp4,
    ],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  if (enc.status !== 0) {
    throw new Error(`FFmpeg encode failed (${enc.status}): ${enc.stderr || enc.stdout}`);
  }
  return targetMp4;
}

function buildStandaloneFallbackResult(
  framesDir: string,
  fallbackReason: string,
  width: number,
  height: number,
  fps: number,
): BlenderCinemaResult {
  return {
    ok: true,
    requestedBackend: 'blender',
    activeBackend: 'standalone',
    fellBack: true,
    fallbackReason,
    framesDir,
    framePaths: [],
    mp4Path: null,
    width,
    height,
    fps,
    provenance: {
      schema: 'sakugra.blender_cinema_provenance.v1',
      studio: 'Sakugra Atelier',
      renderer: 'standalone_fallback',
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
    },
  };
}

/**
 * Render a deterministic 60fps Workbench/MatCap turntable or camera-cut stage using headless Blender 5.3.
 * Gracefully falls back to `'standalone'` (with `fellBack: true`, zero exceptions) if Blender is absent.
 */
export function renderBlenderHeadlessTurntableOrStage(opts: BlenderCinemaOptions): BlenderCinemaResult {
  const outDir = resolve(opts.outDir);
  const framesDir = join(outDir, 'frames');
  const width = Math.max(64, Math.round(opts.width ?? 640));
  const height = Math.max(64, Math.round(opts.height ?? 360));
  const fps = Math.max(1, Math.round(opts.fps ?? 60));
  const frames = Math.max(1, Math.round(opts.frames ?? 6));
  const mode = opts.mode ?? 'turntable';
  mkdirSync(framesDir, { recursive: true });

  const engine: BlenderRenderEngine = opts.blenderEngine ?? 'workbench';
  const isCycles = engine === 'cycles_hip' || engine === 'cycles_cpu';
  const rendererProvenance: BlenderCinemaProvenance['renderer'] =
    engine === 'cycles_hip'
      ? 'blender_5_3_cycles_hip'
      : engine === 'cycles_cpu'
        ? 'blender_5_3_cycles_cpu'
        : 'blender_5_3_workbench';

  const scriptContent = isCycles
    ? buildBlenderCyclesScript({ engine, config: opts.cyclesConfig })
    : buildHeadlessBlenderScript();
  const scriptSha256 = createHash('sha256').update(scriptContent).digest('hex');

  const cachePlan = isCycles && opts.cacheDir
    ? tryFulfillCyclesFromCache(
        {
          outDir,
          glbPath: opts.glbPath,
          width,
          height,
          frames,
          mode,
          clayColor: opts.clayColor,
          engine,
          cyclesConfig: opts.cyclesConfig,
          cacheDir: opts.cacheDir,
          blenderPath: opts.blenderPath,
        },
        scriptSha256,
      )
    : null;

  if (cachePlan?.hit) {
    const ffmpegForCache = opts.encodeMp4
      ? (opts.ffmpegPath !== undefined ? opts.ffmpegPath : resolveFfmpegPath())
      : null;
    const mp4Path = opts.encodeMp4 && ffmpegForCache
      ? encodeFramesToMp4(ffmpegForCache, framesDir, outDir, mode, fps)
      : null;
    return {
      ok: true,
      requestedBackend: 'blender',
      activeBackend: 'blender',
      fellBack: false,
      fallbackReason: null,
      framesDir,
      framePaths: cachePlan.framePaths,
      mp4Path,
      width,
      height,
      fps,
      provenance: {
        schema: 'sakugra.blender_cinema_provenance.v1',
        studio: 'Sakugra Atelier',
        renderer: rendererProvenance,
        ai_generated_pixels: 0,
        ai_generated_samples: 0,
        diffusion_weights_loaded: false,
      },
      cacheHits: cachePlan.cacheHits,
      cacheMisses: 0,
    };
  }

  const avail = probeHostRenderAvailability();
  const customAvailability: HostRenderAvailability = {
    blenderPath: opts.blenderPath !== undefined ? opts.blenderPath : avail.blenderPath,
    godotPath: avail.godotPath,
    ffmpegPath: opts.ffmpegPath !== undefined ? opts.ffmpegPath : avail.ffmpegPath,
  };
  const resolved = resolveTargetRenderBackend('blender', customAvailability);
  if (resolved.fellBack || !resolved.executablePath) {
    return buildStandaloneFallbackResult(framesDir, resolved.reason, width, height, fps);
  }

  const health = probeBlenderHealth(resolved.executablePath);
  if (!health.ok) {
    const fallbackReason = health.missingSharedLib
      ? `blender-shared-lib-missing:${health.missingSharedLib}`
      : `blender-health-check-failed:${health.error ?? 'unknown'}`;
    return buildStandaloneFallbackResult(framesDir, fallbackReason, width, height, fps);
  }

  const scriptPath = join(outDir, 'sakugra_headless_cinema.py');
  const jobPath = join(outDir, 'blender_cinema_job.json');
  const jobPayload = isCycles
    ? {
        glbPath: opts.glbPath ? resolve(opts.glbPath) : null,
        framesDir,
        width,
        height,
        frames,
        mode,
        clayColor: opts.clayColor ?? [0.76, 0.66, 0.56],
        engine,
        cyclesConfig: normalizeCyclesPassConfig(opts.cyclesConfig),
        ...(cachePlan ? { frame_cache_map: cachePlan.frameCacheMap } : {}),
      }
    : {
        glbPath: opts.glbPath ? resolve(opts.glbPath) : null,
        framesDir,
        width,
        height,
        frames,
        mode,
        clayColor: opts.clayColor ?? [0.76, 0.66, 0.56],
      };
  writeFileSync(scriptPath, scriptContent, 'utf8');
  writeFileSync(jobPath, `${JSON.stringify(jobPayload, null, 2)}\n`, 'utf8');

  const run = spawnSync(
    resolved.executablePath,
    ['-b', '--factory-startup', '--python', scriptPath, '--', jobPath],
    {
      encoding: 'utf8',
      env: buildBlenderSpawnEnv(process.env, resolved.executablePath),
      timeout: 120_000,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (run.status !== 0) {
    throw new Error(`Headless Blender 5.3 render failed (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(-600)}`);
  }

  const framePaths = readdirSync(framesDir)
    .filter((f) => /^frame_\d+\.png$/.test(f))
    .sort()
    .map((f) => join(framesDir, f));
  if (framePaths.length < frames) {
    throw new Error(`Headless Blender 5.3 produced ${framePaths.length}/${frames} frames in ${framesDir}`);
  }
  const dims = readPngHeaderSize(framePaths[0]);
  if (!dims || dims[0] !== width || dims[1] !== height) {
    throw new Error(`Rendered PNG size mismatch: expected ${width}x${height}, got ${dims ? `${dims[0]}x${dims[1]}` : 'invalid PNG'}`);
  }

  let cacheHits: number | undefined;
  let cacheMisses: number | undefined;
  if (isCycles) {
    const manifestPath = join(outDir, 'cycles_passes_manifest.json');
    if (existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
          cache_hits?: unknown;
          cache_misses?: unknown;
        };
        if (typeof parsed.cache_hits === 'number') cacheHits = parsed.cache_hits;
        if (typeof parsed.cache_misses === 'number') cacheMisses = parsed.cache_misses;
      } catch {
        // Ignore malformed manifest when reading optional cache metrics.
      }
    }
  }

  const mp4Path = opts.encodeMp4 && customAvailability.ffmpegPath
    ? encodeFramesToMp4(customAvailability.ffmpegPath, framesDir, outDir, mode, fps)
    : null;

  return {
    ok: true,
    requestedBackend: 'blender',
    activeBackend: 'blender',
    fellBack: false,
    fallbackReason: null,
    framesDir,
    framePaths,
    mp4Path,
    width,
    height,
    fps,
    provenance: {
      schema: 'sakugra.blender_cinema_provenance.v1',
      studio: 'Sakugra Atelier',
      renderer: rendererProvenance,
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
    },
    ...(cacheHits !== undefined ? { cacheHits } : {}),
    ...(cacheMisses !== undefined ? { cacheMisses } : {}),
  };
}

/** Canonical alias for `renderBlenderHeadlessTurntableOrStage`. */
export const runBlenderCinema = renderBlenderHeadlessTurntableOrStage;
