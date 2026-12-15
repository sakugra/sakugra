import { describe, expect, it } from 'vitest';
import { DETAIL_STOPS, clampDetail, compileDetailProfile } from '../src/index.ts';

describe('Detail dial compiler', () => {
  it('has five ordered stops', () => {
    expect(DETAIL_STOPS.map((s) => s.id)).toEqual(['gesture', 'block', 'balanced', 'fine_burin', 'master_2x']);
    for (let i = 1; i < DETAIL_STOPS.length; i++) {
      expect(DETAIL_STOPS[i].from).toBeGreaterThan(DETAIL_STOPS[i - 1].from);
      expect(DETAIL_STOPS[i].at).toBeGreaterThan(DETAIL_STOPS[i - 1].at);
    }
  });

  it('clamps to an integer 0..100 with default 55', () => {
    expect(clampDetail()).toBe(55);
    expect(clampDetail(Number.NaN)).toBe(55);
    expect(clampDetail(Infinity)).toBe(55);
    expect(clampDetail(-5)).toBe(0);
    expect(clampDetail(140)).toBe(100);
    expect(clampDetail(69.6)).toBe(70);
  });

  it('defaults to the balanced stop at its anchor values', () => {
    expect(compileDetailProfile()).toEqual(compileDetailProfile(55));
    expect(compileDetailProfile()).toMatchObject({
      detail: 55, stop: 'balanced', label: 'Balanced', hatchDensityScale: 1, whiteDeadzoneDelta: 0, reliefGain: 1,
      secondaryAccentWeight: 0.5, minNegativeSpaceRatio: 0.22, autoUpscale2x: false,
    });
  });

  it('maps stops, negative space and auto 2x at the boundaries', () => {
    const at = (d: number) => compileDetailProfile(d);
    expect([0, 19, 20, 39, 40, 69, 70, 89, 90, 100].map((d) => at(d).stop)).toEqual(
      ['gesture', 'gesture', 'block', 'block', 'balanced', 'balanced', 'fine_burin', 'fine_burin', 'master_2x', 'master_2x']);
    expect(at(0).minNegativeSpaceRatio).toBe(0.35);
    expect(at(55).minNegativeSpaceRatio).toBe(0.22);
    expect(at(100).minNegativeSpaceRatio).toBe(0.22);
    expect(at(69).autoUpscale2x).toBe(false);
    expect(at(70).autoUpscale2x).toBe(true);
    expect(at(0)).toMatchObject({ hatchDensityScale: 0.5, whiteDeadzoneDelta: 0.08, reliefGain: 0.6, secondaryAccentWeight: 0 });
    expect(at(100)).toMatchObject({ hatchDensityScale: 1.6, whiteDeadzoneDelta: -0.05, reliefGain: 1.35, secondaryAccentWeight: 1 });
  });

  it('is monotonic across the whole dial and deterministic', () => {
    let prev = compileDetailProfile(0);
    for (let d = 1; d <= 100; d++) {
      const p = compileDetailProfile(d);
      expect(p.hatchDensityScale).toBeGreaterThanOrEqual(prev.hatchDensityScale);
      expect(p.reliefGain).toBeGreaterThanOrEqual(prev.reliefGain);
      expect(p.secondaryAccentWeight).toBeGreaterThanOrEqual(prev.secondaryAccentWeight);
      expect(p.whiteDeadzoneDelta).toBeLessThanOrEqual(prev.whiteDeadzoneDelta);
      expect(p.minNegativeSpaceRatio).toBeLessThanOrEqual(prev.minNegativeSpaceRatio);
      expect(p.promptDirective.length).toBeGreaterThan(0);
      expect(JSON.stringify(compileDetailProfile(d))).toBe(JSON.stringify(p));
      prev = p;
    }
  });
});
