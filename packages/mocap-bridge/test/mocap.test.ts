import { describe, expect, it } from 'vitest';
import { MotionClip, validate } from '@sakugra/contracts';
import { WALK_BONES, denseToClip, pickKeysUniform, synthWalkDense } from '../src/index.ts';

describe('synthetic dense walk -> key clip (tracer scope)', () => {
  const dense = synthWalkDense(600);
  const n = dense.period_ms / dense.tick_ms;

  it('is periodic and left/right are half a period apart', () => {
    expect(n).toBe(120);
    for (const ch of Object.keys(dense.channels)) expect(dense.channels[ch].length).toBe(n);
    for (let i = 0; i < n; i++) {
      expect(dense.channels.hip_l[i]).toBeCloseTo(dense.channels.hip_r[(i + n / 2) % n], 12);
      expect(dense.channels.knee_l[i]).toBeCloseTo(dense.channels.knee_r[(i + n / 2) % n], 12);
    }
    // arms counter-swing the legs
    const dot = dense.channels.hip_l.reduce((s, v, i) => s + v * dense.channels.shoulder_l[i], 0);
    expect(dot).toBeLessThan(0);
  });

  it('picks evenly spaced key ticks', () => {
    expect(pickKeysUniform(dense, 4)).toEqual([0, 30, 60, 90]);
    expect(pickKeysUniform(dense, 8)).toEqual([0, 15, 30, 45, 60, 75, 90, 105]);
  });

  it('builds a valid 4-key cyclic MotionClip with planted contacts and non-negative root height', () => {
    const clip = denseToClip(dense, pickKeysUniform(dense, 4), { id: 'walk', cell: [96, 96], metres_per_texel: 0.026, nominal_velocity: [0, 0, 1.2], leg: { upper: 0.46, lower: 0.46, hip_height: 0.92 } });
    expect(validate(MotionClip, clip)).toEqual([]);
    expect(clip.periodic).toBe(true);
    expect(clip.period_ms).toBe(600);
    expect(clip.bones).toEqual(WALK_BONES);
    expect(clip.keys.map((k) => k.t_ms)).toEqual([0, 150, 300, 450]);
    for (const k of clip.keys) expect(k.flags.contact_l || k.flags.contact_r).toBe(true);
    expect(clip.keys.some((k) => k.flags.contact_l && !k.flags.contact_r)).toBe(true);
    expect(clip.keys.some((k) => k.flags.contact_r && !k.flags.contact_l)).toBe(true);
    // the root only ever drops below the standing hip height (bent legs), never lifts off
    for (const k of clip.keys) expect(k.root_texels[1]).toBeLessThanOrEqual(1e-9);
    // quaternion keys stay on one hemisphere so the spline never takes the long way round
    for (let b = 0; b < clip.bones.length; b++) {
      for (let i = 1; i < clip.keys.length; i++) {
        const a = clip.keys[i - 1].rot[b], q = clip.keys[i].rot[b];
        expect(a[0] * q[0] + a[1] * q[1] + a[2] * q[2] + a[3] * q[3]).toBeGreaterThan(0);
      }
    }
  });
});
