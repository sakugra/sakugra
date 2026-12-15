import { describe, expect, it } from 'vitest';
import type { Mesh } from '../src/p1/mesh.ts';
import {
  buildChuckJawsMeshes, buildDrillHousingClamshellMesh, buildHelicalSpringMesh, buildInternalRingGearMesh,
  buildMotorCoreMeshes, buildPowerSystemMeshes, buildSpurGearMesh,
} from '../src/p6/mechanicalPrimitives.ts';
import { DRILL_GEOM, DRILL_PART } from '../src/p6/mechanicalTypes.ts';

const tris = (m: Mesh | Mesh[]): number => (Array.isArray(m) ? m : [m]).reduce((s, x) => s + x.idx.length / 3, 0);
const list = (m: Mesh | Mesh[]): Mesh[] => (Array.isArray(m) ? m : [m]);
const range = (ms: Mesh[], axis: number): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (const m of ms) for (let i = axis; i < m.pos.length; i += 3) { lo = Math.min(lo, m.pos[i]); hi = Math.max(hi, m.pos[i]); }
  return [lo, hi];
};
const parts = (ms: Mesh[]): Set<number> => new Set(ms.flatMap((m) => [...m.part]));
const sane = (ms: Mesh[]): void => {
  for (const m of ms) {
    expect(m.idx.length).toBeGreaterThan(0);
    expect(m.part.length).toBe(m.idx.length / 3);
    for (const v of m.pos) expect(Number.isFinite(v)).toBe(true);
    for (const v of m.nrm) expect(Number.isFinite(v)).toBe(true);
    for (const i of m.idx) expect(i).toBeLessThan(m.pos.length / 3);
  }
};
const digest = (ms: Mesh[]): string => ms.map((m) => `${m.pos.length}:${m.pos.reduce((a, v, i) => a + v * (i + 1), 0).toFixed(9)}`).join('|');

const gear = { teeth: 12, moduleM: 0.014, widthM: 0.16, boreRadiusM: 0.03, part: DRILL_PART.SUN_GEAR, tone: 0.8 };
const ring = { teeth: 36, moduleM: 0.014, outerRadiusM: 0.29, widthM: 0.16, part: DRILL_PART.RING_GEAR, tone: 0.6 };

