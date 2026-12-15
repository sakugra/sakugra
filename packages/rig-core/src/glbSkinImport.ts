/**
 * Zero-dep binary glTF 2.0 (.glb) skinned & animated importer, humanoid auto-rig mapper,
 * and linear-blend skinning (LBS) pose evaluator. Pure TypeScript + detMath, UTF-8 LF.
 */
import {
  qNormalize, qSlerp,
  type GlbAnimChannelSpec, type GlbAnimationClip, type GlbAutoRigMap, type GlbInterpMode,
  type GlbJointNode, type GlbTargetPath, type Quat, type Vec3,
} from '@sakugra/contracts';
import type { ImportedMesh } from './meshImport.ts';

export { buildSyntheticSkinnedGlbWarrior } from './glbWarriorFixture.ts';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMP_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMP_B: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

interface RawDoc {
  scene?: number; scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[]; children?: number[]; mesh?: number; skin?: number }[];
  buffers?: { uri?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string; sparse?: unknown }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  skins?: { name?: string; joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
  animations?: { name?: string; samplers: { input: number; output: number; interpolation?: string }[]; channels: { sampler: number; target: { node?: number; path: string } }[] }[];
}

export interface RiggedGlbMeshData {
  readonly name: string; readonly positions: Float32Array; readonly normals: Float32Array;
  readonly indices: Uint32Array; readonly partIds: Uint8Array; readonly tones: Float32Array;
  readonly joints0: Uint16Array; readonly weights0: Float32Array;
  readonly vertexCount: number; readonly triangleCount: number; readonly meshNodeIndex: number; readonly skinIndex: number;
}
export interface GlbSkinSpec { readonly name: string; readonly joints: number[]; readonly inverseBindMatrices: Float32Array; readonly skeletonNode: number; }
export interface ParsedRiggedGlb {
  readonly name: string; readonly nodes: GlbJointNode[]; readonly rootNodes: number[];
  readonly skins: GlbSkinSpec[]; readonly clips: GlbAnimationClip[]; readonly mesh: RiggedGlbMeshData; readonly autoRig: GlbAutoRigMap;
}
export interface EvaluatedGlbJoint { readonly nodeIndex: number; readonly name: string; readonly pos: Vec3; readonly mat4: Float32Array; }
export interface EvaluatedSkinnedGlbPose {
  readonly clipName: string; readonly timeSec: number; readonly mesh: ImportedMesh;
  readonly nodeWorld: EvaluatedGlbJoint[]; readonly jointWorld: EvaluatedGlbJoint[];
}

function mulM4(a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number, o: Float32Array, oo: number): void {
  for (let c = 0; c < 4; c++) {
    const bc = bo + c * 4, b0 = b[bc], b1 = b[bc + 1], b2 = b[bc + 2], b3 = b[bc + 3];
    for (let r = 0; r < 4; r++) o[oo + c * 4 + r] = a[ao + r] * b0 + a[ao + 4 + r] * b1 + a[ao + 8 + r] * b2 + a[ao + 12 + r] * b3;
  }
}

function trsM4(t: Vec3, q: Quat, s: Vec3, m: Float32Array, o: number): void {
  const [x, y, z, w] = q, xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, xw = x * w, yw = y * w, zw = z * w;
  m[o] = (1 - 2 * (yy + zz)) * s[0]; m[o + 1] = 2 * (xy + zw) * s[0]; m[o + 2] = 2 * (xz - yw) * s[0]; m[o + 3] = 0;
  m[o + 4] = 2 * (xy - zw) * s[1]; m[o + 5] = (1 - 2 * (xx + zz)) * s[1]; m[o + 6] = 2 * (yz + xw) * s[1]; m[o + 7] = 0;
  m[o + 8] = 2 * (xz + yw) * s[2]; m[o + 9] = 2 * (yz - xw) * s[2]; m[o + 10] = (1 - 2 * (xx + yy)) * s[2]; m[o + 11] = 0;
  m[o + 12] = t[0]; m[o + 13] = t[1]; m[o + 14] = t[2]; m[o + 15] = 1;
}

