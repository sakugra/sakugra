/**
 * Page-side client of the MediaPipe Worker. The worker is created on the first `start()`,
 * in the background: nothing here is awaited by the camera path. At most one frame is in
 * flight; frames offered meanwhile are dropped.
 *
 * `stop()` unloads it properly: the worker closes its landmarker, acknowledges, and only then
 * is the worker ended. Requests the browser refused inside the worker (the vendored bundle
 * tries to send a usage record when a task closes; the content security policy refuses it)
 * are kept in `refused` and shown by Portrait Forge.
 */
import { type LandmarkTask } from '../adapters/mediapipeVendor.ts';
import { type MediaPipeEvent, type MediaPipeRequest } from '../mediapipe.worker.ts';
import { type LandmarkSource } from './portraitForge.ts';

/** How long `stop()` waits for the worker to acknowledge the close before ending it anyway. */
const CLOSE_TIMEOUT_MS = 4000;

export interface RefusedRequest {
  /** What the browser reports as blocked (for an outside address: its origin or full address). */
  blocked: string;
  /** The policy directive that refused it. */
  directive: string;
}

export class MediaPipeClient implements LandmarkSource {
  state = 'idle';
  detail = 'not started: it starts in the background with the camera';
  /** Global scope class of the worker (`DedicatedWorkerGlobalScope`), once it has answered. */
  scope = '';
  results = 0;
  last = '';
  /** Points of the last result: x, y, z per landmark. */
  lastPoints: Float32Array | null = null;
  /** Subjects in the last result. */
  lastSubjects = 0;
  frameErrors = 0;
  /** Requests the browser refused inside the worker, in the order reported, over the life of this client. */
  readonly refused: RefusedRequest[] = [];
  /** Tasks this client closed (acknowledged by the worker with a loaded task). */
  closes = 0;
  /** Outcome of the last `stop()`: `closed`, `no_task`, `timeout`, or an error text. */
  lastClose = '';
  private worker: Worker | null = null;
  private busy = false;
  private nextId = 1;
  private closing: Promise<void> | null = null;
  private onClosed: ((ev: Extract<MediaPipeEvent, { type: 'closed' }>) => void) | null = null;
  private readonly listeners: (() => void)[] = [];
  private readonly task: LandmarkTask;
  private readonly make: () => Worker;

  constructor(make: () => Worker, task: LandmarkTask = 'face') {
    this.make = make;
    this.task = task;
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  start(): void {
    if (this.worker) return;
    try {
      this.worker = this.make();
    } catch (e) {
      this.state = 'error';
      this.detail = `the MediaPipe Worker could not be created: ${(e as Error).message}`;
      this.changed();
      return;
    }
    this.state = 'starting';
    this.detail = 'loading in the background';
    this.worker.onmessage = (e: MessageEvent<MediaPipeEvent>) => this.receive(e.data);
    this.worker.onerror = (e) => {
      this.state = 'error';
      this.detail = `the MediaPipe Worker failed: ${e.message || 'script error'}`;
      this.busy = false;
      this.changed();
    };
    this.worker.postMessage({ type: 'init', task: this.task } satisfies MediaPipeRequest);
    this.changed();
  }

  private receive(ev: MediaPipeEvent): void {
    if (ev.type === 'state') {
      if (this.closing) return;
      this.state = ev.state;
      this.detail = ev.detail;
      this.scope = ev.scope;
    } else if (ev.type === 'result') {
      this.busy = false;
      this.results++;
      this.lastPoints = ev.points;
      this.lastSubjects = ev.subjects;
      this.last = `${ev.subjects} subject${ev.subjects === 1 ? '' : 's'}, ${ev.points.length / 3} landmarks, ${Math.round(ev.ms)} ms`;
    } else if (ev.type === 'refused') {
      this.refused.push({ blocked: ev.blocked, directive: ev.directive });
    } else if (ev.type === 'closed') {
      this.onClosed?.(ev);
      return;
    } else {
      this.busy = false;
      this.frameErrors++;
      this.last = `frame error: ${ev.error}`;
    }
    this.changed();
  }

  /** Offer a frame (a playing video, or a canvas); dropped when the worker is busy or not ready. */
  offer(source: HTMLVideoElement | HTMLCanvasElement, t_ms: number): void {
    const width = 'videoWidth' in source ? source.videoWidth : source.width;
    if (this.state !== 'ready' || this.busy || !this.worker || width === 0) return;
    this.busy = true;
    const worker = this.worker;
    const id = this.nextId++;
    createImageBitmap(source).then(
      (bitmap) => worker.postMessage({ type: 'frame', id, bitmap, t_ms } satisfies MediaPipeRequest, [bitmap]),
      () => {
        this.busy = false;
      },
    );
  }

  /**
   * Unload: close the landmarker inside the worker, wait for its acknowledgement, then end
   * the worker. Resolves when the worker is gone. Safe to call in any state; a second call
   * while one is running returns the same promise.
   */
  stop(): Promise<void> {
    if (this.closing) return this.closing;
    const worker = this.worker;
    if (!worker) return Promise.resolve();
    this.state = 'closing';
    this.detail = 'closing the landmarker';
    this.changed();
    this.closing = new Promise<void>((done) => {
      const id = this.nextId++;
      const finish = (outcome: string, counted: boolean): void => {
        clearTimeout(timer);
        this.onClosed = null;
        worker.terminate();
        if (this.worker === worker) this.worker = null;
        this.busy = false;
        this.closing = null;
        if (counted) this.closes++;
        this.lastClose = outcome;
        this.state = 'idle';
        this.detail = outcome === 'closed' ? 'unloaded: the landmarker was closed and the worker ended' : outcome === 'no_task' ? 'stopped: no landmarker was loaded' : `stopped (${outcome})`;
        this.changed();
        done();
      };
      const timer = setTimeout(() => finish('timeout', false), CLOSE_TIMEOUT_MS);
      this.onClosed = (ev) => {
        if (ev.id !== id) return;
        finish(ev.error ? `close failed: ${ev.error}` : ev.had_task ? 'closed' : 'no_task', ev.had_task && !ev.error);
      };
      worker.postMessage({ type: 'close', id } satisfies MediaPipeRequest);
    });
    return this.closing;
  }
}
