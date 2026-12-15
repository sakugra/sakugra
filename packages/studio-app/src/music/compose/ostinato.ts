/**
 * V2 Ostinato Track Generator (`compose/ostinato.ts`).
 *
 * Generates dedicated `ostinato: true` momentum & texture tracks (Plan §4.2):
 *  - `S-A1`: 3+3+2 16th-note resonant arp (`music.patches.unison_pulse`, `ostinato: true`)
 *    running against the straight four-on-floor kick.
 *  - `S-B1`: neoclassical arpeggiated left-hand felt piano (`music.patches.felt_piano`,
 *    `ostinato: true`) cycling chord tones `1 5 8 10 12 10 8 5` on Bar 1 and
 *    `1 5 8 10 8 5` on Bar 2, stopping after beat 3 of Bar 2 so the resolve rings.
 *  - `S-D1`: alive low tension ostinato (`music.patches.warm_bass`, `ostinato: true`,
 *    `C.D.D.C.D.D.C.D.`) carrying statement, lift, breath (up to vacuum), and drop.
 *  - `S-E1`: delicate clock tick (`audio.foley.pen_scratch`, `ostinato: true`,
 *    `g...g...g...g...`) carrying every gap including breath bar up to vacuum.
 *
 * Pure integer/float math only: zero banned `Math.*`, zero `**`, zero `Date`, LF endings.
 */
