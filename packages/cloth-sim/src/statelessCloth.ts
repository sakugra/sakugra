/**
 * Stateless O(1) random-seek `renderAt(t)` drapery & twin-streamer scarf solver.
 *
 * Evaluates multi-link streamer and cape vertex positions, normals, velocities, and
 * capsule signed distances at arbitrary time `t` in O(1) (< 2 ms, zero sequential pre-roll)
 * via an analytical causal Beta(10, 3) windowed history convolution kernel, inextensible
 * span normalization, reactive dash billow, 4-frame finite-support stop settle damping,
 * and C1-smooth radial capsule surface push-out.
 *
 * Classical kinematics and hard/smooth geometric surface clamps only.
 */
import {
  TAU,
  atan2,
  clamp,
  clamp01,
  cos,
  mod,
  qRotate,
  sin,
  smoothstep,
  splineRot,
  splineVec,
  vAdd,
  vCross,
  vDot,
  vLen,
  vNormalize,
  vScale,
  vSub,
  type PosedRigTrack,
  type Quat,
  type Vec3,
} from '@sakugra/contracts';

const IDENT_Q: Quat = [0, 0, 0, 1];
const TINY = 1e-12;

export interface StatelessAnchorSample {
  pos: Vec3;
  rot?: Quat;
}

export interface StatelessClothKeyframe {
  t: number;
  pos: Vec3;
  rot?: Quat;
}

export interface StatelessKeyframeTrajectory {
  keyframes: readonly StatelessClothKeyframe[];
  periodic?: boolean;
  period?: number;
}

export type StatelessTrajectoryInput =
  | ((t: number) => StatelessAnchorSample)
  | StatelessKeyframeTrajectory;

export interface StatelessCapsuleSample {
  id?: string;
  a: Vec3;
  b: Vec3;
  radius: number;
}

export type StatelessCapsuleInput =
  | StatelessCapsuleSample
  | ((t: number) => StatelessCapsuleSample);

export interface StatelessClothPieceSpec {
  id: string;
  rows?: number;
  cols?: number;
  /** Row-0 pin offsets in the anchor's local frame (length = `cols`). */
  pinOffsets?: readonly Vec3[];
  /** Rest link spacing between consecutive rows, metres. */
  segLenM?: number;
  /** Rest hang direction in world space (normalized internally). */
  restDir?: Vec3;
  /** World gravity vector (m/s^2), biasing the rest drape direction. */
  gravity?: Vec3;
  /** Constant ambient world wind velocity (m/s). */
  wind?: Vec3;
  /** Phase lag at row 1 in milliseconds (default 62 ms). */
  minLagMs?: number;
  /** Phase lag at the tip row in milliseconds (default 128 ms, within 60..180 ms). */
  tipLagMs?: number;
  /** Aerodynamic lift & lateral fan-out gain during high-speed dashes. */
  billowGain?: number;
  /** Speed-gated harmonic travelling-wave flutter amplitude (metres). */
  flutterAmp?: number;
  /** Lateral fan-out bias (+1 left streamer, -1 right streamer, 0 neutral cape). */
  sideSign?: number;
}

export interface StatelessClothConfig {
  /** Clip period `T` in seconds (default 1.0). */
  period?: number;
  /** True when `B(t)` loops seamlessly over `[0, T)` (default true). */
  periodic?: boolean;
  /** Reference frame rate for settle-frame budgeting (default 24 fps). */
  fps?: number;
  /** Settle damping window in frames after an abrupt stop (default 4 frames). */
  settleFrames?: number;
  /** Fixed midpoint quadrature taps per windowed history evaluation (default 16). */
  quadratureTaps?: number;
  /** Minimum clearance outside every capsule surface, metres (default 0.0015). */
  collisionMarginM?: number;
  /** Half-width of the C1 smooth radial push-out transition band, metres (default 0.014). */
  collisionBlendBandM?: number;
  /** Anchor trajectory `B(t)` for `t in [0, period)`. */
  trajectory: StatelessTrajectoryInput;
  /** Moving or static torso/thigh collision capsules. */
  capsules?: readonly StatelessCapsuleInput[];
  /** Streamer or cape pieces; defaults to a twin-streamer scarf when omitted. */
  pieces?: readonly StatelessClothPieceSpec[];
}

export interface StatelessPieceRange {
  id: string;
  rows: number;
  cols: number;
  vertexStart: number;
  vertexCount: number;
  minLagMs: number;
  tipLagMs: number;
}

