/**
 * CALIBRE I (Swiss Lever Tourbillon Escapement) LONG-TONE HYPNOTIC SYNTH BANGER (v4):
 * 150 BPM D Minor/Dorian — 15 exact bars = 24.000 s = 1,440 frames @ 60 fps (1,152,000 samples @ 48 kHz).
 *
 * Standing Laws:
 *   - STRICT ZERO COWBELL (no glass_bell, no ringing mid-band metallic foley).
 *   - LONG, DRAWN-OUT SINGING TONES: 6..14-step sustained 12-voice `rave_supersaw` chords & soaring melody notes
 *     breathing under `-6.5 dB` sidechain pump, paired with slow gliding MPE `rave_wt_lead` singing tones and
 *     full warm rolling bass tones (`<= 350 ms` per note for S3 cleanliness).
 *   - REPEATABLE SLIGHTLY VARYING RHYTHMS: One unmistakable syncopated rhythmic spine (`kick: 0, 3, 6, 10`,
 *     anchored backbeat `4, 12`, hypnotic dotted-8th clockwork pluck) that repeats with subtle bar-end variations
 *     (A -> A' -> A'' -> A''') and mirrors cleanly into a dreamy half-time pocket during Act III's 1/12x loupe.
 */
import {
  PPQ, SAMPLES_PER_FRAME, SAMPLE_RATE, detHashStringU32, frameToSample, validateScore,
  type ChordEvent, type NoteEvent, type Pattern, type PictureAnchor, type Score, type ScorePumpSpec, type TempoSeg, type Track,
} from '@sakugra/contracts';
import { p6, renderTourbillonEscapementTrain } from '@sakugra/asset-vault';
import { reduceSpq } from '../music/syncSolve.ts';
import { S_RAVE_HYPERPOP, S_RAVE_PUMP } from '../music/cartridges/raveHyperpop.ts';
import { renderMusicAudio, sealFoleyOverlayMaster, type RenderMusicAudioResult } from '../music/renderMusicAudio.ts';

const { TOURBILLON_PHASE_EVENTS, TOURBILLON_TIMELINE } = p6;

export const TOURBILLON_AUDIO = {
  music: 'music',
  drums: 'drums',
  bass: 'bass',
  escapement: 'escapement',
  impulseLock: 'impulse_lock',
} as const;

export const TOURBILLON_SCORE_BPM = TOURBILLON_TIMELINE.bpm; // 150 BPM
export const TOURBILLON_SCORE_FRAMES = TOURBILLON_TIMELINE.durationFrames; // 1,440
export const TOURBILLON_CLIMAX_FRAME = TOURBILLON_TIMELINE.climaxFrame; // 960 (16.000 s, 66.7%)
export const TOURBILLON_VACUUM_FRAMES = TOURBILLON_TIMELINE.vacuumEndFrame - TOURBILLON_TIMELINE.vacuumStartFrame + 1; // 8 frames (133.3 ms)
export const TOURBILLON_RISER_SAMPLES = (TOURBILLON_TIMELINE.vacuumStartFrame - TOURBILLON_TIMELINE.riserStartFrame) * SAMPLES_PER_FRAME; // 57,600 = 1.200 s

const BAR = PPQ * 4;
const HALF = PPQ * 2;
const SIXTEENTH = PPQ / 4;
const BARS = 15;
const CLIMAX_TICK = 10 * BAR;
const END_TICK = BARS * BAR;
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 };
const TITLE = 'CALIBRE I · LONG-TONE SYNTH BANGER V4';

interface ChordSpec {
  readonly rootPc: number;
  readonly quality: string;
  readonly midi: readonly number[];
  readonly bassRoot: number;
}

const C_DM9: ChordSpec = { rootPc: 2, quality: 'm9', midi: [50, 57, 60, 64], bassRoot: 38 };
const C_FMAJ7: ChordSpec = { rootPc: 5, quality: 'maj7', midi: [53, 57, 60, 64], bassRoot: 41 };
const C_BBMAJ7: ChordSpec = { rootPc: 10, quality: 'maj7', midi: [46, 53, 57, 62], bassRoot: 34 };
const C_CADD9: ChordSpec = { rootPc: 0, quality: 'add9', midi: [48, 55, 60, 62], bassRoot: 36 };
const C_GM9: ChordSpec = { rootPc: 7, quality: 'm9', midi: [43, 50, 53, 57], bassRoot: 43 };
const C_A7S4: ChordSpec = { rootPc: 9, quality: '7sus4', midi: [45, 52, 57, 62], bassRoot: 45 };

