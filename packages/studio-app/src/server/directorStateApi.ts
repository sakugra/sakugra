/**
 * Live Director state shared by the Studio UI and MCP clients (`sakugra_direct`).
 *  - `GET /api/director-state`  -> `{ ok: true, state }`
 *  - `POST /api/director-state` (session token) -> partial update, `{ ok: true, state }`; broadcast as `director_state`.
 */
import {
  COMPANION_ENVIRONMENT_MODES,
  COMPUTE_MODES,
  DETAIL_DEFAULT,
  compileDetailProfile,
  createInitialWorkflowState,
  validateSketchDocument,
  validateWorkflowStageState,
  type CompanionEnvironmentMode,
  type ComputeMode,
  type DetailStopId,
  type SketchDocument,
  type WorkflowStageState,
} from '@sakugra/contracts';

export const ACTIVE_PASSES = ['base_tone', 'normals_shadow', 'cloth_keypose', 'cartridge_print'] as const;
export type ActivePass = (typeof ACTIVE_PASSES)[number];
export type DetailUpdatedBy = 'init' | 'user' | 'llm';

export interface LlmStep {
  tool: string;
  summary: string;
  whyWeTrimmedThis?: string;
  at: string;
}

export interface DirectorLiveState {
  detail: number;
  detailStop: DetailStopId;
  detailUpdatedBy: DetailUpdatedBy;
  detailSeq: number;
  cartridgeId: string | null;
  activePass: ActivePass;
  environmentMode: CompanionEnvironmentMode;
  computeMode: ComputeMode;
  wildcardCounterPitch: boolean;
  canvasLocked: boolean;
  userPromptNote: string;
  lastLlmStep: LlmStep | null;
  workflowState: WorkflowStageState;
  grit: number;
  sketchDoc: SketchDocument | null;
  sketchUpdatedBy: DetailUpdatedBy;
  updatedAt: string;
}

