/**
 * Canonical 24-bit PCM hashing (`sakugra.pcm/1`) and bar-level stem Merkle tree (`sakugra.merkle.leaf/1`).
 *
 * Pure deterministic SHA-256 over canonical `s24le` PCM slices with lexicographical `<`/`>` ordering
 * (never `localeCompare`). Supports edit-locality proofs and MCP bar-diff reporting.
 */
import { SAMPLE_RATE, clamp, sha256Hex, utf8 } from '@sakugra/contracts';
import { encodePcmS24le, type AudioSampleBuffer } from './wav24.ts';

export interface StereoPcmInput {
  readonly l: AudioSampleBuffer;
  readonly r: AudioSampleBuffer;
}

export interface BarMerkleLeaf {
  readonly stemId: string;
  readonly bar: number;
  readonly hash: string;
}

export interface BarMerkleTree {
  readonly chunk: 'bar';
  readonly leaves: readonly BarMerkleLeaf[];
  readonly root: string;
}

const EMPTY_MERKLE_ROOT = sha256Hex(utf8('sakugra.merkle.empty/1'));

/** Canonical code-unit lexicographical string comparator (never `localeCompare`). */
function compareCanonical(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Concatenate two byte arrays without Node `Buffer` dependency. */
function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * Compute canonical SHA-256 hex digest over `sakugra.pcm/1\n<sampleRate>\n2\ns24le\n<frames>\n`
 * concatenated with canonical interleaved 24-bit little-endian stereo PCM bytes.
 */
export function hashCanonicalPcm24(
  l: AudioSampleBuffer,
  r: AudioSampleBuffer,
  sampleRate: number = SAMPLE_RATE,
): string {
  const frames = Math.min(l.length, r.length);
  const header = utf8(`sakugra.pcm/1\n${sampleRate}\n2\ns24le\n${frames}\n`);
  const pcm = encodePcmS24le(l, r);
  return sha256Hex(concatBytes(header, pcm));
}

/**
 * Resolve bar boundary intervals `[barStart, barEnd)` from a monotonic sample-offset list.
 * Supports both explicit `[start0, ..., end]` lists and start-only `[start0, ..., startN-1]` lists.
 */
function resolveBarIntervals(
  barBoundaries: readonly number[],
  maxStemLen: number,
): readonly (readonly [number, number])[] {
  if (barBoundaries.length === 0) return [];
  const bounds: number[] = [];
  for (let i = 0; i < barBoundaries.length; i++) {
    bounds.push(barBoundaries[i]);
  }
  if (bounds[bounds.length - 1] < maxStemLen) {
    bounds.push(maxStemLen);
  }
  if (bounds.length < 2) return [];
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const start = Math.max(0, Math.floor(bounds[i]));
    const end = Math.max(start, Math.floor(bounds[i + 1]));
    intervals.push([start, end]);
  }
  return intervals;
}

/**
 * Build a deterministic binary SHA-256 Merkle tree over per-stem, per-bar canonical `s24le` PCM slices.
 *
 * Stem IDs are sorted canonically with `<`/`>`. Each leaf hashes:
 * `sakugra.merkle.leaf/1\n<stemId>\n<bar>\n` + `s24le` bytes of `[barStart, barEnd)`.
 * Odd tree levels duplicate the last node. Empty leaf sets hash `sakugra.merkle.empty/1`.
 */
export function computeBarMerkleTree(
  stems: Readonly<Record<string, { readonly l: Float64Array; readonly r: Float64Array }>>,
  barBoundaries: readonly number[],
  sampleRate: number = SAMPLE_RATE,
): BarMerkleTree {
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new Error(`computeBarMerkleTree: invalid sampleRate ${sampleRate}`);
  }
  const stemIds = Object.keys(stems).sort(compareCanonical);
  if (stemIds.length === 0 || barBoundaries.length === 0) {
    return { chunk: 'bar', leaves: [], root: EMPTY_MERKLE_ROOT };
  }

  let maxStemLen = 0;
  for (const id of stemIds) {
    const s = stems[id];
    const len = Math.min(s.l.length, s.r.length);
    if (len > maxStemLen) maxStemLen = len;
  }

  const intervals = resolveBarIntervals(barBoundaries, maxStemLen);
  if (intervals.length === 0) {
    return { chunk: 'bar', leaves: [], root: EMPTY_MERKLE_ROOT };
  }

  const leaves: BarMerkleLeaf[] = [];
  for (const stemId of stemIds) {
    const stem = stems[stemId];
    const stemLen = Math.min(stem.l.length, stem.r.length);
    for (let bar = 0; bar < intervals.length; bar++) {
      const start = clamp(intervals[bar][0], 0, stemLen);
      const end = clamp(intervals[bar][1], start, stemLen);
      const header = utf8(`sakugra.merkle.leaf/1\n${stemId}\n${bar}\n`);
      const pcm = encodePcmS24le(stem.l.subarray(start, end), stem.r.subarray(start, end));
      const hash = sha256Hex(concatBytes(header, pcm));
      leaves.push({ stemId, bar, hash });
    }
  }

  if (leaves.length === 0) {
    return { chunk: 'bar', leaves: [], root: EMPTY_MERKLE_ROOT };
  }

  let level: string[] = leaves.map((leaf) => leaf.hash);
  while (level.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      nextLevel.push(sha256Hex(utf8(`sakugra.merkle.node/1\n${left}\n${right}\n`)));
    }
    level = nextLevel;
  }

  return { chunk: 'bar', leaves, root: level[0] };
}

/**
 * Diff two bar Merkle trees and return canonically sorted `<stemId>:<bar>` keys for every
 * modified, added, or removed leaf.
 */
export function diffBarMerkle(prev: BarMerkleTree, next: BarMerkleTree): string[] {
  const prevMap = new Map<string, string>();
  const nextMap = new Map<string, string>();
  const entries = new Map<string, { readonly stemId: string; readonly bar: number }>();

  for (const leaf of prev.leaves) {
    const key = `${leaf.stemId}:${leaf.bar}`;
    prevMap.set(key, leaf.hash);
    entries.set(key, { stemId: leaf.stemId, bar: leaf.bar });
  }
  for (const leaf of next.leaves) {
    const key = `${leaf.stemId}:${leaf.bar}`;
    nextMap.set(key, leaf.hash);
    entries.set(key, { stemId: leaf.stemId, bar: leaf.bar });
  }

  const changed: { readonly key: string; readonly stemId: string; readonly bar: number }[] = [];
  for (const [key, meta] of entries) {
    if (prevMap.get(key) !== nextMap.get(key)) {
      changed.push({ key, stemId: meta.stemId, bar: meta.bar });
    }
  }

  changed.sort((a, b) => {
    const c = compareCanonical(a.stemId, b.stemId);
    return c !== 0 ? c : a.bar - b.bar;
  });

  return changed.map((item) => item.key);
}
