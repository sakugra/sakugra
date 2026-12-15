import { describe, expect, it } from 'vitest';
import {
  ARKIT_52, LM, N_BLEND, N_FACE, N_HAND, N_POSE, POSE_STRIDE, captureLandmarks, conditionLandmarks, mediapipeResultToFrame, mediapipeTrack, readLandmarks, synthWalkTruth, unmirrorLandmarks, writeLandmarks,
  type MediapipeFaceResult, type MediapipeHandResult, type MediapipeLandmark, type MediapipePoseResult,
} from '../src/index.ts';

/** A fake PoseLandmarker result: landmark i at (0.3 + i/100, 0.2 + i/200), wrists where the test wants them. */
function fakePose(leftWrist: [number, number] = [0.7, 0.5], rightWrist: [number, number] = [0.3, 0.5]): MediapipePoseResult {
  const landmarks: MediapipeLandmark[] = Array.from({ length: N_POSE }, (_, i) => ({ x: 0.3 + i / 100, y: 0.2 + i / 200, z: -i / 1000, visibility: 0.9 - i / 1000 }));
  landmarks[LM.left_wrist] = { x: leftWrist[0], y: leftWrist[1], z: -0.1, visibility: 0.95 };
  landmarks[LM.right_wrist] = { x: rightWrist[0], y: rightWrist[1], z: -0.1, visibility: 0.9 };
  const worldLandmarks: MediapipeLandmark[] = Array.from({ length: N_POSE }, (_, i) => ({ x: i / 100, y: -i / 100, z: i / 1000, visibility: 0.9 }));
  return { landmarks: [landmarks], worldLandmarks: [worldLandmarks] };
}

/** A fake hand: 21 points fanning out from a wrist. */
const fakeHand = (wrist: [number, number]): MediapipeLandmark[] => Array.from({ length: N_HAND }, (_, i) => ({ x: wrist[0] + i * 0.002, y: wrist[1] - i * 0.003, z: -i * 0.001 }));

function fakeHands(wrists: [number, number][], labels: string[]): MediapipeHandResult {
  return { landmarks: wrists.map(fakeHand), handedness: labels.map((l) => [{ categoryName: l, displayName: l, score: 0.97, index: l === 'Left' ? 0 : 1 }]) };
}

function fakeFace(points = N_FACE): MediapipeFaceResult {
  return {
    faceLandmarks: [Array.from({ length: points }, (_, i) => ({ x: 0.4 + (i % 40) / 400, y: 0.1 + i / 4780, z: -0.01 * (i % 7) }))],
    // the task's own order, scores that name their index
    faceBlendshapes: [{ categories: ARKIT_52.map((n, i) => ({ categoryName: n, displayName: '', score: i / 100, index: i })) }],
  };
}

