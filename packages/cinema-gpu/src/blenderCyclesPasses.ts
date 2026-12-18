/**
 * Blender 5.3 Cycles Multi-Pass G-Buffer Bridge & Health Diagnostics (`blenderCyclesPasses.ts`).
 *
 * Emits deterministic headless Cycles HIP/CPU Python scripts with locked seeds, glass/caustic
 * bounce budgets, ViewLayer passes, and Compositor `CompositorNodeOutputFile` G-buffer wiring,
 * plus shared-library-aware `blender --version` health parsing.
 *
 * Node-only module (`ai_generated_pixels: 0`, `diffusion_weights_loaded: false`).
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type BlenderRenderEngine = 'workbench' | 'cycles_hip' | 'cycles_cpu';

export type BlenderCyclesPassName =
  | 'combined'
  | 'depth'
  | 'normal'
  | 'object_index'
  | 'transmission';

export interface BlenderCyclesPassConfig {
  readonly samples: number;
  readonly seed: number;
  readonly useDenoise: boolean;
  /** Disable AMD HIP-RT hardware raytracing by default (`false`) to avoid RDNA 4 `GFX1201` memory faults. */
  readonly useHiprt?: boolean;
  readonly maxBounces: number;
  readonly transmissionBounces: number;
  readonly volumeBounces: number;
  readonly passes: readonly BlenderCyclesPassName[];
}

export interface BlenderHealthProbe {
  readonly ok: boolean;
  readonly blenderPath: string | null;
  readonly version: string | null;
  readonly error: string | null;
  readonly missingSharedLib: string | null;
}

export interface BuildBlenderCyclesScriptOptions {
  readonly engine?: BlenderRenderEngine;
  readonly config?: Partial<BlenderCyclesPassConfig>;
  readonly manifestName?: string;
}

export interface BlenderCyclesPassesOptions {
  readonly outDir: string;
  readonly glbPath?: string | null;
  readonly width?: number;
  readonly height?: number;
  readonly frames?: number;
  readonly mode?: 'turntable' | 'stage';
  readonly clayColor?: readonly [number, number, number];
  readonly engine?: 'cycles_hip' | 'cycles_cpu';
  readonly cyclesConfig?: Partial<BlenderCyclesPassConfig>;
  readonly cacheDir?: string;
  readonly manifestName?: string;
  readonly blenderPath?: string | null;
}

export interface CyclesFrameCacheKeyInput {
  readonly engine: BlenderRenderEngine;
  readonly width: number;
  readonly height: number;
  readonly mode: 'turntable' | 'stage';
  readonly clayColor: readonly [number, number, number];
  readonly glbIdentity: string | null;
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly rotationEuler?: readonly [number, number, number];
  readonly cyclesConfig?: Partial<BlenderCyclesPassConfig>;
  readonly scriptSha256: string;
}

export interface CyclesFrameCacheEntry {
  readonly key: string;
  readonly dir: string;
}

export interface CyclesCacheFulfillmentResult {
  readonly hit: boolean;
  readonly framesDir: string;
  readonly passesDir: string;
  readonly manifestPath: string;
  readonly framePaths: readonly string[];
  readonly frameCacheMap: Readonly<Record<string, CyclesFrameCacheEntry>>;
  readonly cacheHits: number;
  readonly cacheMisses: number;
}

export const ALL_CYCLES_PASSES: readonly BlenderCyclesPassName[] = [
  'combined',
  'depth',
  'normal',
  'object_index',
  'transmission',
];

export const DEFAULT_CYCLES_PASS_CONFIG: BlenderCyclesPassConfig = {
  samples: 64,
  seed: 1337,
  useDenoise: false,
  useHiprt: false,
  maxBounces: 12,
  transmissionBounces: 12,
  volumeBounces: 2,
  passes: ALL_CYCLES_PASSES,
};

const VALID_PASS_SET = new Set<string>(ALL_CYCLES_PASSES);

