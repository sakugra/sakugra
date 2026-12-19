/**
 * The Render Kernel driven directly under Node through its host interface (the same class
 * the Web Worker wraps). The real-worker, real-Edge proof is in studio.e2e.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { DIRS_8, FLOOR_TONES, PALETTES, RAMP_SPECS, decodePng, hashFrameScene, paletteRgb, sha256Hex } from '@sakugra/contracts';
import { cellRgba, renderSheet, syntheticFaceLandmarks } from '@sakugra/pixel-renderer';
import { CAST_IDS, CAST_PRESETS, GAMEPLAY_STATES, capsuleManPreset, stateCell } from '@sakugra/rig-core';
import { listCastPresets } from '../src/adapters/castPresets.ts';
import { listLooks } from '../src/adapters/looks.ts';
import { PatchHistory } from '../src/adapters/pixelPatch.ts';
import { diffCount, focusCrop, indexedCell } from '../src/adapters/plates.ts';
import { portraitOf } from '../src/adapters/portrait.ts';
import { ringGifOf, ringTiming } from '../src/adapters/ringGif.ts';
import { adapterStatus } from '../src/adapters/status.ts';
import { runTracer, runTracerWalk8, tracerPlan } from '../src/index.ts';
import { Kernel, type KernelHost } from '../src/kernel/kernel.ts';
import { type KernelEvent, type KernelEventOf, type KernelRequest } from '../src/kernel/protocol.ts';
import { runMocapWalk } from '../src/mocapRecipe.ts';
import { listRecipes, resolveRecipe } from '../src/recipePacks.ts';

function makeKernel(onYield?: (n: number, k: Kernel) => void): { kernel: Kernel; events: KernelEvent[]; run: (req: KernelRequest) => Promise<KernelEvent[]> } {
  const events: KernelEvent[] = [];
  let yields = 0;
  const host: KernelHost = {
    post: (ev) => events.push(ev),
    yieldNow: async () => {
      yields++;
      onYield?.(yields, kernel);
      await Promise.resolve();
    },
    now: () => 0,
    scope: 'NodeTest',
  };
  const kernel: Kernel = new Kernel(host);
  return {
    kernel,
    events,
    run: async (req) => {
      const from = events.length;
      await kernel.handle(req);
      return events.slice(from);
    },
  };
}
const of = <T extends KernelEvent['type']>(events: KernelEvent[], type: T): KernelEventOf<T>[] => events.filter((e) => e.type === type) as KernelEventOf<T>[];
const first = <T extends KernelEvent['type']>(events: KernelEvent[], type: T): KernelEventOf<T> => {
  const ev = of(events, type)[0];
  if (!ev) throw new Error(`no ${type} event: ${JSON.stringify(of(events, 'error'))}`);
  return ev;
};
const tracer = runTracer();
const tracerJob = tracerPlan().job;
const hash0 = hashFrameScene(tracerJob.scenes[0]);
const row = (d: string): number => (DIRS_8 as readonly string[]).indexOf(d);
/** The studio's own recipes, and the cast pack's one (registered through recipePacks.ts). */
const RECIPE_IDS = ['cast', 'mocap_walk', 'tracer', 'tracer_walk8'];

