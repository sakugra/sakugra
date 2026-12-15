/**
 * Wave 1D: Monocular Z-Depth Regularizer, C1 Loop-Seam Closer,
 * Salient Sakuga Keypose Extractor, and 8-Direction Turntable Bridge.
 *
 * Pure TypeScript, detMath-clean, deterministic UTF-8 LF.
 */
import {
  clamp, vAdd, vSub, type KeyposeExtractOptions, type KeyposeExtractResult,
  type SakugaKeypose, type SakugaKeyposeKind, type Vec3,
} from '@sakugra/contracts';
import {
  poseFramePoints, retargetPoseSequenceToHumanoid,
  type HumanoidRetargetResult, type PoseLandmarkFrame, type RetargetedHumanoidFrame,
} from './humanoidRetarget.ts';
import { LM } from './landmarks.ts';
import { hyp, median } from './math3.ts';
import { bake8DirMocapSpriteSheet, type TurntableBakeOptions, type TurntableSheet } from './turntableBake.ts';

export interface DepthRegularizeOptions {
  maxForeshortenRatio?: number;
  bilateralSymmetryWeight?: number;
}
export interface DepthRegularizeResult {
  frames: PoseLandmarkFrame[];
  maxDepthClampDelta: number;
  maxBoneLengthErrorPct: number;
}
export interface LoopSeamCloseResult {
  frames: PoseLandmarkFrame[];
  seamPositionDelta: number;
  seamVelocityDelta: number;
}
export interface SakugaKeyposeExtraction {
  regularizedFrames: PoseLandmarkFrame[];
  retargeted: HumanoidRetargetResult;
  keyposes: SakugaKeypose[];
  summary: KeyposeExtractResult;
  maxDepthClampDelta: number;
}

const hypV = (v: Vec3): number => hyp(v[0], v[1], v[2]);
const d3 = (a: Vec3, b: Vec3): number => hyp(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const mid3 = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];

const CORE_PAIRS: readonly [[number, number], [number, number]][] = [
  [[LM.left_shoulder, LM.left_elbow], [LM.right_shoulder, LM.right_elbow]],
  [[LM.left_elbow, LM.left_wrist], [LM.right_elbow, LM.right_wrist]],
  [[LM.left_hip, LM.left_knee], [LM.right_hip, LM.right_knee]],
  [[LM.left_knee, LM.left_ankle], [LM.right_knee, LM.right_ankle]],
];
const DISTAL_PAIRS: readonly [[number, number], [number, number]][] = [
  [[LM.left_wrist, LM.left_index], [LM.right_wrist, LM.right_index]],
  [[LM.left_wrist, LM.left_pinky], [LM.right_wrist, LM.right_pinky]],
  [[LM.left_wrist, LM.left_thumb], [LM.right_wrist, LM.right_thumb]],
  [[LM.left_ankle, LM.left_heel], [LM.right_ankle, LM.right_heel]],
  [[LM.left_heel, LM.left_foot_index], [LM.right_heel, LM.right_foot_index]],
  [[LM.nose, LM.left_eye], [LM.nose, LM.right_eye]],
  [[LM.nose, LM.left_eye_inner], [LM.nose, LM.right_eye_inner]],
  [[LM.nose, LM.left_eye_outer], [LM.nose, LM.right_eye_outer]],
  [[LM.nose, LM.mouth_left], [LM.nose, LM.mouth_right]],
];

const winMed = (a: readonly number[], i: number, r: number): number =>
  median(a.slice(Math.max(0, i - r), Math.min(a.length, i + r + 1)));

function symLens(lVals: readonly number[], rVals: readonly number[], w: number): [number, number] {
  const l = median(lVals), r = median(rVals), s = 0.5 * (l + r);
  return [(1 - w) * l + w * s, (1 - w) * r + w * s];
}

function maxDzBound(dx: number, dy: number, len: number, maxF: number): number {
  return Math.min(Math.sqrt(Math.max(0, len * len - dx * dx - dy * dy)), len * maxF);
}

