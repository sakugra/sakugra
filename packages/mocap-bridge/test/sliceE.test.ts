import { describe, expect, it } from 'vitest';
import { Xoshiro128 } from '@sakugra/contracts';
import {
  LM, N_HAND, N_POSE, ONE_EURO_NORM, ONE_EURO_PX, OneEuro, analyzeBreakcorePcm, filterOneEuroZeroPhase, gauss, mediapipeResultToFrame, readLandmarks, synthesizeStarterBreakcoreStereo, unmirrorLandmarks, writeLandmarks,
  type MediapipeLandmark, type MediapipePoseResult,
} from '../src/index.ts';

const FPS = 60;
const PX = 1080;
const rms = (a: ArrayLike<number>, b: ArrayLike<number>, scale = 1): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += ((a[i] - b[i]) * scale) ** 2;
  return Math.sqrt(s / a.length);
};

/** Sinusoidal landmark motion in [0..1] with seeded white noise (sigma 3 px at 1080 px). */
function track(seed = 7, sigmaPx = 3, n = 360) {
  const rng = new Xoshiro128(seed);
  const truth = new Float64Array(n);
  const noisy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / FPS;
    truth[i] = 0.5 + 0.12 * Math.sin(2 * Math.PI * 1.2 * t) + 0.03 * Math.sin(2 * Math.PI * 0.4 * t);
    noisy[i] = truth[i] + (gauss(rng) * sigmaPx) / PX;
  }
  return { truth, noisy };
}

function runForward(x: ArrayLike<number>, p: { minCutoff: number; beta: number; dCutoff: number }, frameSizePx = 1): Float64Array {
  const f = new OneEuro(p.minCutoff, p.beta, p.dCutoff, frameSizePx);
  return Float64Array.from(x as ArrayLike<number>, (v, i) => f.filter(v, i / FPS));
}

describe('One-Euro units and zero-phase', () => {
  it('exports the presets, and the px preset is the old default', () => {
    expect(ONE_EURO_PX).toEqual({ minCutoff: 1.4, beta: 0.04, dCutoff: 1 });
    const d = new OneEuro();
    expect([d.minCutoff, d.beta, d.dCutoff, d.frameSizePx]).toEqual([1.4, 0.04, 1, 1]);
    expect(ONE_EURO_NORM.beta).toBeGreaterThan(ONE_EURO_PX.beta * 100);
  });

  it('frameSizePx on normalized input equals px filtering of the scaled input', () => {
    const { noisy } = track();
    const norm = runForward(noisy, ONE_EURO_PX, PX);
    const px = runForward(noisy.map((v) => v * PX), ONE_EURO_PX).map((v) => v / PX);
    for (let i = 0; i < norm.length; i++) expect(norm[i]).toBeCloseTo(px[i], 12);
    // and the default (no frameSizePx) is untouched: identical to the unscaled filter
    const a = runForward(noisy, ONE_EURO_PX);
    const b = (() => { const f = new OneEuro(1.4, 0.04, 1); return noisy.map((v, i) => f.filter(v, i / FPS)); })();
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('zero-phase keeps the length and has less lag than forward-only', () => {
    const n = 300;
    const ramp = Float64Array.from({ length: n }, (_, i) => i / FPS); // 1 unit per second
    const sine = Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 0.8 * i) / FPS));
    for (const [x, p] of [[ramp, ONE_EURO_PX], [sine, ONE_EURO_PX]] as const) {
      const zp = filterOneEuroZeroPhase(x, FPS, p);
      const fw = runForward(x, p);
      expect(zp).toHaveLength(n);
      const lo = 60, hi = n - 60; // away from the edges
      expect(rms(zp.slice(lo, hi), x.slice(lo, hi))).toBeLessThan(rms(fw.slice(lo, hi), x.slice(lo, hi)) / 2);
    }
    expect(filterOneEuroZeroPhase([], FPS)).toHaveLength(0);
    expect(Array.from(filterOneEuroZeroPhase([0.25], FPS))).toEqual([0.25]);
  });

  it('on a normalized track the norm preset / zero-phase path beats naive px defaults', () => {
    const { truth, noisy } = track();
    const lo = 30, hi = truth.length - 30;
    const err = (y: ArrayLike<number>): number => rms(Array.from(y).slice(lo, hi), Array.from(truth).slice(lo, hi), PX);
    const raw = err(noisy);
    const naive = err(runForward(noisy, ONE_EURO_PX));
    const normFwd = err(runForward(noisy, ONE_EURO_NORM));
    const pxScaled = err(runForward(noisy, ONE_EURO_PX, PX));
    const normZp = err(filterOneEuroZeroPhase(noisy, FPS, ONE_EURO_NORM));
    const pxZp = err(filterOneEuroZeroPhase(noisy, FPS, ONE_EURO_PX, PX));
    console.log(`[sliceE] RMS error vs truth at ${PX} px: raw ${raw.toFixed(2)}, naive px-defaults on [0..1] ${naive.toFixed(2)}, ONE_EURO_NORM forward ${normFwd.toFixed(2)}, ONE_EURO_PX+frameSizePx forward ${pxScaled.toFixed(2)}, ONE_EURO_NORM zero-phase ${normZp.toFixed(2)}, ONE_EURO_PX+frameSizePx zero-phase ${pxZp.toFixed(2)}`);
    expect(normZp).toBeLessThan(naive / 4);
    expect(pxZp).toBeLessThan(naive / 4);
    expect(normZp).toBeLessThan(4);
    expect(normFwd).toBeLessThan(naive);
  });
});

