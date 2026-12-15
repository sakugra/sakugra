/**
 * X-Ray / Exploded Pass in the Studio + MCP:
 *  1) `sakugra_render_xray_showcase`: all 3 formats, the interactive overrides, `renderMp4`, the `mcp_render` mirror.
 *  2) Loopback `api/xray/apply` (SSE broadcast + late-joiner replay) and `api/xray/render`.
 *  3) Chromium: Rig -> Forge -> X-Ray deck, deterministic canvas SHA-256 (= a Node render), overrides, formats,
 *     context menu, live `xray_apply`, 4 top tabs kept, 0 page errors, 0 non-loopback requests, 0 legacy product name.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STYLE_CARTRIDGES, encodePng, sha256Hex } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { MIRRORED_TOOLS, SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool, mcpRenderEventFor } from '../src/mcpPluginServer.ts';
import { startStudioServer, type StudioServer } from '../src/server/server.ts';
import { XRAY_FORMATS, createXrayShowcaseSpec, renderXrayShowcaseFrame, xraySpecFromInput, type XrayShowcaseSpec } from '../src/xrayShowcase/index.ts';
import { XRAY_MCP_TOOLS, pushXraySpecToStudio } from '../src/xrayShowcaseMcp.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-xray-${process.pid}`);
const EXPORTS = join(SANDBOX, 'exports');
const CTX = { exportRoot: EXPORTS, sessionFile: join(SANDBOX, 'no-session.json') };
const HAS_FFMPEG = resolveFfmpegPath() !== null;
const TOOL = 'sakugra_render_xray_showcase';
const SMALL = { width: 480, height: 320, fps: 10, durationSec: 2, pushToStudio: false };

const call = async (args: Record<string, unknown>): Promise<Any> => {
  const r = await callSakugraPluginTool(TOOL, args, CTX);
  return { ...r, s: r.structured as Any, png: r.content.find((c) => c.type === 'image')?.data as string | undefined };
};
/** Node-side SHA-256 of a frame's RGBA at the Studio's interactive preview size. */
const previewSha = (spec: XrayShowcaseSpec, frame: number): string => {
  const size = spec.aspect === '16:9' ? { width: 960, height: 540 } : { width: 432, height: 768 };
  return sha256Hex(renderXrayShowcaseFrame({ ...spec, ...size }, frame).rgba);
};

