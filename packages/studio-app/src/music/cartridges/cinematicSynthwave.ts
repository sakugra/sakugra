/**
 * Opt-in Cinematic Synthwave / Darksynth Composer Profile (`cartridges/cinematicSynthwave.ts`).
 *
 * Plans a dramatic 40..60 s (default 45 s = 2,700 frames = 24 bars @ 128 BPM, or 23 bars @ 124 BPM)
 * 6-section narrative arc (`void_pulse` -> `ascent` -> `refraction_drop` -> `suspension` ->
 * `halftime_climax` -> `afterglow`) in E harmonic minor or D dorian with two structural hitstops.
 */
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  Xoshiro128,
  canonicalJson,
  deriveMusicSeed,
  detHashStringU32,
  frameToSample,
  sampleToFrame,
  sha256Hex,
  tickToSample,
  tickToSampleFromMap,
  utf8,
  validateScore,
  type ChordEvent,
  type Frame,
  type MeterSeg,
  type ModeName,
  type MusicCue,
  type NoteEvent,
  type Pattern,
  type PictureAnchor,
  type Sample,
  type Score,
  type ScorePumpSpec,
  type Section,
  type SectionOrderEntry,
  type SectionRole,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import {
  applyBreathPhrasing,
  applyHalfTimeClimaxSwitch,
  applyPreDropSubtraction,
  buildCinematicAutomationLanes,
} from '../compose/restraintGrammar.ts';
import { reduceSpq } from '../syncSolve.ts';

export type CinematicSynthwavePreset = 'refraction_dark' | 'blade_odyssey' | 'darksynth_assault';

export interface CinematicPresetSpec {
  readonly id: CinematicSynthwavePreset;
  readonly title: string;
  readonly bpm: number;
  readonly defaultBars: number;
  readonly tonicPc: number;
  readonly mode: Extract<ModeName, 'harmonic_minor' | 'dorian'>;
  readonly arc: string;
  readonly visual: readonly string[];
  readonly leadInstrument: string;
  readonly arpInstrument: string;
  readonly pumpDepthCdB: number;
  readonly communicates: readonly [string, string];
}

export const CINEMATIC_SYNTHWAVE_PRESETS: Readonly<Record<CinematicSynthwavePreset, CinematicPresetSpec>> = {
  refraction_dark: {
    id: 'refraction_dark',
    title: 'Refraction Dark',
    bpm: 128,
    defaultBars: 24,
    tonicPc: 4,
    mode: 'harmonic_minor',
    arc: 'dark pulse builds, refracts, and stomps',
    visual: ['D16', 'E21'],
    leadInstrument: 'music.patches.rave_wt_lead',
    arpInstrument: 'music.patches.rave_arp_pluck',
    pumpDepthCdB: -750,
    communicates: ['held refraction breaks wide at fifteen seconds', 'half-time iron stomp claims the final horizon'],
  },
  blade_odyssey: {
    id: 'blade_odyssey',
    title: 'Blade Odyssey',
    bpm: 124,
    defaultBars: 23,
    tonicPc: 2,
    mode: 'dorian',
    arc: 'lone blade breathes before the wide drop',
    visual: ['D17', 'E22'],
    leadInstrument: 'music.patches.supersaw_v2',
    arpInstrument: 'music.patches.rave_arp_pluck',
    pumpDepthCdB: -650,
    communicates: ['quiet glass exhale fractures into wide neon air', 'weighted half-time stride locks into the horizon'],
  },
  darksynth_assault: {
    id: 'darksynth_assault',
    title: 'Darksynth Assault',
    bpm: 128,
    defaultBars: 24,
    tonicPc: 4,
    mode: 'harmonic_minor',
    arc: 'chrome shadow tightens then crushes in half-time',
    visual: ['D19', 'E24'],
    leadInstrument: 'music.patches.rave_supersaw',
    arpInstrument: 'music.patches.rave_arp_pluck',
    pumpDepthCdB: -900,
    communicates: ['coiled voltage snaps dry into the first impact', 'sub-heavy half-time stomp hammers through static'],
  },
};

