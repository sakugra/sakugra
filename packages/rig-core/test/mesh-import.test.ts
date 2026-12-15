import { describe, expect, it } from 'vitest';
import { PI, TRI_FLAG, hashFrameScene, validateFrameScene } from '@sakugra/contracts';
import { CAST_IDS, CAST_PRESETS, exportGlb, exportImportedMeshToObj, importedMeshToFrameScene, normalizeImportedMesh, parseGlbMesh, parseObjMesh, type ImportedMesh } from '../src/index.ts';

const RAW = { align: 'none', targetSpanM: 0 } as const;
const vec = (a: ArrayLike<number>, i: number): [number, number, number] => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
const bytesOf = (m: ImportedMesh): string => [m.positions, m.normals, m.indices, m.partIds, m.tones].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('hex')).join('|');

function expectUnitNormals(m: ImportedMesh): void {
  for (let v = 0; v < m.vertexCount; v++) {
    const [x, y, z] = vec(m.normals, v);
    expect(Number.isFinite(x + y + z)).toBe(true);
    expect(Math.abs(Math.sqrt(x * x + y * y + z * z) - 1)).toBeLessThan(1e-5);
  }
}

/** Geometric face normal of triangle t, unnormalised. */
function faceN(m: ImportedMesh, t: number): [number, number, number] {
  const a = vec(m.positions, m.indices[t * 3]), b = vec(m.positions, m.indices[t * 3 + 1]), c = vec(m.positions, m.indices[t * 3 + 2]);
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
}

const POLY_OBJ = `﻿# mixed polygons\r
o polys\r
v 0 0 0\r
v 1 0 0\r
v 1 1 0\r
v 0 1 0\r
v 2 0 0\r
v 3 0 0\r
v 3.5 0.8 0\r
v 2.5 1.5 0\r
v 1.8 0.8 0\r
g tri\r
f 1 2 3\r
g quad\r
f 1 2 3 4\r
usemtl penta\r
f 5 6 7 8 9\r
`;

