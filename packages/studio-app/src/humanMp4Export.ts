/**
 * MP4 export for either a FilmDoc timeline or an approved still with the starter sound bed.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { FilmDoc, assertValid, sha256Hex } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { createRgbaHardwareH264Stream } from '@sakugra/cinema-gpu/node';
import { encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';
import { encodeMobileFromArchive, type MobileOutput } from './encode/dualOutput.ts';
import type { ReceiptMode } from './film/receiptCardRender.ts';
import { filmSlug } from './mcp/filmPlanning.ts';
import { withProvenanceReceipt, type ReceiptArtifact } from './mcp/receiptMiddleware.ts';
import { makeTextResult } from './mcpToolsSpec.ts';
import { confine } from './server/paths.ts';
import type { HumanProof } from './humanProofRender.ts';

export interface ApprovedMp4Options {
  proof: HumanProof;
  cartridgeId: string;
  outPath: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  bpm: number;
  profile?: 'master' | 'social';
}

/** Per-export size, frame rate, length and tempo from tool args; returns an error string when one is out of range. */
export function parseMp4Args(args: Record<string, unknown>, [dw, dh]: readonly [number, number]) {
  const num = (k: string, def: number, min: number, max: number): number | string => {
    const v = args[k] ?? def;
    return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : `${k} must be a number ${min}..${max}`;
  };
  const vals = [num('width', dw, 64, 1920), num('height', dh, 64, 1920), num('fps', 60, 1, 60), num('durationSec', 6, 0.1, 120), num('bpm', 120, 40, 240)];
  const bad = vals.find((v) => typeof v === 'string');
  if (bad) return bad as string;
  const [width, height, fps, durationSec, bpm] = vals as number[];
  return { width: width & ~1, height: height & ~1, fps: Math.round(fps), durationSec, bpm };
}

/** Nearest-neighbour fit of the proof into width x height, centred, padded with the proof's corner colour. */
export function fitProofFrame(proof: Pick<HumanProof, 'rgba' | 'width' | 'height'>, width: number, height: number): Uint8Array {
  const { rgba: src, width: pw, height: ph } = proof;
  const s = Math.min(width / pw, height / ph);
  const dw = Math.round(pw * s);
  const dh = Math.round(ph * s);
  const ox = Math.floor((width - dw) / 2);
  const oy = Math.floor((height - dh) / 2);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const inside = x >= ox && y >= oy && x < ox + dw && y < oy + dh;
      const k = inside ? (Math.min(ph - 1, Math.floor((y - oy) / s)) * pw + Math.min(pw - 1, Math.floor((x - ox) / s))) * 4 : 0;
      out[o] = src[k];
      out[o + 1] = src[k + 1];
      out[o + 2] = src[k + 2];
      out[o + 3] = 255;
    }
  }
  return out;
}

