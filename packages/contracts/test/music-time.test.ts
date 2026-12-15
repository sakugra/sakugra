/**
 * Phase 0 step P0.2 tests for Sakugra Music integer time, rational tempo conversion,
 * identity-keyed seed derivation, and Score / Timeline / Receipt 1.1.0 schema round-trips.
 */
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  VIDEO_FPS,
  computeMusicReceiptTreeHash,
  deriveMusicSeed,
  detHashStringU32,
  frameToSample,
  sampleToFrame,
  spqToBpmMilli,
  tickToSample,
  tickToSampleFromMap,
  validateScore,
  validateTimeline,
  type SakugraMusicReceipt,
  type Score,
  type TempoSeg,
  type Timeline,
} from '../src/index.ts';

/** Vertical-slice Score fixture aligned with section 3.4 (120 BPM, 12 bars, 1,440 frames). */
const SLICE_FIXTURE_SCORE: Score = {
  schema: 'sakugra.score/1',
  id: 'burin-nocturne-fixture',
  seed: 1414,
  salt: '0123456789abcdef0123456789abcdef',
  composerVersion: '0.1.0',
  clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: 1440 },
  tempo: [{ tick: 0, sample: 0, spq: [24000, 1] }],
  meter: [{ tick: 0, num: 4, den: 4 }],
  key: { tonicPc: 2, mode: 'dorian' },
  brief: {
    arc: 'ink dries, breath held, bell breaks',
    heroes: ['music.patches.felt_piano', 'music.props.armillary_ring'],
    climaxTick: 8 * 4 * PPQ,
  },
  sonic: { cartridge: 'S-B1', visual: ['B07'] },
  tension: [
    [0, 150],
    [500, 620],
    [667, 1000],
    [1000, 200],
  ],
  anchors: [{ frame: 960, kind: 'hitstop', want: 'impact', weight: 100 }],
  song: {
    sections: [
      { id: 'intro', role: 'intro', startBar: 0, bars: 2, energy: 250, order: [{ trackId: 'piano', patternId: 'p_intro', atBar: 0, repeat: 2 }] },
      { id: 'theme', role: 'theme', startBar: 2, bars: 4, energy: 550, order: [{ trackId: 'piano', patternId: 'p_theme', atBar: 0, repeat: 2 }] },
      { id: 'build', role: 'build', startBar: 6, bars: 1, energy: 750, order: [{ trackId: 'piano', patternId: 'p_theme', atBar: 0, repeat: 1 }] },
      { id: 'hush', role: 'hush', startBar: 7, bars: 1, energy: 120, order: [] },
      { id: 'drop', role: 'drop', startBar: 8, bars: 3, energy: 1000, order: [{ trackId: 'ring', patternId: 'p_drop', atBar: 0, repeat: 1 }] },
      { id: 'outro', role: 'outro', startBar: 11, bars: 1, energy: 200, order: [] },
    ],
    patterns: [
      { id: 'p_intro', lengthTicks: 4 * PPQ, notes: [{ t: 0, d: 2 * PPQ, p: { degree: 0, octave: 4 }, v: 72 }] },
      { id: 'p_theme', lengthTicks: 8 * PPQ, notes: [{ t: 0, d: PPQ, p: { chordTone: 0, octave: 4 }, v: 88, art: 'legato' }] },
      { id: 'p_drop', lengthTicks: 12 * PPQ, notes: [{ t: 0, d: 4 * PPQ, p: { midi: 62 }, v: 120, art: 'accent' }] },
      { id: 'p_perc', lengthTicks: 4 * PPQ, grid: 'X..x..x.X..x..x.' },
    ],
    tracks: [
      { id: 'piano', role: 'hero', mixRole: 'lead', instrument: 'music.patches.felt_piano', bus: 'music', gainCdB: -200, swingPct: 0, pocketUs: 0, sigmaUs: 2500 },
      { id: 'ring', role: 'support', mixRole: 'support', instrument: 'music.props.armillary_ring', bus: 'music', gainCdB: -300, swingPct: 0, pocketUs: 0, sigmaUs: 1000 },
      { id: 'thump', role: 'perc', mixRole: 'kick', instrument: 'audio.foley.landing_thump', bus: 'drums', drumKey: 36, gainCdB: -100, swingPct: 0, pocketUs: 0, sigmaUs: 1500 },
    ],
    chords: [
      { tick: 0, durationTicks: 8 * PPQ, rootPc: 2, quality: 'm7', midi: [50, 57, 62, 65] },
      { tick: 8 * 4 * PPQ, durationTicks: 12 * PPQ, rootPc: 2, quality: 'm9', midi: [50, 57, 62, 65, 69] },
    ],
    automation: [
      { id: 'pad_cut', target: 'pad', param: 'cutoff', unit: 'log2(Hz/20)/10', points: [[0, 390], [8 * 4 * PPQ, 820]] },
    ],
    cues: [
      { kind: 'riser', endSample: 761600, samples: 72000 },
      { kind: 'vacuum', endSample: 768000, frames: 8 },
      {
        kind: 'impact',
        atSample: 768000,
        layers: ['audio.foley.pen_scratch', 'audio.foley.paper_crumple', 'music.props.armillary_ring', 'audio.impacts.sub_drop_85_30'],
        bloomSamples: 120000,
        preDelaySamples: 1680,
        communicates: 'the held line finally lets go',
      },
    ],
  },
  takes: [],
  locks: [],
  authorship: 'rule_engine',
};

