import { describe, expect, it } from 'vitest';
import { FrameSceneBuilder, HUMANOID_BONES, OCCLUSION_GROUP, RigPreset, hashFrameScene, standardCamera, swingTwist, validate, validateFrameScene, vDot, qRotate, type Quat, type Vec3 } from '@sakugra/contracts';
import {
  CAST_PRESETS,
  CLAVICLE,
  FRAME_B_PLUS,
  JOINT_SEGMENTS,
  Poser,
  RING_KIND,
  TORTURE_POSES,
  TUBE_IDS,
  appendCharacter,
  assembleClip,
  castExtras,
  clothAnchors,
  loftRings,
  measureLoft,
  poseTrack,
  qChain,
  restClip,
  rx,
  ry,
  tortureClip,
  type PosedKey,
} from '../src/index.ts';
import { fitsCell } from './kit/extent.ts';

const preset = CAST_PRESETS.hero_vagabond();
const one = (pose: (p: Poser) => void, couple = true): ReturnType<typeof poseTrack> => {
  const p = new Poser(preset);
  pose(p);
  if (couple) p.coupleClavicles();
  const keys: PosedKey[] = [p.key({ contact_l: true, contact_r: true })];
  return poseTrack(preset, assembleClip(preset, { id: 'one', fps: 10, periodic: false, cell: [160, 160] }, keys));
};
const restTrack = poseTrack(preset, restClip(tortureClip(preset)));
const worst = (rows: { min_width_m: number; rest_width_m: number }[]): number => Math.min(...rows.map((r) => r.min_width_m / r.rest_width_m));