describe('mechanical primitives (Wave 1A)', () => {
  it('spur gear is coaxial on x, deterministic, with phase-rotated teeth', () => {
    const g = buildSpurGearMesh({ ...gear, axisX: -0.32 });
    sane([g]);
    expect(buildSpurGearMesh({ ...gear, axisX: -0.32 }).pos).toEqual(g.pos);
    const [x0, x1] = range([g], 0);
    expect(x0).toBeLessThan(-0.32 - 0.08);
    expect(x1).toBeGreaterThan(-0.32 + 0.08);
    const [, ymax] = range([g], 1);
    expect(ymax).toBeCloseTo(12 * 0.014 / 2 + 0.014, 3);
    expect(parts([g])).toEqual(new Set([DRILL_PART.SUN_GEAR]));
    expect(buildSpurGearMesh({ ...gear, phaseRad: 0.2 }).pos).not.toEqual(buildSpurGearMesh(gear).pos);
    expect(tris(buildSpurGearMesh({ ...gear, teeth: 36 }))).toBeGreaterThan(tris(g));
  });

  it('internal ring gear omits the +z window only when cutawayFront', () => {
    const cut = buildInternalRingGearMesh({ ...ring, axisX: -0.1, cutawayFront: true });
    const full = buildInternalRingGearMesh({ ...ring, axisX: -0.1, cutawayFront: false });
    sane([cut, full]);
    expect(range([full], 2)[1]).toBeGreaterThan(0.28);
    expect(range([cut], 2)[1]).toBeLessThan(0.4 * 0.29);
    expect(range([cut], 2)[0]).toBeLessThan(-0.28);
    expect(tris(cut)).toBeLessThan(tris(full));
    expect(buildInternalRingGearMesh({ ...ring, cutawayFront: true }).pos).toEqual(buildInternalRingGearMesh({ ...ring }).pos);
  });

  it('helical spring compresses linearly to 55% of free length', () => {
    const o = { coilRadiusM: 0.1, wireRadiusM: 0.008, turns: 8, freeLengthM: 0.4, part: DRILL_PART.CLUTCH_SPRING, tone: 0.9, startX: 0.04 };
    const len = (c: number): number => { const [a, b] = range([buildHelicalSpringMesh({ ...o, compression01: c })], 0); return b - a; };
    expect(len(0)).toBeCloseTo(0.4 + 0.016, 2);
    expect(len(1)).toBeCloseTo(0.4 * 0.55 + 0.016, 2);
    expect(len(0.5)).toBeCloseTo(0.4 * (1 - 0.225) + 0.016, 2);
    sane([buildHelicalSpringMesh({ ...o, compression01: 0.3 })]);
  });

  it('motor core spans the shaft, scales coil emission and rotates with the rotor', () => {
    const a = buildMotorCoreMeshes({ rotorRad: 0.3, coilPulse01: 0 });
    const b = buildMotorCoreMeshes({ rotorRad: 0.3, coilPulse01: 1 });
    sane(a);
    const [x0, x1] = range(a, 0);
    expect(x0).toBeCloseTo(DRILL_GEOM.motorX0, 6);
    expect(x1).toBeCloseTo(DRILL_GEOM.motorX1, 6);
    const coil = (ms: Mesh[]): Mesh => ms.find((m) => m.part[0] === DRILL_PART.COPPER_COIL)!;
    expect(Math.max(...coil(a).emit)).toBe(0);
    expect(Math.max(...coil(b).emit)).toBeGreaterThan(0.8);
    expect(parts(a)).toEqual(new Set([DRILL_PART.ROTOR_STEEL, DRILL_PART.COPPER_COIL, DRILL_PART.STATOR_MAGNET, DRILL_PART.GRIP_RUBBER]));
    const mag = a.find((m) => m.part[0] === DRILL_PART.STATOR_MAGNET)!;
    expect(new Set(mag.tone).size).toBe(2);
    expect(digest(buildMotorCoreMeshes({ rotorRad: 1, coilPulse01: 0 }))).not.toBe(digest(a));
    expect(digest(buildMotorCoreMeshes({ rotorRad: 0.3, coilPulse01: 0 }))).toBe(digest(a));
    expect(range([mag], 1)[1]).toBeLessThan(DRILL_GEOM.motorRadius);
  });

  it('chuck jaws slide inward as clamp01 rises and the bit reaches bitTipX', () => {
    const open = buildChuckJawsMeshes({ clamp01: 0, spinRad: 0 });
    const shut = buildChuckJawsMeshes({ clamp01: 1, spinRad: 0 });
    sane(open);
    const jaw = (ms: Mesh[]): Mesh => ms[2];
    const minR = (m: Mesh): number => {
      let r = Infinity;
      for (let i = 0; i < m.pos.length; i += 3) r = Math.min(r, Math.hypot(m.pos[i + 1], m.pos[i + 2]));
      return r;
    };
    expect(minR(jaw(shut))).toBeLessThan(minR(jaw(open)) - 0.05);
    expect(minR(jaw(shut))).toBeGreaterThan(0.04);
    expect(range(open, 0)[1]).toBeCloseTo(DRILL_GEOM.bitTipX, 6);
    expect(range(open, 0)[0]).toBeGreaterThanOrEqual(DRILL_GEOM.chuckX0 - 1e-9);
    expect(parts(open)).toEqual(new Set([DRILL_PART.CHUCK_JAW]));
    expect(digest(buildChuckJawsMeshes({ clamp01: 0.5, spinRad: 0.7 }))).not.toBe(digest(buildChuckJawsMeshes({ clamp01: 0.5, spinRad: 0 })));
  });

  it('power system fits the battery bay, moves the trigger back and scales the trace glow', () => {
    const a = buildPowerSystemMeshes({ triggerTravel01: 0, coilPulse01: 0 });
    const b = buildPowerSystemMeshes({ triggerTravel01: 1, coilPulse01: 1 });
    sane(a);
    const cells = a[0];
    const [cx0, cx1] = range([cells], 0), [cy0, cy1] = range([cells], 1);
    expect(cx0).toBeGreaterThanOrEqual(DRILL_GEOM.batteryX0);
    expect(cx1).toBeLessThanOrEqual(DRILL_GEOM.batteryX1);
    expect(cy0).toBeGreaterThanOrEqual(DRILL_GEOM.batteryY0);
    expect(cy1).toBeLessThanOrEqual(DRILL_GEOM.batteryY1 + 0.03);
    expect(cells.part[0]).toBe(DRILL_PART.BATTERY_CELL);
    expect(range([b[1]], 0)[1]).toBeCloseTo(range([a[1]], 0)[1] - 0.08, 6);
    expect(range([b[2]], 0)[0]).toBeCloseTo(range([a[2]], 0)[0], 6);
    const trace = (ms: Mesh[]): Mesh => ms.find((m) => m.part[0] === DRILL_PART.COPPER_COIL)!;
    expect(Math.max(...trace(a).emit)).toBe(0);
    expect(Math.max(...trace(b).emit)).toBeGreaterThan(0.8);
    expect(parts(b)).toContain(DRILL_PART.COPPER_COIL);
  });

  it('housing clamshell removes the +z side as cutawayFraction reaches 1', () => {
    const closed = buildDrillHousingClamshellMesh({ cutawayFraction: 0, torqueCollarRad: 0 });
    const half = buildDrillHousingClamshellMesh({ cutawayFraction: 0.5, torqueCollarRad: 0 });
    const open = buildDrillHousingClamshellMesh({ cutawayFraction: 1, torqueCollarRad: 0 });
    sane(closed);
    sane(open);
    expect(parts(closed)).toEqual(new Set([DRILL_PART.HOUSING, DRILL_PART.GRIP_RUBBER, DRILL_PART.TORQUE_COLLAR]));
    expect(range(closed, 2)[1]).toBeGreaterThan(0.25);
    expect(range(open, 2)[1]).toBeLessThan(1e-6);
    expect(range(open, 2)[0]).toBeLessThan(-0.25);
    expect(tris(open)).toBeLessThan(tris(half));
    expect(tris(half)).toBeLessThan(tris(closed));
    const collar = (ms: Mesh[]): Mesh => ms[2];
    expect(collar(buildDrillHousingClamshellMesh({ cutawayFraction: 0, torqueCollarRad: 0.1 })).pos).not.toEqual(collar(closed).pos);
    expect(range(closed, 0)[0]).toBeLessThan(DRILL_GEOM.motorX0);
  });

  it('reports triangle counts', () => {
    const counts = {
      spur: tris(buildSpurGearMesh(gear)),
      ring: tris(buildInternalRingGearMesh(ring)),
      spring: tris(buildHelicalSpringMesh({ coilRadiusM: 0.1, wireRadiusM: 0.008, turns: 8, freeLengthM: 0.4, compression01: 0, part: 9, tone: 0.9 })),
      motor: tris(buildMotorCoreMeshes({ rotorRad: 0, coilPulse01: 0.5 })),
      chuck: tris(buildChuckJawsMeshes({ clamp01: 0.5, spinRad: 0 })),
      power: tris(buildPowerSystemMeshes({ triggerTravel01: 0.5, coilPulse01: 0.5 })),
      housing: tris(buildDrillHousingClamshellMesh({ cutawayFraction: 0.5, torqueCollarRad: 0 })),
    };
    for (const v of Object.values(counts)) expect(v).toBeGreaterThan(50);
  });
});
