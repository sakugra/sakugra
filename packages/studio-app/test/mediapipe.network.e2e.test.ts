/**
 * What the REAL vendored MediaPipe bundle sends when the studio uses it, measured in the
 * installed Edge (headless).
 *
 * The bundle (`packages/mocap-bridge/vendor/mediapipe/`) is not silent: when a task is closed
 * it tries to POST a usage record to an outside address (`MEDIAPIPE_TELEMETRY_URL`). The
 * studio serves every file with `connect-src 'self'`, which makes the browser refuse that
 * request before it reaches the network layer. This file measures both halves.
 *
 * WHAT IS MEASURED
 *  1. Studio leg (real studio server, its CSP on). The studio's own path is used: the page's
 *     `MediaPipeClient` starts `src/mediapipe.worker.ts`, the worker loads the real
 *     FaceLandmarker from `/vendor/mediapipe/`, processes synthetic frames (a canvas drawn in
 *     the page; no camera), and "Unload MediaPipe" closes the task and ends the worker. Twice.
 *     Every request of the browser context (page and workers) is recorded twice over: by the
 *     catch-all `context.route` handler of the test helper, which sees a request at the
 *     network layer and aborts any that is not loopback, and by `context.on('request')`.
 *     Asserted: no request for a non-loopback host reached the route handler; every recorded
 *     request is loopback; and each outside attempt the worker scope reported
 *     (`securitypolicyviolation`, forwarded by the worker as `refused`) is the telemetry
 *     address refused by `connect-src`: one per closed task.
 *  2. Control leg (the same built page and the same vendored files, served by a plain static
 *     server WITHOUT the CSP header, in the same browser context with the same recorders).
 *     Asserted: the same close now does reach the route handler as a POST to the telemetry
 *     address, where it is aborted. So the recorders do see outside requests made inside this
 *     worker, the bundle does attempt one per closed task, and the CSP is what stops it in
 *     the studio.
 *  In both legs nothing leaves the machine: the route handler aborts non-loopback requests,
 *  and the browser is started so that no host but loopback resolves.
 *
 * WHAT IS NOT MEASURED
 *  - The flush the bundle's source schedules once a minute while a task lives (the tasks here
 *    live a few seconds).
 *  - The pose and hand tasks (the studio only starts the face task).
 *  - A real camera or a real face: the frames are a drawn canvas (an oval with two bars and a
 *    line, which the face detector accepts).
 *  - Any browser but the installed Edge, headless; any CSP but the studio server's own.
 *  - Traffic of the browser process itself (updates, telemetry of Edge): only requests of
 *    pages and workers of this context are recorded.
 *  - Attempts the browser refused without telling the worker scope. The count of attempts in
 *    the studio leg is the count of `securitypolicyviolation` events the worker received; an
 *    attempt refused silently would not be counted (it would still be absent from the route
 *    handler's list, which is the "left loopback" measure). The control leg is the check that
 *    the count is right: there the same close makes exactly one request.
 *  - The bytes of the usage record: the control leg aborts the request without reading it.
 *
 * The telemetry address is imported from mocap-bridge by path, in this test only: no file
 * under `src/` names an outside host (offline.e2e.test.ts greps the built page for that).
 */
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Page, type Request } from 'playwright-core';
import { MEDIAPIPE_TELEMETRY_URL } from '../../mocap-bridge/src/mediapipeTelemetry.ts';
import { MEDIAPIPE_FILES, requiredFiles } from '../src/adapters/mediapipeVendor.ts';
import { DEFAULT_VENDOR_ROOT } from '../src/server/proc.ts';
import { edgeInstalled, isLoopbackUrl, openStudio, type Studio } from './helpers/studioBrowser.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const REAL = DEFAULT_VENDOR_ROOT;
const TELEMETRY = new URL(MEDIAPIPE_TELEMETRY_URL);

interface PageMp {
  state: string;
  detail: string;
  scope: string;
  results: number;
  last: string;
  frameErrors: number;
  refused: { blocked: string; directive: string }[];
  closes: number;
  lastClose: string;
  start: () => void;
  stop: () => Promise<void>;
  offer: (source: HTMLCanvasElement, t_ms: number) => void;
}
interface PageStudio {
  open: (id: string) => void;
  mediapipe: PageMp;
}
type Globals = { cfStudio: PageStudio };

