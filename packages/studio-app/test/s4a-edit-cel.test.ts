import { describe, expect, it } from 'vitest';
import {
  encodePng, FILM_SCHEMA_VERSION, SAMPLE_RATE, SAMPLES_PER_FRAME, sha256Hex, VIDEO_FPS, verifyProvenanceReceipt,
  type CelOverlaySpec, type EditEventSpec, type FilmDoc, type StageLayerSpec,
} from '@sakugra/contracts';
import { celFrameIndex, compositeCelOverFrame, renderCelOverlayFrame } from '../src/film/celOverlayLane.ts';
import { renderFilmDocTimeline, type FilmEditRunnerOptions } from '../src/film/filmEditRunner.ts';
import { FilmShotCache, hashFilmShot } from '../src/film/filmMerkleCache.ts';
import {
  FILM_INK, FILM_PAPER, renderFilmShotStyleCut, resolveFilmFrameState, type FilmFramePasses,
} from '../src/film/filmTimeline.ts';
import { renderReceiptCardFrame } from '../src/film/receiptCardRender.ts';
import { renderShotPeelFrame } from '../src/film/shotPeel.ts';
import { applyVisualSilenceEvents } from '../src/film/visualSilence.ts';

function filmWith(shotCount = 12, shotLength = 5): FilmDoc {
  return {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'edit_lane', title: 'Edit Lane', fps: VIDEO_FPS, aspect: '1:1', durationFrames: shotCount * shotLength },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: Array.from({ length: shotCount }, (_, i) => ({
        id: `shot_${i + 1}`, fromFrame: i * shotLength, toFrame: (i + 1) * shotLength - 1,
        camera: { id: 'fixed', name: 'Fixed', position: [0, 0, 4], target: [0, 0, 0], fov: 40, rollDeg: 0, handheldShake: 0 },
        cartridgeId: 'dore_engraving', transition: 'HARD_CUT',
      })),
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
    },
  };
}

function plate(width: number, height: number, color: readonly number[]): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set(color, i);
  return rgba;
}

function movingPasses(width: number, height: number, frame: number): FilmFramePasses {
  const n = width * height;
  const baseToneRgba = plate(width, height, [170, 135, 95, 255]);
  const shadowMask = new Uint8Array(n).fill(180);
  for (let y = 0; y < height; y++) {
    const x = (frame + y) % width;
    baseToneRgba.set([238, 87, 54, 255], (y * width + x) * 4);
    shadowMask[y * width + x] = 80;
  }
  return {
    width, height, baseToneRgba, shadowMask,
    normalRgba: plate(width, height, [128, 128, 255, 255]),
    partIds: new Uint16Array(n).fill(1),
  };
}

function slab(id: string, fromFrame: number, toFrame: number): StageLayerSpec {
  return { kind: 'solid_slab', id, fromFrame, toFrame, zIndex: 0, transform: { position: [0, 0, 0] },
    colorHex: '141311', width: 1, height: 1 };
}

function celLayer(id: string, cel: CelOverlaySpec, fromFrame = 0, toFrame?: number): StageLayerSpec {
  return { kind: 'cel_overlay', id, zIndex: 1, transform: { position: [0, 0, 0] }, fromFrame, toFrame, cel };
}

function dirtyShots(before: FilmDoc, after: FilmDoc): number[] {
  return before.lanes.shots.flatMap((_, index) =>
    hashFilmShot(before, index, 64, 64) === hashFilmShot(after, index, 64, 64) ? [] : [index]);
}

