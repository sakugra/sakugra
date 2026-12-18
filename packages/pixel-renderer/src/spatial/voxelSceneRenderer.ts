/**
 * System 3: Depth-Buffered 3D Voxel/Beam Rasterizer + Ground Shadow Catcher +
 * Wet Floor Reflections + Emissive Light Spill + Multi-Scale Atmospheric Bloom.
 *
 * Works identically over stylized 3D stages (`renderBrutalistPlazaBackdrop`) or real
 * decoded `PhotoPlate` / `VideoPlate` frames, using the shared `StageCameraFrame`.
 * Pure TS, zero `node:*`, `detMath` only.
 */
import {
  clamp01, smoothstep, vDot, vNormalize,
  type Vec3,
} from '@sakugra/contracts';
import { mat4TransformPoint, type StageCameraFrame } from '../stage/nullRigEval.ts';
import type { EvaluatedSpatialGrowth, EvaluatedSpatialNode, SpatialMemberKind } from './spatialGrowth.ts';

export type RgbTriple = readonly [number, number, number];

export interface SpatialScenePalette {
  readonly concreteDark: RgbTriple;
  readonly concreteLight: RgbTriple;
  readonly structuralAccent: RgbTriple;
  readonly stressWarm: RgbTriple;
  readonly stressHot: RgbTriple;
  readonly rimLight: RgbTriple;
  readonly skyFill: RgbTriple;
  readonly fogColor: RgbTriple;
}

/** Copperplate & Risograph dark architectural palette: charcoal slate, cobalt steel, vermilion tension, bone-white tips. */
export const BRUTALIST_COPPERPLATE_PALETTE: SpatialScenePalette = {
  concreteDark: [26, 31, 42],
  concreteLight: [72, 82, 102],
  structuralAccent: [46, 104, 186],
  stressWarm: [224, 68, 34],
  stressHot: [255, 232, 206],
  rimLight: [164, 202, 255],
  skyFill: [36, 54, 92],
  fogColor: [16, 21, 34],
};

/** Alternate mineral/cobalt cyan palette for `crystal_lattice` or Take B blueprint looks. */
export const BLUEPRINT_MINERAL_PALETTE: SpatialScenePalette = {
  concreteDark: [18, 28, 46],
  concreteLight: [64, 96, 146],
  structuralAccent: [52, 194, 224],
  stressWarm: [238, 176, 58],
  stressHot: [247, 243, 234],
  rimLight: [142, 235, 255],
  skyFill: [28, 62, 108],
  fogColor: [12, 19, 32],
};

export interface RenderSpatialSceneOptions {
  readonly width: number;
  readonly height: number;
  readonly camera: StageCameraFrame;
  readonly growth: EvaluatedSpatialGrowth;
  /** Optional backdrop RGBA (stylized stage or decoded PhotoPlate/VideoPlate). Cloned before compositing. */
  readonly backdropRgba?: Uint8Array;
  readonly groundY?: number;
  readonly palette?: SpatialScenePalette;
  /** Normalized directional light vector pointing TOWARD the light source. */
  readonly lightDir?: Vec3;
  readonly beatPulse01?: number;
  readonly lockPulse01?: number;
  readonly enableShadows?: boolean;
  readonly enableReflections?: boolean;
  readonly enableBloom?: boolean;
}

export interface RenderedSpatialScene {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  /** Binary-ish subject coverage mask (0..255) for framing & negative-space audits. */
  readonly subjectMask: Uint8Array;
  /** View-space depth buffer (Infinity where empty). */
  readonly depthBuffer: Float32Array;
}

interface ProjectedVertex {
  sx: number;
  sy: number;
  invW: number;
  viewZ: number;
}

const CUBE_VERTS: readonly Vec3[] = [
  [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5],
  [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5],
];

