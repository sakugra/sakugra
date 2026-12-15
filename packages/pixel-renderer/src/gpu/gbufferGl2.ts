/**
 * WebGL2 2-Pass 4-MRT G-Buffer v2 (`gDiffuse`, `gNormal`, `gMeta`, `gObjPos`),
 * Async PBO Ring Readback, & Deterministic CPU Exact Engine (`GpuViewportEngine`).
 *
 * Uses live `WebGL2RenderingContext` (4 `RGBA8` MRT attachments + depth renderbuffer,
 * `gl.drawBuffers`, VAO mesh upload with `aRestPos`, additive X-ray accumulation, Pass 2 Uber-Shader,
 * and 2-3 slot `PboAsyncReadbackRing`) when in `gpu_fast` mode, and runs the deterministic
 * `cpu_exact` pipeline (`rasterizeMeshTwoSidedGbuffer` + `evalSharedSurfacePrelude` + v2 kernels)
 * when `gl` is null or `computeMode === 'cpu_exact'`.
 */
import {
  atan2,
  cos,
  createProvenanceReceipt,
  detHash01,
  detHash3U32,
  encodePng,
  evalPortalRectAt,
  evalSharedSurfacePrelude,
  exp,
  hexToRgbTuple,
  normalizeHex6,
  pow,
  resolveEffectiveComputeMode,
  sha256Hex,
  sin,
  type CompanionEnvironmentMode,
  type ComputeMode,
  type EffectiveComputeMode,
  type GpuBackendKind,
  type GpuFrameStats,
  type GpuRenderOptions,
  type LayerStyleOverride,
  type PortalPassMode,
  type PortalWindowLayerSpec,
  type SakugraProvenanceReceipt,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import { applyA01AnalyticChrome3d } from '../a01Chrome3d.ts';
import { applyB10RisographV3 } from '../b10RisographV2.ts';
import {
  PART_ACCENT,
  applyStyleCartridgeToGbuffer,
  buildCartridgeSurfaceField,
  type CartridgeGbuffer,
  type CartridgeSurfaceField,
} from '../cartridgeBridge.ts';
import { shadeGbufferSurfaceAnchoredEngraving } from '../surfaceAnchoredHatch.ts';
import {
  blendNormalsRnm,
  buildStarterReliefPlate,
  sampleMediumRelief,
  type SurfaceReliefPlate,
} from '../surfaceRelief.ts';
import {
  applyCartridgeStyleOverride,
  computeMeshRestAabb,
  rasterizeMeshTwoSidedGbuffer,
  shadeGbufferWithOverride,
  type MeshGeometryBuffers,
  type TwoSidedMeshGbuffer,
} from '../xrayAndOverrides.ts';
import {
  GPU_KERNEL_IDS,
  PASS1_GBUFFER_FRAG,
  PASS1_GBUFFER_VERT,
  PASS1_XRAY_FRAG,
  PASS2_FULLSCREEN_VERT,
  PASS2_UBER_FRAG,
  applyCompanionEnvRgbTint,
  buildProceduralAsciiAtlasRgba,
  evalCompanionEnvLuma,
  gpuCartridgeV2Uniforms,
  resolveCompanionEnvModeId,
  resolveGpuCartridgeSpec,
  resolveGpuKernelId,
} from './cartridgeShadersGl2.ts';
import { PboAsyncReadbackRing } from './pboReadback.ts';

export interface GpuMeshInput {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array | Uint16Array;
  readonly partIds?: Uint8Array;
  readonly tones?: Float32Array;
  /** Optional bind/rest-pose vertex positions (`length === positions.length`); defaults to `positions`. */
  readonly restPositions?: Float32Array;
  /** Optional rest-pose AABB min `[x, y, z]`; auto-computed from `restPositions ?? positions` when omitted. */
  readonly aabbMin?: readonly [number, number, number];
  /** Optional rest-pose AABB extent `[dx, dy, dz]`; auto-computed from `restPositions ?? positions` when omitted. */
  readonly aabbExtent?: readonly [number, number, number];
}

export interface GpuViewportRenderOptions extends GpuRenderOptions {
  /** Select `gpu_fast` (WebGL2 4-MRT) vs `cpu_exact` (cross-vendor bit-exact software raster). Default `'auto'`. */
  readonly computeMode?: ComputeMode;
  /** Companion lighting environment (`'dry_rag'` default | `'wet_night'` | `'raking_torch'`). */
  readonly envMode?: CompanionEnvironmentMode;
  /** Per-shot fixed exposure window `[lo, hi]` preventing 60fps tone pumping (default `{ lo: 0, hi: 1 }`). */
  readonly lumaWindow?: { readonly lo: number; readonly hi: number };
  /** Optional Zero-AI physical substrate relief plate (`R=microNx, G=microNy, B=cavityAO, A=inkCatch`). */
  readonly reliefPlate?: SurfaceReliefPlate | null;
  /** Micro-relief RNM blend strength (`0..2`, default `0` unless `reliefPlate` is supplied, then `0.65`). */
  readonly reliefStrength?: number;
}

export interface GpuFrameReceiptResult {
  readonly rgba: Uint8Array;
  readonly stats: GpuFrameStats;
  readonly receipt: SakugraProvenanceReceipt;
  readonly computeMode: EffectiveComputeMode;
  readonly renderBackend: string;
  readonly crossVendorBitExact: boolean;
}

interface GlMeshBuffers {
  readonly mesh: GpuMeshInput;
  readonly vao: WebGLVertexArrayObject;
  readonly posBuf: WebGLBuffer;
  readonly nrmBuf: WebGLBuffer;
  readonly restBuf: WebGLBuffer;
  readonly idxBuf: WebGLBuffer;
  readonly partBuf: WebGLBuffer | null;
  readonly toneBuf: WebGLBuffer | null;
  readonly indexCount: number;
  readonly indexType: number;
  readonly aabbMin: readonly [number, number, number];
  readonly aabbExtent: readonly [number, number, number];
}

interface GlTargetFbo {
  readonly width: number;
  readonly height: number;
  readonly gbufFbo: WebGLFramebuffer;
  readonly gDiffuseTex: WebGLTexture;
  readonly gNormalTex: WebGLTexture;
  readonly gMetaTex: WebGLTexture;
  readonly gObjPosTex: WebGLTexture;
  readonly depthRb: WebGLRenderbuffer;
  readonly xrayFbo: WebGLFramebuffer;
  readonly gXrayTex: WebGLTexture;
  readonly outFbo: WebGLFramebuffer;
  readonly outTex: WebGLTexture;
}

interface GlResources {
  readonly gl: WebGL2RenderingContext;
  readonly pass1Prog: WebGLProgram;
  readonly xrayProg: WebGLProgram;
  readonly pass2Prog: WebGLProgram;
  readonly fullscreenVao: WebGLVertexArrayObject;
  readonly asciiTex: WebGLTexture;
  readonly defaultReliefTex: WebGLTexture;
  reliefTex: WebGLTexture | null;
  reliefSha: string | null;
  target: GlTargetFbo | null;
  meshCache: GlMeshBuffers | null;
}

const DEFAULT_LIGHT: readonly [number, number, number] = [-0.45, 0.6, 0.66];
const PASS_MODE_ID: Readonly<Record<PortalPassMode, number>> = {
  cartridge: 0, dense_ascii: 1, xray_translucent: 2, wire_silhouette: 3, smooth_shaded: 4,
};
const SHAPE_ID: Readonly<Record<PortalWindowLayerSpec['shape'], number>> = {
  rect: 0, circle: 1, split: 2, os_window: 3,
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function smooth01(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

function hexLuma(hex: string): number {
  const [r, g, b] = hexToRgbTuple(normalizeHex6(hex, '000000'));
  return (299 * r + 587 * g + 114 * b) / 255000;
}

/** Pick contrasting ink stop from `spec.paletteRamp` so light-rag stocks (e.g. F30 `#f4efe6`) never pick white-on-white. */
export function resolveDefaultCartridgeInkHex(spec: StyleCartridgeSpec): string {
  const bgLum = hexLuma(spec.bgHex);
  const first = spec.paletteRamp[0] ?? '141210';
  const last = spec.paletteRamp[spec.paletteRamp.length - 1] ?? 'f4efe6';
  return Math.abs(hexLuma(first) - bgLum) > Math.abs(hexLuma(last) - bgLum) ? first : last;
}

function hexVec3(hex: string | undefined, fallback: string): [number, number, number] {
  const [r, g, b] = hexToRgbTuple(normalizeHex6(hex, fallback));
  return [r / 255, g / 255, b / 255];
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); return null; }
  const prog = gl.createProgram();
  if (!prog) { gl.deleteShader(vs); gl.deleteShader(fs); return null; }
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl.deleteProgram(prog); return null; }
  return prog;
}