describe('parseObjMesh', () => {
  it('fan-triangulates triangles, quads and pentagons and assigns part ids per group / material', () => {
    const m = parseObjMesh(POLY_OBJ, RAW);
    expect(m.format).toBe('obj');
    expect(m.name).toBe('polys');
    expect(m.triangleCount).toBe(1 + 2 + 3);
    expect(Array.from(m.indices.slice(9))).toEqual([4, 5, 6, 4, 6, 7, 4, 7, 8]);
    expect(Array.from(m.partIds)).toEqual([2, 3, 3, 4, 4, 4]);
    for (const p of m.partIds) expect(p).toBeGreaterThanOrEqual(1);
    expectUnitNormals(m);
    for (let t = 0; t < m.triangleCount; t++) expect(faceN(m, t)[2]).toBeGreaterThan(0);
    expect(m.normals[2]).toBeCloseTo(1, 6);
  });

  it('resolves negative indices and v//vn, v/vt/vn corners, keeping file normals', () => {
    const src = ['v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'vt 0 0', 'vt 1 0', 'vt 0 1', 'vn 0 0 2', 'vn 0 0 1', 'f -3//-2 -2//-1 -1//-1', 'f 1/1/1 2/2/2 3/3/2', 'f -3/-3 -2/-2 -1/-1'].join('\n');
    const m = parseObjMesh(src.split('\n').slice(0, 10).join('\n'), RAW);
    expect(m.triangleCount).toBe(2);
    expect(Array.from(m.indices.slice(0, 3))).toEqual([0, 1, 2]);
    expect(vec(m.positions, m.indices[1])).toEqual([1, 0, 0]);
    expect(vec(m.normals, 0)).toEqual([0, 0, 1]); // file normal renormalised
    // A face without vn on any corner switches the whole mesh to synthesised normals.
    const mixed = parseObjMesh(src, RAW);
    expect(mixed.triangleCount).toBe(3);
    expectUnitNormals(mixed);
  });

  it('synthesises smooth normals, welding split vertices at the same position', () => {
    // Two triangles folded 90 degrees along the x axis, each with its own copies of the hinge vertices.
    const src = ['v 0 0 0', 'v 1 0 0', 'v 0 0 -1', 'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'f 1 2 3', 'f 4 6 5'].join('\n');
    const m = parseObjMesh(src, RAW);
    expect(m.vertexCount).toBe(6);
    const s = Math.SQRT1_2;
    for (const v of [0, 1]) {
      const a = vec(m.normals, m.indices[v]);
      const b = vec(m.normals, v === 0 ? m.indices[3] : m.indices[5]);
      expect(a[0]).toBeCloseTo(b[0], 6);
      expect(a[1]).toBeCloseTo(b[1], 6);
      expect(a[2]).toBeCloseTo(b[2], 6);
      expect(Math.abs(a[1])).toBeCloseTo(s, 5);
      expect(Math.abs(a[2])).toBeCloseTo(s, 5);
    }
    // The unshared corners keep their own face normal.
    expect(Math.abs(vec(m.normals, m.indices[2])[1])).toBeCloseTo(1, 6);
    // recomputeNormals overrides file normals.
    const withVn = parseObjMesh(`${src.split('\n').slice(0, 6).join('\n')}\nvn 1 0 0\nf 1//1 2//1 3//1\nf 4//1 6//1 5//1`, { ...RAW, recomputeNormals: true });
    expect(Math.abs(vec(withVn.normals, 0)[0])).toBeLessThan(1e-6);
  });

  it("expands to unshared vertices with exact face normals for shading: 'flat'", () => {
    const m = parseObjMesh(POLY_OBJ.replace('v 1 1 0', 'v 1 1 0.5'), { ...RAW, shading: 'flat' });
    expect(m.vertexCount).toBe(m.triangleCount * 3);
    expect(Array.from(m.indices)).toEqual(Array.from({ length: m.triangleCount * 3 }, (_, i) => i));
    for (let t = 0; t < m.triangleCount; t++) {
      const f = faceN(m, t), l = Math.hypot(...f);
      for (let k = 0; k < 3; k++) {
        const n = vec(m.normals, t * 3 + k);
        for (let c = 0; c < 3; c++) expect(n[c]).toBeCloseTo(f[c] / l, 6);
      }
    }
  });

  it("aligns to 'origin' / 'ground' and normalises the longest axis to targetSpanM", () => {
    const box = ['v 2 1 5', 'v 6 1 5', 'v 6 3 5', 'v 2 3 6', 'f 1 2 3', 'f 1 3 4'].join('\n');
    const o = parseObjMesh(box);
    expect(o.bounds.span).toBeCloseTo(2, 6);
    for (const c of o.bounds.center) expect(Math.abs(c)).toBeLessThan(1e-6);
    expect(o.bounds.max[0]).toBeCloseTo(1, 6);
    const g = parseObjMesh(box, { align: 'ground', targetSpanM: 8 });
    expect(g.bounds.min[1]).toBe(0);
    expect(g.bounds.max[1]).toBeCloseTo(4, 6);
    expect(g.bounds.span).toBeCloseTo(8, 6);
    expect(Math.abs(g.bounds.center[0]) + Math.abs(g.bounds.center[2])).toBeLessThan(1e-6);
    const raw = parseObjMesh(box, { align: 'none', targetSpanM: 0 });
    expect(raw.bounds.min).toEqual([2, 1, 5]);
    expect(raw.bounds.span).toBe(4);
  });

  it('throws descriptive errors on corrupt input', () => {
    expect(() => parseObjMesh('')).toThrow(/empty geometry/);
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0\nv 0 1 0')).toThrow(/empty geometry/);
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0\nf 1 2 3')).toThrow(/line 3: vertex index 3 is out of range/);
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0\nf 1 2 -3')).toThrow(/out of range/);
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 1 2')).toThrow(/bad vertex index '0'/);
    expect(() => parseObjMesh('v 0 NaN 0')).toThrow(/line 1: non-finite coordinate/);
    expect(() => parseObjMesh('v 0 1e999 0')).toThrow(/non-finite/);
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0\nf 1 2')).toThrow(/at least 3 vertices/);
    expect(() => parseObjMesh(POLY_OBJ, { maxTriangles: 4 })).toThrow(/maxTriangles 4/);
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1/9 2 3')).toThrow(/texture index 9/);
    expect(() => normalizeImportedMesh({ positions: new Float32Array([0, 0, 0]), indices: new Uint32Array([0, 0, 1]) })).toThrow(/out of range/);
  });

  it('is byte-identical across repeated calls and round-trips through exportImportedMeshToObj', () => {
    const a = parseObjMesh(POLY_OBJ), b = parseObjMesh(POLY_OBJ);
    expect(bytesOf(a)).toBe(bytesOf(b));
    const text = exportImportedMeshToObj(a);
    expect(text).toBe(exportImportedMeshToObj(b));
    expect(text).toMatch(/^# polys: 9 vertices, 6 triangles/);
    expect(text).toContain('f 1//1 2//2 3//3');
    expect(text).not.toContain('-0.00000');
    const back = parseObjMesh(text, RAW);
    expect(back.triangleCount).toBe(a.triangleCount);
    expect(back.vertexCount).toBe(a.vertexCount);
    expect(Array.from(back.indices)).toEqual(Array.from(a.indices));
    for (let i = 0; i < a.positions.length; i++) expect(Math.abs(back.positions[i] - a.positions[i])).toBeLessThanOrEqual(5e-6);
    expect(exportImportedMeshToObj(back)).toBe(text);
  });
});

// ------------------------------------------------------------------ glb

function packGlb(json: unknown, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jl = Math.ceil(text.length / 4) * 4, bl = Math.ceil(bin.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jl + 8 + bl), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jl);
  out.set(text, 20);
  dv.setUint32(20 + jl, bl, true);
  dv.setUint32(24 + jl, 0x004e4942, true);
  out.set(bin, 28 + jl);
  return out;
}

/** One triangle, interleaved POSITION + NORMAL (stride 24), u16 indices after a 4-byte gap. */
function triangleGlb(nodes: unknown[], scenes: unknown[] | undefined, extra: Record<string, unknown> = {}): Uint8Array {
  const bin = new Uint8Array(72 + 4 + 8), dv = new DataView(bin.buffer);
  const verts = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  verts.forEach((p, i) => {
    p.forEach((x, c) => dv.setFloat32(i * 24 + c * 4, x, true));
    dv.setFloat32(i * 24 + 20, 1, true); // normal +z
  });
  [0, 1, 2].forEach((x, i) => dv.setUint16(76 + i * 2, x, true));
  return packGlb({
    asset: { version: '2.0' },
    ...(scenes ? { scene: 0, scenes } : {}),
    nodes,
    meshes: [{ name: 'tri', primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.25, 0.25, 0.25, 1] } }],
    accessors: [
      { bufferView: 0, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 0, byteOffset: 12, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, byteOffset: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 72, byteStride: 24 }, { buffer: 0, byteOffset: 74, byteLength: 10 }],
    buffers: [{ byteLength: bin.length }],
    ...extra,
  }, bin);
}

