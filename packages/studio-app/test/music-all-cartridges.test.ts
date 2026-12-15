/**
 * Phase 2 Acceptance Test Suite (`music-all-cartridges.test.ts`):
 *  - Unified 6-cartridge registry (`S-A1..S-F1`) & all 33 visual cartridge pairings (`A01..F33`)
 *  - Trademark-clean legal compliance across all 6 cartridge titles, tracks, patches & hero cues
 *  - 1,000-salt symbolic diversity check across ALL 6 cartridges (`<= 2%` hook fingerprint collision)
 *  - 15 s (900 frames = 720,000 samples) golden Law-gate sweep across ALL 6 cartridges:
 *    S0-S3 lints PASS, Pull-Sheet >= 80% PASS, Tier T (10/10) PASS, Tier L (13/13) PASS,
 *    Receipt 1.1.0 verification PASS, and repeat `composeScore` SHA-256 determinism!
 */
import { describe, expect, it } from 'vitest';
import {
  BUS_IDS,
  SAMPLES_PER_FRAME,
  STYLE_CARTRIDGES,
  validateScore,
  validateTimeline,
  verifyMusicReceipt,
  verifyProvenanceReceipt,
} from '@sakugra/contracts';
import { scanTextForLegalIssues } from '../src/legal/legalCompliance.ts';
import {
  ALL_SONIC_CARTRIDGES,
  composeScore,
  extractScoreHookFingerprint,
  getAuthoredCartridge,
  getSonicCartridgeSpec,
  listSonicCartridges,
  renderMusicAudio,
  resolveSonicCartridgeForVisual,
} from '../src/music/index.ts';

interface GoldenCartridgeDemo {
  readonly cartridgeId: string;
  readonly visualId: string;
  readonly arc: string;
  readonly seed: number;
  readonly salt: string;
  readonly expectedVacuumFrames?: number;
  readonly expectedMode?: string;
}

const GOLDEN_15S_DEMOS: readonly GoldenCartridgeDemo[] = [
  {
    cartridgeId: 'S-A1',
    visualId: 'A01',
    arc: 'chrome halo rises, tape drops, steel rings',
    seed: 2101,
    salt: 'p2_golden_s_a1_chrome_halo_00001',
    expectedVacuumFrames: 5,
  },
  {
    cartridgeId: 'S-B1',
    visualId: 'B07',
    arc: 'ink dries, breath held, bell breaks',
    seed: 2207,
    salt: 'p2_golden_s_b1_burin_felt_000001',
    expectedVacuumFrames: 8,
  },
  {
    cartridgeId: 'S-C1',
    visualId: 'C11',
    arc: 'phosphor trace locks, gate mutes, glass snaps',
    seed: 2311,
    salt: 'p2_golden_s_c1_phosphor_brk_0001',
  },
  {
    cartridgeId: 'S-D1',
    visualId: 'D16',
    arc: 'wide frame darkens, swell holds, steel strikes',
    seed: 2416,
    salt: 'p2_golden_s_d1_noir_wide_0000001',
    expectedVacuumFrames: 7,
  },
  {
    cartridgeId: 'S-E1',
    visualId: 'E21',
    arc: 'hush draws inward, celesta blooms in mist',
    seed: 2521,
    salt: 'p2_golden_s_e1_liminal_hush_0001',
    expectedVacuumFrames: 8,
  },
  {
    cartridgeId: 'S-F1',
    visualId: 'F28',
    arc: 'gilded grid opens, brass relief shimmers bright',
    seed: 2628,
    salt: 'p2_golden_s_f1_gilded_grid_00001',
    expectedVacuumFrames: 6,
    expectedMode: 'lydian',
  },
];