/** Normalize partial Cycles config into deterministic, bounded settings. */
export function normalizeCyclesPassConfig(
  partial?: Partial<BlenderCyclesPassConfig>,
): BlenderCyclesPassConfig {
  const rawPasses = partial?.passes ?? DEFAULT_CYCLES_PASS_CONFIG.passes;
  const deduped: BlenderCyclesPassName[] = [];
  for (const p of rawPasses) {
    if (VALID_PASS_SET.has(p) && !deduped.includes(p)) {
      deduped.push(p);
    }
  }
  return {
    samples: Math.max(1, Math.round(partial?.samples ?? DEFAULT_CYCLES_PASS_CONFIG.samples)),
    seed: Math.trunc(partial?.seed ?? DEFAULT_CYCLES_PASS_CONFIG.seed),
    useDenoise: partial?.useDenoise ?? DEFAULT_CYCLES_PASS_CONFIG.useDenoise,
    useHiprt: partial?.useHiprt ?? false,
    maxBounces: Math.max(1, Math.round(partial?.maxBounces ?? DEFAULT_CYCLES_PASS_CONFIG.maxBounces)),
    transmissionBounces: Math.max(
      0,
      Math.round(partial?.transmissionBounces ?? DEFAULT_CYCLES_PASS_CONFIG.transmissionBounces),
    ),
    volumeBounces: Math.max(0, Math.round(partial?.volumeBounces ?? DEFAULT_CYCLES_PASS_CONFIG.volumeBounces)),
    passes: deduped.length > 0 ? deduped : ['combined'],
  };
}

/**
 * Parse `blender --version` output, detecting broken dynamic linker dependencies
 * (such as `libhiprt0300264.so: cannot open shared object file`) into an actionable probe.
 */
export function parseBlenderHealthOutput(
  status: number | null,
  stdout: string,
  stderr: string,
  blenderPath: string | null = null,
): BlenderHealthProbe {
  const out = stdout ?? '';
  const err = stderr ?? '';
  const combined = `${err}\n${out}`.trim();

  const sharedLibPatterns: readonly RegExp[] = [
    /error while loading shared libraries:\s*([^\s:]+)\s*:\s*cannot open shared object file/i,
    /([^\s/:]+\.so(?:\.\d+)*)\s*:\s*cannot open shared object file/i,
    /Library not loaded:\s*([^\s\n]+)/i,
    /The code execution cannot proceed because ([^\s]+\.dll) was not found/i,
  ];
  for (const pat of sharedLibPatterns) {
    const match = combined.match(pat);
    if (match?.[1]) {
      const missingSharedLib = match[1].trim();
      return {
        ok: false,
        blenderPath,
        version: null,
        missingSharedLib,
        error: `Blender failed to load shared library ${missingSharedLib}: ${combined.slice(0, 260)}`,
      };
    }
  }

  const versionMatch = out.match(/Blender\s+(\d+\.\d+(?:\.\d+)?)/i);
  if (status === 0 && versionMatch?.[1]) {
    return {
      ok: true,
      blenderPath,
      version: versionMatch[1],
      error: null,
      missingSharedLib: null,
    };
  }

  const detail = combined.slice(0, 300) || `Blender exited with status ${status ?? 'null'}`;
  return {
    ok: false,
    blenderPath,
    version: versionMatch?.[1] ?? null,
    error: status === 0 ? `Unrecognized Blender --version output: ${detail}` : detail,
    missingSharedLib: null,
  };
}

/**
 * Build a deterministic headless Blender 5.3 Python script for Cycles (`cycles_hip` or `cycles_cpu`).
 * Configures ViewLayer passes, Compositor `CompositorNodeOutputFile` G-buffer outputs,
 * locked seed, glass refraction/caustic bounce counts, and Zero-AI provenance manifest.
 */
