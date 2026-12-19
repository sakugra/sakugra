/**
 * Unified True-Perspective 3D Depth-Buffered G-Buffer & 2D Hybrid Renderer (`unifiedSceneRenderer.ts`).
 *
 * Solves the 2.5D ortho-card ceiling, closed-world subject ceiling, UV/texture loss, and blind-LLM
 * spatial layout problem in one pure-TS, zero-`node:*`, `detMath`-exact engine:
 *  - Perspective-correct 3D rasterization across arbitrary primitives, `sdfForge` props, and UV/textured `.glb`/`.obj`
 *  - Multi-light 3D shading (directional, point, spot, rim, ambient) + sky gradient + perspective ground grid + fog
 *  - Bind-pose `objPos` + normal + depth + Part ID G-buffer passed directly to all 33 Style Cartridges (`A01..F33`)
 *  - `characterOnly` / `maskPartIds` hybrid stylization (leaving background/world cleanly lit while stylizing hero parts)
 *  - Depth-tested 3D particle fields + antialiased 2D SVG vector paths + editorial typography
 *  - Exact per-node spatial telemetry (screen boxes, occlusion %, depth ranges, frustum clipping, 3D AABB collisions)
 */
import {
  PI,
  STYLE_CARTRIDGE_BY_ID,
  clamp01,
  cos,
  detHash01,
  hexToRgbTuple,
  pow,
  resolveStyleCartridge,
  sin,
  tan,
  type Vec3,
} from '@sakugra/contracts';
import { applyStyleCartridgeToGbuffer, gradePlateForDetail } from '../cartridgeBridge.ts';
import {
  buildUnifiedPrimitive,
  composeTrsMat4,
  evalCameraAtFrame,
  evalNodeLocalTransform,
  identityMat4,
  mulMat4,
  transformDir3,
  transformPoint3,
  type BuiltGeometry,
  type Mat4,
} from './unifiedPrimitives.ts';
import type {
  AabbCollisionReport,
  NodeSpatialTelemetry,
  UnifiedLightSpec,
  UnifiedMeshAssetData,
  UnifiedSceneDoc,
  UnifiedSceneInspection,
  UnifiedSceneNode,
} from './unifiedSceneTypes.ts';
import { renderParticleField, renderSpatialDebugOverlay, renderUnifiedSvgNode, renderUnifiedTextNode } from './unifiedVectorAndType.ts';

export interface UnifiedRenderOptions {
  readonly frame?: number;
  readonly width?: number;
  readonly height?: number;
  readonly assets?: ReadonlyMap<string, UnifiedMeshAssetData>;
  readonly capturePasses?: boolean;
  readonly captureDebugOverlay?: boolean;
}

export interface UnifiedRenderResult {
  readonly width: number;
  readonly height: number;
  readonly frame: number;
  readonly cartridgeId: string;
  readonly finalRgba: Uint8Array;
  readonly baseToneRgba: Uint8Array;
  readonly normalRgba: Uint8Array;
  readonly depthRgba?: Uint8Array;
  readonly partMaskRgba?: Uint8Array;
  readonly debugOverlayRgba?: Uint8Array;
  readonly inspection: UnifiedSceneInspection;
  readonly ai_generated_pixels: 0;
}

function norm3(x: number, y: number, z: number): Vec3 {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

interface CamFrame {
  pos: Vec3;
  right: Vec3;
  up: Vec3;
  fwd: Vec3;
  focalX: number;
  focalY: number;
  cx: number;
  cy: number;
  near: number;
  far: number;
}

function buildCamFrame(doc: UnifiedSceneDoc, frame: number, w: number, h: number): CamFrame {
  const c = evalCameraAtFrame(doc.camera, frame, doc.fps, doc.durationFrames);
  const fwd = norm3(c.target[0] - c.pos[0], c.target[1] - c.pos[1], c.target[2] - c.pos[2]);
  const upRef = Math.abs(fwd[1]) > 0.99 ? ([0, 0, 1] as Vec3) : c.up;
  let right = norm3(...cross3(fwd, upRef));
  let up = norm3(...cross3(right, fwd));
  if (c.rollDeg) {
    const r = (c.rollDeg * PI) / 180, cr = cos(r), sr = sin(r);
    const nr: Vec3 = [right[0] * cr + up[0] * sr, right[1] * cr + up[1] * sr, right[2] * cr + up[2] * sr];
    const nu: Vec3 = [up[0] * cr - right[0] * sr, up[1] * cr - right[1] * sr, up[2] * cr - right[2] * sr];
    right = nr;
    up = nu;
  }
  const tanHalf = tan((c.fovDeg * PI) / 360);
  const focalY = (h * 0.5) / Math.max(0.05, tanHalf);
  return { pos: c.pos, right, up, fwd, focalX: focalY, focalY, cx: w * 0.5, cy: h * 0.5, near: c.near, far: c.far };
}

function worldToCam(cam: CamFrame, p: Vec3): Vec3 {
  const dx = p[0] - cam.pos[0], dy = p[1] - cam.pos[1], dz = p[2] - cam.pos[2];
  return [
    dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2],
    dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2],
    dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2],
  ];
}

function dirWorldToCam(cam: CamFrame, d: Vec3): Vec3 {
  return [
    d[0] * cam.right[0] + d[1] * cam.right[1] + d[2] * cam.right[2],
    d[0] * cam.up[0] + d[1] * cam.up[1] + d[2] * cam.up[2],
    d[0] * cam.fwd[0] + d[1] * cam.fwd[1] + d[2] * cam.fwd[2],
  ];
}

