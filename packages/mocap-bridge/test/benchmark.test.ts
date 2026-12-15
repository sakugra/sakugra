import { describe, expect, it } from 'vitest';
import { sha256Hex, type Vec3 } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import {
  BENCHMARK_CASES, benchmarkCapture, captureLandmarks, chooseCycle, chooseGaitCycle, conditionLandmarks, deriveClip, detectContacts, findRuns, formatBenchmark, resampleLandmarks, runBenchmark, runBenchmarkCase, runPipeline,
  solveRig, synthSlashTruth, synthWalkTruth, type BenchmarkRow, type ContactOptions,
} from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.benchmark.json');
const rows = runBenchmark();
const row = (id: string): BenchmarkRow => rows.find((r) => r.id === id)!;

/** Stages 2 and 3 of a benchmark case, then contacts with the given options. */
function contactsOf(id: string, o: Partial<ContactOptions> = {}) {
  const { truth, options, filter } = benchmarkCapture(BENCHMARK_CASES.find((c) => c.id === id)!);
  const s = solveRig(resampleLandmarks(conditionLandmarks(captureLandmarks(truth, options), filter).dense, 5), truth.skeleton);
  const contacts = detectContacts(s.info, s.limbs, s.track, { root_depth_axis: s.diagnostics.depth_axis, ...o });
  return { ...s, contacts };
}

describe('robustness benchmark (synthetic truth): correlated noise, limb swaps, dropout', () => {
  it('runs every case to a valid clip with planted feet that do not slide', () => {
    expect(rows.map((r) => r.id)).toEqual(BENCHMARK_CASES.map((c) => c.id));
    for (const r of rows) {
      expect(r.clip_error, r.id).toBeNull();
      expect(r.clip_valid, r.id).toBe(true);
      expect(r.slide_after_m, r.id).toBeLessThan(1e-9);
      expect(r.keys, r.id).toBeGreaterThanOrEqual(4);
      expect(r.keys, r.id).toBeLessThanOrEqual(8);
      expect(r.min_change_texels, r.id).toBeGreaterThanOrEqual(12);
    }
  });

  it('clean captures: the floor every other row is read against', () => {
    for (const id of ['walk.clean', 'slash.clean']) {
      expect(row(id).limb_mean_deg, id).toBeLessThan(1);
      expect(row(id).limb_p95_deg, id).toBeLessThan(3);
      expect(row(id).trunk_mean_deg, id).toBeLessThan(1.5);
    }
    expect(row('walk.clean').contact_agreement).toBeGreaterThan(0.9);
    expect(row('slash.clean').contact_agreement).toBe(1);
    expect(row('walk.clean').period_ms).toBe(600);
    expect(row('slash.clean').period_ms).toBe(905);
  });

  it('white and correlated noise: error grows with the noise and stays bounded; the loop period and the contacts hold', () => {
    for (const m of ['walk', 'slash']) {
      const clean = row(`${m}.clean`), white = row(`${m}.white`), corr = row(`${m}.correlated`);
      expect(white.limb_mean_deg, m).toBeGreaterThan(clean.limb_mean_deg);
      expect(white.limb_mean_deg, m).toBeLessThan(3);
      expect(white.limb_p95_deg, m).toBeLessThan(6);
      expect(corr.limb_mean_deg, m).toBeGreaterThan(white.limb_mean_deg); // slow drift passes the low-pass; white jitter mostly does not
      expect(corr.limb_mean_deg, m).toBeLessThan(6.5);
      expect(corr.limb_p95_deg, m).toBeLessThan(13);
      expect(corr.trunk_mean_deg, m).toBeLessThan(6.5);
      for (const r of [white, corr]) {
        expect(r.period_ms, r.id).toBe(clean.period_ms);
        expect(r.contact_agreement, r.id).toBeGreaterThan(m === 'walk' ? 0.9 : 0.95);
      }
    }
  });

  it('limb swaps: every exchanged frame is put back, and the result is the clean one', () => {
    for (const m of ['walk', 'slash']) {
      const clean = row(`${m}.clean`), sw = row(`${m}.swaps`);
      expect(sw.swap_frames_injected, m).toBeGreaterThan(8);
      expect(sw.swap_frames_left, m).toBe(0);
      expect({ ...sw, id: '', swap_frames_injected: 0 }).toEqual({ ...clean, id: '' });
    }
    // negative control: without the repair the same capture is visibly broken
    const off = row('walk.swaps.no_repair');
    expect(off.swap_frames_left).toBe(off.swap_frames_injected);
    expect(off.limb_max_deg).toBeGreaterThan(45);
    expect(off.limb_p95_deg).toBeGreaterThan(4 * row('walk.swaps').limb_p95_deg);
    expect(off.contact_agreement).toBeLessThan(0.85);
    expect(off.period_ms).not.toBe(600);
  });

  it('dropout: every unreliable sample is bridged and the cost is small', () => {
    for (const m of ['walk', 'slash']) {
      const r = row(`${m}.dropout`);
      expect(r.samples_dropped, m).toBeGreaterThan(40);
      expect(r.samples_bridged, m).toBe(r.samples_dropped);
      expect(r.limb_mean_deg, m).toBeLessThan(2);
      expect(r.limb_p95_deg, m).toBeLessThan(5);
      expect(r.period_ms, m).toBe(row(`${m}.clean`).period_ms);
      expect(r.contact_agreement, m).toBeGreaterThan(m === 'walk' ? 0.9 : 0.95);
    }
  });

  it('everything at once: still a 600 ms loop, planted feet and bounded error', () => {
    for (const m of ['walk', 'slash']) {
      const r = row(`${m}.combined`);
      expect(r.swap_frames_injected, m).toBeGreaterThan(8);
      expect(r.swap_frames_left, m).toBe(0);
      expect(r.samples_bridged, m).toBe(r.samples_dropped);
      expect(r.limb_mean_deg, m).toBeLessThan(6);
      expect(r.limb_p95_deg, m).toBeLessThan(12);
      expect(r.period_ms, m).toBe(row(`${m}.clean`).period_ms);
      expect(r.contact_agreement, m).toBeGreaterThan(m === 'walk' ? 0.9 : 0.95);
    }
  });

  it('is deterministic and pinned: the table in STATE.md is this run', () => {
    expect(runBenchmarkCase(BENCHMARK_CASES[6])).toEqual(row('walk.combined'));
    const table = formatBenchmark(rows);
    expect(table.split('\n')).toHaveLength(rows.length + 3);
    golden('benchmark.rows', sha256Hex(new TextEncoder().encode(JSON.stringify(rows))));
  });
});

