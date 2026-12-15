/**
 * Symbolic 7-Token N-Gram Melodic Similarity Gate (`similarityGate.ts`).
 *
 * Advisory symbolic corpus check: extracts transposition-invariant and tempo-invariant
 * `(intervalSemis, rhythmRatioBucket)` tokens from melodic hero/lead tracks, forms 7-token
 * n-grams, applies integer IDF-like rarity weighting across the checked corpus, and flags
 * high-overlap matches for human review.
 *
 * Legal law: this gate NEVER returns `"cleared"`. Its only outcomes are
 * `'no_match_in_corpus'` and `'review'`, with an explicit disclaimer that a corpus check
 * is advisory and does not constitute legal clearance.
 */
import type { Score, Track } from '@sakugra/contracts';
import { expandScorePatterns, type RawExpandedNote } from '../compile/expandPatterns.ts';

export const SIMILARITY_NGRAM_SIZE = 7;
export const DEFAULT_SIMILARITY_REVIEW_THRESHOLD_PERMILLE = 350;

export interface MelodicToken {
  /** Signed semitone interval from the previous melodic note, clamped to `[-24, 24]`. */
  readonly intervalSemis: number;
  /** Quantized integer rhythm-ratio bucket in `[-4, 4]` comparing adjacent inter-onset intervals. */
  readonly rhythmRatioBucket: number;
  /** Canonical symbolic token key `${intervalSemis}:${rhythmRatioBucket}`. */
  readonly code: string;
}

export interface SimilarityCorpusEntry {
  readonly cueId: string;
  readonly score?: Score;
  readonly tokens?: readonly MelodicToken[];
  readonly ngrams?: readonly string[];
}

export interface SimilarityGateOptions {
  /** Rarity-weighted 7-gram overlap threshold in permille (`0..1000`, default `350`). */
  readonly reviewThresholdPermille?: number;
  /** N-gram window length (default `7`). */
  readonly ngramSize?: number;
}

export interface SimilarityGateResult {
  /** Strictly `'no_match_in_corpus' | 'review'` — never `'cleared'`. */
  readonly result: 'no_match_in_corpus' | 'review';
  /** Maximum rarity-weighted n-gram overlap across the corpus in permille (`0..1000`). */
  readonly maxOverlapPermille: number;
  /** Cue ID of the highest-overlap corpus entry (or `null` when overlap is 0). */
  readonly matchedCueId: string | null;
  /** Count of unique query n-grams matched in `matchedCueId`. */
  readonly matchedNgrams: number;
  /** Total unique n-grams extracted from the query score. */
  readonly totalNgrams: number;
  /** Explicit advisory note and legal non-clearance disclaimer. */
  readonly note: string;
}

function isPercussionTrack(track: Track): boolean {
  return (
    track.role === 'perc' ||
    track.mixRole === 'kick' ||
    track.mixRole === 'snare' ||
    track.mixRole === 'hats'
  );
}

function isHeroOrLeadTrack(track: Track): boolean {
  if (isPercussionTrack(track)) return false;
  return track.role === 'hero' || track.mixRole === 'lead';
}

/**
 * Quantize `currTicks / prevTicks` into deterministic integer buckets `[-4..4]` using exact
 * rational cross-multiplication (`curr * den <= prev * num`, zero transcendentals).
 */
export function quantizeRhythmRatioBucket(currTicks: number, prevTicks: number): number {
  const curr = Math.max(1, Math.round(currTicks));
  const prev = Math.max(1, Math.round(prevTicks));
  if (curr * 16 <= prev * 3) return -4; // <= 3/16 (~1/8x)
  if (curr * 8 <= prev * 3) return -3; // <= 3/8 (~1/4x)
  if (curr * 8 <= prev * 5) return -2; // <= 5/8 (~1/2x)
  if (curr * 8 <= prev * 7) return -1; // <= 7/8 (~3/4x)
  if (curr * 8 <= prev * 9) return 0; // <= 9/8 (~1x)
  if (curr * 8 <= prev * 13) return 1; // <= 13/8 (~1.5x)
  if (curr * 2 <= prev * 5) return 2; // <= 5/2 (~2x)
  if (curr * 2 <= prev * 9) return 3; // <= 9/2 (~4x)
  return 4; // > 4.5x
}

