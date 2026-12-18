/**
 * Additive Music Hooks for the 7 Plain-English Human MCP Verbs (`mcpMusicHumanHooks.ts`).
 *
 * Keeps `humanMcpVerbs.ts` lean (< 35 KB) while wiring:
 *  - `sakugra_create { soundBrief }` -> Take A & Take B deterministic scores in `session.music`
 *  - `sakugra_adjust { instruction }` -> plain-English music phrases via `translateMusicAdjustPhrase` + `applyArrangeOps`
 *  - `sakugra_import { kind: 'take' }` -> human takes and 7-cue audio mocap
 *  - `sakugra_export` -> music video, audio stems or MIDI with deterministic receipts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  STANDALONE_COMPOSER_VERSION,
  canonicalJson,
  clamp,
  sha256Hex,
  utf8,
  type PictureAnchor,
  type ScoreKey,
} from '@sakugra/contracts';
import type { HumanSession } from './humanSessionStore.ts';
import { readMusicInput } from './mcpMusicHelpers.ts';
import {
  dispatchMcpMusicTool,
  getSessionMusicState,
  storeSessionScore,
  summarizeScore,
} from './mcpMusicTools.ts';
import { makeError, makeTextResult, type McpToolResult, type ToolCallContext } from './mcpToolsSpec.ts';
import {
  createAudioMocapState,
  nextCue,
  type AudioMocapInput,
} from './music/audioMocapDirector.ts';
import {
  normalizeVisualCartridgeCode,
  resolveSonicCartridgeForVisual,
} from './music/cartridges/index.ts';
import {
  applyArrangeOps,
  translateMusicAdjustPhrase,
} from './music/compose/arrangeOps.ts';
import { composeScore } from './music/compose/index.ts';
import {
  asksForCueScore,
  composeStandaloneVariants,
  CUE_ONLY_ARRANGE_OPS,
  STANDALONE_DEFAULT_FRAMES,
  STANDALONE_MAX_FRAMES,
  STANDALONE_MIN_FRAMES,
  type StandaloneMood,
  STANDALONE_MOODS,
} from './music/compose/standalone.ts';
import { composeScoreVariants } from './music/compose/variants.ts';
import { exportScoreToMidi } from './music/exportMidi.ts';
import {
  buildClickedNotesTake,
  detectF0Yin,
  extractConductedTake,
  extractMidiTake,
  extractNotesFromF0,
  extractTapTempo,
  simplifyTensionCurve,
  type ClickedNoteInput,
  type ConductedFrameInput,
} from './music/takes/index.ts';
import { confine } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT } from './server/proc.ts';

export interface CreateSoundBriefResult {
  readonly scoreRef: string;
  readonly scoreSha256: string;
  readonly cartridgeId: string;
  readonly bpm: number;
  /** Null for a standalone tune, which has no drop. */
  readonly dropFrame: number | null;
  readonly takeBScoreRef: string;
  readonly takeBScoreSha256: string;
  readonly summary: Record<string, unknown>;
}

