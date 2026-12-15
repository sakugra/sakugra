// S0 — intimacy → held breath → golden release
// Vaulted felt piano, glass organ, and crystal bell with armillary resonance.
// A single bloom opens at 16.500 s (68.75%), after the held breath.
import { buildAssetPullSheet, p1 } from '@sakugra/asset-vault';
import {
  PPQ, SAMPLE_RATE, SAMPLES_PER_FRAME, clamp01, exp, pow,
  type CompiledNote, type Instrument, type NoteEvent, type Pattern, type Score,
} from '@sakugra/contracts';
import { getAcousticSpaceIr, trueStereoReverbWet } from '../../../sfx-foley/src/convolutionReverb.ts';
import { buildPlanDuckEnvelope } from '../../../sfx-foley/src/music/engine/fx/planDuck.ts';
import { encodeWav24Stereo } from '../../../sfx-foley/src/music/engine/graph/wav24.ts';
import {
  measureIntegratedLufsV2, truePeakLimitV2,
} from '../../../sfx-foley/src/music/engine/master/chainV2.ts';
import { applyButterworthInPlace, applyShelfEqInPlace, buildMusicRegistries, findPeakOffset, normalizePeak } from '../music/burinSoundRig.ts';
import { S_B1_BURIN_FELT } from '../music/cartridges/burinFelt.ts';
import { compileNoteContext, compileScore } from '../music/compile/compileScore.ts';
import { loadVaultAudioAssets } from '../music/wavReader.ts';

export function buildPaeoniaPullSheet() {
  return buildAssetPullSheet([
    ...[
      'prop:peony_stem', 'contours:peony_bouquet', 'stroke:burin_swell', 'stamp:seal',
      'instrument:felt_piano', 'instrument:glass_pad', 'instrument:glass_bell',
      'foley:pen_scratch', 'foley:paper_crumple', 'foley:brush_swatter',
      'impact_layer:body', 'impact:sub_drop', 'ir:stone_room',
    ].map((need) => ({ need })),
    { need: 'instrument:armillary_ring_modal', bespoke: true },
    { need: 'fx:true_stereo_chamber_bloom', bespoke: true },
  ]);
}

export const PAEONIA_SCORE_BPM = 80;
export const PAEONIA_SCORE_FRAMES = 1440;
export const PAEONIA_SCORE_SAMPLES = PAEONIA_SCORE_FRAMES * SAMPLES_PER_FRAME;
export const PAEONIA_VACUUM_FRAME = 982;
export const PAEONIA_CLIMAX_FRAME = 990;
const SPF = SAMPLES_PER_FRAME;
const SR = SAMPLE_RATE;
const VACUUM = PAEONIA_VACUUM_FRAME * SPF;
const HIT = PAEONIA_CLIMAX_FRAME * SPF;
const RISER = 9600;
const PRE_DELAY = 1680;
const BLOOM = 120_000;
const PIANO = 'music.patches.felt_piano';
const RING = 'music.props.armillary_ring';
const BED = 'music.patches.glass_pad';
const BELL = 'music.patches.glass_bell';
const BAR = 4 * PPQ;
const SAMPLES_PER_BEAT = SR * 60 / PAEONIA_SCORE_BPM;
const CLIMAX_TICK = 5 * BAR + 2 * PPQ;
const MASTER_LUFS = -17.95;
const MASTER_CEILING_DBTP = -2.25;

