import { buildAssetPullSheet } from '@sakugra/asset-vault';
import {
  PPQ,
  detHashStringU32,
  frameToSample,
  tickToSample,
  type EffectSpec,
  type MeterSeg,
  type NoteEvent,
  type Pattern,
  type Score,
  type ScorePumpSpec,
  type TempoSeg,
  type Track,
} from '@sakugra/contracts';
import { SATURATE_MODES } from '../../../../sfx-foley/src/music/engine/fx/saturate.ts';
import { reduceSpq } from '../syncSolve.ts';
import type { ComposeScoreOptions } from '../compose/index.ts';
import type { PlannedSection } from '../compose/form.ts';
import { planHarmony } from '../compose/harmony.ts';
import type { SyncSolveResult } from '../syncSolve.ts';
import { S_A1_CHROME_HALO } from './chromeHalo.ts';
import type { UnifiedAuthoredSonicCartridge } from './index.ts';

const MOTION = { swingPct: 0, pocketUs: 0, sigmaUs: 0 };
const SPACE = 'audio.ir.small_stone_chamber';
const LEAD = 'music.patches.rave_supersaw';
const ANSWER = 'music.patches.rave_wt_lead';
const ARP = 'music.patches.rave_arp_pluck';
const BASS = 'music.patches.warm_bass';
const KICK = 'audio.foley.landing_thump';
const BRUSH = 'audio.foley.brush_swatter';
const PAPER = 'audio.foley.paper_crumple';

const voices = [
  { id: 'lead', role: 'hero', mixRole: 'lead', bus: 'music', instrument: LEAD, gainCdB: -500, ...MOTION },
  { id: 'answer', role: 'hero', mixRole: 'lead', bus: 'music', instrument: ANSWER, gainCdB: -430, ...MOTION },
  { id: 'arp', role: 'support', mixRole: 'support', bus: 'music', instrument: ARP, gainCdB: -920, ostinato: true, ...MOTION },
  { id: 'bass', role: 'bed', mixRole: 'bass', bus: 'bass', instrument: BASS, gainCdB: -1070, ostinato: true, ...MOTION },
] as const satisfies readonly Track[];

const percussion = [
  { trackId: 'kick', need: 'foley:landing_thump', vaultId: KICK, mixRole: 'kick', drumKey: 36, gainCdB: -1120 },
  { trackId: 'brush', need: 'foley:brush_swatter', vaultId: BRUSH, mixRole: 'hats', drumKey: 42, gainCdB: 135 },
  { trackId: 'paper', need: 'foley:paper_crumple', vaultId: PAPER, mixRole: 'hats', drumKey: 46, gainCdB: 155 },
] as const;

export const S_RAVE_DEFAULT_BPM = 133;
export const S_RAVE_PUMP: readonly ScorePumpSpec[] = [{
  target: 'music', periodTicks: PPQ / 2, depthCdB: -650, curve: 'exp', curvePower: 3,
  activeRoles: ['build', 'drop'],
}];

export const S_RAVE_DRUM_INSERTS: readonly EffectSpec[] = [
  { kind: 'saturate', version: 1, params: {
    mode: SATURATE_MODES.indexOf('soft_adaa2'), oversample: 4, driveDb: 18, mix: 0.8, outGainDb: -16,
  } },
];

export const S_RAVE_MUSIC_INSERTS: readonly EffectSpec[] = [
  { kind: 'saturate', version: 1, params: {
    mode: SATURATE_MODES.indexOf('wavefold'), oversample: 4, driveDb: 11, mix: 0.67, outGainDb: -8,
  } },
  { kind: 'ott', version: 1, params: { depth: 0.45, highUpRatio: 2.6, highGainDb: 2 } },
];

