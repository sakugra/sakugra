/**
 * Native Vulkan 1.4 Compute SDF Raytracer & Optical Dispersion Backend (`vulkanComputeBackend.ts`).
 *
 * Node-only bridge to `tools/vulkan-sdf-compute/bin/sakugra_vk_march` (`--probe`, single-frame,
 * and persistent-device `--batch` JSONL mode). Produces `CartridgeGbuffer`-compatible buffers
 * (`diffuseRgba`, `normalRgba`, `depth`, `partIds`) with Zero-AI provenance attestation.
 * Degrades gracefully with `{ ok: false, fallbackReason }` when binary or Vulkan device is absent.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '@sakugra/contracts';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const UNIFORM_FLOAT_COUNT = 64;
const POSTFX_FLOAT_COUNT = 16;
const REQUIRED_POSTFX_SPVS = [
  'postfx_extract_crt.spv',
  'postfx_blur_sep.spv',
  'postfx_composite_ascii.spv',
] as const;

export interface VulkanZeroAiAttestation {
  readonly ai_generated_pixels: 0;
  readonly ai_generated_samples: 0;
  readonly diffusion_weights_loaded: false;
  readonly cloud_compute_usd: 0;
  readonly deterministic_reproducible: true;
}

export interface VulkanComputeProvenance {
  readonly schema: 'sakugra.vulkan_compute_provenance.v1';
  readonly studio: 'Sakugra Atelier';
  readonly renderer: 'vulkan_1_4_sdf_compute' | 'unavailable_fallback';
  readonly deviceName: string | null;
  readonly apiVersion: string | null;
  readonly computeQueueFamily: number | null;
  readonly shaderName: string;
  readonly shaderSha256: string | null;
  readonly zero_ai_attestation: VulkanZeroAiAttestation;
}

export interface VulkanProbeResult {
  readonly ok: boolean;
  readonly runnerPath: string | null;
  readonly deviceName: string | null;
  readonly apiVersion: string | null;
  readonly computeQueueFamily: number | null;
  readonly fallbackReason: string | null;
}

export interface VulkanUniformInput {
  readonly frame?: number;
  readonly startFrame?: number;
  readonly fps?: number;
  readonly bpm?: number;
  readonly kick?: number;
  readonly bass?: number;
  readonly rms?: number;
  readonly foldAmount?: number;
  readonly dispersionStrength?: number;
  readonly portalTwist?: number;
  readonly cameraYaw?: number;
  readonly cameraPitch?: number;
  readonly cameraZoom?: number;
  readonly exposure?: number;
  readonly mid?: number;
  readonly high?: number;
  readonly causticIntensity?: number;
  readonly beamIntensity?: number;
  readonly waterRippleAmp?: number;
  readonly seed?: number;
  readonly crystalSpin?: number;
  readonly monolithScale?: number;
  readonly custom?: readonly number[];
}

/**
 * 16-float (64-byte std140) GPU post-FX parameter contract matching
 * `sakugra_vk_march.cpp` and `postfx_{extract_crt,blur_sep,composite_ascii}.comp`:
 *
 *   [0]  crtPartId          (>= 0 composites overlay onto matching partId; < 0 disables, default -1)
 *   [1]  overlayW           (width in px of raw RGBA8 overlay; 0 disables, default 0)
 *   [2]  overlayH           (height in px of raw RGBA8 overlay; 0 disables, default 0)
 *   [3]  dofStrength        (Depth-of-Field bokeh mix [0..1], default 0)
 *   [4]  dofFocusDepth      (focus plane depth in world units, default 4.5)
 *   [5]  halationStrength   (35mm halation + temporal trail bloom multiplier, default 0)
 *   [6]  anamorphicStrength (horizontal anamorphic streak multiplier, default 0)
 *   [7]  chromAbPx          (radial chromatic aberration max pixel shift, default 0)
 *   [8]  asciiStrength      (edge-directed Sobel depth/normal ASCII overlay strength, default 0)
 *   [9]  trailDecay         (temporal highlight trail persistence [0..0.99], default 0.48)
 *   [10] clearTrail         (> 0.5 resets persistent trail on shot cuts, default 0)
 *   [11] tapeGlitchAmt      (optional CRT horizontal sync wobble [0..1], default 0)
 *   [12] warmth             (0 = nocturnal cool cyan/mint, 1 = golden meadow tint, default 0)
 *   [13] timeSec            (frame time in seconds for deterministic CRT glitch phase, default 0)
 *   [14] highlightThreshold (luminance threshold for highlight extraction, default 0.62)
 *   [15] dofCocSlope        (depth CoC ramp slope, default 0.42)
 */
