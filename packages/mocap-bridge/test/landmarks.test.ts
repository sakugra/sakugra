import { describe, expect, it } from 'vitest';
import { MotionClip, SkeletonSpec, qRotate, sha256Hex, validate, vDist, type Quat } from '@sakugra/contracts';
import { capsuleManPreset, poseTrack, boneXf } from '../../rig-core/src/index.ts';
import { makeGolden } from '../../contracts/test/golden.ts';
import {
  LM, N_POSE, POSE_STRIDE, actorSkeleton, analyzeSkeleton, captureLandmarks, fk, findLimbs, readLandmarks, solveTwoBone, synthSlashTruth, synthWalkTruth,
  truthWorld, unmirrorLandmarks, validateLandmarks, writeLandmarks, boneTail, reachInterval, IK_LIMITS,
} from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.mocap.json');
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('canonical .landmarks.json', () => {
  const walk = synthWalkTruth();
  const track = captureLandmarks(walk, { duration_ms: 1200, noise: { seed: 7, white_px: 1.5, corr_px: 2, dropout_rate: 0.01, swap_rate: 0.02 } });

  it('writes deterministically and reads back to the same bytes', () => {
    const text = writeLandmarks(track);
    expect(writeLandmarks(track)).toBe(text);
    const again = readLandmarks(text);
    expect(writeLandmarks(again)).toBe(text);
    expect(again.frames.length).toBe(37);
    expect(again.frames[1].t_us).toBe(33333);
    expect(text.endsWith('\n]}\n')).toBe(true);
    expect(text.includes('-0,')).toBe(false);
    golden('landmarks.walk.noisy', sha256Hex(enc(text)));
  });

  it('a second capture with the same seed is byte-identical, another seed is not', () => {
    const a = writeLandmarks(captureLandmarks(walk, { duration_ms: 400, noise: { seed: 3, white_px: 1 } }));
    const b = writeLandmarks(captureLandmarks(walk, { duration_ms: 400, noise: { seed: 3, white_px: 1 } }));
    const c = writeLandmarks(captureLandmarks(walk, { duration_ms: 400, noise: { seed: 4, white_px: 1 } }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('rejects malformed tracks (negative tests)', () => {
    const good = JSON.parse(writeLandmarks(track));
    expect(validateLandmarks(good)).toEqual([]);
    const cases: [string, (t: any) => void][] = [
      ['wrong format tag', (t) => (t.format = 'other')],
      ['pose of the wrong length', (t) => t.frames[0].pose.pop()],
      ['non-increasing time', (t) => (t.frames[2].t_us = t.frames[1].t_us)],
      ['non-finite coordinate', (t) => (t.frames[0].pose[0] = null)],
      ['unknown key', (t) => (t.frames[0].extra = 1)],
      ['missing image size', (t) => delete t.image],
      ['no frames', (t) => (t.frames = [])],
    ];
    for (const [name, breakIt] of cases) {
      const bad = JSON.parse(JSON.stringify(good));
      breakIt(bad);
      expect(validateLandmarks(bad).length, name).toBeGreaterThan(0);
      expect(() => readLandmarks(JSON.stringify(bad)), name).toThrow();
    }
    expect(() => readLandmarks('{not json')).toThrow(/not JSON/);
  });

  it('unmirror flips x and exchanges left and right', () => {
    const m = unmirrorLandmarks({ ...track, camera: { ...track.camera, mirrored: true } });
    expect(m.camera.mirrored).toBe(false);
    const f = track.frames[5].pose!, g = m.frames[5].pose!;
    expect(g[LM.left_wrist * POSE_STRIDE]).toBeCloseTo(1 - f[LM.right_wrist * POSE_STRIDE], 12);
    expect(g[LM.right_knee * POSE_STRIDE + 1]).toBeCloseTo(f[LM.left_knee * POSE_STRIDE + 1], 12);
    expect(unmirrorLandmarks(track)).toBe(track);
  });
});

describe('synthetic ground truth', () => {
  it('the actor skeleton is a valid 23-bone humanoid standing on the ground', () => {
    const sk = actorSkeleton();
    expect(validate(SkeletonSpec, sk)).toEqual([]);
    expect(sk.bones.length).toBe(23);
    const info = analyzeSkeleton(sk);
    const rest = fk(info, () => null, [0, 0, 0]);
    expect(rest.pos[info.index.LeftFoot][1]).toBeCloseTo(0.07, 9);
    expect(rest.pos[info.index.LeftHand][0]).toBeGreaterThan(0.15); // +X is the character's left
    expect(rest.pos[info.index.RightHand][0]).toBeLessThan(-0.15);
    expect(boneTail(info, rest, info.index.LeftToes)[2]).toBeGreaterThan(0.15); // toes point at +Z
    expect(boneTail(info, rest, info.index.Head)[1]).toBeCloseTo(1.72, 6);
  });

  it('FK here is the same arithmetic as rig-core poseTrack', () => {
    const preset = capsuleManPreset();
    const info = analyzeSkeleton(preset.skeleton);
    const bones = ['Spine', 'LeftUpperArm', 'LeftLowerArm', 'RightUpperLeg', 'RightLowerLeg'];
    const rot: Quat[] = [[0.1, 0.2, 0, 0], [0.5, 0, 0.1, 0], [0.3, 0, 0, 0], [-0.4, 0.1, 0, 0], [-0.6, 0, 0, 0]].map((v) => {
      const n = Math.sqrt(1 - v[0] * v[0] - v[1] * v[1] - v[2] * v[2]);
      return [v[0], v[1], v[2], n] as Quat;
    });
    const clip: MotionClip = { id: 'x', fps: 10, base_tick_ms: 5, periodic: false, period_ms: 5, nominal_velocity: [0, 0, 0], view_bias: 0, cell: [96, 96], bones, keys: [{ t_ms: 0, rel_duration: 1, root_texels: [2, -3, 1], rot, flags: { contact_l: true, contact_r: true, hit: false, smear: false } }] };
    const track = poseTrack(preset, clip);
    const mine = fk(info, (b) => (bones.indexOf(info.names[b]) >= 0 ? rot[bones.indexOf(info.names[b])] : null), [2 * 0.026, -3 * 0.026, 0.026]);
    for (const name of info.names) {
      const xf = boneXf(track, 0, name);
      expect(vDist(xf.pos, mine.pos[info.index[name]]), name).toBeLessThan(1e-12);
      for (let c = 0; c < 4; c++) expect(xf.rot[c]).toBeCloseTo(mine.rot[info.index[name]][c], 12);
    }
  });

  it('walk truth: stance feet are exactly planted in the travelling frame and legs stay inside the reach clamp', () => {
    const walk = synthWalkTruth();
    const limbs = findLimbs(walk.info);
    const footL = walk.info.index.LeftFoot, footR = walk.info.index.RightFoot;
    let lockL: number[] | null = null, lockR: number[] | null = null;
    let nL = 0, nR = 0;
    for (let t = 0; t < 600; t += 5) {
      const w = truthWorld(walk, t, [0, 0, (1.1 * t) / 1000]);
      if (w.sample.contact_l) {
        lockL ??= w.posed.pos[footL];
        expect(vDist(lockL as any, w.posed.pos[footL])).toBeLessThan(1e-9);
        nL++;
      }
      // the right foot's stance wraps the loop seam: compare inside one unbroken stance
      if (w.sample.contact_r && t >= 300) {
        lockR ??= w.posed.pos[footR];
        expect(vDist(lockR as any, w.posed.pos[footR])).toBeLessThan(1e-9);
        nR++;
      }
      for (const limb of limbs.filter((l) => l.kind === 'leg')) {
        const d = vDist(w.posed.pos[limb.upper], w.posed.pos[limb.end]);
        expect(d).toBeLessThanOrEqual(reachInterval(limb.l1, limb.l2, IK_LIMITS)[1] + 1e-9);
      }
      expect(w.sample.contact_l || w.sample.contact_r).toBe(true);
    }
    expect(nL).toBe(72); // 60% duty of 120 ticks
    expect(nR).toBe(60);
    // exact half-cycle symmetry of the truth
    const a = walk.sample(100), b = walk.sample(400);
    expect(a.contact_l).toBe(b.contact_r);
    expect(a.root[1]).toBeCloseTo(b.root[1], 12);
  });

  it('projects the 33 landmarks with MediaPipe conventions', () => {
    const walk = synthWalkTruth();
    const front = captureLandmarks(walk, { duration_ms: 0 });
    const p = front.frames[0].pose!, w = front.frames[0].pose_world!;
    expect(p.length).toBe(N_POSE * POSE_STRIDE);
    // front view: the subject's left shoulder is on the image right
    expect(p[LM.left_shoulder * POSE_STRIDE]).toBeGreaterThan(p[LM.right_shoulder * POSE_STRIDE]);
    // y grows downward: head above hips above ankles
    expect(p[LM.nose * POSE_STRIDE + 1]).toBeLessThan(p[LM.left_hip * POSE_STRIDE + 1]);
    expect(p[LM.left_hip * POSE_STRIDE + 1]).toBeLessThan(p[LM.left_ankle * POSE_STRIDE + 1]);
    // z: the nose is nearer the camera than the ears (smaller = nearer)
    expect(p[LM.nose * POSE_STRIDE + 2]).toBeLessThan(p[LM.left_ear * POSE_STRIDE + 2]);
    // world landmarks are hip-centred metres
    expect((w[LM.left_hip * 3] + w[LM.right_hip * 3]) / 2).toBeCloseTo(0, 9);
    expect(w[LM.left_shoulder * 3 + 1]).toBeLessThan(-0.4);
    // yaw 90 (row 'e'): the camera stands at the subject's right, the subject faces image right
    const side = captureLandmarks(walk, { duration_ms: 0, view_yaw_deg: 90 }).frames[0].pose!;
    expect(side[LM.nose * POSE_STRIDE]).toBeGreaterThan(side[LM.left_ear * POSE_STRIDE]);
    expect(side[LM.right_hip * POSE_STRIDE + 2]).toBeLessThan(side[LM.left_hip * POSE_STRIDE + 2]);
    // everything stays inside the picture
    for (let i = 0; i < N_POSE; i++) {
      expect(p[i * POSE_STRIDE]).toBeGreaterThan(0);
      expect(p[i * POSE_STRIDE]).toBeLessThan(1);
      expect(p[i * POSE_STRIDE + 1]).toBeGreaterThan(0);
      expect(p[i * POSE_STRIDE + 1]).toBeLessThan(1);
    }
  });

  it('noise is controllable: white, correlated, dropout and swaps each leave their mark', () => {
    const walk = synthWalkTruth();
    const clean = captureLandmarks(walk, { duration_ms: 2000 });
    const rms = (t: ReturnType<typeof captureLandmarks>, lm: number): number => {
      let s = 0;
      t.frames.forEach((f, i) => (s += ((f.pose![lm * 5] - clean.frames[i].pose![lm * 5]) * 1280) ** 2));
      return Math.sqrt(s / t.frames.length);
    };
    const white = captureLandmarks(walk, { duration_ms: 2000, noise: { seed: 11, white_px: 3 } });
    expect(rms(white, LM.left_knee)).toBeGreaterThan(2);
    expect(rms(white, LM.left_knee)).toBeLessThan(4);
    const corr = captureLandmarks(walk, { duration_ms: 2000, noise: { seed: 11, corr_px: 3, corr_ms: 300 } });
    // correlated noise: neighbouring frames move together
    let num = 0, den = 0;
    for (let i = 1; i < corr.frames.length; i++) {
      const a = (corr.frames[i].pose![LM.left_knee * 5] - clean.frames[i].pose![LM.left_knee * 5]) * 1280;
      const b = (corr.frames[i - 1].pose![LM.left_knee * 5] - clean.frames[i - 1].pose![LM.left_knee * 5]) * 1280;
      num += a * b;
      den += a * a;
    }
    expect(num / den).toBeGreaterThan(0.6);
    const drop = captureLandmarks(walk, { duration_ms: 2000, noise: { seed: 5, dropout_rate: 0.03 } });
    expect(drop.frames.some((f) => f.pose![LM.left_wrist * 5 + 3] < 0.5 || f.pose![LM.right_ankle * 5 + 3] < 0.5)).toBe(true);
    const swap = captureLandmarks(walk, { duration_ms: 2000, noise: { seed: 5, swap_rate: 0.05 } });
    const swapped = swap.frames.filter((f, i) => Math.abs(f.pose![LM.left_ankle * 5] - clean.frames[i].pose![LM.right_ankle * 5]) < 1e-12 && Math.abs(f.pose![LM.left_ankle * 5] - clean.frames[i].pose![LM.left_ankle * 5]) > 1e-6).length;
    expect(swapped).toBeGreaterThan(3);
    expect(captureLandmarks(walk, { duration_ms: 2000, noise: { seed: 5 } }).frames[10].pose).toEqual(clean.frames[10].pose);
  });

  it('slash truth winds up, releases as a spring step and keeps both feet planted', () => {
    const slash = synthSlashTruth();
    const hand = slash.info.index.RightHand, foot = slash.info.index.LeftFoot;
    const at = (t: number) => truthWorld(slash, t);
    expect(at(300).posed.pos[hand][1]).toBeGreaterThan(at(0).posed.pos[hand][1] + 0.4); // raised overhead
    expect(at(450).posed.pos[hand][1]).toBeLessThan(at(300).posed.pos[hand][1] - 0.5); // swung down
    for (let t = 0; t <= 900; t += 25) expect(vDist(at(t).posed.pos[foot], at(0).posed.pos[foot])).toBeLessThan(1e-9);
    expect(slash.spring).toEqual({ wn: 18, zeta: 0.35, from_ms: 300 });
  });

  it('2-bone IK honours the reach clamp and the hinge limits', () => {
    const info = analyzeSkeleton(actorSkeleton());
    const leg = findLimbs(info).find((l) => l.id === 'leg_l')!;
    const origin = info.restWorldPos[leg.upper];
    const L = leg.l1 + leg.l2;
    const inside = solveTwoBone(leg, origin, [origin[0], origin[1] - 0.7, origin[2] + 0.1], leg.hingeRest);
    expect(inside.clamped).toBe(false);
    expect(vDist(inside.end, [origin[0], origin[1] - 0.7, origin[2] + 0.1])).toBeLessThan(1e-12);
    const far = solveTwoBone(leg, origin, [origin[0], origin[1] - 2, origin[2]], leg.hingeRest);
    expect(far.clamped).toBe(true);
    expect(vDist(far.end, origin)).toBeCloseTo(0.98 * L, 12);
    const near = solveTwoBone(leg, origin, [origin[0], origin[1] - 0.01, origin[2]], leg.hingeRest);
    expect((near.flex * 180) / Math.PI).toBeCloseTo(150, 9);
    // the knee folds forward: the thigh leans to +Z, the shin back to -Z
    const up = solveTwoBone(leg, origin, [origin[0], origin[1] - 0.6, origin[2]], leg.hingeRest);
    expect(qRotate(up.upper, [0, 1, 0])[2]).toBeGreaterThan(0.2);
    expect(qRotate(up.lower, [0, 1, 0])[2]).toBeLessThan(-0.2);
    const arm = findLimbs(info).find((l) => l.id === 'arm_r')!;
    const sh = info.restWorldPos[arm.upper];
    const bent = solveTwoBone(arm, sh, [sh[0], sh[1] - 0.3, sh[2] + 0.1], arm.hingeRest);
    expect(qRotate(bent.upper, [0, 1, 0])[2]).toBeLessThan(0); // elbow points back
    expect(qRotate(bent.lower, [0, 1, 0])[2]).toBeGreaterThan(0); // forearm reaches forward
    expect(up.flex).toBeGreaterThan(0.5);
  });
});
