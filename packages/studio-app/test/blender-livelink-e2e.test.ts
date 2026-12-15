/**
 * W1-A: Blender 5.3 live-link end to end against the real loopback Studio server.
 *  - headless Blender pushes the canonical payload with NO --token (auto GET /api/session)
 *  - legacy `{ glbBase64, scene }` body still lands, unauthenticated push is refused
 *  - installBlenderAddon copies the add-on into a tmp configHome
 *  - quantized web rig module stays < 25 KB and round-trips within quantization bounds
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { buildSyntheticSkinnedGlbWarrior, parseRiggedGlb } from '@sakugra/rig-core';
import { BLENDER_ADDON_SOURCE, installBlenderAddon } from '../src/server/installBlenderAddon.ts';
import { APP_DIR, REPO_ROOT } from '../src/server/proc.ts';
import { SAKUGRA_TOKEN_HEADER, startStudioServer } from '../src/server/server.ts';
import { exportQuantizedWebRigModule } from '../src/webExport/quantizedWebRigExporter.ts';

type AnyRecord = Record<string, unknown>;
const TMP_ROOT = join(REPO_ROOT, '.tools', 'tmp');

function blenderEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONHOME: '/usr', PATH: `/usr/bin:/bin${process.env.PATH ? `:${process.env.PATH}` : ''}` };
  delete env.SAKUGRA_STUDIO_TOKEN; // prove the bridge fetches the token itself
  return env;
}

const HAS_BLENDER = (() => {
  const probe = spawnSync('blender', ['--version'], { env: blenderEnv(), encoding: 'utf8', timeout: 10_000 });
  return probe.status === 0 && /Blender\s+5\./i.test(probe.stdout ?? '');
})();

function runBlender(args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn('blender', args, { env: blenderEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', fail);
    child.on('close', (status) => done({ status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
  });
}

function postJson(port: number, path: string, body: unknown, token?: string): Promise<{ status: number; body: AnyRecord }> {
  return new Promise((done, fail) => {
    const payload = JSON.stringify(body);
    const req = httpRequest(
      {
        method: 'POST', host: '127.0.0.1', port, path,
        headers: { Host: `127.0.0.1:${port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...(token ? { [SAKUGRA_TOKEN_HEADER]: token } : {}) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as AnyRecord }));
      },
    );
    req.on('error', fail);
    req.end(payload);
  });
}

/** Open the SSE stream; `ready` resolves once connected, `next` resolves with the first matching message. */
function listenSse(port: number, token: string, type: string): { ready: Promise<void>; next: Promise<AnyRecord>; close: () => void } {
  let close = (): void => {};
  let markReady = (): void => {};
  const ready = new Promise<void>((r) => { markReady = r; });
  const next = new Promise<AnyRecord>((done, fail) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: `/api/events?token=${encodeURIComponent(token)}`, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      if (res.statusCode !== 200) return fail(new Error(`SSE status ${res.statusCode}`));
      markReady();
      let buf = '';
      res.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let cut: number;
        while ((cut = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, cut); buf = buf.slice(cut + 2);
          if (!frame.startsWith('data: ')) continue;
          const msg = JSON.parse(frame.slice(6)) as AnyRecord;
          if (msg.type === type) { req.destroy(); return done(msg); }
        }
      });
    });
    req.on('error', (e) => fail(e));
    req.end();
    close = () => req.destroy();
  });
  next.catch(() => {});
  return { ready, next, close };
}

async function importModule(code: string, file: string): Promise<{ meta: AnyRecord; decode: () => AnyRecord }> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const path = join(TMP_ROOT, file);
  writeFileSync(path, code, 'utf8');
  try {
    return (await import(/* @vite-ignore */ pathToFileURL(path).href)) as { meta: AnyRecord; decode: () => AnyRecord };
  } finally {
    rmSync(path, { force: true });
  }
}

