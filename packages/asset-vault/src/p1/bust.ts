/**
 * Sculpted mirror bust + arched mirror frame + plinth kit, promoted from P1
 * (`01-nobody-knows-you-reel/src/assets.ts` + `scenes.ts`).
 *
 * The bust is the 852-triangle canonical face sculpt worn as a mask over a blank ovoid head, on a
 * lofted neck/shoulder chest cut; the mask is pre-split into rigid Voronoi shards so it can break.
 * Face units throughout (`BUST_U` metres each); `bustMeshes` places it in world space.
 */
import { FACE_LEFT_EYE_LOOP, FACE_RIGHT_EYE_LOOP, FACE_TRIANGLES_852 } from '@sakugra/contracts';
import { canonicalFaceLandmarks, faceMesh } from '@sakugra/pixel-renderer';
import { PI, TAU, cos, hash01, sin, smoother, type Vec3 } from './det.ts';
import { P, box, ellipsoid, loft, makeMesh, merge, patch, transformed, type Mesh } from './mesh.ts';

/** Metres per face unit: a monumental bust, about 3.3x life size. */
export const BUST_U = 0.3;
/** World position of the face-unit origin (the bust faces down -z). */
export const BUST_POS: Vec3 = [0, 2.42, 3.0];
/** Number of rigid Voronoi shards the mask breaks into. */
export const BUST_SHARDS = 46;

interface BustParts {
  mask: Mesh;
  shardOf: Uint16Array;
  shardC: Float64Array;
  head: Mesh;
  sockets: Mesh;
  marker: Mesh;
  body: Mesh;
}
let bustParts: BustParts | null = null;

/** Nearest-seed (Voronoi) shard id per triangle centroid in the mask's xy plane. */
export function voronoiTriangleShards(positions: ArrayLike<number>, triangles: ArrayLike<number>, nShards: number, seed: number): { shardOf: Uint16Array; centroids: Float64Array } {
  const nt = triangles.length / 3;
  const seeds: [number, number][] = [];
  for (let s = 0; s < nShards; s++) seeds.push([(hash01(s, 1, seed) - 0.5) * 1.7, -1.35 + hash01(s, 2, seed) * 2.6]);
  const shardOf = new Uint16Array(nt);
  const acc = new Float64Array(nShards * 4);
  for (let t = 0; t < nt; t++) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) {
      const v = triangles[t * 3 + k];
      cx += positions[v * 3] / 3;
      cy += positions[v * 3 + 1] / 3;
      cz += positions[v * 3 + 2] / 3;
    }
    let best = 0, bd = Infinity;
    for (let s = 0; s < nShards; s++) {
      const d = (cx - seeds[s][0]) * (cx - seeds[s][0]) + (cy - seeds[s][1]) * (cy - seeds[s][1]);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    shardOf[t] = best;
    acc[best * 4] += cx;
    acc[best * 4 + 1] += cy;
    acc[best * 4 + 2] += cz;
    acc[best * 4 + 3]++;
  }
  const centroids = new Float64Array(nShards * 3);
  for (let s = 0; s < nShards; s++) for (let d = 0; d < 3; d++) centroids[s * 3 + d] = acc[s * 4 + 3] ? acc[s * 4 + d] / acc[s * 4 + 3] : 0;
  return { shardOf, centroids };
}

