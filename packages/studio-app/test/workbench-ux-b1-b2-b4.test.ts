/**
 * Slice W1-B workbench UX (headless Edge, same harness as studio-rearchitect.e2e):
 *  B1) Asset Bin items: right-click Load into Focus / Reveal / Copy Path / Delete Asset (+ Undo), Delete & Backspace keys.
 *  B2) A Mode 1 cartridge pick rebinds the monitor (also over a mirrored still), keeps the Glass-Box pass peel, and locks the X-Ray deck.
 *  B4) Play over a loaded still keeps that subject on screen with a prompt instead of swapping in the scene kernel's loop.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STYLE_CARTRIDGES, encodePng } from '@sakugra/contracts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const PNG_B64 = Buffer.from(encodePng(4, 4, new Uint8Array(64).fill(200))).toString('base64');

describe.runIf(edgeInstalled())('W1-B workbench UX: Asset Bin delete, cartridge sync, Live Look play', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({ name: 'w1b', viewport: { width: 1440, height: 900 } });
    await s.page.goto(`${s.server.url}?desktop=1&workbench=1`, { waitUntil: 'load' });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio?.workspace === 'monitor', undefined, { timeout: 60000 });
  });

  afterAll(async () => {
    await s?.close();
  });

  const pickMenu = (label: string): Promise<void> => s.page.locator('[data-context-menu] button', { hasText: label }).first().click();
  const binIds = (): Promise<string[]> => s.page.locator('[data-bin-list] [data-bin-item]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.binItem ?? ''));
  const addSprites = (names: string[]): Promise<string[]> =>
    s.page.evaluate(
      ([list, b64]) => (list as string[]).map((name) => (globalThis as Any).cfStudio.bin.register({ name, kind: 'sprite', source: 'drop', format: 'png', pngBase64: b64, sha256: name }).id as string),
      [names, PNG_B64] as const,
    );

  it('B1: right-click Reveal / Copy Path, Delete Asset with Undo, and Delete / Backspace keys advance the selection', async () => {
    const [a, b, c] = await addSprites(['w1b_a.png', 'w1b_b.png', 'w1b_c.png']);
    const before = await binIds();
    expect(before.slice(0, 3)).toEqual([c, b, a]);

    await s.page.locator(`[data-bin-item="${b}"]`).click({ button: 'right' });
    expect(await s.page.locator('[data-context-menu] button').allTextContents()).toEqual(['Load into Focus', 'Reveal / Copy PathPNG', 'Delete AssetDel']);
    await pickMenu('Reveal / Copy Path');
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.bin.copiedPath)).toBe('w1b_b.png');
    expect(await s.page.locator(`[data-bin-item="${b}"]`).getAttribute('class')).toContain('selected');

    await s.page.locator(`[data-bin-item="${b}"]`).click({ button: 'right' });
    await pickMenu('Delete Asset');
    expect(await binIds()).toHaveLength(before.length - 1);
    expect(await s.page.locator('[data-studio-toast]').textContent()).toContain('Deleted "w1b_b.png"');
    // selection moved to the neighbour that took b's slot
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.bin.selected()?.id)).toBe(a);

    await s.page.click('[data-toast-undo]');
    expect((await binIds()).slice(0, 3)).toEqual([c, b, a]);

    await s.page.locator(`[data-bin-item="${c}"]`).focus();
    await s.page.keyboard.press('Delete');
    expect(await binIds()).not.toContain(c);
    expect(await s.page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.binItem)).toBe(b);
    await s.page.keyboard.press('Backspace');
    expect(await binIds()).not.toContain(b);
    expect(await s.page.evaluate((id) => (globalThis as Any).cfStudio.bin.find(id)?.name, a)).toBe('w1b_a.png');

    await s.page.locator(`[data-bin-item="${a}"]`).click({ button: 'right' });
    await pickMenu('Load into Focus');
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio.monitor.state().mirror === 'bin:drop', undefined, { timeout: 15000 });
    expect(s.pageErrors).toEqual([]);
  });

  it('B2: a cartridge pick rebinds the monitor over a mirrored still, keeps the pass peel, and locks the X-Ray deck', async () => {
    await s.page.evaluate(() => (globalThis as Any).cfStudio.open('monitor'));
    const cur = (await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.state().cartridge)) as string;
    const next = STYLE_CARTRIDGES.find((x) => x.id !== cur)!.id;

    await s.page.click('[data-glassbox-pass="base_tone"]');
    await s.page.click(`[data-cartridge="${next}"]`);
    const st = (await s.page.evaluate(() => {
      const g = globalThis as Any;
      return { cart: g.cfStudio.monitor.state().cartridge, mirror: g.cfStudio.monitor.state().mirror, pass: g.cfStudio.monitor.activePass, xray: g.cfStudio.xray.spec.cartridgeOverride };
    })) as Any;
    expect(st).toEqual({ cart: next, mirror: null, pass: 'base_tone', xray: next });
    expect(await s.page.getAttribute('[data-glassbox-pass="base_tone"]', 'aria-pressed')).toBe('true');
    expect(await s.page.getAttribute(`[data-cartridge="${next}"]`, 'class')).toContain('on');

    // same chip again over a mirrored still: it rebinds instead of doing nothing
    const [id] = await addSprites(['w1b_still.png']);
    await s.page.locator(`[data-bin-item="${id}"]`).click();
    await s.page.waitForFunction(() => (document.querySelector('[data-monitor-canvas]') as HTMLElement).dataset.sha256 === 'w1b_still.png', undefined, { timeout: 15000 });
    await s.page.click(`[data-cartridge="${next}"]`);
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.state().mirror)).toBeNull();

    await s.page.click('[data-cartridge="native"]');
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.xray.spec.cartridgeOverride)).toBeUndefined();
    await s.page.click('[data-glassbox-pass="cartridge_print"]');
  });

  it('B4: Play over a loaded still keeps that subject with a load prompt; Play over a scene still plays it', async () => {
    await s.page.evaluate(() => (globalThis as Any).cfStudio.open('monitor'));
    const [id] = await addSprites(['w1b_subject.png']);
    await s.page.locator(`[data-bin-item="${id}"]`).click();
    // the bin asset's sha256 field is its name here; the canvas carries it once the PNG is decoded and painted
    await s.page.waitForFunction(() => (document.querySelector('[data-monitor-canvas]') as HTMLElement).dataset.sha256 === 'w1b_subject.png', undefined, { timeout: 15000 });
    const sha = 'w1b_subject.png';

    await s.page.click('[data-monitor-play]');
    const st = (await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.state())) as Any;
    expect([st.mirror, st.playing]).toEqual(['bin:drop', false]);
    expect(await s.page.getAttribute('[data-monitor-canvas]', 'data-sha256')).toBe(sha);
    expect(await s.page.locator('[data-studio-toast]').textContent()).toContain('"w1b_subject.png" is a still frame');

    // picking a Project Scene returns the kernel; Play then plays that scene
    await s.page.locator('[data-project-scenes] [data-scene-id]').first().click();
    await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.play(false));
    await s.page.click('[data-monitor-play]');
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.state().playing)).toBe(true);
    await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.play(false));
    expect(s.pageErrors).toEqual([]);
  });

  it('B2b: clicking a Cast preset in Forge switches the live bench recipe and updates Focus Cell & Live Sheet', async () => {
    await s.page.evaluate(() => (globalThis as Any).cfStudio.open('forge'));
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio?.app?.stage === 'done', undefined, { timeout: 30000 });
    const tracerRef = await s.page.evaluate(() => (globalThis as Any).cfStudio.app.ref as string);
    expect(tracerRef.startsWith('tracer')).toBe(true);

    await s.page.locator('[data-preset="hero_child"]').click();
    await s.page.waitForFunction(
      () => {
        const st = (globalThis as Any).cfStudio?.app;
        return st?.recipeId === 'cast' && st?.params?.character === 'hero_child' && !st.busy && st?.stage === 'done';
      },
      undefined,
      { timeout: 30000 },
    );
    const childSnap = await s.page.evaluate(() => {
      const st = (globalThis as Any).cfStudio.app;
      const focusCv = document.querySelector('[data-canvas="focus-cell"]') as HTMLCanvasElement | null;
      return { ref: st.ref, cell: st.planned?.cell, focusHasBytes: Boolean(st.cell(st.focus.row, st.focus.col)?.length), focusWidth: focusCv?.width ?? 0 };
    });
    expect(childSnap.ref).toContain('character=hero_child');
    expect(childSnap.cell).toEqual([64, 64]);
    expect(childSnap.focusHasBytes).toBe(true);
    expect(childSnap.focusWidth).toBeGreaterThan(0);

    // Clicking capsule_man restores the default tracer bench cleanly
    await s.page.locator('[data-preset="capsule_man"]').click();
    await s.page.waitForFunction(
      () => {
        const st = (globalThis as Any).cfStudio?.app;
        return st?.recipeId === 'tracer' && !st.busy && st?.stage === 'done';
      },
      undefined,
      { timeout: 30000 },
    );
    expect(s.pageErrors).toEqual([]);
  });
});
