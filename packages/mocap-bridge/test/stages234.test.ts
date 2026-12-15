import { describe, expect, it } from 'vitest';
import { PI, cos, sin, vDist } from '@sakugra/contracts';
import { capsuleManPreset } from '../../rig-core/src/index.ts';
import {
  LM, N_POSE, OneEuro, bridgeGaps, butterworthSos, captureLandmarks, chooseCycle, conditionLandmarks, detectContacts, extractCycle, filtfilt, findRuns, liftSegmentDepth,
  lockFeet, lowpassZeroPhase, measureFootSlide, reachShift, repairLimbSwaps, resampleLandmarks, solveRig, synthSlashTruth, synthWalkTruth, toDenseLandmarks, fkTrack, trackColumns,
} from '../src/index.ts';
import { LIMB_BONES, TRUNK_BONES, directionError, solveCapture } from './helpers.ts';

const TAU = 2 * PI;

describe('stage 2: zero-phase Butterworth', () => {
  const fs = 30;
  const tone = (f: number, n = 300): Float64Array => Float64Array.from({ length: n }, (_, i) => sin((TAU * f * i) / fs));
  /** Least-squares gain and lag (samples) of y against a tone of frequency f. */
  const fit = (y: Float64Array, f: number): { gain: number; lag: number } => {
    let ss = 0, sc = 0, n = 0;
    for (let i = 60; i < y.length - 60; i++) {
      ss += y[i] * sin((TAU * f * i) / fs);
      sc += y[i] * cos((TAU * f * i) / fs);
      n++;
    }
    const a = (2 * ss) / n, b = (2 * sc) / n;
    return { gain: Math.sqrt(a * a + b * b), lag: (-Math.atan2(b, a) / (TAU * f)) * fs };
  };

  it('has no phase lag at any frequency and -3 dB at the cutoff', () => {
    for (const f of [1, 2, 4, 6]) {
      const r = fit(lowpassZeroPhase(tone(f), fs, 7, 4), f);
      expect(Math.abs(r.lag), `lag at ${f} Hz`).toBeLessThan(1e-6);
    }
    expect(fit(lowpassZeroPhase(tone(7), fs, 7, 4), 7).gain).toBeCloseTo(Math.SQRT1_2, 2);
    expect(fit(lowpassZeroPhase(tone(1), fs, 7, 4), 1).gain).toBeGreaterThan(0.999);
    expect(fit(lowpassZeroPhase(tone(13), fs, 7, 4), 13).gain).toBeLessThan(0.02);
  });

  it('negative: a single causal pass of the same filter does lag', () => {
    const sos = butterworthSos(4, 7, fs);
    const x = tone(4);
    // forward only = filtfilt without the backward pass; emulate by filtering a reversed-reversed signal once
    const once = filtfilt(sos, x); // zero-phase reference
    const causal = new Float64Array(x.length);
    let z = [0, 0, 0, 0];
    for (let i = 0; i < x.length; i++) {
      let v = x[i];
      sos.forEach((s, k) => {
        const y = s.b0 * v + z[k * 2];
        z[k * 2] = s.b1 * v - s.a1 * y + z[k * 2 + 1];
        z[k * 2 + 1] = s.b2 * v - s.a2 * y;
        v = y;
      });
      causal[i] = v;
    }
    expect(Math.abs(fit(once, 4).lag)).toBeLessThan(1e-6);
    expect(fit(causal, 4).lag).toBeGreaterThan(0.5);
  });

  it('keeps constants and ramps exactly and rejects bad designs', () => {
    const ramp = Float64Array.from({ length: 50 }, (_, i) => 3 + 0.25 * i);
    const y = lowpassZeroPhase(ramp, fs, 7, 4);
    for (let i = 0; i < 50; i++) expect(Math.abs(y[i] - ramp[i])).toBeLessThan(1e-3); // odd reflection keeps a ramp a ramp
    const flat = lowpassZeroPhase(new Float64Array(50).fill(3.5), fs, 7, 4);
    for (let i = 0; i < 50; i++) expect(flat[i]).toBeCloseTo(3.5, 12);
    expect(() => butterworthSos(3, 7, 30)).toThrow();
    expect(() => butterworthSos(4, 20, 30)).toThrow();
    expect(butterworthSos(4, 7, 30).length).toBe(2);
  });

  it('1-Euro (live only) smooths jitter but lags, which is why it never touches an export', () => {
    const f = new OneEuro(1.0, 0.0);
    let last = 0;
    for (let i = 0; i < 90; i++) last = f.filter(i < 30 ? 0 : 1, i / 30);
    expect(last).toBeGreaterThan(0.95);
    const g = new OneEuro(1.0, 0.0);
    g.filter(0, 0);
    expect(g.filter(1, 1 / 30)).toBeLessThan(0.5); // a causal filter is late on a step
    const fast = new OneEuro(1.0, 5.0);
    fast.filter(0, 0);
    expect(fast.filter(1, 1 / 30)).toBeGreaterThan(g.filter(1, 2 / 30) - 0.5); // speed opens the cutoff
  });
});

