import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FilmDoc, assertValid, hashFilm, sha256Hex, verifyProvenanceReceipt, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { resolveFilmFrameState } from '../src/film/filmTimeline.ts';
import { getHumanSession, resetHumanSessionStore } from '../src/humanSessionStore.ts';
import { APP_ONLY_UI_TOOL_NAMES } from '../src/mcpAppSurface.ts';
import { handleSakugraPluginJsonRpc, listTools } from '../src/mcpPluginServer.ts';
import type { ToolCallContext } from '../src/mcpToolsSpec.ts';

type Rpc = Record<string, any>;
const ffmpeg = resolveFfmpegPath();
const src = new URL('../src/', import.meta.url);

async function rpc(method: string, params: Record<string, unknown> = {}, ctx: ToolCallContext = {}): Promise<Rpc> {
  return (await handleSakugraPluginJsonRpc({ jsonrpc: '2.0', id: 1, method, params }, ctx)) as Rpc;
}

async function call(name: string, args: unknown = {}, ctx?: ToolCallContext): Promise<Rpc> {
  return (await rpc('tools/call', { name, arguments: args }, ctx)).result;
}

async function ok(name: string, args: unknown, ctx?: ToolCallContext): Promise<Rpc> {
  const result = await call(name, args, ctx);
  expect(result.isError, result.content[0].text).toBe(false);
  return result.structuredContent;
}

function decodedFrameHashes(mp4: string, width: number, height: number, frames: number): string[] {
  const frameBytes = width * height * 4;
  const decoded = spawnSync(ffmpeg!, [
    '-v', 'error', '-threads', '1', '-i', mp4, '-an', '-c:v', 'rawvideo', '-threads', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1',
  ], { maxBuffer: frameBytes * (frames + 1), timeout: 10_000 });
  expect(decoded.status, decoded.stderr?.toString()).toBe(0);
  expect(decoded.stdout.byteLength).toBe(frameBytes * frames);
  return Array.from({ length: frames }, (_, index) => sha256Hex(decoded.stdout.subarray(index * frameBytes, (index + 1) * frameBytes)));
}

afterEach(() => resetHumanSessionStore());

