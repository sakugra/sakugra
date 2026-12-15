import { encodePng, sha256Hex, STYLE_CARTRIDGES, type CelOverlaySpec, type StageLayerSpec } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyPartSurfaceOverridesToGbuffer, applyStyleCartridgeToGbuffer, applyStyleCartridgeWithSurfaceOverrides,
  buildCartridgeSurfaceField, compositeLayerStack, makeCelStageLayerProvider, OPTICAL_SURFACE_PRESETS,
  renderPerspectiveStageFrame, resolveOpticalSurfaceOverrides, SURFACE_MATERIAL_PRESETS,
  type CartridgeGbuffer, type PerspectiveStageFrameOptions,
} from '../src/index.ts';

function makeGbuffer() {
  const width = 30;
  const height = 24;
  const size = width * height;
  const diffuseRgba = new Uint8Array(size * 4);
  const normalRgba = new Uint8Array(size * 4);
  const emissionRgba = new Uint8Array(size * 4);
  const partIds = new Uint16Array(size);
  const shadowMask = new Uint8Array(size);
  const depth = new Float32Array(size);
  const crease = new Uint8Array(size);
  const construction = new Uint8Array(size);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      const inside = x >= 2 && y >= 2 && x < width - 2 && y < height - 2;
      const alpha = inside ? (x === 2 ? 173 : 255) : 0;
      partIds[k] = inside ? (x < 12 ? 1 : x < 23 ? 2 : 3) : 0;
      diffuseRgba.set([30 + x * 5, 45 + y * 6, 70 + x * 3, alpha], k * 4);
      normalRgba.set([x * 6 + 45, 80 + y * 4, 210, alpha], k * 4);
      emissionRgba.set([10, 20, 30, alpha], k * 4);
      shadowMask[k] = 25 + y * 10;
      depth[k] = inside ? 8 + partIds[k] : Infinity;
      crease[k] = inside && y === 10 ? 200 : 0;
      construction[k] = x === 6 ? 255 : 0;
    }
  }
  return {
    width, height, diffuseRgba, normalRgba, emissionRgba, partIds, shadowMask, depth, crease, construction,
  } satisfies CartridgeGbuffer;
}

const gbuffer = makeGbuffer();
const opts = { ground: false, grid: false, luma: { lo: 0, hi: 1 } } as const;

