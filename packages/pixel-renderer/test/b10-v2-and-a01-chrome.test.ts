/**
 * W1-D: B10 v2 high-clarity 2-drum FM risograph (CPU + GLSL), lossless 16-colour B10 GIF, A01 analytic 3D chrome,
 * and opt-in screen-override wiring through the MIT cartridge bridge.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STYLE_CARTRIDGE_BY_ID } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  B10_PALETTE_16_RGB,
  PASS2_UBER_FRAG,
  applyA01AnalyticChrome3d,
  applyB10RisographV2,
  applyStyleCartridgeToGbuffer,
  b10BlueCarve,
  b10ShapeDensity,
  buildCartridgeSurfaceField,
  encodeB10RisographGif,
  explainCartridgeTexel,
  gpuCartridgeV2Uniforms,
  renderStyleCartridgeScanlines,
  resolveB10DrumSlipPx,
  screenB10RisoDrumsV2,
  type CartridgeGbuffer,
} from '../src/index.ts';

const src = (rel: string): string => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');

/** Lit sphere G-buffer with camera-space normals, a warm accent cap (part 4) and an emission dot. */
function sphere(size: number): CartridgeGbuffer {
  const n = size * size, c = (size - 1) / 2, r = size * 0.4;
  const d = new Uint8Array(n * 4), nm = new Uint8Array(n * 4), em = new Uint8Array(n * 4), part = new Uint8Array(n);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x, o = k * 4, dx = (x - c) / r, dy = (c - y) / r, q = dx * dx + dy * dy;
    if (q > 1) continue;
    const dz = Math.sqrt(1 - q), lum = Math.round(255 * Math.max(0.05, -0.45 * dx + 0.6 * dy + 0.66 * dz));
    d.set([lum, lum, lum, 255], o);
    nm.set([Math.round((dx + 1) * 127.5), Math.round((dy + 1) * 127.5), Math.round((dz + 1) * 127.5), 255], o);
    part[k] = dy > 0.7 ? 4 : 1;
    if (Math.abs(dx - 0.3) < 0.1 && Math.abs(dy + 0.3) < 0.1) em.set([255, 80, 40, 255], o);
  }
  return { width: size, height: size, diffuseRgba: d, normalRgba: nm, emissionRgba: em, partIds: part };
}
const g = sphere(48);
const paletteKeys = new Set(Array.from({ length: 16 }, (_, i) => B10_PALETTE_16_RGB.slice(i * 3, i * 3 + 3).join(',')));
const plane = (w: number, h: number, v: number): Float32Array => new Float32Array(w * h).fill(v);
const states = (idx: Uint8Array): Set<number> => new Set([...idx].map((i) => i % 6));

