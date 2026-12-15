/**
 * Standalone (no picture sync) composer: eight bars of tonal piano, bass and drums.
 *
 * One chord per bar. The piano plays a seed-chosen motif as call (odd bars) and response
 * (even bars) over its own chords, and the bass states the chord root on every change.
 * Three moods (`MOODS`) differ in mode, progression, rhythm, groove and touch; the caller
 * names one or `seed mod 3` picks it. No hush, vacuum, drop or hero cue is ever written.
 * `climaxTick` is the melodic peak (bar 6, 62.5%), not a drop.
 */
import {
  PPQ,
  STANDALONE_COMPOSER_VERSION,
  Xoshiro128,
  canonicalJson,
  deriveMusicSeed,
  sha256Hex,
  utf8,
  validateScore,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type Score,
  type SectionOrderEntry,
  type Track,
} from '@sakugra/contracts';

export const STANDALONE_BARS = 8;
/** Eight bars at 96 BPM: the length used when the caller names none. */
export const STANDALONE_DEFAULT_FRAMES = 1200;
/** Arrange ops that need a drop, vacuum or cue form. */
export const CUE_ONLY_ARRANGE_OPS: readonly string[] = ['moveDrop', 'setVacuum', 'regenerate', 'setTempo'];

/** True when a request names picture sync or a sonic palette, so it composes the cue form instead. */
export function asksForCueScore(request: object): boolean {
  const r = request as Record<string, unknown>;
  return (
    (Array.isArray(r.anchors) && r.anchors.length > 0) ||
    r.snapToPicture === true ||
    [r.visualCartridgeId, r.sonicCartridge].some((v) => typeof v === 'string' && v.trim() !== '')
  );
}
/** Eight 4/4 bars between 140 and 60 BPM at 60 fps. */
export const STANDALONE_MIN_FRAMES = 823;
export const STANDALONE_MAX_FRAMES = 1920;

const BAR = 4 * PPQ;
const EIGHTH = PPQ / 2;

type Quality = 'maj' | 'm' | '7';
/** `[onset, length]` in eighths. */
type Rhythm = readonly (readonly [number, number])[];

interface Mood {
  readonly mode: 'ionian' | 'harmonic_minor';
  /** `[semitones above tonic, quality]`, one chord per bar. Bar 4 half cadence, bars 7-8 V7 -> I. */
  readonly progression: readonly (readonly [number, Quality])[];
  readonly rhythms: readonly Rhythm[];
  /** Indices into the current chord's tone ladder. */
  readonly contours: readonly (readonly number[])[];
  readonly melodyFloor: number;
  readonly chordFloor: number;
  /** Melody velocity, and at the bar-6 peak. */
  readonly touch: readonly [number, number];
  readonly kick: string;
  readonly snare: string;
  readonly hat: string;
  readonly drumGainCdB: number;
  /** Bass semitones above the chord root, evenly spaced across the bar. */
  readonly bass: readonly number[];
  readonly bassTrim?: number;
  /** Extra chord and bass velocity on bar 6, so the loudest moment lands on the melodic peak. */
  readonly peakLift?: number;
}

export const STANDALONE_MOODS = ['classic', 'somber', 'aggressive'] as const;
export type StandaloneMood = (typeof STANDALONE_MOODS)[number];