describe('MediaPipe hand world landmarks', () => {
  const pose = (lw: [number, number], rw: [number, number]): MediapipePoseResult => {
    const landmarks: MediapipeLandmark[] = Array.from({ length: N_POSE }, (_, i) => ({ x: 0.3 + i / 100, y: 0.2 + i / 200, z: 0, visibility: 0.9 }));
    landmarks[LM.left_wrist] = { x: lw[0], y: lw[1], z: 0, visibility: 0.9 };
    landmarks[LM.right_wrist] = { x: rw[0], y: rw[1], z: 0, visibility: 0.9 };
    return { landmarks: [landmarks] };
  };
  const hand = (wrist: [number, number]): MediapipeLandmark[] => Array.from({ length: N_HAND }, (_, i) => ({ x: wrist[0] + i * 0.002, y: wrist[1], z: 0 }));
  /** world points that name their hand: x = tag + i/1000 metres */
  const world = (tag: number): MediapipeLandmark[] => Array.from({ length: N_HAND }, (_, i) => ({ x: tag + i / 1000, y: -tag, z: 0.01 }));

  it('follows the pose wrist, not the order or the hand task label', () => {
    const f = mediapipeResultToFrame({
      pose: pose([0.7, 0.5], [0.3, 0.5]),
      // first hand sits on the subject's right wrist (image x 0.3) but is labelled Left
      hands: { landmarks: [hand([0.31, 0.5]), hand([0.69, 0.5])], worldLandmarks: [world(1), world(2)], handedness: [[{ categoryName: 'Left', score: 1 }], [{ categoryName: 'Right', score: 1 }]] },
    }, 0);
    expect(f.hand_world_r).toHaveLength(N_HAND * 3);
    expect(f.hand_world_r![0]).toBe(1);
    expect(f.hand_world_r![3]).toBeCloseTo(1.001, 12);
    expect(f.hand_world_l![0]).toBe(2);
    expect(f.hand_l![0]).toBeCloseTo(0.69, 12);
  });

  it('without a pose uses the exchanged hand label; absent world leaves the fields off', () => {
    const f = mediapipeResultToFrame({ hands: { landmarks: [hand([0.4, 0.5])], worldLandmarks: [world(3)], handedness: [[{ categoryName: 'Left', score: 1 }]] } }, 0);
    expect(f.hand_world_r![0]).toBe(3);
    expect(f.hand_r).not.toBeNull();
    expect('hand_world_l' in f).toBe(false);
    const g = mediapipeResultToFrame({ pose: pose([0.7, 0.5], [0.3, 0.5]), hands: { landmarks: [hand([0.71, 0.5])] } }, 0);
    expect(g.hand_l).not.toBeNull();
    expect('hand_world_l' in g).toBe(false);
    expect('hand_world_r' in g).toBe(false);
  });

  it('drops a malformed world set alone, with a note', () => {
    const notes: string[] = [];
    const f = mediapipeResultToFrame({ pose: pose([0.7, 0.5], [0.3, 0.5]), hands: { landmarks: [hand([0.71, 0.5])], worldLandmarks: [world(1).slice(0, 5)] } }, 0, { notes });
    expect(f.hand_l).not.toBeNull();
    expect(f.hand_world_l).toBeUndefined();
    expect(notes).toHaveLength(1);
  });

  it('survives write/read and unmirror (left/right exchanged, x negated)', () => {
    const f = mediapipeResultToFrame({ pose: pose([0.7, 0.5], [0.3, 0.5]), hands: { landmarks: [hand([0.71, 0.5])], worldLandmarks: [world(0.5)] } }, 0);
    const track = { format: 'sakugra.landmarks' as const, version: 1 as const, source: { kind: 'mediapipe_tasks', detail: '' }, image: { width: 100, height: 100 }, camera: { view_yaw_deg: 0, mirrored: true }, pose_layout: 'mediapipe_pose_33' as const, frames: [f] };
    const back = readLandmarks(writeLandmarks(track));
    expect(back.frames[0].hand_world_l).toHaveLength(N_HAND * 3);
    expect(back.frames[0].hand_world_r).toBeUndefined();
    const un = unmirrorLandmarks(back);
    expect(un.frames[0].hand_world_l).toBeUndefined();
    expect(un.frames[0].hand_world_r![0]).toBeCloseTo(-0.5, 12);
  });
});

