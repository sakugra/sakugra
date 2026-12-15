/**
 * Chat 3 Verification Suite:
 *  1) Portal purge + clean mesh import (`sakugra_import_mesh`)
 *  2) H.264 GPU encoder resolution (`h264_nvenc`, `h264_videotoolbox`, `auto` fallback)
 *  3) Auto-curating restraint law + `allowRawOverride` escape hatch + `critiqueCutIntention`
 *  4) 33-cartridge pack thumbnails (< 400 KB), "Base Tone" wording, and zero-legacy copy
 *  5) Real headless Blender 5.3 bridge roundtrip + loopback push + `sakugra_bake_glb_sprite`
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SAKUGRA_MCP_TOOLS } from '../src/mcp.ts';
import { MIRRORED_TOOLS, SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool } from '../src/mcpPluginServer.ts';
import { MESH_VAULT_PRESETS } from '../src/meshImportMcp.ts';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const STUDIO_PKG_DIR = resolve(TEST_DIR, '..');
const REPO_ROOT = resolve(STUDIO_PKG_DIR, '..', '..');
const BRIDGE_SCRIPT = join(REPO_ROOT, 'tools', 'blender-sakugra-bridge', 'sakugra_blender_bridge.py');

const SIMPLE_CUBE_OBJ = [
  'o unit_cube',
  'v -0.5 -0.5 -0.5',
  'v  0.5 -0.5 -0.5',
  'v  0.5  0.5 -0.5',
  'v -0.5  0.5 -0.5',
  'v -0.5 -0.5  0.5',
  'v  0.5 -0.5  0.5',
  'v  0.5  0.5  0.5',
  'v -0.5  0.5  0.5',
  'f 1 3 2',
  'f 1 4 3',
  'f 5 6 7',
  'f 5 7 8',
  'f 1 2 6',
  'f 1 6 5',
  'f 2 3 7',
  'f 2 7 6',
  'f 3 4 8',
  'f 3 8 7',
  'f 4 1 5',
  'f 4 5 8',
  '',
].join('\n');

type AnyRecord = Record<string, unknown>;

type ResolveH264EncoderFn = (
  requested?: string,
  opts?: { platform?: string; available?: ReadonlySet<string> },
) => { encoder: string; fallbackFrom?: string };

type BuildH264EncodeArgsFn = (
  encoder: string,
  opts?: Record<string, unknown>,
) => { codecArgs: readonly string[] };

type CritiqueCutIntentionFn = (input: Record<string, unknown>) => {
  intentional: boolean;
  trimmedParams: readonly string[];
  [key: string]: unknown;
};

async function loadEncoderModule(): Promise<{
  resolveH264Encoder: ResolveH264EncoderFn;
  buildH264EncodeArgs: BuildH264EncodeArgsFn;
}> {
  const candidates = [
    '@sakugra/contracts/node-host',
    '@sakugra/cinema-gpu/node',
    '../src/server/ffmpegRender.ts',
  ];
  for (const modPath of candidates) {
    const mod = (await import(modPath)) as AnyRecord;
    if (typeof mod.resolveH264Encoder === 'function' && typeof mod.buildH264EncodeArgs === 'function') {
      return {
        resolveH264Encoder: mod.resolveH264Encoder as ResolveH264EncoderFn,
        buildH264EncodeArgs: mod.buildH264EncodeArgs as BuildH264EncodeArgsFn,
      };
    }
  }
  throw new Error('resolveH264Encoder / buildH264EncodeArgs exports not found');
}

async function loadCritiqueCutIntention(): Promise<CritiqueCutIntentionFn> {
  const candidates = ['../src/coDirector.ts', '../src/director/index.ts', '../src/director/multimodalCritique.ts'];
  for (const modPath of candidates) {
    const mod = (await import(modPath)) as AnyRecord;
    if (typeof mod.critiqueCutIntention === 'function') {
      return mod.critiqueCutIntention as CritiqueCutIntentionFn;
    }
  }
  throw new Error('critiqueCutIntention export not found');
}

function blenderEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONHOME: '/usr',
    PATH: `/usr/bin:/bin${process.env.PATH ? `:${process.env.PATH}` : ''}`,
  };
}

function runBlenderAsync(args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('blender', args, { env: blenderEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', rejectPromise);
    child.on('close', (status) => {
      resolvePromise({
        status,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
  });
}

const HAS_BLENDER = (() => {
  const probe = spawnSync('blender', ['--version'], { env: blenderEnv(), encoding: 'utf8', timeout: 10_000 });
  return probe.status === 0 && /Blender\s+5\./i.test(probe.stdout ?? '');
})();

describe('Chat 3: MCP restraint law, GPU encoders & Blender 5.3 bridge', () => {
  describe('1. Portal purge & clean mesh import', () => {
    it('removes sakugra_compose_portal_scene from tool lists and live mirror while preserving sakugra_import_mesh', async () => {
      const names = SAKUGRA_PLUGIN_TOOLS.map((t) => t.name);
      expect(names).not.toContain('sakugra_compose_portal_scene');
      expect(names).toContain('sakugra_import_mesh');
      expect(MIRRORED_TOOLS.has('sakugra_compose_portal_scene')).toBe(false);

      const portalCall = await callSakugraPluginTool('sakugra_compose_portal_scene', {});
      expect(portalCall.isError).toBe(true);
    });

    it('purges legacy statue vault presets and imports inline OBJ with zero AI pixels', async () => {
      const vaultIds = MESH_VAULT_PRESETS.map((m) => m.id);
      expect(vaultIds).not.toContain('winged_victory_statue');
      expect(vaultIds).not.toContain('zeus_helix_bust');

      const rejectedPreset = await callSakugraPluginTool('sakugra_import_mesh', {
        vaultPreset: 'winged_victory_statue',
      });
      expect(rejectedPreset.isError).toBe(true);

      const imported = await callSakugraPluginTool('sakugra_import_mesh', { objText: SIMPLE_CUBE_OBJ });
      expect(imported.isError).not.toBe(true);
      const s = imported.structured as AnyRecord;
      const receipt = s.receipt as { zero_ai_attestation: { ai_generated_pixels: number } };
      expect(receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    });
  });

  describe('2. NVIDIA h264_nvenc, macOS h264_videotoolbox & auto encoder fallback', () => {
    it('exposes all H.264 encoders in cf_cinema_render schema and resolves fallback cleanly', async () => {
      const cinemaTool = SAKUGRA_MCP_TOOLS.find((t) => t.name === 'cf_cinema_render');
      expect(cinemaTool).toBeDefined();
      const props = (cinemaTool!.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties;
      expect(props.videoEncoder?.enum).toEqual([
        'auto',
        'libx264',
        'h264_nvenc',
        'h264_videotoolbox',
        'h264_amf',
        'h264_vaapi',
      ]);

      const { resolveH264Encoder, buildH264EncodeArgs } = await loadEncoderModule();
      expect(resolveH264Encoder('h264_nvenc', { available: new Set(['libx264']) })).toMatchObject({
        encoder: 'libx264',
        fallbackFrom: 'h264_nvenc',
      });
      expect(resolveH264Encoder('h264_videotoolbox', { available: new Set(['libx264']) })).toMatchObject({
        encoder: 'libx264',
        fallbackFrom: 'h264_videotoolbox',
      });
      expect(
        resolveH264Encoder('auto', { platform: 'linux', available: new Set(['libx264', 'h264_nvenc']) }).encoder,
      ).toBe('h264_nvenc');
      expect(
        resolveH264Encoder('auto', { platform: 'darwin', available: new Set(['libx264', 'h264_videotoolbox']) }).encoder,
      ).toBe('h264_videotoolbox');

      expect(buildH264EncodeArgs('h264_nvenc').codecArgs).toContain('h264_nvenc');
      expect(buildH264EncodeArgs('h264_videotoolbox').codecArgs).toContain('h264_videotoolbox');
    });
  });

  describe('3. Auto-curating restraint law & allowRawOverride escape hatch', () => {
    it('auto-trims overloaded T2 optics on sakugra_compose_poster unless allowRawOverride is true', async () => {
      const overloadedOptics = {
        flutedGlass: true,
        directionalSmear: true,
        halationBloom: true,
        domainWarp: true,
      };
      const curatedRes = await callSakugraPluginTool('sakugra_compose_poster', {
        cartridgeId: 'neoswiss_architectural_grid',
        subject: 'peony_bouquet',
        width: 256,
        height: 320,
        optics: overloadedOptics,
      });
      expect(curatedRes.isError).not.toBe(true);
      const cs = curatedRes.structured as AnyRecord;
      const cRestraint = (cs.restraint ?? cs) as AnyRecord;
      const cTrimmed = (cs.trimmedParams ?? cRestraint.trimmedParams) as string[];
      const cWhy = (cs.whyWeTrimmedThis ?? cRestraint.whyWeTrimmedThis) as string;
      const cLayers = cs.layers as string[];
      const opticPassNames = new Set(['flutedGlass', 'directionalSmear', 'halationBloom', 'domainWarp']);
      const activeOpticLayers = cLayers.filter((l) => opticPassNames.has(l) || [...opticPassNames].some((o) => l.includes(o)));

      expect(cs.curated ?? cRestraint.curated).toBe(true);
      expect(cTrimmed.length).toBeGreaterThanOrEqual(2);
      expect(Number(cRestraint.negativeSpacePct)).toBeGreaterThanOrEqual(22);
      expect(typeof cWhy).toBe('string');
      expect(cWhy.trim().length).toBeGreaterThan(0);
      expect(activeOpticLayers.length).toBeLessThanOrEqual(2);

      const rawRes = await callSakugraPluginTool('sakugra_compose_poster', {
        cartridgeId: 'neoswiss_architectural_grid',
        subject: 'peony_bouquet',
        width: 256,
        height: 320,
        optics: overloadedOptics,
        allowRawOverride: true,
      });
      expect(rawRes.isError).not.toBe(true);
      const rs = rawRes.structured as AnyRecord;
      const rRestraint = (rs.restraint ?? {}) as AnyRecord;
      expect(rs.curated ?? rRestraint.curated).toBe(false);
      expect(rRestraint.rawOverride).toBe(true);
      expect((rs.trimmedParams ?? rRestraint.trimmedParams) as string[]).toEqual([]);
    });

    it('auto-trims noisy FX pulses on sakugra_stage_apply unless allowRawOverride is true', async () => {
      const noisyPulses = [
        { param: 'xeroxAmount', source: 'sub', base: 0.42, depth: 0.22 },
        { param: 'asciiMix', source: 'pad', base: 0.54, depth: 0.18 },
        { param: 'quadtreeMix', source: 'snare', base: 0.38, depth: 0.35 },
        { param: 'datamoshSmear', source: 'snare', base: 0.18, depth: 0.42 },
      ];
      const countActiveNoisy = (doc: AnyRecord): number => {
        const fxRack = (doc.fxRack ?? {}) as { params?: Record<string, { base?: number; modDepth?: number }> };
        const params = fxRack.params ?? {};
        return ['xeroxAmount', 'asciiMix', 'quadtreeMix', 'datamoshSmear'].filter((k) => {
          const ch = params[k];
          return ch && (ch.base !== undefined && ch.base > 0.05 || ch.modDepth !== undefined && Math.abs(ch.modDepth) > 0.05);
        }).length;
      };

      const curatedRes = await callSakugraPluginTool('sakugra_stage_apply', {
        durationSec: 2.4,
        fxPulses: noisyPulses,
      });
      expect(curatedRes.isError).not.toBe(true);
      const cs = curatedRes.structured as AnyRecord;
      const cRestraint = (cs.restraint ?? cs) as AnyRecord;
      const cTrimmed = (cs.trimmedParams ?? cRestraint.trimmedParams) as string[];
      const cWhy = (cs.whyWeTrimmedThis ?? cRestraint.whyWeTrimmedThis) as string;
      expect(cs.curated ?? cRestraint.curated).toBe(true);
      expect(cTrimmed.length).toBeGreaterThanOrEqual(2);
      expect(typeof cWhy).toBe('string');
      expect(cWhy.trim().length).toBeGreaterThan(0);
      expect(countActiveNoisy(cs.doc as AnyRecord)).toBeLessThanOrEqual(2);

      const rawRes = await callSakugraPluginTool('sakugra_stage_apply', {
        durationSec: 2.4,
        fxPulses: noisyPulses,
        allowRawOverride: true,
      });
      expect(rawRes.isError).not.toBe(true);
      const rs = rawRes.structured as AnyRecord;
      const rRestraint = (rs.restraint ?? rs) as AnyRecord;
      expect(rs.curated ?? rRestraint.curated).toBe(false);
      expect((rs.trimmedParams ?? rRestraint.trimmedParams) as string[]).toEqual([]);
      expect(countActiveNoisy(rs.doc as AnyRecord)).toBe(4);
    });

    it('curates filter-soup ideas in sakugra_plan_idea, returns restraint in sakugra_recommend_methods, and critiques cut intention', async () => {
      const planRes = await callSakugraPluginTool('sakugra_plan_idea', {
        idea: 'cyberpunk ascii datamosh xerox crt halftone fluted glass bloom slash',
      });
      expect(planRes.isError).not.toBe(true);
      const ps = planRes.structured as AnyRecord;
      const plan = ps.plan as AnyRecord;
      const restraint = (ps.restraint ?? plan.restraint) as AnyRecord;
      const trimmed = (ps.trimmedParams ?? restraint.trimmedParams ?? plan.trimmedParams) as string[];
      const effortDetails = plan.perceivedEffortDetails as Array<string | { id?: string; label?: string; spec?: string }>;

      expect(typeof (plan.cartridge as { id: string }).id).toBe('string');
      expect(restraint.curated).toBe(true);
      expect(trimmed.length).toBeGreaterThan(0);
      expect(Number(restraint.negativeSpacePct)).toBeGreaterThanOrEqual(22);
      expect(Array.isArray(effortDetails)).toBe(true);
      expect(effortDetails).toHaveLength(4);
      const joinedEffort = effortDetails
        .map((d) => (typeof d === 'string' ? d : `${d.id ?? ''} ${d.label ?? ''} ${d.spec ?? ''}`))
        .join(' ')
        .toLowerCase();
      expect(joinedEffort).toMatch(/4-frame|settle/);
      expect(joinedEffort).toMatch(/registration|compass/);
      expect(joinedEffort).toMatch(/umbra/);
      expect(joinedEffort).toMatch(/match-cut|match cut/);

      const methRes = await callSakugraPluginTool('sakugra_recommend_methods', {
        idea: 'cyberpunk ascii datamosh slash',
      });
      expect(methRes.isError).not.toBe(true);
      expect((methRes.structured as AnyRecord).restraint).toBeDefined();

      const critiqueCutIntention = await loadCritiqueCutIntention();
      const overloaded = critiqueCutIntention({
        cartridgeId: 'sobel_ascii',
        cartridgeIds: ['sobel_ascii', 'causal_datamosh', 'vermilion_punk_zine'],
        optics: { flutedGlass: true, directionalSmear: true, halationBloom: true, domainWarp: true },
      });
      expect(overloaded.intentional).toBe(false);
      expect(overloaded.trimmedParams.length).toBeGreaterThan(0);

      const restrained = critiqueCutIntention({
        cartridgeId: 'dore_engraving',
        cartridgeIds: ['dore_engraving'],
        optics: { halationBloom: true },
      });
      expect(restrained.intentional).toBe(true);
    });
  });

  describe('4. 33-cartridge thumbnails < 400 KB, Base Tone & clean copy', () => {
    it('packs 33 cartridge thumbnails under 400 KB and keeps copy trademark/legacy-clean', async () => {
      const thumbsRes = await callSakugraPluginTool('sakugra_app_pack_thumbs', {});
      expect(thumbsRes.isError).not.toBe(true);
      const s = thumbsRes.structured as { count: number; thumbs: Record<string, string> };
      expect(s.count).toBe(33);
      const totalB64Bytes = Object.values(s.thumbs).reduce((acc, b64) => acc + Buffer.byteLength(b64, 'utf8'), 0);
      expect(totalB64Bytes).toBeLessThan(400 * 1024);

      const diagPlate = SAKUGRA_MCP_TOOLS.find((t) => t.name === 'cf_diagnostic_plate');
      const bakeGlb = SAKUGRA_PLUGIN_TOOLS.find((t) => t.name === 'sakugra_bake_glb_sprite');
      expect(diagPlate?.description).toContain('Base Tone');
      expect(diagPlate?.description).not.toMatch(/diffuse/i);
      expect(bakeGlb?.description).toContain('Base Tone');
      expect(bakeGlb?.description).not.toMatch(/diffuse/i);

      for (const tool of SAKUGRA_PLUGIN_TOOLS) {
        expect(tool.description).not.toContain('32 Style Cartridges');
        expect(tool.description).not.toContain('all 32');
      }

      const cleanFiles = [
        join(STUDIO_PKG_DIR, 'src', 'coDirector.ts'),
        join(STUDIO_PKG_DIR, 'src', 'coDirectorChoreography.ts'),
      ];
      for (const file of cleanFiles) {
        expect(existsSync(file)).toBe(true);
        const text = readFileSync(file, 'utf8');
        expect(text).not.toMatch(/zeus/i);
      }
    });
  });

  describe('5. Real headless Blender 5.3 roundtrip + loopback push + sakugra_bake_glb_sprite', () => {
    it.skipIf(!HAS_BLENDER)(
      'exports rigged GLB + scene metadata via Blender 5.3, pushes over loopback with X-Sakugra-Token, and bakes sprite sheet',
      async () => {
        const scratch = mkdtempSync(join(tmpdir(), 'sakugra-blender-bridge-'));
        mkdirSync(scratch, { recursive: true });
        const outGlb = join(scratch, 'demo_hero.glb');
        const outSceneJson = join(scratch, 'demo_hero.scene.json');

        let receivedToken: string | string[] | undefined;
        let receivedPath: string | undefined;
        let receivedPayload: AnyRecord | null = null;

        const server = createServer((req: IncomingMessage, res: ServerResponse) => {
          receivedToken = req.headers['x-sakugra-token'];
          receivedPath = req.url;
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', () => {
            try {
              receivedPayload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as AnyRecord;
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
            } catch {
              res.writeHead(400);
              res.end('bad json');
            }
          });
        });

        try {
          await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
          const addr = server.address();
          if (!addr || typeof addr === 'string') throw new Error('Expected ephemeral TCP port');
          const pushUrl = `http://127.0.0.1:${addr.port}/api/bridge/push`;

          const run = await runBlenderAsync([
            '-b',
            '--factory-startup',
            '-P',
            BRIDGE_SCRIPT,
            '--',
            '--demo-rig',
            '--export-glb',
            outGlb,
            '--scene-json',
            outSceneJson,
            '--push-url',
            pushUrl,
            '--token',
            'test-bridge-tok',
          ]);
          expect(run.stderr).not.toContain('SAKUGRA_BRIDGE_ERROR');
          expect(run.status).toBe(0);
          expect(run.stdout).toContain('SAKUGRA_BRIDGE_RESULT:');
          expect(existsSync(outGlb)).toBe(true);
          expect(existsSync(outSceneJson)).toBe(true);

          const sceneMeta = JSON.parse(readFileSync(outSceneJson, 'utf8')) as {
            ai_generated_pixels: number;
            glb_sha256: string;
            cameras: unknown[];
            lights: unknown[];
            meshes: { rigged: boolean }[];
          };
          expect(sceneMeta.ai_generated_pixels).toBe(0);
          expect(sceneMeta.cameras.length).toBeGreaterThanOrEqual(1);
          expect(sceneMeta.lights.length).toBeGreaterThanOrEqual(1);
          expect(sceneMeta.meshes.some((m) => m.rigged)).toBe(true);

          expect(receivedPath).toBe('/api/bridge/push');
          expect(receivedToken).toBe('test-bridge-tok');
          expect(receivedPayload).not.toBeNull();
          expect(receivedPayload!.ai_generated_pixels).toBe(0);
          expect(receivedPayload!.glbSha256).toBe(sceneMeta.glb_sha256);

          const glbBase64 = readFileSync(outGlb).toString('base64');
          const bakeRes = await callSakugraPluginTool('sakugra_bake_glb_sprite', {
            glbBase64,
            cartridgeId: 'dore_engraving',
            keyCount: 4,
            cellSize: 32,
          });
          expect(bakeRes.isError).not.toBe(true);
          const bs = bakeRes.structured as {
            ok: boolean;
            verified: boolean;
            ai_generated_pixels: number;
            receipt: { zero_ai_attestation: { ai_generated_pixels: number } };
          };
          expect(bs.ok).toBe(true);
          expect(bs.verified).toBe(true);
          expect(bs.ai_generated_pixels).toBe(0);
          expect(bs.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
        } finally {
          await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
          rmSync(scratch, { recursive: true, force: true });
        }
      },
      45_000,
    );
  });
});
