/**
 * Mode 1 (`1 · Live AI & Look-Dev` + Companion) verification:
 *  - `steerLiveMonitorPrompt`: natural-language live 3D scene steering + Wildcard A/B counter-pitch
 *  - `renderGbufferExplodedPass`: true 3D G-Buffer `Base Tone`, `3D Normals & Shadow`, and `Cloth & Keypose`
 *  - `GpuViewportEngine.shadeGbuffer`: `CartridgeGbuffer` -> Pass-2 shading with `0` AI pixels
 *  - `POST /api/direct` + `director_state` live two-way sync and `Enter`-to-direct E2E
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { GpuViewportEngine, PART_ACCENT, type CartridgeGbuffer } from '@sakugra/pixel-renderer';
import { extractMonitorSceneGbuffer, renderGbufferExplodedPass, renderMonitorFrame } from '../src/monitorScenes.ts';
import { SAKUGRA_TOKEN_HEADER, startStudioServer, type StudioServer } from '../src/server/server.ts';
import { compositeWildcardSplitRgba, resolveWildcardPair, steerLiveMonitorPrompt } from '../src/ui/liveLookDirector.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-live-look-${process.pid}`);
const TOKEN = 'd'.repeat(40);

function makeClothSphereGbuffer(n = 40): CartridgeGbuffer {
  const diffuseRgba = new Uint8Array(n * n * 4);
  const normalRgba = new Uint8Array(n * n * 4);
  const shadowMask = new Uint8Array(n * n).fill(255);
  const partIds = new Int32Array(n * n);
  const r = n * 0.38;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const k = y * n + x, o = k * 4;
      const dx = (x + 0.5 - n / 2) / r, dy = (n / 2 - y - 0.5) / r;
      const d2 = dx * dx + dy * dy;
      if (d2 > 1) continue;
      const dz = Math.sqrt(1 - d2);
      diffuseRgba.set([190, 128, 96, 255], o);
      normalRgba.set([Math.round((dx + 1) * 127.5), Math.round((dy + 1) * 127.5), Math.round((dz + 1) * 127.5), 255], o);
      if (dx > 0.15) shadowMask[k] = 48;
      partIds[k] = dy < -0.2 ? PART_ACCENT : 1;
    }
  }
  return { width: n, height: n, diffuseRgba, normalRgba, shadowMask, partIds };
}

describe('Mode 1 Live AI & Look-Dev pure engine', () => {
  it('steers cartridge, lighting, environment, detail, and Wildcard A/B while preserving active 3D scene unless asked', () => {
    const d1 = steerLiveMonitorPrompt({
      prompt: 'rainy neon noir wet night with dramatic backlight, fine burin detail 80, wildcard',
      currentSceneId: 'f28_portal',
      currentCartridge: 'native',
      currentLightAz: -40,
      currentYawDeg: 0,
      currentContrast: 0,
      currentWarmth: 0,
      currentDetail: 55,
      currentEnvironmentMode: 'dry_rag',
      wildcardCounterPitch: false,
    });
    expect(d1.sceneId).toBe('f28_portal');
    expect(d1.sceneChanged).toBe(false);
    expect(d1.cartridgeId).not.toBe('native');
    expect(d1.environmentMode).toBe('wet_night');
    expect(d1.lightAz).toBe(145);
    expect(d1.detail).toBe(80);
    expect(d1.contrast).toBeGreaterThan(0);
    expect(d1.wildcardEnabled).toBe(true);
    expect(d1.wildcardCartridgeId).not.toBe(d1.cartridgeId);
    expect(d1.recipeCall.tool).toBe('sakugra_direct');

    // Explicit scene keyword switches the animated 3D scene; pure grade nudge keeps the active cartridge
    const d2 = steerLiveMonitorPrompt({
      prompt: 'shinobi katana slash with crimson lantern glow, turn right',
      currentSceneId: 'f28_portal',
      currentCartridge: d1.cartridgeId,
      currentLightAz: -40,
      currentYawDeg: 0,
      currentContrast: 0,
      currentWarmth: 0,
      currentDetail: 55,
      currentEnvironmentMode: 'dry_rag',
      wildcardCounterPitch: false,
    });
    expect(d2.sceneId).toBe('shinobi_katana');
    expect(d2.sceneChanged).toBe(true);
    expect(d2.environmentMode).toBe('raking_torch');
    expect(d2.warmth).toBeGreaterThan(0);
    expect(d2.yawDeg).toBe(45);
  });

  it('renders true 3D G-Buffer passes free of cartridge hatching/dots, and responds live to Key Light', () => {
    const g = makeClothSphereGbuffer(40);
    const base = renderGbufferExplodedPass(g, 'base_tone', -45);
    const baseRelit = renderGbufferExplodedPass(g, 'base_tone', 90);
    // Base Tone is pure albedo over #F7F3EA rag: invariant to Key Light and uniform across the lit sphere interior
    expect(sha256Hex(base)).toBe(sha256Hex(baseRelit));
    expect(Array.from(base.subarray(0, 4))).toEqual([0xf7, 0xf3, 0xea, 255]);
    const center = ((20 * 40 + 20) * 4);
    expect(Array.from(base.subarray(center, center + 4))).toEqual([190, 128, 96, 255]);

    const normLeft = renderGbufferExplodedPass(g, 'normals_shadow', -65);
    const normRight = renderGbufferExplodedPass(g, 'normals_shadow', 65);
    expect(sha256Hex(normLeft)).not.toBe(sha256Hex(normRight));
    expect(sha256Hex(normLeft)).not.toBe(sha256Hex(base));

    const cloth = renderGbufferExplodedPass(g, 'cloth_keypose', -45);
    expect(sha256Hex(cloth)).not.toBe(sha256Hex(normLeft));

    const f28 = extractMonitorSceneGbuffer({ scene: 'f28_portal', cartridge: 'risograph_2ink', frame: 0, lightAz: -40, yawDeg: 0 });
    expect(f28.g.normalRgba).toBeDefined();
    const withGb = renderMonitorFrame({ scene: 'f28_portal', cartridge: 'risograph_2ink', frame: 0, lightAz: -40, yawDeg: 0, includeGbuffer: true });
    expect(withGb.gbuffer?.diffuseRgba.length).toBe(withGb.w * withGb.h * 4);
  });

  it('shades CartridgeGbuffer through GpuViewportEngine.shadeGbuffer and composites Wildcard A/B split', () => {
    const g = makeClothSphereGbuffer(32);
    const eng = new GpuViewportEngine(null);
    const a = eng.shadeGbuffer(g, 'dore_engraving', { computeMode: 'cpu_exact', computeSha256: true });
    const wc = resolveWildcardPair('dramatic temple', 'dore_engraving');
    const b = eng.shadeGbuffer(g, wc.takeBId, { computeMode: 'cpu_exact', computeSha256: true });
    expect(a.stats.ai_generated_pixels).toBe(0);
    expect(a.stats.sha256).toHaveLength(64);
    expect(a.stats.sha256).not.toBe(b.stats.sha256);

    const split = compositeWildcardSplitRgba(new Uint8ClampedArray(a.rgba), new Uint8ClampedArray(b.rgba), 32, 32, 0.5);
    expect(Array.from(split.subarray(0, 4))).toEqual(Array.from(a.rgba.subarray(0, 4)));
    expect(Array.from(split.subarray((32 - 1) * 4, 32 * 4))).toEqual(Array.from(b.rgba.subarray((32 - 1) * 4, 32 * 4)));
    // Vermilion split rule at x = 16
    const midRule = (4 * 32 + 16) * 4;
    expect(Array.from(split.subarray(midRule, midRule + 3))).toEqual([0xd6, 0x36, 0x1f]);
  });
});

describe('POST /api/direct loopback contract', () => {
  let server: StudioServer;

  beforeAll(async () => {
    rmSync(SANDBOX, { recursive: true, force: true });
    mkdirSync(join(SANDBOX, 'app'), { recursive: true });
    process.env.SAKUGRA_CORPUS_DIR = join(SANDBOX, 'corpus');
    server = await startStudioServer({
      port: 0,
      appRoot: join(SANDBOX, 'app'),
      exportRoot: join(SANDBOX, 'exports'),
      vendorRoot: join(SANDBOX, 'no-vendor'),
      token: TOKEN,
      sessionFile: null,
    });
  });

  afterAll(async () => {
    await server?.close();
    rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('requires token, updates directorState + lastLlmStep, and broadcasts director_state', async () => {
    const url = `http://127.0.0.1:${server.port}/api/direct`;
    expect((await fetch(url, { method: 'POST', body: JSON.stringify({ prompt: 'noir rain' }) })).status).toBe(401);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SAKUGRA_TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ prompt: 'copperplate lantern courtyard', detail: 80, environmentMode: 'raking_torch', wildcardCounterPitch: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Any;
    expect(body.ok).toBe(true);
    expect(body.state).toMatchObject({
      detail: 80,
      environmentMode: 'raking_torch',
      wildcardCounterPitch: true,
      userPromptNote: 'copperplate lantern courtyard',
      lastLlmStep: { tool: 'sakugra_direct' },
    });
  });
});

describe.runIf(edgeInstalled())('Mode 1 Live AI & Look-Dev Browser E2E', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({ name: 'mode1-live', viewport: { width: 560, height: 820 } });
    await s.page.goto(`${s.server.url}?desktop=1`, { waitUntil: 'load' });
    await s.page.waitForFunction(
      () => (globalThis as Any).cfStudio?.workspace === 'monitor' && (globalThis as Any).cfStudio?.app?.api?.connected === true,
      undefined,
      { timeout: 60000 },
    );
  });

  afterAll(async () => {
    await s?.close();
  });

  it('keeps >= 70% stage height in Companion, steers live 3D scene on Enter without freezing playback, and syncs director_state', async () => {
    const p = s.page;
    const stage = (await p.locator('.ws-monitor .mon-stage').boundingBox())!;
    expect(stage.height / 820).toBeGreaterThanOrEqual(0.7);

    await p.fill('[data-companion-prompt]', 'B10 risograph crimson lantern glow, fine burin detail 80');
    const directReq = p.waitForRequest((r) => r.url().endsWith('/api/direct') && r.method() === 'POST');
    await p.locator('[data-companion-prompt]').press('Enter');
    await directReq;

    const st = await p.evaluate(() => {
      const g = globalThis as Any;
      return {
        cartridge: g.cfStudio.monitor.cartridge,
        playing: g.cfStudio.monitor.playing,
        mirror: g.cfStudio.monitor.mirror,
        env: g.cfStudio.monitor.environmentMode,
        detail: g.cfStudio.monitor.detail,
        warmth: g.cfStudio.monitor.grade()[1],
      };
    });
    expect(st.cartridge).toBe('risograph_2ink');
    expect(st.mirror).toBeNull();
    expect(st.playing).toBe(true);
    expect(st.env).toBe('raking_torch');
    expect(st.detail).toBe(80);
    expect(st.warmth).toBeGreaterThan(0);
    expect(await p.locator('[data-companion-ai-ticker]').textContent()).toContain('sakugra_direct');

    // Wildcard A/B toggle turns on live split HUD without breaking playback
    await p.click('[data-companion-wildcard-toggle]');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.monitor.wildcardActive)).toBe(true);
    expect(await p.locator('[data-wildcard-hud]').isVisible()).toBe(true);
    await p.click('[data-wildcard-pick-b]');
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.monitor.wildcardActive)).toBe(false);
    expect(await p.evaluate(() => (globalThis as Any).cfStudio.monitor.cartridge)).not.toBe('risograph_2ink');

    // External POST /api/director-state syncs back into Companion & Monitor live over SSE
    const token = await p.evaluate(() => (globalThis as Any).cfStudio.app.api.session.token as string);
    await p.evaluate(
      async ([tok]) => {
        await fetch('/api/director-state', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Sakugra-Token': tok },
          body: JSON.stringify({
            cartridgeId: 'dore_engraving',
            detail: 25,
            detailUpdatedBy: 'llm',
            environmentMode: 'wet_night',
            lastLlmStep: { tool: 'sakugra_direct', summary: 'B06 · wet night engraving', whyWeTrimmedThis: 'kept 1 hero cartridge' },
          }),
        });
      },
      [token] as const,
    );
    await p.waitForFunction(
      () => (globalThis as Any).cfStudio.monitor.cartridge === 'dore_engraving' && (globalThis as Any).cfStudio.monitor.environmentMode === 'wet_night',
      undefined,
      { timeout: 10000 },
    );
    expect(await p.locator('[data-detail-label]').textContent()).toBe('Block-In · 25');
    expect(await p.locator('[data-companion-ai-ticker]').textContent()).toContain('B06 · wet night engraving');

    const text = await p.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/sakugra/i);
    expect(text).not.toMatch(/\bdiffuse\b/i);
    expect(s.pageErrors).toEqual([]);
  });
});
