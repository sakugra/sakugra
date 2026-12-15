/**
 * Masonry keystone arch + lathe column kit, promoted from P3 (`03-autonomous-wildcard-a/src/setPieces.ts`).
 *
 * A semicircular arch of nine voussoirs whose keystone is left out (placed separately by
 * `buildKeystone`), two lathe-turned columns (cinema-gpu `generateLatheRevolution`), a plinth,
 * a checker floor, and Voronoi glass shards from cinema-gpu's closed-form reversible shatter.
 */
import { DEG2RAD, cos, qRotate, sin, type Quat, type Vec3 } from '@sakugra/contracts';
import { evaluateVoronoiShatterShards, generateLatheRevolution } from '@sakugra/cinema-gpu';

export type Rgb = readonly [number, number, number];

export interface SceneMesh {
  name: string;
  /** World-space positions, 3 per vertex. */
  positions: Float32Array;
  indices: Uint32Array;
  /** Smooth world-space vertex normals; omit for flat-shaded faces. */
  normals?: Float32Array;
  partId: number;
  albedo: Rgb;
  /** Checkerboard: `uvs` (2 per vertex) alternate `albedo` / `albedo2` every `1 / checker` uv units. */
  uvs?: Float32Array;
  checker?: number;
  albedo2?: Rgb;
  emission?: Rgb;
}

/** Kit part ids (partId 4 is the cartridge accent, so the focal keystone uses it). */
export const ARCH_PART = { BG: 0, HAND: 1, ARCH: 2, FLOOR: 3, FOCAL: 4, SHARD: 5 } as const;
const PART = ARCH_PART;

export const ARCH = {
  center: [0, 3.0, -2.2] as Vec3,
  rInner: 1.85,
  rOuter: 2.75,
  halfDepth: 0.45,
  stones: 9,
  keystoneIndex: 4,
} as const;
export const ARCH_APEX: Vec3 = [0, ARCH.center[1] + (ARCH.rInner + ARCH.rOuter) / 2, ARCH.center[2]];
export const PLINTH_TOP: Vec3 = [3.5, 0.8, 0.5];
export const COLUMN_X = 4.5;
export const COLUMN_Z = -3.6;
export const COLUMN_TOP_Y = 3.85;
export const COLUMN_PROFILE: readonly (readonly [number, number])[] = [
  [0.62, 0], [0.62, 0.18], [0.46, 0.3], [0.4, 0.5], [0.34, 3.2], [0.42, 3.38], [0.58, 3.5], [0.58, 3.7], [0.02, 3.85],
];

const STONE: Rgb = [176, 170, 158];
const STONE_DARK: Rgb = [128, 124, 118];
const GLASS: Rgb = [214, 240, 255];

function mesh(name: string, verts: number[], tris: number[], partId: number, albedo: Rgb, extra: Partial<SceneMesh> = {}): SceneMesh {
  return { name, positions: new Float32Array(verts), indices: new Uint32Array(tris), partId, albedo, ...extra };
}

/** 12 triangles for 8 corners ordered (bottom ring 0..3, top ring 4..7). */
const HEX_TRIS = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];

export function boxMesh(name: string, c: Vec3, half: Vec3, partId: number, albedo: Rgb): SceneMesh {
  const v: number[] = [];
  for (const sy of [-1, 1]) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) v.push(c[0] + sx * half[0], c[1] + sy * half[1], c[2] + sz * half[2]);
  return mesh(name, v, HEX_TRIS, partId, albedo);
}

/** Local-space corners of one voussoir wedge (arch plane = XY, centred on the arch centre). */
function wedgeCorners(a0Deg: number, a1Deg: number, r0: number, r1: number, halfDepth: number): Vec3[] {
  const out: Vec3[] = [];
  for (const z of [-halfDepth, halfDepth]) {
    for (const [a, r] of [[a0Deg, r0], [a1Deg, r0], [a1Deg, r1], [a0Deg, r1]] as const) out.push([r * cos(a * DEG2RAD), r * sin(a * DEG2RAD), z]);
  }
  return out;
}

const KEY_A0 = 180 - (ARCH.keystoneIndex + 1) * (180 / ARCH.stones);
const KEY_A1 = 180 - ARCH.keystoneIndex * (180 / ARCH.stones);
/** Keystone wedge corners relative to its own centroid (slightly proud of the ring, like a real keystone). */
const KEYSTONE_LOCAL: Vec3[] = (() => {
  const c = wedgeCorners(KEY_A0, KEY_A1, ARCH.rInner - 0.12, ARCH.rOuter + 0.22, ARCH.halfDepth + 0.1);
  const mid: Vec3 = [0, (ARCH.rInner + ARCH.rOuter) / 2, 0];
  return c.map((p): Vec3 => [p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]]);
})();

