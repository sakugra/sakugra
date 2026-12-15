/**
 * Viterbi Dynamic-Programming 4-Voice Chord Voicer (`compose/viterbiVoicing.ts`).
 *
 * Finds the globally optimal sequence of close and open 4-voice chord inversions within
 * `[minMidi, maxMidi]` (default `48..76`) using exact integer emission and transition costs:
 *  - Transition: total semitone L1 motion, large individual voice leaps (`> 7` semitones),
 *    voice crossings/overlaps, and parallel fifths/octaves (strictly penalized on outer voices).
 *  - Emission: balanced spacing (avoiding muddy low clusters), clear bass/soprano contour,
 *    and warm register centering.
 *  - Tie-breaking: deterministic lowest candidate index, zero floats in DP costs.
 */
import {
  tickToSample,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type SectionOrderEntry,
  type Tick,
} from '@sakugra/contracts';
import type { PlannedSection } from './form.ts';
import { chordIntervalsForQuality } from './harmony.ts';
import type { VoicingResult, VoicingV2SectionOptions } from './voicing.ts';

export const DEFAULT_VITERBI_MIN_MIDI = 48 as const; // C3
export const DEFAULT_VITERBI_MAX_MIDI = 76 as const; // E5
export const DEFAULT_VITERBI_VOICE_COUNT = 4 as const;
export const DEFAULT_VITERBI_MAX_SPAN = 24 as const; // Up to 2 octaves (close + open)

export interface ViterbiVoicingOptions {
  readonly minMidi?: number;
  readonly maxMidi?: number;
  readonly voiceCount?: number;
  readonly maxSpan?: number;
  readonly targetCentroidMidi?: number;
  readonly largeLeapThreshold?: number;
  readonly largeLeapPenalty?: number;
  readonly voiceCrossingPenalty?: number;
  readonly parallelOuterPenalty?: number;
  readonly parallelInnerPenalty?: number;
}

export interface VoicingQualityMetrics {
  readonly totalL1Motion: number;
  readonly maxVoiceLeap: number;
  readonly parallelOuterCount: number;
  readonly parallelAnyCount: number;
  readonly voiceCrossings: number;
}

export interface ViterbiVoicingOutput {
  readonly voicedChords: readonly ChordEvent[];
  readonly totalCost: number;
  readonly metrics: VoicingQualityMetrics;
}

interface ResolvedOptions {
  readonly minMidi: number;
  readonly maxMidi: number;
  readonly voiceCount: number;
  readonly maxSpan: number;
  readonly targetCentroidMidi: number;
  readonly largeLeapThreshold: number;
  readonly largeLeapPenalty: number;
  readonly voiceCrossingPenalty: number;
  readonly parallelOuterPenalty: number;
  readonly parallelInnerPenalty: number;
}

function resolveOptions(opts?: ViterbiVoicingOptions): ResolvedOptions {
  const minMidi = opts?.minMidi ?? DEFAULT_VITERBI_MIN_MIDI;
  const maxMidi = opts?.maxMidi ?? DEFAULT_VITERBI_MAX_MIDI;
  const voiceCount = Math.max(3, Math.min(5, Math.trunc(opts?.voiceCount ?? DEFAULT_VITERBI_VOICE_COUNT)));
  const maxSpan = Math.max(12, Math.trunc(opts?.maxSpan ?? DEFAULT_VITERBI_MAX_SPAN));
  const targetCentroidMidi = opts?.targetCentroidMidi ?? Math.floor((minMidi + maxMidi) / 2);
  return {
    minMidi,
    maxMidi,
    voiceCount,
    maxSpan,
    targetCentroidMidi,
    largeLeapThreshold: opts?.largeLeapThreshold ?? 7,
    largeLeapPenalty: opts?.largeLeapPenalty ?? 24,
    voiceCrossingPenalty: opts?.voiceCrossingPenalty ?? 40,
    parallelOuterPenalty: opts?.parallelOuterPenalty ?? 160,
    parallelInnerPenalty: opts?.parallelInnerPenalty ?? 50,
  };
}

