/**
 * Group F shared kit plumbing: grid / tube-sweep mesh builders and a two-sided orthographic z-buffer
 * that writes a multi-hue `CartridgeGbuffer` plus world positions / normals, so a kit plate can go
 * straight into `renderDirectionalShadowMask(scene, sun, gb.camera, w, h, { worldPos, normals })`.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only.
 */
import { TAU, cos, sin, type Vec3 } from '@sakugra/contracts';
import type { CartridgeGbuffer, OrthoShadowCamera } from '@sakugra/pixel-renderer';
import { makeMesh, type Mesh } from '../p1/mesh.ts';

export type Rgb = readonly [number, number, number];
/** Read-only vector input (accepts `ShadowVec3` as well as `Vec3`). */
export type V3 = readonly [number, number, number];

export interface KitGbuffer extends CartridgeGbuffer {
  readonly partIds: Uint8Array;
  /** Linear view depth (background = far plane, never NaN). */
  readonly depth: Float32Array;
  /** World xyz per texel; NaN marks background (sunlit) for `renderDirectionalShadowMask`. */
  readonly worldPos: Float32Array;
  /** Unit world normal per texel, flipped toward the camera (two-sided). */
  readonly worldNormal: Float32Array;
  readonly camera: OrthoShadowCamera;
  /** Covered texels. */
  readonly coverage: number;
}

