import { FilmDoc, assertValid, hashFilm, sha256Hex } from '@sakugra/contracts';
import { makePlateLayerSourceProvider } from '@sakugra/pixel-renderer';
import { describe, expect, it } from 'vitest';
import { FREEHUB_CLICK_FRAMES } from '../../asset-vault/src/p6/mechanismBeatClock.ts';
import {
  buildFreehubBeatFilmDoc, freehubBeatPixelsPerUnit, freehubBeatPlateSources,
} from '../src/film/freehubBeatFilm.ts';

describe('bicycle freehub beat FilmDoc', () => {
  it.each([
    ['take_a_pixel', 'affine_vertex_wobble'],
    ['take_b_blueprint', 'cad_cutaway'],
  ] as const)('validates %s with one hero and one accent', (mode, hero) => {
    const doc = buildFreehubBeatFilmDoc({ mode });
    assertValid(FilmDoc, doc);
    expect(doc.header).toMatchObject({ durationFrames: 1200, fps: 60, aspect: '9:16' });
    expect(doc.output).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(doc.lanes.shots.map(({ id, fromFrame, toFrame }) => [id, fromFrame, toFrame])).toEqual([
      ['hook-256hz', 0, 119],
      ['slowdown-to-beat', 120, 239],
      ['ratchet-groove-64x', 240, 599],
      ['pedal-torque-lock', 600, 899],
      ['coast-settle', 900, 1199],
    ]);
    expect(doc.lanes.shots.map((shot) => shot.cartridgeId)).toEqual(Array(5).fill(hero));

    const { layers, signalDrivers } = doc.lanes.stage!;
    expect(layers.map(({ id, kind }) => [id, kind])).toEqual([
      ['backdrop_grid', 'photo_plate'],
      ['freehub_internals', 'mesh_cartridge'],
      ['freehub_shell', 'mesh_cartridge'],
      ['cutaway_particles', 'video_plate'],
      ['engineering_hud', 'video_plate'],
    ]);
    expect(layers[1]).toMatchObject({ cartridgeId: hero, subject: { castRef: 'bicycle_freehub_internals' } });
    expect(layers[2]).toMatchObject({ cartridgeId: 'technical_xray_4pass', subject: { castRef: 'bicycle_freehub_shell' } });
    expect(new Set([...doc.lanes.shots, ...layers].flatMap(({ cartridgeId }) => cartridgeId ?? [])))
      .toEqual(new Set([hero, 'technical_xray_4pass']));
    expect(signalDrivers?.map(({ sourceLayerId, targetLayerId, targetParam, gain }) =>
      [sourceLayerId, targetLayerId, targetParam, gain])).toEqual([
      ['ratchet', 'freehub_internals', 'optic_pulse', 0.03],
      ['lock', 'freehub_internals', 'optic_pulse', 0.06],
    ]);
    expect(doc.lanes.sound.impactHitPoints).toEqual([750]);
    expect(JSON.stringify(doc)).not.toMatch(/ffe845|[\u2013\u2014]/iu);
    expect(hashFilm(doc)).toBe(hashFilm(buildFreehubBeatFilmDoc({ mode })));
  });

  it('decodes zero-AI plates at preview resolution with live contact and lock effects', () => {
    const width = 270;
    const height = 480;
    const sources = freehubBeatPlateSources(width, height);
    const provider = makePlateLayerSourceProvider(sources);
    const layers = buildFreehubBeatFilmDoc().lanes.stage!.layers;
    const pixelsPerUnit = freehubBeatPixelsPerUnit(height);
    const click = FREEHUB_CLICK_FRAMES[0];

    for (const id of ['backdrop_grid', 'cutaway_particles', 'engineering_hud'] as const) {
      const layer = layers.find((candidate) => candidate.id === id)!;
      expect(layer).toMatchObject({ plate: { ai_generated_pixels: 0, inputSha256: sources[id].inputSha256 } });
      if (id !== 'backdrop_grid') expect(layer).toMatchObject({ plate: { startFrame: 0 } });
      expect(sources[id]).toMatchObject({ width, height, ai_generated_pixels: 0 });
      for (const frame of id === 'backdrop_grid' ? [0] : [click, 750]) {
        const plate = provider.sourceFor(layer, { frame, pixelsPerUnit })!;
        expect(plate).toMatchObject({ width, height });
        expect(plate.rgba.length).toBe(width * height * 4);
        expect(plate.rgba.some((value, i) => i % 4 === 3 && value > 0)).toBe(true);
        expect(plate.rgba.some((value, i) => i % 4 === 0 && value === 255 &&
          plate.rgba[i + 1] === 232 && plate.rgba[i + 2] === 69)).toBe(false);
      }
    }

    const backdrop = sources.backdrop_grid.rgba;
    expect([...backdrop.slice(0, 4)]).toEqual([10, 13, 20, 255]);
    expect(backdrop.some((value, i) => i % 4 === 0 && value > 10)).toBe(true);

    const clickRgba = sources.cutaway_particles.frameAt(click)!;
    const lockRgba = sources.cutaway_particles.frameAt(750)!;
    expect(clickRgba.some((value, i) => i % 4 === 3 && value > 0 && clickRgba[i - 3] > clickRgba[i - 1])).toBe(true);
    expect(lockRgba.some((value, i) => i % 4 === 3 && value > 0 && lockRgba[i - 3] < lockRgba[i - 1])).toBe(true);
    expect(sha256Hex(sources.cutaway_particles.frameAt(click)!)).toBe(sha256Hex(clickRgba));
    expect(sha256Hex(sources.engineering_hud.frameAt(click)!)).not.toBe(sha256Hex(sources.engineering_hud.frameAt(750)!));
  });
});
