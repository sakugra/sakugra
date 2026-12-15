/**
 * Deterministic SFZ-Subset Compiler with +-300 Cents Anti-Impersonation Gate (`sfzCompiler.ts`).
 *
 * Parses `<control>`, `<global>`, `<group>`, and `<region>` opcodes from standard SFZ files
 * into a canonical, content-hashed JSON manifest (`sakugra.sfz-manifest/1`).
 *
 * Hard laws enforced at compile time:
 *  - Strict `+-300 cents` pitch-shift ceiling per region (prevents sample impersonation)
 *  - Admits ONLY `CC0-1.0` or `LicenseRef-Sakugra-Studio-Original`
 *  - Rejects banned sample libraries, commercial maker names, and third-party trademarks
 */
import { canonicalJson, sha256Hex, utf8 } from '@sakugra/contracts';
import {
  isAdmittedVaultLicense,
  scanProvenanceTextForBans,
  type AdmittedVaultLicense,
} from './atelierIngest.ts';

export const SFZ_MAX_PITCH_SHIFT_CENTS = 300;

export type SfzLoopMode = 'no_loop' | 'one_shot' | 'loop_continuous' | 'loop_sustain';

export interface CompileSfzOptions {
  readonly instrumentId: string;
  readonly license: AdmittedVaultLicense;
  readonly source: string;
  readonly blobHashes?: Readonly<Record<string, string>>;
}

export interface CompiledSfzRegion {
  readonly sample: string;
  readonly blobSha256?: string;
  readonly lokey: number;
  readonly hikey: number;
  readonly pitch_keycenter: number;
  readonly lovel: number;
  readonly hivel: number;
  readonly tune: number;
  readonly volume: number;
  readonly pan: number;
  readonly ampeg_attack: number;
  readonly ampeg_decay: number;
  readonly ampeg_sustain: number;
  readonly ampeg_release: number;
  readonly loop_mode: SfzLoopMode;
  readonly loop_start?: number;
  readonly loop_end?: number;
  readonly offset: number;
  readonly end?: number;
}

export interface CompiledSfzManifest {
  readonly schema: 'sakugra.sfz-manifest/1';
  readonly instrumentId: string;
  readonly license: AdmittedVaultLicense;
  readonly source: string;
  readonly maxPitchShiftCents: 300;
  readonly zero_ai_attestation: {
    readonly ai_generated_pixels: 0;
    readonly ai_generated_samples: 0;
    readonly method: string;
  };
  readonly regions: readonly CompiledSfzRegion[];
  readonly manifestSha256: string;
  readonly canonicalJson: string;
}

const KNOWN_OPCODES = new Set<string>([
  'default_path',
  'sample',
  'key',
  'lokey',
  'hikey',
  'pitch_keycenter',
  'lovel',
  'hivel',
  'tune',
  'volume',
  'pan',
  'ampeg_attack',
  'ampeg_decay',
  'ampeg_sustain',
  'ampeg_release',
  'loop_mode',
  'loop_start',
  'loop_end',
  'offset',
  'end',
]);

const VALID_LOOP_MODES = new Set<SfzLoopMode>([
  'no_loop',
  'one_shot',
  'loop_continuous',
  'loop_sustain',
]);

const NOTE_BASE_SEMI: Readonly<Record<string, number>> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

const NOTE_NAME_RE = /^([a-gA-G])([#bB]?)(-?\d+)$/;

/** Parse an SFZ MIDI key token (`0..127` or note name such as `c4` = 60, `f#3` = 54, `bb2` = 46). */
export function parseSfzKey(raw: string): number {
  const s = raw.trim();
  if (/^-?\d+$/.test(s)) {
    const n = Number(s);
    if (!Number.isInteger(n) || n < 0 || n > 127) {
      throw new Error(`invalid MIDI key "${raw}" (must be 0..127)`);
    }
    return n;
  }
  const m = NOTE_NAME_RE.exec(s);
  if (!m) {
    throw new Error(`unrecognized SFZ MIDI key "${raw}"`);
  }
  const base = NOTE_BASE_SEMI[m[1].toLowerCase()];
  const acc = m[2] === '#' ? 1 : m[2].toLowerCase() === 'b' ? -1 : 0;
  const octave = Number(m[3]);
  const midi = (octave + 1) * 12 + base + acc;
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new Error(`SFZ MIDI key "${raw}" resolved out of range (${midi})`);
  }
  return midi;
}

function parseNumber(raw: string, label: string): number {
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) {
    throw new Error(`invalid numeric value "${raw}" for ${label}`);
  }
  return n;
}