function decompM4(m: readonly number[]): { t: Vec3; r: Quat; s: Vec3 } {
  let c0x = m[0], c0y = m[1], c0z = m[2], sx = Math.sqrt(c0x * c0x + c0y * c0y + c0z * c0z);
  const c1x = m[4], c1y = m[5], c1z = m[6], c2x = m[8], c2y = m[9], c2z = m[10];
  const sy = Math.sqrt(c1x * c1x + c1y * c1y + c1z * c1z), sz = Math.sqrt(c2x * c2x + c2y * c2y + c2z * c2z);
  if (c0x * (c1y * c2z - c1z * c2y) - c0y * (c1x * c2z - c1z * c2x) + c0z * (c1x * c2y - c1y * c2x) < 0) { sx = -sx; c0x = -c0x; c0y = -c0y; c0z = -c0z; }
  const m00 = sx ? c0x / sx : 1, m10 = sx ? c0y / sx : 0, m20 = sx ? c0z / sx : 0;
  const m01 = sy ? c1x / sy : 0, m11 = sy ? c1y / sy : 1, m21 = sy ? c1z / sy : 0;
  const m02 = sz ? c2x / sz : 0, m12 = sz ? c2y / sz : 0, m22 = sz ? c2z / sz : 1, tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) { const s = 2 * Math.sqrt(tr + 1); q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
  return { t: [m[12], m[13], m[14]], r: qNormalize(q), s: [sx, sy, sz] };
}

function smoothNrm(pos: Float32Array, idx: Uint32Array): Float32Array {
  const nv = pos.length / 3, out = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    out[a] += nx; out[a + 1] += ny; out[a + 2] += nz; out[b] += nx; out[b + 1] += ny; out[b + 2] += nz; out[c] += nx; out[c + 1] += ny; out[c + 2] += nz;
  }
  for (let v = 0; v < nv; v++) {
    const o = v * 3, l = Math.sqrt(out[o] * out[o] + out[o + 1] * out[o + 1] + out[o + 2] * out[o + 2]);
    if (l > 1e-20) { out[o] /= l; out[o + 1] /= l; out[o + 2] /= l; } else { out[o] = 0; out[o + 1] = 1; out[o + 2] = 0; }
  }
  return out;
}

