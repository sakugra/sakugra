/**
 * Topologies and builders: dual throat-scarf ladders (5 to 7 rungs) with separation, the
 * 5 x 6 cloak, 3-node Hair B tufts, preset scale, and the pieces living together in one world.
 */
import { describe, expect, it } from 'vitest';
import { ClothSpec, OCCLUSION_GROUP, PART_CLASS, validate, type Vec3 } from '@sakugra/contracts';
import { capsuleManPreset } from '../../rig-core/src/index.ts';
import { buildWorld, cloak, hairTufts, segmentDistance, throatScarf, type ClothPiece, type ClothWorld } from '../src/index.ts';
import { MPT, multiTrack, runTicks } from './helpers.ts';

const mat = { material_front: 5, material_back: 9 };
const body = multiTrack({ Spine: {}, Head: { pos: () => [0, 1.62, 0] } });

describe('throatScarf: dual streamers', () => {
  const [l, r] = throatScarf(mat);

  it('returns two valid ladders of 6 and 7 rungs by default, 2 particles per rung', () => {
    expect(throatScarf(mat).length).toBe(2);
    for (const p of [l, r]) {
      expect(validate(ClothSpec, p.spec)).toEqual([]);
      expect(p.spec.topology).toBe('ladder');
      expect(p.spec.cols).toBe(2);
      expect(p.spec.anchor.points.length).toBe(2);
      expect(p.spec.twist_limit_deg).toBe(35);
      expect(p.spec.collision.margin_texels).toBeGreaterThanOrEqual(0.5);
      expect(p.spec.render.part_class).toBe(PART_CLASS.scarf);
    }
    expect([l.spec.rows, r.spec.rows]).toEqual([6, 7]);
    expect([l.spec.id, r.spec.id]).toEqual(['scarf_l', 'scarf_r']);
  });

  it('accepts 5 to 7 rungs per streamer; negative: refuses 4, 8 and a fraction', () => {
    for (const n of [5, 6, 7]) expect(throatScarf({ ...mat, rungs: [n, n] }).map((p) => p.spec.rows)).toEqual([n, n]);
    expect(throatScarf({ ...mat, rungs: [5, 7] }).map((p) => p.spec.rows)).toEqual([5, 7]);
    expect(() => throatScarf({ ...mat, rungs: [4, 6] })).toThrow(/5 to 7/);
    expect(() => throatScarf({ ...mat, rungs: [6, 8] })).toThrow(/5 to 7/);
    expect(() => throatScarf({ ...mat, rungs: [5.5, 6] })).toThrow(/5 to 7/);
  });

  it('the two streamers are told apart: sides, switch groups, occlusion groups, wind seeds, one separation group', () => {
    const lx = l.spec.anchor.points.map((p) => p[0]);
    const rx = r.spec.anchor.points.map((p) => p[0]);
    expect(Math.min(...lx)).toBeGreaterThan(0);
    expect(Math.max(...rx)).toBeLessThan(0);
    // both ribbons run their columns the same way, so both faces point the same way
    expect(lx[0]).toBeLessThan(lx[1]);
    expect(rx[0]).toBeLessThan(rx[1]);
    expect(l.spec.render.switch_group).not.toBe(r.spec.render.switch_group);
    expect([l.spec.render.occlusion_group, r.spec.render.occlusion_group]).toEqual([OCCLUSION_GROUP.cloth, OCCLUSION_GROUP.cloth_b]);
    expect(l.spec.wind.seed).not.toBe(r.spec.wind.seed);
    expect(l.ext.separation).toBeDefined();
    expect(l.ext.separation!.group).toBe(r.ext.separation!.group);
    expect(l.ext.separation!.distance_m).toBeGreaterThan(0);
    expect(l.spec.rest_hang.dir[0]).toBeGreaterThan(0);
    expect(r.spec.rest_hang.dir[0]).toBeLessThan(0);
    expect([l.spec.render.material_front, l.spec.render.material_back]).toEqual([5, 9]);
  });

  it('a second set on the same character takes its own ids, groups and separation group', () => {
    const [a, b] = throatScarf({ ...mat, id: 'sash', switch_group: 20, seed: 100 });
    expect([a.spec.id, b.spec.id]).toEqual(['sash_l', 'sash_r']);
    expect([a.spec.render.switch_group, b.spec.render.switch_group]).toEqual([20, 21]);
    expect(a.ext.separation!.group).toBe('sash');
    expect(() => buildWorld([...throatScarf(mat), a, b], body, MPT)).not.toThrow();
    expect(() => buildWorld([...throatScarf(mat), ...throatScarf(mat)], body, MPT)).toThrow(/duplicate/);
  });
});

