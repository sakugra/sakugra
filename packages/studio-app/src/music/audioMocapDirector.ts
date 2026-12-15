/**
 * Coached 7-Cue Audio Mocap Director Reducer (`music/audioMocapDirector.ts`).
 *
 * Pure immutable state machine walking a performer through §5.4's 7 cues one at a time:
 *   1. `feeling` : <= 7-word arc (S0 linted) or preset fallback
 *   2. `palette` : 1 of 2 paired sonic cartridges for `visualCartridgeId` or default
 *   3. `pulse`   : human tap tempo (`extractTapTempo`) or BPM field / cartridge default fallback
 *   4. `hook`    : hummed F0 (`detectF0Yin` + `extractNotesFromF0` + octave fix) or 3..8 clicked notes
 *   5. `shape`   : drawn tension curve (`simplifyTensionCurve`), conducted hand mocap (`extractConductedTake`), or template
 *   6. `drop`    : explicit 60..85% clamp + nearest downbeat snap (`snapNotice` always shown, never silent)
 *   7. `choose`  : Take A / Take B selection and final approval emitting frozen integers + `ScoreTakeRef[]`
 */
import {
  PPQ,
  SAMPLES_PER_FRAME,
  clamp,
  sampleToFrame,
  tickToSample,
  type ModeName,
  type NoteEvent,
  type Permille,
  type ScoreAuthorship,
  type ScoreKey,
  type ScoreTakeRef,
  type TempoSeg,
} from '@sakugra/contracts';
import { S_A1_CHROME_HALO } from './cartridges/chromeHalo.ts';
import { S_B1_BURIN_FELT } from './cartridges/burinFelt.ts';
import { S_C1_PHOSPHOR_BREAK } from './cartridges/phosphorBreak.ts';
import { S_D1_NOIR_WIDESCREEN } from './cartridges/noirWidescreen.ts';
import { S_E1_LIMINAL_HUSH } from './cartridges/liminalHush.ts';
import { S_F1_GILDED_GRID } from './cartridges/gildedGrid.ts';
import { countArcWords } from './lint/s0.ts';
import { FRAME_LOCKED_TEMPOS, bpmToSpq } from './syncSolve.ts';
import {
  extractConductedTake,
  simplifyTensionCurve,
  type ConductedFrameInput,
  type ConductedTakeResult,
  type SimplifyCurveResult,
} from './takes/curve.ts';
import {
  buildClickedNotesTake,
  extractNotesFromF0,
  shiftNotesOctave,
  type ClickedNoteInput,
} from './takes/notesFromF0.ts';
import { extractTapTempo, type TapTempoResult } from './takes/tapTempo.ts';
import { detectF0Yin, type YinFrame } from './takes/yin.ts';

export const AUDIO_MOCAP_CUE_NAMES = [
  'feeling',
  'palette',
  'pulse',
  'hook',
  'shape',
  'drop',
  'choose',
] as const;

export type AudioMocapCueName = (typeof AUDIO_MOCAP_CUE_NAMES)[number];
export type AudioMocapCueIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type AudioMocapAction = 'keep' | 'retake' | 'approve';

export const PRESET_FEELING_ARCS: readonly string[] = [
  'ink dries, breath held, bell breaks',
  'quiet pulse rises, brass ring shatters',
  'held breath splits into gilded light',
];

const TEMPLATE_TENSION_KNOTS: readonly (readonly [Permille, Permille])[] = [
  [0, 220],
  [250, 400],
  [500, 620],
  [667, 920],
  [833, 520],
  [1000, 300],
];

interface CartridgeEntry {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly tier: string;
  readonly tempo: { readonly minBpm: number; readonly maxBpm: number; readonly picksBpm: readonly number[] };
  readonly modes: readonly ModeName[];
  readonly defaultTonicPcs: readonly number[];
  readonly accents?: Readonly<Record<string, { readonly tempoPickBpm?: number }>>;
}

const SONIC_CATALOG: Readonly<Record<string, CartridgeEntry>> = {
  'S-A1': S_A1_CHROME_HALO,
  'S-B1': S_B1_BURIN_FELT,
  'S-C1': S_C1_PHOSPHOR_BREAK,
  'S-D1': S_D1_NOIR_WIDESCREEN,
  'S-E1': S_E1_LIMINAL_HUSH,
  'S-F1': S_F1_GILDED_GRID,
};

export interface SonicPaletteOption {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly tier: string;
}