export interface VulkanPostFxParams {
  readonly crtPartId?: number;
  readonly overlayW?: number;
  readonly overlayH?: number;
  readonly dofStrength?: number;
  readonly dofFocusDepth?: number;
  readonly halationStrength?: number;
  readonly anamorphicStrength?: number;
  readonly chromAbPx?: number;
  readonly asciiStrength?: number;
  readonly trailDecay?: number;
  readonly clearTrail?: boolean | number;
  readonly tapeGlitchAmt?: number;
  readonly warmth?: number;
  readonly timeSec?: number;
  readonly highlightThreshold?: number;
  readonly dofCocSlope?: number;
}

export interface VulkanRenderFrameOptions {
  readonly width: number;
  readonly height: number;
  readonly uniforms?: VulkanUniformInput;
  readonly shaderName?: string;
  readonly shaderPath?: string | null;
  readonly runnerPath?: string | null;
  readonly repoRoot?: string;
  readonly outDir?: string;
  readonly keepRawFiles?: boolean;
  readonly postfxDir?: string | null;
  readonly postfx?: VulkanPostFxParams | readonly number[];
  readonly overlayRawPath?: string;
  readonly noGbufferWrite?: boolean;
}

export interface VulkanRenderFrameResult {
  readonly ok: boolean;
  readonly fallbackReason: string | null;
  readonly width: number;
  readonly height: number;
  readonly diffuseRgba: Uint8Array;
  readonly normalRgba: Uint8Array;
  readonly depth: Float32Array;
  readonly partIds: Uint8Array;
  readonly finalRgba?: Uint8Array;
  readonly finalRawPath?: string;
  readonly provenance: VulkanComputeProvenance;
}

export interface VulkanBatchFrameRequest {
  readonly width?: number;
  readonly height?: number;
  readonly uniforms?: VulkanUniformInput;
  readonly postfx?: VulkanPostFxParams | readonly number[];
  readonly overlayRawPath?: string;
  readonly outPrefix?: string;
}

export type VulkanSdfBatchFrame = VulkanBatchFrameRequest;

export interface VulkanRenderBatchOptions {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly VulkanBatchFrameRequest[];
  readonly shaderName?: string;
  readonly shaderPath?: string | null;
  readonly runnerPath?: string | null;
  readonly repoRoot?: string;
  readonly outDir?: string;
  readonly keepRawFiles?: boolean;
  readonly postfxDir?: string | null;
  readonly postfx?: VulkanPostFxParams | readonly number[];
  readonly noGbufferWrite?: boolean;
}

export interface VulkanPostFxBatchOptions extends VulkanRenderBatchOptions {
  readonly postfxDir?: string | null;
  readonly postfx?: VulkanPostFxParams | readonly number[];
  readonly noGbufferWrite?: boolean;
}

export interface VulkanRenderBatchResult {
  readonly ok: boolean;
  readonly fallbackReason: string | null;
  readonly frames: readonly VulkanRenderFrameResult[];
  readonly provenance: VulkanComputeProvenance;
}

const ZERO_AI_ATTESTATION: VulkanZeroAiAttestation = {
  ai_generated_pixels: 0,
  ai_generated_samples: 0,
  diffusion_weights_loaded: false,
  cloud_compute_usd: 0,
  deterministic_reproducible: true,
};

function makeProvenance(
  renderer: VulkanComputeProvenance['renderer'],
  shaderName: string,
  shaderSha256: string | null,
  probe?: VulkanProbeResult,
): VulkanComputeProvenance {
  return {
    schema: 'sakugra.vulkan_compute_provenance.v1',
    studio: 'Sakugra Atelier',
    renderer,
    deviceName: probe?.deviceName ?? null,
    apiVersion: probe?.apiVersion ?? null,
    computeQueueFamily: probe?.computeQueueFamily ?? null,
    shaderName,
    shaderSha256,
    zero_ai_attestation: ZERO_AI_ATTESTATION,
  };
}

