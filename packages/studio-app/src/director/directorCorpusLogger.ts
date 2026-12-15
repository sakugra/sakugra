/**
 * Track 3 passive Co-Director corpus logger: appends one `sakugra-director-tuple/1.0` JSON line per
 * directed cut to `episodes.jsonl` outside the repo (0o700 dir, 0o600 file, UTF-8 + LF).
 *
 * - `SAKUGRA_CORPUS_LOG=0` disables it; `SAKUGRA_CORPUS_DIR` moves it.
 * - No free text: the idea is stored only as a truncated SHA-256.
 * - A revision of the same `sessionId` + `subject` links `deltaFromPrevId` + `paramDelta` to the previous tuple.
 * - Zero-AI law: `ai_generated_pixels` / `ai_generated_samples` are always 0; a non-zero input is refused.
 * - Never throws: `log()` returns `null` on any failure so render callers are unaffected.
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const SAKUGRA_DIRECTOR_TUPLE_SCHEMA = 'sakugra-director-tuple/1.0';

type ParamValue = string | number | boolean | null;

export interface DirectorTupleQa {
  readonly visualPass?: boolean;
  readonly gate9Pass?: boolean;
  readonly restraintCurated?: boolean;
  readonly humanCritique?: string;
}

export interface DirectorTupleInput {
  readonly sessionId: string;
  readonly subject: string;
  readonly cartridgeId: string;
  readonly cameraMode: string;
  readonly detail?: number;
  readonly idea?: string;
  readonly mocapMode?: string;
  readonly params?: Readonly<Record<string, ParamValue>>;
  readonly qa?: DirectorTupleQa;
  readonly outputSha256?: string;
  readonly ai_generated_pixels?: number;
  readonly ai_generated_samples?: number;
}

export interface DirectorTuple {
  readonly schema: typeof SAKUGRA_DIRECTOR_TUPLE_SCHEMA;
  readonly id: string;
  readonly ts: string;
  readonly sessionId: string;
  readonly subject: string;
  readonly cartridgeId: string;
  readonly cameraMode: string;
  readonly detail: number | null;
  readonly mocapMode: string | null;
  readonly ideaSha256: string | null;
  /** Recorded only when `SAKUGRA_CORPUS_FULL_TEXT=1` (Founder local open-weight fine-tuning mode). */
  readonly ideaText?: string | null;
  readonly params: Readonly<Record<string, ParamValue>>;
  readonly qa: {
    readonly visualPass: boolean | null;
    readonly gate9Pass: boolean | null;
    readonly restraintCurated: boolean | null;
    readonly humanCritique?: string | null;
  } | null;
  readonly outputSha256: string | null;
  readonly deltaFromPrevId: string | null;
  readonly paramDelta: Readonly<Record<string, { readonly from: ParamValue; readonly to: ParamValue }>> | null;
  readonly ai_generated_pixels: 0;
  readonly ai_generated_samples: 0;
}

/** `$SAKUGRA_CORPUS_DIR` or the per-user data dir `.../sakugra/director_corpus`, plus `episodes.jsonl`. */
export function resolveDirectorCorpusPath(env: NodeJS.ProcessEnv = process.env, os: string = process.platform, home: string = homedir()): string {
  const base =
    os === 'win32'
      ? env.LOCALAPPDATA || join(home, 'AppData', 'Local')
      : os === 'darwin'
        ? join(home, 'Library', 'Application Support')
        : env.XDG_DATA_HOME || join(home, '.local', 'share');
  return join(env.SAKUGRA_CORPUS_DIR || join(base, 'sakugra', 'director_corpus'), 'episodes.jsonl');
}

const keyOf = (t: { sessionId: string; subject: string }): string => `${t.sessionId}\u0000${t.subject}`;
const flat = (t: Pick<DirectorTuple, 'cartridgeId' | 'cameraMode' | 'detail' | 'params'>): Record<string, ParamValue> => ({
  ...t.params,
  ...(t.detail !== null ? { detail: t.detail } : {}),
  cartridgeId: t.cartridgeId,
  cameraMode: t.cameraMode,
});