export const CINEMATIC_SYNTHWAVE_PROFILE = {
  id: 'S-D1',
  profileName: 'cinematic-synthwave',
  title: 'Cinematic Synthwave & Darksynth',
  presets: CINEMATIC_SYNTHWAVE_PRESETS,
  defaultPreset: 'refraction_dark' as const,
  supportedModes: ['harmonic_minor', 'dorian'] as const,
  defaultBpm: 128,
  defaultTotalFrames: 2700,
  arcSections: [
    { id: 'void_pulse', role: 'intro', bars: 6 },
    { id: 'ascent', role: 'build', bars: 2 },
    { id: 'refraction_drop', role: 'drop', bars: 6 },
    { id: 'suspension', role: 'hush', bars: 2 },
    { id: 'halftime_climax', role: 'drop', bars: 6 },
    { id: 'afterglow', role: 'outro', bars: 2 },
  ] as const,
} as const;

export interface CinematicSynthwaveOptions {
  readonly preset?: CinematicSynthwavePreset;
  readonly seed?: number;
  readonly salt?: string;
  readonly arc?: string;
  readonly bpm?: number;
  readonly totalBars?: number;
  readonly totalFrames?: number;
  readonly mode?: Extract<ModeName, 'harmonic_minor' | 'dorian'>;
  readonly tonicPc?: number;
  readonly visual?: readonly string[];
  readonly stripBars?: number;
  readonly vacuumMs?: number;
  readonly restBeats?: number;
}

export interface CinematicSectionMarker {
  readonly id: string;
  readonly role: SectionRole;
  readonly startBar: number;
  readonly bars: number;
  readonly startTick: Tick;
  readonly endTick: Tick;
  readonly startSample: Sample;
  readonly endSample: Sample;
  readonly startFrame: Frame;
  readonly endFrame: Frame;
  readonly startSec: number;
  readonly endSec: number;
}

export interface CinematicHitstopMarker {
  readonly index: number;
  readonly label: string;
  readonly bar: number;
  readonly tick: Tick;
  readonly sample: Sample;
  readonly frame: Frame;
  readonly sec: number;
}

export interface CinematicSynthwaveResult {
  readonly score: Score;
  readonly scoreSha256: string;
  readonly preset: CinematicSynthwavePreset;
  readonly bpm: number;
  readonly totalBars: number;
  readonly sectionMarkers: readonly CinematicSectionMarker[];
  readonly hitstops: readonly CinematicHitstopMarker[];
}

const BAR_TICKS = PPQ * 4;
const SIXTEENTH = PPQ / 4;
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 } as const;
const IMPACT_LAYERS: readonly [string, string, string, string] = [
  'audio.foley.pen_scratch',
  'audio.foley.paper_crumple',
  'audio.foley.landing_thump',
  'audio.impacts.sub_drop_85_30',
];

function buildChordProgression(tonicPc: number, mode: 'harmonic_minor' | 'dorian') {
  const pc = (semi: number) => ((tonicPc + semi) % 12 + 12) % 12;
  const triad = (semi: number, intervals: readonly number[]) => intervals.map((iv) => 48 + pc(semi) + iv);
  if (mode === 'harmonic_minor') {
    return [
      { rootPc: pc(0), quality: 'min', midi: triad(0, [0, 3, 7]) },
      { rootPc: pc(8), quality: 'maj7', midi: triad(8, [0, 4, 7, 11]) },
      { rootPc: pc(5), quality: 'm7', midi: triad(5, [0, 3, 7, 10]) },
      { rootPc: pc(7), quality: '7', midi: triad(7, [0, 4, 7, 10]) },
    ] as const;
  }
  return [
    { rootPc: pc(0), quality: 'min', midi: triad(0, [0, 3, 7]) },
    { rootPc: pc(3), quality: 'maj7', midi: triad(3, [0, 4, 7, 11]) },
    { rootPc: pc(5), quality: 'maj', midi: triad(5, [0, 4, 7]) },
    { rootPc: pc(10), quality: 'maj', midi: triad(10, [0, 4, 7]) },
  ] as const;
}

