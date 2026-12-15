/**
 * Mesh import after the `portal*` retirement (W1-H):
 *  1) `sakugra_import_mesh` (`meshImportMcp.ts`: .obj text, binary .glb, vault presets, confined paths) with verifiable Zero-AI receipts.
 *  2) `sakugra_compose_portal_scene` stays purged; the loopback `api/portal/*` routes are gone (404).
 *  3) Vault mesh resolver cache, showcase audio doc, and the `portal_cascade` monitor scene stays purged.
 *  4) Playwright: Portals tab retired, .obj/.glb drop into the Persistent Asset Bin, 0 "Sakugra".
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CinemaSceneDoc, decodePng, sha256Hex, validate } from '@sakugra/contracts';
import { CAST_IDS, CAST_PRESETS, exportGlb } from '@sakugra/rig-core';
import { MIRRORED_TOOLS, SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool } from '../src/mcpPluginServer.ts';
import { MONITOR_SCENES, renderMonitorFrame } from '../src/monitorScenes.ts';
import { buildShowcaseAudioDoc, resolveVaultMesh } from '../src/meshImportMcp.ts';
import { startStudioServer, type StudioServer } from '../src/server/server.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-portals-${process.pid}`);
const EXPORTS = join(SANDBOX, 'exports');
const CTX = { exportRoot: EXPORTS, sessionFile: join(SANDBOX, 'no-session.json') };

/** Unit cube: 8 vertices, 12 triangles. */
const CUBE_OBJ = [
  'o cube',
  ...[[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((v) => `v ${v.join(' ')}`),
  ...[[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]].map((f) => `f ${f.join(' ')}`),
  '',
].join('\n');

const call = async (name: string, args: Record<string, unknown>): Promise<Any> => {
  const r = await callSakugraPluginTool(name, args, CTX);
  return { ...r, s: r.structured as Any, png: r.content.find((c) => c.type === 'image')?.data as string | undefined };
};

beforeAll(() => {
  process.env.SAKUGRA_MCP_MIRROR = '0';
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(EXPORTS, { recursive: true });
  writeFileSync(join(SANDBOX, 'cube.obj'), CUBE_OBJ);
});

afterAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe('sakugra_import_mesh', () => {
  it('advertises sakugra_import_mesh while keeping sakugra_compose_portal_scene purged', () => {
    const names = SAKUGRA_PLUGIN_TOOLS.map((t) => t.name);
    expect(names).toContain('sakugra_import_mesh');
    expect(MIRRORED_TOOLS.has('sakugra_import_mesh')).toBe(true);
    expect(names).not.toContain('sakugra_compose_portal_scene');
    expect(MIRRORED_TOOLS.has('sakugra_compose_portal_scene')).toBe(false);
    for (const t of SAKUGRA_PLUGIN_TOOLS.filter((x) => x.name.includes('mesh'))) expect(t.description).not.toMatch(/sakugra/i);
  });

  it('imports raw .obj text with a verifiable 720x280 turntable contact sheet', async () => {
    const r = await call('sakugra_import_mesh', { objText: CUBE_OBJ, shading: 'flat' });
    expect(r.isError).toBeFalsy();
    expect(r.s).toMatchObject({ ok: true, format: 'obj', triangleCount: 12, shading: 'flat' });
    expect(r.s.vertexCount).toBeGreaterThanOrEqual(8);
    expect(r.s.bounds.span).toBeCloseTo(2, 5);
    const png = new Uint8Array(Buffer.from(r.png, 'base64'));
    expect([decodePng(png).width, decodePng(png).height]).toEqual([720, 280]);
    expect(sha256Hex(png)).toBe(r.s.sha256);
    expect(r.s.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    const v = await call('sakugra_verify_provenance', { receipt: r.s.receipt, pngBase64: r.png });
    expect(v.s).toMatchObject({ ok: true, bytes_checked: true });
  });

  it('imports a binary .glb (exportGlb bytes as base64) and vaulted peony_bouquet while rejecting purged presets', async () => {
    const glb = await call('sakugra_import_mesh', { glbBase64: Buffer.from(exportGlb(CAST_PRESETS[CAST_IDS[0]]())).toString('base64') });
    expect(glb.s).toMatchObject({ ok: true, format: 'glb' });
    expect(glb.s.triangleCount).toBeGreaterThan(200);
    expect((await call('sakugra_verify_provenance', { receipt: glb.s.receipt, pngBase64: glb.png })).s.ok).toBe(true);

    const peony = await call('sakugra_import_mesh', { vaultPreset: 'peony_bouquet', outRelPath: 'meshes/peony_bouquet.png' });
    expect(peony.s).toMatchObject({ ok: true, name: 'peony_bouquet', triangleCount: 28848 });
    expect(peony.s.saved_path).toBe(join(EXPORTS, 'meshes', 'peony_bouquet.png'));
    expect(sha256Hex(new Uint8Array(readFileSync(peony.s.saved_path)))).toBe(peony.s.sha256);
    expect((await call('sakugra_verify_provenance', { receipt: peony.s.receipt, pngBase64: peony.png })).s.ok).toBe(true);
    for (const purged of ['winged_victory_statue', 'zeus_helix_bust']) expect((await call('sakugra_import_mesh', { vaultPreset: purged })).s.ok).toBe(false);
  });

  it('confines meshRelPath inside the repository and rejects ambiguous sources', async () => {
    const rel = `packages/studio-app/out/test-portals-${process.pid}/cube.obj`;
    expect((await call('sakugra_import_mesh', { meshRelPath: rel })).s).toMatchObject({ ok: true, triangleCount: 12 });
    expect((await call('sakugra_import_mesh', { meshRelPath: '../../etc/passwd.obj' })).isError).toBe(true);
    expect((await call('sakugra_import_mesh', { objText: CUBE_OBJ, vaultPreset: 'peony_bouquet' })).s.error).toMatch(/one mesh source/);
    expect((await call('sakugra_import_mesh', { objText: CUBE_OBJ, outRelPath: '../x.png' })).isError).toBe(true);
  });
});

describe('sakugra_compose_portal_scene purge', () => {
  it('rejects sakugra_compose_portal_scene calls cleanly', async () => {
    const r = await call('sakugra_compose_portal_scene', { width: 240, height: 420, fps: 30, durationSec: 1.2, slug: 'hero-only', pushToStudio: false });
    expect(r.isError).toBe(true);
    expect(r.s.ok).toBe(false);
  });
});

describe('vault mesh resolver, showcase audio doc and monitor starter scene', () => {
  it('resolves vaulted peony_bouquet (cached per shading) and rejects purged presets', () => {
    const a = resolveVaultMesh('peony_bouquet');
    expect(resolveVaultMesh('peony_bouquet', 'smooth')).toBe(a);
    expect(resolveVaultMesh('peony_bouquet', 'flat')).not.toBe(a);
    expect(a.triangleCount).toBe(28848);
    expect(a.bounds.span).toBeCloseTo(2, 5);
    expect(() => resolveVaultMesh('zeus_helix_bust')).toThrow(/unknown vault mesh/);
  });

  it('builds a schema-valid S0-S5 showcase cue doc with the snap at 72%', () => {
    const doc = buildShowcaseAudioDoc({ slug: 'w1h-audio', width: 540, height: 960, fps: 60, durationSec: 6 });
    expect(validate(CinemaSceneDoc, doc)).toEqual([]);
    expect(doc.aspect).toBe('9:16');
    expect(doc.foleyCues.find((c) => c.id === 'p_hit_snap')?.startSec).toBeCloseTo(4.32, 3);
  });

  it('purges portal_cascade from MONITOR_SCENES while keeping founder_bust sculpt deterministic', () => {
    expect(MONITOR_SCENES.map((s) => s.id)).not.toContain('portal_cascade');
    expect(MONITOR_SCENES.map((s) => s.id)).toContain('founder_bust');
    const req = { scene: 'founder_bust', cartridge: 'spark_contour_mythic', frame: 5, lightAz: -40, yawDeg: 0 };
    const f = renderMonitorFrame(req);
    expect([f.w, f.h, f.frames]).toEqual([480, 270, 48]);
    expect(renderMonitorFrame(req).sha256).toBe(f.sha256);
    expect(renderMonitorFrame({ ...req, yawDeg: 30 }).sha256).not.toBe(f.sha256);
  });
});

describe('retired loopback api/portal routes', () => {
  let server: StudioServer;
  const APP = join(SANDBOX, 'app');

  beforeAll(async () => {
    mkdirSync(APP, { recursive: true });
    writeFileSync(join(APP, 'index.html'), '<!doctype html><title>Sakugra Atelier</title>');
    server = await startStudioServer({ port: 0, appRoot: APP, exportRoot: join(SANDBOX, 'server-exports'), sessionFile: null });
  });
  afterAll(async () => {
    await server?.close();
  });

  it('answers 404 for api/portal/apply and api/portal/render', async () => {
    for (const path of ['api/portal/apply', 'api/portal/render']) {
      const r = await globalThis.fetch(`${server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sakugra-token': server.token }, body: '{}' });
      expect(r.status, path).toBe(404);
    }
  });
});

describe.runIf(edgeInstalled())('Retired Portals tab & Persistent Asset Bin mesh drop E2E', () => {
  let s: Studio;

  beforeAll(async () => {
    s = await openStudio({ name: 'portals', viewport: { width: 1440, height: 900 } });
    await s.page.goto(s.server.url, { waitUntil: 'load' });
    await s.page.waitForFunction(() => (globalThis as Any).cfStudio?.app?.api?.connected === true, undefined, { timeout: 60000 });
  }, 180_000);
  afterAll(async () => {
    await s?.close();
  });

  it('retires Portals tab, drops .obj/.glb into Persistent Asset Bin, and previews in Look-Dev & Stage', async () => {
    const tabs = await s.page.locator('#tabs [role="tab"]').allTextContents();
    expect(tabs).toEqual(['1 · Live AI & Look-Dev', '2 · Rig, Head & Mocap', '3 · Stage & Cuts', '4 · Web & Export']);
    expect(await s.page.locator('[data-tab="portals"]').count()).toBe(0);
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.portals)).toBeUndefined();

    const bin = s.page.locator('[data-asset-bin]');
    expect(await bin.isVisible()).toBe(true);
    const glbBytes = Array.from(exportGlb(CAST_PRESETS[CAST_IDS[0]]()));
    const fileIn = bin.locator('input[type="file"]');
    if ((await fileIn.count()) > 0) {
      await fileIn.first().setInputFiles([
        { name: 'cube.obj', mimeType: 'text/plain', buffer: Buffer.from(CUBE_OBJ) },
        { name: 'hero.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from(glbBytes) },
      ]);
    } else {
      await s.page.evaluate(
        ([objText, glb]) => {
          const target = document.querySelector('[data-asset-bin]')!;
          const dt = new DataTransfer();
          dt.items.add(new File([objText], 'cube.obj', { type: 'text/plain' }));
          dt.items.add(new File([new Uint8Array(glb)], 'hero.glb', { type: 'model/gltf-binary' }));
          target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        },
        [CUBE_OBJ, glbBytes] as const,
      );
    }

    await s.page.waitForFunction(
      () => {
        const list = (globalThis as Any).cfStudio.bin?.items?.() ?? [];
        const names = list.map((a: Any) => a.name);
        return names.includes('cube.obj') && names.includes('hero.glb');
      },
      undefined,
      { timeout: 15000 },
    );
    expect(await bin.textContent()).toContain('cube.obj');
    expect(await bin.textContent()).toContain('hero.glb');

    await s.page.evaluate(async () => {
      const studio = (globalThis as Any).cfStudio;
      const cube = studio.bin.items().find((a: Any) => a.name === 'cube.obj');
      studio.open('monitor');
      await studio.monitor.showBinAsset(cube);
      studio.open('stage');
    });
    expect(await s.page.evaluate(() => (globalThis as Any).cfStudio.workspace)).toBe('stage');
    expect(await s.page.evaluate(() => document.body.innerText)).not.toMatch(/sakugra/i);
    expect(s.blocked).toEqual([]);
    expect(s.pageErrors).toEqual([]);
  }, 180_000);
});