describe('cloak and hair tufts', () => {
  it('the cloak is one 5 x 6 grid: five pinned columns, six rows', () => {
    const c = cloak(mat);
    expect(c.length).toBe(1);
    expect(validate(ClothSpec, c[0].spec)).toEqual([]);
    expect(c[0].spec.topology).toBe('grid');
    expect([c[0].spec.cols, c[0].spec.rows]).toEqual([5, 6]);
    expect(c[0].spec.anchor.points.length).toBe(5);
    expect(c[0].spec.render.part_class).toBe(PART_CLASS.attire);
    // symmetric about the spine, columns in order, wider at the hem than at the shoulders
    const xs = c[0].spec.anchor.points.map((p) => p[0]);
    for (let i = 0; i < 5; i++) expect(xs[i]).toBeCloseTo(-xs[4 - i], 12);
    for (let i = 1; i < 5; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    expect(c[0].ext.hem_flare).toBeGreaterThan(0);
  });

  it('Hair B tufts are 3-node chains, three by default, one to five on request; negative: 0 and 6 are refused', () => {
    const h = hairTufts(mat);
    expect(h.length).toBe(3);
    for (const p of h) {
      expect(validate(ClothSpec, p.spec)).toEqual([]);
      expect(p.spec.topology).toBe('chain');
      expect([p.spec.rows, p.spec.cols]).toEqual([3, 1]);
      expect(p.spec.anchor.bone).toBe('Head');
      expect(p.spec.render.part_class).toBe(PART_CLASS.hair);
      expect(p.spec.render.occlusion_group).toBe(OCCLUSION_GROUP.hair);
    }
    expect(new Set(h.map((p) => p.spec.id)).size).toBe(3);
    expect(new Set(h.map((p) => p.spec.render.switch_group)).size).toBe(3);
    expect(new Set(h.map((p) => p.spec.wind.seed)).size).toBe(3);
    for (const n of [1, 2, 4, 5]) expect(hairTufts({ ...mat, count: n }).length).toBe(n);
    expect(() => hairTufts({ ...mat, count: 0 })).toThrow(/1 to 5/);
    expect(() => hairTufts({ ...mat, count: 6 })).toThrow(/1 to 5/);
    expect(() => hairTufts({ ...mat, count: 2.5 })).toThrow(/1 to 5/);
  });

  it('no two default pieces share an id or a switch group', () => {
    const all = [...cloak(mat), ...throatScarf(mat), ...hairTufts(mat)];
    expect(new Set(all.map((p) => p.spec.id)).size).toBe(all.length);
    expect(new Set(all.map((p) => p.spec.render.switch_group)).size).toBe(all.length);
  });
});

describe('preset scale', () => {
  const pairs = (s: number): [ClothPiece, ClothPiece][] => {
    const one = [...cloak(mat), ...throatScarf(mat), ...hairTufts(mat)];
    const scaled = [...cloak({ ...mat, scale: s }), ...throatScarf({ ...mat, scale: s }), ...hairTufts({ ...mat, scale: s })];
    return one.map((p, i) => [p, scaled[i]]);
  };

  it('lengths scale with s, mass and drag with s squared, stiffness and counts not at all', () => {
    for (const s of [0.6, 1.4]) {
      for (const [a, b] of pairs(s)) {
        expect(b.spec.seg_len_m).toBeCloseTo(a.spec.seg_len_m * s, 12);
        expect(b.spec.particle_mass).toBeCloseTo(a.spec.particle_mass * s * s, 12);
        expect(b.spec.aero.drag).toBeCloseTo(a.spec.aero.drag * s * s, 12);
        expect(b.spec.aero.lift).toBeCloseTo(a.spec.aero.lift * s * s, 12);
        expect(b.spec.stretch_k).toBe(a.spec.stretch_k);
        expect([b.spec.rows, b.spec.cols]).toEqual([a.spec.rows, a.spec.cols]);
        expect(validate(ClothSpec, b.spec)).toEqual([]);
        // the width between neighbouring anchors scales too
        if (a.spec.cols > 1) {
          const w = (p: ClothPiece): number => p.spec.anchor.points[1][0] - p.spec.anchor.points[0][0];
          expect(w(b)).toBeCloseTo(w(a) * s, 12);
        }
      }
    }
  });

  it('the caller places the piece: anchor bone and point come from the preset socket', () => {
    const c = cloak({ ...mat, anchor: { bone: 'Chest', pos: [0.1, 0.5, -0.2] } })[0];
    expect(c.spec.anchor.bone).toBe('Chest');
    expect(c.spec.anchor.points[2]).toEqual([0.1, 0.5, -0.2]);
    const h = hairTufts({ ...mat, anchor: { bone: 'Skull', pos: [0, 1, 0] } })[0];
    expect(h.spec.anchor.bone).toBe('Skull');
    expect(h.spec.anchor.points[0]).toEqual([0, 1, 0]);
  });
});

describe('the default wardrobe on the Capsule-Man capsules', () => {
  const preset = capsuleManPreset();
  const all = [...cloak(mat), ...throatScarf(mat), ...hairTufts(mat)];
  const clearance = (p: ClothPiece, a: Vec3): number => {
    let worst = Infinity;
    for (const c of preset.capsules) {
      if (c.bone !== p.spec.anchor.bone) continue;
      worst = Math.min(worst, segmentDistance(a[0], a[1], a[2], c.a[0], c.a[1], c.a[2], c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]) - c.radius - p.spec.collision.margin_texels * MPT);
    }
    return worst;
  };

  it('ribbons and the cloak are pinned outside the body capsule and its margin', () => {
    for (const p of all) {
      if (p.spec.cols === 1) continue;
      for (const a of p.spec.anchor.points) expect(clearance(p, a), p.spec.id).toBeGreaterThanOrEqual(0);
    }
  });

  it('every piece can reach the outside of the capsule within its tether (the clamps are never in conflict at rest)', () => {
    for (const p of all) for (const a of p.spec.anchor.points) expect(-clearance(p, a), p.spec.id).toBeLessThan(0.8 * p.spec.tether_ratio * p.spec.seg_len_m);
  });

  it('negative: a cloak pinned on the spine axis itself would fail that rule', () => {
    const buried = cloak({ ...mat, anchor: { bone: 'Spine', pos: [0, 0.1, 0] } })[0];
    expect(clearance(buried, buried.spec.anchor.points[2])).toBeLessThan(0);
  });
});