function buildSectionSpecs(totalBars: number) {
  const outroBars = totalBars <= 23 ? 1 : 2;
  const extra = Math.max(0, totalBars - 22 - outroBars);
  const specs: Array<{ id: string; role: SectionRole; bars: number; energy: number }> = [
    { id: 'void_pulse', role: 'intro', bars: 6 + extra, energy: 220 },
    { id: 'ascent', role: 'build', bars: 2, energy: 740 },
    { id: 'refraction_drop', role: 'drop', bars: 6, energy: 920 },
    { id: 'suspension', role: 'hush', bars: 2, energy: 180 },
    { id: 'halftime_climax', role: 'drop', bars: 6, energy: 1000 },
    { id: 'afterglow', role: 'outro', bars: outroBars, energy: 240 },
  ];
  let cursor = 0;
  return specs.map((s) => { const out = { ...s, startBar: cursor }; cursor += s.bars; return out; });
}

function solveTempoAndFrames(bpm: number, totalBars: number, requestedFrames?: number) {
  const spq = reduceSpq(SAMPLE_RATE * 60, Math.round(bpm));
  const baseSeg: TempoSeg = { tick: 0, sample: 0, spq };
  const rawEndSample = tickToSample(baseSeg, totalBars * BAR_TICKS);
  const totalFrames = requestedFrames
    ? Math.max(2400, Math.round(requestedFrames))
    : Math.max(2400, Math.round(rawEndSample / SAMPLES_PER_FRAME));
  const targetSamples = frameToSample(totalFrames);
  const tempo: TempoSeg[] = [baseSeg];
  const meter: MeterSeg[] = [{ tick: 0, num: 4, den: 4 }];

  if (rawEndSample !== targetSamples) {
    const lastBarTick = (totalBars - 1) * BAR_TICKS;
    const lastBarSample = tickToSample(baseSeg, lastBarTick);
    const remaining = Math.max(SAMPLES_PER_FRAME, targetSamples - lastBarSample);
    tempo.push({ tick: lastBarTick, sample: lastBarSample, spq: reduceSpq(remaining * PPQ, BAR_TICKS) });
  }
  return { totalFrames, tempo, meter };
}

function gridToNotes(grid: string, midi: number, hiVel: number, loVel: number): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === '.') continue;
    out.push({ t: i * SIXTEENTH, d: SIXTEENTH, p: { midi }, v: grid[i] === 'X' ? hiVel : loVel, art: grid[i] === 'X' ? 'accent' : 'staccato' });
  }
  return out;
}

function makeHeroBarNotes(barInSection: number, isDrop: boolean, isClimax: boolean, rng: Xoshiro128): NoteEvent[] {
  const oct = isClimax ? 5 : 4;
  const baseVel = isClimax ? 114 : isDrop ? 104 : 84;
  const stepA = barInSection % 2 === 0 ? 0 : 2;
  const shift = rng.nextInt(2);
  return [
    { t: 0, d: PPQ + PPQ / 2, p: { chordTone: 2 - (stepA % 2), octave: oct }, v: baseVel, art: 'legato' },
    { t: PPQ + PPQ / 2, d: PPQ / 2, p: { chordTone: 1 + shift, octave: oct }, v: baseVel - 10 },
    {
      t: PPQ * 2, d: PPQ, p: { chordTone: isClimax ? 3 : 2, octave: oct }, v: Math.min(124, baseVel + 6),
      pitchBend: [{ t: 0, v: -18 }, { t: 0.3, v: 0 }],
      timbre: [{ t: 0, v: 0.1 }, { t: 0.8, v: 0.75 }],
    },
    { t: PPQ * 3, d: PPQ - 40, p: { chordTone: stepA === 0 ? 1 : 0, octave: oct }, v: baseVel - 6 },
  ];
}

/**
 * Build an opt-in Cinematic Synthwave / Darksynth `Score` (`sakugra.score/1`) with
 * the 6-section narrative arc, two structural hitstops, and all four `restraintGrammar` passes.
 */
