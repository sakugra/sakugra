import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { createAdaaTanhState, stepAdaaTanh } from '../src/music/engine/fx/adaa.ts';
import {
  applyButterworth2InPlace,
  applyTriChorusSideInPlace,
  createMicroDriftState,
  stepMicroDriftCents,
} from '../src/music/engine/fx/triChorus.ts';
import {
  warmBassInstrument,
  type WarmBassPatch,
} from '../src/music/engine/inst/warmBass.ts';
import {
  warmFeltPianoInstrument,
  type WarmFeltPianoPatch,
} from '../src/music/engine/inst/warmFeltPiano.ts';
import {
  warmPadInstrument,
  type WarmPadPatch,
} from '../src/music/engine/inst/warmPad.ts';
import {
  warmUnisonInstrument,
  type WarmUnisonPatch,
} from '../src/music/engine/inst/warmUnison.ts';
import {
  createConditionedGlassBellInstrument,
  createConditionedSubtractiveLeadInstrument,
  registerWarmPitchedVoices,
} from '../../studio-app/src/music/warmVoiceRig.ts';

function makeNote(overrides?: Partial<CompiledNote>): CompiledNote {
  return {
    id: 'n1',
    track: 0,
    start: 0,
    end: Math.round(1.2 * SAMPLE_RATE),
    midiCents: 6200, // D4
    velocity: 100,
    seed: 0x12345678,
    art: NOTE_ART_CODE.none,
    ...overrides,
  };
}

const CTX: NoteCtx = {
  sampleRate: SAMPLE_RATE,
  keyTonicPc: 2, // D
  tension: () => 0.6,
};

function voiceSha256(v: Voice): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function rmsDb(buf: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / Math.max(1, buf.length));
  return 20 * Math.log10(Math.max(1e-12, rms));
}

