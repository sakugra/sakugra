/**
 * GLASS SAINT delivery: pull sheet, S-rave master (Gate 9 + Acoustic Sight plate), audio-envelope coupling,
 * the 6-frame contact sheet, and the parallel 900-frame bake. Everything renders through the stock
 * `renderDeclarativeAlchemyFrame` and `renderMusicAudio`; this file only wires them together.
 */
import { createHash } from 'node:crypto';
import { workerData } from 'node:worker_threads';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { FilmDoc, assertValid, encodePng, type Image } from '@sakugra/contracts';
import { runParallelFrames } from '../encode/parallelFramePipe.ts';
import { openFilmMp4Sink } from '../mcp/filmMp4.ts';
import { renderMusicAudio, type RenderMusicAudioResult } from '../music/renderMusicAudio.ts';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import {
  GLASS_SAINT_SIZE, GS_AUDIO, GS_BACKGROUND, buildGlassSaintFilmDoc, glassSaintPixelsPerUnit, glassSaintPlateSources,
} from './glassSaintFilm.ts';
import { assertGlassSaintScore, GLASS_SAINT_FRAMES } from './glassSaintScore.ts';

const SPF = 800;

export function glassSaintPullSheet() {
  return buildAssetPullSheet([
    { need: 'prop:winged_statue' }, { need: 'arch:stepped_plinth' },
    { need: 'arch:keystone_arch' }, { need: 'prop:crystal_obelisk' }, { need: 'vfx:glass_fracture' },
    { need: 'instrument:rave_supersaw' }, { need: 'instrument:rave_wt_lead' }, { need: 'instrument:rave_arp_pluck' },
    { need: 'wavetable:hyper_saw_morph' }, { need: 'wavetable:glass_formant_arp' },
    { need: 'impact:sub_drop' }, { need: 'ir:stone_room' }, { need: 'music:warm_bass' },
    { need: 'foley:landing_thump' }, // S-rave kit kick beater click (the clap and hats are kit-synthesized)
  ]);
}

function frameRms(l: Float64Array, r: Float64Array, filter?: (x: number) => number): Float64Array {
  const out = new Float64Array(GLASS_SAINT_FRAMES);
  for (let f = 0; f < GLASS_SAINT_FRAMES; f++) {
    let acc = 0;
    for (let i = f * SPF; i < (f + 1) * SPF; i++) acc += ((filter ? filter(l[i] + r[i]) : l[i] + r[i]) * 0.5) ** 2;
    out[f] = Math.sqrt(acc / SPF);
  }
  return out;
}

/** Music-bus RMS (peak-normalised inside the intro so the arp "breathes") and low-passed drum onsets (kick only). */
export function glassSaintEnvelopes(buses: RenderMusicAudioResult['buses']) {
  const music = frameRms(buses.music.l, buses.music.r);
  const introPeak = Math.max(1e-9, ...music.slice(0, 252));
  const frameRmsMusic = Float64Array.from(music, (v, f) => Math.min(1, v / (f < 252 ? introPeak : Math.max(introPeak, ...music))));
  let lp = 0;
  const kickBand = frameRms(buses.drums.l, buses.drums.r, (x) => (lp += 0.025 * (x - lp))); // ~190 Hz one-pole
  const rise = Float64Array.from(kickBand, (v, f) => Math.max(0, v - (kickBand[f - 1] ?? 0)));
  const top = Math.max(1e-9, ...rise);
  // Each kick onset flares, then releases over ~6 frames so the halation reads at 60 fps; silent between kicks.
  const frameTransient = new Float64Array(rise.length);
  rise.forEach((v, f) => { frameTransient[f] = Math.max(v / top > 0.3 ? Math.min(1, v / top) : 0, (frameTransient[f - 1] ?? 0) * 0.72); });
  return {
    [GS_AUDIO.music]: { frameRms: frameRmsMusic },
    [GS_AUDIO.kick]: { frameTransient, frameRms: kickBand },
  } satisfies NonNullable<DeclarativeAlchemyOptions['audioEnvelopes']>;
}