const H = Math.SQRT1_2;
const TRS_NODES = [
  { name: 'root', translation: [1, 2, 3], rotation: [0, H, 0, H], scale: [2, 2, 2], children: [1] },
  { name: 'leaf', translation: [0, 1, 0], mesh: 0 },
];

describe('parseGlbMesh', () => {
  it('imports an exportGlb preset with >200 vertices / triangles, unit normals and a valid FrameScene', () => {
    const glb = exportGlb(CAST_PRESETS[CAST_IDS[0]]());
    const m = parseGlbMesh(glb);
    expect(m.format).toBe('glb');
    expect(m.vertexCount).toBeGreaterThan(200);
    expect(m.triangleCount).toBeGreaterThan(200);
    expect(m.bounds.span).toBeCloseTo(2, 5);
    expectUnitNormals(m);
    expect(new Set(m.partIds).size).toBeGreaterThan(1);
    for (const t of m.tones) expect(t >= 0 && t <= 1).toBe(true);
    expect(bytesOf(parseGlbMesh(glb))).toBe(bytesOf(m));
    const sc = importedMeshToFrameScene(m, { yawRad: 0.4, pitchRad: -0.1, scale: 0.5, offset: [0, 1, 0] });
    expect(validateFrameScene(sc)).toEqual([]);
    expect(sc.indices.length).toBe(m.triangleCount * 3);
    expect(sc.positions.length).toBe(m.vertexCount * 3);
    expect(hashFrameScene(importedMeshToFrameScene(m, { yawRad: 0.4, pitchRad: -0.1, scale: 0.5, offset: [0, 1, 0] }))).toBe(hashFrameScene(sc));
  });

  it('composes the node hierarchy (TRS, matrix, byteStride, u16 indices, baseColor tone)', () => {
    const m = parseGlbMesh(triangleGlb(TRS_NODES, [{ nodes: [0] }]), RAW);
    // world = T(1,2,3) * Ry(90) * S(2) * T(0,1,0): (x,y,z) -> (1 + 2z, 4 + 2y, 3 - 2x)
    const want = [[1, 4, 3], [1, 4, 1], [1, 6, 3]];
    want.forEach((w, i) => w.forEach((x, c) => expect(m.positions[i * 3 + c]).toBeCloseTo(x, 5)));
    for (let v = 0; v < 3; v++) {
      const n = vec(m.normals, v);
      expect(n[0]).toBeCloseTo(1, 5);
      expect(Math.abs(n[1]) + Math.abs(n[2])).toBeLessThan(1e-5);
    }
    expect(faceN(m, 0)[0]).toBeGreaterThan(0);
    expect(m.tones[0]).toBeCloseTo(0.5, 6);
    expect(m.partIds[0]).toBe(1);
    expect(m.name).toBe('tri');
    // Root nodes are found without `scenes`; a column-major matrix equals the TRS chain.
    expect(bytesOf(parseGlbMesh(triangleGlb(TRS_NODES, undefined), RAW))).toBe(bytesOf(m));
    const M = [0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 1, 2, 3, 1];
    const viaMatrix = parseGlbMesh(triangleGlb([{ matrix: M, children: [1] }, TRS_NODES[1]], [{ nodes: [0] }]), RAW);
    for (let i = 0; i < 9; i++) expect(viaMatrix.positions[i]).toBeCloseTo(m.positions[i], 5);
  });

  it('keeps mirrored nodes CCW with normals through the inverse-transpose', () => {
    const m = parseGlbMesh(triangleGlb([{ scale: [-1, 3, 1], mesh: 0 }], [{ nodes: [0] }]), RAW);
    const f = faceN(m, 0), n = vec(m.normals, 0);
    expect(f[0] * n[0] + f[1] * n[1] + f[2] * n[2]).toBeGreaterThan(0);
    expect(n[2]).toBeCloseTo(1, 6);
    // Non-uniform parent scale over a tilted child: the normal stays perpendicular to the sheared plane.
    const s = parseGlbMesh(triangleGlb([{ scale: [1, 4, 1], children: [1] }, { rotation: [0.38268343, 0, 0, 0.92387953], mesh: 0 }], [{ nodes: [0] }]), RAW);
    expect(Math.abs(vec(s.normals, 0)[1])).toBeGreaterThan(0.1);
    const fs = faceN(s, 0), ns = vec(s.normals, 0), l = Math.hypot(...fs);
    for (let c = 0; c < 3; c++) expect(ns[c]).toBeCloseTo(fs[c] / l, 5);
  });

  it('rejects malformed containers', () => {
    const good = triangleGlb(TRS_NODES, [{ nodes: [0] }]);
    const bad = (mut: (b: Uint8Array, dv: DataView) => void): Uint8Array => {
      const b = good.slice();
      mut(b, new DataView(b.buffer));
      return b;
    };
    expect(() => parseGlbMesh(good.subarray(0, 10))).toThrow(/too short/);
    expect(() => parseGlbMesh(bad((_, dv) => dv.setUint32(0, 0x12345678, true)))).toThrow(/bad magic/);
    expect(() => parseGlbMesh(bad((_, dv) => dv.setUint32(4, 1, true)))).toThrow(/version 1/);
    expect(() => parseGlbMesh(bad((_, dv) => dv.setUint32(8, good.length + 4, true)))).toThrow(/length field/);
    expect(() => parseGlbMesh(bad((_, dv) => dv.setUint32(16, 0x004e4942, true)))).toThrow(/first chunk is not JSON/);
    expect(() => parseGlbMesh(bad((b) => (b[20] = 0x7b + 1)))).toThrow(/JSON chunk does not parse/);
    expect(() => parseGlbMesh(triangleGlb([{ mesh: 0 }], [{ nodes: [0] }], { accessors: [{ bufferView: 0, componentType: 5126, count: 99, type: 'VEC3' }] }))).toThrow(/runs past its bufferView/);
    expect(() => parseGlbMesh(triangleGlb([{ children: [0] }], [{ nodes: [0] }]))).toThrow(/reached twice/);
    expect(() => parseGlbMesh(triangleGlb([{ name: 'empty' }], [{ nodes: [0] }]))).toThrow(/empty geometry/);
  });
});

