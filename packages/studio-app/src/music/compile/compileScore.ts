/**
 * Top-level Sakugra Score compiler (`compileScore`).
 *
 * Transforms a frozen integer `Score` (`sakugra.score/1`) into:
 *  - `scoreSha256`: canonical SHA-256 digest of the Score
 *  - `graph`: whole-note `RenderGraph` with identity-keyed `CompiledNote[]`
 *  - `mixPlan`: plan-driven `MixPlan` (`sakugra.mixplan/1`)
 *  - `timelineDraft`: `sakugra.av-timeline/1` with intent signals, events, sections, and anchors
 *  - `lints` & `pullSheet`: S0-S3 Sound Law and 80/20 Vault Pull-Sheet validation results
 */
import {
  BUS_IDS,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  canonicalJson,
  clamp,
  sampleToFrame,
  sha256Hex,
  tickToSampleFromMap,
  utf8,
  validateScore,
  validateTimeline,
  type AutomationLane,
  type Bus,
  type BusId,
  type CompiledNote,
  type MixPlan,
  type MixPlanDuck,
  type MixPlanSectionGain,
  type MixPlanStem,
  type NoteCtx,
  type Permille,
  type RenderGraph,
  type RenderTrack,
  type Sample,
  type Score,
  type Timeline,
  type TimelineAnchor,
  type TimelineEvent,
  type TimelineLeadMap,
  type TimelineSection,
  type TimelineSignalChannel,
} from '@sakugra/contracts';
import { S_RAVE_DRUM_INSERTS, S_RAVE_MUSIC_INSERTS } from '../cartridges/raveHyperpop.ts';
import { expandCues } from './cues.ts';
import { compileScorePumpDucks } from './compilePump.ts';
import { barToTick, expandScorePatterns } from './expandPatterns.ts';
import { humanizeTrackNotes } from './humanize.ts';
import {
  isForegroundTrack,
  lintScore,
  type MusicPullSheetReport,
  type PullSheetOptions,
  type ScoreLintReport,
} from '../lint/index.ts';
import { encodeNormU16 } from '../timeline/build.ts';

export interface CompileScoreOptions {
  readonly pullSheet?: PullSheetOptions;
  readonly skipValidate?: boolean;
}

export interface CompiledScoreResult {
  readonly scoreSha256: string;
  readonly graph: RenderGraph;
  readonly mixPlan: MixPlan;
  readonly timelineDraft: Timeline;
  readonly lints: ScoreLintReport;
  readonly pullSheet: MusicPullSheetReport;
}

const CARTRIDGE_PROFILES: Readonly<Record<string, string>> = {
  'S-A1': 'gloss-pulse',
  'S-B1': 'engraved-chamber',
  'S-C1': 'break-telemetry',
  'S-D1': 'widescreen-noir',
  'S-E1': 'liminal-hush',
  'S-F1': 'poster-optical',
  'S-rave': 'rave-hyperpop',
};

const DEFAULT_BUS_SEND_VERB_CDB: Readonly<Record<BusId, number | null>> = {
  drums: -1800,
  bass: null,
  music: -1200,
  foley: -1000,
  vo: null,
  verb: null,
};

function evalPiecewisePermille(points: readonly (readonly [number, Permille])[], x: number): Permille {
  if (points.length === 0) return 0;
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      const span = x1 - x0;
      if (span <= 0) return y1;
      const u = (x - x0) / span;
      return y0 + (y1 - y0) * u;
    }
  }
  return points[points.length - 1][1];
}

function automationSamplePoints(score: Score, lane: AutomationLane) {
  return lane.points
    .map(([tick, value]) => [tickToSampleFromMap(score.tempo, tick), value] as const)
    .sort((a, b) => a[0] - b[0]);
}

/** Compile note callbacks in absolute sample coordinates. Values from score lanes are normalized from permille. */
export function compileNoteContext(score: Score, tension: NoteCtx['tension'] = () => 0.5): NoteCtx {
  const lanes = new Map<string, ReturnType<typeof automationSamplePoints>>();
  for (const lane of score.song.automation) {
    const points = automationSamplePoints(score, lane);
    lanes.set(`${lane.target}.${lane.param}`, points);
    lanes.set(lane.id, points);
  }
  let quarter = 0;
  const tempo = score.tempo.map(({ sample, spq }, i) => {
    const prior = score.tempo[i - 1];
    if (prior) quarter += (sample - prior.sample) * prior.spq[1] / prior.spq[0];
    return { sample, spq: spq[0] / spq[1], quarter };
  });
  const tempoAt = (sample: number) => {
    let i = tempo.length - 1;
    while (i > 0 && sample < tempo[i].sample) i--;
    return tempo[i];
  };
  return {
    sampleRate: SAMPLE_RATE,
    keyTonicPc: score.key.tonicPc,
    tension,
    modAt(laneId, sample) {
      const points = lanes.get(laneId);
      return points ? evalPiecewisePermille(points, sample) / 1000 : 0;
    },
    spqAt: (sample) => tempoAt(sample)?.spq ?? 24000,
    quartersAt(sample) {
      const seg = tempoAt(sample);
      return seg ? seg.quarter + (sample - seg.sample) / seg.spq : sample / 24000;
    },
  };
}

