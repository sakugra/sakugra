/**
 * Sakugra v4.1 Flagship Short Film ("ZERO AI PIXELS / TEACH AI TO DRAW")
 * Deterministic 3D Scenes, `sakugra_eval` Scripts, SDF Props & Headless Blender 5.3 Recipes
 * (`flagshipZeroAiAssets.ts`).
 *
 * Pure TypeScript, zero `node:*` or gate imports, `detMath`-only scripts, Copperplate &
 * Risograph V4 palette (`#F7F3EA`, `#EFE9DC`, `#141311`, `#D6361F`, `#1E3F73`), LF-only.
 */
import { VIDEO_FPS, type CinemaInlineAssetRef, type Vec3 } from '@sakugra/contracts';
import type {
  UnifiedCameraSpec,
  UnifiedLightSpec,
  UnifiedPrimitiveNode,
  UnifiedPrimitiveShape,
  UnifiedSceneDoc,
  UnifiedSceneNode,
  UnifiedSvgPathSpec,
  UnifiedTextNode,
} from '@sakugra/pixel-renderer';
import { buildFacetedRelicRecipe } from '@sakugra/rig-core';

/** Copperplate & Risograph V4 surface and drum tokens (zero cartoon yellow). */
export const FLAGSHIP_COPPERPLATE_PALETTE = {
  rag: '#F7F3EA', vellum: '#EFE9DC', ink: '#141311', inkSecondary: '#4A4640',
  vermilion: '#D6361F', cobalt: '#1E3F73', obsidian: '#07080C',
  sfumatoNight: '#0D091C', sfumatoViolet: '#9D7BFF', cyanTelemetry: '#38F2FF', silverChrome: '#C9D4EC',
} as const;

const P = FLAGSHIP_COPPERPLATE_PALETTE;
const B300: readonly number[] = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270];
const B240: readonly number[] = [0, 30, 60, 90, 120, 150, 180, 210];

type PrimOpts = Omit<UnifiedPrimitiveNode, 'kind' | 'id' | 'shape' | 'material'> & {
  tone: string; partId?: number; rough?: number; metal?: number; emissive?: string; emissiveIntensity?: number;
};

function prim(id: string, shape: UnifiedPrimitiveShape, opts: PrimOpts): UnifiedPrimitiveNode {
  const { tone, partId = 1, rough = 0.48, metal = 0.16, emissive, emissiveIntensity, ...rest } = opts;
  return {
    kind: 'primitive', id, shape, ...rest,
    material: {
      baseToneHex: tone, roughness: rough, metallic: metal, partId,
      ...(emissive ? { emissiveHex: emissive, emissiveIntensity: emissiveIntensity ?? 0.9 } : {}),
    },
  };
}

const tor = (id: string, pos: Vec3, rotDeg: Vec3, radius: number, innerRadius: number, tone: string, partId: number, spin?: Vec3) =>
  prim(id, 'torus', { pos, rotDeg, radius, innerRadius, segments: 30, tone, partId, rough: 0.34, metal: 0.45, ...(spin ? { motion: { spinDegPerSec: spin } } : {}) });

const col = (id: string, pos: Vec3, radius: number, height: number, tone: string, partId = 2) =>
  prim(id, 'cylinder', { pos, radius, height, segments: 12, tone, partId });

const grd = (spacing: number, colorHex: string, extent = 14) => ({ y: 0, spacing, extent, colorHex });

const txt = (
  id: string, text: string, y: number, fontSize: number, style: UnifiedTextNode['style'], colorHex: string,
  extra: Partial<UnifiedTextNode> = {},
): UnifiedTextNode => ({ kind: 'text', id, text, x: 0.5, y, fontSize, style, colorHex, align: 'center', safeZoneClamp: true, ...extra });

const frameSvg = (id: string, strokeHex: string, accentHex: string, extra: readonly UnifiedSvgPathSpec[] = []): UnifiedSceneNode => ({
  kind: 'svg', id, zOrder: 'front', normalizedCoords: true,
  paths: [
    { d: 'M 0.06 0.08 H 0.94 V 0.92 H 0.06 Z', strokeHex, strokeWidth: 1.4, opacity: 0.42 },
    { d: 'M 0.04 0.08 H 0.08 M 0.06 0.055 V 0.105', strokeHex: accentHex, strokeWidth: 1.6, opacity: 0.85 },
    { d: 'M 0.92 0.08 H 0.96 M 0.94 0.055 V 0.105', strokeHex: accentHex, strokeWidth: 1.6, opacity: 0.85 },
    { d: 'M 0.04 0.92 H 0.08 M 0.06 0.895 V 0.945', strokeHex, strokeWidth: 1.4, opacity: 0.55 },
    { d: 'M 0.92 0.92 H 0.96 M 0.94 0.895 V 0.945', strokeHex, strokeWidth: 1.4, opacity: 0.55 },
    ...extra,
  ],
});

const plinth = (px: string, top: string, step: string, partId = 2): readonly UnifiedSceneNode[] => [
  prim(`${px}_pl0`, 'cylinder', { pos: [0, 0.12, 0], radius: 1.22, height: 0.24, segments: 8, tone: step, rough: 0.7, metal: 0.08, partId }),
  prim(`${px}_pl1`, 'cylinder', { pos: [0, 0.34, 0], radius: 0.88, height: 0.2, segments: 8, tone: top, rough: 0.6, metal: 0.1, partId }),
];