describe('Render Kernel: live jobs', () => {
  it('streams every cell of every registered recipe and ends with the CLI bundle hashes', async () => {
    expect(listRecipes().map((r) => r.id)).toEqual(RECIPE_IDS);
    const expected: Record<string, Record<string, string>> = { cast: resolveRecipe('cast').run().hashes, mocap_walk: runMocapWalk().hashes, tracer: tracer.hashes, tracer_walk8: runTracerWalk8().hashes };
    for (const id of RECIPE_IDS) {
      const { run } = makeKernel();
      const events = await run({ type: 'job', id: 7, recipe: id, withFiles: true });
      const done = of(events, 'done')[0];
      expect(done, `${id}: ${JSON.stringify(of(events, 'error'))}`).toBeDefined();
      expect(done.hashes).toEqual(expected[id]);
      expect(done.cells_match_export).toBe(true);
      expect(done.patch_reports).toEqual([]);
      const planned = of(events, 'planned')[0];
      const cells = of(events, 'cell');
      expect(cells.length).toBe(8 * planned.columns);
      expect(done.cells).toBe(cells.length);
      expect(new Set(cells.map((c) => `${c.row},${c.col}`)).size).toBe(cells.length);
      expect(cells.map((c) => c.seq)).toEqual(cells.map((_, i) => i + 1));
      // order of the stream: plan, cells, export, verify, done
      expect(of(events, 'stage').map((s) => s.stage)).toEqual(['plan', 'cells', 'export', 'verify']);
      expect(events[events.length - 1].type).toBe('done');
      // the returned files are the bundle, and each streamed cell is the sheet's cell
      for (const name of Object.keys(done.files!)) expect(sha256Hex(done.files![name]), name).toBe(expected[id][name]);
      const sheet = decodePng(done.files![`${planned.anim}.png`]);
      const [W, H] = planned.cell;
      for (const c of cells) {
        for (const y of [0, 17, 40, 63, H - 1]) {
          const o = ((c.row * H + y) * sheet.width + c.col * W) * 4;
          expect(Buffer.compare(Buffer.from(c.rgba.subarray(y * W * 4, (y + 1) * W * 4)), Buffer.from(sheet.rgba.subarray(o, o + W * 4))), `${id} cell ${c.row},${c.col} line ${y}`).toBe(0);
        }
      }
      expect(planned.geometry).toEqual(JSON.parse(Buffer.from(done.files!['manifest.json']).toString('utf8')).frame_scene_sha256);
    }
  });

  it('renders the focus row first and sends its enlarged true-pixel view', async () => {
    const { run } = makeKernel();
    const events = await run({ type: 'job', id: 1, recipe: 'tracer', focus: { row: 5, col: 2 }, scale: 12, floor: FLOOR_TONES[0] });
    const cells = of(events, 'cell');
    expect(cells.slice(0, 4).map((c) => c.row)).toEqual([5, 5, 5, 5]);
    expect(cells.slice(4, 8).map((c) => c.row)).toEqual([0, 0, 0, 0]);
    const views = of(events, 'view');
    expect(views.length).toBe(1);
    const view = views[0];
    const focus = cells.find((c) => c.row === 5 && c.col === 2)!;
    expect(view.scale).toBe(12);
    // the view is the figure's box of the cell (pixel-renderer contactSheet), 12 screen pixels per texel
    const crop = focusCrop(indexedCell(focus, tracerJob.palette));
    expect([view.w, view.h]).toEqual([crop[2] * 12, crop[3] * 12]);
    expect(view.rgba.length).toBe(view.w * view.h * 4);
    // nearest-neighbour: the view holds only the cell's own colours and the floor tone, all opaque
    const colours = new Set<string>();
    for (let k = 0; k < focus.w * focus.h; k++) if (focus.rgba[k * 4 + 3] === 255) colours.add(`${focus.rgba[k * 4]},${focus.rgba[k * 4 + 1]},${focus.rgba[k * 4 + 2]}`);
    colours.add('32,33,29');
    for (let k = 0; k < view.w * view.h; k++) {
      expect(view.rgba[k * 4 + 3]).toBe(255);
      if (!colours.has(`${view.rgba[k * 4]},${view.rgba[k * 4 + 1]},${view.rgba[k * 4 + 2]}`)) throw new Error(`the enlarged view holds a colour that is not in the cell at ${k}`);
    }
    // every texel of the box is one flat 12 x 12 block of the cell's own colour (or the floor)
    for (let ty = 0; ty < crop[3]; ty += 3) {
      for (let tx = 0; tx < crop[2]; tx += 2) {
        const o = ((crop[1] + ty) * focus.w + crop[0] + tx) * 4;
        const want = focus.rgba[o + 3] === 255 ? focus.rgba.subarray(o, o + 3).join() : '32,33,29';
        for (const [dx, dy] of [[0, 0], [11, 0], [0, 11], [11, 11], [6, 5]]) {
          const v = ((ty * 12 + dy) * view.w + tx * 12 + dx) * 4;
          expect(view.rgba.subarray(v, v + 3).join(), `texel ${tx},${ty}`).toBe(want);
        }
      }
    }
  });

  it('stops between cells when cancelled, posts no result, and the next job is unaffected', async () => {
    const { run, kernel } = makeKernel((n, k) => {
      if (n === 6) void k.handle({ type: 'cancel', id: 3 });
    });
    const events = await run({ type: 'job', id: 3, recipe: 'tracer' });
    expect(of(events, 'done')).toEqual([]);
    expect(of(events, 'cancelled')).toEqual([{ type: 'cancelled', id: 3, after_cells: 5 }]);
    expect(of(events, 'cell').length).toBe(5);
    expect(events[events.length - 1].type).toBe('cancelled');
    // a cancel for a job that is not running is dropped and does not poison a later job with that id
    await kernel.handle({ type: 'cancel', id: 4 });
    const again = await run({ type: 'job', id: 4, recipe: 'tracer' });
    expect(of(again, 'done')[0].hashes).toEqual(tracer.hashes);
  });

  it('a cancel before the first cell stops the job with nothing rendered', async () => {
    const { run } = makeKernel((n, k) => {
      if (n === 1) void k.handle({ type: 'cancel', id: 9 });
    });
    const events = await run({ type: 'job', id: 9, recipe: 'tracer' });
    expect(of(events, 'cancelled')).toEqual([{ type: 'cancelled', id: 9, after_cells: 0 }]);
    expect(of(events, 'cell')).toEqual([]);
  });

  it('reports a bad recipe, parameter, cell, preset, patch or portrait as an error event, never as a result', async () => {
    const { run } = makeKernel();
    const blank = { w: 96, h: 96, rgba: new Uint8Array(96 * 96 * 4) };
    for (const [req, message] of [
      [{ type: 'job', id: 1, recipe: 'no_such_recipe' }, /unknown recipe "no_such_recipe"/],
      [{ type: 'job', id: 2, recipe: 'tracer?keys=5' }, /one of 4, 8/],
      [{ type: 'job', id: 3, recipe: 'tracer', focus: { row: 8, col: 0 } }, /outside the 8 x 4 sheet/],
      [{ type: 'job', id: 4, recipe: 'tracer', focus: { row: 0, col: 4 } }, /outside the 8 x 4 sheet/],
      [{ type: 'job', id: 5, recipe: 'tracer', floor: 'red' }, /rrggbb/],
      [{ type: 'job', id: 6, recipe: 'tracer?ov=tail%3A0%3A0.1' }, /unknown channel/],
      [{ type: 'job', id: 6, recipe: 'tracer?look=oil_paint' }, /parameter look must be one of sakugra_pixel, sakugra_pixel_relit, carved_woodcut, cel_ink, portrait_chiaroscuro/],
      [{ type: 'job', id: 6, recipe: 'tracer?px=garbage' }, /parameter px has a bad format/],
      [{ type: 'job', id: 6, recipe: `tracer?px=${encodeURIComponent(`s/0/${hash0}/5.5.300`)}` }, /index: 300 > max 254/],
      [{ type: 'job', id: 6, recipe: 'mocap_walk?ko=move%3A99%3A5' }, /override move: there is no key 99/],
      [{ type: 'job', id: 6, recipe: 'mocap_walk?ko=pin%3A99999' }, /override pin: tick 99999 is outside the clip/],
      [{ type: 'job', id: 6, recipe: 'mocap_walk?capture=film' }, /parameter capture must be one of clean, noisy/],
      [{ type: 'job', id: 6, recipe: 'cast?character=nobody' }, /parameter character must be one of hero_vagabond/],
      [{ type: 'inspect', id: 7, recipe: 'tracer', row: 0, col: 0, x: 96, y: 0 }, /outside the 96x96 cell/],
      [{ type: 'inspect', id: 8, recipe: 'tracer', row: 9, col: 0, x: 1, y: 1 }, /outside the 8 x 4 sheet/],
      [{ type: 'preset', id: 9, preset: 'nobody' }, /unknown preset "nobody"/],
      [{ type: 'preset', id: 9, preset: 'capsule_man', state: 'walk_unarmed' }, /capsule_man has no bone LeftFoot/],
      [{ type: 'preset', id: 9, preset: 'scout', state: 'crystal_slash', key: 9 }, /key 9 is outside 0\.\.7 of crystal_slash/],
      [{ type: 'preset', id: 9, preset: 'scout', state: 'moonwalk' }, /unknown state "moonwalk"/],
      [{ type: 'preset', id: 9, preset: 'scout', look: 'oil_paint' }, /unknown look "oil_paint"/],
      [{ type: 'plate', id: 10, a: blank, b: blank }, /palette must be 2 to 255 rrggbb colours/],
      [{ type: 'plate', id: 10, a: blank, b: blank, palette: ['000000', 'ffffff'], scale: 11 }, /plate scale must be an integer 12\.\.14, got 11/],
      [{ type: 'plate', id: 10, a: blank, b: { w: 48, h: 48, rgba: new Uint8Array(48 * 48 * 4) }, palette: ['000000', 'ffffff'] }, /differ in size/],
      [{ type: 'patch_preview', id: 11, recipe: 'tracer', row: 8, col: 0, patch: null }, /cell 8,0 is outside the 8 x 4 sheet/],
      [{ type: 'patch_preview', id: 11, recipe: 'tracer', row: 0, col: 0, patch: { geometry_hash: 'zz', clip_id: 'walk', dir: 's', frame: 0, edits: [] } }, /contract violation/],
      [{ type: 'ring_gif', id: 12, recipe: 'tracer', scale: 9 }, /scale must be an integer 1\.\.8/],
      [{ type: 'ring_gif', id: 12, recipe: 'tracer', layout: 'spiral' }, /layout must be "ring" or "turn"/],
      [{ type: 'portrait', id: 13, points: new Float32Array(30) }, /a captured face needs 468 landmarks, got 10/],
      [{ type: 'portrait', id: 13, look: 'oil_paint' }, /unknown look "oil_paint"/],
      [{ type: 'frobnicate', id: 14 }, /unknown request type/],
    ] as [KernelRequest, RegExp][]) {
      const events = await run(req);
      expect(events.length, JSON.stringify(req).slice(0, 120)).toBeGreaterThan(0);
      const last = events[events.length - 1];
      expect(last.type, JSON.stringify(req).slice(0, 120)).toBe('error');
      expect((last as KernelEventOf<'error'>).error).toMatch(message);
      expect(of(events, 'done')).toEqual([]);
    }
  });

  it('the Stage 1 bake call is unchanged: hashes for a known recipe, an error for an unknown one', () => {
    const { kernel } = makeKernel();
    const ok = kernel.bake({ id: 1, recipe: 'tracer', withFiles: false });
    expect(ok).toEqual({ id: 1, ok: true, scope: 'NodeTest', hashes: tracer.hashes, dir: 'capsule_man/walk', files: undefined, ms: 0 });
    expect(Object.keys(kernel.bake({ id: 2, recipe: 'tracer', withFiles: true }).files!).sort()).toEqual(Object.keys(tracer.files).sort());
    expect(kernel.bake({ id: 3, recipe: 'no_such_recipe', withFiles: false })).toEqual({ id: 3, ok: false, error: 'unknown recipe "no_such_recipe"', scope: 'NodeTest' });
  });
});

