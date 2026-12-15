/**
 * Self-contained synthetic binary glTF 2.0 (.glb) humanoid warrior builder:
 * unified-skin trunk + head + limbs (smooth multi-bone weights, zero torso cut-lines)
 * with `slash_combo` and `walk_cycle` clips. Pure TypeScript + detMath, UTF-8 LF.
 */
import { PI, TAU, cos, qNormalize, sin, type Quat, type Vec3 } from '@sakugra/contracts';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMP_N: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };

function smooth01(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function qEuler(rx: number, ry: number, rz: number): Quat {
  const k = PI / 360;
  const cx = cos(rx * k), sx = sin(rx * k);
  const cy = cos(ry * k), sy = sin(ry * k);
  const cz = cos(rz * k), sz = sin(rz * k);
  return qNormalize([
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]);
}

function smoothNormals(pos: Float32Array, idx: Uint32Array): Float32Array {
  const nv = pos.length / 3;
  const out = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    out[a] += nx; out[a + 1] += ny; out[a + 2] += nz;
    out[b] += nx; out[b + 1] += ny; out[b + 2] += nz;
    out[c] += nx; out[c + 1] += ny; out[c + 2] += nz;
  }
  for (let v = 0; v < nv; v++) {
    const o = v * 3;
    const l = Math.sqrt(out[o] * out[o] + out[o + 1] * out[o + 1] + out[o + 2] * out[o + 2]);
    if (l > 1e-20) { out[o] /= l; out[o + 1] /= l; out[o + 2] /= l; }
    else { out[o] = 0; out[o + 1] = 1; out[o + 2] = 0; }
  }
  return out;
}