const camArc = (waypoints: readonly Vec3[], target: Vec3, fovDeg: number, endFrame: number, settleFrames: number): UnifiedCameraSpec => ({
  pos: waypoints[0], target, fovDeg,
  c2Arc: { waypoints, targetWaypoints: waypoints.map(() => target), startFrame: 0, endFrame, settleFrames },
});

const lights3 = (keyHex: string, rimHex: string, ambHex: string, keyDir: Vec3 = [-0.48, 0.74, 0.46], rimInt = 0.85): readonly UnifiedLightSpec[] => [
  { kind: 'directional', dir: keyDir, colorHex: keyHex, intensity: 1.25 },
  { kind: 'rim', dir: [-keyDir[0], 0.35, -0.72], colorHex: rimHex, intensity: rimInt },
  { kind: 'ambient', colorHex: ambHex, intensity: 0.34 },
];

type SceneBody = Omit<UnifiedSceneDoc, 'schema' | 'id' | 'title' | 'width' | 'height' | 'fps' | 'durationFrames' | 'seed' | 'mode'>;

const makeScene = (id: string, title: string, width: number, height: number, durationFrames: number, seed: number, body: SceneBody): UnifiedSceneDoc => ({
  schema: 'sakugra.scene/4.0', id, title, width, height, fps: VIDEO_FPS, durationFrames, seed, mode: 'ship', ...body,
});

/** Inline SDF CSG asset ref for Shot 06 (`sdfForge` engraved octagonal monolith). */
export function buildShot06SdfAssetRef(): CinemaInlineAssetRef {
  return { assetId: 'sdf_atelier_monolith', kind: 'sdf_prop', sdfRecipe: buildFacetedRelicRecipe(48) as unknown as Record<string, unknown> };
}

function blenderHeader(frameEnd: number, worldName: string, bgRgba: string, bgStrength: number): string {
  return `import bpy, math
sc = bpy.context.scene; sc.render.engine = "BLENDER_EEVEE"; sc.render.fps = 60; sc.frame_start = 1; sc.frame_end = ${frameEnd}
if hasattr(sc, "cycles"):
    try: bpy.context.preferences.addons["cycles"].preferences.use_hiprt = False
    except Exception: pass
def mat(n, rgba, met=0.05, rgh=0.65):
    m = bpy.data.materials.new(name=n); m.use_nodes = True; b = m.node_tree.nodes.get("Principled BSDF")
    if b: b.inputs["Base Color"].default_value = rgba; b.inputs["Metallic"].default_value = met; b.inputs["Roughness"].default_value = rgh
    return m
def cyl(v, r, d, loc, m, nm=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=v, radius=r, depth=d, location=loc); o = bpy.context.active_object
    if nm: o.name = nm
    o.data.materials.append(m); return o
def sph(r, loc, m, scl=(1,1,1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=r, location=loc)
    o = bpy.context.active_object; o.scale = scl; o.data.materials.append(m); return o
def lgt(n, loc, e, col, sz=2.2):
    d = bpy.data.lights.new(name=n, type="AREA"); d.energy = e; d.color = col; d.size = sz
    o = bpy.data.objects.new(name=n, object_data=d); sc.collection.objects.link(o); o.location = loc
def cam(n, lens, keys, aim=(0, 0, 1.1)):
    tgt = bpy.data.objects.new(name=f"{n}_Target", object_data=None); sc.collection.objects.link(tgt); tgt.location = aim
    d = bpy.data.cameras.new(name=n); d.lens = lens; o = bpy.data.objects.new(name=n, object_data=d)
    sc.collection.objects.link(o); sc.camera = o
    trk = o.constraints.new(type="TRACK_TO"); trk.target = tgt; trk.track_axis = "TRACK_NEGATIVE_Z"; trk.up_axis = "UP_Y"
    for f, loc in keys: o.location = loc; o.keyframe_insert(data_path="location", frame=f)
w = bpy.data.worlds.new(${JSON.stringify(worldName)}); sc.world = w; w.use_nodes = True; bg = w.node_tree.nodes.get("Background")
if bg: bg.inputs[0].default_value = ${bgRgba}; bg.inputs[1].default_value = ${bgStrength}
`;
}

