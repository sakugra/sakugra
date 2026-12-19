/** Sakugra v4.1 Cinema Sequencer Rig+Cloth & Blender 5.3 AOV Backends (detMath only, zero AI pixels). */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BASE_TICK_MS, CINEMA_MAX_ACCENT_CARTRIDGES, DEG2RAD, FrameSceneBuilder, OCCLUSION_GROUP,
  PALETTES, PART_CLASS, RAMP_SPECS, STYLE_CARTRIDGE_BY_ID, TAU, TRI_FLAG, canonicalJson,
  clamp, clamp01, cos, decodePng, detHash01, drawVectorTextRgba, hexToRgbTuple, qFromAxisAngle,
  sha256Hex, sin, utf8,
  type CinemaBlenderAovSource, type CinemaRenderedPasses, type CinemaRigClothSource,
  type CompanionEnvironmentMode, type EvaluatedCinemaSequenceCamera, type FrameScene,
  type MotionClip, type PosedRigTrack, type Quat, type RampSpec, type RigPreset, type Vec3, type WeaponSpec,
} from '@sakugra/contracts';
import { p2 } from '@sakugra/asset-vault';
import { buildSanitizedBlenderEnv, probeBlenderHealthSanitized } from '@sakugra/cinema-gpu/blender-orchestrator';
import { buildTwinStreamerScarfPieces, createStatelessCloth, statelessInputsFromRigTrack, type StatelessClothPieceSpec, type StatelessClothSolver } from '@sakugra/cloth-sim';
import { applyStyleCartridgeToGbuffer, gradePlateForDetail, renderUnifiedScene, type UnifiedMeshAssetData, type UnifiedSceneDoc, type UnifiedSceneNode } from '@sakugra/pixel-renderer';
import { GAMEPLAY_STATES, PART, WEAPONS, appendBody, appendCharacter, appendWeapon, boneXf, capsuleManPreset, castRig, gameplayClip, poseTrack, presetScale, toWorld, tracerBlade, type CastExtras, type GameplayState } from '@sakugra/rig-core';
import { buildEnhancedLipSyncTimeline, runBlenderExecRecipe } from '../mcp/v4BlenderAndRigExtras.ts';
import { applyAccentOpticPass, applySignalModToFrame, deriveShadowAndClayPasses, extractPartIdsFromMaskRgba, type CinemaSignalModValues } from './cinemaSequenceTransitions.ts';
import { FILM_INK, FILM_PAPER, FILM_VERMILION } from './filmTimeline.ts';

export interface CinemaBackendRenderCtx {
  readonly width: number; readonly height: number; readonly frame: number; readonly localFrame: number;
  readonly shotFrames: number; readonly fps: number; readonly seed: number; readonly shotId: string;
  readonly shotIndex: number; readonly cartridgeId: string; readonly cartridgeCode: string;
  readonly accentCartridgeIds: readonly string[]; readonly detail: number; readonly grit: number;
  readonly environmentMode?: CompanionEnvironmentMode; readonly characterOnly: boolean;
  readonly camera: EvaluatedCinemaSequenceCamera; readonly signalMod: CinemaSignalModValues;
  readonly shotMerkleHash: string; readonly workDir?: string; readonly repoRoot?: string;
}

interface RigBundle {
  kind: 'shinobi' | 'capsule' | 'sentinel';
  preset: RigPreset; extras?: CastExtras; track: PosedRigTrack;
  ramps: RampSpec; pal: readonly (readonly [number, number, number])[];
  weapons: WeaponSpec[]; clothBone: string; clothOff: Vec3; clothMat: number; jawMat: number;
}

const RIG_CACHE = new Map<string, RigBundle>();
const CLOTH_CACHE = new Map<string, StatelessClothSolver>();
const LIP_CACHE = new Map<string, ReturnType<typeof buildEnhancedLipSyncTimeline>>();
const BLENDER_CACHE = new Map<string, { width: number; height: number; rgba: Uint8Array }>();