export interface DropConfirmResult {
  readonly requestedFrame: number;
  readonly clampedFrame: number;
  readonly snappedFrame: number;
  readonly snappedBar: number;
  readonly snappedPctPermille: Permille;
  readonly wasClamped: boolean;
  readonly wasSnapped: boolean;
  readonly snapNotice: string;
}

export interface AudioMocapSummary {
  readonly arc: string;
  readonly cartridgeId: string;
  readonly visualCartridgeId?: string;
  readonly bpm: number;
  readonly spq: readonly [num: number, den: number];
  readonly key: ScoreKey;
  readonly tensionKnots: readonly (readonly [Permille, Permille])[];
  readonly hookNotes: readonly NoteEvent[];
  readonly dropFrame: number;
  readonly dropBar: number;
  readonly takeChoice: 'A' | 'B';
  readonly takes: readonly ScoreTakeRef[];
  readonly authorship: Extract<ScoreAuthorship, 'human' | 'mixed'>;
}

export interface AudioMocapState {
  readonly visualCartridgeId?: string;
  readonly totalFrames: number;
  readonly cueIndex: AudioMocapCueIndex;
  readonly phase: 'awaiting_input' | 'awaiting_confirm' | 'done';
  readonly done: boolean;
  readonly arc?: string;
  readonly arcIsHuman?: boolean;
  readonly cartridgeId?: string;
  readonly paletteIsHuman?: boolean;
  readonly bpm?: number;
  readonly spq?: readonly [num: number, den: number];
  readonly tapTakeRef?: ScoreTakeRef;
  readonly tapResult?: TapTempoResult;
  readonly pulseIsHuman?: boolean;
  readonly key?: ScoreKey;
  readonly hookNotes?: readonly NoteEvent[];
  readonly hookTakeRef?: ScoreTakeRef;
  readonly lastHumFrames?: readonly YinFrame[];
  readonly lastTuningOffsetCents?: number;
  readonly hookOctaveShift: number;
  readonly hookIsHuman?: boolean;
  readonly tensionKnots?: readonly (readonly [Permille, Permille])[];
  readonly shapeTakeRef?: ScoreTakeRef;
  readonly shapePeakPermille?: Permille;
  readonly conductedResult?: ConductedTakeResult;
  readonly shapeIsHuman?: boolean;
  readonly dropResult?: DropConfirmResult;
  readonly takeChoice?: 'A' | 'B';
  readonly pendingResult?: unknown;
  readonly summary?: AudioMocapSummary;
}

export interface AudioMocapInput {
  readonly action?: AudioMocapAction;
  readonly useFallback?: boolean;
  // Cue 1: feeling
  readonly arc?: string;
  readonly presetIndex?: number;
  // Cue 2: palette
  readonly cartridgeId?: string;
  // Cue 3: pulse
  readonly tapTimesMs?: readonly number[];
  readonly bpm?: number;
  // Cue 4: hook
  readonly humPcm?: Float32Array | Float64Array;
  readonly sampleRate?: number;
  readonly octaveShift?: -1 | 0 | 1;
  readonly clickedNotes?: readonly ClickedNoteInput[];
  readonly tonicPc?: number;
  readonly mode?: ModeName;
  // Cue 5: shape
  readonly curvePoints?: readonly (readonly [number, number])[];
  readonly conductFrames?: readonly ConductedFrameInput[];
  readonly pinchThreshold?: number;
  // Cue 6: drop
  readonly dropFrame?: number;
  readonly confirmDrop?: boolean;
  // Cue 7: choose
  readonly takeChoice?: 'A' | 'B';
}

export interface AudioMocapStepResult {
  readonly state: AudioMocapState;
  readonly cueIndex: AudioMocapCueIndex;
  readonly cueName: AudioMocapCueName;
  readonly instruction: string;
  readonly result: unknown;
  readonly options: readonly ('keep' | 'retake')[] | readonly ('approve' | 'retake')[];
  readonly done: boolean;
  readonly summary?: AudioMocapSummary;
}

function getPairedSonicIds(visualCartridgeId?: string): readonly [string, string] {
  const code = (visualCartridgeId ?? '').trim().toUpperCase();
  const group = code.length > 0 ? code[0] : '';
  if (group === 'A') return ['S-A1', 'S-C1'];
  if (group === 'B') return ['S-B1', 'S-C1'];
  if (group === 'C') return ['S-C1', 'S-B1'];
  if (group === 'D') return ['S-D1', 'S-B1'];
  if (group === 'E') return ['S-E1', 'S-B1'];
  if (group === 'F') return ['S-F1', 'S-A1'];
  return ['S-B1', 'S-C1'];
}