describe('S7 per-part surface overrides', () => {
  it('leaves empty and unmatched lanes byte-identical, including with a cached field', () => {
    const field = buildCartridgeSurfaceField(gbuffer, { lightDir: [1, 0, 0], texelScale: 2 });
    const options = { ...opts, field };
    for (const id of ['cybersigil_chrome', 'risograph_2ink', 'dore_engraving', 'sobel_ascii', 'art_deco_gilded_sunburst']) {
      const original = applyStyleCartridgeToGbuffer(id, gbuffer, options);
      expect(applyStyleCartridgeWithSurfaceOverrides(id, gbuffer, {}, options)).toEqual(original);
      expect(applyStyleCartridgeWithSurfaceOverrides(id, gbuffer, { 99: { materialRef: 'chrome_mirror' } }, options)).toEqual(original);
    }
  });

  it('edits only part 2 and preserves alpha, geometry channels and all input bytes', () => {
    const input = makeGbuffer();
    const edited = applyPartSurfaceOverridesToGbuffer(input, { 2: { materialRef: 'emissive_vermilion', tintHex: 'd6361f' } });
    expect(edited).not.toBe(input);
    expect(input).toEqual(gbuffer);
    for (const plane of ['partIds', 'depth', 'crease', 'construction'] as const) expect(edited[plane]).toEqual(input[plane]);
    const changed = new Set<string>();
    for (let k = 0; k < input.partIds.length; k++) {
      const target = input.partIds[k] === 2;
      const i = k * 4;
      for (const plane of ['diffuseRgba', 'normalRgba', 'emissionRgba'] as const) {
        const a = input[plane].subarray(i, i + 4);
        const b = edited[plane]!.subarray(i, i + 4);
        expect(b[3]).toBe(a[3]);
        if (!target) expect(b).toEqual(a);
        else if (!b.every((channel, ch) => channel === a[ch])) changed.add(plane);
      }
      if (!target) expect(edited.shadowMask![k]).toBe(input.shadowMask[k]);
      else if (edited.shadowMask![k] > input.shadowMask[k]) changed.add('shadowMask');
    }
    expect(changed).toEqual(new Set(['diffuseRgba', 'normalRgba', 'emissionRgba', 'shadowMask']));
  });

  it('supports tint-only overrides, unknown material refs, and absent part IDs', () => {
    const tint = { 2: { tintHex: '#0040FF' } };
    const tinted = applyPartSurfaceOverridesToGbuffer(gbuffer, tint);
    const sample = gbuffer.partIds.indexOf(2) * 4;
    const [r, g, b, alpha] = tinted.diffuseRgba.subarray(sample, sample + 4);
    expect(r).toBe(0);
    expect(g).toBe(Math.round(b * 64 / 255));
    expect(b).toBeGreaterThan(0);
    expect(alpha).toBe(gbuffer.diffuseRgba[sample + 3]);
    expect(tinted.normalRgba).toBe(gbuffer.normalRgba);
    expect(tinted.emissionRgba).toBe(gbuffer.emissionRgba);
    expect(applyPartSurfaceOverridesToGbuffer(gbuffer, { 2: { ...tint[2], materialRef: 'toString' } })).toEqual(tinted);
    const unidentified = { ...gbuffer, partIds: undefined };
    expect(applyPartSurfaceOverridesToGbuffer(unidentified, tint)).toEqual(unidentified);
  });

  it('keeps missing normal/emission inputs neutral outside the target', () => {
    const { width, height, diffuseRgba, partIds } = gbuffer;
    const input = { width, height, diffuseRgba, partIds };
    const edited = applyPartSurfaceOverridesToGbuffer(input, { 2: { materialRef: 'emissive_vermilion' } });
    const target = partIds.indexOf(2);
    expect(edited.normalRgba![target * 4 + 3]).toBe(255);
    expect(edited.emissionRgba![target * 4 + 3]).toBe(255);
    for (let k = 0; k < partIds.length; k++) {
      if (partIds[k] === 2) continue;
      expect(edited.normalRgba!.subarray(k * 4, k * 4 + 4)).toEqual(Uint8Array.of(0, 0, 0, 0));
      expect(edited.emissionRgba!.subarray(k * 4, k * 4 + 4)).toEqual(Uint8Array.of(0, 0, 0, 0));
    }
  });

  it('rebuilds a stale cartridge field without mutating it', () => {
    const id = 'dore_engraving';
    const field = buildCartridgeSurfaceField(gbuffer, opts);
    const originalLuma = field.luma.slice();
    const overrides = { 2: { materialRef: 'cel_ink', tintHex: '141311' } };
    const prepared = applyPartSurfaceOverridesToGbuffer(gbuffer, overrides);
    const expected = applyStyleCartridgeToGbuffer(id, prepared, opts);
    const actual = applyStyleCartridgeWithSurfaceOverrides(id, gbuffer, overrides, { ...opts, field });
    expect(actual).toEqual(expected);
    expect(actual.rgba).not.toEqual(applyStyleCartridgeToGbuffer(id, gbuffer, { ...opts, field }).rgba);
    expect(field.luma).toEqual(originalLuma);
  });

  it.each(STYLE_CARTRIDGES)('hashes all eight material and tint combinations twice for $shortCode', ({ id }) => {
    const hashes = new Set<string>();
    const presets = Object.keys(SURFACE_MATERIAL_PRESETS);
    expect(presets).toHaveLength(8);
    for (const materialRef of presets) {
      const overrides = { 2: { materialRef, tintHex: 'bb633a' } };
      const a = applyStyleCartridgeWithSurfaceOverrides(id, gbuffer, overrides, opts);
      const b = applyStyleCartridgeWithSurfaceOverrides(id, gbuffer, overrides, opts);
      expect(a).toMatchObject({ width: gbuffer.width, height: gbuffer.height });
      for (let i = 3; i < a.rgba.length; i += 4) expect(a.rgba[i]).toBe(gbuffer.diffuseRgba[i] ? 255 : 0);
      const digest = sha256Hex(a.rgba);
      expect(sha256Hex(b.rgba)).toBe(digest);
      hashes.add(digest);
    }
    expect(hashes.size).toBeGreaterThan(1);
  });
});

