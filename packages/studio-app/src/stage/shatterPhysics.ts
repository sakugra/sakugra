/**
 * Deterministic Stage Props & Reversible `120 Hz` Rigid-Body Physics (`shatterPhysics.ts`).
 *
 * Every prop trajectory is precomputed from `@sakugra/contracts`'s `Xoshiro128` PRNG and
 * evaluated purely as a function of `(prop, t)`: scrubbing forward across `triggerTime` shatters
 * `SHATTER_VESSEL` into `12..64` rigid-body shards with pedestal + floor bounce, and scrubbing
 * backward cleanly reassembles the intact vessel with zero mutable state drift.
 */
import * as THREE from 'three';
import { Xoshiro128, type StagePropSpec } from '@sakugra/contracts';

export interface ShardPose {
  pos: [number, number, number];
  rot: [number, number, number];
  radius: number;
}

export interface EvaluatedPropState {
  id: string;
  kind: StagePropSpec['kind'];
  position: [number, number, number];
  accentHex: string;
  intact: boolean;
  tremorOffsetX: number;
  shockRingScale: number;
  shockRingAlpha: number;
  shards: ShardPose[];
  particles: { pos: [number, number, number]; alpha: number }[];
}

interface CachedShatterTable {
  radii: Float32Array;
  scales: Float32Array;
  /** `steps * 6` per shard (`px, py, pz, rx, ry, rz`) at `120 Hz`. */
  frames: Float32Array[];
}

const shatterCache = new Map<string, CachedShatterTable>();
const SHATTER_STEPS = 600; // 5.0s @ 120 Hz
const SHATTER_DT = 1 / 120;

function getShatterTable(shardCount: number, impulse: number, seed = 14809): CachedShatterTable {
  const count = Math.max(12, Math.min(64, Math.round(shardCount)));
  const key = `${count}:${impulse.toFixed(3)}:${seed}`;
  const hit = shatterCache.get(key);
  if (hit) return hit;

  const rng = new Xoshiro128(seed);
  const radii = new Float32Array(count);
  const scales = new Float32Array(count * 3);
  const frames: Float32Array[] = [];

  for (let i = 0; i < count; i++) {
    radii[i] = 0.036 + rng.nextFloat() * 0.034;
    scales[i * 3] = 0.7 + rng.nextFloat() * 0.8;
    scales[i * 3 + 1] = 0.5 + rng.nextFloat() * 0.9;
    scales[i * 3 + 2] = 0.7 + rng.nextFloat() * 0.6;

    let px = (rng.nextFloat() - 0.5) * 0.14;
    let py = 0.92 + rng.nextFloat() * 0.28;
    let pz = (rng.nextFloat() - 0.5) * 0.14;

    const ang = rng.nextFloat() * Math.PI * 2;
    const spd = (0.45 + rng.nextFloat() * 0.85) * impulse;
    let vx = Math.cos(ang) * spd * 0.55 + impulse * 0.52;
    let vy = (0.35 + rng.nextFloat() * 0.75) * impulse * 0.55;
    let vz = Math.sin(ang) * spd * 0.55 + (rng.nextFloat() - 0.35) * impulse * 0.35;

    let rx = rng.nextFloat() * Math.PI * 2;
    let ry = rng.nextFloat() * Math.PI * 2;
    let rz = rng.nextFloat() * Math.PI * 2;
    let wx = (rng.nextFloat() - 0.5) * 22;
    let wy = (rng.nextFloat() - 0.5) * 22;
    let wz = (rng.nextFloat() - 0.5) * 22;

    const tr = new Float32Array(SHATTER_STEPS * 6);
    for (let s = 0; s < SHATTER_STEPS; s++) {
      vy -= 9.81 * SHATTER_DT;
      px += vx * SHATTER_DT;
      py += vy * SHATTER_DT;
      pz += vz * SHATTER_DT;

      if (Math.abs(px) < 0.21 && Math.abs(pz) < 0.21 && py < 0.905 && py > 0.78 && vy < 0) {
        py = 0.905;
        vy = -vy * 0.46;
        vx *= 0.82;
        vz *= 0.82;
      }
      if (py < 0.025) {
        py = 0.025;
        vy = Math.abs(vy) > 0.45 ? -vy * 0.42 : 0;
        vx *= 0.86;
        vz *= 0.86;
        wx *= 0.82;
        wy *= 0.82;
        wz *= 0.82;
      }
      rx += wx * SHATTER_DT;
      ry += wy * SHATTER_DT;
      rz += wz * SHATTER_DT;

      const b = s * 6;
      tr[b] = px;
      tr[b + 1] = py;
      tr[b + 2] = pz;
      tr[b + 3] = rx;
      tr[b + 4] = ry;
      tr[b + 5] = rz;
    }
    frames.push(tr);
  }

  const out: CachedShatterTable = { radii, scales, frames };
  shatterCache.set(key, out);
  return out;
}