// Each melody gesture shares its attack with the eighth-note accompaniment where they overlap.
type Gesture = readonly [beat: number, beats: number, velocity: number, notes: readonly number[]];
const MELODY: readonly (readonly Gesture[])[] = [
  [[0, 1.9, .41, [69]], [2, 1.85, .49, [77]]],
  [[0, 1.45, .43, [76]], [1.5, 2.4, .37, [74]]],
  [[0, 1.45, .57, [71]], [1.5, 1.4, .52, [69]], [3, .96, .48, [67]]],
  [[0, 2.4, .60, [76]], [2.5, 1.45, .49, [74]]],
  [[0, 1.95, .49, [72]], [2, 1.95, .53, [74]]],
  [[0, .96, .53, [76]], [1, .88, .58, [77]], [2, 1.95, .76, [38, 45, 50, 53, 57, 64, 74, 81]]],
  [[0, 1.95, .61, [74]], [2, 1.95, .45, [77]]],
  [[0, .98, .40, [76]], [1, .98, .36, [74]], [2, 1.7, .32, [69]]],
];
const ARPEGGIOS = [
  [38, 45, 53, 64], [38, 45, 53, 64], [38, 55, 59, 65], [40, 48, 55, 62],
  [38, 46, 53, 64], [45, 55, 62, 64], [38, 45, 53, 64], [38, 45, 53, 64],
] as const;
const PAD_VOICINGS: readonly (readonly Gesture[])[] = [
  [[0, 4, .40, [50, 57, 64]]], [[0, 4, .38, [50, 57, 64]]],
  [[0, 4, .47, [55, 59, 62]]], [[0, 4, .45, [48, 55, 62]]],
  [[0, 4, .43, [46, 53, 64]]],
  [[0, 1.8, .39, [45, 55, 62]], [2, 2, .69, [50, 57, 65, 76]]],
  [[0, 4, .55, [50, 57, 65, 76]]], [[0, 4, .28, [50, 57, 64]]],
];
const BELLS: Readonly<Record<number, readonly Gesture[]>> = {
  2: [[0, 3.8, .39, [81]]], 3: [[0, 3.8, .34, [88]]], 4: [[0, 3.8, .30, [86]]],
  5: [[2, 2, .62, [74, 81, 88]]],
};
const FOREGROUND = { swingPct: 0, pocketUs: 0, sigmaUs: 0 };

export function buildPaeoniaTenebraeScore(): Score {
  const patterns: Pattern[] = [];
  const sections = [
    { id: 'theme-a', role: 'theme', startBar: 0, bars: 2, energy: 400 },
    { id: 'theme-b', role: 'theme', startBar: 2, bars: 2, energy: 550 },
    { id: 'ink-breath', role: 'build', startBar: 4, bars: 1, energy: 650 },
    { id: 'golden-bloom', role: 'drop', startBar: 5, bars: 2, energy: 1000 },
    { id: 'settle', role: 'outro', startBar: 7, bars: 1, energy: 220 },
  ] as const;
  return {
    schema: 'sakugra.score/1',
    id: 's-b1-paeonia-tenebrae', seed: 809, salt: 'paeonia-tenebrae', composerVersion: '0.3.0',
    clock: { sampleRate: SR, fps: 60, ppq: PPQ, totalFrames: PAEONIA_SCORE_FRAMES },
    tempo: [{ tick: 0, sample: 0, spq: [SAMPLES_PER_BEAT, 1] }],
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 2, mode: 'dorian' },
    brief: { arc: 'intimacy → held breath → golden release', heroes: [PIANO, 'audio.foley.pen_scratch', RING], climaxTick: CLIMAX_TICK },
    sonic: { cartridge: S_B1_BURIN_FELT.id, visual: ['B09'] },
    tension: [[0, 220], [500, 480], [682, 780], [688, 1000], [813, 360], [1000, 0]],
    anchors: [{ frame: PAEONIA_CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 }],
    locks: [], takes: [], authorship: 'human',
    song: {
      tracks: [
        { id: 'piano', instrument: PIANO, role: 'hero', mixRole: 'lead', bus: 'music', gainCdB: 0, ...FOREGROUND },
        { id: 'arp', instrument: PIANO, role: 'bed', mixRole: 'lead', bus: 'music', gainCdB: 0, ostinato: true, ...FOREGROUND },
        { id: 'bell', instrument: BELL, role: 'hero', mixRole: 'lead', bus: 'music', gainCdB: 0, ...FOREGROUND },
        { id: 'glass-pad', instrument: BED, role: 'bed', mixRole: 'pad', bus: 'bass', gainCdB: 0, ...FOREGROUND },
      ],
      patterns,
      sections: sections.map((section) => ({
        ...section,
        order: Array.from({ length: section.bars }, (_, atBar) => {
          const bar = section.startBar + atBar;
          const arp: Gesture[] = [];
          const steps = bar === 5 ? 4 : bar === 7 ? 6 : 8;
          for (let step = 0; step < steps; step++) {
            arp.push([step / 2, Math.min(1.15, (8 - step) / 2), [.43, .36, .39, .36][step % 4],
              [ARPEGGIOS[bar][step % 4]]]);
          }
          return Object.entries({ piano: MELODY[bar], arp, bell: BELLS[bar] ?? [], 'glass-pad': PAD_VOICINGS[bar] })
            .map(([trackId, gestures]) => {
              const notes: NoteEvent[] = gestures.flatMap(([beat, beats, velocity, pitches]) =>
                pitches.map((midi) => ({ t: beat * PPQ, d: Math.round(beats * PPQ), v: Math.round(velocity * 127), p: { midi } })));
              const patternId = `${trackId}-${bar}`;
              patterns.push({ id: patternId, lengthTicks: BAR, notes });
              return { trackId, patternId, atBar, repeat: 1 };
            });
        }).flat(),
      })),
      chords: ([
        [0, 4, 2, 'Dm9', [38, 53, 57, 60, 64]],
        [4, 4, 2, 'Dm(add11)', [38, 53, 55, 57, 62]],
        [8, 4, 7, 'G13/D', [38, 55, 59, 65, 69, 76]],
        [12, 4, 0, 'Cadd9/E', [40, 55, 60, 62, 64]],
        [16, 4, 10, 'Bbmaj7(#11)/D', [38, 53, 57, 58, 64]],
        [20, 2, 9, 'A7sus4', [45, 55, 62, 64]],
        [22, 4, 2, 'Dm9', [38, 45, 53, 57, 64, 74]],
        [26, 6, 2, 'Dm9', [38, 53, 57, 60, 64]],
      ] as const).map(([beat, beats, rootPc, quality, midi]) => ({
        tick: beat * PPQ, durationTicks: beats * PPQ, rootPc, quality, midi,
      })),
      cues: [
        { kind: 'riser', endSample: VACUUM, samples: RISER },
        { kind: 'vacuum', endSample: HIT, frames: PAEONIA_CLIMAX_FRAME - PAEONIA_VACUUM_FRAME },
        { kind: 'impact', atSample: HIT, layers: ['audio.foley.pen_scratch', 'audio.foley.landing_thump', RING, 'audio.impacts.sub_drop_85_30'],
          preDelaySamples: PRE_DELAY, bloomSamples: PRE_DELAY + BLOOM, communicates: 'the ink opens into gold' },
      ],
      automation: [],
    },
  };
}

