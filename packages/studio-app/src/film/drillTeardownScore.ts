/**
 * CORDLESS DRILL TEARDOWN score (Wave 2B): 120 BPM D dorian, 10 bars of 4/4 = 20.000 s = 1,200 frames @ 60 fps.
 * Arc: 'Roaring torque slows into precision click'. Bars 0-1 run 16th bass + unison pulse (the roar), bars 2-5 thin to
 * 8ths then quarters (the gearbox winding down), bars 7-9 are single glass-bell clicks over a sub pedal.
 * The S2 hero chain lands on the clutch-slip climax at frame 750 (12.5 s, bar 6 beat 2, 62.5%): 0.9 s riser ->
 * 8-frame vacuum (frames 742..749) -> 4-layer crispy hit -> stereo stone-chamber bloom.
 *
 * Only stock `sakugra.score/1` + vaulted voices. The Wave 1B mechanical foley (motor sweep, clutch ratchet, chuck
 * jaws) is overlaid on the mastered bus and re-audited through Gate 9.
 */
import {
  PPQ, SAMPLES_PER_FRAME, SAMPLE_RATE, detHashStringU32, frameToSample, validateScore,
  type ChordEvent, type NoteEvent, type Pattern, type PictureAnchor, type Score, type ScorePumpSpec, type TempoSeg, type Track,
} from '@sakugra/contracts';
import {
  p6, renderChuckJawRatchet, renderClutchRatchetClick, renderContinuousMotorSweep,
} from '@sakugra/asset-vault';
import { reduceSpq } from '../music/syncSolve.ts';
import { S_A1_CHROME_HALO } from '../music/cartridges/chromeHalo.ts';
import { renderMusicAudio, sealFoleyOverlayMaster, type RenderMusicAudioResult } from '../music/renderMusicAudio.ts';

const { DRILL_TIMELINE, DRILL_CHUCK_CLICK_FRAMES, DRILL_CLUTCH_CLICK_FRAMES, evalDrillKinematics } = p6;

export const DRILL_AUDIO = { music: 'music', motor: 'motor', clutch: 'clutch' } as const;
export const DRILL_SCORE_BPM = 120;
export const DRILL_SCORE_FRAMES = DRILL_TIMELINE.durationFrames;
export const DRILL_CLIMAX_FRAME = DRILL_TIMELINE.climaxSlipStartFrame; // 750 = 12.5 s
export const DRILL_VACUUM_FRAMES = 8; // 133 ms, frames 742..749
export const DRILL_RISER_SAMPLES = 43_200; // 0.9 s

const BAR = PPQ * 4;
const SIXTEENTH = PPQ / 4;
const BARS = 10;
const CLIMAX_TICK = 6 * BAR + PPQ; // bar 6, beat 2
const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 };

// D dorian: Dm | G | Dm | C, bars 8-9 settle on a Dm pedal.
const PROG: readonly (readonly [rootPc: number, midi: readonly number[], quality: string])[] = [
  [2, [50, 53, 57], 'min'], [7, [55, 59, 62], 'maj'], [2, [50, 53, 57], 'min'], [0, [48, 52, 55], 'maj'],
];
const chordForBar = (bar: number) => PROG[bar >= 8 ? 0 : bar % 4];

const tracks: readonly Track[] = [
  { id: 'pulse', role: 'hero', mixRole: 'lead', bus: 'music', instrument: 'music.patches.unison_pulse', gainCdB: -900, unison: { voices: 5, detuneCents: 14, spread: 1 }, ...MOTION },
  { id: 'bell', role: 'support', mixRole: 'support', bus: 'music', instrument: 'music.patches.glass_bell', gainCdB: 0, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: 'music.patches.warm_bass', gainCdB: -600, ostinato: true, ...MOTION },
  { id: 'kick', role: 'perc', mixRole: 'kick', bus: 'drums', instrument: 'audio.foley.landing_thump', drumKey: 36, gainCdB: -300, ...MOTION },
];

