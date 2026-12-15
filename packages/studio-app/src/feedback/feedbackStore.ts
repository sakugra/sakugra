/**
 * Local feedback store behind `POST/GET /api/feedback`: validated entries appended to
 * `<configDir>/feedback/feedback.jsonl` (Linux `~/.config/sakugra`, win32 `%APPDATA%/Sakugra`,
 * darwin `~/Library/Application Support/Sakugra`; `SAKUGRA_FEEDBACK_DIR` / `SAKUGRA_CONFIG_DIR` override).
 * Nothing is sent anywhere: the customer copies the ticket or opens the prefilled issue / email.
 * Opt-in only (`coDirectorTrainingOptIn: true`): an id/number-only Co-Director training tuple is also
 * appended to `<feedbackDir>/codirector_training_tuples.jsonl` and shown in the ticket, plus (when the
 * client sends a scene recipe diff) a specialization record in `codirector_specialization.jsonl`.
 * Zero PII: free text loses home paths, env pairs, emails, API / Pro keys and token-shaped strings; a
 * `replyTo` address is kept locally only when the user typed one in, and never reaches a ticket or dataset.
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, STYLE_CARTRIDGE_BY_ID } from '@sakugra/contracts';
import { CAST_IDS } from '@sakugra/rig-core';
import {
  FEEDBACK_CATEGORIES,
  buildFeedbackTicket,
  parameterSnapshotProblem,
  specializationProblem,
  type FeedbackCategory,
  type FeedbackTicket,
  type ParameterSnapshot,
  type SpecializationInput,
} from '../ui/feedbackDrawer.ts';

export interface FeedbackEntry {
  id: string;
  createdAt: string;
  category: FeedbackCategory;
  rating: number;
  summary: string;
  details: string;
  diagnostics: Record<string, string> | null;
  coDirectorTrainingOptIn: boolean;
  /** Only kept when the user opted in. */
  parameterSnapshot: ParameterSnapshot | null;
  /** Only present when the user typed an address in on purpose; local file only. */
  replyTo?: string;
}

/** One line of `codirector_specialization.jsonl`: ids, numbers and hashes only. */
export interface CoDirectorSpecializationRecord {
  schema: 'sakugra.codirector_specialization/1';
  feedbackId: string;
  createdAt: string;
  rating: number;
  intent: string;
  cartridgeId: string | null;
  beforeParams: Record<string, number>;
  afterParams: Record<string, number>;
  /** afterParams - beforeParams for every key in either (a missing side counts as 0). */
  paramDiff: Record<string, number>;
  provenanceTreeSha256: string | null;
  ai_generated_pixels: 0;
  /** The same snapshot the training tuple carries, for readers of the older format. */
  parameterSnapshot: ParameterSnapshot;
}

/** One line of `codirector_training_tuples.jsonl`: no free text, no diagnostics, no media, no file names. */
export interface CoDirectorTrainingTuple {
  schema: 'sakugra.codirector_training_tuple/1';
  feedbackId: string;
  createdAt: string;
  category: FeedbackCategory;
  rating: number;
  parameterSnapshot: ParameterSnapshot;
}

export const CODIRECTOR_TUPLES_FILE = 'codirector_training_tuples.jsonl';
export const CODIRECTOR_SPECIALIZATION_FILE = 'codirector_specialization.jsonl';
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const RIG_PRESETS: readonly string[] = [...CAST_IDS, 'capsule_man'];

export function sakugraConfigDir(env: NodeJS.ProcessEnv = process.env, os: string = process.platform, home: string = homedir()): string {
  if (env.SAKUGRA_CONFIG_DIR) return env.SAKUGRA_CONFIG_DIR;
  if (os === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Sakugra');
  if (os === 'darwin') return join(home, 'Library', 'Application Support', 'Sakugra');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'sakugra');
}

export function feedbackDir(env: NodeJS.ProcessEnv = process.env, os: string = process.platform, home: string = homedir()): string {
  return env.SAKUGRA_FEEDBACK_DIR || join(sakugraConfigDir(env, os, home), 'feedback');
}

const username = (): string => {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
};

/**
 * Free text minus home paths, ENV=value pairs, email addresses (`[email]`), API and Pro keys
 * (`sk_live_` / `rk_live_` / `sk_test_` / `rk_test_`, Google `AIza...` / `AQ.` tokens
 * -> `[redacted-key]`), other token-shaped strings and the OS user name.
 */