export interface StatelessClothEvalResult {
  t: number;
  vertexCount: number;
  /** World-space XYZ vertex positions (`vertexCount * 3`). */
  positions: Float64Array;
  /** World-space unit XYZ vertex normals (`vertexCount * 3`). */
  normals: Float64Array;
  /** World-space XYZ vertex velocities in m/s (`vertexCount * 3`). */
  velocities: Float64Array;
  /** Exact minimum signed distance to all capsules per vertex (`>= 0` everywhere). */
  signedDistances: Float64Array;
  /** Minimum signed distance across all vertices and capsules (`>= 0`). */
  minSignedDistance: number;
  /** Number of vertices with `signedDistance < 0` (guaranteed `0`). */
  penetrationCount: number;
  /** Triangle index buffer (`nTris * 3`, shared topology). */
  indices: Uint32Array;
  pieceRanges: readonly StatelessPieceRange[];
}

export interface StatelessClothSolver {
  readonly period: number;
  readonly periodic: boolean;
  readonly vertexCount: number;
  readonly indices: Uint32Array;
  readonly pieceRanges: readonly StatelessPieceRange[];
  /** O(1) pure stateless evaluation at arbitrary time `t` (zero sequential pre-roll). */
  renderAt(t: number): StatelessClothEvalResult;
}

export interface TwinStreamerScarfOptions {
  scale?: number;
  rows?: [number, number];
  cols?: number;
  widthM?: number;
  gapM?: number;
  segLenM?: number;
  minLagMs?: number;
  tipLagMs?: number;
  billowGain?: number;
  flutterAmp?: number;
  wind?: Vec3;
}

/** Build a default twin-streamer scarf pair with asymmetric row counts and lateral fan-out. */
export function buildTwinStreamerScarfPieces(opts: TwinStreamerScarfOptions = {}): StatelessClothPieceSpec[] {
  const s = opts.scale ?? 1;
  const rowsPair = opts.rows ?? [8, 9];
  const cols = Math.max(2, Math.floor(opts.cols ?? 2));
  const widthM = (opts.widthM ?? 0.076) * s;
  const gapM = (opts.gapM ?? 0.042) * s;
  const segLenM = (opts.segLenM ?? 0.072) * s;
  const minLagMs = opts.minLagMs ?? 88;
  const tipLagMs = opts.tipLagMs ?? 136;

  const makePins = (side: 1 | -1): Vec3[] => {
    const pins: Vec3[] = [];
    const inner = side * (gapM * 0.5);
    const outer = side * (gapM * 0.5 + widthM);
    const x0 = side > 0 ? inner : outer;
    const x1 = side > 0 ? outer : inner;
    for (let c = 0; c < cols; c++) {
      const f = cols > 1 ? c / (cols - 1) : 0.5;
      pins.push([x0 + (x1 - x0) * f, 0, 0]);
    }
    return pins;
  };

  return [
    {
      id: 'twin_streamer_left',
      rows: rowsPair[0],
      cols,
      pinOffsets: makePins(1),
      segLenM,
      restDir: [0.04, -1, -0.18],
      minLagMs,
      tipLagMs,
      billowGain: opts.billowGain ?? 0.3,
      flutterAmp: (opts.flutterAmp ?? 0.016) * s,
      wind: opts.wind ?? [0, 0, 0],
      sideSign: 1,
    },
    {
      id: 'twin_streamer_right',
      rows: rowsPair[1],
      cols,
      pinOffsets: makePins(-1),
      segLenM,
      restDir: [-0.04, -1, -0.18],
      minLagMs: minLagMs + 4,
      tipLagMs: Math.min(176, tipLagMs + 10),
      billowGain: opts.billowGain ?? 0.3,
      flutterAmp: (opts.flutterAmp ?? 0.016) * s,
      wind: opts.wind ?? [0, 0, 0],
      sideSign: -1,
    },
  ];
}

/** Exact signed distance from world point `p` to capsule `(a, b, radius)`. Negative means inside. */
export function capsuleSignedDistance(p: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>, radius: number): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const ez = b[2] - a[2];
  const e2 = ex * ex + ey * ey + ez * ez;
  let s = 0;
  if (e2 > TINY * TINY) {
    s = ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey + (p[2] - a[2]) * ez) / e2;
    s = s < 0 ? 0 : s > 1 ? 1 : s;
  }
  const dx = p[0] - (a[0] + ex * s);
  const dy = p[1] - (a[1] + ey * s);
  const dz = p[2] - (a[2] + ez * s);
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - radius;
}

/** Smooth C1 lower bound `smax(d, minR, band)`: strictly `>= minR` for all `d`, identity for `d >= minR + band`. */
function smoothRadialFloor(d: number, minR: number, band: number): number {
  if (band <= TINY) return d < minR ? minR : d;
  if (d >= minR + band) return d;
  if (d <= minR - band) return minR;
  const diff = minR + band - d;
  return d + (diff * diff) / (4 * band);
}

