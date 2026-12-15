/**
 * ADAPTER: the mocap pipeline behind the Mocap & Curve Lab.
 *
 * Native: `runPipeline` of `@sakugra/mocap-bridge` (condition, solve, contacts, foot
 * lock, cartoon filter, key picking, timing) and its `DenseCache`: the end-effector curves
 * before (stage 4, "raw") and after (stage 5, "filtered") the cartoon filter, the picked keys
 * and the per-stage diagnostics.
 * There is no recorded footage on the build machine, so the capture a recipe feeds in is
 * mocap-bridge's own synthetic one: its ground-truth walking actor filmed by its synthetic
 * camera (`synthWalkTruth` + `captureLandmarks`), clean or with seeded tracker noise. The
 * preview says so. Pure, no Node or DOM imports.
 */
import { type SkeletonSpec, type Vec3 } from '@sakugra/contracts';
import { captureLandmarks, runPipeline, synthWalkTruth, type LandmarkTrack, type PipelineResult } from '@sakugra/mocap-bridge';
import { type PipelinePreview } from '../registry.ts';

export const MOCAP_PIPELINE_SOURCE = 'mocap-bridge runPipeline';

export const CAPTURE_KINDS = ['clean', 'noisy'] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

const CAPTURE_NOTES: Record<CaptureKind, string> = {
  clean: 'synthetic capture: mocap-bridge ground-truth armed walk, 2400 ms at 30 fps, camera yaw 45 deg, no noise',
  noisy: 'synthetic capture: the same walk with seeded tracker noise (2 px white, 2 px correlated, dropouts, left/right swaps)',
};

export function captureNote(kind: CaptureKind): string {
  return CAPTURE_NOTES[kind];
}

/** The synthetic walking capture (the same two captures mocap-bridge bakes and gates). */
export function syntheticWalkCapture(kind: CaptureKind): LandmarkTrack {
  const truth = synthWalkTruth({ armed: true });
  if (kind === 'noisy') return captureLandmarks(truth, { duration_ms: 2400, view_yaw_deg: 45, noise: { seed: 7, white_px: 2, corr_px: 2, world_m: 0.01, dropout_rate: 0.004, dropout_frames: 3, swap_rate: 0.01, swap_frames: 3 } });
  return captureLandmarks(truth, { duration_ms: 2400, view_yaw_deg: 45 });
}

/** Run the whole pipeline on a capture for a rig. */
export function solveCapture(capture: LandmarkTrack, skeleton: SkeletonSpec, opts: { id: string; rest_pose?: Record<string, number[]>; weapon?: { bone: string; tip: Vec3; base?: Vec3 } | null }): PipelineResult {
  return runPipeline(capture, skeleton, { id: opts.id, rest_pose: opts.rest_pose, weapon: opts.weapon ?? null });
}

function scalars(d: object | null): string {
  if (!d) return 'did not run';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (typeof v === 'number') parts.push(`${k} ${Number.isInteger(v) ? v : Math.round(v * 10000) / 10000}`);
    else if (typeof v === 'boolean' || typeof v === 'string') parts.push(`${k} ${String(v)}`);
  }
  return parts.join(', ');
}

/** What the Curve Lab shows of a pipeline result: curves, keys and one line per stage. */
export function pipelinePreview(result: PipelineResult, capture: string): PipelinePreview {
  const n = result.cache.track.n;
  const channels: PipelinePreview['channels'] = {};
  for (const e of result.cache.effectors) {
    for (let axis = 0; axis < 3; axis++) {
      const raw = new Float64Array(n), filtered = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        raw[i] = e.raw[i * 3 + axis];
        filtered[i] = e.filtered[i * 3 + axis];
      }
      channels[`${e.id}.${'xyz'[axis]}`] = { raw, filtered };
    }
  }
  const d = result.diagnostics;
  return {
    tick_ms: result.cache.track.tick_ms,
    n_ticks: n,
    periodic: result.cache.track.periodic,
    channels,
    keys: result.keys.keys.map((k, i) => ({ tick: k.tick, pinned: k.pinned, reason: k.reason, moved: k.moved === true, rel_duration: result.clip.keys[i]?.rel_duration ?? 1 })),
    dropped_pins: result.keys.dropped_pins.map((p) => ({ tick: p.tick, reason: p.reason })),
    min_change: result.keys.min_change,
    symmetric: result.keys.symmetric,
    stages: [
      `1 condition: ${scalars(d.condition)}`,
      `2-3 solve: ${scalars(d.solver)}`,
      `loop: ${d.loop ? `${d.loop.ticks} ticks cut from tick ${d.loop.start_tick}` : 'kept as a one-shot'}`,
      `4 contacts and foot lock: ${scalars(d.lock)}`,
      `5 cartoon filter: ${scalars(d.cartoon)}`,
      `6 keys: ${result.keys.keys.length} keys at ticks ${result.keys.keys.map((k) => k.tick).join(' ')}, smallest silhouette change ${Math.round(result.keys.min_change * 100) / 100} tx`,
      `7-8 timing: fps ${result.clip.fps}, durations ${result.clip.keys.map((k) => k.rel_duration).join(' ')}, first key at ${result.build.phase_ms} ms of the dense track`,
    ],
    capture,
  };
}

export interface CurveSet {
  tick_ms: number;
  n_ticks: number;
  /** The curve the keys are picked from. */
  filtered: Float64Array;
  /** The same curve before the cartoon filter, or null when the recipe has no capture behind it. */
  raw: Float64Array | null;
  /** What the raw curve is, or why there is none. */
  raw_note: string;
  unit: 'm' | 'rad';
}

/** Raw and filtered curve of one end-effector axis of a pipeline recipe. */
export function curvesFor(pipeline: Pick<PipelinePreview, 'tick_ms' | 'n_ticks' | 'channels'>, channel: string): CurveSet {
  const c = pipeline.channels[channel];
  if (!c) throw new Error(`unknown channel "${channel}"`);
  return { tick_ms: pipeline.tick_ms, n_ticks: pipeline.n_ticks, filtered: c.filtered, raw: c.raw, raw_note: 'raw: stage 4 (solved and foot-locked, before the cartoon filter)', unit: 'm' };
}

/** The one curve a dense-track recipe has (the tracer's synthetic joint angles): no capture, so no raw curve. */
export function denseCurves(dense: { tick_ms: number; period_ms: number; channels: Record<string, Float64Array> }, channel: string): CurveSet {
  const filtered = dense.channels[channel];
  if (!filtered) throw new Error(`unknown channel "${channel}"`);
  return { tick_ms: dense.tick_ms, n_ticks: dense.period_ms / dense.tick_ms, filtered, raw: null, raw_note: 'no raw curve: this recipe is a synthetic dense walk with no capture behind it (pick mocap_walk for the pipeline)', unit: 'rad' };
}

/** Contact spans of one foot over the key columns: [first key, last key] pairs, wrapping spans split in two. */
export function contactSpans(flags: readonly boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] && start < 0) start = i;
    if (!flags[i] && start >= 0) {
      out.push([start, i - 1]);
      start = -1;
    }
  }
  if (start >= 0) out.push([start, flags.length - 1]);
  return out;
}
