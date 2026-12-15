/**
 * Sakugra Music App-Only MCP Tools (`mcpMusicTools.ts`).
 *
 * Dispatches the 7 §5.1 music tools with plain JSON Schema + `outputSchema` (`mcpMusicSchemas.ts`),
 * isolated per-thread state inside `HumanSession.music` (keyed by `sessionId`), bar-level Merkle
 * explainability, compact 3 s WAV preview audio, and Callable Recipe v2 output.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  COMFORT_PROFILE_IDS,
  SAMPLE_RATE,
  SONIC_CARTRIDGE_IDS,
  STANDALONE_COMPOSER_VERSION,
  canonicalJson,
  clamp,
  sampleToFrame,
  sha256Hex,
  tickToSampleFromMap,
  utf8,
  validateScore,
  type PictureAnchor,
  type Score,
  type ScoreTakeRef,
} from '@sakugra/contracts';
import { getHumanSession, type HumanSession } from './humanSessionStore.ts';
import {
  auditMusicProfile,
  encodePreviewWavMono16,
  explainRenderedSample,
  readMusicInput,
  suggestAuditFixes,
  writeRenderArtifacts,
} from './mcpMusicHelpers.ts';
import { MCP_MUSIC_TOOLS } from './mcpMusicSchemas.ts';
import { makeError, makeTextResult, type McpToolResult, type ToolCallContext } from './mcpToolsSpec.ts';
import type { AudioMocapState } from './music/audioMocapDirector.ts';
import { computeReferenceDistance, extractReferenceProfile, parseReferenceProfile } from './music/audit/referenceDistance.ts';
import {
  listSonicCartridges,
  normalizeVisualCartridgeCode,
  resolveSonicCartridgeForVisual,
} from './music/cartridges/index.ts';
import { applyArrangeOps, type ArrangeOp } from './music/compose/arrangeOps.ts';
import { composeScore } from './music/compose/index.ts';
import {
  asksForCueScore,
  composeStandaloneVariants,
  CUE_ONLY_ARRANGE_OPS,
  STANDALONE_MOODS,
  type StandaloneMood,
} from './music/compose/standalone.ts';
import { composeScoreVariants } from './music/compose/variants.ts';
import { isForegroundTrack, lintScore } from './music/lint/index.ts';
import { buildMusicRecipeV2Json } from './music/recipeV2.ts';
import { renderMusicAudio, type RenderMusicAudioResult } from './music/renderMusicAudio.ts';
import { renderMusicVideo } from './music/renderMusicVideo.ts';
import { confine } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT } from './server/proc.ts';

export { MCP_MUSIC_TOOLS };

const MUSIC_ASPECTS: Readonly<Record<string, readonly [number, number]>> = {
  '9:16': [1080, 1920],
  '16:9': [1920, 1080],
  '1:1': [1080, 1080],
  '4:3': [1080, 810],
};

const ALLOWED_ARRANGE_OPS: ReadonlySet<string> = new Set([
  'moveDrop',
  'setSectionEnergy',
  'swapInstrument',
  'regenerate',
  'lock',
  'unlock',
  'setTempo',
  'setVacuum',
  'mute',
]);

const MUSIC_TOOL_NAMES: ReadonlySet<string> = new Set(MCP_MUSIC_TOOLS.map((t) => t.name));

export function isMusicMcpTool(name: string): boolean {
  return MUSIC_TOOL_NAMES.has(name);
}

export interface CachedScoreEntry {
  readonly ref: string;
  readonly score: Score;
  readonly scoreSha256: string;
  readonly variantRefs?: readonly string[];
}

export interface CachedRenderEntry {
  readonly ref: string;
  readonly scoreRef: string;
  readonly profile: 'master' | 'social';
  readonly result: RenderMusicAudioResult;
  readonly outDir: string;
  readonly masterUri: string;
  readonly stemUris: readonly string[];
  readonly timelineRef: string;
  readonly plateUri: string | null;
  readonly receiptUri: string;
  readonly repeatScoreSha256?: string;
}

export interface SessionMusicState {
  scores: Map<string, CachedScoreEntry>;
  renders: Map<string, CachedRenderEntry>;
  activeScoreRef: string | null;
  activeTakeBScoreRef: string | null;
  activeRenderRef: string | null;
  mocapState: AudioMocapState | null;
  takes: ScoreTakeRef[];
  seq: number;
}

/** Lazily attach and return the typed per-thread music state inside `HumanSession.music`. */
export function getSessionMusicState(session: HumanSession): SessionMusicState {
  const existing = session.music as SessionMusicState | undefined;
  if (existing && existing.scores instanceof Map && existing.renders instanceof Map) {
    return existing;
  }
  const fresh: SessionMusicState = {
    scores: new Map<string, CachedScoreEntry>(),
    renders: new Map<string, CachedRenderEntry>(),
    activeScoreRef: null,
    activeTakeBScoreRef: null,
    activeRenderRef: null,
    mocapState: null,
    takes: [],
    seq: 1,
  };
  session.music = fresh;
  return fresh;
}

