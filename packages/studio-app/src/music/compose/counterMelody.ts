/**
 * Deterministic Contrary/Oblique Counter-Melody Generator (`compose/counterMelody.ts`).
 *
 * Composes a complementary support melody against a hero hook:
 *  - Strongly favors contrary and oblique motion against the hero contour.
 *  - Rests or sustains when the hero hook is rhythmically dense, answering in hero breaths.
 *  - Strictly avoids unison collisions with overlapping hero notes.
 *  - Strictly enforces S1 onset density (`<= 4` onsets/sec in every 48 kHz 1-second window).
 *  - Leaves `hush` silent to preserve S2 pre-drop vacuum clarity.
 *  - Identity-keyed randomness via `deriveMusicSeed` + `Xoshiro128`.
 */
import {
  PPQ,
  SAMPLE_RATE,
  Xoshiro128,
  deriveMusicSeed,
  tickToSample,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type ScoreKey,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
} from '@sakugra/contracts';
import type { PlannedSection } from './form.ts';
import { chordIntervalsForQuality, scaleSemitones } from './harmony.ts';

export const COUNTER_MIN_MIDI = 52 as const; // E3
export const COUNTER_MAX_MIDI = 76 as const; // E5
export const S1_MAX_ONSETS_PER_SEC = 4 as const;

export interface CounterMelodyOptions {
  readonly barTicks?: Tick;
  readonly seed?: number;
  readonly salt?: string;
  readonly trackId?: string;
  readonly tempoSeg?: TempoSeg;
  readonly minMidi?: number;
  readonly maxMidi?: number;
  readonly registerBias?: 'below' | 'above';
}

export interface CounterMelodyMetrics {
  readonly contraryCount: number;
  readonly obliqueCount: number;
  readonly similarCount: number;
  readonly unisonCollisions: number;
  readonly maxOnsetsPerSec: number;
}

export interface CounterMelodyResult {
  readonly notes: readonly NoteEvent[];
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
  readonly metrics: CounterMelodyMetrics;
}

interface ResolvedHeroNote {
  readonly t: Tick;
  readonly end: Tick;
  readonly midi: number;
}

function noteMidi(n: NoteEvent, fallback = 64): number {
  return 'midi' in n.p ? n.p.midi : fallback;
}

