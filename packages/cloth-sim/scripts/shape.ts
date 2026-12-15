// Dev: cloak shape metrics on the walk under overrides. argv: specOverJSON extOverJSON
import { RAMP_SPECS, materialId, standardCamera } from '@sakugra/contracts';
import { denseToClip, pickKeysUniform, synthWalkDense } from '../../mocap-bridge/src/index.ts';
import { CAPSULE_LEG, capsuleManPreset, poseTrack } from '../../rig-core/src/index.ts';
import { cloak, simulateClothSet, withCapsules } from '../src/index.ts';

const camera = standardCamera(96);
const mpt = camera.metres_per_texel;
const dense = synthWalkDense(600);
const clip = denseToClip(dense, pickKeysUniform(dense, 4), { id: 'walk', cell: [96, 96], metres_per_texel: mpt, nominal_velocity: [0, 0, 1.2], leg: CAPSULE_LEG });
const legs = (['Left', 'Right'] as const).map((side) => ({ id: `thigh_${side.toLowerCase()}`, bone: `${side}UpperLeg`, a: [0, 0.03, 0] as [number, number, number], b: [0, CAPSULE_LEG.upper, 0] as [number, number, number], radius: 0.075 }));
const track = withCapsules(poseTrack(capsuleManPreset(), clip), legs);
const over = JSON.parse(process.argv[2] ?? '{}');
const extOver = JSON.parse(process.argv[3] ?? '{}');
const base = cloak({ material_front: materialId(RAMP_SPECS.hero, 'cloth_ash') })[0];
const piece = { spec: { ...base.spec, ...over, aero: { ...base.spec.aero, ...over.aero }, rest_hang: { ...base.spec.rest_hang, ...over.rest_hang }, collision: { ...base.spec.collision, ...over.collision } }, ext: { ...base.ext, ...extOver } };
const r = simulateClothSet([piece], track, mpt, { max_damping_raises: 0 });
const p = r.pieces[0];
const t = p.telemetry;
console.log(`cycles ${r.cycles} converged ${r.converged} res ${p.bake.telemetry.residual_texels.toExponential(2)} nyq ${(p.bake.telemetry.tip_nyquist_ratio * 100).toFixed(2)}% contacts ${t.contacts} tether ${t.tether_clamps} unsettled ${t.unsettled_substeps} stretch ${t.max_stretch_ratio.toFixed(3)} substeps ${r.substeps_per_tick}`);
console.log('  hist', t.residual_history_texels.map((v) => v.toExponential(1)).join(' '));
const R = p.spec.rows, C = p.spec.cols, n = R * C;
const at = (k: number, row: number, c: number, d: number): number => p.dense[(k * n + row * C + c) * 3 + d] / mpt;
let sagMin = Infinity, sagMax = -Infinity, cMin = Infinity, cMax = -Infinity, xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
for (let k = 0; k < p.n_dense_ticks; k++) {
  // sagitta of the centre column in the (y, z) plane: signed distance of rows from the chord, + = behind the chord (-z)
  const y0 = at(k, 0, 2, 1), z0 = at(k, 0, 2, 2), y1 = at(k, R - 1, 2, 1), z1 = at(k, R - 1, 2, 2);
  const L = Math.hypot(y1 - y0, z1 - z0);
  let sag = 0;
  for (let row = 1; row < R - 1; row++) {
    const d = ((at(k, row, 2, 2) - z0) * (y1 - y0) - (at(k, row, 2, 1) - y0) * (z1 - z0)) / L;
    if (Math.abs(d) > Math.abs(sag)) sag = d;
  }
  sagMin = Math.min(sagMin, sag); sagMax = Math.max(sagMax, sag);
  const c = (at(k, R - 1, 0, 2) + at(k, R - 1, C - 1, 2)) / 2 - at(k, R - 1, 2, 2);
  cMin = Math.min(cMin, c); cMax = Math.max(cMax, c);
  xMin = Math.min(xMin, at(k, R - 1, 2, 0)); xMax = Math.max(xMax, at(k, R - 1, 2, 0));
  zMin = Math.min(zMin, at(k, R - 1, 2, 2)); zMax = Math.max(zMax, at(k, R - 1, 2, 2));
}
console.log(`  side sagitta texels ${sagMin.toFixed(2)}..${sagMax.toFixed(2)} | hem C depth texels ${cMin.toFixed(2)}..${cMax.toFixed(2)} | hem centre swing x ${(xMax - xMin).toFixed(2)} z ${(zMax - zMin).toFixed(2)} (z ${zMin.toFixed(1)}..${zMax.toFixed(1)}) | hem width ${(at(0, R - 1, C - 1, 0) - at(0, R - 1, 0, 0)).toFixed(1)}`);