const norm3 = (x: number, y: number, z: number): Vec3 => { const l = Math.sqrt(x * x + y * y + z * z) || 1; return [x / l, y / l, z / l]; };
const cross3 = (a: Vec3, b: Vec3): Vec3 => norm3(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
const findM = (rm: RampSpec, re: RegExp) => Math.max(0, rm.ramps.findIndex((r) => re.test(r.name)));
const palOf = (rm: RampSpec) => PALETTES[rm.palette].colors.map(hexToRgbTuple);
const matRgb = (rm: RampSpec, pal: readonly (readonly [number, number, number])[], id: number): readonly [number, number, number] => {
  const r = rm.ramps[id] ?? rm.ramps[0];
  return r?.indices.length ? (pal[r.indices[Math.min(r.indices.length - 1, Math.floor(r.indices.length * 0.65))]] ?? [196, 188, 174]) : [196, 188, 174];
};

function buildCapsuleClip(preset: RigPreset, clipId: string): MotionClip {
  const bones = preset.skeleton.bones.map((b) => b.name), idQ: Quat = [0, 0, 0, 1], idle = clipId.includes('idle'), a = idle ? 6 : 26;
  const rx = (d: number) => qFromAxisAngle([1, 0, 0], d * DEG2RAD);
  const keys = Array.from({ length: 8 }, (_, k) => {
    const ph = (k / 8) * TAU, s = sin(ph), c = cos(ph);
    const m: Record<string, Quat> = { Spine: qFromAxisAngle([0, 1, 0], s * (idle ? 4 : 16) * DEG2RAD), RightUpperArm: rx(-22 + s * a), RightLowerArm: rx(34 + c * 12), LeftUpperArm: rx(-10 - s * a * 0.7), LeftUpperLeg: rx(s * (idle ? 2 : 20)), RightUpperLeg: rx(-s * (idle ? 2 : 20)) };
    return { t_ms: k * 100, rel_duration: 1, root_texels: [0, Math.round(sin(ph * 2) * (idle ? 0.5 : 1.5)), 0] as [number, number, number], rot: bones.map((bn) => m[bn] ?? idQ), flags: { contact_l: k % 4 < 2, contact_r: k % 4 >= 2, hit: k === 4, smear: k === 3 || k === 4 } };
  });
  return { id: clipId || 'capsule_action', fps: 10, periodic: true, period_ms: 800, base_tick_ms: BASE_TICK_MS, view_bias: 0, cell: [96, 96], bones, nominal_velocity: [0, 0, idle ? 0 : 1.2], keys };
}

function getRigBundle(s: CinemaRigClothSource): RigBundle {
  const key = `${s.rigPreset}:${s.clipId}:${s.weaponId ?? ''}`, hit = RIG_CACHE.get(key);
  if (hit) return hit;
  let b: RigBundle;
  if (s.rigPreset === 'shadow_shinobi') {
    const sr = p2.shinobiRig(), st = (p2.STATE_IDS as readonly string[]).includes(s.clipId) ? (s.clipId as p2.StateId) : 'iaijutsu_unsheathe_slash';
    const sk = p2.socketOf(sr.preset, p2.SOCKET.scarf), ars = p2.shinobiArsenal(sr.preset);
    b = { kind: 'shinobi', preset: sr.preset, extras: sr.extras, track: poseTrack(sr.preset, p2.evalState(st, sr.preset).clip), ramps: p2.SHINOBI_RAMPS, pal: p2.SHINOBI_PALETTE.colors.map(hexToRgbTuple), weapons: [ars.katana, ars.sheath], clothBone: sk.bone, clothOff: [sk.pos[0], sk.pos[1] + 0.02, sk.pos[2] - 0.04], clothMat: p2.M('scarf_crimson'), jawMat: p2.M('skin') };
  } else if (s.rigPreset === 'atelier_sentinel') {
    const cr = castRig('plate_armor_set'), st: GameplayState = (GAMEPLAY_STATES as readonly string[]).includes(s.clipId) ? (s.clipId as GameplayState) : 'crystal_slash';
    const wc = s.weaponId === 'war_javelin' || s.weaponId === 'halo_ball_chain' ? s.weaponId : 'moon_greatsword', rm = RAMP_SPECS[cr.preset.ramp_spec];
    b = { kind: 'sentinel', preset: cr.preset, extras: cr.extras, track: poseTrack(cr.preset, gameplayClip(st, { preset: cr.preset, weapon: wc })), ramps: rm, pal: palOf(rm), weapons: WEAPONS[wc]({ scale: presetScale(cr.preset) }), clothBone: 'Neck', clothOff: [0, 0.02, -0.11], clothMat: findM(rm, /scarf|crimson/), jawMat: findM(rm, /skin|steel/) };
  } else {
    const pr = capsuleManPreset(), rm = RAMP_SPECS[pr.ramp_spec];
    b = { kind: 'capsule', preset: pr, track: poseTrack(pr, buildCapsuleClip(pr, s.clipId)), ramps: rm, pal: palOf(rm), weapons: [tracerBlade()], clothBone: 'Spine', clothOff: [0, 0.27, -0.14], clothMat: findM(rm, /scarf|crimson/), jawMat: findM(rm, /skin/) };
  }
  RIG_CACHE.set(key, b);
  return b;
}

function getClothSolver(b: RigBundle, s: CinemaRigClothSource): StatelessClothSolver {
  const wind: Vec3 = s.windVec ?? [-0.45, 0.05, -1.25], key = `${s.rigPreset}:${s.clipId}:${s.clothPreset ?? 'scarf_obi'}:${wind.join(',')}`;
  let sv = CLOTH_CACHE.get(key);
  if (!sv) {
    const inp = statelessInputsFromRigTrack(b.track, b.clothBone, b.clothOff), cfg = { wind, minLagMs: 75, tipLagMs: 150, billowGain: 0.36, flutterAmp: 0.022 };
    const pcs: StatelessClothPieceSpec[] = s.clothPreset === 'cloak_cape'
      ? [{ id: 'cloak_cape', rows: 8, cols: 5, pinOffsets: Array.from({ length: 5 }, (_, c): Vec3 => [-0.19 + 0.095 * c, -0.02 * Math.abs(c - 2), -0.04]), segLenM: 0.125, restDir: [0, -1, -0.24], sideSign: 0, ...cfg }]
      : s.clothPreset === 'banner_ribbon'
        ? [{ id: 'banner_ribbon', rows: 11, cols: 3, pinOffsets: [[-0.075, 0, 0], [0, 0.01, -0.01], [0.075, 0, 0]], segLenM: 0.095, restDir: [0.08, -0.85, -0.45], sideSign: 1, ...cfg }]
        : buildTwinStreamerScarfPieces({ scale: 1.05, rows: [9, 10], wind, billowGain: 0.34, flutterAmp: 0.02 });
    CLOTH_CACHE.set(key, (sv = createStatelessCloth({ period: inp.period, periodic: inp.periodic, fps: 60, settleFrames: 4, trajectory: inp.trajectory, capsules: inp.capsules, pieces: pcs })));
  }
  return sv;
}

function getLipFrame(s: CinemaRigClothSource, f: number, fps: number, frames: number) {
  if (!s.lipSyncAudioPath && !s.lipSyncPhrase) return null;
  const dur = Math.max(0.4, frames / Math.max(1, fps)), key = `${s.lipSyncAudioPath ?? ''}|${s.lipSyncPhrase ?? ''}|${fps}|${dur.toFixed(3)}`;
  let tl = LIP_CACHE.get(key);
  if (!tl) LIP_CACHE.set(key, (tl = buildEnhancedLipSyncTimeline({ audioPath: s.lipSyncAudioPath, phrase: s.lipSyncPhrase, fps, durationSec: dur })));
  return tl.frames[clamp(f, 0, Math.max(0, tl.frames.length - 1))] ?? null;
}

function sceneToMesh(id: string, sc: FrameScene, rm: RampSpec, pal: readonly (readonly [number, number, number])[]): UnifiedMeshAssetData {
  const nt = sc.indices.length / 3, ns = sc.strokeWidthPx.length, tot = nt + ns * 2;
  const pos = new Float32Array(tot * 9), nrm = new Float32Array(tot * 9), vc = new Uint8Array(tot * 9), pids = new Uint8Array(tot);
  const idx = Uint32Array.from({ length: tot * 3 }, (_, i) => i);
  for (let t = 0; t < nt; t++) {
    const rgb = matRgb(rm, pal, sc.triMaterialId[t]); pids[t] = Math.max(1, sc.triPartId[t] & 255);
    for (let c = 0; c < 3; c++) { const v = sc.indices[t * 3 + c] * 3, vo = (t * 3 + c) * 3; pos.set(sc.positions.subarray(v, v + 3), vo); nrm.set(sc.normals.subarray(v, v + 3), vo); vc.set(rgb, vo); }
  }
  for (let s = 0; s < ns; s++) {
    const o = s * 6, a: Vec3 = [sc.strokeEnds[o], sc.strokeEnds[o + 1], sc.strokeEnds[o + 2]], b: Vec3 = [sc.strokeEnds[o + 3], sc.strokeEnds[o + 4], sc.strokeEnds[o + 5]];
    const d = norm3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), sd = cross3(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), fn = cross3(sd, d);
    const hw = 0.007 * Math.max(1, sc.strokeWidthPx[s]), rgb = matRgb(rm, pal, sc.strokeMaterialId[s]), pid = Math.max(1, sc.strokePartId[s] & 255);
    const sh = (p: Vec3, k: number): Vec3 => [p[0] + sd[0] * hw * k, p[1] + sd[1] * hw * k, p[2] + sd[2] * hw * k];
    const q = [sh(a, -1), sh(a, 1), sh(b, 1), sh(b, -1)];
    for (let k = 0; k < 2; k++) {
      const ti = nt + s * 2 + k, tri = k ? [q[0], q[2], q[3]] : [q[0], q[1], q[2]]; pids[ti] = pid;
      for (let c = 0; c < 3; c++) { const vo = (ti * 3 + c) * 3; pos.set(tri[c], vo); nrm.set(fn, vo); vc.set(rgb, vo); }
    }
  }
  return { id, name: id, positions: pos, normals: nrm, vertexColors: vc, indices: idx, partIds: pids };
}