// Outward-facing quads (CCW from outside) + face normal
const CUBE_FACES: readonly { readonly indices: readonly [number, number, number, number]; readonly normal: Vec3 }[] = [
  { indices: [4, 5, 6, 7], normal: [0, 0, 1] },
  { indices: [1, 0, 3, 2], normal: [0, 0, -1] },
  { indices: [5, 1, 2, 6], normal: [1, 0, 0] },
  { indices: [0, 4, 7, 3], normal: [-1, 0, 0] },
  { indices: [7, 6, 2, 3], normal: [0, 1, 0] },
  { indices: [0, 1, 5, 4], normal: [0, -1, 0] },
];

function lerpRgb(a: RgbTriple, b: RgbTriple, t: number): [number, number, number] {
  const u = clamp01(t);
  return [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
  ];
}

function projectPoint(vp: readonly number[], p: Vec3, width: number, height: number): ProjectedVertex | null {
  const [cx, cy, _cz, cw] = mat4TransformPoint(vp as number[], p);
  if (cw <= 0.12) return null;
  const invW = 1 / cw;
  const ndcX = cx * invW;
  const ndcY = cy * invW;
  return {
    sx: (ndcX * 0.5 + 0.5) * width,
    sy: (0.5 - ndcY * 0.5) * height,
    invW,
    viewZ: cw,
  };
}

function materialColor(kind: SpatialMemberKind, stress01: number, palette: SpatialScenePalette): [number, number, number] {
  switch (kind) {
    case 'anchor_pad':
      return lerpRgb(palette.concreteDark, palette.concreteLight, 0.42);
    case 'pylon':
    case 'trunk':
      return lerpRgb(palette.concreteLight, palette.structuralAccent, 0.28 + stress01 * 0.35);
    case 'beam':
    case 'branch':
      return lerpRgb(palette.structuralAccent, palette.stressWarm, smoothstep(0.35, 0.92, stress01) * 0.72);
    case 'cantilever':
    case 'crystal_core':
      return lerpRgb(palette.structuralAccent, palette.stressWarm, smoothstep(0.25, 0.85, stress01));
    case 'brace':
      return lerpRgb(palette.concreteLight, palette.stressWarm, 0.35 + stress01 * 0.55);
    case 'tension_tip':
    case 'crystal_facet':
    case 'canopy':
      return lerpRgb(palette.stressWarm, palette.stressHot, 0.55 + stress01 * 0.45);
  }
}

/** Rasterize a single perspective-projected quad into an accumulator or color/depth buffer. */
function rasterizeGroundShadowQuad(
  shadowMask: Uint8Array,
  width: number,
  height: number,
  q: readonly [ProjectedVertex, ProjectedVertex, ProjectedVertex, ProjectedVertex],
  strength: number,
): void {
  const sByte = Math.round(clamp01(strength) * 255);
  if (sByte <= 0) return;
  const tris: readonly [ProjectedVertex, ProjectedVertex, ProjectedVertex][] = [
    [q[0], q[1], q[2]],
    [q[0], q[2], q[3]],
  ];
  for (const [v0, v1, v2] of tris) {
    const area = (v1.sx - v0.sx) * (v2.sy - v0.sy) - (v2.sx - v0.sx) * (v1.sy - v0.sy);
    if (Math.abs(area) < 0.25) continue;
    const sign = area > 0 ? 1 : -1;
    const minX = Math.max(0, Math.floor(Math.min(v0.sx, v1.sx, v2.sx)));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(v0.sx, v1.sx, v2.sx)));
    const minY = Math.max(0, Math.floor(Math.min(v0.sy, v1.sy, v2.sy)));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(v0.sy, v1.sy, v2.sy)));
    if (minX > maxX || minY > maxY) continue;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      const row = y * width;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((v1.sx - px) * (v2.sy - py) - (v2.sx - px) * (v1.sy - py)) * sign;
        if (w0 < 0) continue;
        const w1 = ((v2.sx - px) * (v0.sy - py) - (v0.sx - px) * (v2.sy - py)) * sign;
        if (w1 < 0) continue;
        const w2 = ((v0.sx - px) * (v1.sy - py) - (v1.sx - px) * (v0.sy - py)) * sign;
        if (w2 < 0) continue;
        const idx = row + x;
        if (sByte > shadowMask[idx]) shadowMask[idx] = sByte;
      }
    }
  }
}

