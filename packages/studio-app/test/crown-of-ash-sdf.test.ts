import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { clearSdfMarchCache } from '@sakugra/pixel-renderer/sdf';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import {
  CROWN_OF_ASH_ACT2_FRAMES,
  buildCrownOfAshFilmDoc,
  crownOfAshOptions,
} from '../src/film/crownOfAshFilm.ts';

const sha = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');

describe('Crown of Ash Act II declarative sdf_march FilmDoc', () => {
  it('renders deterministic SHA-256 across 2 cold renders across all 4 Act II stages', () => {
    const film = buildCrownOfAshFilmDoc();
    const opts = crownOfAshOptions({ scale: 0.25 });

    for (const frame of [15, 270, 500, 760]) {
      clearSdfMarchCache();
      const f1 = renderDeclarativeAlchemyFrame(film, frame, opts);
      clearSdfMarchCache();
      const f2 = renderDeclarativeAlchemyFrame(film, frame, opts);
      expect(sha(f1.rgba)).toBe(sha(f2.rgba));
      expect(f1.rgba.some((v, idx) => idx % 4 !== 3 && v > 20)).toBe(true);
    }
  });

  it('benchmarks full 1080x1920 Act II per-frame wall-time projecting < 120s for 900 frames on 14 workers', () => {
    const film = buildCrownOfAshFilmDoc();
    const opts = crownOfAshOptions({ scale: 1 });
    const sampleFrames = [36, 280, 520, 740];

    // Warm up JIT once
    clearSdfMarchCache();
    renderDeclarativeAlchemyFrame(film, 10, opts);

    const t0 = performance.now();
    for (const frame of sampleFrames) {
      clearSdfMarchCache();
      renderDeclarativeAlchemyFrame(film, frame, opts);
    }
    const elapsedMs = performance.now() - t0;
    const avgMsPerFrame = elapsedMs / sampleFrames.length;
    const projected14WorkersSec = (avgMsPerFrame * CROWN_OF_ASH_ACT2_FRAMES) / (14 * 1000);

    console.log(
      `[CrownOfAsh Act II SDF Bench] avg=${avgMsPerFrame.toFixed(1)} ms/frame, projected 900f @ 14 workers=${projected14WorkersSec.toFixed(2)} s`,
    );
    expect(projected14WorkersSec).toBeLessThan(120);
  });
});
