/**
 * Slice E: pin penetration warnings, dynamic wind, socket and world-space pins, and the
 * throatScarf rungs / pin angle options.
 */
import { describe, expect, it } from 'vitest';
import { cos, type PosedRigTrack, type Vec3 } from '@sakugra/contracts';
import { buildWorld, throatScarf, type ClothWorld, type PinPenetration } from '../src/index.ts';
import { MPT, TAU, boneTrack, chain, ladder, multiTrack } from './helpers.ts';

const MARGIN_M = 0.5 * MPT; // ladder() margin_texels is 0.5

/** Capsule on the Spine, `dy` above the pin row (pins sit at y = 0 in Spine space, x = +-0.035). */
const spineCap = (dy: number): PosedRigTrack => boneTrack({ capsules: [{ id: 'cap', bone: 'Spine', a: [-0.1, dy, 0], b: [0.1, dy, 0], radius: 0.05 }] });

/** An arm capsule that is 1.7 m above the pins at tick 0 and sits on them half a period later. */
const armTrack = (): PosedRigTrack =>
  multiTrack({ Spine: {}, Arm: { pos: (ph) => [0, 1.3 + 1.7 * (1 + cos(TAU * ph)) * 0.5, 0] } }, { capsules: [{ id: 'arm_cap', bone: 'Arm', a: [-0.1, 0, 0], b: [0.1, 0, 0], radius: 0.05 }] });

function stepTicks(w: ClothWorld, from: number, ticks: number, each?: (k: number) => void): void {
  const S = w.plan.substeps;
  for (let t = from; t < from + ticks; t++) {
    w.sampleWind(t);
    for (let s = 0; s < S; s++) {
      w.step(t * S + s);
      each?.(t * S + s + 1);
    }
  }
}

describe('pin penetration warnings', () => {
  it('reports tick-0 penetrations with particle, pin bone, capsule bone and negative clearance in cm', () => {
    const w = buildWorld([ladder()], spineCap(0.02), MPT);
    expect(w.pinPenetrations.length).toBe(2);
    const [a, b] = w.pinPenetrations;
    expect([a.particle, b.particle]).toEqual([0, 1]);
    expect([a.column, b.column]).toEqual([0, 1]);
    for (const p of w.pinPenetrations) {
      expect(p.piece).toBe('ladder');
      expect(p.pinBone).toBe('Spine');
      expect(p.capsule).toBe('cap');
      expect(p.capsuleBone).toBe('Spine');
      expect(p.tick).toBe(0);
      // pin is 0.02 m from the capsule axis, surface at radius + margin
      expect(p.clearance_cm).toBeCloseTo((0.02 - 0.05 - MARGIN_M) * 100, 9);
      expect(p.clearance_cm).toBeLessThan(0);
    }
  });

  it('stays empty for a clear pin, and just-inside is negative while just-outside is not reported', () => {
    expect(buildWorld([ladder()], spineCap(0.3), MPT).pinPenetrations).toEqual([]);
    const R = 0.05 + MARGIN_M;
    expect(buildWorld([ladder()], spineCap(R - 0.001), MPT).pinPenetrations.length).toBe(2);
    expect(buildWorld([ladder()], spineCap(R + 0.001), MPT).pinPenetrations.length).toBe(0);
  });

  it('calls onPinPenetration once per warning', () => {
    const seen: PinPenetration[] = [];
    const w = buildWorld([ladder()], spineCap(0.02), MPT, { onPinPenetration: (p) => seen.push(p) });
    expect(seen).toEqual(w.pinPenetrations);
    expect(seen.length).toBe(2);
  });

  it('strictPins throws, after the callback, and only when something penetrates', () => {
    const seen: PinPenetration[] = [];
    expect(() => buildWorld([ladder()], spineCap(0.02), MPT, { strictPins: true, onPinPenetration: (p) => seen.push(p) })).toThrow(/pin\(s\) inside a capsule/);
    expect(seen.length).toBe(2);
    expect(() => buildWorld([ladder()], spineCap(0.3), MPT, { strictPins: true })).not.toThrow();
  });

  it('checkAllTicks catches a later-tick penetration that tick 0 misses, with the worst tick', () => {
    const tr = armTrack();
    expect(buildWorld([ladder()], tr, MPT).pinPenetrations).toEqual([]);
    expect(() => buildWorld([ladder()], tr, MPT, { strictPins: true })).not.toThrow();
    const w = buildWorld([ladder()], tr, MPT, { checkAllTicks: true });
    expect(w.pinPenetrations.length).toBe(2); // one per particle and capsule, not per tick
    for (const p of w.pinPenetrations) {
      expect(p.capsuleBone).toBe('Arm');
      expect(p.tick).toBe(60);
      expect(p.clearance_cm).toBeCloseTo(-(0.05 + MARGIN_M) * 100, 6);
    }
    expect(() => buildWorld([ladder()], tr, MPT, { checkAllTicks: true, strictPins: true })).toThrow();
  });
});

