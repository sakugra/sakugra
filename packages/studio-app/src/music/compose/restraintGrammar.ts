/**
 * "Knowing When" Cinematic Restraint Grammar (`compose/restraintGrammar.ts`).
 *
 * Pure deterministic musical phrasing & contrast toolkit operating on frozen integer
 * `Score` (`sakugra.score/1`) data using `@sakugra/contracts` `detMath` only.
 */
import {
  PI, PPQ, SAMPLES_PER_FRAME, TAU, clamp, cos, frameToSample, sin, tickToSampleFromMap,
  type AutomationLane, type AutomationPoint, type MusicCue, type NoteEvent,
  type Pattern, type Permille, type Score, type Section, type SectionOrderEntry, type Tick, type Track,
} from '@sakugra/contracts';
import { barToTick } from '../compile/expandPatterns.ts';

export interface PreDropSubtractionOptions {
  readonly stripBars?: number;
  readonly vacuumMs?: number;
  readonly preserveTrackIds?: readonly string[];
  readonly emitVacuumCues?: boolean;
  readonly shimmerTarget?: string;
  readonly delaySendTarget?: string;
}

export interface BreathPhrasingOptions {
  readonly barTicks?: Tick;
  readonly phraseBars?: number;
  readonly restBeats?: number;
  readonly startTick?: Tick;
  readonly matchPattern?: (pattern: Pattern, index: number) => boolean;
}

export interface BreathThrowAccent {
  readonly tick: Tick;
  readonly barIndex: number;
  readonly phraseIndex: number;
  readonly patternId: string;
}

export interface BreathPhrasingResult {
  readonly patterns: readonly Pattern[];
  readonly throwTicks: readonly Tick[];
  readonly throws: readonly BreathThrowAccent[];
  readonly carvedPatternIds: readonly string[];
}

export interface CinematicAutomationInput {
  readonly sections: readonly Section[];
  readonly totalBars: number;
  readonly barTicks?: Tick;
  readonly throwTicks?: readonly Tick[];
  readonly hitstopTicks?: readonly Tick[];
  readonly targets?: {
    readonly cutoff?: string;
    readonly width?: string;
    readonly shimmer?: string;
    readonly delaySend?: string;
    readonly notchHz?: string;
  };
}

export interface HalfTimeSwitchOptions { readonly barTicks?: Tick; }

export interface HalfTimeClimaxResult {
  readonly patterns: readonly Pattern[];
  readonly sections: readonly Section[];
  readonly switchedPatternIds: readonly string[];
  readonly climaxSectionId: string | null;
}

function clampPermille(v: number): Permille {
  return clamp(Math.round(v), 0, 1000);
}

function isStrippableTrack(track: Track | undefined, preserve: ReadonlySet<string>): boolean {
  if (!track || preserve.has(track.id)) return false;
  if (track.role === 'perc' || track.bus === 'drums' || track.bus === 'bass') return true;
  return track.mixRole === 'kick' || track.mixRole === 'snare' || track.mixRole === 'hats' || track.mixRole === 'bass';
}

function normalizeAutomationPoints(raw: readonly AutomationPoint[]): AutomationPoint[] {
  const sorted = [...raw]
    .map(([t, v]): AutomationPoint => [Math.max(0, Math.round(t)), clampPermille(v)])
    .sort((a, b) => a[0] - b[0]);
  const out: AutomationPoint[] = [];
  for (const pt of sorted) {
    if (out.length > 0 && out[out.length - 1][0] === pt[0]) out[out.length - 1] = pt;
    else out.push(pt);
  }
  return out;
}

function trimPatternTailForSilence(pattern: Pattern, silenceTicks: Tick, newId: string): Pattern {
  const cutoff = Math.max(0, pattern.lengthTicks - Math.max(1, silenceTicks));
  if (pattern.grid && pattern.grid.length > 0 && (!pattern.notes || pattern.notes.length === 0)) {
    const steps = pattern.grid.length;
    const keepSteps = Math.max(0, Math.floor((cutoff * steps) / Math.max(1, pattern.lengthTicks)));
    return { id: newId, lengthTicks: pattern.lengthTicks, grid: pattern.grid.slice(0, keepSteps) + '.'.repeat(steps - keepSteps) };
  }
  const notes = (pattern.notes ?? [])
    .filter((n) => n.t < cutoff)
    .map((n): NoteEvent => ({ ...n, d: Math.max(1, Math.min(n.d, cutoff - n.t)) }));
  return { id: newId, lengthTicks: pattern.lengthTicks, notes };
}

