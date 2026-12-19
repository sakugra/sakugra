/**
 * Sakugra v4.1 Multi-Shot Cinema Sequencer `worker_threads` Frame Worker & Smart 9:16 Safe-Zone Cropper
 * (`cinemaSequenceFrameWorker.ts`).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  clamp, sha256Hex,
  type CinemaAudioSignalEnvelope, type CinemaSequenceDoc, type CinemaSequenceShot,
  type CinemaShotRendererFn, type CinemaVerticalCutdownSpec,
} from '@sakugra/contracts';

export interface CinemaSequenceWorkerData {
  readonly doc: CinemaSequenceDoc;
  readonly width: number;
  readonly height: number;
  readonly take?: 'A' | 'B';
  readonly audioEnvelopes?: CinemaAudioSignalEnvelope;
  readonly cacheDir?: string;
  readonly workDir?: string;
  readonly repoRoot?: string;
  readonly verticalCrop?: {
    readonly width: number;
    readonly height: number;
    readonly safeZoneMarginFrac?: number;
    readonly perShotPanX?: Readonly<Record<string, number>>;
    readonly verticalOnly?: boolean;
  };
}

export interface CinemaSequenceWorkerFrameResult {
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly sha256: string;
  readonly shotId: string;
  readonly shotIndex: number;
  readonly cartridgeId: string;
  readonly cartridgeCode: string;
  readonly shotMerkleHash: string;
  readonly verticalRgba?: Uint8Array;
  readonly verticalWidth?: number;
  readonly verticalHeight?: number;
  readonly verticalSha256?: string;
}

/** Deterministic distortion-free 9:16 smart safe-zone crop + bilinear/box resampler. */
export function cropFrameVerticalSafeZone(
  src: Uint8Array, sW: number, sH: number, dW: number, dH: number, panX = 0, marginFrac = 0.08,
): Uint8Array {
  const out = new Uint8Array(dW * dH * 4), sA = sW / Math.max(1, sH), dA = dW / Math.max(1, dH);
  const m = clamp(Number.isFinite(marginFrac) ? marginFrac : 0.08, 0, 0.35);
  let cw = sW, ch = sH, cx = 0, cy = 0;
  if (sA > dA) {
    cw = Math.max(2, Math.min(sW, sH * dA));
    cx = (0.5 + clamp(Number.isFinite(panX) ? panX : 0, -1, 1) * (0.5 - m)) * Math.max(0, sW - cw);
  } else if (sA < dA) {
    ch = Math.max(2, Math.min(sH, sW / dA));
    cy = (sH - ch) * 0.5;
  }
  const sxS = cw / dW, syS = ch / dH, box = sxS > 1.25 || syS > 1.25;
  for (let dy = 0; dy < dH; dy++) {
    const row = dy * dW * 4;
    if (box) {
      const y0 = Math.max(0, Math.floor(cy + dy * syS)), y1 = Math.min(sH, Math.max(y0 + 1, Math.ceil(cy + (dy + 1) * syS)));
      for (let dx = 0; dx < dW; dx++) {
        const x0 = Math.max(0, Math.floor(cx + dx * sxS)), x1 = Math.min(sW, Math.max(x0 + 1, Math.ceil(cx + (dx + 1) * sxS)));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let y = y0; y < y1; y++) for (let so = (y * sW + x0) * 4, x = x0; x < x1; x++, so += 4, n++) {
          r += src[so]; g += src[so + 1]; b += src[so + 2]; a += src[so + 3];
        }
        const inv = 1 / Math.max(1, n), o = row + dx * 4;
        out[o] = Math.round(r * inv); out[o + 1] = Math.round(g * inv); out[o + 2] = Math.round(b * inv); out[o + 3] = Math.round(a * inv);
      }
    } else {
      const sy = clamp(cy + (dy + 0.5) * syS - 0.5, 0, sH - 1), y0 = Math.floor(sy), y1 = Math.min(sH - 1, y0 + 1), fy = sy - y0, iy = 1 - fy;
      for (let dx = 0; dx < dW; dx++) {
        const sx = clamp(cx + (dx + 0.5) * sxS - 0.5, 0, sW - 1), x0 = Math.floor(sx), x1 = Math.min(sW - 1, x0 + 1), fx = sx - x0, ix = 1 - fx;
        const w00 = ix * iy, w10 = fx * iy, w01 = ix * fy, w11 = fx * fy, o = row + dx * 4;
        const a = (y0 * sW + x0) * 4, b = (y0 * sW + x1) * 4, c = (y1 * sW + x0) * 4, d = (y1 * sW + x1) * 4;
        for (let k = 0; k < 4; k++) out[o + k] = Math.round(src[a + k] * w00 + src[b + k] * w10 + src[c + k] * w01 + src[d + k] * w11);
      }
    }
  }
  return out;
}

