/**
 * Two-bone IK for the viewport's limb handles. Preview-side maths only: the result is a pair
 * of joint angles, rounded to 0.001 rad, that go into the recipe as key-pose overrides
 * (`ov`). From there on the recipe is as deterministic as with a typed number; nothing in
 * this file reaches a pixel or a hash directly. No DOM imports.
 *
 * The walk channels turn each limb in its parent's sagittal plane (see mocap-bridge
 * `denseToClip`): the first angle swings the upper bone, the second bends the lower one.
 */

export interface PoseData {
  bones: string[];
  /** World joint positions, n_ticks * bones * 3. */
  pos: Float64Array;
  /** World joint rotations (x, y, z, w), n_ticks * bones * 4. */
  rot: Float64Array;
  /** Bone lengths; a bone runs along its local +Y. */
  lengths: number[];
}

export interface IkChain {
  id: string;
  label: string;
  upper: string;
  lower: string;
  /** Bone whose frame the two angles turn in. */
  parent: string;
  /** Dense channels: [swing of the upper bone, bend of the lower bone]. */
  channels: [string, string];
  /** Sign of the bend angle: knees bend negative, elbows positive. */
  bend: -1 | 1;
}

export const IK_CHAINS: IkChain[] = [
  { id: 'leg_l', label: 'left foot', upper: 'LeftUpperLeg', lower: 'LeftLowerLeg', parent: 'Hips', channels: ['hip_l', 'knee_l'], bend: -1 },
  { id: 'leg_r', label: 'right foot', upper: 'RightUpperLeg', lower: 'RightLowerLeg', parent: 'Hips', channels: ['hip_r', 'knee_r'], bend: -1 },
  { id: 'arm_l', label: 'left hand', upper: 'LeftUpperArm', lower: 'LeftLowerArm', parent: 'Spine', channels: ['shoulder_l', 'elbow_l'], bend: 1 },
  { id: 'arm_r', label: 'right hand', upper: 'RightUpperArm', lower: 'RightLowerArm', parent: 'Spine', channels: ['shoulder_r', 'elbow_r'], bend: 1 },
];

export type V3 = [number, number, number];

function rotate(q: ArrayLike<number>, o: number, v: V3, inverse = false): V3 {
  const s = inverse ? -1 : 1;
  const x = q[o] * s;
  const y = q[o + 1] * s;
  const z = q[o + 2] * s;
  const w = q[o + 3];
  // v + 2 * cross(q.xyz, cross(q.xyz, v) + w * v)
  const cx = y * v[2] - z * v[1] + w * v[0];
  const cy = z * v[0] - x * v[2] + w * v[1];
  const cz = x * v[1] - y * v[0] + w * v[2];
  return [v[0] + 2 * (y * cz - z * cy), v[1] + 2 * (z * cx - x * cz), v[2] + 2 * (x * cy - y * cx)];
}

function bone(pose: PoseData, name: string): number {
  const i = pose.bones.indexOf(name);
  if (i < 0) throw new Error(`the skeleton has no bone "${name}"`);
  return i;
}

/** World position of a joint at a tick. */
export function jointAt(pose: PoseData, tick: number, name: string): V3 {
  const o = (tick * pose.bones.length + bone(pose, name)) * 3;
  return [pose.pos[o], pose.pos[o + 1], pose.pos[o + 2]];
}

/** World position of the far end of a bone at a tick (the hand or foot end of a lower limb bone). */
export function tipAt(pose: PoseData, tick: number, name: string): V3 {
  const b = bone(pose, name);
  const p = jointAt(pose, tick, name);
  const d = rotate(pose.rot, (tick * pose.bones.length + b) * 4, [0, pose.lengths[b], 0]);
  return [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
}

export interface IkSolution {
  /** [swing, bend] in radians, rounded to 0.001. */
  angles: [number, number];
  /** False when the target was out of reach and the limb was stretched toward it instead. */
  reached: boolean;
  /** Where the limb end lands, in world space, by the same model the solve used. */
  tip: V3;
}

/** The limb end in the parent's frame, relative to the upper joint. `side` is the sign convention found by `chainFrame`. */
function model(l1: number, l2: number, a: number, b: number, side: number): V3 {
  return [0, -l1 * Math.cos(a) - l2 * Math.cos(a + b), side * (l1 * Math.sin(a) + l2 * Math.sin(a + b))];
}

/**
 * Solve one limb for a world-space target at one tick. `current` holds the two channel
 * values that produced the pose in `pose` at that tick; they fix the sign convention, so no
 * assumption about the rig's rotation order is baked in here.
 */
export function solveChain(pose: PoseData, chain: IkChain, tick: number, target: V3, current: [number, number]): IkSolution {
  const n = pose.bones.length;
  const up = bone(pose, chain.upper);
  const lo = bone(pose, chain.lower);
  const parentRot = (tick * n + bone(pose, chain.parent)) * 4;
  const root = jointAt(pose, tick, chain.upper);
  const l1 = pose.lengths[up];
  const l2 = pose.lengths[lo];
  const toLocal = (p: V3): V3 => rotate(pose.rot, parentRot, [p[0] - root[0], p[1] - root[1], p[2] - root[2]], true);
  const tipNow = toLocal(tipAt(pose, tick, chain.lower));
  const err = (side: number): number => {
    const m = model(l1, l2, current[0], current[1], side);
    return Math.hypot(m[1] - tipNow[1], m[2] - tipNow[2]);
  };
  const side = err(1) <= err(-1) ? 1 : -1;
  const t = toLocal(target);
  // in the sagittal plane of the parent: u along the swing direction, v down the limb
  const u = side * t[2];
  const v = -t[1];
  const dist = Math.hypot(u, v);
  const lo2 = Math.abs(l1 - l2) + 1e-4;
  const hi2 = l1 + l2 - 1e-4;
  const r = Math.min(hi2, Math.max(lo2, dist));
  const cosB = Math.min(1, Math.max(-1, (r * r - l1 * l1 - l2 * l2) / (2 * l1 * l2)));
  const b = chain.bend * Math.acos(cosB);
  const a = Math.atan2(u, v) - Math.atan2(l2 * Math.sin(b), l1 + l2 * Math.cos(b));
  const angles: [number, number] = [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000];
  const local = model(l1, l2, angles[0], angles[1], side);
  // keep the tip's sideways offset in the parent frame (the limb does not swing sideways)
  local[0] = tipNow[0];
  const w = rotate(pose.rot, parentRot, local);
  return { angles, reached: Math.abs(dist - r) < 1e-3, tip: [w[0] + root[0], w[1] + root[1], w[2] + root[2]] };
}
