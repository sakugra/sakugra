/**
 * W5 / Slice H5 gate: the `< 12 KB` progressive WebGL2 `scrollGpu.js` (zero URLs, graceful Canvas2D fallback,
 * retires itself on deterministic readback), the reworked Act IV loupe (no old-sprite `kernelCanvas` blit), the
 * redone A04 / B09 / D19 + new F33 showcase plates, and the MCP App receipt badge at 390px.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePng, sha256Hex } from '@sakugra/contracts';
import { resolveBrowserLaunch } from '@sakugra/contracts/node-host';
import { SITE_ASSET_FILES, SITE_CACHE_VERSION, SITE_FIRST_VIEW_FILES, SITE_GPU_MAX_BYTES } from '../site/buildSite.ts';
import { renderSakugraMcpAppHtml } from '../src/mcpAppHtml.ts';
import { callSakugraPluginTool } from '../src/mcpPluginServer.ts';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const GPU_SRC = readFileSync(join(SITE, 'scrollGpu.js'), 'utf8');

type GpuApi = { active: boolean; reason: string; frames: number; disable: (why?: string) => unknown };

/** Run scrollGpu.js against a minimal fake browser; `gl` is what canvas.getContext('webgl2') returns. */
function runGpu(opts: { webgl2?: boolean; reduced?: boolean; gl?: unknown; site?: Record<string, unknown> }): { api: GpuApi; appended: number } {
  let appended = 0;
  const canvas = { width: 0, height: 0, className: '', setAttribute() {}, addEventListener() {}, remove() {}, getContext: () => opts.gl ?? null };
  const host = { appendChild: () => { appended++; }, getBoundingClientRect: () => ({ width: 720, height: 540 }) };
  const win: Record<string, unknown> = {
    matchMedia: (q: string) => ({ matches: q.includes('reduce') && !!opts.reduced }),
    scrollY: 0, innerHeight: 800, devicePixelRatio: 1,
    __sakugraSite: opts.site,
  };
  const ctx: Record<string, unknown> = {
    window: win,
    document: { getElementById: (id: string) => (id === 'atelier' ? { parentElement: host } : null), createElement: () => canvas, documentElement: { scrollHeight: 4000 } },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    Float32Array,
  };
  if (opts.webgl2 !== false) ctx.WebGL2RenderingContext = function WebGL2RenderingContext() {};
  runInNewContext(GPU_SRC, ctx);
  return { api: win.__sakugraScrollGpu as GpuApi, appended };
}

/** Fake hardware WebGL2: every call succeeds; the renderer string is configurable. */
const fakeGl = (renderer = 'AMD Radeon RX 9070 XT'): unknown =>
  new Proxy({}, { get: (_t, k) => (k === 'getParameter' ? () => renderer : k === 'getExtension' ? (n: string) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 1 } : null) : () => ({})) });

describe('H5.2 scrollGpu.js progressive WebGL2 accelerator', () => {
  it('ships < 12 KB raw, zero dependencies and zero URLs, cache-busted in index.html but outside the first view', () => {
    const bytes = statSync(join(SITE, 'scrollGpu.js')).size;
    expect(bytes).toBeLessThan(12288);
    expect(bytes).toBeLessThan(SITE_GPU_MAX_BYTES);
    expect(GPU_SRC).not.toMatch(/https?:|\/\/[a-z0-9-]+\.[a-z]/i);
    expect(GPU_SRC).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket|importScripts|import)\s*\(|\bimport\s+[\w{*]/);
    expect(GPU_SRC.includes('\r')).toBe(false);
    expect(SITE_ASSET_FILES).toContain('scrollGpu.js');
    expect(SITE_FIRST_VIEW_FILES as readonly string[]).not.toContain('scrollGpu.js');
    const index = readFileSync(join(SITE, 'index.html'), 'utf8');
    expect(index).toContain(`<script src="./scrollGpu.js?v=${SITE_CACHE_VERSION}" defer></script>`);
    expect(index.indexOf('scrollEngine.js')).toBeLessThan(index.indexOf('scrollGpu.js')); // defer order: engine API exists first
    expect(GPU_SRC).toMatch(/n\(l\) = A \+ B \/ l\^2/);
    expect(GPU_SRC).toContain('failIfMajorPerformanceCaveat: true');
  });

  it('no-ops gracefully without WebGL2, under reduced motion, without a hardware context, and on software rasterisers', () => {
    expect(runGpu({ webgl2: false })).toMatchObject({ api: { active: false, reason: 'no-webgl2' }, appended: 0 });
    expect(runGpu({ reduced: true, gl: fakeGl() })).toMatchObject({ api: { active: false, reason: 'reduced-motion' }, appended: 0 });
    expect(runGpu({ gl: null })).toMatchObject({ api: { active: false, reason: 'no-hw-webgl2' }, appended: 0 });
    for (const r of ['Google SwiftShader', 'llvmpipe (LLVM 19.1.0, 256 bits)']) {
      expect(runGpu({ gl: fakeGl(r) })).toMatchObject({ api: { active: false, reason: 'software-renderer' }, appended: 0 });
    }
  });

  it('activates on hardware WebGL2 and retires itself the moment deterministic readback runs', () => {
    const calls: string[] = [];
    const site = { setProgress: (p: number) => calls.push(`p${p}`), setTorch: () => calls.push('t'), getCanvasSha256: () => 'ab'.repeat(32) };
    const { api, appended } = runGpu({ gl: fakeGl(), site });
    expect(api).toMatchObject({ active: true, reason: 'webgl2' });
    expect(appended).toBe(1);
    (site.setProgress as (p: number) => void)(0.7);
    expect(calls).toEqual(['p0.7']);
    expect(api).toMatchObject({ active: false, reason: 'deterministic-readback' });
    expect(site.getCanvasSha256()).toBe('ab'.repeat(32));
  });
});