function clampZ(
  pts: Vec3[][], raw: Vec3[][] | null, pReg: (i: number) => Vec3, pRaw: ((i: number) => Vec3) | null,
  child: number, len: number, maxF: number,
): void {
  if (len <= 1e-6) return;
  const dzRaw = raw && pRaw ? raw.map((p, i) => p[child][2] - pRaw(i)[2]) : null;
  for (let i = 0; i < pts.length; i++) {
    const p = pReg(i), c = pts[i][child];
    const maxDz = maxDzBound(c[0] - p[0], c[1] - p[1], len, maxF);
    let dz = (raw ? raw[i][child][2] : c[2]) - p[2];
    if (dzRaw) {
      const med = winMed(dzRaw, i, 3);
      const inv = dz * med < 0 && Math.abs(dz - med) > 0.75 * len;
      if (Math.abs(dz) > maxDz || inv) {
        dz = Math.abs(med) <= maxDz * 1.05 && (inv || Math.abs(dz - med) > 0.5 * maxDz)
          ? clamp(med, -maxDz, maxDz) : clamp(dz, -maxDz, maxDz);
      }
      c[2] = p[2] + dz;
    } else if (Math.abs(dz) > maxDz) {
      c[2] = p[2] + clamp(dz, -maxDz, maxDz);
    }
  }
}