/** Extract canonical distinct pitch classes for a chord quality (up to `voiceCount`). */
function extractChordPitchClasses(rootPc: number, quality: string, maxPcs: number): readonly number[] {
  const raw = chordIntervalsForQuality(quality);
  const pcs: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const pc = ((rootPc + raw[i]) % 12 + 12) % 12;
    if (!pcs.includes(pc)) {
      pcs.push(pc);
    }
    if (pcs.length === maxPcs) break;
  }
  if (pcs.length === 0) {
    pcs.push(((rootPc % 12) + 12) % 12);
  }
  return pcs;
}

/**
 * Enumerate strictly ascending close and open N-voice inversions covering every chord pitch class
 * inside `[minMidi, maxMidi]`. Sorted lexicographically for deterministic candidate indexing.
 */
function enumerateCandidates(
  chord: ChordEvent,
  opts: ResolvedOptions,
): readonly (readonly number[])[] {
  const pcs = extractChordPitchClasses(chord.rootPc, chord.quality, opts.voiceCount);
  const fullMask = (1 << pcs.length) - 1;
  const pool: number[] = [];
  for (let m = opts.minMidi; m <= opts.maxMidi; m++) {
    if (pcs.includes(m % 12)) {
      pool.push(m);
    }
  }

  const out: number[][] = [];
  const chosen: number[] = [];
  const pcCounts = new Int32Array(pcs.length);
  const targetN = opts.voiceCount;

  const search = (startIdx: number, coveredMask: number, enforceBottomSpacing: boolean): void => {
    const remaining = targetN - chosen.length;
    if (remaining === 0) {
      if (coveredMask !== fullMask) return;
      const span = chosen[chosen.length - 1] - chosen[0];
      if (span >= 7 && span <= opts.maxSpan) {
        out.push(chosen.slice());
      }
      return;
    }

    // Prune if remaining slots cannot cover uncovered pitch classes.
    let uncovered = 0;
    for (let k = 0; k < pcs.length; k++) {
      if ((coveredMask & (1 << k)) === 0) uncovered += 1;
    }
    if (uncovered > remaining) return;

    for (let i = startIdx; i <= pool.length - remaining; i++) {
      const midi = pool[i];
      if (chosen.length > 0) {
        const prev = chosen[chosen.length - 1];
        if (midi - chosen[0] > opts.maxSpan) break;
        const gap = midi - prev;
        // Keep close/open spacing coherent: allow wider bass-tenor gap (<= 16), upper gaps <= 12.
        const maxAdj = chosen.length === 1 ? 16 : 12;
        if (gap > maxAdj) continue;
        if (enforceBottomSpacing && chosen.length === 1 && gap < 3) continue;
      }

      const pcIdx = pcs.indexOf(midi % 12);
      if (pcIdx < 0) continue;
      // Avoid tripling a single pitch class in 4-voice writing.
      if (pcCounts[pcIdx] >= 2) continue;

      chosen.push(midi);
      pcCounts[pcIdx] += 1;
      search(i + 1, coveredMask | (1 << pcIdx), enforceBottomSpacing);
      pcCounts[pcIdx] -= 1;
      chosen.pop();
    }
  };

  search(0, 0, true);
  if (out.length === 0) {
    search(0, 0, false);
  }

  if (out.length === 0) {
    // Deterministic fallback close voicing anchored inside [minMidi, maxMidi].
    const baseOct = Math.floor(opts.minMidi / 12) * 12;
    let rootMidi = baseOct + (((chord.rootPc % 12) + 12) % 12);
    if (rootMidi < opts.minMidi) rootMidi += 12;
    const raw = chordIntervalsForQuality(chord.quality);
    const fb: number[] = [];
    for (let i = 0; i < targetN; i++) {
      const iv = i < raw.length ? raw[i] : raw[i % raw.length] + 12;
      fb.push(Math.min(opts.maxMidi, rootMidi + iv));
    }
    fb.sort((a, b) => a - b);
    return [fb];
  }

  return out;
}

/** Check if two voice trajectories form parallel fifths or parallel octaves. */
function isParallelFifthOrOctave(p0: number, p1: number, c0: number, c1: number): boolean {
  const prevDiff = p1 - p0;
  const candDiff = c1 - c0;
  if (prevDiff <= 0 || candDiff <= 0) return false;
  const prevMod = prevDiff % 12;
  const candMod = candDiff % 12;
  if (prevMod !== candMod) return false;
  if (candMod !== 0 && candMod !== 7) return false;
  const movedUp = c0 > p0 && c1 > p1;
  const movedDown = c0 < p0 && c1 < p1;
  return movedUp || movedDown;
}