function buildIntentSignals(
  score: Score,
  totalFrames: number,
  declaredSilences: readonly (readonly [Sample, Sample])[],
  impactHits: readonly Sample[],
): Record<string, TimelineSignalChannel> {
  const channels: Record<string, TimelineSignalChannel> = {};

  // 1. `tension` channel (position permille 0..1000 over totalFrames -> u16)
  const tensionData = new Array<number>(totalFrames);
  const tensionPts = [...score.tension].sort((a, b) => a[0] - b[0]);
  const denom = Math.max(1, totalFrames - 1);
  for (let f = 0; f < totalFrames; f++) {
    const posPermille = (f * 1000) / denom;
    const valPermille = evalPiecewisePermille(tensionPts, posPermille);
    tensionData[f] = encodeNormU16(valPermille / 1000);
  }
  channels.tension = { source: 'intent', data: tensionData };

  // 2. `duck` channel (1.0 normally, 0.0 inside declared vacuums, 150 ms recovery after impacts)
  const duckData = new Array<number>(totalFrames);
  const releaseSamples = 7_200; // 150 ms at 48 kHz
  for (let f = 0; f < totalFrames; f++) {
    const s = f * SAMPLES_PER_FRAME;
    let level = 1;
    for (let v = 0; v < declaredSilences.length; v++) {
      const [s0, s1] = declaredSilences[v];
      if (s >= s0 && s < s1) {
        level = 0;
        break;
      }
    }
    if (level > 0) {
      for (let k = 0; k < impactHits.length; k++) {
        const dt = s - impactHits[k];
        if (dt >= 0 && dt < releaseSamples) {
          const rec = 0.4 + 0.6 * (dt / releaseSamples);
          if (rec < level) level = rec;
        }
      }
    }
    duckData[f] = encodeNormU16(level);
  }
  channels.duck = { source: 'intent', data: duckData };

  // 3. `automation` lanes mapped by `${lane.target}.${lane.param}`
  for (let i = 0; i < score.song.automation.length; i++) {
    const lane: AutomationLane = score.song.automation[i];
    const samplePts = automationSamplePoints(score, lane);
    const data = new Array<number>(totalFrames);
    for (let f = 0; f < totalFrames; f++) {
      const valPermille = evalPiecewisePermille(samplePts, f * SAMPLES_PER_FRAME);
      data[f] = encodeNormU16(valPermille / 1000);
    }
    const key = `${lane.target}.${lane.param}`;
    channels[key] = lane.unit ? { source: 'intent', unit: lane.unit, data } : { source: 'intent', data };
  }

  return channels;
}

const raveBusInserts: Partial<Record<BusId, Bus['inserts']>> = {
  music: S_RAVE_MUSIC_INSERTS,
  drums: S_RAVE_DRUM_INSERTS,
};

function buildDefaultBuses(score: Score): Bus[] {
  return BUS_IDS.map((id) => ({
    id,
    inserts: score.sonic.cartridge === 'S-rave' ? raveBusInserts[id] ?? [] : [],
    sendToVerbCdB: DEFAULT_BUS_SEND_VERB_CDB[id],
    gainCdB: 0,
  }));
}

function noteEventTypeForTrack(mixRole: string): string {
  if (
    mixRole === 'kick' ||
    mixRole === 'snare' ||
    mixRole === 'bass' ||
    mixRole === 'lead' ||
    mixRole === 'vo' ||
    mixRole === 'support' ||
    mixRole === 'pad' ||
    mixRole === 'hats'
  ) {
    return mixRole;
  }
  return 'note';
}

