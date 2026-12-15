/**
 * The bake matrix of this package: which cast preset plays which clip with which weapon.
 * A recipe id is `rig:<cast>:<clip>:<weapon|none>`; `rigBake` turns one into a BakeInput.
 */
import { CAST_IDS, CAST_PRESETS, GAMEPLAY_STATES, STATE_SPECS, WEAPONS, WEAPON_IDS, clipWeaponScale, gameplayClip, presetScale, tortureClip, type CastId, type GameplayState, type WeaponId } from '../../src/index.ts';
import { bakeBundle, type BakeInput, type ExportBundle } from './bundle.ts';

export interface RigRecipe {
  cast: CastId;
  clip: GameplayState | 'torture';
  weapon: WeaponId | null;
}

export const recipeId = (r: RigRecipe): string => `rig:${r.cast}:${r.clip}:${r.weapon ?? 'none'}`;
export const recipeDir = (r: RigRecipe): string => `${r.cast}/${r.weapon ?? 'none'}/${r.clip}`;

export function parseRecipe(id: string): RigRecipe {
  const [tag, cast, clip, weapon] = id.split(':');
  if (tag !== 'rig' || !(CAST_IDS as readonly string[]).includes(cast)) throw new Error(`bad recipe id ${id}`);
  if (clip !== 'torture' && !(GAMEPLAY_STATES as readonly string[]).includes(clip)) throw new Error(`bad clip in recipe id ${id}`);
  if (weapon !== 'none' && !(WEAPON_IDS as readonly string[]).includes(weapon)) throw new Error(`bad weapon in recipe id ${id}`);
  return { cast: cast as CastId, clip: clip as RigRecipe['clip'], weapon: weapon === 'none' ? null : (weapon as WeaponId) };
}

export function rigBake(r: RigRecipe): BakeInput {
  const preset = CAST_PRESETS[r.cast]();
  if (r.clip === 'torture') return { preset, clip: tortureClip(preset), recipe: recipeId(r) };
  const spec = STATE_SPECS[r.clip];
  const weapon = spec.armed ? (r.weapon ?? 'moon_greatsword') : null;
  const scale = presetScale(preset);
  const clip = gameplayClip(r.clip, { preset, weapon: weapon ?? undefined, weaponScale: scale });
  return {
    preset,
    clip,
    recipe: recipeId({ ...r, weapon }),
    weapons: weapon ? WEAPONS[weapon]({ ramp_spec: preset.ramp_spec, scale }) : undefined,
    weaponScale: weapon ? clipWeaponScale(r.clip, weapon) : undefined,
  };
}

export function rigBundle(r: RigRecipe): ExportBundle {
  return bakeBundle(rigBake(r));
}

/** Everything this package bakes and gates: Hero in all 11 states, every weapon in the 5 armed states, every other cast preset idle, walking and rising from prone. */
export function bakeMatrix(): RigRecipe[] {
  const out: RigRecipe[] = [];
  for (const clip of GAMEPLAY_STATES) out.push({ cast: 'hero_vagabond', clip, weapon: STATE_SPECS[clip].armed ? 'moon_greatsword' : null });
  for (const weapon of ['war_javelin', 'twin_blades', 'halo_ball_chain'] as WeaponId[]) {
    for (const clip of GAMEPLAY_STATES) if (STATE_SPECS[clip].armed) out.push({ cast: 'hero_vagabond', clip, weapon });
  }
  for (const cast of CAST_IDS) {
    if (cast === 'hero_vagabond') continue;
    out.push({ cast, clip: 'idle_unarmed', weapon: null }, { cast, clip: 'walk_unarmed', weapon: null }, { cast, clip: 'prone_wake', weapon: null });
  }
  return out;
}
