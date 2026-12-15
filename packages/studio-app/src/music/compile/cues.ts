/**
 * S2 cue expansion (`riser`, `vacuum`, `impact`) into timeline events, `MixPlan.impacts`,
 * and `MixPlan.declaredSilences`.
 */
import {
  SAMPLES_PER_FRAME,
  sampleToFrame,
  type MixPlanImpact,
  type MusicCue,
  type Sample,
  type TimelineEvent,
} from '@sakugra/contracts';

export interface ExpandedCuesResult {
  readonly events: readonly TimelineEvent[];
  readonly impacts: readonly MixPlanImpact[];
  readonly declaredSilences: readonly (readonly [Sample, Sample])[];
}

const DEFAULT_IMPACT_EVENT_DUR_SAMPLES = 28_800;

/** Expand `song.cues` into timeline cue events, paired `MixPlanImpact`s, and `declaredSilences`. */
export function expandCues(cues: readonly MusicCue[], startEventIndex = 0): ExpandedCuesResult {
  const events: TimelineEvent[] = [];
  const declaredSilences: [Sample, Sample][] = [];

  const risers: { start: Sample; end: Sample }[] = [];
  const vacuums: { start: Sample; end: Sample }[] = [];
  const impactCues: Extract<MusicCue, { readonly kind: 'impact' }>[] = [];

  let evIdx = startEventIndex;
  const nextId = (): string => {
    const id = `cue_${String(evIdx).padStart(4, '0')}`;
    evIdx++;
    return id;
  };

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (cue.kind === 'riser') {
      const start = Math.max(0, cue.endSample - cue.samples);
      const dur = Math.max(0, cue.endSample - start);
      risers.push({ start, end: cue.endSample });
      events.push({
        id: nextId(),
        type: 'riser',
        track: 'hero',
        sample: start,
        dur,
        frame: sampleToFrame(start),
        vel: 90,
      });
    } else if (cue.kind === 'vacuum') {
      const dur = Math.max(0, cue.frames) * SAMPLES_PER_FRAME;
      const start = Math.max(0, cue.endSample - dur);
      vacuums.push({ start, end: cue.endSample });
      declaredSilences.push([start, cue.endSample]);
      events.push({
        id: nextId(),
        type: 'vacuum',
        track: 'hero',
        sample: start,
        dur,
        frame: sampleToFrame(start),
        vel: 0,
      });
    } else {
      impactCues.push(cue);
      const dur = Math.min(DEFAULT_IMPACT_EVENT_DUR_SAMPLES, Math.max(1, cue.bloomSamples));
      events.push({
        id: nextId(),
        type: 'impact',
        track: 'hero',
        sample: cue.atSample,
        dur,
        frame: sampleToFrame(cue.atSample),
        vel: 127,
        communicates: cue.communicates,
        data: {
          layers: [...cue.layers],
          bloomSamples: cue.bloomSamples,
          preDelaySamples: cue.preDelaySamples,
        },
      });
    }
  }

  const impacts: MixPlanImpact[] = [];
  for (let i = 0; i < impactCues.length; i++) {
    const imp = impactCues[i];
    // Find latest vacuum ending at or before impact.atSample
    let bestVac: { start: Sample; end: Sample } | null = null;
    for (let v = 0; v < vacuums.length; v++) {
      const vac = vacuums[v];
      if (vac.end <= imp.atSample && (!bestVac || vac.end > bestVac.end)) {
        bestVac = vac;
      }
    }
    const vacuumStart = bestVac ? bestVac.start : imp.atSample;

    // Find latest riser ending at or before vacuumStart
    let bestRiser: { start: Sample; end: Sample } | null = null;
    for (let r = 0; r < risers.length; r++) {
      const ris = risers[r];
      if (ris.end <= vacuumStart && (!bestRiser || ris.end > bestRiser.end)) {
        bestRiser = ris;
      }
    }
    const riserStart = bestRiser ? bestRiser.start : vacuumStart;

    impacts.push({
      riserStart,
      vacuumStart,
      hit: imp.atSample,
      bloomEnd: imp.atSample + Math.max(0, imp.bloomSamples),
    });
  }

  events.sort((a, b) => {
    if (a.sample !== b.sample) return a.sample - b.sample;
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  declaredSilences.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  return { events, impacts, declaredSilences };
}
