import { atan2, clamp, clamp01, cos, detHash01, PI, qFromAxisAngle, qMul, sin, smoothstep, TAU, type Vec3 } from '@sakugra/contracts';
import { p1, p3, p4, p5, p6 } from '@sakugra/asset-vault';
import { computeThreePointShading, evalPerspectiveCamera, SURFACE_MATERIAL_PRESETS, type CartridgeGbuffer, type ResolvedLightRig } from '@sakugra/pixel-renderer';
import type { FilmFrameState } from './filmTimeline.ts';
import {
  TOURBILLON_FIT, TOURBILLON_REFERENCE_DEPTH, TOURBILLON_WORLD_WIDTH,
  evalMusicLockedTourbillonState, evalTourbillonCamera, evalTourbillonMusicPulse,
  shadeTourbillonMaterials, tourbillonZoomFraming,
  type TourbillonCameraPose, type TourbillonMusicPulse, type TourbillonStemDrive,
} from './tourbillonVaultSource.ts';
export {
  evalMusicLockedTourbillonState, evalTourbillonCamera, evalTourbillonMusicPulse,
  shadeTourbillonMaterials, tourbillonZoomFraming,
  type TourbillonCameraPose, type TourbillonMusicPulse, type TourbillonStemDrive,
};

export const FILM_VAULT_SUBJECTS = [
  'founder_bust',
  'penrose_totem',
  'peony_bouquet',
  'dreamscape_courtyard',
  'winged_victory_statue',
  'winged_victory_core',
  'stepped_plinth',
  'keystone_arch',
  'crystal_obelisk_shards',
  'crystal_obelisk_shards_fg',
  'cordless_drill_internals',
  'cordless_drill_shell',
  'bicycle_freehub_internals',
  'bicycle_freehub_shell',
  'tourbillon_internals',
  'tourbillon_bridge_shell',
  'peony_bouquet_macro',
  'peony_bouquet_macro_silhouette',
  'peony_bouquet_macro_stamen_mask',
  'peony_bouquet_macro_loop',
  'peony_bouquet_macro_loop_silhouette',
  'peony_bouquet_macro_loop_stamen_mask',
  'peony_bouquet_silhouette',
  'peony_bouquet_stamen_mask',
] as const;
export type FilmVaultSubject = (typeof FILM_VAULT_SUBJECTS)[number];
export const isFilmVaultSource = (cast: string): cast is FilmVaultSubject => FILM_VAULT_SUBJECTS.includes(cast as FilmVaultSubject);

const degrees = 180 / Math.PI;
/** Frame fill for the Winged Victory orbit rasters at the 6 m / 38 degree reference stage camera. */
const WV_FRAME = 0.74;

/** Drill orbit centre inside `rasterizeCordlessDrillGbuffer`. */
const DRILL_CENTER = [0.05, -0.42, 0] as const;
/** Stage reference depth (m) and the world width of a full-frame stage plane at that depth (matches `drillTeardownPixelsPerUnit`). */
const DRILL_REFERENCE_DEPTH = 6.8;
const DRILL_WORLD_WIDTH = 2 * DRILL_REFERENCE_DEPTH * Math.tan(38 * Math.PI / 360) * 9 / 16;
/** Raster frame width relative to the stage plane (> 1 leaves margin so the whole drill clears every edge). */
const DRILL_FIT = 1.25;
/** Raster-space lift (m) that keeps the drill clear of the lower-third callout band. */
const DRILL_LIFT = 0.35;
/** 1 = fully cancel the stage's dolly growth on the plane (constant apparent size); 0 = let it push in unchecked. */
const DRILL_DOLLY_COUNTER = 1;

/** Freehub stage: 5.1 m / 38 degree camera; the hub shell disc fills ~68% of the 9:16 width, centred in the 25..76% HUD band. */
const FREEHUB_REFERENCE_DEPTH = 5.1;
const FREEHUB_WORLD_WIDTH = 2 * FREEHUB_REFERENCE_DEPTH * Math.tan(38 * Math.PI / 360) * 9 / 16;
const FREEHUB_FILL = 0.68;
/** Raster frame width relative to the stage plane: disc diameter / (fill x plane width). */
const FREEHUB_FIT = 2 * p6.FREEHUB_GEOM.hubShellOuterR / (FREEHUB_FILL * FREEHUB_WORLD_WIDTH);

