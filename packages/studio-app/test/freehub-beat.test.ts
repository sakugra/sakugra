import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { buildFreehubBeatFilmDoc, type FreehubTakeMode } from '../src/film/freehubBeatFilm.ts';
import {
  FREEHUB_MICROBURST_FRAMES, FREEHUB_SHEET_FRAMES, freehubBeatFrameContext, freehubBeatOptions, freehubBeatPullSheet, measureFreehubFraming,
} from '../src/film/freehubBeatRender.ts';
import { renderFilmVaultSource, isFilmVaultSource } from '../src/film/filmVaultSources.ts';
import { resolveFilmFrameState } from '../src/film/filmTimeline.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sheetFrames = Object.values(FREEHUB_SHEET_FRAMES);

describe('bicycle freehub ratchet wiring', () => {
  it('pulls every vaulted capability with zero gaps (>= 90% vaulted, 1 honest bespoke score entry)', () => {
    const pull = freehubBeatPullSheet();
    expect(pull.ok).toBe(true);
    expect(pull.stagingPct).toBeGreaterThanOrEqual(90);
    expect(pull.bespoke).toEqual(['score:freehub_beat_form']);
    expect(pull.vault_gaps).toEqual([]);
  });

  it('exposes the sheet and 12-frame micro-burst frames', () => {
    expect(sheetFrames).toEqual([30, 180, 360, 465, 755, 1020]);
    expect(FREEHUB_MICROBURST_FRAMES).toHaveLength(12);
    expect(FREEHUB_MICROBURST_FRAMES[0]).toBe(746);
    expect(FREEHUB_MICROBURST_FRAMES[11]).toBe(757);
  });

  it('rasterizes internals and shell with visible motion between frames', () => {
    const film = buildFreehubBeatFilmDoc();
    expect(isFilmVaultSource('bicycle_freehub_internals') && isFilmVaultSource('bicycle_freehub_shell')).toBe(true);
    for (const cast of ['bicycle_freehub_internals', 'bicycle_freehub_shell']) {
      const hashes = [30, 180, 360, 755].map((frame) => {
        const g = renderFilmVaultSource(cast, resolveFilmFrameState(film, frame), 90, 160)!;
        expect(g.diffuseRgba.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
        return sha(g.diffuseRgba);
      });
      expect(new Set(hashes).size).toBe(4);
    }
  });

  it.each([['take_a_pixel'], ['take_b_blueprint']] as const)('%s renders every sheet frame as a punchy, unclipped hero with >= 22%% negative space', (mode: FreehubTakeMode) => {
    const film = buildFreehubBeatFilmDoc({ mode });
    const ctx = freehubBeatFrameContext(undefined, 0.25);
    expect([ctx.width, ctx.height]).toEqual([270, 480]);
    const frames = [...sheetFrames, ...film.lanes.shots.flatMap((s) => [s.fromFrame, s.toFrame])];
    for (const frame of frames) {
      const m = measureFreehubFraming(film, frame, ctx);
      expect(m.clipped, `frame ${frame} edge clipping`).toBe(false);
      expect(m.areaPct, `frame ${frame} coverage`).toBeGreaterThan(0);
      expect(m.bboxWidthPct, `frame ${frame} hero presence`).toBeGreaterThanOrEqual(45);
      expect(m.negativeSpacePct, `frame ${frame} negative space`).toBeGreaterThanOrEqual(22);
    }
  });

  it('is bit-exact on repeat renders of frame 755', () => {
    const film = buildFreehubBeatFilmDoc();
    const a = renderDeclarativeAlchemyFrame(film, 755, freehubBeatOptions(freehubBeatFrameContext(undefined, 0.25)));
    const b = renderDeclarativeAlchemyFrame(film, 755, freehubBeatOptions(freehubBeatFrameContext(undefined, 0.25)));
    expect(sha(a.rgba)).toBe(sha(b.rgba));
  });
});
