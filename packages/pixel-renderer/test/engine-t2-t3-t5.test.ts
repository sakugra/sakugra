/**
 * Engine T1/T3 bridge parity + T2 spatial optics, T3 cast shadows, T5 contour spark reveal.
 */
import { describe, expect, it, vi } from 'vitest';
import { STYLE_CARTRIDGES, sha256Hex, type Image } from '@sakugra/contracts';
import {
  applySpatialOpticsPass,
  applyStyleCartridgeToGbuffer,
  buildCartridgeSurfaceField,
  extractSurfaceContours,
  gbufferFromRenderedSheets,
  renderContourSparkRevealFrame,
  renderDirectionalShadowMask,
  renderSheet,
  type CartridgeGbuffer,
} from '../src/index.ts';
import { capsuleWalk, walkJob } from './scenes.ts';

// The registry is frozen, so T1 opt-in specs are injected next to the 25 untouched canonical ones.
vi.mock('@sakugra/contracts', async (importOriginal) => {
  const m = await importOriginal<typeof import('@sakugra/contracts')>();
  const base = m.STYLE_CARTRIDGE_BY_ID.dore_engraving;
  // chiaroscuro_bayer samples paletteRamp (dore_flow_hatch hardcodes ink/paper, so ramps cannot move it).
  const t1Parts = { ...m.STYLE_CARTRIDGE_BY_ID.chiaroscuro_statue, id: 't1_parts', materialColorMode: 'part_ramps' as const, partRamps: { 1: ['200000', 'ff4040'], 2: ['000030', '4060ff'] } };
  const t1Hue = { ...base, id: 't1_hue', materialColorMode: 'preserve_hue_shaded' as const };
  return { ...m, STYLE_CARTRIDGE_BY_ID: { ...m.STYLE_CARTRIDGE_BY_ID, t1_parts: t1Parts, t1_hue: t1Hue } };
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
const ids = STYLE_CARTRIDGES.slice(0, 25).map((c) => c.id);
const allHash = (g: CartridgeGbuffer): string => {
  const buf = new Uint8Array(ids.length * W * H * 4);
  ids.forEach((id, i) => buf.set(applyStyleCartridgeToGbuffer(id, g).rgba, i * W * H * 4));
  return sha256Hex(buf);
};

/** 48^2 disc with flat normals; left half part 1, right half part 2; uniform `rgb` albedo. */
const S = 48;
function disc(rgb: readonly [number, number, number], shadowMask?: Uint8Array): CartridgeGbuffer {
  const d = new Uint8Array(S * S * 4), nm = new Uint8Array(S * S * 4), part = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if ((x + 0.5 - S / 2) ** 2 + (y + 0.5 - S / 2) ** 2 >= 18 * 18) continue;
    const k = y * S + x;
    d.set([...rgb, 255], k * 4); nm.set([128, 128, 255, 255], k * 4); part[k] = x < S / 2 ? 1 : 2;
  }
  return { width: S, height: S, diffuseRgba: d, normalRgba: nm, partIds: part, shadowMask };
}
const mean = (rgba: Uint8Array, ch: number): number => {
  let s = 0, n = 0;
  for (let o = 0; o < rgba.length; o += 4) if (rgba[o + 3] > 0) { s += rgba[o + ch]; n++; }
  return s / n;
};
const differs = (a: Uint8Array, b: Uint8Array, x0: number, x1: number): number => {
  let c = 0;
  for (let y = 0; y < S; y++) for (let x = x0; x < x1; x++) for (let ch = 0; ch < 4; ch++) if (a[(y * S + x) * 4 + ch] !== b[(y * S + x) * 4 + ch]) { c++; break; }
  return c;
};

describe('T1/T3 bridge: legacy parity + opt-in response', () => {
  it('all 25 registry cartridges stay byte-identical (pinned pre-T1 hash), also with an all-sunlit shadowMask', () => {
    expect(STYLE_CARTRIDGES).toHaveLength(33);
    expect(ids).toHaveLength(25);
    for (const c of STYLE_CARTRIDGES.slice(0, 25)) expect([c.materialColorMode, c.partRamps, c.paperGrain]).toEqual([undefined, undefined, undefined]);
    // Re-pinned after main commits d0768ac (E25 3D LiDAR) & bef603f (D16 Noir) upgraded contracts/styleCartridges.ts;
    // the 23 non-D16/E25 cartridges remain byte-identical to pre-d0768ac 46ad88362594a991e41f23b555ccd89310677bde0bbd908c5625ffbf16db0b55.
    const golden = '4f9a5448ea230373c5a254031855827cf318145bf9c9711aa3af71c529f2848b';
    expect(allHash(gbuf)).toBe(golden);
    expect(allHash({ ...gbuf, shadowMask: new Uint8Array(W * H).fill(255) })).toBe(golden);
  });

  it('shadowMask darkens only the umbra texels', () => {
    const lit = applyStyleCartridgeToGbuffer('dore_engraving', disc([180, 140, 90])).rgba;
    const mask = new Uint8Array(S * S).fill(255);
    for (let k = 0; k < S * S; k++) if (k % S < S / 2) mask[k] = 0;
    const shaded = applyStyleCartridgeToGbuffer('dore_engraving', disc([180, 140, 90], mask)).rgba;
    expect(differs(lit, shaded, 0, S / 2)).toBeGreaterThan(100);
    expect(differs(lit, shaded, S / 2, S)).toBe(0);
  });

  it('part_ramps recolours each part; preserve_hue_shaded keeps the albedo hue', () => {
    const base = applyStyleCartridgeToGbuffer('chiaroscuro_statue', disc([150, 150, 150])).rgba;
    const parts = applyStyleCartridgeToGbuffer('t1_parts', disc([150, 150, 150])).rgba;
    expect(differs(base, parts, 0, S)).toBeGreaterThan(500);
    const half = (rgba: Uint8Array, x0: number) => { const o = new Uint8Array(S * S * 4); for (let k = 0; k < S * S; k++) if (k % S >= x0 && k % S < x0 + S / 2) o.set(rgba.subarray(k * 4, k * 4 + 4), k * 4); return o; };
    expect(mean(half(parts, 0), 0)).toBeGreaterThan(mean(half(parts, 0), 2)); // part 1: red ramp
    expect(mean(half(parts, S / 2), 2)).toBeGreaterThan(mean(half(parts, S / 2), 0)); // part 2: blue ramp
    const red = applyStyleCartridgeToGbuffer('t1_hue', disc([200, 40, 30])).rgba;
    const blue = applyStyleCartridgeToGbuffer('t1_hue', disc([30, 50, 200])).rgba;
    expect(mean(red, 0)).toBeGreaterThan(mean(red, 2) + 30);
    expect(mean(blue, 2)).toBeGreaterThan(mean(blue, 0) + 30);
  });
});

describe('T2 applySpatialOpticsPass', () => {
  const plate = (w: number, h: number): Uint8Array => {
    const p = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const hot = (x - w / 2) ** 2 + (y - h / 2) ** 2 < 36;
      p.set(hot ? [255, 250, 240, 255] : [(x * 5) & 255, (y * 7) & 255, ((x ^ y) * 3) & 255, 255], (y * w + x) * 4);
    }
    return p;
  };
  const opts = {
    domainWarp: { ampPx: 3, freqX: 2, freqY: 3, phase: 0.7, octaves: 3 },
    flutedGlass: { ribCount: 6, ampPx: 2.5, angleRad: 0.3, dispersionPx: 1.5 },
    directionalSmear: { angleRad: 1.1, lengthPx: 9, lumaThreshold: 0.6 },
    halationBloom: { threshold: 0.7, radiusPx: 3, strength: 0.8, tintRgb: [1, 0.4, 0.2] as const },
  };
  it('is byte-deterministic across repeated calls, pool growth and the out buffer', () => {
    const src = plate(64, 40);
    const a = applySpatialOpticsPass(src.slice(), 64, 40, opts);
    applySpatialOpticsPass(plate(96, 96), 96, 96, opts); // grow the pooled buffers in between
    const b = applySpatialOpticsPass(src.slice(), 64, 40, opts);
    const out = new Uint8Array(64 * 40 * 4).fill(7);
    applySpatialOpticsPass(src.slice(), 64, 40, { ...opts, out });
    expect(sha256Hex(b)).toBe(sha256Hex(a));
    expect(sha256Hex(out)).toBe(sha256Hex(a));
    expect(sha256Hex(a)).not.toBe(sha256Hex(src));
    for (const k of Object.keys(opts) as (keyof typeof opts)[]) {
      const one = { [k]: opts[k] };
      expect(sha256Hex(applySpatialOpticsPass(src.slice(), 64, 40, one))).toBe(sha256Hex(applySpatialOpticsPass(src.slice(), 64, 40, one)));
    }
  });
});

