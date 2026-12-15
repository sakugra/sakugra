/**
 * Pure TypeScript importer and provenance gate for Sakugra Modular Head & Hair Sculpt assets
 * (quantized int16 delta payloads and multi-part GLB meshes).
 * Zero Node/DOM imports; deterministic math via `@sakugra/contracts`.
 */
import { FrameSceneBuilder, PART_CLASS, TRI_FLAG, cos, qMul, qRotate, sin, type FrameScene, type Quat, type Vec3 } from '@sakugra/contracts';

export interface ModularHeadMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly partIds: Uint8Array;
  readonly tones: Float32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
    readonly center: readonly [number, number, number];
    readonly span: number;
  };
  readonly format: 'obj' | 'glb' | 'procedural';
  readonly name: string;
}

export interface ModularHeadImportOptions {
  readonly name?: string;
  readonly targetSpanM?: number;
  readonly align?: 'origin' | 'ground' | 'none';
  readonly shading?: 'smooth' | 'flat';
  readonly recomputeNormals?: boolean;
  readonly maxTriangles?: number;
}

export const MODULAR_HEAD_PART = {
  BUST: 8,
  SOCKET: 12,
  PLINTH: 13,
  HAIR: 14,
  BEARD: 15,
} as const;

export const BLOCKED_DIFFUSION_MODELS: readonly string[] = [
  'marigold',
  'marigold-normals',
  'marigold-depth',
  'lotus',
  'lotus-normal',
  'lotus-depth',
  'zero123',
  'zero123++',
  'nano banana',
  'nano-banana',
  'nanobanana',
  'stable-diffusion',
  'stable diffusion',
  'sdxl',
  'flux',
  'wonder3d',
  'era3d',
  'syncdreamer',
  'mvdream',
  'sv3d',
] as const;

export const BLOCKED_NC_MODELS: readonly string[] = [
  'sapiens',
  'sapiens-normal',
  'sapiens-normal-0.3b',
  'sapiens-normal-1b',
  'sapiens-normal-2b',
  'sapiens-depth',
  'sapiens-seg',
  'dsine',
  'dsine-nc',
] as const;

export const ALLOWED_SPDX_LICENSES: readonly string[] = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'PSF-2.0',
  'ISC',
] as const;

const BANNED_LEGACY_COPY_PHRASES: readonly string[] = [
  'generated views',
  "generator's guesses",
  'generator guesses',
  'ai-generated views',
  'diffusion prior',
] as const;

export interface OpticalModelProvenanceEntry {
  readonly name: string;
  readonly repo_id?: string;
  readonly spdx: string;
  readonly role?: string;
  readonly architecture?: string;
}

export interface OpticalProvenanceReceipt {
  readonly schema: string;
  readonly studio: string;
  readonly capture_method: string;
  readonly subject: string;
  readonly commercial_use_allowed?: boolean;
  readonly zero_ai_attestation: {
    readonly ai_generated_pixels: number;
    readonly ai_generated_samples: number;
    readonly diffusion_weights_loaded: boolean;
    readonly cc_by_nc_models_used: readonly string[];
    readonly commercial_use_allowed?: boolean;
    readonly zero_rgb_photo_pii?: boolean;
  };
  readonly spdx_models_used: readonly OpticalModelProvenanceEntry[];
  readonly metrics?: Readonly<Record<string, unknown>>;
}

export interface QuantizedModularBust {
  readonly schema: string;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly posDeltaI16B64?: string;
  readonly idxDeltaI16B64?: string;
  readonly quantBits?: number;
  readonly posVarintB64?: string;
  readonly idxVarintB64?: string;
  readonly partRle: readonly number[];
  readonly provenance: OpticalProvenanceReceipt;
}

export interface ModularHeadPart {
  readonly name: string;
  readonly partId: number;
  readonly partClass: number;
  readonly triangleCount: number;
}

export interface ModularHeadAsset {
  readonly mesh: ModularHeadMesh;
  readonly parts: readonly ModularHeadPart[];
  readonly provenance: OpticalProvenanceReceipt;
  readonly hasHairCap: boolean;
  readonly hasBeardShell: boolean;
  readonly hasPlinth: boolean;
}

function normModelId(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, '-');
}

