/**
 * Pre-change byte pins (Sakugra Music plan, Phase 0 step P0.1).
 *
 * SHA-256 over the raw Float32 PCM bytes (left channel bytes, then right channel bytes) of the existing audio
 * render paths. These pins were taken on untouched code before any music engine work, so any later relocation or
 * purity fix that changes a single sample shows up here. A deliberate change re-pins in the same commit and says so
 * in the commit message.
 */
import { createHash } from 'node:crypto';
import type { FoleyCueSpec } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { composeShowcaseScoreStereo, masterCueList, renderHeroImpactChain, type CartridgeGroup } from '../src/browser.ts';

/** SHA-256 of left Float32 bytes followed by right Float32 bytes. */
export function stereoPcmSha256(left: Float32Array, right: Float32Array): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(left.buffer, left.byteOffset, left.byteLength));
  h.update(new Uint8Array(right.buffer, right.byteOffset, right.byteLength));
  return h.digest('hex');
}

/** Small fixed cue list: two physical-layer foley cues in two spaces, no stem bank, no bed. */
export const MASTER_CUE_FIXTURE: readonly FoleyCueSpec[] = [
  { id: 'pin_whip', kind: 'cloth_whip_fast', startSec: 0.1, gainDb: -6, pan: -0.3 },
  { id: 'pin_braam', kind: 'sub_braam_drop', startSec: 0.6, gainDb: -3, pan: 0.2, space: 'vast_sanctuary' },
];

const SHOWCASE_PINS: Readonly<Record<CartridgeGroup, string>> = {
  A: '2f1930deb58ae265ee918f33bfb1e9fe4433b7fe717cade86294a8df439a2618',
  B: 'f0047a32ab236ad04de5cf8218f8afcc69edeba4113e4348468593d469b964af',
  C: '6d915b653fb23225fa284a047dfd8c2504d354b86775e48baed3713d14e9c506',
  D: '4dbdd7fe194e2ae054a0585d46c1586f1ae5599cf88387f6acc6946889ea6200',
  E: '4c7603c2db630a30c9236bb1b8061b7618da884a2766ce25a236f47609614469',
};
const HERO_IMPACT_DEFAULT_PIN = '8786c012f48d2c40abf58f8fc522642f4afe7906bd9a6d1826a4fe2aa8eabb5e';
const MASTER_CUE_FIXTURE_PIN = '6eef975eb1e69bc56eac32ae66be6cefa50140f44c060b3330f4bd345168f320';

describe('P0.1 pre-change byte pins: sfx-foley render paths', () => {
  for (const group of ['A', 'B', 'C', 'D', 'E'] as const) {
    it(`composeShowcaseScoreStereo group ${group} (defaults) is byte-pinned`, () => {
      const s = composeShowcaseScoreStereo({ group });
      expect(s.left.length).toBe(14 * 48000);
      expect(stereoPcmSha256(s.left, s.right)).toBe(SHOWCASE_PINS[group]);
    });
  }

  it('renderHeroImpactChain() default is byte-pinned', () => {
    const c = renderHeroImpactChain();
    expect(stereoPcmSha256(c.left, c.right)).toBe(HERO_IMPACT_DEFAULT_PIN);
  });

  it('masterCueList on the two-cue fixture is byte-pinned', () => {
    const m = masterCueList({ cues: MASTER_CUE_FIXTURE, durationSec: 2 });
    expect(m.left.length).toBe(2 * 48000);
    expect(stereoPcmSha256(m.left, m.right)).toBe(MASTER_CUE_FIXTURE_PIN);
  });
});
