/**
 * Atelier Sessions & Vetted CC0 Audio Ingest Pipeline + CLI (`atelierIngest.ts`).
 *
 * Enforces Sakugra's strict Zero-AI & Chain-of-Title Admission Law:
 *  - Admits ONLY `CC0-1.0` or `LicenseRef-Sakugra-Studio-Original`
 *  - Hard-rejects CC-BY, CC-BY-SA, NC, GPL, AGPL, Philharmonia, Sonatina, Salamander,
 *    commercial maker names, third-party trademarks, and missing session notes
 *  - Converts any 16/24-bit mono/stereo WAV deterministically to canonical 48 kHz / 24-bit mono
 *    using a pure `detMath` 16-tap Hann-windowed sinc resampler
 *  - Enforces the <= 32 KB vault exciter file cap when `isExciter: true`
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PI,
  SAMPLE_RATE,
  canonicalJson,
  clamp,
  cos,
  sha256Hex,
  sin,
} from '@sakugra/contracts';
import { scanTextForLegalIssues } from '../../legal/legalCompliance.ts';
import { decodePcmWav } from '../wavReader.ts';

export const ADMITTED_VAULT_LICENSES = [
  'CC0-1.0',
  'LicenseRef-Sakugra-Studio-Original',
] as const;

export type AdmittedVaultLicense = (typeof ADMITTED_VAULT_LICENSES)[number];

export const EXCITER_MAX_BYTES = 32 * 1024;
export const PCM24_MAX = 8388607;
export const PCM24_MIN = -8388608;
export const SINC_TAPS = 16;
const SINC_HALF = SINC_TAPS / 2;

export interface AtelierIngestMeta {
  /** Canonical vault asset ID (e.g. `audio.foley.burin_copper_scrape`). */
  readonly id: string;
  /** Strictly `CC0-1.0` or `LicenseRef-Sakugra-Studio-Original` (validated at runtime). */
  readonly license: string;
  /** Session recording date in `YYYY-MM-DD` format (caller-supplied metadata string). */
  readonly recordedDate: string;
  /** Microphone / capture chain description (required session note). */
  readonly mic: string;
  /** Recording session or vetted CC0 provenance source description (required). */
  readonly source: string;
  /** Non-empty list of vault capability tags provided by this asset. */
  readonly provides: readonly string[];
  /** Optional vault audio category (defaults to `'foley'` for exciters, `'recordings'` otherwise). */
  readonly category?: string;
  /** Optional target vault-relative path override. */
  readonly vaultPath?: string;
  /** Optional human-readable asset summary. */
  readonly summary?: string;
  /** Optional additional tags. */
  readonly tags?: readonly string[];
  /** Optional room / environment note. */
  readonly room?: string;
  /** Optional freeform session notes. */
  readonly notes?: string;
  /** When `true`, enforces the `<= 32 KB` (32,768 bytes) exciter WAV cap. */
  readonly isExciter?: boolean;
  /** When `true`, trims leading/trailing silence below `trimThresholdLinear`. */
  readonly trimSilence?: boolean;
  /** Linear amplitude threshold for silence trimming (default `0.001`, ~-60 dBFS). */
  readonly trimThresholdLinear?: number;
}

export interface AdmissionValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export interface AtelierVaultManifestEntry {
  readonly id: string;
  readonly domain: 'audio';
  readonly category: string;
  readonly path: string;
  readonly origin: 'human_recording' | 'cc0_recording';
  readonly provides: readonly string[];
  readonly tags: readonly string[];
  readonly license: AdmittedVaultLicense;
  readonly zero_ai_attestation: {
    readonly ai_generated_pixels: 0;
    readonly ai_generated_samples: 0;
    readonly method: string;
  };
  readonly source: string;
  readonly session_notes: {
    readonly recorded_date: string;
    readonly mic: string;
    readonly room?: string;
    readonly notes?: string;
  };
  readonly summary: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly sample_rate: 48000;
  readonly bits_per_sample: 24;
  readonly channels: 1;
  readonly duration_ms: number;
}

export interface AtelierIngestResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly wav24Mono: Uint8Array;
  readonly sha256: string;
  readonly bytes: number;
  readonly durationMs: number;
  readonly manifestEntry: AtelierVaultManifestEntry | null;
}

