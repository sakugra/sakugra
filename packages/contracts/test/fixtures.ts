/** Small valid instances of every contract schema, shared by the conformance suite. */
import * as c from '../src/index.ts';

const I: c.Quat = [0, 0, 0, 1];
const H = 'ab'.repeat(32);

export const skeleton: c.SkeletonSpec = {
  id: 'fixture_skel',
  bones: [
    { name: 'Root', parent: null, rest_pos: [0, 0, 0], rest_rot: I, length: 0 },
    { name: 'Hips', parent: 'Root', rest_pos: [0, 0.9, 0], rest_rot: I, length: 0.2, limits: { swing_deg: 40, twist_deg: [-30, 30] } },
    { name: 'Spine', parent: 'Hips', rest_pos: [0, 0.2, 0], rest_rot: I, length: 0.3 },
    { name: 'RightHand', parent: 'Spine', rest_pos: [-0.3, 0.2, 0], rest_rot: I, length: 0.08, limits: { swing_deg: 80, twist_deg: [-90, 90], hinge_deg: [5, 150] } },
  ],
  sockets: [{ name: 'CF_Weapon_R', bone: 'RightHand', pos: [0, 0.04, 0], rot: I }],
};

export const rigPreset: c.RigPreset = {
  id: 'fixture_rig',
  skeleton,
  cell: [96, 96],
  metres_per_texel: 0.026,
  ramp_spec: 'hero',
  tubes: [
    {
      id: 'trunk',
      occlusion_group: c.OCCLUSION_GROUP.trunk,
      part_class: c.PART_CLASS.trunk,
      verts_per_ring: 14,
      rings: [
        { bone: 'Hips', s: 0, rx: 0.16, rz: 0.1, exponent: 2.5, offset: [0, 0], material: 1 },
        { bone: 'Spine', s: 1, rx: 0.19, rz: 0.11, exponent: 3, offset: [0, 0.01], material: 1 },
      ],
      cap_start: 'round',
      cap_end: 'round',
    },
  ],
  layers: [
    { id: 'tunic', kind: 'shell', tube: 'trunk', material: 1, u_range: [0, 0.8], offset_texels: 0.75, hem_noise_px: 2, layer_priority: 3, seed: 4 },
    { id: 'wrap', kind: 'paint', tube: 'trunk', material: 2, u_range: [0.1, 0.2], theta_range_deg: [0, 360], layer_priority: 2 },
  ],
  strokes: [{ id: 'clavicle', tube: 'trunk', points: [{ u: 0.9, theta_deg: -40 }, { u: 0.9, theta_deg: 40 }], width_px: 1, material: 1, layer_priority: 4 }],
  capsules: [{ id: 'torso', bone: 'Spine', a: [0, 0, 0], b: [0, 0.3, 0], radius: 0.14 }],
  rest_pose: { Spine: I },
};

export const weapon: c.WeaponSpec = {
  id: 'fixture_blade',
  socket: { bone: 'RightHand', pos: [0, 0.04, 0], rot: I },
  crystals: [{ id: 'blade', kind: 'blade', a: [0, 0.1, 0], b: [0, 1.2, 0], half_width_m: 0.05, half_depth_m: 0.015, sides: 4, material: 6 }],
  shafts: [{ id: 'grip', a: [0, -0.1, 0], b: [0, 0.1, 0], width_px: 1, material: 2, layer_priority: 5, depth_test: true, dotted: { on_px: 1, off_px: 1 } }],
  emission: [{ id: 'core', kind: 'core_segment', a: [0, 0.1, 0], b: [0, 1.2, 0], core_width_px: 1, halo_radius_px: 3, intensity: 1, material: 6 }],
  smear: { subframes: 8, trail: [[0, 0.3, 0], [0, 1.2, 0]], arc_bias_px: 0.75, max_width_px: 6, material: 6 },
  halo: {
    center_bone: 'Spine', center_offset: [0, 0.2, -0.2], radius_m: 0.45, turns_per_loop: 1, tilt_deg: 25, precession_turns_per_loop: 1,
    ball_radius_m: 0.07, chain_links: 6, head_clearance_m: 0.05, counter_lean_deg: [3, 8],
  },
  tip: [0, 1.2, 0],
  occlusion_group: c.OCCLUSION_GROUP.weapon,
};

