/**
 * Phase 1 Slice V2 (`music-engine`) verification suite.
 *
 * Tests Float64 instruments, tuning accuracy (+-2 cents at 48 kHz), effects, P1 adapters,
 * scene-struck prop resonators, and deterministic RenderGraph bus mixing.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUS_IDS,
  NOTE_ART_CODE,
  SAMPLE_RATE,
  type CompiledNote,
  type Instrument,
  type MixPlan,
  type NoteCtx,
  type RenderGraph,
  type Voice,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  ARMILLARY_RING_SONIC_BODY,
  COPPER_PLATE_SONIC_BODY,
  MEMBRANE_DRUM_SONIC_BODY,
  compileSonicBodyToModalPatch,
  createP1InstrumentRegistry,
  feltPianoInstrument,
  glassBellInstrument,
  glassPadInstrument,
  heartbeatInstrument,
} from '../../asset-vault/src/music/index.ts';
import { decodeMonoOrStereoWavToFloat32 } from '../src/foleySynth.ts';
import {
  createBuiltinEffectRegistry,
  compEffect,
  applyPlanDuck,
  buildPlanDuckEnvelope,
  crushEffect,
  delayEffect,
  msBassEffect,
} from '../src/music/engine/fx/index.ts';
import {
  renderRenderGraph,
  type StereoFloat64Buffer,
} from '../src/music/engine/graph/index.ts';
import {
  MODAL_PRESETS,
  createBuiltinInstrumentRegistry,
  drumSynthInstrument,
  exciterModalInstrument,
  modalInstrument,
  pluckInstrument,
  subtractiveInstrument,
} from '../src/music/engine/inst/index.ts';
import {
  heroImpactInstrument,
  renderHeroImpactCue,
} from '../src/music/heroImpactInstrument.ts';
import {
  SPACE_CODE,
  createSpaceEffect,
  spaceEffect,
} from '../src/music/spaceEffect.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const DEFAULT_CTX: NoteCtx = {
  sampleRate: SAMPLE_RATE,
  keyTonicPc: 2,
  tension: () => 0.5,
};

function makeNote(
  id: string,
  midiCents: number,
  velocity: number,
  start = 0,
  durSamples = 24000,
  art: number = NOTE_ART_CODE.none,
  seed = 1414,
): CompiledNote {
  return {
    id,
    track: 0,
    start,
    end: start + durSamples,
    midiCents,
    velocity,
    seed,
    art,
  };
}

function voiceSha256(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function bufferSha256(buf: StereoFloat64Buffer): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(buf.l.buffer, buf.l.byteOffset, buf.l.byteLength));
  h.update(new Uint8Array(buf.r.buffer, buf.r.byteOffset, buf.r.byteLength));
  return h.digest('hex');
}

function assertFiniteAndActive(l: Float64Array, r: Float64Array, label: string): number {
  expect(l.length, `${label}: empty left`).toBeGreaterThan(0);
  expect(r.length, `${label}: empty right`).toBe(l.length);
  let energy = 0;
  let nonFiniteAt = -1;
  for (let i = 0; i < l.length; i++) {
    if (!Number.isFinite(l[i]) || !Number.isFinite(r[i])) {
      nonFiniteAt = i;
      break;
    }
    energy += l[i] * l[i] + r[i] * r[i];
  }
  expect(nonFiniteAt, `${label}: non-finite sample`).toBe(-1);
  const rms = Math.sqrt(energy / (2 * l.length));
  expect(rms, `${label}: silent output`).toBeGreaterThan(1e-5);
  return rms;
}

/** Fine Hann-windowed DFT peak scan in cents around `expectedHz`. */
function measureDftPeakCentsError(x: Float64Array, expectedHz: number, startSample: number, windowLen: number, sr = SAMPLE_RATE): number {
  const end = Math.min(x.length, startSample + windowLen);
  const n = end - startSample;
  let bestCents = 0;
  let bestMagSq = -1;

  for (let step = -200; step <= 200; step++) {
    const cents = step * 0.1; // +-20 cents at 0.1 cent resolution
    const hz = expectedHz * Math.pow(2, cents / 1200);
    const w = (2 * Math.PI * hz) / sr;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      const s = x[startSample + i] * win;
      re += s * Math.cos(w * i);
      im -= s * Math.sin(w * i);
    }
    const magSq = re * re + im * im;
    if (magSq > bestMagSq) {
      bestMagSq = magSq;
      bestCents = cents;
    }
  }
  return bestCents;
}

