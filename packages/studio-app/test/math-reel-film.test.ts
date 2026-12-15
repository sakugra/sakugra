import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FilmDoc, assertValid, hashFilm, sha256Hex } from '@sakugra/contracts';
import { evalPerspectiveCamera, makePlateLayerSourceProvider } from '@sakugra/pixel-renderer';
import { mBin, mConst, mVar, type MathReelSpec } from '../../asset-vault/src/p6/mathReelKit.ts';
import {
  CLIMAX_HOLD_FRAMES,
  compileMathReelFilmDoc,
  createMathReelPlateSources,
  planMathReelTimeline,
  renderMathReelFrame,
} from '../src/film/mathReelFilm.ts';

const ALGEBRA_SPEC: MathReelSpec = {
  slug: 'binomial-identity-orbit',
  title: 'Binomial Expansion Orbit',
  seed: 20261213,
  bpm: 120,
  fps: 60,
  width: 540,
  height: 960,
  curve: 'riemann_orbit',
  steps: [
    { id: 'setup', label: 'SQUARE SUM', expr: '(x + 1)^2', beats: 4, emphasis: 'normal' },
    {
      id: 'distribute',
      label: 'DISTRIBUTE',
      prevExpr: '(x + 1)^2',
      expr: '(x + 1) * (x + 1)',
      beats: 4,
      emphasis: 'reveal',
    },
    {
      id: 'expand',
      label: 'IDENTITY',
      prevExpr: mBin('*', mBin('+', mVar('x'), mConst(1)), mBin('+', mVar('x'), mConst(1))),
      expr: 'x^2 + 2*x + 1',
      beats: 4,
      emphasis: 'climax',
    },
  ],
};

