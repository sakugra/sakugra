import { workerData } from 'node:worker_threads';
import { serveFrameSlices } from '@sakugra/asset-vault/node';
import { renderTimelineFrame, type FilmFrameInput } from './filmFrame.ts';

const input = workerData as FilmFrameInput;
serveFrameSlices((frame) => renderTimelineFrame(input, frame), ({ rgba }) => [rgba.buffer as ArrayBuffer]);