describe('Phase 2 Integration: Unified 6-Cartridge Registry & All-33 Visual Pairings', () => {
  it('registers the six paired cartridges and opt-in S-rave and maps all 33 visual cartridges', () => {
    expect(ALL_SONIC_CARTRIDGES.map((c) => c.id)).toEqual([
      'S-A1',
      'S-B1',
      'S-C1',
      'S-D1',
      'S-E1',
      'S-F1',
      'S-rave',
    ]);
    expect(listSonicCartridges().map((c) => c.id)).toEqual([
      'S-A1',
      'S-B1',
      'S-C1',
      'S-D1',
      'S-E1',
      'S-F1',
      'S-rave',
    ]);

    const expectedGroups: readonly [string, readonly string[]][] = [
      ['S-A1', ['A01', 'A02', 'A03', 'A04', 'A05']],
      ['S-B1', ['B06', 'B07', 'B08', 'B09', 'B10']],
      ['S-C1', ['C11', 'C12', 'C13', 'C14', 'C15']],
      ['S-D1', ['D16', 'D17', 'D18', 'D19', 'D20']],
      ['S-E1', ['E21', 'E22', 'E23', 'E24', 'E25']],
      ['S-F1', ['F26', 'F27', 'F28', 'F29', 'F30', 'F31', 'F32', 'F33']],
    ];

    let totalVisualCodes = 0;
    for (const [sonicId, visualCodes] of expectedGroups) {
      const spec = getSonicCartridgeSpec(sonicId);
      expect(spec.id).toBe(sonicId);
      expect(spec.pairs).toEqual(visualCodes);
      for (const code of visualCodes) {
        totalVisualCodes += 1;
        expect(resolveSonicCartridgeForVisual(code)).toBe(sonicId);
        expect(listSonicCartridges(code).map((c) => c.id)).toEqual([sonicId]);
      }
    }
    expect(totalVisualCodes).toBe(33);

    // Every canonical StyleCartridgeSpec entry resolves cleanly by both shortCode and id
    for (const sc of STYLE_CARTRIDGES) {
      const byShort = resolveSonicCartridgeForVisual(sc.shortCode);
      const byId = resolveSonicCartridgeForVisual(sc.id);
      expect(byShort).toBe(byId);
      expect(getAuthoredCartridge(byId).id).toBe(byId);
    }

    // Verify cartridge-specific invariants
    expect(getAuthoredCartridge('S-E1').roomToneBedAllowed).toBe(false);
    expect(getAuthoredCartridge('S-E1').voiceTracks.some((t) => t.mixRole === 'room')).toBe(false);
    expect(getAuthoredCartridge('S-C1').voiceTracks.find((t) => t.id === 'bass')?.ostinato).toBe(true);
    expect(getAuthoredCartridge('S-A1').heroChain.vacuumFrames).toBe(5);
    expect(getAuthoredCartridge('S-D1').heroChain.vacuumFrames).toBe(7);
    expect(getAuthoredCartridge('S-F1').heroChain.vacuumFrames).toBe(6);

    // F28 and F29 visual accents resolve to Lydian mode in S-F1
    for (const visualId of ['F28', 'F29']) {
      const res = composeScore({
        arc: 'shimmer portal opens into bright brass',
        cartridgeId: 'S-F1',
        visualCartridgeIds: [visualId],
        totalFrames: 900,
        seed: 4242,
        salt: `lydian_check_${visualId}`,
      });
      expect(res.score.key.mode).toBe('lydian');
    }
  });

  it('keeps sonic cartridge titles, patch IDs, and communicates phrases trademark-clean', () => {
    for (const cart of ALL_SONIC_CARTRIDGES) {
      const corpus = [
        cart.id,
        cart.title,
        cart.mixProfile,
        ...cart.defaultHeroVaultIds,
        ...cart.voiceTracks.map((t) => `${t.id} ${t.instrument}`),
        ...cart.percussionKit.map((p) => `${p.trackId} ${p.need} ${p.vaultId}`),
        ...cart.heroChain.impactLayers,
        ...cart.heroChain.communicatesPool,
      ].join('\n');
      expect(scanTextForLegalIssues(corpus, cart.id), `legal issues in ${cart.id}`).toEqual([]);
    }
  });
});

describe('Phase 2 Acceptance: 1,000-Salt Symbolic Diversity Across ALL 6 Cartridges (<= 2% Collisions)', () => {
  const SALT_COUNT = 1000;

  for (const demo of GOLDEN_15S_DEMOS) {
    it(`${demo.cartridgeId} (${demo.visualId}): 1,000 distinct salts achieve <= 2% hook interval fingerprint collision rate`, () => {
      const fingerprints = new Set<string>();
      const scoreHashes = new Set<string>();

      for (let i = 0; i < SALT_COUNT; i++) {
        const salt = `salt_${String(i).padStart(4, '0')}`;
        const composed = composeScore({
          arc: demo.arc,
          cartridgeId: demo.cartridgeId,
          visualCartridgeIds: [demo.visualId],
          totalFrames: 900,
          seed: demo.seed,
          salt,
          composerVersion: '0.1.0',
        });
        scoreHashes.add(composed.scoreSha256);
        const fp = extractScoreHookFingerprint(composed.score);
        expect(fp.length).toBeGreaterThan(0);
        fingerprints.add(fp);
      }

      const collisions = SALT_COUNT - fingerprints.size;
      const collisionRatePct = (collisions / SALT_COUNT) * 100;
      console.log(
        `[salt-diversity] ${demo.cartridgeId}: uniqueFingerprints=${fingerprints.size}/${SALT_COUNT} (collision=${collisionRatePct.toFixed(2)}%), uniqueHashes=${scoreHashes.size}/${SALT_COUNT}`,
      );

      expect(scoreHashes.size).toBe(SALT_COUNT);
      expect(collisionRatePct).toBeLessThanOrEqual(2.0);
    }, 30_000);
  }
});