function regularizeDetailed(
  frames: readonly PoseLandmarkFrame[], opts: DepthRegularizeOptions = {},
): DepthRegularizeResult & { perFrameClampDelta: number[] } {
  const n = frames.length;
  if (n === 0) return { frames: [], maxDepthClampDelta: 0, maxBoneLengthErrorPct: 0, perFrameClampDelta: [] };

  const maxF = clamp(opts.maxForeshortenRatio ?? 0.985, 0.1, 1.0);
  const symW = clamp(opts.bilateralSymmetryWeight ?? 0.9, 0, 1);
  const raw = frames.map((f) => poseFramePoints(f, 'yup'));
  const pts = frames.map((f) => poseFramePoints(f, 'yup'));
  const hipRaw = raw.map((p) => mid3(p[LM.left_hip], p[LM.right_hip]));
  const shRaw = raw.map((p) => mid3(p[LM.left_shoulder], p[LM.right_shoulder]));

  const hipZ = hipRaw.map((p) => p[2]);
  for (let i = 0; i < n; i++) {
    const mz = winMed(hipZ, i, 3);
    if (Math.abs(hipRaw[i][2] - mz) > 0.12) {
      const dz = mz - hipRaw[i][2];
      pts[i][LM.left_hip][2] += dz;
      pts[i][LM.right_hip][2] += dz;
    }
  }

  const [tgtHipL, tgtHipR] = symLens(raw.map((p, i) => d3(hipRaw[i], p[LM.left_hip])), raw.map((p, i) => d3(hipRaw[i], p[LM.right_hip])), symW);
  const torsoLen = median(raw.map((_, i) => d3(hipRaw[i], shRaw[i])));
  const [tgtShL, tgtShR] = symLens(raw.map((p, i) => d3(shRaw[i], p[LM.left_shoulder])), raw.map((p, i) => d3(shRaw[i], p[LM.right_shoulder])), symW);
  const noseLen = median(raw.map((p, i) => d3(shRaw[i], p[LM.nose])));
  const [tgtEarL, tgtEarR] = symLens(raw.map((p, i) => d3(shRaw[i], p[LM.left_ear])), raw.map((p, i) => d3(shRaw[i], p[LM.right_ear])), symW);
  const coreTgts = CORE_PAIRS.map(([l, r]) => symLens(raw.map((p) => d3(p[l[0]], p[l[1]])), raw.map((p) => d3(p[r[0]], p[r[1]])), symW));
  const distTgts = DISTAL_PAIRS.map(([l, r]) => symLens(raw.map((p) => d3(p[l[0]], p[l[1]])), raw.map((p) => d3(p[r[0]], p[r[1]])), symW));

  const hipM0 = pts.map((p) => mid3(p[LM.left_hip], p[LM.right_hip]));
  const shReg: Vec3[] = shRaw.map((s) => [s[0], s[1], s[2]]);
  const dzTorso = shRaw.map((s, i) => s[2] - hipRaw[i][2]);
  for (let i = 0; i < n; i++) {
    const maxDz = maxDzBound(shRaw[i][0] - hipM0[i][0], shRaw[i][1] - hipM0[i][1], torsoLen, maxF);
    let dz = shRaw[i][2] - hipM0[i][2];
    const med = winMed(dzTorso, i, 3);
    if (Math.abs(dz) > maxDz || (dz * med < 0 && Math.abs(dz - med) > 0.75 * torsoLen)) {
      dz = Math.abs(med) <= maxDz * 1.05 ? clamp(med, -maxDz, maxDz) : clamp(dz, -maxDz, maxDz);
    }
    shReg[i][2] = hipM0[i][2] + dz;
  }

  const gHip = (i: number): Vec3 => hipRaw[i], gSh = (i: number): Vec3 => shRaw[i], gShR = (i: number): Vec3 => shReg[i];
  clampZ(pts, raw, gHip, gHip, LM.left_hip, tgtHipL, maxF);
  clampZ(pts, raw, gHip, gHip, LM.right_hip, tgtHipR, maxF);
  clampZ(pts, raw, gShR, gSh, LM.left_shoulder, tgtShL, maxF);
  clampZ(pts, raw, gShR, gSh, LM.right_shoulder, tgtShR, maxF);
  clampZ(pts, raw, gShR, gSh, LM.nose, noseLen, maxF);
  clampZ(pts, raw, gShR, gSh, LM.left_ear, tgtEarL, maxF);
  clampZ(pts, raw, gShR, gSh, LM.right_ear, tgtEarR, maxF);
  for (const [pairs, tgts] of [[CORE_PAIRS, coreTgts], [DISTAL_PAIRS, distTgts]] as const) {
    for (let k = 0; k < pairs.length; k++) {
      const [l, r] = pairs[k], [lt, rt] = tgts[k];
      clampZ(pts, raw, (i) => pts[i][l[0]], (i) => raw[i][l[0]], l[1], lt, maxF);
      clampZ(pts, raw, (i) => pts[i][r[0]], (i) => raw[i][r[0]], r[1], rt, maxF);
    }
  }

  // Temporal 3-tap zero-phase smoothing [0.25, 0.5, 0.25] on Z.
  if (n >= 3) {
    const zb = new Float64Array(n);
    for (let lm = 0; lm < 33; lm++) {
      for (let i = 0; i < n; i++) zb[i] = 0.25 * pts[Math.max(0, i - 1)][lm][2] + 0.5 * pts[i][lm][2] + 0.25 * pts[Math.min(n - 1, i + 1)][lm][2];
      for (let i = 0; i < n; i++) pts[i][lm][2] = zb[i];
    }
  }

  const shPost = pts.map((p) => mid3(p[LM.left_shoulder], p[LM.right_shoulder]));
  clampZ(pts, null, (i) => shPost[i], null, LM.nose, noseLen, maxF);
  for (const [pairs, tgts] of [[CORE_PAIRS, coreTgts], [DISTAL_PAIRS, distTgts]] as const) {
    for (let k = 0; k < pairs.length; k++) {
      const [l, r] = pairs[k], [lt, rt] = tgts[k];
      clampZ(pts, null, (i) => pts[i][l[0]], null, l[1], lt, maxF);
      clampZ(pts, null, (i) => pts[i][r[0]], null, r[1], rt, maxF);
    }
  }

  let maxDepthClampDelta = 0;
  const perFrameClampDelta = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let fm = 0;
    for (let lm = 0; lm < 33; lm++) fm = Math.max(fm, Math.abs(pts[i][lm][2] - raw[i][lm][2]));
    perFrameClampDelta[i] = fm;
    if (fm > maxDepthClampDelta) maxDepthClampDelta = fm;
  }

  let maxBoneLengthErrorPct = 0;
  for (let k = 0; k < CORE_PAIRS.length; k++) {
    const [l, r] = CORE_PAIRS[k], [lt, rt] = coreTgts[k];
    for (let i = 0; i < n; i++) {
      if (lt > 1e-6) maxBoneLengthErrorPct = Math.max(maxBoneLengthErrorPct, (Math.abs(d3(pts[i][l[0]], pts[i][l[1]]) - lt) / lt) * 100);
      if (rt > 1e-6) maxBoneLengthErrorPct = Math.max(maxBoneLengthErrorPct, (Math.abs(d3(pts[i][r[0]], pts[i][r[1]]) - rt) / rt) * 100);
    }
  }
  return { frames: pts, maxDepthClampDelta, maxBoneLengthErrorPct, perFrameClampDelta };
}