/** Parse a binary glTF 2.0 container with skinning, node hierarchy, and animation clips. */
export function parseRiggedGlb(bytes: Uint8Array): ParsedRiggedGlb {
  const fail = (m: string): Error => new Error(`parseRiggedGlb: ${m}`);
  if (bytes.byteLength < 20) throw fail('too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) throw fail('bad header');
  const total = dv.getUint32(8, true);
  if (total > bytes.byteLength || total < 20) throw fail('bad length');

  let doc: RawDoc | null = null, bin: Uint8Array | null = null;
  for (let o = 12; o + 8 <= total;) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    if (o + 8 + len > total) throw fail('chunk overflow');
    const body = bytes.subarray(o + 8, o + 8 + len);
    if (o === 12) { if (type !== CHUNK_JSON) throw fail('chunk 0 not JSON'); doc = JSON.parse(new TextDecoder('utf-8').decode(body)) as RawDoc; }
    else if (type === CHUNK_BIN && !bin) bin = body;
    o += 8 + len + ((4 - (len % 4)) % 4);
  }
  if (!doc) throw fail('no JSON');

  const accs = doc.accessors ?? [], views = doc.bufferViews ?? [], rNodes = doc.nodes ?? [], rMeshes = doc.meshes ?? [];
  const readAcc = (ai: number, wT: readonly string[], wC: readonly number[]) => {
    const a = accs[ai];
    if (!a || a.sparse || !wT.includes(a.type) || !wC.includes(a.componentType)) throw fail(`bad acc ${ai}`);
    const comps = COMP_N[a.type], sz = COMP_B[a.componentType], data = new Float32Array(a.count * comps);
    if (a.bufferView === undefined) return { data, comps, count: a.count };
    const v = views[a.bufferView];
    if (!v || v.buffer !== 0 || doc!.buffers?.[0]?.uri !== undefined || !bin) throw fail(`bad view ${a.bufferView}`);
    const st = v.byteStride ?? comps * sz, base = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), need = a.count ? (a.count - 1) * st + comps * sz : 0;
    if ((a.byteOffset ?? 0) + need > v.byteLength || base + need > bin.byteLength) throw fail(`overflow ${ai}`);
    const bv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), ct = a.componentType;
    const k = a.normalized ? (ct === 5121 ? 1 / 255 : ct === 5123 ? 1 / 65535 : ct === 5120 ? 1 / 127 : ct === 5122 ? 1 / 32767 : 1) : 1;
    for (let i = 0; i < a.count; i++) for (let c = 0; c < comps; c++) {
      const at = base + i * st + c * sz;
      data[i * comps + c] = (ct === 5126 ? bv.getFloat32(at, true) : ct === 5125 ? bv.getUint32(at, true) : ct === 5123 ? bv.getUint16(at, true)
        : ct === 5121 ? bv.getUint8(at) : ct === 5122 ? bv.getInt16(at, true) : bv.getInt8(at)) * k;
    }
    return { data, comps, count: a.count };
  };

  const par = new Int32Array(rNodes.length).fill(-1);
  for (let i = 0; i < rNodes.length; i++) for (const c of rNodes[i].children ?? []) {
    if (c < 0 || c >= rNodes.length || par[c] !== -1) throw fail('invalid tree');
    par[c] = i;
  }
  const nodes: GlbJointNode[] = rNodes.map((n, index) => {
    const d = n.matrix ? decompM4(n.matrix) : null;
    return {
      index, name: n.name ?? `node_${index}`, parentIndex: par[index],
      translation: d ? d.t : ((n.translation ?? [0, 0, 0]) as Vec3),
      rotation: d ? d.r : qNormalize((n.rotation ?? [0, 0, 0, 1]) as Quat),
      scale: d ? d.s : ((n.scale ?? [1, 1, 1]) as Vec3), children: [...(n.children ?? [])],
    };
  });
  const sc = doc.scenes?.length ? doc.scenes[doc.scene ?? 0] : undefined;
  const rootNodes = sc?.nodes ? [...sc.nodes] : nodes.filter((n) => n.parentIndex < 0).map((n) => n.index);

  const skins: GlbSkinSpec[] = (doc.skins ?? []).map((sk, si) => {
    const nj = sk.joints.length;
    let ibm: Float32Array;
    if (sk.inverseBindMatrices !== undefined) ibm = readAcc(sk.inverseBindMatrices, ['MAT4'], [5126]).data;
    else { ibm = new Float32Array(nj * 16); for (let j = 0; j < nj; j++) ibm[j * 16] = ibm[j * 16 + 5] = ibm[j * 16 + 10] = ibm[j * 16 + 15] = 1; }
    return { name: sk.name ?? `skin_${si}`, joints: [...sk.joints], inverseBindMatrices: ibm, skeletonNode: sk.skeleton ?? sk.joints[0] ?? 0 };
  });

  let mNode = rNodes.findIndex((n) => n.mesh !== undefined && n.skin !== undefined);
  if (mNode < 0) mNode = rNodes.findIndex((n) => n.mesh !== undefined);
  const mIdx = mNode >= 0 ? rNodes[mNode].mesh! : rMeshes.length ? 0 : -1;
  if (mIdx < 0 || !rMeshes[mIdx]) throw fail('no mesh');
  const sIdx = mNode >= 0 && rNodes[mNode].skin !== undefined ? rNodes[mNode].skin! : skins.length ? 0 : -1;
  const rm = rMeshes[mIdx];

  const pL: number[] = [], nL: number[] = [], iL: number[] = [], partL: number[] = [], toneL: number[] = [], jL: number[] = [], wL: number[] = [];
  let missN = false;
  for (const prim of rm.primitives) {
    if (prim.mode !== undefined && prim.mode !== 4) continue;
    const at = prim.attributes; if (at.POSITION === undefined) throw fail('no POSITION');
    const pos = readAcc(at.POSITION, ['VEC3'], [5126]), nv = pos.count, base = pL.length / 3;
    const nrm = at.NORMAL !== undefined ? readAcc(at.NORMAL, ['VEC3'], [5126]) : null;
    const col = at.COLOR_0 !== undefined ? readAcc(at.COLOR_0, ['VEC3', 'VEC4'], [5126, 5121, 5123]) : null;
    const jnt = at.JOINTS_0 !== undefined ? readAcc(at.JOINTS_0, ['VEC4'], [5121, 5123]) : null;
    const wgt = at.WEIGHTS_0 !== undefined ? readAcc(at.WEIGHTS_0, ['VEC4'], [5126, 5121, 5123]) : null;
    if (!nrm) missN = true;
    for (let v = 0; v < nv; v++) {
      pL.push(pos.data[v * 3], pos.data[v * 3 + 1], pos.data[v * 3 + 2]);
      if (nrm) nL.push(nrm.data[v * 3], nrm.data[v * 3 + 1], nrm.data[v * 3 + 2]); else nL.push(0, 1, 0);
      if (jnt && wgt) {
        jL.push(jnt.data[v * 4] | 0, jnt.data[v * 4 + 1] | 0, jnt.data[v * 4 + 2] | 0, jnt.data[v * 4 + 3] | 0);
        let w0 = wgt.data[v * 4], w1 = wgt.data[v * 4 + 1], w2 = wgt.data[v * 4 + 2], w3 = wgt.data[v * 4 + 3], s = w0 + w1 + w2 + w3;
        if (s > 1e-8) { w0 /= s; w1 /= s; w2 /= s; w3 /= s; } else { w0 = 1; w1 = w2 = w3 = 0; }
        wL.push(w0, w1, w2, w3);
      } else { jL.push(0, 0, 0, 0); wL.push(1, 0, 0, 0); }
    }
    const bcf = prim.material !== undefined ? doc.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorFactor : undefined, bc = bcf ?? [1, 1, 1];
    const luma = (v: number) => Math.sqrt(Math.max(0, Math.min(1, 0.2126 * bc[0] * (col ? col.data[v * col.comps] : 1) + 0.7152 * bc[1] * (col ? col.data[v * col.comps + 1] : 1) + 0.0722 * bc[2] * (col ? col.data[v * col.comps + 2] : 1))));
    const pid = prim.material !== undefined ? (prim.material % 200) + 1 : 1;
    const ix = prim.indices !== undefined ? readAcc(prim.indices, ['SCALAR'], [5121, 5123, 5125]).data : Float32Array.from({ length: nv - (nv % 3) }, (_, k) => k);
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] | 0, b = ix[t + 1] | 0, c = ix[t + 2] | 0;
      if (a >= nv || b >= nv || c >= nv) throw fail('idx OOB');
      iL.push(base + a, base + b, base + c); partL.push(pid); toneL.push(col || bcf ? (luma(a) + luma(b) + luma(c)) / 3 : 0.85);
    }
  }
  const positions = Float32Array.from(pL), indices = Uint32Array.from(iL);
  if (!indices.length) throw fail('empty mesh');
  const normals = missN ? smoothNrm(positions, indices) : Float32Array.from(nL);

  const clips: GlbAnimationClip[] = (doc.animations ?? []).map((an, ai) => {
    let dur = 0; const channels: GlbAnimChannelSpec[] = [];
    for (const ch of an.channels) {
      const p = ch.target.path;
      if (ch.target.node === undefined || (p !== 'translation' && p !== 'rotation' && p !== 'scale')) continue;
      const samp = an.samplers[ch.sampler]; if (!samp) throw fail('no sampler');
      const times = readAcc(samp.input, ['SCALAR'], [5126]).data;
      const values = readAcc(samp.output, [p === 'rotation' ? 'VEC4' : 'VEC3'], [5126, 5120, 5121, 5122, 5123]).data;
      if (times.length && times[times.length - 1] > dur) dur = times[times.length - 1];
      channels.push({ nodeIndex: ch.target.node, path: p as GlbTargetPath, interpolation: (samp.interpolation ?? 'LINEAR') as GlbInterpMode, times, values });
    }
    return { name: an.name ?? `clip_${ai}`, durationSec: dur, channels };
  });

  const mesh: RiggedGlbMeshData = {
    name: rm.name ?? 'glb_mesh', positions, normals, indices, partIds: Uint8Array.from(partL), tones: Float32Array.from(toneL),
    joints0: Uint16Array.from(jL), weights0: Float32Array.from(wL), vertexCount: positions.length / 3, triangleCount: indices.length / 3,
    meshNodeIndex: mNode >= 0 ? mNode : 0, skinIndex: sIdx,
  };
  return { name: rm.name ?? 'glb_rig', nodes, rootNodes, skins, clips, mesh, autoRig: autoDetectHumanoidRigMap(nodes) };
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