/** Shot 01 (0..299): Headless Blender 5.3 EEVEE armillary + bust clay recipe (RDNA-4 safe, 4 shaders). */
export const SHOT_01_BLENDER_RECIPE = `${blenderHeader(300, 'SakugraClayWorld', '(0.045,0.043,0.040,1)', 0.75)}m_c = mat("AtelierClay",(0.86,0.83,0.77,1),0,0.78); m_b = mat("Basalt",(0.2,0.21,0.23,1),0.12,0.62)
m_g = mat("Bronze",(0.78,0.62,0.36,1),0.65,0.32); m_s = mat("Vermilion",(0.84,0.21,0.12,1),0.1,0.42)
cyl(8,1.22,0.24,(0,0,0.12),m_b,"PlinthBase"); cyl(8,0.88,0.2,(0,0,0.34),m_b,"PlinthUpper"); cyl(24,0.28,0.3,(0,0,0.62),m_c)
sph(0.46,(0,0,0.96),m_c,(1.15,0.68,0.72)); sph(0.27,(0,0,1.46),m_c,(0.86,0.98,1.16))
for nm,maj,mn,r0,sp,mt in [("ArmO",1.18,0.032,(0.35,0.18,0),1,m_g),("ArmM",0.94,0.028,(-0.42,0.62,0.2),-1.35,m_g),("ArmI",0.72,0.024,(0.78,-0.35,0.4),1.8,m_s)]:
    bpy.ops.mesh.primitive_torus_add(major_segments=48,minor_segments=14,major_radius=maj,minor_radius=mn,location=(0,0,1.18))
    rg = bpy.context.active_object; rg.name = nm; rg.data.materials.append(mt); rg.rotation_euler = r0
    rg.keyframe_insert(data_path="rotation_euler",frame=1); rg.rotation_euler = (r0[0]+0.65*sp,r0[1]+1.15*sp,r0[2]+1.4*sp); rg.keyframe_insert(data_path="rotation_euler",frame=300)
lgt("Key",(-3.2,-3.4,3.8),240,(1,0.96,0.9),2.4); lgt("Fill",(3.6,-2.2,2.2),75,(0.74,0.84,1),3); lgt("Rim",(1.4,3.6,3.1),160,(0.95,0.72,0.6),1.6)
cam("HeroCam",52,[(1,(-1.8,-5.6,1.85)),(150,(0.1,-5.15,1.65)),(292,(1.35,-4.9,1.55)),(300,(1.35,-4.9,1.55))])
`;

/** Shot 11 (2760..3119): Headless Blender 5.3 EEVEE 3-angle sculptural showcase (RDNA-4 safe, 4 shaders). */
export const SHOT_11_BLENDER_RECIPE = `${blenderHeader(360, 'SfumatoProofWorld', '(0.04,0.03,0.09,1)', 0.65)}m_st = mat("Stone",(0.86,0.84,0.94,1),0.08,0.54); m_sl = mat("Slate",(0.28,0.25,0.42,1),0.2,0.48)
m_ch = mat("Chrome",(0.9,0.92,0.98,1),0.88,0.18); m_ac = mat("VioletCore",(0.68,0.55,1,1),0.15,0.25)
cyl(8,1.28,0.24,(0,0,0.12),m_sl); cyl(8,0.44,1.55,(0,0,1.04),m_st,"HeroSpire")
cyl(12,0.16,2.05,(-1.1,-0.1,1.15),m_sl); cyl(12,0.16,2.05,(1.1,-0.1,1.15),m_sl); sph(0.24,(0,0,2.15),m_ac)
bpy.ops.mesh.primitive_torus_add(major_segments=48,minor_segments=14,major_radius=1.06,minor_radius=0.038,location=(0,0,1.38))
hl = bpy.context.active_object; hl.name = "ProofHalo"; hl.data.materials.append(m_ch); hl.rotation_euler = (0.45,0.2,0)
hl.keyframe_insert(data_path="rotation_euler",frame=1); hl.rotation_euler = (1.15,2.4,0.8); hl.keyframe_insert(data_path="rotation_euler",frame=360)
lgt("WarmKey",(-3.5,-3.5,4.2),280,(0.98,0.94,0.88)); lgt("VioletRim",(2.6,3.8,3.2),230,(0.62,0.48,1))
cam("ShowcaseCam",48,[(1,(-2.4,-5.1,1.82)),(120,(0,-5.0,2.2)),(240,(2.0,-4.7,1.54)),(352,(0.38,-4.6,1.62)),(360,(0.38,-4.6,1.62))])
`;

