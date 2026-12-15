/**
 * Triangle meshes for the perspective rasterizer plus the primitive builders the sets use.
 * World space: metres, +y up, the Person stands at the origin facing +z.
 */
import type { FrameScene } from '@sakugra/contracts';
import { TAU, cos, sin, type Vec3 } from './det.ts';

/** Scene part ids (the cartridge kernels reserve partId 4 for their accent colour). */
export const P = {
  BG: 0,
  GROUND: 1,
  PERSON: 2,
  COAT: 3,
  ACCENT: 4,
  CROWD: 5,
  PORTAL: 6,
  MONOLITH: 7,
  BUST: 8,
  VEIL: 9,
  FRAME: 10,
  MIRROR: 11,
  SOCKET: 12,
  PLINTH: 13,
  HAIR: 14,
} as const;

export interface Mesh {
  pos: Float64Array;
  nrm: Float64Array;
  idx: Uint32Array;
  /** Per triangle: scene part id, base tone 0..1 and emission 0..1. */
  part: Uint8Array;
  tone: Float32Array;
  emit: Float32Array;
}

export function makeMesh(pos: ArrayLike<number>, idx: ArrayLike<number>, part: number, tone: number, emit = 0, nrm?: ArrayLike<number>): Mesh {
  const nt = idx.length / 3;
  const m: Mesh = {
    pos: Float64Array.from(pos),
    nrm: nrm ? Float64Array.from(nrm) : new Float64Array(pos.length),
    idx: Uint32Array.from(idx),
    part: new Uint8Array(nt).fill(part),
    tone: new Float32Array(nt).fill(tone),
    emit: new Float32Array(nt).fill(emit),
  };
  if (!nrm) computeNormals(m);
  return m;
}

/** Smooth vertex normals from area-weighted face normals. */
export function computeNormals(m: Mesh): void {
  const { pos, nrm, idx } = m;
  nrm.fill(0);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      nrm[v] += nx;
      nrm[v + 1] += ny;
      nrm[v + 2] += nz;
    }
  }
  for (let v = 0; v < nrm.length; v += 3) {
    const l = Math.sqrt(nrm[v] * nrm[v] + nrm[v + 1] * nrm[v + 1] + nrm[v + 2] * nrm[v + 2]);
    if (l > 1e-14) {
      nrm[v] /= l;
      nrm[v + 1] /= l;
      nrm[v + 2] /= l;
    } else nrm[v + 1] = 1;
  }
}

export interface Xform {
  /** Yaw about +y (radians), uniform scale, then translation. */
  yaw?: number;
  scale?: number;
  t?: ArrayLike<number>;
  /** Optional pitch about +x applied before yaw. */
  pitch?: number;
}

export function transformed(m: Mesh, x: Xform): Mesh {
  const cy = cos(x.yaw ?? 0), sy = sin(x.yaw ?? 0), cp = cos(x.pitch ?? 0), sp = sin(x.pitch ?? 0);
  const s = x.scale ?? 1;
  const tx = x.t?.[0] ?? 0, ty = x.t?.[1] ?? 0, tz = x.t?.[2] ?? 0;
  const pos = new Float64Array(m.pos.length);
  const nrm = new Float64Array(m.nrm.length);
  const rot = (src: Float64Array, dst: Float64Array, i: number, k: number, ox: number, oy: number, oz: number): void => {
    const x0 = src[i], y0 = src[i + 1], z0 = src[i + 2];
    const y1 = y0 * cp - z0 * sp, z1 = y0 * sp + z0 * cp;
    dst[i] = (x0 * cy + z1 * sy) * k + ox;
    dst[i + 1] = y1 * k + oy;
    dst[i + 2] = (-x0 * sy + z1 * cy) * k + oz;
  };
  for (let i = 0; i < pos.length; i += 3) {
    rot(m.pos, pos, i, s, tx, ty, tz);
    rot(m.nrm, nrm, i, 1, 0, 0, 0);
  }
  return { pos, nrm, idx: m.idx, part: m.part, tone: m.tone, emit: m.emit };
}

