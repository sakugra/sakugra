import { vAdd, vCross, vDot, vScale, type FilmDoc, type Vec3 } from '@sakugra/contracts';
import { evalNullRigs, mat4Axis, mat4Origin, mat4TransformPoint, resolveStageTransform, stageCameraFrame } from '@sakugra/pixel-renderer';
import { perspectiveCamera } from './filmDocEditor.ts';

/** Map normalized preview movement to the layer's local translation at its current view depth. */
export function filmScreenNudge(film: FilmDoc, id: string, frame: number, dx: number, dy: number, aspect: number) {
  const stage = film.lanes.stage;
  const layer = stage?.layers.find((entry) => entry.id === id);
  const shot = film.lanes.shots.find((entry) => frame >= entry.fromFrame && frame <= entry.toFrame);
  if (!layer || !shot) return;
  const camera = stageCameraFrame(perspectiveCamera(shot), frame, aspect);
  const rigs = evalNullRigs(stage?.nullRigs, frame);
  const { world } = resolveStageTransform(layer.transform, frame, rigs, camera);
  const depth = -mat4TransformPoint(camera.view, mat4Origin(world))[2];
  if (depth <= 0) return;
  const { right, up } = camera.basis;
  const shift = vAdd(vScale(right, 2 * dx * depth / camera.projection[0]), vScale(up, 2 * dy * depth / camera.projection[5]));
  const parent = layer.transform.parentNullId && rigs.get(layer.transform.parentNullId);
  let local: Vec3 = shift;
  if (parent) {
    const x = mat4Axis(parent, 0);
    const y = mat4Axis(parent, 1);
    const z = mat4Axis(parent, 2);
    const cross = [vCross(y, z), vCross(z, x), vCross(x, y)];
    const determinant = vDot(x, cross[0]);
    if (Math.abs(determinant) <= 1e-12) return;
    local = [vDot(shift, cross[0]) / determinant, vDot(shift, cross[1]) / determinant, vDot(shift, cross[2]) / determinant];
  }
  return { x: local[0], y: local[1], z: local[2] };
}