export function renderGlassSaintAudio() {
  const result = renderMusicAudio(assertGlassSaintScore(), { sightPlateTitle: 'GLASS SAINT' });
  return { result, envelopes: glassSaintEnvelopes(result.buses) };
}

type Envelopes = ReturnType<typeof glassSaintEnvelopes>;
export type GlassSaintFrameContext = Omit<DeclarativeAlchemyOptions, 'platesByLayerId' | 'cache'>;

export function glassSaintFrameContext(envelopes: Envelopes, scale = 1): GlassSaintFrameContext {
  const width = GLASS_SAINT_SIZE.width * scale;
  const height = GLASS_SAINT_SIZE.height * scale;
  return { width, height, pixelsPerUnit: glassSaintPixelsPerUnit(height), backgroundHex: GS_BACKGROUND, audioEnvelopes: envelopes };
}

export const glassSaintOptions = (ctx: GlassSaintFrameContext): DeclarativeAlchemyOptions => ({ ...ctx, platesByLayerId: glassSaintPlateSources() });

// Same frame renderer in the CLI workers and the direct path.
interface WorkerInput { readonly glassSaintWorker: true; readonly film: FilmDoc; readonly frames: readonly number[]; readonly ctx: GlassSaintFrameContext }
const worker = workerData as WorkerInput | null;
if (worker?.glassSaintWorker) {
  const settings = glassSaintOptions(worker.ctx);
  serveFrameSlices((index) => ({ rgba: renderDeclarativeAlchemyFrame(worker.film, worker.frames[index], settings).rgba }),
    ({ rgba }) => [rgba.buffer as ArrayBuffer]);
}

/** Silhouette coverage of the statue layer: bbox fractions of the frame, area fraction, and whether it touches the edge. */
export function measureStatue(film: FilmDoc, frame: number, ctx: GlassSaintFrameContext) {
  const { width, height } = ctx;
  const { subjectMask, rgba } = renderDeclarativeAlchemyFrame(film, frame, { ...glassSaintOptions(ctx), auditLayerId: 'statue' });
  const bg = [0, 2, 4].map((i) => parseInt(GS_BACKGROUND.slice(i, i + 2), 16));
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

/** 3x2 contact sheet, each cell box-downsampled by `factor`. */
export function contactSheet(images: readonly Image[], factor: number): Image {
  const cw = images[0].width / factor;
  const ch = images[0].height / factor;
  const cols = 3;
  const rows = Math.ceil(images.length / cols);
  const pad = 6;
  const width = cols * cw + (cols + 1) * pad;
  const height = rows * ch + (rows + 1) * pad;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([20, 20, 24, 255], i);
  images.forEach((img, n) => {
    const ox = pad + (n % cols) * (cw + pad);
    const oy = pad + Math.floor(n / cols) * (ch + pad);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const acc = [0, 0, 0];
        for (let dy = 0; dy < factor; dy++) {
          for (let dx = 0; dx < factor; dx++) {
            const s = ((y * factor + dy) * img.width + x * factor + dx) * 4;
            for (let c = 0; c < 3; c++) acc[c] += img.rgba[s + c];
          }
        }
        rgba.set([acc[0] / factor ** 2, acc[1] / factor ** 2, acc[2] / factor ** 2, 255], ((oy + y) * width + ox + x) * 4);
      }
    }
  });
  return { width, height, rgba };
}

/** Canonical 6-frame QA marks (intro, wing flash cut, 4.4 s shatter, face punch-in, keyframe 600, final frame). */
export const GLASS_SAINT_SHEET_FRAMES = {
  intro: 120,
  'wing-flash': 259,
  'drop-shatter': 272,
  'face-punch': 392,
  'keyframe-600': 600,
  'final-frame': 899,
} as const;

export const encodeImage = (img: Image) => encodePng(img.width, img.height, img.rgba);

/** Bake all frames in parallel and stream them straight into the MP4 muxed with the master WAV. */
export async function bakeGlassSaint(input: {
  film: FilmDoc; ctx: GlassSaintFrameContext; ffmpeg: string; mp4Path: string; wavPath: string; workers: number;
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
    const data: WorkerInput = { glassSaintWorker: true, film, frames, ctx };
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
