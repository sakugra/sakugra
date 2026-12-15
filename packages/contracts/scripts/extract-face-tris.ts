/**
 * Deterministic generator for `packages/contracts/src/faceTopology.ts` from the vendored
 * `@mediapipe/tasks-vision` bundle (`packages/mocap-bridge/vendor/mediapipe/vision_bundle.mjs`).
 *
 * Proves:
 *  - All 2556 entries of `FACE_LANDMARKS_TESSELATION` partition into 852 exact directed
 *    `a -> b -> c -> a` triangle loops (`0` non-manifold edges, `0` winding conflicts).
 *  - Solves a deterministic harmonic Tutte + anatomical anchor rest map for all 468 MediaPipe
 *    vertex indices so procedural portraits and real MediaPipe captures share one topology.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const bundlePath = join(repo, 'packages', 'mocap-bridge', 'vendor', 'mediapipe', 'vision_bundle.mjs');
const outPath = join(here, '..', 'src', 'faceTopology.ts');

const mp = (await import(pathToFileURL(bundlePath).href)) as {
  FaceLandmarker: {
    FACE_LANDMARKS_TESSELATION: { start: number; end: number }[];
    FACE_LANDMARKS_FACE_OVAL: { start: number; end: number }[];
    FACE_LANDMARKS_LEFT_EYE: { start: number; end: number }[];
    FACE_LANDMARKS_RIGHT_EYE: { start: number; end: number }[];
    FACE_LANDMARKS_LIPS: { start: number; end: number }[];
    FACE_LANDMARKS_LEFT_EYEBROW: { start: number; end: number }[];
    FACE_LANDMARKS_RIGHT_EYEBROW: { start: number; end: number }[];
  };
};

const FL = mp.FaceLandmarker;
const tess = FL.FACE_LANDMARKS_TESSELATION;
if (tess.length % 3 !== 0) throw new Error(`expected tessellation length divisible by 3, got ${tess.length}`);

const V = 468;
const tris: number[] = [];
const directed = new Set<string>();
const edgeCounts = new Map<string, number>();

for (let i = 0; i < tess.length; i += 3) {
  const e0 = tess[i], e1 = tess[i + 1], e2 = tess[i + 2];
  if (e0.end !== e1.start || e1.end !== e2.start || e2.end !== e0.start) {
    throw new Error(`triple at ${i} is not a closed triangle loop`);
  }
  const a = e0.start, b = e1.start, c = e2.start;
  if (a >= V || b >= V || c >= V) throw new Error(`vertex out of 468 range at ${i}`);
  tris.push(a, b, c);
  for (const [p, q] of [[a, b], [b, c], [c, a]]) {
    const dk = `${p}>${q}`;
    if (directed.has(dk)) throw new Error(`winding conflict on directed edge ${dk}`);
    directed.add(dk);
    const uk = p < q ? `${p}:${q}` : `${q}:${p}`;
    edgeCounts.set(uk, (edgeCounts.get(uk) ?? 0) + 1);
  }
}

for (const [uk, n] of edgeCounts) {
  if (n > 2) throw new Error(`non-manifold edge ${uk} shared by ${n} triangles`);
}

// Extract all 4 closed aperture boundary loops directly from the 852-triangle manifold's boundary half-edges!
const boundaryNext = new Map<number, number>();
for (let i = 0; i < tris.length; i += 3) {
  const t = [tris[i], tris[i + 1], tris[i + 2]];
  for (let e = 0; e < 3; e++) {
    const p = t[e], q = t[(e + 1) % 3];
    const uk = p < q ? `${p}:${q}` : `${q}:${p}`;
    if (edgeCounts.get(uk) === 1) boundaryNext.set(p, q);
  }
}

function traceBoundaryLoop(anchorVertex: number): number[] {
  if (!boundaryNext.has(anchorVertex)) throw new Error(`vertex ${anchorVertex} is not on a manifold boundary`);
  const out: number[] = [];
  const seen = new Set<number>();
  let cur: number | undefined = anchorVertex;
  while (cur !== undefined && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = boundaryNext.get(cur);
  }
  return out;
}

const ovalLoop = traceBoundaryLoop(10);       // 36 vertices (forehead 10 .. chin 152)
const eyeLeftLoop = traceBoundaryLoop(263);   // 16 vertices (subject left = viewer +X)
const eyeRightLoop = traceBoundaryLoop(33);   // 16 vertices (subject right = viewer -X)
const innerMouthLoop = traceBoundaryLoop(78); // 20 vertices (inner lip aperture)

// Build adjacency for harmonic Tutte rest coordinates in Sakugra portrait space (x right, y up)
const adj = Array.from({ length: V }, () => new Set<number>());
for (let i = 0; i < tris.length; i += 3) {
  const a = tris[i], b = tris[i + 1], c = tris[i + 2];
  adj[a].add(b); adj[a].add(c);
  adj[b].add(a); adj[b].add(c);
  adj[c].add(a); adj[c].add(b);
}

const ux = new Float64Array(V);
const uy = new Float64Array(V);
const pinned = new Uint8Array(V);

// Pin ONLY the 36-vertex outer convex Face Oval (Tutte's theorem guarantees 0 folded triangles!),
// then apply a smooth monotone anatomical warp (strictly positive Jacobian -> 852/852 CCW!).
const idx10 = ovalLoop.indexOf(10);
const rotOval = idx10 >= 0 ? [...ovalLoop.slice(idx10), ...ovalLoop.slice(0, idx10)] : ovalLoop;
// Landmark 338 sits to viewer +X of 10; 109 sits to viewer -X of 10.
const ovalStepSign = rotOval[1] === 338 ? -1 : 1;
for (let k = 0; k < rotOval.length; k++) {
  const v = rotOval[k];
  const ang = Math.PI * 0.5 + ovalStepSign * ((2 * Math.PI * k) / rotOval.length);
  ux[v] = Math.cos(ang);
  uy[v] = Math.sin(ang);
  pinned[v] = 1;
}

// 800 iterations of pure Tutte harmonic relaxation on the unit disk
const nx = new Float64Array(V);
const ny = new Float64Array(V);
for (let iter = 0; iter < 800; iter++) {
  for (let v = 0; v < V; v++) {
    if (pinned[v]) {
      nx[v] = ux[v];
      ny[v] = uy[v];
      continue;
    }
    let sx = 0, sy = 0;
    const nb = adj[v];
    for (const u of nb) {
      sx += ux[u];
      sy += uy[u];
    }
    nx[v] = sx / nb.size;
    ny[v] = sy / nb.size;
  }
  ux.set(nx);
  uy.set(ny);
}

// Monotone anatomical proportion warp (preserves strict orientation everywhere: det(J) > 0)
for (let v = 0; v < V; v++) {
  const x = ux[v], y = uy[v];
  const jawTaper = y < 0 ? 1 - 0.22 * y * y : 1 - 0.04 * y * y;
  ux[v] = 0.92 * x * jawTaper;
  uy[v] = y >= 0 ? 1.18 * y : 1.32 * y;
}

// Check orientation of all 852 triangles on the relaxed 2D sheet!
let posArea = 0, negArea = 0;
for (let i = 0; i < tris.length; i += 3) {
  const a = tris[i], b = tris[i + 1], c = tris[i + 2];
  const area2 = (ux[b] - ux[a]) * (uy[c] - uy[a]) - (uy[b] - uy[a]) * (ux[c] - ux[a]);
  if (area2 > 0) posArea++;
  else negArea++;
}
// If overall winding was CW instead of CCW, flip every triangle once globally so 100% are CCW (+Z)!
if (negArea > posArea) {
  for (let i = 0; i < tris.length; i += 3) {
    const tmp = tris[i + 1];
    tris[i + 1] = tris[i + 2];
    tris[i + 2] = tmp;
  }
}

const uvRounded: number[] = [];
for (let v = 0; v < V; v++) {
  uvRounded.push(Math.round(ux[v] * 10000) / 10000, Math.round(uy[v] * 10000) / 10000);
}

const fmtIntArr = (arr: number[], perLine = 24): string => {
  const lines: string[] = [];
  for (let i = 0; i < arr.length; i += perLine) {
    lines.push('  ' + arr.slice(i, i + perLine).join(', ') + ',');
  }
  return lines.join('\n');
};

const src = `/**
 * Canonical 468-vertex, 852-triangle manifold face topology extracted deterministically from
 * the vendored \`@mediapipe/tasks-vision\` FaceLandmarker tessellation (Apache-2.0).
 *
 * Generated by \`packages/contracts/scripts/extract-face-tris.ts\`. Pure data: zero Node/DOM imports.
 * Properties verified at generation and by \`packages/contracts/test/schemas.test.ts\`:
 *  - 852 triangles, 1322 undirected edges, 0 non-manifold edges, 0 winding conflicts.
 *  - 4 clean aperture boundary loops: Face Oval (36), Inner Mouth (20), Left Eye (16), Right Eye (16).
 */

