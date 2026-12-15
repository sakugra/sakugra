/**
 * Stateless 540x960 B10 risograph bench frame (fluoro pink + blue halftone screens over cream stock, multiply
 * blend, drifting misregistration). Pure math, so the parallel baker benchmark and tests are bit-deterministic.
 * Worker entry for `renderParallelFramesToMp4` when spawned with `workerData: { demoB10: true }`.
 */
import { workerData } from 'node:worker_threads';
import { cos, sin } from '@sakugra/contracts';
import { serveFrameSlices } from '@sakugra/asset-vault/node';

export const DEMO_B10_W = 540, DEMO_B10_H = 960, DEMO_B10_FPS = 60;
const PAPER = [244, 239, 230], PINK = [255, 72, 176], BLUE = [0, 120, 191];

/** Frame `f` as rgb24 (strictly `detMath` `sin`/`cos` + `Math.sqrt` for cross-platform bit-exactness). */
export function renderDemoB10Frame(f: number): Uint8Array {
  const W = DEMO_B10_W, H = DEMO_B10_H, t = f / DEMO_B10_FPS, out = new Uint8Array(W * H * 3);
  const cx = W * (0.5 + 0.25 * sin(t * 1.3)), cy = H * (0.5 + 0.2 * cos(t * 0.9));
  const screens = [
    { ink: PINK, cell: 9, a: 0.26, phase: 0, dx: 0, dy: 0 },
    { ink: BLUE, cell: 11, a: 1.31, phase: 1.7, dx: 2 * sin(t * 2.1), dy: 1 },
  ].map((s) => ({ ...s, c: cos(s.a), s: sin(s.a) }));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = [PAPER[0], PAPER[1], PAPER[2]];
      for (const s of screens) {
        const X = x + s.dx, Y = y + s.dy;
        const u = (X * s.c - Y * s.s) / s.cell, v = (X * s.s + Y * s.c) / s.cell;
        const gu = u - Math.floor(u) - 0.5, gv = v - Math.floor(v) - 0.5;
        const dxC = X - cx, dyC = Y - cy;
        const tone = 0.5 + 0.5 * sin(Math.sqrt(dxC * dxC + dyC * dyC) / 38 - t * 4 + s.phase);
        if (gu * gu + gv * gv < tone * 0.32) for (let k = 0; k < 3; k++) px[k] = (px[k] * s.ink[k]) / 255;
      }
      const o = (y * W + x) * 3;
      out[o] = px[0];
      out[o + 1] = px[1];
      out[o + 2] = px[2];
    }
  }
  return out;
}

if ((workerData as { demoB10?: boolean } | null)?.demoB10) {
  serveFrameSlices((f) => ({ rgb: renderDemoB10Frame(f) }), (d) => [d.rgb.buffer as ArrayBuffer]);
}
