/**
 * The viewport's limb IK, checked against the real rig: solve for a target, feed the two
 * angles back into the recipe as key-pose overrides, pose the rig again and measure where
 * the limb end really lands.
 */
import { describe, expect, it } from 'vitest';
import { formatPoseOverrides } from '../src/tracerOverrides.ts';
import { tracerPlan, type RecipePlan } from '../src/recipes.ts';
import { IK_CHAINS, jointAt, solveChain, tipAt, type PoseData, type V3 } from '../src/ui/ik.ts';

function poseOf(plan: RecipePlan): PoseData {
  const { preset, track } = plan.preview;
  return { bones: preset.skeleton.bones.map((b) => b.name), pos: track.pos, rot: track.rot, lengths: preset.skeleton.bones.map((b) => b.length) };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('limb IK handles', () => {
  const base = tracerPlan();
  const pose = poseOf(base);
  const dense = base.preview.dense!;

  it('reads limb ends off the posed track (a foot of the walk touches the ground)', () => {
    const lowest = Math.min(...base.preview.key_ticks.flatMap((t) => [tipAt(pose, t, 'LeftLowerLeg')[1], tipAt(pose, t, 'RightLowerLeg')[1]]));
    expect(Math.abs(lowest)).toBeLessThan(0.03);
    expect(() => jointAt(pose, 0, 'Tail')).toThrow(/no bone "Tail"/);
  });

  for (const chain of IK_CHAINS) {
    it(`${chain.id}: the solved angles put the ${chain.label} on the target when the rig is posed again`, () => {
      for (const key of [0, 1, 3]) {
        const tick = base.preview.key_ticks[key];
        const current: [number, number] = [dense.channels[chain.channels[0]][tick], dense.channels[chain.channels[1]][tick]];
        const root = jointAt(pose, tick, chain.upper);
        const tip = tipAt(pose, tick, chain.lower);
        // a reachable target: the limb end moved 7 cm forward and 5 cm up
        const target: V3 = [tip[0], tip[1] + 0.05, tip[2] + 0.07];
        const solved = solveChain(pose, chain, tick, target, current);
        expect(solved.reached, `${chain.id} key ${key}`).toBe(true);
        expect(dist(solved.tip, target), `${chain.id} key ${key}: model`).toBeLessThan(0.03);

        const ov = formatPoseOverrides([
          { channel: chain.channels[0], key, value: solved.angles[0] },
          { channel: chain.channels[1], key, value: solved.angles[1] },
        ]);
        const again = poseOf(tracerPlan({ ov }));
        // the root may ride up or down with the planted foot, so compare relative to the limb's own joint
        const landed = sub(tipAt(again, tick, chain.lower), jointAt(again, tick, chain.upper));
        const wanted = sub(solved.tip, root);
        expect(dist(landed, wanted), `${chain.id} key ${key}: rig`).toBeLessThan(0.004);
        // and it really moved: the old pose is not within tolerance of the new one
        expect(dist(sub(tip, root), wanted)).toBeGreaterThan(0.05);
      }
    });
  }

  it('keeps the bend on the anatomical side: knees negative, elbows positive', () => {
    const tick = base.preview.key_ticks[2];
    for (const chain of IK_CHAINS) {
      const current: [number, number] = [dense.channels[chain.channels[0]][tick], dense.channels[chain.channels[1]][tick]];
      const tip = tipAt(pose, tick, chain.lower);
      const root = jointAt(pose, tick, chain.upper);
      // pull the limb end half way toward its root: the joint has to bend
      const target: V3 = [tip[0], (tip[1] + root[1]) / 2, (tip[2] + root[2]) / 2 + 0.05];
      const b = solveChain(pose, chain, tick, target, current).angles[1];
      expect(Math.sign(b), chain.id).toBe(chain.bend);
      expect(Math.abs(b)).toBeGreaterThan(0.5);
    }
  });

  it('stretches toward a target that is out of reach and says so', () => {
    const chain = IK_CHAINS[0];
    const tick = base.preview.key_ticks[0];
    const current: [number, number] = [dense.channels.hip_l[tick], dense.channels.knee_l[tick]];
    const root = jointAt(pose, tick, chain.upper);
    const far: V3 = [root[0], root[1] - 0.2, root[2] + 5];
    const solved = solveChain(pose, chain, tick, far, current);
    expect(solved.reached).toBe(false);
    expect(Math.abs(solved.angles[1])).toBeLessThan(0.05);
    // the limb points at the target
    const d = sub(solved.tip, root);
    expect(d[2]).toBeGreaterThan(0.5);
    expect(solved.angles.every((a) => Number.isFinite(a) && Math.abs(a) <= 3.2)).toBe(true);
  });
});
