/**
 * The vendored MediaPipe files and their manifest.
 *
 *   node packages/mocap-bridge/scripts/vendor-manifest.ts --check    re-hash every file against VENDOR.json (exit 1 on any difference)
 *   node packages/mocap-bridge/scripts/vendor-manifest.ts --write    write VENDOR.json from the files on disk (after running vendor-mediapipe.sh)
 *
 * No network use. Where each file comes from is the table below; sizes and hashes are
 * measured from the files.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEDIAPIPE_TELEMETRY_URL } from '../src/mediapipeTelemetry.ts';

export const VENDOR_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'mediapipe');
export const MANIFEST = 'VENDOR.json';
/** Files in the vendor directory that are documentation, not vendored artefacts. */
export const OWN_FILES = [MANIFEST, 'NOTICE.md'];

const NPM = { name: '@mediapipe/tasks-vision', version: '1.2.3', tarball: 'https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.2.3.tgz' };
const MODELS = 'https://storage.googleapis.com/mediapipe-models';

/** Every vendored file: where it came from and under which licence. */
export const VENDOR_SOURCES: Record<string, { source: string; licence: string; via: string }> = {
  'vision_bundle.mjs': { source: `${NPM.tarball}#package/vision_bundle.mjs`, licence: 'Apache-2.0', via: `pnpm add ${NPM.name}@${NPM.version}` },
  'wasm/vision_wasm_internal.js': { source: `${NPM.tarball}#package/wasm/vision_wasm_internal.js`, licence: 'Apache-2.0', via: `pnpm add ${NPM.name}@${NPM.version}` },
  'wasm/vision_wasm_internal.wasm': { source: `${NPM.tarball}#package/wasm/vision_wasm_internal.wasm`, licence: 'Apache-2.0', via: `pnpm add ${NPM.name}@${NPM.version}` },
  'wasm/vision_wasm_module_internal.js': { source: `${NPM.tarball}#package/wasm/vision_wasm_module_internal.js`, licence: 'Apache-2.0', via: `pnpm add ${NPM.name}@${NPM.version}` },
  'wasm/vision_wasm_module_internal.wasm': { source: `${NPM.tarball}#package/wasm/vision_wasm_module_internal.wasm`, licence: 'Apache-2.0', via: `pnpm add ${NPM.name}@${NPM.version}` },
  'models/pose_landmarker_full.task': { source: `${MODELS}/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task`, licence: 'Apache-2.0', via: 'curl' },
  'models/hand_landmarker.task': { source: `${MODELS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`, licence: 'Apache-2.0', via: 'curl' },
  'models/face_landmarker.task': { source: `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`, licence: 'Apache-2.0', via: 'curl' },
};

export interface VendorEntry {
  path: string;
  source: string;
  licence: string;
  via: string;
  bytes: number;
  sha256: string;
}

export interface VendorManifest {
  schema: 1;
  note: string;
  package: { name: string; version: string; licence: string; integrity: string };
  files: VendorEntry[];
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Every file under the vendor directory except this package's own documents, as posix paths, sorted. */
export function listVendorFiles(dir: string = VENDOR_DIR): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(join(dir, r)).isDirectory()) walk(r);
      else if (!OWN_FILES.includes(r)) out.push(r);
    }
  };
  if (existsSync(dir)) walk('');
  return out.sort();
}

export function buildManifest(dir: string = VENDOR_DIR): VendorManifest {
  const files = Object.keys(VENDOR_SOURCES).sort().map((path): VendorEntry => {
    const bytes = readFileSync(join(dir, path));
    return { path, ...VENDOR_SOURCES[path], bytes: bytes.length, sha256: sha256(bytes) };
  });
  return {
    schema: 1,
    note: 'Vendored for local, offline use. Written by scripts/vendor-manifest.ts --write; checked by --check and by test/vendor.test.ts.',
    package: { name: NPM.name, version: NPM.version, licence: 'Apache-2.0', integrity: 'sha512-sxJyfhbN+EamexhaaCmUlw7v8vWWMum7VDsORe6d4c8Dk/xlI4qiIgoSw9cE9hpvYhVRRVLIA8y605FbqWkNeQ==' },
    files,
  };
}

export function readManifest(dir: string = VENDOR_DIR): VendorManifest {
  return JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')) as VendorManifest;
}

/** Every difference between the manifest and the files on disk (empty = all good). */
export function checkVendor(dir: string = VENDOR_DIR, manifest: VendorManifest = readManifest(dir)): string[] {
  const problems: string[] = [];
  const listed = new Set(manifest.files.map((f) => f.path));
  for (const f of manifest.files) {
    const p = join(dir, f.path);
    if (!existsSync(p)) {
      problems.push(`${f.path}: missing`);
      continue;
    }
    const bytes = readFileSync(p);
    if (bytes.length !== f.bytes) problems.push(`${f.path}: ${bytes.length} bytes, manifest says ${f.bytes}`);
    const h = sha256(bytes);
    if (h !== f.sha256) problems.push(`${f.path}: sha256 ${h}, manifest says ${f.sha256}`);
    if (!f.source.startsWith('https://') || !f.licence) problems.push(`${f.path}: the manifest entry needs an https source and a licence`);
  }
  for (const path of listVendorFiles(dir)) if (!listed.has(path)) problems.push(`${path}: on disk but not in the manifest`);
  for (const path of Object.keys(VENDOR_SOURCES)) if (!listed.has(path)) problems.push(`${path}: expected by the vendor script but not in the manifest`);
  return problems;
}

/** Every absolute http(s)/ws(s) address written in a piece of source text, sorted, once each. */
export function endpointsIn(text: string): string[] {
  return [...new Set(text.match(/\b(?:https?|wss?):\/\/[A-Za-z0-9._~:/?#@!$&*+,;=%-]+/g) ?? [])].sort();
}

/** The addresses the vendored bundle is known to contain: its usage logger and nothing else. */
export const KNOWN_BUNDLE_ENDPOINTS = [MEDIAPIPE_TELEMETRY_URL];

/**
 * Addresses in the vendored JavaScript bundle that nobody has looked at yet (empty = none).
 * The bundle is the only vendored file that decides where requests go; the two Emscripten
 * loaders only mention addresses in comments and error texts.
 */
export function unknownBundleEndpoints(dir: string = VENDOR_DIR): string[] {
  return endpointsIn(readFileSync(join(dir, 'vision_bundle.mjs'), 'utf8')).filter((u) => !KNOWN_BUNDLE_ENDPOINTS.includes(u));
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const mode = process.argv[2];
  if (mode === '--write') {
    const m = buildManifest();
    writeFileSync(join(VENDOR_DIR, MANIFEST), JSON.stringify(m, null, 2) + '\n');
    console.log(`wrote ${MANIFEST}: ${m.files.length} files, ${m.files.reduce((s, f) => s + f.bytes, 0)} bytes`);
  } else if (mode === '--check') {
    const problems = [...checkVendor(), ...unknownBundleEndpoints().map((u) => `vision_bundle.mjs: names an address nobody has reviewed: ${u}`)];
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    console.log(`vendor ok: ${readManifest().files.length} files match ${MANIFEST}`);
  } else {
    console.error('usage: vendor-manifest.ts --check | --write');
    process.exit(2);
  }
}