export function getCachedMusicRender(sessionId: string | undefined, renderRef: string): CachedRenderEntry | null {
  return getSessionMusicState(getHumanSession(sessionId)).renders.get(renderRef) ?? null;
}

export function getCachedMusicScore(sessionId: string | undefined, scoreRef: string): CachedScoreEntry | null {
  return getSessionMusicState(getHumanSession(sessionId)).scores.get(scoreRef) ?? null;
}

export function storeSessionScore(
  state: SessionMusicState,
  score: Score,
  scoreSha256: string,
  opts: { setActive?: boolean; setTakeB?: boolean; variantRefs?: readonly string[] } = {},
): CachedScoreEntry {
  const ref = `score_${state.seq++}_${scoreSha256.slice(0, 8)}`;
  const entry: CachedScoreEntry = {
    ref,
    score,
    scoreSha256,
    ...(opts.variantRefs ? { variantRefs: opts.variantRefs } : {}),
  };
  state.scores.set(ref, entry);
  if (opts.setActive !== false) state.activeScoreRef = ref;
  if (opts.setTakeB) state.activeTakeBScoreRef = ref;
  return entry;
}

export function summarizeScore(score: Score): Record<string, unknown> {
  const spq = score.tempo[0]?.spq ?? [24000, 1];
  const bpm = Math.round((SAMPLE_RATE * 60 * spq[1]) / spq[0]);
  const bars = score.song.sections.reduce((acc, s) => Math.max(acc, s.startBar + s.bars), 0);
  const dropSample = tickToSampleFromMap(score.tempo, score.brief.climaxTick);
  const dropFrame = sampleToFrame(dropSample);
  const totalFrames = Math.max(1, score.clock.totalFrames);
  const climaxPct = Math.round((dropFrame / totalFrames) * 1000) / 10;
  const dropSec = score.song.sections.find((s) => s.role === 'drop');
  const dropBar = dropSec ? dropSec.startBar : Math.round((bars * dropFrame) / totalFrames);
  const fgCount = score.song.tracks.filter((t) => isForegroundTrack(t)).length;
  return {
    mode: score.composerVersion === STANDALONE_COMPOSER_VERSION ? 'standalone' : 'cue',
    bpm,
    bars,
    key: score.key,
    ...(score.composerVersion === STANDALONE_COMPOSER_VERSION ? { mood: score.sonic.accents?.[0] } : {}),
    // Standalone scores have a melodic peak (`climaxPct`) but no drop.
    dropBar: score.composerVersion === STANDALONE_COMPOSER_VERSION ? null : dropBar,
    dropFrame: score.composerVersion === STANDALONE_COMPOSER_VERSION ? null : dropFrame,
    climaxPct,
    foregroundStreams: Math.min(3, fgCount),
    tension: score.tension,
    sections: score.song.sections.map((s) => ({
      id: s.id,
      role: s.role,
      startBar: s.startBar,
      bars: s.bars,
      energy: s.energy,
    })),
  };
}