function emptyFrameResult(
  width: number,
  height: number,
  fallbackReason: string,
  provenance: VulkanComputeProvenance,
): VulkanRenderFrameResult {
  return {
    ok: false,
    fallbackReason,
    width,
    height,
    diffuseRgba: new Uint8Array(0),
    normalRgba: new Uint8Array(0),
    depth: new Float32Array(0),
    partIds: new Uint8Array(0),
    provenance,
  };
}

/** Resolve the native `sakugra_vk_march` binary path, or null if not built/installed. */
export function resolveVulkanRunnerPath(repoRoot: string = DEFAULT_REPO_ROOT): string | null {
  const envPath = process.env.SAKUGRA_VK_MARCH;
  if (envPath && existsSync(envPath)) return resolve(envPath);
  const exe = process.platform === 'win32' ? 'sakugra_vk_march.exe' : 'sakugra_vk_march';
  const candidate = join(resolve(repoRoot), 'tools', 'vulkan-sdf-compute', 'bin', exe);
  return existsSync(candidate) ? candidate : null;
}

/** Resolve a compiled SPIR-V compute shader path (`.spv`), or null if absent. */
export function resolveVulkanShaderPath(
  shaderName: string = 'refraction_chamber',
  repoRoot: string = DEFAULT_REPO_ROOT,
): string | null {
  if (shaderName.endsWith('.spv') && existsSync(shaderName)) return resolve(shaderName);
  const cleanName = shaderName.replace(/\.spv$/i, '');
  const candidate = join(resolve(repoRoot), 'tools', 'vulkan-sdf-compute', 'bin', `${cleanName}.spv`);
  return existsSync(candidate) ? candidate : null;
}

/** Resolve the directory containing the 3 compiled post-FX `.spv` shaders, or null if absent. */
export function resolveVulkanPostFxDir(repoRoot: string = DEFAULT_REPO_ROOT): string | null {
  const dir = join(resolve(repoRoot), 'tools', 'vulkan-sdf-compute', 'bin');
  return REQUIRED_POSTFX_SPVS.every((f) => existsSync(join(dir, f))) ? dir : null;
}

function validatePostFxDir(postfxDir: string): string | null {
  const resolvedDir = resolve(postfxDir);
  for (const spv of REQUIRED_POSTFX_SPVS) {
    if (!existsSync(join(resolvedDir, spv))) {
      return `Missing compiled post-FX shader "${spv}" in "${resolvedDir}" (run tools/vulkan-sdf-compute/build.sh).`;
    }
  }
  return null;
}

/** Pack 64-byte (16-float) post-FX uniform array matching `sakugra_vk_march` & `postfx_*.comp`. */
export function packVulkanPostFxParams(
  params?: VulkanPostFxParams | readonly number[],
): Float32Array {
  const f = new Float32Array(POSTFX_FLOAT_COUNT);
  f[0] = -1.0;  // crtPartId
  f[1] = 0.0;   // overlayW
  f[2] = 0.0;   // overlayH
  f[3] = 0.0;   // dofStrength
  f[4] = 4.5;   // dofFocusDepth
  f[5] = 0.0;   // halationStrength
  f[6] = 0.0;   // anamorphicStrength
  f[7] = 0.0;   // chromAbPx
  f[8] = 0.0;   // asciiStrength
  f[9] = 0.48;  // trailDecay
  f[10] = 0.0;  // clearTrail
  f[11] = 0.0;  // tapeGlitchAmt
  f[12] = 0.0;  // warmth
  f[13] = 0.0;  // timeSec
  f[14] = 0.62; // highlightThreshold
  f[15] = 0.42; // dofCocSlope

  if (!params) return f;
  if (Array.isArray(params)) {
    const n = Math.min(params.length, POSTFX_FLOAT_COUNT);
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(params[i])) f[i] = params[i];
    }
    return f;
  }
  const p = params as VulkanPostFxParams;
  if (p.crtPartId !== undefined) f[0] = p.crtPartId;
  if (p.overlayW !== undefined) f[1] = p.overlayW;
  if (p.overlayH !== undefined) f[2] = p.overlayH;
  if (p.dofStrength !== undefined) f[3] = p.dofStrength;
  if (p.dofFocusDepth !== undefined) f[4] = p.dofFocusDepth;
  if (p.halationStrength !== undefined) f[5] = p.halationStrength;
  if (p.anamorphicStrength !== undefined) f[6] = p.anamorphicStrength;
  if (p.chromAbPx !== undefined) f[7] = p.chromAbPx;
  if (p.asciiStrength !== undefined) f[8] = p.asciiStrength;
  if (p.trailDecay !== undefined) f[9] = p.trailDecay;
  if (p.clearTrail !== undefined) {
    f[10] = typeof p.clearTrail === 'boolean' ? (p.clearTrail ? 1.0 : 0.0) : p.clearTrail;
  }
  if (p.tapeGlitchAmt !== undefined) f[11] = p.tapeGlitchAmt;
  if (p.warmth !== undefined) f[12] = p.warmth;
  if (p.timeSec !== undefined) f[13] = p.timeSec;
  if (p.highlightThreshold !== undefined) f[14] = p.highlightThreshold;
  if (p.dofCocSlope !== undefined) f[15] = p.dofCocSlope;
  return f;
}