const VALID_ID_RE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Disallowed license / restriction tokens that hard-fail admission. */
const BANNED_LICENSE_PATTERNS: readonly { readonly label: string; readonly re: RegExp }[] = [
  { label: 'CC-BY', re: /\bcc[-_\s]?by(?:-sa|-nc|-nd)?\b/i },
  { label: 'CC-BY-SA', re: /\bcc[-_\s]?by[-_\s]?sa\b/i },
  { label: 'Share-Alike', re: /\bshare[-_\s]?alike\b/i },
  { label: 'NonCommercial (NC)', re: /\b(?:non[-_\s]?commercial|by[-_\s]?nc|nc[-_\s]?sa|nc[-_\s]?nd|cc[-_\s]?nc|nc)\b/i },
  { label: 'AGPL', re: /\bagpl(?:v?\d+(?:\.\d+)?)?\b/i },
  { label: 'GPL', re: /\bgpl(?:v?\d+(?:\.\d+)?)?\b/i },
  { label: 'LGPL', re: /\blgpl(?:v?\d+(?:\.\d+)?)?\b/i },
];

/** Disallowed sample libraries and commercial hardware/instrument makers (never ship in Sakugra). */
const BANNED_SOURCE_AND_MAKER_PATTERNS: readonly { readonly label: string; readonly re: RegExp }[] = [
  { label: 'Philharmonia', re: /\bphilharmonia\b/i },
  { label: 'Sonatina', re: /\bsonatina\b/i },
  { label: 'Salamander', re: /\bsalamander\b/i },
  { label: 'University of Iowa MIS', re: /\b(?:university\s+of\s+iowa|uiowa|iowa\s+mis)\b/i },
  { label: 'Roland', re: /\b(?:roland|tr[-_\s]?808|tr[-_\s]?909|tb[-_\s]?303)\b/i },
  { label: 'Korg', re: /\bkorg\b/i },
  { label: 'Yamaha', re: /\byamaha\b/i },
  { label: 'Moog', re: /\bmoog\b/i },
  { label: 'Steinway', re: /\bsteinway\b/i },
  { label: 'Fender', re: /\b(?:fender|stratocaster|telecaster)\b/i },
  { label: 'Gibson', re: /\b(?:gibson|les\s+paul)\b/i },
  { label: 'Native Instruments / Kontakt', re: /\b(?:native\s+instruments|kontakt)\b/i },
  { label: 'Spitfire Audio', re: /\bspitfire(?:\s+audio)?\b/i },
  { label: 'EastWest', re: /\beastwest\b/i },
  { label: 'Splice / Loopcloud / Cymatics', re: /\b(?:splice|loopcloud|cymatics)\b/i },
];

/** Scan a labeled metadata field for banned license clauses, banned libraries, maker names, and trademarks. */
export function scanProvenanceTextForBans(text: string, fieldLabel: string): string[] {
  const errors: string[] = [];
  if (!text) return errors;
  // Treat underscores as word separators so IDs and filenames like `steinway_c4` or `philharmonia_cello.wav` are caught.
  const normalized = text.replace(/_/g, ' ');
  for (let i = 0; i < BANNED_LICENSE_PATTERNS.length; i++) {
    const rule = BANNED_LICENSE_PATTERNS[i];
    if (rule.re.test(normalized)) {
      errors.push(`${fieldLabel}: disallowed license/restriction "${rule.label}"`);
    }
  }
  for (let i = 0; i < BANNED_SOURCE_AND_MAKER_PATTERNS.length; i++) {
    const rule = BANNED_SOURCE_AND_MAKER_PATTERNS[i];
    if (rule.re.test(normalized)) {
      errors.push(`${fieldLabel}: disallowed source or commercial maker "${rule.label}"`);
    }
  }
  const legalIssues = scanTextForLegalIssues(normalized, fieldLabel);
  for (let i = 0; i < legalIssues.length; i++) {
    errors.push(`${fieldLabel}: ${legalIssues[i].detail}`);
  }
  return errors;
}

/** Validate whether `license` is strictly admitted by Sakugra's Vault Admission Law. */
export function isAdmittedVaultLicense(license: string): license is AdmittedVaultLicense {
  return license === 'CC0-1.0' || license === 'LicenseRef-Sakugra-Studio-Original';
}

