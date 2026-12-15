/**
 * CALIBRE I (Swiss Lever Tourbillon Escapement) delivery:
 * 80/20 pull sheet (88.2% vaulted), 6-frame contact sheet, 12-frame climax microburst,
 * silhouette/negative-space framing audit, and parallel 1,440-frame MP4 bake.
 * Deliberately not re-exported from `film/index.ts` so the customer bundle stays lean.
 */
import { createHash } from 'node:crypto';
import { workerData } from 'node:worker_threads';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { FilmDoc, assertValid, encodePng, type Image } from '@sakugra/contracts';
import { runParallelFrames } from '../encode/parallelFramePipe.ts';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import {
  TOURBILLON_BACKGROUND,
  TOURBILLON_SIZE,
  tourbillonBeatPixelsPerUnit,
  tourbillonBeatPlateSources,
  type TourbillonTakeMode,
} from './tourbillonBeatFilm.ts';
import type { tourbillonBeatEnvelopes } from './tourbillonBeatScore.ts';

export { contactSheet } from './glassSaintRender.ts';

/** 80/20 Vault Pull Sheet: 15 vaulted capabilities + 2 bespoke = 88.2% vaulted, ok: true. */
export function tourbillonBeatPullSheet() {
  return buildAssetPullSheet([
    { need: 'prop:tourbillon_escapement' },
    { need: 'prop:swiss_lever_fork' },
    { need: 'prop:balance_hairspring' },
    { need: 'prop:spur_gear' },
    { need: 'vfx:mechanism_beat_clock' },
    { need: 'vfx:cutaway_particles' },
    { need: 'hud:engineering_dashboard' },
    { need: 'stamp:seal' },
    { need: 'foley:escapement_triple_tick' },
    { need: 'foley:mainspring_wind' },
    { need: 'foley:landing_thump' },
    { need: 'impact:sub_drop' },
    { need: 'ir:stone_room' },
    { need: 'instrument:rave_supersaw' },
    { need: 'instrument:rave_wt_lead' },
    { need: 'instrument:rave_arp_pluck' },
    { need: 'music:warm_bass' },
    { need: 'wavetable:hyper_saw_morph' },
    { need: 'score:tourbillon_horology_form', bespoke: true },
    { need: 'vfx:horological_loupe_shader', bespoke: true },
  ]);
}

/** Canonical 6-frame QA marks spanning wide reveals and rock-steady macro close-ups at 150 BPM. */
export const TOURBILLON_SHEET_FRAMES = {
  'act1-reveal': 120,
  'act2-exploded-stack': 256,
  'act2-gears-macro': 342,
  'act3-loupe-snare-kick': 624,
  'act4-drop-full': 984,
  'act4-heart-macro': 1212,
} as const;

/** 12-frame Motion Micro-Burst straddling the vacuum freeze (952..959) and Bar 10 Master Impulse Lock (960). */
export const TOURBILLON_MICROBURST_FRAMES: readonly number[] = Array.from({ length: 12 }, (_, i) => 954 + i);

type Envelopes = ReturnType<typeof tourbillonBeatEnvelopes>;
export interface TourbillonFrameContext extends Omit<DeclarativeAlchemyOptions, 'platesByLayerId' | 'cache'> {
  readonly mode: TourbillonTakeMode;
}

export function tourbillonBeatFrameContext(
  mode: TourbillonTakeMode = 'take_a_chiaroscuro',
  envelopes?: Envelopes,
  scale = 1,
): TourbillonFrameContext {
  const width = Math.max(2, Math.round((TOURBILLON_SIZE.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((TOURBILLON_SIZE.height * scale) / 2) * 2);
  return {
    mode,
    width,
    height,
    pixelsPerUnit: tourbillonBeatPixelsPerUnit(height),
    backgroundHex: TOURBILLON_BACKGROUND[mode],
    ...(envelopes && { audioEnvelopes: envelopes }),
  };
}

export const tourbillonBeatOptions = (ctx: TourbillonFrameContext): DeclarativeAlchemyOptions => ({
  ...ctx,
  platesByLayerId: tourbillonBeatPlateSources(ctx.mode, ctx.width, ctx.height, ctx.audioEnvelopes),
});

interface WorkerInput {
  readonly tourbillonWorker: true;
  readonly film: FilmDoc;
  readonly frames: readonly number[];
  readonly ctx: TourbillonFrameContext;
}

const worker = workerData as WorkerInput | null;
if (worker?.tourbillonWorker) {
  const settings = tourbillonBeatOptions(worker.ctx);
  serveFrameSlices(
    (index) => ({ rgba: renderDeclarativeAlchemyFrame(worker.film, worker.frames[index], settings).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer],
  );
}

/** Silhouette coverage and negative space audit on `tourbillon_internals` for Gate 10 readability. */
export function measureTourbillonFraming(film: FilmDoc, frame: number, ctx: TourbillonFrameContext) {
  const { width, height, mode } = ctx;
  const { subjectMask, rgba } = renderDeclarativeAlchemyFrame(film, frame, {
    ...tourbillonBeatOptions(ctx),
    auditLayerId: 'material_underpainting',
  });
  const bgHex = TOURBILLON_BACKGROUND[mode];
  const bg = [0, 2, 4].map((i) => parseInt(bgHex.slice(i, i + 2), 16));
  let empty = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (Math.max(...bg.map((v, c) => Math.abs(rgba[i + c] - v))) <= 28) empty++;
  }
  let x0 = width, x1 = -1, y0 = height, y1 = -1, covered = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((subjectMask?.[y * width + x] ?? 0) < 128) continue;
      covered++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    frame,
    bboxHeightPct: round((100 * (y1 - y0 + 1)) / height),
    bboxWidthPct: round((100 * (x1 - x0 + 1)) / width),
    areaPct: round((100 * covered) / (width * height)),
    negativeSpacePct: round((100 * empty) / (width * height)),
    clipped: covered > 0 && (x0 <= 1 || y0 <= 1 || x1 >= width - 2 || y1 >= height - 2),
  };
}

export const encodeImage = (img: Image) => encodePng(img.width, img.height, img.rgba);

/** Bake all 1,440 frames in parallel and stream into bit-exact libx264 MP4 muxed with master WAV. */
export async function bakeTourbillonBeat(input: {
  film: FilmDoc;
  ctx: TourbillonFrameContext;
  ffmpeg: string;
  mp4Path: string;
  wavPath: string;
  workers: number;
  onProgress?: (done: number, total: number) => void;
}) {
  const { film, ctx } = input;
  assertValid(FilmDoc, film);
  const frames = Array.from({ length: film.header.durationFrames }, (_, i) => i);
  const sink = openFilmMp4Sink({
    ffmpeg: input.ffmpeg,
    outPath: input.mp4Path,
    width: ctx.width,
    height: ctx.height,
    fps: film.output!.fps,
    wavPath: input.wavPath,
    audioCodec: 'aac',
    preset: 'fast',
  });
  const hash = createHash('sha256');
  let done = 0;
  try {
    const data: WorkerInput = { tourbillonWorker: true, film, frames, ctx };
    await runParallelFrames<{ rgba: Uint8Array }>({
      worker: new URL(import.meta.url),
      workerData: data,
      workers: input.workers,
      totalFrames: frames.length,
      frameBytes: ctx.width * ctx.height * 4,
      sinkFor: () => sink,
      onFrame: (_i, { rgba }) => {
        hash.update(rgba);
        input.onProgress?.(++done, frames.length);
      },
    });
    await sink.end();
  } catch (error) {
    sink.kill();
    throw error;
  }
  return hash.digest('hex');
}