const SLICE_FIXTURE_TIMELINE: Timeline = {
  schema: 'sakugra.av-timeline/1',
  engine: { composer: '0.1.0', engine: '0.1.0', chain: 2 },
  scoreSha256: 'a'.repeat(64),
  seed: 1414,
  salt: '0123456789abcdef0123456789abcdef',
  clock: {
    sampleRate: 48000,
    fps: 60,
    samplesPerFrame: 800,
    ppq: 960,
    totalFrames: 1440,
    totalSamples: 1152000,
    frameRule: 'floor',
  },
  tempo: [{ tick: 0, sample: 0, spq: [24000, 1] }],
  meter: [{ tick: 0, num: 4, den: 4 }],
  brief: {
    arc: 'ink dries, breath held, bell breaks',
    heroes: ['music.patches.felt_piano', 'music.props.armillary_ring'],
    climaxSample: 768000,
  },
  cartridges: { sonic: 'S-B1', visual: ['B07'] },
  sections: [
    { id: 'intro', role: 'intro', startSample: 0, endSample: 192000 },
    { id: 'theme', role: 'theme', startSample: 192000, endSample: 576000 },
    { id: 'build', role: 'build', startSample: 576000, endSample: 672000 },
    { id: 'hush', role: 'hush', startSample: 672000, endSample: 768000 },
    { id: 'drop', role: 'drop', startSample: 768000, endSample: 1056000 },
    { id: 'outro', role: 'outro', startSample: 1056000, endSample: 1152000 },
  ],
  events: [
    { id: 'e014', type: 'kick', track: 'thump', sample: 192000, dur: 9600, frame: 240, vel: 100 },
    { id: 'e120', type: 'riser', track: 'hero', sample: 689600, dur: 72000, frame: 862, vel: 90 },
    { id: 'e121', type: 'vacuum', track: 'hero', sample: 761600, dur: 6400, frame: 952, vel: 0 },
    { id: 'e122', type: 'impact', track: 'hero', sample: 768000, dur: 28800, frame: 960, vel: 127, communicates: 'the held line finally lets go' },
    { id: 'e123', type: 'chord', track: 'pad', sample: 768000, dur: 96000, frame: 960, vel: 80, data: { midi: [50, 57, 62, 65] } },
  ],
  leads: { impact: { cameraPush: 60, crouch: 14, squash: 3, hitstop: 8 } },
  anchors: [{ frame: 960, kind: 'hitstop', want: 'impact', errorFrames: 0 }],
  signals: {
    encoding: 'u16',
    channels: {
      'drums.rms': { source: 'measured', data: [0, 0, 41200] },
      'music.rms': { source: 'measured', data: [0, 1200, 2400] },
      'pad.cutoff': { source: 'intent', unit: 'log2(Hz/20)/10', data: [25600, 25610, 25620] },
      duck: { source: 'intent', data: [65535, 65535, 65535] },
      tension: { source: 'intent', data: [9830, 9836, 9843] },
    },
  },
  renders: {
    master: { path: 'master_48k24.wav', pcmSha256: 'b'.repeat(64), lufsCenti: -1400, truePeakCdBtp: -110 },
    stems: [{ bus: 'drums', path: 'stems/drums.wav', pcmSha256: 'c'.repeat(64) }],
  },
  merkle: { chunk: 'bar', leaves: 72, root: 'd'.repeat(64) },
  provenance: {
    ai_generated_samples: 0,
    authorship: 'rule_engine',
    assets: [{ id: 'audio.foley.pen_scratch', sha256: 'e'.repeat(64), license: 'LicenseRef-Sakugra-Studio-Original', origin: 'human_recording' }],
  },
};

