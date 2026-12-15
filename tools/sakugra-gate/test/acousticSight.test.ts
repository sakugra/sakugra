/** Acoustic sight plate (Sound Law S4.2): WAV decode, the forensic metrics on known mixes, and the PNG. */
import { describe, expect, it } from 'vitest';
import { decodePng, sha256Hex } from '@sakugra/contracts';
import { ACOUSTIC_SIGHT_SIZE, decodeWav, measureAcousticSight, renderAcousticSightPlate } from '../src/index.ts';

const SR = 48000;

function wav(chans: Float32Array[], fmt: 1 | 3 | 0xfffe, bits: number, sub: 1 | 3 = 1): Uint8Array {
  const n = chans[0].length, c = chans.length, size = bits / 8, fmtLen = fmt === 0xfffe ? 40 : 16;
  const out = new Uint8Array(12 + 8 + fmtLen + 8 + n * c * size);
  const dv = new DataView(out.buffer);
  const tag = (o: number, s: string) => [...s].forEach((ch, i) => (out[o + i] = ch.charCodeAt(0)));
  tag(0, 'RIFF'); dv.setUint32(4, out.length - 8, true); tag(8, 'WAVE');
  tag(12, 'fmt '); dv.setUint32(16, fmtLen, true); dv.setUint16(20, fmt, true); dv.setUint16(22, c, true);
  dv.setUint32(24, SR, true); dv.setUint32(28, SR * c * size, true); dv.setUint16(32, c * size, true); dv.setUint16(34, bits, true);
  if (fmt === 0xfffe) { dv.setUint16(36, 22, true); dv.setUint16(38, bits, true); dv.setUint16(44, sub, true); }
  const d = 20 + fmtLen;
  tag(d, 'data'); dv.setUint32(d + 4, n * c * size, true);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < c; k++) {
      const o = d + 8 + (i * c + k) * size, x = chans[k][i];
      if (fmt === 3 || sub === 3) dv.setFloat32(o, x, true);
      else if (bits === 8) out[o] = Math.round(x * 127) + 128;
      else if (bits === 16) dv.setInt16(o, Math.round(x * 32767), true);
      else { const v = Math.round(x * 8388607); out[o] = v & 255; out[o + 1] = (v >> 8) & 255; out[o + 2] = (v >> 16) & 255; }
    }
  }
  return out;
}

let seed = 1;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 2147483648 - 1;
};
function biquad(x: Float32Array, type: 'hp' | 'lp', f: number): Float32Array {
  const w = (2 * Math.PI * f) / SR, al = Math.sin(w) / 1.414, c = Math.cos(w);
  const [b0, b1, b2] = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - al) * y2) / (1 + al);
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const chain = (x: Float32Array, ...f: ['hp' | 'lp', number][]) => f.reduce((a, [t, hz]) => biquad(a, t, hz), x);

/** S2 reference: dynamic arc, mono sub, wide air, 3 x (120 ms vacuum -> dry snap + blooming body/sub). */
function crispyMix(): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const n = SR * 12, L = new Float32Array(n), R = new Float32Array(n);
  const noise = () => Float32Array.from({ length: n }, rnd);
  const airL = chain(noise(), ['hp', 8500], ['hp', 8500]), airR = chain(noise(), ['hp', 8500], ['hp', 8500]);
  const snap = chain(noise(), ['hp', 2600], ['hp', 2600], ['lp', 6500], ['lp', 6500]);
  const hits = [4, 8, 10.5];
  let sub = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let g = (0.06 + 0.94 * Math.min(1, t / 8) ** 2) * (t > 11 ? Math.max(0, 12 - t) : 1);
    for (const h of hits) g *= t >= h - 0.12 && t < h ? 0 : t >= h && t < h + 0.2 ? (t - h) / 0.2 : 1;
    sub += (2 * Math.PI * 48) / SR;
    let bl = 0, br = 0;
    for (const f of [196, 247, 294, 392, 494]) for (let k = 1; k <= 5; k++) {
      bl += Math.sin(2 * Math.PI * f * 1.003 * k * t) / k;
      br += Math.sin(2 * Math.PI * f * 0.997 * k * t) / k;
    }
    const tick = 0.6 * Math.exp(-((t * 4) % 1) / 0.048) * snap[i];
    L[i] = g * (0.2 * Math.sin(sub) + 0.07 * bl + tick + 0.13 * airL[i]);
    R[i] = g * (0.2 * Math.sin(sub) + 0.07 * br + tick + 0.13 * airR[i]);
  }
  for (const h of hits) {
    let sp = 0;
    for (let k = 0, i = h * SR; k < SR * 0.6; k++, i++) {
      const t = k / SR, bloom = 1 - Math.exp(-t / 0.012);
      sp += (2 * Math.PI * (40 + 45 * Math.exp(-t / 0.08))) / SR;
      const mono = 16 * Math.exp(-t / 0.004) * snap[i] + bloom * (0.6 * Math.exp(-t / 0.25) * Math.sin(sp) + 0.5 * Math.exp(-t / 0.06) * Math.sin(2 * Math.PI * 180 * t));
      const air = 0.4 * Math.exp(-t / 0.09);
      L[i] += mono + air * airL[i];
      R[i] += mono + air * airR[i];
    }
  }
  let pk = 0;
  for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  return { left: L.map((x) => (x * 0.89) / pk), right: R.map((x) => (x * 0.89) / pk), sampleRate: SR };
}