function createRgba8Tex(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  filter: number,
  data: Uint8Array | null = null,
  wrapMode?: number,
): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const wrap = wrapMode ?? gl.CLAMP_TO_EDGE;
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter],
    [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]] as const) {
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return tex;
}

function initGlResources(gl: WebGL2RenderingContext): GlResources | null {
  if (typeof gl.createVertexArray !== 'function' || typeof gl.drawBuffers !== 'function') return null;
  const pass1Prog = linkProgram(gl, PASS1_GBUFFER_VERT, PASS1_GBUFFER_FRAG);
  const xrayProg = linkProgram(gl, PASS1_GBUFFER_VERT, PASS1_XRAY_FRAG);
  const pass2Prog = linkProgram(gl, PASS2_FULLSCREEN_VERT, PASS2_UBER_FRAG);
  if (!pass1Prog || !xrayProg || !pass2Prog) {
    for (const p of [pass1Prog, xrayProg, pass2Prog]) if (p) gl.deleteProgram(p);
    return null;
  }
  const atlas = buildProceduralAsciiAtlasRgba();
  const neutralRelief = new Uint8Array([128, 128, 255, 128]);
  return {
    gl, pass1Prog, xrayProg, pass2Prog,
    fullscreenVao: gl.createVertexArray()!,
    asciiTex: createRgba8Tex(gl, atlas.width, atlas.height, gl.LINEAR, atlas.rgba),
    defaultReliefTex: createRgba8Tex(gl, 1, 1, gl.LINEAR, neutralRelief),
    reliefTex: null,
    reliefSha: null,
    target: null, meshCache: null,
  };
}

function destroyTarget(gl: WebGL2RenderingContext, t: GlTargetFbo): void {
  for (const f of [t.gbufFbo, t.xrayFbo, t.outFbo]) gl.deleteFramebuffer(f);
  for (const tx of [t.gDiffuseTex, t.gNormalTex, t.gMetaTex, t.gObjPosTex, t.gXrayTex, t.outTex]) gl.deleteTexture(tx);
  gl.deleteRenderbuffer(t.depthRb);
}

function createSingleFbo(gl: WebGL2RenderingContext, tex: WebGLTexture): WebGLFramebuffer {
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
  return fbo;
}

function ensureTarget(res: GlResources, w: number, h: number): GlTargetFbo {
  if (res.target && res.target.width === w && res.target.height === h) return res.target;
  const { gl } = res;
  if (res.target) destroyTarget(gl, res.target);

  const gDiffuseTex = createRgba8Tex(gl, w, h, gl.NEAREST);
  const gNormalTex = createRgba8Tex(gl, w, h, gl.NEAREST);
  const gMetaTex = createRgba8Tex(gl, w, h, gl.NEAREST);
  const gObjPosTex = createRgba8Tex(gl, w, h, gl.NEAREST);
  const depthRb = gl.createRenderbuffer()!;
  gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

  const att0 = gl.COLOR_ATTACHMENT0;
  const att1 = gl.COLOR_ATTACHMENT1 ?? (att0 + 1);
  const att2 = gl.COLOR_ATTACHMENT2 ?? (att0 + 2);
  const att3 = gl.COLOR_ATTACHMENT3 ?? (att0 + 3);

  const gbufFbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, gbufFbo);
  const attachments = [
    [att0, gDiffuseTex],
    [att1, gNormalTex],
    [att2, gMetaTex],
    [att3, gObjPosTex],
  ] as const;
  for (const [att, tx] of attachments) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, att, gl.TEXTURE_2D, tx, 0);
  }
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
  gl.drawBuffers([att0, att1, att2, att3]);

  const gXrayTex = createRgba8Tex(gl, w, h, gl.NEAREST), xrayFbo = createSingleFbo(gl, gXrayTex);
  const outTex = createRgba8Tex(gl, w, h, gl.NEAREST), outFbo = createSingleFbo(gl, outTex);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  res.target = {
    width: w, height: h, gbufFbo, gDiffuseTex, gNormalTex, gMetaTex, gObjPosTex,
    depthRb, xrayFbo, gXrayTex, outFbo, outTex,
  };
  return res.target;
}

function ensureReliefTexture(res: GlResources, plate: SurfaceReliefPlate | null | undefined): WebGLTexture {
  if (!plate) return res.defaultReliefTex;
  if (res.reliefTex && res.reliefSha === plate.plate_sha256) return res.reliefTex;
  const { gl } = res;
  if (res.reliefTex) gl.deleteTexture(res.reliefTex);
  const repeat = gl.REPEAT ?? gl.CLAMP_TO_EDGE;
  res.reliefTex = createRgba8Tex(gl, plate.width, plate.height, gl.LINEAR, plate.rgba, repeat);
  res.reliefSha = plate.plate_sha256;
  return res.reliefTex;
}

function destroyMeshCache(gl: WebGL2RenderingContext, m: GlMeshBuffers): void {
  gl.deleteVertexArray(m.vao);
  for (const b of [m.posBuf, m.nrmBuf, m.restBuf, m.idxBuf, m.partBuf, m.toneBuf]) if (b) gl.deleteBuffer(b);
}

function uploadAttr(
  gl: WebGL2RenderingContext, loc: number, data: ArrayBufferView, size: number, type: number,
): WebGLBuffer {
  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, type, false, 0, 0);
  return buf;
}

function ensureMesh(res: GlResources, mesh: GpuMeshInput): GlMeshBuffers {
  if (res.meshCache && res.meshCache.mesh === mesh) return res.meshCache;
  const { gl } = res;
  if (res.meshCache) destroyMeshCache(gl, res.meshCache);

  const nv = Math.floor(mesh.positions.length / 3);
  const restPositions = mesh.restPositions && mesh.restPositions.length >= nv * 3 ? mesh.restPositions : mesh.positions;
  const { aabbMin, aabbExtent } = computeMeshRestAabb(restPositions, mesh.aabbMin, mesh.aabbExtent);

  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const posBuf = uploadAttr(gl, 0, mesh.positions, 3, gl.FLOAT);
  const nrmBuf = uploadAttr(gl, 1, mesh.normals, 3, gl.FLOAT);
  let partBuf: WebGLBuffer | null = null;
  if (mesh.partIds && mesh.partIds.length === nv) partBuf = uploadAttr(gl, 2, mesh.partIds, 1, gl.UNSIGNED_BYTE);
  else { gl.disableVertexAttribArray(2); gl.vertexAttrib1f(2, 1); }

  let toneBuf: WebGLBuffer | null = null;
  if (mesh.tones && mesh.tones.length === nv) toneBuf = uploadAttr(gl, 3, mesh.tones, 1, gl.FLOAT);
  else { gl.disableVertexAttribArray(3); gl.vertexAttrib1f(3, 1); }

  const restBuf = uploadAttr(gl, 4, restPositions, 3, gl.FLOAT);

  const idxBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const indexType = mesh.indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
  res.meshCache = {
    mesh, vao, posBuf, nrmBuf, restBuf, idxBuf, partBuf, toneBuf,
    indexCount: mesh.indices.length, indexType, aabbMin, aabbExtent,
  };
  return res.meshCache;
}

function selectActivePortals(layers: readonly PortalWindowLayerSpec[] | undefined): PortalWindowLayerSpec[] {
  if (!layers || layers.length === 0) return [];
  const visible = layers.filter((p) => p.visible !== false);
  const solo = visible.filter((p) => p.solo === true);
  return solo.length > 0 ? solo : visible;
}