/** Shot 02 (300..599): Deterministic `sakugra_eval` `buildFrame(t, frame, ctx)` for C11 Sobel ASCII. */
export const SHOT_02_SOBEL_ARCS_EVAL_SCRIPT = `
export function buildFrame(t, frame, ctx) {
  const dm = ctx.sakugra.detMath, u = dm.smoothstep(0, 1, dm.clamp01(ctx.progress));
  const b = (frame % 30) / 30, pulse = 1 + 0.035 * (0.5 - 0.5 * dm.cos(b * dm.TAU));
  const camPos = ctx.sakugra.arc([[-2.1, 1.7, 4.9], [-0.4, 1.95, 4.45], [1.45, 1.5, 4.4], [1.85, 1.38, 4.65]], u);
  const sc = ctx.scene.meta({ id: 'shot_02_sobel_arcs', title: 'Wireframe Orbit', fps: 60, durationFrames: 300 })
    .bg('#07080C', '#0F1A2C').grid(0, 1.2, '#1E3F73', 14).camera({ pos: camPos, target: [0, 1.22, 0], fovDeg: 40 })
    .style('sobel_ascii', { detail: 68, grit: 12 })
    .light({ kind: 'directional', dir: [-0.5, 0.72, 0.48], colorHex: '#EAFFFF', intensity: 1.25 })
    .light({ kind: 'rim', dir: [0.6, 0.35, -0.7], colorHex: '#38F2FF', intensity: 1.0 })
    .light({ kind: 'ambient', colorHex: '#28568C', intensity: 0.32 })
    .addPrism({ id: 'math_core', pos: [0, 1.22, 0], rotDeg: [18 + t * 24, t * 42, -12], radius: 0.44 * pulse, height: 1.08 * pulse, segments: 6, color: '#D6F6FF', material: { metallic: 0.45, roughness: 0.25, partId: 1 } });
  for (const [id, r, ir, rotDeg, color, partId] of [['orbit_a', 1.18, 0.036, [28 + t * 34, t * 52, 14], '#38F2FF', 2], ['orbit_b', 0.88, 0.032, [-44 - t * 28, 30 - t * 64, -22], '#F7F3EA', 3], ['orbit_c', 1.44, 0.026, [72 + dm.sin(t * 1.4) * 18, t * 24, 45], '#D6361F', 4]]) {
    sc.addTorus({ id, pos: [0, 1.22, 0], rotDeg, radius: r, innerRadius: ir, segments: 30, color, partId });
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * dm.TAU + t * 0.95, rad = 1.56 + 0.09 * dm.sin(t * 2 + i);
    sc.addSphere({ id: 'coord_' + i, pos: [dm.cos(a) * rad, 1.24 + 0.46 * dm.cos(a + t * 0.6), dm.sin(a) * 0.6 + 0.35], radius: 0.088, segments: 12, color: i % 2 === 0 ? '#38F2FF' : '#F7F3EA', emissive: i % 3 === 0 ? '#D6361F' : '#38F2FF', partId: i % 3 === 0 ? 4 : 2 });
  }
  sc.addSvg([{ d: 'M 0.07 0.09 H 0.93 V 0.91 H 0.07 Z', strokeHex: '#38F2FF', strokeWidth: 1.3, opacity: 0.45 }, { d: 'M 0.24 0.78 Q 0.50 0.16 0.76 0.78', strokeHex: '#38F2FF', strokeWidth: 1.5, opacity: 0.52 }, { d: 'M 0.08 0.50 H 0.14 M 0.86 0.50 H 0.92', strokeHex: '#D6361F', strokeWidth: 1.8, opacity: 0.85 }], { id: 'sobel_arcs', zOrder: 'front', normalizedCoords: true });
  sc.addNode({ kind: 'text', id: 'sobel_hdr', text: 'C11 // EDGE-DIRECTED SOBEL ASCII', x: 0.5, y: 0.09, fontSize: 26, style: 'mono', colorHex: '#EAFFFF', align: 'center', backdropHex: '#07080C', safeZoneClamp: true });
  return sc.build();
}
`;

/** Shot 08 (1980..2279): Deterministic `sakugra_eval` `buildFrame(t, frame, ctx)` for A01 Chrome Armillary. */
export const SHOT_08_CHROME_ARMILLARY_EVAL_SCRIPT = `
export function buildFrame(t, frame, ctx) {
  const dm = ctx.sakugra.detMath, coil = dm.smoothstep(0, 1, dm.clamp01(ctx.progress));
  const ang = t * 14 + coil * coil * 28;
  const b = (frame % 30) / 30, kick = 1 + 0.025 * (0.5 - 0.5 * dm.cos(b * dm.TAU)), tight = 1 - coil * 0.14;
  const camPos = ctx.sakugra.arc([[2.1, 1.48, 5.2], [0.55, 1.82, 4.85], [-1.05, 1.4, 4.45], [-0.35, 1.26, 4.2]], coil);
  const sc = ctx.scene.meta({ id: 'shot_08_chrome_armillary', title: 'Chrome Planetary Coil', fps: 60, durationFrames: 300 })
    .bg('#06070B', '#141A28').grid(-0.2, 1.1, '#1E3F73', 15).camera({ pos: camPos, target: [0, 1.15, 0], fovDeg: 40 - coil * 2.5 })
    .style('cybersigil_chrome', { detail: 72, grit: 12 })
    .light({ kind: 'directional', dir: [-0.45, 0.78, 0.52], colorHex: '#EEF6FF', intensity: 1.3 })
    .light({ kind: 'rim', dir: [0.65, 0.25, -0.7], colorHex: '#D6361F', intensity: 0.75 + coil * 0.35 })
    .light({ kind: 'point', pos: [0, 1.2, 1.4], colorHex: '#9FB2D4', intensity: 0.95, radius: 5 })
    .light({ kind: 'ambient', colorHex: '#1A2030', intensity: 0.28 })
    .addLathe({ id: 'chrome_spindle', pos: [0, 1.15, 0], rotDeg: [0, ang * 0.85, 0], scale: kick, segments: 24, profile: [[0.01, -0.76], [0.22, -0.5], [0.12, -0.24], [0.38, 0], [0.12, 0.24], [0.22, 0.5], [0.01, 0.76]], color: '#EEF6FF', material: { metallic: 0.92, roughness: 0.14, partId: 1 } })
    .addTorus({ id: 'planetary_torus', pos: [0, 1.15, 0], rotDeg: [66 + dm.sin(t * 0.9) * 8, ang * 0.75, 12], radius: 0.98 * tight, innerRadius: 0.13, segments: 32, color: '#DCE8FA', material: { metallic: 0.95, roughness: 0.12, partId: 2 } });
  for (const [id, r, ir, rotDeg, color, partId] of [['gyro_a', 1.24 * tight, 0.034, [22 + ang * 0.6, t * 14, 15], '#EEF6FF', 2], ['gyro_b', 0.72 * tight, 0.03, [-50, -ang * 1.1, 36 + t * 10], '#D6361F', 4], ['gyro_c', 1.34 * tight, 0.026, [84, t * 12, -ang * 0.8], '#9FB2D4', 3]]) {
    sc.addTorus({ id, pos: [0, 1.15, 0], rotDeg, radius: r, innerRadius: ir, segments: 28, color, material: { metallic: 0.9, roughness: 0.16, partId } });
  }
  sc.addParticles({ id: 'chrome_sparks', count: 80, boundsMin: [-2.6, 0, -2.4], boundsMax: [2.6, 2.7, 2.4], sizePx: 2, colorHex: '#EEF6FF', velocity: [0, 0.24, 0], turbulence: 0.06, seed: 808, additive: true });
  sc.addNode({ kind: 'text', id: 'chrome_label', text: 'A01 // PROCEDURAL EVAL + CHROME', x: 0.5, y: 0.87, fontSize: 26, style: 'mono', colorHex: '#EEF6FF', align: 'center', backdropHex: '#06070B', safeZoneClamp: true });
  return sc.build();
}
`;

