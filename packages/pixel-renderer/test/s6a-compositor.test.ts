import { describe, expect, it } from 'vitest';
import { BLEND_MODES, type BlendMode, type LayerMaskSpec } from '@sakugra/contracts';
import {
  applyAtomicOperator, applyOperatorChain, blendRgbaLayer, compositeLayerStack, computeLayerMask,
  type CompositeLayerStackOptions, type LayerChannelMap,
} from '../src/compositor/layerCompositor.ts';

const bytes = (...values: number[]): Uint8Array => Uint8Array.of(...values);
const rgba = (...pixels: readonly (readonly number[])[]): Uint8Array => Uint8Array.from(pixels.flat());
const gray = (value: number, alpha = 255) => [value, value, value, alpha];
const grayRow = (...values: number[]) => rgba(...values.map((value) => gray(value)));
const getPixel = (data: Uint8Array, x: number, y = 0, width = 1) => data.slice((y * width + x) * 4, (y * width + x + 1) * 4);
const emptyChannels: LayerChannelMap = new Map();

describe('blend modes', () => {
  const expected: Record<BlendMode, readonly number[]> = {
    Normal: [204, 102, 51], Multiply: [41, 61, 41], Screen: [214, 194, 214], Add: [255, 255, 255],
    Overlay: [82, 133, 173], SoftLight: [89, 141, 180], Difference: [153, 51, 153], Lighten: [204, 153, 204],
  };

  it.each(BLEND_MODES)('%s blends opaque channels exactly', (mode) => {
    const dst = bytes(51, 153, 204, 255);
    const src = bytes(204, 102, 51, 255);
    expect(blendRgbaLayer(dst, src, 1, 1, mode, 1)).toBe(dst);
    expect(dst).toEqual(bytes(...expected[mode], 255));
    expect(src).toEqual(bytes(204, 102, 51, 255));
  });

  it('handles unsaturated Add and the square-root branch of SoftLight', () => {
    expect(blendRgbaLayer(bytes(25, 75, 250, 255), bytes(15, 125, 10, 255), 1, 1, 'Add', 1))
      .toEqual(bytes(40, 200, 255, 255));
    expect(blendRgbaLayer(bytes(153, 153, 153, 255), bytes(204, 204, 204, 255), 1, 1, 'SoftLight', 1))
      .toEqual(grayRow(180));
  });

  it('blends only in the alpha overlap and multiplies source alpha by mask and opacity', () => {
    const dst = rgba([50, 100, 200, 128], [1, 2, 3, 0], [5, 6, 7, 255]);
    const src = rgba([250, 200, 100, 128], [100, 200, 250, 255], [255, 255, 255, 255]);
    blendRgbaLayer(dst, src, 3, 1, 'Multiply', 0.5, bytes(128, 255, 0));
    expect(dst).toEqual(rgba([72, 109, 175, 144], [100, 200, 250, 128], [5, 6, 7, 255]));
  });

  it('rounds exact half bytes up after blending', () => {
    expect(blendRgbaLayer(grayRow(0), grayRow(1), 1, 1, 'Screen', 0.5)).toEqual(grayRow(1));
    expect(blendRgbaLayer(grayRow(1), grayRow(65), 1, 1, 'Add', 0.5)).toEqual(grayRow(34));
    expect(blendRgbaLayer(grayRow(2), grayRow(69), 1, 1, 'Difference', 0.5)).toEqual(grayRow(35));
    expect(blendRgbaLayer(rgba(gray(240, 170)), rgba(gray(9, 51)), 1, 1, 'Normal', 1, bytes(222)))
      .toEqual(rgba(gray(185, 185)));
  });
});