function parseIntNonNeg(raw: string, label: string): number {
  const n = parseNumber(raw, label);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`invalid non-negative integer "${raw}" for ${label}`);
  }
  return n;
}

function normalizeSamplePath(defaultPath: string, sample: string): string {
  const cleanSample = sample.trim().replace(/\\/g, '/');
  if (!defaultPath) return cleanSample;
  const cleanDefault = defaultPath.trim().replace(/\\/g, '/');
  if (cleanSample.startsWith('/') || cleanSample.startsWith(cleanDefault)) {
    return cleanSample;
  }
  const sep = cleanDefault.endsWith('/') ? '' : '/';
  return `${cleanDefault}${sep}${cleanSample}`;
}

/**
 * Tokenize opcodes from a single SFZ section body while preserving spaces inside `sample=` and
 * `default_path=` values until the next known `opcode=` token or end of line.
 */
function parseSectionOpcodes(body: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = body.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trim();
    if (line.length === 0) continue;

    // Locate every `name=` token on this line where `name` is a valid opcode identifier.
    const matches: { readonly key: string; readonly keyStart: number; readonly valStart: number }[] = [];
    const re = /(?:^|\s)([a-zA-Z_][a-zA-Z0-9_]*)=/g;
    let m: RegExpExecArray | null = re.exec(line);
    while (m !== null) {
      const key = m[1].toLowerCase();
      const eqOffset = m.index + m[0].length;
      const keyStart = eqOffset - key.length - 1;
      if (KNOWN_OPCODES.has(key) || matches.length === 0) {
        matches.push({ key, keyStart, valStart: eqOffset });
      } else {
        // Unknown opcode token: still split so prior values don't swallow unknown opcodes.
        matches.push({ key, keyStart, valStart: eqOffset });
      }
      m = re.exec(line);
    }

    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const nextStart = i + 1 < matches.length ? matches[i + 1].keyStart : line.length;
      const rawVal = line.slice(cur.valStart, nextStart).trim();
      if (KNOWN_OPCODES.has(cur.key)) {
        map.set(cur.key, rawVal);
      }
    }
  }
  return map;
}

function stripSfzComments(sfzText: string): string {
  return sfzText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => {
      const idx = line.indexOf('//');
      return idx >= 0 ? line.slice(0, idx) : line;
    })
    .join('\n');
}

function compareRegions(a: CompiledSfzRegion, b: CompiledSfzRegion): number {
  if (a.lokey !== b.lokey) return a.lokey - b.lokey;
  if (a.hikey !== b.hikey) return a.hikey - b.hikey;
  if (a.lovel !== b.lovel) return a.lovel - b.lovel;
  if (a.hivel !== b.hivel) return a.hivel - b.hivel;
  if (a.pitch_keycenter !== b.pitch_keycenter) return a.pitch_keycenter - b.pitch_keycenter;
  return a.sample < b.sample ? -1 : a.sample > b.sample ? 1 : 0;
}

/**
 * Compile an SFZ-subset instrument definition into a canonical deterministic manifest.
 *
 * Throws on any admission, license, trademark, syntax, or `+-300 cents` anti-impersonation violation.
 */