/** Shot 01 fallback scene (architectural armillary + museum bust on stepped plinth). */
export function buildShot01ClayFallbackScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  return makeScene('shot_01_clay_fallback', 'Cold Open Armillary & Bust', w, h, 300, seed, {
    backgroundHex: P.ink, skyHorizonHex: '#24201B', groundGrid: grd(1.25, P.inkSecondary),
    camera: camArc([[-1.8, 1.85, 5.65], [0.1, 1.68, 5.2], [1.35, 1.55, 4.95]], [0, 1.06, 0], 38, 299, 8),
    lights: lights3(P.rag, P.vellum, '#6E6052', [-0.55, 0.72, 0.42], 0.75),
    style: { cartridgeId: 'dore_engraving', detail: 68, grit: 16 },
    nodes: [
      ...plinth('s01', '#D8CFC0', P.inkSecondary),
      prim('s01_socle', 'lathe', { pos: [0, 0.72, 0], segments: 24, profile: [[0.01, -0.28], [0.34, -0.28], [0.22, -0.1], [0.46, 0.16], [0.36, 0.32], [0.16, 0.42], [0.18, 0.56], [0.01, 0.56]], tone: P.vellum, rough: 0.7, metal: 0.04 }),
      prim('s01_head', 'ellipsoid', { pos: [0, 1.48, 0], size: [0.46, 0.58, 0.5], segments: 24, tone: P.rag, rough: 0.68, metal: 0.04 }),
      tor('s01_arm_o', [0, 1.18, 0], [24, 15, 8], 1.16, 0.036, '#C9B594', 3, [6, 18, 4]),
      tor('s01_arm_i', [0, 1.18, 0], [-38, 42, -16], 0.84, 0.028, P.vermilion, 4, [-10, -22, 8]),
      frameSvg('s01_frame', P.rag, P.vermilion),
    ],
  });
}

/** Shot 03 (600..899): Kinetic editorial typography hook + 3D prism monument on warm rag stock. */
export function buildShot03PrismHookScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  return makeScene('shot_03_prism_hook', 'Teach AI to Draw', w, h, 300, seed, {
    backgroundHex: P.rag, skyHorizonHex: P.vellum, groundGrid: grd(1.4, '#CFC6B4'),
    camera: camArc([[-1.55, 1.72, 6.15], [0.15, 1.54, 5.65], [0.95, 1.42, 5.4]], [0, 1.05, 0], 38, 299, 8),
    lights: lights3('#FFFDF8', P.cobalt, '#D8D0C2'),
    style: { cartridgeId: 'vector_surrealism_totem', detail: 70, grit: 10 }, audioSync: { bpm: 120, beatFrames: B300 },
    nodes: [
      ...plinth('s03', P.cobalt, P.ink),
      prim('s03_prism', 'prism', { pos: [0, 1.08, 0], rotDeg: [0, 22, 0], radius: 0.44, height: 1.32, segments: 6, motion: { spinDegPerSec: [0, 14, 0], beatPulseScale: 0.04 }, tone: P.ink, rough: 0.35, metal: 0.25 }),
      tor('s03_halo', [0, 1.24, 0], [58, -18, 12], 0.88, 0.042, P.vermilion, 4, [4, -20, 6]),
      prim('s03_orb', 'sphere', { pos: [0, 1.94, 0], radius: 0.16, segments: 20, motion: { bob: { axis: 'y', amp: 0.05, hz: 0.8 } }, tone: P.cobalt, rough: 0.25, metal: 0.5, partId: 3 }),
      frameSvg('s03_rules', P.ink, P.vermilion, [{ d: 'M 0.14 0.22 H 0.86 M 0.14 0.78 H 0.86', strokeHex: P.ink, strokeWidth: 1.1, opacity: 0.3 }]),
      txt('s03_eyebrow', 'SAKUGRA ATELIER // ZERO AI PIXELS', 0.075, 22, 'mono', P.rag, { backdropHex: P.cobalt }),
      txt('s03_h1', 'INSTEAD OF GENERATING', 0.155, 42, 'serif', P.rag, { backdropHex: P.ink, kinetic: 'slide_up', startFrame: 6 }),
      txt('s03_h2', 'TEACH AI TO DRAW', 0.84, 50, 'poster', P.rag, { backdropHex: P.ink, kinetic: 'slide_up', startFrame: 24 }),
    ],
  });
}