function renderDocGbuffer(
  id: string, nodes: UnifiedSceneNode[], frame: number, ctx: CinemaBackendRenderCtx,
  extra: Partial<UnifiedSceneDoc> = {}, assets?: ReadonlyMap<string, UnifiedMeshAssetData>,
) {
  const doc: UnifiedSceneDoc = {
    schema: 'sakugra.scene/4.0', id, width: ctx.width, height: ctx.height, fps: ctx.fps, durationFrames: ctx.shotFrames, seed: ctx.seed,
    backgroundHex: extra.backgroundHex ?? '#141311', ...(extra.skyHorizonHex ? { skyHorizonHex: extra.skyHorizonHex } : {}),
    ...(extra.groundGrid ? { groundGrid: extra.groundGrid } : {}),
    camera: { pos: ctx.camera.pos, target: ctx.camera.target, up: ctx.camera.up, fovDeg: ctx.camera.fovDeg, rollDeg: ctx.camera.rollDeg },
    lights: extra.lights?.length ? extra.lights : [
      { kind: 'directional', dir: [-0.46, 0.7, 0.56], colorHex: '#FFF6E8', intensity: 1.15 },
      { kind: 'rim', dir: [0.56, 0.36, -0.74], colorHex: '#9AC6FF', intensity: 0.52 + Math.max(0, ctx.signalMod.rimLight) * 0.48 },
      { kind: 'ambient', colorHex: '#C8C8D0', intensity: 0.29 },
    ],
    style: { cartridgeId: ctx.cartridgeId, bypassCartridge: true }, nodes,
  };
  const r = renderUnifiedScene(doc, { frame, width: ctx.width, height: ctx.height, ...(assets ? { assets } : {}), capturePasses: true });
  const pids = extractPartIdsFromMaskRgba(r.partMaskRgba, r.depthRgba, ctx.width, ctx.height);
  const { shadowMask, clayRgba } = deriveShadowAndClayPasses(r.baseToneRgba, r.normalRgba, pids, ctx.width, ctx.height);
  return { base: r.baseToneRgba, nrm: r.normalRgba, sh: shadowMask, pids, clay: clayRgba, depth: r.depthRgba };
}