/** Build a deterministic binary .glb of a unified-skin humanoid warrior with `slash_combo` + `walk_cycle`. */
export function buildSyntheticSkinnedGlbWarrior(): Uint8Array {
  const bones: [string, number, Vec3][] = [
    ['Root', -1, [0, 0, 0]], ['Hips', 0, [0, 0.92, 0]], ['Spine', 1, [0, 0.16, 0]], ['Chest', 2, [0, 0.22, 0]],
    ['Neck', 3, [0, 0.16, 0]], ['Head', 4, [0, 0.10, 0]],
    ['LeftUpperArm', 3, [0.22, 0.12, 0]], ['LeftLowerArm', 6, [0, -0.26, 0]], ['LeftHand', 7, [0, -0.24, 0]],
    ['RightUpperArm', 3, [-0.22, 0.12, 0]], ['RightLowerArm', 9, [0, -0.26, 0]], ['RightHand', 10, [0, -0.24, 0]],
    ['LeftUpperLeg', 1, [0.10, -0.04, 0]], ['LeftLowerLeg', 12, [0, -0.42, 0]], ['LeftFoot', 13, [0, -0.40, 0]],
    ['RightUpperLeg', 1, [-0.10, -0.04, 0]], ['RightLowerLeg', 15, [0, -0.42, 0]], ['RightFoot', 16, [0, -0.40, 0]],
  ];
  const wp: Vec3[] = [];
  for (const [, p, v] of bones) wp.push(p < 0 ? [...v] : [wp[p][0] + v[0], wp[p][1] + v[1], wp[p][2] + v[2]]);

  const pos: number[] = [], jnt: number[] = [], wgt: number[] = [], tris: [number[], number[]] = [[], []];
  const pv = (p: Vec3, j0: number, w0: number, j1: number, w1: number): number => {
    const i = pos.length / 3;
    pos.push(p[0], p[1], p[2]);
    jnt.push(j0, j1, 0, 0);
    wgt.push(w0, w1, 0, 0);
    return i;
  };
  const loft = (rings: [Vec3, number, number, number, number, number, number, number][], segs: number): void => {
    const rs = rings.map(([c, rx, rz, j0, w0, j1, w1]) => {
      const st = pos.length / 3;
      for (let s = 0; s < segs; s++) {
        const a = (TAU * s) / segs;
        pv([c[0] + rx * cos(a), c[1], c[2] + rz * sin(a)], j0, w0, j1, w1);
      }
      return st;
    });
    const r0 = rings[0], rl = rings[rings.length - 1];
    const bc = pv(r0[0], r0[3], r0[4], r0[5], r0[6]);
    const tc = pv(rl[0], rl[3], rl[4], rl[5], rl[6]);
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      tris[r0[7]].push(bc, rs[0] + s1, rs[0] + s);
      tris[rl[7]].push(tc, rs[rings.length - 1] + s, rs[rings.length - 1] + s1);
    }
    for (let i = 0; i + 1 < rings.length; i++) {
      const a0 = rs[i], b0 = rs[i + 1], t = tris[rings[i][7]];
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        t.push(a0 + s, a0 + s1, b0 + s1, a0 + s, b0 + s1, b0 + s);
      }
    }
  };

  loft(
    ([
      [0.84, 0.14, 0.11, 0], [0.94, 0.16, 0.12, 0], [1.06, 0.13, 0.10, 0], [1.18, 0.17, 0.13, 0], [1.32, 0.21, 0.14, 0],
      [1.42, 0.18, 0.12, 1], [1.48, 0.07, 0.07, 0], [1.56, 0.11, 0.12, 0], [1.68, 0.12, 0.13, 1], [1.78, 0.06, 0.07, 1],
    ] as [number, number, number, number][]).map(([y, rx, rz, m]) => {
      const [j0, j1, a, b] = y < 1.1 ? [1, 2, 0.9, 1.1] : y < 1.36 ? [2, 3, 1.1, 1.34] : y < 1.5 ? [3, 4, 1.38, 1.49] : [4, 5, 1.5, 1.62];
      const w = smooth01(a, b, y);
      return [[0, y, 0], rx, rz, j0, 1 - w, j1, w, m];
    }),
    10,
  );
  const limb = (x: number, ys: [number, number, number][], b0: number, b1: number, b2: number, bp: number): void =>
    loft(
      ys.map(([y, r, m], idx) => {
        const [j0, w0, j1, w1] = [[bp, 0.4, b0, 0.6], [b0, 0.85, b1, 0.15], [b0, 0.45, b1, 0.55], [b1, 0.65, b2, 0.35], [b1, 0.15, b2, 0.85]][idx];
        return [[x, y, idx === 4 ? 0.04 : 0], r, r * (idx === 4 ? 1.2 : 1), j0, w0, j1, w1, m];
      }),
      8,
    );
  for (const [sx, j] of [[0.22, 6], [-0.22, 9]] as const) {
    limb(sx, [[1.43, 0.075, 1], [1.28, 0.06, 0], [1.16, 0.055, 0], [1, 0.05, 0], [0.89, 0.045, 1]], j, j + 1, j + 2, 3);
  }
  for (const [sx, j] of [[0.1, 12], [-0.1, 15]] as const) {
    limb(sx, [[0.9, 0.085, 0], [0.68, 0.07, 0], [0.46, 0.062, 0], [0.22, 0.055, 1], [0.02, 0.065, 1]], j, j + 1, j + 2, 1);
  }

  const posF = Float32Array.from(pos);
  const nrmF = smoothNormals(posF, Uint32Array.from([...tris[0], ...tris[1]]));
  const parts: Uint8Array[] = [], views: { buffer: 0; byteOffset: number; byteLength: number; target?: number }[] = [], accs: Record<string, unknown>[] = [];
  let binLen = 0;
  const pushB = (b: Uint8Array, target?: number): number => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) { parts.push(new Uint8Array(pad)); binLen += pad; }
    views.push({ buffer: 0, byteOffset: binLen, byteLength: b.length, ...(target ? { target } : {}) });
    parts.push(b);
    binLen += b.length;
    return views.length - 1;
  };
  const pushF = (arr: ArrayLike<number>, type: string, target?: number, bnd = false): number => {
    const b = new Uint8Array(arr.length * 4), d = new DataView(b.buffer);
    for (let i = 0; i < arr.length; i++) d.setFloat32(i * 4, Math.fround(arr[i]), true);
    const a: Record<string, unknown> = { bufferView: pushB(b, target), componentType: 5126, count: arr.length / COMP_N[type], type };
    if (bnd) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < arr.length; i++) {
        const v = Math.fround(arr[i]), c = i % 3;
        if (v < mn[c]) mn[c] = v;
        if (v > mx[c]) mx[c] = v;
      }
      a.min = mn;
      a.max = mx;
    }
    return accs.push(a) - 1;
  };
  const pushU16 = (arr: number[], target: number): number => {
    const b = new Uint8Array(arr.length * 2), d = new DataView(b.buffer);
    for (let i = 0; i < arr.length; i++) d.setUint16(i * 2, arr[i], true);
    return accs.push({ bufferView: pushB(b, target), componentType: 5123, count: arr.length, type: 'SCALAR' }) - 1;
  };

  const aPos = pushF(posF, 'VEC3', 34962, true);
  const aNrm = pushF(nrmF, 'VEC3', 34962);
  const aJnt = accs.push({ bufferView: pushB(Uint8Array.from(jnt), 34962), componentType: 5121, count: jnt.length / 4, type: 'VEC4' }) - 1;
  const aWgt = pushF(wgt, 'VEC4', 34962);
  const aI0 = pushU16(tris[0], 34963);
  const aI1 = pushU16(tris[1], 34963);
  const aIbm = pushF(wp.flatMap((p) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1]), 'MAT4');
  const aT = pushF([0, 0.2, 0.4, 0.6, 0.8], 'SCALAR');

  const mkAnim = (name: string, rots: [number, number[]][], cub?: number[]) => {
    const samplers: Record<string, unknown>[] = [], channels: Record<string, unknown>[] = [];
    for (const [node, flat] of rots) {
      const qs: number[] = [];
      for (let i = 0; i < flat.length; i += 3) qs.push(...qEuler(flat[i], flat[i + 1], flat[i + 2]));
      channels.push({ sampler: samplers.push({ input: aT, output: pushF(qs, 'VEC4'), interpolation: 'LINEAR' }) - 1, target: { node, path: 'rotation' } });
    }
    if (cub) channels.push({ sampler: samplers.push({ input: aT, output: pushF(cub, 'VEC3'), interpolation: 'CUBICSPLINE' }) - 1, target: { node: 1, path: 'translation' } });
    return { name, samplers, channels };
  };

  const anims = [
    mkAnim('slash_combo', [
      [2, [4, -15, 0, -8, -32, 0, 16, 28, 8, 10, 34, 4, 4, -15, 0]],
      [3, [0, -10, 0, -6, -24, 0, 12, 24, 6, 8, 28, 4, 0, -10, 0]],
      [9, [-30, 0, -25, -115, -30, -40, -20, 45, 35, 15, 30, 20, -30, 0, -25]],
      [10, [-35, 0, 0, -55, 0, 0, -10, 0, 0, -20, 0, 0, -35, 0, 0]],
      [11, [-10, 0, 0, -25, 0, -15, 20, 25, 10, 10, 15, 0, -10, 0, 0]],
      [6, [-20, 0, 18, 10, 0, 24, -35, 0, 14, -25, 0, 16, -20, 0, 18]],
    ], [0, 0, 0, 0, 0.92, 0, 0, 0, 0, 0, 0, 0, 0, 0.94, -0.04, 0, 0, 0, 0, 0, 0, 0, 0.88, 0.08, 0, 0, 0, 0, 0, 0, 0, 0.9, 0.05, 0, 0, 0, 0, 0, 0, 0, 0.92, 0, 0, 0, 0]),
    mkAnim('walk_cycle', [
      [12, [-28, 0, 0, 0, 0, 0, 26, 0, 0, 0, 0, 0, -28, 0, 0]],
      [13, [15, 0, 0, 8, 0, 0, 36, 0, 0, 42, 0, 0, 15, 0, 0]],
      [15, [26, 0, 0, 0, 0, 0, -28, 0, 0, 0, 0, 0, 26, 0, 0]],
      [16, [36, 0, 0, 42, 0, 0, 15, 0, 0, 8, 0, 0, 36, 0, 0]],
      [9, [-22, 0, -10, 0, 0, -10, 20, 0, -10, 0, 0, -10, -22, 0, -10]],
      [6, [20, 0, 10, 0, 0, 10, -22, 0, 10, 0, 0, 10, 20, 0, 10]],
    ]),
  ];

  const pad = (4 - (binLen % 4)) % 4;
  if (pad) { parts.push(new Uint8Array(pad)); binLen += pad; }
  const bin = new Uint8Array(binLen);
  let bo = 0;
  for (const p of parts) { bin.set(p, bo); bo += p.length; }

  const kids = bones.map(() => [] as number[]);
  bones.forEach(([, p], i) => { if (p >= 0) kids[p].push(i); });
  const nodes: Record<string, unknown>[] = bones.map(([name, , p], i) => ({
    name, translation: p.map(Math.fround), rotation: [0, 0, 0, 1], ...(kids[i].length ? { children: kids[i] } : {}),
  }));
  const mNode = nodes.push({ name: 'WarriorMesh', mesh: 0, skin: 0 }) - 1;
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'sakugra-rig-core-synthetic-warrior' },
    scene: 0,
    scenes: [{ name: 'WarriorScene', nodes: [0, mNode] }],
    nodes,
    meshes: [{
      name: 'Warrior',
      primitives: [
        { attributes: { POSITION: aPos, NORMAL: aNrm, JOINTS_0: aJnt, WEIGHTS_0: aWgt }, indices: aI0, material: 0, mode: 4 },
        { attributes: { POSITION: aPos, NORMAL: aNrm, JOINTS_0: aJnt, WEIGHTS_0: aWgt }, indices: aI1, material: 1, mode: 4 },
      ],
    }],
    materials: [
      { name: 'armor_slate', pbrMetallicRoughness: { baseColorFactor: [0.22, 0.25, 0.34, 1] } },
      { name: 'trim_brass', pbrMetallicRoughness: { baseColorFactor: [0.85, 0.65, 0.25, 1] } },
    ],
    skins: [{ name: 'WarriorRig', joints: bones.map((_, i) => i), inverseBindMatrices: aIbm, skeleton: 0 }],
    animations: anims,
    accessors: accs,
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  });

  const jLen = Math.ceil(json.length / 4) * 4;
  const total = 20 + jLen + 8 + bin.length;
  const out = new Uint8Array(total);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, GLB_MAGIC, true);
  odv.setUint32(4, 2, true);
  odv.setUint32(8, total, true);
  odv.setUint32(12, jLen, true);
  odv.setUint32(16, CHUNK_JSON, true);
  for (let i = 0; i < jLen; i++) out[20 + i] = i < json.length ? json.charCodeAt(i) : 0x20;
  odv.setUint32(20 + jLen, bin.length, true);
  odv.setUint32(24 + jLen, CHUNK_BIN, true);
  out.set(bin, 28 + jLen);
  return out;
}
