/**
 * P1-1: animation-grade cartridge bridge (field reuse, out buffers, texelScale, grid, fixed luma,
 * depth/crease/construction G-buffer channels), pinned byte-for-byte to the pre-P1-1 bridge.
 */
import { describe, expect, it, vi } from 'vitest';
import { STYLE_CARTRIDGES, sha256Hex, type Image } from '@sakugra/contracts';
import * as pkg from '../src/index.ts';
import { renderSheet } from '../src/index.ts';
import {
  PART_ACCENT,
  applyStyleCartridgeToGbuffer,
  buildCartridgeSurfaceField,
  explainCartridgeTexel,
  gbufferFromRenderedSheets,
  render20StyleProofMatrixPng,
  type CartridgeGbuffer,
  type CartridgeSurfaceField,
} from '../src/cartridgeBridge.ts';
import { capsuleWalk, walkJob } from './scenes.ts';

// Passthrough spy: records the pxScale every kernel call sees.
const seen = vi.hoisted(() => ({ pxScale: new Set<unknown>() }));
vi.mock('@sakugra/contracts', async (importOriginal) => {
  const m = await importOriginal<typeof import('@sakugra/contracts')>();
  return {
    ...m,
    evalStyleCartridgePixel: (c: Parameters<typeof m.evalStyleCartridgePixel>[0], s: Parameters<typeof m.evalStyleCartridgePixel>[1]) => {
      seen.pxScale.add((s as { pxScale?: number }).pxScale);
      return m.evalStyleCartridgePixel(c, s);
    },
    evalStyleCartridgePixelInto: (...a: Parameters<typeof m.evalStyleCartridgePixelInto>) => {
      seen.pxScale.add((a[1] as { pxScale?: number }).pxScale);
      return m.evalStyleCartridgePixelInto(...a);
    },
  };
});

const sheet = renderSheet(walkJob(capsuleWalk(4)));
const W = sheet.cells[1][0].w;
const H = sheet.cells[1][0].h;
const crop = (rgba: Uint8Array): Image => {
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) out.set(rgba.subarray((H + y) * sheet.width * 4, (H + y) * sheet.width * 4 + W * 4), y * W * 4);
  return { width: W, height: H, rgba: out };
};
const gbuf = gbufferFromRenderedSheets({ diffuse: crop(sheet.diffuseRgba), normal: crop(sheet.normalRgba), emission: crop(sheet.emissionRgba), partIds: sheet.cells[1][0].part });
const flat: CartridgeGbuffer = { width: W, height: H, diffuseRgba: gbuf.diffuseRgba };
// Golden hashes pin the A01-E25 slice; Group F (F26-F32) is covered by cartridge-20styles.
const ids = STYLE_CARTRIDGES.slice(0, 25).map((c) => c.id);
const allHash = (g: CartridgeGbuffer, ground: boolean, render = (id: string) => applyStyleCartridgeToGbuffer(id, g, { ground }).rgba): string => {
  const buf = new Uint8Array(ids.length * W * H * 4);
  ids.forEach((id, i) => buf.set(render(id), i * W * H * 4));
  return sha256Hex(buf);
};

/** Uniform-colour disc, optionally with a flat (+z) normal map. */
function disc(size: number, radius: number, normals: boolean): CartridgeGbuffer {
  const d = new Uint8Array(size * size * 4);
  const nm = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((x + 0.5 - size / 2) ** 2 + (y + 0.5 - size / 2) ** 2 >= radius * radius) continue;
      d.set([180, 140, 90, 255], (y * size + x) * 4);
      nm.set([128, 128, 255, 255], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, diffuseRgba: d, normalRgba: normals ? nm : undefined };
}
const rowCount = (f: CartridgeSurfaceField, arr: Float64Array, y: number, min: number): number => {
  let c = 0;
  for (let x = 0; x < f.w; x++) if (f.sdf[y * f.w + x] <= 0 && arr[y * f.w + x] > min) c++;
  return c;
};