/** Sample a STEP / LINEAR / CUBICSPLINE animation channel at `timeSec`. */
export function sampleChannelValue(ch: GlbAnimChannelSpec, timeSec: number, out: number[]): void {
  const { times, values: v, interpolation: itp } = ch, d = ch.path === 'rotation' ? 4 : 3, n = times.length;
  if (!n) return;
  const cub = itp === 'CUBICSPLINE';
  const rk = (k: number, sl: 0 | 1 | 2, dst: number[]) => { const b = cub ? (k * 3 + sl) * d : k * d; for (let c = 0; c < d; c++) dst[c] = v[b + c]; };
  if (n === 1 || timeSec <= times[0]) { rk(0, 1, out); if (d === 4) norm4(out); return; }
  if (timeSec >= times[n - 1]) { rk(n - 1, 1, out); if (d === 4) norm4(out); return; }
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (times[m] <= timeSec) lo = m; else hi = m; }
  if (itp === 'STEP') { rk(lo, 1, out); if (d === 4) norm4(out); return; }
  const t0 = times[lo], dt = times[lo + 1] - t0, s = dt > 1e-12 ? (timeSec - t0) / dt : 0;
  if (cub) {
    const v0 = [0, 0, 0, 0], b0 = [0, 0, 0, 0], a1 = [0, 0, 0, 0], v1 = [0, 0, 0, 0];
    rk(lo, 1, v0); rk(lo, 2, b0); rk(lo + 1, 0, a1); rk(lo + 1, 1, v1);
    const s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    for (let c = 0; c < d; c++) out[c] = h00 * v0[c] + h10 * dt * b0[c] + h01 * v1[c] + h11 * dt * a1[c];
    if (d === 4) norm4(out); return;
  }
  const p0 = [0, 0, 0, 0], p1 = [0, 0, 0, 0]; rk(lo, 1, p0); rk(lo + 1, 1, p1);
  if (d === 4) { const q = qSlerp(p0 as Quat, p1 as Quat, s); out[0] = q[0]; out[1] = q[1]; out[2] = q[2]; out[3] = q[3]; }
  else for (let c = 0; c < 3; c++) out[c] = p0[c] + (p1[c] - p0[c]) * s;
}

