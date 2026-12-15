import { createHash } from 'node:crypto';
import { NOTE_ART_CODE, SAMPLE_RATE, type CompiledNote, type NoteCtx, type Voice } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  ANALOG_DRIFT_LEAD_PRESETS,
  analogDriftLeadInstrument,
  type AnalogDriftLeadPatch,
  type AnalogDriftLeadPreset,
} from '../src/music/engine/inst/analogDriftLead.ts';
import {
  FM_CINEMA_PRESETS,
  fmCinemaInstrument,
  type FmCinemaAlgorithm,
  type FmCinemaPatch,
  type FmCinemaPreset,
} from '../src/music/engine/inst/fmCinema.ts';
import {
  GATED_CINEMA_KIT_PRESETS,
  gatedCinemaDrumsInstrument,
  type GatedCinemaKitPreset,
} from '../src/music/engine/inst/gatedCinemaDrums.ts';
import {
  REESE_NEURO_BASS_PRESETS,
  reeseNeuroBassInstrument,
  type ReeseNeuroBassPatch,
  type ReeseNeuroBassPreset,
} from '../src/music/engine/inst/reeseNeuroBass.ts';
import { bandFraction, centroidHz, sideMidDb } from './audioMetrics.ts';

const CTX: NoteCtx = { sampleRate: SAMPLE_RATE, keyTonicPc: 0, tension: () => 0.5, spqAt: () => 24000 };

function note(midiCents: number, extra?: Partial<CompiledNote>): CompiledNote {
  return {
    id: 'n1',
    track: 0,
    start: 0,
    end: 24000,
    midiCents,
    velocity: 112,
    seed: 1337,
    art: NOTE_ART_CODE.none,
    ...extra,
  };
}

function sha(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function mean(x: Float64Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i];
  return s / Math.max(1, x.length);
}

function rms(x: Float64Array, from = 0, to = x.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return Math.sqrt(e / Math.max(1, to - from));
}

function toF32(x: Float64Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i];
  return out;
}

function monoMixF32(v: Voice): Float32Array {
  const out = new Float32Array(v.l.length);
  for (let i = 0; i < v.l.length; i++) out[i] = 0.5 * (v.l[i] + v.r[i]);
  return out;
}

function expectCleanVoice(v: Voice): void {
  expect(v.l.length).toBeGreaterThan(16);
  expect(v.r.length).toBe(v.l.length);
  for (let i = 0; i < v.l.length; i++) {
    expect(Number.isFinite(v.l[i]) && Number.isFinite(v.r[i])).toBe(true);
  }
  expect(rms(v.l) + rms(v.r)).toBeGreaterThan(1e-3);
  expect(Math.abs(mean(v.l))).toBeLessThanOrEqual(0.001);
  expect(Math.abs(mean(v.r))).toBeLessThanOrEqual(0.001);
  expect(Math.abs(v.l[v.l.length - 1])).toBeLessThan(1e-6);
  expect(Math.abs(v.r[v.r.length - 1])).toBeLessThan(1e-6);
}

