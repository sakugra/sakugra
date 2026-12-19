import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CINEMA_SEQUENCE_SCHEMA_VERSION,
  CINEMA_SHOT_BACKENDS,
  CINEMA_TRANSITIONS,
  SCHEMA_VERSION,
  auditCameraSplineMotion,
  buildCinemaTimelineSummary,
  cinemaSequenceTotalSamples,
  computeCinemaBeatGridFrames,
  evalCinemaCameraTrack,
  evalNaturalCubicSpline,
  hashCinemaSequenceDoc,
  hashCinemaSequenceShot,
  locateCinemaSequenceShot,
  minimumJerkEase,
  solveNaturalCubicSplineM,
  validateCinemaSequenceDoc,
  type CinemaCameraTrack,
  type CinemaSequenceDoc,
} from '../src/index.ts';

function makeSampleSequence(): CinemaSequenceDoc {
  return {
    schema_version: CINEMA_SEQUENCE_SCHEMA_VERSION,
    id: 'seq_demo_01',
    slug: 'seq-demo-01',
    title: 'Zero AI Demo Sequence',
    seed: 4242,
    fps: 60,
    width: 1920,
    height: 1080,
    durationFrames: 600,
    aspect: '16:9',
    soundBrief: {
      emotionalArc: 'steel silence breaks into luminous print',
      heroSounds: [
        { name: 'Sub Drop', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'climax sub' },
        { name: 'Thump Body', vaultAssetId: 'audio.foley.landing_thump', role: 'impact meat' },
      ],
      climaxDropFrame: 420,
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
    beatGrid: {
      bpm: 120,
      timeSigNumerator: 4,
      climaxDropFrame: 420,
    },
    shots: [
      {
        id: 'shot_01_blender',
        label: 'Clay Cold Open',
        act: 'Act I',
        fromFrame: 0,
        toFrame: 119,
        source: { backend: 'blender_aov', engine: 'BLENDER_EEVEE', showClayBreakdown: true, claySplitFrac: 0.45 },
        cartridgeId: 'B06',
        accentCartridgeIds: ['C15'],
        transition: { kind: 'HARD_CUT' },
      },
      {
        id: 'shot_02_eval',
        label: 'Generative Arcs',
        act: 'Act I',
        fromFrame: 120,
        toFrame: 239,
        source: { backend: 'eval_script', code: 'function buildFrame(t, f, ctx) {}', seed: 101 },
        cartridgeId: 'C11',
        motionProfile: 'web_ui',
        transition: { kind: 'AOV_PEEL', durationFrames: 18, wipeAxis: 'x' },
      },
      {
        id: 'shot_03_unified',
        label: 'Sculpted Totem',
        act: 'Act II',
        fromFrame: 240,
        toFrame: 359,
        source: { backend: 'unified_scene', scene: { schema: 'sakugra.scene/4.0', id: 's3' } },
        cartridgeId: 'E23',
        accentCartridgeIds: ['F29'],
        heroReveal: true,
        camera: {
          settleHoldFrames: 6,
          keyframes: [
            { frame: 0, pos: [0, 1.5, 5.2], target: [0, 0.8, 0], fovDeg: 46 },
            { frame: 55, pos: [1.2, 1.8, 4.1], target: [0, 0.9, 0], fovDeg: 42 },
            { frame: 113, pos: [0.2, 1.2, 3.0], target: [0, 0.9, 0], fovDeg: 38 },
          ],
        },
        transition: { kind: 'WHIP_BLUR', durationFrames: 8 },
      },
      {
        id: 'shot_04_rig',
        label: 'Verlet Cloth Sweep',
        act: 'Act III',
        fromFrame: 360,
        toFrame: 479,
        source: { backend: 'rig_cloth', rigPreset: 'shadow_shinobi', clipId: 'iaijutsu_unsheathe_slash', clothPreset: 'scarf_obi' },
        cartridgeId: 'E25',
        accentCartridgeIds: ['D19'],
        heroReveal: true,
        camera: {
          settleHoldFrames: 4,
          keyframes: [
            { frame: 0, pos: [-2.0, 1.4, 4.4], target: [0, 0.8, 0], fovDeg: 44 },
            { frame: 60, pos: [0.0, 1.1, 3.4], target: [0, 0.9, 0], fovDeg: 40 },
            { frame: 115, pos: [1.4, 1.3, 3.2], target: [0, 0.9, 0], fovDeg: 38 },
          ],
        },
        transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 14 },
      },
      {
        id: 'shot_05_proof',
        label: 'Copperplate Receipt',
        act: 'Outro',
        fromFrame: 480,
        toFrame: 599,
        source: { backend: 'proof_plate', mode: 'provenance_plate', title: 'SAKUGRA', showSeal: true, showSha256: true, showC2pa: true },
        cartridgeId: 'B10',
        motionProfile: 'proof_still',
        heroReveal: true,
        camera: {
          settleHoldFrames: 12,
          keyframes: [{ frame: 0, pos: [0, 0, 3], target: [0, 0, 0], fovDeg: 40 }],
        },
        transition: { kind: 'FLASH_CUT', durationFrames: 4 },
      },
    ],
    hitMarkers: [
      { id: 'hm_riser', frame: 342, kind: 'riser', riserMs: 1150, communicates: 'tension coils before the silence' },
      { id: 'hm_vac', frame: 411, kind: 'silence_vacuum', vacuumMs: 150, communicates: 'breath held on the blade apex' },
      { id: 'hm_drop', frame: 420, kind: 'hero_impact', vacuumMs: 150, bloomMs: 2400, communicates: 'proof lock lands with mechanical authority' },
    ],
    audioBridges: [
      { shotId: 'shot_03_unified', kind: 'l_cut', offsetFrames: 18, crossfadeFrames: 8 },
      { shotId: 'shot_04_rig', kind: 'j_cut', offsetFrames: 12, crossfadeFrames: 6 },
    ],
    signalCoupling: [
      { id: 'sc_rim', source: 'sub_bass', target: 'rim_light', gain: 0.35, shotIds: ['shot_03_unified', 'shot_04_rig'] },
    ],
  };
}