interface Gbuf { base: Uint8Array; nrm: Uint8Array; sh: Uint8Array; pids: Uint8Array; clay: Uint8Array; depth?: Uint8Array }

function stylizeAndPack(backend: 'rig_cloth' | 'blender_aov', g: Gbuf, ctx: CinemaBackendRenderCtx, charOnly: boolean, claySplit?: number): CinemaRenderedPasses {
  const { width: w, height: h, signalMod: sm } = ctx, nPx = w * h, spec = STYLE_CARTRIDGE_BY_ID[ctx.cartridgeId] ?? STYLE_CARTRIDGE_BY_ID.dore_engraving;
  const mb = g.base.slice();
  for (let k = 0; k < nPx; k++) mb[k * 4 + 3] = g.pids[k] ? 255 : 0;
  const effD = clamp(ctx.detail + sm.inkWeight * 12 + sm.halftoneEnergy * 10, 0, 100), effG = clamp(ctx.grit + sm.grit * 25, 0, 100);
  const st = applyStyleCartridgeToGbuffer(spec.id, { width: w, height: h, diffuseRgba: mb, normalRgba: g.nrm, shadowMask: g.sh, partIds: g.pids }, { ground: !charOnly, grid: false, detail: effD, upscale2x: false, luma: 'auto' });
  const gr = gradePlateForDetail(st, effD), sb = gr.width === w && gr.height === h ? gr.rgba : st.rgba;

  let out: Uint8Array = charOnly ? g.base.slice() : sb.slice();
  if (charOnly) for (let k = 0; k < nPx; k++) if (g.pids[k]) out.set(sb.subarray(k * 4, k * 4 + 4), k * 4);
  const env = ctx.environmentMode;
  if ((env && env !== 'dry_rag') || effG > 0) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x, o = k * 4, fg = g.pids[k] > 0;
      let r = out[o], g1 = out[o + 1], b = out[o + 2];
      if (env === 'wet_night') { const s = fg ? 0.94 : 0.72 + (y / Math.max(1, h)) * 0.16; r *= 0.84 * s; g1 *= 0.92 * s; b = Math.min(255, b * 1.12 * s + 8); }
      else if (env === 'raking_torch') { const s = fg ? 1.08 : 0.78; r = Math.min(255, r * 1.12 * s + 10); g1 *= 0.96 * s; b *= 0.8 * s; }
      if (effG > 0) { const n = (detHash01(x, y, ctx.seed + ctx.localFrame * 17) - 0.5) * effG * 0.42; r += n; g1 += n; b += n; }
      out[o] = clamp(Math.round(r), 0, 255); out[o + 1] = clamp(Math.round(g1), 0, 255); out[o + 2] = clamp(Math.round(b), 0, 255);
    }
  }
  out = applySignalModToFrame(out, g.nrm, g.pids, w, h, ctx.localFrame, ctx.seed, sm);
  const accents = ctx.accentCartridgeIds.slice(0, CINEMA_MAX_ACCENT_CARTRIDGES);
  for (const acc of accents) out = applyAccentOpticPass(out, { width: w, height: h, baseToneRgba: g.base, normalRgba: g.nrm, shadowMask: g.sh, partIds: g.pids }, acc, { frame: ctx.localFrame, seed: ctx.seed, energy: Math.max(0.25, sm.rimLight + sm.bloom) });
  if (claySplit !== undefined) out = applyClaySplit(out, g.clay, w, h, claySplit);

  return {
    width: w, height: h, frame: ctx.frame, shotId: ctx.shotId, shotIndex: ctx.shotIndex, backend,
    cartridgeId: spec.id, cartridgeCode: ctx.cartridgeCode, accentCartridgeIds: accents,
    finalRgba: out, baseToneRgba: g.base, normalRgba: g.nrm, shadowMask: g.sh, partIds: g.pids,
    ...(g.depth ? { depthRgba: g.depth } : {}), clayRgba: g.clay, shotMerkleHash: ctx.shotMerkleHash, cacheHit: false, ai_generated_pixels: 0,
  };
}