describe('fmCinemaInstrument', () => {
  const presets = Object.keys(FM_CINEMA_PRESETS) as FmCinemaPreset[];

  it('renders all presets cleanly with bit-exact SHA-256 determinism and distinct spectra', () => {
    expect(fmCinemaInstrument.kind).toBe('fm_cinema');
    const centroids = new Set<number>();
    const hashes = new Set<string>();
    for (const preset of presets) {
      const n = preset === 'obsidian_fm_bass' ? note(3600) : note(6400);
      const a = fmCinemaInstrument.renderNote(n, { preset }, CTX);
      const b = fmCinemaInstrument.renderNote(n, { preset }, CTX);
      expectCleanVoice(a);
      expect(sha(a)).toBe(sha(b));
      hashes.add(sha(a));
      centroids.add(Math.round(centroidHz(monoMixF32(a))));
    }
    expect(hashes.size).toBe(3);
    expect(centroids.size).toBe(3);
    const bell = fmCinemaInstrument.renderNote(note(6400), { preset: 'blade_glass_bell' }, CTX);
    const bass = fmCinemaInstrument.renderNote(note(4800), { preset: 'obsidian_fm_bass' }, CTX);
    expect(centroidHz(monoMixF32(bell))).toBeGreaterThan(centroidHz(monoMixF32(bass)) * 1.8);
  });

  it('supports all 3 FM algorithms and velocity-scaled mod index', () => {
    const algos: readonly FmCinemaAlgorithm[] = ['bell_parallel', 'stack_dark', 'dual_carrier'];
    const algoHashes = new Set<string>();
    for (const algorithm of algos) {
      const v = fmCinemaInstrument.renderNote(note(6000), { preset: 'darksynth_metal_lead', algorithm }, CTX);
      expectCleanVoice(v);
      algoHashes.add(sha(v));
    }
    expect(algoHashes.size).toBe(3);

    const soft = fmCinemaInstrument.renderNote(note(6000, { velocity: 35 }), { preset: 'blade_glass_bell', velModScale: 0.9 }, CTX);
    const hard = fmCinemaInstrument.renderNote(note(6000, { velocity: 125 }), { preset: 'blade_glass_bell', velModScale: 0.9 }, CTX);
    expect(centroidHz(monoMixF32(hard))).toBeGreaterThan(centroidHz(monoMixF32(soft)));
  });

  it('responds to fm_index, cutoff, and amp ModRoutes', () => {
    const base: FmCinemaPatch = { preset: 'darksynth_metal_lead', fmIndex: 0.8, cutoffHz: 1400, filterEnvHz: 0 };
    const plain = fmCinemaInstrument.renderNote(note(6000), base, CTX);
    const fmMod = fmCinemaInstrument.renderNote(
      note(6000),
      { ...base, modRoutes: [{ source: 'macro1', target: 'fm_index', amount: 2.2 }], macros: [1, 0, 0, 0] },
      CTX,
    );
    const cutMod = fmCinemaInstrument.renderNote(
      note(6000),
      { ...base, modRoutes: [{ source: 'macro1', target: 'cutoff', amount: 2.0 }], macros: [1, 0, 0, 0] },
      CTX,
    );
    const ampMod = fmCinemaInstrument.renderNote(
      note(6000),
      { ...base, modRoutes: [{ source: 'macro1', target: 'amp', amount: -0.5 }], macros: [1, 0, 0, 0] },
      CTX,
    );
    expect(sha(fmMod)).not.toBe(sha(plain));
    expect(centroidHz(monoMixF32(fmMod))).toBeGreaterThan(centroidHz(monoMixF32(plain)));
    expect(centroidHz(monoMixF32(cutMod))).toBeGreaterThan(centroidHz(monoMixF32(plain)));
    expect(rms(ampMod.l)).toBeLessThan(rms(plain.l) * 0.7);
  });
});

describe('analogDriftLeadInstrument', () => {
  const presets = Object.keys(ANALOG_DRIFT_LEAD_PRESETS) as AnalogDriftLeadPreset[];

  it('renders all presets cleanly, deterministically, and with distinct timbres', () => {
    expect(analogDriftLeadInstrument.kind).toBe('analog_drift_lead');
    const hashes = new Set<string>();
    const cList: number[] = [];
    for (const preset of presets) {
      const a = analogDriftLeadInstrument.renderNote(note(6400), { preset }, CTX);
      const b = analogDriftLeadInstrument.renderNote(note(6400), { preset }, CTX);
      expectCleanVoice(a);
      expect(sha(a)).toBe(sha(b));
      hashes.add(sha(a));
      cList.push(centroidHz(monoMixF32(a)));
    }
    expect(hashes.size).toBe(3);
    // carpenter_sync_scream is brighter than midnight_pwm_pad
    expect(cList[1]).toBeGreaterThan(cList[2] * 1.4);
  });

  it('keeps stereo spread strictly mono below 180 Hz and varies analog drift by Xoshiro128 seed', () => {
    const low = analogDriftLeadInstrument.renderNote(note(3600), { preset: 'vangelis_brass_lead', spread: 0.9, sideScale: 0.75 }, CTX);
    expectCleanVoice(low);
    for (let i = 0; i < low.l.length; i++) expect(low.l[i]).toBe(low.r[i]);

    const midNote = analogDriftLeadInstrument.renderNote(note(6200), { preset: 'midnight_pwm_pad' }, CTX);
    expect(sideMidDb(toF32(midNote.l), toF32(midNote.r), 20, 175)).toBeLessThan(-24);
    expect(sideMidDb(toF32(midNote.l), toF32(midNote.r), 300, 4000)).toBeGreaterThan(-24);

    const s1 = analogDriftLeadInstrument.renderNote(note(6400, { seed: 101 }), { preset: 'vangelis_brass_lead' }, CTX);
    const s2 = analogDriftLeadInstrument.renderNote(note(6400, { seed: 202 }), { preset: 'vangelis_brass_lead' }, CTX);
    expect(sha(s1)).not.toBe(sha(s2));
  });

  it('responds to sync_ratio and pulse_width ModRoutes', () => {
    const syncBase: AnalogDriftLeadPatch = { preset: 'carpenter_sync_scream', syncRatio: 1.2, syncEnvAmount: 0 };
    const syncPlain = analogDriftLeadInstrument.renderNote(note(6400), syncBase, CTX);
    const syncMod = analogDriftLeadInstrument.renderNote(
      note(6400),
      { ...syncBase, modRoutes: [{ source: 'macro1', target: 'sync_ratio', amount: 3.5 }], macros: [1, 0, 0, 0] },
      CTX,
    );
    expect(sha(syncMod)).not.toBe(sha(syncPlain));
    expect(centroidHz(monoMixF32(syncMod))).toBeGreaterThan(centroidHz(monoMixF32(syncPlain)));

    const pwBase: AnalogDriftLeadPatch = { preset: 'midnight_pwm_pad', pwmDepth: 0, pulseWidth: 0.5, cutoffHz: 4000 };
    const pwPlain = analogDriftLeadInstrument.renderNote(note(6000), pwBase, CTX);
    const pwMod = analogDriftLeadInstrument.renderNote(
      note(6000),
      { ...pwBase, modRoutes: [{ source: 'macro1', target: 'pulse_width', amount: 0.38 }], macros: [1, 0, 0, 0] },
      CTX,
    );
    expect(sha(pwMod)).not.toBe(sha(pwPlain));
    expect(centroidHz(monoMixF32(pwMod))).not.toBeCloseTo(centroidHz(monoMixF32(pwPlain)), 0);
  });
});

