/**
 * System 2: Unified Camera Track Importer (Blender 5.3 JSON -> Sakugra PerspectiveCameraSpec)
 * plus C2-smooth architectural camera spline curves and stylized brutalist plaza backdrop renderer.
 *
 * Pure TS, zero `node:*`, `detMath` only.
 */
import {
  DEG2RAD, RAD2DEG, atan2, clamp01, cos, sin, smoothstep,
  type KeyframeCurve, type PerspectiveCameraSpec, type Vec3,
} from '@sakugra/contracts';
import { stageCameraFrame, type StageCameraFrame } from '../stage/nullRigEval.ts';

export interface BlenderCameraTrackFrame {
  readonly frame: number;
  /** Camera position in Blender world space (Z-up) or Sakugra space (Y-up when `coordinateSystem === 'y_up'`). */
  readonly position: Vec3;
  /** Optional look-at target in the same coordinate space. */
  readonly target?: Vec3;
  /** Optional unit forward vector if `target` is omitted. */
  readonly forward?: Vec3;
  /** Vertical field of view in degrees (or computed from `focalLengthMm` + `sensorHeightMm`). */
  readonly fovDeg?: number;
  readonly focalLengthMm?: number;
  readonly sensorHeightMm?: number;
  readonly rollDeg?: number;
}

export interface BlenderCameraTrackJson {
  readonly schema: 'sakugra.blender_camera_track/1';
  readonly fps: number;
  readonly coordinateSystem?: 'blender_z_up' | 'y_up';
  readonly groundPlaneY?: number;
  readonly near?: number;
  readonly far?: number;
  readonly platePath?: string;
  readonly plateSha256?: string;
  readonly frames: readonly BlenderCameraTrackFrame[];
}

export interface ImportedCameraTrack {
  readonly camera: PerspectiveCameraSpec;
  readonly groundPlaneY: number;
  readonly platePath?: string;
  readonly plateSha256?: string;
}

function toSakugraVec3(v: Vec3, zUp: boolean): Vec3 {
  return zUp ? [v[0], v[2], v[1] === 0 ? 0 : -v[1]] : [v[0], v[1], v[2]];
}

function resolveFovDeg(frame: BlenderCameraTrackFrame): number {
  if (frame.fovDeg !== undefined && Number.isFinite(frame.fovDeg) && frame.fovDeg > 5 && frame.fovDeg < 150) {
    return frame.fovDeg;
  }
  const fl = frame.focalLengthMm ?? 35;
  const sh = frame.sensorHeightMm ?? 24;
  return 2 * atan2(sh * 0.5, fl) * RAD2DEG;
}

/**
 * Convert an exported Blender 5.3 camera-track JSON into a stock Sakugra `PerspectiveCameraSpec`.
 * Automatically converts Blender's Z-up world coordinates into Sakugra's Y-up right-handed stage space.
 */
