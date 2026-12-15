/**
 * The MediaPipe Worker in real Edge.
 *
 *  - With a STUB bundle (written by this test into out/, clearly not MediaPipe): proves the
 *    worker, the server route, the module-worker loading path and the frame round trip.
 *  - With the REAL vendored bundle: runs only when `packages/mocap-bridge/vendor/mediapipe/`
 *    (or the directory named by CF_MEDIAPIPE_VENDOR) holds it. Otherwise those tests are
 *    reported as skipped, never as passed. Camera frames of the fake camera (a test card, no
 *    face) and a drawn face on a canvas are processed; the landmarks of the drawn face are
 *    rendered as a portrait and compared with the native calls under Node. No real face and
 *    no real camera is involved.
 *
 * What the real bundle tries to send over the network is measured in
 * mediapipe.network.e2e.test.ts.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { MEDIAPIPE_FILES, requiredFiles } from '../src/adapters/mediapipeVendor.ts';
import { portraitOf } from '../src/adapters/portrait.ts';
import { DEFAULT_VENDOR_ROOT } from '../src/server/proc.ts';
import { edgeInstalled, openStudio, type Studio } from './helpers/studioBrowser.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const STUB = join(PKG, 'out', `e2e-mediapipe-stub-${process.pid}`);
const REAL = process.env.CF_MEDIAPIPE_VENDOR ?? DEFAULT_VENDOR_ROOT;
const realVendored = requiredFiles('face').every((f) => existsSync(join(REAL, f)));

interface PageMp {
  state: string;
  detail: string;
  scope: string;
  results: number;
  last: string;
  frameErrors: number;
  lastPoints: Float32Array | null;
  lastSubjects: number;
  offer: (source: HTMLCanvasElement, t_ms: number) => void;
}
interface PageStudio {
  open: (id: string) => void;
  mediapipe: PageMp;
  portrait: { cameraState: string; liveTracks: () => number; setCapturedFace: (points: Float32Array | null, aspect?: number) => boolean };
}

const mp = (s: Studio): Promise<{ state: string; detail: string; scope: string; results: number; last: string; frameErrors: number; points: number[] }> =>
  s.page.evaluate(() => {
    const m = (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.mediapipe;
    return { state: m.state, detail: m.detail, scope: m.scope, results: m.results, last: m.last, frameErrors: m.frameErrors, points: m.lastPoints ? [...m.lastPoints] : [] };
  });

async function startCamera(s: Studio): Promise<void> {
  await s.page.goto(s.server.url, { waitUntil: 'load' });
  await s.page.waitForFunction(() => typeof (globalThis as unknown as { cfStudio?: PageStudio }).cfStudio?.open === 'function', undefined, { timeout: 30000 });
  await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.open('portrait'));
  await s.page.locator('[data-action="camera-start"]').click();
}

/** A stand-in for the vendored bundle. It is not MediaPipe: it answers one made-up point per frame. */
function writeStubVendor(dir: string): void {
  mkdirSync(join(dir, 'wasm'), { recursive: true });
  mkdirSync(join(dir, 'models'), { recursive: true });
  writeFileSync(
    join(dir, MEDIAPIPE_FILES.bundle),
    `// TEST STUB, not MediaPipe.
export const FaceLandmarker = {
  async createFromOptions(fileset, options) {
    // load the loader the way the real bundle does in a module worker
    const loader = await import(fileset.wasmLoaderPath);
    const model = await (await fetch(options.baseOptions.modelAssetPath)).arrayBuffer();
    if (loader.default !== 'stub-loader' || model.byteLength !== 4) throw new Error('stub vendor files were not served');
    await new Promise((r) => setTimeout(r, 1200));
    return {
      detectForVideo(bitmap, t_ms) {
        if (!(bitmap instanceof ImageBitmap) || bitmap.width === 0) throw new Error('no frame');
        return { faceLandmarks: [[{ x: bitmap.width / 1000, y: bitmap.height / 1000, z: options.runningMode === 'VIDEO' ? 0.5 : -1 }]] };
      },
      close() {},
    };
  },
};
`,
  );
  writeFileSync(join(dir, MEDIAPIPE_FILES.wasm_loader), `export default 'stub-loader';\n`);
  writeFileSync(join(dir, MEDIAPIPE_FILES.wasm_binary), Buffer.from([0, 97, 115, 109]));
  writeFileSync(join(dir, MEDIAPIPE_FILES.models.face), Buffer.from([1, 2, 3, 4]));
}