function collapseMonophonicTopLine(notes: readonly RawExpandedNote[]): RawExpandedNote[] {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort((a, b) => {
    if (a.startTick !== b.startTick) return a.startTick - b.startTick;
    return b.midiCents - a.midiCents;
  });
  const line: RawExpandedNote[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (line.length === 0 || cur.startTick !== line[line.length - 1].startTick) {
      line.push(cur);
    }
  }
  return line;
}

/**
 * Extract deterministic `(intervalSemis, rhythmRatioBucket)` melodic tokens from a `Score`'s
 * hero/lead tracks (falling back to non-percussion non-bed melodic tracks if no hero/lead exists).
 */
export function extractMelodicTokens(score: Score): MelodicToken[] {
  const expanded = expandScorePatterns(score);
  const selectedIndices: number[] = [];

  for (let t = 0; t < score.song.tracks.length; t++) {
    if (isHeroOrLeadTrack(score.song.tracks[t])) {
      selectedIndices.push(t);
    }
  }
  if (selectedIndices.length === 0) {
    for (let t = 0; t < score.song.tracks.length; t++) {
      const tr = score.song.tracks[t];
      if (!isPercussionTrack(tr) && tr.role !== 'bed') {
        selectedIndices.push(t);
      }
    }
  }

  const tokens: MelodicToken[] = [];
  for (let s = 0; s < selectedIndices.length; s++) {
    const trackNotes = collapseMonophonicTopLine(expanded[selectedIndices[s]] ?? []);
    if (trackNotes.length < 2) continue;

    for (let i = 1; i < trackNotes.length; i++) {
      const prev = trackNotes[i - 1];
      const cur = trackNotes[i];
      const rawSemi = Math.round((cur.midiCents - prev.midiCents) / 100);
      const intervalSemis = rawSemi < -24 ? -24 : rawSemi > 24 ? 24 : rawSemi;

      const ioiCurr = Math.max(1, cur.startTick - prev.startTick);
      const ioiPrev =
        i >= 2
          ? Math.max(1, prev.startTick - trackNotes[i - 2].startTick)
          : Math.max(1, prev.endTick - prev.startTick);
      const rhythmRatioBucket = quantizeRhythmRatioBucket(ioiCurr, ioiPrev);

      tokens.push({
        intervalSemis,
        rhythmRatioBucket,
        code: `${intervalSemis}:${rhythmRatioBucket}`,
      });
    }
  }

  return tokens;
}

/** Build ordered sliding-window `n`-token symbolic n-gram strings (default `n = 7`). */
export function extractMelodicNgrams(
  tokens: readonly MelodicToken[],
  n: number = SIMILARITY_NGRAM_SIZE,
): string[] {
  const size = Math.max(1, Math.floor(n));
  if (tokens.length < size) return [];
  const out: string[] = [];
  for (let i = 0; i <= tokens.length - size; i++) {
    let gram = tokens[i].code;
    for (let k = 1; k < size; k++) {
      gram += `|${tokens[i + k].code}`;
    }
    out.push(gram);
  }
  return out;
}

/** Pre-index a `Score` into a `SimilarityCorpusEntry` for fast repeated similarity checks. */
export function buildSimilarityCorpusEntry(
  cueId: string,
  score: Score,
  ngramSize: number = SIMILARITY_NGRAM_SIZE,
): SimilarityCorpusEntry {
  const tokens = extractMelodicTokens(score);
  const ngrams = extractMelodicNgrams(tokens, ngramSize);
  return { cueId, tokens, ngrams };
}

function resolveEntryNgramSet(entry: SimilarityCorpusEntry, ngramSize: number): Set<string> {
  if (entry.ngrams) return new Set(entry.ngrams);
  if (entry.tokens) return new Set(extractMelodicNgrams(entry.tokens, ngramSize));
  if (entry.score) return new Set(extractMelodicNgrams(extractMelodicTokens(entry.score), ngramSize));
  return new Set<string>();
}

/**
 * Run the advisory symbolic 7-token n-gram similarity gate against a corpus of Sakugra's
 * published cues and/or the user's prior scores.
 *
 * Uses integer IDF-like rarity weighting so distinctive melodic contours weigh more heavily
 * than common scalar cliches. Never returns `"cleared"`.
 */