function resolveVisualCodeSafe(visualCartridgeId?: string): string {
  if (!visualCartridgeId) return 'B07';
  return normalizeVisualCartridgeCode(visualCartridgeId) ?? visualCartridgeId.trim().slice(0, 24);
}

function safeSlug(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^[_-]+/, '').slice(0, 48) || 'default';
}

function musicRenderStatus(
  result: RenderMusicAudioResult,
  repeatScoreSha256 = result.scoreSha256,
  gatePass = result.gate.pass,
) {
  const replay = result.gate.checks.find((check) => check.id === 'T7' && !check.skipped);
  return {
    gatePass,
    replayVerified: replay ? replay.ok && repeatScoreSha256 === result.scoreSha256 : null,
  };
}

function handleListSonicCartridges(args: Record<string, unknown>): McpToolResult {
  const session = getHumanSession(args.sessionId);
  const visual = typeof args.visualCartridgeId === 'string' && args.visualCartridgeId.trim() ? args.visualCartridgeId.trim() : undefined;
  const cartridges = listSonicCartridges(visual).map((c) => ({
    id: c.id,
    title: c.title,
    group: c.group,
    tier: c.tier,
    pairs: [...c.pairs],
    tempo: { min: c.tempo.minBpm, max: c.tempo.maxBpm, picks: [...c.tempo.picksBpm] },
    previewUri: `sakugra://sonic/${c.id}/preview`,
  }));
  return makeTextResult(
    { kind: 'music_cartridges', ok: true, sessionId: session.id, cartridges },
    `Listed ${cartridges.length} sonic cartridge(s): ${cartridges.map((c) => `${c.id} ${c.title}`).join(', ')}`,
  );
}

