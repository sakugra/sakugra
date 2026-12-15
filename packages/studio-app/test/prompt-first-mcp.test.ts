/**
 * Prompt-First MCP: initialize.instructions, prompts/list + prompts/get, the one-call `sakugra_direct` macro,
 * and the `/api/director-state` loopback contract it reads and writes.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePng, sha256Hex, verifyProvenanceReceipt, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import { SAKUGRA_MCP_INSTRUCTIONS, SAKUGRA_MCP_PROMPTS } from '../src/director/llmPromptPlaybook.ts';
import { SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool, handleSakugraPluginJsonRpc } from '../src/mcpPluginServer.ts';
import { createDirectorStateStore } from '../src/server/directorStateApi.ts';
import { SAKUGRA_TOKEN_HEADER, startStudioServer, type StudioServer } from '../src/server/server.ts';

type Rpc = Record<string, any>;
const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-prompt-first-${process.pid}`);
const TOKEN = 'p'.repeat(40);
const NO_STUDIO = { sessionFile: join(SANDBOX, 'no-session.json') };
const rpc = async (method: string, params: Record<string, unknown> = {}): Promise<Rpc> => (await handleSakugraPluginJsonRpc({ jsonrpc: '2.0', id: 7, method, params })) as Rpc;
const pngOf = (r: { content: { type: string; data?: string }[] }): Uint8Array => new Uint8Array(Buffer.from(r.content.find((c) => c.type === 'image')!.data!, 'base64'));

beforeAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(SANDBOX, { recursive: true });
  delete process.env.SAKUGRA_STUDIO_URL;
  delete process.env.SAKUGRA_MCP_MIRROR;
  process.env.SAKUGRA_CORPUS_DIR = join(SANDBOX, 'corpus');
});
afterAll(() => rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('Prompt-First MCP surface', () => {
  it('initialize advertises prompts and the ~35-line directing constitution', async () => {
    const r = (await rpc('initialize', { protocolVersion: '2025-11-25' })).result;
    expect(r.serverInfo).toEqual({ name: 'sakugra-atelier-mcp', version: '2.7.0' });
    expect(r.capabilities.prompts).toEqual({ listChanged: false });
    expect(r.instructions).toBe(SAKUGRA_MCP_INSTRUCTIONS);
    const lines = SAKUGRA_MCP_INSTRUCTIONS.split('\n').length;
    expect(lines).toBeGreaterThanOrEqual(30);
    expect(lines).toBeLessThanOrEqual(40);
    for (const s of ['sakugra_direct', 'Gesture', 'Master 2x', '>= 70', 'STYLES vs EDITS', 'GROUP E', '80%', 'S0-S5', 'Gate 9', 'ai_generated_pixels 0']) expect(SAKUGRA_MCP_INSTRUCTIONS, s).toContain(s);
  });

  it('prompts/list + prompts/get serve the five templates', async () => {
    const names = (await rpc('prompts/list')).result.prompts.map((p: Rpc) => p.name);
    expect(names).toEqual(['sakugra-direct-shot', 'sakugra-restyle-blender', 'sakugra-tune-detail', 'sakugra-exploded-proof', 'sakugra-sound-gate9']);
    expect(SAKUGRA_MCP_PROMPTS.every((p) => !('render' in p))).toBe(true);
    const got = (await rpc('prompts/get', { name: 'sakugra-tune-detail', arguments: { idea: 'ink fox', detail: '82' } })).result;
    expect(got.messages[0]).toMatchObject({ role: 'user', content: { type: 'text' } });
    expect(got.messages[0].content.text).toContain('sakugra_direct with { prompt: "ink fox", detail: 82 }');
    expect((await rpc('prompts/get', { name: 'sakugra-sound-gate9' })).result.messages[0].content.text).toContain('sakugra_motion_audio_plate with {}');
    expect((await rpc('prompts/get', { name: 'nope' })).error.code).toBe(-32602);
    expect((await rpc('prompts/get', { name: 'sakugra-direct-shot' })).error.code).toBe(-32602);
    expect(SAKUGRA_PLUGIN_TOOLS.find((t) => t.name === 'sakugra_direct')!.inputSchema.required).toEqual(['prompt']);
  });

  it('director-state store validates input and keeps a monotonic detailSeq', () => {
    const s = createDirectorStateStore(() => new Date('2026-12-07T00:00:00Z'));
    expect(s.get()).toMatchObject({ detail: 55, detailStop: 'balanced', detailUpdatedBy: 'init', detailSeq: 0, cartridgeId: null, activePass: 'cartridge_print', canvasLocked: false, lastLlmStep: null });
    const r = s.update({ detail: 85, cartridgeId: 'dore_engraving', lastLlmStep: { tool: 't', summary: 's' } });
    expect(r).toMatchObject({ ok: true, state: { detail: 85, detailStop: 'fine_burin', detailUpdatedBy: 'user', detailSeq: 1, lastLlmStep: { tool: 't', summary: 's', at: '2026-12-07T00:00:00.000Z' } } });
    expect(s.update({ userPromptNote: 'x' })).toMatchObject({ state: { detailSeq: 1 } });
    for (const bad of [null, [], { detail: 101 }, { detail: '5' }, { detailUpdatedBy: 'init' }, { activePass: 'x' }, { canvasLocked: 1 }, { cartridgeId: 'Bad' }, { lastLlmStep: { summary: 's' } }, { extra: 1 }]) {
      expect(s.update(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(s.get().detailSeq).toBe(1);
  });
});

describe('sakugra_direct without a Studio', () => {
  it('detail >= 70 grades, upscales 2x and re-verifies the Zero-AI receipt; logs a corpus tuple', async () => {
    const r = await callSakugraPluginTool('sakugra_direct', { prompt: 'kitsune ink spirit', cartridgeId: 'dore_engraving', detail: 80, sessionId: 's1' }, NO_STUDIO);
    expect(r.isError).not.toBe(true);
    const s = r.structured as Rpc;
    expect([s.kind, s.subject, s.width, s.height, s.upscaled, s.detailStop, s.studio.live]).toEqual(['direct', 'kitsune', 256, 256, true, 'fine_burin', false]);
    const png = pngOf(r);
    expect([decodePng(png).width, sha256Hex(png)]).toEqual([256, s.sha256]);
    const receipt = s.receipt as SakugraProvenanceReceipt;
    expect(receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(verifyProvenanceReceipt(receipt, { [receipt.assets[0].path]: png })).toEqual([]);
    expect(receipt.kernels).toContain('pixel-renderer/upscaleInkEdgeTangent2x');
    expect(s.verified).toBe(true);
    expect(s.llmCoaching).toMatchObject({ effectiveDetail: 80, detailStop: 'fine_burin', detailSource: 'llm' });
    expect(s.llmCoaching.antiRepeatRecent.length).toBeGreaterThan(0);
    expect(s.llmCoaching.nextSuggestedPrompts).toHaveLength(3);
    const corpus = join(SANDBOX, 'corpus', 'episodes.jsonl');
    expect(existsSync(corpus)).toBe(true);
    const last = JSON.parse(readFileSync(corpus, 'utf8').trim().split('\n').at(-1)!);
    expect([last.sessionId, last.cartridgeId, last.detail, last.outputSha256, last.ai_generated_pixels]).toEqual(['s1', 'dore_engraving', 80, s.sha256, 0]);
  });

  it('routes founder_bust to the poster composer at the requested aspect; default detail leaves size alone', async () => {
    const r = await callSakugraPluginTool('sakugra_direct', { prompt: 'founder bust reveal', subject: 'founder_bust', aspect: '9:16' }, NO_STUDIO);
    const s = r.structured as Rpc;
    expect([s.subject, s.width, s.height, s.upscaled, s.verified, s.llmCoaching.detailSource, s.detail]).toEqual(['founder_bust', 540, 960, false, true, 'default', 55]);
  });

  it('rejects bad arguments and keeps active_blender honest without a Studio', async () => {
    for (const args of [{}, { prompt: 'x', detail: 140 }, { prompt: 'x', subject: 'dragon' }, { prompt: 'x', aspect: '2:1' }, { prompt: 'x', cartridgeId: 'nope' }, { prompt: 'x', subject: 'active_blender' }]) {
      expect((await callSakugraPluginTool('sakugra_direct', args, NO_STUDIO)).isError, JSON.stringify(args)).toBe(true);
    }
  });
});

describe('sakugra_direct with a live Studio (/api/director-state)', () => {
  let server: StudioServer;
  const ctx = { sessionFile: join(SANDBOX, 'session.json') };
  const url = (p: string): string => `http://127.0.0.1:${server.port}/${p}`;
  const getState = async (): Promise<Rpc> => ((await (await fetch(url('api/director-state'))).json()) as Rpc).state;
  const post = (body: unknown, token: string | null = TOKEN): Promise<Response> =>
    fetch(url('api/director-state'), { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { [SAKUGRA_TOKEN_HEADER]: token } : {}) }, body: JSON.stringify(body) });

  beforeAll(async () => {
    mkdirSync(join(SANDBOX, 'app'), { recursive: true });
    server =await startStudioServer({ port: 0, appRoot: join(SANDBOX, 'app'), exportRoot: join(SANDBOX, 'exports'), vendorRoot: join(SANDBOX, 'no-vendor'), token: TOKEN, sessionFile: ctx.sessionFile });
  });
  afterAll(async () => server?.close());

  it('GET is open on loopback; POST needs the session token', async () => {
    expect(await getState()).toMatchObject({ detail: 55, detailUpdatedBy: 'init', detailSeq: 0 });
    expect((await post({ detail: 30 }, null)).status).toBe(401);
    expect((await post({ detail: 30 }, 'q'.repeat(40))).status).toBe(403);
    expect((await post({ detail: 300 })).status).toBe(400);
    expect((await getState()).detailSeq).toBe(0);
  });

  it('honors a user-set detail and prompt note, then writes lastLlmStep back; overrideUserDetail takes over', async () => {
    expect((await post({ detail: 30, userPromptNote: 'gold leaf' })).status).toBe(200);
    const a = (await callSakugraPluginTool('sakugra_direct', { prompt: 'kitsune ink spirit', cartridgeId: 'dore_engraving', detail: 90 }, ctx)).structured as Rpc;
    expect([a.detail, a.upscaled, a.llmCoaching.detailSource, a.studio]).toEqual([30, false, 'user', { live: true, pushed: true }]);
    expect(a.idea).toBe('kitsune ink spirit. gold leaf');
    expect(a.llmCoaching.whyWeTrimmedThis).toMatch(/Kept the Studio Detail 30/);
    let st = await getState();
    expect(st).toMatchObject({ detail: 30, detailUpdatedBy: 'user', detailSeq: 1, cartridgeId: 'dore_engraving', lastLlmStep: { tool: 'sakugra_direct' } });

    const b = (await callSakugraPluginTool('sakugra_direct', { prompt: 'kitsune ink spirit', cartridgeId: 'dore_engraving', detail: 92, overrideUserDetail: true, passPeel: 'normals_shadow' }, ctx)).structured as Rpc;
    expect([b.detail, b.detailStop, b.upscaled, b.llmCoaching.detailSource]).toEqual([92, 'master_2x', true, 'llm']);
    st = await getState();
    expect(st).toMatchObject({ detail: 92, detailUpdatedBy: 'llm', detailSeq: 2, activePass: 'normals_shadow' });
  });
});