export function renderRigClothShotPasses(src: CinemaRigClothSource, ctx: CinemaBackendRenderCtx): CinemaRenderedPasses {
  const b = getRigBundle(src), sv = getClothSolver(b, src), tSec = ctx.localFrame / Math.max(1, ctx.fps);
  const pSec = Math.max(0.05, b.track.period_ms / 1000), cSec = b.track.periodic ? tSec % pSec : clamp01(ctx.localFrame / Math.max(1, ctx.shotFrames - 1)) * pSec;
  const tick = clamp(Math.floor((cSec * 1000) / b.track.tick_ms), 0, b.track.n_ticks - 1), fb = new FrameSceneBuilder(ctx.localFrame, Math.round(cSec * 1000));
  if (b.kind === 'capsule') {
    appendBody(fb, b.preset, b.track, tick);
    if (b.weapons[0]) appendWeapon(fb, b.weapons[0], b.track, tick, PART.weapon);
  } else {
    appendCharacter(fb, b.preset, b.track, tick, { extras: b.extras, weapons: b.weapons, t_ms: cSec * 1000, period_ms: b.track.period_ms, noAnchors: true });
  }
  const cl = sv.renderAt(cSec), bv = fb.vertexCount, cMeta = { partId: 200, occlusionGroup: OCCLUSION_GROUP.cloth, materialId: b.clothMat, layerPriority: 5, partClass: PART_CLASS.scarf, flags: TRI_FLAG.double_sided };
  for (let v = 0; v < cl.vertexCount; v++) { const o = v * 3; fb.vertex([cl.positions[o], cl.positions[o + 1], cl.positions[o + 2]], [cl.normals[o], cl.normals[o + 1], cl.normals[o + 2]]); }
  for (let t = 0; t < cl.indices.length; t += 3) fb.triangle(bv + cl.indices[t], bv + cl.indices[t + 1], bv + cl.indices[t + 2], cMeta);
  const lip = getLipFrame(src, ctx.localFrame, ctx.fps, ctx.shotFrames);
  if (lip && b.track.bones.includes('Head')) {
    const xf = boneXf(b.track, tick, 'Head'), hw = 0.036 + lip.lip_wide * 0.016, hh = 0.014 + lip.jaw_open * 0.014, cy = 0.065 - lip.jaw_open * 0.028, n = norm3(0, -0.15, 1);
    const qv = (x: number, y: number) => fb.vertex(toWorld(xf, [x, y, 0.108]), n);
    fb.quad(qv(-hw, cy - hh), qv(hw, cy - hh), qv(hw, cy + hh), qv(-hw, cy + hh), { ...cMeta, partId: 95, occlusionGroup: OCCLUSION_GROUP.attachment, materialId: b.jawMat, layerPriority: 7, partClass: PART_CLASS.trunk });
  }
  const aid = `rig_${ctx.shotId}`, asset = sceneToMesh(aid, fb.finish(), b.ramps, b.pal);
  const g = renderDocGbuffer(aid, [{ kind: 'mesh_asset', id: 'hero_rig', assetId: aid, rotDeg: [0, (src.turntableDegPerSec ?? 0) * tSec, 0], material: { baseToneHex: '#FFFFFF', roughness: 0.55, doubleSided: true } }], 0, ctx, { backgroundHex: src.backgroundHex ?? '#141311' }, new Map([[aid, asset]]));
  return stylizeAndPack('rig_cloth', g, ctx, ctx.characterOnly);
}

