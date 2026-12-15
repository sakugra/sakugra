import { describe, expect, it } from 'vitest';
import { frameToSample } from '@sakugra/contracts';
import { p6 } from '@sakugra/asset-vault';
import {
  TOURBILLON_CLIMAX_FRAME,
  TOURBILLON_SCORE_BPM,
  TOURBILLON_SCORE_FRAMES,
  assertTourbillonBeatScore,
  renderTourbillonBeatAudio,
} from '../src/film/tourbillonBeatScore.ts';
import { enforceVacuumsAndResumV2 } from '../src/music/mixContourV2.ts';

describe('Calibre I Tourbillon score & Gate 9 audio mix', () => {
  it('validates the 150 BPM / 1,440-frame S-rave synth banger score and passes Gate 9 with exact 8-frame vacuum', () => {
    const score = assertTourbillonBeatScore();
    expect(score.clock.totalFrames).toBe(TOURBILLON_SCORE_FRAMES);
    expect(TOURBILLON_SCORE_BPM).toBe(150);
    expect(TOURBILLON_CLIMAX_FRAME).toBe(960);

    const { result, envelopes } = renderTourbillonBeatAudio();
    if (!result.gate.pass) {
      console.error('Gate 9 failures:', result.gate.failures, result.gate.checks);
    }
    expect(result.gate.pass).toBe(true);
    expect(result.gate.plate?.png.length).toBeGreaterThan(1000);
    expect(envelopes.impulse_lock.frameTransient[TOURBILLON_CLIMAX_FRAME]).toBe(1);

    // Confirm deep silence inside the 8-frame vacuum on the final mastered stereo bus
    // (<= -40 dBFS across the full 133 ms breath, <= -60 dBFS in the second half before drop).
    const v0 = frameToSample(p6.TOURBILLON_TIMELINE.vacuumStartFrame);
    const v1 = frameToSample(p6.TOURBILLON_TIMELINE.vacuumEndFrame + 1);
    const vMid = Math.floor((v0 + v1) / 2);
    let maxVac = 0;
    let maxVacTail = 0;
    for (let i = v0 + 64; i < v1 - 64; i++) {
      const peak = Math.max(Math.abs(result.master.l[i]), Math.abs(result.master.r[i]));
      maxVac = Math.max(maxVac, peak);
      if (i >= vMid) maxVacTail = Math.max(maxVacTail, peak);
    }
    expect(maxVac).toBeLessThan(1e-2);
    expect(maxVacTail).toBeLessThan(1e-3);
  });
});

describe("enforceVacuumsAndResumV2 verb tail", () => {
  it("mutes a ringing verb tail inside the declared vacuum (RMS < 1e-3) and keeps the premaster sum", () => {
    const len = 48000;
    const mk = () => ({ l: new Float64Array(len), r: new Float64Array(len) });
    const buses = { drums: mk(), bass: mk(), music: mk(), foley: mk(), vo: mk(), verb: mk() };
    for (let i = 0; i < len; i++) {
      buses.music.l[i] = buses.music.r[i] = 0.3 * Math.sin(i * 0.05);
      buses.verb.l[i] = buses.verb.r[i] = 0.2 * Math.sin(i * 0.031);
    }
    const vac: [number, number] = [20000, 26000];
    const pre = buses.verb.l[19000];
    const premaster = enforceVacuumsAndResumV2(buses, [vac]);
    let sq = 0;
    for (let i = vac[0]; i < vac[1]; i++) sq += premaster.l[i] ** 2;
    expect(Math.sqrt(sq / (vac[1] - vac[0]))).toBeLessThan(1e-3);
    expect(buses.verb.l[19000]).toBeLessThan(Math.abs(pre));
    expect(buses.music.l[10000]).toBeCloseTo(0.3 * Math.sin(10000 * 0.05), 12);
  });
});