export function importBlenderCameraTrack(track: BlenderCameraTrackJson): ImportedCameraTrack {
  if (track.schema !== 'sakugra.blender_camera_track/1') {
    throw new Error(`Unsupported camera track schema: ${String(track.schema)}`);
  }
  if (!track.frames.length) {
    throw new Error('Camera track must contain at least one frame');
  }
  const zUp = (track.coordinateSystem ?? 'blender_z_up') === 'blender_z_up';
  const sorted = [...track.frames].sort((a, b) => a.frame - b.frame);

  const posX: KeyframeCurve[] = [];
  const posY: KeyframeCurve[] = [];
  const posZ: KeyframeCurve[] = [];
  const tgtX: KeyframeCurve[] = [];
  const tgtY: KeyframeCurve[] = [];
  const tgtZ: KeyframeCurve[] = [];
  const fovKeys: KeyframeCurve[] = [];
  const rollKeys: KeyframeCurve[] = [];

  for (const item of sorted) {
    const pos = toSakugraVec3(item.position, zUp);
    const tgt: Vec3 = item.target
      ? toSakugraVec3(item.target, zUp)
      : item.forward
        ? (() => {
            const f = toSakugraVec3(item.forward, zUp);
            return [pos[0] + f[0] * 5, pos[1] + f[1] * 5, pos[2] + f[2] * 5];
          })()
        : [0, 1.5, 0];
    const fov = resolveFovDeg(item);
    const roll = item.rollDeg ?? 0;

    posX.push({ frame: item.frame, value: pos[0] });
    posY.push({ frame: item.frame, value: pos[1] });
    posZ.push({ frame: item.frame, value: pos[2] });
    tgtX.push({ frame: item.frame, value: tgt[0] });
    tgtY.push({ frame: item.frame, value: tgt[1] });
    tgtZ.push({ frame: item.frame, value: tgt[2] });
    fovKeys.push({ frame: item.frame, value: fov });
    rollKeys.push({ frame: item.frame, value: roll });
  }

  return {
    camera: {
      position: [posX[0].value, posY[0].value, posZ[0].value],
      target: [tgtX[0].value, tgtY[0].value, tgtZ[0].value],
      fovDeg: fovKeys[0].value,
      rollDeg: rollKeys[0].value,
      near: track.near ?? 0.1,
      far: track.far ?? 80,
      tracks: {
        'position.x': posX,
        'position.y': posY,
        'position.z': posZ,
        'target.x': tgtX,
        'target.y': tgtY,
        'target.z': tgtZ,
        fovDeg: fovKeys,
        rollDeg: rollKeys,
      },
    },
    groundPlaneY: track.groundPlaneY ?? 0,
    ...(track.platePath ? { platePath: track.platePath } : {}),
    ...(track.plateSha256 ? { plateSha256: track.plateSha256 } : {}),
  };
}

export interface CameraArcWaypoint {
  readonly frame: number;
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fovDeg: number;
}

/** Catmull-Rom cubic interpolation for C1/C2-smooth curved camera arcs (zero linear kinks). */
function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1)
    + (-p0 + p2) * t
    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
    + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

/**
 * Build a continuous curved camera trajectory across frames `[fromFrame, toFrame]` with
 * paired eased spacing and a crisp settle hold at the end of the move.
 */
export function buildCurvedArcCamera(
  waypoints: readonly CameraArcWaypoint[],
  fromFrame: number,
  toFrame: number,
  settleHoldFrames = 4,
): PerspectiveCameraSpec {
  if (waypoints.length < 2) throw new Error('buildCurvedArcCamera requires at least 2 waypoints');
  const posX: KeyframeCurve[] = [];
  const posY: KeyframeCurve[] = [];
  const posZ: KeyframeCurve[] = [];
  const tgtX: KeyframeCurve[] = [];
  const tgtY: KeyframeCurve[] = [];
  const tgtZ: KeyframeCurve[] = [];
  const fovKeys: KeyframeCurve[] = [];

  const moveEnd = Math.max(fromFrame + 1, toFrame - settleHoldFrames);
  const segCount = waypoints.length - 1;

  for (let frame = fromFrame; frame <= toFrame; frame++) {
    const rawU = clamp01((frame - fromFrame) / Math.max(1, moveEnd - fromFrame));
    // Smooth eased progression along the entire spline so entrance & settle are organic.
    const eased = smoothstep(0, 1, rawU);
    const scaled = eased * segCount;
    const idx = Math.min(segCount - 1, Math.floor(scaled));
    const localT = scaled - idx;

    const w0 = waypoints[Math.max(0, idx - 1)];
    const w1 = waypoints[idx];
    const w2 = waypoints[Math.min(segCount, idx + 1)];
    const w3 = waypoints[Math.min(segCount, idx + 2)];

    posX.push({ frame, value: catmullRom(w0.position[0], w1.position[0], w2.position[0], w3.position[0], localT) });
    posY.push({ frame, value: catmullRom(w0.position[1], w1.position[1], w2.position[1], w3.position[1], localT) });
    posZ.push({ frame, value: catmullRom(w0.position[2], w1.position[2], w2.position[2], w3.position[2], localT) });
    tgtX.push({ frame, value: catmullRom(w0.target[0], w1.target[0], w2.target[0], w3.target[0], localT) });
    tgtY.push({ frame, value: catmullRom(w0.target[1], w1.target[1], w2.target[1], w3.target[1], localT) });
    tgtZ.push({ frame, value: catmullRom(w0.target[2], w1.target[2], w2.target[2], w3.target[2], localT) });
    fovKeys.push({ frame, value: catmullRom(w0.fovDeg, w1.fovDeg, w2.fovDeg, w3.fovDeg, localT) });
  }

  return {
    position: [posX[0].value, posY[0].value, posZ[0].value],
    target: [tgtX[0].value, tgtY[0].value, tgtZ[0].value],
    fovDeg: fovKeys[0].value,
    near: 0.1,
    far: 80,
    tracks: {
      'position.x': posX,
      'position.y': posY,
      'position.z': posZ,
      'target.x': tgtX,
      'target.y': tgtY,
      'target.z': tgtZ,
      fovDeg: fovKeys,
    },
  };
}