describe('S4b MCP registry', () => {
  it('lists three alias-free views and dispatches legacy names through tools/call', async () => {
    const model = [
      'sakugra_create', 'sakugra_adjust', 'sakugra_sketch', 'sakugra_approve', 'sakugra_import', 'sakugra_export', 'sakugra_viewer',
      'sakugra_vfx', 'sakugra_rig', 'sakugra_blender',
      'sakugra_catalog', 'sakugra_scene', 'sakugra_eval', 'sakugra_render', 'sakugra_inspect', 'sakugra_audio',
    ];
    for (const surface of ['model', 'app', 'power'] as const) {
      const { result } = await rpc('tools/list', { surface });
      expect(result.tools).toEqual(listTools(surface));
      const tools = result.tools.map((tool: Rpc) => tool.name);
      expect(tools.some((name: string) => name.startsWith('cf_'))).toBe(false);
      expect(new Set(tools).size).toBe(tools.length);
      if (surface === 'model') expect(tools).toEqual(model);
      if (surface === 'app') expect(tools).toEqual(expect.arrayContaining([...model, ...APP_ONLY_UI_TOOL_NAMES]));
      if (surface === 'power') expect(tools).toEqual(expect.arrayContaining(['sakugra_plan_film', 'sakugra_render_film', 'sakugra_bake_sprite']));
    }
    expect(await ok('cf_describe_studio', {})).toEqual(await ok('sakugra_describe_studio', {}));
    expect((await call('cf_does_not_exist')).isError).toBe(true);
  });

  it('serves the golden model view and a hidden alias over newline JSON-RPC', () => {
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: { surface: 'model' } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cf_describe_studio', arguments: {} } },
    ];
    const exchange = mkdtempSync(join(tmpdir(), 'sakugra-mcp-transcript-'));
    let replies: Rpc[];
    const requestPath = join(exchange, 'requests.jsonl');
    const replyPath = join(exchange, 'replies.jsonl');
    writeFileSync(requestPath, `${messages.map((message) => JSON.stringify(message)).join('\n')}\n`);
    const stdin = openSync(requestPath, 'r');
    const stdout = openSync(replyPath, 'w');
    try {
      const child = spawnSync(process.execPath, [fileURLToPath(new URL('mcpPluginServer.ts', src))], {
        stdio: [stdin, stdout, 'pipe'], encoding: 'utf8', timeout: 10_000,
      });
      expect(child.status, child.stderr).toBe(0);
      replies = readFileSync(replyPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Rpc);
    } finally {
      closeSync(stdin);
      closeSync(stdout);
      rmSync(exchange, { recursive: true, force: true });
    }
    expect(replies.map((reply) => reply.id)).toEqual([1, 2, 3]);
    expect(replies[0].result.serverInfo.name).toBe('sakugra-atelier-mcp');
    expect(replies[1].result.tools).toEqual(listTools('model'));
    expect(replies[2].result.isError).toBe(false);
  });

  it('enforces required fields, types, enums and nested additionalProperties before dispatch', async () => {
    for (const [name, args, error] of [
      ['sakugra_create', {}, 'idea is required'],
      ['sakugra_create', { idea: [] }, 'idea must be string'],
      ['sakugra_viewer', [], 'arguments must be an object'],
      ['sakugra_viewer', { action: 'paint' }, 'action must be one of'],
      ['sakugra_viewer', { unexpected: 1 }, 'unexpected is not allowed'],
      ['sakugra_plan_film', { brief: 'Ink study', shotlist: [{ extra: true }] }, 'shotlist[0].extra is not allowed'],
      ['sakugra_render_film', { filmDoc: { header: {} } }, 'schema_version'],
    ] as const) {
      const result = await call(name, args);
      expect(result.isError).toBe(true);
      expect(result.structuredContent.error).toContain(error);
    }
  });

  it('keeps Gate 10 imports local to the studio layer', () => {
    const rootFiles = ['mcpPluginServer.ts', 'mcpPluginHandlers.ts', 'mcpPluginTools.ts', 'humanMcpVerbs.ts'];
    const mcpFiles = readdirSync(new URL('mcp/', src), { recursive: true }).filter((name) => String(name).endsWith('.ts'));
    for (const name of [...rootFiles, ...mcpFiles.map((file) => `mcp/${file}`)]) {
      expect(readFileSync(new URL(name, src), 'utf8'), name).not.toContain('tools/sakugra-gate');
    }
  });

  it('returns coaching, taste and alternate takes via the session resource', async () => {
    const { result } = await rpc('resources/templates/list');
    expect(result.resourceTemplates).toEqual([expect.objectContaining({ uriTemplate: 'sakugra://session/{id}/coach' })]);
    const projection = await ok('sakugra_direct', {
      sessionId: 'golden:coach', prompt: 'A copperplate portrait', cartridgeId: 'dore_engraving', wildcardCounterPitch: true,
    });
    expect(projection.coachUri).toBe('sakugra://session/golden%3Acoach/coach');
    expect(projection.llmCoaching).not.toHaveProperty('tasteRulesPrompt');
    const resource = (await rpc('resources/read', { uri: projection.coachUri })).result.contents[0];
    expect(resource.mimeType).toBe('application/json');
    const data = JSON.parse(resource.text);
    expect(data.sessionId).toBe('golden:coach');
    expect(data.direction.antiRepeatRecent.length).toBeGreaterThan(0);
    expect(typeof data.direction.tasteRulesPrompt).toBe('string');
    expect(data.direction.wildcardPitch.takeA.heroCartridgeId).toBe('dore_engraving');
    expect((await rpc('resources/read', { uri: 'sakugra://session/missing/coach' })).error.code).toBe(-32002);
  });

  it('applies create, adjust, sketch and take approval to a validated session FilmDoc', async () => {
    const sessionId = 'golden-verbs';
    const created = await ok('sakugra_create', { sessionId, idea: 'Copperplate study', style: 'B06', aspect: '1:1' });
    const film = () => getHumanSession(sessionId).filmDoc!;
    expect(created.filmSha256).toBe(hashFilm(film()));
    const adjusted = await ok('sakugra_adjust', { sessionId, instruction: 'Move closer', cartridgeId: 'maritime_1bit_stipple' });
    expect(adjusted.filmSha256).not.toBe(created.filmSha256);
    expect(film().lanes.shots[0].cartridgeId).toBe('maritime_1bit_stipple');
    const sketched = await ok('sakugra_sketch', {
      sessionId, mode: 'redline_fix', strokes: [{ points: [{ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.7 }] }],
    });
    expect(sketched.filmSha256).not.toBe(adjusted.filmSha256);
    expect(film().lanes.stage?.layers[0].kind).toBe('cel_overlay');
    const approved = await ok('sakugra_approve', { sessionId, pick: 'B' });
    expect(film().lanes.shots[0].cartridgeId).toBe(approved.cartridgeId);
    expect(approved.filmSha256).toBe(hashFilm(film()));
    assertValid(FilmDoc, film());
  });

  it.skipIf(!ffmpeg)('renders the same timed cuts, motion, peel, captions and receipt card through both MP4 tools', async () => {
    const exportRoot = mkdtempSync(join(tmpdir(), 'sakugra-film-test-'));
    try {
      const ctx = { exportRoot };
      const sessionId = 'golden-film';
      const planned = await ok('sakugra_plan_film', {
        sessionId, brief: 'Engraved bust study', title: 'Burin',
        shotlist: [
          { durationFrames: 6, style: 'B06', caption: 'BURIN', subject: 'founder_bust' },
          { durationFrames: 8, style: 'B07', transition: 'NEGATIVE_FLASH', peel: true },
        ],
      }, ctx);
      const doc: unknown = planned.filmDoc;
      assertValid(FilmDoc, doc);
      expect(planned.filmSha256).toBe(hashFilm(doc));
      expect(doc.lanes.shots.map((shot) => [shot.fromFrame, shot.toFrame, shot.cartridgeId])).toEqual([
        [0, 5, 'dore_engraving'], [6, 13, 'maritime_1bit_stipple'], [14, 37, 'maritime_1bit_stipple'],
      ]);
      expect(resolveFilmFrameState(doc, 0).captions[0].text).toBe('BURIN');
      expect(resolveFilmFrameState(doc, 6).transitionProgress).toBe(0);
      expect(resolveFilmFrameState(doc, 13).peel?.progress).toBe(1);
      expect(resolveFilmFrameState(doc, 14).receiptCard?.fromFrame).toBe(14);

      const opts = { sessionId, width: 128, height: 72 };
      const first = await ok('sakugra_export', { ...opts, format: 'mp4', name: 'session-cut' }, ctx);
      const second = await ok('sakugra_export', { ...opts, format: 'mp4', name: 'explicit-cut', filmDoc: doc }, ctx);
      const third = await ok('sakugra_render_film', { ...opts, name: 'render-film' }, ctx);
      const mp4 = readFileSync(first.path);
      const sidecar = readFileSync(first.receiptPath);
      for (const result of [first, second, third]) {
        expect(result).toMatchObject({
          encoder: 'libx264', fps: 60, frames: 38, filmSha256: planned.filmSha256,
          verified: true, ai_generated_pixels: 0, sha256: sha256Hex(mp4),
        });
        expect(readFileSync(result.path).equals(mp4)).toBe(true);
        expect(readFileSync(result.receiptPath).equals(sidecar)).toBe(true);
      }
      const receipt = JSON.parse(sidecar.toString()) as SakugraProvenanceReceipt;
      expect(receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(verifyProvenanceReceipt(receipt, { [receipt.assets[0].path]: mp4 })).toEqual([]);
      const frames = decodedFrameHashes(first.path, 128, 72, 38);
      expect(new Set([frames[0], frames[5], frames[6], frames[13], frames[14]]).size).toBe(5);
    } finally {
      rmSync(exportRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