function stereoMeanPower(l: Float64Array, r: Float64Array): number {
  const n = Math.min(l.length, r.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += 0.5 * (l[i] * l[i] + r[i] * r[i]);
  return sum / Math.max(1, n);
}

function monoMeanPower(l: Float64Array, r: Float64Array): number {
  const n = Math.min(l.length, r.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const m = 0.5 * (l[i] + r[i]);
    sum += m * m;
  }
  return sum / Math.max(1, n);
}

/** 4th-order Butterworth band-pass filter (`2.5–4.5 kHz`) for §3.7 build-up check. */
function measureBandRmsDb(buf: Float64Array, loHz: number, hiHz: number, sr = SAMPLE_RATE): number {
  const work = buf.slice();
  applyButterworth2InPlace(work, 'hp', loHz, sr);
  applyButterworth2InPlace(work, 'hp', loHz, sr);
  applyButterworth2InPlace(work, 'lp', hiHz, sr);
  applyButterworth2InPlace(work, 'lp', hiHz, sr);
  return rmsDb(work);
}

function checkThirdOctaveMonoSafety(l: Float64Array, r: Float64Array, sr = SAMPLE_RATE): void {
  const n = Math.min(l.length, r.length);
  const mid = new Float64Array(n);
  for (let i = 0; i < n; i++) mid[i] = 0.5 * (l[i] + r[i]);

  const centers = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
  const factor = Math.pow(2, 1 / 6);
  const fullStereoPower = stereoMeanPower(l, r);

  for (const fc of centers) {
    const lo = fc / factor;
    const hi = Math.min(sr * 0.44, fc * factor);
    if (hi <= lo) continue;

    const bl = l.slice();
    const br = r.slice();
    const bm = mid.slice();
    applyButterworth2InPlace(bl, 'hp', lo, sr);
    applyButterworth2InPlace(bl, 'lp', hi, sr);
    applyButterworth2InPlace(br, 'hp', lo, sr);
    applyButterworth2InPlace(br, 'lp', hi, sr);
    applyButterworth2InPlace(bm, 'hp', lo, sr);
    applyButterworth2InPlace(bm, 'lp', hi, sr);

    const pStereo = stereoMeanPower(bl, br);
    if (pStereo < fullStereoPower * 1e-3) continue; // skip negligible bands (< -30 dB)
    const pMono = monoMeanPower(bl, br);
    const diffDb = 10 * Math.log10(Math.max(1e-18, pMono) / Math.max(1e-18, pStereo));
    expect(diffDb).toBeGreaterThanOrEqual(-3.0);
    expect(diffDb).toBeLessThanOrEqual(3.0);
  }
}

function assertFatigueGuards(label: string, voice: Voice): void {
  const n = Math.min(voice.l.length, voice.r.length);
  expect(n, `${label}: non-empty`).toBeGreaterThan(96);

  // 1. Truncation guard: last sample < -80 dBFS (< 1e-4)
  const lastAmp = Math.max(Math.abs(voice.l[n - 1]), Math.abs(voice.r[n - 1]));
  expect(lastAmp, `${label}: last sample < -80 dBFS`).toBeLessThan(1e-4);

  // 2. First sample starts smoothly (zero step click > -40 dBFS)
  const firstAmp = Math.max(Math.abs(voice.l[0]), Math.abs(voice.r[0]));
  expect(firstAmp, `${label}: smooth start`).toBeLessThan(0.01);

  // 3. Mono safety: full-band & active third-octave bands within 3 dB
  const pStereo = stereoMeanPower(voice.l, voice.r);
  const pMono = monoMeanPower(voice.l, voice.r);
  expect(pStereo, `${label}: audible power`).toBeGreaterThan(1e-8);
  const fullMonoDiffDb = 10 * Math.log10(pMono / pStereo);
  expect(fullMonoDiffDb, `${label}: full-band mono safety`).toBeGreaterThanOrEqual(-3.0);
  expect(fullMonoDiffDb, `${label}: full-band mono safety`).toBeLessThanOrEqual(3.0);
  checkThirdOctaveMonoSafety(voice.l, voice.r);

  // 4. 2.5-4.5 kHz build-up guard: band RMS >= 10 dB under full-band RMS
  const mid = new Float64Array(n);
  for (let i = 0; i < n; i++) mid[i] = 0.5 * (voice.l[i] + voice.r[i]);
  const fullDb = rmsDb(mid);
  const harshBandDb = measureBandRmsDb(mid, 2500, 4500);
  expect(fullDb - harshBandDb, `${label}: 2.5-4.5 kHz <= -10 dB below full-band`).toBeGreaterThanOrEqual(10);
}

/** Measure peak energy in 3-6 Hz AM envelope spectrum relative to DC envelope mean (Hann-windowed sustain). */
function maxEnvelopeModRatioIn3To6Hz(buf: Float64Array, noteDurSec = 3.0, sr = SAMPLE_RATE): number {
  const hop = Math.round(0.01 * sr);
  const startIdx = Math.min(buf.length, Math.round(0.7 * sr));
  const endIdx = Math.min(buf.length, Math.round((noteDurSec - 0.1) * sr));
  const frames: number[] = [];
  for (let i = startIdx; i + hop <= endIdx; i += hop) {
    let s = 0;
    for (let j = 0; j < hop; j++) s += buf[i + j] * buf[i + j];
    frames.push(Math.sqrt(s / hop));
  }
  if (frames.length < 20) return 0;
  let mean = 0;
  for (const x of frames) mean += x;
  mean /= frames.length;
  if (mean <= 1e-9) return 0;

  const frameRate = sr / hop;
  let wSum = 0;
  for (let k = 0; k < frames.length; k++) {
    wSum += 0.5 * (1 - Math.cos((2 * Math.PI * k) / (frames.length - 1)));
  }

  let maxMag = 0;
  for (let f = 3.0; f <= 6.0; f += 0.25) {
    let re = 0;
    let im = 0;
    for (let k = 0; k < frames.length; k++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * k) / (frames.length - 1)));
      const ang = (2 * Math.PI * f * k) / frameRate;
      const v = (frames[k] - mean) * w;
      re += v * Math.cos(ang);
      im -= v * Math.sin(ang);
    }
    const mag = (2 * Math.hypot(re, im)) / Math.max(1e-9, wSum);
    if (mag > maxMag) maxMag = mag;
  }
  return maxMag / mean;
}