function norm4(o: number[]): void {
  const l = Math.sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2] + o[3] * o[3]);
  if (l > 1e-20) { o[0] /= l; o[1] /= l; o[2] /= l; o[3] /= l; } else { o[0] = o[1] = o[2] = 0; o[3] = 1; }
}

/** Evaluate node world matrices and LBS-deformed positions & normals at `(clipIndex, timeSec)`. */
export function evaluateSkinnedGlbPose(rigged: ParsedRiggedGlb, clipIndex = 0, timeSec = 0): EvaluatedSkinnedGlbPose {
  const nn = rigged.nodes.length, clip = rigged.clips.length ? rigged.clips[clipIndex] : undefined;
  if (rigged.clips.length && !clip) throw new Error(`clipIndex ${clipIndex} out of range`);
  const tr: Vec3[] = rigged.nodes.map((n) => [...n.translation]), rt: Quat[] = rigged.nodes.map((n) => [...n.rotation]), sc: Vec3[] = rigged.nodes.map((n) => [...n.scale]), tmp = [0, 0, 0, 1];
  if (clip) for (const ch of clip.channels) {
    if (ch.nodeIndex < 0 || ch.nodeIndex >= nn) continue;
    sampleChannelValue(ch, timeSec, tmp);
    if (ch.path === 'translation') tr[ch.nodeIndex] = [tmp[0], tmp[1], tmp[2]];
    else if (ch.path === 'rotation') rt[ch.nodeIndex] = [tmp[0], tmp[1], tmp[2], tmp[3]];
    else sc[ch.nodeIndex] = [tmp[0], tmp[1], tmp[2]];
  }
  const loc = new Float32Array(nn * 16), wld = new Float32Array(nn * 16), done = new Uint8Array(nn);
  for (let i = 0; i < nn; i++) trsM4(tr[i], rt[i], sc[i], loc, i * 16);
  const vis = (i: number) => {
    if (done[i]) return; const p = rigged.nodes[i].parentIndex;
    if (p >= 0) { vis(p); mulM4(wld, p * 16, loc, i * 16, wld, i * 16); } else wld.set(loc.subarray(i * 16, i * 16 + 16), i * 16);
    done[i] = 1;
  };
  for (let i = 0; i < nn; i++) vis(i);

  const nodeWorld: EvaluatedGlbJoint[] = rigged.nodes.map((n, i) => {
    const mat4 = wld.slice(i * 16, i * 16 + 16); return { nodeIndex: i, name: n.name, pos: [mat4[12], mat4[13], mat4[14]], mat4 };
  });
  const m = rigged.mesh, sk = m.skinIndex >= 0 ? rigged.skins[m.skinIndex] : undefined, jointWorld: EvaluatedGlbJoint[] = [];
  const skM = sk ? new Float32Array(sk.joints.length * 16) : null;
  if (sk && skM) for (let j = 0; j < sk.joints.length; j++) { jointWorld.push(nodeWorld[sk.joints[j]]); mulM4(wld, sk.joints[j] * 16, sk.inverseBindMatrices, j * 16, skM, j * 16); }

  const nv = m.vertexCount, outP = new Float32Array(nv * 3), outN = new Float32Array(nv * 3);
  const mn: Vec3 = [Infinity, Infinity, Infinity], mx: Vec3 = [-Infinity, -Infinity, -Infinity], mat = new Float32Array(16);
  for (let v = 0; v < nv; v++) {
    if (sk && skM) {
      mat.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = m.weights0[v * 4 + k]; if (w <= 0) continue;
        const j = m.joints0[v * 4 + k], jo = (j < sk.joints.length ? j : 0) * 16;
        for (let e = 0; e < 16; e++) mat[e] += skM[jo + e] * w;
      }
    } else mat.set(wld.subarray(Math.min(nn - 1, Math.max(0, m.meshNodeIndex)) * 16, Math.min(nn - 1, Math.max(0, m.meshNodeIndex)) * 16 + 16));
    const px = m.positions[v * 3], py = m.positions[v * 3 + 1], pz = m.positions[v * 3 + 2];
    const wx = mat[0] * px + mat[4] * py + mat[8] * pz + mat[12], wy = mat[1] * px + mat[5] * py + mat[9] * pz + mat[13], wz = mat[2] * px + mat[6] * py + mat[10] * pz + mat[14];
    outP[v * 3] = wx; outP[v * 3 + 1] = wy; outP[v * 3 + 2] = wz;
    if (wx < mn[0]) mn[0] = wx; if (wy < mn[1]) mn[1] = wy; if (wz < mn[2]) mn[2] = wz;
    if (wx > mx[0]) mx[0] = wx; if (wy > mx[1]) mx[1] = wy; if (wz > mx[2]) mx[2] = wz;
    const a = mat[0], b = mat[4], c = mat[8], d = mat[1], e = mat[5], f = mat[9], g = mat[2], h = mat[6], k = mat[10];
    const nx = m.normals[v * 3], ny = m.normals[v * 3 + 1], nz = m.normals[v * 3 + 2];
    const rx = (e * k - f * h) * nx + (f * g - d * k) * ny + (d * h - e * g) * nz;
    const ry = (c * h - b * k) * nx + (a * k - c * g) * ny + (b * g - a * h) * nz;
    const rz = (b * f - c * e) * nx + (c * d - a * f) * ny + (a * e - b * d) * nz;
    const nl = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (nl > 1e-20) { outN[v * 3] = rx / nl; outN[v * 3 + 1] = ry / nl; outN[v * 3 + 2] = rz / nl; } else { outN[v * 3] = 0; outN[v * 3 + 1] = 1; outN[v * 3 + 2] = 0; }
  }
  return {
    clipName: clip?.name ?? 'bind_pose', timeSec, nodeWorld, jointWorld,
    mesh: {
      positions: outP, normals: outN, indices: m.indices, partIds: m.partIds, tones: m.tones,
      vertexCount: nv, triangleCount: m.triangleCount, format: 'glb', name: m.name,
      bounds: { min: mn, max: mx, center: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2], span: Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) },
    },
  };
}
