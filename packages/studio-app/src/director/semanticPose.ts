/**
 * Semantic Pose DSL (`semanticPose.ts`) for Frontier-Model Authoring.
 *
 * Lets agents specify character motion using anatomical pose angles (`spineLeanDeg`,
 * `spineTwistDeg`, `headYawDeg`, `leftArmPitchDeg`, `rightArmPitchDeg`, `leftElbowBendDeg`,
 * `rightElbowBendDeg`, `leftLegStrideDeg`, `rightLegStrideDeg`, `kneeBendDeg`, `smear`, `hit`)
 * instead of hand-computing 10-bone quaternion arrays—and validates the compiled `MotionClip`.
 */
import {
  BASE_TICK_MS,
  DEG2RAD,
  MotionClip,
  assertValid,
  qFromAxisAngle,
  qMakeContinuous,
  qMul,
  type Quat,
  type RigPreset,
} from '@sakugra/contracts';

export interface SemanticKeySpec {
  /** Normalized phase `[0..1)` or explicit tick offset. */
  phase: number;
  relDuration?: number;
  rootTexels?: [number, number, number];
  spineLeanDeg?: number;
  spineTwistDeg?: number;
  headYawDeg?: number;
  headPitchDeg?: number;
  leftArmPitchDeg?: number;
  leftArmRollDeg?: number;
  leftElbowBendDeg?: number;
  rightArmPitchDeg?: number;
  rightArmRollDeg?: number;
  rightElbowBendDeg?: number;
  leftLegStrideDeg?: number;
  leftKneeBendDeg?: number;
  rightLegStrideDeg?: number;
  rightKneeBendDeg?: number;
  contactL?: boolean;
  contactR?: boolean;
  hit?: boolean;
  smear?: boolean;
}

export interface SemanticClipDoc {
  id: string;
  durationMs?: number;
  periodic?: boolean;
  cell?: [number, number];
  keys: SemanticKeySpec[];
}

const SEMANTIC_BONES = [
  'Spine',
  'Head',
  'LeftUpperArm',
  'LeftLowerArm',
  'RightUpperArm',
  'RightLowerArm',
  'LeftUpperLeg',
  'LeftLowerLeg',
  'RightUpperLeg',
  'RightLowerLeg',
] as const;

export function compileSemanticClip(doc: SemanticClipDoc, preset?: RigPreset): MotionClip {
  if (!doc.keys || doc.keys.length === 0) throw new Error('SemanticClipDoc requires at least 1 key');
  const rawPeriodMs = Math.max(BASE_TICK_MS * doc.keys.length, doc.durationMs ?? 600);
  const totalTicks = Math.max(doc.keys.length, Math.round(rawPeriodMs / BASE_TICK_MS));
  const periodMs = totalTicks * BASE_TICK_MS;
  const cell: [number, number] = doc.cell ? [doc.cell[0], doc.cell[1]] : preset ? [preset.cell[0], preset.cell[1]] : [96, 96];

  const X: [number, number, number] = [1, 0, 0];
  const Y: [number, number, number] = [0, 1, 0];
  const Z: [number, number, number] = [0, 0, 1];
  const rad = (deg = 0): number => deg * DEG2RAD;

  // Filter to bones present on this skeleton (fallback for minimal skeletons like capsule_man)
  const skelNames = preset ? new Set(preset.skeleton.bones.map((b) => b.name)) : null;
  const activeBones = skelNames ? SEMANTIC_BONES.filter((b) => skelNames.has(b)) : [...SEMANTIC_BONES];

  const sorted = [...doc.keys].sort((a, b) => a.phase - b.phase);
  const usedTicks = new Set<number>();
  const keyTicks = sorted.map((k, idx) => {
    let tk = Math.max(0, Math.min(totalTicks - 1, Math.round(k.phase * totalTicks)));
    while (usedTicks.has(tk) && tk < totalTicks - 1) tk++;
    if (usedTicks.has(tk)) tk = idx;
    usedTicks.add(tk);
    return tk;
  });

  const rows: Quat[][] = sorted.map((k) => {
    const map: Record<string, Quat> = {
      Spine: qMul(qFromAxisAngle(Y, rad(k.spineTwistDeg)), qFromAxisAngle(X, rad(k.spineLeanDeg))),
      Head: qMul(qFromAxisAngle(Y, rad(k.headYawDeg)), qFromAxisAngle(X, rad(k.headPitchDeg))),
      LeftUpperArm: qMul(qFromAxisAngle(X, rad(k.leftArmPitchDeg)), qFromAxisAngle(Z, rad(k.leftArmRollDeg))),
      LeftLowerArm: qFromAxisAngle(X, rad(k.leftElbowBendDeg)),
      RightUpperArm: qMul(qFromAxisAngle(X, rad(k.rightArmPitchDeg)), qFromAxisAngle(Z, rad(k.rightArmRollDeg))),
      RightLowerArm: qFromAxisAngle(X, rad(k.rightElbowBendDeg)),
      LeftUpperLeg: qFromAxisAngle(X, rad(k.leftLegStrideDeg)),
      LeftLowerLeg: qFromAxisAngle(X, -Math.abs(rad(k.leftKneeBendDeg))),
      RightUpperLeg: qFromAxisAngle(X, rad(k.rightLegStrideDeg)),
      RightLowerLeg: qFromAxisAngle(X, -Math.abs(rad(k.rightKneeBendDeg))),
    };
    return activeBones.map((b) => map[b]);
  });

  const continuous = activeBones.map((_, bIdx) => qMakeContinuous(rows.map((r) => r[bIdx])));

  const clip: MotionClip = {
    id: doc.id,
    fps: Math.max(1, Math.round((1000 * sorted.length) / periodMs)),
    base_tick_ms: BASE_TICK_MS,
    periodic: doc.periodic ?? true,
    period_ms: periodMs,
    nominal_velocity: [0, 0, 0],
    view_bias: 0,
    cell,
    bones: activeBones,
    keys: sorted.map((k, idx) => ({
      t_ms: keyTicks[idx] * BASE_TICK_MS,
      rel_duration: k.relDuration ?? 1,
      root_texels: k.rootTexels ?? [0, 0, 0],
      rot: continuous.map((b) => b[idx]),
      flags: {
        contact_l: k.contactL ?? true,
        contact_r: k.contactR ?? true,
        hit: k.hit ?? false,
        smear: k.smear ?? false,
      },
    })),
  };

  assertValid(MotionClip, clip, `SemanticClip(${doc.id})`);
  return clip;
}
