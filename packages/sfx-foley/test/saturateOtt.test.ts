import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PI, clamp, cos, log, pow, sha256Hex, sin, type MixPlanDuck } from '@sakugra/contracts';
import {
  OVERSAMPLE_TAPS_PER_PHASE,
  createPolyphaseOversampler,
  loadDspKernel,
  oversampleDown,
  oversampleUp,
  type DspWasmManifest,
} from '../src/music/engine/dsp/index.ts';
import {
  SATURATE_MODES,
  applyOttInPlace,
  applyPlanDuck,
  applySaturateInPlace,
  buildPlanDuckEnvelope,
  createBuiltinEffectRegistry,
  crushEffect,
  evalSaturateShape,
  type SaturateMode,
} from '../src/music/engine/fx/index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = resolve(HERE, '..', 'src', 'music', 'engine');
const REPO = resolve(HERE, '..', '..', '..');
const SR = 48000;

const sine = (n: number, hz: number, amp: number, phase = 0): Float64Array =>
  Float64Array.from({ length: n }, (_, i) => amp * sin((2 * PI * hz * i) / SR + phase));
const rms = (x: Float64Array, a = 0, b = x.length): number => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
const db = (v: number): number => (20 * log(v)) / 2.302585092994046;
const bytes = (...xs: Float64Array[]): Uint8Array => {
  const out = new Uint8Array(xs.reduce((s, x) => s + x.byteLength, 0));
  let o = 0;
  for (const x of xs) {
    out.set(new Uint8Array(x.buffer, x.byteOffset, x.byteLength), o);
    o += x.byteLength;
  }
  return out;
};

/** In-place radix-2 FFT power spectrum (`n` power of two). */
function powerSpectrum(x: Float64Array): Float64Array {
  const n = x.length;
  const re = Float64Array.from(x, (v, i) => v * (0.5 - 0.5 * cos((2 * PI * i) / n)));
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = cos(ang * k);
        const wi = sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, k) => re[k] * re[k] + im[k] * im[k]);
}

const FFT_N = 32768;
const F0_BIN = 1013; // prime bin: aliases land between harmonics

/** Energy outside harmonic bins (+-3 bins, DC excluded) relative to total, in dB. */
function aliasDb(y: Float64Array): number {
  const p = powerSpectrum(y.subarray(y.length - FFT_N));
  let total = 0;
  let alias = 0;
  for (let k = 4; k < p.length; k++) {
    total += p[k];
    const h = Math.round(k / F0_BIN);
    if (h < 1 || Math.abs(k - h * F0_BIN) > 3) alias += p[k];
  }
  return 10 * Math.log10(alias / total);
}

function toneForAlias(amp: number): Float64Array {
  return sine(FFT_N + 8192, (F0_BIN * SR) / FFT_N, amp);
}

function naive(mode: SaturateMode, x: Float64Array, driveLin: number): Float64Array {
  return Float64Array.from(x, (v) => evalSaturateShape(mode, v * driveLin));
}

function saturated(mode: SaturateMode, x: Float64Array, driveDb: number, oversample: 4 | 8, extra = {}): Float64Array {
  const l = x.slice();
  const r = x.slice();
  applySaturateInPlace(l, r, { mode, driveDb, oversample, ...extra });
  return l;
}

describe('dsp/oversample: Kaiser polyphase round trip', () => {
  it('4x and 8x up->down is an exact integer delay of OVERSAMPLE_TAPS_PER_PHASE base samples', () => {
    for (const factor of [4, 8]) {
      const os = createPolyphaseOversampler(factor);
      expect(os.latency).toBe(OVERSAMPLE_TAPS_PER_PHASE);
      const x = sine(4096, 1000, 0.5);
      const up = new Float64Array(factor);
      const y = new Float64Array(x.length);
      for (let i = 0; i < x.length; i++) {
        oversampleUp(os, x[i], up);
        y[i] = oversampleDown(os, up);
      }
      let err = 0;
      for (let i = 1000; i < x.length; i++) err = Math.max(err, Math.abs(y[i] - x[i - os.latency]));
      expect(err).toBeLessThan(1e-3);
    }
  });
});

