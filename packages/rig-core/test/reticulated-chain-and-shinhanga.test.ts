import { describe, expect, it } from 'vitest';
import {
  FrameSceneBuilder,
  PI,
  RigPreset,
  evalConvergingRailPair,
  projectPinhole1Pt,
  projectRakedBoxFrontAndFlank,
  unprojectPinholePlaneZFromU,
  unprojectPinholePlaneZFromV,
  validate,
} from '@sakugra/contracts';
import {
  CAST_IDS,
  CAST_PRESETS,
  HAKAMA,
  ReticulatedChainRig,
  SHIN_HANGA_PIECES,
  VerletStrand,
  WHALE_PACE_GIANT_PRESET,
  appendAttachment,
  attireShader,
  bellowsRibs,
  bellowsSdf,
  bezierBarbelsAndAntlers,
  dressShinHanga,
  gameplayClip,
  paceWave,
  poseTrack,
  polarFinRadius,
  polarVeilFins,
  restClip,
  sandogasaShadowPlane,
  sandogasaWeaveMask,
  scaleCollars,
  taperedBodyRadius,
  texelBudget,
  type RigExtras,
} from '../src/index.ts';

const NJ = 23;
const SEG = 11.6;
const path = (s: number): [number, number] => [124 + 54 * Math.sin(s * 1.62 + 0.85), 96 + 188 * s];

function swimRig(tEnd = 2): ReticulatedChainRig {
  const rig = new ReticulatedChainRig({ jointCount: NJ, segmentLengths: Array(NJ - 1).fill(SEG), maxBendRad: WHALE_PACE_GIANT_PRESET.maxBendRad });
  rig.warmup(path, -1, 0.5, 240, (s) => paceWave(WHALE_PACE_GIANT_PRESET, (s + 1) * tEnd));
  return rig;
}