function bust(): BustParts {
  if (bustParts) return bustParts;
  const lm = canonicalFaceLandmarks({ preset: 'hero_vagabond', relief: 1.05, brow_depth: 1.1 });
  const fm = faceMesh(lm, FACE_TRIANGLES_852, { canonicalWinding: true });
  // Unshared vertices so the 852 triangles can break into rigid shards.
  const nt = fm.triangles.length / 3;
  const pos = new Float64Array(nt * 9), nrm = new Float64Array(nt * 9), idx = new Uint32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) {
      const v = fm.triangles[t * 3 + k];
      for (let d = 0; d < 3; d++) {
        pos[(t * 3 + k) * 3 + d] = fm.positions[v * 3 + d];
        nrm[(t * 3 + k) * 3 + d] = fm.normals[v * 3 + d];
      }
      idx[t * 3 + k] = t * 3 + k;
    }
  }
  const { shardOf, centroids: shardC } = voronoiTriangleShards(fm.positions, fm.triangles, BUST_SHARDS, 852);
  const mask = makeMesh(pos, idx, P.BUST, 0.86, 0, nrm);
  const head = ellipsoid([0, 0.04, -0.34], [0.8, 1.27, 0.98], P.BUST, 0.78, 30);
  const eyeC = (loop: readonly number[]): Vec3 => {
    const c: Vec3 = [0, 0, 0];
    for (const i of loop) for (let d = 0; d < 3; d++) c[d] += lm[i * 3 + d] / loop.length;
    return c;
  };
  const eL = eyeC(FACE_LEFT_EYE_LOOP), eR = eyeC(FACE_RIGHT_EYE_LOOP);
  const sockets = merge([ellipsoid([eL[0], eL[1], eL[2] - 0.12], [0.24, 0.13, 0.07], P.SOCKET, 0, 12), ellipsoid([eR[0], eR[1], eR[2] - 0.12], [0.24, 0.13, 0.07], P.SOCKET, 0, 12)]);
  // Hollow "face not found" detection box floating off the blank head, revealed when the mask falls.
  const bar = (x0: number, y0: number, x1: number, y1: number): Mesh => patch(1, 1, (a, b) => [x0 + (x1 - x0) * a, 0.14 + y0 + (y1 - y0) * b, 1.6], P.ACCENT, 1, 1);
  const marker = merge([bar(-0.5, 0.4, 0.5, 0.5), bar(-0.5, -0.5, 0.5, -0.4), bar(-0.5, -0.4, -0.4, 0.4), bar(0.4, -0.4, 0.5, 0.4)]);
  // Neck, trapezius slope, shoulders and the chest cut that sits on the plinth: one loft.
  const body = loft([{ c: [0, -1.0, -0.3], rx: 0.5, rz: 0.52 }, { c: [0, -1.72, -0.36], rx: 0.48, rz: 0.5 }, { c: [0, -2.15, -0.4], rx: 0.92, rz: 0.62 }, { c: [0, -2.55, -0.4], rx: 1.78, rz: 0.8 }, { c: [0, -3.1, -0.4], rx: 1.98, rz: 0.86 }, { c: [0, -3.6, -0.4], rx: 1.72, rz: 0.8 }], P.BUST, 0.76, 30);
  bustParts = { mask, shardOf, shardC, head, sockets, marker, body };
  return bustParts;
}

/**
 * The bust in world space at `pos`. `shatter` 0..1 breaks the mask into rigid shards that open like
 * a corolla and fall; `socketLit` swaps the eye sockets to the accent part. Last mesh is the plinth.
 */
