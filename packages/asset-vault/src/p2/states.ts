/**
 * The nine playable shinobi states. `evalState(id)` is deterministic: the same rig gives the
 * same MotionClip bytes on every runtime (detMath trig, integer-texel root, 5 ms base tick).
 */
import type { RigPreset } from '@sakugra/contracts';
import { assembleClip, frameMs } from '@sakugra/rig-core';
import { makeKit, type Kit } from './poseKit.ts';
import { SHINOBI_CELL } from './rig.ts';
import { iaijutsuUnsheatheSlash, light3HitCombo, SMOKE_AT, smokeParryCounter } from './statesAttack.ts';
import { aerialKunaiVolley, dashSpeed, defeatKneel, hitStagger, idleBreath, runDash, VOLLEY_AIM, VOLLEY_AXIS, wallClingJump } from './statesMove.ts';
import { STATE_IDS, type StateEval, type StateId, type StateKey, type StateSpec } from './stateTypes.ts';

export * from './stateTypes.ts';

const BUILD: Record<StateId, (kit: Kit) => StateKey[]> = {
  idle_breath: idleBreath,
  run_dash: runDash,
  wall_cling_jump: wallClingJump,
  light_3hit_combo: light3HitCombo,
  iaijutsu_unsheathe_slash: iaijutsuUnsheatheSlash,
  aerial_kunai_volley: aerialKunaiVolley,
  smoke_parry_counter: smokeParryCounter,
  hit_stagger: hitStagger,
  defeat_kneel: defeatKneel,
};

/** fps, loop, the preview key and the wind each state's cloth is simulated in. */
export const STATE_TABLE: Record<StateId, StateSpec> = {
  idle_breath: { id: 'idle_breath', fps: 6, loop: true, climax: 1, wind: { base: [-0.5, 0, -1.5], curl_amp: 0.55 } },
  run_dash: { id: 'run_dash', fps: 18, loop: true, climax: 2, wind: { base: [0, 0, -0.6], curl_amp: 0.4 } },
  wall_cling_jump: { id: 'wall_cling_jump', fps: 12, loop: false, climax: 4, wind: { base: [0, 0, -0.6], curl_amp: 0.4 } },
  light_3hit_combo: { id: 'light_3hit_combo', fps: 20, loop: false, climax: 8, wind: { base: [-0.3, 0, -0.9], curl_amp: 0.45 } },
  iaijutsu_unsheathe_slash: { id: 'iaijutsu_unsheathe_slash', fps: 24, loop: false, climax: 4, wind: { base: [-0.3, 0, -0.9], curl_amp: 0.45 } },
  aerial_kunai_volley: { id: 'aerial_kunai_volley', fps: 16, loop: false, climax: 4, wind: { base: [0, 0, -0.8], curl_amp: 0.4 }, volley: { key: 3, lead: 0.6, aim: VOLLEY_AIM, axis: VOLLEY_AXIS } },
  smoke_parry_counter: { id: 'smoke_parry_counter', fps: 18, loop: false, climax: 5, wind: { base: [-0.2, 0, -0.7], curl_amp: 0.45 }, smokeAt: SMOKE_AT },
  hit_stagger: { id: 'hit_stagger', fps: 14, loop: false, climax: 1, wind: { base: [-0.3, 0, -0.8], curl_amp: 0.45 } },
  defeat_kneel: { id: 'defeat_kneel', fps: 10, loop: false, climax: 5, wind: { base: [-0.6, 0, -1.0], curl_amp: 0.5 } },
};

/** Evaluate one state on a rig: the contract MotionClip plus the per-key gameplay meaning. */
export function evalState(id: StateId, preset: RigPreset, kit: Kit = makeKit(preset)): StateEval {
  const spec = STATE_TABLE[id];
  const keys = BUILD[id](kit);
  const dt = frameMs(spec.fps);
  const speed = id === 'run_dash' ? dashSpeed(kit, dt) : 0;
  const clip = assembleClip(preset, { id, fps: spec.fps, periodic: spec.loop, cell: SHINOBI_CELL, nominal_velocity: [0, 0, speed], rel_durations: keys.map((k) => k.meta.hold) }, keys.map((k) => k.key));
  return { ...spec, speed, clip, meta: keys.map((k) => k.meta), key_ms: keys.map((k) => k.meta.hold * dt) };
}

export function evalAllStates(preset: RigPreset): StateEval[] {
  const kit = makeKit(preset);
  return STATE_IDS.map((id) => evalState(id, preset, kit));
}