function isValidCalendarDateString(raw: string): boolean {
  const m = ISO_DATE_RE.exec(raw.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1970 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day >= 1 && day <= daysInMonth;
}

/**
 * Validate metadata against Sakugra's strict Atelier / CC0 admission rules.
 *
 * Admits ONLY `CC0-1.0` or `LicenseRef-Sakugra-Studio-Original`, requires full session
 * notes (`id`, `recordedDate`, `mic`, `source`, `provides`), and hard-rejects disallowed
 * licenses, banned sample libraries, commercial maker names, and third-party trademarks.
 */
export function validateAdmission(meta: Partial<AtelierIngestMeta> | null | undefined): AdmissionValidationResult {
  const errors: string[] = [];
  if (!meta || typeof meta !== 'object') {
    return { ok: false, errors: ['metadata must be an object'] };
  }

  const id = typeof meta.id === 'string' ? meta.id.trim() : '';
  if (id.length === 0) {
    errors.push('missing required field: id');
  } else if (!VALID_ID_RE.test(id)) {
    errors.push(`invalid id "${id}": use lowercase alphanumeric tokens separated by ".", "_", or "-"`);
  }

  const license = typeof meta.license === 'string' ? meta.license.trim() : '';
  if (license.length === 0) {
    errors.push('missing required field: license');
  } else if (!isAdmittedVaultLicense(license)) {
    errors.push(
      `rejected license "${license}": only "CC0-1.0" or "LicenseRef-Sakugra-Studio-Original" are admitted`,
    );
  }

  const recordedDate = typeof meta.recordedDate === 'string' ? meta.recordedDate.trim() : '';
  if (recordedDate.length === 0) {
    errors.push('missing required session note: recordedDate (YYYY-MM-DD)');
  } else if (!isValidCalendarDateString(recordedDate)) {
    errors.push(`invalid recordedDate "${recordedDate}": expected valid YYYY-MM-DD calendar date`);
  }

  const mic = typeof meta.mic === 'string' ? meta.mic.trim() : '';
  if (mic.length < 2) {
    errors.push('missing required session note: mic');
  }

  const source = typeof meta.source === 'string' ? meta.source.trim() : '';
  if (source.length < 3) {
    errors.push('missing required session note: source');
  }

  if (!Array.isArray(meta.provides) || meta.provides.length === 0) {
    errors.push('missing required field: provides (must contain at least one capability tag)');
  } else {
    for (let i = 0; i < meta.provides.length; i++) {
      const p = meta.provides[i];
      if (typeof p !== 'string' || p.trim().length === 0) {
        errors.push(`provides[${i}] must be a non-empty string`);
      } else {
        errors.push(...scanProvenanceTextForBans(p, `provides[${i}]`));
      }
    }
  }

  // Scan all text fields for disallowed licenses, banned libraries, commercial makers, and trademarks.
  if (license.length > 0 && !isAdmittedVaultLicense(license)) {
    errors.push(...scanProvenanceTextForBans(license, 'license'));
  }
  errors.push(...scanProvenanceTextForBans(id, 'id'));
  errors.push(...scanProvenanceTextForBans(source, 'source'));
  errors.push(...scanProvenanceTextForBans(mic, 'mic'));
  if (typeof meta.summary === 'string') {
    errors.push(...scanProvenanceTextForBans(meta.summary, 'summary'));
  }
  if (typeof meta.notes === 'string') {
    errors.push(...scanProvenanceTextForBans(meta.notes, 'notes'));
  }
  if (Array.isArray(meta.tags)) {
    for (let i = 0; i < meta.tags.length; i++) {
      errors.push(...scanProvenanceTextForBans(String(meta.tags[i]), `tags[${i}]`));
    }
  }

  // Deduplicate error strings preserving order.
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < errors.length; i++) {
    if (!seen.has(errors[i])) {
      seen.add(errors[i]);
      deduped.push(errors[i]);
    }
  }
  return { ok: deduped.length === 0, errors: deduped };
}

/**
 * Deterministic 16-tap Hann-windowed sinc resampler (`detMath` only) converting mono Float64
 * audio from `fromRate` Hz to `toRate` Hz (default `48,000 Hz`).
 */