describe('MediaPipe results to .landmarks.json frames', () => {
  it('maps pose, both hands, 478 face points and 52 blendshapes of one video frame', () => {
    const notes: string[] = [];
    const f = mediapipeResultToFrame({ pose: fakePose(), hands: fakeHands([[0.31, 0.51], [0.69, 0.5]], ['Left', 'Right']), face: fakeFace() }, 1234.5, { notes });
    expect(notes).toEqual([]);
    expect(f.t_us).toBe(1234500);
    expect(f.pose).toHaveLength(N_POSE * POSE_STRIDE);
    expect(f.pose!.slice(LM.nose * 5, LM.nose * 5 + 5)).toEqual([0.3, 0.2, -0, 0.9, 0.9]);
    expect(f.pose!.slice(LM.left_wrist * 5, LM.left_wrist * 5 + 5)).toEqual([0.7, 0.5, -0.1, 0.95, 0.95]); // presence falls back to visibility
    expect(f.pose_world).toHaveLength(N_POSE * 3);
    expect(f.pose_world!.slice(3, 6)).toEqual([0.01, -0.01, 0.001]);
    // hands by the wrist they sit on, not by the order or the label the hand task gave
    expect(f.hand_r!.slice(0, 3)).toEqual([0.31, 0.51, -0]);
    expect(f.hand_l!.slice(0, 3)).toEqual([0.69, 0.5, -0]);
    expect(f.hand_l).toHaveLength(N_HAND * 3);
    expect(f.face).toHaveLength(N_FACE * 3);
    expect(f.face!.slice(3, 6)).toEqual([0.4 + 1 / 400, 0.1 + 1 / 4780, -0.01]);
    expect(f.blendshapes).toHaveLength(N_BLEND);
    expect(f.blendshapes![ARKIT_52.indexOf('jawOpen')]).toBe(ARKIT_52.indexOf('jawOpen') / 100);
  });

  it('puts blendshapes in the canonical order whatever order the task reports them in', () => {
    const face = fakeFace();
    const shuffled = face.faceBlendshapes![0].categories.slice().reverse();
    const f = mediapipeResultToFrame({ face: { ...face, faceBlendshapes: [{ categories: shuffled }] } }, 0);
    for (let i = 0; i < N_BLEND; i++) expect(f.blendshapes![i]).toBe(i / 100);
    // a name the format does not know is noted and left out; missing ones read 0
    const notes: string[] = [];
    const some = mediapipeResultToFrame({ face: { ...face, faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.7 }, { categoryName: 'earWiggleLeft', score: 0.9 }] }] } }, 0, { notes });
    expect(some.blendshapes![ARKIT_52.indexOf('jawOpen')]).toBe(0.7);
    expect(some.blendshapes!.reduce((a, b) => a + b, 0)).toBeCloseTo(0.7, 12);
    expect(notes).toEqual(['blendshapes: unknown or unscored category earWiggleLeft; ignored']);
  });

  it('one hand, crossed hands and a bystander hand go where the pose says', () => {
    const pose = fakePose([0.7, 0.5], [0.3, 0.5]);
    const one = mediapipeResultToFrame({ pose, hands: fakeHands([[0.71, 0.49]], ['Left']) }, 0);
    expect(one.hand_l!.slice(0, 2)).toEqual([0.71, 0.49]);
    expect(one.hand_r).toBeNull();
    // arms crossed: the subject's left wrist is on image left; the hands still follow the wrists
    const crossed = mediapipeResultToFrame({ pose: fakePose([0.35, 0.5], [0.65, 0.5]), hands: fakeHands([[0.36, 0.5], [0.64, 0.5]], ['Right', 'Left']) }, 0);
    expect(crossed.hand_l!.slice(0, 2)).toEqual([0.36, 0.5]);
    expect(crossed.hand_r!.slice(0, 2)).toEqual([0.64, 0.5]);
    // two hands near one wrist: the nearer takes it, the other may take the far wrist only if it is in reach
    const notes: string[] = [];
    const crowd = mediapipeResultToFrame({ pose, hands: fakeHands([[0.72, 0.5], [0.7, 0.51], [0.05, 0.9]], ['Left', 'Left', 'Right']) }, 0, { notes });
    expect(crowd.hand_l!.slice(0, 2)).toEqual([0.7, 0.51]);
    expect(crowd.hand_r).toBeNull();
    expect(notes).toEqual(['hands: 2 not on a wrist of person 0; dropped']);
  });

  it('without a pose the hand label is used, exchanged (the hand task assumes a mirrored image)', () => {
    const notes: string[] = [];
    const f = mediapipeResultToFrame({ hands: fakeHands([[0.2, 0.5], [0.8, 0.5]], ['Left', 'Right']) }, 0, { notes });
    expect(f.pose).toBeNull();
    expect(f.hand_r!.slice(0, 2)).toEqual([0.2, 0.5]);
    expect(f.hand_l!.slice(0, 2)).toEqual([0.8, 0.5]);
    // the older result field name is read too; an unlabelled hand is not guessed at
    const old = mediapipeResultToFrame({ hands: { landmarks: [fakeHand([0.2, 0.5]), fakeHand([0.5, 0.5])], handednesses: [[{ categoryName: 'Right', score: 0.9 }], []] } }, 0, { notes });
    expect(old.hand_l!.slice(0, 2)).toEqual([0.2, 0.5]);
    expect(old.hand_r).toBeNull();
    expect(notes).toEqual(['hands: a hand without a pose and without a Left/Right label; dropped']);
  });

  it('nothing detected is a frame of nulls, and malformed parts are dropped with a note, never guessed', () => {
    expect(mediapipeResultToFrame({}, 40)).toEqual({ t_us: 40000, pose: null, pose_world: null, hand_l: null, hand_r: null, face: null, blendshapes: null });
    expect(mediapipeResultToFrame({ pose: { landmarks: [] }, hands: { landmarks: [] }, face: { faceLandmarks: [] } }, 40).pose).toBeNull();
    const notes: string[] = [];
    const bad = fakePose();
    bad.landmarks[0] = bad.landmarks[0].slice(0, 17); // a 17-point body model is not this layout
    const f = mediapipeResultToFrame({ pose: bad, hands: { landmarks: [fakeHand([0.3, 0.5]).slice(0, 20)], handedness: [[{ categoryName: 'Left', score: 1 }]] }, face: fakeFace(468) }, 0, { notes });
    expect(f).toEqual({ t_us: 0, pose: null, pose_world: null, hand_l: null, hand_r: null, face: null, blendshapes: null });
    expect(notes).toEqual(['pose: 17 landmarks, expected 33; dropped', 'hand 0: 20 landmarks, expected 21; dropped', 'face: 468 landmarks, expected 478 (the model with iris refinement); dropped']);
    const nan = fakePose();
    nan.landmarks[0][5] = { x: Number.NaN, y: 0.5 };
    expect(mediapipeResultToFrame({ pose: nan }, 0).pose).toBeNull();
    expect(() => mediapipeResultToFrame({}, -1)).toThrow(/timestamp/);
    expect(() => mediapipeResultToFrame({}, Number.NaN)).toThrow(/timestamp/);
    // a second person is only taken when asked for
    const two = fakePose();
    two.landmarks.push(two.landmarks[0].map((p) => ({ ...p, x: p.x + 0.1 })));
    two.worldLandmarks!.push(two.worldLandmarks![0]);
    expect(mediapipeResultToFrame({ pose: two }, 0, { person: 1 }).pose![0]).toBeCloseTo(0.4, 12);
    expect(mediapipeResultToFrame({ pose: two }, 0, { person: 2 }).pose).toBeNull();
  });

  it('frames become a valid track that survives the canonical writer and feeds stage 2', () => {
    // a real capture, replayed as if MediaPipe had produced it frame by frame
    const cap = captureLandmarks(synthWalkTruth(), { duration_ms: 600 });
    const frames = cap.frames.map((fr) => {
      const landmarks = Array.from({ length: N_POSE }, (_, i) => ({ x: fr.pose![i * 5], y: fr.pose![i * 5 + 1], z: fr.pose![i * 5 + 2], visibility: fr.pose![i * 5 + 3] }));
      const worldLandmarks = Array.from({ length: N_POSE }, (_, i) => ({ x: fr.pose_world![i * 3], y: fr.pose_world![i * 3 + 1], z: fr.pose_world![i * 3 + 2] }));
      return mediapipeResultToFrame({ pose: { landmarks: [landmarks], worldLandmarks: [worldLandmarks] }, face: fakeFace() }, fr.t_us / 1000);
    });
    // the video element delivered one frame twice, and one frame had no detection
    frames.splice(5, 0, { ...frames[4] });
    frames[9] = mediapipeResultToFrame({}, frames[9].t_us / 1000);
    const { track, dropped_frames } = mediapipeTrack(frames, { image: cap.image, mirrored: false, view_yaw_deg: 0, detail: 'test' });
    expect(dropped_frames).toBe(1);
    expect(track.source).toEqual({ kind: 'mediapipe_tasks', detail: 'test' });
    expect(track.frames).toHaveLength(cap.frames.length);
    expect(track.frames.map((f) => f.t_us)).toEqual(cap.frames.map((f) => f.t_us));
    const text = writeLandmarks(track);
    expect(writeLandmarks(readLandmarks(text))).toBe(text);
    const cond = conditionLandmarks(track);
    expect(cond.diagnostics.frames_in).toBe(cap.frames.length);
    expect(cond.diagnostics.samples_bridged).toBeGreaterThanOrEqual(N_POSE); // the empty frame is a gap, bridged
    expect(() => mediapipeTrack([], { image: cap.image, mirrored: false, view_yaw_deg: 0 })).toThrow(/no frames/);
    expect(() => mediapipeTrack(frames, { image: { width: 0, height: 720 }, mirrored: false, view_yaw_deg: 0 })).toThrow(/not valid/);
  });

  it('a selfie-mirrored capture is un-mirrored once, pose and hands together', () => {
    // mirrored image: the pose task calls the wrist on image right "left"; the hand on it goes with it
    const f = mediapipeResultToFrame({ pose: fakePose([0.7, 0.5], [0.3, 0.5]), hands: fakeHands([[0.7, 0.5]], ['Right']) }, 0);
    const { track } = mediapipeTrack([f], { image: { width: 640, height: 480 }, mirrored: true, view_yaw_deg: 0 });
    expect(track.camera.mirrored).toBe(true);
    const u = unmirrorLandmarks(track);
    expect(u.camera.mirrored).toBe(false);
    // after un-mirroring that wrist is the subject's right one, at 1 - x, and its hand is hand_r
    expect(u.frames[0].pose![LM.right_wrist * 5]).toBeCloseTo(0.3, 12);
    expect(u.frames[0].hand_r![0]).toBeCloseTo(0.3, 12);
    expect(u.frames[0].hand_l).toBeNull();
  });
});
