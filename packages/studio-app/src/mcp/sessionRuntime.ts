/**
 * Per-thread real-time Session Runtime, EventBus, and Media Store for Sakugra MCP Live Preview.
 *
 * Keeps every chat thread isolated by `sessionId`, streams live tool start/progress/frame/audio
 * events to attached `ui://sakugra/atelier.html` iframes via `sakugra_app_watch` long-polling
 * (zero open ports, strict `default-src 'none'` CSP safe), and serves heavy media on demand via
 * `sakugra_app_media` (bypassing the 1 MiB trajectory cap and 600 KB inline proof drops).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '@sakugra/contracts';
import { findHumanSession, listHumanSessionIds, normalizeSessionId } from '../humanSessionStore.ts';
import { makeError, makeTextResult, type McpToolResult } from '../mcpToolsSpec.ts';

export type LiveEventType =
  | 'tool_start'
  | 'tool_progress'
  | 'preview_frame'
  | 'pass_update'
  | 'audio_plate'
  | 'tool_done'
  | 'tool_error'
  | 'log';

export interface LiveSessionEvent {
  readonly seq: number;
  readonly ts: string;
  readonly sessionId: string;
  readonly type: LiveEventType;
  readonly tool: string;
  readonly phase?: string;
  readonly message: string;
  readonly progressPct?: number;
  readonly mediaId?: string;
  readonly mediaKind?: string;
  readonly passName?: string;
  readonly metrics?: Record<string, string | number | boolean>;
}

export interface SessionMediaMeta {
  readonly mediaId: string;
  readonly sessionId: string;
  readonly mimeType: string;
  readonly label: string;
  readonly passName?: string;
  readonly width?: number;
  readonly height?: number;
  readonly sha256: string;
  readonly bytesLength: number;
  readonly createdAt: string;
}

export interface SessionMediaItem extends SessionMediaMeta {
  readonly dataBase64: string;
}

export interface ActiveJobState {
  readonly tool: string;
  readonly phase: string;
  readonly message: string;
  readonly progressPct: number;
  readonly startedAt: string;
  readonly updatedAt: string;
}

interface SessionChannel {
  readonly sessionId: string;
  seq: number;
  events: LiveSessionEvent[];
  media: Map<string, SessionMediaItem>;
  mediaOrder: string[];
  activeJob: ActiveJobState | null;
  updatedAt: string;
  waiters: Set<() => void>;
}

const MAX_EVENTS = 160;
const MAX_MEDIA_ITEMS = 28;
const MAX_VIDEO_BYTES = 6 * 1024 * 1024;
const channels = new Map<string, SessionChannel>();

function sessionsDiskRoot(): string | null {
  if (process.env.SAKUGRA_SESSIONS_PERSIST === '0' || process.env.VITEST) return null;
  const base = process.env.SAKUGRA_SESSIONS_DIR?.trim() || join(homedir(), '.local', 'share', 'sakugra', 'sessions');
  return base;
}

function safeWriteSessionFile(sessionId: string, rel: string, data: string | Uint8Array, append = false): void {
  const root = sessionsDiskRoot();
  if (!root) return;
  try {
    const dir = join(root, sessionId);
    const full = join(dir, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    if (append && typeof data === 'string') appendFileSync(full, data, 'utf8');
    else writeFileSync(full, data);
  } catch {
    // Read-only sandbox or ephemeral test environment: keep running in memory.
  }
}

function getChannel(rawSessionId?: unknown): SessionChannel {
  const sessionId = normalizeSessionId(rawSessionId);
  let ch = channels.get(sessionId);
  if (!ch) {
    ch = {
      sessionId,
      seq: 0,
      events: [],
      media: new Map(),
      mediaOrder: [],
      activeJob: null,
      updatedAt: new Date().toISOString(),
      waiters: new Set(),
    };
    channels.set(sessionId, ch);
  }
  return ch;
}

function notifyWaiters(ch: SessionChannel): void {
  if (ch.waiters.size === 0) return;
  const fns = [...ch.waiters];
  ch.waiters.clear();
  for (const fn of fns) fn();
}

export function emitSessionEvent(
  rawSessionId: unknown,
  ev: Omit<LiveSessionEvent, 'seq' | 'ts' | 'sessionId'>,
): LiveSessionEvent {
  const ch = getChannel(rawSessionId);
  const ts = new Date().toISOString();
  const full: LiveSessionEvent = { ...ev, seq: ++ch.seq, ts, sessionId: ch.sessionId };
  ch.events.push(full);
  if (ch.events.length > MAX_EVENTS) ch.events.splice(0, ch.events.length - MAX_EVENTS);
  ch.updatedAt = ts;

  if (ev.type === 'tool_start') {
    ch.activeJob = {
      tool: ev.tool,
      phase: ev.phase ?? 'running',
      message: ev.message,
      progressPct: ev.progressPct ?? 5,
      startedAt: ts,
      updatedAt: ts,
    };
  } else if (ev.type === 'tool_progress' && ch.activeJob) {
    ch.activeJob = {
      ...ch.activeJob,
      phase: ev.phase ?? ch.activeJob.phase,
      message: ev.message,
      progressPct: ev.progressPct ?? ch.activeJob.progressPct,
      updatedAt: ts,
    };
  } else if (ev.type === 'tool_done' || ev.type === 'tool_error') {
    ch.activeJob = null;
  }

  safeWriteSessionFile(ch.sessionId, 'events.jsonl', `${JSON.stringify(full)}\n`, true);
  notifyWaiters(ch);
  return full;
}

export function registerSessionMedia(
  rawSessionId: unknown,
  input: {
    mimeType: string;
    label: string;
    tool: string;
    passName?: string;
    width?: number;
    height?: number;
    bytes?: Uint8Array;
    base64?: string;
  },
): SessionMediaMeta {
  const ch = getChannel(rawSessionId);
  const rawBytes = input.bytes ?? new Uint8Array(Buffer.from(input.base64 ?? '', 'base64'));
  const dataBase64 = input.base64 ?? Buffer.from(rawBytes).toString('base64');
  const sha = sha256Hex(rawBytes);
  const passSlug = (input.passName ?? 'frame').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 24);
  const mediaId = `${passSlug}_${sha.slice(0, 10)}`;
  const item: SessionMediaItem = {
    mediaId,
    sessionId: ch.sessionId,
    mimeType: input.mimeType,
    label: input.label,
    ...(input.passName ? { passName: input.passName } : {}),
    ...(input.width ? { width: input.width } : {}),
    ...(input.height ? { height: input.height } : {}),
    sha256: sha,
    bytesLength: rawBytes.byteLength,
    createdAt: new Date().toISOString(),
    dataBase64,
  };
  ch.media.set(mediaId, item);
  ch.mediaOrder = [...ch.mediaOrder.filter((id) => id !== mediaId), mediaId];
  while (ch.mediaOrder.length > MAX_MEDIA_ITEMS) {
    const oldest = ch.mediaOrder.shift();
    if (oldest) ch.media.delete(oldest);
  }
  const ext = input.mimeType.includes('png') ? 'png' : input.mimeType.includes('webp') ? 'webp' : input.mimeType.includes('mp4') ? 'mp4' : input.mimeType.includes('wav') ? 'wav' : 'bin';
  safeWriteSessionFile(ch.sessionId, `media/${mediaId}.${ext}`, rawBytes);

  const evType: LiveEventType = input.passName === 'sight_plate' || input.mimeType.startsWith('audio/')
    ? 'audio_plate'
    : input.passName && ['base_tone', 'normal', 'depth', 'char_mask', 'fx_mask', 'beauty'].includes(input.passName)
      ? 'pass_update'
      : 'preview_frame';
  emitSessionEvent(ch.sessionId, {
    type: evType,
    tool: input.tool,
    message: `${input.label} (${Math.round(rawBytes.byteLength / 1024)} KB, sha256:${sha.slice(0, 8)})`,
    mediaId,
    mediaKind: input.mimeType,
    passName: input.passName,
  });
  const { dataBase64: _drop, ...meta } = item;
  return meta;
}

export function getSessionMedia(rawSessionId: unknown, mediaId: string): SessionMediaItem | null {
  const ch = channels.get(normalizeSessionId(rawSessionId));
  return ch?.media.get(mediaId) ?? null;
}

export function listAllSessionSummaries(): Record<string, unknown>[] {
  const ids = new Set<string>([...listHumanSessionIds(), ...channels.keys()]);
  return [...ids].map((id) => {
    const hs = findHumanSession(id);
    const ch = channels.get(id);
    const st = hs?.store.get();
    return {
      sessionId: id,
      idea: hs?.idea ?? '',
      cartridgeId: st?.cartridgeId ?? null,
      activeJob: ch?.activeJob ?? null,
      latestSeq: ch?.seq ?? 0,
      mediaCount: ch?.media.size ?? 0,
      updatedAt: ch?.updatedAt ?? null,
    };
  });
}

export function getSessionSnapshot(rawSessionId?: unknown): Record<string, unknown> {
  const sessionId = normalizeSessionId(rawSessionId);
  const ch = getChannel(sessionId);
  const hs = findHumanSession(sessionId);
  const st = hs?.store.get();
  const mediaCatalog = ch.mediaOrder
    .map((id) => ch.media.get(id))
    .filter((m): m is SessionMediaItem => Boolean(m))
    .map(({ dataBase64: _drop, ...meta }) => meta);
  const passMap: Record<string, string> = {};
  for (const m of mediaCatalog) {
    if (m.passName) passMap[m.passName] = m.mediaId;
  }
  return {
    sessionId,
    idea: hs?.idea ?? '',
    aspect: hs?.aspect ?? '4:3',
    cartridgeId: st?.cartridgeId ?? null,
    grit: st?.grit ?? 50,
    detail: st?.detail ?? 55,
    environmentMode: st?.environmentMode ?? 'dry_rag',
    workflowState: st?.workflowState ?? null,
    sketchDoc: st?.sketchDoc ?? null,
    activeJob: ch.activeJob,
    latestSeq: ch.seq,
    mediaCatalog,
    passMap,
    activeSessions: listAllSessionSummaries(),
  };
}

export async function watchSessionEvents(
  rawSessionId: unknown,
  sinceSeq = 0,
  waitMs = 3500,
): Promise<{
  sessionId: string;
  latestSeq: number;
  events: LiveSessionEvent[];
  snapshot: Record<string, unknown>;
}> {
  const ch = getChannel(rawSessionId);
  const cleanWait = Math.max(0, Math.min(8000, Math.round(waitMs)));
  const unread = (): LiveSessionEvent[] => ch.events.filter((e) => e.seq > sinceSeq);
  let batch = unread();
  if (batch.length === 0 && cleanWait > 0) {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ch.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, cleanWait);
      ch.waiters.add(finish);
    });
    batch = unread();
  }
  return {
    sessionId: ch.sessionId,
    latestSeq: ch.seq,
    events: batch,
    snapshot: getSessionSnapshot(ch.sessionId),
  };
}

/** Auto-ingest any media artifacts from a finished tool result into the session's live media store. */
export function ingestToolResultMedia(
  rawSessionId: unknown,
  toolName: string,
  result: McpToolResult,
): SessionMediaMeta[] {
  const sessionId = normalizeSessionId(rawSessionId);
  const registered: SessionMediaMeta[] = [];
  const s = result.structured as Record<string, unknown>;

  // 1. Register Take A / Take B proofs directly from HumanSession (never clipped by 600 KB!)
  const hs = findHumanSession(sessionId);
  if (hs && (toolName === 'sakugra_create' || toolName === 'sakugra_adjust' || toolName === 'sakugra_sketch' || toolName === 'sakugra_approve' || toolName === 'sakugra_viewer')) {
    for (const pick of ['A', 'B'] as const) {
      const proof = hs.takeProofs[pick];
      if (proof?.pngBase64) {
        registered.push(registerSessionMedia(sessionId, {
          mimeType: 'image/png',
          label: `Take ${pick} · ${proof.cartridgeId}`,
          tool: toolName,
          passName: pick === 'A' ? 'take_a' : 'take_b',
          width: proof.width,
          height: proof.height,
          base64: proof.pngBase64,
        }));
      }
    }
  }

  // 2. Register inline image content blocks from other tools (compose_poster, preview_cartridge, export png, etc.)
  if (registered.length === 0) {
    let idx = 0;
    for (const block of result.content) {
      if (block.type === 'image' && typeof block.data === 'string' && block.data.length > 0) {
        const passName = idx === 0 ? 'final' : `frame_${idx}`;
        registered.push(registerSessionMedia(sessionId, {
          mimeType: block.mimeType || 'image/png',
          label: `${toolName} output ${idx + 1}`,
          tool: toolName,
          passName,
          base64: block.data,
        }));
        idx++;
      }
    }
  }

  // 3. Register Gate 9 acoustic sight plate PNG from disk if reported
  const platePath = typeof s.acoustic_sight_plate === 'string'
    ? s.acoustic_sight_plate
    : typeof s.plateUri === 'string' && s.plateUri.startsWith('file://')
      ? s.plateUri.slice('file://'.length)
      : typeof s.platePath === 'string'
        ? s.platePath
        : null;
  if (platePath && existsSync(platePath)) {
    try {
      const bytes = new Uint8Array(readFileSync(platePath));
      if (bytes.byteLength > 0 && bytes.byteLength <= 4 * 1024 * 1024) {
        registered.push(registerSessionMedia(sessionId, {
          mimeType: 'image/png',
          label: 'Gate 9 Acoustic Sight Plate',
          tool: toolName,
          passName: 'sight_plate',
          bytes,
        }));
      }
    } catch {
      // ignore unreadable diagnostic file
    }
  }

  // 4. Register preview audio base64 if present
  if (typeof s.previewAudioBase64 === 'string' && s.previewAudioBase64.length > 0) {
    registered.push(registerSessionMedia(sessionId, {
      mimeType: 'audio/wav',
      label: 'Audio Preview (48 kHz)',
      tool: toolName,
      passName: 'audio_preview',
      base64: s.previewAudioBase64,
    }));
  }

  // 5. Register compact MP4 video proxy if small enough for iframe playback (<= 6 MB)
  const mp4Path = typeof s.mobilePath === 'string'
    ? s.mobilePath
    : typeof s.path === 'string' && s.path.endsWith('.mp4')
      ? s.path
      : null;
  if (mp4Path && existsSync(mp4Path)) {
    try {
      const bytes = new Uint8Array(readFileSync(mp4Path));
      if (bytes.byteLength > 0 && bytes.byteLength <= MAX_VIDEO_BYTES) {
        registered.push(registerSessionMedia(sessionId, {
          mimeType: 'video/mp4',
          label: `Video Output (${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB)`,
          tool: toolName,
          passName: 'video_mp4',
          bytes,
        }));
      }
    } catch {
      // ignore
    }
  }

  return registered;
}