describe('ReticulatedChainRig', () => {
  it('keeps every bone exactly its length and every bend inside maxBendRad', () => {
    const rig = swimRig();
    for (let i = 1; i < NJ; i++) expect(Math.hypot(rig.x[i] - rig.x[i - 1], rig.y[i] - rig.y[i - 1])).toBeCloseTo(SEG, 9);
    for (let i = 2; i < NJ; i++) {
      const a = Math.atan2(rig.y[i - 1] - rig.y[i - 2], rig.x[i - 1] - rig.x[i - 2]);
      let d = Math.atan2(rig.y[i] - rig.y[i - 1], rig.x[i] - rig.x[i - 1]) - a;
      while (d > PI) d -= 2 * PI;
      while (d < -PI) d += 2 * PI;
      expect(Math.abs(d)).toBeLessThanOrEqual(WHALE_PACE_GIANT_PRESET.maxBendRad + 1e-9);
    }
    expect([rig.x[0], rig.y[0]]).toEqual(path(0.5));
  });

  it('is deterministic and rejects bad configs', () => {
    expect(Array.from(swimRig().x)).toEqual(Array.from(swimRig().x));
    expect(() => new ReticulatedChainRig({ jointCount: 3, segmentLengths: [1] })).toThrow();
    expect(() => new ReticulatedChainRig({ jointCount: 3, segmentLengths: [1, 0] })).toThrow();
  });

  it('whale-pace giant preset is ~4.6x slower with a ~370 px S-wave and 1.35 rad/s fin billow', () => {
    const p = WHALE_PACE_GIANT_PRESET;
    expect(p.swimSpeedPxPerSec * p.slowdown).toBeCloseTo(69, 0);
    expect(p.finBillowRadPerSec).toBe(1.35);
    expect(p.sWaveLengthPx).toBe(370);
    expect(paceWave(p, 370 / 15).phase).toBeCloseTo(2 * PI, 9);
  });

  it('tapers koi-style: swollen cranium, slim peduncle', () => {
    const r = (t: number): number => taperedBodyRadius(t, 24);
    expect(r(0.12)).toBeCloseTo(24, 9);
    expect(r(0)).toBeLessThan(r(0.12));
    expect(r(1)).toBeCloseTo(24 * 0.16, 9);
    for (let t = 0.12; t < 1; t += 0.05) expect(r(t + 0.05)).toBeLessThan(r(t));
  });

  it('Pass A bellows: inside on the spine, outside far away, ribs pinch between joints', () => {
    const rig = swimRig();
    const radii = rig.radii(24);
    expect(bellowsSdf(rig, radii, rig.x[5], rig.y[5])).toBeLessThan(0);
    expect(bellowsSdf(rig, radii, rig.x[5] + 500, rig.y[5])).toBeGreaterThan(0);
    const ribs = bellowsRibs(rig, radii, 3);
    expect(ribs).toHaveLength(3 * (NJ - 1));
    const base = radii[10] + (radii[11] - radii[10]) / 6;
    expect(ribs[30].r).toBeCloseTo(base * (1 - 0.14), 9);
  });

  it('Pass B collars paint tail to head and overlap', () => {
    const rig = swimRig();
    const c = scaleCollars(rig, rig.radii(24));
    expect(c[0].joint).toBe(NJ - 1);
    expect(c[c.length - 1].joint).toBe(0);
    expect(c[c.length - 1].r).toBeGreaterThan(rig.radii(24)[0]);
  });

  it('veil-fins root inside the body (zero gap) and the caudal fin is forked', () => {
    const rig = swimRig();
    const radii = rig.radii(24);
    const fins = polarVeilFins(rig, radii, 3.2);
    expect(fins.map((f) => f.kind)).toEqual(['pectoral', 'pectoral', 'pelvic', 'pelvic', 'caudal']);
    for (const f of fins) expect(Math.hypot(f.rootX - rig.x[f.joint], f.rootY - rig.y[f.joint])).toBeLessThan(radii[f.joint]);
    const tail = fins[4];
    expect(polarFinRadius(tail, 0)).toBeLessThan(polarFinRadius(tail, tail.halfAngle * 0.85));
    expect(polarFinRadius(tail, tail.halfAngle * 1.1)).toBe(0);
  });

  it('Bezier barbels are continuous and taper; Verlet strands keep link length', () => {
    const rig = swimRig();
    const s = bezierBarbelsAndAntlers(rig, 1.5);
    expect(s).toHaveLength(2 * 6);
    for (let k = 2; k <= 5; k++) {
      expect([s[k].x0, s[k].y0]).toEqual([s[k - 1].x1, s[k - 1].y1]);
      expect(s[k].r1).toBeLessThan(s[k].r0);
    }
    const v = new VerletStrand(8, 5.8, rig.x[0], rig.y[0]);
    for (let f = 0; f < 30; f++) v.step(rig.x[0] + f, rig.y[0], 0.4, 0.2);
    for (let k = 1; k < 8; k++) expect(Math.hypot(v.x[k] - v.x[k - 1], v.y[k] - v.y[k - 1])).toBeCloseTo(5.8, 6);
  });
});