function assertAllowedModelId(name: string, spdx?: string): void {
  const norm = normModelId(name);
  for (const blocked of BLOCKED_DIFFUSION_MODELS) {
    const bNorm = normModelId(blocked);
    if (norm === bNorm || norm.includes(bNorm)) {
      throw new Error(`Provenance violation: blocked diffusion model '${name}' (${blocked})`);
    }
  }
  for (const nc of BLOCKED_NC_MODELS) {
    const ncNorm = normModelId(nc);
    if (norm === ncNorm || norm.includes(ncNorm)) {
      throw new Error(`License violation: blocked non-commercial model '${name}' (${nc})`);
    }
  }
  if (spdx !== undefined) {
    const clean = spdx.trim();
    if (clean.toUpperCase().includes('NC') || !ALLOWED_SPDX_LICENSES.includes(clean)) {
      throw new Error(`License violation: SPDX '${spdx}' for '${name}' is not commercially permitted`);
    }
  }
}

/** Enforce zero-diffusion, zero-CC-BY-NC, and commercial SPDX provenance on any modular head receipt. */
export function assertCleanOpticalProvenance(receipt: OpticalProvenanceReceipt): void {
  const att = receipt.zero_ai_attestation;
  if (!att || att.ai_generated_pixels !== 0) {
    throw new Error('Provenance violation: zero_ai_attestation.ai_generated_pixels must be 0');
  }
  if (att.ai_generated_samples !== 0) {
    throw new Error('Provenance violation: zero_ai_attestation.ai_generated_samples must be 0');
  }
  if (att.diffusion_weights_loaded !== false) {
    throw new Error('Provenance violation: zero_ai_attestation.diffusion_weights_loaded must be false');
  }
  if (att.cc_by_nc_models_used && att.cc_by_nc_models_used.length > 0) {
    throw new Error(`License violation: cc_by_nc_models_used is non-empty (${att.cc_by_nc_models_used.join(', ')})`);
  }
  if (receipt.commercial_use_allowed === false || att.commercial_use_allowed === false) {
    throw new Error('License violation: commercial_use_allowed is false (non-commercial research asset cannot ship)');
  }
  if (!receipt.spdx_models_used || receipt.spdx_models_used.length === 0) {
    throw new Error('Provenance violation: spdx_models_used cannot be empty');
  }
  for (const entry of receipt.spdx_models_used) {
    assertAllowedModelId(entry.name, entry.spdx);
    if (entry.repo_id) assertAllowedModelId(entry.repo_id, entry.spdx);
  }
  const textBlob = `${receipt.subject} ${receipt.capture_method} ${receipt.schema}`.toLowerCase();
  for (const phrase of BANNED_LEGACY_COPY_PHRASES) {
    if (textBlob.includes(phrase)) {
      throw new Error(`Provenance violation: banned legacy phrase '${phrase}'`);
    }
  }
}

const B64_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REV = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHA.length; i++) t[B64_ALPHA.charCodeAt(i)] = i;
  return t;
})();

/** Pure TypeScript RFC-4648 base64 decoder (zero Node `Buffer` or DOM `atob` dependency). */
export function decodeBase64Bytes(b64: string): Uint8Array {
  const vals: number[] = [];
  let pad = 0;
  for (let i = 0; i < b64.length; i++) {
    const c = b64.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9) continue;
    if (c === 61) {
      pad++;
      vals.push(0);
      continue;
    }
    if (pad > 0) throw new Error('decodeBase64Bytes: unexpected character after padding');
    if (c >= 128 || B64_REV[c] < 0) throw new Error(`decodeBase64Bytes: invalid base64 character '${b64[i]}'`);
    vals.push(B64_REV[c]);
  }
  if (vals.length % 4 !== 0) throw new Error(`decodeBase64Bytes: unpadded length ${vals.length} is not a multiple of 4`);
  if (pad > 2) throw new Error('decodeBase64Bytes: invalid padding length');
  if (vals.length === 0) return new Uint8Array(0);

  const outLen = (vals.length >> 2) * 3 - pad;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < vals.length; i += 4) {
    const v = (vals[i] << 18) | (vals[i + 1] << 12) | (vals[i + 2] << 6) | vals[i + 3];
    if (p < outLen) out[p++] = (v >> 16) & 0xff;
    if (p < outLen) out[p++] = (v >> 8) & 0xff;
    if (p < outLen) out[p++] = v & 0xff;
  }
  return out;
}