describe('Render Kernel: describe', () => {
  it('reports the truth: four recipes, ten presets, five looks, every adapter wired to a present native export', async () => {
    const { run } = makeKernel();
    const d = (await run({ type: 'describe', id: 1 }))[0] as KernelEventOf<'described'>;
    expect(d.recipes.map((r) => r.id)).toEqual(RECIPE_IDS);
    expect(d.recipes.find((r) => r.id === 'tracer')!.params.find((p) => p.key === 'arm_scale')?.widths_m?.[0].width_m).toBeCloseTo(0.11, 10);
    expect(d.recipes.find((r) => r.id === 'tracer')!.params.find((p) => p.key === 'look')?.choices).toEqual(listLooks().map((l) => l.id));
    expect(d.recipes.find((r) => r.id === 'mocap_walk')!.params.map((p) => p.key)).toEqual(['capture', 'ko']);
    expect(d.recipes.every((r) => r.staged)).toBe(true);
    expect(d.presets).toEqual(listCastPresets());
    // all nine cast presets of rig-core, and Capsule-Man, are available; none is listed as missing
    expect(d.presets.filter((p) => p.available).map((p) => p.id)).toEqual(['capsule_man', ...CAST_IDS]);
    expect(d.presets.filter((p) => !p.available)).toEqual([]);
    expect(d.presets.length).toBe(10);
    expect(d.preset_states).toEqual(['rest', ...GAMEPLAY_STATES]);
    expect(d.looks).toEqual(listLooks());
    expect(d.looks.filter((l) => l.available).map((l) => l.id)).toEqual(['sakugra_pixel', 'sakugra_pixel_relit', 'carved_woodcut', 'cel_ink', 'portrait_chiaroscuro', 'dore_woodcut', 'maritime_stipple']);
    expect(d.plate_scales).toEqual([12, 13, 14]);
    expect(d.adapters).toEqual(adapterStatus());
    expect(d.adapters.map((a) => a.id)).toEqual(['cast_presets', 'explain_texel', 'pixel_patch', 'plates', 'ring_gif', 'looks', 'sheet_stream', 'portrait', 'mocap_pipeline', 'key_overrides', 'mediapipe_vendor']);
    expect(d.adapters.every((a) => a.wired)).toBe(true);
    expect(d.adapters.filter((a) => a.native_present === true).map((a) => a.id)).toEqual(d.adapters.map((a) => a.id).filter((id) => id !== 'mediapipe_vendor'));
    expect(d.adapters.find((a) => a.id === 'mediapipe_vendor')!.native_present).toBeNull();
    expect(JSON.stringify(d)).not.toMatch(/not available in this build|fallback/);
  });
});

