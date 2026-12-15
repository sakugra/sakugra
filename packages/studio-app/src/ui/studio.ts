/**
 * The studio's live state: which recipe and parameters are on the bench, the job that is
 * rendering them in the Render Kernel Worker, and the cells streamed back so far. Every
 * workspace reads this one object and changes it through `setParam` / `setFocus`.
 * A parameter change cancels the running job and starts the next one.
 */
import { type KernelEvent, type KernelEventOf, type RecipeInfo } from '../kernel/protocol.ts';
import { formatRecipeRef, type ParamSpec, type ParamValue, type RecipeParams } from '../registry.ts';
import { StudioApi } from './api.ts';
import { type BinAsset, type BinAssetInput, type ProjectAssetBin } from './assetBin.ts';
import { type JobHandle, KernelClient } from './kernelClient.ts';

export type Topic = 'info' | 'params' | 'focus' | 'planned' | 'cell' | 'view' | 'done' | 'status' | 'server' | 'exports' | 'bin' | 'lock';

export class Studio {
  readonly kernel: KernelClient;
  readonly api = new StudioApi();
  info: KernelEventOf<'described'> | null = null;
  recipeId = 'tracer';
  params: RecipeParams = {};
  /** Canonical reference of the parameters on the bench. */
  ref = 'tracer';
  focus = { row: 0, col: 0 };
  planned: KernelEventOf<'planned'> | null = null;
  /** 1x RGBA per cell (row * columns + col) of the planned job; null until the cell arrives. */
  cells: (Uint8Array | null)[] = [];
  view: KernelEventOf<'view'> | null = null;
  done: KernelEventOf<'done'> | null = null;
  stage = 'starting';
  error: string | null = null;
  progress: [number, number] = [0, 0];
  /** Finished jobs since the page loaded (done, cancelled or failed). */
  jobsEnded = 0;
  jobsDone = 0;
  bin: ProjectAssetBin | null = null;
  canvasLocked = false;

  private handle: JobHandle | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retriedFocus = false;
  private binUnsub: (() => void) | null = null;
  private readonly listeners = new Map<Topic, Set<() => void>>();
  private idleWaiters: (() => void)[] = [];

  constructor(kernel: KernelClient) {
    this.kernel = kernel;
  }

  on(topic: Topic | Topic[], fn: () => void): void {
    for (const t of Array.isArray(topic) ? topic : [topic]) {
      if (!this.listeners.has(t)) this.listeners.set(t, new Set());
      this.listeners.get(t)!.add(fn);
    }
  }

  emit(topic: Topic): void {
    for (const fn of this.listeners.get(topic) ?? []) {
      try {
        fn();
      } catch (e) {
        // one broken panel must not stop the others
        console.error(`studio listener for ${topic} failed`, e);
      }
    }
  }

  async init(): Promise<void> {
    this.info = await this.kernel.describe();
    if (!this.info.recipes.some((r) => r.id === this.recipeId)) this.recipeId = this.info.recipes[0]?.id ?? 'tracer';
    this.resetParams();
    this.emit('info');
    this.emit('params');
    this.schedule(0);
    void this.api.connect().then(() => this.emit('server'));
  }

  get recipe(): RecipeInfo | null {
    return this.info?.recipes.find((r) => r.id === this.recipeId) ?? null;
  }

  get specs(): ParamSpec[] {
    return this.recipe?.params ?? [];
  }

  spec(key: string): ParamSpec | undefined {
    return this.specs.find((s) => s.key === key);
  }

  get columns(): number {
    return this.planned?.columns ?? 0;
  }

  cell(row: number, col: number): Uint8Array | null {
    return this.planned ? (this.cells[row * this.planned.columns + col] ?? null) : null;
  }

  get busy(): boolean {
    return this.timer !== null || this.handle !== null;
  }

  private resetParams(): void {
    this.params = {};
    for (const s of this.specs) this.params[s.key] = s.default;
  }

  setRecipe(id: string): void {
    if (id === this.recipeId || !this.info?.recipes.some((r) => r.id === id)) return;
    this.recipeId = id;
    this.resetParams();
    this.focus = { row: this.focus.row, col: 0 };
    this.emit('params');
    this.emit('focus');
    this.schedule();
  }

