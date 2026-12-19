/**
 * Zero-dep `.glb` binary exporter and embedded PNG Base Tone texture decoder (`meshExtras.ts`).
 * Pure TypeScript + `@sakugra/contracts`, browser-clean (zero `node:*`), strict LF.
 */
import { FrameSceneBuilder, PART_CLASS, TRI_FLAG, cos, decodePng, qMul, qRotate, sin, type FrameScene, type GlbAutoRigMap, type GlbJointNode, type Quat, type Vec3 } from '@sakugra/contracts';
import type { ImportedBaseToneTexture, ImportedMesh } from './meshImport.ts';

interface MinimalGltfTexDoc {
  materials?: { pbrMetallicRoughness?: { baseColorTexture?: { index: number } } }[];
  textures?: { source?: number }[];
  images?: { bufferView?: number; mimeType?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
}

/** Decode an embedded glTF 2.0 PNG `baseColorTexture` from a GLB BIN chunk when present. */
export function decodeGlbMaterialTexture(
  doc: MinimalGltfTexDoc,
  bin: Uint8Array | null,
  matIdx?: number,
): ImportedBaseToneTexture | null {
  if (matIdx === undefined || !bin) return null;
  const texIdx = doc.materials?.[matIdx]?.pbrMetallicRoughness?.baseColorTexture?.index;
  const imgIdx = texIdx !== undefined ? doc.textures?.[texIdx]?.source : undefined;
  const img = imgIdx !== undefined ? doc.images?.[imgIdx] : undefined;
  if (!img || img.bufferView === undefined) return null;
  if (img.mimeType && img.mimeType !== 'image/png') return null;
  const v = doc.bufferViews?.[img.bufferView];
  if (!v || v.buffer !== 0) return null;
  const off = v.byteOffset ?? 0;
  if (off + v.byteLength > bin.byteLength) return null;
  const slice = bin.subarray(off, off + v.byteLength);
  if (slice.byteLength < 8 || slice[0] !== 0x89 || slice[1] !== 0x50 || slice[2] !== 0x4e || slice[3] !== 0x47) return null;
  try {
    return decodePng(slice);
  } catch {
    return null;
  }
}

/** Deterministic binary glTF 2.0 (`.glb`) exporter for any `ImportedMesh` (incl. `sdfForge` props & scene meshes). */
export function exportImportedMeshToGlb(mesh: ImportedMesh): Uint8Array {
  const pad4 = (n: number): number => (n + 3) & ~3;
  const posBytes = new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength);
  const nrmBytes = new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength);
  const idxBytes = new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength);
  const uvBytes = mesh.uvs && mesh.uvs.length === mesh.vertexCount * 2
    ? new Uint8Array(mesh.uvs.buffer, mesh.uvs.byteOffset, mesh.uvs.byteLength)
    : null;
  const colBytes = mesh.vertexColors && mesh.vertexColors.length === mesh.vertexCount * 3 ? mesh.vertexColors : null;

  const chunks: Uint8Array[] = [posBytes, nrmBytes, idxBytes];
  if (uvBytes) chunks.push(uvBytes);
  if (colBytes) chunks.push(colBytes);
  const offsets: number[] = [];
  let binLen = 0;
  for (const c of chunks) {
    offsets.push(binLen);
    binLen += pad4(c.byteLength);
  }
  const bin = new Uint8Array(binLen);
  chunks.forEach((c, i) => bin.set(c, offsets[i]));

  const bufferViews = [
    { buffer: 0, byteOffset: offsets[0], byteLength: posBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offsets[1], byteLength: nrmBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offsets[2], byteLength: idxBytes.byteLength, target: 34963 },
  ];
  const accessors: Record<string, unknown>[] = [
    { bufferView: 0, componentType: 5126, count: mesh.vertexCount, type: 'VEC3', min: [...mesh.bounds.min], max: [...mesh.bounds.max] },
    { bufferView: 1, componentType: 5126, count: mesh.vertexCount, type: 'VEC3' },
    { bufferView: 2, componentType: 5125, count: mesh.indices.length, type: 'SCALAR' },
  ];
  const attributes: Record<string, number> = { POSITION: 0, NORMAL: 1 };
  let ci = 3;
  if (uvBytes) {
    bufferViews.push({ buffer: 0, byteOffset: offsets[ci], byteLength: uvBytes.byteLength, target: 34962 });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5126, count: mesh.vertexCount, type: 'VEC2' });
    attributes.TEXCOORD_0 = accessors.length - 1;
    ci++;
  }
  if (colBytes) {
    bufferViews.push({ buffer: 0, byteOffset: offsets[ci], byteLength: colBytes.byteLength, target: 34962 });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5121, normalized: true, count: mesh.vertexCount, type: 'VEC3' });
    attributes.COLOR_0 = accessors.length - 1;
  }

  const gltf = {
    asset: { version: '2.0', generator: 'Sakugra Atelier Deterministic Exporter (0 AI pixels)' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: mesh.name, mesh: 0 }],
    meshes: [{ name: mesh.name, primitives: [{ attributes, indices: 2, mode: 4 }] }],
    buffers: [{ byteLength: binLen }],
    bufferViews,
    accessors,
  };
  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLen = pad4(jsonRaw.byteLength);
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonLen; i++) out[20 + i] = 0x20;
  const binHdr = 20 + jsonLen;
  dv.setUint32(binHdr, binLen, true);
  dv.setUint32(binHdr + 4, 0x004e4942, true);
  out.set(bin, binHdr + 8);
  return out;
}

