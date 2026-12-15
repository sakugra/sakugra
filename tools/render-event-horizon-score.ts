#!/usr/bin/env node
/**
 * EVENT HORIZON — Hans Zimmer x M83 Epic Cinematic Synthwave Score (45.000s, 128 BPM, 24 bars).
 *
 * Engineered specifically for the 6-shot "Gargantua / Eclipse" multi-shot short film:
 *  - Bars  0.. 3 ( 0.00.. 7.50s) Shot 1 "The Frozen Tide": Intimate quiet Zimmer arpeggio + soft Dm9 swell (ZERO kick!)
 *  - Bars  4.. 7 ( 7.50..15.00s) Shot 2 "Monolith & Gargantua": Gravity sub-drop reveal + half-time huge snare + soaring long M83 melody
 *  - Bars  8..11 (15.00..22.50s) Shot 3 "Flooded Canyon Dive": Full driving 4-on-the-floor rhythm + syncopated bass + Hook A
 *  - Bars 12..15 (22.50..30.00s) Shot 4 "Upward Ocean (Copperplate -> X-Ray)": Goosebump Lydian Major Lift (BbMaj7#11 -> C6/9 -> F/A -> A7sus4) + gravitational riser -> exact 10-frame (166.7 ms) vacuum silence!
 *  - Bars 16..21 (30.00..41.25s) Shot 5 "Beyond the Event Horizon": Titanic sub-drop + crystalline burst + double-octave soaring M83 climax + wide ping-pong counter-melody + drum-cut accents at 33.75s / 35.625s / 37.50s!
 *  - Bars 22..23 (41.25..45.00s) Shot 6 "Horizon Stillness": Radiant warm D(add9) dawn resolution + intimate opening arp echo.
 *
 * 100% Zero-AI deterministic Float64 DSP (`ai_generated_samples: 0`), Gate 9 Tier T + Tier L verified.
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
import { analogDriftLeadInstrument } from '../packages/sfx-foley/src/music/engine/inst/analogDriftLead.ts';
import { gatedCinemaDrumsInstrument } from '../packages/sfx-foley/src/music/engine/inst/gatedCinemaDrums.ts';
import { reeseNeuroBassInstrument } from '../packages/sfx-foley/src/music/engine/inst/reeseNeuroBass.ts';
import { applyPingPongTapeDelay } from '../packages/sfx-foley/src/music/engine/fx/pingPongTapeDelay.ts';
import { applyShimmerFdn } from '../packages/sfx-foley/src/music/engine/fx/shimmerFdn.ts';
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
const VACUUM_FRAMES = 10; // 166.7 ms dramatic breathless vacuum silence
const RISER_SAMPLES = Math.round(1.9 * SAMPLE_RATE);
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 } as const;

const BEAT_SAMPLES = (SAMPLE_RATE * 60) / BPM; // 22,500 samples
const STEP_SAMPLES = BEAT_SAMPLES / 4; // 5,625 samples
const BAR_SAMPLES = BEAT_SAMPLES * 4; // 90,000 samples

interface ChordSpec {
  readonly rootPc: number;
  readonly quality: string;
  readonly midi: readonly number[];
  readonly bassRoot: number;
}

const C_DM9: ChordSpec = { rootPc: 2, quality: 'm9', midi: [50, 57, 60, 64], bassRoot: 38 };
const C_FMAJ7: ChordSpec = { rootPc: 5, quality: 'maj7', midi: [53, 57, 60, 64], bassRoot: 41 };
const C_BBMAJ7: ChordSpec = { rootPc: 10, quality: 'maj7', midi: [46, 53, 57, 62], bassRoot: 34 };
const C_BBLYD: ChordSpec = { rootPc: 10, quality: 'maj7#11', midi: [46, 53, 57, 64], bassRoot: 34 }; // Radiant E4 (#11) Lydian goosebump lift!
const C_C69: ChordSpec = { rootPc: 0, quality: '6/9', midi: [48, 55, 62, 69], bassRoot: 36 }; // Open sky C6/9
const C_CADD9: ChordSpec = { rootPc: 0, quality: 'add9', midi: [48, 55, 60, 62], bassRoot: 36 };
const C_GM9: ChordSpec = { rootPc: 7, quality: 'm9', midi: [43, 50, 53, 57], bassRoot: 43 };
const C_A7S4: ChordSpec = { rootPc: 9, quality: '7sus4', midi: [45, 52, 57, 62], bassRoot: 45 };
const C_DADD9: ChordSpec = { rootPc: 2, quality: 'add9', midi: [50, 57, 62, 66], bassRoot: 38 }; // Radiant Picardy dawn F#4 resolution!

const BAR_HARMONY: readonly (readonly [ChordSpec, ChordSpec?])[] = [
  // Shot 1 (Bars 0..3): Intimate quiet Frozen Tide intro
  [C_DM9], [C_FMAJ7], [C_BBMAJ7], [C_CADD9],
  // Shot 2 (Bars 4..7): Colossal Monolith & Gargantua reveal
  [C_DM9], [C_BBMAJ7], [C_FMAJ7], [C_CADD9, C_A7S4],
  // Shot 3 (Bars 8..11): Flooded Canyon Inception dive
  [C_BBMAJ7], [C_CADD9], [C_DM9], [C_GM9, C_CADD9],
  // Shot 4 (Bars 12..15): Gravity Inversion Lydian Lift -> Vacuum!
  [C_BBLYD], [C_C69], [C_FMAJ7, C_GM9], [C_A7S4],
  // Shot 5 (Bars 16..21): Beyond the Event Horizon 6-Bar Stadium Climax!
  [C_DM9], [C_FMAJ7], [C_BBLYD], [C_C69], [C_BBLYD], [C_CADD9],
  // Shot 6 (Bars 22..23): Radiant Dawn Ocean Resolution!
  [C_DADD9], [C_DADD9],
];

const tracks: readonly Track[] = [
  { id: 'wall', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_supersaw', gainCdB: -110, ostinato: true, unison: { voices: 16, detuneCents: 44, spread: 1 }, ...MOTION },
  { id: 'lead', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_wt_lead', gainCdB: 10, ostinato: true, unison: { voices: 7, detuneCents: 24, spread: 0.94 }, ...MOTION },
  { id: 'braam', role: 'bed', mixRole: 'pad', bus: 'music', instrument: 'bespoke.braam_unison', gainCdB: -520, ostinato: true, ...MOTION },
  { id: 'arp', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.rave_arp_pluck', gainCdB: -50, ostinato: true, unison: { voices: 4, detuneCents: 18, spread: 1 }, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: -550, ostinato: true, ...MOTION },
  { id: 'kick', role: 'perc', mixRole: 'kick', bus: 'drums', instrument: 'audio.foley.landing_thump', drumKey: 36, gainCdB: -580, ...MOTION },
  { id: 'brush', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.brush_swatter', drumKey: 42, gainCdB: 200, ...MOTION },
  { id: 'paper', role: 'perc', mixRole: 'hats', bus: 'drums', instrument: 'audio.foley.paper_crumple', drumKey: 46, gainCdB: 210, ...MOTION },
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

/** Expressive MPE gliding cinematic lead note (lush portamento scoop + wavetable swell). */
function soarNote(step: number, dur: number, midi: number, vel: number, bendStart = -6): NoteEvent {
  return n16(step, dur, midi, vel, {
    pitchBend:
      dur >= 4
        ? [{ t: 0, v: bendStart }, { t: 0.24, v: 0 }, { t: 0.88, v: 0 }, { t: 1.0, v: bendStart < 0 ? 2 : 0 }]
        : [{ t: 0, v: Math.round(bendStart * 0.5) }, { t: 0.35, v: 0 }],
    timbre:
      dur >= 4
        ? [{ t: 0, v: 0.20 }, { t: 0.42, v: 0.82 }, { t: 0.92, v: 0.96 }]
        : [{ t: 0, v: 0.45 }, { t: 0.80, v: 0.82 }],
  });
}