describe('dynamic wind', () => {
  const windy = (): ReturnType<typeof ladder> => ladder({ aero: { drag: 0.02, lift: 0 } });
  const make = (): ClothWorld => {
    const w = buildWorld([windy()], boneTrack(), MPT, { substeps: 4 });
    w.reset();
    return w;
  };
  const S = 4;

  it('setWind acts from the very next substep, not the next tick; an untouched twin is unaffected until then', () => {
    const a = make();
    const b = make();
    stepTicks(a, 0, 3);
    stepTicks(b, 0, 3);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    for (const w of [a, b]) {
      w.sampleWind(3);
      w.step(3 * S);
      w.step(3 * S + 1);
    }
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    a.setWind([4, 0, 0]); // mid-tick
    a.step(3 * S + 2);
    b.step(3 * S + 2);
    const free = 2 * 3; // x of the first free particle
    expect(a.x[free]).toBeGreaterThan(b.x[free]);
  });

  it('blows the cloth along the wind, and a vector keeps the rest of the wind spec', () => {
    const a = make();
    stepTicks(a, 0, 3);
    a.setWind([4, 0, 0]);
    stepTicks(a, 3, 60);
    expect(a.x[(a.n - 1) * 3]).toBeGreaterThan(0.01);
    expect(a.pieces[0].spec.wind.curl_amp).toBe(0);
  });

  it('a change is a step in force: no velocity spike at the change substep', () => {
    const w = make();
    const ctl = make(); // same run, wind never touched: its motion is gravity and springs only
    const dW = 4;
    const hh = w.h * w.h;
    const bound = 3 * 2 * dW * hh; // 3x the largest acceleration the wind term can give (drag / mass = 1), times h^2
    stepTicks(w, 0, 3);
    stepTicks(ctl, 0, 3);
    // x of the free particles, wind run minus control, one entry per substep
    const gap: number[][] = [];
    const mark = (): void => {
      const g: number[] = [];
      for (let i = 4 * 3; i < w.n * 3; i += 3) g.push(w.x[i] - ctl.x[i]);
      gap.push(g);
    };
    mark();
    for (const s of [0, 1, 2, 3]) {
      if (s === 0) for (const q of [w, ctl]) q.sampleWind(3);
      if (s === 2) w.setWind([dW, 0, 0]); // mid-tick
      w.step(3 * S + s);
      ctl.step(3 * S + s);
      mark();
    }
    for (let t = 4; t < 6; t++) {
      for (const q of [w, ctl]) q.sampleWind(t);
      for (let s = 0; s < S; s++) {
        w.step(t * S + s);
        ctl.step(t * S + s);
        mark();
      }
    }
    // gap = [0, 0, 0, first wind substep, ...]: second difference of the gap is the wind acceleration * h^2
    expect(Math.max(...gap[2].map(Math.abs))).toBe(0);
    let change = 0;
    for (let n = 1; n + 1 < gap.length; n++) for (let j = 0; j < gap[n].length; j++) change = Math.max(change, Math.abs(gap[n + 1][j] - 2 * gap[n][j] + gap[n - 1][j]));
    expect(change).toBeGreaterThan(0);
    expect(change).toBeLessThan(bound);
    // a velocity written into the Verlet state would show as ~ dW * h per substep, orders larger
    expect(bound).toBeLessThan((dW * w.h) / 100);
  });

  it('addWind adds to the current base; setWind accepts a full spec', () => {
    const [a, b, c] = [make(), make(), make()];
    a.setWind([1, 0, 0]);
    a.addWind([2, 0, 0]);
    b.setWind([3, 0, 0]);
    c.setWind({ base: [3, 0, 0], curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 });
    for (const w of [a, b, c]) stepTicks(w, 0, 20);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(c.x)).toEqual(Array.from(b.x));
    expect(a.pieces[0].wind).toBeDefined();
  });

  it('cancelling the wind again returns the cloth to windless dynamics at that substep', () => {
    const a = make();
    a.addWind([2, 0, 0]);
    a.addWind([-2, 0, 0]);
    const b = make();
    stepTicks(a, 0, 10);
    stepTicks(b, 0, 10);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
  });
});