type Stereo = { l: Float64Array; r: Float64Array };
const stereo = (length = PAEONIA_SCORE_SAMPLES): Stereo => ({ l: new Float64Array(length), r: new Float64Array(length) });
type Assets = ReturnType<typeof loadVaultAudioAssets>;

function add(target: Stereo, source: { l: Float32Array | Float64Array; r: Float32Array | Float64Array }, at: number, gain = 1) {
  for (let i = 0; i < Math.min(source.l.length, target.l.length - at); i++) {
    target.l[at + i] += source.l[i] * gain;
    target.r[at + i] += source.r[i] * gain;
  }
}

function bandpass(signal: Float64Array, low: number, high: number) {
  applyButterworthInPlace(signal, 'hp', low);
  applyButterworthInPlace(signal, 'lp', high);
}

function renderVoice(
  rigs: ReturnType<typeof buildMusicRegistries>, id: string,
  note: CompiledNote, context: ReturnType<typeof compileNoteContext>,
) {
  const instrument = rigs.instruments instanceof Map ? rigs.instruments.get(id)
    : (rigs.instruments as Readonly<Record<string, Instrument<unknown>>>)[id];
  const patch = rigs.patches instanceof Map ? rigs.patches.get(id)
    : (rigs.patches as Readonly<Record<string, unknown>>)[id];
  if (!instrument || !patch) throw new Error(`Missing S-B1 voice ${id}`);
  return instrument.renderNote(note, patch, context);
}

