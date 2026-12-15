import { performance } from 'node:perf_hooks';
import { PI, TAU, Xoshiro128, atan2, cos, qFromAxisAngle, sin, vDist, type Vec3 } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildTwinStreamerScarfPieces,
  capsuleSignedDistance,
  createStatelessCloth,
  measureTipPhaseLagMs,
  type StatelessCapsuleSample,
} from '../src/statelessCloth.ts';

function float64BytesEqual(a: Float64Array, b: Float64Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < ua.length; i++) {
    if (ua[i] !== ub[i]) return false;
  }
  return true;
}

describe('Challenge #2 falsifier: O(1) stateless random-seek renderAt(t) drapery & twin-streamer scarf', () => {
  const T = 1.0;

  function makePeriodicCombatScarf() {
    const trajectory = (t: number) => {
      const ph = (TAU * t) / T;
      const pos: Vec3 = [
        0.22 * sin(ph) + 0.05 * cos(2 * ph),
        1.32 + 0.045 * sin(2 * ph),
        0.18 * cos(ph) - 0.04 * sin(3 * ph),
      ];
      const yaw = 0.35 * sin(ph);
      return { pos, rot: qFromAxisAngle([0, 1, 0], yaw) };
    };

    const torsoCapsule = (t: number): StatelessCapsuleSample => {
      const s = trajectory(t);
      return {
        id: 'torso',
        a: [s.pos[0], s.pos[1] - 0.38, s.pos[2] + 0.04],
        b: [s.pos[0], s.pos[1] + 0.02, s.pos[2] + 0.04],
        radius: 0.145,
      };
    };

    const leftThighCapsule = (t: number): StatelessCapsuleSample => {
      const s = trajectory(t);
      const kick = 0.22 * sin((TAU * t) / T);
      return {
        id: 'thigh_l',
        a: [s.pos[0] + 0.09, s.pos[1] - 0.42, s.pos[2] + 0.02],
        b: [s.pos[0] + 0.10, s.pos[1] - 0.84, s.pos[2] - 0.08 + kick],
        radius: 0.095,
      };
    };

    const rightThighCapsule = (t: number): StatelessCapsuleSample => {
      const s = trajectory(t);
      const kick = -0.22 * sin((TAU * t) / T);
      return {
        id: 'thigh_r',
        a: [s.pos[0] - 0.09, s.pos[1] - 0.42, s.pos[2] + 0.02],
        b: [s.pos[0] - 0.10, s.pos[1] - 0.84, s.pos[2] - 0.08 + kick],
        radius: 0.095,
      };
    };

    return {
      solver: createStatelessCloth({
        period: T,
        periodic: true,
        fps: 24,
        settleFrames: 4,
        trajectory,
        capsules: [torsoCapsule, leftThighCapsule, rightThighCapsule],
        pieces: buildTwinStreamerScarfPieces({ scale: 1, rows: [8, 9], minLagMs: 62, tipLagMs: 132 }),
      }),
      capsulesAt: (t: number) => [torsoCapsule(t), leftThighCapsule(t), rightThighCapsule(t)],
    };
  }

  it('produces byte-for-byte identical vertex, normal, and velocity buffers across forward, reverse, and random evaluation orders', () => {
    const { solver } = makePeriodicCombatScarf();
    const frameCount = 32;
    const times: number[] = [];
    for (let i = 0; i < frameCount; i++) times.push((T * i) / frameCount);

    const forward = times.map((t) => solver.renderAt(t));

    const reverse = new Array<ReturnType<typeof solver.renderAt>>(frameCount);
    for (let i = frameCount - 1; i >= 0; i--) {
      reverse[i] = solver.renderAt(times[i]);
    }

    // Deterministic Fisher-Yates random permutation via Xoshiro128
    const rng = new Xoshiro128(0xc0ffee42);
    const perm = times.map((_, idx) => idx);
    for (let i = perm.length - 1; i > 0; i--) {
      const j = rng.nextInt(i + 1);
      const tmp = perm[i];
      perm[i] = perm[j];
      perm[j] = tmp;
    }
    const randomOrder = new Array<ReturnType<typeof solver.renderAt>>(frameCount);
    for (const idx of perm) {
      randomOrder[idx] = solver.renderAt(times[idx]);
    }

    for (let i = 0; i < frameCount; i++) {
      expect(float64BytesEqual(forward[i].positions, reverse[i].positions)).toBe(true);
      expect(float64BytesEqual(forward[i].positions, randomOrder[i].positions)).toBe(true);
      expect(float64BytesEqual(forward[i].normals, reverse[i].normals)).toBe(true);
      expect(float64BytesEqual(forward[i].normals, randomOrder[i].normals)).toBe(true);
      expect(float64BytesEqual(forward[i].velocities, reverse[i].velocities)).toBe(true);
      expect(float64BytesEqual(forward[i].velocities, randomOrder[i].velocities)).toBe(true);
    }
  });

  it('guarantees 0 capsule penetrations (signedDistance >= 0 everywhere) against moving torso and thigh colliders', () => {
    const { solver, capsulesAt } = makePeriodicCombatScarf();
    const samples = 48;
    for (let i = 0; i < samples; i++) {
      const t = (T * i) / samples;
      const res = solver.renderAt(t);
      expect(res.penetrationCount).toBe(0);
      expect(res.minSignedDistance).toBeGreaterThanOrEqual(0);

      const caps = capsulesAt(t);
      for (let v = 0; v < res.vertexCount; v++) {
        const p: Vec3 = [res.positions[v * 3], res.positions[v * 3 + 1], res.positions[v * 3 + 2]];
        for (const cap of caps) {
          const sd = capsuleSignedDistance(p, cap.a, cap.b, cap.radius);
          expect(sd).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('closes the periodic loop seam to < 1e-9 in both position and velocity with smooth C1 continuity across t -> T-', () => {
    const { solver } = makePeriodicCombatScarf();
    const at0 = solver.renderAt(0);
    const atT = solver.renderAt(T);

    let maxPosErr = 0;
    let maxVelErr = 0;
    for (let v = 0; v < at0.vertexCount; v++) {
      const o = v * 3;
      const pe = vDist(
        [at0.positions[o], at0.positions[o + 1], at0.positions[o + 2]],
        [atT.positions[o], atT.positions[o + 1], atT.positions[o + 2]],
      );
      const ve = vDist(
        [at0.velocities[o], at0.velocities[o + 1], at0.velocities[o + 2]],
        [atT.velocities[o], atT.velocities[o + 1], atT.velocities[o + 2]],
      );
      if (pe > maxPosErr) maxPosErr = pe;
      if (ve > maxVelErr) maxVelErr = ve;
    }
    expect(maxPosErr).toBeLessThan(1e-9);
    expect(maxVelErr).toBeLessThan(1e-9);

    // Also verify true C1 approach from the left of T (no hidden discontinuity at t = T - eps).
    const eps = 1e-6;
    const beforeSeam = solver.renderAt(T - eps);
    for (let v = 0; v < at0.vertexCount; v++) {
      const o = v * 3;
      const predicted: Vec3 = [
        at0.positions[o] - eps * at0.velocities[o],
        at0.positions[o + 1] - eps * at0.velocities[o + 1],
        at0.positions[o + 2] - eps * at0.velocities[o + 2],
      ];
      const actual: Vec3 = [beforeSeam.positions[o], beforeSeam.positions[o + 1], beforeSeam.positions[o + 2]];
      expect(vDist(actual, predicted)).toBeLessThan(1e-7);
    }
  });

  it('exhibits monotonically increasing phase lag down the chain with tip phase lag in 60..180 ms', () => {
    const solver = createStatelessCloth({
      period: 1.0,
      periodic: true,
      trajectory: (t: number) => ({ pos: [0.16 * sin(TAU * t), 1.35, 0] }),
      pieces: buildTwinStreamerScarfPieces({ rows: [8, 9], flutterAmp: 0 }),
    });

    const tipLagLeft = measureTipPhaseLagMs(solver, 0, 0, 64);
    const tipLagRight = measureTipPhaseLagMs(solver, 1, 0, 64);
    expect(tipLagLeft).toBeGreaterThanOrEqual(60);
    expect(tipLagLeft).toBeLessThanOrEqual(180);
    expect(tipLagRight).toBeGreaterThanOrEqual(60);
    expect(tipLagRight).toBeLessThanOrEqual(180);

    // Verify phase lag increases monotonically row by row down the left streamer.
    const piece = solver.pieceRanges[0];
    const N = 64;
    const rowPhasesMs: number[] = [];
    let aCos = 0;
    let aSin = 0;
    const rCos = new Float64Array(piece.rows);
    const rSin = new Float64Array(piece.rows);

    for (let k = 0; k < N; k++) {
      const t = k / N;
      const ang = (TAU * k) / N;
      const c = cos(ang);
      const s = sin(ang);
      const res = solver.renderAt(t);
      for (let r = 0; r < piece.rows; r++) {
        let xMid = 0;
        for (let col = 0; col < piece.cols; col++) {
          xMid += res.positions[(piece.vertexStart + r * piece.cols + col) * 3] / piece.cols;
        }
        if (r === 0) {
          aCos += xMid * c;
          aSin += xMid * s;
        }
        rCos[r] += xMid * c;
        rSin[r] += xMid * s;
      }
    }
    const baseAng = atan2(aSin, aCos);
    for (let r = 1; r < piece.rows; r++) {
      let dAng = atan2(rSin[r], rCos[r]) - baseAng;
      while (dAng < -PI) dAng += PI * 2;
      while (dAng > PI) dAng -= PI * 2;
      rowPhasesMs.push((dAng / (PI * 2)) * 1000);
    }
    for (let i = 1; i < rowPhasesMs.length; i++) {
      expect(rowPhasesMs[i]).toBeGreaterThan(rowPhasesMs[i - 1]);
    }
    expect(rowPhasesMs[0]).toBeGreaterThanOrEqual(60);
    expect(rowPhasesMs[rowPhasesMs.length - 1]).toBeLessThanOrEqual(180);
  });

  it('billows upward on fast dashes, settles crisply within 4 frames of a hard stop, and evaluates in O(1) (< 2 ms)', () => {
    const fps = 24;
    const tStop = 0.5;
    const dashSolver = createStatelessCloth({
      period: 1.5,
      periodic: false,
      fps,
      settleFrames: 4,
      trajectory: (t: number) => {
        if (t <= tStop) {
          return { pos: [0, 1.3, 3.2 * t] };
        }
        return { pos: [0, 1.3, 3.2 * tStop] };
      },
      pieces: buildTwinStreamerScarfPieces({ rows: [8, 8], minLagMs: 62, tipLagMs: 125 }),
    });

    const duringDash = dashSolver.renderAt(0.45);
    const settledAt4Frames = dashSolver.renderAt(tStop + 4 / fps + 1e-4);
    const settledLater = dashSolver.renderAt(1.2);

    const tipIndex = (dashSolver.pieceRanges[0].rows - 1) * dashSolver.pieceRanges[0].cols;
    // During a 3.2 m/s dash, the tip lifts higher (+Y) and trails behind (-Z) compared to static rest.
    expect(duringDash.positions[tipIndex * 3 + 1]).toBeGreaterThan(settledLater.positions[tipIndex * 3 + 1] + 0.04);

    // At 4 frames after the stop, the entire cloth has settled to static rest with ~0 velocity.
    let maxSettleDiff = 0;
    for (let i = 0; i < settledAt4Frames.positions.length; i++) {
      const d = Math.abs(settledAt4Frames.positions[i] - settledLater.positions[i]);
      if (d > maxSettleDiff) maxSettleDiff = d;
    }
    expect(maxSettleDiff).toBeLessThan(1e-9);

    // O(1) latency gate (< 2 ms per random-seek renderAt(t) call).
    dashSolver.renderAt(0.25); // warm JIT once
    const iters = 40;
    const t0 = performance.now();
    for (let k = 0; k < iters; k++) {
      dashSolver.renderAt((1.4 * ((k * 17) % iters)) / iters);
    }
    const avgMs = (performance.now() - t0) / iters;
    expect(avgMs).toBeLessThan(2.0);
  });
});