/** Shot 04 (900..1139): Escalating beat-locked cutout/totem showcase (`F31` + `E21` accent). */
export function buildShot04TotemBeatScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  const pts: readonly Vec3[] = [[1.12, 1.36, 0.32], [-1.12, 1.54, -0.22], [0.85, 2.02, -0.45], [-0.88, 0.95, 0.48]];
  return makeScene('shot_04_totem_beat', 'Beat-Locked Totem', w, h, 240, seed, {
    backgroundHex: P.vellum, skyHorizonHex: P.rag, groundGrid: grd(1.2, '#C8BFA9'),
    camera: camArc([[1.6, 1.75, 5.9], [0.25, 1.92, 5.45], [-1.35, 1.58, 5.25]], [0, 1.04, 0], 39, 239, 6),
    lights: lights3('#FFFDF8', P.vermilion, '#D5CBB8', [0.45, 0.78, 0.42], 0.78),
    style: { cartridgeId: 'vector_surrealism_totem', detail: 72, grit: 14 }, audioSync: { bpm: 120, beatFrames: B240 },
    nodes: [
      ...plinth('s04', P.ink, P.inkSecondary),
      prim('s04_arch', 'arch', { pos: [0, 0.44, 0], size: [1.32, 1.48, 0.36], innerRadius: 0.22, segments: 18, tone: P.cobalt }),
      prim('s04_orb', 'sphere', { pos: [0, 1.12, 0.08], radius: 0.34, segments: 24, motion: { beatPulseScale: 0.09, bob: { axis: 'y', amp: 0.05, hz: 1.0 } }, tone: P.vermilion, rough: 0.3, partId: 4 }),
      tor('s04_ring', [0, 1.12, 0.08], [62, 18, -14], 0.62, 0.034, P.ink, 3, [8, 36, -10]),
      ...pts.map((pos, i) => prim(`s04_g_${i}`, i % 2 === 0 ? 'box' : 'cone', { pos, size: [0.22, 0.22, 0.22], radius: 0.14, height: 0.28, motion: { spinDegPerSec: [12, i % 2 === 0 ? 24 : -24, 8], beatPulseScale: 0.07 }, tone: i % 2 === 0 ? P.ink : P.cobalt, partId: i === 0 ? 4 : 3 })),
      frameSvg('s04_guides', P.ink, P.cobalt),
      txt('s04_caption', '33 DETERMINISTIC CARTRIDGES // 120 BPM LOCK', 0.87, 28, 'mono', P.rag, { backdropHex: P.ink }),
    ],
  });
}

/** Shot 05 (1140..1379): Inline 3D specimen scene for `proof_plate` (`A04` Vermilion Ink editorial card). */
export function buildShot05ZineSpecimenScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  return makeScene('shot_05_zine_specimen', 'Zero Diffusion Weights', w, h, 240, seed, {
    backgroundHex: P.rag, skyHorizonHex: P.vellum, camera: { pos: [0, 1.1, 4.8], target: [0, 1.02, 0], fovDeg: 38 },
    lights: lights3('#FFFDF8', P.vermilion, '#D8CFC0', [-0.5, 0.72, 0.48], 0.9),
    style: { cartridgeId: 'vermilion_punk_zine', detail: 74, grit: 18 },
    nodes: [
      ...plinth('s05', P.ink, '#2B1414'),
      prim('s05_core', 'prism', { pos: [0, 1.1, 0], radius: 0.38, height: 1.18, segments: 6, motion: { spinDegPerSec: [0, -14, 0] }, tone: P.vermilion, partId: 4 }),
      prim('s05_crown', 'cone', { pos: [0, 1.88, 0], radius: 0.44, height: 0.42, segments: 6, tone: P.ink }),
      tor('s05_ring', [0, 1.14, 0], [66, 22, 0], 0.76, 0.04, P.ink, 3, [6, 24, 0]),
      frameSvg('s05_marks', P.ink, P.vermilion),
      txt('s05_top', '0 DIFFUSION WEIGHTS', 0.11, 48, 'poster', P.ink),
      txt('s05_bot', '33 DETERMINISTIC CARTRIDGES', 0.85, 34, 'mono', P.rag, { backdropHex: P.vermilion }),
    ],
  });
}