  setParam(key: string, value: ParamValue): void {
    this.setParams({ [key]: value });
  }

  setParams(values: RecipeParams): void {
    let changed = false;
    for (const key of Object.keys(values)) {
      if (!this.spec(key) || this.params[key] === values[key]) continue;
      this.params[key] = values[key];
      changed = true;
    }
    if (!changed) return;
    this.emit('params');
    this.schedule();
  }

  resetAllParams(): void {
    this.resetParams();
    this.emit('params');
    this.schedule();
  }

  setFocus(row: number, col: number): void {
    const cols = this.columns || 1;
    const r = Math.min(7, Math.max(0, row | 0));
    const c = Math.min(cols - 1, Math.max(0, col | 0));
    if (r === this.focus.row && c === this.focus.col) return;
    this.focus = { row: r, col: c };
    this.emit('focus');
  }

  /** Start the job for the current parameters after a short pause (so a slider drag is one job, not fifty). */
  schedule(delayMs = 60): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.start(), delayMs);
  }

  private start(): void {
    this.timer = null;
    let ref: string;
    try {
      ref = formatRecipeRef(this.recipeId, this.specs, this.params);
    } catch (e) {
      this.stage = 'error';
      this.error = (e as Error).message;
      this.emit('status');
      this.settle();
      return;
    }
    this.handle?.cancel();
    this.ref = ref;
    this.error = null;
    this.done = null;
    this.stage = 'queued';
    this.progress = [0, 0];
    this.emit('status');
    const handle: JobHandle = this.kernel.job({ recipe: ref, focus: { ...this.focus }, withFiles: true }, (ev) => {
      if (this.handle === handle) this.onEvent(ev);
    });
    this.handle = handle;
    void handle.end.then(() => {
      this.jobsEnded++;
      if (this.handle === handle) {
        this.handle = null;
        this.settle();
      }
    });
  }

  private onEvent(ev: KernelEvent): void {
    if (ev.type === 'stage') {
      this.stage = ev.stage;
      this.emit('status');
    } else if (ev.type === 'planned') {
      this.planned = ev;
      this.cells = new Array<Uint8Array | null>(8 * ev.columns).fill(null);
      this.view = null;
      this.retriedFocus = false;
      this.emit('planned');
    } else if (ev.type === 'cell') {
      if (this.planned) this.cells[ev.row * this.planned.columns + ev.col] = ev.rgba;
      this.progress = [ev.seq, ev.total];
      this.emit('cell');
    } else if (ev.type === 'view') {
      this.view = ev;
      this.emit('view');
    } else if (ev.type === 'done') {
      this.done = ev;
      this.jobsDone++;
      this.stage = 'done';
      this.emit('done');
      this.emit('status');
    } else if (ev.type === 'cancelled') {
      this.stage = 'cancelled';
      this.emit('status');
    } else if (ev.type === 'error') {
      // the focus column can fall off the sheet when the key count changes: fall back to column 0 once
      if (/is outside the 8 x/.test(ev.error) && !this.retriedFocus) {
        this.retriedFocus = true;
        this.focus = { row: this.focus.row, col: 0 };
        this.emit('focus');
        this.schedule(0);
        return;
      }
      this.stage = 'error';
      this.error = ev.error;
      this.emit('status');
    }
  }

  private settle(): void {
    if (this.busy) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const w of waiters) w();
  }

  /** Resolves when no job is running or queued. */
  whenIdle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((done) => this.idleWaiters.push(done));
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.handle?.cancel();
    this.settle();
  }

  setBin(bin: ProjectAssetBin): void {
    this.binUnsub?.();
    this.bin = bin;
    this.binUnsub = bin.onChange(() => this.emit('bin'));
    this.emit('bin');
  }

  setCanvasLocked(locked: boolean): void {
    if (this.canvasLocked === locked) return;
    this.canvasLocked = locked;
    this.emit('lock');
  }

  registerBinAsset(input: BinAssetInput): BinAsset | null {
    return this.bin ? this.bin.register(input) : null;
  }
}