describe('S4a per-shot Merkle cache', () => {
  it('rerenders shot 5 of 12, reuses the other 11 byte-for-byte, and leaves the closing card intact', () => {
    const film = filmWith();
    film.lanes.shots[11].receiptCard = { fromFrame: 59, toFrame: 59 };
    const cache = new FilmShotCache();
    const sourceCalls: number[] = [];
    const opts: FilmEditRunnerOptions = {
      width: 64, height: 64, cache,
      sourceForFrame: ({ shotIndex, frame }) => {
        sourceCalls.push(shotIndex);
        return { passes: movingPasses(64, 64, frame) };
      },
    };
    const cold = renderFilmDocTimeline(film, opts);
    expect(cold.cacheStats).toEqual({ hits: 0, misses: 12 });
    expect(sourceCalls).toHaveLength(60);

    const edited = structuredClone(film);
    edited.lanes.shots[4].cartridgeId = 'carved_linocut';
    const cleanHashes = cold.shots.map(({ shotHash }) => shotHash);
    sourceCalls.length = 0;
    const warm = renderFilmDocTimeline(edited, opts);
    expect(warm.cacheStats).toEqual({ hits: 11, misses: 1 });
    expect(cache.stats).toEqual({ hits: 11, misses: 13 });
    expect(sourceCalls).toEqual([4, 4, 4, 4, 4]);
    expect(warm.shots.flatMap((shot, i) => shot.cacheHit ? [] : [i])).toEqual([4]);
    expect(warm.shots[4].shotHash).not.toBe(cleanHashes[4]);
    for (const [frame, rgba] of cold.frames.entries()) {
      if (frame < 20 || frame >= 25) expect(warm.frames[frame]).toEqual(rgba);
    }
    expect(warm.frameSha256.slice(20, 25)).not.toEqual(cold.frameSha256.slice(20, 25));
  });

  it('hashes inclusive edit and stage overlaps, static surface, and bounding light keys canonically', () => {
    const film = filmWith();
    film.lanes.stage = { layers: [slab('local', 10, 14)] };
    film.lanes.edit = { events: [{ kind: 'blackout_punch', fromFrame: 4, durationFrames: 2 }] };
    film.lanes.light = { key: [0, 9, 14, 19, 59].map((frame) =>
      ({ frame, position: [1, 2, 3], colorHex: 'f7f3ea', intensity: 1 })) };
    const edited = structuredClone(film);
    edited.lanes.edit!.events![0] = { kind: 'blackout_punch', fromFrame: 4, durationFrames: 2, colorHex: '141311' };
    expect(dirtyShots(film, edited)).toEqual([0, 1]);
    edited.lanes.stage!.layers[0].zIndex = 2;
    expect(dirtyShots(film, edited)).toEqual([0, 1, 2]);

    const relit = structuredClone(film);
    relit.lanes.light!.key![2].intensity = 2;
    // Frame 14 bounds interpolation before and after the key, stopping at the exact frame-19 key.
    expect(dirtyShots(film, relit)).toEqual([2, 3]);
    const reordered = structuredClone(film);
    reordered.lanes.light!.key![2] = { intensity: 1, colorHex: 'f7f3ea', position: [1, 2, 3], frame: 14 };
    expect(dirtyShots(film, reordered)).toEqual([]);
    reordered.lanes.surface['3'] = { tintHex: 'd6361f' };
    expect(dirtyShots(film, reordered)).toHaveLength(12);
    expect(hashFilmShot(film, 0, 64, 65)).not.toEqual(hashFilmShot(film, 0, 64, 64));
  });

  it('includes the outgoing cartridge for datamosh and stage dependencies referenced by a hold', () => {
    const film = filmWith(4);
    film.lanes.shots[1].transition = 'DATAMOSH_BLEED';
    film.lanes.stage = { layers: [slab('raw', 0, 4), slab('styled', 5, 9)] };
    film.lanes.edit = { events: [{
      kind: 'ab_contrast_hold', fromFrame: 10, splitFrame: 15, toFrame: 19, rawLayerId: 'raw', styledLayerId: 'styled',
    }] };
    const edited = structuredClone(film);
    edited.lanes.shots[0].cartridgeId = 'carved_linocut';
    expect(dirtyShots(film, edited)).toEqual([0, 1]);
    edited.lanes.stage!.layers[0].zIndex = 3;
    expect(dirtyShots(film, edited)).toEqual([0, 1, 2]);
  });

  it('snapshots frames on both sides of the in-memory cache', () => {
    const cache = new FilmShotCache();
    const frame = Uint8Array.of(42);
    expect(cache.getShotFrames('cold')).toBeUndefined();
    cache.setShotFrames('hot', [frame]);
    frame[0] = 13;
    cache.getShotFrames('hot')![0][0] = 17;
    expect(cache.getShotFrames('hot')).toEqual([Uint8Array.of(42)]);
    expect(cache.stats).toEqual({ hits: 2, misses: 1 });
  });
});

