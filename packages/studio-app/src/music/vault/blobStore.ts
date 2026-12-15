/**
 * Content-Addressed Local Blob Store (`blobStore.ts`).
 *
 * Stores large CC0 multisample and audio blobs outside git at:
 *   `<rootDir>/sha256/<hh>/<sha256>.bin`
 * with atomic temp-write + rename on `put`, full re-hash verification on every `get`,
 * and deterministic full-store integrity auditing via `verifyAll`. Zero network calls.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { canonicalJson, sha256Hex } from '@sakugra/contracts';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const BIN_FILE_RE = /^([0-9a-f]{64})\.bin$/;
const HEX2_RE = /^[0-9a-f]{2}$/;

let atomicTmpSeq = 0;

export interface BlobPutMeta {
  readonly mime?: string;
  readonly originalName?: string;
  readonly license?: string;
  readonly source?: string;
  readonly instrumentId?: string;
}

export interface BlobPutResult {
  readonly sha256: string;
  readonly bytes: number;
  readonly path: string;
}

export interface BlobCorruptionEntry {
  readonly sha256: string;
  readonly actualSha256: string;
  readonly path: string;
  readonly reason: string;
}

export interface BlobVerifyAllResult {
  readonly ok: boolean;
  readonly checked: number;
  readonly corrupted: readonly BlobCorruptionEntry[];
}

export interface LocalBlobStore {
  readonly rootDir: string;
  put(bytes: Uint8Array, meta?: BlobPutMeta): BlobPutResult;
  get(sha256: string): Uint8Array | null;
  has(sha256: string): boolean;
  verifyAll(): BlobVerifyAllResult;
}

function normalizeSha256(hash: string): string {
  const lower = hash.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(lower)) {
    throw new Error(`blobStore: invalid SHA-256 digest "${hash}" (expected 64 lowercase hex chars)`);
  }
  return lower;
}

function blobPathForHash(rootAbs: string, sha256: string): string {
  return join(rootAbs, 'sha256', sha256.slice(0, 2), `${sha256}.bin`);
}

function metaPathForHash(rootAbs: string, sha256: string): string {
  return join(rootAbs, 'sha256', sha256.slice(0, 2), `${sha256}.meta.json`);
}

function writeAtomic(destPath: string, payload: Uint8Array | string): void {
  const dir = dirname(destPath);
  mkdirSync(dir, { recursive: true });
  atomicTmpSeq += 1;
  const tmpPath = `${destPath}.tmp.${process.pid}.${atomicTmpSeq}`;
  if (typeof payload === 'string') {
    writeFileSync(tmpPath, payload, 'utf8');
  } else {
    writeFileSync(tmpPath, payload);
  }
  renameSync(tmpPath, destPath);
}

function asciiSort(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Create a local content-addressed blob store rooted at `rootDir`.
 *
 * All reads re-compute SHA-256 and throw immediately on tampering or disk corruption.
 */
export function createLocalBlobStore(rootDir: string): LocalBlobStore {
  if (!rootDir || rootDir.trim().length === 0) {
    throw new Error('createLocalBlobStore: rootDir must be a non-empty path');
  }
  const rootAbs = resolve(rootDir);

  return {
    rootDir: rootAbs,

    put(bytes: Uint8Array, meta?: BlobPutMeta): BlobPutResult {
      const sha256 = sha256Hex(bytes);
      const destPath = blobPathForHash(rootAbs, sha256);
      writeAtomic(destPath, bytes);

      if (meta !== undefined) {
        const metaDoc = {
          sha256,
          bytes: bytes.byteLength,
          ...(meta.mime !== undefined ? { mime: meta.mime } : {}),
          ...(meta.originalName !== undefined ? { originalName: meta.originalName } : {}),
          ...(meta.license !== undefined ? { license: meta.license } : {}),
          ...(meta.source !== undefined ? { source: meta.source } : {}),
          ...(meta.instrumentId !== undefined ? { instrumentId: meta.instrumentId } : {}),
        };
        writeAtomic(metaPathForHash(rootAbs, sha256), `${canonicalJson(metaDoc)}\n`);
      }

      return { sha256, bytes: bytes.byteLength, path: destPath };
    },

    get(sha256: string): Uint8Array | null {
      const expected = normalizeSha256(sha256);
      const filePath = blobPathForHash(rootAbs, expected);
      if (!existsSync(filePath)) {
        return null;
      }
      const raw = readFileSync(filePath);
      const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      const actual = sha256Hex(bytes);
      if (actual !== expected) {
        throw new Error(
          `blobStore: integrity check failed for ${expected} at ${filePath} (actual sha256: ${actual})`,
        );
      }
      return bytes;
    },

    has(sha256: string): boolean {
      const expected = normalizeSha256(sha256);
      return existsSync(blobPathForHash(rootAbs, expected));
    },

    verifyAll(): BlobVerifyAllResult {
      const shaRoot = join(rootAbs, 'sha256');
      if (!existsSync(shaRoot)) {
        return { ok: true, checked: 0, corrupted: [] };
      }

      const corrupted: BlobCorruptionEntry[] = [];
      let checked = 0;

      const bucketNames = readdirSync(shaRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(asciiSort);

      for (let b = 0; b < bucketNames.length; b++) {
        const bucket = bucketNames[b];
        const bucketDir = join(shaRoot, bucket);
        const fileNames = readdirSync(bucketDir, { withFileTypes: true })
          .filter((e) => e.isFile() && e.name.endsWith('.bin'))
          .map((e) => e.name)
          .sort(asciiSort);

        for (let f = 0; f < fileNames.length; f++) {
          const fileName = fileNames[f];
          const fullPath = join(bucketDir, fileName);
          checked += 1;

          const match = BIN_FILE_RE.exec(fileName);
          if (!match) {
            corrupted.push({
              sha256: fileName,
              actualSha256: '',
              path: fullPath,
              reason: `malformed blob filename "${fileName}"`,
            });
            continue;
          }
          const expected = match[1];
          const raw = readFileSync(fullPath);
          const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
          const actual = sha256Hex(bytes);

          if (!HEX2_RE.test(bucket) || expected.slice(0, 2) !== bucket) {
            corrupted.push({
              sha256: expected,
              actualSha256: actual,
              path: fullPath,
              reason: `blob placed in wrong prefix bucket "${bucket}" (expected "${expected.slice(0, 2)}")`,
            });
            continue;
          }

          if (actual !== expected) {
            corrupted.push({
              sha256: expected,
              actualSha256: actual,
              path: fullPath,
              reason: `sha256 mismatch: expected ${expected}, got ${actual}`,
            });
          }
        }
      }

      return {
        ok: corrupted.length === 0,
        checked,
        corrupted,
      };
    },
  };
}
