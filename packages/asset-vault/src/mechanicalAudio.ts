/**
 * Wave 1B zero-AI mechanical foley for the cordless-drill teardown. Phase accumulators only,
 * integer-hash noise (`hash01`), detMath transcendentals, one-pole filters, no per-sample
 * saturation: peaks are set by one final linear gain (<= -1 dBTP) after mean removal.
 */
import { DRILL_TIMELINE, type DrillKinematicsState } from './p6/mechanicalTypes.ts';
import { PI, TAU, cos, exp, hash01, sin } from './p1/det.ts';

const PEAK = 0.88; // < 0.891 (-1.0 dBTP)

/** One-pole low-pass coefficient for cutoff `fc`. */
const lpA = (fc: number, sr: number): number => exp((-TAU * fc) / sr);

/** Signed hashed noise in [-1, 1). */
const noise = (i: number, seed: number): number => hash01(i, 0, seed) * 2 - 1;

/** Cascaded 2x one-pole band-pass (lp(hi) - lp(lo)) over a noise stream. Stateful closure. */
function bandNoise(lo: number, hi: number, sr: number, seed: number): (i: number) => number {
  const aH = lpA(hi, sr), aL = lpA(lo, sr);
  let h1 = 0, h2 = 0, l1 = 0, l2 = 0;
  return (i) => {
    const x = noise(i, seed);
    h1 = (1 - aH) * x + aH * h1; h2 = (1 - aH) * h1 + aH * h2;
    l1 = (1 - aL) * x + aL * l1; l2 = (1 - aL) * l1 + aL * l2;
    return (h2 - l2) * 2.2;
  };
}

/** Raised-cosine fade-in/out window value for sample i of n. */
function edge(i: number, n: number, inN: number, outN: number): number {
  let g = 1;
  if (i < inN) g *= 0.5 - 0.5 * cos((PI * i) / inN);
  if (i >= n - outN) g *= 0.5 - 0.5 * cos((PI * (n - 1 - i)) / outN);
  return g;
}

/** Remove the mean, then scale linearly so the absolute peak is exactly `PEAK`. */
function finish(x: Float32Array): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m += x[i];
  m /= x.length;
  let pk = 0;
  for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i] - m));
  const g = pk > 0 ? PEAK / pk : 0;
  for (let i = 0; i < x.length; i++) x[i] = (x[i] - m) * g;
  return x;
}

/** Brushed DC motor whine: 256 Hz commutator fundamental, armature-slot harmonics, 3.5..9 kHz brush fizz. */
export function renderDcMotorWhine(seconds = 0.28, sr = 48000): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const f0 = 15360 / 60;
  const amps = [1, 0.34, 0.5, 0.2, 0.3, 0.12, 0.16, 0.07, 0.09, 0.05, 0.06, 0.03]; // odd slot harmonics lead
  const fizz = bandNoise(3500, 9000, sr, 0x6d0f);
  const inN = Math.round(0.02 * sr), outN = Math.round(0.04 * sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const wob = 1 + 0.18 * sin(TAU * 7 * (i / sr)); // gentle brush-contact amplitude flutter
    let s = 0;
    for (let k = 0; k < amps.length; k++) s += amps[k] * sin(ph * (k + 1) + k * 0.7);
    s = s * 0.42 + 0.22 * wob * fizz(i);
    out[i] = s * edge(i, n, inN, outN);
    ph += (TAU * f0) / sr;
    if (ph > TAU) ph -= TAU;
  }
  return finish(out);
}

/** S2 clutch detent snap: dry steel click, damped 480 Hz collar body, brief 10..16 kHz sparkle. */
export function renderClutchRatchetClick(seconds = 0.14, sr = 48000): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const click = bandNoise(3500, 9500, sr, 0xc1c4);
  const sp = bandNoise(10000, 16000, sr, 0x5ba7);
  const outN = Math.round(0.02 * sr);
  let phB = 0, phR = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const att = 1 - exp(-t / 0.00015);
    const dry = click(i) * exp(-t / 0.0022) * att; // < 18 ms: ~-68 dB by 18 ms
    const ring = sin(phR) * exp(-t / 0.004) * att * 0.5; // steel pin ping
    const body = sin(phB) * exp(-t / 0.03) * (1 - exp(-t / 0.0006)) * 0.3;
    const spark = sp(i) * exp(-t / 0.0012) * att * 0.5;
    out[i] = (dry + ring + body + spark) * edge(i, n, 0, outN);
    phB += (TAU * 480) / sr;
    phR += (TAU * 6200) / sr;
  }
  return finish(out);
}