function computeAnchorErrorFrames(
  score: Score,
  anchorFrame: number,
  want: 'impact' | 'downbeat' | 'beat',
  impactFrames: readonly number[],
): number {
  if (want === 'impact') {
    if (impactFrames.length === 0) return 0;
    let bestErr = impactFrames[0] - anchorFrame;
    for (let i = 1; i < impactFrames.length; i++) {
      const err = impactFrames[i] - anchorFrame;
      if (Math.abs(err) < Math.abs(bestErr)) bestErr = err;
    }
    return bestErr;
  }
  // Nearest bar downbeat or quarter-note beat
  const totalBars = score.song.sections.reduce((acc, sec) => Math.max(acc, sec.startBar + sec.bars), 0);
  let bestErr = 0;
  let hasCandidate = false;
  for (let b = 0; b <= totalBars; b++) {
    const f = sampleToFrame(tickToSampleFromMap(score.tempo, barToTick(score.meter, b)));
    const err = f - anchorFrame;
    if (!hasCandidate || Math.abs(err) < Math.abs(bestErr)) {
      bestErr = err;
      hasCandidate = true;
    }
  }
  return bestErr;
}

/** Compile a `Score` into `RenderGraph`, `MixPlan`, draft `Timeline`, lints, and pull-sheet report. */
export function compileScore(score: Score, opts: CompileScoreOptions = {}): CompiledScoreResult {
  if (!opts.skipValidate) {
    const errs = validateScore(score);
    if (errs.length > 0) {
      throw new Error(`compileScore: invalid score: ${errs.join('; ')}`);
    }
  }

  const scoreSha256 = sha256Hex(utf8(canonicalJson(score)));
  const totalFrames = score.clock.totalFrames;
  const totalSamples = totalFrames * SAMPLES_PER_FRAME;

  const rawExpanded = expandScorePatterns(score);
  const lints = lintScore(score, { pullSheet: opts.pullSheet, expandedNotes: rawExpanded });

  // Compile humanized notes per track
  const compiledTracks: RenderTrack[] = [];
  const allCompiledByTrack: CompiledNote[][] = [];
  for (let t = 0; t < score.song.tracks.length; t++) {
    const track = score.song.tracks[t];
    const notes = humanizeTrackNotes(rawExpanded[t] ?? [], track, {
      seed: score.seed,
      salt: score.salt,
      tempo: score.tempo,
      totalSamples,
    });
    allCompiledByTrack.push(notes);
    compiledTracks.push({
      id: track.id,
      instrument: track.instrument,
      patchSha256: sha256Hex(utf8(track.unison ? canonicalJson([track.instrument, track.unison]) : track.instrument)),
      ...(track.inserts?.length ? { inserts: track.inserts } : {}),
      bus: track.bus,
      notes,
    });
  }

  const graph: RenderGraph = {
    engineVersion: '0.1.0',
    chainVersion: score.composerVersion === '0.1.0' ? 2 : 3,
    seed: score.seed,
    length: totalSamples,
    buses: buildDefaultBuses(score),
    tracks: compiledTracks,
  };

  // Expand cues
  const cueResult = expandCues(score.song.cues, 0);
  const impactHits = cueResult.impacts.map((imp) => imp.hit);

  // Build MixPlan
  const stems: MixPlanStem[] = score.song.tracks.map((track) => {
    const bespoke = track.instrument.startsWith('bespoke.') || track.instrument.startsWith('bespoke:');
    return {
      trackId: track.id,
      role: track.mixRole,
      foreground: isForegroundTrack(track),
      ...(bespoke ? { bespoke: true } : { vaultRef: track.instrument }),
      gainCdB: track.gainCdB,
      panPermille: 0,
    };
  });

  const ducks: MixPlanDuck[] = [];
  if (impactHits.length > 0) {
    ducks.push({
      target: 'music',
      onsets: impactHits,
      depthCdB: -450,
      leadSamples: 0,
      holdSamples: 0,
      releaseSamples: 7_200,
    });
  }
  ducks.push(...compileScorePumpDucks(score, totalSamples, cueResult.declaredSilences));

  const sections: TimelineSection[] = [];
  const sectionGainCdB: MixPlanSectionGain[] = [];
  for (let i = 0; i < score.song.sections.length; i++) {
    const sec = score.song.sections[i];
    const startTick = barToTick(score.meter, sec.startBar);
    const endTick = barToTick(score.meter, sec.startBar + sec.bars);
    const startSample = tickToSampleFromMap(score.tempo, startTick);
    const endSample = tickToSampleFromMap(score.tempo, endTick);
    sections.push({
      id: sec.id,
      role: sec.role,
      startSample,
      endSample,
    });
    const cdB = sec.role === 'hush' ? -2400 : Math.round((clamp(sec.energy, 0, 1000) / 1000 - 1) * 600);
    sectionGainCdB.push({ from: startSample, to: endSample, cdB });
  }

  const climaxSample = tickToSampleFromMap(score.tempo, score.brief.climaxTick);
  const profile = CARTRIDGE_PROFILES[score.sonic.cartridge] ?? 'engraved-chamber';

  const mixPlan: MixPlan = {
    schema: 'sakugra.mixplan/1',
    profile,
    climaxSample,
    stems,
    ducks,
    impacts: cueResult.impacts,
    declaredSilences: cueResult.declaredSilences,
    sectionGainCdB,
    master: {
      targetLufsCenti: -1400,
      ceilingCdBtp: -100,
      deliveryCeilingCdBtp: -220,
      monoBelowHz: 120,
      bits: 24,
    },
    corrections: [],
  };

  // Build Timeline events (notes + chords + cues)
  const events: TimelineEvent[] = [...cueResult.events];
  for (let t = 0; t < score.song.tracks.length; t++) {
    const track = score.song.tracks[t];
    const notes = allCompiledByTrack[t];
    const evType = noteEventTypeForTrack(track.mixRole);
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      events.push({
        id: n.id,
        type: evType,
        track: track.id,
        sample: n.start,
        dur: Math.max(1, n.end - n.start),
        frame: sampleToFrame(n.start),
        vel: n.velocity,
        data: { midiCents: n.midiCents, art: n.art },
      });
    }
  }

  for (let i = 0; i < score.song.chords.length; i++) {
    const c = score.song.chords[i];
    const startSample = tickToSampleFromMap(score.tempo, c.tick);
    const endSample = tickToSampleFromMap(score.tempo, c.tick + c.durationTicks);
    events.push({
      id: `chord_${String(i).padStart(4, '0')}`,
      type: 'chord',
      track: 'pad',
      sample: startSample,
      dur: Math.max(1, endSample - startSample),
      frame: sampleToFrame(startSample),
      vel: 80,
      data: {
        rootPc: c.rootPc,
        quality: c.quality,
        ...(c.midi ? { midi: [...c.midi] } : {}),
      },
    });
  }

  events.sort((a, b) => {
    if (a.sample !== b.sample) return a.sample - b.sample;
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // Determine hitstop lead frames from vacuum cue if present
  const vacuumCue = score.song.cues.find((c) => c.kind === 'vacuum');
  const hitstopFrames = vacuumCue && vacuumCue.kind === 'vacuum' ? vacuumCue.frames : 8;
  const leads: TimelineLeadMap = {
    impact: {
      cameraPush: 60,
      crouch: 14,
      squash: 3,
      hitstop: hitstopFrames,
    },
  };

  const impactFrames = impactHits.map((s) => sampleToFrame(s));
  const anchors: TimelineAnchor[] = score.anchors.map((a) => ({
    frame: a.frame,
    kind: a.kind,
    want: a.want,
    errorFrames: computeAnchorErrorFrames(score, a.frame, a.want, impactFrames),
  }));

  const channels = buildIntentSignals(score, totalFrames, cueResult.declaredSilences, impactHits);

  const timelineDraft: Timeline = {
    schema: 'sakugra.av-timeline/1',
    engine: {
      composer: score.composerVersion,
      engine: '0.1.0',
      chain: 2,
    },
    scoreSha256,
    seed: score.seed,
    salt: score.salt,
    clock: {
      sampleRate: 48000,
      fps: 60,
      samplesPerFrame: 800,
      ppq: 960,
      totalFrames,
      totalSamples,
      frameRule: 'floor',
    },
    tempo: score.tempo,
    meter: score.meter,
    brief: {
      arc: score.brief.arc,
      heroes: [...score.brief.heroes],
      climaxSample,
    },
    cartridges: {
      sonic: score.sonic.cartridge,
      visual: [...score.sonic.visual],
      ...(score.sonic.accents ? { accents: [...score.sonic.accents] } : {}),
    },
    sections,
    events,
    leads,
    anchors,
    signals: {
      encoding: 'u16',
      channels,
    },
    renders: {
      master: {
        path: 'master_48k24.wav',
        pcmSha256: '0'.repeat(64),
        lufsCenti: -1400,
        truePeakCdBtp: -100,
      },
      stems: [],
    },
    merkle: {
      chunk: 'bar',
      leaves: 0,
      root: '0'.repeat(64),
    },
    provenance: {
      ai_generated_samples: 0,
      authorship: score.authorship,
      assets: [],
    },
  };

  const tlErrors = validateTimeline(timelineDraft);
  if (tlErrors.length > 0) {
    throw new Error(`compileScore: generated invalid timelineDraft: ${tlErrors.join('; ')}`);
  }

  return {
    scoreSha256,
    graph,
    mixPlan,
    timelineDraft,
    lints,
    pullSheet: lints.pullSheet,
  };
}
