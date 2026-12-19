import { describe, expect, it } from 'vitest';
import { createWallStreetLightspeedCinemaDoc } from '../../cinema-gpu/src/presets.ts';
import { createStarterStageBundle } from '../../studio-app/src/stage/starterScene.ts';
import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS,
  deserializeFilm, filmFromCinemaScene, filmFromStageScene, hashFilm, serializeFilm, snapFilmCutsToBars, validate,
} from '../src/index.ts';

function minimalFilm(): FilmDoc {
  return {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'paper_moth', title: 'Paper Moth', fps: VIDEO_FPS, aspect: '9:16', durationFrames: 240 },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: [{
        id: 'hold', fromFrame: 0, toFrame: 239, cartridgeId: 'maritime_1bit_stipple', transition: 'HARD_CUT',
        camera: {
          id: 'fixed', name: 'Fixed', position: [0, 0, 4], target: [0, 0, 0],
          fov: 40, rollDeg: 0, handheldShake: 0,
        },
      }],
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
    },
  };
}

function splitFilm(at: number): FilmDoc {
  const film = minimalFilm();
  const [shot] = film.lanes.shots;
  film.lanes.shots = [{ ...shot, toFrame: at - 1 }, { ...shot, id: 'second', fromFrame: at }];
  return film;
}

describe('sakugra.film/1', () => {
  it('accepts a minimal one-shot film and resolves legacy cartridge aliases', () => {
    const film = minimalFilm();
    expect(validate(FilmDoc, film)).toEqual([]);
    film.lanes.shots[0].cartridgeId = 'maritime_1bit_legacy';
    expect(validate(FilmDoc, film)).toEqual([]);
  });

  it('rejects gaps at the start, between shots and at the end', () => {
    const film = minimalFilm();
    film.lanes.shots[0].fromFrame = 1;
    expect(validate(FilmDoc, film)).toEqual([expect.stringContaining('gap before shot hold')]);

    const split = splitFilm(120);
    split.lanes.shots[1].fromFrame++;
    expect(validate(FilmDoc, split)).toEqual([expect.stringContaining('gap before shot second')]);

    film.lanes.shots[0].fromFrame = 0;
    film.lanes.shots[0].toFrame--;
    expect(validate(FilmDoc, film)).toEqual([expect.stringContaining('gap after the final shot')]);
  });

  it('rejects overlaps and out-of-order shots', () => {
    const film = splitFilm(120);
    film.lanes.shots[1].fromFrame--;
    expect(validate(FilmDoc, film)).toEqual([expect.stringContaining('overlaps')]);
    film.lanes.shots.reverse();
    expect(validate(FilmDoc, film)).not.toEqual([]);
  });

  it('rejects unknown cartridges, fractional frame indices and a mismatched clock', () => {
    const film = minimalFilm();
    film.lanes.shots[0].cartridgeId = 'missing_style';
    expect(validate(FilmDoc, film)).toEqual([expect.stringContaining('unknown cartridge missing_style')]);
    expect(validate(FilmDoc, { ...minimalFilm(), clock: { sampleRate: 44_100, samplesPerFrame: 800 } }))
      .toEqual([expect.stringContaining('clock.sampleRate')]);
    film.lanes.shots[0].fromFrame = 0.5;
    expect(validate(FilmDoc, film)).toEqual([expect.stringContaining('expected integer')]);
  });

  it('snaps cuts to 4/4 bars on request and keeps the outer film bounds', () => {
    const film = splitFilm(141);
    film.header.bpm = 96;
    expect(validate(FilmDoc, film)).toEqual([]);
    expect(validate(FilmDoc, { ...film, clock: { ...film.clock, snapCutsToBars: true } }))
      .toEqual([expect.stringContaining('bar boundary')]);

    const snapped = snapFilmCutsToBars(film);
    expect(snapped.lanes.shots.map(({ fromFrame, toFrame }) => [fromFrame, toFrame]))
      .toEqual([[0, 149], [150, 239]]);
    expect(validate(FilmDoc, snapped)).toEqual([]);
    expect(film.lanes.shots[1].fromFrame).toBe(141);
    expect(() => snapFilmCutsToBars(splitFilm(141))).toThrow('bar snapping requires bpm');
  });

  it('uses the containing frame for fractional bar boundaries and rejects collapsed shots', () => {
    const film = splitFilm(141);
    film.header.bpm = 97;
    film.clock.snapCutsToBars = true;
    expect(snapFilmCutsToBars(film).lanes.shots[1].fromFrame).toBe(148);

    const nearStart = splitFilm(4);
    nearStart.header.bpm = 96;
    expect(() => snapFilmCutsToBars(nearStart)).toThrow();
  });

  it('round-trips canonical bytes and pins the SHA-256 digest', () => {
    const film = minimalFilm();
    const bytes = serializeFilm(film);
    const decoded = deserializeFilm(bytes);
    expect(decoded).toEqual(film);
    expect(serializeFilm(decoded)).toEqual(bytes);
    const unordered = new TextEncoder().encode(JSON.stringify(film));
    expect(serializeFilm(deserializeFilm(unordered))).toEqual(bytes);
    expect(hashFilm(decoded)).toBe(hashFilm(film));
    expect(hashFilm(film)).toBe('3ea59511604b11028412987222876349fd9cd207d264b4739333fe5ff73f0428');
  });
});

function expectCutTiming(
  film: FilmDoc,
  cuts: readonly { id: string; start: number; end: number; transition: string }[],
  duration: number,
): void {
  expect(film.header.durationFrames).toBe(Math.round(duration * VIDEO_FPS));
  expect(film.lanes.shots.map(({ id, transition }) => ({ id, transition })))
    .toEqual(cuts.map(({ id, transition }) => ({ id, transition })));
  const filmCutIds = film.lanes.shots.flatMap(({ id, fromFrame, toFrame }) => Array(toFrame - fromFrame + 1).fill(id));
  const sourceCutIds = Array.from({ length: film.header.durationFrames }, (_, frame) => {
    const seconds = frame / VIDEO_FPS;
    return cuts.find((cut) => seconds >= cut.start && seconds < cut.end)?.id;
  });
  expect(filmCutIds).toEqual(sourceCutIds);
}

describe('legacy scene adapters', () => {
  it('preserves the starter stage cut on every film frame', () => {
    const { doc } = createStarterStageBundle();
    const film = filmFromStageScene(doc);
    expectCutTiming(film, doc.cameraCuts, doc.duration);
    expect(film.lanes.shots.map(({ camera }) => camera.id)).toEqual(doc.cameraCuts.map(({ cameraId }) => cameraId));
    expect(film.lanes.model.castRefs).toEqual(doc.actors.map(({ id }) => id));
    expect(film.lanes.comp.postFx).toEqual([{ kind: 'stage', spec: doc.fxRack }]);
  });

  it('preserves cinema cut timing, rig and transition data at fractional cut times', () => {
    const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 9.68 });
    const film = filmFromCinemaScene(doc);
    expectCutTiming(film, doc.cameraCuts, doc.duration);
    expect(film.lanes.shots.map(({ camera }) => camera.id)).toEqual(doc.cameraCuts.map(({ rigId }) => rigId));
    expect(film.lanes.shots.map(({ beatSyncMode }) => beatSyncMode)).toEqual(doc.cameraCuts.map(({ beatSyncMode }) => beatSyncMode));
    expect(film.lanes.sound.foleyCues.map(({ cueRef }) => cueRef)).toEqual(doc.foleyCues.map(({ kind }) => kind));
    expect(film.lanes.comp.postFx).toEqual([{ kind: 'cinema', spec: doc.postFx }]);
  });
});
