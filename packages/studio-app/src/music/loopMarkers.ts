/**
 * Loopable section extractor and seamless transition marker table (`loopMarkers.ts`).
 *
 * Emits exact integer sample/frame/bar boundaries for loopable musical sections
 * (`theme`, `build`, `drop`, `break`), quantized downbeat + 1-bar pickup exit markers,
 * zero-crossing-safe crossfade windows (<= 15 ms), and an engine-agnostic JSON export
 * schema (`sakugra.loops/1`) ready for Godot 4, web, and game audio runtimes.
 */
import {
  PPQ,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  VIDEO_FPS,
  canonicalJson,
  sampleToFrame,
  tickToSampleFromMap,
  type Frame,
  type Sample,
  type Score,
  type Section,
  type SectionRole,
  type Tick,
  type Timeline,
  type TimelineSection,
} from '@sakugra/contracts';
import { barToTick } from './compile/expandPatterns.ts';

export const LOOPABLE_SECTION_ROLES = ['theme', 'build', 'drop', 'break'] as const;
export type LoopableSectionRole = (typeof LOOPABLE_SECTION_ROLES)[number];

export interface LoopCrossfadeSpec {
  /** Recommended crossfade duration in milliseconds (strictly `<= 15 ms`). */
  readonly ms: number;
  /** Exact crossfade window in 48 kHz samples. */
  readonly samples: number;
  readonly curve: 'equal_power';
  readonly zeroCrossingSafe: true;
}

export interface LoopExitMarker {
  readonly bar: number;
  readonly tick: Tick;
  readonly sample: Sample;
  readonly frame: Frame;
  readonly kind: 'downbeat' | 'pickup_lead' | 'section_end';
  readonly leadBars: number;
}

export interface LoopTransitionTarget {
  readonly toSectionId: string;
  readonly toRole: SectionRole;
  readonly quantize: 'bar' | 'pickup_1bar' | 'section_end';
  readonly crossfadeMs: number;
  readonly crossfadeSamples: number;
}

export interface LoopableSectionEntry {
  readonly id: string;
  readonly role: LoopableSectionRole;
  readonly startBar: number;
  readonly endBar: number;
  readonly bars: number;
  readonly startTick: Tick;
  readonly endTick: Tick;
  readonly startSample: Sample;
  readonly endSample: Sample;
  readonly lengthSamples: Sample;
  readonly startFrame: Frame;
  readonly endFrame: Frame;
  readonly lengthFrames: Frame;
  readonly frameLocked: boolean;
  readonly energyPermille: number;
  readonly crossfade: LoopCrossfadeSpec;
  readonly exitMarkers: readonly LoopExitMarker[];
  readonly transitions: readonly LoopTransitionTarget[];
}

export interface LoopableSectionMap {
  readonly schema: 'sakugra.loops/1';
  readonly scoreId: string;
  readonly scoreSha256: string;
  readonly clock: {
    readonly sampleRate: 48000;
    readonly fps: 60;
    readonly samplesPerFrame: 800;
    readonly ppq: 960;
    readonly totalFrames: number;
    readonly totalSamples: number;
  };
  readonly loops: readonly LoopableSectionEntry[];
  readonly allSectionIds: readonly string[];
}

const MAX_CROSSFADE_MS = 15;

function isLoopableRole(role: SectionRole): role is LoopableSectionRole {
  return role === 'theme' || role === 'build' || role === 'drop' || role === 'break';
}

function crossfadeForRole(role: LoopableSectionRole): LoopCrossfadeSpec {
  const ms = role === 'drop' ? 10 : role === 'build' ? 12 : MAX_CROSSFADE_MS;
  const clampedMs = Math.min(MAX_CROSSFADE_MS, Math.max(4, ms));
  const samples = Math.round((clampedMs * SAMPLE_RATE) / 1000);
  return {
    ms: clampedMs,
    samples,
    curve: 'equal_power',
    zeroCrossingSafe: true,
  };
}

function preferredNextRoles(role: LoopableSectionRole): readonly SectionRole[] {
  switch (role) {
    case 'theme':
      return ['theme', 'build', 'drop', 'break'];
    case 'build':
      return ['drop', 'hush', 'build'];
    case 'drop':
      return ['drop', 'break', 'theme', 'outro'];
    case 'break':
      return ['break', 'build', 'drop', 'theme'];
  }
}

