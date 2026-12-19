/** The 7 plain-English MCP verbs and their approval loop, synced to per-thread Live Preview. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  COMPANION_ENVIRONMENT_MODES,
  SAKUGRA_WORKFLOW_KINDS,
  SKETCH_LAYER_KINDS,
  STAGE_GATE_LABELS,
  STYLE_CARTRIDGES,
  STYLE_CARTRIDGE_BY_ID,
  WORKFLOW_LABELS,
  activeStageId,
  approveWorkflowStage,
  clampPercent,
  createInitialWorkflowState,
  inferWorkflowKindFromIdea,
  hashFilm,
  isStageGateId,
  isWorkflowKind,
  sha256Hex,
  validateSketchDocument,
  type CompanionEnvironmentMode,
  type SakugraWorkflowKind,
  type SketchDocument,
  type StageCandidate,
  type WorkflowStageState,
} from '@sakugra/contracts';
import { compileRedlineHints } from '@sakugra/pixel-renderer';
import { coachUri, saveSessionCoach } from './mcp/coachResource.ts';
import { editSessionFilm } from './mcp/filmPlanning.ts';
import { EXPORT_FORMATS, HUMAN_MCP_TOOLS, IMPORT_KINDS, SKETCH_MODES } from './mcp/humanToolSchemas.ts';
import { auditVisualReadabilityGate10 } from './mcp/readabilityGate.ts';
import { planCreativeIdea } from './coDirector.ts';
import { translateHumanDirection, vibeProfileFor, type HumanDirectionDeltas } from './director/humanTasteTranslator.ts';
import { isGroundedArchetype, matchGroundedArchetype } from './director/narrativeStageProofs.ts';
import { buildFaithfulAndWildcardPitches, planMotionMicroBurst } from './director/wildcardCounterPitch.ts';
import { HUMAN_ASPECTS, renderHumanProof, type HumanProof } from './humanProofRender.ts';
import { parseMp4Args, readRequestedFilm, renderApprovedMp4, renderRequestedFilm } from './humanMp4Export.ts';
import {
  DEFAULT_SESSION_ID,
  getHumanSession,
  listHumanSessionIds,
  replaceHumanSession,
  resetHumanSessionStore,
  type HumanSession,
} from './humanSessionStore.ts';
import { SAKUGRA_APP_RESOURCE_URI } from './mcpAppHtml.ts';
import {
  handleAdjustMusic,
  handleCreateSoundBrief,
  handleExportMusic,
  handleImportMusicTake,
} from './mcpMusicHumanHooks.ts';
import { makeError, makeTextResult, studioMirrorTarget, type McpToolResult, type ToolCallContext } from './mcpToolsSpec.ts';
import { exportUnifiedSessionPiece } from './mcp/v4ExportAndC2pa.ts';
import { handleV4LlmTool } from './mcp/v4SceneTools.ts';
import { handleExportSequenceMcp } from './mcp/v4SequenceHandlers.ts';
import type { DirectorLiveState } from './server/directorStateApi.ts';
import { confine } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT } from './server/proc.ts';

export interface HumanVerbDeps {
  readonly ctx: ToolCallContext;
  readonly dispatch: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>;
  readonly studioJson: (path: string, body?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
}

const ASPECTS = HUMAN_ASPECTS;

export { HUMAN_MCP_TOOLS };

const HUMAN_NAMES: ReadonlySet<string> = new Set(HUMAN_MCP_TOOLS.map((t) => t.name));
export const isHumanVerb = (name: string): boolean => HUMAN_NAMES.has(name);

export const resetHumanSession = (sessionId?: string): void => resetHumanSessionStore(sessionId);

const save = (session: HumanSession, patch: Record<string, unknown>): void => {
  const r = session.store.update(patch);
  if (!r.ok) throw new Error(r.error);
};

/** Take on what the user did in the optional desktop Viewer since the last call (default thread only). */
async function pullStudio(session: HumanSession, deps: HumanVerbDeps): Promise<DirectorLiveState | null> {
  if (session.id !== DEFAULT_SESSION_ID) return null;
  const live = ((await deps.studioJson('api/director-state'))?.state ?? null) as DirectorLiveState | null;
  if (!live) return null;
  const ws = live.workflowState;
  if (ws && (ws.candidates.length || ws.lockedStages.length)) {
    save(session, { workflowState: ws, grit: live.grit, detail: live.detail, detailUpdatedBy: live.detailUpdatedBy === 'user' ? 'user' : 'llm', environmentMode: live.environmentMode, cartridgeId: live.cartridgeId });
  } else if (live.detailUpdatedBy === 'user') save(session, { detail: live.detail, detailUpdatedBy: 'user' });
  if (live.sketchDoc) save(session, { sketchDoc: live.sketchDoc, sketchUpdatedBy: live.sketchUpdatedBy });
  return live;
}