/** Accumulate a perspective-foreshortened radial light pool into a dedicated RGB float buffer. */
function accumulateGroundLightPool(
  spillBuf: Float32Array,
  width: number,
  height: number,
  q: readonly [ProjectedVertex, ProjectedVertex, ProjectedVertex, ProjectedVertex],
  color: RgbTriple,
  intensity: number,
): void {
  if (intensity <= 0.005) return;
  const tris: readonly [ProjectedVertex, ProjectedVertex, ProjectedVertex, number, number, number, number, number, number][] = [
    [q[0], q[1], q[2], -1, -1, 1, -1, 1, 1],
    [q[0], q[2], q[3], -1, -1, 1, 1, -1, 1],
  ];
  for (const [v0, v1, v2, u0, t0, u1, t1, u2, t2] of tris) {
    const area = (v1.sx - v0.sx) * (v2.sy - v0.sy) - (v2.sx - v0.sx) * (v1.sy - v0.sy);
    if (Math.abs(area) < 0.5) continue;
    const invArea = 1 / area;
    const sign = area > 0 ? 1 : -1;
    const minX = Math.max(0, Math.floor(Math.min(v0.sx, v1.sx, v2.sx)));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(v0.sx, v1.sx, v2.sx)));
    const minY = Math.max(0, Math.floor(Math.min(v0.sy, v1.sy, v2.sy)));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(v0.sy, v1.sy, v2.sy)));
    if (minX > maxX || minY > maxY) continue;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      const row = y * width;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = (v1.sx - px) * (v2.sy - py) - (v2.sx - px) * (v1.sy - py);
        if (w0 * sign < 0) continue;
        const w1 = (v2.sx - px) * (v0.sy - py) - (v0.sx - px) * (v2.sy - py);
        if (w1 * sign < 0) continue;
        const w2 = (v0.sx - px) * (v1.sy - py) - (v1.sx - px) * (v0.sy - py);
        if (w2 * sign < 0) continue;
        const b0 = w0 * invArea, b1 = w1 * invArea, b2 = w2 * invArea;
        const invW = b0 * v0.invW + b1 * v1.invW + b2 * v2.invW;
        if (invW <= 1e-6) continue;
        const u = (b0 * u0 * v0.invW + b1 * u1 * v1.invW + b2 * u2 * v2.invW) / invW;
        const v = (b0 * t0 * v0.invW + b1 * t1 * v1.invW + b2 * t2 * v2.invW) / invW;
        const r2 = u * u + v * v;
        if (r2 >= 1) continue;
        const falloff = (1 - r2) * (1 - r2) * intensity;
        const o = (row + x) * 3;
        spillBuf[o] += color[0] * falloff;
        spillBuf[o + 1] += color[1] * falloff;
        spillBuf[o + 2] += color[2] * falloff;
      }
    }
  }
}

/** Fast separable 1D box blur pass on an interleaved RGB Float32Array (2 passes approximate Gaussian cleanly). */
function blurFloatRgbSeparable(
  buf: Float32Array,
  scratch: Float32Array,
  w: number,
  h: number,
  radius: number,
): void {
  const diam = radius * 2 + 1;
  const inv = 1 / diam;
  // Horizontal
  for (let y = 0; y < h; y++) {
    let sr = 0, sg = 0, sb = 0;
    const row = y * w;
    for (let k = -radius; k <= radius; k++) {
      const cx = Math.max(0, Math.min(w - 1, k));
      const o = (row + cx) * 3;
      sr += buf[o]; sg += buf[o + 1]; sb += buf[o + 2];
    }
    for (let x = 0; x < w; x++) {
      const o = (row + x) * 3;
      scratch[o] = sr * inv;
      scratch[o + 1] = sg * inv;
      scratch[o + 2] = sb * inv;
      const outX = Math.max(0, x - radius);
      const inX = Math.min(w - 1, x + radius + 1);
      const oOut = (row + outX) * 3;
      const oIn = (row + inX) * 3;
      sr += buf[oIn] - buf[oOut];
      sg += buf[oIn + 1] - buf[oOut + 1];
      sb += buf[oIn + 2] - buf[oOut + 2];
    }
  }
  // Vertical
  for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0;
    for (let k = -radius; k <= radius; k++) {
      const cy = Math.max(0, Math.min(h - 1, k));
      const o = (cy * w + x) * 3;
      sr += scratch[o]; sg += scratch[o + 1]; sb += scratch[o + 2];
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + x) * 3;
      buf[o] = sr * inv;
      buf[o + 1] = sg * inv;
      buf[o + 2] = sb * inv;
      const outY = Math.max(0, y - radius);
      const inY = Math.min(h - 1, y + radius + 1);
      const oOut = (outY * w + x) * 3;
      const oIn = (inY * w + x) * 3;
      sr += scratch[oIn] - scratch[oOut];
      sg += scratch[oIn + 1] - scratch[oOut + 1];
      sb += scratch[oIn + 2] - scratch[oOut + 2];
    }
  }
}

