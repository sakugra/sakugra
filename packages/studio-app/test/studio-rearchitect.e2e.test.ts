/**
 * Sakugra Atelier re-architecture E2E verification:
 *  1) Zero "Sakugra" across rendered Studio DOM, <title>, MCP App HTML and sakugra.com; zero #FFE845 in index.html.
 *  2) Loopback /icon-256.png, /icon.svg and /manifest.webmanifest HTTP 200 with valid Sakugra Seal assets and 0 non-loopback requests.
 *  3) Scene & AI Monitor Outliner: right-click Duplicate Scene, Rename Scene..., Delete Scene + Ctrl+Z undo, and AI Feed Save as Project Scene.
 *  4) Stage & Cut Director Outliner: click selection inspector, right-click Delete Actor, Delete Prop, Delete Camera Cut + Ctrl+Z undo (schema-valid).
 *  5) Sprite & Pixel Forge Live Sheet right-click Copy/Paste/Clear Cell Patch, and Export Deck right-click Copy Path & Delete Export.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StageSceneDoc, decodePng, validate } from '@sakugra/contracts';
import { buildSakugraSite } from '../site/buildSite.ts';
import { renderSakugraMcpAppHtml } from '../src/mcpAppHtml.ts';
import { edgeInstalled, isLoopbackUrl, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const PKG = fileURLToPath(new URL('..', import.meta.url));

describe.runIf(edgeInstalled())('Sakugra Atelier re-architecture E2E', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({ name: 'rearchitect', viewport: { width: 1440, height: 900 } });
    await s.page.goto(`${s.server.url}?desktop=1&workbench=1`, { waitUntil: 'load' });
    await s.page.waitForFunction(
      () => (globalThis as Any).cfStudio?.workspace === 'monitor' && (globalThis as Any).cfStudio?.app?.api?.connected === true,
      undefined,
      { timeout: 60000 },
    );
  });

  afterAll(async () => {
    await s?.close();
  });

  const pickMenu = async (label: string): Promise<void> => {
    await s.page.locator('[data-context-menu] button', { hasText: label }).first().click();
  };

  it('purges Sakugra and #FFE845 across Studio DOM, <title>, MCP App and sakugra.com', async () => {
    const rawHtml = readFileSync(join(PKG, 'index.html'), 'utf8');
    const builtHtml = readFileSync(join(s.appDir, 'index.html'), 'utf8');
    expect(rawHtml).not.toMatch(/sakugra/i);
    expect(rawHtml).not.toMatch(/ffe845/i);
    expect(builtHtml).not.toMatch(/sakugra/i);
    expect(builtHtml).not.toMatch(/ffe845/i);

    expect(await s.page.title()).toBe('Sakugra Atelier');
    const tabs = await s.page.locator('#tabs [role="tab"]').allTextContents();
    expect(tabs).toEqual(['1 · Live AI & Look-Dev', '2 · Rig, Head & Mocap', '3 · Stage & Cuts', '4 · Web & Export']);
    expect(await s.page.locator('[data-tab="portals"]').count()).toBe(0);
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.portals)).toBeUndefined();

    for (const tab of ['monitor', 'rig', 'stage', 'review']) {
      await s.page.click(`[data-tab="${tab}"]`);
      expect(await s.page.locator('[data-asset-bin]').isVisible(), `asset bin on tab ${tab}`).toBe(true);
    }

    for (const ws of ['monitor', 'forge', 'curves', 'portrait', 'stage', 'review']) {
      await s.page.evaluate((id) => (globalThis as Any).cfStudio.open(id), ws);
      const visibleText = await s.page.evaluate(() => document.body.innerText);
      expect(visibleText, `workspace ${ws}`).not.toMatch(/sakugra/i);
      expect(visibleText, `workspace ${ws} no Pro Key · Free`).not.toContain('Pro Key · Free');
      expect(visibleText, `workspace ${ws} no Diffuse`).not.toMatch(/\bdiffuse\b/i);
    }

    const stageJson = await s.page.evaluate(() => JSON.stringify((globalThis as Any).cfStudio.stage.doc));
    expect(stageJson).not.toContain('hero_vagabond');
    expect(stageJson).not.toContain('196 BPM Breakcore');

    const mcpHtml = renderSakugraMcpAppHtml();
    expect(mcpHtml).not.toMatch(/sakugra/i);
    expect(mcpHtml).not.toMatch(/ffe845/i);

    const siteOut = join(s.sandbox, 'site-check');
    buildSakugraSite({ outDir: siteOut });
    for (const f of ['index.html', 'download.html', 'legal.html', 'styles.css', 'scrollEngine.js']) {
      expect(readFileSync(join(siteOut, f), 'utf8'), f).not.toMatch(/sakugra/i);
    }
  });

  it('serves /icon-256.png, /icon.svg and /manifest.webmanifest over loopback with 0 external requests', async () => {
    const iconLinks = await s.page.locator('link[rel="icon"], link[rel="manifest"]').evaluateAll((els) =>
      els.map((el) => ({ rel: el.getAttribute('rel'), href: el.getAttribute('href'), type: el.getAttribute('type') })),
    );
    expect(iconLinks).toEqual([
      { rel: 'icon', href: '/icon-256.png', type: 'image/png' },
      { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
      { rel: 'manifest', href: '/manifest.webmanifest', type: null },
    ]);

    const base = s.server.url.replace(/\/$/, '');
    const pngRes = await fetch(`${base}/icon-256.png`);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('content-type')).toBe('image/png');
    const png = decodePng(new Uint8Array(await pngRes.arrayBuffer()));
    expect([png.width, png.height]).toEqual([256, 256]);

    const svgRes = await fetch(`${base}/icon.svg`);
    expect(svgRes.status).toBe(200);
    const svgText = await svgRes.text();
    expect(svgText).toContain('viewBox="0 0 512 512"');
    expect(svgText).not.toMatch(/ffe845/i);

    const manRes = await fetch(`${base}/manifest.webmanifest`);
    expect(manRes.status).toBe(200);
    expect(manRes.headers.get('content-type')).toContain('application/manifest+json');
    const manifest = (await manRes.json()) as { name: string; display: string; icons: { src: string }[] };
    expect(manifest).toMatchObject({ name: 'Sakugra Atelier', display: 'standalone' });
    expect(manifest.icons.map((i) => i.src)).toEqual(['/icon-256.png', '/icon-512.png', '/icon.svg']);

    expect(s.blocked).toEqual([]);
    expect(s.requests.every(isLoopbackUrl)).toBe(true);
  });

  it('Scene & AI Monitor Outliner supports right-click Duplicate, Rename, Delete and Ctrl+Z undo + Feed Save', async () => {
    await s.page.evaluate(() => {
      (globalThis as Any).cfStudio.open('monitor');
      (globalThis as Any).cfStudio.monitor.outliner.store.restoreStarterScenes();
      (globalThis as Any).cfStudio.monitor.play(false);
    });
    const sceneIds = (): Promise<string[]> =>
      s.page.locator('[data-project-scenes] [data-scene-id]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.sceneId ?? ''));
    const initial = await sceneIds();
    expect(initial.length).toBe(5);

    // Duplicate Scene via right-click
    await s.page.locator('[data-project-scenes] [data-scene-id]').first().click({ button: 'right' });
    await pickMenu('Duplicate Scene');
    const afterDup = await sceneIds();
    expect(afterDup.length).toBe(6);

    // Rename Scene via right-click inline input
    const targetId = afterDup[1];
    await s.page.locator(`[data-scene-id="${targetId}"]`).click({ button: 'right' });
    await pickMenu('Rename Scene');
    const renameIn = s.page.locator('[data-scene-rename-input]');
    await renameIn.fill('Engraved Sunset Cut');
    await renameIn.press('Enter');
    expect(await s.page.locator(`[data-scene-id="${targetId}"] b`).textContent()).toBe('Engraved Sunset Cut');

    // Delete Scene via right-click + Undo via Ctrl+Z
    await s.page.locator(`[data-scene-id="${targetId}"]`).click({ button: 'right' });
    await pickMenu('Delete Scene');
    expect(await sceneIds()).toHaveLength(5);
    expect(await s.page.locator('[data-studio-toast]').textContent()).toContain('Deleted "Engraved Sunset Cut"');

    await s.page.keyboard.press('Control+z');
    expect(await sceneIds()).toHaveLength(6);
    expect(await s.page.locator(`[data-scene-id="${targetId}"] b`).textContent()).toBe('Engraved Sunset Cut');

    // Right-click AI Live Feed item -> Save as Project Scene
    await s.page.evaluate(() => (globalThis as Any).cfStudio.monitor.log('mcp_render', 'F33 · Art Deco Sunburst Poster', 'monitor'));
    await s.page.locator('[data-monitor-feed] .mon-ev').first().click({ button: 'right' });
    await pickMenu('Save as Project Scene');
    expect(await sceneIds()).toHaveLength(7);
  });

  it('Stage & Cut Director Outliner supports selection inspector, right-click Delete Actor/Prop/Cut, and Ctrl+Z undo', async () => {
    await s.page.evaluate(() => (globalThis as Any).cfStudio.open('stage'));

    // Add an extra actor & prop so we can inspect and delete cleanly while verifying StageSceneDoc stays valid
    await s.page.click('[data-stage-add-actor]');
    await s.page.click('[data-stage-add-prop]');

    const counts = (): Promise<{ actors: number; props: number; cuts: number; valid: string[] }> =>
      s.page.evaluate(() => {
        const doc = (globalThis as Any).cfStudio.stage.doc;
        return { actors: doc.actors.length, props: doc.props.length, cuts: doc.cameraCuts.length, valid: [] as string[] };
      });
    const checkValid = async (): Promise<void> => {
      const doc = await s.page.evaluate(() => (globalThis as Any).cfStudio.stage.doc);
      expect(validate(StageSceneDoc, doc)).toEqual([]);
    };

    const before = await counts();
    expect(before.actors).toBeGreaterThanOrEqual(2);
    expect(before.props).toBeGreaterThanOrEqual(2);
    expect(before.cuts).toBeGreaterThanOrEqual(2);
    await checkValid();

    // Click an Actor card -> Selection Inspector updates and renames it
    const lastActor = s.page.locator('[data-stage-actor]').last();
    await lastActor.click();
    const selName = s.page.locator('[data-stage-selection] [data-stage-name]');
    await selName.fill('Copperplate Ronin');
    await selName.dispatchEvent('change');
    expect(await lastActor.locator('.stg-name').textContent()).toBe('Copperplate Ronin');

    // Right-click Delete Actor
    await lastActor.click({ button: 'right' });
    await pickMenu('Delete Actor');
    expect((await counts()).actors).toBe(before.actors - 1);
    await checkValid();

    // Right-click Delete Prop
    await s.page.locator('[data-stage-prop]').last().click({ button: 'right' });
    await pickMenu('Delete Prop');
    expect((await counts()).props).toBe(before.props - 1);
    await checkValid();

    // Right-click Delete Camera Cut
    await s.page.locator('[data-stage-cut]').last().click({ button: 'right' });
    await pickMenu('Delete Camera Cut');
    expect((await counts()).cuts).toBe(before.cuts - 1);
    await checkValid();

    // Ctrl+Z undoes the cut deletion cleanly
    await s.page.keyboard.press('Control+z');
    expect((await counts()).cuts).toBe(before.cuts);
    await checkValid();
  });

  it('Forge Live Sheet supports Copy/Paste/Clear Cell Patch and Export Deck supports Copy Path & Delete Export', async () => {
    await s.page.evaluate(() => {
      (globalThis as Any).cfStudio.open('forge');
      (globalThis as Any).cfStudio.app.setRecipe('tracer');
    });
    await s.page.waitForFunction(() => Boolean((globalThis as Any).cfStudio.app.done), undefined, { timeout: 60000 });

    // Paint one texel on cell (0, 0) via Brush so there is a patch to copy
    await s.page.click('[data-tool="brush"]');
    const focusCanvas = s.page.locator('[data-canvas="focus-cell"]');
    await focusCanvas.scrollIntoViewIfNeeded();
    await focusCanvas.click({ position: { x: 40, y: 40 } });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio.forge.patches().length === 1, undefined, { timeout: 15000 });

    // Right-click top-left cell of Live Sheet -> Copy Cell Patch, then right-click row 1 cell -> Paste Cell Patch
    const sheet = s.page.locator('[data-canvas="sheet"]');
    await sheet.scrollIntoViewIfNeeded();
    const sb = (await sheet.boundingBox())!;
    await sheet.click({ button: 'right', position: { x: 12, y: 12 } });
    await pickMenu('Copy Cell Patch');
    await sheet.click({ button: 'right', position: { x: 12, y: Math.round(sb.height * (1.5 / 8)) } });
    await pickMenu('Paste Cell Patch');
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio.forge.patches().length === 2, undefined, { timeout: 15000 });

    // Right-click row 1 cell -> Clear Cell Patch
    await sheet.click({ button: 'right', position: { x: 12, y: Math.round(sb.height * (1.5 / 8)) } });
    await pickMenu('Clear Cell Patch');
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio.forge.patches().length === 1, undefined, { timeout: 15000 });

    // Export to disk in Export Deck, then right-click export item -> Copy Path & Delete Export
    await s.page.evaluate(async () => {
      await (globalThis as Any).cfStudio.app.whenIdle();
      (globalThis as Any).cfStudio.open('review');
    });
    await s.page.waitForFunction(() => !(document.querySelector('[data-action="export"]') as HTMLButtonElement | null)?.disabled, undefined, { timeout: 60000 });
    await s.page.click('[data-action="export"]');
    await s.page.waitForSelector('[data-export-item="capsule_man/walk"]', { timeout: 60000 });

    await s.page.locator('[data-export-item="capsule_man/walk"]').click({ button: 'right' });
    await pickMenu('Copy Path');
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.review.copiedPath)).toContain('capsule_man/walk');

    await s.page.locator('[data-export-item="capsule_man/walk"]').click({ button: 'right' });
    await pickMenu('Delete Export');
    await s.page.waitForFunction(() => document.querySelectorAll('[data-export-item]').length === 0, undefined, { timeout: 15000 });
    expect(s.pageErrors).toEqual([]);
  }, 120000);
});
