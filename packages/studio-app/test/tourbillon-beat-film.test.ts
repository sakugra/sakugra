import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { buildTourbillonBeatFilmDoc } from '../src/film/tourbillonBeatFilm.ts';
import {
  measureTourbillonFraming,
  tourbillonBeatFrameContext,
  tourbillonBeatOptions,
  tourbillonBeatPullSheet,
} from '../src/film/tourbillonBeatRender.ts';

const sha = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');

describe('Calibre I Tourbillon FilmDoc, framing, and bit-exact determinism', () => {
  it('passes the 80/20 pull sheet at >= 85% vaulted with zero gaps or rejections', () => {
    const pull = tourbillonBeatPullSheet();
    expect(pull.ok).toBe(true);
    expect(pull.stagingPct).toBeGreaterThanOrEqual(85);
    expect(pull.vault_gaps).toEqual([]);
    expect(pull.rejected).toEqual([]);
  });

  it('validates both Take A (Chiaroscuro) and Take B (Copperplate), preserves >= 22% negative space, and renders bit-exact frames', () => {
    for (const mode of ['take_a_chiaroscuro', 'take_b_copperplate'] as const) {
      const film = buildTourbillonBeatFilmDoc({ mode });
      const ctx = tourbillonBeatFrameContext(mode, undefined, 0.25);
      const opts = tourbillonBeatOptions(ctx);

      const f1 = renderDeclarativeAlchemyFrame(film, 790, opts);
      const f2 = renderDeclarativeAlchemyFrame(film, 790, opts);
      expect(sha(f1.rgba)).toBe(sha(f2.rgba));

      const auditReveal = measureTourbillonFraming(film, 120, ctx);
      const auditExplode = measureTourbillonFraming(film, 420, ctx);
      expect(auditReveal.clipped).toBe(false);
      expect(auditExplode.clipped).toBe(false);
      expect(auditReveal.negativeSpacePct).toBeGreaterThanOrEqual(22);
      expect(auditExplode.negativeSpacePct).toBeGreaterThanOrEqual(22);
    }
  });
});
