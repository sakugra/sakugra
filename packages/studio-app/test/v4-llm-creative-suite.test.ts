/**
 * Comprehensive v4 LLM-Native Creative Studio & P0-P3 Verification Suite
 * (`v4-llm-creative-suite.test.ts`).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  decodePng,
  encodePng,
  sha256Hex,
  validateSketchDocument,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { buildLayeredPullSheet, verifyExternalPackDir } from '@sakugra/asset-vault/node';
import { encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';
import { parseGlbMesh } from '@sakugra/rig-core';
import { runPortableDoctor } from '../src/cliCommandsDoctor.ts';
import { getHumanSession, resetHumanSessionStore } from '../src/humanSessionStore.ts';
import { callSakugraPluginTool, listTools } from '../src/mcpPluginServer.ts';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const ffmpeg = resolveFfmpegPath();
let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'sakugra-v4-suite-'));
});

afterEach(() => {
  resetHumanSessionStore();
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe('v4 P0 regressions, hygiene, and portability', () => {
  it('fixes Live Viewer stylus stroke shape, pack filter, stage rail, music controls, and iife bundle', () => {
    const padSrc = readFileSync(join(REPO, 'packages/studio-app/src/mcpApp/liveClientPadAndMusic.ts'), 'utf8');
    const liveSrc = readFileSync(join(REPO, 'packages/studio-app/src/mcpApp/liveClient.ts'), 'utf8');
    const devIife = join(REPO, 'packages/studio-app/out/mcp-app/liveClient.iife.js');
    const ossIife = join(REPO, 'bin/liveClient.iife.js');
    const iifePath = existsSync(devIife) ? devIife : ossIife;
    expect(padSrc).toContain('interface SketchPt');
    expect(padSrc).toContain('points: SketchPt[]');
    expect(padSrc).toContain('lv-mirror');
    expect(padSrc).toContain('lv-guide-pick');
    expect(padSrc).toContain('mu-peel');
    expect(padSrc).toContain('mu-drop-handle');
    expect(padSrc).toContain('mu-mocap-send');
    expect(liveSrc).toContain('wf.activeStageIndex ?? wf.activeIndex');
    expect(liveSrc).toContain("toLowerCase()");
    expect(liveSrc).toContain('wirePadAndMusic');
    expect(existsSync(iifePath)).toBe(true);
    expect(statSync(iifePath).size).toBeGreaterThan(150_000);

    // Verify stroke format matches contracts validateSketchDocument
    const valid = validateSketchDocument({
      strokes: [{ id: 's1', layer: 'silhouette', points: [{ x: 0.15, y: 0.25 }, { x: 0.72, y: 0.68 }] }],
    });
    expect(valid?.strokes.length).toBe(1);
  });

  it('prevents fresh-session sakugra_vfx crash and keeps human + v4 verbs in SAKUGRA_MCP_SURFACE=full', async () => {
    const res = await callSakugraPluginTool('sakugra_vfx', {
      sessionId: 'fresh-vfx',
      look: 'cel_halftone',
      capturePassPeels: true,
    }, { exportRoot: workDir });
    expect(res.isError, res.content[0]?.text).not.toBe(true);
    expect(res.structured.ok).toBe(true);
    expect(res.structured.ai_generated_pixels).toBe(0);

    const powerNames = new Set(listTools('power').map((t) => t.name));
    for (const tool of [
      'sakugra_create', 'sakugra_adjust', 'sakugra_viewer', 'sakugra_export',
      'sakugra_catalog', 'sakugra_scene', 'sakugra_eval', 'sakugra_render', 'sakugra_inspect', 'sakugra_audio',
      'sakugra_vfx', 'sakugra_rig', 'sakugra_blender',
    ]) {
      expect(powerNames.has(tool), `power surface missing ${tool}`).toBe(true);
    }
  });

  it('produces distinct framing & hashes for Take A vs Take B in sakugra_create', async () => {
    const res = await callSakugraPluginTool('sakugra_create', {
      sessionId: 'ab-framing',
      idea: 'copperplate bronze astrolabe under rain',
      style: 'B06',
    }, { exportRoot: workDir });
    expect(res.isError).not.toBe(true);
    const cands = res.structured.candidates as Array<{ id: string; previewSha256: string }>;
    expect(cands).toHaveLength(2);
    expect(cands[0].previewSha256).not.toBe(cands[1].previewSha256);
  });

  it('keeps all new v4 files < 35 KB, LF-only, pure detMath in L0-L3, and clean portable doctor + notices', () => {
    const v4Files = [
      'packages/pixel-renderer/src/scene/unifiedSceneTypes.ts',
      'packages/pixel-renderer/src/scene/unifiedPrimitives.ts',
      'packages/pixel-renderer/src/scene/unifiedVectorAndType.ts',
      'packages/pixel-renderer/src/scene/unifiedSceneRenderer.ts',
      'packages/rig-core/src/meshExtras.ts',
      'packages/asset-vault/src/packs.ts',
      'packages/studio-app/src/cliCommandsDoctor.ts',
      'packages/studio-app/src/mcp/v4Catalog.ts',
      'packages/studio-app/src/mcp/v4EvalSandbox.ts',
      'packages/studio-app/src/mcp/v4ExportAndC2pa.ts',
      'packages/studio-app/src/mcp/v4RenderInspectAudio.ts',
      'packages/studio-app/src/mcp/v4SceneTools.ts',
      'packages/studio-app/src/mcp/v4BlenderAndRigExtras.ts',
    ];
    for (const rel of v4Files) {
      const abs = join(REPO, rel);
      const bytes = readFileSync(abs);
      expect(bytes.byteLength, `${rel} exceeds 35 KB`).toBeLessThanOrEqual(35 * 1024);
      expect(bytes.includes(0x0d), `${rel} contains CR`).toBe(false);
    }

    const l0l3Files = [
      'packages/pixel-renderer/src/scene/unifiedPrimitives.ts',
      'packages/pixel-renderer/src/scene/unifiedVectorAndType.ts',
      'packages/pixel-renderer/src/scene/unifiedSceneRenderer.ts',
      'packages/rig-core/src/meshExtras.ts',
      'packages/cinema-gpu/src/gpuVfxEngine.ts',
    ];
    const forbiddenMath = /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|pow|exp|log|random)\b/;
    for (const rel of l0l3Files) {
      const src = readFileSync(join(REPO, rel), 'utf8');
      expect(forbiddenMath.test(src), `${rel} uses forbidden OS Math.*`).toBe(false);
      expect(/from\s+['"]node:/.test(src), `${rel} imports node:*`).toBe(false);
    }

    const doc = runPortableDoctor({ probe: false });
    expect(doc.ok).toBe(true);
    expect(JSON.stringify(doc)).not.toContain('C:\\Users');
    const noticesPath = existsSync(join(REPO, 'docs/public/THIRD_PARTY_NOTICES.md'))
      ? join(REPO, 'docs/public/THIRD_PARTY_NOTICES.md')
      : join(REPO, 'THIRD_PARTY_NOTICES.md');
    const notices = readFileSync(noticesPath, 'utf8');
    expect(notices).not.toContain('[Project]');
    expect(notices).toContain('CC0-1.0');
  });
});

describe('v4 LLM-native creative tools (catalog, scene, eval, render, inspect, audio, export)', () => {
  it('sakugra_catalog exposes all 33 cartridges, 7 sonic cartridges, hidden legacy aliases, and live schemas', async () => {
    const carts = await callSakugraPluginTool('sakugra_catalog', { action: 'cartridges' });
    expect(carts.structured.count).toBe(33);

    const sonic = await callSakugraPluginTool('sakugra_catalog', { action: 'sonic' });
    expect(sonic.structured.count).toBe(7);

    const vaultDefault = await callSakugraPluginTool('sakugra_catalog', { action: 'vault' });
    const ids = (vaultDefault.structured.assets as Array<{ id: string }>).map((a) => a.id);
    expect(ids.some((id) => id.includes('zeus_helix_bust'))).toBe(false);

    for (const topic of ['scene', 'eval_sdk', 'sdf_prop', 'vfx', 'audio', 'blender']) {
      const sch = await callSakugraPluginTool('sakugra_catalog', { action: 'schema', topic });
      expect(sch.isError).not.toBe(true);
      expect(typeof sch.structured.typescript).toBe('string');
      expect(sch.structured.example).toBeDefined();
    }
  });

  it('sakugra_scene supports CRUD, persistent SDF + UV OBJ import, GLB/OBJ export roundtrip, Take A/B fork, and undo', async () => {
    const sid = 'v4-scene-crud';
    const ctx = { exportRoot: workDir };

    const created = await callSakugraPluginTool('sakugra_scene', {
      action: 'create',
      sessionId: sid,
      scene: {
        id: 'atelier_study',
        title: 'Atelier Study',
        width: 320,
        height: 240,
        fps: 24,
        durationFrames: 48,
        seed: 42,
        backgroundHex: '#181A20',
        skyHorizonHex: '#333C4A',
        groundGrid: { y: 0, spacing: 0.75, colorHex: '#4A5568' },
        camera: { pos: [0, 1.5, 4.2], target: [0, 0.7, 0], fovDeg: 42 },
        style: { cartridgeId: 'risograph_2ink', detail: 60 },
        nodes: [
          { kind: 'primitive', id: 'pillar', shape: 'cylinder', pos: [-0.8, 0.8, 0], scale: [0.35, 0.8, 0.35], material: { baseToneHex: '#E8DFCF', partId: 1 } },
          { kind: 'svg', id: 'frame_ring', layer: 'foreground', paths: [{ d: 'M 20 20 L 300 20 L 300 220 L 20 220 Z', strokeHex: '#D6361F', strokeWidth: 2 }] },
          { kind: 'text', id: 'headline', text: 'ATELIER STUDY', x: 0.5, y: 0.08, align: 'center', fontSize: 18, style: 'serif', colorHex: '#F7F3EA' },
        ],
      },
    }, ctx);
    expect(created.isError, created.content[0]?.text).not.toBe(true);
    expect(created.structured.verified).toBe(true);
    expect(created.structured.ai_generated_pixels).toBe(0);

    // Persist an SDF prop and place it in the scene
    const sdfImp = await callSakugraPluginTool('sakugra_scene', {
      action: 'import_asset',
      sessionId: sid,
      assetKind: 'sdf_prop',
      assetId: 'lantern_core',
      sdfRecipe: {
        id: 'lantern_core',
        gridResolution: 32,
        bounds: [[-0.8, -0.8, -0.8], [0.8, 0.8, 0.8]],
        root: {
          op: 'union',
          children: [
            { op: 'cylinder', radius: 0.35, halfHeight: 0.45, materialId: 2 },
            { op: 'rrect_prism', halfExtents: [0.48, 0.08, 0.48], radius: 0.03, transform: { pos: [0, 0.46, 0] }, materialId: 4 },
          ],
        },
      },
    }, ctx);
    expect(sdfImp.isError, sdfImp.content[0]?.text).not.toBe(true);
    expect((sdfImp.structured.triangleCount as number)).toBeGreaterThan(20);

    // Import an OBJ with explicit UVs and roundtrip export to GLB
    const objText = [
      'v -0.5 0 0', 'v 0.5 0 0', 'v 0 1 0',
      'vt 0 0', 'vt 1 0', 'vt 0.5 1',
      'vn 0 0 1',
      'f 1/1/1 2/2/1 3/3/1',
    ].join('\n');
    const objImp = await callSakugraPluginTool('sakugra_scene', {
      action: 'import_asset', sessionId: sid, assetKind: 'obj', assetId: 'uv_tri', objText,
    }, ctx);
    expect(objImp.structured.hasUvs).toBe(true);

    const glbExp = await callSakugraPluginTool('sakugra_export', {
      sessionId: sid, format: 'glb', assetId: 'uv_tri',
    }, ctx);
    expect(glbExp.isError, glbExp.content[0]?.text).not.toBe(true);
    const reparsed = parseGlbMesh(new Uint8Array(readFileSync(String(glbExp.structured.path))));
    expect(reparsed.triangleCount).toBe(1);
    expect(reparsed.uvs?.length).toBe(6);

    // Add persistent SDF node + fork Take B with different camera & style
    const added = await callSakugraPluginTool('sakugra_scene', {
      action: 'add_node',
      sessionId: sid,
      node: { kind: 'mesh_asset', id: 'hero_lantern', assetId: 'lantern_core', pos: [0.6, 0.7, 0.1], scale: 0.85, material: { baseToneHex: '#D8A24A', partId: 2 } },
    }, ctx);
    expect(added.structured.nodeCount).toBe(4);

    const forked = await callSakugraPluginTool('sakugra_scene', {
      action: 'fork_take',
      sessionId: sid,
      takeName: 'B',
      camera: { pos: [-2.2, 2.0, 3.6], target: [0, 0.7, 0], fovDeg: 38 },
      style: { cartridgeId: 'dore_engraving', detail: 72 },
    }, ctx);
    expect(forked.isError, forked.content[0]?.text).not.toBe(true);
    expect(forked.structured.takes).toEqual(expect.arrayContaining(['A', 'B']));

    const wipe = await callSakugraPluginTool('sakugra_render', {
      action: 'ab_wipe', sessionId: sid, takeA: 'A', takeB: 'B', width: 240, height: 180,
    }, ctx);
    expect(wipe.isError).not.toBe(true);
    expect(wipe.structured.shaA).not.toBe(wipe.structured.shaB);

    const undone = await callSakugraPluginTool('sakugra_scene', {
      action: 'undo', sessionId: sid, renderPreview: false,
    }, ctx);
    expect(undone.isError).not.toBe(true);
  });

  it('sakugra_eval enforces sandbox isolation, bit-exact determinism, multi-frame buildFrame motion, and spatial inspection', async () => {
    const ctx = { exportRoot: workDir };

    // Security sandbox rejection
    const bad = await callSakugraPluginTool('sakugra_eval', {
      sessionId: 'eval-sec',
      code: 'const fs = require("node:fs"); scene.addBox({});',
    }, ctx);
    expect(bad.isError).toBe(true);

    const animCode = `
      function buildFrame(t, frame, ctx) {
        const s = sakugra.scene({ id: 'kinetic_orb', title: 'Kinetic Orb', width: 240, height: 180, fps: 24, durationFrames: 24, seed: ctx.seed });
        s.style('dore_engraving', { detail: 58, characterOnly: false })
         .background('#141311', '#262C38')
         .camera({ pos: [Math.sin(t * 2.4) * 3.8, 1.35, Math.cos(t * 2.4) * 3.8], target: [0, 0.65, 0], fovDeg: 42 })
         .addTorus({ id: 'halo', pos: [0, 0.9, 0], rotDeg: [frame * 7, frame * 11, 0], scale: 0.75, color: '#D6361F', partId: 1 })
         .addSphere({ id: 'core_a', pos: [-0.25, 0.8, 0], scale: 0.45, color: '#F2E7D3', partId: 2 })
         .addSphere({ id: 'core_b', pos: [0.15, 0.8, 0], scale: 0.45, color: '#3E6DA8', partId: 3 })
         .addParticles({ id: 'sparks', count: 140, boundsMin: [-2, 0, -2], boundsMax: [2, 2.2, 2], colorHex: '#FFD599' })
         .addText('KINETIC PROOF', { id: 'title', x: 0.5, y: 0.08, align: 'center', fontSize: 16, style: 'grotesk', colorHex: '#F7F3EA' });
        return s;
      }
    `;

    const ev1 = await callSakugraPluginTool('sakugra_eval', { sessionId: 'eval-det-1', code: animCode, seed: 777 }, ctx);
    const ev2 = await callSakugraPluginTool('sakugra_eval', { sessionId: 'eval-det-2', code: animCode, seed: 777 }, ctx);
    expect(ev1.isError, ev1.content[0]?.text).not.toBe(true);
    expect(ev1.structured.hasBuildFrame).toBe(true);
    expect(ev1.structured.png_sha256).toBe(ev2.structured.png_sha256);

    // Multi-frame contact sheet + 12-frame microburst + 4-pass AOV peel
    const sheet = await callSakugraPluginTool('sakugra_render', { action: 'contact_sheet', sessionId: 'eval-det-1', count: 6, width: 240, height: 180 }, ctx);
    expect(sheet.structured.distinctFrames).toBe(6);

    const burst = await callSakugraPluginTool('sakugra_render', { action: 'microburst', sessionId: 'eval-det-1', width: 240, height: 180 }, ctx);
    expect((burst.structured.frames as number[]).length).toBe(12);
    expect(burst.structured.distinctFrames).toBeGreaterThanOrEqual(10);

    const peel = await callSakugraPluginTool('sakugra_render', { action: 'pass_peel', sessionId: 'eval-det-1', frame: 6, width: 240, height: 180 }, ctx);
    expect((peel.structured.passes as unknown[]).length).toBe(4);

    // Spatial inspector detects per-node screen boxes AND overlapping core_a/core_b 3D AABB collision!
    const insp = await callSakugraPluginTool('sakugra_inspect', { sessionId: 'eval-det-1', frame: 0, includeOverlayPng: true }, ctx);
    expect(insp.isError).not.toBe(true);
    const inspection = insp.structured.inspection as {
      nodes: Array<{ id: string; visible: boolean; screenBoxPx: number[] | null }>;
      collisions: Array<{ a: string; b: string }>;
    };
    expect(inspection.nodes.find((n) => n.id === 'halo')?.screenBoxPx).not.toBeNull();
    expect(inspection.collisions.length).toBeGreaterThan(0);
    expect(insp.content.some((c) => c.type === 'image')).toBe(true);

    // Default-surface audio compose auto-syncs beatFrames onto session.unifiedScene
    const aud = await callSakugraPluginTool('sakugra_audio', {
      action: 'compose',
      sessionId: 'eval-det-1',
      arc: 'wire hums, gears lock, bell rings',
      sonicCartridge: 'S-B1',
      durationFrames: 360,
      seed: 123,
    }, ctx);
    expect(aud.isError, aud.content[0]?.text).not.toBe(true);
    expect(getHumanSession('eval-det-1').unifiedScene?.audioSync?.beatFrames?.length).toBeGreaterThan(0);

    // Real multi-frame animated MP4 export + C2PA v2.1 manifest + exactCpuProof!
    if (ffmpeg) {
      const mp4 = await callSakugraPluginTool('sakugra_export', {
        sessionId: 'eval-det-1',
        format: 'mp4',
        name: 'kinetic_orb_proof',
        width: 192,
        height: 144,
        fps: 12,
        durationSec: 1.0,
        exactCpuProof: true,
      }, ctx);
      expect(mp4.isError, mp4.content[0]?.text).not.toBe(true);
      expect(mp4.structured.hasRealMotion).toBe(true);
      expect((mp4.structured.uniqueFrameCount as number)).toBeGreaterThan(4);
      expect(mp4.structured.exactCpuProofVerified).toBe(true);
      expect(mp4.structured.verified).toBe(true);
      const c2paPath = String(mp4.structured.c2paPath);
      expect(existsSync(c2paPath)).toBe(true);
      const c2pa = JSON.parse(readFileSync(c2paPath, 'utf8'));
      expect(c2pa.manifest_format).toBe('sakugra.c2pa-jsonld/2.1');
      expect(c2pa.assertions[0].data.actions[0].parameters.trainedAlgorithmicMedia).toBe(false);
    }
  }, 45_000);

  it('supports WAV envelope lip-sync, Blender stylize_aovs characterOnly masking, and verified two-tier external CC0 packs', async () => {
    const ctx = { exportRoot: workDir };

    // 1. WAV envelope lip-sync
    const wavPath = join(workDir, 'speech_test.wav');
    const pcm = synthesizeStarterBreakcoreStereo(1.0, 44100, { seed: 9, bpm: 120 });
    writeFileSync(wavPath, encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate));
    const lip = await callSakugraPluginTool('sakugra_rig', {
      action: 'lip_sync',
      audioPath: wavPath,
      fps: 24,
    }, ctx);
    expect(lip.isError, lip.content[0]?.text).not.toBe(true);
    const tl = lip.structured.timeline as { source: string; frames: Array<{ jaw_open: number }> };
    expect(tl.source).toBe('wav_envelope');
    expect(tl.frames.length).toBe(24);
    expect(tl.frames.some((f) => f.jaw_open > 0.25)).toBe(true);

    // 2. Blender stylize_aovs with characterOnly masking
    const w = 96, h = 96;
    const beauty = new Uint8Array(w * h * 4);
    const mask = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const inDisc = (x - 48) ** 2 + (y - 48) ** 2 <= 24 ** 2;
        beauty[o] = inDisc ? 220 : 28;
        beauty[o + 1] = inDisc ? 170 : 62;
        beauty[o + 2] = inDisc ? 110 : 124;
        beauty[o + 3] = 255;
        const mv = inDisc ? 255 : 0;
        mask[o] = mv; mask[o + 1] = mv; mask[o + 2] = mv; mask[o + 3] = 255;
      }
    }
    const beautyPath = join(workDir, 'b_beauty.png');
    const maskPath = join(workDir, 'b_mask.png');
    writeFileSync(beautyPath, encodePng(w, h, beauty));
    writeFileSync(maskPath, encodePng(w, h, mask));

    const styled = await callSakugraPluginTool('sakugra_blender', {
      action: 'stylize_aovs',
      beautyPath,
      charMaskPath: maskPath,
      cartridgeId: 'B10',
      characterOnly: true,
      outDir: join(workDir, 'aov_out'),
    }, ctx);
    expect(styled.isError, styled.content[0]?.text).not.toBe(true);
    const outImg = decodePng(new Uint8Array(readFileSync(String(styled.structured.outPath))));
    // Corner pixel (outside mask) must remain untouched background color [28, 62, 124]!
    expect([outImg.rgba[0], outImg.rgba[1], outImg.rgba[2]]).toEqual([28, 62, 124]);

    // 3. Two-Tier External CC0 Pack verification & layered pull sheet
    const packRoot = join(workDir, 'packs');
    const packDir = join(packRoot, 'cc0_foley_pack');
    mkdirSync(packDir, { recursive: true });
    const sampleBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const samplePath = join(packDir, 'rain_roof.wav');
    writeFileSync(samplePath, sampleBytes);
    const digest = createHash('sha256').update(sampleBytes).digest('hex');
    writeFileSync(join(packDir, 'pack.json'), JSON.stringify({
      schema: 'sakugra.pack/1.0',
      packId: 'cc0-rain-pack',
      version: '1.0.0',
      license: 'CC0-1.0',
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      assets: [{
        id: 'pack.audio.rain_roof',
        domain: 'audio',
        path: 'rain_roof.wav',
        sha256: digest,
        bytes: sampleBytes.byteLength,
        license: 'CC0-1.0',
        provides: ['foley:rain_roof_custom'],
      }],
    }, null, 2));

    const verified = verifyExternalPackDir(packDir);
    expect(verified?.verified).toBe(true);
    const layered = buildLayeredPullSheet([{ need: 'foley:rain_roof_custom' }], [packRoot]);
    expect(layered.ok).toBe(true);
    expect(layered.stagingPct).toBe(100);
    expect(layered.externalPackHits).toHaveLength(1);

    // Tamper check must reject
    writeFileSync(samplePath, new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9]));
    expect(verifyExternalPackDir(packDir)?.verified).toBe(false);
  });
});