function partNameAndClass(partId: number): { name: string; partClass: number } {
  switch (partId) {
    case MODULAR_HEAD_PART.BUST:
      return { name: 'Cranium', partClass: PART_CLASS.face };
    case MODULAR_HEAD_PART.SOCKET:
      return { name: 'EyeballSockets', partClass: PART_CLASS.face };
    case MODULAR_HEAD_PART.HAIR:
      return { name: 'HairCap', partClass: PART_CLASS.hair };
    case MODULAR_HEAD_PART.BEARD:
      return { name: 'BeardShell', partClass: PART_CLASS.hair };
    case MODULAR_HEAD_PART.PLINTH:
      return { name: 'Plinth', partClass: PART_CLASS.prop };
    default:
      return { name: `Part_${partId}`, partClass: PART_CLASS.prop };
  }
}

function summarizeParts(partIds: Uint8Array): {
  parts: ModularHeadPart[];
  hasHairCap: boolean;
  hasBeardShell: boolean;
  hasPlinth: boolean;
} {
  const counts = new Map<number, number>();
  for (let i = 0; i < partIds.length; i++) {
    const p = partIds[i];
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const parts: ModularHeadPart[] = [];
  for (const [partId, triangleCount] of counts.entries()) {
    const meta = partNameAndClass(partId);
    parts.push({ name: meta.name, partId, partClass: meta.partClass, triangleCount });
  }
  parts.sort((a, b) => a.partId - b.partId);
  return {
    parts,
    hasHairCap: (counts.get(MODULAR_HEAD_PART.HAIR) ?? 0) > 0,
    hasBeardShell: (counts.get(MODULAR_HEAD_PART.BEARD) ?? 0) > 0,
    hasPlinth: (counts.get(MODULAR_HEAD_PART.PLINTH) ?? 0) > 0,
  };
}

function decodeVarintDelta(b64: string, count: number, stride: number): Int32Array {
  const bytes = decodeBase64Bytes(b64);
  const out = new Int32Array(count);
  let p = 0;
  for (let i = 0; i < count; i++) {
    let zz = 0;
    let sh = 0;
    let b = 0;
    do {
      if (p >= bytes.length) throw new Error('decodeQuantizedModularBust: truncated varint stream');
      b = bytes[p++];
      zz |= (b & 0x7f) << sh;
      sh += 7;
    } while (b & 0x80);
    const d = (zz >>> 1) ^ -(zz & 1);
    out[i] = (i >= stride ? out[i - stride] : 0) + d;
  }
  return out;
}

/** Deterministically decode a compact `int16` or `varint-zigzag` delta-quantized modular bust payload. */
export function decodeQuantizedModularBust(payload: QuantizedModularBust): ModularHeadAsset {
  assertCleanOpticalProvenance(payload.provenance);
  const nv = payload.vertexCount;
  const nt = payload.triangleCount;
  if (!Number.isInteger(nv) || nv <= 0 || !Number.isInteger(nt) || nt <= 0) {
    throw new Error(`decodeQuantizedModularBust: invalid counts (${nv} vertices, ${nt} triangles)`);
  }
  const mn = payload.bounds.min;
  const mx = payload.bounds.max;
  for (let c = 0; c < 3; c++) {
    if (!Number.isFinite(mn[c]) || !Number.isFinite(mx[c]) || mn[c] > mx[c]) {
      throw new Error(`decodeQuantizedModularBust: invalid bounds along axis ${c}`);
    }
  }

  const positions = new Float32Array(nv * 3);
  const indices = new Uint32Array(nt * 3);
  if (payload.posVarintB64 && payload.idxVarintB64) {
    const qbits = payload.quantBits ?? 12;
    const qmax = (1 << qbits) - 1;
    const qp = decodeVarintDelta(payload.posVarintB64, nv * 3, 3);
    for (let i = 0; i < nv * 3; i++) {
      const c = i % 3;
      positions[i] = mn[c] + (qp[i] * (mx[c] - mn[c])) / qmax;
    }
    const qi = decodeVarintDelta(payload.idxVarintB64, nt * 3, 1);
    for (let i = 0; i < nt * 3; i++) {
      if (qi[i] < 0 || qi[i] >= nv) {
        throw new Error(`decodeQuantizedModularBust: decoded index ${qi[i]} out of range [0, ${nv})`);
      }
      indices[i] = qi[i];
    }
  } else if (payload.posDeltaI16B64 && payload.idxDeltaI16B64) {
    const posBytes = decodeBase64Bytes(payload.posDeltaI16B64);
    if (posBytes.byteLength !== nv * 6) {
      throw new Error(`decodeQuantizedModularBust: posDeltaI16B64 length ${posBytes.byteLength} !== ${nv * 6}`);
    }
    const posDv = new DataView(posBytes.buffer, posBytes.byteOffset, posBytes.byteLength);
    const sx = (mx[0] - mn[0]) / 32767;
    const sy = (mx[1] - mn[1]) / 32767;
    const sz = (mx[2] - mn[2]) / 32767;
    let qx = 0;
    let qy = 0;
    let qz = 0;
    for (let v = 0; v < nv; v++) {
      qx += posDv.getInt16(v * 6, true);
      qy += posDv.getInt16(v * 6 + 2, true);
      qz += posDv.getInt16(v * 6 + 4, true);
      positions[v * 3] = mn[0] + qx * sx;
      positions[v * 3 + 1] = mn[1] + qy * sy;
      positions[v * 3 + 2] = mn[2] + qz * sz;
    }

    const idxBytes = decodeBase64Bytes(payload.idxDeltaI16B64);
    if (idxBytes.byteLength !== nt * 6) {
      throw new Error(`decodeQuantizedModularBust: idxDeltaI16B64 length ${idxBytes.byteLength} !== ${nt * 6}`);
    }
    const idxDv = new DataView(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength);
    let iAcc = 0;
    for (let i = 0; i < nt * 3; i++) {
      iAcc += idxDv.getInt16(i * 2, true);
      if (iAcc < 0 || iAcc >= nv) {
        throw new Error(`decodeQuantizedModularBust: decoded index ${iAcc} out of range [0, ${nv})`);
      }
      indices[i] = iAcc;
    }
  } else {
    throw new Error('decodeQuantizedModularBust: missing quantized vertex/index streams');
  }

  if (payload.partRle.length % 2 !== 0) {
    throw new Error('decodeQuantizedModularBust: partRle must contain [partId, count] pairs');
  }
  const partIds = new Uint8Array(nt);
  let tCursor = 0;
  for (let r = 0; r < payload.partRle.length; r += 2) {
    const pid = payload.partRle[r];
    const cnt = payload.partRle[r + 1];
    if (!Number.isInteger(pid) || pid < 1 || pid > 255 || !Number.isInteger(cnt) || cnt < 0) {
      throw new Error(`decodeQuantizedModularBust: invalid RLE pair (${pid}, ${cnt})`);
    }
    if (tCursor + cnt > nt) {
      throw new Error('decodeQuantizedModularBust: partRle count exceeds triangleCount');
    }
    for (let k = 0; k < cnt; k++) partIds[tCursor++] = pid;
  }
  if (tCursor !== nt) {
    throw new Error(`decodeQuantizedModularBust: partRle decoded ${tCursor} triangles, expected ${nt}`);
  }

  const mesh = buildModularHeadMesh(
    { positions, indices, partIds, format: 'procedural', name: payload.provenance.subject || 'modular_bust' },
    { align: 'none', targetSpanM: 0, shading: 'smooth', recomputeNormals: true },
  );
  const summary = summarizeParts(mesh.partIds);
  return {
    mesh,
    parts: summary.parts,
    provenance: payload.provenance,
    hasHairCap: summary.hasHairCap,
    hasBeardShell: summary.hasBeardShell,
    hasPlinth: summary.hasPlinth,
  };
}

function buildModularHeadMesh(
  raw: {
    positions: Float32Array;
    indices: Uint32Array;
    partIds: Uint8Array;
    normals?: Float32Array;
    format: 'obj' | 'glb' | 'procedural';
    name: string;
  },
  opts: ModularHeadImportOptions = {},
): ModularHeadMesh {
  const nv = Math.floor(raw.positions.length / 3);
  const nt = Math.floor(raw.indices.length / 3);
  const maxTri = opts.maxTriangles ?? 250_000;
  if (nt > maxTri) throw new Error(`Modular head mesh exceeds maxTriangles (${nt} > ${maxTri})`);

  const pos = new Float32Array(raw.positions);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) { minX = minY = minZ = 0; maxX = maxY = maxZ = 0; }
  const spanRaw = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
  const targetSpan = opts.targetSpanM ?? 0;
  const scale = targetSpan > 0 ? targetSpan / spanRaw : 1;
  const align = opts.align ?? 'none';
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  if (align !== 'none' || scale !== 1) {
    const oy = align === 'ground' ? minY : align === 'origin' ? cy : 0;
    const ox = align === 'none' ? 0 : cx;
    const oz = align === 'none' ? 0 : cz;
    for (let i = 0; i < nv; i++) {
      pos[i * 3] = (pos[i * 3] - ox) * scale;
      pos[i * 3 + 1] = (pos[i * 3 + 1] - oy) * scale;
      pos[i * 3 + 2] = (pos[i * 3 + 2] - oz) * scale;
    }
    minX = (minX - ox) * scale; maxX = (maxX - ox) * scale;
    minY = (minY - oy) * scale; maxY = (maxY - oy) * scale;
    minZ = (minZ - oz) * scale; maxZ = (maxZ - oz) * scale;
  }

  let normals: Float32Array;
  if (raw.normals && raw.normals.length === nv * 3 && !opts.recomputeNormals) {
    normals = new Float32Array(raw.normals);
  } else {
    normals = new Float32Array(nv * 3);
    for (let t = 0; t < nt; t++) {
      const a = raw.indices[t * 3] * 3;
      const b = raw.indices[t * 3 + 1] * 3;
      const c = raw.indices[t * 3 + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
      normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
      normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
    }
    for (let i = 0; i < nv; i++) {
      const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len > 1e-12) {
        normals[i * 3] = nx / len;
        normals[i * 3 + 1] = ny / len;
        normals[i * 3 + 2] = nz / len;
      } else {
        normals[i * 3] = 0; normals[i * 3 + 1] = 1; normals[i * 3 + 2] = 0;
      }
    }
  }

  const tones = new Float32Array(nt).fill(0.75);
  return {
    positions: pos,
    normals,
    indices: new Uint32Array(raw.indices),
    partIds: new Uint8Array(raw.partIds),
    tones,
    vertexCount: nv,
    triangleCount: nt,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
      span: Math.max(maxX - minX, maxY - minY, maxZ - minZ),
    },
    format: raw.format,
    name: opts.name ?? raw.name,
  };
}