/** Exact integer emission cost for a single candidate voicing. */
function emissionCost(chord: ChordEvent, cand: readonly number[], opts: ResolvedOptions): number {
  const n = cand.length;
  let cost = 0;

  // 1. Register centering (integer-scaled centroid distance).
  let sum = 0;
  for (let i = 0; i < n; i++) sum += cand[i];
  const centroidErr = Math.abs(sum - opts.targetCentroidMidi * n);
  cost += Math.floor(centroidErr / 2);

  // 2. Clear bass root / bassPc preference.
  const wantBassPc = (((chord.bassPc ?? chord.rootPc) % 12) + 12) % 12;
  const rootPc = ((chord.rootPc % 12) + 12) % 12;
  const bassPc = cand[0] % 12;
  if (bassPc === wantBassPc) {
    cost -= 8;
  } else if (bassPc === rootPc) {
    cost -= 5;
  } else {
    cost += 4;
  }

  // 3. Balanced spacing: avoid muddy low clusters and awkward upper gaps.
  for (let i = 0; i < n - 1; i++) {
    const gap = cand[i + 1] - cand[i];
    if (i === 0) {
      if (gap < 3) cost += 20;
      else if (gap === 3 || gap === 4) cost += 4;
      else if (gap > 12) cost += (gap - 12) * 2;
    } else {
      if (gap < 2) cost += 10;
      else if (gap > 9) cost += (gap - 9) * 2;
    }
  }

  // 4. Overall span preference (sweet spot 10..20 semitones for close/open 4-voice harmony).
  const span = cand[n - 1] - cand[0];
  if (span < 10) cost += (10 - span) * 2;
  else if (span > 20) cost += (span - 20) * 2;

  // 5. Clear soprano contour inside warm upper chamber range.
  const soprano = cand[n - 1];
  const sopIdealLo = Math.max(opts.minMidi + 12, opts.maxMidi - 14);
  const sopIdealHi = opts.maxMidi - 2;
  if (soprano < sopIdealLo) cost += sopIdealLo - soprano;
  else if (soprano > sopIdealHi) cost += soprano - sopIdealHi;

  // 6. For doubled pitch classes (e.g. 4-voice triad), prefer doubling root or fifth.
  const pcCounts = new Int32Array(12);
  const fifthPc = (rootPc + 7) % 12;
  for (let i = 0; i < n; i++) {
    const pc = cand[i] % 12;
    pcCounts[pc] += 1;
    if (pcCounts[pc] === 2) {
      if (pc === rootPc) cost += 0;
      else if (pc === fifthPc) cost += 2;
      else cost += 6;
    }
  }

  return cost;
}

/** Exact integer transition cost between consecutive chord voicings `prev -> cand`. */
function transitionCost(
  prev: readonly number[],
  cand: readonly number[],
  opts: ResolvedOptions,
): number {
  const n = Math.min(prev.length, cand.length);
  let cost = 0;

  // 1. Total semitone L1 motion + common-tone reward + large-leap penalty.
  for (let i = 0; i < n; i++) {
    const d = Math.abs(cand[i] - prev[i]);
    if (d === 0) {
      cost -= 2;
    } else {
      cost += d * 3;
      if (d > opts.largeLeapThreshold) {
        cost += opts.largeLeapPenalty + (d - opts.largeLeapThreshold) * 4;
      }
    }
  }

  // 2. Voice crossings / overlaps across consecutive chords.
  for (let i = 0; i < n - 1; i++) {
    if (cand[i] > prev[i + 1] || cand[i + 1] < prev[i]) {
      cost += opts.voiceCrossingPenalty;
    }
  }

  // 3. Parallel fifths and octaves (heavily penalized on outer voices, penalized on inner pairs).
  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 1; j < n; j++) {
      if (isParallelFifthOrOctave(prev[i], prev[j], cand[i], cand[j])) {
        const isOuter = i === 0 && j === n - 1;
        cost += isOuter ? opts.parallelOuterPenalty : opts.parallelInnerPenalty;
      }
    }
  }

  // 4. Reward contrary motion between outer voices.
  if (n >= 2) {
    const bassMove = cand[0] - prev[0];
    const sopMove = cand[n - 1] - prev[n - 1];
    if ((bassMove > 0 && sopMove < 0) || (bassMove < 0 && sopMove > 0)) {
      cost -= 4;
    }
  }

  return cost;
}

