/**
 * Modal Harmony & Cadence Planner (`compose/harmony.ts`).
 *
 * Selects mode, tonic, and authored chord progression via identity-keyed `deriveMusicSeed`
 * and emits integer `ChordEvent[]` covering every bar, with harmonic-minor dominant
 * preparation into the drop downbeat.
 */
import {
  Xoshiro128,
  deriveMusicSeed,
  type ChordEvent,
  type ModeName,
  type ScoreKey,
  type Tick,
} from '@sakugra/contracts';
import type { AuthoredProgression, AuthoredSonicCartridge, ProgressionStep } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';

const SCALE_INTERVALS: Readonly<Record<ModeName, readonly number[]>> = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
};

const QUALITY_INTERVALS: Readonly<Record<string, readonly number[]>> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  m: [0, 3, 7],
  dim: [0, 3, 6],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  '7': [0, 4, 7, 10],
  m7b5: [0, 3, 6, 10],
  m9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
};

/** Return the 7 pitch-class intervals (in semitones) for a canonical `ModeName`. */
export function scaleSemitones(mode: ModeName): readonly number[] {
  return SCALE_INTERVALS[mode];
}

/** Return chord intervals in semitones above the root for a chord quality token. */
export function chordIntervalsForQuality(quality: string): readonly number[] {
  return QUALITY_INTERVALS[quality] ?? QUALITY_INTERVALS.m7;
}

/** Map a scale degree (may be negative or >= 7) and octave to an exact MIDI note number. */
export function degreeToMidi(tonicPc: number, mode: ModeName, degree: number, octave: number): number {
  const scale = SCALE_INTERVALS[mode];
  const octShift = Math.floor(degree / 7);
  const idx = ((degree % 7) + 7) % 7;
  return (octave + 1 + octShift) * 12 + tonicPc + scale[idx];
}

/** Snap an arbitrary MIDI note to the nearest pitch inside `(tonicPc, mode)`. */
export function snapMidiToScale(midi: number, tonicPc: number, mode: ModeName): number {
  const scale = SCALE_INTERVALS[mode];
  const rel = ((midi - tonicPc) % 12 + 12) % 12;
  let bestSemi = scale[0];
  let bestDist = 99;
  for (let i = 0; i < scale.length; i++) {
    const s = scale[i];
    const diff = Math.abs(s - rel);
    const wrapDiff = Math.min(diff, 12 - diff);
    if (wrapDiff < bestDist) {
      bestDist = wrapDiff;
      bestSemi = s;
    }
  }
  const delta = bestSemi - rel;
  const wrappedDelta = delta > 6 ? delta - 12 : delta < -6 ? delta + 12 : delta;
  return midi + wrappedDelta;
}

export interface HarmonyPlanInput {
  readonly cartridge: AuthoredSonicCartridge;
  readonly sections: readonly PlannedSection[];
  readonly totalBars: number;
  readonly dropBar: number;
  readonly barTicks: Tick;
  readonly seed: number;
  readonly salt: string;
  readonly forcedKey?: ScoreKey;
}

export interface HarmonyPlanResult {
  readonly key: ScoreKey;
  readonly progression: AuthoredProgression;
  readonly chords: readonly ChordEvent[];
}

function stepToRootPc(tonicPc: number, baseMode: ModeName, step: ProgressionStep): number {
  const mode = step.cadenceMode ?? baseMode;
  const scale = SCALE_INTERVALS[mode];
  const deg = ((step.degree % 7) + 7) % 7;
  const semi = scale[deg] + (step.alterSemis ?? 0);
  return ((tonicPc + semi) % 12 + 12) % 12;
}

/**
 * Plan key, progression, and bar-aligned `ChordEvent[]` for the entire piece.
 * Seeded strictly via `deriveMusicSeed({ salt, seed, trackId: 'harmony', bar: 0, step: 0, purpose: 'prog' })`.
 */
export function planHarmony(input: HarmonyPlanInput): HarmonyPlanResult {
  const progSeed = deriveMusicSeed({
    salt: input.salt,
    seed: input.seed,
    trackId: 'harmony',
    bar: 0,
    step: 0,
    purpose: 'prog',
  });
  const rng = new Xoshiro128(progSeed);

  const progressions = input.cartridge.progressions;
  if (progressions.length === 0) {
    throw new Error(`planHarmony: cartridge "${input.cartridge.id}" has no progressions`);
  }

  let progression: AuthoredProgression;
  let key: ScoreKey;

  if (input.forcedKey) {
    const matching = progressions.filter((p) => p.mode === input.forcedKey!.mode);
    const pool = matching.length > 0 ? matching : progressions;
    progression = pool[rng.nextInt(pool.length)];
    key = input.forcedKey;
  } else {
    progression = progressions[rng.nextInt(progressions.length)];
    const tonicPool = input.cartridge.defaultTonicPcs;
    const tonicPc = tonicPool[rng.nextInt(tonicPool.length)];
    key = { tonicPc, mode: progression.mode };
  }

  // Map each bar to its section role.
  const barRoles: PlannedSection['role'][] = new Array(input.totalBars).fill('theme');
  for (const sec of input.sections) {
    for (let b = sec.startBar; b < sec.startBar + sec.bars; b++) {
      if (b >= 0 && b < input.totalBars) {
        barRoles[b] = sec.role;
      }
    }
  }

  const chords: ChordEvent[] = [];
  for (let bar = 0; bar < input.totalBars; bar++) {
    const role = barRoles[bar];
    let step: ProgressionStep;

    if (role === 'intro') {
      // Anchor intro on tonic -> gentle color chord.
      step = bar % 2 === 0 ? progression.steps[0] : progression.steps[1];
    } else if (role === 'hush' || bar === input.dropBar - 1) {
      // Dominant harmonic-minor cadence right before the drop.
      step = progression.preDropCadence;
    } else if (bar === input.dropBar) {
      // Full tonic resolution on the drop downbeat.
      step = progression.dropResolution;
    } else if (role === 'outro') {
      // Settle home on tonic.
      step = progression.steps[0];
    } else if (role === 'drop') {
      const offset = (bar - input.dropBar) % progression.steps.length;
      step = offset === 0 ? progression.dropResolution : progression.steps[offset];
    } else {
      const idx = bar % progression.steps.length;
      step = progression.steps[idx];
    }

    const rootPc = stepToRootPc(key.tonicPc, key.mode, step);
    chords.push({
      tick: bar * input.barTicks,
      durationTicks: input.barTicks,
      rootPc,
      quality: step.quality,
      bassPc: rootPc,
    });
  }

  return { key, progression, chords };
}