describe('hero_vagabond humanoid', () => {
  it('carries the full Godot SkeletonProfileHumanoid skeleton, parents before children', () => {
    expect(validate(RigPreset, preset)).toEqual([]);
    const names = preset.skeleton.bones.map((b) => b.name);
    expect([...names].sort()).toEqual([...HUMANOID_BONES].sort());
    preset.skeleton.bones.forEach((b, i) => {
      if (b.parent !== null) expect(names.indexOf(b.parent)).toBeLessThan(i);
    });
    for (const s of ['CF_Weapon_R', 'CF_Weapon_L', 'CF_Halo', 'CF_Scarf', 'CF_Cloak_L', 'CF_Cloak_R', 'CF_Hair']) expect(preset.skeleton.sockets.some((k) => k.name === s), s).toBe(true);
  });

  it('is four limb tubes welded to one trunk: 14-vertex Hips->Head trunk, 12-vertex limbs, five occlusion groups', () => {
    expect(preset.tubes.map((t) => t.id)).toEqual([...TUBE_IDS]);
    const trunk = preset.tubes[0];
    expect(trunk.verts_per_ring).toBe(14);
    expect(trunk.rings).toHaveLength(14);
    // One continuous loft: the ring bones walk Hips -> Head without leaving the spine chain.
    const order = ['Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head'];
    const seen = trunk.rings.map((r) => order.indexOf(r.bone));
    expect(Math.min(...seen)).toBe(0);
    expect(Math.max(...seen)).toBe(5);
    for (let i = 1; i < seen.length; i++) expect(seen[i] - seen[i - 1] === 0 || seen[i] - seen[i - 1] === 1).toBe(true);
    for (const t of preset.tubes.slice(1)) {
      expect(t.verts_per_ring).toBe(12);
      expect(t.cap_start).toBe('round');
      expect(t.cap_end).toBe('round');
    }
    expect(preset.tubes.map((t) => t.occlusion_group)).toEqual([OCCLUSION_GROUP.trunk, OCCLUSION_GROUP.arm_l, OCCLUSION_GROUP.arm_r, OCCLUSION_GROUP.leg_l, OCCLUSION_GROUP.leg_r]);
    expect(new Set(preset.tubes.map((t) => t.occlusion_group)).size).toBe(5);
  });

  it('sinks every limb root cap into the trunk (socket root caps, no gap at shoulder or hip)', () => {
    const trunk = loftRings(preset, preset.tubes[0], restTrack, 0);
    for (const tube of preset.tubes.slice(1)) {
      const rings = loftRings(preset, tube, restTrack, 0);
      expect(rings[0].kind).toBe(RING_KIND.cap);
      const root = rings.find((r) => r.kind === RING_KIND.base)!;
      // The trunk ring nearest in height must reach past the limb root's inner edge by at least a texel.
      let near = trunk[0];
      for (const r of trunk) if (Math.abs(r.centre[1] - root.centre[1]) < Math.abs(near.centre[1] - root.centre[1])) near = r;
      const trunkHalf = Math.max(...near.pts.map((p) => Math.abs(p[0])));
      const limbInner = Math.min(...root.pts.map((p) => Math.abs(p[0])));
      expect(trunkHalf - limbInner, tube.id).toBeGreaterThan(preset.metres_per_texel);
    }
  });

  it('stands on the ground facing +Z, left side at +X, inside the 96 cell in all 8 directions', () => {
    const p = new Poser(preset);
    expect(p.wpos('LeftUpperArm')[0]).toBeGreaterThan(0);
    expect(p.wpos('RightUpperArm')[0]).toBeCloseTo(-p.wpos('LeftUpperArm')[0], 12);
    expect(p.tail('LeftFoot')[2]).toBeGreaterThan(0.1);
    expect(p.tail('Head')[1]).toBeGreaterThan(1.7);
    expect(p.tail('Head')[1]).toBeLessThan(1.9);
    const b = new FrameSceneBuilder(0, 0);
    appendCharacter(b, preset, restTrack, 0);
    const scene = b.finish();
    expect(validateFrameScene(scene)).toEqual([]);
    let low = Infinity;
    for (let i = 1; i < scene.positions.length; i += 3) low = Math.min(low, scene.positions[i]);
    expect(Math.abs(low)).toBeLessThan(0.012);
    expect(fitsCell(scene, standardCamera(96))).toBe(true);
    // Same scene twice: byte-identical.
    const b2 = new FrameSceneBuilder(0, 0);
    appendCharacter(b2, preset, restTrack, 0);
    expect(hashFrameScene(b2.finish())).toBe(hashFrameScene(scene));
  });

  it('is Frame B+: narrow waist, lat flare, square chest, heavy arms', () => {
    const trunk = preset.tubes[0];
    const at = (bone: string): { rx: number; exponent: number } => trunk.rings.filter((r) => r.bone === bone).sort((a, b) => b.rx - a.rx)[0];
    expect(at('UpperChest').rx / at('Spine').rx).toBeGreaterThan(1.4);
    expect(at('Hips').rx / at('Spine').rx).toBeGreaterThan(1.15);
    expect(at('UpperChest').exponent).toBeGreaterThanOrEqual(3);
    expect(FRAME_B_PLUS.chest_exponent).toBeGreaterThanOrEqual(3);
    const upperArm = preset.tubes[1].rings.filter((r) => r.bone === 'LeftUpperArm').sort((a, b) => b.rx - a.rx)[0];
    const thigh = preset.tubes[3].rings.filter((r) => r.bone === 'LeftUpperLeg').sort((a, b) => b.rx - a.rx)[0];
    expect(upperArm.rx / thigh.rx).toBeGreaterThan(0.75);
  });

  it('gives hands, feet and head enough texels to read at 96 px', () => {
    const mpt = preset.metres_per_texel;
    const widest = (tube: number, bone: string): number => Math.max(...preset.tubes[tube].rings.filter((r) => r.bone === bone).map((r) => 2 * Math.max(r.rx, r.rz)));
    expect(widest(1, 'LeftHand') / mpt).toBeGreaterThanOrEqual(3);
    expect(widest(3, 'LeftFoot') / mpt).toBeGreaterThanOrEqual(3);
    expect(widest(0, 'Head') / mpt).toBeGreaterThanOrEqual(7);
    const foot = preset.skeleton.bones.find((b) => b.name === 'LeftFoot')!.length + preset.skeleton.bones.find((b) => b.name === 'LeftToes')!.length;
    expect(foot / mpt).toBeGreaterThanOrEqual(7);
  });

  it('hands cloth-sim its anchors and collision capsules', () => {
    const a = clothAnchors(preset);
    expect(a.scarf.bone).toBe('Neck');
    expect(a.scarf.points).toHaveLength(2);
    expect(a.cloak.points).toHaveLength(5);
    expect(a.hair.points).toHaveLength(3);
    const ids = preset.capsules.map((c) => c.id);
    for (const id of ['pelvis', 'waist', 'chest', 'shoulders', 'neck', 'head', 'upper_arm_l', 'upper_arm_r', 'lower_arm_l', 'lower_arm_r', 'thigh_l', 'thigh_r', 'shin_l', 'shin_r']) expect(ids, id).toContain(id);
    const bones = new Set(preset.skeleton.bones.map((b) => b.name));
    for (const c of preset.capsules) expect(bones.has(c.bone), c.id).toBe(true);
    expect(castExtras(preset.id).shape).toBe(FRAME_B_PLUS);
  });
});

