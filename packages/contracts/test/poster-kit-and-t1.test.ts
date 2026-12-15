/**
 * T1 multi-material colour (`styleCartridgeColor.ts`) + T4 poster kit (`posterKit*.ts`).
 */
import { describe, expect, it } from 'vitest';
import {
  LIQUID_CHROME_DEFAULT_BALLS,
  STARTER_STYLE_IDS,
  STYLE_CARTRIDGES,
  STYLE_CARTRIDGE_BY_ID,
  drawBeadRingRgba,
  drawGroteskTextRgba,
  drawHangulLockupRgba,
  evalBeadRingSdf,
  evalGroteskGlyphSdf,
  evalGroteskTextSdf,
  evalIsoBrickSdf,
  evalPenroseTriangleBarSdf,
  evalSakugraEmblemField,
  evalStyleCartridgePixel,
  isoBrickFaces,
  measureGroteskText,
  penroseBarPolygon,
  projectIsoPoint,
  sha256Hex,
  shadeLiquidChromeMetaballsRgba,
  sminPoly,
  strokeSdfLayer,
  type CartridgeSurfaceSample,
  type StyleCartridgeSpec,
} from '../src/index.ts';

/** Same `samples(40, 40)` x 25 golden as `slice-a-contracts.test.ts` (v13.2/v14 D16+E25 kernels). */
const GOLDEN_25 = 'f7f800664410dfd8c4501b121fda18c4b1ed7fb78232b01758f44ecb6157644f';
function ss(w: number, h: number): CartridgeSurfaceSample[] {
  const out: CartridgeSurfaceSample[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const f = evalSakugraEmblemField((x - (w - 1) / 2) / (w * 0.42), ((h - 1) / 2 - y) / (h * 0.42), 0.1);
    const r = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663)) >>> 0;
    out.push({
      x, y, width: w, height: h, sdf: f.sdf, nx: f.nx, ny: f.ny, nz: f.nz, luma: (r % 1001) / 1000,
      edgeGx: f.nx, edgeGy: -f.ny, edgeMag: ((r >>> 10) % 101) / 100, partId: (r >>> 4) % 9 === 0 ? 4 : f.partId,
      constructionMask: ((x + y) % 9) / 8, sparkMask: ((x * y) % 11) / 10, rimMask: ((r >>> 16) % 101) / 100,
    });
  }
  return out;
}
const run = (spec: StyleCartridgeSpec, list: readonly CartridgeSurfaceSample[], extra: Partial<CartridgeSurfaceSample> = {}) =>
  list.map((s) => evalStyleCartridgePixel(spec, { ...s, ...extra }));
const hashAll = (specs: readonly StyleCartridgeSpec[], list: readonly CartridgeSurfaceSample[], extra: Partial<CartridgeSurfaceSample> = {}) =>
  sha256Hex(Uint8Array.from(specs.flatMap((sp) => run(sp, list, extra).flat())));
const lumOf = (p: readonly number[]) => p[0] * 0.2126 + p[1] * 0.7152 + p[2] * 0.0722;
const starter = STYLE_CARTRIDGE_BY_ID[STARTER_STYLE_IDS[0]];
const ink = (rgba: Uint8Array) => rgba.filter((_, i) => i % 4 === 3 && rgba[i] > 0).length;

describe('T1 default path', () => {
  it('all 25 A01-E25 cartridges are bit-identical with default and explicit-off options', () => {
    const list = ss(40, 40);
    expect(STYLE_CARTRIDGES).toHaveLength(33);
    const legacy = STYLE_CARTRIDGES.slice(0, 25);
    expect(hashAll(legacy, list)).toBe(GOLDEN_25);
    const off = legacy.map((c) => ({ ...c, materialColorMode: 'single_ramp' as const, paperGrain: 0 }));
    expect(hashAll(off, list, { shadow: 1 })).toBe(GOLDEN_25);
  });
});

