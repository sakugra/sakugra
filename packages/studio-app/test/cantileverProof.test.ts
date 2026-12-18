import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { buildCantileverProofFilmDoc, cantileverGrowthAtFrame } from '../src/film/cantileverProofFilm.ts';
import {
  cantileverFrameContext,
  cantileverOptions,
  cantileverProofPullSheet,
  measureCantileverFraming,
} from '../src/film/cantileverProofRender.ts';
import { assertCantileverProofScore } from '../src/film/cantileverProofScore.ts';

describe('Cantilever-01 Spatial Growth Proof', () => {
  it('passes the 80/20 asset vault pull sheet with zero gaps or rejections', () => {
    const pull = cantileverProofPullSheet();
    expect(pull.ok).toBe(true);
    expect(pull.stagingPct).toBeGreaterThanOrEqual(80);
    expect(pull.vault_gaps).toEqual([]);
    expect(pull.rejected).toEqual([]);
  });

  it('builds valid FilmDocs for Take A and Take B plus a valid S-rave Score', () => {
    const takeA = buildCantileverProofFilmDoc({ mode: 'take_a_brutalist' });
    const takeB = buildCantileverProofFilmDoc({ mode: 'take_b_blueprint' });
    const score = assertCantileverProofScore();
    expect(takeA.header.durationFrames).toBe(720);
    expect(takeB.header.durationFrames).toBe(720);
    expect(score.sonic.cartridge).toBe('S-rave');
    expect(cantileverGrowthAtFrame(475)).toBe(0.88);
    expect(cantileverGrowthAtFrame(660)).toBe(1);
  });

  it('renders byte-identical frames through renderDeclarativeAlchemyFrame with >= 22% negative space', () => {
    const film = buildCantileverProofFilmDoc({ mode: 'take_a_brutalist' });
    const ctx = cantileverFrameContext({ scale: 0.25, mode: 'take_a_brutalist' });
    const settings = cantileverOptions(ctx);
    const a = renderDeclarativeAlchemyFrame(film, 482, settings);
    const b = renderDeclarativeAlchemyFrame(film, 482, settings);
    expect(sha256Hex(a.rgba)).toBe(sha256Hex(b.rgba));

    const audit = measureCantileverFraming(482, ctx);
    expect(audit.clipped).toBe(false);
    expect(audit.negativeSpacePct).toBeGreaterThanOrEqual(22);
  });
});
