/**
 * SAKUGRA Human Atelier (`/atelier`), end to end: `handleAtelierRoute` on an ephemeral 127.0.0.1
 * server, driven in real local Chromium at a 390x844 phone viewport with every non-loopback
 * request aborted and recorded. Covers all four tabs, receipts checked again in Node, and the
 * token / same-origin / Host guards (raw sockets plus a real cross-origin page).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STYLE_CARTRIDGES, decodePng, encodePng, sha256Hex, verifyProvenanceReceipt, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import { hasLocalBrowser, isolatedToolEnv, resolveBrowserLaunch, resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { REPO_ROOT } from '../src/server/proc.ts';
import { handleAtelierRoute } from '../src/atelier/index.ts';
import { raw } from './helpers/raw.ts';

interface PngResult {
  png_base64: string;
  sha256: string;
  receipt: SakugraProvenanceReceipt;
  verified: boolean;
  cartridge?: string;
  telemetry?: Record<string, number | string | boolean | null>;
}
type Results = Record<string, PngResult & Record<string, unknown>>;

const TOKEN = randomBytes(32).toString('hex');
const HAS_FFMPEG = Boolean(resolveFfmpegPath());

/** Real MP4 bytes (ISO-BMFF `ftyp` box first), hashing to the reported SHA-256 and its verified receipt. */
function checkMp4(r: { mp4_base64: string; sha256: string; verified: boolean; receipt: SakugraProvenanceReceipt }): Uint8Array {
  const mp4 = new Uint8Array(Buffer.from(r.mp4_base64, 'base64'));
  expect(Buffer.from(mp4.subarray(4, 8)).toString('latin1')).toBe('ftyp');
  expect(sha256Hex(mp4)).toBe(r.sha256);
  expect(r.verified).toBe(true);
  expect(r.receipt.assets[0].format).toBe('mp4');
  expect(verifyProvenanceReceipt(r.receipt, { [r.receipt.assets[0].path]: mp4 })).toEqual([]);
  return mp4;
}
const listen = (srv: Server): Promise<number> =>
  new Promise((done, fail) => {
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => done((srv.address() as { port: number }).port));
  });
const close = (srv: Server): Promise<void> =>
  new Promise((done) => {
    srv.closeAllConnections();
    srv.close(() => done());
  });

/** The PNG really hashes to the receipt, and the receipt verifies against those bytes. */
function checkReceipt(r: PngResult): void {
  const png = new Uint8Array(Buffer.from(r.png_base64, 'base64'));
  expect(sha256Hex(png)).toBe(r.sha256);
  expect(r.verified).toBe(true);
  expect(r.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
  expect(verifyProvenanceReceipt(r.receipt, { [r.receipt.assets[0].path]: png })).toEqual([]);
  expect(decodePng(png).width).toBeGreaterThan(0);
}

let server: Server;
let port = 0;
let origin = '';
const apiLog: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    res.on('finish', () => apiLog.push(`${req.method} ${req.url} ${res.statusCode}`));
    void handleAtelierRoute(req, res, { token: TOKEN }).then((handled) => {
      if (!handled) res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    });
  });
  port = await listen(server);
  origin = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await close(server);
});

