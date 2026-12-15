#!/usr/bin/env node
/**
 * MIDNIGHT HORIZON (Take 4 — LAYERED RHYTHM + ANTHEMIC HOOK):
 * Builds directly on Take 3's approved wide supersaw + braam + rolling bass foundation (`S-rave`,
 * 128 BPM, D Minor / Dorian, 45.000 s = 24 bars) and layers:
 *  1. A genuinely catchy, singable 4-bar synthwave melodic hook locked to the `0, 3, 6, 10` rhythm
 *     (punchy rhythmic 3-step leaps opening into long dramatic 6..10-step gliding MPE holds, evolving
 *     across Theme -> Wave 1 -> Half-Time Suspension -> Colossal Climax Drop!).
 *  2. A hard-hitting, knocking 80s synthwave rhythm section (`gatedCinemaDrumsInstrument` sealed
 *     cleanly over the S-rave master via `sealFoleyOverlayMaster`): punchy transient kick, huge
 *     80s gated-reverb snare on 2 & 4, crisp 16th open/closed hi-hat groove with choke, descending
 *     gated tom fills into drops, and reverse-suck crashes on Bar 8 & Bar 16!
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  detHashStringU32,
  frameToSample,
  validateScore,
  type ChordEvent,
  type CompiledNote,
  type NoteCtx,
  type NoteEvent,
  type Pattern,
  type PictureAnchor,
  type Sample,
  type Score,
  type ScorePumpSpec,
  type TempoSeg,
  type Track,
} from '../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../packages/contracts/src/nodeHost.ts';
import { gatedCinemaDrumsInstrument } from '../packages/sfx-foley/src/music/engine/inst/gatedCinemaDrums.ts';
import { S_RAVE_HYPERPOP } from '../packages/studio-app/src/music/cartridges/raveHyperpop.ts';
import { renderMusicAudio, sealFoleyOverlayMaster } from '../packages/studio-app/src/music/renderMusicAudio.ts';
import { reduceSpq } from '../packages/studio-app/src/music/syncSolve.ts';

const BPM = 128;
const BARS = 24;
const TOTAL_FRAMES = 2700; // exact 45.000 s @ 60 fps (24 bars @ 128 BPM)
const BAR = PPQ * 4;
const HALF = PPQ * 2;
const SIXTEENTH = PPQ / 4;
const CLIMAX_BAR = 16; // 30.000 s (66.7% golden S0 climax window)
const CLIMAX_FRAME = 1800;
const VACUUM_FRAMES = 8; // 133.3 ms crisp breathless silence
const RISER_SAMPLES = Math.round(1.8 * SAMPLE_RATE);
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 } as const;

const BEAT_SAMPLES = (SAMPLE_RATE * 60) / BPM; // 22,500 samples = 0.46875 s
const STEP_SAMPLES = BEAT_SAMPLES / 4; // 5,625 samples = 0.1171875 s
const BAR_SAMPLES = BEAT_SAMPLES * 4; // 90,000 samples = 1.875 s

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

const BAR_HARMONY: readonly (readonly [ChordSpec, ChordSpec?])[] = [
  // Act I: Intro (0..3) — Wide Horizon Swells + Hook Tease
  [C_DM9], [C_FMAJ7], [C_BBMAJ7], [C_CADD9],
  // Act II: Driving Groove + Hook A (4..7)
  [C_BBMAJ7], [C_CADD9], [C_DM9], [C_GM9, C_A7S4],
  // Act III-A: Wave 1 Drop + Full Hook B (8..11)
  [C_BBMAJ7], [C_CADD9], [C_DM9], [C_GM9, C_CADD9],
  // Act III-B: Half-Time Suspension + Huge Buildup (12..15) -> 133 ms Vacuum!
  [C_BBMAJ7], [C_CADD9], [C_DM9, C_FMAJ7], [C_A7S4],
  // Act IV: COLOSSAL STADIUM CLIMAX DROP + ANTHEMIC HOOK (16..21)
  [C_BBMAJ7], [C_CADD9], [C_DM9], [C_GM9, C_CADD9], [C_BBMAJ7], [C_CADD9],
  // Act V: Glowing Afterglow Settle (22..23)
  [C_DM9], [C_DM9],
];

const tracks: readonly Track[] = [
  { id: 'wall', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_supersaw', gainCdB: -230, ostinato: true, unison: { voices: 16, detuneCents: 42, spread: 1 }, ...MOTION },
  { id: 'lead', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_wt_lead', gainCdB: -110, ostinato: true, unison: { voices: 7, detuneCents: 22, spread: 0.92 }, ...MOTION },
  { id: 'braam', role: 'bed', mixRole: 'pad', bus: 'music', instrument: 'bespoke.braam_unison', gainCdB: -640, ostinato: true, ...MOTION },
  { id: 'arp', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.rave_arp_pluck', gainCdB: -180, ostinato: true, unison: { voices: 4, detuneCents: 20, spread: 1 }, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: -660, ostinato: true, ...MOTION },
  { id: 'kick', role: 'perc', mixRole: 'kick', bus: 'drums', instrument: 'audio.foley.landing_thump', drumKey: 36, gainCdB: -620, ...MOTION },
  { id: 'brush', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.brush_swatter', drumKey: 42, gainCdB: 170, ...MOTION },
  { id: 'paper', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.paper_crumple', drumKey: 46, gainCdB: 185, ...MOTION },
];

const n16 = (step: number, durSteps: number, midi: number, v: number, extra?: Partial<NoteEvent>): NoteEvent => ({
  t: Math.round(step * SIXTEENTH),
  d: Math.max(SIXTEENTH / 2, Math.round(durSteps * SIXTEENTH) - 16),
  p: { midi },
  v: Math.max(1, Math.min(127, Math.round(v))),
  ...extra,
});

const bassTone = (step: number, durSteps: number, midi: number, v: number): NoteEvent =>
  n16(step, Math.min(3.5, durSteps), midi, v);

/** Expressive MPE hook note: punchy rhythmic attack + gliding pitch scoop + wavetable morph bloom! */
function hookNote(step: number, dur: number, midi: number, vel: number, bendStart = -6): NoteEvent {
  return n16(step, dur, midi, vel, {
    pitchBend:
      dur >= 4
        ? [{ t: 0, v: bendStart }, { t: 0.22, v: 0 }, { t: 0.9, v: 0 }, { t: 1.0, v: bendStart < 0 ? 2 : 0 }]
        : [{ t: 0, v: Math.round(bendStart * 0.5) }, { t: 0.35, v: 0 }],
    timbre:
      dur >= 4
        ? [{ t: 0, v: 0.18 }, { t: 0.4, v: 0.78 }, { t: 0.92, v: 0.95 }]
        : [{ t: 0, v: 0.45 }, { t: 0.8, v: 0.78 }],
  });
}

