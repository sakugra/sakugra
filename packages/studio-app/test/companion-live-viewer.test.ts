/**
 * Compact Second-Screen Companion Live Viewer: 560x820 desktop window, default `body[data-ui-mode="companion"]`,
 * 5-stop Detail slider -> monitor grade + `/api/director-state`, 4-Stage Exploded Pass scrub, tuned LLM prompt,
 * and the 'Advanced Workbench (Beta)' toggle (any Mode 2-4 `cfStudio.open(id)` switches to the Workbench).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESKTOP_WINDOW_SIZE, planWindow } from '../src/desktop/desktopApp.ts';
import { detailStopLabel, initialUiMode, opensWorkbench, tickerLine, tunedLlmPrompt } from '../src/ui/companionChrome.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe('Companion Live Viewer: pure helpers', () => {
  const linux = (url: string, windowSize?: string) =>
    planWindow(url, { configDir: '/cfg', platform: 'linux', env: { PATH: '/usr/bin' }, exists: (p) => p === '/usr/bin/chromium', windowSize }).args;

  it('desktop window opens as a 560x820 companion; ?beta=1 / ?workbench=1 and DesktopOptions.windowSize override it', () => {
    expect(DESKTOP_WINDOW_SIZE).toBe('560,820');
    expect(linux('http://127.0.0.1:1/?desktop=1')).toContain('--window-size=560,820');
    expect(linux('http://127.0.0.1:1/?desktop=1&beta=1')).toContain('--window-size=1440,900');
    expect(linux('http://127.0.0.1:1/?workbench=1')).toContain('--window-size=1440,900');
    expect(linux('http://127.0.0.1:1/?desktop=1', '800,600')).toContain('--window-size=800,600');
  });

  it('defaults to companion unless ?beta=1 or ?workbench=1 is explicitly in the URL', () => {
    expect(initialUiMode('?desktop=1', null)).toBe('companion');
    expect(initialUiMode('?desktop=1', '0')).toBe('companion');
    expect(initialUiMode('?desktop=1&beta=1', null)).toBe('workbench');
    expect(initialUiMode('?workbench=1', null)).toBe('workbench');
    expect(initialUiMode('', '1')).toBe('companion');
    for (const id of ['rig', 'forge', 'curves', 'portrait', 'stage', 'cuts', 'review', 'export', 'web']) expect(opensWorkbench(id), id).toBe(true);
    for (const id of ['monitor', 'lookdev', 'portals', 'nope']) expect(opensWorkbench(id), id).toBe(false);
  });

  it('Detail labels, tuned prompt and ticker line', () => {
    expect(detailStopLabel(55)).toBe('Balanced · 55');
    expect(detailStopLabel(80)).toBe('Fine Burin · 80 · 2x Ink');
    expect(detailStopLabel(0)).toBe('Gesture · 0');
    const p = tunedLlmPrompt({ cartridgeId: 'native', detail: 80, activePass: 'base_tone', note: 'lantern glow' });
    expect(p).toContain('Fine Burin · 80 · 2x Ink. Fine Burin: dense engraved hatching');
    expect(p).toContain('1 · Base Tone');
    expect(p).toContain('User note: lantern glow');
    expect(p).toContain('>= 22% negative space');
    expect(p).not.toMatch(/sakugra|diffuse/i);
    expect(tickerLine({ tool: 'sakugra_render', cartridgeId: 'F03', label: 'Cartridge Print', whyWeTrimmedThis: 'dropped 2nd accent' })).toBe(
      'sakugra_render · F03 · Cartridge Print · Trimmed: dropped 2nd accent',
    );
  });
});

describe.runIf(edgeInstalled())('Companion Live Viewer E2E (560x820)', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({ name: 'companion', viewport: { width: 560, height: 820 } });
    await s.page.goto(`${s.server.url}?desktop=1`, { waitUntil: 'load' });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio?.workspace === 'monitor' && (globalThis as Any).cfStudio?.app?.api?.connected === true, undefined, {
      timeout: 60000,
    });
  });

  afterAll(async () => {
    await s?.close();
  });

  it('launches calm: companion mode, tabs / bin / inspector hidden but mounted, canvas >= 70% of the window', async () => {
    const p = s.page;
    expect(await p.evaluate(() => document.body.dataset.uiMode)).toBe('companion');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.getUiMode())).toBe('companion');
    for (const sel of ['#tabs', '[data-asset-bin]', '.mon-inspector']) {
      expect(await p.locator(sel).count(), sel).toBe(1);
      expect(await p.locator(sel).isVisible(), sel).toBe(false);
    }
    expect(await p.locator('[data-workspace]').count()).toBeGreaterThanOrEqual(4);
    for (const sel of ['.brand-seal', '[data-blender-pill]', '[data-ai-link]', '[data-lock-canvas]', '[data-beta-workbench-toggle]', '[data-companion-ai-ticker]', '[data-detail-slider]', '[data-companion-pass-scrub]', '[data-companion-export-proof]', '[data-companion-prompt]']) {
      expect(await p.locator(sel).isVisible(), sel).toBe(true);
    }
    expect(await p.locator('[data-beta-workbench-toggle]').textContent()).toBe('Advanced Workbench (Beta)');
    expect(await p.locator('[data-beta-tag]').isVisible()).toBe(false);
    const stage = (await p.locator('.ws-monitor .mon-stage').boundingBox())!;
    expect(stage.height / 820).toBeGreaterThanOrEqual(0.7);
    const text = await p.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/sakugra/i);
    expect(text).not.toMatch(/\bdiffuse\b/i);
  });

  it('Detail slider grades the monitor, labels the stop and POSTs director state with the session token', async () => {
    const p = s.page;
    expect(await p.locator('[data-detail-label]').textContent()).toBe('Balanced · 55');
    await p.fill('[data-companion-prompt]', 'lantern glow on the hero');
    const req = p.waitForRequest((r) => r.url().endsWith('/api/director-state') && r.method() === 'POST');
    await p.locator('[data-detail-slider]').evaluate((el) => {
      const i = el as HTMLInputElement;
      i.value = '80';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const r = await req;
    expect(await p.locator('[data-detail-label]').textContent()).toBe('Fine Burin · 80 · 2x Ink');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.monitor.detail)).toBe(80);
    const token = await p.evaluate(() => (globalThis as Any).cfStudio.app.api.session.token as string);
    expect(r.headers()['x-sakugra-token']).toBe(token);
    expect(r.postDataJSON()).toMatchObject({ detail: 80, detailUpdatedBy: 'user', activePass: 'cartridge_print', canvasLocked: false, userPromptNote: 'lantern glow on the hero' });
    expect(typeof r.postDataJSON().cartridgeId).toBe('string');
  });

  it('pass scrub peels the Glass-Box passes; Copy Tuned LLM Prompt carries cartridge, Detail directive and note', async () => {
    const p = s.page;
    await p.locator('[data-companion-pass-scrub]').evaluate((el) => {
      (el as HTMLInputElement).value = '1';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.monitor.activePass)).toBe('base_tone');
    expect(await p.locator('[data-companion-pass-label]').textContent()).toBe('1 · Base Tone');
    await p.click('[data-companion-copy-prompt]');
    const copied = await p.evaluate(() => (globalThis as Any).cfStudio.monitor.copied as string);
    expect(copied).toContain('Detail: Fine Burin · 80 · 2x Ink. Fine Burin:');
    expect(copied).toContain('1 · Base Tone');
    expect(copied).toContain('User note: lantern glow on the hero');
    expect(copied).toContain('Active cartridge:');
  });

  it('live ticker shows tool, cartridge, trim rationale and the 0 AI pixels SHA badge', async () => {
    await s.page.evaluate(() =>
      (globalThis as Any).cfStudio.companion.ticker({ type: 'mcp_render', tool: 'sakugra_render_plate', cartridgeId: 'F03', whyWeTrimmedThis: 'dropped the 2nd accent', sha256: 'abcdef0123456789', ai_generated_pixels: 0 }),
    );
    expect(await s.page.locator('[data-companion-ai-ticker]').textContent()).toContain('sakugra_render_plate · F03 · Trimmed: dropped the 2nd accent');
    expect(await s.page.locator('[data-companion-ai-badge]').textContent()).toBe('0 AI Pixels · SHA-256 abcdef012345…');
  });

  it('Beta toggle and cfStudio.open(Mode 2-4) switch to the Workbench and back cleanly', async () => {
    const p = s.page;
    const mode = (): Promise<string> => p.evaluate(() => (globalThis as Any).cfStudio.getUiMode());
    await p.click('[data-beta-workbench-toggle]');
    expect(await mode()).toBe('workbench');
    expect(await p.locator('#tabs').isVisible()).toBe(true);
    expect(await p.locator('[data-asset-bin]').isVisible()).toBe(true);
    expect(await p.locator('[data-beta-tag]').isVisible()).toBe(true);
    expect(await p.locator('[data-beta-workbench-toggle]').textContent()).toBe('Companion View');
    expect(await p.evaluate(() => localStorage.getItem('sakugra.betaWorkbench'))).toBe('1');

    await p.click('[data-beta-workbench-toggle]');
    expect(await mode()).toBe('companion');
    expect(await p.locator('#tabs').isVisible()).toBe(false);
    expect(await p.evaluate(() => localStorage.getItem('sakugra.betaWorkbench'))).toBe('0');

    await p.evaluate(() => (globalThis as Any).cfStudio.open('stage'));
    expect(await mode()).toBe('workbench');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.workspace)).toBe('stage');
    await p.evaluate(() => (globalThis as Any).cfStudio.setUiMode('companion'));
    expect(await mode()).toBe('companion');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.workspace)).toBe('monitor');
    await p.evaluate(() => (globalThis as Any).cfStudio.open('lookdev'));
    expect(await mode()).toBe('companion');
  });
});
