/**
 * Proof that the vendored MediaPipe bundle loads and runs with no network:
 *
 *   node packages/mocap-bridge/scripts/offline-proof.ts
 *
 * Serves vendor/mediapipe and one small page on 127.0.0.1 (a port the OS picks), opens it
 * in the Edge that is already installed (headless, profile under .tools/tmp, nothing is
 * downloaded), refuses every request that does not go to that loopback server, creates the
 * Pose, Hand and Face landmarkers on the CPU delegate, feeds them one synthetic frame and
 * checks that what comes back maps to a valid `.landmarks.json` frame.
 *
 * It proves loading and running. It does not prove detection quality: the frame is a
 * drawing, not a person, so the tasks are free to find nothing in it.
 *
 * FINDING this script exists to keep visible: the bundle is not silent. Every task builds a
 * usage logger that POSTs to https://odml.pa.googleapis.com/v1/log when the task is closed
 * (and once a minute while it lives). Here those requests are aborted before they leave the
 * browser and are listed under `external_requests_attempted`.
 *
 *   --csp      serve the page with a Content-Security-Policy whose connect-src is 'self'
 *              (what the studio should do); the browser then refuses those requests itself
 *              and they show up under `csp_violations` instead
 *   --strict   exit 1 when any request to another host was attempted at all
 *
 * Exit 0 means: loaded and ran with every non-loopback request refused, and the results map
 * to a valid landmark track. Without --strict it does NOT mean the bundle asked for nothing.
 *
 * playwright-core is taken from the gate tool's install (tools/sakugra-gate); this
 * package does not depend on it.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isolatedToolEnv, resolveBrowserLaunch } from '@sakugra/contracts/node-host';
import { MEDIAPIPE_CSP, mediapipeResultToFrame, mediapipeTrack, validateLandmarks, type MediapipeResults } from '../src/index.ts';
import { VENDOR_DIR, checkVendor } from './vendor-manifest.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const TOOLS = join(REPO, '.tools');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.task': 'application/octet-stream' };

const PAGE = `<!doctype html>
<meta charset="utf-8">
<title>mocap-bridge offline proof</title>
<canvas id="c" width="640" height="480"></canvas>
<script type="module" src="/proof.js"></script>
`;

/** What the studio should send with the page (and with the worker script) that hosts the tasks. */
const CSP = MEDIAPIPE_CSP;

const PROOF_JS = `
const out = { done: false, ok: false, steps: [], error: null, csp_violations: [] };
window.__proof = out;
document.addEventListener('securitypolicyviolation', (e) => out.csp_violations.push({ blocked: e.blockedURI, directive: e.effectiveDirective }));
try {
  const vision = await import('/vision_bundle.mjs');
  out.steps.push('bundle imported');
  const fileset = await vision.FilesetResolver.forVisionTasks('/wasm');
  out.fileset = fileset;
  // a synthetic frame: a plain wall and a drawn figure (no photograph is available offline)
  const c = document.getElementById('c');
  const g = c.getContext('2d');
  g.fillStyle = '#9aa7b0'; g.fillRect(0, 0, 640, 480);
  g.fillStyle = '#c99a7a'; g.beginPath(); g.arc(320, 110, 38, 0, 6.283); g.fill();
  g.strokeStyle = '#30343c'; g.lineWidth = 26; g.lineCap = 'round';
  for (const [x0, y0, x1, y1] of [[320, 150, 320, 290], [320, 170, 250, 250], [320, 170, 390, 250], [320, 290, 285, 430], [320, 290, 355, 430]]) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
  const base = (model) => ({ baseOptions: { modelAssetPath: '/models/' + model, delegate: 'CPU' }, runningMode: 'VIDEO' });
  const pose = await vision.PoseLandmarker.createFromOptions(fileset, { ...base('pose_landmarker_full.task'), numPoses: 1 });
  out.steps.push('pose landmarker created');
  const hands = await vision.HandLandmarker.createFromOptions(fileset, { ...base('hand_landmarker.task'), numHands: 2 });
  out.steps.push('hand landmarker created');
  const face = await vision.FaceLandmarker.createFromOptions(fileset, { ...base('face_landmarker.task'), numFaces: 1, outputFaceBlendshapes: true });
  out.steps.push('face landmarker created');
  const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (ArrayBuffer.isView(x) ? undefined : x)));
  const t0 = performance.now();
  const frames = [];
  for (const t of [0, 33.333, 66.667]) frames.push({ t, pose: plain(pose.detectForVideo(c, t)), hands: plain(hands.detectForVideo(c, t)), face: plain(face.detectForVideo(c, t)) });
  out.detect_ms = performance.now() - t0;
  out.frames = frames;
  out.steps.push('three frames through all three tasks');
  pose.close(); hands.close(); face.close();
  out.steps.push('tasks closed');
  // closing a task flushes its usage logger: give those requests time to be made
  await new Promise((r) => setTimeout(r, 1500));
  out.ok = true;
} catch (e) {
  out.error = String((e && e.stack) || e);
}
out.done = true;
`;

