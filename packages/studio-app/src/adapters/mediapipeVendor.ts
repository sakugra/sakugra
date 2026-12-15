/**
 * ADAPTER: the vendored MediaPipe bundle.
 *
 * Native: `packages/mocap-bridge/vendor/mediapipe/` (`vision_bundle.mjs`, `wasm/`,
 * `models/*.task`, `VENDOR.json`), vendored by mocap-bridge and checked byte for byte by its
 * own `test/vendor.test.ts`. The studio server serves that directory read-only at
 * `/vendor/mediapipe/`, and the MediaPipe Worker loads the bundle from there.
 * Whether the directory is present is a fact of the machine the server runs on, so it is
 * decided at run time: the worker checks every file it needs with a same-origin HEAD request
 * and reports "not vendored" when one is missing; no landmark is ever invented.
 * Nothing here loads from a CDN; every path is same-origin. The vendored runtime tries to
 * post usage telemetry to an outside host when a task closes; the server's
 * `connect-src 'self'` policy refuses it (see `test/mediapipe.network.e2e.test.ts`).
 * Pure, no Node or DOM imports.
 */

export const MEDIAPIPE_BASE = '/vendor/mediapipe/';

export const MEDIAPIPE_FILES = {
  manifest: 'VENDOR.json',
  bundle: 'vision_bundle.mjs',
  /** ES-module loader: a module worker cannot use importScripts, so this one is imported. */
  wasm_loader: 'wasm/vision_wasm_module_internal.js',
  wasm_binary: 'wasm/vision_wasm_module_internal.wasm',
  models: {
    face: 'models/face_landmarker.task',
    pose: 'models/pose_landmarker_full.task',
    hand: 'models/hand_landmarker.task',
  },
} as const;

export type LandmarkTask = keyof typeof MEDIAPIPE_FILES.models;

/** Files a task needs, relative to the vendor directory (the manifest is not needed to run). */
export function requiredFiles(task: LandmarkTask): string[] {
  return [MEDIAPIPE_FILES.bundle, MEDIAPIPE_FILES.wasm_loader, MEDIAPIPE_FILES.wasm_binary, MEDIAPIPE_FILES.models[task]];
}

/** What is missing for a task, given the relative paths that exist. Empty = ready to load. */
export function vendorProblems(present: readonly string[], task: LandmarkTask): string[] {
  const have = new Set(present.map((p) => p.replace(/\\/g, '/')));
  return requiredFiles(task)
    .filter((f) => !have.has(f))
    .map((f) => `missing ${f}`);
}

export function vendorUrl(rel: string): string {
  return MEDIAPIPE_BASE + rel;
}
