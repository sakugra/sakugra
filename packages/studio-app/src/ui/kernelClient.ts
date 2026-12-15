/**
 * Page-side client of the Render Kernel Worker: request ids, promises, the event stream of
 * a live job, and cancellation. A cancel is cooperative first (the worker checks between
 * cells); if the worker does not acknowledge in time (it is inside a long synchronous
 * stage), the worker is terminated and a fresh one is started.
 */
import { type PixelPatch } from '@sakugra/contracts';
import { type TexelExplanation } from '../adapters/explainTexel.ts';
import { type BakeReply, type BakeRequest, type JobRequest, type KernelEvent, type KernelEventOf, type KernelRequest } from '../kernel/protocol.ts';

export type JobEnd = KernelEventOf<'done'> | KernelEventOf<'cancelled'> | KernelEventOf<'error'>;

export interface JobHandle {
  id: number;
  /** Resolves with the terminal event: `done`, `cancelled` or `error`. Never rejects. */
  end: Promise<JobEnd>;
  /** Ask the job to stop. Falls back to restarting the worker after `hardAfterMs`. */
  cancel: (hardAfterMs?: number) => void;
}

interface PendingJob {
  on: (ev: KernelEvent) => void;
  finish: (ev: JobEnd) => void;
  cells: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export class KernelClient {
  private worker: Worker;
  private readonly make: () => Worker;
  private nextId = 1;
  private readonly bakes = new Map<number, (r: BakeReply) => void>();
  private readonly calls = new Map<number, { done: (ev: KernelEvent) => void; fail: (e: Error) => void }>();
  private readonly jobs = new Map<number, PendingJob>();
  /** Times the worker had to be terminated to stop a job. */
  restarts = 0;

  constructor(make: () => Worker) {
    this.make = make;
    this.worker = this.start();
  }

  private start(): Worker {
    const w = this.make();
    w.onmessage = (e: MessageEvent<BakeReply | KernelEvent>) => this.receive(e.data);
    w.onerror = (e) => this.failAll(e.message || 'worker failed to start');
    return w;
  }

  private receive(data: BakeReply | KernelEvent): void {
    if (typeof (data as { type?: unknown }).type !== 'string') {
      const r = data as BakeReply;
      this.bakes.get(r.id)?.(r);
      this.bakes.delete(r.id);
      return;
    }
    const ev = data as KernelEvent;
    const job = this.jobs.get(ev.id);
    if (job) {
      if (ev.type === 'cell') job.cells++;
      job.on(ev);
      if (ev.type === 'done' || ev.type === 'cancelled' || ev.type === 'error') {
        if (job.timer) clearTimeout(job.timer);
        this.jobs.delete(ev.id);
        job.finish(ev);
      }
      return;
    }
    const call = this.calls.get(ev.id);
    if (call) {
      this.calls.delete(ev.id);
      if (ev.type === 'error') call.fail(new Error(ev.error));
      else call.done(ev);
    }
  }

  private failAll(message: string): void {
    for (const [id, done] of this.bakes) done({ id, ok: false, error: message, scope: 'unknown' });
    this.bakes.clear();
    for (const call of this.calls.values()) call.fail(new Error(message));
    this.calls.clear();
    for (const [id, job] of this.jobs) {
      if (job.timer) clearTimeout(job.timer);
      const ev: JobEnd = { type: 'error', id, error: message };
      job.on(ev);
      job.finish(ev);
    }
    this.jobs.clear();
  }

  /** Terminate the worker and start a new one. Running jobs end as `cancelled`; other calls fail. */
  restart(): void {
    this.worker.terminate();
    this.restarts++;
    for (const [id, done] of this.bakes) done({ id, ok: false, error: 'worker restarted', scope: 'unknown' });
    this.bakes.clear();
    for (const call of this.calls.values()) call.fail(new Error('worker restarted'));
    this.calls.clear();
    for (const [id, job] of this.jobs) {
      if (job.timer) clearTimeout(job.timer);
      const ev: JobEnd = { type: 'cancelled', id, after_cells: job.cells };
      job.on(ev);
      job.finish(ev);
    }
    this.jobs.clear();
    this.worker = this.start();
  }

  /** Stage 1 call (`window.cfRunRecipe`): run a recipe to completion. */
  bake(recipe: string, withFiles = false): Promise<BakeReply> {
    return new Promise((done) => {
      const id = this.nextId++;
      this.bakes.set(id, done);
      this.worker.postMessage({ id, recipe, withFiles } satisfies BakeRequest);
    });
  }

  /** Start a live job. `on` receives every event of the job, in order, including the terminal one. */
  job(req: Omit<JobRequest, 'type' | 'id'>, on: (ev: KernelEvent) => void = () => {}): JobHandle {
    const id = this.nextId++;
    let finish: (ev: JobEnd) => void = () => {};
    const end = new Promise<JobEnd>((done) => (finish = done));
    const pending: PendingJob = { on, finish, cells: 0, timer: null };
    this.jobs.set(id, pending);
    this.worker.postMessage({ type: 'job', id, ...req } satisfies JobRequest);
    return {
      id,
      end,
      cancel: (hardAfterMs = 2500) => {
        if (!this.jobs.has(id)) return;
        this.worker.postMessage({ type: 'cancel', id } satisfies KernelRequest);
        pending.timer ??= setTimeout(() => {
          if (this.jobs.has(id)) this.restart();
        }, hardAfterMs);
      },
    };
  }

  private call<T extends KernelEvent['type']>(type: T, req: Record<string, unknown>, transfer: Transferable[] = []): Promise<KernelEventOf<T>> {
    return new Promise((done, fail) => {
      const id = this.nextId++;
      this.calls.set(id, {
        done: (ev) => (ev.type === type ? done(ev as KernelEventOf<T>) : fail(new Error(`expected ${type}, got ${ev.type}`))),
        fail,
      });
      this.worker.postMessage({ ...req, id }, transfer);
    });
  }

  describe(): Promise<KernelEventOf<'described'>> {
    return this.call('described', { type: 'describe' });
  }

  async inspect(recipe: string, row: number, col: number, x: number, y: number): Promise<TexelExplanation> {
    return (await this.call('inspected', { type: 'inspect', recipe, row, col, x, y })).texel;
  }

  /** 2-up plate of two cells (12x to 14x). `palette` is rrggbb per index. The inputs are copied, not transferred. */
  plate(a: { w: number; h: number; rgba: Uint8Array }, b: { w: number; h: number; rgba: Uint8Array }, palette: string[], opts: { scale?: number; floor?: string } = {}): Promise<KernelEventOf<'plated'>> {
    return this.call('plated', { type: 'plate', a, b, palette, ...opts });
  }

  /** The dressed preset in 8 directions: at rest, or at one key of a gameplay state. */
  preset(preset: string, opts: { state?: string; key?: number; look?: string } = {}): Promise<KernelEventOf<'preset_cells'>> {
    return this.call('preset_cells', { type: 'preset', preset, ...opts });
  }

  /** One cell of the recipe with `patch` painted on it by the renderer (null = the unpatched cell). */
  patchPreview(recipe: string, row: number, col: number, patch: PixelPatch | null): Promise<KernelEventOf<'patch_previewed'>> {
    return this.call('patch_previewed', { type: 'patch_preview', recipe, row, col, patch });
  }

  ringGif(recipe: string, opts: { scale?: number; floor?: string; layout?: 'ring' | 'turn' } = {}): Promise<KernelEventOf<'ring_gif'>> {
    return this.call('ring_gif', { type: 'ring_gif', recipe, ...opts });
  }

  /** A 160 x 160 portrait (plus optional 180x216 bust & 224x112 talk strip). */
  portrait(opts: Omit<Extract<KernelRequest, { type: 'portrait' }>, 'type' | 'id'> = {}): Promise<KernelEventOf<'portrait'>> {
    return this.call('portrait', { type: 'portrait', ...opts });
  }

  get pendingJobs(): number {
    return this.jobs.size;
  }
}
