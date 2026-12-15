import { describe, expect, it } from 'vitest';
import { qRotate, vCross, vDot, vNormalize, vSub, type Quat, type Vec3 } from '@sakugra/contracts';
import * as rigCore from '../src/index.ts';
import {
  ATELIER_TOOLS,
  HERO_HAND_BONES,
  HeroHandActor,
  TOOL_PART,
  computeHandPinchSocket,
  handBoneWorld,
  handPinchPose,
  mirrorQuat,
  placeToolMesh,
  poseHandMesh,
  recomputeHandNormals,
  recomputeMeshVertexNormals,
  squeegeeFudeBristles,
  toolRakingLightDir,
  type ToolMesh,
} from '../src/index.ts';

const dist = (a: Vec3, b: Vec3): number => Math.sqrt(vDot(vSub(a, b), vSub(a, b)));
const near = (a: Vec3, b: Vec3, eps = 1e-9): void => expect(dist(a, b)).toBeLessThan(eps);

describe('rig-core exports the hero hand and the atelier tools', () => {
  it('re-exports HeroHandActor, the FK helper, the socket and every tool builder from the package index', () => {
    for (const name of ['HeroHandActor', 'handBoneWorld', 'computeHandPinchSocket', 'buildBrassRulingPenTool', 'buildRisographSqueegeeTool', 'buildEngravedBurinCursorTool', 'recomputeMeshVertexNormals', 'placeToolMesh']) {
      expect(typeof (rigCore as Record<string, unknown>)[name]).toBe('function');
    }
    expect(new HeroHandActor('right').mesh.boneSegs).toHaveLength(16);
  });
});

describe('handBoneWorld', () => {
  it('returns the rest heads and tails for an identity pose', () => {
    const actor = new HeroHandActor();
    const fk = handBoneWorld(actor.mesh.boneSegs, []);
    actor.mesh.boneSegs.forEach((s, i) => {
      near(fk.head[i], s.head);
      near(fk.tail[i], s.tail);
    });
  });

  it('keeps every bone length under a posed hand and drives poseHandMesh identically', () => {
    const actor = new HeroHandActor().update(1.4);
    const fk = handBoneWorld(actor.mesh.boneSegs, actor.pose);
    actor.mesh.boneSegs.forEach((s, i) => expect(Math.abs(dist(fk.head[i], fk.tail[i]) - dist(s.head, s.tail))).toBeLessThan(1e-12));
    const skinned = poseHandMesh(actor.mesh, actor.pose);
    expect(Array.from(skinned).every(Number.isFinite)).toBe(true);
    expect(skinned).toEqual(actor.skin());
  });
});

describe('computeHandPinchSocket', () => {
  const pinchPose = (actor: HeroHandActor): Quat[] => actor.update(1.4).pose;
  for (const hand of ['left', 'right'] as const) {
    it(`builds an orthonormal right-handed socket at the thumb / index tip midpoint (${hand})`, () => {
      const actor = new HeroHandActor(hand);
      const pose = pinchPose(actor);
      const sk = computeHandPinchSocket(actor.mesh.boneSegs, pose);
      const fk = handBoneWorld(actor.mesh.boneSegs, pose);
      near(sk.origin, [(fk.tail[3][0] + fk.tail[6][0]) / 2, (fk.tail[3][1] + fk.tail[6][1]) / 2, (fk.tail[3][2] + fk.tail[6][2]) / 2], 1e-12);
      near(sk.axis, vNormalize(vSub(sk.origin, fk.head[4])), 1e-12);
      expect(sk.pinchGap).toBeCloseTo(dist(fk.tail[3], fk.tail[6]), 12);
      for (const v of [sk.axis, sk.right, sk.up]) expect(Math.abs(vDot(v, v) - 1)).toBeLessThan(1e-12);
      expect(Math.abs(vDot(sk.axis, sk.up))).toBeLessThan(1e-12);
      expect(Math.abs(vDot(sk.axis, sk.right))).toBeLessThan(1e-12);
      near(vCross(sk.right, sk.axis), sk.up, 1e-12);
      near(qRotate(sk.rot, [0, 1, 0]), sk.axis, 1e-9);
      near(qRotate(sk.rot, [0, 0, 1]), sk.up, 1e-9);
      near(qRotate(sk.rot, [1, 0, 0]), sk.right, 1e-9);
      // Roll follows the palm normal (column 2 of the wrist rotation).
      expect(vDot(sk.up, qRotate(fk.rot[0], [0, 0, 1]))).toBeGreaterThan(0);
    });
  }

  it('solves a precision-grip pose whose thumb and index tips meet, mirrored for the right hand', () => {
    const left = handPinchPose('left');
    const right = handPinchPose('right');
    expect(right).toEqual(left.map(mirrorQuat));
    for (const [hand, pose] of [['left', left], ['right', right]] as const) {
      const sk = computeHandPinchSocket(new HeroHandActor(hand).mesh.boneSegs, pose);
      expect(Math.abs(sk.pinchGap - 0.03)).toBeLessThan(0.005);
    }
    expect(handPinchPose('left', { gap: 0.12 })).not.toEqual(left);
  });

  it('refines the roll toward a measured in-plane direction and never tilts the axis', () => {
    const actor = new HeroHandActor();
    const pose = pinchPose(actor);
    const base = computeHandPinchSocket(actor.mesh.boneSegs, pose);
    const ref = vNormalize(vCross(base.axis, base.up));
    const full = computeHandPinchSocket(actor.mesh.boneSegs, pose, { inPlaneRefineDir: ref, refineWeight: 1 });
    near(full.axis, base.axis, 1e-12);
    near(full.up, ref, 1e-9);
    const half = computeHandPinchSocket(actor.mesh.boneSegs, pose, { inPlaneRefineDir: ref });
    expect(vDot(half.up, base.up)).toBeCloseTo(Math.SQRT1_2, 9);
    // A refine direction along the axis carries no roll information: ignored.
    near(computeHandPinchSocket(actor.mesh.boneSegs, pose, { inPlaneRefineDir: base.axis }).up, base.up, 1e-12);
  });
});

