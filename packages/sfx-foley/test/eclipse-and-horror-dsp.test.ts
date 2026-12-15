import { createHash } from 'node:crypto';
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  TAU,
  type CompiledNote,
  type EffectSpec,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyMicrowaveFryInPlace,
  applyPsychoacousticVoiceInPlace,
  createBuiltinEffectRegistry,
  createFullEffectRegistry,
  microwaveFryEffect,
  psychoacousticVoiceEffect,
} from '../src/music/engine/fx/index.ts';
import {
  IRON_MONOLITH_PATCH_IDS,
  createBuiltinInstrumentRegistry,
  createFullInstrumentRegistry,
  ironMonolithInstrument,
  renderIronMonolithNote,
  type IronMonolithPatchId,
} from '../src/music/engine/inst/index.ts';
import { bandFraction, bandPower, powerSpectrum } from './audioMetrics.ts';

const SR = SAMPLE_RATE;
const CTX: NoteCtx = {
  sampleRate: SR,
  keyTonicPc: 4,
  tension: () => 0.65,
  spqAt: () => Math.round((60 / 128) * SR),
};

function makeNote(midi: number, durSec = 0.55, seed = 8008): CompiledNote {
  return {
    id: `n-${midi}`,
    track: 0,
    start: 0,
    end: Math.round(durSec * SR),
    midiCents: midi * 100,
    velocity: 116,
    seed,
    art: NOTE_ART_CODE.none,
  };
}

function shaStereo(l: Float64Array, r: Float64Array, start = 0): string {
  const h = createHash('sha256');
  h.update(String(start));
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
  let acc = 0;
  for (let i = from; i < to; i++) acc += x[i] * x[i];
  return Math.sqrt(acc / Math.max(1, to - from));
}

function assertFiniteVoice(v: Voice): void {
  expect(v.l.length).toBeGreaterThan(32);
  expect(v.r.length).toBe(v.l.length);
  for (let i = 0; i < v.l.length; i++) {
    expect(Number.isFinite(v.l[i]) && Number.isFinite(v.r[i])).toBe(true);
    expect(Math.abs(v.l[i])).toBeLessThan(8.0);
    expect(Math.abs(v.r[i])).toBeLessThan(8.0);
  }
  expect(rms(v.l) + rms(v.r)).toBeGreaterThan(0.01);
  expect(Math.abs(v.l[v.l.length - 1])).toBeLessThan(1e-6);
  expect(Math.abs(v.r[v.r.length - 1])).toBeLessThan(1e-6);
}

function makeSineStereo(len: number, hz: number, amp = 0.65): { l: Float64Array; r: Float64Array } {
  const l = new Float64Array(len);
  const r = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const s = amp * Math.sin((TAU * hz * i) / SR);
    l[i] = s;
    r[i] = s;
  }
  return { l, r };
}

