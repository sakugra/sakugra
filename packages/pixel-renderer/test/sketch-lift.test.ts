import type { SketchDocument, SketchPoint, SketchStroke } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { compileRedlineHints, liftSketchToGbuffer, stabilizeSketchStroke } from '../src/index.ts';

const pt = (x: number, y: number, i = 0): SketchPoint => ({ x, y, pressure: 1, tMs: i * 8 });

const stroke = (over: Partial<SketchStroke> & { points: SketchPoint[] }): SketchStroke => ({
  id: 's', layer: 'silhouette', closed: false, widthPx: 6, ...over,
});

const circle = stroke({
  id: 'disc',
  closed: true,
  points: Array.from({ length: 64 }, (_, i) => {
    const a = (i / 64) * Math.PI * 2;
    return pt(0.5 + 0.35 * Math.cos(a), 0.5 + 0.35 * Math.sin(a), i);
  }),
});

const doc = (strokes: SketchStroke[], over: Partial<SketchDocument> = {}): SketchDocument => ({
  width: 96, height: 96, craftAssist: 0, symmetryX: false, guideMode: 'none', strokes, ...over,
});

const normalAt = (rgba: Uint8Array, x: number, y: number): number[] =>
  [0, 1, 2].map((c) => (rgba[(y * 96 + x) * 4 + c] / 255) * 2 - 1);

describe('stabilizeSketchStroke', () => {
  const jitter = stroke({ points: Array.from({ length: 60 }, (_, i) => pt(0.1 + i * 0.012, 0.5 + (i % 2 ? 0.01 : -0.01), i)) });
  // Path length: every zigzag adds to it, so shorter means smoother.
  const wobble = (s: SketchStroke): number =>
    s.points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - s.points[i].x, p.y - s.points[i].y), 0);

  it('keeps raw points at 0 and smooths monotonically', () => {
    expect(stabilizeSketchStroke(jitter, 0)[0].points).toEqual(jitter.points);
    const [a, b, c] = [0, 50, 100].map((k) => wobble(stabilizeSketchStroke(jitter, k)[0]));
    expect(b).toBeLessThan(a);
    expect(c).toBeLessThan(b);
    const out = stabilizeSketchStroke(jitter, 100)[0].points;
    expect(out.at(-1)!.x).toBeCloseTo(jitter.points.at(-1)!.x, 6);
  });

  it('mirrors across x with a _sym id', () => {
    const [primary, mirrored] = stabilizeSketchStroke(jitter, 40, true);
    expect(mirrored.id).toBe('s_sym');
    expect(mirrored.points.map((p) => p.x)).toEqual(primary.points.map((p) => 1 - p.x));
  });
});

describe('liftSketchToGbuffer', () => {
  it('lifts a disc into a hemisphere with unit normals', () => {
    const g = liftSketchToGbuffer(doc([circle]));
    expect(g.subjectMask[48 * 96 + 48]).toBe(1);
    expect(g.subjectMask[0]).toBe(0);
    expect(Array.from(g.diffuseRgba.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(g.diffuseRgba.slice((48 * 96 + 48) * 4, (48 * 96 + 48) * 4 + 4))).toEqual([216, 208, 192, 255]);
    expect(normalAt(g.normalRgba, 48, 48)[2]).toBeGreaterThan(0.99);
    expect(normalAt(g.normalRgba, 20, 48)[0]).toBeLessThan(-0.5); // left flank faces left
    expect(normalAt(g.normalRgba, 48, 20)[1]).toBeGreaterThan(0.5); // top flank faces up
    for (let i = 0; i < 96 * 96; i++) {
      if (g.subjectMask[i]) expect(Math.hypot(...normalAt(g.normalRgba, i % 96, Math.floor(i / 96)))).toBeCloseTo(1, 1);
    }
    expect(g.ai_generated_pixels).toBe(0);
    expect(g.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(liftSketchToGbuffer(doc([circle])).sha256).toBe(g.sha256);
  });

  it('marks ridges and valleys, darkens valleys, and changes the hash', () => {
    const crease = (polarity: 1 | -1): SketchStroke =>
      stroke({ id: 'c', layer: 'crease', polarity, points: [pt(0.3, 0.5), pt(0.7, 0.5, 1)] });
    const flat = liftSketchToGbuffer(doc([circle]));
    const ridge = liftSketchToGbuffer(doc([circle, crease(1)]));
    const valley = liftSketchToGbuffer(doc([circle, crease(-1)]));
    const i = 48 * 96 + 48;
    expect([flat.partIds[i], ridge.partIds[i], valley.partIds[i]]).toEqual([1, 2, 3]);
    expect(valley.shadowMask[i]).toBeGreaterThan(flat.shadowMask[i]);
    expect(ridge.sha256).not.toBe(valley.sha256);
    expect(normalAt(ridge.normalRgba, 48, 45)[1]).toBeGreaterThan(0.3);
    expect(normalAt(valley.normalRgba, 48, 45)[1]).toBeLessThan(-0.3);
  });

  it('falls back to a thick stroke when open, with symmetry', () => {
    const line = stroke({ widthPx: 8, points: [pt(0.2, 0.2), pt(0.2, 0.8, 1)] });
    const g = liftSketchToGbuffer(doc([line], { symmetryX: true }));
    expect(g.subjectMask[48 * 96 + 19]).toBe(1);
    expect(g.subjectMask[48 * 96 + 76]).toBe(1);
    expect(g.subjectMask[48 * 96 + 48]).toBe(0);
  });

  it('handles an empty document', () => {
    const g = liftSketchToGbuffer(doc([]));
    expect(g.subjectMask.every((v) => v === 0)).toBe(true);
  });
});

describe('compileRedlineHints', () => {
  it('reports loops, direction, regions and the combined box', () => {
    const loop = stroke({
      id: 'r1', layer: 'redline_fix', note: 'ear too big',
      points: [pt(0.1, 0.1), pt(0.2, 0.1), pt(0.2, 0.2), pt(0.1, 0.2), pt(0.1, 0.105)],
    });
    const arrow = stroke({ id: 'r2', layer: 'redline_fix', points: [pt(0.8, 0.7), pt(0.8, 0.9)] });
    const report = compileRedlineHints(doc([circle, loop, arrow]));
    expect(report.count).toBe(2);
    expect(report.hints.map((h) => [h.regionLabel, h.closedLoop])).toEqual([['upper-left', true], ['lower-right', false]]);
    expect(report.hints[1].directionDeg).toBeCloseTo(90);
    expect(report.hints[0].areaFrac).toBeCloseTo(0.01);
    expect(report.combinedBbox).toEqual({ minX: 0.1, minY: 0.1, maxX: 0.8, maxY: 0.9 });
    expect(report.summary).toBe('2 redline marks: circled upper-left ("ear too big"); stroke at lower-right.');
  });

  it('is empty without redlines', () => {
    expect(compileRedlineHints(doc([circle]))).toEqual({ count: 0, hints: [], combinedBbox: null, summary: 'No redline marks.' });
  });
});