/** Expand per-vertex UVs and RGB vertex colors onto unshared flat triangle corners. */
export function expandFlatMeshExtras(
  indices: Uint32Array,
  rawUvs?: Float32Array | null,
  rawCols?: Uint8Array | null,
): { uvs?: Float32Array; vertexColors?: Uint8Array } {
  const nc = indices.length;
  let uvs: Float32Array | undefined;
  let vertexColors: Uint8Array | undefined;
  if (rawUvs) {
    uvs = new Float32Array(nc * 2);
    for (let c = 0; c < nc; c++) { uvs[c * 2] = rawUvs[indices[c] * 2]; uvs[c * 2 + 1] = rawUvs[indices[c] * 2 + 1]; }
  }
  if (rawCols) {
    vertexColors = new Uint8Array(nc * 3);
    for (let c = 0; c < nc; c++) {
      vertexColors[c * 3] = rawCols[indices[c] * 3];
      vertexColors[c * 3 + 1] = rawCols[indices[c] * 3 + 1];
      vertexColors[c * 3 + 2] = rawCols[indices[c] * 3 + 2];
    }
  }
  return { uvs, vertexColors };
}

/** Append per-vertex UV and sRGB Base Tone color from glTF attributes & material baseColorFactor. */
export function pushGlbVertexUvAndColor(
  uvOut: number[],
  vcOut: number[],
  nv: number,
  uv: { data: ArrayLike<number> } | null,
  col: { data: ArrayLike<number>; comps: number } | null,
  bc: readonly number[],
): void {
  for (let v = 0; v < nv; v++) {
    uvOut.push(uv ? uv.data[v * 2] : 0, uv ? uv.data[v * 2 + 1] : 0);
    const cr = Math.max(0, Math.min(1, bc[0] * (col ? col.data[v * col.comps] : 1)));
    const cg = Math.max(0, Math.min(1, bc[1] * (col ? col.data[v * col.comps + 1] : 1)));
    const cb = Math.max(0, Math.min(1, bc[2] * (col ? col.data[v * col.comps + 2] : 1)));
    vcOut.push(Math.round(Math.sqrt(cr) * 255), Math.round(Math.sqrt(cg) * 255), Math.round(Math.sqrt(cb) * 255));
  }
}

const at3 = (a: ArrayLike<number>, v: number): Vec3 => [a[v * 3], a[v * 3 + 1], a[v * 3 + 2]];
const fx = (v: Vec3): string => v.map((x) => x.toFixed(5).replace(/^-(0\.0+)$/, '$1')).join(' ');

/** Rotate (roll about z, then pitch about x, then yaw about y), scale, offset; one tri per mesh triangle. */
export function importedMeshToFrameScene(
  mesh: ImportedMesh,
  opts: { yawRad?: number; pitchRad?: number; rollRad?: number; scale?: number; offset?: Vec3; materialId?: number; doubleSided?: boolean } = {},
): FrameScene {
  const half = (ax: 0 | 1 | 2, a: number): Quat => {
    const q: Quat = [0, 0, 0, cos(a / 2)];
    q[ax] = sin(a / 2);
    return q;
  };
  const q = qMul(half(1, opts.yawRad ?? 0), qMul(half(0, opts.pitchRad ?? 0), half(2, opts.rollRad ?? 0)));
  const s = opts.scale ?? 1, off = opts.offset ?? [0, 0, 0], b = new FrameSceneBuilder(0, 0), n = new Float64Array(3);
  for (let v = 0; v < mesh.vertexCount; v++) {
    const p = qRotate(q, at3(mesh.positions, v)), r = qRotate(q, at3(mesh.normals, v));
    const l = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]), ok = l > 1e-30 && l < Infinity;
    n[0] = ok ? r[0] / l : 0; n[1] = ok ? r[1] / l : 1; n[2] = ok ? r[2] / l : 0;
    b.vertex([p[0] * s + off[0], p[1] * s + off[1], p[2] * s + off[2]], n);
  }
  const flags = opts.doubleSided === false ? 0 : TRI_FLAG.double_sided, I = mesh.indices;
  for (let t = 0; t < mesh.triangleCount; t++) {
    b.triangle(I[t * 3], I[t * 3 + 1], I[t * 3 + 2], { partId: mesh.partIds[t], occlusionGroup: 0, materialId: opts.materialId ?? 0, layerPriority: 4, partClass: PART_CLASS.prop, flags });
  }
  return b.finish();
}