function toCpuMesh(mesh: GpuMeshInput): MeshGeometryBuffers {
  return {
    positions: mesh.positions,
    normals: mesh.normals,
    indices: mesh.indices instanceof Uint16Array ? new Uint32Array(mesh.indices) : mesh.indices,
    partIds: mesh.partIds,
    tones: mesh.tones,
    restPositions: mesh.restPositions,
    aabbMin: mesh.aabbMin,
    aabbExtent: mesh.aabbExtent,
  };
}

function lerpRgbTuple(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  const u = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u),
  ];
}

function sampleHexRamp(ramp: readonly [number, number, number][], t: number): [number, number, number] {
  const n = ramp.length;
  if (n === 0) return [0, 0, 0];
  if (n === 1) return [ramp[0][0], ramp[0][1], ramp[0][2]];
  const u = clamp01(t) * (n - 1);
  const i0 = Math.min(n - 2, Math.floor(u));
  return lerpRgbTuple(ramp[i0], ramp[i0 + 1], u - i0);
}

/** CPU exact twin of upgraded `PASS2_UBER_FRAG` v2 kernels (`B06`, `B10 v3`, `F30`, `E25`, `D16`, `A01`, plus overrides). */
function shadeV2CartridgeCpu(
  gbuf: TwoSidedMeshGbuffer,
  baseField: CartridgeSurfaceField,
  torchField: CartridgeSurfaceField,
  spec: StyleCartridgeSpec,
  ov: LayerStyleOverride | undefined,
  opts: GpuViewportRenderOptions,
  lightDir: readonly [number, number, number],
): Uint8Array {
  const w = gbuf.width;
  const h = gbuf.height;
  const mode = ov?.passMode ?? 'cartridge';
  if (mode !== 'cartridge') {
    return shadeGbufferWithOverride(gbuf, spec.id, ov, { field: torchField, lightDir }).rgba;
  }

  const effSpec = applyCartridgeStyleOverride(spec, ov);
  const kid = resolveGpuKernelId(spec.id);
  const cs = Math.max(0.25, ov?.cellScale ?? 1);
  const contrast = ov?.contrast ?? 1;
  const gridOp = ov?.gridOpacity ?? 0.25;
  const bg = hexToRgbTuple(effSpec.bgHex);
  const accent = hexToRgbTuple(effSpec.accentHex);
  const ink = hexToRgbTuple(ov?.inkHex ? normalizeHex6(ov.inkHex, '141210') : resolveDefaultCartridgeInkHex(effSpec));
  const ramp = effSpec.paletteRamp.map(hexToRgbTuple);

  let rgba: Uint8Array;

  if (kid === GPU_KERNEL_IDS.dore_flow_hatch) {
    const paperRgb: [number, number, number] = ov?.bgHex ? bg : [244, 239, 230];
    const inkRgb: [number, number, number] = ov?.inkHex ? ink : [20, 18, 16];
    const shadedLumaBuf = new Uint8Array(w * h * 4);
    for (let k = 0; k < w * h; k++) {
      const o = k * 4;
      if (gbuf.diffuseRgba[o + 3] === 0) continue;
      const cl = clamp01((torchField.luma[k] - 0.5) * contrast + 0.5);
      const byte = Math.round(cl * 255);
      shadedLumaBuf[o] = shadedLumaBuf[o + 1] = shadedLumaBuf[o + 2] = byte;
      shadedLumaBuf[o + 3] = 255;
    }
    rgba = shadeGbufferSurfaceAnchoredEngraving(
      {
        width: w,
        height: h,
        diffuseRgba: shadedLumaBuf,
        normalRgba: gbuf.normalRgba,
        partIds: gbuf.partIds,
        objPosU16: gbuf.objPosU16,
        rim: torchField.rim,
      },
      {
        ground: true,
        targetPeriodPx: 4.5 * cs,
        paperRgb,
        inkRgb,
        accentRgb: accent,
      },
    ).rgba;
  } else if (kid === GPU_KERNEL_IDS.risograph_2ink && !ov?.bgHex && !ov?.inkHex && !ov?.rampHexes) {
    rgba = applyB10RisographV3(gbuf, {
      field: torchField,
      ground: true,
      drumSlipPx: opts.drumSlipPx,
      audioMod: opts.audioMod,
      cellPx: 3.6 * cs,
    }).rgba;
  } else if (kid === GPU_KERNEL_IDS.neoswiss_architectural_grid) {
    rgba = new Uint8Array(w * h * 4);
    const darkInk = Math.abs((0.299 * ink[0] + 0.587 * ink[1] + 0.114 * ink[2] - (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2])) / 255) > 0.25
      ? ink
      : (ramp[0] ?? [20, 18, 16]);
    const colStep = Math.max(8, Math.floor(w / (12 * cs)));
    for (let y = 0; y < h; y++) {
      const dy = Math.floor((y + 0.5) / cs);
      for (let x = 0; x < w; x++) {
        const dx = Math.floor((x + 0.5) / cs);
        const k = y * w + x;
        const o = k * 4;
        const gridLine = dx % 16 === 0 || dy % 16 === 0 ? gridOp * 0.45 : 0;
        if (baseField.sdf[k] > 0) {
          const hair = dx % colStep === 0 ? 0.55 : dy % (colStep * 2) === 0 ? 0.22 : 0;
          const c = lerpRgbTuple(bg, darkInk, clamp01(hair + gridLine * 0.35));
          rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
          continue;
        }
        if (torchField.rim[k] > 0.72) {
          rgba[o] = darkInk[0]; rgba[o + 1] = darkInk[1]; rgba[o + 2] = darkInk[2]; rgba[o + 3] = 255;
          continue;
        }
        if (baseField.part[k] === PART_ACCENT) {
          rgba[o] = accent[0]; rgba[o + 1] = accent[1]; rgba[o + 2] = accent[2]; rgba[o + 3] = 255;
          continue;
        }
        const cLuma = clamp01((torchField.luma[k] - 0.5) * contrast + 0.5);
        const oy = gbuf.objPosU16[k * 3 + 1] / 65535;
        const rad = Math.sqrt((x + 0.5 - w * 0.5) ** 2 + (y + 0.5 - h * 0.5) ** 2);
        const rawRing = (rad + baseField.nx[k] * 3 + oy * 4) / (5 * cs);
        const ring = rawRing - Math.floor(rawRing);
        const strokeW = (1 - cLuma) * 0.46;
        const c = Math.abs(ring - 0.5) < strokeW ? darkInk : lerpRgbTuple(bg, darkInk, (1 - cLuma) * 0.12);
        rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
      }
    }
  } else if (kid === GPU_KERNEL_IDS.hologram_pointcloud) {
    // E25: uses un-double-torched `baseField`, non-flipped top-down `torchUV`, and `gObjPos` scanner-fan lattice.
    rgba = new Uint8Array(w * h * 4);
    const r1 = sampleHexRamp(ramp, 0.25);
    const r2 = sampleHexRamp(ramp, 0.5);
    const r3 = sampleHexRamp(ramp, 0.75);
    const minDim = Math.max(1, Math.min(w, h));
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h;
      const dpy = Math.floor((y + 0.5) / cs);
      const cyCell = Math.floor(dpy / 3);
      const subY = dpy - cyCell * 3;
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w;
        const dpx = Math.floor((x + 0.5) / cs);
        const cxCell = Math.floor(dpx / 3);
        const subX = dpx - cxCell * 3;
        const hCell = detHash01(cxCell, cyCell, 25);
        const jx = Math.min(2, Math.floor(hCell * 3));
        const jy = Math.min(2, Math.floor(detHash01(cxCell, cyCell, 251) * 3));
        const manh = Math.abs(subX - jx) + Math.abs(subY - jy);
        const isCore = manh === 0;
        const gridLine = dpx % 16 === 0 || dpy % 16 === 0 ? gridOp * 0.45 : 0;
        const k = y * w + x;
        const o = k * 4;

        if (baseField.sdf[k] > 0) {
          let c: [number, number, number] = bg;
          if (isCore) {
            const edgeMag = baseField.mag[k];
            const cdx = x + 0.5 - w * 0.5;
            const cdy = (y + 0.5 - h * 0.58) * 1.35;
            const ringBand = sin((Math.sqrt(cdx * cdx + cdy * cdy) / minDim) * 52);
            if (edgeMag > 0.04 && hCell < clamp01(edgeMag * 2.4) * 0.85) {
              c = lerpRgbTuple(bg, lerpRgbTuple(r2, r3, clamp01(edgeMag * 2)), clamp01(0.4 + edgeMag * 1.4));
            } else if ((ringBand > 0.78 && hCell > 0.84) || (gridLine > 0.15 && hCell > 0.88)) {
              c = lerpRgbTuple(r1, r2, clamp01(ringBand));
            }
          }
          rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
          continue;
        }

        const nx = baseField.nx[k], ny = baseField.ny[k], nz = baseField.nz[k];
        let torch: number;
        if (opts.torchUV) {
          const tdx = opts.torchUV[0] - u;
          const tdy = opts.torchUV[1] - v;
          const tdz = 0.42;
          const tLen = Math.sqrt(tdx * tdx + tdy * tdy + tdz * tdz) || 1;
          const ndt = Math.max(0, (nx * tdx - ny * tdy + nz * tdz) / tLen);
          torch = clamp01((ndt / (1 + (tdx * tdx + tdy * tdy) * 3.8)) * 1.28);
        } else {
          torch = Math.max(0, (nx * 0.55 - ny * 0.35 + nz * 0.76) / Math.sqrt(1.0026));
        }

        const cLuma = clamp01((baseField.luma[k] - 0.5) * contrast + 0.5);
        const energy = clamp01(Math.max(torch * 0.84 + cLuma * 0.22, torch * 0.46 + cLuma * 0.54));
        const rim = baseField.rim[k];
        let c: [number, number, number];

        if (baseField.part[k] === PART_ACCENT) {
          c = isCore || rim > 0.55 ? ink : manh === 1 && hCell < 0.72 ? accent : lerpRgbTuple(bg, accent, 0.42 + 0.38 * energy);
        } else if (rim > 0.68) {
          const rimDot = isCore || manh === 1 || rim > 0.86 || ((dpx ^ dpy) & 1) === 0;
          c = rimDot ? lerpRgbTuple(r3, ink, clamp01((energy - 0.52) * 1.8)) : r2;
        } else {
          const ox = gbuf.objPosU16[k * 3] / 65535;
          const oy = gbuf.objPosU16[k * 3 + 1] / 65535;
          const oz = gbuf.objPosU16[k * 3 + 2] / 65535;
          const objHash = (detHash3U32(Math.floor(ox * 48), Math.floor(oy * 48), Math.floor(oz * 48), 25) & 1023) / 1023;
          const fanAngle = atan2(ox - 0.5, oz - 0.5 + 1e-4);
          const ringWave = sin(oy * 88 + nz * 2.4) * 0.78 + cos(fanAngle * 36) * 0.32;
          if (energy >= 0.3) {
            const tActive = (energy - 0.3) / 0.7;
            const tHot = clamp01((energy - 0.6) / 0.28);
            const hit =
              (ringWave > 0.12 - 0.12 * tHot && (isCore || (manh === 1 && ringWave > 0.52 - 0.36 * tHot && objHash < 0.36 + 0.54 * tActive))) ||
              (isCore && (objHash < 0.22 + 0.68 * tActive || baseField.mag[k] > 0.32));
            if (hit) {
              const coolPt = isCore && ringWave > 0.4
                ? r3
                : lerpRgbTuple(r2, r3, clamp01(0.28 + 0.72 * clamp01((energy - 0.3) / 0.36) * (isCore ? 1 : 0.55)));
              const warmPt = lerpRgbTuple(accent, ink, isCore ? 0.45 + 0.55 * tHot : 0.28 * tHot);
              c = lerpRgbTuple(coolPt, warmPt, tHot * tHot * (3 - 2 * tHot));
            } else {
              c = lerpRgbTuple(bg, r1, (0.2 + 0.36 * tActive) * Math.max(0, ringWave));
            }
          } else {
            const tLow = clamp01(energy / 0.3);
            if (isCore && ringWave > 0.34 - 0.32 * tLow && objHash < 0.14 + 0.66 * tLow) {
              c = tLow > 0.65 && ringWave > 0.7 ? lerpRgbTuple(r1, r2, (tLow - 0.65) * 1.8) : r1;
            } else {
              c = bg;
            }
          }
        }
        rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
      }
    }
  } else if (kid === GPU_KERNEL_IDS.cauchy_pbr_noir) {
    // D16: Real Smith-GGX microfacet BRDF + subtle analytic spot-fog + 3-wavelength Cauchy dispersion.
    rgba = new Uint8Array(w * h * 4);
    const ll = Math.sqrt(lightDir[0] ** 2 + lightDir[1] ** 2 + lightDir[2] ** 2) || 1;
    const Lx = lightDir[0] / ll, Ly = lightDir[1] / ll, Lz = lightDir[2] / ll;
    const hLen = Math.sqrt(Lx * Lx + Ly * Ly + (Lz + 1) * (Lz + 1)) || 1;
    const Hx = Lx / hLen, Hy = Ly / hLen, Hz = (Lz + 1) / hLen;
    const hvDot = Math.max(0, Hz);
    const cAx = 0.38 / Math.sqrt(0.38 * 0.38 + 0.925 * 0.925);
    const cAy = 0.925 / Math.sqrt(0.38 * 0.38 + 0.925 * 0.925);

    for (let y = 0; y < h; y++) {
      const uvY = (y + 0.5) / h;
      for (let x = 0; x < w; x++) {
        const uvX = (x + 0.5) / w;
        const k = y * w + x;
        const o = k * 4;
        const cpx = uvX - 0.18;
        const cpy = uvY + 0.08;
        const axial = Math.max(0, cpx * cAx + cpy * cAy);
        const rx = cpx - cAx * axial;
        const ry = cpy - cAy * axial;
        const radial = Math.sqrt(rx * rx + ry * ry);
        const coneW = 0.08 + axial * 0.34;
        const q = radial / Math.max(0.04, coneW);
        const spotFog = exp(-q * q * 1.8) * exp(-axial * 0.75) * 0.22;

        if (torchField.sdf[k] > 0) {
          const gridLine = Math.floor((x + 0.5) / cs) % 16 === 0 || Math.floor((y + 0.5) / cs) % 16 === 0 ? gridOp * 0.45 : 0;
          const fogMix = gridLine > 0 ? clamp01(spotFog + gridLine * 0.35) : 0;
          const c = fogMix > 0 ? lerpRgbTuple(bg, [19, 32, 52], fogMix) : bg;
          rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
          continue;
        }

        const cLuma = clamp01((torchField.luma[k] - 0.5) * contrast + 0.5);
        const rim = torchField.rim[k];
        const part = torchField.part[k];
        if (part === PART_ACCENT) {
          const glow = clamp01(cLuma * 0.78 + rim * 0.32);
          const c = glow < 0.5
            ? lerpRgbTuple([124, 26, 18], [214, 72, 31], glow * 2)
            : lerpRgbTuple([214, 72, 31], [255, 224, 156], (glow - 0.5) * 2);
          rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
          continue;
        }

        const nx = torchField.nx[k], ny = torchField.ny[k], nz = torchField.nz[k];
        const rough = part === 2 ? 0.22 : part === 3 ? 0.48 : 0.32;
        const a2 = rough * rough * rough * rough;
        const ndh = Math.max(0, nx * Hx + ny * Hy + nz * Hz);
        const ndv = Math.max(0.04, nz);
        const ndl = Math.max(0, nx * Lx + ny * Ly + nz * Lz);
        const denom = ndh * ndh * (a2 - 1) + 1;
        const D = a2 / Math.max(1e-5, 3.14159265 * denom * denom);
        const kG = ((rough + 1) * (rough + 1)) * 0.125;
        const G = (ndv / (ndv * (1 - kG) + kG)) * (ndl / (ndl * (1 - kG) + kG));
        const F = 0.06 + 0.94 * pow(1 - hvDot, 5);
        const ggxSpec = clamp01(((D * G * F) / Math.max(0.08, 4 * ndv)) * ndl);

        const shFloor = smooth01(0, 0.54, cLuma);
        const oy = gbuf.objPosU16[k * 3 + 1] / 65535;
        const brush = 0.5 + 0.5 * sin(nx * 9.5 - ny * 4.8 + oy * 12);
        const midBand = smooth01(0.48, 0.9, cLuma) * (0.45 + 0.55 * brush);
        const rimK = clamp01(Math.max(pow(1 - Math.max(0, nz), 3.1) * (0.28 + 0.72 * cLuma), rim * (0.26 + 0.74 * cLuma)));
        const disp = nx * 0.78 - ny * 0.42;
        const cauchyR = clamp01(-disp) * rimK * 0.54;
        const cauchyB = (0.36 + 0.64 * clamp01(disp)) * rimK * 0.8;

        let r = 7 + 13 * shFloor;
        let g = 8 + 18 * shFloor;
        let b = 12 + 27 * shFloor;
        const s1 = clamp01(midBand * 1.35);
        const s2 = smooth01(0.46, 0.95, midBand);
        r += (56 - r) * s1; g += (71 - g) * s1; b += (102 - b) * s1;
        r += (158 - r) * s2; g += (181 - g) * s2; b += (219 - b) * s2;
        r += (245 - r) * clamp01(ggxSpec * 0.88);
        g += (249 - g) * clamp01(ggxSpec * 0.88);
        b += (255 - b) * clamp01(ggxSpec * 0.88);
        r += (246 - r) * cauchyR; g += (168 - g) * (cauchyR * 0.74); b += (88 - b) * (cauchyR * 0.32);
        r += (accent[0] - r) * (cauchyB * 0.42); g += (accent[1] - g) * (cauchyB * 0.86); b += (accent[2] - b) * cauchyB;
        r += 12 * spotFog; g += 20 * spotFog; b += 33 * spotFog;
        rgba[o] = Math.round(Math.max(0, Math.min(255, r)));
        rgba[o + 1] = Math.round(Math.max(0, Math.min(255, g)));
        rgba[o + 2] = Math.round(Math.max(0, Math.min(255, b)));
        rgba[o + 3] = 255;
      }
    }
  } else if (kid === GPU_KERNEL_IDS.chrome_reflection && gbuf.normalRgba && !ov?.bgHex && !ov?.inkHex && !ov?.rampHexes) {
    const chrome = applyA01AnalyticChrome3d(gbuf, {
      field: torchField,
      ground: true,
      audioMod: opts.audioMod ?? {},
    });
    rgba = chrome ? chrome.rgba : shadeGbufferWithOverride(gbuf, spec.id, ov, { field: torchField, lightDir }).rgba;
  } else {
    rgba = shadeGbufferWithOverride(gbuf, spec.id, ov, { field: torchField, lightDir }).rgba;
  }

  if (ov?.invert && (kid === GPU_KERNEL_IDS.dore_flow_hatch || kid === GPU_KERNEL_IDS.risograph_2ink || kid === GPU_KERNEL_IDS.neoswiss_architectural_grid || kid === GPU_KERNEL_IDS.hologram_pointcloud || kid === GPU_KERNEL_IDS.cauchy_pbr_noir || kid === GPU_KERNEL_IDS.chrome_reflection)) {
    for (let o = 0; o < rgba.length; o += 4) {
      rgba[o] = 255 - rgba[o];
      rgba[o + 1] = 255 - rgba[o + 1];
      rgba[o + 2] = 255 - rgba[o + 2];
    }
  }
  return rgba;
}