/** Mirror the piece to the optional desktop Viewer (default thread only). A locked canvas only receives the step note. */
async function pushStudio(session: HumanSession, deps: HumanVerbDeps, live: DirectorLiveState | null, toolName: string, summary: string): Promise<boolean> {
  if (!live || session.id !== DEFAULT_SESSION_ID) return false;
  const s = session.store.get();
  const lastLlmStep = { tool: toolName, summary: summary.slice(0, 1000) };
  const post = live.canvasLocked
    ? { lastLlmStep }
    : {
        lastLlmStep, workflowState: s.workflowState, grit: s.grit, cartridgeId: s.cartridgeId, environmentMode: s.environmentMode,
        ...(s.detailUpdatedBy === 'llm' ? { detail: s.detail, detailUpdatedBy: 'llm' } : {}),
      };
  return (await deps.studioJson('api/director-state', post)) !== null;
}

type Proof = HumanProof;
const renderProof = renderHumanProof;

const reply = (structured: Record<string, unknown>, text: string, ...pngs: Uint8Array[]): McpToolResult => {
  const r = makeTextResult(structured, text, pngs[0]);
  for (const png of pngs.slice(1)) r.content.push({ type: 'image', mimeType: 'image/png', data: Buffer.from(png).toString('base64') });
  return r;
};

const stageLine = (ws: WorkflowStageState): string => {
  const done = ws.status === 'locked';
  return done
    ? `${WORKFLOW_LABELS[ws.workflow]}: every stage is approved.`
    : `${WORKFLOW_LABELS[ws.workflow]}, stage ${ws.activeStageIndex + 1} of ${ws.stages.length}: ${STAGE_GATE_LABELS[activeStageId(ws)]}.`;
};
const nextChoices = (ws: WorkflowStageState): string[] =>
  ws.status === 'locked'
    ? ['Export it with sakugra_export.', 'Start something new with sakugra_create.']
    : ['Tell me what to change (sakugra_adjust).', 'Pick Take A or B and approve it (sakugra_approve).', 'Draw on it (sakugra_sketch).'];

const selected = (ws: WorkflowStageState): StageCandidate | undefined => ws.candidates.find((c) => c.id === ws.selectedCandidate);

const findStyle = (v: string) => STYLE_CARTRIDGES.find((c) => c.id === v || c.shortCode.split(' ')[0].toLowerCase() === v.toLowerCase() || c.title.toLowerCase() === v.toLowerCase());

const badEnum = (args: Record<string, unknown>, key: string, allowed: readonly string[]): string | null =>
  args[key] === undefined || allowed.includes(args[key] as string) ? null : `${key} must be one of ${allowed.join(', ')}`;
const badDial = (args: Record<string, unknown>, key: string): string | null =>
  args[key] === undefined || (typeof args[key] === 'number' && (args[key] as number) >= 0 && (args[key] as number) <= 100) ? null : `${key} must be a number 0..100`;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

