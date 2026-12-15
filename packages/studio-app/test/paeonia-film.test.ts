import { FilmDoc, sha256Hex, validate } from '@sakugra/contracts';
import { evalPerspectiveCamera } from '@sakugra/pixel-renderer';
import { paeoniaBloomOpen } from '../src/film/filmVaultSources.ts';
import { describe, expect, it } from 'vitest';
import {
  buildPaeoniaPlates, buildPaeoniaTenebraeFilmDoc, measurePaeoniaNegativeSpace, renderPaeoniaFrame,
} from '../src/film/paeoniaTenebraeFilm.ts';

const small = { width: 320, height: 180 } as const;

describe('Paeonia Tenebrae', () => {
  it.each(['film', 'wallpaper'] as const)('validates the %s FilmDoc and its decoded plate sources', (mode) => {
    const film = buildPaeoniaTenebraeFilmDoc({ ...small, mode });
    expect(validate(FilmDoc, film)).toEqual([]);
    expect(film.header).toMatchObject({ aspect: '16:9', fps: 60, bpm: 80, durationFrames: 1440 });
    expect(film.lanes.shots).toHaveLength(1);
    expect(film.lanes.edit).toBeUndefined();
    const layers = film.lanes.stage!.layers;
    const ids = layers.map(({ id }) => id);
    const depths = layers.map(({ transform }) => transform.position[2]);
    expect(depths.every((depth, i) => i === 0 || depth > depths[i - 1])).toBe(true);
    const plates = buildPaeoniaPlates(small.width, small.height, { mode });
    for (const layer of layers) {
      if (layer.kind === 'photo_plate' || layer.kind === 'video_plate') {
        expect(plates[layer.id]).toMatchObject({ kind: layer.kind, inputSha256: layer.plate.inputSha256, ai_generated_pixels: 0 });
      }
    }
    expect(ids).toContain('conservatory_dome');
    expect(ids).toContain('conservatory_atmosphere_back');
    expect(ids).toContain('peony_material_underpainting');
    expect(ids).toContain('dawn_light_veil');
    for (const removed of [
      'etched_shadow', 'crystal_dewdrops', 'ink_melt_breath',
      'f32_contour_incision', 'vitrine_fluted_louver', 'cel_burin_arcs', 'plate_vernier',
    ]) {
      expect(ids).not.toContain(removed);
    }
    if (mode === 'wallpaper') {
      expect(layers.some((layer) => layer.kind === 'kinetic_text' || layer.id === 'colophon_seal')).toBe(false);
    }
  });

  it('renders a deterministic F1020 SHA-256 and retains at least 36% negative space', () => {
    const still = renderPaeoniaFrame(1020, small);
    const hash = sha256Hex(still.rgba);
    expect(sha256Hex(renderPaeoniaFrame(1020, small).rgba)).toBe(hash);
    expect(measurePaeoniaNegativeSpace(still).negativeSpacePct).toBeGreaterThanOrEqual(36);
    expect(measurePaeoniaNegativeSpace(still).left36BlackPct).toBeGreaterThanOrEqual(85);
    expect(sha256Hex(renderPaeoniaFrame(1020, { ...small, disableAccents: true }).rgba)).not.toBe(hash);
  });

  it('runs one unbroken dawn camera journey with smooth pre-dawn hush and zero strobe glitches', () => {
    const film = buildPaeoniaTenebraeFilmDoc(small);
    expect(film.lanes.shots.map(({ id, fromFrame, toFrame }) => [id, fromFrame, toFrame])).toEqual([
      ['conservatory_dawn', 0, 1439],
    ]);
    const cam = film.lanes.shots[0].perspectiveCamera!;
    const startCam = evalPerspectiveCamera(cam, 0);
    const peakCam = evalPerspectiveCamera(cam, 1020);
    const endCam = evalPerspectiveCamera(cam, 1439);
    expect(startCam.position[2]).toBeGreaterThan(8.5);
    expect(peakCam.position).not.toEqual(startCam.position);
    expect(endCam.position).not.toEqual(peakCam.position);

    // Bloom stays >= 0.62 throughout so stamens never poke through closed petals.
    const blooms = [0, 540, 975, 989, 1025, 1070, 1260, 1439].map((frame) => paeoniaBloomOpen(frame));
    expect(blooms).toEqual([0.62, 0.72, 0.78, 0.76, 1.02, 1, 1, 0.94]);
    expect(paeoniaBloomOpen(720, true)).toBeCloseTo(1, 6);

    // Smooth temporal continuity across the pre-dawn hush and dawn swell (no blackout or strobe spikes).
    const size = { width: 160, height: 90 };
    const meanLuma = (rgba: Uint8Array) => {
      let sum = 0;
      for (let i = 0; i < rgba.length; i += 4) sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      return sum / (rgba.length / 4);
    };
    const meanAbsDiff = (a: Uint8Array, b: Uint8Array) => {
      let sum = 0;
      for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      return sum / (3 * (a.length / 4));
    };
    let prev = renderPaeoniaFrame(980, size);
    for (let f = 981; f <= 994; f++) {
      const next = renderPaeoniaFrame(f, size);
      expect(next.state.editEvents).toEqual([]);
      expect(meanAbsDiff(prev.rgba, next.rgba), `frame ${f - 1}->${f}`).toBeLessThan(2.0);
      prev = next;
    }
    const hush = renderPaeoniaFrame(984, size);
    const dawn = renderPaeoniaFrame(1020, size);
    expect(hush.rgba[0]).toBe(9);
    expect(dawn.rgba[0]).toBe(9);
    expect(meanLuma(dawn.rgba)).toBeGreaterThan(meanLuma(hush.rgba) * 1.45);
    expect(990 * film.clock.samplesPerFrame).toBe(792_000);
  });

  it('closes the wallpaper loop pixel-for-pixel and breathes at mid-cycle', () => {
    const opts = { ...small, mode: 'wallpaper' } as const;
    const start = renderPaeoniaFrame(0, opts);
    const end = renderPaeoniaFrame(1439, opts);
    expect(end.state.frame).toBe(1439);
    expect(sha256Hex(end.rgba)).toBe(sha256Hex(start.rgba));
    expect(sha256Hex(renderPaeoniaFrame(720, opts).rgba)).not.toBe(sha256Hex(start.rgba));
  });
});

it('keeps the dawn backdrop and underpainting in the base cut and isolates the dawn light veil accent', () => {
  const plates = buildPaeoniaPlates(small.width, small.height, { disableAccents: true });
  expect(Object.keys(plates)).toContain('peony_material_underpainting');
  expect(plates).not.toHaveProperty('dawn_light_veil');
  const dome = plates.conservatory_dome;
  if (dome.kind !== 'video_plate') throw new Error('Expected animated conservatory dome');
  const night = dome.frameAt(120)!;
  const dawn = dome.frameAt(1020)!;
  const pixel = (x: number, y: number) => (y * small.width + x) * 4;
  expect(dawn[pixel(246, 44)]).toBeGreaterThan(night[pixel(246, 44)]);
  expect(dawn[pixel(246, 165)]).toBeGreaterThan(night[pixel(246, 165)]);
  expect(dawn.slice(0, 4)).toEqual(new Uint8Array([9, 9, 12, 255]));
});