interface ResolvedMeshDraw {
  nodeIdx: number;
  node: UnifiedSceneNode;
  geom: BuiltGeometry;
  vertexColors?: Uint8Array;
  baseToneTexture?: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  worldMat: Mat4;
  baseRgb: readonly [number, number, number];
  emissiveRgb: readonly [number, number, number];
  emissiveIntensity: number;
  roughness: number;
  metallic: number;
  partIdOverride?: number;
  doubleSided: boolean;
}

function resolveWorldMatrices(doc: UnifiedSceneDoc, frame: number): Map<string, Mat4> {
  const byId = new Map<string, UnifiedSceneNode>();
  for (const n of doc.nodes) byId.set(n.id, n);
  const locals = new Map<string, Mat4>();
  for (const n of doc.nodes) {
    const tr = evalNodeLocalTransform(n, frame, doc.fps, doc.durationFrames, doc.audioSync?.beatFrames);
    locals.set(n.id, composeTrsMat4(tr.pos, tr.rotDeg, tr.scale));
  }
  const worlds = new Map<string, Mat4>();
  const visiting = new Set<string>();
  const resolve = (id: string): Mat4 => {
    const cached = worlds.get(id);
    if (cached) return cached;
    const node = byId.get(id);
    if (!node || visiting.has(id)) return identityMat4();
    visiting.add(id);
    const local = locals.get(id) ?? identityMat4();
    const out = node.parentId && byId.has(node.parentId) ? mulMat4(resolve(node.parentId), local) : local;
    visiting.delete(id);
    worlds.set(id, out);
    return out;
  };
  for (const n of doc.nodes) resolve(n.id);
  return worlds;
}

interface ClipVert {
  vx: number; vy: number; vz: number;
  nx: number; ny: number; nz: number;
  wx: number; wy: number; wz: number;
  u: number; v: number;
  cr: number; cg: number; cb: number;
}

function lerpClip(a: ClipVert, b: ClipVert, t: number): ClipVert {
  return {
    vx: a.vx + (b.vx - a.vx) * t, vy: a.vy + (b.vy - a.vy) * t, vz: a.vz + (b.vz - a.vz) * t,
    nx: a.nx + (b.nx - a.nx) * t, ny: a.ny + (b.ny - a.ny) * t, nz: a.nz + (b.nz - a.nz) * t,
    wx: a.wx + (b.wx - a.wx) * t, wy: a.wy + (b.wy - a.wy) * t, wz: a.wz + (b.wz - a.wz) * t,
    u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t,
    cr: a.cr + (b.cr - a.cr) * t, cg: a.cg + (b.cg - a.cg) * t, cb: a.cb + (b.cb - a.cb) * t,
  };
}

function clipNearPlane(poly: ClipVert[], near: number): ClipVert[] {
  const out: ClipVert[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const aIn = a.vz >= near, bIn = b.vz >= near;
    if (aIn && bIn) out.push(b);
    else if (aIn && !bIn) out.push(lerpClip(a, b, (near - a.vz) / (b.vz - a.vz || 1e-8)));
    else if (!aIn && bIn) { out.push(lerpClip(a, b, (near - a.vz) / (b.vz - a.vz || 1e-8))); out.push(b); }
  }
  return out;
}

function applySceneEnvTint(
  src: readonly [number, number, number],
  inside: boolean,
  mode: string,
  yFrac: number,
): [number, number, number] {
  if (mode === 'wet_night') {
    const k = inside ? 0.94 : 0.72 + yFrac * 0.16;
    return [src[0] * 0.84 * k, src[1] * 0.92 * k, Math.min(255, src[2] * 1.12 * k + 8)];
  }
  if (mode === 'raking_torch') {
    const w = inside ? 1.08 : 0.78;
    return [Math.min(255, src[0] * 1.12 * w + 10), src[1] * 0.96 * w, src[2] * 0.8 * w];
  }
  if (mode === 'fog_depth') {
    const fog = inside ? 0.14 : 0.34 * (1 - yFrac * 0.4);
    return [src[0] * (1 - fog) + 214 * fog, src[1] * (1 - fog) + 218 * fog, src[2] * (1 - fog) + 224 * fog];
  }
  return [src[0], src[1], src[2]];
}

