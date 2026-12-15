/**
 * Attacks on the studio server over real sockets. Every test starts from a server on an
 * OS-picked port (so nothing here needs 5185 to be free); one test proves the default
 * binding and reports itself as not run when 5185 is taken.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GATE_NAMES, SCHEMA_VERSION, type GateReport } from '@sakugra/contracts';
import { runTracer } from '../src/index.ts';
import { PathError, confine, decodeUrlPath, relPathProblems } from '../src/server/paths.ts';
import { type GateRun } from '../src/server/proc.ts';
import { DEFAULT_PORT, LOOPBACK_HOSTS, TOKEN_HEADER, exportDirProblems, startStudioServer, type StudioServer } from '../src/server/server.ts';
import { accepts, raw, tree, type RawRequest } from './helpers/raw.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-server-${process.pid}`);
const APP = join(SANDBOX, 'app');
const EXPORTS = join(SANDBOX, 'exports');
const SECRET = 'CF-SECRET-OUTSIDE-EVERY-ROOT';
const INSIDE = 'CF-MARKER-INSIDE-THE-APP-ROOT';
const TOKEN = 'a'.repeat(31) + 'Z0123456789abcdefghijklmnopqrstuv';
const removeJunctionOrSymlink = (p: string): void => (process.platform === 'win32' ? rmdirSync(p) : unlinkSync(p));

const bundle = runTracer();
const b64 = (files: Record<string, Uint8Array>): Record<string, string> => Object.fromEntries(Object.keys(files).map((n) => [n, Buffer.from(files[n]).toString('base64')]));
const exportBody = (over: Record<string, unknown> = {}): string => JSON.stringify({ dir: bundle.dir, files: b64(bundle.files), ...over });

let gateCalls: { dirs: string[]; browser: boolean }[] = [];
let gateGate: Promise<void> | null = null;
const fakeReport = (target: string): GateReport => ({
  schema_version: SCHEMA_VERSION,
  tool: 'sakugra-gate',
  target,
  gates: GATE_NAMES.map((name, i) => ({ id: i + 1, name, status: i === 1 ? ('skip' as const) : ('pass' as const), metrics: {}, failures: [] })),
  pass: true,
});
const fakeGate = async (dirs: string[], opts: { browser: boolean }): Promise<GateRun> => {
  gateCalls.push({ dirs, browser: opts.browser });
  if (gateGate) await gateGate;
  const reports = dirs.map((d) => fakeReport(d.replace(/\\/g, '/')));
  for (const d of dirs) writeFileSync(join(d, 'gate_report.json'), JSON.stringify(reports[0], null, 2) + '\n');
  return { code: 0, reports };
};

let server: StudioServer;
let port = 0;
const write = (path: string, body: string, headers: Record<string, string | null> = {}, extra: Partial<RawRequest> = {}): ReturnType<typeof raw> =>
  raw(port, { method: 'POST', path, body, headers: { 'content-type': 'application/json', [TOKEN_HEADER]: TOKEN, ...headers }, ...extra });

beforeAll(async () => {
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(join(APP, 'assets'), { recursive: true });
  writeFileSync(join(APP, 'index.html'), '<!doctype html><title>studio test shell</title>');
  writeFileSync(join(APP, 'inside.txt'), INSIDE);
  writeFileSync(join(APP, 'assets', 'app.js'), 'export {};');
  writeFileSync(join(SANDBOX, 'secret.txt'), SECRET);
  server = await startStudioServer({ port: 0, appRoot: APP, exportRoot: EXPORTS, vendorRoot: join(SANDBOX, 'no-vendor'), token: TOKEN, runGate: fakeGate, hashRecipe: async () => bundle.hashes });
  port = server.port;
});

afterAll(async () => {
  await server?.close();
  rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('binding', () => {
  it('listens on 127.0.0.1 and [::1] on one port, and on nothing else', async () => {
    expect(server.addresses.map((a) => a.address).sort()).toEqual(['127.0.0.1', '::1']);
    expect(new Set(server.addresses.map((a) => a.port))).toEqual(new Set([port]));
    expect([...LOOPBACK_HOSTS]).toEqual(['127.0.0.1', '::1']);
    for (const address of ['127.0.0.1', '::1']) {
      const r = await raw(port, { path: '/', address });
      expect(r.status, address).toBe(200);
      expect(r.text).toContain('studio test shell');
    }
  });

  it('accepts no connection on any non-loopback address of this machine', async () => {
    const external: string[] = [];
    for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (!a.internal) external.push(a.family === 'IPv6' && a.scopeid ? `${a.address}%${a.scopeid}` : a.address);
    // The probe itself must be able to see a listener: it does on the loopback addresses.
    expect(await accepts('127.0.0.1', port)).toBe(true);
    expect(await accepts('::1', port)).toBe(true);
    const open: string[] = [];
    await Promise.all(external.map(async (address) => void ((await accepts(address, port, 800)) && open.push(address))));
    expect(open, `port ${port} is reachable on a non-loopback address`).toEqual([]);
    // Without a LAN or VPN interface there is nothing to probe; say so instead of passing silently.
    expect(external.length, 'this machine has no non-loopback interface, so the probe checked nothing').toBeGreaterThan(0);
  });

  it('binds 127.0.0.1:5185 and [::1]:5185 by default', async (ctx) => {
    expect(DEFAULT_PORT).toBe(5185);
    let s: StudioServer;
    try {
      s = await startStudioServer({ appRoot: APP, exportRoot: join(SANDBOX, 'exports-default') });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        ctx.skip('port 5185 is in use on this machine right now, so the default bind could not be exercised');
        return;
      }
      throw e;
    }
    try {
      expect(s.addresses.map((a) => `${a.address}:${a.port}`).sort()).toEqual(['127.0.0.1:5185', '::1:5185']);
      expect(s.url).toBe('http://127.0.0.1:5185/');
      expect(s.token).toMatch(/^[0-9a-f]{64}$/);
      expect((await raw(5185, { path: '/' })).status).toBe(200);
      expect((await raw(5185, { path: '/', address: '::1' })).status).toBe(200);
      // A second studio on the same port is refused rather than moved to another address.
      await expect(startStudioServer({ appRoot: APP, exportRoot: join(SANDBOX, 'exports-default') })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      await s.close();
    }
  });

  it('makes a fresh random token per session', async () => {
    const a = await startStudioServer({ port: 0, appRoot: APP, exportRoot: EXPORTS });
    const b = await startStudioServer({ port: 0, appRoot: APP, exportRoot: EXPORTS });
    try {
      expect(a.token).toMatch(/^[0-9a-f]{64}$/);
      expect(b.token).toMatch(/^[0-9a-f]{64}$/);
      expect(a.token).not.toBe(b.token);
    } finally {
      await a.close();
      await b.close();
    }
  });

  it('refuses an export root outside the worktree, and the worktree root itself', async () => {
    await expect(startStudioServer({ port: 0, appRoot: APP, exportRoot: join(SANDBOX, '..', '..', '..', '..', '..', 'cf-outside') })).rejects.toThrow(/must be a directory inside/);
    await expect(startStudioServer({ port: 0, appRoot: APP, exportRoot: SANDBOX, containRoot: SANDBOX })).rejects.toThrow(/must be a directory inside/);
    await expect(startStudioServer({ port: 0, appRoot: APP, exportRoot: EXPORTS, token: 'short' })).rejects.toThrow(/token/);
  });
});

describe('response headers', () => {
  it('sends Cache-Control: no-store and a same-origin CSP on every kind of response', async () => {
    const cases: RawRequest[] = [
      { path: '/' },
      { path: '/assets/app.js' },
      { path: '/api/session' },
      { path: '/api/exports' },
      { path: '/nope.js' },
      { path: '/api/nope' },
      { path: '/vendor/mediapipe/vision_bundle.mjs' },
      { path: '/', headers: { host: 'evil.example' } },
      { path: '/../secret.txt' },
      { method: 'DELETE', path: '/' },
      { method: 'POST', path: '/api/export', body: '{}', headers: { 'content-type': 'application/json' } },
      { method: 'HEAD', path: '/' },
    ];
    for (const c of cases) {
      const r = await raw(port, c);
      const label = `${c.method ?? 'GET'} ${c.path} -> ${r.status}`;
      expect(r.status, label).toBeGreaterThan(0);
      expect(r.headers['cache-control'], label).toBe('no-store');
      expect(r.headers['content-security-policy'], label).toContain("default-src 'self'");
      expect(r.headers['content-security-policy'], label).toContain("connect-src 'self'");
      expect(r.headers['x-content-type-options'], label).toBe('nosniff');
      expect(r.headers['access-control-allow-origin'], label).toBeUndefined();
    }
  });

  it('answers a CORS preflight with no permission at all', async () => {
    const r = await raw(port, { method: 'OPTIONS', path: '/api/export', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': TOKEN_HEADER } });
    expect(r.status).toBe(403);
    expect(Object.keys(r.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
    const same = await raw(port, { method: 'OPTIONS', path: '/api/export' });
    expect(same.status).toBe(405);
  });
});

describe('Host validation (DNS rebinding)', () => {
  const forged = [
    'evil.example',
    `evil.example:${0}`,
    '127.0.0.1',
    'localhost',
    '127.0.0.1:1',
    'localhost.evil.example:PORT',
    '127.0.0.1.evil.example:PORT',
    'evil.example:PORT',
    '[::ffff:127.0.0.1]:PORT',
    '0.0.0.0:PORT',
    '127.0.0.1:PORT.evil.example',
    '127.0.0.1:PORT@evil.example',
    '',
  ];
  it('refuses every forged Host on a read, and never reveals the token', async () => {
    for (const h of forged) {
      const host = h.replace('PORT', String(port));
      for (const path of ['/', '/api/session', '/inside.txt']) {
        const r = await raw(port, { path, headers: { host } });
        expect([400, 403], `Host: ${host} ${path} -> ${r.status}`).toContain(r.status);
        expect(r.text).not.toContain(TOKEN);
        expect(r.text).not.toContain(INSIDE);
      }
    }
  });

  it('refuses a missing or a duplicated Host header', async () => {
    const none = await raw(port, { path: '/api/session', headers: { host: null } });
    expect([400, 403]).toContain(none.status);
    expect(none.text).not.toContain(TOKEN);
    const http10 = await raw(port, { path: '/api/session', headers: { host: null }, version: '1.0' });
    expect([400, 403]).toContain(http10.status);
    expect(http10.text).not.toContain(TOKEN);
    const twice = await raw(port, { path: '/api/session', rawHeaderLines: ['Host: evil.example'] });
    expect([400, 403]).toContain(twice.status);
    expect(twice.text).not.toContain(TOKEN);
  });

  it('refuses a forged Host on a write even with the right token', async () => {
    const before = tree(SANDBOX);
    const r = await write('/api/export', exportBody(), { host: `evil.example:${port}` });
    expect(r.status).toBe(403);
    expect(r.text).toMatch(/Host/);
    expect(tree(SANDBOX)).toEqual(before);
  });

  it('accepts the three loopback names with the bound port', async () => {
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`, `[::1]:${port}`]) {
      const r = await raw(port, { path: '/api/session', headers: { host } });
      expect(r.status, host).toBe(200);
      expect(JSON.parse(r.text).token).toBe(TOKEN);
    }
  });
});

describe('Origin validation', () => {
  const foreign = ['https://evil.example', 'http://evil.example:PORT', 'null', 'http://127.0.0.1', 'http://127.0.0.1:1', 'https://127.0.0.1:PORT', 'http://localhost.evil.example:PORT', 'file://', 'http://127.0.0.1:PORT.evil.example'];
  it('refuses a foreign Origin on reads and writes', async () => {
    const before = tree(SANDBOX);
    for (const o of foreign) {
      const origin = o.replace('PORT', String(port));
      const get = await raw(port, { path: '/api/session', headers: { origin } });
      expect(get.status, `GET with Origin: ${origin}`).toBe(403);
      expect(get.text).not.toContain(TOKEN);
      const post = await write('/api/export', exportBody(), { origin });
      expect(post.status, `POST with Origin: ${origin}`).toBe(403);
      expect(post.text).toMatch(/Origin/);
    }
    expect(tree(SANDBOX)).toEqual(before);
  });

  it('refuses requests the browser marks as cross-site or same-site', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const r = await raw(port, { path: '/api/session', headers: { 'sec-fetch-site': site, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } });
      expect(r.status, site).toBe(403);
      expect(r.text).not.toContain(TOKEN);
      // even dressed up as a top-level navigation, the API stays closed
      const nav = await raw(port, { path: '/api/session', headers: { 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
      expect(nav.status, `${site} navigate`).toBe(403);
      const script = await raw(port, { path: '/assets/app.js', headers: { 'sec-fetch-site': site, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' } });
      expect(script.status, `${site} script`).toBe(403);
    }
    // A link from another page may open the shell, which holds no secret.
    const shell = await raw(port, { path: '/', headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
    expect(shell.status).toBe(200);
    expect(shell.text).not.toContain(TOKEN);
  });

  it('accepts its own origins', async () => {
    for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`]) {
      const r = await raw(port, { path: '/api/session', headers: { origin, 'sec-fetch-site': 'same-origin' } });
      expect(r.status, origin).toBe(200);
    }
  });
});

describe('session token on every disk-write endpoint', () => {
  const endpoints = ['/api/export', '/api/gate', '/api/patches'];
  it('refuses a missing token (401) and a wrong token (403), and writes nothing', async () => {
    const before = tree(SANDBOX);
    for (const path of endpoints) {
      const missing = await write(path, exportBody(), { [TOKEN_HEADER]: null });
      expect(missing.status, `${path} without a token`).toBe(401);
      const empty = await write(path, exportBody(), { [TOKEN_HEADER]: '' });
      expect(empty.status, `${path} with an empty token`).toBe(401);
      for (const bad of ['nope', TOKEN.slice(0, -1) + 'X', TOKEN + 'x', TOKEN.toUpperCase(), ` ${TOKEN}x`]) {
        const wrong = await write(path, exportBody(), { [TOKEN_HEADER]: bad });
        expect(wrong.status, `${path} with token ${bad.slice(0, 8)}`).toBe(403);
        expect(wrong.text).not.toContain(TOKEN);
      }
      // a token in the query string or a cookie is not a token
      const query = await write(`${path}?token=${TOKEN}`, exportBody(), { [TOKEN_HEADER]: null, cookie: `${TOKEN_HEADER}=${TOKEN}` });
      expect(query.status).toBe(401);
    }
    expect(tree(SANDBOX)).toEqual(before);
    expect(gateCalls).toEqual([]);
  });

  it('refuses a cross-site form POST at every layer', async () => {
    const before = tree(SANDBOX);
    const form = `dir=${encodeURIComponent(bundle.dir)}&files=x`;
    // 1. what a browser sends for <form method=post> on another site
    const browser = await raw(port, { method: 'POST', path: '/api/export', body: form, headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
    expect(browser.status).toBe(403);
    // 2. the same without the provenance headers: there is no token, forms cannot set one
    const bare = await raw(port, { method: 'POST', path: '/api/export', body: form, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(bare.status).toBe(401);
    // 3. even with a leaked token, a form encoding is not accepted (enctype text/plain can smuggle JSON)
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x', '']) {
      const r = await write('/api/export', exportBody(), { 'content-type': type || null });
      expect(r.status, `content-type "${type}"`).toBe(415);
    }
    // 4. a GET can never write
    const get = await raw(port, { path: `/api/export?dir=${bundle.dir}`, headers: { [TOKEN_HEADER]: TOKEN } });
    expect(get.status).toBe(404);
    expect(tree(SANDBOX)).toEqual(before);
  });

  it('refuses methods that are not GET, HEAD or POST', async () => {
    for (const method of ['PUT', 'DELETE', 'PATCH', 'TRACE']) {
      const r = await raw(port, { method, path: '/api/export', headers: { [TOKEN_HEADER]: TOKEN } });
      expect([400, 405], method).toContain(r.status);
    }
    // CONNECT (a proxy tunnel) is dropped or refused, never answered with a success
    const tunnel = await raw(port, { method: 'CONNECT', path: 'evil.example:443' }).catch(() => ({ status: 0 }));
    expect(tunnel.status === 0 || tunnel.status >= 400, `CONNECT -> ${tunnel.status}`).toBe(true);
  });
});

describe('path traversal and absolute paths', () => {
  const reads = [
    '/../secret.txt',
    '/../../secret.txt',
    '/assets/../../secret.txt',
    '/..%2fsecret.txt',
    '/%2e%2e/secret.txt',
    '/%2e%2e%2fsecret.txt',
    '/.%2e/secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..%5csecret.txt',
    '/assets/..%5c..%5csecret.txt',
    '/%252e%252e/secret.txt',
    '/..%c0%afsecret.txt',
    '/./../secret.txt',
    '/assets/%00/../../secret.txt',
    '/api/exports/../secret.txt',
    '/api/exports/../../secret.txt',
    '/api/exports/..%2f..%2fsecret.txt',
    '/api/exports/%2e%2e/secret.txt',
    '/api/exports/..%5csecret.txt',
    '/api/exports/....//secret.txt',
    '/vendor/mediapipe/../../secret.txt',
    '/vendor/mediapipe/..%2f..%2fsecret.txt',
    '//secret.txt',
  ];
  it('never serves a file outside its roots', async () => {
    // Control: the same request shape does read a file that is inside the root.
    const ok = await raw(port, { path: '/inside.txt' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe(INSIDE);
    for (const path of reads) {
      const r = await raw(port, { path });
      expect([400, 403, 404], `${path} -> ${r.status}`).toContain(r.status);
      expect(r.text, path).not.toContain(SECRET);
    }
  });

  it('never serves an absolute path', async () => {
    const abs = fileURLToPath(new URL('../package.json', import.meta.url)).replace(/\\/g, '/');
    const targets = [
      `/${abs}`,
      `/api/exports/${abs}`,
      `/api/exports/${encodeURIComponent(abs)}`,
      `/api/exports/${abs.replace(/\//g, '%5c')}`,
      '/C:/Windows/win.ini',
      '/api/exports/C:/Windows/win.ini',
      '/api/exports/C:%5cWindows%5cwin.ini',
      '/api/exports/%2fetc%2fpasswd',
      '/api/exports//etc/passwd',
      '/api/exports/%5c%5clocalhost%5cc$%5cWindows%5cwin.ini',
      '/api/exports/file:///C:/Windows/win.ini',
      '/api/exports/nul',
      '/api/exports/con.json',
      '/api/exports/a.json::$DATA',
    ];
    for (const path of targets) {
      const r = await raw(port, { path });
      expect([400, 403, 404], `${path} -> ${r.status}`).toContain(r.status);
      expect(r.text, path).not.toContain('@sakugra/studio-app');
      expect(r.text, path).not.toContain('[fonts]');
    }
    // absolute-form request targets are not proxied or resolved
    for (const path of ['http://evil.example/', `http://127.0.0.1:${port}/inside.txt`, 'file:///C:/Windows/win.ini', 'C:/Windows/win.ini', '*']) {
      const r = await raw(port, { path });
      expect([400, 403, 404], `${path} -> ${r.status}`).toContain(r.status);
      expect(r.text).not.toContain(INSIDE);
    }
  });

  it('refuses to write outside the export root, whatever the directory or file name says', async () => {
    const before = tree(SANDBOX);
    const dirs = ['../escape', '..', '.', '', 'a/../../b', '/abs', 'C:/x', 'C:', 'a\\b', '..\\x', 'capsule_man/walk/../../..', 'capsule_man//walk', 'capsule_man/walk/', '%2e%2e/x', 'Capsule_Man/walk', 'a/b/c/d', '_patches/x', 'nul/walk', 42, null, ['capsule_man', 'walk']];
    for (const dir of dirs) {
      const r = await write('/api/export', exportBody({ dir }));
      expect(r.status, `dir ${JSON.stringify(dir)}`).toBe(400);
    }
    const names = ['../x.png', '..\\x.png', '/abs.png', 'C:\\x.png', 'c:x.png', 'sub/x.png', 'x.exe', 'x.png.exe', '.htaccess', 'x.PNG', 'gate_report.json', 'x.json::$DATA', 'x .png', '', 'nul.json', 'con.png', 'com1.json'];
    for (const name of names) {
      const files = { ...b64(bundle.files), [name]: b64(bundle.files)['walk.png'] };
      const r = await write('/api/export', JSON.stringify({ dir: bundle.dir, files }));
      expect(r.status, `file ${JSON.stringify(name)}`).toBe(400);
    }
    // the gate and patch endpoints take the same directory rule
    for (const path of ['/api/gate', '/api/patches']) {
      for (const dir of ['../escape', '/abs', 'C:/x', 'a\\b']) {
        const r = await write(path, JSON.stringify({ dir, patches: [] }));
        expect(r.status, `${path} dir ${dir}`).toBe(400);
      }
    }
    expect(tree(SANDBOX)).toEqual(before);
    for (const stray of ['C:/x', 'C:/abs', 'C:/x.png', 'C:/abs.png', join(PKG, 'out', 'escape'), join(PKG, 'x.png')]) expect(existsSync(stray), stray).toBe(false);
    expect(gateCalls).toEqual([]);
  });

  it('confine() rejects every escape and follows no link out of the root', () => {
    const root = join(SANDBOX, 'confine-root');
    mkdirSync(join(root, 'real'), { recursive: true });
    mkdirSync(join(SANDBOX, 'confine-outside'), { recursive: true });
    writeFileSync(join(SANDBOX, 'confine-outside', 'x.json'), '{}');
    expect(confine(root, 'real/x.json')).toBe(join(root, 'real', 'x.json'));
    expect(confine(root, 'new_dir/deeper/x.json')).toBe(join(root, 'new_dir', 'deeper', 'x.json'));
    for (const rel of ['..', '../x', 'real/../../x', '/x', 'C:/x', 'C:x', 'real\\x', '', '.', 'real/./x', 'real//x', 'x\0y', '.git/config', 'a/.hidden', 'x.', 'nul', 'COM1.json', 'a b', 'a/b/c/d/e/f/g/h/i', 'x'.repeat(81)]) {
      expect(() => confine(root, rel), JSON.stringify(rel)).toThrow(PathError);
      expect(relPathProblems(rel).length, JSON.stringify(rel)).toBeGreaterThan(0);
    }
    expect(relPathProblems(7)).toEqual(['path must be a string']);
    // a junction inside the root that points outside it
    symlinkSync(join(SANDBOX, 'confine-outside'), join(root, 'link'), 'junction');
    expect(existsSync(join(root, 'link', 'x.json')), 'the junction must really resolve, or this test proves nothing').toBe(true);
    expect(() => confine(root, 'link/x.json')).toThrow(/link/);
    expect(() => confine(root, 'link/new.json')).toThrow(/link/);
    expect(() => decodeUrlPath('http://evil.example/')).toThrow(PathError);
    expect(() => decodeUrlPath('/%E0%A4%A')).toThrow(PathError);
    expect(() => decodeUrlPath('/%252e%252e/x')).toThrow(/double-encoded/);
    expect(decodeUrlPath('/a/b.png?x=1')).toBe('a/b.png');
    expect(exportDirProblems('capsule_man/walk')).toEqual([]);
    removeJunctionOrSymlink(join(root, 'link'));
  });

  it('does not follow a junction placed inside the export root over HTTP', async () => {
    mkdirSync(EXPORTS, { recursive: true });
    symlinkSync(SANDBOX, join(EXPORTS, 'leak'), 'junction');
    try {
      expect(readFileSync(join(EXPORTS, 'leak', 'secret.txt'), 'utf8')).toBe(SECRET);
      const r = await raw(port, { path: '/api/exports/leak/secret.txt' });
      expect(r.status).toBe(400);
      expect(r.text).not.toContain(SECRET);
    } finally {
      removeJunctionOrSymlink(join(EXPORTS, 'leak'));
    }
  });
});

describe('export, gate and patch endpoints with the right token', () => {
  it('writes a real export bundle, byte for byte, and reads it back', async () => {
    const r = await write('/api/export', exportBody({ verify: true }), { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin' });
    expect(r.status, r.text).toBe(200);
    const reply = JSON.parse(r.text);
    expect(reply.written).toEqual(bundle.hashes);
    expect(reply.node).toEqual({ checked: true, match: true, detail: '5 files identical' });
    const dir = join(EXPORTS, 'capsule_man', 'walk');
    expect(readdirSync(dir).sort()).toEqual(Object.keys(bundle.files).sort());
    for (const name of Object.keys(bundle.files)) expect(Buffer.compare(readFileSync(join(dir, name)), Buffer.from(bundle.files[name])), name).toBe(0);
    const back = await raw(port, { path: '/api/exports/capsule_man/walk/walk.png' });
    expect(back.status).toBe(200);
    expect(back.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(back.body, Buffer.from(bundle.files['walk.png']))).toBe(0);
    const list = JSON.parse((await raw(port, { path: '/api/exports' })).text);
    expect(list.exports).toEqual([{ dir: 'capsule_man/walk', files: Object.keys(bundle.files).sort(), gate: null }]);
  });

  it('refuses a bundle that is not a consistent export', async () => {
    const before = tree(SANDBOX);
    const files = b64(bundle.files);
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ['no manifest', { files: { 'walk.png': files['walk.png'] } }, /manifest.json is missing/],
      ['manifest not JSON', { files: { ...files, 'manifest.json': Buffer.from('{').toString('base64') } }, /not valid JSON/],
      ['manifest fails the schema', { files: { ...files, 'manifest.json': Buffer.from('{"schema_version":"2.0.0"}').toString('base64') } }, /manifest.json: /],
      ['sheet does not match the manifest hash', { files: { ...files, 'walk.png': files['walk_e.png'] } }, /hash does not match/],
      ['sheet missing', { files: Object.fromEntries(Object.entries(files).filter(([n]) => n !== 'walk_n.png')) }, /was not sent/],
      ['not a PNG', { files: { ...files, 'walk.png': Buffer.from('MZ not a png').toString('base64') } }, /is not a PNG/],
      ['not base64', { files: { ...files, 'walk.png': '<script>' } }, /is not base64/],
      ['wrong directory for this manifest', { dir: 'capsule_man/run' }, /dir must be capsule_man\/walk/],
      ['files is an array', { files: [1] }, /files must be an object/],
      ['too many files', { files: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`f${i}.json`, 'e30='])) }, /1 to 16 entries/],
    ];
    for (const [label, over, message] of cases) {
      const r = await write('/api/export', exportBody(over));
      expect(r.status, label).toBe(400);
      expect(JSON.parse(r.text).error, label).toMatch(message);
    }
    expect((await write('/api/export', '{not json')).status).toBe(400);
    expect((await write('/api/export', '"a string"')).status).toBe(400);
    expect(tree(SANDBOX)).toEqual(before);
  });

  it('reports honestly when a fresh Node run does not reproduce the bytes', async () => {
    const s = await startStudioServer({ port: 0, appRoot: APP, exportRoot: join(SANDBOX, 'exports-mismatch'), token: TOKEN, hashRecipe: async () => ({ ...bundle.hashes, 'walk.png': '0'.repeat(64) }) });
    try {
      const r = await raw(s.port, { method: 'POST', path: '/api/export', body: exportBody({ verify: true }), headers: { 'content-type': 'application/json', [TOKEN_HEADER]: TOKEN } });
      expect(JSON.parse(r.text).node).toEqual({ checked: true, match: false, detail: 'differs: walk.png' });
      const plain = await raw(s.port, { method: 'POST', path: '/api/export', body: exportBody(), headers: { 'content-type': 'application/json', [TOKEN_HEADER]: TOKEN } });
      expect(JSON.parse(plain.text).node.checked).toBe(false);
    } finally {
      await s.close();
    }
  });

  it('runs the gate on an export, one run at a time, and a re-export drops the stale report', async () => {
    gateCalls = [];
    let release: () => void = () => {};
    gateGate = new Promise((d) => (release = d));
    const first = write('/api/gate', JSON.stringify({ dir: 'capsule_man/walk' }));
    while (gateCalls.length === 0) await new Promise((d) => setTimeout(d, 5));
    const busy = await write('/api/gate', JSON.stringify({ dir: 'capsule_man/walk' }));
    expect(busy.status).toBe(409);
    release();
    gateGate = null;
    const done = await first;
    expect(done.status).toBe(200);
    const reply = JSON.parse(done.text);
    expect(reply.ok).toBe(true);
    expect(reply.browser_leg).toBe(false);
    expect(reply.report.gates.map((g: { status: string }) => g.status)).toEqual(['pass', 'skip', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(gateCalls).toEqual([{ dirs: [join(EXPORTS, 'capsule_man', 'walk')], browser: false }]);
    const report = await raw(port, { path: '/api/exports/capsule_man/walk/gate_report.json' });
    expect(report.status).toBe(200);
    expect(JSON.parse((await raw(port, { path: '/api/exports' })).text).exports[0].gate).toEqual({ pass: true, status: ['pass', 'skip', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass'] });
    expect((await write('/api/gate', JSON.stringify({ dir: 'capsule_man/nothing_here' }))).status).toBe(404);
    // new bytes, old verdict: the report must go
    expect((await write('/api/export', exportBody())).status).toBe(200);
    expect((await raw(port, { path: '/api/exports/capsule_man/walk/gate_report.json' })).status).toBe(404);
  });

  it('saves validated PixelPatch lists outside the export directory', async () => {
    const patch = { geometry_hash: bundle.manifest.frame_scene_sha256[0], clip_id: 'walk', dir: 's', frame: 0, edits: [{ x: 40, y: 30, index: 3 }] };
    const ok = await write('/api/patches', JSON.stringify({ dir: 'capsule_man/walk', patches: [patch] }));
    expect(ok.status, ok.text).toBe(200);
    expect(JSON.parse(ok.text)).toMatchObject({ ok: true, path: '_patches/capsule_man/walk.patches.json', count: 1 });
    expect(JSON.parse(readFileSync(join(EXPORTS, '_patches', 'capsule_man', 'walk.patches.json'), 'utf8'))).toEqual([patch]);
    expect(readdirSync(join(EXPORTS, 'capsule_man', 'walk')).sort()).toEqual(Object.keys(bundle.files).sort());
    const bad = await write('/api/patches', JSON.stringify({ dir: 'capsule_man/walk', patches: [{ ...patch, geometry_hash: 'nope' }] }));
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.text).error).toMatch(/patches\[0\]/);
    expect((await write('/api/patches', JSON.stringify({ dir: 'capsule_man/walk', patches: 'x' }))).status).toBe(400);
  });

  it('refuses a body over the size limit', async () => {
    const s = await startStudioServer({ port: 0, appRoot: APP, exportRoot: join(SANDBOX, 'exports-small'), token: TOKEN, maxBodyBytes: 1024 });
    try {
      const headers = { 'content-type': 'application/json', [TOKEN_HEADER]: TOKEN };
      const declared = await raw(s.port, { method: 'POST', path: '/api/export', body: exportBody(), headers });
      expect(declared.status).toBe(413);
      // a chunked body declares no length up front and is cut off at the same limit
      const chunked = await raw(s.port, { method: 'POST', path: '/api/export', body: `1000\r\n${'x'.repeat(4096)}\r\n0\r\n\r\n`, headers: { ...headers, 'content-length': null, 'transfer-encoding': 'chunked' } });
      expect(chunked.status).toBe(413);
      expect(existsSync(join(SANDBOX, 'exports-small'))).toBe(false);
    } finally {
      await s.close();
    }
  });
});

describe('no outbound traffic', () => {
  it('the server sources hold no network client, and the CSP forbids any foreign host', () => {
    const dir = join(PKG, 'src', 'server');
    const client = /\bfetch\s*\(|node:https|node:http2|node:dgram|node:dns|node:tls|\bconnect\s*\(|\.request\s*\(|WebSocket|XMLHttpRequest|sendBeacon|https?:\/\/(?!127\.0\.0\.1|localhost|\[::1\]|\$\{)/;
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), 'utf8');
      const hit = client.exec(text);
      expect(hit, `${f}: ${hit?.[0]}`).toBeNull();
    }
    // the scan can fail: the same pattern catches a planted client
    expect(client.test("await fetch('https://example.com/ping')")).toBe(true);
    expect(client.test("import { request } from 'node:https'")).toBe(true);
  });
});
