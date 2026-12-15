import { qRotate, type SkeletonSpec, type Vec3 } from '@sakugra/contracts';
import {
  analyzeSkeleton, boneTail, captureLandmarks, chooseCycle, conditionLandmarks, detectContacts, extractCycle, fk, fkTrack, lockFeet, resampleLandmarks, solveRig, trackColumns, vAngle,
  type CaptureOptions, type ConditionOptions, type RigTrack, type SkelInfo, type SolverOptions, type TruthClip,
} from '../src/index.ts';

export const TICK = 5;
export const RAD = 180 / Math.PI;

/** Capture -> stage 2 -> tick resample -> stage 3. */
export function solveCapture(clip: TruthClip, target: SkeletonSpec, cap: CaptureOptions = {}, solver: Partial<SolverOptions> = {}, cond: Partial<ConditionOptions> = {}) {
  const track = captureLandmarks(clip, cap);
  const c = conditionLandmarks(track, cond);
  const dense = resampleLandmarks(c.dense, TICK);
  const solved = solveRig(dense, target, solver);
  return { capture: track, cond: c, dense, ...solved };
}

/** World direction of a bone's +Y in the truth clip at time t. */
export function truthDir(clip: TruthClip, t_ms: number, bone: string): Vec3 {
  const s = clip.sample(t_ms);
  const posed = fk(clip.info, (b) => s.pose[b], s.root);
  return qRotate(posed.rot[clip.info.index[bone]], [0, 1, 0]);
}

export interface DirError {
  mean_deg: number;
  max_deg: number;
  per_bone: Record<string, number>;
}

/** Angle between solved and true bone directions, over the given bones and every `step`-th tick. */
export function directionError(clip: TruthClip, start_ms: number, info: SkelInfo, track: RigTrack, bones: string[], step = 4, from = 0, to = track.n): DirError {
  const cols = trackColumns(info, track);
  let sum = 0, count = 0, max = 0;
  const per: Record<string, number> = {};
  const cnt: Record<string, number> = {};
  for (let i = from; i < to; i += step) {
    const posed = fkTrack(info, track, cols, i);
    for (const b of bones) {
      const e = vAngle(qRotate(posed.rot[info.index[b]], [0, 1, 0]), truthDir(clip, start_ms + i * track.tick_ms, b)) * RAD;
      sum += e;
      count++;
      max = Math.max(max, e);
      per[b] = (per[b] ?? 0) + e;
      cnt[b] = (cnt[b] ?? 0) + 1;
    }
  }
  for (const b of bones) per[b] = Math.round((per[b] / cnt[b]) * 100) / 100;
  return { mean_deg: sum / count, max_deg: max, per_bone: per };
}

export const LIMB_BONES = ['LeftUpperArm', 'LeftLowerArm', 'RightUpperArm', 'RightLowerArm', 'LeftUpperLeg', 'LeftLowerLeg', 'RightUpperLeg', 'RightLowerLeg'];
export const TRUNK_BONES = ['Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head'];

export { analyzeSkeleton, boneTail };

/** Stages 2 to 4 on a walk capture: one closed, foot-locked gait cycle. */
export function walkLoop(clip: TruthClip, target: SkeletonSpec, cap: CaptureOptions = {}) {
  const r = solveCapture(clip, target, { duration_ms: 2400, ...cap });
  const open = detectContacts(r.info, r.limbs, r.track);
  const cyc = chooseCycle(open, r.track.n)!;
  const loop = extractCycle(r.track, cyc.start, cyc.n);
  const contacts = detectContacts(r.info, r.limbs, loop);
  const locked = lockFeet(r.info, r.limbs, loop, contacts, { root_depth_axis: r.diagnostics.depth_axis });
  return { info: r.info, limbs: r.limbs, track: locked.track, contacts, cycle: cyc, solver: r.diagnostics };
}

/** Stages 2 to 4 on the slash capture (open clip, both feet planted). */
export function slashTrack(clip: TruthClip, target: SkeletonSpec, cap: CaptureOptions = {}, cond: Partial<ConditionOptions> = { cutoff_hz: 12 }) {
  const r = solveCapture(clip, target, { duration_ms: 900, fps: 60, ...cap }, {}, cond);
  const contacts = detectContacts(r.info, r.limbs, r.track);
  const locked = lockFeet(r.info, r.limbs, r.track, contacts, { root_depth_axis: r.diagnostics.depth_axis });
  return { info: r.info, limbs: r.limbs, track: locked.track, contacts, solver: r.diagnostics };
}