/** Build deterministic CLI argument list for `sakugra_vk_march --batch`. */
export function buildVulkanBatchCliArgs(opts: {
  readonly shaderPath: string;
  readonly width: number;
  readonly height: number;
  readonly batchPath: string;
  readonly postfxDir?: string | null;
  readonly noGbufferWrite?: boolean;
  readonly streamRgba?: boolean;
}): string[] {
  const args = [
    '--shader',
    opts.shaderPath,
    '--width',
    String(Math.max(1, Math.round(opts.width))),
    '--height',
    String(Math.max(1, Math.round(opts.height))),
    '--batch',
    opts.batchPath,
  ];
  if (opts.postfxDir) {
    args.push('--postfx-dir', resolve(opts.postfxDir));
    if (opts.noGbufferWrite) {
      args.push('--no-gbuffer-write');
    }
  }
  if (opts.streamRgba) {
    args.push('--stream-rgba');
  }
  return args;
}

/** Serialize per-frame `--batch` JSONL rows (including optional `postfx` and `overlayRawPath`). */
export function serializeVulkanBatchJsonl(opts: {
  readonly width: number;
  readonly height: number;
  readonly workDir: string;
  readonly frames: readonly VulkanBatchFrameRequest[];
  readonly enablePostFx: boolean;
  readonly defaultPostFx?: VulkanPostFxParams | readonly number[];
}): Array<{ readonly width: number; readonly height: number; readonly outPrefix: string; readonly line: string }> {
  const defaultW = Math.max(1, Math.round(opts.width));
  const defaultH = Math.max(1, Math.round(opts.height));
  return opts.frames.map((f, i) => {
    const fw = Math.max(1, Math.round(f.width ?? defaultW));
    const fh = Math.max(1, Math.round(f.height ?? defaultH));
    const outPrefix = f.outPrefix ?? join(opts.workDir, `frame_${String(i).padStart(4, '0')}`);
    const uniforms = Array.from(packVulkanUniforms(f.uniforms, fw, fh));
    const record: Record<string, unknown> = { width: fw, height: fh, outPrefix, uniforms };
    if (opts.enablePostFx) {
      const pfx = f.postfx ?? opts.defaultPostFx;
      if (pfx !== undefined) {
        record.postfx = Array.from(packVulkanPostFxParams(pfx));
      }
      if (f.overlayRawPath) {
        record.overlayRawPath = resolve(f.overlayRawPath);
      }
    }
    return { width: fw, height: fh, outPrefix, line: JSON.stringify(record) };
  });
}