export function resampleMonoSinc(
  samples: Float64Array,
  fromRate: number,
  toRate: number = SAMPLE_RATE,
): Float64Array {
  if (!Number.isFinite(fromRate) || fromRate <= 0) {
    throw new Error(`resampleMonoSinc: invalid fromRate ${fromRate}`);
  }
  if (!Number.isFinite(toRate) || toRate <= 0) {
    throw new Error(`resampleMonoSinc: invalid toRate ${toRate}`);
  }
  if (samples.length === 0) {
    return new Float64Array(0);
  }
  if (fromRate === toRate) {
    return Float64Array.from(samples);
  }

  const ratio = fromRate / toRate; // input samples per output sample
  const outLen = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Float64Array(outLen);

  // Scale low-pass cutoff below target Nyquist when downsampling to avoid aliasing.
  const fc = ratio > 1 ? (1 / ratio) * 0.92 : 1.0;
  const half = ratio > 1 ? Math.max(SINC_HALF, Math.ceil(SINC_HALF / fc)) : SINC_HALF;
  const n = samples.length;

  for (let i = 0; i < outLen; i++) {
    const pos = (i * fromRate) / toRate;
    const k0 = Math.floor(pos);
    const kStart = Math.max(0, k0 - half + 1);
    const kEnd = Math.min(n - 1, k0 + half);
    let acc = 0;
    let wSum = 0;

    for (let k = kStart; k <= kEnd; k++) {
      const d = pos - k;
      const absD = d < 0 ? -d : d;
      if (absD >= half) continue;
      const win = 0.5 * (1 + cos((PI * d) / half));
      const x = PI * fc * d;
      const sincVal = absD * fc < 1e-12 ? 1.0 : sin(x) / x;
      const coeff = sincVal * win * fc;
      acc += samples[k] * coeff;
      wSum += coeff;
    }

    const v = Math.abs(wSum) > 1e-12 ? acc / wSum : 0;
    out[i] = Number.isFinite(v) ? clamp(v, -1, 1) : 0;
  }

  return out;
}

/** Trim leading and trailing silence from a mono Float64 buffer with short click-free fades. */
export function trimSilenceMono(
  samples: Float64Array,
  thresholdLinear = 0.001,
  padSamples = 48,
): Float64Array {
  const n = samples.length;
  if (n === 0) return new Float64Array(0);
  const thr = Math.max(0, thresholdLinear);

  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    const a = samples[i] < 0 ? -samples[i] : samples[i];
    if (a >= thr) {
      first = i;
      break;
    }
  }
  if (first < 0) {
    return new Float64Array(1);
  }
  for (let i = n - 1; i >= first; i--) {
    const a = samples[i] < 0 ? -samples[i] : samples[i];
    if (a >= thr) {
      last = i;
      break;
    }
  }

  const start = Math.max(0, first - padSamples);
  const end = Math.min(n, last + 1 + padSamples);
  const out = samples.slice(start, end);
  const fadeLen = Math.min(32, Math.floor(out.length / 4));
  for (let i = 0; i < fadeLen; i++) {
    const g = (i + 1) / (fadeLen + 1);
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

/** Encode a mono Float64 buffer as a canonical RIFF/WAVE 24-bit signed little-endian mono WAV. */
export function encodeWav24Mono(samples: Float64Array, sampleRate: number = SAMPLE_RATE): Uint8Array {
  const frames = samples.length;
  const blockAlign = 3;
  const dataBytes = frames * blockAlign;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);

  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  dv.setUint32(4, 36 + dataBytes, true);
  out.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8); // "WAVEfmt "
  dv.setUint32(16, 16, true); // PCM fmt chunk size
  dv.setUint16(20, 1, true); // audioFormat = 1 (PCM)
  dv.setUint16(22, 1, true); // numChannels = 1 (mono)
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * blockAlign, true);
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, 24, true); // bitsPerSample = 24
  out.set([0x64, 0x61, 0x74, 0x61], 36); // data
  dv.setUint32(40, dataBytes, true);

  for (let i = 0; i < frames; i++) {
    const safe = Number.isFinite(samples[i]) ? clamp(samples[i], -1, 1) : 0;
    const q = clamp(Math.round(safe * PCM24_MAX), PCM24_MIN, PCM24_MAX);
    const u = q < 0 ? q + 0x1000000 : q;
    const off = 44 + i * 3;
    out[off] = u & 0xff;
    out[off + 1] = (u >>> 8) & 0xff;
    out[off + 2] = (u >>> 16) & 0xff;
  }

  return out;
}

