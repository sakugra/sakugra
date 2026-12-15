/**
 * Node exporter for the X-ray split-screen showcase: a format-matched mastered 48 kHz stereo WAV (S0-S5
 * cue score through the portal master: 150 Hz mono-maker, 120 ms vacuum before the 72% hit, crisp snap,
 * sub drop and stone-chamber air tail -> -14 LUFS / -1 dBTP), the frames streamed at the spec fps into
 * ffmpeg (libx264 CRF 18 yuv420p, AAC), plus `<slug>_hero.png`, `<slug>_crop_12x_2up.png` (12x nearest
 * blow-up of the X-ray detail beside the output detail), `<slug>.xray.json` and `provenance.json`
 * (0 AI pixels, 0 AI samples). `workers > 1` bakes frames on a worker pool (this module is its own frame worker)
 * into the smoke-tested hardware H.264 pipe. Import from Node only; the browser barrel is `./index.ts`.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { workerData } from 'node:worker_threads';
import { createProvenanceReceipt, encodePng, sha256Hex, type ProvenanceAssetEntry, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import type { MasteredCinemaAudio } from '@sakugra/sfx-foley';
import { renderParallelFramesToMp4, rgbaToRgb, type ParallelFramePipeResult } from '../encode/parallelFramePipe.ts';
import { masterShowcaseAudio } from '../meshImportMcp.ts';
import { confine } from '../server/paths.ts';
import { renderXrayShowcaseFrame } from './formatBWebAndFormatCCinema.ts';
import { XRAY_INK, totalFrames, type XrayFrame, type XrayFrameTelemetry, type XrayRect, type XrayShowcaseSpec } from './types.ts';

/** Kernels each format runs, for the receipt. */
const KERNELS: Record<XrayShowcaseSpec['format'], string[]> = {
  sprite_arena_8dir: ['asset-vault/p2/bakeActionCombo6Atlas', 'cloth-sim/simulateClothSet', 'pixel-renderer/renderCellWith', 'pixel-renderer/applyStyleCartridgeToGbuffer'],
  web_live_drawn: ['asset-vault/p6/masterStrokes', 'asset-vault/p6/rasterizeWebShowcaseRgba', 'asset-vault/p6/evalScrollTechnique', 'asset-vault/p5/renderPenroseTotemGbuffer', 'pixel-renderer/applyStyleCartridgeToGbuffer'],
  cinema_portal_audio: ['asset-vault/p2/bakeActionCombo6Atlas', 'cloth-sim/simulateClothSet', 'pixel-renderer/applyStyleCartridgeToGbuffer', 'sfx-foley/renderAndMasterCinemaAudio'],
};
const CARTRIDGES: Record<XrayShowcaseSpec['format'], string[]> = {
  sprite_arena_8dir: ['carved_linocut', 'risograph_2ink', 'comic_halftone_12fps', 'sobel_ascii'],
  web_live_drawn: ['neoswiss_architectural_grid', 'acidwave_liquid_chrome', 'dore_engraving'],
  cinema_portal_audio: ['dore_engraving', 'carved_linocut', 'sobel_ascii'],
};

/**
 * The format-matched score: the S0-S5 cue list and master on this clip's slug, length and aspect, so
 * the 120 ms vacuum and the hit land at 72% of `durationSec` (Gate 9 passes at the 6 s showcase length).
 */
export function masterXrayShowcaseAudio(spec: XrayShowcaseSpec): MasteredCinemaAudio {
  return masterShowcaseAudio({ slug: spec.slug, title: `Sakugra X-Ray ${spec.format}`, width: spec.width, height: spec.height, fps: Math.min(120, Math.max(24, spec.fps)), durationSec: spec.durationSec });
}

/** Two `rect`s of `f` blown up `k`x nearest-neighbour side by side, a vermilion gutter between them. */
export function crop2Up(f: { width: number; rgba: Uint8Array }, a: XrayRect, b: XrayRect, k = 12): { width: number; height: number; rgba: Uint8Array } {
  const gut = 2 * k, W = (a.w + b.w) * k + gut, H = Math.max(a.h, b.h) * k;
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) out.set([XRAY_INK.vermilion[0], XRAY_INK.vermilion[1], XRAY_INK.vermilion[2], 255], i * 4);
  const put = (r: XrayRect, ox: number): void => {
    for (let y = 0; y < r.h * k; y++) for (let x = 0; x < r.w * k; x++) {
      const s = ((r.y + Math.floor(y / k)) * f.width + r.x + Math.floor(x / k)) * 4;
      out.set(f.rgba.subarray(s, s + 4), (y * W + ox + x) * 4);
    }
  };
  put(a, 0);
  put(b, a.w * k + gut);
  return { width: W, height: H, rgba: out };
}