/** Tight 3-pulse chuck-jaw ratchet at 5 / 60 / 115 ms with 2.8, 5.9, 9.2 kHz steel overtones. */
export function renderChuckJawRatchet(seconds = 0.18, sr = 48000): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const click = bandNoise(2500, 10000, sr, 0xc4c0);
  const pulses = [{ t: 0.005, g: 1 }, { t: 0.06, g: 0.82 }, { t: 0.115, g: 0.68 }];
  const parts = [{ f: 2800, a: 0.5, tau: 0.005 }, { f: 5900, a: 0.4, tau: 0.0035 }, { f: 9200, a: 0.25, tau: 0.002 }];
  const outN = Math.round(0.015 * sr);
  const ph = new Float64Array(parts.length * pulses.length);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const nz = click(i);
    let s = 0;
    for (let p = 0; p < pulses.length; p++) {
      const dt = t - pulses[p].t;
      if (dt < 0) continue;
      const att = 1 - exp(-dt / 0.00012);
      s += pulses[p].g * att * nz * exp(-dt / 0.0018);
      for (let q = 0; q < parts.length; q++) {
        const idx = p * parts.length + q;
        s += pulses[p].g * att * parts[q].a * sin(ph[idx]) * exp(-dt / parts[q].tau);
        ph[idx] += (TAU * parts[q].f) / sr;
      }
    }
    out[i] = s * edge(i, n, 0, outN);
  }
  return finish(out);
}

/**
 * Continuous stereo motor bed tracking `motorRpm * speedScale`, interpolated per sample across
 * the 60 fps kinematics states. Fundamental/harmonics are identical in L and R (mono below
 * 120 Hz); only the > 2 kHz commutator fizz is decorrelated. Silent when `motorRpm <= 1`.
 */
export function renderContinuousMotorSweep(states: readonly DrillKinematicsState[], sr = 48000): { l: Float64Array; r: Float64Array } {
  const fps = DRILL_TIMELINE.fps;
  const n = states.length === 0 ? 0 : Math.round((states.length / fps) * sr);
  const l = new Float64Array(n), r = new Float64Array(n);
  if (n === 0) return { l, r };
  const amps = [0.4, 0.12, 0.2, 0.06, 0.08];
  const aHp = lpA(2000, sr), aBand = lpA(9000, sr);
  let hpL = 0, hpR = 0, bL = 0, bR = 0, ph = 0;
  const maxI = states.length - 1;
  for (let i = 0; i < n; i++) {
    const pos = Math.min((i / sr) * fps, maxI);
    const i0 = Math.floor(pos), i1 = Math.min(i0 + 1, maxI), fr = pos - i0;
    const r0 = states[i0].motorRpm, r1 = states[i1].motorRpm;
    const e0 = r0 <= 1 ? 0 : r0 * states[i0].speedScale, e1 = r1 <= 1 ? 0 : r1 * states[i1].speedScale;
    const rpm = e0 + (e1 - e0) * fr;
    if (rpm <= 1) { ph = 0; continue; } // silent; phase restarts at the next spin-up
    const lvl = Math.min(1, rpm / DRILL_TIMELINE.maxMotorRpm);
    const gate = Math.min(1, rpm / 600); // soft spin-up/down so gate edges never click
    const f = rpm / 60;
    let s = 0;
    for (let k = 0; k < amps.length; k++) s += amps[k] * sin(ph * (k + 1) + k * 0.7);
    // Decorrelated 2..9 kHz commutator width: noise low-passed at 9 kHz minus its 2 kHz low-pass.
    const xl = noise(i, 0x3a01), xr = noise(i, 0x3a02);
    bL = (1 - aBand) * xl + aBand * bL; bR = (1 - aBand) * xr + aBand * bR;
    hpL = (1 - aHp) * bL + aHp * hpL; hpR = (1 - aHp) * bR + aHp * hpR;
    const fz = 0.2 * lvl * gate;
    const amp = gate * (0.3 + 0.3 * lvl);
    l[i] = amp * s + fz * (bL - hpL);
    r[i] = amp * s + fz * (bR - hpR);
    ph += (TAU * f) / sr;
    if (ph > TAU) ph -= TAU;
  }
  return { l, r };
}
