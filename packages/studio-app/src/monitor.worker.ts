/**
 * Scene & AI Monitor render Worker: renders one starter-scene frame per message (`monitorScenes.ts`),
 * off the page's main thread, and hands the RGBA back as a transferable. `MonitorWorkerPool`
 * (`ui/sceneMonitor.ts`) runs up to 6 of these with one frame in flight each, so every answer
 * (frame or error) must echo `id`, `key` and `frame`: that is how the pool frees the worker and how
 * the monitor files the frame by index.
 */
import { renderMonitorFrame, type MonitorFrameRequest } from './monitorScenes.ts';

interface Req extends MonitorFrameRequest {
  id: number;
  key: string;
}

const scope = self as unknown as { onmessage: ((e: MessageEvent<Req>) => void) | null; postMessage: (msg: unknown, transfer?: Transferable[]) => void };

scope.onmessage = (e) => {
  const r = e.data;
  const t0 = performance.now();
  try {
    const f = renderMonitorFrame(r);
    // a private copy: some passes hand back pooled buffers, and a transfer would detach them
    const rgba = f.rgba.slice();
    const transfers: Transferable[] = [rgba.buffer];
    if (f.gbuffer) {
      transfers.push(f.gbuffer.diffuseRgba.buffer);
      if (f.gbuffer.normalRgba) transfers.push(f.gbuffer.normalRgba.buffer);
      if (f.gbuffer.partIds) transfers.push(f.gbuffer.partIds.buffer);
      if (f.gbuffer.shadowMask) transfers.push(f.gbuffer.shadowMask.buffer);
      if (f.gbuffer.nativeRgba) transfers.push(f.gbuffer.nativeRgba.buffer);
    }
    scope.postMessage({ id: r.id, key: r.key, frame: r.frame, ms: performance.now() - t0, ...f, rgba }, transfers);
  } catch (err) {
    scope.postMessage({ id: r.id, key: r.key, frame: r.frame, error: String((err as Error).message ?? err) });
  }
};
