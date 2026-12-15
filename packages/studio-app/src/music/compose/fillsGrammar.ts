/**
 * Deterministic Section Transition Fills Grammar (`compose/fillsGrammar.ts`).
 *
 * Generates concrete, identity-keyed transition fill patterns at section boundaries:
 *  - `'roll'`: ascending 16th-note snare/tom pickup with crescendo velocities into `drop`/`theme`.
 *  - `'dropout'`: last-beat clearance before `hush`/`break` so reverb tails taper cleanly.
 *  - `'pickup'`: 2-note ascending/approaching anacrusis into `theme`/`drop`.
 *
 * Strictly preserves `hush` sections (never injects fills into S2 pre-drop vacuums).
 * Every random draw is keyed by `deriveMusicSeed`.
 */
import {
  PPQ,
  Xoshiro128,
  deriveMusicSeed,
  type NoteEvent,
  type Pattern,
  type Section,
  type SectionFill,
  type SectionOrderEntry,
  type Tick,
  type Track,
} from '@sakugra/contracts';

export interface AppliedFillRecord {
  readonly sectionId: string;
  readonly nextSectionId: string;
  readonly trackId: string;
  readonly fill: SectionFill;
  readonly patternId: string;
  readonly bar: number;
}

export interface SectionFillsOptions {
  readonly barTicks?: Tick;
  /** Optional explicit fill override keyed by source section ID. */
  readonly forceFillBySectionId?: Readonly<Record<string, SectionFill>>;
  /** Optional lock IDs (sections, tracks, or patterns that must not be modified). */
  readonly locks?: readonly string[];
  /** Allow pre-hush `dropout` fills (default `true` for v1; set `false` for v2 alive hush). */
  readonly allowPreHushDropout?: boolean;
}

export interface SectionFillsResult {
  readonly sections: readonly Section[];
  readonly patterns: readonly Pattern[];
  readonly appliedFills: readonly AppliedFillRecord[];
}

function getNoteMidi(n: NoteEvent, fallback = 60): number {
  return 'midi' in n.p ? n.p.midi : fallback;
}

/**
 * Build a 1-bar `'roll'` fill pattern: preserves beats 1..3 and replaces beat 4 with an
 * ascending 4-hit 16th-note snare/tom pickup with crescendo velocity (`74 -> 88 -> 102 -> 118`).
 */
export function buildRollFillPattern(
  basePattern: Pattern,
  track: Track,
  barTicks: Tick,
  seed: number,
  salt: string,
  bar: number,
  patternId: string,
): Pattern {
  const fillSeed = deriveMusicSeed({
    salt,
    seed,
    trackId: track.id,
    bar,
    step: 0,
    purpose: 'fill_roll',
  });
  const rng = new Xoshiro128(fillSeed);
  const cutoff = Math.floor((barTicks * 3) / 4);
  const sixteenth = Math.max(1, Math.floor(barTicks / 16));

  if (basePattern.grid && basePattern.grid.length > 0 && (!basePattern.notes || basePattern.notes.length === 0)) {
    const baseGrid = basePattern.grid;
    const n = baseGrid.length;
    const splitAt = Math.floor((n * 3) / 4);
    const prefix = baseGrid.slice(0, splitAt);
    const tailLen = n - splitAt;
    // Build ascending-intensity 16th roll tail (`x`, `x`, `X`, `X` or accented variation).
    const startAccent = rng.nextInt(2);
    let tail = '';
    for (let i = 0; i < tailLen; i++) {
      tail += i >= Math.max(1, tailLen - 2 - startAccent) ? 'X' : 'x';
    }
    return {
      id: patternId,
      lengthTicks: barTicks,
      grid: prefix + tail,
    };
  }

  // Note-based roll: retain events before beat 4, then emit 4 ascending 16th hits.
  const baseNotes = basePattern.notes ?? [];
  const barOffset = basePattern.lengthTicks > barTicks ? basePattern.lengthTicks - barTicks : 0;
  const kept: NoteEvent[] = [];
  for (let i = 0; i < baseNotes.length; i++) {
    const n = baseNotes[i];
    const relT = n.t - barOffset;
    if (relT >= 0 && relT < cutoff) {
      kept.push({
        ...n,
        t: relT,
        d: Math.min(n.d, cutoff - relT),
      });
    }
  }

  const baseMidi = track.drumKey ?? (kept.length > 0 ? getNoteMidi(kept[kept.length - 1], 45) : 45);
  // Ascending tom/snare ladder offsets in semitones.
  const ladder = rng.nextInt(2) === 0 ? [0, 2, 4, 7] : [0, 2, 5, 7];
  const vels = [74, 88, 102, 118];
  for (let k = 0; k < 4; k++) {
    const t = cutoff + k * sixteenth;
    if (t >= barTicks) break;
    kept.push({
      t,
      d: Math.min(sixteenth, barTicks - t),
      p: { midi: Math.min(127, baseMidi + ladder[k]) },
      v: vels[k],
      art: k === 3 ? 'accent' : 'staccato',
    });
  }

  return {
    id: patternId,
    lengthTicks: barTicks,
    notes: kept,
  };
}