beforeAll(() => {
  process.env.SAKUGRA_MCP_MIRROR = '0';
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(EXPORTS, { recursive: true });
});
afterAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe('sakugra_render_xray_showcase', () => {
  it('is a native, mirrored sakugra_* tool with the brief inputs and every Style Cartridge', () => {
    const t = SAKUGRA_PLUGIN_TOOLS.find((x) => x.name === TOOL)!;
    expect(t).toBe(XRAY_MCP_TOOLS[0]);
    expect(MIRRORED_TOOLS.has(TOOL)).toBe(true);
    expect(t.description).not.toMatch(/sakugra/i);
    const p = (t.inputSchema as Any).properties;
    expect(Object.keys(p).sort()).toEqual(['aspect', 'cartridgeOverride', 'dirOverride', 'durationSec', 'forceBoxes', 'format', 'fps', 'frameIndex', 'height', 'prompt', 'pushToStudio', 'renderMp4', 'slug', 'stateOverride', 'width'].sort());
    expect(p.format).toMatchObject({ enum: [...XRAY_FORMATS], default: 'sprite_arena_8dir' });
    expect(p.cartridgeOverride.enum).toHaveLength(STYLE_CARTRIDGES.length);
    expect([p.renderMp4.default, p.pushToStudio.default]).toEqual([false, true]);
  });

  for (const format of XRAY_FORMATS) {
    it(`${format}: hero PNG = a deterministic Node frame, with a zero-AI receipt`, async () => {
      const r = await call({ ...SMALL, format });
      expect(r.isError, JSON.stringify(r.s)).toBeFalsy();
      expect(r.s).toMatchObject({ kind: 'xray_showcase', ok: true, format, width: 480, height: 320, frames: 20, heroFrame: 14, ai_generated_pixels: 0, ai_generated_samples: 0, render: null, studio: { ok: false, detail: 'push disabled' } });
      const png = new Uint8Array(Buffer.from(r.png, 'base64'));
      expect(sha256Hex(png)).toBe(r.s.sha256);
      const f = renderXrayShowcaseFrame(xraySpecFromInput({ ...SMALL, format }), 14);
      expect(sha256Hex(encodePng(f.width, f.height, f.rgba))).toBe(r.s.sha256);
      expect(r.s.telemetry).toMatchObject({ format, frame: 14, ai_generated_pixels: 0 });
    }, 120_000);
  }

  it('cartridge / state / direction / box overrides drive the frame; bad overrides are refused', async () => {
    const base = await call({ ...SMALL, frameIndex: 5 });
    const r = await call({ ...SMALL, frameIndex: 5, cartridgeOverride: 'risograph_2ink', stateOverride: 'jump_attack', dirOverride: 1, forceBoxes: true });
    expect(r.isError, JSON.stringify(r.s)).toBeFalsy();
    expect(r.s.sha256).not.toBe(base.s.sha256);
    expect(r.s).toMatchObject({ cartridgeId: 'risograph_2ink', state: 'jump_attack', spec: { cartridgeOverride: 'risograph_2ink', stateOverride: 'jump_attack', dirOverride: 1, forceBoxes: true } });
    expect(r.s.telemetry.detail).toMatchObject({ state: 'jump_attack', dir: 1, dirName: 'SE', boxes: true, badge: 'B10 // RISO-2INK' });
    expect(r.s.telemetry.detail.anchors.CF_Hand_R).toHaveLength(2);
    // the lock holds across the whole clip, in Formats B and C too
    for (const f of [0, 9, 19]) expect(renderXrayShowcaseFrame(xraySpecFromInput({ ...SMALL, stateOverride: 'jump_attack', dirOverride: 1 }), f).telemetry.detail).toMatchObject({ state: 'jump_attack', dir: 1 });
    for (const format of ['web_live_drawn', 'cinema_portal_audio']) expect((await call({ ...SMALL, format, cartridgeOverride: 'dore_engraving' })).s.cartridgeId).toBe('dore_engraving');
    for (const bad of [{ cartridgeOverride: 'nope' }, { stateOverride: 'fly' }, { dirOverride: 8 }, { format: 'gif' }, { frameIndex: -1 }]) {
      const e = await call({ ...SMALL, ...bad });
      expect(e.isError, JSON.stringify(bad)).toBe(true);
    }
  }, 120_000);

  it('the mcp_render live-mirror event carries the hero PNG, cartridge and state', async () => {
    const args = { ...SMALL, stateOverride: 'attack', cartridgeOverride: 'carved_linocut' };
    const r = await callSakugraPluginTool(TOOL, args, CTX);
    const ev = mcpRenderEventFor(TOOL, args, r, new Date('2026-12-06T00:00:00Z'))!;
    expect(ev).toMatchObject({ tool: TOOL, cartridgeId: 'carved_linocut', title: 'X-Ray sprite_arena_8dir · attack', width: 480, height: 320, sha256: (r.structured as Any).sha256, ai_generated_pixels: 0 });
    expect(ev.pngBase64).toBeTruthy();
  }, 120_000);

  it.skipIf(!HAS_FFMPEG)('renderMp4 writes the MP4, 48 kHz WAV, hero + 12x crop, .xray.json and a zero-AI provenance.json', async () => {
    const r = await call({ format: 'web_live_drawn', width: 480, height: 320, fps: 30, durationSec: 1, slug: 'xray-mcp-mini', renderMp4: true, pushToStudio: false });
    expect(r.isError, JSON.stringify(r.s)).toBeFalsy();
    const dir = join(EXPORTS, '_renders', 'xray-mcp-mini');
    for (const f of ['xray-mcp-mini.mp4', 'xray-mcp-mini_48k.wav', 'xray-mcp-mini_hero.png', 'xray-mcp-mini_crop_12x_2up.png', 'xray-mcp-mini.xray.json', 'provenance.json']) expect(existsSync(join(dir, f)), f).toBe(true);
    expect(r.s.render).toMatchObject({ ok: true, frames: 30, heroFrame: 21 });
    expect(r.s.render.sha256.hero).toBe(r.s.sha256);
    expect(sha256Hex(new Uint8Array(readFileSync(join(dir, 'xray-mcp-mini.mp4'))))).toBe(r.s.render.sha256.mp4);
    const prov = JSON.parse(readFileSync(join(dir, 'provenance.json'), 'utf8'));
    expect([prov.ai_generated_pixels, prov.ai_generated_samples, prov.zero_ai_attestation.ai_generated_samples]).toEqual([0, 0, 0]);
  }, 300_000);
});