describe('S4a visual silence', () => {
  const rgba = Uint8Array.of(28, 33, 41, 104);
  const vacuum: EditEventSpec = { kind: 'blackout_vacuum', fromFrame: 30, toFrame: 509 };
  const punch: EditEventSpec = { kind: 'blackout_punch', fromFrame: 120, durationFrames: 15, colorHex: 'f7f3ea' };

  it('fills the entire closed vacuum and punch spans and layers the last blackout on top', () => {
    const events = [vacuum, punch, { kind: 'polarity_flip', frame: 120, mode: 'solid_ink' }] satisfies EditEventSpec[];
    const pixel = (frame: number) => [...applyVisualSilenceEvents(rgba, 1, 1, frame, events)];
    expect(pixel(29)).toEqual([...rgba]);
    for (const frame of [30, 119, 135, 509]) expect(pixel(frame)).toEqual([0, 0, 0, 255]);
    for (const frame of [120, 134]) expect(pixel(frame)).toEqual([...FILM_PAPER, 255]);
    expect(pixel(510)).toEqual([...rgba]);
    expect(applyVisualSilenceEvents(rgba, 1, 1, 135, [punch])).toEqual(rgba);
  });

  const original = Uint8Array.of(0, 0, 0, 255, 255, 255, 255, 255, 9, 43, 76, 0, 255, 0, 255, 128);
  it.each([
    ['paper_white', [...FILM_PAPER, 255, 0, 0, 0, 255, ...FILM_PAPER, 255, 123, 243, 117, 255]],
    ['void_black', [255, 255, 255, 255, ...FILM_INK, 255, ...FILM_INK, 255, 20, 137, 17, 255]],
    ['solid_ink', [214, 54, 31, 0, 214, 54, 31, 0, 214, 54, 31, 255, 214, 54, 31, 127]],
  ] as const)('applies the %s polarity for exactly one frame', (mode, expected) => {
    const events: EditEventSpec[] = [{ kind: 'polarity_flip', frame: 12, mode, inkHex: 'd6361f' }];
    expect(applyVisualSilenceEvents(original, 4, 1, 11, events)).toEqual(original);
    expect([...applyVisualSilenceEvents(original, 4, 1, 12, events)]).toEqual(expected);
    expect(applyVisualSilenceEvents(original, 4, 1, 13, events)).toEqual(original);
  });

  it('switches A/B at the split with a one-frame ink hairline', () => {
    const w = 3;
    const h = 2;
    const raw = plate(w, h, [22, 49, 89, 117]);
    const styled = plate(w, h, [214, 54, 31, 255]);
    const base = plate(w, h, [2, 4, 8, 255]);
    const marked = styled.slice();
    for (const off of [4, 16]) marked.set([...FILM_INK, 255], off);
    const events: EditEventSpec[] = [{
      kind: 'ab_contrast_hold', fromFrame: 4, splitFrame: 6, toFrame: 8, rawLayerId: 'raw', styledLayerId: 'styled',
    }];
    const layers = { raw, styled: { rgba: styled } };
    const at = (frame: number) => applyVisualSilenceEvents(base, w, h, frame, events, layers);
    expect(at(3)).toEqual(base);
    expect(at(4)).toEqual(raw);
    expect(at(5)).toEqual(raw);
    expect(at(6)).toEqual(marked);
    expect(at(7)).toEqual(styled);
    expect(at(8)).toEqual(styled);
    expect(at(9)).toEqual(base);
    expect(styled).toEqual(plate(w, h, [214, 54, 31, 255]));
    expect(applyVisualSilenceEvents(base, w, h, 6, events)).toEqual(base);
  });
});