/** Deterministic `.obj`: `v` / `vt` / `vn` at 5 decimals, `g part_<id>` on part changes. */
export function exportImportedMeshToObj(mesh: ImportedMesh): string {
  const out: string[] = [`# ${mesh.name}: ${mesh.vertexCount} vertices, ${mesh.triangleCount} triangles (deterministic mesh export)`, `o ${mesh.name}`];
  for (let v = 0; v < mesh.vertexCount; v++) out.push(`v ${fx(at3(mesh.positions, v))}`);
  const hasUv = Boolean(mesh.uvs && mesh.uvs.length === mesh.vertexCount * 2);
  if (hasUv) for (let v = 0; v < mesh.vertexCount; v++) out.push(`vt ${mesh.uvs![v * 2].toFixed(5)} ${mesh.uvs![v * 2 + 1].toFixed(5)}`);
  for (let v = 0; v < mesh.vertexCount; v++) out.push(`vn ${fx(at3(mesh.normals, v))}`);
  let part = -1;
  for (let t = 0; t < mesh.triangleCount; t++) {
    if (mesh.partIds[t] !== part) out.push(`g part_${(part = mesh.partIds[t])}`);
    const a = mesh.indices[t * 3] + 1, b = mesh.indices[t * 3 + 1] + 1, c = mesh.indices[t * 3 + 2] + 1;
    out.push(hasUv ? `f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}` : `f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return out.join('\n') + '\n';
}

/** Match standard humanoid / `mixamorig:`-prefixed / Blender joint names with clean index fallbacks. */
export function autoDetectHumanoidRigMap(nodes: GlbJointNode[]): GlbAutoRigMap {
  if (!nodes.length) return { rightHand: -1, leftHand: -1, head: -1, neck: -1, spine: -1, leftFoot: -1, rightFoot: -1 };
  const keyed = nodes.map((n) => ({
    i: n.index, raw: n.name.toLowerCase(),
    norm: n.name.toLowerCase().replace(/^(mixamorig[:_]?|bip01[_ ]?|armature\||def[-_]|org[-_])/, '').replace(/[^a-z0-9]/g, ''),
  }));
  const find = (ex: string[], fz: RegExp[], no?: RegExp) => {
    for (const e of ex) { const h = keyed.find((k) => k.norm === e); if (h) return h.i; }
    for (const r of fz) { const h = keyed.find((k) => r.test(k.raw) && (!no || !no.test(k.raw))); if (h) return h.i; }
    return -1;
  };
  const fb = (i: number, alt: number) => (i >= 0 ? i : Math.min(nodes.length - 1, Math.max(0, alt)));
  const spine = fb(find(['spine2', 'upperchest', 'chest', 'spine1', 'spine', 'torso', 'hips'], [/\bspine2|upper[_ ]?chest|chest|spine|torso|hips\b/]), 0);
  const neck = fb(find(['neck'], [/\bneck\b/]), spine);
  return {
    rightHand: fb(find(['righthand', 'handr', 'rhand', 'wristr'], [/\b(right|r)[_.\- ]?(hand|wrist)|(hand|wrist)[_.\- ]?(r|right)\b/]), spine),
    leftHand: fb(find(['lefthand', 'handl', 'lhand', 'wristl'], [/\b(left|l)[_.\- ]?(hand|wrist)|(hand|wrist)[_.\- ]?(l|left)\b/]), spine),
    head: fb(find(['head', 'headtop'], [/\bhead\b/], /headband|headlight/), neck), neck, spine,
    leftFoot: fb(find(['leftfoot', 'footl', 'lfoot', 'anklel'], [/\b(left|l)[_.\- ]?(foot|ankle)|(foot|ankle)[_.\- ]?(l|left)\b/]), 0),
    rightFoot: fb(find(['rightfoot', 'footr', 'rfoot', 'ankler'], [/\b(right|r)[_.\- ]?(foot|ankle)|(foot|ankle)[_.\- ]?(r|right)\b/]), 0),
  };
}