/** Shot 06 (1380..1679): 60fps cinema sweep through luminous archway & `sdfForge` CSG monolith (`E23` + `F29`). */
export function buildShot06SfumatoSdfScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  return makeScene('shot_06_sfumato_sdf', 'Sfumato Archway & Monolith', w, h, 300, seed, {
    backgroundHex: P.sfumatoNight, skyHorizonHex: '#181130', groundGrid: grd(1.4, '#36266E', 16),
    fog: { colorHex: '#0D091C', start: 7.5, end: 18 },
    camera: camArc([[-2.2, 1.56, 6.6], [-0.35, 1.78, 5.9], [1.4, 1.48, 5.4]], [0, 1.12, 0], 40, 299, 6),
    lights: [
      { kind: 'directional', dir: [-0.46, 0.78, 0.54], colorHex: '#FFFDF8', intensity: 1.65 },
      { kind: 'rim', dir: [0.52, 0.36, -0.74], colorHex: '#FFF4E0', intensity: 1.35 },
      { kind: 'ambient', colorHex: '#6E62A6', intensity: 0.44 },
      { kind: 'point', pos: [0, 1.85, 1.25], colorHex: '#FFF9F0', intensity: 1.5, radius: 6.5 },
    ],
    style: { cartridgeId: 'sfumato_violet_portal', detail: 76, grit: 10 }, audioSync: { bpm: 120, beatFrames: B300 },
    nodes: [
      ...plinth('s06', '#DCD4FF', '#584B8C'),
      prim('s06_arch', 'arch', { pos: [0, 0.44, -0.15], size: [1.85, 2.15, 0.38], innerRadius: 0.24, segments: 22, tone: '#ECE6FF', partId: 2 }),
      { kind: 'mesh_asset', id: 's06_sdf_monolith', assetId: 'sdf_atelier_monolith', pos: [0, 0.5, 0.05], scale: 2.25, motion: { spinDegPerSec: [0, 12, 0], beatPulseScale: 0.035 }, material: { baseToneHex: '#FFFFFF', roughness: 0.26, metallic: 0.24, partId: 1 } },
      prim('s06_obelisk', 'prism', { pos: [0, 1.1, 0.05], radius: 0.28, height: 1.12, segments: 8, motion: { spinDegPerSec: [0, 12, 0] }, tone: '#FFFFFF' }),
      prim('s06_crown', 'sphere', { pos: [0, 1.94, 0.05], radius: 0.2, segments: 20, motion: { bob: { axis: 'y', amp: 0.07, hz: 0.75 }, beatPulseScale: 0.06 }, tone: '#FFFFFF', emissive: '#FFF5EB', emissiveIntensity: 1.0, partId: 4 }),
      { kind: 'particles', id: 's06_motes', count: 110, boundsMin: [-2.8, 0.1, -2.2], boundsMax: [2.8, 3.0, 2.2], sizePx: 2, colorHex: '#F3EEFF', velocity: [0, 0.28, 0], turbulence: 0.16, seed: seed + 606, additive: true },
      txt('s06_label', 'E23 // 60 FPS SFUMATO + SDF CSG', 0.89, 25, 'mono', '#F7F3EA', { backdropHex: P.sfumatoNight }),
    ],
  });
}

/** Shot 09 (2280..2399): 2.0s Noir anticipation coil converging toward the 150ms silence vacuum (`D16`). */
export function buildShot09NoirCoilScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  const blade = (id: string, x0: number, y0: number, y1: number) => prim(id, 'box', {
    pos: [x0 * 0.85, 1.18, 0.15], size: [0.14, 1.28, 0.26], tone: '#E4EEFC', rough: 0.2, metal: 0.86, partId: 2,
    motion: { c2Arc: { waypoints: [[x0, y0, 0.3], [x0 * 0.65, y1, 0.18], [x0 * 0.43, 1.18, 0.08]], startFrame: 0, endFrame: 119, settleFrames: 9 } },
  });
  return makeScene('shot_09_noir_coil', 'Obsidian Pre-Vacuum Coil', w, h, 120, seed, {
    backgroundHex: P.obsidian, skyHorizonHex: '#111624', groundGrid: grd(1.5, '#1D2940', 16),
    fog: { colorHex: P.obsidian, start: 5.5, end: 15 },
    camera: camArc([[0.9, 1.32, 4.9], [0.2, 1.24, 4.25], [0, 1.18, 3.75]], [0, 1.16, 0], 40, 119, 9),
    lights: [...lights3('#F4F8FF', P.cyanTelemetry, '#2A3854', [-0.35, 0.82, 0.44], 1.3), { kind: 'point', pos: [0, 1.2, 1.4], colorHex: P.vermilion, intensity: 0.9, radius: 4.5 }],
    style: { cartridgeId: 'raymarched_pbr_noir', detail: 80, grit: 16, environmentMode: 'wet_night' },
    nodes: [
      prim('s09_monolith', 'prism', { pos: [0, 1.18, 0], radius: 0.44, height: 1.68, segments: 6, tone: '#A8BFE2', rough: 0.18, metal: 0.82, motion: { keyframes: [{ frame: 0, rotDeg: [0, 0, 0], scale: 0.92, ease: 'ease_in_out' }, { frame: 110, rotDeg: [0, 60, 0], scale: 1.06, ease: 'ease_in_out' }, { frame: 119, rotDeg: [0, 60, 0], scale: 1.06, ease: 'step' }] } }),
      blade('s09_blade_l', -1.3, 1.32, 1.22),
      blade('s09_blade_r', 1.3, 1.04, 1.14),
      prim('s09_spark', 'sphere', { pos: [0, 1.18, 0.48], radius: 0.12, segments: 16, tone: P.vermilion, emissive: P.vermilion, emissiveIntensity: 1.0, partId: 4 }),
    ],
  });
}