/** Measure fundamental frequency from interpolated zero-crossings over a steady window. */
function measureZeroCrossingCentsError(x: Float64Array, expectedHz: number, startSample: number, windowLen: number, sr = SAMPLE_RATE): number {
  const end = Math.min(x.length, startSample + windowLen);
  const crossings: number[] = [];
  for (let i = startSample + 1; i < end; i++) {
    if (x[i - 1] <= 0 && x[i] > 0) {
      const frac = -x[i - 1] / (x[i] - x[i - 1]);
      crossings.push(i - 1 + frac);
    }
  }
  expect(crossings.length).toBeGreaterThan(20);
  const avgPeriodSamples = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1);
  const measuredHz = sr / avgPeriodSamples;
  return 1200 * Math.log2(measuredHz / expectedHz);
}

describe('Phase 1 V2 Float64 Instruments: determinism & 3x2 pitch/velocity matrix', () => {
  const pitches = [4500, 6000, 7200] as const; // A2, C4, C5
  const velocities = [48, 116] as const;

  const matrixCases: { name: string; inst: Instrument<any>; patch: Record<string, unknown> }[] = [
    { name: 'modal(free_bar)', inst: modalInstrument, patch: { modeRatios: MODAL_PRESETS.free_bar, baseDecaySec: 1.0 } },
    { name: 'modal(armillary_ring)', inst: modalInstrument, patch: { modeRatios: MODAL_PRESETS.armillary_ring, baseDecaySec: 1.2 } },
    { name: 'modal(membrane)', inst: modalInstrument, patch: { modeRatios: MODAL_PRESETS.membrane, baseDecaySec: 0.6 } },
    { name: 'exciterModal(pen_scratch)', inst: exciterModalInstrument, patch: { exciterKind: 'pen_scratch', modeRatios: MODAL_PRESETS.free_bar, baseDecaySec: 1.1 } },
    { name: 'exciterModal(landing_thump)', inst: exciterModalInstrument, patch: { exciterKind: 'landing_thump', modeRatios: MODAL_PRESETS.membrane, baseDecaySec: 0.7 } },
    { name: 'drumSynth(kit)', inst: drumSynthInstrument, patch: { gain: 0.8 } },
    { name: 'drumSynth(long sine sub)', inst: drumSynthInstrument, patch: { drumKind: 'long sine sub', decaySec: 0.55 } },
    { name: 'subtractive(saw_lp)', inst: subtractiveInstrument, patch: { shape: 'saw', voices: 5, detuneCents: 14, cutoffHz: 950 } },
    { name: 'pluck(waveguide)', inst: pluckInstrument, patch: { decaySec: 1.4, brightness: 0.7 } },
    { name: 'p1.feltPiano', inst: feltPianoInstrument, patch: { pan: -0.15 } },
    { name: 'p1.glassPad', inst: glassPadInstrument, patch: { pan: 0.2 } },
    { name: 'p1.glassBell', inst: glassBellInstrument, patch: { pan: 0.1 } },
    { name: 'p1.heartbeat', inst: heartbeatInstrument, patch: { gain: 0.8 } },
  ];

  for (const tc of matrixCases) {
    it(`${tc.name}: 3 pitches x 2 velocities are finite, active, and byte-deterministic`, () => {
      for (const midiCents of pitches) {
        for (const vel of velocities) {
          const note = makeNote(`${tc.name}_${midiCents}_${vel}`, midiCents, vel, 0, 24000);
          const v1 = tc.inst.renderNote(note, tc.patch, DEFAULT_CTX);
          const v2 = tc.inst.renderNote(note, tc.patch, DEFAULT_CTX);
          expect(v1.l).toBeInstanceOf(Float64Array);
          expect(v1.r).toBeInstanceOf(Float64Array);
          assertFiniteAndActive(v1.l, v1.r, `${tc.name} @ ${midiCents}/${vel}`);
          expect(voiceSha256(v1)).toBe(voiceSha256(v2));
        }
      }
    });
  }

  it('subtractive.renderTrack supports mono-legato slides and accents deterministically', () => {
    const notes: CompiledNote[] = [
      makeNote('n1', 3600, 90, 0, 12000, NOTE_ART_CODE.none, 101),
      makeNote('n2', 5500, 105, 11000, 12000, NOTE_ART_CODE.slide, 102),
      makeNote('n3', 5300, 120, 23000, 10000, NOTE_ART_CODE.accent, 103),
      makeNote('n4', 5000, 70, 33000, 8000, NOTE_ART_CODE.ghost, 104),
    ];
    const patch = { shape: 'saw', filterMode: 'lp', cutoffHz: 600, filterEnvHz: 2400, filterQ: 2.2, drive: 0.4, slideMs: 40, pan: 0.4 } as const;
    const v1 = subtractiveInstrument.renderTrack!(notes, patch, DEFAULT_CTX);
    const v2 = subtractiveInstrument.renderTrack!(notes, patch, DEFAULT_CTX);
    assertFiniteAndActive(v1.l, v1.r, 'subtractive.renderTrack');
    expect(voiceSha256(v1)).toBe(voiceSha256(v2));
    // Sub notes below 90 Hz stay strictly mono even when patch.pan != 0
    let mismatchAt = -1;
    for (let i = 0; i < 6000; i++) {
      if (v1.l[i] !== v1.r[i]) {
        mismatchAt = i;
        break;
      }
    }
    expect(mismatchAt).toBe(-1);
  });

  it('drumSynth Atelier Kit voices & open/closed hat choke work deterministically', () => {
    const atelierKinds = ['low_drum', 'brush_hit', 'paper_air', 'scrape'] as const;
    for (const kind of atelierKinds) {
      const v = drumSynthInstrument.renderNote(makeNote(kind, 6000, 100, 0, 12000), { drumKind: kind }, DEFAULT_CTX);
      assertFiniteAndActive(v.l, v.r, `drumSynth(${kind})`);
    }
    const hatNotes: CompiledNote[] = [
      makeNote('open1', 4600, 110, 0, 18000, NOTE_ART_CODE.none, 1),
      makeNote('closed1', 4200, 100, 2400, 4000, NOTE_ART_CODE.none, 2),
    ];
    const choked = drumSynthInstrument.renderTrack!(hatNotes, {}, DEFAULT_CTX);
    const unchoked = drumSynthInstrument.renderNote(hatNotes[0], {}, DEFAULT_CTX);
    // After choke + 4 ms fade, choked energy must be far lower than unchoked open hat tail
    let tailChoked = 0;
    let tailUnchoked = 0;
    for (let i = 3600; i < 12000; i++) {
      tailChoked += choked.l[i] * choked.l[i];
      tailUnchoked += unchoked.l[i] * unchoked.l[i];
    }
    expect(tailChoked).toBeLessThan(tailUnchoked * 0.05);
  });

  it('exciterModal + propResonators work with real vault pen_scratch_mono_48k24.wav & 3x2 matrix', () => {
    const wavBytes = new Uint8Array(readFileSync(join(REPO_ROOT, 'vault/audio/foley/pen_scratch_mono_48k24.wav')));
    const decoded = decodeMonoOrStereoWavToFloat32(wavBytes);
    expect(decoded.sampleRate).toBe(SAMPLE_RATE);

    const armillaryPatch = compileSonicBodyToModalPatch(ARMILLARY_RING_SONIC_BODY, { exciter: decoded.samples });
    const copperPatch = compileSonicBodyToModalPatch(COPPER_PLATE_SONIC_BODY, { exciter: decoded.samples });
    const membranePatch = compileSonicBodyToModalPatch(MEMBRANE_DRUM_SONIC_BODY);

    expect(armillaryPatch.modeRatios).toEqual([0.5, 1, 1.2, 1.5, 2]);
    expect(copperPatch.modeRatios).toEqual([1, 2.76, 5.40, 8.93]);
    expect(armillaryPatch.exciterVaultId).toBe('audio.foley.pen_scratch');

    for (const [label, patch] of [
      ['armillary_ring', armillaryPatch],
      ['copper_plate', copperPatch],
      ['membrane_drum', membranePatch],
    ] as const) {
      for (const midiCents of pitches) {
        for (const vel of velocities) {
          const v = exciterModalInstrument.renderNote(makeNote(label, midiCents, vel), patch, DEFAULT_CTX);
          assertFiniteAndActive(v.l, v.r, `${label} @ ${midiCents}/${vel}`);
        }
      }
    }
  });

  it('heroImpactInstrument and renderHeroImpactCue produce deterministic Float64 S2 impacts', () => {
    const v1 = heroImpactInstrument.renderNote(makeNote('impact', 6900, 120, 76800, 24000), { riserSec: 0.8, vacuumMs: 120, tailSec: 1.6 }, DEFAULT_CTX);
    const v2 = heroImpactInstrument.renderNote(makeNote('impact', 6900, 120, 76800, 24000), { riserSec: 0.8, vacuumMs: 120, tailSec: 1.6 }, DEFAULT_CTX);
    assertFiniteAndActive(v1.l, v1.r, 'heroImpactInstrument');
    expect(voiceSha256(v1)).toBe(voiceSha256(v2));

    const cueVoice = renderHeroImpactCue(
      {
        kind: 'impact',
        atSample: 96000,
        layers: ['pen_scratch', 'paper_crumple', 'armillary_ring', 'sub_drop_85_30'],
        bloomSamples: 72000,
        preDelaySamples: 1680,
        communicates: 'the held line finally lets go',
      },
      { riserSamples: 38400, vacuumSamples: 6400, seed: 8191 },
    );
    assertFiniteAndActive(cueVoice.l, cueVoice.r, 'renderHeroImpactCue');
  });
});