describe('Phase 2 Acceptance: 15 s (900-Frame) Golden Law-Gate Sweep Across ALL 6 Cartridges', () => {
  const TOTAL_FRAMES = 900;
  const EXPECTED_SAMPLES = TOTAL_FRAMES * SAMPLES_PER_FRAME; // 720,000

  for (const demo of GOLDEN_15S_DEMOS) {
    it(`${demo.cartridgeId} (${demo.visualId}): 15 s golden demo passes lints, pull-sheet >= 80%, Tier T (10/10), Tier L (13/13), Receipt 1.1.0 & determinism`, () => {
      const compA = composeScore({
        arc: demo.arc,
        cartridgeId: demo.cartridgeId,
        visualCartridgeIds: [demo.visualId],
        totalFrames: TOTAL_FRAMES,
        seed: demo.seed,
        salt: demo.salt,
      });
      const compB = composeScore({
        arc: demo.arc,
        cartridgeId: demo.cartridgeId,
        visualCartridgeIds: [demo.visualId],
        totalFrames: TOTAL_FRAMES,
        seed: demo.seed,
        salt: demo.salt,
      });

      // Repeat composeScore determinism & schema validity
      expect(compA.scoreSha256).toBe(compB.scoreSha256);
      expect(validateScore(compA.score)).toEqual([]);
      if (demo.expectedMode) {
        expect(compA.score.key.mode).toBe(demo.expectedMode);
      }
      if (demo.expectedVacuumFrames !== undefined) {
        const vac = compA.score.song.cues.find((c) => c.kind === 'vacuum');
        expect(vac && vac.kind === 'vacuum' ? vac.frames : -1).toBe(demo.expectedVacuumFrames);
      }

      // End-to-end audio render (V1 compile -> V2 Float64 render -> bounded self-correction -> V3 masterChainV2 -> V4 Gate 9 -> Receipt 1.1.0)
      const rendered = renderMusicAudio(compA.score, {
        renderSightPlate: false,
      });

      // Exact sample count (900 * 800 = 720,000) & 6 stems
      expect(rendered.master.l.length).toBe(EXPECTED_SAMPLES);
      expect(rendered.master.r.length).toBe(EXPECTED_SAMPLES);
      expect(rendered.stems.map((s) => s.bus)).toEqual([...BUS_IDS]);
      expect(rendered.stemNullDbfs).toBeLessThanOrEqual(-90);

      // Lints & 80/20 pull sheet
      expect(rendered.compiled.lints.ok).toBe(true);
      expect(rendered.compiled.pullSheet.ok).toBe(true);
      expect(rendered.compiled.pullSheet.vaultPct).toBeGreaterThanOrEqual(80);

      // Timeline & Receipt 1.1.0 verification
      expect(validateTimeline(rendered.timeline)).toEqual([]);
      expect(rendered.receipt.receipt_version).toBe('1.1.0');
      expect(rendered.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(rendered.receipt.zero_ai_attestation.ai_generated_samples).toBe(0);
      expect(verifyMusicReceipt(rendered.receipt)).toEqual([]);
      expect(verifyProvenanceReceipt(rendered.receipt)).toEqual([]);

      // Log concise metrics for Phase 2 acceptance report
      const tMetrics = rendered.gate.tierT.metrics;
      const lMetrics = rendered.gate.tierL.metrics;
      console.log(
        `[golden-15s] ${demo.cartridgeId} (${demo.visualId}, ${Math.round(compA.sync.bpmMilli / 1000)} BPM, ${compA.score.key.mode}): ` +
          `LUFS=${tMetrics.integratedLufs.toFixed(2)} TP=${tMetrics.truePeakDbtp.toFixed(2)}dBTP ` +
          `climax=${lMetrics.momentaryMaxPosPct.toFixed(1)}% crest=${lMetrics.minHitCrestDb.toFixed(1)}dB ` +
          `spread400=${lMetrics.spread400Db.toFixed(1)}dB contrast=${lMetrics.sectionContrastLu.toFixed(1)}LU ` +
          `sub250=${lMetrics.sub250Pct.toFixed(1)}% snap=${lMetrics.snapDb.toFixed(1)}dB air=${lMetrics.airDb.toFixed(1)}dB ` +
          `fg=${lMetrics.maxActiveForegroundStems} vault=${rendered.compiled.pullSheet.vaultPct}% corrections=${rendered.mixPlan.corrections.length} ` +
          `failures=[${rendered.gate.failures.join('; ')}]`,
      );

      // Tier T (10/10) & Tier L (L1..L19: 19 hard checks on A-D/F, 18 hard + L5 advisory on S-E1) MUST ALL PASS!
      const tChecks = rendered.gate.checks.filter((c) => c.tier === 'T');
      const lChecks = rendered.gate.checks.filter((c) => c.tier === 'L');
      expect(tChecks.length).toBe(10);
      expect(lChecks.length).toBe(demo.cartridgeId === 'S-E1' ? 18 : 19);
      for (const c of [...tChecks, ...lChecks]) {
        expect(c.ok, `${demo.cartridgeId} ${c.id} (${c.name}) failed: got ${String(c.value)}, want ${c.want}`).toBe(true);
      }
      expect(rendered.gate.tierTPass).toBe(true);
      expect(rendered.gate.tierLPass).toBe(true);
      expect(rendered.gate.pass).toBe(true);
      expect(rendered.receipt.engine_build.composer).toBe('0.2.0');
      expect(rendered.receipt.engine_build.chain).toBe(3);
    }, 120_000);
  }
});