/** Render a complete `UnifiedSceneDoc` frame with full 3D perspective G-buffers, Style Cartridge lookdev, and spatial telemetry. */
export function renderUnifiedScene(doc: UnifiedSceneDoc, opts: UnifiedRenderOptions = {}): UnifiedRenderResult {
  const w = Math.max(64, Math.round(opts.width ?? doc.width));
  const h = Math.max(64, Math.round(opts.height ?? doc.height));
  const frame = Math.max(0, Math.round(opts.frame ?? 0));
  const nPx = w * h;
  const cam = buildCamFrame(doc, frame, w, h);
  const worlds = resolveWorldMatrices(doc, frame);

  // Allocate shared G-buffers
  const bgRgba = new Uint8Array(nPx * 4);
  const baseToneRgba = new Uint8Array(nPx * 4);
  const normalRgba = new Uint8Array(nPx * 4);
  const emissionRgba = new Uint8Array(nPx * 4);
  const depth = new Float32Array(nPx).fill(cam.far);
  const partIds = new Uint8Array(nPx);
  const nodeIdxBuf = new Int16Array(nPx).fill(-1);
  const worldPosBuf = new Float32Array(nPx * 3);

  // Sky / backdrop + optional perspective ground grid
  const bgTop = hexToRgbTuple(doc.backgroundHex ?? '#141311');
  const bgHor = hexToRgbTuple(doc.skyHorizonHex ?? doc.backgroundHex ?? '#201F1C');
  const gridCol = doc.groundGrid ? hexToRgbTuple(doc.groundGrid.colorHex ?? '#3A465C') : null;
  for (let y = 0; y < h; y++) {
    const v = y / Math.max(1, h - 1);
    const rr = Math.round(bgTop[0] + (bgHor[0] - bgTop[0]) * v);
    const gg = Math.round(bgTop[1] + (bgHor[1] - bgTop[1]) * v);
    const bb = Math.round(bgTop[2] + (bgHor[2] - bgTop[2]) * v);
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      bgRgba[o] = rr; bgRgba[o + 1] = gg; bgRgba[o + 2] = bb; bgRgba[o + 3] = 255;
      normalRgba[o] = 128; normalRgba[o + 1] = 128; normalRgba[o + 2] = 255; normalRgba[o + 3] = 255;
    }
  }
  if (doc.groundGrid && gridCol) {
    const gy = doc.groundGrid.y;
    const sp = Math.max(0.1, doc.groundGrid.spacing ?? 1);
    const ext = doc.groundGrid.extent ?? 18;
    for (let y = 0; y < h; y++) {
      const sy = (cam.cy - (y + 0.5)) / cam.focalY;
      for (let x = 0; x < w; x++) {
        const sx = (x + 0.5 - cam.cx) / cam.focalX;
        const rdy = cam.fwd[1] + cam.right[1] * sx + cam.up[1] * sy;
        if (Math.abs(rdy) < 1e-5) continue;
        const t = (gy - cam.pos[1]) / rdy;
        if (t <= cam.near || t >= cam.far) continue;
        const rdx = cam.fwd[0] + cam.right[0] * sx + cam.up[0] * sy;
        const rdz = cam.fwd[2] + cam.right[2] * sx + cam.up[2] * sy;
        const gx = cam.pos[0] + rdx * t;
        const gz = cam.pos[2] + rdz * t;
        if (Math.abs(gx) > ext || Math.abs(gz) > ext) continue;
        const fx = Math.abs((((gx / sp) % 1) + 1) % 1 - 0.5);
        const fz = Math.abs((((gz / sp) % 1) + 1) % 1 - 0.5);
        if (fx > 0.465 || fz > 0.465) {
          const fade = clamp01(1 - t / Math.max(4, ext * 1.35)) * 0.65;
          const o = (y * w + x) * 4;
          bgRgba[o] = Math.round(bgRgba[o] * (1 - fade) + gridCol[0] * fade);
          bgRgba[o + 1] = Math.round(bgRgba[o + 1] * (1 - fade) + gridCol[1] * fade);
          bgRgba[o + 2] = Math.round(bgRgba[o + 2] * (1 - fade) + gridCol[2] * fade);
        }
      }
    }
  }

  // Render background 2D SVG layers
  const svgBoxes = new Map<string, readonly [number, number, number, number] | null>();
  for (const node of doc.nodes) {
    if (node.kind === 'svg' && node.zOrder === 'back') svgBoxes.set(node.id, renderUnifiedSvgNode(bgRgba, w, h, node));
  }

  // Collect 3D draws + telemetry accumulators
  const draws: ResolvedMeshDraw[] = [];
  const nodeMinX = new Int32Array(doc.nodes.length).fill(w);
  const nodeMinY = new Int32Array(doc.nodes.length).fill(h);
  const nodeMaxX = new Int32Array(doc.nodes.length).fill(-1);
  const nodeMaxY = new Int32Array(doc.nodes.length).fill(-1);
  const nodeVisPx = new Uint32Array(doc.nodes.length);
  const nodeProjPx = new Uint32Array(doc.nodes.length);
  const nodeSawStamp = new Int32Array(nPx);
  const nodeMinZ = new Float32Array(doc.nodes.length).fill(cam.far);
  const nodeMaxZ = new Float32Array(doc.nodes.length).fill(0);
  const nodeClipMask = new Uint8Array(doc.nodes.length); // 1=L, 2=R, 4=T, 8=B, 16=Near
  const worldAabbs = new Map<string, { min: Vec3; max: Vec3 }>();

  for (let ni = 0; ni < doc.nodes.length; ni++) {
    const node = doc.nodes[ni];
    if (node.visible === false) continue;
    if (node.kind === 'primitive') {
      const geom = buildUnifiedPrimitive(node);
      const m = node.material ?? {};
      draws.push({
        nodeIdx: ni, node, geom, worldMat: worlds.get(node.id) ?? identityMat4(),
        baseRgb: hexToRgbTuple(m.baseToneHex ?? '#D8D2C5'),
        emissiveRgb: hexToRgbTuple(m.emissiveHex ?? '#000000'),
        emissiveIntensity: m.emissiveIntensity ?? 0,
        roughness: m.roughness ?? 0.55,
        metallic: m.metallic ?? 0.1,
        partIdOverride: m.partId,
        doubleSided: m.doubleSided !== false,
      });
    } else if (node.kind === 'mesh_asset') {
      const asset = opts.assets?.get(node.assetId);
      if (!asset) continue;
      const m = node.material ?? {};
      const geom: BuiltGeometry = {
        positions: asset.positions,
        normals: asset.normals,
        objPos: asset.positions,
        uvs: asset.uvs ?? new Float32Array((asset.positions.length / 3) * 2),
        indices: asset.indices,
        partIds: asset.partIds,
      };
      draws.push({
        nodeIdx: ni, node, geom,
        vertexColors: asset.vertexColors,
        baseToneTexture: asset.baseToneTexture,
        worldMat: worlds.get(node.id) ?? identityMat4(),
        baseRgb: hexToRgbTuple(m.baseToneHex ?? '#FFFFFF'),
        emissiveRgb: hexToRgbTuple(m.emissiveHex ?? '#000000'),
        emissiveIntensity: m.emissiveIntensity ?? 0,
        roughness: m.roughness ?? 0.5,
        metallic: m.metallic ?? 0.1,
        partIdOverride: m.partId,
        doubleSided: m.doubleSided !== false,
      });
    }
  }

  // Pre-parse lights
  const defaultLights: readonly UnifiedLightSpec[] = [
    { kind: 'directional', dir: [-0.45, 0.65, 0.6], colorHex: '#FFF6E8', intensity: 1.05 },
    { kind: 'rim', dir: [0.55, 0.35, -0.75], colorHex: '#92C2FF', intensity: 0.45 },
    { kind: 'ambient', colorHex: '#C8D0DC', intensity: 0.24 },
  ];
  const lights = (doc.lights.length > 0 ? doc.lights : defaultLights).map((l) => ({
    ...l,
    rgb: hexToRgbTuple(l.colorHex ?? '#FFFFFF'),
    intensity: l.intensity ?? 1,
    dirNorm: l.dir ? norm3(l.dir[0], l.dir[1], l.dir[2]) : l.pos && l.target ? norm3(l.target[0] - l.pos[0], l.target[1] - l.pos[1], l.target[2] - l.pos[2]) : ([0, 1, 0] as Vec3),
    coneCos: cos(((l.coneDeg ?? 35) * PI) / 180),
  }));

  // Perspective rasterize all 3D mesh draws into shared Z-buffer
  for (const d of draws) {
    const { positions, normals, uvs, indices, partIds: triParts } = d.geom;
    const nv = positions.length / 3;
    const wPos = new Float32Array(nv * 3);
    const wNrm = new Float32Array(nv * 3);
    const cPos = new Float32Array(nv * 3);
    let ax0 = Infinity, ay0 = Infinity, az0 = Infinity, ax1 = -Infinity, ay1 = -Infinity, az1 = -Infinity;
    for (let v = 0; v < nv; v++) {
      const wp = transformPoint3(d.worldMat, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      const wn = transformDir3(d.worldMat, normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
      const cp = worldToCam(cam, wp);
      wPos[v * 3] = wp[0]; wPos[v * 3 + 1] = wp[1]; wPos[v * 3 + 2] = wp[2];
      wNrm[v * 3] = wn[0]; wNrm[v * 3 + 1] = wn[1]; wNrm[v * 3 + 2] = wn[2];
      cPos[v * 3] = cp[0]; cPos[v * 3 + 1] = cp[1]; cPos[v * 3 + 2] = cp[2];
      if (wp[0] < ax0) ax0 = wp[0]; if (wp[1] < ay0) ay0 = wp[1]; if (wp[2] < az0) az0 = wp[2];
      if (wp[0] > ax1) ax1 = wp[0]; if (wp[1] > ay1) ay1 = wp[1]; if (wp[2] > az1) az1 = wp[2];
      if (cp[2] < cam.near) nodeClipMask[d.nodeIdx] |= 16;
    }
    if (Number.isFinite(ax0)) worldAabbs.set(d.node.id, { min: [ax0, ay0, az0], max: [ax1, ay1, az1] });

    const makeVert = (vi: number): ClipVert => {
      const vc = d.vertexColors;
      return {
        vx: cPos[vi * 3], vy: cPos[vi * 3 + 1], vz: cPos[vi * 3 + 2],
        nx: wNrm[vi * 3], ny: wNrm[vi * 3 + 1], nz: wNrm[vi * 3 + 2],
        wx: wPos[vi * 3], wy: wPos[vi * 3 + 1], wz: wPos[vi * 3 + 2],
        u: uvs[vi * 2] ?? 0, v: uvs[vi * 2 + 1] ?? 0,
        cr: vc ? (vc[vi * 3] / 255) * d.baseRgb[0] : d.baseRgb[0],
        cg: vc ? (vc[vi * 3 + 1] / 255) * d.baseRgb[1] : d.baseRgb[1],
        cb: vc ? (vc[vi * 3 + 2] / 255) * d.baseRgb[2] : d.baseRgb[2],
      };
    };

    const nt = indices.length / 3;
    const tex = d.baseToneTexture;
    for (let t = 0; t < nt; t++) {
      const i0 = indices[t * 3], i1 = indices[t * 3 + 1], i2 = indices[t * 3 + 2];
      const z0 = cPos[i0 * 3 + 2], z1 = cPos[i1 * 3 + 2], z2 = cPos[i2 * 3 + 2];
      if (z0 < cam.near && z1 < cam.near && z2 < cam.near) continue;
      if (z0 > cam.far && z1 > cam.far && z2 > cam.far) continue;
      const poly = z0 < cam.near || z1 < cam.near || z2 < cam.near
        ? clipNearPlane([makeVert(i0), makeVert(i1), makeVert(i2)], cam.near)
        : [makeVert(i0), makeVert(i1), makeVert(i2)];
      if (poly.length < 3) continue;
      const pid = d.partIdOverride ?? triParts[t] ?? 1;

      for (let f = 1; f + 1 < poly.length; f++) {
        const va = poly[0], vb = poly[f], vc = poly[f + 1];
        const ia = 1 / va.vz, ib = 1 / vb.vz, ic = 1 / vc.vz;
        const ax = cam.cx + va.vx * cam.focalX * ia, ay = cam.cy - va.vy * cam.focalY * ia;
        const bx = cam.cx + vb.vx * cam.focalX * ib, by = cam.cy - vb.vy * cam.focalY * ib;
        const cx = cam.cx + vc.vx * cam.focalX * ic, cy = cam.cy - vc.vy * cam.focalY * ic;
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(area) < 1e-4) continue;
        if (!d.doubleSided && area < 0) continue;
        const invArea = 1 / area;

        const minPxX = Math.floor(Math.min(ax, bx, cx));
        const maxPxX = Math.ceil(Math.max(ax, bx, cx));
        const minPxY = Math.floor(Math.min(ay, by, cy));
        const maxPxY = Math.ceil(Math.max(ay, by, cy));
        if (minPxX < 0) nodeClipMask[d.nodeIdx] |= 1;
        if (maxPxX >= w) nodeClipMask[d.nodeIdx] |= 2;
        if (minPxY < 0) nodeClipMask[d.nodeIdx] |= 4;
        if (maxPxY >= h) nodeClipMask[d.nodeIdx] |= 8;

        const x0 = Math.max(0, minPxX), x1 = Math.min(w - 1, maxPxX);
        const y0 = Math.max(0, minPxY), y1 = Math.min(h - 1, maxPxY);
        for (let py = y0; py <= y1; py++) {
          const sy = py + 0.5;
          for (let px = x0; px <= x1; px++) {
            const sx = px + 0.5;
            const w0 = ((bx - sx) * (cy - sy) - (by - sy) * (cx - sx)) * invArea;
            const w1 = ((cx - sx) * (ay - sy) - (cy - sy) * (ax - sx)) * invArea;
            const w2 = 1 - w0 - w1;
            if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;

            const invZ = w0 * ia + w1 * ib + w2 * ic;
            const z = 1 / invZ;
            if (z < cam.near || z >= cam.far) continue;
            const k = py * w + px;
            const stamp = d.nodeIdx + 1;
            if (nodeSawStamp[k] !== stamp) {
              nodeSawStamp[k] = stamp;
              nodeProjPx[d.nodeIdx]++;
            }
            if (z >= depth[k]) continue;

            // Perspective-correct attributes
            const a0 = w0 * ia * z, a1 = w1 * ib * z, a2 = w2 * ic * z;
            const wnx = va.nx * a0 + vb.nx * a1 + vc.nx * a2;
            const wny = va.ny * a0 + vb.ny * a1 + vc.ny * a2;
            const wnz = va.nz * a0 + vb.nz * a1 + vc.nz * a2;
            const wn = norm3(wnx, wny, wnz);
            const wx = va.wx * a0 + vb.wx * a1 + vc.wx * a2;
            const wy = va.wy * a0 + vb.wy * a1 + vc.wy * a2;
            const wz = va.wz * a0 + vb.wz * a1 + vc.wz * a2;

            let ar = va.cr * a0 + vb.cr * a1 + vc.cr * a2;
            let ag = va.cg * a0 + vb.cg * a1 + vc.cg * a2;
            let ab = va.cb * a0 + vb.cb * a1 + vc.cb * a2;
            if (tex) {
              const tu = ((((va.u * a0 + vb.u * a1 + vc.u * a2) % 1) + 1) % 1);
              const tv = ((((va.v * a0 + vb.v * a1 + vc.v * a2) % 1) + 1) % 1);
              const tx = Math.min(tex.width - 1, Math.floor(tu * tex.width));
              const ty = Math.min(tex.height - 1, Math.floor(tv * tex.height));
              const to = (ty * tex.width + tx) * 4;
              ar = (ar * tex.rgba[to]) / 255;
              ag = (ag * tex.rgba[to + 1]) / 255;
              ab = (ab * tex.rgba[to + 2]) / 255;
            }

            // Flip backface normal toward camera for double-sided shading
            const viewDir = norm3(cam.pos[0] - wx, cam.pos[1] - wy, cam.pos[2] - wz);
            let sn = wn;
            if (wn[0] * viewDir[0] + wn[1] * viewDir[1] + wn[2] * viewDir[2] < 0) sn = [-wn[0], -wn[1], -wn[2]];
            const cn = dirWorldToCam(cam, sn);

            // Multi-light 3D shading
            let lr = 0, lg = 0, lb = 0;
            const specExp = 4 + (1 - clamp01(d.roughness)) * 44;
            for (const l of lights) {
              if (l.kind === 'ambient') {
                lr += (l.rgb[0] / 255) * l.intensity;
                lg += (l.rgb[1] / 255) * l.intensity;
                lb += (l.rgb[2] / 255) * l.intensity;
              } else if (l.kind === 'directional' || l.kind === 'rim') {
                const ndotl = clamp01(sn[0] * l.dirNorm[0] + sn[1] * l.dirNorm[1] + sn[2] * l.dirNorm[2]);
                const rimW = l.kind === 'rim' ? pow(clamp01(1 - Math.abs(cn[2])), 2.1) : 1;
                const hDir = norm3(l.dirNorm[0] + viewDir[0], l.dirNorm[1] + viewDir[1], l.dirNorm[2] + viewDir[2]);
                const spec = pow(clamp01(sn[0] * hDir[0] + sn[1] * hDir[1] + sn[2] * hDir[2]), specExp) * (0.18 + d.metallic * 0.65);
                const g = (ndotl * 0.85 + spec) * rimW * l.intensity;
                lr += (l.rgb[0] / 255) * g; lg += (l.rgb[1] / 255) * g; lb += (l.rgb[2] / 255) * g;
              } else if ((l.kind === 'point' || l.kind === 'spot') && l.pos) {
                const lx = l.pos[0] - wx, ly = l.pos[1] - wy, lz = l.pos[2] - wz;
                const dist2 = lx * lx + ly * ly + lz * lz + 0.05;
                const dist = Math.sqrt(dist2);
                const ld: Vec3 = [lx / dist, ly / dist, lz / dist];
                let atten = l.intensity / (1 + dist2 * (1 / Math.max(0.5, (l.radius ?? 6) * 0.6)));
                if (l.kind === 'spot') {
                  const align = -(ld[0] * l.dirNorm[0] + ld[1] * l.dirNorm[1] + ld[2] * l.dirNorm[2]);
                  atten *= clamp01((align - l.coneCos) / Math.max(0.05, 1 - l.coneCos));
                }
                const ndotl = clamp01(sn[0] * ld[0] + sn[1] * ld[1] + sn[2] * ld[2]);
                const hDir = norm3(ld[0] + viewDir[0], ld[1] + viewDir[1], ld[2] + viewDir[2]);
                const spec = pow(clamp01(sn[0] * hDir[0] + sn[1] * hDir[1] + sn[2] * hDir[2]), specExp) * (0.2 + d.metallic * 0.6);
                const g = (ndotl + spec) * atten;
                lr += (l.rgb[0] / 255) * g; lg += (l.rgb[1] / 255) * g; lb += (l.rgb[2] / 255) * g;
              }
            }

            let outR = Math.min(255, Math.round(ar * lr + d.emissiveRgb[0] * d.emissiveIntensity));
            let outG = Math.min(255, Math.round(ag * lg + d.emissiveRgb[1] * d.emissiveIntensity));
            let outB = Math.min(255, Math.round(ab * lb + d.emissiveRgb[2] * d.emissiveIntensity));
            if (doc.fog) {
              const fogT = clamp01((z - doc.fog.start) / Math.max(0.1, doc.fog.end - doc.fog.start));
              const fRgb = hexToRgbTuple(doc.fog.colorHex);
              outR = Math.round(outR * (1 - fogT) + fRgb[0] * fogT);
              outG = Math.round(outG * (1 - fogT) + fRgb[1] * fogT);
              outB = Math.round(outB * (1 - fogT) + fRgb[2] * fogT);
            }

            depth[k] = z;
            partIds[k] = pid;
            nodeIdxBuf[k] = d.nodeIdx;
            worldPosBuf[k * 3] = wx; worldPosBuf[k * 3 + 1] = wy; worldPosBuf[k * 3 + 2] = wz;
            const o = k * 4;
            baseToneRgba[o] = outR; baseToneRgba[o + 1] = outG; baseToneRgba[o + 2] = outB; baseToneRgba[o + 3] = 255;
            normalRgba[o] = Math.round((cn[0] * 0.5 + 0.5) * 255);
            normalRgba[o + 1] = Math.round((cn[1] * 0.5 + 0.5) * 255);
            normalRgba[o + 2] = Math.round((Math.abs(cn[2]) * 0.5 + 0.5) * 255);
            normalRgba[o + 3] = 255;
            if (d.emissiveIntensity > 0) {
              emissionRgba[o] = Math.min(255, Math.round(d.emissiveRgb[0] * d.emissiveIntensity));
              emissionRgba[o + 1] = Math.min(255, Math.round(d.emissiveRgb[1] * d.emissiveIntensity));
              emissionRgba[o + 2] = Math.min(255, Math.round(d.emissiveRgb[2] * d.emissiveIntensity));
              emissionRgba[o + 3] = 255;
            }
          }
        }
      }
    }
  }

  // Gather per-pixel winning telemetry for exact visibility & occlusion
  let subjectPx = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const ni = nodeIdxBuf[k];
      if (ni < 0) continue;
      subjectPx++;
      nodeVisPx[ni]++;
      if (x < nodeMinX[ni]) nodeMinX[ni] = x;
      if (y < nodeMinY[ni]) nodeMinY[ni] = y;
      if (x > nodeMaxX[ni]) nodeMaxX[ni] = x;
      if (y > nodeMaxY[ni]) nodeMaxY[ni] = y;
      const z = depth[k];
      if (z < nodeMinZ[ni]) nodeMinZ[ni] = z;
      if (z > nodeMaxZ[ni]) nodeMaxZ[ni] = z;
    }
  }

  // Composite lit Base Tone over background for Beauty / bypass or characterOnly host
  const litBeauty = bgRgba.slice();
  for (let k = 0; k < nPx; k++) {
    const o = k * 4;
    if (baseToneRgba[o + 3] > 0) {
      litBeauty[o] = baseToneRgba[o];
      litBeauty[o + 1] = baseToneRgba[o + 1];
      litBeauty[o + 2] = baseToneRgba[o + 2];
      litBeauty[o + 3] = 255;
    }
  }

  // Apply Style Cartridge (or bypass / characterOnly masked hybrid)
  const resolvedCart = resolveStyleCartridge(doc.style.cartridgeId ?? 'dore_engraving') ?? STYLE_CARTRIDGE_BY_ID.dore_engraving;
  let finalRgba: Uint8Array;
  if (doc.style.bypassCartridge) {
    finalRgba = litBeauty.slice();
  } else {
    const keyLight = lights.find((l) => l.kind === 'directional');
    const lightDir: Vec3 = doc.style.lightDirOverride ?? (keyLight ? dirWorldToCam(cam, keyLight.dirNorm) : [-0.45, 0.55, 0.7]);
    const styled = applyStyleCartridgeToGbuffer(
      resolvedCart.id,
      { width: w, height: h, diffuseRgba: baseToneRgba, normalRgba, emissionRgba, partIds, depth },
      { ground: !doc.style.characterOnly && !doc.style.maskPartIds?.length, grid: false, detail: doc.style.detail ?? 55, upscale2x: false, lightDir },
    );
    const graded = gradePlateForDetail({ width: styled.width, height: styled.height, rgba: styled.rgba }, doc.style.detail ?? 55);
    const stylized = graded.width === w && graded.height === h ? graded.rgba : styled.rgba;
    if (doc.style.characterOnly || (doc.style.maskPartIds && doc.style.maskPartIds.length > 0)) {
      const allowed = doc.style.maskPartIds && doc.style.maskPartIds.length > 0 ? new Set(doc.style.maskPartIds) : null;
      finalRgba = litBeauty.slice();
      for (let k = 0; k < nPx; k++) {
        const pid = partIds[k];
        if (pid === 0) continue;
        if (allowed && !allowed.has(pid)) continue;
        const o = k * 4;
        finalRgba[o] = stylized[o]; finalRgba[o + 1] = stylized[o + 1]; finalRgba[o + 2] = stylized[o + 2]; finalRgba[o + 3] = 255;
      }
    } else {
      finalRgba = stylized.slice();
    }
  }

  // Optional grit & companion env tint
  const envMode = doc.style.environmentMode;
  const grit = doc.style.grit ?? 0;
  if (envMode && envMode !== 'dry_rag' || grit > 0) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x, o = k * 4;
        const src: [number, number, number] = [finalRgba[o], finalRgba[o + 1], finalRgba[o + 2]];
        const c = envMode && envMode !== 'dry_rag'
          ? applySceneEnvTint(src, partIds[k] > 0, envMode, y / h)
          : src;
        const n = grit > 0 ? (detHash01(x, y, doc.seed + frame * 17) - 0.5) * grit * 0.45 : 0;
        finalRgba[o] = Math.max(0, Math.min(255, Math.round(c[0] + n)));
        finalRgba[o + 1] = Math.max(0, Math.min(255, Math.round(c[1] + n)));
        finalRgba[o + 2] = Math.max(0, Math.min(255, Math.round(c[2] + n)));
      }
    }
  }

  // Depth-tested 3D particle fields
  const tSec = frame / Math.max(1, doc.fps);
  for (let ni = 0; ni < doc.nodes.length; ni++) {
    const node = doc.nodes[ni];
    if (node.kind !== 'particles' || node.visible === false) continue;
    renderParticleField(finalRgba, depth, cam, w, h, node, tSec, doc.seed + ni * 31);
  }

  // Foreground 2D SVG and editorial typography
  const textBoxes = new Map<string, readonly [number, number, number, number] | null>();
  for (const node of doc.nodes) {
    if (node.kind === 'svg' && node.zOrder !== 'back') svgBoxes.set(node.id, renderUnifiedSvgNode(finalRgba, w, h, node));
  }
  for (const node of doc.nodes) {
    if (node.kind === 'text') textBoxes.set(node.id, renderUnifiedTextNode(finalRgba, w, h, node, frame, doc.fps, doc.width));
  }

  // Build spatial inspection telemetry + pairwise 3D AABB collisions
  const nodeTele: NodeSpatialTelemetry[] = [];
  const warnings: string[] = [];
  for (let ni = 0; ni < doc.nodes.length; ni++) {
    const node = doc.nodes[ni];
    let boxPx: readonly [number, number, number, number] | null = null;
    if (node.kind === 'svg') boxPx = svgBoxes.get(node.id) ?? null;
    else if (node.kind === 'text') boxPx = textBoxes.get(node.id) ?? null;
    else if (nodeMaxX[ni] >= nodeMinX[ni]) boxPx = [nodeMinX[ni], nodeMinY[ni], nodeMaxX[ni] + 1, nodeMaxY[ni] + 1];

    const screenBoxNorm = boxPx
      ? ([
          Math.round((boxPx[0] / w) * 1000) / 1000,
          Math.round((boxPx[1] / h) * 1000) / 1000,
          Math.round((boxPx[2] / w) * 1000) / 1000,
          Math.round((boxPx[3] / h) * 1000) / 1000,
        ] as const)
      : null;
    const vis = nodeVisPx[ni];
    const proj = Math.max(vis, nodeProjPx[ni]);
    const occludedPct = proj > 0 ? Math.round(((proj - vis) / proj) * 1000) / 10 : 0;
    const areaFrac = boxPx ? Math.round((((boxPx[2] - boxPx[0]) * (boxPx[3] - boxPx[1])) / nPx) * 1000) / 1000 : 0;
    const clippedEdges: ('left' | 'right' | 'top' | 'bottom' | 'near')[] = [];
    if (nodeClipMask[ni] & 1) clippedEdges.push('left');
    if (nodeClipMask[ni] & 2) clippedEdges.push('right');
    if (nodeClipMask[ni] & 4) clippedEdges.push('top');
    if (nodeClipMask[ni] & 8) clippedEdges.push('bottom');
    if (nodeClipMask[ni] & 16) clippedEdges.push('near');
    if (clippedEdges.length > 0 && (node.kind === 'primitive' || node.kind === 'mesh_asset')) {
      warnings.push(`Node "${node.id}" clips frustum edge(s): ${clippedEdges.join(', ')}`);
    }
    if ((node.kind === 'primitive' || node.kind === 'mesh_asset') && vis === 0 && node.visible !== false) {
      warnings.push(`Node "${node.id}" has 0 visible pixels (off-camera or fully occluded).`);
    }
    nodeTele.push({
      id: node.id,
      kind: node.kind,
      visible: node.visible !== false && (vis > 0 || boxPx !== null),
      screenBoxNorm,
      screenBoxPx: boxPx,
      areaFrac,
      visiblePixels: vis,
      projectedPixels: proj,
      occludedPct,
      depthRange: vis > 0 ? [Math.round(nodeMinZ[ni] * 100) / 100, Math.round(nodeMaxZ[ni] * 100) / 100] : null,
      worldAabb: worldAabbs.get(node.id) ?? null,
      clippedEdges,
    });
  }

  const collisions: AabbCollisionReport[] = [];
  const aabbEntries = [...worldAabbs.entries()];
  for (let i = 0; i < aabbEntries.length; i++) {
    const [idA, a] = aabbEntries[i];
    for (let j = i + 1; j < aabbEntries.length; j++) {
      const [idB, b] = aabbEntries[j];
      const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
      const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
      const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
      if (ox > 0.005 && oy > 0.005 && oz > 0.005) {
        collisions.push({ a: idA, b: idB, penetration: Math.round(Math.min(ox, oy, oz) * 1000) / 1000 });
      }
    }
  }

  const subjectCoveragePct = Math.round((subjectPx / nPx) * 1000) / 10;
  const negativeSpacePct = Math.round((100 - subjectCoveragePct) * 10) / 10;
  let fgSum = 0, bgSum = 0, bgCnt = 0;
  for (let k = 0; k < nPx; k++) {
    const o = k * 4;
    const lum = (0.2126 * finalRgba[o] + 0.7152 * finalRgba[o + 1] + 0.0722 * finalRgba[o + 2]) / 255;
    if (partIds[k] > 0) fgSum += lum;
    else { bgSum += lum; bgCnt++; }
  }
  const fgBgContrast = Math.round(Math.abs((fgSum / Math.max(1, subjectPx)) - (bgSum / Math.max(1, bgCnt))) * 1000) / 1000;
  if (negativeSpacePct < 22) warnings.push(`Negative space ${negativeSpacePct}% is below 22% Restraint target.`);

  const inspection: UnifiedSceneInspection = {
    frame, width: w, height: h, negativeSpacePct, subjectCoveragePct, fgBgContrast,
    nodes: nodeTele, collisions, warnings,
  };

  let depthRgba: Uint8Array | undefined;
  let partMaskRgba: Uint8Array | undefined;
  if (opts.capturePasses) {
    depthRgba = new Uint8Array(nPx * 4);
    partMaskRgba = new Uint8Array(nPx * 4);
    for (let k = 0; k < nPx; k++) {
      const o = k * 4;
      const dNorm = clamp01(1 - (depth[k] - cam.near) / Math.max(1, Math.min(cam.far, 24) - cam.near));
      const v = partIds[k] > 0 ? Math.round(dNorm * 255) : 0;
      depthRgba[o] = v; depthRgba[o + 1] = Math.round(v * 0.92); depthRgba[o + 2] = Math.min(255, Math.round(v * 1.15)); depthRgba[o + 3] = 255;
      const p = partIds[k];
      partMaskRgba[o] = p ? ((p * 67) & 255) : 12;
      partMaskRgba[o + 1] = p ? ((p * 131 + 50) & 255) : 12;
      partMaskRgba[o + 2] = p ? ((p * 197 + 90) & 255) : 16;
      partMaskRgba[o + 3] = 255;
    }
  }

  const debugOverlayRgba = opts.captureDebugOverlay ? renderSpatialDebugOverlay(finalRgba, inspection) : undefined;
  return {
    width: w, height: h, frame, cartridgeId: resolvedCart.id,
    finalRgba, baseToneRgba: litBeauty, normalRgba, depthRgba, partMaskRgba, debugOverlayRgba,
    inspection, ai_generated_pixels: 0,
  };
}