function splitEntryAroundStrippedBars(
  entry: SectionOrderEntry,
  sectionStartBar: number,
  stripBars: ReadonlySet<number>,
): SectionOrderEntry[] {
  const out: SectionOrderEntry[] = [];
  const count = Math.max(1, entry.repeat);
  let runStart: number | null = null;
  let runLen = 0;
  for (let i = 0; i < count; i++) {
    if (!stripBars.has(sectionStartBar + entry.atBar + i)) {
      if (runStart === null) { runStart = entry.atBar + i; runLen = 1; }
      else runLen += 1;
    } else if (runStart !== null) {
      out.push({ ...entry, atBar: runStart, repeat: runLen });
      runStart = null;
      runLen = 0;
    }
  }
  if (runStart !== null) out.push({ ...entry, atBar: runStart, repeat: runLen });
  return out;
}

/**
 * Strip drums and bass during the final `stripBars` (default `1`) before every `drop`
 * section, carve a clean `100..180 ms` pre-drop vacuum before the drop downbeat, and
 * emit dry-mute automation markers (`shimmer` / `delay_send` -> `0`) on beat 1 of drop.
 */
export function applyPreDropSubtraction(score: Score, opts: PreDropSubtractionOptions = {}): Score {
  const stripCount = Math.max(1, Math.floor(opts.stripBars ?? 1));
  const vacMs = clamp(opts.vacuumMs ?? 150, 100, 180);
  const vacuumFrames = clamp(Math.round((vacMs * 60) / 1000), 6, 10);
  const vacuumSamples = vacuumFrames * SAMPLES_PER_FRAME;
  const preserve = new Set(opts.preserveTrackIds ?? []);
  const trackMap = new Map(score.song.tracks.map((t) => [t.id, t]));
  const patternMap = new Map(score.song.patterns.map((p) => [p.id, p]));

  const dropBars = score.song.sections.filter((s) => s.role === 'drop' && s.startBar > 0).map((s) => s.startBar);
  if (dropBars.length === 0) return score;

  const strippedBars = new Set<number>();
  const lastPreDropBarToDrop = new Map<number, number>();
  for (const dBar of dropBars) {
    for (let b = Math.max(0, dBar - stripCount); b < dBar; b++) strippedBars.add(b);
    lastPreDropBarToDrop.set(dBar - 1, dBar);
  }

  const nextPatterns = [...score.song.patterns];
  const createdPatterns = new Map<string, Pattern>();
  const dropTicks = dropBars.map((b) => barToTick(score.meter, b));
  const maxDropBar = Math.max(...dropBars);

  const nextSections: Section[] = score.song.sections.map((sec) => {
    const canStrip = sec.role === 'build' || sec.role === 'hush' || sec.role === 'break';
    if (sec.startBar >= maxDropBar) return sec;
    const nextOrder: SectionOrderEntry[] = [];
    for (const entry of sec.order) {
      const strippable = canStrip && isStrippableTrack(trackMap.get(entry.trackId), preserve);
      const chunks = strippable ? splitEntryAroundStrippedBars(entry, sec.startBar, strippedBars) : [entry];
      for (const chunk of chunks) {
        const count = Math.max(1, chunk.repeat);
        let splitHandled = false;
        for (let r = 0; r < count; r++) {
          const dBar = lastPreDropBarToDrop.get(sec.startBar + chunk.atBar + r);
          const basePat = dBar !== undefined ? patternMap.get(chunk.patternId) : undefined;
          if (dBar !== undefined && basePat) {
            const seg = score.tempo[0];
            const vacTicks = Math.max(1, Math.round((vacuumSamples * PPQ * seg.spq[1]) / seg.spq[0]));
            const vacId = `${basePat.id}__vac_${dBar}`;
            if (!createdPatterns.has(vacId)) {
              const trimmed = trimPatternTailForSilence(basePat, vacTicks, vacId);
              createdPatterns.set(vacId, trimmed);
              nextPatterns.push(trimmed);
            }
            if (r > 0) nextOrder.push({ ...chunk, atBar: chunk.atBar, repeat: r });
            nextOrder.push({ ...chunk, patternId: vacId, atBar: chunk.atBar + r, repeat: 1 });
            if (r + 1 < count) nextOrder.push({ ...chunk, atBar: chunk.atBar + r + 1, repeat: count - r - 1 });
            splitHandled = true;
            break;
          }
        }
        if (!splitHandled) nextOrder.push(chunk);
      }
    }
    return { ...sec, order: nextOrder };
  });

  const nextCues: MusicCue[] = [...score.song.cues];
  if (opts.emitVacuumCues !== false) {
    for (const dropTick of dropTicks) {
      const dropSample = tickToSampleFromMap(score.tempo, dropTick);
      const vacuumStart = Math.max(0, dropSample - vacuumSamples);
      if (vacuumStart > 0 && !nextCues.some((c) => c.kind === 'vacuum' && c.endSample === dropSample)) {
        if (!nextCues.some((c) => c.kind === 'riser' && c.endSample === vacuumStart)) {
          nextCues.push({ kind: 'riser', endSample: vacuumStart, samples: Math.min(72_000, vacuumStart) });
        }
        nextCues.push({ kind: 'vacuum', endSample: dropSample, frames: vacuumFrames });
      }
    }
  }

  const injectDryMute = (points: readonly AutomationPoint[]): AutomationPoint[] => {
    const merged: AutomationPoint[] = [...points];
    for (const dTick of dropTicks) {
      merged.push([dTick, 0], [dTick + Math.floor(PPQ / 2), 0]);
    }
    return normalizeAutomationPoints(merged);
  };

  let sawShimmer = false;
  let sawDelay = false;
  const nextAutomation: AutomationLane[] = score.song.automation.map((lane) => {
    if (lane.param === 'shimmer') { sawShimmer = true; return { ...lane, points: injectDryMute(lane.points) }; }
    if (lane.param === 'delay_send') { sawDelay = true; return { ...lane, points: injectDryMute(lane.points) }; }
    return lane;
  });

  const lastSec = score.song.sections[score.song.sections.length - 1];
  const endTick = frameToSample(score.clock.totalFrames) > 0 ? barToTick(score.meter, lastSec.startBar + lastSec.bars) : PPQ * 16;

  if (!sawShimmer) {
    const pts: AutomationPoint[] = [[0, 160]];
    for (const dTick of dropTicks) pts.push([Math.max(0, dTick - Math.floor(PPQ / 4)), 680], [dTick, 0], [dTick + Math.floor(PPQ / 2), 0]);
    pts.push([endTick, 380]);
    nextAutomation.push({ id: 'restraint.shimmer', target: opts.shimmerTarget ?? 'master', param: 'shimmer', unit: 'permille', points: normalizeAutomationPoints(pts) });
  }
  if (!sawDelay) {
    const pts: AutomationPoint[] = [[0, 0]];
    for (const dTick of dropTicks) pts.push([Math.max(0, dTick - PPQ), 520], [dTick, 0], [dTick + Math.floor(PPQ / 2), 0]);
    pts.push([endTick, 0]);
    nextAutomation.push({ id: 'restraint.delay_send', target: opts.delaySendTarget ?? 'master', param: 'delay_send', unit: 'permille', points: normalizeAutomationPoints(pts) });
  }

  return {
    ...score,
    song: { ...score.song, sections: nextSections, patterns: nextPatterns, cues: nextCues, automation: nextAutomation },
  };
}