describe('layer masks', () => {
  const channels: LayerChannelMap = new Map([['track', {
    rgba: rgba(gray(255, 0), gray(128, 128), gray(255), [255, 0, 0, 255]),
    alpha: bytes(0, 128, 255, 255), luma: bytes(255, 128, 255, 54),
  }]]);
  const trackCases = [
    ['alpha', [0, 128, 255, 255]], ['alpha_inverted', [255, 127, 0, 0]],
    ['luma', [0, 64, 255, 54]], ['luma_inverted', [255, 191, 0, 201]],
  ] as const;

  it.each(trackCases)('%s reads its track and applies explicit inversion once', (kind, values) => {
    const spec: LayerMaskSpec = { kind, sourceLayerId: 'track' };
    expect(computeLayerMask(spec, 4, 1, channels)).toEqual(bytes(...values));
    expect(computeLayerMask({ ...spec, invert: true }, 4, 1, channels)).toEqual(bytes(...values.map((x) => 255 - x)));
  });

  it('feathers a track matte in pixel space before inversion', () => {
    const out = computeLayerMask({ kind: 'alpha_inverted', sourceLayerId: 'track', featherPx: 1 }, 4, 1, channels);
    expect(out).toEqual(bytes(240, 127, 14, 0));
  });

  it('rasterizes even-odd vector cutouts at pixel centers with a centered feather', () => {
    const spec: LayerMaskSpec = {
      kind: 'vector_cutout', points: [[0, 0], [0.5, 0], [0.5, 0.8], [1, 0.8], [1, 1], [0, 1]],
    };
    const hard = computeLayerMask(spec, 5, 5, emptyChannels);
    const feathered = computeLayerMask({ ...spec, featherPx: 2 }, 5, 5, emptyChannels);
    expect(hard.slice(10, 15)).toEqual(bytes(255, 255, 255, 0, 0));
    expect(hard.slice(20, 25)).toEqual(bytes(255, 255, 255, 255, 255));
    expect(feathered.slice(11, 15)).toEqual(bytes(255, 128, 0, 0));
  });

  it('cuts a radial starburst with tips, valleys, and an invertible feather', () => {
    const spec: LayerMaskSpec = { kind: 'starburst_cutout', rays: 4, innerRadius: 0.22, outerRadius: 0.5 };
    const hard = computeLayerMask(spec, 9, 9, emptyChannels);
    const feather = computeLayerMask({ ...spec, featherPx: 2 }, 9, 9, emptyChannels);
    expect(hard[4 * 9 + 4]).toBe(255);
    expect(hard[4]).toBe(255);
    expect(hard[4 * 9 + 8]).toBe(255);
    expect(hard[9 + 7]).toBe(0);
    expect(feather[4]).toBeGreaterThan(128);
    expect(feather[4]).toBeLessThan(255);
    expect(computeLayerMask({ ...spec, featherPx: 2, invert: true }, 9, 9, emptyChannels))
      .toEqual(feather.map((value) => 255 - value));
  });
});

