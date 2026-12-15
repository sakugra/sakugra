/**
 * The sanctuary: a floating octagonal island, a stepped dais and pedestal for the
 * standard-bearer statue, three armillary rings, a gonfalon mast, and four crystal obelisks
 * that are pre-fractured into rigid hexahedral shards. All geometry is seeded and analytic.
 */
import { DEG2RAD, TAU, Xoshiro128, cos, qFromAxisAngle, qMul, qRotate, sin, type Quat, type Vec3 } from '@sakugra/contracts';
import { PART, box, hexa, octa, prism, ringBand, type Mesh, type Surf } from './mesh.ts';

/** The rig-core figure lives in its own metre space; it is placed in the diorama as p * FIG_SCALE + FIG_BASE. */
export const FIG_SCALE = 1.7;
export const FIG_BASE: Vec3 = [0, 0.95, 0];

export const ISLAND_R = 3.3;
export const RING_CENTRE: Vec3 = [0, 2.62, 0];
export const RINGS = [
  { R: 1.92, tilt: 18 * DEG2RAD, base: 0.012 },
  { R: 2.1, tilt: 40 * DEG2RAD, base: -0.008 },
  { R: 2.28, tilt: 58 * DEG2RAD, base: 0.005 },
] as const;
export const PROP_XZ: readonly (readonly [number, number])[] = [[2.05, 2.05], [-2.05, 2.05], [-2.05, -2.05], [2.05, -2.05]];
export const MAST = { x: -2.85, z: -0.5, top: 3.78, barY: 3.6, barZ0: -0.42, barZ1: 0.33 } as const;
export const BANNER_COLS = 6;

const STONE: Surf = { part: PART.stone, albedo: 0xbdb6a8 };
const STONE_PALE: Surf = { part: PART.stone, albedo: 0xdcd6c8 };
const STONE_DARK: Surf = { part: PART.stone, albedo: 0x70695e };
const WOOD: Surf = { part: PART.mast, albedo: 0x5a4632 };
const BRONZE: Surf = { part: PART.ring, albedo: 0xb48c4c };

/** Walkable height under (x, z); -Infinity past the island rim (shards fall into the void). */
export function groundAt(x: number, z: number): number {
  const r2 = x * x + z * z;
  if (r2 < 1.55 * 1.55) return 0.36;
  if (r2 < 2.0 * 2.0) return 0.24;
  if (r2 < 2.45 * 2.45) return 0.12;
  if (r2 < ISLAND_R * ISLAND_R) return 0;
  return -Infinity;
}

export function buildStatic(m: Mesh, seed: number): void {
  const ph = TAU / 16;
  prism(m, 0, 0, -0.45, 0, ISLAND_R, ISLAND_R, 8, STONE, ph);
  prism(m, 0, 0, -1.45, -0.45, 1.35, 3.05, 8, STONE_DARK, ph);
  prism(m, 0, 0, -2.0, -1.45, 0.35, 1.35, 8, STONE_DARK, ph);
  prism(m, 0, 0, 0, 0.12, 2.45, 2.45, 12, STONE_PALE);
  prism(m, 0, 0, 0.12, 0.24, 2.0, 2.0, 12, STONE);
  prism(m, 0, 0, 0.24, 0.36, 1.55, 1.55, 12, STONE_PALE);
  prism(m, 0, 0, 0.36, FIG_BASE[1], 0.5, 0.4, 10, STONE);
  // Twelve hour stones on the outer step and four bollards on the middle one.
  for (let i = 0; i < 12; i++) {
    const a = (TAU * i) / 12 + TAU / 24;
    box(m, cos(a) * 2.24, 0.165, sin(a) * 2.24, 0.07, 0.045, 0.07, STONE_DARK);
  }
  for (let i = 0; i < 4; i++) {
    const a = (TAU * i) / 4;
    prism(m, cos(a) * 1.78, sin(a) * 1.78, 0.24, 0.62, 0.075, 0.055, 6, STONE_DARK);
  }
  for (const [x, z] of PROP_XZ) box(m, x, 0.1, z, 0.3, 0.1, 0.3, STONE_PALE);
  // Gonfalon mast, foot block and crossbar.
  box(m, MAST.x, 0.08, MAST.z, 0.16, 0.08, 0.16, STONE_DARK);
  prism(m, MAST.x, MAST.z, 0.16, MAST.top, 0.05, 0.04, 6, WOOD);
  box(m, MAST.x, MAST.barY, (MAST.barZ0 + MAST.barZ1) / 2, 0.035, 0.035, (MAST.barZ1 - MAST.barZ0) / 2 + 0.07, WOOD);
  octa(m, [MAST.x, MAST.top + 0.08, MAST.z], 0.07, BRONZE);
  // Seeded rubble on the open ground between the dais and the rim.
  const rng = new Xoshiro128(seed ^ 0x51ab);
  for (let i = 0; i < 14; i++) {
    const a = rng.range(0, TAU);
    const r = rng.range(2.6, 3.05);
    const x = cos(a) * r;
    const z = sin(a) * r;
    const h = rng.range(0.04, 0.11);
    let clear = (x - MAST.x) * (x - MAST.x) + (z - MAST.z) * (z - MAST.z) > 0.2;
    for (const [px, pz] of PROP_XZ) if ((x - px) * (x - px) + (z - pz) * (z - pz) < 0.3) clear = false;
    if (clear) box(m, x, h, z, rng.range(0.06, 0.14), h, rng.range(0.06, 0.14), STONE_DARK);
  }
}

