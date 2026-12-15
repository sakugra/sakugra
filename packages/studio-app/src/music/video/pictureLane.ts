import type { Timeline, TimelineQuery } from '@sakugra/contracts';
import { renderBurinNocturneFrame } from './burinNocturneRender.ts';
import { createStageTimelineQuery } from './timelineStage.ts';

export interface PictureLaneContext {
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  readonly timeline: Timeline;
  readonly query: TimelineQuery;
}

export interface PictureLanePlugin {
  readonly id: string;
  /** Row-major RGBA8, exactly width * height * 4 bytes. Frames can be rendered in any order. */
  renderFrame(ctx: PictureLaneContext): Uint8Array;
}

/** An importable plugin or factory. Each worker receives a structuredClone() copy of the data. */
export interface PictureLaneModule {
  readonly id: string;
  readonly module: URL;
  readonly exportName?: string;
  readonly data?: unknown;
}

export type PictureLaneRegistration = PictureLanePlugin | PictureLaneModule;
export type PictureLaneSelection = string | PictureLaneRegistration;

export const DEFAULT_PICTURE_LANE_ID = 'burin_nocturne_b07';
export const BURIN_NOCTURNE_PICTURE_LANE: PictureLanePlugin = {
  id: DEFAULT_PICTURE_LANE_ID,
  renderFrame: ({ frame, width, height, timeline, query }) =>
    renderBurinNocturneFrame(frame, width, height, timeline, { query }),
};

const builtin: PictureLaneModule = {
  id: DEFAULT_PICTURE_LANE_ID,
  module: new URL('./pictureLane.ts', import.meta.url),
  exportName: 'BURIN_NOCTURNE_PICTURE_LANE',
};

/** Registry instances are scoped to a caller. The B07 default is present in every instance. */
export class PictureLaneRegistry {
  private readonly lanes = new Map<string, PictureLaneRegistration>([[builtin.id, builtin]]);

  register(lane: PictureLaneRegistration): this {
    if (!lane.id.trim()) throw new Error('picture lane id must be nonempty');
    if (this.lanes.has(lane.id)) throw new Error(`picture lane "${lane.id}" is already registered`);
    this.lanes.set(lane.id, lane);
    return this;
  }

  resolve(selection: PictureLaneSelection = DEFAULT_PICTURE_LANE_ID): PictureLaneRegistration {
    if (typeof selection !== 'string') return selection;
    const lane = this.lanes.get(selection);
    if (!lane) throw new Error(`unknown picture lane "${selection}"`);
    return lane;
  }
}

export function createPictureFrameRenderer(
  plugin: PictureLanePlugin, context: Omit<PictureLaneContext, 'frame' | 'query'>,
): (frame: number) => Uint8Array {
  const query = createStageTimelineQuery(context.timeline);
  return (frame) => {
    const rgba = plugin.renderFrame({ ...context, query, frame });
    const bytes = context.width * context.height * 4;
    if (!(rgba instanceof Uint8Array) || rgba.byteLength !== bytes) {
      throw new Error(`picture lane "${plugin.id}" frame ${frame} must return ${bytes} bytes of RGBA8`);
    }
    return rgba;
  };
}