/**
 * Hero-centre framing for circular / cutaway mechanisms rasterized onto a stage plane at the world origin.
 * The plane point on the optical axis is the camera target, so that offset is pre-compensated to keep the subject on the
 * axis, and the ortho frame widens by the stage's own dolly so the plane never outgrows the frame. `fit` = raster width /
 * plane width (> 1 leaves margin); `lift` raises the subject in raster units.
 */
function heroCenterFraming(
  cam: { yaw: number; pitch: number; target: readonly number[]; distance: number }, width: number, height: number,
  stage: { referenceDepth: number; planeWorldWidth: number; fit: number; lift: number },
) {
  const [tx, ty] = cam.target;
  const [sy, cy, sp, cp] = [Math.sin(cam.yaw), Math.cos(cam.yaw), Math.sin(cam.pitch), Math.cos(cam.pitch)];
  const planeWidth = stage.planeWorldWidth * (width / height) / (9 / 16);
  const dolly = stage.referenceDepth / cam.distance;
  const cameraWidth = planeWidth * dolly ** DRILL_DOLLY_COUNTER * stage.fit;
  const k = cameraWidth / planeWidth; // world units spanned per raster unit on the plane
  const targetOffset: [number, number, number] = [-(tx * cy + ty * -sp * sy) * k, -(ty * cp) * k - stage.lift, -(tx * -sy + ty * -sp * cy) * k];
  return { cameraWidth, targetOffset };
}

/** Hero-centre framing for the freehub stage; shared with the film's spark plate so VFX land on the rendered steel. */
export function freehubHeroFraming(
  cam: { yaw: number; pitch: number; target: readonly number[]; distance: number }, width: number, height: number,
) {
  return heroCenterFraming(cam, width, height, { referenceDepth: FREEHUB_REFERENCE_DEPTH, planeWorldWidth: FREEHUB_WORLD_WIDTH, fit: FREEHUB_FIT, lift: 0 });
}

/** Hero-centre framing for Calibre I Tourbillon (kept for compatibility; delegates to `tourbillonZoomFraming`). */
export function tourbillonHeroFraming(
  cam: { yaw: number; pitch: number; target: readonly number[]; distance: number }, width: number, height: number,
) {
  return heroCenterFraming(cam, width, height, {
    referenceDepth: TOURBILLON_REFERENCE_DEPTH,
    planeWorldWidth: TOURBILLON_WORLD_WIDTH,
    fit: TOURBILLON_FIT,
    lift: -0.06,
  });
}

function projection(state: FilmFrameState) {
  const shot = state.shot;
  const legacy = shot.camera;
  const camera = shot.perspectiveCamera
    ? evalPerspectiveCamera(shot.perspectiveCamera, state.frame)
    : { ...legacy, fovDeg: legacy.fov };
  const dx = camera.position[0] - camera.target[0];
  const dy = camera.position[1] - camera.target[1];
  const dz = camera.position[2] - camera.target[2];
  const yaw = atan2(dx, dz);
  const pitch = atan2(dy, Math.hypot(dx, dz));
  const scale = clamp(camera.fovDeg / 40 * Math.hypot(dx, dy, dz) / 4, 0.25, 4);
  return { yaw, pitch, scale, target: camera.target, distance: Math.hypot(dx, dy, dz) };
}

/** The stage billboard sits on the shot's camera target, so the target also shifts the orbit centre (metres). */
const SCENE_ORBIT_TARGET = [0, 1.78, -0.25] as const;

// The plinth is the vaulted p4 stepped dais (top step y = 0.36) lowered onto the statue's own ground plane at y = 0 and
// scaled to the statue's pedestal. Triangles below the dais or past its third step (island slab, mast, rubble) are dropped, not rebuilt.
const DAIS_TOP = 0.36;
const DAIS_KEEP_RADIUS = 2.5;
const DAIS_SCALE = 0.5;
const PLINTH_PALETTE: readonly (readonly [number, number, number])[] = Array.from({ length: 9 }, () => [168, 162, 150] as const);
let plinthMesh: p1.Mesh | undefined;
function steppedPlinthMesh(): p1.Mesh {
  if (plinthMesh) return plinthMesh;
  const src = p4.newMesh();
  p4.buildStatic(src, 7);
  const luma = (a: number) => (((a >> 16) & 255) * 0.3 + ((a >> 8) & 255) * 0.59 + (a & 255) * 0.11) / 255;
  const keep: number[] = [];
  for (let t = 0; t < src.idx.length / 3; t++) {
    const inside = [0, 1, 2].every((k) => { const v = src.idx[t * 3 + k] * 3; return Math.hypot(src.pos[v], src.pos[v + 2]) <= DAIS_KEEP_RADIUS && src.pos[v + 1] >= -1e-6; });
    if (inside) keep.push(t);
  }
  const pos = Float64Array.from(src.pos, (v, i) => (i % 3 === 1 ? v - DAIS_TOP : v) * DAIS_SCALE);
  return plinthMesh = {
    pos, nrm: Float64Array.from(src.nrm), idx: Uint32Array.from(keep.flatMap((t) => [src.idx[t * 3], src.idx[t * 3 + 1], src.idx[t * 3 + 2]])),
    part: Uint8Array.from(keep, (t) => src.part[t]), tone: Float32Array.from(keep, (t) => luma(src.albedo[t])),
    emit: Float32Array.from(keep, (t) => src.emit[t] / 255),
  };
}