/** Directed-edge audit: a closed, consistently wound mesh uses every directed edge once and its reverse once. */
function edgeAudit(m: ToolMesh): { open: number; flipped: number; volume: number } {
  const dir = new Map<string, number>();
  let volume = 0;
  const P = (i: number): Vec3 => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) dir.set(`${u}>${v}`, (dir.get(`${u}>${v}`) ?? 0) + 1);
    volume += vDot(P(a), vCross(P(b), P(c))) / 6;
  }
  let open = 0, flipped = 0;
  for (const [k, n] of dir) {
    const [u, v] = k.split('>');
    if (n > 1) flipped++;
    if (!dir.has(`${v}>${u}`)) open++;
  }
  return { open, flipped, volume };
}

describe('atelier tool meshes', () => {
  const tools = Object.values(ATELIER_TOOLS).map((b) => b());

  it('are welded, closed, consistently wound outward and carry an accent part', () => {
    expect(tools.map((t) => t.name)).toEqual(['brass_ruling_pen', 'risograph_squeegee', 'engraved_burin']);
    for (const t of tools) {
      const nv = t.positions.length / 3;
      expect(t.normals.length).toBe(t.positions.length);
      expect(t.partIds.length).toBe(nv);
      expect(Math.max(...t.indices)).toBeLessThan(nv);
      expect(t.partIds.includes(TOOL_PART.accent)).toBe(true);
      expect(t.partIds.includes(TOOL_PART.body)).toBe(true);
      const audit = edgeAudit(t);
      expect(audit, t.name).toEqual({ open: 0, flipped: 0, volume: audit.volume });
      expect(audit.volume).toBeGreaterThan(0);
      for (let i = 0; i < t.normals.length; i += 3) expect(Math.abs(Math.hypot(t.normals[i], t.normals[i + 1], t.normals[i + 2]) - 1)).toBeLessThan(1e-5);
    }
    const squeegee = tools[1];
    expect(squeegee.partIds.includes(TOOL_PART.rubber_b)).toBe(true);
  });

  it('ride the pinch socket rigidly with freshly recomputed normals', () => {
    const actor = new HeroHandActor('right');
    actor.update(1.4);
    const sk = computeHandPinchSocket(actor.mesh.boneSegs, actor.pose);
    for (const t of tools) {
      const placed = placeToolMesh(t, sk, 0.8);
      const fresh = recomputeMeshVertexNormals(placed.positions, t.indices);
      expect(Array.from(placed.normals)).toEqual(Array.from(fresh));
      for (let i = 0; i < t.normals.length; i += 3) {
        const r = qRotate(sk.rot, [t.normals[i], t.normals[i + 1], t.normals[i + 2]]);
        expect(Math.abs(vDot(r, [placed.normals[i], placed.normals[i + 1], placed.normals[i + 2]]) - 1)).toBeLessThan(1e-4);
      }
      near(vSub(placed.tip, sk.origin), qRotate(sk.rot, [t.tip[0] * 0.8, t.tip[1] * 0.8, t.tip[2] * 0.8]), 1e-12);
    }
    const burin = placeToolMesh(tools[2], sk);
    const light = toolRakingLightDir(burin);
    expect(Math.abs(vDot(light, light) - 1)).toBeLessThan(1e-12);
    expect(vDot(light, burin.tipDir)).toBeLessThan(0);
    expect(vDot(light, burin.tipNormal)).toBeGreaterThan(0);
  });

  it('recomputes hand normals per frame (rest skin reproduces the baked normals)', () => {
    const actor = new HeroHandActor();
    const rest = actor.skin();
    const n = recomputeHandNormals(rest, actor.mesh);
    let worst = 0;
    for (let i = 0; i < n.length; i++) worst = Math.max(worst, Math.abs(n[i] - actor.mesh.normals[i]));
    expect(worst).toBeLessThan(1e-6);
    const posed = actor.update(1.48).skin();
    const moved = recomputeHandNormals(posed, actor.mesh);
    expect(moved).not.toEqual(n);
    expect(HERO_HAND_BONES).toHaveLength(16);
  });

  it('hangs cloth-sim Verlet fude bristles from the squeegee edge', () => {
    const tufts = squeegeeFudeBristles();
    expect(tufts).toHaveLength(5);
    for (const t of tufts) {
      expect(t.spec.topology).toBe('chain');
      expect(t.spec.anchor.bone).toBe('ToolSocket');
      // Blade edge at (0.05 + 0.12) hand units * 0.2 m, less the fan's small droop.
      expect(t.spec.anchor.points[0][1]).toBeGreaterThan(0.025);
    }
  });
});
