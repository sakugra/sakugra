/**
 * V2 Kick-Locked & Pitched Bass Generator (`compose/bassLock.ts`).
 *
 * Replaces unpitched `heartbeat` bass in `S-D1`/`S-F1` and piano-as-bass in `S-A1` with real
 * pitched bass instruments (`music.patches.warm_bass` for `S-A1`, `S-D1`, `S-F1`;
 * `bespoke.growl_bass` for `S-C1`; `music.patches.felt_piano` low register for `S-B1`, `S-E1`):
 *  - `S-A1`: off-kick pumping bass (`..B...B...B...B.` theme, `.CBC.CBC.CBC.CBC` drop)
 *    alternating root and octave.
 *  - `S-C1`: every kick onset has a bass onset on the exact same tick ending before the next
 *    snare, plus melodic bass fills on bars 2 & 4 (0-indexed 1 & 3) answering chimes on 1 & 3.
 *  - `S-D1`: weighted legato sub+body bass + V pedal through alive hush.
 *  - `S-E1`: low-register felt piano with staggered build entry (beat 2-and) and <= 94 cap.
 *  - `S-F1`: pulse-locked pitched slide bass (`A..C..B.A..C..B.`) with overlapping legato
 *    notes into the two `B` hits (`art: 'slide'`).
 *  - `S-B1`: intimate low-register felt-piano harmonic bass foundation.
 *
 * Pure integer/float math only: zero banned `Math.*`, zero `**`, zero `Date`, LF endings.
 */
import {
  PPQ,
  Xoshiro128,
  clamp,
  deriveMusicSeed,
  tickToSample,
  type ChordEvent,
  type NoteArticulation,
  type NoteEvent,
  type Pattern,
  type Sample,
  type ScoreKey,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
} from '@sakugra/contracts';
import type { CartridgeRhythmV2Spec } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';
import {
  FIRST_EVENT_VELOCITY_CAP,
  assertTemplate16,
  parseVelocitySymbol,
  phraseArcScale,
} from './grooveTemplates.ts';
import { snapMidiToScale } from './harmony.ts';

const BASS_MIN_MIDI = 33; // A1 (55 Hz)
const BASS_MAX_MIDI = 55; // G3

export interface BassLockV2Input {
  readonly cartridgeId: string;
  readonly rhythm: CartridgeRhythmV2Spec;
  readonly chords: readonly ChordEvent[];
  readonly sections: readonly PlannedSection[];
  readonly key: ScoreKey;
  readonly barTicks: Tick;
  readonly tempoSeg: TempoSeg;
  readonly vacuumStartSample: Sample;
  readonly kickStepsByAbsBar: Readonly<Record<number, readonly number[]>>;
  readonly snareStepsByAbsBar: Readonly<Record<number, readonly number[]>>;
  readonly seed: number;
  readonly salt: string;
}

export interface BassLockV2Result {
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
}

function findChordAtTick(chords: readonly ChordEvent[], tick: Tick): ChordEvent | null {
  let fallback: ChordEvent | null = null;
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    if (c.tick <= tick && tick < c.tick + c.durationTicks) return c;
    if (c.tick <= tick) fallback = c;
  }
  return fallback ?? chords[0] ?? null;
}

function rootPcToBassMidi(pc: number): number {
  let midi = 36 + (((pc % 12) + 12) % 12);
  if (midi > 45) midi -= 12;
  if (midi < BASS_MIN_MIDI) midi += 12;
  return midi;
}

function clampBassMidi(midi: number): number {
  let m = midi;
  while (m < BASS_MIN_MIDI) m += 12;
  while (m > BASS_MAX_MIDI) m -= 12;
  return m;
}

function diatonicFifthMidi(rootMidi: number, key: ScoreKey): number {
  const raw = clampBassMidi(rootMidi + 7);
  return clampBassMidi(snapMidiToScale(raw, key.tonicPc, key.mode));
}