// Smooth, spacious 1-chord-per-bar & half-bar-lift harmonic arc so long singing tones ring wide and pure!
const BAR_HARMONY: readonly (readonly [ChordSpec, ChordSpec?])[] = [
  [C_DM9],                   // Bar 0:  Act I reveal — long atmospheric Dm9 swell
  [C_FMAJ7],                 // Bar 1:  Act I bridge peels open — warm Fmaj7 lift
  [C_BBMAJ7],                // Bar 2:  Act II exploded stack — wide Bbmaj7 (groove A)
  [C_CADD9],                 // Bar 3:  Act II soaring gears — bright Cadd9 (groove A')
  [C_DM9, C_A7S4],           // Bar 4:  Act II turnaround into slow-mo loupe (groove A'')
  [C_BBMAJ7],                // Bar 5:  Act III 1/12x loupe opens — long dreamy Bbmaj7 (half-time B)
  [C_DM9],                   // Bar 6:  Act III ruby kick solo — deep hypnotic Dm9 (half-time B')
  [C_GM9, C_CADD9],          // Bar 7:  Act III luminous lift out of loupe (half-time B'')
  [C_BBMAJ7, C_CADD9],       // Bar 8:  Act IV-A build 1 — driving groove A' rising
  [C_A7S4],                  // Bar 9:  Act IV-A sustained rising swell -> 8-frame vacuum (952..959)!
  [C_BBMAJ7],                // Bar 10: Act IV-B DROP 1 — huge singing Bbmaj7 anthem (groove A)
  [C_CADD9],                 // Bar 11: Act IV-B DROP 2 — soaring Cadd9 anthem (groove A')
  [C_DM9],                   // Bar 12: Act IV-B DROP 3 — sky-high Dm9 peak (groove A'')
  [C_GM9, C_CADD9],          // Bar 13: Act IV-B DROP 4 — emotional Gm9->Cadd9 lift (groove A''')
  [C_DM9],                   // Bar 14: Act IV-C colophon settle — long glowing Dm9 decay
];

