/**
 * Slice 4 Verification (`cinema-sequence-mcp-export.test.ts`):
 *  - Exact 16-tool default MCP model surface preserved (zero new tool bloat)
 *  - Full MCP director sequence workflow across `sakugra_scene`, `sakugra_render`, `sakugra_audio`, `sakugra_export`
 *  - Real FFmpeg MP4 mux for BOTH `16:9` master and `9:16` smart safe-zone vertical cutdown (`worker_threads` + single-thread)
 *  - All 5 quality gates (`validateCinemaSequenceDoc`, `runTemporalGate`, Gate 10 readability, Gate 9 audio, `exactCpuProof`)
 *  - Unified `provenance.receipt.json` + C2PA v2.1 `c2pa.manifest.json` (`ai_generated_pixels: 0`, `ai_generated_samples: 0`, `trainedAlgorithmicMedia: false`)
 *  - CLI `node packages/studio-app/src/cli.ts film render <seq.json> --out <dir> --json`
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CINEMA_SEQUENCE_SCHEMA_VERSION,
  decodePng,
  type CinemaSequenceDoc,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import {
  cropFrameVerticalSafeZone,
  exportCinemaSequence,
  renderFallbackCinemaSequenceFrame,
} from '../src/film/cinemaSequenceExport.ts';
import { getHumanSession, resetHumanSessionStore } from '../src/humanSessionStore.ts';
import { getSessionSnapshot, resetSessionRuntime, watchSessionEvents } from '../src/mcp/sessionRuntime.ts';
import { callSakugraPluginTool, listTools } from '../src/mcpPluginServer.ts';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const CLI = join(REPO, 'packages/studio-app/src/cli.ts');
const ffmpeg = resolveFfmpegPath();

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'sakugra-seq-mcp-'));
});

afterEach(() => {
  resetHumanSessionStore();
  resetSessionRuntime();
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function makeTestSequence(): CinemaSequenceDoc {
  return {
    schema_version: CINEMA_SEQUENCE_SCHEMA_VERSION,
    id: 'seq_test_multi',
    slug: 'seq-test-multi',
    title: 'Copperplate Atelier Cut',
    seed: 2026,
    fps: 60,
    width: 192,
    height: 108,
    durationFrames: 48,
    aspect: '16:9',
    verticalCutdown: {
      enabled: true,
      width: 108,
      height: 192,
      safeZoneMarginFrac: 0.08,
      perShotPanX: { shot_01_open: -0.25, shot_02_eval: 0.25 },
    },
    soundBrief: {
      emotionalArc: 'steel silence breaks into luminous print',
      heroSounds: [
        { name: 'Sub Drop', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'climax sub' },
        { name: 'Impact Body', vaultAssetId: 'audio.foley.landing_thump', role: 'impact meat' },
      ],
      climaxDropFrame: 34,
      sonicCartridgeId: 'S-D1',
      gate9Profile: 'cinematic_impact',
      pullSheetSpecs: [
        { need: 'impact:sub_drop' },
        { need: 'foley:landing_thump' },
        { need: 'foley:brush_swatter' },
        { need: 'ir:stone_room' },
        { need: 'hero:custom_sigil', bespoke: true },
      ],
    },
    beatGrid: { bpm: 120, timeSigNumerator: 4, climaxDropFrame: 34 },
    shots: [
      {
        id: 'shot_01_open',
        label: 'Opening Monolith',
        act: 'Act I',
        fromFrame: 0,
        toFrame: 23,
        source: { backend: 'unified_scene', scene: { schema: 'sakugra.scene/4.0', id: 's1' } },
        cartridgeId: 'B06',
        accentCartridgeIds: ['F29'],
        verticalPanX: -0.2,
        takeB: { cartridgeId: 'B09', detail: 72 },
        camera: {
          settleHoldFrames: 4,
          keyframes: [
            { frame: 0, pos: [-0.06, 1.35, 4.35], target: [0, 0.75, 0], fovDeg: 44 },
            { frame: 19, pos: [0.02, 1.33, 4.18], target: [0, 0.75, 0], fovDeg: 42 },
          ],
        },
        transition: { kind: 'HARD_CUT' },
      },
      {
        id: 'shot_02_eval',
        label: 'Kinetic Ring',
        act: 'Act II',
        fromFrame: 24,
        toFrame: 47,
        source: {
          backend: 'eval_script',
          code: `function buildFrame(t, frame, ctx) {
            const s = sakugra.scene({ id: 'eval_s2', width: ctx.width, height: ctx.height, fps: ctx.fps, durationFrames: ctx.durationFrames, seed: ctx.seed });
            s.style('dore_engraving', { detail: 60 }).background('#141311')
             .camera({ pos: [0, 1.35, 4.5], target: [0, 0.75, 0], fovDeg: 42 })
             .addTorus({ id: 'ring', pos: [0, 0.78, 0], rotDeg: [15, frame * 2, 0], scale: 0.45, color: '#EFE6D5', partId: 1 });
            return s;
          }`,
          seed: 909,
        },
        cartridgeId: 'B06',
        heroReveal: true,
        camera: {
          settleHoldFrames: 4,
          keyframes: [
            { frame: 0, pos: [0.4, 1.4, 4.5], target: [0, 0.75, 0], fovDeg: 42 },
            { frame: 19, pos: [0, 1.35, 4.2], target: [0, 0.75, 0], fovDeg: 40 },
          ],
        },
        transition: { kind: 'WHIP_BLUR', durationFrames: 8 },
      },
    ],
    hitMarkers: [
      { id: 'hm_vac', frame: 27, kind: 'silence_vacuum', vacuumMs: 120, communicates: 'breath held before climax lock' },
      { id: 'hm_drop', frame: 34, kind: 'hero_impact', vacuumMs: 120, bloomMs: 1800, communicates: 'climax lands cleanly' },
    ],
  };
}

function assertMp4File(mp4Path: string, expectedW?: number, expectedH?: number): void {
  expect(existsSync(mp4Path), `missing MP4 ${mp4Path}`).toBe(true);
  const bytes = new Uint8Array(readFileSync(mp4Path));
  expect(bytes.byteLength).toBeGreaterThan(2048);
  expect(Buffer.from(bytes.subarray(4, 8)).toString('ascii')).toBe('ftyp');
  const probe = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', mp4Path,
  ], { encoding: 'utf8' });
  if (probe.status === 0 && expectedW && expectedH) {
    const parsed = JSON.parse(probe.stdout) as { streams?: { width?: number; height?: number }[] };
    expect(parsed.streams?.[0]?.width).toBe(expectedW);
    expect(parsed.streams?.[0]?.height).toBe(expectedH);
  }
}

describe('Sakugra v4.1 Cinema Sequence MCP Director, Parallel Mux, Gates & CLI', () => {
  it('keeps listTools("model") at the exact 16 default tools with zero tool bloat', () => {
    expect(listTools('model').map((t) => t.name)).toEqual([
      'sakugra_create', 'sakugra_adjust', 'sakugra_sketch', 'sakugra_approve',
      'sakugra_import', 'sakugra_export', 'sakugra_viewer',
      'sakugra_vfx', 'sakugra_rig', 'sakugra_blender',
      'sakugra_catalog', 'sakugra_scene', 'sakugra_eval', 'sakugra_render', 'sakugra_inspect', 'sakugra_audio',
    ]);
  });

  it('crops 16:9 frames to 9:16 distortion-free with safeZoneMarginFrac clamping and panX control', () => {
    const sW = 160, sH = 90, src = new Uint8Array(sW * sH * 4);
    for (let y = 0; y < sH; y++) {
      for (let x = 0; x < sW; x++) {
        const o = (y * sW + x) * 4;
        src[o] = Math.round((x / (sW - 1)) * 255);
        src[o + 1] = Math.round((y / (sH - 1)) * 255);
        src[o + 2] = 64;
        src[o + 3] = 255;
      }
    }
    const center = cropFrameVerticalSafeZone(src, sW, sH, 90, 160, 0, 0.08);
    const left = cropFrameVerticalSafeZone(src, sW, sH, 90, 160, -1, 0.08);
    const right = cropFrameVerticalSafeZone(src, sW, sH, 90, 160, 1, 0.08);
    expect(center.byteLength).toBe(90 * 160 * 4);
    const midIdx = (80 * 90 + 45) * 4;
    expect(left[midIdx]).toBeLessThan(center[midIdx]);
    expect(right[midIdx]).toBeGreaterThan(center[midIdx]);
    // Respects safeZoneMarginFrac: panX=-1 does not touch x=0 edge (red channel > 0 at dx=0)
    expect(left[0]).toBeGreaterThan(0);
    expect(right[(80 * 90 + 89) * 4]).toBeLessThan(255);
  });

  it('drives the full MCP sequence flow (init -> upsert -> transition -> hitMarker -> contact_sheet -> microburst -> pass_peel -> audio -> export_sequence)', async () => {
    const sid = 'seq-mcp-flow';
    const ctx = { exportRoot: workDir };

    // 1. init_sequence (starts with 1 shot)
    const initRes = await callSakugraPluginTool('sakugra_scene', {
      action: 'init_sequence',
      sessionId: sid,
      sequence: {
        id: 'mcp_director_seq',
        slug: 'mcp-director-seq',
        title: 'Director Proof Sequence',
        width: 192,
        height: 108,
        durationFrames: 24,
        seed: 777,
        shots: [makeTestSequence().shots[0]],
        soundBrief: { ...makeTestSequence().soundBrief, climaxDropFrame: 17 },
        beatGrid: { bpm: 120, timeSigNumerator: 4, climaxDropFrame: 17 },
        hitMarkers: [{ id: 'hm_init', frame: 6, kind: 'riser', riserMs: 300, communicates: 'opening tension swell' }],
      },
    }, ctx);
    expect(initRes.isError, initRes.content[0]?.text).not.toBe(true);
    expect(initRes.structured.kind).toBe('sequence_init');
    expect(initRes.structured.ai_generated_pixels).toBe(0);
    expect((initRes.structured.timeline as { shots: unknown[] }).shots).toHaveLength(1);

    // Live viewer timeline event was emitted on sessionRuntime
    const watch = await watchSessionEvents(sid, 0, 0);
    expect(watch.events.some((e) => e.phase === 'timeline_updated')).toBe(true);

    // 2. upsert_shot (append Shot 2 contiguously)
    const upRes = await callSakugraPluginTool('sakugra_scene', {
      action: 'upsert_shot',
      sessionId: sid,
      shot: {
        id: 'shot_02_eval',
        label: 'Eval Ring Shot',
        durationFrames: 24,
        cartridgeId: 'B06',
        heroReveal: true,
        source: makeTestSequence().shots[1].source,
        camera: makeTestSequence().shots[1].camera,
      },
    }, ctx);
    expect(upRes.isError, upRes.content[0]?.text).not.toBe(true);
    expect(upRes.structured.shotCount).toBe(2);
    expect(upRes.structured.durationFrames).toBe(48);

    // 3. set_transition
    const trRes = await callSakugraPluginTool('sakugra_scene', {
      action: 'set_transition',
      sessionId: sid,
      shotId: 'shot_02_eval',
      transition: { kind: 'AOV_PEEL', durationFrames: 12, wipeAxis: 'x' },
    }, ctx);
    expect(trRes.isError, trRes.content[0]?.text).not.toBe(true);
    expect((trRes.structured.transition as { kind: string }).kind).toBe('AOV_PEEL');

    // 4. add_hit_marker (valid + invalid vacuum rejection)
    const hmBad = await callSakugraPluginTool('sakugra_scene', {
      action: 'add_hit_marker',
      sessionId: sid,
      hitMarker: { id: 'hm_bad', frame: 30, kind: 'silence_vacuum', vacuumMs: 420, communicates: 'too long' },
    }, ctx);
    expect(hmBad.isError).toBe(true);

    const hmRes = await callSakugraPluginTool('sakugra_scene', {
      action: 'add_hit_marker',
      sessionId: sid,
      hitMarker: { id: 'hm_drop', frame: 34, kind: 'hero_impact', vacuumMs: 120, communicates: 'climax lands on cut' },
    }, ctx);
    expect(hmRes.isError, hmRes.content[0]?.text).not.toBe(true);

    // get_sequence
    const getRes = await callSakugraPluginTool('sakugra_scene', { action: 'get_sequence', sessionId: sid }, ctx);
    expect(getRes.isError).not.toBe(true);
    expect((getRes.structured.sequence as CinemaSequenceDoc).shots).toHaveLength(2);

    // 5. sakugra_render: contact_sheet, microburst, sequence_frame, sequence_pass_peel
    const csRes = await callSakugraPluginTool('sakugra_render', { action: 'render_contact_sheet', sessionId: sid, width: 160, height: 90 }, ctx);
    expect(csRes.isError, csRes.content[0]?.text).not.toBe(true);
    expect((csRes.structured.tiles as unknown[])).toHaveLength(2);
    const csImg = csRes.content.find((c): c is { type: 'image'; mimeType: string; data: string } => c.type === 'image')!;
    expect(decodePng(new Uint8Array(Buffer.from(csImg.data, 'base64'))).width).toBeGreaterThan(300);

    const mbRes = await callSakugraPluginTool('sakugra_render', { action: 'render_microburst', sessionId: sid, frame: 24, width: 144, height: 82 }, ctx);
    expect(mbRes.isError, mbRes.content[0]?.text).not.toBe(true);
    expect((mbRes.structured.frames as number[])).toHaveLength(12);

    const frRes = await callSakugraPluginTool('sakugra_render', { action: 'sequence_frame', sessionId: sid, frame: 6, width: 192, height: 108 }, ctx);
    expect(frRes.isError).not.toBe(true);
    expect(frRes.structured.shotId).toBe('shot_01_open');

    const peelRes = await callSakugraPluginTool('sakugra_render', { action: 'sequence_pass_peel', sessionId: sid, frame: 28, width: 160, height: 90 }, ctx);
    expect(peelRes.isError, peelRes.content[0]?.text).not.toBe(true);
    const snapBeforeAudio = getSessionSnapshot(sid) as { passMap: Record<string, string> };
    for (const pn of ['contact_sheet', 'microburst', 'final', 'base_tone', 'normal', 'shadow', 'print']) {
      expect(snapBeforeAudio.passMap[pn], `missing passMap.${pn}`).toBeDefined();
    }

    // 6. sakugra_audio: compile_sequence_audio
    const audRes = await callSakugraPluginTool('sakugra_audio', { action: 'compile_sequence_audio', sessionId: sid }, ctx);
    expect(audRes.isError, audRes.content[0]?.text).not.toBe(true);
    expect(audRes.structured.ai_generated_samples).toBe(0);
    expect(audRes.structured.pullSheetOk).toBe(true);
    expect(getHumanSession(sid).cinemaSequenceAudio?.envelopes?.totalFrames).toBe(48);
    const snapAfterAudio = getSessionSnapshot(sid) as { passMap: Record<string, string> };
    expect(snapAfterAudio.passMap.gate9_plate).toBeDefined();
    expect(snapAfterAudio.passMap.audio_preview).toBeDefined();

    // 7. sakugra_export: format='export_sequence' (16:9 + 9:16 + exactCpuProof + explodedProofPack + workers=2)
    if (ffmpeg) {
      const expRes = await callSakugraPluginTool('sakugra_export', {
        format: 'export_sequence',
        sessionId: sid,
        name: 'mcp_director_export',
        width: 192,
        height: 108,
        workers: 2,
        verticalCutdown: { enabled: true, width: 108, height: 192, safeZoneMarginFrac: 0.08 },
        exactCpuProof: true,
        explodedProofPack: true,
      }, ctx);
      expect(expRes.isError, expRes.content[0]?.text).not.toBe(true);
      const s = expRes.structured as Record<string, unknown>;
      expect(s.ok, JSON.stringify(s.gates)).toBe(true);
      expect(s.ai_generated_pixels).toBe(0);
      expect(s.ai_generated_samples).toBe(0);
      expect(s.receiptVerified).toBe(true);

      assertMp4File(String(s.masterMp4Path), 192, 108);
      assertMp4File(String(s.verticalMp4Path), 108, 192);

      const gates = s.gates as {
        temporal: { pass: boolean; cutsExempt: number[] };
        temporalVertical: { pass: boolean };
        readability: { ok: boolean; samples: unknown[] };
        audio: { gate9Pass: boolean; pullSheetOk: boolean; truePeakDbTp: number };
        exactCpuProof: { verified: boolean; checkedFrames: number[] };
      };
      expect(gates.temporal.pass).toBe(true);
      expect(gates.temporal.cutsExempt).toContain(24);
      expect(gates.temporalVertical.pass).toBe(true);
      expect(gates.readability.ok).toBe(true);
      expect(gates.readability.samples).toHaveLength(2);
      expect(gates.audio.gate9Pass).toBe(true);
      expect(gates.audio.pullSheetOk).toBe(true);
      expect(gates.audio.truePeakDbTp).toBeLessThanOrEqual(-0.95);
      expect(gates.exactCpuProof.verified).toBe(true);

      const receiptJson = JSON.parse(readFileSync(String(s.provenancePath), 'utf8'));
      expect(receiptJson.zero_ai_attestation.ai_generated_pixels).toBe(0);

      const c2paJson = JSON.parse(readFileSync(String(s.c2paPath), 'utf8'));
      expect(c2paJson.manifest_format).toBe('sakugra.c2pa-jsonld/2.1');
      expect(c2paJson.assertions[0].data.actions[0].parameters.trainedAlgorithmicMedia).toBe(false);
      expect(c2paJson.assertions[0].data.actions[0].parameters.ai_generated_pixels).toBe(0);
      expect(c2paJson.assertions[0].data.actions[0].parameters.ai_generated_samples).toBe(0);
      const seqAssert = (c2paJson.assertions as { label: string; data: Record<string, unknown> }[]).find((a) => a.label === 'org.sakugra.cinema_sequence');
      expect(seqAssert).toBeDefined();
      expect(seqAssert!.data.trainedAlgorithmicMedia).toBe(false);
      expect(Object.keys(seqAssert!.data.shot_merkle_hashes as object)).toEqual(['shot_01_open', 'shot_02_eval']);
      expect(Object.keys(seqAssert!.data.eval_script_sha256s as object)).toEqual(['shot_02_eval']);
      expect(Object.keys(seqAssert!.data.vault_audio_stem_sha256s as object)).toHaveLength(2);

      const proofPack = s.explodedProofPack as { files: Record<string, string> };
      for (const key of ['baseTone', 'normalsShadow', 'clothKeypose', 'cartridgePrint', 'proofCard4up']) {
        expect(existsSync(proofPack.files[key]), `missing ${key}`).toBe(true);
        expect(decodePng(new Uint8Array(readFileSync(proofPack.files[key]))).width).toBeGreaterThan(60);
      }
    }
  }, 60_000);

  it('supports injectable renderFrame and rejects exactCpuProof drift', async () => {
    if (!ffmpeg) return;
    const doc = makeTestSequence();
    let calls = 0;
    const driftingRenderer: typeof renderFallbackCinemaSequenceFrame = (d, f, o) => {
      const p = renderFallbackCinemaSequenceFrame(d, f, o);
      calls++;
      if (calls > doc.durationFrames && f === 0) {
        const mutated = p.finalRgba.slice();
        mutated[0] = (mutated[0] + 37) & 255;
        return { ...p, finalRgba: mutated };
      }
      return p;
    };
    await expect(exportCinemaSequence({
      doc,
      outDir: join(workDir, 'drift_check'),
      width: 128,
      height: 72,
      workers: 1,
      exactCpuProof: true,
      renderFrame: driftingRenderer,
    })).rejects.toThrow(/exactCpuProof failed/);
  }, 30_000);

  it('runs CLI `node packages/studio-app/src/cli.ts film render <tmp-seq.json> --out <tmpOut> --json` end-to-end', () => {
    if (!ffmpeg) return;
    const seqFile = join(workDir, 'cli_seq.json');
    const outDir = join(workDir, 'cli_film_out');
    writeFileSync(seqFile, `${JSON.stringify(makeTestSequence(), null, 2)}\n`, 'utf8');

    const run = spawnSync(
      process.execPath,
      [CLI, 'film', 'render', seqFile, '--out', outDir, '--width', '192', '--height', '108', '--vertical', '--workers', '2', '--contact-sheet', '--microburst', '--exact-cpu-proof', '--json'],
      { cwd: REPO, encoding: 'utf8', timeout: 60_000 },
    );
    expect(run.status, `stderr: ${run.stderr}\nstdout: ${run.stdout}`).toBe(0);
    const parsed = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(parsed.ok).toBe(true);
    expect(parsed.receiptVerified).toBe(true);
    expect(parsed.ai_generated_pixels).toBe(0);
    expect(parsed.ai_generated_samples).toBe(0);
    assertMp4File(String(parsed.masterMp4Path), 192, 108);
    assertMp4File(String(parsed.verticalMp4Path), 108, 192);
    expect(existsSync(String(parsed.contactSheetPath))).toBe(true);
    expect(existsSync(String(parsed.microburstPath))).toBe(true);
    expect(existsSync(String(parsed.provenancePath))).toBe(true);
    expect(existsSync(String(parsed.c2paPath))).toBe(true);
  }, 60_000);
});
