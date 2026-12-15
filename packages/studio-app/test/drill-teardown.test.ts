import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { buildDrillTeardownFilmDoc, type DrillTakeMode } from '../src/film/drillTeardownFilm.ts';
import {
  DRILL_MICROBURST_FRAMES, DRILL_SHEET_FRAMES, drillTeardownFrameContext, drillTeardownOptions, drillTeardownPullSheet, measureDrillFraming,
} from '../src/film/drillTeardownRender.ts';
import { renderFilmVaultSource, isFilmVaultSource } from '../src/film/filmVaultSources.ts';
import { resolveFilmFrameState } from '../src/film/filmTimeline.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sheetFrames = Object.values(DRILL_SHEET_FRAMES);

describe('cordless drill teardown wiring', () => {
  it('pulls every vaulted capability with zero gaps (>= 80% vaulted, 1 honest bespoke score entry)', () => {
    const pull = drillTeardownPullSheet();
    expect(pull.ok).toBe(true);
    expect(pull.stagingPct).toBeGreaterThanOrEqual(90);
    expect(pull.bespoke).toEqual(['score:drill_teardown_form']);
    expect(pull.vault_gaps).toEqual([]);
  });

  it('exposes the sheet and 12-frame micro-burst frames', () => {
    expect(sheetFrames).toEqual([30, 240, 480, 760, 930, 1100]);
    expect(DRILL_MICROBURST_FRAMES).toHaveLength(12);
    expect(DRILL_MICROBURST_FRAMES[0]).toBe(746);
    expect(DRILL_MICROBURST_FRAMES[11]).toBe(757);
  });

  it('rasterizes internals and shell with visible motion between frames', () => {
    const film = buildDrillTeardownFilmDoc();
    expect(isFilmVaultSource('cordless_drill_internals') && isFilmVaultSource('cordless_drill_shell')).toBe(true);
    for (const cast of ['cordless_drill_internals', 'cordless_drill_shell']) {
      const hashes = [30, 240, 480, 760].map((frame) => {
        const g = renderFilmVaultSource(cast, resolveFilmFrameState(film, frame), 90, 160)!;
        expect(g.diffuseRgba.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
        return sha(g.diffuseRgba);
      });
      expect(new Set(hashes).size).toBe(4);
    }
  });

  it.each([['take_a_pixel'], ['take_b_blueprint']] as const)('%s renders every sheet frame inside the frame with >= 22%% negative space', (mode: DrillTakeMode) => {
    const film = buildDrillTeardownFilmDoc({ mode });
    const ctx = drillTeardownFrameContext(undefined, 1 / 6);
    expect([ctx.width, ctx.height]).toEqual([180, 320]);
    // Six sheet marks plus every shot's first and last frame (the closest push-in).
    const frames = [...sheetFrames, ...film.lanes.shots.flatMap((s) => [s.fromFrame, s.toFrame])];
    for (const frame of frames) {
      const m = measureDrillFraming(film, frame, ctx);
      expect(m.clipped, `frame ${frame} edge clipping`).toBe(false);
      expect(m.areaPct, `frame ${frame} coverage`).toBeGreaterThan(0);
      expect(m.negativeSpacePct, `frame ${frame} negative space`).toBeGreaterThanOrEqual(22);
    }
  });

  it('is bit-exact on repeat renders of frame 760', () => {
    const film = buildDrillTeardownFilmDoc();
    const settings = drillTeardownOptions(drillTeardownFrameContext(undefined, 1 / 6));
    const a = renderDeclarativeAlchemyFrame(film, 760, settings);
    const b = renderDeclarativeAlchemyFrame(film, 760, drillTeardownOptions(drillTeardownFrameContext(undefined, 1 / 6)));
    expect(sha(a.rgba)).toBe(sha(b.rgba));
  });
});