describe('P0.2 music contracts: integer time and rational tempo', () => {
  it('locks canonical clock constants (48 kHz, 60 fps, 960 PPQ, 800 samples/frame)', () => {
    expect(SAMPLE_RATE).toBe(48_000);
    expect(VIDEO_FPS).toBe(60);
    expect(PPQ).toBe(960);
    expect(SAMPLES_PER_FRAME).toBe(800);
    expect(SAMPLE_RATE / VIDEO_FPS).toBe(SAMPLES_PER_FRAME);
  });

  it('converts ticks to exact samples at spq 24000 (120 BPM)', () => {
    const seg: TempoSeg = { tick: 0, sample: 0, spq: [24000, 1] };
    expect(spqToBpmMilli(seg.spq)).toBe(120_000);
    expect(tickToSample(seg, 0)).toBe(0);
    expect(tickToSample(seg, PPQ)).toBe(24_000);
    expect(tickToSample(seg, PPQ / 4)).toBe(6_000);
    expect(tickToSample(seg, 2 * 4 * PPQ)).toBe(192_000);
    expect(tickToSample(seg, 6 * 4 * PPQ)).toBe(576_000);
    expect(tickToSample(seg, 7 * 4 * PPQ)).toBe(672_000);
    expect(tickToSample(seg, 8 * 4 * PPQ)).toBe(768_000);
    expect(tickToSample(seg, 11 * 4 * PPQ)).toBe(1_056_000);
    expect(tickToSample(seg, 12 * 4 * PPQ)).toBe(1_152_000);
  });

  it('converts ticks to exact samples at spq 24300 (118.5185 BPM reel beat)', () => {
    const seg: TempoSeg = { tick: 0, sample: 0, spq: [24300, 1] };
    expect(spqToBpmMilli(seg.spq)).toBe(118_519);
    expect(tickToSample(seg, PPQ)).toBe(24_300);
    expect(tickToSample(seg, 4 * PPQ)).toBe(97_200);
    expect(tickToSample(seg, PPQ / 4)).toBe(6_075);
    expect(tickToSample(seg, PPQ / 3)).toBe(8_100);
    // 1 tick = 24300 / 960 = 25.3125 -> floor(1 * 25.3125) = 25, floor(16 * 25.3125) = 405 exact
    expect(tickToSample(seg, 1)).toBe(25);
    expect(tickToSample(seg, 16)).toBe(405);
  });

  it('converts ticks to exact samples at spq 18000 (160 BPM)', () => {
    const seg: TempoSeg = { tick: 0, sample: 0, spq: [18000, 1] };
    expect(spqToBpmMilli(seg.spq)).toBe(160_000);
    expect(tickToSample(seg, PPQ)).toBe(18_000);
    expect(tickToSample(seg, PPQ / 2)).toBe(9_000);
    expect(tickToSample(seg, PPQ / 4)).toBe(4_500);
    expect(tickToSample(seg, 4 * PPQ)).toBe(72_000);
    // 1 tick = 18000 / 960 = 18.75 -> floor(1) = 18, floor(4) = 75 exact
    expect(tickToSample(seg, 1)).toBe(18);
    expect(tickToSample(seg, 4)).toBe(75);
  });

  it('handles rational non-unit denominators and multi-segment tempo maps', () => {
    // 135 BPM: 48000 * 60 / 135 = 64000 / 3 samples per quarter
    const map: TempoSeg[] = [
      { tick: 0, sample: 0, spq: [64000, 3] },
      { tick: 3 * PPQ, sample: 64000, spq: [24000, 1] },
    ];
    expect(tickToSampleFromMap(map, PPQ)).toBe(21_333);
    expect(tickToSampleFromMap(map, 3 * PPQ)).toBe(64_000);
    expect(tickToSampleFromMap(map, 4 * PPQ)).toBe(88_000);
  });

  it('enforces the exact floor rule for sampleToFrame', () => {
    expect(sampleToFrame(0)).toBe(0);
    expect(sampleToFrame(1)).toBe(0);
    expect(sampleToFrame(799)).toBe(0);
    expect(sampleToFrame(800)).toBe(1);
    expect(sampleToFrame(1599)).toBe(1);
    expect(sampleToFrame(1600)).toBe(2);
    expect(sampleToFrame(689_600)).toBe(862);
    expect(sampleToFrame(761_600)).toBe(952);
    expect(sampleToFrame(768_000)).toBe(960);
    expect(sampleToFrame(1_152_000)).toBe(1440);
    expect(sampleToFrame(-1)).toBe(-1);
    expect(frameToSample(960)).toBe(768_000);
  });
});

