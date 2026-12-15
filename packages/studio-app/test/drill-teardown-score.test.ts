import { describe, expect, it } from 'vitest';
import { validateScore } from '@sakugra/contracts';
import { DRILL_CHUCK_CLICK_FRAMES, DRILL_CLUTCH_CLICK_FRAMES } from '../../asset-vault/src/p6/cordlessDrillKinematics.ts';
import {
  DRILL_AUDIO, DRILL_SCORE_BPM, DRILL_SCORE_FRAMES, assertDrillTeardownScore, buildDrillTeardownScore, renderDrillTeardownAudio,
} from '../src/film/drillTeardownScore.ts';

describe('CORDLESS DRILL TEARDOWN score', () => {
  const score = buildDrillTeardownScore();
  const rendered = renderDrillTeardownAudio();
  const { result, envelopes } = rendered;

  it('is a valid 48 kHz / 60 fps / 1,200-frame / 120 BPM score of exactly 20.0 s', () => {
    expect(validateScore(score)).toEqual([]);
    expect(assertDrillTeardownScore(score)).toBe(score);
    expect(score.clock).toMatchObject({ sampleRate: 48000, fps: 60, totalFrames: 1200 });
    expect(score.clock.totalFrames).toBe(DRILL_SCORE_FRAMES);
    expect(DRILL_SCORE_BPM).toBe(120);
    expect(score.tempo[0].spq[0] / score.tempo[0].spq[1]).toBe(24000); // samples per quarter at 120 BPM
    expect(result.master.l.length).toBe(1200 * 800);
  });

  it('puts the climax at frame 750 (12.5 s = 62.5%, bar 6 beat 2) inside the 60..85% window with the S2 chain', () => {
    expect(score.brief.climaxTick).toBe(6 * 3840 + 960);
    const pct = 100 * (score.brief.climaxTick / 3840 / 10);
    expect(pct).toBeGreaterThanOrEqual(60);
    expect(pct).toBeLessThanOrEqual(85);
    const cues = score.song.cues as unknown as Record<string, unknown>[];
    expect(cues.map((c) => c.kind)).toEqual(['riser', 'vacuum', 'impact']);
    const [riser, vacuum, impact] = cues;
    expect(impact.atSample).toBe(750 * 800);
    expect(vacuum).toMatchObject({ endSample: 750 * 800, frames: 8 });
    expect(riser.samples).toBe(43_200);
    expect(riser.endSample).toBe(742 * 800);
    expect(impact.layers).toHaveLength(4);
  });

  it('passes Gate 9 with a valid Acoustic Sight plate and a valid WAV24 master', () => {
    expect(result.gate.pass).toBe(true);
    expect(result.gate.failures).toEqual([]);
    const png = result.gate.plate?.png;
    expect(png && png.length > 1000).toBe(true);
    expect(Array.from(png!.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const wav = result.master.wav24;
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(wav.length).toBe(44 + 1200 * 800 * 2 * 3);
  });

  it('emits 1,200-frame envelopes with clutch peaks on the click frames and a 5-frame decay', () => {
    for (const id of Object.values(DRILL_AUDIO)) expect(envelopes[id].frameRms).toHaveLength(1200);
    const t = envelopes[DRILL_AUDIO.clutch].frameTransient;
    expect(t).toHaveLength(1200);
    for (const f of DRILL_CLUTCH_CLICK_FRAMES) expect(t[f]).toBe(1);
    expect(t[751]).toBeCloseTo(0.8, 6);
    expect(t[755]).toBe(0);
    expect(t[300]).toBe(0);
    const rms = envelopes[DRILL_AUDIO.clutch].frameRms;
    for (const f of DRILL_CHUCK_CLICK_FRAMES) expect(rms[f]).toBe(0);
    for (const f of DRILL_CLUTCH_CLICK_FRAMES) expect(rms[f]).toBeGreaterThan(0.1);
    const motor = envelopes[DRILL_AUDIO.motor].frameRms;
    expect(motor[30]).toBeGreaterThan(motor[800]);
  });

  it('is bit-exact repeatable', () => {
    expect(renderDrillTeardownAudio().result.master.pcmSha256).toBe(result.master.pcmSha256);
  }, 300_000);
}, 300_000);
