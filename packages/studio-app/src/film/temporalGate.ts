/**
 * Decoded-MP4 temporal stability gate. Decodes luma at 270x480 and checks, per frame:
 *  - first difference: mean |L[i] - L[i-1]| (0..255), the same luma-pop idea as Gate 10 `runTemporalOuroborosCheck`;
 *  - second difference: mean |L[i+1] - 2 L[i] + L[i-1]|, which spikes on a one-frame flash even when each step is small.
 * Declared hard-cut frames are exempt (the cut frame for the first difference; the frames either side for the second).
 */
import { spawn } from 'node:child_process';
import { VIDEO_FPS } from '@sakugra/contracts';

export const TEMPORAL_GATE_WIDTH = 270;
export const TEMPORAL_GATE_HEIGHT = 480;
export const TEMPORAL_MAX_DIFF = 16;
export const TEMPORAL_MAX_FLICKER = 20;

export interface TemporalGateReport {
  pass: boolean;
  maxDiff: number;
  /** Decoded frame index of `maxDiff` (-1 when fewer than 2 frames or all diffs were exempt). */
  worstFrame: number;
  maxFlicker: number;
  worstFlickerFrame: number;
  /** Decoded frame indices that were exempted as declared cuts, ascending. */
  cutsExempt: number[];
}

export interface TemporalGateThresholds {
  maxDiff?: number;
  maxFlicker?: number;
}

/** Streaming meter: push decoded luma frames in order, then `report()`. Holds only the last two frames. */
export class LumaFlickerMeter {
  private prev: Uint8Array | null = null;
  private prev2: Uint8Array | null = null;
  private index = -1;
  private maxDiff = 0;
  private worstFrame = -1;
  private maxFlicker = 0;
  private worstFlickerFrame = -1;
  private readonly cuts: ReadonlySet<number>;
  private readonly exempted = new Set<number>();

  /** `cutFrames` are decoded-frame indices where a hard cut begins (first frame of the new shot). */
  private readonly limits: TemporalGateThresholds;

  constructor(cutFrames: Iterable<number> = [], limits: TemporalGateThresholds = {}) {
    this.cuts = new Set(cutFrames);
    this.limits = limits;
  }

  push(luma: Uint8Array): void {
    const i = ++this.index;
    const prev = this.prev, prev2 = this.prev2;
    if (prev) {
      if (this.cuts.has(i)) this.exempted.add(i);
      else {
        let sum = 0;
        for (let p = 0; p < luma.length; p++) sum += Math.abs(luma[p] - prev[p]);
        const d = sum / luma.length;
        if (d > this.maxDiff) { this.maxDiff = d; this.worstFrame = i; }
      }
    }
    if (prev && prev2) {
      // Second difference centred on frame i-1; its neighbourhood touches a cut at i-1 or i.
      const centre = i - 1;
      if (this.cuts.has(centre) || this.cuts.has(i)) {
        this.exempted.add(this.cuts.has(centre) ? centre : i);
      } else {
        let sum = 0;
        for (let p = 0; p < luma.length; p++) sum += Math.abs(luma[p] - 2 * prev[p] + prev2[p]);
        const f = sum / luma.length;
        if (f > this.maxFlicker) { this.maxFlicker = f; this.worstFlickerFrame = centre; }
      }
    }
    this.prev2 = prev;
    this.prev = luma.slice();
  }

  report(): TemporalGateReport {
    const maxDiffLimit = this.limits.maxDiff ?? TEMPORAL_MAX_DIFF;
    const maxFlickerLimit = this.limits.maxFlicker ?? TEMPORAL_MAX_FLICKER;
    const round = (n: number) => Math.round(n * 1000) / 1000;
    return {
      pass: this.maxDiff <= maxDiffLimit && this.maxFlicker <= maxFlickerLimit,
      maxDiff: round(this.maxDiff), worstFrame: this.worstFrame,
      maxFlicker: round(this.maxFlicker), worstFlickerFrame: this.worstFlickerFrame,
      cutsExempt: [...this.exempted].sort((a, b) => a - b),
    };
  }
}

/** Pure helper for already-decoded luma frames. */
export function analyzeLumaFrames(frames: Iterable<Uint8Array>, cutFrames: Iterable<number> = [], limits: TemporalGateThresholds = {}): TemporalGateReport {
  const meter = new LumaFlickerMeter(cutFrames, limits);
  for (const f of frames) meter.push(f);
  return meter.report();
}

export interface TemporalGateOptions extends TemporalGateThresholds {
  ffmpeg: string;
  mp4Path: string;
  /** Declared hard cuts as timeline frames (60 fps by default). */
  cutTimelineFrames?: readonly number[];
  /** Frame rate of the MP4 being decoded (default: the timeline rate). */
  fps?: number;
  timelineFps?: number;
}

/** Map timeline cut frames onto decoded frame indices of an MP4 at `fps`. */
export function mapCutFrames(cuts: readonly number[], fps: number, timelineFps: number = VIDEO_FPS): number[] {
  return [...new Set(cuts.map((c) => Math.floor((c * fps) / timelineFps)))];
}

/** Decode `mp4Path` to 270x480 gray frames via ffmpeg and run the gate. */
export function runTemporalGate(o: TemporalGateOptions): Promise<TemporalGateReport> {
  const fps = o.fps ?? VIDEO_FPS;
  const meter = new LumaFlickerMeter(mapCutFrames(o.cutTimelineFrames ?? [], fps, o.timelineFps), o);
  const frameBytes = TEMPORAL_GATE_WIDTH * TEMPORAL_GATE_HEIGHT;
  const ff = spawn(o.ffmpeg, [
    '-v', 'error', '-i', o.mp4Path, '-an', '-vf', `scale=${TEMPORAL_GATE_WIDTH}:${TEMPORAL_GATE_HEIGHT}:flags=area,format=gray`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  let pending: Buffer = Buffer.alloc(0);
  let frames = 0;
  ff.stderr.on('data', (d: Buffer) => { err += d; });
  ff.stdout.on('data', (chunk: Buffer) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= frameBytes) {
      meter.push(new Uint8Array(pending.buffer, pending.byteOffset, frameBytes));
      frames++;
      pending = pending.subarray(frameBytes);
    }
  });
  return new Promise((resolve, reject) => {
    ff.once('error', reject);
    ff.once('close', (code) => {
      if (code !== 0) reject(new Error(`ffmpeg temporal decode failed: ${err.slice(0, 400)}`));
      else if (frames < 2) reject(new Error(`temporal gate decoded ${frames} frame(s); need at least 2`));
      else resolve(meter.report());
    });
  });
}
