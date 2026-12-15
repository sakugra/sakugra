import { describe, expect, it } from 'vitest';
import { ANCHOR, DEG2RAD, FrameSceneBuilder, PosedRigTrack, RigPreset, WeaponSpec, hashFrameScene, qFromAxisAngle, validate, validateFrameScene, type MotionClip, type Quat } from '@sakugra/contracts';
import { appendAnchors, appendBody, appendWeapon, boneXf, capsuleManPreset, measureLimbRings, poseTrack, restClip, toWorld, tracerBlade } from '../src/index.ts';

const preset = capsuleManPreset();
const I: Quat = [0, 0, 0, 1];
const rx = (deg: number): Quat => qFromAxisAngle([1, 0, 0], deg * DEG2RAD);

/** A clip from sparse per-key bone rotations, keys spread evenly over the period. */
function clip(keys: Record<string, Quat>[], period_ms = 600, periodic = true): MotionClip {
  const bones = [...new Set(keys.flatMap((k) => Object.keys(k)))];
  return {
    id: 'test_clip',
    fps: (1000 * keys.length) / period_ms,
    base_tick_ms: 5,
    periodic,
    period_ms,
    nominal_velocity: [0, 0, 0],
    view_bias: 0,
    cell: [96, 96],
    bones,
    keys: keys.map((k, i) => ({ t_ms: Math.round((i * period_ms) / keys.length / 5) * 5, rel_duration: 1, root_texels: [0, 0, 0], rot: bones.map((b) => k[b] ?? I), flags: { contact_l: true, contact_r: true, hit: false, smear: false } })),
  };
}
const rest = poseTrack(preset, restClip(clip([{ Spine: I }])));

describe('Capsule-Man preset and FK', () => {
  it('is a valid RigPreset and poses to a valid PosedRigTrack', () => {
    expect(validate(RigPreset, preset)).toEqual([]);
    expect(validate(WeaponSpec, tracerBlade())).toEqual([]);
    expect(validate(PosedRigTrack, rest)).toEqual([]);
  });

  it('rest pose follows the world convention: +Y up, +X is the character\'s left, feet on the ground', () => {
    const p = (b: string): number[] => boneXf(rest, 0, b).pos;
    expect(p('Head')[1]).toBeGreaterThan(p('Spine')[1]);
    expect(p('Spine')[1]).toBeGreaterThan(p('Hips')[1]);
    expect(p('LeftUpperArm')[0]).toBeGreaterThan(0);
    expect(p('RightUpperArm')[0]).toBeCloseTo(-p('LeftUpperArm')[0], 12);
    const foot = toWorld(boneXf(rest, 0, 'LeftLowerLeg'), [0, 0.46, 0]);
    expect(Math.abs(foot[1])).toBeLessThan(0.02);
    expect(foot[0]).toBeGreaterThan(0);
  });

  it('positive local-X rotation swings a limb forward (+Z); knees bend back, elbows bend forward', () => {
    const swing = poseTrack(preset, clip([{ LeftUpperLeg: rx(40), RightUpperArm: rx(40) }], 600, false));
    expect(boneXf(swing, 0, 'LeftLowerLeg').pos[2]).toBeGreaterThan(0.25);
    expect(boneXf(swing, 0, 'RightLowerArm').pos[2]).toBeGreaterThan(0.15);
    const bend = poseTrack(preset, clip([{ LeftLowerLeg: rx(-90), RightLowerArm: rx(90) }], 600, false));
    expect(toWorld(boneXf(bend, 0, 'LeftLowerLeg'), [0, 0.46, 0])[2]).toBeLessThan(-0.4);
    expect(toWorld(boneXf(bend, 0, 'RightLowerArm'), [0, 0.3, 0])[2]).toBeGreaterThan(0.25);
  });

  it('a periodic clip closes: the last tick steps into tick 0 no faster than any other step (C1 loop)', () => {
    const t = poseTrack(preset, clip([{ LeftUpperLeg: rx(35), RightUpperLeg: rx(-25) }, { LeftUpperLeg: rx(-25), RightUpperLeg: rx(35) }, { LeftUpperLeg: rx(10), RightUpperLeg: rx(5) }]));
    const nb = t.bones.length;
    const step = (a: number, b: number): number => {
      let m = 0;
      for (let i = 0; i < nb * 3; i++) m = Math.max(m, Math.abs(t.pos[a * nb * 3 + i] - t.pos[b * nb * 3 + i]));
      return m;
    };
    let worst = 0;
    for (let k = 0; k + 1 < t.n_ticks; k++) worst = Math.max(worst, step(k, k + 1));
    expect(worst).toBeGreaterThan(0);
    expect(step(t.n_ticks - 1, 0)).toBeLessThanOrEqual(worst * 1.0001);
    // and the keys are hit exactly
    expect(boneXf(t, t.key_ticks[1], 'LeftLowerLeg').pos[2]).toBeLessThan(0);
  });
});

describe('welded lofts keep their width through extreme bends (gate 4 source)', () => {
  it.each([30, 60, 90, 120, 140, 150])('elbows and knees bent %d degrees keep every span at or above 85 percent of rest width', (deg) => {
    const t = poseTrack(preset, clip([{ RightLowerArm: rx(deg), LeftLowerArm: rx(deg), LeftLowerLeg: rx(-deg), RightLowerLeg: rx(-deg) }], 600, false));
    const rings = measureLimbRings(preset, t, rest);
    expect(rings.length).toBeGreaterThan(20);
    const worst = Math.min(...rings.map((r) => r.min_width_m / r.rest_width_m));
    expect(worst).toBeGreaterThanOrEqual(0.85);
    // a loft straight across the joint would thin to cos(deg / 2): 0.71 at 90, 0.50 at 120, 0.34 at 140
    expect(worst).toBeGreaterThan(Math.cos((deg * Math.PI) / 360) + (deg >= 90 ? 0.1 : 0));
  });

  it('measures width honestly: the rest pose is exactly 100%', () => {
    for (const r of measureLimbRings(preset, rest, rest)) expect(r.min_width_m / r.rest_width_m).toBeCloseTo(1, 12);
  });
});

describe('FrameScene emission', () => {
  const t = poseTrack(preset, clip([{ LeftUpperLeg: rx(20) }, { LeftUpperLeg: rx(-20) }]));
  const build = (tick: number) => {
    const b = new FrameSceneBuilder(0, tick * t.tick_ms);
    appendBody(b, preset, t, tick);
    appendWeapon(b, tracerBlade(), t, tick, 100);
    appendAnchors(b, preset, t, tick);
    return b.finish();
  };

  it('emits a valid, deterministic scene with body tubes, one blade stroke, one emission and the gameplay anchors', () => {
    const s = build(0);
    expect(validateFrameScene(s)).toEqual([]);
    expect(hashFrameScene(build(0))).toBe(hashFrameScene(s));
    expect(hashFrameScene(build(30))).not.toBe(hashFrameScene(s));
    expect(s.indices.length / 3).toBeGreaterThan(400);
    expect(new Set(s.triPartId).size).toBe(preset.tubes.length);
    expect(s.strokeWidthPx.length).toBe(1);
    expect(s.emissionKind.length).toBe(1);
    const ids = [...s.anchorId];
    for (const a of [ANCHOR.root, ANCHOR.head_top, ANCHOR.hand_r, ANCHOR.hand_l, ANCHOR.foot_l, ANCHOR.foot_r, ANCHOR.weapon_tip, ANCHOR.hurtbox]) expect(ids).toContain(a);
  });
});