const key = (t_ms: number, a: number, contact_l: boolean): c.MotionKey => ({
  t_ms,
  rel_duration: 1,
  root_texels: [0, t_ms === 150 ? 1 : 0, 0],
  rot: [c.qFromAxisAngle([1, 0, 0], a), I],
  flags: { contact_l, contact_r: !contact_l, hit: false, smear: false },
});

export const motionClip: c.MotionClip = {
  id: 'fixture_walk',
  fps: 6.667,
  base_tick_ms: 5,
  periodic: true,
  period_ms: 600,
  nominal_velocity: [0, 0, 1.2],
  view_bias: 0,
  cell: [96, 96],
  bones: ['Hips', 'Spine'],
  keys: [key(0, 0.2, true), key(150, 0.05, true), key(300, -0.2, false), key(450, -0.05, false)],
  spring: { wn: 18, zeta: 0.6 },
};

export const posedTrack: c.PosedRigTrack = {
  clip_id: 'fixture_walk',
  preset_id: 'fixture_rig',
  periodic: true,
  period_ms: 600,
  tick_ms: 5,
  n_ticks: 120,
  bones: ['Hips', 'Spine'],
  pos: new Float64Array(120 * 2 * 3),
  rot: new Float64Array(120 * 2 * 4),
  key_ticks: [0, 30, 60, 90],
  nominal_velocity: [0, 0, 1.2],
  capsules: rigPreset.capsules,
};

export const clothSpec: c.ClothSpec = {
  id: 'fixture_streamer',
  topology: 'ladder',
  rows: 5,
  cols: 2,
  anchor: { bone: 'Spine', points: [[-0.02, 0.28, -0.1], [0.02, 0.28, -0.1]] },
  seg_len_m: 0.08,
  particle_mass: 0.02,
  stretch_k: 400,
  bend_k: 20,
  damping: 4,
  twist_limit_deg: 35,
  tether_ratio: 1.05,
  gravity: [0, -9.81, 0],
  rest_hang: { dir: [0, -1, 0], k: 0.5 },
  aero: { drag: 0.6, lift: 0.3 },
  wind: { base: [0, 0, 0], curl_amp: 0.4, curl_scale: 0.5, rho: 1, seed: 11 },
  collision: { margin_texels: 0.5, friction: 0.3 },
  render: { material_front: 4, material_back: 4, occlusion_group: c.OCCLUSION_GROUP.cloth, part_class: c.PART_CLASS.scarf, layer_priority: 6, stroke_width_px: 1, switch_group: 1 },
};

export const clothBake: c.ClothBake = {
  spec_id: 'fixture_streamer',
  clip_id: 'fixture_walk',
  rows: 5,
  cols: 2,
  n_keys: 4,
  key_ticks: [0, 30, 60, 90],
  positions: new Float64Array(4 * 5 * 2 * 3),
  telemetry: { cycles: 14, residual_texels: 3e-9, damping_scale: 1, period_doubling_detected: false, substeps_per_tick: 2, tip_nyquist_ratio: 0.01 },
};

export const look: c.LookSpec = {
  id: 'sakugra_pixel',
  style: 'sakugra_pixel',
  shading_mode: 'baked',
  outline_mode: 'outside',
  light_dir: [-0.4082482904638631, 0.8164965809277261, 0.4082482904638631],
  ambient: 0.25,
  rim: 0.2,
  coverage_threshold: 0.5,
  crease_tau_px: 1.5,
  class_weights: [1, 1.2, 2, 2, 2, 1.8, 1.4, 1.1, 1.5],
  cluster_filter: true,
  emission_bayer: 4,
};

export const pixelPatch: c.PixelPatch = { geometry_hash: H, clip_id: 'fixture_walk', dir: 'se', frame: 2, edits: [{ x: 40, y: 22, index: 5 }, { x: 41, y: 22, index: -1 }] };