describe('S4a held cels', () => {
  it('holds 12 fps strokes for five frames over moving footage, then exposes the next drawing', () => {
    const w = 16;
    const h = 12;
    const cel: CelOverlaySpec = { fps: 12, mode: 'strokes', strokes: [
      { fromFrame: 0, toFrame: 4, colorHex: 'd6361f', widthPx: 4, points: [[3.5, 2.5]] },
      { fromFrame: 5, toFrame: 9, colorHex: '1e3f73', widthPx: 2.5, points: [[3.5, 7.5], [8.5, 8.5], [14.5, 9.5]] },
    ] };
    const drawing = renderCelOverlayFrame(cel, w, h, 0);
    const opaqueInk = (w * 2 + 3) * 4;
    const openPixel = (w * 4) * 4;
    const footageColors: number[] = [];
    for (let frame = 0; frame < 5; frame++) {
      const held = renderCelOverlayFrame(cel, w, h, frame);
      expect(celFrameIndex(frame, cel.fps)).toBe(0);
      expect(held).toEqual(drawing);
      const footage = plate(w, h, [30 + frame, 60, 80, 255]);
      const comp = compositeCelOverFrame(footage, held, w, h, 1);
      expect([...comp.subarray(opaqueInk, opaqueInk + 4)]).toEqual([214, 54, 31, 255]);
      footageColors.push(comp[openPixel]);
    }
    expect(footageColors).toEqual([30, 31, 32, 33, 34]);
    const next = renderCelOverlayFrame(cel, w, h, 5);
    expect(celFrameIndex(5, cel.fps)).toBe(1);
    expect(next[opaqueInk + 3]).toBe(0);
    expect(next.some((v, i) => i % 4 === 3 && v > 0 && v < 255)).toBe(true);
  });

  it('holds keyed RGBA and PNG exposures and composites their straight alpha at partial opacity', () => {
    const cel: CelOverlaySpec = { fps: 8, mode: 'sequence', framePaths: ['rgba', 'png'] };
    const rgba = Uint8Array.of(200, 100, 30, 128);
    const next = Uint8Array.of(40, 60, 100, 255);
    const assets = { rgba, png: { png: encodePng(1, 1, next) } };
    expect(renderCelOverlayFrame(cel, 1, 1, 7, assets)).toEqual(rgba);
    expect(renderCelOverlayFrame(cel, 1, 1, 8, assets)).toEqual(next);
    expect(renderCelOverlayFrame(cel, 1, 1, 14, assets)).toEqual(next);
    expect(renderCelOverlayFrame(cel, 1, 1, 14, { rgba, png: assets.png.png })).toEqual(next);
    expect(renderCelOverlayFrame(cel, 1, 1, 15, assets)).toEqual(new Uint8Array(4));
    expect(compositeCelOverFrame(Uint8Array.of(10, 20, 30, 128), rgba, 1, 1, 0.5))
      .toEqual(Uint8Array.of(86, 52, 30, 160));
    expect(() => renderCelOverlayFrame(cel, 1, 1, 8, { rgba })).toThrow(/missing sequence frame png/);
  });

  it('samples 8 fps strokes at the first film frame displaying each drawing', () => {
    const cel: CelOverlaySpec = { fps: 8, mode: 'strokes',
      strokes: [{ fromFrame: 8, toFrame: 8, colorHex: 'd6361f', widthPx: 2, points: [[0.5, 0.5]] }] };
    expect([...renderCelOverlayFrame(cel, 1, 1, 7)]).toEqual([0, 0, 0, 0]);
    expect([...renderCelOverlayFrame(cel, 1, 1, 8)]).toEqual([214, 54, 31, 255]);
    expect(renderCelOverlayFrame(cel, 1, 1, 14)).toEqual(renderCelOverlayFrame(cel, 1, 1, 8));
    const film = filmWith(4);
    film.lanes.stage = { layers: [celLayer('held', cel)] };
    const edited = structuredClone(film);
    edited.lanes.stage = { layers: [celLayer('held', { ...cel, strokes: [{ ...cel.strokes![0], colorHex: '141311' }] })] };
    expect(dirtyShots(film, edited)).toEqual([1, 2]);
  });

  it('invalidates the shots that expose an edited drawing or sequence asset', () => {
    const film = filmWith(3);
    const drawing: CelOverlaySpec = { fps: 12, mode: 'strokes',
      strokes: [{ fromFrame: 5, toFrame: 5, colorHex: 'd6361f', widthPx: 2, points: [[0.5, 0.5]] }] };
    film.lanes.stage = { layers: [
      celLayer('drawing', drawing),
      celLayer('sequence', { fps: 12, mode: 'sequence', framePaths: ['a', 'b', 'c'] }),
    ] };
    const edited = structuredClone(film);
    const layer = edited.lanes.stage!.layers[0];
    if (layer.kind !== 'cel_overlay') throw new Error('expected a cel layer');
    layer.cel.strokes![0].colorHex = '141311';
    expect(dirtyShots(film, edited)).toEqual([1]);

    const w = 8;
    const h = 8;
    const assets = { a: plate(w, h, [20, 19, 17, 80]), b: plate(w, h, [30, 63, 115, 80]),
      c: plate(w, h, [214, 54, 31, 80]) };
    const opts: FilmEditRunnerOptions = {
      width: w, height: h, cache: new FilmShotCache(), sequenceFrames: assets,
      sourceForFrame: ({ frame }) => ({ passes: movingPasses(w, h, frame) }),
    };
    const cold = renderFilmDocTimeline(film, opts);
    const warm = renderFilmDocTimeline(film, { ...opts, sequenceFrames: { ...assets, c: plate(w, h, [60, 60, 60, 80]) } });
    expect(warm.shots.map(({ cacheHit }) => cacheHit)).toEqual([true, true, false]);
    expect(warm.frameSha256.slice(0, 10)).toEqual(cold.frameSha256.slice(0, 10));
    expect(warm.frameSha256[10]).not.toBe(cold.frameSha256[10]);
    const revised = renderFilmDocTimeline(film, { ...opts, shotInputKey: (_, index) => index === 0 ? 'new-source' : undefined });
    expect(revised.shots.map(({ cacheHit }) => cacheHit)).toEqual([false, true, true]);
  });
});