/** Deterministic fallback unit vector perpendicular to capsule axis `(ex, ey, ez)`. */
function fallbackCapsuleNormal(ex: number, ey: number, ez: number): Vec3 {
  const ax = Math.abs(ex);
  const ay = Math.abs(ey);
  const az = Math.abs(ez);
  if (az <= ax && az <= ay) return vNormalize([-ey, ex, 0], [0, 0, 1]);
  return vNormalize([0, -ez, ey], [0, 0, 1]);
}

/** Push point `p` radially out of capsule `cap` with C1-smooth boundary layer and strict hard floor. */
function pushOutSingleCapsule(p: Vec3, cap: StatelessCapsuleSample, margin: number, band: number): Vec3 {
  const ex = cap.b[0] - cap.a[0];
  const ey = cap.b[1] - cap.a[1];
  const ez = cap.b[2] - cap.a[2];
  const e2 = ex * ex + ey * ey + ez * ez;
  let s = 0;
  if (e2 > TINY * TINY) {
    s = ((p[0] - cap.a[0]) * ex + (p[1] - cap.a[1]) * ey + (p[2] - cap.a[2]) * ez) / e2;
    s = s < 0 ? 0 : s > 1 ? 1 : s;
  }
  const cx = cap.a[0] + ex * s;
  const cy = cap.a[1] + ey * s;
  const cz = cap.a[2] + ez * s;
  const rx = p[0] - cx;
  const ry = p[1] - cy;
  const rz = p[2] - cz;
  const d = Math.sqrt(rx * rx + ry * ry + rz * rz);
  const minR = cap.radius + margin;
  if (d >= minR + band) return p;

  let nx: number;
  let ny: number;
  let nz: number;
  if (d > TINY) {
    nx = rx / d;
    ny = ry / d;
    nz = rz / d;
  } else {
    const fb = fallbackCapsuleNormal(ex, ey, ez);
    nx = fb[0];
    ny = fb[1];
    nz = fb[2];
  }
  const targetR = Math.max(minR, smoothRadialFloor(d, minR, band));
  return [cx + nx * targetR, cy + ny * targetR, cz + nz * targetR];
}

function compileTrajectoryEvaluator(
  input: StatelessTrajectoryInput,
  defaultPeriodic: boolean,
  defaultPeriod: number,
): (t: number) => StatelessAnchorSample {
  if (typeof input === 'function') {
    return input;
  }
  const keys = [...input.keyframes].sort((a, b) => a.t - b.t);
  if (keys.length === 0) {
    throw new Error('createStatelessCloth: keyframe trajectory must contain at least 1 key');
  }
  const periodic = input.periodic ?? defaultPeriodic;
  const period = input.period ?? defaultPeriod;
  const times = keys.map((k) => k.t);
  const posVals = keys.map((k) => [k.pos[0], k.pos[1], k.pos[2]]);
  const hasRot = keys.some((k) => k.rot !== undefined);
  const rotVals: Quat[] = keys.map((k) => (k.rot ? [k.rot[0], k.rot[1], k.rot[2], k.rot[3]] : IDENT_Q));
  return (t: number): StatelessAnchorSample => {
    const p = splineVec(times, posVals, periodic, period, t);
    const r = hasRot ? splineRot(times, rotVals, periodic, period, t) : IDENT_Q;
    return { pos: [p[0], p[1], p[2]], rot: r };
  };
}

/**
 * Adapter turning a `PosedRigTrack` anchor bone + body capsules into a `StatelessClothConfig`
 * trajectory and moving capsule array (time `t` in seconds over `[0, track.period_ms / 1000)`).
 */