export function buildBlenderCyclesScript(opts: BuildBlenderCyclesScriptOptions = {}): string {
  const engine: 'cycles_hip' | 'cycles_cpu' =
    opts.engine === 'cycles_cpu' ? 'cycles_cpu' : 'cycles_hip';
  const cfg = normalizeCyclesPassConfig(opts.config);
  const manifestName = opts.manifestName ?? 'cycles_passes_manifest.json';
  const pyDenoise = cfg.useDenoise ? 'True' : 'False';
  const passesJson = JSON.stringify(cfg.passes);
  const manifestNameJson = JSON.stringify(manifestName);

  return [
    'import json, math, os, shutil, sys',
    'import bpy',
    'from mathutils import Vector',
    '',
    'job = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))',
    'for ob in list(bpy.data.objects):',
    '    bpy.data.objects.remove(ob, do_unlink=True)',
    '',
    'scn = bpy.context.scene',
    'scn.render.engine = "CYCLES"',
    `requested_engine = job.get("engine", ${JSON.stringify(engine)})`,
    'cycles_cfg = job.get("cyclesConfig", {})',
    '',
    'active_device = "CPU"',
    'if requested_engine == "cycles_hip":',
    '    try:',
    '        prefs = bpy.context.preferences.addons["cycles"].preferences',
    '        prefs.compute_device_type = "HIP"',
    '        prefs.get_devices()',
    '        hip_devices = [d for d in prefs.devices if getattr(d, "type", "") == "HIP"]',
    '        if hip_devices:',
    '            for d in prefs.devices:',
    '                d.use = (getattr(d, "type", "") == "HIP")',
    `            if hasattr(prefs, "use_hiprt"):`,
    `                prefs.use_hiprt = bool(cycles_cfg.get("useHiprt", ${cfg.useHiprt ? 'True' : 'False'}))`,
    '            scn.cycles.device = "GPU"',
    '            active_device = "HIP"',
    '        else:',
    '            scn.cycles.device = "CPU"',
    '            active_device = "CPU"',
    '    except Exception:',
    '        scn.cycles.device = "CPU"',
    '        active_device = "CPU"',
    'else:',
    '    scn.cycles.device = "CPU"',
    '    active_device = "CPU"',
    '',
    `scn.cycles.seed = int(cycles_cfg.get("seed", ${cfg.seed}))`,
    'scn.cycles.use_animated_seed = False',
    `scn.cycles.samples = max(1, int(cycles_cfg.get("samples", ${cfg.samples})))`,
    `scn.cycles.use_denoising = bool(cycles_cfg.get("useDenoise", ${pyDenoise}))`,
    `scn.cycles.max_bounces = max(1, int(cycles_cfg.get("maxBounces", ${cfg.maxBounces})))`,
    `scn.cycles.transmission_bounces = max(0, int(cycles_cfg.get("transmissionBounces", ${cfg.transmissionBounces})))`,
    `scn.cycles.volume_bounces = max(0, int(cycles_cfg.get("volumeBounces", ${cfg.volumeBounces})))`,
    'scn.cycles.caustics_reflective = True',
    'scn.cycles.caustics_refractive = True',
    '',
    `enabled_passes = list(cycles_cfg.get("passes", ${passesJson}))`,
    'vl = bpy.context.view_layer',
    'vl.use_pass_combined = ("combined" in enabled_passes)',
    'vl.use_pass_z = ("depth" in enabled_passes)',
    'vl.use_pass_normal = ("normal" in enabled_passes)',
    'vl.use_pass_object_index = ("object_index" in enabled_passes)',
    'vl.use_pass_transmission_direct = ("transmission" in enabled_passes)',
    '',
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
    'for idx, obj in enumerate(imported):',
    '    obj.pass_index = idx + 1',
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
    'for lname, loc, energy in [("KeyLight", (span * 1.8, -span * 1.5, span * 1.4), 120.0), ("RimLight", (-span * 1.4, span * 1.6, span * 1.2), 80.0)]:',
    '    ld = bpy.data.lights.new(lname, type="AREA")',
    '    ld.energy = energy',
    '    ld.size = max(0.5, span * 0.8)',
    '    lo = bpy.data.objects.new(lname, ld)',
    '    scn.collection.objects.link(lo)',
    '    lo.location = center + Vector(loc)',
    '    lo.rotation_euler = (center - lo.location).normalized().to_track_quat("-Z", "Y").to_euler()',
    '',
    'cd = bpy.data.cameras.new("SakugraCam")',
    'cd.lens = 50.0',
    'cam = bpy.data.objects.new("SakugraCam", cd)',
    'scn.collection.objects.link(cam)',
    'scn.camera = cam',
    'cam.location = center + Vector((0.0, -span * 1.9, span * 0.22))',
    'cam.rotation_euler = (center - cam.location).normalized().to_track_quat("-Z", "Y").to_euler()',
    '',
    'frames_dir = job["framesDir"]',
    'os.makedirs(frames_dir, exist_ok=True)',
    'passes_dir = os.path.join(os.path.dirname(frames_dir), "passes")',
    'os.makedirs(passes_dir, exist_ok=True)',
    '',
    'try:',
    '    scn.use_nodes = True',
    'except Exception:',
    '    pass',
    'tree = getattr(scn, "node_tree", None) or getattr(scn, "compositing_node_group", None)',
    'if tree is not None:',
    '    tree.nodes.clear()',
    '    rl = tree.nodes.new(type="CompositorNodeRLayers")',
    '    rl.location = (-320, 0)',
    '    out_node = tree.nodes.new(type="CompositorNodeOutputFile")',
    '    out_node.location = (240, 0)',
    '    out_node.base_path = passes_dir',
    '    if hasattr(out_node, "format"):',
    '        out_node.format.file_format = "PNG"',
    '    pass_socket_map = [',
    '        ("combined", "Image", "combined_"),',
    '        ("depth", "Depth", "depth_"),',
    '        ("normal", "Normal", "normal_"),',
    '        ("object_index", "IndexOB", "object_index_"),',
    '        ("transmission", "TransDir", "transmission_"),',
    '    ]',
    '    if hasattr(out_node, "file_slots"):',
    '        out_node.file_slots.clear()',
    '        for pass_id, sock_name, prefix in pass_socket_map:',
    '            if pass_id in enabled_passes and sock_name in rl.outputs:',
    '                slot = out_node.file_slots.new(prefix)',
    '                slot.path = os.path.join(pass_id, prefix)',
    '                tree.links.new(rl.outputs[sock_name], out_node.inputs[-1])',
    '',
    'n_frames = max(1, int(job["frames"]))',
    'mode = job.get("mode", "turntable")',
    'frame_cache_map = job.get("frame_cache_map") or {}',
    'cache_hits = 0',
    'cache_misses = 0',
    '',
    'def _link_or_copy(src_path, dst_path):',
    '    os.makedirs(os.path.dirname(dst_path), exist_ok=True)',
    '    if os.path.lexists(dst_path):',
    '        os.unlink(dst_path)',
    '    try:',
    '        os.link(src_path, dst_path)',
    '    except OSError:',
    '        shutil.copy2(src_path, dst_path)',
    '',
    'def _atomic_populate(src_path, dst_path):',
    '    dst_parent = os.path.dirname(dst_path)',
    '    os.makedirs(dst_parent, exist_ok=True)',
    '    tmp_path = os.path.join(dst_parent, f".tmp.{os.getpid()}.{os.path.basename(dst_path)}")',
    '    if os.path.lexists(tmp_path):',
    '        os.unlink(tmp_path)',
    '    try:',
    '        try:',
    '            os.link(src_path, tmp_path)',
    '        except OSError:',
    '            shutil.copy2(src_path, tmp_path)',
    '        os.replace(tmp_path, dst_path)',
    '    except Exception:',
    '        if os.path.lexists(tmp_path):',
    '            try:',
    '                os.unlink(tmp_path)',
    '            except OSError:',
    '                pass',
    '        raise',
    '',
    'for k in range(n_frames):',
    '    target_frame = os.path.join(frames_dir, f"frame_{k:04d}.png")',
    '    cache_entry = frame_cache_map.get(str(k))',
    '    cache_entry_dir = cache_entry.get("dir") if isinstance(cache_entry, dict) else None',
    '    if cache_entry_dir:',
    '        cached_frame = os.path.join(cache_entry_dir, "frame.png")',
    '        cached_passes = [',
    '            (pass_id, os.path.join(cache_entry_dir, "passes", f"{pass_id}.png"))',
    '            for pass_id in enabled_passes',
    '        ]',
    '        if os.path.isfile(cached_frame) and all(os.path.isfile(p) for _, p in cached_passes):',
    '            _link_or_copy(cached_frame, target_frame)',
    '            for pass_id, cached_pass_path in cached_passes:',
    '                target_pass = os.path.join(passes_dir, pass_id, f"{pass_id}_{k:04d}.png")',
    '                _link_or_copy(cached_pass_path, target_pass)',
    '            cache_hits += 1',
    '            continue',
    '',
    '    cache_misses += 1',
    '    scn.frame_set(k)',
    '    t = k / max(n_frames, 1)',
    '    if mode == "stage":',
    '        piv.rotation_euler = (0.0, 0.0, math.radians(-18.0 + 36.0 * t))',
    '    else:',
    '        piv.rotation_euler = (0.0, 0.0, 2.0 * math.pi * t)',
    '    scn.render.filepath = target_frame',
    '    bpy.ops.render.render(write_still=True)',
    '    if cache_entry_dir and os.path.isfile(target_frame):',
    '        _atomic_populate(target_frame, os.path.join(cache_entry_dir, "frame.png"))',
    '        for pass_id in enabled_passes:',
    '            target_pass = os.path.join(passes_dir, pass_id, f"{pass_id}_{k:04d}.png")',
    '            if os.path.isfile(target_pass):',
    '                _atomic_populate(target_pass, os.path.join(cache_entry_dir, "passes", f"{pass_id}.png"))',
    '',
    'manifest = {',
    '    "schema": "sakugra.blender_cycles_manifest.v1",',
    '    "studio": "Sakugra Atelier",',
    '    "engine": requested_engine,',
    '    "active_device": active_device,',
    '    "seed": int(scn.cycles.seed),',
    '    "samples": int(scn.cycles.samples),',
    '    "use_denoise": bool(scn.cycles.use_denoising),',
    '    "bounces": {',
    '        "max_bounces": int(scn.cycles.max_bounces),',
    '        "transmission_bounces": int(scn.cycles.transmission_bounces),',
    '        "volume_bounces": int(scn.cycles.volume_bounces),',
    '    },',
    '    "passes": enabled_passes,',
    '    "passes_dir": passes_dir,',
    '    "frames": n_frames,',
    '    "cache_hits": cache_hits,',
    '    "cache_misses": cache_misses,',
    '    "ai_generated_pixels": 0,',
    '    "ai_generated_samples": 0,',
    '    "diffusion_weights_loaded": False,',
    '}',
    `manifest_path = os.path.join(os.path.dirname(frames_dir), ${manifestNameJson})`,
    'with open(manifest_path, "w", encoding="utf-8") as fh:',
    '    json.dump(manifest, fh, indent=2)',
    'print(f"SAKUGRA_BLENDER_CYCLES_DONE {active_device} {n_frames}", flush=True)',
    '',
  ].join('\n');
}

