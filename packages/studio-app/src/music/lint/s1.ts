/**
 * Law S1 lint: Gesture Over Literalism (Rule of 3 Focal Sounds & <= 4 onsets/s).
 *
 * Checks:
 *  - At most 3 simultaneous foreground streams (active within any 100 ms window)
 *  - Non-percussion, non-ostinato tracks remain <= 4 onsets per second
 */
import { SAMPLE_RATE, type Score, type Track } from '@sakugra/contracts';
import { expandScorePatterns, type RawExpandedNote } from '../compile/expandPatterns.ts';
import type { LintIssue } from './s0.ts';

const STREAM_WINDOW_SAMPLES = 4_800; // 100 ms at 48 kHz

/** Return true if a track acts as a foreground focal stream rather than a bed/ostinato. */
export function isForegroundTrack(track: Track): boolean {
  if (track.ostinato) return false;
  if (track.role === 'hero' || track.role === 'support') return true;
  if (track.role === 'bed') return false;
  return (
    track.mixRole === 'hero_impact' ||
    track.mixRole === 'lead' ||
    track.mixRole === 'vo' ||
    track.mixRole === 'support' ||
    track.mixRole === 'kick' ||
    track.mixRole === 'snare' ||
    track.mixRole === 'bass'
  );
}

function isPercussionTrack(track: Track): boolean {
  return (
    track.role === 'perc' ||
    track.mixRole === 'kick' ||
    track.mixRole === 'snare' ||
    track.mixRole === 'hats'
  );
}

/** Validate S1 stream count and onset density rules on `score`. */
export function lintS1(score: Score, preExpanded?: readonly (readonly RawExpandedNote[])[]): LintIssue[] {
  const issues: LintIssue[] = [];
  const expanded = preExpanded ?? expandScorePatterns(score);

  // 1. Check simultaneous foreground streams via sweep-line over [start, max(end, start + 100ms))
  interface SweepPoint {
    readonly sample: number;
    readonly delta: 1 | -1;
    readonly trackIndex: number;
  }
  const points: SweepPoint[] = [];
  for (let t = 0; t < score.song.tracks.length; t++) {
    const track = score.song.tracks[t];
    if (!isForegroundTrack(track)) continue;
    const notes = expanded[t] ?? [];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const s0 = n.startSample;
      const s1 = Math.max(n.endSample, n.startSample + STREAM_WINDOW_SAMPLES);
      points.push({ sample: s0, delta: 1, trackIndex: t });
      points.push({ sample: s1, delta: -1, trackIndex: t });
    }
  }

  // Process ends (-1) before starts (+1) at identical sample boundaries
  points.sort((a, b) => a.sample - b.sample || a.delta - b.delta);

  const activeCounts = new Int32Array(score.song.tracks.length);
  let activeTracks = 0;
  let maxSimultaneous = 0;
  let peakSample = 0;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (pt.delta === 1) {
      if (activeCounts[pt.trackIndex] === 0) activeTracks++;
      activeCounts[pt.trackIndex]++;
      if (activeTracks > maxSimultaneous) {
        maxSimultaneous = activeTracks;
        peakSample = pt.sample;
      }
    } else {
      activeCounts[pt.trackIndex]--;
      if (activeCounts[pt.trackIndex] === 0) activeTracks--;
    }
  }

  if (maxSimultaneous > 3) {
    issues.push({
      code: 'S1_TOO_MANY_FOREGROUND_STREAMS',
      law: 'S1',
      severity: 'error',
      message: `S1 violation: ${maxSimultaneous} simultaneous foreground streams at sample ${peakSample} (maximum 3).`,
      target: 'song.tracks',
    });
  }

  // 2. Check <= 4 onsets/sec per non-percussion, non-ostinato track (simultaneous chord tones count as 1 onset)
  for (let t = 0; t < score.song.tracks.length; t++) {
    const track = score.song.tracks[t];
    if (isPercussionTrack(track) || track.ostinato) continue;
    const rawNotes = expanded[t] ?? [];
    const onsetSamples: number[] = [];
    for (let i = 0; i < rawNotes.length; i++) {
      const s = rawNotes[i].startSample;
      if (onsetSamples.length === 0 || s !== onsetSamples[onsetSamples.length - 1]) {
        onsetSamples.push(s);
      }
    }
    if (onsetSamples.length <= 4) continue;

    let left = 0;
    let maxInWindow = 0;
    let peakStart = 0;
    for (let right = 0; right < onsetSamples.length; right++) {
      while (onsetSamples[right] - onsetSamples[left] >= SAMPLE_RATE) {
        left++;
      }
      const count = right - left + 1;
      if (count > maxInWindow) {
        maxInWindow = count;
        peakStart = onsetSamples[left];
      }
    }

    if (maxInWindow > 4) {
      issues.push({
        code: 'S1_ONSET_DENSITY_EXCEEDED',
        law: 'S1',
        severity: 'error',
        message: `S1 violation: track "${track.id}" has ${maxInWindow} onsets within 1 s at sample ${peakStart} (maximum 4 unless perc or ostinato).`,
        target: track.id,
      });
    }
  }

  return issues;
}
