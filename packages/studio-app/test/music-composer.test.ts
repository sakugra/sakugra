/**
 * Phase 1 Slice V6 (`music-composer-v0`) test suite:
 *  - Rational Sync Solver across Burin Nocturne and multi-anchor frame targets
 *  - `S-B1` Burin & Felt cartridge vault ID verification against `vault/index.json`
 *  - Full `composeScore` determinism, S0-S3 law invariants, and section 3.4 fixture fidelity
 *  - 64-candidate hook generator scoring & 100-salt diversity (< 5% fingerprint collision rate)
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLES_PER_FRAME,
  sampleToFrame,
  tickToSample,
  validateScore,
  type PictureAnchor,
} from '@sakugra/contracts';
import {
  HOOK_CANDIDATE_COUNT,
  S_B1_BURIN_FELT,
  composeScore,
  createBurinNocturneFixtureScore,
  generateHook,
  hookIntervalFingerprint,
  planForm,
  solvePictureSync,
} from '../src/music/compose/index.ts';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(THIS_DIR, '..', '..', '..');

interface VaultIndexJson {
  readonly assets: readonly { readonly id: string }[];
}

function loadVaultAssetIds(): Set<string> {
  const raw = readFileSync(join(REPO_ROOT, 'vault', 'index.json'), 'utf8');
  const parsed = JSON.parse(raw) as VaultIndexJson;
  return new Set(parsed.assets.map((a) => a.id));
}

describe('V6 Rational Picture-Lock Sync Solver (solvePictureSync)', () => {
  it('solves the Burin Nocturne slice (1440 frames, impact @ 960) to exact 120 BPM / bar 8', () => {
    const res = solvePictureSync({
      totalFrames: 1440,
      anchors: [{ frame: 960, kind: 'hitstop', want: 'impact', weight: 10 }],
      tempoRange: S_B1_BURIN_FELT.tempo,
    });
    expect(res.spq).toEqual([24000, 1]);
    expect(res.bpmMilli).toBe(120_000);
    expect(res.totalBars).toBe(12);
    expect(res.dropBar).toBe(8);
    expect(res.dropTick).toBe(8 * 4 * PPQ);
    expect(res.dropSample).toBe(768_000);
    expect(res.dropFrame).toBe(960);
    expect(res.anchorErrors).toEqual([
      { frame: 960, kind: 'hitstop', want: 'impact', errorFrames: 0 },
    ]);
  });

  it('locks multiple anchor targets cleanly with errorFrames === 0 on impact anchors', () => {
    // 1080 frames (18 s), impact @ frame 720 (66.7%), downbeat @ frame 240
    const res1080 = solvePictureSync({
      totalFrames: 1080,
      anchors: [
        { frame: 240, kind: 'cut', want: 'downbeat', weight: 4 },
        { frame: 720, kind: 'hitstop', want: 'impact', weight: 10 },
      ],
      tempoRange: S_B1_BURIN_FELT.tempo,
    });
    expect(res1080.dropFrame).toBe(720);
    expect(res1080.spq).toEqual([24000, 1]);
    expect(res1080.totalBars).toBe(9);
    expect(res1080.dropBar).toBe(6);
    expect(res1080.anchorErrors.find((a) => a.want === 'impact')?.errorFrames).toBe(0);
    expect(res1080.anchorErrors.find((a) => a.want === 'downbeat')?.errorFrames).toBe(0);

    // Non-120 frame-locked target: 90 BPM -> 160 frames/bar; total 1280 frames (8 bars), impact @ 800 (bar 5 = 62.5%)
    const res90 = solvePictureSync({
      totalFrames: 1280,
      anchors: [{ frame: 800, kind: 'hitstop', want: 'impact', weight: 10 }],
      tempoRange: S_B1_BURIN_FELT.tempo,
    });
    expect(res90.dropFrame).toBe(800);
    expect(res90.spq).toEqual([32000, 1]);
    expect(res90.bpmMilli).toBe(90_000);
    expect(res90.dropBar).toBe(5);
    expect(res90.anchorErrors[0].errorFrames).toBe(0);

    // Arbitrary non-frame-locked impact target: 900 frames, impact @ 630 (70%) solved via exact rational spq
    const resExact = solvePictureSync({
      totalFrames: 900,
      anchors: [{ frame: 630, kind: 'hitstop', want: 'impact', weight: 10 }],
      tempoRange: S_B1_BURIN_FELT.tempo,
    });
    expect(resExact.dropFrame).toBe(630);
    expect(resExact.dropSample).toBe(630 * SAMPLES_PER_FRAME);
    expect(resExact.anchorErrors[0].errorFrames).toBe(0);
    expect(resExact.bpmMilli).toBeGreaterThanOrEqual(60_000);
    expect(resExact.bpmMilli).toBeLessThanOrEqual(120_000);
  });

  it('rejects impact anchors outside the 60%..85% climax window', () => {
    expect(() =>
      solvePictureSync({
        totalFrames: 1440,
        anchors: [{ frame: 360, kind: 'hitstop', want: 'impact', weight: 10 }],
        tempoRange: S_B1_BURIN_FELT.tempo,
      }),
    ).toThrow(/60%\.\.85%/);
  });
});

describe('V6 S-B1 Burin & Felt cartridge & vault ID verification', () => {
  it('verifies every concrete vault ID referenced by S-B1 exists in vault/index.json', () => {
    const vaultIds = loadVaultAssetIds();

    expect(vaultIds.has(S_B1_BURIN_FELT.spaceId)).toBe(true);
    expect(vaultIds.has(S_B1_BURIN_FELT.heroChain.spaceId)).toBe(true);
    expect(vaultIds.has(S_B1_BURIN_FELT.propResonators.armillaryRing.propVaultId)).toBe(true);
    expect(vaultIds.has(S_B1_BURIN_FELT.propResonators.armillaryRing.body.exciterVaultId!)).toBe(true);
    expect(vaultIds.has(S_B1_BURIN_FELT.propResonators.copperPlate.body.exciterVaultId!)).toBe(true);

    // Check every voice track instrument except the scene-struck prop resonator id (`music.props.*`).
    for (const vt of S_B1_BURIN_FELT.voiceTracks) {
      if (!vt.instrument.startsWith('music.props.')) {
        expect(vaultIds.has(vt.instrument), `missing vault id: ${vt.instrument}`).toBe(true);
      }
    }

    // Check every Atelier Kit percussion lane uses a real vault recording and an honest `perc:*` need label.
    for (const lane of S_B1_BURIN_FELT.percussionKit) {
      expect(vaultIds.has(lane.vaultId), `missing perc vault id: ${lane.vaultId}`).toBe(true);
      expect(lane.need.startsWith('perc:')).toBe(true);
    }

    // Check every S2 hero impact layer (real vault ids or scene-struck prop resonator).
    for (const layer of S_B1_BURIN_FELT.heroChain.impactLayers) {
      if (!layer.startsWith('music.props.')) {
        expect(vaultIds.has(layer), `missing impact layer vault id: ${layer}`).toBe(true);
      }
    }

    // Check B06..B10 accent table has all 5 paired cartridges and <= 3 override fields each.
    expect(S_B1_BURIN_FELT.pairs).toEqual(['B06', 'B07', 'B08', 'B09', 'B10']);
    for (const code of S_B1_BURIN_FELT.pairs) {
      const accent = S_B1_BURIN_FELT.accents?.[code];
      expect(accent, `missing accent for ${code}`).toBeDefined();
      expect(Object.keys(accent!).length).toBeLessThanOrEqual(3);
      if (accent?.spaceId) {
        expect(vaultIds.has(accent.spaceId)).toBe(true);
      }
    }
  });

  it('uses the canonical 3+3+2 Atelier Kit groove grid and valid S2 timing constants', () => {
    const thump = S_B1_BURIN_FELT.percussionKit.find((k) => k.trackId === 'thump');
    expect(thump?.need).toBe('perc:low_drum');
    expect(thump?.grids.theme[0]).toBe('X..x..x.X..x..x.');
    expect(S_B1_BURIN_FELT.heroChain.riserSamples).toBe(72_000);
    expect(S_B1_BURIN_FELT.heroChain.vacuumFrames).toBe(8);
    expect(S_B1_BURIN_FELT.heroChain.preDelaySamples).toBe(1_680);
    expect(S_B1_BURIN_FELT.heroChain.bloomSamples).toBe(120_000);
  });
});

describe('V6 Composer v0: composeScore, S0-S3 invariants, determinism & fixture', () => {
  const BURIN_ANCHORS: readonly PictureAnchor[] = [
    { frame: 960, kind: 'hitstop', want: 'impact', weight: 10 },
  ];

  it('composes a valid, deterministic S0-S3 compliant Score landing impact on exact frame 960', () => {
    const input = {
      arc: 'ink dries, breath held, bell breaks',
      cartridgeId: 'S-B1',
      visualCartridgeIds: ['B07'],
      totalFrames: 1440,
      seed: 1414,
      salt: 'burin_nocturne_v1_salt_000000001',
      anchors: BURIN_ANCHORS,
      composerVersion: '0.1.0' as const,
    };

    const runA = composeScore(input);
    const runB = composeScore(input);

    // Byte-identical determinism on repeat calls.
    expect(runA.scoreSha256).toBe(runB.scoreSha256);
    expect(runA.scoreSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(runA.score).toEqual(runB.score);

    // Schema validation passes with zero errors.
    expect(validateScore(runA.score)).toEqual([]);

    // Sync & exact impact frame 960 (sample 768,000 = 66.7%).
    const { score, sync } = runA;
    expect(sync.spq).toEqual([24000, 1]);
    expect(sync.dropBar).toBe(8);
    expect(sync.dropSample).toBe(768_000);
    expect(sync.dropFrame).toBe(960);
    expect(tickToSample(score.tempo[0], score.brief.climaxTick)).toBe(768_000);
    expect(sampleToFrame(tickToSample(score.tempo[0], score.brief.climaxTick))).toBe(960);

    // S0 invariants: arc <= 7 words, 1..3 heroes, climax inside 60..85%.
    const arcWords = score.brief.arc.trim().split(/\s+/).length;
    expect(arcWords).toBeGreaterThanOrEqual(1);
    expect(arcWords).toBeLessThanOrEqual(7);
    expect(score.brief.heroes.length).toBeGreaterThanOrEqual(1);
    expect(score.brief.heroes.length).toBeLessThanOrEqual(3);
    const climaxRatio = sync.dropSample / (score.clock.totalFrames * SAMPLES_PER_FRAME);
    expect(climaxRatio).toBeGreaterThanOrEqual(0.6);
    expect(climaxRatio).toBeLessThanOrEqual(0.85);

    // S1 invariant: <= 3 foreground streams active in any section.
    const foregroundRoles = new Set(['hero_impact', 'lead', 'vo', 'bass', 'kick', 'snare']);
    const trackMap = new Map(score.song.tracks.map((t) => [t.id, t]));
    for (const sec of score.song.sections) {
      const activeFg = new Set<string>();
      for (const ord of sec.order) {
        const tr = trackMap.get(ord.trackId);
        if (tr && foregroundRoles.has(tr.mixRole)) {
          activeFg.add(tr.id);
        }
      }
      expect(activeFg.size, `section ${sec.id} exceeded 3 foreground streams`).toBeLessThanOrEqual(3);
    }

    // S2 invariants: riser -> 8-frame vacuum (133.3 ms in 60..200 ms) -> 4-layer impact at exact dropSample.
    const riser = score.song.cues.find((c) => c.kind === 'riser');
    const vacuum = score.song.cues.find((c) => c.kind === 'vacuum');
    const impact = score.song.cues.find((c) => c.kind === 'impact');
    expect(riser).toBeDefined();
    expect(vacuum).toBeDefined();
    expect(impact).toBeDefined();

    if (riser?.kind === 'riser' && vacuum?.kind === 'vacuum' && impact?.kind === 'impact') {
      const vacuumSamples = vacuum.frames * SAMPLES_PER_FRAME;
      const vacuumMs = (vacuumSamples / 48_000) * 1000;
      expect(vacuum.frames).toBe(8);
      expect(vacuumMs).toBeGreaterThanOrEqual(60);
      expect(vacuumMs).toBeLessThanOrEqual(200);
      expect(vacuum.endSample).toBe(impact.atSample);
      expect(riser.endSample).toBe(vacuum.endSample - vacuumSamples);
      expect(riser.samples).toBe(72_000);
      expect(sampleToFrame(riser.endSample - riser.samples)).toBe(862);
      expect(sampleToFrame(riser.endSample)).toBe(952);
      expect(impact.atSample).toBe(768_000);
      expect(impact.layers).toHaveLength(4);
      expect(impact.preDelaySamples).toBe(1_680);
      expect(impact.bloomSamples).toBe(120_000);
      expect(impact.communicates.length).toBeGreaterThan(5);
    }

    // S3 invariant: continuous automation on `pad` (cutoff & width) preventing static tones.
    const padCutoff = score.song.automation.find((a) => a.target === 'pad' && a.param === 'cutoff');
    const padWidth = score.song.automation.find((a) => a.target === 'pad' && a.param === 'width');
    expect(padCutoff).toBeDefined();
    expect(padWidth).toBeDefined();
    expect(padCutoff!.points.length).toBeGreaterThanOrEqual(12);
    const uniqueCutoffVals = new Set(padCutoff!.points.map(([, v]) => v));
    expect(uniqueCutoffVals.size).toBeGreaterThanOrEqual(4);

    // Form tiling: intro -> theme -> build -> hush -> drop -> outro covering bars 0..12.
    expect(score.song.sections.map((s) => [s.role, s.startBar, s.bars])).toEqual([
      ['intro', 0, 2],
      ['theme', 2, 4],
      ['build', 6, 1],
      ['hush', 7, 1],
      ['drop', 8, 3],
      ['outro', 11, 1],
    ]);
    // Hush section has zero new note triggers so vacuum stays unobstructed.
    expect(score.song.sections.find((s) => s.role === 'hush')?.order).toEqual([]);
  });

  it('produces the exact section 3.4 Burin Nocturne fixture Score', () => {
    const fix = createBurinNocturneFixtureScore();
    expect(validateScore(fix.score)).toEqual([]);
    expect(fix.score.id).toBe('burin-nocturne-fixture');
    expect(fix.score.clock.totalFrames).toBe(1440);
    expect(fix.score.tempo).toEqual([{ tick: 0, sample: 0, spq: [24000, 1] }]);
    expect(fix.score.key).toEqual({ tonicPc: 2, mode: 'dorian' });
    expect(fix.score.brief.climaxTick).toBe(8 * 4 * PPQ);
    expect(fix.score.song.chords[8].midi).toEqual([50, 57, 62, 65]);

    const seg = fix.score.tempo[0];
    const barTicks = 4 * PPQ;
    expect(
      fix.score.song.sections.map((s) => ({
        role: s.role,
        startSample: tickToSample(seg, s.startBar * barTicks),
        endSample: tickToSample(seg, (s.startBar + s.bars) * barTicks),
      })),
    ).toEqual([
      { role: 'intro', startSample: 0, endSample: 192_000 },
      { role: 'theme', startSample: 192_000, endSample: 576_000 },
      { role: 'build', startSample: 576_000, endSample: 672_000 },
      { role: 'hush', startSample: 672_000, endSample: 768_000 },
      { role: 'drop', startSample: 768_000, endSample: 1_056_000 },
      { role: 'outro', startSample: 1_056_000, endSample: 1_152_000 },
    ]);
  });

  it('evaluates 64 hook candidates and achieves < 5% fingerprint collision rate across 100 distinct salts', () => {
    const sections = planForm(12, 8);
    const sampleHook = generateHook({
      cartridge: S_B1_BURIN_FELT,
      sections,
      key: { tonicPc: 2, mode: 'dorian' },
      barTicks: 4 * PPQ,
      seed: 1414,
      salt: 'hook_probe_salt_0001',
    });
    expect(sampleHook.candidates).toHaveLength(HOOK_CANDIDATE_COUNT);
    const maxScore = Math.max(...sampleHook.candidates.map((c) => c.score.total));
    expect(sampleHook.winner.score.total).toBe(maxScore);

    // Compose across 100 distinct salts with S-B1 and measure hook interval fingerprint diversity.
    const SALT_COUNT = 100;
    const fingerprints = new Set<string>();
    const shaSet = new Set<string>();

    for (let i = 0; i < SALT_COUNT; i++) {
      const salt = `burin_diversity_salt_${String(i).padStart(4, '0')}`;
      const { score, scoreSha256 } = composeScore({
        arc: 'ink dries, breath held, bell breaks',
        cartridgeId: 'S-B1',
        visualCartridgeIds: ['B07'],
        totalFrames: 1440,
        seed: 1414,
        salt,
        anchors: BURIN_ANCHORS,
        composerVersion: '0.1.0',
      });
      shaSet.add(scoreSha256);
      const hookPat = score.song.patterns.find((p) => p.id === 'p_hook_theme');
      expect(hookPat?.notes?.length).toBeGreaterThanOrEqual(7);
      fingerprints.add(hookIntervalFingerprint(hookPat!.notes!));
    }

    const collisions = SALT_COUNT - fingerprints.size;
    const collisionRate = collisions / SALT_COUNT;
    expect(shaSet.size).toBe(SALT_COUNT);
    expect(collisionRate).toBeLessThan(0.05);
  });

  it('enforces S0 <= 7-word brief arc, smooth voice leading, and per-visual B06..B10 tempo accents', () => {
    expect(() =>
      composeScore({
        arc: 'one two three four five six seven eight',
        totalFrames: 1440,
        seed: 1414,
        salt: 'too_many_words_salt_0001',
      }),
    ).toThrow(/1\.\.7 words/);

    // B09 (Chiaroscuro Statue) accent requests 75 BPM, which hits frame 960 at bar 5 (5 * 192 = 960).
    const b09 = composeScore({
      arc: 'stone breath held, shadow breaks',
      cartridgeId: 'S-B1',
      visualCartridgeIds: ['B09'],
      totalFrames: 1440,
      seed: 1414,
      salt: 'b09_accent_salt_00000001',
      anchors: BURIN_ANCHORS,
    });
    expect(validateScore(b09.score)).toEqual([]);
    expect(b09.sync.spq).toEqual([38400, 1]);
    expect(b09.sync.bpmMilli).toBe(75_000);
    expect(b09.sync.dropFrame).toBe(960);

    // Check chord voice-leading smoothness: consecutive 4-note voicings stay compact in chamber register.
    const chords = b09.score.song.chords;
    expect(chords.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < chords.length; i++) {
      const prev = chords[i - 1].midi!;
      const curr = chords[i].midi!;
      const n = Math.min(prev.length, curr.length);
      let totalMove = 0;
      for (let k = 0; k < n; k++) {
        totalMove += Math.abs(curr[k] - prev[k]);
      }
      expect(totalMove / n).toBeLessThanOrEqual(5);
    }
  });
});
