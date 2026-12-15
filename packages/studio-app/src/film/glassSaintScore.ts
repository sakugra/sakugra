/**
 * GLASS SAINT score: 138 BPM F# minor S-rave hand-authored through the stock `sakugra.score/1` contract
 * (F#m -> D -> A -> E, one bar per chord, two-bar hook). No new renderer, patch or DSP: every voice is a
 * vaulted S-rave patch / wavetable, every cue is the shared hero-chain impact (`sub_drop_85_30`).
 *
 * Clock: 0.0-4.2 s glass arp + hats, 4.2-4.4 s vacuum, drop lands exactly on 4.4 s (frame 264),
 * kick out + stone-chamber tail from bar 8. The intro runs 10 beats in 4.4 s (136.4 BPM, a 1.2% breath
 * before the vacuum) and every bar after the drop is a true 138.000 BPM.
 */
import {
  PPQ, SAMPLE_RATE, detHashStringU32, frameToSample, tickToSample, validateScore,
  type ChordEvent, type MeterSeg, type NoteEvent, type Pattern, type PictureAnchor, type Score,
  type ScorePumpSpec, type TempoSeg, type Track,
} from '@sakugra/contracts';
import { reduceSpq } from '../music/syncSolve.ts';
import { S_A1_CHROME_HALO } from '../music/cartridges/chromeHalo.ts';
import { S_RAVE_HYPERPOP } from '../music/cartridges/raveHyperpop.ts';

export const GLASS_SAINT_BPM = 138;
export const GLASS_SAINT_FRAMES = 900;
export const GLASS_SAINT_DROP_FRAME = 264; // 4.4 s
export const GLASS_SAINT_VACUUM_FRAMES = 11; // 183 ms, ends on the drop

const SIXTEENTH = PPQ / 4;
const BAR = PPQ * 4;
const DROP_TICK = 10 * PPQ; // intro = 2 bars 4/4 + 1 bar 2/4
const DROP_BAR = 3;
const LIFT_STEP = 11;
/** The glass arp starts barely there and swells into the vacuum (global 16th index 0..~40). */
const INTRO_VEL = (step: number) => Math.round(Math.min(112, 10 + 102 * (step / 40) ** 1.7));
const WALL_VEL = [54, 60, 90, 118, 100];
const LAST_BAR = 9; // the 3/32 closing bar
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 };

// F#m -> D -> A -> E, bar 8 resolves to a pedal F#m for the stone-chamber tail.
const PROG: readonly (readonly [rootPc: number, midi: readonly number[], quality: string])[] = [
  [6, [54, 57, 61], 'min'], [2, [50, 54, 57], 'maj'], [9, [57, 61, 64], 'maj'], [4, [52, 56, 59], 'maj'],
];
const chordForBar = (bar: number) => PROG[bar < 3 ? bar : bar >= 8 ? 0 : (bar - DROP_BAR) % 4];

const barTicks = (bar: number) => bar === 2 ? BAR / 2 : bar === LAST_BAR ? PPQ * 3 / 8 : BAR;
const barStart = (bar: number) => { let t = 0; for (let b = 0; b < bar; b++) t += barTicks(b); return t; };

/**
 * S-rave kit on the stock Atelier Kit v2 voices (the comfortV2 rig S-rave renders through). The `kick` track id binds
 * the kit's synthesized kick patch (vault `landing_thump` only supplies the beater click). The `drum_synth` track id
 * binds the kit's GM-keyed patch, so each note's key picks the voice: 39 clap, 42 closed hat. No paper or brush foley.
 */
const GM = { kick: 36, clap: 39, hat: 42 } as const;
const percussion = [
  { trackId: 'kick', vaultId: 'audio.foley.landing_thump', mixRole: 'kick', drumKey: GM.kick, gainCdB: -200 },
  { trackId: 'drum_synth', vaultId: 'audio.foley.landing_thump', mixRole: 'hats', drumKey: GM.clap, gainCdB: 150 },
] as const;

