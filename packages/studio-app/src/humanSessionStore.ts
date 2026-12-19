/**
 * Per-thread in-memory session store for the 7 plain-English Sakugra MCP verbs.
 *
 * Keyed by `sessionId` (default `'default'`, auto-generated when `'new'` is passed to `sakugra_create`),
 * so multiple parallel chat threads and attached Live Viewer tabs stay completely isolated.
 * Includes an optional `music` slot reserved for future per-thread score/audio state.
 */
import type {
  CinemaAudioSignalEnvelope,
  CinemaSequenceDoc,
  FilmDoc,
} from '@sakugra/contracts';
import type { UnifiedMeshAssetData, UnifiedSceneDoc, UnifiedSceneInspection } from '@sakugra/pixel-renderer';
import { createDirectorStateStore } from './server/directorStateApi.ts';

export type DirectorStateStore = ReturnType<typeof createDirectorStateStore>;

export interface CachedTakeProof {
  readonly sha256: string;
  readonly cartridgeId: string;
  readonly width: number;
  readonly height: number;
  readonly pngBase64: string;
}

export interface HumanSession {
  readonly id: string;
  readonly store: DirectorStateStore;
  idea: string;
  subject: string | null;
  aspect: string;
  zoom: number;
  pace: number;
  warmFlare: boolean;
  filmDoc?: FilmDoc;
  coach?: Record<string, Record<string, unknown>>;
  takeProofs: Partial<Record<'A' | 'B', CachedTakeProof>>;
  /** Reserved per-thread music/score state slot so future music verbs attach cleanly without refactoring. */
  music?: unknown;
  /** Persistent v4 Unified 3D/2D Scene Graph for compositional LLM authoring. */
  unifiedScene?: UnifiedSceneDoc;
  /** Undo history stack for `sakugra_scene`. */
  sceneHistory?: UnifiedSceneDoc[];
  /** Named branched takes (e.g. A, B, C) for true spatial/lighting/style A/B exploration. */
  sceneTakes?: Record<string, UnifiedSceneDoc>;
  /** Persistent session mesh assets (compiled `sdfForge` props, imported `.obj`/`.glb` with UVs/textures). */
  sceneAssets?: Map<string, UnifiedMeshAssetData>;
  /** Active sandboxed `sakugra_eval` creative script for deterministic multi-frame rendering. */
  evalScript?: { readonly code: string; readonly sha256: string; readonly seed: number; readonly hasBuildFrame: boolean };
  /** Most recent spatial telemetry inspection result. */
  lastInspection?: UnifiedSceneInspection;
  /** Persistent v4.1 Multi-Shot Cinema Sequence Document (`sakugra.cinema-seq/1`). */
  cinemaSequence?: CinemaSequenceDoc;
  /** Compiled deterministic audio artifacts and per-frame signal coupling envelopes for `cinemaSequence`. */
  cinemaSequenceAudio?: {
    readonly wavPath?: string;
    readonly sightPlatePath?: string;
    readonly pcmSha256?: string;
    readonly gate9Pass?: boolean;
    readonly envelopes?: CinemaAudioSignalEnvelope;
  };
}

export const DEFAULT_SESSION_ID = 'default';
const MAX_SESSION_ID_LEN = 64;

const sessions = new Map<string, HumanSession>();
let nextAutoId = 1;

export function normalizeSessionId(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SESSION_ID;
  const trimmed = raw.trim().replace(/[^A-Za-z0-9_.:-]+/g, '_').slice(0, MAX_SESSION_ID_LEN);
  return trimmed || DEFAULT_SESSION_ID;
}

export function allocateNewSessionId(): string {
  const id = `thread_${Date.now().toString(36)}_${nextAutoId++}`;
  return id.slice(0, MAX_SESSION_ID_LEN);
}

/** Resolve a session id; when `allowAutoNew` is true, `'new'` generates a fresh unique id, and omitting `sessionId` when `'default'` already holds an active piece also isolates into a fresh thread id. */
export function resolveSessionId(raw: unknown, allowAutoNew = false): string {
  if (allowAutoNew && typeof raw === 'string' && raw.trim().toLowerCase() === 'new') {
    return allocateNewSessionId();
  }
  if (allowAutoNew && (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === ''))) {
    const existingDefault = sessions.get(DEFAULT_SESSION_ID);
    if (existingDefault && existingDefault.idea.trim().length > 0) {
      return allocateNewSessionId();
    }
  }
  return normalizeSessionId(raw);
}

export function createFreshHumanSession(id: string): HumanSession {
  return {
    id,
    store: createDirectorStateStore(),
    idea: '',
    subject: null,
    aspect: '4:3',
    zoom: 1,
    pace: 1,
    warmFlare: false,
    takeProofs: {},
  };
}

export function findHumanSession(id: string): HumanSession | undefined {
  return sessions.get(id);
}

export function getHumanSession(rawId?: unknown): HumanSession {
  const id = normalizeSessionId(rawId);
  let found = sessions.get(id);
  if (!found) {
    found = createFreshHumanSession(id);
    sessions.set(id, found);
  }
  return found;
}

export function replaceHumanSession(rawId?: unknown, allowAutoNew = false): HumanSession {
  const id = resolveSessionId(rawId, allowAutoNew);
  const fresh = createFreshHumanSession(id);
  sessions.set(id, fresh);
  return fresh;
}

export function resetHumanSessionStore(rawId?: unknown): void {
  if (rawId === undefined) {
    sessions.clear();
    return;
  }
  sessions.delete(normalizeSessionId(rawId));
}

export function listHumanSessionIds(): string[] {
  return [...sessions.keys()];
}