export function compileSfzSubset(sfzText: string, opts: CompileSfzOptions): CompiledSfzManifest {
  const errors: string[] = [];

  if (!opts || typeof opts !== 'object') {
    throw new Error('compileSfzSubset: options are required');
  }

  const instrumentId = typeof opts.instrumentId === 'string' ? opts.instrumentId.trim() : '';
  if (instrumentId.length === 0) {
    errors.push('instrumentId must be a non-empty string');
  } else {
    errors.push(...scanProvenanceTextForBans(instrumentId, 'instrumentId'));
  }

  const rawLicense = typeof opts.license === 'string' ? opts.license.trim() : '';
  if (!isAdmittedVaultLicense(rawLicense)) {
    errors.push(
      `rejected license "${rawLicense}": only "CC0-1.0" or "LicenseRef-Sakugra-Studio-Original" are admitted`,
    );
    errors.push(...scanProvenanceTextForBans(rawLicense, 'license'));
  }

  const source = typeof opts.source === 'string' ? opts.source.trim() : '';
  if (source.length < 3) {
    errors.push('source must be a descriptive non-empty string');
  } else {
    errors.push(...scanProvenanceTextForBans(source, 'source'));
  }

  const cleaned = stripSfzComments(sfzText);
  const headerRe = /<([a-zA-Z_][a-zA-Z0-9_]*)>/g;
  const sections: { readonly tag: string; readonly body: string }[] = [];
  let match: RegExpExecArray | null = headerRe.exec(cleaned);
  let lastTag: string | null = null;
  let lastBodyStart = 0;

  while (match !== null) {
    if (lastTag !== null) {
      sections.push({ tag: lastTag, body: cleaned.slice(lastBodyStart, match.index) });
    }
    lastTag = match[1].toLowerCase();
    lastBodyStart = match.index + match[0].length;
    match = headerRe.exec(cleaned);
  }
  if (lastTag !== null) {
    sections.push({ tag: lastTag, body: cleaned.slice(lastBodyStart) });
  }

  let defaultPath = '';
  const globalOps = new Map<string, string>();
  let groupOps = new Map<string, string>();
  const compiledRegions: CompiledSfzRegion[] = [];

  for (let s = 0; s < sections.length; s++) {
    const sec = sections[s];
    const ops = parseSectionOpcodes(sec.body);

    if (sec.tag === 'control') {
      const dp = ops.get('default_path');
      if (dp !== undefined) defaultPath = dp;
      continue;
    }
    if (sec.tag === 'global') {
      for (const [k, v] of ops) globalOps.set(k, v);
      continue;
    }
    if (sec.tag === 'group') {
      groupOps = new Map<string, string>(ops);
      continue;
    }
    if (sec.tag !== 'region') {
      continue;
    }

    const merged = new Map<string, string>();
    for (const [k, v] of globalOps) merged.set(k, v);
    for (const [k, v] of groupOps) merged.set(k, v);
    for (const [k, v] of ops) merged.set(k, v);

    const regionIdx = compiledRegions.length;
    const rawSample = merged.get('sample');
    if (!rawSample || rawSample.trim().length === 0) {
      errors.push(`region[${regionIdx}]: missing required opcode "sample"`);
      continue;
    }

    const sample = normalizeSamplePath(defaultPath, rawSample);
    errors.push(...scanProvenanceTextForBans(sample, `region[${regionIdx}].sample`));

    try {
      const keyVal = merged.has('key') ? parseSfzKey(merged.get('key')!) : null;
      const lokey = merged.has('lokey')
        ? parseSfzKey(merged.get('lokey')!)
        : keyVal !== null
          ? keyVal
          : 0;
      const hikey = merged.has('hikey')
        ? parseSfzKey(merged.get('hikey')!)
        : keyVal !== null
          ? keyVal
          : 127;
      const pitchKeycenter = merged.has('pitch_keycenter')
        ? parseSfzKey(merged.get('pitch_keycenter')!)
        : keyVal !== null
          ? keyVal
          : 60;

      if (lokey > hikey) {
        errors.push(`region[${regionIdx}] ("${sample}"): lokey (${lokey}) > hikey (${hikey})`);
        continue;
      }

      const lovel = merged.has('lovel') ? parseIntNonNeg(merged.get('lovel')!, 'lovel') : 0;
      const hivel = merged.has('hivel') ? parseIntNonNeg(merged.get('hivel')!, 'hivel') : 127;
      if (lovel > 127 || hivel > 127 || lovel > hivel) {
        errors.push(`region[${regionIdx}] ("${sample}"): invalid velocity range ${lovel}..${hivel}`);
        continue;
      }

      const tune = merged.has('tune') ? parseNumber(merged.get('tune')!, 'tune') : 0;
      const volume = merged.has('volume') ? parseNumber(merged.get('volume')!, 'volume') : 0;
      const pan = merged.has('pan') ? parseNumber(merged.get('pan')!, 'pan') : 0;
      if (pan < -100 || pan > 100) {
        errors.push(`region[${regionIdx}] ("${sample}"): pan ${pan} out of [-100, 100]`);
        continue;
      }

      // Hard anti-impersonation pitch-shift ceiling: strict +-300 cents max shift.
      const maxUpCents = (hikey - pitchKeycenter) * 100 + tune;
      const maxDownCents = (pitchKeycenter - lokey) * 100 - tune;
      if (
        maxUpCents > SFZ_MAX_PITCH_SHIFT_CENTS ||
        maxDownCents > SFZ_MAX_PITCH_SHIFT_CENTS ||
        maxUpCents < -SFZ_MAX_PITCH_SHIFT_CENTS ||
        maxDownCents < -SFZ_MAX_PITCH_SHIFT_CENTS
      ) {
        errors.push(
          `region[${regionIdx}] ("${sample}"): anti-impersonation violation: pitch shift exceeds +-${SFZ_MAX_PITCH_SHIFT_CENTS} cents (up=${maxUpCents}c, down=${maxDownCents}c; lokey=${lokey}, hikey=${hikey}, pitch_keycenter=${pitchKeycenter}, tune=${tune})`,
        );
        continue;
      }

      const ampegAttack = merged.has('ampeg_attack')
        ? Math.max(0, parseNumber(merged.get('ampeg_attack')!, 'ampeg_attack'))
        : 0.002;
      const ampegDecay = merged.has('ampeg_decay')
        ? Math.max(0, parseNumber(merged.get('ampeg_decay')!, 'ampeg_decay'))
        : 0;
      const ampegSustain = merged.has('ampeg_sustain')
        ? parseNumber(merged.get('ampeg_sustain')!, 'ampeg_sustain')
        : 100;
      if (ampegSustain < 0 || ampegSustain > 100) {
        errors.push(`region[${regionIdx}] ("${sample}"): ampeg_sustain ${ampegSustain} out of [0, 100]`);
        continue;
      }
      const ampegRelease = merged.has('ampeg_release')
        ? Math.max(0, parseNumber(merged.get('ampeg_release')!, 'ampeg_release'))
        : 0.15;

      const rawLoopMode = (merged.get('loop_mode') ?? 'no_loop').trim().toLowerCase() as SfzLoopMode;
      if (!VALID_LOOP_MODES.has(rawLoopMode)) {
        errors.push(`region[${regionIdx}] ("${sample}"): unsupported loop_mode "${rawLoopMode}"`);
        continue;
      }

      const offset = merged.has('offset') ? parseIntNonNeg(merged.get('offset')!, 'offset') : 0;
      const end = merged.has('end') ? parseIntNonNeg(merged.get('end')!, 'end') : undefined;
      if (end !== undefined && end <= offset) {
        errors.push(`region[${regionIdx}] ("${sample}"): end (${end}) must be > offset (${offset})`);
        continue;
      }

      const loopStart = merged.has('loop_start')
        ? parseIntNonNeg(merged.get('loop_start')!, 'loop_start')
        : undefined;
      const loopEnd = merged.has('loop_end')
        ? parseIntNonNeg(merged.get('loop_end')!, 'loop_end')
        : undefined;
      if (loopStart !== undefined && loopEnd !== undefined && loopEnd <= loopStart) {
        errors.push(
          `region[${regionIdx}] ("${sample}"): loop_end (${loopEnd}) must be > loop_start (${loopStart})`,
        );
        continue;
      }

      const blobSha256 = opts.blobHashes?.[sample] ?? opts.blobHashes?.[rawSample.trim()];

      compiledRegions.push({
        sample,
        ...(blobSha256 !== undefined ? { blobSha256 } : {}),
        lokey,
        hikey,
        pitch_keycenter: pitchKeycenter,
        lovel,
        hivel,
        tune,
        volume,
        pan,
        ampeg_attack: ampegAttack,
        ampeg_decay: ampegDecay,
        ampeg_sustain: ampegSustain,
        ampeg_release: ampegRelease,
        loop_mode: rawLoopMode,
        ...(loopStart !== undefined ? { loop_start: loopStart } : {}),
        ...(loopEnd !== undefined ? { loop_end: loopEnd } : {}),
        offset,
        ...(end !== undefined ? { end } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`region[${regionIdx}] ("${sample}"): ${msg}`);
    }
  }

  if (compiledRegions.length === 0 && errors.length === 0) {
    errors.push('SFZ document contains no valid <region> definitions');
  }

  if (errors.length > 0) {
    throw new Error(`compileSfzSubset rejected "${instrumentId || 'unknown'}": ${errors.join('; ')}`);
  }

  compiledRegions.sort(compareRegions);

  const license = rawLicense as AdmittedVaultLicense;
  const manifestBody = {
    schema: 'sakugra.sfz-manifest/1' as const,
    instrumentId,
    license,
    source,
    maxPitchShiftCents: 300 as const,
    zero_ai_attestation: {
      ai_generated_pixels: 0 as const,
      ai_generated_samples: 0 as const,
      method:
        license === 'CC0-1.0'
          ? 'compiled SFZ-subset manifest referencing vetted CC0-1.0 multisamples with strict +-300 cents anti-impersonation enforcement'
          : 'compiled SFZ-subset manifest referencing first-party studio-original recordings with strict +-300 cents anti-impersonation enforcement',
    },
    regions: compiledRegions,
  };

  const canonical = canonicalJson(manifestBody);
  const manifestSha256 = sha256Hex(utf8(canonical));

  return {
    ...manifestBody,
    manifestSha256,
    canonicalJson: canonical,
  };
}