describe('world-space and socket pins', () => {
  it('world pins hold position with no rig bone at all', () => {
    const spec = ladder({ anchor: { bone: 'NoSuchBone', points: [[-0.035, 0, 0], [0.035, 0, 0]] } });
    const tr = boneTrack({ pos: (ph) => [ph, 1.3, 0] });
    const pins: Vec3[] = [[0.5, 2, 0.1], [0.57, 2, 0.1]];
    const w = buildWorld([{ spec, ext: { pins: [{ world: pins[0] }, { world: pins[1] }] } }], tr, MPT);
    w.reset();
    stepTicks(w, 0, 30, () => {
      for (let c = 0; c < 2; c++) for (let d = 0; d < 3; d++) expect(w.x[c * 3 + d]).toBe(pins[c][d]);
    });
    // the rest of the cloth hangs from them
    expect(w.x[2 * 3 + 1]).toBeLessThan(2);
    expect(w.pieces[0].anchorSlot).toBe(-1);
    expect(Number.isFinite(w.audit(0).max_tether_excess_m)).toBe(true);
  });

  it('a socket pin tracks the socket bone, and the other column keeps following its own anchor', () => {
    // linear path, so the substep interpolation of the frame table is exact
    const tr = multiTrack({ Spine: {}, Head: { pos: (ph) => [2 * ph, 1.5, 0.1 * ph] } });
    const sockets = [{ name: 'CF_Nape', bone: 'Head', pos: [0, 0.2, 0.05] as Vec3 }];
    const w = buildWorld([{ spec: ladder(), ext: { pins: [{ socket: 'CF_Nape', offset: [0.01, 0, 0] }, null] } }], tr, MPT, { sockets });
    w.reset();
    const S = w.plan.substeps;
    for (let t = 0; t < 40; t++) {
      for (let s = 0; s < S; s++) {
        w.step(t * S + s);
        const k = t * S + s + 1;
        const ph = k / S / tr.n_ticks; // phase of substep k
        expect(w.x[0]).toBeCloseTo(2 * ph + 0.01, 9);
        expect(w.x[1]).toBeCloseTo(1.5 + 0.2, 9);
        expect(w.x[2]).toBeCloseTo(0.1 * ph + 0.05, 9);
        // column 1 is still on the Spine at its spec anchor
        expect(w.x[3]).toBeCloseTo(0.035, 9);
        expect(w.x[4]).toBeCloseTo(1.3, 9);
      }
    }
    expect(w.pieces[0].pinBone).toEqual(['Head', 'Spine']);
  });

  it('rejects an unknown socket and a wrong pin count', () => {
    expect(() => buildWorld([{ spec: ladder(), ext: { pins: [{ socket: 'CF_Nope' }, null] } }], boneTrack(), MPT)).toThrow(/unknown socket/);
    expect(() => buildWorld([{ spec: chain(3), ext: { pins: [null, null] } }], boneTrack(), MPT)).toThrow(/one entry per column/);
  });

  it('pin penetration checks follow socket and world pins', () => {
    const tr = spineCap(0.02);
    const world = buildWorld([{ spec: ladder(), ext: { pins: [{ world: [0, 1.3, 0] }, { world: [0, 9, 0] }] } }], tr, MPT);
    expect(world.pinPenetrations.length).toBe(1);
    expect(world.pinPenetrations[0].pinBone).toBeNull();
    expect(world.pinPenetrations[0].column).toBe(0);
  });
});