const tracks: readonly Track[] = [
  { id: 'wall', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_supersaw', gainCdB: -760, unison: { voices: 16, detuneCents: 44, spread: 1 }, ...MOTION },
  { id: 'lead', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.rave_wt_lead', gainCdB: -330, unison: { voices: 7, detuneCents: 24, spread: 1 }, ...MOTION },
  { id: 'glass_arp', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.wavetable_synth', gainCdB: 260, ostinato: true, ...MOTION },
  { id: 'arp', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.rave_arp_pluck', gainCdB: -700, ostinato: true, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: -1300, ostinato: true, ...MOTION },
  ...percussion.map((lane): Track => ({
    id: lane.trackId, role: 'perc', mixRole: lane.mixRole, instrument: lane.vaultId, bus: 'drums',
    drumKey: lane.drumKey, gainCdB: lane.gainCdB, ...MOTION,
  })),
];

const tone = (step: number, steps: number, chordTone: number, octave: number, v: number): NoteEvent => ({
  t: step * SIXTEENTH, d: steps * SIXTEENTH, p: { chordTone, octave }, v,
});

/** Two-bar hook: bar A climbs 5-3-5-root'-5, bar B answers one chord-tone lower. */
const HOOK: readonly (readonly (readonly [step: number, len: number, tone: number, vel: number])[])[] = [
  [[0, 4, 2, 112], [4, 2, 1, 96], [6, 2, 2, 100], [8, 6, 3, 118], [14, 2, 2, 92]],
  [[0, 4, 1, 108], [4, 2, 0, 94], [6, 2, 1, 98], [8, 6, 2, 116], [14, 2, 1, 90]],
];

export function buildGlassSaintScore(): Score {
  const total = frameToSample(GLASS_SAINT_FRAMES);
  const introSpq: readonly [number, number] = [frameToSample(GLASS_SAINT_DROP_FRAME) / (DROP_TICK / PPQ), 1];
  const dropSpq = reduceSpq(SAMPLE_RATE * 60, GLASS_SAINT_BPM);
  const tempo: TempoSeg[] = [
    { tick: 0, sample: 0, spq: introSpq },
    { tick: DROP_TICK, sample: frameToSample(GLASS_SAINT_DROP_FRAME), spq: dropSpq },
  ];
  const lastTick = barStart(LAST_BAR);
  const lastSample = tickToSample(tempo[1], lastTick);
  tempo.push({ tick: lastTick, sample: lastSample, spq: reduceSpq((total - lastSample) * PPQ, barTicks(LAST_BAR)) });
  const meter: MeterSeg[] = [
    { tick: 0, num: 4, den: 4 }, { tick: barStart(2), num: 2, den: 4 },
    { tick: DROP_TICK, num: 4, den: 4 }, { tick: lastTick, num: 3, den: 32 },
  ];

  const chords: ChordEvent[] = Array.from({ length: LAST_BAR + 1 }, (_, bar) => {
    const [rootPc, midi, quality] = chordForBar(bar);
    return { tick: barStart(bar), durationTicks: barTicks(bar), rootPc, quality, midi };
  });

  const patterns: Pattern[] = [];
  const sections = [
    { id: 'intro', role: 'intro' as const, startBar: 0, bars: 3, energy: 240 },
    { id: 'drop', role: 'drop' as const, startBar: DROP_BAR, bars: 5, energy: 1000 },
    { id: 'tail', role: 'outro' as const, startBar: 8, bars: 2, energy: 320 },
  ].map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const len = barTicks(bar);
      const rel = bar - DROP_BAR; // bars since the drop
      const add = (trackId: string, source: readonly NoteEvent[]) => {
        const notes = source.filter((n) => n.t < len).map((n) => ({ ...n, d: Math.min(n.d, len - n.t) }));
        if (!notes.length) return;
        const id = `gs_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks: len, notes });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const dropped = section.role === 'drop';
      const intro = section.role === 'intro';
      const tail = section.role === 'outro';

      if (intro) {
        // fragile shimmering 16th glass arp that climbs 3 bars
        const steps = len / SIXTEENTH;
        add('glass_arp', Array.from({ length: steps }, (_, s) => [5, 6].map((oct) =>
          tone(s, 0.8, [2, 3, 1, 3][s % 4] + (s >= steps / 2 ? 1 : 0), oct, INTRO_VEL((bar === 0 ? 0 : bar === 1 ? 16 : 32) + s)))).flat());
        add('drum_synth', Array.from({ length: steps / 2 }, (_, s) => ({
          t: s * 2 * SIXTEENTH + SIXTEENTH, d: SIXTEENTH, p: { midi: GM.hat }, v: Math.round(INTRO_VEL((bar === 0 ? 0 : bar === 1 ? 16 : 32) + s) * 0.7) + (s % 2) * 10,
        })));
      }
      if (dropped || tail) {
        add('wall', [0, 1, 2].map((ct) => tone(0, len / SIXTEENTH, ct, 5, dropped ? WALL_VEL[rel] : 58)));
        add('bass', Array.from({ length: Math.floor(len / PPQ) }, (_, beat) => ({
          t: beat * PPQ + PPQ / 2, d: PPQ / 2 - 32, p: { midi: 18 + ((chords[bar].rootPc - 18 + 36) % 12) + 12 },
          v: dropped ? 104 : 70,
        })));
      }
      if (dropped) {
        const lift = rel >= 3 ? 12 : 0; // lead hook jumps an octave from the third drop bar
        add('lead', HOOK[rel % 2].map(([step, d, ct, v]) => ({ ...tone(step, d, ct, 5 + lift / 12, v),
          ...(step === 8 ? { pitchBend: [{ t: 0, v: -24 }, { t: 0.25, v: 0 }], timbre: [{ t: 0, v: 0 }, { t: 0.7, v: 0.7 }] } : {}) })));
        // counter-arp: base octave, lifts an octave at 9.07 s (bar 5, step 11 = the 60% climax)
        add('arp', Array.from({ length: 16 }, (_, s) => tone(s, 0.65, 3 - (s % 4) + (s >= 8 ? 1 : 0), 6, s % 4 === 0 ? 100 : 78))
          .filter((n) => rel > 2 || (rel === 2 && n.t >= LIFT_STEP * SIXTEENTH)));
        add('kick', [0, 4, 8, 12].map((s) => ({ t: s * SIXTEENTH, d: SIXTEENTH, p: { midi: GM.kick }, v: s === 0 ? 127 : 120 })));
        add('drum_synth', [
          ...[4, 12].map((s) => ({ t: s * SIXTEENTH, d: SIXTEENTH, p: { midi: GM.clap }, v: rel === 0 ? 100 : 116 })),
          ...(rel > 0 ? [2, 6, 10, 14].map((s) => ({ t: s * SIXTEENTH, d: SIXTEENTH, p: { midi: GM.hat }, v: 82 })) : []),
        ].sort((a, b) => a.t - b.t));
      }
      if (tail && bar === 8) {
        // the kick drops out after its second beat; the chamber rings the rest
        add('kick', [0, 4].map((s) => ({ t: s * SIXTEENTH, d: SIXTEENTH, p: { midi: GM.kick }, v: 124 - s * 3 })));
        add('lead', [tone(0, 12, 2, 5, 96)]);
      }
    }
    return { ...section, order };
  });

  const vacuumStart = frameToSample(GLASS_SAINT_DROP_FRAME - GLASS_SAINT_VACUUM_FRAMES);
  const chain = S_A1_CHROME_HALO.heroChain;
  const pump: ScorePumpSpec[] = [{
    target: 'music', periodTicks: PPQ, depthCdB: -900, curve: 'exp', curvePower: 3, activeRoles: ['drop'],
  }];
  const anchors: PictureAnchor[] = [
    { frame: GLASS_SAINT_DROP_FRAME, kind: 'hitstop', want: 'impact', weight: 100 },
  ];
  const salt = 'glass-saint';
  return {
    schema: 'sakugra.score/1',
    id: `s-rave-glass-saint-${detHashStringU32(salt, 138).toString(16).padStart(8, '0')}`,
    seed: 138, salt, composerVersion: '0.2.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: GLASS_SAINT_FRAMES },
    tempo, meter, key: { tonicPc: 6, mode: 'aeolian' },
    brief: { arc: 'Glass saint shatters into light', heroes: S_RAVE_HYPERPOP.defaultHeroVaultIds, climaxTick: barStart(5) + LIFT_STEP * SIXTEENTH },
    sonic: { cartridge: 'S-rave', visual: ['F32', 'F33'] },
    tension: [[0, 180], [150, 420], [290, 880], [293, 1000], [900, 700], [1000, 160]],
    anchors, locks: [], takes: [], authorship: 'human',
    authorshipNote: 'Hand-authored F#m-D-A-E hook for the GLASS SAINT short on stock S-rave voices.',
    pump,
    song: {
      sections, patterns, tracks, chords,
      cues: [
        { kind: 'riser', endSample: vacuumStart, samples: Math.min(chain.riserSamples, vacuumStart) },
        { kind: 'vacuum', endSample: frameToSample(GLASS_SAINT_DROP_FRAME), frames: GLASS_SAINT_VACUUM_FRAMES },
        { kind: 'impact', atSample: frameToSample(GLASS_SAINT_DROP_FRAME), layers: chain.impactLayers,
          bloomSamples: chain.bloomSamples, preDelaySamples: chain.preDelaySamples,
          communicates: 'the glass holds its breath, then breaks into light' },
      ],
      automation: [
        { id: 'rave.width', target: 'wall', param: 'width', points: [[0, 180], [DROP_TICK, 1000], [lastTick, 380]] },
        { id: 'rave.vibrato', target: 'lead', param: 'vibrato', points: [[0, 120], [DROP_TICK, 870], [lastTick, 340]] },
      ],
    },
  };
}

export function assertGlassSaintScore(score = buildGlassSaintScore()): Score {
  const errors = validateScore(score);
  if (errors.length) throw new Error(`GLASS SAINT score invalid: ${errors.join('; ')}`);
  return score;
}