/** Static architecture: piers, imposts, eight voussoirs, plinth and two columns. */
export function buildArchitecture(): SceneMesh[] {
  const out: SceneMesh[] = [];
  const [cx, cy, cz] = ARCH.center;
  const rm = (ARCH.rInner + ARCH.rOuter) / 2, hw = (ARCH.rOuter - ARCH.rInner) / 2;
  for (const side of [-1, 1]) {
    out.push(boxMesh(`pier_${side}`, [cx + side * rm, cy / 2, cz], [hw, cy / 2, ARCH.halfDepth], PART.ARCH, STONE));
    out.push(boxMesh(`impost_${side}`, [cx + side * rm, cy - 0.09, cz], [hw + 0.12, 0.09, ARCH.halfDepth + 0.1], PART.ARCH, STONE_DARK));
    out.push(boxMesh(`base_${side}`, [cx + side * rm, 0.14, cz], [hw + 0.16, 0.14, ARCH.halfDepth + 0.14], PART.ARCH, STONE_DARK));
  }
  const step = 180 / ARCH.stones;
  for (let i = 0; i < ARCH.stones; i++) {
    if (i === ARCH.keystoneIndex) continue;
    const corners = wedgeCorners(180 - (i + 1) * step + 0.6, 180 - i * step - 0.6, ARCH.rInner, ARCH.rOuter, ARCH.halfDepth);
    out.push(mesh(`voussoir_${i}`, corners.flatMap((p) => [cx + p[0], cy + p[1], cz + p[2]]), HEX_TRIS, PART.ARCH, i % 2 ? STONE : STONE_DARK));
  }
  out.push(boxMesh('plinth', [PLINTH_TOP[0], PLINTH_TOP[1] / 2, PLINTH_TOP[2]], [0.5, PLINTH_TOP[1] / 2, 0.5], PART.ARCH, STONE_DARK));
  const lathe = generateLatheRevolution(COLUMN_PROFILE, 20);
  for (const side of [-1, 1]) {
    const pos = new Float32Array(lathe.positions.length);
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = lathe.positions[i] + side * COLUMN_X;
      pos[i + 1] = lathe.positions[i + 1];
      pos[i + 2] = lathe.positions[i + 2] + COLUMN_Z;
    }
    out.push({ name: `column_${side}`, positions: pos, indices: lathe.indices, normals: lathe.normals, partId: PART.ARCH, albedo: STONE });
  }
  return out;
}

/** Checker floor, subdivided so vertex snapping and affine warping have something to chew on. */
export function buildFloor(): SceneMesh {
  const N = 14, half = 9, z0 = -8, z1 = 7;
  const verts: number[] = [], uvs: number[] = [], tris: number[] = [];
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      verts.push(-half + (2 * half * i) / N, 0, z0 + ((z1 - z0) * j) / N);
      uvs.push(i / N, j / N);
    }
  }
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      tris.push(a, c, b, b, c, d);
    }
  }
  return mesh('floor', verts, tris, PART.FLOOR, [96, 104, 122], { uvs: new Float32Array(uvs), checker: 7, albedo2: [46, 52, 66] });
}

/** The glass keystone at `center`, oriented by `quat`, uniformly scaled. */
export function buildKeystone(center: Vec3, quat: Quat, scale: number): SceneMesh {
  const v: number[] = [];
  for (const p of KEYSTONE_LOCAL) {
    const r = qRotate(quat, [p[0] * scale, p[1] * scale, p[2] * scale]);
    v.push(center[0] + r[0], center[1] + r[1], center[2] + r[2]);
  }
  return mesh('keystone', v, HEX_TRIS, PART.FOCAL, GLASS, { emission: [26, 44, 58] });
}

const OCTA = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
const OCTA_TRIS = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];

export interface ShatterSpec {
  origin: Vec3;
  triggerSimTime: number;
  shardCount: number;
  impulse: number;
  seed: number;
}

/** Glass shards at `simTime` from cinema-gpu's closed-form reversible Voronoi shatter (empty while intact). */
export function buildKeystoneShards(spec: ShatterSpec, simTime: number, baseScale: number): SceneMesh[] {
  const st = evaluateVoronoiShatterShards({ origin: spec.origin, triggerSimTime: spec.triggerSimTime, simTime, shardCount: spec.shardCount, impulse: spec.impulse, seed: spec.seed });
  if (st.intact) return [];
  const focalVerts: number[] = [], focalTris: number[] = [], glassVerts: number[] = [], glassTris: number[] = [];
  for (const sh of st.shards) {
    const [rx, ry, rz] = sh.rotationDeg.map((d) => d * DEG2RAD);
    const cxr = cos(rx), sxr = sin(rx), cyr = cos(ry), syr = sin(ry), czr = cos(rz), szr = sin(rz);
    const focal = sh.index % 3 === 0;
    const verts = focal ? focalVerts : glassVerts, tris = focal ? focalTris : glassTris;
    const base = verts.length / 3;
    for (const o of OCTA) {
      let x = o[0] * sh.scale[0] * baseScale, y = o[1] * sh.scale[1] * baseScale, z = o[2] * sh.scale[2] * baseScale;
      let t = y * cxr - z * sxr; z = y * sxr + z * cxr; y = t;
      t = x * cyr + z * syr; z = -x * syr + z * cyr; x = t;
      t = x * czr - y * szr; y = x * szr + y * czr; x = t;
      verts.push(sh.position[0] + x, sh.position[1] + y, sh.position[2] + z);
    }
    for (const i of OCTA_TRIS) tris.push(base + i);
  }
  return [
    mesh('shards_focal', focalVerts, focalTris, PART.FOCAL, [255, 232, 220], { emission: [120, 44, 36] }),
    mesh('shards_glass', glassVerts, glassTris, PART.SHARD, GLASS, { emission: [30, 70, 90] }),
  ];
}
