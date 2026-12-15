/**
 * Stroke handover per (clip, dir): a ribbon whose projected width stays under 1.5 px in a
 * direction is a stroke for the whole clip in that direction, decided once, never per frame.
 * Also the render geometry the decision is made on (Catmull-Rom rows, two faces, stroke twin).
 */
import { describe, expect, it } from 'vitest';
import { DIRS_8, FrameSceneBuilder, STROKE_SWITCH_PX, TRI_FLAG, standardCamera, validateFrameScene, type ClothSpec, type FrameScene, type PosedRigTrack } from '@sakugra/contracts';
import { decideStrokeModes } from '../../pixel-renderer/src/index.ts';
import { appendClothPiece, clothRenderGrid, defaultSubdivide, projectedWidthPx, simulateClothSet, strokeHandover, type ClothGeometryOptions, type ClothPieceResult, type StrokeHandover } from '../src/index.ts';
import { MPT, TAU, boneTrack, chain, ladder, yaw } from './helpers.ts';

const cam = standardCamera(96);
const still = boneTrack();
/** A ribbon `px` texels wide hanging straight down, its face toward +Z / -Z. */
const ribbon = (px: number, over: Partial<ClothSpec> = {}): ClothSpec => ladder({ anchor: { bone: 'Spine', points: [[(-px * MPT) / 2, 0, 0], [(px * MPT) / 2, 0, 0]] }, damping: 8, ...over });

