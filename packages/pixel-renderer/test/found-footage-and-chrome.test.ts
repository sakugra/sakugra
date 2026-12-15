import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import {
  applyFoundFootageSensorRgba,
  renderFrostedChromeTitleRgba,
} from '../src/optics/index.ts';

const ROOT = join(import.meta.dirname, '../../..');
const OPTICS_DIR = join(ROOT, 'packages/pixel-renderer/src/optics');

function makeSyntheticPlate(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const checker = (((x >> 3) + (y >> 3)) & 1) === 0;
      const stripe = x % 17 < 4 ? 70 : 0;
      rgba[o] = Math.min(255, (checker ? 195 : 55) + stripe);
      rgba[o + 1] = Math.min(255, Math.round((x / Math.max(1, width - 1)) * 180) + 40);
      rgba[o + 2] = Math.min(255, Math.round((y / Math.max(1, height - 1)) * 180) + 35);
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function assertValidRgba(rgba: Uint8Array, width: number, height: number): void {
  expect(rgba.length).toBe(width * height * 4);
  let invalid = 0;
  for (let i = 0; i < rgba.length; i++) {
    const v = rgba[i];
    if (!Number.isFinite(v) || v < 0 || v > 255) invalid++;
  }
  expect(invalid).toBe(0);
}

function lumaStats(rgba: Uint8Array): { min: number; max: number; mean: number; spread: number } {
  let min = 255;
  let max = 0;
  let sum = 0;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const y = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    if (y < min) min = y;
    if (y > max) max = y;
    sum += y;
  }
  return { min, max, mean: sum / Math.max(1, n), spread: max - min };
}

function countByteDiffs(a: Uint8Array, b: Uint8Array): number {
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff;
}

describe('W6-B foundFootageSensor (E22 + A03)', () => {
  it('is strictly deterministic, non-mutating, and advances with frameIndex/seed', () => {
    const w = 96;
    const h = 72;
    const src = makeSyntheticPlate(w, h);
    const srcHash = sha256Hex(src);

    const a = applyFoundFootageSensorRgba(src, w, h, { seed: 0x13579bdf, frameIndex: 4 });
    const b = applyFoundFootageSensorRgba(src, w, h, { seed: 0x13579bdf, frameIndex: 4 });
    const c = applyFoundFootageSensorRgba(src, w, h, { seed: 0x13579bdf, frameIndex: 5 });

    expect(sha256Hex(src)).toBe(srcHash);
    expect(sha256Hex(a)).toBe(sha256Hex(b));
    expect(sha256Hex(a)).not.toBe(sha256Hex(c));
    assertValidRgba(a, w, h);
  });

  it('stays bounds-safe and produces finite RGBA on odd/prime 127x89 and 540x960 with +-400 px VHS tear shifts', () => {
    for (const [w, h] of [
      [127, 89],
      [540, 960],
    ] as const) {
      const src = makeSyntheticPlate(w, h);
      const rowShifts = new Int32Array(h);
      for (let y = 0; y < h; y++) {
        rowShifts[y] = y % 3 === 0 ? 400 : y % 3 === 1 ? -400 : 0;
      }
      const out = applyFoundFootageSensorRgba(src, w, h, {
        vhsTearStrength: 0.9,
        vhsMaxShiftPx: 400,
        rowShiftsPx: rowShifts,
        jpegQuality: 0.38,
        phosphorStrength: 0.5,
        grainAmount: 0.08,
        seed: 4242,
      });
      assertValidRgba(out, w, h);
      expect(countByteDiffs(src, out)).toBeGreaterThan(w * h);
    }
  });

  it('produces measurable JPEG 8x8 block quantization, monochrome grain, and inverse-square flashlight falloff', () => {
    const w = 128;
    const h = 96;
    const src = makeSyntheticPlate(w, h);

    const lowJpeg = applyFoundFootageSensorRgba(src, w, h, {
      jpegQuality: 0.2,
      phosphorStrength: 0,
      flashlightStrength: 0,
      grainAmount: 0,
      vhsTearStrength: 0,
    });
    const highJpeg = applyFoundFootageSensorRgba(src, w, h, {
      jpegQuality: 0.98,
      phosphorStrength: 0,
      flashlightStrength: 0,
      grainAmount: 0,
      vhsTearStrength: 0,
    });
    expect(countByteDiffs(lowJpeg, highJpeg)).toBeGreaterThan(w * h * 2);

    const noGrain = applyFoundFootageSensorRgba(src, w, h, {
      jpegQuality: 0.6,
      phosphorStrength: 0.3,
      flashlightStrength: 0.7,
      grainAmount: 0,
      vhsTearStrength: 0,
    });
    const withGrain = applyFoundFootageSensorRgba(src, w, h, {
      jpegQuality: 0.6,
      phosphorStrength: 0.3,
      flashlightStrength: 0.7,
      grainAmount: 0.14,
      vhsTearStrength: 0,
    });
    expect(countByteDiffs(noGrain, withGrain)).toBeGreaterThan(w * h * 2);

    // Check inverse-square flashlight falloff: center pixel region brighter than corner region on uniform plate.
    const flat = new Uint8Array(w * h * 4).fill(200);
    const beamed = applyFoundFootageSensorRgba(flat, w, h, {
      jpegQuality: 0.95,
      phosphorStrength: 0,
      flashlightCenter: [0.5, 0.5],
      flashlightRadius: 0.45,
      flashlightStrength: 0.9,
      grainAmount: 0,
      vhsTearStrength: 0,
    });
    const centerOff = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4;
    const cornerOff = (2 * w + 2) * 4;
    const centerLuma = 0.299 * beamed[centerOff] + 0.587 * beamed[centerOff + 1] + 0.114 * beamed[centerOff + 2];
    const cornerLuma = 0.299 * beamed[cornerOff] + 0.587 * beamed[cornerOff + 1] + 0.114 * beamed[cornerOff + 2];
    expect(centerLuma).toBeGreaterThan(cornerLuma + 80);
  });
});