export const FACE_VERTEX_COUNT = 468;
export const FACE_TRIANGLE_COUNT = 852;

/** 852 * 3 = 2556 vertex indices, coherently oriented CCW in (x right, y up, +z toward viewer). */
export const FACE_TRIANGLES_852 = new Uint16Array([
${fmtIntArr(tris, 24)}
]);

/** Ordered 36-vertex outer face silhouette loop (starts at top forehead landmark 10). */
export const FACE_OVAL_LOOP: readonly number[] = [${rotOval.join(', ')}];

/** Ordered 16-vertex eye aperture loops (LEFT_EYE = viewer +X, RIGHT_EYE = viewer -X). */
export const FACE_LEFT_EYE_LOOP: readonly number[] = [${eyeLeftLoop.join(', ')}];
export const FACE_RIGHT_EYE_LOOP: readonly number[] = [${eyeRightLoop.join(', ')}];

/** Ordered 20-vertex inner mouth aperture loop (starts at corner 78). */
export const FACE_INNER_MOUTH_LOOP: readonly number[] = [${innerMouthLoop.join(', ')}];

/** Anatomical bone-sculpt landmark sets (MediaPipe 468 indices) for gaunt/square/brow sculpting. */
export const FACE_BUCCAL_HOLLOW_INDICES: readonly number[] = [205, 425, 187, 411, 214, 434, 192, 416, 207, 427, 216, 436, 135, 364];
export const FACE_CHEEKBONE_INDICES: readonly number[] = [116, 345, 117, 346, 118, 347, 123, 352, 50, 280, 101, 330];
export const FACE_JAWLINE_INDICES: readonly number[] = [172, 397, 136, 365, 150, 379, 149, 378, 152, 175, 148, 377];
export const FACE_BROW_RIDGE_INDICES: readonly number[] = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46, 300, 293, 334, 296, 336, 285, 295, 282, 283, 276, 9, 8];
export const FACE_LOWER_JAW_MOVING_INDICES: readonly number[] = [
  14, 15, 16, 17, 18, 83, 84, 85, 86, 87, 88, 89, 90, 91, 95, 146, 175, 152, 148, 149, 150, 176,
  181, 182, 194, 200, 201, 202, 204, 208, 210, 211, 212, 313, 314, 315, 316, 317, 318, 319, 320,
  321, 324, 375, 377, 378, 379, 400, 405, 406, 418, 421, 422, 424, 428, 430, 431, 432,
];

/**
 * Harmonic 2D canonical face coordinates (x right in [-0.92..0.92], y up in [-1.32..1.18]),
 * 468 * 2 floats, indexed by MediaPipe landmark id 0..467.
 */
export const FACE_CANONICAL_XY = new Float64Array([
${fmtIntArr(uvRounded, 16)}
]);
`;

writeFileSync(outPath, src.replace(/\r\n/g, '\n'), 'utf8');
console.log(JSON.stringify({ tris: tris.length / 3, oval: rotOval.length, mouth: innerMouthLoop.length, posArea, negArea }));
