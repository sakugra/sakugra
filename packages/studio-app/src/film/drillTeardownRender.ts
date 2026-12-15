/**
 * CORDLESS DRILL TEARDOWN delivery: pull sheet, framing audit, contact sheet, microburst frames and the parallel
 * 1,200-frame bake. Everything renders through the stock `renderDeclarativeAlchemyFrame`; the master + Gate 9 come from
 * `renderDrillTeardownAudio` in `drillTeardownScore.ts`.
 */
import { createHash } from 'node:crypto';
import { workerData } from 'node:worker_threads';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { FilmDoc, assertValid, encodePng, type Image } from '@sakugra/contracts';
import { runParallelFrames } from '../encode/parallelFramePipe.ts';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import { DRILL_BACKGROUND, DRILL_SIZE, drillTeardownPixelsPerUnit, drillTeardownPlateSources } from './drillTeardownFilm.ts';
import type { drillTeardownEnvelopes } from './drillTeardownScore.ts';

export { contactSheet } from './glassSaintRender.ts';

export function drillTeardownPullSheet() {
  return buildAssetPullSheet([
    { need: 'prop:cordless_drill' }, { need: 'prop:planetary_gearset' }, { need: 'prop:helical_spring' },
    { need: 'prop:dc_motor_core' }, { need: 'prop:chuck_jaws' },
    { need: 'foley:dc_motor_whine' }, { need: 'foley:clutch_ratchet_click' }, { need: 'foley:chuck_jaw_ratchet' },
    { need: 'foley:landing_thump' }, { need: 'impact:sub_drop' }, { need: 'ir:stone_room' },
    { need: 'music:unison_pulse' }, { need: 'music:warm_bass' }, { need: 'instrument:glass_bell' },
    { need: 'score:drill_teardown_form', bespoke: true },
  ]);
}

/** Canonical 6-frame QA marks, one per teardown beat. */
export const DRILL_SHEET_FRAMES = {
  'hook-15360rpm': 30,
  'motor-cutaway': 240,
  'planetary-16x': 480,
  'clutch-slip': 760,
  'chuck-clamp': 930,
  'power-settle': 1100,
} as const;

/** 12-frame Motion Micro-Burst straddling the frame-750 clutch slip climax. */
export const DRILL_MICROBURST_FRAMES: readonly number[] = Array.from({ length: 12 }, (_, i) => 746 + i);

type Envelopes = ReturnType<typeof drillTeardownEnvelopes>;
export type DrillFrameContext = Omit<DeclarativeAlchemyOptions, 'platesByLayerId' | 'cache'>;

export function drillTeardownFrameContext(envelopes?: Envelopes, scale = 1): DrillFrameContext {
  // Round to even pixel dimensions so yuv420p MP4 sinks accept any positive scale.
  const width = Math.max(2, Math.round((DRILL_SIZE.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((DRILL_SIZE.height * scale) / 2) * 2);
  return {
    width, height, pixelsPerUnit: drillTeardownPixelsPerUnit(height), backgroundHex: DRILL_BACKGROUND,
    ...(envelopes && { audioEnvelopes: envelopes }),
  };
}

export const drillTeardownOptions = (ctx: DrillFrameContext): DeclarativeAlchemyOptions => ({ ...ctx, platesByLayerId: drillTeardownPlateSources() });

// Same frame renderer in the CLI workers and the direct path.
interface WorkerInput { readonly drillWorker: true; readonly film: FilmDoc; readonly frames: readonly number[]; readonly ctx: DrillFrameContext }
const worker = workerData as WorkerInput | null;
if (worker?.drillWorker) {
  const settings = drillTeardownOptions(worker.ctx);
  serveFrameSlices((index) => ({ rgba: renderDeclarativeAlchemyFrame(worker.film, worker.frames[index], settings).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer]);
}

/** Silhouette coverage of the drill internals layer: bbox fractions, area fraction, edge contact, and empty-frame share. */
export function measureDrillFraming(film: FilmDoc, frame: number, ctx: DrillFrameContext) {
  const { width, height } = ctx;
  const { subjectMask, rgba } = renderDeclarativeAlchemyFrame(film, frame, { ...drillTeardownOptions(ctx), auditLayerId: 'drill_internals' });
  const bg = [0, 2, 4].map((i) => parseInt(DRILL_BACKGROUND.slice(i, i + 2), 16));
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
export async function bakeDrillTeardown(input: {
  film: FilmDoc; ctx: DrillFrameContext; ffmpeg: string; mp4Path: string; wavPath: string; workers: number;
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
    const data: WorkerInput = { drillWorker: true, film, frames, ctx };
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