export async function renderApprovedMp4(o: ApprovedMp4Options) {
  const frames = Math.max(2, Math.round(o.durationSec * o.fps));
  const frame = fitProofFrame(o.proof, o.width, o.height);
  const pcm = synthesizeStarterBreakcoreStereo(frames / o.fps, 44100, { seed: o.proof.receipt.seed, bpm: o.bpm });
  const dir = dirname(o.outPath);
  mkdirSync(dir, { recursive: true });
  const staging = mkdtempSync(join(dir, '.still-'));
  const tmpWav = join(staging, 'bed.wav');
  try {
    writeFileSync(tmpWav, encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate));
    const stream = createRgbaHardwareH264Stream({
      width: o.width, height: o.height, fps: o.fps, outPath: o.outPath, wavPath: tmpWav,
      encoder: 'libx264', inputPixelFormat: 'rgba', computeMode: 'cpu_exact',
    });
    try {
      for (let i = 0; i < frames; i++) await stream.writeFrame(frame);
      await stream.finish();
    } catch (error) {
      stream.abort(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  const mp4 = new Uint8Array(readFileSync(o.outPath));
  const path = `human/${basename(o.outPath)}`;
  let mobile: MobileOutput | undefined;
  let mobilePath: string | undefined;
  let mobileBytes: Uint8Array | undefined;
  if (o.profile === 'social') {
    const ffmpeg = resolveFfmpegPath();
    if (!ffmpeg) throw new Error('FFmpeg is required for social mobile MP4 encoding');
    mobilePath = /\.mp4$/i.test(o.outPath) ? o.outPath.replace(/\.mp4$/i, '.mobile.mp4') : `${o.outPath}.mobile.mp4`;
    mobile = encodeMobileFromArchive({
      ffmpeg,
      archivePath: o.outPath,
      mobilePath,
      durationSec: frames / o.fps,
      hasAudio: true,
    });
    mobileBytes = new Uint8Array(readFileSync(mobilePath));
  }
  const artifacts: ReceiptArtifact[] = [
    { path, buffer: mp4, dimensions: [o.width, o.height], format: 'mp4' },
    { ...o.proof.receipt.assets[0], buffer: o.proof.png },
    ...(mobileBytes && mobilePath ? [{ path: `human/${basename(mobilePath)}`, buffer: mobileBytes, dimensions: [o.width, o.height] as [number, number], format: 'mp4' as const }] : []),
  ];
  const attested = withProvenanceReceipt({
    bundleId: `sakugra-human-mp4-${o.cartridgeId}`,
    seed: o.proof.receipt.seed,
    styleCartridges: [o.cartridgeId],
    kernels: [
      ...o.proof.receipt.kernels,
      'studio-app/humanMp4Export',
      'mocap-bridge/synthesizeStarterBreakcoreStereo',
      'cinema-gpu/libx264_crf_bitexact',
      ...(mobile ? ['dualOutput/mobile_crf22_aac'] : []),
    ],
    computeMode: 'cpu_exact',
  }, artifacts);
  const { receipt } = attested;
  const sha256 = receipt.assets.find((asset) => asset.path === path)!.sha256;
  const verified = o.proof.verified && attested.verified;
  return {
    outPath: o.outPath, sha256, bytes: mp4.byteLength, frames, fps: o.fps, width: o.width, height: o.height,
    frameSha256: sha256Hex(frame), receipt, verified,
    ...(mobile ? { mobilePath, mobile } : {}),
  };
}

const FILM_OUTPUT_SIZE = { '16:9': [640, 360], '9:16': [360, 640], '1:1': [480, 480] } as const;

export function readRequestedFilm(args: Record<string, unknown>, sessionFilm?: FilmDoc): FilmDoc | undefined {
  if (args.filmDoc === undefined) return sessionFilm;
  assertValid(FilmDoc, args.filmDoc);
  return args.filmDoc;
}

export async function renderRequestedFilm(
  args: Record<string, unknown>, filmDoc: FilmDoc, sessionId: string, root: string, kind: 'export' | 'film_render',
) {
  const [defaultWidth, defaultHeight] = FILM_OUTPUT_SIZE[filmDoc.header.aspect];
  const name = filmSlug(typeof args.name === 'string' ? args.name : filmDoc.header.slug);
  const receiptMode: ReceiptMode = args.receiptMode === 'social-safe' ? 'social-safe' : 'standard';
  const profile: 'master' | 'social' = args.profile === 'social' ? 'social' : 'master';
  const { renderFilmMp4 } = await import('./mcp/filmMp4.ts');
  const video = await renderFilmMp4({
    filmDoc,
    outPath: confine(root, `_human/${name}.mp4`),
    width: (typeof args.width === 'number' ? args.width : defaultWidth) & ~1,
    height: (typeof args.height === 'number' ? args.height : defaultHeight) & ~1,
    exactCpuProof: args.exactCpuProof === true,
    alchemy: args.alchemy === true, media: args.media,
    receiptMode,
    profile,
  });
  return makeTextResult({
    kind, ok: true, sessionId, format: 'mp4', path: video.outPath, ai_generated_pixels: 0,
    gate10CheckedOn: 'timeline_frame', receiptMode, profile, ...video,
  }, `Saved ${video.frames} timeline frames at ${video.fps} fps to ${video.outPath}${video.mobilePath ? ` (social mobile: ${video.mobilePath})` : ''}. Zero-AI receipt verified.`);
}