/**
 * Enforce call-and-response breathing by carving configurable 1..2 beat rests at the end
 * of alternating 2-bar hero phrases and returning exact tick positions for `delay_send` throws.
 */
export function applyBreathPhrasing(patterns: readonly Pattern[], opts: BreathPhrasingOptions = {}): BreathPhrasingResult {
  const barTicks = Math.max(PPQ, Math.round(opts.barTicks ?? PPQ * 4));
  const phraseBars = Math.max(2, Math.floor(opts.phraseBars ?? 2));
  const restBeats = clamp(opts.restBeats ?? 1.5, 1, 2);
  const restTicks = Math.round(restBeats * PPQ);
  const startTick = Math.max(0, Math.round(opts.startTick ?? 0));

  const outPatterns: Pattern[] = [];
  const throws: BreathThrowAccent[] = [];
  const carvedPatternIds: string[] = [];
  let barCursor = 0;

  for (let i = 0; i < patterns.length; i++) {
    const pat = patterns[i];
    if (opts.matchPattern && !opts.matchPattern(pat, i)) { outPatterns.push(pat); continue; }
    const barsInPat = Math.max(1, Math.round(pat.lengthTicks / barTicks));
    const endBar = barCursor + barsInPat - 1;
    if ((endBar + 1) % phraseBars !== 0 && barsInPat < phraseBars) {
      outPatterns.push(pat);
      barCursor += barsInPat;
      continue;
    }

    const cutoff = Math.max(PPQ, pat.lengthTicks - restTicks);
    const trimmed = trimPatternTailForSilence(pat, restTicks, pat.id);
    outPatterns.push(trimmed);
    carvedPatternIds.push(pat.id);

    const surviving = trimmed.notes ?? [];
    const lastNote = surviving.length > 0 ? surviving[surviving.length - 1] : null;
    const throwLocalTick = lastNote ? lastNote.t : Math.max(0, cutoff - Math.floor(PPQ / 2));
    throws.push({
      tick: startTick + barCursor * barTicks + throwLocalTick,
      barIndex: endBar,
      phraseIndex: Math.floor(endBar / phraseBars),
      patternId: pat.id,
    });
    barCursor += barsInPat;
  }

  return { patterns: outPatterns, throwTicks: throws.map((t) => t.tick), throws, carvedPatternIds };
}