const resolveFile = (raw: string | undefined, f: number, root?: string, work?: string): string | null => {
  if (!raw) return null;
  const f1 = f + 1, e = raw.replace(/%0(\d+)d/g, (_, d: string) => String(f1).padStart(Number(d), '0')).replace(/\{frame\}/g, String(f1));
  return [e, ...(work ? [resolve(work, e)] : []), ...(root ? [resolve(root, e)] : [])].find((c) => existsSync(c)) ?? null;
};

function resizeRgba(s: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return s;
  const o = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const k = (Math.min(sh - 1, Math.floor((y * sh) / dh)) * sw + Math.min(sw - 1, Math.floor((x * sw) / dw))) * 4;
    o.set(s.subarray(k, k + 4), (y * dw + x) * 4);
  }
  return o;
}

function reliefNormal(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4), lum = Float32Array.from({ length: w * h }, (_, k) => (0.2126 * rgba[k * 4] + 0.7152 * rgba[k * 4 + 1] + 0.0722 * rgba[k * 4 + 2]) / 255);
  const at = (x: number, y: number) => lum[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = norm3((at(x + 1, y) - at(x - 1, y)) * 3, (at(x, y - 1) - at(x, y + 1)) * 3, 0.68), o = (y * w + x) * 4;
    out[o] = Math.round((n[0] * 0.5 + 0.5) * 255); out[o + 1] = Math.round((n[1] * 0.5 + 0.5) * 255); out[o + 2] = Math.round((n[2] * 0.5 + 0.5) * 255); out[o + 3] = 255;
  }
  return out;
}

