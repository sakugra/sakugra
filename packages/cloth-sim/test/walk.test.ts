/**
 * The Capsule-Man walk wearing the real wardrobe (dual scarf streamers, 5 x 6 cloak, three hair
 * tufts), baked through the renderer by this package's own recipe. Every rule here is a defect
 * that was seen on the enlarged sheet or measured on the bake while polishing it:
 *  - a cloak that reads as a flat board (no trough, no body from the side),
 *  - crinkle along a column, flutter between keys,
 *  - hair that never came to rest in the orbit,
 *  - a stroke handover that disagrees with the renderer's own decision.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIRS_8 } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { runClothWalk, type ClothBundle } from '../scripts/recipe.ts';
import { MIN_ROW_CHORD, NYQUIST_MAX_RATIO, flutterGate, simulateClothSet, type ClothPieceResult } from '../src/index.ts';
import { MPT, boneTrack, grid } from './helpers.ts';

const golden = makeGolden(import.meta.url, './golden.walk.json');
const walk = runClothWalk();
const piece = (b: ClothBundle, prefix: string): ClothPieceResult[] => b.cloth.pieces.filter((p) => p.spec.id.startsWith(prefix));

interface Shape {
  /** Largest turn between two successive segments down a column, degrees. */
  turn_deg: number;
  /**
   * Crinkle: three successive turns down a column alternating in sign (side plane), measured as
   * the sideways throw of the smallest of the three, texels. One change of sign is an S curve
   * and is wanted; a full zigzag of half a texel shows as a 1 px saw edge.
   */
  crinkle: number;
  /** Largest second difference in time of a hem particle, texels per tick^2. */
  hem_accel: number;
  /** Trough depth of the hem (how far the centre column sits behind the two edge columns along -Z), texels: least and most over the period. */
  trough: [number, number];
  /** How far the hem centre trails the anchor centre along -Z, texels: least over the period. */
  trail: number;
}

/** Sideways throw (texels) of the smallest turn in the worst run of three turns alternating in sign. */
function crinkleOf(turnsDeg: number[], segTexels: number): number {
  let worst = 0;
  for (let i = 0; i + 2 < turnsDeg.length; i++) {
    const [a, b, c] = [turnsDeg[i], turnsDeg[i + 1], turnsDeg[i + 2]];
    if (a * b < 0 && b * c < 0) worst = Math.max(worst, Math.min(Math.abs(a), Math.abs(b), Math.abs(c)));
  }
  return segTexels * Math.sin((worst * Math.PI) / 360);
}

function shape(p: ClothPieceResult, mpt: number): Shape {
  const R = p.spec.rows;
  const C = p.spec.cols;
  const n = R * C;
  const T = p.n_dense_ticks;
  const at = (k: number, r: number, c: number, d: number): number => p.dense[(k * n + r * C + c) * 3 + d] / mpt;
  const mid = (C - 1) >> 1;
  const out: Shape = { turn_deg: 0, crinkle: 0, hem_accel: 0, trough: [Infinity, -Infinity], trail: Infinity };
  for (let k = 0; k < T; k++) {
    for (let c = 0; c < C; c++) {
      const sides: number[] = [];
      for (let r = 1; r < R - 1; r++) {
        const a = [0, 1, 2].map((d) => at(k, r, c, d) - at(k, r - 1, c, d));
        const b = [0, 1, 2].map((d) => at(k, r + 1, c, d) - at(k, r, c, d));
        const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2]));
        const turn = (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
        if (turn > out.turn_deg) out.turn_deg = turn;
        const side = (Math.atan2(a[1] * b[2] - a[2] * b[1], a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
        sides.push(side);
      }
      out.crinkle = Math.max(out.crinkle, crinkleOf(sides, p.spec.seg_len_m / mpt));
      const k1 = (k + 1) % T;
      const k2 = (k + 2) % T;
      const acc = Math.hypot(...[0, 1, 2].map((d) => at(k2, R - 1, c, d) - 2 * at(k1, R - 1, c, d) + at(k, R - 1, c, d)));
      if (acc > out.hem_accel) out.hem_accel = acc;
    }
    if (C > 2) {
      const trough = (at(k, R - 1, 0, 2) + at(k, R - 1, C - 1, 2)) / 2 - at(k, R - 1, mid, 2);
      out.trough = [Math.min(out.trough[0], trough), Math.max(out.trough[1], trough)];
    }
    out.trail = Math.min(out.trail, at(k, 0, mid, 2) - at(k, R - 1, mid, 2));
  }
  return out;
}