describe('reeseNeuroBassInstrument', () => {
  const presets = Object.keys(REESE_NEURO_BASS_PRESETS) as ReeseNeuroBassPreset[];

  it('renders all presets cleanly with bit-exact determinism and distinct timbres', () => {
    expect(reeseNeuroBassInstrument.kind).toBe('reese_neuro_bass');
    const hashes = new Set<string>();
    const cList: number[] = [];
    for (const preset of presets) {
      const a = reeseNeuroBassInstrument.renderNote(note(3600), { preset }, CTX);
      const b = reeseNeuroBassInstrument.renderNote(note(3600), { preset }, CTX);
      expectCleanVoice(a);
      expect(sha(a)).toBe(sha(b));
      hashes.add(sha(a));
      cList.push(centroidHz(monoMixF32(a)));
    }
    expect(hashes.size).toBe(3);
    // gesaffelstein_growl is brighter than sub_monolith
    expect(cList[1]).toBeGreaterThan(cList[2] * 1.5);
  });

  it('maintains strict mono sub coherence (< 100 Hz) across wide Reese presets', () => {
    for (const preset of presets) {
      const v = reeseNeuroBassInstrument.renderNote(note(3600), { preset }, CTX);
      expect(sideMidDb(toF32(v.l), toF32(v.r), 20, 100)).toBeLessThan(-30);
    }

    const withSub = reeseNeuroBassInstrument.renderNote(note(3600), { preset: 'refraction_reese', subMix: 0.85 }, CTX);
    const noSub = reeseNeuroBassInstrument.renderNote(note(3600), { preset: 'refraction_reese', subMix: 0 }, CTX);
    const subBandWith = bandFraction(toF32(withSub.l), toF32(withSub.r), 30, 100);
    const subBandNo = bandFraction(toF32(noSub.l), toF32(noSub.r), 30, 100);
    expect(subBandWith).toBeGreaterThan(subBandNo * 2);
    for (let i = 0; i < withSub.l.length; i++) {
      expect(Math.abs((withSub.l[i] - withSub.r[i]) - (noSub.l[i] - noSub.r[i]))).toBeLessThan(1e-12);
    }

    const mono = reeseNeuroBassInstrument.renderNote(note(3600), { preset: 'refraction_reese', spread: 0 }, CTX);
    for (let i = 0; i < mono.l.length; i++) expect(mono.l[i]).toBe(mono.r[i]);
  });

  it('responds to notch_hz ModRoute and LFO sweep', () => {
    const base: ReeseNeuroBassPatch = {
      preset: 'gesaffelstein_growl',
      notchSweepOct: 0,
      notchHz: 420,
      notchQ: 2.0,
      cutoffHz: 6000,
      filterEnvHz: 0,
    };
    const plain = reeseNeuroBassInstrument.renderNote(note(4000), base, CTX);
    const mod = reeseNeuroBassInstrument.renderNote(
      note(4000),
      { ...base, modRoutes: [{ source: 'macro1', target: 'notch_hz', amount: 2.0 }], macros: [1, 0, 0, 0] },
      CTX,
    );
    expect(sha(mod)).not.toBe(sha(plain));
    expect(Math.abs(centroidHz(monoMixF32(mod)) - centroidHz(monoMixF32(plain)))).toBeGreaterThan(20);
    // Moving notch from 420 Hz to 1680 Hz restores 350-550 Hz band energy and carves 1400-2000 Hz
    expect(bandFraction(toF32(mod.l), toF32(mod.r), 350, 550)).toBeGreaterThan(
      bandFraction(toF32(plain.l), toF32(plain.r), 350, 550) * 1.4,
    );
    expect(bandFraction(toF32(mod.l), toF32(mod.r), 1400, 2000)).toBeLessThan(
      bandFraction(toF32(plain.l), toF32(plain.r), 1400, 2000) * 0.7,
    );
  });
});