/** Intimate Zimmer-style pulsing 8th-note crystalline arpeggio (Bars 0..3 & Outro). */
function buildIntimateArp(bar: number, vel: number): NoteEvent[] {
  const [cA] = BAR_HARMONY[bar];
  const m = cA.midi;
  // Classic Interstellar/Cornfield Chase ascending-descending 8th motif
  const seq = [m[0] + 12, m[2] + 12, m[1] + 12, m[3] + 12, m[0] + 12, m[2] + 12, m[3] + 12, m[1] + 12];
  return seq.map((midi, i) => n16(i * 2, 1.9, midi, vel + (i % 4 === 0 ? 8 : -4)));
}

/** Driving 16th-note syncopated synthwave counter-melody arp for Acts II-IV. */
function buildDrivingArp(bar: number, vel: number, highSparkle = false): NoteEvent[] {
  const [cA, cB] = BAR_HARMONY[bar];
  const out: NoteEvent[] = [];
  const octShift = highSparkle ? 24 : 12;
  const steps = highSparkle ? [0, 2, 3, 6, 8, 10, 11, 14] : [0, 3, 6, 8, 10, 12, 14];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const ch = cB && s >= 8 ? cB : cA;
    const midi = ch.midi[i % ch.midi.length] + octShift;
    out.push(n16(s, 1.75, Math.min(86, midi), vel + (s % 4 === 0 ? 7 : -3)));
  }
  return out;
}

/** Rolling analog synthwave bassline. */
function buildBass(bar: number, mode: 'intro' | 'monolith' | 'drive' | 'lift' | 'climax', vel: number): NoteEvent[] {
  const [cA, cB] = BAR_HARMONY[bar];
  const rA = cA.bassRoot;
  const rB = cB ? cB.bassRoot : rA;
  if (mode === 'intro') {
    return bar >= 2 ? [bassTone(0, 3.5, rA, vel), bassTone(8, 3.5, rA, Math.round(vel * 0.85))] : [];
  }
  if (mode === 'monolith') {
    return [
      bassTone(0, 3.4, rA, vel),
      bassTone(4, 2.5, rA + 12, vel - 12),
      bassTone(6, 1.8, rA, vel - 4),
      bassTone(8, 3.4, rB, vel + 2),
      bassTone(12, 2.5, rB + 7, vel - 8),
      bassTone(14, 1.8, rB, vel - 2),
    ];
  }
  if (mode === 'lift') {
    return [bassTone(0, 3.5, rA, vel), bassTone(6, 3.0, rA + 12, vel - 8), bassTone(8, 3.5, rB, vel + 4)];
  }
  // Driving 16th syncopated spine (`0, 3, 6, 10`) with octave bounce!
  const steps = [0, 2, 3, 6, 8, 10, 12, 14];
  return steps.map((s) => {
    const root = s >= 8 ? rB : rA;
    const oct = s === 2 || s === 10 || s === 14 ? 12 : 0;
    return bassTone(s, 1.6, root + oct, vel + (s === 0 || s === 8 ? 6 : -4));
  });
}

function buildCorePerc(mode: 'none' | 'half' | 'drive' | 'roll' | 'climax'): {
  readonly kick: NoteEvent[];
  readonly brush: NoteEvent[];
  readonly paper: NoteEvent[];
} {
  if (mode === 'none') return { kick: [], brush: [], paper: [] };
  if (mode === 'half') {
    return {
      kick: [n16(0, 0.9, 36, 98), n16(14, 0.8, 36, 76)],
      brush: [n16(4, 0.6, 42, 62), n16(12, 0.6, 42, 68)],
      paper: [n16(8, 0.9, 46, 86)],
    };
  }
  if (mode === 'roll') {
    return {
      kick: [0, 4, 8, 10, 12, 13, 14].map((s, i) => n16(s, 0.7, 36, 96 + i * 4)),
      brush: [0, 2, 4, 6, 8, 10, 12, 14].map((s) => n16(s, 0.5, 42, 92)),
      paper: [4, 8, 12, 14].map((s) => n16(s, 0.7, 46, 106)),
    };
  }
  const boost = mode === 'climax' ? 1.08 : 1.0;
  return {
    kick: [0, 4, 8, 12].map((s) => n16(s, 0.9, 36, Math.round(108 * boost))),
    brush: [2, 6, 10, 14].map((s) => n16(s, 0.6, 42, Math.round(88 * boost))),
    paper: [4, 12].map((s) => n16(s, 0.8, 46, Math.round(102 * boost))),
  };
}