function handleComposeScore(args: Record<string, unknown>): McpToolResult {
  const session = getHumanSession(args.sessionId);
  const music = getSessionMusicState(session);
  const arc = typeof args.arc === 'string' ? args.arc.trim() : '';
  if (!arc) return makeError('arc (1..7 words) is required');
  const durationFrames = args.durationFrames;
  if (typeof durationFrames !== 'number' || !Number.isInteger(durationFrames) || durationFrames < 240 || durationFrames > 10800) {
    return makeError('durationFrames must be an integer in 240..10800');
  }
  const seed = args.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed)) {
    return makeError('seed (integer) is required');
  }

  const salt =
    typeof args.salt === 'string' && args.salt.trim().length > 0
      ? args.salt.trim()
      : sha256Hex(utf8(`sakugra.salt/1:${session.id}:${seed}:${arc}`)).slice(0, 32);

  const visualRaw = typeof args.visualCartridgeId === 'string' && args.visualCartridgeId.trim() ? args.visualCartridgeId.trim() : undefined;
  const visualCode = visualRaw ? resolveVisualCodeSafe(visualRaw) : undefined;
  const cartridgeId =
    typeof args.sonicCartridge === 'string' && args.sonicCartridge.trim()
      ? args.sonicCartridge.trim()
      : visualRaw
        ? resolveSonicCartridgeForVisual(visualRaw)
        : 'S-B1';

  const anchors = Array.isArray(args.anchors) ? (args.anchors as PictureAnchor[]) : undefined;
  const preferredBpm = typeof args.bpm === 'number' && Number.isFinite(args.bpm) ? args.bpm : undefined;
  const variantCount = typeof args.variants === 'number' && Number.isInteger(args.variants) ? clamp(args.variants, 1, 5) : 1;

  const opts = {
    arc,
    cartridgeId,
    visualCartridgeIds: [visualCode ?? (cartridgeId === 'S-B1' ? 'B07' : `${cartridgeId.slice(2, 3)}01`)],
    totalFrames: durationFrames,
    seed,
    salt,
    ...(anchors ? { anchors } : {}),
    ...(preferredBpm !== undefined ? { preferredBpm } : {}),
  };

  const applyTakes = (score: Score): { readonly score: Score; readonly sha: string } => {
    const incoming = Array.isArray(args.takeRefs) ? (args.takeRefs as ScoreTakeRef[]) : [];
    const mergedTakes = incoming.length > 0 ? incoming : music.takes;
    if (mergedTakes.length === 0) return { score, sha: sha256Hex(utf8(canonicalJson(score))) };
    const updated: Score = { ...score, takes: [...mergedTakes], authorship: 'mixed' };
    return { score: updated, sha: sha256Hex(utf8(canonicalJson(updated))) };
  };

  let primaryEntry: CachedScoreEntry;
  let variantSummaries: Record<string, unknown>[] | undefined;

  // No picture sync and no cartridge requested: compose a self-contained tune instead of a cue.
  const standalone = !asksForCueScore(args);
  const mood = typeof args.mood === 'string' ? (args.mood as StandaloneMood) : undefined;
  if (mood !== undefined && !STANDALONE_MOODS.includes(mood)) return makeError(`mood must be one of ${STANDALONE_MOODS.join(', ')}`);
  if (mood !== undefined && !standalone) return makeError('mood applies to standalone scores only; drop the picture or cartridge arguments');
  const exactBpm = 115_200 / durationFrames;
  if (standalone && preferredBpm !== undefined && Math.abs(preferredBpm - exactBpm) > 0.5) {
    return makeError(`standalone tempo follows durationFrames (${exactBpm.toFixed(2)} BPM); for ${preferredBpm} BPM pass durationFrames ${Math.round(115_200 / preferredBpm)}`);
  }
  const takesOf = (count: number) => composeStandaloneVariants({ arc, totalFrames: durationFrames, seed, salt, mood }, count);

  if (variantCount > 1) {
    const multi = standalone ? { variants: takesOf(variantCount) } : composeScoreVariants(opts, variantCount);
    const stored = multi.variants.map((v, idx) => {
      const fin = applyTakes(v.score);
      return storeSessionScore(music, fin.score, fin.sha, { setActive: idx === 0, setTakeB: idx === 1 });
    });
    primaryEntry = stored[0];
    variantSummaries = stored.map((e, idx) => ({
      label: multi.variants[idx].label,
      scoreRef: e.ref,
      scoreSha256: e.scoreSha256,
      salt: e.score.salt,
      hookFingerprint: multi.variants[idx].hookFingerprint,
    }));
  } else {
    const composed = standalone ? takesOf(1)[0] : composeScore(opts);
    const fin = applyTakes(composed.score);
    primaryEntry = storeSessionScore(music, fin.score, fin.sha, { setActive: true });
  }

  const lintReport = lintScore(primaryEntry.score);
  const summary = summarizeScore(primaryEntry.score);
  const lint = lintReport.issues.map((i) => ({
    id: i.code,
    law: i.law,
    ok: i.severity !== 'error',
    severity: i.severity,
    message: i.message,
  }));

  return makeTextResult(
    {
      kind: 'music_score',
      ok: true,
      sessionId: session.id,
      scoreRef: primaryEntry.ref,
      scoreSha256: primaryEntry.scoreSha256,
      salt: primaryEntry.score.salt,
      sonicCartridge: primaryEntry.score.sonic.cartridge,
      visualCartridgeId: primaryEntry.score.sonic.visual[0] ?? null,
      totalFrames: primaryEntry.score.clock.totalFrames,
      summary,
      lint,
      pullSheet: { vaultPct: lintReport.pullSheet.vaultPct, ok: lintReport.pullSheet.ok },
      ...(variantSummaries ? { variants: variantSummaries } : {}),
      ai_generated_samples: 0,
    },
    `Composed ${standalone ? `standalone ${String(summary.mood)}` : primaryEntry.score.sonic.cartridge} score (${primaryEntry.ref}, ${String(summary.bpm)} BPM, ${String(summary.bars)} bars${standalone ? '' : `, drop frame ${String(summary.dropFrame)}`}). SHA-256 ${primaryEntry.scoreSha256.slice(0, 12)}.`,
  );
}