const flags = { contact_l: true, contact_r: false, hit: false, smear: false };
const row = (): ([number, number] | null)[] => [[48, 20], [48, 21], null, [49, 20]];
export const manifest: c.ExportManifest = {
  schema_version: c.SCHEMA_VERSION,
  generator: 'sakugra',
  character: 'capsule_man',
  anim: 'walk',
  weapon: 'fixture_blade',
  cell: [96, 96],
  columns: 4,
  rows: [...c.DIRS_8],
  origin_px: [48, 78],
  ground_y_px: 79,
  metres_per_texel: 0.026,
  fps: 6.667,
  loop: true,
  base_tick_ms: 5,
  rel_durations: [1, 1, 1, 1],
  palette: 'hero',
  palette_sha256: H,
  look: 'sakugra_pixel',
  shading_mode: 'baked',
  seed: 1,
  files: { diffuse: { path: 'walk.png', sha256: H }, normal: { path: 'walk_n.png', sha256: H }, emission: null },
  frame_scene_sha256: [H, H, H, H],
  key_flags: [flags, flags, flags, flags],
  anchors: { head_top: [row(), row(), row(), row(), row(), row(), row(), row()], hurtbox: new Array(8).fill([[40, 10, 16, 68], [40, 10, 16, 68], [40, 10, 16, 68], null]) },
};

export const gateReport: c.GateReport = {
  schema_version: c.SCHEMA_VERSION,
  tool: 'sakugra-gate',
  target: 'out/tracer/capsule_man/walk',
  gates: c.GATE_NAMES.map((name, i) => ({ id: i + 1, name, status: i === 7 ? ('skip' as const) : ('pass' as const), metrics: { rows: 8, ok: true, note: 'fixture' }, failures: [] })),
  pass: true,
};

export function frameScene(): c.FrameScene {
  const b = new c.FrameSceneBuilder(2, 300);
  const at = { partId: 7, occlusionGroup: c.OCCLUSION_GROUP.trunk, materialId: 1, layerPriority: 2, partClass: c.PART_CLASS.trunk };
  const n: c.Vec3 = [0, 0, 1];
  const v0 = b.vertex([-0.1, 0.5, 0], n);
  const v1 = b.vertex([0.1, 0.5, 0], n);
  const v2 = b.vertex([0.1, 0.9, 0], n);
  const v3 = b.vertex([-0.1, 0.9, 0], n);
  b.quad(v0, v1, v2, v3, at);
  b.stroke([0.2, 0.9, 0], [0.2, 1.6, 0.1], { ...at, partId: 300, partClass: c.PART_CLASS.weapon, occlusionGroup: c.OCCLUSION_GROUP.weapon, widthPx: 1, flags: c.STROKE_FLAG.depth_test | c.STROKE_FLAG.dotted, dash: [2, 1], switchGroup: 3 });
  b.emission(c.EMISSION_KIND.core_segment, [0.2, 0.9, 0], [0.2, 1.6, 0.1], 1, 3, 1, 6);
  b.anchorPoint(c.ANCHOR.head_top, [0, 1.8, 0]);
  b.anchorBox(c.ANCHOR.hurtbox, [-0.2, 0, -0.1], [0.2, 1.8, 0.1]);
  return b.finish();
}

export const telemetry: c.ExportTelemetry = {
  schema_version: c.SCHEMA_VERSION,
  recipe: 'tracer',
  limb_rings: [{ tube: 'arm_l', ring: 2, rest_width_m: 0.11, min_width_m: 0.104 }],
  ink_pairs: { '1-2': 40, '4-5': 12 },
  flagged_texels: [[0, 0, 40, 60], [7, 3, 41, 61]],
  stroke_modes: { '1': ['mesh', 'mesh', 'stroke', 'mesh', 'mesh', 'mesh', 'stroke', 'mesh'] },
  cloth: [{ spec_id: 'fixture_streamer', cycles: 12, residual_texels: 4e-6, damping_scale: 1, period_doubling_detected: false, substeps_per_tick: 2, tip_nyquist_ratio: 0.016 }],
  loop: { frame0_after_T_sha256: Array.from({ length: 8 }, () => H), frame0_after_2T_sha256: Array.from({ length: 8 }, () => H), residual_2T_texels: 2e-6 },
  motion_n_min: 12,
};
