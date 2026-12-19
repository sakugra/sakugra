/**
 * Slice 5 Verification: 60-Second Flagship Short Film ("ZERO AI PIXELS / TEACH AI TO DRAW")
 * (`flagship-zero-ai-film.test.ts`).
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildAssetPullSheet, type AssetPullSpec } from '@sakugra/asset-vault';
import {
  CINEMA_SHOT_BACKENDS,
  auditCameraSplineMotion,
  buildCinemaTimelineSummary,
  cinemaSequenceTotalSamples,
  hashCinemaSequenceDoc,
  validateCinemaSequenceDoc,
} from '@sakugra/contracts';
import {
  renderUnifiedScene,
  type UnifiedMeshAssetData,
  type UnifiedSceneDoc,
} from '@sakugra/pixel-renderer';
import { compileSdfPropRecipe, type SdfPropRecipe } from '@sakugra/rig-core';
import {
  FLAGSHIP_ZERO_AI_PULL_SHEET_SPECS,
  buildFlagshipZeroAiSequence,
  verifyFlagshipPullSheet,
} from '../src/film/flagshipZeroAiFilm.ts';
import { runSakugraEvalScript } from '../src/mcp/v4EvalSandbox.ts';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const STUDIO_PKG = resolve(TEST_DIR, '..');

function compileShotAssets(
  assets?: readonly { readonly assetId: string; readonly kind: string; readonly sdfRecipe?: Record<string, unknown> }[],
): Map<string, UnifiedMeshAssetData> {
  const map = new Map<string, UnifiedMeshAssetData>();
  for (const ref of assets ?? []) {
    if (ref.kind === 'sdf_prop' && ref.sdfRecipe) {
      const compiled = compileSdfPropRecipe(ref.sdfRecipe as unknown as SdfPropRecipe);
      map.set(ref.assetId, {
        id: ref.assetId,
        name: compiled.id,
        positions: Float32Array.from(compiled.positions),
        normals: Float32Array.from(compiled.normals),
        indices: Uint32Array.from(compiled.indices),
        partIds: Uint8Array.from(compiled.triMaterialIds),
      });
    }
  }
  return map;
}

describe('Flagship 60s Short Film (ZERO AI PIXELS / TEACH AI TO DRAW)', () => {
  it('validates a 3600-frame, 12-shot, 120 BPM sequence spanning all 5 backends with deterministic hashing', () => {
    const docA = buildFlagshipZeroAiSequence();
    const docB = buildFlagshipZeroAiSequence();

    expect(docA.fps).toBe(60);
    expect(docA.durationFrames).toBe(3600);
    expect(docA.width).toBe(1920);
    expect(docA.height).toBe(1080);
    expect(docA.aspect).toBe('16:9');
    expect(docA.verticalCutdown?.enabled).toBe(true);
    expect(docA.verticalCutdown?.width).toBe(1080);
    expect(docA.verticalCutdown?.height).toBe(1920);
    expect(docA.shots).toHaveLength(12);
    expect(cinemaSequenceTotalSamples(docA.durationFrames)).toBe(3600 * 800);

    const validation = validateCinemaSequenceDoc(docA);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);
    expect(validation.ok).toBe(true);

    const backends = new Set(docA.shots.map((s) => s.source.backend));
    for (const backend of CINEMA_SHOT_BACKENDS) {
      expect(backends.has(backend), `missing backend ${backend}`).toBe(true);
    }

    // S0 brief + Act III climax drop at exact bar downbeat frame 2400 (40.0s = 66.7%)
    expect(docA.soundBrief.climaxDropFrame).toBe(2400);
    expect(docA.beatGrid.bpm).toBe(120);
    expect(docA.beatGrid.beatFrames).toHaveLength(120);
    expect(docA.beatGrid.barFrames).toHaveLength(30);
    expect(docA.beatGrid.barFrames).toContain(2400);
    expect(docA.soundBrief.sonicCartridgeId).toBe('S-D1');
    expect(docA.soundBrief.accentSonicCartridgeId).toBe('S-B1');
    expect(docA.soundBrief.heroSounds.map((h) => h.vaultAssetId)).toEqual([
      'audio.impacts.sub_drop_85_30',
      'audio.foley.landing_thump',
      'audio.foley.brush_swatter',
    ]);

    const climaxRiser = docA.hitMarkers.find((m) => m.id === 'hm_climax_riser');
    const climaxVac = docA.hitMarkers.find((m) => m.id === 'hm_climax_vacuum');
    const climaxDrop = docA.hitMarkers.find((m) => m.id === 'hm_climax_drop');
    expect(climaxRiser?.frame).toBe(2307);
    expect(climaxRiser?.riserMs).toBe(1400);
    expect(climaxVac?.frame).toBe(2391);
    expect(climaxVac?.vacuumMs).toBe(150);
    expect(climaxDrop?.frame).toBe(2400);
    expect(climaxDrop?.vacuumMs).toBe(150);

    // Deterministic canonical document hash across calls
    const hashA = hashCinemaSequenceDoc(docA);
    const hashB = hashCinemaSequenceDoc(docB);
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);

    const summary = buildCinemaTimelineSummary(docA);
    expect(summary.shots).toHaveLength(12);
    expect(summary.docSha256).toBe(hashA);
  });

  it('passes the 80/20 Premade Asset Vault Pull Sheet with stagingPct >= 80, zero gaps, and zero rejections', () => {
    const doc = buildFlagshipZeroAiSequence();
    const directSheet = buildAssetPullSheet(FLAGSHIP_ZERO_AI_PULL_SHEET_SPECS);
    const fromDocSheet = buildAssetPullSheet(
      doc.soundBrief.pullSheetSpecs.map((s): AssetPullSpec => ({
        need: s.need,
        ...(s.bespoke ? { bespoke: true } : {}),
        ...(s.substitute ? { substitute: { assetId: s.substitute, pitchCents: s.pitchCents } } : {}),
      })),
    );
    const verified = verifyFlagshipPullSheet();

    for (const sheet of [directSheet, fromDocSheet, verified]) {
      expect(sheet.ok).toBe(true);
      expect(sheet.stagingPct).toBeGreaterThanOrEqual(80);
      expect(sheet.vault_gaps).toEqual([]);
      expect(sheet.rejected).toEqual([]);
      expect(sheet.vault_hits.length).toBeGreaterThanOrEqual(12);
      expect(sheet.bespoke.length).toBeLessThanOrEqual(3);
    }
  });

  it('enforces C2-smooth curved camera arcs without mid-motion kinks and >= 4 settle frames on every heroReveal shot', () => {
    const doc = buildFlagshipZeroAiSequence();
    const heroShots = doc.shots.filter((s) => s.heroReveal);
    expect(heroShots.length).toBeGreaterThanOrEqual(5);

    for (const shot of doc.shots) {
      expect(shot.camera, `shot ${shot.id} missing camera track`).toBeDefined();
      const shotFrames = shot.toFrame - shot.fromFrame + 1;
      const audit = auditCameraSplineMotion(shot.camera!, shotFrames);
      expect(audit.hasMidMotionKink, `shot ${shot.id} kinked (maxAccel=${audit.maxAccelStep})`).toBe(false);
      if (shot.heroReveal) {
        expect(audit.settledTailFrames, `hero shot ${shot.id} settled tail`).toBeGreaterThanOrEqual(4);
        expect(shot.camera!.settleHoldFrames ?? 0).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('executes every eval_script shot cleanly in runSakugraEvalScript and renders with >= 22% negative space', () => {
    const doc = buildFlagshipZeroAiSequence();
    const evalShots = doc.shots.filter((s) => s.source.backend === 'eval_script');
    expect(evalShots).toHaveLength(2);

    for (const shot of evalShots) {
      if (shot.source.backend !== 'eval_script') continue;
      const shotFrames = shot.toFrame - shot.fromFrame + 1;
      for (const sampleFrame of [0, Math.floor(shotFrames * 0.5), shotFrames - 1]) {
        const ev = runSakugraEvalScript({
          code: shot.source.code,
          seed: shot.source.seed ?? doc.seed,
          frame: sampleFrame,
          width: 320,
          height: 180,
          fps: doc.fps,
          durationFrames: shotFrames,
        });
        expect(ev.hasBuildFrame).toBe(true);
        expect(ev.scene.schema).toBe('sakugra.scene/4.0');
        expect(ev.scene.nodes.length).toBeGreaterThan(0);

        const rendered = renderUnifiedScene(ev.scene, {
          frame: sampleFrame,
          width: 320,
          height: 180,
          assets: ev.createdAssets,
        });
        expect(rendered.ai_generated_pixels).toBe(0);
        expect(rendered.inspection.negativeSpacePct, `${shot.id} f${sampleFrame}`).toBeGreaterThanOrEqual(22);
      }
    }
  });

  it('renders every unified_scene shot cleanly at preview size with ai_generated_pixels = 0 and negativeSpacePct >= 22', () => {
    const doc = buildFlagshipZeroAiSequence();
    const unifiedShots = doc.shots.filter((s) => s.source.backend === 'unified_scene');
    expect(unifiedShots).toHaveLength(4);

    for (const shot of unifiedShots) {
      if (shot.source.backend !== 'unified_scene') continue;
      const scene = shot.source.scene as unknown as UnifiedSceneDoc;
      const assets = compileShotAssets(shot.source.assets);
      const midFrame = Math.floor((shot.toFrame - shot.fromFrame) * 0.5);

      const res = renderUnifiedScene(scene, {
        frame: midFrame,
        width: 320,
        height: 180,
        assets,
      });
      expect(res.ai_generated_pixels).toBe(0);
      expect(res.finalRgba.byteLength).toBe(320 * 180 * 4);
      expect(res.inspection.negativeSpacePct, `${shot.id} negative space`).toBeGreaterThanOrEqual(22);
      expect(res.inspection.subjectCoveragePct, `${shot.id} subject visible`).toBeGreaterThan(4);
    }
  });

  it('keeps Blender 5.3 recipes RDNA-4 safe, fallback scenes renderable, and files <= 35 KB LF-only with clean copy', () => {
    const doc = buildFlagshipZeroAiSequence();
    const blenderShots = doc.shots.filter((s) => s.source.backend === 'blender_aov');
    expect(blenderShots).toHaveLength(2);

    for (const shot of blenderShots) {
      if (shot.source.backend !== 'blender_aov') continue;
      expect(shot.source.engine).toBe('BLENDER_EEVEE');
      expect(shot.source.pythonRecipe).toContain('BLENDER_EEVEE');
      expect(shot.source.pythonRecipe).toContain('use_hiprt = False');
      expect(shot.source.pythonRecipe).not.toContain('BLENDER_EEVEE_NEXT');
      expect(shot.source.fallbackScene).toBeDefined();

      const res = renderUnifiedScene(shot.source.fallbackScene as unknown as UnifiedSceneDoc, {
        frame: 60,
        width: 320,
        height: 180,
      });
      expect(res.ai_generated_pixels).toBe(0);
      expect(res.inspection.negativeSpacePct, `${shot.id} fallback neg space`).toBeGreaterThanOrEqual(22);
    }

    const ownedFiles = [
      join(STUDIO_PKG, 'src/film/flagshipZeroAiAssets.ts'),
      join(STUDIO_PKG, 'src/film/flagshipZeroAiFilm.ts'),
      join(STUDIO_PKG, 'test/flagship-zero-ai-film.test.ts'),
    ];
    const bannedYellow = ['#FF', 'E845'].join('');
    for (const filePath of ownedFiles) {
      const size = statSync(filePath).size;
      const text = readFileSync(filePath, 'utf8');
      expect(size, `${filePath} size`).toBeLessThanOrEqual(35_840);
      expect(text.includes('\r'), `${filePath} CRLF`).toBe(false);
      expect(text.toUpperCase()).not.toContain(bannedYellow);
    }

    // Confirm film copy uses Sakugra & Base Tone (never legacy brand or Diffuse in user-facing text)
    const legacyName = new RegExp(['Crown', 'Forge'].join(''), 'i');
    const serialized = JSON.stringify({ title: doc.title, shots: doc.shots.map((s) => ({ label: s.label, source: s.source })) });
    expect(serialized).not.toMatch(legacyName);
    expect(serialized).not.toMatch(/\bDiffuse\b/);
    expect(serialized).toContain('BASE TONE');
  });
});
