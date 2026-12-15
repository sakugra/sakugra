/**
 * Zero-dependency dual-backend DSP kernel loader (`wasmKernel.ts`).
 *
 * Callers hand in raw `.wasm` bytes (fetched, bundled, or read from disk by a host-side helper)
 * so this module stays browser-safe and never touches a filesystem. Supplied bytes must match
 * the SHA-256 recorded in `wasm-manifest.json` (written by `tools/build-dsp-wasm.sh`) before
 * they are compiled with the built-in synchronous `WebAssembly.Module` / `WebAssembly.Instance`.
 * Without bytes, the bit-exact IEEE-754 Float64 TypeScript parity kernel runs instead.
 */
import { acos, asin, atan, atan2, cos, exp, log, pow, sha256Hex, sin, tan } from '@sakugra/contracts';
import { detTanh } from '../fx/adaa.ts';

export const DSP_WASM_MANIFEST_SCHEMA = 'sakugra.dspwasm/1';

export interface DspWasmManifestEntry {
  readonly name: string;
  readonly file: string;
  readonly sha256: string;
  readonly bytes?: number;
}

export interface DspWasmManifest {
  readonly schema: typeof DSP_WASM_MANIFEST_SCHEMA;
  readonly faust?: string;
  readonly kernels: readonly DspWasmManifestEntry[];
}

export type DspKernelBackend = 'wasm' | 'ts';

export interface DspKernel<F> {
  readonly name: string;
  readonly backend: DspKernelBackend;
  /** Verified SHA-256 of the running `.wasm`, `null` for the TS fallback. */
  readonly sha256: string | null;
  readonly run: F;
  readonly instance: WebAssembly.Instance | null;
}

export interface LoadDspKernelOptions<F> {
  /** Manifest holding the expected digest for `name` (required unless `expectedSha256` is given). */
  readonly manifest?: DspWasmManifest;
  /** Explicit expected digest (overrides the manifest lookup). */
  readonly expectedSha256?: string;
  /** Adapt the verified instance's exports into the kernel signature `F` (required with bytes). */
  readonly bind?: (instance: WebAssembly.Instance) => F;
  /** Extra imports merged over `detMathWasmImports()`. */
  readonly imports?: WebAssembly.Imports;
}

const LN10 = 2.302585092994046;

/**
 * `env` math imports backed by `detMath` so a Faust `wasm-i` module calls the same deterministic
 * transcendentals as the TS kernels (both `_name` and `_namef` spellings are provided).
 */
export function detMathWasmImports(): WebAssembly.Imports {
  const fns: Record<string, (...a: number[]) => number> = {
    acos,
    asin,
    atan,
    atan2,
    cos,
    exp,
    log,
    pow,
    sin,
    tan,
    tanh: detTanh,
    log10: (x: number) => log(x) / LN10,
    sqrt: Math.sqrt,
    fabs: Math.abs,
    abs: Math.abs,
    floor: Math.floor,
    ceil: Math.ceil,
    round: Math.round,
    rint: Math.round,
    fmod: (a: number, b: number) => a % b,
    remainder: (a: number, b: number) => a - b * Math.round(a / b),
    fmin: Math.min,
    fmax: Math.max,
  };
  const env: Record<string, (...a: number[]) => number> = {};
  for (const k of Object.keys(fns)) {
    env[`_${k}`] = fns[k];
    env[`_${k}f`] = fns[k];
  }
  return { env };
}

/** Look up the manifest digest for `name`, throwing when absent. */
export function expectedWasmSha256(name: string, manifest: DspWasmManifest): string {
  if (manifest.schema !== DSP_WASM_MANIFEST_SCHEMA) {
    throw new Error(`wasmKernel: unsupported manifest schema ${String(manifest.schema)}`);
  }
  const hit = manifest.kernels.find((k) => k.name === name);
  if (!hit) throw new Error(`wasmKernel: no manifest entry for kernel "${name}"`);
  return hit.sha256.toLowerCase();
}

/** Verify `.wasm` bytes against an expected SHA-256; returns the digest or throws on mismatch. */
export function verifyWasmBytes(name: string, bytes: Uint8Array, expectedSha256: string): string {
  const actual = sha256Hex(bytes);
  if (actual !== expectedSha256.toLowerCase()) {
    throw new Error(`wasmKernel: SHA-256 mismatch for "${name}" (expected ${expectedSha256}, got ${actual})`);
  }
  return actual;
}

/**
 * Load a DSP kernel. With `wasmBytes` the module is SHA-256 verified, instantiated synchronously,
 * and bound via `opts.bind`; any verification failure throws (unverified code never runs).
 * Without bytes the TypeScript parity kernel `tsFallback` is returned.
 */
export function loadDspKernel<F>(
  name: string,
  tsFallback: F,
  wasmBytes?: Uint8Array,
  opts: LoadDspKernelOptions<F> = {},
): DspKernel<F> {
  if (wasmBytes === undefined || wasmBytes.length === 0) {
    return { name, backend: 'ts', sha256: null, run: tsFallback, instance: null };
  }
  let expected = opts.expectedSha256;
  if (expected === undefined) {
    if (opts.manifest === undefined) throw new Error(`wasmKernel: "${name}" bytes supplied without a manifest or expectedSha256`);
    expected = expectedWasmSha256(name, opts.manifest);
  }
  if (opts.bind === undefined) throw new Error(`wasmKernel: "${name}" bytes supplied without a bind() adapter`);
  const sha256 = verifyWasmBytes(name, wasmBytes, expected);
  const module = new WebAssembly.Module(wasmBytes as Uint8Array<ArrayBuffer>);
  const base = detMathWasmImports();
  const imports: WebAssembly.Imports = { ...base, ...(opts.imports ?? {}) };
  if (opts.imports?.env !== undefined) imports.env = { ...base.env, ...opts.imports.env };
  const instance = new WebAssembly.Instance(module, imports);
  return { name, backend: 'wasm', sha256, run: opts.bind(instance), instance };
}