describe('gatedCinemaDrumsInstrument', () => {
  const kitPresets = Object.keys(GATED_CINEMA_KIT_PRESETS) as GatedCinemaKitPreset[];
  const drumKeys = [36, 38, 40, 41, 43, 45, 47, 42, 46, 49];

  it('renders all MIDI drum keys and kit presets cleanly with bit-exact determinism', () => {
    expect(gatedCinemaDrumsInstrument.kind).toBe('gated_cinema_drums');
    const keyHashes = new Set<string>();
    for (const midi of drumKeys) {
      const a = gatedCinemaDrumsInstrument.renderNote(note(midi * 100), { preset: 'miami_noir_kit' }, CTX);
      const b = gatedCinemaDrumsInstrument.renderNote(note(midi * 100), { preset: 'miami_noir_kit' }, CTX);
      expectCleanVoice(a);
      expect(sha(a)).toBe(sha(b));
      keyHashes.add(sha(a));
    }
    expect(keyHashes.size).toBe(drumKeys.length);

    // Sub-kick (36) is strictly mono L === R
    const kick = gatedCinemaDrumsInstrument.renderNote(note(3600), { preset: 'miami_noir_kit' }, CTX);
    for (let i = 0; i < kick.l.length; i++) expect(kick.l[i]).toBe(kick.r[i]);

    const presetHashes = new Set<string>();
    for (const preset of kitPresets) {
      const snare = gatedCinemaDrumsInstrument.renderNote(note(3800), { preset }, CTX);
      expectCleanVoice(snare);
      presetHashes.add(sha(snare));
    }
    expect(presetHashes.size).toBe(3);
  });

  it('hard-gates snare reverb to tempo-synced ctx.spqAt length and supports reverse-suck crash + hat choke', () => {
    const fastCtx: NoteCtx = { ...CTX, spqAt: () => 14400 }; // 200 BPM
    const slowCtx: NoteCtx = { ...CTX, spqAt: () => 36000 }; // 80 BPM
    const fastSnare = gatedCinemaDrumsInstrument.renderNote(note(3800), { preset: 'miami_noir_kit', gateBeats: 0.5 }, fastCtx);
    const slowSnare = gatedCinemaDrumsInstrument.renderNote(note(3800), { preset: 'miami_noir_kit', gateBeats: 0.5 }, slowCtx);
    expect(slowSnare.l.length).toBeGreaterThan(fastSnare.l.length * 1.4);

    // Reverse-suck crash (49) builds energy before peak impact
    const crash = gatedCinemaDrumsInstrument.renderNote(note(4900), { preset: 'chrome_synth_kit' }, CTX);
    const preRms = rms(crash.l, 1000, 6000);
    const tailRms = rms(crash.l, 7000, 16000);
    expect(preRms).toBeGreaterThan(1e-4);
    expect(tailRms).toBeGreaterThan(preRms);

    // Closed hat (42) chokes open hat (46) in renderTrack
    const open = note(4600, { id: 'oh', start: 0, end: 4000 });
    const closed = note(4200, { id: 'ch', start: 3000, end: 5000 });
    const track = gatedCinemaDrumsInstrument.renderTrack!([open, closed], { preset: 'miami_noir_kit' }, CTX);
    const openOnly = gatedCinemaDrumsInstrument.renderNote(open, { preset: 'miami_noir_kit' }, CTX);
    expect(rms(track.l, 10000, 16000)).toBeLessThan(rms(openOnly.l, 10000, 16000) * 0.2);
  });
});