const celLayer: Extract<StageLayerSpec, { kind: 'cel_overlay' }> = {
  id: 'ink', kind: 'cel_overlay', zIndex: 3, fromFrame: 3, transform: { position: [0, 0, 0] },
  cel: { fps: 12, mode: 'strokes', strokes: [{ fromFrame: 0, toFrame: 0, colorHex: 'f7f3ea', widthPx: 12, points: [[64, 64]] }] },
};
const stageOpts: Omit<PerspectiveStageFrameOptions, 'frame' | 'stage'> = {
  width: 48, height: 48, camera: { fovDeg: 60, near: 0.1, far: 30, position: [0, 0, 5], target: [0, 0, 0] },
};
const center = (24 * stageOpts.width + 24) * 4;
const COBALT = [30, 63, 115, 255];
const VERMILION = [214, 54, 31, 255];

function heldInk(fps: number, nextFrame: number): CelOverlaySpec {
  return {
    fps, mode: 'strokes', strokes: [
      { fromFrame: 0, toFrame: 0, colorHex: 'd6361f', widthPx: 8, points: [[32, 64], [96, 64]] },
      { fromFrame: nextFrame, toFrame: nextFrame, colorHex: '1e3f73', widthPx: 12, points: [[64, 64]] },
    ],
  };
}

describe('S7 perspective cel sources', () => {
  it.each([8, 9, 10, 11, 12])('holds the first two %i fps stroke exposures on the film clock', (fps) => {
    const nextFrame = Math.ceil(60 / fps);
    const endFrame = Math.ceil(120 / fps);
    const provider = makeCelStageLayerProvider({ ink: heldInk(fps, nextFrame) });
    const draw = (frame: number) => renderPerspectiveStageFrame({ ...stageOpts, stage: { layers: [celLayer] }, frame, provider });
    expect(draw(2).layerBuffers.ink).toBeUndefined();
    const first = draw(3);
    const next = draw(nextFrame);
    expect(first.skippedLayerIds).toEqual([]);
    expect(first.layerOrder).toEqual(['ink']);
    expect([...first.rgba.subarray(center, center + 4)]).toEqual(VERMILION);
    expect([...next.rgba.subarray(center, center + 4)]).toEqual(COBALT);
    expect(draw(nextFrame - 1).rgba).toEqual(first.rgba);
    expect(draw(endFrame - 1).rgba).toEqual(next.rgba);
    expect(draw(endFrame).layerBuffers.ink.alpha.every((alpha) => alpha === 0)).toBe(true);
    expect(sha256Hex(draw(nextFrame).rgba)).toBe(sha256Hex(next.rgba));
  });

  it('projects the cel as a depth-sorted stage layer', () => {
    const provider = makeCelStageLayerProvider({ ink: heldInk(8, 8) });
    const blocker: StageLayerSpec = {
      id: 'front', kind: 'solid_slab', colorHex: '141311', zIndex: 0,
      width: 1, height: 1, transform: { position: [0, 0, 1] },
    };
    const result = renderPerspectiveStageFrame({ ...stageOpts, stage: { layers: [blocker, celLayer] }, frame: 8, provider });
    expect(result.layerOrder).toEqual(['ink', 'front']);
    expect(result.skippedLayerIds).toEqual([]);
    expect([...result.rgba.subarray(center, center + 4)]).toEqual([20, 19, 17, 255]);
    expect([...result.layerBuffers.ink.rgba.subarray(center, center + 4)]).toEqual(COBALT);
    expect(result.layerBuffers.ink.depth[center / 4]).toBeCloseTo(5);
    expect(result.depthBuffer[center / 4]).toBeCloseTo(4);
  });

  it('holds RGBA and PNG sequence frames and clears after the final exposure', () => {
    const width = 16;
    const height = 16;
    const image = (color: number[]) => ({ width, height, rgba: Uint8Array.from({ length: width * height * 4 }, (_, i) => color[i % 4]) });
    const frames = { first: image(VERMILION), second: { png: encodePng(width, height, image(COBALT).rgba) } };
    const provider = makeCelStageLayerProvider({ ink: { fps: 8, mode: 'sequence', framePaths: ['first', 'second'] } }, frames);
    const draw = (frame: number) => renderPerspectiveStageFrame({ ...stageOpts, stage: { layers: [celLayer] }, frame, provider });
    expect([...draw(7).rgba.subarray(center, center + 4)]).toEqual(VERMILION);
    expect([...draw(8).rgba.subarray(center, center + 4)]).toEqual(COBALT);
    expect(draw(14).rgba).toEqual(draw(8).rgba);
    expect(draw(15).layerBuffers.ink.alpha.every((alpha) => alpha === 0)).toBe(true);
  });
});