function decodeModularGlbBinary(bytes: Uint8Array, opts: ModularHeadImportOptions): ModularHeadMesh {
  if (bytes.byteLength < 20) throw new Error('parseModularHeadGlb: truncated GLB header');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('parseModularHeadGlb: invalid glTF magic');
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLen > bytes.byteLength) {
    throw new Error('parseModularHeadGlb: missing JSON chunk');
  }
  interface GltfDoc {
    buffers?: { byteLength: number }[];
    bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
    accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }[];
    meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
    materials?: { name?: string }[];
  }
  const doc = JSON.parse(new TextDecoder('utf-8').decode(bytes.subarray(20, 20 + jsonLen))) as GltfDoc;
  let binOffset = 20 + jsonLen;
  let binChunk: Uint8Array = new Uint8Array(0);
  if (binOffset + 8 <= bytes.byteLength) {
    const binLen = dv.getUint32(binOffset, true);
    if (dv.getUint32(binOffset + 4, true) === 0x004e4942) {
      binChunk = bytes.subarray(binOffset + 8, binOffset + 8 + binLen);
    }
  }
  const bdv = new DataView(binChunk.buffer, binChunk.byteOffset, binChunk.byteLength);
  const views = doc.bufferViews ?? [];
  const accs = doc.accessors ?? [];

  const readVec3 = (accIdx: number): Float32Array => {
    const a = accs[accIdx];
    const bv = views[a.bufferView ?? 0];
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const stride = bv.byteStride ?? 12;
    const out = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) {
      const o = base + i * stride;
      out[i * 3] = bdv.getFloat32(o, true);
      out[i * 3 + 1] = bdv.getFloat32(o + 4, true);
      out[i * 3 + 2] = bdv.getFloat32(o + 8, true);
    }
    return out;
  };
  const readIdx = (accIdx: number): Uint32Array => {
    const a = accs[accIdx];
    const bv = views[a.bufferView ?? 0];
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = new Uint32Array(a.count);
    for (let i = 0; i < a.count; i++) {
      if (a.componentType === 5121) out[i] = bdv.getUint8(base + i);
      else if (a.componentType === 5123) out[i] = bdv.getUint16(base + i * 2, true);
      else out[i] = bdv.getUint32(base + i * 4, true);
    }
    return out;
  };

  const posParts: Float32Array[] = [];
  const idxParts: Uint32Array[] = [];
  const pidParts: number[] = [];
  let vBase = 0;
  let totalVerts = 0;
  let totalIdx = 0;
  for (const mesh of doc.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
      const p = readVec3(prim.attributes.POSITION);
      const nv = p.length / 3;
      const idx = prim.indices !== undefined ? readIdx(prim.indices) : Uint32Array.from({ length: nv }, (_, k) => k);
      const shifted = new Uint32Array(idx.length);
      for (let i = 0; i < idx.length; i++) shifted[i] = idx[i] + vBase;
      const rawPart = ((prim.material ?? 0) % 255) + 1;
      const nt = Math.floor(idx.length / 3);
      for (let t = 0; t < nt; t++) pidParts.push(rawPart);
      posParts.push(p);
      idxParts.push(shifted);
      vBase += nv;
      totalVerts += nv;
      totalIdx += idx.length;
    }
  }
  const positions = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIdx);
  let vp = 0;
  for (const p of posParts) { positions.set(p, vp); vp += p.length; }
  let ip = 0;
  for (const ix of idxParts) { indices.set(ix, ip); ip += ix.length; }
  return buildModularHeadMesh(
    { positions, indices, partIds: Uint8Array.from(pidParts), format: 'glb', name: doc.meshes?.[0]?.name ?? 'modular_head' },
    { align: 'none', targetSpanM: 0, shading: 'smooth', recomputeNormals: true, ...opts },
  );
}

