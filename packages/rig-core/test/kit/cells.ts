/**
 * Render single cells of a FrameScene with the real renderer (read-only import), for tests
 * that compare what the 8 cameras actually see.
 */
import { FrameSceneBuilder, RAMP_SPECS, standardCamera, type FrameScene, type MotionClip, type RigPreset } from '@sakugra/contracts';
import { SAKUGRA_PIXEL, renderCell, type CellResult } from '../../../pixel-renderer/src/index.ts';
import { appendCharacter, poseTrack, type CharacterOptions } from '../../src/index.ts';

/** FrameScene of key `k` of a clip. */
export function sceneOf(preset: RigPreset, clip: MotionClip, k: number, o: CharacterOptions = {}): FrameScene {
  const track = poseTrack(preset, clip);
  const b = new FrameSceneBuilder(k, clip.keys[k].t_ms);
  appendCharacter(b, preset, track, track.key_ticks[k], { t_ms: clip.keys[k].t_ms, period_ms: clip.period_ms, ...o });
  return b.finish();
}

/** The 8 direction cells of a scene (meshes drawn as meshes: no stroke-mode switching). */
export function renderRows(scene: FrameScene, preset: RigPreset, cell: [number, number]): CellResult[] {
  const cam = standardCamera(cell[0], cell[1], preset.metres_per_texel);
  const ramps = RAMP_SPECS[preset.ramp_spec];
  const out: CellResult[] = [];
  for (let row = 0; row < 8; row++) out.push(renderCell(scene, cam, row, SAKUGRA_PIXEL, ramps, new Map()));
  return out;
}

/** Texels whose diffuse palette index differs between two cells. */
export function cellDiff(a: CellResult, b: CellResult): number {
  let n = 0;
  for (let i = 0; i < a.index.length; i++) if (a.index[i] !== b.index[i]) n++;
  return n;
}
