import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { qConj, qMul, qRotate, type Quat, type Vec3 } from '@sakugra/contracts';
import {
  LM, N_POSE, POSE_33, POSE_STRIDE, VMC_PARENT, VmcAssembler, VmcLive, VmcRecorder, bvhForwardKinematics, bvhJointRole, captureLandmarks, conditionLandmarks, decodeOsc, encodeOscBundle,
  encodeOscMessage, markerLandmark, parseBvh, parseBvhLandmarks, parseFreemocapCsv, parseMot, parseMyogait, parseTrc, resampleLandmarks, solveRig, synthWalkTruth, truthWorld, validateLandmarks,
  vmcLandmarkPoints, vmcWorld, type LandmarkTrack, type TruthClip,
} from '../src/index.ts';
import { LIMB_BONES, RAD, directionError } from './helpers.ts';

const fixture = (name: string): string => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
const px = (t: LandmarkTrack, f: number, lm: number): [number, number] => [t.frames[f].pose![lm * POSE_STRIDE] * t.image.width, t.frames[f].pose![lm * POSE_STRIDE + 1] * t.image.height];
const vis = (t: LandmarkTrack, f: number, lm: number): number => t.frames[f].pose![lm * POSE_STRIDE + 3];
const LEGS = ['LeftUpperLeg', 'RightUpperLeg', 'LeftLowerLeg', 'RightLowerLeg'];

/** Stages 2 and 3 on a parsed track; bone-direction error against the truth clip. */
function solveAgainst(walk: TruthClip, track: LandmarkTrack, bones: string[], from = 20, to = 220) {
  const dense = resampleLandmarks(conditionLandmarks(track).dense, 5);
  const r = solveRig(dense, walk.skeleton);
  return { r, err: directionError(walk, 0, r.info, r.track, bones, 4, from, to) };
}

const walk = synthWalkTruth();
const FPS = 30;
const N = 37; // 1200 ms
const SPORTS2D: [string, number][] = [
  ['Hip', -1], ['RHip', LM.right_hip], ['RKnee', LM.right_knee], ['RAnkle', LM.right_ankle], ['RBigToe', LM.right_foot_index], ['RSmallToe', -1], ['RHeel', LM.right_heel],
  ['LHip', LM.left_hip], ['LKnee', LM.left_knee], ['LAnkle', LM.left_ankle], ['LBigToe', LM.left_foot_index], ['LSmallToe', -1], ['LHeel', LM.left_heel],
  ['Neck', -1], ['Head', -1], ['Nose', LM.nose], ['RShoulder', LM.right_shoulder], ['RElbow', LM.right_elbow], ['RWrist', LM.right_wrist], ['LShoulder', LM.left_shoulder], ['LElbow', LM.left_elbow], ['LWrist', LM.left_wrist],
];
/** Side view (subject faces image right): image x = world z, image y (up) = world y. */
const side = (p: Vec3): [number, number] => [p[2], p[1]];