import {
  clamp,
  tickToSample,
  type ChordEvent,
  type ModeName,
  type NoteEvent,
  type Pattern,
  type Sample,
  type ScoreKey,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import type { CartridgeRhythmV2Spec } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';
import {
  FIRST_EVENT_VELOCITY_CAP,
  assertTemplate16,
  parseVelocitySymbol,
  phraseArcScale,
} from './grooveTemplates.ts';
import { chordIntervalsForQuality, scaleSemitones } from './harmony.ts';

/** Exact §4.2 S-B1 left-hand arpeggio scale-degree chord tones (`1 5 8 10 12 10 8 5` / `1 5 8 10 8 5`). */
export const S_B1_LEFT_HAND_BAR1_TONES = [1, 5, 8, 10, 12, 10, 8, 5] as const;
export const S_B1_LEFT_HAND_BAR2_TONES = [1, 5, 8, 10, 8, 5] as const;

export interface OstinatoV2Input {
  readonly cartridgeId: string;
  readonly rhythm: CartridgeRhythmV2Spec;
  readonly chords: readonly ChordEvent[];
  readonly sections: readonly PlannedSection[];
  readonly key: ScoreKey;
  readonly barTicks: Tick;
  readonly tempoSeg: TempoSeg;
  readonly vacuumStartSample: Sample;
  readonly usePocket: boolean;
}

export interface OstinatoV2Result {
  readonly tracks: readonly Track[];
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

/** Map 1-based chord-tone degree (`1, 5, 8, 10, 12`) to concrete MIDI pitch above chord root. */
function chordToneDegreeToMidi(chord: ChordEvent, deg1Based: number, baseOctaveMidi: number): number {
  const ivs = chordIntervalsForQuality(chord.quality);
  const thirdSemi = ivs.length >= 2 ? ivs[1] : 3;
  const fifthSemi = ivs.length >= 3 ? ivs[2] : 7;
  const rootMidi = baseOctaveMidi + (((chord.rootPc % 12) + 12) % 12);
  if (deg1Based === 1) return rootMidi;
  if (deg1Based === 5) return rootMidi + fifthSemi;
  if (deg1Based === 8) return rootMidi + 12;
  if (deg1Based === 10) return rootMidi + 12 + thirdSemi;
  if (deg1Based === 12) return rootMidi + 12 + fifthSemi;
  return rootMidi;
}

/** Build `S-A1` 3+3+2 16th-note arp pitch cycle inside MIDI 60..81 from the active chord. */
function arpPitchForStep(chord: ChordEvent | null, key: ScoreKey, hitIdx: number): number {
  const rootPc = chord ? chord.rootPc : key.tonicPc;
  const ivs = chord ? chordIntervalsForQuality(chord.quality) : [0, 4, 7, 11];
  const base = 60 + (((rootPc % 12) + 12) % 12);
  const cycle = [
    base + (ivs[0] ?? 0),
    base + (ivs[1] ?? 3),
    base + (ivs[2] ?? 7),
    base + (ivs[3] ?? 12),
    base + (ivs[2] ?? 7),
    base + (ivs[1] ?? 3),
    base + 12,
    base + (ivs[2] ?? 7),
  ];
  let midi = cycle[hitIdx % cycle.length];
  while (midi > 82) midi -= 12;
  while (midi < 57) midi += 12;
  return midi;
}

/** Build `S-D1` low-register tension ostinato pitch (octave-3 root / 5th / flat-6 pulse). */
function noirOstinatoPitch(chord: ChordEvent | null, key: ScoreKey, hitIdx: number): number {
  const rootPc = chord ? chord.rootPc : key.tonicPc;
  const ivs = chord ? chordIntervalsForQuality(chord.quality) : [0, 3, 7];
  const base = 48 + (((rootPc % 12) + 12) % 12);
  const third = base + (ivs[1] ?? 3);
  const fifth = base + (ivs[2] ?? 7);
  const pattern = [base, fifth, base, third, base, fifth, base, fifth];
  let midi = pattern[hitIdx % pattern.length];
  while (midi > 60) midi -= 12;
  return midi;
}

/**
 * Generate the cartridge's dedicated v2 `ostinato: true` track (when configured on the pack).
 * Returns empty arrays for packs without a separate ostinato track (`S-C1`, `S-F1`).
 */
export function generateOstinatoV2(input: OstinatoV2Input): OstinatoV2Result {
  const { cartridgeId, rhythm, chords, sections, key, barTicks, tempoSeg, vacuumStartSample, usePocket } =
    input;
  const spec = rhythm.ostinatoGroove;
  if (!spec) {
    return { tracks: [], patterns: [], sectionOrders: {} };
  }

  const pocketUs = usePocket ? (rhythm.pocketUsByTrack[spec.trackId] ?? 0) : 0;
  const track: Track = {
    id: spec.trackId,
    role: spec.role,
    mixRole: spec.mixRole,
    instrument: spec.instrument,
    bus: spec.bus,
    ...(spec.drumKey !== undefined ? { drumKey: spec.drumKey } : {}),
    gainCdB: spec.gainCdB,
    swingPct: 0,
    pocketUs,
    sigmaUs: spec.role === 'perc' ? 800 : 1000,
    ostinato: true,
  };

  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const stepTicks = Math.max(1, Math.floor(barTicks / 16));
  const globalCap = rhythm.globalVelocityCap ?? 127;

  for (const sec of sections) {
    const notes: NoteEvent[] = [];

    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const absBarStart = absBar * barTicks;
      const barOffset = relBar * barTicks;
      const isLastBar = relBar === sec.bars - 1;
      const isTurnaround =
        sec.role === 'build' ||
        (sec.role === 'theme' && (relBar % 4 === 3 || (sec.bars === 2 && relBar === 1))) ||
        (sec.role === 'drop' && sec.bars >= 2 && isLastBar);

      let template: string;
      if (sec.role === 'intro') {
        template = spec.intro ?? '................';
      } else if (sec.role === 'build') {
        template = spec.build ?? spec.barB;
      } else if (sec.role === 'hush') {
        template = spec.hush ?? '................';
      } else if (sec.role === 'outro') {
        template = spec.outro ?? '................';
      } else if (sec.role === 'drop') {
        const useB = sec.bars >= 2 && (relBar % 2 === 1 || isLastBar);
        template = useB ? (spec.dropB ?? spec.barB) : (spec.dropA ?? spec.barA);
      } else {
        const useB =
          sec.bars === 2 ? relBar === 1 : relBar % 4 === 3;
        template = useB ? spec.barB : spec.barA;
      }

      assertTemplate16(template, `${cartridgeId}:${spec.trackId}:${sec.id}:b${relBar}`);

      let hitIdx = 0;
      for (let step = 0; step < 16; step++) {
        const parsed = parseVelocitySymbol(template[step]);
        if (!parsed) continue;

        const tickInBar = step * stepTicks;
        const absTick = absBarStart + tickInBar;
        if (sec.role === 'hush' && tickToSample(tempoSeg, absTick) >= vacuumStartSample) {
          continue;
        }

        const chord = findChordAtTick(chords, absTick);
        let midi: number;
        let dur: Tick;

        if (spec.drumKey !== undefined) {
          // S-E1 clock tick
          midi = spec.drumKey;
          dur = stepTicks;
        } else if (cartridgeId === 'S-B1') {
          // S-B1 neoclassical left-hand felt piano arpeggio: `1 5 8 10 12 10 8 5` / `1 5 8 10 8 5`
          const isBar2 = sec.role === 'theme' && relBar % 2 === 1;
          const toneSeq = isBar2 ? S_B1_LEFT_HAND_BAR2_TONES : S_B1_LEFT_HAND_BAR1_TONES;
          const deg = toneSeq[hitIdx % toneSeq.length];
          const fallbackChord: ChordEvent = chord ?? {
            tick: absTick,
            durationTicks: barTicks,
            rootPc: key.tonicPc,
            quality: 'm7',
          };
          midi = chordToneDegreeToMidi(fallbackChord, deg, 48);
          while (midi > 69) midi -= 12;
          dur = Math.floor(stepTicks * 1.8);
        } else if (cartridgeId === 'S-A1') {
          // S-A1 3+3+2 16th-note unison pulse arp (55% gate per §3.4)
          midi = arpPitchForStep(chord, key, hitIdx);
          dur = Math.max(60, Math.floor(stepTicks * 0.65));
        } else {
          // S-D1 low tension ostinato
          midi = noirOstinatoPitch(chord, key, hitIdx);
          dur = Math.max(60, Math.floor(stepTicks * 1.4));
        }

        if (sec.role === 'hush') {
          while (dur > 60 && tickToSample(tempoSeg, absTick + dur) > vacuumStartSample) {
            dur = Math.max(60, Math.floor(dur / 2));
          }
        }

        const arc = phraseArcScale(relBar, step, isTurnaround);
        let v = clamp(Math.round(parsed.velocity * arc), 28, globalCap);
        if (absBar === 0 && step === 0 && v > FIRST_EVENT_VELOCITY_CAP) {
          v = FIRST_EVENT_VELOCITY_CAP;
        }

        notes.push({
          t: barOffset + tickInBar,
          d: dur,
          p: { midi },
          v,
          ...(spec.drumKey === undefined ? { art: cartridgeId === 'S-A1' ? 'staccato' : 'legato' } : {}),
        });
        hitIdx += 1;
      }
    }

    if (notes.length > 0) {
      const patId = `p_v2_ost_${spec.trackId}_${sec.id}`;
      patterns.push({
        id: patId,
        lengthTicks: sec.bars * barTicks,
        notes,
      });
      sectionOrders[sec.id] = [{ trackId: spec.trackId, patternId: patId, atBar: 0, repeat: 1 }];
    } else {
      sectionOrders[sec.id] = [];
    }
  }

  return {
    tracks: [track],
    patterns,
    sectionOrders,
  };
}

function degreeRootPcV2(tonicPc: number, mode: ModeName, degree: number): number {
  const scale = scaleSemitones(mode);
  const idx = ((degree % 7) + 7) % 7;
  return ((tonicPc + scale[idx]) % 12 + 12) % 12;
}

/**
 * Compute a strictly diatonic chord quality built on `degree` (`0..6`) of `mode` so
 * every chord tone (`root, 3rd, 5th, 7th, 9th`) belongs 100% to `scaleSemitones(mode)`.
 */
export function diatonicQualityForDegree(mode: ModeName, degree: number): string {
  const scale = scaleSemitones(mode);
  const d = ((degree % 7) + 7) % 7;
  const r = scale[d];
  const third = ((scale[(d + 2) % 7] - r) % 12 + 12) % 12;
  const fifth = ((scale[(d + 4) % 7] - r) % 12 + 12) % 12;
  const seventh = ((scale[(d + 6) % 7] - r) % 12 + 12) % 12;
  const ninth = ((scale[(d + 1) % 7] - r) % 12 + 12) % 12;

  if (fifth === 6) {
    return seventh === 10 ? 'm7b5' : 'dim';
  }
  if (third === 4) {
    if (seventh === 11) return d === 0 && ninth === 2 ? 'maj9' : 'maj7';
    if (seventh === 10) return '7';
    return ninth === 2 ? 'add9' : 'maj';
  }
  if (third === 3) {
    if (seventh === 10) return d === 0 && ninth === 2 ? 'm9' : 'm7';
    if (seventh === 11) return ninth === 2 ? 'madd9' : 'm';
    return 'm';
  }
  return 'm7';
}

function modalSectionDegreesV2(
  mode: ModeName,
  rhythmThemeDegrees: readonly [number, number, number, number],
): {
  readonly theme: readonly [number, number, number, number];
  readonly buildFirst: number;
  readonly buildSecond: number;
  readonly hush: number;
  readonly dropSecond: number;
} {
  if (mode === 'phrygian') {
    // Authentic Phrygian: i -> i -> bII -> bvii; build iv -> bII; hush bII half-step pull to i!
    return { theme: [0, 0, 1, 6], buildFirst: 3, buildSecond: 1, hush: 1, dropSecond: 1 };
  }
  if (mode === 'lydian') {
    // Sparkling Lydian: I -> II -> vi -> V; build vi -> V; hush V maj7 (never #iv dim/maj7 or V7!).
    return { theme: [0, 1, 5, 4], buildFirst: 5, buildSecond: 4, hush: 4, dropSecond: 1 };
  }
  if (mode === 'dorian') {
    // Classic Dorian: i -> i -> IV -> bVII; build IV -> v; hush v (100% in key).
    return { theme: [0, 0, 3, 6], buildFirst: 3, buildSecond: 4, hush: 4, dropSecond: 3 };
  }
  if (mode === 'harmonic_minor') {
    // Dramatic Harmonic Minor: i -> i -> bVI -> V; build iv -> V; hush V7.
    return { theme: [0, 0, 5, 4], buildFirst: 3, buildSecond: 4, hush: 4, dropSecond: 5 };
  }
  return {
    theme: rhythmThemeDegrees,
    buildFirst: 3,
    buildSecond: 4,
    hush: 4,
    dropSecond: 5,
  };
}

/**
 * Refine base harmony into strictly diatonic §4.4 v2 phrasing harmony tailored to `key.mode`
 * so zero out-of-scale chord clashes occur across Phrygian, Lydian, Dorian, Aeolian, or Harmonic Minor.
 */
export function buildV2HarmonyChords(
  _baseChords: readonly ChordEvent[],
  sections: readonly PlannedSection[],
  key: ScoreKey,
  rhythm: CartridgeRhythmV2Spec,
  barTicks: Tick,
): ChordEvent[] {
  const out: ChordEvent[] = [];
  const halfBar = Math.floor(barTicks / 2);
  const plan = modalSectionDegreesV2(key.mode, rhythm.v2ThemeDegrees);

  const makeChord = (tick: Tick, durationTicks: Tick, degree: number): ChordEvent => {
    const rootPc = degreeRootPcV2(key.tonicPc, key.mode, degree);
    return {
      tick,
      durationTicks,
      rootPc,
      quality: diatonicQualityForDegree(key.mode, degree),
      bassPc: rootPc,
    };
  };

  for (const sec of sections) {
    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const tick = absBar * barTicks;
      if (sec.role === 'build') {
        out.push(makeChord(tick, halfBar, plan.buildFirst));
        out.push(makeChord(tick + halfBar, barTicks - halfBar, plan.buildSecond));
      } else if (sec.role === 'hush') {
        out.push(makeChord(tick, barTicks, plan.hush));
      } else if (sec.role === 'theme') {
        const deg = plan.theme[relBar % 4];
        out.push(makeChord(tick, barTicks, deg));
      } else if (sec.role === 'drop') {
        const deg = relBar === 0 ? 0 : relBar % 2 === 1 ? plan.dropSecond : plan.theme[relBar % 4];
        out.push(makeChord(tick, barTicks, deg));
      } else if (sec.role === 'outro' || sec.role === 'intro') {
        out.push(makeChord(tick, barTicks, 0));
      } else {
        out.push(makeChord(tick, barTicks, plan.theme[relBar % 4]));
      }
    }
  }
  return out;
}