export const v3sub = (a: V3, b: V3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const v3add = (a: V3, b: V3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const v3dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const v3cross = (a: V3, b: V3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function v3unit(a: V3): Vec3 {
  const l = Math.sqrt(v3dot(a, a));
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}

/** Orthographic camera orbiting `target`: yaw about +y (0 = on +z looking down -z), pitch > 0 looks down. */
export function orbitCamera(target: Vec3, yaw: number, pitch: number, width: number, dist = 40): OrthoShadowCamera {
  const p = Math.max(-1.4, Math.min(1.4, pitch)), cp = cos(p);
  const f: Vec3 = [-sin(yaw) * cp, -sin(p), -cos(yaw) * cp];
  return { position: v3add(target, f, -dist), forward: f, up: [0, 1, 0], width };
}

/** Quad grid through `rows` (each row a polyline of equal length); shared vertices -> smooth normals. */
export function gridMesh(rows: readonly (readonly V3[])[], part: number, tone: number, emit = 0): Mesh {
  const nu = rows[0].length - 1, pos: number[] = [], idx: number[] = [];
  for (const row of rows) for (const p of row) pos.push(p[0], p[1], p[2]);
  for (let j = 0; j < rows.length - 1; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
    }
  }
  return makeMesh(pos, idx, part, tone, emit);
}

/** Swept tube along `path` with parallel-transport frames; radius `r(t)`, t in 0..1; open ends. */
export function tube(path: readonly V3[], r: (t: number) => number, part: number, tone: number, seg = 6): Mesh {
  const n = path.length - 1, rows: Vec3[][] = [];
  let N: Vec3 = [0, 0, 0];
  for (let i = 0; i <= n; i++) {
    const T = v3unit(v3sub(path[Math.min(n, i + 1)], path[Math.max(0, i - 1)]));
    if (i === 0) N = v3unit(v3cross(T, Math.abs(T[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    N = v3unit(v3add(N, T, -v3dot(N, T)));
    const B = v3cross(T, N), rr = r(i / n), row: Vec3[] = [];
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * TAU;
      row.push(v3add(v3add(path[i], N, cos(a) * rr), B, sin(a) * rr));
    }
    rows.push(row);
  }
  return gridMesh(rows, part, tone);
}

/** Conical helix (curl / ringlet / tendril): `turns` loops along `axis` from `root`, radius r0 -> r1. */
export function helixPath(root: Vec3, axis: Vec3, len: number, r0: number, r1: number, turns: number, phase = 0, n = 28): Vec3[] {
  const A = v3unit(axis), e1 = v3unit(v3cross(A, Math.abs(A[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), e2 = v3cross(A, e1), out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = phase + turns * TAU * t, rr = r0 + (r1 - r0) * t;
    out.push(v3add(v3add(v3add(root, A, len * t), e1, cos(a) * rr), e2, sin(a) * rr));
  }
  return out;
}

/** Two-sided orthographic z-buffer: albedo = `palette[part] * tone`, emission = `palette[part] * emit`. */
export function rasterizeKit(meshes: readonly Mesh[], palette: readonly Rgb[], cam: OrthoShadowCamera, w: number, h: number): KitGbuffer {
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) throw new Error(`rasterizeKit: bad size ${w}x${h}`);
  const f = v3unit(cam.forward), r = v3unit(v3cross(f, cam.up)), u = v3cross(r, f);
  const kx = w / cam.width, ky = h / (cam.height ?? (cam.width * h) / w), [ox, oy, oz] = cam.position;
  const n = w * h, zb = new Float32Array(n).fill(Infinity);
  const diffuseRgba = new Uint8Array(n * 4), normalRgba = new Uint8Array(n * 4), emissionRgba = new Uint8Array(n * 4), partIds = new Uint8Array(n);
  const worldPos = new Float32Array(n * 3).fill(Number.NaN), worldNormal = new Float32Array(n * 3);
  for (const m of meshes) {
    const P = m.pos, Nm = m.nrm, S = new Float64Array(P.length);
    for (let v = 0; v < P.length; v += 3) {
      const dx = P[v] - ox, dy = P[v + 1] - oy, dz = P[v + 2] - oz;
      S[v] = w / 2 + (dx * r[0] + dy * r[1] + dz * r[2]) * kx;
      S[v + 1] = h / 2 - (dx * u[0] + dy * u[1] + dz * u[2]) * ky;
      S[v + 2] = dx * f[0] + dy * f[1] + dz * f[2];
    }
    for (let t = 0; t < m.idx.length / 3; t++) {
      const a = m.idx[t * 3] * 3, b = m.idx[t * 3 + 1] * 3, c = m.idx[t * 3 + 2] * 3;
      const ax = S[a], ay = S[a + 1], bx = S[b], by = S[b + 1], cx = S[c], cy = S[c + 1];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      const col = palette[m.part[t]] ?? [255, 0, 255], tone = m.tone[t], emit = m.emit[t];
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5;
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const w0 = ((cx - bx) * (py - by) - (cy - by) * (px - bx)) / area;
          const w1 = ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const k = y * w + x, z = w0 * S[a + 2] + w1 * S[b + 2] + w2 * S[c + 2];
          if (z >= zb[k]) continue;
          zb[k] = z;
          let nx = w0 * Nm[a] + w1 * Nm[b] + w2 * Nm[c], ny = w0 * Nm[a + 1] + w1 * Nm[b + 1] + w2 * Nm[c + 1], nz = w0 * Nm[a + 2] + w1 * Nm[b + 2] + w2 * Nm[c + 2];
          let nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          if (nx * f[0] + ny * f[1] + nz * f[2] > 0) nl = -nl;
          nx /= nl; ny /= nl; nz /= nl;
          for (let d = 0; d < 3; d++) {
            worldPos[k * 3 + d] = w0 * P[a + d] + w1 * P[b + d] + w2 * P[c + d];
            diffuseRgba[k * 4 + d] = Math.min(255, Math.round(col[d] * tone));
            emissionRgba[k * 4 + d] = Math.min(255, Math.round(col[d] * emit));
          }
          worldNormal[k * 3] = nx; worldNormal[k * 3 + 1] = ny; worldNormal[k * 3 + 2] = nz;
          normalRgba[k * 4] = Math.round((nx * r[0] + ny * r[1] + nz * r[2]) * 127.5 + 127.5);
          normalRgba[k * 4 + 1] = Math.round((nx * u[0] + ny * u[1] + nz * u[2]) * 127.5 + 127.5);
          normalRgba[k * 4 + 2] = Math.round(-(nx * f[0] + ny * f[1] + nz * f[2]) * 127.5 + 127.5);
          diffuseRgba[k * 4 + 3] = normalRgba[k * 4 + 3] = emissionRgba[k * 4 + 3] = 255;
          partIds[k] = m.part[t];
        }
      }
    }
  }
  let far = 0, coverage = 0;
  for (let k = 0; k < n; k++) if (zb[k] !== Infinity) { far = Math.max(far, zb[k]); coverage++; }
  for (let k = 0; k < n; k++) if (zb[k] === Infinity) zb[k] = far + 1;
  return { width: w, height: h, diffuseRgba, normalRgba, emissionRgba, partIds, depth: zb, worldPos, worldNormal, camera: cam, coverage };
}
