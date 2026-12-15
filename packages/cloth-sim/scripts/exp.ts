// Dev experiment: convergence history of one builder piece under parameter overrides (JSON on argv).
import { RAMP_SPECS, materialId, standardCamera } from '@sakugra/contracts';
import { denseToClip, pickKeysUniform, synthWalkDense } from '../../mocap-bridge/src/index.ts';
import { CAPSULE_LEG, capsuleManPreset, poseTrack } from '../../rig-core/src/index.ts';
import { cloak, hairTufts, simulateClothSet, throatScarf, withCapsules, type ClothPiece } from '../src/index.ts';

const M = (n: string): number => materialId(RAMP_SPECS.hero, n);
const camera = standardCamera(96);
const dense = synthWalkDense(600);
const clip = denseToClip(dense, pickKeysUniform(dense, 4), { id: 'walk', cell: [96, 96], metres_per_texel: camera.metres_per_texel, nominal_velocity: [0, 0, 1.2], leg: CAPSULE_LEG });
const track0 = poseTrack(capsuleManPreset(), clip);
const which = process.argv[2] ?? 'scarf';
const over = JSON.parse(process.argv[3] ?? '{}');
const o = JSON.parse(process.argv[4] ?? '{}');
const legs = (['Left', 'Right'] as const).map((side) => ({ id: `thigh_${side.toLowerCase()}`, bone: `${side}UpperLeg`, a: [0, 0.03, 0] as [number, number, number], b: [0, CAPSULE_LEG.upper, 0] as [number, number, number], radius: 0.075 }));
const track = o.nocaps ? { ...track0, capsules: [] } : o.legs ? withCapsules(track0, legs) : track0;
let pieces: ClothPiece[] = which === 'scarf' ? throatScarf({ material_front: M('scarf_crimson') }) : which === 'cloak' ? cloak({ material_front: M('cloth_ash') }) : hairTufts({ material_front: M('hair') });
pieces = pieces.map((p) => ({ spec: { ...p.spec, ...over.spec, aero: { ...p.spec.aero, ...over.aero }, collision: { ...p.spec.collision, ...over.collision }, wind: { ...p.spec.wind, ...over.wind }, rest_hang: { ...p.spec.rest_hang, ...over.rest_hang } }, ext: { ...p.ext, ...over.ext } }));
if (o.single) pieces = [pieces[0]];
const t0 = performance.now();
const r = simulateClothSet(pieces, track, camera.metres_per_texel, { max_damping_raises: o.raises ?? 0, max_cycles: o.cycles ?? 16, substeps: o.substeps });
console.log(`substeps ${r.substeps_per_tick} cycles ${r.cycles} converged ${r.converged} in ${(performance.now() - t0).toFixed(0)} ms`);
for (const p of r.pieces) {
  const t = p.telemetry;
  console.log(p.spec.id, `res ${p.bake.telemetry.residual_texels.toExponential(2)} scale ${p.bake.telemetry.damping_scale.toFixed(2)} 2T ${p.bake.telemetry.period_doubling_detected} nyq ${p.bake.telemetry.tip_nyquist_ratio.toFixed(3)} contacts ${t.contacts} twist ${t.twist_clamps} tether ${t.tether_clamps} unsettled ${t.unsettled_substeps} stretch ${t.max_stretch_ratio.toFixed(3)}`);
  const tip = (p.spec.rows - 1) * p.spec.cols;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < p.n_dense_ticks; k++) for (let d = 0; d < 3; d++) {
    const v = p.dense[(k * p.spec.rows * p.spec.cols + tip) * 3 + d] / camera.metres_per_texel;
    if (v < lo[d]) lo[d] = v;
    if (v > hi[d]) hi[d] = v;
  }
  console.log('   tip swing texels', lo.map((v, d) => (hi[d] - v).toFixed(2)).join(' '), 'z range', lo[2].toFixed(1), hi[2].toFixed(1));
  console.log('   hist', t.residual_history_texels.map((v) => v.toExponential(1)).join(' '));
}