describe('atomic operators', () => {
  it('GaussianBlur uses a separable Gaussian and keeps transparent RGB out of the result', () => {
    const impulse = rgba(...Array.from({ length: 25 }, (_, p) => gray(p === 12 ? 255 : 0)));
    const blur = applyAtomicOperator(impulse, 5, 5, { op: 'GaussianBlur', radiusPx: 2 });
    expect(getPixel(blur, 2, 2, 5)).toEqual(grayRow(41));
    expect(getPixel(blur, 2, 1, 5)).toEqual(grayRow(27));
    expect(getPixel(blur, 1, 2, 5)).toEqual(grayRow(27));
    expect(getPixel(blur, 1, 1, 5)).toEqual(grayRow(17));
    expect(applyAtomicOperator(rgba([255, 0, 0, 0], [0, 0, 255, 255]), 2, 1, { op: 'GaussianBlur', radiusPx: 1 }))
      .toEqual(rgba([0, 0, 255, 30], [0, 0, 255, 225]));
  });

  it('Threshold applies ink, paper and the softness ramp while preserving alpha', () => {
    const input = rgba(gray(0), gray(128, 171), gray(255));
    const op = { op: 'Threshold', cutoff: 128 / 255, inkHex: '112233', paperHex: 'ddccbb' } as const;
    expect(applyAtomicOperator(input, 3, 1, { ...op, softness: 0.2 }))
      .toEqual(rgba([17, 34, 51, 255], gray(119, 171), [221, 204, 187, 255]));
    expect(getPixel(applyAtomicOperator(input, 3, 1, op), 1)).toEqual(bytes(221, 204, 187, 171));
  });

  it('GaussianBlur followed by Threshold rounds the ink corners', () => {
    const input = rgba(...Array.from({ length: 49 }, (_, p) => {
      const x = p % 7;
      const y = Math.floor(p / 7);
      return gray(x >= 2 && x <= 4 && y >= 2 && y <= 4 ? 0 : 255);
    }));
    const rounded = applyOperatorChain(input, 7, 7, [{ op: 'GaussianBlur', radiusPx: 2 }, { op: 'Threshold', cutoff: 0.5 }]);
    expect(getPixel(rounded, 2, 2, 7)).toEqual(grayRow(255));
    expect(getPixel(rounded, 3, 2, 7)).toEqual(grayRow(0));
    expect(getPixel(rounded, 3, 3, 7)).toEqual(grayRow(0));
    expect(getPixel(input, 2, 2, 7)).toEqual(grayRow(0));
  });

  it('FindEdges locates a Sobel step and inverts its ink coverage', () => {
    const input = grayRow(0, 0, 255, 255);
    const op = { op: 'FindEdges', strength: 1, inkHex: '123456' } as const;
    const ink = [18, 52, 86, 255];
    expect(applyAtomicOperator(input, 4, 1, op)).toEqual(rgba(gray(255), ink, ink, gray(255)));
    expect(applyAtomicOperator(input, 4, 1, { ...op, invert: true })).toEqual(rgba(ink, gray(255), gray(255), ink));
  });

  it('GradientMap interpolates a thermal ramp and supports hard transitions at repeated stops', () => {
    const input = rgba(gray(0), gray(64), gray(128, 100), gray(192), gray(255));
    const stops = [{ pos: 0, hex: '000000' }, { pos: 0.5, hex: 'ff0000' }, { pos: 1, hex: 'ffffff' }];
    expect(applyAtomicOperator(input, 5, 1, { op: 'GradientMap', stops }))
      .toEqual(rgba(gray(0), [128, 0, 0, 255], [255, 1, 1, 100], [255, 129, 129, 255], gray(255)));
    const jump = { pos: 128 / 255, hex: 'ffffff' };
    expect(applyAtomicOperator(grayRow(127, 128), 2, 1, {
      op: 'GradientMap', stops: [{ ...jump, hex: '000000' }, jump],
    })).toEqual(grayRow(0, 255));
  });

  it('LuminanceDisplace uses a processed sibling and interpolates X displacement', () => {
    const result = compositeLayerStack({ width: 3, height: 1, layers: [
      { id: 'image', rgba: grayRow(0, 100, 200), opacity: 1, blendMode: 'Normal', operators: [
        { op: 'LuminanceDisplace', sourceLayerId: 'driver', axis: 'x', maxOffsetPx: 0.5 },
      ] },
      { id: 'driver', rgba: grayRow(200, 0, 200), opacity: 0, visible: false, blendMode: 'Normal', operators: [
        { op: 'Threshold', cutoff: 0.5 },
      ] },
    ] });
    expect(result.rgba).toEqual(grayRow(50, 50, 200));
    expect(result.layerChannels.get('driver')?.luma).toEqual(bytes(255, 0, 255));
  });

  it('LuminanceDisplace supports Y and XY axes with self luma at the frame edges', () => {
    const input = grayRow(255, 20, 200, 10);
    const op = { op: 'LuminanceDisplace', maxOffsetPx: 1 } as const;
    expect(getPixel(applyAtomicOperator(input, 2, 2, { ...op, axis: 'y' }), 0)).toEqual(grayRow(200));
    expect(getPixel(applyAtomicOperator(input, 2, 2, op), 0)).toEqual(grayRow(10));
  });

  it('SelectiveBloom adds thresholded light locally and spills from a hidden source onto the base', () => {
    const glints = grayRow(0, 255, 0, 192, 0);
    const op = { op: 'SelectiveBloom', threshold: 0.8, radiusPx: 1, intensity: 1 } as const;
    expect(applyAtomicOperator(glints, 5, 1, op)).toEqual(grayRow(30, 255, 27, 192, 0));
    const baseRgba = rgba(...Array.from({ length: 5 }, () => [10, 20, 30, 255]));
    const result = compositeLayerStack({ width: 5, height: 1, baseRgba, layers: [
      { id: 'glints', rgba: glints, opacity: 1, blendMode: 'Normal', visible: false },
      { id: 'bloom', rgba: new Uint8Array(20), opacity: 1, blendMode: 'Add', operators: [{ ...op, sourceLayerId: 'glints' }] },
    ] });
    expect(getPixel(result.rgba, 0)).toEqual(bytes(39, 48, 56, 255));
    expect(getPixel(result.rgba, 4)).toEqual(bytes(10, 20, 30, 255));
    expect(result.layerChannels.get('bloom')?.alpha).toEqual(bytes(30, 201, 27, 0, 0));
  });

  it.each([1, 2] as const)('VerticalCRTColumns repeats tinted RGB columns at pitch %d', (pitchPx) => {
    const width = 3 * pitchPx;
    const input = rgba(...Array.from({ length: width * 2 }, () => [120, 90, 60, 180]));
    const output = applyAtomicOperator(input, width, 2, {
      op: 'VerticalCRTColumns', pitchPx, strength: 0.5, phosphorTint: 'ff80ff',
    });
    const colors = [[120, 45, 30, 180], [60, 68, 30, 180], [60, 45, 60, 180]];
    const row = colors.flatMap((pixel) => Array.from({ length: pitchPx }, () => pixel));
    expect(output).toEqual(rgba(...row, ...row));
  });

  it('AnamorphicFlare creates tinted horizontal streaks from highlights', () => {
    const input = rgba(...Array.from({ length: 21 }, (_, p) => gray(p === 10 ? 255 : 0)));
    const output = applyAtomicOperator(input, 7, 3, {
      op: 'AnamorphicFlare', threshold: 1, streakLengthPx: 3, intensity: 0.75, tintHex: '804020',
    });
    expect(getPixel(output, 2, 1, 7)).toEqual(bytes(64, 32, 16, 255));
    expect(getPixel(output, 5, 1, 7)).toEqual(bytes(32, 16, 8, 255));
    expect(getPixel(output, 0, 1, 7)).toEqual(grayRow(0));
    expect(getPixel(output, 3, 0, 7)).toEqual(grayRow(0));
  });

  it('AnamorphicFlare tracks the alpha-weighted centroid of even a dark sibling', () => {
    const width = 7;
    const height = 3;
    const result = compositeLayerStack({ width, height, layers: [
      { id: 'flare', rgba: grayRow(...new Array<number>(21).fill(0)), opacity: 1, blendMode: 'Normal', operators: [
        { op: 'AnamorphicFlare', threshold: 1, streakLengthPx: 2, intensity: 1, tintHex: '804020', trackLayerId: 'track' },
      ] },
      { id: 'track', rgba: rgba(...Array.from({ length: 21 }, (_, p) => gray(0, p === 15 ? 255 : p === 19 ? 85 : 0))),
        opacity: 0, visible: false, blendMode: 'Normal' },
    ] });
    expect(getPixel(result.rgba, 2, 2, width)).toEqual(bytes(128, 64, 32, 255));
    expect(getPixel(result.rgba, 3, 2, width)).toEqual(bytes(64, 32, 16, 255));
    expect(getPixel(result.rgba, 2, 1, width)).toEqual(grayRow(0));
  });

  it('HalftoneDotGrid paints round dots, preserves alpha, and rotates the screening angle', () => {
    const input = rgba(...Array.from({ length: 16 }, () => gray(128, 200)));
    const op = { op: 'HalftoneDotGrid', angleDeg: 0, cellPx: 4, inkHex: '112233', paperHex: 'f7f3ea' } as const;
    const dot = bytes(17, 34, 51, 200);
    const paper = bytes(247, 243, 234, 200);
    const output = applyAtomicOperator(input, 4, 4, op);
    expect(getPixel(output, 0, 0, 4)).toEqual(paper);
    expect(getPixel(output, 1, 1, 4)).toEqual(dot);
    expect(getPixel(output, 2, 2, 4)).toEqual(dot);
    expect(getPixel(output, 3, 3, 4)).toEqual(paper);
    const rotated = applyAtomicOperator(input, 4, 4, { ...op, angleDeg: 45 });
    expect(getPixel(rotated, 1, 1, 4)).toEqual(paper);
    expect(getPixel(rotated, 0, 2, 4)).toEqual(dot);
    expect(applyAtomicOperator(grayRow(0, 255), 2, 1, { ...op, angleDeg: 37 }))
      .toEqual(rgba([17, 34, 51, 255], [247, 243, 234, 255]));
  });
});

