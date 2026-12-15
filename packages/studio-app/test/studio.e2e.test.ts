/**
 * The studio in the real installed Edge (Chromium), driven by playwright-core: headless, with
 * the profile under .tools/tmp. One browser and one studio server for the whole file.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTracer } from '../src/index.ts';
import { listRecipes } from '../src/recipePacks.ts';
import { nodeHashRecipe } from '../src/server/proc.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

interface WorkerRun {
  end: string;
  error?: string;
  scope?: string;
  ref?: string;
  /** SHA-256 per file as the kernel reports it (pure-TS sha256 inside the worker). */
  hashes?: Record<string, string>;
  /** SHA-256 per file computed by the browser's own WebCrypto over the bytes the worker returned. */
  subtle?: Record<string, string>;
  cellsMatchExport?: boolean;
  cells?: number;
  events?: string[];
  restarts?: number;
}

/** Run a live job in the page's Render Kernel Worker and hash the returned files with WebCrypto. */
function workerRun(s: Studio, recipe: string, cancelAfterCells = -1): Promise<WorkerRun> {
  return s.page.evaluate(
    async ([ref, cancelAfter]) => {
      const studio = (globalThis as unknown as { cfStudio: { kernel: { restarts: number; job: (req: unknown, on: (ev: { type: string }) => void) => { end: Promise<Record<string, unknown>>; cancel: () => void } } } }).cfStudio;
      const events: string[] = [];
      let cells = 0;
      const handle = studio.kernel.job({ recipe: ref, withFiles: true }, (ev) => {
        if (ev.type === 'cell') {
          cells++;
          if (cells === cancelAfter) handle.cancel();
        }
        if (events[events.length - 1] !== ev.type) events.push(ev.type);
      });
      const end = await handle.end;
      const out: Record<string, unknown> = { end: end.type, error: end.error, scope: end.scope, ref: end.ref, hashes: end.hashes, cellsMatchExport: end.cells_match_export, cells, events, restarts: studio.kernel.restarts };
      if (end.type === 'done') {
        const subtle: Record<string, string> = {};
        const files = end.files as Record<string, Uint8Array>;
        for (const name of Object.keys(files).sort()) {
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', files[name] as BufferSource));
          subtle[name] = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
        }
        out.subtle = subtle;
      }
      return out as never;
    },
    [recipe, cancelAfterCells] as const,
  );
}

describe.runIf(edgeInstalled())('studio in real Edge', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({ name: 'studio' });
    await s.page.goto(s.server.url, { waitUntil: 'load' });
    await s.page.waitForFunction(() => typeof (globalThis as unknown as { cfRunRecipe?: unknown }).cfRunRecipe === 'function' && typeof (globalThis as unknown as { cfStudio?: unknown }).cfStudio === 'object', undefined, { timeout: 30000 });
  }, 180000);

  afterAll(async () => {
    await s?.close();
  });

  describe('Render Kernel Worker: CLI SHA-256 === browser SHA-256', () => {
    it('every file of every registered recipe hashes the same in the worker as in a fresh Node CLI process', async () => {
      const recipes = listRecipes().map((r) => r.id);
      // the studio's own three and the cast pack's one: every recipe gate 2 can be asked to reproduce
      expect(recipes).toEqual(['cast', 'mocap_walk', 'tracer', 'tracer_walk8']);
      let files = 0;
      for (const recipe of recipes) {
        const [cli, worker] = await Promise.all([nodeHashRecipe(recipe), workerRun(s, recipe)]);
        expect(worker.end, `${recipe}: ${worker.error}`).toBe('done');
        // it really ran off the main thread
        expect(worker.scope).toBe('DedicatedWorkerGlobalScope');
        expect(Object.keys(cli).length).toBeGreaterThanOrEqual(4);
        expect(Object.keys(worker.hashes!).sort()).toEqual(Object.keys(cli).sort());
        for (const name of Object.keys(cli)) {
          expect(worker.hashes![name], `${recipe}/${name} (kernel sha256)`).toBe(cli[name]);
          expect(worker.subtle![name], `${recipe}/${name} (WebCrypto over the returned bytes)`).toBe(cli[name]);
          files++;
        }
        // the cells that were streamed while the job ran are the exported pixels
        expect(worker.cellsMatchExport).toBe(true);
        expect(worker.cells).toBeGreaterThanOrEqual(32);
        expect(worker.events).toEqual(['stage', 'planned', 'stage', 'cell', 'view', 'cell', 'stage', 'done']);
      }
      expect(files).toBeGreaterThanOrEqual(18);
      expect(s.pageErrors).toEqual([]);
    });

    it('a parametrised recipe reference is reproduced too', async () => {
      const ref = 'tracer?arm_scale=1.2&weapon=0';
      const [cli, worker] = await Promise.all([nodeHashRecipe(ref), workerRun(s, 'tracer?weapon=0&arm_scale=1.2')]);
      expect(worker.end, worker.error).toBe('done');
      expect(worker.ref).toBe(ref);
      expect(worker.hashes).toEqual(cli);
      expect(worker.subtle).toEqual(cli);
    });

    it('window.cfRunRecipe (the Stage 1 call gate 2 uses) still answers exactly as before', async () => {
      const r = await s.page.evaluate(() => (globalThis as unknown as { cfRunRecipe: (n: string, f?: boolean) => Promise<Record<string, unknown>> }).cfRunRecipe('tracer'));
      expect(r.ok).toBe(true);
      expect(r.scope).toBe('DedicatedWorkerGlobalScope');
      expect(r.hashes).toEqual(runTracer().hashes);
      expect(r.dir).toBe('capsule_man/walk');
      expect(r.files).toBeUndefined();
      const bad = await s.page.evaluate(() => (globalThis as unknown as { cfRunRecipe: (n: string) => Promise<Record<string, unknown>> }).cfRunRecipe('no_such_recipe'));
      expect(bad.ok).toBe(false);
      expect(bad.error).toBe('unknown recipe "no_such_recipe"');
      expect(bad.hashes).toBeUndefined();
    });

    it('a running job can be cancelled, and the worker then still produces the CLI bytes', async () => {
      const cancelled = await workerRun(s, 'tracer_walk8', 3);
      expect(cancelled.end).toBe('cancelled');
      expect(cancelled.hashes).toBeUndefined();
      expect(cancelled.cells).toBeGreaterThanOrEqual(3);
      expect(cancelled.cells).toBeLessThan(64);
      // stopped cooperatively, between cells: the worker was not torn down
      expect(cancelled.restarts).toBe(0);
      const after = await workerRun(s, 'tracer');
      expect(after.end).toBe('done');
      expect(after.subtle).toEqual(runTracer().hashes);
    });
  });
});