function toPaletteOptions(visualCartridgeId?: string): readonly SonicPaletteOption[] {
  return getPairedSonicIds(visualCartridgeId).map((id) => {
    const c = SONIC_CATALOG[id];
    return { id: c.id, title: c.title, group: c.group, tier: c.tier };
  });
}

function resolveSpqForBpm(bpm: number): readonly [num: number, den: number] {
  const rounded = Math.round(bpm);
  for (let i = 0; i < FRAME_LOCKED_TEMPOS.length; i++) {
    if (FRAME_LOCKED_TEMPOS[i].bpm === rounded) {
      return FRAME_LOCKED_TEMPOS[i].spq;
    }
  }
  return bpmToSpq(rounded);
}

function cueInstruction(cueIndex: AudioMocapCueIndex, state: AudioMocapState): string {
  if (cueIndex === 1) {
    return 'Cue 1 (Feeling): Write your feeling-first arc in 7 words or fewer (or use a preset arc).';
  }
  if (cueIndex === 2) {
    const opts = toPaletteOptions(state.visualCartridgeId);
    return `Cue 2 (Palette): Pick 1 of 2 paired sonic cartridges (${opts[0].id} ${opts[0].title} or ${opts[1].id} ${opts[1].title}).`;
  }
  if (cueIndex === 3) {
    const cart = SONIC_CATALOG[state.cartridgeId ?? 'S-B1'] ?? S_B1_BURIN_FELT;
    return `Cue 3 (Pulse): Tap 8+ beats (${cart.tempo.minBpm}..${cart.tempo.maxBpm} BPM) or enter a BPM value.`;
  }
  if (cueIndex === 4) {
    return 'Cue 4 (Hook): Hum 2 bars to the click (or place 3..8 clicked notes on the 8th-note grid).';
  }
  if (cueIndex === 5) {
    return 'Cue 5 (Shape): Draw a tension curve or conduct it with palm height + pinch (or use template).';
  }
  if (cueIndex === 6) {
    return 'Cue 6 (Drop): Confirm the drop marker (clamped to 60..85% and snapped to nearest downbeat).';
  }
  return 'Cue 7 (Choose): Audition Take A and Take B, then choose and approve to lock the score.';
}

function computeSnappedDrop(
  requestedFrame: number,
  totalFrames: number,
  spq: readonly [num: number, den: number],
  conductNoticePrefix?: string,
): DropConfirmResult {
  const totalSamples = totalFrames * SAMPLES_PER_FRAME;
  const minFrame = Math.ceil((totalFrames * 60) / 100);
  const maxFrame = Math.floor((totalFrames * 85) / 100);
  const clampedFrame = clamp(Math.round(requestedFrame), minFrame, maxFrame);
  const wasClamped = clampedFrame !== Math.round(requestedFrame);

  const barTicks = 4 * PPQ;
  const seg: TempoSeg = { tick: 0, sample: 0, spq };
  const idealFrame = Math.round((totalFrames * 2) / 3);

  let bestBar = -1;
  let bestFrame = clampedFrame;
  let bestDist = Infinity;
  let bestIdealDist = Infinity;

  for (let bar = 1; bar <= 512; bar++) {
    const s = tickToSample(seg, bar * barTicks);
    if (s >= totalSamples) break;
    if (s * 100 < totalSamples * 60 || s * 100 > totalSamples * 85) continue;
    const f = sampleToFrame(s);
    const dist = Math.abs(f - clampedFrame);
    const idealDist = Math.abs(f - idealFrame);
    if (dist < bestDist || (dist === bestDist && idealDist < bestIdealDist)) {
      bestDist = dist;
      bestIdealDist = idealDist;
      bestBar = bar;
      bestFrame = f;
    }
  }

  if (bestBar < 0) {
    // Fallback if clip is extremely short: keep clamped frame and estimate bar 1.
    bestBar = 1;
    bestFrame = clampedFrame;
  }

  const wasSnapped = bestFrame !== Math.round(requestedFrame);
  const reqPct = ((Math.round(requestedFrame) / totalFrames) * 100).toFixed(1);
  const snappedPctPermille = clamp(Math.round((bestFrame / totalFrames) * 1000), 0, 1000);
  const snapPct = (snappedPctPermille / 10).toFixed(1);

  const parts: string[] = [];
  if (conductNoticePrefix) {
    parts.push(conductNoticePrefix);
  }
  if (wasClamped) {
    parts.push(
      `Requested drop frame ${Math.round(requestedFrame)} (${reqPct}%) clamped into 60..85% window (frame ${clampedFrame}).`,
    );
  }
  parts.push(
    `Drop snapped to bar ${bestBar} downbeat at frame ${bestFrame} (${snapPct}% of ${totalFrames} frames).`,
  );

  return {
    requestedFrame: Math.round(requestedFrame),
    clampedFrame,
    snappedFrame: bestFrame,
    snappedBar: bestBar,
    snappedPctPermille,
    wasClamped,
    wasSnapped,
    snapNotice: parts.join(' '),
  };
}

