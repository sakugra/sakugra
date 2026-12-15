import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { evalStyleCartridgePixel, evalStyleCartridgePixelInto, resolveStyleCartridge, type CartridgeSurfaceSample } from '@sakugra/contracts';
import { applyStyleCartridgeToGbuffer, buildCartridgeSurfaceField, explainCartridgeTexel, type CartridgeGbuffer } from '../src/cartridgeBridge.ts';
import { defaultLightRigFromDir } from '../src/lightRig.ts';

const width = 24, height = 16;
const diffuseRgba = new Uint8Array(width * height * 4).fill(255);
const normalRgba = new Uint8Array(diffuseRgba.length);
const partIds = new Uint8Array(width * height);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const k = y * width + x;
    normalRgba.set([x < width / 2 ? 255 : 0, 128, 128, 255], k * 4);
    partIds[k] = y < height / 2 ? 3 : 4;
  }
}
const g: CartridgeGbuffer = { width, height, diffuseRgba, normalRgba, partIds };
const b09 = 'chiaroscuro_statue';
const right = defaultLightRigFromDir([1, 0, 0]);

const digest = (rgba: Uint8Array) => createHash('sha256').update(rgba).digest('hex');

it('preserves legacy B09 bytes with the dynamic key omitted or disabled', () => {
  const legacy = 'da35f4cb04a180b32b0cdc16e7e112881a6204763762da2e217ea7fc03ad142f';
  const legacyWithRig = '51f2d78c70dc80dfa41947ac49b67dbccc7f82d1a9e7e2911c971acf54807132';
  expect(digest(applyStyleCartridgeToGbuffer(b09, g).rgba)).toBe(legacy);
  expect(digest(applyStyleCartridgeToGbuffer(b09, g, { dynamicKey: true }).rgba)).toBe(legacy);
  for (const dynamicKey of [undefined, false]) {
    expect(digest(applyStyleCartridgeToGbuffer(b09, g, { lightRig: right, dynamicKey }).rgba)).toBe(legacyWithRig);
  }
});

it.each([1, 2])('sweeps the light across petals and stamens at texel scale %i', (texelScale) => {
  const left = defaultLightRigFromDir([-1, 0, 0]);
  const options = { dynamicKey: true, texelScale };
  const rightLit = applyStyleCartridgeToGbuffer(b09, g, { ...options, lightRig: right });
  const leftLit = applyStyleCartridgeToGbuffer(b09, g, { ...options, lightRig: left });
  const pixel = (plate: typeof rightLit, x: number, y: number) => {
    const o = (y * width + x) * 4;
    return Array.from(plate.rgba.subarray(o, o + 4));
  };
  expect(pixel(rightLit, 4, 4)[0] - pixel(leftLit, 4, 4)[0]).toBeGreaterThan(150);
  expect(pixel(leftLit, 19, 4)[0] - pixel(rightLit, 19, 4)[0]).toBeGreaterThan(150);
  expect(pixel(rightLit, 4, 12)).toEqual([242, 189, 63, 255]);
  expect(pixel(leftLit, 4, 12)).toEqual([6, 6, 8, 255]);
  expect(pixel(leftLit, 19, 12)).toEqual([242, 189, 63, 255]);
  expect(explainCartridgeTexel(b09, g, 4, 12, { ...options, lightRig: left }).outputRgba)
    .toEqual(pixel(leftLit, 4, 12));
});

it('clears the key when a surface field is rebuilt without one', () => {
  const field = buildCartridgeSurfaceField(g, { lightRig: right });
  expect(field.lightKeyDir).toEqual([1, 0, 0]);
  const fillOnly = { fill: right.key };
  expect(buildCartridgeSurfaceField(g, { field, lightRig: fillOnly })).toBe(field);
  expect(field.lightKeyDir).toBeUndefined();
  expect(applyStyleCartridgeToGbuffer(b09, g, { field, dynamicKey: true }).rgba)
    .toEqual(applyStyleCartridgeToGbuffer(b09, g, { field }).rgba);
});

it('normalizes key direction and agrees across both kernel entry points', () => {
  const spec = resolveStyleCartridge(b09)!;
  const sample: CartridgeSurfaceSample = {
    x: 2, y: 2, width, height, sdf: -1, nx: 1, ny: 0, nz: 0, luma: 0,
    edgeGx: 0, edgeGy: 0, edgeMag: 0, partId: 4, constructionMask: 0, sparkMask: 0, rimMask: 0,
  };
  const key = { ...sample, lightX: 3, lightY: 4, lightZ: 0 };
  const expected = [185, 145, 50, 255];
  const into = new Uint8Array(4);
  evalStyleCartridgePixelInto(spec, key, into, 0);
  expect([...into]).toEqual(expected);
  expect(evalStyleCartridgePixel(spec, key)).toEqual(expected);
  expect(evalStyleCartridgePixel(spec, { ...key, lightZ: undefined }))
    .toEqual(evalStyleCartridgePixel(spec, sample));
  expect(evalStyleCartridgePixel(spec, { ...key, lightX: 0, lightY: 0 })).toEqual([9, 9, 12, 255]);
});
