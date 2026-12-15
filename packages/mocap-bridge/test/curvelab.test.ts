import { describe, expect, it } from 'vitest';
import { MotionClip, sha256Hex, validate, type Vec3 } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { capsuleManPreset, poseTrack } from '../../rig-core/src/index.ts';
import { applyKeyOverrides, captureLandmarks, deriveClip, runPipeline, synthSlashTruth, synthWalkTruth, type KeyOverride, type PipelineResult } from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.curvelab.json');
const hash = (r: PipelineResult): string => sha256Hex(new TextEncoder().encode(JSON.stringify(r.clip)));
const ticks = (r: PipelineResult): number[] => r.clip.keys.map((k) => k.t_ms / 5);
const durations = (r: PipelineResult): number[] => r.clip.keys.map((k) => k.rel_duration);

const preset = capsuleManPreset();
const walkTruth = synthWalkTruth({ armed: true });
const walk = runPipeline(captureLandmarks(walkTruth, { duration_ms: 2400, view_yaw_deg: 45 }), preset.skeleton, { id: 'walk', rest_pose: preset.rest_pose });
const slashTruth = synthSlashTruth();
const weapon = { bone: 'RightHand', tip: [0, 0.75, 0] as Vec3 };
const slash = runPipeline(captureLandmarks(slashTruth, { duration_ms: 900, fps: 60 }), slashTruth.skeleton, { id: 'slash', cell: [160, 160], filter: { cutoff_hz: 12 }, cartoon: { sigma_ms: 50 }, weapon });
const walkBytes = JSON.stringify(walk.clip), slashBytes = JSON.stringify(slash.clip);