describe('P0.2 music contracts: schema round-trips and receipt 1.1.0 hash', () => {
  it('round-trips the section 3.4 fixture Score cleanly through JSON', () => {
    const json = JSON.stringify(SLICE_FIXTURE_SCORE);
    const parsed = JSON.parse(json) as Score;
    expect(parsed).toEqual(SLICE_FIXTURE_SCORE);
    expect(validateScore(parsed)).toEqual([]);
    expect(tickToSample(parsed.tempo[0], parsed.brief.climaxTick)).toBe(768_000);
    expect(sampleToFrame(tickToSample(parsed.tempo[0], parsed.brief.climaxTick))).toBe(960);
  });

  it('round-trips the section 3.4 fixture Timeline cleanly through JSON', () => {
    const json = JSON.stringify(SLICE_FIXTURE_TIMELINE);
    const parsed = JSON.parse(json) as Timeline;
    expect(parsed).toEqual(SLICE_FIXTURE_TIMELINE);
    expect(validateTimeline(parsed)).toEqual([]);
  });

  it('covers zero_ai_attestation and audio block inside receipt 1.1.0 tree_sha256', () => {
    const base: Omit<SakugraMusicReceipt, 'tree_sha256'> = {
      receipt_version: '1.1.0',
      schema_version: '1.0.0',
      engine: 'sakugra',
      bundle_id: 'burin-nocturne',
      seed: 1414,
      project_salt: '0123456789abcdef0123456789abcdef',
      engine_build: { composer: '0.1.0', engine: '0.1.0', chain: 2 },
      zero_ai_attestation: {
        ai_generated_pixels: 0,
        ai_generated_samples: 0,
        diffusion_weights_loaded: false,
        neural_audio_models_loaded: false,
        cloud_compute_usd: 0,
        deterministic_reproducible: true,
      },
      authorship: { composition: 'rule_engine', human_inputs: [] },
      style_cartridges: ['B07'],
      kernels: ['maritime_cluster_1bit'],
      assets: [{ path: 'master_48k24.wav', bytes: 6912044, sha256: 'b'.repeat(64), format: 'wav' }],
      audio: {
        score_sha256: 'a'.repeat(64),
        master: { pcm_sha256: 'b'.repeat(64), pcm_format: 's24le', lufs_i: -14.0, true_peak_dbtp: -1.1 },
        instruments: [],
        dsp: [],
        pull_sheet: { vault_pct: 100, ok: true },
        merkle: { chunk: 'bar', root: 'd'.repeat(64) },
        similarity: { result: 'no_match_in_corpus' },
      },
    };
    const h1 = computeMusicReceiptTreeHash(base);
    const h2 = computeMusicReceiptTreeHash({ ...base, tree_sha256: h1 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    const tampered = computeMusicReceiptTreeHash({
      ...base,
      zero_ai_attestation: { ...base.zero_ai_attestation, ai_generated_samples: 1 as unknown as 0 },
    });
    expect(tampered).not.toBe(h1);
  });
});

describe('P0.2 music contracts: identity-keyed seed derivation stability', () => {
  it('produces stable unsigned 32-bit hashes for detHashStringU32 and deriveMusicSeed', () => {
    expect(detHashStringU32('')).toBe(2166136261);
    expect(detHashStringU32('sakugra')).toBe(3114338619);
    const k0 = { salt: '0123456789abcdef', seed: 1414, trackId: 'piano', bar: 3, step: 0, purpose: 'humanize' };
    const s0 = deriveMusicSeed(k0);
    expect(Number.isInteger(s0)).toBe(true);
    expect(s0).toBeGreaterThanOrEqual(0);
    expect(s0).toBeLessThanOrEqual(0xffffffff);
    // Exact pin so cross-machine drift shows up immediately
    expect(s0).toBe(3028656276);
    expect(s0).toBe(deriveMusicSeed({ ...k0 }));
    expect(deriveMusicSeed({ ...k0, bar: 9 })).not.toBe(s0);
    expect(deriveMusicSeed({ ...k0, step: 1 })).not.toBe(s0);
    expect(deriveMusicSeed({ ...k0, trackId: 'ring' })).not.toBe(s0);
    expect(deriveMusicSeed({ ...k0, purpose: 'velocity' })).not.toBe(s0);
    expect(deriveMusicSeed({ ...k0, salt: 'fedcba9876543210' })).not.toBe(s0);
    expect(deriveMusicSeed({ ...k0, seed: 1415 })).not.toBe(s0);
  });
});
