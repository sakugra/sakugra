/**
 * Phase 1 Slice V7 (`music-v7-slice`) Integration Test Suite: "Burin Nocturne"
 *
 * Verifies the complete end-to-end Sakugra Music vertical slice:
 *  - Score composition -> V1 compile -> V2 Float64 render -> V3 masterChainV2 -> V4 Gate 9 -> Receipt 1.1.0
 *  - Exact 1,152,000 samples (1,440 frames * 800), exact 6 stems, stem null test <= -90 dBFS
 *  - ALL Tier T (T1..T10) and ALL Tier L (L1..L13) checks PASS
 *  - Byte-identical determinism across repeat renders (`scoreSha256`, `master.pcmSha256`, `merkle.root`)
 *  - Bar-level edit locality via `diffBarMerkle`: mutating one note in bar 3 leaves `drums` & `bass`
 *    byte-identical across all 12 bars and `music` bars 0..2 byte-identical
 *  - Exact picture-lock stage choreography: drop @ frame 960 (66.7%), vacuum 952..959 (8 frames),
 *    cameraPush begins at frame 900, hitstopActive on 952..959, impactFlash === 1 on frame 960
 */
import { describe, expect, it } from 'vitest';
import {
  BUS_IDS,
  PPQ,
  SAMPLES_PER_FRAME,
  validateTimeline,
  verifyMusicReceipt,
  verifyProvenanceReceipt,
  type PictureAnchor,
  type Score,
} from '@sakugra/contracts';
import { diffBarMerkle } from '../../sfx-foley/src/music/engine/graph/pcmHash.ts';
import {
  DEFAULT_BURIN_ARC,
  DEFAULT_BURIN_SALT,
  DEFAULT_BURIN_SEED,
  composeScore,
  createStageTimelineQuery,
  evaluateBurinStageAtFrame,
  renderMusicAudio,
} from '../src/music/index.ts';

const BURIN_ANCHORS: readonly PictureAnchor[] = [
  { frame: 960, kind: 'hitstop', want: 'impact', weight: 10 },
];

function buildCanonicalBurinScore(): { score: Score; scoreSha256: string } {
  const res = composeScore({
    arc: DEFAULT_BURIN_ARC,
    cartridgeId: 'S-B1',
    visualCartridgeIds: ['B07'],
    totalFrames: 1440,
    seed: DEFAULT_BURIN_SEED,
    salt: DEFAULT_BURIN_SALT,
    anchors: BURIN_ANCHORS,
    composerVersion: '0.1.0',
  });
  return { score: res.score, scoreSha256: res.scoreSha256 };
}

