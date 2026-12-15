/**
 * The studio's workspaces in the real installed Edge (Chromium), driven by playwright-core
 * with real mouse and keyboard input. One browser and one studio server for the whole file;
 * every test starts from the default parameters. Requests to anything but loopback are
 * aborted and recorded by the helper, and the last test checks that there were none.
 *
 * What the page shows is compared with the Phase 1 packages run here under Node: a Render
 * Kernel driven directly (cast presets, the Texel Inspector), the adapters' native calls
 * (plates, ring GIF, portraits), and fresh CLI processes (every exported sheet).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FLOOR_TONES, GateReport, PixelPatch, SCHEMA_VERSION, GATE_NAMES, decodePng, sha256Hex, validate } from '@sakugra/contracts';
import { LOOKS, renderSheet, syntheticFaceLandmarks } from '@sakugra/pixel-renderer';
import { CAST_IDS, CAST_PRESETS } from '@sakugra/rig-core';
import { findHarnessDev, godotPath } from '../../../tools/sakugra-gate/src/run.ts';
import { listCastPresets } from '../src/adapters/castPresets.ts';
import { plate2up } from '../src/adapters/plates.ts';
import { portraitOf } from '../src/adapters/portrait.ts';
import { ringGifOf, ringTiming } from '../src/adapters/ringGif.ts';
import { runTracer, tracerPlan } from '../src/index.ts';
import { Kernel } from '../src/kernel/kernel.ts';
import { type KernelEvent, type KernelEventOf, type KernelRequest } from '../src/kernel/protocol.ts';
import { runMocapWalk } from '../src/mocapRecipe.ts';
import { resolveRecipe } from '../src/recipePacks.ts';
import { nodeHashRecipe } from '../src/server/proc.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = join(PKG, 'out', 'shots');
const gateTools = findHarnessDev() !== null && existsSync(godotPath());
const tracer = runTracer();
const tracerJob = tracerPlan().job;
const RECIPE_IDS = ['cast', 'mocap_walk', 'tracer', 'tracer_walk8'];

/** One request to a Render Kernel run here under Node (the class the page's Worker wraps). */
async function nodeKernel<T extends KernelEvent['type']>(req: KernelRequest, type: T): Promise<KernelEventOf<T>> {
  const events: KernelEvent[] = [];
  const kernel = new Kernel({ post: (ev) => events.push(ev), yieldNow: () => Promise.resolve(), now: () => 0, scope: 'NodeTest' });
  await kernel.handle(req);
  const ev = events.find((e) => e.type === type);
  if (!ev) throw new Error(`no ${type} event: ${JSON.stringify(events.filter((e) => e.type === 'error'))}`);
  return ev as KernelEventOf<T>;
}
const cellsSha = (cells: { rgba: Uint8Array }[]): string => sha256Hex(Buffer.concat(cells.map((c) => Buffer.from(c.rgba))));

interface PagePreset {
  preset: string;
  state: string;
  key: number;
  keys: number;
  look: string;
  cell: [number, number];
  metres_per_texel: number;
  palette_id: string;
  weapon: string | null;
  weapon_note: string;
  triangles: number;
  strokes: number;
  cells: { row: number; w: number; h: number; rgba: Uint8Array; opaque: number }[];
}
interface PageKeyHandle {
  key: number;
  x: number;
  y: number;
  value: number;
  tick: number;
  overridden: boolean;
}
interface PageKeyOverride {
  kind: string;
  key?: number;
  tick?: number;
  to_tick?: number;
  rel_duration?: number;
}
interface PagePipeline {
  capture: string;
  stages: string[];
  n_ticks: number;
  tick_ms: number;
  channels: Record<string, { raw: Float64Array; filtered: Float64Array }>;
  keys: { tick: number; rel_duration: number; pinned: boolean; moved: boolean; reason: string }[];
}

/** What the tests read from `window.cfStudio` inside the page. */
interface PageStudio {
  open: (id: string) => void;
  workspace: string;
  app: {
    ref: string;
    params: Record<string, number | boolean | string>;
    focus: { row: number; col: number };
    stage: string;
    error: string | null;
    jobsDone: number;
    info: {
      scope: string;
      recipes: { id: string }[];
      presets: { id: string; available: boolean; cell: [number, number]; states: string[] }[];
      looks: { id: string; available: boolean }[];
      adapters: { id: string; wired: boolean; native_present: boolean | null }[];
      plate_scales: number[];
    } | null;
    done: { ref: string; hashes: Record<string, string>; cells_match_export: boolean; scope: string; patch_reports: { dir: string; frame: number; status: string; applied: number }[] } | null;
    planned: { ref: string; dir: string; columns: number; geometry: string[]; palette: string[]; cell: [number, number]; preview: { key_ticks: number[]; rel_durations: number[]; pipeline: PagePipeline | null } } | null;
    api: { connected: boolean };
    whenIdle: () => Promise<void>;
    resetAllParams: () => void;
    setFocus: (row: number, col: number) => void;
    setRecipe: (id: string) => void;
  };
  viewport?: {
    state: () => { webgl: boolean; reason: string; frames: number; triangles: number; key: number; handles: string[]; selected: string | null; light: { az: number; el: number }; camera: [number, number, number] };
    coverage: () => number;
    screenOf: (id: string) => [number, number] | null;
    ikMove: (id: string, dx: number, dy: number, dz: number) => boolean;
    snap: (row: number, focus: boolean) => void;
  };
  forge: { lastPreset: PagePreset | null; lastTexel: unknown; previews: number; look: () => string; patches: () => PixelPatch[] };
  curves: { mode: string; handles: () => PageKeyHandle[]; keyOverrides: () => PageKeyOverride[]; setKeyOverrides: (list: PageKeyOverride[]) => void };
  portrait: {
    cameraState: string;
    liveTracks: () => number;
    fade: { level: number; finished: number; maxAlpha: () => number };
    lastPortrait: { source: string; look: string; sha256: string; w: number; h: number } | null;
    captured: { aspect: number } | null;
    renderPortrait: (source: 'synthetic' | 'capture') => Promise<unknown>;
    setCapturedFace: (points: Float32Array | null, aspect?: number) => boolean;
  };
  mediapipe: { state: string; detail: string; results: number };
  review: { lastDiff: number; lastGif: { ref: string; bytes: Uint8Array; sha256: string; width: number; height: number; frames: number } | null };
}
/** Helpers the test file installs in the page. */
interface PageTools {
  sha: (bytes: Uint8Array) => Promise<string>;
  /** SHA-256 of the RGBA pixels a canvas holds. */
  canvasSha: (selector: string) => Promise<string>;
}
interface PageGlobals {
  cfStudio: PageStudio;
  cfTest: PageTools;
}