/**
 * Ingest a 16/24-bit mono or stereo WAV buffer into canonical Sakugra 48 kHz / 24-bit mono WAV
 * with full admission validation, SHA-256 digest, exciter size gate, and Zero-AI manifest entry.
 */
export function ingestRecordingBuffer(
  wavBytes: Uint8Array,
  meta: AtelierIngestMeta,
): AtelierIngestResult {
  const empty = new Uint8Array(0);
  const admission = validateAdmission(meta);
  if (!admission.ok) {
    return {
      ok: false,
      errors: admission.errors,
      wav24Mono: empty,
      sha256: '',
      bytes: 0,
      durationMs: 0,
      manifestEntry: null,
    };
  }

  let decoded: ReturnType<typeof decodePcmWav>;
  try {
    decoded = decodePcmWav(wavBytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      errors: [`WAV decode failed: ${msg}`],
      wav24Mono: empty,
      sha256: '',
      bytes: 0,
      durationMs: 0,
      manifestEntry: null,
    };
  }

  if (decoded.length === 0) {
    return {
      ok: false,
      errors: ['WAV contains zero audio frames'],
      wav24Mono: empty,
      sha256: '',
      bytes: 0,
      durationMs: 0,
      manifestEntry: null,
    };
  }

  let mono48 = resampleMonoSinc(decoded.mono, decoded.sampleRate, SAMPLE_RATE);
  if (meta.trimSilence) {
    mono48 = trimSilenceMono(mono48, meta.trimThresholdLinear ?? 0.001);
  }

  const wav24Mono = encodeWav24Mono(mono48, SAMPLE_RATE);
  const bytes = wav24Mono.byteLength;
  const durationMs = Math.round((mono48.length * 1000) / SAMPLE_RATE);
  const sha256 = sha256Hex(wav24Mono);

  if (meta.isExciter && bytes > EXCITER_MAX_BYTES) {
    return {
      ok: false,
      errors: [
        `exciter WAV size ${bytes} bytes exceeds ${EXCITER_MAX_BYTES} byte (32 KB) vault exciter cap`,
      ],
      wav24Mono,
      sha256,
      bytes,
      durationMs,
      manifestEntry: null,
    };
  }

  const license = meta.license.trim() as AdmittedVaultLicense;
  const origin: 'human_recording' | 'cc0_recording' =
    license === 'CC0-1.0' ? 'cc0_recording' : 'human_recording';
  const category = (meta.category?.trim() || (meta.isExciter ? 'foley' : 'recordings')).toLowerCase();
  const idParts = meta.id.trim().split('.');
  const leafSlug = idParts[idParts.length - 1] || meta.id.trim();
  const vaultPath =
    meta.vaultPath?.trim() || `vault/audio/${category}/${leafSlug}_mono_48k24.wav`;

  const method =
    origin === 'cc0_recording'
      ? 'vetted CC0-1.0 recording; deterministic 16-tap windowed-sinc 48 kHz mono conversion and 24-bit PCM encoding only, no generative weights'
      : 'real human Atelier Sessions recording, studio-original take; deterministic 16-tap windowed-sinc 48 kHz mono conversion and 24-bit PCM encoding only, no generative weights';

  const rawTags = [
    'mono',
    '48k',
    '24bit',
    origin,
    ...(meta.isExciter ? ['exciter', 'transient'] : []),
    ...(meta.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0),
  ];
  const tags: string[] = [];
  const seenTags = new Set<string>();
  for (let i = 0; i < rawTags.length; i++) {
    if (!seenTags.has(rawTags[i])) {
      seenTags.add(rawTags[i]);
      tags.push(rawTags[i]);
    }
  }

  const sessionNotes: AtelierVaultManifestEntry['session_notes'] = {
    recorded_date: meta.recordedDate.trim(),
    mic: meta.mic.trim(),
    ...(meta.room && meta.room.trim().length > 0 ? { room: meta.room.trim() } : {}),
    ...(meta.notes && meta.notes.trim().length > 0 ? { notes: meta.notes.trim() } : {}),
  };

  const manifestEntry: AtelierVaultManifestEntry = {
    id: meta.id.trim(),
    domain: 'audio',
    category,
    path: vaultPath,
    origin,
    provides: meta.provides.map((p) => p.trim()),
    tags,
    license,
    zero_ai_attestation: {
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      method,
    },
    source: meta.source.trim(),
    session_notes: sessionNotes,
    summary:
      meta.summary?.trim() ||
      `Canonical 48 kHz / 24-bit mono ${origin === 'cc0_recording' ? 'CC0' : 'Atelier Sessions'} recording (${durationMs} ms).`,
    sha256,
    bytes,
    sample_rate: 48000,
    bits_per_sample: 24,
    channels: 1,
    duration_ms: durationMs,
  };

  return {
    ok: true,
    errors: [],
    wav24Mono,
    sha256,
    bytes,
    durationMs,
    manifestEntry,
  };
}