export const S_RAVE_HYPERPOP = {
  id: 'S-rave',
  title: 'Rave Hyperpop',
  group: 'A',
  tier: 'pro_studio',
  pairs: [],
  tempo: { minBpm: 128, maxBpm: 150, picksBpm: [S_RAVE_DEFAULT_BPM, 128, 144, 150] },
  modes: ['dorian', 'lydian', 'ionian'],
  mixProfile: 'rave-hyperpop',
  spaceId: SPACE,
  spaceEffect: 'small_stone_chamber',
  defaultHeroVaultIds: [LEAD, ANSWER],
  defaultTonicPcs: S_A1_CHROME_HALO.defaultTonicPcs,
  progressions: S_A1_CHROME_HALO.progressions,
  voiceTracks: voices,
  percussionKit: percussion.map((lane) => ({
    ...lane, bus: 'drums', ...MOTION,
    grids: {
      theme: [lane.trackId === 'kick' ? 'X...x...X...x...' : '........x.......'],
      build: [lane.trackId === 'kick' ? 'X...x...X...x...' : '..x...x...x...x.'],
      drop: [lane.trackId === 'kick' ? 'X...x...X...x...' : '..X...x...X...x.'],
    },
  })),
  motifArchetypes: S_A1_CHROME_HALO.motifArchetypes,
  bellPatterns: [],
  heroChain: S_A1_CHROME_HALO.heroChain,
  propResonators: {
    armillaryRing: { ...S_A1_CHROME_HALO.propResonators.steelBar, propVaultId: 'visual.props.armillary_sphere' },
    copperPlate: S_A1_CHROME_HALO.propResonators.steelBar,
  },
  leadTrackId: 'lead',
  supportTrackId: null,
  padTrackId: null,
  bassTrackId: 'bass',
  roomToneBedAllowed: false,
  heroPropInstrumentId: S_A1_CHROME_HALO.propResonators.steelBar.instrumentId,
  heroPropBody: S_A1_CHROME_HALO.propResonators.steelBar.body,
  allPropResonators: [],
  modulePath: 'packages/studio-app/src/music/cartridges/raveHyperpop.ts',
  musicBusEffects: S_RAVE_MUSIC_INSERTS,
} as const satisfies UnifiedAuthoredSonicCartridge;

function pullRaveAssets() {
  return buildAssetPullSheet([
    { need: 'instrument:rave_supersaw' },
    { need: 'instrument:rave_wt_lead' },
    { need: 'instrument:rave_arp_pluck' },
    { need: 'music:warm_bass' },
    { need: 'wavetable:hyper_saw_morph' },
    ...percussion.map(({ need }) => ({ need })),
    { need: 'ir:stone_room' },
    { need: 'composition:rave_riff', bespoke: true },
  ]);
}

/** Retain the solved tempo through the drop. Fit the last measure to picture on a 32nd-note grid. */
function fitEnding(sync: SyncSolveResult, totalFrames: number, barTicks: number) {
  const tempo: TempoSeg[] = [{ tick: 0, sample: 0, spq: sync.spq }];
  const meter: MeterSeg[] = [{ tick: 0, num: 4, den: 4 }];
  const lastBarTick = (sync.totalBars - 1) * barTicks;
  const end = frameToSample(totalFrames);
  const lastBarSample = tickToSample(tempo[0], lastBarTick);
  const remaining = end - lastBarSample;
  if (tickToSample(tempo[0], sync.totalBars * barTicks) === end) {
    return { tempo, meter, lastBarTicks: barTicks };
  }

  const stepTicks = PPQ / 8;
  const steps = Math.max(1, Math.round(remaining * sync.spq[1] * 8 / sync.spq[0]));
  const lastBarTicks = steps * stepTicks;
  if (lastBarTicks !== barTicks) meter.push({ tick: lastBarTick, num: steps, den: 32 });
  const spq = reduceSpq(remaining * PPQ, lastBarTicks);
  if (lastBarTick > 0) tempo.push({ tick: lastBarTick, sample: lastBarSample, spq });
  return { tempo, meter, lastBarTicks };
}

