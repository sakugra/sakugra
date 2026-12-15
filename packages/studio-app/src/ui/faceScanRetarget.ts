/**
 * Face-scan retargeting for sculpted portrait presets (B3).
 *
 * `renderSculptedPortrait` builds the cranium, hair, neck socket and bust in each preset's
 * canonical frame (eye line near y = 0.22, chin near y = -0.8, scaled by the preset's
 * width/height). Raw MediaPipe points are image fractions, so the scanned face floated off
 * that frame: only a near-unit preset (hero_vagabond) looked close. This maps a capture
 * onto the selected preset's own anchors (eye centres + chin) so every preset's head sits
 * on its neck with no gap and no eye/jaw drift. Pure, deterministic: + - * / and sqrt only.
 */
import { FACE_LEFT_EYE_LOOP, FACE_RIGHT_EYE_LOOP } from '@sakugra/contracts';
import { FACE_LANDMARK_COUNT, canonicalFaceLandmarks, type PortraitHeadPreset } from '@sakugra/pixel-renderer';

/** MediaPipe chin landmark. */
export const CHIN_INDEX = 152;

export interface FaceAnchors { left: [number, number, number]; right: [number, number, number]; chin: [number, number, number]; }

const centroid = (lm: ArrayLike<number>, loop: readonly number[]): [number, number, number] => {
  let x = 0, y = 0, z = 0;
  for (const i of loop) { x += lm[i * 3]; y += lm[i * 3 + 1]; z += lm[i * 3 + 2]; }
  return [x / loop.length, y / loop.length, z / loop.length];
};

/** Eye centres and chin of a FaceLandmarks set (x right, y up, z toward the viewer). */
export function faceAnchors(lm: ArrayLike<number>): FaceAnchors {
  const c = CHIN_INDEX * 3;
  return { left: centroid(lm, FACE_LEFT_EYE_LOOP), right: centroid(lm, FACE_RIGHT_EYE_LOOP), chin: [lm[c], lm[c + 1], lm[c + 2]] };
}

const targets = new Map<PortraitHeadPreset, Float64Array>();
/** The preset's rest (neutral) canonical landmarks the capture is fitted onto. */
export function presetRestLandmarks(preset: PortraitHeadPreset): Float64Array {
  let t = targets.get(preset);
  if (!t) targets.set(preset, (t = canonicalFaceLandmarks({ preset })));
  return t;
}

/**
 * Fit raw tracker points (x, y image fractions with y down, z on the x scale; `aspect` = w / h)
 * onto `preset`: mirror if the eyes are swapped, remove roll, put the eye midpoint on the
 * preset's, scale x by inter-ocular width and y by eye-to-chin height, shear the chin onto
 * the jaw centre (an exact 3-anchor affine fit), and match mean depth.
 * Returns 468 points in the same tracker form with aspect 1, ready for the portrait kernel.
 */
export function retargetFaceScan(points: ArrayLike<number>, aspect: number, preset: PortraitHeadPreset): Float32Array {
  const n = FACE_LANDMARK_COUNT;
  if (Math.floor(points.length / 3) < n) throw new Error(`a captured face needs ${n} landmarks, got ${Math.floor(points.length / 3)}`);
  if (!(aspect > 0) || !Number.isFinite(aspect)) throw new Error('aspect must be a positive number');
  const cap = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error(`landmark ${i} of the capture is not a finite position`);
    cap[i * 3] = x * aspect; cap[i * 3 + 1] = -y; cap[i * 3 + 2] = -z * aspect;
  }
  const tgt = presetRestLandmarks(preset);
  const T = faceAnchors(tgt);
  let C = faceAnchors(cap);
  // A selfie-mirrored feed swaps the eye loops; un-mirror instead of rotating the face 180 degrees.
  if ((C.right[0] - C.left[0]) * (T.right[0] - T.left[0]) < 0) {
    for (let i = 0; i < n; i++) cap[i * 3] = -cap[i * 3];
    C = faceAnchors(cap);
  }
  const cvx = C.right[0] - C.left[0], cvy = C.right[1] - C.left[1];
  const tvx = T.right[0] - T.left[0], tvy = T.right[1] - T.left[1];
  const cl = Math.sqrt(cvx * cvx + cvy * cvy), tl = Math.sqrt(tvx * tvx + tvy * tvy);
  if (!(cl > 1e-6)) throw new Error('captured face has no eye separation');
  // Rotation taking the capture eye line onto the preset eye line (removes head roll).
  const cosR = (cvx * tvx + cvy * tvy) / (cl * tl), sinR = (cvx * tvy - cvy * tvx) / (cl * tl);
  const cmx = (C.left[0] + C.right[0]) / 2, cmy = (C.left[1] + C.right[1]) / 2;
  const tmx = (T.left[0] + T.right[0]) / 2, tmy = (T.left[1] + T.right[1]) / 2;
  const rot = (x: number, y: number): [number, number] => [(x - cmx) * cosR - (y - cmy) * sinR, (x - cmx) * sinR + (y - cmy) * cosR];
  // Preset frame: u along the eye line, d across it toward the chin; width scales along u, height along d.
  const ux = tvx / tl, uy = tvy / tl;
  const flip = (T.chin[0] - tmx) * uy - (T.chin[1] - tmy) * ux < 0 ? -1 : 1;
  const dx = uy * flip, dy = -ux * flip;
  const [chx, chy] = rot(C.chin[0], C.chin[1]);
  const capH = chx * dx + chy * dy;
  const tgtH = (T.chin[0] - tmx) * dx + (T.chin[1] - tmy) * dy;
  if (!(capH > 1e-6)) throw new Error('captured chin is not below the eyes');
  const sx = tl / cl, sy = tgtH / capH;
  // Shear along the eye line so the chin lands on the preset's jaw centre (no off-centre jaw drift); eyes (d = 0) are untouched.
  const shear = ((T.chin[0] - tmx) * ux + (T.chin[1] - tmy) * uy - (chx * ux + chy * uy) * sx) / tgtH;
  let zc = 0, zt = 0;
  for (let i = 0; i < n; i++) { zc += cap[i * 3 + 2]; zt += tgt[i * 3 + 2]; }
  const dz = zt / n - (zc / n) * sx;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const [rx, ry] = rot(cap[i * 3], cap[i * 3 + 1]);
    const b = (rx * dx + ry * dy) * sy, a = (rx * ux + ry * uy) * sx + shear * b;
    const X = tmx + a * ux + b * dx, Y = tmy + a * uy + b * dy, Z = cap[i * 3 + 2] * sx + dz;
    out[i * 3] = X; out[i * 3 + 1] = -Y; out[i * 3 + 2] = -Z;
  }
  return out;
}