/** Pack 256-byte (64-float) std140 uniform buffer matching `sakugra_vk_march` & `refraction_chamber.comp`. */
export function packVulkanUniforms(
  uniforms: VulkanUniformInput | undefined,
  width: number,
  height: number,
): Float32Array {
  const f = new Float32Array(UNIFORM_FLOAT_COUNT);
  const u = uniforms ?? {};
  f[0] = Math.max(1, Math.round(width));
  f[1] = Math.max(1, Math.round(height));
  f[2] = u.frame ?? 0;
  f[3] = u.startFrame ?? 0;
  f[4] = u.fps ?? 60;
  f[5] = u.bpm ?? 133;
  f[6] = u.kick ?? 0;
  f[7] = u.bass ?? 0;
  f[8] = u.rms ?? 0;
  f[9] = u.foldAmount ?? 0;
  f[10] = u.dispersionStrength ?? 1.0;
  f[11] = u.portalTwist ?? 0;
  f[12] = u.cameraYaw ?? 0;
  f[13] = u.cameraPitch ?? 0.14;
  f[14] = u.cameraZoom ?? 1.0;
  f[15] = u.exposure ?? 1.15;
  f[16] = u.mid ?? 0;
  f[17] = u.high ?? 0;
  f[18] = u.causticIntensity ?? 1.0;
  f[19] = u.beamIntensity ?? 1.0;
  f[20] = u.waterRippleAmp ?? 1.0;
  f[21] = u.seed ?? 0;
  f[22] = u.crystalSpin ?? 1.0;
  f[23] = u.monolithScale ?? 1.0;
  if (u.custom) {
    const n = Math.min(u.custom.length, UNIFORM_FLOAT_COUNT - 16);
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(u.custom[i])) f[16 + i] = u.custom[i];
    }
  }
  return f;
}

