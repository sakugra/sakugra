/**
 * Sandboxed Deterministic Creative Code Execution Runtime (`sakugra_eval` / `v4EvalSandbox.ts`).
 *
 * Gives LLMs Remotion/Rive-class creative freedom inside Sakugra while strictly preserving
 * Zero-AI provenance (`ai_generated_pixels: 0`) and bit-exact determinism:
 *  - Isolated `node:vm` context with zero `fs`, `process`, `child_process`, `fetch`, or `eval`
 *  - `Math` transcendental functions bound to `@sakugra/contracts` `detMath`, `Math.random` bound to seeded `Xoshiro128`
 *  - Fluent `sakugra` Creative SDK (`scene()`, `sdf()`, `arc()`, `rng()`, `color`, `detMath`)
 *  - Supports static scene assembly AND frame-parameterized `buildFrame(t, frame, ctx)` 60fps animation
 */
import vm from 'node:vm';
import {
  PI,
  TAU,
  Xoshiro128,
  atan2,
  clamp,
  clamp01,
  cos,
  detHash01,
  exp,
  log,
  pow,
  sha256Hex,
  sin,
  smoothstep,
  tan,
  type CompanionEnvironmentMode,
  type Vec3,
} from '@sakugra/contracts';
import {
  sampleCatmullRom3,
  type UnifiedCameraSpec,
  type UnifiedLightSpec,
  type UnifiedMaterialSpec,
  type UnifiedMeshAssetData,
  type UnifiedNodeMotionSpec,
  type UnifiedPrimitiveNode,
  type UnifiedPrimitiveShape,
  type UnifiedSceneDoc,
  type UnifiedSceneNode,
  type UnifiedSvgPathSpec,
} from '@sakugra/pixel-renderer';
import { compileSdfPropRecipe, type SdfPropRecipe } from '@sakugra/rig-core';

export interface EvalSandboxOptions {
  readonly code: string;
  readonly seed?: number;
  readonly frame?: number;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly durationFrames?: number;
  readonly timeoutMs?: number;
  readonly baseScene?: UnifiedSceneDoc;
  readonly existingAssets?: ReadonlyMap<string, UnifiedMeshAssetData>;
}

export interface EvalSandboxResult {
  readonly scene: UnifiedSceneDoc;
  readonly createdAssets: ReadonlyMap<string, UnifiedMeshAssetData>;
  readonly logs: readonly string[];
  readonly scriptSha256: string;
  readonly hasBuildFrame: boolean;
}