describe.runIf(edgeInstalled())('MediaPipe Worker in real Edge', () => {
  describe('with a stub bundle served from /vendor/mediapipe/', () => {
    let s: Studio;

    beforeAll(async () => {
      writeStubVendor(STUB);
      s = await openStudio({ name: 'mp-stub', server: { vendorRoot: STUB } });
    }, 180000);

    afterAll(async () => {
      await s?.close();
      rmSync(STUB, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });

    it('the camera is live while the landmark worker is still loading, then frames come back as landmarks', async () => {
      await startCamera(s);
      await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.portrait.cameraState === 'live', undefined, { timeout: 20000 });
      // the stub takes 1.2 s to "load its model": the camera did not wait for it
      const early = await mp(s);
      expect(early.state).toBe('starting');
      expect(early.results).toBe(0);
      expect(await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.portrait.liveTracks())).toBe(1);

      await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.mediapipe.results >= 3, undefined, { timeout: 20000 });
      const m = await mp(s);
      expect(m.state).toBe('ready');
      // a real dedicated worker, apart from the page
      expect(m.scope).toBe('DedicatedWorkerGlobalScope');
      expect(m.frameErrors).toBe(0);
      expect(m.points.length).toBe(3);
      // the stub echoes the frame size, so these numbers prove the camera frame reached the worker
      expect(m.points[0]).toBeCloseTo(0.64, 5);
      expect(m.points[1]).toBeCloseTo(0.48, 5);
      expect(m.points[2]).toBeCloseTo(0.5, 5);
      expect(await s.page.locator('[data-mediapipe-state="ready"]').count()).toBe(1);
      expect(Number(await s.page.locator('[data-mediapipe-results]').getAttribute('data-mediapipe-results'))).toBeGreaterThanOrEqual(1);
    });

    it('loaded everything from its own loopback origin', () => {
      const vendor = s.requests.filter((u) => u.includes('/vendor/mediapipe/'));
      expect(vendor.some((u) => u.endsWith(MEDIAPIPE_FILES.bundle))).toBe(true);
      expect(vendor.some((u) => u.endsWith(MEDIAPIPE_FILES.wasm_loader))).toBe(true);
      expect(vendor.some((u) => u.endsWith(MEDIAPIPE_FILES.models.face))).toBe(true);
      expect(vendor.every((u) => u.startsWith(s.server.url))).toBe(true);
      expect(s.blocked).toEqual([]);
      expect(s.pageErrors).toEqual([]);
    });
  });

  describe('with a bundle that fails to start', () => {
    let s: Studio;
    const BROKEN = `${STUB}-broken`;

    beforeAll(async () => {
      writeStubVendor(BROKEN);
      writeFileSync(join(BROKEN, MEDIAPIPE_FILES.bundle), `export const FaceLandmarker = { async createFromOptions() { throw new Error('model rejected'); } };\n`);
      s = await openStudio({ name: 'mp-broken', server: { vendorRoot: BROKEN } });
    }, 180000);

    afterAll(async () => {
      await s?.close();
      rmSync(BROKEN, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });

    it('reports the error, invents no landmark, and leaves the camera running', async () => {
      await startCamera(s);
      await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.mediapipe.state === 'error', undefined, { timeout: 20000 });
      await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.portrait.cameraState === 'live', undefined, { timeout: 20000 });
      await s.page.waitForTimeout(400);
      const m = await mp(s);
      expect(m.detail).toMatch(/MediaPipe failed to start: model rejected/);
      expect(m.results).toBe(0);
      expect(m.points).toEqual([]);
      expect(await s.page.locator('[data-mediapipe-state="error"]').count()).toBe(1);
      expect(s.pageErrors).toEqual([]);
    });
  });

  // Skipped (and reported as skipped) when the mocap workstream's vendor directory is not in this tree.
  describe.runIf(realVendored)('with the real vendored bundle', () => {
    let s: Studio;

    beforeAll(async () => {
      s = await openStudio({ name: 'mp-real', server: { vendorRoot: REAL } });
    }, 180000);

    afterAll(async () => {
      await s?.close();
    });

    it(
      'loads the real FaceLandmarker offline in the worker and processes camera frames',
      async () => {
        await startCamera(s);
        await s.page.waitForFunction(() => ['ready', 'error', 'unavailable'].includes((globalThis as unknown as { cfStudio: PageStudio }).cfStudio.mediapipe.state), undefined, { timeout: 90000 });
        const ready = await mp(s);
        expect(ready.state, ready.detail).toBe('ready');
        expect(ready.scope).toBe('DedicatedWorkerGlobalScope');
        await s.page.waitForFunction(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.mediapipe.results >= 2, undefined, { timeout: 60000 });
        const m = await mp(s);
        expect(m.frameErrors).toBe(0);
        // the fake camera shows a test card, not a face: frames are processed and no face is reported
        expect(m.last).toMatch(/^0 subjects, 0 landmarks/);
        expect(s.blocked).toEqual([]);
        expect(s.requests.filter((u) => u.includes('/vendor/mediapipe/')).every((u) => u.startsWith(s.server.url))).toBe(true);
        expect(s.pageErrors).toEqual([]);
      },
      180000,
    );

    it(
      'a drawn face offered as a frame comes back as 478 landmarks, and the portrait rendered from them is renderPortrait of landmarksFromMediaPipe',
      async () => {
        // the camera's test card must not overwrite the result: stop it (the landmarker stays loaded)
        await s.page.locator('[data-action="camera-stop"]').click();
        expect(await s.page.evaluate(() => (globalThis as unknown as { cfStudio: PageStudio }).cfStudio.portrait.liveTracks())).toBe(0);
        await s.page.waitForTimeout(400);
        // Not a photograph and not a person: an oval with two dark bars and a line, drawn on a canvas.
        // The real face detector accepts it, which is all this test needs from it.
        const got = await s.page.evaluate(async () => {
          const st = (globalThis as unknown as { cfStudio: PageStudio }).cfStudio;
          const cv = document.createElement('canvas');
          cv.width = 640;
          cv.height = 480;
          const g = cv.getContext('2d')!;
          g.fillStyle = '#777777';
          g.fillRect(0, 0, 640, 480);
          g.fillStyle = '#d9b99b';
          g.beginPath();
          g.ellipse(320, 240, 110, 150, 0, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = '#222222';
          g.fillRect(270, 200, 22, 12);
          g.fillRect(350, 200, 22, 12);
          g.fillRect(290, 310, 60, 8);
          const t0 = performance.now();
          const before = st.mediapipe.results;
          while (!(st.mediapipe.results > before && st.mediapipe.lastSubjects === 1) && performance.now() - t0 < 60000) {
            st.mediapipe.offer(cv, performance.now());
            await new Promise((r) => setTimeout(r, 60));
          }
          const points = st.mediapipe.lastPoints ? [...st.mediapipe.lastPoints] : [];
          return { subjects: st.mediapipe.lastSubjects, last: st.mediapipe.last, frameErrors: st.mediapipe.frameErrors, points, kept: points.length > 0 && st.portrait.setCapturedFace(new Float32Array(points), 640 / 480) };
        });
        expect(got.frameErrors).toBe(0);
        expect(got.subjects, got.last).toBe(1);
        // MediaPipe's face mesh with irises: 478 landmarks, each a fraction of the picture
        expect(got.points.length).toBe(478 * 3);
        const xs = got.points.filter((_, i) => i % 3 === 0);
        const ys = got.points.filter((_, i) => i % 3 === 1);
        expect(Math.min(...xs)).toBeGreaterThan(0.2);
        expect(Math.max(...xs)).toBeLessThan(0.8);
        expect(Math.min(...ys)).toBeGreaterThan(0.05);
        expect(Math.max(...ys)).toBeLessThan(0.95);
        expect(got.kept).toBe(true);

        // "Render captured face": the kernel renders from those landmarks, and says it is a capture
        expect(await s.page.locator('[data-action="portrait-capture"]').isEnabled()).toBe(true);
        await s.page.locator('[data-action="portrait-capture"]').click();
        await s.page.waitForFunction(() => (document.querySelector('[data-portrait-render]') as HTMLElement | null)?.dataset.source === 'capture', undefined, { timeout: 30000 });
        // the same landmarks through the native calls under Node (landmarksFromMediaPipe, then renderPortrait) give the same cell
        const native = portraitOf({ points: new Float32Array(got.points), aspect: 640 / 480 });
        expect(native.source).toBe('capture');
        expect(await s.page.locator('[data-portrait-render]').getAttribute('data-sha256')).toBe(sha256Hex(native.rgba));
        expect(sha256Hex(native.rgba)).not.toBe(sha256Hex(portraitOf().rgba));
        expect(native.portrait.report.landmarks).toBe(468);
        expect(native.portrait.report.opaque).toBeGreaterThan(3000);
        expect(await s.page.locator('[data-portrait-render]').textContent()).toMatch(new RegExp(`^portrait_chiaroscuro, 160 x 160, from the captured face: 468 landmarks, ${native.portrait.report.triangles} triangles, ${native.portrait.report.opaque} opaque texels`));
        expect(await s.page.locator('[data-portrait-error]').textContent()).toBe('');
        expect(s.blocked).toEqual([]);
        expect(s.pageErrors).toEqual([]);
      },
      120000,
    );
  });
});