const MOODS: Readonly<Record<StandaloneMood, Mood>> = {
  // I vi IV V | I IV V7 I, backbeat, walking quarters.
  classic: {
    mode: 'ionian',
    progression: [[0, 'maj'], [9, 'm'], [5, 'maj'], [7, 'maj'], [0, 'maj'], [5, 'maj'], [7, '7'], [0, 'maj']],
    rhythms: [
      [[0, 2], [2, 2], [4, 4]],
      [[0, 3], [3, 1], [4, 2], [6, 2]],
      [[0, 2], [2, 1], [3, 1], [4, 4]],
      [[0, 4], [4, 2], [6, 2]],
    ],
    contours: [[0, 1, 2, 1], [2, 1, 0, 1], [0, 2, 1, 2], [1, 2, 3, 2], [2, 3, 2, 0], [0, 1, 0, 2]],
    melodyFloor: 65,
    chordFloor: 52,
    touch: [88, 100],
    kick: 'X.......x.......',
    snare: '....x.......x...',
    hat: 'x.x.x.x.x.x.x.x.',
    drumGainCdB: -100,
    bass: [0, 0, 7, 0],
  },
  // i VI iv V | i iv V7 i, long falling lines, half-time, low and soft.
  somber: {
    mode: 'harmonic_minor',
    progression: [[0, 'm'], [8, 'maj'], [5, 'm'], [7, 'maj'], [0, 'm'], [5, 'm'], [7, '7'], [0, 'm']],
    rhythms: [[[0, 4], [4, 4]], [[0, 6], [6, 2]], [[0, 3], [3, 5]]],
    contours: [[2, 1], [3, 1], [1, 0], [3, 2]],
    melodyFloor: 60,
    chordFloor: 48,
    touch: [62, 78],
    kick: 'x...............',
    snare: '........g.......',
    hat: '....g.......g...',
    drumGainCdB: -500,
    bass: [0, 7],
    peakLift: 18,
  },
  // i i VI V | i iv V7 i, 3+3+2 stabs, syncopated kick, 16th hats, eighth-note bass.
  aggressive: {
    mode: 'harmonic_minor',
    progression: [[0, 'm'], [0, 'm'], [8, 'maj'], [7, 'maj'], [0, 'm'], [5, 'm'], [7, '7'], [0, 'm']],
    rhythms: [
      [[0, 3], [3, 3], [6, 2]],
      [[0, 2], [3, 1], [4, 2], [6, 2]],
      [[0, 3], [3, 1], [4, 4]],
    ],
    contours: [[0, 0, 1, 0], [2, 2, 3, 2], [0, 1, 2, 3], [3, 2, 3, 0]],
    melodyFloor: 65,
    chordFloor: 55,
    touch: [102, 127],
    kick: 'X.....X.X.X...X.',
    snare: '....X.......X..X',
    hat: 'XxxxXxxxXxxxXxxx',
    drumGainCdB: 100,
    bass: [0, 0, 12, 0, 0, 0, 12, 7],
    bassTrim: -24,
    peakLift: 24,
  },
};

const BAR_INTERVALS = { maj: [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10] } as const;
const TONICS = [0, 2, 5, 7, 10] as const;

const mod12 = (n: number): number => ((n % 12) + 12) % 12;
/** Lowest MIDI note of pitch class `pc` at or above `floor`. */
const above = (pc: number, floor: number): number => floor + mod12(pc - floor);
const note = (t: number, d: number, midi: number, v: number): NoteEvent => ({ t, d, p: { midi }, v });

export interface ComposeStandaloneOptions {
  readonly arc: string;
  readonly totalFrames: number;
  readonly seed: number;
  readonly salt: string;
  /** Defaults to `seed mod 3`. */
  readonly mood?: StandaloneMood;
}