/**
 * Build continuous, section-aware `AutomationLane[]` for `cutoff`, `width`, `shimmer`,
 * `delay_send` (targeted spikes on phrase endings only), and `notch_hz` using `detMath`.
 */
export function buildCinematicAutomationLanes(input: CinematicAutomationInput): readonly AutomationLane[] {
  const barTicks = Math.max(PPQ, Math.round(input.barTicks ?? PPQ * 4));
  const halfBar = Math.floor(barTicks / 2);
  const endTick = Math.max(1, Math.floor(input.totalBars)) * barTicks;
  const dropSections = input.sections.filter((s) => s.role === 'drop');
  const climaxDropId = dropSections.length > 0 ? dropSections[dropSections.length - 1].id : null;
  const hitstopSet = new Set<Tick>([...(input.hitstopTicks ?? []), ...dropSections.map((d) => d.startBar * barTicks)]);

  const cutoffPts: AutomationPoint[] = [];
  const widthPts: AutomationPoint[] = [];
  const shimmerPts: AutomationPoint[] = [];
  const notchPts: AutomationPoint[] = [];

  for (const sec of input.sections) {
    const isClimax = sec.id === climaxDropId;
    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const t0 = absBar * barTicks;
      const tMid = t0 + halfBar;
      const u = sec.bars > 1 ? relBar / (sec.bars - 1) : 1;
      const wave = Math.round(sin((absBar * TAU) / 4) * 28);
      const cosWave = Math.round(cos((absBar * TAU * 1.5) / 4) * 110);

      let cutVal = 220, widVal = 300, shimVal = 140, notchBase = 360;
      if (sec.role === 'intro') { cutVal = 220 + Math.round(u * 90); widVal = 300 + Math.round(u * 80); shimVal = 120 + Math.round(u * 90); notchBase = 320; }
      else if (sec.role === 'theme') { cutVal = 400 + Math.round(u * 140); widVal = 440 + Math.round(u * 120); shimVal = 240 + Math.round(u * 110); notchBase = 460; }
      else if (sec.role === 'build') { cutVal = 360 + Math.round(u * 420); widVal = 420 + Math.round(u * 300); shimVal = 320 + Math.round(u * 400); notchBase = 520 + Math.round(u * 220); }
      else if (sec.role === 'hush' || sec.role === 'break') { cutVal = 310 + Math.round(u * 280); widVal = 240 + Math.round(u * 140); shimVal = 520 + Math.round(u * 240); notchBase = 410 + Math.round(u * 180); }
      else if (sec.role === 'drop') {
        cutVal = isClimax ? 870 + Math.round(sin((u * PI) / 2) * 50) : 780 + Math.round(u * 60);
        widVal = isClimax ? 910 + Math.round(u * 40) : 820 + Math.round(u * 50);
        shimVal = relBar === 0 ? 0 : isClimax ? 280 + Math.round(u * 160) : 220 + Math.round(u * 120);
        notchBase = isClimax ? 680 : 590;
      } else if (sec.role === 'outro') { cutVal = 480 - Math.round(u * 220); widVal = 540 - Math.round(u * 200); shimVal = 560 - Math.round(u * 260); notchBase = 420 - Math.round(u * 140); }

      cutoffPts.push([t0, clampPermille(cutVal)], [tMid, clampPermille(cutVal + (sec.role === 'build' ? 75 : wave))]);
      widthPts.push([t0, clampPermille(widVal)], [tMid, clampPermille(widVal + Math.round(wave * 0.8))]);
      shimmerPts.push([t0, clampPermille(hitstopSet.has(t0) ? 0 : shimVal)], [tMid, clampPermille(relBar === 0 && sec.role === 'drop' ? 120 : shimVal + wave)]);
      notchPts.push([t0, clampPermille(notchBase + cosWave)], [tMid, clampPermille(notchBase - cosWave)]);
    }
  }

  cutoffPts.push([endTick, 250]);
  widthPts.push([endTick, 320]);
  shimmerPts.push([endTick, 260]);
  notchPts.push([endTick, 300]);

  for (const hTick of hitstopSet) {
    if (hTick > 0 && hTick <= endTick) {
      shimmerPts.push([Math.max(0, hTick - 1), 720], [hTick, 0], [Math.min(endTick, hTick + Math.floor(PPQ / 2)), 0]);
    }
  }

  const delayPts: AutomationPoint[] = [[0, 0]];
  const throwWidth = Math.floor(PPQ / 2);
  for (const tTick of input.throwTicks ?? []) {
    if (tTick < 0 || tTick >= endTick) continue;
    const holdEnd = Math.min(endTick, tTick + throwWidth);
    delayPts.push([Math.max(0, tTick - 1), 0], [tTick, 720], [holdEnd, 640], [Math.min(endTick, holdEnd + Math.floor(PPQ / 4)), 0]);
  }
  for (const hTick of hitstopSet) delayPts.push([hTick, 0], [Math.min(endTick, hTick + Math.floor(PPQ / 2)), 0]);
  delayPts.push([endTick, 0]);

  return [
    { id: 'cinematic.cutoff', target: input.targets?.cutoff ?? 'pad', param: 'cutoff', unit: 'permille', points: normalizeAutomationPoints(cutoffPts) },
    { id: 'cinematic.width', target: input.targets?.width ?? 'pad', param: 'width', unit: 'permille', points: normalizeAutomationPoints(widthPts) },
    { id: 'cinematic.shimmer', target: input.targets?.shimmer ?? 'master', param: 'shimmer', unit: 'permille', points: normalizeAutomationPoints(shimmerPts) },
    { id: 'cinematic.delay_send', target: input.targets?.delaySend ?? 'master', param: 'delay_send', unit: 'permille', points: normalizeAutomationPoints(delayPts) },
    { id: 'cinematic.notch_hz', target: input.targets?.notchHz ?? 'lead', param: 'notch_hz', unit: 'permille', points: normalizeAutomationPoints(notchPts) },
  ];
}

