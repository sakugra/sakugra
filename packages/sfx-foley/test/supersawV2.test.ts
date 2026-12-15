import { createHash } from 'node:crypto';
import { NOTE_ART_CODE, SAMPLE_RATE, type CompiledNote, type NoteCtx, type Voice } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  SRAVE_VAULT_PATCHES,
  SUPERSAW_V2_MAX_VOICES,
  computeSupersawDetuneOffsets,
  createBuiltinInstrumentRegistry,
  renderSupersawV2Note,
  subtractiveInstrument,
  supersawV2Instrument,
  warmUnisonInstrument,
  type SubtractivePatch,
  type SupersawV2Patch,
  type WarmUnisonPatch,
} from '../src/music/engine/inst/index.ts';

const CTX: NoteCtx = { sampleRate: SAMPLE_RATE, keyTonicPc: 0, tension: () => 0.5 };

function note(midiCents: number, extra?: Partial<CompiledNote>): CompiledNote {
  return { id: 'n', track: 0, start: 0, end: 9600, midiCents, velocity: 110, seed: 4242, art: NOTE_ART_CODE.none, ...extra };
}

function sha(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function rms(x: Float64Array, from = 0, to = x.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return Math.sqrt(e / Math.max(1, to - from));
}

function expectActive(v: Voice): void {
  for (let i = 0; i < v.l.length; i++) {
    expect(Number.isFinite(v.l[i]) && Number.isFinite(v.r[i])).toBe(true);
  }
  expect(rms(v.l) + rms(v.r)).toBeGreaterThan(1e-3);
}

/** First-difference RMS over signal RMS in `[from, to)`: rises as the spectrum brightens. */
function brightness(x: Float64Array, from: number, to: number): number {
  const d = new Float64Array(to - from);
  for (let i = from; i < to; i++) d[i - from] = x[i] - x[i - 1];
  return rms(d) / rms(x, from, to);
}

/** Count rising zero crossings in `[from, to)`. */
function risingCrossings(x: Float64Array, from: number, to: number): number {
  let n = 0;
  for (let i = from + 1; i < to; i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
  return n;
}

const OPEN: SupersawV2Patch = {
  voices: 1, detuneCents: 0, subMix: 0, filterTopology: 'svf2', filterMode: 'lp12', cutoffHz: 16000, filterEnvHz: 0,
  resonance: 0, drive: 0, keyTrack: 0, voiceHpf: false, attackSec: 0.001, sustain: 1,
};

describe('Supersaw v2: unison voices, detune curves and phase modes', () => {
  it('computes 1..16 voice offsets in [-1, 1] and clamps above 16', () => {
    for (let n = 1; n <= SUPERSAW_V2_MAX_VOICES; n++) {
      for (const curve of ['linear', 'jp8k', 'super_exp'] as const) {
        const o = computeSupersawDetuneOffsets(n, curve);
        expect(o).toHaveLength(n);
        for (const x of o) expect(Math.abs(x)).toBeLessThanOrEqual(1);
      }
    }
    expect(computeSupersawDetuneOffsets(40, 'linear')).toHaveLength(16);
  });

  it('uses the asymmetric JP-8000 table at 7 voices and a dense super_exp core', () => {
    expect([...computeSupersawDetuneOffsets(7, 'jp8k')]).toEqual([-1.0, -0.571556, -0.17745, 0.0, 0.180982, 0.565021, 0.976635]);
    const j = computeSupersawDetuneOffsets(16, 'jp8k');
    expect(j[15]).toBeCloseTo(0.985, 12);
    expect(j[0]).toBe(-1);
    const lin = computeSupersawDetuneOffsets(16, 'linear');
    const sup = computeSupersawDetuneOffsets(16, 'super_exp');
    for (let i = 0; i < 16; i++) {
      expect(Math.abs(sup[i])).toBeLessThanOrEqual(Math.abs(lin[i]) + 1e-15);
      if (i > 0 && i < 15) expect(Math.abs(sup[i])).toBeLessThan(Math.abs(lin[i]));
    }
  });

  it('renders 1, 7 and 16 voices with distinct, finite, active output', () => {
    const hashes = new Set<string>();
    for (const voices of [1, 7, 16]) {
      const v = renderSupersawV2Note(note(6900), { preset: 'rave_anthem', voices }, CTX);
      expectActive(v);
      hashes.add(sha(v));
    }
    expect(hashes.size).toBe(3);
  });

  it('clamps detune at 100 cents and renders jp8k / super_exp / linear differently', () => {
    const base: SupersawV2Patch = { preset: 'hyper_lead', voices: 16 };
    expect(sha(renderSupersawV2Note(note(6400), { ...base, detuneCents: 250 }, CTX))).toBe(
      sha(renderSupersawV2Note(note(6400), { ...base, detuneCents: 100 }, CTX)),
    );
    const curves = new Set(
      (['linear', 'jp8k', 'super_exp'] as const).map((detuneCurve) => sha(renderSupersawV2Note(note(6400), { ...base, detuneCurve }, CTX))),
    );
    expect(curves.size).toBe(3);
  });

  it("'retrig_spread' phases ignore the note seed; 'random' phases follow it", () => {
    const p: SupersawV2Patch = { preset: 'rave_anthem', voices: 9, phaseMode: 'retrig_spread' };
    expect(sha(renderSupersawV2Note(note(6000, { seed: 1 }), p, CTX))).toBe(sha(renderSupersawV2Note(note(6000, { seed: 2 }), p, CTX)));
    const q: SupersawV2Patch = { ...p, phaseMode: 'random' };
    expect(sha(renderSupersawV2Note(note(6000, { seed: 1 }), q, CTX))).not.toBe(sha(renderSupersawV2Note(note(6000, { seed: 2 }), q, CTX)));
  });

  it('renders both filter topologies and is 2x bit-exact deterministic', () => {
    for (const filterTopology of ['svf2', 'ladder4'] as const) {
      const p: SupersawV2Patch = { preset: 'chrome_chord', voices: 12, filterTopology, resonance: 0.5 };
      const a = renderSupersawV2Note(note(6700), p, CTX);
      expectActive(a);
      expect(sha(a)).toBe(sha(renderSupersawV2Note(note(6700), p, CTX)));
    }
  });
});

describe('Supersaw v2: mono sub discipline and side width', () => {
  it('is bit-exact mono (L === R) for notes below 90 Hz, even with 16 voices and full width', () => {
    const v = renderSupersawV2Note(note(3300), { preset: 'dark_reese', voices: 16, sideScale: 0.75, spread: 1, pan: 0.6 }, CTX);
    expectActive(v);
    for (let i = 0; i < v.l.length; i++) expect(v.l[i]).toBe(v.r[i]);
  });

  it('keeps the sub oscillator strictly in the mid channel above 90 Hz', () => {
    const p: SupersawV2Patch = { preset: 'rave_anthem', voices: 7, sideScale: 0.7 };
    const withSub = renderSupersawV2Note(note(5700), { ...p, subMix: 0.8 }, CTX);
    const noSub = renderSupersawV2Note(note(5700), { ...p, subMix: 0 }, CTX);
    let sideEnergy = 0;
    for (let i = 0; i < withSub.l.length; i++) {
      const sA = withSub.l[i] - withSub.r[i];
      const sB = noSub.l[i] - noSub.r[i];
      expect(Math.abs(sA - sB)).toBeLessThan(1e-12);
      sideEnergy += sA * sA;
    }
    expect(sideEnergy).toBeGreaterThan(0);
  });

  it('caps sideScale at 0.75 and widens the side channel with sideScale', () => {
    const p: SupersawV2Patch = { preset: 'chrome_chord', voices: 8 };
    expect(sha(renderSupersawV2Note(note(6900), { ...p, sideScale: 2 }, CTX))).toBe(sha(renderSupersawV2Note(note(6900), { ...p, sideScale: 0.75 }, CTX)));
    const side = (s: number): number => {
      const v = renderSupersawV2Note(note(6900), { ...p, sideScale: s }, CTX);
      const d = new Float64Array(v.l.length);
      for (let i = 0; i < d.length; i++) d[i] = v.l[i] - v.r[i];
      return rms(d);
    };
    expect(side(0)).toBe(0);
    expect(side(0.75)).toBeGreaterThan(side(0.25) * 2);
  });
});

describe('Supersaw v2: MPE + modulation matrix', () => {
  it('pitchBend +1200 cents doubles the fundamental; a zero bend is bit-identical to none', () => {
    const plain = renderSupersawV2Note(note(5700), OPEN, CTX);
    expect(sha(renderSupersawV2Note(note(5700, { pitchBend: [{ t: 0, v: 0 }] }), OPEN, CTX))).toBe(sha(plain));
    const bent = renderSupersawV2Note(note(5700, { pitchBend: [{ t: 0, v: 1200 }] }), OPEN, CTX);
    const a = risingCrossings(plain.l, 2000, 8000);
    const b = risingCrossings(bent.l, 2000, 8000);
    expect(b / a).toBeGreaterThan(1.9);
    expect(b / a).toBeLessThan(2.1);
  });

  it('MPE timbre opens the filter (brighter first-difference energy)', () => {
    const p: SupersawV2Patch = { preset: 'rave_anthem', voices: 5, cutoffHz: 400, filterEnvHz: 0 };
    const dark = renderSupersawV2Note(note(6000), p, CTX);
    const bright = renderSupersawV2Note(note(6000, { timbre: [{ t: 0, v: 1 }] }), p, CTX);
    expect(brightness(bright.l, 1000, 8000)).toBeGreaterThan(brightness(dark.l, 1000, 8000) * 1.3);
  });

  it('reads unknown route sources from NoteCtx.modAt and tempo-syncs LFOs through NoteCtx.spqAt', () => {
    const lanes: string[] = [];
    const ctxMod: NoteCtx = { ...CTX, modAt: (lane, at) => (lanes.push(lane), at > 2400 ? 1 : 0) };
    const p: SupersawV2Patch = { preset: 'rave_anthem', voices: 3, modRoutes: [{ source: 'auto_cutoff', target: 'cutoff', amount: -2 }] };
    const a = renderSupersawV2Note(note(6000), p, ctxMod);
    const b = renderSupersawV2Note(note(6000), p, CTX);
    expect(lanes.length).toBeGreaterThan(0);
    expect(new Set(lanes)).toEqual(new Set(['auto_cutoff']));
    expect(sha(a)).not.toBe(sha(b));
    expect(brightness(a.l, 4000, 9000)).toBeLessThan(brightness(b.l, 4000, 9000));

    const lfo: SupersawV2Patch = { preset: 'rave_anthem', voices: 3, lfos: [{ id: 'wob', shape: 'sine', syncBeats: 0.25 }], modRoutes: [{ source: 'wob', target: 'cutoff', amount: 1.5 }] };
    const slow = renderSupersawV2Note(note(6000), lfo, { ...CTX, spqAt: () => 24000 });
    const fast = renderSupersawV2Note(note(6000), lfo, { ...CTX, spqAt: () => 6000 });
    expect(sha(slow)).not.toBe(sha(fast));
  });

  it('applies route via / curve / bipolar deterministically', () => {
    const p: SupersawV2Patch = {
      preset: 'hyper_lead',
      voices: 4,
      macros: [0.5, 1, 0, 0],
      lfos: [{ shape: 'triangle', rateHz: 3 }],
      modRoutes: [
        { source: 'lfo1', target: 'pitch', amount: 30, via: 'macro2', curve: 1 },
        { source: 'velocity', target: 'drive', amount: 0.5, bipolar: false },
        { source: 'macro1', target: 'pan', amount: 0.4 },
      ],
    };
    const a = renderSupersawV2Note(note(6200), p, CTX);
    expectActive(a);
    expect(sha(a)).toBe(sha(renderSupersawV2Note(note(6200), p, CTX)));
  });
});

describe('patchVersion 2 parity (subtractive, warmUnison) + v1 byte-exact non-regression', () => {
  const V1_SUB: SubtractivePatch = { shape: 'saw', voices: 5, detuneCents: 14, cutoffHz: 950 };
  const V1_WARM: WarmUnisonPatch = { preset: 'noir_braam' };

  it('treats patchVersion 1 and an omitted patchVersion as the same frozen v1 DSP', () => {
    const n = note(4500);
    expect(sha(subtractiveInstrument.renderNote(n, { ...V1_SUB, patchVersion: 1 }, CTX))).toBe(sha(subtractiveInstrument.renderNote(n, V1_SUB, CTX)));
    expect(sha(warmUnisonInstrument.renderNote(n, { ...V1_WARM, patchVersion: 1 }, CTX))).toBe(sha(warmUnisonInstrument.renderNote(n, V1_WARM, CTX)));
    const track = [note(4500, { id: 'a' }), note(4700, { id: 'b', start: 4800, end: 14400, art: NOTE_ART_CODE.slide })];
    expect(sha(subtractiveInstrument.renderTrack!(track, { ...V1_SUB, patchVersion: 1 }, CTX))).toBe(sha(subtractiveInstrument.renderTrack!(track, V1_SUB, CTX)));
  });

  it('pins v1 PCM SHA-256 for subtractive and warmUnison (ignores every v2-only field)', () => {
    const n = note(4500);
    const v2Only: SubtractivePatch & WarmUnisonPatch = {
      detuneCurve: 'super_exp', phaseMode: 'retrig_spread', sideScale: 0.7, filterTopology: 'ladder4',
      lfos: [{ shape: 'sine', rateHz: 5 }], modRoutes: [{ source: 'lfo1', target: 'cutoff', amount: 1 }],
    };
    const sub = sha(subtractiveInstrument.renderNote(n, V1_SUB, CTX));
    const warm = sha(warmUnisonInstrument.renderNote(n, V1_WARM, CTX));
    expect(sha(subtractiveInstrument.renderNote(n, { ...V1_SUB, ...v2Only }, CTX))).toBe(sub);
    expect(sha(warmUnisonInstrument.renderNote(n, { ...V1_WARM, ...v2Only }, CTX))).toBe(warm);
    expect(sub).toBe(V1_PINS.subtractive);
    expect(warm).toBe(V1_PINS.warmUnison);
  });

  it('routes patchVersion 2 through the v2 unison engine with 16 voices, curves, MPE and modAt', () => {
    const n = note(6400, { pitchBend: [{ t: 0, v: 0 }, { t: 1, v: 200 }], timbre: [{ t: 0, v: 0.2 }, { t: 1, v: 0.9 }] });
    const ctxMod: NoteCtx = { ...CTX, modAt: () => 0.5 };
    const sub = subtractiveInstrument.renderNote(n, { ...V1_SUB, patchVersion: 2, voices: 16, detuneCents: 80, detuneCurve: 'super_exp', filterTopology: 'ladder4', modRoutes: [{ source: 'lane', target: 'cutoff', amount: 1 }] }, ctxMod);
    const warm = warmUnisonInstrument.renderNote(n, { preset: 'chrome_lead', patchVersion: 2, voices: 16, detuneCents: 60, sideScale: 0.75 }, ctxMod);
    expectActive(sub);
    expectActive(warm);
    expect(sha(sub)).not.toBe(sha(subtractiveInstrument.renderNote(n, V1_SUB, CTX)));
    const track = [note(6400, { id: 'a' }), note(6700, { id: 'b', start: 4800, end: 14400 })];
    const tv = subtractiveInstrument.renderTrack!(track, { patchVersion: 2, voices: 3 }, CTX);
    expectActive(tv);
    expect(tv.l.length).toBeGreaterThan(14400);
  });

  it('keeps v2 notes below 90 Hz bit-exact mono for subtractive and warmUnison', () => {
    const n = note(3000);
    for (const v of [
      subtractiveInstrument.renderNote(n, { patchVersion: 2, voices: 9, sideScale: 0.75, subMix: 0.5 }, CTX),
      warmUnisonInstrument.renderNote(n, { preset: 'noir_braam', patchVersion: 2, voices: 16 }, CTX),
    ]) {
      expectActive(v);
      for (let i = 0; i < v.l.length; i++) expect(v.l[i]).toBe(v.r[i]);
    }
  });

  it('registers supersaw_v2, warm_unison, subtractive and wavetable and renders every S-rave vault patch', () => {
    const reg = createBuiltinInstrumentRegistry();
    for (const k of ['supersaw_v2', 'warm_unison', 'subtractive', 'wavetable']) expect(reg.has(k), k).toBe(true);
    expect(reg.get('supersaw_v2')).toBe(supersawV2Instrument);
    for (const [id, vp] of Object.entries(SRAVE_VAULT_PATCHES)) {
      const v = reg.get(vp.instrument)!.renderNote(note(6400), vp.patch, { ...CTX, spqAt: () => 24000 });
      expectActive(v);
      expect(sha(v), id).toBe(sha(reg.get(vp.instrument)!.renderNote(note(6400), vp.patch, { ...CTX, spqAt: () => 24000 })));
    }
  });
});

/** v1 golden PCM SHA-256 pins (identical to the pre-M1b `ed21bf8` renders; v1 code is untouched). */
const V1_PINS = {
  subtractive: '7ab0ffc523eb46b716ba88cc65b873802031fc42143d6660aabd7efda511740d',
  warmUnison: '62a5544ba11b958556520fac904dd87f6b644e940337fd96f3e3c7040f7463f3',
};
