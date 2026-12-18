/**
 * Wave 4 Native Creative MCP Tools & SoundFont Bridge Test Suite:
 *  - `sakugra_vfx`: composable VfxPassGraph, pass-peel streaming into `SessionMediaStore`, Zero-AI receipt
 *  - `sakugra_rig`: 6-shape-key wet lip-sync, C2 arc + motion-trail QA plate PNG, analytic AABB anti-clipping check, blueprint
 *  - `sakugra_blender`: sanitized probe + 3-shard RDNA 4 safe planning (`use_hiprt=False`, `<= 32` shader guard)
 *  - `soundfontBridge`: deterministic SMF Type-0 MIDI encoding + live FluidSynth 48 kHz WAV render when present
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng, sha256Hex } from '@sakugra/contracts';
import { encodeSmfType0, probeSoundfontRenderers, renderMidiViaSoundfont } from '@sakugra/sfx-foley/soundfont';
import { callSakugraPluginTool } from '../src/mcpPluginServer.ts';

describe('Wave 4: Native Creative MCP Tools (sakugra_vfx, sakugra_rig, sakugra_blender)', () => {
  it('sakugra_vfx runs composable VFX pass graphs and streams pass peels into isolated thread media', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-vfx-mcp-'));
    try {
      const sid = `vfx_thread_${Date.now()}`;
      const created = await callSakugraPluginTool('sakugra_create', { idea: 'rainy rooftop samurai poster', style: 'B10', sessionId: sid }, { exportRoot: tmp });
      expect(created.isError).not.toBe(true);

      const vfx = await callSakugraPluginTool(
        'sakugra_vfx',
        {
          look: 'cel_halftone',
          optical: 'minidv_2000s',
          celCard: 'cel_slash',
          intensity: 0.85,
          seed: 42,
          capturePassPeels: true,
          sessionId: sid,
        },
        { exportRoot: tmp },
      );
      expect(vfx.isError, vfx.content[0]?.text).not.toBe(true);
      expect(vfx.structured.ok).toBe(true);
      expect(vfx.structured.verified).toBe(true);
      expect(vfx.structured.ai_generated_pixels).toBe(0);
      expect(vfx.structured.passesApplied).toEqual([
        'aov_style:cel_halftone',
        'optical:minidv_2000s',
        'cel_card:cel_slash',
      ]);
      const peels = vfx.structured.passPeels as Array<{ mediaId: string; passName: string }>;
      expect(peels.map((p) => p.passName)).toContain('final');
      expect(peels.map((p) => p.passName)).toContain('aov_style:cel_halftone');

      // Verify media can be retrieved through app-only sakugra_app_media strictly for that thread
      const fetched = await callSakugraPluginTool('sakugra_app_media', { sessionId: sid, mediaId: peels[peels.length - 1].mediaId });
      expect(fetched.isError).not.toBe(true);
      const media = fetched.structured.media as { mimeType: string; dataBase64: string };
      expect(media.mimeType).toBe('image/png');
      const pngBytes = new Uint8Array(Buffer.from(media.dataBase64, 'base64'));
      expect(decodePng(pngBytes).width).toBe(vfx.structured.width);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);

  it('sakugra_rig supports lip_sync, c2_arc QA plate, analytic clearance_check, and rig_blueprint', async () => {
    const sid = `rig_thread_${Date.now()}`;

    const lip = await callSakugraPluginTool('sakugra_rig', { action: 'lip_sync', phrase: 'hello sakugra', fps: 24, durationSec: 1.0, sessionId: sid });
    expect(lip.isError).not.toBe(true);
    const tl = lip.structured.timeline as { shapeKeys: string[]; lookaheadFrames: number; vibratoHz: number; frames: unknown[] };
    expect(tl.shapeKeys).toHaveLength(6);
    expect(tl.lookaheadFrames).toBe(2);
    expect(tl.vibratoHz).toBe(6);
    expect(tl.frames).toHaveLength(24);

    const arc = await callSakugraPluginTool('sakugra_rig', {
      action: 'c2_arc',
      waypoints: [[0, 0, 0], [0.4, 0.8, 0.2], [1, 0.2, 0]],
      frames: 20,
      settleFrames: 4,
      sessionId: sid,
    });
    expect(arc.isError).not.toBe(true);
    expect(arc.structured.settleFrames).toBe(4);
    expect(typeof arc.structured.qaPlateMediaId).toBe('string');
    const arcMedia = await callSakugraPluginTool('sakugra_app_media', { sessionId: sid, mediaId: arc.structured.qaPlateMediaId });
    expect(arcMedia.isError).not.toBe(true);
    const arcItem = arcMedia.structured.media as { mimeType: string; dataBase64: string };
    const arcPng = decodePng(new Uint8Array(Buffer.from(arcItem.dataBase64, 'base64')));
    expect([arcPng.width, arcPng.height]).toEqual([480, 270]);

    const clipBad = await callSakugraPluginTool('sakugra_rig', {
      action: 'clearance_check',
      boxes: [
        { id: 'left_hand', group: 'actor', min: [0, 0, 0], max: [0.3, 0.3, 0.3] },
        { id: 'desk_edge', group: 'prop', min: [0.2, 0.1, 0.1], max: [0.8, 0.5, 0.5] },
      ],
      sessionId: sid,
    });
    expect(clipBad.structured.ok).toBe(false);
    expect((clipBad.structured.collisions as Array<{ a: string; b: string; penetrationM: number }>)[0]).toMatchObject({
      a: 'left_hand',
      b: 'desk_edge',
      penetrationM: 0.1,
    });

    const bp = await callSakugraPluginTool('sakugra_rig', { action: 'rig_blueprint', rigType: 'human_rig_builder', sessionId: sid });
    expect(bp.structured.ok).toBe(true);
    expect((bp.structured.blueprint as { script: string }).script).toContain('human_rig_builder.py');
  });

  it('sakugra_blender probes sanitized Blender health and plans 3-shard RDNA 4 safe scripts', async () => {
    const sid = `blender_thread_${Date.now()}`;
    const probe = await callSakugraPluginTool('sakugra_blender', { action: 'probe', sessionId: sid });
    expect(probe.isError).not.toBe(true);
    expect((probe.structured.rdna4SafeDefaults as { useHiprt: boolean; maxShadersSafe: number })).toMatchObject({
      useHiprt: false,
      maxShadersSafe: 32,
    });

    const plan = await callSakugraPluginTool('sakugra_blender', {
      action: 'plan_shards',
      engine: 'cycles_hip',
      startFrame: 1,
      endFrame: 9,
      shardCount: 3,
      sessionId: sid,
    });
    expect(plan.isError).not.toBe(true);
    expect((plan.structured.shards as unknown[])).toHaveLength(3);
    expect(String(plan.structured.pythonScript)).toContain('prefs.use_hiprt = bool(job.get("useHiprt", False))');
    expect(String(plan.structured.pythonScript)).toContain('SAKUGRA_SHADER_AUDIT_WARN');
  });

  it('soundfontBridge encodes deterministic SMF Type-0 MIDI and renders real 48 kHz WAV via FluidSynth when available', () => {
    const notes = [
      { midi: 60, startSec: 0.0, durationSec: 0.4, velocity: 96 },
      { midi: 64, startSec: 0.25, durationSec: 0.4, velocity: 90 },
      { midi: 67, startSec: 0.5, durationSec: 0.5, velocity: 92 },
    ];
    const m1 = encodeSmfType0(notes, { bpm: 120, program: 0 });
    const m2 = encodeSmfType0(notes, { bpm: 120, program: 0 });
    expect(sha256Hex(m1)).toBe(sha256Hex(m2));
    expect(String.fromCharCode(...m1.subarray(0, 4))).toBe('MThd');

    const probe = probeSoundfontRenderers();
    if (!probe.fluidsynth || !probe.defaultSf2) return;
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-sf2-test-'));
    try {
      const outWav = join(tmp, 'piano.wav');
      const res = renderMidiViaSoundfont({ notes, outWavPath: outWav, program: 0, bpm: 120 });
      expect(res.ok, res.error ?? '').toBe(true);
      expect(res.engine).toBe('fluidsynth');
      expect(res.zero_ai_attestation.ai_generated_samples).toBe(0);
      expect(existsSync(outWav)).toBe(true);
      expect(res.bytes).toBeGreaterThan(20_000);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
