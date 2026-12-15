/**
 * Performance budget (ARCHITECTURE Section 4, Workstream 4): the CPU kernel renders one
 * sheet of 8 keys x 8 directions at 96x96 in under 250 ms.
 *
 * Five workstreams share the build machine, so one slow run proves nothing: the test takes
 * the best of up to MAX_RUNS runs and stops as soon as one is inside the budget. It fails
 * only if no run at all meets the budget. `scripts/bench.ts` prints best and median numbers.
 *
 * The full `pnpm test` starts one process per test file on every core at once. While that
 * stampede lasts a sheet takes two to three times its normal wall time (measured at M7: 256 to
 * 353 ms in the suite for a sheet that takes 123 ms alone at the same moment). So when a
 * round of MAX_RUNS runs misses the budget the test waits a second and tries another round,
 * for at most MAX_WAIT_MS. The budget itself is unchanged: a kernel that cannot render the
 * sheet in 250 ms on an idle core still fails, after MAX_WAIT_MS.
 */
import { describe, expect, it } from 'vitest';
import { renderSheet } from '../src/index.ts';
import { benchJobs } from './scenes.ts';

export const SHEET_BUDGET_MS = 250;
const MAX_RUNS = 20;
const MAX_WAIT_MS = 60000;

describe('sheet budget: 8 keys x 8 directions at 96x96 in under 250 ms', () => {
  for (const { label, job } of benchJobs()) {
    it(`${label}: ${job.scenes[0].indices.length / 3} triangles per key`, async () => {
      expect(job.scenes.length).toBe(8);
      expect([job.camera.cell_w, job.camera.cell_h]).toEqual([96, 96]);
      renderSheet(job); // warm-up (JIT), not timed
      let best = Infinity;
      let runs = 0;
      let rounds = 0;
      const start = performance.now();
      for (;;) {
        rounds++;
        for (let i = 0; i < MAX_RUNS && best >= SHEET_BUDGET_MS * 0.8; i++) {
          const t0 = performance.now();
          const sheet = renderSheet(job);
          best = Math.min(best, performance.now() - t0);
          runs++;
          expect(sheet.cells.length).toBe(8);
          expect(sheet.cells[0].length).toBe(8);
        }
        if (best < SHEET_BUDGET_MS || performance.now() - start > MAX_WAIT_MS) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      console.log(`[perf] ${label}: best ${best.toFixed(1)} ms over ${runs} run(s) in ${rounds} round(s), budget ${SHEET_BUDGET_MS} ms`);
      expect(best).toBeLessThan(SHEET_BUDGET_MS);
    });
  }
});