function mapGlbMaterialNamesToParts(bytes: Uint8Array): Map<number, number> {
  const remap = new Map<number, number>();
  if (bytes.byteLength < 20) return remap;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return remap;
  const len = dv.getUint32(12, true);
  const type = dv.getUint32(16, true);
  if (type !== 0x4e4f534a || 20 + len > bytes.byteLength) return remap;
  const doc = JSON.parse(new TextDecoder('utf-8').decode(bytes.subarray(20, 20 + len))) as {
    materials?: { name?: string }[];
  };
  const mats = doc.materials ?? [];
  for (let mi = 0; mi < mats.length; mi++) {
    const rawPart = (mi % 255) + 1;
    const nm = (mats[mi]?.name ?? '').toLowerCase();
    if (nm.includes('cranium') || nm.includes('bust') || nm.includes('face')) remap.set(rawPart, MODULAR_HEAD_PART.BUST);
    else if (nm.includes('eyeball') || nm.includes('socket')) remap.set(rawPart, MODULAR_HEAD_PART.SOCKET);
    else if (nm.includes('hair')) remap.set(rawPart, MODULAR_HEAD_PART.HAIR);
    else if (nm.includes('beard')) remap.set(rawPart, MODULAR_HEAD_PART.BEARD);
    else if (nm.includes('plinth')) remap.set(rawPart, MODULAR_HEAD_PART.PLINTH);
  }
  return remap;
}