function scenes(pieces: ClothPieceResult[], track: PosedRigTrack, geo: (id: string) => ClothGeometryOptions = () => ({})): FrameScene[] {
  return track.key_ticks.map((tick, k) => {
    const b = new FrameSceneBuilder(k, tick * track.tick_ms);
    pieces.forEach((p, pi) => {
      const n = p.spec.rows * p.spec.cols * 3;
      appendClothPiece(b, p.spec, p.bake.positions.subarray(k * n, (k + 1) * n), 200 + pi, geo(p.spec.id));
    });
    return b.finish();
  });
}
/** The renderer's own decision in the handover's form. */
function rendererModes(sc: FrameScene[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (let dir = 0; dir < 8; dir++) for (const [g, m] of decideStrokeModes(sc, cam, dir)) (out[String(g)] ??= [])[dir] = m;
  return out;
}
const S = DIRS_8.indexOf('s'), E = DIRS_8.indexOf('e'), N = DIRS_8.indexOf('n'), W = DIRS_8.indexOf('w');

describe('stroke handover per (clip, dir)', () => {
  it('a ribbon is a mesh where its face shows and a stroke where it is edge-on', () => {
    const set = simulateClothSet([ribbon(2.4)], still, MPT);
    const h = strokeHandover(set.pieces, cam);
    expect(h.threshold_px).toBe(STROKE_SWITCH_PX);
    expect(STROKE_SWITCH_PX).toBe(1.5);
    expect(h.dirs).toEqual(DIRS_8);
    expect(Math.abs(h.pieces[0].width_px[S] - 2.4)).toBeLessThan(0.02);
    expect(Math.abs(h.pieces[0].width_px[N] - 2.4)).toBeLessThan(0.02);
    expect(h.pieces[0].width_px[E]).toBeLessThan(0.05);
    expect([h.pieces[0].mode[S], h.pieces[0].mode[N], h.pieces[0].mode[E], h.pieces[0].mode[W]]).toEqual(['mesh', 'mesh', 'stroke', 'stroke']);
    expect(h.stroke_modes).toEqual({ '1': h.pieces[0].mode });
    h.pieces[0].margin_px.forEach((m, d) => expect(m).toBeCloseTo(h.pieces[0].width_px[d] - 1.5, 12));
    expect(h.pieces[0].group_width_px).toEqual(h.pieces[0].width_px);
  });

  it('the switch is at 1.5 px: 1.45 px is a stroke in every direction, 1.55 px is a mesh face-on', () => {
    const thin = strokeHandover(simulateClothSet([ribbon(1.45)], still, MPT).pieces, cam);
    expect(Math.abs(thin.pieces[0].width_px[S] - 1.45)).toBeLessThan(0.02);
    expect(new Set(thin.pieces[0].mode)).toEqual(new Set(['stroke']));
    const wide = strokeHandover(simulateClothSet([ribbon(1.55)], still, MPT).pieces, cam);
    expect(wide.pieces[0].mode[S]).toBe('mesh');
    expect(wide.pieces[0].mode[E]).toBe('stroke');
  });

  it('agrees with the renderer in all 8 directions, for one-material and two-material ribbons and for chains', () => {
    const two = ribbon(2.4, { id: 'two', render: { ...ribbon(1).render, material_back: 9, switch_group: 2 } });
    const hair = chain(3, { id: 'hair', render: { ...ribbon(1).render, switch_group: 3 } });
    for (const px of [0.9, 1.3, 1.7, 2.4, 3.3]) {
      const set = simulateClothSet([ribbon(px), { ...two, anchor: ribbon(px).anchor }, hair], still, MPT);
      const h = strokeHandover(set.pieces, cam);
      expect(h.stroke_modes).toEqual(rendererModes(scenes(set.pieces, still)));
      expect(h.stroke_modes['2']).toEqual(h.stroke_modes['1']);
      expect(new Set(h.stroke_modes['3'])).toEqual(new Set(['stroke']));
    }
  });

  it('regression: a two-material ribbon 1 px wide is a stroke (its second mesh must not double the width the renderer sees)', () => {
    const two = ribbon(1.0, { render: { ...ribbon(1).render, material_back: 9 } });
    const set = simulateClothSet([two], still, MPT);
    const sc = scenes(set.pieces, still);
    expect(rendererModes(sc)['1'][S]).toBe('stroke');
    expect(strokeHandover(set.pieces, cam).pieces[0].mode[S]).toBe('stroke');
    // negative: the same scene with the stroke twin emitted once reads as 2 px to the renderer and stays a mesh
    const once = sc.map((s) => ({ ...s, strokeEnds: s.strokeEnds.slice(0, s.strokeEnds.length / 2), strokeWidthPx: s.strokeWidthPx.slice(0, s.strokeWidthPx.length / 2), strokeSwitchGroup: s.strokeSwitchGroup.slice(0, s.strokeSwitchGroup.length / 2) }));
    expect(decideStrokeModes(once, cam, S).get(1)).toBe('mesh');
  });

  // The bone turns a quarter turn and back inside the clip: face-on at some keys, edge-on at others.
  const turning = boneTrack({ rot: (ph) => yaw((Math.PI / 2) * (0.5 - 0.5 * Math.cos(TAU * ph))) });

  it('never flickers: one decision per direction for the whole clip, from the widest key', () => {
    const set = simulateClothSet([ribbon(2.4)], turning, MPT);
    const h = strokeHandover(set.pieces, cam);
    const p = h.pieces[0];
    // in the south view the ribbon goes from face-on to edge-on inside the clip
    expect(p.min_width_px[S]).toBeLessThan(1.5);
    expect(p.width_px[S]).toBeGreaterThan(1.5);
    expect(p.mode[S]).toBe('mesh');
    for (let d = 0; d < 8; d++) expect(p.width_px[d]).toBeGreaterThanOrEqual(p.min_width_px[d]);
    const sc = scenes(set.pieces, turning);
    expect(h.stroke_modes).toEqual(rendererModes(sc));
    // negative: deciding key by key would switch mesh and stroke inside the clip in that direction
    const perKey = sc.map((s) => decideStrokeModes([s], cam, S).get(1));
    expect(new Set(perKey)).toEqual(new Set(['mesh', 'stroke']));
  });

  it('reports the width over every tick as well, so a key pick that misses the widest moment is visible', () => {
    const set = simulateClothSet([ribbon(2.4)], turning, MPT);
    const p = strokeHandover(set.pieces, cam).pieces[0];
    for (let d = 0; d < 8; d++) expect(p.dense_width_px[d]).toBeGreaterThanOrEqual(p.width_px[d] - 1e-12);
    // with keys only where the ribbon is edge-on to the east camera the key decision and the dense width part ways
    const sparse = simulateClothSet([ribbon(2.4)], { ...turning, key_ticks: [0, 1, 2, 3] }, MPT);
    const q = strokeHandover(sparse.pieces, cam).pieces[0];
    expect(q.mode[E]).toBe('stroke');
    expect(q.dense_width_px[E]).toBeGreaterThan(1.5);
  });

  it('pieces sharing a switch group are decided together, on the group area over the group length as the renderer does', () => {
    const a = ribbon(2.4, { id: 'a' });
    const b = ribbon(1.0, { id: 'b', anchor: { bone: 'Spine', points: [[0.2, 0, 0], [0.2 + MPT, 0, 0]] } });
    const set = simulateClothSet([a, b], still, MPT);
    const h = strokeHandover(set.pieces, cam);
    expect(h.pieces[1].width_px[S]).toBeLessThan(1.5);
    expect(h.pieces[1].group_width_px[S]).toBeGreaterThan(1.5);
    expect(h.pieces[1].group_width_px[S]).toBeLessThan(h.pieces[0].width_px[S]);
    expect(h.pieces[1].mode[S]).toBe('mesh');
    expect(h.stroke_modes).toEqual(rendererModes(scenes(set.pieces, still)));
    // negative: in its own group the thin one is a stroke
    const own = simulateClothSet([a, { ...b, render: { ...b.render, switch_group: 2 } }], still, MPT);
    expect(strokeHandover(own.pieces, cam).pieces[1].mode[S]).toBe('stroke');
  });

  it('measures the drawn shape: a tapered tip narrows the ribbon and the handover follows the geometry it is given', () => {
    const set = simulateClothSet([ribbon(1.6)], still, MPT);
    const plain = strokeHandover(set.pieces, cam);
    const geo = (): ClothGeometryOptions => ({ tip_taper: 0.2 });
    const tapered: StrokeHandover = strokeHandover(set.pieces, cam, geo);
    expect(plain.pieces[0].mode[S]).toBe('mesh');
    expect(tapered.pieces[0].width_px[S]).toBeLessThan(plain.pieces[0].width_px[S]);
    expect(tapered.pieces[0].mode[S]).toBe('stroke');
    expect(tapered.stroke_modes).toEqual(rendererModes(scenes(set.pieces, still, geo)));
    expect(() => strokeHandover([], cam)).toThrow(/no pieces/);
  });
});

describe('render geometry', () => {
  const set = simulateClothSet([ribbon(2.4, { rows: 6, render: { ...ribbon(1).render, material_back: 9 } })], boneTrack({ nominal_velocity: [0, 0, 1.5] }), MPT);
  const p = set.pieces[0];
  const particles = p.bake.positions.subarray(0, 36);

  it('rows are subdivided on a Catmull-Rom curve through the particles', () => {
    const sub = defaultSubdivide(p.spec);
    expect(sub).toBe(2);
    const g = clothRenderGrid(p.spec, particles);
    expect([g.rows, g.cols]).toEqual([(6 - 1) * sub + 1, 2]);
    for (let r = 0; r < 6; r++) for (let i = 0; i < 6; i++) expect(g.pts[r * sub * 6 + i]).toBe(particles[r * 6 + i]);
    expect(clothRenderGrid(p.spec, particles, { subdivide: 1 }).rows).toBe(6);
    expect(clothRenderGrid(p.spec, particles, { subdivide: 4 }).rows).toBe(21);
  });

  it('the drawn curve is smoother than the particle polyline: no rendered joint turns as sharply as the sharpest link joint', () => {
    // a bent strand: sharpest turn between rendered segments against the same for the raw links
    const bent = new Float64Array(6 * 6);
    for (let r = 0; r < 6; r++) for (let c = 0; c < 2; c++) bent.set([c * 0.06, -0.07 * r * Math.cos(0.25 * r), 0.07 * r * Math.sin(0.25 * r)], (r * 2 + c) * 3);
    const turn = (pts: ArrayLike<number>, rows: number): number => {
      let worst = 0;
      for (let r = 1; r + 1 < rows; r++) {
        const u = [0, 1, 2].map((d) => pts[r * 6 + d] - pts[(r - 1) * 6 + d]);
        const v = [0, 1, 2].map((d) => pts[(r + 1) * 6 + d] - pts[r * 6 + d]);
        worst = Math.max(worst, Math.acos(Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v)))));
      }
      return worst;
    };
    const raw = turn(bent, 6);
    const g = clothRenderGrid(p.spec, bent, { subdivide: 4 });
    expect(raw).toBeGreaterThan(0.2);
    expect(turn(g.pts, g.rows)).toBeLessThan(0.5 * raw);
  });

  it('emits a valid scene: outer and inner face as two single-sided meshes, and the centre-line stroke twin', () => {
    const b = new FrameSceneBuilder(0, 0);
    appendClothPiece(b, p.spec, particles, 200);
    const s = b.finish();
    expect(validateFrameScene(s)).toEqual([]);
    const quads = (11 - 1) * 1;
    expect(s.indices.length / 3).toBe(2 * 2 * quads);
    expect(new Set(s.triMaterialId)).toEqual(new Set([4, 9]));
    expect(new Set(s.triFlags)).toEqual(new Set([0]));
    expect(new Set(s.triSwitchGroup)).toEqual(new Set([1]));
    expect(new Set(s.strokeSwitchGroup)).toEqual(new Set([1]));
    expect(new Set(s.triPartId)).toEqual(new Set([200]));
    // the inner face is the outer face turned around: opposite normals at the same points
    const half = s.positions.length / 2;
    for (let i = 0; i < half; i++) {
      expect(s.positions[half + i]).toBe(s.positions[i]);
      expect(s.normals[half + i]).toBeCloseTo(-s.normals[i], 12);
    }
    // twin emitted once per mesh so the renderer's width measure is the real width
    expect(s.strokeWidthPx.length).toBe(2 * (11 - 1));
  });

  it('a one-material ribbon is one double-sided mesh; a chain is strokes only', () => {
    const b = new FrameSceneBuilder(0, 0);
    appendClothPiece(b, { ...p.spec, render: { ...p.spec.render, material_back: p.spec.render.material_front } }, particles, 200);
    const s = b.finish();
    expect(validateFrameScene(s)).toEqual([]);
    expect(s.indices.length / 3).toBe(2 * 10);
    expect(new Set(s.triFlags)).toEqual(new Set([TRI_FLAG.double_sided]));
    expect(s.strokeWidthPx.length).toBe(10);
    const c = new FrameSceneBuilder(0, 0);
    appendClothPiece(c, chain(3), new Float64Array([0, 0, 0, 0, -0.05, 0, 0, -0.1, 0.01]), 201);
    const cs = c.finish();
    expect(validateFrameScene(cs)).toEqual([]);
    expect(cs.indices.length).toBe(0);
    expect(cs.strokeWidthPx.length).toBe((3 - 1) * defaultSubdivide(chain(3)));
  });

  it('a tip taper narrows only the last particle segment, around the centre line', () => {
    const g0 = clothRenderGrid(p.spec, particles);
    const g1 = clothRenderGrid(p.spec, particles, { tip_taper: 0.4 });
    const width = (g: { pts: Float64Array }, row: number): number => Math.hypot(g.pts[row * 6 + 3] - g.pts[row * 6], g.pts[row * 6 + 4] - g.pts[row * 6 + 1], g.pts[row * 6 + 5] - g.pts[row * 6 + 2]);
    const last = g0.rows - 1;
    expect(width(g1, last) / width(g0, last)).toBeCloseTo(0.4, 9);
    for (let r = 0; r <= last - 2; r++) expect(width(g1, r)).toBe(width(g0, r));
    for (let d = 0; d < 3; d++) expect(g1.pts[last * 6 + d] + g1.pts[last * 6 + 3 + d]).toBeCloseTo(g0.pts[last * 6 + d] + g0.pts[last * 6 + 3 + d], 12);
    expect(projectedWidthPx(p, particles, cam, S, { tip_taper: 0.4 })).toBeLessThan(projectedWidthPx(p, particles, cam, S));
  });
});