function handleArrangeScore(args: Record<string, unknown>): McpToolResult {
  const session = getHumanSession(args.sessionId);
  const music = getSessionMusicState(session);
  const scoreRef = typeof args.scoreRef === 'string' ? args.scoreRef.trim() : '';
  const cached = music.scores.get(scoreRef);
  if (!cached) return makeError(`unknown scoreRef "${scoreRef}" in session "${session.id}"`);
  if (!Array.isArray(args.ops) || args.ops.length === 0) {
    return makeError('ops must be a non-empty array of typed arrange operations');
  }
  for (const rawOp of args.ops) {
    const opName = rawOp && typeof rawOp === 'object' ? (rawOp as { op?: unknown }).op : undefined;
    if (typeof opName !== 'string' || !ALLOWED_ARRANGE_OPS.has(opName)) {
      return makeError(
        `unsupported arrange op "${String(opName ?? 'unknown')}". Raw note writes (such as setNotes) are banned under Zero-AI Music law; allowed ops: ${Array.from(ALLOWED_ARRANGE_OPS).join(', ')}`,
      );
    }
  }

  if (cached.score.composerVersion === STANDALONE_COMPOSER_VERSION) {
    const cueOp = (args.ops as ArrangeOp[]).find((o) => CUE_ONLY_ARRANGE_OPS.includes(o.op));
    if (cueOp) return makeError(`arrange op "${cueOp.op}" applies to cue scores; recompose a standalone score with a new seed or durationFrames`);
  }

  const arranged = applyArrangeOps(cached.score, args.ops as ArrangeOp[]);
  const stored = storeSessionScore(music, arranged.score, arranged.scoreSha256, { setActive: true });
  return makeTextResult(
    {
      kind: 'music_arrange',
      ok: true,
      sessionId: session.id,
      scoreRef: stored.ref,
      scoreSha256: stored.scoreSha256,
      totalFrames: stored.score.clock.totalFrames,
      diff: arranged.diff,
      summary: summarizeScore(stored.score),
      ai_generated_samples: 0,
    },
    `Arranged ${stored.ref}: +${arranged.diff.eventsAdded}/-${arranged.diff.eventsRemoved}/~${arranged.diff.eventsChanged} events, ${arranged.diff.stemBarsInvalidated.length} stem-bars invalidated.`,
  );
}

