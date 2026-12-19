/**
 * Slice H2: zero-allocation `evalStyleCartridgePixelInto` scanline fast path (byte-identical to the
 * tuple API and to the pre-H2 kernels) + F33 Art Deco Sunburst & Gilded Brass Relief cartridge.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  STYLE_CARTRIDGES,
  STYLE_CARTRIDGE_BY_ID,
  auditStyleCartridgeRegistryTokens,
  evalStyleCartridgePixel,
  evalStyleCartridgePixelInto,
  sha256Hex,
  type CartridgeSurfaceSample,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import { buildCartridgeSurfaceField, renderStyleCartridgeScanlines, type CartridgeGbuffer, type CartridgeSurfaceField } from '../src/cartridgeBridge.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** Last commit before H2: its kernels are the "legacy object-allocating" reference. */
const PRE_H2 = '4923a42';
const BENCH_JSON = join(ROOT, '.tools/tmp/out/h2_benchmarks.json');
const BENCH_IDS = ['dore_engraving', 'sobel_ascii', 'chalk_stipple_biolum', 'dreamscape_sunlit_portal', 'vector_surrealism_totem', 'spark_contour_mythic', 'art_deco_gilded_sunburst'];

type Eval = (spec: StyleCartridgeSpec, s: CartridgeSurfaceSample) => readonly number[];

/** Ellipse subject with a partial normal map, 6 parts (incl. accent 4), emission, creases, depth steps, construction and a cast shadow. */
function richGbuffer(W: number, H: number): CartridgeGbuffer {
  const n = W * H;
  const diffuseRgba = new Uint8Array(n * 4), normalRgba = new Uint8Array(n * 4), emissionRgba = new Uint8Array(n * 4);
  const partIds = new Uint8Array(n), crease = new Uint8Array(n), shadowMask = new Uint8Array(n), construction = new Uint8Array(n);
  const depth = new Float32Array(n);
  const cell = Math.max(8, Math.round(W / 16));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = y * W + x, o = k * 4;
      const u = (x - W / 2) / (W * 0.36), v = (y - H * 0.55) / (H * 0.34);
      const r2 = u * u + v * v;
      depth[k] = 10;
      if (r2 < 1) {
        diffuseRgba.set([120 + ((x * 7) & 127), 90 + ((y * 3) & 127), 60 + (((x + y) * 5) & 127), 255], o);
        if (x % 3) normalRgba.set([Math.round((u * 0.5 + 0.5) * 255), Math.round((-v * 0.5 + 0.5) * 255), Math.round((Math.sqrt(1 - r2) * 0.5 + 0.5) * 255), 255], o);
        partIds[k] = 1 + ((Math.floor(x / cell) + Math.floor(y / cell)) % 6);
        crease[k] = (x + 2 * y) % 41 < 2 ? 200 : 0;
        depth[k] = 3 + r2 + (partIds[k] === 2 ? 0.6 : 0);
        if (Math.floor(x / cell) % 5 === 0 && Math.floor(y / cell) % 4 === 0) emissionRgba.set([255, 220, 120, 255], o);
      }
      shadowMask[k] = x + y > (W + H) * 0.6 ? 40 : 255;
      construction[k] = (x * 5 + y) % 37 === 0 ? 255 : 0;
    }
  }
  return { width: W, height: H, diffuseRgba, normalRgba, emissionRgba, partIds, crease, depth, shadowMask, construction };
}

/** A fresh `CartridgeSurfaceSample` object for texel `(x, y)` (what pre-H2 callers allocated per pixel). */
function sampleOf(f: CartridgeSurfaceField, x: number, y: number): CartridgeSurfaceSample {
  const k = y * f.w + x;
  return {
    x, y, width: f.w, height: f.h, sdf: f.sdf[k], nx: f.nx[k], ny: f.ny[k], nz: f.nz[k], luma: f.luma[k],
    edgeGx: f.gx[k], edgeGy: f.gy[k], edgeMag: f.mag[k], partId: f.part[k], constructionMask: f.construction[k],
    sparkMask: f.spark[k], rimMask: f.rim[k], pxScale: f.texelScale,
    albedoR: f.albedoR[k], albedoG: f.albedoG[k], albedoB: f.albedoB[k], shadow: f.shadow[k],
  };
}

