import { STYLE_CARTRIDGES, sha256Hex, type FilmDoc } from '@sakugra/contracts';
import { expect, it, vi } from 'vitest';
import '../src/a01Chrome3d.ts';
import '../src/b10RisographV2.ts';
import {
  applyStyleCartridgeToGbuffer, buildCartridgeSurfaceField, explainCartridgeTexel, type CartridgeGbuffer,
} from '../src/cartridgeBridge.ts';
import { computeThreePointShading, defaultLightRigFromDir, evaluateLightRigAtFrame } from '../src/lightRig.ts';

const lane = {
  key: [
    { frame: 0, position: [-2, 1, 2], target: [-1, 1, 1], colorHex: 'FFFFFF', intensity: 0.8 },
    { frame: 24, position: [1, 0, 1], colorHex: 'FFFFFF', intensity: 0.8 },
  ],
  fill: [
    { frame: 0, position: [0, 0, 1], colorHex: 'FF0000', intensity: 0.4 },
    { frame: 24, position: [0, 0, 1], colorHex: '0000FF', intensity: 0.4 },
  ],
  rim: [
    { frame: 0, position: [1, 0, -1], colorHex: 'FFFFFF', intensity: 0 },
    { frame: 24, position: [1, 0, -1], colorHex: 'FFFFFF', intensity: 1 },
  ],
} satisfies NonNullable<FilmDoc['lanes']['light']>;

function sphere(): CartridgeGbuffer {
  const width = 32, height = 32;
  const diffuseRgba = new Uint8Array(width * height * 4);
  const normalRgba = new Uint8Array(diffuseRgba.length);
  const shadowMask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = (x - 15.5) / 13, ny = (15.5 - y) / 13;
      const z2 = 1 - nx * nx - ny * ny;
      if (z2 <= 0) continue;
      const k = y * width + x;
      diffuseRgba.set([120, 140, 160, 255], k * 4);
      const encode = (n: number) => Math.round((n + 1) * 127.5);
      normalRgba.set([encode(nx), encode(ny), encode(Math.sqrt(z2)), 255], k * 4);
      shadowMask[k] = y < 16 ? 255 : 0;
    }
  }
  return { width, height, diffuseRgba, normalRgba, shadowMask };
}

it('matches the pre-S5 bridge hashes with the light rig omitted', () => {
  const gbuf = sphere();
  const ids = ['dore_engraving', 'sobel_ascii', 'raymarched_pbr_noir', 'art_deco_gilded_sunburst'];
  const hashes = ids.map((id) => sha256Hex(applyStyleCartridgeToGbuffer(id, gbuf).rgba));
  expect(hashes).toEqual([
    '82a0c9300158b2ce5a9dfc46bf553c32f01b7faf8e2b2de4eb91df187f18bf6d',
    '3360be2505422b5d7743a45e4c7eb7e77556e2bee8994a149b72d8ad25141c13',
    'b9cf861b1b61d73c560ac71059e44f88f562e72527376ceed206388eb1a0d5cb',
    'e0db2311c7139215c963893b47158e47a72b368ced01f0d17d8fbf54a0571cd9',
  ]);
});

it('holds endpoints, honors targets, and takes the last of duplicate keys without sorting the lane', () => {
  const duplicate = { ...lane.key[1], intensity: 0.6 };
  const key = [lane.key[1], lane.key[0], duplicate];
  const at = (frame: number) => evaluateLightRigAtFrame({ key, rim: [] }, frame);
  expect(at(-3)).toEqual(at(0));
  expect(at(50)).toEqual(at(24));
  expect(at(0).key?.direction[0]).toBeCloseTo(-Math.SQRT1_2);
  expect(at(12).key?.direction).toEqual([0, 0, 1]);
  expect(at(12).key?.intensity).toBeCloseTo(0.7);
  expect(at(24).key?.intensity).toBe(0.6);
  expect(at(12).rim).toBeUndefined();
  expect(key[0]).toBe(lane.key[1]);
  expect(evaluateLightRigAtFrame(undefined, 12)).toBeUndefined();
  expect(defaultLightRigFromDir([0, 0, 3]).key).toEqual({ direction: [0, 0, 1], color: [1, 1, 1], intensity: 1 });
});

it('moves the key highlight across the normal map and gates the key with G-buffer shadows', () => {
  const gbuf = sphere();
  const at = (frame: number) => buildCartridgeSurfaceField(gbuf, { lightRig: evaluateLightRigAtFrame({ key: lane.key }, frame) });
  const left = 10 * gbuf.width + 7, right = 10 * gbuf.width + 24;
  const contrast = (frame: number) => {
    const { luma } = at(frame);
    return luma[right] - luma[left];
  };
  const samples = [0, 6, 12, 18, 24].map(contrast);
  expect(samples[0]).toBeLessThan(-0.1);
  expect(samples[2]).toBeCloseTo(0);
  expect(samples[4]).toBeGreaterThan(0.1);
  expect(samples).toEqual([...samples].sort((a, b) => a - b));
  const { luma } = at(12);
  expect(luma[10 * gbuf.width + 16]).toBeGreaterThan(luma[21 * gbuf.width + 16]);
});