// Vaulted p3 masonry keystone arch + lathe columns placed deep behind the statue with atmospheric stone falloff.
const ARCH_SCALE = 1.18;
const ARCH_OFFSET: Vec3 = [0, -0.3, -2.6];
const ARCH_PALETTE: readonly (readonly [number, number, number])[] = [
  [76, 86, 106], [84, 94, 114], [108, 120, 142], [74, 84, 102], [218, 122, 104], [148, 174, 208],
];
let archMeshes: readonly p1.Mesh[] | undefined;
function keystoneArchMeshes(): readonly p1.Mesh[] {
  if (archMeshes) return archMeshes;
  const rgbLuma = (c: readonly [number, number, number]) => (c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11) / 255;
  const out: p1.Mesh[] = [];
  for (const sm of p3.buildArchitecture()) {
    if (sm.name === 'plinth') continue; // statue already uses vaulted stepped_plinth
    const baseTone = rgbLuma(sm.albedo);
    const isColumn = sm.name.startsWith('column_');
    if (sm.normals) {
      const pos = new Float64Array(sm.positions.length);
      for (let i = 0; i < pos.length; i += 3) {
        pos[i] = sm.positions[i] * ARCH_SCALE + ARCH_OFFSET[0];
        pos[i + 1] = sm.positions[i + 1] * ARCH_SCALE + ARCH_OFFSET[1];
        pos[i + 2] = sm.positions[i + 2] * ARCH_SCALE + ARCH_OFFSET[2];
      }
      const nt = sm.indices.length / 3;
      const tone = new Float32Array(nt);
      for (let t = 0; t < nt; t++) {
        const a = sm.indices[t * 3] * 3;
        const hFactor = clamp(pos[a + 1] / 3.8, 0, 1);
        tone[t] = baseTone * (isColumn ? 0.42 + 0.34 * hFactor : 0.52 + 0.42 * hFactor);
      }
      out.push({
        pos, nrm: Float64Array.from(sm.normals), idx: Uint32Array.from(sm.indices),
        part: new Uint8Array(nt).fill(sm.partId), tone, emit: new Float32Array(nt),
      });
    } else {
      // Expand flat-shaded voussoirs and piers per triangle so stone facets stay razor-crisp.
      const nt = sm.indices.length / 3;
      const pos = new Float64Array(nt * 9);
      const nrm = new Float64Array(nt * 9);
      const idx = new Uint32Array(nt * 3);
      const part = new Uint8Array(nt).fill(sm.partId);
      const tone = new Float32Array(nt);
      for (let t = 0; t < nt; t++) {
        const i0 = sm.indices[t * 3] * 3, i1 = sm.indices[t * 3 + 1] * 3, i2 = sm.indices[t * 3 + 2] * 3;
        const ax = sm.positions[i0] * ARCH_SCALE + ARCH_OFFSET[0], ay = sm.positions[i0 + 1] * ARCH_SCALE + ARCH_OFFSET[1], az = sm.positions[i0 + 2] * ARCH_SCALE + ARCH_OFFSET[2];
        const bx = sm.positions[i1] * ARCH_SCALE + ARCH_OFFSET[0], by = sm.positions[i1 + 1] * ARCH_SCALE + ARCH_OFFSET[1], bz = sm.positions[i1 + 2] * ARCH_SCALE + ARCH_OFFSET[2];
        const cx = sm.positions[i2] * ARCH_SCALE + ARCH_OFFSET[0], cy = sm.positions[i2 + 1] * ARCH_SCALE + ARCH_OFFSET[1], cz = sm.positions[i2 + 2] * ARCH_SCALE + ARCH_OFFSET[2];
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const o = t * 9;
        pos[o] = ax; pos[o + 1] = ay; pos[o + 2] = az;
        pos[o + 3] = bx; pos[o + 4] = by; pos[o + 5] = bz;
        pos[o + 6] = cx; pos[o + 7] = cy; pos[o + 8] = cz;
        for (let k = 0; k < 3; k++) {
          nrm[o + k * 3] = nx; nrm[o + k * 3 + 1] = ny; nrm[o + k * 3 + 2] = nz;
          idx[t * 3 + k] = t * 3 + k;
        }
        const my = (ay + by + cy) / 3;
        const mx = (ax + bx + cx) / 3;
        // Atmospheric falloff: upper arch intrados catches cathedral raking backlight; outer/lower stone recedes.
        const heightLift = clamp((my + 0.3) / 4.4, 0, 1);
        const innerFocus = 1 - clamp((Math.abs(mx) - 1.5) / 3.0, 0, 0.45);
        tone[t] = baseTone * (0.48 + 0.46 * heightLift) * innerFocus;
      }
      out.push({ pos, nrm, idx, part, tone, emit: new Float32Array(nt) });
    }
  }
  return archMeshes = out;
}