function hasPayloadForCue(cueIndex: AudioMocapCueIndex, input: AudioMocapInput): boolean {
  if (input.useFallback) return true;
  if (cueIndex === 1) return input.arc !== undefined || input.presetIndex !== undefined;
  if (cueIndex === 2) return input.cartridgeId !== undefined;
  if (cueIndex === 3) return input.tapTimesMs !== undefined || input.bpm !== undefined;
  if (cueIndex === 4) {
    return (
      input.humPcm !== undefined ||
      input.clickedNotes !== undefined ||
      input.octaveShift !== undefined
    );
  }
  if (cueIndex === 5) return input.curvePoints !== undefined || input.conductFrames !== undefined;
  if (cueIndex === 6) return input.dropFrame !== undefined || input.confirmDrop !== undefined;
  return input.takeChoice !== undefined || input.action === 'approve';
}

function processCueInput(
  state: AudioMocapState,
  cueIndex: AudioMocapCueIndex,
  input: AudioMocapInput,
): { readonly nextState: AudioMocapState; readonly result: unknown; readonly valid: boolean } {
  if (cueIndex === 1) {
    let arc: string;
    let isHuman: boolean;
    if (input.arc !== undefined) {
      arc = input.arc.trim();
      isHuman = true;
    } else {
      const idx = Math.max(0, Math.min(PRESET_FEELING_ARCS.length - 1, input.presetIndex ?? 0));
      arc = PRESET_FEELING_ARCS[idx];
      isHuman = false;
    }
    const words = countArcWords(arc);
    if (arc.length === 0 || words === 0 || words > 7) {
      const errResult = {
        ok: false,
        arc,
        wordCount: words,
        error: `S0 requires 1..7 words in brief arc (got ${words}).`,
      };
      return {
        nextState: { ...state, phase: 'awaiting_input', pendingResult: errResult },
        result: errResult,
        valid: false,
      };
    }
    const res = { ok: true, arc, wordCount: words, usedFallback: !isHuman };
    return {
      nextState: {
        ...state,
        phase: 'awaiting_confirm',
        arc,
        arcIsHuman: isHuman,
        pendingResult: res,
      },
      result: res,
      valid: true,
    };
  }

  if (cueIndex === 2) {
    const paired = toPaletteOptions(state.visualCartridgeId);
    const chosenId = input.cartridgeId ?? paired[0].id;
    const found = SONIC_CATALOG[chosenId];
    if (!found) {
      const errResult = {
        ok: false,
        pairedCartridges: paired,
        error: `Unknown sonic cartridge "${chosenId}".`,
      };
      return {
        nextState: { ...state, phase: 'awaiting_input', pendingResult: errResult },
        result: errResult,
        valid: false,
      };
    }
    const res = {
      ok: true,
      cartridgeId: found.id,
      title: found.title,
      pairedCartridges: paired,
      usedFallback: input.cartridgeId === undefined,
    };
    return {
      nextState: {
        ...state,
        phase: 'awaiting_confirm',
        cartridgeId: found.id,
        paletteIsHuman: input.cartridgeId !== undefined,
        pendingResult: res,
      },
      result: res,
      valid: true,
    };
  }

  if (cueIndex === 3) {
    const cart = SONIC_CATALOG[state.cartridgeId ?? 'S-B1'] ?? S_B1_BURIN_FELT;
    if (input.tapTimesMs !== undefined) {
      const tapRes = extractTapTempo(input.tapTimesMs, {
        minBpm: cart.tempo.minBpm,
        maxBpm: cart.tempo.maxBpm,
        picksBpm: cart.tempo.picksBpm,
      });
      const res = {
        ok: true,
        source: 'tap',
        bpm: tapRes.suggestedBpm,
        spq: tapRes.suggestedSpq,
        tapResult: tapRes,
        usedFallback: false,
      };
      return {
        nextState: {
          ...state,
          phase: 'awaiting_confirm',
          bpm: tapRes.suggestedBpm,
          spq: tapRes.suggestedSpq,
          tapTakeRef: tapRes.takeRef,
          tapResult: tapRes,
          pulseIsHuman: true,
          pendingResult: res,
        },
        result: res,
        valid: true,
      };
    }

    const accentPick = state.visualCartridgeId
      ? cart.accents?.[state.visualCartridgeId]?.tempoPickBpm
      : undefined;
    const rawBpm: number = input.bpm ?? accentPick ?? cart.tempo.picksBpm[0];
    if (!Number.isFinite(rawBpm) || rawBpm <= 0) {
      const errResult = { ok: false, error: `Invalid BPM ${rawBpm}` };
      return {
        nextState: { ...state, phase: 'awaiting_input', pendingResult: errResult },
        result: errResult,
        valid: false,
      };
    }
    const bpm = Math.round(rawBpm);
    const spq = resolveSpqForBpm(bpm);
    const res = { ok: true, source: 'bpm_fallback', bpm, spq, usedFallback: true };
    return {
      nextState: {
        ...state,
        phase: 'awaiting_confirm',
        bpm,
        spq,
        tapTakeRef: undefined,
        tapResult: undefined,
        pulseIsHuman: false,
        pendingResult: res,
      },
      result: res,
      valid: true,
    };
  }

  if (cueIndex === 4) {
    const cart = SONIC_CATALOG[state.cartridgeId ?? 'S-B1'] ?? S_B1_BURIN_FELT;
    const tonicPc = input.tonicPc ?? state.key?.tonicPc ?? cart.defaultTonicPcs[0] ?? 2;
    const mode: ModeName = input.mode ?? state.key?.mode ?? cart.modes[0] ?? 'dorian';
    const spq = state.spq ?? [24000, 1];
    const key: ScoreKey = { tonicPc, mode };

    if (input.humPcm !== undefined) {
      const yinFrames = detectF0Yin(input.humPcm, { sampleRate: input.sampleRate });
      const oct = input.octaveShift ?? 0;
      const extracted = extractNotesFromF0(yinFrames, {
        spq,
        tonicPc,
        mode,
        bars: 2,
        octaveShift: oct,
      });
      const res = {
        ok: true,
        source: 'hum',
        key,
        notes: extracted.notes,
        tuningOffsetCents: extracted.tuningOffsetCents,
        octaveShift: oct,
        takeRef: extracted.takeRef,
        usedFallback: false,
      };
      return {
        nextState: {
          ...state,
          phase: 'awaiting_confirm',
          key,
          hookNotes: extracted.notes,
          hookTakeRef: extracted.takeRef,
          lastHumFrames: yinFrames,
          lastTuningOffsetCents: extracted.tuningOffsetCents,
          hookOctaveShift: oct,
          hookIsHuman: true,
          pendingResult: res,
        },
        result: res,
        valid: true,
      };
    }

    if (input.octaveShift !== undefined && state.hookNotes && state.hookNotes.length > 0) {
      if (state.lastHumFrames && state.lastHumFrames.length > 0) {
        const nextOct = state.hookOctaveShift + input.octaveShift;
        const extracted = extractNotesFromF0(state.lastHumFrames, {
          spq,
          tonicPc,
          mode,
          bars: 2,
          octaveShift: nextOct,
        });
        const res = {
          ok: true,
          source: 'hum',
          key,
          notes: extracted.notes,
          tuningOffsetCents: extracted.tuningOffsetCents,
          octaveShift: nextOct,
          takeRef: extracted.takeRef,
          usedFallback: false,
        };
        return {
          nextState: {
            ...state,
            phase: 'awaiting_confirm',
            key,
            hookNotes: extracted.notes,
            hookTakeRef: extracted.takeRef,
            hookOctaveShift: nextOct,
            pendingResult: res,
          },
          result: res,
          valid: true,
        };
      }
      if (input.octaveShift === -1 || input.octaveShift === 1) {
        const shifted = shiftNotesOctave(state.hookNotes, input.octaveShift);
        const nextOct = state.hookOctaveShift + input.octaveShift;
        const res = {
          ok: true,
          source: state.hookIsHuman ? 'hum' : 'clicked_notes',
          key,
          notes: shifted,
          octaveShift: nextOct,
          takeRef: state.hookTakeRef,
          usedFallback: !state.hookIsHuman,
        };
        return {
          nextState: {
            ...state,
            phase: 'awaiting_confirm',
            key,
            hookNotes: shifted,
            hookOctaveShift: nextOct,
            pendingResult: res,
          },
          result: res,
          valid: true,
        };
      }
    }

    const fallbackClicks: readonly ClickedNoteInput[] =
      input.clickedNotes && input.clickedNotes.length > 0
        ? input.clickedNotes
        : [
            { step8th: 0, midi: 60 + tonicPc, durSteps: 2 },
            { step8th: 2, midi: 62 + tonicPc, durSteps: 2 },
            { step8th: 4, midi: 63 + tonicPc, durSteps: 2 },
            { step8th: 6, midi: 67 + tonicPc, durSteps: 2 },
          ];

    const clicked = buildClickedNotesTake(fallbackClicks, tonicPc, mode);
    const res = {
      ok: true,
      source: 'clicked_notes',
      key,
      notes: clicked.notes,
      takeRef: clicked.takeRef,
      usedFallback: input.clickedNotes === undefined,
    };
    return {
      nextState: {
        ...state,
        phase: 'awaiting_confirm',
        key,
        hookNotes: clicked.notes,
        hookTakeRef: clicked.takeRef,
        lastHumFrames: undefined,
        hookOctaveShift: 0,
        hookIsHuman: false,
        pendingResult: res,
      },
      result: res,
      valid: true,
    };
  }

  if (cueIndex === 5) {
    if (input.conductFrames !== undefined) {
      const conducted = extractConductedTake(input.conductFrames, {
        pinchThreshold: input.pinchThreshold,
      });
      const res = {
        ok: true,
        source: 'conduct',
        knots: conducted.knots,
        conducted,
        takeRef: conducted.takeRef,
        usedFallback: false,
      };
      return {
        nextState: {
          ...state,
          phase: 'awaiting_confirm',
          tensionKnots: conducted.knots,
          shapeTakeRef: conducted.takeRef,
          shapePeakPermille: conducted.clampedDropPctPermille,
          conductedResult: conducted,
          shapeIsHuman: true,
          pendingResult: res,
        },
        result: res,
        valid: true,
      };
    }

    if (input.curvePoints !== undefined) {
      const simplified: SimplifyCurveResult = simplifyTensionCurve(input.curvePoints);
      const res = {
        ok: true,
        source: 'curve',
        knots: simplified.knots,
        peakPositionPermille: simplified.peakPositionPermille,
        takeRef: simplified.takeRef,
        usedFallback: false,
      };
      return {
        nextState: {
          ...state,
          phase: 'awaiting_confirm',
          tensionKnots: simplified.knots,
          shapeTakeRef: simplified.takeRef,
          shapePeakPermille: simplified.peakPositionPermille,
          conductedResult: undefined,
          shapeIsHuman: true,
          pendingResult: res,
        },
        result: res,
        valid: true,
      };
    }

    const res = {
      ok: true,
      source: 'template_curve',
      knots: TEMPLATE_TENSION_KNOTS,
      peakPositionPermille: 667,
      usedFallback: true,
    };
    return {
      nextState: {
        ...state,
        phase: 'awaiting_confirm',
        tensionKnots: TEMPLATE_TENSION_KNOTS,
        shapeTakeRef: undefined,
        shapePeakPermille: 667,
        conductedResult: undefined,
        shapeIsHuman: false,
        pendingResult: res,
      },
      result: res,
      valid: true,
    };
  }

  if (cueIndex === 6) {
    const spq = state.spq ?? [24000, 1];
    let requestedFrame: number;
    let conductPrefix: string | undefined;

    if (input.dropFrame !== undefined) {
      requestedFrame = Math.round(input.dropFrame);
    } else if (state.conductedResult) {
      requestedFrame = Math.round(
        (state.conductedResult.rawDropPctPermille / 1000) * state.totalFrames,
      );
      if (state.conductedResult.wasClamped) {
        conductPrefix = state.conductedResult.snapNotice;
      }
    } else if (state.shapePeakPermille !== undefined) {
      requestedFrame = Math.round((state.shapePeakPermille / 1000) * state.totalFrames);
    } else {
      requestedFrame = Math.round((state.totalFrames * 2) / 3);
    }

    const dropResult = computeSnappedDrop(requestedFrame, state.totalFrames, spq, conductPrefix);
    return {
      nextState: {
        ...state,
        phase: 'awaiting_confirm',
        dropResult,
        pendingResult: dropResult,
      },
      result: dropResult,
      valid: true,
    };
  }

  // Cue 7: choose
  const choice: 'A' | 'B' = input.takeChoice ?? state.takeChoice ?? 'A';
  const res = {
    ok: true,
    takeChoice: choice,
    takeA: { label: 'Take A (Faithful)', dropFrame: state.dropResult?.snappedFrame },
    takeB: { label: 'Take B (Wildcard)', dropFrame: state.dropResult?.snappedFrame },
    usedFallback: input.takeChoice === undefined && input.useFallback === true,
  };
  return {
    nextState: {
      ...state,
      phase: 'awaiting_confirm',
      takeChoice: choice,
      pendingResult: res,
    },
    result: res,
    valid: true,
  };
}

