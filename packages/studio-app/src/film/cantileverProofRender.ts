/**
 * CANTILEVER-01 delivery: 80/20 pull sheet, framing & negative-space audit, 6-frame contact sheet,
 * 12-frame Motion Micro-Burst straddling the frame-480 Structural Lock climax, and parallel MP4 bake.
 */
import { createHash } from 'node:crypto';
import { workerData } from 'node:worker_threads';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { FilmDoc, assertValid, encodePng, type Image } from '@sakugra/contracts';
import type { BlenderCameraTrackJson, SpatialArchetype } from '@sakugra/pixel-renderer';
import { runParallelFrames } from '../encode/parallelFramePipe.ts';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import {
  CANTILEVER_BACKGROUND,
  CANTILEVER_SIZE,
  cantileverPixelsPerUnit,
  cantileverProofPlateSources,
  renderCantileverCompositeFrame,
  resolveCantileverCameraAndGraph,
  type CantileverTakeMode,
} from './cantileverProofFilm.ts';
import { CANTILEVER_AUDIO, type cantileverProofEnvelopes } from './cantileverProofScore.ts';

/** Channel-safe 3-column contact sheet builder for arbitrary frame dimensions. */
export function contactSheet(images: readonly Image[], factor = 3): Image {
  if (!images.length) throw new Error('contactSheet requires at least one image');
  const cols = Math.min(3, images.length);
  const rows = Math.ceil(images.length / cols);
  const tileW = Math.max(1, Math.floor(images[0].width / factor));
  const tileH = Math.max(1, Math.floor(images[0].height / factor));
  const pad = 4;
  const width = cols * tileW + (cols + 1) * pad;
  const height = rows * tileH + (rows + 1) * pad;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 10; rgba[i + 1] = 12; rgba[i + 2] = 18; rgba[i + 3] = 255;
  }
  images.forEach((img, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = pad + col * (tileW + pad);
    const oy = pad + row * (tileH + pad);
    for (let y = 0; y < tileH; y++) {
      const sy = Math.min(img.height - 1, Math.floor((y + 0.5) * img.height / tileH));
      for (let x = 0; x < tileW; x++) {
        const sx = Math.min(img.width - 1, Math.floor((x + 0.5) * img.width / tileW));
        const src = (sy * img.width + sx) * 4;
        const dst = ((oy + y) * width + (ox + x)) * 4;
        rgba[dst] = img.rgba[src];
        rgba[dst + 1] = img.rgba[src + 1];
        rgba[dst + 2] = img.rgba[src + 2];
        rgba[dst + 3] = 255;
      }
    }
  });
  return { width, height, rgba };
}

export function cantileverProofPullSheet() {
  return buildAssetPullSheet([
    { need: 'hud:engineering_dashboard' },
    { need: 'instrument:rave_supersaw' },
    { need: 'instrument:rave_wt_lead' },
    { need: 'instrument:rave_arp_pluck' },
    { need: 'music:warm_bass' },
    { need: 'wavetable:hyper_saw_morph' },
    { need: 'foley:landing_thump' },
    { need: 'foley:brush_swatter' },
    { need: 'foley:paper_crumple' },
    { need: 'ir:stone_room' },
    { need: 'spatial:cantilever_growth_kit', bespoke: true },
  ]);
}

/** Canonical 6-frame QA marks spanning anchor survey, eruption, vacuum hold, climax lock, and settle. */
export const CANTILEVER_SHEET_FRAMES = {
  'anchor-survey': 45,
  'pylon-rise': 165,
  'cantilever-erupt': 320,
  'vacuum-hold': 475,
  'climax-lock': 482,
  'monolith-settle': 660,
} as const;

/** 12-frame Motion Micro-Burst straddling the frame-480 Structural Lock climax. */
export const CANTILEVER_MICROBURST_FRAMES: readonly number[] = Array.from({ length: 12 }, (_, i) => 475 + i);

type Envelopes = ReturnType<typeof cantileverProofEnvelopes>;

export interface CantileverFrameContext extends Omit<DeclarativeAlchemyOptions, 'platesByLayerId' | 'cache'> {
  readonly mode: CantileverTakeMode;
  readonly archetype: SpatialArchetype;
  readonly seed: number;
  readonly cameraTrack?: BlenderCameraTrackJson;
  readonly beatEnvelope?: Float64Array;
  readonly lockEnvelope?: Float64Array;
}