// Vaulted p4 pre-fractured crystal obelisk shards: one shared set split by view depth about the statue axis, so
// `crystal_obelisk_shards` (behind the statue) and `crystal_obelisk_shards_fg` (in front) interleave with the hero.
// Slow zero-g drift in the intro, locked stillness under the wing flash cut, then a real shatter on the 4.4 s drop:
// every shard bursts out of the statue's own chest, overshoots past its ring and is drawn back into a vortex.
const SHARD_VACUUM_FRAME = 256;
const SHARD_DROP_FRAME = 264;
const SHARD_LIFT_FRAME = 540;
const SHARD_TAIL_FRAME = 786;
const SHARD_COUNT = 48;
/** Vault obelisk shards at 62% so they read as glass fragments of the statue, not slabs. */
const SHARD_SCALE = 0.62;
const STATUE_AXIS_Z = -0.25;
const SHARD_PALETTE: readonly (readonly [number, number, number])[] = [
  [180, 194, 214], [180, 194, 214], [180, 194, 214], [180, 194, 214],
  [246, 222, 176], // part 4: warm gilt tips after the drop (matches the statue's gold hilt)
  [208, 224, 244], // part 5 (PART.crystal): cool silver crystal shafts
  [180, 194, 214], [180, 194, 214], [180, 194, 214],
];
let cachedShardDefs: readonly p4.ShardDef[] | undefined;
function shardDefs(): readonly p4.ShardDef[] {
  return cachedShardDefs ??= p4.buildShards(138).map((d) => ({
    ...d, radius: d.radius * SHARD_SCALE, corners: d.corners.map((c): Vec3 => [c[0] * SHARD_SCALE, c[1] * SHARD_SCALE, c[2] * SHARD_SCALE]),
  }));
}

/** Shard clock: frozen under the wing flash cut, quarter speed in the settle tail. */
export function shardClock(frame: number): number {
  if (frame >= SHARD_VACUUM_FRAME && frame < SHARD_DROP_FRAME) return SHARD_VACUUM_FRAME;
  return frame >= SHARD_TAIL_FRAME ? SHARD_TAIL_FRAME + (frame - SHARD_TAIL_FRAME) * 0.25 : frame;
}

