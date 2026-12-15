/**
 * GlassBox progressive MCP mirror streamer for the Sakugra Studio server.
 * Splits an `mcp_render` frame into 4 ordered pass steps (`base_tone` -> `normals_shadow`
 * -> `cloth_keypose` -> `cartridge_print`) and supports explicit `POST /api/mcp-step` events.
 */
import { sha256Hex } from '@sakugra/contracts';
import type { McpRenderMessage } from './mcpMirrorValidate.ts';

export const GLASSBOX_PASSES = ['base_tone', 'normals_shadow', 'cloth_keypose', 'cartridge_print'] as const;
export type GlassBoxPassId = (typeof GLASSBOX_PASSES)[number];
export const GLASSBOX_PASS_LABELS: Record<GlassBoxPassId, string> = {
  base_tone: '1 · Base Tone',
  normals_shadow: '2 · 3D Normals & Shadow',
  cloth_keypose: '3 · Cloth & Keypose',
  cartridge_print: '4 · Cartridge Print',
};

export const GLASSBOX_AUDIO_PASSES = ['score', 'stems', 'space', 'master'] as const;
export type GlassBoxAudioPassId = (typeof GLASSBOX_AUDIO_PASSES)[number];
export const GLASSBOX_AUDIO_PASS_LABELS: Record<GlassBoxAudioPassId, string> = {
  score: '1 · Score',
  stems: '2 · Stems',
  space: '3 · Space',
  master: '4 · Master',
};

export interface McpStepEvent {
  type: 'mcp_step';
  jobId: string;
  tool: string;
  pass: GlassBoxPassId;
  stepIndex: 1 | 2 | 3 | 4;
  label: string;
  cartridgeId?: string;
  title?: string;
  touchedControls?: string[];
  recipeCall?: { tool: string; args: Record<string, unknown> };
  pngBase64?: string;
  width?: number;
  height?: number;
  sha256?: string;
  ai_generated_pixels: 0;
  timestamp: string;
}

const ID = /^[a-z][a-z0-9_]{0,63}$/;
const JOB_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PNG_B64 = 32 * 1024 * 1024;
const DEFAULT_CONTROLS = ['cartridge', 'lightAz', 'yawDeg'];

function parseTouchedControls(raw: unknown): string[] | { error: string } {
  if (!Array.isArray(raw) || raw.length > 12) return { error: 'touchedControls must be an array of at most 12 strings' };
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 40 || /[\0\r\n<>]/.test(item)) {
      return { error: 'each touchedControls entry must be a safe string of 1..40 chars' };
    }
  }
  return [...(raw as string[])];
}

function parsePlainArgs(raw: unknown, label: string): { ok: true; value: Record<string, unknown> } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `${label} must be a plain object` };
  let serialized = '';
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return { error: `${label} must be JSON-serializable` };
  }
  if (serialized.length > 4096) return { error: `${label} exceeds 4096 bytes` };
  return { ok: true, value: JSON.parse(serialized) as Record<string, unknown> };
}

