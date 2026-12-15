/**
 * Deterministic Tension Curve Simplifier & Conducted Hand-Mocap Extractor (`music/takes/curve.ts`).
 *
 * - `simplifyTensionCurve`: Ramer-Douglas-Peucker simplification into <= maxKnots integer
 *   `[0..1000, 0..1000]` `Permille` knots with preserved endpoints and strictly ascending X.
 * - `extractConductedTake`: 1-Euro zero-phase filtering of palm height + pinch gesture drop
 *   detection, clamped explicitly into `600..850` permille (`60..85%`) with `wasClamped`
 *   and `snapNotice` surfaced (never silent).
 */
import {
  canonicalJson,
  clamp,
  clamp01,
  sha256Hex,
  utf8,
  type Permille,
  type ScoreTakeRef,
} from '@sakugra/contracts';
import { filterOneEuroZeroPhase } from '@sakugra/mocap-bridge';

export const DEFAULT_MAX_KNOTS = 32 as const;
export const CONDUCT_DROP_MIN_PERMILLE = 600 as const;
export const CONDUCT_DROP_MAX_PERMILLE = 850 as const;
export const DEFAULT_PINCH_THRESHOLD = 0.28 as const;

export interface ConductedFrameInput {
  readonly frame: number;
  readonly palmHeight01: number;
  readonly pinchRatio01: number;
}

export interface SimplifyCurveResult {
  readonly knots: readonly (readonly [Permille, Permille])[];
  readonly peakPositionPermille: Permille;
  readonly takeRef: ScoreTakeRef;
}

export interface ExtractConductedOptions {
  readonly pinchThreshold?: number;
  readonly maxKnots?: number;
  readonly fps?: number;
}

export interface ConductedTakeResult {
  readonly knots: readonly (readonly [Permille, Permille])[];
  readonly rawDropFrame: number;
  readonly rawDropPctPermille: Permille;
  readonly clampedDropPctPermille: Permille;
  readonly wasClamped: boolean;
  readonly pinchDetected: boolean;
  readonly snapNotice: string;
  readonly takeRef: ScoreTakeRef;
}

function perpDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const ex = px - ax;
    const ey = py - ay;
    return Math.sqrt(ex * ex + ey * ey);
  }
  return Math.abs(dy * px - dx * py + bx * ay - by * ax) / Math.sqrt(lenSq);
}

function normalizePointsToPermilleFloat(
  points: readonly (readonly [number, number])[],
): readonly (readonly [number, number])[] {
  const sorted = [...points]
    .map((p, idx): { readonly x: number; readonly y: number; readonly idx: number } => {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
        throw new Error(`simplifyTensionCurve: non-finite point at index ${idx}`);
      }
      return { x: p[0], y: p[1], idx };
    })
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.idx - b.idx));

  const xMin = sorted[0].x;
  const xMax = sorted[sorted.length - 1].x;
  const xSpan = xMax - xMin;

  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].y < yMin) yMin = sorted[i].y;
    if (sorted[i].y > yMax) yMax = sorted[i].y;
  }

  const yIsNormalized = yMin >= -0.25 && yMax <= 1.25;
  const yIsPermille = !yIsNormalized && yMin >= 0 && yMax <= 1000;
  const ySpan = yMax - yMin;

  const out: (readonly [number, number])[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const px = xSpan > 0 ? ((sorted[i].x - xMin) / xSpan) * 1000 : i === sorted.length - 1 ? 1000 : 0;
    let py: number;
    if (yIsNormalized) {
      py = clamp01(sorted[i].y) * 1000;
    } else if (yIsPermille) {
      py = clamp(sorted[i].y, 0, 1000);
    } else {
      py = ySpan > 0 ? ((sorted[i].y - yMin) / ySpan) * 1000 : 500;
    }
    out.push([clamp(px, 0, 1000), clamp(py, 0, 1000)]);
  }
  return out;
}

/**
 * Iterative top-down Ramer-Douglas-Peucker simplification capped at `maxKnots` vertices.
 * Guarantees endpoints `[0]` and `[n - 1]` are always preserved.
 */