function buildCrystalShardsMesh(frame: number, plane: 'back' | 'front', yaw: number): p1.Mesh {
  const defs = shardDefs();
  const t = shardClock(frame);
  const dropped = frame >= SHARD_DROP_FRAME;
  const df = Math.max(0, t - SHARD_DROP_FRAME);
  const lift = smoothstep(SHARD_LIFT_FRAME, SHARD_LIFT_FRAME + 48, t);
  const release = 1 - Math.exp(-df / 5); // explosive release out of the statue
  const overshoot = 0.95 * Math.exp(-df / 45); // flung past the ring, then drawn back
  const glow = dropped ? Math.round(clamp(80 + 175 * Math.exp(-df / 18) + 40 * lift, 0, 255)) : 60;
  // Ground-plane forward of the shared orbit camera (p5.orbitCamera): depth > 0 is behind the statue axis.
  const fx = -sin(yaw), fz = -cos(yaw);
  const m = p4.newMesh();
  const luma = (a: number) => (((a >> 16) & 255) * 0.3 + ((a >> 8) & 255) * 0.59 + (a & 255) * 0.11) / 255;

  for (let k = 0; k < SHARD_COUNT; k++) {
    const d = defs[k];
    const phase = (k * 1.6180339887) % TAU;
    const dir = k % 3 === 0 ? -1 : 1;
    const rBase = 1.35 + (k % 9) * 0.13;
    const yBase = 0.5 + ((k * 29) % SHARD_COUNT) / (SHARD_COUNT - 1) * 3.1;
    const angle = (k / SHARD_COUNT) * TAU + phase * 0.35 + Math.min(t, SHARD_DROP_FRAME) * 0.0022 * dir + df * (0.011 + 0.008 * lift) * dir;
    const ringY = yBase + 0.1 * sin(t * 0.03 + phase) + 0.22 * lift;
    const coreY = 1.55 + 0.25 * sin(phase * 3);
    const r = dropped ? 0.16 + (rBase + overshoot * (0.6 + 0.4 * sin(phase * 2)) - 0.16) * release : rBase;
    const y = dropped ? coreY + (ringY - coreY) * release : ringY;
    const x = cos(angle) * r;
    const z = STATUE_AXIS_Z + sin(angle) * r;
    if ((x * fx + (z - STATUE_AXIS_Z) * fz > 0) !== (plane === 'back')) continue;
    const spin = phase + t * (dropped ? 0.02 + 0.012 * lift : 0.007) * dir + (dropped ? 2.4 * release : 0);
    const q = qMul(qFromAxisAngle([0, 1, 0], spin), qFromAxisAngle([0.78, 0.35, 0.52], phase * 1.7 + spin * 0.65));
    const prevTris = m.part.length;
    p4.shardInto(m, d, [x, y, z], q, glow);
    if (dropped && d.tip && frame < SHARD_TAIL_FRAME) for (let i = prevTris; i < m.part.length; i++) m.part[i] = 4;
  }

  return {
    pos: Float64Array.from(m.pos),
    nrm: Float64Array.from(m.nrm),
    idx: Uint32Array.from(m.idx),
    part: Uint8Array.from(m.part),
    tone: Float32Array.from(m.albedo, (a) => clamp(luma(a) * (dropped ? 1.08 : 0.92), 0, 1)),
    emit: Float32Array.from(m.emit, (e) => e / 255),
  };
}

/** Solid statue forms only (gilt hilt, blade, fuller, garnet heart, grip): rendered under the glass statue so the
 * optical pass refracts them where they sit inside or behind clear crystal. */
const WV_SOLID_PARTS = new Set([4, 8, 9, 11, 12]);
let wvCore: readonly p1.Mesh[] | undefined;
function wingedVictoryCoreMeshes(): readonly p1.Mesh[] {
  return wvCore ??= p6.buildWingedVictoryMeshes().flatMap((m) => {
    const keep: number[] = [];
    for (let t = 0; t < m.part.length; t++) if (WV_SOLID_PARTS.has(m.part[t])) keep.push(t);
    if (!keep.length) return [];
    return [{
      pos: m.pos, nrm: m.nrm, idx: Uint32Array.from(keep.flatMap((t) => [m.idx[t * 3], m.idx[t * 3 + 1], m.idx[t * 3 + 2]])),
      part: Uint8Array.from(keep, (t) => m.part[t]), tone: Float32Array.from(keep, (t) => m.tone[t]), emit: Float32Array.from(keep, (t) => m.emit[t]),
    }];
  });
}

/** Garnet heart (`WV_PART.HEART` = 11) reads as a lit solid inside the clear glass: lift its base tone. */
function solidHeart(g: CartridgeGbuffer): CartridgeGbuffer {
  if (!g.partIds) return g;
  const rgba = g.diffuseRgba.slice();
  for (let p = 0; p < g.partIds.length; p++) {
    if (g.partIds[p] !== 11) continue;
    rgba[p * 4] = Math.min(255, Math.round(rgba[p * 4] * 1.45));
    rgba[p * 4 + 1] = Math.min(255, Math.round(rgba[p * 4 + 1] * 1.2));
    rgba[p * 4 + 2] = Math.min(255, Math.round(rgba[p * 4 + 2] * 1.25));
  }
  return { ...g, diffuseRgba: rgba };
}

const gbufferMemo = new Map<string, CartridgeGbuffer>();
const BLOOM_KEYS = [
  [0, 0.62], [540, 0.72], [975, 0.78], [989, 0.76], [1025, 1.02], [1070, 1.0], [1260, 1.0], [1439, 0.94],
] as const;

