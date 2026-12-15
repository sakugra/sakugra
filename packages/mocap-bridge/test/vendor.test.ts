import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KNOWN_BUNDLE_ENDPOINTS, MANIFEST, VENDOR_DIR, VENDOR_SOURCES, buildManifest, checkVendor, endpointsIn, listVendorFiles, readManifest, unknownBundleEndpoints } from '../scripts/vendor-manifest.ts';
import { MEDIAPIPE_CSP } from '../src/index.ts';
import { MEDIAPIPE_TELEMETRY_URL } from '../src/mediapipeTelemetry.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');

describe('vendored MediaPipe', () => {
  it('every vendored file is on disk with the size and SHA-256 the manifest gives', () => {
    const manifest = readManifest();
    expect(manifest.schema).toBe(1);
    expect(manifest.package).toMatchObject({ name: '@mediapipe/tasks-vision', version: '1.2.3', licence: 'Apache-2.0' });
    expect(manifest.files.map((f) => f.path)).toEqual(Object.keys(VENDOR_SOURCES).sort());
    expect(checkVendor()).toEqual([]);
    // the manifest is exactly what the script writes from the files (nothing edited by hand)
    expect(buildManifest()).toEqual(manifest);
    expect(readFileSync(join(VENDOR_DIR, MANIFEST), 'utf8')).toBe(JSON.stringify(manifest, null, 2) + '\n');
  });

  it('every entry names its source, licence, size and hash; only the approved origins appear', () => {
    for (const f of readManifest().files) {
      expect(f.licence, f.path).toBe('Apache-2.0');
      expect(f.sha256, f.path).toMatch(/^[0-9a-f]{64}$/);
      expect(f.bytes, f.path).toBeGreaterThan(100000);
      expect(f.source.startsWith('https://storage.googleapis.com/mediapipe-models/') || f.source.startsWith('https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.2.3.tgz#package/'), f.source).toBe(true);
      expect(f.source.endsWith(f.path.split('/').pop()!), f.path).toBe(true);
    }
    // the three models and both wasm builds are there
    const paths = listVendorFiles();
    expect(paths.filter((p) => p.endsWith('.task'))).toEqual(['models/face_landmarker.task', 'models/hand_landmarker.task', 'models/pose_landmarker_full.task']);
    expect(paths.filter((p) => p.endsWith('.wasm'))).toEqual(['wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_module_internal.wasm']);
  });

  it('negative: a changed byte, a missing file and a stray file are each reported', () => {
    const tmp = join(repo, '.tools', 'tmp', 'vendor-check');
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(join(tmp, 'wasm'), { recursive: true });
    mkdirSync(join(tmp, 'models'), { recursive: true });
    // a small stand-in tree with its own manifest (copying 51 MB three times would be slow)
    const small = ['vision_bundle.mjs', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_module_internal.js'];
    for (const p of small) cpSync(join(VENDOR_DIR, p), join(tmp, p));
    const manifest = readManifest();
    const sub = { ...manifest, files: manifest.files.filter((f) => small.includes(f.path)) };
    const expectedMissing = Object.keys(VENDOR_SOURCES).filter((p) => !small.includes(p)).map((p) => `${p}: expected by the vendor script but not in the manifest`);
    expect(checkVendor(tmp, sub)).toEqual(expectedMissing);
    // one byte changed
    const target = join(tmp, 'vision_bundle.mjs');
    const bytes = readFileSync(target);
    bytes[1000] ^= 1;
    writeFileSync(target, bytes);
    const changed = checkVendor(tmp, sub).filter((p) => !expectedMissing.includes(p));
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/^vision_bundle\.mjs: sha256 [0-9a-f]{64}, manifest says [0-9a-f]{64}$/);
    // truncated: size and hash both differ
    writeFileSync(target, bytes.subarray(0, 5000));
    expect(checkVendor(tmp, sub).filter((p) => p.startsWith('vision_bundle.mjs'))).toHaveLength(2);
    // missing, and a file nobody listed
    rmSync(target);
    writeFileSync(join(tmp, 'wasm', 'extra.wasm'), new Uint8Array([0, 97, 115, 109]));
    const problems = checkVendor(tmp, sub).filter((p) => !expectedMissing.includes(p));
    expect(problems).toEqual(['vision_bundle.mjs: missing', 'wasm/extra.wasm: on disk but not in the manifest']);
    rmSync(tmp, { recursive: true, force: true });
  });

  it('the bundle names exactly one outside address, its usage logger, and the policy for the studio does not allow it', () => {
    // a finding, pinned: the vendored bundle is not silent (see NOTICE.md and scripts/offline-proof.ts)
    expect(endpointsIn(readFileSync(join(VENDOR_DIR, 'vision_bundle.mjs'), 'utf8'))).toEqual([MEDIAPIPE_TELEMETRY_URL]);
    expect(KNOWN_BUNDLE_ENDPOINTS).toEqual(['https://odml.pa.googleapis.com/v1/log']);
    expect(unknownBundleEndpoints()).toEqual([]);
    // the policy keeps connections on the page's own origin and names no other host anywhere
    const directives = Object.fromEntries(MEDIAPIPE_CSP.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...v]) => [name, v]));
    expect(directives['connect-src']).toEqual(["'self'"]);
    expect(directives['default-src']).toEqual(["'none'"]);
    expect(directives['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(endpointsIn(MEDIAPIPE_CSP)).toEqual([]);
    expect(MEDIAPIPE_CSP).not.toMatch(/\*|unsafe-inline|googleapis/);
  });

  it('negative: an address that was not there before is reported', () => {
    const tmp = join(repo, '.tools', 'tmp', 'vendor-endpoints');
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    const bundle = readFileSync(join(VENDOR_DIR, 'vision_bundle.mjs'), 'utf8');
    writeFileSync(join(tmp, 'vision_bundle.mjs'), bundle + '\nfetch("https://example.invalid/collect?x=1");new WebSocket("wss://example.invalid/s");\n');
    expect(unknownBundleEndpoints(tmp)).toEqual(['https://example.invalid/collect?x=1', 'wss://example.invalid/s']);
    expect(endpointsIn('no address here: http:/x, https//y, ftp://z')).toEqual([]);
    rmSync(tmp, { recursive: true, force: true });
  });

  it('git treats the models and wasm builds as binary and keeps vendored text byte for byte', () => {
    const attr = (path: string): string => execFileSync('git', ['check-attr', 'binary', 'text', '--', path], { cwd: repo, encoding: 'utf8' });
    expect(attr('packages/mocap-bridge/vendor/mediapipe/models/pose_landmarker_full.task')).toMatch(/binary: set/);
    expect(attr('packages/mocap-bridge/vendor/mediapipe/wasm/vision_wasm_internal.wasm')).toMatch(/binary: set/);
    expect(attr('packages/mocap-bridge/vendor/mediapipe/vision_bundle.mjs')).toMatch(/text: unset/);
    const own = readFileSync(join(here, '..', '.gitattributes'), 'utf8');
    expect(own).toMatch(/^\*\.task binary$/m);
    expect(own).toMatch(/^\*\.wasm binary$/m);
  });
});
