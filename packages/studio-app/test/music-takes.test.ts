/**
 * Phase 3 Slice 3A (`music-takes`) test suite:
 *  - `extractTapTempo`: 10 taps at ~120 BPM with 2 outliers > 15%, octave folding, warnings
 *  - `simplifyTensionCurve` & `extractConductedTake`: <= 32 integer knots, pinch drop + explicit 60..85% clamp notice
 *  - `detectF0Yin` & `extractNotesFromF0`: 48 kHz A4-C5-E5 melody +22 cents offset, A Aeolian 8th grid, octave shift
 *  - `audioMocapDirector`: full Cues 1..7 human run (with Cue 4 retake + octave fix) AND full fallback run
 *  - Purity (no forbidden Math/random/Date/localeCompare/Intl), < 35 KB cap, LF-only, repeat determinism
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLE_RATE,
  TAU,
  pow as detPow,
  sin as detSin,
} from '@sakugra/contracts';
import {
  AUDIO_MOCAP_CUE_NAMES,
  createAudioMocapState,
  nextCue,
} from '../src/music/audioMocapDirector.ts';
import {
  buildClickedNotesTake,
  detectF0Yin,
  extractConductedTake,
  extractNotesFromF0,
  extractTapTempo,
  shiftNotesOctave,
  simplifyTensionCurve,
} from '../src/music/takes/index.ts';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = join(THIS_DIR, '..', 'src', 'music');

const FORBIDDEN_PURITY_RE =
  /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

function stripCommentsAndStrings(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = i + 1 < n ? src[i + 1] : '';
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n) {
        if (src[i] === '*' && i + 1 < n && src[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      out += ' ';
      i++;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i + 1] === '\n' ? ' \n' : '  ';
          i += 2;
          continue;
        }
        const cur = src[i];
        out += cur === '\n' ? '\n' : ' ';
        i++;
        if (cur === quote) break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function synthMelodyPcm(
  notes: readonly { readonly hz: number; readonly durSec: number; readonly gapSec?: number }[],
  sampleRate = SAMPLE_RATE,
): Float32Array {
  let totalSamples = 0;
  for (const n of notes) {
    totalSamples += Math.round((n.durSec + (n.gapSec ?? 0)) * sampleRate);
  }
  const pcm = new Float32Array(totalSamples);
  let cursor = 0;
  for (const n of notes) {
    const durSamples = Math.round(n.durSec * sampleRate);
    const fadeSamples = Math.min(240, Math.floor(durSamples / 8));
    for (let i = 0; i < durSamples; i++) {
      const env =
        i < fadeSamples
          ? i / fadeSamples
          : i > durSamples - fadeSamples
            ? (durSamples - i) / fadeSamples
            : 1;
      const phase = (TAU * n.hz * i) / sampleRate;
      // Fundamental + subtle 2nd harmonic (like a hummed vowel)
      pcm[cursor + i] = env * (0.42 * detSin(phase) + 0.1 * detSin(2 * phase));
    }
    cursor += durSamples + Math.round((n.gapSec ?? 0) * sampleRate);
  }
  return pcm;
}

describe('Phase 3A: Tap-Tempo Extractor (tapTempo.ts)', () => {
  it('recovers exact 120 BPM (spq [24000, 1]) from 10 taps with 2 injected outliers > 15%', () => {
    // 9 intervals: 7 steady ~500 ms (120 BPM) + 2 outliers (800 ms = +60%, 920 ms = +84%)
    const taps = [0, 800, 1302, 1800, 2299, 2801, 3300, 3798, 4300, 5220];
    const resA = extractTapTempo(taps, { minBpm: 60, maxBpm: 150 });
    const resB = extractTapTempo(taps, { minBpm: 60, maxBpm: 150 });

    expect(resA).toEqual(resB);
    expect(resA.droppedOutliers).toEqual([800, 920]);
    expect(resA.keptIntervals).toHaveLength(7);
    expect(resA.rawBpmMilli).toBeGreaterThanOrEqual(119_500);
    expect(resA.rawBpmMilli).toBeLessThanOrEqual(120_500);
    expect(resA.suggestedBpm).toBe(120);
    expect(resA.suggestedSpq).toEqual([24000, 1]);
    expect(resA.warnings).toEqual([]);
    expect(resA.takeRef.kind).toBe('tap');
    expect(resA.takeRef.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('warns under 8 taps, rejects < 4 taps, and folds half/double-time into bounds', () => {
    expect(() => extractTapTempo([0, 500, 1000])).toThrow(/at least 4 taps/);

    // 5 taps at 240 BPM (250 ms) folded down to 120 BPM inside [60, 150]
    const fast = extractTapTempo([0, 250, 500, 750, 1000], { minBpm: 60, maxBpm: 150 });
    expect(fast.rawBpmMilli).toBe(240_000);
    expect(fast.foldedBpmMilli).toBe(120_000);
    expect(fast.suggestedBpm).toBe(120);
    expect(fast.warnings).toHaveLength(1);
  });
});

describe('Phase 3A: Tension Curve Simplifier & Conducted Hand Mocap (curve.ts)', () => {
  it('reduces 120 noisy points into <= 32 integer Permille knots preserving endpoints & ascending X', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i < 120; i++) {
      const x = i / 119;
      const base = 0.2 + 0.7 * detSin((TAU * x) / 2);
      const jitter = ((i % 5) - 2) * 0.015;
      pts.push([x, Math.max(0, Math.min(1, base + jitter))]);
    }
    const res = simplifyTensionCurve(pts, 32);

    expect(res.knots.length).toBeGreaterThanOrEqual(3);
    expect(res.knots.length).toBeLessThanOrEqual(32);
    expect(res.knots[0][0]).toBe(0);
    expect(res.knots[res.knots.length - 1][0]).toBe(1000);
    for (let i = 0; i < res.knots.length; i++) {
      const [kx, ky] = res.knots[i];
      expect(Number.isInteger(kx)).toBe(true);
      expect(Number.isInteger(ky)).toBe(true);
      expect(kx).toBeGreaterThanOrEqual(0);
      expect(kx).toBeLessThanOrEqual(1000);
      expect(ky).toBeGreaterThanOrEqual(0);
      expect(ky).toBeLessThanOrEqual(1000);
      if (i > 0) {
        expect(kx).toBeGreaterThan(res.knots[i - 1][0]);
      }
    }
    expect(res.takeRef.kind).toBe('curve');
    expect(res.takeRef.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('extracts 1-Euro smoothed conducted curve and explicitly clamps out-of-window pinch drops', () => {
    // 120 frames with pinch gesture at frame 108 (~90.8%, outside 60..85%) -> clamped to 850
    const framesLate = Array.from({ length: 120 }, (_, f) => ({
      frame: f,
      palmHeight01: 0.25 + 0.6 * (f / 119) + ((f % 3) - 1) * 0.02,
      pinchRatio01: f >= 107 && f <= 109 ? (f === 108 ? 0.08 : 0.2) : 0.85,
    }));
    const lateRes = extractConductedTake(framesLate);
    expect(lateRes.pinchDetected).toBe(true);
    expect(lateRes.rawDropFrame).toBe(108);
    expect(lateRes.clampedDropPctPermille).toBe(850);
    expect(lateRes.wasClamped).toBe(true);
    expect(lateRes.snapNotice).toMatch(/clamped/i);
    expect(lateRes.takeRef.kind).toBe('conduct');
    expect(lateRes.knots.length).toBeLessThanOrEqual(32);

    // Pinch inside 60..85% at frame 80 (~67.2%) -> not clamped
    const framesInWindow = Array.from({ length: 120 }, (_, f) => ({
      frame: f,
      palmHeight01: 0.2 + 0.6 * detSin((TAU * f) / 240),
      pinchRatio01: f === 80 ? 0.09 : 0.82,
    }));
    const okRes = extractConductedTake(framesInWindow);
    expect(okRes.pinchDetected).toBe(true);
    expect(okRes.rawDropFrame).toBe(80);
    expect(okRes.wasClamped).toBe(false);
    expect(okRes.clampedDropPctPermille).toBeGreaterThanOrEqual(600);
    expect(okRes.clampedDropPctPermille).toBeLessThanOrEqual(850);
  });
});

describe('Phase 3A: YIN F0 Detector & Scale/Grid Quantizer (yin.ts + notesFromF0.ts)', () => {
  it('detects A4-C5-E5 melody at 48 kHz within +-15 cents, removes +22 cents offset, snaps to A Aeolian 8th grid, and shifts octaves', () => {
    const sharpFactor = detPow(2, 22 / 1200);
    const a4Sharp = 440 * sharpFactor;
    const c5Sharp = 523.25113 * sharpFactor;
    const e5Sharp = 659.25511 * sharpFactor;

    const pcm = synthMelodyPcm([
      { hz: a4Sharp, durSec: 0.45, gapSec: 0.05 }, // beat 0 (t = 0)
      { hz: c5Sharp, durSec: 0.45, gapSec: 0.05 }, // beat 1 (t = 960)
      { hz: e5Sharp, durSec: 0.45, gapSec: 0.05 }, // beat 2 (t = 1920)
    ]);

    const yinFrames = detectF0Yin(pcm);
    expect(yinFrames.length).toBeGreaterThan(100);

    // Verify F0 accuracy within +-15 cents on voiced interior frames of first note (A4 + 22c)
    const firstNoteVoiced = yinFrames.filter(
      (f) => f.voiced && f.timeMs >= 50 && f.timeMs <= 400,
    );
    expect(firstNoteVoiced.length).toBeGreaterThan(20);
    for (const f of firstNoteVoiced) {
      const ratio = f.f0Hz / a4Sharp;
      // Within +-15 cents => 2^(-15/1200) .. 2^(+15/1200) (~0.99137 .. 1.00870)
      expect(ratio).toBeGreaterThan(0.9913);
      expect(ratio).toBeLessThan(1.0088);
    }

    // Extract notes in A Aeolian (tonicPc = 9) at 120 BPM (spq = [24000, 1])
    const extracted = extractNotesFromF0(yinFrames, {
      spq: [24000, 1],
      tonicPc: 9,
      mode: 'aeolian',
      bars: 2,
    });

    expect(extracted.tuningOffsetCents).toBeGreaterThanOrEqual(20);
    expect(extracted.tuningOffsetCents).toBeLessThanOrEqual(24);
    expect(extracted.notes).toHaveLength(3);
    expect(extracted.notes.map((n) => ('midi' in n.p ? n.p.midi : -1))).toEqual([69, 72, 76]);
    for (const n of extracted.notes) {
      expect(n.t % (PPQ / 2)).toBe(0);
      expect(n.d % (PPQ / 2)).toBe(0);
      expect(n.d).toBeGreaterThanOrEqual(PPQ / 2);
    }
    expect(extracted.takeRef.kind).toBe('hum');

    // One-click octave fix (+-12 semitones)
    const down = shiftNotesOctave(extracted.notes, -1);
    const up = shiftNotesOctave(extracted.notes, 1);
    expect(down.map((n) => ('midi' in n.p ? n.p.midi : -1))).toEqual([57, 60, 64]);
    expect(up.map((n) => ('midi' in n.p ? n.p.midi : -1))).toEqual([81, 84, 88]);
  });

  it('builds quantized scale-snapped clicked notes for fallback input', () => {
    const clicked = buildClickedNotesTake(
      [
        { step8th: 0, midi: 69, durSteps: 2 },
        { step8th: 2, midi: 70, durSteps: 2 }, // Bb4 snaps into A Aeolian (A4=69 or B4=71)
        { step8th: 4, midi: 72, durSteps: 2 },
        { step8th: 6, midi: 76, durSteps: 2 },
      ],
      9,
      'aeolian',
    );
    expect(clicked.notes).toHaveLength(4);
    expect(clicked.notes[0].t).toBe(0);
    expect(clicked.notes[1].t).toBe(960);
    expect(clicked.takeRef.kind).toBe('midi');
  });
});

describe('Phase 3A: Coached 7-Cue Audio Mocap Director (audioMocapDirector.ts)', () => {
  it('walks Cues 1..7 with real human inputs including Cue 4 retake + octave fix and explicit drop snap notice', () => {
    const init = createAudioMocapState({ visualCartridgeId: 'B07', totalFrames: 1440 });
    expect(init.cueIndex).toBe(1);

    // Cue 1: S0 rejects 8-word arc without advancing, then accepts valid 6-word arc
    const badArc = nextCue(init, { arc: 'one two three four five six seven eight' });
    expect(badArc.cueIndex).toBe(1);
    expect((badArc.result as { ok: boolean }).ok).toBe(false);

    const c1 = nextCue(badArc.state, { arc: 'ink dries, breath held, bell breaks' });
    expect(c1.cueIndex).toBe(1);
    expect(c1.cueName).toBe('feeling');
    expect(c1.options).toEqual(['keep', 'retake']);
    const c1Keep = nextCue(c1.state, { action: 'keep' });

    // Cue 2: Palette (2 paired cartridges offered)
    expect(c1Keep.cueIndex).toBe(2);
    expect(c1Keep.cueName).toBe('palette');
    const c2Preview = c1Keep.result as { pairedCartridges: readonly { id: string }[] };
    expect(c2Preview.pairedCartridges).toHaveLength(2);
    const c2 = nextCue(c1Keep.state, { cartridgeId: 'S-B1' });
    expect(c2.cueIndex).toBe(2);
    const c2Keep = nextCue(c2.state, { action: 'keep' });

    // Cue 3: Pulse (tap tempo at 120 BPM)
    expect(c2Keep.cueIndex).toBe(3);
    expect(c2Keep.cueName).toBe('pulse');
    const taps = [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000];
    const c3 = nextCue(c2Keep.state, { tapTimesMs: taps });
    expect((c3.result as { bpm: number }).bpm).toBe(120);
    const c3Keep = nextCue(c3.state, { action: 'keep' });

    // Cue 4: Hook (hummed A4-C5-E5, then retake with one-click -1 octave fix!)
    expect(c3Keep.cueIndex).toBe(4);
    expect(c3Keep.cueName).toBe('hook');
    const humPcm = synthMelodyPcm([
      { hz: 440, durSec: 0.45, gapSec: 0.05 },
      { hz: 523.25, durSec: 0.45, gapSec: 0.05 },
      { hz: 659.25, durSec: 0.45, gapSec: 0.05 },
    ]);
    const c4 = nextCue(c3Keep.state, { humPcm, tonicPc: 9, mode: 'aeolian' });
    expect(c4.cueIndex).toBe(4);
    const origMidis = (c4.result as { notes: readonly { p: { midi: number } }[] }).notes.map(
      (n) => n.p.midi,
    );
    expect(origMidis).toEqual([69, 72, 76]);

    const c4Retake = nextCue(c4.state, { action: 'retake', octaveShift: -1 });
    expect(c4Retake.cueIndex).toBe(4);
    expect(c4Retake.cueName).toBe('hook');
    const fixedMidis = (c4Retake.result as { notes: readonly { p: { midi: number } }[] }).notes.map(
      (n) => n.p.midi,
    );
    expect(fixedMidis).toEqual([57, 60, 64]);
    const c4Keep = nextCue(c4Retake.state, { action: 'keep' });

    // Cue 5: Shape (conducted hand mocap with pinch near 90% -> clamps explicitly)
    expect(c4Keep.cueIndex).toBe(5);
    expect(c4Keep.cueName).toBe('shape');
    const conductFrames = Array.from({ length: 120 }, (_, f) => ({
      frame: f,
      palmHeight01: 0.2 + 0.65 * (f / 119),
      pinchRatio01: f === 108 ? 0.08 : 0.85,
    }));
    const c5 = nextCue(c4Keep.state, { conductFrames });
    expect(c5.cueIndex).toBe(5);
    const c5Keep = nextCue(c5.state, { action: 'keep' });

    // Cue 6: Drop confirmation (clamped + snapped to downbeat with non-silent snapNotice)
    expect(c5Keep.cueIndex).toBe(6);
    expect(c5Keep.cueName).toBe('drop');
    const c6 = nextCue(c5Keep.state, { confirmDrop: true });
    const dropRes = c6.result as {
      requestedFrame: number;
      snappedFrame: number;
      snappedBar: number;
      wasClamped: boolean;
      snapNotice: string;
    };
    expect(dropRes.wasClamped).toBe(true);
    expect(dropRes.snappedFrame).toBeGreaterThanOrEqual(Math.ceil(1440 * 0.6));
    expect(dropRes.snappedFrame).toBeLessThanOrEqual(Math.floor(1440 * 0.85));
    expect(dropRes.snappedBar).toBeGreaterThanOrEqual(6);
    expect(dropRes.snapNotice.length).toBeGreaterThan(20);
    const c6Keep = nextCue(c6.state, { action: 'keep' });

    // Cue 7: Choose Take A / Take B and approve
    expect(c6Keep.cueIndex).toBe(7);
    expect(c6Keep.cueName).toBe('choose');
    expect(c6Keep.options).toEqual(['approve', 'retake']);
    const c7 = nextCue(c6Keep.state, { takeChoice: 'B' });
    expect(c7.done).toBe(false);
    const c7Done = nextCue(c7.state, { action: 'approve' });
    expect(c7Done.done).toBe(true);
    expect(c7Done.summary).toBeDefined();
    expect(c7Done.summary!.authorship).toBe('human');
    expect(c7Done.summary!.takeChoice).toBe('B');
    expect(c7Done.summary!.takes.map((t) => t.kind)).toEqual(['tap', 'hum', 'conduct']);
    expect(c7Done.summary!.hookNotes.map((n) => ('midi' in n.p ? n.p.midi : -1))).toEqual([
      57, 60, 64,
    ]);
  });

  it('lets a non-musician complete Cues 1..7 strictly via fallbacks', () => {
    let cur = createAudioMocapState({ totalFrames: 1440 });
    const visitedNames: string[] = [];

    for (let cue = 1; cue <= 7; cue++) {
      expect(cur.cueIndex).toBe(cue);
      visitedNames.push(AUDIO_MOCAP_CUE_NAMES[cue - 1]);
      const step = nextCue(cur, { useFallback: true });
      expect(step.cueIndex).toBe(cue);
      if (cue < 7) {
        expect(step.options).toEqual(['keep', 'retake']);
        const kept = nextCue(step.state, { action: 'keep' });
        cur = kept.state;
      } else {
        expect(step.options).toEqual(['approve', 'retake']);
        const approved = nextCue(step.state, { action: 'approve' });
        expect(approved.done).toBe(true);
        expect(approved.summary).toBeDefined();
        expect(approved.summary!.authorship).toBe('mixed');
        expect(approved.summary!.arc.length).toBeGreaterThan(0);
        expect(approved.summary!.tensionKnots.length).toBeGreaterThanOrEqual(2);
        expect(approved.summary!.hookNotes.length).toBeGreaterThanOrEqual(3);
        expect(approved.summary!.dropFrame).toBe(960);
      }
    }

    expect(visitedNames).toEqual([...AUDIO_MOCAP_CUE_NAMES]);
  });
});

describe('Phase 3A: Purity, < 35 KB Cap, and LF-Only Line Endings', () => {
  const TARGET_FILES = [
    join(SRC_ROOT, 'takes', 'tapTempo.ts'),
    join(SRC_ROOT, 'takes', 'curve.ts'),
    join(SRC_ROOT, 'takes', 'yin.ts'),
    join(SRC_ROOT, 'takes', 'notesFromF0.ts'),
    join(SRC_ROOT, 'takes', 'index.ts'),
    join(SRC_ROOT, 'audioMocapDirector.ts'),
    join(THIS_DIR, 'music-takes.test.ts'),
  ];

  it('passes zero forbidden math/random/Date/localeCompare/Intl, < 35 KB cap, and LF endings', () => {
    for (const filePath of TARGET_FILES) {
      const sizeBytes = statSync(filePath).size;
      expect(sizeBytes, `${filePath} exceeds 35 KB`).toBeLessThan(35 * 1024);

      const content = readFileSync(filePath, 'utf8');
      expect(content.includes('\r\n'), `${filePath} contains CRLF`).toBe(false);

      const stripped = stripCommentsAndStrings(content);
      const matches = stripped.match(FORBIDDEN_PURITY_RE);
      expect(matches, `${filePath} purity violation: ${matches?.join(', ')}`).toBeNull();
    }
  });
});
