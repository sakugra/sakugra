/**
 * Triangle soup builder for the diorama. Every solid is flat-shaded and every face normal is
 * oriented away from an interior reference point, so winding order never matters and the
 * rasteriser needs no back-face culling. Only exact IEEE ops, Math.sqrt and detMath trig.
 */
import { TAU, cos, qRotate, sin, type Quat, type Vec3 } from '@sakugra/contracts';

/**
 * Semantic part ids (`4` is the accent part in every kernel). `banner` is internal: iso.ts
 * hands it to the kernels as the accent (4) unless a cartridge's input grade presses it as cloth.
 */
export const PART = { stone: 1, statue: 2, ring: 3, accent: 4, crystal: 5, cloak: 6, mast: 7, banner: 8 } as const;

export interface Surf {
  part: number;
  /** 0xRRGGBB albedo. */
  albedo: number;
  /** 0..255 emission (drives the kernels' spark mask). */
  emit?: number;
}

export interface Mesh {
  pos: number[];
  nrm: number[];
  idx: number[];
  part: number[];
  albedo: number[];
  emit: number[];
  twoSided: number[];
}

export function newMesh(): Mesh {
  return { pos: [], nrm: [], idx: [], part: [], albedo: [], emit: [], twoSided: [] };
}

export function clearMesh(m: Mesh): void {
  m.pos.length = 0;
  m.nrm.length = 0;
  m.idx.length = 0;
  m.part.length = 0;
  m.albedo.length = 0;
  m.emit.length = 0;
  m.twoSided.length = 0;
}

export function vert(m: Mesh, p: ArrayLike<number>, n: ArrayLike<number>): number {
  m.pos.push(p[0], p[1], p[2]);
  m.nrm.push(n[0], n[1], n[2]);
  return m.pos.length / 3 - 1;
}

export function tri(m: Mesh, a: number, b: number, c: number, s: Surf, twoSided = 0): void {
  m.idx.push(a, b, c);
  m.part.push(s.part);
  m.albedo.push(s.albedo);
  m.emit.push(s.emit ?? 0);
  m.twoSided.push(twoSided);
}

/** Append `src` to `dst` (used for the cached statue poses). */
export function appendMesh(dst: Mesh, src: Mesh): void {
  const base = dst.pos.length / 3;
  for (let i = 0; i < src.pos.length; i++) dst.pos.push(src.pos[i]);
  for (let i = 0; i < src.nrm.length; i++) dst.nrm.push(src.nrm[i]);
  for (let i = 0; i < src.idx.length; i++) dst.idx.push(src.idx[i] + base);
  for (let i = 0; i < src.part.length; i++) {
    dst.part.push(src.part[i]);
    dst.albedo.push(src.albedo[i]);
    dst.emit.push(src.emit[i]);
    dst.twoSided.push(src.twoSided[i]);
  }
}

/** Flat convex polygon. Newell normal (robust when a corner is collapsed), oriented away from `inside`. */
export function poly(m: Mesh, pts: readonly Vec3[], inside: ArrayLike<number>, s: Surf): void {
  let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
    cx += a[0];
    cy += a[1];
    cz += a[2];
  }
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (l < 1e-12) return;
  nx /= l;
  ny /= l;
  nz /= l;
  if (nx * (cx / n - inside[0]) + ny * (cy / n - inside[1]) + nz * (cz / n - inside[2]) < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const nn = [nx, ny, nz];
  const base = vert(m, pts[0], nn);
  for (let i = 1; i < n; i++) vert(m, pts[i], nn);
  for (let i = 1; i + 1 < n; i++) tri(m, base, base + i, base + i + 1, s);
}

const HEXA_FACES = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] as const;

/** Hexahedron from a bottom loop c[0..3] and the matching top loop c[4..7]. */
export function hexa(m: Mesh, c: readonly Vec3[], s: Surf): void {
  const mid: Vec3 = [0, 0, 0];
  for (const p of c) {
    mid[0] += p[0] / 8;
    mid[1] += p[1] / 8;
    mid[2] += p[2] / 8;
  }
  for (const f of HEXA_FACES) poly(m, [c[f[0]], c[f[1]], c[f[2]], c[f[3]]], mid, s);
}

export function box(m: Mesh, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, s: Surf): void {
  hexa(m, [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz],
    [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
  ], s);
}

/** Vertical n-gon frustum from (y0, r0) to (y1, r1), faceted, capped at both ends. */
export function prism(m: Mesh, cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, sides: number, s: Surf, phase = 0): void {
  const bot: Vec3[] = [];
  const top: Vec3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = phase + (TAU * i) / sides;
    const c = cos(a);
    const sn = sin(a);
    bot.push([cx + c * r0, y0, cz + sn * r0]);
    top.push([cx + c * r1, y1, cz + sn * r1]);
  }
  const mid: Vec3 = [cx, (y0 + y1) / 2, cz];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    poly(m, [bot[i], bot[j], top[j], top[i]], mid, s);
  }
  poly(m, bot, mid, s);
  poly(m, top, mid, s);
}

/** Flat band ring (rectangular section) in the local XZ plane, rotated by `q` about `centre`. */
export function ringBand(m: Mesh, R: number, halfW: number, halfT: number, segs: number, q: Quat, centre: Vec3, s: Surf): void {
  const at = (a: number, r: number, y: number): Vec3 => {
    const p = qRotate(q, [cos(a) * r, y, sin(a) * r]);
    return [p[0] + centre[0], p[1] + centre[1], p[2] + centre[2]];
  };
  for (let i = 0; i < segs; i++) {
    const a0 = (TAU * i) / segs;
    const a1 = (TAU * (i + 1)) / segs;
    const mid = at((a0 + a1) / 2, R, 0);
    const ib0 = at(a0, R - halfW, -halfT), ob0 = at(a0, R + halfW, -halfT), it0 = at(a0, R - halfW, halfT), ot0 = at(a0, R + halfW, halfT);
    const ib1 = at(a1, R - halfW, -halfT), ob1 = at(a1, R + halfW, -halfT), it1 = at(a1, R - halfW, halfT), ot1 = at(a1, R + halfW, halfT);
    poly(m, [ob0, ob1, ot1, ot0], mid, s);
    poly(m, [ib0, ib1, it1, it0], mid, s);
    poly(m, [it0, it1, ot1, ot0], mid, s);
    poly(m, [ib0, ib1, ob1, ob0], mid, s);
  }
}

/** Octahedral jewel. */
export function octa(m: Mesh, c: ArrayLike<number>, r: number, s: Surf): void {
  const px: Vec3 = [c[0] + r, c[1], c[2]], nx: Vec3 = [c[0] - r, c[1], c[2]];
  const py: Vec3 = [c[0], c[1] + r * 1.35, c[2]], ny: Vec3 = [c[0], c[1] - r * 1.35, c[2]];
  const pz: Vec3 = [c[0], c[1], c[2] + r], nz: Vec3 = [c[0], c[1], c[2] - r];
  for (const y of [py, ny]) {
    poly(m, [px, pz, y], c, s);
    poly(m, [pz, nx, y], c, s);
    poly(m, [nx, nz, y], c, s);
    poly(m, [nz, px, y], c, s);
  }
}