describe('breakcore options', () => {
  const sum = (a: Float32Array): number => a.reduce((s, v) => s + v, 0);

  it('a numeric seed and { seed } are byte-identical; default seed and bpm are unchanged', () => {
    const a = synthesizeStarterBreakcoreStereo(6, 8000, 5);
    const b = synthesizeStarterBreakcoreStereo(6, 8000, { seed: 5 });
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true);
    expect(Buffer.from(a.right.buffer).equals(Buffer.from(b.right.buffer))).toBe(true);
    const d = synthesizeStarterBreakcoreStereo(6, 8000);
    const e = synthesizeStarterBreakcoreStereo(6, 8000, { bpm: 196 });
    const f = synthesizeStarterBreakcoreStereo(6, 8000, 196);
    expect(Buffer.from(d.left.buffer).equals(Buffer.from(e.left.buffer))).toBe(true);
    expect(Buffer.from(d.left.buffer).equals(Buffer.from(f.left.buffer))).toBe(true);
  });

  it('bpm moves the onsets', () => {
    const sr = 8000;
    const fast = synthesizeStarterBreakcoreStereo(10.5, sr, { bpm: 196 });
    const slow = synthesizeStarterBreakcoreStereo(10.5, sr, { bpm: 140 });
    expect(sum(fast.left)).not.toBe(sum(slow.left));
    const gap = (m: Float32Array): number => {
      const t = analyzeBreakcorePcm(m, sr).transients.filter((x) => x.t > 4.4 && x.t < 10);
      const d = t.slice(1).map((x, i) => x.t - t[i].t).filter((x) => x > 0.03);
      return d.reduce((s, v) => s + v, 0) / Math.max(1, d.length);
    };
    expect(gap(slow.mono)).toBeGreaterThan(gap(fast.mono));
  });

  it('analyze: defaults are unchanged; thresholdRatio and percentile change detection', () => {
    const sr = 8000;
    const { mono } = synthesizeStarterBreakcoreStereo(10.5, sr);
    const base = analyzeBreakcorePcm(mono, sr);
    expect(analyzeBreakcorePcm(mono, sr, 60, 160, { thresholdRatio: 0.3, percentile: 0.985 })).toEqual(base);
    expect(analyzeBreakcorePcm(mono, sr, 60, 160, {})).toEqual(base);
    const strict = analyzeBreakcorePcm(mono, sr, 60, 160, { thresholdRatio: 0.8 });
    const loose = analyzeBreakcorePcm(mono, sr, 60, 160, { thresholdRatio: 0.05 });
    expect(strict.transients.length).toBeLessThan(base.transients.length);
    expect(loose.transients.length).toBeGreaterThanOrEqual(base.transients.length);
    expect(strict.transients.every((x) => x.strength >= 0.8)).toBe(true);
    const lowP = analyzeBreakcorePcm(mono, sr, 60, 160, { percentile: 0.8 });
    expect(lowP.envelopes.snare).not.toEqual(base.envelopes.snare);
  });
});
