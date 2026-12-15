/**
 * BICYCLE FREEHUB RATCHET score (Wave 2B): 120 BPM D dorian, 10 bars of 4/4 = 20.000 s = 1,200 frames @ 60 fps.
 * Arc: 'Coasting buzz slows into locked steel beat'. Bar 0 leaves the real-speed 256 Hz buzz alone over a sparse low
 * pulse, bar 1 brings warm bass + pulse as the buzz separates into clicks, bars 2-5 groove on 8ths over the 1/64
 * pawl clicks, and the S2 hero chain lands the Torque Lock at frame 750 (12.5 s, bar 6 beat 2, 62.5%):
 * 0.9 s riser -> 8-frame vacuum (frames 742..749) -> 4-layer hit -> stereo stone-chamber bloom. Bars 7-9 release and settle.
 *
 * The continuous Buzz-to-Beat impulse train (Wave 1B DSP) is overlaid on the mastered bus and re-audited through Gate 9.
 */
import {
  PPQ, SAMPLES_PER_FRAME, SAMPLE_RATE, detHashStringU32, frameToSample, validateScore,
  type ChordEvent, type NoteEvent, type Pattern, type PictureAnchor, type Score, type ScorePumpSpec, type TempoSeg, type Track,
} from '@sakugra/contracts';
import { p6, renderPitchToBeatImpulseTrain } from '@sakugra/asset-vault';
import { reduceSpq } from '../music/syncSolve.ts';
import { S_A1_CHROME_HALO } from '../music/cartridges/chromeHalo.ts';
import { renderMusicAudio, sealFoleyOverlayMaster, type RenderMusicAudioResult } from '../music/renderMusicAudio.ts';

const { FREEHUB_CLICK_FRAMES, FREEHUB_IMPULSE_EVENTS, FREEHUB_TIMELINE } = p6;
export const FREEHUB_AUDIO ={ music: 'music', ratchet: 'ratchet', lock: 'lock' } as const;
export const FREEHUB_SCORE_BPM = 120;
export const FREEHUB_SCORE_FRAMES = FREEHUB_TIMELINE.durationFrames;
export const FREEHUB_CLIMAX_FRAME = FREEHUB_TIMELINE.climaxLockStartFrame; // 750 = 12.5 s
export const FREEHUB_VACUUM_FRAMES = FREEHUB_TIMELINE.vacuumEndFrame - FREEHUB_TIMELINE.vacuumStartFrame + 1; // 8
export const FREEHUB_RISER_SAMPLES = 43_200; // 0.9 s

const BAR = PPQ * 4;
const SIXTEENTH = PPQ / 4;
const BARS = 10;
const CLIMAX_TICK = 6 * BAR + PPQ; // bar 6, beat 2
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 };
const TITLE = 'BICYCLE FREEHUB 256 HZ';

// D dorian: Dm | G | Dm | C, bars 8-9 settle on a Dm pedal.
const PROG: readonly (readonly [rootPc: number, midi: readonly number[], quality: string])[] = [
  [2, [50, 53, 57], 'min'], [7, [55, 59, 62], 'maj'], [2, [50, 53, 57], 'min'], [0, [48, 52, 55], 'maj'],
];
const chordForBar = (bar: number) => PROG[bar >= 8 ? 0 : bar % 4];

