/** Blender 5.3 co-work v2 loopback routes: live state, command queue, plates, preview, CSRF, backward compat. */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER, startStudioServer, type StudioServer } from '../src/server/server.ts';
import { raw } from './helpers/raw.ts';

const SANDBOX = join(fileURLToPath(new URL('..', import.meta.url)), 'out', `test-cowork-${process.pid}`);
const TOKEN = 'b'.repeat(31) + 'Z0123456789abcdefghijklmnopqrstuv';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('cowork-plate')]);
const PNG_B64 = PNG.toString('base64');
const PASSES = Object.fromEntries(['beauty', 'char_mask', 'char_normal', 'depth_mist', 'lineart'].map((k) => [k, PNG_B64]));

let server: StudioServer;
let port = 0;
const post = (path: string, body: unknown, token: string | null = TOKEN) =>
  raw(port, { method: 'POST', path, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(token ? { [TOKEN_HEADER]: token } : {}) } });
const get = (path: string) => raw(port, { path });
const json = (r: { text: string }) => JSON.parse(r.text) as Record<string, any>;
const cmd = (type: string, params?: unknown) => post('/api/bridge/command', { type, params });

beforeAll(async () => {
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(join(SANDBOX, 'app'), { recursive: true });
  server = await startStudioServer({ port: 0, appRoot: join(SANDBOX, 'app'), exportRoot: join(SANDBOX, 'exports'), vendorRoot: join(SANDBOX, 'nv'), token: TOKEN });
  port = server.port;
});
afterAll(async () => {
  await server.close();
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe('blender co-work v2', () => {
  it('keeps status() backward compatible and extends it', async () => {
    const s = json(await get('/api/bridge/status'));
    expect(s).toMatchObject({ ok: true, connected: false, pushCount: 0, lastCamera: null, lastLight: null, liveSyncEnabled: false, queuedCommands: 0, lastLiveAt: null, lastPlateAt: null });
  });

  it('keeps legacy push working', async () => {
    const r = await post('/api/bridge/push', { name: 'old', format: 'png', dataBase64: PNG_B64 });
    expect(r.status).toBe(200);
    expect(json(r).asset.relPath).toBe('_bridge/old.png');
  });

  it('accepts live state and reflects it in status', async () => {
    const r = await post('/api/bridge/live-state', {
      camera: { position: [1, 2, 3], target: [0, 0, 0], fov: 50 },
      lights: [{ az: 10, el: 20 }],
      frame: 24, fps: 24, selectedObjects: ['Hero'], poseBones: ['spine'], sceneHash: 'deadbeef01',
    });
    expect(r.status).toBe(200);
    const s = json(await get('/api/bridge/status'));
    expect(s).toMatchObject({ liveSyncEnabled: true, currentFrame: 24, fps: 24, activeObject: 'Hero', sceneHash: 'deadbeef01', connected: true });
    expect(s.lastLiveAt).toBeTruthy();
  });

  it('rejects malformed live state', async () => {
    for (const bad of [{ frame: -1 }, { frame: 1.5 }, { fps: 0 }, { sceneHash: 'XYZ' }, { selectedObjects: 'Hero' }, { camera: { position: [1], target: [0, 0, 0], fov: 50 } }]) {
      expect((await post('/api/bridge/live-state', bad)).status).toBe(400);
    }
  });

  it('queues allowlisted commands, polls and acks them', async () => {
    const goods: [string, unknown][] = [
      ['set_camera', { position: [0, 0, 5], target: [0, 0, 0], fov: 35 }],
      ['set_lights', { lights: [{ az: 0, el: 45 }] }],
      ['set_frame', { frame: 12 }],
      ['set_timeline_markers', { markers: [{ frame: 1, name: 'hit' }] }],
      ['import_audio_track', { relPath: '_bridge/track.wav' }],
      ['append_asset', { relPath: '_bridge/hero.glb' }],
      ['set_shading_mode', { mode: 'rendered' }],
      ['capture_viewport_plate', undefined],
    ];
    for (const [t, p] of goods) expect((await cmd(t, p)).status, t).toBe(200);
    const polled = json(await get('/api/bridge/commands?since=0'));
    expect(polled.commands.map((c: { type: string }) => c.type)).toEqual(goods.map(([t]) => t));
    expect(json(await get('/api/bridge/status')).queuedCommands).toBe(goods.length);
    const acked = json(await get(`/api/bridge/commands?since=${polled.commands[3].seq}`));
    expect(acked.commands).toHaveLength(goods.length - 4);
    expect(json(await get('/api/bridge/commands?since=999')).commands).toHaveLength(0);
  });

  it('rejects commands outside the allowlist and unsafe params', async () => {
    const bads: [string, unknown][] = [
      ['run_python', { code: 'import os' }],
      ['exec', {}],
      ['import_audio_track', { relPath: '../../etc/passwd.wav' }],
      ['import_audio_track', { relPath: '/etc/x.wav' }],
      ['append_asset', { relPath: 'C:\\x.glb' }],
      ['append_asset', { relPath: '_bridge/a.glb', code: 'x' }],
      ['append_asset', { relPath: '_bridge/a.py' }],
      ['set_shading_mode', { mode: 'exec' }],
      ['set_frame', { frame: 'x' }],
      ['capture_viewport_plate', { script: 'x' }],
    ];
    for (const [t, p] of bads) expect((await cmd(t, p)).status, `${t} ${JSON.stringify(p)}`).toBe(400);
    expect((await post('/api/bridge/command', 'nope')).status).toBe(400);
  });

  it('stores plates and serves the confined preview PNG', async () => {
    expect((await get('/api/bridge/preview.png')).status).toBe(404);
    const r = await post('/api/bridge/plate', { passes: PASSES, preview: PNG_B64 });
    expect(r.status).toBe(200);
    expect(json(r).previewRelPath).toBe('_bridge/preview.png');
    const p = await get('/api/bridge/preview.png');
    expect(p.status).toBe(200);
    expect(p.headers['content-type']).toBe('image/png');
    expect(p.body.equals(PNG)).toBe(true);
    expect(readFileSync(join(SANDBOX, 'exports', '_bridge', 'preview.png')).equals(PNG)).toBe(true);
    expect(json(await get('/api/bridge/status')).lastPlateAt).toBeTruthy();
  });

  it('rejects incomplete or non-PNG plates', async () => {
    const { lineart: _l, ...missing } = PASSES;
    expect((await post('/api/bridge/plate', { passes: missing })).status).toBe(400);
    expect((await post('/api/bridge/plate', { passes: { ...PASSES, beauty: Buffer.from('nope').toString('base64') } })).status).toBe(400);
    expect((await post('/api/bridge/plate', { passes: PASSES, preview: 'not base64!' })).status).toBe(400);
  });

  it('enforces the CSRF token on every new write route', async () => {
    for (const path of ['/api/bridge/live-state', '/api/bridge/command', '/api/bridge/plate']) {
      expect((await post(path, {}, null)).status, path).toBe(401);
      expect((await post(path, {}, 'wrong')).status, path).toBeGreaterThanOrEqual(401);
      expect((await post(path, {}, 'wrong')).status, path).toBeLessThanOrEqual(403);
    }
  });
});