/** Shot 10 (2400..2759): Inline sculpted hero for Climax 4-Pass AOV Peel (`Base Tone / Normals / Shadow / Print`). */
export function buildShot10ClimaxPeelScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  const base = buildShot06SfumatoSdfScene(w, h, seed + 100);
  return {
    ...base, id: 'shot_10_climax_peel_scene', title: 'Climax 4-Pass AOV Breakdown', durationFrames: 360,
    nodes: [
      ...base.nodes.filter((n) => n.kind !== 'text' && n.kind !== 'mesh_asset'),
      tor('s10_armillary', [0, 1.34, 0.08], [34, 18, -12], 1.12, 0.044, P.vermilion, 4, [6, 28, -8]),
    ],
  };
}

/** Shot 11 (2760..3119): Fallback scene for 3-angle Blender clay-to-styled proof showcase (`E23`). */
export function buildShot11BlenderFallbackScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  return makeScene('shot_11_blender_fallback', 'Three-Angle Clay-to-Styled Proof', w, h, 360, seed, {
    backgroundHex: P.sfumatoNight, skyHorizonHex: '#181130', groundGrid: grd(1.4, '#36266E', 16),
    camera: camArc([[-2.5, 1.85, 6.35], [0, 2.15, 6.15], [2.1, 1.56, 5.85], [0.42, 1.62, 5.75]], [0, 1.15, 0], 39, 359, 8),
    lights: [
      { kind: 'directional', dir: [-0.48, 0.78, 0.5], colorHex: '#FFFDF8', intensity: 1.55 },
      { kind: 'rim', dir: [0.55, 0.35, -0.72], colorHex: '#E6DEFF', intensity: 1.25 },
      { kind: 'ambient', colorHex: '#5E5296', intensity: 0.42 },
    ],
    style: { cartridgeId: 'sfumato_violet_portal', detail: 76, grit: 10 },
    nodes: [
      ...plinth('s11', '#DCD4FF', '#4F4280'),
      prim('s11_spire', 'prism', { pos: [0, 1.18, 0], radius: 0.42, height: 1.5, segments: 8, tone: '#FFFFFF' }),
      prim('s11_orb', 'sphere', { pos: [0, 2.1, 0], radius: 0.2, segments: 18, tone: '#FFFFFF', emissive: P.sfumatoViolet, emissiveIntensity: 0.9, partId: 4 }),
      col('s11_col_l', [-1.08, 1.14, -0.12], 0.14, 1.86, '#D0C6F5'),
      col('s11_col_r', [1.08, 1.14, -0.12], 0.14, 1.86, '#D0C6F5'),
      tor('s11_halo', [0, 1.38, 0], [32, 20, 0], 1.02, 0.04, '#FFFFFF', 3, [8, 22, 6]),
    ],
  });
}

/** Shot 12 (3120..3599): Inline Copperplate & Risograph F03 seal colophon plate scene (`B10`). */
export function buildShot12SealPlateScene(w: number, h: number, seed: number): UnifiedSceneDoc {
  return makeScene('shot_12_provenance_seal', 'Sakugra Provenance Seal', w, h, 480, seed, {
    backgroundHex: P.rag, skyHorizonHex: P.rag, camera: { pos: [0, 0.84, 4.4], target: [0, 0.84, 0], fovDeg: 38 },
    lights: [{ kind: 'directional', dir: [-0.35, 0.72, 0.6], colorHex: '#FFFDF8', intensity: 1.15 }, { kind: 'ambient', colorHex: P.vellum, intensity: 0.45 }],
    style: { cartridgeId: 'risograph_2ink', detail: 66, grit: 14 },
    nodes: [
      tor('s12_bezel', [0, 0.86, 0], [90, 0, 0], 0.72, 0.08, P.vermilion, 4),
      prim('s12_core', 'cylinder', { pos: [0, 0.86, -0.02], rotDeg: [90, 0, 0], radius: 0.56, height: 0.08, segments: 24, tone: P.cobalt, partId: 2 }),
      frameSvg('s12_rules', P.ink, P.vermilion, [{ d: 'M 0.18 0.25 H 0.82 M 0.18 0.75 H 0.82', strokeHex: P.ink, strokeWidth: 1.2, opacity: 0.35 }]),
      txt('s12_brand', 'SAKUGRA', 0.12, 56, 'serif', P.ink),
      txt('s12_zero_ai', '0 AI PIXELS // SAKUGRA.COM', 0.79, 34, 'mono', P.cobalt),
      txt('s12_footer', 'SHA-256 VERIFIED // C2PA CONTENT CREDENTIALS', 0.87, 22, 'mono', P.inkSecondary),
    ],
  });
}
