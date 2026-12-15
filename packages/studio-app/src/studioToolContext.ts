/**
 * Neutral Studio MCP tool context & browser/worker-safe mesh buffer utilities.
 */
import type { MeshGeometryBuffers } from '@sakugra/pixel-renderer';
import type { ImportedMesh } from '@sakugra/rig-core';

export interface StudioToolContext {
  exportRoot?: string;
  sessionFile?: string;
}

/** Backwards-compatible alias while legacy portal modules are retired. */
export type PortalToolContext = StudioToolContext;

/** Loopback Studio target discovery callback (`url` + optional CSRF `token`). */
export type StudioTargetFn = () => { url: string; token: string | null } | null;

/** Decode standard or URL-safe base64 string into bytes (browser, Worker, and Node safe). */
export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Encode bytes into chunked base64 string without overflowing call-stack argument limits. */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Expand per-triangle tones on an `ImportedMesh` into per-vertex `MeshGeometryBuffers`. */
export function importedMeshToBuffers(mesh: ImportedMesh): MeshGeometryBuffers {
  const tones = new Float32Array(mesh.vertexCount).fill(1);
  for (let t = 0; t < mesh.triangleCount; t++) {
    for (let k = 0; k < 3; k++) tones[mesh.indices[t * 3 + k]] = mesh.tones[t];
  }
  return { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, partIds: mesh.partIds, tones };
}
