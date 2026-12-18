/**
 * Pure deterministic RIFF/WAVE PCM reader & vault exciter loader (`wavReader.ts`).
 *
 * Decodes 16-bit and 24-bit signed little-endian PCM WAV files from `vault/audio/**`
 * into normalized Float64 buffers without external dependencies or nondeterministic APIs.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '@sakugra/contracts';

export interface DecodedWav {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitsPerSample: number;
  readonly length: number;
  readonly left: Float64Array;
  readonly right: Float64Array;
  readonly mono: Float64Array;
}

export interface VaultIndexAssetRecord {
  readonly id: string;
  readonly domain: string;
  readonly category: string;
  readonly path: string;
  readonly origin: string;
  readonly license: string;
  readonly source: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly module_source?: string;
}

export interface LoadedVaultAudioAssets {
  readonly repoRoot: string;
  readonly exciterBank: Readonly<Record<string, Float64Array>>;
  readonly subDropMono: Float64Array;
  readonly stoneChamberIr: DecodedWav;
  readonly recordsById: ReadonlyMap<string, VaultIndexAssetRecord>;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(HERE, '../../../..');

/** Resolve the monorepo root containing `vault/index.json` (works in both source layout and standalone `bin/` bundle). */
export function resolveVaultRepoRoot(explicitRoot?: string): string {
  const candidates = [
    explicitRoot,
    process.env.SAKUGRA_REPO_ROOT,
    resolve(HERE, '..'),
    resolve(HERE, '../..'),
    resolve(HERE, '../../..'),
    DEFAULT_REPO_ROOT,
    process.cwd(),
  ];
  for (const c of candidates) {
    if (c && existsSync(join(c, 'vault', 'index.json'))) return c;
  }
  return DEFAULT_REPO_ROOT;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

/** Decode a RIFF/WAVE PCM (`audioFormat === 1`, 16-bit or 24-bit) byte buffer into Float64 channels. */
export function decodePcmWav(bytes: Uint8Array): DecodedWav {
  if (bytes.byteLength < 44) {
    throw new Error(`decodePcmWav: buffer too small (${bytes.byteLength} bytes)`);
  }
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    throw new Error('decodePcmWav: missing RIFF/WAVE header');
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = dv.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ') {
      if (bodyStart + 16 > bytes.byteLength) {
        throw new Error('decodePcmWav: truncated fmt chunk');
      }
      audioFormat = dv.getUint16(bodyStart, true);
      channels = dv.getUint16(bodyStart + 2, true);
      sampleRate = dv.getUint32(bodyStart + 4, true);
      bitsPerSample = dv.getUint16(bodyStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, bytes.byteLength - bodyStart);
      break;
    }
    // Chunks are word-aligned (padded to even byte boundary)
    offset = bodyStart + chunkSize + (chunkSize & 1);
  }

  if (audioFormat !== 1) {
    throw new Error(`decodePcmWav: unsupported audioFormat ${audioFormat} (expected PCM = 1)`);
  }
  if (channels !== 1 && channels !== 2) {
    throw new Error(`decodePcmWav: unsupported channel count ${channels} (expected 1 or 2)`);
  }
  if (bitsPerSample !== 16 && bitsPerSample !== 24) {
    throw new Error(`decodePcmWav: unsupported bitsPerSample ${bitsPerSample} (expected 16 or 24)`);
  }
  if (dataOffset < 0) {
    throw new Error('decodePcmWav: missing data chunk');
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = channels * bytesPerSample;
  const length = Math.floor(dataSize / frameStride);
  const left = new Float64Array(length);
  const right = new Float64Array(length);
  const mono = new Float64Array(length);

  for (let i = 0; i < length; i++) {
    const base = dataOffset + i * frameStride;
    let lVal = 0;
    let rVal = 0;
    if (bitsPerSample === 16) {
      const sL = dv.getInt16(base, true);
      lVal = sL <= -32768 ? -1 : sL / 32767;
      if (channels === 2) {
        const sR = dv.getInt16(base + 2, true);
        rVal = sR <= -32768 ? -1 : sR / 32767;
      } else {
        rVal = lVal;
      }
    } else {
      const rawL = bytes[base] | (bytes[base + 1] << 8) | (bytes[base + 2] << 16);
      const sL = (rawL & 0x800000) !== 0 ? rawL - 0x1000000 : rawL;
      lVal = sL <= -8388608 ? -1 : sL / 8388607;
      if (channels === 2) {
        const rawR = bytes[base + 3] | (bytes[base + 4] << 8) | (bytes[base + 5] << 16);
        const sR = (rawR & 0x800000) !== 0 ? rawR - 0x1000000 : rawR;
        rVal = sR <= -8388608 ? -1 : sR / 8388607;
      } else {
        rVal = lVal;
      }
    }
    left[i] = lVal;
    right[i] = rVal;
    mono[i] = channels === 2 ? 0.5 * (lVal + rVal) : lVal;
  }

  return { sampleRate, channels, bitsPerSample, length, left, right, mono };
}

