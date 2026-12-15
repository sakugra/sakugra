/**
 * Two properties of the studio, checked in the real installed Edge:
 *
 *  1. Offline: with every request to a non-loopback host aborted (and DNS for anything but
 *     loopback switched off), the studio does all of its work and never even tries to reach
 *     another host. The recorder is first shown to catch such requests, so "none" is a
 *     measurement and not a blind spot.
 *  2. CSRF: a page on another origin, open in the same browser while the studio runs, cannot
 *     read the session token and cannot make the studio write to disk.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTracer } from '../src/index.ts';
import { edgeInstalled, isLoopbackUrl, openStudio, type Studio } from './helpers/studioBrowser.ts';

interface PageStudio {
  open: (id: string) => void;
  app: { jobsDone: number; ref: string; done: { hashes: Record<string, string> } | null; whenIdle: () => Promise<void>; api: { connected: boolean } };
  portrait: { cameraState: string };
  curves: { handles: () => { x: number; y: number }[] };
  viewport?: { state: () => { webgl: boolean } };
}

const ready = async (s: Studio): Promise<void> => {
  await s.page.goto(s.server.url, { waitUntil: 'load' });
  await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio?: PageStudio }).cfStudio?.app?.jobsDone === 1, undefined, { timeout: 60000 });
};
const idle = async (s: Studio): Promise<void> => {
  await s.page.waitForTimeout(90);
  await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.app.whenIdle());
};
const open = (s: Studio, id: string): Promise<void> => s.page.evaluate((w) => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.open(w), id);

describe.runIf(edgeInstalled())('studio offline: every non-loopback request blocked', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({
      name: 'offline',
      // nothing but loopback resolves, and the browser's own background traffic is off
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--no-pings', '--disable-default-apps'],
    });
  }, 180000);

  afterAll(async () => {
    await s?.close();
  });

  it('the recorder really sees and aborts requests to other hosts (self-check on a page without the studio CSP)', async () => {
    const probe = await s.context.newPage();
    await probe.goto('about:blank');
    const tried = await probe.evaluate(async () => {
      const out: string[] = [];
      for (const url of ['https://example.com/cf-probe.json', 'http://203.0.113.9/cf-probe', 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision']) {
        try {
          await fetch(url, { mode: 'no-cors' });
          out.push(`${url} LOADED`);
        } catch {
          out.push(`${url} failed`);
        }
      }
      await new Promise<void>((done) => {
        const img = new Image();
        img.onload = img.onerror = () => done();
        img.src = 'http://198.51.100.7/cf-probe.png';
      });
      return out;
    });
    await probe.close();
    expect(tried.every((t) => t.endsWith(' failed'))).toBe(true);
    expect(s.blocked.sort()).toEqual(['http://198.51.100.7/cf-probe.png', 'http://203.0.113.9/cf-probe', 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision', 'https://example.com/cf-probe.json']);
    // start the real measurement from zero
    s.blocked.length = 0;
    s.requests.length = 0;
  });

  it('all four workspaces do their main action offline, and no request goes anywhere but the studio server', async () => {
    await ready(s);
    expect(await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.app.api.connected)).toBe(true);
    // Rig & Cast Forge: a slider re-renders in the worker; the 3D viewport is up
    await s.page.locator('[data-param="leg_scale"]').fill('1.1');
    await idle(s);
    expect(await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.app.ref)).toBe('tracer?leg_scale=1.1');
    expect(await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.viewport?.state().webgl)).toBe(true);
    await s.page.locator('[data-canvas="focus-cell"]').click({ position: { x: 48 * 6 + 3, y: 40 * 6 + 3 } });
    await s.page.waitForSelector('[data-inspector] [data-field="kind"]');
    // Mocap & Curve Lab: drag a key
    await open(s, 'curves');
    await s.page.waitForTimeout(60);
    const hd = (await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.curves.handles()))[2];
    const box = (await s.page.locator('[data-canvas="curve"]').boundingBox())!;
    await s.page.mouse.move(box.x + hd.x, box.y + hd.y);
    await s.page.mouse.down();
    await s.page.mouse.move(box.x + hd.x, box.y + hd.y - 30, { steps: 4 });
    await s.page.mouse.up();
    await idle(s);
    expect(await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.app.ref)).toMatch(/^tracer\?leg_scale=1\.1&ov=hip_l%3A2%3A/);
    // Portrait Forge: camera (fake device) and the MediaPipe Worker's start
    await open(s, 'portrait');
    await s.page.locator('[data-action="camera-start"]').click();
    await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.portrait.cameraState === 'live', undefined, { timeout: 20000 });
    await s.page.waitForSelector('[data-mediapipe-state]:not([data-mediapipe-state="starting"]):not([data-mediapipe-state="idle"])', { timeout: 20000 });
    await s.page.locator('[data-action="capture"]').click();
    // Review & Godot Export Deck: export to disk, checked against a fresh Node run
    await open(s, 'review');
    await s.page.locator('[data-action="export"]').click();
    await s.page.waitForSelector('[data-export-msg][data-written]', { timeout: 60000 });
    expect(await s.page.locator('[data-export-msg]').textContent()).toMatch(/Fresh Node run: 5 files identical\./);
    await s.page.waitForTimeout(300);

    expect(s.pageErrors).toEqual([]);
    expect(s.blocked).toEqual([]);
    // stronger than "not blocked": every request went to this studio server and nowhere else, other loopback ports included
    const elsewhere = s.requests.filter((u) => !(u.startsWith(`${s.server.url.replace(/\/$/, '')}/`) || u.startsWith('data:') || u.startsWith('blob:')));
    expect(elsewhere).toEqual([]);
    expect(s.requests.every(isLoopbackUrl)).toBe(true);
    // the workers and the vendor probe were among them, so worker traffic is measured too
    expect(s.requests.some((u) => /\/assets\/worker-[^/]+\.js$/.test(u))).toBe(true);
    expect(s.requests.some((u) => u.includes('/vendor/mediapipe/'))).toBe(true);
    expect(s.requests.some((u) => u.endsWith('/api/export'))).toBe(true);
  });

  it('the page forbids itself to talk to other hosts (CSP), and the built files name no CDN', async () => {
    const r = await s.page.request.get(s.server.url);
    const csp = r.headers()['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(r.headers()['cache-control']).toBe('no-store');
    // from inside the studio page a foreign fetch dies in the page, before any network code runs
    const before = s.requests.length;
    const refused = await s.page.evaluate(async () => {
      let violations = 0;
      document.addEventListener('securitypolicyviolation', () => violations++);
      const failed = await fetch('https://example.com/cf-probe.json').then(
        () => false,
        () => true,
      );
      // the violation event is queued as a task of its own
      await new Promise((r) => setTimeout(r, 100));
      return { failed, violations };
    });
    expect(refused).toEqual({ failed: true, violations: 1 });
    expect(s.requests.slice(before).filter((u) => u.includes('example.com'))).toEqual([]);
    expect(s.blocked).toEqual([]);

    const html = readFileSync(join(s.appDir, 'index.html'), 'utf8');
    expect(html).not.toMatch(/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i);
    const assets = readdirSync(join(s.appDir, 'assets'));
    expect(assets.filter((f) => f.endsWith('.js')).length).toBeGreaterThanOrEqual(3);
    for (const f of assets) {
      const text = readFileSync(join(s.appDir, 'assets', f), 'utf8');
      expect(text, f).not.toMatch(/cdn\.jsdelivr|unpkg\.com|cdnjs|googleapis\.com|gstatic\.com|fonts\.g|storage\.google/i);
      // no code path that loads a script, a module or a stylesheet from an absolute http(s) address
      expect(text, f).not.toMatch(/import\(\s*["'`]https?:|importScripts\(\s*["'`]https?:|@import\s+(?:url\()?["']?https?:/);
    }
  });
});

// ------------------------------------------------------------------------------------- CSRF

const ATTACK_PAGE = `<!doctype html><meta charset="utf-8"><title>attacker</title><body><script>
(async () => {
  const q = new URLSearchParams(location.search);
  const target = q.get('target');
  const body = decodeURIComponent(location.hash.slice(1));
  const results = {};
  const attempt = async (name, fn) => { try { results[name] = await fn(); } catch (e) { results[name] = 'rejected: ' + e.name; } };
  // 1. read the session token
  await attempt('read_session', async () => 'READ ' + await (await fetch(target + '/api/session')).text());
  await attempt('read_session_nocors', async () => { const r = await fetch(target + '/api/session', { mode: 'no-cors' }); return r.type + ' ' + (await r.text()).length; });
  // 2. write an export: a "simple" cross-origin POST that needs no preflight
  await attempt('post_text_plain', async () => (await fetch(target + '/api/export', { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body })).type);
  // 3. the same with the right content type and a guessed token: needs a preflight
  await attempt('post_json_token', async () => 'SENT ' + (await fetch(target + '/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': '0'.repeat(64) }, body })).status);
  // 4. a real HTML form posted into a hidden frame
  await attempt('form_post', () => new Promise((done) => {
    const frame = document.createElement('iframe'); frame.name = 'sink'; frame.style.display = 'none'; document.body.append(frame);
    const form = document.createElement('form'); form.method = 'POST'; form.action = target + '/api/export'; form.enctype = 'text/plain'; form.target = 'sink';
    const input = document.createElement('input'); input.name = body.slice(0, -1); input.value = '"}'; form.append(input); document.body.append(form);
    frame.addEventListener('load', () => done('frame loaded'));
    setTimeout(() => done('no load event'), 1500);
    form.submit();
  }));
  // 5. pull data in as a script or an image
  await attempt('script_include', () => new Promise((done) => { const el = document.createElement('script'); el.src = target + '/api/exports'; el.onload = () => done('LOADED'); el.onerror = () => done('error'); document.body.append(el); }));
  await attempt('gate_trigger', async () => (await fetch(target + '/api/gate', { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: '{"dir":"capsule_man/walk"}' })).type);
  window.cfAttack = results;
})();
</script>`;

describe.runIf(edgeInstalled())('CSRF: a page on another origin in the same browser', () => {
  let s: Studio;
  const attackers: Server[] = [];
  let attackPort = 0;
  let gateRuns = 0;
  const tracer = runTracer();
  const payload = JSON.stringify({ dir: 'capsule_man/walk', files: Object.fromEntries(Object.keys(tracer.files).map((n) => [n, Buffer.from(tracer.files[n]).toString('base64')])) });
  const exportDir = (): string => join(s.sandbox, 'exports', 'capsule_man');

  beforeAll(async () => {
    s = await openStudio({
      name: 'csrf',
      runGate: async () => {
        gateRuns++;
        throw new Error('the gate must not run in this test');
      },
    });
    const serve = (host: string, port: number): Promise<Server> =>
      new Promise((done, fail) => {
        const srv = createServer((_req, res) => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(ATTACK_PAGE);
        });
        srv.once('error', fail);
        srv.listen(port, host, () => done(srv));
      });
    const first = await serve('127.0.0.1', 0);
    attackers.push(first);
    attackPort = (first.address() as { port: number }).port;
    // `localhost` may resolve to ::1 in the browser
    await serve('::1', attackPort).then(
      (srv) => attackers.push(srv),
      () => {},
    );
  }, 180000);

  afterAll(async () => {
    for (const a of attackers) {
      a.closeAllConnections();
      await new Promise((done) => a.close(done));
    }
    await s?.close();
  }, 60000);

  for (const [site, host] of [
    ['cross-site (http://localhost:<other port>)', 'localhost'],
    ['same-site, cross-origin (http://127.0.0.1:<other port>)', '127.0.0.1'],
  ] as const) {
    it(`${site}: cannot read the token, cannot write an export, cannot start the gate`, async () => {
      await ready(s);
      const statuses: string[] = [];
      const target = s.server.url.replace(/\/$/, '');
      const mark = s.requests.length;
      const attack = await s.context.newPage();
      attack.on('response', (r) => {
        if (r.url().startsWith(s.server.url.replace(/\/$/, ''))) statuses.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`);
      });
      await attack.goto(`http://${host}:${attackPort}/?target=${encodeURIComponent(s.server.url.replace(/\/$/, ''))}#${encodeURIComponent(payload)}`);
      await attack.waitForFunction(() => (globalThis as unknown as { cfAttack?: unknown }).cfAttack !== undefined, undefined, { timeout: 30000 });
      const results = await attack.evaluate(() => (globalThis as unknown as { cfAttack: Record<string, string> }).cfAttack);
      await attack.close();

      // The attacker learns nothing at all: the server answers 403 and marks every answer
      // Cross-Origin-Resource-Policy: same-origin, so even an opaque (no-cors) fetch is a network error.
      expect(results).toEqual({
        read_session: 'rejected: TypeError',
        read_session_nocors: 'rejected: TypeError',
        post_text_plain: 'rejected: TypeError',
        post_json_token: 'rejected: TypeError',
        form_post: 'frame loaded',
        script_include: 'error',
        gate_trigger: 'rejected: TypeError',
      });
      expect(JSON.stringify(results)).not.toContain(s.server.token);
      // the attempts were really made (the recorder saw them leave the attack page) ...
      const tried = s.requests.slice(mark).map((u) => u.slice(target.length));
      for (const path of ['/api/session', '/api/export', '/api/exports', '/api/gate']) expect(tried, path).toContain(path);
      expect(tried.filter((p) => p === '/api/export').length).toBeGreaterThanOrEqual(2);
      // ... the one answer a browser shows to the outside (the form navigation) is the server's refusal ...
      expect(statuses).toEqual(['POST /api/export 403']);
      // ... and the server did nothing: no export on disk, no gate run
      expect(existsSync(exportDir())).toBe(false);
      expect(gateRuns).toBe(0);
      expect(s.pageErrors).toEqual([]);
    });
  }

  it('control: the very same body is accepted from the studio page itself with the session token', async () => {
    await ready(s);
    expect(existsSync(exportDir())).toBe(false);
    const noToken = await s.page.evaluate(async (body) => (await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).status, payload);
    expect(noToken).toBe(401);
    expect(existsSync(exportDir())).toBe(false);
    const withToken = await s.page.evaluate(
      async ([body, token]) => {
        const r = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': token }, body });
        return { status: r.status, ok: ((await r.json()) as { ok: boolean }).ok };
      },
      [payload, s.server.token] as const,
    );
    expect(withToken).toEqual({ status: 200, ok: true });
    expect(readdirSync(join(exportDir(), 'walk')).sort()).toEqual(Object.keys(tracer.files).sort());
  });
});
