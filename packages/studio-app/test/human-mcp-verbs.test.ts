/** The 7 human verbs, the taste translator, and the shared stage/sketch server endpoints. */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilmDoc, STYLE_CARTRIDGES, assertValid, sha256Hex } from '@sakugra/contracts';
import { CARTRIDGE_VIBE_PROFILES, translateHumanDirection } from '../src/director/humanTasteTranslator.ts';
import { isGroundedArchetype, matchGroundedArchetype, renderGroundedArchetypeProof } from '../src/director/narrativeStageProofs.ts';
import { resetHumanSession } from '../src/humanMcpVerbs.ts';
import { renderHumanProof } from '../src/humanProofRender.ts';
import { createFreshHumanSession, getHumanSession } from '../src/humanSessionStore.ts';
import { APP_ONLY_UI_TOOL_NAMES, isAppOnlyTool, isModelVisibleTool } from '../src/mcpAppSurface.ts';
import { HUMAN_MCP_TOOLS, SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool, handleSakugraPluginJsonRpc } from '../src/mcpPluginServer.ts';
import { createDirectorStateStore } from '../src/server/directorStateApi.ts';
import { SAKUGRA_TOKEN_HEADER, startStudioServer, type StudioServer } from '../src/server/server.ts';

type Any = Record<string, any>;
const SANDBOX = join(fileURLToPath(new URL('..', import.meta.url)), 'out', `test-human-verbs-${process.pid}`);
const TOKEN = 'h'.repeat(40);
const HEADLESS = { sessionFile: join(SANDBOX, 'no-session.json'), exportRoot: join(SANDBOX, 'exports') };
const SKETCH = { strokes: [{ points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.15 }] }] };
const call = async (name: string, args: Any, ctx: Any = HEADLESS): Promise<Any> => {
  const r = await callSakugraPluginTool(name, args, ctx);
  expect(r.isError, `${name}: ${r.content[0].text}`).toBeFalsy();
  return r.structured;
};

beforeAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(SANDBOX, { recursive: true });
  delete process.env.SAKUGRA_STUDIO_URL;
  delete process.env.SAKUGRA_MCP_MIRROR;
  delete process.env.SAKUGRA_MCP_SURFACE;
  process.env.SAKUGRA_CORPUS_DIR = join(SANDBOX, 'corpus');
});
afterAll(() => rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('human taste translator', () => {
  const now = { grit: 50, detail: 50, environmentMode: 'dry_rag' as const };
  it('maps all 33 cartridges to a Gate 10 vibe', () => {
    expect(Object.keys(CARTRIDGE_VIBE_PROFILES).sort()).toEqual(STYLE_CARTRIDGES.map((c) => c.id).sort());
    expect(CARTRIDGE_VIBE_PROFILES.liminal_digicam_monolith).toBe('analog_grit');
    expect(CARTRIDGE_VIBE_PROFILES.art_deco_gilded_sunburst).toBe('tenebrist_noir');
  });
  it('turns plain notes into changes without dashes', () => {
    const cases: [string, Any][] = [
      ['keep the raw green grain', { grit: 70 }],
      ['too clean add burnt flare', { grit: 70, environmentMode: 'raking_torch', warmFlare: true }],
      ['moodier wet night', { environmentMode: 'wet_night', warmFlare: false }],
      ['less busy', { detail: 30 }],
      ['zoom out 20%', { zoom: 0.8 }],
      ['slower heavy pace', { pace: 0.75 }],
      ['less grain', { grit: 30 }],
      ['try b10', { cartridgeId: 'risograph_2ink' }],
    ];
    for (const [words, deltas] of cases) {
      const r = translateHumanDirection(words, now);
      expect(r.deltas, words).toEqual(deltas);
      expect(r.humanSummary).not.toMatch(/[–—]/);
    }
    expect(translateHumanDirection('purple monkey', now)).toMatchObject({ understood: false, deltas: {} });
  });
});

describe('7-verb MCP surface', () => {
  const listTools = async (): Promise<Any[]> => ((await handleSakugraPluginJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as Any).result.tools;
  const list = async (): Promise<string[]> => (await listTools()).map((t: Any) => t.name);

  it('lists 16 model-visible tools plus app-only UI helpers by default, and the full power surface on request', async () => {
    const tools = await listTools();
    expect(tools.filter((t) => isModelVisibleTool(t)).map((t) => t.name)).toEqual([
      'create', 'adjust', 'sketch', 'approve', 'import', 'export', 'viewer',
      'vfx', 'rig', 'blender', 'catalog', 'scene', 'eval', 'render', 'inspect', 'audio',
    ].map((v) => `sakugra_${v}`));
    expect(tools.filter((t) => isAppOnlyTool(t)).map((t) => t.name)).toEqual([...APP_ONLY_UI_TOOL_NAMES]);
    expect(HUMAN_MCP_TOOLS.every((h) => SAKUGRA_PLUGIN_TOOLS.some((t) => t.name === h.name))).toBe(true);
    process.env.SAKUGRA_MCP_SURFACE = 'full';
    expect(await list()).toEqual(SAKUGRA_PLUGIN_TOOLS.map((t) => t.name));
    delete process.env.SAKUGRA_MCP_SURFACE;
    expect((await call('sakugra_list_cartridges', {})).count).toBe(33);
  });

  it('allows sakugra_viewer({}) with empty arguments and isolates distinct sessionId threads', async () => {
    resetHumanSession();
    const emptyViewer = await call('sakugra_viewer', {});
    expect(emptyViewer).toMatchObject({ kind: 'viewer', ok: true, action: 'status', sessionId: 'default' });

    const t1 = await call('sakugra_create', { idea: 'carved woodblock compass poster', style: 'B08', grit: 20, sessionId: 'thread-alpha' });
    const t2 = await call('sakugra_create', { idea: 'a short video of a fox in the rain', style: 'B10', grit: 85, sessionId: 'new' });
    expect(t1.sessionId).toBe('thread-alpha');
    expect(t2.sessionId).not.toBe('thread-alpha');
    expect(t2.sessionId).not.toBe('default');

    // Mutate thread-alpha only: approve + sketch + adjust grit
    const adj1 = await call('sakugra_adjust', { instruction: 'moodier wet night', grit: 35, sessionId: t1.sessionId });
    expect(adj1.sessionId).toBe(t1.sessionId);
    const sk1 = await call('sakugra_sketch', { ...SKETCH, mode: 'redline_fix', sessionId: t1.sessionId });
    expect(sk1.sessionId).toBe(t1.sessionId);
    const app1 = await call('sakugra_approve', { pick: 'B', sessionId: t1.sessionId });
    expect(app1.workflowState.activeStageIndex).toBe(1);
    expect(app1.workflowState.selectedCandidate).toBe('B');

    // Inspect both threads via sakugra_viewer: thread 2 must remain untouched
    const v1 = await call('sakugra_viewer', { sessionId: t1.sessionId });
    const v2 = await call('sakugra_viewer', { sessionId: t2.sessionId });
    expect(v1).toMatchObject({ sessionId: t1.sessionId, grit: 35, environmentMode: 'wet_night' });
    expect(v1.workflowState.activeStageIndex).toBe(1);
    expect(v1.workflowState.selectedCandidate).toBe('B');
    expect(v1.sketchDoc).not.toBeNull();

    expect(v2).toMatchObject({ sessionId: t2.sessionId, grit: 85, environmentMode: 'dry_rag' });
    expect(v2.workflowState.workflow).toBe('motion_reel');
    expect(v2.workflowState.activeStageIndex).toBe(0);
    expect(v2.workflowState.selectedCandidate).toBe('A');
    expect(v2.sketchDoc).toBeNull();
  }, 120_000);

  it('runs the whole loop headless', async () => {
    resetHumanSession();
    expect((await callSakugraPluginTool('sakugra_approve', {}, HEADLESS)).isError).toBe(true);
    const made = await call('sakugra_create', { idea: 'a short video of a fox in the rain', style: 'B10' });
    expect(made.workflowState.workflow).toBe('motion_reel');
    expect(made.candidates.map((c: Any) => c.id)).toEqual(['A', 'B']);
    expect(made.candidates[0].cartridgeId).toBe('risograph_2ink');
    expect(made).toMatchObject({ verified: true, ai_generated_pixels: 0, viewerSynced: false });
    const moody = await call('sakugra_adjust', { instruction: 'moodier wet night, zoom out 20%' });
    expect(moody.sha256).not.toBe(made.sha256);
    expect((await call('sakugra_sketch', { ...SKETCH, mode: 'redline_fix' })).regions[0]).toMatchObject({ layer: 'redline_fix', region: 'top left' });
    await call('sakugra_approve', {});
    const burst = await call('sakugra_approve', { pick: 'B' });
    expect(burst.motionMicroBurst.selectedFrameCount).toBe(12);
    const out = await call('sakugra_export', { format: 'png', exactCpuProof: true, name: '../Final Cut' });
    expect(out).toMatchObject({ ok: true, exactCpuProof: true, ai_generated_pixels: 0, gate10: { vibeProfile: expect.any(String) } });
    expect(out.path).toBe(join(HEADLESS.exportRoot, '_human', 'final_cut.png'));
    expect(existsSync(out.path)).toBe(true);
    expect((await call('sakugra_viewer', { action: 'status' })).running).toBe(false);
    expect((await call('sakugra_import', { kind: 'blender' })).viewerRunning).toBe(false);

    // mp4 is the approved piece, sized per export, deterministic, with an mp4 receipt
    const mp4Args = { format: 'mp4', name: 'loop', width: 108, height: 192, fps: 10, durationSec: 0.5, bpm: 120 };
    const v1 = await call('sakugra_export', mp4Args);
    expect(v1).toMatchObject({ ok: true, verified: true, width: 108, height: 192, fps: 10, frames: 5, ai_generated_pixels: 0 });
    expect(v1.path).toBe(join(HEADLESS.exportRoot, '_human', 'loop.mp4'));
    expect(v1.receipt.assets.find((a: Any) => a.format === 'mp4')).toMatchObject({ sha256: v1.sha256, dimensions: [108, 192] });
    expect(existsSync(join(HEADLESS.exportRoot, '_human', 'loop.mp4.receipt.json'))).toBe(true);
    const v2 = await call('sakugra_export', mp4Args);
    expect(v2.sha256).toBe(v1.sha256);
    expect(v2.frameSha256).toBe(v1.frameSha256);
    expect((await callSakugraPluginTool('sakugra_export', { ...mp4Args, fps: 0 }, HEADLESS)).isError).toBe(true);
  }, 120_000);
});

describe('shared stage state', () => {
  let server: StudioServer;
  const sessionFile = join(SANDBOX, 'live-session.json');
  const post = (path: string, body: unknown, token: string | null = TOKEN) =>
    fetch(`${server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { [SAKUGRA_TOKEN_HEADER]: token } : {}) }, body: JSON.stringify(body) });
  const state = async (): Promise<Any> => ((await (await fetch(`${server.url}api/director-state`)).json()) as Any).state;

  beforeAll(async () => {
    server = await startStudioServer({ port: 0, token: TOKEN, sessionFile, exportRoot: join(SANDBOX, 'live-exports') });
  });
  afterAll(() => server.close());

  it('validates the four new fields', () => {
    const store = createDirectorStateStore();
    expect(store.get()).toMatchObject({ grit: 50, sketchDoc: null, sketchUpdatedBy: 'init', workflowState: { workflow: 'still_poster' } });
    for (const bad of [{ grit: 101 }, { workflowState: {} }, { sketchDoc: 'x' }, { sketchDoc: false }, { sketchUpdatedBy: 'me' }]) expect(store.update(bad).ok, JSON.stringify(bad)).toBe(false);
    expect(store.update({ grit: 80 })).toMatchObject({ ok: true, state: { grit: 80, workflowState: { grit: 80 } } });
  });

  it('guards the endpoints', async () => {
    expect((await post('api/stage/approve', {}, null)).status).toBe(401);
    expect((await post('api/sketch', { sketchDoc: null }, 'x'.repeat(40))).status).toBe(403);
    expect((await post('api/sketch', {})).status).toBe(400);
    expect((await post('api/stage/approve', { pick: 'C' })).status).toBe(400);
    expect((await post('api/stage/approve', { stage: 'turntable_8dir' })).status).toBe(400);
    expect((await post('api/sketch', { sketchDoc: SKETCH })).status).toBe(200);
  });

  it('keeps the Viewer and the MCP verbs on one state', async () => {
    resetHumanSession();
    const ctx = { ...HEADLESS, sessionFile };
    expect((await call('sakugra_create', { idea: 'poster of a statue' }, ctx)).viewerSynced).toBe(true);
    expect((await state()).workflowState.candidates).toHaveLength(2);
    // The user approves in the Viewer; the next MCP approval continues from there.
    expect((await post('api/stage/approve', { pick: 'B' })).status).toBe(200);
    const next = await call('sakugra_approve', {}, ctx);
    expect(next.viewerSynced).toBe(true);
    expect((await state()).workflowState).toEqual(next.workflowState);
    expect(next.workflowState).toMatchObject({ activeStageIndex: 2, selectedCandidate: 'B' });
  }, 120_000);
});

describe('grounded scene archetypes (W5-D)', () => {
  it('matches all 4 archetypes by priority and renders deterministic proofs with >= 25% negative space', async () => {
    expect(matchGroundedArchetype('analog CRT monitor in an editing room')).toBe('crt_analog_room');
    expect(matchGroundedArchetype('four-player poker showdown tabletop')).toBe('seated_tabletop_3d');
    expect(matchGroundedArchetype('found footage concrete corridor tunnel')).toBe('found_footage_corridor');
    expect(matchGroundedArchetype('brutalist architectural horizon eclipse')).toBe('architectural_horizon');
    expect(matchGroundedArchetype('something abstract in blue')).toBeNull();
    expect(isGroundedArchetype('crt_analog_room')).toBe(true);
    expect(isGroundedArchetype('penrose_totem')).toBe(false);

    const poster = await renderHumanProof(createFreshHumanSession('w5d-empty'), 'dore_engraving');
    const hashes = new Set<string>();
    for (const id of ['crt_analog_room', 'seated_tabletop_3d', 'found_footage_corridor', 'architectural_horizon'] as const) {
      const a = renderGroundedArchetypeProof(id, 'dore_engraving', 240, 180, 1050);
      const b = renderGroundedArchetypeProof(id, 'dore_engraving', 240, 180, 1050);
      expect(sha256Hex(a.rgba)).toBe(sha256Hex(b.rgba));
      expect(a.negativeSpacePct).toBeGreaterThanOrEqual(id === 'architectural_horizon' ? 30 : 25);
      hashes.add(sha256Hex(a.rgba));
    }
    expect(hashes.size).toBe(4);
    expect(hashes.has(sha256Hex(poster.rgba))).toBe(false);
  });

  it('routes sakugra_create CRT desk and poker tabletop prompts to grounded proofs while keeping bust/astrolabe intact', async () => {
    resetHumanSession();
    const crt = await call('sakugra_create', {
      idea: 'late night analog CRT monitor on an editing room desk with tape reels',
      style: 'B06',
      sessionId: 'w5d-crt',
    });
    expect(crt.groundedArchetype).toBe('crt_analog_room');
    expect(getHumanSession('w5d-crt').subject).toBe('crt_analog_room');
    expect(crt.receipts[0].kernels).toContain('director/narrativeStageProofs');
    expect(crt.verified).toBe(true);

    const poker = await call('sakugra_create', {
      idea: 'four-player poker showdown at a dimly lit tabletop',
      style: 'B06',
      sessionId: 'w5d-poker',
    });
    expect(poker.groundedArchetype).toBe('seated_tabletop_3d');
    expect(getHumanSession('w5d-poker').subject).toBe('seated_tabletop_3d');
    expect(poker.receipts[0].kernels).toContain('director/narrativeStageProofs');
    expect(poker.sha256).not.toBe(crt.sha256);

    const bust = await call('sakugra_create', { idea: 'statue bust on an editing desk', style: 'B06', sessionId: 'w5d-bust' });
    expect(getHumanSession('w5d-bust').subject).toBe('founder_bust');
    expect(bust.groundedArchetype).toBeUndefined();
    expect(bust.sha256).not.toBe(crt.sha256);
    expect(bust.sha256).not.toBe(poker.sha256);

    const astrolabe = await call('sakugra_create', { idea: 'brass astrolabe on a table', style: 'B06', sessionId: 'w5d-astro' });
    expect(getHumanSession('w5d-astro').subject).toBe('astrolabe');
    expect(astrolabe.groundedArchetype).toBeUndefined();
    expect(astrolabe.sha256).not.toBe(poker.sha256);

    const corridor = await call('sakugra_create', { idea: 'found footage concrete corridor tunnel', style: 'B06', sessionId: 'w5d-corr' });
    const horizon = await call('sakugra_create', { idea: 'monumental brutalist horizon eclipse', style: 'B06', sessionId: 'w5d-hor' });
    expect(corridor.groundedArchetype).toBe('found_footage_corridor');
    expect(horizon.groundedArchetype).toBe('architectural_horizon');
    for (const id of ['w5d-crt', 'w5d-poker', 'w5d-corr', 'w5d-hor']) {
      assertValid(FilmDoc, getHumanSession(id).filmDoc!);
    }
    const crtExport = await call('sakugra_export', { format: 'png', name: 'w5d-crt-out', sessionId: 'w5d-crt' });
    expect(crtExport.gate10.subjectMaskedNegativeSpacePct).toBeGreaterThanOrEqual(22);
    expect(crtExport.gate10.status).toBe('pass');
  }, 120_000);
});