describe('fx/saturate: 4x/8x oversampled distortion', () => {
  it('wavefold and asym_diode reject aliasing vs naive base-rate shaping (8x <= 4x << naive)', () => {
    const x = toneForAlias(0.9);
    const report: Record<string, number> = {};
    for (const mode of ['wavefold', 'asym_diode'] as const) {
      const driveDb = mode === 'wavefold' ? 10 : 18;
      const g = 10 ** (driveDb / 20);
      const aNaive = aliasDb(naive(mode, x, g));
      const a4 = aliasDb(saturated(mode, x, driveDb, 4));
      const a8 = aliasDb(saturated(mode, x, driveDb, 8));
      report[`${mode}:naive`] = aNaive;
      report[`${mode}:4x`] = a4;
      report[`${mode}:8x`] = a8;
      // Measured: wavefold -30.1 / -57.1 / -69.6 dB, asym_diode -33.0 / -75.1 / -93.0 dB.
      expect(a4, JSON.stringify(report)).toBeLessThan(aNaive - 20);
      expect(a8, JSON.stringify(report)).toBeLessThan(a4 - 8);
    }
    expect(report['asym_diode:4x']).toBeLessThan(-70);
    expect(report['wavefold:8x']).toBeLessThan(-65);
  });

  it('parallel mix is phase-aligned with the dry path (no comb) and latency-compensated', () => {
    // hard_clip at 0 dB drive and |x| < 1 is linear, so wet == dry: any misalignment would comb.
    for (const hz of [1000, 9000, 17000]) {
      const x = sine(9600, hz, 0.4);
      const y = saturated('hard_clip', x, 0, 4, { mix: 0.5 });
      let err = 0;
      for (let i = 200; i < x.length - 200; i++) err = Math.max(err, Math.abs(y[i] - x[i]));
      expect(err, `${hz} Hz`).toBeLessThan(2e-3);
      expect(Math.abs(db(rms(y, 200, 9400) / rms(x, 200, 9400)))).toBeLessThan(0.02);
    }
    // soft_adaa2 small-signal (slope 1) at 50% mix matches its one-high-rate-sample delayed dry.
    const x = sine(9600, 3000, 0.002);
    const y = saturated('soft_adaa2', x, 0, 8, { mix: 0.5 });
    expect(Math.abs(db(rms(y, 400, 9200) / rms(x, 400, 9200)))).toBeLessThan(0.05);
    // An impulse comes back at the same index.
    const imp = new Float64Array(512);
    imp[200] = 0.5;
    const yi = saturated('hard_clip', imp, 0, 8, { mix: 0.5 });
    let arg = 0;
    for (let i = 0; i < yi.length; i++) if (Math.abs(yi[i]) > Math.abs(yi[arg])) arg = i;
    expect(arg).toBe(200);
  });

  it('every mode is finite, bounded, and 2x bit-exact; dampHz removes HF; registry has saturate/ott', () => {
    const x = sine(4800, 220, 0.8);
    for (const mode of SATURATE_MODES) {
      const a = saturated(mode, x, 18, 4);      const b = saturated(mode, x, 18, 4);
      expect(sha256Hex(bytes(a))).toBe(sha256Hex(bytes(b)));
      expect(a.every(Number.isFinite)).toBe(true);
      expect(Math.max(...a.map(Math.abs))).toBeLessThan(2);
    }
    const bright = saturated('hard_clip', x, 36, 4);
    const damped = saturated('hard_clip', x, 36, 4, { dampHz: 1000 });
    const hf = (y: Float64Array): number => {
      const d = Float64Array.from({ length: y.length - 1 }, (_, i) => y[i + 1] - y[i]);
      return rms(d, 400, d.length - 400);
    };
    expect(hf(damped)).toBeLessThan(hf(bright) * 0.6);

    const reg = createBuiltinEffectRegistry();
    for (const k of ['saturate', 'ott', 'multiband_ott', 'crush', 'plan_duck']) expect(reg.has(k), k).toBe(true);
    const l = x.slice();
    const r = x.slice();
    reg.get('saturate')!.process(l, r, { kind: 'saturate', version: 1, params: { mode: 3, driveDb: 12, oversample: 8 } });
    expect(sha256Hex(bytes(l))).toBe(sha256Hex(bytes(saturated('wavefold', x, 12, 8))));
  });
});