export function paeoniaBloomOpen(frame: number, loop = false): number {
  if (loop) return 0.78 + 0.22 * (0.5 - 0.5 * cos(TAU * (frame % 1440) / 1440));
  for (let i = 1; i < BLOOM_KEYS.length; i++) {
    const [end, open] = BLOOM_KEYS[i];
    if (frame > end) continue;
    const [start, closed] = BLOOM_KEYS[i - 1];
    return closed + (open - closed) * smoothstep(start, end, frame);
  }
  return BLOOM_KEYS[BLOOM_KEYS.length - 1][1];
}

let macroPeonyMemo: { key: string; gbuffer: ReturnType<typeof p5.rasterizePeonyGbuffer> } | undefined;
/** Stage layers that share one subject and camera (a hero layer plus its halation accent) rasterize it once. */
function memoized(key: string, make: () => CartridgeGbuffer): CartridgeGbuffer {
  let hit = gbufferMemo.get(key);
  if (!hit) {
    if (gbufferMemo.size >= 8) gbufferMemo.clear();
    gbufferMemo.set(key, hit = make());
  }
  return hit;
}

export function renderFilmVaultSource(castRef: string, state: FilmFrameState, width: number, height: number): CartridgeGbuffer | undefined {
  const { yaw, pitch, scale, target, distance } = projection(state);
  const key = (name: string, extra = '') => `${name}:${yaw}:${pitch}:${scale}:${target.join(',')}:${width}x${height}:${extra}`;
  const baseWidth = Math.max(3.25, 3.8 * width / height) * scale * WV_FRAME;
  const [tx, ty, tz] = SCENE_ORBIT_TARGET;
  // One shared orthographic orbit camera for every Glass Saint kit (statue, plinth, arch, shards): coherent parallax.
  const shared = () => p5.orbitCamera([tx + target[0], ty + target[1], tz + target[2]], yaw, pitch, baseWidth, 14);
  switch (castRef) {
    case 'winged_victory_statue':
      return memoized(key(castRef), () => solidHeart(p6.rasterizeWingedVictoryGbuffer(width, height, {
        yawRad: yaw, pitchRad: pitch, cameraWidth: baseWidth, targetOffset: target,
      })));
    case 'winged_victory_core':
      return memoized(key(castRef), () => solidHeart(p5.rasterizeKit(wingedVictoryCoreMeshes(), p6.WINGED_VICTORY_PALETTE, shared(), width, height)));
    case 'stepped_plinth':
      return memoized(key(castRef), () => p5.rasterizeKit([steppedPlinthMesh()], PLINTH_PALETTE, shared(), width, height));
    case 'keystone_arch':
      return memoized(key(castRef), () => p5.rasterizeKit(keystoneArchMeshes(), ARCH_PALETTE, shared(), width, height));
    case 'crystal_obelisk_shards':
    case 'crystal_obelisk_shards_fg': {
      const plane = castRef === 'crystal_obelisk_shards' ? 'back' : 'front';
      return memoized(key(castRef, String(shardClock(state.frame))), () =>
        p5.rasterizeKit([buildCrystalShardsMesh(state.frame, plane, yaw)], SHARD_PALETTE, shared(), width, height));
    }
    case 'cordless_drill_internals':
    case 'cordless_drill_shell': {
      const { cameraWidth, targetOffset } = heroCenterFraming(
        { yaw, pitch, target, distance }, width, height, { referenceDepth: DRILL_REFERENCE_DEPTH, planeWorldWidth: DRILL_WORLD_WIDTH, fit: DRILL_FIT, lift: DRILL_LIFT },
      );
      return memoized(key(castRef, `${state.frame}:${distance}`), () => p6.rasterizeCordlessDrillGbuffer(width, height, p6.evalDrillKinematics(state.frame), {
        layer: castRef === 'cordless_drill_shell' ? 'shell' : 'internals', yawRad: yaw, pitchRad: pitch, cameraWidth, targetOffset,
      }));
    }
    case 'bicycle_freehub_internals':
    case 'bicycle_freehub_shell': {
      const { cameraWidth, targetOffset } = freehubHeroFraming({ yaw, pitch, target, distance }, width, height);
      return memoized(key(castRef, `${state.frame}:${distance}`), () => p6.rasterizeFreehubGbuffer(width, height, p6.evalFreehubKinematics(state.frame), {
        layer: castRef === 'bicycle_freehub_shell' ? 'shell' : 'internals', yawRad: yaw, pitchRad: pitch, cameraWidth, targetOffset,
      }));
    }
    case 'tourbillon_internals':
    case 'tourbillon_bridge_shell': {
      const pose = evalTourbillonCamera(state.frame);
      const { cameraWidth, targetOffset } = tourbillonZoomFraming(pose, width, height);
      return memoized(key(castRef, `${state.frame}:${pose.zoom.toFixed(4)}`), () => p6.rasterizeTourbillonGbuffer(width, height, evalMusicLockedTourbillonState(state.frame), {
        layer: castRef === 'tourbillon_bridge_shell' ? 'bridge' : 'internals', yawRad: pose.yaw, pitchRad: pose.pitch, cameraWidth, targetOffset,
      }));
    }
    case 'founder_bust':
      return p5.rasterizeFounderBustGbuffer(width, height, {
        yawRad: 0.28 + yaw, pitchRad: 0.08 + pitch, cameraWidth: Math.max(1.3, 2 * width / height) * scale,
      });
    case 'peony_bouquet':
      return p5.rasterizePeonyGbuffer(width, height, { yawRad: yaw, pitchRad: 0.18 + pitch, swayPhase: state.shotProgress });
    case 'peony_bouquet_macro':
    case 'peony_bouquet_macro_silhouette':
    case 'peony_bouquet_macro_stamen_mask':
    case 'peony_bouquet_macro_loop':
    case 'peony_bouquet_macro_loop_silhouette':
    case 'peony_bouquet_macro_loop_stamen_mask':
    case 'peony_bouquet_silhouette':
    case 'peony_bouquet_stamen_mask': {
      const loopFrame = state.frame % 1440;
      const phase = TAU * (loopFrame / 1440);
      const loop = castRef.includes('_loop');
      const bloomOpen = paeoniaBloomOpen(state.frame, loop);
      const perspective = state.shot.perspectiveCamera !== undefined;
      const conservatory = state.shot.camera.id?.startsWith('paeonia_conservatory_') ?? false;
      const macroKey = key('peony_bouquet_macro', `${loopFrame}:${loop}:${bloomOpen}:${perspective}:${distance}:${conservatory}`);
      if (macroPeonyMemo?.key !== macroKey) {
        macroPeonyMemo = { key: macroKey, gbuffer: p5.rasterizePeonyGbuffer(width, height, {
          swayPhase: phase, petalFlex: sin(phase), yawRad: yaw, pitchRad: pitch,
          bloomOpen,
          ...(conservatory ? {
            highRes: true,
            includeUrn: true,
            cameraWidth: 8.65 * scale * (width / height) / (16 / 9),
            perspectiveDistance: distance * 3.8,
            targetOffset: [target[0], target[1] + 0.6, target[2]],
          } : perspective ? {
            pitchRad: pitch + 0.16,
            cameraWidth: 8.65 * scale * (width / height) / (16 / 9),
            perspectiveDistance: distance * 2.4,
            targetOffset: [target[0], target[1] + 0.6, target[2]],
          } : {
            cameraWidth: Math.max(4.4, 5.8 * scale),
            targetOffset: [target[0] - 1.15, target[1] + 0.35, target[2]],
          }),
        }) };
      }
      const macro = macroPeonyMemo.gbuffer;
      if (castRef === 'peony_bouquet_macro' || castRef === 'peony_bouquet_macro_loop') return macro;
      const diffuseRgba = new Uint8Array(macro.diffuseRgba.length);
      if (castRef.endsWith('_silhouette')) {
        for (let o = 0; o < diffuseRgba.length; o += 4) {
          if (macro.diffuseRgba[o + 3] > 0) diffuseRgba.fill(255, o, o + 4);
        }
      } else {
        const { partIds, normalRgba } = macro;
        for (let k = 0; k < partIds.length; k++) {
          if (partIds[k] !== p5.PEONY_PART.STAMEN) continue;
          const o = k * 4;
          // rasterizeKit always writes the camera-space normal pass.
          const facing = Math.max(0, normalRgba![o + 2] / 127.5 - 1);
          diffuseRgba[o] = Math.round(255 * facing);
          diffuseRgba[o + 1] = Math.round(224 * facing);
          diffuseRgba[o + 2] = Math.round(130 * facing);
          diffuseRgba[o + 3] = 255;
        }
      }
      return { ...macro, diffuseRgba };
    }
    case 'dreamscape_courtyard':
      return p5.rasterizeDreamscapeGbuffer(width, height, { yawDeg: 18 + yaw * degrees, pitchDeg: 24 + pitch * degrees, shadow: false });
    case 'penrose_totem': {
      const { design } = p5.buildPenroseTotemSpec();
      const k = Math.min(width / design.w, height / design.h) / scale;
      return p5.renderPenroseTotemGbuffer(width, height, {
        phase: state.shotProgress, view: { k, ox: (width - design.w * k) / 2 + width * yaw, oy: (height - design.h * k) / 2 },
      });
    }
  }
}

