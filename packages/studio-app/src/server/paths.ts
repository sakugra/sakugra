/**
 * Path confinement for the studio server (Node only). Every path that reaches the disk goes
 * through `confine`: a relative path is split into segments, each segment is checked against
 * a strict allowlist, and the joined result must still sit inside the root after symlinks
 * are resolved. Nothing here creates or writes a file.
 */
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathError';
  }
}

/** One path segment: starts with a letter, digit or underscore; then letters, digits, `_`, `-`, `.`. */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
/** Windows device names, which open a device whatever their extension or directory. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export const MAX_SEGMENTS = 8;
export const MAX_SEGMENT_LENGTH = 80;

/** Problems with a relative path (empty = safe to join under a root). */
export function relPathProblems(rel: unknown): string[] {
  if (typeof rel !== 'string') return ['path must be a string'];
  if (rel.length === 0) return ['path is empty'];
  if (rel.length > MAX_SEGMENTS * (MAX_SEGMENT_LENGTH + 1)) return ['path is too long'];
  if (rel.includes('\0')) return ['path contains a NUL byte'];
  if (rel.includes('\\')) return ['path contains a backslash'];
  if (rel.includes(':')) return ['path contains a colon (drive letter or stream)'];
  if (rel.startsWith('/')) return ['path is absolute'];
  if (isAbsolute(rel)) return ['path is absolute'];
  const segs = rel.split('/');
  if (segs.length > MAX_SEGMENTS) return [`path has more than ${MAX_SEGMENTS} segments`];
  const out: string[] = [];
  for (const s of segs) {
    if (s === '') out.push('path has an empty segment');
    else if (s === '.' || s === '..') out.push(`path has a "${s}" segment`);
    else if (s.length > MAX_SEGMENT_LENGTH) out.push('path segment is too long');
    else if (!SEGMENT.test(s)) out.push(`path segment "${s}" has characters outside A-Z a-z 0-9 _ - .`);
    else if (s.endsWith('.')) out.push(`path segment "${s}" ends with a dot`);
    else if (RESERVED.test(s)) out.push(`path segment "${s}" is a reserved device name`);
  }
  return out;
}

function isInside(root: string, full: string): boolean {
  const rel = relative(root, full);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..'));
}

/** Real path of the deepest ancestor of `p` that exists (resolves symlinks and junctions). */
function realExisting(p: string): string {
  let cur = p;
  for (;;) {
    if (existsSync(cur)) return realpathSync.native(cur);
    const up = dirname(cur);
    if (up === cur) return cur;
    cur = up;
  }
}

/**
 * Join `rel` under `root` and return the absolute path, or throw PathError. The result is
 * inside `root` both lexically and after resolving links on the part that already exists.
 */
export function confine(root: string, rel: string): string {
  const problems = relPathProblems(rel);
  if (problems.length) throw new PathError(problems[0]);
  const base = resolve(root);
  const full = resolve(join(base, ...rel.split('/')));
  if (!isInside(base, full) || full === base) throw new PathError('path leaves the root');
  // Resolve links on whatever already exists. When the root itself is not created yet, both
  // resolve to the same existing ancestor, which is fine: nothing below it can be a link.
  const realRoot = realExisting(base);
  const realFull = realExisting(full);
  if (!isInside(realRoot, realFull)) throw new PathError('path leaves the root through a link');
  return full;
}

/** True when `child` is `parent` or sits inside it (lexically, after `resolve`). */
export function isPathInside(parent: string, child: string): boolean {
  return isInside(resolve(parent), resolve(child));
}

const AUDIO_EXT = /\.(wav|mp3|ogg|flac|m4a|aac|mp4|webm)$/i;

/**
 * Resolve a read-only local audio/media file inside `repoRoot` (including `.tools/local-media/...`
 * or `out/...`), refusing `.git`, `.env`, symlink escapes, or non-media extensions.
 */
export function resolveRepoAudioPath(repoRoot: string, rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.includes('\0')) {
    throw new PathError('audioFile must be a non-empty path');
  }
  const base = resolve(repoRoot);
  const full = resolve(base, rawPath);
  if (!isInside(base, full) || full === base) throw new PathError('audioFile must sit inside the repository');
  const relNorm = relative(base, full).replace(/\\/g, '/');
  for (const seg of relNorm.split('/')) {
    if (seg === '.git' || seg.startsWith('.env') || RESERVED.test(seg)) {
      throw new PathError(`audioFile cannot reference ${seg}`);
    }
  }
  if (!AUDIO_EXT.test(full)) throw new PathError('audioFile must have a supported audio/media extension');
  if (!isInside(realExisting(base), realExisting(full))) throw new PathError('audioFile leaves repository via link');
  return full;
}

/**
 * Decode the path part of a request target and return it as a clean relative path
 * (no leading slash), or throw PathError. `%2e%2e%2f` style encodings are decoded first and
 * then rejected by the segment rules.
 */
export function decodeUrlPath(rawUrl: string): string {
  if (!rawUrl.startsWith('/')) throw new PathError('request target is not origin-form');
  const q = rawUrl.indexOf('?');
  const raw = q >= 0 ? rawUrl.slice(0, q) : rawUrl;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new PathError('request path is not valid percent-encoding');
  }
  if (decoded.includes('%')) throw new PathError('request path is double-encoded');
  return decoded.slice(1);
}