const KEYS = new Set([
  'detail',
  'detailUpdatedBy',
  'cartridgeId',
  'activePass',
  'environmentMode',
  'computeMode',
  'wildcardCounterPitch',
  'canvasLocked',
  'userPromptNote',
  'lastLlmStep',
  'workflowState',
  'grit',
  'sketchDoc',
  'sketchUpdatedBy',
]);
const LOWER_ID = /^[a-z][a-z0-9_]{0,63}$/;
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export function createDirectorStateStore(now: () => Date = () => new Date()): {
  get: () => DirectorLiveState;
  update: (body: unknown) => { ok: true; state: DirectorLiveState } | { ok: false; error: string };
} {
  let state: DirectorLiveState = {
    detail: DETAIL_DEFAULT,
    detailStop: compileDetailProfile(DETAIL_DEFAULT).stop,
    detailUpdatedBy: 'init',
    detailSeq: 0,
    cartridgeId: null,
    activePass: 'cartridge_print',
    environmentMode: 'dry_rag',
    computeMode: 'auto',
    wildcardCounterPitch: false,
    canvasLocked: false,
    userPromptNote: '',
    lastLlmStep: null,
    workflowState: createInitialWorkflowState('still_poster'),
    grit: 50,
    sketchDoc: null,
    sketchUpdatedBy: 'init',
    updatedAt: now().toISOString(),
  };
  const update = (body: unknown): { ok: true; state: DirectorLiveState } | { ok: false; error: string } => {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'body must be an object' };
    const b = body as Record<string, unknown>;
    const unknownKey = Object.keys(b).find((k) => !KEYS.has(k));
    if (unknownKey) return { ok: false, error: `unknown field "${unknownKey.slice(0, 40)}"` };
    if (b.detail !== undefined && (typeof b.detail !== 'number' || !Number.isFinite(b.detail) || b.detail < 0 || b.detail > 100)) return { ok: false, error: 'detail must be a number 0..100' };
    if (b.detailUpdatedBy !== undefined && b.detailUpdatedBy !== 'user' && b.detailUpdatedBy !== 'llm') return { ok: false, error: 'detailUpdatedBy must be "user" or "llm"' };
    if (b.cartridgeId !== undefined && b.cartridgeId !== null && !(typeof b.cartridgeId === 'string' && LOWER_ID.test(b.cartridgeId))) return { ok: false, error: 'cartridgeId must be a lowercase id or null' };
    if (b.activePass !== undefined && !(ACTIVE_PASSES as readonly unknown[]).includes(b.activePass)) return { ok: false, error: `activePass must be one of ${ACTIVE_PASSES.join(', ')}` };
    if (b.environmentMode !== undefined && !(COMPANION_ENVIRONMENT_MODES as readonly unknown[]).includes(b.environmentMode)) {
      return { ok: false, error: `environmentMode must be one of ${COMPANION_ENVIRONMENT_MODES.join(', ')}` };
    }
    if (b.computeMode !== undefined && !(COMPUTE_MODES as readonly unknown[]).includes(b.computeMode)) {
      return { ok: false, error: `computeMode must be one of ${COMPUTE_MODES.join(', ')}` };
    }
    if (b.wildcardCounterPitch !== undefined && typeof b.wildcardCounterPitch !== 'boolean') {
      return { ok: false, error: 'wildcardCounterPitch must be a boolean' };
    }
    if (b.canvasLocked !== undefined && typeof b.canvasLocked !== 'boolean') return { ok: false, error: 'canvasLocked must be a boolean' };
    if (b.userPromptNote !== undefined && !str(b.userPromptNote, 2000)) return { ok: false, error: 'userPromptNote must be a string of at most 2000 characters' };
    let step: LlmStep | null | undefined;
    if (b.lastLlmStep === null) step = null;
    else if (b.lastLlmStep !== undefined) {
      const s = b.lastLlmStep as Record<string, unknown>;
      if (typeof s !== 'object' || Array.isArray(s) || !str(s.tool, 80) || !s.tool || !str(s.summary, 1000) || (s.whyWeTrimmedThis !== undefined && !str(s.whyWeTrimmedThis, 1000))) {
        return { ok: false, error: 'lastLlmStep must be { tool: string, summary: string, whyWeTrimmedThis?: string } or null' };
      }
      step = { tool: s.tool, summary: s.summary, ...(s.whyWeTrimmedThis !== undefined ? { whyWeTrimmedThis: s.whyWeTrimmedThis as string } : {}), at: now().toISOString() };
    }
    const workflow = b.workflowState === undefined ? undefined : validateWorkflowStageState(b.workflowState);
    if (workflow === null) return { ok: false, error: 'workflowState is not a valid workflow stage state' };
    if (b.grit !== undefined && (typeof b.grit !== 'number' || !Number.isFinite(b.grit) || b.grit < 0 || b.grit > 100)) return { ok: false, error: 'grit must be a number 0..100' };
    const sketch = b.sketchDoc === undefined || b.sketchDoc === null ? b.sketchDoc : validateSketchDocument(b.sketchDoc);
    if (b.sketchDoc !== undefined && b.sketchDoc !== null && !sketch) return { ok: false, error: 'sketchDoc must be a valid sketch document or null' };
    if (b.sketchUpdatedBy !== undefined && b.sketchUpdatedBy !== 'init' && b.sketchUpdatedBy !== 'user' && b.sketchUpdatedBy !== 'llm') return { ok: false, error: 'sketchUpdatedBy must be "init", "user" or "llm"' };
    const next: DirectorLiveState = { ...state, updatedAt: now().toISOString() };
    if (b.detail !== undefined) {
      const p = compileDetailProfile(b.detail as number);
      Object.assign(next, { detail: p.detail, detailStop: p.stop, detailUpdatedBy: (b.detailUpdatedBy as DetailUpdatedBy | undefined) ?? 'user', detailSeq: state.detailSeq + 1 });
    }
    if (b.cartridgeId !== undefined) next.cartridgeId = b.cartridgeId as string | null;
    if (b.activePass !== undefined) next.activePass = b.activePass as ActivePass;
    if (b.environmentMode !== undefined) next.environmentMode = b.environmentMode as CompanionEnvironmentMode;
    if (b.computeMode !== undefined) next.computeMode = b.computeMode as ComputeMode;
    if (b.wildcardCounterPitch !== undefined) next.wildcardCounterPitch = b.wildcardCounterPitch;
    if (b.canvasLocked !== undefined) next.canvasLocked = b.canvasLocked;
    if (b.userPromptNote !== undefined) next.userPromptNote = b.userPromptNote as string;
    if (step !== undefined) next.lastLlmStep = step;
    // `grit` and `workflowState.grit` are one dial; an explicit `grit` wins.
    if (workflow) Object.assign(next, { workflowState: workflow, grit: workflow.grit });
    if (b.grit !== undefined) Object.assign(next, { grit: Math.round(b.grit as number), workflowState: { ...next.workflowState, grit: Math.round(b.grit as number) } });
    if (sketch !== undefined) Object.assign(next, { sketchDoc: sketch as SketchDocument | null, sketchUpdatedBy: (b.sketchUpdatedBy as DetailUpdatedBy | undefined) ?? 'user' });
    else if (b.sketchUpdatedBy !== undefined) next.sketchUpdatedBy = b.sketchUpdatedBy as DetailUpdatedBy;
    state = next;
    return { ok: true, state };
  };
  return { get: () => state, update };
}