describe('atelier guards (raw sockets)', () => {
  const body = JSON.stringify({ idea: 'Woodcut Katana Slash' });
  const json = { 'content-type': 'application/json' };

  it('403 without a token, with a wrong token, cross-origin, cross-site, or a preflight', async () => {
    const cases: Record<string, string | null>[] = [
      { ...json },
      { ...json, 'x-sakugra-token': 'f'.repeat(64) },
      { ...json, 'x-sakugra-token': TOKEN, origin: 'http://evil.example' },
      { ...json, 'x-sakugra-token': TOKEN, origin: `http://localhost:${port + 1}` },
      { ...json, 'x-sakugra-token': TOKEN, 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of cases) expect((await raw(port, { method: 'POST', path: '/api/atelier/plan', headers, body })).status, JSON.stringify(headers)).toBe(403);
    expect((await raw(port, { method: 'OPTIONS', path: '/api/atelier/render', headers: { origin: 'http://evil.example' } })).status).toBe(403);
  });

  it('DNS rebinding: a foreign Host never gets the page (it embeds the token) nor the API', async () => {
    const page = await raw(port, { path: '/atelier', headers: { host: `evil.example:${port}` } });
    expect(page.status).toBe(403);
    expect(page.text).not.toContain(TOKEN);
    expect((await raw(port, { method: 'POST', path: '/api/atelier/plan', headers: { ...json, host: `evil.example:${port}`, 'x-sakugra-token': TOKEN }, body })).status).toBe(403);
  });

  it('either token header works same-origin; the page ships a strict CSP and no external URLs', async () => {
    for (const h of ['x-sakugra-token', 'x-sakugra-token']) {
      const r = await raw(port, { method: 'POST', path: '/api/atelier/plan', headers: { ...json, [h]: TOKEN, origin }, body });
      expect(r.status).toBe(200);
      const plan = JSON.parse(r.text);
      expect(plan.cartridge.id).toBe('carved_linocut');
      expect(plan.styleChoreography.criticalBodyAngleRule).toMatch(/45 deg diagonals/);
      expect(plan.recommendedMethods.map((m: { id: string }) => m.id)).toContain('M1.3');
      expect(plan.mocapCoach.cartridgeId).toBe('carved_linocut');
    }
    const page = await raw(port, { path: '/atelier' });
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(page.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(page.text).not.toMatch(/(?:src|href|action)\s*=\s*["']?(?:https?:)?\/\//i);
    expect(page.text).not.toMatch(/@import|url\(\s*["']?https?:/i);
  });

  const post = async (path: string, payload: unknown) => {
    const r = await raw(port, { method: 'POST', path: `/api/atelier/${path}`, headers: { ...json, 'x-sakugra-token': TOKEN }, body: JSON.stringify(payload) });
    return { status: r.status, json: JSON.parse(r.text) };
  };

  it('mocap-stylize: 4 simulated takes become relit silhouetteDistanceDome surfaces; the torch angle changes the pixels', async () => {
    const shas = new Set<string>();
    for (const take of ['pinch', 'whip_slash', 'starburst', 'head_parallax']) {
      const { status, json: j } = await post('mocap-stylize', { cartridgeId: 'chiaroscuro_statue', subject: 'kitsune', simulate: take });
      expect(status, take).toBe(200);
      checkReceipt(j);
      expect(j.take).toBe(take);
      expect(j.receipt.kernels).toEqual(expect.arrayContaining(['OneEuro', 'silhouetteDistanceDome']));
      expect(j.telemetry).toMatchObject({ frames: 64, fps: 60, light_azimuth_deg: 135 });
      expect(j.telemetry.silhouette_coverage).toBeGreaterThan(0);
      expect(j.telemetry.silhouette_coverage).toBeLessThan(1);
      shas.add(j.sha256);
    }
    expect(shas.size).toBe(4);
    const lit = await post('mocap-stylize', { cartridgeId: 'chiaroscuro_statue', subject: 'kitsune', simulate: 'head_parallax', lightAzimuthDeg: -45 });
    expect(lit.json.telemetry.light_azimuth_deg).toBe(315);
    expect(shas.has(lit.json.sha256)).toBe(false);
    const again = await post('mocap-stylize', { cartridgeId: 'chiaroscuro_statue', subject: 'kitsune', simulate: 'head_parallax', lightAzimuthDeg: -45 });
    expect(again.json.sha256).toBe(lit.json.sha256);
    expect((await post('mocap-stylize', { cartridgeId: 'chiaroscuro_statue', simulate: 'moonwalk' })).status).toBe(400);
    expect((await post('mocap-stylize', { cartridgeId: 'chiaroscuro_statue', simulate: 'pinch', lightAzimuthDeg: 'east' })).status).toBe(400);
  });

  it.runIf(HAS_FFMPEG)('shot-mp4: a real 60fps H.264 MP4 (ftyp box) with a matching SHA-256 receipt, temp file cleaned up', async () => {
    const { status, json: j } = await post('shot-mp4', { frames: 60 });
    expect(status).toBe(200);
    checkMp4(j);
    expect(j).toMatchObject({ frames: 60, fps: 60, width: 320, height: 180 });
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith(`sakugra-atelier-${process.pid}-`))).toEqual([]);
    expect((await post('shot-mp4', { frames: 9999 })).status).toBe(400);
  }, 120000);
});

describe.runIf(hasLocalBrowser())('atelier in local Chromium at 390x844', () => {
  let browser: Browser;
  let phone: BrowserContext;
  let page: Page;
  const requests: string[] = [];
  const blocked: string[] = [];
  const pageErrors: string[] = [];
  const downloads = join(REPO_ROOT, '.tools', 'tmp', `atelier-dl-${process.pid}`);

  const results = (): Promise<Results> => page.evaluate(() => (globalThis as unknown as { atelier: { results: Results } }).atelier.results);
  const tap = (sel: string): Promise<void> => page.locator(sel).first().tap();
  const waitSha = (out: string, prev: string | undefined): Promise<unknown> =>
    page.waitForFunction(([o, p]) => {
      const sha = document.querySelector<HTMLElement>(`[data-out=${o}]`)?.dataset.sha;
      return sha !== undefined && sha !== p;
    }, [out, prev] as const, { timeout: 90000 });
  /** Every visible control in the open panel and the tab bar is at least 48x48 CSS px. */
  const smallTargets = (): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('nav button, section:not([hidden]) :is(button, .btn, summary, input[type=range], textarea)')]
        .filter((e) => e.offsetParent !== null)
        .map((e) => [e, e.getBoundingClientRect()] as const)
        .filter(([, r]) => r.width < 48 || r.height < 48)
        .map(([e, r]) => `${e.outerHTML.slice(0, 60)} ${r.width}x${r.height}`),
    );

  beforeAll(async () => {
    mkdirSync(downloads, { recursive: true });
    const choice = resolveBrowserLaunch()!;
    const { chromium } = await import('playwright-core');
    const env = isolatedToolEnv(REPO_ROOT);
    // Chromium's SingletonSocket must fit a 107-byte unix socket path; deep worktrees overflow it under .tools/tmp
    if (process.platform === 'linux' || (process.platform !== 'win32' && env.TMPDIR.length > 60)) env.TMPDIR = env.TMP = env.TEMP = '/tmp';
    browser = await chromium.launch({
      ...(choice.executablePath ? { executablePath: choice.executablePath } : { channel: choice.channel }),
      headless: true,
      env,
      downloadsPath: downloads,
      args: [
        '--no-first-run',
        '--disable-sync',
        '--disable-extensions',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
        '--disable-background-networking',
        '--disable-component-update',
        '--no-pings',
        ...choice.extraArgs,
      ],
    });
    phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, acceptDownloads: true });
    await phone.route('**/*', (route) => {
      const url = route.request().url();
      requests.push(url);
      if (/^(?:data|blob):/.test(url) || ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) return route.continue();
      blocked.push(url);
      return route.abort('blockedbyclient');
    });
    page = await phone.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`${origin}/atelier`, { waitUntil: 'load' });
    await page.waitForSelector('body[data-ready="1"]');
  }, 120000);

  afterAll(async () => {
    await browser?.close();
    rmSync(downloads, { recursive: true, force: true });
  });

  it('phone layout: bottom tab bar, 4 tabs, every tap target >= 48px', async () => {
    const nav = (await page.locator('nav.tabs').boundingBox())!;
    expect(nav.y + nav.height).toBeCloseTo(844, 0);
    expect(nav.width).toBeCloseTo(390, 0);
    expect(await page.locator('nav [role=tab]').count()).toBe(4);
    for (const tab of ['idea', 'styles', 'mocap', 'shot']) {
      await tap(`[data-tab=${tab}]`);
      expect(await page.locator(`[data-panel=${tab}]`).isVisible()).toBe(true);
      expect(await smallTargets(), tab).toEqual([]);
    }
    await tap('[data-tab=idea]');
  });

  it('Tab 1: a preset chip goes to the Co-Director and comes back with a cartridge, rig, shot and coaching card', async () => {
    await tap('[data-preset="Risograph Hand Pinch Spell"]');
    await tap('[data-action=plan]');
    await page.waitForSelector('[data-out=plan] ol.coach li');
    const plan = (await results()).plan as unknown as {
      cartridge: { id: string };
      subject: string;
      coaching: { cue: string }[];
      rig: { joints: number };
      styleChoreography: Record<string, string>;
      recommendedMethods: { id: string; title: string }[];
    };
    expect(plan.cartridge.id).toBe('risograph_2ink');
    expect(plan.subject).toBe('emblem');
    expect(plan.coaching.length).toBeGreaterThanOrEqual(3);
    expect(await page.locator('[data-out=plan] ol.coach:not([data-methods]) li').count()).toBe(plan.coaching.length);
    // Tab 1 surfaces the bespoke style choreography and 3-4 recommended engine methods
    expect(plan.styleChoreography.speedRhythmRule).toMatch(/on-twos/);
    expect(await page.locator('[data-out=plan] [data-choreography] dd').count()).toBe(5);
    expect(plan.recommendedMethods.length).toBeGreaterThanOrEqual(3);
    expect(plan.recommendedMethods.length).toBeLessThanOrEqual(4);
    expect(plan.recommendedMethods.map((m) => m.id)).toContain('M1.5');
    expect(await page.locator('[data-out=plan] [data-methods] li').count()).toBe(plan.recommendedMethods.length);
    // the other preset routes to a different cartridge, and "use" carries it into the studio tab
    await tap('[data-preset="Woodcut Katana Slash"]');
    await tap('[data-action=plan]');
    await page.waitForSelector('[data-out=plan][data-plan-cart=carved_linocut]');
    await tap('[data-action=use-plan]');
    expect(await page.locator('[data-panel=styles]').isVisible()).toBe(true);
    expect(await page.locator('[data-cart=carved_linocut]').getAttribute('aria-pressed')).toBe('true');
  });

  it('Tab 2: two cartridges render real PNGs with distinct, verified SHA-256 receipts; 1-tap download is byte-identical', async () => {
    expect(await page.locator('[data-cart]').count()).toBe(STYLE_CARTRIDGES.length);
    expect(STYLE_CARTRIDGES.length).toBe(33);
    expect(await page.locator('[data-cart]').first().getAttribute('data-cart')).toBe('webcore_mixed_collage'); // Group E first
    expect(await page.locator('[data-subject=emblem]').textContent()).toBe('Dividers Seal');
    await tap('[data-action=render]');
    await waitSha('render', undefined);
    const a = (await results()).render;
    expect(a.cartridge).toBe('carved_linocut');
    checkReceipt(a);
    expect(await page.locator('[data-out=render] img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(192);

    const dl = page.waitForEvent('download');
    await tap('[data-out=render] [data-download]');
    const file = await (await dl).path();
    expect(sha256Hex(new Uint8Array(readFileSync(file)))).toBe(a.sha256);

    await page.locator('[data-cart=sobel_ascii]').scrollIntoViewIfNeeded();
    await tap('[data-cart=sobel_ascii]');
    await tap('[data-subject=bust]');
    await tap('[data-action=render]');
    await waitSha('render', a.sha256);
    const b = (await results()).render;
    expect(b.cartridge).toBe('sobel_ascii');
    checkReceipt(b);
    expect(b.sha256).not.toBe(a.sha256);
    expect(b.receipt.tree_sha256).not.toBe(a.receipt.tree_sha256);
    expect(b.receipt.kernels).toContain('portraitOf');
  });

  it('Tab 3: 1-tap simulated 1-Euro pinch take, and a captured photo, both stylize through the cartridge', async () => {
    await tap('[data-tab=mocap]');
    await tap('[data-action=simulate]');
    await waitSha('mocap', undefined);
    const sim = (await results()).mocap;
    checkReceipt(sim);
    expect(sim.receipt.kernels).toContain('OneEuro');
    expect(sim.receipt.kernels).toContain('silhouetteDistanceDome');
    const t = sim.telemetry as Record<string, number>;
    expect(t.frames).toBe(64);
    expect(t.light_azimuth_deg).toBe(135);
    expect(t.filtered_jitter).toBeLessThan(t.raw_jitter);
    expect(t.pinch_closed_frame).toBeGreaterThan(0);

    // a "camera" photo: a 64x64 gradient PNG through the real file input
    const px = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) px.set([(i % 64) * 4, Math.floor(i / 64) * 4, 128, 255], i * 4);
    await page.locator('#camera').setInputFiles({ name: 'selfie.png', mimeType: 'image/png', buffer: Buffer.from(encodePng(64, 64, px)) });
    await waitSha('mocap', sim.sha256);
    const photo = (await results()).mocap;
    checkReceipt(photo);
    expect(photo.receipt.kernels).toContain('photoLuma');
    expect(photo.receipt.kernels).toContain('silhouetteDistanceDome');
    expect(photo.sha256).not.toBe(sim.sha256);
    expect(await page.locator('[data-canvas=luma]').isVisible()).toBe(true);
  });

  it('Tab 3: whip-slash / starburst / head-parallax takes and the torch light slider relight the 2.5D dome', async () => {
    let prev = (await results()).mocap.sha256;
    const shas = new Set([prev]);
    const speed: Record<string, number> = {};
    for (const take of ['whip_slash', 'starburst', 'head_parallax']) {
      await tap(`[data-take=${take}]`);
      await waitSha('mocap', prev);
      const r = (await results()).mocap;
      checkReceipt(r);
      expect(r.take).toBe(take);
      expect(r.receipt.kernels).toEqual(expect.arrayContaining(['OneEuro', 'silhouetteDistanceDome']));
      speed[take] = (r.telemetry as Record<string, number>).peak_speed;
      prev = r.sha256;
      shas.add(prev);
    }
    expect(shas.size).toBe(4);
    expect(speed.whip_slash).toBeGreaterThan(speed.head_parallax);

    await page.locator('#light').fill('45');
    expect(await page.locator('[data-light-label]').textContent()).toBe('45°');
    await tap('[data-take=head_parallax]');
    await waitSha('mocap', prev);
    const relit = (await results()).mocap;
    expect((relit.telemetry as Record<string, number>).light_azimuth_deg).toBe(45);
    expect(shas.has(relit.sha256)).toBe(false);
    expect(await smallTargets()).toEqual([]);
  });

  it('Tab 4: 1-tap 60fps stage shot preview returns a receipted frame plus telemetry', async () => {
    await tap('[data-tab=shot]');
    await tap('[data-action=shot]');
    await waitSha('shot', undefined);
    const shot = (await results()).shot;
    checkReceipt(shot);
    expect(decodePng(new Uint8Array(Buffer.from(shot.png_base64, 'base64')))).toMatchObject({ width: 320, height: 180 });
    expect(shot.telemetry).toMatchObject({ frame: 96, budget_ms: 16.67 });
    expect(typeof shot.telemetry?.render_ms).toBe('number');
  });

  it.runIf(HAS_FFMPEG)('Tab 4: 1-tap 60fps MP4 loop plays inline from a blob: URL with a verified SHA-256 receipt', async () => {
    await tap('[data-action=mp4]');
    await waitSha('mp4', undefined);
    const r = (await results()).mp4 as unknown as Parameters<typeof checkMp4>[0] & { fps: number; frames: number };
    checkMp4(r);
    expect(r.fps).toBe(60);
    expect(r.frames).toBe(120);
    const video = page.locator('[data-out=mp4] video[playsinline][loop][muted][controls]');
    expect(await video.count()).toBe(1);
    expect(await video.getAttribute('src')).toMatch(/^blob:/);
    expect(await smallTargets()).toEqual([]);
  }, 120000);

  it('in-page: the same API answers 403 when the token is left off', async () => {
    const status = await page.evaluate(async () => (await fetch('/api/atelier/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"idea":"x"}' })).status);
    expect(status).toBe(403);
  });

  it('a page on another origin in the same browser cannot drive the API', async () => {
    const attacker = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><script>
        (async () => {
          const t = ${JSON.stringify(origin)} + '/api/atelier/render';
          const out = {};
          const body = '{"cartridgeId":"sobel_ascii","subject":"kitsune"}';
          for (const [k, init] of Object.entries({
            nocors: { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body },
            token: { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': '${'0'.repeat(64)}' }, body },
          })) { try { out[k] = 'OK ' + (await fetch(t, init)).type; } catch (e) { out[k] = 'rejected ' + e.name; } }
          window.attack = out;
        })();
      </script>`);
    });
    const ap = await listen(attacker);
    const mark = apiLog.length;
    const evil = await phone.newPage();
    await evil.goto(`http://localhost:${ap}/`);
    await evil.waitForFunction(() => (globalThis as unknown as { attack?: unknown }).attack !== undefined);
    const out = await evil.evaluate(() => (globalThis as unknown as { attack: Record<string, string> }).attack);
    await evil.close();
    await close(attacker);
    expect(out).toEqual({ nocors: 'rejected TypeError', token: 'rejected TypeError' });
    // the server saw the attempts and refused every one; nothing was rendered for the attacker
    const seen = apiLog.slice(mark).filter((l) => l.includes('/api/atelier/'));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((l) => l.endsWith(' 403'))).toBe(true);
  });

  it('zero external requests: everything went to the atelier origin (or data:), no page errors', () => {
    expect(blocked).toEqual([]);
    const ours = requests.filter((u) => !u.startsWith('http://localhost:'));
    expect(ours.filter((u) => !(u.startsWith(`${origin}/`) || u.startsWith('data:') || u.startsWith(`blob:${origin}/`)))).toEqual([]);
    expect(requests.some((u) => u.endsWith('/api/atelier/render'))).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  it('desktop: the tab bar becomes a left rail and panels split into two panes', async () => {
    const desk = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await desk.goto(`${origin}/atelier`);
    await desk.waitForSelector('body[data-ready="1"]');
    const nav = (await desk.locator('nav.tabs').boundingBox())!;
    expect(nav.x).toBeLessThan(260);
    expect(nav.height).toBeGreaterThan(nav.width);
    const cols = await desk.locator('[data-panel=idea]').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
    expect(cols).toBe(2);
    await desk.close();
  });
});
