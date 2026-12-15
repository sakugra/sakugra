/**
 * BICYCLE FREEHUB RATCHET delivery: pull sheet, framing audit, contact sheet, microburst frames and the parallel
 * 1,200-frame bake. Everything renders through the stock `renderDeclarativeAlchemyFrame`; the master + Gate 9 come from
 * `renderFreehubBeatAudio` in `freehubBeatScore.ts`. Deliberately not re-exported from `film/index.ts` (customer bundle stays lean).
 */
import { createHash } from 'node:crypto';
import { workerData } from 'node:worker_threads';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { FilmDoc, assertValid, encodePng, type Image } from '@sakugra/contracts';
import { runParallelFrames } from '../encode/parallelFramePipe.ts';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import { FREEHUB_BACKGROUND, FREEHUB_SIZE, freehubBeatPixelsPerUnit, freehubBeatPlateSources } from './freehubBeatFilm.ts';
import type { freehubBeatEnvelopes } from './freehubBeatScore.ts';

export { contactSheet } from './glassSaintRender.ts';

export function freehubBeatPullSheet() {
  return buildAssetPullSheet([
    { need: 'prop:bicycle_freehub' }, { need: 'prop:ratchet_pawls' }, { need: 'prop:cassette_sprockets' },
    { need: 'vfx:mechanism_beat_clock' }, { need: 'vfx:cutaway_particles' }, { need: 'hud:engineering_dashboard' },
    { need: 'foley:freehub_pawl_snap' }, { need: 'foley:landing_thump' }, { need: 'impact:sub_drop' }, { need: 'ir:stone_room' },
    { need: 'music:unison_pulse' }, { need: 'music:warm_bass' }, { need: 'instrument:glass_bell' },
    { need: 'score:freehub_beat_form', bespoke: true },
  ]);
}

/** Canonical 6-frame QA marks, one per beat. */
export const FREEHUB_SHEET_FRAMES = {
  'hook-256hz': 30,
  'slowdown-ramp': 180,
  'ratchet-groove': 360,
  'pawl-spark': 465,
  'torque-lock': 755,
  'coast-settle': 1020,
} as const;

/** 12-frame Motion Micro-Burst straddling the frame-750 Torque Lock climax. */
export const FREEHUB_MICROBURST_FRAMES: readonly number[] = Array.from({ length: 12 }, (_, i) => 746 + i);

type Envelopes = ReturnType<typeof freehubBeatEnvelopes>;
export type FreehubFrameContext = Omit<DeclarativeAlchemyOptions, 'platesByLayerId' | 'cache'>;

export function freehubBeatFrameContext(envelopes?: Envelopes, scale = 1): FreehubFrameContext {
  // Round to even pixel dimensions so yuv420p MP4 sinks accept any positive scale.
  const width = Math.max(2, Math.round((FREEHUB_SIZE.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((FREEHUB_SIZE.height * scale) / 2) * 2);
  return {
    width, height, pixelsPerUnit: freehubBeatPixelsPerUnit(height), backgroundHex: FREEHUB_BACKGROUND,
    ...(envelopes && { audioEnvelopes: envelopes }),
  };
}

export const freehubBeatOptions = (ctx: FreehubFrameContext): DeclarativeAlchemyOptions => ({
  ...ctx, platesByLayerId: freehubBeatPlateSources(ctx.width, ctx.height),
});

// Same frame renderer in the CLI workers and the direct path.
interface WorkerInput { readonly freehubWorker: true; readonly film: FilmDoc; readonly frames: readonly number[]; readonly ctx: FreehubFrameContext }
const worker = workerData as WorkerInput | null;
if (worker?.freehubWorker) {
  const settings = freehubBeatOptions(worker.ctx);
  serveFrameSlices((index) => ({ rgba: renderDeclarativeAlchemyFrame(worker.film, worker.frames[index], settings).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer]);
}

/** Silhouette coverage of the freehub internals layer: bbox fractions, area fraction, edge contact, and empty-frame share. */
export function measureFreehubFraming(film: FilmDoc, frame: number, ctx: FreehubFrameContext) {
  const { width, height } = ctx;
  const { subjectMask, rgba } = renderDeclarativeAlchemyFrame(film, frame, { ...freehubBeatOptions(ctx), auditLayerId: 'freehub_internals' });
  const bg = [0, 2, 4].map((i) => parseInt(FREEHUB_BACKGROUND.slice(i, i + 2), 16));
  let empty = 0;
  for (let i = 0; i < rgba.length; i += 4) if (Math.max(...bg.map((v, c) => Math.abs(rgba[i + c] - v))) <= 24) empty++;
  let x0 = width, x1 = -1, y0 = height, y1 = -1, covered = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((subjectMask?.[y * width + x] ?? 0) < 128) continue;
      covered++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    frame, bboxHeightPct: round((100 * (y1 - y0 + 1)) / height), bboxWidthPct: round((100 * (x1 - x0 + 1)) / width),
    areaPct: round((100 * covered) / (width * height)), negativeSpacePct: round((100 * empty) / (width * height)),
    clipped: covered > 0 && (x0 <= 1 || y0 <= 1 || x1 >= width - 2 || y1 >= height - 2),
  };
}

export const encodeImage = (img: Image) => encodePng(img.width, img.height, img.rgba);

/** Bake all frames in parallel and stream them straight into the MP4 muxed with the master WAV. */
export async function bakeFreehubBeat(input: {
  film: FilmDoc; ctx: FreehubFrameContext; ffmpeg: string; mp4Path: string; wavPath: string; workers: number;
  onProgress?: (done: number, total: number) => void;
}) {
  const { film, ctx } = input;
  assertValid(FilmDoc, film);
  const frames = Array.from({ length: film.header.durationFrames }, (_, i) => i);
  const sink = openFilmMp4Sink({
    ffmpeg: input.ffmpeg, outPath: input.mp4Path, width: ctx.width, height: ctx.height, fps: film.output!.fps, wavPath: input.wavPath,
    audioCodec: 'aac', preset: 'fast',
  });
  const hash = createHash('sha256');
  let done = 0;
  try {
    const data: WorkerInput = { freehubWorker: true, film, frames, ctx };
    await runParallelFrames<{ rgba: Uint8Array }>({
      worker: new URL(import.meta.url), workerData: data, workers: input.workers, totalFrames: frames.length,
      frameBytes: ctx.width * ctx.height * 4, sinkFor: () => sink,
      onFrame: (_i, { rgba }) => { hash.update(rgba); input.onProgress?.(++done, frames.length); },
    });
    await sink.end();
  } catch (error) {
    sink.kill();
    throw error;
  }
  return hash.digest('hex');
}