/** Regularizes monocular MediaPipe Z-depth using median 3D bone lengths and bilateral limb symmetry. */
export function regularizeMonocularDepth(
  frames: readonly PoseLandmarkFrame[], opts: DepthRegularizeOptions = {},
): DepthRegularizeResult {
  const { frames: out, maxDepthClampDelta, maxBoneLengthErrorPct } = regularizeDetailed(frames, opts);
  return { frames: out, maxDepthClampDelta, maxBoneLengthErrorPct };
}

function measureSeam(pts: Vec3[][]): { seamPositionDelta: number; seamVelocityDelta: number } {
  const n = pts.length;
  if (n < 3) return { seamPositionDelta: 0, seamVelocityDelta: 0 };
  let seamPositionDelta = 0, seamVelocityDelta = 0;
  for (let lm = 0; lm < 33; lm++) {
    const vp = vSub(pts[n - 1][lm], pts[n - 2][lm]);
    const va = vSub(pts[0][lm], pts[n - 1][lm]);
    const vn = vSub(pts[1][lm], pts[0][lm]);
    const pe = 0.5 * (hypV(vSub(pts[0][lm], vAdd(pts[n - 1][lm], vp))) + hypV(vSub(pts[n - 1][lm], vSub(pts[0][lm], vn))));
    const ve = Math.max(hypV(vSub(va, vp)), hypV(vSub(vn, va)));
    if (pe > seamPositionDelta) seamPositionDelta = pe;
    if (ve > seamVelocityDelta) seamVelocityDelta = ve;
  }
  return { seamPositionDelta, seamVelocityDelta };
}

/** Applies cubic Hermite C1 position + velocity seam closure across the wrap boundary (N-1 -> 0). */
export function closePoseLoopSeamC1(frames: readonly PoseLandmarkFrame[], blendFrames = 10): LoopSeamCloseResult {
  const pts = frames.map((f) => poseFramePoints(f, 'yup'));
  const n = pts.length;
  if (n <= 2) return { frames: pts, seamPositionDelta: 0, seamVelocityDelta: 0 };

  const m = clamp(Math.round(blendFrames), 1, Math.max(1, Math.floor((n - 2) / 3)));
  const span = 2 * m, i0 = n - m, i1 = m;
  for (let lm = 0; lm < 33; lm++) {
    for (let c = 0; c < 3; c++) {
      const p0 = pts[i0][lm][c], p1 = pts[i1][lm][c];
      const m0 = span * (i0 > 0 ? 0.5 * (pts[i0 + 1][lm][c] - pts[i0 - 1][lm][c]) : pts[i0 + 1][lm][c] - p0);
      const m1 = span * (i1 + 1 < n ? 0.5 * (pts[i1 + 1][lm][c] - pts[i1 - 1][lm][c]) : p1 - pts[i1 - 1][lm][c]);
      const herm = (s: number): number => {
        const s2 = s * s, s3 = s2 * s;
        return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1;
      };
      for (let k = 0; k < m; k++) pts[i0 + k][lm][c] = herm(k / span);
      for (let k = 0; k <= m; k++) pts[k][lm][c] = herm((m + k) / span);
    }
  }
  const { seamPositionDelta, seamVelocityDelta } = measureSeam(pts);
  return { frames: pts, seamPositionDelta, seamVelocityDelta };
}

const anglesVec = (f: RetargetedHumanoidFrame): number[] => {
  const a = f.angles;
  return [
    a.torsoYaw, a.torsoPitch, a.torsoLean, a.shoulderFlex[0], a.shoulderFlex[1],
    a.shoulderAbd[0], a.shoulderAbd[1], a.elbow[0], a.elbow[1], a.hipFlex[0], a.hipFlex[1], a.knee[0], a.knee[1],
  ];
};

const circDist = (a: number, b: number, n: number, cyc: boolean): number => {
  const d = Math.abs(a - b);
  return cyc ? Math.min(d, n - d) : d;
};