function buildSummary(state: AudioMocapState, choice: 'A' | 'B'): AudioMocapSummary {
  const takes: ScoreTakeRef[] = [];
  if (state.tapTakeRef) takes.push(state.tapTakeRef);
  if (state.hookTakeRef) takes.push(state.hookTakeRef);
  if (state.shapeTakeRef) takes.push(state.shapeTakeRef);

  const allHumanCore =
    state.pulseIsHuman === true &&
    state.hookIsHuman === true &&
    state.shapeIsHuman === true;

  return {
    arc: state.arc ?? PRESET_FEELING_ARCS[0],
    cartridgeId: state.cartridgeId ?? 'S-B1',
    ...(state.visualCartridgeId ? { visualCartridgeId: state.visualCartridgeId } : {}),
    bpm: state.bpm ?? 120,
    spq: state.spq ?? [24000, 1],
    key: state.key ?? { tonicPc: 2, mode: 'dorian' },
    tensionKnots: state.tensionKnots ?? TEMPLATE_TENSION_KNOTS,
    hookNotes: state.hookNotes ?? [],
    dropFrame: state.dropResult?.snappedFrame ?? Math.round((state.totalFrames * 2) / 3),
    dropBar: state.dropResult?.snappedBar ?? 8,
    takeChoice: choice,
    takes,
    authorship: allHumanCore ? 'human' : 'mixed',
  };
}