describe('W6-A Eclipse ironMonolith, microwaveFry & psychoacousticVoice DSP', () => {
  it('registers iron_monolith, microwave_fry, and psychoacoustic_voice in full registries only', () => {
    const fullInst = createFullInstrumentRegistry();
    const builtinInst = createBuiltinInstrumentRegistry();
    expect(fullInst.has('iron_monolith')).toBe(true);
    expect(builtinInst.has('iron_monolith')).toBe(false);
    expect(ironMonolithInstrument.kind).toBe('iron_monolith');

    const fullFx = createFullEffectRegistry();
    const builtinFx = createBuiltinEffectRegistry();
    expect(fullFx.has('microwave_fry')).toBe(true);
    expect(fullFx.has('psychoacoustic_voice')).toBe(true);
    expect(builtinFx.has('microwave_fry')).toBe(false);
    expect(builtinFx.has('psychoacoustic_voice')).toBe(false);
    expect(microwaveFryEffect.tailSamples).toBe(0);
    expect(psychoacousticVoiceEffect.tailSamples).toBe(0);
  });

  it('renders all 6 iron_monolith patches cleanly with finite, non-silent, bit-exact SHA-256 determinism', () => {
    const patchMidis: Readonly<Record<IronMonolithPatchId, number>> = {
      saw_pulse_monolith: 40,
      obxa_brass_wall: 60,
      nes_sid_glitch_arp: 64,
      microwaved_wail_lead: 76,
      juno_bbd_cs80_pad: 55,
      thx_convergence_riser: 52,
    };
    const hashes = new Set<string>();
    for (const patchId of IRON_MONOLITH_PATCH_IDS) {
      const note = makeNote(patchMidis[patchId], 0.6, 4242);
      const a = renderIronMonolithNote(note, { patchId }, CTX);
      const b = renderIronMonolithNote(note, { patchId }, CTX);
      assertFiniteVoice(a);
      const hA = shaStereo(a.l, a.r, a.start);
      const hB = shaStereo(b.l, b.r, b.start);
      expect(hA, patchId).toBe(hB);
      hashes.add(hA);
    }
    expect(hashes.size).toBe(6);
  });

  it('saw_pulse_monolith retains > 1% spectral energy in 1-8 kHz (open sawtooth buzz)', () => {
    const bassVoice = renderIronMonolithNote(makeNote(40, 0.8), { patchId: 'saw_pulse_monolith' }, CTX);
    const upperVoice = renderIronMonolithNote(makeNote(60, 0.8), { patchId: 'saw_pulse_monolith' }, CTX);
    const bassHiFrac = bandFraction(toF32(bassVoice.l), toF32(bassVoice.r), 1000, 8000, SR);
    const upperHiFrac = bandFraction(toF32(upperVoice.l), toF32(upperVoice.r), 1000, 8000, SR);
    expect(bassHiFrac).toBeGreaterThan(0.01);
    expect(upperHiFrac).toBeGreaterThan(0.05);
  });

  it('microwave_fry leaves a pure 60 Hz sine sub untouched while adding rich harmonics to a 600 Hz tone', () => {
    const len = SR; // 1.0 s
    const sub = makeSineStereo(len, 60, 0.7);
    const subPreRms = rms(sub.l, 8000, len);
    applyMicrowaveFryInPlace(sub.l, sub.r, SR, {}, 1234);

    for (let i = 0; i < len; i++) {
      expect(Number.isFinite(sub.l[i]) && Number.isFinite(sub.r[i])).toBe(true);
    }
    const subPostRms = rms(sub.l, 8000, len);
    expect(Math.abs(subPostRms - subPreRms) / subPreRms).toBeLessThan(0.015);
    const subPs = powerSpectrum(toF32(sub.l.subarray(8000)));
    const subFund = bandPower(subPs, 45, 75, SR);
    const subHarm = bandPower(subPs, 100, 8000, SR);
    expect(subHarm / Math.max(1e-20, subFund)).toBeLessThan(1e-5);

    const toneA = makeSineStereo(len, 600, 0.7);
    const toneB = makeSineStereo(len, 600, 0.7);
    const spec: EffectSpec = { kind: 'microwave_fry', version: 1, params: { seed: 777 } };
    microwaveFryEffect.process(toneA.l, toneA.r, spec);
    microwaveFryEffect.process(toneB.l, toneB.r, spec);
    expect(shaStereo(toneA.l, toneA.r)).toBe(shaStereo(toneB.l, toneB.r));

    const tonePs = powerSpectrum(toF32(toneA.l.subarray(8000)));
    const fund600 = bandPower(tonePs, 550, 650, SR);
    const upperHarm = bandPower(tonePs, 1000, 12000, SR);
    expect(upperHarm / Math.max(1e-20, fund600)).toBeGreaterThan(0.15);
  });

  it('psychoacoustic_voice attenuates 2500 Hz by >= 10 dB relative to 400 Hz and shifts pitch cleanly via Hilbert SSB', () => {
    const len = SR;
    // 1. Intelligibility notch + shadow LPF attenuation check (2500 Hz vs 400 Hz)
    const low = makeSineStereo(len, 400, 0.6);
    const mid = makeSineStereo(len, 2500, 0.6);
    applyPsychoacousticVoiceInPlace(low.l, low.r, SR, { ssbShiftHz: 0, roomWet: 0 }, 99);
    applyPsychoacousticVoiceInPlace(mid.l, mid.r, SR, { ssbShiftHz: 0, roomWet: 0 }, 99);
    const lowRms = rms(low.l, 8000, len);
    const midRms = rms(mid.l, 8000, len);
    const attenDb = 20 * Math.log10(Math.max(1e-12, lowRms) / Math.max(1e-12, midRms));
    expect(attenDb).toBeGreaterThanOrEqual(10);

    // 2. Quadrature 4-stage all-pass Hilbert SSB shift: 400 Hz shifted by -95 Hz -> 305 Hz!
    const ssbA = makeSineStereo(len, 400, 0.6);
    const ssbB = makeSineStereo(len, 400, 0.6);
    const spec: EffectSpec = {
      kind: 'psychoacoustic_voice',
      version: 1,
      params: { ssbShiftHz: -95, roomWet: 0, seed: 5150 },
    };
    psychoacousticVoiceEffect.process(ssbA.l, ssbA.r, spec);
    psychoacousticVoiceEffect.process(ssbB.l, ssbB.r, spec);
    expect(shaStereo(ssbA.l, ssbA.r)).toBe(shaStereo(ssbB.l, ssbB.r));
    for (let i = 0; i < len; i++) {
      expect(Number.isFinite(ssbA.l[i]) && Number.isFinite(ssbA.r[i])).toBe(true);
    }

    const ps = powerSpectrum(toF32(ssbA.l.subarray(8000)));
    const pTarget = bandPower(ps, 285, 325, SR);
    const pImage = bandPower(ps, 475, 515, SR);
    const pCarrier = bandPower(ps, 385, 415, SR);
    expect(pTarget).toBeGreaterThan(pImage * 100);
    expect(pTarget).toBeGreaterThan(pCarrier * 100);

    // 3. Dual-layer (-95 / +195 Hz) + dark room tail stays finite and deterministic
    const dual = makeSineStereo(len, 400, 0.55);
    applyPsychoacousticVoiceInPlace(
      dual.l,
      dual.r,
      SR,
      { ssbShiftHz: -95, dualShiftHz: 195, dualMix: 0.4, roomWet: 0.2 },
      313,
    );
    for (let i = 0; i < len; i++) {
      expect(Number.isFinite(dual.l[i]) && Number.isFinite(dual.r[i])).toBe(true);
    }
    const dualPs = powerSpectrum(toF32(dual.l.subarray(8000)));
    expect(bandPower(dualPs, 575, 615, SR)).toBeGreaterThan(bandPower(dualPs, 475, 515, SR) * 5);
  });
});