function dominantBassMidi(key: ScoreKey): number {
  return rootPcToBassMidi((key.tonicPc + 7) % 12);
}

function approachPitch(
  currentRoot: number,
  nextRoot: number,
  key: ScoreKey,
): number {
  const dir = nextRoot >= currentRoot ? -1 : 1;
  return clampBassMidi(snapMidiToScale(nextRoot + dir * 2, key.tonicPc, key.mode));
}

function trimDurationForVacuum(
  absStartTick: Tick,
  durTicks: Tick,
  tempoSeg: TempoSeg,
  vacuumStartSample: Sample,
): Tick {
  if (tickToSample(tempoSeg, absStartTick) >= vacuumStartSample) return 0;
  let d = durTicks;
  while (d > 60 && tickToSample(tempoSeg, absStartTick + d) > vacuumStartSample) {
    d = Math.max(60, d - 60);
  }
  return d;
}

/** Build `S-C1` kick-locked bass notes: every kick has a bass onset ending before the next snare. */
function buildPhosphorKickLockedBar(
  barTicks: Tick,
  relBar: number,
  absBar: number,
  secRole: PlannedSection['role'],
  chords: readonly ChordEvent[],
  key: ScoreKey,
  kickSteps: readonly number[],
  snareSteps: readonly number[],
  template: string,
  rng: Xoshiro128,
): NoteEvent[] {
  assertTemplate16(template, `S-C1:bass:b${absBar}`);
  const stepTicks = Math.max(1, Math.floor(barTicks / 16));
  const barOffset = relBar * barTicks;
  const absBarStart = absBar * barTicks;
  const chord = findChordAtTick(chords, absBarStart);
  const rootMidi = rootPcToBassMidi(chord ? (chord.bassPc ?? chord.rootPc) : key.tonicPc);
  const fifthMidi = diatonicFifthMidi(rootMidi, key);
  const octMidi = clampBassMidi(rootMidi + 12);
  const flat2Midi = clampBassMidi(snapMidiToScale(rootMidi + 1, key.tonicPc, key.mode));

  // Union of kick steps (guaranteed locked!) plus template accents.
  const stepVel = new Map<number, { v: number; art?: NoteArticulation }>();
  for (let s = 0; s < 16; s++) {
    const p = parseVelocitySymbol(template[s]);
    if (p) stepVel.set(s, { v: p.velocity, art: p.art });
  }
  for (const ks of kickSteps) {
    if (ks >= 0 && ks < 16 && !stepVel.has(ks)) {
      stepVel.set(ks, { v: ks === 0 ? 112 : 94, art: ks === 0 ? 'accent' : undefined });
    }
  }

  // On bars 2 & 4 (0-indexed 1 & 3) in theme/drop, add a crisp bass fill answering chimes (§4.2).
  const isBassFillBar = (secRole === 'theme' || secRole === 'drop') && relBar % 2 === 1;
  if (isBassFillBar) {
    if (!stepVel.has(12)) stepVel.set(12, { v: 86 });
    if (!stepVel.has(14)) stepVel.set(14, { v: 94, art: 'slide' });
  }

  const sortedSteps = Array.from(stepVel.keys()).sort((a, b) => a - b);
  const sortedSnares = [...snareSteps].sort((a, b) => a - b);
  const notes: NoteEvent[] = [];

  for (let i = 0; i < sortedSteps.length; i++) {
    const step = sortedSteps[i];
    const info = stepVel.get(step)!;
    const nextBassStep = i + 1 < sortedSteps.length ? sortedSteps[i + 1] : 16;
    const nextSnareStep = sortedSnares.find((ss) => ss > step);
    const endStep =
      nextSnareStep !== undefined ? Math.min(nextBassStep, nextSnareStep) : nextBassStep;
    const durSteps = Math.max(1, endStep - step);
    // End cleanly right before the next snare hit (`-30` tick breath when stopping on snare).
    const snareTrim = nextSnareStep !== undefined && endStep === nextSnareStep ? 30 : 0;
    const d = Math.max(Math.floor(stepTicks * 0.75), durSteps * stepTicks - snareTrim);

    let midi = rootMidi;
    if (isBassFillBar && step >= 12) {
      midi = step === 12 ? fifthMidi : (rng.nextInt(2) === 0 ? flat2Midi : octMidi);
    } else if (step >= 10) {
      midi = step === 14 ? flat2Midi : fifthMidi;
    } else if (step > 0 && step <= 6) {
      midi = rng.nextInt(3) === 0 ? octMidi : rootMidi;
    }

    const arc = phraseArcScale(relBar, step, relBar % 4 === 3);
    const v = clamp(Math.round(info.v * arc), 36, 120);
    notes.push({
      t: barOffset + step * stepTicks,
      d,
      p: { midi },
      v,
      ...(info.art !== undefined ? { art: info.art } : {}),
    });
  }

  return notes;
}

