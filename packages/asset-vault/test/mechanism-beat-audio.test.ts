import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MAX_VAULT_FILE_BYTES } from '../src/node.ts';
import { renderEscapementTripleTick, renderFreehubPawlSnap, renderPitchToBeatImpulseTrain, renderTourbillonEscapementTrain } from '../src/mechanismBeatAudio.ts';
import { renderCutawayParticlesRgba } from '../src/p6/mechanicalParticles.ts';
import type { CutawayParticleKind, MechanismImpulseEvent } from '../src/p6/mechanismBeatTypes.ts';

const SR = 48000;
const stats = (x: ArrayLike<number>) => {
  let pk = 0, sq = 0, sum = 0, bad = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) { bad++; continue; }
    pk = Math.max(pk, Math.abs(v)); sq += v * v; sum += v;
  }
  return { pk, bad, dc: sum / x.length, crestDb: 20 * Math.log10(pk / Math.sqrt(sq / x.length)) };
};
const sha = (x: Float32Array | Float64Array | Uint8Array) => createHash('sha256').update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)).digest('hex');
const bin = (x: ArrayLike<number>, f: number, from = 0, to = x.length) => {
  let re = 0, im = 0;
  for (let i = from; i < to; i++) { const w = (2 * Math.PI * f * i) / SR; re += x[i] * Math.cos(w); im += x[i] * Math.sin(w); }
  return re * re + im * im;
};
const ev = (sampleIndex: number, rateHz: number, kind: MechanismImpulseEvent['kind'] = 'ratchet_click', i = 0): MechanismImpulseEvent =>
  ({ sampleIndex, frame: 0, impulseIndex: i, stepIndex: i, rateHz, speedScale: 1, accent01: 0.8, kind });

describe('renderFreehubPawlSnap', () => {
  const a = renderFreehubPawlSnap();
  it('fits the vault, stays under -1 dBTP, DC-free, crisp and repeatable', () => {
    expect(44 + a.length * 2).toBeLessThanOrEqual(MAX_VAULT_FILE_BYTES);
    const s = stats(a);
    expect(s.bad).toBe(0);
    expect(s.pk).toBeLessThanOrEqual(0.895);
    expect(s.pk).toBeGreaterThan(0.5);
    expect(Math.abs(s.dc)).toBeLessThan(0.01);
    expect(s.crestDb).toBeGreaterThanOrEqual(8.5);
    expect(sha(renderFreehubPawlSnap())).toBe(sha(a));
  });
});

describe('renderPitchToBeatImpulseTrain', () => {
  const fast: MechanismImpulseEvent[] = [];
  for (let k = 0; k < 256; k++) fast.push(ev(Math.round((k * SR) / 256), 256, 'ratchet_click', k));
  const f = renderPitchToBeatImpulseTrain(fast, SR);

  it('has audible 256 Hz buzz energy at real speed', () => {
    expect(bin(f.l, 256)).toBeGreaterThan(bin(f.l, 320) * 4);
    expect(bin(f.l, 256)).toBeGreaterThan(bin(f.l, 400) * 4);
  });

  it('keeps peak, DC and finiteness in bounds', () => {
    for (const ch of [f.l, f.r]) {
      const s = stats(ch);
      expect(s.bad).toBe(0);
      expect(s.pk).toBeLessThanOrEqual(0.895);
      expect(Math.abs(s.dc)).toBeLessThan(0.01);
    }
  });

  it('lands slow-mo transients exactly on their sample index', () => {
    const idx = [4800, 28800, 52800];
    const evs = [ev(idx[0], 8, 'ratchet_click', 0), ev(idx[1], 4, 'ratchet_click', 1), ev(idx[2], 4, 'ratchet_click', 2)];
    const y = renderPitchToBeatImpulseTrain(evs, 72000);
    for (const i of idx) {
      let e = 0, pre = 0;
      for (let j = 0; j < 48; j++) { e += y.l[i + j] ** 2; pre += y.l[i - 48 + j] ** 2; }
      expect(pre).toBe(0);
      expect(e).toBeGreaterThan(1e-4);
    }
    expect(Math.max(...Array.from(y.l.subarray(idx[0], idx[0] + 96), Math.abs))).toBeGreaterThan(0.2);
  });

  it('is silent inside vacuum ranges and keeps stereo air out of the lows', () => {
    const evs = [ev(1000, 8, 'ratchet_click', 0), ev(5000, 8, 'ratchet_click', 1), ev(9000, 4, 'torque_lock', 2)];
    const y = renderPitchToBeatImpulseTrain(evs, 20000, { vacuumRanges: [[4000, 8000]] });
    for (let i = 4000; i < 8000; i++) { expect(y.l[i]).toBe(0); expect(y.r[i]).toBe(0); }
    expect(stats(y.l.subarray(8000)).pk).toBeGreaterThan(0.1);
    // side (L-R) energy at 65/110 Hz is negligible vs mid
    const side = y.l.map((v, i) => v - y.r[i]);
    const mid = y.l.map((v, i) => v + y.r[i]);
    expect(bin(side, 65) + bin(side, 110)).toBeLessThan((bin(mid, 65) + bin(mid, 110)) * 1e-6 + 1e-9);
  });

  it('torque_lock carries a 65 Hz mono thud', () => {
    const y = renderPitchToBeatImpulseTrain([ev(1000, 0, 'torque_lock')], 20000);
    expect(bin(y.l, 65)).toBeGreaterThan(bin(y.l, 200) * 4);
    expect(sha(y.l)).toBe(sha(y.r));
  });

  it('is bit-exact deterministic', () => {
    const g = renderPitchToBeatImpulseTrain(fast, SR);
    expect(sha(g.l)).toBe(sha(f.l));
    expect(sha(g.r)).toBe(sha(f.r));
  });
});