interface Seen {
  method: string;
  url: string;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

/** A plain static server on loopback: the built page and the vendored bundle, with NO content security policy. */
function startPlainServer(appDir: string, vendorDir: string): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const vendor = path.startsWith('/vendor/mediapipe/');
    const root = vendor ? vendorDir : appDir;
    const rel = vendor ? path.slice('/vendor/mediapipe/'.length) : path === '/' ? 'index.html' : path.slice(1);
    const file = normalize(join(root, rel));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'content-length': String(statSync(file).size), 'cache-control': 'no-store' });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, server })));
}

/** Open the studio page at `url` and wait until its workspaces exist. */
async function openPage(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof (globalThis as unknown as { cfStudio?: PageStudio }).cfStudio?.open === 'function', undefined, { timeout: 60000 });
  await page.evaluate(() => (globalThis as unknown as Globals).cfStudio.open('portrait'));
}

/**
 * One life of a task on the studio's own path: start the worker, wait for the real landmarker,
 * feed it `frames` synthetic frames, then unload with the workspace's button.
 */
async function taskLife(page: Page, frames: number): Promise<{ ready: string; detail: string; scope: string; processed: number; last: string; frameErrors: number; lastClose: string; closes: number }> {
  await page.evaluate(() => (globalThis as unknown as Globals).cfStudio.mediapipe.start());
  await page.waitForFunction(() => ['ready', 'error', 'unavailable'].includes((globalThis as unknown as Globals).cfStudio.mediapipe.state), undefined, { timeout: 120000 });
  const ready = await page.evaluate(() => ({ state: (globalThis as unknown as Globals).cfStudio.mediapipe.state, detail: (globalThis as unknown as Globals).cfStudio.mediapipe.detail, scope: (globalThis as unknown as Globals).cfStudio.mediapipe.scope }));
  const fed = await page.evaluate(async (want) => {
    const m = (globalThis as unknown as Globals).cfStudio.mediapipe;
    // a drawn picture, not a camera frame: an oval with two dots and a line on a grey ground
    const cv = document.createElement('canvas');
    cv.width = 640;
    cv.height = 480;
    const g = cv.getContext('2d')!;
    const before = m.results;
    const errorsBefore = m.frameErrors;
    const t0 = performance.now();
    let n = 0;
    while (m.results - before < want && m.frameErrors === errorsBefore && performance.now() - t0 < 90000) {
      g.fillStyle = '#777777';
      g.fillRect(0, 0, 640, 480);
      g.fillStyle = '#d9b99b';
      g.beginPath();
      g.ellipse(320 + (n % 5), 240, 110, 150, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#222222';
      g.fillRect(270, 200, 22, 12);
      g.fillRect(350, 200, 22, 12);
      g.fillRect(290, 310, 60, 8);
      n++;
      m.offer(cv, performance.now());
      await new Promise((r) => setTimeout(r, 60));
    }
    return { processed: m.results - before, last: m.last, frameErrors: m.frameErrors - errorsBefore };
  }, frames);
  // the workspace's own button: PortraitWorkspace.unloadLandmarks -> MediaPipeClient.stop -> worker close
  await page.locator('[data-action="mediapipe-unload"]').click();
  await page.waitForFunction(() => (globalThis as unknown as Globals).cfStudio.mediapipe.state === 'idle', undefined, { timeout: 20000 });
  const end = await page.evaluate(() => ({ lastClose: (globalThis as unknown as Globals).cfStudio.mediapipe.lastClose, closes: (globalThis as unknown as Globals).cfStudio.mediapipe.closes }));
  return { ready: ready.state, detail: ready.detail, scope: ready.scope, ...fed, ...end };
}

describe.runIf(edgeInstalled())('MediaPipe network: what the real vendored bundle tries to send, and what stops it', () => {
  let s: Studio;
  let plain: { url: string; server: Server } | null = null;
  /** Every request of the context, as Playwright reports it (page and workers). */
  const seen: Seen[] = [];
  const failed: Seen[] = [];
  const workers: string[] = [];
  const consoleText: string[] = [];
  const measured: Record<string, unknown> = {};

  beforeAll(async () => {
    s = await openStudio({
      name: 'mp-network',
      server: { vendorRoot: REAL },
      // nothing but loopback resolves, and the browser's own background traffic is off
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--no-pings', '--disable-default-apps'],
    });
    s.context.on('request', (r: Request) => seen.push({ method: r.method(), url: r.url() }));
    s.context.on('requestfailed', (r: Request) => failed.push({ method: r.method(), url: r.url() }));
    s.context.on('console', (m) => consoleText.push(m.text()));
    const watch = (page: Page): void => {
      page.on('worker', (w) => workers.push(w.url()));
    };
    for (const p of s.context.pages()) watch(p);
    s.context.on('page', watch);
  }, 180000);

  afterAll(async () => {
    mkdirSync(join(PKG, 'out'), { recursive: true });
    // what this run measured, for the record (git-ignored)
    writeFileSync(join(PKG, 'out', 'mediapipe-network-last.json'), JSON.stringify(measured, null, 2));
    await new Promise<void>((done) => (plain ? plain.server.close(() => done()) : done()));
    await s?.close();
  });

  it('the real bundle is vendored in this tree (this file measures nothing without it)', () => {
    for (const f of requiredFiles('face')) expect(existsSync(join(REAL, f)), f).toBe(true);
    expect(TELEMETRY.protocol).toBe('https:');
    expect(isLoopbackUrl(MEDIAPIPE_TELEMETRY_URL)).toBe(false);
  });

  it(
    'studio leg: two real tasks are created, fed synthetic frames and closed; zero requests leave loopback, and each outside attempt is refused by connect-src',
    async () => {
      await openPage(s.page, s.server.url);
      const first = await taskLife(s.page, 3);
      const second = await taskLife(s.page, 2);
      // let anything late surface before counting
      await s.page.waitForTimeout(800);

      // the real FaceLandmarker ran in the studio's own dedicated worker and processed the frames
      for (const life of [first, second]) {
        expect(life.ready, life.detail).toBe('ready');
        expect(life.detail).toBe('FaceLandmarker loaded from /vendor/mediapipe/ (CPU delegate)');
        expect(life.scope).toBe('DedicatedWorkerGlobalScope');
        expect(life.frameErrors).toBe(0);
        expect(life.lastClose).toBe('closed');
        // the task really ran inference: the drawn oval comes back as one subject with MediaPipe's 478 face landmarks
        expect(life.last).toMatch(/^1 subject, 478 landmarks, \d+ ms$/);
      }
      expect(first.processed).toBeGreaterThanOrEqual(3);
      expect(second.processed).toBeGreaterThanOrEqual(2);
      expect([first.closes, second.closes]).toEqual([1, 2]);
      expect(workers.filter((u) => /mediapipe\.worker/.test(u)).length).toBe(2);

      // the recorders saw the worker's own requests: the wasm binary and the model are fetched inside the worker, twice each
      const vendor = (rel: string): string => new URL(`vendor/mediapipe/${rel}`, s.server.url).href;
      for (const rel of requiredFiles('face')) {
        expect(s.requests.filter((u) => u === vendor(rel)).length, rel).toBeGreaterThanOrEqual(2);
        expect(seen.filter((r) => r.url === vendor(rel)).length, rel).toBeGreaterThanOrEqual(2);
      }
      expect(seen.some((r) => r.method === 'GET' && r.url === vendor(MEDIAPIPE_FILES.models.face))).toBe(true);

      // ZERO requests left loopback: none reached the network layer for another host ...
      expect(s.blocked).toEqual([]);
      expect(s.requests.filter((u) => !isLoopbackUrl(u))).toEqual([]);
      expect(seen.filter((r) => !isLoopbackUrl(r.url))).toEqual([]);
      expect(failed.filter((r) => !isLoopbackUrl(r.url))).toEqual([]);
      expect(seen.filter((r) => r.url.includes(TELEMETRY.hostname))).toEqual([]);

      // ... and the outside attempts the bundle did make were refused inside the browser, by the policy
      const refused = await s.page.evaluate(() => (globalThis as unknown as Globals).cfStudio.mediapipe.refused.map((r) => ({ ...r })));
      measured.studio = { tasks_closed: second.closes, refused, non_loopback_at_route_handler: [...s.blocked], requests_recorded: seen.length, frames: [first.processed, second.processed], last: [first.last, second.last], console: consoleText.filter((t) => t.includes(TELEMETRY.hostname)) };
      for (const r of refused) {
        expect(new URL(r.blocked).origin).toBe(TELEMETRY.origin);
        expect(r.directive).toBe('connect-src');
      }
      // one usage record per closed task, as mocap-bridge measured for the bundle
      expect(refused.length).toBe(2);
      // the page says so, and claims no more than that
      expect(await s.page.locator('[data-mediapipe-refused]').getAttribute('data-mediapipe-refused')).toBe('2');
      expect(await s.page.locator('[data-mediapipe-refused]').getAttribute('data-mediapipe-closes')).toBe('2');
      expect(await s.page.locator('[data-mediapipe-refused]').textContent()).toMatch(/^The bundle tried 2 outside requests \(a usage record when a task closes\); the browser refused them under this page's content security policy \(connect-src\)\. Nothing was sent\.$/);
      expect(s.pageErrors).toEqual([]);
    },
    300000,
  );

  it('studio leg, page side: the same address asked for by the page itself is refused by the policy and never reaches the route handler', async () => {
    const before = seen.length;
    const r = await s.page.evaluate(async (url) => {
      const violations: { blocked: string; directive: string }[] = [];
      const on = (e: SecurityPolicyViolationEvent): void => {
        violations.push({ blocked: e.blockedURI, directive: e.effectiveDirective });
      };
      document.addEventListener('securitypolicyviolation', on);
      let outcome = 'sent';
      try {
        await fetch(url, { method: 'POST', mode: 'no-cors', body: 'cf-probe' });
      } catch (e) {
        outcome = `refused: ${(e as Error).name}`;
      }
      await new Promise((done) => setTimeout(done, 200));
      document.removeEventListener('securitypolicyviolation', on);
      return { outcome, violations };
    }, MEDIAPIPE_TELEMETRY_URL);
    expect(r.outcome).toBe('refused: TypeError');
    expect(r.violations.length).toBe(1);
    expect(new URL(r.violations[0].blocked).origin).toBe(TELEMETRY.origin);
    expect(r.violations[0].directive).toBe('connect-src');
    expect(s.blocked).toEqual([]);
    expect(seen.slice(before).filter((x) => !isLoopbackUrl(x.url))).toEqual([]);
  });

  it(
    'control leg: without the content security policy the same close does reach the route handler as a POST to the telemetry address, and is aborted there',
    async () => {
      expect(s.blocked).toEqual([]);
      plain = await startPlainServer(s.appDir, REAL);
      const page = await s.context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const before = seen.length;
      const failedBefore = failed.length;
      await openPage(page, plain.url);
      // this page carries no policy
      expect(await page.evaluate(async (u) => (await fetch(u, { method: 'HEAD' })).headers.get('content-security-policy'), plain.url)).toBeNull();
      const life = await taskLife(page, 2);
      await page.waitForTimeout(800);
      expect(life.ready, life.detail).toBe('ready');
      expect(life.frameErrors).toBe(0);
      expect(life.processed).toBeGreaterThanOrEqual(2);
      expect([life.lastClose, life.closes]).toEqual(['closed', 1]);

      const outside = seen.slice(before).filter((r) => !isLoopbackUrl(r.url));
      const refused = await page.evaluate(() => (globalThis as unknown as Globals).cfStudio.mediapipe.refused.length);
      measured.control = { tasks_closed: life.closes, outside_requests_seen: outside, aborted_at_route_handler: [...s.blocked], failed: failed.slice(failedBefore).filter((r) => !isLoopbackUrl(r.url)), refused_by_policy: refused };
      // the recorders see the worker's outside request: exactly the usage record, one per closed task
      expect(outside).toEqual([{ method: 'POST', url: MEDIAPIPE_TELEMETRY_URL }]);
      // it reached the route handler, which aborted it: it did not complete
      expect(s.blocked).toEqual([MEDIAPIPE_TELEMETRY_URL]);
      expect(failed.slice(failedBefore).filter((r) => !isLoopbackUrl(r.url))).toEqual([{ method: 'POST', url: MEDIAPIPE_TELEMETRY_URL }]);
      // no policy here, so nothing was refused by one
      expect(refused).toBe(0);
      expect(errors).toEqual([]);
      await page.close();
    },
    300000,
  );
});