describe('importedMeshToFrameScene', () => {
  it('rotates deterministically and sets double_sided unless disabled', () => {
    const m = parseObjMesh(POLY_OBJ, RAW);
    const sc = importedMeshToFrameScene(m, { yawRad: PI / 2, materialId: 3 });
    expect(validateFrameScene(sc)).toEqual([]);
    // yaw +90 about +y: (x, y, z) -> (z, y, -x)
    const p = vec(m.positions, 4), q = vec(sc.positions, 4);
    expect(q[0]).toBeCloseTo(p[2], 9);
    expect(q[1]).toBeCloseTo(p[1], 9);
    expect(q[2]).toBeCloseTo(-p[0], 9);
    expect(Array.from(sc.triFlags).every((f) => f === TRI_FLAG.double_sided)).toBe(true);
    expect(Array.from(sc.triMaterialId).every((x) => x === 3)).toBe(true);
    expect(Array.from(sc.triPartId)).toEqual(Array.from(m.partIds));
    expect(Array.from(importedMeshToFrameScene(m, { doubleSided: false }).triFlags).every((f) => f === 0)).toBe(true);
    const r = importedMeshToFrameScene(m, { rollRad: PI / 2 });
    const rq = vec(r.positions, 4); // roll +90 about +z: (x, y, z) -> (-y, x, z)
    expect(rq[0]).toBeCloseTo(-p[1], 9);
    expect(rq[1]).toBeCloseTo(p[0], 9);
  });

  it('keeps the importer free of Node / DOM imports and non-detMath transcendentals', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/meshImport.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/from 'node:|\bdocument\.|\bwindow\./);
    expect(src).not.toMatch(/Math\.(sin|cos|tan|atan2?|pow|exp|log\w*|random|hypot)\b/);
    expect(src).not.toMatch(/sakugra|hero|sage|\bnell\b|\bkettle\b|@sakugra\//i);
    expect(src).not.toContain('Sakugra');
    expect(src.length).toBeLessThan(24 * 1024);
  });
});
