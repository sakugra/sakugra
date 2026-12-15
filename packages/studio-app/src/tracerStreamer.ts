/**
 * The tracer's throat streamer: the one ClothSpec the Phase 0.5 tracer bullet carries.
 * In its own module so recipes that reuse it do not import the tracer recipe.
 * Pure, no Node or DOM imports. `recipes.ts` re-exports it (other packages import it there).
 */
import { ClothSpec, OCCLUSION_GROUP, PART_CLASS, RAMP_SPECS, assertValid, materialId } from '@sakugra/contracts';

export function tracerStreamer(): ClothSpec {
  const scarf = materialId(RAMP_SPECS.hero, 'scarf_crimson');
  const spec: ClothSpec = {
    id: 'tracer_streamer',
    topology: 'ladder',
    rows: 5,
    cols: 2,
    anchor: { bone: 'Spine', points: [[-0.035, 0.27, -0.13], [0.035, 0.27, -0.13]] },
    seg_len_m: 0.07,
    particle_mass: 0.02,
    stretch_k: 300,
    bend_k: 30,
    damping: 4,
    twist_limit_deg: 35,
    tether_ratio: 1.08,
    gravity: [0, -9.81, 0],
    rest_hang: { dir: [0, -1, 0], k: 0.2 },
    aero: { drag: 0.12, lift: 0 },
    wind: { base: [0, 0, 0], curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 },
    collision: { margin_texels: 0.5, friction: 0.2 },
    render: { material_front: scarf, material_back: scarf, occlusion_group: OCCLUSION_GROUP.cloth, part_class: PART_CLASS.scarf, layer_priority: 5, stroke_width_px: 1, switch_group: 1 },
  };
  assertValid(ClothSpec, spec, 'tracer_streamer');
  return spec;
}
