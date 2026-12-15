import { createHash, randomUUID } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import { workerData } from 'node:worker_threads';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { VIDEO_FPS } from '@sakugra/contracts';
import { openFfmpegSink, runParallelFrames, x264Bt709Args, type FrameSink } from '../encode/parallelFramePipe.ts';
import { PAEONIA_AUDIO, renderPaeoniaFrame, type PaeoniaRenderOptions } from './paeoniaTenebraeFilm.ts';
import { PAEONIA_SCORE_FRAMES } from './paeoniaTenebraeScore.ts';

export const PAEONIA_MASTER_SIZE = { width: 1920, height: 1080 } as const;
export const PAEONIA_PARITY_FRAMES = [0, 977, 978, 989, 990, 995, 996, 1020, 1439] as const;

export function paeoniaAudioEnvelopes({ frameRms, frameTransient }: {
  frameRms: Float64Array; frameTransient: Float64Array;
}): NonNullable<PaeoniaRenderOptions['audioEnvelopes']> {
  return {
    [PAEONIA_AUDIO.rms]: { frameRms },
    [PAEONIA_AUDIO.transient]: { frameTransient },
  };
}

type RenderContext = PaeoniaRenderOptions & { width: number; height: number; mode: 'film' | 'wallpaper' };
interface WorkerInput {
  paeoniaWorker: true;
  context: RenderContext;
  frames: readonly number[];
}

const worker = workerData as WorkerInput | null;
if (worker?.paeoniaWorker) {
  serveFrameSlices(
    (job) => ({ rgba: renderPaeoniaFrame(worker.frames[job], worker.context).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer],
  );
}

function streamFrames(context: RenderContext, frames: readonly number[], workers: number, sink?: FrameSink,
  onProgress?: (done: number, total: number) => void) {
  const data: WorkerInput = { paeoniaWorker: true, context, frames };
  return runParallelFrames<{ rgba: Uint8Array }>({
    worker: new URL(import.meta.url), workerData: data, totalFrames: frames.length, workers,
    maxInFlight: 2 * Math.min(workers, frames.length), frameBytes: context.width * context.height * 4,
    hashFrames: true, sinkFor: () => sink,
    onFrame: onProgress && ((job) => onProgress(job + 1, frames.length)),
  });
}

type BakeOptions = {
  ffmpeg: string;
  mp4Path: string;
  workers: number;
  onProgress?: (done: number, total: number) => void;
} & (
  | { mode: 'film'; wavPath: string; audioEnvelopes: NonNullable<PaeoniaRenderOptions['audioEnvelopes']> }
  | { mode: 'wallpaper' }
);

export async function bakePaeoniaMaster(input: BakeOptions) {
  if (!Number.isSafeInteger(input.workers) || input.workers < 1) throw new RangeError('Expected a positive worker count');
  const context: RenderContext = {
    ...PAEONIA_MASTER_SIZE, mode: input.mode,
    audioEnvelopes: input.mode === 'film' ? input.audioEnvelopes : undefined,
  };
  const temporary = `${input.mp4Path}.${randomUUID()}.mp4`;
  const audioArgs = input.mode === 'film'
    ? ['-i', input.wavPath, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '320k',
      '-ar', '48000', '-ac', '2', '-flags:a', '+bitexact']
    : ['-map', '0:v:0', '-an'];
  const sink = openFfmpegSink({
    ffmpeg: input.ffmpeg, ...PAEONIA_MASTER_SIZE, fps: VIDEO_FPS, label: `Paeonia ${input.mode}`,
    outArgs: [
      ...audioArgs, '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1',
      '-filter_threads', '1', '-threads:v', '4', '-movflags', '+faststart',
      ...x264Bt709Args(temporary, { crf: 16, preset: 'medium' }),
    ],
  });
  const frames = Array.from({ length: PAEONIA_SCORE_FRAMES }, (_, frame) => frame);
  try {
    const result = await streamFrames(context, frames, input.workers, sink, input.onProgress);
    await rename(temporary, input.mp4Path);
    return { ...result, rawFramesSha256: sink.rawSha256 };
  } catch (error) {
    sink.kill();
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function checkPaeoniaFrameParity(
  context: RenderContext, frames: readonly number[] = PAEONIA_PARITY_FRAMES, bakedFrameSha?: readonly string[],
) {
  const workerHashes = bakedFrameSha
    ? frames.map((frame) => bakedFrameSha[frame])
    : (await streamFrames(context, frames, 2)).frameSha;
  return frames.map((frame, index) => {
    const { rgba } = renderPaeoniaFrame(frame, context);
    const directSha256 = createHash('sha256').update(rgba).digest('hex');
    const workerSha256 = workerHashes[index];
    return { frame, directSha256, workerSha256, match: directSha256 === workerSha256 };
  });
}
