/**
 * Pure-TS Gate 1 `stripcheck.ts` verification & byte-for-byte behavioral parity with `stripcheck.py`.
 */
import { describe, expect, it } from 'vitest';
import { decodePng } from '@sakugra/contracts';
import { runTracer } from '@sakugra/studio-app';
import {
  checkStripImage,
  checkStripMotion,
  extractStripFrames,
  findHarnessDev,
  gate1Stripcheck,
  loadPaletteHexSet,
  paletteFilePath,
  renderStripContactSheetPng,
  runStripcheck,
  runStripcheckPureTs,
  type ExportData,
} from '../src/index.ts';
import { resolvePythonPath } from '@sakugra/contracts/node-host';

function dataFromTracer(): ExportData {
  const b = runTracer();
  const m = b.manifest;
  return {
    manifest: structuredClone(m),
    telemetry: structuredClone(b.telemetry),
    diffuse: decodePng(b.files[m.files.diffuse.path]),
    normal: m.files.normal ? decodePng(b.files[m.files.normal.path]) : null,
    emission: m.files.emission ? decodePng(b.files[m.files.emission.path]) : null,
    fileHashes: { ...b.hashes },
  };
}

describe('pure-TS Gate 1 stripcheck (zero-Python sakugra-mcp readiness)', () => {
  it('passes the 16-row tracer bundle and matches stripcheck.py line-for-line when Python is present', async () => {
    const base = dataFromTracer();
    const palPath = paletteFilePath('hero');
    const tsLines = runStripcheckPureTs(base, palPath);
    expect('error' in tsLines).toBe(false);
    expect(gate1Stripcheck(base, tsLines, base.manifest.palette_sha256)).toMatchObject({
      status: 'pass',
      failures: [],
    });

    const h = findHarnessDev();
    if (h && resolvePythonPath(h)) {
      const pyLines = await runStripcheck(base, palPath);
      expect(tsLines).toEqual(pyLines);
    }
  });

  it('catches off-palette colors, soft alpha, wrong dimensions, empty frames, and frozen animations', () => {
    const pal = loadPaletteHexSet(paletteFilePath('hero'));
    const w = 8;
    const h = 8;
    const n = 2;
    const rgba = new Uint8Array(w * n * h * 4);
    // Populate frame 1 and frame 2 with black (#000000, on palette) at (2, 2) and (10, 3)
    const put = (x: number, y: number, r: number, g: number, b: number, a = 255): void => {
      const o = (y * (w * n) + x) * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = a;
    };
    put(2, 2, 0, 0, 0, 255);
    put(10, 3, 0, 0, 0, 255);
    expect(checkStripImage({ width: w * n, height: h, rgba }, w, h, n, pal)).toEqual([]);

    // Size mismatch
    expect(checkStripImage({ width: 15, height: h, rgba }, w, h, n, pal)[0]).toMatch(/size 15x8, should be 16x8/);

    // Soft alpha + off-palette + empty frame 2
    const bad = new Uint8Array(w * n * h * 4);
    bad[(2 * 16 + 2) * 4 + 3] = 128; // soft alpha in frame 1
    bad[(3 * 16 + 3) * 4] = 1;
    bad[(3 * 16 + 3) * 4 + 1] = 254;
    bad[(3 * 16 + 3) * 4 + 2] = 3;
    bad[(3 * 16 + 3) * 4 + 3] = 255; // #01fe03 off-palette
    const probs = checkStripImage({ width: 16, height: 8, rgba: bad }, w, h, n, pal);
    expect(probs.join(' | ')).toMatch(/1 pixels have soft alpha/);
    expect(probs.join(' | ')).toMatch(/1 pixels off the palette: #01fe03 x1/);
    expect(probs.join(' | ')).toMatch(/frame 2 is empty/);

    // Frozen motion check + contact sheet PNG
    const frozen = new Uint8Array(w * n * h * 4);
    frozen[(2 * 16 + 2) * 4 + 3] = 255;
    frozen[(2 * 16 + 10) * 4 + 3] = 255;
    const frames = extractStripFrames({ width: 16, height: 8, rgba: frozen }, w, h, n);
    expect(checkStripMotion(frames)[0]).toMatch(/all 2 frames are identical/);

    const sheetPng = renderStripContactSheetPng(frames, { minTilePx: 64 });
    const decoded = decodePng(sheetPng);
    expect(decoded.width).toBeGreaterThan(128);
    expect(decoded.height).toBeGreaterThan(64);
  });
});