describe('fx/ott: 3-band LR4 upward/downward OTT', () => {
  const run = (x: Float64Array, params = {}): Float64Array => {
    const l = x.slice();
    const r = x.slice();
    applyOttInPlace(l, r, params);
    return l;
  };
  const gainDb = (amp: number, hz = 1000, params = {}): number => {
    const x = sine(SR, hz, amp);
    return db(rms(run(x, params), SR / 2) / rms(x, SR / 2));
  };

  it('downward-compresses loud, lifts quiet, and gates the silent tail below -55 dB', () => {
    expect(gainDb(0.9)).toBeLessThan(-6);
    expect(gainDb(0.01)).toBeGreaterThan(3);
    expect(gainDb(0.01)).toBeLessThanOrEqual(12.05);
    // -64 dBFS tail sits below the -55 dB floor: no upward lift at all.
    expect(Math.abs(gainDb(0.00063))).toBeLessThan(0.05);
    // Digital silence after a burst returns to exact zero (no lifted noise).
    const burst = new Float64Array(SR);
    burst.set(sine(SR / 4, 440, 0.5));
    expect(run(burst).subarray(SR - 100).every((v) => Math.abs(v) < 1e-12)).toBe(true);
  });

  it('per-band thresholds/ratios are independent; partial depth is comb-free (all-pass dry)', () => {
    const highOnly = { high: { downThreshDb: -40, downRatio: 10 } };
    expect(gainDb(0.3, 8000, highOnly)).toBeLessThan(gainDb(0.3, 8000) - 6);
    expect(Math.abs(gainDb(0.3, 500, highOnly) - gainDb(0.3, 500))).toBeLessThan(0.1);
    // Unity band gains at 50% depth: the blend must equal the flat all-pass sum at every frequency.
    const neutral = { depth: 0.5, downRatio: 1, upRatio: 1 };
    for (const hz of [60, 88, 300, 2500, 9000]) expect(Math.abs(gainDb(0.3, hz, neutral)), `${hz} Hz`).toBeLessThan(0.05);
  });

  it('timeScale and depth shape the response; 2x bit-exact', () => {
    const x = sine(SR / 2, 150, 0.7);
    const a = run(x, { timeScale: 0.5, depth: 0.7 });
    expect(sha256Hex(bytes(a))).toBe(sha256Hex(bytes(run(x, { timeScale: 0.5, depth: 0.7 }))));
    expect(sha256Hex(bytes(a))).not.toBe(sha256Hex(bytes(run(x, { timeScale: 2, depth: 0.7 }))));
    expect(sha256Hex(bytes(run(x, { depth: 0 })))).toBe(sha256Hex(bytes(x)));
  });
});

describe('fx/crush: v1 parity + filters + seeded TPDF dither', () => {
  function legacyCrush(l: Float64Array, r: Float64Array, bits: number, holdLen: number, mix: number): void {
    const levels = pow(2, bits - 1);
    const inv = 1 / levels;
    let hl = 0;
    let hr = 0;
    let c = 0;
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      const b = r[i];
      if (c === 0) {
        hl = Math.round(clamp(a, -1, 1) * levels) * inv;
        hr = Math.round(clamp(b, -1, 1) * levels) * inv;
      }
      c++;
      if (c >= holdLen) c = 0;
      l[i] = a + (hl - a) * mix;
      r[i] = b + (hr - b) * mix;
    }
  }

  it('default v1 params stay byte-identical to the legacy loop', () => {
    const x = sine(4800, 330, 0.7);
    const y = sine(4800, 550, 0.6, 1);
    for (const [bits, ds, mix] of [[6, 4, 1], [12, 4, 1], [8, 3, 0.6], [16, 1, 0.25]] as const) {
      const l = x.slice();
      const r = y.slice();
      crushEffect.process(l, r, { kind: 'crush', version: 1, params: { bits, downsample: ds, mix } });
      const el = x.slice();
      const er = y.slice();
      legacyCrush(el, er, bits, ds, mix);
      expect(sha256Hex(bytes(l, r))).toBe(sha256Hex(bytes(el, er)));
      // Explicitly disabled extras take the same v1 path.
      const l2 = x.slice();
      const r2 = y.slice();
      crushEffect.process(l2, r2, { kind: 'crush', version: 1, params: { bits, downsample: ds, mix, preFilterHz: 0, postFilterHz: 0, ditherBits: 0 } });
      expect(sha256Hex(bytes(l2, r2))).toBe(sha256Hex(bytes(el, er)));
    }
  });

  it('TPDF dither linearises sub-LSB signals, is seed-deterministic, and filters smooth the staircase', () => {
    const lsb = 1 / 128; // bits = 8
    const dc = new Float64Array(SR).fill(0.3 * lsb);
    const crush = (params: Record<string, number>): [Float64Array, Float64Array] => {
      const l = dc.slice();
      const r = dc.slice();
      crushEffect.process(l, r, { kind: 'crush', version: 1, params: { bits: 8, downsample: 1, ...params } });
      return [l, r];
    };
    const mean = (v: Float64Array): number => v.reduce((s, a) => s + a, 0) / v.length;
    expect(mean(crush({})[0])).toBe(0);
    const [dl, dr] = crush({ ditherBits: 1, ditherSeed: 7 });
    expect(Math.abs(mean(dl) - 0.3 * lsb)).toBeLessThan(0.03 * lsb);
    expect(Math.max(...dl.map((v) => Math.abs(v / lsb)))).toBeLessThanOrEqual(2);
    expect(sha256Hex(bytes(dl, dr))).toBe(sha256Hex(bytes(...crush({ ditherBits: 1, ditherSeed: 7 }))));
    expect(sha256Hex(bytes(dl, dr))).not.toBe(sha256Hex(bytes(...crush({ ditherBits: 1, ditherSeed: 8 }))));

    const x = sine(9600, 440, 0.8);
    const steps = (params: Record<string, number>): number => {
      const l = x.slice();
      const r = x.slice();
      crushEffect.process(l, r, { kind: 'crush', version: 1, params: { bits: 4, downsample: 8, ...params } });
      const d = Float64Array.from({ length: l.length - 1 }, (_, i) => l[i + 1] - l[i]);
      return rms(d, 1000, d.length);
    };
    expect(steps({ postFilterHz: 2000 })).toBeLessThan(steps({}) * 0.5);
    expect(steps({ preFilterHz: 1500 })).not.toBe(steps({}));
  });
});

