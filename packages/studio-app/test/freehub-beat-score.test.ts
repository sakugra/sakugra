import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateScore } from '@sakugra/contracts';
import { FREEHUB_CLICK_FRAMES } from '../../asset-vault/src/p6/mechanismBeatClock.ts';
import {
  FREEHUB_AUDIO, FREEHUB_SCORE_BPM, FREEHUB_SCORE_FRAMES, assertFreehubBeatScore, buildFreehubBeatScore, renderFreehubBeatAudio,
} from '../src/film/freehubBeatScore.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('BICYCLE FREEHUB beat score', () => {
  const score = buildFreehubBeatScore();
  const { result, envelopes } = renderFreehubBeatAudio();

  it('is a valid 120 BPM / 1,200-frame / 20.0 s D dorian sakugra.score/1 on S-A1', () => {
    expect(validateScore(score)).toEqual([]);
    expect(assertFreehubBeatScore(score)).toBe(score);
    expect(score.schema).toBe('sakugra.score/1');
    expect(score.sonic.cartridge).toBe('S-A1');
    expect(score.key).toEqual({ tonicPc: 2, mode: 'dorian' });
    expect(score.clock).toMatchObject({ sampleRate: 48000, fps: 60, totalFrames: 1200 });
    expect(FREEHUB_SCORE_FRAMES).toBe(1200);
    expect(FREEHUB_SCORE_BPM).toBe(120);
    expect(score.tempo[0].spq[0] / score.tempo[0].spq[1]).toBe(24000);
    expect(result.master.l.length).toBe(1200 * 800);
  });

  it('lands the climax at frame 750 (62.5%, bar 6 beat 2) with riser -> vacuum -> 4-layer impact', () => {
    expect(score.brief.climaxTick).toBe(6 * 3840 + 960);
    const pct = 100 * (score.brief.climaxTick / 3840 / 10);
    expect(pct).toBeGreaterThanOrEqual(60);
    expect(pct).toBeLessThanOrEqual(85);
    const [riser, vacuum, impact] = score.song.cues as unknown as Record<string, unknown>[];
    expect([riser.kind, vacuum.kind, impact.kind]).toEqual(['riser', 'vacuum', 'impact']);
    expect(impact.atSample).toBe(750 * 800);
    expect(vacuum).toMatchObject({ endSample: 750 * 800, frames: 8 });
    expect(riser.endSample).toBe(742 * 800);
    expect(riser.samples).toBe(43_200);
    expect(impact.layers).toHaveLength(4);
  });

  it('passes Gate 9 (tier T + tier L) with a valid sight plate', () => {
    expect(result.gate.failures).toEqual([]);
    expect(result.gate.pass).toBe(true);
    expect(result.gate.tierTPass).toBe(true);
    expect(result.gate.tierLPass).toBe(true);
    expect(Array.from(result.gate.plate!.png.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(result.master.wav24.length).toBe(44 + 1200 * 800 * 2 * 3);
  });

  it('seals the receipt against the final WAV and plate', () => {
    const assets = result.receipt.assets as readonly { path: string; sha256: string }[];
    expect(assets.find((a) => a.path === 'master_48k24.wav')?.sha256).toBe(sha(result.master.wav24));
    expect(assets.find((a) => a.path === 'acoustic_sight_plate.png')?.sha256).toBe(sha(result.gate.plate!.png));
  });

  it('emits 1,200-frame envelopes flaring on the click frames and the lock at frame 750', () => {
    for (const id of Object.values(FREEHUB_AUDIO)) expect(envelopes[id].frameRms).toHaveLength(1200);
    const ratchet = envelopes[FREEHUB_AUDIO.ratchet].frameTransient;
    expect(ratchet).toHaveLength(1200);
    for (const f of FREEHUB_CLICK_FRAMES) expect(ratchet[f]).toBe(1);
    const lock = envelopes[FREEHUB_AUDIO.lock].frameTransient;
    expect(lock).toHaveLength(1200);
    expect(lock[750]).toBe(1);
    expect(lock[749]).toBe(0);
    expect(lock[758]).toBe(0);
    expect(envelopes[FREEHUB_AUDIO.ratchet].frameRms[745]).toBe(0); // vacuum dead air
  });

  it('is bit-exact repeatable', () => {
    expect(renderFreehubBeatAudio().result.master.pcmSha256).toBe(result.master.pcmSha256);
  }, 300_000);
}, 300_000);