/**
 * Build a 1-bar `'dropout'` fill pattern: clears the final beat `[3/4 * barTicks, barTicks)`
 * cleanly before a `hush` or `break` section.
 */
export function buildDropoutFillPattern(
  basePattern: Pattern,
  barTicks: Tick,
  patternId: string,
): Pattern {
  const cutoff = Math.floor((barTicks * 3) / 4);

  if (basePattern.grid && basePattern.grid.length > 0 && (!basePattern.notes || basePattern.notes.length === 0)) {
    const n = basePattern.grid.length;
    const splitAt = Math.floor((n * 3) / 4);
    return {
      id: patternId,
      lengthTicks: barTicks,
      grid: basePattern.grid.slice(0, splitAt) + '.'.repeat(n - splitAt),
    };
  }

  const baseNotes = basePattern.notes ?? [];
  const barOffset = basePattern.lengthTicks > barTicks ? basePattern.lengthTicks - barTicks : 0;
  const kept: NoteEvent[] = [];
  for (let i = 0; i < baseNotes.length; i++) {
    const n = baseNotes[i];
    const relT = n.t - barOffset;
    if (relT >= 0 && relT < cutoff) {
      kept.push({
        ...n,
        t: relT,
        d: Math.max(1, Math.min(n.d, cutoff - relT)),
      });
    }
  }

  return {
    id: patternId,
    lengthTicks: barTicks,
    notes: kept,
  };
}

/**
 * Build a 1-bar `'pickup'` fill pattern: keeps beats 1..3 and adds a crisp 2-note ascending
 * anacrusis across beat 4 leading into `theme` or `drop`.
 */
export function buildPickupFillPattern(
  basePattern: Pattern,
  track: Track,
  barTicks: Tick,
  seed: number,
  salt: string,
  bar: number,
  patternId: string,
): Pattern {
  const fillSeed = deriveMusicSeed({
    salt,
    seed,
    trackId: track.id,
    bar,
    step: 0,
    purpose: 'fill_pickup',
  });
  const rng = new Xoshiro128(fillSeed);
  const cutoff = Math.floor((barTicks * 3) / 4);
  const eighth = Math.max(1, Math.floor(barTicks / 8));

  if (basePattern.grid && basePattern.grid.length > 0 && (!basePattern.notes || basePattern.notes.length === 0)) {
    const n = basePattern.grid.length;
    const splitAt = Math.floor((n * 3) / 4);
    const tailLen = n - splitAt;
    const tailChars = new Array<string>(tailLen).fill('.');
    if (tailLen >= 4) {
      tailChars[0] = 'x';
      tailChars[2] = 'X';
    } else if (tailLen >= 2) {
      tailChars[tailLen - 2] = 'x';
      tailChars[tailLen - 1] = 'X';
    } else if (tailLen === 1) {
      tailChars[0] = 'X';
    }
    return {
      id: patternId,
      lengthTicks: barTicks,
      grid: basePattern.grid.slice(0, splitAt) + tailChars.join(''),
    };
  }

  const baseNotes = basePattern.notes ?? [];
  const barOffset = basePattern.lengthTicks > barTicks ? basePattern.lengthTicks - barTicks : 0;
  const kept: NoteEvent[] = [];
  for (let i = 0; i < baseNotes.length; i++) {
    const n = baseNotes[i];
    const relT = n.t - barOffset;
    if (relT >= 0 && relT < cutoff) {
      kept.push({
        ...n,
        t: relT,
        d: Math.max(1, Math.min(n.d, cutoff - relT)),
      });
    }
  }

  const anchorMidi =
    kept.length > 0
      ? getNoteMidi(kept[kept.length - 1], track.role === 'support' ? 45 : 64)
      : track.drumKey ?? (track.mixRole === 'bass' ? 45 : 64);

  // Two-note ascending anacrusis (e.g. -2 -> 0 or +2 -> +4 semitones) on beat 4 and 4-and.
  const stepA = rng.nextInt(2) === 0 ? -2 : 0;
  const stepB = stepA + (rng.nextInt(2) === 0 ? 2 : 3);
  const p1 = Math.max(36, Math.min(84, anchorMidi + stepA));
  const p2 = Math.max(36, Math.min(84, anchorMidi + stepB));

  kept.push({
    t: cutoff,
    d: Math.max(1, Math.min(eighth, barTicks - cutoff)),
    p: { midi: p1 },
    v: 76,
    art: 'legato',
  });
  if (cutoff + eighth < barTicks) {
    kept.push({
      t: cutoff + eighth,
      d: Math.max(1, barTicks - (cutoff + eighth)),
      p: { midi: p2 },
      v: 92,
      art: 'accent',
    });
  }

  return {
    id: patternId,
    lengthTicks: barTicks,
    notes: kept,
  };
}

