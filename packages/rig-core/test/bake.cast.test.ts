import { describe, expect, it } from 'vitest';
import { makeGolden } from '../../contracts/test/golden.ts';
import { CAST_IDS, castExtras, type CastId } from '../src/index.ts';
import { bakeBundle } from './kit/bundle.ts';
import { emptyEmissionCells, gateFailures, pureGates } from './kit/gates.ts';
import { recipeDir, rigBake, rigBundle, type RigRecipe } from './kit/recipes.ts';

const golden = makeGolden(import.meta.url, './golden.cast.json');
const OTHERS = CAST_IDS.filter((id) => id !== 'hero_vagabond');
const CASES: [CastId, 'idle_unarmed' | 'walk_unarmed'][] = OTHERS.flatMap((id) => [[id, 'idle_unarmed'], [id, 'walk_unarmed']] as [CastId, 'idle_unarmed' | 'walk_unarmed'][]);

describe('the other eight cast presets baked idle and walking (8 directions each)', () => {
  it.each(CASES)('%s / %s passes gates 3 to 7 once rendered', (cast, clip) => {
    const r: RigRecipe = { cast, clip, weapon: null };
    const b = rigBundle(r);
    expect(b.manifest.character).toBe(cast);
    expect(gateFailures(b)).toEqual([]);
    const [g3, g4, g5, g6, g7] = pureGates(b);
    expect(g3.status).toBe('pass');
    expect(g4.status).toBe('pass');
    expect(Number(g4.metrics.min_width_ratio)).toBeGreaterThanOrEqual(0.85);
    expect(g5.status).toBe('pass');
    expect(g6.status).toBe('pass');
    expect(g7.status).toBe('pass');
    // Only the drowned husk carries its own light; it must then be lit in every cell.
    if (cast === 'water_wraith') expect(emptyEmissionCells(b)).toEqual([]);
    else expect(b.manifest.files.emission).toBeNull();
    for (const f of Object.keys(b.hashes)) golden(`${recipeDir(r)}/${f}`, b.hashes[f]);
  });

  it.each(OTHERS)('%s / prone_wake passes gates 3 to 7 on the cell that holds the lying body', (cast) => {
    const r: RigRecipe = { cast, clip: 'prone_wake', weapon: null };
    const b = rigBundle(r);
    expect(gateFailures(b)).toEqual([]);
    const [g3, g4, g5, g6, g7] = pureGates(b);
    expect([g3.status, g4.status, g5.status, g7.status]).toEqual(['pass', 'pass', 'pass', 'pass']);
    // A one-shot: the loop gate does not apply.
    expect(g6.status).toBe('skip');
    if (cast === 'water_wraith') expect(emptyEmissionCells(b)).toEqual([]);
    for (const f of Object.keys(b.hashes)) golden(`${recipeDir(r)}/${f}`, b.hashes[f]);
  });

  it('NEGATIVE (REGRESSION): with only its eyes and heart lit, the husk has no visible light from behind', () => {
    // Before the renderer's through-glow rule these cells were empty and gate 1 rejected the
    // sheet. Now the renderer draws a dim dither where the hidden lights are and lists the
    // cell, so the design defect still shows: the shipped husk (spine glow) lists none.
    const extras = structuredClone(castExtras('water_wraith'));
    extras.glows = extras.glows.filter((g) => g.id !== 'spine');
    const b = bakeBundle({ ...rigBake({ cast: 'water_wraith', clip: 'idle_unarmed', weapon: null }), extras });
    const hiddenCells = b.sheet.occludedEmitterCells;
    expect(hiddenCells.length).toBeGreaterThan(0);
    // Row 4 is the camera behind the character.
    expect(hiddenCells.some(([row]) => row === 4)).toBe(true);
    expect(emptyEmissionCells(b)).toHaveLength(0);
    const shipped = rigBundle({ cast: 'water_wraith', clip: 'idle_unarmed', weapon: null });
    expect(shipped.sheet.occludedEmitterCells).toHaveLength(0);
    expect(emptyEmissionCells(shipped)).toHaveLength(0);
  });
});