describe('several pieces in one world', () => {
  const minGap = (w: ClothWorld, a: number, b: number): number => {
    const A = w.pieces[a], B = w.pieces[b];
    let m = Infinity;
    for (let i = A.offset; i < A.offset + A.n; i++) for (let j = B.offset; j < B.offset + B.n; j++) m = Math.min(m, Math.hypot(w.x[i * 3] - w.x[j * 3], w.x[i * 3 + 1] - w.x[j * 3 + 1], w.x[i * 3 + 2] - w.x[j * 3 + 2]));
    return m;
  };

  it('the whole wardrobe builds into one particle system and stays finite', () => {
    const w = buildWorld([...cloak(mat), ...throatScarf(mat), ...hairTufts(mat)], body, MPT);
    expect(w.pieces.map((p) => p.spec.id)).toEqual(['cloak', 'scarf_l', 'scarf_r', 'hair_tuft_0', 'hair_tuft_1', 'hair_tuft_2']);
    expect(w.n).toBe(30 + 12 + 14 + 9);
    w.reset();
    runTicks(w, body.n_ticks, 300);
    const a = w.audit(0);
    expect(a.nonfinite).toBe(0);
    expect(a.max_tether_excess_m).toBeLessThanOrEqual(1e-12);
  });

  // The two streamers are pulled across each other by their rest hang.
  const crossed = (separate: boolean): { gap: number; audit: number } => {
    const pieces = throatScarf(mat).map((p, i) => ({
      spec: { ...p.spec, rest_hang: { dir: [i === 0 ? -0.6 : 0.6, -1, 0] as Vec3, k: 1.5 }, aero: { drag: 0, lift: 0 }, wind: { ...p.spec.wind, curl_amp: 0 } },
      ext: separate ? p.ext : { ...p.ext, separation: undefined },
    }));
    const w = buildWorld(pieces, body, MPT);
    w.reset();
    // start from a straight hang (the rest hang itself is the crossed state the pull aims for)
    for (const p of w.pieces) {
      for (let r = 1; r < p.rows; r++) {
        for (let c = 0; c < 2; c++) {
          const o = (p.offset + r * 2 + c) * 3, a = (p.offset + c) * 3;
          for (const z of [w.x, w.prev]) {
            z[o] = w.x[a];
            z[o + 1] = w.x[a + 1] - p.spec.seg_len_m * r;
            z[o + 2] = w.x[a + 2];
          }
        }
      }
    }
    let gap = Infinity;
    let audit = Infinity;
    runTicks(w, body.n_ticks, 500, 0, (k) => {
      gap = Math.min(gap, minGap(w, 0, 1));
      audit = Math.min(audit, w.audit(k).min_separation_m);
    });
    return { gap, audit };
  };

  it('dual-streamer separation: the Hookean penalty keeps the two ribbons apart', () => {
    const r = crossed(true);
    const want = throatScarf(mat)[0].ext.separation!.distance_m;
    // audit: particle against lattice edge (what the penalty acts on); gap: particle against particle
    expect(r.audit).toBeGreaterThan(0.5 * want);
    expect(r.gap).toBeGreaterThanOrEqual(r.audit);
  });

  it('negative: without the separation group the same pull runs one ribbon into the other', () => {
    const r = crossed(false);
    const want = throatScarf(mat)[0].ext.separation!.distance_m;
    expect(r.gap).toBeLessThan(0.25 * want);
    expect(r.audit).toBe(Infinity);
  });

  it('pieces of different separation groups ignore each other', () => {
    const a = throatScarf(mat);
    const b = throatScarf({ ...mat, id: 'sash' });
    const w = buildWorld([a[0], b[1]], body, MPT);
    w.reset();
    runTicks(w, body.n_ticks, 10);
    expect(w.audit(0).min_separation_m).toBe(Infinity);
  });
});
