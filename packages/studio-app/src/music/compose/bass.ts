/**
 * Grounded Chamber Bass Generator (`compose/bass.ts`).
 *
 * Emits root / fifth / diatonic approach bass patterns in clean low register (MIDI 36..52),
 * resting in `intro` and `hush` to preserve dynamic contrast (S3) and S2 vacuum clarity.
 * Seeded strictly via identity-keyed `deriveMusicSeed`.
 */
import {
  PPQ,
  Xoshiro128,
  deriveMusicSeed,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type ScoreKey,
  type SectionOrderEntry,
  type Tick,
} from '@sakugra/contracts';
import type { PlannedSection } from './form.ts';
import { snapMidiToScale } from './harmony.ts';

const BASS_MIN_MIDI = 36; // C2
const BASS_MAX_MIDI = 52; // E3

function rootPcToBassMidi(pc: number): number {
  let midi = 36 + (((pc % 12) + 12) % 12);
  if (midi > 47) midi -= 12;
  if (midi < BASS_MIN_MIDI) midi += 12;
  return midi;
}

function fifthFromRoot(rootMidi: number): number {
  const up = rootMidi + 7;
  if (up <= BASS_MAX_MIDI) return up;
  return rootMidi - 5 >= BASS_MIN_MIDI ? rootMidi - 5 : rootMidi;
}

function approachNote(
  currentRoot: number,
  nextRoot: number,
  key: ScoreKey,
  rng: Xoshiro128,
): number {
  const dir = nextRoot >= currentRoot ? -1 : 1;
  const raw = nextRoot + dir * (rng.nextInt(2) === 0 ? 1 : 2);
  const snapped = snapMidiToScale(raw, key.tonicPc, key.mode);
  if (snapped < BASS_MIN_MIDI) return snapped + 12;
  if (snapped > BASS_MAX_MIDI) return snapped - 12;
  return snapped;
}

export interface BassPlanInput {
  readonly chords: readonly ChordEvent[];
  readonly sections: readonly PlannedSection[];
  readonly key: ScoreKey;
  readonly barTicks: Tick;
  readonly seed: number;
  readonly salt: string;
}

export interface BassPlanResult {
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
}

/** Generate grounded root/fifth/approach bass patterns aligned to sections and chords. */
export function generateBass(input: BassPlanInput): BassPlanResult {
  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const halfBar = Math.floor(input.barTicks / 2);
  const quarter = Math.min(PPQ, Math.floor(input.barTicks / 4));
  const eighth = Math.max(1, Math.floor(quarter / 2));

  for (const sec of input.sections) {
    // Rest completely during `intro` (contrast headroom) and `hush` (S2 silence before drop).
    if (sec.role === 'intro' || sec.role === 'hush') {
      sectionOrders[sec.id] = [];
      continue;
    }

    const notes: NoteEvent[] = [];

    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const chord = input.chords[absBar];
      if (!chord) continue;
      const nextChord = input.chords[Math.min(input.chords.length - 1, absBar + 1)];
      const rootMidi = rootPcToBassMidi(chord.bassPc ?? chord.rootPc);
      const nextRootMidi = nextChord ? rootPcToBassMidi(nextChord.bassPc ?? nextChord.rootPc) : rootMidi;
      const fifthMidi = fifthFromRoot(rootMidi);
      const barStart = relBar * input.barTicks;

      const barSeed = deriveMusicSeed({
        salt: input.salt,
        seed: input.seed,
        trackId: 'bass',
        bar: absBar,
        step: 0,
        purpose: 'bass',
      });
      const rng = new Xoshiro128(barSeed);

      if (sec.role === 'theme') {
        // Warm chamber pulse: dotted-quarter/half root -> fifth -> gentle step approach.
        notes.push({
          t: barStart,
          d: halfBar - eighth,
          p: { midi: rootMidi },
          v: 82,
          art: 'legato',
        });
        notes.push({
          t: barStart + halfBar,
          d: quarter,
          p: { midi: rng.nextInt(3) === 0 ? rootMidi : fifthMidi },
          v: 72,
        });
        if (nextRootMidi !== rootMidi) {
          notes.push({
            t: barStart + halfBar + quarter,
            d: Math.max(eighth, input.barTicks - halfBar - quarter - Math.floor(eighth / 2)),
            p: { midi: approachNote(rootMidi, nextRootMidi, input.key, rng) },
            v: 68,
          });
        }
      } else if (sec.role === 'build') {
        // Driving quarter-note tension climb, stopping cleanly 1/8 before `hush`.
        const beats = Math.max(1, Math.floor(input.barTicks / quarter));
        for (let b = 0; b < beats; b++) {
          const isLast = relBar === sec.bars - 1 && b === beats - 1;
          const pitch = b % 2 === 0 ? rootMidi : fifthMidi;
          notes.push({
            t: barStart + b * quarter,
            d: isLast ? eighth : quarter - Math.floor(eighth / 2),
            p: { midi: pitch },
            v: Math.min(104, 80 + b * 5),
            art: b === 0 ? 'accent' : undefined,
          });
        }
      } else if (sec.role === 'drop') {
        if (relBar === 0) {
          // On exact drop downbeat, let the S2 sub_drop_85_30 own the first beat, then anchor solidly.
          notes.push({
            t: barStart + quarter,
            d: halfBar - quarter,
            p: { midi: rootMidi },
            v: 98,
            art: 'accent',
          });
          notes.push({
            t: barStart + halfBar,
            d: quarter,
            p: { midi: fifthMidi },
            v: 90,
          });
          notes.push({
            t: barStart + halfBar + quarter,
            d: Math.max(eighth, input.barTicks - halfBar - quarter),
            p: { midi: approachNote(rootMidi, nextRootMidi, input.key, rng) },
            v: 86,
          });
        } else {
          // Strong 3+3+2 rhythmic lock with the Atelier Kit low drum.
          const step3 = 3 * eighth;
          const step6 = 6 * eighth;
          notes.push({
            t: barStart,
            d: step3 - Math.floor(eighth / 2),
            p: { midi: rootMidi },
            v: 102,
            art: 'accent',
          });
          if (step3 < input.barTicks) {
            notes.push({
              t: barStart + step3,
              d: Math.min(step3 - Math.floor(eighth / 2), input.barTicks - step3),
              p: { midi: fifthMidi },
              v: 88,
            });
          }
          if (step6 < input.barTicks) {
            notes.push({
              t: barStart + step6,
              d: Math.max(eighth, input.barTicks - step6),
              p: { midi: nextRootMidi !== rootMidi ? approachNote(rootMidi, nextRootMidi, input.key, rng) : rootMidi },
              v: 84,
            });
          }
        }
      } else if (sec.role === 'outro') {
        if (relBar === 0) {
          notes.push({
            t: barStart,
            d: halfBar,
            p: { midi: rootMidi },
            v: 62,
            art: 'legato',
          });
        }
      }
    }

    if (notes.length === 0) {
      sectionOrders[sec.id] = [];
      continue;
    }

    const patternId = `p_bass_${sec.id}`;
    patterns.push({
      id: patternId,
      lengthTicks: sec.bars * input.barTicks,
      notes,
    });
    sectionOrders[sec.id] = [{ trackId: 'bass', patternId, atBar: 0, repeat: 1 }];
  }

  return { patterns, sectionOrders };
}