function chamber(source: Stereo, vault: Assets, length: number, highPassHz: number, earlyMix: number, lateMix: number) {
  const sendL = Float32Array.from(source.l);
  const sendR = Float32Array.from(source.r);
  const early = trueStereoReverbWet(sendL, sendR, {
    space: 'tight_chronograph_booth', sampleRate: SR, rt60Sec: .3, wetMix: 1,
    left: Float32Array.from(vault.stoneChamberIr.left), right: Float32Array.from(vault.stoneChamberIr.right),
  });
  const late = trueStereoReverbWet(sendL, sendR, getAcousticSpaceIr('vast_sanctuary', SR, 0));
  const wet = stereo(length);
  for (const [out, first, tail] of [[wet.l, early.left, late.left], [wet.r, early.right, late.right]] as const) {
    for (let i = 0; i < out.length; i++) {
      out[i] = (earlyMix * first[i] + lateMix * tail[i]) * clamp01((out.length - 1 - i) / 12000);
    }
    applyButterworthInPlace(out, 'hp', highPassHz);
  }
  return wet;
}

function material(score: Score, vault: Assets, rigs: ReturnType<typeof buildMusicRegistries>, climaxBell: Stereo) {
  const dry = stereo();
  const hit = stereo(BLOOM);
  const { pen_scratch: pen, paper_crumple: paper, brush_swatter: brush, landing_thump: thump } = vault.exciterBank;
  const accent = pen.slice(0, 9600).map((x, i, source) => x * Math.min(1, i / 144, (source.length - 1 - i) / 480));
  add(dry, { l: accent, r: accent }, 90 * SPF, .045);

  const rush = new Float64Array(RISER);
  const reverse = brush.slice().reverse();
  for (let i = 0; i < RISER; i++) {
    rush[i] = .10 * (reverse[i - (RISER - reverse.length)] ?? 0)
      * (i / RISER) ** 2 * clamp01((RISER - 1 - i) / 192);
  }
  add(dry, { l: rush, r: rush }, VACUUM - RISER);

  const snap = new Float64Array(816);
  const penOffset = findPeakOffset(pen);
  for (let i = 0; i < snap.length; i++) {
    snap[i] = (pen[penOffset + i] ?? 0) * exp(-i / 65) * clamp01((snap.length - 1 - i) / 96);
  }
  bandpass(snap, 2900, 12500);
  normalizePeak(snap, 1.98);
  for (let i = 0; i < snap.length; i++) {
    const side = .66 * (snap[i - 5] ?? 0);
    hit.l[i] = snap[i] + side;
    hit.r[i] = snap[i] - side;
  }

  const body = new Float64Array(Math.min(11_280, Math.max(thump.length, paper.length)));
  for (let i = 0; i < body.length; i++) body[i] = (thump[i] ?? 0) + .32 * (paper[i] ?? 0);
  bandpass(body, 150, 1200);
  normalizePeak(body, .10);
  for (let i = 0; i < body.length; i++) body[i] *= Math.min(1, i / 960, (body.length - 1 - i) / 480);
  add(hit, { l: body, r: body }, 1200);

  const ring = renderVoice(rigs, RING, {
    id: 'armillary-bloom', track: 2, start: 0, end: 76_800, midiCents: 6200, velocity: 109, seed: score.seed, art: 4,
  }, compileNoteContext(score));
  add(hit, ring, 1680, .10);
  add(hit, climaxBell, 0);

  // The mono sub bypasses the stereo send.
  const bloom = chamber(hit, vault, BLOOM, 200, .07, .16);
  const sub = vault.subDropMono.map((x, i, source) => x * Math.min(1, i / 576, (source.length - 1 - i) / 2160));
  add(hit, { l: sub, r: sub }, 1440, .10);
  add(dry, hit, HIT);
  const wet = stereo();
  add(wet, bloom, HIT + PRE_DELAY);
  return { dry, wet, hit };
}

// Let the glass modes ring above the piano by balancing the bell's partials independently.
function voiceBell(voice: ReturnType<typeof renderVoice>, airOnLeft: boolean): Stereo {
  const result = stereo(voice.l.length);
  const air = (airOnLeft ? voice.l : voice.r).slice();
  for (let pass = 0; pass < 4; pass++) applyButterworthInPlace(air, 'hp', 7900);
  for (const [out, input] of [[result.l, voice.l], [result.r, voice.r]] as const) {
    const snap = input.slice();
    for (let pass = 0; pass < 4; pass++) bandpass(snap, 2550, 7900);
    const carriesAir = airOnLeft === (out === result.l);
    for (let i = 0; i < out.length; i++) {
      out[i] = (.32 * input[i] + 22 * snap[i] + (carriesAir ? 282 * air[i] : 0))
        * (.20 + .80 * clamp01(i / 6200));
    }
  }
  return result;
}