/** Parse a multi-part Sakugra modular head `.glb` and validate its optical provenance receipt. */
export function parseModularHeadGlb(
  bytes: Uint8Array,
  receipt: OpticalProvenanceReceipt,
  opts: ModularHeadImportOptions = {},
): ModularHeadAsset {
  assertCleanOpticalProvenance(receipt);
  const imported = decodeModularGlbBinary(bytes, opts);
  const matToModularPart = mapGlbMaterialNamesToParts(bytes);
  let mesh = imported;
  if (matToModularPart.size > 0) {
    const remapped = Uint8Array.from(imported.partIds, (p) => matToModularPart.get(p) ?? p);
    mesh = { ...imported, partIds: remapped };
  }
  const summary = summarizeParts(mesh.partIds);
  return {
    mesh,
    parts: summary.parts,
    provenance: receipt,
    hasHairCap: summary.hasHairCap,
    hasBeardShell: summary.hasBeardShell,
    hasPlinth: summary.hasPlinth,
  };
}

function putUnit(out: Float64Array, x: number, y: number, z: number): void {
  const l = Math.sqrt(x * x + y * y + z * z);
  const ok = l > 1e-30 && l < Infinity;
  out[0] = ok ? x / l : 0;
  out[1] = ok ? y / l : 1;
  out[2] = ok ? z / l : 0;
}