export interface AtelierCliArgs {
  readonly inPath: string;
  readonly outPath: string;
  readonly manifestOutPath?: string;
  readonly meta: AtelierIngestMeta;
}

/** Parse CLI flags for the Atelier Sessions ingest command. */
export function parseAtelierCliArgs(argv: readonly string[]): AtelierCliArgs {
  const kv = new Map<string, string>();
  const provides: string[] = [];
  let isExciter = false;
  let trimSilence = false;

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--exciter') {
      isExciter = true;
      continue;
    }
    if (tok === '--trim') {
      trimSilence = true;
      continue;
    }
    if (tok.startsWith('--') && i + 1 < argv.length) {
      const val = argv[i + 1];
      i++;
      if (tok === '--provides') {
        for (const part of val.split(',')) {
          const trimmed = part.trim();
          if (trimmed.length > 0) provides.push(trimmed);
        }
      } else {
        kv.set(tok, val);
      }
    }
  }

  return {
    inPath: kv.get('--in') ?? '',
    outPath: kv.get('--out') ?? '',
    manifestOutPath: kv.get('--manifest-out'),
    meta: {
      id: kv.get('--id') ?? '',
      license: kv.get('--license') ?? '',
      recordedDate: kv.get('--date') ?? '',
      mic: kv.get('--mic') ?? '',
      source: kv.get('--source') ?? '',
      provides,
      category: kv.get('--category'),
      summary: kv.get('--summary'),
      isExciter,
      trimSilence,
    },
  };
}

function runCli(argv: readonly string[]): number {
  const parsed = parseAtelierCliArgs(argv);
  if (!parsed.inPath || !parsed.outPath) {
    process.stderr.write(
      'Usage: atelierIngest --in <input.wav> --out <output.wav> --id <vault.id> --license <CC0-1.0|LicenseRef-Sakugra-Studio-Original> --mic <mic> --source <source> --date <YYYY-MM-DD> --provides <tag1,tag2> [--exciter] [--trim] [--manifest-out <file.json>]\n',
    );
    return 2;
  }

  const rawBuf = readFileSync(resolve(parsed.inPath));
  const wavBytes = new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength);
  const result = ingestRecordingBuffer(wavBytes, parsed.meta);
  if (!result.ok || !result.manifestEntry) {
    for (let i = 0; i < result.errors.length; i++) {
      process.stderr.write(`ERROR: ${result.errors[i]}\n`);
    }
    return 1;
  }

  const outAbs = resolve(parsed.outPath);
  mkdirSync(dirname(outAbs), { recursive: true });
  writeFileSync(outAbs, result.wav24Mono);

  const manifestJson = canonicalJson(result.manifestEntry);
  if (parsed.manifestOutPath) {
    const mAbs = resolve(parsed.manifestOutPath);
    mkdirSync(dirname(mAbs), { recursive: true });
    writeFileSync(mAbs, `${manifestJson}\n`, 'utf8');
  }

  process.stdout.write(`${manifestJson}\n`);
  return 0;
}

if (process.argv[1] && /atelierIngest\.[cm]?[jt]s$/.test(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = runCli(process.argv.slice(2));
}
