import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderEngineeringHudFrame, type EngineeringHudFrameState } from '../src/index.ts';

const W = 540;
const H = 960;

const base: EngineeringHudFrameState = {
  transportLabel: '> REAL SPEED',
  transportAccentHex: '#F46223',
  titleLines: ['BICYCLE FREEHUB', 'RATCHET 256 Hz', 'MECHANISM AS BEAT'],
  subtitleBar: '36T RING / 3 PAWLS / 120 BPM',
  bottomCaption: '256 clicks per second',
  gaugeValue: 6400,
  gaugeMax: 9000,
  gaugeValueLabel: '6400',
  gaugeUnitLabel: 'RPM',
  stepCount: 8,
  activeStep: 2,
  stepPulse01: 0.8,
};

const states: Record<string, EngineeringHudFrameState> = {
  real_speed: base,
  slow_mo: { ...base, transportLabel: '|| SLOW-MO 1/64', transportAccentHex: '#3FD7E8', activeStep: 5 },
  torque_locked: { ...base, transportLabel: '> TORQUE LOCKED', locked: true, gaugeValue: 8800 },
};

const sha = (a: Uint8Array): string => createHash('sha256').update(a).digest('hex');

describe('renderEngineeringHudFrame', () => {
  for (const [name, state] of Object.entries(states)) {
    it(`renders a non-empty frame for ${name}`, () => {
      const s = renderEngineeringHudFrame(state, W, H);
      expect(s.rgba.length).toBe(W * H * 4);
      expect(s.rgba.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
    });

    it(`keeps the 32%..68% hero band fully transparent for ${name}`, () => {
      const { rgba } = renderEngineeringHudFrame(state, W, H);
      for (let y = Math.floor(H * 0.32); y < Math.ceil(H * 0.68); y++) {
        for (let x = 0; x < W; x++) expect(rgba[(y * W + x) * 4 + 3]).toBe(0);
      }
    });

    it(`has zero #FFE845 pixels for ${name}`, () => {
      const { rgba } = renderEngineeringHudFrame(state, W, H);
      let hits = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] > 0 && rgba[i] === 0xff && rgba[i + 1] === 0xe8 && rgba[i + 2] === 0x45) hits++;
      }
      expect(hits).toBe(0);
    });
  }

  it('changes pixels when activeStep or gaugeValue changes', () => {
    const a = sha(renderEngineeringHudFrame(base, W, H).rgba);
    expect(sha(renderEngineeringHudFrame({ ...base, activeStep: 6 }, W, H).rgba)).not.toBe(a);
    expect(sha(renderEngineeringHudFrame({ ...base, gaugeValue: 1200 }, W, H).rgba)).not.toBe(a);
  });

  it('leaves every cell unlit and draws no playhead when activeStep is the -1 sentinel', () => {
    const state: EngineeringHudFrameState = {
      ...base, transportAccentHex: '#1E3F73', activeStep: -1, litSteps: Array.from({ length: 8 }, () => false),
    };
    const unlit = renderEngineeringHudFrame(state, W, H);
    const amberHits = (rgba: Uint8Array): number => {
      let hits = 0;
      for (let y = Math.floor(H * 0.8); y < Math.ceil(H * 0.92); y++) {
        for (let x = 0; x < Math.floor(W * 0.6); x++) {
          const o = (y * W + x) * 4;
          if (rgba[o] === 244 && rgba[o + 1] === 98 && rgba[o + 2] === 35) hits++;
        }
      }
      return hits;
    };
    expect(amberHits(unlit.rgba)).toBe(0);
    expect(sha(renderEngineeringHudFrame({ ...state, activeStep: -9 }, W, H).rgba)).toBe(sha(unlit.rgba));
    const lit = renderEngineeringHudFrame({ ...state, activeStep: 0 }, W, H);
    expect(amberHits(lit.rgba)).toBeGreaterThan(0);
  });

  it('is bit-exact repeatable', () => {
    expect(sha(renderEngineeringHudFrame(base, W, H).rgba)).toBe(sha(renderEngineeringHudFrame(base, W, H).rgba));
  });
});
