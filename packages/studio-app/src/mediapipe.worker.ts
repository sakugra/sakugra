/**
 * The MediaPipe Worker: a module Web Worker that loads the vendored MediaPipe vision bundle
 * from this origin (`/vendor/mediapipe/`, served by the studio server from
 * `packages/mocap-bridge/vendor/mediapipe/`) and turns video frames into landmarks, off the
 * main thread and apart from the Render Kernel Worker.
 *
 * Nothing is loaded from a CDN. When the bundle is not vendored, the worker says so
 * (`unavailable`) and never produces a landmark. Landmarks are preview and capture input:
 * they do not reach an exported pixel except through recorded recipe parameters.
 *
 * The vendored bundle tries to send a usage record when a task is closed. The studio's
 * content security policy (`connect-src 'self'`) refuses that inside the browser. This worker
 * does not hide it: every refusal the browser reports to this worker scope is forwarded to
 * the page as a `refused` event, and `close` is acknowledged only after a short settle time,
 * so a refusal caused by the close arrives before the acknowledgement.
 */
import { MEDIAPIPE_FILES, requiredFiles, vendorUrl, type LandmarkTask } from './adapters/mediapipeVendor.ts';

/** How long the worker waits after closing a task before it acknowledges, so refusal events are delivered first. */
export const CLOSE_SETTLE_MS = 400;

export type MediaPipeRequest = { type: 'init'; task: LandmarkTask } | { type: 'frame'; id: number; bitmap: ImageBitmap; t_ms: number } | { type: 'close'; id?: number };

export type MediaPipeEvent =
  | { type: 'state'; state: 'starting' | 'ready' | 'unavailable' | 'error'; detail: string; scope: string }
  | { type: 'result'; id: number; t_ms: number; ms: number; subjects: number; /** x, y, z per landmark of the first subject (image-normalised). */ points: Float32Array }
  | { type: 'frame_error'; id: number; error: string }
  /** The browser refused a request made inside this worker (content security policy). */
  | { type: 'refused'; blocked: string; directive: string }
  /** Answer to `close`. `had_task` is false when no landmarker was loaded. */
  | { type: 'closed'; id: number; had_task: boolean; error: string | null };

interface Landmarker {
  detectForVideo: (image: ImageBitmap, t_ms: number) => { faceLandmarks?: { x: number; y: number; z: number }[][]; landmarks?: { x: number; y: number; z: number }[][] };
  close: () => void;
}
interface LandmarkerClass {
  createFromOptions: (fileset: { wasmLoaderPath: string; wasmBinaryPath: string }, options: Record<string, unknown>) => Promise<Landmarker>;
}

const scope = (self as unknown as { constructor: { name: string } }).constructor.name;
const post = (ev: MediaPipeEvent, transfer: Transferable[] = []): void => (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(ev, transfer);
let landmarker: Landmarker | null = null;
let started = false;

self.addEventListener('securitypolicyviolation', (e) => {
  const v = e as unknown as { blockedURI?: string; effectiveDirective?: string; violatedDirective?: string };
  post({ type: 'refused', blocked: String(v.blockedURI ?? ''), directive: String(v.effectiveDirective ?? v.violatedDirective ?? '') });
});

async function init(task: LandmarkTask): Promise<void> {
  if (started) return;
  started = true;
  post({ type: 'state', state: 'starting', detail: `checking ${vendorUrl('')} for the ${task} landmarker`, scope });
  const missing: string[] = [];
  for (const f of requiredFiles(task)) {
    try {
      const r = await fetch(vendorUrl(f), { method: 'HEAD', cache: 'no-store' });
      if (!r.ok) missing.push(f);
    } catch {
      missing.push(f);
    }
  }
  if (missing.length > 0) {
    post({ type: 'state', state: 'unavailable', detail: `not available in this build: the MediaPipe bundle is not vendored (missing ${missing.join(', ')})`, scope });
    return;
  }
  try {
    const vision = (await import(/* @vite-ignore */ vendorUrl(MEDIAPIPE_FILES.bundle))) as Record<string, LandmarkerClass | undefined>;
    const name = task === 'face' ? 'FaceLandmarker' : task === 'pose' ? 'PoseLandmarker' : 'HandLandmarker';
    const cls = vision[name];
    if (!cls) throw new Error(`the vendored bundle has no ${name}`);
    const count = task === 'face' ? { numFaces: 1 } : task === 'pose' ? { numPoses: 1 } : { numHands: 1 };
    landmarker = await cls.createFromOptions(
      // the ES-module loader: a module worker cannot importScripts, and the bundle then imports this file
      { wasmLoaderPath: vendorUrl(MEDIAPIPE_FILES.wasm_loader), wasmBinaryPath: vendorUrl(MEDIAPIPE_FILES.wasm_binary) },
      { baseOptions: { modelAssetPath: vendorUrl(MEDIAPIPE_FILES.models[task]), delegate: 'CPU' }, runningMode: 'VIDEO', ...count },
    );
    post({ type: 'state', state: 'ready', detail: `${name} loaded from ${vendorUrl('')} (CPU delegate)`, scope });
  } catch (e) {
    post({ type: 'state', state: 'error', detail: `MediaPipe failed to start: ${String((e as Error).message ?? e).slice(0, 300)}`, scope });
  }
}

function close(id: number): void {
  const had = landmarker !== null;
  let error: string | null = null;
  try {
    landmarker?.close();
  } catch (e) {
    error = String((e as Error).message ?? e).slice(0, 200);
  }
  landmarker = null;
  setTimeout(() => post({ type: 'closed', id, had_task: had, error }), had ? CLOSE_SETTLE_MS : 0);
}

self.onmessage = (e: MessageEvent<MediaPipeRequest>): void => {
  const req = e.data;
  if (req.type === 'init') void init(req.task);
  else if (req.type === 'close') close(req.id ?? 0);
  else if (req.type === 'frame') {
    const t0 = performance.now();
    try {
      if (!landmarker) throw new Error('the landmarker is not ready');
      const r = landmarker.detectForVideo(req.bitmap, req.t_ms);
      const all = r.faceLandmarks ?? r.landmarks ?? [];
      const first = all[0] ?? [];
      const points = new Float32Array(first.length * 3);
      first.forEach((p, i) => points.set([p.x, p.y, p.z], i * 3));
      post({ type: 'result', id: req.id, t_ms: req.t_ms, ms: performance.now() - t0, subjects: all.length, points }, [points.buffer]);
    } catch (err) {
      post({ type: 'frame_error', id: req.id, error: String((err as Error).message ?? err).slice(0, 200) });
    } finally {
      req.bitmap.close();
    }
  }
};