/** Decide the canonical transition fill between `sec` and `nextSec` for a given `track`. */
function chooseTransitionFill(
  sec: Section,
  nextSec: Section,
  track: Track,
  forced?: SectionFill,
  allowPreHushDropout = true,
): SectionFill | null {
  // Never disturb `hush` (S2 vacuum clarity).
  if (sec.role === 'hush') return null;

  if (forced) return forced;

  // Before `hush` or `break`: clear the final beat cleanly (`dropout`) when enabled.
  if (nextSec.role === 'hush' || nextSec.role === 'break') {
    if (nextSec.role === 'hush' && !allowPreHushDropout) return null;
    if (track.role === 'perc' || track.mixRole === 'bass' || track.role === 'hero') {
      return 'dropout';
    }
    return null;
  }

  // Into `drop`: percussion rolls (`roll`) and melodic/bass pickup (`pickup`).
  if (nextSec.role === 'drop') {
    if (track.role === 'perc') return 'roll';
    if (track.role === 'hero' || track.mixRole === 'bass') return 'pickup';
    return null;
  }

  // Into `theme`: 2-note melodic pickup (`pickup`) from `intro`, or percussion roll from `break`.
  if (nextSec.role === 'theme') {
    if (sec.role === 'intro' && track.role === 'hero') return 'pickup';
    if (sec.role === 'break' && track.role === 'perc') return 'roll';
    return null;
  }

  // Into `build`: percussion roll on snare/brush/kick to lift momentum.
  if (nextSec.role === 'build' && track.role === 'perc') {
    if (track.mixRole === 'snare' || track.mixRole === 'kick' || track.id === 'brush') {
      return 'roll';
    }
  }

  return null;
}

/**
 * Deterministically apply section-transition fills (`roll`, `dropout`, `pickup`) across
 * adjacent section pairs without mutating inputs. Respects `locks` and leaves `hush` untouched.
 */