export class DirectorCorpusLogger {
  readonly path: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => Date;
  private last: Map<string, DirectorTuple> | null = null;

  constructor(opts: { path?: string; env?: NodeJS.ProcessEnv; now?: () => Date } = {}) {
    this.env = opts.env ?? process.env;
    this.path = opts.path ?? resolveDirectorCorpusPath(this.env);
    this.now = opts.now ?? (() => new Date());
  }

  get enabled(): boolean {
    return this.env.SAKUGRA_CORPUS_LOG !== '0';
  }

  log(input: DirectorTupleInput): DirectorTuple | null {
    if (!this.enabled) return null;
    try {
      if ((input.ai_generated_pixels ?? 0) !== 0 || (input.ai_generated_samples ?? 0) !== 0) return null;
      const fullText = this.env.SAKUGRA_CORPUS_FULL_TEXT === '1';
      const detailVal = typeof input.detail === 'number' && Number.isFinite(input.detail) ? Math.round(input.detail) : null;
      const last = this.loadLast();
      const prev = last.get(keyOf(input));
      const params = { ...input.params };
      let paramDelta: Record<string, { from: ParamValue; to: ParamValue }> | null = null;
      if (prev) {
        paramDelta = {};
        const a = flat(prev);
        const b = flat({ cartridgeId: input.cartridgeId, cameraMode: input.cameraMode, detail: detailVal, params });
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (a[k] !== b[k]) paramDelta[k] = { from: a[k] ?? null, to: b[k] ?? null };
        }
      }
      const qaBlock = input.qa
        ? {
            visualPass: input.qa.visualPass ?? null,
            gate9Pass: input.qa.gate9Pass ?? null,
            restraintCurated: input.qa.restraintCurated ?? null,
            ...(fullText && input.qa.humanCritique ? { humanCritique: input.qa.humanCritique } : {}),
          }
        : null;
      const tuple: DirectorTuple = {
        schema: SAKUGRA_DIRECTOR_TUPLE_SCHEMA,
        id: randomUUID(),
        ts: this.now().toISOString(),
        sessionId: String(input.sessionId),
        subject: String(input.subject),
        cartridgeId: String(input.cartridgeId),
        cameraMode: String(input.cameraMode),
        detail: detailVal,
        mocapMode: input.mocapMode ?? null,
        ideaSha256: input.idea ? createHash('sha256').update(input.idea, 'utf8').digest('hex').slice(0, 16) : null,
        ...(fullText && input.idea ? { ideaText: input.idea } : {}),
        params,
        qa: qaBlock,
        outputSha256: input.outputSha256 ?? null,
        deltaFromPrevId: prev?.id ?? null,
        paramDelta,
        ai_generated_pixels: 0,
        ai_generated_samples: 0,
      };
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      appendFileSync(this.path, `${JSON.stringify(tuple)}\n`, { encoding: 'utf8', mode: 0o600 });
      last.set(keyOf(tuple), tuple);
      return tuple;
    } catch {
      return null;
    }
  }

  /** Last tuple per session/subject, seeded once from the existing file so revisions link across restarts. */
  private loadLast(): Map<string, DirectorTuple> {
    if (this.last) return this.last;
    const last = new Map<string, DirectorTuple>();
    // shortcut: reads the whole file once per process; fine until episodes.jsonl gets very large.
    if (existsSync(this.path)) {
      for (const line of readFileSync(this.path, 'utf8').split('\n')) {
        try {
          const t = JSON.parse(line) as DirectorTuple;
          if (t?.schema === SAKUGRA_DIRECTOR_TUPLE_SCHEMA) last.set(keyOf(t), t);
        } catch {
          // skip blank / torn lines
        }
      }
    }
    return (this.last = last);
  }
}

let defaultLogger: DirectorCorpusLogger | null = null;

/** Fire-and-forget logging through a lazily created process-wide logger (never throws). */
export function logDirectorTuple(input: DirectorTupleInput): DirectorTuple | null {
  try {
    return (defaultLogger ??= new DirectorCorpusLogger()).log(input);
  } catch {
    return null;
  }
}
