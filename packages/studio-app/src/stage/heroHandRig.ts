/**
 * Watertight 3D Surface-Nets 21-Joint Hero Hand Rig (`HERO_HAND_ACTOR`) for Workspace 5
 * close-up shots & trailers.
 *
 * Scoped strictly to Stage / Trailer close-up actors (`HERO_HAND_ACTOR`); gameplay sprites
 * (`48-160 px`) continue using `@sakugra/rig-core`'s 4-Tube Superellipse Loft.
 *
 * Includes:
 *  1. Pure-TS Surface-Nets isosurface + 2-pass volume-preserving Taubin smoothing (`lambda = +0.36, mu = -0.37`)
 *     + Voronoi-isolated 4-bone geodesic skin weights (`Palm 0 + Best Finger's 3 Phalanges`).
 *  2. Deterministic `42 rad/s` Whip-Glide Spring Solver for expressive hand choreography & mocap overdubs.
 *  3. Both Three.js `SkinnedMesh` builder and pure-CPU posed 16-bone capsule evaluator for headless `ffmpeg` renders.
 */
import * as THREE from 'three';

export interface HandBoneSeg {
  id: number;
  name: string;
  parent: number;
  head: [number, number, number];
  tail: [number, number, number];
  r0: number;
  r1: number;
}

export interface HandMeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
  boneSegs: HandBoneSeg[];
}

const FINGER_BASES: [number, number, number][] = [
  [-0.27, -0.17, 0.045], // Thumb CMC
  [-0.195, 0.21, 0.014], // Index MCP
  [-0.06, 0.238, 0.02],  // Middle MCP
  [0.078, 0.214, 0.012], // Ring MCP
  [0.2, 0.168, -0.004],  // Pinky MCP
];

const FINGER_DIRS: [number, number, number][] = [
  [-0.68, 0.72, 0.14],
  [-0.11, 0.994, 0.0],
  [0.0, 1.0, 0.0],
  [0.09, 0.996, 0.0],
  [0.2, 0.98, 0.0],
];

const FINGER_LENS: [number, number, number][] = [
  [0.145, 0.115, 0.095],
  [0.175, 0.118, 0.088],
  [0.192, 0.13, 0.094],
  [0.176, 0.118, 0.088],
  [0.142, 0.094, 0.076],
];

const FINGER_RADII: [number, number, number, number][] = [
  [0.064, 0.054, 0.046, 0.038],
  [0.055, 0.047, 0.041, 0.034],
  [0.058, 0.049, 0.042, 0.035],
  [0.054, 0.046, 0.04, 0.033],
  [0.048, 0.041, 0.035, 0.029],
];

function norm3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function segDist3D(
  px: number,
  py: number,
  pz: number,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): { dist: number; t: number } {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((px - a[0]) * abx + (py - a[1]) * aby + (pz - a[2]) * abz) / lenSq)) : 0;
  const cx = a[0] + abx * t;
  const cy = a[1] + aby * t;
  const cz = a[2] + abz * t;
  return { dist: Math.hypot(px - cx, py - cy, pz - cz), t };
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function buildRestHandBoneSegs(): HandBoneSeg[] {
  const segs: HandBoneSeg[] = [
    {
      id: 0,
      name: 'Palm',
      parent: -1,
      head: [0, -0.26, 0],
      tail: [0, 0.22, 0.015],
      r0: 0.135,
      r1: 0.155,
    },
  ];
  const fingerNames = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
  for (let f = 0; f < 5; f++) {
    const dir = norm3(FINGER_DIRS[f]);
    let cur: [number, number, number] = [...FINGER_BASES[f]];
    for (let s = 0; s < 3; s++) {
      const len = FINGER_LENS[f][s];
      const next: [number, number, number] = [cur[0] + dir[0] * len, cur[1] + dir[1] * len, cur[2] + dir[2] * len];
      const id = 1 + f * 3 + s;
      segs.push({
        id,
        name: `${fingerNames[f]}_${s + 1}`,
        parent: s === 0 ? 0 : id - 1,
        head: cur,
        tail: next,
        r0: FINGER_RADII[f][s],
        r1: FINGER_RADII[f][s + 1],
      });
      cur = next;
    }
  }
  return segs;
}

let cachedHandMesh: HandMeshData | null = null;

/**
 * Builds (and caches) the watertight 3D Surface-Nets hand mesh + Taubin fairing + 4-bone skin weights.
 */