function handleRenderAudio(args: Record<string, unknown>, ctx: ToolCallContext): McpToolResult {
  const session = getHumanSession(args.sessionId);
  const music = getSessionMusicState(session);

  let score: Score;
  let scoreRef = typeof args.scoreRef === 'string' && args.scoreRef.trim() ? args.scoreRef.trim() : '';
  if (args.score && typeof args.score === 'object' && !Array.isArray(args.score)) {
    const errs = validateScore(args.score as Score);
    if (errs.length > 0) return makeError(`invalid inline score: ${errs.join('; ')}`);
    score = args.score as Score;
    scoreRef = storeSessionScore(music, score, sha256Hex(utf8(canonicalJson(score))), { setActive: true }).ref;
  } else {
    const cached = music.scores.get(scoreRef || music.activeScoreRef || '');
    if (!cached) return makeError('scoreRef (or inline score) is required; compose a score first with sakugra_compose_score');
    score = cached.score;
    scoreRef = cached.ref;
  }

  const profile: 'master' | 'social' = args.profile === 'social' ? 'social' : 'master';
  const includeStems = args.stems !== false;
  const bits: 24 | 16 = args.bits === 16 ? 16 : 24;

  const renderOptions = {
    maxCorrectionPasses: 0,
    throwOnGateFailure: false,
  };
  const repeatPcmSha256 = args.verifyRepeatAudio === true
    ? renderMusicAudio(score, { ...renderOptions, renderSightPlate: false }).master.pcmSha256
    : undefined;
  const rendered = renderMusicAudio(score, {
    ...renderOptions,
    renderSightPlate: true,
    repeatPcmSha256,
  });
  const renderRef = `render_${music.seq++}_${rendered.master.pcmSha256.slice(0, 8)}`;
  const root = resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT);
  const outDir = confine(root, `_music/${safeSlug(session.id)}/${renderRef}`);
  const uris = writeRenderArtifacts(rendered, outDir, profile, bits, includeStems);

  const chosen = profile === 'social' ? rendered.social : rendered.master;
  const previewStart = Math.max(0, rendered.mixPlan.climaxSample - Math.floor(SAMPLE_RATE * 0.5));
  const previewAudioBase64 = encodePreviewWavMono16(chosen.l, chosen.r, previewStart, 3);

  music.renders.set(renderRef, {
    ref: renderRef,
    scoreRef,
    profile,
    result: rendered,
    outDir,
    masterUri: uris.masterUri,
    stemUris: uris.stemUris,
    timelineRef: uris.timelineRef,
    plateUri: uris.plateUri,
    receiptUri: uris.receiptUri,
  });
  music.activeRenderRef = renderRef;

  const recipeV2 = buildMusicRecipeV2Json({
    score,
    visualCartridgeId: score.sonic.visual[0] ?? 'B07',
    aspect: '9:16',
    profile,
    scoreSha256: rendered.scoreSha256,
    masterPcmSha256: rendered.master.pcmSha256,
  });

  const gates = rendered.gate.checks.map((c) => ({
    id: c.id,
    tier: c.tier,
    ok: c.ok,
    name: c.name,
    value: c.value,
    want: c.want,
    detail: c.detail ?? '',
  }));

  const res = makeTextResult(
    {
      kind: 'music_render',
      ok: true,
      sessionId: session.id,
      renderRef,
      scoreRef,
      scoreSha256: rendered.scoreSha256,
      profile,
      masterUri: uris.masterUri,
      stemUris: uris.stemUris,
      timelineRef: uris.timelineRef,
      pcmSha256: chosen.pcmSha256,
      masterPcmSha256: rendered.master.pcmSha256,
      lufs: Math.round(chosen.metrics.lufsI * 100) / 100,
      truePeakDbtp: Math.round(chosen.metrics.truePeakDbtp * 100) / 100,
      gates,
      ...musicRenderStatus(rendered),
      plateUri: uris.plateUri,
      receiptUri: uris.receiptUri,
      merkleRoot: rendered.merkle.root,
      previewAudioBase64,
      recipeV2,
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
    },
    `Rendered ${renderRef} (${profile}, ${chosen.metrics.lufsI.toFixed(1)} LUFS, ${chosen.metrics.truePeakDbtp.toFixed(1)} dBTP, Gate 9 ${rendered.gate.pass ? 'PASS' : 'FAIL'}). PCM SHA-256 ${chosen.pcmSha256.slice(0, 12)}.`,
  );
  res.content.push({ type: 'audio', mimeType: 'audio/wav', data: previewAudioBase64 });
  return res;
}