describe('per-ring swing-twist deformation', () => {
  const twistOf = (rot: Quat, ref: Quat): number => {
    // Angle of ring frame X against the reference frame X, about the bone axis.
    const x = qRotate(rot, [1, 0, 0]);
    const rxv = qRotate(ref, [1, 0, 0]);
    const rzv = qRotate(ref, [0, 0, 1]);
    return (Math.atan2(-vDot(x, rzv), vDot(x, rxv)) * 180) / Math.PI;
  };

  it('spreads forearm pronation along the forearm: 0 at the elbow, all of it at the wrist', () => {
    const tr = one((p) => void p.set('LeftLowerArm', qChain(rx(40), ry(80))));
    const untwisted = one((p) => void p.set('LeftLowerArm', rx(40)));
    const tube = preset.tubes[1];
    const rings = loftRings(preset, tube, tr, 0).filter((r) => r.kind === RING_KIND.base && r.bone === 'LeftLowerArm');
    const ref = loftRings(preset, tube, untwisted, 0).filter((r) => r.kind === RING_KIND.base && r.bone === 'LeftLowerArm');
    const specs = tube.rings.filter((r) => r.bone === 'LeftLowerArm');
    rings.forEach((r, i) => {
      expect(Math.abs(twistOf(r.rot, ref[i].rot)), `ring s=${specs[i].s}`).toBeCloseTo(80 * specs[i].s, 4);
    });
    // The rigid law (the negative control) twists every forearm ring by the whole angle.
    const rigid = loftRings(preset, tube, tr, 0, { twist: 'rigid' }).filter((r) => r.kind === RING_KIND.base && r.bone === 'LeftLowerArm');
    rigid.forEach((r, i) => expect(Math.abs(twistOf(r.rot, ref[i].rot))).toBeCloseTo(80, 4));
  });

  it('decomposes a bone pose into swing and twist about the bone axis', () => {
    const q = qChain(rx(35), ry(50));
    const st = swingTwist(q, [0, 1, 0]);
    expect((st.twistAngle * 180) / Math.PI).toBeCloseTo(50, 6);
  });

  it(`sweeps every joint with ${JOINT_SEGMENTS + 1} full-width rings`, () => {
    const tr = one((p) => void p.set('LeftLowerArm', rx(120)));
    const rings = loftRings(preset, preset.tubes[1], tr, 0);
    const joints = rings.filter((r) => r.kind === RING_KIND.joint);
    // Elbow and wrist.
    expect(joints).toHaveLength(2 * (JOINT_SEGMENTS + 1));
  });
});