function compositePortalCpu(
  baseRgba: Uint8Array,
  gbuf: TwoSidedMeshGbuffer,
  baseField: CartridgeSurfaceField,
  torchField: CartridgeSurfaceField,
  layer: PortalWindowLayerSpec,
  w: number,
  h: number,
  tSec: number,
  lightDir: readonly [number, number, number],
  opts: GpuViewportRenderOptions,
): void {
  const spec = resolveGpuCartridgeSpec(layer.cartridgeId);
  const ov = layer.styleOverride;
  const layerImg = shadeV2CartridgeCpu(gbuf, baseField, torchField, spec, ov, opts, lightDir);
  const rect = evalPortalRectAt(layer, tSec, 6.0, w, h);
  const ink = hexToRgbTuple(normalizeHex6(ov?.inkHex, resolveDefaultCartridgeInkHex(spec)));
  const tH = layer.shape === 'os_window' && layer.showTitlebar !== false ? Math.min(Math.max(16, Math.round(w * 0.036)), rect.h - 1) : 0;
  const cx = rect.x + rect.w * 0.5, cy = rect.y + rect.h * 0.5, rad = Math.min(rect.w, rect.h) * 0.5;
  const splitX = rect.x + (rect.w >> 1);
  const y0 = layer.shape === 'split' ? 0 : Math.max(0, rect.y);
  const y1 = layer.shape === 'split' ? h : Math.min(h, rect.y + rect.h);
  const x0 = layer.shape === 'split' ? Math.max(0, splitX) : Math.max(0, rect.x);
  const x1 = layer.shape === 'split' ? w : Math.min(w, rect.x + rect.w);

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let border = false, title = false;
      if (layer.shape === 'circle') {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d > rad) continue;
        border = Math.abs(d - rad) < 1.5;
      } else if (layer.shape === 'split') {
        border = Math.abs(x - splitX) < 1.5;
      } else if (tH > 0 && y < rect.y + tH) {
        title = true;
        border = y === rect.y || y === rect.y + tH - 1 || x === rect.x || x === rect.x + rect.w - 1;
      } else {
        border = x === rect.x || x === rect.x + rect.w - 1 || y === rect.y || y === rect.y + rect.h - 1;
      }
      const o = (y * w + x) * 4;
      if (title) {
        baseRgba[o] = border ? 0x1c : 0xf4;
        baseRgba[o + 1] = border ? 0x25 : 0xf6;
        baseRgba[o + 2] = border ? 0x40 : 0xfc;
      } else if (border) {
        baseRgba[o] = ink[0]; baseRgba[o + 1] = ink[1]; baseRgba[o + 2] = ink[2];
      } else {
        baseRgba[o] = layerImg[o]; baseRgba[o + 1] = layerImg[o + 1]; baseRgba[o + 2] = layerImg[o + 2];
      }
      baseRgba[o + 3] = 255;
    }
  }
}