export function composeStandaloneScore(opts: ComposeStandaloneOptions): { readonly score: Score; readonly scoreSha256: string } {
  const frames = opts.totalFrames;
  if (!Number.isInteger(frames) || frames < STANDALONE_MIN_FRAMES || frames > STANDALONE_MAX_FRAMES) {
    throw new Error(
      `standalone composition is ${STANDALONE_BARS} bars: durationFrames must be ${STANDALONE_MIN_FRAMES}..${STANDALONE_MAX_FRAMES} (60-140 BPM), got ${frames}`,
    );
  }

  const rng = new Xoshiro128(
    deriveMusicSeed({ salt: opts.salt, seed: opts.seed, trackId: 'piano', bar: 0, step: 0, purpose: 'standalone_motif' }),
  );
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng.nextFloat() * list.length)];
  const moodName = opts.mood ?? STANDALONE_MOODS[((opts.seed % 3) + 3) % 3];
  const mood = MOODS[moodName];
  const tonicPc = pick(TONICS);
  const rhythm = pick(mood.rhythms);
  const contour = pick(mood.contours);

  const chords: ChordEvent[] = mood.progression.map(([offset, quality], bar) => {
    const rootPc = mod12(tonicPc + offset);
    const midi = BAR_INTERVALS[quality].map((i) => above(rootPc + i, mood.chordFloor)).sort((a, b) => a - b);
    return { tick: bar * BAR, durationTicks: BAR, rootPc, quality, bassPc: rootPc, midi };
  });

  const melody = (bar: number): NoteEvent[] => {
    if (bar === 7) return [note(0, 7 * EIGHTH, above(tonicPc, mood.melodyFloor + 4), moodName === 'somber' ? 50 : mood.touch[0] + 4)];
    const chordPcs = BAR_INTERVALS[mood.progression[bar][1]].map((i) => mod12(chords[bar].rootPc + i));
    const ladder: number[] = [];
    for (let m = mood.melodyFloor; m <= mood.melodyFloor + 23; m++) if (chordPcs.includes(mod12(m))) ladder.push(m);

    const answering = bar % 2 === 1;
    // The response keeps the rhythm, runs the contour backwards and rests on beat 4.
    const cells = answering ? rhythm.filter(([at]) => at < 6) : rhythm;
    const shape = answering ? contour.slice(0, cells.length).reverse() : contour;
    const lift = bar === 5 ? 2 : 0; // the one melodic peak
    return cells.map(([at, len], i) => {
      const last = i === cells.length - 1;
      let midi = ladder[shape[i] + lift];
      if (last && bar === 3) midi = above(chords[bar].rootPc, mood.melodyFloor); // half cadence on the dominant
      if (last && bar === 6) midi = above(tonicPc + 11, mood.melodyFloor); // leading tone into the final tonic
      const length = answering && last ? 6 - at : len;
      return note(at * EIGHTH, length * EIGHTH, midi, mood.touch[bar === 5 ? 1 : 0] - (at % 2) * 8);
    });
  };

  const patterns: Pattern[] = [
    { id: 'kick', lengthTicks: BAR, grid: mood.kick },
    { id: 'snare', lengthTicks: BAR, grid: mood.snare },
    { id: 'hat', lengthTicks: BAR, grid: mood.hat },
    { id: 'kick_end', lengthTicks: BAR, grid: 'X...............' },
  ];
  // Aggressive: drums and bass cut out halfway through bar 4 while the piano's last chord rings.
  const stop = moodName === 'aggressive';
  const order: SectionOrderEntry[] = [{ trackId: 'thump', patternId: 'kick_end', atBar: 7, repeat: 1 }];
  for (const [trackId, id, grid] of [['thump', 'kick', mood.kick], ['brush', 'snare', mood.snare], ['paper', 'hat', mood.hat]]) {
    if (stop) patterns.push({ id: `${id}_stop`, lengthTicks: BAR, grid: `${grid.slice(0, 8)}........` });
    for (let bar = 0; bar < 7; bar++) order.push({ trackId, patternId: stop && bar === 3 ? `${id}_stop` : id, atBar: bar, repeat: 1 });
  }

  // Detached bass (<= 380 ms at any tempo) so no tone sits static past the S3 400 ms limit.
  const bassStep = BAR / mood.bass.length;
  const bassTicks = Math.min(Math.min(PPQ, bassStep) - 120, Math.floor((0.38 * 48_000 * PPQ) / (frames * 25)));

  chords.forEach((chord, bar) => {
    const final = bar === 7;
    const line = melody(bar);
    // Aggressive doubles the peak bar an octave down.
    const doubled = stop && bar === 5 ? line.map((n) => ({ ...n, p: { midi: (n.p as { midi: number }).midi - 12 } })) : [];
    // Chord hits `[tick, length, velocity]`: classic and somber in halves (somber softer), aggressive stabs with the melody.
    const hits: readonly (readonly [number, number, number])[] = final
      ? [[0, 7 * EIGHTH, moodName === 'aggressive' ? 92 : moodName === 'somber' ? 34 : 58]]
      : moodName === 'classic'
        ? [[0, 2 * PPQ, 58], [2 * PPQ, 2 * PPQ, 48]]
        : moodName === 'somber'
          ? [[0, 2 * PPQ, 44], [2 * PPQ, 2 * PPQ, 36]]
          : line.map((n, i) => [n.t, stop && bar === 3 && i === line.length - 1 ? BAR - n.t : EIGHTH, 84] as const);
    const lift = bar === 5 ? (mood.peakLift ?? 0) : 0;
    const comp = hits.flatMap(([t, d, v]) => (chord.midi ?? []).map((m) => note(t, d, m, v + lift)));
    const root = above(chord.rootPc, 36);
    // Root on every change; the other steps hold the root through the V7.
    const steps = final ? [0] : mood.bass.map((i) => (bar === 6 && i === 7 ? 0 : i));
    const bass = steps
      .map((i, k) => {
        const v = mood.touch[0] + (k > 0 ? -12 : final && moodName === 'somber' ? -14 : 8);
        return note(k * bassStep, bassTicks, root + i, Math.min(127, v + lift + (mood.bassTrim ?? 0)));
      })
      .filter((n) => !(stop && bar === 3 && n.t >= 2 * PPQ));
    patterns.push({ id: `piano_${bar}`, lengthTicks: BAR, notes: [...line, ...doubled, ...comp] });
    patterns.push({ id: `bass_${bar}`, lengthTicks: BAR, notes: bass });
    order.push({ trackId: 'piano', patternId: `piano_${bar}`, atBar: bar, repeat: 1 });
    order.push({ trackId: 'bassline', patternId: `bass_${bar}`, atBar: bar, repeat: 1 });
  });

  // No swing, pocket or jitter: the beat stays on the grid.
  const track = (
    id: string,
    role: Track['role'],
    mixRole: Track['mixRole'],
    instrument: string,
    bus: Track['bus'],
    gainCdB: number,
  ): Track => ({ id, role, mixRole, instrument, bus, gainCdB, swingPct: 0, pocketUs: 0, sigmaUs: 0 });

  const score: Score = {
    schema: 'sakugra.score/1',
    id: `standalone-${moodName}-${opts.seed}-${sha256Hex(utf8(opts.salt)).slice(0, 8)}`,
    seed: opts.seed,
    salt: opts.salt,
    composerVersion: STANDALONE_COMPOSER_VERSION,
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: frames },
    // 32 beats over frames * 800 samples is exactly frames * 25 samples per quarter.
    tempo: [{ tick: 0, sample: 0, spq: [frames * 25, 1] }],
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc, mode: mood.mode },
    brief: { arc: opts.arc.trim(), heroes: ['music.patches.felt_piano'], climaxTick: 5 * BAR },
    sonic: { cartridge: 'S-B1', visual: [], accents: [moodName] },
    tension: [[0, 300], [625, 800], [1000, 200]],
    anchors: [],
    song: {
      sections: [{ id: 'tune', role: 'theme', startBar: 0, bars: STANDALONE_BARS, energy: 800, order }],
      patterns,
      tracks: [
        track('piano', 'hero', 'lead', 'music.patches.felt_piano', 'music', -200),
        { ...track('bassline', 'support', 'bass', 'music.patches.warm_bass', 'bass', -350), ostinato: true },
        track('thump', 'perc', 'kick', 'audio.foley.landing_thump', 'drums', mood.drumGainCdB),
        track('brush', 'perc', 'snare', 'audio.foley.brush_swatter', 'drums', mood.drumGainCdB),
        track('paper', 'perc', 'hats', 'audio.foley.paper_crumple', 'drums', mood.drumGainCdB),
      ],
      chords,
      automation: [],
      cues: [],
    },
    takes: [],
    locks: [],
    authorship: 'rule_engine',
  };

  const errors = validateScore(score);
  if (errors.length > 0) throw new Error(`composeStandaloneScore: invalid score: ${errors.join('; ')}`);
  return { score, scoreSha256: sha256Hex(utf8(canonicalJson(score))) };
}

/** Takes in one mood and key family: take 1 uses `salt`, take n uses `salt:v<n-1>`. */
export function composeStandaloneVariants(opts: ComposeStandaloneOptions, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const { score, scoreSha256 } = composeStandaloneScore({ ...opts, salt: i === 0 ? opts.salt : `${opts.salt}:v${i}` });
    const hookFingerprint = sha256Hex(utf8(canonicalJson(score.song.patterns))).slice(0, 16);
    return { label: `take_${i + 1}`, score, scoreSha256, hookFingerprint };
  });
}