describe('Optical glass transmission and carved obsidian stone', () => {
  it('refracts a striped backdrop with chromatic dispersion, Fresnel rims, and SHA-256 repeatability while stone stays opaque', () => {
    const width = 64;
    const height = 64;
    const count = width * height;
    // High-contrast vertical backlight bar behind the glass sphere.
    const baseRgba = new Uint8Array(count * 4);
    const darkBase = new Uint8Array(count * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const bar = x >= 26 && x <= 38 ? 240 : 12;
        baseRgba.set([bar, bar, Math.min(255, bar + 15), 255], i);
        darkBase.set([8, 10, 16, 255], i);
      }
    }
    // Hemispherical glass lens (part 2) over a carved obsidian pedestal block (part 1).
    const rgba = new Uint8Array(count * 4);
    const normalRgba = new Uint8Array(count * 4);
    const depth = new Float32Array(count).fill(Infinity);
    const partIds = new Uint16Array(count);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        const i = p * 4;
        const dx = (x - 32) / 18;
        const dy = (28 - y) / 18; // +Y up
        const r2 = dx * dx + dy * dy;
        if (r2 <= 1) {
          const nz = Math.sqrt(Math.max(0, 1 - r2));
          rgba.set([165, 175, 195, 255], i);
          normalRgba.set([Math.round((dx * 0.5 + 0.5) * 255), Math.round((dy * 0.5 + 0.5) * 255), Math.round((nz * 0.5 + 0.5) * 255), 255], i);
          depth[p] = 6 - nz;
          partIds[p] = 2;
        } else if (y >= 48 && y < 60 && x >= 16 && x < 48) {
          rgba.set([170, 175, 185, 255], i);
          normalRgba.set([128, 128, 255, 255], i);
          depth[p] = 6.2;
          partIds[p] = 1;
        }
      }
    }
    const materials = resolveOpticalSurfaceOverrides({
      1: { materialRef: 'carved_obsidian_stone', tintHex: '202530' },
      2: { materialRef: 'optical_crystal_glass' },
    })!;
    expect(materials.get(2)?.preset).toEqual(OPTICAL_SURFACE_PRESETS.optical_crystal_glass);
    const run = (bg: Uint8Array) => compositeLayerStack({
      width, height, baseRgba: bg,
      layers: [{
        id: 'glass_obj', rgba, blendMode: 'Normal', opacity: 1,
        opticalSurface: { normalRgba, depth, partIds, materials },
      }],
    });
    const litA = run(baseRgba);
    const litB = run(baseRgba);
    const unlit = run(darkBase);
    expect(litA.sha256).toBe(litB.sha256);
    // Center of glass lens visibly transmits the bright backlight bar compared to dark backdrop.
    const mid = (28 * width + 32) * 4;
    expect(litA.rgba[mid] + litA.rgba[mid + 1] + litA.rgba[mid + 2]).toBeGreaterThan(
      unlit.rgba[mid] + unlit.rgba[mid + 1] + unlit.rgba[mid + 2] + 120,
    );
    // Carved obsidian stone plinth (part 1) stays opaque and identical regardless of backdrop bar.
    const stone = (54 * width + 32) * 4;
    expect([...litA.rgba.subarray(stone, stone + 4)]).toEqual([...unlit.rgba.subarray(stone, stone + 4)]);
    expect(litA.rgba[stone]).toBeLessThan(65);
  });
});
