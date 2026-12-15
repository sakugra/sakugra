import { FilmDoc, assertValid, hashFilm, resolveStyleCartridge, sha256Hex } from '@sakugra/contracts';
import { evalPerspectiveCamera, makePlateLayerSourceProvider } from '@sakugra/pixel-renderer';
import { describe, expect, it } from 'vitest';
import {
  DRILL_BACKGROUND, DRILL_SIZE, buildDrillTeardownFilmDoc, drillTeardownPixelsPerUnit, drillTeardownPlateSources,
} from '../src/film/drillTeardownFilm.ts';

const CUTS = [
  ['hook-15360rpm', 0, 149],
  ['sys1-motor', 150, 359],
  ['sys2-planetary-16x', 360, 599],
  ['sys3-clutch-slip', 600, 859],
  ['sys4-chuck-jaws', 860, 999],
  ['sys5-power-18v', 1000, 1139],
  ['hero-settle', 1140, 1199],
];

describe('cordless drill teardown FilmDoc', () => {
  it.each([
    ['take_a_pixel', 'affine_vertex_wobble', 'D17'],
    ['take_b_blueprint', 'cad_cutaway', 'D20'],
  ] as const)('validates %s with one hero and one accent', (mode, hero, code) => {
    const doc = buildDrillTeardownFilmDoc({ mode });
    assertValid(FilmDoc, doc);
    expect(doc.header).toMatchObject({ durationFrames: 1200, fps: 60, aspect: '9:16' });
    expect(doc.output).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(doc.lanes.shots.map(({ id, fromFrame, toFrame }) => [id, fromFrame, toFrame])).toEqual(CUTS);
    expect(doc.lanes.shots.every((shot) => shot.cartridgeId === hero)).toBe(true);
    expect(resolveStyleCartridge(hero)?.shortCode).toMatch(new RegExp(`^${code} `));

    const layers = doc.lanes.stage!.layers;
    const cartridges = new Set([...doc.lanes.shots, ...layers].flatMap(({ cartridgeId }) => cartridgeId ?? []));
    expect(cartridges).toEqual(new Set([hero, 'technical_xray_4pass']));
    expect(JSON.stringify(doc).toLowerCase()).not.toContain('ffe845');
    const callouts = layers.filter((layer) => layer.kind === 'kinetic_text');
    expect(callouts.map(({ fromFrame, toFrame }) => [fromFrame, toFrame])).toEqual([
      [0, 149], [150, 359], [360, 599], [600, 749], [750, 859], [860, 999], [1000, 1139], [1140, 1199],
    ]);
    for (const { text } of callouts) expect(text).not.toMatch(/[\u2013\u2014]/u);

    for (const shot of doc.lanes.shots) {
      const camera = shot.perspectiveCamera!;
      const landing = evalPerspectiveCamera(camera, shot.toFrame - 3);
      for (let frame = shot.toFrame - 2; frame <= shot.toFrame; frame++) {
        expect(evalPerspectiveCamera(camera, frame)).toEqual(landing);
      }
    }
    expect(doc.lanes.sound.impactHitPoints).toContain(750);
    expect(hashFilm(doc)).toBe(hashFilm(buildDrillTeardownFilmDoc({ mode })));
  });

  it('pins a full-resolution zero-AI blueprint grid to its actual raster digest', () => {
    const doc = buildDrillTeardownFilmDoc();
    const plate = doc.lanes.stage!.layers.find((layer) => layer.id === 'backdrop_grid')!;
    expect(plate.kind).toBe('photo_plate');
    const sources = drillTeardownPlateSources();
    const grid = sources.backdrop_grid;
    expect(grid).toMatchObject({ ...DRILL_SIZE, kind: 'photo_plate', ai_generated_pixels: 0 });
    expect(grid.rgba.length).toBe(DRILL_SIZE.width * DRILL_SIZE.height * 4);
    expect(grid.inputSha256).toBe(sha256Hex(grid.rgba));
    const pixelsPerUnit = drillTeardownPixelsPerUnit(DRILL_SIZE.height);
    expect(makePlateLayerSourceProvider(sources).sourceFor(plate, { frame: 0, pixelsPerUnit })).toBeDefined();

    const slate = Number.parseInt(DRILL_BACKGROUND, 16);
    const pixelCount = grid.width * grid.height;
    let darkPixels = 0;
    for (let offset = 0; offset < grid.rgba.length; offset += 4) {
      const rgb = (grid.rgba[offset] << 16) | (grid.rgba[offset + 1] << 8) | grid.rgba[offset + 2];
      if (rgb === slate && grid.rgba[offset + 3] === 255) darkPixels++;
    }
    expect(darkPixels / pixelCount).toBeGreaterThanOrEqual(0.22);
    expect(darkPixels).toBeLessThan(pixelCount);
  });
});