describe('Shin-hanga attire', () => {
  const dressed = (): { preset: RigPreset; extras: RigExtras } => {
    const preset = CAST_PRESETS[CAST_IDS[0]]();
    preset.layers.length = 0;
    preset.strokes.length = 0;
    const extras: RigExtras = { shells: [], attachments: [] };
    dressShinHanga(preset, extras, { straw: 1, coat: 2, kosode: 3, hakama: 3, crease: 4, tabi: 2, geta: 4 });
    return { preset, extras };
  };

  it('adds sandogasa, haori, hakama and tabi_geta as valid, texel-budgeted layers', () => {
    const { preset, extras } = dressed();
    expect(SHIN_HANGA_PIECES).toEqual(['sandogasa', 'haori', 'hakama', 'tabi_geta']);
    expect(validate(RigPreset, preset)).toEqual([]);
    for (const line of texelBudget(preset)) expect(line.ok, `${line.layer}: ${line.reason}`).toBe(true);
    expect(extras.shells.map((s) => s.id)).toEqual(['haori']);
    expect(extras.attachments.map((a) => a.id)).toEqual(['sandogasa', 'geta_l', 'geta_r']);
    const haori = preset.layers.find((l) => l.id === 'haori')!;
    expect(haori.hem_noise_px).toBe(0);
    expect(preset.strokes.filter((s) => s.id.startsWith('hakama_pleat_'))).toHaveLength(2 * HAKAMA.pleatThetasDeg.length);
    expect(preset.strokes.filter((s) => s.id.startsWith('tabi_split_'))).toHaveLength(2);
  });

  it('wires into the attire shader and attachment geometry', () => {
    const { preset, extras } = dressed();
    const shade = attireShader(preset);
    const legTube = preset.tubes.find((t) => t.id === 'leg_l')!;
    const out = shade({ tube: legTube, u: 0.2, theta_deg: 90, bone: 'LeftUpperLeg', material: 0, cap: false } as never, { partId: 7, occlusionGroup: 4, materialId: 0, layerPriority: 0, partClass: 1 });
    expect(out?.materialId).toBe(3);
    const track = poseTrack(preset, restClip(gameplayClip('idle_unarmed', { preset })));
    const b = new FrameSceneBuilder(0, 0);
    for (const a of extras.attachments) appendAttachment(b, a, track, 0);
    expect(b.vertexCount).toBeGreaterThan(20);
  });

  it('sandogasa casts an upper-face blackout band that grows with key-light elevation', () => {
    const low = sandogasaShadowPlane(0.2, 0.24, 0.1, 0.3);
    const high = sandogasaShadowPlane(0.2, 0.24, 0.1, 1.0);
    expect(low.blackoutM).toBeCloseTo(0.14 * Math.tan(0.3), 9);
    expect(high.blackoutM).toBeGreaterThan(low.blackoutM);
    expect(sandogasaShadowPlane(0.2, 0.24, 0.1, PI / 2, 0.05).y).toBe(0.05);
    expect(sandogasaShadowPlane(0.2, 0.24, 0.1, -0.2).blackoutM).toBe(0);
    for (let r = 0; r <= 1; r += 0.1) for (let th = 0; th < 6.3; th += 0.3) {
      const m = sandogasaWeaveMask(r, th);
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThanOrEqual(1);
    }
  });
});

describe('1-point pinhole rails', () => {
  const vp = { vpX: 180, vpY: 120 };

  it('projects and unprojects analytically', () => {
    const p = projectPinhole1Pt(vp, -33.5, 54, 2);
    expect(p).toEqual({ u: 180 - 16.75, v: 147, scale: 0.5 });
    expect(unprojectPinholePlaneZFromV(vp, p.v, 54)).toBeCloseTo(2, 12);
    expect(unprojectPinholePlaneZFromU(vp, p.u, -33.5)).toBeCloseTo(2, 12);
    expect(unprojectPinholePlaneZFromV(vp, vp.vpY, 54)).toBe(Infinity);
    expect(unprojectPinholePlaneZFromU(vp, vp.vpX + 5, -33.5)).toBe(Infinity);
  });

  it('rails converge on the vanishing point and an oncoming box locks onto them', () => {
    const near = evalConvergingRailPair(vp, -33.5, -20.5, 54, 1);
    const far = evalConvergingRailPair(vp, -33.5, -20.5, 54, 8);
    const cross = (a: { u: number; v: number }, b: { u: number; v: number }): number => (a.u - vp.vpX) * (b.v - vp.vpY) - (a.v - vp.vpY) * (b.u - vp.vpX);
    expect(cross(near.left, far.left)).toBeCloseTo(0, 9);
    expect(cross(near.right, far.right)).toBeCloseTo(0, 9);
    expect(far.right.u - far.left.u).toBeLessThan(near.right.u - near.left.u);

    const train = projectRakedBoxFrontAndFlank(vp, { x0: -38, x1: -16, yTop: 11.5, yBottom: 54, zFront: 1.5, zRear: 6, rakeDepth: 0.1 });
    expect(train.flankX).toBe(-16);
    const flank = train.flank!;
    expect(cross(flank[3], flank[2])).toBeCloseTo(0, 9);
    expect(cross(flank[3], projectPinhole1Pt(vp, -16, 54, 40))).toBeCloseTo(0, 9);
    // The raked roof edge sits deeper, so it leans toward the vanishing point.
    expect(train.front[0].v).toBeLessThan(projectPinhole1Pt(vp, -38, 11.5, 1.5).v);
    expect(projectRakedBoxFrontAndFlank(vp, { x0: -5, x1: 5, yTop: 0, yBottom: 10, zFront: 1, zRear: 2 }).flank).toBeNull();
    expect(() => projectRakedBoxFrontAndFlank(vp, { x0: 0, x1: 1, yTop: 0, yBottom: 1, zFront: 2, zRear: 1 })).toThrow();
  });
});