function previewForCue(cueIndex: AudioMocapCueIndex, state: AudioMocapState): unknown {
  if (cueIndex === 1) return { presets: PRESET_FEELING_ARCS };
  if (cueIndex === 2) return { pairedCartridges: toPaletteOptions(state.visualCartridgeId) };
  if (cueIndex === 3) {
    const cart = SONIC_CATALOG[state.cartridgeId ?? 'S-B1'] ?? S_B1_BURIN_FELT;
    return { tempoRange: cart.tempo };
  }
  if (cueIndex === 4) {
    const cart = SONIC_CATALOG[state.cartridgeId ?? 'S-B1'] ?? S_B1_BURIN_FELT;
    return { defaultKey: { tonicPc: cart.defaultTonicPcs[0] ?? 2, mode: cart.modes[0] ?? 'dorian' } };
  }
  if (cueIndex === 5) return { modes: ['draw_curve', 'conduct_hand', 'template'] };
  if (cueIndex === 6) {
    return {
      suggestedDropFrame: state.conductedResult
        ? Math.round((state.conductedResult.clampedDropPctPermille / 1000) * state.totalFrames)
        : Math.round(((state.shapePeakPermille ?? 667) / 1000) * state.totalFrames),
    };
  }
  return {
    options: ['A', 'B'],
    dropFrame: state.dropResult?.snappedFrame,
    bpm: state.bpm,
  };
}