describe('stage 2: conditioning', () => {
  const walk = synthWalkTruth();
  const clean = toDenseLandmarks(captureLandmarks(walk, { duration_ms: 3000 }));

  it('undoes injected limb swaps', () => {
    const noisy = toDenseLandmarks(captureLandmarks(walk, { duration_ms: 3000, noise: { seed: 21, swap_rate: 0.04, swap_frames: 4 } }));
    const wrongBefore = countDiff(noisy, clean);
    const fixed = repairLimbSwaps(noisy, 6, 0.5);
    const wrongAfter = countDiff(noisy, clean);
    expect(wrongBefore).toBeGreaterThan(10);
    expect(fixed.arms + fixed.legs).toBeGreaterThanOrEqual(wrongBefore);
    expect(wrongAfter).toBe(0);
    // negative: with the repair switched off the swaps survive conditioning
    const off = conditionLandmarks(captureLandmarks(walk, { duration_ms: 3000, noise: { seed: 21, swap_rate: 0.04, swap_frames: 4 } }), { repair_swaps: false });
    expect(off.diagnostics.swap_frames_repaired).toEqual({ arms: 0, legs: 0 });
  });

  function countDiff(a: ReturnType<typeof toDenseLandmarks>, b: ReturnType<typeof toDenseLandmarks>): number {
    let frames = 0;
    for (let i = 0; i < a.n; i++) {
      let bad = false;
      for (const lm of [LM.left_wrist, LM.left_ankle]) if (Math.abs(a.img[(i * N_POSE + lm) * 3] - b.img[(i * N_POSE + lm) * 3]) > 1e-6) bad = true;
      if (bad) frames++;
    }
    return frames;
  }

  it('bridges dropouts from confident neighbours', () => {
    const cap = captureLandmarks(walk, { duration_ms: 3000, noise: { seed: 9, dropout_rate: 0.02, dropout_frames: 3 } });
    const d = toDenseLandmarks(cap);
    // image-plane error away from the capture ends (a gap at an end can only be held)
    const worst = (): number => {
      let w = 0;
      for (let i = 8; i < d.n - 8; i++) for (let k = 0; k < N_POSE * 3; k++) if (k % 3 < 2) w = Math.max(w, Math.abs(d.img[i * N_POSE * 3 + k] - clean.img[i * N_POSE * 3 + k]));
      return w;
    };
    const worstBefore = worst();
    const bridged = bridgeGaps(d, 0.5);
    expect(bridged).toBeGreaterThan(20);
    expect(worstBefore).toBeGreaterThan(40);
    expect(worst()).toBeLessThan(25); // linear bridge of a short gap on a moving limb
  });

  it('resamples non-uniform timestamps onto a uniform clock', () => {
    const cap = captureLandmarks(walk, { duration_ms: 1000 });
    cap.frames = cap.frames.filter((_, i) => i !== 7 && i !== 8); // two lost video frames
    const d = toDenseLandmarks(cap);
    expect(d.n).toBe(31);
    expect(d.dt_ms).toBeCloseTo(33.333, 2);
  });
});

