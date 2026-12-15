/**
 * Cinematography Shot Grammar (`shotGrammar.ts`) for Frontier-Model Stage Direction.
 *
 * Solves named shot framings (`EXTREME_WIDE`, `FULL_BODY`, `COWBOY_SHOT`, `CHEST_BUST`,
 * `EXTREME_CLOSEUP_FACE`, `EXTREME_CLOSEUP_HAND`, `DUTCH_LOW_HERO`) into exact `StageCameraSpec`
 * frustums locked to a subject position/height so generated cuts never clip heads or weapons.
 */
import { DEG2RAD, cos, sin, type StageCameraSpec } from '@sakugra/contracts';

export type ShotFraming =
  | 'EXTREME_WIDE'
  | 'FULL_BODY'
  | 'COWBOY_SHOT'
  | 'CHEST_BUST'
  | 'EXTREME_CLOSEUP_FACE'
  | 'EXTREME_CLOSEUP_HAND'
  | 'DUTCH_LOW_HERO';

export const SHOT_FRAMINGS: readonly ShotFraming[] = [
  'EXTREME_WIDE',
  'FULL_BODY',
  'COWBOY_SHOT',
  'CHEST_BUST',
  'EXTREME_CLOSEUP_FACE',
  'EXTREME_CLOSEUP_HAND',
  'DUTCH_LOW_HERO',
] as const;

export interface ShotSpec {
  id: string;
  name?: string;
  framing: ShotFraming;
  subjectPos?: readonly [number, number, number];
  subjectHeightM?: number;
  azimuthDeg?: number;
  elevationDeg?: number;
  leadRoom?: number;
  rollDeg?: number;
  shakeAmp?: number;
}

const FRAMING_PRESETS: Record<
  ShotFraming,
  { targetFracY: number; distMul: number; fovDeg: number; defaultElevDeg: number; defaultRollDeg: number; defaultShake: number }
> = {
  EXTREME_WIDE: { targetFracY: 0.56, distMul: 2.35, fovDeg: 54, defaultElevDeg: 10, defaultRollDeg: 0, defaultShake: 0.01 },
  FULL_BODY: { targetFracY: 0.55, distMul: 1.55, fovDeg: 45, defaultElevDeg: 6, defaultRollDeg: 0, defaultShake: 0.015 },
  COWBOY_SHOT: { targetFracY: 0.66, distMul: 1.05, fovDeg: 42, defaultElevDeg: 4, defaultRollDeg: 0, defaultShake: 0.02 },
  CHEST_BUST: { targetFracY: 0.8, distMul: 0.68, fovDeg: 38, defaultElevDeg: 3, defaultRollDeg: 0, defaultShake: 0.015 },
  EXTREME_CLOSEUP_FACE: { targetFracY: 0.9, distMul: 0.42, fovDeg: 32, defaultElevDeg: 2, defaultRollDeg: 0, defaultShake: 0.01 },
  EXTREME_CLOSEUP_HAND: { targetFracY: 0.6, distMul: 0.52, fovDeg: 36, defaultElevDeg: 8, defaultRollDeg: -3, defaultShake: 0.035 },
  DUTCH_LOW_HERO: { targetFracY: 0.64, distMul: 1.18, fovDeg: 50, defaultElevDeg: -16, defaultRollDeg: -7, defaultShake: 0.03 },
};

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export function solveShotCamera(spec: ShotSpec): StageCameraSpec {
  const preset = FRAMING_PRESETS[spec.framing];
  const sub = spec.subjectPos ?? [0, 0, 0];
  const h = Math.max(0.4, spec.subjectHeightM ?? 1.8);
  const az = (spec.azimuthDeg ?? 18) * DEG2RAD;
  const el = (spec.elevationDeg ?? preset.defaultElevDeg) * DEG2RAD;
  const dist = Math.max(0.35, h * preset.distMul);
  const lead = spec.leadRoom ?? 0;

  // Target point on subject + lateral lead room perpendicular to camera azimuth
  const rightX = cos(az);
  const rightZ = -sin(az);
  const tx = sub[0] + rightX * lead;
  const ty = sub[1] + (spec.framing === 'EXTREME_CLOSEUP_HAND' && sub[1] > 0.3 ? 0 : h * preset.targetFracY);
  const tz = sub[2] + rightZ * lead;

  const horiz = dist * cos(el);
  const ex = tx + sin(az) * horiz;
  const ey = Math.max(0.12, ty + dist * sin(el));
  const ez = tz + cos(az) * horiz;

  return {
    id: spec.id,
    name: spec.name ?? `${spec.framing} (${spec.id})`,
    fov: preset.fovDeg,
    position: [r3(ex), r3(ey), r3(ez)],
    target: [r3(tx), r3(ty), r3(tz)],
    rollDeg: spec.rollDeg ?? preset.defaultRollDeg,
    handheldShake: spec.shakeAmp ?? preset.defaultShake,
  };
}
