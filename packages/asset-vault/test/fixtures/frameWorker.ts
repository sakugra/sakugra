import { serveFrameSlices } from '../../src/pool.ts';

serveFrameSlices((frame, data) => {
  if ((data as { throwOn?: number }).throwOn === frame) throw new Error(`boom on ${frame}`);
  const buf = new Uint8Array(4).fill(frame & 255);
  return { square: frame * frame, buf };
}, (d) => [d.buf.buffer as ArrayBuffer]);