/**
 * Render an evaluated spatial growth structure onto a backdrop (stylized stage or real plate)
 * with ground shadows, wet reflections, colored light bounce, bevel-shaded 3D cuboids, and bloom.
 */
export function renderSpatialScene(opts: RenderSpatialSceneOptions): RenderedSpatialScene {
  const { width, height, camera, growth } = opts;
  const groundY = opts.groundY ?? 0;
  const palette = opts.palette ?? BRUTALIST_COPPERPLATE_PALETTE;
  const lightDir = vNormalize(opts.lightDir ?? [0.46, 0.82, 0.34], [0, 1, 0]);
  const beat = clamp01(opts.beatPulse01 ?? 0);
  const lock = clamp01(opts.lockPulse01 ?? 0);
  const enableShadows = opts.enableShadows ?? true;
  const enableReflections = opts.enableReflections ?? true;
  const enableBloom = opts.enableBloom ?? true;

  const pixels = width * height;
  const rgba = opts.backdropRgba ? new Uint8Array(opts.backdropRgba) : new Uint8Array(pixels * 4);
  if (!opts.backdropRgba) {
    for (let p = 0; p < pixels; p++) {
      const o = p * 4;
      rgba[o] = palette.fogColor[0];
      rgba[o + 1] = palette.fogColor[1];
      rgba[o + 2] = palette.fogColor[2];
      rgba[o + 3] = 255;
    }
  }

  const subjectMask = new Uint8Array(pixels);
  const depthBuffer = new Float32Array(pixels).fill(Infinity);
  const emissiveBuffer = enableBloom ? new Float32Array(pixels * 3) : null;
  const vp = camera.viewProjection;
  const camPos = camera.camera.position;

  // --- PASS 1: Ground-plane shadow catcher ---
  if (enableShadows && lightDir[1] > 0.12 && growth.activeNodes.length > 0) {
    const shadowMask = new Uint8Array(pixels);
    const invLy = 1 / lightDir[1];
    for (const ev of growth.activeNodes) {
      const { node, scale01 } = ev;
      const hx = node.size[0] * 0.5 * scale01;
      const hy = node.size[1] * 0.5 * scale01;
      const hz = node.size[2] * 0.5 * scale01;
      const topY = node.position[1] + hy;
      const drop = Math.max(0, topY - groundY);
      const sxOff = -lightDir[0] * drop * invLy;
      const szOff = -lightDir[2] * drop * invLy;
      const cx = node.position[0] + sxOff;
      const cz = node.position[2] + szOff;
      // Soft penumbra spread grows slightly with height above ground
      const pad = 0.04 + drop * 0.032;
      const c0 = projectPoint(vp, [cx - hx - pad, groundY + 0.005, cz - hz - pad], width, height);
      const c1 = projectPoint(vp, [cx + hx + pad, groundY + 0.005, cz - hz - pad], width, height);
      const c2 = projectPoint(vp, [cx + hx + pad, groundY + 0.005, cz + hz + pad], width, height);
      const c3 = projectPoint(vp, [cx - hx - pad, groundY + 0.005, cz + hz + pad], width, height);
      if (!c0 || !c1 || !c2 || !c3) continue;
      const heightFade = 1 / (1 + drop * 0.22);
      rasterizeGroundShadowQuad(shadowMask, width, height, [c0, c1, c2, c3], 0.58 * heightFade);
    }
    for (let p = 0; p < pixels; p++) {
      const s = shadowMask[p];
      if (s === 0) continue;
      const mul = 1 - (s / 255) * 0.72;
      const o = p * 4;
      rgba[o] = Math.round(rgba[o] * mul);
      rgba[o + 1] = Math.round(rgba[o + 1] * mul);
      rgba[o + 2] = Math.round(rgba[o + 2] * mul);
    }
  }

  // --- PASS 2: Wet-floor specular reflection + filmic-compressed colored ground light spill ---
  if (enableReflections && growth.activeNodes.length > 0) {
    const spillBuf = new Float32Array(pixels * 3);
    for (const ev of growth.activeNodes) {
      const { node, scale01, liveEmissive01 } = ev;
      if (liveEmissive01 < 0.28 && node.kind !== 'tension_tip' && node.kind !== 'cantilever') continue;
      const hAbove = Math.max(0.2, node.position[1] - groundY);
      const radius = (0.85 + hAbove * 0.44) * scale01;
      const p0 = projectPoint(vp, [node.position[0] - radius, groundY + 0.01, node.position[2] - radius], width, height);
      const p1 = projectPoint(vp, [node.position[0] + radius, groundY + 0.01, node.position[2] - radius], width, height);
      const p2 = projectPoint(vp, [node.position[0] + radius, groundY + 0.01, node.position[2] + radius], width, height);
      const p3 = projectPoint(vp, [node.position[0] - radius, groundY + 0.01, node.position[2] + radius], width, height);
      if (!p0 || !p1 || !p2 || !p3) continue;
      const spillColor = node.stress01 > 0.56
        ? palette.stressWarm
        : palette.structuralAccent;
      const heightAtten = 1 / (1 + hAbove * 0.55);
      const power = liveEmissive01 * heightAtten * (0.048 + 0.028 * beat + 0.055 * lock);
      accumulateGroundLightPool(spillBuf, width, height, [p0, p1, p2, p3], spillColor, power);
    }
    // Filmic Reinhard shoulder preserves saturated vermilion/cobalt bounce & concrete slab joints
    const maxSpill = 148 + lock * 42;
    for (let p = 0; p < pixels; p++) {
      const so = p * 3;
      const sr = spillBuf[so], sg = spillBuf[so + 1], sb = spillBuf[so + 2];
      if (sr < 0.25 && sg < 0.25 && sb < 0.25) continue;
      const peak = Math.max(sr, sg, sb);
      const scale = (maxSpill * (peak / (peak + maxSpill))) / peak;
      const o = p * 4;
      rgba[o] = Math.min(255, Math.round(rgba[o] + sr * scale));
      rgba[o + 1] = Math.min(255, Math.round(rgba[o + 1] + sg * scale));
      rgba[o + 2] = Math.min(255, Math.round(rgba[o + 2] + sb * scale));
    }
  }

  // --- PASS 3: True 3D Z-buffered perspective cuboid rasterizer ---
  const drawNodeCuboid = (ev: EvaluatedSpatialNode, mirrorY: boolean): void => {
    const { node, scale01, liveEmissive01 } = ev;
    const sx = node.size[0] * scale01;
    const sy = node.size[1] * scale01;
    const sz = node.size[2] * scale01;
    const cx = node.position[0];
    const cy = mirrorY ? (2 * groundY - node.position[1]) : node.position[1];
    const cz = node.position[2];

    const worldVerts: Vec3[] = new Array(8);
    const projVerts: (ProjectedVertex | null)[] = new Array(8);
    for (let i = 0; i < 8; i++) {
      const lv = CUBE_VERTS[i];
      const wv: Vec3 = [cx + lv[0] * sx, cy + lv[1] * sy, cz + lv[2] * sz];
      worldVerts[i] = wv;
      projVerts[i] = projectPoint(vp, wv, width, height);
    }

    const baseRgb = materialColor(node.kind, node.stress01, palette);
    const heightAbove = Math.max(0, node.position[1] - groundY);
    const groundAo = 0.62 + 0.38 * smoothstep(0, 0.9, heightAbove);

    for (let f = 0; f < CUBE_FACES.length; f++) {
      const face = CUBE_FACES[f];
      const [i0, i1, i2, i3] = face.indices;
      const v0 = projVerts[i0], v1 = projVerts[i1], v2 = projVerts[i2], v3 = projVerts[i3];
      if (!v0 || !v1 || !v2 || !v3) continue;

      // World-space backface culling
      const normal: Vec3 = mirrorY ? [face.normal[0], -face.normal[1], face.normal[2]] : face.normal;
      const fcX = (worldVerts[i0][0] + worldVerts[i2][0]) * 0.5;
      const fcY = (worldVerts[i0][1] + worldVerts[i2][1]) * 0.5;
      const fcZ = (worldVerts[i0][2] + worldVerts[i2][2]) * 0.5;
      const toCamX = camPos[0] - fcX;
      const toCamY = camPos[1] - fcY;
      const toCamZ = camPos[2] - fcZ;
      const facing = toCamX * normal[0] + toCamY * normal[1] + toCamZ * normal[2];
      if (facing <= 0) continue;

      const toCamLen = Math.sqrt(toCamX * toCamX + toCamY * toCamY + toCamZ * toCamZ) || 1;
      const ndotv = clamp01(facing / toCamLen);
      const ndotl = clamp01(vDot(normal, lightDir));
      const skyHemisphere = 0.5 + 0.5 * normal[1];
      const rim = (1 - ndotv) * (1 - ndotv) * 0.55;

      // Lit architectural surface shading
      const litR = (baseRgb[0] * (0.28 + 0.78 * ndotl) + palette.skyFill[0] * 0.35 * skyHemisphere + palette.rimLight[0] * rim * 0.42) * groundAo;
      const litG = (baseRgb[1] * (0.28 + 0.78 * ndotl) + palette.skyFill[1] * 0.35 * skyHemisphere + palette.rimLight[1] * rim * 0.42) * groundAo;
      const litB = (baseRgb[2] * (0.28 + 0.78 * ndotl) + palette.skyFill[2] * 0.35 * skyHemisphere + palette.rimLight[2] * rim * 0.42) * groundAo;

      // Emissive contribution (strongest on tension tips, outer cantilevers, and beat bursts)
      const glowColor = node.kind === 'tension_tip'
        ? palette.stressHot
        : (node.stress01 > 0.58 ? palette.stressWarm : palette.structuralAccent);
      const emBoost = liveEmissive01 * (node.kind === 'tension_tip' ? 1.35 : 0.78);

      const faceR = litR + glowColor[0] * emBoost;
      const faceG = litG + glowColor[1] * emBoost;
      const faceB = litB + glowColor[2] * emBoost;

      // Crisp chamfered edge highlight color (gives brutalist blocks razor architectural legibility)
      const edgeGain = node.stress01 > 0.62 ? 1.32 : 1.18;
      const edgeR = Math.min(255, faceR * edgeGain + palette.rimLight[0] * 0.14);
      const edgeG = Math.min(255, faceG * edgeGain + palette.rimLight[1] * 0.14);
      const edgeB = Math.min(255, faceB * edgeGain + palette.rimLight[2] * 0.14);

      // Rasterize the 2 triangles of the face
      const tris: readonly [ProjectedVertex, ProjectedVertex, ProjectedVertex, number, number, number, number, number, number][] = [
        [v0, v1, v2, 0, 0, 1, 0, 1, 1],
        [v0, v2, v3, 0, 0, 1, 1, 0, 1],
      ];

      for (const [a, b, c, ua, va, ub, vb, uc, vc] of tris) {
        const area = (b.sx - a.sx) * (c.sy - a.sy) - (c.sx - a.sx) * (b.sy - a.sy);
        if (Math.abs(area) < 0.15) continue;
        const invArea = 1 / area;
        const sign = area > 0 ? 1 : -1;
        const minX = Math.max(0, Math.floor(Math.min(a.sx, b.sx, c.sx)));
        const maxX = Math.min(width - 1, Math.ceil(Math.max(a.sx, b.sx, c.sx)));
        const minY = Math.max(0, Math.floor(Math.min(a.sy, b.sy, c.sy)));
        const maxY = Math.min(height - 1, Math.ceil(Math.max(a.sy, b.sy, c.sy)));
        if (minX > maxX || minY > maxY) continue;

        for (let y = minY; y <= maxY; y++) {
          const py = y + 0.5;
          const row = y * width;
          for (let x = minX; x <= maxX; x++) {
            const px = x + 0.5;
            const w0 = (b.sx - px) * (c.sy - py) - (c.sx - px) * (b.sy - py);
            if (w0 * sign < 0) continue;
            const w1 = (c.sx - px) * (a.sy - py) - (a.sx - px) * (c.sy - py);
            if (w1 * sign < 0) continue;
            const w2 = (a.sx - px) * (b.sy - py) - (b.sx - px) * (a.sy - py);
            if (w2 * sign < 0) continue;

            const b0 = w0 * invArea, b1 = w1 * invArea, b2 = w2 * invArea;
            const invW = b0 * a.invW + b1 * b.invW + b2 * c.invW;
            if (invW <= 1e-6) continue;
            const depth = 1 / invW;
            const idx = row + x;

            if (mirrorY) {
              // Subtle wet-concrete mirror reflection blended softly under the real geometry
              if (depth >= depthBuffer[idx]) continue;
              const fade = 0.19 / (1 + heightAbove * 0.55);
              const o = idx * 4;
              rgba[o] = Math.min(255, Math.round(rgba[o] * (1 - fade) + Math.min(255, faceR) * fade));
              rgba[o + 1] = Math.min(255, Math.round(rgba[o + 1] * (1 - fade) + Math.min(255, faceG) * fade));
              rgba[o + 2] = Math.min(255, Math.round(rgba[o + 2] * (1 - fade) + Math.min(255, faceB) * fade));
              continue;
            }

            if (depth >= depthBuffer[idx]) continue;
            depthBuffer[idx] = depth;
            subjectMask[idx] = 255;

            const u = (b0 * ua * a.invW + b1 * ub * b.invW + b2 * uc * c.invW) / invW;
            const v = (b0 * va * a.invW + b1 * vb * b.invW + b2 * vc * c.invW) / invW;
            const isBevel = u < 0.085 || u > 0.915 || v < 0.085 || v > 0.915;

            const fog = clamp01((depth - 9.5) / 28) * 0.55;
            const sr = (isBevel ? edgeR : faceR) * (1 - fog) + palette.fogColor[0] * fog;
            const sg = (isBevel ? edgeG : faceG) * (1 - fog) + palette.fogColor[1] * fog;
            const sb = (isBevel ? edgeB : faceB) * (1 - fog) + palette.fogColor[2] * fog;

            const o = idx * 4;
            rgba[o] = Math.max(0, Math.min(255, Math.round(sr)));
            rgba[o + 1] = Math.max(0, Math.min(255, Math.round(sg)));
            rgba[o + 2] = Math.max(0, Math.min(255, Math.round(sb)));
            rgba[o + 3] = 255;

            if (emissiveBuffer && liveEmissive01 > 0.24) {
              const eo = idx * 3;
              const eb = (liveEmissive01 - 0.24) * (isBevel ? 1.3 : 1.0);
              emissiveBuffer[eo] = glowColor[0] * eb;
              emissiveBuffer[eo + 1] = glowColor[1] * eb;
              emissiveBuffer[eo + 2] = glowColor[2] * eb;
            }
          }
        }
      }
    }
  };

  // Optional wet mirror pass (only glowing / cantilever members for crisp wet-floor realism)
  if (enableReflections) {
    for (const ev of growth.activeNodes) {
      if (ev.liveEmissive01 > 0.32 || ev.node.position[1] - groundY < 2.2) {
        drawNodeCuboid(ev, true);
      }
    }
  }

  // Main solid 3D cuboid pass
  for (const ev of growth.activeNodes) {
    drawNodeCuboid(ev, false);
  }

  // --- PASS 4: Quarter-res separable multi-pass atmospheric bloom ---
  if (emissiveBuffer) {
    const bw = Math.max(4, width >> 2);
    const bh = Math.max(4, height >> 2);
    const down = new Float32Array(bw * bh * 3);
    const scratch = new Float32Array(bw * bh * 3);

    for (let y = 0; y < bh; y++) {
      const sy0 = Math.min(height - 1, y * 4);
      for (let x = 0; x < bw; x++) {
        const sx0 = Math.min(width - 1, x * 4);
        let ar = 0, ag = 0, ab = 0;
        let count = 0;
        for (let dy = 0; dy < 4 && sy0 + dy < height; dy++) {
          const row = (sy0 + dy) * width;
          for (let dx = 0; dx < 4 && sx0 + dx < width; dx++) {
            const eo = (row + sx0 + dx) * 3;
            ar += emissiveBuffer[eo];
            ag += emissiveBuffer[eo + 1];
            ab += emissiveBuffer[eo + 2];
            count++;
          }
        }
        const inv = 1 / Math.max(1, count);
        const doff = (y * bw + x) * 3;
        down[doff] = ar * inv;
        down[doff + 1] = ag * inv;
        down[doff + 2] = ab * inv;
      }
    }

    const r1 = Math.max(2, Math.round(bw * 0.022));
    const r2 = Math.max(4, Math.round(bw * 0.055));
    blurFloatRgbSeparable(down, scratch, bw, bh, r1);
    blurFloatRgbSeparable(down, scratch, bw, bh, r2);

    const bloomGain = 0.58 + 0.34 * beat + 0.45 * lock;
    for (let y = 0; y < height; y++) {
      const by = Math.min(bh - 1, (y * bh) / height);
      const y0 = Math.floor(by);
      const y1 = Math.min(bh - 1, y0 + 1);
      const fy = by - y0;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const bx = Math.min(bw - 1, (x * bw) / width);
        const x0 = Math.floor(bx);
        const x1 = Math.min(bw - 1, x0 + 1);
        const fx = bx - x0;

        const o00 = (y0 * bw + x0) * 3;
        const o10 = (y0 * bw + x1) * 3;
        const o01 = (y1 * bw + x0) * 3;
        const o11 = (y1 * bw + x1) * 3;

        const br = ((down[o00] * (1 - fx) + down[o10] * fx) * (1 - fy) + (down[o01] * (1 - fx) + down[o11] * fx) * fy) * bloomGain;
        const bg = ((down[o00 + 1] * (1 - fx) + down[o10 + 1] * fx) * (1 - fy) + (down[o01 + 1] * (1 - fx) + down[o11 + 1] * fx) * fy) * bloomGain;
        const bb = ((down[o00 + 2] * (1 - fx) + down[o10 + 2] * fx) * (1 - fy) + (down[o01 + 2] * (1 - fx) + down[o11 + 2] * fx) * fy) * bloomGain;
        if (br < 0.5 && bg < 0.5 && bb < 0.5) continue;

        const o = (row + x) * 4;
        // Soft filmic screen-shoulder addition prevents ugly channel clipping
        const nr = rgba[o] + br * (1 - rgba[o] / 340);
        const ng = rgba[o + 1] + bg * (1 - rgba[o + 1] / 340);
        const nb = rgba[o + 2] + bb * (1 - rgba[o + 2] / 340);
        rgba[o] = Math.max(0, Math.min(255, Math.round(nr)));
        rgba[o + 1] = Math.max(0, Math.min(255, Math.round(ng)));
        rgba[o + 2] = Math.max(0, Math.min(255, Math.round(nb)));
      }
    }
  }

  return { width, height, rgba, subjectMask, depthBuffer };
}