let particleSeedsCache: Float32Array | null = null;
function getParticleSeeds(): Float32Array {
  if (particleSeedsCache) return particleSeedsCache;
  const count = 96;
  const rng = new Xoshiro128(99031);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = (rng.nextFloat() - 0.5) * 1.05;
    seeds[i * 4 + 1] = 0.72 + rng.nextFloat() * 0.92;
    seeds[i * 4 + 2] = (rng.nextFloat() - 0.5) * 0.85;
    seeds[i * 4 + 3] = rng.nextFloat();
  }
  particleSeedsCache = seeds;
  return seeds;
}

/**
 * Pure deterministic prop state evaluator at timestamp `t` (seconds).
 */
export function evaluatePropState(prop: StagePropSpec, t: number): EvaluatedPropState {
  const pos: [number, number, number] = [prop.position[0], prop.position[1], prop.position[2]];
  const accentHex = prop.accentHex ?? (prop.kind === 'SHATTER_VESSEL' ? 'ff4858' : '3ce8ff');
  const trig = prop.triggerTime ?? (prop.kind === 'SHATTER_VESSEL' ? 1.48 : 3.2);

  if (prop.kind === 'SHATTER_VESSEL') {
    const table = getShatterTable(prop.shardCount ?? 38, prop.impulse ?? 3.8);
    if (t < trig) {
      const pre = trig - t;
      return {
        id: prop.id,
        kind: prop.kind,
        position: pos,
        accentHex,
        intact: true,
        tremorOffsetX: pre < 0.15 ? Math.sin(t * 90) * 0.008 : 0,
        shockRingScale: 1,
        shockRingAlpha: 0,
        shards: [],
        particles: [],
      };
    }
    const elapsed = t - trig;
    const stepIdx = Math.min(SHATTER_STEPS - 1, Math.max(0, Math.floor(elapsed * 120)));
    const base = stepIdx * 6;
    const shards: ShardPose[] = new Array(table.frames.length);
    for (let i = 0; i < table.frames.length; i++) {
      const tr = table.frames[i];
      shards[i] = {
        pos: [pos[0] + tr[base], pos[1] + tr[base + 1], pos[2] + tr[base + 2]],
        rot: [tr[base + 3], tr[base + 4], tr[base + 5]],
        radius: table.radii[i],
      };
    }
    const u = elapsed < 0.55 ? elapsed / 0.55 : 1;
    return {
      id: prop.id,
      kind: prop.kind,
      position: pos,
      accentHex,
      intact: false,
      tremorOffsetX: 0,
      shockRingScale: elapsed < 0.55 ? 1 + u * 6.5 : 1,
      shockRingAlpha: elapsed < 0.55 ? (1 - u) * 0.9 : 0,
      shards,
      particles: [],
    };
  }

  if (prop.kind === 'CRT_DESK' || prop.kind === 'SAVE_LANTERN') {
    const particles: { pos: [number, number, number]; alpha: number }[] = [];
    if (t >= trig) {
      const seeds = getParticleSeeds();
      const u = Math.min(1, (t - trig) / 2.4);
      const alpha = Math.min(0.95, u * 1.35);
      const n = seeds.length / 4;
      for (let i = 0; i < n; i++) {
        const bx = seeds[i * 4], by = seeds[i * 4 + 1], bz = seeds[i * 4 + 2], ph = seeds[i * 4 + 3];
        const lift = (t - trig) * (0.45 + ph * 0.85);
        const swirl = (t - trig) * 2.2 + ph * Math.PI * 2;
        particles.push({
          pos: [pos[0] + bx + Math.cos(swirl) * 0.24 * u, pos[1] + by + lift, pos[2] + bz + Math.sin(swirl) * 0.24 * u],
          alpha,
        });
      }
    }
    return {
      id: prop.id,
      kind: prop.kind,
      position: pos,
      accentHex,
      intact: true,
      tremorOffsetX: 0,
      shockRingScale: 1,
      shockRingAlpha: 0,
      shards: [],
      particles,
    };
  }

  return {
    id: prop.id,
    kind: prop.kind,
    position: pos,
    accentHex,
    intact: true,
    tremorOffsetX: 0,
    shockRingScale: 1,
    shockRingAlpha: 0.45 + 0.12 * Math.sin(t * 2.4),
    shards: [],
    particles: [],
  };
}