type RhythmVariant = 'intro_a' | 'intro_b' | 'spine_a' | 'spine_a1' | 'spine_a2' | 'spine_a3' | 'half_b' | 'half_b1' | 'build_a' | 'build_roll';

function buildBaseDrums(variant: RhythmVariant, energy: number, maxStep = 16) {
  const kickMap: Record<RhythmVariant, readonly number[]> = {
    intro_a: [0, 6, 10],
    intro_b: [0, 3, 6, 10, 14],
    spine_a: [0, 3, 6, 10],
    spine_a1: [0, 3, 6, 10, 14],
    spine_a2: [0, 3, 6, 10, 13, 14],
    spine_a3: [0, 3, 6, 8, 10, 14, 15],
    half_b: [0, 6, 10],
    half_b1: [0, 6, 10, 14],
    build_a: [0, 3, 6, 8, 10, 12, 14],
    build_roll: [0, 2, 4, 6, 8, 10, 11, 12, 13, 14],
  };
  const brushMap: Record<RhythmVariant, readonly (readonly [number, number])[]> = {
    intro_a: [[2, 68], [6, 64], [10, 72], [14, 66]],
    intro_b: [[2, 78], [6, 74], [10, 82], [14, 78], [15, 62]],
    spine_a: [[2, 92], [4, 108], [6, 88], [7, 60], [10, 96], [12, 112], [14, 92]],
    spine_a1: [[2, 94], [4, 110], [6, 90], [7, 64], [10, 98], [12, 114], [14, 94], [15, 74]],
    spine_a2: [[1, 58], [2, 96], [4, 112], [6, 92], [7, 66], [10, 100], [12, 116], [13, 68], [14, 96]],
    spine_a3: [[2, 98], [4, 114], [6, 94], [9, 64], [10, 102], [12, 118], [14, 102], [15, 86]],
    half_b: [[2, 62], [6, 68], [8, 92], [14, 68]],
    half_b1: [[2, 66], [6, 72], [8, 98], [11, 60], [14, 72]],
    build_a: [[2, 100], [4, 114], [6, 98], [10, 104], [12, 116], [14, 106]],
    build_roll: [[2, 104], [6, 108], [10, 112], [12, 118], [14, 122]],
  };
  const paperMap: Record<RhythmVariant, readonly (readonly [number, number])[]> = {
    intro_a: [[4, 72], [12, 78]],
    intro_b: [[4, 84], [12, 90]],
    spine_a: [[4, 112], [12, 116]],
    spine_a1: [[4, 114], [12, 118], [15, 78]],
    spine_a2: [[4, 116], [12, 120], [14, 86]],
    spine_a3: [[4, 118], [12, 122], [14, 94], [15, 102]],
    half_b: [[8, 96]],
    half_b1: [[8, 102], [14, 72]],
    build_a: [[4, 116], [8, 96], [12, 120], [14, 104]],
    build_roll: [[4, 118], [8, 118], [12, 122], [14, 124]],
  };
  const sc = (v: number) => Math.min(127, Math.round(v * energy));
  return {
    kick: kickMap[variant].filter((s) => s < maxStep).map((s, i) => n16(s, 0.9, 36, sc(i === 0 ? 124 : 114))),
    brush: brushMap[variant].filter(([s]) => s < maxStep).map(([s, v]) => n16(s, 0.85, 42, sc(v))),
    paper: paperMap[variant].filter(([s]) => s < maxStep).map(([s, v]) => n16(s, 0.85, 46, sc(v))),
  };
}