function buildEventHorizonScore(): Score {
  const tempo: readonly TempoSeg[] = [{ tick: 0, sample: 0, spq: reduceSpq(SAMPLE_RATE * 60, BPM) }];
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
    { id: 'shot1_frozen_tide', role: 'intro' as const, startBar: 0, bars: 4, energy: 360 },
    { id: 'shot2_monolith_gargantua', role: 'theme' as const, startBar: 4, bars: 4, energy: 700 },
    { id: 'shot3_flooded_canyon', role: 'theme' as const, startBar: 8, bars: 4, energy: 830 },
    { id: 'shot4_upward_ocean_lift', role: 'break' as const, startBar: 12, bars: 2, energy: 580 },
    { id: 'shot4_event_buildup', role: 'build' as const, startBar: 14, bars: 2, energy: 900 },
    { id: 'shot5_accretion_climax', role: 'drop' as const, startBar: 16, bars: 6, energy: 1000 },
    { id: 'shot6_dawn_stillness', role: 'outro' as const, startBar: 22, bars: 2, energy: 300 },
  ].map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const add = (trackId: string, notes: readonly NoteEvent[]) => {
        if (!notes.length) return;
        const id = `eh_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks: BAR, notes: [...notes] });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const [cA, cB] = BAR_HARMONY[bar];

      const chordWall = (vel: number, maxDur = 15.6, highFifth = false): NoteEvent[] => {
        const makeChord = (ch: ChordSpec, start: number, dur: number, v: number): NoteEvent[] => {
          const base = ch.midi.map((m) => n16(start, dur, m + 12, v));
          if (highFifth) {
            // Soaring M83 upper-octave choir fifths in the Stadium Climax!
            base.push(n16(start, dur, ch.midi[1] + 24, Math.round(v * 0.78)));
          }
          return base;
        };
        if (cB && maxDur > 8) {
          return [...makeChord(cA, 0, 7.8, vel), ...makeChord(cB, 8, Math.min(7.8, maxDur - 8), vel + 4)];
        }
        return makeChord(cA, 0, maxDur, vel);
      };

      const braamSwell = (vel: number, maxDur = 15.2): NoteEvent[] => [
        n16(0, maxDur, cA.bassRoot + 12, vel),
        n16(0, maxDur, cA.bassRoot + 19, Math.round(vel * 0.85)),
      ];

      if (bar < 4) {
        // SHOT 1 (Bars 0..3): Intimate quiet Zimmer Frozen Tide — ZERO drums! Pure emotion & space!
        add('arp', buildIntimateArp(bar, 82 + bar * 7));
        add('wall', chordWall(60 + bar * 9, 15.6));
        if (bar >= 2) add('braam', braamSwell(72 + (bar - 2) * 14, 15.2));
        add('bass', buildBass(bar, 'intro', 76 + bar * 6));
      } else if (bar < 8) {
        // SHOT 2 (Bars 4..7): Colossal Monolith & Gargantua — monumental half-time & long soaring M83 melody!
        const p = buildCorePerc('half');
        add('wall', chordWall(90 + (bar - 4) * 4, 15.6));
        add('braam', braamSwell(96 + (bar - 4) * 4, 15.2));
        add('arp', buildIntimateArp(bar, 86));
        add('bass', buildBass(bar, 'monolith', 102));
        // Long dramatic stretched M83 emotional melody over Dm9 -> BbMaj7 -> Fmaj7 -> C/A7sus4
        if (bar === 4) add('lead', [soarNote(0, 9.5, 69, 98, -5), soarNote(10, 5.6, 72, 102, -4)]); // A4 -> C5
        if (bar === 5) add('lead', [soarNote(0, 11.5, 74, 106, -5), soarNote(12, 3.6, 72, 100, 3)]); // D5 -> C5
        if (bar === 6) add('lead', [soarNote(0, 9.5, 69, 104, 3), soarNote(10, 5.6, 67, 98, 2)]); // A4 -> G4
        if (bar === 7) add('lead', [soarNote(0, 7.6, 69, 104, -4), soarNote(8, 7.6, 76, 110, -7)]); // A4 -> E5 lift!
        add('kick', p.kick);
        add('brush', p.brush);
        add('paper', p.paper);
      } else if (bar < 12) {
        // SHOT 3 (Bars 8..11): Flooded Canyon Inception Dive — full driving synthwave groove + soaring Hook A!
        const p = buildCorePerc('drive');
        add('wall', chordWall(104, 15.6));
        add('braam', braamSwell(106, 15.2));
        add('arp', buildDrivingArp(bar, 96));
        add('bass', buildBass(bar, 'drive', 112));
        if (bar === 8) add('lead', [soarNote(0, 2.8, 74, 110, -4), soarNote(3, 2.8, 77, 114, -4), soarNote(6, 9.5, 81, 118, -7)]);
        if (bar === 9) add('lead', [soarNote(0, 5.8, 79, 114, 3), soarNote(6, 5.8, 76, 112, 2), soarNote(12, 3.6, 79, 116, -5)]);
        if (bar === 10) add('lead', [soarNote(0, 2.8, 74, 112, -4), soarNote(3, 2.8, 77, 116, -4), soarNote(6, 5.8, 81, 120, -6), soarNote(12, 3.6, 84, 122, -5)]);
        if (bar === 11) add('lead', [soarNote(0, 5.8, 81, 118, 3), soarNote(6, 5.8, 79, 114, 2), soarNote(12, 3.6, 76, 110, 2)]);
        add('kick', p.kick);
        add('brush', p.brush);
        add('paper', p.paper);
      } else if (bar < 14) {
        // SHOT 4A (Bars 12..13): Gravity Inversion — GOOSEBUMP LYDIAN LIFT (BbMaj7#11 -> C6/9) in Copperplate Print!
        const p = buildCorePerc('half');
        add('wall', chordWall(94 + (bar - 12) * 8, 15.6, true));
        add('braam', braamSwell(92, 15.2));
        add('arp', buildIntimateArp(bar, 92));
        add('bass', buildBass(bar, 'lift', 96));
        if (bar === 12) add('lead', [soarNote(0, 7.6, 76, 108, -6), soarNote(8, 7.6, 81, 114, -7)]); // Radiant E5 (#11!) -> A5!
        if (bar === 13) add('lead', [soarNote(0, 7.6, 79, 112, 3), soarNote(8, 7.6, 83, 118, -6)]); // G5 -> B5 lifting!
        add('kick', p.kick);
        add('brush', p.brush);
        add('paper', p.paper);
      } else if (bar < 16) {
        // SHOT 4B (Bars 14..15): Accelerating Buildup Climb -> Exact 10-frame Vacuum Silence!
        const isLast = bar === 15;
        const p = buildCorePerc(isLast ? 'roll' : 'drive');
        add('wall', chordWall(isLast ? 116 : 108, isLast ? 14.2 : 15.6, true));
        add('braam', braamSwell(isLast ? 120 : 112, isLast ? 14.0 : 15.2));
        add('arp', buildDrivingArp(bar, isLast ? 108 : 102, true));
        add('bass', buildBass(bar, 'drive', isLast ? 116 : 112));
        if (bar === 14) add('lead', [soarNote(0, 3.8, 77, 114, -4), soarNote(4, 3.8, 79, 118, -4), soarNote(8, 7.6, 81, 122, -6)]);
        if (bar === 15) add('lead', [soarNote(0, 5.8, 81, 122, -4), soarNote(6, 8.2, 84, 126, -7)]); // Cuts cleanly right into 167ms vacuum!
        add('kick', p.kick);
        add('brush', p.brush);
        add('paper', p.paper);
      } else if (bar < 22) {
        // SHOT 5 (Bars 16..21): COLOSSAL 6-BAR STADIUM CLIMAX — Double-Octave Soaring M83 Hook + High Counter-Arp!
        const p = buildCorePerc('climax');
        add('wall', chordWall(120, 15.6, true));
        add('braam', braamSwell(124, 15.2));
        add('arp', buildDrivingArp(bar, 108, true)); // Sparkling upper stereo counter-melody arp!
        add('bass', buildBass(bar, 'climax', 120));
        // Double-octave soaring goosebump stadium anthem!
        const dbl = (step: number, dur: number, midi: number, vel: number, bend = -5): NoteEvent[] => [
          soarNote(step, dur, midi, vel, bend),
          soarNote(step, dur, midi - 12, Math.round(vel * 0.84), bend),
        ];
        const idx = bar - 16;
        if (idx === 0) add('lead', [...dbl(0, 5.8, 81, 124, -6), ...dbl(6, 5.8, 84, 126, -5), ...dbl(12, 3.6, 86, 126, -4)]); // A5 -> C6 -> D6!
        if (idx === 1) add('lead', [...dbl(0, 7.6, 84, 125, 3), ...dbl(8, 7.6, 81, 122, 3)]); // C6 -> A5!
        if (idx === 2) add('lead', [...dbl(0, 5.8, 76, 122, -5), ...dbl(6, 5.8, 81, 126, -7), ...dbl(12, 3.6, 84, 126, -5)]); // Radiant E5 (#11) -> A5 -> C6!
        if (idx === 3) add('lead', [...dbl(0, 7.6, 86, 126, -6), ...dbl(8, 7.6, 83, 124, 3)]); // Sky-high D6 -> B5!
        if (idx === 4) add('lead', [...dbl(0, 5.8, 81, 126, -5), ...dbl(6, 5.8, 84, 126, -5), ...dbl(12, 3.6, 86, 126, -6)]); // Encore peak!
        if (idx === 5) add('lead', [...dbl(0, 5.8, 84, 124, 3), ...dbl(6, 5.8, 81, 120, 2), ...dbl(12, 3.6, 79, 116, 2)]); // Lands gracefully into dawn D(add9)!
        add('kick', p.kick);
        add('brush', bar === 16 ? p.brush.filter((n) => n.t >= 4 * SIXTEENTH) : p.brush);
        add('paper', bar === 16 ? p.paper.filter((n) => n.t >= 4 * SIXTEENTH) : p.paper);
      } else if (bar === 22) {
        // SHOT 6 (Bar 22): Radiant Picardy D(add9) Dawn Resolution!
        add('wall', chordWall(84, 15.6));
        add('braam', braamSwell(84, 15.2));
        add('lead', [soarNote(0, 15.2, 78, 98, -4)]); // Radiant warm F#5 resolving home!
        add('arp', buildIntimateArp(bar, 72));
        add('bass', [bassTone(0, 3.5, 38, 86)]);
      } else {
        // SHOT 6 (Bar 23): Gentle crystalline ocean stillness fade
        add('wall', chordWall(58, 15.2));
        add('arp', [n16(0, 3.2, 74, 58), n16(3, 3.2, 69, 44), n16(6, 3.2, 66, 32), n16(10, 3.2, 62, 20)]);
      }
    }
    return { ...section, order };
  });

  const climaxSample = frameToSample(CLIMAX_FRAME);
  const vacuumStart = climaxSample - VACUUM_FRAMES * SAMPLES_PER_FRAME;
  const pump: ScorePumpSpec[] = [
    { target: 'music', periodTicks: PPQ, depthCdB: -740, curve: 'exp', curvePower: 3, activeRoles: ['drop'] },
    { target: 'music', periodTicks: PPQ, depthCdB: -420, curve: 'exp', curvePower: 2, activeRoles: ['theme', 'build'] },
  ];
  const anchors: PictureAnchor[] = [{ frame: CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 }];
  const salt = 'event-horizon-zimmer-m83-v1';

  return {
    schema: 'sakugra.score/1',
    id: `s-rave-event-horizon-${detHashStringU32(salt, 2099).toString(16).padStart(8, '0')}`,
    seed: 2099,
    salt,
    composerVersion: '0.3.0',
    clock: { sampleRate: SAMPLE_RATE, fps: 60, ppq: PPQ, totalFrames: TOTAL_FRAMES },
    tempo,
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 2, mode: 'dorian' },
    brief: {
      arc: 'Intimate ocean swells into cosmic eclipse climax',
      heroes: S_RAVE_HYPERPOP.defaultHeroVaultIds,
      climaxTick: CLIMAX_BAR * BAR,
    },
    sonic: { cartridge: 'S-rave', visual: ['A01', 'D19'] },
    tension: [
      [0, 260],
      [166, 680],
      [333, 820],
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
    authorshipNote: 'Event Horizon: Hans Zimmer x M83 cinematic synthwave with quiet Frozen Tide intro, Lydian harmonic lift, double-octave stadium climax, and cinema SFX locked to 6 shot cuts.',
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
        { id: 'eh.wall.width', target: 'wall', param: 'width', points: [[0, 320], [4 * BAR, 760], [12 * BAR, 880], [CLIMAX_BAR * BAR, 1000], [BARS * BAR, 540]] },
        { id: 'eh.braam.cutoff', target: 'braam', param: 'cutoff', points: [[0, 180], [4 * BAR, 560], [8 * BAR, 780], [12 * BAR, 480], [15 * BAR, 920], [CLIMAX_BAR * BAR, 1000], [BARS * BAR, 280]] },
        { id: 'eh.bass.cutoff', target: 'bass', param: 'cutoff', points: [[0, 260], [4 * BAR, 580], [8 * BAR, 760], [12 * BAR, 520], [CLIMAX_BAR * BAR, 960], [BARS * BAR, 300]] },
        { id: 'eh.lead.vib', target: 'lead', param: 'vibrato', points: [[0, 100], [4 * BAR, 340], [12 * BAR, 460], [CLIMAX_BAR * BAR, 640], [BARS * BAR, 220]] },
      ],
    },
  };
}

/**
 * Deterministic Float64 DSP Cinema SFX + Gated Cinema Drums overlay locked to all 6 shot cuts:
 *  - Gravity sub-drops at 7.50s (Shot 2 Monolith), 15.00s (Shot 3 Dive), 30.00s (Shot 5 Event Horizon!)
 *  - Filtered ocean-air & gravitational risers into 7.50s, 15.00s, and 29.83s vacuum!
 *  - Crystalline band-limited shatter burst (< 7 kHz, zero harshness) on 30.00s climax & 22.50s gravity flip!
 *  - Drum-cut sub-whoosh impacts at 33.75s, 35.625s, and 37.50s matching Shot 5's hard cinema edits!
 */
function buildCinemaDrumsAndSfxOverlay(totalSamples: number): { readonly l: Float64Array; readonly r: Float64Array } {
  const outL = new Float64Array(totalSamples);
  const outR = new Float64Array(totalSamples);
  const spq = Math.round(BEAT_SAMPLES);
  const ctx: NoteCtx = {
    sampleRate: SAMPLE_RATE,
    keyTonicPc: 2,
    tension: (at) => Math.min(1, Math.max(0.25, at / totalSamples)),
    modAt: () => 0.72,
    spqAt: () => spq,
    quartersAt: (at) => at / spq,
  };

  const add = (start: number, vl: Float64Array, vr: Float64Array, gain: number): void => {
    const n = Math.min(vl.length, vr.length);
    const s0 = start < 0 ? -start : 0;
    const d0 = start < 0 ? 0 : start;
    const len = Math.min(n - s0, totalSamples - d0);
    for (let i = 0; i < len; i++) {
      outL[d0 + i] += vl[s0 + i] * gain;
      outR[d0 + i] += vr[s0 + i] * gain;
    }
  };

  // Deterministic pseudo-random white noise generator
  let rng = 0x51a7c9e3;
  const nextNoise = (): number => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return (rng / 0xffffffff) * 2 - 1;
  };

  // 1) Cinematic Gravity Sub-Drop (smooth exponential sine pitch sweep 98 Hz -> 34 Hz + subtle warm punch)
  const addGravitySubDrop = (atSec: number, durSec: number, amp: number, fStart = 98, fEnd = 34): void => {
    const start = Math.round(atSec * SAMPLE_RATE);
    const len = Math.round(durSec * SAMPLE_RATE);
    let phase = 0;
    for (let i = 0; i < len && start + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const u = i / len;
      const freq = fEnd + (fStart - fEnd) * Math.exp(-t * 4.8);
      phase += (2 * Math.PI * freq) / SAMPLE_RATE;
      const env = Math.min(1, i / 120) * Math.pow(1 - u, 1.85);
      const s = Math.tanh(Math.sin(phase) * 1.45) * env * amp;
      outL[start + i] += s;
      outR[start + i] += s;
    }
  };

  // 2) Sweeping Stereo Air / Gravitational Breath Riser (low-pass filtered stereo noise sweeping upward, cutting cleanly at end!)
  const addAirRiser = (startSec: number, endSec: number, amp: number): void => {
    const s0 = Math.round(startSec * SAMPLE_RATE);
    const s1 = Math.round(endSec * SAMPLE_RATE);
    const len = Math.max(1, s1 - s0);
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < len && s0 + i < totalSamples; i++) {
      const u = i / len;
      const cutHz = 180 + Math.pow(u, 2.4) * 3400;
      const alpha = 1 - Math.exp((-2 * Math.PI * cutHz) / SAMPLE_RATE);
      lpL += alpha * (nextNoise() - lpL);
      lpR += alpha * (nextNoise() - lpR);
      const env = Math.pow(u, 2.2) * (i > len - 96 ? (len - i) / 96 : 1);
      outL[s0 + i] += lpL * env * amp;
      outR[s0 + i] += lpR * env * amp;
    }
  };

  // 3) Warm Band-Limited Crystalline Impact Burst (< 4.8 kHz, wide stereo shimmer, ZERO harsh ringing!)
  const addCrystallineBurst = (atSec: number, amp: number): void => {
    const start = Math.round(atSec * SAMPLE_RATE);
    const len = Math.round(1.15 * SAMPLE_RATE);
    const freqs = [587.33, 880.0, 1174.66, 1318.51, 1760.0]; // D5, A5, D6, E6, A6 warm Lydian sparkle
    for (let k = 0; k < freqs.length; k++) {
      const f = freqs[k];
      const pan = (k / (freqs.length - 1)) * 2 - 1;
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);
      const decay = 3.2 + k * 1.1;
      const delay = k * 340;
      for (let i = 0; i < len - delay && start + delay + i < totalSamples; i++) {
        const t = i / SAMPLE_RATE;
        const env = Math.min(1, i / 180) * Math.exp(-t * decay);
        const s = Math.sin(2 * Math.PI * f * t) * env * amp * (0.28 / (1 + k * 0.25));
        outL[start + delay + i] += s * gL;
        outR[start + delay + i] += s * gR;
      }
    }
  };

  // Place cinema SFX locked to the EXACT 6-shot storyboard transitions (headroom-clean so master LUFS stays punchy!)
  addAirRiser(5.9, 7.49, 0.14); // Shot 1 -> Shot 2 swell
  addGravitySubDrop(7.50, 1.35, 0.15, 92, 34); // Shot 2 Monolith & Black Hole reveal!
  addAirRiser(13.6, 14.99, 0.16); // Shot 2 -> Shot 3 dive swell
  addGravitySubDrop(15.00, 1.15, 0.15, 102, 36); // Shot 3 Flooded Canyon drop!
  addCrystallineBurst(22.50, 0.13); // Shot 4 Gravity Flip crystalline shimmer!
  addAirRiser(27.9, 29.825, 0.22); // Gravitational pitch-riser cutting dead into 167ms vacuum!
  addGravitySubDrop(30.00, 1.65, 0.18, 112, 33); // Shot 5 TITANIC EVENT HORIZON DROP!
  addCrystallineBurst(30.00, 0.16); // Event Horizon crystalline accretion burst!
  // Shot 5 hard cinema cut micro-impacts (33.75s Orbital Pull-Back, 35.625s Macro Prism, 37.50s Breakthrough!)
  addGravitySubDrop(33.75, 0.65, 0.13, 86, 38);
  addCrystallineBurst(35.625, 0.13);
  addGravitySubDrop(37.50, 0.85, 0.15, 96, 36);

  // 4) Gated Cinema Drums (enters at Bar 4 Shot 2 — Bars 0..3 stay 100% drumless intimate Zimmer!)
  const kickNotes: CompiledNote[] = [];
  const kitNotes: CompiledNote[] = [];
  let seq = 1;
  const makeNote = (bar: number, step: number, durSteps: number, midi: number, vel: number): CompiledNote => {
    const start = Math.round(bar * BAR_SAMPLES + step * STEP_SAMPLES);
    const end = start + Math.max(1200, Math.round(durSteps * STEP_SAMPLES));
    return { id: `eh_dr_${seq++}`, track: 10, start, end, midiCents: midi * 100, velocity: Math.min(127, Math.round(vel)), seed: 7000 + seq, art: 0 };
  };

  for (let bar = 4; bar < 22; bar++) {
    const isMonolith = bar < 8;
    const isCanyon = bar >= 8 && bar < 12;
    const isLift = bar >= 12 && bar < 14;
    const isBuild = bar >= 14 && bar < 16;
    const isClimax = bar >= 16;
    const scale = isClimax ? 1.0 : isCanyon ? 0.88 : isBuild ? 0.94 : 0.80;

    if (isMonolith) {
      kickNotes.push(makeNote(bar, 0, 2, 36, 110 * scale));
      kitNotes.push(makeNote(bar, 8, 4, 38, 114 * scale));
      if (bar === 7) {
        kitNotes.push(makeNote(bar, 10, 2, 48, 108), makeNote(bar, 12, 2, 45, 114), makeNote(bar, 14, 2, 41, 120), makeNote(bar, 15, 2, 41, 122));
      }
      continue;
    }

    if (isLift) {
      kickNotes.push(makeNote(bar, 0, 2, 36, 92));
      kitNotes.push(makeNote(bar, 8, 4, 38, 106));
      continue;
    }

    if (isBuild) {
      if (bar === 14) {
        for (const s of [0, 4, 8, 12]) kickNotes.push(makeNote(bar, s, 2, 36, 110));
        for (const s of [4, 12]) kitNotes.push(makeNote(bar, s, 3, 38, 112));
      } else {
        for (const s of [0, 4, 8, 10, 12, 13, 14]) kitNotes.push(makeNote(bar, s, 2, 38, Math.min(127, 102 + s * 2)));
        kitNotes.push(makeNote(bar, 12, 2, 48, 114), makeNote(bar, 13, 2, 45, 118), makeNote(bar, 14, 2, 41, 124));
      }
      continue;
    }

    if (bar === 8 || bar === 16) kitNotes.push(makeNote(bar, 0, 8, 49, isClimax ? 124 : 114));
    if (bar === 18 || bar === 20) kitNotes.push(makeNote(bar, 0, 6, 49, 116));
    for (const s of [0, 4, 8, 12]) kickNotes.push(makeNote(bar, s, 2, 36, (isClimax ? 124 : 112) * scale));
    for (const s of [4, 12]) kitNotes.push(makeNote(bar, s, 4, 38, (isClimax ? 126 : 114) * scale));
    for (let s = 0; s < 16; s += 2) {
      const open = s === 2 || s === 10;
      kitNotes.push(makeNote(bar, s, open ? 2 : 1, open ? 46 : 42, (open ? 94 : 72) * scale));
    }
    if (bar === 11 || bar === 17 || bar === 19 || bar === 21) {
      kitNotes.push(makeNote(bar, 12, 2, 48, 114), makeNote(bar, 14, 2, 45, 118), makeNote(bar, 15, 2, 41, 122));
    }
  }
  kitNotes.push(makeNote(22, 0, 8, 49, 86));

  for (const kn of kickNotes) {
    const v = gatedCinemaDrumsInstrument.renderNote(kn, { preset: 'miami_noir_kit', gain: 0.85, drive: 0.45 }, ctx);
    add(v.start, v.l, v.r, 0.12);
  }
  const kitVoice = gatedCinemaDrumsInstrument.renderTrack!(
    kitNotes,
    { preset: 'miami_noir_kit', gateBeats: 0.42, reverbMix: 0.68, brightness: 1.15, gain: 0.90 },
    ctx,
  );
  add(kitVoice.start, kitVoice.l, kitVoice.r, 0.26);

  // 5) INTERSTELLAR HOROLOGICAL TICKING CLOCK PULSE (Shots 1 & 2: 0.00s..15.00s, building suspense!)
  // Crisp, warm woody band-limited micro-ticks panned softly L/R on every 8th beat!
  for (let bar = 0; bar < 8; bar++) {
    const barGain = bar < 4 ? 0.055 + bar * 0.012 : 0.075;
    for (let step = 0; step < 16; step += 2) {
      const start = Math.round(bar * BAR_SAMPLES + step * STEP_SAMPLES);
      const isStrong = step % 4 === 0;
      const pan = step % 4 === 0 ? -0.35 : 0.35;
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);
      const f1 = isStrong ? 1950 : 2450;
      const f2 = isStrong ? 3450 : 4100;
      const len = Math.round(0.032 * SAMPLE_RATE);
      for (let i = 0; i < len && start + i < totalSamples; i++) {
        const t = i / SAMPLE_RATE;
        const env = Math.min(1, i / 12) * Math.exp(-t * 145);
        const s = (Math.sin(2 * Math.PI * f1 * t) * 0.65 + Math.sin(2 * Math.PI * f2 * t) * 0.35) * env * barGain * (isStrong ? 1.15 : 0.72);
        outL[start + i] += s * gL;
        outR[start + i] += s * gR;
      }
    }
  }

  // 6) LUSH VANGELIS / CS-80 ANALOG BRASS MOTIF + PING-PONG TAPE DELAY + WARM CATHEDRAL SHIMMER!
  // Brings aching human warmth, wide cinematic space, and an unforgettable M83 x Interstellar theme!
  const brassL = new Float64Array(totalSamples);
  const brassR = new Float64Array(totalSamples);
  let bSeq = 1;
  const addBrass = (bar: number, step: number, durSteps: number, midi: number, vel: number, gain: number) => {
    const start = Math.round(bar * BAR_SAMPLES + step * STEP_SAMPLES);
    const end = start + Math.round(durSteps * STEP_SAMPLES);
    const note: CompiledNote = {
      id: `eh_cs80_${bSeq++}`,
      track: 11,
      start,
      end,
      midiCents: midi * 100,
      velocity: Math.min(127, Math.round(vel)),
      seed: 8100 + bSeq,
      art: 0,
    };
    const v = analogDriftLeadInstrument.renderNote(
      note,
      {
        preset: 'vangelis_brass_lead',
        cutoffHz: bar >= 16 ? 2550 : bar >= 12 ? 2100 : 1650,
        filterEnvHz: bar >= 16 ? 2900 : 1850,
        resonance: 0.24,
        driftCents: 7.5,
        spread: 0.94,
        gain: 0.85,
      },
      ctx,
    );
    const n = Math.min(v.l.length, v.r.length);
    for (let i = 0; i < n && v.start + i < totalSamples; i++) {
      brassL[v.start + i] += v.l[i] * gain;
      brassR[v.start + i] += v.r[i] * gain;
    }
  };

  // Shot 1 (Bars 2..3): Whispered lonely CS-80 horn motif rising out of the ocean!
  addBrass(2, 0, 10, 69, 86, 0.14); // A4
  addBrass(2, 10, 6, 74, 90, 0.15); // D5
  addBrass(3, 0, 8, 76, 94, 0.16); // E5
  addBrass(3, 8, 8, 72, 92, 0.15); // C5

  // Shot 2 (Bars 4..7): Colossal Monolith & Gargantua weeping anthem!
  addBrass(4, 0, 10, 69, 102, 0.19); // A4
  addBrass(4, 10, 6, 72, 104, 0.19); // C5
  addBrass(5, 0, 12, 74, 108, 0.20); // D5
  addBrass(5, 12, 4, 72, 102, 0.19); // C5
  addBrass(6, 0, 10, 69, 106, 0.19); // A4
  addBrass(6, 10, 6, 67, 100, 0.18); // G4
  addBrass(7, 0, 8, 69, 106, 0.20); // A4
  addBrass(7, 8, 8, 76, 114, 0.22); // Soaring E5 into Canyon Dive!

  // Shot 4 (Bars 12..15): Radiant Lydian Uplift in Copperplate Print!
  addBrass(12, 0, 8, 76, 112, 0.21); // Luminous E5 (#11!)
  addBrass(12, 8, 8, 81, 118, 0.22); // A5
  addBrass(13, 0, 8, 79, 114, 0.21); // G5
  addBrass(13, 8, 8, 83, 120, 0.22); // B5!
  addBrass(14, 0, 8, 77, 116, 0.21); // F5
  addBrass(14, 8, 8, 81, 120, 0.22); // A5
  addBrass(15, 0, 13.5, 84, 124, 0.23); // C6 soaring straight into the 167ms vacuum!

  // Shot 5 (Bars 16..21): Full IMAX Stadium CS-80 Brass Choir!
  addBrass(16, 0, 6, 81, 124, 0.22);
  addBrass(16, 6, 6, 84, 126, 0.23);
  addBrass(16, 12, 4, 86, 126, 0.23);
  addBrass(17, 0, 8, 84, 124, 0.22);
  addBrass(17, 8, 8, 81, 120, 0.21);
  addBrass(18, 0, 6, 76, 122, 0.22);
  addBrass(18, 6, 6, 81, 126, 0.23);
  addBrass(18, 12, 4, 84, 126, 0.23);
  addBrass(19, 0, 8, 86, 126, 0.23);
  addBrass(19, 8, 8, 83, 124, 0.22);
  addBrass(20, 0, 6, 81, 124, 0.22);
  addBrass(20, 6, 6, 84, 126, 0.23);
  addBrass(20, 12, 4, 86, 126, 0.23);
  addBrass(21, 0, 8, 84, 122, 0.21);
  addBrass(21, 8, 8, 79, 116, 0.20);
  // Shot 6 (Bar 22): Warm Picardy Dawn F#5 resolution!
  addBrass(22, 0, 15, 78, 102, 0.17);

  // Dotted-8th stereo tape delay on CS-80 brass (creates lush wide cinema echoes!)
  applyPingPongTapeDelay(brassL, brassR, {
    delayBeats: 0.75,
    bpm: BPM,
    feedback: 0.36,
    lpfHz: 4600,
    hpfHz: 320,
    wowDepthMs: 0.45,
    duckAmount: 0.25,
    wet: 0.42,
    dry: 0.88,
  });

  // Warm velvety Cathedral Shimmer FDN reverb tail (filtered < 5.5 kHz so zero harshness!)
  const shimL = Float64Array.from(brassL);
  const shimR = Float64Array.from(brassR);
  applyShimmerFdn(shimL, shimR, {
    rt60Sec: 3.3,
    shimmerMix: 0.24,
    shimmerSemitones: 12,
    damping: 0.46,
    width: 1.0,
    hpfHz: 320,
    wet: 1.0,
    dry: 0.0,
  });
  // Gentle 1-pole velvet low-pass at 5.2 kHz on shimmer tail for pure floating space warmth
  const aVelvet = 1 - Math.exp((-2 * Math.PI * 5200) / SAMPLE_RATE);
  let vL = 0;
  let vR = 0;
  for (let i = 0; i < totalSamples; i++) {
    vL += aVelvet * (shimL[i] - vL);
    vR += aVelvet * (shimR[i] - vR);
    outL[i] += brassL[i] * 0.85 + vL * 0.42;
    outR[i] += brassR[i] * 0.85 + vR * 0.42;
  }

  // 7) ORGANIC SWEEPING ANALOG REESE SUB-GROWL (Shots 2, 3, 5 — living IMAX chest texture!)
  const reeseBars = [
    { bar: 4, midi: 38, gain: 0.09 },
    { bar: 5, midi: 34, gain: 0.09 },
    { bar: 8, midi: 34, gain: 0.10 },
    { bar: 10, midi: 38, gain: 0.10 },
    { bar: 16, midi: 38, gain: 0.12 },
    { bar: 18, midi: 34, gain: 0.12 },
    { bar: 20, midi: 34, gain: 0.12 },
  ];
  for (let idx = 0; idx < reeseBars.length; idx++) {
    const rb = reeseBars[idx];
    const start = Math.round(rb.bar * BAR_SAMPLES);
    const end = start + Math.round(1.9 * BAR_SAMPLES);
    const note: CompiledNote = {
      id: `eh_reese_${idx}`,
      track: 12,
      start,
      end,
      midiCents: rb.midi * 100,
      velocity: 112,
      seed: 9100 + idx,
      art: 0,
    };
    const v = reeseNeuroBassInstrument.renderNote(
      note,
      { preset: 'refraction_reese', subMix: 0.45, detuneCents: 22, notchHz: 460, drive: 1.5, gain: 0.72 },
      ctx,
    );
    add(v.start, v.l, v.r, rb.gain);
  }

  // Soft-saturate overlay transient spikes cleanly at +-0.30 so master true-peak trim stays near 1.0!
  for (let i = 0; i < totalSamples; i++) {
    outL[i] = 0.30 * Math.tanh(outL[i] / 0.30);
    outR[i] = 0.30 * Math.tanh(outR[i] / 0.30);
  }

  // Enforce dead-silent 10-frame (166.7 ms) vacuum canyon on the overlay right before 30.000s + clean tail fade!
  const climaxSample = frameToSample(CLIMAX_FRAME);
  const vacStart = climaxSample - VACUUM_FRAMES * SAMPLES_PER_FRAME;
  const fadeEdge = 160;
  for (let i = Math.max(0, vacStart - fadeEdge); i < Math.min(totalSamples, climaxSample); i++) {
    const g = i < vacStart ? (vacStart - i) / fadeEdge : 0;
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
  const outDir = resolve('out/event_horizon');
  mkdirSync(outDir, { recursive: true });
  const score = buildEventHorizonScore();
  const errs = validateScore(score);
  if (errs.length) throw new Error(`Invalid Event Horizon score: ${errs.join('; ')}`);

  const t0 = performance.now();
  const title = 'EVENT HORIZON // ZIMMER x M83 EPIC SYNTHWAVE (128 BPM)';
  console.log('[event_horizon] 1/2 Rendering Hans Zimmer x M83 score + Cinema SFX/Drums overlay...');
  const base = renderMusicAudio(score, { sightPlateTitle: title });
  const overlay = buildCinemaDrumsAndSfxOverlay(base.master.l.length);
  const sealed = sealFoleyOverlayMaster(base, {
    foleyLeft: overlay.l,
    foleyRight: overlay.r,
    sightPlateTitle: title,
    ceilingLin: 0.891,
  });

  const wavPath = join(outDir, 'event_horizon_score.wav');
  const mp3Path = join(outDir, 'event_horizon_score.mp3');
  const sightPath = join(outDir, 'acoustic_sight_plate.png');
  writeFileSync(wavPath, sealed.master.wav24);
  if (sealed.gate.plate) writeFileSync(sightPath, sealed.gate.plate.png);

  const ffmpeg = resolveFfmpegPath();
  spawnSync(ffmpeg, ['-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '320k', mp3Path], { stdio: 'ignore' });

  const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
  console.log(
    `[event_horizon] Rendered in ${elapsed}s | Gate9=${sealed.gate.pass} | ` +
      `failures=${sealed.gate.failures.join(', ') || 'none'} | pcmSha=${sealed.master.pcmSha256.slice(0, 16)}`,
  );
  console.log(`  WAV: ${wavPath}`);
  console.log(`  MP3: ${mp3Path}`);
  console.log(`  PLATE: ${sightPath}`);
}

main();