export function merge(meshes: readonly Mesh[]): Mesh {
  let nv = 0, nt = 0;
  for (const m of meshes) {
    nv += m.pos.length;
    nt += m.idx.length;
  }
  const out: Mesh = { pos: new Float64Array(nv), nrm: new Float64Array(nv), idx: new Uint32Array(nt), part: new Uint8Array(nt / 3), tone: new Float32Array(nt / 3), emit: new Float32Array(nt / 3) };
  let vo = 0, to = 0;
  for (const m of meshes) {
    out.pos.set(m.pos, vo);
    out.nrm.set(m.nrm, vo);
    for (let i = 0; i < m.idx.length; i++) out.idx[to + i] = m.idx[i] + vo / 3;
    out.part.set(m.part, to / 3);
    out.tone.set(m.tone, to / 3);
    out.emit.set(m.emit, to / 3);
    vo += m.pos.length;
    to += m.idx.length;
  }
  return out;
}

/** A rig-core / cloth-sim FrameScene as a mesh (strokes and emission primitives are not drawn). */
export function meshFromFrameScene(s: FrameScene, partOf: (triPartId: number) => number, toneOf: (materialId: number, triPartId: number) => number): Mesh {
  const nt = s.indices.length / 3;
  const part = new Uint8Array(nt);
  const tone = new Float32Array(nt);
  for (let t = 0; t < nt; t++) {
    part[t] = partOf(s.triPartId[t]);
    tone[t] = toneOf(s.triMaterialId[t], s.triPartId[t]);
  }
  return { pos: s.positions, nrm: s.normals, idx: s.indices, part, tone, emit: new Float32Array(nt) };
}

/** A (nu+1) x (nv+1) parametric patch; `f(u, v)` in 0..1. Wound so +normal = du x dv. */
export function patch(nu: number, nv: number, f: (u: number, v: number) => Vec3, part: number, tone: number, emit = 0): Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...f(i / nu, j / nv));
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
    }
  }
  return makeMesh(pos, idx, part, tone, emit);
}

export function ellipsoid(c: ArrayLike<number>, r: ArrayLike<number>, part: number, tone: number, seg = 28, emit = 0): Mesh {
  return patch(seg * 2, seg, (u, v) => {
    const th = u * TAU, ph = (v - 0.5) * (TAU / 2);
    return [c[0] + r[0] * cos(ph) * sin(th), c[1] + r[1] * sin(ph), c[2] + r[2] * cos(ph) * cos(th)];
  }, part, tone, emit);
}

/** Lofted tube through rings (centre + elliptical radii); open ends. */
export function loft(rings: readonly { c: ArrayLike<number>; rx: number; rz: number }[], part: number, tone: number, seg = 28): Mesh {
  const n = rings.length - 1;
  return patch(seg, n * 4, (u, v) => {
    const f = v * n;
    const i = Math.min(n - 1, Math.floor(f));
    const k = f - i;
    const a = rings[i], b = rings[i + 1];
    const s = k * k * (3 - 2 * k);
    const th = u * TAU;
    return [a.c[0] + (b.c[0] - a.c[0]) * k + (a.rx + (b.rx - a.rx) * s) * sin(th), a.c[1] + (b.c[1] - a.c[1]) * k, a.c[2] + (b.c[2] - a.c[2]) * k + (a.rz + (b.rz - a.rz) * s) * cos(th)];
  }, part, tone);
}

/** Axis-aligned box with flat faces. */
export function box(lo: ArrayLike<number>, hi: ArrayLike<number>, part: number, tone: number, emit = 0): Mesh {
  const faces: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  ];
  const meshes: Mesh[] = [];
  for (const q of faces) {
    const pos: number[] = [];
    for (const [a, b, c] of q) pos.push(a ? hi[0] : lo[0], b ? hi[1] : lo[1], c ? hi[2] : lo[2]);
    meshes.push(makeMesh(pos, [0, 1, 2, 0, 2, 3], part, tone, emit));
  }
  return merge(meshes);
}

/** Set tone/part/emit on every triangle (returns the same mesh). */
export function paint(m: Mesh, o: { part?: number; tone?: number; emit?: number }): Mesh {
  if (o.part !== undefined) m.part.fill(o.part);
  if (o.tone !== undefined) m.tone.fill(o.tone);
  if (o.emit !== undefined) m.emit.fill(o.emit);
  return m;
}