describe('T1 material colour', () => {
  const list = ss(24, 24);
  it('part_ramps recolours only the mapped part', () => {
    const ramp = ['200000', 'ff4040'];
    const key = (c: StyleCartridgeSpec) => JSON.stringify(run(c, list, { partId: 2 }));
    const base = STYLE_CARTRIDGES.find((c) => key({ ...c, paletteRamp: ramp }) !== key(c));
    if (!base) throw new Error('no ramp-sensitive cartridge');
    const spec = { ...base, materialColorMode: 'part_ramps' as const, partRamps: { 2: ramp } };
    expect(run(spec, list, { partId: 2 })).toEqual(run({ ...base, paletteRamp: ramp }, list, { partId: 2 }));
    expect(run(spec, list, { partId: 1 })).toEqual(run(base, list, { partId: 1 }));
    expect(run(spec, list, { partId: 2 })).not.toEqual(run(base, list, { partId: 2 }));
  });

  it('preserve_hue_shaded keeps the albedo hue inside, kernel outside', () => {
    const spec = { ...starter, materialColorMode: 'preserve_hue_shaded' as const };
    const alb = { albedoR: 220, albedoG: 40, albedoB: 40 };
    for (const s of list) {
      const px = evalStyleCartridgePixel(spec, { ...s, ...alb });
      if (s.sdf > 0) expect(px).toEqual(evalStyleCartridgePixel(starter, s));
      else if (s.partId !== 4) expect(px[0] >= px[1] && px[0] >= px[2]).toBe(true);
    }
    expect(run(spec, list)).toEqual(run(starter, list)); // no albedo -> plain kernel
  });

  it('shadow darkens monotonically toward the umbra', () => {
    const mean = (sh: number) => run(starter, list, { shadow: sh }).reduce((a, p) => a + lumOf(p), 0) / list.length;
    expect(mean(0)).toBeLessThan(mean(0.5));
    expect(mean(0.5)).toBeLessThan(mean(1));
  });

  it('paperGrain adds bounded deterministic tooth', () => {
    const spec = { ...starter, paperGrain: 0.6 };
    const a = run(spec, list);
    expect(run(spec, list)).toEqual(a);
    const base = run(starter, list);
    const diffs = a.map((p, i) => Math.abs(p[0] - base[i][0]));
    expect(Math.max(...diffs)).toBeGreaterThan(0);
    expect(Math.max(...diffs)).toBeLessThanOrEqual(37);
  });
});

describe('T4 grotesk', () => {
  const opts = { capHeightPx: 32 } as const;
  it('90° lockup is the exact rotation of 0°', () => {
    const h = measureGroteskText('SAKUGRA', opts);
    const v = measureGroteskText('SAKUGRA', { ...opts, orientation: 'vertical_ccw' });
    expect([v.widthPx, v.heightPx]).toEqual([h.heightPx, h.widthPx]);
    for (let u = 0; u < h.advancePx; u += 7.3) for (let w = -4; w < 36; w += 5.1) {
      const d0 = evalGroteskTextSdf(u, w, 0, 0, 'SAKUGRA', opts);
      expect(evalGroteskTextSdf(w, h.advancePx - u, 0, 0, 'SAKUGRA', { ...opts, orientation: 'vertical_ccw' })).toBeCloseTo(d0, 6);
    }
  });

  it('spiked only adds ink; inline/cutout remove it', () => {
    for (let u = -0.3; u < 1.3; u += 0.05) for (let v = -0.3; v < 1.3; v += 0.05) {
      expect(evalGroteskGlyphSdf('A', u, v, 0.2, 'spiked')).toBeLessThanOrEqual(evalGroteskGlyphSdf('A', u, v));
    }
    const count = (variant: 'solid' | 'spiked' | 'inline' | 'cutout') => {
      const rgba = new Uint8Array(320 * 80 * 4);
      drawGroteskTextRgba(rgba, 320, 80, 16, 20, 'ZERO AI', [255, 255, 255], { ...opts, variant });
      return ink(rgba);
    };
    const solid = count('solid');
    expect(count('spiked')).toBeGreaterThan(solid);
    expect(count('inline')).toBeLessThan(solid);
    expect(count('cutout')).toBeLessThan(solid);
  });

  it('keeps default mixedCase=false byte-identical to uppercase for A-Z, enables display punctuation + $, and gates a-z behind mixedCase=true', () => {
    const render = (text: string, mixedCase?: boolean) => {
      const rgba = new Uint8Array(360 * 64 * 4);
      drawGroteskTextRgba(rgba, 360, 64, 12, 12, text, [255, 255, 255], { capHeightPx: 28, mixedCase });
      return { rgba, hash: sha256Hex(rgba) };
    };
    // Default mixedCase=false preserves uppercase mapping for a-z while rendering display punctuation + $.
    expect(render('Hello World').hash).toBe(render('HELLO WORLD').hash);
    expect(render('Hello', false).hash).toBe(render('HELLO').hash);
    expect(render('A?!').hash).not.toBe(render('A  ').hash);
    expect(render('$100').hash).not.toBe(render(' 100').hash);
    for (const ch of ",'\"!?()&%@;$") {
      expect(ink(render(ch).rgba), `default punctuation ${ch}`).toBeGreaterThan(4);
    }

    // Opt-in mixedCase=true activates lowercase a-z SDFs while preserving punctuation + $.
    expect(render('Hello', true).hash).not.toBe(render('HELLO', true).hash);
    for (const ch of "abcdefghijklmnopqrstuvwxyz,'\"!?()&%@;$") {
      const { rgba } = render(ch, true);
      expect(ink(rgba), `glyph ${ch}`).toBeGreaterThan(4);
      expect(Number.isFinite(evalGroteskGlyphSdf(ch, 0.25, 0.6, 0.2, 'solid', true))).toBe(true);
    }
  });
});