function tryHeadlessBlender(src: CinemaBlenderAovSource, ctx: CinemaBackendRenderCtx): { width: number; height: number; rgba: Uint8Array } | null {
  if (!src.pythonRecipe && !src.blendPath) return null;
  const blend = resolveFile(src.blendPath, ctx.localFrame, ctx.repoRoot, ctx.workDir);
  if (!src.pythonRecipe && !blend) return null;
  const f1 = ctx.localFrame + 1, eng = src.engine ?? 'BLENDER_EEVEE';
  const key = sha256Hex(utf8(canonicalJson({ blend, pythonRecipe: src.pythonRecipe, eng, width: ctx.width, height: ctx.height, f: ctx.localFrame })));
  const hit = BLENDER_CACHE.get(key);
  if (hit) return hit;

  const dir = join(ctx.workDir ?? join(process.cwd(), 'out', 'cinema-seq-blender'), key.slice(0, 24)), cached = join(dir, 'recipe_frame.png');
  const save = (b: Uint8Array) => { const d = decodePng(b), e = { width: d.width, height: d.height, rgba: d.rgba }; BLENDER_CACHE.set(key, e); return e; };
  if (existsSync(cached)) return save(new Uint8Array(readFileSync(cached)));
  const pr = probeBlenderHealthSanitized();
  if (!pr.ok || !pr.blenderPath) return null;
  if (src.pythonRecipe) {
    const res = runBlenderExecRecipe({ pythonCode: src.pythonRecipe, outDir: dir, engine: eng === 'CYCLES' ? 'cycles_cpu' : 'eevee_next', renderFrame: f1, width: ctx.width, height: ctx.height, sessionId: `seq_${ctx.shotId}` });
    return res.ok && res.png ? save(res.png) : null;
  }
  mkdirSync(dir, { recursive: true });
  const pfx = join(dir, 'frame_'), outPng = `${pfx}${String(f1).padStart(4, '0')}.png`;
  const run = spawnSync(pr.blenderPath, ['-b', blend!, '-E', eng, '-o', pfx, '-F', 'PNG', '-f', String(f1)], { env: buildSanitizedBlenderEnv(), encoding: 'utf8', timeout: 90_000 });
  return run.status === 0 && existsSync(outPng) ? save(new Uint8Array(readFileSync(outPng))) : null;
}