export function bustMeshes(shatter: number, socketLit: boolean, pos: Vec3 = BUST_POS): Mesh[] {
  const b = bust();
  let mask = b.mask;
  if (shatter > 0) {
    const mp = b.mask.pos.slice(), nrm = b.mask.nrm.slice();
    const nt = b.shardOf.length;
    for (let t = 0; t < nt; t++) {
      const s = b.shardOf[t];
      const cx = b.shardC[s * 3], cy = b.shardC[s * 3 + 1], cz = b.shardC[s * 3 + 2];
      // Shards nearest the crack origin (between the eyes) let go first.
      const delay = Math.min(0.55, Math.sqrt(cx * cx + (cy - 0.25) * (cy - 0.25)) * 0.32) + hash01(s, 3, 13) * 0.08;
      const k = shatter <= delay ? 0 : (shatter - delay) / (1 - delay);
      if (k <= 0) continue;
      const e = k * (1.6 - 0.6 * k);
      const ang = e * (0.6 + hash01(s, 4, 13) * 2.2) * (hash01(s, 5, 13) < 0.5 ? -1 : 1);
      const ax = hash01(s, 6, 13) * TAU;
      const ux = cos(ax), uy = sin(ax);
      const ca = cos(ang), sa = sin(ang);
      const rl = Math.sqrt(cx * cx + (cy - 0.1) * (cy - 0.1));
      const ra = hash01(s, 10, 13) * TAU;
      const rx = rl > 0.08 ? cx / rl : cos(ra), ry = rl > 0.08 ? (cy - 0.1) / rl : sin(ra);
      const reach = (1.0 + 1.5 * hash01(s, 7, 13)) * e;
      let dx = rx * reach, dy = ry * reach * 0.9 + 0.2 * e - k * k * 1.3;
      const dz = (0.35 + hash01(s, 8, 13) * 0.9) * e;
      // Push shards that would come to rest over the detection box on out along their radial.
      const clear = 1.0 - Math.max(Math.abs(cx + dx), Math.abs(cy + dy - 0.14));
      if (clear > 0) {
        const push = (clear / Math.max(0.35, Math.max(Math.abs(rx), Math.abs(ry)))) * smoother(k * 2.5);
        dx += rx * push;
        dy += ry * push;
      }
      for (let v = t * 3; v < t * 3 + 3; v++) {
        // Rodrigues rotation about the in-plane axis (ux, uy, 0) through the shard centroid.
        for (const arr of [mp, nrm]) {
          const isPos = arr === mp;
          const px = arr[v * 3] - (isPos ? cx : 0), py = arr[v * 3 + 1] - (isPos ? cy : 0), pz = arr[v * 3 + 2] - (isPos ? cz : 0);
          const dot = px * ux + py * uy;
          const crx = uy * pz, cry = -ux * pz, crz = ux * py - uy * px;
          arr[v * 3] = px * ca + crx * sa + ux * dot * (1 - ca) + (isPos ? cx + dx : 0);
          arr[v * 3 + 1] = py * ca + cry * sa + uy * dot * (1 - ca) + (isPos ? cy + dy : 0);
          arr[v * 3 + 2] = pz * ca + crz * sa + (isPos ? cz + dz : 0);
        }
      }
    }
    mask = { ...b.mask, pos: mp, nrm };
  }
  const sockets = socketLit ? { ...b.sockets, part: new Uint8Array(b.sockets.part.length).fill(P.ACCENT), emit: new Float32Array(b.sockets.emit.length).fill(1) } : b.sockets;
  const out = [mask, b.head, b.body, sockets];
  if (shatter > 0.35) out.push(b.marker);
  const world = out.map((m) => transformed(m, { yaw: PI, scale: BUST_U, t: pos }));
  world.push(box([pos[0] - 0.62, 0, pos[2] - 0.18], [pos[0] + 0.62, pos[1] - 3.55 * BUST_U, pos[2] + 0.62], P.PLINTH, 0.5));
  return world;
}

/** Arched mirror frame: jambs `hw` apart, springing at `spring`, swept as a tube in the plane z. */
export const MIRROR_ARCH = { hw: 1.75, spring: 3.5, z: 4.5, r: 0.14 } as const;

/** [frame tube, mirror glass fan] for the arched mirror pedestal. */
export function mirrorArchMeshes(a: { hw: number; spring: number; z: number; r: number } = MIRROR_ARCH): Mesh[] {
  const path: [number, number][] = [];
  for (let i = 0; i <= 10; i++) path.push([-a.hw, (a.spring * i) / 10]);
  for (let i = 1; i < 28; i++) path.push([-a.hw * cos((PI * i) / 28), a.spring + a.hw * sin((PI * i) / 28)]);
  for (let i = 10; i >= 0; i--) path.push([a.hw, (a.spring * i) / 10]);
  const n = path.length - 1;
  const frame = patch(12, n, (u, v) => {
    const i = Math.min(n, Math.round(v * n));
    const p = path[i], q = path[Math.min(n, i + 1)], o = path[Math.max(0, i - 1)];
    const tx = q[0] - o[0], ty = q[1] - o[1];
    const tl = Math.sqrt(tx * tx + ty * ty) || 1;
    const ang = u * TAU;
    return [p[0] + (-ty / tl) * a.r * cos(ang), p[1] + (tx / tl) * a.r * cos(ang), a.z + a.r * 1.5 * sin(ang)];
  }, P.FRAME, 0.62);
  // The glass: a fan inside the arch, just behind the frame.
  const pos: number[] = [0, (a.spring * 2.2) / 3.5, a.z + 0.05];
  const idx: number[] = [];
  const rim: [number, number][] = [[-a.hw, 0]];
  for (let i = 0; i <= 28; i++) rim.push([-a.hw * cos((PI * i) / 28), a.spring + a.hw * sin((PI * i) / 28)]);
  rim.push([a.hw, 0]);
  for (const p of rim) pos.push(p[0], p[1], a.z + 0.05);
  for (let i = 1; i < rim.length; i++) idx.push(0, i, i + 1);
  idx.push(0, rim.length, 1);
  return [frame, makeMesh(pos, idx, P.MIRROR, 0.34)];
}