describe('W6-B frostedChromeTitle (2005 Proto-Frutiger)', () => {
  it('renders deterministically with crisp luminance spread and valid negativeSpacePct', () => {
    const a = renderFrostedChromeTitleRgba({
      width: 320,
      height: 180,
      title: 'SIERRA 2005!',
      subtitle: 'FRESH MIST',
      seed: 0x20050808,
    });
    const b = renderFrostedChromeTitleRgba({
      width: 320,
      height: 180,
      title: 'SIERRA 2005!',
      subtitle: 'FRESH MIST',
      seed: 0x20050808,
    });

    assertValidRgba(a.rgba, 320, 180);
    expect(sha256Hex(a.rgba)).toBe(sha256Hex(b.rgba));
    expect(a.negativeSpacePct).toBeGreaterThanOrEqual(22);
    expect(a.negativeSpacePct).toBeLessThan(90);

    const stats = lumaStats(a.rgba);
    expect(stats.spread).toBeGreaterThan(170);
    expect(stats.max).toBeGreaterThan(225);
    expect(stats.min).toBeLessThan(70);
  });

  it('renders distinct chrome pixels for custom titles including $ and !', () => {
    const t1 = renderFrostedChromeTitleRgba({
      width: 320,
      height: 180,
      title: '$9.99 HAWAII!',
      subtitle: 'CRYSTAL EDITION',
    });
    const t2 = renderFrostedChromeTitleRgba({
      width: 320,
      height: 180,
      title: 'ZERO AI 100%',
      subtitle: 'PURE CODE',
    });
    const tOnlyPunct = renderFrostedChromeTitleRgba({
      width: 320,
      height: 180,
      title: '$!',
    });
    const tBlank = renderFrostedChromeTitleRgba({
      width: 320,
      height: 180,
      title: '  ',
    });

    expect(sha256Hex(t1.rgba)).not.toBe(sha256Hex(t2.rgba));
    expect(sha256Hex(tOnlyPunct.rgba)).not.toBe(sha256Hex(tBlank.rgba));
    assertValidRgba(t1.rgba, 320, 180);
  });

  it('enforces Zero-AI pure-TS optics boundaries (zero node:*, <= 20 KB, LF-only, detMath pure)', () => {
    for (const file of ['foundFootageSensor.ts', 'frostedChromeTitle.ts']) {
      const full = join(OPTICS_DIR, file);
      const src = readFileSync(full, 'utf8');
      expect(statSync(full).size, file).toBeLessThanOrEqual(20_480);
      expect(src.includes('\r'), file).toBe(false);
      expect(src, file).not.toMatch(/from\s+['"]node:/);
      expect(src, file).not.toMatch(/\bMath\.(sin|cos|tan|atan|atan2|acos|asin|exp|log|pow|hypot)\b/);
    }
  });
});