async function expectWebRigRoundtrip(glb: Uint8Array, name: string): Promise<number> {
  const camera = { position: [0, 1.15, 3.5] as [number, number, number], target: [0, 0.95, 0] as [number, number, number], fov: 22.9 };
  const a = exportQuantizedWebRigModule(glb, { name, camera });
  const b = exportQuantizedWebRigModule(glb, { name, camera });
  expect(a.code).toBe(b.code); // deterministic
  expect(a.bytes).toBeLessThan(25_000);
  expect(Buffer.byteLength(a.code, 'utf8')).toBe(a.bytes);
  expect(a.sourceSha256).toBe(sha256Hex(glb));
  expect(a.ai_generated_pixels).toBe(0);

  const src = parseRiggedGlb(glb).mesh;
  const mod = await importModule(a.code, `${name}_${process.pid}.web-rig.mjs`);
  expect(mod.meta.ai_generated_pixels).toBe(0);
  expect(mod.meta.sourceSha256).toBe(a.sourceSha256);
  const d = mod.decode() as { positions: Float32Array; normals: Float32Array; indices: Uint32Array; joints: Uint8Array; weights: Float32Array; camera: unknown };
  expect(d.camera).toEqual(camera);
  expect(Array.from(d.indices)).toEqual(Array.from(src.indices));
  expect(Array.from(d.joints)).toEqual(Array.from(src.joints0));
  const [mn, mx] = [mod.meta.aabbMin as number[], mod.meta.aabbMax as number[]];
  for (let i = 0; i < src.vertexCount * 3; i++) {
    expect(Math.abs(d.positions[i] - src.positions[i])).toBeLessThanOrEqual((mx[i % 3] - mn[i % 3]) / 65535 + 1e-6);
  }
  for (let v = 0; v < src.vertexCount; v++) {
    const dot = d.normals[v * 3] * src.normals[v * 3] + d.normals[v * 3 + 1] * src.normals[v * 3 + 1] + d.normals[v * 3 + 2] * src.normals[v * 3 + 2];
    expect(dot).toBeGreaterThan(0.998);
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      expect(Math.abs(d.weights[v * 4 + k] - src.weights0[v * 4 + k])).toBeLessThanOrEqual(2 / 255 + 1e-6);
      sum += d.weights[v * 4 + k];
    }
    expect(sum).toBeCloseTo(1, 5);
  }
  return a.bytes;
}