/** Create the initial immutable state for a coached 7-cue audio mocap session (starts at Cue 1). */
export function createAudioMocapState(
  opts: { readonly visualCartridgeId?: string; readonly totalFrames?: number } = {},
): AudioMocapState {
  const totalFrames = opts.totalFrames ?? 1440;
  if (!Number.isInteger(totalFrames) || totalFrames <= 0) {
    throw new Error(`createAudioMocapState: totalFrames must be a positive integer, got ${totalFrames}`);
  }
  return {
    ...(opts.visualCartridgeId ? { visualCartridgeId: opts.visualCartridgeId } : {}),
    totalFrames,
    cueIndex: 1,
    phase: 'awaiting_input',
    done: false,
    hookOctaveShift: 0,
  };
}

/**
 * Pure reducer stepping one cue at a time through Cues 1..7 (`feeling -> palette -> pulse ->
 * hook -> shape -> drop -> choose`), supporting `'keep'`, `'retake'`, and final `'approve'`.
 */
export function nextCue(
  state: AudioMocapState,
  input: AudioMocapInput = {},
): AudioMocapStepResult {
  if (state.done && state.summary) {
    return {
      state,
      cueIndex: 7,
      cueName: 'choose',
      instruction: 'Session approved and locked.',
      result: state.pendingResult ?? { takeChoice: state.summary.takeChoice },
      options: ['approve', 'retake'],
      done: true,
      summary: state.summary,
    };
  }

  const cueIndex = state.cueIndex;
  const cueName = AUDIO_MOCAP_CUE_NAMES[cueIndex - 1];

  // Explicit retake on current cue.
  if (input.action === 'retake') {
    if (hasPayloadForCue(cueIndex, { ...input, action: undefined })) {
      const processed = processCueInput(state, cueIndex, input);
      return {
        state: processed.nextState,
        cueIndex,
        cueName,
        instruction: cueInstruction(cueIndex, processed.nextState),
        result: processed.result,
        options: cueIndex === 7 ? ['approve', 'retake'] : ['keep', 'retake'],
        done: false,
      };
    }
    const resetState: AudioMocapState = {
      ...state,
      phase: 'awaiting_input',
      pendingResult: undefined,
    };
    return {
      state: resetState,
      cueIndex,
      cueName,
      instruction: `Retake — ${cueInstruction(cueIndex, resetState)}`,
      result: previewForCue(cueIndex, resetState),
      options: cueIndex === 7 ? ['approve', 'retake'] : ['keep', 'retake'],
      done: false,
    };
  }

  // Cue 7 approval.
  if (cueIndex === 7 && input.action === 'approve') {
    const choice: 'A' | 'B' = input.takeChoice ?? state.takeChoice ?? 'A';
    const summary = buildSummary(state, choice);
    const doneState: AudioMocapState = {
      ...state,
      phase: 'done',
      done: true,
      takeChoice: choice,
      summary,
    };
    return {
      state: doneState,
      cueIndex: 7,
      cueName: 'choose',
      instruction: `Approved Take ${choice}. Score inputs locked.`,
      result: { ok: true, takeChoice: choice, summary },
      options: ['approve', 'retake'],
      done: true,
      summary,
    };
  }

  // Advancing via 'keep' (or implicit next-cue payload while awaiting_confirm).
  if (state.phase === 'awaiting_confirm' && cueIndex < 7) {
    const isImplicitNext =
      input.action === undefined &&
      !hasPayloadForCue(cueIndex, input) &&
      hasPayloadForCue((cueIndex + 1) as AudioMocapCueIndex, input);

    if (input.action === 'keep' || isImplicitNext) {
      const nextIdx = (cueIndex + 1) as AudioMocapCueIndex;
      const nextName = AUDIO_MOCAP_CUE_NAMES[nextIdx - 1];
      const advancedState: AudioMocapState = {
        ...state,
        cueIndex: nextIdx,
        phase: 'awaiting_input',
        pendingResult: undefined,
      };

      if (hasPayloadForCue(nextIdx, { ...input, action: undefined })) {
        const processed = processCueInput(advancedState, nextIdx, input);
        return {
          state: processed.nextState,
          cueIndex: nextIdx,
          cueName: nextName,
          instruction: cueInstruction(nextIdx, processed.nextState),
          result: processed.result,
          options: nextIdx === 7 ? ['approve', 'retake'] : ['keep', 'retake'],
          done: false,
        };
      }

      return {
        state: advancedState,
        cueIndex: nextIdx,
        cueName: nextName,
        instruction: cueInstruction(nextIdx, advancedState),
        result: previewForCue(nextIdx, advancedState),
        options: nextIdx === 7 ? ['approve', 'retake'] : ['keep', 'retake'],
        done: false,
      };
    }
  }

  // Process input for the current cue (either initial input or refinement like octaveShift).
  const processed = processCueInput(state, cueIndex, input);
  return {
    state: processed.nextState,
    cueIndex,
    cueName,
    instruction: cueInstruction(cueIndex, processed.nextState),
    result: processed.result,
    options: cueIndex === 7 ? ['approve', 'retake'] : ['keep', 'retake'],
    done: false,
  };
}