describe.runIf(edgeInstalled())('studio workspaces in real Edge', () => {
  let s: Studio;
  /** Run a function in the page with `window.cfStudio` and the page tools. */
  const inPage = <T, A>(fn: (studio: PageStudio, arg: A, tools: PageTools) => T | Promise<T>, arg?: A): Promise<T> =>
    s.page.evaluate(([src, a]) => (0, eval)(`(${src})`)((globalThis as unknown as PageGlobals).cfStudio, a, (globalThis as unknown as PageGlobals).cfTest), [fn.toString(), arg] as const) as Promise<T>;
  const idle = async (): Promise<{ ref: string; hashes: Record<string, string>; match: boolean; error: string | null }> => {
    // let the parameter debounce start the job before waiting for it
    await s.page.waitForTimeout(90);
    return inPage(async (studio) => {
      await studio.app.whenIdle();
      return { ref: studio.app.ref, hashes: studio.app.done?.hashes ?? {}, match: studio.app.done?.cells_match_export === true, error: studio.app.error };
    });
  };
  const shot = async (name: string): Promise<void> => {
    mkdirSync(SHOTS, { recursive: true });
    await s.page.screenshot({ path: join(SHOTS, `${name}.png`) });
  };
  const canvasSha = (selector: string): Promise<string> => inPage((_studio, sel, tools) => tools.canvasSha(sel), selector);

  beforeAll(async () => {
    // no vendored MediaPipe here, whatever the tree holds: Portrait Forge must say so and carry on
    s = await openStudio({ name: 'workspaces', server: { vendorRoot: join(PKG, 'out', 'no-such-vendor') } });
    await s.page.goto(s.server.url, { waitUntil: 'load' });
    await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio?.app?.jobsDone === 1, undefined, { timeout: 60000 });
    await s.page.evaluate(() => {
      const sha = async (bytes: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))].map((b) => b.toString(16).padStart(2, '0')).join('');
      (globalThis as unknown as PageGlobals).cfTest = {
        sha,
        canvasSha: (selector) => {
          const cv = document.querySelector(selector) as HTMLCanvasElement;
          const data = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
          return sha(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        },
      };
    });
  }, 180000);

  afterAll(async () => {
    await s?.close();
  });

  beforeEach(async () => {
    await inPage((studio) => {
      studio.app.setRecipe('tracer');
      studio.app.resetAllParams();
      studio.app.setFocus(0, 0);
    });
    await idle();
  });

  it('the kernel Worker describes what this build has: four recipes, ten presets, five looks, every adapter wired', async () => {
    const info = (await inPage((studio) => studio.app.info))!;
    expect(info.scope).toBe('DedicatedWorkerGlobalScope');
    expect(info.recipes.map((r) => r.id)).toEqual(RECIPE_IDS);
    expect(info.presets.map((p) => p.id)).toEqual(['capsule_man', ...CAST_IDS]);
    expect(info.presets.every((p) => p.available)).toBe(true);
    expect(info.looks.map((l) => l.id)).toEqual(Object.keys(LOOKS));
    expect(info.looks.length).toBe(7);
    expect(info.looks.every((l) => l.available)).toBe(true);
    expect(info.adapters.length).toBeGreaterThanOrEqual(10);
    expect(info.adapters.filter((a) => !a.wired)).toEqual([]);
    // every native export an adapter names exists in the page's bundle (the MediaPipe files are checked at run time, so null there)
    expect(info.adapters.filter((a) => a.native_present === false)).toEqual([]);
    expect(info.plate_scales).toEqual([12, 13, 14]);
  });

  describe('Three.js viewport (preview only)', () => {
    beforeEach(async () => {
      await inPage((studio) => {
        studio.open('forge');
        studio.viewport!.snap(0, false);
      });
    });

    it('draws the key mesh with WebGL from the bundled Three.js, with limb and light handles', async () => {
      const v = await inPage((studio) => ({ ...studio.viewport!.state(), coverage: studio.viewport!.coverage() }));
      expect(v.webgl, v.reason).toBe(true);
      expect(v.triangles).toBeGreaterThan(500);
      expect(v.handles.sort()).toEqual(['arm_l', 'arm_r', 'leg_l', 'leg_r']);
      // something other than the background was drawn, and it does not fill the view
      expect(v.coverage).toBeGreaterThan(0.03);
      expect(v.coverage).toBeLessThan(0.7);
      expect(await s.page.locator('[data-viewport3d] canvas').count()).toBe(1);
      // three.js came out of the page's own bundle: no script or module request left the app's /assets
      expect(s.requests.filter((u) => /three/i.test(u) && !u.startsWith(s.server.url))).toEqual([]);
    });

    it('the direction gizmo snaps the view to a sprite camera and focuses that row', async () => {
      const before = await inPage((studio) => studio.viewport!.state().camera);
      await s.page.locator('[data-dir="e"]').click();
      const after = await inPage((studio) => ({ camera: studio.viewport!.state().camera, focus: studio.app.focus }));
      expect(after.focus.row).toBe(2);
      // the e camera looks along -x: the eye sits on the -x side... or +x; either way it left the z axis
      expect(Math.abs(after.camera[0])).toBeGreaterThan(3);
      expect(Math.abs(after.camera[2])).toBeLessThan(0.01);
      expect(Math.abs(before[2])).toBeGreaterThan(3);
    });

    it('dragging the light ball with the mouse changes the light, and the worker then renders exactly what the CLI renders for it', async () => {
      const base = await idle();
      const canvas = (await s.page.locator('[data-viewport3d] canvas').boundingBox())!;
      const at = (await inPage((studio) => studio.viewport!.screenOf('light')))!;
      await s.page.mouse.move(canvas.x + at[0], canvas.y + at[1]);
      await s.page.mouse.down();
      await s.page.mouse.move(canvas.x + at[0] + 70, canvas.y + at[1] + 25, { steps: 8 });
      await s.page.mouse.up();
      const run = await idle();
      const light = await inPage((studio) => ({ ...studio.viewport!.state().light, cam: studio.viewport!.state().camera }));
      expect(run.error).toBeNull();
      // the ball moved right and down on screen: azimuth turned toward +x, elevation dropped
      expect(light.az).toBeGreaterThan(-45);
      expect(light.el).toBeLessThan(55);
      expect(light.az % 5).toBe(0);
      expect(run.ref).toBe(`tracer?light_az=${light.az}&light_el=${light.el}`);
      expect(run.hashes['walk.png']).not.toBe(base.hashes['walk.png']);
      expect(run.match).toBe(true);
      // the orbit camera did not move while the light was dragged
      expect(light.cam[2]).toBeGreaterThan(3);
      expect(run.hashes).toEqual(await nodeHashRecipe(run.ref));
    });

    it('a limb handle solves IK into key-pose overrides, and the result is again byte-identical to the CLI', async () => {
      const base = await idle();
      expect(await inPage((studio) => studio.viewport!.ikMove('leg_l', 0, 0.08, 0.1))).toBe(true);
      const run = await idle();
      expect(run.error).toBeNull();
      const ov = String(await inPage((studio) => studio.app.params.ov));
      expect(ov).toMatch(/^hip_l:0:-?\d+(\.\d+)?,knee_l:0:-\d+(\.\d+)?$/);
      expect(run.ref).toBe(`tracer?ov=${encodeURIComponent(ov)}`);
      expect(run.hashes['walk.png']).not.toBe(base.hashes['walk.png']);
      expect(run.hashes).toEqual(await nodeHashRecipe(run.ref));
      // an unknown limb is refused, not guessed
      expect(await inPage((studio) => studio.viewport!.ikMove('tail', 0, 0.1, 0))).toBe(false);
    });

    it('the translate gizmo on a clicked limb ball can be dragged with the mouse', async () => {
      await s.page.locator('[data-dir="se"]').click();
      const canvas = (await s.page.locator('[data-viewport3d] canvas').boundingBox())!;
      const at = (await inPage((studio) => studio.viewport!.screenOf('arm_l')))!;
      await s.page.mouse.click(canvas.x + at[0], canvas.y + at[1]);
      expect(await inPage((studio) => studio.viewport!.state().selected)).toBe('arm_l');
      // the Y arrow of the gizmo starts at the ball and points up
      await s.page.mouse.move(canvas.x + at[0], canvas.y + at[1] - 14);
      await s.page.mouse.down();
      await s.page.mouse.move(canvas.x + at[0], canvas.y + at[1] - 40, { steps: 6 });
      await s.page.mouse.up();
      const run = await idle();
      const ov = String(await inPage((studio) => studio.app.params.ov));
      expect(run.error).toBeNull();
      expect(ov).toMatch(/^elbow_l:0:\d+(\.\d+)?,shoulder_l:0:-?\d+(\.\d+)?$/);
      expect(run.match).toBe(true);
      await shot('forge-viewport');
    });
  });

  describe('Rig & Cast Forge', () => {
    const cell = (): ReturnType<Studio['page']['locator']> => s.page.locator('[data-canvas="focus-cell"]');
    /** RGBA of one texel of the focus-cell canvas (1x data behind the enlarged view). */
    const texel = (x: number, y: number): Promise<number[]> => cell().evaluate((c, [px, py]) => [...(c as HTMLCanvasElement).getContext('2d')!.getImageData(px, py, 1, 1).data], [x, y]);
    const at = (x: number, y: number): { x: number; y: number } => ({ x: x * 6 + 3, y: y * 6 + 3 });
    /** The preset preview the page holds, once it is the one asked for. */
    const preset = async (id: string, state: string, key: number): Promise<Omit<PagePreset, 'cells'> & { sha: string; rows: number[]; sizes: number[][]; opaque: number[] }> => {
      await s.page.waitForFunction(
        ([p, st, k]) => {
          const last = (globalThis as unknown as PageGlobals).cfStudio.forge.lastPreset;
          return last !== null && last.preset === p && last.state === st && last.key === k && document.querySelector(`[data-preset-note="${p}"]`) !== null;
        },
        [id, state, key] as const,
        { timeout: 60000 },
      );
      return inPage(async (studio, _arg, tools) => {
        const { cells, ...rest } = studio.forge.lastPreset!;
        const all = new Uint8Array(cells.reduce((n, c) => n + c.rgba.length, 0));
        let o = 0;
        for (const c of cells) {
          all.set(c.rgba, o);
          o += c.rgba.length;
        }
        return { ...rest, sha: await tools.sha(all), rows: cells.map((c) => c.row), sizes: cells.map((c) => [c.w, c.h]), opaque: cells.map((c) => c.opaque) };
      });
    };

    beforeEach(async () => {
      await inPage((studio) => studio.open('forge'));
      await s.page.locator('[data-action="clear-patch"]').click();
    });

    it('lists the cast: all ten presets are usable on their own cell, and each preview is the dressed character rig-core and the renderer give under Node', async () => {
      const buttons = s.page.locator('[data-presets] [data-preset]');
      expect(await buttons.count()).toBe(10);
      expect(await buttons.evaluateAll((els) => els.filter((e) => (e as HTMLButtonElement).disabled).length)).toBe(0);
      expect(await s.page.locator('[data-presets]').textContent()).not.toMatch(/not available/);
      const listed = await buttons.evaluateAll((els) => els.map((e) => [(e as HTMLElement).dataset.preset, (e as HTMLElement).dataset.cell]));
      expect(listed).toEqual([['capsule_man', '96x96'], ...CAST_IDS.map((id) => [id, `${CAST_PRESETS[id]().cell[0]}x${CAST_PRESETS[id]().cell[1]}`])]);
      // not one size for all: the cast has 64, 80 and 96 px cells
      expect(new Set(listed.map((l) => l[1])).size).toBe(3);

      // every preset at rest: its own cell and scale, 8 directions, the bytes of a Node kernel
      const bare = await nodeKernel({ type: 'preset', id: 1, preset: 'capsule_man' }, 'preset_cells');
      const seen = new Set<string>();
      for (const id of CAST_IDS) {
        const native = CAST_PRESETS[id]();
        await s.page.locator(`[data-preset="${id}"]`).click();
        const got = await preset(id, 'rest', 0);
        const node = await nodeKernel({ type: 'preset', id: 1, preset: id }, 'preset_cells');
        expect(got.cell, id).toEqual(native.cell);
        expect(got.metres_per_texel, id).toBe(native.metres_per_texel);
        expect(got.rows).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
        expect(got.sizes.every((sz) => sz[0] === native.cell[0] && sz[1] === native.cell[1])).toBe(true);
        expect(got.sha, id).toBe(cellsSha(node.cells));
        expect(got.opaque).toEqual(node.cells.map((c) => c.opaque));
        expect(Math.min(...got.opaque), id).toBeGreaterThan((native.cell[0] * native.cell[1]) / 20);
        // dressed (appendCharacter with castExtras), not the bare body
        expect(got.triangles, id).toBe(node.triangles);
        expect(got.triangles, id).toBeGreaterThan(bare.triangles * 2);
        expect(await s.page.locator('[data-preset-note]').getAttribute('data-preset-cell')).toBe(`${native.cell[0]}x${native.cell[1]}`);
        seen.add(got.sha);
      }
      expect(seen.size).toBe(9);

      // on screen: 8 true-pixel direction cells and the focus direction enlarged, and they are those bytes
      await s.page.locator('[data-preset="hero_child"]').click();
      const child = await preset('hero_child', 'rest', 0);
      expect(child.cell).toEqual([64, 64]);
      expect(await s.page.locator('[data-preset-view] canvas').count()).toBe(9);
      expect(await s.page.locator('[data-canvas="preset-s"]').evaluate((c) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height, getComputedStyle(c).imageRendering])).toEqual([64, 64, 'pixelated']);
      const nodeChild = await nodeKernel({ type: 'preset', id: 1, preset: 'hero_child' }, 'preset_cells');
      expect(await canvasSha('[data-canvas="preset-s"]')).toBe(sha256Hex(nodeChild.cells[0].rgba));
      expect(await canvasSha('[data-canvas="preset-big"]')).toBe(sha256Hex(nodeChild.cells[0].rgba));
      expect(await s.page.locator('[data-preset-note]').textContent()).toMatch(/^hero_child: rest, 64x64 at \d+\.\d mm per texel, palette \w+, look sakugra_pixel\. Dressed character: \d+ triangles, \d+ strokes\. Widest rings: \w+ \d+\.\d tx/);

      // a gameplay state: the pose picker lists what rig-core can pose for this preset, on the state's own cell
      const states = listCastPresets().find((p) => p.id === 'hero_child')!.states;
      expect(states).toContain('crystal_slash');
      expect(await s.page.locator('[data-control="preset-state"] option').allTextContents()).toEqual(states);
      await s.page.locator('[data-control="preset-state"]').selectOption('crystal_slash');
      await preset('hero_child', 'crystal_slash', 0);
      expect(await s.page.locator('[data-control="preset-key"] option').count()).toBe(8);
      await s.page.locator('[data-control="preset-key"]').selectOption('3');
      const slash = await preset('hero_child', 'crystal_slash', 3);
      const nodeSlash = await nodeKernel({ type: 'preset', id: 1, preset: 'hero_child', state: 'crystal_slash', key: 3 }, 'preset_cells');
      expect(slash.cell).toEqual([160, 160]);
      expect([slash.keys, slash.weapon]).toEqual([8, 'moon_greatsword']);
      expect(slash.sha).toBe(cellsSha(nodeSlash.cells));
      expect(slash.sha).not.toBe(child.sha);
      expect(await s.page.locator('[data-preset-note]').textContent()).toMatch(/^hero_child: crystal_slash key 3\/7, 160x160 .*weapon moon_greatsword/);
      await shot('forge-cast');

      // Capsule-Man has no feet: rig-core builds no gameplay state for it, so the picker offers the rest pose only
      await s.page.locator('[data-preset="capsule_man"]').click();
      const capsule = await preset('capsule_man', 'rest', 0);
      expect(await s.page.locator('[data-control="preset-state"] option').allTextContents()).toEqual(['rest']);
      expect(capsule.cell).toEqual([96, 96]);
      expect(capsule.sha).toBe(cellsSha(bare.cells));
      expect(capsule.triangles).toBe(bare.triangles);
    }, 240000);

    it('offers the five looks of pixel-renderer; picking one re-renders the sheet and the preset in it, byte-identical to the CLI', async () => {
      const looks = s.page.locator('[data-looks] [data-look]');
      expect(await looks.evaluateAll((els) => els.map((e) => [(e as HTMLElement).dataset.look, (e as HTMLButtonElement).disabled]))).toEqual(Object.keys(LOOKS).map((id) => [id, false]));
      expect(await s.page.locator('[data-look].on').getAttribute('data-look')).toBe('sakugra_pixel');
      await s.page.locator('[data-look="carved_woodcut"]').click();
      const run = await idle();
      expect(run.error).toBeNull();
      expect(run.ref).toBe('tracer?look=carved_woodcut');
      expect(run.match).toBe(true);
      expect(run.hashes['walk.png']).not.toBe(tracer.hashes['walk.png']);
      expect(run.hashes).toEqual(await nodeHashRecipe(run.ref));
      expect(await s.page.locator('[data-look].on').getAttribute('data-look')).toBe('carved_woodcut');
      // the preset preview follows the look on the bench
      await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio.forge.lastPreset?.look === 'carved_woodcut', undefined, { timeout: 30000 });
      const got = await inPage(async (studio, _arg, tools) => ({ preset: studio.forge.lastPreset!.preset, sha: await tools.sha(studio.forge.lastPreset!.cells[0].rgba) }));
      const node = await nodeKernel({ type: 'preset', id: 1, preset: got.preset, look: 'carved_woodcut' }, 'preset_cells');
      expect(got.sha).toBe(sha256Hex(node.cells[0].rgba));
      expect(got.sha).not.toBe(sha256Hex((await nodeKernel({ type: 'preset', id: 1, preset: got.preset }, 'preset_cells')).cells[0].rgba));
    });

    it('a slider shows its widths in texels and re-renders live; the bytes equal a CLI run of the same reference', async () => {
      const before = await s.page.locator('[data-readout="arm_scale"]').textContent();
      expect(before).toMatch(/RightUpperArm 4\.2 tx/);
      await s.page.locator('[data-param="arm_scale"]').fill('1.2');
      const run = await idle();
      expect(run.error).toBeNull();
      expect(run.ref).toBe('tracer?arm_scale=1.2');
      expect(await s.page.locator('[data-readout="arm_scale"]').textContent()).toMatch(/RightUpperArm 5\.1 tx/);
      expect(await s.page.locator('[data-value="arm_scale"]').textContent()).toBe('x1.20');
      expect(run.hashes['walk.png']).not.toBe(tracer.hashes['walk.png']);
      expect(run.match).toBe(true);
      expect(run.hashes).toEqual(await nodeHashRecipe('tracer?arm_scale=1.2'));
      expect(await s.page.locator('[data-hash="walk.png"]').first().textContent()).toBe(run.hashes['walk.png']);
    });

    it('attire and weapon toggles change the export (no blade: no emission sheet)', async () => {
      await s.page.locator('[data-param="weapon"]').uncheck();
      await s.page.locator('[data-param="scarf"]').uncheck();
      const run = await idle();
      expect(run.ref).toBe('tracer?scarf=0&weapon=0');
      expect(Object.keys(run.hashes).sort()).toEqual(['manifest.json', 'telemetry.json', 'walk.png', 'walk_n.png']);
      expect(run.hashes).toEqual(await nodeHashRecipe('tracer?weapon=0&scarf=0'));
      await s.page.locator('[data-action="reset-params"]').click();
      const back = await idle();
      expect(back.ref).toBe('tracer');
      expect(back.hashes).toEqual(tracer.hashes);
      expect(await s.page.locator('[data-param="weapon"]').isChecked()).toBe(true);
    });

    it('the live sheet is the exported sheet, texel for texel, and is never smoothed', async () => {
      const run = await idle();
      expect(run.hashes).toEqual(tracer.hashes);
      const sheet = s.page.locator('[data-panel="sheet"] [data-canvas="sheet"]');
      const got = await sheet.evaluate(async (c) => {
        const cv = c as HTMLCanvasElement;
        const data = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data.buffer, data.byteOffset, data.byteLength)));
        return { w: cv.width, h: cv.height, css: [cv.style.width, getComputedStyle(cv).imageRendering], sha: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') };
      });
      const png = decodePng(tracer.files['walk.png']);
      expect([got.w, got.h]).toEqual([png.width, png.height]);
      expect(got.css).toEqual([`${png.width}px`, 'pixelated']);
      expect(got.sha).toBe(sha256Hex(png.rgba));
    });

    it('the Texel Inspector gives the renderer\'s own explanation of an opaque texel and of a transparent one', async () => {
      const palette = await inPage((studio) => studio.app.planned!.palette);
      await s.page.locator('[data-tool="inspect"]').click();
      await cell().click({ position: at(48, 40) });
      await s.page.waitForFunction(() => document.querySelector('[data-inspector] [data-field="texel"]')?.textContent === '48,40 of s frame 0');
      const field = (k: string): Promise<string | null> => s.page.locator(`[data-inspector] [data-field="${k}"]`).textContent();
      // the page's answer is explainTexel's answer for this cell, as a Node kernel gives it
      const node = (await nodeKernel({ type: 'inspect', id: 1, recipe: 'tracer', row: 0, col: 0, x: 48, y: 40 }, 'inspected')).texel;
      expect(await inPage((studio) => JSON.parse(JSON.stringify(studio.forge.lastTexel)) as unknown)).toEqual(JSON.parse(JSON.stringify(node)));
      expect(node.kind).toBe('mesh');
      expect(node.material_name).toBe('tunic_charcoal');
      expect(await field('kind')).toBe('mesh');
      expect(await field('material')).toMatch(/^tunic_charcoal, ramp step \d of \d, tone -?\d\.\d{3}$/);
      expect(await field('part')).toMatch(new RegExp(`^${node.part} \\(.+\\)$`));
      expect(await field('colour')).toBe(`palette index ${node.index}, #${palette[node.index!]}`);
      // the inspector's colour is the colour on screen
      const hex = palette[node.index!];
      expect((await texel(48, 40)).slice(0, 3)).toEqual([parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]);
      expect(await field('coverage')).toBe(`${node.coverage.samples}/64 sub-samples (${node.coverage.needed} needed: opaque)`);
      expect(node.coverage.samples).toBeGreaterThanOrEqual(node.coverage.needed);
      expect(await field('candidates')).toMatch(/^part \d+ \w+: \d+ x \d+(\.\d+)? = \d+\.\d/);
      expect(await field('depth')).toMatch(/^-?\d+\.\d\d tx$/);
      // the passes that touched it: the owner resolve, then the shading that gave it its palette index
      expect(await field('history')).toMatch(new RegExp(`^resolve: mesh > shade: mesh ${node.index}`));
      expect((await field('why'))!.length).toBeGreaterThan(10);
      expect(await s.page.locator('[data-panel="inspector"] .note').textContent()).toBe('Source: pixel-renderer explainTexel.');

      await cell().click({ position: at(2, 2) });
      await s.page.waitForFunction(() => document.querySelector('[data-inspector] [data-field="texel"]')?.textContent === '2,2 of s frame 0');
      const empty = (await nodeKernel({ type: 'inspect', id: 2, recipe: 'tracer', row: 0, col: 0, x: 2, y: 2 }, 'inspected')).texel;
      expect(await inPage((studio) => JSON.parse(JSON.stringify(studio.forge.lastTexel)) as unknown)).toEqual(JSON.parse(JSON.stringify(empty)));
      expect(await field('colour')).toBe('transparent');
      expect(await field('kind')).toBe('none');
      expect(await field('coverage')).toBe('0/64 sub-samples (32 needed: not opaque)');
      expect((await texel(2, 2))[3]).toBe(0);
    });

    it('PixelPatch brush: paint, undo, redo, erase and save; the renderer previews each stroke, and the exported sheet carries the patch', async () => {
      const palette = await inPage((studio) => studio.app.planned!.palette);
      const geometry0 = (await inPage((studio) => studio.app.planned!.geometry))[0];
      const rgb = (i: number): number[] => [parseInt(palette[i].slice(0, 2), 16), parseInt(palette[i].slice(2, 4), 16), parseInt(palette[i].slice(4, 6), 16), 255];
      const original = await texel(48, 40);
      expect(original[3]).toBe(255);
      expect(await texel(20, 20)).toEqual([0, 0, 0, 0]);
      expect(await s.page.locator('[data-action="undo"]').isDisabled()).toBe(true);
      const previews0 = await inPage((studio) => studio.forge.previews);

      // stroke 1: a drag across empty texels with palette colour 6
      await s.page.locator('[data-swatch="6"]').click();
      const box = (await cell().boundingBox())!;
      await s.page.mouse.move(box.x + at(20, 20).x, box.y + at(20, 20).y);
      await s.page.mouse.down();
      await s.page.mouse.move(box.x + at(26, 20).x, box.y + at(26, 20).y, { steps: 12 });
      await s.page.mouse.up();
      // the renderer (applyPixelPatch in the kernel Worker) answered the preview and applied it
      await s.page.waitForFunction((n) => (globalThis as unknown as PageGlobals).cfStudio.forge.previews > n, previews0, { timeout: 20000 });
      await s.page.waitForSelector('[data-patch-report][data-status="applied"]');
      expect(await s.page.locator('[data-patch-report]').textContent()).toMatch(/^preview: applied, \d texels \(geometry [0-9a-f]{12} matches\); gate counts on this cell: \d+ orphans, 0 on the border, \d+ confetti islands$/);
      // the stroke became the recipe's px parameter and the sheet was rendered again with it
      const first = await idle();
      expect(first.error).toBeNull();
      expect(first.ref).toBe(`tracer?px=${encodeURIComponent(`s/0/${geometry0}/20.20.6,21.20.6,22.20.6,23.20.6,24.20.6,25.20.6,26.20.6`)}`);
      expect(first.match).toBe(true);
      expect(await texel(20, 20)).toEqual(rgb(6));
      expect(await texel(26, 20)).toEqual(rgb(6));
      expect(await texel(40, 20)).toEqual([0, 0, 0, 0]);
      expect(await inPage((studio) => studio.app.done!.patch_reports.map((r) => [r.dir, r.frame, r.status, r.applied]))).toEqual([['s', 0, 'applied', 7]]);
      expect(await s.page.locator('[data-patch-msg]').textContent()).toBe('Sheet: 1 patch drawn (7 texels); the export carries them.');
      expect(first.hashes['walk.png']).not.toBe(tracer.hashes['walk.png']);
      // the blade's emission sheet is not painted on
      expect(first.hashes['walk_e.png']).toBe(tracer.hashes['walk_e.png']);
      expect(first.hashes).toEqual(await nodeHashRecipe(first.ref));

      // stroke 2: one click on the body with colour 30
      await s.page.locator('[data-swatch="30"]').click();
      await cell().click({ position: at(48, 40) });
      await idle();
      expect(await texel(48, 40)).toEqual(rgb(30));
      expect(await s.page.locator('[data-patch-info]').textContent()).toMatch(/^this cell: 2 strokes, 8 texels patched\. Other patched cells: 0\. Brush colour: palette index 30\.$/);

      // undo takes back the last stroke only; redo brings it back
      await s.page.locator('[data-action="undo"]').click();
      expect((await idle()).ref).toBe(first.ref);
      expect(await texel(48, 40)).toEqual(original);
      expect(await texel(20, 20)).toEqual(rgb(6));
      await s.page.locator('[data-action="redo"]').click();
      await idle();
      expect(await texel(48, 40)).toEqual(rgb(30));
      // keyboard: Ctrl+Z twice empties the cell and the sheet is the tracer's again, byte for byte
      await s.page.keyboard.press('Control+z');
      await s.page.keyboard.press('Control+z');
      const emptied = await idle();
      expect(emptied.ref).toBe('tracer');
      expect(emptied.hashes).toEqual(tracer.hashes);
      expect(await texel(20, 20)).toEqual([0, 0, 0, 0]);
      expect(await texel(48, 40)).toEqual(original);
      expect(await s.page.locator('[data-action="undo"]').isDisabled()).toBe(true);
      // Ctrl+Y twice restores both strokes
      await s.page.keyboard.press('Control+y');
      await s.page.keyboard.press('Control+y');
      await idle();
      expect(await texel(20, 20)).toEqual(rgb(6));
      expect(await texel(48, 40)).toEqual(rgb(30));
      expect(await s.page.locator('[data-action="redo"]').isDisabled()).toBe(true);
      // erase: the texel of the body becomes transparent
      await s.page.locator('[data-tool="erase"]').click();
      await cell().click({ position: at(48, 40) });
      const run = await idle();
      expect((await texel(48, 40))[3]).toBe(0);

      // the export IS patched: a fresh CLI process gives the same files from the reference alone,
      // and the diffuse sheet it writes holds the painted and the erased texels
      expect(run.error).toBeNull();
      expect(run.match).toBe(true);
      expect(run.hashes).toEqual(await nodeHashRecipe(run.ref));
      const bundle = resolveRecipe(run.ref).run();
      expect(bundle.hashes).toEqual(run.hashes);
      const sheet = decodePng(bundle.files['walk.png']);
      const px = (x: number, y: number): number[] => [...sheet.rgba.subarray((y * sheet.width + x) * 4, (y * sheet.width + x) * 4 + 4)];
      expect(px(20, 20)).toEqual(rgb(6));
      expect(px(26, 20)).toEqual(rgb(6));
      expect(px(48, 40)[3]).toBe(0);
      const plain = decodePng(tracer.files['walk.png']);
      let differing = 0;
      for (let k = 0; k < sheet.rgba.length; k += 4) if (sheet.rgba[k] !== plain.rgba[k] || sheet.rgba[k + 1] !== plain.rgba[k + 1] || sheet.rgba[k + 2] !== plain.rgba[k + 2] || sheet.rgba[k + 3] !== plain.rgba[k + 3]) differing++;
      expect(differing).toBe(8);
      expect(JSON.parse(Buffer.from(bundle.files['telemetry.json']).toString('utf8')).recipe).toBe(run.ref);

      // save: a PixelPatch file beside the exports, keyed by the geometry it was painted on
      await s.page.locator('[data-action="save-patches"]').click();
      await s.page.waitForSelector('[data-patch-msg].ok[data-kind="saved"]');
      expect(await s.page.locator('[data-patch-msg]').textContent()).toBe('Saved 1 patch to _patches/capsule_man/walk.patches.json. The same patches are in the recipe reference (px), so the exported sheets carry them.');
      const saved = JSON.parse(readFileSync(join(s.sandbox, 'exports', '_patches', 'capsule_man', 'walk.patches.json'), 'utf8')) as PixelPatch[];
      expect(saved.length).toBe(1);
      expect(validate(PixelPatch, saved[0])).toEqual([]);
      expect(saved[0].geometry_hash).toBe(geometry0);
      expect(saved[0].dir).toBe('s');
      expect(saved[0].edits.length).toBe(8);
      expect(saved[0].edits).toContainEqual({ x: 48, y: 40, index: -1 });
      expect(saved[0].edits).toContainEqual({ x: 20, y: 20, index: 6 });
      // what was saved is what the page holds and what the reference says
      expect(await inPage((studio) => studio.forge.patches())).toEqual(saved);
      await shot('forge');
    }, 120000);

    it('a patch whose geometry then changes is reported stale by the renderer and is not drawn', async () => {
      // the Erase tool is in hand from the test before: picking a colour takes the brush
      await s.page.locator('[data-tool="erase"]').click();
      await s.page.locator('[data-swatch="6"]').click();
      expect(await s.page.locator('[data-tool].on').getAttribute('data-tool')).toBe('brush');
      await cell().click({ position: at(20, 20) });
      const painted = await idle();
      expect((await texel(20, 20))[3]).toBe(255);
      // the border texel is refused by the brush itself, with the renderer's rule
      await cell().click({ position: at(0, 30) });
      expect(await s.page.locator('[data-patch-msg]').textContent()).toMatch(/texel 0,30 is on the cell's 1 px border/);
      expect((await idle()).ref).toBe(painted.ref);

      await s.page.locator('[data-param="arm_scale"]').fill('1.2');
      const run = await idle();
      expect(run.error).toBeNull();
      expect(run.ref).toMatch(/^tracer\?arm_scale=1\.2&px=/);
      expect(await inPage((studio) => studio.app.done!.patch_reports.map((r) => [r.status, r.applied]))).toEqual([['stale', 0]]);
      expect(await s.page.locator('[data-patch-msg]').getAttribute('class')).toBe('note bad');
      expect(await s.page.locator('[data-patch-msg]').textContent()).toMatch(/^Sheet: 0 patches drawn \(0 texels\); the export carries them\. Not drawn: s frame 0: stale: painted on geometry/);
      expect(await texel(20, 20)).toEqual([0, 0, 0, 0]);
      expect(await s.page.locator('[data-patch-info]').textContent()).toMatch(/^this cell: 0 strokes, 0 texels patched\. Other patched cells: 1\./);
      // the sheets are those of the unpatched recipe
      const unpatched = await nodeHashRecipe('tracer?arm_scale=1.2');
      for (const name of ['walk.png', 'walk_n.png', 'walk_e.png']) expect(run.hashes[name], name).toBe(unpatched[name]);
    });
  });

  describe('Mocap & Curve Lab', () => {
    const painted = (id: string): Promise<number> =>
      s.page.locator(`[data-canvas="${id}"]`).evaluate((c) => {
        const cv = c as HTMLCanvasElement;
        const d = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
      });
    /** How many pixels of the curve canvas have the colour of the raw (stage 4) line. */
    const rawInk = (): Promise<number> =>
      s.page.locator('[data-canvas="curve"]').evaluate((c) => {
        const cv = c as HTMLCanvasElement;
        const d = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
        let n = 0;
        // #c9966b (201, 150, 107); the key line and handles are #d8b25a, whose green is 28 away
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 120 && Math.abs(d[i] - 201) <= 10 && Math.abs(d[i + 1] - 150) <= 10 && Math.abs(d[i + 2] - 107) <= 10) n++;
        return n;
      });
    const handles = (): Promise<PageKeyHandle[]> => inPage((studio) => studio.curves.handles());
    const ko = async (): Promise<string> => String(await inPage((studio) => studio.app.params.ko));

    beforeEach(async () => {
      await inPage((studio) => studio.open('curves'));
      await s.page.waitForTimeout(60);
    });

    it('tracer: shows the channels, the one curve and the contact bars, and says there is no raw curve because there is no capture', async () => {
      expect(await inPage((studio) => studio.curves.mode)).toBe('dense');
      expect(await s.page.locator('[data-channels] [data-channel]').count()).toBe(11);
      expect(await s.page.locator('[data-raw-note="none"]').textContent()).toBe('no raw curve: this recipe is a synthetic dense walk with no capture behind it (pick mocap_walk for the pipeline)');
      expect(await s.page.locator('[data-raw-note="present"]').count()).toBe(0);
      expect(await rawInk()).toBe(0);
      expect(await s.page.locator('[data-pipeline]').getAttribute('data-mode')).toBe('dense');
      expect(await s.page.locator('[data-pipeline]').textContent()).toMatch(/not solved from a capture/);
      const hs = await handles();
      expect(hs.length).toBe(4);
      expect(hs.every((hd) => !hd.overridden)).toBe(true);
      // both canvases have ink on them
      for (const id of ['curve', 'contacts']) expect(await painted(id), id).toBeGreaterThan(500);
      // 8 keys: 8 handles
      await s.page.locator('[data-param="keys"]').selectOption('8');
      await idle();
      expect((await handles()).length).toBe(8);
    });

    it('tracer: dragging a key handle overrides that pose; the render follows and matches the CLI; removing it restores the tracer', async () => {
      await s.page.locator('[data-channel="knee_r"]').click();
      const before = (await handles())[1];
      const box = (await s.page.locator('[data-canvas="curve"]').boundingBox())!;
      await s.page.mouse.move(box.x + before.x, box.y + before.y);
      await s.page.mouse.down();
      await s.page.mouse.move(box.x + before.x, box.y + before.y + 45, { steps: 6 });
      await s.page.mouse.up();
      const run = await idle();
      expect(run.error).toBeNull();
      const after = (await handles())[1];
      // dragged down: a smaller angle, and only this key of this channel
      expect(after.overridden).toBe(true);
      expect(after.value).toBeLessThan(before.value - 0.05);
      const ov = String(await inPage((studio) => studio.app.params.ov));
      expect(ov).toBe(`knee_r:1:${after.value}`);
      expect(run.ref).toBe(`tracer?ov=${encodeURIComponent(ov)}`);
      expect(await s.page.locator('[data-overrides] [data-override="knee_r:1"]').count()).toBe(1);
      expect(await s.page.locator('[data-channel="knee_r"]').textContent()).toMatch(/1 overridden/);
      expect(run.hashes['walk.png']).not.toBe(tracer.hashes['walk.png']);
      expect(run.match).toBe(true);
      expect(run.hashes).toEqual(await nodeHashRecipe(run.ref));
      await shot('curves');

      // a press beside the handles overrides nothing
      await s.page.mouse.click(box.x + before.x + 60, box.y + 30);
      expect(String(await inPage((studio) => studio.app.params.ov))).toBe(ov);

      await s.page.locator('[data-action="clear-overrides"]').click();
      const back = await idle();
      expect(back.ref).toBe('tracer');
      expect(back.hashes).toEqual(tracer.hashes);
    });

    it('mocap_walk: draws the raw and the filtered curve of mocap-bridge runPipeline, the picked keys and the stage diagnostics', async () => {
      await inPage((studio) => studio.app.setRecipe('mocap_walk'));
      const run = await idle();
      expect(run.error).toBeNull();
      expect(run.ref).toBe('mocap_walk');
      expect(run.match).toBe(true);
      expect(run.hashes).toEqual(runMocapWalk().hashes);
      expect(await inPage((studio) => studio.curves.mode)).toBe('pipeline');

      // the curves the page holds are the pipeline's, as Node computes them: raw is stage 4, filtered is stage 5
      const node = (await nodeKernel({ type: 'job', id: 1, recipe: 'mocap_walk' }, 'planned')).preview.pipeline!;
      const names = Object.keys(node.channels);
      expect(names.length).toBe(15);
      expect(await s.page.locator('[data-channels] [data-channel]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.channel))).toEqual(names);
      const page = await inPage((studio) => {
        const p = studio.app.planned!.preview.pipeline!;
        const channels: Record<string, { raw: number[]; filtered: number[] }> = {};
        for (const name of Object.keys(p.channels)) channels[name] = { raw: Array.from(p.channels[name].raw), filtered: Array.from(p.channels[name].filtered) };
        return { channels, keys: p.keys.map((k) => k.tick), n_ticks: p.n_ticks, tick_ms: p.tick_ms, capture: p.capture, stages: p.stages };
      });
      expect([page.n_ticks, page.tick_ms]).toEqual([120, 5]);
      for (const name of names) {
        expect(page.channels[name].raw, `${name} raw`).toEqual(Array.from(node.channels[name].raw));
        expect(page.channels[name].filtered, `${name} filtered`).toEqual(Array.from(node.channels[name].filtered));
      }
      // the filter changed the curve: raw is another line than filtered
      await s.page.locator('[data-channel="leg_l.y"]').click();
      let moved = 0;
      for (let i = 0; i < 120; i++) if (Math.abs(page.channels['leg_l.y'].raw[i] - page.channels['leg_l.y'].filtered[i]) > 1e-4) moved++;
      expect(moved).toBeGreaterThan(30);
      expect(await s.page.locator('[data-raw-note="present"]').textContent()).toBe('raw: stage 4 (solved and foot-locked, before the cartoon filter)');
      expect(await s.page.locator('[data-raw-note="none"]').count()).toBe(0);
      expect(await s.page.locator('[data-filtered]').getAttribute('data-filtered')).toBe('leg_l.y');
      // both lines are on the canvas
      expect(await rawInk()).toBeGreaterThan(60);
      expect(await painted('curve')).toBeGreaterThan(1500);
      expect(await painted('contacts')).toBeGreaterThan(500);

      // keys: one handle per picked key, on the filtered curve at the key's tick
      const hs = await handles();
      expect(hs.map((hd) => hd.tick)).toEqual([0, 20, 30, 48, 60, 80, 90, 108]);
      expect(hs.map((hd) => hd.tick)).toEqual(node.keys.map((k) => k.tick));
      expect(hs.every((hd) => !hd.overridden)).toBe(true);
      for (const hd of hs) expect(hd.value).toBe(node.channels['leg_l.y'].filtered[hd.tick]);
      expect(await s.page.locator('[data-keys] [data-key]').count()).toBe(8);
      expect(await s.page.locator('[data-keys] [data-key="0"]').textContent()).toMatch(/^key 0tick 0pinned \(strike\)hold /);

      // stage diagnostics and the capture, with what is not built said plainly
      expect(await s.page.locator('[data-pipeline]').getAttribute('data-mode')).toBe('pipeline');
      expect(await s.page.locator('[data-capture]').textContent()).toBe(node.capture);
      expect(node.capture).toMatch(/^synthetic capture: /);
      expect(await s.page.locator('ul[data-stages] li').allTextContents()).toEqual(node.stages);
      expect(node.stages.length).toBe(7);
      expect(await s.page.locator('[data-pipeline]').textContent()).toMatch(/120 dense ticks of 5 ms, looping, mirrored gait; 8 keys.*Webcam capture into this lab is not built/);
      expect(await s.page.locator('[data-panel="pipeline"] > .note').textContent()).toBe('Source: mocap-bridge runPipeline.');
      await shot('curves-mocap');

      // the noisy capture is another raw curve
      await s.page.locator('[data-param="capture"]').selectOption('noisy');
      const noisy = await idle();
      expect(noisy.ref).toBe('mocap_walk?capture=noisy');
      expect(await s.page.locator('[data-capture]').textContent()).toMatch(/seeded tracker noise/);
      const noisyRaw = await inPage((studio) => Array.from(studio.app.planned!.preview.pipeline!.channels['leg_l.y'].raw));
      expect(noisyRaw).not.toEqual(page.channels['leg_l.y'].raw);
      expect(noisy.hashes).toEqual(await nodeHashRecipe('mocap_walk?capture=noisy'));
    }, 120000);

    it('mocap_walk: pin, move and retime a key with the mouse; each edit goes through applyKeyOverrides and the sheet matches the CLI', async () => {
      await inPage((studio) => studio.app.setRecipe('mocap_walk'));
      const base = await idle();
      await s.page.locator('[data-channel="leg_l.y"]').click();
      const box = (await s.page.locator('[data-canvas="curve"]').boundingBox())!;
      const h0 = await handles();
      const pxPerTick = (h0[2].x - h0[1].x) / (h0[2].tick - h0[1].tick);
      const xOf = (tick: number): number => h0[0].x + tick * pxPerTick;
      expect(pxPerTick).toBeGreaterThan(3);

      // double-click the plot at tick 7: a key is pinned there
      await s.page.mouse.dblclick(box.x + xOf(7), box.y + 20);
      const pinned = await idle();
      expect(pinned.error).toBeNull();
      expect(await ko()).toBe('pin:7');
      expect(pinned.ref).toBe('mocap_walk?ko=pin%3A7');
      expect(pinned.match).toBe(true);
      expect(pinned.hashes['mocap_walk.png']).not.toBe(base.hashes['mocap_walk.png']);
      expect(pinned.hashes).toEqual(await nodeHashRecipe(pinned.ref));
      const afterPin = await handles();
      expect(afterPin.map((hd) => hd.tick)).toEqual([0, 7, 26, 40, 60, 67, 86, 100]);
      // the pin at 7 and its mirror at 67 are the override's keys
      expect(afterPin.filter((hd) => hd.overridden).map((hd) => hd.tick)).toContain(7);
      expect(await s.page.locator('[data-overrides] [data-override="pin:7"]').textContent()).toMatch(/^pin a key at tick 7/);
      expect(await s.page.locator('[data-keys] [data-key="1"]').textContent()).toMatch(/^key 1tick 7pinned \(override\)/);
      // a double-click on a tick that already has a key adds nothing
      await s.page.mouse.dblclick(box.x + xOf(7), box.y + 20);
      await s.page.waitForTimeout(120);
      expect(await ko()).toBe('pin:7');

      await s.page.locator('[data-action="clear-overrides"]').click();
      const back = await idle();
      expect(back.ref).toBe('mocap_walk');
      expect(back.hashes).toEqual(base.hashes);

      // drag key 2 sideways from tick 30 to tick 34: a move override
      const h1 = await handles();
      expect(h1[2].tick).toBe(30);
      await s.page.mouse.move(box.x + h1[2].x, box.y + h1[2].y);
      await s.page.mouse.down();
      await s.page.mouse.move(box.x + xOf(34), box.y + h1[2].y + 15, { steps: 6 });
      await s.page.mouse.up();
      const movedRun = await idle();
      expect(movedRun.error).toBeNull();
      expect(await ko()).toBe('move:2:34');
      expect(movedRun.ref).toBe('mocap_walk?ko=move%3A2%3A34');
      expect(movedRun.match).toBe(true);
      expect(movedRun.hashes['mocap_walk.png']).not.toBe(base.hashes['mocap_walk.png']);
      expect(movedRun.hashes).toEqual(await nodeHashRecipe(movedRun.ref));
      const afterMove = await handles();
      expect(afterMove[2].tick).toBe(34);
      expect(afterMove[2].overridden).toBe(true);
      // the walk is a mirrored gait: the key half a cycle later moves with it
      expect(afterMove[6].tick).toBe(94);
      expect(await s.page.locator('[data-keys] [data-key="2"]').textContent()).toMatch(/^key 2tick 34moved/);
      // a handle dropped where it is changes nothing
      await s.page.mouse.move(box.x + afterMove[1].x, box.y + afterMove[1].y);
      await s.page.mouse.down();
      await s.page.mouse.move(box.x + afterMove[1].x, box.y + afterMove[1].y + 30, { steps: 3 });
      await s.page.mouse.up();
      await s.page.waitForTimeout(120);
      expect(await ko()).toBe('move:2:34');

      // retime key 1 with the duration picker: a second override, both applied
      await s.page.locator('select[data-retime="1"]').selectOption('9');
      const retimed = await idle();
      expect(retimed.error).toBeNull();
      expect(await inPage((studio) => studio.curves.keyOverrides())).toEqual([
        { kind: 'move', key: 2, to_tick: 34 },
        { kind: 'retime', key: 1, rel_duration: 9 },
      ]);
      expect(retimed.ref).toBe(`mocap_walk?ko=${encodeURIComponent(await ko())}`);
      expect(await inPage((studio) => studio.app.planned!.preview.rel_durations[1])).toBe(9);
      expect(await s.page.locator('select[data-retime="1"]').inputValue()).toBe('9');
      expect(retimed.hashes).toEqual(await nodeHashRecipe(retimed.ref));
      expect(await s.page.locator('[data-overrides] [data-override]').count()).toBe(2);
      expect(await s.page.locator('[data-overrides-source]').textContent()).toMatch(/^Source: mocap-bridge applyKeyOverrides \(pin, move, retime\)\./);

      // an override the pipeline refuses is shown as refused, with mocap-bridge's reason, and nothing is rendered for it
      await inPage((studio) => studio.curves.setKeyOverrides([{ kind: 'move', key: 99, to_tick: 5 }]));
      const refused = await idle();
      expect(refused.error).toMatch(/override move: there is no key 99 \(the clip has 8\)/);
      expect(refused.hashes).toEqual({});
      expect(await s.page.locator('[data-override-error]').textContent()).toMatch(/^not applied: .*there is no key 99/);
      await s.page.locator('[data-action="clear-overrides"]').click();
      expect((await idle()).hashes).toEqual(base.hashes);
    }, 180000);
  });

  describe('Portrait Forge', () => {
    const portrait = (): Promise<{ camera: string; tracks: number; level: number; finished: number; alpha: number; mp: string; mpDetail: string; mpResults: number }> =>
      inPage((studio) => ({ camera: studio.portrait.cameraState, tracks: studio.portrait.liveTracks(), level: studio.portrait.fade.level, finished: studio.portrait.fade.finished, alpha: studio.portrait.fade.maxAlpha(), mp: studio.mediapipe.state, mpDetail: studio.mediapipe.detail, mpResults: studio.mediapipe.results }));
    const rendered = (source: string, look: string): Promise<unknown> =>
      s.page.waitForFunction(
        ([src, lk]) => {
          const el = document.querySelector('[data-portrait-render]') as HTMLElement | null;
          return el !== null && el.dataset.source === src && el.dataset.look === lk;
        },
        [source, look] as const,
        { timeout: 30000 },
      );
    const info = (): ReturnType<Studio['page']['locator']> => s.page.locator('[data-portrait-render]');

    it('renders the portrait with pixel-renderer renderPortrait: the synthetic face when no capture is in use, a captured face from its landmarks', async () => {
      await inPage((studio) => {
        studio.portrait.setCapturedFace(null);
        studio.open('portrait');
      });
      // opening the workspace renders the synthetic face and says that it is the synthetic one
      await rendered('synthetic', 'portrait_chiaroscuro');
      const synth = portraitOf();
      expect(synth.source).toBe('synthetic');
      expect(await info().getAttribute('data-sha256')).toBe(sha256Hex(synth.rgba));
      expect(await info().textContent()).toBe(
        `portrait_chiaroscuro, 160 x 160, synthetic face (no captured face in use): ${synth.portrait.report.landmarks} landmarks, ${synth.portrait.report.triangles} triangles, ${synth.portrait.report.opaque} opaque texels, face ${Math.round(synth.portrait.report.face_px)} px tall. Palette ${synth.palette.id}.`,
      );
      expect([synth.portrait.report.landmarks, synth.portrait.report.triangles]).toEqual([468, 894]);
      expect(synth.portrait.report.opaque).toBeGreaterThan(8000);
      // the canvas holds those 160 x 160 texels, shown at 2x and never smoothed
      expect(await canvasSha('[data-canvas="portrait"]')).toBe(sha256Hex(synth.rgba));
      expect(await s.page.locator('[data-canvas="portrait"]').evaluate((c) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height, (c as HTMLCanvasElement).style.width, getComputedStyle(c).imageRendering])).toEqual([160, 160, '320px', 'pixelated']);

      // no captured face: the capture render is refused and never replaced by the synthetic face
      expect(await s.page.locator('[data-action="portrait-capture"]').isDisabled()).toBe(true);
      expect(await inPage(async (studio) => (await studio.portrait.renderPortrait('capture')) === null)).toBe(true);
      expect(await s.page.locator('[data-portrait-error]').textContent()).toBe('No captured face: the MediaPipe Worker has not reported a face yet.');
      expect(await inPage((studio) => studio.portrait.lastPortrait!.source)).toBe('synthetic');
      // too few landmarks are not a face
      expect(await inPage((studio) => studio.portrait.setCapturedFace(new Float32Array(30)))).toBe(false);
      expect(await s.page.locator('[data-action="portrait-capture"]').isDisabled()).toBe(true);

      // the other portrait look
      await s.page.locator('[data-control="portrait-look"]').selectOption('carved_woodcut');
      await rendered('synthetic', 'carved_woodcut');
      const wood = portraitOf({ look: 'carved_woodcut' });
      expect(await info().getAttribute('data-sha256')).toBe(sha256Hex(wood.rgba));
      expect(sha256Hex(wood.rgba)).not.toBe(sha256Hex(synth.rgba));
      await s.page.locator('[data-control="portrait-look"]').selectOption('portrait_chiaroscuro');
      await rendered('synthetic', 'portrait_chiaroscuro');

      // a captured face in the tracker's form (fractions of a 4:3 picture, y down), kept as "Capture still" keeps one
      const lm = syntheticFaceLandmarks();
      const points = new Float32Array(lm.length);
      for (let i = 0; i < 468; i++) points.set([(lm[i * 3] * 0.9) / (4 / 3), -lm[i * 3 + 1], -lm[i * 3 + 2] / (4 / 3)], i * 3);
      expect(await inPage((studio, arr) => studio.portrait.setCapturedFace(new Float32Array(arr), 4 / 3), Array.from(points))).toBe(true);
      expect(await s.page.locator('[data-action="portrait-capture"]').isEnabled()).toBe(true);
      await s.page.locator('[data-action="portrait-capture"]').click();
      await rendered('capture', 'portrait_chiaroscuro');
      const cap = portraitOf({ points, aspect: 4 / 3 });
      expect(cap.source).toBe('capture');
      expect(await info().getAttribute('data-sha256')).toBe(sha256Hex(cap.rgba));
      expect(sha256Hex(cap.rgba)).not.toBe(sha256Hex(synth.rgba));
      expect(await info().textContent()).toMatch(/^portrait_chiaroscuro, 160 x 160, from the captured face: 468 landmarks, 894 triangles, \d+ opaque texels/);
      expect(await canvasSha('[data-canvas="portrait"]')).toBe(sha256Hex(cap.rgba));
      expect(await s.page.locator('[data-portrait-error]').textContent()).toBe('');
      await shot('portrait-render');
      // back to the synthetic face on request
      await s.page.locator('[data-action="portrait-synthetic"]').click();
      await rendered('synthetic', 'portrait_chiaroscuro');
      expect(await info().getAttribute('data-sha256')).toBe(sha256Hex(synth.rgba));
      await inPage((studio) => studio.portrait.setCapturedFace(null));
    }, 90000);

    it('starts the fake camera without waiting for MediaPipe, lists devices by name, fades with destination-out, and releases the device', async () => {
      await inPage((studio) => studio.open('portrait'));
      expect((await portrait()).camera).toBe('stopped');
      await s.page.locator('[data-control="fade-ms"]').selectOption('1200');
      await s.page.locator('[data-action="camera-start"]').click();
      await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio.portrait.cameraState === 'live', undefined, { timeout: 20000 });
      const live = await portrait();
      expect(live.tracks).toBe(1);
      expect(await s.page.locator('[data-camera-status]').textContent()).toMatch(/^live: .+ \d+x\d+$/);
      // after permission the list holds real device names, not the placeholder
      const names = await s.page.locator('[data-control="camera"] option').allTextContents();
      expect(names.length).toBeGreaterThanOrEqual(1);
      expect(names.every((n) => n.length > 0 && !/names appear after Start/.test(n))).toBe(true);
      // the picture is really arriving
      await s.page.waitForFunction(() => (document.querySelector('[data-video]') as HTMLVideoElement).videoWidth > 2, undefined, { timeout: 10000 });

      // MediaPipe was started in the background; here it is not vendored and says so, with no landmark
      await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio.mediapipe.state === 'unavailable', undefined, { timeout: 10000 });
      const m = await portrait();
      expect(m.mpDetail).toMatch(/not available in this build: the MediaPipe bundle is not vendored/);
      expect(m.mpResults).toBe(0);
      expect(m.camera).toBe('live');
      expect(await s.page.locator('[data-mediapipe-state="unavailable"]').count()).toBe(1);
      expect(await s.page.locator('[data-mediapipe-refused]').getAttribute('data-mediapipe-refused')).toBe('0');

      // the reveal fade (black cover erased with destination-out) ends at exactly zero alpha
      await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio.portrait.fade.level === 0, undefined, { timeout: 10000 });
      const revealed = await portrait();
      expect(revealed.alpha).toBe(0);
      expect(revealed.finished).toBeGreaterThanOrEqual(1);

      // capture: a still appears, and the white flash is part way gone, then gone
      const before = await info().getAttribute('data-sha256');
      await s.page.locator('[data-action="capture"]').click();
      await s.page.waitForTimeout(300);
      const mid = await portrait();
      expect(mid.level).toBeGreaterThan(0.2);
      expect(mid.level).toBeLessThan(0.95);
      expect(mid.alpha).toBeGreaterThan(40);
      expect(mid.alpha).toBeLessThan(250);
      await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio.portrait.fade.level === 0, undefined, { timeout: 10000 });
      expect((await portrait()).alpha).toBe(0);
      expect((await portrait()).finished).toBe(revealed.finished + 1);
      const still = await s.page.locator('[data-captures] [data-capture]').first().evaluate((c) => {
        const cv = c as HTMLCanvasElement;
        const d = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        return { w: cv.width, h: cv.height, mean: sum / (d.length / 4) };
      });
      expect(still.w).toBeGreaterThan(100);
      expect(still.mean).toBeGreaterThan(20);
      // no landmark worker, so the still kept no face: the portrait is not redrawn and no face is claimed
      expect(await inPage((studio) => studio.portrait.captured)).toBeNull();
      expect(await info().getAttribute('data-source')).toBe('synthetic');
      expect(await info().getAttribute('data-sha256')).toBe(before);
      expect(await s.page.locator('[data-action="portrait-capture"]').isDisabled()).toBe(true);
      await shot('portrait');

      // Stop releases the device; so does leaving the workspace
      await s.page.locator('[data-action="camera-stop"]').click();
      expect((await portrait()).tracks).toBe(0);
      expect(await s.page.locator('[data-camera-status]').textContent()).toBe('camera stopped');
      await s.page.locator('[data-action="camera-start"]').click();
      await s.page.waitForFunction(() => (globalThis as unknown as PageGlobals).cfStudio.portrait.cameraState === 'live', undefined, { timeout: 20000 });
      await inPage((studio) => studio.open('forge'));
      expect((await portrait()).tracks).toBe(0);
      expect((await portrait()).camera).toBe('stopped');
      // capture with no camera is refused, not faked
      await inPage((studio) => studio.open('portrait'));
      const stills = await s.page.locator('[data-captures] [data-capture]').count();
      await s.page.locator('[data-action="capture"]').click();
      expect(await s.page.locator('[data-captures] [data-capture]').count()).toBe(stills);
      expect(await s.page.locator('[data-camera-status]').textContent()).toMatch(/nothing to capture/);
    });
  });

  describe('Review & Godot Export Deck', () => {
    const exportDir = (): string => join(s.sandbox, 'exports', 'capsule_man', 'walk');
    const badges = (): Promise<string[]> => s.page.locator('[data-badges] [data-gate]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.status ?? ''));
    const plateDims = (): Promise<[number, number, string, string]> => s.page.locator('[data-canvas="plate"]').evaluate((c) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height, getComputedStyle(c).imageRendering, (c as HTMLCanvasElement).style.width]);

    beforeEach(async () => {
      await inPage((studio) => studio.open('review'));
      await s.page.locator('[data-control="floor"]').selectOption(FLOOR_TONES[1]);
      await s.page.locator('[data-control="plate-scale"]').selectOption('12');
    });

    it('2-up comparator: the plate is pixel-renderer renderPlate at 12x to 14x, bench against the pinned sheet, with the differing texels counted', async () => {
      await s.page.locator('[data-action="pin"]').click();
      await s.page.waitForFunction(() => (document.querySelector('[data-canvas="plate"]') as HTMLCanvasElement).dataset.diff === '0' && /12x\./.test(document.querySelector('[data-plate-info]')?.textContent ?? ''));
      expect(await s.page.locator('[data-plate-info]').textContent()).toMatch(/^s frame 0, 12x\..*identical$/);
      expect(await s.page.locator('[data-control="plate-scale"] option').allTextContents()).toEqual(['12x', '13x', '14x']);
      // the plate on screen is the renderer's plate of the tracer's s/0 cell against itself, at each allowed scale
      const cell00 = renderSheet(tracerJob).cells[0][0];
      for (const scale of [12, 13, 14]) {
        await s.page.locator('[data-control="plate-scale"]').selectOption(String(scale));
        await s.page.waitForFunction((sc) => new RegExp(`, ${sc}x\\.`).test(document.querySelector('[data-plate-info]')?.textContent ?? ''), scale);
        const native = plate2up(cell00, cell00, tracerJob.palette, { scale, floor: FLOOR_TONES[1] });
        const dims = await plateDims();
        // integer screen pixels per texel, shown 1:1 and never smoothed
        expect([dims[0], dims[1]], `${scale}x`).toEqual([native.w, native.h]);
        expect(dims[0] % scale).toBe(0);
        expect(dims[1] % scale).toBe(0);
        expect(dims[2]).toBe('pixelated');
        expect(dims[3]).toBe(`${dims[0]}px`);
        expect(await canvasSha('[data-canvas="plate"]'), `${scale}x`).toBe(sha256Hex(native.rgba));
      }
      await s.page.locator('[data-control="plate-scale"]').selectOption('12');
      await s.page.waitForFunction(() => /, 12x\./.test(document.querySelector('[data-plate-info]')?.textContent ?? ''));

      // change the bench: A differs from the pinned B
      await inPage((studio) => studio.open('forge'));
      await s.page.locator('[data-param="arm_scale"]').fill('1.3');
      await idle();
      await inPage((studio) => studio.open('review'));
      await s.page.waitForFunction(() => Number((document.querySelector('[data-canvas="plate"]') as HTMLCanvasElement).dataset.diff) > 0);
      const diff = await inPage((studio) => studio.review.lastDiff);
      expect(diff).toBeGreaterThan(20);
      expect(await s.page.locator('[data-plate-info]').textContent()).toContain(`${diff} texels differ`);
      // the count is the number of differing texels of the two cells
      const wide = renderSheet(resolveRecipe('tracer?arm_scale=1.3').plan!().job).cells[0][0];
      let differing = 0;
      for (let k = 0; k < cell00.index.length; k++) if (cell00.index[k] !== wide.index[k]) differing++;
      expect(diff).toBe(differing);
      // the floor tone is the plate's background
      const corner = (): Promise<number[]> => s.page.locator('[data-canvas="plate"]').evaluate((c) => [...(c as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data]);
      expect(await corner()).toEqual([0x33, 0x30, 0x2c, 255]);
      await s.page.locator('[data-control="floor"]').selectOption('535047');
      await s.page.waitForFunction(() => (document.querySelector('[data-canvas="plate"]') as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data[0] === 0x53);
      expect(await corner()).toEqual([0x53, 0x50, 0x47, 255]);
    });

    it('8-direction ring: eight true-pixel players on a compass, stepping through the keys', async () => {
      expect(await s.page.locator('[data-ring] canvas').count()).toBe(8);
      const first = await s.page.locator('[data-canvas="ring-s"]').evaluate((c) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).style.width, getComputedStyle(c).imageRendering]);
      expect(first).toEqual([96, '192px', 'pixelated']);
      // it plays by itself
      const f0 = await s.page.locator('[data-ring]').getAttribute('data-frame');
      await s.page.waitForFunction((f) => (document.querySelector('[data-ring]') as HTMLElement).dataset.frame !== f, f0, { timeout: 5000 });
      // Step pauses and advances by exactly one key, wrapping after the last
      await s.page.locator('[data-action="ring-step"]').click();
      const a = Number(await s.page.locator('[data-ring]').getAttribute('data-frame'));
      await s.page.locator('[data-action="ring-step"]').click();
      expect(Number(await s.page.locator('[data-ring]').getAttribute('data-frame'))).toBe((a + 1) % 4);
      await s.page.waitForTimeout(400);
      expect(Number(await s.page.locator('[data-ring]').getAttribute('data-frame'))).toBe((a + 1) % 4);
      // each direction shows another picture; s sits at the bottom centre
      const sums = await s.page.locator('[data-ring] canvas').evaluateAll((els) => els.map((c) => (c as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 96, 96).data.reduce((t, v, i) => (t + v * ((i % 97) + 1)) % 1000003, 0)));
      expect(new Set(sums).size).toBe(8);
      expect(await s.page.locator('[data-ring] > :nth-child(8) canvas').getAttribute('data-canvas')).toBe('ring-s');
    });

    it('Save ring GIF: the file is pixel-renderer ringGif of the bench sheet, timed by rel_duration / fps, and the browser can play and download it', async () => {
      expect(await s.page.locator('[data-action="ring-gif"]').isEnabled()).toBe(true);
      expect(await s.page.locator('[data-ring-gif]').getAttribute('data-sha256')).toBeNull();
      await s.page.locator('[data-action="ring-gif"]').click();
      await s.page.waitForSelector('[data-ring-gif][data-sha256]', { timeout: 30000 });
      // the same bytes as the native encoder gives under Node for the tracer's sheet
      const native = ringGifOf(renderSheet(tracerJob).cells, tracerJob.palette, ringTiming(tracerJob.fps, tracerJob.rel_durations), { scale: 2, floor: FLOOR_TONES[1], layout: 'ring' });
      expect(Buffer.from(native.bytes.subarray(0, 6)).toString('latin1')).toBe('GIF89a');
      const got = await inPage(async (studio, _arg, tools) => {
        const g = studio.review.lastGif!;
        return { ref: g.ref, sha: await tools.sha(g.bytes), claimed: g.sha256, width: g.width, height: g.height, frames: g.frames, length: g.bytes.length, magic: String.fromCharCode(...g.bytes.subarray(0, 6)) };
      });
      expect(got.magic).toBe('GIF89a');
      expect(got.sha).toBe(sha256Hex(native.bytes));
      expect(got.claimed).toBe(got.sha);
      expect(await s.page.locator('[data-ring-gif]').getAttribute('data-sha256')).toBe(got.sha);
      expect([got.ref, got.width, got.height, got.frames, got.length]).toEqual(['tracer', native.width, native.height, 4, native.bytes.length]);
      // the tracer walks 4 keys in 600 ms: 150 ms a frame, not the 5 ms dense tick
      expect(await s.page.locator('[data-ring-gif]').textContent()).toBe(`GIF file: ${native.width}x${native.height}, 4 frames (15, 15, 15, 15 cs), ${native.bytes.length} bytes, 2x`);
      // the browser decodes it as an image of that size, and offers it as a file
      await s.page.waitForFunction(() => {
        const img = document.querySelector('img[data-ring-gif-img]') as HTMLImageElement | null;
        return img !== null && img.complete && img.naturalWidth > 0;
      });
      expect(await s.page.locator('img[data-ring-gif-img]').evaluate((i) => [(i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).naturalHeight])).toEqual([native.width, native.height]);
      const link = s.page.locator('a[data-ring-gif-link]');
      expect(await link.getAttribute('download')).toBe('capsule_man_walk_ring.gif');
      expect(await link.getAttribute('href')).toMatch(/^blob:/);
      // the link points at the object the image was decoded from
      expect(await link.getAttribute('href')).toBe(await s.page.locator('img[data-ring-gif-img]').getAttribute('src'));
      await shot('review-gif');

      // another sheet on the bench: the GIF on show is withdrawn, not passed off as the new sheet's
      await inPage((studio) => studio.app.setRecipe('tracer_walk8'));
      await idle();
      expect(await inPage((studio) => studio.review.lastGif)).toBeNull();
      expect(await s.page.locator('[data-ring-gif]').textContent()).toBe('GIF file: not made yet for this sheet');
      expect(await s.page.locator('[data-ring-gif]').getAttribute('data-sha256')).toBeNull();
      expect(await s.page.locator('img[data-ring-gif-img]').count()).toBe(0);
      await s.page.locator('[data-action="ring-gif"]').click();
      await s.page.waitForSelector('[data-ring-gif][data-sha256]', { timeout: 30000 });
      const eight = await inPage((studio) => ({ frames: studio.review.lastGif!.frames, sha: studio.review.lastGif!.sha256, ref: studio.review.lastGif!.ref }));
      expect([eight.ref, eight.frames]).toEqual(['tracer_walk8', 8]);
      expect(eight.sha).not.toBe(got.sha);
    }, 90000);

    it('one click exports through the token-guarded endpoint; the files on disk are the CLI bytes', async () => {
      expect(await inPage((studio) => studio.app.api.connected)).toBe(true);
      const posts: { url: string; token: string | undefined; type: string | undefined }[] = [];
      const seen = (r: { method: () => string; url: () => string; headers: () => Record<string, string> }): void => {
        if (r.method() === 'POST') posts.push({ url: r.url(), token: r.headers()['x-sakugra-token'], type: r.headers()['content-type'] });
      };
      s.page.on('request', seen);
      await s.page.locator('[data-action="export"]').click();
      await s.page.waitForSelector('[data-export-msg][data-written]', { timeout: 60000 });
      s.page.off('request', seen);
      expect(posts).toEqual([{ url: `${s.server.url}/api/export`.replace(/([^:])\/\//, '$1/'), token: s.server.token, type: 'application/json' }]);
      expect(await s.page.locator('[data-export-msg]').textContent()).toMatch(/^Wrote 5 files to .*capsule_man\/walk \(tracer\)\. Fresh Node run: 5 files identical\.$/);
      expect(readdirSync(exportDir()).sort()).toEqual(Object.keys(tracer.files).sort());
      for (const name of Object.keys(tracer.files)) expect(Buffer.compare(readFileSync(join(exportDir(), name)), Buffer.from(tracer.files[name])), name).toBe(0);
      // on disk and not gated yet: eight badges, none of them claiming a result
      expect(await s.page.locator('[data-control="export-dir"]').inputValue()).toBe('capsule_man/walk');
      expect(await badges()).toEqual(new Array(8).fill('none'));
      expect(await s.page.locator('[data-gate-info]').textContent()).toMatch(/not gated yet/);
    });

    it('GateReport badges are read from gate_report.json on disk: pass, skip, fail and a broken file', async () => {
      const writeReport = (text: string): void => writeFileSync(join(exportDir(), 'gate_report.json'), text);
      const report = (failing: number | null, skipped: number[]): GateReport => {
        const r: GateReport = {
          schema_version: SCHEMA_VERSION,
          tool: 'sakugra-gate',
          target: 'capsule_man/walk',
          pass: failing === null,
          gates: GATE_NAMES.map((name, i) => ({ id: i + 1, name, status: i + 1 === failing ? ('fail' as const) : skipped.includes(i + 1) ? ('skip' as const) : ('pass' as const), metrics: { n: i }, failures: i + 1 === failing ? ['limb width 7.9 tx is over the limit'] : [] })),
        };
        expect(validate(GateReport, r)).toEqual([]);
        return r;
      };
      const reload = async (): Promise<void> => {
        await s.page.locator('[data-control="export-dir"]').selectOption('capsule_man/walk');
        await s.page.locator('[data-control="export-dir"]').dispatchEvent('change');
      };
      expect(existsSync(join(exportDir(), 'manifest.json'))).toBe(true);
      const refresh = async (): Promise<void> => {
        // the listing is re-read when the workspace is opened
        await inPage((studio) => studio.open('forge'));
        await inPage((studio) => studio.open('review'));
        await reload();
      };

      writeReport(JSON.stringify(report(null, [2])));
      await refresh();
      await s.page.waitForSelector('[data-gate="1"][data-status="pass"]');
      expect(await badges()).toEqual(['pass', 'skip', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
      // a skipped gate is named as skipped, never folded into the passes
      expect(await s.page.locator('[data-gate-info]').textContent()).toMatch(/skipped, not passed: gate 2/);
      expect(await s.page.locator('[data-gate="2"]').textContent()).toBe('2 cross_runtime_sha256: SKIP');

      writeReport(JSON.stringify(report(4, [])));
      await refresh();
      await s.page.waitForSelector('[data-gate="4"][data-status="fail"]');
      expect(await badges()).toEqual(['pass', 'pass', 'pass', 'fail', 'pass', 'pass', 'pass', 'pass']);
      expect(await s.page.locator('[data-badges]').textContent()).toContain('gate 4: limb width 7.9 tx is over the limit');
      expect(await s.page.locator('[data-gate-info]').textContent()).toMatch(/FAILED/);

      writeReport('{"pass":true}');
      await refresh();
      await s.page.waitForFunction(() => /not a valid GateReport/.test(document.querySelector('[data-gate-info]')?.textContent ?? ''));
      // a report that does not validate shows no result at all, even though it says pass
      expect(await badges()).toEqual(new Array(8).fill('none'));
    });

    it.runIf(gateTools)(
      'Run gate runs the real gate on the export and the badges show its report',
      async () => {
        await s.page.locator('[data-action="export"]').click();
        await s.page.waitForFunction(() => /^Wrote 5 files/.test(document.querySelector('[data-export-msg]')?.textContent ?? ''), undefined, { timeout: 60000 });
        expect(existsSync(join(exportDir(), 'gate_report.json'))).toBe(false);
        await s.page.locator('[data-action="gate"]').click();
        await s.page.waitForSelector('[data-gate="8"][data-status="pass"]', { timeout: 150000 });
        // browser leg not asked for: gate 2 reads SKIP, the other seven pass on the real tools
        expect(await badges()).toEqual(['pass', 'skip', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
        const onDisk = JSON.parse(readFileSync(join(exportDir(), 'gate_report.json'), 'utf8')) as GateReport;
        expect(validate(GateReport, onDisk)).toEqual([]);
        expect(onDisk.gates.map((g) => g.status)).toEqual(await badges());
        await shot('review');
      },
      200000,
    );
  });

  it('4-mode shell tabs, Rig sub-tools, Pro Studio pill and loopback-only requests', async () => {
    expect(await s.page.locator('#tabs [role="tab"]').allTextContents()).toEqual(['1 · Live AI & Look-Dev', '2 · Rig, Head & Mocap', '3 · Stage & Cuts', '4 · Web & Export']);
    expect(await s.page.textContent('[data-pro-pill]')).toBe('Pro Studio · Register Key');
    await s.page.click('[data-tab="rig"]');
    for (const sub of ['forge', 'curves', 'portrait']) {
      await s.page.click(`[data-rig-subtool="${sub}"]`);
      expect(await s.page.evaluate(() => document.body.innerText)).not.toMatch(/\bdiffuse\b/i);
    }
    expect(s.blocked).toEqual([]);
    expect(s.requests.length).toBeGreaterThan(3);
    expect(s.pageErrors).toEqual([]);
    expect(s.consoleErrors).toEqual([]);
  });
});
