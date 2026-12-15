/**
 * v15 Slice C: Companion boot mode, width-independent calm chrome, Workflow & Stage Rail, Sketch Pad documents and
 * the Grit dial. A tiny fake DOM drives the real classes; one browser pass checks layout at 420 / 560 / 1440 px.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SAKUGRA_WORKFLOW_KINDS, STAGE_GATE_LABELS, WORKFLOW_STAGE_SEQUENCES, createInitialWorkflowState, validateSketchDocument, type SketchDocument } from '@sakugra/contracts';
import { initialUiMode, mountCompanion, type CompanionHost } from '../src/ui/companionChrome.ts';
import { applyGritRgba } from '../src/ui/sceneMonitor.ts';
import { SketchPadOverlay, smoothPoints } from '../src/ui/sketchPadOverlay.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

class FakeEl {
  children: Any[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  listeners: Record<string, ((e: Any) => void)[]> = {};
  className = '';
  value = '';
  title = '';
  hidden = false;
  disabled = false;
  width = 480;
  height = 360;
  offsetWidth = 480;
  offsetHeight = 360;
  offsetLeft = 0;
  offsetTop = 0;
  private text = '';
  classList = {
    add: (c: string) => this.classList.toggle(c, true),
    contains: (c: string) => this.className.split(' ').includes(c),
    toggle: (c: string, on: boolean) => {
      this.className = [...this.className.split(' ').filter((x) => x && x !== c), ...(on ? [c] : [])].join(' ');
    },
  };
  get textContent(): string {
    return this.text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(v: string) {
    this.text = v;
    this.children = [];
  }
  get firstChild(): Any {
    return this.children[0];
  }
  removeChild(c: Any): void {
    this.children.splice(this.children.indexOf(c), 1);
  }
  append(...c: Any[]): void {
    this.children.push(...c);
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  addEventListener(type: string, fn: (e: Any) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  fire(type: string, e: Any = {}): void {
    for (const fn of this.listeners[type] ?? []) fn({ preventDefault() {}, stopPropagation() {}, ...e });
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 480, height: 360 };
  }
  getContext(): null {
    return null;
  }
  find(attr: string, value?: string): FakeEl | undefined {
    if (attr in this.attrs && (value === undefined || this.attrs[attr] === value)) return this;
    for (const c of this.children) {
      const hit = typeof c === 'string' ? undefined : (c as FakeEl).find(attr, value);
      if (hit) return hit;
    }
    return undefined;
  }
}

const posts: { url: string; body: Any }[] = [];
const body = new FakeEl();

beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => new FakeEl(), body, activeElement: null });
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('fetch', (url: string, init: { body: string }) => {
    posts.push({ url, body: JSON.parse(init.body) });
    return Promise.resolve({ ok: true });
  });
});
afterAll(() => vi.unstubAllGlobals());

const makePad = (): { pad: SketchPadOverlay; ink: FakeEl } => {
  const pad = new SketchPadOverlay({ stage: new FakeEl() as Any, target: new FakeEl() as Any, lightAz: () => -40 });
  return { pad, ink: pad.inkCanvas as unknown as FakeEl };
};

const stroke = (ink: FakeEl, from: [number, number], to: [number, number]): void => {
  const ev = ([x, y]: [number, number], timeStamp: number) => ({ pointerId: 1, button: 0, clientX: x, clientY: y, pressure: 0.7, pointerType: 'pen', tiltX: 20, tiltY: -10, timeStamp });
  ink.fire('pointerdown', ev(from, 100));
  const mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  ink.fire('pointermove', { ...ev(to, 116), getCoalescedEvents: () => [ev(mid, 108), ev(to, 116)] });
  ink.fire('pointerup', ev(to, 120));
};

describe('boot mode and calm chrome', () => {
  it('ignores the stored workbench flag; only the URL opens the workbench', () => {
    expect(initialUiMode('', '1')).toBe('companion');
    expect(initialUiMode('?desktop=1', '1')).toBe('companion');
    expect(initialUiMode('?workbench=1', null)).toBe('workbench');
    expect(initialUiMode('?beta=1', null)).toBe('workbench');
  });

  it('hides manual chrome in companion mode at every width', () => {
    const css = readFileSync(new URL('../src/ui/studio.css', import.meta.url), 'utf8');
    // top-level rules start in column 0; anything gated by @media / @container is indented
    const rule = css.split('\n').find((l) => l.startsWith('body[data-ui-mode="companion"] :is(') && l.includes('display: none !important'));
    for (const sel of ['#tabs', '.asset-bin', '.mon-inspector', '.mon-topbar', '.tp-foot']) expect(rule, sel).toContain(sel);
    expect(css).not.toContain('max-width: 900px');
    expect(css).toContain('container-type: inline-size');
    expect(css).not.toMatch(/FFE845/i);
  });
});

describe('SketchPadOverlay', () => {
  it('emits a valid SketchDocument with symmetry, craft assist, guide mode and redline strokes', () => {
    const { pad, ink } = makePad();
    const applied: SketchDocument[] = [];
    pad.onApplySketch = (d) => applied.push(d);
    pad.setOpen(true);
    pad.setMode('redline');
    pad.setSymmetry(true);
    pad.setCraftAssist(85);
    pad.setGuideMode('head_loomis');
    stroke(ink, [48, 36], [240, 180]);
    pad.apply();
    const doc = applied[0];
    expect(validateSketchDocument(doc)).toEqual(doc);
    expect(doc).toMatchObject({ width: 480, height: 360, symmetryX: true, craftAssist: 85, guideMode: 'head_loomis' });
    expect(doc.strokes[0].layer).toBe('redline_fix');
    // coalesced points are kept raw, normalized, with pen tilt and relative time
    expect(doc.strokes[0].points).toHaveLength(3);
    expect(doc.strokes[0].points[2]).toEqual({ x: 0.5, y: 0.5, pressure: 0.7, tiltX: 20, tiltY: -10, tMs: 16 });
    expect(pad.dirty).toBe(false);
  });

  it('eraser removes a stroke, Undo restores it, Clear empties the pad', () => {
    const { pad, ink } = makePad();
    stroke(ink, [48, 36], [96, 72]);
    stroke(ink, [300, 300], [400, 300]);
    pad.setMode('eraser');
    stroke(ink, [48, 36], [48, 36]);
    expect(pad.strokes).toHaveLength(1);
    pad.undo();
    expect(pad.strokes).toHaveLength(2);
    pad.clear();
    expect(pad.document()!.strokes).toHaveLength(0);
  });

  it('smoothing keeps endpoints, flattens jitter, and is a no-op at 0', () => {
    const pts = [0, 0.2, 0, 0.2, 0].map((y, i) => ({ x: i / 4, y, pressure: 0.5, tMs: i }));
    expect(smoothPoints(pts, 0)).toEqual(pts);
    const s = smoothPoints(pts, 100);
    expect([s[0], s[4]]).toEqual([pts[0], pts[4]]);
    expect(Math.abs(s[2].y - s[1].y)).toBeLessThan(0.2);
  });
});

describe('Grit dial', () => {
  it('is identity at 50 and deterministic either side', () => {
    const src = new Uint8ClampedArray([40, 40, 40, 255, 200, 200, 200, 255]);
    expect(applyGritRgba(src, 2, 50)).toEqual(src);
    for (const g of [0, 100]) {
      const out = applyGritRgba(src, 2, g);
      expect(out).not.toEqual(src);
      expect(out).toEqual(applyGritRgba(src, 2, g));
      expect([out[3], out[7]]).toEqual([255, 255]);
    }
  });
});

describe('companion Workflow & Stage Rail', () => {
  const mount = () => {
    const monitor: Any = {
      environmentMode: 'dry_rag',
      activePass: 'cartridge_print',
      detail: 55,
      cartridge: 'native',
      grit: 50,
      lastSha: '',
      lastSteerPrompt: '',
      scene: { label: 'test' },
      wildcardActive: false,
      applied: [] as SketchDocument[],
      setGrit(v: number) {
        this.grit = v;
      },
      setCartridge(id: string) {
        this.cartridge = id;
      },
      setWildcardMode(on: boolean) {
        this.wildcardActive = on;
        this.onWildcardChange(on);
      },
      applySketchDocument(d: SketchDocument) {
        this.applied.push(d);
      },
      play() {},
    };
    const { pad, ink } = makePad();
    const host: CompanionHost = { monitor, sketchPad: pad, token: () => 't', canvasLocked: () => false, onMode: () => {} };
    const companion = mountCompanion(host);
    const el = companion.el as unknown as FakeEl;
    const stages = (): Any[] => el.find('data-stage-list')!.children;
    return { companion, el, monitor, pad, ink, stages };
  };

  it('renders each workflow sequence, then locks and advances to the end', () => {
    const { companion, el, stages } = mount();
    for (const kind of SAKUGRA_WORKFLOW_KINDS) {
      el.find('data-workflow', kind)!.fire('click');
      expect(stages().map((s) => s.attrs['data-stage']), kind).toEqual(WORKFLOW_STAGE_SEQUENCES[kind]);
    }
    el.find('data-workflow', 'motion_reel')!.fire('click');
    posts.length = 0;
    const lock = el.find('data-lock-stage')!;
    lock.fire('click');
    expect(stages()[0].textContent).toBe(`✓ ${STAGE_GATE_LABELS.mood_and_beat}`);
    expect(stages()[1].attrs['data-stage-state']).toBe('active');
    expect(posts.map((p) => p.url)).toEqual(['/api/stage/approve', '/api/director-state']);
    expect(posts[0].body).toMatchObject({ workflow: 'motion_reel', stage: 'mood_and_beat', pick: 'A' });
    // progress survives switching away and back
    el.find('data-workflow', 'sprite_sheet')!.fire('click');
    el.find('data-workflow', 'motion_reel')!.fire('click');
    expect(companion.getWorkflowState().lockedStages).toEqual(['mood_and_beat']);
    for (let i = 0; i < 5; i++) lock.fire('click');
    expect(companion.getWorkflowState().status).toBe('locked');
    expect(lock.disabled).toBe(true);
  });

  it('applies director_state workflowState + grit without posting back', () => {
    const { companion, el, monitor, stages } = mount();
    posts.length = 0;
    companion.applyDirectorState({ workflowState: { ...createInitialWorkflowState('sprite_sheet'), activeStageIndex: 1, lockedStages: ['sketch_and_silhouette'] }, grit: 80 });
    expect(stages()).toHaveLength(3);
    expect(stages()[1].attrs['data-stage-state']).toBe('active');
    expect(monitor.grit).toBe(80);
    expect(el.find('data-grit-label')!.textContent).toBe('80');
    companion.applyDirectorState({ workflowState: { workflow: 'bogus' } });
    expect(companion.getWorkflowState().workflow).toBe('sprite_sheet');
    expect(posts).toEqual([]);
  });

  it('applies sketches both ways and never overwrites unapplied strokes', () => {
    const { companion, monitor, pad, ink } = mount();
    const incoming = { width: 480, height: 360, strokes: [{ id: 'in', layer: 'crease', points: [{ x: 0.1, y: 0.1 }] }] };
    companion.applyDirectorState({ sketchDoc: incoming });
    expect(pad.strokes.map((s) => s.id)).toEqual(['in']);
    posts.length = 0;
    stroke(ink, [48, 36], [96, 72]);
    companion.applyDirectorState({ sketchDoc: { ...incoming, strokes: [] } });
    expect(pad.strokes).toHaveLength(2);
    pad.apply();
    expect(monitor.applied).toHaveLength(2);
    expect(posts[0].url).toBe('/api/sketch');
    expect(posts[0].body.sketchDoc.strokes).toHaveLength(2);
  });
});

describe.runIf(edgeInstalled())('Live Viewer layout and drawing E2E', () => {
  let s: Studio;

  beforeAll(async () => {
    vi.unstubAllGlobals();
    s = await openStudio({ name: 'stages', viewport: { width: 560, height: 820 } });
    await s.page.goto(`${s.server.url}?desktop=1`, { waitUntil: 'load' });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio?.app?.api?.connected === true && (globalThis as Any).cfStudio.monitor.rendered > 0, undefined, { timeout: 60000 });
  });
  afterAll(async () => {
    await s?.close();
  });

  it('keeps the canvas large and the lock button reachable from 420px to 1440px', async () => {
    const p = s.page;
    for (const [width, height] of [[420, 820], [560, 820], [1000, 800], [1440, 900]]) {
      await p.setViewportSize({ width, height });
      for (const sel of ['.mon-inspector', '[data-asset-bin]', '#tabs']) expect(await p.locator(sel).isVisible(), `${sel} @${width}`).toBe(false);
      const stage = (await p.locator('.ws-monitor .mon-stage').boundingBox())!;
      const lock = (await p.locator('[data-lock-stage]').boundingBox())!;
      if (width < 960) expect(stage.height / height, `stage height @${width}`).toBeGreaterThanOrEqual(0.72);
      else expect(stage.width / width, `stage width @${width}`).toBeGreaterThanOrEqual(0.72);
      expect(lock.y + lock.height, `lock button @${width}`).toBeLessThanOrEqual(height);
      expect(await p.locator('[data-companion]').evaluate((el) => el.scrollWidth - el.clientWidth), `no sideways clipping @${width}`).toBeLessThanOrEqual(0);
    }
  });

  it('Draw Over aligns the pad to the canvas, records a mouse stroke and applies it; Grit repaints', async () => {
    const p = s.page;
    await p.setViewportSize({ width: 560, height: 820 });
    await p.click('[data-draw-over]');
    const canvas = (await p.locator('[data-monitor-canvas]').boundingBox())!;
    const ink = (await p.locator('[data-sketch-ink]').boundingBox())!;
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(ink[k] - canvas[k]), k).toBeLessThanOrEqual(1);
    await p.selectOption('[data-sketch-guide]', 'thirds');
    await p.mouse.move(ink.x + 40, ink.y + 40);
    await p.mouse.down();
    await p.mouse.move(ink.x + 120, ink.y + 90, { steps: 8 });
    await p.mouse.up();
    await p.click('[data-sketch-apply]');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.monitor.sketchDoc.strokes.length)).toBe(1);
    const pixels = (): Promise<string> => p.locator('[data-monitor-canvas]').evaluate((c) => (c as HTMLCanvasElement).toDataURL());
    const before = await pixels();
    await p.locator('[data-grit-slider]').evaluate((el) => {
      (el as HTMLInputElement).value = '100';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await pixels()).not.toBe(before);
    expect(s.pageErrors).toEqual([]);
  });
});