describe('layer stack', () => {
  it('knocks a hidden silhouette out of a color slab with bit-exact bytes and SHA-256', () => {
    const baseRgba = rgba(...Array.from({ length: 4 }, () => [10, 20, 30, 255]));
    const slab = rgba(...Array.from({ length: 4 }, () => [210, 100, 50, 255]));
    const options: CompositeLayerStackOptions = { width: 4, height: 1, baseRgba, layers: [
      { id: 'slab', rgba: slab, opacity: 0.5, blendMode: 'Normal', mask: { kind: 'alpha_inverted', sourceLayerId: 'type' } },
      { id: 'screen', rgba: rgba(gray(0, 0), gray(0, 0), gray(255), gray(0, 0)), opacity: 0.5, blendMode: 'Screen',
        operators: [{ op: 'GradientMap', stops: [{ pos: 0, hex: '000000' }, { pos: 1, hex: '00ff80' }] }] },
      { id: 'type', rgba: rgba(gray(255), gray(255, 128), gray(255, 0), gray(255, 0)), opacity: 0, blendMode: 'Normal', visible: false },
    ] };
    const first = compositeLayerStack(options);
    const second = compositeLayerStack(options);
    expect(first.rgba).toEqual(rgba([10, 20, 30, 255], [60, 40, 35, 255], [110, 158, 94, 255], [110, 60, 40, 255]));
    expect(first.sha256).toBe('bdec89e8afbbc34c57e72b7c090a8b1dba360d590d3734b515b1abbeb2cc2f11');
    expect(second).toEqual(first);
    expect(first.layerChannels.get('slab')?.alpha).toEqual(bytes(0, 127, 255, 255));
    expect(getPixel(slab, 0)).toEqual(bytes(210, 100, 50, 255));
    expect(getPixel(baseRgba, 2)).toEqual(bytes(10, 20, 30, 255));
  });

  it('rejects duplicate ids, missing references, cycles, and invalid buffer sizes', () => {
    const a = { id: 'a', rgba: grayRow(255), blendMode: 'Normal', opacity: 1 } as const;
    const b = { ...a, id: 'b', mask: { kind: 'alpha', sourceLayerId: 'a' } } as const;
    const frame = { width: 1, height: 1 };
    expect(() => compositeLayerStack({ ...frame, layers: [a, a] })).toThrow('Duplicate compositor layer a');
    expect(() => compositeLayerStack({ ...frame, layers: [b] })).toThrow('Unknown compositor layer a');
    expect(() => compositeLayerStack({ ...frame, layers: [{ ...a, mask: { kind: 'alpha', sourceLayerId: 'b' } }, b] }))
      .toThrow('Compositor layer dependency cycle: a -> b -> a');
    expect(() => compositeLayerStack({ ...frame, layers: [{ ...a, rgba: bytes(0, 0, 0) }] })).toThrow('expected 4');
  });

  it('keeps every compositor module clear of Node built-ins and non-deterministic Math calls', async () => {
    const files = await Promise.all([
      import('../src/compositor/atomicOperators.ts?raw' as string),
      import('../src/compositor/blendModes.ts?raw' as string),
      import('../src/compositor/layerCompositor.ts?raw' as string),
      import('../src/compositor/layerMasks.ts?raw' as string),
      import('../src/compositor/rasterMath.ts?raw' as string),
    ]);
    for (const { default: source } of files) {
      expect(source).toMatch(/^import /m);
      expect(source).not.toMatch(/['"]node:/);
      expect(source).not.toMatch(/\bMath\s*\.\s*(?:random|sin|cos|tan|asin|acos|atan2?|exp|log|pow|hypot)\s*\(/);
    }
  });
});

describe('opt-in per-pixel depth sort', () => {
  // Pixel 0: red layer is NEARER than the blue layer. Pixel 1: red is FARTHER than blue.
  const red = rgba([255, 0, 0, 255], [255, 0, 0, 255]);
  const blue = rgba([0, 0, 255, 255], [0, 0, 255, 255]);
  const stack = (depthSort?: boolean, withDepth = true): CompositeLayerStackOptions => ({
    width: 2, height: 1, depthSort,
    layers: [
      { id: 'front', rgba: red, blendMode: 'Normal', opacity: 1, depth: withDepth ? Float32Array.of(1, 5) : undefined },
      { id: 'back', rgba: blue, blendMode: 'Normal', opacity: 1, depth: withDepth ? Float32Array.of(3, 3) : undefined },
    ],
  });

  it('is byte-identical to the plain stack unless depthSort is true', () => {
    const plain = compositeLayerStack(stack(undefined, false)).sha256;
    expect(compositeLayerStack(stack()).sha256).toBe(plain);
    expect(compositeLayerStack(stack(false)).sha256).toBe(plain);
  });

  it('lets a nearer layer occlude a later back layer, only where it is nearer', () => {
    const result = compositeLayerStack(stack(true));
    expect([...getPixel(result.rgba, 0, 0, 2)]).toEqual([255, 0, 0, 255]);
    expect([...getPixel(result.rgba, 1, 0, 2)]).toEqual([0, 0, 255, 255]);
  });

  it('attenuates a back layer by 1 - frontCoverage for partial front opacity', () => {
    const halfFront = rgba([200, 0, 0, 255]);
    const fullBack = rgba([0, 0, 200, 255]);
    const plain = compositeLayerStack({
      width: 1, height: 1, depthSort: false,
      layers: [
        { id: 'front', rgba: halfFront, blendMode: 'Normal', opacity: 0.5, depth: Float32Array.of(1) },
        { id: 'back', rgba: fullBack, blendMode: 'Normal', opacity: 1, depth: Float32Array.of(3) },
      ],
    });
    const sorted = compositeLayerStack({
      width: 1, height: 1, depthSort: true,
      layers: [
        { id: 'front', rgba: halfFront, blendMode: 'Normal', opacity: 0.5, depth: Float32Array.of(1) },
        { id: 'back', rgba: fullBack, blendMode: 'Normal', opacity: 1, depth: Float32Array.of(3) },
      ],
    });
    expect([...getPixel(plain.rgba, 0, 0, 1)]).toEqual([0, 0, 200, 255]);
    const px = [...getPixel(sorted.rgba, 0, 0, 1)];
    expect(px[0]).toBeGreaterThan(0);
    expect(px[2]).toBeLessThan(200);
  });
});
