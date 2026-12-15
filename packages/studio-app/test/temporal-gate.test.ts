import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { encodeDualOutput } from '../src/encode/dualOutput.ts';
import { analyzeLumaFrames, mapCutFrames, runTemporalGate, TEMPORAL_GATE_HEIGHT, TEMPORAL_GATE_WIDTH } from '../src/film/temporalGate.ts';

const SIZE = 64;
const flat = (v: number, n = 64) => new Uint8Array(n).fill(v);
const seq = (levels: number[]) => levels.map((v) => flat(v));

describe('temporal gate (pure luma)', () => {
  it('fails a synthetic one-frame flash', () => {
    const levels = Array.from({ length: 20 }, (_, i) => (i === 9 ? 230 : 40));
    const r = analyzeLumaFrames(seq(levels));
    expect(r.pass).toBe(false);
    expect(r.maxDiff).toBeGreaterThan(100);
    expect([9, 10]).toContain(r.worstFrame);
    expect(r.worstFlickerFrame).toBeGreaterThanOrEqual(8);
    expect(r.cutsExempt).toEqual([]);
  });

  it('catches a sub-threshold-step flash through the second difference', () => {
    const levels = Array.from({ length: 20 }, (_, i) => (i === 9 ? 40 + 15 : 40));
    const r = analyzeLumaFrames(seq(levels), [], { maxDiff: 16, maxFlicker: 20 });
    expect(r.maxDiff).toBeLessThanOrEqual(16);
    expect(r.maxFlicker).toBeCloseTo(30, 1);
    expect(r.pass).toBe(false);
    expect(r.worstFlickerFrame).toBe(9);
  });

  it('passes a declared hard cut and exempts exactly that frame', () => {
    const levels = Array.from({ length: 20 }, (_, i) => (i < 10 ? 40 : 200));
    const r = analyzeLumaFrames(seq(levels), [10]);
    expect(r).toMatchObject({ pass: true, maxDiff: 0, maxFlicker: 0, cutsExempt: [10] });
    expect(analyzeLumaFrames(seq(levels)).pass).toBe(false);
  });

  it('does not exempt an off-by-one cut declaration', () => {
    const levels = Array.from({ length: 20 }, (_, i) => (i < 10 ? 40 : 200));
    expect(analyzeLumaFrames(seq(levels), [12]).pass).toBe(false);
  });

  it('passes a smooth ramp', () => {
    expect(analyzeLumaFrames(seq(Array.from({ length: 30 }, (_, i) => 20 + i * 4))).pass).toBe(true);
  });

  it('maps 60 fps timeline cuts onto a 30 fps decode', () => {
    expect(mapCutFrames([120, 121], 30)).toEqual([60]);
    expect(mapCutFrames([120], 60)).toEqual([120]);
  });
});

describe('temporal gate (decoded MP4)', () => {
  const ffmpeg = resolveFfmpegPath();
  const dir = mkdtempSync(join(tmpdir(), 'temporal-gate-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function bake(name: string, levels: number[]) {
    const archivePath = join(dir, `${name}.mp4`);
    await encodeDualOutput({
      ffmpeg: ffmpeg!, width: SIZE, height: SIZE, fps: 60, archivePath, mobilePath: join(dir, `${name}.mobile.mp4`),
      durationSec: levels.length / 60,
      async writeFrames(sink) {
        for (const v of levels) {
          const rgba = new Uint8Array(SIZE * SIZE * 4).fill(v);
          for (let p = 3; p < rgba.length; p += 4) rgba[p] = 255;
          await sink.write(rgba);
        }
      },
    });
    return archivePath;
  }

  it.skipIf(!ffmpeg)('decodes at 270x480 and fails a flash but passes the same clip with a declared cut', async () => {
    expect(TEMPORAL_GATE_WIDTH * TEMPORAL_GATE_HEIGHT).toBe(129_600);
    const flash = await bake('flash', Array.from({ length: 24 }, (_, i) => (i === 11 ? 235 : 40)));
    const bad = await runTemporalGate({ ffmpeg: ffmpeg!, mp4Path: flash });
    expect(bad.pass).toBe(false);

    const cut = await bake('cut', Array.from({ length: 24 }, (_, i) => (i < 12 ? 40 : 200)));
    expect((await runTemporalGate({ ffmpeg: ffmpeg!, mp4Path: cut })).pass).toBe(false);
    const ok = await runTemporalGate({ ffmpeg: ffmpeg!, mp4Path: cut, cutTimelineFrames: [12] });
    expect(ok.pass).toBe(true);
    expect(ok.cutsExempt).toContain(12);
  }, 60_000);
});
