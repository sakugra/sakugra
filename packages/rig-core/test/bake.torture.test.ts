import { describe, expect, it } from 'vitest';
import { makeGolden } from '../../contracts/test/golden.ts';
import { gateFailures, pureGates } from './kit/gates.ts';
import { rigBundle } from './kit/recipes.ts';

const golden = makeGolden(import.meta.url, './golden.torture.json');

describe('baked torture sheet (hero_vagabond, 24 poses, 160x160)', () => {
  const b = rigBundle({ cast: 'hero_vagabond', clip: 'torture', weapon: null });

  it('passes the pure gates: no orphans or border texels, >= 85% width, no interior seams, motion, normals', () => {
    expect(gateFailures(b)).toEqual([]);
    const g4 = pureGates(b)[1];
    expect(g4.status).toBe('pass');
    expect(Number(g4.metrics.min_width_ratio)).toBeGreaterThanOrEqual(0.85);
    expect(g4.metrics.interior_seam_texels).toBe(0);
  });

  it('inks contours only between different occlusion groups', () => {
    const pairs = Object.keys(b.telemetry.ink_pairs);
    expect(pairs.length).toBeGreaterThan(0);
    for (const k of pairs) {
      const [a, c] = k.split('-');
      expect(a).not.toBe(c);
    }
  });

  it('is pinned', () => {
    for (const f of Object.keys(b.hashes)) golden(`hero_vagabond/torture/${f}`, b.hashes[f]);
  });
});