// STRICT ZERO COWBELL: pure lush synth voices + crisp dry rhythm section.
const tracks: readonly Track[] = [
  { id: 'lead', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_supersaw', gainCdB: -220, ostinato: true, ...MOTION },
  { id: 'answer', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_wt_lead', gainCdB: -210, ostinato: true, unison: { voices: 3, detuneCents: 18, spread: 1 }, ...MOTION },
  { id: 'arp', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.rave_arp_pluck', gainCdB: -160, ostinato: true, unison: { voices: 3, detuneCents: 22, spread: 1 }, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: -640, ostinato: true, ...MOTION },
  { id: 'kick', role: 'perc', mixRole: 'kick', bus: 'drums', instrument: 'audio.foley.landing_thump', drumKey: 36, gainCdB: -780, ...MOTION },
  { id: 'brush', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.brush_swatter', drumKey: 42, gainCdB: 185, ...MOTION },
  { id: 'paper', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.paper_crumple', drumKey: 46, gainCdB: 205, ...MOTION },
];

const n16 = (step: number, durSteps: number, midi: number, v: number, extra?: Partial<NoteEvent>): NoteEvent => ({
  t: step * SIXTEENTH,
  d: Math.max(SIXTEENTH / 2, Math.round(durSteps * SIXTEENTH) - 16),
  p: { midi },
  v: Math.max(1, Math.min(127, Math.round(v))),
  ...extra,
});

// Warm rolling bass tone capped safely at 3.5 steps (350 ms < 400 ms S3 bed law) so it sounds full & sustained!
const bassTone = (step: number, durSteps: number, midi: number, v: number): NoteEvent =>
  n16(step, Math.min(3.5, durSteps), midi, v);

/**
 * Repeatable, slightly varying drum spine (A / A' / A'' / A''' + Half-time B / B'):
 * Core signature `kick: 0, 3, 6, 10` + crisp backbeat `4, 12` repeats so the ear hooks right in,
 * while the last beat (steps 12..15) subtly shifts each bar to keep the rhythm alive and moving!
 */
type RhythmVariant = 'intro_a' | 'intro_b' | 'spine_a' | 'spine_a1' | 'spine_a2' | 'spine_a3' | 'half_b' | 'half_b1' | 'build_a';

function buildRepeatableDrums(variant: RhythmVariant, energy: number, maxStep = 16) {
  const kickMap: Record<RhythmVariant, readonly number[]> = {
    intro_a:  [0, 6, 10],
    intro_b:  [0, 3, 6, 10, 14],
    spine_a:  [0, 3, 6, 10],
    spine_a1: [0, 3, 6, 10, 14],        // subtle tail pickup
    spine_a2: [0, 3, 6, 10, 13, 14],    // slick double-kick bounce
    spine_a3: [0, 3, 6, 8, 10, 14, 15], // turnaround lift
    half_b:   [0, 6, 10],               // dreamy half-time mirror of 0-3-6-10
    half_b1:  [0, 6, 10, 14],           // gentle half-time tail pickup
    build_a:  [0, 3, 6, 8, 10, 12, 14],
  };

  const brushMap: Record<RhythmVariant, readonly (readonly [number, number])[]> = {
    intro_a:  [[2, 74], [6, 70], [10, 78], [14, 72]],
    intro_b:  [[2, 82], [6, 78], [7, 56], [10, 86], [14, 82], [15, 62]],
    spine_a:  [[2, 96], [4, 112], [6, 92], [7, 62], [10, 98], [12, 114], [14, 94]],
    spine_a1: [[2, 98], [4, 114], [6, 94], [7, 64], [10, 100], [12, 116], [14, 96], [15, 74]],
    spine_a2: [[1, 58], [2, 100], [4, 116], [6, 94], [7, 66], [10, 102], [12, 118], [13, 68], [14, 98]],
    spine_a3: [[2, 102], [4, 118], [6, 96], [9, 64], [10, 104], [12, 120], [14, 104], [15, 86]],
    half_b:   [[2, 62], [6, 70], [8, 96], [11, 56], [14, 68]],
    half_b1:  [[2, 66], [6, 74], [8, 100], [11, 60], [13, 58], [14, 74]],
    build_a:  [[2, 104], [4, 116], [6, 102], [10, 106], [12, 118], [14, 108]],
  };

  const paperMap: Record<RhythmVariant, readonly (readonly [number, number])[]> = {
    intro_a:  [[4, 76], [12, 82]],
    intro_b:  [[4, 86], [12, 92], [15, 72]],
    spine_a:  [[4, 112], [12, 116]],
    spine_a1: [[4, 114], [12, 118], [15, 82]],
    spine_a2: [[4, 116], [7, 68], [12, 120], [14, 84]],
    spine_a3: [[4, 118], [12, 122], [14, 92], [15, 102]],
    half_b:   [[8, 92]],
    half_b1:  [[8, 96], [14, 70]],
    build_a:  [[4, 116], [8, 96], [12, 120], [14, 104]],
  };

  const scale = (v: number) => Math.min(127, Math.round(v * energy));
  return {
    kick: kickMap[variant].filter((s) => s < maxStep).map((s, i) => n16(s, 0.9, 36, scale(i === 0 ? 124 : 114))),
    brush: brushMap[variant].filter(([s]) => s < maxStep).map(([s, v]) => n16(s, 0.85, 42, scale(v))),
    paper: paperMap[variant].filter(([s]) => s < maxStep).map(([s, v]) => n16(s, 0.85, 46, scale(v))),
  };
}

/**
 * Repeatable hypnotic clockwork synth pluck (`arp`) that matches the exact `0, 3, 6, 10` rhythmic spine
 * with subtle tail variations (calm dotted-8th breathing pulse, NEVER frantic machine-gun chatter).
 */
function buildRepeatablePluck(bar: number, variant: 0 | 1 | 2 | 3, velBase: number, maxStep = 16): NoteEvent[] {
  const [cA, cB] = BAR_HARMONY[bar];
  // Shared hypnotic front half (steps 0, 3, 6, 10), subtly varied tail (steps 12..15)!
  const patterns: readonly (readonly (readonly [step: number, deg: number, dur: number, boost: number])[])[] = [
    [[0, 0, 2.4, 12], [3, 2, 2.4, 8], [6, 3, 2.6, 10], [10, 5, 2.2, 12], [12, 4, 2.2, 6], [14, 6, 1.8, 10]],
    [[0, 0, 2.4, 12], [3, 2, 2.4, 8], [6, 4, 2.6, 12], [10, 5, 2.2, 12], [13, 6, 1.4, 10], [14.5, 4, 1.4, 8]],
    [[0, 0, 2.4, 12], [3, 3, 2.4, 10], [6, 5, 2.6, 12], [10, 4, 2.0, 10], [12, 6, 1.8, 12], [14, 7, 1.8, 14]],
    [[0, 2, 2.4, 12], [3, 3, 2.4, 10], [6, 4, 2.4, 12], [10, 6, 2.2, 14], [12, 5, 1.4, 10], [13.5, 4, 1.2, 8], [15, 7, 0.9, 12]],
  ];
  const out: NoteEvent[] = [];
  for (const [step, deg, dur, boost] of patterns[variant]) {
    if (step >= maxStep) continue;
    const ch = (cB && step >= 8 ? cB : cA).midi;
    const pool = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[3] + 12, ch[0] + 24, ch[1] + 24, ch[2] + 24, ch[3] + 24];
    out.push(n16(step, dur, pool[deg % pool.length], velBase + boost));
  }
  return out;
}

/**
 * Repeatable rolling warm bass spine (`0, 3, 6, 10` matching the kick!) with full 3-step sustained tones
 * and subtle octave tail flips on alternate bars.
 */
function buildRepeatableBass(bar: number, variant: 0 | 1 | 2 | 3, vel: number, maxStep = 16): NoteEvent[] {
  const [cA, cB] = BAR_HARMONY[bar];
  const rA = cA.bassRoot;
  const rB = (cB ?? cA).bassRoot;
  const rows: readonly (readonly [step: number, dur: number, midi: number, boost: number])[] =
    variant === 0
      ? [[0, 2.8, rA, 8], [3, 2.8, rA, 0], [6, 3.2, rA + 12, 4], [10, 3.2, rB, 8], [14, 1.8, rB + 7, 2]]
      : variant === 1
        ? [[0, 2.8, rA, 8], [3, 2.8, rA, 0], [6, 3.2, rA + 7, 4], [10, 2.8, rB, 8], [13, 1.4, rB + 12, 4], [14.5, 1.4, rB, 6]]
        : variant === 2
          ? [[0, 2.8, rA, 10], [3, 2.8, rA + 12, 4], [6, 3.2, rA, 6], [10, 3.0, rB, 10], [13, 1.5, rB + 7, 6], [14.5, 1.4, rB + 12, 8]]
          : [[0, 2.8, rA, 10], [3, 2.8, rA, 2], [6, 2.4, rA + 12, 6], [8.5, 1.4, rB, 4], [10, 3.0, rB, 10], [13.5, 2.2, rB + 7, 8]];
  return rows.filter(([s]) => s < maxStep).map(([s, d, m, b]) => bassTone(s, d, m, vel + b));
}

export function buildTourbillonBeatScore(): Score {
  const tempo: TempoSeg[] = [{ tick: 0, sample: 0, spq: reduceSpq(SAMPLE_RATE * 60, TOURBILLON_SCORE_BPM) }];
  const chords: ChordEvent[] = BAR_HARMONY.flatMap(([cA, cB], bar) =>
    cB
      ? [
          { tick: bar * BAR, durationTicks: HALF, rootPc: cA.rootPc, quality: cA.quality, midi: cA.midi },
          { tick: bar * BAR + HALF, durationTicks: HALF, rootPc: cB.rootPc, quality: cB.quality, midi: cB.midi },
        ]
      : [{ tick: bar * BAR, durationTicks: BAR, rootPc: cA.rootPc, quality: cA.quality, midi: cA.midi }],
  );

  const patterns: Pattern[] = [];
  const sections = [
    { id: 'act1_reveal', role: 'intro' as const, startBar: 0, bars: 2, energy: 460 },
    { id: 'act2_explode', role: 'build' as const, startBar: 2, bars: 3, energy: 800 },
    { id: 'act3_loupe', role: 'break' as const, startBar: 5, bars: 3, energy: 600 },
    { id: 'act4_build', role: 'build' as const, startBar: 8, bars: 2, energy: 920 },
    { id: 'act4_drop', role: 'drop' as const, startBar: 10, bars: 4, energy: 1000 },
    { id: 'act4_settle', role: 'outro' as const, startBar: 14, bars: 1, energy: 360 },
  ].map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const add = (trackId: string, notes: readonly NoteEvent[]) => {
        if (!notes.length) return;
        const id = `tbr4_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks: BAR, notes: [...notes] });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const [cA, cB] = BAR_HARMONY[bar];

      if (bar === 0) {
        // ACT I (Bar 0 — Bridge starts peeling): Long 16-step glowing Dm9 supersaw wash + repeatable pluck A + heartbeat kick.
        const drums = buildRepeatableDrums('intro_a', 0.85);
        add('lead', [
          n16(0, 15.5, 62, 74), n16(0, 15.5, 69, 72), n16(0, 15.5, 76, 70),
        ]);
        add('arp', buildRepeatablePluck(bar, 0, 80));
        add('bass', buildRepeatableBass(bar, 0, 76));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar === 1) {
        // ACT I (Bar 1 — Bridge clears): Long Fmaj7 chord swell + slow rising singing wavetable glide into Act II!
        const drums = buildRepeatableDrums('intro_b', 0.92);
        add('lead', [
          n16(0, 15.5, 65, 84), n16(0, 15.5, 72, 82), n16(0, 15.5, 76, 80),
        ]);
        add('answer', [
          n16(6, 9.5, 81, 98, {
            pitchBend: [{ t: 0, v: -7 }, { t: 0.28, v: 0 }, { t: 0.85, v: 0 }, { t: 1, v: 3 }],
            timbre: [{ t: 0, v: 0.12 }, { t: 0.85, v: 0.86 }],
          }),
        ]);
        add('arp', buildRepeatablePluck(bar, 1, 88));
        add('bass', buildRepeatableBass(bar, 1, 88));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar === 2) {
        // ACT II (Bar 2 — Barrel & Train explode): Spine A! Long singing Bbmaj7 supersaw + soaring 10-step tone!
        const drums = buildRepeatableDrums('spine_a', 0.96);
        add('lead', [
          n16(0, 15.5, 70, 96), n16(0, 15.5, 74, 94),
          n16(0, 10, 81, 108), n16(10, 6, 79, 104),
        ]);
        add('arp', buildRepeatablePluck(bar, 0, 96));
        add('bass', buildRepeatableBass(bar, 0, 104));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar === 3) {
        // ACT II (Bar 3 — Full 5-tier float): Spine A' (subtle pickup)! Long singing Cadd9 + expressive 8-step MPE answer!
        const drums = buildRepeatableDrums('spine_a1', 0.98);
        add('lead', [
          n16(0, 15.5, 72, 98), n16(0, 15.5, 76, 94),
          n16(0, 6, 77, 106), n16(6, 10, 79, 110),
        ]);
        add('answer', [
          n16(8, 7.8, 84, 106, {
            pitchBend: [{ t: 0, v: -5 }, { t: 0.25, v: 0 }],
            timbre: [{ t: 0, v: 0.2 }, { t: 0.85, v: 0.88 }],
          }),
        ]);
        add('arp', buildRepeatablePluck(bar, 1, 100));
        add('bass', buildRepeatableBass(bar, 1, 108));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar === 4) {
        // ACT II (Bar 4 — Strata re-seat): Spine A'' (double-kick bounce)! Long singing Dm9 -> A7sus4 glide down into Act III!
        const drums = buildRepeatableDrums('spine_a2', 0.96);
        add('lead', [
          n16(0, 8, 74, 98), n16(0, 8, 81, 108),
          n16(8, 8, 76, 96), n16(8, 8, 79, 104),
        ]);
        add('answer', [
          n16(10, 5.8, 81, 104, {
            pitchBend: [{ t: 0, v: 3 }, { t: 0.35, v: 0 }],
            timbre: [{ t: 0, v: 0.4 }, { t: 0.9, v: 0.7 }],
          }),
        ]);
        add('arp', buildRepeatablePluck(bar, 2, 98));
        add('bass', buildRepeatableBass(bar, 2, 106));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar >= 5 && bar <= 7) {
        // ACT III (Bars 5..7 — 1/12x Slow-Mo Optical Loupe):
        // Ultra-lush, drawn-out 16-step singing chords + slow expressive 12-step MPE wavetable solo gliding over
        // repeatable dreamy half-time pocket (half_b -> half_b1 -> half_b1) framing the 3-step ruby escapement tick!
        const lift = (bar - 5) * 7;
        const drums = buildRepeatableDrums(bar === 5 ? 'half_b' : 'half_b1', 0.86 + (bar - 5) * 0.05);
        add('lead', cB
          ? [
              n16(0, 8, cA.midi[1] + 12, 80 + lift), n16(0, 8, cA.midi[3] + 12, 86 + lift),
              n16(8, 8, cB.midi[1] + 12, 84 + lift), n16(8, 8, cB.midi[3] + 12, 90 + lift),
            ]
          : [
              n16(0, 15.8, cA.midi[0] + 12, 76 + lift),
              n16(0, 15.8, cA.midi[2] + 12, 82 + lift),
              n16(0, 15.8, cA.midi[3] + 12, 86 + lift),
            ]);
        const longSolos: readonly NoteEvent[][] = [
          // Bar 5: One long singing 11-step A5 tone gently bending up to C6!
          [
            n16(0, 10, 81, 92, { pitchBend: [{ t: 0, v: -7 }, { t: 0.22, v: 0 }], timbre: [{ t: 0, v: 0.1 }, { t: 0.85, v: 0.8 }] }),
            n16(10, 5.8, 84, 96, { pitchBend: [{ t: 0, v: -3 }, { t: 0.3, v: 0 }], timbre: [{ t: 0, v: 0.3 }, { t: 0.9, v: 0.85 }] }),
          ],
          // Bar 6: Long 10-step D6 floating note descending gracefully to A5!
          [
            n16(0, 10, 86, 100, { pitchBend: [{ t: 0, v: -5 }, { t: 0.25, v: 0 }], timbre: [{ t: 0, v: 0.18 }, { t: 0.88, v: 0.88 }] }),
            n16(10, 5.8, 81, 96, { timbre: [{ t: 0, v: 0.45 }, { t: 0.9, v: 0.72 }] }),
          ],
          // Bar 7: Long emotional rising F6 -> E6 sustain leading straight into Act IV build!
          [
            n16(0, 8, 89, 106, { pitchBend: [{ t: 0, v: -5 }, { t: 0.25, v: 0 }], timbre: [{ t: 0, v: 0.22 }, { t: 0.9, v: 0.92 }] }),
            n16(8, 7.8, 88, 108, { pitchBend: [{ t: 0, v: 2 }, { t: 0.3, v: 0 }], timbre: [{ t: 0, v: 0.35 }, { t: 0.95, v: 0.94 }] }),
          ],
        ];
        add('answer', longSolos[bar - 5]);
        add('arp', buildRepeatablePluck(bar, bar === 5 ? 0 : bar === 6 ? 1 : 2, 76 + lift));
        add('bass', buildRepeatableBass(bar, bar === 5 ? 0 : 1, 84 + lift));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar === 8) {
        // ACT IV-A (Bar 8 — Loupe fades, watch accelerates): Driving spine + long rising 8-step chords!
        const drums = buildRepeatableDrums('build_a', 1.0);
        add('lead', [
          n16(0, 8, 70, 106), n16(0, 8, 74, 104), n16(0, 8, 81, 114),
          n16(8, 8, 72, 110), n16(8, 8, 76, 108), n16(8, 8, 84, 118),
        ]);
        add('arp', buildRepeatablePluck(bar, 2, 106));
        add('bass', buildRepeatableBass(bar, 2, 112));
        add('kick', drums.kick); add('brush', drums.brush); add('paper', drums.paper);
      } else if (bar === 9) {
        // ACT IV-A (Bar 9 — Mainspring coils tight -> ONE huge 14-step rising siren chord + tension roll -> EXACT 8-FRAME VACUUM 952..959!).
        add('lead', [
          n16(0, 13.8, 76, 114), n16(0, 13.8, 81, 118), n16(0, 13.8, 86, 122),
        ]);
        add('answer', [
          n16(0, 13.8, 76, 122, {
            pitchBend: [{ t: 0, v: 0 }, { t: 0.96, v: 17 }],
            timbre: [{ t: 0, v: 0.2 }, { t: 0.96, v: 0.98 }],
          }),
        ]);
        add('arp', buildRepeatablePluck(bar, 3, 112, 13.5));
        add('bass', buildRepeatableBass(bar, 3, 118, 13.0));
        add('kick', [0, 3, 6, 8, 10, 11, 12, 13].map((s, i) => n16(s, 0.7, 36, 108 + i * 2)));
        add('paper', [0, 3, 6, 8, 10, 11, 12, 13].map((s, i) => n16(s, 0.7, 46, 102 + i * 2)));
      } else if (bar >= 10 && bar <= 13) {
        // ACT IV-B (Bars 10..13 — THE CERTIFIED LONG-TONE SYNTH BANGER DROP!!):
        // Repeatable slightly varying rhythmic spine (`spine_a` -> `spine_a1` -> `spine_a2` -> `spine_a3`)
        // under MASSIVE drawn-out singing supersaw anthem tones & sweeping MPE wavetable counter-lines!
        const idx = bar - 10;
        const variants: readonly RhythmVariant[] = ['spine_a', 'spine_a1', 'spine_a2', 'spine_a3'];
        const drums = buildRepeatableDrums(variants[idx], 1.03);

        // Long singing 6..10-step anthem phrases that breathe & pump like stadium waves!
        const dropLeads: readonly NoteEvent[][] = [
          // Bar 10 (Bbmaj7): Huge 10-step A5 soar -> 6-step G5 release over wide 16-step Bbmaj7 pad!
          [
            n16(0, 15.8, 70, 108), n16(0, 15.8, 74, 106),
            n16(0, 10, 81, 126), n16(10, 5.8, 79, 120),
          ],
          // Bar 11 (Cadd9): Soaring 6-step F5 -> 10-step C6 sky-lift over wide 16-step Cadd9 pad!
          [
            n16(0, 15.8, 72, 110), n16(0, 15.8, 76, 106),
            n16(0, 6, 77, 120), n16(6, 9.8, 84, 126),
          ],
          // Bar 12 (Dm9 — Peak!): Long 10-step D6 climax -> 6-step C6 shimmer over rich 16-step Dm9 pad!
          [
            n16(0, 15.8, 74, 110), n16(0, 15.8, 77, 108),
            n16(0, 10, 86, 127), n16(10, 5.8, 84, 122),
          ],
          // Bar 13 (Gm9 -> Cadd9 — Emotional Lift!): Two 8-step singing waves (`F6 -> E6`) resolving straight home!
          [
            n16(0, 8, 74, 108), n16(0, 8, 79, 106), n16(0, 8, 89, 126),
            n16(8, 7.8, 72, 108), n16(8, 7.8, 76, 106), n16(8, 7.8, 88, 124),
          ],
        ];

        // Long, expressive singing MPE wavetable counter-lines gliding effortlessly across the back half of each bar!
        const dropAnswers: readonly NoteEvent[][] = [
          [n16(6, 9.8, 86, 118, { pitchBend: [{ t: 0, v: -7 }, { t: 0.22, v: 0 }], timbre: [{ t: 0, v: 0.22 }, { t: 0.85, v: 0.94 }] })],
          [n16(8, 7.8, 88, 120, { pitchBend: [{ t: 0, v: -12 }, { t: 0.24, v: 0 }], timbre: [{ t: 0, v: 0.25 }, { t: 0.88, v: 0.96 }] })],
          [n16(6, 9.8, 89, 122, { pitchBend: [{ t: 0, v: -5 }, { t: 0.22, v: 0 }], timbre: [{ t: 0, v: 0.28 }, { t: 0.9, v: 0.96 }] })],
          [n16(8, 7.8, 91, 122, { pitchBend: [{ t: 0, v: -7 }, { t: 0.25, v: 0 }, { t: 0.8, v: 0 }, { t: 1, v: -5 }], timbre: [{ t: 0, v: 0.3 }, { t: 0.92, v: 0.98 }] })],
        ];

        add('lead', dropLeads[idx]);
        add('answer', dropAnswers[idx]);
        add('arp', buildRepeatablePluck(bar, idx as 0 | 1 | 2 | 3, 112));
        add('bass', buildRepeatableBass(bar, idx as 0 | 1 | 2 | 3, 118));
        add('kick', drums.kick);
        // Keep Bar 10 beats 1..2 wide stereo so the drop impact blooms huge!
        add('brush', bar === 10 ? drums.brush.filter((n) => n.t >= 4 * SIXTEENTH) : drums.brush);
        add('paper', bar === 10 ? drums.paper.filter((n) => n.t >= 4 * SIXTEENTH) : drums.paper);
      } else {
        // ACT IV-C (Bar 14 — Colophon Settle): One long, glowing Dm9 supersaw chord + gentle fading pluck tail!
        add('lead', [
          n16(0, 7.5, 86, 102), n16(0, 7.5, 74, 92), n16(0, 7.5, 77, 88), n16(0, 7.5, 81, 90),
        ]);
        add('arp', [
          n16(0, 3.0, 86, 76),
          n16(3, 3.0, 81, 66),
          n16(6, 3.0, 77, 52),
          n16(10, 3.0, 74, 28),
        ]);
        add('bass', [bassTone(0, 3.2, 38, 94)]);
        add('kick', [n16(0, 0.9, 36, 110)]);
        add('paper', [n16(0, 0.9, 46, 92)]);
      }
    }
    return { ...section, order };
  });

  const climaxSample = frameToSample(TOURBILLON_CLIMAX_FRAME);
  const vacuumStart = frameToSample(TOURBILLON_TIMELINE.vacuumStartFrame);
  const pump: ScorePumpSpec[] = S_RAVE_PUMP.map((p) => ({ ...p }));
  const anchors: PictureAnchor[] = [{ frame: TOURBILLON_CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 }];
  const salt = 'tourbillon-longtone-banger-v4';

  return {
    schema: 'sakugra.score/1',
    id: `s-rave-tourbillon-v4-${detHashStringU32(salt, 15004).toString(16).padStart(8, '0')}`,
    seed: 15004,
    salt,
    composerVersion: '0.2.0',
    clock: { sampleRate: SAMPLE_RATE, fps: 60, ppq: PPQ, totalFrames: TOURBILLON_SCORE_FRAMES },
    tempo,
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 2, mode: 'dorian' },
    brief: {
      arc: 'Long synth tones lock to repeatable groove',
      heroes: S_RAVE_HYPERPOP.defaultHeroVaultIds,
      climaxTick: CLIMAX_TICK,
    },
    sonic: { cartridge: 'S-rave', visual: ['A01'] },
    tension: [[0, 360], [133, 540], [333, 800], [533, 600], [661, 940], [667, 1000], [933, 920], [1000, 180]],
    anchors,
    locks: [],
    takes: [],
    authorship: 'human',
    authorshipNote: 'Hand-authored zero-cowbell 150 BPM D Minor/Dorian long-tone synth banger v4 with sustained singing supersaws, slow MPE wavetable glides, and a repeatable slightly varying syncopated rhythm spine matched to Take A.',
    pump,
    song: {
      sections,
      patterns,
      tracks,
      chords,
      cues: [
        { kind: 'riser', endSample: vacuumStart, samples: TOURBILLON_RISER_SAMPLES },
        { kind: 'vacuum', endSample: climaxSample, frames: TOURBILLON_VACUUM_FRAMES },
      ],
      automation: [
        { id: 'tb4.lead.width', target: 'lead', param: 'width', points: [[0, 340], [2 * BAR, 620], [5 * BAR, 820], [9 * BAR, 960], [CLIMAX_TICK, 1000], [END_TICK, 540]] },
        { id: 'tb4.ans.vib', target: 'answer', param: 'vibrato', points: [[0, 160], [5 * BAR, 520], [CLIMAX_TICK, 920], [END_TICK, 360]] },
      ],
    },
  };
}

export function assertTourbillonBeatScore(score = buildTourbillonBeatScore()): Score {
  const errors = validateScore(score);
  if (errors.length) throw new Error(`TOURBILLON BEAT score invalid: ${errors.join('; ')}`);
  return score;
}

const SPF = SAMPLES_PER_FRAME;
const normalise = (v: Float64Array): Float64Array => {
  const top = Math.max(1e-12, ...v);
  return Float64Array.from(v, (x) => Math.min(1, x / top));
};

function frameRms(l: Float64Array, r: Float64Array): Float64Array {
  const out = new Float64Array(TOURBILLON_SCORE_FRAMES);
  for (let f = 0; f < TOURBILLON_SCORE_FRAMES; f++) {
    let acc = 0;
    for (let i = f * SPF; i < (f + 1) * SPF; i++) acc += ((l[i] + r[i]) * 0.5) ** 2;
    out[f] = Math.sqrt(acc / SPF);
  }
  return out;
}

function renderEscapementOverlay() {
  const v0 = frameToSample(TOURBILLON_TIMELINE.vacuumStartFrame);
  const v1 = frameToSample(TOURBILLON_TIMELINE.vacuumEndFrame + 1);
  const r0 = frameToSample(TOURBILLON_TIMELINE.riserStartFrame);
  return renderTourbillonEscapementTrain(TOURBILLON_PHASE_EVENTS, TOURBILLON_SCORE_FRAMES * SPF, {
    sr: SAMPLE_RATE,
    vacuumRanges: [[v0, v1]],
    windRiserRange: [r0, v0],
    bell: 'none',
  });
}

// Subtle, ultra-dry watch micro-ticks (zero cowbell; slightly lifted during Act III 1/12x loupe).
const FOLEY_GAIN_BASE = 0.14;
const FOLEY_GAIN_LOUPE = 0.24;
const CEILING_LIN = 0.891; // -1.0 dBFS true-peak headroom

export function tourbillonBeatEnvelopes(buses: RenderMusicAudioResult['buses'], escapement = renderEscapementOverlay()) {
  const flare = (frames: readonly number[], len: number) => {
    const out = new Float64Array(TOURBILLON_SCORE_FRAMES);
    for (const c of frames) {
      for (let k = 0; k < len && c + k < TOURBILLON_SCORE_FRAMES; k++) {
        out[c + k] = Math.max(out[c + k], 1 - k / len);
      }
    }
    return out;
  };
  const impulseFrames = TOURBILLON_PHASE_EVENTS
    .filter((e) => e.phase === 'impulse' || e.phase === 'master_lock')
    .map((e) => e.frame);
  const lock = flare([TOURBILLON_CLIMAX_FRAME], 10);
  return {
    [TOURBILLON_AUDIO.music]: { frameRms: normalise(frameRms(buses.music.l, buses.music.r)) },
    [TOURBILLON_AUDIO.drums]: { frameRms: normalise(frameRms(buses.drums.l, buses.drums.r)) },
    [TOURBILLON_AUDIO.bass]: { frameRms: normalise(frameRms(buses.bass.l, buses.bass.r)) },
    [TOURBILLON_AUDIO.escapement]: { frameTransient: flare(impulseFrames, 4), frameRms: normalise(frameRms(escapement.l, escapement.r)) },
    [TOURBILLON_AUDIO.impulseLock]: { frameTransient: lock, frameRms: Float64Array.from(lock) },
  };
}

export function renderTourbillonBeatAudio() {
  const base = renderMusicAudio(assertTourbillonBeatScore(), { sightPlateTitle: TITLE });
  const escapement = renderEscapementOverlay();
  const n = base.master.l.length;
  const foleyLeft = new Float64Array(n);
  const foleyRight = new Float64Array(n);
  const loupeStart = frameToSample(TOURBILLON_TIMELINE.shots.macroLoupe.from);
  const loupeEnd = frameToSample(TOURBILLON_TIMELINE.shots.macroLoupe.to);
  const tailFade = Math.round(SAMPLE_RATE * 0.30);
  for (let i = 0; i < n; i++) {
    const fade = i >= n - tailFade ? (n - 1 - i) / tailFade : 1;
    const gain = (i >= loupeStart && i <= loupeEnd ? FOLEY_GAIN_LOUPE : FOLEY_GAIN_BASE) * fade;
    foleyLeft[i] = escapement.l[i] * gain;
    foleyRight[i] = escapement.r[i] * gain;
  }
  const result = sealFoleyOverlayMaster(base, {
    foleyLeft,
    foleyRight,
    sightPlateTitle: TITLE,
    ceilingLin: CEILING_LIN,
  });
  return { result, envelopes: tourbillonBeatEnvelopes(result.buses, escapement) };
}