describe('default options are byte-identical to the pre-P1-1 bridge', () => {
  // Hashes captured from HEAD 0fd0cc6's cartridgeBridge.ts before any P1-1 change.
  it('all 25 cartridges, with/without normals and ground, a custom light, and the proof poster', () => {
    expect(W).toBe(96);
    // Re-pinned after main commits 7b06e4e (F33 dark deco), d0768ac (E25 3D LiDAR), and bef603f (D16 Noir) in contracts;
    // cartridgeBridge.ts itself is byte-for-byte unchanged (dore_engraving lightDir pin 437ede1d... below is unchanged).
    expect(allHash(gbuf, false)).toBe('4f9a5448ea230373c5a254031855827cf318145bf9c9711aa3af71c529f2848b');
    expect(allHash(gbuf, true)).toBe('a9e755b10fff4471d6370d9a4354d673ca883dcb2197390871642a903354a064');
    expect(allHash(flat, false)).toBe('eedb6137749aa1e23e3b9da5b7be71a902e877414f3fb6ef522166b25dc61642');
    expect(allHash(flat, true)).toBe('b92fc33d76163a70ee36367b75518f64fe59602a97fc20bdeb3789076d840037');
    expect(sha256Hex(applyStyleCartridgeToGbuffer('dore_engraving', gbuf, { lightDir: [0.8, -0.2, 0.5] }).rgba)).toBe('437ede1ddf2e0ad3f0c0db8b1475926deedf4bb242260bf62e41532d3636cc13');
    // Poster re-pinned after the C14 label rename (CRT-TRINITRON -> CRT-PHOSPHOR); with the old label it still hashes e5e76346...
    // Re-pinned again for Group F: the poster now tiles all 32 cartridges (5x7); the 25-tile poster hashed 461af39f...
    // Re-pinned for F33 (33rd tile + footer count); tiles 1-32 are byte-identical, the 32-tile poster hashed 47c3d540...
    // Re-pinned after main commits 7b06e4e (F33 dark deco), d0768ac (E25 LiDAR), and bef603f (D16 Noir) in contracts:
    expect(sha256Hex(render20StyleProofMatrixPng(gbuf, { title: 'S4 PROOF MATRIX' }).png)).toBe('6e334bf5664b7ef904d5715ac01bb67baf269de90df512310857c6aabdca1f14');
  });

  it('explicit defaults (texelScale 1, grid true, luma auto) change nothing; the kernel sees pxScale 1', () => {
    seen.pxScale.clear();
    const opts = { texelScale: 1, grid: true, luma: 'auto' } as const;
    expect(allHash(gbuf, true, (id) => applyStyleCartridgeToGbuffer(id, gbuf, { ...opts, ground: true }).rgba)).toBe('a9e755b10fff4471d6370d9a4354d673ca883dcb2197390871642a903354a064');
    expect([...seen.pxScale]).toEqual([1]);
  });
});

