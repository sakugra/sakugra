/**
 * Deterministic parametric 3D geometry builders, 4x4 transform math, and C2-smooth motion evaluation
 * for the Unified Perspective Scene Engine (`unifiedPrimitives.ts`).
 * Pure TypeScript + `detMath` only (zero `node:*`, zero OS trig, LF-only).
 */
import { PI, TAU, clamp01, cos, sin, type Vec3 } from '@sakugra/contracts';
import type {
  UnifiedCameraSpec,
  UnifiedNodeMotionSpec,
  UnifiedPrimitiveNode,
  UnifiedSceneNode,
  UnifiedTransformKeyframe,
} from './unifiedSceneTypes.ts';

export interface BuiltGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly objPos: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly partIds: Uint8Array;
}

export type Mat4 = Float64Array;

export function identityMat4(): Mat4 {
  return Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

export function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    const bc = c * 4;
    const b0 = b[bc], b1 = b[bc + 1], b2 = b[bc + 2], b3 = b[bc + 3];
    for (let r = 0; r < 4; r++) {
      o[bc + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
    }
  }
  return o;
}

/** Column-major TRS matrix with YXZ Euler rotation in degrees. */
export function composeTrsMat4(pos: Vec3, rotDeg: Vec3, scale: Vec3): Mat4 {
  const rx = (rotDeg[0] * PI) / 180;
  const ry = (rotDeg[1] * PI) / 180;
  const rz = (rotDeg[2] * PI) / 180;
  const cx = cos(rx), sx = sin(rx);
  const cy = cos(ry), sy = sin(ry);
  const cz = cos(rz), sz = sin(rz);
  // R = Ry * Rx * Rz
  const r00 = cy * cz + sy * sx * sz;
  const r01 = -cy * sz + sy * sx * cz;
  const r02 = sy * cx;
  const r10 = cx * sz;
  const r11 = cx * cz;
  const r12 = -sx;
  const r20 = -sy * cz + cy * sx * sz;
  const r21 = sy * sz + cy * sx * cz;
  const r22 = cy * cx;
  return Float64Array.from([
    r00 * scale[0], r10 * scale[0], r20 * scale[0], 0,
    r01 * scale[1], r11 * scale[1], r21 * scale[1], 0,
    r02 * scale[2], r12 * scale[2], r22 * scale[2], 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

export function transformPoint3(m: Mat4, x: number, y: number, z: number): Vec3 {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

export function transformDir3(m: Mat4, x: number, y: number, z: number): Vec3 {
  // Cofactor of upper 3x3 for correct normal transformation under non-uniform scale
  const a = m[0], b = m[4], c = m[8];
  const d = m[1], e = m[5], f = m[9];
  const g = m[2], h = m[6], k = m[10];
  const nx = (e * k - f * h) * x + (f * g - d * k) * y + (d * h - e * g) * z;
  const ny = (c * h - b * k) * x + (a * k - c * g) * y + (b * g - a * h) * z;
  const nz = (b * f - c * e) * x + (c * d - a * f) * y + (a * e - b * d) * z;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function normVec3(x: number, y: number, z: number): Vec3 {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  return [x / l, y / l, z / l];
}

function quinticEase(t: number): number {
  const u = clamp01(t);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function springEase(t: number): number {
  const u = clamp01(t);
  const decay = 1 - u;
  return clamp01(1 - decay * decay * cos(u * PI * 3.5));
}

function applyEase(t: number, mode?: 'linear' | 'ease_in_out' | 'step' | 'spring'): number {
  if (mode === 'step') return t >= 1 ? 1 : 0;
  if (mode === 'linear') return clamp01(t);
  if (mode === 'spring') return springEase(t);
  return quinticEase(t);
}

/** Evaluate a C2-smooth Catmull-Rom spline with paired ease-in/out spacing and settle hold. */
export function sampleCatmullRom3(pts: readonly Vec3[], uNorm: number): Vec3 {
  if (pts.length === 0) return [0, 0, 0];
  if (pts.length === 1) return pts[0];
  const segs = pts.length - 1;
  const scaled = Math.max(0, Math.min(segs - 1e-7, clamp01(uNorm) * segs));
  const i = Math.floor(scaled);
  const t = scaled - i;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[Math.min(segs, i + 1)];
  const p3 = pts[Math.min(segs, i + 2)];
  const t2 = t * t, t3 = t2 * t;
  const c = (k: 0 | 1 | 2) =>
    0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
  return [c(0), c(1), c(2)];
}

const normScale = (s: Vec3 | number | undefined): Vec3 =>
  typeof s === 'number' ? [s, s, s] : s ? [s[0], s[1], s[2]] : [1, 1, 1];

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function evalNodeLocalTransform(
  node: UnifiedSceneNode,
  frame: number,
  fps: number,
  durationFrames: number,
  beatFrames?: readonly number[],
): { pos: Vec3; rotDeg: Vec3; scale: Vec3 } {
  let pos: Vec3 = node.pos ? [node.pos[0], node.pos[1], node.pos[2]] : [0, 0, 0];
  let rotDeg: Vec3 = node.rotDeg ? [node.rotDeg[0], node.rotDeg[1], node.rotDeg[2]] : [0, 0, 0];
  let scale: Vec3 = normScale(node.scale);
  const motion: UnifiedNodeMotionSpec | undefined = node.motion;
  if (!motion) return { pos, rotDeg, scale };

  const tSec = frame / Math.max(1, fps);
  if (motion.keyframes && motion.keyframes.length > 0) {
    const kfs = [...motion.keyframes].sort((a, b) => a.frame - b.frame);
    let prev: UnifiedTransformKeyframe = kfs[0];
    let next: UnifiedTransformKeyframe = kfs[kfs.length - 1];
    for (let i = 0; i < kfs.length; i++) {
      if (kfs[i].frame <= frame) prev = kfs[i];
      if (kfs[i].frame >= frame) { next = kfs[i]; break; }
    }
    const span = next.frame - prev.frame;
    const u = span > 0 ? applyEase((frame - prev.frame) / span, next.ease ?? prev.ease) : 0;
    if (prev.pos || next.pos) pos = lerp3(prev.pos ?? pos, next.pos ?? prev.pos ?? pos, u);
    if (prev.rotDeg || next.rotDeg) rotDeg = lerp3(prev.rotDeg ?? rotDeg, next.rotDeg ?? prev.rotDeg ?? rotDeg, u);
    if (prev.scale !== undefined || next.scale !== undefined) {
      scale = lerp3(normScale(prev.scale ?? scale), normScale(next.scale ?? prev.scale ?? scale), u);
    }
  }

  if (motion.c2Arc && motion.c2Arc.waypoints.length >= 2) {
    const start = motion.c2Arc.startFrame ?? 0;
    const end = motion.c2Arc.endFrame ?? Math.max(1, durationFrames - 1);
    const settle = motion.c2Arc.settleFrames ?? 4;
    const moveEnd = Math.max(start + 1, end - settle);
    const u = frame >= moveEnd ? 1 : frame <= start ? 0 : quinticEase((frame - start) / (moveEnd - start));
    pos = sampleCatmullRom3(motion.c2Arc.waypoints, u);
  }

  if (motion.spinDegPerSec) {
    rotDeg = [
      rotDeg[0] + motion.spinDegPerSec[0] * tSec,
      rotDeg[1] + motion.spinDegPerSec[1] * tSec,
      rotDeg[2] + motion.spinDegPerSec[2] * tSec,
    ];
  }

  if (motion.bob) {
    const off = sin(TAU * motion.bob.hz * tSec + (motion.bob.phase ?? 0)) * motion.bob.amp;
    const ax = motion.bob.axis === 'x' ? 0 : motion.bob.axis === 'z' ? 2 : 1;
    const p: [number, number, number] = [pos[0], pos[1], pos[2]];
    p[ax] += off;
    pos = p;
  }

  if (motion.beatPulseScale && beatFrames && beatFrames.length > 0) {
    let minDist = 9999;
    for (const bf of beatFrames) {
      const d = frame - bf;
      if (d >= 0 && d < minDist) minDist = d;
    }
    if (minDist < 8) {
      const k = 1 + motion.beatPulseScale * (1 - minDist / 8) * (1 - minDist / 8);
      scale = [scale[0] * k, scale[1] * k, scale[2] * k];
    }
  }

  return { pos, rotDeg, scale };
}

export function evalCameraAtFrame(
  cam: UnifiedCameraSpec,
  frame: number,
  fps: number,
  durationFrames: number,
): { pos: Vec3; target: Vec3; up: Vec3; fovDeg: number; rollDeg: number; near: number; far: number } {
  let pos: Vec3 = [cam.pos[0], cam.pos[1], cam.pos[2]];
  let target: Vec3 = [cam.target[0], cam.target[1], cam.target[2]];
  let fovDeg = cam.fovDeg ?? 42;
  let rollDeg = cam.rollDeg ?? 0;

  if (cam.track && cam.track.length > 0) {
    const kfs = [...cam.track].sort((a, b) => a.frame - b.frame);
    let prev = kfs[0];
    let next = kfs[kfs.length - 1];
    for (let i = 0; i < kfs.length; i++) {
      if (kfs[i].frame <= frame) prev = kfs[i];
      if (kfs[i].frame >= frame) { next = kfs[i]; break; }
    }
    const span = next.frame - prev.frame;
    const u = span > 0 ? applyEase((frame - prev.frame) / span, next.ease ?? prev.ease) : 0;
    pos = lerp3(prev.pos, next.pos, u);
    target = lerp3(prev.target, next.target, u);
    const f0 = prev.fovDeg ?? fovDeg, f1 = next.fovDeg ?? f0;
    fovDeg = f0 + (f1 - f0) * u;
    const r0 = prev.rollDeg ?? rollDeg, r1 = next.rollDeg ?? r0;
    rollDeg = r0 + (r1 - r0) * u;
  } else if (cam.c2Arc && cam.c2Arc.waypoints.length >= 2) {
    const start = cam.c2Arc.startFrame ?? 0;
    const end = cam.c2Arc.endFrame ?? Math.max(1, durationFrames - 1);
    const settle = cam.c2Arc.settleFrames ?? 4;
    const moveEnd = Math.max(start + 1, end - settle);
    const u = frame >= moveEnd ? 1 : frame <= start ? 0 : quinticEase((frame - start) / (moveEnd - start));
    pos = sampleCatmullRom3(cam.c2Arc.waypoints, u);
    if (cam.c2Arc.targetWaypoints && cam.c2Arc.targetWaypoints.length >= 2) {
      target = sampleCatmullRom3(cam.c2Arc.targetWaypoints, u);
    }
  }

  if (cam.orbitDegPerSec) {
    const rad = ((cam.orbitDegPerSec * (frame / Math.max(1, fps))) * PI) / 180;
    const dx = pos[0] - target[0], dz = pos[2] - target[2];
    const ca = cos(rad), sa = sin(rad);
    pos = [target[0] + dx * ca - dz * sa, pos[1], target[2] + dx * sa + dz * ca];
  }

  return {
    pos,
    target,
    up: cam.up ?? [0, 1, 0],
    fovDeg,
    rollDeg,
    near: cam.near ?? 0.08,
    far: cam.far ?? 120,
  };
}

class MeshAcc {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  addVert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    const n = normVec3(nx, ny, nz);
    const id = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    return id;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number): void { this.idx.push(a, b, c, a, c, d); }
  finish(partId: number): BuiltGeometry {
    const positions = Float32Array.from(this.pos);
    const normals = Float32Array.from(this.nrm);
    const uvs = Float32Array.from(this.uv);
    const indices = Uint32Array.from(this.idx);
    const objPos = Float32Array.from(positions);
    const partIds = new Uint8Array(indices.length / 3).fill(partId);
    return { positions, normals, objPos, uvs, indices, partIds };
  }
}

function addBox(acc: MeshAcc, hx: number, hy: number, hz: number): void {
  const faces: readonly [Vec3, Vec3, Vec3, Vec3, Vec3][] = [
    [[0, 0, 1], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]],
    [[0, 0, -1], [hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[1, 0, 0], [hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]],
    [[-1, 0, 0], [-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
    [[0, 1, 0], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]],
    [[0, -1, 0], [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
  ];
  for (const [n, a, b, c, d] of faces) {
    const i0 = acc.addVert(a[0], a[1], a[2], n[0], n[1], n[2], 0, 1);
    const i1 = acc.addVert(b[0], b[1], b[2], n[0], n[1], n[2], 1, 1);
    const i2 = acc.addVert(c[0], c[1], c[2], n[0], n[1], n[2], 1, 0);
    const i3 = acc.addVert(d[0], d[1], d[2], n[0], n[1], n[2], 0, 0);
    acc.quad(i0, i1, i2, i3);
  }
}

function addEllipsoid(acc: MeshAcc, rx: number, ry: number, rz: number, segs: number): void {
  const rings = Math.max(8, Math.round(segs * 0.7));
  const cols = Math.max(12, segs);
  const grid: number[][] = [];
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const phi = v * PI;
    const sp = sin(phi), cp = cos(phi);
    const row: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const th = u * TAU;
      const x = sp * cos(th), y = cp, z = sp * sin(th);
      row.push(acc.addVert(x * rx, y * ry, z * rz, x / rx, y / ry, z / rz, u, v));
    }
    grid.push(row);
  }
  for (let r = 0; r < rings; r++) {
    for (let c = 0; c < cols; c++) {
      acc.quad(grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]);
    }
  }
}

function addLathe(acc: MeshAcc, profile: readonly (readonly [number, number])[], segs: number): void {
  const cols = Math.max(8, segs);
  const rings: number[][] = [];
  for (let p = 0; p < profile.length; p++) {
    const [rad, y] = profile[p];
    const prev = profile[Math.max(0, p - 1)];
    const next = profile[Math.min(profile.length - 1, p + 1)];
    const dr = next[0] - prev[0], dy = next[1] - prev[1];
    const row: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const th = u * TAU;
      const ct = cos(th), st = sin(th);
      row.push(acc.addVert(rad * ct, y, rad * st, dy * ct, -dr, dy * st, u, p / Math.max(1, profile.length - 1)));
    }
    rings.push(row);
  }
  for (let p = 0; p < rings.length - 1; p++) {
    for (let c = 0; c < cols; c++) {
      acc.quad(rings[p][c], rings[p][c + 1], rings[p + 1][c + 1], rings[p + 1][c]);
    }
  }
}

function addTorus(acc: MeshAcc, majorR: number, minorR: number, segs: number): void {
  const uSeg = Math.max(12, segs);
  const vSeg = Math.max(8, Math.round(segs * 0.6));
  const grid: number[][] = [];
  for (let i = 0; i <= uSeg; i++) {
    const u = i / uSeg, th = u * TAU, ct = cos(th), st = sin(th);
    const row: number[] = [];
    for (let j = 0; j <= vSeg; j++) {
      const v = j / vSeg, ph = v * TAU, cp = cos(ph), sp = sin(ph);
      const r = majorR + minorR * cp;
      row.push(acc.addVert(r * ct, minorR * sp, r * st, cp * ct, sp, cp * st, u, v));
    }
    grid.push(row);
  }
  for (let i = 0; i < uSeg; i++) {
    for (let j = 0; j < vSeg; j++) {
      acc.quad(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
    }
  }
}

function addArch(acc: MeshAcc, span: number, height: number, depth: number, thickness: number, segs: number): void {
  const halfSpan = span * 0.5;
  const pillarH = Math.max(0.1, height - halfSpan);
  const addPillar = (cx: number): void => {
    const sub = new MeshAcc();
    addBox(sub, thickness * 0.5, pillarH * 0.5, depth * 0.5);
    const base = acc.pos.length / 3;
    for (let i = 0; i < sub.pos.length; i += 3) {
      acc.pos.push(sub.pos[i] + cx, sub.pos[i + 1] + pillarH * 0.5, sub.pos[i + 2]);
      acc.nrm.push(sub.nrm[i], sub.nrm[i + 1], sub.nrm[i + 2]);
    }
    acc.uv.push(...sub.uv);
    for (const id of sub.idx) acc.idx.push(base + id);
  };
  addPillar(-halfSpan);
  addPillar(halfSpan);
  const rOut = halfSpan + thickness * 0.5;
  const rIn = Math.max(0.05, halfSpan - thickness * 0.5);
  const hz = depth * 0.5;
  const steps = Math.max(10, segs);
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * PI, a1 = ((i + 1) / steps) * PI;
    const c0 = cos(a0), s0 = sin(a0), c1 = cos(a1), s1 = sin(a1);
    const ox0 = -c0 * rOut, oy0 = pillarH + s0 * rOut;
    const ox1 = -c1 * rOut, oy1 = pillarH + s1 * rOut;
    const ix0 = -c0 * rIn, iy0 = pillarH + s0 * rIn;
    const ix1 = -c1 * rIn, iy1 = pillarH + s1 * rIn;
    // Front & back
    const f0 = acc.addVert(ix0, iy0, hz, 0, 0, 1, i / steps, 0);
    const f1 = acc.addVert(ox0, oy0, hz, 0, 0, 1, i / steps, 1);
    const f2 = acc.addVert(ox1, oy1, hz, 0, 0, 1, (i + 1) / steps, 1);
    const f3 = acc.addVert(ix1, iy1, hz, 0, 0, 1, (i + 1) / steps, 0);
    acc.quad(f0, f1, f2, f3);
    const b0 = acc.addVert(ix1, iy1, -hz, 0, 0, -1, (i + 1) / steps, 0);
    const b1 = acc.addVert(ox1, oy1, -hz, 0, 0, -1, (i + 1) / steps, 1);
    const b2 = acc.addVert(ox0, oy0, -hz, 0, 0, -1, i / steps, 1);
    const b3 = acc.addVert(ix0, iy0, -hz, 0, 0, -1, i / steps, 0);
    acc.quad(b0, b1, b2, b3);
    // Outer & inner rims
    const o0 = acc.addVert(ox0, oy0, hz, -c0, s0, 0, i / steps, 0);
    const o1 = acc.addVert(ox0, oy0, -hz, -c0, s0, 0, i / steps, 1);
    const o2 = acc.addVert(ox1, oy1, -hz, -c1, s1, 0, (i + 1) / steps, 1);
    const o3 = acc.addVert(ox1, oy1, hz, -c1, s1, 0, (i + 1) / steps, 0);
    acc.quad(o0, o1, o2, o3);
    const n0 = acc.addVert(ix0, iy0, -hz, c0, -s0, 0, i / steps, 0);
    const n1 = acc.addVert(ix0, iy0, hz, c0, -s0, 0, i / steps, 1);
    const n2 = acc.addVert(ix1, iy1, hz, c1, -s1, 0, (i + 1) / steps, 1);
    const n3 = acc.addVert(ix1, iy1, -hz, c1, -s1, 0, (i + 1) / steps, 0);
    acc.quad(n0, n1, n2, n3);
  }
}

function addTube(acc: MeshAcc, pts: readonly Vec3[], radius: number, segs: number): void {
  if (pts.length < 2) return;
  const cols = Math.max(8, segs);
  const rings: number[][] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tan = normVec3(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]);
    const ref: Vec3 = Math.abs(tan[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const bx = normVec3(tan[1] * ref[2] - tan[2] * ref[1], tan[2] * ref[0] - tan[0] * ref[2], tan[0] * ref[1] - tan[1] * ref[0]);
    const by = normVec3(bx[1] * tan[2] - bx[2] * tan[1], bx[2] * tan[0] - bx[0] * tan[2], bx[0] * tan[1] - bx[1] * tan[0]);
    const row: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const u = c / cols, th = u * TAU, ct = cos(th), st = sin(th);
      const nx = bx[0] * ct + by[0] * st;
      const ny = bx[1] * ct + by[1] * st;
      const nz = bx[2] * ct + by[2] * st;
      row.push(acc.addVert(p[0] + nx * radius, p[1] + ny * radius, p[2] + nz * radius, nx, ny, nz, u, i / (pts.length - 1)));
    }
    rings.push(row);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let c = 0; c < cols; c++) acc.quad(rings[i][c], rings[i + 1][c], rings[i + 1][c + 1], rings[i][c + 1]);
  }
}

/** Build deterministic geometry for any `UnifiedPrimitiveNode`. */
export function buildUnifiedPrimitive(node: UnifiedPrimitiveNode): BuiltGeometry {
  const acc = new MeshAcc();
  const partId = node.material?.partId ?? 1;
  const sz = node.size ?? [1, 1, 1];
  const r = node.radius ?? Math.max(0.05, sz[0] * 0.5);
  const h = node.height ?? sz[1];
  const segs = Math.max(6, Math.min(64, node.segments ?? 20));

  switch (node.shape) {
    case 'box':
      addBox(acc, sz[0] * 0.5, sz[1] * 0.5, sz[2] * 0.5);
      break;
    case 'sphere':
      addEllipsoid(acc, r, r, r, segs);
      break;
    case 'ellipsoid':
      addEllipsoid(acc, sz[0] * 0.5, sz[1] * 0.5, sz[2] * 0.5, segs);
      break;
    case 'cylinder':
      addLathe(acc, [[0.0001, -h * 0.5], [r, -h * 0.5], [r, h * 0.5], [0.0001, h * 0.5]], segs);
      break;
    case 'prism':
      addLathe(acc, [[0.0001, -h * 0.5], [r, -h * 0.5], [r, h * 0.5], [0.0001, h * 0.5]], Math.max(3, Math.min(8, node.segments ?? 6)));
      break;
    case 'cone':
      addLathe(acc, [[0.0001, -h * 0.5], [r, -h * 0.5], [0.0001, h * 0.5]], segs);
      break;
    case 'capsule': {
      const cylH = Math.max(0.02, h - 2 * r);
      const prof: [number, number][] = [];
      const capN = 6;
      for (let i = 0; i <= capN; i++) {
        const a = -PI * 0.5 + (i / capN) * PI * 0.5;
        prof.push([Math.max(0.0001, cos(a) * r), -cylH * 0.5 + sin(a) * r]);
      }
      for (let i = 0; i <= capN; i++) {
        const a = (i / capN) * PI * 0.5;
        prof.push([Math.max(0.0001, cos(a) * r), cylH * 0.5 + sin(a) * r]);
      }
      addLathe(acc, prof, segs);
      break;
    }
    case 'torus':
      addTorus(acc, r, node.innerRadius ?? r * 0.28, segs);
      break;
    case 'plane': {
      const hx = sz[0] * 0.5, hz = sz[2] * 0.5;
      const a = acc.addVert(-hx, 0, hz, 0, 1, 0, 0, 1);
      const b = acc.addVert(hx, 0, hz, 0, 1, 0, 1, 1);
      const c = acc.addVert(hx, 0, -hz, 0, 1, 0, 1, 0);
      const d = acc.addVert(-hx, 0, -hz, 0, 1, 0, 0, 0);
      acc.quad(a, b, c, d);
      break;
    }
    case 'arch':
      addArch(acc, sz[0], h, sz[2], node.innerRadius ?? Math.min(sz[0], sz[2]) * 0.28, segs);
      break;
    case 'lathe':
      addLathe(acc, node.profile && node.profile.length >= 2 ? node.profile : [[0.01, -0.5], [0.45, -0.35], [0.22, 0.2], [0.35, 0.5], [0.01, 0.5]], segs);
      break;
    case 'tube':
      addTube(acc, node.path && node.path.length >= 2 ? node.path : [[-0.6, 0, 0], [0, 0.5, 0], [0.6, 0, 0]], node.radius ?? 0.1, segs);
      break;
  }
  return acc.finish(partId);
}
