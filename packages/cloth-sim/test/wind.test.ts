import { describe, expect, it } from 'vitest';
import { makeWind } from '../src/index.ts';

const W = { base: [0.3, 0, -1] as [number, number, number], curl_amp: 0.8, curl_scale: 0.6, rho: 0.6, seed: 7 };
const at = (w: ReturnType<typeof makeWind>, x: number, y: number, z: number, turns: number): number[] => {
  const [u, v] = w.circle(turns);
  const out = [0, 0, 0];
  w.sample(x, y, z, u, v, out, 0);
  return out;
};

describe('periodic 4D circular curl-noise wind', () => {
  const w = makeWind(W);

  it('is exactly periodic in time: one turn of the time circle returns the same field', () => {
    // phases a tick grid produces exactly (the solver asks for tick / n_ticks, reduced to one turn)
    for (const t of [0, 0.125, 0.375, 0.875]) {
      expect(w.circle(t + 1)).toEqual(w.circle(t));
      expect(at(w, 0.2, 1.1, -0.3, t + 3)).toEqual(at(w, 0.2, 1.1, -0.3, t));
    }
  });

  it('changes in time and in space (it is a field, not a constant)', () => {
    const a = at(w, 0.2, 1.1, -0.3, 0);
    const b = at(w, 0.2, 1.1, -0.3, 0.25);
    const c = at(w, 0.5, 1.4, 0.1, 0);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.02);
    expect(Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2])).toBeGreaterThan(0.02);
  });

  it('is divergence free (a curl), unlike a plain gradient noise', () => {
    const e = 1e-4;
    let worstDiv = 0;
    let grad = 0;
    for (let i = 0; i < 40; i++) {
      const x = -0.5 + 0.031 * i, y = 0.8 + 0.017 * i, z = 0.4 - 0.023 * i, t = 0.013 * i;
      const dx = (at(w, x + e, y, z, t)[0] - at(w, x - e, y, z, t)[0]) / (2 * e);
      const dy = (at(w, x, y + e, z, t)[1] - at(w, x, y - e, z, t)[1]) / (2 * e);
      const dz = (at(w, x, y, z + e, t)[2] - at(w, x, y, z - e, t)[2]) / (2 * e);
      worstDiv = Math.max(worstDiv, Math.abs(dx + dy + dz));
      grad = Math.max(grad, Math.abs(dx), Math.abs(dy), Math.abs(dz));
    }
    expect(grad).toBeGreaterThan(0.5);
    expect(worstDiv).toBeLessThan(1e-6 * grad);
  });

  it('has the asked amplitude: RMS of the curl part is about curl_amp, around the base wind', () => {
    let sum = 0;
    const mean = [0, 0, 0];
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const v = at(w, 3.1 * Math.sin(i * 1.7), 2.3 * Math.cos(i * 0.9), 1.9 * Math.sin(i * 0.31 + 1), i / N);
      for (let d = 0; d < 3; d++) mean[d] += v[d] / N;
      sum += (v[0] - W.base[0]) ** 2 + (v[1] - W.base[1]) ** 2 + (v[2] - W.base[2]) ** 2;
    }
    const rms = Math.sqrt(sum / N / 3);
    expect(rms).toBeGreaterThan(0.5 * W.curl_amp);
    expect(rms).toBeLessThan(1.5 * W.curl_amp);
    for (let d = 0; d < 3; d++) expect(Math.abs(mean[d] - W.base[d])).toBeLessThan(0.15);
  });

  it('is a pure function of the seed', () => {
    expect(at(makeWind(W), 0.1, 0.2, 0.3, 0.4)).toEqual(at(w, 0.1, 0.2, 0.3, 0.4));
    const other = at(makeWind({ ...W, seed: 8 }), 0.1, 0.2, 0.3, 0.4);
    expect(other).not.toEqual(at(w, 0.1, 0.2, 0.3, 0.4));
  });

  it('degenerate settings: no curl is the constant base wind, rho = 0 is frozen in time', () => {
    const calm = makeWind({ ...W, curl_amp: 0 });
    expect(calm.varies).toBe(false);
    expect(at(calm, 5, 6, 7, 0.3)).toEqual([0.3, 0, -1]);
    const frozen = makeWind({ ...W, rho: 0 });
    expect(frozen.varies).toBe(true);
    expect(at(frozen, 0.2, 1.1, -0.3, 0.6)).toEqual(at(frozen, 0.2, 1.1, -0.3, 0.1));
  });
});