const note = (step: number, steps: number, chordTone: number, octave: number, v: number): NoteEvent => ({
  t: step * SIXTEENTH, d: steps * SIXTEENTH, p: { chordTone, octave }, v,
});

/** Energy ladder per bar: 16ths (roar) -> 8ths -> quarters (precision). */
const bassStep = (bar: number) => (bar < 2 ? 1 : bar < 4 ? 2 : 4);

export function buildDrillTeardownScore(): Score {
  const tempo: TempoSeg[] = [{ tick: 0, sample: 0, spq: reduceSpq(SAMPLE_RATE * 60, DRILL_SCORE_BPM) }];
  const chords: ChordEvent[] = Array.from({ length: BARS }, (_, bar) => {
    const [rootPc, midi, quality] = chordForBar(bar);
    return { tick: bar * BAR, durationTicks: BAR, rootPc, quality, midi };
  });

  const patterns: Pattern[] = [];
  const sections = [
    { id: 'roar', role: 'intro' as const, startBar: 0, bars: 2, energy: 900 },
    { id: 'wind-down', role: 'build' as const, startBar: 2, bars: 4, energy: 650 },
    { id: 'slip', role: 'drop' as const, startBar: 6, bars: 1, energy: 1000 },
    { id: 'click', role: 'outro' as const, startBar: 7, bars: 3, energy: 260 },
  ].map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const add = (trackId: string, notes: readonly NoteEvent[]) => {
        if (!notes.length) return;
        const id = `dd_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks: BAR, notes: [...notes] });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const rootMidi = 36 + chordForBar(bar)[0];
      const step = bassStep(bar);
      const settle = bar >= 7;
      // Bar 6 stops dead at beat 2 (the vacuum + hit own 12.5 s onward) and the bar-7 clicks wait for beat 3 (15.0 s),
      // so the stereo stone-chamber bloom (12.5-14.7 s) rings alone with no centered music in the air band.
      const beforeHit = (n: NoteEvent) => bar !== 6 || n.t < 8 * SIXTEENTH;

      if (!settle) {
        add('bass', Array.from({ length: 16 / step }, (_, i) => ({
          t: i * step * SIXTEENTH, d: Math.min(720, Math.max(SIXTEENTH, step * SIXTEENTH - 48)), /* < 400 ms: S3 bed law */ p: { midi: rootMidi + (i % 4 === 3 ? 12 : 0) },
          v: Math.round(112 - bar * 4 - (i % 2) * 8),
        })).filter(beforeHit));
        // unison pulse stabs thin out with the revs: 16ths -> 8ths -> beats
        const pulseStep = step === 1 ? 2 : step === 2 ? 4 : 8;
        add('pulse', Array.from({ length: 16 / pulseStep }, (_, i) =>
          note(i * pulseStep, Math.max(1, pulseStep - 1), i % 3, 4, Math.round(104 - bar * 5))).filter(beforeHit));
      } else {
        // sub pedal ticks on the same beats as the bell (S3: no sustained bed notes over 400 ms)
        add('bass', (bar === 7 ? [2, 3] : bar === 8 ? [0, 2] : [0]).map((beat) => ({
          t: beat * PPQ, d: PPQ / 2 - 48, p: { midi: 26 }, v: 84 - (bar - 7) * 14,
        })));
      }
      if (bar === 6) {
        // slip bar: kick on beat 1, the climax impact lands on beat 2 (the cue supplies the hit)
        add('kick', [{ t: 0, d: SIXTEENTH, p: { midi: 36 }, v: 124 }]);
        add('bell', [note(0, 4, 2, 6, 96)]);
      } else if (bar >= 4) {
        add('kick', [0, 8].map((s) => ({ t: s * SIXTEENTH, d: SIXTEENTH, p: { midi: 36 }, v: 112 - (bar - 4) * 4 })));
      }
      // precision click: one glass-bell tick per beat, thinning and fading to the final bar
      if (settle) {
        const beats = bar === 7 ? [2, 3] : bar === 8 ? [0, 2] : [0];
        add('bell', beats.map((beat) => note(beat * 4, 2, [2, 1, 2, 0][beat], 6, 100 - (bar - 7) * 16 - beat * 3)));
      } else if (bar >= 2 && bar < 6) {
        add('bell', [note(12, 2, 2, 6, 60 + bar * 6)]);
      }
    }
    return { ...section, order };
  });

  const chain = S_A1_CHROME_HALO.heroChain;
  const climaxSample = frameToSample(DRILL_CLIMAX_FRAME);
  const vacuumStart = frameToSample(DRILL_CLIMAX_FRAME - DRILL_VACUUM_FRAMES);
  const pump: ScorePumpSpec[] = [{
    target: 'music', periodTicks: PPQ, depthCdB: -500, curve: 'exp', curvePower: 3, activeRoles: ['intro'],
  }];
  const anchors: PictureAnchor[] = [{ frame: DRILL_CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 }];
  const salt = 'drill-teardown';
  return {
    schema: 'sakugra.score/1',
    id: `s-a1-drill-teardown-${detHashStringU32(salt, 15360).toString(16).padStart(8, '0')}`,
    seed: 15360, salt, composerVersion: '0.2.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: DRILL_SCORE_FRAMES },
    tempo, meter: [{ tick: 0, num: 4, den: 4 }], key: { tonicPc: 2, mode: 'dorian' },
    brief: { arc: 'Roaring torque slows into precision click', heroes: S_A1_CHROME_HALO.defaultHeroVaultIds, climaxTick: CLIMAX_TICK },
    sonic: { cartridge: 'S-A1', visual: ['A01'] },
    tension: [[0, 700], [300, 420], [600, 760], [625, 1000], [700, 520], [1000, 120]],
    anchors, locks: [], takes: [], authorship: 'human',
    authorshipNote: 'Hand-authored D dorian torque-to-click score for the cordless drill teardown on stock S-A1 voices.',
    pump,
    song: {
      sections, patterns, tracks, chords,
      cues: [
        { kind: 'riser', endSample: vacuumStart, samples: DRILL_RISER_SAMPLES },
        { kind: 'vacuum', endSample: climaxSample, frames: DRILL_VACUUM_FRAMES },
        { kind: 'impact', atSample: climaxSample,
          layers: [
            'audio.foley.landing_thump', 'music.patches.glass_bell', 'music.props.steel_bar', 'audio.impacts.sub_drop_85_30',
          ],
          bloomSamples: chain.bloomSamples, preDelaySamples: chain.preDelaySamples,
          communicates: 'the clutch gives way: torque cracks into one clean click' },
      ],
      automation: [],
    },
  };
}

export function assertDrillTeardownScore(score = buildDrillTeardownScore()): Score {
  const errors = validateScore(score);
  if (errors.length) throw new Error(`DRILL TEARDOWN score invalid: ${errors.join('; ')}`);
  return score;
}

const SPF = SAMPLES_PER_FRAME;
const normalise = (v: Float64Array): Float64Array => {
  const top = Math.max(1e-12, ...v);
  return Float64Array.from(v, (x) => Math.min(1, x / top));
};

function frameRms(l: Float64Array, r: Float64Array): Float64Array {
  const out = new Float64Array(DRILL_SCORE_FRAMES);
  for (let f = 0; f < DRILL_SCORE_FRAMES; f++) {
    let acc = 0;
    for (let i = f * SPF; i < (f + 1) * SPF; i++) acc += ((l[i] + r[i]) * 0.5) ** 2;
    out[f] = Math.sqrt(acc / SPF);
  }
  return out;
}

/** Mechanical foley beds laid on the 1,200-frame (960,000-sample) timeline, before gain. */
function renderFoleyLayers() {
  const states = Array.from({ length: DRILL_SCORE_FRAMES }, (_, f) => evalDrillKinematics(f));
  const motor = renderContinuousMotorSweep(states, SAMPLE_RATE);
  const n = DRILL_SCORE_FRAMES * SPF;
  const clutch = new Float64Array(n);
  const chuck = new Float64Array(n);
  const place = (dst: Float64Array, src: Float32Array, frame: number, gain: number) => {
    const at = frame * SPF;
    for (let i = 0; i < src.length && at + i < n; i++) dst[at + i] += src[i] * gain;
  };
  const click = renderClutchRatchetClick();
  const jaw = renderChuckJawRatchet();
  for (const f of DRILL_CLUTCH_CLICK_FRAMES) place(clutch, click, f, 1);
  for (const f of DRILL_CHUCK_CLICK_FRAMES) place(chuck, jaw, f, 1);
  // The S2 vacuum (frames 742..749) must be dead air for Gate L4: 3 ms fade into it, hard zero inside, and the
  // motor (not the clutch click, which owns frame 750) fades back in over 3 ms.
  const vStart = (DRILL_CLIMAX_FRAME - DRILL_VACUUM_FRAMES) * SPF, vEnd = DRILL_CLIMAX_FRAME * SPF, ramp = 144;
  for (let i = vStart - ramp; i < vEnd + ramp; i++) {
    const fadeOut = i < vStart ? 0.5 + 0.5 * Math.cos((Math.PI * (i - (vStart - ramp))) / ramp) : 0;
    const fadeIn = i >= vEnd ? 0.5 - 0.5 * Math.cos((Math.PI * (i - vEnd)) / ramp) : fadeOut;
    motor.l[i] *= fadeIn; motor.r[i] *= fadeIn;
    if (i < vEnd) { clutch[i] *= fadeOut; chuck[i] *= fadeOut; }
  }
  return { motor, clutch, chuck };
}

const MOTOR_GAIN = 0.16;
const CLICK_GAIN = 0.2;
const CEILING_LIN = 0.891; // -1.0 dBFS sample ceiling before the gate's true-peak read

/** Per-frame envelope: motor current (RMS of the sweep), music-bus RMS, and clutch clicks flaring with a 5-frame decay. */
export function drillTeardownEnvelopes(buses: RenderMusicAudioResult['buses'], layers = renderFoleyLayers()) {
  const frameTransient = new Float64Array(DRILL_SCORE_FRAMES);
  for (const c of DRILL_CLUTCH_CLICK_FRAMES) {
    for (let k = 0; k < 5 && c + k < DRILL_SCORE_FRAMES; k++) frameTransient[c + k] = Math.max(frameTransient[c + k], 1 - k / 5);
  }
  return {
    [DRILL_AUDIO.music]: { frameRms: normalise(frameRms(buses.music.l, buses.music.r)) },
    [DRILL_AUDIO.motor]: { frameRms: normalise(frameRms(layers.motor.l, layers.motor.r)) },
    [DRILL_AUDIO.clutch]: { frameTransient, frameRms: normalise(frameRms(layers.clutch, layers.clutch)) },
  };
}

export function renderDrillTeardownAudio() {
  const base = renderMusicAudio(assertDrillTeardownScore(), { sightPlateTitle: 'CORDLESS DRILL 15,360 RPM' });
  const layers = renderFoleyLayers();
  const n = base.master.l.length;
  const foleyLeft = new Float64Array(n);
  const foleyRight = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const fx = (layers.clutch[i] + layers.chuck[i]) * CLICK_GAIN;
    foleyLeft[i] = layers.motor.l[i] * MOTOR_GAIN + fx;
    foleyRight[i] = layers.motor.r[i] * MOTOR_GAIN + fx;
  }
  const result = sealFoleyOverlayMaster(base, {
    foleyLeft, foleyRight, sightPlateTitle: 'CORDLESS DRILL 15,360 RPM', ceilingLin: CEILING_LIN,
  });
  return { result, envelopes: drillTeardownEnvelopes(result.buses, layers) };
}
