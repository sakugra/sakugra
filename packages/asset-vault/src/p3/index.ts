import { BEAM_SHADER, CARTRIDGE_POST_SHADER, FLOOR_SHADER, GBUFFER_SHADER, GLASS_SHADER } from './godotShaders.ts';

export * from './architecture.ts';
export { BEAM_SHADER, CARTRIDGE_POST_SHADER, FLOOR_SHADER, GBUFFER_SHADER, GLASS_SHADER };
// The 16-bone hero hand was already promoted into rig-core by Wave 1; the vault re-exports it.
export { HeroHandActor, getWatertightHandMeshData, poseHandMesh, retargetHand, type HandPose } from '@sakugra/rig-core';

/** The seven cartridge kernels in `CARTRIDGE_POST_SHADER`, by the `cartridge` uniform value. */
export const GODOT_CARTRIDGE_PORTS = [
  { uniform: 0, code: 'D20', cartridgeId: 'cad_cutaway', glsl: 'k_cad' },
  { uniform: 1, code: 'C12', cartridgeId: 'quadtree_reticles', glsl: 'k_quad' },
  { uniform: 2, code: 'D17', cartridgeId: 'affine_vertex_wobble', glsl: 'k_affine' },
  { uniform: 3, code: 'C15', cartridgeId: 'technical_xray_4pass', glsl: 'k_xray' },
  { uniform: 4, code: 'C14', cartridgeId: 'crt_shadow_mask', glsl: 'k_crt' },
  { uniform: 5, code: 'D16', cartridgeId: 'raymarched_pbr_noir', glsl: 'k_noir' },
  { uniform: 6, code: 'E21', cartridgeId: 'webcore_mixed_collage', glsl: 'k_web' },
] as const;

/** Vault file name -> shader source (Godot 4.7.2 Forward+). Written to `vault/visual/vfx/godot/`. */
export const GODOT_SHADER_FILES: Readonly<Record<string, string>> = {
  'cartridge_post.gdshader': CARTRIDGE_POST_SHADER,
  'gbuffer.gdshader': GBUFFER_SHADER,
  'glass_cauchy.gdshader': GLASS_SHADER,
  'beam_coaxial.gdshader': BEAM_SHADER,
  'floor_checker.gdshader': FLOOR_SHADER,
};
