import { createHash } from 'node:crypto';
import { SAMPLE_RATE, TAU, type EffectSpec } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  BARBERPOLE_PHASER_KIND,
  applyBarberpolePhaser,
  barberpolePhaserEffect,
} from '../src/music/engine/fx/barberpolePhaser.ts';
import {
  GRANULAR_FREEZE_KIND,
  applyGranularFreeze,
  granularFreezeEffect,
} from '../src/music/engine/fx/granularFreeze.ts';
import {
  PING_PONG_TAPE_DELAY_KIND,
  applyPingPongTapeDelay,
  pingPongTapeDelayEffect,
  type PingPongTapeDelayCtx,
} from '../src/music/engine/fx/pingPongTapeDelay.ts';
import {
  SHIMMER_FDN_KIND,
  applyShimmerFdn,
  shimmerFdnEffect,
} from '../src/music/engine/fx/shimmerFdn.ts';
import { bandPower, centroidHz, powerSpectrum, sideMidDb } from './audioMetrics.ts';

const SR = SAMPLE_RATE;

function shaStereo(l: Float64Array, r: Float64Array): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(l.buffer, l.byteOffset, l.byteLength));
  h.update(new Uint8Array(r.buffer, r.byteOffset, r.byteLength));
  return h.digest('hex');
}

function toF32(x: Float64Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i];
  return out;
}

function rms(x: Float64Array, from = 0, to = x.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return Math.sqrt(e / Math.max(1, to - from));
}

function maxAbs(x: Float64Array): number {
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > m) m = a;
  }
  return m;
}

function assertFiniteBounded(l: Float64Array, r: Float64Array, limit = 10): void {
  expect(l.length).toBe(r.length);
  for (let i = 0; i < l.length; i++) {
    expect(Number.isFinite(l[i]) && Number.isFinite(r[i])).toBe(true);
    expect(Math.abs(l[i])).toBeLessThan(limit);
    expect(Math.abs(r[i])).toBeLessThan(limit);
  }
}

/** Deterministic mono harmonically rich test signal (sawtooth + burst). */
function makeRichMonoInput(len: number, freqHz = 220, amp = 0.5): { l: Float64Array; r: Float64Array } {
  const l = new Float64Array(len);
  const r = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    for (let h = 1; h <= 8; h++) {
      s += Math.sin((TAU * freqHz * h * i) / SR) / h;
    }
    const v = s * (amp * 0.55);
    l[i] = v;
    r[i] = v;
  }
  return { l, r };
}

/** Deterministic percussive impulse + chord burst for delay/reverb tail tests. */
function makeImpulseBurst(len: number, burstLen = 2400): { l: Float64Array; r: Float64Array } {
  const l = new Float64Array(len);
  const r = new Float64Array(len);
  for (let i = 0; i < Math.min(len, burstLen); i++) {
    const env = Math.exp(-i / 600);
    const v =
      (0.5 * Math.sin((TAU * 330 * i) / SR) +
        0.35 * Math.sin((TAU * 495 * i) / SR) +
        0.25 * Math.sin((TAU * 660 * i) / SR)) *
      env;
    l[i] = v;
    r[i] = v;
  }
  return { l, r };
}