export const resolveShotVerticalPanX = (shot: CinemaSequenceShot, spec?: Partial<CinemaVerticalCutdownSpec>): number =>
  spec?.perShotPanX?.[shot.id] ?? shot.verticalPanX ?? 0;

let cachedWorkerRenderer: Promise<CinemaShotRendererFn> | null = null;
/** Dynamically loads Slice 1 `./cinemaSequenceCompiler.ts` if present, else `./cinemaSequenceExport.ts` fallback. */
export function resolveDefaultShotRenderer(): Promise<CinemaShotRendererFn> {
  return (cachedWorkerRenderer ??= (async () => {
    try {
      const modPath = './cinemaSequenceCompiler.ts';
      const modUrl = new URL(modPath, import.meta.url);
      if (existsSync(fileURLToPath(modUrl))) {
        const mod = (await import(/* @vite-ignore */ modUrl.href)) as Record<string, unknown>;
        const fn = mod.renderCinemaSequenceFrame ?? mod.compileCinemaSequenceFrame ?? mod.renderSequenceFrame ?? mod.default;
        if (typeof fn === 'function') return fn as CinemaShotRendererFn;
      }
    } catch { /* fallback below */ }
    const exp = await import('./cinemaSequenceExport.ts');
    return exp.renderFallbackCinemaSequenceFrame;
  })());
}

const ownBuf = (u: Uint8Array): Uint8Array =>
  u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u : u.slice();

if (!isMainThread && parentPort) {
  const port = parentPort;
  const input = workerData as CinemaSequenceWorkerData;
  const rendererP = resolveDefaultShotRenderer();
  port.on('message', (msg: { slot?: number; frame: number } | null) => {
    if (msg === null) { port.close(); return; }
    void (async () => {
      const p = await (await rendererP)(input.doc, msg.frame, {
        width: input.width, height: input.height, take: input.take, audioEnvelopes: input.audioEnvelopes,
        capturePasses: false, cacheDir: input.cacheDir, workDir: input.workDir, repoRoot: input.repoRoot,
      });
      const vc = input.verticalCrop, master = ownBuf(p.finalRgba);
      let rgba = master, width = p.width, height = p.height, vRgba: Uint8Array | undefined;
      if (vc) {
        const c = ownBuf(cropFrameVerticalSafeZone(master, p.width, p.height, vc.width, vc.height, resolveShotVerticalPanX(input.doc.shots[p.shotIndex], vc), vc.safeZoneMarginFrac ?? 0.08));
        if (vc.verticalOnly) { rgba = c; width = vc.width; height = vc.height; } else vRgba = c;
      }
      const res: CinemaSequenceWorkerFrameResult = {
        frame: msg.frame, width, height, rgba, sha256: sha256Hex(rgba), shotId: p.shotId, shotIndex: p.shotIndex,
        cartridgeId: p.cartridgeId, cartridgeCode: p.cartridgeCode, shotMerkleHash: p.shotMerkleHash,
        ...(vRgba ? { verticalRgba: vRgba, verticalWidth: vc!.width, verticalHeight: vc!.height, verticalSha256: sha256Hex(vRgba) } : {}),
      };
      const xfer: ArrayBuffer[] = [rgba.buffer as ArrayBuffer, ...(vRgba ? [vRgba.buffer as ArrayBuffer] : [])];
      if (typeof msg.slot === 'number') port.postMessage({ slot: msg.slot, done: res }, xfer);
      else port.postMessage(res, xfer);
    })().catch((err) => setImmediate(() => { throw err; }));
  });
}
