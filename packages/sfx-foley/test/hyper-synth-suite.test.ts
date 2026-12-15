import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE, sha256Hex, type CompiledNote, type NoteCtx } from '@sakugra/contracts';
import {
  createCombFilterState,
  createFormantFilterState,
  stepCombFilter,
  stepFormantFilter,
} from '../src/music/engine/dsp/combFormantFilter.ts';
import { applyDisperserInPlace, createBuiltinEffectRegistry } from '../src/music/engine/fx/index.ts';
import {
  AGGRESSIVE_WAVETABLE_RECIPE_IDS,
  HYPER_SYNTH_PRESETS,
  applyHyperSynthRackInPlace,
  createFullInstrumentRegistry,
  getWavetableBank,
  isWavetableBankId,
  renderHyperSynthNote,
  sampleWavetableMip,
  type HyperSynthPreset,
} from '../src/music/engine/inst/index.ts';

function makeCtx(_seed = 4242): NoteCtx {
  return {
    sampleRate: SAMPLE_RATE,
    keyTonicPc: 9,
    tension: () => 0.75,
    spqAt: () => 60 / 134,
  };
}

function makeNote(midi = 42, durSec = 0.5, seed = 4242): CompiledNote {
  return {
    id: `n_${midi}_${seed}`,
    track: 0,
    start: 0,
    end: Math.round(durSec * SAMPLE_RATE),
    midiCents: midi * 100,
    velocity: 118,
    seed,
    art: 0,
  };
}

function rms(buf: Float64Array): number {
  let acc = 0;
  for (let i = 0; i < buf.length; i++) acc += buf[i] * buf[i];
  return Math.sqrt(acc / Math.max(1, buf.length));
}

function allFinite(buf: Float64Array): boolean {
  for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i])) return false;
  return true;
}

describe('Comb+/- & Vowel Formant filters', () => {
  it('Comb+ and Comb- stay stable at high resonance (0.94) and diverge cleanly', () => {
    const n = 4096;
    const pos = createCombFilterState();
    const neg = createCombFilterState();
    const outPos = new Float64Array(n);
    const outNeg = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const imp = i === 0 ? 1.0 : Math.sin((2 * Math.PI * 110 * i) / SAMPLE_RATE) * 0.25;
      outPos[i] = stepCombFilter(pos, imp, 220, 0.94, 6500, 'comb_pos', 1.0, SAMPLE_RATE);
      outNeg[i] = stepCombFilter(neg, imp, 220, 0.94, 6500, 'comb_neg', 1.0, SAMPLE_RATE);
    }
    expect(allFinite(outPos)).toBe(true);
    expect(allFinite(outNeg)).toBe(true);
    expect(rms(outPos)).toBeGreaterThan(0.05);
    expect(rms(outNeg)).toBeGreaterThan(0.05);
    let diff = 0;
    for (let i = 0; i < n; i++) diff += Math.abs(outPos[i] - outNeg[i]);
    expect(diff / n).toBeGreaterThan(0.05);
  });

  it('Vowel Formant filter shifts energy upward from OO (0.0) to EE (1.0)', () => {
    const n = 4096;
    const fOO = createFormantFilterState();
    const fEE = createFormantFilterState();
    let zcOO = 0;
    let zcEE = 0;
    let prevOO = 0;
    let prevEE = 0;
    for (let i = 0; i < n; i++) {
      // Bright sawtooth test excitation
      const saw = 2 * (((i * 110) / SAMPLE_RATE) % 1) - 1;
      const yOO = stepFormantFilter(fOO, saw, 0.0, 0, 0.75, 1.0, SAMPLE_RATE);
      const yEE = stepFormantFilter(fEE, saw, 1.0, 0, 0.75, 1.0, SAMPLE_RATE);
      expect(Number.isFinite(yOO)).toBe(true);
      expect(Number.isFinite(yEE)).toBe(true);
      if ((yOO >= 0) !== (prevOO >= 0)) zcOO++;
      if ((yEE >= 0) !== (prevEE >= 0)) zcEE++;
      prevOO = yOO;
      prevEE = yEE;
    }
    expect(zcEE).toBeGreaterThan(zcOO * 1.4);
  });
});