function highPassSide(stem: Stereo, hz: number) {
  const side = stem.l.map((x, i) => (x - stem.r[i]) * .5);
  applyButterworthInPlace(side, 'hp', hz);
  applyButterworthInPlace(side, 'hp', hz);
  for (let i = 0; i < side.length; i++) {
    const mid = (stem.l[i] + stem.r[i]) * .5;
    stem.l[i] = mid + side[i];
    stem.r[i] = mid - side[i];
  }
}

function normalize(values: Float64Array) {
  const peak = Math.max(...values, 1e-12);
  return values.map((value) => value / peak);
}

export function renderPaeoniaScore() {
  const pullSheet = buildPaeoniaPullSheet();
  if (!pullSheet.ok) throw new Error('Paeonia Tenebrae asset pull sheet failed');
  const score = buildPaeoniaTenebraeScore();
  const compiled = compileScore(score);
  const vault = loadVaultAudioAssets();
  const rigs = buildMusicRegistries(score, vault);
  const context = compileNoteContext(score);
  const [pianoTrack, arpTrack, bellTrack, bedTrack] = compiled.graph.tracks;
  const piano = stereo();
  const bed = stereo();
  const bells = stereo();
  const climaxBell = stereo(BLOOM);
  for (const note of [...pianoTrack.notes, ...arpTrack.notes]) {
    const voice = renderVoice(rigs, PIANO, note, context);
    const gain = note.start < 720 * SPF ? .68 : note.start < HIT ? .43 : note.start === HIT ? .40 : note.start < 1170 * SPF ? .90 : .44;
    add(piano, voice, voice.start, gain);
  }
  for (const note of bedTrack.notes) {
    const seconds = (note.end - note.start) / SR;
    const bus = p1.stereoBus(seconds + .38);
    p1.glassPad(bus, 0, seconds + .38, note.midiCents / 100, note.velocity / 127 * (note.start >= HIT && note.start < 1170 * SPF ? .28 : .105));
    add(bed, bus, note.start);
  }
  for (const note of bellTrack.notes) {
    const voice = voiceBell(renderVoice(rigs, BELL, note, context), note.start === 9 * SR || note.midiCents === 8100);
    if (note.start === HIT) {
      for (const channel of [voice.l, voice.r]) {
        for (let i = 0; i < channel.length; i++) channel[i] *= .12 + .88 * clamp01(i / 16000);
      }
    }
    const cascade = note.midiCents === 7400 ? 0 : note.midiCents === 8100 ? 240 : 480;
    if (note.start === HIT) add(climaxBell, voice, 1680 + cascade, .30);
    else add(bells, voice, note.start, .52);
  }

  for (const channel of [piano.l, piano.r]) applyShelfEqInPlace(channel, 'low', 230, 7.2);
  highPassSide(piano, 270);
  for (const channel of [bed.l, bed.r]) applyShelfEqInPlace(channel, 'low', 240, 1.2);
  const pianoHall = chamber(piano, vault, PAEONIA_SCORE_SAMPLES, 220, .09, .15);
  const onsets = [...new Set([...pianoTrack.notes, ...arpTrack.notes].map((note) => note.start))].sort((a, b) => a - b);
  const duck = {
    target: 'bass', onsets: onsets.filter((at) => at % (4 * SAMPLES_PER_BEAT) === 0 || at === HIT),
    depthCdB: -350, leadSamples: 96, holdSamples: 0, releaseSamples: 7200, curve: 'cosine',
  } as const;
  const duckGain = buildPlanDuckEnvelope(PAEONIA_SCORE_SAMPLES, [duck]);
  const { dry, wet, hit } = material(score, vault, rigs, climaxBell);
  highPassSide(bed, 180);
  for (const stem of [pianoHall, dry, wet]) highPassSide(stem, 265);
  const premaster = stereo();
  const rms = new Float64Array(PAEONIA_SCORE_FRAMES);
  const transient = new Float64Array(PAEONIA_SCORE_FRAMES);
  const pianoAttacks = new Set(onsets.map((at) => Math.floor(at / SPF)));
  for (let i = 0; i < premaster.l.length; i++) {
    const frame = Math.floor(i / SPF);
    const vacuumGain = i < VACUUM ? clamp01((VACUUM - 1 - i) / 144) : i < HIT ? 0 : 1;
    const tailGain = pow(clamp01((premaster.l.length - 1 - i) / 82_000), 2);
    const settle = 1 - .27 * clamp01((i - 1170 * SPF) / 24000);
    const musicGain = vacuumGain * tailGain * settle;
    const pianoReturn = i < HIT ? 1 : clamp01((i - HIT - 1440) / 17200);
    const bedReturn = i < HIT ? 1 : clamp01((i - HIT) / 9600);
    piano.l[i] = (.76 * piano.l[i] + pianoHall.l[i]) * musicGain * pianoReturn;
    piano.r[i] = (.76 * piano.r[i] + pianoHall.r[i]) * musicGain * pianoReturn;
    const goldenSwell = clamp01((i - HIT - 22000) / 30000) * clamp01((1170 * SPF + 24000 - i) / 24000);
    const bedGain = musicGain * bedReturn * duckGain[i] * (1 + 1.16 * goldenSwell);
    bed.l[i] *= bedGain;
    bed.r[i] *= bedGain;
    dry.l[i] += bells.l[i] * musicGain;
    dry.r[i] += bells.r[i] * musicGain;
    const ml = piano.l[i] + bed.l[i];
    const mr = piano.r[i] + bed.r[i];
    rms[frame] += (ml * ml + mr * mr) / (2 * SPF);
    if (pianoAttacks.has(frame) || frame === PAEONIA_CLIMAX_FRAME) {
      const hitL = frame === PAEONIA_CLIMAX_FRAME ? hit.l[i - HIT] : 0;
      const hitR = frame === PAEONIA_CLIMAX_FRAME ? hit.r[i - HIT] : 0;
      transient[frame] = Math.max(transient[frame], Math.abs(piano.l[i] + hitL), Math.abs(piano.r[i] + hitR));
    }
    premaster.l[i] = ml + dry.l[i] + wet.l[i];
    premaster.r[i] = mr + dry.r[i] + wet.r[i];
  }
  const gain = pow(10, (MASTER_LUFS - measureIntegratedLufsV2(premaster.l, premaster.r, SR)) / 20);
  const master = truePeakLimitV2(Float32Array.from(premaster.l, x => x * gain), Float32Array.from(premaster.r, x => x * gain), MASTER_CEILING_DBTP);
  let minGain = 1;
  for (const value of master.gainEnvelope) minGain = Math.min(minGain, value);
  return {
    score, timeline: compiled.timelineDraft, pullSheet, premaster,
    mixPlan: {
      ...compiled.mixPlan, ducks: [duck],
      stems: [
        ...compiled.mixPlan.stems.filter((stem) => stem.trackId !== 'arp' && stem.trackId !== 'bell')
          .map((stem) => ({ ...stem, foreground: true })),
        { trackId: 'material', role: 'hero_impact' as const, foreground: true, gainCdB: 0, panPermille: 0 },
        { trackId: 'bloom', role: 'room' as const, foreground: false, gainCdB: 0, panPermille: 0 },
      ],
      master: {
        ...compiled.mixPlan.master,
        targetLufsCenti: Math.round(MASTER_LUFS * 100),
      },
    },
    nonPercOnsetsSec: [...new Set([...pianoTrack.notes.map((note) => note.start), ...bellTrack.notes.map((note) => note.start), 90 * SPF, VACUUM - RISER, HIT])].map((at) => at / SR),
    stems: [
      { id: 'piano', bus: 'music', role: 'lead', left: piano.l, right: piano.r },
      { id: 'glass-pad', bus: 'bass', role: 'pad', left: bed.l, right: bed.r },
      { id: 'material', bus: 'foley', role: 'foley', left: dry.l, right: dry.r },
      { id: 'bloom', bus: 'verb', role: 'verb', left: wet.l, right: wet.r, foreground: false },
    ],
    left: master.left, right: master.right,
    limiterGrDb: master.gainEnvelope.map((value) => -20 * Math.log10(value)),
    maxGrDb: -20 * Math.log10(minGain),
    wav24: encodeWav24Stereo(master.left, master.right, SR),
    frameRms: normalize(rms.map(Math.sqrt)),
    frameTransient: normalize(transient),
  };
}