describe('field + out reuse (live frames, many cartridges)', () => {
  it('one field and one out buffer shade all 25 cartridges identically', () => {
    const field = buildCartridgeSurfaceField(gbuf);
    const out = new Uint8Array(W * H * 4);
    const hash = allHash(gbuf, true, (id) => {
      const img = applyStyleCartridgeToGbuffer(id, gbuf, { ground: true, field, out });
      expect(img.rgba).toBe(out);
      return img.rgba;
    });
    expect(hash).toBe('a9e755b10fff4471d6370d9a4354d673ca883dcb2197390871642a903354a064');
    // A reused out buffer is fully overwritten, transparent background included.
    out.fill(77);
    expect(sha256Hex(applyStyleCartridgeToGbuffer('sobel_ascii', gbuf, { field, out }).rgba)).toBe(sha256Hex(applyStyleCartridgeToGbuffer('sobel_ascii', gbuf).rgba));
    const e = explainCartridgeTexel('sobel_ascii', gbuf, 40, 40, { field });
    expect(e.outputRgba).toEqual(explainCartridgeTexel('sobel_ascii', gbuf, 40, 40).outputRgba);
  });

  it('rebuilding into a previous field overwrites it in place with no stale texels', () => {
    const field = buildCartridgeSurfaceField(gbuf, { texelScale: 2, luma: { lo: 0, hi: 1 } });
    const shard: CartridgeGbuffer = { ...disc(W, 20, false), emissionRgba: undefined, construction: new Uint8Array(W * H).fill(9) };
    for (const g of [flat, shard, gbuf]) {
      const again = buildCartridgeSurfaceField(g, { field });
      expect(again).toBe(field);
      expect(again).toEqual(buildCartridgeSurfaceField(g));
    }
    // Different size: a fresh field.
    expect(buildCartridgeSurfaceField(disc(32, 8, false), { field })).not.toBe(field);
  });

  it('rejects mismatched out / field / gbuffer channel sizes', () => {
    expect(() => applyStyleCartridgeToGbuffer('sobel_ascii', gbuf, { out: new Uint8Array(4) })).toThrow(/out has 4 bytes/);
    expect(() => applyStyleCartridgeToGbuffer('sobel_ascii', disc(32, 8, false), { field: buildCartridgeSurfaceField(gbuf) })).toThrow(/field is 96x96/);
    expect(() => buildCartridgeSurfaceField({ ...flat, depth: new Float32Array(3) })).toThrow(/depth size mismatch/);
    expect(() => buildCartridgeSurfaceField({ ...flat, edge: new Uint8Array(3) })).toThrow(/edge size mismatch/);
    expect(() => buildCartridgeSurfaceField(flat, { texelScale: 0 })).toThrow(/texelScale/);
    expect(() => buildCartridgeSurfaceField(flat, { luma: { lo: 1, hi: 1 } })).toThrow(/lo < hi/);
  });

  it('a 128x128 live frame (rebuild field + shade into out) fits a 60 fps budget', () => {
    const g = disc(128, 44, false);
    const out = new Uint8Array(128 * 128 * 4);
    let field = buildCartridgeSurfaceField(g);
    let best = Infinity;
    for (let i = 0; i < 30 && best > 16.7; i++) {
      const t0 = performance.now();
      field = buildCartridgeSurfaceField(g, { field });
      applyStyleCartridgeToGbuffer('sobel_ascii', g, { field, out });
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(16.7);
  });
});

describe('texelScale: resolution-independent radii and pxScale', () => {
  const lo = buildCartridgeSurfaceField(disc(48, 16, true));
  const hiRaw = buildCartridgeSurfaceField(disc(96, 32, true));
  const hi = buildCartridgeSurfaceField(disc(96, 32, true), { texelScale: 2 });

  it('rim band and Sobel contour scale with texelScale; the normalised sdf is already resolution-free', () => {
    expect(rowCount(lo, lo.rim, 24, 0.01)).toBe(2 * 2); // 2 texels each side
    expect(rowCount(hiRaw, hiRaw.rim, 48, 0.01)).toBe(2 * 2);
    expect(rowCount(hi, hi.rim, 48, 0.01)).toBeGreaterThanOrEqual(2 * 2 * 2);
    expect(rowCount(hi, hi.mag, 48, 0.05)).toBe(2 * rowCount(lo, lo.mag, 24, 0.05));
    expect(hi.sdf[48 * 96 + 48]).toBeCloseTo(lo.sdf[24 * 48 + 24], 1);
  });

  it('the background grid follows design texels', () => {
    const at = (f: CartridgeSurfaceField, x: number, y: number): number => f.construction[y * f.w + x];
    expect([at(lo, 0, 5), at(lo, 1, 5), at(lo, 16, 5)]).toEqual([0.6, 0, 0.6]);
    expect([at(hi, 0, 5), at(hi, 1, 5), at(hi, 2, 5), at(hi, 32, 5), at(hi, 33, 5), at(hi, 16, 5)]).toEqual([0.6, 0.6, 0, 0.6, 0.6, 0]);
  });

  it('the kernel receives pxScale = texelScale, also through a reused field and explain', () => {
    seen.pxScale.clear();
    applyStyleCartridgeToGbuffer('cad_cutaway', disc(96, 32, true), { texelScale: 2 });
    applyStyleCartridgeToGbuffer('cad_cutaway', disc(96, 32, true), { field: hi, ground: true });
    explainCartridgeTexel('cad_cutaway', disc(96, 32, true), 48, 48, { field: hi });
    expect([...seen.pxScale]).toEqual([2]);
  });
});

describe('grid, fixed luma, construction', () => {
  it('grid: false clears the background construction grid; gbuf.construction adds a mask inside and out', () => {
    const off = buildCartridgeSurfaceField(gbuf, { grid: false });
    expect(off.construction.every((v) => v === 0)).toBe(true);
    expect(buildCartridgeSurfaceField(gbuf).construction[0]).toBe(0.6);
    const mask = new Uint8Array(W * H).fill(51);
    const m = buildCartridgeSurfaceField({ ...gbuf, construction: mask }, { grid: false });
    expect(m.construction.every((v) => v === 0.2)).toBe(true);
    expect(buildCartridgeSurfaceField({ ...gbuf, construction: mask }).construction[0]).toBe(0.6);
    expect(sha256Hex(applyStyleCartridgeToGbuffer('cad_cutaway', gbuf, { ground: true, grid: false }).rgba))
      .not.toBe(sha256Hex(applyStyleCartridgeToGbuffer('cad_cutaway', gbuf, { ground: true }).rgba));
  });

  it('fixed luma stops tone pumping when a bright shard enters the frame', () => {
    // Frame B = frame A + a white, light-facing 3x3 shard in the empty top-left corner.
    const d = gbuf.diffuseRgba.slice();
    const nm = gbuf.normalRgba!.slice();
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 3; x++) {
        d.set([255, 255, 255, 255], (y * W + x) * 4);
        nm.set([71, 203, 211, 255], (y * W + x) * 4);
      }
    }
    const a = gbuf;
    const b: CartridgeGbuffer = { ...gbuf, diffuseRgba: d, normalRgba: nm };
    const subject = (f: CartridgeSurfaceField): number[] => [...f.luma].filter((_, k) => gbuf.diffuseRgba[k * 4 + 3] > 0);
    expect(subject(buildCartridgeSurfaceField(a))).not.toEqual(subject(buildCartridgeSurfaceField(b)));
    const fixed = { luma: { lo: 0.1, hi: 0.9 } } as const;
    const fa = subject(buildCartridgeSurfaceField(a, fixed));
    expect(fa).toEqual(subject(buildCartridgeSurfaceField(b, fixed)));
    expect(Math.min(...fa)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...fa)).toBeLessThanOrEqual(1);
  });
});