export function scrubText(text: string): string {
  let out = text
    .replace(/(?:[A-Za-z]:)?[\\/](?:home|Users)[\\/][^\\/\s"'`]+/gi, '~')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\bSAKUGRA-PRO(?:-[0-9A-Za-z]{1,8}){1,4}/gi, '[redacted-key]')
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{6,}/g, '[redacted-key]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]')
    .replace(/\bAQ\.[0-9A-Za-z_.-]{16,}/g, '[redacted-key]')
    .replace(/\b[A-Z][A-Z0-9_]{2,}=\S+/g, '[env]')
    .replace(/[A-Za-z0-9+/_-]{32,}={0,2}/g, '[token]');
  const user = username();
  if (user.length >= 3) out = out.split(user).join('<user>');
  return out;
}

const SAFE_VALUE = /^[A-Za-z0-9 ._:+()x-]{1,64}$/;
const CLIENT_KEYS = ['activeTab', 'cartridgeId', 'viewport'] as const;

/** Whitelisted technical context only: server facts plus a few strictly-shaped client ids. */
export function safeDiagnostics(client: unknown): Record<string, string> {
  const c = (client && typeof client === 'object' ? client : {}) as Record<string, unknown>;
  const out: Record<string, string> = { platform: process.platform, arch: process.arch, nodeVersion: process.version, studioVersion: SCHEMA_VERSION };
  const user = username();
  for (const k of CLIENT_KEYS) {
    const v = c[k];
    if (typeof v === 'string' && SAFE_VALUE.test(v) && !/[A-Za-z0-9_-]{24,}/.test(v) && !(user.length >= 3 && v.includes(user))) out[k] = v;
  }
  return out;
}

/** First problem with a feedback body, or null. */
export function feedbackProblem(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'body must be an object';
  const b = body as Record<string, unknown>;
  if (!FEEDBACK_CATEGORIES.includes(b.category as FeedbackCategory)) return `category must be one of ${FEEDBACK_CATEGORIES.join(', ')}`;
  if (!Number.isInteger(b.rating) || (b.rating as number) < 1 || (b.rating as number) > 5) return 'rating must be an integer 1..5';
  if (typeof b.summary !== 'string' || !b.summary.trim() || b.summary.length > 140) return 'summary must be 1..140 characters';
  if (b.details !== undefined && (typeof b.details !== 'string' || b.details.length > 4000)) return 'details must be a string of at most 4000 characters';
  if (b.diagnostics !== undefined && b.diagnostics !== null && (typeof b.diagnostics !== 'object' || Array.isArray(b.diagnostics))) return 'diagnostics must be an object or null';
  if (b.coDirectorTrainingOptIn !== undefined && typeof b.coDirectorTrainingOptIn !== 'boolean') return 'coDirectorTrainingOptIn must be a boolean';
  if (b.parameterSnapshot !== undefined && b.parameterSnapshot !== null) {
    const p = parameterSnapshotProblem(b.parameterSnapshot);
    if (p) return p;
    const s = b.parameterSnapshot as ParameterSnapshot;
    if (s.cartridgeId !== undefined && !Object.hasOwn(STYLE_CARTRIDGE_BY_ID, s.cartridgeId)) return 'parameterSnapshot.cartridgeId must be a known style cartridge id';
    if (s.rigPreset !== undefined && !RIG_PRESETS.includes(s.rigPreset)) return 'parameterSnapshot.rigPreset must be a known rig preset id';
  }
  if (b.specialization !== undefined && b.specialization !== null) {
    const p = specializationProblem(b.specialization);
    if (p) return p;
    const c = (b.specialization as SpecializationInput).cartridgeId;
    if (c !== undefined && !Object.hasOwn(STYLE_CARTRIDGE_BY_ID, c)) return 'specialization.cartridgeId must be a known style cartridge id';
  }
  if (b.replyTo !== undefined && b.replyTo !== null && b.replyTo !== '') {
    if (typeof b.replyTo !== 'string' || b.replyTo.length > 254 || !EMAIL.test(b.replyTo.trim())) return 'replyTo must be an email address (or left out)';
  }
  return null;
}

export function saveFeedback(
  body: unknown,
  dir: string = feedbackDir(),
): { ok: true; entry: FeedbackEntry; ticket: FeedbackTicket; trainingTuple: CoDirectorTrainingTuple | null; specializationRecord: CoDirectorSpecializationRecord | null } {
  const problem = feedbackProblem(body);
  if (problem) throw new Error(problem);
  const b = body as {
    category: FeedbackCategory;
    rating: number;
    summary: string;
    details?: string;
    diagnostics?: unknown;
    coDirectorTrainingOptIn?: boolean;
    parameterSnapshot?: ParameterSnapshot | null;
    specialization?: SpecializationInput | null;
    replyTo?: string | null;
  };
  const optIn = b.coDirectorTrainingOptIn === true;
  const replyTo = typeof b.replyTo === 'string' ? b.replyTo.trim() : '';
  const entry: FeedbackEntry = {
    id: `fb_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    category: b.category,
    rating: b.rating,
    summary: scrubText(b.summary.trim()),
    details: scrubText((b.details ?? '').trim()),
    diagnostics: b.diagnostics ? safeDiagnostics(b.diagnostics) : null,
    coDirectorTrainingOptIn: optIn,
    // Re-picked field by field so nothing beyond the four whitelisted keys can ride along.
    parameterSnapshot: optIn && b.parameterSnapshot ? pickSnapshot(b.parameterSnapshot) : null,
    ...(replyTo ? { replyTo } : {}),
  };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, 'feedback.jsonl'), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  let trainingTuple: CoDirectorTrainingTuple | null = null;
  let specializationRecord: CoDirectorSpecializationRecord | null = null;
  if (optIn) {
    trainingTuple = { schema: 'sakugra.codirector_training_tuple/1', feedbackId: entry.id, createdAt: entry.createdAt, category: entry.category, rating: entry.rating, parameterSnapshot: entry.parameterSnapshot ?? {} };
    appendFileSync(join(dir, CODIRECTOR_TUPLES_FILE), `${JSON.stringify(trainingTuple)}\n`, { mode: 0o600 });
    if (b.specialization) {
      specializationRecord = specializationRecordFor(entry, b.specialization);
      appendFileSync(join(dir, CODIRECTOR_SPECIALIZATION_FILE), `${JSON.stringify(specializationRecord)}\n`, { mode: 0o600 });
    }
  }
  // The ticket can end up in a public issue: never the reply-to address, recipe diff only with consent.
  const { replyTo: _private, ...publicEntry } = entry;
  const ticket = buildFeedbackTicket({ ...publicEntry, specialization: specializationRecord ? b.specialization : null });
  return { ok: true, entry, ticket, trainingTuple, specializationRecord };
}

/** Re-picked field by field: nothing beyond ids, numbers and the hash can ride along. */
function specializationRecordFor(entry: FeedbackEntry, s: SpecializationInput): CoDirectorSpecializationRecord {
  const before = { ...s.beforeParams };
  const after = { ...s.afterParams };
  const paramDiff: Record<string, number> = {};
  for (const k of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) paramDiff[k] = (after[k] ?? 0) - (before[k] ?? 0);
  return {
    schema: 'sakugra.codirector_specialization/1',
    feedbackId: entry.id,
    createdAt: entry.createdAt,
    rating: entry.rating,
    intent: s.intent,
    cartridgeId: s.cartridgeId ?? entry.parameterSnapshot?.cartridgeId ?? null,
    beforeParams: before,
    afterParams: after,
    paramDiff,
    provenanceTreeSha256: s.provenanceTreeSha256 ?? null,
    ai_generated_pixels: 0,
    parameterSnapshot: entry.parameterSnapshot ?? {},
  };
}

/**
 * The opt-in specialization dataset as clean JSONL (oldest first): torn or hand-edited lines that no longer
 * pass the id/number-only checks are dropped, never repaired.
 */
export function exportSpecializationJsonl(dir: string = feedbackDir()): string {
  const file = join(dir, CODIRECTOR_SPECIALIZATION_FILE);
  if (!existsSync(file)) return '';
  const out: string[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    let r: CoDirectorSpecializationRecord;
    try {
      if (!line.trim()) continue;
      r = JSON.parse(line) as CoDirectorSpecializationRecord;
    } catch {
      continue;
    }
    if (r?.schema !== 'sakugra.codirector_specialization/1' || r.ai_generated_pixels !== 0) continue;
    const input = { intent: r.intent, beforeParams: r.beforeParams, afterParams: r.afterParams, ...(r.cartridgeId ? { cartridgeId: r.cartridgeId } : {}), ...(r.provenanceTreeSha256 ? { provenanceTreeSha256: r.provenanceTreeSha256 } : {}) };
    const shapeOk = typeof r.feedbackId === 'string' && /^fb_[a-z0-9_]{1,40}$/.test(r.feedbackId) && Number.isInteger(r.rating) && typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt));
    if (!shapeOk || specializationProblem(input) || parameterSnapshotProblem(r.parameterSnapshot ?? {})) continue;
    const clean: CoDirectorSpecializationRecord = { ...specializationRecordFor({ id: r.feedbackId, createdAt: String(r.createdAt), rating: Number(r.rating), parameterSnapshot: r.parameterSnapshot ?? {} } as FeedbackEntry, input), cartridgeId: r.cartridgeId ?? null };
    out.push(JSON.stringify(clean));
  }
  return out.length ? `${out.join('\n')}\n` : '';
}

function pickSnapshot(s: ParameterSnapshot): ParameterSnapshot {
  const out: ParameterSnapshot = {};
  if (s.cartridgeId !== undefined) out.cartridgeId = s.cartridgeId;
  if (s.rigPreset !== undefined) out.rigPreset = s.rigPreset;
  if (s.curveKnots !== undefined) out.curveKnots = [...s.curveKnots];
  if (s.dspParams !== undefined) out.dspParams = { ...s.dspParams };
  return out;
}

/**
 * Newest first, without the private `replyTo` (the list is served on `GET /api/feedback`).
 * shortcut: reads the whole JSONL, fine for thousands of tickets; rotate the file if it ever grows past that.
 */
export function listFeedback(dir: string = feedbackDir(), limit = 20): FeedbackEntry[] {
  const file = join(dir, 'feedback.jsonl');
  if (!existsSync(file)) return [];
  const out: FeedbackEntry[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      if (!line.trim()) continue;
      const { replyTo: _private, ...entry } = JSON.parse(line) as FeedbackEntry;
      out.push(entry);
    } catch {
      // a torn last line (crash mid-append) is skipped, the rest still lists
    }
  }
  return out.reverse().slice(0, limit);
}