describe('T3 renderDirectionalShadowMask', () => {
  it('casts a crisp umbra under a box and keeps the open floor sunlit', () => {
    const N = 32, worldPos = new Float32Array(N * N * 3), normals = new Float32Array(N * N * 3);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i;
      worldPos.set([-2 + (4 * (i + 0.5)) / N, 0, -2 + (4 * (j + 0.5)) / N], k * 3);
      normals.set([0, 1, 0], k * 3);
    }
    const cam = { position: [0, 5, 0] as const, forward: [0, -1, 0] as const, up: [0, 0, -1] as const, width: 4 };
    const scene = { boxes: [{ min: [-0.5, 1, -0.5] as const, max: [0.5, 1.5, 0.5] as const }] };
    const m = renderDirectionalShadowMask(scene, [0, 1, 0], cam, N, N, { worldPos, normals });
    expect(m[(N / 2) * N + N / 2]).toBe(0); // directly under the box
    for (const k of [0, N - 1, N * (N - 1), N * N - 1, (N / 2) * N + 1]) expect(m[k]).toBe(255);
    expect(new Set(m)).toEqual(new Set([0, 255])); // crisp: no penumbra greys
    expect(sha256Hex(renderDirectionalShadowMask(scene, [0, 1, 0], cam, N, N, { worldPos, normals }))).toBe(sha256Hex(m));
  });
});

describe('T5 contour spark reveal', () => {
  it('extracts polylines and reveals monotonically over progress 0 -> 0.4 -> 1', () => {
    const g = disc([180, 140, 90]);
    const contours = extractSurfaceContours(buildCartridgeSurfaceField(g));
    expect(contours.polylines.length).toBeGreaterThan(0);
    expect(contours.totalLength).toBeGreaterThan(50);
    for (const p of contours.polylines) expect(p.points.length).toBeGreaterThanOrEqual(8);
    const shadedRgba = applyStyleCartridgeToGbuffer('dore_engraving', g).rgba;
    const revealed = (progress: number): number => {
      const f = renderContourSparkRevealFrame({ contours, shadedRgba, progress, seed: 3 });
      let c = 0;
      for (let o = 3; o < f.length; o += 4) if (f[o] > 0) c++;
      return c;
    };
    const [r0, r4, r1] = [revealed(0), revealed(0.4), revealed(1)];
    expect(r0).toBeLessThan(r4);
    expect(r4).toBeLessThan(r1);
  });
});