export class GpuViewportEngine {
  readonly backend: GpuBackendKind;
  readonly pboRing: PboAsyncReadbackRing;
  private glRes: GlResources | null;

  constructor(gl?: WebGL2RenderingContext | null) {
    this.glRes = gl ? initGlResources(gl) : null;
    this.backend = this.glRes ? 'webgl2' : 'cpu_fallback';
    this.pboRing = new PboAsyncReadbackRing(this.glRes?.gl ?? null, { slots: 3, flipY: true });
  }

  renderFrame(mesh: GpuMeshInput, opts: GpuViewportRenderOptions): { rgba: Uint8Array; stats: GpuFrameStats } {
    const w = opts.width, h = opts.height;
    if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) {
      throw new Error(`GpuViewportEngine.renderFrame: invalid size ${w}x${h}`);
    }
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const spec = resolveGpuCartridgeSpec(opts.cartridgeId);
    const resolved = resolveEffectiveComputeMode(opts.computeMode, {
      webgl2: Boolean(this.glRes),
      webgpu: false,
      softwareRasterizer: false,
    });
    const useGl = resolved.mode === 'gpu_fast' && this.glRes !== null;
    const rgba = useGl ? this.renderWebgl2(this.glRes!, mesh, opts, spec) : this.renderCpuFallback(mesh, opts, spec);
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const stats: GpuFrameStats = {
      backend: useGl ? 'webgl2' : 'cpu_fallback',
      width: w,
      height: h,
      frameTimeMs: Math.max(0, t1 - t0),
      cartridgeId: opts.cartridgeId,
      ...(opts.computeSha256 === true ? { sha256: sha256Hex(rgba) } : {}),
      ai_generated_pixels: 0,
    };
    return { rgba, stats };
  }

  renderFrameWithReceipt(
    mesh: GpuMeshInput,
    opts: GpuViewportRenderOptions,
    seed = 0,
  ): GpuFrameReceiptResult {
    const resolved = resolveEffectiveComputeMode(opts.computeMode, {
      webgl2: Boolean(this.glRes),
      webgpu: false,
      softwareRasterizer: false,
    });
    const computeMode: EffectiveComputeMode = resolved.mode;
    const renderBackend = computeMode === 'gpu_fast' && this.glRes ? 'webgl2_mrt4' : 'cpu_exact_raster';
    const crossVendorBitExact = computeMode === 'cpu_exact';

    const res = this.renderFrame(mesh, { ...opts, computeSha256: true });
    const spec = resolveGpuCartridgeSpec(opts.cartridgeId);
    const png = encodePng(opts.width, opts.height, res.rgba);
    const receipt = createProvenanceReceipt({
      bundleId: 'gpu_viewport_frame',
      seed,
      styleCartridges: [spec.id],
      kernels: [spec.kernel],
      assets: [{ path: 'frame.png', bytes: png.length, sha256: sha256Hex(png), dimensions: [opts.width, opts.height], format: 'png' }],
      computeMode,
      renderBackend,
      crossVendorBitExact,
    });
    return {
      rgba: res.rgba,
      stats: res.stats,
      receipt,
      computeMode,
      renderBackend,
      crossVendorBitExact,
    };
  }

  captureReceipt(
    mesh: GpuMeshInput,
    opts: GpuViewportRenderOptions,
    seed = 0,
  ): GpuFrameReceiptResult {
    return this.renderFrameWithReceipt(mesh, opts, seed);
  }

  /**
   * Render one frame into the 3-slot async `PIXEL_PACK_BUFFER` ring (`enqueueReadback`),
   * returning the oldest completed frame (`null` during initial ring warmup on hardware WebGL2).
   */
  enqueueStreamFrame(mesh: GpuMeshInput, opts: GpuViewportRenderOptions): Uint8Array | null {
    const resolved = resolveEffectiveComputeMode(opts.computeMode, {
      webgl2: Boolean(this.glRes),
      webgpu: false,
      softwareRasterizer: false,
    });
    if (resolved.mode !== 'gpu_fast' || !this.glRes) {
      return this.renderFrame(mesh, opts).rgba;
    }
    const spec = resolveGpuCartridgeSpec(opts.cartridgeId);
    this.drawWebgl2Passes(this.glRes, mesh, opts, spec);
    const frame = this.pboRing.enqueueReadback(opts.width, opts.height);
    this.glRes.gl.bindFramebuffer(this.glRes.gl.FRAMEBUFFER, null);
    return frame ? frame.rgba : null;
  }

  /** Flush any remaining in-flight async PBO frames in ascending frame order. */
  /**
   * Shade an arbitrary CPU/Bridge `CartridgeGbuffer` through the WebGL2 Pass-2 `#version 300 es`
   * Uber-Cartridge shader (`gpu_fast`) or deterministic `applyStyleCartridgeToGbuffer` (`cpu_exact`).
   */
  shadeGbuffer(
    gbuf: CartridgeGbuffer,
    cartridgeId: string,
    opts: Omit<GpuViewportRenderOptions, 'width' | 'height' | 'cartridgeId'> & { readonly texelScale?: number } = {},
  ): { rgba: Uint8Array; stats: GpuFrameStats } {
    const w = gbuf.width, h = gbuf.height;
    if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) {
      throw new Error(`GpuViewportEngine.shadeGbuffer: invalid size ${w}x${h}`);
    }
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const spec = resolveGpuCartridgeSpec(cartridgeId);
    const resolved = resolveEffectiveComputeMode(opts.computeMode ?? 'gpu_fast', {
      webgl2: Boolean(this.glRes),
      webgpu: false,
      softwareRasterizer: false,
    });
    const useGl = resolved.mode === 'gpu_fast' && this.glRes !== null;
    let rgba: Uint8Array;
    if (useGl) {
      rgba = this.shadeGbufferWebgl2(this.glRes!, gbuf, { ...opts, width: w, height: h, cartridgeId: spec.id }, spec);
    } else {
      const lightDir = opts.lightDir ? ([opts.lightDir[0], opts.lightDir[1], opts.lightDir[2]] as [number, number, number]) : undefined;
      rgba = applyStyleCartridgeToGbuffer(spec.id, gbuf, {
        ground: true,
        lightDir,
        texelScale: opts.texelScale ?? opts.cellScale ?? 1,
      }).rgba;
    }
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      rgba,
      stats: {
        backend: useGl ? 'webgl2' : 'cpu_fallback',
        width: w,
        height: h,
        frameTimeMs: Math.max(0, t1 - t0),
        cartridgeId: spec.id,
        ...(opts.computeSha256 === true ? { sha256: sha256Hex(rgba) } : {}),
        ai_generated_pixels: 0,
      },
    };
  }

  flushStreamFrames(): Uint8Array[] {
    return this.pboRing.flushAll().map((f) => f.rgba);
  }

  dispose(): void {
    this.pboRing.dispose();
    if (!this.glRes) return;
    const { gl, pass1Prog, xrayProg, pass2Prog, fullscreenVao, asciiTex, defaultReliefTex, reliefTex, target, meshCache } = this.glRes;
    if (target) destroyTarget(gl, target);
    if (meshCache) destroyMeshCache(gl, meshCache);
    gl.deleteVertexArray(fullscreenVao);
    gl.deleteTexture(asciiTex);
    gl.deleteTexture(defaultReliefTex);
    if (reliefTex) gl.deleteTexture(reliefTex);
    for (const p of [pass1Prog, xrayProg, pass2Prog]) gl.deleteProgram(p);
    this.glRes = null;
  }

  private renderCpuFallback(mesh: GpuMeshInput, opts: GpuViewportRenderOptions, spec: StyleCartridgeSpec): Uint8Array {
    const w = opts.width, h = opts.height, lightDir = opts.lightDir ?? DEFAULT_LIGHT, tSec = opts.timeSec ?? 0;
    const lumaWin = opts.lumaWindow ?? { lo: 0, hi: 1 };
    const gbuf = rasterizeMeshTwoSidedGbuffer(toCpuMesh(mesh), w, h, { yawRad: tSec * 0.5, pitchRad: 0.14, zoom: 1, lightDir });
    const baseField = buildCartridgeSurfaceField(gbuf, { lightDir, luma: lumaWin });

    const reliefPlate = opts.reliefPlate ?? (opts.reliefStrength && opts.reliefStrength > 0 ? buildStarterReliefPlate('cotton_rag', 64) : null);
    const reliefStrength = opts.reliefStrength ?? (opts.reliefPlate ? 0.65 : 0);

    // Apply exact `evalSharedSurfacePrelude` + RNM dual-layer relief + Companion Environment Mode (`0..2`).
    for (let y = 0; y < h; y++) {
      const uvY = (y + 0.5) / h;
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        if (baseField.sdf[k] > 0) continue;
        const uvX = (x + 0.5) / w;
        const o = k * 4;
        const mNx = baseField.nx[k], mNy = baseField.ny[k], mNz = baseField.nz[k];
        let sNx = mNx, sNy = mNy, sNz = mNz;
        let cavityAO = 1;
        if (reliefPlate && reliefStrength > 0) {
          const rel = sampleMediumRelief(reliefPlate, x + 0.5, y + 0.5, 1);
          const rnm = blendNormalsRnm(mNx, mNy, mNz, rel.microNx, rel.microNy, reliefStrength);
          sNx = rnm.nx; sNy = rnm.ny; sNz = rnm.nz;
          cavityAO = 1 - (1 - rel.cavityAO) * clamp01(reliefStrength);
        }
        const prelude = evalSharedSurfacePrelude({
          x,
          y,
          width: w,
          height: h,
          diffuseR: gbuf.diffuseRgba[o],
          diffuseG: gbuf.diffuseRgba[o + 1],
          diffuseB: gbuf.diffuseRgba[o + 2],
          nx: sNx,
          ny: sNy,
          nz: sNz,
          quantizeNormal8: true,
          lightDir,
          lumaLo: lumaWin.lo,
          lumaHi: lumaWin.hi,
          shadow: baseField.shadow[k],
          cavityAO,
        });
        baseField.luma[k] = evalCompanionEnvLuma({
          shadedLuma: prelude.shadedLuma,
          envMode: opts.envMode,
          nx: prelude.qNx,
          ny: prelude.qNy,
          nz: prelude.qNz,
          lightDir,
          uvX,
          uvY,
          torchUV: opts.torchUV,
        });
      }
    }

    // Separate `torchField` from `baseField` so E25 (`kid == 9`) never suffers double-torch amplification.
    let torchField = baseField;
    if (opts.torchUV) {
      torchField = {
        ...baseField,
        luma: Float64Array.from(baseField.luma),
      };
      const [tx, ty] = opts.torchUV;
      for (let y = 0; y < h; y++) {
        const v = (y + 0.5) / h;
        for (let x = 0; x < w; x++) {
          const k = y * w + x;
          if (torchField.sdf[k] > 0) continue;
          const dx = tx - (x + 0.5) / w, dy = ty - v, dz = 0.35;
          const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
          const ndt = Math.max(0, (torchField.nx[k] * dx - torchField.ny[k] * dy + torchField.nz[k] * dz) / len);
          torchField.luma[k] = clamp01(torchField.luma[k] * 0.72 + (ndt / (1 + (dx * dx + dy * dy) * 5)) * 0.85);
        }
      }
    }

    const baseOv: LayerStyleOverride = {
      passMode: opts.passMode, bgHex: opts.bgHex, inkHex: opts.inkHex, accentHex: opts.accentHex,
      rampHexes: opts.rampHexes, cellScale: opts.cellScale, contrast: opts.contrast,
      invert: opts.invert, gridOpacity: opts.gridOpacity,
    };
    const hasOv = Object.values(baseOv).some((v) => v !== undefined);
    const rgba = shadeV2CartridgeCpu(gbuf, baseField, torchField, spec, hasOv ? baseOv : undefined, opts, lightDir);

    if (opts.envMode && opts.envMode !== 'dry_rag') {
      for (let y = 0; y < h; y++) {
        const uvY = (y + 0.5) / h;
        for (let x = 0; x < w; x++) {
          const k = y * w + x;
          const o = k * 4;
          const [tr, tg, tb] = applyCompanionEnvRgbTint(
            [rgba[o], rgba[o + 1], rgba[o + 2]],
            baseField.sdf[k] <= 0,
            opts.envMode,
            uvY,
            baseField.luma[k],
          );
          rgba[o] = tr; rgba[o + 1] = tg; rgba[o + 2] = tb;
        }
      }
    }

    for (const layer of selectActivePortals(opts.portalLayers)) {
      compositePortalCpu(rgba, gbuf, baseField, torchField, layer, w, h, tSec, lightDir, opts);
    }
    return rgba;
  }

  private drawWebgl2Passes(res: GlResources, mesh: GpuMeshInput, opts: GpuViewportRenderOptions, spec: StyleCartridgeSpec): void {
    const { gl } = res, w = opts.width, h = opts.height, target = ensureTarget(res, w, h), glMesh = ensureMesh(res, mesh);
    const lightDir = opts.lightDir ?? DEFAULT_LIGHT, tSec = opts.timeSec ?? 0;
    const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
    const setPass1Cam = (p: WebGLProgram): void => {
      gl.useProgram(p);
      for (const [k, v] of [['uYawRad', tSec * 0.5], ['uPitchRad', 0.14], ['uZoom', 1], ['uAspect', w / h], ['uCamDist', 4]] as const) {
        gl.uniform1f(loc(p, k), v);
      }
      gl.uniform3f(loc(p, 'uAabbMin'), glMesh.aabbMin[0], glMesh.aabbMin[1], glMesh.aabbMin[2]);
      gl.uniform3f(loc(p, 'uAabbExtent'), glMesh.aabbExtent[0], glMesh.aabbExtent[1], glMesh.aabbExtent[2]);
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.gbufFbo);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    setPass1Cam(res.pass1Prog);
    gl.uniform3f(loc(res.pass1Prog, 'uLightDir'), lightDir[0], lightDir[1], lightDir[2]);
    gl.bindVertexArray(glMesh.vao);
    gl.drawElements(gl.TRIANGLES, glMesh.indexCount, glMesh.indexType, 0);

    const portals = selectActivePortals(opts.portalLayers).slice(0, 8);
    const needsXray =
      opts.passMode === 'xray_translucent' ||
      resolveGpuKernelId(spec.id) === GPU_KERNEL_IDS.xray_4pass ||
      portals.some((p) => p.styleOverride?.passMode === 'xray_translucent' || resolveGpuKernelId(p.cartridgeId) === GPU_KERNEL_IDS.xray_4pass);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.xrayFbo);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (needsXray) {
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      setPass1Cam(res.xrayProg);
      gl.drawElements(gl.TRIANGLES, glMesh.indexCount, glMesh.indexType, 0);
      gl.disable(gl.BLEND);
    }

    const reliefPlate = opts.reliefPlate ?? (opts.reliefStrength && opts.reliefStrength > 0 ? buildStarterReliefPlate('cotton_rag', 64) : null);
    const reliefTex = ensureReliefTexture(res, reliefPlate);
    const reliefStrength = opts.reliefStrength ?? (opts.reliefPlate ? 0.65 : 0);
    this.runPass2Shader(res, target, w, h, opts, spec, portals, lightDir, tSec, reliefTex, reliefStrength);
  }

  private shadeGbufferWebgl2(
    res: GlResources,
    gbuf: CartridgeGbuffer,
    opts: GpuViewportRenderOptions & { readonly texelScale?: number },
    spec: StyleCartridgeSpec,
  ): Uint8Array {
    const { gl } = res, w = gbuf.width, h = gbuf.height, target = ensureTarget(res, w, h);
    const lightDir = opts.lightDir ?? DEFAULT_LIGHT, tSec = opts.timeSec ?? 0;
    const nPx = w * h * 4;
    const diffFlip = new Uint8Array(nPx);
    const normFlip = new Uint8Array(nPx);
    const metaFlip = new Uint8Array(nPx);
    const objFlip = new Uint8Array(nPx);
    const portals = selectActivePortals(opts.portalLayers).slice(0, 8);
    const needsXray =
      opts.passMode === 'xray_translucent' ||
      resolveGpuKernelId(spec.id) === GPU_KERNEL_IDS.xray_4pass ||
      portals.some((p) => p.styleOverride?.passMode === 'xray_translucent' || resolveGpuKernelId(p.cartridgeId) === GPU_KERNEL_IDS.xray_4pass);
    const xrayFlip = needsXray ? new Uint8Array(nPx) : null;

    const srcDiff = gbuf.diffuseRgba;
    const srcNorm = gbuf.normalRgba;
    const srcParts = gbuf.partIds;
    const srcDepth = gbuf.depth;
    const srcShadow = gbuf.shadowMask;

    for (let y = 0; y < h; y++) {
      const dstY = h - 1 - y;
      const objYByte = Math.round(((h - 0.5 - y) / h) * 255);
      for (let x = 0; x < w; x++) {
        const sk = y * w + x;
        const so = sk * 4;
        if (srcDiff[so + 3] === 0) continue;
        const doff = (dstY * w + x) * 4;
        diffFlip[doff] = srcDiff[so];
        diffFlip[doff + 1] = srcDiff[so + 1];
        diffFlip[doff + 2] = srcDiff[so + 2];
        diffFlip[doff + 3] = 255;

        const nr = srcNorm && srcNorm[so + 3] > 0 ? srcNorm[so] : 128;
        const ng = srcNorm && srcNorm[so + 3] > 0 ? srcNorm[so + 1] : 128;
        const nb = srcNorm && srcNorm[so + 3] > 0 ? srcNorm[so + 2] : 255;
        normFlip[doff] = nr;
        normFlip[doff + 1] = ng;
        normFlip[doff + 2] = nb;
        normFlip[doff + 3] = 255;

        const partVal = srcParts ? Math.max(0, Math.min(255, Number(srcParts[sk]) || 1)) : 1;
        const dScaled = clamp01(srcDepth ? Number(srcDepth[sk]) : 0.45) * 255;
        const dHi = Math.floor(dScaled);
        const dLo = Math.round((dScaled - dHi) * 255);
        metaFlip[doff] = partVal;
        metaFlip[doff + 1] = dHi;
        metaFlip[doff + 2] = dLo;
        metaFlip[doff + 3] = srcShadow ? srcShadow[sk] : 255;

        objFlip[doff] = Math.round(((x + 0.5) / w) * 255);
        objFlip[doff + 1] = objYByte;
        objFlip[doff + 2] = nb;
        objFlip[doff + 3] = 255;

        if (xrayFlip) {
          const nz = Math.abs(nb / 127.5 - 1);
          const g = 1 - nz;
          const fresnel = 0.14 + 0.92 * g * g;
          xrayFlip[doff] = Math.min(255, Math.round(fresnel * 0.36 * 255));
          xrayFlip[doff + 1] = Math.min(255, Math.round((dScaled / 255) * 0.3 * 255));
          xrayFlip[doff + 2] = 16;
          xrayFlip[doff + 3] = 255;
        }
      }
    }

    const upload = (tex: WebGLTexture, data: Uint8Array): void => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    };
    upload(target.gDiffuseTex, diffFlip);
    upload(target.gNormalTex, normFlip);
    upload(target.gMetaTex, metaFlip);
    upload(target.gObjPosTex, objFlip);
    if (xrayFlip) {
      upload(target.gXrayTex, xrayFlip);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.xrayFbo);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    const reliefPlate = opts.reliefPlate ?? (opts.reliefStrength && opts.reliefStrength > 0 ? buildStarterReliefPlate('cotton_rag', 64) : null);
    const reliefTex = ensureReliefTexture(res, reliefPlate);
    const reliefStrength = opts.reliefStrength ?? (opts.reliefPlate ? 0.65 : 0);
    const passOpts = opts.texelScale && opts.cellScale === undefined ? { ...opts, cellScale: opts.texelScale } : opts;
    gl.viewport(0, 0, w, h);
    this.runPass2Shader(res, target, w, h, passOpts, spec, portals, lightDir, tSec, reliefTex, reliefStrength);
    const frame = this.pboRing.readImmediate(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return frame.rgba;
  }

  private runPass2Shader(
    res: GlResources,
    target: GlTargetFbo,
    w: number,
    h: number,
    opts: GpuViewportRenderOptions,
    spec: StyleCartridgeSpec,
    portals: readonly PortalWindowLayerSpec[],
    lightDir: readonly [number, number, number],
    tSec: number,
    reliefTex: WebGLTexture,
    reliefStrength: number,
  ): void {
    const { gl } = res;
    const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.outFbo);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    const p2 = res.pass2Prog;
    gl.useProgram(p2);
    const texs = [
      target.gDiffuseTex,
      target.gNormalTex,
      target.gMetaTex,
      target.gXrayTex,
      res.asciiTex,
      target.gObjPosTex,
      reliefTex,
    ];
    const samplerNames = ['uGDiffuse', 'uGNormal', 'uGMeta', 'uGXray', 'uAsciiAtlas', 'uGObjPos', 'uReliefTex'] as const;
    for (let u = 0; u < texs.length; u++) {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, texs[u]);
      gl.uniform1i(loc(p2, samplerNames[u]), u);
    }

    const rampSrc = opts.rampHexes && opts.rampHexes.length >= 2 ? opts.rampHexes : spec.paletteRamp;
    const rampFlat = new Float32Array(24), rampLen = Math.min(8, rampSrc.length);
    for (let i = 0; i < rampLen; i++) rampFlat.set(hexVec3(rampSrc[i], '000000'), i * 3);
    const u1f = (n: string, v: number) => gl.uniform1f(loc(p2, n), v);
    const u1i = (n: string, v: number) => gl.uniform1i(loc(p2, n), v);
    const u3f = (n: string, v: readonly [number, number, number]) => gl.uniform3f(loc(p2, n), v[0], v[1], v[2]);
    gl.uniform2f(loc(p2, 'uResolution'), w, h);
    u1i('uKernelId', resolveGpuKernelId(spec.id));
    u1i('uPassMode', PASS_MODE_ID[opts.passMode ?? 'cartridge']);
    u1f('uTimeSec', tSec);
    u3f('uLightDir', lightDir);
    u3f('uBgColor', hexVec3(opts.bgHex, spec.bgHex));
    u3f('uInkColor', hexVec3(opts.inkHex, resolveDefaultCartridgeInkHex(spec)));
    u3f('uAccentColor', hexVec3(opts.accentHex, spec.accentHex));
    gl.uniform3fv(loc(p2, 'uRamp'), rampFlat);
    u1i('uRampLen', rampLen);
    u1f('uCellScale', opts.cellScale ?? 1);
    u1f('uContrast', opts.contrast ?? 1);
    u1f('uInvert', opts.invert ? 1 : 0);
    u1f('uGridOpacity', opts.gridOpacity ?? 0.25);
    u1f('uHasTorch', opts.torchUV ? 1 : 0);
    gl.uniform2f(loc(p2, 'uTorchUV'), opts.torchUV?.[0] ?? 0.5, opts.torchUV?.[1] ?? 0.5);

    const lumaWin = opts.lumaWindow ?? { lo: 0, hi: 1 };
    u1f('uLumaLo', lumaWin.lo);
    u1f('uLumaHi', lumaWin.hi);
    u1i('uEnvMode', resolveCompanionEnvModeId(opts.envMode));
    u1f('uReliefStrength', reliefStrength);

    const v2u = gpuCartridgeV2Uniforms(spec.id, { audioMod: opts.audioMod, drumSlipPx: opts.drumSlipPx, clarity: opts.clarity });
    u1f('uDrumSlipPx', v2u.uDrumSlipPx);
    u1f('uClarity', v2u.uClarity);
    u1f('uChrome3d', v2u.uChrome3d);
    u1f('uChromeExposure', v2u.uChromeExposure);
    u1f('uRimEnergy', v2u.uRimEnergy);
    u1f('uSparkGain', v2u.uSparkGain);
    u1i('uPortalCount', portals.length);

    if (portals.length > 0) {
      const rects = new Float32Array(32), meta = new Int32Array(32), params = new Float32Array(32);
      const pBg = new Float32Array(24), pInk = new Float32Array(24), pAcc = new Float32Array(24);
      for (let i = 0; i < portals.length; i++) {
        const p = portals[i], pr = evalPortalRectAt(p, tSec, 6.0, w, h), ps = resolveGpuCartridgeSpec(p.cartridgeId), ov = p.styleOverride;
        rects.set([pr.x / w, 1 - (pr.y + pr.h) / h, pr.w / w, pr.h / h], i * 4);
        meta.set([SHAPE_ID[p.shape], PASS_MODE_ID[ov?.passMode ?? 'cartridge'], resolveGpuKernelId(ps.id), ov?.invert ? 1 : 0], i * 4);
        params.set([ov?.cellScale ?? 1, ov?.contrast ?? 1, ov?.gridOpacity ?? 0.25, 0], i * 4);
        pBg.set(hexVec3(ov?.bgHex, ps.bgHex), i * 3);
        pInk.set(hexVec3(ov?.inkHex, resolveDefaultCartridgeInkHex(ps)), i * 3);
        pAcc.set(hexVec3(ov?.accentHex, ps.accentHex), i * 3);
      }
      gl.uniform4fv(loc(p2, 'uPortalRects'), rects);
      gl.uniform4iv(loc(p2, 'uPortalMeta'), meta);
      gl.uniform4fv(loc(p2, 'uPortalParams'), params);
      gl.uniform3fv(loc(p2, 'uPortalBg'), pBg);
      gl.uniform3fv(loc(p2, 'uPortalInk'), pInk);
      gl.uniform3fv(loc(p2, 'uPortalAccent'), pAcc);
    }

    gl.bindVertexArray(res.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  private renderWebgl2(res: GlResources, mesh: GpuMeshInput, opts: GpuViewportRenderOptions, spec: StyleCartridgeSpec): Uint8Array {
    this.drawWebgl2Passes(res, mesh, opts, spec);
    const frame = this.pboRing.readImmediate(opts.width, opts.height);
    res.gl.bindFramebuffer(res.gl.FRAMEBUFFER, null);
    return frame.rgba;
  }
}