describe('contact rules the benchmark asked for', () => {
  it('speed over a longer baseline: jitter moves a planted foot fast but nowhere', () => {
    const count = (c: ReturnType<typeof contactsOf>['contacts']): number => (c.contact[0].reduce((a, b) => a + b, 0) + c.contact[1].reduce((a, b) => a + b, 0)) / (2 * c.contact[0].length);
    const withWindow = contactsOf('slash.white', { replant_m: 0 });
    const without = contactsOf('slash.white', { replant_m: 0, speed_window_ms: 0 });
    expect(count(withWindow.contacts)).toBeGreaterThan(0.95); // truth: both feet down throughout
    expect(count(without.contacts)).toBeLessThan(0.7);
    // a clean walk reads the same either way: real strikes and lift-offs show in the instantaneous speed
    const a = contactsOf('walk.clean'), b = contactsOf('walk.clean', { speed_window_ms: 0 });
    expect(Array.from(a.contacts.contact[0])).toEqual(Array.from(b.contacts.contact[0]));
    expect(Array.from(a.contacts.contact[1])).toEqual(Array.from(b.contacts.contact[1]));
  });

  it('a low foot that comes down where it was has not stepped; a real step is left alone', () => {
    const on = contactsOf('slash.combined'), off = contactsOf('slash.combined', { replant_m: 0 });
    expect(on.contacts.replant_merges).toBeGreaterThan(0);
    expect(off.contacts.replant_merges).toBe(0);
    expect(findRuns(off.contacts.contact[0], false).length + findRuns(off.contacts.contact[1], false).length).toBeGreaterThan(2);
    expect(findRuns(on.contacts.contact[0], false)).toEqual([{ start: 0, len: on.track.n }]);
    expect(findRuns(on.contacts.contact[1], false)).toEqual([{ start: 0, len: on.track.n }]);
    // the walk: every gap between stances is a real swing (the foot rises and lands a step away)
    const walk = contactsOf('walk.clean');
    expect(walk.contacts.replant_merges).toBe(0);
    expect(walk.contacts.strikes[0].length).toBeGreaterThanOrEqual(3);
    // negative: with an absurd radius even real steps would be merged, which is why the radius is small
    const absurd = contactsOf('walk.clean', { replant_m: 5, height_off_m: 1, height_on_m: 0.9 });
    expect(absurd.contacts.replant_merges).toBeGreaterThan(0);
  });

  it('a gait cycle carries no smear, however fast noise swings a long weapon', () => {
    const truth = synthWalkTruth({ armed: true });
    const noise = { seed: 7, white_px: 2, corr_px: 2, world_m: 0.01, dropout_rate: 0.004, dropout_frames: 3, swap_rate: 0.01, swap_frames: 3 };
    const weapon = { bone: 'RightHand', tip: [0, 1.1, 0] as Vec3 };
    const r = runPipeline(captureLandmarks(truth, { duration_ms: 2400, view_yaw_deg: 45, noise }), truth.skeleton, { id: 'walk_noisy', weapon });
    expect(r.keys.symmetric).toBe(true);
    expect(r.keys.peak_speed).toBeGreaterThan(6); // over the smear threshold, by noise alone
    expect(r.clip.keys.some((k) => k.flags.smear || k.flags.hit)).toBe(false);
    expect(r.keys.keys.some((k) => k.reason === 'smear')).toBe(false);
    // the rule can be switched off, and then the tip's noise peak is pinned and flagged
    const allowed = deriveClip(r.cache, { ...r.options, keys: { smear_in_gait: true } });
    expect(allowed.clip.keys.filter((k) => k.flags.smear)).toHaveLength(1);
    // a one-shot strike is flagged as before
    const slash = synthSlashTruth();
    const s = runPipeline(captureLandmarks(slash, { duration_ms: 900, fps: 60 }), slash.skeleton, { id: 'slash', cell: [160, 160], filter: { cutoff_hz: 12 }, weapon: { bone: 'RightHand', tip: [0, 0.75, 0] } });
    expect(s.clip.keys.filter((k) => k.flags.smear)).toHaveLength(1);
  });

  it('the gait cycle: period refined on the whole capture, and only a real gait is looped', () => {
    const noisy = contactsOf('walk.dropout');
    const byStrikes = chooseCycle(noisy.contacts, noisy.track.n)!;
    const refined = chooseGaitCycle(noisy.info, noisy.limbs, noisy.track, noisy.contacts)!;
    expect(byStrikes.n).not.toBe(120); // one late strike makes the strike-to-strike cycle short or long
    expect(refined.n).toBe(120); // truth: 600 ms
    expect(noisy.contacts.strikes[refined.foot]).toContain(refined.start);
    const clean = contactsOf('walk.clean');
    expect(chooseGaitCycle(clean.info, clean.limbs, clean.track, clean.contacts)).toMatchObject({ n: 120, strike_period_ticks: 120 });
    // not a gait: a standing slash whose noise looks like a slow drift
    const slash = contactsOf('slash.correlated', { replant_m: 0, speed_window_ms: 0 });
    expect(slash.contacts.strikes[0].length + slash.contacts.strikes[1].length).toBeGreaterThan(2);
    expect(chooseGaitCycle(slash.info, slash.limbs, slash.track, slash.contacts)).toBeNull();
    // not a gait by the caller's own bar
    expect(chooseGaitCycle(clean.info, clean.limbs, clean.track, clean.contacts, { min_speed: 2 })).toBeNull();
    expect(chooseGaitCycle(clean.info, clean.limbs, clean.track, clean.contacts, { min_period_ms: 900 })).toBeNull();
  });
});