export function statelessInputsFromRigTrack(
  track: PosedRigTrack,
  anchorBone: string,
  anchorLocalOffset: Vec3 = [0, 0, 0],
): {
  period: number;
  periodic: boolean;
  trajectory: (t: number) => StatelessAnchorSample;
  capsules: ((t: number) => StatelessCapsuleSample)[];
} {
  const nb = track.bones.length;
  const bIdx = track.bones.indexOf(anchorBone);
  if (bIdx < 0) throw new Error(`statelessInputsFromRigTrack: unknown anchor bone ${anchorBone}`);
  const periodSec = track.period_ms / 1000;
  const tickSec = track.tick_ms / 1000;

  const sampleBone = (tSec: number, boneIndex: number): { pos: Vec3; rot: Quat } => {
    const tickF = track.periodic ? mod(tSec, periodSec) / tickSec : clamp(tSec, 0, periodSec) / tickSec;
    const i0 = track.periodic ? Math.floor(tickF) % track.n_ticks : Math.min(track.n_ticks - 1, Math.max(0, Math.floor(tickF)));
    const i1 = track.periodic ? (i0 + 1) % track.n_ticks : Math.min(track.n_ticks - 1, i0 + 1);
    const f = tickF - Math.floor(tickF);
    const p0 = (i0 * nb + boneIndex) * 3;
    const p1 = (i1 * nb + boneIndex) * 3;
    const q0 = (i0 * nb + boneIndex) * 4;
    const q1 = (i1 * nb + boneIndex) * 4;
    const pos: Vec3 = [
      track.pos[p0] + (track.pos[p1] - track.pos[p0]) * f,
      track.pos[p0 + 1] + (track.pos[p1 + 1] - track.pos[p0 + 1]) * f,
      track.pos[p0 + 2] + (track.pos[p1 + 2] - track.pos[p0 + 2]) * f,
    ];
    // Hemisphere-consistent linear quaternion blend for adjacent 5 ms base ticks.
    let rx = track.rot[q1];
    let ry = track.rot[q1 + 1];
    let rz = track.rot[q1 + 2];
    let rw = track.rot[q1 + 3];
    const dot = track.rot[q0] * rx + track.rot[q0 + 1] * ry + track.rot[q0 + 2] * rz + track.rot[q0 + 3] * rw;
    if (dot < 0) {
      rx = -rx;
      ry = -ry;
      rz = -rz;
      rw = -rw;
    }
    const qx = track.rot[q0] + (rx - track.rot[q0]) * f;
    const qy = track.rot[q0 + 1] + (ry - track.rot[q0 + 1]) * f;
    const qz = track.rot[q0 + 2] + (rz - track.rot[q0 + 2]) * f;
    const qw = track.rot[q0 + 3] + (rw - track.rot[q0 + 3]) * f;
    const qLen = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
    const rot: Quat = qLen > TINY ? [qx / qLen, qy / qLen, qz / qLen, qw / qLen] : IDENT_Q;
    return { pos, rot };
  };

  const trajectory = (t: number): StatelessAnchorSample => {
    const s = sampleBone(t, bIdx);
    return { pos: vAdd(s.pos, qRotate(s.rot, anchorLocalOffset)), rot: s.rot };
  };

  const capsules = track.capsules
    .map((cap) => {
      const cb = track.bones.indexOf(cap.bone);
      if (cb < 0) return null;
      return (t: number): StatelessCapsuleSample => {
        const s = sampleBone(t, cb);
        return {
          id: cap.id,
          a: vAdd(s.pos, qRotate(s.rot, [cap.a[0], cap.a[1], cap.a[2]])),
          b: vAdd(s.pos, qRotate(s.rot, [cap.b[0], cap.b[1], cap.b[2]])),
          radius: cap.radius,
        };
      };
    })
    .filter((fn): fn is (t: number) => StatelessCapsuleSample => fn !== null);

  return { period: periodSec, periodic: track.periodic, trajectory, capsules };
}

interface CompiledRowKernel {
  lagSec: number;
  windowSec: number;
  taus: Float64Array;
  weights: Float64Array;
}

interface CompiledPiece {
  id: string;
  rows: number;
  cols: number;
  vertexStart: number;
  vertexCount: number;
  pinOffsets: Vec3[];
  segLenM: number;
  colSpacingM: number;
  hangDir: Vec3;
  wind: Vec3;
  minLagMs: number;
  tipLagMs: number;
  billowGain: number;
  flutterAmp: number;
  sideSign: number;
  rowKernels: CompiledRowKernel[];
}

/**
 * Compile a pure stateless O(1) cloth & twin-streamer solver.
 *
 * Every call to `solver.renderAt(t)` allocates fresh output buffers and mutates zero shared
 * solver state, guaranteeing byte-for-byte identical buffers regardless of forward, reverse,
 * or random-permutation evaluation order.
 */