/** Stream every frame into ffmpeg with the WAV; resolves with the hero frame. */
function encodeMp4(spec: XrayShowcaseSpec, wavPath: string, outPath: string, heroFrame: number, onFrame: (t: XrayFrameTelemetry) => void): Promise<XrayFrame> {
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) return Promise.reject(new Error('ffmpeg binary not found (set CF_FFMPEG_BIN or install system ffmpeg)'));
  const N = totalFrames(spec), fps = String(spec.fps);
  const args = ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${spec.width}x${spec.height}`, '-r', fps, '-i', 'pipe:0', '-i', wavPath,
    '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', fps,
    '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest', '-movflags', '+faststart', outPath];
  let hero: XrayFrame | null = null;
  return new Promise((done, fail) => {
    const child = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    const err: Buffer[] = [];
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', fail);
    let f = 0, broken = false;
    child.stdin.on('error', () => (broken = true));
    const pump = (): void => {
      try {
        while (f < N && !broken) {
          const fr = renderXrayShowcaseFrame(spec, f);
          onFrame(fr.telemetry);
          if (f === heroFrame) hero = fr;
          f++;
          if (!child.stdin.write(Buffer.from(fr.rgba.buffer, fr.rgba.byteOffset, fr.rgba.byteLength))) return void child.stdin.once('drain', pump);
        }
        child.stdin.end();
      } catch (e) {
        broken = true;
        child.kill();
        fail(e);
      }
    };
    child.on('close', (code) => (code === 0 && hero ? done(hero) : fail(new Error(`ffmpeg exited ${code}: ${Buffer.concat(err).toString('utf8').slice(-400)}`))));
    pump();
  });
}

interface XrayWorkerFrame { rgb: Uint8Array; telemetry: XrayFrameTelemetry }

/** Worker-pool bake into the hardware pipe; the hero is re-rendered on this thread (frames are deterministic). */
async function encodeMp4Parallel(spec: XrayShowcaseSpec, wavPath: string, outPath: string, heroFrame: number, workers: number, onFrame: (t: XrayFrameTelemetry) => void): Promise<{ hero: XrayFrame; bake: ParallelFramePipeResult }> {
  const bake = await renderParallelFramesToMp4<XrayWorkerFrame>({
    worker: new URL(import.meta.url), workerData: { xraySpec: spec }, workers, totalFrames: totalFrames(spec),
    width: spec.width, height: spec.height, fps: spec.fps, outPath, wavPath, onFrame: (_, d) => onFrame(d.telemetry),
  });
  return { hero: renderXrayShowcaseFrame(spec, heroFrame), bake };
}

function receipt(spec: XrayShowcaseSpec, assets: ProvenanceAssetEntry[]): SakugraProvenanceReceipt {
  const bundleId = `sakugra-xray-${spec.slug}`;
  const seed = parseInt(sha256Hex(new TextEncoder().encode(bundleId + assets.map((a) => a.sha256).join(''))).slice(0, 8), 16);
  const r = createProvenanceReceipt({ bundleId, seed, styleCartridges: spec.cartridgeOverride ? [spec.cartridgeOverride] : CARTRIDGES[spec.format], kernels: [...KERNELS[spec.format], 'studio-app/xrayShowcase/renderXrayShowcaseFrame', 'sfx-foley/renderAndMasterCinemaAudio'], assets });
  return { ...r, zero_ai_attestation: { ...r.zero_ai_attestation, ai_generated_samples: 0 } as SakugraProvenanceReceipt['zero_ai_attestation'] };
}

export interface XrayRenderResult {
  ok: true;
  dir: string;
  files: { mp4: string; wav: string; hero: string; crop: string; json: string; provenance: string };
  sha256: { mp4: string; wav: string; hero: string; crop: string; json: string };
  frames: number;
  heroFrame: number;
  integratedLufs: number;
  truePeakDbTp: number;
  receipt: SakugraProvenanceReceipt;
  /** Set when baked on the worker pool (`workers > 1`). */
  bake?: ParallelFramePipeResult;
}

/** `<exportRoot>/_renders/<slug>/`: `.mp4`, `_48k.wav`, `_hero.png`, `_crop_12x_2up.png`, `.xray.json`, `provenance.json`. */
export async function renderXrayShowcaseToDir(spec: XrayShowcaseSpec, opts: { exportRoot: string; heroFrame?: number; workers?: number }): Promise<XrayRenderResult> {
  const N = totalFrames(spec);
  const heroFrame = Math.min(N - 1, Math.max(0, Math.floor(opts.heroFrame ?? N * 0.72)));
  const rel = `_renders/${spec.slug}`;
  const dir = confine(resolve(opts.exportRoot), rel);
  mkdirSync(dir, { recursive: true });
  const s = spec.slug;
  const name = { mp4: `${s}.mp4`, wav: `${s}_48k.wav`, hero: `${s}_hero.png`, crop: `${s}_crop_12x_2up.png`, json: `${s}.xray.json` };
  const audio = masterXrayShowcaseAudio(spec);
  writeFileSync(join(dir, name.wav), audio.wavBytes);
  let litMax = 0, hits = 0;
  const tally = (t: XrayFrameTelemetry): void => {
    litMax = Math.max(litMax, t.litStages);
    if ((t.detail.flags as { hit?: boolean } | undefined)?.hit || t.detail.isHit) hits++;
  };
  const par = (opts.workers ?? 1) > 1 ? await encodeMp4Parallel(spec, join(dir, name.wav), join(dir, name.mp4), heroFrame, opts.workers!, tally) : null;
  const hero = par ? par.hero : await encodeMp4(spec, join(dir, name.wav), join(dir, name.mp4), heroFrame, tally);
  const heroPng = encodePng(hero.width, hero.height, hero.rgba);
  writeFileSync(join(dir, name.hero), heroPng);
  const c = crop2Up(hero, hero.telemetry.focus.left, hero.telemetry.focus.right, 12);
  const cropPng = encodePng(c.width, c.height, c.rgba);
  writeFileSync(join(dir, name.crop), cropPng);
  const json = new TextEncoder().encode(JSON.stringify({ spec, frames: N, heroFrame, hero: hero.telemetry, litStagesMax: litMax, hitFrames: hits, audio: { sampleRate: 48000, integratedLufs: audio.integratedLufs, truePeakDbTp: audio.truePeakDbTp }, ai_generated_pixels: 0, ai_generated_samples: 0 }, null, 2) + '\n');
  writeFileSync(join(dir, name.json), json);
  const mp4 = new Uint8Array(readFileSync(join(dir, name.mp4)));
  const sha256 = { mp4: sha256Hex(mp4), wav: sha256Hex(audio.wavBytes), hero: sha256Hex(heroPng), crop: sha256Hex(cropPng), json: sha256Hex(json) };
  const dims: [number, number] = [spec.width, spec.height];
  const r = receipt(spec, [
    { path: name.mp4, bytes: mp4.byteLength, sha256: sha256.mp4, dimensions: dims, format: 'mp4' },
    { path: name.wav, bytes: audio.wavBytes.byteLength, sha256: sha256.wav, format: 'wav' },
    { path: name.hero, bytes: heroPng.byteLength, sha256: sha256.hero, dimensions: dims, format: 'png' },
    { path: name.crop, bytes: cropPng.byteLength, sha256: sha256.crop, dimensions: [c.width, c.height], format: 'png' },
    { path: name.json, bytes: json.byteLength, sha256: sha256.json, format: 'json' },
  ]);
  writeFileSync(join(dir, 'provenance.json'), JSON.stringify({ ...r, ai_generated_pixels: 0, ai_generated_samples: 0 }, null, 2) + '\n');
  const files = { mp4: `${rel}/${name.mp4}`, wav: `${rel}/${name.wav}`, hero: `${rel}/${name.hero}`, crop: `${rel}/${name.crop}`, json: `${rel}/${name.json}`, provenance: `${rel}/provenance.json` };
  return { ok: true, dir: rel, files, sha256, frames: N, heroFrame, integratedLufs: audio.integratedLufs, truePeakDbTp: audio.truePeakDbTp, receipt: r, ...(par ? { bake: par.bake } : {}) };
}

const workerSpec = (workerData as { xraySpec?: XrayShowcaseSpec } | null)?.xraySpec;
if (workerSpec) {
  serveFrameSlices<XrayWorkerFrame>((f) => {
    const fr = renderXrayShowcaseFrame(workerSpec, f);
    return { rgb: rgbaToRgb(fr.rgba), telemetry: fr.telemetry };
  }, (d) => [d.rgb.buffer as ArrayBuffer]);
}
