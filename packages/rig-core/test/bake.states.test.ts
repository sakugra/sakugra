import { describe, expect, it } from 'vitest';
import { makeGolden } from '../../contracts/test/golden.ts';
import { GAMEPLAY_STATES, STATE_SPECS } from '../src/index.ts';
import { bakeBundle } from './kit/bundle.ts';
import { emptyEmissionCells, gateFailures, pureGates } from './kit/gates.ts';
import { recipeDir, rigBake, rigBundle, type RigRecipe } from './kit/recipes.ts';

const golden = makeGolden(import.meta.url, './golden.states.json');

describe('hero_vagabond baked in all 11 gameplay states (8 directions each)', () => {
  it.each(GAMEPLAY_STATES)('%s passes gates 3, 4, 5, 6 and 7 once rendered', (state) => {
    const spec = STATE_SPECS[state];
    const r: RigRecipe = { cast: 'hero_vagabond', clip: state, weapon: spec.armed ? 'moon_greatsword' : null };
    const b = rigBundle(r);
    expect(b.manifest.columns).toBe(spec.columns);
    expect(b.manifest.cell).toEqual(spec.wide ? [160, 160] : [96, 96]);
    expect(b.manifest.loop).toBe(spec.loop);
    expect(gateFailures(b)).toEqual([]);
    const [g3, g4, g5, g6] = pureGates(b);
    expect(g3.status).toBe('pass');
    expect(g4.status).toBe('pass');
    expect(g5.status).toBe('pass');
    expect(Number(g5.metrics.least_changed)).toBeGreaterThanOrEqual(12);
    // A looping clip carries its fixed-point proof; a one-shot is skipped by the gate.
    expect(g6.status).toBe(spec.loop ? 'pass' : 'skip');
    if (spec.loop) expect(g6.metrics.rows_matched).toBe(8);
    // Armed: light in every cell of the emission sheet. Unarmed: no emission sheet at all.
    if (spec.armed) expect(emptyEmissionCells(b)).toEqual([]);
    else expect(b.manifest.files.emission).toBeNull();
    for (const f of Object.keys(b.hashes)) golden(`${recipeDir(r)}/${f}`, b.hashes[f]);
  });

  it('NEGATIVE: gate 5 rejects a clip that holds a pose over two keys', () => {
    const input = rigBake({ cast: 'hero_vagabond', clip: 'idle_unarmed', weapon: null });
    const k0 = input.clip.keys[0];
    input.clip.keys[1] = { ...input.clip.keys[1], rot: k0.rot.map((q) => [...q]), root_texels: [...k0.root_texels] };
    const g5 = pureGates(bakeBundle(input))[2];
    expect(g5.status).toBe('fail');
    expect(g5.failures.join(' ')).toMatch(/keys 0 -> 1 change 0 texels/);
  });

  it('NEGATIVE: gate 6 rejects a looping clip whose loop proof is from another pose', () => {
    const b = rigBundle({ cast: 'hero_vagabond', clip: 'idle_unarmed', weapon: null });
    const other = rigBundle({ cast: 'hero_vagabond', clip: 'crouch_idle', weapon: null });
    const broken = { ...b, telemetry: { ...b.telemetry, loop: other.telemetry.loop } };
    expect(pureGates(broken)[3].status).toBe('fail');
  });
});