function rdpBudgetIndices(
  pts: readonly (readonly [number, number])[],
  maxKnots: number,
  minEpsilon = 0.75,
): number[] {
  const n = pts.length;
  if (n <= 2) return n === 2 ? [0, 1] : [0];
  const kept = [0, n - 1];

  while (kept.length < maxKnots) {
    let bestSegIdx = -1;
    let bestPointIdx = -1;
    let bestDist = -1;

    for (let s = 0; s < kept.length - 1; s++) {
      const i0 = kept[s];
      const i1 = kept[s + 1];
      if (i1 - i0 <= 1) continue;

      const ax = pts[i0][0];
      const ay = pts[i0][1];
      const bx = pts[i1][0];
      const by = pts[i1][1];

      for (let k = i0 + 1; k < i1; k++) {
        const d = perpDistance(pts[k][0], pts[k][1], ax, ay, bx, by);
        if (d > bestDist) {
          bestDist = d;
          bestSegIdx = s;
          bestPointIdx = k;
        }
      }
    }

    if (bestPointIdx < 0 || bestDist < minEpsilon) {
      break;
    }
    kept.splice(bestSegIdx + 1, 0, bestPointIdx);
  }

  return kept;
}

function finalizeIntegerKnots(
  pts: readonly (readonly [number, number])[],
  indices: readonly number[],
): { readonly knots: readonly (readonly [Permille, Permille])[]; readonly peakPositionPermille: Permille } {
  const raw: [Permille, Permille][] = indices.map((idx, pos) => {
    const x = pos === 0 ? 0 : pos === indices.length - 1 ? 1000 : clamp(Math.round(pts[idx][0]), 0, 1000);
    const y = clamp(Math.round(pts[idx][1]), 0, 1000);
    return [x, y];
  });

  // Enforce strictly ascending X while preserving endpoints 0 and 1000.
  const deduped: [Permille, Permille][] = [];
  for (let i = 0; i < raw.length; i++) {
    const [x, y] = raw[i];
    if (deduped.length === 0) {
      deduped.push([0, y]);
      continue;
    }
    const isLast = i === raw.length - 1;
    const prev = deduped[deduped.length - 1];
    if (isLast) {
      if (prev[0] === 1000) {
        deduped[deduped.length - 1] = [1000, y];
      } else {
        deduped.push([1000, y]);
      }
    } else if (x > prev[0] && x < 1000) {
      deduped.push([x, y]);
    } else if (x === prev[0] && prev[0] > 0) {
      deduped[deduped.length - 1] = [prev[0], Math.max(prev[1], y)];
    }
  }

  let peakPos: Permille = deduped[0][0];
  let peakVal = -1;
  for (let i = 0; i < deduped.length; i++) {
    if (deduped[i][1] > peakVal) {
      peakVal = deduped[i][1];
      peakPos = deduped[i][0];
    }
  }

  return { knots: deduped, peakPositionPermille: peakPos };
}

/**
 * Simplify a drawn or sampled tension curve into `<= maxKnots` integer `Permille` knots
 * (`[0..1000, 0..1000]`) with endpoints preserved and strictly ascending X.
 */
export function simplifyTensionCurve(
  points: readonly (readonly [number, number])[],
  maxKnots: number = DEFAULT_MAX_KNOTS,
): SimplifyCurveResult {
  if (points.length < 2) {
    throw new Error(`simplifyTensionCurve: requires at least 2 points (got ${points.length})`);
  }
  const cappedMax = Math.max(2, Math.floor(maxKnots));
  const norm = normalizePointsToPermilleFloat(points);
  const indices = rdpBudgetIndices(norm, cappedMax);
  const { knots, peakPositionPermille } = finalizeIntegerKnots(norm, indices);
  const sha256 = sha256Hex(utf8(canonicalJson({ kind: 'curve', points })));

  return {
    knots,
    peakPositionPermille,
    takeRef: { kind: 'curve', sha256 },
  };
}