describe('W1-A Blender 5.3 live-link bridge end to end', () => {
  it('accepts canonical dataBase64 and legacy { glbBase64, scene } pushes, and refuses tokenless pushes', async () => {
    const exportRoot = join(TMP_ROOT, `w1a_legacy_${process.pid}`);
    mkdirSync(exportRoot, { recursive: true });
    const server = await startStudioServer({ port: 0, appRoot: APP_DIR, exportRoot });
    try {
      const glbBase64 = Buffer.from(buildSyntheticSkinnedGlbWarrior()).toString('base64');
      const legacy = { schema: 'sakugra-blender-bridge/1.0', glbBase64, scene: { glb_path: '/tmp/x/Legacy Hero.glb', blender_version: '5.3.0' }, ai_generated_pixels: 0 };

      expect((await postJson(server.port, '/api/bridge/push', legacy)).status).toBe(401);

      const sse = listenSse(server.port, server.token, 'blender_push');
      await sse.ready;
      const res = await postJson(server.port, '/api/bridge/push', legacy, server.token);
      expect(res.status).toBe(200);
      const asset = res.body.asset as AnyRecord;
      expect(asset).toMatchObject({ name: 'legacy_hero', format: 'glb', relPath: '_bridge/legacy_hero.glb', blenderVersion: '5.3.0', ai_generated_pixels: 0 });
      expect(existsSync(join(exportRoot, '_bridge', 'legacy_hero.glb'))).toBe(true);
      expect(((await sse.next).asset as AnyRecord).relPath).toBe('_bridge/legacy_hero.glb');

      const canonical = await postJson(server.port, '/api/bridge/push', {
        name: 'canon_hero', format: 'glb', dataBase64: glbBase64, blenderVersion: '5.3.0',
        camera: { position: [0, 1, 3], target: [0, 1, 0], fov: 30 }, light: { az: 40, el: 45 }, glbSha256: 'x', ai_generated_pixels: 0,
      }, server.token);
      expect(canonical.status).toBe(200);
      expect((canonical.body.status as AnyRecord).lastLight).toEqual({ az: 40, el: 45 });
      expect((await postJson(server.port, '/api/bridge/push', { glbBase64: 'not base64!' }, server.token)).status).toBe(400);
    } finally {
      await server.close();
      rmSync(exportRoot, { recursive: true, force: true });
    }
  });

  it.skipIf(!HAS_BLENDER)(
    'headless Blender 5.3 --demo-rig pushes to the real Studio with an auto-fetched session token',
    async () => {
      const exportRoot = join(TMP_ROOT, `w1a_blender_${process.pid}`);
      const scratch = mkdtempSync(join(tmpdir(), 'sakugra-w1a-'));
      mkdirSync(exportRoot, { recursive: true });
      const server = await startStudioServer({ port: 0, appRoot: APP_DIR, exportRoot });
      const sse = listenSse(server.port, server.token, 'blender_push');
      try {
        await sse.ready;
        const outGlb = join(scratch, 'demo_hero.glb');
        const run = await runBlender([
          '-b', '--factory-startup', '-P', BLENDER_ADDON_SOURCE, '--',
          '--demo-rig', '--export-glb', outGlb, '--push-url', `http://127.0.0.1:${server.port}/api/bridge/push`,
        ]);
        expect(run.stderr).not.toContain('SAKUGRA_BRIDGE_ERROR');
        expect(run.status).toBe(0);
        const line = run.stdout.split('\n').find((l) => l.startsWith('SAKUGRA_BRIDGE_RESULT: '));
        const summary = JSON.parse(line!.slice('SAKUGRA_BRIDGE_RESULT: '.length)) as AnyRecord;
        expect(summary).toMatchObject({ pushed: true, push_status: 200, ai_generated_pixels: 0 });

        const msg = await sse.next;
        const asset = msg.asset as AnyRecord;
        expect(asset).toMatchObject({ name: 'demo_hero', format: 'glb', relPath: '_bridge/demo_hero.glb', sha256: summary.glb_sha256, ai_generated_pixels: 0 });
        expect(String(asset.blenderVersion)).toMatch(/^5\.3/);
        const cam = asset.camera as { position: number[]; target: number[]; fov: number };
        expect(cam.position).toEqual([0, 1.15, 3.5]); // Blender (0,-3.5,1.15) in Y-up
        expect(cam.fov).toBeGreaterThan(10);
        expect(cam.fov).toBeLessThan(60);
        const light = asset.light as { az: number; el: number };
        expect(light.az).toBeGreaterThan(0);
        expect(light.el).toBeGreaterThan(0);

        const saved = readFileSync(join(exportRoot, '_bridge', 'demo_hero.glb'));
        expect(saved.equals(readFileSync(outGlb))).toBe(true);
        expect(await expectWebRigRoundtrip(new Uint8Array(saved), 'demo_hero')).toBeLessThan(25_000);
      } finally {
        sse.close();
        await server.close();
        rmSync(exportRoot, { recursive: true, force: true });
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it('installBlenderAddon copies the add-on into <configHome>/blender/5.3/scripts/addons', () => {
    const configHome = mkdtempSync(join(tmpdir(), 'sakugra-addon-'));
    // Distro-Blender env as in runBlender; HOME/XDG sandboxed so a regression can never touch the real ~/.config/blender.
    const env = { PATH: blenderEnv().PATH, PYTHONHOME: '/usr', HOME: configHome, XDG_CONFIG_HOME: join(configHome, 'xdg') };
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    try {
      Object.assign(process.env, env);
      const r = installBlenderAddon({ configHome, enablePref: HAS_BLENDER });
      expect(r.addonPath).toBe(join(configHome, 'blender', '5.3', 'scripts', 'addons', 'sakugra_blender_bridge.py'));
      expect(readFileSync(r.addonPath).equals(readFileSync(BLENDER_ADDON_SOURCE))).toBe(true);
      expect(r.sha256).toBe(sha256Hex(new Uint8Array(readFileSync(BLENDER_ADDON_SOURCE))));
      expect(r.enabled).toBe(HAS_BLENDER);
      expect(existsSync(join(configHome, 'xdg'))).toBe(false); // nothing fell back to the XDG default
      expect(() => installBlenderAddon({ configHome, blenderVersion: '../../etc' })).toThrow(/blenderVersion/);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(configHome, { recursive: true, force: true });
    }
  }, 60_000);

  it('quantized web rig module of the skinned warrior is < 25 KB and round-trips', async () => {
    expect(await expectWebRigRoundtrip(buildSyntheticSkinnedGlbWarrior(), 'warrior')).toBeLessThan(25_000);
  });
});
