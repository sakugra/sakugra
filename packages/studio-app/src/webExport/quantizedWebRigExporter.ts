/**
 * Wave B1 quantized web rig exporter: `.glb` -> one deterministic, self-contained ES module (< 25,000 bytes).
 * Payload (little-endian, base64): indices u16|u32 [3/tri], positions int16 AABB-quantized [6 B/vert],
 * normals int8 octahedral [2 B/vert], JOINTS_0 u8 [4 B/vert], WEIGHTS_0 u8 summing to 255 [4 B/vert].
 * The module exports `meta` (sha256 provenance, AABB, bones, camera, ai_generated_pixels: 0) and `decode()`.
 */
import { sha256Hex } from '@sakugra/contracts';
import { parseRiggedGlb } from '@sakugra/rig-core';
import type { BlenderCamera } from '../server/blenderBridgeApi.ts';

export const WEB_RIG_FORMAT = 'sakugra-web-rig/1';
export const WEB_RIG_MAX_BYTES = 25_000;

export interface QuantizedWebRigModule {
  code: string;
  bytes: number;
  moduleSha256: string;
  sourceSha256: string;
  payloadSha256: string;
  vertexCount: number;
  triangleCount: number;
  ai_generated_pixels: 0;
}

const DECODE_JS = `export function decode() {
  const s = atob(PAYLOAD), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  const { vertexCount: n, triangleCount: t, index32, aabbMin: m, aabbMax: M } = meta, b = u.buffer;
  let o = t * 3 * (index32 ? 4 : 2);
  const indices = Uint32Array.from(index32 ? new Uint32Array(b, 0, t * 3) : new Uint16Array(b, 0, t * 3));
  const q = new Int16Array(b, o, n * 3); o += n * 6;
  const e = new Int8Array(b, o, n * 2); o += n * 2;
  const joints = u.slice(o, o + n * 4); o += n * 4;
  const w = u.subarray(o, o + n * 4);
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), weights = new Float32Array(n * 4);
  for (let i = 0; i < n * 3; i++) { const a = i % 3; positions[i] = m[a] + ((q[i] + 32768) / 65535) * (M[a] - m[a]); }
  for (let i = 0; i < n; i++) {
    let x = e[2 * i] / 127, y = e[2 * i + 1] / 127;
    const z = 1 - Math.abs(x) - Math.abs(y), k = Math.max(-z, 0);
    x += x >= 0 ? -k : k; y += y >= 0 ? -k : k;
    const l = Math.hypot(x, y, z) || 1;
    normals[3 * i] = x / l; normals[3 * i + 1] = y / l; normals[3 * i + 2] = z / l;
  }
  for (let i = 0; i < n * 4; i++) weights[i] = w[i] / 255;
  return { positions, normals, indices, joints, weights, bones: meta.bones, camera: meta.camera };
}
export default decode;
`;

const i8 = (v: number): number => Math.max(-127, Math.min(127, Math.round(v * 127)));

export function exportQuantizedWebRigModule(
  glbBytes: Uint8Array,
  opts: { name?: string; camera?: BlenderCamera } = {},
): QuantizedWebRigModule {
  const rig = parseRiggedGlb(glbBytes);
  const { positions: P, normals: N, indices: I, joints0: J, weights0: W, vertexCount: n, triangleCount: t } = rig.mesh;
  const index32 = n > 0xffff;
  const idxBytes = t * 3 * (index32 ? 4 : 2);
  const buf = new Uint8Array(idxBytes + n * 16), dv = new DataView(buf.buffer);
  for (let i = 0; i < t * 3; i++) {
    if (index32) dv.setUint32(i * 4, I[i], true);
    else dv.setUint16(i * 2, I[i], true);
  }

  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n * 3; i++) { const a = i % 3; min[a] = Math.min(min[a], P[i]); max[a] = Math.max(max[a], P[i]); }
  let o = idxBytes;
  for (let i = 0; i < n * 3; i++, o += 2) {
    const a = i % 3, ext = max[a] - min[a];
    dv.setInt16(o, (ext > 0 ? Math.round(((P[i] - min[a]) / ext) * 65535) : 0) - 32768, true);
  }
  for (let v = 0; v < n; v++, o += 2) {
    const x = N[v * 3], y = N[v * 3 + 1], z = N[v * 3 + 2], s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
    let px = x / s, py = y / s;
    if (z < 0) [px, py] = [(1 - Math.abs(py)) * (px >= 0 ? 1 : -1), (1 - Math.abs(px)) * (py >= 0 ? 1 : -1)];
    dv.setInt8(o, i8(px)); dv.setInt8(o + 1, i8(py));
  }
  for (let i = 0; i < n * 4; i++, o++) {
    if (J[i] > 255) throw new Error(`exportQuantizedWebRigModule: joint index ${J[i]} exceeds u8 packing`);
    buf[o] = J[i];
  }
  for (let v = 0; v < n; v++, o += 4) {
    const q = [0, 1, 2, 3].map((k) => Math.round(W[v * 4 + k] * 255));
    const big = q.indexOf(Math.max(...q));
    q[big] += 255 - q.reduce((acc, x) => acc + x, 0);
    buf.set(q, o);
  }

  const skin = rig.skins[rig.mesh.skinIndex];
  const meta = {
    format: WEB_RIG_FORMAT,
    name: opts.name ?? rig.name,
    vertexCount: n,
    triangleCount: t,
    index32,
    aabbMin: min,
    aabbMax: max,
    bones: skin ? skin.joints.map((j) => rig.nodes[j]?.name ?? `joint_${j}`) : [],
    camera: opts.camera ?? null,
    sourceSha256: sha256Hex(glbBytes),
    payloadSha256: sha256Hex(buf),
    ai_generated_pixels: 0,
  };
  const code = `// ${WEB_RIG_FORMAT}: deterministic quantized rig, zero AI pixels.\nexport const meta = ${JSON.stringify(meta)};\nconst PAYLOAD = ${JSON.stringify(Buffer.from(buf).toString('base64'))};\n${DECODE_JS}`;
  const bytes = Buffer.byteLength(code, 'utf8');
  if (bytes >= WEB_RIG_MAX_BYTES) throw new Error(`exportQuantizedWebRigModule: module is ${bytes} bytes (limit < ${WEB_RIG_MAX_BYTES})`);
  return {
    code, bytes, moduleSha256: sha256Hex(new TextEncoder().encode(code)),
    sourceSha256: meta.sourceSha256, payloadSha256: meta.payloadSha256, vertexCount: n, triangleCount: t, ai_generated_pixels: 0,
  };
}