function buildPluck(bar: number, variant: 0 | 1 | 2 | 3, velBase: number, maxStep = 16): NoteEvent[] {
  const [cA, cB] = BAR_HARMONY[bar];
  const patterns: readonly (readonly (readonly [number, number, number, number])[])[] = [
    [[0, 0, 2.4, 10], [3, 2, 2.4, 6], [6, 3, 2.6, 8], [10, 5, 2.2, 10], [12, 4, 2.2, 4], [14, 6, 1.8, 8]],
    [[0, 0, 2.4, 10], [3, 2, 2.4, 6], [6, 4, 2.6, 10], [10, 5, 2.2, 10], [13, 6, 1.4, 8], [14.5, 4, 1.4, 6]],
    [[0, 0, 2.4, 10], [3, 3, 2.4, 8], [6, 5, 2.6, 10], [10, 4, 2.0, 8], [12, 6, 1.8, 10], [14, 7, 1.8, 12]],
    [[0, 2, 2.4, 10], [3, 3, 2.4, 8], [6, 4, 2.4, 10], [10, 6, 2.2, 12], [12, 5, 1.4, 8], [13.5, 4, 1.2, 6], [15, 7, 0.9, 10]],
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

function buildBass(bar: number, variant: 0 | 1 | 2 | 3, vel: number, maxStep = 16): NoteEvent[] {
  const [cA, cB] = BAR_HARMONY[bar];
  const rA = cA.bassRoot;
  const rB = (cB ?? cA).bassRoot;
  const rows: readonly (readonly [number, number, number, number])[] =
    variant === 0
      ? [[0, 2.8, rA, 8], [3, 2.8, rA, 0], [6, 3.2, rA + 12, 4], [10, 3.2, rB, 8], [14, 1.8, rB + 7, 2]]
      : variant === 1
        ? [[0, 2.8, rA, 8], [3, 2.8, rA, 0], [6, 3.2, rA + 7, 4], [10, 2.8, rB, 8], [13, 1.4, rB + 12, 4], [14.5, 1.4, rB, 6]]
        : variant === 2
          ? [[0, 2.8, rA, 10], [3, 2.8, rA + 12, 4], [6, 3.2, rA, 6], [10, 3.0, rB, 10], [13, 1.5, rB + 7, 6], [14.5, 1.4, rB + 12, 8]]
          : [[0, 2.8, rA, 10], [3, 2.8, rA, 2], [6, 2.4, rA + 12, 6], [8.5, 1.4, rB, 4], [10, 3.0, rB, 10], [13.5, 2.2, rB + 7, 8]];
  return rows.filter(([s]) => s < maxStep).map(([s, d, m, b]) => bassTone(s, d, m, vel + b));
}

/**
 * THE CATCHY ANTHEMIC SYNTHWAVE HOOK (4-bar singable motif locked to the 0, 3, 6, 10 groove!):
 *   Bar A (Bbmaj7): D5 (3) -> F5 (3) -> A5!! (6-step soaring hold) -> G5 (3.5)
 *   Bar B (Cadd9):  G5 (3) -> E5 (3) -> G5!! (6-step hold) -> A5 pickup (3.5)
 *   Bar C (Dm9):    A5 (3) -> G5 (3) -> F5 (4) -> D5 (2) -> A5!! (3.8 leap!)  [Climax: climbs to C6!! -> A5 -> G5!]
 *   Bar D (Gm/C):   F5 (3) -> G5 (3) -> E5!! (6-step dramatic breath) + 4-step groove space!
 */
function buildAnthemicHookBar(idx: 0 | 1 | 2 | 3, tier: 'theme' | 'wave1' | 'climax'): NoteEvent[] {
  const v = tier === 'climax' ? 124 : tier === 'wave1' ? 118 : 108;
  if (idx === 0) {
    return tier === 'climax'
      ? [hookNote(0, 2.8, 74, v, -4), hookNote(3, 2.8, 77, v + 2, -4), hookNote(6, 6.0, 81, v + 4, -8), hookNote(12, 3.6, 79, v, 3)]
      : [hookNote(0, 2.8, 74, v - 2, -3), hookNote(3, 2.8, 77, v, -4), hookNote(6, 6.2, 81, v + 4, -7), hookNote(12.5, 3.2, 79, v - 2, 2)];
  }
  if (idx === 1) {
    return tier === 'climax'
      ? [hookNote(0, 2.8, 79, v, -3), hookNote(3, 2.8, 76, v - 2, 2), hookNote(6, 5.8, 79, v + 2, -6), hookNote(12, 3.6, 81, v + 4, -5)]
      : [hookNote(0, 2.8, 79, v - 2, -3), hookNote(3, 2.8, 76, v - 4, 2), hookNote(6, 6.2, 79, v + 2, -5), hookNote(12.5, 3.2, 81, v + 2, -4)];
  }
  if (idx === 2) {
    return tier === 'climax'
      ? [
          // Climax Bar C: Iconic sky-high leap to C6 (84) -> A5 (81) -> G5 (79) -> F5 (77)!
          hookNote(0, 2.8, 81, v + 2, -4),
          hookNote(3, 2.8, 84, v + 4, -7),
          hookNote(6, 5.8, 81, v + 4, 4),
          hookNote(12, 1.9, 79, v, 2),
          hookNote(14, 1.8, 77, v - 2, 0),
        ]
      : [
          hookNote(0, 2.8, 81, v + 2, -4),
          hookNote(3, 2.8, 79, v, 3),
          hookNote(6, 4.0, 77, v + 2, -4),
          hookNote(10, 2.0, 74, v - 2, 2),
          hookNote(12, 3.8, 81, v + 4, -7),
        ];
  }
  // Bar D: Call-and-response turnaround with real breathing space on steps 12..16!
  return tier === 'climax'
    ? [hookNote(0, 2.8, 77, v + 2, -3), hookNote(3, 2.8, 79, v + 2, -4), hookNote(6, 6.4, 76, v + 4, 3)]
    : [hookNote(0, 2.8, 77, v, -3), hookNote(3, 2.8, 79, v, -4), hookNote(6, 6.2, 76, v + 2, 3)];
}

function buildScore(): Score {
  const tempo: TempoSeg[] = [{ tick: 0, sample: 0, spq: reduceSpq(SAMPLE_RATE * 60, BPM) }];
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
    { id: 'act1_horizon', role: 'intro' as const, startBar: 0, bars: 4, energy: 460 },
    { id: 'act2_hook_theme', role: 'theme' as const, startBar: 4, bars: 4, energy: 740 },
    { id: 'act3_wave1', role: 'theme' as const, startBar: 8, bars: 4, energy: 800 },
    { id: 'act3_suspend', role: 'break' as const, startBar: 12, bars: 2, energy: 520 },
    { id: 'act3_buildup', role: 'build' as const, startBar: 14, bars: 2, energy: 860 },
    { id: 'act4_climax', role: 'drop' as const, startBar: 16, bars: 6, energy: 1000 },
    { id: 'act5_afterglow', role: 'outro' as const, startBar: 22, bars: 2, energy: 340 },
  ].map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const add = (trackId: string, notes: readonly NoteEvent[]) => {
        if (!notes.length) return;
        const id = `mh4_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks: BAR, notes: [...notes] });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const [cA, cB] = BAR_HARMONY[bar];
      const vIdx = (b % 4) as 0 | 1 | 2 | 3;

      const chordWall = (vel: number, maxDur = 15.6): NoteEvent[] => {
        if (cB && maxDur > 8) {
          return [
            ...cA.midi.map((m) => n16(0, 7.8, m + 12, vel)),
            ...cB.midi.map((m) => n16(8, Math.min(7.8, maxDur - 8), m + 12, vel + 4)),
          ];
        }
        return cA.midi.map((m) => n16(0, maxDur, m + 12, vel));
      };
      const braamSwell = (vel: number, maxDur = 15.2): NoteEvent[] => [
        n16(0, maxDur, cA.bassRoot + 12, vel),
        n16(0, maxDur, cA.bassRoot + 19, Math.round(vel * 0.85)),
      ];

      if (bar < 4) {
        // ACT I: Wide Horizon Intro + Hook Tease on Bar 2..3!
        const drums = buildBaseDrums(bar < 2 ? 'intro_a' : 'intro_b', 0.78 + bar * 0.05);
        add('wall', chordWall(76 + bar * 6, 15.6));
        add('braam', braamSwell(80 + bar * 6, 15.2));
        if (bar === 2) add('lead', [hookNote(0, 2.8, 74, 88, -4), hookNote(3, 2.8, 77, 92, -4), hookNote(6, 9.2, 81, 98, -7)]);
        if (bar === 3) add('lead', [hookNote(0, 5.8, 79, 96, 3), hookNote(6, 5.8, 76, 94, 2), hookNote(12, 3.6, 79, 100, -5)]);
        add('arp', buildPluck(bar, vIdx, 76 + bar * 4));
        add('bass', buildBass(bar, vIdx, 78 + bar * 6));
        add('kick', drums.kick);
        add('brush', drums.brush);
        add('paper', drums.paper);
      } else if (bar < 12) {
        // ACT II (Bars 4..7) & ACT III-A (Bars 8..11): Full Catchy Hook + Driving Syncopated Spine!
        const isWave1 = bar >= 8;
        const spine: RhythmVariant = (['spine_a', 'spine_a1', 'spine_a2', 'spine_a3'] as const)[vIdx];
        const drums = buildBaseDrums(spine, isWave1 ? 1.0 : 0.94);
        add('wall', chordWall(isWave1 ? 104 : 94, 15.6));
        add('braam', braamSwell(isWave1 ? 106 : 96, 15.2));
        add('lead', buildAnthemicHookBar(vIdx, isWave1 ? 'wave1' : 'theme'));
        add('arp', buildPluck(bar, vIdx, isWave1 ? 102 : 94));
        add('bass', buildBass(bar, vIdx, isWave1 ? 114 : 106));
        add('kick', drums.kick);
        add('brush', drums.brush);
        add('paper', drums.paper);
      } else if (bar < 14) {
        // ACT III-B (Bars 12..13): Half-Time Suspension — stripped floating hook echo!
        const drums = buildBaseDrums(bar === 12 ? 'half_b' : 'half_b1', 0.84);
        add('wall', chordWall(88 + (bar - 12) * 8, 15.6));
        add('braam', braamSwell(90, 15.2));
        add(
          'lead',
          bar === 12
            ? [hookNote(0, 5.8, 74, 102, -5), hookNote(6, 9.5, 81, 108, -7)]
            : [hookNote(0, 5.8, 79, 108, 3), hookNote(6, 9.5, 81, 114, -6)],
        );
        add('arp', buildPluck(bar, vIdx, 82));
        add('bass', buildBass(bar, vIdx, 92));
        add('kick', drums.kick);
        add('brush', drums.brush);
        add('paper', drums.paper);
      } else if (bar === 14) {
        // ACT III-C (Bar 14): Driving Buildup Climb!
        const drums = buildBaseDrums('build_a', 1.0);
        add('wall', chordWall(108, 15.6));
        add('braam', braamSwell(112, 15.2));
        add('lead', [hookNote(0, 3.8, 77, 114, -4), hookNote(4, 3.8, 79, 118, -4), hookNote(8, 7.6, 81, 122, -6)]);
        add('arp', buildPluck(bar, 2, 106));
        add('bass', buildBass(bar, 2, 116));
        add('kick', drums.kick);
        add('brush', drums.brush);
        add('paper', drums.paper);
      } else if (bar === 15) {
        // ACT III-D (Bar 15): Tension Roll straight into exact 8-frame vacuum!
        const drums = buildBaseDrums('build_roll', 1.04, 15);
        add('wall', chordWall(116, 15.6));
        add('braam', braamSwell(122, 15.4));
        add('lead', [hookNote(0, 5.8, 81, 122, -4), hookNote(6, 9.4, 84, 126, -7)]); // Soars to C6 right into silence!
        add('arp', buildPluck(bar, 3, 112, 15));
        add('bass', buildBass(bar, 3, 118, 15));
        add('kick', drums.kick);
        add('brush', drums.brush);
        add('paper', drums.paper);
      } else if (bar < 22) {
        // ACT IV (Bars 16..21): COLOSSAL 6-BAR CLIMAX DROP WITH FULL SKY-HIGH HOOK!
        const idx = bar - 16;
        const spine: RhythmVariant = (['spine_a', 'spine_a1', 'spine_a2', 'spine_a3'] as const)[idx % 4];
        const drums = buildBaseDrums(spine, 1.06);
        add('wall', chordWall(118, 15.6));
        add('braam', braamSwell(122, 15.2));
        if (idx < 4) {
          add('lead', buildAnthemicHookBar(idx as 0 | 1 | 2 | 3, 'climax'));
        } else if (idx === 4) {
          // Bar 20: Encore Call A (octave-energized climax reprise!)
          add('lead', buildAnthemicHookBar(0, 'climax'));
        } else {
          // Bar 21: Encore Peak Resolve landing cleanly into Bar 22 Dm9!
          add('lead', [hookNote(0, 2.8, 84, 126, -5), hookNote(3, 2.8, 81, 124, 3), hookNote(6, 5.8, 79, 122, 2), hookNote(12, 3.8, 76, 118, 2)]);
        }
        add('arp', buildPluck(bar, (idx % 4) as 0 | 1 | 2 | 3, 110));
        add('bass', buildBass(bar, (idx % 4) as 0 | 1 | 2 | 3, 120));
        add('kick', drums.kick);
        add('brush', bar === 16 ? drums.brush.filter((n) => n.t >= 4 * SIXTEENTH) : drums.brush);
        add('paper', bar === 16 ? drums.paper.filter((n) => n.t >= 4 * SIXTEENTH) : drums.paper);
      } else if (bar === 22) {
        // ACT V (Bar 22): Glowing final hook echo landing home on D5!
        add('wall', chordWall(86, 15.6));
        add('braam', braamSwell(88, 15.2));
        add('lead', [hookNote(0, 15.2, 74, 98, -4)]);
        add('bass', [bassTone(0, 3.4, 38, 90)]);
        add('kick', [n16(0, 0.9, 36, 104)]);
        add('paper', [n16(0, 0.9, 46, 86)]);
      } else {
        // ACT V (Bar 23): Gentle glowing fade tail to final sample
        add('wall', chordWall(64, 15.2));
        add('arp', [n16(0, 3.0, 74, 62), n16(3, 3.0, 69, 48), n16(6, 3.0, 65, 34), n16(10, 3.0, 62, 22)]);
      }
    }
    return { ...section, order };
  });

  const climaxSample = frameToSample(CLIMAX_FRAME);
  const vacuumStart = climaxSample - VACUUM_FRAMES * SAMPLES_PER_FRAME;
  const pump: ScorePumpSpec[] = [
    { target: 'music', periodTicks: PPQ, depthCdB: -780, curve: 'exp', curvePower: 3, activeRoles: ['drop'] },
    { target: 'music', periodTicks: PPQ, depthCdB: -460, curve: 'exp', curvePower: 2, activeRoles: ['theme', 'build'] },
  ];
  const anchors: PictureAnchor[] = [{ frame: CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 }];
  const salt = 'midnight-horizon-rhythm-hook-take4';

  return {
    schema: 'sakugra.score/1',
    id: `s-rave-midnight-t4-${detHashStringU32(salt, 2085).toString(16).padStart(8, '0')}`,
    seed: 2085,
    salt,
    composerVersion: '0.2.0',
    clock: { sampleRate: SAMPLE_RATE, fps: 60, ppq: PPQ, totalFrames: TOTAL_FRAMES },
    tempo,
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 2, mode: 'dorian' },
    brief: {
      arc: 'Wide synth hook locks to driving rhythm',
      heroes: S_RAVE_HYPERPOP.defaultHeroVaultIds,
      climaxTick: CLIMAX_BAR * BAR,
    },
    sonic: { cartridge: 'S-rave', visual: ['A01', 'D19'] },
    tension: [
      [0, 360],
      [166, 560],
      [333, 840],
      [500, 580],
      [660, 960],
      [667, 1000],
      [916, 940],
      [1000, 180],
    ],
    anchors,
    locks: [],
    takes: [],
    authorship: 'human',
    authorshipNote: 'Midnight Horizon Take 4: Take 3 wide S-rave foundation upgraded with a catchy syncopated 4-bar synthwave hook + hard-hitting 80s gated synthwave drum rhythm overlay.',
    pump,
    song: {
      sections,
      patterns,
      tracks,
      chords,
      cues: [
        { kind: 'riser', endSample: vacuumStart, samples: RISER_SAMPLES },
        { kind: 'vacuum', endSample: climaxSample, frames: VACUUM_FRAMES },
      ],
      automation: [
        { id: 'mh4.wall.width', target: 'wall', param: 'width', points: [[0, 420], [4 * BAR, 760], [12 * BAR, 840], [CLIMAX_BAR * BAR, 1000], [BARS * BAR, 580]] },
        { id: 'mh4.braam.cutoff', target: 'braam', param: 'cutoff', points: [[0, 260], [4 * BAR, 520], [8 * BAR, 760], [12 * BAR, 440], [15 * BAR, 920], [CLIMAX_BAR * BAR, 1000], [BARS * BAR, 320]] },
        { id: 'mh4.lead.vib', target: 'lead', param: 'vibrato', points: [[0, 120], [4 * BAR, 340], [CLIMAX_BAR * BAR, 620], [BARS * BAR, 240]] },
      ],
    },
  };
}

/**
 * Render the hard-hitting 80s synthwave rhythm layer (`gatedCinemaDrumsInstrument`: punchy kick,
 * huge gated-reverb snare on 2 & 4, crisp 16th hi-hat groove with open-hat choke, descending gated
 * tom fills into Bar 8 & Bar 16, and reverse-suck crashes) cleanly gated during the 133 ms vacuum!
 */
function renderRhythmOverlay(totalSamples: number): { l: Float64Array; r: Float64Array } {
  const spq = Math.round(BEAT_SAMPLES);
  const ctx: NoteCtx = {
    sampleRate: 48000,
    keyTonicPc: 2,
    tension: () => 0.85,
    spqAt: () => spq,
    quartersAt: (at: Sample) => at / spq,
  };

  const kickNotes: CompiledNote[] = [];
  const kitNotes: CompiledNote[] = [];
  let seq = 1;
  const hit = (bar: number, step: number, durSteps: number, midi: number, vel: number): CompiledNote => {
    const start = Math.round(bar * BAR_SAMPLES + step * STEP_SAMPLES);
    const end = start + Math.max(1200, Math.round(durSteps * STEP_SAMPLES));
    return { id: `dr_${seq++}`, track: 10, start, end, midiCents: midi * 100, velocity: Math.min(127, Math.round(vel)), seed: 5000 + seq, art: 0 };
  };

  // Crashes right on Wave 1 (Bar 8) and Colossal Climax Drop (Bar 16) + soft Outro land (Bar 22)
  kitNotes.push(hit(8, 0, 8, 49, 114));
  kitNotes.push(hit(16, 0, 8, 49, 124));
  kitNotes.push(hit(22, 0, 8, 49, 88));

  for (let bar = 0; bar < BARS; bar++) {
    if (bar < 2) {
      // Bars 0..1: sparse heartbeat kick + crisp offbeat closed hat waking up
      kickNotes.push(hit(bar, 0, 2, 36, 84), hit(bar, 6, 2, 36, 76), hit(bar, 10, 2, 36, 80));
      for (const s of [2, 6, 10, 14]) kitNotes.push(hit(bar, s, 1, 42, 62));
    } else if (bar < 4) {
      // Bars 2..3: intro groove builds + gentle snare on 4 & 12 + small tom pickup on bar 3
      for (const s of [0, 3, 6, 10]) kickNotes.push(hit(bar, s, 2, 36, 98));
      kitNotes.push(hit(bar, 4, 2, 38, 86), hit(bar, 12, 2, 38, 92));
      for (let s = 0; s < 16; s += 2) kitNotes.push(hit(bar, s, 1, s === 14 ? 46 : 42, s % 4 === 2 ? 78 : 58));
      if (bar === 3) kitNotes.push(hit(bar, 13, 1.5, 45, 92), hit(bar, 14, 1.5, 43, 98), hit(bar, 15, 1.5, 41, 104));
    } else if (bar < 12) {
      // Bars 4..11: FULL KNOCKING 80s SYNTHWAVE GROOVE (0-3-6-10 kick + huge gated snare on 4 & 12 + 16th hats!)
      const isWave1 = bar >= 8;
      const v = isWave1 ? 1.0 : 0.92;
      const kSteps = bar % 4 === 3 ? [0, 3, 6, 10, 14] : bar % 4 === 2 ? [0, 3, 6, 10, 13] : [0, 3, 6, 10];
      for (const s of kSteps) kickNotes.push(hit(bar, s, 2, 36, 118 * v));
      kitNotes.push(hit(bar, 4, 3, 38, 116 * v), hit(bar, 12, 3, 38, 120 * v));
      // Syncopated 16th hat groove with crisp open-hat offbeats (choked cleanly by next closed hat!)
      for (let s = 0; s < 16; s++) {
        if (bar === 7 && s >= 12) break; // make room for tom fill into Wave 1!
        const isOpen = s === 6 || s === 14;
        const hv = isOpen ? 92 : s % 4 === 2 ? 84 : s % 2 === 0 ? 68 : 48;
        kitNotes.push(hit(bar, s, isOpen ? 2 : 0.8, isOpen ? 46 : 42, hv * v));
      }
      if (bar === 7) {
        // Classic 80s gated tom cascade into Wave 1 Drop!
        kitNotes.push(hit(7, 12, 1.5, 47, 110), hit(7, 13, 1.5, 45, 114), hit(7, 14, 1.5, 43, 118), hit(7, 15, 1.5, 41, 122));
      }
    } else if (bar < 14) {
      // Bars 12..13: Dreamy Half-Time Suspension (kick 0, 6, 10 + huge lonely gated snare on beat 3 / step 8!)
      for (const s of [0, 6, 10]) kickNotes.push(hit(bar, s, 2, 36, 98));
      kitNotes.push(hit(bar, 8, 3.5, 38, 112));
      for (let s = 0; s < 16; s += 2) kitNotes.push(hit(bar, s, 1, 42, s % 4 === 2 ? 72 : 52));
    } else if (bar === 14) {
      // Bar 14: Driving 8th-kick buildup!
      for (const s of [0, 2, 4, 6, 8, 10, 12, 14]) kickNotes.push(hit(14, s, 1.5, 36, 110 + s));
      for (const s of [4, 8, 12, 14]) kitNotes.push(hit(14, s, 2, 38, 112 + s));
      for (let s = 0; s < 16; s++) kitNotes.push(hit(14, s, 0.8, 42, 76));
    } else if (bar === 15) {
      // Bar 15: Accelerating snare roll -> descending 80s gated tom cascade straight into 133ms vacuum!
      for (const s of [0, 2, 4, 6]) {
        kickNotes.push(hit(15, s, 1.2, 36, 112));
        kitNotes.push(hit(15, s, 1.2, 38, 108 + s * 2));
      }
      for (const s of [7, 8, 9]) kitNotes.push(hit(15, s, 1.0, 38, 116 + (s - 7) * 3));
      kitNotes.push(hit(15, 10, 1.4, 47, 118), hit(15, 11, 1.4, 45, 120), hit(15, 12, 1.4, 43, 122), hit(15, 13.2, 1.4, 41, 126));
    } else if (bar < 22) {
      // Bars 16..21: COLOSSAL 6-BAR STADIUM SYNTHWAVE DROP RHYTHM!
      const idx = bar - 16;
      const kSteps =
        idx % 4 === 3
          ? [0, 3, 6, 8, 10, 14]
          : idx % 4 === 2
            ? [0, 3, 6, 10, 13, 14]
            : idx % 4 === 1
              ? [0, 3, 6, 10, 14]
              : [0, 3, 6, 10];
      for (const s of kSteps) {
        if (bar === 21 && s >= 12) break;
        kickNotes.push(hit(bar, s, 2, 36, 124));
      }
      kitNotes.push(hit(bar, 4, 3.2, 38, 124));
      if (bar < 21) kitNotes.push(hit(bar, 12, 3.2, 38, 126));
      for (let s = 0; s < 16; s++) {
        if (bar === 21 && s >= 10) break;
        const isOpen = s === 6 || s === 14;
        const hv = isOpen ? 98 : s % 4 === 2 ? 90 : s % 2 === 0 ? 74 : 54;
        kitNotes.push(hit(bar, s, isOpen ? 2 : 0.8, isOpen ? 46 : 42, hv));
      }
      if (bar === 21) {
        // Dramatic descending tom cadence into the Bar 22 afterglow!
        kitNotes.push(hit(21, 10, 1.6, 47, 118), hit(21, 12, 1.6, 45, 120), hit(21, 14, 1.8, 43, 122), hit(21, 15, 1.6, 41, 124));
      }
    } else if (bar === 22) {
      // Final deep kick anchor on Bar 22 beat 1
      kickNotes.push(hit(22, 0, 2.5, 36, 112));
    }
  }

  const outL = new Float64Array(totalSamples);
  const outR = new Float64Array(totalSamples);
  const add = (start: number, vl: Float64Array, vr: Float64Array, g: number) => {
    const n = Math.min(vl.length, vr.length);
    const s0 = start < 0 ? -start : 0;
    const d0 = start < 0 ? 0 : start;
    const len = Math.min(n - s0, totalSamples - d0);
    const climaxStart = frameToSample(CLIMAX_FRAME);
    for (let i = 0; i < len; i++) {
      const idx = d0 + i;
      const dyn = idx >= climaxStart ? 1.15 : 0.78;
      outL[idx] += vl[s0 + i] * g * dyn;
      outR[idx] += vr[s0 + i] * g * dyn;
    }
  };

  for (const kn of kickNotes) {
    const v = gatedCinemaDrumsInstrument.renderNote(kn, { preset: 'miami_noir_kit', gain: 0.85, drive: 0.45 }, ctx);
    add(v.start, v.l, v.r, 0.18);
  }
  const kitVoice = gatedCinemaDrumsInstrument.renderTrack!(
    kitNotes,
    { preset: 'miami_noir_kit', gateBeats: 0.42, reverbMix: 0.68, brightness: 1.15, gain: 0.90 },
    ctx,
  );
  add(kitVoice.start, kitVoice.l, kitVoice.r, 0.34);

  // Cleanly silence the overlay inside the declared 8-frame vacuum (frames 1792..1799) & fade final 0.35s!
  const vStart = frameToSample(CLIMAX_FRAME - VACUUM_FRAMES);
  const vEnd = frameToSample(CLIMAX_FRAME);
  const fadeEdge = 160;
  for (let i = Math.max(0, vStart - fadeEdge); i < Math.min(totalSamples, vEnd); i++) {
    const g = i < vStart ? (vStart - i) / fadeEdge : 0;
    outL[i] *= g;
    outR[i] *= g;
  }
  const tailFade = Math.round(SAMPLE_RATE * 0.35);
  for (let i = totalSamples - tailFade; i < totalSamples; i++) {
    const g = (totalSamples - 1 - i) / tailFade;
    outL[i] *= g;
    outR[i] *= g;
  }
  return { l: outL, r: outR };
}

function main() {
  const outDir = resolve('out/midnight_horizon');
  mkdirSync(outDir, { recursive: true });
  const score = buildScore();
  const errs = validateScore(score);
  if (errs.length) throw new Error(`Invalid Take 4 score: ${errs.join('; ')}`);

  const t0 = performance.now();
  const title = 'MIDNIGHT HORIZON TAKE 4 // RHYTHM + ANTHEMIC HOOK (128 BPM)';
  const base = renderMusicAudio(score, { sightPlateTitle: title });
  const rhythm = renderRhythmOverlay(base.master.l.length);
  const sealed = sealFoleyOverlayMaster(base, {
    foleyLeft: rhythm.l,
    foleyRight: rhythm.r,
    sightPlateTitle: title,
    ceilingLin: 0.891,
  });

  const wavPath = join(outDir, 'midnight_horizon_take4.wav');
  const mp3Path = join(outDir, 'midnight_horizon_take4.mp3');
  const platePath = join(outDir, 'acoustic_sight_plate_take4.png');
  writeFileSync(wavPath, sealed.master.wav24);
  if (sealed.gate.plate) writeFileSync(platePath, sealed.gate.plate.png);

  const ffmpeg = resolveFfmpegPath();
  const enc = spawnSync(ffmpeg, ['-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '320k', mp3Path], { encoding: 'utf8' });
  if (enc.status !== 0) throw new Error(`mp3 encode failed: ${enc.stderr}`);

  console.log(
    `[midnight_horizon_take4] Rendered in ${((performance.now() - t0) / 1000).toFixed(2)}s | ` +
      `Gate9=${sealed.gate.pass} | failures=${sealed.gate.failures.join(', ') || 'none'} | pcmSha=${sealed.master.pcmSha256.slice(0, 16)}`,
  );
  console.log(`  WAV: ${wavPath}`);
  console.log(`  MP3: ${mp3Path}`);
  console.log(`  PLATE: ${platePath}`);
}

main();