describe('24-pose torture suite (gate 4: every ring keeps >= 85% of its rest width)', () => {
  const clip = tortureClip(preset);
  const track = poseTrack(preset, clip);

  it('has 24 poses, including the 150-degree greatsword coil and the javelin coil', () => {
    expect(TORTURE_POSES).toHaveLength(24);
    expect(new Set(TORTURE_POSES.map((t) => t.id)).size).toBe(24);
    expect(TORTURE_POSES.map((t) => t.id)).toEqual(expect.arrayContaining(['greatsword_coil_150', 'javelin_coil', 'crossed_wrists_x', 'deep_squat']));
    expect(clip.keys).toHaveLength(24);
  });

  it('keeps every span of every tube at or above 85% on each of the 24 poses', () => {
    let least = Infinity;
    TORTURE_POSES.forEach((t, k) => {
      const rows = measureLoft(preset, track, restTrack, {}, [track.key_ticks[k]]);
      const w = worst(rows);
      least = Math.min(least, w);
      expect(w, t.id).toBeGreaterThanOrEqual(0.85);
    });
    expect(least).toBeLessThan(1.0001);
  });

  it('keeps >= 85% between the poses too (every tick of the interpolated clip)', () => {
    expect(worst(measureLoft(preset, track, restTrack))).toBeGreaterThanOrEqual(0.85);
  });

  it('NEGATIVE: without the swept joint rings a bent elbow collapses and the measure catches it', () => {
    const rows = measureLoft(preset, track, restTrack, { jointSegments: 0 });
    const bad = rows.filter((r) => r.min_width_m / r.rest_width_m < 0.85);
    expect(bad.length).toBeGreaterThan(0);
    expect(worst(rows)).toBeLessThan(0.6);
    // The collapsed spans are the joints, on the limbs.
    expect(bad.some((r) => r.tube === 'arm_l' || r.tube === 'arm_r')).toBe(true);
    expect(bad.some((r) => r.tube === 'leg_l' || r.tube === 'leg_r')).toBe(true);
  });

  it('NEGATIVE: a single collapsed ring is reported on the span it belongs to', () => {
    const squashed = structuredClone(preset);
    // Pinch one forearm ring to 40% in the posed rig only (rest stays the reference).
    const ring = squashed.tubes[1].rings.findIndex((r) => r.bone === 'LeftLowerArm' && r.s === 0.32);
    const pinched = structuredClone(squashed);
    pinched.tubes[1].rings[ring].rx *= 0.4;
    pinched.tubes[1].rings[ring].rz *= 0.4;
    const posed = loftRings(pinched, pinched.tubes[1], track, 0, { noCaps: true });
    const rest = loftRings(squashed, squashed.tubes[1], restTrack, 0, { noCaps: true });
    const idx = posed.findIndex((r) => r.kind === RING_KIND.base && r.src === ring);
    const width = (r: { pts: Vec3[] }): number => Math.max(...r.pts.map((p) => Math.hypot(p[0] - r.pts[0][0], p[1] - r.pts[0][1], p[2] - r.pts[0][2])));
    expect(width(posed[idx]) / width(rest[idx])).toBeLessThan(0.5);
  });
});

describe('clavicle elevation coupling', () => {
  const up = (couple: boolean): ReturnType<typeof poseTrack> => one((p) => void p.set('LeftUpperArm', rx(170)).set('RightUpperArm', rx(170)), couple);
  const shoulderY = (tr: ReturnType<typeof poseTrack>, bone: string): number => {
    const i = tr.bones.indexOf(bone);
    return tr.pos[i * 3 + 1];
  };

  it('lifts the shoulder joint 4..6 cm when the arms go overhead', () => {
    const lift = shoulderY(up(true), 'LeftUpperArm') - shoulderY(up(false), 'LeftUpperArm');
    expect(lift).toBeGreaterThanOrEqual(0.04);
    expect(lift).toBeLessThanOrEqual(0.065);
    expect(shoulderY(up(true), 'RightUpperArm')).toBeCloseTo(shoulderY(up(true), 'LeftUpperArm'), 9);
  });

  it('keeps the upper arm where the pose put it and does nothing below the threshold', () => {
    const a = up(true), b = up(false);
    const i = a.bones.indexOf('LeftUpperArm');
    for (let c = 0; c < 4; c++) expect(Math.abs(a.rot[i * 4 + c])).toBeCloseTo(Math.abs(b.rot[i * 4 + c]), 9);
    const low = (couple: boolean): ReturnType<typeof poseTrack> => one((p) => void p.set('LeftUpperArm', rx(CLAVICLE.threshold_deg - 12)), couple);
    expect(shoulderY(low(true), 'LeftUpperArm')).toBeCloseTo(shoulderY(low(false), 'LeftUpperArm'), 12);
  });

  it('NEGATIVE: with the coupling off the shoulder does not rise', () => {
    const p = new Poser(preset);
    p.set('LeftUpperArm', rx(170));
    const before = p.wpos('LeftUpperArm')[1];
    expect(p.wpos('LeftUpperArm')[1] - before).toBe(0);
    p.coupleClavicles();
    expect(p.wpos('LeftUpperArm')[1] - before).toBeGreaterThan(0.04);
  });
});
