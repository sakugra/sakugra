export {
  createStageTimelineQuery,
  evaluateBurinStageAtFrame,
  type BurinStageFrameState,
} from './timelineStage.ts';

export {
  BURIN_NOCTURNE_PALETTE,
  renderBurinNocturneFrame,
  renderBurinNocturneRange,
  type BurinNocturneRenderOptions,
} from './burinNocturneRender.ts';

export {
  DEFAULT_PICTURE_LANE_ID,
  BURIN_NOCTURNE_PICTURE_LANE,
  PictureLaneRegistry,
  type PictureLaneContext,
  type PictureLaneModule,
  type PictureLanePlugin,
  type PictureLaneRegistration,
  type PictureLaneSelection,
} from './pictureLane.ts';
export { runPictureLaneFrames, type RunPictureLaneFramesOptions } from './runPictureLaneFrames.ts';
export { renderMusicVideo as renderMusicVideoWithPictureLane, type PictureLaneMusicVideoOptions } from './renderMusicVideo.ts';