const FORBIDDEN_PATTERNS = [
  /\bprocess\b/,
  /\brequire\s*\(/,
  /\bimport\s*\(/,
  /\bchild_process\b/,
  /\bFunction\s*\(/,
  /\b__proto__\b/,
  /\bconstructor\s*\[\s*['"]constructor['"]\s*\]/,
];

function hslToHex(hDeg: number, sPct: number, lPct: number): string {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = clamp01(sPct / 100);
  const l = clamp01(lPct / 100);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t: number): number => {
    const u = ((t % 1) + 1) % 1;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  const hex = (v: number): string => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
  return `#${hex(ch(h + 1 / 3))}${hex(ch(h))}${hex(ch(h - 1 / 3))}`;
}

function mixHex(aHex: string, bHex: string, t: number): string {
  const parse = (h: string): [number, number, number] => {
    const c = h.replace('#', '');
    return [parseInt(c.slice(0, 2), 16) || 0, parseInt(c.slice(2, 4), 16) || 0, parseInt(c.slice(4, 6), 16) || 0];
  };
  const a = parse(aHex), b = parse(bHex), u = clamp01(t);
  const hex = (v: number): string => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${hex(a[0] + (b[0] - a[0]) * u)}${hex(a[1] + (b[1] - a[1]) * u)}${hex(a[2] + (b[2] - a[2]) * u)}`;
}

/** Fluent scene builder injected into `sakugra_eval` scripts. */
function createSceneBuilder(
  defaults: { width: number; height: number; fps: number; durationFrames: number; seed: number; base?: UnifiedSceneDoc },
  createdAssets: Map<string, UnifiedMeshAssetData>,
) {
  let id = defaults.base?.id ?? `eval_scene_${defaults.seed}`;
  let title = defaults.base?.title ?? 'Evaluated Scene';
  let width = defaults.width;
  let height = defaults.height;
  let fps = defaults.fps;
  let durationFrames = defaults.durationFrames;
  let seed = defaults.seed;
  let mode: 'sandbox' | 'ship' = defaults.base?.mode ?? 'sandbox';
  let backgroundHex = defaults.base?.backgroundHex ?? '#141311';
  let skyHorizonHex = defaults.base?.skyHorizonHex;
  let groundGrid = defaults.base?.groundGrid;
  let fog = defaults.base?.fog;
  let camera: UnifiedCameraSpec = defaults.base?.camera ?? { pos: [0, 1.4, 4.2], target: [0, 0.7, 0], fovDeg: 42 };
  const lights: UnifiedLightSpec[] = [...(defaults.base?.lights ?? [])];
  let style = { ...(defaults.base?.style ?? { cartridgeId: 'dore_engraving', detail: 60, grit: 25 }) };
  const nodes: UnifiedSceneNode[] = [...(defaults.base?.nodes ?? [])];
  let audioSync = defaults.base?.audioSync;
  let autoId = 1;

  const nextId = (prefix: string): string => `${prefix}_${autoId++}`;

  const addPrim = (
    shape: UnifiedPrimitiveShape,
    opts: Partial<Omit<UnifiedPrimitiveNode, 'kind' | 'shape'>> & { color?: string; emissive?: string; partId?: number } = {},
  ) => {
    const mat: UnifiedMaterialSpec = {
      ...(opts.material ?? {}),
      ...(opts.color ? { baseToneHex: opts.color } : {}),
      ...(opts.emissive ? { emissiveHex: opts.emissive, emissiveIntensity: opts.material?.emissiveIntensity ?? 0.9 } : {}),
      ...(opts.partId !== undefined ? { partId: opts.partId } : {}),
    };
    const node: UnifiedPrimitiveNode = {
      kind: 'primitive',
      id: opts.id ?? nextId(shape),
      shape,
      ...(opts.parentId ? { parentId: opts.parentId } : {}),
      ...(opts.pos ? { pos: opts.pos } : {}),
      ...(opts.rotDeg ? { rotDeg: opts.rotDeg } : {}),
      ...(opts.scale !== undefined ? { scale: opts.scale } : {}),
      ...(opts.size ? { size: opts.size } : {}),
      ...(opts.radius !== undefined ? { radius: opts.radius } : {}),
      ...(opts.innerRadius !== undefined ? { innerRadius: opts.innerRadius } : {}),
      ...(opts.height !== undefined ? { height: opts.height } : {}),
      ...(opts.segments !== undefined ? { segments: opts.segments } : {}),
      ...(opts.profile ? { profile: opts.profile } : {}),
      ...(opts.path ? { path: opts.path } : {}),
      ...(opts.motion ? { motion: opts.motion } : {}),
      material: mat,
    };
    nodes.push(node);
    return builder;
  };

  const builder = {
    meta(o: { id?: string; title?: string; width?: number; height?: number; fps?: number; durationFrames?: number; seed?: number; mode?: 'sandbox' | 'ship' }) {
      if (o.id) id = o.id;
      if (o.title) title = o.title;
      if (o.width) width = o.width;
      if (o.height) height = o.height;
      if (o.fps) fps = o.fps;
      if (o.durationFrames) durationFrames = o.durationFrames;
      if (o.seed !== undefined) seed = o.seed;
      if (o.mode) mode = o.mode;
      return builder;
    },
    bg(topHex: string, horizonHex?: string) {
      backgroundHex = topHex;
      if (horizonHex) skyHorizonHex = horizonHex;
      return builder;
    },
    background(topHex: string, horizonHex?: string) {
      return builder.bg(topHex, horizonHex);
    },
    grid(y = 0, spacing = 1, colorHex = '#384660', extent = 16) {
      groundGrid = { y, spacing, colorHex, extent };
      return builder;
    },
    fog(colorHex: string, start = 4, end = 18) {
      fog = { colorHex, start, end };
      return builder;
    },
    camera(spec: UnifiedCameraSpec) {
      camera = { ...spec };
      return builder;
    },
    light(spec: UnifiedLightSpec) {
      lights.push(spec);
      return builder;
    },
    clearLights() {
      lights.length = 0;
      return builder;
    },
    style(
      spec: string | { cartridgeId?: string; detail?: number; grit?: number; environmentMode?: CompanionEnvironmentMode; characterOnly?: boolean; maskPartIds?: readonly number[]; bypassCartridge?: boolean },
      extra?: { detail?: number; grit?: number; environmentMode?: CompanionEnvironmentMode; characterOnly?: boolean; maskPartIds?: readonly number[]; bypassCartridge?: boolean },
    ) {
      style = typeof spec === 'string'
        ? { ...style, ...(extra ?? {}), cartridgeId: spec }
        : { ...style, ...spec };
      return builder;
    },
    audioSync(spec: { bpm?: number; beatFrames?: readonly number[]; dropFrame?: number }) {
      audioSync = spec;
      return builder;
    },
    clearNodes() {
      nodes.length = 0;
      return builder;
    },
    addNode(node: UnifiedSceneNode) {
      nodes.push(node);
      return builder;
    },
    addBox: (o?: Parameters<typeof addPrim>[1]) => addPrim('box', o),
    addSphere: (o?: Parameters<typeof addPrim>[1]) => addPrim('sphere', o),
    addEllipsoid: (o?: Parameters<typeof addPrim>[1]) => addPrim('ellipsoid', o),
    addCylinder: (o?: Parameters<typeof addPrim>[1]) => addPrim('cylinder', o),
    addCone: (o?: Parameters<typeof addPrim>[1]) => addPrim('cone', o),
    addTorus: (o?: Parameters<typeof addPrim>[1]) => addPrim('torus', o),
    addCapsule: (o?: Parameters<typeof addPrim>[1]) => addPrim('capsule', o),
    addPlane: (o?: Parameters<typeof addPrim>[1]) => addPrim('plane', o),
    addArch: (o?: Parameters<typeof addPrim>[1]) => addPrim('arch', o),
    addLathe: (o?: Parameters<typeof addPrim>[1]) => addPrim('lathe', o),
    addTube: (o?: Parameters<typeof addPrim>[1]) => addPrim('tube', o),
    addPrism: (o?: Parameters<typeof addPrim>[1]) => addPrim('prism', o),
    addSdf(
      recipe: SdfPropRecipe,
      opts: { id?: string; assetId?: string; pos?: Vec3; rotDeg?: Vec3; scale?: Vec3 | number; color?: string; partId?: number; motion?: UnifiedNodeMotionSpec } = {},
    ) {
      const compiled = compileSdfPropRecipe(recipe);
      const assetId = opts.assetId ?? `sdf_${recipe.id ?? nextId('prop')}`;
      createdAssets.set(assetId, {
        id: assetId,
        name: compiled.id,
        positions: Float32Array.from(compiled.positions),
        normals: Float32Array.from(compiled.normals),
        indices: Uint32Array.from(compiled.indices),
        partIds: Uint8Array.from(compiled.triMaterialIds),
      });
      nodes.push({
        kind: 'mesh_asset',
        id: opts.id ?? assetId,
        assetId,
        ...(opts.pos ? { pos: opts.pos } : {}),
        ...(opts.rotDeg ? { rotDeg: opts.rotDeg } : {}),
        ...(opts.scale !== undefined ? { scale: opts.scale } : {}),
        ...(opts.motion ? { motion: opts.motion } : {}),
        material: { ...(opts.color ? { baseToneHex: opts.color } : {}), ...(opts.partId !== undefined ? { partId: opts.partId } : {}) },
      });
      return builder;
    },
    addMesh(assetId: string, opts: { id?: string; pos?: Vec3; rotDeg?: Vec3; scale?: Vec3 | number; color?: string; partId?: number; motion?: UnifiedNodeMotionSpec } = {}) {
      nodes.push({
        kind: 'mesh_asset',
        id: opts.id ?? nextId(assetId),
        assetId,
        ...(opts.pos ? { pos: opts.pos } : {}),
        ...(opts.rotDeg ? { rotDeg: opts.rotDeg } : {}),
        ...(opts.scale !== undefined ? { scale: opts.scale } : {}),
        ...(opts.motion ? { motion: opts.motion } : {}),
        material: { ...(opts.color ? { baseToneHex: opts.color } : {}), ...(opts.partId !== undefined ? { partId: opts.partId } : {}) },
      });
      return builder;
    },
    addParticles(opts: { id?: string; count: number; boundsMin: Vec3; boundsMax: Vec3; sizePx?: number; colorHex?: string; velocity?: Vec3; turbulence?: number; seed?: number; additive?: boolean }) {
      nodes.push({ kind: 'particles', ...opts, id: opts.id ?? nextId('particles') });
      return builder;
    },
    addSvg(paths: readonly UnifiedSvgPathSpec[], opts: { id?: string; zOrder?: 'back' | 'front'; normalizedCoords?: boolean } = {}) {
      nodes.push({ kind: 'svg', id: opts.id ?? nextId('svg'), paths, zOrder: opts.zOrder ?? 'front', normalizedCoords: opts.normalizedCoords ?? true });
      return builder;
    },
    addText(text: string, opts: { id?: string; x?: number; y?: number; fontSize?: number; style?: 'grotesk' | 'serif' | 'mono' | 'poster'; colorHex?: string; align?: 'left' | 'center' | 'right'; backdropHex?: string; kinetic?: 'none' | 'typewriter' | 'pulse' | 'slide_up'; startFrame?: number; endFrame?: number } = {}) {
      nodes.push({
        kind: 'text',
        id: opts.id ?? nextId('text'),
        text,
        x: opts.x ?? 0.5,
        y: opts.y ?? 0.08,
        fontSize: opts.fontSize ?? 28,
        style: opts.style ?? 'grotesk',
        colorHex: opts.colorHex ?? '#F7F3EA',
        align: opts.align ?? 'center',
        ...(opts.backdropHex ? { backdropHex: opts.backdropHex } : {}),
        ...(opts.kinetic ? { kinetic: opts.kinetic } : {}),
        ...(opts.startFrame !== undefined ? { startFrame: opts.startFrame } : {}),
        ...(opts.endFrame !== undefined ? { endFrame: opts.endFrame } : {}),
      });
      return builder;
    },
    build(): UnifiedSceneDoc {
      return {
        schema: 'sakugra.scene/4.0',
        id, title, width, height, fps, durationFrames, seed, mode,
        backgroundHex,
        ...(skyHorizonHex ? { skyHorizonHex } : {}),
        ...(groundGrid ? { groundGrid } : {}),
        ...(fog ? { fog } : {}),
        camera,
        lights: [...lights],
        style: { ...style },
        nodes: [...nodes],
        ...(audioSync ? { audioSync } : {}),
      };
    },
  };

  return builder;
}

/** Execute a deterministic creative script inside a strict zero-I/O `node:vm` sandbox. */
export function runSakugraEvalScript(opts: EvalSandboxOptions): EvalSandboxResult {
  const code = opts.code.trim();
  if (!code) throw new Error('sakugra_eval: code must be a non-empty string');
  if (code.length > 65_536) throw new Error('sakugra_eval: code exceeds 64 KB limit');
  for (const rx of FORBIDDEN_PATTERNS) {
    if (rx.test(code)) throw new Error(`sakugra_eval: disallowed token matching ${rx}`);
  }

  const seed = opts.seed ?? opts.baseScene?.seed ?? 1337;
  const frame = Math.max(0, Math.round(opts.frame ?? 0));
  const width = opts.width ?? opts.baseScene?.width ?? 720;
  const height = opts.height ?? opts.baseScene?.height ?? 540;
  const fps = opts.fps ?? opts.baseScene?.fps ?? 30;
  const durationFrames = opts.durationFrames ?? opts.baseScene?.durationFrames ?? 90;
  const createdAssets = new Map<string, UnifiedMeshAssetData>();
  const logs: string[] = [];

  const prng = new Xoshiro128(seed ^ Math.imul(frame + 1, 2654435761));
  const detMathObj = Object.freeze({
    PI, TAU, sin, cos, tan, atan2, pow, exp, log, hypot: Math.hypot, clamp, clamp01, smoothstep, detHash01,
    abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, sqrt: Math.sqrt, sign: Math.sign,
    random: () => prng.nextFloat(),
  });

  const makeRng = (s: number) => {
    const r = new Xoshiro128(s);
    return Object.freeze({
      next: () => r.nextFloat(),
      range: (lo: number, hi: number) => lo + (hi - lo) * r.nextFloat(),
      int: (lo: number, hi: number) => Math.floor(lo + (hi - lo + 1) * r.nextFloat()),
      pick: <T>(arr: readonly T[]): T => arr[Math.floor(r.nextFloat() * arr.length) % arr.length],
    });
  };

  const defaultBuilder = createSceneBuilder({ width, height, fps, durationFrames, seed, base: opts.baseScene }, createdAssets);

  const sakugraSdk = Object.freeze({
    detMath: detMathObj,
    rng: makeRng,
    color: Object.freeze({ hslToHex, mixHex }),
    arc: (waypoints: readonly Vec3[], u: number) => sampleCatmullRom3(waypoints, u),
    compileSdf: (recipe: SdfPropRecipe) => compileSdfPropRecipe(recipe),
    scene: (sceneOpts?: { width?: number; height?: number; fps?: number; durationFrames?: number; seed?: number; id?: string; title?: string }) =>
      createSceneBuilder(
        {
          width: sceneOpts?.width ?? width,
          height: sceneOpts?.height ?? height,
          fps: sceneOpts?.fps ?? fps,
          durationFrames: sceneOpts?.durationFrames ?? durationFrames,
          seed: sceneOpts?.seed ?? seed,
        },
        createdAssets,
      ).meta(sceneOpts ?? {}),
    assets: [...(opts.existingAssets?.keys() ?? [])],
  });

  const sandbox = vm.createContext(
    {
      Math: detMathObj,
      sakugra: sakugraSdk,
      scene: defaultBuilder,
      frame,
      t: frame / Math.max(1, fps),
      durationFrames,
      fps,
      width,
      height,
      seed,
      console: Object.freeze({
        log: (...args: unknown[]) => { if (logs.length < 40) logs.push(args.map((a) => String(a)).join(' ').slice(0, 240)); },
      }),
    },
    { codeGeneration: { strings: false, wasm: false } },
  );

  // Strip simple TS `export ` prefixes so LLM scripts can write `export function buildFrame(...)` cleanly
  const cleanCode = code.replace(/^\s*export\s+(?=(?:function|const|let|var)\b)/gm, '');
  const wrapped = `(function() {\n${cleanCode}\n; return { buildFrame: typeof buildFrame === 'function' ? buildFrame : null, result: typeof result !== 'undefined' ? result : undefined };\n})()`;
  const script = new vm.Script(wrapped, { filename: 'sakugra_eval.js' });
  const execRes = script.runInContext(sandbox, { timeout: Math.min(4000, Math.max(200, opts.timeoutMs ?? 2000)) }) as {
    buildFrame?: ((t: number, frame: number, ctx: Record<string, unknown>) => unknown) | null;
    result?: unknown;
  };

  let out: unknown = execRes?.result;
  const hasBuildFrame = typeof execRes?.buildFrame === 'function';
  if (hasBuildFrame) {
    const fresh = createSceneBuilder({ width, height, fps, durationFrames, seed }, createdAssets);
    out = execRes.buildFrame!(frame / Math.max(1, fps), frame, {
      scene: fresh,
      sakugra: sakugraSdk,
      fps,
      durationFrames,
      progress: frame / Math.max(1, durationFrames - 1),
      width,
      height,
      seed,
    });
    if (!out) out = fresh.build();
  }

  let finalScene: UnifiedSceneDoc;
  if (out && typeof out === 'object' && 'build' in out && typeof (out as { build?: unknown }).build === 'function') {
    finalScene = (out as { build: () => UnifiedSceneDoc }).build();
  } else if (out && typeof out === 'object' && (out as { schema?: string }).schema === 'sakugra.scene/4.0') {
    finalScene = out as UnifiedSceneDoc;
  } else {
    finalScene = defaultBuilder.build();
  }

  return {
    scene: finalScene,
    createdAssets,
    logs,
    scriptSha256: sha256Hex(new TextEncoder().encode(code)),
    hasBuildFrame,
  };
}
