import { describe, expect, it } from 'vitest';
import { MotionClip, cameraBasis, projectPoint, qRotate, sha256Hex, standardCamera, validate, type Quat, type Vec3 } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { capsuleManPreset, poseTrack } from '../../rig-core/src/index.ts';
import { captureLandmarks, deriveClip, runDenseStages, runPipeline, synthSlashTruth, synthWalkTruth, writeLandmarks, readLandmarks } from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.pipeline.json');
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const MPT = 0.026;

/** World position of a bone's tail in a PosedRigTrack. */
function tail(track: ReturnType<typeof poseTrack>, tick: number, bone: string, length: number): Vec3 {
  const b = track.bones.indexOf(bone);
  const o = (tick * track.bones.length + b) * 3, q = (tick * track.bones.length + b) * 4;
  const r = qRotate([track.rot[q], track.rot[q + 1], track.rot[q + 2], track.rot[q + 3]] as Quat, [0, length, 0]);
  return [track.pos[o] + r[0], track.pos[o + 1] + r[1], track.pos[o + 2] + r[2]];
}

describe('the 8-stage pipeline: walk capture to a looping MotionClip on Capsule-Man', () => {
  const preset = capsuleManPreset();
  const walk = synthWalkTruth({ armed: true });
  const capture = captureLandmarks(walk, { duration_ms: 2400, view_yaw_deg: 45 });
  const r = runPipeline(capture, preset.skeleton, { id: 'walk', rest_pose: preset.rest_pose });
  const clip = r.clip;

  it('gives a valid periodic clip the rig can pose, with every stage reporting', () => {
    expect(validate(MotionClip, clip, 'clip')).toEqual([]);
    expect(clip.periodic).toBe(true);
    expect(clip.period_ms).toBe(600);
    expect(clip.base_tick_ms).toBe(5);
    expect(clip.keys.length).toBeGreaterThanOrEqual(4);
    expect(clip.keys.length).toBeLessThanOrEqual(8);
    expect(clip.bones).toEqual(['Hips', 'Spine', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftUpperLeg', 'LeftLowerLeg', 'RightUpperArm', 'RightLowerArm', 'RightUpperLeg', 'RightLowerLeg']);
    expect(clip.spring).toBeUndefined();
    const posed = poseTrack(preset, clip);
    expect(posed.n_ticks).toBe(120);
    expect(posed.key_ticks).toEqual(clip.keys.map((k) => k.t_ms / 5));
    expect(r.diagnostics.loop!.ticks).toBe(120);
    expect(r.diagnostics.condition!.frames_in).toBe(73);
    expect(r.diagnostics.solver!.reprojection_rms_px).toBeGreaterThan(0);
    expect(r.diagnostics.lock!.slide_after_m).toBeLessThan(1e-9);
    expect(r.diagnostics.cartoon!.rotation_bones).toEqual(['Spine', 'Head']);
    expect(r.keys.min_change).toBeGreaterThanOrEqual(12);
  });

  it('keeps exact T/2 symmetry in key times and durations, and integer timing that sums to the period', () => {
    const K = clip.keys.length;
    expect(K % 2).toBe(0);
    for (let k = 0; k < K / 2; k++) {
      expect(clip.keys[k + K / 2].t_ms - clip.keys[k].t_ms).toBe(300);
      expect(clip.keys[k + K / 2].rel_duration).toBe(clip.keys[k].rel_duration);
      expect(clip.keys[k].flags.contact_l).toBe(clip.keys[k + K / 2].flags.contact_r);
    }
    const unit = 1000 / clip.fps;
    expect(Math.abs(unit - Math.round(unit))).toBeLessThan(1e-9);
    expect(Math.round(unit) % 5).toBe(0);
    expect(clip.keys.reduce((s, k) => s + k.rel_duration, 0) * Math.round(unit)).toBe(600);
    for (const k of clip.keys) {
      expect(k.t_ms % 5).toBe(0);
      for (const v of k.root_texels) expect(Number.isInteger(v)).toBe(true);
    }
  });

  it('travels a whole number of texels per loop and lands every planted foot on the same ground texel', () => {
    expect(r.build.stride_texels[0]).toBe(0);
    expect(r.build.stride_texels[1]).toBeGreaterThan(20);
    expect(clip.nominal_velocity[2]).toBeCloseTo((r.build.stride_texels[1] * MPT) / 0.6, 12);
    expect(Math.abs(clip.nominal_velocity[2] - 1.1 * (0.92 / 0.86))).toBeLessThan(0.08); // truth speed scaled to the rig's legs
    expect(r.build.unreachable_feet).toBe(0);
    // through the real rig: the sole of a planted foot, with the ground's whole-texel travel added back
    const posed = poseTrack(preset, clip);
    const K = clip.keys.length;
    let checked = 0;
    for (const [flag, bone, foot] of [['contact_l', 'LeftLowerLeg', 0], ['contact_r', 'RightLowerLeg', 1]] as const) {
      const run = r.cache.contacts.runs.find((x) => x.foot === foot)!;
      const ground: Vec3[] = [];
      for (let k = 0; k < K; k++) {
        if (!clip.keys[k].flags[flag]) continue;
        const tick = clip.keys[k].t_ms / 5;
        const sole = tail(posed, tick, bone, 0.46);
        // unwrap the travel across the loop seam along this stance
        const tau = (tick - run.start + 120) % 120;
        const tx = Math.floor((clip.nominal_velocity[2] * ((run.start + tau) * 5)) / 1000 / MPT + 0.5);
        ground.push([sole[0], sole[1], sole[2] + tx * MPT]);
      }
      expect(ground.length).toBeGreaterThanOrEqual(2);
      for (const g of ground) {
        expect(Math.hypot(g[0] - ground[0][0], g[1] - ground[0][1], g[2] - ground[0][2])).toBeLessThan(1e-9);
        expect(g[1]).toBeCloseTo(0, 9); // the sole is on the ground
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  it('is deterministic: the same capture gives the same bytes, also after a .landmarks.json round trip', () => {
    const again = runPipeline(readLandmarks(writeLandmarks(capture)), preset.skeleton, { id: 'walk', rest_pose: preset.rest_pose });
    const viaFile = runPipeline(readLandmarks(writeLandmarks(readLandmarks(writeLandmarks(capture)))), preset.skeleton, { id: 'walk', rest_pose: preset.rest_pose });
    expect(JSON.stringify(viaFile.clip)).toBe(JSON.stringify(again.clip));
    golden('clip.walk.capsule', sha256Hex(enc(JSON.stringify(again.clip))));
  });

  it('negative: loop "none" keeps the capture as a one-shot, and a clip id the contract refuses is an error', () => {
    const open = runPipeline(capture, preset.skeleton, { id: 'walk_open', rest_pose: preset.rest_pose, loop: 'none' });
    expect(open.clip.periodic).toBe(false);
    expect(open.diagnostics.loop).toBeNull();
    expect(open.clip.period_ms).toBe(open.cache.track.n * 5);
    expect(open.keys.symmetric).toBe(false);
    // 2.4 s of walking has more strikes than 8 keys can hold: the extra pins are reported, not hidden
    expect(open.clip.keys.length).toBe(8);
    expect(open.keys.dropped_pins.length).toBeGreaterThan(0);
    expect(() => runPipeline(capture, preset.skeleton, { id: 'walk_open', rest_pose: preset.rest_pose, loop: 'none', keys: { keys: 6 } })).toThrow(/no selection of 6 keys/);
    expect(() => runPipeline(capture, preset.skeleton, { id: 'Not An Id', rest_pose: preset.rest_pose })).toThrow(/contract violation/);
  });
});

describe('the 8-stage pipeline: slash capture to a one-shot MotionClip', () => {
  const slash = synthSlashTruth();
  const capture = captureLandmarks(slash, { duration_ms: 900, fps: 60 });
  const weapon = { bone: 'RightHand', tip: [0, 0.75, 0] as Vec3 };
  const r = runPipeline(capture, slash.skeleton, { id: 'slash', cell: [160, 160], filter: { cutoff_hz: 12 }, cartoon: { sigma_ms: 50 }, weapon });

  it('flags the smear and the hit, holds the anticipation longer and the smear shorter than captured', () => {
    const clip = r.clip;
    expect(clip.periodic).toBe(false);
    expect(clip.cell).toEqual([160, 160]);
    expect(clip.period_ms).toBe(905);
    expect(clip.keys[0].t_ms).toBe(0);
    expect(clip.keys[clip.keys.length - 1].t_ms).toBe(900);
    expect(clip.keys.filter((k) => k.flags.smear).length).toBe(1);
    expect(clip.keys.filter((k) => k.flags.hit).length).toBe(1);
    const unit = Math.round(1000 / clip.fps);
    const ia = r.keys.keys.findIndex((k) => k.reason === 'anticipation'), is = r.keys.keys.findIndex((k) => k.reason === 'smear');
    expect(clip.keys[ia].rel_duration * unit).toBeGreaterThan(r.build.timing.captured_ms[ia]);
    expect(clip.keys[is].rel_duration * unit).toBeLessThan(r.build.timing.captured_ms[is]);
    expect(clip.nominal_velocity).toEqual([0, 0, 0]);
  });

  it('recovers the spring the settle was made with (truth: omega_n 18, zeta 0.35)', () => {
    expect(r.spring).not.toBeNull();
    expect(r.spring!.bone).toBe('RightUpperArm');
    expect(Math.abs(r.spring!.wn - 18)).toBeLessThan(1);
    expect(Math.abs(r.spring!.zeta - 0.35)).toBeLessThan(0.04);
    expect(r.spring!.error).toBeLessThan(0.15);
    expect(r.clip.spring).toEqual({ wn: r.spring!.wn, zeta: r.spring!.zeta });
    expect(Math.abs(r.spring!.start_tick * 5 - 300)).toBeLessThan(40);
    // negative: switched off, or refused when the fit is worse than asked for
    expect(runPipeline(capture, slash.skeleton, { id: 'slash', filter: { cutoff_hz: 12 }, weapon, spring: 'none' }).clip.spring).toBeUndefined();
    expect(deriveClip(r.cache, { ...r.options, spring_max_error: 1e-6 }).clip.spring).toBeUndefined();
  });

  it('puts both planted feet on identical texels at every key in all 8 directions', () => {
    const cam = standardCamera(160);
    for (let f = 0; f < 2; f++) {
      const first = r.build.feet[0][f];
      for (const feet of r.build.feet) {
        expect(Math.hypot(feet[f][0] - first[0], feet[f][1] - first[1], feet[f][2] - first[2])).toBeLessThan(1e-9);
        for (let d = 0; d < 8; d++) {
          const a = projectPoint(cam, cameraBasis(cam, d), feet[f]), b = projectPoint(cam, cameraBasis(cam, d), first);
          expect([Math.floor(a[0]), Math.floor(a[1])]).toEqual([Math.floor(b[0]), Math.floor(b[1])]);
        }
      }
    }
    for (const k of r.clip.keys) for (const v of k.root_texels) expect(Number.isInteger(v)).toBe(true);
    golden('clip.slash.actor', sha256Hex(enc(JSON.stringify(r.clip))));
  });

  it('stages 6 to 8 are a pure function of the cached dense stages', () => {
    const dense = runDenseStages(capture, slash.skeleton, r.options);
    const a = deriveClip(dense.cache, r.options), b = deriveClip(r.cache, r.options);
    expect(JSON.stringify(a.clip)).toBe(JSON.stringify(r.clip));
    expect(JSON.stringify(b.clip)).toBe(JSON.stringify(r.clip));
  });
});