export function applySectionFills(
  sections: readonly Section[],
  patterns: readonly Pattern[],
  tracks: readonly Track[],
  seed: number,
  salt: string,
  opts?: SectionFillsOptions,
): SectionFillsResult {
  const barTicks = opts?.barTicks ?? 4 * PPQ;
  const lockSet = new Set<string>(opts?.locks ?? []);
  const trackById = new Map<string, Track>();
  for (let i = 0; i < tracks.length; i++) {
    trackById.set(tracks[i].id, tracks[i]);
  }

  const patternById = new Map<string, Pattern>();
  const outPatterns: Pattern[] = [];
  for (let i = 0; i < patterns.length; i++) {
    patternById.set(patterns[i].id, patterns[i]);
    outPatterns.push(patterns[i]);
  }

  const appliedFills: AppliedFillRecord[] = [];
  const outSections: Section[] = [];

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    const nextSec = sIdx + 1 < sections.length ? sections[sIdx + 1] : null;
    if (!nextSec || sec.bars <= 0 || lockSet.has(sec.id)) {
      outSections.push(sec);
      continue;
    }

    const forced = opts?.forceFillBySectionId?.[sec.id];
    const lastRelBar = sec.bars - 1;
    const absFillBar = sec.startBar + lastRelBar;
    const newOrder: SectionOrderEntry[] = [];

    for (let oIdx = 0; oIdx < sec.order.length; oIdx++) {
      const entry = sec.order[oIdx];
      const track = trackById.get(entry.trackId);
      const basePat = patternById.get(entry.patternId);

      if (!track || !basePat || lockSet.has(track.id) || lockSet.has(basePat.id)) {
        newOrder.push(entry);
        continue;
      }

      const patBars = Math.max(1, Math.round(basePat.lengthTicks / barTicks));
      const entryEndBar = entry.atBar + entry.repeat * patBars;
      const coversLastBar = entry.atBar <= lastRelBar && entryEndBar >= sec.bars;

      if (!coversLastBar) {
        newOrder.push(entry);
        continue;
      }

      const fillKind = chooseTransitionFill(
        sec,
        nextSec,
        track,
        forced ?? entry.fill,
        opts?.allowPreHushDropout ?? true,
      );
      if (!fillKind) {
        newOrder.push(entry);
        continue;
      }

      const fillPatId = `p_fill_${fillKind}_${sec.id}_${track.id}`;
      let fillPattern: Pattern;
      if (fillKind === 'roll') {
        fillPattern = buildRollFillPattern(basePat, track, barTicks, seed, salt, absFillBar, fillPatId);
      } else if (fillKind === 'dropout') {
        fillPattern = buildDropoutFillPattern(basePat, barTicks, fillPatId);
      } else {
        fillPattern = buildPickupFillPattern(basePat, track, barTicks, seed, salt, absFillBar, fillPatId);
      }

      if (!patternById.has(fillPatId)) {
        patternById.set(fillPatId, fillPattern);
        outPatterns.push(fillPattern);
      }

      // Split preceding bars cleanly so only the final bar of the section takes the fill pattern.
      if (patBars === 1) {
        if (entry.repeat > 1) {
          newOrder.push({
            trackId: entry.trackId,
            patternId: entry.patternId,
            atBar: entry.atBar,
            repeat: entry.repeat - 1,
            ...(entry.transpose !== undefined ? { transpose: entry.transpose } : {}),
          });
        }
        newOrder.push({
          trackId: entry.trackId,
          patternId: fillPatId,
          atBar: lastRelBar,
          repeat: 1,
          ...(entry.transpose !== undefined ? { transpose: entry.transpose } : {}),
        });
      } else {
        // Multi-bar pattern (e.g. 2-bar hook or section-length bass): keep prefix bars and slice final bar.
        const fullRepeatsBefore = Math.floor((lastRelBar - entry.atBar) / patBars);
        if (fullRepeatsBefore > 0) {
          newOrder.push({
            trackId: entry.trackId,
            patternId: entry.patternId,
            atBar: entry.atBar,
            repeat: fullRepeatsBefore,
            ...(entry.transpose !== undefined ? { transpose: entry.transpose } : {}),
          });
        }
        const remStartBar = entry.atBar + fullRepeatsBefore * patBars;
        const prefixBars = lastRelBar - remStartBar;
        if (prefixBars > 0 && basePat.notes) {
          const prefixId = `p_prefix_${sec.id}_${track.id}`;
          const prefixTicks = prefixBars * barTicks;
          const prefixNotes = basePat.notes
            .filter((n) => n.t < prefixTicks)
            .map((n) => ({ ...n, d: Math.max(1, Math.min(n.d, prefixTicks - n.t)) }));
          if (!patternById.has(prefixId)) {
            const prefixPat: Pattern = { id: prefixId, lengthTicks: prefixTicks, notes: prefixNotes };
            patternById.set(prefixId, prefixPat);
            outPatterns.push(prefixPat);
          }
          newOrder.push({
            trackId: entry.trackId,
            patternId: prefixId,
            atBar: remStartBar,
            repeat: 1,
            ...(entry.transpose !== undefined ? { transpose: entry.transpose } : {}),
          });
        }
        newOrder.push({
          trackId: entry.trackId,
          patternId: fillPatId,
          atBar: lastRelBar,
          repeat: 1,
          ...(entry.transpose !== undefined ? { transpose: entry.transpose } : {}),
        });
      }

      appliedFills.push({
        sectionId: sec.id,
        nextSectionId: nextSec.id,
        trackId: track.id,
        fill: fillKind,
        patternId: fillPatId,
        bar: absFillBar,
      });
    }

    outSections.push({
      ...sec,
      order: newOrder,
    });
  }

  return {
    sections: outSections,
    patterns: outPatterns,
    appliedFills,
  };
}