describe('renderCutawayParticlesRgba', () => {
  const W = 96, H = 96;
  const kinds: CutawayParticleKind[] = ['spark_snap', 'torque_flow', 'intake_cool', 'combustion_flash'];
  const count = (b: Uint8Array) => { let n = 0; for (let i = 3; i < b.length; i += 4) if (b[i] > 0) n++; return n; };
  for (const kind of kinds) {
    it(`${kind}: visible in life, empty outside, no #FFE845, deterministic`, () => {
      const trig = [{ frame: 10, originX01: 0.5, originY01: 0.5, angleRad: 0.7, kind, intensity01: 1 }] as const;
      const mid = renderCutawayParticlesRgba(W, H, 14, trig);
      expect(mid.length).toBe(W * H * 4);
      expect(count(mid)).toBeGreaterThan(8);
      expect(count(renderCutawayParticlesRgba(W, H, 9, trig))).toBe(0);
      expect(count(renderCutawayParticlesRgba(W, H, 10 + 40, trig))).toBe(0);
      for (let i = 0; i < mid.length; i += 4) {
        if (mid[i + 3] > 0) expect(mid[i] === 255 && mid[i + 1] === 232 && mid[i + 2] === 69).toBe(false);
      }
      expect(sha(renderCutawayParticlesRgba(W, H, 14, trig))).toBe(sha(mid));
    });
  }
});

describe("tourbillon bell mode", () => {
  const ev = [{ sampleIndex: 100, beatIndex: 1, phase: "impulse", activePallet: "entry", speedScale: 1, accent01: 1 }] as never;
  const run = (bell?: "low" | "none" | "legacy") =>
    renderTourbillonEscapementTrain(ev, 9600, { sr: SR, windRiserRange: [2000, 9000], bell });
  it("legacy equals the default; none differs and stays finite", () => {
    expect(sha(run("legacy").l)).toBe(sha(run().l));
    expect(sha(run("none").l)).not.toBe(sha(run().l));
    expect(stats(run("none").l).bad).toBe(0);
    expect(stats(run("low").l).pk).toBeLessThanOrEqual(stats(run("legacy").l).pk + 1e-9);
  });
  it("triple tick: legacy default unchanged, none strips rings", () => {
    expect(sha(renderEscapementTripleTick(0.14, SR, "legacy"))).toBe(sha(renderEscapementTripleTick()));
    expect(sha(renderEscapementTripleTick(0.14, SR, "none"))).not.toBe(sha(renderEscapementTripleTick()));
  });
});