describe('B10 v2 palette, tone curve and blue-carve law', () => {
  it('16-colour palette: warm white, soy-blue, midnight ink-black anchors and 0.968 fiber shades', () => {
    const hex = (i: number): string => [...B10_PALETTE_16_RGB.slice(i * 3, i * 3 + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
    expect([hex(0), hex(2), hex(4)]).toEqual(['faf6ee', '19335a', '0d121e']);
    for (let i = 0; i < 6; i++) for (let c = 0; c < 3; c++) expect(B10_PALETTE_16_RGB[(i + 6) * 3 + c]).toBe(Math.round(B10_PALETTE_16_RGB[i * 3 + c] * 0.968));
  });

  it('white deadzone d <= 0.08, solid ink d >= 0.86, clarity narrows the band', () => {
    expect(b10ShapeDensity(0.08, 0)).toBe(0);
    expect(b10ShapeDensity(0.86, 0)).toBe(1);
    expect(b10ShapeDensity(0.2, 0)).toBeGreaterThan(0);
    expect(b10ShapeDensity(0.2, 1)).toBe(0); // lo = 0.28
    expect(b10ShapeDensity(0.7, 1)).toBe(1); // hi = 0.66
  });

  it('red halos carve blue below the ink-black gates; translucent crimson over dark water lands in 0.30..0.54', () => {
    expect(b10BlueCarve(1, 1)).toBeCloseTo(0.35, 12);
    for (const b of [0.86, 0.92, 1]) for (const halo of [0.72, 0.85, 1]) {
      const v = b10BlueCarve(b, halo);
      expect(v).toBeGreaterThanOrEqual(0.3);
      expect(v).toBeLessThanOrEqual(0.54);
    }
    const w = 32, h = 32;
    const idx = screenB10RisoDrumsV2(plane(w, h, b10BlueCarve(1, 1)), plane(w, h, 1), null, { width: w, height: h });
    expect(states(idx).has(4)).toBe(false);
  });
});

describe('screenB10RisoDrumsV2', () => {
  const w = 40, h = 30;
  it('dark skies print solid ink (zero white TV snow); highlights print clean paper', () => {
    expect(states(screenB10RisoDrumsV2(plane(w, h, 0.9), plane(w, h, 0), null, { width: w, height: h }))).toEqual(new Set([2]));
    expect(states(screenB10RisoDrumsV2(plane(w, h, 0.97), plane(w, h, 0), null, { width: w, height: h }))).toEqual(new Set([4]));
    expect(states(screenB10RisoDrumsV2(plane(w, h, 0.92), plane(w, h, 0.4), null, { width: w, height: h }))).toEqual(new Set([4]));
    expect(states(screenB10RisoDrumsV2(plane(w, h, 0.05), plane(w, h, 0.07), null, { width: w, height: h }))).toEqual(new Set([0]));
    const mid = screenB10RisoDrumsV2(plane(w, h, 0.45), plane(w, h, 0), null, { width: w, height: h });
    const inked = [...mid].filter((i) => i % 6 === 2).length / mid.length;
    expect(inked).toBeGreaterThan(0.2);
    expect(inked).toBeLessThan(0.8);
  });

  it('drum slip shifts the red plate; clarity > 0.55 locks it; 2x lifts to native subpixel precision', () => {
    const red = plane(w, h, 0);
    for (let y = 0; y < h; y++) red[y * w + 10] = 1;
    const col = (idx: Uint8Array, W: number, y: number): number[] => [...Array(W).keys()].filter((x) => idx[y * W + x] % 6 === 1);
    expect(col(screenB10RisoDrumsV2(plane(w, h, 0), red, null, { width: w, height: h, drumSlipPx: 1 }), w, 15)).toEqual([11]);
    expect(col(screenB10RisoDrumsV2(plane(w, h, 0), red, plane(w, h, 0.6), { width: w, height: h, drumSlipPx: 1 }), w, 15)).toEqual([10]);
    expect(col(screenB10RisoDrumsV2(plane(w, h, 0), red, null, { width: w, height: h, drumSlipPx: 0 }), w, 15)).toEqual([10]);
    const two = screenB10RisoDrumsV2(plane(w, h, 0), red, null, { width: w, height: h, drumSlipPx: 1.4, subpixel2x: true });
    expect(two.length).toBe(4 * w * h);
    expect(col(two, 2 * w, 30)).toEqual([23, 24]); // texel 10 -> px 20..21, slip round(2.8) = 3
  });

  it('margin stays paper and registration marks print plum', () => {
    const idx = screenB10RisoDrumsV2(plane(64, 64, 0.97), plane(64, 64, 0), null, { width: 64, height: 64, marginPx: 16, registrationMarks: true });
    expect(idx[0] % 6).toBe(0);
    expect(idx[8 * 64 + 8] % 6).toBe(3);
    expect(idx[32 * 64 + 32] % 6).toBe(4);
  });

  it('validates plane sizes', () => {
    expect(() => screenB10RisoDrumsV2(plane(4, 4, 0), plane(4, 3, 0), null, { width: 4, height: 4 })).toThrow(/16 texels/);
  });
});

describe('B10 v2 audio drum slip', () => {
  it('explicit px wins, subBass kicks <= 1.1 px over the 1.4 base, S2 vacuum locks 0.0 px', () => {
    expect(resolveB10DrumSlipPx({})).toBe(1);
    expect(resolveB10DrumSlipPx({ drumSlipPx: 0, audioMod: { subBass: 1 } })).toBe(0);
    expect(resolveB10DrumSlipPx({ audioMod: { subBass: 1 } })).toBeCloseTo(2.5, 9);
    expect(resolveB10DrumSlipPx({ audioMod: { subBass: 0.3, body: 0.2 } })).toBeGreaterThan(1.4);
    expect(resolveB10DrumSlipPx({ audioMod: { subBass: 0, body: 0, transient: 0 } })).toBe(0);
    expect(() => resolveB10DrumSlipPx({ drumSlipPx: Number.NaN })).toThrow(/finite/);
  });
});

describe('B10 v2 through the cartridge bridge', () => {
  const legacy = (id: string, gb: CartridgeGbuffer, ground = false): Uint8Array =>
    renderStyleCartridgeScanlines(STYLE_CARTRIDGE_BY_ID[id], buildCartridgeSurfaceField(gb), { ground }).rgba;

  it('without v13.1 inputs B10 stays byte-identical to the legacy kernel (pinned goldens)', () => {
    expect(applyStyleCartridgeToGbuffer('risograph_2ink', g).rgba).toEqual(legacy('risograph_2ink', g));
  });

  it('opts in with drumSlipPx / clarity / audioMod: palette-exact, silhouette kept, deterministic, 2x native', () => {
    const a = applyStyleCartridgeToGbuffer('risograph_2ink', g, { drumSlipPx: 1.2 });
    expect(a.rgba).not.toEqual(legacy('risograph_2ink', g));
    expect(a.rgba).toEqual(applyB10RisographV2(g, { drumSlipPx: 1.2 }).rgba);
    for (let k = 0; k < g.width * g.height; k++) {
      expect(a.rgba[k * 4 + 3]).toBe(g.diffuseRgba[k * 4 + 3] ? 255 : 0);
      if (a.rgba[k * 4 + 3]) expect(paletteKeys.has([...a.rgba.slice(k * 4, k * 4 + 3)].join(','))).toBe(true);
    }
    const two = applyStyleCartridgeToGbuffer('risograph_2ink', g, { subpixel2x: true, ground: true, audioMod: { subBass: 0.5 } });
    expect([two.width, two.height]).toEqual([96, 96]);
    expect(two.rgba[3]).toBe(255);
    const clar = applyStyleCartridgeToGbuffer('risograph_2ink', g, { clarity: new Uint8Array(48 * 48).fill(255) });
    expect(clar.rgba).not.toEqual(a.rgba);
  });

  it('explainCartridgeTexel reports the override texel', () => {
    const opts = { drumSlipPx: 1, ground: true } as const;
    const img = applyStyleCartridgeToGbuffer('risograph_2ink', g, opts);
    for (const [x, y] of [[24, 24], [10, 30], [0, 0]]) {
      const o = (y * 48 + x) * 4;
      expect([...explainCartridgeTexel('risograph_2ink', g, x, y, opts).outputRgba]).toEqual([...img.rgba.subarray(o, o + 4)]);
    }
  });
});

describe('A01 analytic 3D gothic chrome', () => {
  it('returns null without a normal map; legacy A01 is untouched unless audioMod opts in', () => {
    expect(applyA01AnalyticChrome3d({ width: 48, height: 48, diffuseRgba: g.diffuseRgba })).toBeNull();
    const legacyA01 = renderStyleCartridgeScanlines(STYLE_CARTRIDGE_BY_ID.cybersigil_chrome, buildCartridgeSurfaceField(g)).rgba;
    expect(applyStyleCartridgeToGbuffer('cybersigil_chrome', g).rgba).toEqual(legacyA01);
    expect(applyStyleCartridgeToGbuffer('cybersigil_chrome', g, { audioMod: {} }).rgba).toEqual(applyA01AnalyticChrome3d(g)!.rgba);
  });

  it('smooth analytic reflections (not a 5-band zebra), silhouette kept, audioMod brightens and sparks', () => {
    const img = applyA01AnalyticChrome3d(g)!;
    const tones = new Set<number>();
    let sum = 0;
    for (let k = 0; k < 48 * 48; k++) {
      expect(img.rgba[k * 4 + 3]).toBe(g.diffuseRgba[k * 4 + 3] ? 255 : 0);
      if (img.rgba[k * 4 + 3]) { tones.add((img.rgba[k * 4] << 16) | (img.rgba[k * 4 + 1] << 8) | img.rgba[k * 4 + 2]); sum += img.rgba[k * 4 + 1]; }
    }
    expect(tones.size).toBeGreaterThan(60);
    const hot = applyA01AnalyticChrome3d(g, { audioMod: { chromeExposure: 1, rimEnergy: 1, sparkGain: 1 } })!;
    let hotSum = 0;
    for (let k = 0; k < 48 * 48; k++) if (hot.rgba[k * 4 + 3]) hotSum += hot.rgba[k * 4 + 1];
    expect(hotSum).toBeGreaterThan(sum);
    expect(applyA01AnalyticChrome3d(g, { ground: true })!.rgba.subarray(0, 4)).toEqual(new Uint8Array([6, 7, 11, 255]));
  });
});

describe('lossless 16-colour B10 GIF', () => {
  it('indices and the matching RGBA encode to identical bytes; out-of-palette indices throw', () => {
    const img = applyB10RisographV2(g, { ground: true, drumSlipPx: 1 });
    const idx = new Uint8Array(48 * 48);
    for (let k = 0; k < idx.length; k++) {
      const key = [...img.rgba.slice(k * 4, k * 4 + 3)].join(',');
      idx[k] = [...paletteKeys].indexOf(key);
    }
    expect(idx.every((i) => i >= 0)).toBe(true);
    const a = encodeB10RisographGif(48, 48, [idx, idx]);
    expect(a).toEqual(encodeB10RisographGif(48, 48, [img.rgba, img.rgba]));
    expect(new TextDecoder().decode(a.subarray(0, 6))).toBe('GIF89a');
    expect(() => encodeB10RisographGif(2, 1, [new Uint8Array([0, 16])])).toThrow(/outside the 16-colour palette/);
    expect(() => encodeB10RisographGif(2, 1, [new Uint8Array(3)])).toThrow(/need 2 indices or 8 RGBA/);
  });
});

describe('WebGL2 parity + split hygiene', () => {
  it('uber shader carries the B10 v2 and A01 chrome kernels and audioMod uniforms', () => {
    for (const s of ['uniform float uDrumSlipPx', 'uniform float uClarity', 'uniform float uChrome3d', 'uniform float uChromeExposure', 'uniform float uRimEnergy', 'uniform float uSparkGain', 'b10Fm(', 'b10Fiber(', 'd <= 0.08', 'd >= 0.86', '0.65 * halo', 'a01Chrome(', 'a01Env(']) {
      expect(PASS2_UBER_FRAG).toContain(s);
    }
    expect(gpuCartridgeV2Uniforms('cybersigil_chrome', { audioMod: { chromeExposure: 0.5, subBass: 1 } })).toEqual({
      uDrumSlipPx: resolveB10DrumSlipPx({ audioMod: { subBass: 1 } }), uClarity: 0, uChrome3d: 1, uChromeExposure: 0.5, uRimEnergy: 0, uSparkGain: 0,
    });
    expect(gpuCartridgeV2Uniforms('risograph_2ink', { drumSlipPx: 0 }).uChrome3d).toBe(0);
  });

  it('kernels use detMath only and the MIT files name no Pro cartridge or kernel', () => {
    for (const f of ['b10RisographV2.ts', 'a01Chrome3d.ts']) expect(src(f)).not.toMatch(/Math\.(sin|cos|exp|pow|tan|atan2?|log)\(/);
    for (const f of ['cartridgeBridge.ts', 'gif.ts']) expect(src(f)).not.toMatch(/risograph_2|cybersigil_chrome|chrome_reflection/i);
  });
});