function handleAuditMix(args: Record<string, unknown>, ctx: ToolCallContext): McpToolResult {
  const session = getHumanSession(args.sessionId);
  const music = getSessionMusicState(session);
  const renderRef = typeof args.renderRef === 'string' && args.renderRef.trim() ? args.renderRef.trim() : music.activeRenderRef ?? '';
  const entry = music.renders.get(renderRef);
  if (!entry) return makeError(`unknown renderRef "${renderRef}" in session "${session.id}"`);

  if (args.referenceWavPath !== undefined && args.referenceProfile !== undefined) {
    return makeError('Supply either referenceWavPath or referenceProfile');
  }
  const profile = args.profile;
  const cartridgeId = args.cartridgeId;
  if (profile !== undefined && ![...COMFORT_PROFILE_IDS, ...SONIC_CARTRIDGE_IDS].some((id) => id === profile)) {
    return makeError('profile must be a Sakugra comfort profile or sonic cartridge ID');
  }
  if (cartridgeId !== undefined && !SONIC_CARTRIDGE_IDS.some((id) => id === cartridgeId)) {
    return makeError('cartridgeId must be a Sakugra sonic cartridge ID');
  }
  const reference = args.referenceWavPath !== undefined
    ? extractReferenceProfile(readMusicInput(args.referenceWavPath, 'wav', ctx))
    : args.referenceProfile !== undefined ? parseReferenceProfile(args.referenceProfile) : undefined;
  const options = {
    profile: typeof profile === 'string' ? profile : undefined,
    cartridgeId: typeof cartridgeId === 'string' ? cartridgeId : undefined,
  };
  const useProfile = options.profile !== undefined || options.cartridgeId !== undefined;
  const wav = useProfile || reference ? readFileSync(entry.masterUri) : undefined;
  const referenceDistance = reference && wav ? computeReferenceDistance(extractReferenceProfile(wav), reference) : undefined;
  const audited = useProfile && wav ? auditMusicProfile(entry.result, wav, entry.outDir, options) : undefined;
  const gate = audited?.gate ?? entry.result.gate;
  const gates = gate.checks.map((c) => ({
    id: c.id,
    tier: c.tier,
    ok: c.ok,
    name: c.name,
    value: c.value,
    want: c.want,
    detail: c.detail ?? '',
  }));
  const fixes = suggestAuditFixes({ ...entry.result, gate });
  return makeTextResult(
    {
      kind: 'music_audit',
      ok: true,
      sessionId: session.id,
      renderRef,
      pass: gate.pass,
      ...musicRenderStatus(entry.result, entry.repeatScoreSha256, gate.pass),
      tierTPass: gate.tierTPass,
      tierLPass: gate.tierLPass,
      gates,
      fixes,
      sonicProfile: gate.tierL.metrics.comfort?.targetProfile ?? gate.tierL.metrics.profile,
      plateUri: audited?.plateUri ?? entry.plateUri,
      ...(audited ? { acousticSight: audited.acousticSight } : {}),
      ...(referenceDistance ? { referenceDistance } : {}),
      ai_generated_samples: 0,
    },
    `Mix audit ${renderRef}: ${gate.pass ? 'PASS' : 'FAIL'} (${gates.filter((g) => !g.ok).length} failing checks, ${fixes.length} suggested arrange fixes).`,
  );
}

function handleExplainSample(args: Record<string, unknown>): McpToolResult {
  const session = getHumanSession(args.sessionId);
  const music = getSessionMusicState(session);
  const renderRef = typeof args.renderRef === 'string' && args.renderRef.trim() ? args.renderRef.trim() : music.activeRenderRef ?? '';
  const entry = music.renders.get(renderRef);
  if (!entry) return makeError(`unknown renderRef "${renderRef}" in session "${session.id}"`);

  const exp = explainRenderedSample(entry.result, {
    frame: typeof args.frame === 'number' ? args.frame : undefined,
    sample: typeof args.sample === 'number' ? args.sample : undefined,
  });

  return makeTextResult(
    {
      kind: 'music_explain',
      ok: true,
      sessionId: session.id,
      renderRef,
      ...exp,
      ai_generated_samples: 0,
    },
    `Frame ${exp.frame} (bar ${exp.bar}, beat ${exp.beat}, ${exp.section}): ${exp.active.length} active voice(s), duck ${exp.duckCdB} cdB, limiter GR ${exp.limiterGrCdB} cdB, Merkle ${exp.merkleLeaf.slice(0, 12)}.`,
  );
}

