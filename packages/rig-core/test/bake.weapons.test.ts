import { describe, expect, it } from 'vitest';
import { makeGolden } from '../../contracts/test/golden.ts';
import { STATE_SPECS, WEAPONS, type GameplayState, type WeaponId } from '../src/index.ts';
import { bakeBundle } from './kit/bundle.ts';
import { emptyEmissionCells, gateFailures, pureGates } from './kit/gates.ts';
import { recipeDir, rigBake, rigBundle, type RigRecipe } from './kit/recipes.ts';

const golden = makeGolden(import.meta.url, './golden.weapons.json');
const ARMED: GameplayState[] = ['sword_manifest', 'idle_armed', 'walk_armed', 'run_armed', 'crystal_slash'];
// The greatsword bakes are pinned with the 11 states; these are the other three weapons.
const CASES: [WeaponId, GameplayState][] = (['war_javelin', 'twin_blades', 'halo_ball_chain'] as WeaponId[]).flatMap((w) => ARMED.map((s) => [w, s] as [WeaponId, GameplayState]));

describe('every Sovereign weapon baked in the 5 armed states (8 directions each)', () => {
  it.each(CASES)('%s / %s passes gates 3 to 7 with light in every emission cell', (weapon, state) => {
    const spec = STATE_SPECS[state];
    const r: RigRecipe = { cast: 'hero_vagabond', clip: state, weapon };
    const b = rigBundle(r);
    expect(b.manifest.weapon).toBe(WEAPONS[weapon]()[0].id);
    expect(b.manifest.cell).toEqual(spec.wide ? [160, 160] : [96, 96]);
    expect(gateFailures(b)).toEqual([]);
    const [g3, g4, g5, g6] = pureGates(b);
    expect(g3.status).toBe('pass');
    expect(g4.status).toBe('pass');
    expect(g5.status).toBe('pass');
    expect(g6.status).toBe(spec.loop ? 'pass' : 'skip');
    expect(b.manifest.files.emission).not.toBeNull();
    expect(emptyEmissionCells(b)).toEqual([]);
    for (const f of Object.keys(b.hashes)) golden(`${recipeDir(r)}/${f}`, b.hashes[f]);
  });

  it('NEGATIVE: a halo whose pivot sits behind the head with an unlit chain is fully hidden in some cells', () => {
    // The first halo design: pivot behind the neck, only the ball lit. From the front cameras
    // the ball passes behind the head. Those cells used to be empty (gate 1 rejects that); the
    // renderer's through-glow rule now draws a dim dither there and lists the cell, and the
    // shipped halo lists none.
    const input = rigBake({ cast: 'hero_vagabond', clip: 'idle_armed', weapon: 'halo_ball_chain' });
    const w = structuredClone(input.weapons![0]);
    w.halo!.center_offset = [0, 0.3, -0.16];
    w.halo!.radius_m = 0.12;
    // ... and its first ball: 4 cm with a 3 px glow, small enough for the head to cover whole.
    w.halo!.ball_radius_m = 0.04;
    w.crystals[0].half_width_m = 0.04;
    w.crystals[0].half_depth_m = 0.04;
    w.crystals[0].b = [0, 0.04, 0];
    w.emission = w.emission.filter((e) => e.kind === 'point_glow').map((e) => ({ ...e, halo_radius_px: 3 }));
    const b = bakeBundle({ ...input, weapons: [w] });
    expect(b.sheet.occludedEmitterCells.length).toBeGreaterThan(0);
    expect(emptyEmissionCells(b)).toHaveLength(0);
    expect(bakeBundle(input).sheet.occludedEmitterCells).toHaveLength(0);
  });

  it('NEGATIVE: a weapon with no emission primitives has no emission sheet at all', () => {
    const input = rigBake({ cast: 'hero_vagabond', clip: 'idle_armed', weapon: 'war_javelin' });
    const w = structuredClone(input.weapons![0]);
    w.emission = [];
    const b = bakeBundle({ ...input, weapons: [w] });
    expect(b.manifest.files.emission).toBeNull();
    expect(emptyEmissionCells(b)).toHaveLength(8 * b.manifest.columns);
  });
});