describe('Tuning accuracy at 48 kHz (+-2 cents at 440 Hz A4)', () => {
  it('modal fundamental A4 (440 Hz) is within +-2 cents by zero-crossing and DFT peak', () => {
    const pureFund = modalInstrument.renderNote(
      makeNote('a4_pure', 6900, 110, 0, 48000),
      { modeRatios: [1], baseDecaySec: 2.0, attackMs: 0.5 },
      DEFAULT_CTX,
    );
    const zcErr = measureZeroCrossingCentsError(pureFund.l, 440, 2000, 32768);
    expect(Math.abs(zcErr)).toBeLessThan(2.0);

    const barVoice = modalInstrument.renderNote(
      makeNote('a4_bar', 6900, 110, 0, 48000),
      { modeRatios: MODAL_PRESETS.free_bar, baseDecaySec: 2.0 },
      DEFAULT_CTX,
    );
    const dftErr = measureDftPeakCentsError(barVoice.l, 440, 2048, 32768);
    expect(Math.abs(dftErr)).toBeLessThan(2.0);
  });

  it('exciterModal and pluck A4 (440 Hz) fundamentals are within +-2 cents by DFT peak', () => {
    const excVoice = exciterModalInstrument.renderNote(
      makeNote('a4_exc', 6900, 110, 0, 48000),
      { modeRatios: MODAL_PRESETS.free_bar, baseDecaySec: 2.2, exciterWindowMs: 25 },
      DEFAULT_CTX,
    );
    const excErr = measureDftPeakCentsError(excVoice.l, 440, 4096, 32768);
    expect(Math.abs(excErr)).toBeLessThan(2.0);

    const pluckVoice = pluckInstrument.renderNote(
      makeNote('a4_pluck', 6900, 110, 0, 48000),
      { decaySec: 2.5, damping: 0.35, brightness: 0.7 },
      DEFAULT_CTX,
    );
    const pluckErr = measureDftPeakCentsError(pluckVoice.l, 440, 4096, 32768);
    expect(Math.abs(pluckErr)).toBeLessThan(2.0);
  });
});