describe('fx/planDuck: pump curves + LR4 band split', () => {
  const base: MixPlanDuck = { target: 'music', onsets: [4800], depthCdB: -1200, leadSamples: 0, holdSamples: 960, releaseSamples: 4800 };
  const minGain = 10 ** (-12 / 20);
  const at = (duck: MixPlanDuck, i: number): number => buildPlanDuckEnvelope(SR / 4, [duck])[i];

  it('cosine == raised_cosine (v1 bytes); exp/power/mseg follow their shapes', () => {
    const cosEnv = buildPlanDuckEnvelope(SR / 4, [base]);
    expect(sha256Hex(bytes(buildPlanDuckEnvelope(SR / 4, [{ ...base, curve: 'cosine' }])))).toBe(sha256Hex(bytes(cosEnv)));
    const rc = { ...base, curve: 'raised_cosine' } as unknown as MixPlanDuck;
    expect(sha256Hex(bytes(buildPlanDuckEnvelope(SR / 4, [rc])))).toBe(sha256Hex(bytes(cosEnv)));

    const mid = 4800 + 960 + 2400; // release midpoint
    expect(at(base, mid)).toBeCloseTo(minGain + (1 - minGain) * 0.5, 9);
    const k = 4;
    expect(at({ ...base, curve: 'exp', curvePower: k }, mid)).toBeCloseTo(minGain + (1 - minGain) * ((1 - Math.exp(-k / 2)) / (1 - Math.exp(-k))), 9);
    expect(at({ ...base, curve: 'power', curvePower: 3 }, mid)).toBeCloseTo(minGain + (1 - minGain) * 0.125, 9);
    const mseg: MixPlanDuck = { ...base, curve: 'mseg', mseg: [{ t: 0, v: 1 }, { t: 0.25, v: 0 }, { t: 1, v: 1 }] };
    const span = 960 + 4800;
    expect(at(mseg, 4800 + Math.round(0.25 * span))).toBeCloseTo(minGain, 6);
    expect(at(mseg, 4800 + Math.round(0.625 * span))).toBeCloseTo(minGain + (1 - minGain) * 0.5, 3);
    expect(at(mseg, 4799)).toBe(1);
  });

  it('bandSplitHz ducks the low band while highs stay open (highBandDepthCdB optional)', () => {
    const split: MixPlanDuck = { ...base, holdSamples: 9600, bandSplitHz: 200 };
    const hold = [4800 + 480, 4800 + 9600 - 480] as const;
    const duckRatio = (hz: number, duck: MixPlanDuck): number => {
      const x = sine(SR / 2, hz, 0.5);
      const l = x.slice();
      const r = x.slice();
      applyPlanDuck(l, r, [duck]);
      return db(rms(l, ...hold) / rms(x, ...hold));
    };
    expect(duckRatio(50, split)).toBeLessThan(-10);
    expect(Math.abs(duckRatio(8000, split))).toBeLessThan(0.3);
    expect(duckRatio(8000, { ...split, highBandDepthCdB: -600 })).toBeLessThan(-5);
  });
});