export function resetSessionRuntime(rawSessionId?: unknown): void {
  if (rawSessionId === undefined) {
    for (const ch of channels.values()) notifyWaiters(ch);
    channels.clear();
    return;
  }
  const id = normalizeSessionId(rawSessionId);
  const ch = channels.get(id);
  if (ch) notifyWaiters(ch);
  channels.delete(id);
}

/** App-only MCP tool definitions for live per-thread preview streaming. */
export const LIVE_WATCH_APP_TOOLS = [
  {
    name: 'sakugra_app_watch',
    description: 'Atelier app only: long-poll live events, progress, and session state for one isolated thread session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', maxLength: 64 },
        sinceSeq: { type: 'integer', minimum: 0 },
        waitMs: { type: 'integer', minimum: 0, maximum: 8000 },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'sakugra_app_media',
    description: 'Atelier app only: fetch full-resolution frame, AOV pass, MP4 preview, or Gate 9 audio media by mediaId.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', maxLength: 64 },
        mediaId: { type: 'string', minLength: 1, maxLength: 64 },
      },
      required: ['mediaId'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'sakugra_app_sessions',
    description: 'Atelier app only: list all active isolated chat thread sessions on this Sakugra MCP server.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
] as const;

export async function handleLiveWatchAppTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
  if (name === 'sakugra_app_watch') {
    const sinceSeq = typeof args.sinceSeq === 'number' && Number.isInteger(args.sinceSeq) && args.sinceSeq >= 0 ? args.sinceSeq : 0;
    const waitMs = typeof args.waitMs === 'number' && Number.isFinite(args.waitMs) ? args.waitMs : 3500;
    const res = await watchSessionEvents(args.sessionId, sinceSeq, waitMs);
    return makeTextResult({ kind: 'app_watch', ok: true, ...res }, `Session ${res.sessionId} seq=${res.latestSeq} (${res.events.length} new events).`);
  }
  if (name === 'sakugra_app_media') {
    const mediaId = typeof args.mediaId === 'string' ? args.mediaId : '';
    const item = getSessionMedia(args.sessionId, mediaId);
    if (!item) return makeError(`mediaId "${mediaId}" not found in session "${normalizeSessionId(args.sessionId)}"`);
    return makeTextResult({ kind: 'app_media', ok: true, media: item }, `Loaded ${item.label} (${item.mimeType}, ${item.bytesLength} B).`);
  }
  if (name === 'sakugra_app_sessions') {
    const list = listAllSessionSummaries();
    return makeTextResult({ kind: 'app_sessions', ok: true, sessions: list }, `${list.length} active Sakugra thread session(s).`);
  }
  return makeError(`Unknown live watch tool: ${name}`);
}