describe('throatScarf rungs and pin angle', () => {
  const mat = { material_front: 5, material_back: 9 };
  const anchor = { bone: 'Spine', pos: [0, 0.285, -0.175] as Vec3 };

  it('defaults are exactly the old output', () => {
    const base = throatScarf(mat);
    expect(base.map((p) => p.spec.rows)).toEqual([6, 7]);
    // the level-pin points of the old code: anchor + [inner, outer] with gap 0.04, width 0.075
    const inner = 0.04 / 2;
    const outer = 0.04 / 2 + 0.075;
    expect(base[0].spec.anchor.points).toEqual([[anchor.pos[0] + inner, anchor.pos[1], anchor.pos[2]], [anchor.pos[0] + outer, anchor.pos[1], anchor.pos[2]]]);
    expect(base[1].spec.anchor.points).toEqual([[anchor.pos[0] - outer, anchor.pos[1], anchor.pos[2]], [anchor.pos[0] - inner, anchor.pos[1], anchor.pos[2]]]);
    expect(JSON.stringify(throatScarf({ ...mat, rungs: [6, 7], pinAngleRad: 0 }))).toBe(JSON.stringify(base));
  });

  it('rungs set the rows of each streamer (pair or one number) and stay within 5 to 7', () => {
    expect(throatScarf({ ...mat, rungs: [5, 5] }).map((p) => p.spec.rows)).toEqual([5, 5]);
    expect(throatScarf({ ...mat, rungs: [7, 6] }).map((p) => p.spec.rows)).toEqual([7, 6]);
    expect(throatScarf({ ...mat, rungs: 7 }).map((p) => p.spec.rows)).toEqual([7, 7]);
    expect(() => throatScarf({ ...mat, rungs: 8 })).toThrow(/5 to 7/);
  });

  it('pinAngleRad tilts the pin pair about its midpoint, mirrored, keeping the pin spacing', () => {
    const base = throatScarf(mat);
    const tilted = throatScarf({ ...mat, pinAngleRad: Math.PI / 6 });
    tilted.forEach((p, i) => {
      const [a, b] = p.spec.anchor.points;
      const [a0, b0] = base[i].spec.anchor.points;
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(0.075, 12);
      expect((a[0] + b[0]) / 2).toBeCloseTo((a0[0] + b0[0]) / 2, 12);
      expect((a[1] + b[1]) / 2).toBeCloseTo((a0[1] + b0[1]) / 2, 12);
      expect(a[2]).toBe(a0[2]);
      expect(b[1] - a[1]).not.toBe(0);
    });
    // mirrored: the left streamer's far pin goes up, the right streamer's goes down
    const dyL = tilted[0].spec.anchor.points[1][1] - tilted[0].spec.anchor.points[0][1];
    const dyR = tilted[1].spec.anchor.points[1][1] - tilted[1].spec.anchor.points[0][1];
    expect(dyL).toBeGreaterThan(0);
    expect(dyR).toBeLessThan(0);
    // rows, ext and render are untouched
    expect(tilted.map((p) => p.spec.rows)).toEqual([6, 7]);
    expect(tilted.map((p) => p.ext)).toEqual(base.map((p) => p.ext));
  });

  it('a tilted scarf builds and simulates', () => {
    const w = buildWorld(throatScarf({ ...mat, pinAngleRad: 0.4, rungs: [5, 6] }), boneTrack(), MPT);
    w.reset();
    stepTicks(w, 0, 20);
    expect(w.audit(0).nonfinite).toBe(0);
  });
});