it('eases the fill tint through shadow and raises the rim on grazing normals', () => {
  const fill = [0, 6, 12, 18, 24].map((frame) => computeThreePointShading([0, 0, 1], 0, evaluateLightRigAtFrame({ fill: lane.fill }, frame)).rgb);
  expect(fill[0]).toEqual([0.4, 0, 0]);
  expect(fill[1][2]).toBeCloseTo(0.0625);
  expect(fill[2]).toEqual([0.2, 0, 0.2]);
  expect(fill[3][2]).toBeCloseTo(0.3375);
  expect(fill[4]).toEqual([0, 0, 0.4]);

  const rim = (frame: number) => evaluateLightRigAtFrame({ rim: lane.rim }, frame);
  const edge = (frame: number) => computeThreePointShading([1, 0, 0], 0, rim(frame)).rim;
  expect(edge(0)).toBe(0);
  expect(edge(12)).toBeCloseTo(edge(24) / 2);
  expect(edge(24)).toBeGreaterThan(computeThreePointShading([-1, 0, 0], 0, rim(24)).rim);
  expect(computeThreePointShading([0, 0, 1], 1, rim(24)).rim).toBe(0);

  const gbuf = sphere();
  const texel = (x: number, y: number, lightRig: ReturnType<typeof rim>) =>
    explainCartridgeTexel('dore_engraving', gbuf, x, y, { lightRig });
  const red = texel(16, 20, evaluateLightRigAtFrame({ fill: lane.fill }, 0));
  const blue = texel(16, 20, evaluateLightRigAtFrame({ fill: lane.fill }, 24));
  expect(red.outputRgba[0] - red.outputRgba[2]).toBeGreaterThan(blue.outputRgba[0] - blue.outputRgba[2]);
  expect(texel(28, 16, rim(24)).outputRgba[0]).toBeGreaterThan(texel(28, 16, rim(0)).outputRgba[0]);
});

it('honors animated rigs with reusable fields, caller buffers, and the native 2x screen pass', () => {
  const gbuf = sphere();
  const lightRig = evaluateLightRigAtFrame(lane, 24);
  const field = buildCartridgeSurfaceField(gbuf);
  const id = 'risograph_2ink';
  const out = new Uint8Array(gbuf.diffuseRgba.length * 4);
  const opts = { ground: true, subpixel2x: true, field, out };
  const baseline = applyStyleCartridgeToGbuffer(id, gbuf, { ...opts, out: undefined });
  const plate = applyStyleCartridgeToGbuffer(id, gbuf, { ...opts, lightRig });
  expect(plate.rgba).toBe(out);
  expect(plate.width).toBe(gbuf.width * 2);
  expect(sha256Hex(plate.rgba)).not.toBe(sha256Hex(baseline.rgba));
  expect(plate.rgba.slice(0, 4)).toEqual(baseline.rgba.slice(0, 4));
  const offset = (32 * plate.width + 32) * 4;
  expect(explainCartridgeTexel(id, gbuf, 16, 16, { ...opts, lightRig }).outputRgba).toEqual([...plate.rgba.slice(offset, offset + 4)]);
  expect(field.lighting).toBeUndefined();

  const chrome = 'cybersigil_chrome';
  const left = applyStyleCartridgeToGbuffer(chrome, gbuf, { audioMod: {}, lightRig: evaluateLightRigAtFrame(lane, 0) });
  buildCartridgeSurfaceField(gbuf, { field, lightRig });
  const right = applyStyleCartridgeToGbuffer(chrome, gbuf, { audioMod: {}, field, lightRig });
  expect(sha256Hex(left.rgba)).not.toBe(sha256Hex(right.rgba));
  expect(right.rgba).toEqual(applyStyleCartridgeToGbuffer(chrome, gbuf, { audioMod: {}, lightRig }).rgba);
  buildCartridgeSurfaceField(gbuf, { field });
  expect(field.lighting).toBeUndefined();
});

it('produces the same animated hashes across two fresh module loads for all 33 cartridges', async () => {
  const run = async () => {
    vi.resetModules();
    const { applyStyleCartridgeToGbuffer: apply } = await import('../src/cartridgeBridge.ts');
    const { evaluateLightRigAtFrame: evaluate } = await import('../src/lightRig.ts');
    const gbuf = sphere();
    return [0, 12, 24].map((frame) => {
      const lightRig = evaluate(lane, frame);
      return STYLE_CARTRIDGES.map(({ id }) => sha256Hex(apply(id, gbuf, { lightRig }).rgba));
    });
  };
  const first = await run();
  expect(first).toEqual(await run());
  expect(first[0]).toHaveLength(33);
  for (const [i, hash] of first[0].entries()) expect(first[2][i], STYLE_CARTRIDGES[i].id).not.toBe(hash);
});

it('keeps the renderer code free of Node imports and host trigonometry', () => {
  const fs = process.getBuiltinModule('fs');
  for (const name of ['lightRig.ts', 'cartridgeBridge.ts']) {
    const source = fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
    expect(source).not.toMatch(/['"]node:|\bMath\s*\.\s*(?:random|sin|cos|atan2)\b/);
  }
});