/** Legacy-style evaluation: a fresh sample object per pixel through a tuple-returning `ev`. */
function perPixel(ev: Eval, spec: StyleCartridgeSpec, f: CartridgeSurfaceField, out: Uint8Array): Uint8Array {
  for (let y = 0; y < f.h; y++) {
    for (let x = 0; x < f.w; x++) {
      const p = ev(spec, sampleOf(f, x, y));
      const o = (y * f.w + x) * 4;
      out[o] = p[0];
      out[o + 1] = p[1];
      out[o + 2] = p[2];
      out[o + 3] = p[3];
    }
  }
  return out;
}

/** Per-pixel `evalStyleCartridgePixelInto` into a clamped buffer (fresh samples, so no sample reuse is involved). */
function perPixelInto(spec: StyleCartridgeSpec, f: CartridgeSurfaceField): Uint8ClampedArray {
  const out = new Uint8ClampedArray(f.w * f.h * 4);
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) evalStyleCartridgePixelInto(spec, sampleOf(f, x, y), out, (y * f.w + x) * 4);
  return out;
}

/** The pre-H2 kernels straight from git (`null` outside a Sakugra checkout, e.g. a source tarball). */
async function loadPreH2Eval(): Promise<Eval | null> {
  const dir = join(ROOT, '.tools/tmp/h2-legacy');
  try {
    mkdirSync(dir, { recursive: true });
    for (const name of ['styleCartridges.ts', 'styleCartridgeColor.ts', 'styleCartridgesGroupF.ts']) {
      let src = execFileSync('git', ['show', `${PRE_H2}:packages/contracts/src/${name}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const dep of ['detMath', 'vectorSdf']) src = src.replaceAll(`from './${dep}.ts'`, `from '../../../packages/contracts/src/${dep}.ts'`);
      writeFileSync(join(dir, name), src);
    }
  } catch {
    return null;
  }
  const mod = (await import(join(dir, 'styleCartridges.ts'))) as { evalStyleCartridgePixel: Eval };
  return mod.evalStyleCartridgePixel;
}

const legacyEval = await loadPreH2Eval();
const sha = (b: Uint8Array | Uint8ClampedArray): string => sha256Hex(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));

const SMALL = richGbuffer(144, 208);
const FIELDS = [1, 2].map((texelScale) => buildCartridgeSurfaceField(SMALL, { texelScale }));

describe('H2 evalStyleCartridgePixelInto: byte-identical zero-allocation fast path', () => {
  it('all 33 cartridges (A01-F33): tuple API == per-pixel Into == scanline fast path, at texelScale 1 and 2', () => {
    expect(STYLE_CARTRIDGES).toHaveLength(33);
    for (const f of FIELDS) {
      const hashes = new Set<string>();
      for (const spec of STYLE_CARTRIDGES) {
        const tuple = sha(perPixel(evalStyleCartridgePixel, spec, f, new Uint8Array(f.w * f.h * 4)));
        expect(sha(perPixelInto(spec, f)), `${spec.shortCode} Into`).toBe(tuple);
        expect(sha(renderStyleCartridgeScanlines(spec, f, { ground: true }).rgba), `${spec.shortCode} scanlines`).toBe(tuple);
        hashes.add(tuple);
      }
      expect(hashes.size).toBe(33);
    }
  });

  it('custom overridden specs (part ramps, hue preservation, paper grain, short ramps, legacy kernel alias) stay identical', () => {
    const variants: StyleCartridgeSpec[] = [];
    for (const id of ['dore_engraving', 'sobel_ascii', 'dreamscape_sunlit_portal', 'vector_surrealism_totem', 'art_deco_gilded_sunburst']) {
      const c = STYLE_CARTRIDGE_BY_ID[id];
      variants.push(
        { ...c, materialColorMode: 'part_ramps', partRamps: { 1: ['3a1400', 'a33d00', 'ff6a13', 'ffa45c', 'ffe2c4'], 3: ['1c2a00', '4f7a00', 'a8e600', 'd4ff5c', 'f6ffd6'] } },
        { ...c, materialColorMode: 'preserve_hue_shaded', paperGrain: 0.35 },
        { ...c, paletteRamp: ['#102030', '304050', '7f7f7f', 'c0b0a0', 'ffeedd'], accentHex: '#00ff88', bgHex: '222222' },
      );
    }
    variants.push({ ...STYLE_CARTRIDGE_BY_ID.maritime_1bit_stipple, kernel: 'maritime_cluster_legacy' as never });
    for (const f of FIELDS) {
      for (const spec of variants) {
        const tuple = sha(perPixel(evalStyleCartridgePixel, spec, f, new Uint8Array(f.w * f.h * 4)));
        expect(sha(renderStyleCartridgeScanlines(spec, f, { ground: true }).rgba), `${spec.id}/${spec.materialColorMode}`).toBe(tuple);
        expect(sha(perPixelInto(spec, f))).toBe(tuple);
      }
    }
  });

  it.skipIf(!legacyEval)('A01-F32 (except upgraded D16 Noir & E25 LiDAR) match the pre-H2 kernels byte for byte (0 px drift)', () => {
    for (const f of FIELDS) {
      for (const spec of STYLE_CARTRIDGES.filter((c) => c.index <= 32 && c.index !== 16 && c.index !== 25)) {
        const before = sha(perPixel(legacyEval!, spec, f, new Uint8Array(f.w * f.h * 4)));
        expect(sha(renderStyleCartridgeScanlines(spec, f, { ground: true }).rgba), spec.shortCode).toBe(before);
      }
    }
  });

  it('writes the same bytes into Uint8Array and Uint8ClampedArray, and region/mask spans still blank cleanly', () => {
    const f = FIELDS[0];
    const spec = STYLE_CARTRIDGE_BY_ID.art_deco_gilded_sunburst;
    const a = new Uint8Array(4), b = new Uint8ClampedArray(4);
    for (const k of [0, 777, (f.h >> 1) * f.w + (f.w >> 1), f.w * f.h - 1]) {
      const s = sampleOf(f, k % f.w, Math.floor(k / f.w));
      evalStyleCartridgePixelInto(spec, s, a, 0);
      evalStyleCartridgePixelInto(spec, s, b, 0);
      expect([...a]).toEqual(evalStyleCartridgePixel(spec, s));
      expect([...b]).toEqual([...a]);
    }
    const mask = new Uint8Array(f.w * f.h).map((_, k) => (k % 7 ? 1 : 0));
    const img = renderStyleCartridgeScanlines(spec, f, { ground: true, mask, region: { cx: 70, cy: 100, r: 50 } });
    const full = renderStyleCartridgeScanlines(spec, f, { ground: true }).rgba;
    for (let k = 0; k < f.w * f.h; k++) {
      const dx = (k % f.w) - 70, dy = Math.floor(k / f.w) - 100;
      if (!mask[k] || dx * dx + dy * dy > 52 * 52) expect(img.rgba[k * 4 + 3]).toBe(0);
      else if (dx * dx + dy * dy < 48 * 48) expect([...img.rgba.subarray(k * 4, k * 4 + 4)]).toEqual([...full.subarray(k * 4, k * 4 + 4)]);
    }
  });
});

describe('F33 Art Deco Sunburst & Gilded Brass Relief', () => {
  it('registers with the exact contract fields as the last Group F cartridge', () => {
    const c = STYLE_CARTRIDGES[32];
    expect(c).toEqual({
      index: 33,
      id: 'art_deco_gilded_sunburst',
      title: 'Art Deco Sunburst & Gilded Brass Relief',
      shortCode: 'F33 // ART-DECO-GILT',
      group: 'F_POSTER_OPTICAL_SURREAL',
      tier: 'pro_studio',
      kernel: 'art_deco_sunburst_gilt',
      paletteRamp: ['06060a', '1c1016', '7a2320', 'deb352', 'fff3cf'],
      accentHex: 'f0be49',
      bgHex: '06060a',
      glslPreset: { cellPx: 1, edgeThreshold: 0.25, contrast: 1.45, chromaticDispersion: 0.0, bloom: 0.28 },
      paperGrain: 0.14,
    });
    expect(STYLE_CARTRIDGE_BY_ID.art_deco_gilded_sunburst).toBe(c);
    expect(auditStyleCartridgeRegistryTokens()).toEqual([]);
    for (const file of ['styleCartridges.ts', 'styleCartridgesGroupF.ts', 'styleCartridgeColor.ts']) {
      const src = readFileSync(join(ROOT, 'packages/contracts/src', file), 'utf8');
      expect(src, file).not.toMatch(/Math\.(?:sin|cos|tan|exp|pow|log|atan2?|hypot|random)\(/);
      expect(src, file).not.toContain('\r');
    }
  });

  it('paints velvet black-paper negative space, lost-edge shadow sink, razor brass-cream rim carve, crimson-brass uplight planes and gilded PART_ACCENT', () => {
    const f = FIELDS[0];
    const spec = STYLE_CARTRIDGE_BY_ID.art_deco_gilded_sunburst;
    const img = renderStyleCartridgeScanlines(spec, f, { ground: true }).rgba;
    const m = Math.max(f.w, f.h);
    let bg = 0, bgLum = 0, bgVelvet = 0, bgPin = 0, bgPinN = 0, hzSum = 0, hzN = 0, skyTopSum = 0, skyTopN = 0;
    let inner = 0, shadowSink = 0, crimsonPlane = 0, brassRim = 0, litContour = 0, litContourBrass = 0;
    let accentLit = 0, accentLitN = 0;

    for (let k = 0; k < f.w * f.h; k++) {
      const y = Math.floor(k / f.w), x = k % f.w;
      const [r, g, b] = img.subarray(k * 4, k * 4 + 3);
      const lum = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
      const warmBrass = r > 195 && g > 155 && r - b > 32;
      if (f.sdf[k] > 0) {
        bg++;
        bgLum += lum;
        if (lum < 0.09) bgVelvet++;
        if (f.construction[k] > 0.9 && f.shadow[k] === 1 && y < f.h * 0.65) {
          bgPinN++;
          if (r > 45 && r > b + 15) bgPin++;
        }
        if (f.construction[k] === 0 && y < f.h * 0.3) {
          skyTopN++;
          skyTopSum += r;
        }
        if (f.construction[k] === 0 && y > f.h * 0.92 && Math.abs(x - f.w * 0.5) < f.w * 0.2) {
          hzN++;
          hzSum += r;
        }
      } else if (f.part[k] === 4) {
        if (f.shadow[k] < 1 || f.luma[k] < 0.15) continue;
        accentLitN++;
        if (r > 205 && g > 165 && r - b > 30) accentLit++;
      } else {
        inner++;
        if (lum < 0.08) shadowSink++;
        if (r > 90 && r > g * 1.7 && r > b * 1.7) crimsonPlane++;
        if (warmBrass) brassRim++;
        if (-f.sdf[k] * m < 2.2 && f.luma[k] > 0.36 && f.nx[k] <= 0.38 && f.shadow[k] === 1) {
          litContour++;
          if (warmBrass) litContourBrass++;
        }
      }
    }

    expect(bgVelvet / bg).toBeGreaterThanOrEqual(0.82); // >=82% velvet black-paper negative space
    expect(bgLum / bg).toBeLessThan(0.06);
    expect(bgPinN).toBeGreaterThan(0);
    expect(bgPin / bgPinN).toBeGreaterThan(0.95); // brass pinstripe response on construction lines
    expect(hzSum / Math.max(1, hzN)).toBeGreaterThan(skyTopSum / Math.max(1, skyTopN) + 12); // lower-quarter crimson-brass horizon glow

    expect(shadowSink / inner).toBeGreaterThan(0.15); // lost-edge black-paper shadow sink inside unlit interior
    expect(crimsonPlane / inner).toBeGreaterThan(0.04); // stepped blood-crimson gouache planes
    expect(brassRim / inner).toBeGreaterThan(0.05); // gilded floodlight planes & rim carves
    expect(litContour).toBeGreaterThan(0);
    expect(litContourBrass / litContour).toBeGreaterThan(0.9); // razor brass-cream rim carve on lit contour

    expect(accentLitN).toBeGreaterThan(0);
    expect(accentLit / accentLitN).toBeGreaterThan(0.95); // PART_ACCENT gilded brass -> cream response

    // Exact deterministic probes (paperGrain stripped): lost-edge shadow contour, primary brass rim, cool slate dark rim, darkened shadow accent.
    const cleanSpec: StyleCartridgeSpec = { ...spec, paperGrain: 0 };
    const baseSample: CartridgeSurfaceSample = {
      x: 40, y: 60, width: 200, height: 200, sdf: -0.005, nx: 0.25, ny: 0.45, nz: 0.3,
      luma: 0.08, edgeGx: 0, edgeGy: 0, edgeMag: 0.1, partId: 1, constructionMask: 0, sparkMask: 0, rimMask: 0.45,
    };
    expect(evalStyleCartridgePixel(cleanSpec, baseSample)).toEqual([6, 6, 10, 255]); // lost-edge sinks to exact #06060a paper black
    const keyRim = evalStyleCartridgePixel(cleanSpec, { ...baseSample, nx: -0.6, ny: -0.35, luma: 0.62, rimMask: 0.85 });
    expect(keyRim[0]).toBeGreaterThan(220);
    expect(keyRim[1]).toBeGreaterThan(180);
    expect(keyRim[0] - keyRim[2]).toBeGreaterThan(35);
    expect(evalStyleCartridgePixel(cleanSpec, { ...baseSample, nx: 0.65, ny: -0.2, luma: 0.28, rimMask: 0.78 })).toEqual([138, 166, 204, 255]);
    const darkAccent = evalStyleCartridgePixel(cleanSpec, { ...baseSample, partId: 4, luma: 0.05 });
    const brightAccent = evalStyleCartridgePixel(cleanSpec, { ...baseSample, partId: 4, luma: 0.85 });
    expect(darkAccent[0]).toBeLessThan(90);
    expect(brightAccent[0]).toBeGreaterThan(235);
  });
});

describe('H2 benchmark: legacy per-pixel vs zero-allocation scanlines at 1080x1920', () => {
  it.skipIf(!legacyEval)('averages >= 2.2x across B06, C11, E24, F28, F31, F32, F33 with matching SHA-256', () => {
    const W = 1080, H = 1920;
    const field = buildCartridgeSurfaceField(richGbuffer(W, H));
    const before = new Uint8Array(W * H * 4), after = new Uint8Array(W * H * 4);
    const rows = BENCH_IDS.map((id) => {
      const spec = STYLE_CARTRIDGE_BY_ID[id];
      // F33 is new in H2, so its "before" is the still-supported allocating tuple API.
      const ev: Eval = spec.index <= 32 ? legacyEval! : evalStyleCartridgePixel;
      let beforeMs = Infinity, afterMs = Infinity;
      for (let i = 0; i < 4; i++) {
        let t = performance.now();
        perPixel(ev, spec, field, before);
        beforeMs = Math.min(beforeMs, performance.now() - t);
        t = performance.now();
        renderStyleCartridgeScanlines(spec, field, { ground: true, out: after });
        afterMs = Math.min(afterMs, performance.now() - t);
      }
      const r2 = (v: number): number => Math.round(v * 100) / 100;
      return {
        cartridge: spec.shortCode.slice(0, 3),
        id,
        before: spec.index <= 32 ? `pre-H2 ${PRE_H2} kernels, fresh sample per pixel` : 'evalStyleCartridgePixel tuple API, fresh sample per pixel',
        beforeMs: r2(beforeMs),
        afterMs: r2(afterMs),
        speedupX: r2(beforeMs / afterMs),
        sha256Match: sha(before) === sha(after),
      };
    });
    const averageSpeedupX = Math.round((rows.reduce((a, r) => a + r.speedupX, 0) / rows.length) * 100) / 100;
    mkdirSync(join(ROOT, '.tools/tmp/out'), { recursive: true });
    writeFileSync(BENCH_JSON, `${JSON.stringify({ size: [W, H], averageSpeedupX, rows }, null, 2)}\n`);
    console.log(`[h2] average ${averageSpeedupX}x\n${rows.map((r) => `${r.cartridge} ${r.beforeMs} -> ${r.afterMs} ms (${r.speedupX}x) sha ${r.sha256Match}`).join('\n')}`);
    for (const r of rows) expect(r.sha256Match, r.id).toBe(true);
    expect(averageSpeedupX).toBeGreaterThanOrEqual(2.2);
  }, 600_000);
});