/** Compute deterministic pivot rotation Euler angles `(rx, ry, rz)` for Cycles frame `k`. */
export function computeCyclesFrameRotationEuler(
  frameIndex: number,
  totalFrames: number,
  mode: 'turntable' | 'stage' = 'turntable',
): readonly [number, number, number] {
  const denom = Math.max(1, Math.trunc(totalFrames));
  const t = Math.max(0, Math.trunc(frameIndex)) / denom;
  if (mode === 'stage') {
    const deg = -18.0 + 36.0 * t;
    return [0, 0, (deg * Math.PI) / 180];
  }
  return [0, 0, 2.0 * Math.PI * t];
}

/** Resolve a deterministic GLB identity token (`sha256` for files <= 64 MiB, else path+size+mtimeMs). */
export function computeGlbIdentity(glbPath?: string | null): string | null {
  if (!glbPath) return null;
  const abs = resolve(glbPath);
  if (!existsSync(abs)) return `missing:${abs}`;
  const st = statSync(abs);
  if (st.isFile() && st.size <= 64 * 1024 * 1024) {
    const digest = createHash('sha256').update(readFileSync(abs)).digest('hex');
    return `sha256:${digest}`;
  }
  return `stat:${abs}:${st.size}:${Math.trunc(st.mtimeMs)}`;
}