/** Expand a 2-bar motif (or full-song hook list) across active sections in absolute ticks. */
function resolveAbsoluteHeroNotes(
  hookNotes: readonly NoteEvent[],
  sections: readonly PlannedSection[],
  barTicks: Tick,
): ResolvedHeroNote[] {
  if (hookNotes.length === 0) return [];
  let maxHookTick = 0;
  for (let i = 0; i < hookNotes.length; i++) {
    if (hookNotes[i].t > maxHookTick) maxHookTick = hookNotes[i].t;
  }

  const totalBars = sections.reduce((acc, s) => Math.max(acc, s.startBar + s.bars), 0);
  const motifSpan = 2 * barTicks;
  const isShortMotif = maxHookTick < motifSpan && totalBars > 2;

  if (!isShortMotif) {
    return hookNotes
      .map((n) => ({ t: n.t, end: n.t + Math.max(1, n.d), midi: noteMidi(n) }))
      .sort((a, b) => a.t - b.t);
  }

  const out: ResolvedHeroNote[] = [];
  for (const sec of sections) {
    if (sec.role === 'hush') continue;
    const secStart = sec.startBar * barTicks;
    const secEnd = (sec.startBar + sec.bars) * barTicks;
    for (let repStart = secStart; repStart < secEnd; repStart += motifSpan) {
      for (let i = 0; i < hookNotes.length; i++) {
        const n = hookNotes[i];
        const absT = repStart + n.t;
        if (absT >= secEnd) continue;
        const absEnd = Math.min(secEnd, absT + Math.max(1, n.d));
        out.push({ t: absT, end: absEnd, midi: noteMidi(n) });
      }
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** Find all hero notes overlapping `[t0, t1)`. */
function overlappingHeroNotes(
  hero: readonly ResolvedHeroNote[],
  t0: Tick,
  t1: Tick,
): ResolvedHeroNote[] {
  const hits: ResolvedHeroNote[] = [];
  for (let i = 0; i < hero.length; i++) {
    const h = hero[i];
    if (h.t >= t1) break;
    if (h.end > t0) hits.push(h);
  }
  return hits;
}

/** Find the hero pitch sounding at `tick` (or most recent prior hero note). */
function heroMidiAt(hero: readonly ResolvedHeroNote[], tick: Tick): number | null {
  let latest: ResolvedHeroNote | null = null;
  for (let i = 0; i < hero.length; i++) {
    const h = hero[i];
    if (h.t <= tick && tick < h.end) return h.midi;
    if (h.t <= tick) latest = h;
    else break;
  }
  return latest ? latest.midi : hero.length > 0 ? hero[0].midi : null;
}

/** Count hero onsets strictly inside `[t0, t1)`. */
function countHeroOnsets(hero: readonly ResolvedHeroNote[], t0: Tick, t1: Tick): number {
  let count = 0;
  for (let i = 0; i < hero.length; i++) {
    const h = hero[i];
    if (h.t >= t1) break;
    if (h.t >= t0) count += 1;
  }
  return count;
}

/** Find chord pitch classes active at `tick`. */
function activeChordPcs(chords: readonly ChordEvent[], tick: Tick): number[] {
  if (chords.length === 0) return [];
  let chosen = chords[0];
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    if (c.tick <= tick && tick < c.tick + c.durationTicks) {
      chosen = c;
      break;
    }
    if (c.tick <= tick) chosen = c;
  }
  if (chosen.midi && chosen.midi.length > 0) {
    const pcs: number[] = [];
    for (let i = 0; i < chosen.midi.length; i++) {
      const pc = ((chosen.midi[i] % 12) + 12) % 12;
      if (!pcs.includes(pc)) pcs.push(pc);
    }
    return pcs;
  }
  const ivs = chordIntervalsForQuality(chosen.quality);
  return ivs.map((iv) => ((chosen.rootPc + iv) % 12 + 12) % 12);
}

/** Build all legal diatonic + chord-tone MIDI candidates inside `[minMidi, maxMidi]`. */
function buildScalePitchPool(
  key: ScoreKey,
  chordPcs: readonly number[],
  minMidi: number,
  maxMidi: number,
): number[] {
  const scale = scaleSemitones(key.mode);
  const allowedPcs = new Set<number>();
  for (let i = 0; i < scale.length; i++) {
    allowedPcs.add(((key.tonicPc + scale[i]) % 12 + 12) % 12);
  }
  for (let i = 0; i < chordPcs.length; i++) {
    allowedPcs.add(chordPcs[i]);
  }
  const pool: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    if (allowedPcs.has(m % 12)) {
      pool.push(m);
    }
  }
  return pool;
}

/** Compute sliding-window maximum onsets in any 1-second (`48_000` sample) window. */
function computeMaxOnsetsPerSec(onsetSamples: readonly number[]): number {
  if (onsetSamples.length === 0) return 0;
  let left = 0;
  let maxCount = 0;
  for (let right = 0; right < onsetSamples.length; right++) {
    while (onsetSamples[right] - onsetSamples[left] >= SAMPLE_RATE) {
      left += 1;
    }
    const count = right - left + 1;
    if (count > maxCount) maxCount = count;
  }
  return maxCount;
}

/** Check if adding an onset at `sample` preserves `<= maxAllowed` onsets in any 1 s window. */
function canAddOnsetAtSample(
  acceptedSamples: readonly number[],
  sample: number,
  maxAllowed: number,
): boolean {
  let count = 1;
  for (let i = acceptedSamples.length - 1; i >= 0; i--) {
    if (sample - acceptedSamples[i] < SAMPLE_RATE) {
      count += 1;
      if (count > maxAllowed) return false;
    } else {
      break;
    }
  }
  return true;
}

/**
 * Generate a deterministic complementary counter-melody favoring contrary/oblique motion,
 * resting during dense hero passages, avoiding unison collisions, and strictly obeying
 * S1 onset density (`<= 4` onsets/sec).
 */
export function generateCounterMelody(
  hookNotes: readonly NoteEvent[],
  chords: readonly ChordEvent[],
  key: ScoreKey,
  sections: readonly PlannedSection[],
  opts?: CounterMelodyOptions,
): CounterMelodyResult {
  const barTicks = opts?.barTicks ?? 4 * PPQ;
  const seed = opts?.seed ?? 1414;
  const salt = opts?.salt ?? 'counter_melody_default';
  const trackId = opts?.trackId ?? 'counter';
  const tempoSeg: TempoSeg = opts?.tempoSeg ?? { tick: 0, sample: 0, spq: [24000, 1] };
  const minMidi = opts?.minMidi ?? COUNTER_MIN_MIDI;
  const maxMidi = opts?.maxMidi ?? COUNTER_MAX_MIDI;
  const registerBias = opts?.registerBias ?? 'below';

  const hero = resolveAbsoluteHeroNotes(hookNotes, sections, barTicks);
  const quarter = Math.max(1, Math.floor(barTicks / 4));
  const halfBar = Math.max(1, Math.floor(barTicks / 2));

  const allAbsNotes: NoteEvent[] = [];
  const acceptedOnsetSamples: number[] = [];
  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};

  let prevCounterMidi: number | null = null;
  let prevHeroMidi: number | null = null;
  let contraryCount = 0;
  let obliqueCount = 0;
  let similarCount = 0;
  let unisonCollisions = 0;

  for (const sec of sections) {
    // Rest during `intro` (contrast headroom) and `hush` (S2 vacuum clarity).
    if (sec.role === 'intro' || sec.role === 'hush') {
      sectionOrders[sec.id] = [];
      continue;
    }

    const secStartTick = sec.startBar * barTicks;
    const secNotes: NoteEvent[] = [];

    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const barStart = absBar * barTicks;
      const barSeed = deriveMusicSeed({
        salt,
        seed,
        trackId,
        bar: absBar,
        step: 0,
        purpose: 'counter_bar',
      });
      const rng = new Xoshiro128(barSeed);

      // Evaluate rhythmic density of hero hook in each half-bar; rest during dense windows (>= 3 onsets).
      const candidateSlots: { readonly relTick: Tick; readonly dur: Tick }[] = [];
      for (let half = 0; half < 2; half++) {
        const winStart = barStart + half * halfBar;
        const winEnd = winStart + halfBar;
        const heroDensity = countHeroOnsets(hero, winStart, winEnd);

        // Rest in dense hero half-bars so counter-melody answers in breaths instead of cluttering.
        if (heroDensity >= 3) {
          continue;
        }

        // In `outro`, keep only one gentle settling tone in bar 0.
        if (sec.role === 'outro') {
          if (relBar === 0 && half === 0) {
            candidateSlots.push({ relTick: 0, dur: halfBar });
          }
          continue;
        }

        // Prefer answering on the off-beat quarter when hero owns beat 1, or sustaining a clean half-note.
        const beat0Busy = countHeroOnsets(hero, winStart, winStart + Math.floor(quarter / 2)) > 0;
        if (heroDensity === 0) {
          // Open hero breath: gentle 2-note lyrical answer if section energy supports it.
          candidateSlots.push({ relTick: half * halfBar, dur: quarter });
          if (sec.role === 'drop' || sec.role === 'theme') {
            candidateSlots.push({ relTick: half * halfBar + quarter, dur: quarter });
          }
        } else if (beat0Busy) {
          // Hero attacks at half-bar start: enter on the next quarter to create oblique/contrary weave.
          candidateSlots.push({ relTick: half * halfBar + quarter, dur: quarter });
        } else {
          // Hero attacks later in the half-bar: hold a clean tone at half-bar start (oblique anchor).
          candidateSlots.push({ relTick: half * halfBar, dur: quarter });
        }
      }

      // Trim last build bar slightly before `hush`.
      const isLastBuildBar = sec.role === 'build' && relBar === sec.bars - 1;
      const barHardEnd = isLastBuildBar ? barStart + Math.floor((barTicks * 3) / 4) : barStart + barTicks;

      for (let sIdx = 0; sIdx < candidateSlots.length; sIdx++) {
        const slot = candidateSlots[sIdx];
        const absT = barStart + slot.relTick;
        if (absT >= barHardEnd) continue;
        const dur = Math.max(Math.floor(PPQ / 2), Math.min(slot.dur, barHardEnd - absT));
        const absEnd = absT + dur;

        // Enforce S1 onset density (<= 4 onsets/sec, with safety spacing).
        const onsetSample = tickToSample(tempoSeg, absT);
        if (!canAddOnsetAtSample(acceptedOnsetSamples, onsetSample, S1_MAX_ONSETS_PER_SEC)) {
          continue;
        }

        const chordPcs = activeChordPcs(chords, absT);
        const pool = buildScalePitchPool(key, chordPcs, minMidi, maxMidi);
        if (pool.length === 0) continue;

        const overlapping = overlappingHeroNotes(hero, absT, absEnd);
        const forbiddenPitches = new Set<number>();
        for (let h = 0; h < overlapping.length; h++) {
          forbiddenPitches.add(overlapping[h].midi);
        }

        const curHeroMidi = heroMidiAt(hero, absT);
        const heroDelta =
          curHeroMidi !== null && prevHeroMidi !== null ? curHeroMidi - prevHeroMidi : 0;

        let bestMidi = -1;
        let bestCost = 0x3fffffff;

        for (let pIdx = 0; pIdx < pool.length; pIdx++) {
          const cand = pool[pIdx];
          // Hard zero-unison-collision law.
          if (forbiddenPitches.has(cand)) continue;

          let cost = 0;

          // 1. Contrary & oblique motion preference against hero trajectory.
          if (prevCounterMidi !== null) {
            const counterDelta = cand - prevCounterMidi;
            if (heroDelta > 0) {
              if (counterDelta < 0) cost -= 32; // Contrary
              else if (counterDelta === 0) cost -= 20; // Oblique
              else cost += 34; // Similar/parallel penalized
            } else if (heroDelta < 0) {
              if (counterDelta > 0) cost -= 32; // Contrary
              else if (counterDelta === 0) cost -= 20; // Oblique
              else cost += 34;
            } else {
              // Hero held/silent: moving counter voice creates oblique counterpoint.
              if (counterDelta !== 0) cost -= 18;
              else cost += 6;
            }

            // Smooth melodic step preference; penalize big leaps (> 7 semitones).
            const leap = Math.abs(counterDelta);
            cost += leap * 2;
            if (leap > 7) cost += 24 + (leap - 7) * 3;
          }

          // 2. Vertical consonance against active hero pitch (favor 3rds & 6ths).
          if (curHeroMidi !== null) {
            const dist = Math.abs(cand - curHeroMidi);
            const iv = dist % 12;
            if (iv === 3 || iv === 4 || iv === 8 || iv === 9) {
              cost -= 16; // Imperfect consonance
            } else if (iv === 7 || iv === 5) {
              cost -= 6;
            } else if (iv === 0) {
              cost += 8; // Avoid octave doubling if 3rd/6th available
            } else {
              cost += 18; // Dissonant 2nd/7th/tritone
            }

            // Maintain clean voice separation (>= 3 semitones).
            if (dist < 3) cost += 28;

            // Register bias keeps counter-melody out of the hero's exact band.
            if (registerBias === 'below') {
              if (cand < curHeroMidi) cost -= 10;
              else cost += 14;
            } else {
              if (cand > curHeroMidi) cost -= 10;
              else cost += 14;
            }
          }

          // 3. Chord-tone gravity on strong positions.
          if (chordPcs.includes(cand % 12)) {
            cost -= 10;
          }

          // 4. Tiny deterministic salt tie-jitter (never overrides contrary/consonance).
          cost += rng.nextInt(3);

          if (cost < bestCost) {
            bestCost = cost;
            bestMidi = cand;
          }
        }

        if (bestMidi < 0) continue;

        // Track motion statistics against hero.
        if (prevCounterMidi !== null && curHeroMidi !== null && prevHeroMidi !== null) {
          const cDelta = bestMidi - prevCounterMidi;
          const hDelta = curHeroMidi - prevHeroMidi;
          if ((cDelta > 0 && hDelta < 0) || (cDelta < 0 && hDelta > 0)) {
            contraryCount += 1;
          } else if (cDelta === 0 || hDelta === 0) {
            obliqueCount += 1;
          } else {
            similarCount += 1;
          }
        }
        if (forbiddenPitches.has(bestMidi)) {
          unisonCollisions += 1;
        }

        const baseVel = sec.role === 'drop' ? 76 : sec.role === 'build' ? 70 : sec.role === 'theme' ? 64 : 54;
        const vel = Math.max(44, Math.min(92, baseVel + (rng.nextInt(7) - 3)));

        const absEvent: NoteEvent = {
          t: absT,
          d: dur,
          p: { midi: bestMidi },
          v: vel,
          art: dur >= quarter ? 'legato' : undefined,
        };
        allAbsNotes.push(absEvent);
        secNotes.push({
          ...absEvent,
          t: absT - secStartTick,
        });
        acceptedOnsetSamples.push(onsetSample);

        prevCounterMidi = bestMidi;
        if (curHeroMidi !== null) prevHeroMidi = curHeroMidi;
      }
    }

    if (secNotes.length === 0) {
      sectionOrders[sec.id] = [];
      continue;
    }

    const patternId = `p_${trackId}_${sec.id}`;
    patterns.push({
      id: patternId,
      lengthTicks: sec.bars * barTicks,
      notes: secNotes,
    });
    sectionOrders[sec.id] = [{ trackId, patternId, atBar: 0, repeat: 1 }];
  }

  return {
    notes: allAbsNotes,
    patterns,
    sectionOrders,
    metrics: {
      contraryCount,
      obliqueCount,
      similarCount,
      unisonCollisions,
      maxOnsetsPerSec: computeMaxOnsetsPerSec(acceptedOnsetSamples),
    },
  };
}