export function buildRaveScore(
  opts: ComposeScoreOptions,
  visual: readonly string[],
  sync: SyncSolveResult,
  form: readonly PlannedSection[],
  barTicks: number,
): Score {
  const sheet = pullRaveAssets();
  if (!sheet.ok) throw new Error(`S-rave asset pull sheet failed: ${JSON.stringify(sheet)}`);

  // The lift releases into a continuous four-on-the-floor drop. The preceding break thins to the hook alone.
  const sections = form.map((sec) => sec.role === 'hush' ? { ...sec, id: 'break', role: 'break' as const } : sec);
  const harmony = planHarmony({
    cartridge: S_RAVE_HYPERPOP, sections, totalBars: sync.totalBars, dropBar: sync.dropBar,
    barTicks, seed: opts.seed, salt: opts.salt, forcedKey: opts.forcedKey,
  });
  const { tempo, meter, lastBarTicks } = fitEnding(sync, opts.totalFrames, barTicks);
  const endTick = (sync.totalBars - 1) * barTicks + lastBarTicks;
  const chords = harmony.chords.map((chord) => ({
    ...chord, durationTicks: Math.min(chord.durationTicks, endTick - chord.tick),
  }));
  const tracks: Track[] = [
    ...voices,
    ...percussion.map((lane): Track => ({
      id: lane.trackId, role: 'perc', mixRole: lane.mixRole, instrument: lane.vaultId, bus: 'drums',
      drumKey: lane.drumKey, gainCdB: lane.gainCdB, ...MOTION,
    })),
  ];
  const patterns: Pattern[] = [];
  const arranged = sections.map((section) => {
    const order: Score['song']['sections'][number]['order'][number][] = [];
    for (let b = 0; b < section.bars; b++) {
      const bar = section.startBar + b;
      const lengthTicks = bar === sync.totalBars - 1 ? lastBarTicks : barTicks;
      const lift = section.role === 'build' || section.role === 'drop';
      const drop = section.role === 'drop';
      const closing = section.role === 'outro';
      const chord = chords[bar];
      const add = (trackId: string, source: readonly NoteEvent[]) => {
        const notes = source.filter((note) => note.t < lengthTicks).map((note) => ({
          ...note, d: Math.min(note.d, lengthTicks - note.t),
        }));
        if (!notes.length) return;
        const id = `rave_${trackId}_${bar}`;
        patterns.push({ id, lengthTicks, notes });
        order.push({ trackId, patternId: id, atBar: b, repeat: 1 });
      };
      const tone = (t: number, d: number, chordTone: number, octave: number, v: number): NoteEvent => ({
        t: t * PPQ / 4, d: Math.round(d * PPQ / 4), p: { chordTone, octave }, v,
      });

      const opening = tone(0, closing ? 4 : 5, b % 2 === 0 ? 2 : 1, drop ? 5 : 4, drop ? 108 : 92);
      add('lead', [opening, ...(!closing ? [tone(7, 3, 1, drop ? 5 : 4, 90)] : [])]);
      if (!closing) {
        add('answer', [
          { ...tone(11, 4, b % 2 === 0 ? 3 : 2, 5, drop ? 114 : 85),
            pitchBend: [{ t: 0, v: -24 }, { t: 0.25, v: 0 }],
            timbre: [{ t: 0, v: 0 }, { t: 0.7, v: 0.7 }] },
        ]);
      }
      if (lift) {
        add('arp', Array.from({ length: 16 }, (_, step) =>
          tone(step, 0.65, 3 - step % 4 + (step >= 8 ? 1 : 0), 5, (step % 4 === 0 ? 105 : 82))));
      }
      if (section.role !== 'break' && !closing) {
        const midi = 29 + ((chord.rootPc - 29 + 24) % 12);
        add('bass', Array.from({ length: 4 }, (_, beat) => ({
          t: beat * PPQ + PPQ / 2, d: PPQ / 2 - 32, p: { midi }, v: lift ? 104 : 80,
        })));
        for (const lane of percussion) {
          const grid = S_RAVE_HYPERPOP.percussionKit.find((spec) => spec.trackId === lane.trackId)!.grids;
          const pattern = grid[drop ? 'drop' : lift ? 'build' : 'theme'][0];
          const shift = lane.trackId === 'paper' && lift ? 1 : 0;
          add(lane.trackId, Array.from(pattern).flatMap((symbol, step) => symbol === '.' ? [] : [{
            t: (step + shift) * PPQ / 4, d: PPQ / 4, p: { midi: lane.drumKey },
            v: symbol === 'X' ? 117 : 94,
          }]));
        }
      }
    }
    return { ...section, order };
  });

  return {
    schema: 'sakugra.score/1',
    id: `s-rave-${opts.seed}-${detHashStringU32(opts.salt, opts.seed >>> 0).toString(16).padStart(8, '0')}`,
    seed: opts.seed,
    salt: opts.salt,
    composerVersion: '0.2.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: opts.totalFrames },
    tempo, meter, key: harmony.key,
    brief: { arc: opts.arc.trim(), heroes: S_RAVE_HYPERPOP.defaultHeroVaultIds, climaxTick: sync.dropTick },
    sonic: { cartridge: 'S-rave', visual },
    tension: [[0, 180], [480, 550], [610, 380], [Math.floor(sync.dropSample * 1000 / frameToSample(opts.totalFrames)), 1000], [1000, 180]],
    anchors: [...(opts.anchors ?? [])], locks: [...(opts.locks ?? [])], takes: [], authorship: 'rule_engine',
    pump: S_RAVE_PUMP,
    song: {
      sections: arranged, patterns, tracks, chords, cues: [],
      automation: [
        { id: 'rave.width', target: 'lead', param: 'width', points: [[0, 180], [sync.dropTick, 900], [endTick, 380]] },
        { id: 'rave.vibrato', target: 'answer', param: 'vibrato', points: [[0, 120], [sync.dropTick, 870], [endTick, 340]] },
      ],
    },
  };
}
