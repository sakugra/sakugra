/**
 * worker_threads frame-slice render pool, promoted from P1 (`scripts/render_film.ts` + `render_worker.ts`).
 * Kept import-light so worker threads load only this file plus their own renderer.
 */
import { parentPort, Worker, workerData } from 'node:worker_threads';


export interface FramePoolOptions<D> {
  /** Worker module URL; the module calls `serveFrameSlices`. */
  worker: URL;
  frames: readonly number[];
  workers: number;
  workerData?: unknown;
  /**
   * Most frames dispatched but not yet through `onFrame` (default 2 per worker). Bounds the reorder buffer when
   * `onFrame` (an encoder pipe) is slower than the workers or one frame is slow; idle workers park until it drains.
   */
  maxInFlight?: number;
  /** Called in frame order (results are buffered until their turn). */
  onFrame: (frame: number, done: D) => void | Promise<void>;
}

/**
 * Fan frames out over `workers` threads and deliver results strictly in the order of `frames`
 * (so an encoder pipe can stream them). Rejects on the first worker error.
 */
export function renderFramePool<D>(o: FramePoolOptions<D>): Promise<void> {
  const n = o.frames.length;
  if (n === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    // Keyed by slot (position in `frames`), so duplicate frame numbers still stream correctly.
    const pending = new Map<number, D>();
    let next = 0, sent = 0, written = 0, settled = false, chain = Promise.resolve();
    const pool: Worker[] = [], idle: Worker[] = [];
    const nw = Math.max(1, Math.min(o.workers, n)), cap = Math.max(1, o.maxInFlight ?? 2 * nw);
    const end = (e?: unknown): void => {
      if (settled) return;
      settled = true;
      for (const w of pool) void w.terminate();
      if (e === undefined) resolve();
      else reject(e instanceof Error ? e : new Error(String(e)));
    };
    // Backpressure: a worker that would run more than `cap` frames ahead of `onFrame` parks until a write lands.
    const feed = (w: Worker): void => {
      if (sent >= n) w.postMessage(null);
      else if (sent - written >= cap) idle.push(w);
      else {
        const slot = sent++;
        w.postMessage({ slot, frame: o.frames[slot] });
      }
    };
    const wrote = (): void => {
      written++;
      while (idle.length && (sent >= n || sent - written < cap)) feed(idle.shift()!);
    };
    for (let k = 0; k < nw; k++) {
      const w = new Worker(o.worker, { workerData: o.workerData });
      pool.push(w);
      w.on('message', (m: { slot: number; done: D }) => {
        pending.set(m.slot, m.done);
        feed(w);
        while (pending.has(next)) {
          const i = next++;
          const d = pending.get(i)!;
          pending.delete(i);
          chain = chain.then(async () => {
            if (settled) return;
            await o.onFrame(o.frames[i], d);
            wrote();
          });
          chain.catch(end); // a failed onFrame must not leave parked workers waiting for a drain
        }
        if (next === n) chain.then(() => end(), end);
      });
      w.on('error', end);
      w.on('exit', (code) => {
        if (code !== 0) end(new Error(`render worker exited with code ${code}`));
      });
      feed(w);
    }
  });
}

/**
 * Worker side: answer each frame job with `render(frame, workerData)`; ArrayBuffers listed by
 * `transfer` move zero-copy back to the main thread.
 */
export function serveFrameSlices<D>(render: (frame: number, data: unknown) => D, transfer: (d: D) => ArrayBuffer[] = () => []): void {
  const port = parentPort;
  if (!port) throw new Error('serveFrameSlices must run inside a worker_threads Worker');
  port.on('message', (job: { slot: number; frame: number } | null) => {
    if (job === null) return port.close();
    const done = render(job.frame, workerData);
    port.postMessage({ slot: job.slot, done }, transfer(done));
  });
}
