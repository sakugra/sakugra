import { workerData } from 'node:worker_threads';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import {
  BURIN_NOCTURNE_PICTURE_LANE, createPictureFrameRenderer,
  type PictureLaneContext, type PictureLaneModule, type PictureLanePlugin,
} from './pictureLane.ts';

export interface PictureLaneWorkerData {
  lane: Omit<PictureLaneModule, 'module'> & { module: string };
  context: Omit<PictureLaneContext, 'frame' | 'query'>;
  startFrame: number;
}

const { lane, context, startFrame } = workerData as PictureLaneWorkerData;
const module = await import(lane.module);
const exported = module[lane.exportName ?? 'default'] as PictureLanePlugin
  | ((data: unknown) => PictureLanePlugin | Promise<PictureLanePlugin>) | undefined;
const plugin = typeof exported === 'function' ? await exported(lane.data) : exported;
if (!plugin || plugin.id !== lane.id || typeof plugin.renderFrame !== 'function') {
  throw new Error(`picture lane module ${lane.module} must export plugin "${lane.id}" or its factory`);
}
const render = createPictureFrameRenderer(plugin, context);
serveFrameSlices((job) => {
  const rgba = render(startFrame + job);
  // External plugins can reuse views or shared raster buffers across frames.
  return { rgba: plugin === BURIN_NOCTURNE_PICTURE_LANE ? rgba : new Uint8Array(rgba) };
}, ({ rgba }) => [rgba.buffer as ArrayBuffer]);