export function cantileverFrameContext(opts: {
  envelopes?: Envelopes;
  scale?: number;
  mode?: CantileverTakeMode;
  archetype?: SpatialArchetype;
  seed?: number;
  cameraTrack?: BlenderCameraTrackJson;
} = {}): CantileverFrameContext {
  const scale = opts.scale ?? 1;
  const width = Math.max(2, Math.round((CANTILEVER_SIZE.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((CANTILEVER_SIZE.height * scale) / 2) * 2);
  const mode = opts.mode ?? 'take_a_brutalist';
  const archetype = opts.archetype ?? (mode === 'take_b_blueprint' ? 'crystal_lattice' : 'cantilever_scaffold');
  const seed = opts.seed ?? (mode === 'take_b_blueprint' ? 709 : 401);
  return {
    width,
    height,
    pixelsPerUnit: cantileverPixelsPerUnit(height),
    backgroundHex: CANTILEVER_BACKGROUND,
    mode,
    archetype,
    seed,
    ...(opts.cameraTrack && { cameraTrack: opts.cameraTrack }),
    ...(opts.envelopes && {
      audioEnvelopes: opts.envelopes,
      beatEnvelope: opts.envelopes[CANTILEVER_AUDIO.beat].frameTransient,
      lockEnvelope: opts.envelopes[CANTILEVER_AUDIO.lock].frameTransient,
    }),
  };
}

export function cantileverOptions(ctx: CantileverFrameContext): DeclarativeAlchemyOptions {
  return {
    width: ctx.width,
    height: ctx.height,
    pixelsPerUnit: ctx.pixelsPerUnit,
    backgroundHex: ctx.backgroundHex,
    ...(ctx.audioEnvelopes && { audioEnvelopes: ctx.audioEnvelopes }),
    platesByLayerId: cantileverProofPlateSources({
      width: ctx.width,
      height: ctx.height,
      mode: ctx.mode,
      archetype: ctx.archetype,
      seed: ctx.seed,
      cameraTrack: ctx.cameraTrack,
      beatEnvelope: ctx.beatEnvelope,
      lockEnvelope: ctx.lockEnvelope,
    }),
  };
}

interface WorkerInput {
  readonly cantileverWorker: true;
  readonly film: FilmDoc;
  readonly frames: readonly number[];
  readonly ctx: CantileverFrameContext;
}

const worker = workerData as WorkerInput | null;
if (worker?.cantileverWorker) {
  const settings = cantileverOptions(worker.ctx);
  serveFrameSlices(
    (index) => ({ rgba: renderDeclarativeAlchemyFrame(worker.film, worker.frames[index], settings).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer],
  );
}

/** Subject-masked silhouette coverage & negative space audit (`gate10` >= 22% negative space). */
export function measureCantileverFraming(frame: number, ctx: CantileverFrameContext) {
  const resolved = resolveCantileverCameraAndGraph({
    mode: ctx.mode,
    archetype: ctx.archetype,
    seed: ctx.seed,
    cameraTrack: ctx.cameraTrack,
  });
  const { subjectMask } = renderCantileverCompositeFrame({
    width: ctx.width,
    height: ctx.height,
    ...resolved,
    beatEnvelope: ctx.beatEnvelope,
    lockEnvelope: ctx.lockEnvelope,
  }, frame);

  const { width, height } = ctx;
  let x0 = width, x1 = -1, y0 = height, y1 = -1, covered = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (subjectMask[y * width + x] < 128) continue;
      covered++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const areaPct = round((100 * covered) / (width * height));
  return {
    frame,
    bboxHeightPct: covered > 0 ? round((100 * (y1 - y0 + 1)) / height) : 0,
    bboxWidthPct: covered > 0 ? round((100 * (x1 - x0 + 1)) / width) : 0,
    areaPct,
    negativeSpacePct: round(100 - areaPct),
    clipped: covered > 0 && (x0 <= 1 || y0 <= 1 || x1 >= width - 2 || y1 >= height - 2),
  };
}

export const encodeImage = (img: Image) => encodePng(img.width, img.height, img.rgba);

/** Bake all 720 frames in parallel and stream them into the MP4 muxed with the Gate-9 master WAV. */
export async function bakeCantileverProof(input: {
  film: FilmDoc;
  ctx: CantileverFrameContext;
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
    const data: WorkerInput = { cantileverWorker: true, film, frames, ctx };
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
