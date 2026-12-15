// Dev smoke run: Capsule-Man walk with scarf, cloak and hair; prints solver telemetry.
import { RAMP_SPECS, materialId, standardCamera } from '@sakugra/contracts';
import { denseToClip, pickKeysUniform, synthWalkDense } from '../../mocap-bridge/src/index.ts';
import { CAPSULE_LEG, capsuleManPreset, poseTrack } from '../../rig-core/src/index.ts';
import { cloak, hairTufts, simulateClothSet, throatScarf } from '../src/index.ts';

const M = (n: string): number => materialId(RAMP_SPECS.hero, n);
const camera = standardCamera(96);
const dense = synthWalkDense(600);
const clip = denseToClip(dense, pickKeysUniform(dense, 4), { id: 'walk', cell: [96, 96], metres_per_texel: camera.metres_per_texel, nominal_velocity: [0, 0, 1.2], leg: CAPSULE_LEG });
const track = poseTrack(capsuleManPreset(), clip);
const which = process.argv[2] ?? 'all';
const pieces = [
  ...(which === 'all' || which === 'scarf' ? throatScarf({ material_front: M('scarf_crimson') }) : []),
  ...(which === 'all' || which === 'cloak' ? cloak({ material_front: M('cloth_ash') }) : []),
  ...(which === 'all' || which === 'hair' ? hairTufts({ material_front: M('hair') }) : []),
];
const t0 = performance.now();
const r = simulateClothSet(pieces, track, camera.metres_per_texel);
const ms = performance.now() - t0;
console.log(`substeps ${r.substeps_per_tick} cycles ${r.cycles} converged ${r.converged} in ${ms.toFixed(0)} ms`);
for (const p of r.pieces) {
  const t = p.telemetry;
  console.log(p.spec.id, JSON.stringify({ ...p.bake.telemetry, raises: t.damping_raises, slow: t.slow_contraction_detected, total: t.total_cycles, vres: t.velocity_residual_texels, r2T: p.loop?.residual_2T_texels, contacts: t.contacts, swept: t.swept_contacts, twist: t.twist_clamps, tether: t.tether_clamps, stretch: +t.max_stretch_ratio.toFixed(3), sep: +t.min_separation_m.toFixed(4), travel: [t.substeps_for_travel, t.substeps_for_stability] }));
  console.log('   hist', t.residual_history_texels.map((v) => v.toExponential(1)).join(' '));
  const n = p.spec.rows * p.spec.cols;
  const tip = (k: number): string => [0, 1, 2].map((d) => p.bake.positions[(k * n + n - 1) * 3 + d].toFixed(3)).join(',');
  console.log('   tip@keys', [0, 1, 2, 3].map(tip).join(' | '));
}
