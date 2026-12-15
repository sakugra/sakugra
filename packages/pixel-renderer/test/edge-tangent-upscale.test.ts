/** Halo-free 2x ink upscaler: every output channel stays inside its 2x2 source range; flat paper and part boundaries stay exact. */
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { applyDetailToCartridgePlate, applyStyleCartridgeToGbuffer, type CartridgeGbuffer } from '../src/cartridgeBridge.ts';
import { upscaleInkEdgeTangent2x } from '../src/edgeTangentUpscale2x.ts';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 24);
}

/** Paper with an ink disc and a diagonal stroke plus a little speckle. */
function inkPlate(w: number, h: number): Uint8Array {
  const rnd = lcg(7), px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ink = (x - w / 2) ** 2 + (y - h / 2) ** 2 < (w / 4) ** 2 || Math.abs(x - y * 0.6 - 3) < 1.2;
    const v = ink ? 24 + (rnd() & 15) : 236;
    px.set([v, v - 4, v - 10, (x + y) % 23 === 0 ? 0 : 255], (y * w + x) * 4);
  }
  return px;
}

function assertClamped(src: Uint8Array, w: number, h: number, out: Uint8Array): void {
  const W = w * 2;
  let bad = 0;
  for (let Y = 0; Y < h * 2; Y++) for (let X = 0; X < W; X++) {
    const by = Y & 1 ? Y >> 1 : (Y >> 1) - 1, bx = X & 1 ? X >> 1 : (X >> 1) - 1;
    for (let c = 0; c < 4; c++) {
      let lo = 255, hi = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const v = src[(Math.min(h - 1, Math.max(0, by + j)) * w + Math.min(w - 1, Math.max(0, bx + i))) * 4 + c];
        lo = Math.min(lo, v); hi = Math.max(hi, v);
      }
      const v = out[(Y * W + X) * 4 + c];
      if (v < lo || v > hi) bad++;
    }
  }
  expect(bad).toBe(0);
}

describe('upscaleInkEdgeTangent2x', () => {
  it('doubles the plate, never leaves the 2x2 range and is deterministic', () => {
    const w = 37, h = 29, src = inkPlate(w, h);
    const out = upscaleInkEdgeTangent2x(src, w, h);
    expect(out.length).toBe(w * h * 16);
    assertClamped(src, w, h, out);
    expect(sha256Hex(upscaleInkEdgeTangent2x(src, w, h))).toBe(sha256Hex(out));
  });

  it('honours the clamp with normal and part-id guides too', () => {
    const w = 24, h = 20, src = inkPlate(w, h), n = w * h;
    const normalRgba = new Uint8Array(n * 4), partIds = new Uint16Array(n), baseToneRgba = new Uint8Array(src);
    for (let k = 0; k < n; k++) { normalRgba.set(k % w < 12 ? [255, 128, 128, 255] : [128, 128, 255, 255], k * 4); partIds[k] = k % w < 9 ? 1 : 2; }
    assertClamped(src, w, h, upscaleInkEdgeTangent2x(src, w, h, { baseToneRgba, normalRgba, partIds }));
  });

  it('copies flat rag paper exactly', () => {
    const w = 16, h = 12, src = new Uint8Array(w * h * 4);
    for (let k = 0; k < w * h; k++) src.set([241, 236, 222, 255], k * 4);
    const out = upscaleInkEdgeTangent2x(src, w, h);
    for (let k = 0; k < w * h * 4; k++) expect([...out.subarray(k * 4, k * 4 + 4)]).toEqual([241, 236, 222, 255]);
  });

  it('never blends across a part boundary', () => {
    const w = 10, h = 8, src = new Uint8Array(w * h * 4), partIds = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      src.set(x < 5 ? [20, 20, 20, 255] : [230, 40, 40, 255], (y * w + x) * 4);
      partIds[y * w + x] = x < 5 ? 1 : 2;
    }
    const out = upscaleInkEdgeTangent2x(src, w, h, { partIds });
    for (let Y = 0; Y < h * 2; Y++) for (let X = 0; X < w * 2; X++) {
      expect([...out.subarray((Y * w * 2 + X) * 4, (Y * w * 2 + X) * 4 + 4)]).toEqual(X < 10 ? [20, 20, 20, 255] : [230, 40, 40, 255]);
    }
  });

  it('rejects mismatched buffers', () => {
    expect(() => upscaleInkEdgeTangent2x(new Uint8Array(15), 2, 2)).toThrow(/need 16/);
    expect(() => upscaleInkEdgeTangent2x(new Uint8Array(16), 2, 2, { partIds: new Uint8Array(3) })).toThrow(/partIds/);
  });
});

describe('Detail integration on the cartridge bridge', () => {
  const S = 32, d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if ((x - 16) ** 2 + (y - 16) ** 2 < 12 ** 2) d.set([170, 120 + (x & 15), 80, 255], (y * S + x) * 4);
  const g: CartridgeGbuffer = { width: S, height: S, diffuseRgba: d };
  const base = applyStyleCartridgeToGbuffer('dore_engraving', g, { ground: true });

  it('leaves the plate byte-identical below the auto-2x threshold or when vetoed', () => {
    for (const opts of [{ detail: 55 }, { detail: 69 }, { detail: 100, upscale2x: false }]) {
      const img = applyStyleCartridgeToGbuffer('dore_engraving', g, { ground: true, ...opts });
      expect(img.width).toBe(S);
      expect(sha256Hex(img.rgba)).toBe(sha256Hex(base.rgba));
    }
    expect(applyDetailToCartridgePlate(base, g)).toBe(base);
  });

  it('folds through the 2x ink upscaler at Detail >= 70 or upscale2x', () => {
    const a = applyStyleCartridgeToGbuffer('dore_engraving', g, { ground: true, detail: 70 });
    const b = applyStyleCartridgeToGbuffer('dore_engraving', g, { ground: true, upscale2x: true });
    expect([a.width, a.height]).toEqual([S * 2, S * 2]);
    expect(sha256Hex(a.rgba)).toBe(sha256Hex(b.rgba));
    expect(sha256Hex(a.rgba)).toBe(sha256Hex(applyDetailToCartridgePlate(base, g, { detail: 90 }).rgba));
    assertClamped(base.rgba, S, S, a.rgba);
  });
});
