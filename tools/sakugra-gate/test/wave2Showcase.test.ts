/** Wave 2 cross-slice gate: the Law S5 showcase score of every cartridge group A-E clears Gate 9 Acoustic Sight. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '@sakugra/contracts';
import { composeShowcaseScoreStereo, type CartridgeGroup } from '../../../packages/sfx-foley/src/browser.ts';
import { HAS_FFMPEG, ffmpegR128 } from '../../../packages/sfx-foley/test/audioMetrics.ts';
import { ACOUSTIC_SIGHT_SIZE, measureAcousticSight, renderAcousticSightPlate } from '../src/acousticSight.ts';

const OUT = join(import.meta.dirname, '../../../.tools/tmp');
const runs: [CartridgeGroup, number][] = [['A', 12], ['B', 16], ['C', 13], ['D', 14], ['E', 15]];

describe('Wave 2: composeShowcaseScoreStereo x Gate 9 Acoustic Sight', () => {
  // < 60 s clips: EBU R128 LRA is advisory (Wave M1c), so 8 hard checks + LRA as a passing advisory
  it.each(runs)('group %s, %s s: 8/8 hard checks, 0 warnings, -14 LUFS, <= -1 dBTP', (group, sec) => {
    const s = composeShowcaseScoreStereo({ group, durationSec: sec });
    const m = measureAcousticSight({ left: s.left, right: s.right, sampleRate: s.sampleRate });
    expect(m.checks.filter((c) => c.hard && c.ok).length).toBe(8);
    expect(m.checks.find((c) => c.id === 'dynamics.lra_lu')?.hard).toBe(false);
    expect(m.checks.filter((c) => !c.ok).map((c) => `${c.id}=${c.value}`)).toEqual([]); // 0 failures, 0 warnings
    expect(m.vacuumCount).toBeGreaterThanOrEqual(1);
    expect(m.vacuums.some((v) => Math.abs(v.hitSec - s.climaxSec) < 0.03)).toBe(true); // the vacuum is the hero hit's
    if (HAS_FFMPEG) {
      const r = ffmpegR128(s.wavBytes);
      expect(Math.abs(r.I + 14)).toBeLessThanOrEqual(0.15);
      expect(r.TP).toBeLessThanOrEqual(-1.0);
    }
  }, 60000);

  it('writes the showcase master WAV and its 1600x1120 acoustic sight plate', () => {
    const s = composeShowcaseScoreStereo();
    const plate = renderAcousticSightPlate({ left: s.left, right: s.right, sampleRate: s.sampleRate }, { title: `WAVE 2 SHOWCASE GROUP ${s.group}` });
    expect(plate.report.pass).toBe(true);
    expect(plate.report.checks.every((c) => c.ok)).toBe(true);
    const img = decodePng(plate.png);
    expect([img.width, img.height]).toEqual([ACOUSTIC_SIGHT_SIZE.width, ACOUSTIC_SIGHT_SIZE.height]);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'wave2_showcase_master.wav'), s.wavBytes);
    writeFileSync(join(OUT, 'wave2_showcase_acoustic_sight_plate.png'), plate.png);
  }, 60000);
});