describe('interior depth / crease edges', () => {
  // 32x32 frame, uniform 24x24 square, no normal map; left half nearer (depth 1) than right (depth 2).
  const S = 32;
  const d = new Uint8Array(S * S * 4);
  for (let y = 4; y < 28; y++) for (let x = 4; x < 28; x++) d.set([150, 150, 150, 255], (y * S + x) * 4);
  const base: CartridgeGbuffer = { width: S, height: S, diffuseRgba: d };
  const depth = new Float32Array(S * S).map((_, k) => (k % S < 16 ? 1 : 2));
  const crease = new Uint8Array(S * S).map((_, k) => (k % S === 20 ? 255 : 0));
  const at = (f: CartridgeSurfaceField, a: Float64Array, x: number, y = 16): number => a[y * S + x];

  it('a depth step becomes a rim + edge line on its near side and bevels the pillow normals toward it', () => {
    const plain = buildCartridgeSurfaceField(base);
    const f = buildCartridgeSurfaceField({ ...base, depth });
    for (const v of [at(plain, plain.rim, 15), at(plain, plain.mag, 15), at(plain, plain.nx, 13)]) expect(Math.abs(v)).toBeLessThan(1e-9);
    expect([at(f, f.rim, 15), at(f, f.mag, 15)]).toEqual([1, 1]);
    expect(at(f, f.rim, 16)).toBeLessThan(0.5); // far side of the step only gets the soft bevel fresnel
    expect(at(f, f.nx, 13)).toBeGreaterThan(0.1);
    expect(Math.hypot(at(f, f.nx, 13), at(f, f.ny, 13), at(f, f.nz, 13))).toBeCloseTo(1, 9);
    expect(sha256Hex(applyStyleCartridgeToGbuffer('sobel_ascii', { ...base, depth }).rgba)).not.toBe(sha256Hex(applyStyleCartridgeToGbuffer('sobel_ascii', base).rgba));
  });

  it('crease marks (Uint8 or Float, `edge` alias) feed rim and edge magnitude', () => {
    const f = buildCartridgeSurfaceField({ ...base, crease });
    expect([at(f, f.rim, 20), at(f, f.mag, 20)]).toEqual([1, 1]);
    expect(buildCartridgeSurfaceField({ ...base, edge: crease })).toEqual(f);
    const half = buildCartridgeSurfaceField({ ...base, crease: Float32Array.from(crease, (v) => v / 510) });
    expect(at(half, half.rim, 20)).toBeCloseTo(0.5, 6);
    // Background texels never pick up interior edges.
    expect(at(f, f.rim, 20, 1)).toBe(0);
  });
});

describe('exports', () => {
  it('PART_ACCENT and the new API are on the package index', () => {
    expect(PART_ACCENT).toBe(4);
    expect(pkg.PART_ACCENT).toBe(4);
    expect(pkg.buildCartridgeSurfaceField).toBe(buildCartridgeSurfaceField);
    expect(typeof pkg.auditSpriteSheetSeamAndClip).toBe('function');
  });
});
