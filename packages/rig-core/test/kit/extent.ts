import { cameraBasis, projectPoint, type CameraSpec, type FrameScene } from '@sakugra/contracts';

export interface Extent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Projected bounds of every mesh vertex and stroke end of a scene over the 8 standard directions, texels. */
export function sceneExtent(scene: FrameScene, cam: CameraSpec): Extent {
  const e: Extent = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const out = [0, 0, 0];
  const add = (p: ArrayLike<number>, o: number, basis: ReturnType<typeof cameraBasis>): void => {
    projectPoint(cam, basis, [p[o], p[o + 1], p[o + 2]], out);
    e.minX = Math.min(e.minX, out[0]);
    e.maxX = Math.max(e.maxX, out[0]);
    e.minY = Math.min(e.minY, out[1]);
    e.maxY = Math.max(e.maxY, out[1]);
  };
  for (let d = 0; d < 8; d++) {
    const basis = cameraBasis(cam, d);
    for (let i = 0; i < scene.positions.length; i += 3) add(scene.positions, i, basis);
    for (let i = 0; i < scene.strokeEnds.length; i += 3) add(scene.strokeEnds, i, basis);
  }
  return e;
}

/** True when the scene keeps `margin` texels clear of every cell edge in all 8 directions. */
export function fitsCell(scene: FrameScene, cam: CameraSpec, margin = 2): boolean {
  const e = sceneExtent(scene, cam);
  return e.minX >= margin && e.minY >= margin && e.maxX <= cam.cell_w - margin && e.maxY <= cam.cell_h - margin;
}