const { STEM, LEAF, CRIMSON, STAMEN, ROSE, IVORY, CORAL, MAGENTA, BLUSH, SEPAL, VEIN, PISTIL, URN, COLLAR } = p5.PEONY_PART;
const CONSERVATORY_PIGMENTS: Readonly<Record<number, Vec3>> = {
  [STEM]: [51, 66, 49], [LEAF]: [55, 83, 51], [CRIMSON]: [142, 37, 58], [STAMEN]: [206, 152, 58],
  [ROSE]: [211, 111, 129], [IVORY]: [246, 226, 188], [CORAL]: [177, 62, 73],
  [MAGENTA]: [157, 54, 87], [BLUSH]: [232, 177, 165], [SEPAL]: [87, 96, 56], [VEIN]: [130, 143, 86],
  [PISTIL]: [169, 145, 63], [URN]: [54, 50, 52], [COLLAR]: [162, 120, 60],
};

/** Continuous material tones under the B09 stipple and its isolated stamen bloom. */
export function shadePaeoniaMaterials(
  g: CartridgeGbuffer, rig: ResolvedLightRig,
  materials: Readonly<Record<number, { materialRef: keyof typeof SURFACE_MATERIAL_PRESETS }>>,
  frame: number, waterline?: number,
): Uint8Array {
  const { width, height, diffuseRgba, normalRgba, partIds } = g;
  const rgba = new Uint8Array(diffuseRgba.length);
  const normal: Vec3 = [0, 0, 1];
  const light = { rgb: [0, 0, 0] as Vec3, rim: 0, luma: 0 };
  const key = rig.key?.direction ?? [-0.65, 0.56, 0.49];
  const half = p5.v3unit(p5.v3add(key, [0, 0, 1]));
  let urnFoot = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (!diffuseRgba[o + 3]) continue;
    const part = partIds![i];
    const pigment = CONSERVATORY_PIGMENTS[part];
    const preset = SURFACE_MATERIAL_PRESETS[materials[part]?.materialRef ?? 'matte_paper'];
    for (let c = 0; c < 3; c++) normal[c] = normalRgba![o + c] / 127.5 - 1;
    const x = i % width, y = Math.floor(i / width);
    const grain = detHash01(x, y, 809) - 0.5;
    const shadow = 0.72 + 0.28 * normal[2];
    computeThreePointShading(normal, shadow, rig, light);
    const specular = Math.max(0, p5.v3dot(normal, half)) ** (part === URN ? 19 : 28) * preset.specular;
    const sheen = (1 - clamp01(normal[2])) ** 2 * preset.rim * 0.40;
    const fiber = grain * (part === URN ? 5 : 2);
    const gold = part === STAMEN ? 0.08 : 0;
    for (let c = 0; c < 3; c++) {
      const irradiance = Math.sqrt(clamp01(light.rgb[c])) * (0.95 + 0.18 * preset.contrast);
      const color = pigment[c] * (0.19 + 0.18 * normal[2] + irradiance + 0.24 * preset.toneOffset + gold);
      rgba[o + c] = Math.round(Math.min(255, color + (specular + sheen) * [245, 203, 158][c] + fiber));
    }
    rgba[o + 3] = 255;
    if (part === URN) urnFoot = Math.max(urnFoot, y);
  }
  if (waterline !== undefined && urnFoot > height * 0.55 && urnFoot < height * 0.91) {
    const phase = TAU * frame / 1439;
    const floor = Math.max(urnFoot + 1, Math.floor(waterline * height));
    for (let y = floor; y < height; y++) {
      const d = (y - floor) / Math.max(1, height - floor);
      const row = Math.max(0, urnFoot - Math.round((y - floor) * 4.4));
      const wave = Math.round(width * (0.0008 + 0.0032 * d) * sin(d * 112 - 6 * phase));
      const reflection = 0.40 * (1 - smoothstep(0, 1, d)) * (0.76 + 0.24 * cos(d * 130 + 5 * phase));
      for (let x = Math.floor(width * 0.37); x < width; x++) {
        const o = (y * width + x) * 4;
        const sx = clamp(x + wave, 0, width - 1);
        const so = (row * width + sx) * 4;
        if (rgba[o + 3] || !rgba[so + 3]) continue;
        rgba[o] = rgba[so];
        rgba[o + 1] = rgba[so + 1];
        rgba[o + 2] = rgba[so + 2];
        rgba[o + 3] = Math.round(255 * reflection);
      }
    }
  }
  return rgba;
}