/** Compute exact voice-leading quality metrics for a sequence of voiced chords. */
export function measureVoicingMetrics(voicedChords: readonly ChordEvent[]): VoicingQualityMetrics {
  let totalL1Motion = 0;
  let maxVoiceLeap = 0;
  let parallelOuterCount = 0;
  let parallelAnyCount = 0;
  let voiceCrossings = 0;

  for (let t = 1; t < voicedChords.length; t++) {
    const prev = voicedChords[t - 1].midi;
    const cand = voicedChords[t].midi;
    if (!prev || !cand) continue;
    const n = Math.min(prev.length, cand.length);

    for (let i = 0; i < n; i++) {
      const d = Math.abs(cand[i] - prev[i]);
      totalL1Motion += d;
      if (d > maxVoiceLeap) maxVoiceLeap = d;
    }

    for (let i = 0; i < n - 1; i++) {
      if (cand[i] > prev[i + 1] || cand[i + 1] < prev[i]) {
        voiceCrossings += 1;
      }
    }

    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        if (isParallelFifthOrOctave(prev[i], prev[j], cand[i], cand[j])) {
          parallelAnyCount += 1;
          if (i === 0 && j === n - 1) {
            parallelOuterCount += 1;
          }
        }
      }
    }
  }

  return {
    totalL1Motion,
    maxVoiceLeap,
    parallelOuterCount,
    parallelAnyCount,
    voiceCrossings,
  };
}

/**
 * Globally optimal Viterbi DP 4-voice chord voicer over valid close and open inversions.
 * Tie-breaking strictly prefers the lowest candidate index for bit-exact determinism.
 */
export function viterbiVoiceChords(
  chords: readonly ChordEvent[],
  opts?: ViterbiVoicingOptions,
): ViterbiVoicingOutput {
  if (chords.length === 0) {
    return {
      voicedChords: [],
      totalCost: 0,
      metrics: {
        totalL1Motion: 0,
        maxVoiceLeap: 0,
        parallelOuterCount: 0,
        parallelAnyCount: 0,
        voiceCrossings: 0,
      },
    };
  }

  const resolved = resolveOptions(opts);
  const T = chords.length;
  const layers: (readonly (readonly number[])[])[] = new Array(T);
  const dp: Int32Array[] = new Array(T);
  const back: Int32Array[] = new Array(T);

  for (let t = 0; t < T; t++) {
    const cands = enumerateCandidates(chords[t], resolved);
    layers[t] = cands;
    dp[t] = new Int32Array(cands.length);
    back[t] = new Int32Array(cands.length);

    if (t === 0) {
      for (let c = 0; c < cands.length; c++) {
        dp[0][c] = emissionCost(chords[0], cands[c], resolved);
        back[0][c] = -1;
      }
      continue;
    }

    const prevCands = layers[t - 1];
    const prevDp = dp[t - 1];
    for (let c = 0; c < cands.length; c++) {
      const cand = cands[c];
      const em = emissionCost(chords[t], cand, resolved);
      let bestCost = 0x3fffffff;
      let bestPrev = 0;

      for (let p = 0; p < prevCands.length; p++) {
        const total = prevDp[p] + transitionCost(prevCands[p], cand, resolved);
        if (total < bestCost) {
          bestCost = total;
          bestPrev = p;
        }
      }

      dp[t][c] = bestCost + em;
      back[t][c] = bestPrev;
    }
  }

  // Pick optimal terminal state (strict `<` breaks ties by lowest candidate index).
  const lastDp = dp[T - 1];
  let bestLast = 0;
  let bestTotalCost = lastDp[0];
  for (let c = 1; c < lastDp.length; c++) {
    if (lastDp[c] < bestTotalCost) {
      bestTotalCost = lastDp[c];
      bestLast = c;
    }
  }

  // Backtrack optimal path.
  const chosenIndices = new Int32Array(T);
  chosenIndices[T - 1] = bestLast;
  for (let t = T - 1; t >= 1; t--) {
    chosenIndices[t - 1] = back[t][chosenIndices[t]];
  }

  const voicedChords: ChordEvent[] = new Array(T);
  for (let t = 0; t < T; t++) {
    const base = layers[t][chosenIndices[t]].slice();
    voicedChords[t] = {
      ...chords[t],
      midi: base,
    };
  }

  return {
    voicedChords,
    totalCost: bestTotalCost,
    metrics: measureVoicingMetrics(voicedChords),
  };
}