function buildTransitionTargets(
  sec: Section,
  secIdx: number,
  allSections: readonly Section[],
  crossfade: LoopCrossfadeSpec,
): LoopTransitionTarget[] {
  const targets: LoopTransitionTarget[] = [];
  const seen = new Set<string>();

  const addTarget = (targetSec: Section, quantize: 'bar' | 'pickup_1bar' | 'section_end'): void => {
    if (seen.has(targetSec.id)) return;
    seen.add(targetSec.id);
    targets.push({
      toSectionId: targetSec.id,
      toRole: targetSec.role,
      quantize,
      crossfadeMs: crossfade.ms,
      crossfadeSamples: crossfade.samples,
    });
  };

  // 1. Self-loop at section end
  addTarget(sec, 'section_end');

  // 2. Immediate sequential successor in the arrangement
  if (secIdx + 1 < allSections.length) {
    const nextSec = allSections[secIdx + 1];
    addTarget(nextSec, sec.bars >= 2 ? 'pickup_1bar' : 'section_end');
  }

  // 3. Musical role-compatible transition targets present in the score
  const preferred = preferredNextRoles(sec.role as LoopableSectionRole);
  for (let p = 0; p < preferred.length; p++) {
    const wantRole = preferred[p];
    for (let j = 0; j < allSections.length; j++) {
      if (allSections[j].role === wantRole) {
        const quantize = wantRole === 'drop' && sec.bars >= 2 ? 'pickup_1bar' : 'bar';
        addTarget(allSections[j], quantize);
      }
    }
  }

  return targets;
}

/**
 * Extract loopable sections (`theme`, `build`, `drop`, `break`) and seamless quantized
 * transition markers aligned to both `Score` bars/ticks and `Timeline` samples/frames.
 */
export function buildLoopableSectionMarkers(score: Score, timeline: Timeline): LoopableSectionMap {
  const tlSectionById = new Map<string, TimelineSection>();
  for (let i = 0; i < timeline.sections.length; i++) {
    tlSectionById.set(timeline.sections[i].id, timeline.sections[i]);
  }

  const allSections = score.song.sections;
  const allSectionIds = allSections.map((s) => s.id);
  const loops: LoopableSectionEntry[] = [];

  for (let i = 0; i < allSections.length; i++) {
    const sec = allSections[i];
    if (!isLoopableRole(sec.role)) continue;
    if (sec.bars <= 0) continue;

    const endBar = sec.startBar + sec.bars;
    const startTick = barToTick(score.meter, sec.startBar);
    const endTick = barToTick(score.meter, endBar);

    const tlSec = tlSectionById.get(sec.id);
    const startSample = tlSec ? tlSec.startSample : tickToSampleFromMap(score.tempo, startTick);
    const endSample = tlSec ? tlSec.endSample : tickToSampleFromMap(score.tempo, endTick);
    const lengthSamples = Math.max(0, endSample - startSample);
    const startFrame = sampleToFrame(startSample);
    const endFrame = sampleToFrame(endSample);
    const lengthFrames = Math.max(0, endFrame - startFrame);
    const frameLocked = startSample % SAMPLES_PER_FRAME === 0 && endSample % SAMPLES_PER_FRAME === 0;

    const exitMarkers: LoopExitMarker[] = [];
    for (let b = sec.startBar; b <= endBar; b++) {
      const tick = barToTick(score.meter, b);
      const sample =
        b === sec.startBar
          ? startSample
          : b === endBar
            ? endSample
            : tickToSampleFromMap(score.tempo, tick);
      const frame = sampleToFrame(sample);
      const isPickupLead = sec.bars >= 2 && b === endBar - 1;
      const kind: LoopExitMarker['kind'] =
        b === endBar ? 'section_end' : isPickupLead ? 'pickup_lead' : 'downbeat';
      exitMarkers.push({
        bar: b,
        tick,
        sample,
        frame,
        kind,
        leadBars: isPickupLead ? 1 : 0,
      });
    }

    const crossfade = crossfadeForRole(sec.role);
    const transitions = buildTransitionTargets(sec, i, allSections, crossfade);

    loops.push({
      id: sec.id,
      role: sec.role,
      startBar: sec.startBar,
      endBar,
      bars: sec.bars,
      startTick,
      endTick,
      startSample,
      endSample,
      lengthSamples,
      startFrame,
      endFrame,
      lengthFrames,
      frameLocked,
      energyPermille: sec.energy,
      crossfade,
      exitMarkers,
      transitions,
    });
  }

  return {
    schema: 'sakugra.loops/1',
    scoreId: score.id,
    scoreSha256: timeline.scoreSha256,
    clock: {
      sampleRate: SAMPLE_RATE,
      fps: VIDEO_FPS,
      samplesPerFrame: SAMPLES_PER_FRAME,
      ppq: PPQ,
      totalFrames: timeline.clock.totalFrames,
      totalSamples: timeline.clock.totalSamples,
    },
    loops,
    allSectionIds,
  };
}

/** Deterministic canonical JSON serializer for `sakugra.loops/1` runtime exports. */
export function serializeLoopableSectionMap(map: LoopableSectionMap): string {
  return canonicalJson(map);
}