describe('T4 hangul', () => {
  it('서울 조형 lockup measures, inks and switches ㅇ to beads', () => {
    const draw = (ieung: 'ring' | 'beads') => {
      const rgba = new Uint8Array(400 * 80 * 4);
      const box = drawHangulLockupRgba(rgba, 400, 80, 8, 8, '서울 조형', [240, 240, 255], { sizePx: 64, ieung });
      return { box, rgba };
    };
    const ring = draw('ring');
    expect(ring.box.widthPx).toBeCloseTo(64 * (4 + 0.42 + 4 * 0.08), 6);
    expect(ink(ring.rgba)).toBeGreaterThan(1000);
    expect(sha256Hex(draw('ring').rgba)).toBe(sha256Hex(ring.rgba));
    expect(sha256Hex(draw('beads').rgba)).not.toBe(sha256Hex(ring.rgba));
  });

  it('bead ring SDF is exact at bead centres', () => {
    expect(evalBeadRingSdf(50, 30, 50, 50, 20, 8, 4)).toBeCloseTo(-4, 6); // top bead (rot -90°)
    expect(evalBeadRingSdf(50, 50, 50, 50, 20, 8, 4)).toBeCloseTo(16, 6);
    expect(drawBeadRingRgba(new Uint8Array(100 * 100 * 4), 100, 100, 50, 50, 20, 8, 4, [255, 0, 0])).toBeGreaterThan(0);
  });
});

describe('T4 surreal', () => {
  it('strokeSdfLayer is a constant 2..3px weight', () => {
    expect(strokeSdfLayer(0)).toBe(1);
    expect(strokeSdfLayer(3)).toBe(0);
    expect(strokeSdfLayer(1.4, 10)).toBeCloseTo(strokeSdfLayer(1.4, 3), 12);
    expect(strokeSdfLayer(1.4, 1)).toBeCloseTo(strokeSdfLayer(1.4, 2), 12);
  });

  it('iso projection, brick hull and Penrose bars', () => {
    expect(projectIsoPoint(1, 0, 0, 100, 100, 10)).toEqual([110, 105]);
    expect(projectIsoPoint(0, 0, 1, 100, 100, 10)).toEqual([100, 90]);
    const b = { x: 0, y: 0, z: 0 };
    expect(isoBrickFaces(b, 100, 100, 20).hull).toHaveLength(12);
    expect(evalIsoBrickSdf(100, 100, b, 100, 100, 20)).toBeLessThan(0);
    expect(evalIsoBrickSdf(10, 10, b, 100, 100, 20)).toBeGreaterThan(0);
    const area = (p: number[]) => Math.abs(p.reduce((a, _, i) => (i % 2 ? a : a + p[i] * p[(i + 3) % p.length] - p[(i + 2) % p.length] * p[i + 1]), 0)) / 2;
    const bars = [0, 1, 2].map((k) => penroseBarPolygon(100, 100, 120, k));
    for (const p of bars) expect(area(p)).toBeCloseTo(area(bars[0]), 6);
    for (let x = 30; x < 170; x += 3) for (let y = 30; y < 170; y += 3) {
      expect([0, 1, 2].filter((k) => evalPenroseTriangleBarSdf(x, y, 100, 100, 120, k) < -0.5).length).toBeLessThanOrEqual(1);
    }
    expect(sminPoly(1, 1.2, 0.4)).toBeLessThanOrEqual(1);
    expect(sminPoly(1, 1.2, 0.4)).toBeGreaterThanOrEqual(1 - 0.1);
  });

  it('liquid chrome metaballs are deterministic, culled and < 400ms', () => {
    const shade = () => {
      const rgba = new Uint8Array(256 * 256 * 4);
      const t0 = performance.now();
      const stats = shadeLiquidChromeMetaballsRgba(rgba, 256, 256, { balls: LIQUID_CHROME_DEFAULT_BALLS });
      return { ms: performance.now() - t0, stats, hash: sha256Hex(rgba) };
    };
    const a = shade();
    const b = shade();
    expect(b.hash).toBe(a.hash);
    expect(b.stats).toEqual(a.stats);
    expect(a.stats.chromePixels).toBeGreaterThan(0);
    expect(a.stats.marchedRays).toBeLessThan(256 * 256);
    expect(Math.min(a.ms, b.ms)).toBeLessThan(400);
  });
});