function applyClaySplit(fin: Uint8Array, clay: Uint8Array, w: number, h: number, frac: number): Uint8Array {
  const sx = clamp(Math.round(w * clamp01(frac)), 2, w - 3), out = fin.slice();
  for (let y = 0; y < h; y++) {
    out.set(clay.subarray(y * w * 4, (y * w + sx) * 4), y * w * 4);
    for (let dx = -1; dx <= 0; dx++) { const o = (y * w + clamp(sx + dx, 0, w - 1)) * 4; out.set(dx ? FILM_INK : FILM_VERMILION, o); out[o + 3] = 255; }
  }
  const cap = clamp(Math.round(Math.min(w, h) * 0.028), 7, 12), t = { capHeightPx: cap, weightFrac: 0.14 };
  drawVectorTextRgba(out, w, h, 8, 8, 'CLAY', FILM_PAPER, t);
  if (sx + 8 < w - cap * 4) drawVectorTextRgba(out, w, h, sx + 8, 8, 'PRINT', FILM_PAPER, t);
  return out;
}

const FALLBACK_NODES: readonly UnifiedSceneNode[] = [
  { kind: 'primitive', id: 'plinth', shape: 'box', pos: [0, 0.25, 0], size: [1.5, 0.5, 1.5], material: { baseToneHex: '#8E887C', roughness: 0.7, partId: 1 } },
  { kind: 'primitive', id: 'totem', shape: 'lathe', pos: [0, 1.15, 0], scale: [0.95, 1.15, 0.95], motion: { spinDegPerSec: [0, 18, 0] }, material: { baseToneHex: '#DCD5C8', roughness: 0.42, metallic: 0.15, partId: 2 } },
  { kind: 'primitive', id: 'ring', shape: 'torus', pos: [0, 1.25, 0], radius: 0.78, innerRadius: 0.06, rotDeg: [62, 18, 0], motion: { spinDegPerSec: [0, 32, 12] }, material: { baseToneHex: '#D6361F', roughness: 0.3, metallic: 0.45, partId: 3 } },
];

export function renderBlenderAovShotPasses(source: CinemaBlenderAovSource, ctx: CinemaBackendRenderCtx): CinemaRenderedPasses {
  const w = ctx.width, h = ctx.height, nPx = w * h, charOnly = source.characterOnly ?? ctx.characterOnly;
  const img = (raw?: string) => { const p = resolveFile(raw, ctx.localFrame, ctx.repoRoot, ctx.workDir); if (!p) return null; const d = decodePng(new Uint8Array(readFileSync(p))); return resizeRgba(d.rgba, d.width, d.height, w, h); };
  const beauty = img(source.beautyPath), hl = !beauty ? tryHeadlessBlender(source, ctx) : null;
  const split = source.showClayBreakdown ? (source.claySplitFrac ?? 0.45) : undefined;

  if (beauty || hl) {
    const base = beauty ?? resizeRgba(hl!.rgba, hl!.width, hl!.height, w, h), nrm = img(source.normalPath) ?? reliefNormal(base, w, h), mask = img(source.charMaskPath);
    const pids = Uint8Array.from({ length: nPx }, (_, k) => (mask ? mask[k * 4] > 40 : base[k * 4 + 3] > 20) ? 1 : 0);
    const drv = deriveShadowAndClayPasses(base, nrm, pids, w, h), shB = img(source.shadowPath);
    return stylizeAndPack('blender_aov', { base, nrm, sh: shB ? Uint8Array.from({ length: nPx }, (_, k) => shB[k * 4]) : drv.shadowMask, pids, clay: img(source.clayPath) ?? drv.clayRgba }, ctx, charOnly, split);
  }
  const raw = (source.fallbackScene ?? {}) as Partial<UnifiedSceneDoc>;
  return stylizeAndPack('blender_aov', renderDocGbuffer(raw.id ?? `blender_fb_${ctx.shotId}`, Array.isArray(raw.nodes) && raw.nodes.length ? raw.nodes : [...FALLBACK_NODES], ctx.localFrame, ctx, { backgroundHex: raw.backgroundHex ?? '#1C1B19', skyHorizonHex: raw.skyHorizonHex ?? '#2A2824', groundGrid: raw.groundGrid ?? { y: 0, spacing: 0.75, colorHex: '#3B424F', extent: 10 }, lights: raw.lights }), ctx, charOnly, split);
}