function classifyDrumRole(trackId: string, pat: Pattern): 'kick' | 'snare' | 'hats' | null {
  const id = trackId.toLowerCase();
  if (id.includes('kick') || id.includes('thump')) return 'kick';
  if (id.includes('snare') || id.includes('clap')) return 'snare';
  if (id.includes('hat') || id.includes('brush') || id.includes('paper')) return 'hats';
  for (const n of pat.notes ?? []) {
    if ('midi' in n.p) {
      if (n.p.midi === 35 || n.p.midi === 36) return 'kick';
      if (n.p.midi === 38 || n.p.midi === 39 || n.p.midi === 40) return 'snare';
      if (n.p.midi === 42 || n.p.midi === 44 || n.p.midi === 46) return 'hats';
    }
  }
  return null;
}

function buildHalfTimePattern(base: Pattern, role: 'kick' | 'snare' | 'hats', newId: string, barTicks: Tick): Pattern {
  const len = Math.max(PPQ, base.lengthTicks || barTicks);
  const sixteenth = Math.floor(PPQ / 4);
  if (base.grid && base.grid.length > 0 && (!base.notes || base.notes.length === 0)) {
    const grid = role === 'kick' ? 'X..x............' : role === 'snare' ? '........X.......' : 'x...x...x...x...';
    return { id: newId, lengthTicks: len, grid };
  }
  const firstMidi = base.notes?.[0] && 'midi' in base.notes[0].p ? base.notes[0].p.midi : undefined;
  if (role === 'kick') {
    const midi = firstMidi ?? 36;
    return {
      id: newId,
      lengthTicks: len,
      notes: [
        { t: 0, d: sixteenth, p: { midi }, v: 124, art: 'accent' },
        { t: Math.round(PPQ * 0.75), d: sixteenth, p: { midi }, v: 112, art: 'accent' },
      ],
    };
  }
  if (role === 'snare') {
    return { id: newId, lengthTicks: len, notes: [{ t: PPQ * 2, d: Math.floor(PPQ / 2), p: { midi: firstMidi ?? 38 }, v: 126, art: 'accent' }] };
  }
  const midi = firstMidi ?? 42;
  const beats = Math.max(1, Math.floor(len / PPQ));
  const notes: NoteEvent[] = [];
  for (let b = 0; b < beats; b++) notes.push({ t: b * PPQ, d: sixteenth, p: { midi }, v: b === 2 ? 96 : 78 });
  return { id: newId, lengthTicks: len, notes };
}