/** Compose Take A (primary) and Take B (variant) scores into `session.music` when `soundBrief` is passed to `sakugra_create`. */
export function handleCreateSoundBrief(
  session: HumanSession,
  rawSoundBrief: unknown,
  visualCartridgeId: string,
): CreateSoundBriefResult | { readonly error: string } {
  if (!rawSoundBrief || typeof rawSoundBrief !== 'object' || Array.isArray(rawSoundBrief)) {
    return { error: 'soundBrief must be an object with { arc, mood?, durationFrames?, seed?, salt?, sonicCartridge?, anchors?, snapToPicture? }' };
  }
  const sb = rawSoundBrief as Record<string, unknown>;
  const arc = typeof sb.arc === 'string' ? sb.arc.trim() : '';
  if (!arc) return { error: 'soundBrief.arc (1..7 words) is required' };

  // The piece's own style is not a picture-sync request; only what the brief names is.
  const standalone = !asksForCueScore(sb);
  const mood = typeof sb.mood === 'string' ? (sb.mood as StandaloneMood) : undefined;
  if (mood !== undefined && !STANDALONE_MOODS.includes(mood)) return { error: `soundBrief.mood must be one of ${STANDALONE_MOODS.join(', ')}` };
  const requestedFrames =
    typeof sb.durationFrames === 'number' && Number.isInteger(sb.durationFrames)
      ? clamp(sb.durationFrames, 240, 10800)
      : standalone
        ? STANDALONE_DEFAULT_FRAMES
        : 1440;
  const durationFrames = standalone ? clamp(requestedFrames, STANDALONE_MIN_FRAMES, STANDALONE_MAX_FRAMES) : requestedFrames;
  const seed = typeof sb.seed === 'number' && Number.isInteger(sb.seed) ? sb.seed : 1414;
  const salt =
    typeof sb.salt === 'string' && sb.salt.trim().length > 0
      ? sb.salt.trim()
      : sha256Hex(utf8(`sakugra.brief/1:${session.id}:${seed}:${arc}`)).slice(0, 32);

  const visualCode = normalizeVisualCartridgeCode(visualCartridgeId) ?? 'B07';
  const cartridgeId =
    typeof sb.sonicCartridge === 'string' && sb.sonicCartridge.trim().length > 0
      ? sb.sonicCartridge.trim()
      : resolveSonicCartridgeForVisual(visualCode);

  let variants;
  try {
    variants = standalone
      ? composeStandaloneVariants({ arc, totalFrames: durationFrames, seed, salt, mood }, 2)
      : composeScoreVariants(
          {
            arc,
            cartridgeId,
            visualCartridgeIds: [visualCode],
            totalFrames: durationFrames,
            seed,
            salt,
            ...(Array.isArray(sb.anchors) ? { anchors: sb.anchors as PictureAnchor[] } : {}),
          },
          2,
        ).variants;
  } catch (err) {
    return { error: (err as Error).message };
  }

  const music = getSessionMusicState(session);
  const takeA = storeSessionScore(music, variants[0].score, variants[0].scoreSha256, {
    setActive: true,
  });
  const takeB = storeSessionScore(music, variants[1].score, variants[1].scoreSha256, {
    setActive: false,
    setTakeB: true,
  });
  const summary = summarizeScore(takeA.score);

  return {
    scoreRef: takeA.ref,
    scoreSha256: takeA.scoreSha256,
    cartridgeId: takeA.score.sonic.cartridge,
    bpm: Number(summary.bpm),
    dropFrame: typeof summary.dropFrame === 'number' ? summary.dropFrame : null,
    takeBScoreRef: takeB.ref,
    takeBScoreSha256: takeB.scoreSha256,
    summary,
  };
}

export interface AdjustMusicDiffResult {
  readonly scoreRef: string;
  readonly scoreSha256: string;
  readonly opsApplied: readonly Record<string, unknown>[];
  readonly eventsAdded: number;
  readonly eventsRemoved: number;
  readonly eventsChanged: number;
  readonly stemBarsInvalidated: readonly string[];
  readonly summary: Record<string, unknown>;
}

/** Translate and apply plain-English music phrases to the thread's active score when present. */
export function handleAdjustMusic(
  session: HumanSession,
  instruction: string,
): AdjustMusicDiffResult | null {
  const music = getSessionMusicState(session);
  if (!music.activeScoreRef) return null;
  const active = music.scores.get(music.activeScoreRef);
  if (!active) return null;

  const isStandalone = active.score.composerVersion === STANDALONE_COMPOSER_VERSION;
  const ops = translateMusicAdjustPhrase(instruction, active.score).filter(
    (o) => !(isStandalone && CUE_ONLY_ARRANGE_OPS.includes(o.op)),
  );
  if (ops.length === 0) return null;

  const arranged = applyArrangeOps(active.score, ops);
  const stored = storeSessionScore(music, arranged.score, arranged.scoreSha256, { setActive: true });
  return {
    scoreRef: stored.ref,
    scoreSha256: stored.scoreSha256,
    opsApplied: ops.map((o) => ({ ...o })),
    eventsAdded: arranged.diff.eventsAdded,
    eventsRemoved: arranged.diff.eventsRemoved,
    eventsChanged: arranged.diff.eventsChanged,
    stemBarsInvalidated: arranged.diff.stemBarsInvalidated,
    summary: summarizeScore(stored.score),
  };
}