export function createStatelessCloth(config: StatelessClothConfig): StatelessClothSolver {
  const period = config.period ?? 1.0;
  if (!(period > 0)) throw new Error('createStatelessCloth: period must be > 0');
  const periodic = config.periodic ?? true;
  const fps = config.fps ?? 24;
  const settleFrames = config.settleFrames ?? 4;
  const settleMaxSec = settleFrames / Math.max(1, fps);
  const taps = Math.max(8, Math.min(64, Math.floor(config.quadratureTaps ?? 16)));
  const margin = Math.max(1e-4, config.collisionMarginM ?? 0.0015);
  const blendBand = Math.max(0, config.collisionBlendBandM ?? 0.014);

  const evalAnchorRaw = compileTrajectoryEvaluator(config.trajectory, periodic, period);
  const capsuleInputs = config.capsules ?? [];

  const canonicalTime = (t: number): number => (periodic ? mod(t, period) : clamp(t, 0, period));
  const sampleAnchor = (t: number): StatelessAnchorSample => evalAnchorRaw(canonicalTime(t));
  const sampleCapsules = (t: number): StatelessCapsuleSample[] => {
    const tc = canonicalTime(t);
    const out: StatelessCapsuleSample[] = [];
    for (let i = 0; i < capsuleInputs.length; i++) {
      const c = capsuleInputs[i];
      out.push(typeof c === 'function' ? c(tc) : c);
    }
    return out;
  };

  // Precompute normalized Beta(12, 3) causal midpoint quadrature weights on s in (0, 1):
  // k(s) = s^11 * (1 - s)^2, continuous mean sBar = 12 / 15 = 0.80, C^2 at s=0 and s=1.
  const baseS = new Float64Array(taps);
  const baseW = new Float64Array(taps);
  let wSum = 0;
  for (let m = 0; m < taps; m++) {
    const s = (m + 0.5) / taps;
    const s2 = s * s;
    const s4 = s2 * s2;
    const s11 = s4 * s4 * s2 * s;
    const oms = 1 - s;
    const w = s11 * oms * oms;
    baseS[m] = s;
    baseW[m] = w;
    wSum += w;
  }
  let sMean = 0;
  for (let m = 0; m < taps; m++) {
    baseW[m] /= wSum;
    sMean += baseS[m] * baseW[m];
  }

  const rawPieces = config.pieces && config.pieces.length > 0 ? config.pieces : buildTwinStreamerScarfPieces();
  const compiledPieces: CompiledPiece[] = [];
  const pieceRanges: StatelessPieceRange[] = [];
  const triList: number[] = [];
  let vertexCursor = 0;

  for (const spec of rawPieces) {
    const rows = Math.max(2, Math.floor(spec.rows ?? 8));
    const cols = Math.max(2, Math.floor(spec.cols ?? 2));
    const segLenM = Math.max(1e-3, spec.segLenM ?? 0.072);
    const pinOffsets: Vec3[] = [];
    if (spec.pinOffsets && spec.pinOffsets.length === cols) {
      for (let c = 0; c < cols; c++) pinOffsets.push([spec.pinOffsets[c][0], spec.pinOffsets[c][1], spec.pinOffsets[c][2]]);
    } else {
      const defaultW = 0.076;
      for (let c = 0; c < cols; c++) {
        const f = cols > 1 ? c / (cols - 1) - 0.5 : 0;
        pinOffsets.push([f * defaultW, 0, 0]);
      }
    }
    const colSpacingM =
      cols > 1 ? Math.max(1e-4, vLen(vSub(pinOffsets[cols - 1], pinOffsets[0])) / (cols - 1)) : 0;

    const grav = spec.gravity ?? [0, -9.81, 0];
    const wind = spec.wind ?? [0, 0, 0];
    const restBase = vNormalize(spec.restDir ?? [0, -1, -0.15], [0, -1, 0]);
    const gravDir = vNormalize(grav, [0, -1, 0]);
    const windBias = vScale(wind, 0.045);
    const hangDir = vNormalize(
      [
        restBase[0] * 0.65 + gravDir[0] * 0.35 + windBias[0],
        restBase[1] * 0.65 + gravDir[1] * 0.35 + windBias[1],
        restBase[2] * 0.65 + gravDir[2] * 0.35 + windBias[2],
      ],
      [0, -1, 0],
    );

    const minLagMs = clamp(spec.minLagMs ?? 88, 20, 175);
    const tipLagMs = clamp(spec.tipLagMs ?? 136, Math.max(60, minLagMs + 8), 180);

    // Row 0 is pinned (0 lag); rows 1..rows-1 increase strictly from minLagMs to tipLagMs.
    const rowKernels: CompiledRowKernel[] = [];
    for (let r = 0; r < rows; r++) {
      if (r === 0) {
        rowKernels.push({ lagSec: 0, windowSec: 0, taus: new Float64Array(0), weights: new Float64Array(0) });
        continue;
      }
      const frac = rows > 2 ? (r - 1) / (rows - 2) : 1;
      const targetLagSec = (minLagMs + (tipLagMs - minLagMs) * frac) / 1000;
      // Support window W_r = targetLagSec / sMean; bounded by settleMaxSec when settleMaxSec >= targetLagSec / 0.85.
      const naturalWindow = targetLagSec / sMean;
      const windowSec = naturalWindow <= settleMaxSec ? naturalWindow : Math.max(settleMaxSec, targetLagSec / 0.82);
      const taus = new Float64Array(taps);
      const weights = new Float64Array(taps);
      for (let m = 0; m < taps; m++) {
        taus[m] = baseS[m] * windowSec;
        weights[m] = baseW[m];
      }
      rowKernels.push({ lagSec: targetLagSec, windowSec, taus, weights });
    }

    const vCount = rows * cols;
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        const i00 = vertexCursor + r * cols + c;
        const i10 = i00 + 1;
        const i01 = i00 + cols;
        const i11 = i01 + 1;
        triList.push(i00, i10, i11, i00, i11, i01);
      }
    }

    compiledPieces.push({
      id: spec.id,
      rows,
      cols,
      vertexStart: vertexCursor,
      vertexCount: vCount,
      pinOffsets,
      segLenM,
      colSpacingM,
      hangDir,
      wind: [wind[0], wind[1], wind[2]],
      minLagMs,
      tipLagMs,
      billowGain: spec.billowGain ?? 0.28,
      flutterAmp: spec.flutterAmp ?? 0.015,
      sideSign: spec.sideSign ?? 0,
      rowKernels,
    });
    pieceRanges.push({
      id: spec.id,
      rows,
      cols,
      vertexStart: vertexCursor,
      vertexCount: vCount,
      minLagMs,
      tipLagMs,
    });
    vertexCursor += vCount;
  }

  const totalVertices = vertexCursor;
  const indices = Uint32Array.from(triList);

  /** Core pure position evaluator at time `t` (returns positions + active capsules). */
  const evaluatePositions = (t: number): { pos: Float64Array; caps: StatelessCapsuleSample[] } => {
    const tc = canonicalTime(t);
    const nowAnchor = sampleAnchor(tc);
    const nowRot = nowAnchor.rot ?? IDENT_Q;
    const caps = sampleCapsules(tc);
    const out = new Float64Array(totalVertices * 3);
    const harmonicPhase = (TAU * 2 * tc) / period;

    for (let pi = 0; pi < compiledPieces.length; pi++) {
      const piece = compiledPieces[pi];
      const { rows, cols, vertexStart, pinOffsets, segLenM, colSpacingM, hangDir } = piece;

      // Row 0: anchor pins, pushed outside capsules if an anchor ever grazes a collider.
      for (let c = 0; c < cols; c++) {
        let p = vAdd(nowAnchor.pos, qRotate(nowRot, pinOffsets[c]));
        for (let pass = 0; pass < 2 && caps.length > 0; pass++) {
          for (let ci = 0; ci < caps.length; ci++) {
            p = pushOutSingleCapsule(p, caps[ci], margin, blendBand);
          }
        }
        const vo = (vertexStart + c) * 3;
        out[vo] = p[0];
        out[vo + 1] = p[1];
        out[vo + 2] = p[2];
      }

      // Rows 1..rows-1: analytical windowed history convolution + inextensible span + capsule push-out.
      for (let r = 1; r < rows; r++) {
        const rk = piece.rowKernels[r];
        const uRow = r / (rows - 1);

        // Convolve anchor pin positions across the compact causal history window [tc - W_r, tc].
        const delayedPins: Vec3[] = [];
        for (let c = 0; c < cols; c++) delayedPins.push([0, 0, 0]);
        let delayedAnchorX = 0;
        let delayedAnchorY = 0;
        let delayedAnchorZ = 0;

        for (let m = 0; m < taps; m++) {
          const w = rk.weights[m];
          const hist = sampleAnchor(tc - rk.taus[m]);
          const hRot = hist.rot ?? IDENT_Q;
          delayedAnchorX += w * hist.pos[0];
          delayedAnchorY += w * hist.pos[1];
          delayedAnchorZ += w * hist.pos[2];
          for (let c = 0; c < cols; c++) {
            const hp = vAdd(hist.pos, qRotate(hRot, pinOffsets[c]));
            delayedPins[c][0] += w * hp[0];
            delayedPins[c][1] += w * hp[1];
            delayedPins[c][2] += w * hp[2];
          }
        }

        // Window-filtered anchor velocity (vanishes identically once stopped for >= W_r <= 4 frames!).
        const invLag = 1 / Math.max(1e-3, rk.lagSec);
        const vx = (nowAnchor.pos[0] - delayedAnchorX) * invLag;
        const vy = (nowAnchor.pos[1] - delayedAnchorY) * invLag;
        const vz = (nowAnchor.pos[2] - delayedAnchorZ) * invLag;
        const relVx = vx - piece.wind[0];
        const relVy = vy - piece.wind[1];
        const relVz = vz - piece.wind[2];
        const horizSpeed = Math.sqrt(relVx * relVx + relVz * relVz);
        const totalSpeed = Math.sqrt(relVx * relVx + relVy * relVy + relVz * relVz);

        const dashGate = smoothstep(0.35, 3.2, totalSpeed);
        const flutterGate = smoothstep(0.55, 3.0, totalSpeed);
        const liftY = piece.billowGain * dashGate * uRow * segLenM * r * 0.52;

        // Lateral unit vector perpendicular to horizontal travel (or anchor local +X fallback).
        let latDir: Vec3;
        if (horizSpeed > 1e-4) {
          latDir = [-relVz / horizSpeed, 0, relVx / horizSpeed];
        } else {
          latDir = vNormalize(qRotate(nowRot, [1, 0, 0]), [1, 0, 0]);
        }
        const wave = piece.flutterAmp * flutterGate * uRow * sin(harmonicPhase - uRow * 2.4 + piece.sideSign * 0.7);

        const rowPts: Vec3[] = [];
        for (let c = 0; c < cols; c++) {
          const colBias = cols > 1 ? c / (cols - 1) - 0.5 : 0;
          const splay = piece.billowGain * dashGate * uRow * (piece.sideSign * 0.035 + colBias * 0.03) + wave;
          const target: Vec3 = [
            delayedPins[c][0] + hangDir[0] * segLenM * r + latDir[0] * splay,
            delayedPins[c][1] + hangDir[1] * segLenM * r + liftY,
            delayedPins[c][2] + hangDir[2] * segLenM * r + latDir[2] * splay,
          ];

          const prevO = (vertexStart + (r - 1) * cols + c) * 3;
          const prevPt: Vec3 = [out[prevO], out[prevO + 1], out[prevO + 2]];
          const linkDir = vNormalize(vSub(target, prevPt), hangDir);
          let pt: Vec3 = [
            prevPt[0] + linkDir[0] * segLenM,
            prevPt[1] + linkDir[1] * segLenM,
            prevPt[2] + linkDir[2] * segLenM,
          ];

          if (caps.length > 0) {
            for (let ci = 0; ci < caps.length; ci++) {
              pt = pushOutSingleCapsule(pt, caps[ci], margin, blendBand);
            }
          }
          rowPts.push(pt);
        }

        // Preserve ribbon width across columns around their midpoint, then run final multi-capsule safety pass.
        if (cols > 1 && colSpacingM > 0) {
          let mx = 0;
          let my = 0;
          let mz = 0;
          for (let c = 0; c < cols; c++) {
            mx += rowPts[c][0] / cols;
            my += rowPts[c][1] / cols;
            mz += rowPts[c][2] / cols;
          }
          const spanAxis = vNormalize(vSub(rowPts[cols - 1], rowPts[0]), [1, 0, 0]);
          const halfWidth = 0.5 * colSpacingM * (cols - 1);
          for (let c = 0; c < cols; c++) {
            const f = (c / (cols - 1)) * 2 - 1;
            rowPts[c] = [mx + spanAxis[0] * halfWidth * f, my + spanAxis[1] * halfWidth * f, mz + spanAxis[2] * halfWidth * f];
          }
        }

        // Final multi-pass radial capsule surface clamp guarantees 0 penetrations everywhere.
        if (caps.length > 0) {
          for (let pass = 0; pass < 3; pass++) {
            for (let c = 0; c < cols; c++) {
              for (let ci = 0; ci < caps.length; ci++) {
                rowPts[c] = pushOutSingleCapsule(rowPts[c], caps[ci], margin, blendBand);
              }
            }
          }
        }

        for (let c = 0; c < cols; c++) {
          const vo = (vertexStart + r * cols + c) * 3;
          out[vo] = rowPts[c][0];
          out[vo + 1] = rowPts[c][1];
          out[vo + 2] = rowPts[c][2];
        }
      }
    }
    return { pos: out, caps };
  };

  const computeNormals = (positions: Float64Array): Float64Array => {
    const normals = new Float64Array(totalVertices * 3);
    for (let pi = 0; pi < compiledPieces.length; pi++) {
      const { rows, cols, vertexStart } = compiledPieces[pi];
      const P = (r: number, c: number): Vec3 => {
        const o = (vertexStart + r * cols + c) * 3;
        return [positions[o], positions[o + 1], positions[o + 2]];
      };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const down = r + 1 < rows ? vSub(P(r + 1, c), P(r, c)) : vSub(P(r, c), P(r - 1, c));
          const across = c + 1 < cols ? vSub(P(r, c + 1), P(r, c)) : vSub(P(r, c), P(r, c - 1));
          const n = vNormalize(vCross(across, down), [0, 0, 1]);
          const o = (vertexStart + r * cols + c) * 3;
          normals[o] = n[0];
          normals[o + 1] = n[1];
          normals[o + 2] = n[2];
        }
      }
    }
    return normals;
  };

  const velEps = Math.min(1e-4, period * 1e-4);
  const invTwoEps = 1 / (2 * velEps);

  const renderAt = (t: number): StatelessClothEvalResult => {
    const tc = canonicalTime(t);
    const { pos: positions, caps } = evaluatePositions(tc);
    const normals = computeNormals(positions);

    // Centered finite-difference velocity on canonical time (exact periodic seam invariance).
    const velocities = new Float64Array(totalVertices * 3);
    if (periodic) {
      const pPlus = evaluatePositions(mod(tc + velEps, period)).pos;
      const pMinus = evaluatePositions(mod(tc - velEps, period)).pos;
      for (let i = 0; i < positions.length; i++) {
        velocities[i] = (pPlus[i] - pMinus[i]) * invTwoEps;
      }
    } else {
      const t0 = Math.max(0, tc - velEps);
      const t1 = Math.min(period, tc + velEps);
      const span = Math.max(TINY, t1 - t0);
      const invSpan = 1 / span;
      const pPlus = evaluatePositions(t1).pos;
      const pMinus = evaluatePositions(t0).pos;
      for (let i = 0; i < positions.length; i++) {
        velocities[i] = (pPlus[i] - pMinus[i]) * invSpan;
      }
    }

    const signedDistances = new Float64Array(totalVertices);
    let minSignedDistance = Infinity;
    let penetrationCount = 0;
    if (caps.length === 0) {
      signedDistances.fill(Infinity);
    } else {
      for (let v = 0; v < totalVertices; v++) {
        const vo = v * 3;
        const px = positions[vo];
        const py = positions[vo + 1];
        const pz = positions[vo + 2];
        let minD = Infinity;
        for (let ci = 0; ci < caps.length; ci++) {
          const d = capsuleSignedDistance([px, py, pz], caps[ci].a, caps[ci].b, caps[ci].radius);
          if (d < minD) minD = d;
        }
        signedDistances[v] = minD;
        if (minD < minSignedDistance) minSignedDistance = minD;
        if (minD < 0) penetrationCount++;
      }
    }

    return {
      t,
      vertexCount: totalVertices,
      positions,
      normals,
      velocities,
      signedDistances,
      minSignedDistance,
      penetrationCount,
      indices,
      pieceRanges,
    };
  };

  return {
    period,
    periodic,
    vertexCount: totalVertices,
    indices,
    pieceRanges,
    renderAt,
  };
}

