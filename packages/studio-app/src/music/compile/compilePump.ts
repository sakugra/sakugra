/** Compile tempo-grid pump dips to sample windows confined to the active, audible sections. */
import {
  tickToSampleFromMap,
  type MixPlanDuck,
  type MixPlanDuckTiming,
  type Sample,
  type Score,
} from '@sakugra/contracts';
import { S_RAVE_PUMP } from '../cartridges/raveHyperpop.ts';
import { expandCues } from './cues.ts';
import { barToTick } from './expandPatterns.ts';

type SampleWindow = readonly [from: Sample, to: Sample];

function audibleWindows(window: SampleWindow, silences: readonly SampleWindow[]): SampleWindow[] {
  const audible: SampleWindow[] = [];
  let [from, to] = window;
  for (const [start, end] of silences) {
    if (end <= from) continue;
    if (start >= to) break;
    if (start > from) audible.push([from, start]);
    from = Math.max(from, end);
  }
  if (from < to) audible.push([from, to]);
  return audible;
}

export function compileScorePumpDucks(
  score: Score,
  totalSamples: number,
  declaredSilences?: readonly SampleWindow[],
): MixPlanDuck[] {
  const specs = score.pump ?? (score.sonic.cartridge === 'S-rave' ? S_RAVE_PUMP : []);
  if (specs.length === 0 || totalSamples <= 0) return [];
  const silences = [...(declaredSilences ?? expandCues(score.song.cues).declaredSilences)]
    .sort((a, b) => a[0] - b[0]);
  const sampleAt = (tick: number) => tickToSampleFromMap(score.tempo, tick);
  const ducks: MixPlanDuck[] = [];

  for (const spec of specs) {
    const active = spec.activeRoles ?? ['build', 'drop'];
    const period = Math.max(1, Math.round(spec.periodTicks));
    const phase = spec.phaseOffsetTicks ?? 0;
    const lead = spec.leadSamples ?? 120;
    const hold = spec.holdSamples ?? 0;
    const dips = new Map<Sample, MixPlanDuckTiming>();

    for (const section of score.song.sections) {
      if (!active.includes(section.role)) continue;
      const startTick = barToTick(score.meter, section.startBar);
      const endTick = barToTick(score.meter, section.startBar + section.bars);
      const windows = audibleWindows([Math.max(0, sampleAt(startTick)), Math.min(totalSamples, sampleAt(endTick))], silences);
      let win = 0;
      const firstTick = phase + Math.ceil((startTick - phase) / period) * period;
      for (let tick = firstTick; tick < endTick && win < windows.length; tick += period) {
        const onset = sampleAt(tick);
        while (win < windows.length && onset >= windows[win][1]) win++;
        if (win === windows.length) break;
        const [from, to] = windows[win];
        if (onset < from || dips.has(onset)) continue;
        const holdSamples = Math.min(hold, to - onset);
        const periodSamples = sampleAt(tick + period) - onset;
        dips.set(onset, {
          leadSamples: Math.min(lead, onset - from),
          holdSamples,
          releaseSamples: Math.min(spec.releaseSamples ?? Math.max(1, periodSamples - lead - hold), to - onset - holdSamples),
        });
      }
    }
    if (!dips.size) continue;
    const onsets = [...dips.keys()].sort((a, b) => a - b);
    const timings = onsets.map((onset) => dips.get(onset)!);
    const first = timings[0];
    ducks.push({
      target: spec.target,
      onsets,
      depthCdB: spec.depthCdB,
      ...first,
      ...(timings.some((timing) => timing.leadSamples !== first.leadSamples ||
        timing.holdSamples !== first.holdSamples || timing.releaseSamples !== first.releaseSamples) ? { timings } : {}),
      curve: spec.curve ?? 'exp',
      ...(spec.curvePower !== undefined ? { curvePower: spec.curvePower } : {}),
      ...(spec.mseg !== undefined ? { mseg: spec.mseg } : {}),
      ...(spec.bandSplitHz !== undefined ? { bandSplitHz: spec.bandSplitHz } : {}),
      ...(spec.highBandDepthCdB !== undefined ? { highBandDepthCdB: spec.highBandDepthCdB } : {}),
    });
  }
  return ducks;
}