describe('dsp/wasmKernel: verified dual-backend loader', () => {
  // (module (func (export "dbl") (param f64) (result f64) local.get 0 local.get 0 f64.add))
  const WASM = Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x06, 0x01, 0x60, 0x01, 0x7c, 0x01, 0x7c, 0x03, 0x02, 0x01, 0x00,
    0x07, 0x07, 0x01, 0x03, 0x64, 0x62, 0x6c, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20, 0x00, 0xa0, 0x0b,
  ]);
  const ts = (x: number): number => x + x;
  const manifest: DspWasmManifest = { schema: 'sakugra.dspwasm/1', kernels: [{ name: 'dbl', file: 'dbl.wasm', sha256: sha256Hex(WASM) }] };
  const bind = (inst: WebAssembly.Instance) => inst.exports.dbl as (x: number) => number;

  it('falls back to the TS kernel without bytes and runs verified wasm bit-identically', () => {
    const fb = loadDspKernel('dbl', ts);
    expect(fb.backend).toBe('ts');
    expect(fb.sha256).toBeNull();
    const k = loadDspKernel('dbl', ts, WASM, { manifest, bind });
    expect(k.backend).toBe('wasm');
    expect(k.sha256).toBe(sha256Hex(WASM));
    for (const v of [0.1, -3.75, 1e-300, 123456.789]) expect(Object.is(k.run(v), fb.run(v))).toBe(true);
  });

  it('refuses tampered bytes, missing manifest entries, and unbound modules', () => {
    const bad = WASM.slice();
    bad[bad.length - 2] = 0xa2; // f64.add -> f64.mul
    expect(() => loadDspKernel('dbl', ts, bad, { manifest, bind })).toThrow(/SHA-256 mismatch/);
    expect(() => loadDspKernel('other', ts, WASM, { manifest, bind })).toThrow(/no manifest entry/);
    expect(() => loadDspKernel('dbl', ts, WASM, { bind })).toThrow(/without a manifest/);
    expect(() => loadDspKernel('dbl', ts, WASM, { manifest })).toThrow(/bind/);
    expect(loadDspKernel('dbl', ts, WASM, { expectedSha256: sha256Hex(WASM).toUpperCase(), bind }).backend).toBe('wasm');
  });
});

describe('Wave M1a hygiene: browser-safe, deterministic, sized sources', () => {
  const files = ['dsp', 'fx', 'faust']
    .flatMap((d) => readdirSync(join(ENGINE, d)).map((f) => join(ENGINE, d, f)))
    .filter((f) => statSync(f).isFile());

  it('dsp/ and fx/ modules contain zero node-colon imports, Math.random, or OS transcendentals', () => {
    const ts = files.filter((f) => f.endsWith('.ts'));
    expect(ts.some((f) => f.endsWith('wasmKernel.ts'))).toBe(true);
    expect(ts.some((f) => f.endsWith('saturate.ts'))).toBe(true);
    for (const f of ts) {
      const src = readFileSync(f, 'utf8');
      expect(src.includes('node' + ':'), f).toBe(false);
      expect(src, f).not.toMatch(/Math\.random|Math\.(sin|cos|tan|asin|acos|atan2?|exp|expm1|log\w*|pow|tanh|sinh|cosh|hypot|cbrt)\(/);
    }
  });

  it('every engine dsp/fx/faust source is <= 35 KB, LF-only; the three wasm sources exist', () => {
    for (const f of files) {
      expect(statSync(f).size, f).toBeLessThanOrEqual(35 * 1024);
      expect(readFileSync(f, 'utf8').includes('\r'), f).toBe(false);
    }
    for (const k of ['saturate4x', 'ott3band', 'ladderZdf']) {
      expect(readFileSync(join(ENGINE, 'faust', `${k}.dsp`), 'utf8')).toMatch(/import\("stdfaust\.lib"\)/);
    }
  });

  it('build-dsp-wasm.sh targets wasm-i -double and fails gracefully without faust', () => {
    const script = join(REPO, 'tools', 'build-dsp-wasm.sh');
    const src = readFileSync(script, 'utf8');
    expect(src).toMatch(/-lang wasm-i -double/);
    expect(src).toMatch(/sudo pacman -S faust/);
    expect(spawnSync('bash', ['-n', script]).status).toBe(0);
    const hasFaust = spawnSync('bash', ['-c', 'command -v faust']).status === 0;
    if (!hasFaust) {
      const r = spawnSync('bash', [script], { encoding: 'utf8' });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/sudo pacman -S faust/);
    }
  });
});