describe('stage 3: FK rig solver', () => {
  const walk = synthWalkTruth();

  it('recovers the walk from a clean capture in front, three-quarter and side views', () => {
    for (const yaw of [0, 45, 90, 225]) {
      const r = solveCapture(walk, walk.skeleton, { duration_ms: 1800, view_yaw_deg: yaw });
      const limbs = directionError(walk, 0, r.info, r.track, LIMB_BONES, 4, 20, 340);
      const trunk = directionError(walk, 0, r.info, r.track, TRUNK_BONES, 4, 20, 340);
      expect(limbs.mean_deg, `yaw ${yaw} limbs`).toBeLessThan(0.6);
      expect(limbs.max_deg, `yaw ${yaw} limbs max`).toBeLessThan(3);
      expect(trunk.mean_deg, `yaw ${yaw} trunk`).toBeLessThan(0.8);
      expect(r.diagnostics.reprojection_rms_px, `yaw ${yaw} reprojection`).toBeLessThan(1);
      expect(Math.abs(r.diagnostics.heading_deg)).toBeLessThan(0.5);
    }
  });

  it('retargets by direction onto a rig with other proportions (Capsule-Man)', () => {
    const r = solveCapture(walk, capsuleManPreset().skeleton, { duration_ms: 1800 });
    expect(r.track.bones).toEqual(['Hips', 'Spine', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftUpperLeg', 'LeftLowerLeg', 'RightUpperArm', 'RightLowerArm', 'RightUpperLeg', 'RightLowerLeg']);
    const limbs = directionError(walk, 0, r.info, r.track, LIMB_BONES, 4, 20, 340);
    expect(limbs.mean_deg).toBeLessThan(0.6);
    expect(r.diagnostics.px_per_rig_metre).toBeLessThan(r.diagnostics.px_per_metre); // longer rig legs, fewer px per rig metre
  });

  it('works from image landmarks alone (no metric landmarks)', () => {
    const r = solveCapture(walk, walk.skeleton, { duration_ms: 1800, with_world: false, view_yaw_deg: 45 });
    expect(r.diagnostics.px_per_metre).toBe(0);
    expect(directionError(walk, 0, r.info, r.track, LIMB_BONES, 4, 20, 340).mean_deg).toBeLessThan(3);
  });

  it('depth: the sign comes from the hint and continuity, the size from foreshortening', () => {
    const n = 200;
    const truth = Float64Array.from({ length: n }, (_, i) => 0.7 * sin((TAU * i) / n));
    const l = truth.map((d) => Math.sqrt(1 - d * d));
    const conf = new Float64Array(n).fill(1);
    // hint has the right sign but is only a third of the true size
    const weak = truth.map((d) => d / 3);
    const a = liftSegmentDepth(l, weak, conf, 0.04, 0.25, 0.03);
    let err = 0;
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(a.d[i] - truth[i]));
    expect(err).toBeLessThan(0.08);
    // a three-sample hint glitch of the wrong sign at full depth is overruled by continuity
    const glitch = Float64Array.from(weak);
    for (let i = 48; i < 51; i++) glitch[i] = -glitch[i];
    const b = liftSegmentDepth(l, glitch, conf, 0.04, 0.25, 0.03);
    for (let i = 45; i < 55; i++) expect(b.d[i]).toBeGreaterThan(0.5);
    // negative: with the hint inverted everywhere the whole solution flips sign
    const c = liftSegmentDepth(l, truth.map((d) => -d), conf, 0.04, 0.25, 0.03);
    expect(c.d[50]).toBeLessThan(-0.5);
    // negative: with no hint the sign is arbitrary but the size is still foreshortening
    const e = liftSegmentDepth(l, null, conf, 0.04, 0.25, 0.03);
    expect(Math.abs(Math.abs(e.d[50]) - 0.7)).toBeLessThan(0.02);
  });

  it('planar mode ignores depth (pure 2D sources) and says so', () => {
    const r = solveCapture(walk, walk.skeleton, { duration_ms: 1200, view_yaw_deg: 90 }, { depth: 'planar' });
    expect(r.diagnostics.planar).toBe(true);
    // a side view of a walk is mostly in the image plane, so planar still follows the legs
    const legsOnly = ['LeftUpperLeg', 'RightUpperLeg', 'LeftLowerLeg', 'RightLowerLeg'];
    expect(directionError(walk, 0, r.info, r.track, legsOnly, 4, 20, 220).mean_deg).toBeLessThan(4);
    // the same with nothing but 2D points (what a Sports2D file holds)
    const cap = captureLandmarks(walk, { duration_ms: 1200, view_yaw_deg: 90, with_world: false });
    for (const f of cap.frames) for (let k = 0; k < N_POSE; k++) f.pose![k * 5 + 2] = 0;
    const flat = solveRig(resampleLandmarks(conditionLandmarks(cap).dense, 5), walk.skeleton);
    expect(flat.diagnostics.planar).toBe(true);
    expect(directionError(walk, 0, flat.info, flat.track, legsOnly, 4, 20, 220).mean_deg).toBeLessThan(6);
    // negative: a flat source filmed from the front cannot show a walk toward the camera
    const front = solveCapture(walk, walk.skeleton, { duration_ms: 1200, view_yaw_deg: 0 }, { depth: 'planar' });
    expect(directionError(walk, 0, front.info, front.track, legsOnly, 4, 20, 220).mean_deg).toBeGreaterThan(10);
  });

  it('style priors pull the result: torso roll and its weight', () => {
    const free = solveCapture(walk, walk.skeleton, { duration_ms: 1200 });
    const forced = solveCapture(walk, walk.skeleton, { duration_ms: 1200 }, { priors: { torso_roll: { target_rad: 0.2, weight: 1 } } });
    const half = solveCapture(walk, walk.skeleton, { duration_ms: 1200 }, { priors: { torso_roll: { target_rad: 0.2, weight: 0.5 } } });
    const lean = (r: typeof free): number => {
      const cols = trackColumns(r.info, r.track);
      let s = 0;
      for (let i = 20; i < 220; i += 4) {
        const p = fkTrack(r.info, r.track, cols, i);
        const a = p.pos[r.info.index.Hips], b = p.pos[r.info.index.Neck];
        s += (b[0] - a[0]) / vDist(a, b);
      }
      return s / 50;
    };
    expect(Math.abs(lean(free))).toBeLessThan(0.02);
    expect(lean(forced)).toBeGreaterThan(0.15);
    expect(lean(half)).toBeGreaterThan(0.05);
    expect(lean(half)).toBeLessThan(lean(forced) - 0.05);
  });

  it('a fast slash needs a higher cutoff, and the diagnostics show the difference', () => {
    const slash = synthSlashTruth();
    const slow = solveCapture(slash, slash.skeleton, { duration_ms: 900, fps: 60 }, {}, { cutoff_hz: 7 });
    const fast = solveCapture(slash, slash.skeleton, { duration_ms: 900, fps: 60 }, {}, { cutoff_hz: 12 });
    const arm = ['RightUpperArm', 'RightLowerArm'];
    expect(directionError(slash, 0, fast.info, fast.track, arm, 1).max_deg).toBeLessThan(6);
    expect(directionError(slash, 0, slow.info, slow.track, arm, 1).max_deg).toBeGreaterThan(8);
  });
});

describe('stage 4: foot contacts and the planted-foot lock', () => {
  const walk = synthWalkTruth();

  it('finds strikes and lift-offs of the walk within 30 ms and alternates feet', () => {
    const r = solveCapture(walk, walk.skeleton, { duration_ms: 2400 });
    const c = detectContacts(r.info, r.limbs, r.track);
    expect(c.detectors.events).not.toBeNull();
    expect(Math.abs(c.travel[2] - 1.1)).toBeLessThan(0.05);
    expect(Math.abs(c.travel[0])).toBeLessThan(0.05);
    // truth: left strikes at 600, 1200, 1800 ms; right at 300, 900, 1500, 2100 ms
    const near = (ticks: number[], want: number[]): void => {
      for (const w of want) expect(ticks.some((t) => Math.abs(t * 5 - w) <= 30), `strike near ${w} ms in ${ticks.map((t) => t * 5)}`).toBe(true);
    };
    near(c.strikes[0], [600, 1200, 1800]);
    near(c.strikes[1], [900, 1500, 2100]);
    near(c.lifts[0], [960, 1560]);
    // per-tick agreement with the truth away from the capture edges
    let agree = 0, total = 0;
    for (let i = 40; i < r.track.n - 40; i++) {
      const s = walk.sample(i * 5);
      agree += (c.contact[0][i] === (s.contact_l ? 1 : 0) ? 1 : 0) + (c.contact[1][i] === (s.contact_r ? 1 : 0) ? 1 : 0);
      total += 2;
    }
    expect(agree / total).toBeGreaterThan(0.9);
  });

  it('locks planted feet to exactly zero slide and keeps them reachable', () => {
    for (const noise of [{}, { seed: 4, white_px: 2, corr_px: 2, world_m: 0.01 }]) {
      const r = solveCapture(walk, walk.skeleton, { duration_ms: 2400, noise });
      const c = detectContacts(r.info, r.limbs, r.track);
      const lk = lockFeet(r.info, r.limbs, r.track, c);
      expect(lk.diagnostics.slide_before_m).toBeGreaterThan(0.005);
      expect(lk.diagnostics.slide_after_m).toBeLessThan(1e-9);
      expect(lk.diagnostics.unreachable_ticks).toBe(0);
      expect(measureFootSlide(r.info, r.limbs, lk.track, c)).toBeLessThan(1e-9);
      // planted ankles sit exactly on the ground height
      const cols = trackColumns(r.info, lk.track);
      for (const run of c.runs.slice(0, 3)) {
        const p = fkTrack(r.info, lk.track, cols, (run.start + 3) % lk.track.n);
        expect(p.pos[r.info.index[run.foot === 0 ? 'LeftFoot' : 'RightFoot']][1]).toBeCloseTo(0.07, 9);
      }
    }
  });

  it('negative: without the lock the planted foot slides, and an unreachable pin is reported', () => {
    const r = solveCapture(walk, walk.skeleton, { duration_ms: 2400, noise: { seed: 4, white_px: 2, corr_px: 2 } });
    const c = detectContacts(r.info, r.limbs, r.track);
    expect(measureFootSlide(r.info, r.limbs, r.track, c)).toBeGreaterThan(0.01);
    // two pins farther apart than both legs can span cannot be reached by any root
    const res = reachShift([[0.1, 0.9, 0], [-0.1, 0.9, 0]], [[3, 0, 0], [-3, 0, 0]], [0.84, 0.84]);
    expect(res.ok).toBe(false);
    const fine = reachShift([[0.1, 0.9, 0], [-0.1, 0.9, 0]], [[0.1, 0, 0.3], [-0.1, 0, -0.3]], [0.84, 0.84]);
    expect(fine.ok).toBe(true);
    expect(fine.shift[1]).toBeLessThan(0);
  });

  it('a clip without travel pins the feet on one point (slash: both feet down throughout)', () => {
    const slash = synthSlashTruth();
    const r = solveCapture(slash, slash.skeleton, { duration_ms: 900, fps: 60 });
    const c = detectContacts(r.info, r.limbs, r.track);
    expect(c.travel).toEqual([0, 0, 0]);
    expect(c.detectors.events).toBeNull(); // no direction of travel: detector C abstains
    expect(findRuns(c.contact[0], false)).toEqual([{ start: 0, len: r.track.n }]);
    expect(findRuns(c.contact[1], false)).toEqual([{ start: 0, len: r.track.n }]);
    const lk = lockFeet(r.info, r.limbs, r.track, c);
    expect(lk.diagnostics.slide_after_m).toBeLessThan(1e-9);
    const cols = trackColumns(r.info, lk.track);
    const a = fkTrack(r.info, lk.track, cols, 0).pos[r.info.index.LeftFoot];
    const b = fkTrack(r.info, lk.track, cols, 100).pos[r.info.index.LeftFoot];
    expect(vDist(a, b)).toBeLessThan(1e-9);
  });

  it('the planted feet give back the root motion a single camera cannot see (the lunge in depth)', () => {
    const slash = synthSlashTruth();
    const r = solveCapture(slash, slash.skeleton, { duration_ms: 900, fps: 60 });
    expect(r.diagnostics.depth_axis[2]).toBeCloseTo(1, 6); // front view: depth is the rig's Z
    const c = detectContacts(r.info, r.limbs, r.track);
    const truthSpan = (): number => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < r.track.n; i++) {
        const z = slash.sample(i * 5).root[2];
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
      }
      return hi - lo;
    };
    const span = (t: typeof r.track): number => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < t.n; i++) {
        lo = Math.min(lo, t.root[i * 3 + 2]);
        hi = Math.max(hi, t.root[i * 3 + 2]);
      }
      return hi - lo;
    };
    expect(truthSpan()).toBeGreaterThan(0.08);
    expect(span(r.track)).toBeLessThan(0.005); // the solver alone sees no depth travel
    const withAxis = lockFeet(r.info, r.limbs, r.track, c, { root_depth_axis: r.diagnostics.depth_axis });
    expect(Math.abs(span(withAxis.track) - truthSpan())).toBeLessThan(0.02);
    expect(withAxis.diagnostics.root_from_contacts_m).toBeGreaterThan(0.03);
    expect(withAxis.diagnostics.slide_after_m).toBeLessThan(1e-9);
    // the root follows the truth tick by tick (up to the constant the anchor fixes)
    let worst = 0;
    const off = withAxis.track.root[2] - slash.sample(0).root[2];
    for (let i = 0; i < r.track.n; i += 4) worst = Math.max(worst, Math.abs(withAxis.track.root[i * 3 + 2] - off - slash.sample(i * 5).root[2]));
    expect(worst).toBeLessThan(0.02);
    // negative: without the axis the root is left as solved
    const without = lockFeet(r.info, r.limbs, r.track, c);
    expect(without.diagnostics.root_from_contacts_m).toBe(0);
    expect(span(without.track)).toBeLessThan(0.03);
  });

  it('cuts one cycle out of an open capture and closes the loop', () => {
    const r = solveCapture(walk, walk.skeleton, { duration_ms: 2400 });
    const c = detectContacts(r.info, r.limbs, r.track);
    const cyc = chooseCycle(c, r.track.n)!;
    expect(cyc.n % 2).toBe(0);
    expect(Math.abs(cyc.n * 5 - 600)).toBeLessThanOrEqual(10);
    const loop = extractCycle(r.track, cyc.start, cyc.n);
    expect(loop.periodic).toBe(true);
    expect(loop.n).toBe(cyc.n);
    // the seam is closed: the tick after the last equals the first up to the removed mismatch
    const cols = trackColumns(r.info, loop);
    const first = fkTrack(r.info, loop, cols, 0), last = fkTrack(r.info, loop, cols, loop.n - 1), second = fkTrack(r.info, loop, cols, 1);
    const hand = r.info.index.LeftHand;
    expect(vDist(last.pos[hand], first.pos[hand])).toBeLessThan(1.6 * vDist(first.pos[hand], second.pos[hand]) + 1e-4);
    // contacts on the loop: one stance per foot, half a cycle apart
    const lc = detectContacts(r.info, r.limbs, loop);
    expect(lc.gait).toBe(true);
    expect(lc.runs.length).toBe(2);
    const dStrike = Math.abs(((lc.strikes[1][0] - lc.strikes[0][0] + loop.n) % loop.n) - loop.n / 2);
    expect(dStrike).toBeLessThanOrEqual(3);
    const lk = lockFeet(r.info, r.limbs, loop, lc);
    expect(lk.diagnostics.slide_after_m).toBeLessThan(1e-9);
    expect(() => extractCycle(r.track, 10, 100000)).toThrow();
  });
});