/** Validate an incoming `POST /api/mcp-step` body; returns a sanitized `McpStepEvent` or `{ error }`. */
export function validateMcpStepMessage(body: unknown): McpStepEvent | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'body must be an object' };
  const b = body as Record<string, unknown>;
  if (typeof b.tool !== 'string' || !ID.test(b.tool)) return { error: 'tool must be a lowercase tool id' };
  if (typeof b.pass !== 'string' || !(GLASSBOX_PASSES as readonly string[]).includes(b.pass)) {
    return { error: `pass must be one of ${GLASSBOX_PASSES.join(', ')}` };
  }
  const pass = b.pass as GlassBoxPassId;
  if (b.ai_generated_pixels !== 0) return { error: 'ai_generated_pixels must be 0' };

  let jobId = `job_${Date.now().toString(36)}`;
  if (b.jobId !== undefined) {
    if (typeof b.jobId !== 'string' || !JOB_ID.test(b.jobId)) return { error: 'jobId must match [A-Za-z0-9_.:-]{1,80}' };
    jobId = b.jobId;
  }

  let stepIndex = (GLASSBOX_PASSES.indexOf(pass) + 1) as 1 | 2 | 3 | 4;
  if (b.stepIndex !== undefined) {
    if (!Number.isInteger(b.stepIndex) || (b.stepIndex as number) < 1 || (b.stepIndex as number) > 4) {
      return { error: 'stepIndex must be an integer in 1..4' };
    }
    stepIndex = b.stepIndex as 1 | 2 | 3 | 4;
  }

  let label = GLASSBOX_PASS_LABELS[pass];
  if (b.label !== undefined) {
    if (typeof b.label !== 'string' || b.label.length === 0 || b.label.length > 120 || /[\0\r\n<>]/.test(b.label)) {
      return { error: 'label must be a safe string of 1..120 chars' };
    }
    label = b.label;
  }

  if (b.cartridgeId !== undefined && (typeof b.cartridgeId !== 'string' || !ID.test(b.cartridgeId))) {
    return { error: 'cartridgeId must be a lowercase id' };
  }
  if (b.title !== undefined && (typeof b.title !== 'string' || b.title.length > 160)) {
    return { error: 'title must be at most 160 characters' };
  }

  let touchedControls: string[] | undefined;
  if (b.touchedControls !== undefined) {
    const parsed = parseTouchedControls(b.touchedControls);
    if ('error' in parsed) return parsed;
    touchedControls = parsed;
  }

  let recipeCall: { tool: string; args: Record<string, unknown> } | undefined;
  if (b.recipeCall !== undefined) {
    if (!b.recipeCall || typeof b.recipeCall !== 'object' || Array.isArray(b.recipeCall)) {
      return { error: 'recipeCall must be an object { tool, args }' };
    }
    const rc = b.recipeCall as Record<string, unknown>;
    if (typeof rc.tool !== 'string' || !ID.test(rc.tool)) return { error: 'recipeCall.tool must be a lowercase tool id' };
    const parsedArgs = parsePlainArgs(rc.args ?? {}, 'recipeCall.args');
    if ('error' in parsedArgs) return parsedArgs;
    recipeCall = { tool: rc.tool, args: parsedArgs.value };
  }

  for (const k of ['width', 'height'] as const) {
    if (b[k] !== undefined && (!Number.isInteger(b[k]) || (b[k] as number) < 0 || (b[k] as number) > 8192)) {
      return { error: `${k} must be an integer in 0..8192` };
    }
  }
  if (b.sha256 !== undefined && (typeof b.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(b.sha256))) {
    return { error: 'sha256 must be 64 lowercase hex characters' };
  }
  let computedSha: string | undefined = typeof b.sha256 === 'string' ? b.sha256 : undefined;
  if (b.pngBase64 !== undefined && b.pngBase64 !== '') {
    if (typeof b.pngBase64 !== 'string' || b.pngBase64.length > MAX_PNG_B64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.pngBase64)) {
      return { error: 'pngBase64 must be base64' };
    }
    const png = new Uint8Array(Buffer.from(b.pngBase64, 'base64'));
    if (!PNG_SIG.every((v, i) => png[i] === v)) return { error: 'pngBase64 is not a PNG' };
    const digest = sha256Hex(png);
    if (computedSha && digest !== computedSha) return { error: 'sha256 does not match the PNG bytes' };
    if (!computedSha) computedSha = digest;
  }

  const ts = typeof b.timestamp === 'string' && b.timestamp.length <= 40 && !Number.isNaN(Date.parse(b.timestamp))
    ? b.timestamp
    : new Date().toISOString();

  const out: McpStepEvent = {
    type: 'mcp_step',
    jobId,
    tool: b.tool,
    pass,
    stepIndex,
    label,
    ai_generated_pixels: 0,
    timestamp: ts,
  };
  if (b.cartridgeId !== undefined) out.cartridgeId = b.cartridgeId as string;
  if (b.title !== undefined) out.title = b.title as string;
  if (touchedControls !== undefined) out.touchedControls = touchedControls;
  if (recipeCall !== undefined) out.recipeCall = recipeCall;
  if (typeof b.pngBase64 === 'string' && b.pngBase64) out.pngBase64 = b.pngBase64;
  if (b.width !== undefined) out.width = b.width as number;
  if (b.height !== undefined) out.height = b.height as number;
  if (computedSha !== undefined) out.sha256 = computedSha;
  return out;
}