async function create(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const idea = text(args.idea);
  if (!idea) return makeError('idea (non-empty string) is required');
  const problem = badEnum(args, 'workflow', SAKUGRA_WORKFLOW_KINDS) ?? badEnum(args, 'aspect', Object.keys(ASPECTS)) ?? badDial(args, 'grit');
  if (problem) return makeError(problem);
  const style = args.style === undefined ? undefined : findStyle(text(args.style));
  if (args.style !== undefined && !style) return makeError(`unknown style "${String(args.style).slice(0, 60)}"`);
  const sketch = args.sketchDoc === undefined ? null : validateSketchDocument(args.sketchDoc);
  if (args.sketchDoc !== undefined && !sketch) return makeError('sketchDoc is not a valid sketch');
  const workflow: SakugraWorkflowKind = isWorkflowKind(args.workflow) ? args.workflow : sketch ? 'sketch_lift' : inferWorkflowKindFromIdea(idea);

  const session = replaceHumanSession(args.sessionId, true);
  const live = session.id === DEFAULT_SESSION_ID ? (((await deps.studioJson('api/director-state'))?.state ?? null) as DirectorLiveState | null) : null;
  if (live?.detailUpdatedBy === 'user') save(session, { detail: live.detail, detailUpdatedBy: 'user' });
  session.idea = idea;
  session.aspect = (args.aspect as string | undefined) ?? '4:3';
  session.subject = workflow === 'sprite_sheet'
    ? 'sprite'
    : /\b(bust|statue|portrait)\b/i.test(idea)
      ? 'founder_bust'
      : /\b(astrolabe|compass|orrery)\b/i.test(idea)
        ? 'astrolabe'
        : matchGroundedArchetype(idea);

  const intent = workflow === 'motion_reel' ? 'motion_60fps' : workflow === 'sprite_sheet' ? 'any' : 'still_poster';
  const pitch = buildFaithfulAndWildcardPitches(idea, style?.id ?? planCreativeIdea(idea, { history: true, intent }).cartridge.id, { renderIntent: intent, allowRawOverride: style !== undefined });
  const takes = [
    { id: 'A' as const, label: 'Take A, faithful', cart: STYLE_CARTRIDGE_BY_ID[pitch.takeA.heroCartridgeId] },
    { id: 'B' as const, label: 'Take B, wildcard', cart: STYLE_CARTRIDGE_BY_ID[pitch.takeB.heroCartridgeId] },
  ];
  const grit = clampPercent(args.grit as number, 50);
  save(session, { grit, cartridgeId: takes[0].cart.id, ...(sketch ? { sketchDoc: sketch, sketchUpdatedBy: 'llm' } : {}) });
  const proofs: Proof[] = [];
  const candidates: StageCandidate[] = [];
  const baseZoom = session.zoom;
  for (const t of takes) {
    session.zoom = t.id === 'B' ? Math.max(0.7, baseZoom * 0.86) : baseZoom;
    const p = await renderProof(session, t.cart.id);
    proofs.push(p);
    session.takeProofs[t.id] = { sha256: p.sha256, cartridgeId: t.cart.id, width: p.width, height: p.height, pngBase64: Buffer.from(p.png).toString('base64') };
    candidates.push({
      id: t.id, label: t.label, cartridgeId: t.cart.id, previewSha256: p.sha256,
      summary: t.id === 'A' ? `${t.cart.title}, medium framing close to your words.` : `${t.cart.title}, wider 0.86x scale with bolder contrast.`,
    });
  }
  session.zoom = baseZoom;
  let musicInfo: Record<string, unknown> | undefined;
  if (args.soundBrief !== undefined) {
    const sb = handleCreateSoundBrief(session, args.soundBrief, takes[0].cart.id);
    if ('error' in sb) return makeError(sb.error);
    musicInfo = {
      scoreRef: sb.scoreRef,
      scoreSha256: sb.scoreSha256,
      cartridgeId: sb.cartridgeId,
      bpm: sb.bpm,
      dropFrame: sb.dropFrame,
      takeBScoreRef: sb.takeBScoreRef,
      takeBScoreSha256: sb.takeBScoreSha256,
    };
  }
  save(session, { workflowState: createInitialWorkflowState(workflow, { candidates, grit, craftAssist: sketch?.craftAssist }) });
  const st = session.store.get();
  const ws = st.workflowState;
  const summary = `${stageLine(ws)} A: ${candidates[0].summary} B: ${candidates[1].summary}`;
  const film = editSessionFilm(session, { cartridgeId: takes[0].cart.id, sketch, grade: true });
  const coach = saveSessionCoach(session.id, 'takes', { ...pitch });
  const synced = await pushStudio(session, deps, live, 'sakugra_create', summary);
  if (synced && sketch && !live!.canvasLocked) await deps.studioJson('api/sketch', { sketchDoc: sketch, updatedBy: 'llm' });
  return reply(
    {
      kind: 'create', ok: true, sessionId: session.id, filmSha256: hashFilm(film), coachUri: coach, idea: session.idea, workflowState: ws, stage: activeStageId(ws), candidates,
      grit: st.grit, detail: st.detail, environmentMode: st.environmentMode, cartridgeId: st.cartridgeId,
      ...(musicInfo ? { music: musicInfo, ai_generated_samples: 0 } : {}),
      receipts: proofs.map((p) => p.receipt), sha256: proofs[0].sha256, verified: proofs.every((p) => p.verified), ai_generated_pixels: 0,
      ...(isGroundedArchetype(session.subject) ? { groundedArchetype: session.subject } : {}),
      viewerSynced: synced, nextChoices: nextChoices(ws),
    },
    `${summary}\n${isGroundedArchetype(session.subject) ? 'These proofs stage a grounded 3D scene archetype matched to your prompt.' : 'These proofs use a library subject to show style and mood, not a literal drawing of your idea.'} Zero AI pixels.\nNext: ${nextChoices(ws).join(' ')}`,
    ...proofs.map((p) => p.png),
  );
}