/** Handle `sakugra_import { kind: 'take' }` for direct human takes and 7-cue coached audio mocap steps. */
export function handleImportMusicTake(
  session: HumanSession,
  args: Record<string, unknown>,
  ctx: ToolCallContext = {},
): McpToolResult {
  const music = getSessionMusicState(session);
  const rawTake = (args.take && typeof args.take === 'object' && !Array.isArray(args.take)
    ? args.take
    : args) as Record<string, unknown>;
  const takeKind = typeof rawTake.takeKind === 'string' ? rawTake.takeKind.trim()
    : typeof rawTake.kind === 'string' && rawTake.kind !== 'take' ? rawTake.kind.trim() : 'mocap_step';

  try {
    if (takeKind === 'midi') {
      const base64 = rawTake.base64;
      const path = rawTake.path ?? args.path;
      if ((base64 === undefined) === (path === undefined)) return makeError('Supply exactly one of take.base64 or take.path');
      if (rawTake.authorship !== undefined && rawTake.authorship !== 'human' && rawTake.authorship !== 'midi_import') {
        return makeError('take.authorship must be human or midi_import');
      }
      let bytes: Uint8Array;
      if (base64 !== undefined) {
        if (typeof base64 !== 'string' || base64.length === 0 || base64.length > 32 * 1024 * 1024) {
          return makeError('take.base64 must be a non-empty MIDI payload of at most 32 MiB encoded');
        }
        bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      } else {
        bytes = readMusicInput(path, 'midi', ctx);
      }
      const take = extractMidiTake(bytes, { authorship: rawTake.authorship });
      const stored = storeSessionScore(music, take.score, take.scoreSha256);
      if (!music.takes.some((t) => t.sha256 === take.takeRef.sha256)) music.takes.push(take.takeRef);
      return makeTextResult({
        kind: 'music_take', takeKind, ok: true, sessionId: session.id,
        scoreRef: stored.ref, scoreSha256: stored.scoreSha256, takeRef: take.takeRef,
        authorship: take.score.authorship, summary: summarizeScore(take.score),
        zero_ai_attestation: take.zero_ai_attestation, ai_generated_samples: 0,
      }, `Imported MIDI take ${stored.ref} (SHA-256 ${take.takeRef.sha256.slice(0, 12)}).`);
    }

    if (takeKind === 'tap') {
      const taps = rawTake.tapTimesMs;
      if (!Array.isArray(taps) || taps.length < 4) return makeError('take.tapTimesMs (array of >= 4 timestamps in ms) is required');
      const res = extractTapTempo(taps.map(Number));
      music.takes.push(res.takeRef);
      return makeTextResult(
        { kind: 'music_take', takeKind: 'tap', ok: true, sessionId: session.id, result: res, takeRef: res.takeRef, ai_generated_samples: 0 },
        `Captured tap tempo take: ${res.suggestedBpm} BPM (take sha256 ${res.takeRef.sha256.slice(0, 12)}).`,
      );
    }

    if (takeKind === 'curve') {
      const pts = rawTake.curvePoints;
      if (!Array.isArray(pts) || pts.length < 2) return makeError('take.curvePoints (array of [x, y] points) is required');
      const res = simplifyTensionCurve(pts as readonly (readonly [number, number])[]);
      music.takes.push(res.takeRef);
      return makeTextResult(
        { kind: 'music_take', takeKind: 'curve', ok: true, sessionId: session.id, result: res, takeRef: res.takeRef, ai_generated_samples: 0 },
        `Captured tension curve take (${res.knots.length} integer knots, peak at ${res.peakPositionPermille} permille).`,
      );
    }

    if (takeKind === 'conduct') {
      const frames = rawTake.conductFrames;
      if (!Array.isArray(frames) || frames.length < 4) return makeError('take.conductFrames (array of hand mocap frames) is required');
      const res = extractConductedTake(frames as readonly ConductedFrameInput[]);
      music.takes.push(res.takeRef);
      return makeTextResult(
        { kind: 'music_take', takeKind: 'conduct', ok: true, sessionId: session.id, result: res, takeRef: res.takeRef, ai_generated_samples: 0 },
        `Captured conducted hand take (${res.knots.length} knots). ${res.snapNotice}`,
      );
    }

    if (takeKind === 'clicked_notes') {
      const notes = rawTake.clickedNotes;
      if (!Array.isArray(notes) || notes.length < 1) return makeError('take.clickedNotes (array of clicked note events) is required');
      const key = (rawTake.key as ScoreKey | undefined) ?? { tonicPc: 2, mode: 'dorian' };
      const res = buildClickedNotesTake(notes as readonly ClickedNoteInput[], key.tonicPc, key.mode);
      music.takes.push(res.takeRef);
      return makeTextResult(
        { kind: 'music_take', takeKind: 'clicked_notes', ok: true, sessionId: session.id, result: res, takeRef: res.takeRef, ai_generated_samples: 0 },
        `Captured ${res.notes.length} clicked hook note(s) (take sha256 ${res.takeRef.sha256.slice(0, 12)}).`,
      );
    }

    if (takeKind === 'hum') {
      const rawPcm = rawTake.humPcm;
      if (!Array.isArray(rawPcm) && !(rawPcm instanceof Float32Array) && !(rawPcm instanceof Float64Array)) {
        return makeError('take.humPcm (number[] or Float32Array) is required');
      }
      const pcm = rawPcm instanceof Float32Array || rawPcm instanceof Float64Array ? rawPcm : Float32Array.from(rawPcm.map(Number));
      const sr = typeof rawTake.sampleRate === 'number' ? rawTake.sampleRate : 48_000;
      const key = (rawTake.key as ScoreKey | undefined) ?? { tonicPc: 2, mode: 'dorian' };
      const frames = detectF0Yin(pcm, { sampleRate: sr });
      const res = extractNotesFromF0(frames, { tonicPc: key.tonicPc, mode: key.mode, spq: [24000, 1] });
      music.takes.push(res.takeRef);
      return makeTextResult(
        { kind: 'music_take', takeKind: 'hum', ok: true, sessionId: session.id, result: res, takeRef: res.takeRef, ai_generated_samples: 0 },
        `Transcribed ${res.notes.length} hummed note(s) (tuning offset ${res.tuningOffsetCents} cents).`,
      );
    }

    // Default: coached 7-cue audio mocap reducer step (`audioMocapDirector.ts`)
    const reset = rawTake.reset === true;
    const totalFrames =
      typeof rawTake.totalFrames === 'number' && Number.isInteger(rawTake.totalFrames) && rawTake.totalFrames >= 240
        ? rawTake.totalFrames
        : 1440;
    const visualCartridgeId =
      typeof rawTake.visualCartridgeId === 'string' && rawTake.visualCartridgeId.trim()
        ? rawTake.visualCartridgeId.trim()
        : session.store.get().cartridgeId ?? 'B07';

    if (reset || !music.mocapState) {
      music.mocapState = createAudioMocapState({ visualCartridgeId, totalFrames });
    }

    const inputObj: AudioMocapInput =
      rawTake.mocapStep && typeof rawTake.mocapStep === 'object' && !Array.isArray(rawTake.mocapStep)
        ? (rawTake.mocapStep as AudioMocapInput)
        : (rawTake as AudioMocapInput);

    const hasInputFields =
      inputObj.action !== undefined ||
      inputObj.useFallback !== undefined ||
      inputObj.arc !== undefined ||
      inputObj.cartridgeId !== undefined ||
      inputObj.tapTimesMs !== undefined ||
      inputObj.bpm !== undefined ||
      inputObj.clickedNotes !== undefined ||
      inputObj.humPcm !== undefined ||
      inputObj.curvePoints !== undefined ||
      inputObj.conductFrames !== undefined ||
      inputObj.dropFrame !== undefined ||
      inputObj.confirmDrop !== undefined ||
      inputObj.takeChoice !== undefined ||
      inputObj.octaveShift !== undefined;

    if (!hasInputFields) {
      const s = music.mocapState;
      return makeTextResult(
        {
          kind: 'music_mocap',
          ok: true,
          sessionId: session.id,
          cueIndex: s.cueIndex,
          cueName: ['feeling', 'palette', 'pulse', 'hook', 'shape', 'drop', 'choose'][s.cueIndex - 1],
          phase: s.phase,
          instruction: 'Cue 1 (Feeling): type a story arc of 7 words or fewer, or pick a preset fallback.',
          options: s.cueIndex === 7 ? ['approve', 'retake'] : ['keep', 'retake'],
          done: s.done,
          ai_generated_samples: 0,
        },
        `Audio mocap ready at Cue ${s.cueIndex} of 7.`,
      );
    }

    const step = nextCue(music.mocapState, inputObj);
    music.mocapState = step.state;

    let composedInfo: Record<string, unknown> | undefined;
    if (step.done && step.summary) {
      for (const tk of step.summary.takes) {
        if (!music.takes.some((existing) => existing.sha256 === tk.sha256)) {
          music.takes.push(tk);
        }
      }
      const salt = sha256Hex(utf8(`sakugra.mocap/1:${session.id}:${step.summary.arc}:${step.summary.dropFrame}`)).slice(0, 32);
      const comp = composeScore({
        arc: step.summary.arc,
        cartridgeId: step.summary.cartridgeId,
        visualCartridgeIds: [normalizeVisualCartridgeCode(step.summary.visualCartridgeId ?? 'B07') ?? 'B07'],
        totalFrames: step.state.totalFrames,
        seed: 1414,
        salt,
        preferredBpm: step.summary.bpm,
        anchors: [{ frame: step.summary.dropFrame, kind: 'hitstop', want: 'impact', weight: 10 }],
      });
      const scoreWithTakes = {
        ...comp.score,
        tension: step.summary.tensionKnots.map(([x, y]) => [x, y] as [number, number]),
        takes: [...step.summary.takes],
        authorship: step.summary.authorship,
      };
      const sha = sha256Hex(utf8(canonicalJson(scoreWithTakes)));
      const stored = storeSessionScore(music, scoreWithTakes, sha, { setActive: true });
      composedInfo = {
        scoreRef: stored.ref,
        scoreSha256: stored.scoreSha256,
        summary: summarizeScore(stored.score),
      };
    }

    return makeTextResult(
      {
        kind: 'music_mocap',
        ok: true,
        sessionId: session.id,
        cueIndex: step.cueIndex,
        cueName: step.cueName,
        phase: step.state.phase,
        instruction: step.instruction,
        result: step.result,
        options: step.options,
        done: step.done,
        ...(step.summary ? { summary: step.summary } : {}),
        ...(composedInfo ? { composed: composedInfo } : {}),
        ai_generated_samples: 0,
      },
      `Cue ${step.cueIndex}/7 (${step.cueName}): ${step.instruction}`,
    );
  } catch (err) {
    return makeError((err as Error).message ?? String(err));
  }
}

