/**
 * ADAPTER: the cast preset browser.
 *
 * Native: `CAST_PRESETS`, `castExtras`, `appendCharacter`, `gameplayClip`, `stateCell` and
 * `WEAPONS` of `@sakugra/rig-core`.
 * Every preview scene is the dressed character (`appendCharacter` with the preset's
 * `castExtras`: body lofts, attire shells, attachments, strokes, glows, anchors), on the cell
 * rig-core gives the preset for that state (`stateCell`) and at the preset's own
 * `metres_per_texel`. Capsule-Man is listed too; it is not a cast member, so its extras are
 * empty and it draws as the bare body.
 * Pure, no Node or DOM imports.
 */
import { BASE_TICK_MS, FrameSceneBuilder, type FrameScene, type MotionClip, type PosedRigTrack, type Quat, type RigPreset, type WeaponSpec } from '@sakugra/contracts';
import { CAST_IDS, CAST_PRESETS, GAMEPLAY_STATES, STATE_SPECS, WEAPONS, appendCharacter, capsuleManPreset, castExtras, clipWeaponScale, gameplayClip, poseTrack, presetScale, stateCell, type CastId, type GameplayState } from '@sakugra/rig-core';

export const CAST_PRESETS_SOURCE = 'rig-core CAST_PRESETS, castExtras, appendCharacter, stateCell';

/** The cast pack, in rig-core's order. */
export const CAST_PRESET_IDS: readonly string[] = CAST_IDS;

/** What the preset preview can pose: the rest pose, or key 0..n of one gameplay state. */
export const PRESET_STATES: readonly string[] = ['rest', ...GAMEPLAY_STATES];

export interface CastPresetEntry {
  id: string;
  available: boolean;
  /** Where the preset comes from. */
  note: string;
  /** The preset's own cell and scale. */
  cell: [number, number];
  metres_per_texel: number;
  ramp_spec: string;
  /** Attire pieces `castExtras` adds to the body: shells, attachments and glows. */
  attire: { shells: number; attachments: number; glows: number };
  /** The poses this preset's skeleton can take: `rest`, and every gameplay state rig-core can build for it. */
  states: string[];
}

const STATES_OF = new Map<string, string[]>();

/**
 * Which of `PRESET_STATES` rig-core can pose for this preset, found by building each clip
 * (Capsule-Man has no feet, so rig-core builds none of the gameplay states for it).
 */
export function presetStates(preset: RigPreset): string[] {
  let have = STATES_OF.get(preset.id);
  if (!have) {
    have = ['rest'];
    for (const st of GAMEPLAY_STATES) {
      try {
        poseTrack(preset, gameplayClip(st, { preset }));
        have.push(st);
      } catch {
        // not a state of this skeleton
      }
    }
    STATES_OF.set(preset.id, have);
  }
  return [...have];
}

function entry(preset: RigPreset, note: string): CastPresetEntry {
  const x = castExtras(preset.id);
  return {
    id: preset.id,
    available: true,
    note,
    cell: [preset.cell[0], preset.cell[1]],
    metres_per_texel: preset.metres_per_texel,
    ramp_spec: preset.ramp_spec,
    attire: { shells: x.shells.length, attachments: x.attachments.length, glows: x.glows.length },
    states: presetStates(preset),
  };
}

export function listCastPresets(): CastPresetEntry[] {
  return [entry(capsuleManPreset(), 'rig-core capsuleManPreset (Phase 0.5 tracer figure, no attire)'), ...CAST_IDS.map((id) => entry(CAST_PRESETS[id](), 'rig-core CAST_PRESETS'))];
}

export function getCastPreset(id: string): RigPreset {
  if (id === 'capsule_man') return capsuleManPreset();
  if (!(CAST_IDS as readonly string[]).includes(id)) throw new Error(`unknown preset "${id}" (have: capsule_man, ${CAST_IDS.join(', ')})`);
  return CAST_PRESETS[id as CastId]();
}

/** A one-key clip holding the preset's rest pose (all pose rotations identity). */
export function restPoseClip(preset: RigPreset): MotionClip {
  const bone = preset.skeleton.bones[Math.min(1, preset.skeleton.bones.length - 1)].name;
  return {
    id: 'rest',
    fps: 1,
    base_tick_ms: BASE_TICK_MS,
    periodic: true,
    period_ms: BASE_TICK_MS,
    nominal_velocity: [0, 0, 0],
    view_bias: 0,
    cell: [preset.cell[0], preset.cell[1]],
    bones: [bone],
    keys: [{ t_ms: 0, rel_duration: 1, root_texels: [0, 0, 0], rot: [[0, 0, 0, 1] as Quat], flags: { contact_l: true, contact_r: true, hit: false, smear: false } }],
  };
}

export interface PresetScene {
  scene: FrameScene;
  track: PosedRigTrack;
  clip: MotionClip;
  /** `rest`, or the gameplay state posed. */
  state: string;
  key: number;
  keys: number;
  /** The cell this state bakes on for this preset (`stateCell`; the preset's own cell at rest). */
  cell: [number, number];
  /** Weapon drawn, or null; `weapon_note` says why an armed state came out unarmed. */
  weapon: string | null;
  weapon_note: string;
}

/**
 * The dressed preset in its rest pose, or at one key of a gameplay state. Armed states carry
 * rig-core's default weapon (the Moon-Crystal Greatsword) at the preset's scale.
 */
export function presetScene(preset: RigPreset, state: string = 'rest', key = 0): PresetScene {
  if (state === 'rest') {
    const clip = restPoseClip(preset);
    const track = poseTrack(preset, clip);
    const b = new FrameSceneBuilder(0, 0);
    appendCharacter(b, preset, track, track.key_ticks[0], { extras: castExtras(preset.id), t_ms: 0, period_ms: clip.period_ms });
    return { scene: b.finish(), track, clip, state, key: 0, keys: 1, cell: [preset.cell[0], preset.cell[1]], weapon: null, weapon_note: '' };
  }
  if (!(GAMEPLAY_STATES as readonly string[]).includes(state)) throw new Error(`unknown state "${state}" (have: ${PRESET_STATES.join(', ')})`);
  const st = state as GameplayState;
  const clip = gameplayClip(st, { preset });
  if (!Number.isInteger(key) || key < 0 || key >= clip.keys.length) throw new Error(`key ${key} is outside 0..${clip.keys.length - 1} of ${state}`);
  const track = poseTrack(preset, clip);
  let weapons: WeaponSpec[] | undefined;
  let weaponNote = '';
  if (STATE_SPECS[st].armed) {
    try {
      weapons = WEAPONS.moon_greatsword({ ramp_spec: preset.ramp_spec, scale: presetScale(preset) });
    } catch (e) {
      weaponNote = `drawn unarmed: ${(e as Error).message}`;
    }
  }
  const b = new FrameSceneBuilder(key, clip.keys[key].t_ms);
  appendCharacter(b, preset, track, track.key_ticks[key], {
    extras: castExtras(preset.id),
    weapons,
    weaponScale: weapons ? clipWeaponScale(st, 'moon_greatsword')?.[key] : undefined,
    t_ms: clip.keys[key].t_ms,
    period_ms: clip.period_ms,
  });
  return { scene: b.finish(), track, clip, state, key, keys: clip.keys.length, cell: stateCell(preset, st), weapon: weapons ? 'moon_greatsword' : null, weapon_note: weaponNote };
}