describe('W4-M2 Trippy Psychoacoustic & Stereo-Width FX Suite', () => {
  it('exposes exact Effect kinds and Effect contracts for all 4 modules', () => {
    expect(shimmerFdnEffect.kind).toBe(SHIMMER_FDN_KIND);
    expect(shimmerFdnEffect.kind).toBe('shimmer_fdn');
    expect(pingPongTapeDelayEffect.kind).toBe(PING_PONG_TAPE_DELAY_KIND);
    expect(pingPongTapeDelayEffect.kind).toBe('ping_pong_tape_delay');
    expect(barberpolePhaserEffect.kind).toBe(BARBERPOLE_PHASER_KIND);
    expect(barberpolePhaserEffect.kind).toBe('barberpole_phaser');
    expect(granularFreezeEffect.kind).toBe(GRANULAR_FREEZE_KIND);
    expect(granularFreezeEffect.kind).toBe('granular_freeze');
  });

  it('produces bit-exact SHA-256 identical outputs across repeat runs for all 4 effects', () => {
    const len = SR; // 1.0 s

    // 1. shimmerFdn
    const shSpec: EffectSpec = {
      kind: 'shimmer_fdn',
      version: 1,
      params: { rt60Sec: 3.4, shimmerMix: 0.45, shimmerSemitones: 12, wet: 1, dry: 0 },
    };
    const shA = makeImpulseBurst(len);
    const shB = makeImpulseBurst(len);
    shimmerFdnEffect.process(shA.l, shA.r, shSpec);
    shimmerFdnEffect.process(shB.l, shB.r, shSpec);
    expect(shaStereo(shA.l, shA.r)).toBe(shaStereo(shB.l, shB.r));

    // 2. pingPongTapeDelay (with tempo ctx.spqAt)
    const ppSpec: EffectSpec = {
      kind: 'ping_pong_tape_delay',
      version: 1,
      params: { delayBeats: 0.5, feedback: 0.52, mix: 0.6, duckAmount: 0.35 },
    };
    const ctx: PingPongTapeDelayCtx = { spqAt: () => 24000 };
    const ppA = makeImpulseBurst(len);
    const ppB = makeImpulseBurst(len);
    pingPongTapeDelayEffect.process(ppA.l, ppA.r, ppSpec, ctx);
    pingPongTapeDelayEffect.process(ppB.l, ppB.r, ppSpec, ctx);
    expect(shaStereo(ppA.l, ppA.r)).toBe(shaStereo(ppB.l, ppB.r));

    // 3. barberpolePhaser
    const bpSpec: EffectSpec = {
      kind: 'barberpole_phaser',
      version: 1,
      params: { rateHz: 0.65, direction: 1, feedback: 0.6, depth: 0.9 },
    };
    const bpA = makeRichMonoInput(len);
    const bpB = makeRichMonoInput(len);
    barberpolePhaserEffect.process(bpA.l, bpA.r, bpSpec);
    barberpolePhaserEffect.process(bpB.l, bpB.r, bpSpec);
    expect(shaStereo(bpA.l, bpA.r)).toBe(shaStereo(bpB.l, bpB.r));

    // 4. granularFreeze
    const gfSpec: EffectSpec = {
      kind: 'granular_freeze',
      version: 1,
      params: { freezeAtSample: 1200, grainMs: 40, pitchRatio: 2.0, stutterSteps: 4, panJitter: 0.7, seed: 777 },
    };
    const gfA = makeRichMonoInput(len);
    const gfB = makeRichMonoInput(len);
    granularFreezeEffect.process(gfA.l, gfA.r, gfSpec);
    granularFreezeEffect.process(gfB.l, gfB.r, gfSpec);
    expect(shaStereo(gfA.l, gfA.r)).toBe(shaStereo(gfB.l, gfB.r));
  });

  it('remains finite and bounded without blowup or NaN even at extreme feedback settings', () => {
    const len = SR * 2;

    const sh = makeRichMonoInput(len, 440, 0.9);
    applyShimmerFdn(sh.l, sh.r, {
      rt60Sec: 14.0,
      shimmerMix: 0.65,
      shimmerSemitones: 12,
      damping: 0.05,
      wet: 1.0,
      dry: 0.0,
    });
    assertFiniteBounded(sh.l, sh.r, 6.0);
    expect(rms(sh.l, SR, len)).toBeGreaterThan(0.01);

    const pp = makeRichMonoInput(len, 440, 0.9);
    applyPingPongTapeDelay(pp.l, pp.r, {
      delayMs: 125,
      feedback: 0.94,
      mix: 1.0,
      duckAmount: 0.5,
    });
    assertFiniteBounded(pp.l, pp.r, 6.0);
    expect(rms(pp.l, SR, len)).toBeGreaterThan(0.01);

    const bp = makeRichMonoInput(len, 330, 0.9);
    applyBarberpolePhaser(bp.l, bp.r, {
      rateHz: 6.0,
      direction: -1,
      feedback: 0.85,
      depth: 1.0,
    });
    assertFiniteBounded(bp.l, bp.r, 8.0);
    expect(rms(bp.l)).toBeGreaterThan(0.05);

    const gf = makeRichMonoInput(len, 330, 0.9);
    applyGranularFreeze(gf.l, gf.r, {
      freezePosition: 0.1,
      grainMs: 32,
      overlap: 8,
      pitchRatio: 2.0,
      stutterSteps: 8,
      panJitter: 1.0,
    });
    assertFiniteBounded(gf.l, gf.r, 4.0);
    expect(rms(gf.l)).toBeGreaterThan(0.05);
  });

  it('enforces mandatory >= 200 Hz wet HPF on shimmerFdn and adds upward octave/fifth shimmer brightness', () => {
    const len = SR;
    // Feed an equal-amplitude 60 Hz sub + 440 Hz tone; even if caller passes hpfHz: 40, >= 200 Hz HPF is enforced.
    const lowL = new Float64Array(len);
    const lowR = new Float64Array(len);
    for (let i = 0; i < 4800; i++) {
      const env = Math.exp(-i / 1400);
      const v = (0.5 * Math.sin((TAU * 60 * i) / SR) + 0.5 * Math.sin((TAU * 440 * i) / SR)) * env;
      lowL[i] = v;
      lowR[i] = v;
    }

    const drySpec = powerSpectrum(toF32(lowL));
    const drySub = bandPower(drySpec, 30, 120, SR);
    const dryMid = bandPower(drySpec, 300, 1200, SR);
    expect(drySub).toBeGreaterThan(dryMid * 0.5);

    applyShimmerFdn(lowL, lowR, {
      hpfHz: 40, // must clamp up to >= 200 Hz
      rt60Sec: 2.8,
      shimmerMix: 0.55,
      shimmerSemitones: 12,
      wet: 1.0,
      dry: 0.0,
    });

    const wetSpec = powerSpectrum(toF32(lowL));
    const wetSub = bandPower(wetSpec, 30, 120, SR);
    const wetMid = bandPower(wetSpec, 300, 4000, SR);
    // 60 Hz sub must be heavily suppressed (>= 200 Hz Butterworth HPF) relative to >= 300 Hz wet shimmer tail
    expect(wetSub / Math.max(1e-20, wetMid)).toBeLessThan(0.02);
    expect(wetSub / Math.max(1e-20, drySub)).toBeLessThan(0.03);

    // Compare spectral centroid with shimmerMix = 0 vs shimmerMix = 0.6 (+12 octave) and +7 fifth
    const baseTail = makeImpulseBurst(SR);
    const octTail = makeImpulseBurst(SR);
    const fifthTail = makeImpulseBurst(SR);
    applyShimmerFdn(baseTail.l, baseTail.r, { shimmerMix: 0, rt60Sec: 2.5, damping: 0.3, wet: 1, dry: 0 });
    applyShimmerFdn(octTail.l, octTail.r, { shimmerMix: 0.6, shimmerSemitones: 12, rt60Sec: 2.5, damping: 0.3, wet: 1, dry: 0 });
    applyShimmerFdn(fifthTail.l, fifthTail.r, { shimmerMix: 0.6, shimmerSemitones: 7, rt60Sec: 2.5, damping: 0.3, wet: 1, dry: 0 });

    const cBase = centroidHz(toF32(baseTail.l.subarray(4800)), SR);
    const cOct = centroidHz(toF32(octTail.l.subarray(4800)), SR);
    const cFifth = centroidHz(toF32(fifthTail.l.subarray(4800)), SR);
    expect(cOct).toBeGreaterThan(cBase * 1.25);
    expect(cFifth).toBeGreaterThan(cBase * 1.1);
  });

  it('expands stereo Side/Mid energy above 220 Hz on mono input for pingPongTapeDelay and barberpolePhaser', () => {
    const len = SR;

    // 1. pingPongTapeDelay on mono burst + tempo sync via ctx.spqAt + ducking
    const monoBurst = makeImpulseBurst(len, 1200);
    expect(sideMidDb(toF32(monoBurst.l), toF32(monoBurst.r), 250, 12000, SR)).toBeLessThan(-100);

    const pp = makeImpulseBurst(len, 1200);
    // 120 BPM -> spq = 24000, delayBeats = 0.25 -> 6000 samples (125 ms)
    applyPingPongTapeDelay(
      pp.l,
      pp.r,
      { delayBeats: 0.25, feedback: 0.6, mix: 0.85, hpfHz: 240, lpfHz: 5000, width: 1.0 },
      { spqAt: () => 24000 },
    );
    const ppSideMid = sideMidDb(toF32(pp.l), toF32(pp.r), 250, 12000, SR);
    expect(ppSideMid).toBeGreaterThan(-10);

    // Check tempo sync timing shift: faster BPM (spq = 12000 -> 62.5 ms) puts first echo earlier than 24000
    const ppFast = makeImpulseBurst(len, 400);
    const ppSlow = makeImpulseBurst(len, 400);
    applyPingPongTapeDelay(ppFast.l, ppFast.r, { delayBeats: 0.5, feedback: 0.4, mix: 1, dry: 0 }, { spqAt: () => 12000 });
    applyPingPongTapeDelay(ppSlow.l, ppSlow.r, { delayBeats: 0.5, feedback: 0.4, mix: 1, dry: 0 }, { spqAt: () => 24000 });
    // At sample 6000 (125 ms), 0.5 beat @ spq=12000 has already fired, whereas spq=24000 (250 ms) is silent
    expect(rms(ppFast.l, 5900, 6400)).toBeGreaterThan(0.02);
    expect(rms(ppSlow.l, 5900, 6400)).toBeLessThan(1e-6);

    // Check ducking attenuates wet repeats while dry signal is loud
    const noDuck = makeRichMonoInput(len, 330, 0.8);
    const withDuck = makeRichMonoInput(len, 330, 0.8);
    applyPingPongTapeDelay(noDuck.l, noDuck.r, { delayMs: 80, feedback: 0.5, mix: 1.0, dry: 0.0, duckAmount: 0 });
    applyPingPongTapeDelay(withDuck.l, withDuck.r, { delayMs: 80, feedback: 0.5, mix: 1.0, dry: 0.0, duckAmount: 0.9 });
    expect(rms(withDuck.l, 8000, len)).toBeLessThan(rms(noDuck.l, 8000, len) * 0.5);

    // 2. barberpolePhaser on mono rich harmonic input (including sub 80 Hz + 440 Hz saw)
    const bp = makeRichMonoInput(len, 260, 0.6);
    for (let i = 0; i < len; i++) {
      const sub = 0.4 * Math.sin((TAU * 80 * i) / SR);
      bp.l[i] += sub;
      bp.r[i] += sub;
    }
    applyBarberpolePhaser(bp.l, bp.r, {
      rateHz: 0.8,
      direction: 1,
      minHz: 260,
      maxHz: 4800,
      feedback: 0.6,
      depth: 0.9,
      stereoOffset: 0.5,
      hpfHz: 220,
    });
    const bpSideMidHigh = sideMidDb(toF32(bp.l), toF32(bp.r), 300, 12000, SR);
    const bpSideMidSub = sideMidDb(toF32(bp.l), toF32(bp.r), 40, 120, SR);
    expect(bpSideMidHigh).toBeGreaterThan(-15);
    // Low end (< 120 Hz) remains tightly centered compared to high-band stereo width
    expect(bpSideMidSub).toBeLessThan(bpSideMidHigh - 12);
  });

  it('produces crisp Hann grain-window envelopes, rhythmic stutters, and octave shimmer on granularFreeze', () => {
    const grainMs = 40;
    const grainSamples = Math.round((grainMs * SR) / 1000); // 1920 samples

    // 1. Isolated grain envelope verification (overlap = 1, steady DC input = 1.0)
    const isoLen = grainSamples * 3;
    const isoL = new Float64Array(isoLen).fill(1.0);
    const isoR = new Float64Array(isoLen).fill(1.0);
    applyGranularFreeze(isoL, isoR, {
      freezeAtSample: 0,
      grainMs,
      overlap: 1,
      pitchRatio: 1.0,
      panJitter: 0,
      offsetJitter: 0,
    });
    // Grain starts near 0, peaks at grainSamples / 2, and returns near 0 at grainSamples - 1
    expect(Math.abs(isoL[0])).toBeLessThan(1e-6);
    expect(isoL[Math.floor(grainSamples / 2)]).toBeGreaterThan(0.99);
    expect(Math.abs(isoL[grainSamples - 1])).toBeLessThan(1e-6);
    expect(Math.abs(isoL[grainSamples])).toBeLessThan(1e-6);

    // 2. Overlapping Hann COLA (overlap = 4) remains smoothly bounded on steady input
    const colaL = new Float64Array(SR).fill(1.0);
    const colaR = new Float64Array(SR).fill(1.0);
    applyGranularFreeze(colaL, colaR, {
      freezeAtSample: 0,
      grainMs: 40,
      overlap: 4,
      pitchRatio: 1.0,
      panJitter: 0,
      offsetJitter: 0,
    });
    expect(maxAbs(colaL)).toBeLessThanOrEqual(1.01);
    expect(rms(colaL, 4800, SR)).toBeGreaterThan(0.98);

    // 3. Rhythmic stutterSteps creates crisp active pulses and silent gaps
    const stut = makeRichMonoInput(SR, 330, 0.7);
    const freezeStart = 4800;
    const freezeDur = SR - freezeStart; // 43200 samples
    applyGranularFreeze(stut.l, stut.r, {
      freezeAtSample: freezeStart,
      grainMs: 30,
      overlap: 4,
      stutterSteps: 4,
      stutterDuty: 0.5,
      panJitter: 0.4,
    });
    const stepLen = freezeDur / 4; // 10800 samples per step
    // First half of step 1 (after initial grain fade-in) has strong energy; last 35% of step 1 is silent gap
    const activeRms = rms(stut.l, freezeStart + Math.round(stepLen * 1.15), freezeStart + Math.round(stepLen * 1.4));
    const gapRms = rms(stut.l, freezeStart + Math.round(stepLen * 1.6), freezeStart + Math.round(stepLen * 1.95));
    expect(activeRms).toBeGreaterThan(0.05);
    expect(gapRms).toBeLessThan(1e-6);

    // 4. PitchRatio = 2.0 octave shimmer doubles centroid and panJitter widens stereo
    const g1 = makeRichMonoInput(SR, 220, 0.6);
    const g2 = makeRichMonoInput(SR, 220, 0.6);
    applyGranularFreeze(g1.l, g1.r, { freezeAtSample: 0, grainMs: 45, pitchRatio: 1.0, panJitter: 0.0 });
    applyGranularFreeze(g2.l, g2.r, { freezeAtSample: 0, grainMs: 45, pitchRatio: 2.0, panJitter: 0.8 });
    expect(centroidHz(toF32(g2.l), SR)).toBeGreaterThan(centroidHz(toF32(g1.l), SR) * 1.6);
    expect(sideMidDb(toF32(g2.l), toF32(g2.r), 220, 12000, SR)).toBeGreaterThan(-18);
  });
});
