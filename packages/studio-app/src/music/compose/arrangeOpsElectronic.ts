import {
  MIX_PLAN_DUCK_CURVES,
  PPQ,
  SAMPLE_RATE,
  canonicalJson,
  type BusId,
  type EffectSpec,
  type MixPlanDuckCurve,
  type Score,
  type Track,
} from '@sakugra/contracts';
import { SATURATE_MODES, type SaturateMode } from '../../../../sfx-foley/src/music/engine/fx/saturate.ts';
import { SRAVE_PATCH_IDS } from '../../../../sfx-foley/src/music/engine/inst/sravePatches.ts';
import {
  SUPERSAW_V2_MAX_DETUNE_CENTS,
  SUPERSAW_V2_MAX_VOICES,
} from '../../../../sfx-foley/src/music/engine/inst/supersawV2.ts';
import { S_RAVE_PUMP } from '../cartridges/raveHyperpop.ts';

const PUMP_PERIOD = { '1/4': PPQ, '1/8': PPQ / 2, '1/16': PPQ / 4 } as const;

export type ElectronicArrangeOp =
  | {
      readonly op: 'setPump';
      readonly division: keyof typeof PUMP_PERIOD;
      readonly depthCdB: number;
      readonly curve: MixPlanDuckCurve;
      readonly curvePower?: number;
      readonly bandSplitHz?: number;
      readonly highBandDepthCdB?: number;
    }
  | {
      readonly op: 'setSynthGrit';
      readonly trackId: string;
      readonly mode: SaturateMode;
      /** Saturation input drive in dB. */
      readonly drive: number;
      readonly ottDepth: number;
    }
  | {
      readonly op: 'setUnison';
      readonly trackId: string;
      readonly voices: number;
      readonly detuneCents: number;
      readonly spread: number;
    };

const synthIds: readonly string[] = [
  'supersaw_v2', 'wavetable', 'music.patches.supersaw_v2', 'music.patches.wavetable_synth',
  ...SRAVE_PATCH_IDS.map((id) => `music.patches.${id}`),
];

function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

function editTrack(score: Score, trackId: string, update: (track: Track) => Track): Score {
  if (!score.song.tracks.some((track) => track.id === trackId)) {
    throw new Error(`Unknown track "${trackId}"`);
  }
  const tracks = score.song.tracks.map((track) => track.id === trackId ? update(track) : track);
  return { ...score, song: { ...score.song, tracks } };
}

export function applyElectronicArrangeOp(score: Score, op: ElectronicArrangeOp): Score {
  if (op.op === 'setPump') {
    const periodTicks = PUMP_PERIOD[op.division];
    if (!Object.hasOwn(PUMP_PERIOD, op.division) || !MIX_PLAN_DUCK_CURVES.includes(op.curve) ||
        !Number.isInteger(op.depthCdB) || op.depthCdB > 0 ||
        (op.curvePower !== undefined && (!Number.isFinite(op.curvePower) || op.curvePower <= 0)) ||
        (op.bandSplitHz !== undefined && !inRange(op.bandSplitHz, 1, SAMPLE_RATE / 2 - 1)) ||
        (op.highBandDepthCdB !== undefined && (!Number.isInteger(op.highBandDepthCdB) || op.highBandDepthCdB > 0))) {
      throw new Error('Invalid pump division, depth, curve or crossover');
    }
    const existing = score.pump ?? (score.sonic.cartridge === 'S-rave' ? S_RAVE_PUMP : []);
    const index = existing.findIndex((lane) => lane.target === 'music');
    const music = existing[index];
    const pump = {
      ...music,
      target: 'music' as const,
      periodTicks,
      depthCdB: op.depthCdB,
      curve: op.curve,
      ...(op.curvePower !== undefined ? { curvePower: op.curvePower } : {}),
      ...(op.bandSplitHz !== undefined ? { bandSplitHz: op.bandSplitHz } : {}),
      ...(op.highBandDepthCdB !== undefined ? { highBandDepthCdB: op.highBandDepthCdB } : {}),
      ...(op.curve === 'mseg' && music?.mseg === undefined ? { mseg: [{ t: 0, v: 0 }, { t: 0.25, v: 0.15 }, { t: 1, v: 1 }] } : {}),
    };
    return { ...score, pump: index < 0 ? [...existing, pump] : existing.map((lane, i) => i === index ? pump : lane) };
  }

  if (op.op === 'setSynthGrit') {
    const mode = SATURATE_MODES.indexOf(op.mode);
    if (mode < 0 || !inRange(op.drive, -24, 48) || !inRange(op.ottDepth, 0, 1)) {
      throw new Error('Invalid synth grit mode, drive or OTT depth');
    }
    const inserts: EffectSpec[] = [
      { kind: 'saturate', version: 1, params: { mode, driveDb: op.drive, oversample: 4 } },
      { kind: 'ott', version: 1, params: { depth: op.ottDepth } },
    ];
    return editTrack(score, op.trackId, (track) => ({
      ...track,
      inserts: [...(track.inserts ?? []).filter(({ kind }) => kind !== 'saturate' && kind !== 'ott'), ...inserts],
    }));
  }

  if (!Number.isInteger(op.voices) || !inRange(op.voices, 1, SUPERSAW_V2_MAX_VOICES) ||
      !inRange(op.detuneCents, 0, SUPERSAW_V2_MAX_DETUNE_CENTS) || !inRange(op.spread, 0, 1)) {
    throw new Error('Invalid unison voice count, detune or stereo spread');
  }
  return editTrack(score, op.trackId, (track) => {
    if (!synthIds.includes(track.instrument)) {
      throw new Error(`Track "${track.id}" does not use a flagship unison instrument`);
    }
    return { ...track, unison: { voices: op.voices, detuneCents: op.detuneCents, spread: op.spread } };
  });
}

/** DSP changes affect the bus and its downstream tails even if the note-event index is identical. */
export function invalidateElectronicBars(
  before: Score,
  after: Score,
  totalBars: number,
  mark: (bus: BusId, bar: number) => void,
): void {
  const affected = new Set<BusId>();
  if (canonicalJson(before.pump ?? []) !== canonicalJson(after.pump ?? [])) {
    const old = before.pump ?? (before.sonic.cartridge === 'S-rave' ? S_RAVE_PUMP : []);
    const next = after.pump ?? (after.sonic.cartridge === 'S-rave' ? S_RAVE_PUMP : []);
    for (const { target } of [...old, ...next]) {
      if (canonicalJson(old.filter((p) => p.target === target)) !== canonicalJson(next.filter((p) => p.target === target))) {
        affected.add(target);
      }
    }
  }
  const prev = new Map(before.song.tracks.map((track) => [track.id, track]));
  for (const track of after.song.tracks) {
    const old = prev.get(track.id);
    if (canonicalJson([old?.inserts ?? [], old?.unison ?? null]) !== canonicalJson([track.inserts ?? [], track.unison ?? null])) {
      affected.add(track.bus);
      if (old) affected.add(old.bus);
    }
  }
  if (affected.has('music') || affected.has('drums') || affected.has('foley')) affected.add('verb');
  for (const bus of affected) {
    for (let bar = 0; bar < totalBars; bar++) mark(bus, bar);
  }
}
