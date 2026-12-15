import { describe, expect, it } from 'vitest';
import { smoothFalloff, smoothstep } from '../src/detMath.ts';

const xs = Array.from({ length: 41 }, (_, i) => -0.5 + i * 0.05);

describe('detMath.smoothstep is bidirectional', () => {
  it('ascending edges: 0 -> 1 Hermite', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 0.25)).toBeCloseTo(0.15625, 15);
  });

  it('descending edges (e1 < e0) give a proper 1 -> 0 falloff, never a silent 0', () => {
    expect(smoothstep(1, 0, 0)).toBe(1);
    expect(smoothstep(1, 0, -3)).toBe(1);
    expect(smoothstep(1, 0, 1)).toBe(0);
    expect(smoothstep(1, 0, 0.5)).toBe(0.5);
    expect(smoothstep(16, 9, 12)).toBeGreaterThan(0);
    for (const x of xs) expect(smoothstep(1, 0, x)).toBeCloseTo(1 - smoothstep(0, 1, x), 12);
  });

  it('descending edges are monotonically non-increasing', () => {
    for (let i = 1; i < xs.length; i++) expect(smoothstep(0.8, -0.2, xs[i])).toBeLessThanOrEqual(smoothstep(0.8, -0.2, xs[i - 1]));
  });

  it('equal edges degrade to a hard step', () => {
    expect(smoothstep(0.3, 0.3, 0.29)).toBe(0);
    expect(smoothstep(0.3, 0.3, 0.3)).toBe(1);
  });
});

describe('detMath.smoothFalloff', () => {
  it('is 1 inside `inner`, 0 beyond `outer`, 0.5 at the midpoint', () => {
    expect(smoothFalloff(0.68, 1, 0)).toBe(1);
    expect(smoothFalloff(0.68, 1, 0.68)).toBe(1);
    expect(smoothFalloff(0.68, 1, 1)).toBe(0);
    expect(smoothFalloff(0.68, 1, 5)).toBe(0);
    expect(smoothFalloff(0, 2, 1)).toBe(0.5);
  });

  it('matches the descending smoothstep and stays monotonic', () => {
    for (const x of xs) expect(smoothFalloff(-0.2, 0.8, x)).toBeCloseTo(smoothstep(0.8, -0.2, x), 12);
    for (let i = 1; i < xs.length; i++) expect(smoothFalloff(-0.2, 0.8, xs[i])).toBeLessThanOrEqual(smoothFalloff(-0.2, 0.8, xs[i - 1]));
  });

  it('degenerate band (outer <= inner) is a hard 1 -> 0 step at inner', () => {
    expect(smoothFalloff(1, 1, 1)).toBe(1);
    expect(smoothFalloff(1, 1, 1.01)).toBe(0);
    expect(smoothFalloff(2, 1, 1.5)).toBe(1);
  });
});
