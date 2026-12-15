import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildPeonyBouquet, PEONY_PART, rasterizePeonyGbuffer } from '../src/p5/peonyStemKit.ts';
import { renderFilmVaultSource } from '../../studio-app/src/film/filmVaultSources.ts';
import type { FilmFrameState } from '../../studio-app/src/film/filmTimeline.ts';

it('preserves legacy bouquet bytes', () => {
  const g = rasterizePeonyGbuffer(320, 180);
  const hash = createHash('sha256');
  for (const pass of [g.diffuseRgba, g.normalRgba!, g.emissionRgba!, g.partIds, g.depth, g.worldPos, g.worldNormal]) {
    hash.update(new Uint8Array(pass.buffer, pass.byteOffset, pass.byteLength));
  }
  expect(hash.digest('hex')).toBe('a584160320946912ab9a79d30272f6fe26a93c69a894bfb51d05412e72cf712f');
});

const width = 320, height = 180;

function render(castRef: string, frame: number) {
  const state = {
    frame,
    shot: { camera: { position: [-1, 1, 6], target: [-1, 1, 0], fov: 40 } },
  } as FilmFrameState;
  return renderFilmVaultSource(castRef, state, width, height)!;
}

it.each([0, 360, 720, 1080, 1439])('frames the macro bouquet on the right at F%i', (frame) => {
  const macro = render('peony_bouquet_macro', frame);
  const leftWidth = Math.floor(width * 0.36);
  let count = 0, sumX = 0, leftCount = 0;
  for (let k = 0; k < width * height; k++) {
    if (macro.diffuseRgba[k * 4 + 3] === 0) continue;
    const x = k % width;
    count++;
    sumX += x + 0.5;
    if (x < leftWidth) leftCount++;
  }
  expect(sumX / count).toBeGreaterThan(0.56 * width);
  expect(leftCount / (leftWidth * height)).toBeLessThan(0.02);
});

it('loops exactly at F1440 with a small silhouette change across the seam', () => {
  const first = render('peony_bouquet_macro_loop', 0);
  const last = render('peony_bouquet_macro_loop', 1439);
  expect(render('peony_bouquet_macro_loop', 1440)).toEqual(first);
  let changed = 0, covered = 0;
  for (let o = 3; o < first.diffuseRgba.length; o += 4) {
    changed += Number(first.diffuseRgba[o] !== last.diffuseRgba[o]);
    covered += Number(first.diffuseRgba[o] !== 0);
  }
  expect(changed).toBeGreaterThan(0);
  expect(changed / covered).toBeLessThan(0.01);
});

it('flexes only the two outer petal rings', () => {
  const still = buildPeonyBouquet(0.4);
  const breathing = buildPeonyBouquet(0.4, 1);
  const outerParts = new Set<number>([PEONY_PART.CRIMSON, PEONY_PART.CORAL, PEONY_PART.ROSE, PEONY_PART.MAGENTA]);
  expect(breathing.heads).toEqual(still.heads);
  expect(breathing.meshes.map((mesh, k) => mesh.pos.some((x, i) => x !== still.meshes[k].pos[i])))
    .toEqual(still.meshes.map((mesh) => outerParts.has(mesh.part[0])));
});

it('shares geometry between the macro, flat silhouette and facing-weighted stamen mask', () => {
  const frame = 1020;
  const silhouette = render('peony_bouquet_silhouette', frame);
  const stamens = render('peony_bouquet_stamen_mask', frame);
  const macro = render('peony_bouquet_macro', frame);
  for (const plate of [silhouette, stamens]) {
    expect(plate.partIds).toBe(macro.partIds);
    expect(plate.normalRgba).toBe(macro.normalRgba);
    expect(plate.depth).toBe(macro.depth);
  }
  const white = new Uint8Array(width * height * 4);
  const gold = new Uint8Array(white.length);
  let stamenCount = 0;
  for (let k = 0; k < width * height; k++) {
    const o = k * 4;
    if (macro.diffuseRgba[o + 3] > 0) white.fill(255, o, o + 4);
    if (macro.partIds![k] !== PEONY_PART.STAMEN) continue;
    stamenCount++;
    const facing = Math.max(0, macro.normalRgba![o + 2] / 127.5 - 1);
    gold.set([Math.round(255 * facing), Math.round(224 * facing), Math.round(130 * facing), 255], o);
  }
  expect(stamenCount).toBeGreaterThan(0);
  expect(silhouette.diffuseRgba).toEqual(white);
  expect(stamens.diffuseRgba).toEqual(gold);
});

it('builds opt-in smooth 35-petal blossoms and a lathed urn with a separate collar', () => {
  const { meshes } = buildPeonyBouquet(0, 0, 1, { highRes: true, includeUrn: true });
  const petalIds = new Set<number>([
    PEONY_PART.CRIMSON, PEONY_PART.CORAL, PEONY_PART.ROSE, PEONY_PART.MAGENTA, PEONY_PART.IVORY, PEONY_PART.BLUSH,
  ]);
  const petals = meshes.filter((mesh) => petalIds.has(mesh.part[0]));
  expect(petals).toHaveLength(105);
  expect(petals.every(({ idx }) => idx.length === 22 * 14 * 6)).toBe(true);
  const petal = petals[0];
  const normals = Array.from(petal.nrm.slice(0, 45)).map((n) => Math.round(n * 1000));
  expect(new Set(normals).size).toBeGreaterThan(12);
  const stem = meshes.find((mesh) => mesh.part[0] === PEONY_PART.STEM)!;
  expect(stem.idx).toHaveLength(44 * 14 * 6);
  const leaf = meshes.find((mesh) => mesh.part[0] === PEONY_PART.LEAF)!;
  expect(leaf.idx).toHaveLength(30 * 8 * 6);
  const urn = meshes.find((mesh) => mesh.part[0] === PEONY_PART.URN)!;
  const heights = urn.pos.filter((_, i) => i % 3 === 1);
  expect(Math.min(...heights)).toBeCloseTo(-5.2);
  expect(Math.max(...heights)).toBeCloseTo(-3.6);
  expect(meshes.some((mesh) => mesh.part[0] === PEONY_PART.COLLAR)).toBe(true);
  expect(buildPeonyBouquet(0, 0, 1, { highRes: true }).meshes.some((mesh) => mesh.part[0] === PEONY_PART.URN)).toBe(false);
});