/** Extracts 4..12 salient Sakuga keyposes after Z-depth regularization, optional C1 loop closure, and retargeting. */
export function extractSakugaKeyposes(
  rawFrames: readonly PoseLandmarkFrame[], opts: KeyposeExtractOptions = {},
): SakugaKeyposeExtraction {
  const fps = opts.fps ?? 60, loopClip = opts.loopClip === true;
  const reg = regularizeDetailed(rawFrames, {
    maxForeshortenRatio: opts.maxForeshortenRatio,
    bilateralSymmetryWeight: opts.bilateralSymmetryWeight,
  });

  let processed = reg.frames, seamPos = 0, seamVel = 0;
  if (loopClip) {
    const closed = closePoseLoopSeamC1(reg.frames, opts.loopBlendFrames);
    processed = closed.frames;
    seamPos = closed.seamPositionDelta;
    seamVel = closed.seamVelocityDelta;
  } else if (reg.frames.length >= 3) {
    const m = measureSeam(reg.frames.map((f) => poseFramePoints(f, 'yup')));
    seamPos = m.seamPositionDelta;
    seamVel = m.seamVelocityDelta;
  }

  const retargeted = retargetPoseSequenceToHumanoid(processed, { fps });
  const fr = retargeted.frames, n = fr.length;
  const eeSpeed = new Float64Array(n), handSpeed = new Float64Array(n), angAccel = new Float64Array(n);
  const angVel = new Array<number[]>(n);
  const eeJoints = ['hand_l', 'hand_r', 'ankle_l', 'ankle_r', 'toe_l', 'toe_r'] as const;
  const nbr = (i: number): [number, number, number] => {
    const p = loopClip ? (i - 1 + n) % n : Math.max(0, i - 1);
    const nx = loopClip ? (i + 1) % n : Math.min(n - 1, i + 1);
    return [p, nx, (loopClip ? 2 : Math.max(1, nx - p)) / fps];
  };

  for (let i = 0; i < n; i++) {
    const [p, nx, dt] = nbr(i);
    let me = 0, mh = 0;
    for (const jn of eeJoints) {
      const sp = d3(fr[p].joints[jn], fr[nx].joints[jn]) / dt;
      if (sp > me) me = sp;
      if ((jn === 'hand_l' || jn === 'hand_r') && sp > mh) mh = sp;
    }
    eeSpeed[i] = me;
    handSpeed[i] = mh;
    const ap = anglesVec(fr[p]), an = anglesVec(fr[nx]);
    angVel[i] = ap.map((v, k) => (an[k] - v) / dt);
  }
  for (let i = 0; i < n; i++) {
    const [p, nx, dt] = nbr(i);
    let s = 0;
    for (let k = 0; k < angVel[i].length; k++) { const d = (angVel[nx][k] - angVel[p][k]) / dt; s += d * d; }
    angAccel[i] = Math.sqrt(s);
  }

  const isStrike = new Uint8Array(n);
  for (const s of retargeted.spans) if (s.start >= 0 && s.start < n) isStrike[s.start] = 1;
  for (let i = 0; i < n; i++) {
    if (i === 0 && !loopClip) continue;
    const p = loopClip ? (i - 1 + n) % n : i - 1;
    if ((fr[i].contact[0] && !fr[p].contact[0]) || (fr[i].contact[1] && !fr[p].contact[1])) isStrike[i] = 1;
  }

  const maxEe = Math.max(1e-6, ...eeSpeed), maxAcc = Math.max(1e-6, ...angAccel), maxHand = Math.max(1e-6, ...handSpeed);
  const salience = new Float64Array(n);
  const kinds: SakugaKeyposeKind[] = new Array(n).fill('passing');

  for (let i = 0; i < n; i++) {
    const [p, nx] = nbr(i);
    const nAcc = angAccel[i] / maxAcc, nHand = handSpeed[i] / maxHand, nHold = 1 - eeSpeed[i] / maxEe;
    let score = 0.45 * nAcc + 0.35 * nHand + 0.25 * nHold;
    if (isStrike[i]) {
      kinds[i] = 'contact';
      score += 2.2;
    } else if ((angAccel[i] >= angAccel[p] && angAccel[i] >= angAccel[nx] && nAcc > 0.35) ||
      (handSpeed[i] >= handSpeed[p] && handSpeed[i] >= handSpeed[nx] && nHand > 0.6)) {
      kinds[i] = 'impact';
      score += 1.2 * Math.max(nAcc, nHand);
    } else if (eeSpeed[i] <= eeSpeed[p] && eeSpeed[i] <= eeSpeed[nx]) {
      const look = Math.max(2, Math.floor(n * 0.2));
      let ahead = 0, behind = 0;
      for (let d = 1; d <= look; d++) {
        ahead = Math.max(ahead, eeSpeed[loopClip ? (i + d) % n : Math.min(n - 1, i + d)]);
        behind = Math.max(behind, eeSpeed[loopClip ? (i - d + n) % n : Math.max(0, i - d)]);
      }
      kinds[i] = ahead >= behind ? 'anticipation' : 'settle';
      score += nHold;
    }
    salience[i] = score;
  }

  const targetK = Math.min(n, clamp(Math.round(opts.targetKeys ?? 6), 4, 12));
  const minGap = Math.max(1, Math.round(opts.minFrameGap ?? Math.max(2, Math.floor(n / (targetK * 2.2)))));
  const ranked = Array.from({ length: n }, (_, i) => i).sort((a, b) => salience[b] - salience[a] || a - b);
  const picked: number[] = [];
  for (const idx of ranked) {
    if (picked.length >= targetK) break;
    if (picked.every((p) => circDist(idx, p, n, loopClip) >= minGap)) picked.push(idx);
  }
  while (picked.length < targetK) {
    let bestIdx = -1, bestScore = -Infinity;
    for (let i = 0; i < n; i++) {
      if (picked.includes(i)) continue;
      let md = n;
      for (const p of picked) md = Math.min(md, circDist(i, p, n, loopClip));
      const s = md + 0.15 * (salience[i] / Math.max(1e-6, salience[ranked[0]]));
      if (s > bestScore) { bestScore = s; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    picked.push(bestIdx);
  }
  picked.sort((a, b) => a - b);

  const q25 = Array.from(eeSpeed).sort((a, b) => a - b)[Math.floor((n - 1) * 0.25)] ?? 0;
  const keyposes: SakugaKeypose[] = picked.map((f, keyIndex) => {
    const kind = kinds[f];
    const holdWeight: 1 | 2 | 3 =
      kind === 'anticipation' || kind === 'settle' || eeSpeed[f] <= q25 ? 3 : kind === 'contact' || kind === 'impact' ? 2 : 1;
    return {
      keyIndex, sourceFrame: f, timeSec: f / fps, kind, holdWeight, salienceScore: salience[f],
      contactLeft: fr[f].contact[0], contactRight: fr[f].contact[1],
      maxDepthClampDelta: reg.perFrameClampDelta[f] ?? 0, enabled: true,
    };
  });

  return {
    regularizedFrames: processed, retargeted, keyposes, maxDepthClampDelta: reg.maxDepthClampDelta,
    summary: {
      keyposes, loopClosed: loopClip, loopSeamPositionDelta: seamPos, loopSeamVelocityDelta: seamVel,
      maxBoneLengthErrorPct: reg.maxBoneLengthErrorPct, footSkateMm: retargeted.telemetry.footSkateMmMax,
      totalInputFrames: rawFrames.length,
    },
  };
}

/** Filters enabled Sakuga keyposes and bakes a deterministic 8-direction sprite sheet. */
export function bakeSakugaKeyposes8Dir(
  extracted: Pick<SakugaKeyposeExtraction, 'retargeted' | 'keyposes'>,
  opts: Partial<TurntableBakeOptions> = {},
): TurntableSheet {
  const enabled = extracted.keyposes.filter((k) => k.enabled);
  if (enabled.length === 0) throw new Error('bakeSakugaKeyposes8Dir: at least one enabled keypose is required');
  return bake8DirMocapSpriteSheet({
    ...opts,
    retarget: opts.retarget ?? extracted.retargeted,
    frameIndices: opts.frameIndices ?? enabled.map((k) => k.sourceFrame),
  });
}