const tracks: readonly Track[] = [
  { id: 'pulse', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.unison_pulse', gainCdB: -1400, unison: { voices: 5, detuneCents: 14, spread: 1 }, ...MOTION },
  { id: 'bell', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.glass_bell', gainCdB: 200, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: 0, ostinato: true, ...MOTION },
  { id: 'kick', role: 'perc', mixRole: 'kick', bus: 'drums', instrument: 'audio.foley.landing_thump', drumKey: 36, gainCdB: -300, ...MOTION },
];

const note = (step: number, steps: number, chordTone: number, octave: number, v: number): NoteEvent => ({
  t: step * SIXTEENTH, d: steps * SIXTEENTH, p: { chordTone, octave }, v,
});
const bassNote = (step: number, midi: number, v: number, steps = 2): NoteEvent => ({
  t: step * SIXTEENTH, d: steps * SIXTEENTH - 48, p: { midi }, v, // < 400 ms: S3 bed law
});

// Continuous 8th-note bass groove (steps in 16ths): root with octave pops, no gaps for dead-air/dropout lints.
const GROOVE = [0, 2, 4, 6, 8, 10, 12, 14] as const;

export function buildFreehubBeatScore(): Score {
  const tempo: TempoSeg[] = [{ tick: 0, sample: 0, spq: reduceSpq(SAMPLE_RATE * 60, FREEHUB_SCORE_BPM) }];
  const chords: ChordEvent[] = Array.from({ length: BARS }, (_, bar) => {
    const [rootPc, midi, quality] = chordForBar(bar);
    return { tick: bar * BAR, durationTicks: BAR, rootPc, quality, midi };
  });

  const patterns: Pattern[] = [];
  const sections = [
    { id: 'buzz', role: 'intro' as const, startBar: 0, bars: 2, energy: 350 },
    { id: 'groove', role: 'build' as const, startBar: 2, bars: 4, energy: 700 },
    { id: 'lock', role: 'drop' as const, startBar: 6, bars: 1, energy: 1000 },
    { id: 'settle', role: 'outro' as const, startBar: 7, bars: 3, energy: 280 },
  ].map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const add = (trackId: string, notes: readonly NoteEvent[]) => {
        if (!notes.length) return;
        const id = `fh_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks: BAR, notes: [...notes] });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const rootMidi = 36 + chordForBar(bar)[0];

      if (bar === 0) {
        // real-speed buzz dominates: soft low quarter pulse only
        add('bass', [0, 4, 8, 12].map((s, i) => bassNote(s, rootMidi, 58 - i * 4, 3)));
      } else if (bar === 1) {
        // slowdown: warm bass + quarter pulse enter as the buzz separates
        add('bass', [0, 4, 8, 12].map((s, i) => bassNote(s, rootMidi + (i === 3 ? 12 : 0), 70 + i * 6, 3)));
        add('pulse', [8, 12].map((s, i) => note(s, 2, i, 4, 66 + i * 8)));
      } else if (bar < 6) {
        add('bass', GROOVE.map((s, i) => bassNote(s, rootMidi + (i % 4 === 3 ? 12 : 0), 108 - (i % 2) * 10)));
        // hook dances on the 4-clicks/sec pawl groove: bright 8th stabs + bell answer
        add('pulse', [0, 4, 8, 12].map((s, i) => note(s + (i % 2) * 2, 2, [0, 2, 1, 2][i], 4, 92 - bar * 2)));
        add('bell', [note(2, 2, 2, 6, 70 + bar * 4), note(6, 2, 1, 6, 64 + bar * 4), note(10, 2, 2, 6, 76 + bar * 4), note(14, 2, 0, 6, 68 + bar * 4)]);
        add('kick', [0, 8].map((s) => ({ t: s * SIXTEENTH, d: SIXTEENTH, p: { midi: 36 }, v: 108 })));
      } else if (bar === 6) {
        // stops dead at beat 2: the vacuum + hit own 12.5 s onward and the bloom rings alone
        add('bass', [0, 2, 4, 6].map((s) => bassNote(s, rootMidi + (s === 6 ? 12 : 0), 104 - (s % 4) * 6)));
        add('kick', [{ t: 0, d: SIXTEENTH, p: { midi: 36 }, v: 124 }]);
        add('bell', [note(0, 4, 2, 6, 96)]);
      } else {
        // crisp rhythmic release thinning to a clean final bar
        const beats = bar === 7 ? [2, 3] : bar === 8 ? [0, 2] : [0];
        add('bass', beats.map((beat) => ({ t: beat * PPQ, d: PPQ / 2 - 48, p: { midi: 26 }, v: 84 - (bar - 7) * 14 })));
        add('bell', beats.map((beat) => note(beat * 4, 2, [2, 1, 2, 0][beat], 6, 100 - (bar - 7) * 16 - beat * 3)));
        if (bar === 7) add('kick', [{ t: 2 * PPQ, d: SIXTEENTH, p: { midi: 36 }, v: 96 }]);
      }
    }
    return { ...section, order };
  });

  const chain = S_A1_CHROME_HALO.heroChain;
  const climaxSample = frameToSample(FREEHUB_CLIMAX_FRAME);
  const vacuumStart = frameToSample(FREEHUB_CLIMAX_FRAME - FREEHUB_VACUUM_FRAMES);
  const pump: ScorePumpSpec[] = [{
    target: 'music', periodTicks: PPQ, depthCdB: -500, curve: 'exp', curvePower: 3, activeRoles: ['build'],
  }];
  const anchors: PictureAnchor[] = [{ frame: FREEHUB_CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 }];
  const salt = 'freehub-beat';
  return {
    schema: 'sakugra.score/1',
    id: `s-a1-freehub-beat-${detHashStringU32(salt, 256).toString(16).padStart(8, '0')}`,
    seed: 256, salt, composerVersion: '0.2.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: FREEHUB_SCORE_FRAMES },
    tempo, meter: [{ tick: 0, num: 4, den: 4 }], key: { tonicPc: 2, mode: 'dorian' },
    brief: { arc: 'Coasting buzz slows into locked steel beat', heroes: S_A1_CHROME_HALO.defaultHeroVaultIds, climaxTick: CLIMAX_TICK },
    sonic: { cartridge: 'S-A1', visual: ['A01'] },
    tension: [[0, 350], [100, 300], [200, 550], [600, 780], [625, 1000], [700, 480], [1000, 100]],
    anchors, locks: [], takes: [], authorship: 'human',
    authorshipNote: 'Hand-authored D dorian buzz-to-beat score for the bicycle freehub ratchet on stock S-A1 voices.',
    pump,
    song: {
      sections, patterns, tracks, chords,
      cues: [
        { kind: 'riser', endSample: vacuumStart, samples: FREEHUB_RISER_SAMPLES },
        { kind: 'vacuum', endSample: climaxSample, frames: FREEHUB_VACUUM_FRAMES },
        { kind: 'impact', atSample: climaxSample,
          layers: [
            'audio.foley.landing_thump', 'music.patches.glass_bell', 'music.props.steel_bar', 'audio.impacts.sub_drop_85_30',
          ],
          bloomSamples: chain.bloomSamples, preDelaySamples: chain.preDelaySamples,
          communicates: 'the pawls bite: coasting buzz locks into one steel beat' },
      ],
      automation: [],
    },
  };
}

export function assertFreehubBeatScore(score = buildFreehubBeatScore()): Score {
  const errors = validateScore(score);
  if (errors.length) throw new Error(`FREEHUB BEAT score invalid: ${errors.join('; ')}`);
  return score;
}

const SPF = SAMPLES_PER_FRAME;
const normalise = (v: Float64Array): Float64Array => {
  const top = Math.max(1e-12, ...v);
  return Float64Array.from(v, (x) => Math.min(1, x / top));
};

function frameRms(l: Float64Array, r: Float64Array): Float64Array {
  const out = new Float64Array(FREEHUB_SCORE_FRAMES);
  for (let f = 0; f < FREEHUB_SCORE_FRAMES; f++) {
    let acc = 0;
    for (let i = f * SPF; i < (f + 1) * SPF; i++) acc += ((l[i] + r[i]) * 0.5) ** 2;
    out[f] = Math.sqrt(acc / SPF);
  }
  return out;
}

/** Continuous Buzz-to-Beat track on the 960,000-sample timeline; frames 742..749 are exact dead air for Gate L4. */
function renderBuzz() {
  return renderPitchToBeatImpulseTrain(FREEHUB_IMPULSE_EVENTS, FREEHUB_SCORE_FRAMES * SPF, {
    sr: SAMPLE_RATE,
    vacuumRanges: [[frameToSample(FREEHUB_TIMELINE.vacuumStartFrame), frameToSample(FREEHUB_TIMELINE.vacuumEndFrame + 1)]],
  });
}

const BUZZ_GAIN = 0.2;
const CEILING_LIN = 0.891; // -1.0 dBFS sample ceiling before the gate's true-peak read

/** Per-frame envelopes: music-bus RMS, ratchet clicks (5-frame flare) + buzz RMS, and the lock hit (frame 750, 8-frame decay). */
export function freehubBeatEnvelopes(buses: RenderMusicAudioResult['buses'], buzz = renderBuzz()) {
  const flare = (frames: readonly number[], len: number) => {
    const out = new Float64Array(FREEHUB_SCORE_FRAMES);
    for (const c of frames) {
      for (let k = 0; k < len && c + k < FREEHUB_SCORE_FRAMES; k++) out[c + k] = Math.max(out[c + k], 1 - k / len);
    }
    return out;
  };
  const lock = flare([FREEHUB_CLIMAX_FRAME], 8);
  return {
    [FREEHUB_AUDIO.music]: { frameRms: normalise(frameRms(buses.music.l, buses.music.r)) },
    [FREEHUB_AUDIO.ratchet]: { frameTransient: flare(FREEHUB_CLICK_FRAMES, 5), frameRms: normalise(frameRms(buzz.l, buzz.r)) },
    [FREEHUB_AUDIO.lock]: { frameTransient: lock, frameRms: Float64Array.from(lock) },
  };
}

export function renderFreehubBeatAudio() {
  const base = renderMusicAudio(assertFreehubBeatScore(), { sightPlateTitle: TITLE });
  const buzz = renderBuzz();
  const n = base.master.l.length;
  const foleyLeft = new Float64Array(n);
  const foleyRight = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    foleyLeft[i] = buzz.l[i] * BUZZ_GAIN;
    foleyRight[i] = buzz.r[i] * BUZZ_GAIN;
  }
  const result = sealFoleyOverlayMaster(base, { foleyLeft, foleyRight, sightPlateTitle: TITLE, ceilingLin: CEILING_LIN });
  return { result, envelopes: freehubBeatEnvelopes(result.buses, buzz) };
}