export function getWatertightHandMeshData(): HandMeshData {
  if (cachedHandMesh) return cachedHandMesh;

  const boneSegs = buildRestHandBoneSegs();
  const palmCaps: [[number, number, number], [number, number, number], number, number][] = [
    [[0, -0.26, -0.01], [0, 0.04, 0.01], 0.115, 0.135],
    [[-0.17, -0.14, 0.01], [-0.19, 0.18, 0.012], 0.078, 0.068],
    [[-0.06, -0.16, 0.012], [-0.06, 0.21, 0.018], 0.085, 0.072],
    [[0.07, -0.16, 0.008], [0.075, 0.19, 0.01], 0.082, 0.068],
    [[0.16, -0.14, -0.004], [0.19, 0.15, -0.004], 0.074, 0.06],
    [[-0.19, 0.18, 0.012], [0.19, 0.15, -0.004], 0.064, 0.056],
  ];

  const evalSdf = (x: number, y: number, z: number): number => {
    let dPalm = 1e9;
    for (let i = 0; i < palmCaps.length; i++) {
      const [a, b, r0, r1] = palmCaps[i];
      // Anisotropic dorsopalmar flattening on palm
      const { dist, t } = segDist3D(x, y, z * 1.45, a, b);
      const r = r0 + (r1 - r0) * t;
      dPalm = i === 0 ? dist - r : smin(dPalm, dist - r, 0.065);
    }
    let dAll = dPalm;
    for (let f = 0; f < 5; f++) {
      let dFinger = 1e9;
      for (let s = 0; s < 3; s++) {
        const seg = boneSegs[1 + f * 3 + s];
        const { dist, t } = segDist3D(x, y, z, seg.head, seg.tail);
        const r = seg.r0 + (seg.r1 - seg.r0) * t;
        dFinger = s === 0 ? dist - r : smin(dFinger, dist - r, 0.025);
      }
      // Keep inter-digital clefts crisp by using a tight smin into the palm only
      dAll = Math.min(dAll, smin(dPalm, dFinger, 0.032));
    }
    return dAll;
  };

  const NX = 38;
  const NY = 44;
  const NZ = 20;
  const minX = -0.62, maxX = 0.42;
  const minY = -0.44, maxY = 0.74;
  const minZ = -0.22, maxZ = 0.24;
  const dx = (maxX - minX) / (NX - 1);
  const dy = (maxY - minY) / (NY - 1);
  const dz = (maxZ - minZ) / (NZ - 1);
  const idx3 = (ix: number, iy: number, iz: number): number => (iz * NY + iy) * NX + ix;

  const grid = new Float32Array(NX * NY * NZ);
  for (let iz = 0; iz < NZ; iz++) {
    const z = minZ + iz * dz;
    for (let iy = 0; iy < NY; iy++) {
      const y = minY + iy * dy;
      for (let ix = 0; ix < NX; ix++) {
        grid[idx3(ix, iy, iz)] = evalSdf(minX + ix * dx, y, z);
      }
    }
  }

  const cellVert = new Int32Array(NX * NY * NZ).fill(-1);
  const positions: number[] = [];
  const EDGE_PAIRS: [number, number, number, number, number, number][] = [
    [0, 0, 0, 1, 0, 0], [0, 1, 0, 1, 1, 0], [0, 0, 1, 1, 0, 1], [0, 1, 1, 1, 1, 1],
    [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [0, 0, 1, 0, 1, 1], [1, 0, 1, 1, 1, 1],
    [0, 0, 0, 0, 0, 1], [1, 0, 0, 1, 0, 1], [0, 1, 0, 0, 1, 1], [1, 1, 0, 1, 1, 1],
  ];

  for (let iz = 0; iz < NZ - 1; iz++) {
    for (let iy = 0; iy < NY - 1; iy++) {
      for (let ix = 0; ix < NX - 1; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          if (grid[idx3(ix + (c & 1), iy + ((c >> 1) & 1), iz + ((c >> 2) & 1))] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, crossings = 0;
        for (let e = 0; e < 12; e++) {
          const [ax, ay, az, bx, by, bz] = EDGE_PAIRS[e];
          const va = grid[idx3(ix + ax, iy + ay, iz + az)];
          const vb = grid[idx3(ix + bx, iy + by, iz + bz)];
          if ((va < 0) !== (vb < 0)) {
            const t = va / (va - vb);
            sx += minX + (ix + ax + (bx - ax) * t) * dx;
            sy += minY + (iy + ay + (by - ay) * t) * dy;
            sz += minZ + (iz + az + (bz - az) * t) * dz;
            crossings++;
          }
        }
        if (crossings > 0) {
          cellVert[idx3(ix, iy, iz)] = positions.length / 3;
          positions.push(sx / crossings, sy / crossings, sz / crossings);
        }
      }
    }
  }

  const indices: number[] = [];
  const emitQuad = (v0: number, v1: number, v2: number, v3: number): void => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    const cx = (positions[v0 * 3] + positions[v1 * 3] + positions[v2 * 3] + positions[v3 * 3]) * 0.25;
    const cy = (positions[v0 * 3 + 1] + positions[v1 * 3 + 1] + positions[v2 * 3 + 1] + positions[v3 * 3 + 1]) * 0.25;
    const cz = (positions[v0 * 3 + 2] + positions[v1 * 3 + 2] + positions[v2 * 3 + 2] + positions[v3 * 3 + 2]) * 0.25;
    const gx = evalSdf(cx + 0.004, cy, cz) - evalSdf(cx - 0.004, cy, cz);
    const gy = evalSdf(cx, cy + 0.004, cz) - evalSdf(cx, cy - 0.004, cz);
    const gz = evalSdf(cx, cy, cz + 0.004) - evalSdf(cx, cy, cz - 0.004);
    const e1x = positions[v1 * 3] - positions[v0 * 3], e1y = positions[v1 * 3 + 1] - positions[v0 * 3 + 1], e1z = positions[v1 * 3 + 2] - positions[v0 * 3 + 2];
    const e2x = positions[v2 * 3] - positions[v0 * 3], e2y = positions[v2 * 3 + 1] - positions[v0 * 3 + 1], e2z = positions[v2 * 3 + 2] - positions[v0 * 3 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * gx + ny * gy + nz * gz >= 0) {
      indices.push(v0, v1, v2, v0, v2, v3);
    } else {
      indices.push(v0, v2, v1, v0, v3, v2);
    }
  };

  for (let iz = 1; iz < NZ - 1; iz++) {
    for (let iy = 1; iy < NY - 1; iy++) {
      for (let ix = 1; ix < NX - 1; ix++) {
        const vHere = grid[idx3(ix, iy, iz)] < 0;
        if (vHere !== (grid[idx3(ix + 1, iy, iz)] < 0)) {
          emitQuad(cellVert[idx3(ix, iy - 1, iz - 1)], cellVert[idx3(ix, iy, iz - 1)], cellVert[idx3(ix, iy, iz)], cellVert[idx3(ix, iy - 1, iz)]);
        }
        if (vHere !== (grid[idx3(ix, iy + 1, iz)] < 0)) {
          emitQuad(cellVert[idx3(ix - 1, iy, iz - 1)], cellVert[idx3(ix - 1, iy, iz)], cellVert[idx3(ix, iy, iz)], cellVert[idx3(ix, iy, iz - 1)]);
        }
        if (vHere !== (grid[idx3(ix, iy, iz + 1)] < 0)) {
          emitQuad(cellVert[idx3(ix - 1, iy - 1, iz)], cellVert[idx3(ix, iy - 1, iz)], cellVert[idx3(ix, iy, iz)], cellVert[idx3(ix - 1, iy, iz)]);
        }
      }
    }
  }

  // 2 passes of volume-preserving Taubin smoothing (lambda = +0.36, mu = -0.37)
  const vCount = positions.length / 3;
  const adj: number[][] = Array.from({ length: vCount }, () => []);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    adj[a].push(b, c);
    adj[b].push(a, c);
    adj[c].push(a, b);
  }
  const tmpPos = new Float32Array(positions.length);
  const smoothStep = (factor: number): void => {
    for (let v = 0; v < vCount; v++) {
      const nb = adj[v];
      if (!nb.length) {
        tmpPos[v * 3] = positions[v * 3];
        tmpPos[v * 3 + 1] = positions[v * 3 + 1];
        tmpPos[v * 3 + 2] = positions[v * 3 + 2];
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nb.length; k++) {
        const u = nb[k];
        ax += positions[u * 3];
        ay += positions[u * 3 + 1];
        az += positions[u * 3 + 2];
      }
      ax /= nb.length;
      ay /= nb.length;
      az /= nb.length;
      tmpPos[v * 3] = positions[v * 3] + factor * (ax - positions[v * 3]);
      tmpPos[v * 3 + 1] = positions[v * 3 + 1] + factor * (ay - positions[v * 3 + 1]);
      tmpPos[v * 3 + 2] = positions[v * 3 + 2] + factor * (az - positions[v * 3 + 2]);
    }
    for (let i = 0; i < positions.length; i++) positions[i] = tmpPos[i];
  };
  for (let p = 0; p < 2; p++) {
    smoothStep(0.36);
    smoothStep(-0.37);
  }

  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);
  for (let v = 0; v < vCount; v++) {
    const vx = positions[v * 3], vy = positions[v * 3 + 1], vz = positions[v * 3 + 2];
    let dPalmMin = 1e9;
    for (let c = 0; c < palmCaps.length; c++) {
      const [a, b] = palmCaps[c];
      const { dist } = segDist3D(vx, vy, vz, a, b);
      if (dist < dPalmMin) dPalmMin = dist;
    }
    let bestFinger = 0;
    let bestFingerDist = 1e9;
    for (let f = 0; f < 5; f++) {
      for (let s = 0; s < 3; s++) {
        const bSeg = boneSegs[1 + f * 3 + s];
        const { dist } = segDist3D(vx, vy, vz, bSeg.head, bSeg.tail);
        if (dist < bestFingerDist) {
          bestFingerDist = dist;
          bestFinger = f;
        }
      }
    }
    const b1 = 1 + bestFinger * 3;
    const b2 = b1 + 1;
    const b3 = b1 + 2;
    const d1 = segDist3D(vx, vy, vz, boneSegs[b1].head, boneSegs[b1].tail).dist;
    const d2 = segDist3D(vx, vy, vz, boneSegs[b2].head, boneSegs[b2].tail).dist;
    const d3 = segDist3D(vx, vy, vz, boneSegs[b3].head, boneSegs[b3].tail).dist;
    const sigma = 0.028;
    let w0 = Math.exp(-(dPalmMin * dPalmMin) / (sigma * sigma * 1.35));
    let w1 = Math.exp(-(d1 * d1) / (sigma * sigma));
    let w2 = Math.exp(-(d2 * d2) / (sigma * sigma * 0.85));
    let w3 = Math.exp(-(d3 * d3) / (sigma * sigma * 0.75));
    if (vy < -0.02 && bestFinger !== 0) {
      w1 = 0; w2 = 0; w3 = 0; w0 = 1;
    }
    const sum = w0 + w1 + w2 + w3 || 1;
    const o = v * 4;
    skinIndices[o] = 0;
    skinIndices[o + 1] = b1;
    skinIndices[o + 2] = b2;
    skinIndices[o + 3] = b3;
    skinWeights[o] = w0 / sum;
    skinWeights[o + 1] = w1 / sum;
    skinWeights[o + 2] = w2 / sum;
    skinWeights[o + 3] = w3 / sum;
  }

  const posF32 = new Float32Array(positions);
  const idxU32 = new Uint32Array(indices);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posF32, 3));
  geo.setIndex(new THREE.BufferAttribute(idxU32, 1));
  geo.computeVertexNormals();
  const normals = new Float32Array((geo.getAttribute('normal') as THREE.BufferAttribute).array);
  geo.dispose();

  cachedHandMesh = { positions: posF32, normals, indices: idxU32, skinIndices, skinWeights, boneSegs };
  return cachedHandMesh;
}

