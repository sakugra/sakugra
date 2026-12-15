import { describe, expect, it } from 'vitest';
import { decodePng } from '@sakugra/contracts';
import { preflightFrames, runExportPreflight } from '../src/film/exportPreflight.ts';

const W = 120, H = 160, BG = 'F7F3EA';

function frame(box?: { x0: number; y0: number; x1: number; y1: number }) {
  const rgba = new Uint8Array(W * H * 4);
  for (let p = 0; p < W * H; p++) rgba.set([0xf7, 0xf3, 0xea, 255], p * 4);
  if (box) {
    for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) rgba.set([20, 20, 30, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}

describe('export preflight', () => {
  it('samples six frames from slice centres', () => {
    expect(preflightFrames(600)).toEqual([50, 150, 250, 350, 450, 550]);
    expect(preflightFrames(3)).toHaveLength(6);
    expect(() => preflightFrames(0)).toThrow();
  });

  it('renders a 3x2 sheet and passes a centred subject', () => {
    const r = runExportPreflight({
      durationFrames: 600, width: W, height: H, bgHex: BG, cellWidth: 60,
      renderFrame: () => frame({ x0: 40, y0: 50, x1: 80, y1: 110 }),
    });
    expect(r.pass).toBe(true);
    expect(r.clipped).toBe(false);
    expect(r.frames).toHaveLength(6);
    expect(r.areaPct).toBeCloseTo((40 * 60 * 100) / (W * H), 1);
    expect(r.negativeSpacePct).toBeGreaterThan(80);
    expect(r.sheet).toMatchObject({ width: 180, height: 160 });
    const png = decodePng(r.sheet.png);
    expect([png.width, png.height]).toEqual([180, 160]);
  });

  it('flags a subject that touches the edge and a starved negative space', () => {
    const clipped = runExportPreflight({
      durationFrames: 600, width: W, height: H, bgHex: BG,
      renderFrame: () => frame({ x0: 0, y0: 40, x1: 60, y1: 100 }),
    });
    expect(clipped.clipped).toBe(true);
    expect(clipped.pass).toBe(false);

    const crowded = runExportPreflight({
      durationFrames: 600, width: W, height: H, bgHex: BG,
      renderFrame: () => frame({ x0: 5, y0: 5, x1: 115, y1: 155 }),
    });
    expect(crowded.negativeSpacePct).toBeLessThan(22);
    expect(crowded.pass).toBe(false);
  });

  it('rejects a renderer that returns the wrong size', () => {
    expect(() => runExportPreflight({
      durationFrames: 60, width: W, height: H, bgHex: BG, renderFrame: () => ({ width: 2, height: 2, rgba: new Uint8Array(16) }),
    })).toThrow(/expected/);
  });
});