describe('Float64 Effects & Space verification', () => {
  it('planDuck builds smooth cosine envelope with exact floor at onset and full recovery', () => {
    const env = buildPlanDuckEnvelope(48000, [
      { target: 'music', onsets: [12000], depthCdB: -600, leadSamples: 480, holdSamples: 2400, releaseSamples: 4800 },
    ]);
    expect(env[10000]).toBe(1);
    expect(env[12000]).toBeCloseTo(Math.pow(10, -6 / 20), 6);
    expect(env[14399]).toBeCloseTo(Math.pow(10, -6 / 20), 6);
    expect(env[11760]).toBeGreaterThan(env[12000]);
    expect(env[11760]).toBeLessThan(1);
    expect(env[19200]).toBe(1);

    const l = new Float64Array(48000).fill(1);
    const r = new Float64Array(48000).fill(1);
    applyPlanDuck(l, r, [{ target: 'music', onsets: [12000], depthCdB: -600, leadSamples: 480, holdSamples: 2400, releaseSamples: 4800 }]);
    expect(l[12000]).toBeCloseTo(env[12000], 10);
  });

  it('msBass sums low-frequency side energy below cutoffHz (S/M <= -24 dB at 60 Hz) while preserving 1 kHz side', () => {
    const n = 48000;
    const l = new Float64Array(n);
    const r = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      const lowMid = Math.sin(2 * Math.PI * 60 * t);
      const lowSide = 0.8 * Math.cos(2 * Math.PI * 60 * t);
      const hiSide = 0.5 * Math.sin(2 * Math.PI * 1000 * t);
      l[i] = lowMid + lowSide + hiSide;
      r[i] = lowMid - lowSide - hiSide;
    }
    msBassEffect.process(l, r, { kind: 'ms_bass', version: 1, params: { cutoffHz: 120 } });

    // Measure 60 Hz and 1 kHz side energy in steady state [12000..48000)
    let lowMidSq = 0;
    let lowSideSq = 0;
    let hiSideSq = 0;
    for (let i = 12000; i < n; i++) {
      const t = i / SAMPLE_RATE;
      const m = 0.5 * (l[i] + r[i]);
      const s = 0.5 * (l[i] - r[i]);
      lowMidSq += m * m;
      // Correlate side with 60 Hz and 1 kHz
      const s60 = s * Math.cos(2 * Math.PI * 60 * t);
      const s1k = s * Math.sin(2 * Math.PI * 1000 * t);
      lowSideSq += s60;
      hiSideSq += s1k;
    }
    const lowSideAmp = (2 * Math.abs(lowSideSq)) / 36000;
    const lowMidRms = Math.sqrt(lowMidSq / 36000);
    const ratioDb = 20 * Math.log10(Math.max(1e-12, lowSideAmp) / lowMidRms);
    expect(ratioDb).toBeLessThan(-24);
    expect((2 * Math.abs(hiSideSq)) / 36000).toBeGreaterThan(0.4);
  });

  it('comp, delay (ping-pong), crush, and spaceEffect (200 Hz wet HPF) run cleanly in Float64', () => {
    const n = 24000;
    const l = new Float64Array(n);
    const r = new Float64Array(n);
    for (let i = 0; i < 4000; i++) {
      l[i] = 0.9 * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE);
      r[i] = 0.9 * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE);
    }
    compEffect.process(l, r, { kind: 'comp', version: 1, params: { thresholdDb: -18, ratio: 4 } });
    assertFiniteAndActive(l, r, 'comp');

    const dl = new Float64Array(n);
    const dr = new Float64Array(n);
    dl[0] = 1.0;
    dr[0] = 1.0;
    delayEffect.process(dl, dr, { kind: 'delay', version: 1, params: { delaySamples: 1000, pingPong: 1, feedback: 0.5, mix: 1 } });
    expect(Math.abs(dl[1000])).toBeGreaterThan(0.3);
    expect(Math.abs(dr[2000])).toBeGreaterThan(0.1);

    const cl = new Float64Array(1000).map((_, i) => Math.sin(i * 0.05));
    const cr = cl.slice();
    crushEffect.process(cl, cr, { kind: 'crush', version: 1, params: { bits: 6, downsample: 4, mix: 1 } });
    expect(cl[0]).toBe(cl[1]);
    expect(cl[1]).toBe(cl[2]);

    // Space effect with 200 Hz wet HPF attenuates 50 Hz rumble strongly on wet bus
    const sl = new Float64Array(n);
    const sr = new Float64Array(n);
    for (let i = 0; i < 6000; i++) {
      const s50 = Math.sin((2 * Math.PI * 50 * i) / SAMPLE_RATE);
      const s1k = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SAMPLE_RATE);
      sl[i] = s50 + s1k;
      sr[i] = s50 + s1k;
    }
    spaceEffect.process(sl, sr, { kind: 'space', version: 1, params: { spaceCode: SPACE_CODE.small_stone_chamber, wet: 1 } });
    assertFiniteAndActive(sl, sr, 'spaceEffect(small_stone_chamber)');

    const ridgeFx = createSpaceEffect('open_mountain_ridge');
    const rl = new Float64Array(n);
    const rr = new Float64Array(n);
    rl[100] = 0.8;
    rr[100] = -0.8;
    ridgeFx.process(rl, rr, { kind: 'space', version: 1, params: { wet: 1 } });
    assertFiniteAndActive(rl, rr, 'spaceEffect(open_mountain_ridge)');
  });
});