describe('S4a integrated FilmDoc edit runner', () => {
  it('combines cuts, peel, cels, A/B hold, blackout and receipt card with byte-identical fresh runs', () => {
    const w = 64;
    const h = 64;
    const film = filmWith(2);
    const first = film.lanes.shots[0];
    first.peel = { fromFrame: 1, toFrame: 2, direction: 'styled_to_rig', wipeAxis: 'x' };
    film.lanes.shots[1].transition = 'FLASH_CUT';
    film.lanes.shots[1].receiptCard = { fromFrame: 9, toFrame: 9 };
    const cel: CelOverlaySpec = { fps: 12, mode: 'strokes', strokes: [
      { fromFrame: 5, toFrame: 9, colorHex: 'd6361f', widthPx: 2, points: [[2.5, 2.5]] },
    ] };
    film.lanes.stage = { layers: [slab('raw', 0, 9), slab('styled', 0, 9), celLayer('ink', cel, 5, 8)] };
    film.lanes.edit = { events: [
      { kind: 'ab_contrast_hold', fromFrame: 3, splitFrame: 4, toFrame: 4, rawLayerId: 'raw', styledLayerId: 'styled' },
      { kind: 'blackout_punch', fromFrame: 6, durationFrames: 1 },
    ] };
    const raw = plate(w, h, [30, 63, 115, 255]);
    const opts: FilmEditRunnerOptions = {
      width: w, height: h, sourceForFrame: ({ frame }) => {
        const passes = movingPasses(w, h, frame);
        return { passes, layerBuffers: { raw, styled: passes.baseToneRgba } };
      },
    };

    const a = renderFilmDocTimeline(film, opts);
    const b = renderFilmDocTimeline(film, opts);
    expect(a.cacheStats).toEqual({ hits: 0, misses: 2 });
    expect(b.cacheStats).toEqual(a.cacheStats);
    expect(a.frames.map(sha256Hex)).toEqual(a.frameSha256);
    expect(b.frameSha256).toEqual(a.frameSha256);
    expect(b.sha256).toBe(a.sha256);
    expect(b.receipt.tree_sha256).toBe(a.receipt.tree_sha256);
    expect(a.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    const manifestPath = a.receipt.assets[0].path;
    expect(verifyProvenanceReceipt(a.receipt, { [manifestPath]: a.manifestBytes })).toEqual([]);
    expect(verifyProvenanceReceipt(a.receipt, { [manifestPath]: Uint8Array.of(0) })).not.toEqual([]);
    expect(JSON.parse(new TextDecoder().decode(a.manifestBytes)).frameSha256).toEqual(a.frameSha256);

    const passes = movingPasses(w, h, 2);
    const styled = renderFilmShotStyleCut({ source: passes, ...resolveFilmFrameState(film, 2) });
    expect(a.frameSha256[2]).toBe(sha256Hex(renderShotPeelFrame({
      ...passes, cartridgeRgba: styled.image.rgba,
    }, first.peel, 2).rgba));
    expect(a.frames[3]).toEqual(raw);
    expect(a.frames[6]).toEqual(plate(w, h, [0, 0, 0, 255]));
    const offset = (2 * w + 2) * 4;
    expect([...a.frames[5].subarray(offset, offset + 4)]).toEqual([214, 54, 31, 255]);
    expect(a.frameSha256[9]).toBe(renderReceiptCardFrame({
      spec: film.lanes.shots[1].receiptCard!, width: w, height: h, title: film.header.title, frame: 9,
      proofDigest: a.shots[1].cacheKey, cartridgeIds: [first.cartridgeId],
    }).sha256);
  });
});