const log = (line: string): void => {
  if (process.env.CF_WALK_LOG !== '1') return;
  const dir = fileURLToPath(new URL('../out/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  appendFileSync(dir + 'walk.log', line + '\n');
};

describe('Capsule-Man walk in the real wardrobe', () => {
  it('wears six pieces: a cloak, two scarf streamers, three hair tufts', () => {
    expect(walk.cloth.pieces.map((p) => p.spec.id)).toEqual(['cloak', 'scarf_l', 'scarf_r', 'hair_tuft_0', 'hair_tuft_1', 'hair_tuft_2']);
    expect(walk.telemetry.cloth!.map((c) => c.spec_id)).toEqual(walk.cloth.pieces.map((p) => p.spec.id));
  });

  it('every piece closes its orbit in 12 to 16 cycles with no damping raise and no period doubling', () => {
    expect(walk.cloth.converged).toBe(true);
    expect(walk.cloth.cycles).toBeGreaterThanOrEqual(12);
    expect(walk.cloth.cycles).toBeLessThanOrEqual(16);
    for (const p of walk.cloth.pieces) {
      const t = p.telemetry;
      log(`${p.spec.id}: residual ${p.bake.telemetry.residual_texels.toExponential(2)} velocity ${t.velocity_residual_texels.toExponential(2)} 2T ${p.loop!.residual_2T_texels.toExponential(2)} nyquist ${(p.bake.telemetry.tip_nyquist_ratio * 100).toFixed(2)}% stretch ${t.max_stretch_ratio.toFixed(3)} unsettled ${t.unsettled_substeps} tether ${t.tether_clamps} contacts ${t.contacts}`);
      expect(t.converged, p.spec.id).toBe(true);
      expect(t.damping_raises, p.spec.id).toBe(0);
      expect(t.slow_contraction_detected, p.spec.id).toBe(false);
      expect(p.bake.telemetry.period_doubling_detected, p.spec.id).toBe(false);
      expect(p.bake.telemetry.residual_texels, p.spec.id).toBeLessThan(1e-5);
      expect(t.velocity_residual_texels, p.spec.id).toBeLessThan(1e-5);
      expect(p.loop!.residual_2T_texels, p.spec.id).toBeLessThan(1e-5);
      expect(t.unsettled_substeps, p.spec.id).toBe(0);
      // the tether bounds the path from the anchor, so one segment of a bent strand can pass it by a little
      expect(t.max_stretch_ratio, p.spec.id).toBeLessThan(p.spec.tether_ratio + 0.02);
    }
  });

  it('hair resting on the head capsule comes to rest in the orbit (a grazing clamp correction used to keep it creeping at 3e-6)', () => {
    for (const p of piece(walk, 'hair')) {
      expect(p.telemetry.contacts, p.spec.id).toBeGreaterThan(0);
      expect(p.bake.telemetry.residual_texels, p.spec.id).toBeLessThan(1e-9);
      expect(p.telemetry.velocity_residual_texels, p.spec.id).toBeLessThan(1e-9);
    }
  });

  it('no piece flutters between keys', () => {
    const verdict = flutterGate(walk.cloth.pieces.map((p) => ({ id: p.spec.id, ratio: p.bake.telemetry.tip_nyquist_ratio })));
    expect(verdict.pass).toBe(true);
    for (const p of walk.cloth.pieces) {
      expect(p.bake.telemetry.tip_nyquist_ratio, p.spec.id).toBeLessThan(NYQUIST_MAX_RATIO / 2);
      const s = shape(p, MPT);
      log(`${p.spec.id}: turn ${s.turn_deg.toFixed(1)} crinkle ${s.crinkle.toFixed(3)} hem accel ${s.hem_accel.toFixed(4)} trough ${s.trough[0].toFixed(2)}..${s.trough[1].toFixed(2)} trail ${s.trail.toFixed(2)}`);
      // a twelfth of a texel per tick^2: a hem that snapped between two ticks would show ten times that
      expect(s.hem_accel, p.spec.id).toBeLessThan(0.08);
    }
  });

  it('the scarf streamers stay apart and trail as one curve', () => {
    const [l, r] = piece(walk, 'scarf');
    const gap = l.ext.separation!.distance_m;
    expect(r.ext.separation!.group).toBe(l.ext.separation!.group);
    expect(l.telemetry.min_separation_m).toBeGreaterThan(0.75 * gap);
    for (const p of [l, r]) {
      const s = shape(p, MPT);
      expect(s.trail, p.spec.id).toBeGreaterThan(4);
      expect(s.crinkle, p.spec.id).toBeLessThan(0.5);
    }
  });

  it('the cloak is a trough trailing the walker, not a flat board', () => {
    const [c] = piece(walk, 'cloak');
    const s = shape(c, MPT);
    // seen from the side a flat sheet is a line: the trough is what gives the cape a body there
    expect(s.trough[0]).toBeGreaterThan(3);
    expect(s.trough[1]).toBeLessThan(7);
    expect(s.trail).toBeGreaterThan(7);
    expect(s.turn_deg).toBeLessThan(45);
    expect(s.crinkle).toBeLessThan(0.5);
    expect(c.telemetry.contacts).toBeGreaterThan(0);
  });

  it('negative: the crinkle measure flags a saw edge and passes an S curve', () => {
    // 6-texel segments: a saw of 12 degree turns throws 0.63 texels, an S of the same turns none
    expect(crinkleOf([12, -12, 12, -12], 6)).toBeGreaterThan(0.5);
    expect(crinkleOf([12, 12, -12, -12], 6)).toBe(0);
    expect(crinkleOf([20, 8, 3, 1], 6)).toBe(0);
    expect(crinkleOf([12, -2, 12, -12], 6)).toBeLessThan(0.2);
  });

  it('negative: the same cloak cut as a flat sheet (row_curve 0) loses the trough', () => {
    const flat = runClothWalk({ wear: ['cloak'], tune: { cloak: { ext: { row_curve: 0 } } } });
    const s = shape(flat.cloth.pieces[0], MPT);
    expect(s.trough[0]).toBeLessThan(3);
    expect(s.trough[0]).toBeLessThan(shape(piece(walk, 'cloak')[0], MPT).trough[0] - 0.5);
  });

  it('the stroke handover is the decision the renderer made, per (clip, dir)', () => {
    expect(walk.handover.stroke_modes).toEqual(walk.telemetry.stroke_modes);
    expect(walk.handover.dirs).toEqual(DIRS_8);
    const byId = new Map(walk.handover.pieces.map((p) => [p.spec_id, p]));
    // the cloak shows a face or a body in every direction; the tufts are strands
    expect(byId.get('cloak')!.mode).toEqual(DIRS_8.map(() => 'mesh'));
    for (const id of ['hair_tuft_0', 'hair_tuft_1', 'hair_tuft_2']) expect(byId.get(id)!.mode, id).toEqual(DIRS_8.map(() => 'stroke'));
    // the streamers are edge-on from the two sides and hand over together
    const sides = DIRS_8.map((d) => (d === 'e' || d === 'w' ? 'stroke' : 'mesh'));
    expect(byId.get('scarf_l')!.mode).toEqual(sides);
    expect(byId.get('scarf_r')!.mode).toEqual(sides);
    // no direction sits on the threshold: a decision within a twentieth of a pixel would flip on a retune
    for (const p of walk.handover.pieces) for (const m of p.margin_px) expect(Math.abs(m), p.spec_id).toBeGreaterThan(0.05);
  });

  it('is deterministic and pinned', () => {
    const again = runClothWalk();
    expect(again.hashes).toEqual(walk.hashes);
    expect(Object.keys(walk.hashes)).toEqual(['manifest.json', 'telemetry.json', 'walk.png', 'walk_e.png', 'walk_n.png']);
    for (const name of Object.keys(walk.hashes)) golden(`cloth walk, ${name}`, walk.hashes[name]);
    expect(walk.telemetry.loop!.frame0_after_T_sha256).toEqual(walk.telemetry.loop!.frame0_after_2T_sha256);
  });
});

describe('row_curve: the rest arc of a grid row', () => {
  // five columns pinned on an arc bulging toward -Z, hanging still
  const arc = (over: object = {}) => {
    const spec = grid(5, 5, { damping: 8 });
    spec.anchor.points = spec.anchor.points.map((p) => [p[0] * 0.8, 0, -0.5 * (0.14 * 0.14 - p[0] * p[0]) / 0.14]);
    return { spec, ext: { ...over } };
  };
  const hang = (ext: object): Float64Array => simulateClothSet([arc(ext)], boneTrack({ periodic: false, n: 60 }), MPT).pieces[0].dense.slice(-75);
  const troughOf = (x: Float64Array, row: number): number => ((x[(row * 5 + 0) * 3 + 2] + x[(row * 5 + 4) * 3 + 2]) / 2 - x[(row * 5 + 2) * 3 + 2]) / MPT;

  it('0 is the flat sheet: the hem opens out of the arc it is pinned in', () => {
    const flat = hang({});
    expect(hang({ row_curve: 0 })).toEqual(flat);
    expect(troughOf(flat, 0)).toBeGreaterThan(2);
    expect(troughOf(flat, 4)).toBeLessThan(0.9 * troughOf(flat, 0));
  });

  it('1 and more keep the arc down to the hem', () => {
    const flat = hang({});
    const one = hang({ row_curve: 1 });
    const three = hang({ row_curve: 3 });
    expect(troughOf(one, 4)).toBeGreaterThan(troughOf(flat, 4) + 0.2);
    expect(troughOf(three, 4)).toBeGreaterThan(troughOf(one, 4) + 0.2);
  });

  it('is floored: a row never rests shorter than MIN_ROW_CHORD of its flat length', () => {
    expect(MIN_ROW_CHORD).toBe(0.8);
    expect(hang({ row_curve: 1000 })).toEqual(hang({ row_curve: 100 }));
    const deep = hang({ row_curve: 1000 });
    for (let i = 0; i < deep.length; i++) expect(Number.isFinite(deep[i])).toBe(true);
    // chord of the two outer columns of the hem against the flat width: no tighter than the floor allows
    const w = Math.hypot(deep[(4 * 5 + 4) * 3] - deep[4 * 5 * 3], deep[(4 * 5 + 4) * 3 + 2] - deep[4 * 5 * 3 + 2]);
    const flatW = 4 * 0.07 * 0.8;
    expect(w / flatW).toBeGreaterThan(MIN_ROW_CHORD - 0.05);
    expect(w / flatW).toBeLessThan(1);
  });
});