export function checkMelodicSimilarity(
  score: Score,
  corpus: readonly SimilarityCorpusEntry[],
  opts?: SimilarityGateOptions,
): SimilarityGateResult {
  const ngramSize = Math.max(1, Math.floor(opts?.ngramSize ?? SIMILARITY_NGRAM_SIZE));
  const thresholdPermille = Math.max(
    1,
    Math.min(1000, Math.round(opts?.reviewThresholdPermille ?? DEFAULT_SIMILARITY_REVIEW_THRESHOLD_PERMILLE)),
  );

  const queryTokens = extractMelodicTokens(score);
  const queryNgrams = extractMelodicNgrams(queryTokens, ngramSize);
  const querySet = new Set<string>(queryNgrams);
  const totalNgrams = querySet.size;

  if (totalNgrams === 0 || corpus.length === 0) {
    return {
      result: 'no_match_in_corpus',
      maxOverlapPermille: 0,
      matchedCueId: null,
      matchedNgrams: 0,
      totalNgrams,
      note:
        totalNgrams === 0
          ? `Fewer than ${ngramSize} melodic interval tokens were extracted; no match found in checked corpus. This symbolic corpus check is advisory only and is not legal clearance.`
          : 'Checked corpus is empty; no match found in corpus. This symbolic corpus check is advisory only and is not legal clearance.',
    };
  }

  // Pre-build unique n-gram sets and document frequencies across the corpus for integer rarity weights.
  const entrySets: { readonly cueId: string; readonly set: Set<string> }[] = [];
  const docFreq = new Map<string, number>();

  for (let i = 0; i < corpus.length; i++) {
    const entry = corpus[i];
    const set = resolveEntryNgramSet(entry, ngramSize);
    entrySets.push({ cueId: entry.cueId, set });
    for (const gram of set) {
      docFreq.set(gram, (docFreq.get(gram) ?? 0) + 1);
    }
  }

  // Integer IDF-like rarity weight: rarer n-grams across the corpus receive higher weight.
  const totalDocs = corpus.length + 1;
  const weightOf = (gram: string): number => {
    const df = docFreq.get(gram) ?? 0;
    return Math.max(100, Math.round((1000 * (totalDocs + 1)) / (df + 1)));
  };

  let totalQueryWeight = 0;
  for (const gram of querySet) {
    totalQueryWeight += weightOf(gram);
  }

  let bestOverlapPermille = 0;
  let bestCueId: string | null = null;
  let bestMatchedCount = 0;

  for (let i = 0; i < entrySets.length; i++) {
    const { cueId, set } = entrySets[i];
    let matchedWeight = 0;
    let matchedCount = 0;
    for (const gram of querySet) {
      if (set.has(gram)) {
        matchedWeight += weightOf(gram);
        matchedCount += 1;
      }
    }
    const overlapPermille =
      totalQueryWeight > 0 ? Math.round((matchedWeight * 1000) / totalQueryWeight) : 0;

    if (
      overlapPermille > bestOverlapPermille ||
      (overlapPermille === bestOverlapPermille &&
        overlapPermille > 0 &&
        bestCueId !== null &&
        cueId < bestCueId)
    ) {
      bestOverlapPermille = overlapPermille;
      bestCueId = cueId;
      bestMatchedCount = matchedCount;
    }
  }

  if (bestOverlapPermille >= thresholdPermille && bestCueId !== null) {
    const pct = (bestOverlapPermille / 10).toFixed(1);
    return {
      result: 'review',
      maxOverlapPermille: bestOverlapPermille,
      matchedCueId: bestCueId,
      matchedNgrams: bestMatchedCount,
      totalNgrams,
      note: `Symbolic ${ngramSize}-token n-gram check flagged overlap with corpus cue "${bestCueId}" (${pct}% rarity-weighted overlap, ${bestMatchedCount}/${totalNgrams} unique n-grams). Human review required before release; this advisory corpus check is not legal clearance.`,
    };
  }

  return {
    result: 'no_match_in_corpus',
    maxOverlapPermille: bestOverlapPermille,
    matchedCueId: bestOverlapPermille > 0 ? bestCueId : null,
    matchedNgrams: bestMatchedCount,
    totalNgrams,
    note: `Symbolic ${ngramSize}-token n-gram corpus check found no match above threshold in ${corpus.length} checked cue(s). This is an advisory symbolic corpus check only and does not constitute legal clearance.`,
  };
}