export interface BrutalistPlazaStageOptions {
  readonly width: number;
  readonly height: number;
  readonly camera: PerspectiveCameraSpec | StageCameraFrame;
  readonly frame: number;
  readonly groundY?: number;
  /** Beat-reactive atmosphere pulse in [0, 1]. */
  readonly pulse01?: number;
  /** Climax lock glow surge in [0, 1]. */
  readonly lock01?: number;
}

/**
 * Render a moody, rain-slicked dusk brutalist concrete plaza stage directly from the shared
 * 3D camera ray basis. Acts as the default stylized 3D backdrop when no real `PhotoPlate` or
 * `VideoPlate` is supplied, sharing the exact ground plane (`y = groundY`) and horizon line.
 */
export function renderBrutalistPlazaBackdrop(opts: BrutalistPlazaStageOptions): Uint8Array {
  const { width, height, frame } = opts;
  const groundY = opts.groundY ?? 0;
  const pulse = clamp01(opts.pulse01 ?? 0);
  const lock = clamp01(opts.lock01 ?? 0);
  const aspect = width / height;
  const camFrame: StageCameraFrame = 'viewProjection' in opts.camera
    ? opts.camera
    : stageCameraFrame(opts.camera, frame, aspect);
  const { camera: cam, basis } = camFrame;
  const tanHalfFov = sin(cam.fovDeg * DEG2RAD * 0.5) / cos(cam.fovDeg * DEG2RAD * 0.5);

  const rgba = new Uint8Array(width * height * 4);
  const camX = cam.position[0], camY = cam.position[1], camZ = cam.position[2];

  // Distant monolithic skyline silhouettes on the horizon (azimuthal blocks).
  const towers: readonly (readonly [angle: number, halfWidth: number, height: number, lit: number])[] = [
    [-0.92, 0.11, 0.24, 0.12],
    [-0.64, 0.08, 0.34, 0.2],
    [-0.36, 0.14, 0.19, 0.1],
    [0.28, 0.09, 0.31, 0.18],
    [0.58, 0.13, 0.22, 0.14],
    [0.95, 0.1, 0.28, 0.12],
  ];

  // Streetlamp / architectural uplight pole in background right-center for dusk atmosphere.
  const lampX = 5.4, lampZ = -7.8;

  for (let y = 0; y < height; y++) {
    const ndcY = 1 - ((y + 0.5) / height) * 2;
    const py = ndcY * tanHalfFov;
    for (let x = 0; x < width; x++) {
      const ndcX = ((x + 0.5) / width) * 2 - 1;
      const px = ndcX * tanHalfFov * aspect;

      // World ray direction for pixel (x, y)
      const rx = basis.forward[0] + basis.right[0] * px + basis.up[0] * py;
      const ry = basis.forward[1] + basis.right[1] * px + basis.up[1] * py;
      const rz = basis.forward[2] + basis.right[2] * px + basis.up[2] * py;
      const invLen = 1 / Math.sqrt(rx * rx + ry * ry + rz * rz);
      const dx = rx * invLen, dy = ry * invLen, dz = rz * invLen;

      let r = 0, g = 0, b = 0;

      if (dy < -1e-4 && camY > groundY) {
        // Intersect ray with concrete plaza ground plane y = groundY
        const t = (groundY - camY) / dy;
        const gx = camX + dx * t;
        const gz = camZ + dz * t;
        const fog = clamp01(1 - 1 / (1 + t * t * 0.0055));

        // Concrete architectural slab expansion joints (2.0m grid + subtle bevel highlight)
        const cellX = Math.abs(gx - Math.round(gx * 0.5) * 2);
        const cellZ = Math.abs(gz - Math.round(gz * 0.5) * 2);
        const joint = (cellX < 0.03 || cellZ < 0.03) ? 1 : 0;
        const subX = Math.abs(gx - Math.round(gx * 2) * 0.5);
        const subZ = Math.abs(gz - Math.round(gz * 2) * 0.5);
        const microJoint = (subX < 0.012 || subZ < 0.012) ? 0.35 : 0;

        // Deterministic wet-concrete sheen variation (subtle puddles catching twilight cobalt)
        const wave = 0.5 + 0.5 * sin(gx * 1.15 + sin(gz * 0.85) * 1.4) * cos(gz * 0.95 - gx * 0.4);
        const wet = smoothstep(0.45, 0.85, wave);

        // Warm architectural floodlight pool from distant lamp
        const lx = gx - lampX, lz = gz - lampZ;
        const lampDist2 = lx * lx + lz * lz;
        const lampPool = 1 / (1 + lampDist2 * 0.055) * (0.75 + 0.22 * pulse);

        // Center plaza architectural uplight glow (cool cobalt-slate rising into dusk fog)
        const centerDist2 = gx * gx + gz * gz;
        const centerUplight = 1 / (1 + centerDist2 * 0.08) * (0.65 + 0.2 * pulse + 0.35 * lock);

        const baseShade = 1 - joint * 0.42 - microJoint * 0.16;
        // Concrete slate base (#151922) + wet cobalt sky reflection + warm distant sodium glow
        r = (20 + wet * 8 + lampPool * 84 + centerUplight * (16 + lock * 38)) * baseShade;
        g = (23 + wet * 13 + lampPool * 48 + centerUplight * (24 + lock * 18)) * baseShade;
        b = (32 + wet * 24 + lampPool * 24 + centerUplight * (44 + lock * 14)) * baseShade;

        // Blend ground cleanly into dusk cobalt-charcoal horizon fog
        const fogR = 16 + pulse * 4 + lock * 12;
        const fogG = 20 + pulse * 3 + lock * 6;
        const fogB = 34 + pulse * 5 + lock * 8;
        r = r * (1 - fog) + fogR * fog;
        g = g * (1 - fog) + fogG * fog;
        b = b * (1 - fog) + fogB * fog;
      } else {
        // Dusk cobalt-ink sky gradient + distant brutalist monolith silhouettes + soft horizon mist
        const elev = clamp01(Math.max(0, dy) * 2.4);
        const horizonBand = clamp01(1 - elev * 1.85);
        const az = atan2(dx, -dz);

        // Deep midnight ink (#0B0E17) at zenith -> slate cobalt (#1B263F) with warm mist at horizon
        r = 11 + horizonBand * (16 + pulse * 6 + lock * 16);
        g = 14 + horizonBand * (20 + pulse * 4 + lock * 8);
        b = 24 + horizonBand * (32 + pulse * 7 + lock * 10);

        // Soft distant sodium atmospheric haze around background lamp azimuth
        const lampAz = atan2(lampX - camX, -(lampZ - camZ));
        const dAz = az - lampAz;
        const dEl = dy - 0.19;
        const lampHalo = 1 / (1 + (dAz * dAz * 26 + dEl * dEl * 38));
        r += lampHalo * (66 + pulse * 24);
        g += lampHalo * (38 + pulse * 12);
        b += lampHalo * (20 + pulse * 6);

        // Crisp distant brutalist skyline blocks (subtle silhouettes for depth)
        for (let i = 0; i < towers.length; i++) {
          const [tAz, tHw, tH, tLit] = towers[i];
          if (Math.abs(az - tAz) < tHw && dy >= -0.01 && dy < tH) {
            const rim = Math.abs(Math.abs(az - tAz) - tHw) < 0.004 || Math.abs(dy - tH) < 0.004 ? 1 : 0;
            r = 12 + rim * 16 * tLit;
            g = 15 + rim * 20 * tLit;
            b = 22 + rim * 34 * tLit;
            break;
          }
        }
      }

      // Subtle architectural vignette to frame negative space cleanly
      const vig = 1 - clamp01((ndcX * ndcX * 0.24 + ndcY * ndcY * 0.2) - 0.05) * 0.34;
      const o = (y * width + x) * 4;
      rgba[o] = Math.max(0, Math.min(255, Math.round(r * vig)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g * vig)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b * vig)));
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}