describe('V7 Integration Milestone: Burin Nocturne end-to-end audio, gates, receipts & stage sync', () => {
  it('renders 1,152,000 samples, 6 stems, passes ALL Tier T (T1..T10) & Tier L (L1..L13), and matches repeat bytes', () => {
    const { score, scoreSha256 } = buildCanonicalBurinScore();

    // First render (also produces repeat hash for T7 verification)
    const runA = renderMusicAudio(score, { renderSightPlate: false });
    // Second independent render passing runA.master.pcmSha256 so T7 is actively checked (not skipped)
    const runB = renderMusicAudio(score, {
      renderSightPlate: true,
      repeatPcmSha256: runA.master.pcmSha256,
    });

    // Exact determinism across repeat renders
    expect(runA.scoreSha256).toBe(scoreSha256);
    expect(runB.scoreSha256).toBe(runA.scoreSha256);
    expect(runB.master.pcmSha256).toBe(runA.master.pcmSha256);
    expect(runB.merkle.root).toBe(runA.merkle.root);
    expect(runB.social.pcmSha256).toBe(runA.social.pcmSha256);

    // Exact sample count & 6 stems
    expect(runB.master.l.length).toBe(1_152_000);
    expect(runB.master.r.length).toBe(1_152_000);
    expect(runB.master.l.length).toBe(score.clock.totalFrames * SAMPLES_PER_FRAME);
    expect(runB.stems.map((s) => s.bus)).toEqual([...BUS_IDS]);
    expect(runB.stemNullDbfs).toBeLessThanOrEqual(-90);
    expect(runB.merkle.leaves.length).toBe(6 * 12);

    // Timeline validation
    expect(validateTimeline(runB.timeline)).toEqual([]);
    expect(runB.timeline.renders.master.pcmSha256).toBe(runB.master.pcmSha256);
    expect(runB.timeline.merkle.root).toBe(runB.merkle.root);
    expect(runB.timeline.provenance.ai_generated_samples).toBe(0);

    // Receipt 1.1.0 verification (both verifyMusicReceipt and verifyProvenanceReceipt)
    expect(runB.receipt.receipt_version).toBe('1.1.0');
    expect(runB.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(runB.receipt.zero_ai_attestation.ai_generated_samples).toBe(0);
    expect(runB.receipt.authorship.composition).toBe('rule_engine');
    expect(runB.receipt.audio.pull_sheet.ok).toBe(true);
    expect(runB.receipt.audio.pull_sheet.vault_pct).toBeGreaterThanOrEqual(80);
    expect(verifyMusicReceipt(runB.receipt)).toEqual([]);
    expect(verifyProvenanceReceipt(runB.receipt)).toEqual([]);

    // Gate 9: ALL Tier T (T1..T10) & ALL Tier L (L1..L13) PASS!
    expect(runB.gate.failures).toEqual([]);
    expect(runB.gate.tierTPass).toBe(true);
    expect(runB.gate.tierLPass).toBe(true);
    expect(runB.gate.pass).toBe(true);

    const tChecks = runB.gate.checks.filter((c) => c.tier === 'T');
    const lChecks = runB.gate.checks.filter((c) => c.tier === 'L');
    expect(tChecks.length).toBe(10);
    expect(lChecks.length).toBe(13);
    for (const c of [...tChecks, ...lChecks]) {
      expect(c.ok, `${c.id} (${c.name}) failed: got ${String(c.value)}, want ${c.want}`).toBe(true);
      expect(c.skipped).not.toBe(true);
    }

    // Sight plate PNG generated cleanly
    expect(runB.gate.plate).toBeDefined();
    expect(runB.gate.plate!.png.byteLength).toBeGreaterThan(10_000);
    expect(runB.gate.plate!.png[0]).toBe(0x89);
    expect(runB.gate.plate!.png[1]).toBe(0x50);

    // Social profile sanity (-2.2 dBTP ceiling, -14.0 +- 0.5 LUFS)
    expect(runB.social.metrics.truePeakDbtp).toBeLessThanOrEqual(-2.2);
    expect(Math.abs(runB.social.metrics.lufsI + 14.0)).toBeLessThanOrEqual(0.5);

    // Picture-lock choreography from finalized timeline.avtl.json
    const query = createStageTimelineQuery(runB.timeline);
    const impactEv = runB.timeline.events.find((e) => e.type === 'impact');
    const vacEv = runB.timeline.events.find((e) => e.type === 'vacuum');
    expect(impactEv?.frame).toBe(960);
    expect(impactEv?.sample).toBe(768_000);
    expect(vacEv?.frame).toBe(952);
    expect(vacEv?.dur).toBe(8 * SAMPLES_PER_FRAME);

    expect(evaluateBurinStageAtFrame(runB.timeline, query, 899).cameraPush).toBe(0);
    expect(evaluateBurinStageAtFrame(runB.timeline, query, 900).cameraPush).toBeGreaterThan(0);

    const frozenAngle = evaluateBurinStageAtFrame(runB.timeline, query, 952).armillaryAngleRad;
    for (let f = 952; f <= 959; f++) {
      const st = evaluateBurinStageAtFrame(runB.timeline, query, f);
      expect(st.hitstopActive).toBe(true);
      expect(st.armillaryAngleRad).toBe(frozenAngle);
      expect(st.impactFlash).toBe(0);
    }

    const f960 = evaluateBurinStageAtFrame(runB.timeline, query, 960);
    expect(f960.hitstopActive).toBe(false);
    expect(f960.impactFlash).toBe(1);
    expect(f960.shockRingAlpha).toBe(1);
  }, 120_000);

  it('proves bar-level Merkle edit locality: mutating one piano note in bar 3 leaves drums, bass, and bars 0..2 byte-identical', () => {
    const { score: base } = buildCanonicalBurinScore();

    // Split theme's piano repeat into bar 2 (untouched), bar 3 (1 mutated note), bars 4..5 (untouched)
    const barTicks = 4 * PPQ;
    const themeHook = base.song.patterns.find((p) => p.id === 'p_hook_theme')!;
    const bar2Notes = (themeHook.notes ?? []).filter((n) => n.t < barTicks);
    const bar3NotesBase = (themeHook.notes ?? [])
      .filter((n) => n.t >= barTicks && n.t < 2 * barTicks)
      .map((n) => ({ ...n, t: n.t - barTicks }));

    const bar3NotesMutated = bar3NotesBase.map((n, idx) =>
      idx === 0 && 'midi' in n.p
        ? { ...n, p: { midi: n.p.midi + 2 }, v: Math.min(120, n.v + 5) }
        : n,
    );

    const makeBarSplitScore = (bar3PatternId: string): Score => ({
      ...base,
      song: {
        ...base.song,
        patterns: [
          ...base.song.patterns,
          { id: 'p_piano_bar2_local', lengthTicks: barTicks, notes: bar2Notes },
          { id: 'p_piano_bar3_base', lengthTicks: barTicks, notes: bar3NotesBase },
          { id: 'p_piano_bar3_edit', lengthTicks: barTicks, notes: bar3NotesMutated },
        ],
        sections: base.song.sections.map((sec) => {
          if (sec.id !== 'theme') return sec;
          const nonPiano = sec.order.filter((o) => o.trackId !== 'piano');
          return {
            ...sec,
            order: [
              { trackId: 'piano', patternId: 'p_piano_bar2_local', atBar: 0, repeat: 1 }, // bar 2
              { trackId: 'piano', patternId: bar3PatternId, atBar: 1, repeat: 1 }, // bar 3
              { trackId: 'piano', patternId: 'p_hook_theme', atBar: 2, repeat: 1 }, // bars 4..5
              ...nonPiano,
            ],
          };
        }),
      },
    });

    const before = renderMusicAudio(makeBarSplitScore('p_piano_bar3_base'), {
      maxCorrectionPasses: 0,
      renderSightPlate: false,
    });
    const after = renderMusicAudio(makeBarSplitScore('p_piano_bar3_edit'), {
      maxCorrectionPasses: 0,
      renderSightPlate: false,
    });

    const changedLeaves = diffBarMerkle(before.merkle, after.merkle);
    expect(changedLeaves.length).toBeGreaterThan(0);

    // Every `drums:*`, `bass:*`, `foley:*`, and `vo:*` leaf across all 12 bars MUST remain byte-identical!
    for (const key of changedLeaves) {
      expect(key.startsWith('drums:'), `drums leaf changed: ${key}`).toBe(false);
      expect(key.startsWith('bass:'), `bass leaf changed: ${key}`).toBe(false);
      expect(key.startsWith('foley:'), `foley leaf changed: ${key}`).toBe(false);
      expect(key.startsWith('vo:'), `vo leaf changed: ${key}`).toBe(false);
    }

    // Bar 3 on `music` MUST change, while bars 0..2 on `music` MUST stay byte-identical!
    expect(changedLeaves).toContain('music:3');
    expect(changedLeaves).not.toContain('music:0');
    expect(changedLeaves).not.toContain('music:1');
    expect(changedLeaves).not.toContain('music:2');
  }, 120_000);
});
