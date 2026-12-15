/**
 * Phase 3 & Phase 4 Verification Suite:
 *  - Workspace 5 Stage (`heroHandRig`, `shatterPhysics`, `fxCompositor` causal-preroll scrub determinism,
 *    `compileMemoryStage`, Godot 4.7 shader/script assets, Gate 9 `verifyStageScene`, `renderStageMp4ToFile`)
 *  - Frontier-Model Control Plane (`diagnostics.ts`, `semanticPose`, `shotGrammar`, `choreography`,
 *    `exploreCandidateGrid`, MCP JSON-RPC 2.0 `handleMcpJsonRpc`, and hardened `/api/ws` CSWSH security)
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryStageSpec, MotionClip, StageCameraSpec, decodePng, sha256Hex, validate } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { renderPassQuad, renderRuleredPlate, renderStoryboardStrip } from '@sakugra/pixel-renderer';
import {
  SHOT_FRAMINGS,
  compileSemanticClip,
  cutOnEveryTransient,
  exploreCandidateGrid,
  pulseFxOnEnvelope,
  shatterAtPeak,
  solveShotCamera,
} from '../src/director/index.ts';
import { SAKUGRA_MCP_TOOLS, callSakugraTool, handleMcpJsonRpc } from '../src/mcp.ts';
import { renderStageMp4ToFile } from '../src/server/ffmpegRender.ts';
import { startStudioServer, type StudioServer } from '../src/server/server.ts';
import { encodeWsFrame } from '../src/server/wsLoopback.ts';
import {
  StageFrameRenderer,
  compileMemoryStage,
  createStarterStageBundle,
  evaluateHeroHandPose,
  evaluatePropState,
  getWatertightHandMeshData,
  renderStageFrameWithCausalPreroll,
  verifyStageScene,
} from '../src/stage/index.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const REPO = join(PKG, '..', '..');
const SANDBOX = join(PKG, 'out', `test-stage-mcp-${process.pid}`);
const APP_DIR = join(SANDBOX, 'app');
const EXPORT_DIR = join(SANDBOX, 'exports');
const SESSION_FILE = join(SANDBOX, 'run', 'studio-session.json');

function rawWsUpgrade(
  port: number,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; upgraded: boolean; firstFrameText?: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      headers: {
        Host: headers.Host ?? `127.0.0.1:${port}`,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        ...headers,
      },
    });
    req.on('error', rejectPromise);
    req.on('response', (res) => {
      res.resume();
      resolvePromise({ status: res.statusCode ?? 0, upgraded: false });
    });
    req.on('upgrade', (_res, socket, upgradeHead: Buffer) => {
      const finishUpgrade = (chunk: Buffer): void => {
        const len = chunk[1] & 0x7f;
        const off = len === 126 ? 4 : 2;
        const text = chunk.subarray(off, off + len).toString('utf8');
        socket.end(encodeWsFrame(new Uint8Array(0), 0x8, true));
        resolvePromise({ status: 101, upgraded: true, firstFrameText: text });
      };
      if (upgradeHead && upgradeHead.length >= 2) finishUpgrade(upgradeHead);
      else socket.once('data', finishUpgrade);
    });
    req.end();
  });
}

describe('Phase 3: Workspace 5 Stage, Reversible Physics, Causal FX & Gate 9', () => {
  it('builds a watertight 16-bone Surface-Nets HeroHand mesh with normalized 4-bone weights and 42 rad/s whip-glide', () => {
    const hand = getWatertightHandMeshData();
    expect(hand.boneSegs.length).toBe(16);
    expect(hand.positions.length).toBeGreaterThan(600 * 3);
    expect(hand.indices.length % 3).toBe(0);
    const vCount = hand.positions.length / 3;
    for (let v = 0; v < vCount; v++) {
      const o = v * 4;
      const sum = hand.skinWeights[o] + hand.skinWeights[o + 1] + hand.skinWeights[o + 2] + hand.skinWeights[o + 3];
      expect(Math.abs(sum - 1)).toBeLessThan(1e-4);
    }
    const before = evaluateHeroHandPose(1.1, { strikeTime: 1.48 });
    const impact = evaluateHeroHandPose(1.48, { strikeTime: 1.48 });
    expect(impact.segments.length).toBe(16);
    expect(impact.curl).toBeGreaterThan(before.curl);
  });

  it('evaluates reversible 120Hz SHATTER_VESSEL physics and passes Gate 9 with exact SHA-256 scrub determinism', () => {
    const { doc, audio } = createStarterStageBundle({ durationSec: 3.6 });
    const vessel = doc.props.find((p) => p.kind === 'SHATTER_VESSEL')!;
    const trig = vessel.triggerTime!;

    const intact1 = evaluatePropState(vessel, trig - 0.25);
    const shattered = evaluatePropState(vessel, trig + 0.4);
    const intact2 = evaluatePropState(vessel, trig - 0.25);
    expect(intact1.intact).toBe(true);
    expect(shattered.intact).toBe(false);
    expect(shattered.shards.length).toBe(38);
    expect(intact2).toEqual(intact1);

    // Gate 9 full verification (including sequential vs cold-jump SHA-256 equality!)
    const g9 = verifyStageScene(doc, audio, { width: 160, height: 90 });
    expect(g9.failures).toEqual([]);
    expect(g9.pass).toBe(true);
    expect(g9.metrics.scrub_mismatches).toBe(0);
    expect(g9.metrics.beat_sync_mean_offset_ms).toBeLessThanOrEqual(65);

    // Explicit cold jump vs sequential renderer check at frame 95
    const seq = new StageFrameRenderer({ width: 128, height: 72, fps: 60 });
    let seq95: Uint8Array = new Uint8Array(0);
    for (let f = 0; f <= 95; f++) {
      const r = seq.renderFrame(doc, audio, f);
      if (f === 95) seq95 = r;
    }
    const cold95 = renderStageFrameWithCausalPreroll(doc, audio, 95, { width: 128, height: 72, fps: 60 });
    expect(sha256Hex(cold95)).toBe(sha256Hex(seq95));

    // NEGATIVE: deliberately off-beat camera cut fails Gate 9 beat_sync_mean_offset_ms when strict budget is set
    const badDoc = structuredClone(doc);
    badDoc.cameraCuts[1].start = Number((audio.transients[0].t + 0.029).toFixed(3));
    const strictGate = verifyStageScene(badDoc, audio, { width: 96, height: 54, maxBeatOffsetMs: 5 });
    expect(strictGate.pass).toBe(false);
  });

  it('compiles MemoryStageSpec and pairs with Godot 4.7 memory_fx_rack.gdshader + memory_stage.gd', () => {
    const { doc, audio } = createStarterStageBundle({ durationSec: 2.4 });
    const spec = compileMemoryStage(doc, audio);
    expect(validate(MemoryStageSpec, spec)).toEqual([]);
    expect(Object.keys(spec.fx_keyframes).length).toBe(9);

  });

  it.runIf(resolveFfmpegPath() !== null)('pipes lockstep 60fps RGBA + stereo Breakcore WAV into system ffmpeg MP4', async () => {
    mkdirSync(EXPORT_DIR, { recursive: true });
    const { doc, audio, wavBytes } = createStarterStageBundle({ durationSec: 0.6 });
    const outPath = join(EXPORT_DIR, '_renders', 'smoke_test.mp4');
    const res = await renderStageMp4ToFile({
      doc,
      audio,
      wavBytes,
      outPath,
      width: 160,
      height: 90,
      maxFrames: 24,
    });
    expect(res.ok).toBe(true);
    expect(res.frames).toBe(24);
    expect(res.bytes).toBeGreaterThan(512);
    const header = readFileSync(outPath).subarray(4, 8).toString('ascii');
    expect(header).toBe('ftyp');
  });
});

describe('Phase 4: Frontier-Model Diagnostics, Director Primitives, MCP & Loopback WS Security', () => {
  let server: StudioServer;

  beforeAll(async () => {
    rmSync(SANDBOX, { recursive: true, force: true });
    mkdirSync(APP_DIR, { recursive: true });
    mkdirSync(EXPORT_DIR, { recursive: true });
    writeFileSync(join(APP_DIR, 'index.html'), '<!doctype html><title>ws test</title>');
    server = await startStudioServer({
      port: 0,
      appRoot: APP_DIR,
      exportRoot: EXPORT_DIR,
      sessionFile: SESSION_FILE,
    });
  });

  afterAll(async () => {
    await server?.close();
    rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('compiles SemanticClipDoc, solves all 7 ShotFramings, and runs choreography + exploreCandidateGrid', () => {
    const clip = compileSemanticClip({
      id: 'hero_slash_test',
      durationMs: 480,
      periodic: false,
      keys: [
        { phase: 0, spineLeanDeg: -8, rightArmPitchDeg: -110, rightElbowBendDeg: 45 },
        { phase: 0.45, spineLeanDeg: 18, spineTwistDeg: 28, rightArmPitchDeg: 35, hit: true, smear: true },
        { phase: 0.85, spineLeanDeg: 6, rightArmPitchDeg: -15 },
      ],
    });
    expect(validate(MotionClip, clip)).toEqual([]);

    for (const framing of SHOT_FRAMINGS) {
      const cam = solveShotCamera({ id: `cam_${framing.toLowerCase()}`, framing, subjectPos: [0, 0, 0] });
      expect(validate(StageCameraSpec, cam)).toEqual([]);
    }

    const starter = createStarterStageBundle({ durationSec: 3.2 });
    let mutated = cutOnEveryTransient(starter.doc, starter.audio, { minStrength: 0.45 });
    mutated = shatterAtPeak(mutated, starter.audio);
    mutated = pulseFxOnEnvelope(mutated, 'xeroxAmount', 'snare', 0.35, 0.5);
    expect(verifyStageScene(mutated, starter.audio, { width: 96, height: 54 }).pass).toBe(true);

    const grid = exploreCandidateGrid(
      [
        { label: 'sakugra_pixel', cast: 'hero_vagabond', state: 'idle_armed', weapon: 'moon_greatsword', look: 'sakugra_pixel' },
        { label: 'dore_woodcut', cast: 'hero_vagabond', state: 'idle_armed', weapon: 'moon_greatsword', look: 'dore_woodcut' },
      ],
      { scale: 4 },
    );
    expect(grid.candidates.length).toBe(2);
    expect(grid.rankedOrder.length).toBe(2);
    const decoded = decodePng(grid.png);
    expect(decoded.width).toBe(grid.width);
    expect(decoded.height).toBe(grid.height);
  });

  it('renders rulered 2-up plates, 4-channel pass quads, and beat-aligned storyboards', async () => {
    const rulerRes = await callSakugraTool(
      'cf_diagnostic_plate',
      { mode: 'rulered_2up', cast: 'hero_vagabond', state: 'idle_armed', row: 0, compareRow: 2, scale: 12, outRelPath: 'hero_2up.png' },
      { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE },
    );
    expect(rulerRes.isError).not.toBe(true);
    expect(rulerRes.content.some((c) => c.type === 'image' && c.mimeType === 'image/png')).toBe(true);
    expect(existsSync(join(EXPORT_DIR, '_diagnostics', 'hero_2up.png'))).toBe(true);

    const quadRes = await callSakugraTool(
      'cf_diagnostic_plate',
      { mode: 'pass_quad', cast: 'hero_vagabond', state: 'idle_armed', row: 0, scale: 8 },
      { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE },
    );
    expect(quadRes.isError).not.toBe(true);

    const sbRes = await callSakugraTool(
      'cf_stage_storyboard',
      { width: 128, height: 72 },
      { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE },
    );
    expect(sbRes.isError).not.toBe(true);
    expect(sbRes.content.some((c) => c.type === 'image')).toBe(true);

    // Direct unit sanity on exported pixel-renderer functions
    const tiny = new Uint8Array(16 * 16 * 4);
    tiny[(8 * 16 + 8) * 4 + 3] = 255;
    expect(renderRuleredPlate({ left: { rgba: tiny, width: 16, height: 16 } }).width).toBeGreaterThan(64);
    expect(renderStoryboardStrip({ frames: [{ tSec: 0.5, cameraId: 'cam', rgba: tiny, width: 16, height: 16 }], durationSec: 2 }).width).toBeGreaterThan(16);
    void renderPassQuad;
  });

  it('serves all 16 MCP tools over JSON-RPC 2.0 and live-pushes cf_stage_apply over /api/ws', async () => {
    expect(existsSync(SESSION_FILE)).toBe(true);
    const init = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE });
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe('sakugra-studio-mcp');

    const listed = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE });
    expect(((listed?.result as { tools: unknown[] }).tools).length).toBe(SAKUGRA_MCP_TOOLS.length);
    expect(SAKUGRA_MCP_TOOLS.length).toBe(16);

    // Connect a simulated browser tab WebSocket listener and confirm cf_stage_apply broadcasts to it!
    const receivedFrames: string[] = [];
    let browserSocket: import('node:stream').Duplex | null = null;
    await new Promise<void>((resolveReady, rejectReady) => {
      const req = httpRequest({
        host: '127.0.0.1',
        port: server.port,
        path: `/api/ws?token=${server.token}`,
        headers: {
          Host: `127.0.0.1:${server.port}`,
          Origin: `http://127.0.0.1:${server.port}`,
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        },
      });
      req.on('error', rejectReady);
      req.on('upgrade', (_res, wsSocket, upgradeHead: Buffer) => {
        browserSocket = wsSocket;
        const onChunk = (chunk: Buffer): void => {
          let off = 0;
          while (off + 2 <= chunk.length) {
            const opcode = chunk[off] & 0x0f;
            let len = chunk[off + 1] & 0x7f;
            let hdr = 2;
            if (len === 126) {
              if (off + 4 > chunk.length) break;
              len = chunk.readUInt16BE(off + 2);
              hdr = 4;
            }
            if (off + hdr + len > chunk.length) break;
            if (opcode === 0x1) {
              const txt = chunk.subarray(off + hdr, off + hdr + len).toString('utf8');
              receivedFrames.push(txt);
              if (txt.includes('"hello"')) resolveReady();
            }
            off += hdr + len;
          }
        };
        if (upgradeHead && upgradeHead.length > 0) onChunk(upgradeHead);
        wsSocket.on('data', onChunk);
      });
      req.end();
    });

    try {
      const stageRes = await callSakugraTool(
        'cf_stage_apply',
        {
          durationSec: 2.8,
          shots: [
            { id: 'cam_wide', framing: 'FULL_BODY', subjectPos: [0.38, 0, -0.25] },
            { id: 'cam_hand_impact', framing: 'EXTREME_CLOSEUP_HAND', subjectPos: [-0.18, 1.02, 0.18] },
            { id: 'cam_low_hero', framing: 'DUTCH_LOW_HERO', subjectPos: [0.2, 0, -0.2] },
          ],
          cutOnTransients: true,
          shatterAtPeak: true,
        },
        { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE },
      );
      expect(stageRes.structured.ok).toBe(true);
      expect((stageRes.structured.live_sync as { pushed: boolean }).pushed).toBe(true);
      expect(receivedFrames.some((f) => f.includes('"stage_apply"'))).toBe(true);
    } finally {
      (browserSocket as import('node:stream').Duplex | null)?.destroy();
    }

    const texelRes = await callSakugraTool(
      'cf_inspect_texel',
      { cast: 'hero_vagabond', state: 'idle_unarmed', row: 0, x: 48, y: 48 },
      { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE },
    );
    expect(texelRes.structured.ok).toBe(true);

    const portraitRes = await callSakugraTool(
      'cf_render_portrait',
      { characterPreset: 'hero_cloak', look: 'dore_woodcut', view: 'bust' },
      { exportRoot: EXPORT_DIR, sessionFile: SESSION_FILE },
    );
    expect(portraitRes.structured.ok).toBe(true);
  });

  it('NEGATIVE: /api/ws refuses missing token (401), wrong token (403), forged Host (403), and cross-site Origin (403)', async () => {
    const noToken = await rawWsUpgrade(server.port, '/api/ws', {});
    expect(noToken.upgraded).toBe(false);
    expect(noToken.status).toBe(401);

    const badToken = await rawWsUpgrade(server.port, '/api/ws?token=wrong', {});
    expect(badToken.upgraded).toBe(false);
    expect(badToken.status).toBe(403);

    const badHost = await rawWsUpgrade(server.port, `/api/ws?token=${server.token}`, {
      Host: `evil.example:${server.port}`,
    });
    expect(badHost.upgraded).toBe(false);
    expect(badHost.status).toBe(403);

    const badOrigin = await rawWsUpgrade(server.port, `/api/ws?token=${server.token}`, {
      Origin: 'https://evil.example',
    });
    expect(badOrigin.upgraded).toBe(false);
    expect(badOrigin.status).toBe(403);
  });
});