/**
 * Convenience wrapper producing `VoicingResult` (voiced chords + per-section `pad` patterns)
 * drop-in compatible with `compose/voicing.ts`.
 */
export function viterbiVoiceChordsForSections(
  chords: readonly ChordEvent[],
  sections: readonly PlannedSection[],
  barTicks: Tick,
  opts?: ViterbiVoicingOptions,
  v2Opts?: VoicingV2SectionOptions,
): VoicingResult & { readonly metrics: VoicingQualityMetrics } {
  const { voicedChords, metrics } = viterbiVoiceChords(chords, opts);
  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const aliveHush = v2Opts?.aliveHush === true;
  const velCap = v2Opts?.velocityCap ?? 110;

  for (const sec of sections) {
    if (sec.role === 'hush' && !aliveHush) {
      sectionOrders[sec.id] = [];
      continue;
    }

    const notes: NoteEvent[] = [];
    const baseVel =
      sec.role === 'drop'
        ? 82
        : sec.role === 'build'
          ? 74
          : sec.role === 'theme'
            ? 66
            : sec.role === 'hush'
              ? 54
              : sec.role === 'intro'
                ? 56
                : 52;

    if (aliveHush) {
      const secStartTick = sec.startBar * barTicks;
      const secEndTick = (sec.startBar + sec.bars) * barTicks;
      const secChords = voicedChords.filter((c) => c.tick >= secStartTick && c.tick < secEndTick);
      for (let i = 0; i < secChords.length; i++) {
        const chord = secChords[i];
        if (!chord.midi) continue;
        const startTick = chord.tick - secStartTick;
        let dur = Math.min(chord.durationTicks, secEndTick - chord.tick);
        if (sec.role === 'hush' && v2Opts?.tempoSeg && v2Opts.vacuumStartSample !== undefined) {
          if (tickToSample(v2Opts.tempoSeg, chord.tick) >= v2Opts.vacuumStartSample) continue;
          while (dur > 120 && tickToSample(v2Opts.tempoSeg, chord.tick + dur) > v2Opts.vacuumStartSample) {
            dur = Math.max(120, dur - 120);
          }
        }
        const pitches = sec.role === 'intro' || sec.role === 'hush' ? chord.midi.slice(0, 3) : chord.midi;
        for (let k = 0; k < pitches.length; k++) {
          notes.push({
            t: startTick,
            d: dur,
            p: { midi: pitches[k] },
            v: Math.max(36, Math.min(velCap, baseVel - k * 3)),
            art: 'legato',
          });
        }
      }
    } else {
      for (let relBar = 0; relBar < sec.bars; relBar++) {
        const absBar = sec.startBar + relBar;
        const chord = voicedChords[absBar];
        if (!chord || !chord.midi) continue;
        const isLastBuildBar = sec.role === 'build' && relBar === sec.bars - 1;
        const dur = isLastBuildBar
          ? Math.max(barTicks - Math.floor(barTicks / 8), Math.floor(barTicks / 2))
          : barTicks;
        const startTick = relBar * barTicks;
        const pitches = sec.role === 'intro' ? chord.midi.slice(0, 3) : chord.midi;

        for (let k = 0; k < pitches.length; k++) {
          notes.push({
            t: startTick,
            d: dur,
            p: { midi: pitches[k] },
            v: Math.max(36, Math.min(110, baseVel - k * 3)),
            art: 'legato',
          });
        }
      }
    }

    if (notes.length === 0) {
      sectionOrders[sec.id] = [];
      continue;
    }

    const patternId = `p_pad_${sec.id}`;
    patterns.push({
      id: patternId,
      lengthTicks: sec.bars * barTicks,
      notes,
    });
    sectionOrders[sec.id] = [{ trackId: 'pad', patternId, atBar: 0, repeat: 1 }];
  }

  return { voicedChords, patterns, sectionOrders, metrics };
}
