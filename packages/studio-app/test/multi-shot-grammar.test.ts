import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FilmDoc, assertValid, hashFilm } from '@sakugra/contracts';
import { evalPerspectiveCamera } from '@sakugra/pixel-renderer';
import {
  DEFAULT_VACUUM_MS,
  MIN_MULTI_SHOT_COUNT,
  MIN_SETTLE_HOLD_FRAMES,
  compileMultiShotArc,
  evalCatmullRomCamera,
  type CameraKnot,
  type MultiShotArcSpec,
} from '../src/film/multiShotGrammar.ts';
import { validateFilmDoc } from '../src/ui/filmDocModel.ts';

const ROOT = join(import.meta.dirname, '../../..');

describe('W6-D: multiShotGrammar — C1 Catmull-Rom Camera & Multi-Shot FilmDoc Compiler', () => {
  it('evaluates C1-continuous Catmull-Rom camera splines with smooth interior velocity and endpoint clamping', () => {
    const knots: CameraKnot[] = [
      { t: 0.0, pos: [-3.0, 2.0, 7.5], target: [0, 0.8, 0], fovDeg: 48, rollDeg: -2 },
      { t: 0.45, pos: [-0.8, 1.3, 5.2], target: [0.1, 0.9, 0], fovDeg: 40, rollDeg: 1.5 },
      { t: 1.35, pos: [1.1, 0.5, 3.1], target: [-0.05, 1.0, 0.1], fovDeg: 28, rollDeg: 4 },
      { t: 2.2, pos: [0.2, 1.1, 2.2], target: [0, 0.95, 0], fovDeg: 34, rollDeg: 0 },
    ];

    // Exact knot interpolation
    for (const k of knots) {
      const ev = evalCatmullRomCamera(knots, k.t);
      expect(ev.t).toBeCloseTo(k.t, 12);
      for (let d = 0; d < 3; d++) {
        expect(ev.pos[d]).toBeCloseTo(k.pos[d], 10);
        expect(ev.target[d]).toBeCloseTo(k.target[d], 10);
      }
      expect(ev.fovDeg).toBeCloseTo(k.fovDeg, 10);
      expect(ev.rollDeg).toBeCloseTo(k.rollDeg ?? 0, 10);
    }

    // C1 velocity continuity across interior knots (non-uniform knot spacing)
    const eps = 1e-4;
    for (let i = 1; i < knots.length - 1; i++) {
      const tk = knots[i].t;
      const left = evalCatmullRomCamera(knots, tk - eps);
      const mid = evalCatmullRomCamera(knots, tk);
      const right = evalCatmullRomCamera(knots, tk + eps);
      for (let d = 0; d < 3; d++) {
        const vL = (mid.pos[d] - left.pos[d]) / eps;
        const vR = (right.pos[d] - mid.pos[d]) / eps;
        expect(Math.abs(vR - vL)).toBeLessThan(1e-2);

        const tvL = (mid.target[d] - left.target[d]) / eps;
        const tvR = (right.target[d] - mid.target[d]) / eps;
        expect(Math.abs(tvR - tvL)).toBeLessThan(1e-2);
      }
      const fvL = (mid.fovDeg - left.fovDeg) / eps;
      const fvR = (right.fovDeg - mid.fovDeg) / eps;
      expect(Math.abs(fvR - fvL)).toBeLessThan(2e-2);

      const rvL = (mid.rollDeg - left.rollDeg) / eps;
      const rvR = (right.rollDeg - mid.rollDeg) / eps;
      expect(Math.abs(rvR - rvL)).toBeLessThan(2e-2);
    }

    // Endpoint clamping
    const before = evalCatmullRomCamera(knots, -5.0);
    expect(before.t).toBe(0);
    expect(before.pos).toEqual([...knots[0].pos]);
    expect(before.fovDeg).toBe(knots[0].fovDeg);

    const after = evalCatmullRomCamera(knots, 99.0);
    expect(after.t).toBe(2.2);
    expect(after.pos).toEqual([...knots[knots.length - 1].pos]);
    expect(after.fovDeg).toBe(knots[knots.length - 1].fovDeg);

    expect(() => evalCatmullRomCamera([], 0)).toThrow();
    expect(() => evalCatmullRomCamera([knots[0], { ...knots[1], t: 0 }], 0)).toThrow();
  });

  it('compiles a deterministic, bar-snapped, validateFilmDoc-valid multi-shot FilmDoc with blackout vacuum and settle hold', () => {
    const spec: MultiShotArcSpec = {
      slug: 'event-nocturne-arc',
      title: 'Event Horizon Nocturne',
      bpm: 128,
      fps: 60,
      durationSec: 20,
      seed: 20261214,
      heroCartridgeId: 'dore_engraving',
      accentCartridgeId: 'sobel_ascii',
      vacuumMs: DEFAULT_VACUUM_MS,
      settleHoldFrames: 6,
    };

    const resA = compileMultiShotArc(spec);
    const resB = compileMultiShotArc(spec);

    assertValid(FilmDoc, resA.doc);
    expect(validateFilmDoc(resA.doc)).toEqual(resA.doc);
    expect(hashFilm(resA.doc)).toBe(hashFilm(resB.doc));
    expect(resA.shots).toEqual(resB.shots);
    expect(resA.cameraSplines).toEqual(resB.cameraSplines);

    expect(resA.doc.clock.snapCutsToBars).toBe(true);
    expect(resA.shots.length).toBeGreaterThanOrEqual(MIN_MULTI_SHOT_COUNT);
    expect(resA.doc.lanes.shots.length).toBe(resA.shots.length);
    expect(resA.shots.map((s) => s.role)).toEqual([
      'wide_establish',
      'low_approach',
      'macro_detail',
      'climax_cut_1',
      'climax_cut_2',
      'climax_cut_3',
      'climax_cut_4',
      'settle_hold',
      'horizon_pullout',
    ]);

    // Contiguous frame coverage from 0 to durationFrames - 1
    let expectedFrom = 0;
    for (const s of resA.doc.lanes.shots) {
      expect(s.fromFrame).toBe(expectedFrom);
      expect(s.toFrame).toBeGreaterThanOrEqual(s.fromFrame);
      expectedFrom = s.toFrame + 1;
    }
    expect(expectedFrom).toBe(resA.doc.header.durationFrames);

    // Zero-AI pixel invariant on stage plates and receipt card
    for (const layer of resA.doc.lanes.stage?.layers ?? []) {
      if (layer.kind === 'photo_plate' || layer.kind === 'video_plate') {
        expect(layer.plate.ai_generated_pixels).toBe(0);
      }
    }
    expect(resA.doc.lanes.shots.at(-1)?.receiptCard?.showZeroAiBadge).toBe(true);

    // Exact 150 ms (9 frames @ 60 fps) blackout_vacuum immediately before climax drop
    expect(resA.vacuumWindowSec).toBeCloseTo(0.15, 6);
    expect(resA.vacuumSpan.toFrame - resA.vacuumSpan.fromFrame + 1).toBe(9);
    const dropShot = resA.doc.lanes.shots.find((s) => s.id === 'climax_cut_1')!;
    expect(resA.vacuumSpan.toFrame + 1).toBe(dropShot.fromFrame);
    const blackout = resA.doc.lanes.edit?.events?.find((e) => e.kind === 'blackout_vacuum');
    expect(blackout).toEqual({
      kind: 'blackout_vacuum',
      fromFrame: resA.vacuumSpan.fromFrame,
      toFrame: resA.vacuumSpan.toFrame,
      colorHex: '000000',
    });

    // Settle hold >= 4 frames (and >= requested 6 frames) with frozen camera pose
    expect(resA.settleWindow.frames).toBeGreaterThanOrEqual(6);
    expect(resA.settleWindow.frames).toBeGreaterThanOrEqual(MIN_SETTLE_HOLD_FRAMES);
    const settleFilmShot = resA.doc.lanes.shots.find((s) => s.id === 'settle_hold')!;
    expect(settleFilmShot.beatSyncMode).toBe('narrative_hold');
    const holdPose = evalPerspectiveCamera(settleFilmShot.perspectiveCamera!, resA.settleWindow.fromFrame);
    for (let f = resA.settleWindow.fromFrame; f <= resA.settleWindow.toFrame; f++) {
      expect(evalPerspectiveCamera(settleFilmShot.perspectiveCamera!, f)).toEqual(holdPose);
    }

    // Scale contrast between wide_establish and macro_detail / climax cuts
    const wideSpline = resA.cameraSplines['wide_establish'];
    const macroSpline = resA.cameraSplines['macro_detail'];
    expect(wideSpline[0].fovDeg).toBeGreaterThan(macroSpline[0].fovDeg + 15);
  });

  it('handles 6-bar minimum arc, clamps settleHoldFrames >= 4, and rejects invalid specs', () => {
    const minArc = compileMultiShotArc({
      slug: 'min-six-bar',
      title: 'Six Bar Minimum',
      bpm: 120,
      durationSec: 12,
      seed: 42,
      heroCartridgeId: 'maritime_1bit_stipple',
      vacuumMs: 150,
      settleHoldFrames: 2, // below 4 -> clamped to >= 4
    });
    assertValid(FilmDoc, minArc.doc);
    expect(minArc.shots.length).toBeGreaterThanOrEqual(MIN_MULTI_SHOT_COUNT);
    expect(minArc.settleWindow.frames).toBeGreaterThanOrEqual(MIN_SETTLE_HOLD_FRAMES);

    expect(() => compileMultiShotArc({
      slug: 'too-short',
      title: 'Too Short',
      bpm: 120,
      durationSec: 6,
      seed: 1,
      heroCartridgeId: 'dore_engraving',
    })).toThrow();
    expect(() => compileMultiShotArc({
      slug: 'bad-cart',
      title: 'Bad Cartridge',
      bpm: 128,
      durationSec: 16,
      seed: 1,
      heroCartridgeId: 'nonexistent_cartridge',
    })).toThrow();
  });

  it('satisfies ./multi-shot export, <= 18 KB size, pure detMath, LF-only, and zero node:* / tools/ imports', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'packages/studio-app/package.json'), 'utf8'));
    expect(pkg.exports['./multi-shot']).toBe('./src/film/multiShotGrammar.ts');

    const modPath = join(ROOT, 'packages/studio-app/src/film/multiShotGrammar.ts');
    const src = readFileSync(modPath, 'utf8');
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(statSync(modPath).size).toBeLessThanOrEqual(18_432);
    expect(src.includes('\r')).toBe(false);
    expect(codeOnly).not.toMatch(/(from|import\()\s*['"][^'"]*(sakugra-gate|tools\/)/);
    expect(codeOnly).not.toMatch(/from\s+['"]node:/);
    expect(codeOnly).not.toMatch(/Math\.(sin|cos|tan|atan2?|asin|acos|exp|log|pow|hypot|random)\(/);
    expect(codeOnly).not.toMatch(/\*\*/);
  });
});