describe('Sports2D .trc', () => {
  it('reads the hand-written fixture: names, units, gaps, which way the subject faces', () => {
    const { track, meta } = parseTrc(fixture('sports2d_walk_m.trc'));
    expect(validateLandmarks(track)).toEqual([]);
    expect(track.source.kind).toBe('sports2d_trc');
    expect(meta).toMatchObject({ frames: 4, fps: 30, units: 'm' });
    expect(meta.ignored).toEqual(['Hip', 'Neck']);
    expect(meta.used).toHaveLength(17);
    expect(track.camera.view_yaw_deg).toBe(90); // toes ahead of the heels toward +x
    expect(track.frames.map((f) => f.t_us)).toEqual([0, 33333, 66667, 100000]);
    expect(track.frames[0].pose_world).toBeNull();
    // right knee: 0.05 m ahead of and 0.43 m below the hip, at the default 300 px per metre
    const hip = px(track, 0, LM.right_hip), knee = px(track, 0, LM.right_knee);
    expect(knee[0] - hip[0]).toBeCloseTo(15, 6);
    expect(knee[1] - hip[1]).toBeCloseTo(129, 6);
    // the empty cells of frame 3 are a gap, not a point at the origin
    expect(vis(track, 2, LM.left_wrist)).toBe(0);
    expect(vis(track, 3, LM.left_wrist)).toBe(1);
    // landmarks a Sports2D file never has stay invisible
    expect(vis(track, 0, LM.left_eye)).toBe(0);
    // every z is zero: the source is planar and the solver must be told so
    expect(track.frames.every((f) => f.pose!.every((v, i) => i % POSE_STRIDE !== 2 || v === 0))).toBe(true);
  });

  it('a walk written as a .trc in metres comes back through the planar solver', () => {
    const rows: string[] = [];
    for (let f = 0; f < N; f++) {
      const w = truthWorld(walk, (f * 1000) / FPS).landmarks;
      const cells = SPORTS2D.map(([, lm]) => (lm < 0 ? '0.000000\t0.000000\t0.000000' : `${side(w[lm])[0].toFixed(6)}\t${side(w[lm])[1].toFixed(6)}\t0.000000`));
      rows.push(`${f}\t${(f / FPS).toFixed(6)}\t${cells.join('\t')}`);
    }
    const text = [
      'PathFileType\t4\t(X/Y/Z)\twalk.trc',
      'DataRate\tCameraRate\tNumFrames\tNumMarkers\tUnits\tOrigDataRate\tOrigDataStartFrame\tOrigNumFrames',
      `${FPS}\t${FPS}\t${N}\t${SPORTS2D.length}\tm\t${FPS}\t0\t${N}`,
      'Frame#\tTime\t' + SPORTS2D.map(([n]) => n + '\t\t').join('\t'),
      '\t\t' + SPORTS2D.map((_, i) => `X${i + 1}\tY${i + 1}\tZ${i + 1}`).join('\t'),
      '',
      ...rows,
    ].join('\r\n');
    const { track, meta } = parseTrc(text);
    expect(meta.ignored).toEqual(['Hip', 'RSmallToe', 'LSmallToe', 'Neck', 'Head']);
    expect(track.camera.view_yaw_deg).toBe(90);
    const { r, err } = solveAgainst(walk, track, LEGS);
    expect(r.diagnostics.planar).toBe(true);
    expect(err.mean_deg).toBeLessThan(3);
    // the same walk filmed from the other side: the parser sees it from the toes and heels
    const mirrored = text.split('\r\n').map((line, i) => (i < 6 ? line : line.split('\t').map((c, k) => (k >= 2 && (k - 2) % 3 === 0 ? String(-Number(c)) : c)).join('\t'))).join('\r\n');
    expect(parseTrc(mirrored).track.camera.view_yaw_deg).toBe(270);
    expect(solveAgainst(walk, parseTrc(mirrored).track, LEGS).err.mean_deg).toBeLessThan(3);
  });

  it('pixel files keep their pixels (y down) and take the image size from the options', () => {
    const text = ['PathFileType\t4\t(X/Y/Z)\ta.trc', 'DataRate\tCameraRate\tNumFrames\tNumMarkers\tUnits', '25\t25\t1\t2\tpx', 'Frame#\tTime\tRHip\t\t\tRKnee\t\t', '\t\tX1\tY1\tZ1\tX2\tY2\tZ2', '0\t0.0\t640\t300\t0\t650\t420\t0'].join('\n');
    const { track } = parseTrc(text, { image: { width: 1280, height: 720 } });
    expect(px(track, 0, LM.right_knee)[0]).toBeCloseTo(650, 9);
    expect(px(track, 0, LM.right_knee)[1]).toBeCloseTo(420, 9);
  });

  it('refuses files that are not a .trc', () => {
    const good = fixture('sports2d_walk_m.trc');
    expect(() => parseTrc('time\tx\n0\t1\n')).toThrow(/PathFileType/);
    expect(() => parseTrc(good.replace('30\t30\t4\t19', '30\t30\t4\t25'))).toThrow(/NumMarkers/);
    expect(() => parseTrc(good.replace('Frame#', 'Frame'))).toThrow(/Frame#/);
    expect(() => parseTrc(good.split('\n').slice(0, 6).join('\n'))).toThrow(/no data rows/);
    expect(() => parseTrc(good.replace('1\t0.033333', '1\tsoon'))).toThrow(/no time/);
  });

  it('maps marker names of several tools and nothing else', () => {
    expect(markerLandmark('RBigToe')).toBe('right_foot_index');
    expect(markerLandmark('LEFT_FOOT_INDEX')).toBe('left_foot_index');
    expect(markerLandmark('left_knee')).toBe('left_knee');
    expect(markerLandmark('LHeel')).toBe('left_heel');
    expect(markerLandmark('Neck')).toBeNull();
    expect(markerLandmark('CHip')).toBeNull();
  });
});

describe('Sports2D .mot', () => {
  it('reads the hand-written fixture into a stick figure', () => {
    const { track, meta } = parseMot(fixture('sports2d_walk_angles.mot'));
    expect(validateLandmarks(track)).toEqual([]);
    expect(track.source.kind).toBe('sports2d_mot');
    expect(meta.frames).toBe(4);
    expect(meta.in_degrees).toBe(true);
    expect(meta.fps).toBeCloseTo(30, 3);
    expect(meta.ignored).toEqual(['Right ankle', 'Left ankle', 'Right knee', 'Left knee']); // joint angles are not needed once the segments are known
    expect(meta.used).toEqual(['rightthigh', 'leftthigh', 'rightshank', 'leftshank', 'rightfoot', 'leftfoot', 'trunk', 'head', 'rightarm', 'leftarm']);
    expect(meta.turned).toEqual([]);
    // right thigh at 100 degrees (knee to hip): the knee is 0.42 * -cos(100 deg) ahead of the hip (image right) and 0.42 * sin below it
    const hip = px(track, 0, LM.right_hip), knee = px(track, 0, LM.right_knee);
    expect(knee[0] - hip[0]).toBeCloseTo(-300 * 0.42 * Math.cos((100 * Math.PI) / 180), 4);
    expect(knee[1] - hip[1]).toBeCloseTo(300 * 0.42 * Math.sin((100 * Math.PI) / 180), 4);
    // the lowest foot point stands on the ground row in every frame
    for (let f = 0; f < 4; f++) {
      const low = Math.max(...[LM.left_heel, LM.right_heel, LM.left_foot_index, LM.right_foot_index].map((lm) => px(track, f, lm)[1]));
      expect(low).toBeCloseTo(720 * 0.9, 6);
    }
    // a forearm the file does not carry hangs straight down from the elbow
    const elbow = px(track, 0, LM.right_elbow), wrist = px(track, 0, LM.right_wrist);
    expect(wrist[0] - elbow[0]).toBeCloseTo(0, 6);
    expect(wrist[1] - elbow[1]).toBeCloseTo(300 * 0.27, 6);
  });

  it('a walk written as segment angles comes back through the planar solver, in either angle direction and in radians', () => {
    const ang = (a: Vec3, b: Vec3): number => Math.atan2(side(b)[1] - side(a)[1], side(b)[0] - side(a)[0]) * RAD; // direction a -> b
    const build = (down: boolean, radians: boolean): string => {
      const rows: string[] = [];
      for (let f = 0; f < N; f++) {
        const w = truthWorld(walk, (f * 1000) / FPS).landmarks;
        const mid = (a: number, b: number): Vec3 => [(w[a][0] + w[b][0]) / 2, (w[a][1] + w[b][1]) / 2, (w[a][2] + w[b][2]) / 2];
        const seg = (lo: Vec3, hi: Vec3): number => (down ? ang(hi, lo) : ang(lo, hi));
        const v = [
          seg(w[LM.right_knee], w[LM.right_hip]), seg(w[LM.left_knee], w[LM.left_hip]), seg(w[LM.right_ankle], w[LM.right_knee]), seg(w[LM.left_ankle], w[LM.left_knee]),
          ang(w[LM.right_heel], w[LM.right_foot_index]), ang(w[LM.left_heel], w[LM.left_foot_index]),
          seg(mid(LM.left_hip, LM.right_hip), mid(LM.left_shoulder, LM.right_shoulder)),
          seg(w[LM.right_elbow], w[LM.right_shoulder]), seg(w[LM.left_elbow], w[LM.left_shoulder]), seg(w[LM.right_wrist], w[LM.right_elbow]), seg(w[LM.left_wrist], w[LM.left_elbow]),
        ];
        rows.push([(f / FPS).toFixed(6), ...v.map((x) => (radians ? x / RAD : x).toFixed(6))].join('\t'));
      }
      return ['Angles', 'version=1', `nRows=${N}`, 'nColumns=12', `inDegrees=${radians ? 'no' : 'yes'}`, '', 'endheader', 'time\tRight thigh\tLeft thigh\tRight shank\tLeft shank\tRight foot\tLeft foot\tTrunk\tRight arm\tLeft arm\tRight forearm\tLeft forearm', ...rows].join('\n');
    };
    const up = parseMot(build(false, false));
    expect(up.meta.turned).toEqual([]);
    const a = solveAgainst(walk, up.track, LEGS);
    expect(a.r.diagnostics.planar).toBe(true);
    expect(a.err.mean_deg).toBeLessThan(3);
    // the other measuring direction (hip to knee, ...) is noticed and gives the same figure
    const dn = parseMot(build(true, false));
    expect(dn.meta.turned).toEqual(['rightthigh', 'leftthigh', 'rightshank', 'leftshank', 'trunk', 'rightarm', 'rightforearm', 'leftarm', 'leftforearm']);
    for (let i = 0; i < N_POSE * POSE_STRIDE; i++) expect(Math.abs(dn.track.frames[9].pose![i] - up.track.frames[9].pose![i])).toBeLessThan(1e-6);
    // radians
    const rad = parseMot(build(false, true));
    expect(rad.meta.in_degrees).toBe(false);
    for (let i = 0; i < N_POSE * POSE_STRIDE; i++) expect(Math.abs(rad.track.frames[9].pose![i] - up.track.frames[9].pose![i])).toBeLessThan(1e-5);
    // negative: taken at its word, the hip-to-knee file is a figure standing on its head
    const wrong = parseMot(build(true, false), { segment_direction: 'up_body' });
    expect(px(wrong.track, 0, LM.right_knee)[1]).toBeLessThan(px(wrong.track, 0, LM.right_hip)[1]);
    expect(solveAgainst(walk, wrong.track, LEGS).err.mean_deg).toBeGreaterThan(60);
  });

  it('refuses files that are not a .mot with segment angles', () => {
    const good = fixture('sports2d_walk_angles.mot');
    expect(() => parseMot(good.replace('endheader', 'end'))).toThrow(/endheader/);
    expect(() => parseMot(good.replace('time\t', 'frame\t'))).toThrow(/start with time/);
    expect(() => parseMot('endheader\ntime\tpelvis_tx\tknee_angle_r\n0\t0\t0\n')).toThrow(/none of the segment angle columns/);
    expect(() => parseMot(good.split('\n').slice(0, 11).join('\n'))).toThrow(/no data rows/);
  });
});

describe('myogait .json', () => {
  it('reads the hand-written fixture', () => {
    const { track, meta } = parseMyogait(fixture('myogait_walk.json'));
    expect(validateLandmarks(track)).toEqual([]);
    expect(track.source.kind).toBe('myogait_json');
    expect(track.image).toEqual({ width: 1280, height: 720 });
    expect(meta).toMatchObject({ frames: 3, fps: 30 });
    expect(meta.used).toHaveLength(19);
    expect(meta.ignored).toEqual(['CENTER_OF_MASS']);
    expect(track.frames.map((f) => f.t_us)).toEqual([0, 33333, 66667]);
    expect(track.frames[0].pose![LM.nose * POSE_STRIDE]).toBe(0.528);
    expect(vis(track, 0, LM.left_ear)).toBe(0.4); // the file's own visibility is kept
    expect(vis(track, 0, LM.left_pinky)).toBe(0); // absent
    expect(track.camera.view_yaw_deg).toBe(90);
  });

  it('carries a full capture through unchanged (names in any case, lists of 33)', () => {
    const cap = captureLandmarks(walk, { duration_ms: 400, view_yaw_deg: 45 });
    const doc = {
      meta: { fps: 30, width: cap.image.width, height: cap.image.height },
      frames: cap.frames.map((f, i) => ({
        frame_idx: i,
        landmarks: Object.fromEntries(POSE_33.map((n, lm) => [i % 2 ? n.toUpperCase() : n, { x: f.pose![lm * 5], y: f.pose![lm * 5 + 1], z: f.pose![lm * 5 + 2], visibility: f.pose![lm * 5 + 3] }])),
      })),
    };
    const { track } = parseMyogait(JSON.stringify(doc), { view_yaw_deg: 45 });
    expect(track.frames).toHaveLength(cap.frames.length);
    for (let f = 0; f < cap.frames.length; f++) {
      expect(Math.abs(track.frames[f].t_us - cap.frames[f].t_us)).toBeLessThanOrEqual(1);
      for (let i = 0; i < N_POSE * POSE_STRIDE; i++) expect(Math.abs(track.frames[f].pose![i] - cap.frames[f].pose![i])).toBeLessThan(1e-12);
    }
    const asList = { meta: doc.meta, frames: cap.frames.map((f) => ({ landmarks: Array.from({ length: 33 }, (_, lm) => [f.pose![lm * 5], f.pose![lm * 5 + 1], f.pose![lm * 5 + 2], f.pose![lm * 5 + 3]]) })) };
    const fromList = parseMyogait(JSON.stringify(asList), { view_yaw_deg: 45 }).track;
    expect(fromList.frames[5].pose).toEqual(track.frames[5].pose);
  });

  it('refuses what it cannot read', () => {
    expect(() => parseMyogait('not json')).toThrow(/not JSON/);
    expect(() => parseMyogait('{"frames":[]}')).toThrow(/non-empty "frames"/);
    expect(() => parseMyogait('{"frames":[{"frame_idx":0}]}')).toThrow(/no "landmarks"/);
    expect(() => parseMyogait('{"frames":[{"landmarks":[[0,0],[1,1]]}]}')).toThrow(/a list needs 33/);
  });
});

describe('FreeMoCap .csv', () => {
  it('reads the hand-written fixture: millimetres, z up, gaps', () => {
    const { track, meta } = parseFreemocapCsv(fixture('freemocap_body_3d_xyz.csv'));
    expect(validateLandmarks(track)).toEqual([]);
    expect(track.source.kind).toBe('freemocap_csv');
    expect(meta).toMatchObject({ frames: 3, fps: 30 });
    expect(meta.used).toHaveLength(19);
    expect(meta.ignored).toEqual([]);
    const w = track.frames[0].pose_world!;
    // metres about the hip midpoint, MediaPipe signs: y down, z away from the camera
    expect(w[LM.left_hip * 3] - w[LM.right_hip * 3]).toBeCloseTo(0.18, 9);
    expect(w[LM.left_knee * 3 + 1]).toBeCloseTo(0.43, 9);
    expect(w[LM.nose * 3 + 1]).toBeCloseTo(-0.67, 9);
    expect(w[LM.nose * 3 + 2]).toBeCloseTo(-0.1, 9); // the file's -y is toward the camera
    // image landmarks agree with the metric ones at 300 px per metre
    const a = px(track, 0, LM.left_hip), b = px(track, 0, LM.left_knee);
    expect(b[1] - a[1]).toBeCloseTo(300 * 0.43, 6);
    expect(vis(track, 2, LM.right_foot_index)).toBe(0);
    expect(vis(track, 1, LM.right_foot_index)).toBe(1);
  });

  it('a walk written as a FreeMoCap table is solved in full 3D', () => {
    const head = POSE_33.flatMap((n) => [`body_${n}_x`, `body_${n}_y`, `body_${n}_z`]).join(',');
    const rows: string[] = [];
    for (let f = 0; f < N; f++) {
      const w = truthWorld(walk, (f * 1000) / FPS).landmarks;
      rows.push(w.map((p) => `${(p[0] * 1000).toFixed(3)},${(-p[2] * 1000).toFixed(3)},${(p[1] * 1000).toFixed(3)}`).join(','));
    }
    const { track } = parseFreemocapCsv([head, ...rows].join('\n'), { fps: FPS });
    const { r, err } = solveAgainst(walk, track, LIMB_BONES);
    expect(r.diagnostics.planar).toBe(false);
    expect(err.mean_deg).toBeLessThan(0.5);
    expect(err.max_deg).toBeLessThan(4);
    // y-up files (other exporters) are an option, and the wrong choice is visibly wrong
    const yUp = rows.map((_, f) => truthWorld(walk, (f * 1000) / FPS).landmarks.map((p) => `${p[0] * 1000},${p[1] * 1000},${p[2] * 1000}`).join(','));
    expect(solveAgainst(walk, parseFreemocapCsv([head, ...yUp].join('\n'), { fps: FPS, up_axis: 'y' }).track, LIMB_BONES).err.mean_deg).toBeLessThan(0.5);
    expect(solveAgainst(walk, parseFreemocapCsv([head, ...yUp].join('\n'), { fps: FPS, up_axis: 'z' }).track, LIMB_BONES).err.mean_deg).toBeGreaterThan(30);
  });

  it('refuses what it cannot read', () => {
    expect(() => parseFreemocapCsv('a,b,c\n1,2,3\n')).toThrow(/no <landmark>_x/);
    expect(() => parseFreemocapCsv('body_nose_x,body_nose_y,body_nose_z\n')).toThrow(/at least one row/);
    expect(() => parseFreemocapCsv(fixture('freemocap_body_3d_xyz.csv'), { fps: 0 })).toThrow(/fps/);
  });
});

describe('BVH', () => {
  const text = fixture('freemocap_walk.bvh');

  it('parses the hand-written hierarchy and motion', () => {
    const m = parseBvh(text);
    expect(m.joints).toHaveLength(22);
    expect(m.joints.filter((j) => j.end_site)).toHaveLength(5);
    expect(m.joints.reduce((s, j) => s + j.channels.length, 0)).toBe(54);
    expect(m.frames).toHaveLength(3);
    expect(m.frame_time_s).toBeCloseTo(0.033333, 9);
    expect(m.joints[1]).toMatchObject({ name: 'Spine', parent: 0, offset: [0, 10, 0] });
    const ix = (n: string): number => m.joints.findIndex((j) => j.name === n);
    // rest frame: every joint sits at the sum of its offsets
    const rest = bvhForwardKinematics(m, 0);
    expect(rest.pos[ix('LeftFoot')]).toEqual([9, 7, 0]);
    expect(rest.pos[ix('RightHand')]).toEqual([-18, 89, 0]);
    // frame 2: thigh 20 degrees forward (-X rotation), knee bent 30 the other way
    const p = bvhForwardKinematics(m, 1);
    const hip = p.pos[ix('LeftUpLeg')], knee = p.pos[ix('LeftLeg')], ankle = p.pos[ix('LeftFoot')];
    expect(hip).toEqual([9, 92.5, 2]);
    expect(knee[2] - hip[2]).toBeCloseTo(44 * Math.sin((20 * Math.PI) / 180), 9);
    expect(knee[1] - hip[1]).toBeCloseTo(-44 * Math.cos((20 * Math.PI) / 180), 9);
    expect(ankle[2] - knee[2]).toBeCloseTo(-42 * Math.sin((10 * Math.PI) / 180), 9);
    // frame 3 turns the whole body 10 degrees about the vertical: the left hip goes back
    const t = bvhForwardKinematics(m, 2);
    expect(t.pos[ix('LeftUpLeg')][2] - 4).toBeCloseTo(-9 * Math.sin((10 * Math.PI) / 180), 9);
  });

  it('turns the joints into landmarks the solver can use', () => {
    const { track, meta } = parseBvhLandmarks(text);
    expect(validateLandmarks(track)).toEqual([]);
    expect(track.source.kind).toBe('bvh');
    expect(meta.frames).toBe(3);
    expect(meta.fps).toBeCloseTo(30, 2);
    expect(meta.used).toEqual(['Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']);
    expect(meta.ignored).toEqual(['Hips', 'Spine']);
    const w = track.frames[1].pose_world!;
    // centimetres to metres; the left knee is forward (toward the camera: negative z) and below the hip (positive y)
    expect(w[LM.left_hip * 3] - w[LM.right_hip * 3]).toBeCloseTo(0.18, 9);
    expect(w[LM.left_knee * 3 + 2]).toBeCloseTo(-0.44 * Math.sin((20 * Math.PI) / 180), 6);
    expect(w[LM.left_knee * 3 + 1]).toBeCloseTo(0.44 * Math.cos((20 * Math.PI) / 180), 6);
    // nose ahead of the ears, ears left and right of the head
    expect(w[LM.nose * 3 + 2]).toBeLessThan(w[LM.left_ear * 3 + 2]);
    expect(w[LM.left_ear * 3]).toBeGreaterThan(w[LM.right_ear * 3]);
    // heels behind the ankles, on the level of the toes
    expect(w[LM.left_heel * 3 + 2]).toBeGreaterThan(track.frames[0].pose_world![LM.left_ankle * 3 + 2] - 1);
    expect(track.frames[0].pose_world![LM.left_heel * 3 + 2]).toBeGreaterThan(track.frames[0].pose_world![LM.left_ankle * 3 + 2]);
    // a z-up file (Blender export) with the same content gives the same landmarks
    const zUp = text.replace(/OFFSET (\S+) (\S+) (\S+)/g, (_, x, y, z) => `OFFSET ${x} ${-Number(z)} ${y}`)
      .replace(/Xposition Yposition Zposition Zrotation Xrotation Yrotation/, 'Xposition Zposition Yposition Yrotation Xrotation Zrotation')
      .replace(/CHANNELS 3 Zrotation Xrotation Yrotation/g, 'CHANNELS 3 Yrotation Xrotation Zrotation');
    // (positions: file y = -forward, file z = up; a rotation about old z is one about new -y, about old y one about new z)
    const m = parseBvh(zUp);
    for (const row of m.frames) {
      [row[1], row[2]] = [row[2], row[1]];
      row[2] = -row[2];
      for (let c = 3; c < row.length; c += 3) row[c] = -row[c];
    }
    const serial = zUp.slice(0, zUp.indexOf('Frame Time:')) + `Frame Time: ${m.frame_time_s}\n` + m.frames.map((r) => r.join(' ')).join('\n') + '\n';
    const z = parseBvhLandmarks(serial, { up_axis: 'z' }).track;
    for (let f = 0; f < 3; f++) for (let i = 0; i < N_POSE * 3; i++) expect(Math.abs(z.frames[f].pose_world![i] - track.frames[f].pose_world![i])).toBeLessThan(1e-9);
  });

  it('names joints of the common rigs', () => {
    expect(bvhJointRole('LeftUpLeg')).toBe('left_hip');
    expect(bvhJointRole('mixamorig:RightForeArm')).toBeNull(); // a prefixed name is not guessed at
    expect(bvhJointRole('RightForeArm')).toBe('right_elbow');
    expect(bvhJointRole('thigh.L')).toBe('left_hip');
    expect(bvhJointRole('shin.R')).toBe('right_knee');
    expect(bvhJointRole('leg.L')).toBe('left_knee');
    expect(bvhJointRole('upper_arm.R')).toBe('right_shoulder');
    expect(bvhJointRole('lFoot')).toBe('left_ankle');
    expect(bvhJointRole('LeftShoulder')).toBeNull(); // the clavicle is not the shoulder joint
    expect(bvhJointRole('LowerBack')).toBeNull();
    expect(bvhJointRole('Head')).toBe('head');
  });

  it('refuses broken files', () => {
    expect(() => parseBvh('MOTION\nFrames: 1')).toThrow(/expected HIERARCHY/);
    expect(() => parseBvh(text.slice(0, 400))).toThrow(/ends/);
    expect(() => parseBvh(text.replace('Frames: 3', 'Frames: 4'))).toThrow(/ends early/);
    expect(() => parseBvh(text.replace('0.0 92.5 2.0', '0.0 abc 2.0'))).toThrow(/not a number/);
    expect(() => parseBvhLandmarks(text.replace(/LeftLeg/g, 'Tail'))).toThrow(/no joint found for left_knee/);
    expect(() => bvhForwardKinematics(parseBvh(text.replace('Xposition Yposition', 'Xscale Yposition')), 0)).toThrow(/unknown channel/);
  });
});

function hexBytes(text: string): Uint8Array {
  const clean = text.split(/\r?\n/).map((l) => l.replace(/;.*$/, '')).join(' ');
  return Uint8Array.from((clean.match(/[0-9a-fA-F]{2}/g) ?? []).map((h) => parseInt(h, 16)));
}

/** One VMC datagram for a truth pose: local transforms in Unity axes, as a sender would write them. */
function vmcPacket(clip: TruthClip, t_ms: number, withTime: boolean): Uint8Array {
  const s = clip.sample(t_ms);
  const w = truthWorld(clip, t_ms).posed;
  const info = clip.info;
  const msgs: Uint8Array[] = [];
  if (withTime) msgs.push(encodeOscMessage('/VMC/Ext/T', [t_ms / 1000]));
  msgs.push(encodeOscMessage('/VMC/Ext/Root/Pos', ['root', 0, 0, 0, 0, 0, 0, 1]));
  for (const name of Object.keys(VMC_PARENT)) {
    const b = info.index[name];
    if (b === undefined) continue;
    const parent = VMC_PARENT[name];
    const pb = parent === null ? -1 : info.index[parent];
    // VMC bones have identity rest rotations; ours do not, so the sender's "rotation" is rest-relative
    const rel = (k: number): Quat => qMul(w.rot[k], qConj(info.restWorldRot[k]));
    const pRot: Quat = pb < 0 ? [0, 0, 0, 1] : rel(pb);
    const pPos: Vec3 = pb < 0 ? [0, 0, 0] : w.pos[pb];
    const lp = qRotate(qConj(pRot), [w.pos[b][0] - pPos[0], w.pos[b][1] - pPos[1], w.pos[b][2] - pPos[2]]);
    const lr = qMul(qConj(pRot), rel(b));
    msgs.push(encodeOscMessage('/VMC/Ext/Bone/Pos', [name, -lp[0], lp[1], lp[2], lr[0], -lr[1], -lr[2], lr[3]]));
  }
  void s;
  return encodeOscBundle(msgs);
}

describe('OSC and VMC', () => {
  it('decodes the hand-written datagram', () => {
    const bytes = hexBytes(fixture('vmc_frame.hex'));
    expect(bytes).toHaveLength(112);
    const msgs = decodeOsc(bytes);
    expect(msgs.map((m) => m.address)).toEqual(['/VMC/Ext/T', '/VMC/Ext/Bone/Pos']);
    expect(msgs[0]).toMatchObject({ types: 'f', args: [1.5], time_s: null });
    expect(msgs[1].types).toBe('sfffffff');
    expect(msgs[1].args[0]).toBe('Hips');
    expect(msgs[1].args.slice(1, 4)).toEqual([0.5, 1, 0.25]);
    const frame = new VmcAssembler().push(bytes)!;
    expect(frame.time_s).toBe(1.5);
    // Unity's left-handed axes become ours: x flips, and a quarter turn about +y turns the other way
    expect(frame.bones.Hips.pos).toEqual([-0.5, 1, 0.25]);
    const fwd = qRotate(frame.bones.Hips.rot, [0, 0, 1]);
    expect(fwd[0]).toBeCloseTo(-1, 6);
    expect(fwd[2]).toBeCloseTo(0, 6);
  });

  it('round-trips messages and bundles, every supported argument type', () => {
    const m = encodeOscMessage('/a/b', [7, 0.25, 'hello', -3], 'ifsi');
    expect(m.length % 4).toBe(0);
    expect(decodeOsc(m)).toEqual([{ address: '/a/b', types: 'ifsi', args: [7, 0.25, 'hello', -3], time_s: null }]);
    const b = encodeOscBundle([m, encodeOscBundle([encodeOscMessage('/c', [])])]);
    expect(decodeOsc(b).map((x) => x.address)).toEqual(['/a/b', '/c']);
    // double, int64, blob, booleans and nil, written by hand
    const raw = Uint8Array.from([
      0x2f, 0x78, 0, 0, 0x2c, 0x64, 0x68, 0x62, 0x54, 0x46, 0x4e, 0,
      0x3f, 0xf8, 0, 0, 0, 0, 0, 0, // 1.5
      0, 0, 0, 0, 0, 0, 0, 42,
      0, 0, 0, 3, 9, 8, 7, 0,
    ]);
    const d = decodeOsc(raw)[0];
    expect(d.types).toBe('dhbTFN');
    expect(d.args[0]).toBe(1.5);
    expect(d.args[1]).toBe(42n);
    expect(Array.from(d.args[2] as Uint8Array)).toEqual([9, 8, 7]);
    expect(d.args.slice(3)).toEqual([true, false, null]);
    // a bundle's time tag reaches its messages (seconds since 1900)
    const timed = encodeOscBundle([encodeOscMessage('/c', [])]);
    new DataView(timed.buffer).setUint32(8, 100);
    new DataView(timed.buffer).setUint32(12, 0x80000000);
    expect(decodeOsc(timed)[0].time_s).toBe(100.5);
  });

  it('refuses malformed packets', () => {
    const good = hexBytes(fixture('vmc_frame.hex'));
    expect(() => decodeOsc(new Uint8Array(0))).toThrow(/multiple of 4/);
    expect(() => decodeOsc(good.subarray(0, 110))).toThrow(/multiple of 4/);
    expect(() => decodeOsc(good.subarray(0, 100))).toThrow(/does not fit/);
    expect(() => decodeOsc(Uint8Array.from([0x41, 0x42, 0, 0]))).toThrow(/start with \//);
    expect(() => decodeOsc(Uint8Array.from([0x2f, 0x61, 0, 0, 0x66, 0, 0, 0]))).toThrow(/comma/);
    expect(() => decodeOsc(Uint8Array.from([0x2f, 0x61, 0, 0, 0x2c, 0x66, 0, 0]))).toThrow(/cut short/);
    expect(() => decodeOsc(Uint8Array.from([0x2f, 0x61, 0, 0, 0x2c, 0x7a, 0, 0]))).toThrow(/not supported/);
    expect(() => decodeOsc(Uint8Array.from([0x2f, 0x61, 0x62, 0x63]))).toThrow(/runs off the end/);
    expect(() => new VmcAssembler().push(encodeOscMessage('/VMC/Ext/Bone/Pos', ['Hips', 0, 0, 0]))).toThrow(/7 numbers/);
    const asm = new VmcAssembler();
    expect(asm.push(encodeOscMessage('/something/else', [1]))).toBeNull();
    expect(asm.unknown).toBe(1);
  });

  it('a recorded VMC stream goes through the offline solver and matches the performance', () => {
    const rec = new VmcRecorder();
    for (let f = 0; f < N; f++) rec.push(vmcPacket(walk, (f * 1000) / FPS, true), 99 + f); // the sender's clock wins over arrival time
    expect(rec.frames).toHaveLength(N);
    expect(rec.t_s[1] - rec.t_s[0]).toBeCloseTo(1 / FPS, 6);
    // world joints rebuilt from the local transforms land on the truth joints
    const w = vmcWorld(rec.frames[10]);
    const truth = truthWorld(walk, (10 * 1000) / FPS);
    for (const name of ['LeftLowerLeg', 'RightFoot', 'LeftHand', 'Head']) {
      const p = truth.posed.pos[walk.info.index[name]];
      for (let a = 0; a < 3; a++) expect(Math.abs(w[name].pos[a] - p[a])).toBeLessThan(2e-6);
    }
    const pts = vmcLandmarkPoints(rec.frames[10]);
    for (const lm of [LM.left_knee, LM.right_wrist, LM.nose, LM.left_ear]) for (let a = 0; a < 3; a++) expect(Math.abs(pts[lm]![a] - truth.landmarks[lm][a])).toBeLessThan(2e-6);
    const track = rec.toLandmarks();
    expect(track.source.kind).toBe('vmc_osc');
    const { err } = solveAgainst(walk, track, LIMB_BONES);
    expect(err.mean_deg).toBeLessThan(0.5);
    expect(err.max_deg).toBeLessThan(4);
    // without the sender's clock the arrival time is used; a datagram that arrives late is dropped
    const rec2 = new VmcRecorder();
    expect(rec2.push(vmcPacket(walk, 0, false), 10)).not.toBeNull();
    expect(rec2.push(vmcPacket(walk, 33, false), 9.9)).toBeNull();
    expect(rec2.push(vmcPacket(walk, 66, false), 10.066)).not.toBeNull();
    expect(rec2.t_s).toEqual([10, 10.066]);
    expect(() => new VmcRecorder().toLandmarks()).toThrow(/nothing was recorded/);
  });

  it('the live pose is smoothed by the 1-Euro filter: steadier than the input, and late (preview only)', () => {
    const live = new VmcLive();
    expect(live.preview_only).toBe(true);
    const turn = (deg: number): Uint8Array => {
      const h = (deg * Math.PI) / 360;
      return encodeOscMessage('/VMC/Ext/Bone/Pos', ['LeftUpperArm', 0, 0, 0, Math.sin(h), 0, 0, Math.cos(h)]);
    };
    const angle = (q: Quat): number => 2 * Math.atan2(q[0], q[3]) * RAD;
    // a still pose with +-2 degrees of alternating jitter is steadier coming out
    let spread = 0;
    for (let i = 0; i < 90; i++) {
      const p = live.push(turn(30 + (i % 2 ? 2 : -2)), i / 60)!;
      if (i >= 60) spread = Math.max(spread, Math.abs(angle(p.bones.LeftUpperArm) - 30));
    }
    expect(spread).toBeLessThan(1);
    // a sudden move is followed, but not at once: that lag is why this never feeds an export
    const first = live.push(turn(90), 90 / 60)!;
    expect(angle(first.bones.LeftUpperArm)).toBeGreaterThan(31);
    expect(angle(first.bones.LeftUpperArm)).toBeLessThan(80);
    let last = first;
    for (let i = 91; i < 150; i++) last = live.push(turn(90), i / 60)!;
    expect(angle(last.bones.LeftUpperArm)).toBeCloseTo(90, 0);
    // a datagram with no pose in it leaves the pose as it was
    expect(live.push(encodeOscMessage('/VMC/Ext/OK', [1], 'i'), 3)).toBe(last);
  });
});