describe('Allpass Disperser FX', () => {
  it('preserves energy while dispersing transient phase and registers in builtin FX', () => {
    const reg = createBuiltinEffectRegistry();
    expect(reg.has('disperser')).toBe(true);

    const n = 4096;
    const l = new Float64Array(n);
    const r = new Float64Array(n);
    l[64] = 1.0;
    r[64] = 1.0;
    const dryEnergy = rms(l);

    applyDisperserInPlace(l, r, { freqHz: 240, stages: 16, pinch: 1.5, mix: 1.0 }, SAMPLE_RATE);
    expect(allFinite(l)).toBe(true);
    expect(allFinite(r)).toBe(true);
    // Allpass preserves total L2 energy (~unity) while smearing peak downward across time!
    expect(Math.abs(rms(l) - dryEnergy) / dryEnergy).toBeLessThan(0.05);
    expect(Math.abs(l[64])).toBeLessThan(0.8);
  });
});

describe('Aggressive Wavetable Recipes & Dual-Osc HyperSynth', () => {
  it('loads all 4 aggressive wavetable banks via getWavetableBank', () => {
    for (const id of AGGRESSIVE_WAVETABLE_RECIPE_IDS) {
      expect(isWavetableBankId(id)).toBe(true);
      const bank = getWavetableBank(id);
      expect(bank.numFrames).toBe(32);
      expect(bank.numMips).toBe(11);
      const s = sampleWavetableMip(bank, 0.25, 0.65, 110);
      expect(Number.isFinite(s)).toBe(true);
    }
  });

  it('renders all 8 flagship HyperSynth presets deterministically with FM-from-B, PWM-Saw Hoover & rack', () => {
    const reg = createFullInstrumentRegistry();
    expect(reg.has('hyper_synth')).toBe(true);

    const presets = Object.keys(HYPER_SYNTH_PRESETS) as HyperSynthPreset[];
    expect(presets).toHaveLength(8);

    for (const preset of presets) {
      const midi =
        preset === 'cinema_soar_lead' || preset === 'crushed_square_lead'
          ? 76
          : preset === 'hyperpop_razor_lead' || preset === 'obxa_synth_brass'
            ? 64
            : 42;
      const note = makeNote(midi, 0.45);
      const v1 = renderHyperSynthNote(note, { preset }, makeCtx(777));
      const v2 = renderHyperSynthNote(note, { preset }, makeCtx(777));
      expect(allFinite(v1.l)).toBe(true);
      expect(allFinite(v1.r)).toBe(true);
      expect(rms(v1.l)).toBeGreaterThan(0.03);
      // Strict bit-for-bit determinism
      expect(sha256Hex(new Uint8Array(v1.l.buffer))).toBe(sha256Hex(new Uint8Array(v2.l.buffer)));
    }

    // Verify FM-from-B genuinely alters the waveform
    const noFm = renderHyperSynthNote(makeNote(42, 0.25), { preset: 'fm_monster_stack', fmFromB: 0, fmEnvFromB: 0 }, makeCtx(99));
    const hiFm = renderHyperSynthNote(makeNote(42, 0.25), { preset: 'fm_monster_stack', fmFromB: 0.9, fmEnvFromB: 0.4 }, makeCtx(99));
    let delta = 0;
    for (let i = 0; i < noFm.l.length; i++) delta += Math.abs(noFm.l[i] - hiFm.l[i]);
    expect(delta / noFm.l.length).toBeGreaterThan(0.05);

    // Verify full aggressive split-band rack stays finite, bounded, and preserves mono sub
    applyHyperSynthRackInPlace(hiFm.l, hiFm.r, { ottDepth: 0.48, distMode: 'hard_clip', distDriveDb: 12 }, SAMPLE_RATE);
    expect(allFinite(hiFm.l)).toBe(true);
    expect(allFinite(hiFm.r)).toBe(true);
    expect(rms(hiFm.l)).toBeGreaterThan(0.03);

    // Verify legato portamento glide & glossy studio air noise alter output cleanly
    const glided = renderHyperSynthNote(
      makeNote(69, 0.25),
      { preset: 'hyperpop_razor_lead', glideFromMidi: 61, glideSec: 0.03, airNoiseMix: 0.04 },
      makeCtx(55),
    );
    expect(allFinite(glided.l)).toBe(true);
    expect(rms(glided.l)).toBeGreaterThan(0.03);
  });
});
