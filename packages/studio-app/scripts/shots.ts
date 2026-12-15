/**
 * Developer tool: screenshot every workspace of the studio in the installed Edge.
 *
 *   node packages/studio-app/scripts/shots.ts [name...]
 *
 * Writes PNG files into packages/studio-app/out/shots/ (git-ignored). The page is served by
 * the real studio server on an OS-picked loopback port; nothing leaves the machine.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStudio } from '../test/helpers/studioBrowser.ts';

const OUT = join(fileURLToPath(new URL('..', import.meta.url)), 'out', 'shots');
mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
const s = await openStudio({ name: 'shots' });
try {
  const { page } = s;
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(`HTTP ${r.status()} ${r.url()}`);
  });
  await page.goto(s.server.url, { waitUntil: 'load' });
  await page.waitForFunction(() => (globalThis as unknown as { cfStudio?: { app?: { jobsDone: number } } }).cfStudio?.app?.jobsDone === 1, undefined, { timeout: 60000 });
  const shot = async (name: string): Promise<void> => {
    if (only.length && !only.includes(name)) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    console.log(`wrote ${join(OUT, `${name}.png`)}`);
  };
  const open = (id: string): Promise<void> => page.evaluate((w) => (globalThis as unknown as { cfStudio: { open: (id: string) => void } }).cfStudio.open(w), id);

  // Rig & Cast Forge: a slider moved, a texel inspected, a brush stroke painted
  await page.locator('[data-param="arm_scale"]').fill('1.2');
  await page.evaluate(() => (globalThis as unknown as { cfStudio: { app: { whenIdle: () => Promise<void> } } }).cfStudio.app.whenIdle());
  const cell = page.locator('[data-canvas="focus-cell"]');
  await cell.click({ position: { x: 48 * 6 + 3, y: 40 * 6 + 3 } });
  await page.locator('[data-swatch="6"]').click();
  const box = (await cell.boundingBox())!;
  await page.mouse.move(box.x + 20 * 6, box.y + 20 * 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 30 * 6, box.y + 24 * 6, { steps: 6 });
  await page.mouse.up();
  console.log('viewport', JSON.stringify(await page.evaluate(() => { const v = (globalThis as unknown as { cfStudio: { viewport?: { state: () => unknown; coverage: () => number } } }).cfStudio.viewport; return v ? { ...(v.state() as object), coverage: v.coverage() } : null; })));
  await shot('forge');

  // Mocap & Curve Lab: one key dragged
  await open('curves');
  await page.waitForTimeout(200);
  const handle = await page.evaluate(() => (globalThis as unknown as { cfStudio: { curves: { handles: () => { x: number; y: number }[] } } }).cfStudio.curves.handles()[1]);
  const curve = (await page.locator('[data-canvas="curve"]').boundingBox())!;
  await page.mouse.move(curve.x + handle.x, curve.y + handle.y);
  await page.mouse.down();
  await page.mouse.move(curve.x + handle.x, curve.y + handle.y - 60, { steps: 5 });
  await page.mouse.up();
  await page.evaluate(() => (globalThis as unknown as { cfStudio: { app: { whenIdle: () => Promise<void> } } }).cfStudio.app.whenIdle());
  await shot('curves');

  // Portrait Forge: fake camera, one capture
  await open('portrait');
  await page.locator('[data-action="camera-start"]').click();
  await page.waitForFunction(() => (globalThis as unknown as { cfStudio: { portrait: { cameraState: string } } }).cfStudio.portrait.cameraState === 'live', undefined, { timeout: 20000 });
  await page.waitForTimeout(900);
  await page.locator('[data-action="capture"]').click();
  await page.waitForTimeout(900);
  await shot('portrait');

  // Review & Godot Export Deck: export, gate without the browser leg
  await open('review');
  await page.locator('[data-action="export"]').click();
  await page.waitForSelector('[data-export-msg][data-written]', { timeout: 60000 });
  await page.locator('[data-action="gate"]').click();
  await page.waitForSelector('[data-gate="1"]:not([data-status="none"])', { timeout: 120000 }).catch(() => console.log('gate badges did not appear'));
  await shot('review');
  if (s.pageErrors.length) console.log('page errors:', s.pageErrors);
  if (s.consoleErrors.length) console.log('console errors:', s.consoleErrors);
  if (s.blocked.length) console.log('blocked requests:', s.blocked);
} finally {
  await s.close();
}