describe('Render Kernel: Texel Inspector', () => {
  it('explains texels with the renderer, in agreement with the cell that was streamed', async () => {
    const { run } = makeKernel();
    const job = await run({ type: 'job', id: 1, recipe: 'tracer' });
    const cell = of(job, 'cell').find((c) => c.row === 0 && c.col === 0)!;
    const palette = of(job, 'planned')[0].palette;
    const seen = new Set<string>();
    let checked = 0;
    for (let y = 0; y < 96; y += 1) {
      for (let x = 0; x < 96; x += 3) {
        const ev = (await run({ type: 'inspect', id: 2, recipe: 'tracer', row: 0, col: 0, x, y }))[0] as KernelEventOf<'inspected'>;
        const t = ev.texel;
        seen.add(t.kind);
        const o = (y * 96 + x) * 4;
        expect([t.x, t.y]).toEqual([x, y]);
        // the explanation agrees with the pixel that was streamed
        expect(t.index !== null, `${x},${y}`).toBe(cell.rgba[o + 3] === 255);
        expect(t.coverage.opaque || t.kind !== 'mesh').toBe(true);
        if (t.index !== null) expect(parseInt(palette[t.index], 16)).toBe((cell.rgba[o] << 16) | (cell.rgba[o + 1] << 8) | cell.rgba[o + 2]);
        if (t.kind === 'mesh') {
          expect(t.coverage.samples).toBeGreaterThanOrEqual(t.coverage.needed);
          expect(t.coverage.needed).toBe(32);
          expect(t.part).toBeGreaterThanOrEqual(0);
          expect(t.material_name).not.toBeNull();
          expect(t.shading!.step).toBeGreaterThanOrEqual(0);
          expect(t.shading!.step).toBeLessThan(t.shading!.steps);
          const n = t.normal.raw!;
          expect(Math.abs(Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) - 1)).toBeLessThan(1e-6);
          // the owner is the best-scoring candidate, and every candidate's score is samples x class weight
          expect(t.candidates[0].part).toBe(t.part);
          for (const c of t.candidates) expect(c.score).toBeCloseTo(c.samples * c.class_weight, 9);
          expect(t.why[0]).toMatch(/^coverage \d+\/64 >= 32: opaque/);
        }
        if (t.kind === 'none') {
          expect(t.coverage.samples).toBeLessThan(32);
          expect(t.index).toBeNull();
        }
        expect(t.history.length).toBeGreaterThan(0);
        expect(t.history[t.history.length - 1].kind).toBe(t.kind);
        checked++;
      }
    }
    expect(checked).toBe(96 * 32);
    for (const kind of ['none', 'mesh', 'outline', 'ink']) expect(seen.has(kind), kind).toBe(true);
    // a fresh kernel (no job run) plans the recipe itself and gives the same answer
    const cold = makeKernel();
    const a = (await cold.run({ type: 'inspect', id: 1, recipe: 'tracer', row: 2, col: 1, x: 48, y: 40 }))[0] as KernelEventOf<'inspected'>;
    const b = (await run({ type: 'inspect', id: 3, recipe: 'tracer?weapon=1', row: 2, col: 1, x: 48, y: 40 }))[0] as KernelEventOf<'inspected'>;
    expect(a.texel).toEqual(b.texel);
    expect(a.texel.index).not.toBeNull();
  });
});