export function buildCinematicSynthwaveScore(opts: CinematicSynthwaveOptions = {}): CinematicSynthwaveResult {
  const presetId = opts.preset ?? CINEMATIC_SYNTHWAVE_PROFILE.defaultPreset;
  const spec = CINEMATIC_SYNTHWAVE_PRESETS[presetId];
  const bpm = opts.bpm ?? spec.bpm;
  const totalBars = opts.totalBars ?? (bpm === 124 && opts.totalBars === undefined ? 23 : spec.defaultBars);
  const mode = opts.mode ?? spec.mode;
  const tonicPc = opts.tonicPc ?? (mode === 'dorian' ? 2 : 4);
  const seed = Math.trunc(opts.seed ?? 42);
  const salt = opts.salt ?? 'cinematic-synthwave';
  const arc = (opts.arc ?? spec.arc).trim();
  const visual = opts.visual ?? spec.visual;

  const { totalFrames, tempo, meter } = solveTempoAndFrames(bpm, totalBars, opts.totalFrames);
  const sectionSpecs = buildSectionSpecs(totalBars);
  const prog = buildChordProgression(tonicPc, mode);

  const chords: ChordEvent[] = [];
  for (let bar = 0; bar < totalBars; bar++) {
    const isPreDrop = sectionSpecs.some((s) => s.role === 'drop' && s.startBar - 1 === bar);
    const chord = isPreDrop ? prog[3] : prog[bar % prog.length];
    chords.push({ tick: bar * BAR_TICKS, durationTicks: BAR_TICKS, rootPc: chord.rootPc, quality: chord.quality, midi: chord.midi });
  }

  const tracks: readonly Track[] = [
    { id: 'lead', role: 'hero', mixRole: 'lead', bus: 'music', instrument: spec.leadInstrument, gainCdB: -350, unison: { voices: 7, detuneCents: 26, spread: 1 }, ...MOTION },
    { id: 'arp', role: 'support', mixRole: 'support', bus: 'music', instrument: spec.arpInstrument, gainCdB: -780, ostinato: true, ...MOTION },
    { id: 'pad', role: 'bed', mixRole: 'pad', bus: 'music', instrument: 'music.patches.glass_pad', gainCdB: -860, ostinato: true, ...MOTION },
    { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: -920, ostinato: true, ...MOTION },
    { id: 'kick', role: 'perc', mixRole: 'kick', bus: 'drums', instrument: 'audio.foley.landing_thump', drumKey: 36, gainCdB: -320, ...MOTION },
    { id: 'snare', role: 'perc', mixRole: 'snare', bus: 'drums', instrument: 'audio.foley.pen_scratch', drumKey: 38, gainCdB: -240, ...MOTION },
    { id: 'hats', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.brush_swatter', drumKey: 42, gainCdB: -640, ...MOTION },
  ];

  const allPatterns: Pattern[] = [];
  const rawSections: Section[] = [];
  const rawHeroLeadPatterns: Pattern[] = [];
  const heroPatternSectionStart = new Map<string, number>();

  for (const sec of sectionSpecs) {
    const order: SectionOrderEntry[] = [];
    for (let b = 0; b < sec.bars; b++) {
      const absBar = sec.startBar + b;
      const chord = chords[absBar];
      const rng = new Xoshiro128(deriveMusicSeed({ salt, seed, trackId: 'cine', bar: absBar, step: 0, purpose: sec.id }));
      const pushPat = (trackId: string, notes: NoteEvent[]) => {
        if (notes.length === 0) return;
        const id = `cs_${sec.id}_${trackId}_${absBar}`;
        const pat: Pattern = { id, lengthTicks: BAR_TICKS, notes };
        allPatterns.push(pat);
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
        if (trackId === 'lead' && (sec.role === 'drop' || sec.role === 'intro')) {
          rawHeroLeadPatterns.push(pat);
          heroPatternSectionStart.set(id, absBar * BAR_TICKS);
        }
      };

      pushPat('pad', [0, 1, 2].map((ct) => ({ t: 0, d: BAR_TICKS - 60, p: { chordTone: ct, octave: sec.role === 'hush' ? 4 : 3 }, v: sec.role === 'drop' ? 88 : sec.role === 'hush' ? 68 : 62 })));

      const arpSteps = sec.role === 'build' || sec.role === 'drop' ? 16 : 8;
      const arpStepTicks = Math.floor(BAR_TICKS / arpSteps);
      const arpNotes: NoteEvent[] = [];
      for (let s = 0; s < arpSteps; s++) {
        if (sec.role === 'outro' && s >= 4) break;
        arpNotes.push({ t: s * arpStepTicks, d: Math.floor(arpStepTicks * 0.72), p: { chordTone: [0, 1, 2, 1][s % 4], octave: sec.role === 'hush' ? 5 : 4 }, v: sec.role === 'drop' ? (s % 4 === 0 ? 104 : 84) : 72 });
      }
      pushPat('arp', arpNotes);

      if ((sec.role === 'intro' && b >= 2) || sec.role === 'drop') {
        pushPat('lead', makeHeroBarNotes(b, sec.role === 'drop', sec.id === 'halftime_climax', rng));
      } else if (sec.role === 'outro' && b === 0) {
        pushPat('lead', [{ t: 0, d: PPQ * 2, p: { chordTone: 2, octave: 4 }, v: 76, art: 'legato' }]);
      }

      if (sec.role === 'build' || sec.role === 'drop') {
        const bassMidi = 24 + ((chord.rootPc + 12) % 12);
        const bassSteps = presetId === 'darksynth_assault' ? 16 : 8;
        const bassStepTicks = Math.floor(BAR_TICKS / bassSteps);
        const bassNotes: NoteEvent[] = [];
        for (let s = 0; s < bassSteps; s++) {
          bassNotes.push({ t: s * bassStepTicks, d: Math.max(60, bassStepTicks - 36), p: { midi: bassMidi + (s % 4 === 2 && sec.role === 'drop' ? 12 : 0) }, v: sec.role === 'drop' ? 108 : 92 });
        }
        pushPat('bass', bassNotes);
        pushPat('kick', gridToNotes('X...X...X...X...', 36, 122, 108));
        pushPat('snare', gridToNotes('....X.......X...', 38, 118, 102));
        pushPat('hats', gridToNotes('X.xxX.xxX.xxX.xx', 42, 92, 72));
      }
    }
    rawSections.push({ id: sec.id, role: sec.role, startBar: sec.startBar, bars: sec.bars, energy: sec.energy, order });
  }

  const phrased = applyBreathPhrasing(rawHeroLeadPatterns, { barTicks: BAR_TICKS, phraseBars: 2, restBeats: opts.restBeats ?? 1.5 });
  const phrasedById = new Map(phrased.patterns.map((p) => [p.id, p]));
  const throwTicks: Tick[] = [];
  for (const thr of phrased.throws) {
    const patBaseTick = heroPatternSectionStart.get(thr.patternId);
    if (patBaseTick !== undefined) throwTicks.push(patBaseTick + Math.max(0, thr.tick - thr.barIndex * BAR_TICKS));
  }

  const dropOnly = rawSections.filter((s) => s.role === 'drop');
  const halfTime = applyHalfTimeClimaxSwitch(allPatterns.map((p) => phrasedById.get(p.id) ?? p), dropOnly, { barTicks: BAR_TICKS });
  const updatedDropsById = new Map(halfTime.sections.map((s) => [s.id, s]));
  const sectionsWithHalfTime = rawSections.map((s) => updatedDropsById.get(s.id) ?? s);

  const drop1Sec = sectionsWithHalfTime.find((s) => s.id === 'refraction_drop')!;
  const drop2Sec = sectionsWithHalfTime.find((s) => s.id === 'halftime_climax')!;
  const hitstopTicks = [drop1Sec.startBar * BAR_TICKS, drop2Sec.startBar * BAR_TICKS];
  const automation = buildCinematicAutomationLanes({ sections: sectionsWithHalfTime, totalBars, barTicks: BAR_TICKS, throwTicks, hitstopTicks });

  const vacuumFrames = Math.max(6, Math.min(10, Math.round(((opts.vacuumMs ?? 150) * 60) / 1000)));
  const cues: MusicCue[] = hitstopTicks.map((hTick, idx): MusicCue => ({
    kind: 'impact',
    atSample: tickToSampleFromMap(tempo, hTick),
    layers: IMPACT_LAYERS,
    bloomSamples: 120_000,
    preDelaySamples: 1_680,
    communicates: spec.communicates[idx] ?? spec.communicates[0],
  }));
  const anchors: PictureAnchor[] = hitstopTicks.map((hTick) => ({
    frame: sampleToFrame(tickToSampleFromMap(tempo, hTick)),
    kind: 'hitstop',
    want: 'impact',
    weight: 100,
  }));
  const pump: ScorePumpSpec[] = [{ target: 'music', periodTicks: PPQ, depthCdB: spec.pumpDepthCdB, curve: 'exp', curvePower: 3, activeRoles: ['drop'] }];

  const baseScore: Score = {
    schema: 'sakugra.score/1',
    id: `cinematic-${presetId}-${seed}-${detHashStringU32(salt, seed >>> 0).toString(16).padStart(8, '0')}`,
    seed,
    salt,
    composerVersion: '0.2.0',
    clock: { sampleRate: SAMPLE_RATE, fps: 60, ppq: PPQ, totalFrames },
    tempo,
    meter,
    key: { tonicPc, mode },
    brief: { arc, heroes: [spec.leadInstrument, 'music.patches.glass_pad', spec.arpInstrument], climaxTick: drop2Sec.startBar * BAR_TICKS },
    sonic: { cartridge: 'S-D1', visual },
    tension: [[0, 180], [250, 260], [330, 820], [333, 940], [580, 320], [667, 1000], [920, 760], [1000, 180]],
    anchors,
    pump,
    song: { sections: sectionsWithHalfTime, patterns: halfTime.patterns, tracks, chords, automation, cues },
    takes: [],
    locks: [],
    authorship: 'rule_engine',
    authorshipNote: `Cinematic Synthwave profile (${presetId}) with restraint grammar & half-time climax.`,
  };

  const score = applyPreDropSubtraction(baseScore, { stripBars: opts.stripBars ?? 1, vacuumMs: vacuumFrames * (1000 / 60), emitVacuumCues: true });
  const errors = validateScore(score);
  if (errors.length > 0) throw new Error(`buildCinematicSynthwaveScore invalid Score: ${errors.join('; ')}`);

  const scoreSha256 = sha256Hex(utf8(canonicalJson(score)));
  const sectionMarkers: CinematicSectionMarker[] = score.song.sections.map((s) => {
    const startTick = s.startBar * BAR_TICKS;
    const endTick = (s.startBar + s.bars) * BAR_TICKS;
    const startSample = tickToSampleFromMap(score.tempo, startTick);
    const endSample = tickToSampleFromMap(score.tempo, endTick);
    return {
      id: s.id, role: s.role, startBar: s.startBar, bars: s.bars, startTick, endTick,
      startSample, endSample, startFrame: sampleToFrame(startSample), endFrame: sampleToFrame(endSample),
      startSec: startSample / SAMPLE_RATE, endSec: endSample / SAMPLE_RATE,
    };
  });
  const hitstops: CinematicHitstopMarker[] = [drop1Sec, drop2Sec].map((sec, index) => {
    const tick = sec.startBar * BAR_TICKS;
    const sample = tickToSampleFromMap(score.tempo, tick);
    return { index, label: sec.id, bar: sec.startBar, tick, sample, frame: sampleToFrame(sample), sec: sample / SAMPLE_RATE };
  });

  return { score, scoreSha256, preset: presetId, bpm, totalBars, sectionMarkers, hitstops };
}