/** Handle the plain-language MCP music exports. */
export async function handleExportMusic(
  session: HumanSession,
  format: 'music_video' | 'audio_stems' | 'midi',
  args: Record<string, unknown>,
  ctx: ToolCallContext,
): Promise<McpToolResult> {
  const music = getSessionMusicState(session);
  if (!music.activeScoreRef) {
    return makeError('No composed music score in this thread yet. Pass soundBrief to sakugra_create or compose a score first.');
  }
  const activeScore = music.scores.get(music.activeScoreRef);
  if (!activeScore) return makeError('Active music score reference not found in thread session.');

  if (format === 'midi') {
    const bytes = exportScoreToMidi(activeScore.score);
    const sha256 = sha256Hex(bytes);
    const name = (typeof args.name === 'string' ? args.name : '').trim().replace(/\.mid$/i, '')
      .toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^-+/, '').slice(0, 40) || 'score';
    const root = resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT);
    const relativePath = `_music/${name}-${sha256.slice(0, 10)}-${activeScore.scoreSha256.slice(0, 10)}.mid`;
    const path = confine(root, relativePath);
    const receiptUri = confine(root, `${relativePath}.receipt.json`);
    const receipt = {
      schema: 'sakugra.midi-receipt/1',
      score_sha256: activeScore.scoreSha256,
      midi_sha256: sha256,
      bytes: bytes.length,
      authorship: activeScore.score.authorship,
      takes: activeScore.score.takes,
      zero_ai_attestation: { ai_generated_samples: 0 },
    } as const;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    writeFileSync(receiptUri, `${canonicalJson(receipt)}\n`, 'utf8');
    return makeTextResult({
      kind: 'export', ok: true, format, sessionId: session.id, path, midiUri: path, receiptUri,
      scoreRef: activeScore.ref, sha256, receipt, zero_ai_attestation: receipt.zero_ai_attestation,
      ai_generated_samples: 0,
    }, `Saved MIDI to ${path} (SHA-256 ${sha256.slice(0, 12)}).`);
  }

  const profile: 'master' | 'social' = args.profile === 'social' ? 'social' : 'master';
  const verifyRepeatAudio = args.verifyRepeatAudio === true;
  const visualCartridgeId =
    activeScore.score.sonic.visual[0] ??
    normalizeVisualCartridgeCode(session.store.get().cartridgeId ?? 'B07') ??
    'B07';

  if (format === 'audio_stems') {
    const rendered = await dispatchMcpMusicTool(
      'sakugra_render_audio',
      { scoreRef: activeScore.ref, profile, stems: true, bits: 24, verifyRepeatAudio, sessionId: session.id },
      ctx,
    );
    if (rendered.isError) return rendered;
    const renderEntry = music.renders.get(String(rendered.structured.renderRef ?? ''));
    return makeTextResult(
      {
        kind: 'export',
        ok: true,
        gatePass: rendered.structured.gatePass,
        replayVerified: rendered.structured.replayVerified,
        format,
        sessionId: session.id,
        renderRef: rendered.structured.renderRef,
        masterUri: rendered.structured.masterUri,
        stemUris: rendered.structured.stemUris,
        timelineRef: rendered.structured.timelineRef,
        plateUri: rendered.structured.plateUri,
        receiptUri: rendered.structured.receiptUri,
        receipt: renderEntry?.result.receipt ?? null,
        hashes: {
          score_sha256: rendered.structured.scoreSha256,
          master_pcm_sha256: rendered.structured.masterPcmSha256,
          merkle_root: rendered.structured.merkleRoot,
        },
        recipeV2: rendered.structured.recipeV2,
        ai_generated_pixels: 0,
        ai_generated_samples: 0,
      },
      `Exported deterministic 24-bit master + 6 audio stems (${format}). Zero AI samples.`,
    );
  }

  const mv = await dispatchMcpMusicTool(
    'sakugra_render_music_video',
    {
      scoreRef: activeScore.ref,
      visualCartridgeId,
      aspect: session.aspect === '4:3' ? '9:16' : session.aspect,
      profile,
      skipVideo: args.skipVideo === true,
      verifyRepeatAudio,
      sessionId: session.id,
    },
    ctx,
  );
  if (mv.isError) return mv;
  const mvEntry = music.renders.get(String(mv.structured.renderRef ?? ''));
  return makeTextResult(
    {
      kind: 'export',
      ok: true,
      gatePass: mv.structured.gatePass,
      replayVerified: mv.structured.replayVerified,
      format,
      sessionId: session.id,
      renderRef: mv.structured.renderRef,
      mp4Uri: mv.structured.mp4Uri,
      masterUri: mv.structured.masterUri,
      stemUris: mv.structured.stemUris,
      timelineRef: mv.structured.timelineRef,
      receiptUri: mv.structured.receiptUri,
      receipt: mvEntry?.result.receipt ?? null,
      hashes: mv.structured.hashes,
      recipeV2: mv.structured.recipeV2,
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
    },
    `Exported picture-locked music video bundle (${format}). Zero AI pixels, zero AI samples.`,
  );
}
