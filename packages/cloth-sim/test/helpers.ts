/** Shared fixtures for the Phase 1 cloth tests: small specs and one-bone tracks. */
import { ClothSpec, OCCLUSION_GROUP, PART_CLASS, assertValid, type PosedRigTrack, type Quat, type Vec3 } from '@sakugra/contracts';
import type { ClothWorld } from '../src/index.ts';

export const MPT = 0.026;

const RENDER = { material_front: 4, material_back: 4, occlusion_group: OCCLUSION_GROUP.cloth, part_class: PART_CLASS.scarf, layer_priority: 5, stroke_width_px: 1, switch_group: 1 };

/** A quiet 5-rung ladder: no wind, no aero unless a test turns them on. */
export function ladder(over: Partial<ClothSpec> = {}): ClothSpec {
  const s: ClothSpec = {
    id: 'ladder',
    topology: 'ladder',
    rows: 5,
    cols: 2,
    anchor: { bone: 'Spine', points: [[-0.035, 0, 0], [0.035, 0, 0]] },
    seg_len_m: 0.07,
    particle_mass: 0.02,
    stretch_k: 400,
    bend_k: 30,
    damping: 4,
    twist_limit_deg: 35,
    tether_ratio: 1.08,
    gravity: [0, -9.81, 0],
    rest_hang: { dir: [0, -1, 0], k: 0 },
    aero: { drag: 0, lift: 0 },
    wind: { base: [0, 0, 0], curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 },
    collision: { margin_texels: 0.5, friction: 0.2 },
    render: { ...RENDER },
    ...over,
  };
  assertValid(ClothSpec, s, 'test ladder');
  return s;
}

export function chain(rows: number, over: Partial<ClothSpec> = {}): ClothSpec {
  return ladder({ id: 'chain', topology: 'chain', rows, cols: 1, anchor: { bone: 'Spine', points: [[0, 0, 0]] }, ...over });
}

export function grid(rows: number, cols: number, over: Partial<ClothSpec> = {}): ClothSpec {
  const points: Vec3[] = [];
  for (let c = 0; c < cols; c++) points.push([(c - (cols - 1) / 2) * 0.07, 0, 0]);
  return ladder({ id: 'grid', topology: 'grid', rows, cols, anchor: { bone: 'Spine', points }, ...over });
}

export interface TrackOptions {
  n?: number;
  tick_ms?: number;
  periodic?: boolean;
  /** Bone position for a phase in turns (0..1) and the tick index. Default: fixed at [0, 1.3, 0]. */
  pos?: (phase: number, tick: number) => Vec3;
  rot?: (phase: number, tick: number) => Quat;
  capsules?: PosedRigTrack['capsules'];
  nominal_velocity?: Vec3;
  keys?: number[];
}

/** A one-bone track ('Spine'). */
export function boneTrack(o: TrackOptions = {}): PosedRigTrack {
  const n = o.n ?? 120;
  const tick = o.tick_ms ?? 5;
  const pos = new Float64Array(n * 3);
  const rot = new Float64Array(n * 4);
  for (let t = 0; t < n; t++) {
    const p = o.pos ? o.pos(t / n, t) : ([0, 1.3, 0] as Vec3);
    const q = o.rot ? o.rot(t / n, t) : ([0, 0, 0, 1] as Quat);
    pos.set(p, t * 3);
    rot.set(q, t * 4);
  }
  return {
    clip_id: 'test',
    preset_id: 'one_bone',
    periodic: o.periodic ?? true,
    period_ms: n * tick,
    tick_ms: tick,
    n_ticks: n,
    bones: ['Spine'],
    pos,
    rot,
    key_ticks: o.keys ?? [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4)],
    nominal_velocity: o.nominal_velocity ?? [0, 0, 0],
    capsules: o.capsules ?? [],
  };
}

/** A track of several named bones, each with its own path. */
export function multiTrack(bones: Record<string, { pos?: (phase: number, tick: number) => Vec3; rot?: (phase: number, tick: number) => Quat }>, o: Omit<TrackOptions, 'pos' | 'rot'> = {}): PosedRigTrack {
  const names = Object.keys(bones);
  const base = boneTrack(o);
  const n = base.n_ticks;
  const pos = new Float64Array(n * names.length * 3);
  const rot = new Float64Array(n * names.length * 4);
  for (let t = 0; t < n; t++) {
    names.forEach((name, b) => {
      const d = bones[name];
      pos.set(d.pos ? d.pos(t / n, t) : [0, 1.3, 0], (t * names.length + b) * 3);
      rot.set(d.rot ? d.rot(t / n, t) : [0, 0, 0, 1], (t * names.length + b) * 4);
    });
  }
  return { ...base, bones: names, pos, rot };
}

export const TAU = 2 * Math.PI;
export const yaw = (a: number): Quat => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];

/** Advance a world by whole ticks starting at tick `from`; `each` runs after every substep. */
export function runTicks(world: ClothWorld, nTicks: number, ticks: number, from = 0, each?: (k: number) => void): void {
  const S = world.plan.substeps;
  for (let t = from; t < from + ticks; t++) {
    world.sampleWind(t % nTicks);
    for (let s = 0; s < S; s++) {
      world.step(t * S + s);
      if (each) each(t * S + s + 1);
    }
  }
}

export const P = (x: Float64Array, i: number): Vec3 => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]];
export const dist = (x: Float64Array, a: number, b: number): number => Math.hypot(x[a * 3] - x[b * 3], x[a * 3 + 1] - x[b * 3 + 1], x[a * 3 + 2] - x[b * 3 + 2]);

/** Source text with comments and string literals removed (for scans of what the code does). */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}