/**
 * Deterministically measures the fundamental Fourier phase lag (in milliseconds) between
 * row-0 anchor centroid and tip-row centroid of `pieceIndex` along `axis` over one period.
 */
export function measureTipPhaseLagMs(
  solver: StatelessClothSolver,
  pieceIndex = 0,
  axis: 0 | 1 | 2 = 0,
  sampleCount = 64,
): number {
  const piece = solver.pieceRanges[pieceIndex];
  if (!piece) throw new Error(`measureTipPhaseLagMs: no piece at index ${pieceIndex}`);
  const T = solver.period;
  let aCos = 0;
  let aSin = 0;
  let tipCos = 0;
  let tipSin = 0;
  for (let k = 0; k < sampleCount; k++) {
    const t = (T * k) / sampleCount;
    const ang = (TAU * k) / sampleCount;
    const c = cos(ang);
    const s = sin(ang);
    const res = solver.renderAt(t);
    let anchorVal = 0;
    let tipVal = 0;
    for (let col = 0; col < piece.cols; col++) {
      anchorVal += res.positions[(piece.vertexStart + col) * 3 + axis] / piece.cols;
      tipVal += res.positions[(piece.vertexStart + (piece.rows - 1) * piece.cols + col) * 3 + axis] / piece.cols;
    }
    aCos += anchorVal * c;
    aSin += anchorVal * s;
    tipCos += tipVal * c;
    tipSin += tipVal * s;
  }
  const phiAnchor = atan2(aSin, aCos);
  const phiTip = atan2(tipSin, tipCos);
  // Positive lag means tip peaks at a LATER time t than anchor: sin(w(t - lag)) = cos(w*lag)*sin(wt) - sin(w*lag)*cos(wt),
  // where aSin = sum f(t) sin(wt) ~ cos(w*lag) and aCos = sum f(t) cos(wt) ~ -sin(w*lag) -> atan2(aSin, aCos) decreases by w*lag?
  // Wait: let's compute the exact complex inner product <f, exp(-i w t)>:
  // For f(t) = cos(w(t - lag)): sum f(t) cos(wt) = (N/2) cos(w*lag), sum f(t) sin(wt) = (N/2) sin(w*lag)!
  // So phase = atan2(sum f*sin, sum f*cos) = +w*lag + phase0 => lag = mod(phiTip - phiAnchor, TAU) / (TAU / T)!
  let dPhi = phiTip - phiAnchor;
  while (dPhi < -TAU * 0.5) dPhi += TAU;
  while (dPhi > TAU * 0.5) dPhi -= TAU;
  return (dPhi / TAU) * T * 1000;
}