export interface ModularHeadFrameSceneOptions {
  readonly yawRad?: number;
  readonly pitchRad?: number;
  readonly rollRad?: number;
  readonly scale?: number;
  readonly offset?: Vec3;
  readonly showHairCap?: boolean;
  readonly showBeardShell?: boolean;
  readonly showPlinth?: boolean;
  readonly materialId?: number;
  readonly doubleSided?: boolean;
}

/** Convert a `ModularHeadAsset` into a deterministic `FrameScene` with part-toggle support. */
export function modularHeadToFrameScene(
  asset: ModularHeadAsset,
  opts: ModularHeadFrameSceneOptions = {},
): FrameScene {
  const half = (ax: 0 | 1 | 2, a: number): Quat => {
    const q: Quat = [0, 0, 0, cos(a / 2)];
    q[ax] = sin(a / 2);
    return q;
  };
  const q = qMul(half(1, opts.yawRad ?? 0), qMul(half(0, opts.pitchRad ?? 0), half(2, opts.rollRad ?? 0)));
  const s = opts.scale ?? 1;
  const off = opts.offset ?? [0, 0, 0];
  const showHair = opts.showHairCap ?? true;
  const showBeard = opts.showBeardShell ?? true;
  const showPlinth = opts.showPlinth ?? true;
  const baseFlag = opts.doubleSided === false ? 0 : TRI_FLAG.double_sided;

  const { mesh } = asset;
  const b = new FrameSceneBuilder(0, 0);
  const nBuf = new Float64Array(3);
  for (let v = 0; v < mesh.vertexCount; v++) {
    const px = mesh.positions[v * 3];
    const py = mesh.positions[v * 3 + 1];
    const pz = mesh.positions[v * 3 + 2];
    const nx = mesh.normals[v * 3];
    const ny = mesh.normals[v * 3 + 1];
    const nz = mesh.normals[v * 3 + 2];
    const p = qRotate(q, [px, py, pz]);
    const r = qRotate(q, [nx, ny, nz]);
    putUnit(nBuf, r[0], r[1], r[2]);
    b.vertex([p[0] * s + off[0], p[1] * s + off[1], p[2] * s + off[2]], nBuf);
  }

  const I = mesh.indices;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const pid = mesh.partIds[t];
    if (!showHair && pid === MODULAR_HEAD_PART.HAIR) continue;
    if (!showBeard && pid === MODULAR_HEAD_PART.BEARD) continue;
    if (!showPlinth && pid === MODULAR_HEAD_PART.PLINTH) continue;

    const isShell = pid === MODULAR_HEAD_PART.HAIR || pid === MODULAR_HEAD_PART.BEARD;
    const partClass = isShell
      ? PART_CLASS.hair
      : pid === MODULAR_HEAD_PART.BUST || pid === MODULAR_HEAD_PART.SOCKET
        ? PART_CLASS.face
        : PART_CLASS.prop;
    const layerPriority = isShell ? 5 : pid === MODULAR_HEAD_PART.PLINTH ? 3 : 4;
    const flags = isShell ? baseFlag | TRI_FLAG.shell : baseFlag;

    b.triangle(I[t * 3], I[t * 3 + 1], I[t * 3 + 2], {
      partId: pid,
      occlusionGroup: 0,
      materialId: opts.materialId ?? 0,
      layerPriority,
      partClass,
      flags,
    });
  }
  return b.finish();
}