async function handleRenderMusicVideo(args: Record<string, unknown>, ctx: ToolCallContext): Promise<McpToolResult> {
  const session = getHumanSession(args.sessionId);
  const music = getSessionMusicState(session);

  const visualCartridgeId = typeof args.visualCartridgeId === 'string' ? args.visualCartridgeId.trim() : '';
  if (!visualCartridgeId) return makeError('visualCartridgeId is required');

  let score: Score;
  let scoreRef = typeof args.scoreRef === 'string' && args.scoreRef.trim() ? args.scoreRef.trim() : '';
  if (args.score && typeof args.score === 'object' && !Array.isArray(args.score)) {
    const errs = validateScore(args.score as Score);
    if (errs.length > 0) return makeError(`invalid inline score: ${errs.join('; ')}`);
    score = args.score as Score;
    scoreRef = storeSessionScore(music, score, sha256Hex(utf8(canonicalJson(score))), { setActive: true }).ref;
  } else {
    const cached = music.scores.get(scoreRef || music.activeScoreRef || '');
    if (!cached) return makeError('score or scoreRef is required');
    score = cached.score;
    scoreRef = cached.ref;
  }

  const aspect = typeof args.aspect === 'string' && args.aspect in MUSIC_ASPECTS ? args.aspect : '9:16';
  const [width, height] = MUSIC_ASPECTS[aspect];
  const profile: 'master' | 'social' = args.profile === 'social' ? 'social' : 'master';
  const skipVideo = args.skipVideo === true;

  const root = resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT);
  const renderRef = `mv_${music.seq++}_${sha256Hex(utf8(canonicalJson(score))).slice(0, 8)}`;
  const relDir =
    typeof args.outDir === 'string' && args.outDir.trim().length > 0
      ? args.outDir.trim()
      : `_music/${safeSlug(session.id)}/${renderRef}`;
  const outDir = confine(root, relDir);

  const res = await renderMusicVideo({
    score,
    outDir,
    width,
    height,
    skipVideo,
    verifyRepeatAudio: args.verifyRepeatAudio === true,
    throwOnReplayMismatch: false,
    maxCorrectionPasses: 0,
    throwOnGateFailure: false,
  });

  const masterUri = res.files['master_48k24.wav'].replace(/\\/g, '/');
  const timelineRef = res.files['timeline.avtl.json'].replace(/\\/g, '/');
  const receiptUri = res.files['receipt.json'].replace(/\\/g, '/');
  const plateUri = res.files['acoustic_sight_plate.png'] ? res.files['acoustic_sight_plate.png'].replace(/\\/g, '/') : null;
  const mp4Key = profile === 'social' ? 'video_social.mp4' : 'video_master.mp4';
  const mp4Uri = res.files[mp4Key] ? res.files[mp4Key].replace(/\\/g, '/') : null;
  const stemUris = res.audio.stems.map((s) => res.files[s.path].replace(/\\/g, '/'));

  music.renders.set(renderRef, {
    ref: renderRef,
    scoreRef,
    profile,
    result: res.audio,
    outDir,
    masterUri,
    stemUris,
    timelineRef,
    plateUri,
    receiptUri,
    repeatScoreSha256: res.repeatScoreSha256,
  });
  music.activeRenderRef = renderRef;

  const recipeV2 = buildMusicRecipeV2Json({
    score,
    visualCartridgeId,
    aspect,
    profile,
    scoreSha256: res.audio.scoreSha256,
    masterPcmSha256: res.audio.master.pcmSha256,
  });

  return makeTextResult(
    {
      kind: 'music_video',
      ok: true,
      ...musicRenderStatus(res.audio, res.repeatScoreSha256),
      sessionId: session.id,
      renderRef,
      scoreRef,
      mp4Uri,
      masterUri,
      stemUris,
      timelineRef,
      plateUri,
      receiptUri,
      hashes: {
        score_sha256: res.audio.scoreSha256,
        master_pcm_sha256: res.audio.master.pcmSha256,
        merkle_root: res.audio.merkle.root,
      },
      recipeV2,
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
    },
    `Rendered music video bundle ${renderRef} (${visualCartridgeId}, ${aspect}, ${profile}). Master PCM SHA-256 ${res.audio.master.pcmSha256.slice(0, 12)}.`,
  );
}

/** Dispatch one of the 7 Sakugra Music MCP tools. */
export async function dispatchMcpMusicTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolCallContext = {},
): Promise<McpToolResult> {
  try {
    switch (name) {
      case 'sakugra_list_sonic_cartridges':
        return handleListSonicCartridges(args);
      case 'sakugra_compose_score':
        return handleComposeScore(args);
      case 'sakugra_arrange_score':
        return handleArrangeScore(args);
      case 'sakugra_render_audio':
        return handleRenderAudio(args, ctx);
      case 'sakugra_audit_mix':
        return handleAuditMix(args, ctx);
      case 'sakugra_explain_sample':
        return handleExplainSample(args);
      case 'sakugra_render_music_video':
        return await handleRenderMusicVideo(args, ctx);
      default:
        return makeError(`unknown music tool "${name}"`);
    }
  } catch (err) {
    return makeError((err as Error).message ?? String(err));
  }
}