/**
 * Three.js prop controller for Workspace 5 live viewport.
 */
export function createStagePropController(initialProp: StagePropSpec): {
  group: THREE.Group;
  update: (prop: StagePropSpec, t: number) => void;
} {
  const group = new THREE.Group();
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x222938, roughness: 0.85, metalness: 0.15, flatShading: true });
  const toCssHex = (h: string): string => (h.startsWith('#') ? h : `#${h}`);
  const accentMat = new THREE.MeshStandardMaterial({
    color: toCssHex(initialProp.accentHex ?? 'ff4858'),
    emissive: 0x220810,
    roughness: 0.3,
    metalness: 0.3,
    flatShading: true,
  });

  let intactVessel: THREE.Mesh | null = null;
  let shockRing: THREE.Mesh | null = null;
  let shardMeshes: THREE.Mesh[] = [];

  if (initialProp.kind === 'SHATTER_VESSEL') {
    const pedGeo = new THREE.BoxGeometry(0.42, 0.88, 0.42);
    pedGeo.translate(0, 0.44, 0);
    group.add(new THREE.Mesh(pedGeo, darkMat));

    const vesselGeo = new THREE.CylinderGeometry(0.08, 0.12, 0.34, 6, 2, false);
    vesselGeo.translate(0, 1.05, 0);
    intactVessel = new THREE.Mesh(vesselGeo, accentMat);
    group.add(intactVessel);

    const ringGeo = new THREE.RingGeometry(0.12, 0.16, 24);
    ringGeo.rotateX(-Math.PI * 0.5);
    shockRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff4858, side: THREE.DoubleSide, transparent: true, opacity: 0 }));
    shockRing.position.y = 0.89;
    group.add(shockRing);

    const table = getShatterTable(initialProp.shardCount ?? 38, initialProp.impulse ?? 3.8);
    shardMeshes = Array.from({ length: table.frames.length }, (_, i) => {
      const geo = new THREE.TetrahedronGeometry(table.radii[i], 0);
      geo.scale(table.scales[i * 3], table.scales[i * 3 + 1], table.scales[i * 3 + 2]);
      const m = new THREE.Mesh(geo, accentMat);
      group.add(m);
      return m;
    });
  } else if (initialProp.kind === 'DOORWAY_PORTAL') {
    const left = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.25, 0.18), darkMat);
    left.position.set(-0.56, 1.125, 0);
    const right = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.25, 0.18), darkMat);
    right.position.set(0.56, 1.125, 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.18, 0.18), darkMat);
    top.position.set(0, 2.2, 0);
    const portal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.96, 2.12),
      new THREE.MeshBasicMaterial({ color: toCssHex(initialProp.accentHex ?? '3ce8ff'), transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
    );
    portal.position.set(0, 1.06, -0.04);
    group.add(left, right, top, portal);
  } else {
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.74, 0.6), darkMat);
    desk.position.set(0, 0.37, 0);
    const crt = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.34), accentMat);
    crt.position.set(0, 0.94, 0);
    group.add(desk, crt);
  }

  const update = (prop: StagePropSpec, t: number): void => {
    const st = evaluatePropState(prop, t);
    group.position.set(st.position[0], st.position[1], st.position[2]);
    accentMat.color.set(toCssHex(st.accentHex));
    if (prop.kind === 'SHATTER_VESSEL' && intactVessel && shockRing) {
      intactVessel.visible = st.intact;
      intactVessel.position.x = st.tremorOffsetX;
      shockRing.visible = st.shockRingAlpha > 0.01;
      shockRing.scale.set(st.shockRingScale, st.shockRingScale, 1);
      (shockRing.material as THREE.MeshBasicMaterial).opacity = st.shockRingAlpha;
      for (let i = 0; i < shardMeshes.length; i++) {
        const m = shardMeshes[i];
        const sh = st.shards[i];
        if (!sh) {
          m.visible = false;
          continue;
        }
        m.visible = true;
        // Shard state carries world pos; convert back to local prop group space
        m.position.set(sh.pos[0] - st.position[0], sh.pos[1] - st.position[1], sh.pos[2] - st.position[2]);
        m.rotation.set(sh.rot[0], sh.rot[1], sh.rot[2]);
      }
    }
  };

  return { group, update };
}