/**
 * Transform driving 4-on-the-floor / 16th-note drum patterns on the final climax `drop`
 * section into a crushing half-time cinematic stomp (kick on beat 1 & dotted-8th push,
 * massive snare on beat 3 only, spacious quarter-pulse hats).
 */
export function applyHalfTimeClimaxSwitch(
  patterns: readonly Pattern[],
  dropSections: readonly Section[],
  opts: HalfTimeSwitchOptions = {},
): HalfTimeClimaxResult {
  const barTicks = Math.max(PPQ, Math.round(opts.barTicks ?? PPQ * 4));
  const sortedDrops = [...dropSections].filter((s) => s.role === 'drop').sort((a, b) => a.startBar - b.startBar);
  const climax = sortedDrops.length > 0 ? sortedDrops[sortedDrops.length - 1] : dropSections[dropSections.length - 1] ?? null;
  if (!climax) return { patterns, sections: dropSections, switchedPatternIds: [], climaxSectionId: null };

  const patternMap = new Map(patterns.map((p) => [p.id, p]));
  const sharedIds = new Set<string>();
  for (const sec of dropSections) {
    if (sec.id !== climax.id) for (const entry of sec.order) sharedIds.add(entry.patternId);
  }

  const nextPatterns = [...patterns];
  const replacedByPatId = new Map<string, Pattern>();
  const switchedPatternIds: string[] = [];

  const nextOrder = climax.order.map((entry): SectionOrderEntry => {
    const base = patternMap.get(entry.patternId);
    const role = base ? classifyDrumRole(entry.trackId, base) : null;
    if (!base || !role) return entry;
    const targetId = sharedIds.has(entry.patternId) ? `${entry.patternId}__halftime` : entry.patternId;
    let switched = replacedByPatId.get(targetId);
    if (!switched) {
      switched = buildHalfTimePattern(base, role, targetId, barTicks);
      replacedByPatId.set(targetId, switched);
      switchedPatternIds.push(targetId);
      const idx = nextPatterns.findIndex((p) => p.id === targetId);
      if (idx >= 0) nextPatterns[idx] = switched;
      else nextPatterns.push(switched);
    }
    return { ...entry, patternId: targetId };
  });

  return {
    patterns: nextPatterns,
    sections: dropSections.map((sec) => (sec.id === climax.id ? { ...sec, order: nextOrder } : sec)),
    switchedPatternIds,
    climaxSectionId: climax.id,
  };
}
