import type { Timeline } from '@sakugra/contracts';
import { runParallelFrames } from '../../encode/parallelFramePipe.ts';
import { createPictureFrameRenderer, PictureLaneRegistry, type PictureLaneSelection } from './pictureLane.ts';
import type { PictureLaneWorkerData } from './pictureLaneWorker.ts';

export interface RunPictureLaneFramesOptions {
  readonly timeline: Timeline;
  readonly width: number;
  readonly height: number;
  readonly pictureLane?: PictureLaneSelection;
  readonly pictureLanes?: PictureLaneRegistry;
  /** Inclusive film-frame index. */
  readonly startFrame?: number;
  /** Exclusive film-frame index. Defaults to the timeline's end. */
  readonly endFrame?: number;
  readonly workers?: number;
  readonly maxInFlight?: number;
  onFrame(frame: number, rgba: Uint8Array): void | Promise<void>;
}

/** Stream frames in timeline order. Module registrations run in workers and closure plugins run in-process. */
export async function runPictureLaneFrames(options: RunPictureLaneFramesOptions): Promise<void> {
  const { width, height, timeline, workers, maxInFlight, onFrame } = options;
  const startFrame = options.startFrame ?? 0;
  const endFrame = options.endFrame ?? timeline.clock.totalFrames;
  const positiveInt = (n: number): boolean => Number.isSafeInteger(n) && n > 0;
  if (!positiveInt(width) || !positiveInt(height) || !positiveInt(width * height * 4)
    || !Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame)
    || startFrame < 0 || startFrame > endFrame || endFrame > timeline.clock.totalFrames
    || (workers !== undefined && !positiveInt(workers)) || (maxInFlight !== undefined && !positiveInt(maxInFlight))) {
    throw new Error('invalid picture lane dimensions, frame range or worker settings');
  }
  const lane = (options.pictureLanes ?? new PictureLaneRegistry()).resolve(options.pictureLane);
  const context = { timeline, width, height };
  if ('renderFrame' in lane) {
    const render = createPictureFrameRenderer(lane, context);
    for (let frame = startFrame; frame < endFrame; frame++) await onFrame(frame, new Uint8Array(render(frame)));
    return;
  }
  const workerData: PictureLaneWorkerData = { lane: { ...lane, module: lane.module.href }, context, startFrame };
  await runParallelFrames<{ rgba: Uint8Array }>({
    worker: new URL('./pictureLaneWorker.ts', import.meta.url),
    workerData,
    totalFrames: endFrame - startFrame,
    workers,
    maxInFlight: maxInFlight ?? 8,
    frameBytes: width * height * 4,
    label: lane.id,
    onFrame: (job, { rgba }) => onFrame(startFrame + job, rgba),
  });
}