interface Proof {
  done: boolean;
  ok: boolean;
  steps: string[];
  error: string | null;
  fileset?: Record<string, string>;
  detect_ms?: number;
  frames?: ({ t: number } & MediapipeResults)[];
  csp_violations?: { blocked: string; directive: string }[];
}

interface Attempt {
  url: string;
  method: string;
  content_type: string | null;
  body_bytes: number;
  sends_api_key_header: boolean;
}

async function main(): Promise<number> {
  const withCsp = process.argv.includes('--csp');
  const strict = process.argv.includes('--strict');
  const vendorProblems = checkVendor();
  if (vendorProblems.length) {
    console.error(`vendored files do not match VENDOR.json:\n${vendorProblems.join('\n')}`);
    return 1;
  }
  const served: Record<string, number> = {};
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store', ...(withCsp ? { 'content-security-policy': CSP } : {}) }).end(PAGE);
      return;
    }
    if (req.method === 'GET' && path === '/proof.js') {
      res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' }).end(PROOF_JS);
      return;
    }
    const file = normalize(join(VENDOR_DIR, path));
    if (req.method !== 'GET' || !file.startsWith(VENDOR_DIR + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const bytes = readFileSync(file);
    served[path] = bytes.length;
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(bytes);
  });
  const port = await new Promise<number>((done, fail) => {
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const a = server.address();
      done(typeof a === 'object' && a ? a.port : 0);
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  const tmp = join(TOOLS, 'tmp');
  const profile = join(tmp, `mocap-offline-profile-${process.pid}`);
  mkdirSync(profile, { recursive: true });
  process.env.TEMP = tmp;
  process.env.TMP = tmp;
  const pw = join(REPO, 'tools', 'sakugra-gate', 'node_modules', 'playwright-core', 'index.mjs');
  if (!existsSync(pw)) {
    console.error(`playwright-core is not installed at ${pw} (run pnpm install)`);
    server.close();
    return 1;
  }
  const { chromium } = (await import(pathToFileURL(pw).href)) as typeof import('playwright-core');
  const env = isolatedToolEnv(REPO);
  const browserChoice = resolveBrowserLaunch();
  if (!browserChoice) {
    console.error('no local Chromium/Edge browser found (set CF_BROWSER_EXECUTABLE or CF_BROWSER_CHANNEL)');
    server.close();
    return 1;
  }
  // Belt and braces: the browser itself cannot resolve any host but the loopback address,
  // and every page request that is not to this server is aborted and recorded.
  const args = ['--no-first-run', '--disable-sync', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', ...browserChoice.extraArgs];
  const context = await chromium.launchPersistentContext(profile, {
    ...(browserChoice.executablePath ? { executablePath: browserChoice.executablePath } : { channel: browserChoice.channel }),
    headless: true,
    env,
    args,
  });
  const blocked: Attempt[] = [];
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  let code = 1;
  try {
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin + '/') || url.startsWith('blob:') || url.startsWith('data:')) return route.continue();
      // looked at here, never sent: the request is aborted and the host does not resolve anyway
      const r = route.request();
      const h = r.headers();
      blocked.push({ url, method: r.method(), content_type: h['content-type'] ?? null, body_bytes: r.postDataBuffer()?.length ?? 0, sends_api_key_header: h['x-goog-api-key'] !== undefined });
      return route.abort('blockedbyclient');
    });
    const page = context.pages()[0] ?? (await context.newPage());
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    await page.goto(origin + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => (globalThis as unknown as { __proof?: { done: boolean } }).__proof?.done === true, undefined, { timeout: 180000 });
    const proof = (await page.evaluate(() => (globalThis as unknown as { __proof: unknown }).__proof)) as Proof;
    const browser = /(Edg\/[\d.]+)/.exec(await page.evaluate(() => navigator.userAgent))?.[1] ?? 'unknown';
    const summary: Record<string, unknown> = { browser, origin: 'http://127.0.0.1:<random port>', steps: proof.steps, error: proof.error, page_errors: pageErrors, console_errors: consoleErrors.slice(0, 5), content_security_policy: withCsp ? CSP : null, external_requests_attempted: blocked, csp_violations: proof.csp_violations ?? [], served, fileset: proof.fileset, detect_ms: proof.detect_ms === undefined ? null : Math.round(proof.detect_ms) };
    if (proof.ok && proof.frames) {
      // what came back must be the result shape the mapping expects, and map to a valid track
      const shape = proof.frames.map((f) => ({
        pose_people: Array.isArray(f.pose?.landmarks) ? f.pose.landmarks.length : 'not an array',
        pose_world_people: Array.isArray(f.pose?.worldLandmarks) ? f.pose.worldLandmarks.length : 'not an array',
        hands: Array.isArray(f.hands?.landmarks) ? f.hands.landmarks.length : 'not an array',
        handedness_field: f.hands?.handedness !== undefined ? 'handedness' : f.hands?.handednesses !== undefined ? 'handednesses' : 'missing',
        faces: Array.isArray(f.face?.faceLandmarks) ? f.face.faceLandmarks.length : 'not an array',
        face_points: f.face?.faceLandmarks?.[0]?.length ?? 0,
        blendshapes: f.face?.faceBlendshapes?.[0]?.categories?.length ?? 0,
      }));
      const wellFormed = shape.every((s) => typeof s.pose_people === 'number' && typeof s.pose_world_people === 'number' && typeof s.hands === 'number' && typeof s.faces === 'number' && s.handedness_field !== 'missing');
      const notes: string[] = [];
      const frames = proof.frames.map((f) => mediapipeResultToFrame(f, f.t, { notes }));
      const { track } = mediapipeTrack(frames, { image: { width: 640, height: 480 }, mirrored: false, view_yaw_deg: 0, detail: 'offline proof' });
      const problems = validateLandmarks(track);
      summary.result_shape = shape;
      summary.mapping_notes = notes;
      summary.track_frames = track.frames.length;
      summary.track_problems = problems;
      summary.detected = { pose: frames.filter((f) => f.pose).length, hand_l: frames.filter((f) => f.hand_l).length, hand_r: frames.filter((f) => f.hand_r).length, face: frames.filter((f) => f.face).length, blendshapes: frames.filter((f) => f.blendshapes).length };
      if (wellFormed && problems.length === 0 && pageErrors.length === 0) code = 0;
    }
    const asked = blocked.length + (proof.csp_violations?.length ?? 0);
    summary.ran_offline = code === 0;
    summary.silent = asked === 0;
    if (code === 0 && strict && blocked.length > 0) code = 1;
    summary.verdict =
      code !== 0
        ? blocked.length > 0 && summary.ran_offline
          ? `FAIL (--strict): ran offline, but ${blocked.length} request(s) to another host were attempted`
          : 'FAIL'
        : blocked.length > 0
          ? `PASS WITH A FINDING: loaded and ran offline on the CPU delegate and the results map to a valid landmark track, but the bundle attempted ${blocked.length} request(s) to another host (aborted here; see external_requests_attempted)`
          : withCsp
            ? `PASS: loaded and ran offline on the CPU delegate; results map to a valid landmark track; the content security policy refused ${proof.csp_violations?.length ?? 0} outbound request(s) inside the browser and none reached the network layer`
            : 'PASS: loaded and ran offline on the CPU delegate; results map to a valid landmark track; no request to another host was attempted';
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.close();
    await new Promise<void>((d) => server.close(() => d()));
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return code;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error((e as Error).stack ?? String(e));
    process.exit(1);
  },
);