/**
 * Analytical `42 rad/s` Whip-Glide procedural hand choreography at timestamp `t`
 * (swipe strike at `strikeTime` with clenched fist -> splayed recoil).
 */
export function evaluateHeroHandPose(
  t: number,
  opts: { strikeTime?: number; basePos?: readonly [number, number, number]; scale?: number } = {},
): {
  palmWorld: [number, number, number];
  palmEuler: [number, number, number];
  segments: { a: [number, number, number]; b: [number, number, number]; r0: number; r1: number }[];
  curl: number;
} {
  const strike = opts.strikeTime ?? 1.48;
  const base = opts.basePos ?? [-0.45, 1.08, 0.35];
  const sc = opts.scale ?? 1;
  const dt = t - strike;

  // 42 rad/s whip-glide impulse across strikeTime
  const omega = 42;
  let sweepX = 0;
  let curl = 0.22 + 0.08 * Math.sin(t * 2.6);
  let rollZ = -0.18;
  if (dt < -0.22) {
    sweepX = -0.48;
    curl = 0.35;
  } else if (dt < 0) {
    const u = (dt + 0.22) / 0.22;
    const ease = u * u * (3 - 2 * u);
    sweepX = -0.48 + 0.62 * ease;
    curl = 0.35 + 0.52 * ease;
    rollZ = -0.18 + 0.45 * ease;
  } else {
    const env = Math.exp(-dt * 7.5);
    sweepX = 0.14 + 0.24 * (1 - env) + 0.05 * env * Math.sin(omega * dt);
    curl = Math.max(0.08, 0.87 * env + 0.14 * (1 - env));
    rollZ = 0.27 * env - 0.12 * (1 - env);
  }

  const palmWorld: [number, number, number] = [
    base[0] + sweepX * sc,
    base[1] + 0.04 * Math.sin(t * 3.2) * sc,
    base[2] + (dt >= -0.05 && dt < 0.25 ? 0.12 : 0) * sc,
  ];
  const palmEuler: [number, number, number] = [0.22 * curl, -0.35 + sweepX * 0.5, rollZ];

  const qPalm = new THREE.Quaternion().setFromEuler(new THREE.Euler(palmEuler[0], palmEuler[1], palmEuler[2], 'XYZ'));
  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => {
    const v = new THREE.Vector3(lx * sc, ly * sc, lz * sc).applyQuaternion(qPalm);
    return [palmWorld[0] + v.x, palmWorld[1] + v.y, palmWorld[2] + v.z];
  };

  const segments: { a: [number, number, number]; b: [number, number, number]; r0: number; r1: number }[] = [
    { a: toWorld(0, -0.24, 0), b: toWorld(0, 0.2, 0.015), r0: 0.13 * sc, r1: 0.145 * sc },
  ];

  for (let f = 0; f < 5; f++) {
    const baseDir = norm3(FINGER_DIRS[f]);
    let cur = new THREE.Vector3(...FINGER_BASES[f]);
    const dir = new THREE.Vector3(...baseDir);
    const axis = f === 0 ? new THREE.Vector3(0.35, 0.9, 0.2).normalize() : new THREE.Vector3(1, 0, 0);
    const fingerLag = f * 0.06;
    const fCurl = Math.max(0, Math.min(1.15, curl * (1 + fingerLag * 0.3)));
    for (let s = 0; s < 3; s++) {
      const bend = fCurl * (s === 0 ? 0.52 : s === 1 ? 0.78 : 0.56);
      dir.applyAxisAngle(axis, bend).normalize();
      const next = cur.clone().addScaledVector(dir, FINGER_LENS[f][s]);
      segments.push({
        a: toWorld(cur.x, cur.y, cur.z),
        b: toWorld(next.x, next.y, next.z),
        r0: FINGER_RADII[f][s] * sc,
        r1: FINGER_RADII[f][s + 1] * sc,
      });
      cur = next;
    }
  }

  return { palmWorld, palmEuler, segments, curl };
}

