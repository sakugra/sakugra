import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import {
  buildFfmpegRgbPipeArgs,
  buildStaticBackgroundRef,
  extractHandMocapFromVideo,
  extractHandSilhouetteMask,
  normalizeRgbFrameToAspect,
  quantizeMaskToSobelAscii,
} from '../src/ffmpegVideoHandIngest.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function fillRectRgb(
  buf: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * width + x) * 3;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
    }
  }
}

describe('ffmpegVideoHandIngest (Zero-Python Node Hand Mocap)', () => {
  it('normalizeRgbFrameToAspect preserves 9:16 portrait aspect ratio inside 4:3 target via pillarbox padding', () => {
    const srcW = 108;
    const srcH = 192;
    const dstW = 160;
    const dstH = 120;
    const src = new Uint8Array(srcW * srcH * 3);
    // Dark blue background + centered 32x32 bright orange square in source portrait coordinates.
    fillRectRgb(src, srcW, 0, 0, srcW, srcH, 12, 18, 28);
    fillRectRgb(src, srcW, 38, 80, 70, 112, 240, 140, 60);

    const dst = normalizeRgbFrameToAspect(src, srcW, srcH, dstW, dstH);
    expect(dst.length).toBe(dstW * dstH * 3);

    // Pillarboxed left and right strips must stay pure black [0, 0, 0].
    for (let y = 0; y < dstH; y++) {
      const leftIdx = (y * dstW + 5) * 3;
      const rightIdx = (y * dstW + (dstW - 6)) * 3;
      expect(dst[leftIdx]).toBe(0);
      expect(dst[leftIdx + 1]).toBe(0);
      expect(dst[leftIdx + 2]).toBe(0);
      expect(dst[rightIdx]).toBe(0);
      expect(dst[rightIdx + 1]).toBe(0);
      expect(dst[rightIdx + 2]).toBe(0);
    }

    // Measure bounding box of the orange square in dst: must remain 1:1 (not stretched to 4:3).
    let minX = dstW;
    let maxX = -1;
    let minY = dstH;
    let maxY = -1;
    for (let y = 0; y < dstH; y++) {
      for (let x = 0; x < dstW; x++) {
        const o = (y * dstW + x) * 3;
        if (dst[o] > 200 && dst[o + 1] > 100 && dst[o + 2] < 100) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    expect(boxW).toBeGreaterThanOrEqual(18);
    expect(boxH).toBeGreaterThanOrEqual(18);
    expect(Math.abs(boxW - boxH)).toBeLessThanOrEqual(1);
  });

  it('buildStaticBackgroundRef + extractHandSilhouetteMask removes upper-half static tripod bar while preserving foreground hand', () => {
    const W = 80;
    const H = 60;
    const restFrames: Uint8Array[] = [];

    // 5 closed-fist rest frames: static warm-tinted tripod bar in upper half (x=50..60, y=4..26),
    // resting fist tucked in lower half (x=28..48, y=38..58).
    for (let k = 0; k < 5; k++) {
      const f = new Uint8Array(W * H * 3);
      fillRectRgb(f, W, 0, 0, W, H, 18, 22, 26);
      // Warm tripod bar that would fool naive skin-only thresholding without background subtraction!
      fillRectRgb(f, W, 50, 4, 60, 26, 178 + (k % 2), 140, 118);
      // Resting fist in lower half
      fillRectRgb(f, W, 28, 38, 48, 58, 212, 160, 134);
      restFrames.push(f);
    }

    const bgRef = buildStaticBackgroundRef(restFrames, W, H, 0.5);
    expect(bgRef.length).toBe(W * H * 3);
    // Tripod bar pixel in upper half is captured in bgRef
    const tripodSample = (12 * W + 54) * 3;
    expect(bgRef[tripodSample]).toBe(178);
    // Lower half stays zeroed so resting fist is never baked into bgRef
    const lowerSample = (45 * W + 38) * 3;
    expect(bgRef[lowerSample]).toBe(0);

    // Active frame: same static tripod bar at x=50..60, y=4..26 + raised hand silhouette at x=22..40, y=14..54
    const active = new Uint8Array(W * H * 3);
    fillRectRgb(active, W, 0, 0, W, H, 18, 22, 26);
    fillRectRgb(active, W, 50, 4, 60, 26, 178, 140, 118);
    fillRectRgb(active, W, 22, 14, 40, 54, 214, 162, 135);

    const mask = extractHandSilhouetteMask(active, W, H, {
      bgRef,
      bgThreshold: 42,
      lumaThreshold: 78,
      upperBgFrac: 0.5,
    });

    // Static tripod bar in upper half is cleanly zeroed out
    for (let y = 6; y < 24; y++) {
      for (let x = 52; x < 58; x++) {
        expect(mask[y * W + x]).toBe(0);
      }
    }

    // Moving hand silhouette (both upper raised fingers and lower palm) is strongly preserved
    expect(mask[20 * W + 30]).toBeGreaterThanOrEqual(200);
    expect(mask[42 * W + 30]).toBeGreaterThanOrEqual(200);
  });

  it('quantizeMaskToSobelAscii emits deterministic directional edges (|, -, /, \\) and exact coverage', () => {
    const W = 80;
    const H = 60;

    // 1) Centered 40x30 rectangle -> exact 25% coverage + crisp | and - borders
    const rectMask = new Uint8Array(W * H);
    for (let y = 15; y < 45; y++) {
      for (let x = 20; x < 60; x++) {
        rectMask[y * W + x] = 255;
      }
    }

    const resA = quantizeMaskToSobelAscii(rectMask, W, H, 80, 45);
    const resB = quantizeMaskToSobelAscii(rectMask, W, H, 80, 45);
    expect(resA.cols).toBe(80);
    expect(resA.rows).toBe(45);
    expect(resA.edgeMag.length).toBe(80 * 45);
    expect(resA.coverage).toBeCloseTo(0.25, 6);
    expect(resA.chars).toBe(resB.chars);
    expect(Array.from(resA.edgeMag)).toEqual(Array.from(resB.edgeMag));

    const lines = resA.chars.split('\n');
    expect(lines.length).toBe(45);
    for (const line of lines) expect(line.length).toBe(80);
    expect(resA.chars).toContain('|');
    expect(resA.chars).toContain('-');

    // 2) Diagonal '/' edge (x + y >= 70)
    const slashMask = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x + y >= 70) slashMask[y * W + x] = 255;
      }
    }
    const slashGrid = quantizeMaskToSobelAscii(slashMask, W, H, 80, 45);
    expect(slashGrid.chars).toContain('/');

    // 3) Diagonal '\' edge (y - x >= 0)
    const backslashMask = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (y - x >= 0) backslashMask[y * W + x] = 255;
      }
    }
    const backslashGrid = quantizeMaskToSobelAscii(backslashMask, W, H, 80, 45);
    expect(backslashGrid.chars).toContain('\\');
  });

  it('buildFfmpegRgbPipeArgs uses -fps_mode passthrough (never -vsync) and valid aspect-preserving pad filter', () => {
    const args = buildFfmpegRgbPipeArgs('sample/hand.mp4', {
      fps: 60,
      outW: 160,
      outH: 120,
      startSec: 1.5,
      durationSec: 4,
    });

    expect(args).not.toContain('-vsync');
    const fpsModeIdx = args.indexOf('-fps_mode');
    expect(fpsModeIdx).toBeGreaterThanOrEqual(0);
    expect(args[fpsModeIdx + 1]).toBe('passthrough');

    const vfIdx = args.indexOf('-vf');
    expect(vfIdx).toBeGreaterThanOrEqual(0);
    const vf = args[vfIdx + 1];
    expect(vf).toContain('fps=60');
    expect(vf).toContain('scale=160:120:force_original_aspect_ratio=decrease');
    expect(vf).toContain('pad=160:120:(ow-iw)/2:(oh-ih)/2:black');
    expect(vf).toContain('format=rgb24');

    expect(args.slice(-5)).toEqual(['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  });

  it('extractHandMocapFromVideo streams ffmpeg pipe:1 into Node with deterministic SHA-256 provenance', async () => {
    const ffmpeg = resolveFfmpegPath();
    if (!ffmpeg) return;

    const tmpDir = join(REPO, '.tools', 'tmp', 'hand-ingest-test');
    mkdirSync(tmpDir, { recursive: true });
    try {
      const mp4Path = join(tmpDir, 'synthetic_hand_9x16.mp4');
      // Generate a real 9:16 portrait mp4 with a skin-toned box on a dark background.
      const gen = spawnSync(
        ffmpeg,
        [
          '-v', 'error',
          '-y',
          '-f', 'lavfi',
          '-i', 'color=c=#14181e:s=108x192:r=24:d=0.25',
          '-vf', 'drawbox=x=30:y=60:w=48:h=84:color=#d89e82:t=fill',
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          mp4Path,
        ],
        { windowsHide: true },
      );
      if (gen.status !== 0) return;

      const run1 = await extractHandMocapFromVideo(mp4Path, {
        ffmpegPath: ffmpeg,
        fps: 24,
        outW: 160,
        outH: 120,
        asciiCols: 80,
        asciiRows: 45,
      });
      const run2 = await extractHandMocapFromVideo(mp4Path, {
        ffmpegPath: ffmpeg,
        fps: 24,
        outW: 160,
        outH: 120,
        asciiCols: 80,
        asciiRows: 45,
      });

      expect(run1.frameCount).toBeGreaterThanOrEqual(4);
      expect(run1.provenance.ai_generated_pixels).toBe(0);
      expect(run1.provenance.source_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(run1.provenance.output_sha256).toBe(run2.provenance.output_sha256);

      const first = run1.frames[0];
      expect(first.coverage).toBeGreaterThan(0.05);
      expect(first.ascii?.cols).toBe(80);
      expect(first.ascii?.rows).toBe(45);
      expect(first.ascii?.chars).toContain('|');
      expect(first.ascii?.chars).toContain('-');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
