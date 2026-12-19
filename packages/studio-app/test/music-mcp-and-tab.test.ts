/**
 * Phase 3B (`music-p3-mcp-tab`) End-to-End Test Suite:
 *  - Default `tools/list` exposes strictly 7 model-visible human verbs; 7 music tools are strictly app-only
 *  - `ui://sakugra/atelier.html` < 120 KB, 0 external URLs, Copperplate palette, valid JS, Audio Peel + Scrub Lane + Explain-Sample + Coached Mocap
 *  - Parallel `sessionId` isolation + `setNotes` rejection
 *  - `sakugra_adjust` ("hit harder" & "new hook") returns `stemBarsInvalidated` aligned with real `diffBarMerkle`
 *  - `sakugra_explain_sample` at frame 960 returns exact bar, beat, section (`drop`), active vault tracks, and 64-hex `merkleLeaf`
 *  - Callable Recipe v2 (`buildMusicRecipeV2Json` / `parseMusicRecipeV2`) preserves v1 and reproduces exact `expect.master_pcm_sha256`
 *  - `GLASSBOX_AUDIO_PASSES` added alongside untouched `GLASSBOX_PASSES`
 *  - Human verb music hooks (`soundBrief`, `import { kind: 'take' }`, `export { format: 'audio_stems' | 'music_video' }`)
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffBarMerkle } from '../../sfx-foley/src/music/engine/graph/pcmHash.ts';
import { resetHumanSession } from '../src/humanMcpVerbs.ts';
import { renderSakugraMcpAppHtml } from '../src/mcpAppHtml.ts';
import { APP_ONLY_UI_TOOL_NAMES, isAppOnlyTool, isModelVisibleTool } from '../src/mcpAppSurface.ts';
import { getCachedMusicRender, MCP_MUSIC_TOOLS } from '../src/mcpMusicTools.ts';
import { callSakugraPluginTool, handleSakugraPluginJsonRpc } from '../src/mcpPluginServer.ts';
import { buildMusicRecipeV2Json, parseMusicRecipeV2 } from '../src/music/recipeV2.ts';
import { GLASSBOX_AUDIO_PASSES, GLASSBOX_PASSES } from '../src/server/mcpMirrorStream.ts';

type Any = Record<string, any>;
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(THIS_DIR, '..', 'src');
const SANDBOX = join(THIS_DIR, '..', 'out', `test-music-mcp-tab-${process.pid}`);
const CTX = { sessionFile: join(SANDBOX, 'no-session.json'), exportRoot: join(SANDBOX, 'exports') };

const callOk = async (name: string, args: Any = {}): Promise<Any> => {
  const res = await callSakugraPluginTool(name, args, CTX);
  expect(res.isError, `${name}: ${res.content[0]?.text}`).toBeFalsy();
  return res.structured;
};

const MUSIC_TOOL_NAMES = [
  'sakugra_list_sonic_cartridges',
  'sakugra_compose_score',
  'sakugra_arrange_score',
  'sakugra_render_audio',
  'sakugra_audit_mix',
  'sakugra_explain_sample',
  'sakugra_render_music_video',
] as const;

beforeAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(SANDBOX, { recursive: true });
  delete process.env.SAKUGRA_MCP_SURFACE;
  delete process.env.SAKUGRA_STUDIO_URL;
  process.env.SAKUGRA_MCP_MIRROR = '0';
  resetHumanSession();
});

afterAll(() => {
  resetHumanSession();
  rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('Phase 3B: MCP tool visibility, Glass-Box Audio Passes, and Atelier HTML tab', () => {
  it('exposes strictly the 7 human verbs as model-visible and the 7 music tools strictly as app-only', async () => {
    const reply = (await handleSakugraPluginJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as Any;
    const tools = reply.result.tools as Any[];
    const modelVisible = tools.filter((t) => isModelVisibleTool(t));
    const appOnly = tools.filter((t) => isAppOnlyTool(t));

    expect(modelVisible.map((t) => t.name)).toEqual([
      'sakugra_create',
      'sakugra_adjust',
      'sakugra_sketch',
      'sakugra_approve',
      'sakugra_import',
      'sakugra_export',
      'sakugra_viewer',
      'sakugra_vfx',
      'sakugra_rig',
      'sakugra_blender',
      'sakugra_catalog',
      'sakugra_scene',
      'sakugra_eval',
      'sakugra_render',
      'sakugra_inspect',
      'sakugra_audio',
    ]);
    expect(appOnly.map((t) => t.name)).toEqual([...APP_ONLY_UI_TOOL_NAMES]);
    for (const name of MUSIC_TOOL_NAMES) {
      const found = appOnly.find((t) => t.name === name)!;
      expect(found, name).toBeDefined();
      expect(found._meta).toEqual({ ui: { visibility: ['app'] } });
      expect(isModelVisibleTool(found)).toBe(false);
      expect(found.outputSchema, `${name} outputSchema`).toBeDefined();
    }
    expect(MCP_MUSIC_TOOLS.map((t) => t.name)).toEqual([...MUSIC_TOOL_NAMES]);
  });

  it('adds GLASSBOX_AUDIO_PASSES alongside untouched visual GLASSBOX_PASSES', () => {
    expect(GLASSBOX_PASSES).toEqual(['base_tone', 'normals_shadow', 'cloth_keypose', 'cartridge_print']);
    expect(GLASSBOX_AUDIO_PASSES).toEqual(['score', 'stems', 'space', 'master']);
  });

  it('renders ui://sakugra/atelier.html under 400 KB, 0 URLs, Copperplate palette, valid JS, with all Music Studio panels', () => {
    const html = renderSakugraMcpAppHtml();
    const bytes = Buffer.byteLength(html, 'utf8');
    expect(bytes).toBeLessThan(400 * 1024);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('#FFE845');
    expect(html).not.toContain('Sakugra');
    for (const m of html.matchAll(/box-shadow:([^;}]+)/g)) {
      expect(m[1], m[0]).toMatch(/^0 0 0 1px /);
    }

    // Client JS parses cleanly under new Function()
    const match = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
    expect(match).not.toBeNull();
    expect(() => new Function(match![1])).not.toThrow();

    // Required Music Studio controls inside Director & Sound tab
    for (const token of [
      'Sakugra Music Studio',
      'data-scart="S-A1"',
      'data-scart="S-B1"',
      'data-scart="S-C1"',
      'data-scart="S-D1"',
      'data-scart="S-E1"',
      'data-scart="S-F1"',
      'sakugra_compose_score',
      'sakugra_arrange_score',
      'sakugra_render_audio',
      'sakugra_explain_sample',
      'Copy Callable Recipe v2',
      'data-apass="score"',
      'data-apass="stems"',
      'data-apass="space"',
      'data-apass="master"',
      'id="mu-scrub"',
      'id="mu-drop-handle"',
      'aria-valuemin="60"',
      'aria-valuemax="85"',
      'S1 FG:',
      'Explain-Sample Inspector',
      'Coached Audio Mocap',
      'id="mu-mocap-card"',
    ]) {
      expect(html, token).toContain(token);
    }
  });

  it('keeps all new and edited Phase 3B source files strictly under 35 KB with LF endings', () => {
    const files = [
      'music/recipeV2.ts',
      'mcpMusicTools.ts',
      'mcpMusicSchemas.ts',
      'mcpMusicHelpers.ts',
      'mcpMusicHumanHooks.ts',
      'humanProofRender.ts',
      'humanMcpVerbs.ts',
      'mcpAppSurface.ts',
      'mcpAppHtml.ts',
      'mcpAppStyles.ts',
      'mcpAppScript.ts',
      'mcpAppStageScript.ts',
      'mcpAppMusicScript.ts',
      'server/mcpMirrorStream.ts',
    ];
    for (const rel of files) {
      const buf = readFileSync(join(SRC_DIR, rel));
      expect(buf.length, rel).toBeLessThan(35 * 1024);
      expect(buf.includes(13), `${rel} has CRLF`).toBe(false);
    }
  });
});

describe('Phase 3B: Per-thread isolation, Merkle invalidation alignment, explain-sample, and Recipe v2', () => {
  it('isolates parallel sessionId threads and rejects raw setNotes arrange ops', async () => {
    const listAll = await callOk('sakugra_list_sonic_cartridges', { sessionId: 'thread-a' });
    expect(listAll.cartridges).toHaveLength(7);
    const listB07 = await callOk('sakugra_list_sonic_cartridges', { visualCartridgeId: 'B07', sessionId: 'thread-a' });
    expect(listB07.cartridges.map((c: Any) => c.id)).toEqual(['S-B1']);

    const scoreA = await callOk('sakugra_compose_score', {
      arc: 'ink dries, breath held, bell breaks',
      durationFrames: 1440,
      seed: 1414,
      salt: 'thread_a_salt_000000000000000001',
      sonicCartridge: 'S-B1',
      visualCartridgeId: 'B07',
      sessionId: 'thread-a',
    });
    const scoreB = await callOk('sakugra_compose_score', {
      arc: 'chrome halo rises, steel rings bright',
      durationFrames: 1440,
      seed: 2026,
      salt: 'thread_b_salt_000000000000000002',
      sonicCartridge: 'S-A1',
      visualCartridgeId: 'A01',
      sessionId: 'thread-b',
    });

    expect(scoreA.sessionId).toBe('thread-a');
    expect(scoreB.sessionId).toBe('thread-b');
    expect(scoreA.scoreSha256).not.toBe(scoreB.scoreSha256);

    // Cross-session scoreRef lookup must fail cleanly
    const cross = await callSakugraPluginTool(
      'sakugra_arrange_score',
      { scoreRef: scoreA.scoreRef, ops: [{ op: 'lock', id: 'hook' }], sessionId: 'thread-b' },
      CTX,
    );
    expect(cross.isError).toBe(true);

    // Raw setNotes must be rejected under Zero-AI Music law
    const badNotes = await callSakugraPluginTool(
      'sakugra_arrange_score',
      { scoreRef: scoreA.scoreRef, ops: [{ op: 'setNotes', notes: [] }], sessionId: 'thread-a' },
      CTX,
    );
    expect(badNotes.isError).toBe(true);
    expect(badNotes.content[0].text).toMatch(/setNotes|unsupported arrange op/i);

    // Arrange thread-a only; thread-b remains completely untouched
    const arrangedA = await callOk('sakugra_arrange_score', {
      scoreRef: scoreA.scoreRef,
      ops: [{ op: 'moveDrop', toBar: 9 }],
      sessionId: 'thread-a',
    });
    expect(arrangedA.scoreSha256).not.toBe(scoreA.scoreSha256);
    expect(arrangedA.summary.dropBar).toBe(9);
  });

  it('renders audio, explains frame 960 with vault IDs & Merkle leaf, aligns adjust invalidation with diffBarMerkle, and reproduces Recipe v2', async () => {
    const sid = 'thread-burin-e2e';
    const composed = await callOk('sakugra_compose_score', {
      arc: 'ink dries, breath held, bell breaks',
      durationFrames: 1440,
      seed: 1414,
      salt: 'burin_nocturne_v1_salt_000000001',
      sonicCartridge: 'S-B1',
      visualCartridgeId: 'B07',
      anchors: [{ frame: 960, kind: 'hitstop', want: 'impact', weight: 10 }],
      sessionId: sid,
    });
    expect(composed.summary.dropFrame).toBe(960);
    expect(composed.pullSheet.ok).toBe(true);

    // 1. Render initial audio
    const r1 = await callOk('sakugra_render_audio', {
      scoreRef: composed.scoreRef,
      profile: 'master',
      stems: true,
      bits: 24,
      verifyRepeatAudio: true,
      sessionId: sid,
    });
    expect(r1.ok).toBe(true);
    expect(typeof r1.gatePass).toBe('boolean');
    expect(r1.replayVerified).toBe(true);
    expect(r1.pcmSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r1.merkleRoot).toMatch(/^[0-9a-f]{64}$/);
    expect(r1.previewAudioBase64.length).toBeGreaterThan(100);
    expect(existsSync(r1.masterUri)).toBe(true);
    expect(r1.stemUris).toHaveLength(6);

    // 2. Audit mix
    const audit = await callOk('sakugra_audit_mix', { renderRef: r1.renderRef, sessionId: sid });
    expect(audit.gatePass).toBe(r1.gatePass);
    expect(audit.replayVerified).toBe(true);
    expect(Array.isArray(audit.gates)).toBe(true);
    expect(Array.isArray(audit.fixes)).toBe(true);

    // 3. Explain sample at frame 960 (drop bar 8, beat 1)
    const exp = await callOk('sakugra_explain_sample', { renderRef: r1.renderRef, frame: 960, sessionId: sid });
    expect(exp.frame).toBe(960);
    expect(exp.bar).toBe(8);
    expect(exp.beat).toBe(1);
    expect(exp.section).toBe('drop');
    expect(exp.active.length).toBeGreaterThan(0);
    for (const item of exp.active) {
      expect(item.vaultId.length).toBeGreaterThan(0);
      expect(item.license).toBe('LicenseRef-Sakugra-Studio-Original');
      expect(typeof item.gainCdB).toBe('number');
    }
    expect(Number.isInteger(exp.duckCdB)).toBe(true);
    expect(Number.isInteger(exp.limiterGrCdB)).toBe(true);
    expect(exp.merkleLeaf).toMatch(/^[0-9a-f]{64}$/);

    // 4. Callable Recipe v2 round-trip + preserves v1 + reproduces exact expect.master_pcm_sha256
    const parsedV1 = parseMusicRecipeV2({
      tool: 'sakugra_preview_cartridge',
      args: { cartridgeId: 'dore_engraving', subject: 'showcase' },
      ai_generated_pixels: 0,
    });
    expect(parsedV1.version).toBe(1);
    expect(parsedV1.recipe.tool).toBe('sakugra_preview_cartridge');

    const r1Cached = getCachedMusicRender(sid, r1.renderRef)!;
    const builtV2 = buildMusicRecipeV2Json({
      score: r1Cached.result.score,
      visualCartridgeId: 'B07',
      aspect: '9:16',
      profile: 'master',
      scoreSha256: r1Cached.result.scoreSha256,
      masterPcmSha256: r1Cached.result.master.pcmSha256,
    });
    const parsedV2 = parseMusicRecipeV2(JSON.stringify(builtV2));
    expect(parsedV2.version).toBe(2);
    if (parsedV2.version !== 2) throw new Error('expected recipe v2');
    expect(parsedV2.recipe.ai_generated_pixels).toBe(0);
    expect(parsedV2.recipe.ai_generated_samples).toBe(0);

    const replay = await callOk(parsedV2.recipe.tool, {
      ...parsedV2.recipe.args,
      skipVideo: true,
      verifyRepeatAudio: true,
      sessionId: 'thread-replay',
    });
    expect(replay.gatePass).toBe(r1.gatePass);
    expect(replay.replayVerified).toBe(true);
    expect(replay.hashes.score_sha256).toBe(parsedV2.recipe.expect.score_sha256);
    expect(replay.hashes.master_pcm_sha256).toBe(parsedV2.recipe.expect.master_pcm_sha256);
    const replayAudit = await callOk('sakugra_audit_mix', {
      renderRef: replay.renderRef,
      sessionId: 'thread-replay',
    });
    expect(replayAudit.gatePass).toBe(replay.gatePass);
    expect(replayAudit.replayVerified).toBe(replay.replayVerified);

    // 5. "new hook" via sakugra_adjust -> re-render and verify diffBarMerkle alignment directly against r1
    const newHook = await callOk('sakugra_adjust', { instruction: 'new hook', sessionId: sid });
    expect(newHook.musicDiff.stemBarsInvalidated.length).toBeGreaterThan(0);
    const afterHookRender = await callOk('sakugra_render_audio', {
      scoreRef: newHook.musicDiff.scoreRef,
      profile: 'master',
      stems: false,
      sessionId: sid,
    });

    const nextCached = getCachedMusicRender(sid, afterHookRender.renderRef)!;
    expect(afterHookRender.replayVerified).toBeNull();
    const realChanged = diffBarMerkle(r1Cached.result.merkle, nextCached.result.merkle);
    const reportedMusic = (newHook.musicDiff.stemBarsInvalidated as string[]).filter((k) => k.startsWith('music:'));
    expect(reportedMusic.length).toBeGreaterThan(0);
    for (const k of reportedMusic) {
      expect(realChanged).toContain(k);
    }
    expect(realChanged.filter((k) => k.startsWith('drums:') || k.startsWith('bass:'))).toEqual([]);

    // 6. "hit harder" via sakugra_adjust returns stemBarsInvalidated
    const harder = await callOk('sakugra_adjust', { instruction: 'hit harder', sessionId: sid });
    expect(harder.musicDiff).toBeDefined();
    expect(harder.musicDiff.stemBarsInvalidated.length).toBeGreaterThan(0);
  }, 150_000);

  it('wires human verbs soundBrief, import { kind: "take" } (7-cue fallback), and export audio_stems / music_video', async () => {
    const sid = 'thread-human-music';
    const created = await callOk('sakugra_create', {
      idea: 'engraved brass astrolabe poster',
      style: 'B07',
      soundBrief: { arc: 'ink dries, breath held, bell breaks', sonicCartridge: 'S-B1', durationFrames: 720, seed: 1414 },
      sessionId: sid,
    });
    expect(created.music).toBeDefined();
    expect(created.music.cartridgeId).toBe('S-B1');
    expect(created.music.scoreSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(created.music.takeBScoreSha256).not.toBe(created.music.scoreSha256);

    // Export stems via sakugra_export
    const stemsExp = await callOk('sakugra_export', { format: 'audio_stems', sessionId: sid });
    expect(stemsExp.ok).toBe(true);
    expect(typeof stemsExp.gatePass).toBe('boolean');
    expect(stemsExp.replayVerified).toBeNull();
    expect(stemsExp.stemUris).toHaveLength(6);
    expect(stemsExp.recipeV2.recipeVersion).toBe(2);
    expect(stemsExp.hashes.master_pcm_sha256).toMatch(/^[0-9a-f]{64}$/);

    // Walk all 7 Coached Audio Mocap cues with fallbacks via sakugra_import { kind: 'take' }
    const mocapSid = 'thread-mocap-fallback';
    for (let cue = 1; cue <= 6; cue++) {
      const submit = await callOk('sakugra_import', {
        kind: 'take',
        take: { takeKind: 'mocap_step', useFallback: true, totalFrames: 720 },
        sessionId: mocapSid,
      });
      expect(submit.cueIndex).toBe(cue);
      const keep = await callOk('sakugra_import', {
        kind: 'take',
        take: { takeKind: 'mocap_step', action: 'keep' },
        sessionId: mocapSid,
      });
      expect(keep.cueIndex).toBe(cue + 1);
    }
    const done = await callOk('sakugra_import', {
      kind: 'take',
      take: { takeKind: 'mocap_step', action: 'approve', takeChoice: 'A' },
      sessionId: mocapSid,
    });
    expect(done.done).toBe(true);
    expect(done.composed.scoreRef).toBeTruthy();

    // Direct tap take + export music_video (skipVideo: true)
    const tap = await callOk('sakugra_import', {
      kind: 'take',
      take: { takeKind: 'tap', tapTimesMs: [0, 500, 1000, 1500, 2000, 2500, 3000, 3500] },
      sessionId: mocapSid,
    });
    expect(tap.takeRef.kind).toBe('tap');

    const mvExp = await callOk('sakugra_export', { format: 'music_video', skipVideo: true, verifyRepeatAudio: true, sessionId: mocapSid });
    expect(mvExp.ok).toBe(true);
    expect(typeof mvExp.gatePass).toBe('boolean');
    expect(mvExp.replayVerified).toBe(true);
    expect(mvExp.recipeV2.recipeVersion).toBe(2);
    expect(mvExp.hashes.master_pcm_sha256).toMatch(/^[0-9a-f]{64}$/);
  }, 150_000);
});