describe('Render Kernel: plates', () => {
  it('builds a 2-up plate that keeps A and B registered and counts their differing texels', async () => {
    const { run } = makeKernel();
    const jobEvents = await run({ type: 'job', id: 1, recipe: 'tracer' });
    const cells = of(jobEvents, 'cell');
    const palette = of(jobEvents, 'planned')[0].palette;
    const a = cells.find((c) => c.row === 2 && c.col === 0)!;
    const b = cells.find((c) => c.row === 2 && c.col === 2)!;
    const plate = first(await run({ type: 'plate', id: 2, a, b, palette, scale: 12, floor: FLOOR_TONES[2] }), 'plated');
    const [cx, cy, cw, ch] = plate.crop;
    expect(plate.scale).toBe(12);
    expect(plate.w).toBe(cw * 12 * 2);
    expect(plate.h).toBe(ch * 12);
    expect(plate.right_x).toBe(cw * 12);
    expect(plate.diff).toBe(diffCount(a, b));
    expect(plate.diff).toBeGreaterThan(100);
    // the shared crop holds both figures
    for (const im of [a, b]) {
      const box = focusCrop(indexedCell(im, tracerJob.palette), 0);
      expect(box[0]).toBeGreaterThanOrEqual(cx);
      expect(box[1]).toBeGreaterThanOrEqual(cy);
      expect(box[0] + box[2]).toBeLessThanOrEqual(cx + cw);
      expect(box[1] + box[3]).toBeLessThanOrEqual(cy + ch);
    }
    // texel (x, y) of A sits at the same place in the left half as texel (x, y) of B in the right half
    const at = (px: number, py: number): string => plate.rgba.subarray((py * plate.w + px) * 4, (py * plate.w + px) * 4 + 3).join();
    const src = (im: { rgba: Uint8Array }, x: number, y: number): string => (im.rgba[(y * 96 + x) * 4 + 3] === 255 ? im.rgba.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 3).join() : '83,80,71');
    let compared = 0;
    for (let y = cy; y < cy + ch; y += 5) {
      for (let x = cx; x < cx + cw; x += 3) {
        const px = (x - cx) * 12 + 6;
        const py = (y - cy) * 12 + 6;
        expect(at(px, py), `A ${x},${y}`).toBe(src(a, x, y));
        expect(at(plate.right_x + px, py), `B ${x},${y}`).toBe(src(b, x, y));
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(50);
    for (const scale of [13, 14]) {
      const p = first(await run({ type: 'plate', id: 3, a, b, palette, scale }), 'plated');
      expect([p.w, p.h]).toEqual([p.crop[2] * scale * 2, p.crop[3] * scale]);
    }
    const same = first(await run({ type: 'plate', id: 3, a, b: a, palette }), 'plated');
    expect(same.diff).toBe(0);
    expect(same.scale).toBe(12);
    // a colour that is not in the palette is refused, not rounded to a neighbour
    const off = { w: 96, h: 96, rgba: a.rgba.slice() };
    off.rgba.set([1, 2, 3, 255], (40 * 96 + 48) * 4);
    const bad = await run({ type: 'plate', id: 4, a, b: off, palette });
    expect(bad[0].type).toBe('error');
    expect((bad[0] as KernelEventOf<'error'>).error).toMatch(/palette/);
  });
});

describe('Render Kernel: cast presets', () => {
  it('draws every preset dressed, on its own cell and scale, in 8 directions, the same every run', async () => {
    const { run } = makeKernel();
    const bare = first(await run({ type: 'preset', id: 1, preset: 'capsule_man' }), 'preset_cells');
    expect(bare.cell).toEqual([96, 96]);
    expect(bare.widths_tx.find((w) => w.tube === 'arm_l' && w.bone === 'LeftUpperArm')?.width_tx).toBeCloseTo(0.11 / 0.026, 10);
    const hashes = new Set<string>();
    for (const id of CAST_IDS) {
      const native = CAST_PRESETS[id]();
      const p = first(await run({ type: 'preset', id: 1, preset: id }), 'preset_cells');
      expect(p.preset).toBe(id);
      expect(p.state).toBe('rest');
      expect(p.cell, id).toEqual(native.cell);
      expect(p.metres_per_texel).toBe(native.metres_per_texel);
      expect(p.palette_id).toBe(RAMP_SPECS[native.ramp_spec].palette);
      expect(p.look).toBe('sakugra_pixel');
      expect(p.cells.map((c) => c.row)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      // dressed (appendCharacter with castExtras), not the bare body
      expect(p.triangles, id).toBeGreaterThan(bare.triangles * 2);
      const legal = new Set<number>();
      const rgb = paletteRgb(PALETTES[p.palette_id]);
      for (let i = 0; i < rgb.length; i += 3) legal.add((rgb[i] << 16) | (rgb[i + 1] << 8) | rgb[i + 2]);
      for (const c of p.cells) {
        expect([c.w, c.h]).toEqual(native.cell);
        let opaque = 0;
        for (let k = 0; k < c.w * c.h; k++) {
          const a = c.rgba[k * 4 + 3];
          expect(a === 0 || a === 255).toBe(true);
          if (a === 255) {
            opaque++;
            if (!legal.has((c.rgba[k * 4] << 16) | (c.rgba[k * 4 + 1] << 8) | c.rgba[k * 4 + 2])) throw new Error(`${id} row ${c.row}: a colour off the ${p.palette_id} palette`);
          }
        }
        expect(opaque).toBe(c.opaque);
        // a figure, not a speck: at least a twentieth of the cell
        expect(opaque, `${id} row ${c.row}`).toBeGreaterThan((c.w * c.h) / 20);
        // nothing on the 1 px border
        for (let k = 0; k < c.w; k++) expect(c.rgba[k * 4 + 3] + c.rgba[((c.h - 1) * c.w + k) * 4 + 3]).toBe(0);
      }
      // front and back differ
      expect(diffCount(p.cells[row('s')], p.cells[row('n')])).toBeGreaterThan(20);
      const again = first(await makeKernel().run({ type: 'preset', id: 2, preset: id }), 'preset_cells');
      const h = sha256Hex(Buffer.concat(p.cells.map((c) => Buffer.from(c.rgba))));
      expect(sha256Hex(Buffer.concat(again.cells.map((c) => Buffer.from(c.rgba)))), id).toBe(h);
      hashes.add(h);
    }
    // nine different characters
    expect(hashes.size).toBe(9);
  });

  it('poses a gameplay state on its state cell, armed where the ramps allow, and in any look', async () => {
    const { run } = makeKernel();
    const rest = first(await run({ type: 'preset', id: 1, preset: 'hero_child' }), 'preset_cells');
    expect(rest.cell).toEqual([64, 64]);
    const slash = first(await run({ type: 'preset', id: 2, preset: 'hero_child', state: 'crystal_slash', key: 3 }), 'preset_cells');
    expect(slash.cell).toEqual(stateCell(CAST_PRESETS.hero_child(), 'crystal_slash'));
    expect(slash.cell).toEqual([160, 160]);
    expect([slash.state, slash.key, slash.keys]).toEqual(['crystal_slash', 3, 8]);
    expect(slash.weapon).toBe('moon_greatsword');
    expect(slash.triangles).toBeGreaterThan(rest.triangles);
    expect(slash.cells.every((c) => c.w === 160 && c.h === 160 && c.opaque > 300)).toBe(true);
    const other = first(await run({ type: 'preset', id: 3, preset: 'hero_child', state: 'crystal_slash', key: 5 }), 'preset_cells');
    expect(diffCount(slash.cells[0], other.cells[0])).toBeGreaterThan(20);
    const wake = first(await run({ type: 'preset', id: 4, preset: 'hero_youth', state: 'prone_wake' }), 'preset_cells');
    expect(wake.cell).toEqual([80, 80]);
    expect(wake.keys).toBe(6);
    // Scout has no emissive ramp: the armed state is drawn unarmed and says so
    const scout = first(await run({ type: 'preset', id: 5, preset: 'scout', state: 'crystal_slash' }), 'preset_cells');
    expect(scout.weapon).toBeNull();
    expect(scout.weapon_note).toMatch(/drawn unarmed: .*no emissive ramp/);
    const wood = first(await run({ type: 'preset', id: 6, preset: 'hero_child', look: 'carved_woodcut' }), 'preset_cells');
    expect(wood.look).toBe('carved_woodcut');
    expect(diffCount(wood.cells[0], rest.cells[0])).toBeGreaterThan(20);
    expect(capsuleManPreset().cell).toEqual([96, 96]);
  });
});

describe('Render Kernel: PixelPatch', () => {
  const patch = { geometry_hash: hash0, clip_id: 'walk', dir: 's' as const, frame: 0, edits: [{ x: 40, y: 40, index: 6 }, { x: 41, y: 40, index: -1 }] };
  const ref = `tracer?px=${encodeURIComponent(`s/0/${hash0}/40.40.6,41.40.-1`)}`;

  it('previews a patch with the renderer on the unpatched cell and refuses a stale one', async () => {
    const { run } = makeKernel();
    const base = first(await run({ type: 'patch_preview', id: 1, recipe: 'tracer', row: 0, col: 0, patch: null }), 'patch_previewed');
    expect(base.report).toBeNull();
    const streamed = of(await run({ type: 'job', id: 2, recipe: 'tracer' }), 'cell').find((c) => c.row === 0 && c.col === 0)!;
    expect(sha256Hex(base.rgba)).toBe(sha256Hex(streamed.rgba));
    const p = first(await run({ type: 'patch_preview', id: 3, recipe: 'tracer', row: 0, col: 0, patch }), 'patch_previewed');
    expect(p.report).toMatchObject({ status: 'applied', applied: 2 });
    expect(p.checks).not.toBeNull();
    expect(diffCount(p, base)).toBe(2);
    const rgb = paletteRgb(tracerJob.palette);
    expect([...p.rgba.subarray((40 * 96 + 40) * 4, (40 * 96 + 40) * 4 + 4)]).toEqual([rgb[18], rgb[19], rgb[20], 255]);
    expect(p.rgba[(40 * 96 + 41) * 4 + 3]).toBe(0);
    const stale = first(await run({ type: 'patch_preview', id: 4, recipe: 'tracer?arm_scale=1.2', row: 0, col: 0, patch }), 'patch_previewed');
    expect(stale.report!.status).toBe('stale');
    expect(stale.report!.applied).toBe(0);
    const widened = of(await run({ type: 'job', id: 5, recipe: 'tracer?arm_scale=1.2' }), 'cell').find((c) => c.row === 0 && c.col === 0)!;
    expect(sha256Hex(stale.rgba)).toBe(sha256Hex(widened.rgba));
    const border = first(await run({ type: 'patch_preview', id: 6, recipe: 'tracer', row: 0, col: 0, patch: { ...patch, edits: [{ x: 0, y: 5, index: 6 }] } }), 'patch_previewed');
    expect(border.report).toMatchObject({ status: 'invalid', applied: 0 });
    expect(border.report!.reason).toMatch(/1 px border/);
  });

  it('exports a patched sheet: the px parameter is in the reference, and the reference alone reproduces the files', async () => {
    const { run } = makeKernel();
    const events = await run({ type: 'job', id: 1, recipe: ref, withFiles: true });
    const done = first(events, 'done');
    expect(done.ref).toBe(ref);
    expect(done.patch_reports).toEqual([{ dir: 's', frame: 0, edits: 2, status: 'applied', applied: 2, reason: `geometry ${hash0.slice(0, 12)} matches` }]);
    expect(done.cells_match_export).toBe(true);
    // the exported diffuse sheet carries the edits
    const sheet = decodePng(done.files!['walk.png']);
    const rgb = paletteRgb(tracerJob.palette);
    expect([...sheet.rgba.subarray((40 * sheet.width + 40) * 4, (40 * sheet.width + 40) * 4 + 4)]).toEqual([rgb[18], rgb[19], rgb[20], 255]);
    expect(sheet.rgba[(40 * sheet.width + 41) * 4 + 3]).toBe(0);
    const plain = decodePng(tracer.files['walk.png']);
    expect(diffCount({ w: sheet.width, h: sheet.height, rgba: sheet.rgba }, { w: plain.width, h: plain.height, rgba: plain.rgba })).toBe(2);
    expect(done.hashes['walk.png']).not.toBe(tracer.hashes['walk.png']);
    // the CLI path (resolve the reference, run it) gives the same bytes, twice
    const cli = resolveRecipe(ref).run();
    expect(cli.hashes).toEqual(done.hashes);
    expect(resolveRecipe(ref).run().hashes).toEqual(done.hashes);
    expect(JSON.parse(Buffer.from(done.files!['telemetry.json']).toString('utf8')).recipe).toBe(ref);
    // gate 6 reads frame 0 of the sheet: the loop proof carries the patched frame 0
    const cell0 = new Uint8Array(96 * 96 * 4);
    for (let y = 0; y < 96; y++) cell0.set(sheet.rgba.subarray(y * sheet.width * 4, (y * sheet.width + 96) * 4), y * 96 * 4);
    expect(cli.telemetry.loop!.frame0_after_T_sha256[0]).toBe(sha256Hex(cell0));
    expect(cli.telemetry.loop!.frame0_after_T_sha256[1]).toBe(tracer.telemetry.loop!.frame0_after_T_sha256[1]);
    // without the parameter the tracer's bytes are what they always were
    expect(resolveRecipe('tracer?px=').run().hashes).toEqual(tracer.hashes);
  });

  it('reports a patch painted on other geometry as stale and leaves the sheet unpatched', async () => {
    const { run } = makeKernel();
    const staleRef = `tracer?arm_scale=1.2&px=${encodeURIComponent(`s/0/${hash0}/40.40.6`)}`;
    const done = first(await run({ type: 'job', id: 1, recipe: staleRef, withFiles: true }), 'done');
    expect(done.patch_reports.map((r) => [r.status, r.applied])).toEqual([['stale', 0]]);
    expect(done.patch_reports[0].reason).toMatch(/stale: painted on geometry/);
    const unpatched = resolveRecipe('tracer?arm_scale=1.2').run();
    for (const name of ['walk.png', 'walk_n.png', 'walk_e.png']) expect(done.hashes[name], name).toBe(unpatched.hashes[name]);
    expect(done.cells_match_export).toBe(true);
  });
});

describe('Render Kernel: ring GIF', () => {
  it('encodes the sheet of a recipe as the ring GIF, timed by rel_duration / fps', async () => {
    const { run } = makeKernel();
    const g = first(await run({ type: 'ring_gif', id: 1, recipe: 'tracer' }), 'ring_gif');
    expect(Buffer.from(g.bytes.subarray(0, 6)).toString('latin1')).toBe('GIF89a');
    expect(g.sha256).toBe(sha256Hex(g.bytes));
    const direct = ringGifOf(renderSheet(tracerJob).cells, tracerJob.palette, ringTiming(tracerJob.fps, tracerJob.rel_durations), { scale: 2, floor: FLOOR_TONES[1], layout: 'ring' });
    expect(g.sha256).toBe(sha256Hex(direct.bytes));
    expect([g.width, g.height, g.frames, g.scale, g.layout]).toEqual([direct.width, direct.height, 4, 2, 'ring']);
    // the tracer walks 4 keys in 600 ms: 150 ms a frame
    expect(g.delays_cs).toEqual([15, 15, 15, 15]);
    // after a job of the same reference the GIF comes from that job's sheet and is the same file
    await run({ type: 'job', id: 2, recipe: 'tracer' });
    expect(first(await run({ type: 'ring_gif', id: 3, recipe: 'tracer' }), 'ring_gif').sha256).toBe(g.sha256);
    expect(first(await makeKernel().run({ type: 'ring_gif', id: 4, recipe: 'tracer' }), 'ring_gif').sha256).toBe(g.sha256);
    const turn = first(await run({ type: 'ring_gif', id: 5, recipe: 'tracer', layout: 'turn', scale: 3 }), 'ring_gif');
    expect([turn.frames, turn.layout, turn.scale]).toEqual([8, 'turn', 3]);
    expect(turn.sha256).not.toBe(g.sha256);
    // another sheet, another GIF
    const eight = first(await run({ type: 'ring_gif', id: 6, recipe: 'tracer_walk8' }), 'ring_gif');
    expect(eight.frames).toBe(8);
    expect(eight.sha256).not.toBe(g.sha256);
  });
});

describe('Render Kernel: portraits', () => {
  it('renders the synthetic face, or the captured landmarks, and says which', async () => {
    const { run } = makeKernel();
    const s = first(await run({ type: 'portrait', id: 1 }), 'portrait');
    expect([s.w, s.h, s.source, s.look, s.ramp_spec, s.palette_id]).toEqual([160, 160, 'synthetic', 'portrait_chiaroscuro', 'hero', 'hero']);
    expect(s.sha256).toBe(sha256Hex(s.rgba));
    expect(s.sha256).toBe(sha256Hex(portraitOf().rgba));
    expect(first(await makeKernel().run({ type: 'portrait', id: 2 }), 'portrait').sha256).toBe(s.sha256);
    expect(s.report.landmarks).toBe(468);
    expect(s.report.opaque).toBeGreaterThan(8000);
    let opaque = 0;
    for (let k = 0; k < 160 * 160; k++) if (s.rgba[k * 4 + 3] === 255) opaque++;
    expect(opaque).toBe(s.report.opaque);
    const wood = first(await run({ type: 'portrait', id: 3, look: 'carved_woodcut' }), 'portrait');
    expect(wood.sha256).not.toBe(s.sha256);
    // a capture in the tracker's form: fractions of a 4:3 picture, y down
    const lm = syntheticFaceLandmarks();
    const points = new Float32Array(lm.length);
    for (let i = 0; i < 468; i++) points.set([(lm[i * 3] * 0.9) / (4 / 3), -lm[i * 3 + 1], -lm[i * 3 + 2] / (4 / 3)], i * 3);
    const c = first(await run({ type: 'portrait', id: 4, points, aspect: 4 / 3 }), 'portrait');
    expect(c.source).toBe('capture');
    expect(c.report.landmarks).toBe(468);
    expect(c.report.opaque).toBeGreaterThan(5000);
    expect(c.sha256).toBe(sha256Hex(portraitOf({ points, aspect: 4 / 3 }).rgba));
    // a narrower face than the synthetic one: another picture
    expect(c.sha256).not.toBe(s.sha256);
    expect(first(await run({ type: 'portrait', id: 5, points, aspect: 4 / 3 }), 'portrait').sha256).toBe(c.sha256);
  });
});

describe('Render Kernel: mocap pipeline recipe', () => {
  it('plans mocap_walk with raw and filtered curves, and applies key overrides from the reference', async () => {
    const { run } = makeKernel();
    const events = await run({ type: 'job', id: 1, recipe: 'mocap_walk' });
    const planned = first(events, 'planned');
    const pv = planned.preview.pipeline!;
    expect(pv).not.toBeNull();
    expect(planned.preview.dense).toBeNull();
    expect([planned.cell, planned.columns, planned.dir]).toEqual([[96, 96], 8, 'capsule_man/mocap_walk']);
    expect(pv.n_ticks).toBe(120);
    expect(pv.tick_ms).toBe(5);
    expect(pv.periodic).toBe(true);
    expect(Object.keys(pv.channels).length).toBe(15);
    for (const name of Object.keys(pv.channels)) {
      expect(pv.channels[name].raw.length, name).toBe(120);
      expect(pv.channels[name].filtered.length, name).toBe(120);
    }
    let moved = 0;
    for (let i = 0; i < 120; i++) if (Math.abs(pv.channels['leg_l.y'].raw[i] - pv.channels['leg_l.y'].filtered[i]) > 1e-4) moved++;
    expect(moved).toBeGreaterThan(30);
    expect(pv.keys.map((k) => k.tick)).toEqual(planned.preview.key_ticks);
    expect(pv.keys.filter((k) => k.reason === 'strike').map((k) => k.tick)).toEqual([0, 60]);
    expect(pv.capture).toMatch(/^synthetic capture: /);
    expect(pv.stages.length).toBe(7);
    const base = first(events, 'done');
    expect(base.hashes).toEqual(runMocapWalk().hashes);

    const pinnedEvents = await run({ type: 'job', id: 2, recipe: 'mocap_walk?ko=pin%3A7' });
    const pinned = first(pinnedEvents, 'planned');
    expect(pinned.ref).toBe('mocap_walk?ko=pin%3A7');
    expect(pinned.preview.key_ticks).toContain(7);
    expect(planned.preview.key_ticks).not.toContain(7);
    expect(pinned.preview.pipeline!.keys.find((k) => k.tick === 7)).toMatchObject({ pinned: true, reason: 'override' });
    // stages 1 to 5 did not run again: the curves are the same
    expect([...pinned.preview.pipeline!.channels['leg_l.y'].filtered]).toEqual([...pv.channels['leg_l.y'].filtered]);
    const done = first(pinnedEvents, 'done');
    expect(done.cells_match_export).toBe(true);
    expect(done.hashes['mocap_walk.png']).not.toBe(base.hashes['mocap_walk.png']);
    expect(done.hashes).toEqual(resolveRecipe('mocap_walk?ko=pin%3A7').run().hashes);

    const retimed = first(await run({ type: 'job', id: 3, recipe: 'mocap_walk?ko=retime%3A1%3A9' }), 'planned');
    expect(retimed.preview.rel_durations[1]).toBe(9);
    expect(retimed.preview.key_ticks).toEqual(planned.preview.key_ticks);
    const noisy = first(await run({ type: 'job', id: 4, recipe: 'mocap_walk?capture=noisy' }), 'planned');
    expect(noisy.preview.pipeline!.capture).toMatch(/seeded tracker noise/);
    expect([...noisy.preview.pipeline!.channels['leg_l.y'].raw]).not.toEqual([...pv.channels['leg_l.y'].raw]);
    // the tracer has no capture behind it: no pipeline, one dense track
    const tr = first(await run({ type: 'job', id: 5, recipe: 'tracer' }), 'planned');
    expect(tr.preview.pipeline).toBeNull();
    expect(tr.preview.dense).not.toBeNull();
  });
});

describe('PixelPatch brush history', () => {
  it('undoes and redoes whole strokes and yields a contract PixelPatch', () => {
    const h = new PatchHistory();
    expect(h.canUndo || h.canRedo).toBe(false);
    expect(h.toPatch('0'.repeat(64), 'walk', 0, 0)).toBeNull();
    h.begin();
    h.paint(10, 10, 3);
    h.paint(11, 10, 3);
    h.paint(10, 10, 4);
    expect(h.commit()).toBe(true);
    h.begin();
    expect(h.commit()).toBe(false);
    h.begin();
    h.paint(11, 10, -1);
    h.paint(5, 2, 7);
    h.commit();
    expect(h.strokeCount).toBe(2);
    expect(h.edits()).toEqual([{ x: 5, y: 2, index: 7 }, { x: 10, y: 10, index: 4 }, { x: 11, y: 10, index: -1 }]);
    expect(h.undo()).toBe(true);
    expect(h.edits()).toEqual([{ x: 10, y: 10, index: 4 }, { x: 11, y: 10, index: 3 }]);
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toBe(true);
    expect(h.edits().length).toBe(3);
    expect(h.redo()).toBe(false);
    h.undo();
    h.undo();
    expect(h.undo()).toBe(false);
    expect(h.edits()).toEqual([]);
    h.redo();
    // a new stroke after an undo drops the redo branch
    h.begin();
    h.paint(1, 1, 1);
    h.commit();
    expect(h.canRedo).toBe(false);
    const patch = h.toPatch('ab'.repeat(32), 'walk', 6, 2)!;
    expect(patch).toEqual({ geometry_hash: 'ab'.repeat(32), clip_id: 'walk', dir: 'w', frame: 2, edits: [{ x: 1, y: 1, index: 1 }, { x: 10, y: 10, index: 4 }, { x: 11, y: 10, index: 3 }] });
    expect(() => h.paint(1.5, 0, 0)).toThrow();
    expect(() => h.paint(0, 0, 255)).toThrow();
    expect(() => h.toPatch('nope', 'walk', 0, 0)).toThrow();
  });

  it('comes back from the edits of a recipe reference as one stroke, and drops an aborted stroke', () => {
    const h = PatchHistory.fromEdits([{ x: 3, y: 3, index: 2 }, { x: 4, y: 3, index: -1 }]);
    expect(h.strokeCount).toBe(1);
    expect(h.edits()).toEqual([{ x: 3, y: 3, index: 2 }, { x: 4, y: 3, index: -1 }]);
    h.begin();
    h.paint(9, 9, 1);
    expect(h.edits().length).toBe(3);
    h.abort();
    expect(h.edits().length).toBe(2);
    expect(h.strokeCount).toBe(1);
    expect(h.undo()).toBe(true);
    expect(h.edits()).toEqual([]);
    expect(PatchHistory.fromEdits([]).canUndo).toBe(false);
  });
});