describe('mathReelFilm — Declarative Math Reel Compiler & Renderer', () => {
  it('compiles a valid bar-snapped FilmDoc with kinetic_text, hud_overlay, impactHitPoints, and 0.5s climax hold', () => {
    const doc = compileMathReelFilmDoc(ALGEBRA_SPEC);
    assertValid(FilmDoc, doc);

    expect(doc.header).toMatchObject({
      slug: 'binomial-identity-orbit',
      fps: 60,
      aspect: '9:16',
      bpm: 120,
      durationFrames: 360,
    });
    expect(doc.clock.snapCutsToBars).toBe(true);
    expect(doc.lanes.shots).toHaveLength(3);
    expect(doc.lanes.shots.map((s) => [s.fromFrame, s.toFrame])).toEqual([
      [0, 119],
      [120, 239],
      [240, 359],
    ]);

    const layers = doc.lanes.stage!.layers;
    expect(layers.some((l) => l.kind === 'hud_overlay')).toBe(true);
    expect(layers.filter((l) => l.kind === 'kinetic_text')).toHaveLength(3);
    for (const l of layers) {
      if (l.kind === 'photo_plate' || l.kind === 'video_plate') {
        expect(l.plate.ai_generated_pixels).toBe(0);
      }
    }

    expect(doc.lanes.sound.impactHitPoints).toEqual([120, 240]);

    // 0.5s (30 frames) stillness hold on climax shot camera
    const plan = planMathReelTimeline(ALGEBRA_SPEC);
    expect(plan.climaxHoldTo - plan.climaxHoldFrom + 1).toBe(CLIMAX_HOLD_FRAMES);
    const climaxCam = doc.lanes.shots[2].perspectiveCamera!;
    const holdPose = evalPerspectiveCamera(climaxCam, plan.climaxHoldFrom);
    for (let f = plan.climaxHoldFrom; f <= plan.climaxHoldTo; f++) {
      expect(evalPerspectiveCamera(climaxCam, f)).toEqual(holdPose);
    }

    // Deterministic FilmDoc hash across two compilations
    expect(hashFilm(doc)).toBe(hashFilm(compileMathReelFilmDoc(ALGEBRA_SPEC)));
  });

  it('rejects any spec containing a mathematically false derivation step', () => {
    const badSpec: MathReelSpec = {
      ...ALGEBRA_SPEC,
      slug: 'bad-derivation',
      steps: [
        { id: 's1', label: 'START', expr: '(x + 1)^2', beats: 4 },
        { id: 's2', label: 'BAD', prevExpr: '(x + 1)^2', expr: 'x^2 + 1', beats: 4, emphasis: 'climax' },
      ],
    };
    expect(() => compileMathReelFilmDoc(badSpec)).toThrow(/verifyMathStep failed/);
  });

  it('renders deterministic frames with >= 22% #080A10 negative space and frozen 0.5s climax hold', () => {
    const plan = planMathReelTimeline(ALGEBRA_SPEC);
    const fA = renderMathReelFrame(ALGEBRA_SPEC, 180);
    const fB = renderMathReelFrame(ALGEBRA_SPEC, 180);

    expect(fA.ai_generated_pixels).toBe(0);
    expect(fA.sha256).toBe(fB.sha256);
    expect(sha256Hex(fA.rgba)).toBe(fA.sha256);
    expect(fA.negativeSpacePct).toBeGreaterThanOrEqual(22);

    const holdStart = renderMathReelFrame(ALGEBRA_SPEC, plan.climaxHoldFrom);
    const holdEnd = renderMathReelFrame(ALGEBRA_SPEC, plan.climaxHoldTo);
    expect(holdStart.inClimaxHold).toBe(true);
    expect(holdEnd.inClimaxHold).toBe(true);
    expect(holdStart.sha256).toBe(holdEnd.sha256);
    expect(holdEnd.negativeSpacePct).toBeGreaterThanOrEqual(22);
  });

  it('compiles and renders arbitrary new MathReelSpecs without custom reel code edits', () => {
    const customSpec: MathReelSpec = {
      slug: 'trig-epicycle-16x9',
      title: 'Pythagorean Epicycle',
      seed: 9911,
      bpm: 120,
      fps: 60,
      width: 640,
      height: 360,
      curve: 'fourier_epicycle',
      steps: [
        { id: 'circle', label: 'UNIT CIRCLE', expr: 'sin(x)^2 + cos(x)^2', beats: 4 },
        { id: 'identity', label: 'INVARIANT', prevExpr: 'sin(x)^2 + cos(x)^2', expr: '1', beats: 4, emphasis: 'climax' },
      ],
    };

    const doc = compileMathReelFilmDoc(customSpec);
    assertValid(FilmDoc, doc);
    expect(doc.header.aspect).toBe('16:9');

    const sources = createMathReelPlateSources(customSpec);
    const provider = makePlateLayerSourceProvider(sources);
    const videoLayer = doc.lanes.stage!.layers.find((l) => l.id === 'math_curve_plate')!;
    const plate0 = provider.sourceFor(videoLayer, { frame: 0, pixelsPerUnit: 100 });
    const plateClimax = provider.sourceFor(videoLayer, { frame: 230, pixelsPerUnit: 100 });
    expect(plate0?.rgba.length).toBe(640 * 360 * 4);
    expect(plateClimax?.rgba.length).toBe(640 * 360 * 4);
    expect(sha256Hex(plate0!.rgba)).not.toBe(sha256Hex(plateClimax!.rgba));

    const r1 = renderMathReelFrame(customSpec, 200);
    const r2 = renderMathReelFrame(customSpec, 200);
    expect(r1.sha256).toBe(r2.sha256);
    expect(r1.negativeSpacePct).toBeGreaterThanOrEqual(22);
  });

  it('satisfies size <= 35,840 B, zero node:* / gate imports, pure detMath, and LF endings', () => {
    const filePath = join(import.meta.dirname, '../src/film/mathReelFilm.ts');
    const src = readFileSync(filePath, 'utf8');
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(statSync(filePath).size).toBeLessThanOrEqual(35_840);
    expect(src.includes('\r')).toBe(false);
    expect(codeOnly).not.toMatch(/(from|import\()\s*['"][^'"]*(sakugra-gate|tools\/)/);
    expect(codeOnly).not.toMatch(/from\s+['"]node:/);
    expect(codeOnly).not.toMatch(/Math\.(sin|cos|tan|atan2?|asin|acos|exp|log|pow|hypot|random)\(/);
    expect(codeOnly).not.toMatch(/\*\*/);
  });
});