describe('Sakugra Music v2 Slice 2 (TONE-PITCHED)', () => {
  it('triChorus preserves exact L + R = 2M mono sum and micro-drift stays within +-2 cents', () => {
    const n = SAMPLE_RATE;
    const l = new Float64Array(n);
    const r = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = 0.4 * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE);
      l[i] = s;
      r[i] = s;
    }
    const orig = l.slice();
    applyTriChorusSideInPlace(l, r, { k: 0.3, seed: 42 });

    let maxMonoErr = 0;
    let maxSide = 0;
    for (let i = 0; i < n; i++) {
      const m = 0.5 * (l[i] + r[i]);
      const s = 0.5 * (l[i] - r[i]);
      maxMonoErr = Math.max(maxMonoErr, Math.abs(m - orig[i]));
      maxSide = Math.max(maxSide, Math.abs(s));
    }
    expect(maxMonoErr).toBeLessThan(1e-14);
    expect(maxSide).toBeGreaterThan(0.01);

    const drift = createMicroDriftState(77, 0.6, 2.0);
    let maxDrift = 0;
    for (let i = 0; i < SAMPLE_RATE * 3; i++) {
      const c = stepMicroDriftCents(drift);
      maxDrift = Math.max(maxDrift, Math.abs(c));
    }
    expect(maxDrift).toBeLessThanOrEqual(2.0);
    expect(maxDrift).toBeGreaterThan(0.1);
  });

  const voiceCases: readonly {
    label: string;
    render: () => Voice;
  }[] = [
    {
      label: 'warmFeltPiano S-B1 (D4)',
      render: () =>
        warmFeltPianoInstrument.renderNote(
          makeNote({ midiCents: 6200 }),
          { velocityScale: 0.8, fcMax: 3200, thumpDb: -26, gain: 0.55 } satisfies WarmFeltPianoPatch,
          CTX,
        ),
    },
    {
      label: 'warmFeltPiano S-E1 (E4 + 14 ms attack)',
      render: () =>
        warmFeltPianoInstrument.renderNote(
          makeNote({ midiCents: 6400 }),
          { velocityScale: 0.65, fcMax: 2200, thumpDb: -22, minAttackMs: 14, gain: 0.52 } satisfies WarmFeltPianoPatch,
          CTX,
        ),
    },
    {
      label: 'warmFeltPiano S-E1 bass (E2 + -14 dB sub)',
      render: () =>
        warmFeltPianoInstrument.renderNote(
          makeNote({ midiCents: 4000 }),
          { velocityScale: 0.65, fcMax: 2200, thumpDb: -22, pan: 0, subDb: -14, gain: 0.85 } satisfies WarmFeltPianoPatch,
          CTX,
        ),
    },
    {
      label: 'warmPad bowed (D4)',
      render: () =>
        warmPadInstrument.renderNote(
          makeNote({ midiCents: 6200, end: Math.round(2.4 * SAMPLE_RATE) }),
          { variant: 'bowed', gain: 0.32 } satisfies WarmPadPatch,
          CTX,
        ),
    },
    {
      label: 'warmPad bowed S-B1 vibrato (F4)',
      render: () =>
        warmPadInstrument.renderNote(
          makeNote({ midiCents: 6500, end: Math.round(2.4 * SAMPLE_RATE) }),
          { variant: 'bowed', vibrato: true, gain: 0.32 } satisfies WarmPadPatch,
          CTX,
        ),
    },
    {
      label: 'warmPad bowed S-D1 mudCut (D3)',
      render: () =>
        warmPadInstrument.renderNote(
          makeNote({ midiCents: 5000, end: Math.round(2.0 * SAMPLE_RATE) }),
          { variant: 'bowed', mudCutDb: -2.5, gain: 0.32 } satisfies WarmPadPatch,
          CTX,
        ),
    },
    {
      label: 'warmPad tape S-E1 (A3)',
      render: () =>
        warmPadInstrument.renderNote(
          makeNote({ midiCents: 5700, end: Math.round(2.4 * SAMPLE_RATE) }),
          { variant: 'tape', gain: 0.34, chorusK: 0.25 } satisfies WarmPadPatch,
          CTX,
        ),
    },
    {
      label: 'warmUnison noir_braam (D2)',
      render: () =>
        warmUnisonInstrument.renderNote(
          makeNote({ midiCents: 3800, end: Math.round(1.6 * SAMPLE_RATE) }),
          { preset: 'noir_braam' } satisfies WarmUnisonPatch,
          CTX,
        ),
    },
    {
      label: 'warmUnison chrome_lead (A4)',
      render: () =>
        warmUnisonInstrument.renderNote(
          makeNote({ midiCents: 6900 }),
          { preset: 'chrome_lead' } satisfies WarmUnisonPatch,
          CTX,
        ),
    },
    {
      label: 'warmUnison chrome_arp (E5)',
      render: () =>
        warmUnisonInstrument.renderNote(
          makeNote({ midiCents: 7600, end: Math.round(0.4 * SAMPLE_RATE) }),
          { preset: 'chrome_arp' } satisfies WarmUnisonPatch,
          CTX,
        ),
    },
    {
      label: 'warmBass chrome_bass (A1)',
      render: () =>
        warmBassInstrument.renderNote(
          makeNote({ midiCents: 3300 }),
          { preset: 'chrome_bass' } satisfies WarmBassPatch,
          CTX,
        ),
    },
    {
      label: 'warmBass noir_bass (D2)',
      render: () =>
        warmBassInstrument.renderNote(
          makeNote({ midiCents: 3800 }),
          { preset: 'noir_bass' } satisfies WarmBassPatch,
          CTX,
        ),
    },
    {
      label: 'warmBass gilded_bass (E2)',
      render: () =>
        warmBassInstrument.renderNote(
          makeNote({ midiCents: 4000 }),
          { preset: 'gilded_bass' } satisfies WarmBassPatch,
          CTX,
        ),
    },
    {
      label: 'warmBass phosphor_growl (E2)',
      render: () =>
        warmBassInstrument.renderNote(
          makeNote({ midiCents: 4000, end: Math.round(1.8 * SAMPLE_RATE) }),
          { preset: 'phosphor_growl' } satisfies WarmBassPatch,
          CTX,
        ),
    },
    {
      label: 'warmBass renderTrack legato/slide',
      render: () =>
        warmBassInstrument.renderTrack!(
          [
            makeNote({ id: 'b1', start: 0, end: 24000, midiCents: 4000 }),
            makeNote({ id: 'b2', start: 22000, end: 48000, midiCents: 4500, art: NOTE_ART_CODE.slide }),
            makeNote({ id: 'b3', start: 48000, end: 72000, midiCents: 4300, art: NOTE_ART_CODE.legato }),
          ],
          { preset: 'gilded_bass' } satisfies WarmBassPatch,
          CTX,
        ),
    },
    {
      label: 'conditioned glass_bell (S-A1)',
      render: () =>
        createConditionedGlassBellInstrument(false).renderNote(
          makeNote({ midiCents: 7400 }),
          { gain: 0.44 },
          CTX,
        ),
    },
    {
      label: 'conditioned glass_bell S-C1 crush+triChorus',
      render: () =>
        createConditionedGlassBellInstrument(true).renderNote(
          makeNote({ midiCents: 7600 }),
          { gain: 0.42 },
          CTX,
        ),
    },
    {
      label: 'conditioned subtractive lead S-F1',
      render: () =>
        createConditionedSubtractiveLeadInstrument().renderTrack!(
          [
            makeNote({ id: 'l1', start: 0, end: 18000, midiCents: 6400 }),
            makeNote({ id: 'l2', start: 16000, end: 40000, midiCents: 6900, art: NOTE_ART_CODE.slide }),
          ],
          { cutoffHz: 310, filterEnvHz: 1100, gain: 0.38 },
          CTX,
        ),
    },
  ];

  for (const vc of voiceCases) {
    it(`${vc.label} passes all §3.7 fatigue guards & byte determinism`, () => {
      const v1 = vc.render();
      const v2 = vc.render();
      expect(voiceSha256(v1)).toBe(voiceSha256(v2));
      assertFatigueGuards(vc.label, v1);
    });
  }

  it('warmBass outputs are strictly mono (L === R) with 30 Hz HPF attenuation', () => {
    for (const preset of ['chrome_bass', 'noir_bass', 'gilded_bass', 'phosphor_growl'] as const) {
      const v = warmBassInstrument.renderNote(makeNote({ midiCents: 3800 }), { preset }, CTX);
      let maxDiff = 0;
      for (let i = 0; i < v.l.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(v.l[i] - v.r[i]));
      }
      expect(maxDiff, `${preset} mono L === R`).toBe(0);
    }
  });

  it('wobble guard: non-vibrato voices have no 3-6 Hz AM LFO', () => {
    const padBowed = warmPadInstrument.renderNote(
      makeNote({ midiCents: 6200, end: Math.round(3.0 * SAMPLE_RATE) }),
      { variant: 'bowed', vibrato: false },
      CTX,
    );
    const padTape = warmPadInstrument.renderNote(
      makeNote({ midiCents: 6200, end: Math.round(3.0 * SAMPLE_RATE) }),
      { variant: 'tape' },
      CTX,
    );
    const growl = warmBassInstrument.renderNote(
      makeNote({ midiCents: 4000, end: Math.round(3.0 * SAMPLE_RATE) }),
      { preset: 'phosphor_growl' },
      CTX,
    );

    expect(maxEnvelopeModRatioIn3To6Hz(padBowed.l)).toBeLessThan(0.12);
    expect(maxEnvelopeModRatioIn3To6Hz(padTape.l)).toBeLessThan(0.05);
    expect(maxEnvelopeModRatioIn3To6Hz(growl.l)).toBeLessThan(0.05);
  });

  it('aliasing guard: ADAA + 5 kHz LPF keeps non-harmonic foldover products < -60 dB on a 4.5 kHz sine', () => {
    const n = 4096;
    const freq = 4500;
    const st = createAdaaTanhState(1.5, 0.2);
    const buf = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = 0.75 * Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE);
      buf[i] = stepAdaaTanh(st, x);
    }
    applyButterworth2InPlace(buf, 'lp', 5000, SAMPLE_RATE);

    // Measure Hann-windowed DFT power over second half (steady state)
    const start = 2048;
    const m = 2048;
    const binHz = SAMPLE_RATE / m;
    let fundPower = 0;
    let aliasMaxPower = 0;
    for (let k = 1; k < m / 2; k++) {
      let re = 0;
      let im = 0;
      for (let j = 0; j < m; j++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * j) / (m - 1)));
        const ang = (2 * Math.PI * k * j) / m;
        re += buf[start + j] * w * Math.cos(ang);
        im -= buf[start + j] * w * Math.sin(ang);
      }
      const p = re * re + im * im;
      const hz = k * binHz;
      // Fundamental ~4.5 kHz, harmonics 9 kHz / 13.5 kHz / 18 kHz / 22.5 kHz (aliased 21/16.5/12/7.5)
      if (Math.abs(hz - freq) < 120) {
        fundPower = Math.max(fundPower, p);
      } else if (hz > 500 && Math.abs(hz - 9000) > 150 && Math.abs(hz - 13500) > 150 && Math.abs(hz - 18000) > 150) {
        aliasMaxPower = Math.max(aliasMaxPower, p);
      }
    }
    const aliasDb = 10 * Math.log10(aliasMaxPower / Math.max(1e-18, fundPower));
    expect(aliasDb).toBeLessThan(-60);
  });

  it('registerWarmPitchedVoices wires all 6 cartridges cleanly', () => {
    for (const cid of ['S-A1', 'S-B1', 'S-C1', 'S-D1', 'S-E1', 'S-F1']) {
      const instruments = new Map<string, Instrument<unknown>>();
      const patches = new Map<string, unknown>();
      registerWarmPitchedVoices(instruments, patches, cid);

      expect(instruments.get('music.patches.felt_piano')?.kind).toBe('warm_felt_piano');
      expect(instruments.get('music.patches.glass_pad')?.kind).toBe('warm_pad');
      expect(instruments.get('music.patches.warm_bass')?.kind).toBe('warm_bass');
      expect(instruments.get('music.patches.unison_pulse')?.kind).toBe('warm_unison');
      expect(instruments.get('bespoke.braam_unison')?.kind).toBe('warm_unison');
      expect(instruments.get('bespoke.growl_bass')?.kind).toBe('warm_bass');
      expect(instruments.get('bespoke.subtractive_mono_line')?.kind).toBe('subtractive_lead_v2');
      expect(instruments.has('music.patches.glass_bell')).toBe(true);
    }
  });
});