async function adjust(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const instruction = text(args.instruction);
  if (!instruction) return makeError('instruction (non-empty string) is required');
  const problem =
    badEnum(args, 'pick', ['A', 'B']) ?? badDial(args, 'grit') ?? badDial(args, 'detail') ??
    badEnum(args, 'environmentMode', COMPANION_ENVIRONMENT_MODES) ?? badEnum(args, 'cartridgeId', STYLE_CARTRIDGES.map((c) => c.id));
  if (problem) return makeError(problem);
  const session = getHumanSession(args.sessionId);
  const live = await pullStudio(session, deps);
  const before = session.store.get();
  let ws = before.workflowState;
  const shotId = text(args.shotId) || undefined;
  const filmShot = session.filmDoc?.lanes.shots.find((shot, index) => shotId === undefined ? index === 0 : shot.id === shotId);
  if (shotId && !filmShot) return makeError(`Unknown film shot "${shotId}"`);
  const musicDiff = handleAdjustMusic(session, instruction);
  if (!ws.candidates.length && !filmShot) {
    if (musicDiff) {
      return reply(
        {
          kind: 'adjust', ok: true, sessionId: session.id, idea: session.idea, understood: true, changes: {},
          humanSummary: `Applied music direction "${instruction}" (${musicDiff.opsApplied.length} op(s), ${musicDiff.stemBarsInvalidated.length} stem-bars invalidated).`,
          musicDiff, ai_generated_pixels: 0, ai_generated_samples: 0, viewerSynced: false,
        },
        `Updated score ${musicDiff.scoreRef}: ${musicDiff.stemBarsInvalidated.length} stem-bars invalidated. Zero AI samples.`,
      );
    }
    return makeError('Nothing to change yet. Start with sakugra_create.');
  }
  if (args.pick) ws = { ...ws, selectedCandidate: args.pick as 'A' | 'B' };
  const chosenTake = selected(ws)?.cartridgeId;
  const current = {
    grit: before.grit, detail: before.detail, environmentMode: before.environmentMode,
    cartridgeId: shotId ? filmShot?.cartridgeId : (args.pick || live) && chosenTake ? chosenTake : filmShot?.cartridgeId ?? chosenTake ?? before.cartridgeId,
  };
  const heard = translateHumanDirection(instruction, current);
  const explicit: HumanDirectionDeltas = {
    ...(args.grit !== undefined ? { grit: Math.round(args.grit as number) } : {}),
    ...(args.detail !== undefined ? { detail: Math.round(args.detail as number) } : {}),
    ...(args.environmentMode !== undefined ? { environmentMode: args.environmentMode as CompanionEnvironmentMode } : {}),
    ...(args.cartridgeId !== undefined ? { cartridgeId: args.cartridgeId as string } : {}),
  };
  const d = { ...heard.deltas, ...explicit };
  const changed = Object.keys(d).length > 0 || args.pick !== undefined;
  const summary = musicDiff && !heard.understood
    ? `Applied music direction "${instruction}" (${musicDiff.opsApplied.length} op(s), ${musicDiff.stemBarsInvalidated.length} stem-bars invalidated).`
    : heard.understood ? heard.humanSummary : changed ? 'Applied the settings you gave.' : heard.humanSummary;
  const cartridgeId = d.cartridgeId ?? current.cartridgeId ?? ws.candidates[0]?.cartridgeId ?? 'dore_engraving';
  if (d.zoom !== undefined) session.zoom = Math.max(0.4, Math.min(2, session.zoom * d.zoom));
  if (d.pace !== undefined) session.pace = d.pace;
  if (d.warmFlare !== undefined) session.warmFlare = d.warmFlare;
  save(session, {
    cartridgeId,
    ...(d.grit !== undefined ? { grit: d.grit } : {}),
    ...(d.detail !== undefined ? { detail: d.detail, detailUpdatedBy: 'llm' } : {}),
    ...(d.environmentMode ? { environmentMode: d.environmentMode } : {}),
  });
  const p = await renderProof(session, cartridgeId);
  session.takeProofs[ws.selectedCandidate] = { sha256: p.sha256, cartridgeId, width: p.width, height: p.height, pngBase64: Buffer.from(p.png).toString('base64') };
  if (changed && ws.candidates.length && !shotId) {
    const stage = activeStageId(ws);
    // Changed work needs a fresh yes for the stage on screen.
    ws = {
      ...ws, status: 'awaiting_approval', grit: session.store.get().grit, lockedStages: ws.lockedStages.filter((x) => x !== stage),
      candidates: ws.candidates.map((c) => (c.id === ws.selectedCandidate ? { ...c, cartridgeId, previewSha256: p.sha256 } : c)),
    };
  }
  save(session, { workflowState: ws });
  const st = session.store.get();
  const film = editSessionFilm(session, { cartridgeId, shotId, zoom: d.zoom, pace: d.pace, grade: true });
  const synced = await pushStudio(session, deps, live, 'sakugra_adjust', summary);
  return reply(
    {
      kind: 'adjust', ok: true, sessionId: session.id, filmSha256: hashFilm(film), idea: session.idea, understood: heard.understood || Boolean(musicDiff), changes: d, humanSummary: summary, workflowState: ws, cartridgeId,
      grit: st.grit, detail: st.detail, environmentMode: st.environmentMode,
      ...(musicDiff ? { musicDiff, ai_generated_samples: 0 } : {}),
      receipt: p.receipt, sha256: p.sha256, verified: p.verified, ai_generated_pixels: 0, viewerSynced: synced, nextChoices: nextChoices(ws),
    },
    `${summary}\n${stageLine(ws)}\nNext: ${nextChoices(ws).join(' ')}`,
    p.png,
  );
}