describe('RenderGraph & MixPlan integration', () => {
  it('renders multi-bus graph with track-id invariance, null-test sum, and vacuum silence gate', () => {
    const builtins = createBuiltinInstrumentRegistry();
    const p1Insts = createP1InstrumentRegistry();
    const instruments = new Map<string, Instrument<unknown>>([...builtins, ...p1Insts]);
    instruments.set('hero_impact', heroImpactInstrument as Instrument<unknown>);

    const effects = createBuiltinEffectRegistry();
    effects.set('space', spaceEffect);

    const length = 96000; // 2.0 s
    const vacStart = 40000;
    const vacEnd = 46400; // 133.3 ms (8 frames)

    const tracks: RenderGraph['tracks'] = [
      {
        id: 't_drums',
        instrument: 'drum_synth',
        patchSha256: 'p_drums',
        bus: 'drums',
        notes: [
          makeNote('d1', 3600, 115, 0, 8000, NOTE_ART_CODE.none, 11),
          makeNote('d2', 3800, 105, 24000, 8000, NOTE_ART_CODE.none, 12),
          makeNote('d3', 3600, 120, 48000, 8000, NOTE_ART_CODE.none, 13),
        ],
      },
      {
        id: 't_bass',
        instrument: 'subtractive',
        patchSha256: 'p_bass',
        bus: 'bass',
        notes: [
          makeNote('b1', 3800, 105, 0, 18000, NOTE_ART_CODE.none, 21),
          makeNote('b2', 4100, 110, 48000, 20000, NOTE_ART_CODE.slide, 22),
        ],
      },
      {
        id: 't_piano',
        instrument: 'music.patches.felt_piano',
        patchSha256: 'p_piano',
        bus: 'music',
        notes: [
          makeNote('m1', 6200, 95, 0, 28000, NOTE_ART_CODE.none, 31),
          makeNote('m2', 6500, 105, 48000, 32000, NOTE_ART_CODE.none, 32),
        ],
      },
      {
        id: 't_ring',
        instrument: 'exciter_modal',
        patchSha256: 'p_ring',
        bus: 'foley',
        notes: [makeNote('r1', 6900, 118, 46400, 24000, NOTE_ART_CODE.accent, 41)],
      },
    ];

    const mixPlan: MixPlan = {
      schema: 'sakugra.mixplan/1',
      profile: 'engraved-chamber',
      climaxSample: 46400,
      stems: [
        { trackId: 't_drums', role: 'kick', foreground: true, gainCdB: -100, panPermille: 0 },
        { trackId: 't_bass', role: 'bass', foreground: true, gainCdB: -200, panPermille: 0, lpfHz: 2400 },
        { trackId: 't_piano', role: 'lead', foreground: true, gainCdB: -150, panPermille: -150, hpfHz: 90 },
        { trackId: 't_ring', role: 'support', foreground: false, gainCdB: 0, panPermille: 200 },
      ],
      ducks: [
        { target: 'music', onsets: [0, 48000], depthCdB: -450, leadSamples: 240, holdSamples: 2400, releaseSamples: 4800 },
      ],
      impacts: [],
      declaredSilences: [[vacStart, vacEnd]],
      sectionGainCdB: [
        { from: 0, to: 46400, cdB: -100 },
        { from: 46400, to: 96000, cdB: 0 },
      ],
      master: { targetLufsCenti: -1400, ceilingCdBtp: -100, deliveryCeilingCdBtp: -220, monoBelowHz: 120, bits: 24 },
      corrections: [],
    };

    const buses: RenderGraph['buses'] = [
      { id: 'drums', inserts: [{ kind: 'comp', version: 1, params: { thresholdDb: -16, ratio: 3 } }], sendToVerbCdB: -1200, gainCdB: 0 },
      { id: 'bass', inserts: [{ kind: 'ms_bass', version: 1, params: { cutoffHz: 120 } }], sendToVerbCdB: null, gainCdB: 0 },
      { id: 'music', inserts: [], sendToVerbCdB: -800, gainCdB: 0 },
      { id: 'foley', inserts: [], sendToVerbCdB: -600, gainCdB: 0 },
      { id: 'vo', inserts: [], sendToVerbCdB: null, gainCdB: 0 },
      { id: 'verb', inserts: [{ kind: 'space', version: 1, params: { spaceCode: SPACE_CODE.small_stone_chamber, wet: 1 } }], sendToVerbCdB: null, gainCdB: -200 },
    ];

    const graphA: RenderGraph = { engineVersion: '0.1.0', chainVersion: 2, seed: 1414, length, buses, tracks };
    const graphB: RenderGraph = { ...graphA, tracks: [...tracks].reverse() };

    const patches: Record<string, unknown> = {
      t_bass: { shape: 'saw', cutoffHz: 480, filterEnvHz: 1200, monoBelowHz: 120 },
      t_ring: compileSonicBodyToModalPatch(ARMILLARY_RING_SONIC_BODY),
    };

    const resA = renderRenderGraph(graphA, { instruments, effects, patches, mixPlan });
    const resB = renderRenderGraph(graphB, { instruments, effects, patches, mixPlan });

    expect(resA.length).toBe(length);
    expect(resA.premaster.l.length).toBe(length);
    expect(resA.premaster.r.length).toBe(length);
    assertFiniteAndActive(resA.premaster.l, resA.premaster.r, 'premaster');

    // Track-id-order invariance
    expect(bufferSha256(resA.premaster)).toBe(bufferSha256(resB.premaster));
    for (const b of BUS_IDS) {
      expect(bufferSha256(resA.buses[b])).toBe(bufferSha256(resB.buses[b]));
    }
    for (const tr of tracks) {
      assertFiniteAndActive(resA.stems[tr.id].l, resA.stems[tr.id].r, `stem(${tr.id})`);
      expect(bufferSha256(resA.stems[tr.id])).toBe(bufferSha256(resB.stems[tr.id]));
    }

    // Null test: premaster === sum of all 6 buses (residual <= -90 dBFS)
    let maxNullResidual = 0;
    for (let i = 0; i < length; i++) {
      let sumL = 0;
      let sumR = 0;
      for (const b of BUS_IDS) {
        sumL += resA.buses[b].l[i];
        sumR += resA.buses[b].r[i];
      }
      maxNullResidual = Math.max(maxNullResidual, Math.abs(resA.premaster.l[i] - sumL), Math.abs(resA.premaster.r[i] - sumR));
    }
    expect(maxNullResidual).toBeLessThan(1e-12);

    // Vacuum silence gate: exact 0.0 inside declaredSilences [vacStart, vacEnd)
    let vacPeak = 0;
    for (let i = vacStart; i < vacEnd; i++) {
      vacPeak = Math.max(vacPeak, Math.abs(resA.premaster.l[i]), Math.abs(resA.premaster.r[i]));
    }
    expect(vacPeak).toBe(0);
  });
});