/** Probe host Vulkan 1.4 compute capability via `sakugra_vk_march --probe`. Never throws. */
export function probeVulkanCompute(
  opts: { readonly runnerPath?: string | null; readonly repoRoot?: string } = {},
): VulkanProbeResult {
  const repoRoot = opts.repoRoot ?? DEFAULT_REPO_ROOT;
  const runnerPath = opts.runnerPath !== undefined ? opts.runnerPath : resolveVulkanRunnerPath(repoRoot);
  const fail = (fallbackReason: string, rp: string | null = runnerPath): VulkanProbeResult => ({
    ok: false,
    runnerPath: rp,
    deviceName: null,
    apiVersion: null,
    computeQueueFamily: null,
    fallbackReason,
  });

  if (!runnerPath || !existsSync(runnerPath)) {
    return fail('Vulkan compute runner binary not found (run tools/vulkan-sdf-compute/build.sh).', null);
  }
  const res = spawnSync(runnerPath, ['--probe'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
  if (res.error) return fail(`Failed to execute Vulkan probe: ${res.error.message}`);

  const jsonLine = (res.stdout || '').trim().split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).at(-1);
  if (!jsonLine) {
    return fail(`Vulkan probe returned non-JSON output (exit ${res.status}): ${(res.stderr || res.stdout || '').slice(0, 200)}`);
  }
  try {
    const p = JSON.parse(jsonLine) as { ok?: boolean; deviceName?: string; apiVersion?: string; computeQueueFamily?: number; error?: string };
    if (!p.ok) return fail(p.error || `Vulkan probe reported ok=false (exit ${res.status}).`);
    return {
      ok: true,
      runnerPath,
      deviceName: p.deviceName ?? 'Unknown Vulkan Device',
      apiVersion: p.apiVersion ?? null,
      computeQueueFamily: typeof p.computeQueueFamily === 'number' ? p.computeQueueFamily : 0,
      fallbackReason: null,
    };
  } catch (err) {
    return fail(`Failed to parse Vulkan probe JSON: ${(err as Error).message}`);
  }
}

function readFrameBuffers(prefix: string, width: number, height: number) {
  const n = width * height;
  const rgbaBytes = n * 4;
  const diffuseRaw = readFileSync(`${prefix}_diffuse.raw`);
  const normalRaw = readFileSync(`${prefix}_normal.raw`);
  const depthRaw = readFileSync(`${prefix}_depth.f32`);
  const partRaw = readFileSync(`${prefix}_part.u8`);
  if (diffuseRaw.byteLength !== rgbaBytes || normalRaw.byteLength !== rgbaBytes || depthRaw.byteLength !== rgbaBytes || partRaw.byteLength !== n) {
    throw new Error(`Vulkan G-buffer size mismatch for ${width}x${height}`);
  }
  const diffuseRgba = new Uint8Array(rgbaBytes);
  diffuseRgba.set(diffuseRaw);
  const normalRgba = new Uint8Array(rgbaBytes);
  normalRgba.set(normalRaw);
  const depth = new Float32Array(n);
  new Uint8Array(depth.buffer).set(depthRaw);
  const partIds = new Uint8Array(n);
  partIds.set(partRaw);
  return { diffuseRgba, normalRgba, depth, partIds };
}

function readFinalRgba(prefix: string, width: number, height: number): { finalRgba: Uint8Array; finalRawPath: string } {
  const rgbaBytes = width * height * 4;
  const finalRawPath = `${prefix}_final.raw`;
  const raw = readFileSync(finalRawPath);
  if (raw.byteLength !== rgbaBytes) {
    throw new Error(`Vulkan post-FX _final.raw size mismatch for ${width}x${height} (${raw.byteLength} !== ${rgbaBytes})`);
  }
  const finalRgba = new Uint8Array(rgbaBytes);
  finalRgba.set(raw);
  return { finalRgba, finalRawPath };
}

function resolveRunnerAndShader(opts: { runnerPath?: string | null; shaderPath?: string | null; shaderName?: string; repoRoot?: string }) {
  const repoRoot = opts.repoRoot ?? DEFAULT_REPO_ROOT;
  const shaderName = opts.shaderName ?? 'refraction_chamber';
  const probe = probeVulkanCompute({ runnerPath: opts.runnerPath, repoRoot });
  if (!probe.ok || !probe.runnerPath) {
    return { ok: false as const, fallbackReason: probe.fallbackReason ?? 'Vulkan compute unavailable.', shaderName, shaderSha256: null, probe };
  }
  const shaderPath = opts.shaderPath !== undefined ? opts.shaderPath : resolveVulkanShaderPath(shaderName, repoRoot);
  if (!shaderPath || !existsSync(shaderPath)) {
    return { ok: false as const, fallbackReason: `Compiled SPIR-V shader not found for "${shaderName}".`, shaderName, shaderSha256: null, probe };
  }
  return {
    ok: true as const,
    probe,
    runnerPath: probe.runnerPath,
    shaderPath,
    shaderName: basename(shaderPath, '.spv'),
    shaderSha256: sha256Hex(readFileSync(shaderPath)),
  };
}

/** Render one deterministic SDF frame via native Vulkan 1.4 compute into `CartridgeGbuffer`-compatible buffers. */
export function renderVulkanSdfFrame(opts: VulkanRenderFrameOptions): VulkanRenderFrameResult {
  const width = Math.max(1, Math.round(opts.width));
  const height = Math.max(1, Math.round(opts.height));
  const resolved = resolveRunnerAndShader(opts);
  if (!resolved.ok) {
    return emptyFrameResult(width, height, resolved.fallbackReason, makeProvenance('unavailable_fallback', resolved.shaderName, resolved.shaderSha256, resolved.probe));
  }
  const provenance = makeProvenance('vulkan_1_4_sdf_compute', resolved.shaderName, resolved.shaderSha256, resolved.probe);
  const enablePostFx = Boolean(opts.postfxDir);
  if (enablePostFx) {
    const pfxErr = validatePostFxDir(opts.postfxDir!);
    if (pfxErr) return emptyFrameResult(width, height, pfxErr, provenance);
  }
  const autoTemp = !opts.outDir;
  const workDir = opts.outDir ? resolve(opts.outDir) : mkdtempSync(join(tmpdir(), 'sakugra-vk-'));
  mkdirSync(workDir, { recursive: true });
  try {
    const uniformsPath = join(workDir, 'uniforms.json');
    const outPrefix = join(workDir, 'frame_0000');
    writeFileSync(uniformsPath, JSON.stringify(Array.from(packVulkanUniforms(opts.uniforms, width, height))), 'utf8');
    const cliArgs = [
      '--shader', resolved.shaderPath,
      '--width', String(width),
      '--height', String(height),
      '--uniforms', uniformsPath,
      '--out-prefix', outPrefix,
    ];
    if (enablePostFx) {
      cliArgs.push('--postfx-dir', resolve(opts.postfxDir!));
      if (opts.postfx !== undefined) {
        const postfxPath = join(workDir, 'postfx.json');
        writeFileSync(postfxPath, JSON.stringify(Array.from(packVulkanPostFxParams(opts.postfx))), 'utf8');
        cliArgs.push('--postfx', postfxPath);
      }
      if (opts.overlayRawPath) {
        cliArgs.push('--overlay-raw', resolve(opts.overlayRawPath));
      }
      if (opts.noGbufferWrite) {
        cliArgs.push('--no-gbuffer-write');
      }
    }
    const run = spawnSync(
      resolved.runnerPath,
      cliArgs,
      { encoding: 'utf8', timeout: 30_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    );
    if (run.error || run.status !== 0) {
      const reason = run.error ? run.error.message : `exit ${run.status}: ${(run.stderr || run.stdout || '').slice(0, 240)}`;
      return emptyFrameResult(width, height, `Vulkan render failed (${reason})`, provenance);
    }
    const gbuf = enablePostFx && opts.noGbufferWrite
      ? { diffuseRgba: new Uint8Array(0), normalRgba: new Uint8Array(0), depth: new Float32Array(0), partIds: new Uint8Array(0) }
      : readFrameBuffers(outPrefix, width, height);
    const finalPart = enablePostFx ? readFinalRgba(outPrefix, width, height) : {};
    return { ok: true, fallbackReason: null, width, height, ...gbuf, ...finalPart, provenance };
  } catch (err) {
    return emptyFrameResult(width, height, `Vulkan readback error: ${(err as Error).message}`, provenance);
  } finally {
    if (autoTemp && !opts.keepRawFiles) rmSync(workDir, { recursive: true, force: true });
  }
}

/** Render multiple frames on one persistent `VkDevice`/`VkPipeline` via `--batch <jsonl-file>`. */
export function renderVulkanSdfBatch(opts: VulkanRenderBatchOptions): VulkanRenderBatchResult {
  const width = Math.max(1, Math.round(opts.width));
  const height = Math.max(1, Math.round(opts.height));
  const resolved = resolveRunnerAndShader(opts);
  if (!resolved.ok) {
    return {
      ok: false,
      fallbackReason: resolved.fallbackReason,
      frames: [],
      provenance: makeProvenance('unavailable_fallback', resolved.shaderName, resolved.shaderSha256, resolved.probe),
    };
  }
  const provenance = makeProvenance('vulkan_1_4_sdf_compute', resolved.shaderName, resolved.shaderSha256, resolved.probe);
  const enablePostFx = Boolean(opts.postfxDir);
  if (enablePostFx) {
    const pfxErr = validatePostFxDir(opts.postfxDir!);
    if (pfxErr) return { ok: false, fallbackReason: pfxErr, frames: [], provenance };
  }
  if (opts.frames.length === 0) return { ok: true, fallbackReason: null, frames: [], provenance };

  const autoTemp = !opts.outDir;
  const workDir = opts.outDir ? resolve(opts.outDir) : mkdtempSync(join(tmpdir(), 'sakugra-vk-batch-'));
  mkdirSync(workDir, { recursive: true });
  try {
    const batchPath = join(workDir, 'batch.jsonl');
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
      shaderPath: resolved.shaderPath,
      width,
      height,
      batchPath,
      postfxDir: opts.postfxDir,
      noGbufferWrite: opts.noGbufferWrite,
    });
    const run = spawnSync(
      resolved.runnerPath,
      cliArgs,
      { encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
    );
    if (run.error || run.status !== 0) {
      const reason = run.error ? run.error.message : `exit ${run.status}: ${(run.stderr || run.stdout || '').slice(0, 240)}`;
      return { ok: false, fallbackReason: `Vulkan batch render failed (${reason})`, frames: [], provenance };
    }
    const skipGbuffer = enablePostFx && Boolean(opts.noGbufferWrite);
    const frames: VulkanRenderFrameResult[] = jobs.map((j) => {
      const gbuf = skipGbuffer
        ? { diffuseRgba: new Uint8Array(0), normalRgba: new Uint8Array(0), depth: new Float32Array(0), partIds: new Uint8Array(0) }
        : readFrameBuffers(j.outPrefix, j.width, j.height);
      const finalPart = enablePostFx ? readFinalRgba(j.outPrefix, j.width, j.height) : {};
      return {
        ok: true,
        fallbackReason: null,
        width: j.width,
        height: j.height,
        ...gbuf,
        ...finalPart,
        provenance,
      };
    });
    return { ok: true, fallbackReason: null, frames, provenance };
  } catch (err) {
    return { ok: false, fallbackReason: `Vulkan batch readback error: ${(err as Error).message}`, frames: [], provenance };
  } finally {
    if (autoTemp && !opts.keepRawFiles) rmSync(workDir, { recursive: true, force: true });
  }
}

export { streamVulkanSdfToMp4, type VulkanStreamMp4Options, type VulkanStreamMp4Result } from './vulkanStreamMp4.ts';