/** Generate v2 real pitched bass patterns for any of the 6 cartridges (`S-A1..S-F1`). */
export function generateBassLockV2(input: BassLockV2Input): BassLockV2Result {
  const {
    cartridgeId,
    rhythm,
    chords,
    sections,
    key,
    barTicks,
    tempoSeg,
    vacuumStartSample,
    kickStepsByAbsBar,
    snareStepsByAbsBar,
    seed,
    salt,
  } = input;

  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const stepTicks = Math.max(1, Math.floor(barTicks / 16));
  const globalCap = rhythm.globalVelocityCap ?? 127;

  for (const sec of sections) {
    // Intro: S-A1 & S-F1 hold a quiet filtered root pulse; others rest in intro if present.
    if (sec.role === 'intro' && cartridgeId !== 'S-A1' && cartridgeId !== 'S-F1') {
      sectionOrders[sec.id] = [];
      continue;
    }

    const notes: NoteEvent[] = [];

    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const absBarStart = absBar * barTicks;
      const barOffset = relBar * barTicks;
      const chord = findChordAtTick(chords, absBarStart);
      const nextChord = findChordAtTick(chords, absBarStart + barTicks);
      const rootMidi = rootPcToBassMidi(chord ? (chord.bassPc ?? chord.rootPc) : key.tonicPc);
      const nextRootMidi = nextChord
        ? rootPcToBassMidi(nextChord.bassPc ?? nextChord.rootPc)
        : rootMidi;
      const fifthMidi = diatonicFifthMidi(rootMidi, key);
      const octMidi = clampBassMidi(rootMidi + 12);

      const barSeed = deriveMusicSeed({
        salt,
        seed,
        trackId: 'bass',
        bar: absBar,
        step: 0,
        purpose: 'bass_v2',
      });
      const rng = new Xoshiro128(barSeed);

      // Alive Hush: pedal on the active hush chord root (V in Dorian/Lydian/HarmMinor, bII in Phrygian),
      // sustaining into beats 1..3 and stopping cleanly before vacuum (§4.1 #3).
      if (sec.role === 'hush') {
        const pedalMidi = chord
          ? rootPcToBassMidi(chord.bassPc ?? chord.rootPc)
          : dominantBassMidi(key);
        const rawDur = Math.floor(barTicks * 0.78);
        const dur = trimDurationForVacuum(absBarStart, rawDur, tempoSeg, vacuumStartSample);
        if (dur > 0) {
          notes.push({
            t: barOffset,
            d: dur,
            p: { midi: pedalMidi },
            v: clamp(56, 36, globalCap),
            art: 'legato',
          });
        }
        continue;
      }

      // Outro: warm tonic anchor decaying cleanly in the first half of the bar.
      if (sec.role === 'outro') {
        if (relBar === 0) {
          notes.push({
            t: barOffset,
            d: Math.floor(barTicks * 0.55),
            p: { midi: rootPcToBassMidi(key.tonicPc) },
            v: clamp(64, 36, globalCap),
            art: 'legato',
          });
        }
        continue;
      }

      // Intro (S-A1 / S-F1): sparse warm root pedal on beats 1 & 3, first event <= 94.
      if (sec.role === 'intro') {
        notes.push({
          t: barOffset,
          d: Math.floor(barTicks * 0.45),
          p: { midi: rootMidi },
          v: Math.min(72, FIRST_EVENT_VELOCITY_CAP, globalCap),
          art: 'legato',
        });
        notes.push({
          t: barOffset + Math.floor(barTicks / 2),
          d: Math.floor(barTicks * 0.42),
          p: { midi: fifthMidi },
          v: Math.min(68, globalCap),
          art: 'legato',
        });
        continue;
      }

      // S-C1: Kick-locked growl bass with every kick matched on exact tick & ending before next snare.
      if (cartridgeId === 'S-C1') {
        const useB = relBar % 2 === 1 || (sec.bars >= 2 && relBar === sec.bars - 1);
        const tpl =
          sec.role === 'drop'
            ? useB
              ? rhythm.bassGrooves.dropB
              : rhythm.bassGrooves.dropA
            : useB
              ? rhythm.bassGrooves.themeB
              : rhythm.bassGrooves.themeA;
        const barNotes = buildPhosphorKickLockedBar(
          barTicks,
          relBar,
          absBar,
          sec.role,
          chords,
          key,
          kickStepsByAbsBar[absBar] ?? [0, 10],
          snareStepsByAbsBar[absBar] ?? [4, 12],
          tpl,
          rng,
        );
        notes.push(...barNotes);
        continue;
      }

      // S-A1: Off-kick pumping bass alternating root & octave (never landing on kick steps 0, 4, 8, 12!).
      if (cartridgeId === 'S-A1') {
        const isTurnaround = relBar % 4 === 3 || (sec.bars >= 2 && relBar === sec.bars - 1) || sec.role === 'build';
        const tpl =
          sec.role === 'drop'
            ? isTurnaround
              ? rhythm.bassGrooves.dropB
              : rhythm.bassGrooves.dropA
            : isTurnaround
              ? rhythm.bassGrooves.themeB
              : rhythm.bassGrooves.themeA;
        assertTemplate16(tpl, `S-A1:bass:${sec.id}:b${relBar}`);

        const kickSet = new Set(kickStepsByAbsBar[absBar] ?? [0, 4, 8, 12]);
        let hitIdx = 0;
        for (let step = 0; step < 16; step++) {
          if (kickSet.has(step)) continue; // Strictly never lands on a kick step (§4.2 S-A1)
          const parsed = parseVelocitySymbol(tpl[step]);
          if (!parsed) continue;
          const stepChord = findChordAtTick(chords, absBarStart + step * stepTicks);
          const stepRoot = rootPcToBassMidi(
            stepChord ? (stepChord.bassPc ?? stepChord.rootPc) : key.tonicPc,
          );
          const stepOct = clampBassMidi(stepRoot + 12);
          const midi = hitIdx % 2 === 0 ? stepRoot : stepOct;
          hitIdx += 1;
          const arc = phraseArcScale(relBar, step, isTurnaround);
          const v = clamp(Math.round(parsed.velocity * arc), 36, globalCap);
          notes.push({
            t: barOffset + step * stepTicks,
            d: Math.max(stepTicks, Math.floor(stepTicks * 1.45)),
            p: { midi },
            v,
            ...(parsed.art !== undefined ? { art: parsed.art } : {}),
          });
        }
        continue;
      }

      // S-F1: Pulse-locked pitched slide bass with overlapping legato notes into the two `B` hits!
      if (cartridgeId === 'S-F1') {
        const isTurnaround = relBar % 4 === 3 || (sec.bars >= 2 && relBar === sec.bars - 1) || sec.role === 'build';
        const tpl =
          sec.role === 'drop'
            ? isTurnaround
              ? rhythm.bassGrooves.dropB
              : rhythm.bassGrooves.dropA
            : isTurnaround
              ? rhythm.bassGrooves.themeB
              : rhythm.bassGrooves.themeA;
        assertTemplate16(tpl, `S-F1:bass:${sec.id}:b${relBar}`);

        const activeSteps: { step: number; sym: string; v: number; art?: NoteArticulation }[] = [];
        for (let step = 0; step < 16; step++) {
          const parsed = parseVelocitySymbol(tpl[step]);
          if (!parsed) continue;
          activeSteps.push({ step, sym: tpl[step], v: parsed.velocity, art: parsed.art });
        }

        for (let i = 0; i < activeSteps.length; i++) {
          const cur = activeSteps[i];
          const next = i + 1 < activeSteps.length ? activeSteps[i + 1] : null;
          const stepChord = findChordAtTick(chords, absBarStart + cur.step * stepTicks);
          const stepRoot = rootPcToBassMidi(
            stepChord ? (stepChord.bassPc ?? stepChord.rootPc) : key.tonicPc,
          );
          const stepFifth = diatonicFifthMidi(stepRoot, key);
          const stepOct = clampBassMidi(stepRoot + 12);

          // Pitch contour: root on A, fifth/octave on C, octave/approach slide target on B!
          const midi =
            cur.sym === 'A'
              ? stepRoot
              : cur.sym === 'B'
                ? cur.step >= 12 && nextRootMidi !== stepRoot
                  ? approachPitch(stepRoot, nextRootMidi, key)
                  : stepOct
                : stepFifth;

          const gapSteps = next ? next.step - cur.step : 16 - cur.step;
          // Overlap slightly (+40 ticks) into the two `B` hits so `warmBass` glides smoothly (§4.2 S-F1)!
          const slidesIntoNext = next !== null && next.sym === 'B';
          const d = slidesIntoNext
            ? gapSteps * stepTicks + 40
            : Math.max(stepTicks, Math.floor(gapSteps * stepTicks * 0.85));

          const arc = phraseArcScale(relBar, cur.step, isTurnaround);
          const v = clamp(Math.round(cur.v * arc), 36, globalCap);
          const art: NoteArticulation | undefined =
            cur.sym === 'B' ? 'slide' : cur.sym === 'A' ? 'accent' : slidesIntoNext ? 'legato' : undefined;

          notes.push({
            t: barOffset + cur.step * stepTicks,
            d,
            p: { midi },
            v,
            ...(art !== undefined ? { art } : {}),
          });
        }
        continue;
      }

      // S-D1: Weighted legato sub+body bass (`music.patches.warm_bass`), build follows half-bar iv -> V.
      if (cartridgeId === 'S-D1') {
        const halfBar = Math.floor(barTicks / 2);
        const chord2 = findChordAtTick(chords, absBarStart + halfBar);
        const root2 = rootPcToBassMidi(chord2 ? (chord2.bassPc ?? chord2.rootPc) : key.tonicPc);
        const v1 = sec.role === 'drop' ? 106 : sec.role === 'build' ? 96 : Math.min(90, FIRST_EVENT_VELOCITY_CAP);
        const v2 = sec.role === 'drop' ? 96 : sec.role === 'build' ? 92 : 78;

        notes.push({
          t: barOffset,
          d: halfBar - 40,
          p: { midi: rootMidi },
          v: clamp(v1, 36, globalCap),
          art: 'legato',
        });
        notes.push({
          t: barOffset + halfBar,
          d: barTicks - halfBar - 40,
          p: { midi: root2 !== rootMidi ? root2 : fifthMidi },
          v: clamp(v2, 36, globalCap),
          art: 'legato',
        });
        continue;
      }

      // S-E1: Flowing warm low-register felt piano harmonic accompaniment (staggered on beat 2-and in build).
      if (cartridgeId === 'S-E1') {
        const halfBar = Math.floor(barTicks / 2);
        const chord2 = findChordAtTick(chords, absBarStart + halfBar);
        const root2 = rootPcToBassMidi(chord2 ? (chord2.bassPc ?? chord2.rootPc) : key.tonicPc);
        const fifth2 = diatonicFifthMidi(root2, key);
        const baseV = sec.role === 'drop' ? 76 : sec.role === 'build' ? 68 : 64;
        if (sec.role === 'build') {
          // Staggered entry on beat 2-and (step 6 = tick 1440) so build lanes never slam beat 1!
          notes.push({
            t: barOffset + 6 * stepTicks,
            d: 4 * stepTicks,
            p: { midi: rootMidi },
            v: clamp(baseV, 36, globalCap),
            art: 'legato',
          });
          notes.push({
            t: barOffset + 10 * stepTicks,
            d: Math.max(PPQ, barTicks - 10 * stepTicks - 60),
            p: { midi: root2 !== rootMidi ? root2 : fifth2 },
            v: clamp(baseV - 4, 36, globalCap),
            art: 'legato',
          });
        } else {
          // Warm broken 1-5-8-5 gentle pulse across the slow 80 BPM bar so S-E1 clearly breathes like music!
          notes.push({
            t: barOffset,
            d: 4 * stepTicks - 40,
            p: { midi: rootMidi },
            v: clamp(baseV, 36, globalCap),
            art: 'legato',
          });
          notes.push({
            t: barOffset + 4 * stepTicks,
            d: 4 * stepTicks - 40,
            p: { midi: fifthMidi },
            v: clamp(baseV - 8, 36, globalCap),
            art: 'legato',
          });
          notes.push({
            t: barOffset + 8 * stepTicks,
            d: 4 * stepTicks - 40,
            p: { midi: root2 !== rootMidi ? root2 : octMidi },
            v: clamp(baseV - 4, 36, globalCap),
            art: 'legato',
          });
          notes.push({
            t: barOffset + 12 * stepTicks,
            d: 4 * stepTicks - 60,
            p: { midi: fifth2 },
            v: clamp(baseV - 10, 36, globalCap),
            art: 'legato',
          });
        }
        continue;
      }

      // S-B1: Low-register felt piano root anchor (supports left-hand arpeggio on `left_hand` track).
      const halfBar = Math.floor(barTicks / 2);
      const chord2 = findChordAtTick(chords, absBarStart + halfBar);
      const root2 = rootPcToBassMidi(chord2 ? (chord2.bassPc ?? chord2.rootPc) : key.tonicPc);
      const isSecondBarOfPair = sec.role === 'theme' && relBar % 2 === 1;
      const vAnchor = sec.role === 'drop' ? 90 : sec.role === 'build' ? 82 : 74;

      notes.push({
        t: barOffset,
        d: isSecondBarOfPair ? halfBar : barTicks - Math.floor(PPQ / 4),
        p: { midi: rootMidi },
        v: clamp(absBar === 0 ? Math.min(vAnchor, FIRST_EVENT_VELOCITY_CAP) : vAnchor, 36, globalCap),
        art: 'legato',
      });
      if (sec.role === 'build' && root2 !== rootMidi) {
        notes.push({
          t: barOffset + halfBar,
          d: barTicks - halfBar - 60,
          p: { midi: root2 },
          v: clamp(vAnchor + 4, 36, globalCap),
          art: 'legato',
        });
      }
    }

    if (notes.length > 0) {
      const patId = `p_v2_bass_${sec.id}`;
      patterns.push({
        id: patId,
        lengthTicks: sec.bars * barTicks,
        notes,
      });
      sectionOrders[sec.id] = [{ trackId: 'bass', patternId: patId, atBar: 0, repeat: 1 }];
    } else {
      sectionOrders[sec.id] = [];
    }
  }

  return { patterns, sectionOrders };
}