describe('Act IV loupe rework', () => {
  const engine = readFileSync(join(SITE, 'scrollEngine.js'), 'utf8');
  const body = engine.slice(engine.indexOf('function drawLightTable'), engine.indexOf('function renderMobilePreview'));

  it('never blits the old sprite or draws the G_FULL compass; the loupe magnifies the loaded .plate-art print 2.2x', () => {
    expect(body.length).toBeGreaterThan(500);
    expect(engine).not.toContain('kernelCanvas');
    expect(body).not.toContain('G_FULL');
    expect(body).toContain(".querySelector('.plate-art')");
    expect(body).toMatch(/art\.complete && art\.naturalWidth > 1/);
    expect(body).toMatch(/m = s \* 2\.2/);
    expect(body).toContain('r = compact ? 22 : 30');
    expect(body).toMatch(/const art = beam &&/); // nothing overlays the aperture at rest
    expect(body).toContain('cart.ramp.forEach');
    expect(body).toContain('cart.accent');
  });

  it('carries F33 in the engine registry with the contracts palette', () => {
    expect(engine).toContain("id: 'art_deco_gilded_sunburst', title: 'Art Deco Sunburst & Gilded Brass Relief', code: 'F33'");
    expect(engine).toContain("ramp: ['06060a', '1c1016', '7a2320', 'deb352', 'fff3cf'], accent: 'f0be49'");
  });
});

describe('redone A04 / B09 / D19 + new F33 showcase plates', () => {
  const manifest = JSON.parse(readFileSync(join(SITE, 'assets', 'manifest.json'), 'utf8')) as { showcases: { path: string; width: number; height: number; bytes: number; sha256: string; ai_generated_pixels: number }[] };
  const PLATES = ['a04-vermilion_punk_zine', 'b09-chiaroscuro_statue', 'd19-raw_sakuga_impact', 'f33-art_deco_gilded_sunburst'];

  it.each(PLATES)('%s is a 480x360 manifest-verified plate with real visual entropy', (slug) => {
    const rel = `showcases/${slug}.png`;
    const png = new Uint8Array(readFileSync(join(SITE, 'assets', rel)));
    const rec = manifest.showcases.find((s) => s.path === rel);
    expect(rec).toMatchObject({ width: 480, height: 360, bytes: png.byteLength, sha256: sha256Hex(png), ai_generated_pixels: 0 });
    const { width, height, rgba } = decodePng(png);
    expect([width, height]).toEqual([480, 360]);
    // Style-neutral (palette-quantised plates and a 3-ink D19 are fine): strong contrast, real edge detail,
    // and no flat fill dominating the frame.
    const luma = (i: number): number => 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    const counts = new Map<number, number>();
    let sum = 0, sq = 0, edges = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4, l = luma(i);
        sum += l;
        sq += l * l;
        if (x + 1 < width && Math.abs(luma(i + 4) - l) > 32) edges++;
        const k = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    const n = width * height, mean = sum / n;
    expect(Math.sqrt(sq / n - mean * mean), 'luma contrast').toBeGreaterThan(40);
    expect(edges / n, 'edge density').toBeGreaterThan(0.02);
    expect(counts.size, 'distinct colours').toBeGreaterThanOrEqual(3);
    expect(Math.max(...counts.values()) / n, 'largest flat fill').toBeLessThan(0.7);
  });

  it('F33 module stays <= 77 KB', () => {
    expect(statSync(join(SRC, 'showcases', 'f33_art_deco_gilded_sunburst.ts')).size).toBeLessThanOrEqual(77 * 1024);
  });
});

describe('H5.1 MCP App receipt badge on a 390px phone', () => {
  let browser: Browser | null = null;
  beforeAll(async () => {
    const launch = resolveBrowserLaunch();
    if (launch) browser = await chromium.launch({ ...launch, headless: true, env: { ...process.env, ...(process.platform === 'linux' ? { TMPDIR: '/tmp' } : {}) } });
  });
  afterAll(async () => {
    await browser?.close();
  });

  it('ships the human-readable badge and a collapsible hash inspector', () => {
    const html = renderSakugraMcpAppHtml();
    expect(html).toContain('<details class="hashes" id="rc-hashes"><summary>Hash inspector</summary>');
    expect(html).toContain('Verified SHA-256');
    expect(html).toMatch(/\.receipt \.mono\{[^}]*word-break:break-all/);
  });

  it('a verified receipt with both hash rows open never overflows 390px', async (ctx) => {
    if (!browser) {
      ctx.skip('No local Chromium available');
      return;
    }
    const prev = await callSakugraPluginTool('sakugra_preview_cartridge', { cartridgeId: 'cad_cutaway', subject: 'showcase' });
    const img = (prev.content as { type: string; data?: string }[]).find((b) => b.type === 'image')!.data!;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await page.setContent(renderSakugraMcpAppHtml());
      await page.evaluate(([s, data]) => {
        window.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: s, content: [{ type: 'image', mimeType: 'image/png', data }] } }, '*');
      }, [prev.structured, img] as const);
      await page.waitForFunction(() => /Verified SHA-256/.test(document.getElementById('prov-text')?.textContent ?? ''), undefined, { timeout: 5000 });
      expect(await page.textContent('#prov-text')).toBe('0 AI Pixels · Verified SHA-256');
      await page.evaluate(() => {
        for (const d of document.querySelectorAll('details')) d.open = true;
      });
      expect(await page.locator('#rc-hash-rows .mono').count()).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally {
      await page.close();
    }
  }, 60_000);
});