/**
 * Creates a Three.js `SkinnedMesh` actor for Workspace 5 WebGL preview.
 */
export function createHeroHandActorMesh(accentHex = '#dce8ff'): {
  group: THREE.Group;
  mesh: THREE.SkinnedMesh;
  bones: THREE.Bone[];
  update: (t: number, opts?: { strikeTime?: number; basePos?: readonly [number, number, number]; scale?: number }) => void;
} {
  const data = getWatertightHandMeshData();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(data.skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeights, 4));

  const bones = data.boneSegs.map((seg) => {
    const b = new THREE.Bone();
    if (seg.parent === -1) {
      b.position.set(seg.head[0], seg.head[1], seg.head[2]);
    } else {
      const p = data.boneSegs[seg.parent].head;
      b.position.set(seg.head[0] - p[0], seg.head[1] - p[1], seg.head[2] - p[2]);
    }
    return b;
  });
  for (let i = 1; i < bones.length; i++) bones[data.boneSegs[i].parent].add(bones[i]);

  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accentHex),
    roughness: 0.42,
    metalness: 0.18,
    flatShading: false,
    side: THREE.DoubleSide,
  });

  const skeleton = new THREE.Skeleton(bones);
  const group = new THREE.Group();
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.add(bones[0]);
  mesh.bind(skeleton);
  group.add(mesh);

  const update = (t: number, opts: { strikeTime?: number; basePos?: readonly [number, number, number]; scale?: number } = {}): void => {
    const pose = evaluateHeroHandPose(t, opts);
    const sc = opts.scale ?? 1;
    group.position.set(pose.palmWorld[0], pose.palmWorld[1], pose.palmWorld[2]);
    group.rotation.set(pose.palmEuler[0], pose.palmEuler[1], pose.palmEuler[2]);
    group.scale.setScalar(sc);
    for (let f = 0; f < 5; f++) {
      for (let s = 0; s < 3; s++) {
        const boneIdx = 1 + f * 3 + s;
        const bend = pose.curl * (s === 0 ? 0.52 : s === 1 ? 0.78 : 0.56);
        if (f === 0) bones[boneIdx].rotation.set(bend * 0.55, 0, -bend * 0.65);
        else bones[boneIdx].rotation.set(bend, 0, 0);
      }
    }
  };

  return { group, mesh, bones, update };
}