describe('CinemaSequenceDoc (sakugra.cinema-seq/1) Phase 0 contract', () => {
  it('stays strictly additive without altering SCHEMA_VERSION = 2.3.0, zero node:* imports, LF-only, <= 35 KB', () => {
    expect(SCHEMA_VERSION).toBe('2.3.0');
    expect(CINEMA_SHOT_BACKENDS).toEqual(['unified_scene', 'eval_script', 'blender_aov', 'rig_cloth', 'proof_plate']);
    expect(CINEMA_TRANSITIONS).toEqual(['HARD_CUT', 'WHIP_BLUR', 'NEGATIVE_FLASH', 'FLASH_CUT', 'ASCII_LOCK', 'AOV_PEEL', 'CARTRIDGE_MORPH']);
    const filePath = fileURLToPath(new URL('../src/cinemaSequence.ts', import.meta.url));
    const bytes = readFileSync(filePath);
    const text = bytes.toString('utf8');
    expect(statSync(filePath).size).toBeLessThanOrEqual(35 * 1024);
    expect(bytes.includes(0x0d)).toBe(false);
    expect(text).not.toMatch(/from\s+['"]node:/);
    expect(text).not.toMatch(/Math\.(random|sin|cos|tan|atan2|exp|log|pow|hypot)\b/);
  });

  it('validates a complete 5-backend sequence and enforces Restraint, S0/S2, and 4-frame settle holds', () => {
    const doc = makeSampleSequence();
    const res = validateCinemaSequenceDoc(doc);
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(cinemaSequenceTotalSamples(doc.durationFrames)).toBe(600 * 800);

    // Reject still_poster_only on cinema_60fps motion shot
    const badStill: CinemaSequenceDoc = {
      ...doc,
      shots: doc.shots.map((s, i) => (i === 2 ? { ...s, cartridgeId: 'F33' } : s)),
    };
    expect(validateCinemaSequenceDoc(badStill).errors.join('\n')).toMatch(/still_poster_only/);

    // Reject > 2 accents (Restraint Law)
    const badAccents: CinemaSequenceDoc = {
      ...doc,
      shots: doc.shots.map((s, i) => (i === 2 ? { ...s, accentCartridgeIds: ['D19', 'F29', 'C15'] } : s)),
    };
    expect(validateCinemaSequenceDoc(badAccents).errors.join('\n')).toMatch(/max 2 accents/);

    // Reject heroReveal with < 4 settle frames
    const badSettle: CinemaSequenceDoc = {
      ...doc,
      shots: doc.shots.map((s, i) => (i === 2 ? { ...s, camera: { ...s.camera!, settleHoldFrames: 2 } } : s)),
    };
    expect(validateCinemaSequenceDoc(badSettle).errors.join('\n')).toMatch(/settleHoldFrames >= 4/);

    // Reject S0 emotional arc > 7 words and vacuum outside 60..200 ms
    const badSound: CinemaSequenceDoc = {
      ...doc,
      soundBrief: { ...doc.soundBrief, emotionalArc: 'one two three four five six seven eight' },
      hitMarkers: [{ id: 'v', frame: 410, kind: 'silence_vacuum', vacuumMs: 320, communicates: 'too long' }],
    };
    const soundErrs = validateCinemaSequenceDoc(badSound).errors.join('\n');
    expect(soundErrs).toMatch(/1\.\.7 words/);
    expect(soundErrs).toMatch(/60\.\.200 ms/);
  });

  it('evaluates C2-smooth natural cubic splines with minimum-jerk spacing and exact 4-frame settle holds', () => {
    const xs = [0, 30, 75, 110];
    const ys = [0, 1.8, 0.4, 2.6];
    const M = solveNaturalCubicSplineM(xs, ys);
    // Exact knot interpolation
    for (let i = 0; i < xs.length; i++) {
      expect(evalNaturalCubicSpline(xs, ys, M, xs[i])).toBeCloseTo(ys[i], 10);
    }
    // C2 continuity across interior knot xs[1] = 30
    const eps = 1e-4;
    const fL = evalNaturalCubicSpline(xs, ys, M, 30 - eps);
    const f0 = evalNaturalCubicSpline(xs, ys, M, 30);
    const fR = evalNaturalCubicSpline(xs, ys, M, 30 + eps);
    const d1Left = (f0 - fL) / eps;
    const d1Right = (fR - f0) / eps;
    expect(Math.abs(d1Right - d1Left)).toBeLessThan(1e-3);

    expect(minimumJerkEase(0)).toBe(0);
    expect(minimumJerkEase(0.5)).toBeCloseTo(0.5, 10);
    expect(minimumJerkEase(1)).toBe(1);

    const track: CinemaCameraTrack = {
      settleHoldFrames: 6,
      keyframes: [
        { frame: 0, pos: [-2, 1.2, 5], target: [0, 0.8, 0], fovDeg: 45 },
        { frame: 45, pos: [0.4, 1.9, 3.8], target: [0, 0.9, 0], fovDeg: 40 },
        { frame: 113, pos: [1.5, 1.4, 3.1], target: [0, 0.9, 0], fovDeg: 36 },
      ],
    };
    const audit = auditCameraSplineMotion(track, 120);
    expect(audit.hasMidMotionKink).toBe(false);
    expect(audit.settledTailFrames).toBeGreaterThanOrEqual(6);

    const holdA = evalCinemaCameraTrack(track, 114, 120);
    const holdB = evalCinemaCameraTrack(track, 119, 120);
    expect(holdA.inSettleHold).toBe(true);
    expect(holdB.inSettleHold).toBe(true);
    expect(holdA.pos).toEqual(holdB.pos);
  });

  it('isolates shot-level Merkle hashes when editing one shot and computes integer beat grids', () => {
    const doc = makeSampleSequence();
    const hBefore = doc.shots.map((_, i) => hashCinemaSequenceShot(doc, i));
    const edited: CinemaSequenceDoc = {
      ...doc,
      shots: doc.shots.map((s, i) => (i === 0 ? { ...s, detail: 82 } : s)),
    };
    const hAfter = edited.shots.map((_, i) => hashCinemaSequenceShot(edited, i));

    expect(hAfter[0]).not.toBe(hBefore[0]);
    // Shot 1 transitions from Shot 0 via AOV_PEEL (blends outgoing), so Shot 1 updates:
    expect(hAfter[1]).not.toBe(hBefore[1]);
    // Unchanged downstream shots 2, 3, 4 keep byte-identical Merkle cache keys!
    expect(hAfter[2]).toBe(hBefore[2]);
    expect(hAfter[3]).toBe(hBefore[3]);
    expect(hAfter[4]).toBe(hBefore[4]);
    expect(hashCinemaSequenceDoc(edited)).not.toBe(hashCinemaSequenceDoc(doc));

    const grid = computeCinemaBeatGridFrames(120, 600);
    expect(grid.beatFrames[0]).toBe(0);
    expect(grid.beatFrames[1]).toBe(30);
    expect(grid.barFrames[1]).toBe(120);

    const loc = locateCinemaSequenceShot(doc, 365);
    expect(loc.shot.id).toBe('shot_04_rig');
    expect(loc.localFrame).toBe(5);

    const summary = buildCinemaTimelineSummary(doc);
    expect(summary.shots).toHaveLength(5);
    expect(summary.shots[2].cartridgeCode).toBe('E23');
    expect(summary.shots[2].merkleHash).toBe(hBefore[2]);
  });
});
