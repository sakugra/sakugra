/** Shared types of the nine shinobi state evaluators. */
import type { MotionClip, Vec3 } from '@sakugra/contracts';
import type { PosedKey } from '@sakugra/rig-core';
import type { WindSpec } from './cloth.ts';

export const STATE_IDS = [
  'idle_breath',
  'run_dash',
  'wall_cling_jump',
  'light_3hit_combo',
  'iaijutsu_unsheathe_slash',
  'aerial_kunai_volley',
  'smoke_parry_counter',
  'hit_stagger',
  'defeat_kneel',
] as const;
export type StateId = (typeof STATE_IDS)[number];

/** Combat timing phase of a key (the brief's frame chart is generated from these). */
export type Phase = 'loop' | 'anticipation' | 'active' | 'impact' | 'recovery' | 'air' | 'hold';

/** Style Cartridge ids the iaijutsu showcase keys ask for (declared in @sakugra/contracts). */
export const STYLE_HOOK = {
  linocut: 'carved_linocut', // B08
  risograph: 'risograph_2ink', // B10
  halftone: 'comic_halftone_12fps', // D18
  impact: 'raw_sakuga_impact', // D19
} as const;

export interface KeyMeta {
  phase: Phase;
  /** Where the katana's single socket is on this key. */
  katana: 'sheathed' | 'drawn';
  /** A dagger is held in the off-hand socket. */
  kunai: boolean;
  /** Smoke age 0..1 (absent = no smoke). */
  smoke?: number;
  /** Style Cartridge the key requests from the renderer (absent = the base pixel look). */
  style?: string;
  /** Integer hold weight on the clip's frame time (the engine's rel_duration). */
  hold: number;
  note: string;
}

/** One authored key: the pose plus its gameplay meaning. */
export interface StateKey {
  key: PosedKey;
  meta: KeyMeta;
}

export interface StateSpec {
  id: StateId;
  fps: number;
  loop: boolean;
  /** Key index of the pose the preview batch renders. */
  climax: number;
  /** Ambient wind the cloth is simulated in for this state. */
  wind: WindSpec;
  /** In-place travel speed the cycle stands for, m/s along +Z (the cloth sees it as headwind). */
  speed?: number;
  /** The projectile fan: released `lead` of a key interval before `key`, along `aim`, fanned about `axis`. */
  volley?: { key: number; lead: number; aim: Vec3; axis: Vec3 };
  /** World point the smoke burst is left at, adult-scale metres. */
  smokeAt?: Vec3;
}

export interface StateEval extends StateSpec {
  clip: MotionClip;
  meta: KeyMeta[];
  /** Milliseconds each key is shown: hold x frame time. */
  key_ms: number[];
}

/** Display frames at 60 fps for a key shown `ms` milliseconds. */
export const frames60 = (ms: number): number => Math.floor((ms * 60) / 1000 + 0.5);