function regionOf(x: number, y: number): string {
  const row = y < 1 / 3 ? 'top' : y > 2 / 3 ? 'bottom' : 'middle';
  const col = x < 1 / 3 ? 'left' : x > 2 / 3 ? 'right' : 'center';
  return row === 'middle' && col === 'center' ? 'center' : `${row} ${col}`;
}

function sketchRegions(doc: SketchDocument) {
  return doc.strokes.map((s) => {
    const xs = s.points.map((p) => p.x), ys = s.points.map((p) => p.y);
    const bbox = { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    return { strokeId: s.id, layer: s.layer, bbox, region: regionOf((bbox.minX + bbox.maxX) / 2, (bbox.minY + bbox.maxY) / 2), ...(s.note ? { note: s.note } : {}) };
  });
}

async function sketch(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const problem = badEnum(args, 'mode', Object.keys(SKETCH_MODES)) ?? badDial(args, 'craftAssist');
  if (problem) return makeError(problem);
  if (args.sketchDoc === undefined && !Array.isArray(args.strokes)) return makeError('send sketchDoc or strokes');
  const layer = SKETCH_MODES[(args.mode as string | undefined) ?? 'silhouette_3d'];
  const raw = (args.sketchDoc ?? { strokes: args.strokes }) as Record<string, unknown>;
  const strokes = Array.isArray(raw.strokes)
    ? raw.strokes.map((s: unknown) => {
        const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
        return (SKETCH_LAYER_KINDS as readonly unknown[]).includes(o.layer) ? o : { ...o, layer };
      })
    : raw.strokes;
  const doc = validateSketchDocument({ ...raw, strokes, ...(args.craftAssist !== undefined ? { craftAssist: args.craftAssist } : {}) });
  if (!doc || !doc.strokes.length) return makeError('that sketch has no usable strokes (each needs points with x and y from 0 to 1)');
  const session = getHumanSession(args.sessionId);
  const live = await pullStudio(session, deps);
  save(session, { sketchDoc: doc, sketchUpdatedBy: 'llm' });
  const regions = sketchRegions(doc);
  const redlineReport = compileRedlineHints(doc);
  const hasLiftable = doc.strokes.some((st) => st.layer === 'silhouette' || st.layer === 'crease');
  const activeCartId = session.store.get().cartridgeId ?? session.filmDoc?.lanes.shots[0].cartridgeId ?? STYLE_CARTRIDGES[0].id;
  const liftedProof = hasLiftable ? await renderProof(session, activeCartId) : null;
  if (liftedProof) {
    const takeId = session.store.get().workflowState.selectedCandidate;
    session.takeProofs[takeId] = { sha256: liftedProof.sha256, cartridgeId: activeCartId, width: liftedProof.width, height: liftedProof.height, pngBase64: Buffer.from(liftedProof.png).toString('base64') };
  }
  const sha256 = liftedProof?.sha256 ?? sha256Hex(new TextEncoder().encode(JSON.stringify(doc)));
  const where = [...new Set(regions.map((r) => r.region))].join(', ');
  const dropped = (strokes as unknown[]).length - doc.strokes.length;
  const note = text(args.note).slice(0, 400);
  const summary = [
    `Got ${doc.strokes.length} stroke(s) covering the ${where}.${dropped ? ` Skipped ${dropped} unusable stroke(s).` : ''}`,
    liftedProof ? `Lifted your drawing into 3D normals and rendered it in ${STYLE_CARTRIDGE_BY_ID[activeCartId]?.title ?? activeCartId} (zero AI pixels).` : '',
    redlineReport.count > 0 ? `Redline targets: ${redlineReport.summary}` : '',
    note ? `Note: ${note}` : '',
  ].filter(Boolean).join(' ');
  const synced = live && !live.canvasLocked ? (await deps.studioJson('api/sketch', { sketchDoc: doc, updatedBy: 'llm' })) !== null : false;
  const st = session.store.get();
  const film = editSessionFilm(session, { sketch: doc, ...(!session.filmDoc ? { cartridgeId: activeCartId } : {}) });
  return reply(
    {
      kind: 'sketch', ok: true, sessionId: session.id, filmSha256: hashFilm(film), mode: args.mode ?? 'silhouette_3d', strokeCount: doc.strokes.length, dropped, regions,
      redlineReport, lifted3d: Boolean(liftedProof), workflowState: st.workflowState, cartridgeId: activeCartId,
      ...(liftedProof ? { receipt: liftedProof.receipt, sha256: liftedProof.sha256, verified: liftedProof.verified, ai_generated_pixels: 0 } : {}),
      sketchSha256: sha256, viewerSynced: synced,
    },
    liftedProof ? `${summary}\nUse sakugra_adjust to tune lighting, style, or grit, or sakugra_approve when happy.` : `${summary}\nUse sakugra_adjust to apply these redline fixes.`,
    ...(liftedProof ? [liftedProof.png] : []),
  );
}

async function approve(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const problem = badEnum(args, 'pick', ['A', 'B']);
  if (problem) return makeError(problem);
  const session = getHumanSession(args.sessionId);
  const live = await pullStudio(session, deps);
  const before = session.store.get().workflowState;
  if (!before.candidates.length) return makeError('Nothing to approve yet. Start with sakugra_create.');
  const stage = args.stage;
  if (stage !== undefined && !(isStageGateId(stage) && before.stages.includes(stage))) return makeError(`stage must be one of ${before.stages.join(', ')}`);
  if (before.status === 'locked' && !args.pick && !stage) return makeError('Every stage is already approved. Export it with sakugra_export.');
  const pick = args.pick as 'A' | 'B' | undefined;
  const ws = approveWorkflowStage(before, { pick, ...(isStageGateId(stage) ? { stage } : {}) });
  save(session, { workflowState: ws, ...(selected(ws) ? { cartridgeId: selected(ws)!.cartridgeId } : {}) });
  const film = editSessionFilm(session, { cartridgeId: selected(ws)?.cartridgeId, approved: ws.status === 'locked' });
  const burst = ws.status !== 'locked' && activeStageId(ws) === 'motion_micro_burst' ? planMotionMicroBurst(Math.round(240 / session.pace)) : null;
  const burstStrip = burst && session.unifiedScene
    ? await handleV4LlmTool('sakugra_render', { action: 'microburst', sessionId: session.id }, deps.ctx)
    : null;
  const note = text(args.note).slice(0, 400);
  const summary = [
    `Approved ${STAGE_GATE_LABELS[(stage as typeof ws.stages[number] | undefined) ?? activeStageId(before)]} with Take ${ws.selectedCandidate}.`,
    stageLine(ws),
    burst ? `Motion test planned: ${burst.selectedFrameCount} frames around the opening, the middle move and the landing (frames ${burst.bursts.map((b) => b.startFrame).join(', ')}).` : '',
    note ? `Note: ${note}` : '',
  ].filter(Boolean).join(' ');
  let synced = false;
  if (live && !live.canvasLocked && session.id === DEFAULT_SESSION_ID) {
    // Send the pre-approval state first so the Viewer approves the same thing we just did.
    await deps.studioJson('api/director-state', { workflowState: before, lastLlmStep: { tool: 'sakugra_approve', summary: summary.slice(0, 1000) } });
    synced = (await deps.studioJson('api/stage/approve', { ...(pick ? { pick } : {}), ...(stage ? { stage } : {}), workflow: before.workflow })) !== null;
  }
  const st = session.store.get();
  const burstPng = burstStrip?.content.find((c): c is { type: 'image'; mimeType: string; data: string } => c.type === 'image');
  return reply(
    {
      kind: 'approve', ok: true, sessionId: session.id, filmSha256: hashFilm(film), idea: session.idea, workflowState: ws,
      grit: st.grit, detail: st.detail, environmentMode: st.environmentMode, cartridgeId: st.cartridgeId,
      ...(burst ? { motionMicroBurst: burst, microburstRendered: Boolean(burstPng) } : {}), viewerSynced: synced, nextChoices: nextChoices(ws),
    },
    `${summary}\nNext: ${nextChoices(ws).join(' ')}`,
    ...(burstPng ? [new Uint8Array(Buffer.from(burstPng.data, 'base64'))] : []),
  );
}

async function importAsset(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const session = getHumanSession(args.sessionId);
  const path = text(args.path);
  const idea = text(args.idea) || session.idea;
  const tag = (res: McpToolResult): McpToolResult => (res.isError ? res : { ...res, structured: { ...res.structured, sessionId: session.id } });
  switch (args.kind) {
    case 'mesh':
      return path ? tag(await deps.dispatch('sakugra_import_mesh', { meshRelPath: path })) : makeError('path to a .obj or .glb file inside the project is required');
    case 'blender': {
      const status = await deps.studioJson('api/bridge/status');
      return reply(
        { kind: 'blender', ok: true, sessionId: session.id, viewerRunning: status !== null, status },
        status ? `Blender link: last frame received ${String(status.lastAssetName ?? 'none yet')}.` : 'No Blender bridge session is connected yet. Run `node packages/studio-app/src/cli.ts serve` or install the Blender 5.3 Live Co-Work add-on to push live frames.',
      );
    }
    case 'mocap':
      return tag(await deps.dispatch('sakugra_direct_human_mocap', { ...(idea ? { idea } : {}), ...(args.mode ? { mode: args.mode } : {}) }));
    case 'audio': {
      if (!path) return makeError('path to a .wav or .mp4 file inside the project is required');
      const slug = path.replaceAll('\\', '/').split('/').pop()?.replace(/\.(wav|mp4)$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 64) || 'audio_audit';
      return tag(await deps.dispatch('sakugra_motion_audio_plate', /\.mp4$/i.test(path) ? { mp4RelPath: path, name: slug } : { wavRelPath: path, name: slug }));
    }
    case 'take':
      return handleImportMusicTake(session, args, deps.ctx);
    default:
      return makeError(`kind must be one of ${IMPORT_KINDS.join(', ')}`);
  }
}

async function exportPiece(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const format = args.format as (typeof EXPORT_FORMATS)[number];
  if (!EXPORT_FORMATS.includes(format)) return makeError(`format must be one of ${EXPORT_FORMATS.join(', ')}`);
  const exportProblem = badEnum(args, 'receiptMode', ['standard', 'social-safe']) ?? badEnum(args, 'profile', ['master', 'social']);
  if (exportProblem) return makeError(exportProblem);
  const receiptMode = (args.receiptMode === 'social-safe' ? 'social-safe' : 'standard') as 'standard' | 'social-safe';
  const profile = (args.profile === 'social' ? 'social' : 'master') as 'master' | 'social';
  const session = getHumanSession(args.sessionId);
  if (format === 'export_sequence') return await handleExportSequenceMcp(session, args, deps.ctx);
  if (format === 'music_video' || format === 'audio_stems' || format === 'midi') {
    return await handleExportMusic(session, format, args, deps.ctx);
  }
  if (format === 'glb' || format === 'obj') {
    const firstId = text(args.assetId) || [...(session.sceneAssets?.keys() ?? [])][0];
    if (!firstId) return makeError('No session mesh asset to export. Import or compile an SDF/OBJ/GLB asset with sakugra_scene first.');
    return await handleV4LlmTool('sakugra_scene', { action: 'export_asset', assetId: firstId, exportFormat: format, sessionId: session.id }, deps.ctx);
  }
  const root = resolve(deps.ctx.exportRoot ?? DEFAULT_EXPORT_ROOT);
  if (format === 'mp4') {
    const active = session.filmDoc;
    const film = readRequestedFilm(args, active && active.lanes.shots.length > 1 ? active : undefined);
    if (film) return renderRequestedFilm(args, film, session.id, root, 'export');
  }
  if ((format === 'mp4' || format === 'png') && session.unifiedScene) {
    const nm = (text(args.name) || `${session.unifiedScene.id}_${format}`).toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+/, '').slice(0, 64) || 'export';
    return await exportUnifiedSessionPiece({ session, format, args, root, name: nm, receiptMode, profile });
  }
  await pullStudio(session, deps);
  const s = session.store.get();
  const cartridgeId = selected(s.workflowState)?.cartridgeId ?? s.cartridgeId;
  if (!cartridgeId) return makeError('Nothing to export yet. Start with sakugra_create.');
  const name = (text(args.name) || `${cartridgeId}_${format}`).toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+/, '').slice(0, 64) || 'export';
  const subject = format === 'sprite_sheet' ? 'sprite' : session.subject;
  const p = await renderProof(session, cartridgeId, subject);
  const vibeProfile = vibeProfileFor(cartridgeId);
  const gate = auditVisualReadabilityGate10({ width: p.width, height: p.height, rgba: p.rgba, bgHex: `#${STYLE_CARTRIDGE_BY_ID[cartridgeId].bgHex}`, vibeProfile });
  const exact = args.exactCpuProof === true ? (await renderProof(session, cartridgeId, subject)).sha256 === p.sha256 : null;
  const approved = s.workflowState.status === 'locked';
  const common = {
    kind: 'export', sessionId: session.id, format, cartridgeId, ai_generated_pixels: 0, allStagesApproved: approved,
    receiptMode, profile, ...(exact === null ? {} : { exactCpuProof: exact }),
    gate10: { status: gate.status, vibeProfile, subjectMaskedNegativeSpacePct: gate.subjectMaskedNegativeSpacePct },
  };
  const checks = `Readability check: ${gate.status}.${exact === null ? '' : exact ? ' Second render matched exactly.' : ' WARNING: second render did not match.'}${approved ? '' : ' Note: not every stage is approved yet.'}`;

  if (format === 'mp4') {
    const opts = parseMp4Args(args, HUMAN_ASPECTS[session.aspect] ?? [p.width, p.height]);
    if (typeof opts === 'string') return makeError(opts);
    const { durationSec } = opts;
    const v = await renderApprovedMp4({ ...opts, proof: p, cartridgeId, outPath: confine(root, `_human/${name}.mp4`), profile });
    writeFileSync(confine(root, `_human/${name}.mp4.receipt.json`), `${JSON.stringify(v.receipt, null, 2)}\n`);
    const { receipt, ...rest } = v;
    return reply(
      { ...common, ok: v.verified, ...rest, path: v.outPath, verified: v.verified, receipt, gate10CheckedOn: 'approved_proof' },
      `Saved a ${durationSec} s ${v.width}x${v.height} ${v.fps} fps video of your approved piece to ${v.outPath}${v.mobilePath ? ` (social mobile: ${v.mobilePath})` : ''}, with a Sakugra-made sound bed. Every frame is the approved still. Zero AI pixels. ${checks}`,
    );
  }
  const file = confine(root, `_human/${name}.png`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, p.png);
  writeFileSync(confine(root, `_human/${name}.receipt.json`), `${JSON.stringify(p.receipt, null, 2)}\n`);
  const what = format === 'sprite_sheet' ? 'Saved a four pose sprite sheet from the library character' : 'Saved the picture';
  return reply({ ...common, ok: p.verified, path: file, sha256: p.sha256, verified: p.verified, receipt: p.receipt }, `${what} to ${file}. Zero AI pixels. ${checks}`, p.png);
}