describe('Curve Lab overrides: pin, move, retime, then re-derive', () => {
  it('no overrides gives the clip back byte for byte, and never touches stages 1 to 5', () => {
    const again = applyKeyOverrides(slash, []);
    expect(JSON.stringify(again.clip)).toBe(slashBytes);
    expect(again.cache).toBe(slash.cache);
    expect(again.diagnostics).toBe(slash.diagnostics);
    expect(again.options.overrides).toEqual([]);
  });

  it('pin: a key at the tick asked for, the other keys picked again around it', () => {
    const before = ticks(slash);
    const tick = 100;
    expect(before).not.toContain(tick);
    const r = applyKeyOverrides(slash, [{ kind: 'pin', tick }]);
    expect(validate(MotionClip, r.clip, 'clip')).toEqual([]);
    expect(ticks(r)).toContain(tick);
    const k = r.keys.keys.find((x) => x.tick === tick)!;
    expect(k).toMatchObject({ pinned: true, reason: 'override' });
    // the pin outranks the automatic pin it crowds out, and says so
    expect(r.keys.dropped_pins).toEqual([{ tick: 98, reason: 'follow_through' }]);
    // the capture's fixed points stay: first, last, the smear and its hit
    expect(ticks(r)[0]).toBe(0);
    expect(ticks(r)[ticks(r).length - 1]).toBe(before[before.length - 1]);
    expect(r.clip.keys.filter((x) => x.flags.smear)).toHaveLength(1);
    expect(r.clip.keys.filter((x) => x.flags.hit)).toHaveLength(1);
    expect(r.keys.min_change).toBeGreaterThanOrEqual(12);
    // integer timing still covers the whole one-shot
    expect(r.build.timing.display_ms).toBeGreaterThan(0);
    for (const key of r.clip.keys) expect(Number.isInteger(key.rel_duration) && key.rel_duration >= 1).toBe(true);
    // the rig can pose it
    expect(poseTrack({ ...preset, skeleton: slashTruth.skeleton, rest_pose: {} }, r.clip).n_ticks).toBeGreaterThan(0);
    golden('slash.pin100', hash(r));
  });

  it('pin on a mirrored gait pins the partner half a cycle away too', () => {
    const r = applyKeyOverrides(walk, [{ kind: 'pin', tick: 33 }]);
    expect(validate(MotionClip, r.clip, 'clip')).toEqual([]);
    expect(r.keys.symmetric).toBe(true);
    const t = ticks(r);
    expect(t).toContain(33);
    expect(t).toContain(33 + 60);
    const K = t.length;
    for (let k = 0; k < K / 2; k++) {
      expect(t[k + K / 2] - t[k]).toBe(60);
      expect(durations(r)[k + K / 2]).toBe(durations(r)[k]);
    }
    expect(durations(r).reduce((a, b) => a + b, 0) * Math.round(1000 / r.clip.fps)).toBe(600);
    golden('walk.pin33', hash(r));
  });

  it('move: the named key goes where it is put and nothing else moves', () => {
    const before = ticks(slash);
    const r = applyKeyOverrides(slash, [{ kind: 'move', key: 2, to_tick: before[2] + 3 }]);
    expect(validate(MotionClip, r.clip, 'clip')).toEqual([]);
    expect(ticks(r)).toEqual(before.map((t, k) => (k === 2 ? t + 3 : t)));
    // the other keys are the same poses, bit for bit
    for (let k = 0; k < before.length; k++) {
      if (k === 2) expect(r.clip.keys[k].rot).not.toEqual(slash.clip.keys[k].rot);
      else {
        expect(r.clip.keys[k].rot).toEqual(slash.clip.keys[k].rot);
        expect(r.clip.keys[k].root_texels).toEqual(slash.clip.keys[k].root_texels);
      }
    }
    // it stays what it was (the anticipation, with a hold longer than captured) and is marked as moved by hand
    expect(r.keys.keys[2]).toMatchObject({ reason: 'anticipation', pinned: true, moved: true });
    expect(r.clip.keys[2].rel_duration * Math.round(1000 / r.clip.fps)).toBeGreaterThan(r.build.timing.captured_ms[2]);
    expect(slash.keys.keys[2].moved).toBeUndefined();
    golden('slash.move2', hash(r));
  });

  it('move on a mirrored gait takes the partner along and keeps T/2', () => {
    const before = ticks(walk);
    const K = before.length;
    const r = applyKeyOverrides(walk, [{ kind: 'move', key: 1, to_tick: before[1] + 2 }]);
    expect(validate(MotionClip, r.clip, 'clip')).toEqual([]);
    expect(ticks(r)).toEqual(before.map((t, k) => (k === 1 || k === 1 + K / 2 ? t + 2 : t)));
    for (let k = 0; k < K / 2; k++) expect(durations(r)[k + K / 2]).toBe(durations(r)[k]);
    expect(durations(r).reduce((a, b) => a + b, 0) * Math.round(1000 / r.clip.fps)).toBe(600);
    // a freely chosen key that is moved becomes an override
    expect(r.keys.keys[1]).toMatchObject({ reason: 'override', pinned: true, moved: true });
    expect(r.keys.keys[1 + K / 2]).toMatchObject({ reason: 'override', pinned: true, moved: true });
    golden('walk.move1', hash(r));
  });

  it('a loop always starts on its first key: moving key 0 shifts the phase, not the first frame', () => {
    const before = walk.keys.keys.map((k) => k.tick);
    const K = before.length;
    expect(before[0]).toBe(0);
    expect(walk.build.phase_ms).toBe(0);
    const r = applyKeyOverrides(walk, [{ kind: 'move', key: 0, to_tick: 2 }]);
    expect(validate(MotionClip, r.clip, 'clip')).toEqual([]);
    expect(r.keys.keys.map((k) => k.tick)).toEqual(before.map((t, k) => (k === 0 || k === K / 2 ? t + 2 : t)));
    expect(r.build.phase_ms).toBe(10);
    expect(r.clip.keys[0].t_ms).toBe(0);
    expect(ticks(r)).toEqual(r.keys.keys.map((k) => k.tick - 2));
    expect(r.clip.period_ms).toBe(600);
    // the rig's tick 0 is that key's pose: the pose the dense track has at tick 2
    const posed = poseTrack(preset, r.clip);
    expect(posed.key_ticks[0]).toBe(0);
    expect(r.clip.keys[0].rot).not.toEqual(walk.clip.keys[0].rot);
    // negative: a one-shot keeps its own clock, whatever its first key is
    expect(slash.build.phase_ms).toBe(0);
    expect(applyKeyOverrides(slash, [{ kind: 'move', key: 1, to_tick: 40 }]).build.phase_ms).toBe(0);
  });

  it('retime: the hold of one key changes, no pose and no key time does', () => {
    const r = applyKeyOverrides(slash, [{ kind: 'retime', key: 1, rel_duration: 9 }]);
    expect(validate(MotionClip, r.clip, 'clip')).toEqual([]);
    expect(durations(r)).toEqual(durations(slash).map((d, k) => (k === 1 ? 9 : d)));
    expect(ticks(r)).toEqual(ticks(slash));
    expect(r.clip.keys.map((k) => k.rot)).toEqual(slash.clip.keys.map((k) => k.rot));
    expect(r.clip.fps).toBe(slash.clip.fps);
    // on the gait the mirror partner is held the same
    const w = applyKeyOverrides(walk, [{ kind: 'retime', key: 0, rel_duration: 4 }]);
    const K = durations(walk).length;
    expect(durations(w)).toEqual(durations(walk).map((d, k) => (k === 0 || k === K / 2 ? 4 : d)));
    golden('slash.retime1', hash(r));
  });

  it('overrides apply in the order given, a new list replaces the old one, and the result is deterministic', () => {
    const list: KeyOverride[] = [{ kind: 'pin', tick: 100 }, { kind: 'move', key: 1, to_tick: 40 }, { kind: 'retime', key: 6, rel_duration: 30 }];
    const a = applyKeyOverrides(slash, list);
    expect(validate(MotionClip, a.clip, 'clip')).toEqual([]);
    expect(ticks(a)[1]).toBe(40);
    expect(ticks(a)).toContain(100);
    expect(durations(a)[6]).toBe(30);
    expect(a.options.overrides).toEqual(list);
    // same list again, from the first result or from an already overridden one: same bytes
    expect(hash(applyKeyOverrides(slash, list))).toBe(hash(a));
    expect(hash(applyKeyOverrides(applyKeyOverrides(slash, [{ kind: 'pin', tick: 50 }]), list))).toBe(hash(a));
    // and it is what the pipeline gives when the overrides are options from the start
    expect(JSON.stringify(deriveClip(slash.cache, { ...slash.options, overrides: list }).clip)).toBe(JSON.stringify(a.clip));
    // a move names a key of the clip as the pins before it left it: order matters
    const swapped = applyKeyOverrides(slash, [{ kind: 'move', key: 1, to_tick: 40 }, { kind: 'pin', tick: 100 }, { kind: 'retime', key: 6, rel_duration: 30 }]);
    expect(hash(swapped)).toBe(hash(a)); // pins always act first (they change which keys exist)
    const other = applyKeyOverrides(slash, [{ kind: 'retime', key: 6, rel_duration: 30 }, { kind: 'retime', key: 6, rel_duration: 12 }]);
    expect(durations(other)[6]).toBe(12); // the later retime of the same key wins
    golden('slash.pin_move_retime', hash(a));
  });

  it('refuses overrides that cannot be honoured, and leaves the earlier result as it was', () => {
    const n = slash.cache.track.n;
    const K = slash.clip.keys.length;
    const t = ticks(slash);
    expect(() => applyKeyOverrides(slash, [{ kind: 'pin', tick: n }])).toThrow(/outside the clip/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'pin', tick: -1 }])).toThrow(/outside the clip/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'pin', tick: 10.5 }])).toThrow(/outside the clip/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'move', key: K, to_tick: 5 }])).toThrow(/there is no key/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'move', key: 2, to_tick: t[3] }])).toThrow(/does not come after/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'move', key: 2, to_tick: t[1] - 1 }])).toThrow(/does not come after/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'move', key: 2, to_tick: n + 4 }])).toThrow(/outside the clip/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'retime', key: -1, rel_duration: 3 }])).toThrow(/there is no key/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'retime', key: 1, rel_duration: 0 }])).toThrow(/not valid/);
    expect(() => applyKeyOverrides(slash, [{ kind: 'retime', key: 1, rel_duration: 2.5 }])).toThrow(/not valid/);
    // on the gait a move may not carry the mirror partner past its neighbour either
    const w = ticks(walk);
    expect(() => applyKeyOverrides(walk, [{ kind: 'move', key: 1, to_tick: w[2] }])).toThrow(/does not come after/);
    expect(JSON.stringify(slash.clip)).toBe(slashBytes);
    expect(JSON.stringify(walk.clip)).toBe(walkBytes);
    expect(slash.options.overrides).toEqual([]);
  });
});