/** P1-P4 failure shape: 55 Hz drone detuned L/R (wide sub), narrow mono air hiss, flat loudness. */
function muddyMix(): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const n = SR * 8, L = new Float32Array(n), R = new Float32Array(n);
  const hiss = chain(Float32Array.from({ length: n }, rnd), ['hp', 9000]);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const body = 0.05 * Math.sin(2 * Math.PI * 220 * t);
    L[i] = 0.4 * Math.sin(2 * Math.PI * 55 * t) + 0.2 * Math.sin(2 * Math.PI * 110 * t) + body + 0.01 * hiss[i];
    R[i] = 0.4 * Math.sin(2 * Math.PI * 55.33 * t + 1) + 0.2 * Math.sin(2 * Math.PI * 110.6 * t) + body + 0.01 * hiss[i];
  }
  return { left: L, right: R, sampleRate: SR };
}

describe('decodeWav', () => {
  const l = Float32Array.from({ length: 64 }, (_, i) => Math.sin(i / 3) * 0.8);
  const r = l.map((x) => -x / 2);
  it.each([
    ['8-bit PCM', wav([l, r], 1, 8), 1 / 64],
    ['16-bit PCM', wav([l, r], 1, 16), 1e-4],
    ['24-bit PCM (WAVE_FORMAT_EXTENSIBLE)', wav([l, r], 0xfffe, 24), 1e-6],
    ['32-bit float', wav([l, r], 3, 32), 1e-7],
    ['32-bit float (extensible)', wav([l, r], 0xfffe, 32, 3), 1e-7],
  ])('%s round-trips both channels', (_name, bytes, tol) => {
    const d = decodeWav(bytes);
    expect(d.sampleRate).toBe(SR);
    for (let i = 0; i < 64; i++) {
      expect(Math.abs(d.left[i] - l[i])).toBeLessThanOrEqual(tol);
      expect(Math.abs(d.right![i] - r[i])).toBeLessThanOrEqual(tol);
    }
  });
  it('reads mono and rejects non-WAV bytes', () => {
    expect(decodeWav(wav([l], 1, 16)).right).toBeUndefined();
    expect(() => decodeWav(new Uint8Array(64))).toThrow(/not a RIFF/);
  });
});

describe('acoustic sight metrics', () => {
  it('a dry 10 ms hit out of silence clears the 7.5 dB crest; a 40 ms swell does not', () => {
    const hit = new Float32Array(SR), swell = new Float32Array(SR);
    for (let i = 0; i < SR / 2; i++) {
      const t = i / SR;
      hit[SR / 2 + i] = 0.8 * Math.exp(-t / 0.005) * rnd();
      swell[SR / 2 + i] = 0.8 * Math.min(1, t / 0.04) * Math.exp(-t / 0.2) * rnd();
    }
    expect(measureAcousticSight({ left: hit, sampleRate: SR }).maxTransientCrestDb).toBeGreaterThanOrEqual(7.5);
    expect(measureAcousticSight({ left: swell, sampleRate: SR }).maxTransientCrestDb).toBeLessThan(7.5);
  });

  it('flags the muddy, upside-down P1-P4 shape', () => {
    const m = measureAcousticSight(muddyMix());
    expect(m.sub250Pct).toBeGreaterThan(85);
    expect(m.subSideMidDb).toBeGreaterThan(-24);
    expect(m.airSideMidDb).toBeLessThan(-4);
    expect(m.invertedWidth).toBe(true);
    expect(m.lraLu).toBeLessThan(8);
    expect(m.spectralPass).toBe(false);
    expect(m.pass).toBe(false);
    expect(m.failures.join('\n')).toMatch(/spectral\.sub250_pct.*\n(.*\n)*stereo\.sub_side_mid_db/);
  });

  it('passes the S2 reference mix and finds its three 120 ms vacuums', () => {
    const m = measureAcousticSight(crispyMix());
    expect(m.failures).toEqual([]);
    expect(m.pass).toBe(true);
    expect(m.subSideMidDb).toBeLessThanOrEqual(-24);
    expect(m.airSideMidDb).toBeGreaterThanOrEqual(-4);
    expect(m.vacuums.map((v) => v.hitSec.toFixed(1))).toEqual(['4.0', '8.0', '10.5']);
    for (const v of m.vacuums) expect((v.endSec - v.startSec) * 1000 + 5).toBeGreaterThanOrEqual(110);
  });
});

describe('renderAcousticSightPlate', () => {
  it('encodes a deterministic 1600x1120 PNG whose report matches measureAcousticSight', () => {
    const mix = muddyMix();
    const a = renderAcousticSightPlate(mix, { title: 'muddy' });
    const b = renderAcousticSightPlate(mix, { title: 'muddy' });
    expect(a.report.sha256).toBe(b.report.sha256);
    expect(a.report.sha256).toBe(sha256Hex(a.png));
    expect(a.report.pngBytes).toBe(a.png.length);
    const img = decodePng(a.png);
    expect([img.width, img.height]).toEqual([ACOUSTIC_SIGHT_SIZE.width, ACOUSTIC_SIGHT_SIZE.height]);
    const { pngBytes, sha256, ...metrics } = a.report;
    expect(metrics).toEqual(measureAcousticSight(mix));
    // also accepts WAV bytes
    expect(renderAcousticSightPlate(wav([mix.left, mix.right], 3, 32), { title: 'muddy' }).report.sha256).toBe(a.report.sha256);
  });
});