/** Ring orientation: spin about the world vertical, then the ring's own fixed tilt (plus foley shiver). */
export function ringQuat(k: number, angle: number, shiver: number): Quat {
  return qMul(qFromAxisAngle([0, 1, 0], angle), qFromAxisAngle([1, 0, 0], RINGS[k].tilt + shiver));
}

export function buildRings(m: Mesh, angles: readonly number[], shiver: readonly number[], jewelEmit: number): void {
  for (let k = 0; k < RINGS.length; k++) {
    const q = ringQuat(k, angles[k], shiver[k]);
    ringBand(m, RINGS[k].R, 0.055, 0.03, 40, q, RING_CENTRE, BRONZE);
    for (let j = 0; j < 2; j++) {
      const a = j * (TAU / 2) + k * 1.1;
      const p = qRotate(q, [cos(a) * RINGS[k].R, 0, sin(a) * RINGS[k].R]);
      octa(m, [p[0] + RING_CENTRE[0], p[1] + RING_CENTRE[1], p[2] + RING_CENTRE[2]], 0.085, { part: PART.ring, albedo: 0xf2e6b8, emit: jewelEmit });
    }
  }
}

export interface ShardDef {
  prop: number;
  /** Eight corners relative to the shard centroid. */
  corners: Vec3[];
  /** Centroid at rest, world space. */
  rest: Vec3;
  /** Bounding radius used for the ground contact. */
  radius: number;
  tip: boolean;
}

export const SHARDS_PER_PROP = 24;

/** Each obelisk: 5 shaft bands and a tip band, each cut into four quadrants along jittered planes. */
export function buildShards(seed: number): ShardDef[] {
  const out: ShardDef[] = [];
  const rng = new Xoshiro128(seed ^ 0x0be1);
  for (let p = 0; p < PROP_XZ.length; p++) {
    const [ox, oz] = PROP_XZ[p];
    const ys = [0.2];
    for (let b = 1; b <= 5; b++) ys.push(0.2 + b * 0.3 + (b < 5 ? rng.range(-0.06, 0.06) : 0));
    ys.push(2.02);
    const half = (y: number): number => (y <= 1.7 ? 0.21 - ((y - 0.2) / 1.5) * 0.08 : 0.13 * (1 - (y - 1.7) / 0.32) + 0.004);
    const jx: number[] = [];
    const jz: number[] = [];
    for (let i = 0; i < ys.length; i++) {
      const w = half(ys[i]) * 0.3;
      jx.push(rng.range(-w, w));
      jz.push(rng.range(-w, w));
    }
    for (let b = 0; b + 1 < ys.length; b++) {
      for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) {
        const ring = (i: number): Vec3[] => {
          const w = half(ys[i]);
          return [[jx[i], ys[i], jz[i]], [sx * w, ys[i], jz[i]], [sx * w, ys[i], sz * w], [jx[i], ys[i], sz * w]];
        };
        const c = [...ring(b), ...ring(b + 1)];
        const mid: Vec3 = [0, 0, 0];
        for (const v of c) {
          mid[0] += v[0] / 8;
          mid[1] += v[1] / 8;
          mid[2] += v[2] / 8;
        }
        let r = 0;
        const corners = c.map((v): Vec3 => {
          const l: Vec3 = [v[0] - mid[0], v[1] - mid[1], v[2] - mid[2]];
          r = Math.max(r, Math.sqrt(l[0] * l[0] + l[1] * l[1] + l[2] * l[2]));
          return l;
        });
        out.push({ prop: p, corners, rest: [ox + mid[0], mid[1], oz + mid[2]], radius: r * 0.6, tip: b === ys.length - 2 });
      }
    }
  }
  return out;
}

export function shardInto(m: Mesh, d: ShardDef, pos: ArrayLike<number>, q: Quat, glow: number): void {
  const c = d.corners.map((v): Vec3 => {
    const w = qRotate(q, v);
    return [w[0] + pos[0], w[1] + pos[1], w[2] + pos[2]];
  });
  hexa(m, c, d.tip ? { part: PART.crystal, albedo: 0xf4fbff, emit: glow } : { part: PART.crystal, albedo: 0xb9d6e2, emit: glow >> 3 });
}