/**
 * Pure helper computing a deterministic per-frame SHA-256 cache key from all Cycles
 * render parameters, GLB identity, rotation Euler angles, and script digest.
 */
export function computeCyclesFrameCacheKey(input: CyclesFrameCacheKeyInput): string {
  const cfg = normalizeCyclesPassConfig(input.cyclesConfig);
  const totalFrames = Math.max(1, Math.trunc(input.totalFrames));
  const frameIndex = Math.max(0, Math.trunc(input.frameIndex));
  const euler = input.rotationEuler ?? computeCyclesFrameRotationEuler(frameIndex, totalFrames, input.mode);
  const normNum = (v: number): number => (v === 0 ? 0 : v);
  const payload = {
    engine: input.engine,
    width: Math.max(64, Math.round(input.width)),
    height: Math.max(64, Math.round(input.height)),
    mode: input.mode,
    clayColor: [
      normNum(Number(input.clayColor[0])),
      normNum(Number(input.clayColor[1])),
      normNum(Number(input.clayColor[2])),
    ],
    glbIdentity: input.glbIdentity ?? null,
    frameIndex,
    totalFrames,
    rotationEuler: [normNum(euler[0]), normNum(euler[1]), normNum(euler[2])],
    cyclesConfig: {
      seed: cfg.seed,
      samples: cfg.samples,
      useDenoise: cfg.useDenoise,
      maxBounces: cfg.maxBounces,
      transmissionBounces: cfg.transmissionBounces,
      volumeBounces: cfg.volumeBounces,
      passes: [...cfg.passes].sort(),
    },
    scriptSha256: input.scriptSha256,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function linkOrCopyFile(srcPath: string, dstPath: string): void {
  mkdirSync(dirname(dstPath), { recursive: true });
  rmSync(dstPath, { force: true });
  try {
    linkSync(srcPath, dstPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES') {
      copyFileSync(srcPath, dstPath);
      return;
    }
    throw err;
  }
}

/**
 * Check incremental frame cache before spawning Blender.
 * On 100% cache hit, hardlinks (`linkSync`, fallback `copyFileSync` on `EXDEV`) all beauty
 * frames and enabled passes into `outDir/frames/` + `outDir/passes/` and emits the manifest.
 */
export function tryFulfillCyclesFromCache(
  opts: BlenderCyclesPassesOptions,
  scriptSha256: string,
): CyclesCacheFulfillmentResult {
  const outDir = resolve(opts.outDir);
  const framesDir = join(outDir, 'frames');
  const passesDir = join(outDir, 'passes');
  const manifestName = opts.manifestName ?? 'cycles_passes_manifest.json';
  const manifestPath = join(outDir, manifestName);

  const totalFrames = Math.max(1, Math.round(opts.frames ?? 6));
  if (!opts.cacheDir) {
    return {
      hit: false,
      framesDir,
      passesDir,
      manifestPath,
      framePaths: [],
      frameCacheMap: {},
      cacheHits: 0,
      cacheMisses: totalFrames,
    };
  }

  const engine: 'cycles_hip' | 'cycles_cpu' =
    opts.engine === 'cycles_cpu' ? 'cycles_cpu' : 'cycles_hip';
  const width = Math.max(64, Math.round(opts.width ?? 640));
  const height = Math.max(64, Math.round(opts.height ?? 360));
  const mode = opts.mode ?? 'turntable';
  const clayColor: readonly [number, number, number] = opts.clayColor ?? [0.76, 0.66, 0.56];
  const cfg = normalizeCyclesPassConfig(opts.cyclesConfig);
  const glbIdentity = computeGlbIdentity(opts.glbPath);
  const cacheRoot = resolve(opts.cacheDir);

  const frameCacheMap: Record<string, CyclesFrameCacheEntry> = {};
  let allHit = true;

  for (let k = 0; k < totalFrames; k += 1) {
    const key = computeCyclesFrameCacheKey({
      engine,
      width,
      height,
      mode,
      clayColor,
      glbIdentity,
      frameIndex: k,
      totalFrames,
      cyclesConfig: cfg,
      scriptSha256,
    });
    const entryDir = join(cacheRoot, key);
    frameCacheMap[String(k)] = { key, dir: entryDir };

    const cachedBeauty = join(entryDir, 'frame.png');
    if (!existsSync(cachedBeauty)) {
      allHit = false;
      continue;
    }
    for (const passId of cfg.passes) {
      if (!existsSync(join(entryDir, 'passes', `${passId}.png`))) {
        allHit = false;
        break;
      }
    }
  }

  if (!allHit) {
    return {
      hit: false,
      framesDir,
      passesDir,
      manifestPath,
      framePaths: [],
      frameCacheMap,
      cacheHits: 0,
      cacheMisses: totalFrames,
    };
  }

  mkdirSync(framesDir, { recursive: true });
  mkdirSync(passesDir, { recursive: true });
  const framePaths: string[] = [];

  for (let k = 0; k < totalFrames; k += 1) {
    const pad = String(k).padStart(4, '0');
    const entryDir = frameCacheMap[String(k)].dir;
    const dstBeauty = join(framesDir, `frame_${pad}.png`);
    linkOrCopyFile(join(entryDir, 'frame.png'), dstBeauty);
    framePaths.push(dstBeauty);

    for (const passId of cfg.passes) {
      const srcPass = join(entryDir, 'passes', `${passId}.png`);
      const dstPass = join(passesDir, passId, `${passId}_${pad}.png`);
      linkOrCopyFile(srcPass, dstPass);
    }
  }

  const manifest = {
    schema: 'sakugra.blender_cycles_manifest.v1',
    studio: 'Sakugra Atelier',
    engine,
    active_device: 'CACHE',
    seed: cfg.seed,
    samples: cfg.samples,
    use_denoise: cfg.useDenoise,
    bounces: {
      max_bounces: cfg.maxBounces,
      transmission_bounces: cfg.transmissionBounces,
      volume_bounces: cfg.volumeBounces,
    },
    passes: cfg.passes,
    passes_dir: passesDir,
    frames: totalFrames,
    cache_hits: totalFrames,
    cache_misses: 0,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
    diffusion_weights_loaded: false,
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    hit: true,
    framesDir,
    passesDir,
    manifestPath,
    framePaths,
    frameCacheMap,
    cacheHits: totalFrames,
    cacheMisses: 0,
  };
}
