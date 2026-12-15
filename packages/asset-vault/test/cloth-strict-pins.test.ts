import { describe, expect, it } from 'vitest';
import { buildWorld, type PinPenetration } from '@sakugra/cloth-sim';
import { poseTrack, presetScale } from '@sakugra/rig-core';
import { p2 } from '../src/index.ts';

// 2A.2: every hard pin of the shinobi wardrobe starts outside every body capsule (radius + margin)
// in all 9 combat/movement states, so `strictPins: true` builds without throwing.
describe('P2 shinobi cloth pins clear every body capsule', () => {
  const { preset } = p2.shinobiRig();
  const scale = presetScale(preset);

  for (const state of p2.STATE_IDS) {
    it(`${state}: 0 pin penetrations at t=0 (strictPins passes) and 0 trunk penetrations over every tick`, () => {
      const ev = p2.evalState(state, preset);
      const track = poseTrack(preset, ev.clip);
      const pieces = p2.shinobiWardrobe(preset, scale, ev.wind);
      const seen: PinPenetration[] = [];
      expect(() => buildWorld(pieces, track, preset.metres_per_texel, { strictPins: true, onPinPenetration: (w) => seen.push(w) })).not.toThrow();
      expect(seen).toEqual([]);
      // Arms legitimately sweep past the neck mid-combo; the trunk (pelvis..head) never may.
      const all = buildWorld(pieces, track, preset.metres_per_texel, { checkAllTicks: true }).pinPenetrations;
      expect(all.filter((w) => !/Arm|Leg/.test(w.capsuleBone))).toEqual([]);
    });
  }

  it('keeps the diagonal pin layout and the twin gap', () => {
    for (const p of p2.pinTable(p2.shinobiWardrobe(preset, scale, p2.STATE_TABLE.idle_breath.wind))) {
      expect(Math.abs(p.pins[0][1] - p.pins[1][1])).toBeGreaterThan(1e-4);
      expect(p.pins.flat().every(Number.isFinite)).toBe(true);
    }
  });
});