async function viewer(args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> {
  const problem = badEnum(args, 'uiMode', ['viewer', 'workbench']);
  if (problem) return makeError(problem);
  const action = args.action === undefined ? 'status' : args.action;
  if (!['open', 'status', 'mode'].includes(action as string)) return makeError('action must be one of open, status, mode');
  const session = getHumanSession(args.sessionId);
  const st = session.store.get();
  const running = (await deps.studioJson('api/healthz')) !== null;
  const target = running ? studioMirrorTarget(deps.ctx) : null;
  const url = target ? `${target.url}${args.uiMode === 'workbench' ? '?workbench=1' : ''}` : null;
  const starting = false;
  const message = url
    ? `Attached Sakugra Live Preview tab ready (thread ${session.id}). Optional local web studio is also reachable at ${url}.`
    : `Attached Sakugra Live Preview tab ready (thread ${session.id}). Everything streams live inside this chat thread.`;
  const takePngs: Uint8Array[] = [];
  const proofA = session.takeProofs.A;
  const proofB = session.takeProofs.B;
  const totalB64 = (proofA?.pngBase64.length ?? 0) + (proofB?.pngBase64.length ?? 0);
  if (totalB64 > 0 && totalB64 <= 600 * 1024) {
    if (proofA) takePngs.push(new Uint8Array(Buffer.from(proofA.pngBase64, 'base64')));
    if (proofB) takePngs.push(new Uint8Array(Buffer.from(proofB.pngBase64, 'base64')));
  }
  return reply(
    {
      kind: 'viewer', ok: true, sessionId: session.id, action, running, starting, url, uiMode: args.uiMode ?? 'viewer',
      resourceUri: SAKUGRA_APP_RESOURCE_URI, idea: session.idea, workflowState: st.workflowState,
      grit: st.grit, detail: st.detail, environmentMode: st.environmentMode, cartridgeId: st.cartridgeId,
      sketchDoc: st.sketchDoc, coachUri: coachUri(session.id), activeSessions: listHumanSessionIds(), ai_generated_pixels: 0,
    },
    message,
    ...takePngs,
  );
}

const VERBS: Readonly<Record<string, (args: Record<string, unknown>, deps: HumanVerbDeps) => Promise<McpToolResult>>> = {
  sakugra_create: create,
  sakugra_adjust: adjust,
  sakugra_sketch: sketch,
  sakugra_approve: approve,
  sakugra_import: importAsset,
  sakugra_export: exportPiece,
  sakugra_viewer: viewer,
};

export const runHumanVerb = (name: string, args: Record<string, unknown>, deps: HumanVerbDeps): Promise<McpToolResult> => VERBS[name](args, deps);