describe('loopback api/xray routes', () => {
  let server: StudioServer;
  const post = (path: string, body: unknown, token = server.token): Promise<{ status: number; json: Any }> =>
    globalThis.fetch(`${server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sakugra-token': token }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const firstXrayEvent = (): Promise<Any> =>
    new Promise((done, fail) => {
      const req = request(`${server.url}api/events?token=${server.token}`, (res) => {
        let buf = '';
        res.on('data', (c: Buffer) => {
          buf += c.toString('utf8');
          const line = buf.split('\n').find((l) => l.startsWith('data: ') && l.includes('"xray_apply"'));
          if (line) (req.destroy(), done(JSON.parse(line.slice(6))));
        });
      });
      req.on('error', (e) => (e.message.includes('aborted') ? undefined : fail(e)));
      req.setTimeout(10_000, () => (req.destroy(), fail(new Error('no xray_apply event'))));
      req.end();
    });

  beforeAll(async () => {
    mkdirSync(join(SANDBOX, 'app'), { recursive: true });
    writeFileSync(join(SANDBOX, 'app', 'index.html'), '<!doctype html><title>Sakugra Atelier</title>');
    server = await startStudioServer({ port: 0, appRoot: join(SANDBOX, 'app'), exportRoot: join(SANDBOX, 'server-exports'), sessionFile: null });
  });
  afterAll(async () => {
    await server?.close();
  });

  it('api/xray/apply validates, broadcasts and replays the last spec; the MCP push lands there', async () => {
    const spec = createXrayShowcaseSpec('cinema_portal_audio', { slug: 'applied-xray', cartridgeOverride: 'sobel_ascii' });
    expect((await post('api/xray/apply', { spec }, 'x'.repeat(64))).status).toBe(403);
    expect((await post('api/xray/apply', { spec: { ...spec, dirOverride: 12 } })).status).toBe(400);
    expect(await post('api/xray/apply', { spec })).toMatchObject({ status: 200, json: { ok: true, slug: 'applied-xray', format: 'cinema_portal_audio' } });
    expect(await firstXrayEvent()).toEqual({ type: 'xray_apply', spec });
    const pushed = await pushXraySpecToStudio({ ...spec, slug: 'pushed-by-mcp' }, () => ({ url: server.url, token: null }));
    expect(pushed.ok, pushed.detail).toBe(true);
    expect((await firstXrayEvent()).spec.slug).toBe('pushed-by-mcp');
  });

  it.skipIf(!HAS_FFMPEG)('api/xray/render writes _renders/<slug>/ and answers with SHA-256s', async () => {
    const spec = createXrayShowcaseSpec('sprite_arena_8dir', { width: 480, height: 320, fps: 30, durationSec: 0.5, slug: 'route-xray', forceBoxes: true });
    expect((await post('api/xray/render', { spec: { ...spec, slug: '../up' } })).status).toBe(400);
    const r = await post('api/xray/render', { spec });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ ok: true, dir: '_renders/route-xray', frames: 15 });
    expect(sha256Hex(new Uint8Array(readFileSync(join(SANDBOX, 'server-exports', r.json.files.mp4))))).toBe(r.json.sha256.mp4);
  }, 180_000);
});

describe.runIf(edgeInstalled())('Sprites -> X-Ray / Exploded Pass deck E2E', () => {
  let s: Studio;
  const deck = (): Promise<Any> => s.page.evaluate(() => {
    const x = (globalThis as Any).cfStudio.xray;
    return { mode: x.mode, spec: x.spec, frame: x.frame, sha: x.lastSha, t: x.lastTelemetry, error: x.lastError, w: x.el.querySelector('canvas').width, h: x.el.querySelector('canvas').height };
  });
  /** The deck's paused-frame SHA-256 equals the same preview frame rendered in Node. */
  const expectNodeMatch = async (): Promise<Any> => {
    const d = await deck();
    expect(d.error).toBeNull();
    expect(d.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(d.sha).toBe(previewSha(d.spec, d.frame));
    return d;
  };

  beforeAll(async () => {
    s = await openStudio({ name: 'xray', viewport: { width: 1440, height: 900 } });
    await s.page.goto(s.server.url, { waitUntil: 'load' });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio?.app?.api?.connected === true, undefined, { timeout: 60000 });
  }, 180_000);
  afterAll(async () => {
    await s?.close();
  });

  it('keeps the 4 top tabs, opens on the bench and switches to a deterministic X-Ray canvas', async () => {
    expect(await s.page.locator('#tabs [role="tab"]').allTextContents()).toEqual(['1 · Live AI & Look-Dev', '2 · Rig, Head & Mocap', '3 · Stage & Cuts', '4 · Web & Export']);
    await s.page.click('[data-tab="rig"]');
    await s.page.click('[data-rig-subtool="forge"]');
    expect(await s.page.locator('[data-xray-deck]').isHidden()).toBe(true);
    expect(await s.page.locator('.ws-forge > .col:visible').count()).toBe(3);
    await s.page.click('[data-forge-mode="xray"]');
    expect(await s.page.locator('[data-xray-deck]').isVisible()).toBe(true);
    expect(await s.page.locator('.ws-forge > .col:visible').count()).toBe(0);
    await s.page.waitForFunction(() => /^[0-9a-f]{64}$/.test((globalThis as Any).cfStudio.xray.lastSha), undefined, { timeout: 120000 });
    const d = await expectNodeMatch();
    expect([d.mode, d.w, d.h, d.spec.format]).toEqual(['xray', 960, 540, 'sprite_arena_8dir']);
    const colours = await s.page.evaluate(() => {
      const c = document.querySelector('canvas[data-xray-canvas]') as HTMLCanvasElement;
      const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < px.length; i += 4 * 97) seen.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
      return seen.size;
    });
    expect(colours).toBeGreaterThan(16);
    expect(await s.page.locator('[data-xray-receipt]').textContent()).toMatch(/0 AI Pixels.*SHA-256 [0-9a-f]{64}/);
    expect(await s.page.locator('[data-xray-telemetry]').textContent()).toMatch(/hurtbox \[.*CF_Hand_R \[/);
  }, 180_000);

  it('state / direction / cartridge / box overrides, prompt, formats and aspect all re-render deterministically', async () => {
    const shas = new Set<string>([(await deck()).sha]);
    await s.page.click('[data-xray-state="jump_attack"]');
    await s.page.click('[data-xray-dir="1"]');
    await s.page.selectOption('[data-xray-cartridge]', 'risograph_2ink');
    await s.page.check('[data-xray-boxes]');
    let d = await expectNodeMatch();
    shas.add(d.sha);
    expect(d.spec).toMatchObject({ stateOverride: 'jump_attack', dirOverride: 1, cartridgeOverride: 'risograph_2ink', forceBoxes: true });
    expect(d.t.detail).toMatchObject({ state: 'jump_attack', dir: 1, boxes: true });
    expect(d.t.cartridgeId).toBe('risograph_2ink');
    expect(await s.page.locator('[data-xray-telemetry]').textContent()).toMatch(/B10 \/\/ RISO-2INK.*jump_attack.*dir SE.*boxes on/);
    await s.page.fill('[data-xray-prompt]', 'Use Sakugra: x-ray the shinobi jump-attack');
    d = await expectNodeMatch();
    expect(d.spec.prompt).toBe('Use Sakugra: x-ray the shinobi jump-attack');
    shas.add(d.sha);
    // transport: step, play a few frames, pause
    await s.page.click('[data-xray-next]');
    expect((await deck()).frame).toBe(d.frame + 1);
    await s.page.click('[data-xray-play]');
    await s.page.waitForFunction((f) => (globalThis as Any).cfStudio.xray.frame > f + 3, d.frame + 1, { timeout: 30000 });
    await s.page.click('[data-xray-play]');
    shas.add((await expectNodeMatch()).sha);
    for (const format of ['web_live_drawn', 'cinema_portal_audio'] as const) {
      await s.page.click(`[data-xray-format="${format}"]`);
      d = await expectNodeMatch();
      expect([d.spec.format, d.t.format, d.t.cartridgeId]).toEqual([format, format, 'risograph_2ink']);
      expect(await s.page.locator('[data-xray-rig]').getAttribute('class')).toContain('off');
      shas.add(d.sha);
    }
    await s.page.click('[data-xray-aspect="9:16"]');
    d = await expectNodeMatch();
    expect([d.w, d.h, d.spec.width, d.spec.height]).toEqual([432, 768, 720, 1280]);
    shas.add(d.sha);
    expect(shas.size).toBe(7);
    await s.page.click('[data-xray-json]');
    expect(JSON.parse(await s.page.evaluate(() => (globalThis as Any).cfStudio.xray.copiedJson)).spec.format).toBe('cinema_portal_audio');
  }, 300_000);

  it('the focus-cell context menu and a live xray_apply both open the deck; no errors, no egress, no legacy name', async () => {
    await s.page.click('[data-forge-mode="bench"]');
    expect(await s.page.locator('[data-xray-deck]').isHidden()).toBe(true);
    await s.page.locator('canvas[data-canvas="focus-cell"]').click({ button: 'right' });
    await s.page.locator('[data-context-menu] button', { hasText: 'Open in X-Ray / Exploded Pass' }).first().click();
    expect((await deck()).mode).toBe('xray');
    // MCP -> loopback route -> SSE -> deck, even from another tab
    await s.page.click('[data-tab="stage"]');
    const spec = createXrayShowcaseSpec('sprite_arena_8dir', { slug: 'live-xray', stateOverride: 'dodge_roll', dirOverride: 6 });
    expect((await pushXraySpecToStudio(spec, () => ({ url: s.server.url, token: s.server.token }))).ok).toBe(true);
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio.xray.spec.slug === 'live-xray' && ['forge', 'rig'].includes((globalThis as Any).cfStudio.workspace), undefined, { timeout: 30000 });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio.xray.lastTelemetry?.detail?.state === 'dodge_roll', undefined, { timeout: 60000 });
    const d = await expectNodeMatch();
    expect(d.t.detail).toMatchObject({ state: 'dodge_roll', dir: 6 });
    expect(await s.page.evaluate(() => document.body.innerText)).not.toMatch(/sakugra/i);
    expect(s.pageErrors).toEqual([]);
    expect(s.blocked).toEqual([]);
  }, 180_000);
});