function detectPinchDropIndex(
  sorted: readonly ConductedFrameInput[],
  explicitThreshold: number | undefined,
): { readonly index: number; readonly detected: boolean } {
  const n = sorted.length;
  const ratios = sorted.map((f) => clamp01(f.pinchRatio01));
  const sortedRatios = [...ratios].sort((a, b) => a - b);
  const medianRatio = sortedRatios[n >> 1];
  const minRatio = sortedRatios[0];
  const maxRatio = sortedRatios[n - 1];

  let mode: 'below' | 'above';
  let thresh: number;
  if (explicitThreshold !== undefined) {
    if (explicitThreshold > 0.5) {
      mode = 'above';
      thresh = explicitThreshold;
    } else {
      mode = 'below';
      thresh = explicitThreshold;
    }
  } else if (medianRatio > 0.45 && minRatio <= DEFAULT_PINCH_THRESHOLD) {
    mode = 'below';
    thresh = DEFAULT_PINCH_THRESHOLD;
  } else if (medianRatio < 0.45 && maxRatio >= 1 - DEFAULT_PINCH_THRESHOLD) {
    mode = 'above';
    thresh = 1 - DEFAULT_PINCH_THRESHOLD;
  } else {
    mode = 'below';
    thresh = DEFAULT_PINCH_THRESHOLD;
  }

  const isPinched = (r: number): boolean => (mode === 'below' ? r <= thresh : r >= thresh);

  // Locate contiguous pinch runs; pick the strongest run (deepest dip / highest peak),
  // breaking ties by earliest occurrence.
  let bestRunStart = -1;
  let bestRunBestIdx = -1;
  let bestRunScore = -Infinity;

  let i = 0;
  while (i < n) {
    if (!isPinched(ratios[i])) {
      i++;
      continue;
    }
    const runStart = i;
    let localBestIdx = i;
    let localBestScore = mode === 'below' ? 1 - ratios[i] : ratios[i];
    i++;
    while (i < n && isPinched(ratios[i])) {
      const score = mode === 'below' ? 1 - ratios[i] : ratios[i];
      if (score > localBestScore) {
        localBestScore = score;
        localBestIdx = i;
      }
      i++;
    }
    if (bestRunStart < 0 || localBestScore > bestRunScore + 0.02) {
      bestRunStart = runStart;
      bestRunBestIdx = localBestIdx;
      bestRunScore = localBestScore;
    }
  }

  if (bestRunBestIdx >= 0) {
    return { index: bestRunBestIdx, detected: true };
  }
  return { index: -1, detected: false };
}

/**
 * Extract tension curve knots and a clamped drop proposal (`600..850` permille) from
 * conducted hand mocap frames (`palmHeight01` + `pinchRatio01`).
 */
export function extractConductedTake(
  frames: readonly ConductedFrameInput[],
  opts: ExtractConductedOptions = {},
): ConductedTakeResult {
  if (frames.length < 2) {
    throw new Error(`extractConductedTake: requires at least 2 frames (got ${frames.length})`);
  }

  const sorted = [...frames].sort((a, b) => a.frame - b.frame);
  const fps = opts.fps ?? 60;
  const maxKnots = opts.maxKnots ?? DEFAULT_MAX_KNOTS;

  const rawHeights = new Float64Array(sorted.length);
  for (let i = 0; i < sorted.length; i++) {
    rawHeights[i] = clamp01(sorted[i].palmHeight01);
  }

  const smoothed = filterOneEuroZeroPhase(
    rawHeights,
    fps,
    { minCutoff: 1.4, beta: 0.04, dCutoff: 1 },
    1000,
  );

  const curvePts: [number, number][] = [];
  for (let i = 0; i < sorted.length; i++) {
    curvePts.push([sorted[i].frame, clamp01(smoothed[i])]);
  }
  const simplified = simplifyTensionCurve(curvePts, maxKnots);

  const firstFrame = sorted[0].frame;
  const lastFrame = sorted[sorted.length - 1].frame;
  const frameSpan = lastFrame - firstFrame;

  const pinch = detectPinchDropIndex(sorted, opts.pinchThreshold);
  let rawDropFrame: number;
  let rawDropPctPermille: Permille;

  if (pinch.detected) {
    rawDropFrame = sorted[pinch.index].frame;
    rawDropPctPermille =
      frameSpan > 0
        ? clamp(Math.round(((rawDropFrame - firstFrame) / frameSpan) * 1000), 0, 1000)
        : 667;
  } else {
    rawDropPctPermille = simplified.peakPositionPermille;
    rawDropFrame =
      frameSpan > 0
        ? Math.round(firstFrame + (rawDropPctPermille / 1000) * frameSpan)
        : firstFrame;
  }

  const clampedDropPctPermille = clamp(
    rawDropPctPermille,
    CONDUCT_DROP_MIN_PERMILLE,
    CONDUCT_DROP_MAX_PERMILLE,
  );
  const wasClamped = rawDropPctPermille !== clampedDropPctPermille;

  const snapNotice = wasClamped
    ? `Conducted drop at frame ${rawDropFrame} (${(rawDropPctPermille / 10).toFixed(1)}%) was outside 60.0%..85.0% and clamped explicitly to ${(clampedDropPctPermille / 10).toFixed(1)}%.`
    : `Conducted drop at frame ${rawDropFrame} (${(clampedDropPctPermille / 10).toFixed(1)}%) sits inside 60.0%..85.0%.`;

  const sha256 = sha256Hex(utf8(canonicalJson({ kind: 'conduct', frames })));

  return {
    knots: simplified.knots,
    rawDropFrame,
    rawDropPctPermille,
    clampedDropPctPermille,
    wasClamped,
    pinchDetected: pinch.detected,
    snapNotice,
    takeRef: { kind: 'conduct', sha256 },
  };
}