/** Load and decode a PCM WAV file from disk. */
export function readPcmWavFile(absPath: string): DecodedWav {
  const buf = readFileSync(absPath);
  return decodePcmWav(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
}

/** Read `vault/index.json` records indexed by canonical asset ID. */
export function loadVaultIndexRecords(repoRoot?: string): Map<string, VaultIndexAssetRecord> {
  const root = resolveVaultRepoRoot(repoRoot);
  const indexPath = join(root, 'vault', 'index.json');
  const map = new Map<string, VaultIndexAssetRecord>();
  if (!existsSync(indexPath)) return map;
  const parsed = JSON.parse(readFileSync(indexPath, 'utf8')) as {
    assets?: readonly VaultIndexAssetRecord[];
  };
  if (!Array.isArray(parsed.assets)) return map;
  for (let i = 0; i < parsed.assets.length; i++) {
    const rec = parsed.assets[i];
    if (rec && typeof rec.id === 'string') {
      map.set(rec.id, rec);
    }
  }
  return map;
}

/** Compute SHA-256 of a repo-relative file path when present, else hash its identifier. */
export function sha256RepoFileOrId(repoRoot: string, relPath: string | undefined, fallbackId: string): string {
  if (relPath) {
    const abs = join(repoRoot, relPath);
    if (existsSync(abs)) {
      const bytes = readFileSync(abs);
      return sha256Hex(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    }
  }
  return sha256Hex(new TextEncoder().encode(fallbackId));
}

const vaultAudioCache = new Map<string, LoadedVaultAudioAssets>();

/**
 * Load all real first-party foley exciters, mono sub drop, and stone chamber IR from `vault/audio/`.
 * Memoized per `repoRoot` so repeated renders stay fast and deterministic.
 */
export function loadVaultAudioAssets(explicitRepoRoot?: string): LoadedVaultAudioAssets {
  const repoRoot = resolveVaultRepoRoot(explicitRepoRoot);
  const cached = vaultAudioCache.get(repoRoot);
  if (cached) return cached;

  const recordsById = loadVaultIndexRecords(repoRoot);

  const penScratch = readPcmWavFile(join(repoRoot, 'vault/audio/foley/pen_scratch_mono_48k24.wav'));
  const brushSwatter = readPcmWavFile(join(repoRoot, 'vault/audio/foley/brush_swatter_mono_48k24.wav'));
  const paperCrumple = readPcmWavFile(join(repoRoot, 'vault/audio/foley/paper_crumple_mono_48k24.wav'));
  const landingThump = readPcmWavFile(join(repoRoot, 'vault/audio/foley/landing_thump_mono_48k24.wav'));
  const subDrop = readPcmWavFile(join(repoRoot, 'vault/audio/impacts/sub_drop_85_30_mono_48k16.wav'));
  const stoneChamberIr = readPcmWavFile(join(repoRoot, 'vault/audio/ir/small_stone_chamber_stereo_48k16.wav'));

  const exciterBank: Record<string, Float64Array> = {
    'audio.foley.pen_scratch': penScratch.mono,
    pen_scratch: penScratch.mono,
    'audio.foley.brush_swatter': brushSwatter.mono,
    brush_swatter: brushSwatter.mono,
    'audio.foley.paper_crumple': paperCrumple.mono,
    paper_crumple: paperCrumple.mono,
    'audio.foley.landing_thump': landingThump.mono,
    landing_thump: landingThump.mono,
  };

  const loaded: LoadedVaultAudioAssets = {
    repoRoot,
    exciterBank,
    subDropMono: subDrop.mono,
    stoneChamberIr,
    recordsById,
  };
  vaultAudioCache.set(repoRoot, loaded);
  return loaded;
}