/** Build the 4 progressive GlassBox pass events for an `mcp_render` message. */
export function buildProgressiveMcpSteps(
  render: McpRenderMessage,
  opts?: { jobId?: string; touchedControls?: string[]; recipeArgs?: Record<string, unknown> },
): McpStepEvent[] {
  const jobId = opts?.jobId && JOB_ID.test(opts.jobId) ? opts.jobId : `mcp_${render.sha256.slice(0, 12)}`;
  const touchedControls = [...(opts?.touchedControls ?? render.touchedControls ?? DEFAULT_CONTROLS)];
  const recipeCall = {
    tool: render.tool,
    args: {
      ...(render.cartridgeId ? { cartridgeId: render.cartridgeId } : {}),
      ...(render.title ? { title: render.title } : {}),
      width: render.width,
      height: render.height,
      ...(render.recipeArgs ?? {}),
      ...(opts?.recipeArgs ?? {}),
    },
  };

  return GLASSBOX_PASSES.map((pass, idx) => {
    const stepIndex = (idx + 1) as 1 | 2 | 3 | 4;
    const step: McpStepEvent = {
      type: 'mcp_step',
      jobId,
      tool: render.tool,
      pass,
      stepIndex,
      label: GLASSBOX_PASS_LABELS[pass],
      ...(render.cartridgeId ? { cartridgeId: render.cartridgeId } : {}),
      ...(render.title ? { title: render.title } : {}),
      touchedControls: [...touchedControls],
      recipeCall: { tool: recipeCall.tool, args: { ...recipeCall.args } },
      ai_generated_pixels: 0,
      timestamp: render.timestamp,
    };
    if (stepIndex === 4) {
      if (render.pngBase64 !== undefined) step.pngBase64 = render.pngBase64;
      step.width = render.width;
      step.height = render.height;
      step.sha256 = render.sha256;
    }
    return step;
  });
}

export interface McpMirrorStreamer {
  broadcastRender: (msg: McpRenderMessage) => { jobId: string; steps: McpStepEvent[]; wsClients: number };
  broadcastStep: (step: McpStepEvent) => number;
  readonly lastRender: McpRenderMessage | null;
  readonly lastSteps: McpStepEvent[];
}

/** Create a stateful GlassBox progressive MCP mirror broadcaster around `emit`. */
export function createMcpMirrorStreamer(emit: (m: Record<string, unknown>) => number): McpMirrorStreamer {
  let currentRender: McpRenderMessage | null = null;
  let currentSteps: McpStepEvent[] = [];

  return {
    broadcastRender(msg: McpRenderMessage) {
      const steps = buildProgressiveMcpSteps(msg);
      for (const s of steps) emit({ ...s });
      const wsClients = emit(msg);
      currentRender = msg;
      currentSteps = steps;
      return { jobId: steps[0].jobId, steps, wsClients };
    },
    broadcastStep(step: McpStepEvent): number {
      currentSteps = [...currentSteps.filter((s) => s.jobId === step.jobId && s.pass !== step.pass), step];
      return emit({ ...step });
    },
    get lastRender() {
      return currentRender;
    },
    get lastSteps() {
      return currentSteps;
    },
  };
}
