import { performance } from 'node:perf_hooks';
import { RAD2DEG, Xoshiro128, acos, clamp, decodePng, qFromAxisAngle, DEG2RAD, vDot } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { routeSubjectToGeometryLane } from '../src/subjectRouter.ts';
import {
  VORONOI_WEAPON_ARCHETYPES,
  auditCrystalSheetScintillation,
  composeInspection2UpPlate,
  createVoronoiCrystalWeapon,
  rasterizeScintillationFreeCrystalCell,
  rasterizeScintillationFreeCrystalSheet,
} from '../src/voronoiShardBlade.ts';
import {
  MAT_ACCENT,
  MAT_CHROME,
  MAT_FOLIAGE,
  MAT_GLASS,
  MAT_MATTE,
  MAT_STONE,
  attachSdfPropToSocket,
  buildFacetedRelicRecipe,
  buildGothicLanternRecipe,
  compileSdfPropRecipe,
  evalProjectedDecalAt,
  lintSdfPropMesh,
  type OrthoSilhouetteView,
  type SdfCraftDefect,
  type SdfPropRecipe,
} from '../src/sdfForge.ts';

function float64BytesEqual(a: Float64Array, b: Float64Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < ua.length; i++) {
    if (ua[i] !== ub[i]) return false;
  }
  return true;
}

describe('4-Lane Deterministic Geometry & Subject Router (subjectRouter.ts)', () => {
  it('routes subjects deterministically across all 4 lanes with socket and camera framing guidance', () => {
    const head = routeSubjectToGeometryLane('3/4 portrait bust with curly hair and sharp cheekbone lighting');
    expect(head.lane).toBe('portrait_head_sculpt');
    expect(head.orthoHullAllowed).toBe(false);
    expect(head.orthoHullBlockedReason).toBeTruthy();
    expect(head.socketGuidance.primarySocket).toBe('Head');
    expect(head.cameraFraming.negativeSpaceMinRatio).toBeGreaterThanOrEqual(0.22);

    const actor = routeSubjectToGeometryLane({
      prompt: 'vagabond striker full body walk cycle with mocap acting',
      eightDirSheet: true,
    });
    expect(actor.lane).toBe('articulated_humanoid_mocap');
    expect(actor.orthoHullAllowed).toBe(false);
    expect(actor.cameraFraming.yawAnglesDeg).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);

    const shards = routeSubjectToGeometryLane('shattering Voronoi living-light crystal greatsword reformation');
    expect(shards.lane).toBe('stateless_cloth_and_shards');
    expect(shards.orthoHullAllowed).toBe(false);
    expect(shards.socketGuidance.primarySocket).toBe('RightHand');
    expect(shards.socketGuidance.requiresSingle3dSocketTransform).toBe(true);
    expect(shards.socketGuidance.forbidsScabbardsAndPerDirTables).toBe(true);

    const prop = routeSubjectToGeometryLane('gothic iron lantern hard-surface prop with brass handle');
    expect(prop.lane).toBe('sdf_hard_surface_prop');
    expect(prop.orthoHullAllowed).toBe(true);
    expect(prop.orthoHullBlockedReason).toBeNull();
    expect(prop.socketGuidance.primarySocket).toBe('RightHand');
    expect(prop.cameraFraming.settleHoldFrames).toBe(4);
  });

  it('strictly blocks visual-hull ortho carving when requested on organic faces or acting characters', () => {
    const faceAttempt = routeSubjectToGeometryLane({
      prompt: 'carve an organic face and curly hair portrait using ortho hull silhouette carving',
      requestedMethod: 'ortho_hull',
      organicFaceOrBody: true,
    });
    expect(faceAttempt.lane).toBe('portrait_head_sculpt');
    expect(faceAttempt.orthoHullAllowed).toBe(false);
    expect(faceAttempt.orthoHullBlockedReason).toContain('blocked');

    const actorAttempt = routeSubjectToGeometryLane({
      prompt: 'humanoid warrior character walk cycle via visual hull',
      requestedMethod: 'ortho_hull',
    });
    expect(actorAttempt.lane).toBe('articulated_humanoid_mocap');
    expect(actorAttempt.orthoHullAllowed).toBe(false);
    expect(actorAttempt.orthoHullBlockedReason).toContain('blocked');
  });
});

describe('Challenge #3 falsifier: stateless 3D Voronoi crystal reformation & scintillation-free 8-dir rasterizer', () => {
  it('evaluates N = 64..100 convex 3D Voronoi polyhedra statelessly with byte-identical random-seek buffers', () => {
    const rig = createVoronoiCrystalWeapon({
      archetype: 'shoulder_crystal_greatsword',
      shardCount: 80,
      seed: 20261208,
    });
    expect(rig.shardCount).toBe(80);
    expect(rig.socketBone).toBe('RightHand');

    const times = [0, 0.12, 0.28, 0.45, 0.67, 0.85, 0.96, 1.0];
    const forward = times.map((t) => rig.renderAt(t));
    const reverse = [...times].reverse().map((t) => rig.renderAt(t)).reverse();

    const rng = new Xoshiro128(991122);
    const perm = times.map((_, i) => i);
    for (let i = perm.length - 1; i > 0; i--) {
      const j = rng.nextInt(i + 1);
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    const randomRes = new Array<ReturnType<typeof rig.renderAt>>(times.length);
    for (const idx of perm) randomRes[idx] = rig.renderAt(times[idx]);

    for (let i = 0; i < times.length; i++) {
      expect(float64BytesEqual(forward[i].positions, reverse[i].positions)).toBe(true);
      expect(float64BytesEqual(forward[i].positions, randomRes[i].positions)).toBe(true);
      expect(float64BytesEqual(forward[i].normals, randomRes[i].normals)).toBe(true);
    }

    const weldedScene = forward[forward.length - 1].toFrameScene(23, 1000);
    expect(forward[forward.length - 1].isWelded).toBe(true);
    expect(weldedScene.positions.length).toBe(forward[forward.length - 1].positions.length);
  });

  it('passes all Challenge #3 falsifiers across 8 angles x 24 frames: 0 palette/alpha violations, 0 shard blinks, clean 1px welded blade', () => {
    const rig = createVoronoiCrystalWeapon({
      archetype: 'shoulder_crystal_greatsword',
      shardCount: 72,
      seed: 0x42c0ffee,
    });
    const sheet = rasterizeScintillationFreeCrystalSheet(rig, {
      cellSize: 96,
      frames: 24,
      settleHoldFrames: 4,
    });

    expect(sheet.rows).toBe(8);
    expect(sheet.columns).toBe(24);
    expect(sheet.width).toBe(24 * 96);
    expect(sheet.height).toBe(8 * 96);

    const audit = auditCrystalSheetScintillation(sheet);
    expect(audit.alphaViolations).toBe(0);
    expect(audit.paletteViolations).toBe(0);
    expect(audit.distinctOpaqueColors).toBeLessThanOrEqual(16);
    expect(audit.distinctOpaqueColors).toBeGreaterThanOrEqual(4);
    expect(audit.subTwoTexelForegroundShards).toBe(0);
    expect(audit.singleFrameComponentDisappearances).toBe(0);
    expect(audit.weldedBladeViolations).toBe(0);

    // Also verify all 4 weapon archetypes weld cleanly across all 8 angles at t = 1 and 160x160 resolution.
    for (const archetype of VORONOI_WEAPON_ARCHETYPES) {
      const wRig = createVoronoiCrystalWeapon({ archetype, shardCount: 64, seed: 777 });
      const miniSheet = rasterizeScintillationFreeCrystalSheet(wRig, {
        cellSize: 160,
        frames: 8,
        settleHoldFrames: 2,
      });
      const wAudit = auditCrystalSheetScintillation(miniSheet);
      expect(wAudit.alphaViolations).toBe(0);
      expect(wAudit.paletteViolations).toBe(0);
      expect(wAudit.subTwoTexelForegroundShards).toBe(0);
      expect(wAudit.weldedBladeViolations).toBe(0);
    }
  });

  it('composes a crisp 12x..14x nearest-neighbour cropped 2-up QA inspection plate', () => {
    const rig = createVoronoiCrystalWeapon({ archetype: 'xcross_twin_sabers', shardCount: 68 });
    const shattered = rasterizeScintillationFreeCrystalCell(rig, 0.3, 'se', { cellSize: 96 });
    const welded = rasterizeScintillationFreeCrystalCell(rig, 1.0, 'se', { cellSize: 96 });

    const plate = composeInspection2UpPlate({
      leftCell: shattered,
      rightCell: welded,
      scale: 13,
    });
    expect(plate.scale).toBe(13);
    expect(plate.pngBytes.length).toBeGreaterThan(256);

    const decoded = decodePng(plate.pngBytes);
    expect(decoded.width).toBe(plate.width);
    expect(decoded.height).toBe(plate.height);
    expect(decoded.rgba).toEqual(plate.rgba);
  });
});

describe('sdfForge declarative CSG/SDF hard-surface prop builder & craftsmanship linter', () => {
  it('compiles gothic lantern and faceted relic in < 150 ms with watertight 2-manifold topology, sharp > 60 deg creases, sockets, and 0-token lint pass', () => {
    // Warm JIT once on a minimal prism so compilation timing measures steady-state code.
    compileSdfPropRecipe({
      id: 'warmup',
      resolution: 48,
      bounds: [[-0.2, -0.2, -0.2], [0.2, 0.2, 0.2]],
      root: { op: 'rrect_prism', halfSize: [0.1, 0.1, 0.1] },
    });

    const lanternRecipe = buildGothicLanternRecipe(48);
    const relicRecipe = buildFacetedRelicRecipe(48);
    // Warm JIT once on real code paths so compilation timing measures steady-state performance.
    compileSdfPropRecipe(lanternRecipe);
    compileSdfPropRecipe(relicRecipe);

    const t0 = performance.now();
    const lantern = compileSdfPropRecipe(lanternRecipe);
    const relic = compileSdfPropRecipe(relicRecipe);
    const elapsedMs = performance.now() - t0;

    // Combined compilation of BOTH gothic lantern + faceted relic under 150 ms.
    expect(elapsedMs).toBeLessThan(150);

    for (const prop of [lantern, relic]) {
      expect(prop.positions.length).toBeGreaterThan(300);
      expect(prop.indices.length).toBeGreaterThan(600);
      // Hard-surface > 60 deg dihedral creases preserved without wax-melting.
      expect(prop.sharpCreaseEdgeCount).toBeGreaterThan(20);
      expect(prop.maxDihedralAngleDeg).toBeGreaterThan(65);

      // Verify cornerNormals preserve sharp > 60 deg normal discontinuities across shared vertices!
      const vertCornerNormals = new Map<number, [number, number, number][]>();
      const nTris = prop.indices.length / 3;
      for (let t = 0; t < nTris; t++) {
        for (let c = 0; c < 3; c++) {
          const vi = prop.indices[t * 3 + c];
          const co = (t * 3 + c) * 3;
          let list = vertCornerNormals.get(vi);
          if (!list) {
            list = [];
            vertCornerNormals.set(vi, list);
          }
          list.push([prop.cornerNormals[co], prop.cornerNormals[co + 1], prop.cornerNormals[co + 2]]);
        }
      }
      let maxCornerSplitDeg = 0;
      for (const list of vertCornerNormals.values()) {
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const ang = acos(clamp(vDot(list[i], list[j]), -1, 1)) * RAD2DEG;
            if (ang > maxCornerSplitDeg) maxCornerSplitDeg = ang;
          }
        }
      }
      expect(maxCornerSplitDeg).toBeGreaterThan(60);

      // Zero-token-on-pass Craftsmanship Linter verification.
      const report = lintSdfPropMesh(prop);
      expect(report.ok).toBe(true);
      expect(report.isWatertight2Manifold).toBe(true);
      expect(report.openBoundaryEdges).toBe(0);
      expect(report.nonManifoldEdges).toBe(0);
      expect(report.componentCount).toBe(1);
      expect(report.selfIntersectingPairs).toBe(0);
      expect(report.issues).toEqual([]);
      expect(report.diagnosticText).toBe('');
      expect(report.tokenEstimate).toBe(0);
    }

    // Verify named socket attachment & FrameScene export.
    const attached = attachSdfPropToSocket(lantern, 'RightHand', {
      pos: [0.35, 1.15, 0.2],
      rot: qFromAxisAngle([0, 1, 0], 45 * DEG2RAD),
    });
    expect(attached.positions.length).toBe(lantern.positions.length);
    const fs = lantern.toFrameScene({ socket: 'RightHand', worldSocketPos: [0.35, 1.15, 0.2] });
    expect(fs.indices.length).toBe(lantern.indices.length);
  });

  it('supports capsule, shell, mirror_x, foliage_tuft, ortho_hull signed-EDT carving, semantic materials, and projected decals', () => {
    // 2-view orthographic cross-pillar mask (`16x16`) for ortho_hull + shelling
    const W = 16;
    const H = 16;
    const maskFront = new Uint8Array(W * H);
    const maskSide = new Uint8Array(W * H);
    for (let y = 2; y < 14; y++) {
      for (let x = 4; x < 12; x++) {
        maskFront[y * W + x] = 1;
        maskSide[y * W + x] = 1;
      }
    }
    const views: OrthoSilhouetteView[] = [
      { axis: 'z', width: W, height: H, mask: maskFront, bounds: [-0.2, 0.0, 0.2, 0.4] },
      { axis: 'x', width: W, height: H, mask: maskSide, bounds: [-0.2, 0.0, 0.2, 0.4] },
    ];

    const shrineRecipe: SdfPropRecipe = {
      id: 'mossy_carved_brazier',
      resolution: 48,
      bounds: [[-0.28, -0.05, -0.28], [0.28, 0.48, 0.28]],
      root: {
        op: 'union',
        children: [
          {
            op: 'engrave',
            base: {
              op: 'ortho_hull',
              views,
              shellThickness: 0.06,
              material: MAT_STONE,
            },
            tool: {
              op: 'rrect_prism',
              translate: [0, 0.18, 0.09],
              halfSize: [0.045, 0.065, 0.07],
              material: MAT_ACCENT,
            },
          },
          {
            op: 'mirror_x',
            offset: 0.085,
            child: {
              op: 'capsule',
              a: [0, 0.08, 0],
              b: [0.02, 0.32, 0],
              radius: 0.038,
              material: MAT_CHROME,
            },
          },
          {
            op: 'shell',
            thickness: 0.045,
            openAboveY: 0.41,
            child: {
              op: 'cylinder',
              translate: [0, 0.39, 0],
              radius: 0.12,
              height: 0.11,
              material: MAT_MATTE,
            },
          },
          {
            op: 'foliage_tuft',
            translate: [0, 0.36, 0],
            radius: 0.13,
            height: 0.11,
            lobes: 5,
            material: MAT_FOLIAGE,
          },
        ],
      },
    };

    const shrine = compileSdfPropRecipe(shrineRecipe);
    const seenMats = new Set<number>(shrine.triMaterialIds);
    expect(seenMats.has(MAT_STONE)).toBe(true);
    expect(seenMats.has(MAT_FOLIAGE)).toBe(true);
    expect([MAT_MATTE, MAT_STONE, MAT_GLASS, MAT_ACCENT, MAT_CHROME, MAT_FOLIAGE]).toEqual([1, 2, 3, 4, 5, 6]);

    const lint = lintSdfPropMesh(shrine);
    expect(lint.ok).toBe(true);
    expect(lint.diagnosticText).toBe('');

    // Blocking ortho_hull when tagged with organic face/character
    expect(() =>
      compileSdfPropRecipe({
        id: 'illegal_face_hull',
        resolution: 48,
        bounds: [[-0.2, -0.2, -0.2], [0.2, 0.4, 0.2]],
        root: { op: 'ortho_hull', views, subjectTag: 'organic_face_portrait' },
      }),
    ).toThrow(/blocked/);

    // Direct analytical decal evaluation (planar + box)
    const decalHit = evalProjectedDecalAt(
      [
        {
          id: 'seal',
          mode: 'planar',
          origin: [0, 0.2, 0.1],
          normal: [0, 0, 1],
          halfExtents: [0.1, 0.1, 0.04],
          motif: 'cross_emblem',
          materialId: MAT_ACCENT,
        },
      ],
      [0.0, 0.2, 0.1],
      [0, 0, 1],
    );
    expect(decalHit.hit).toBe(true);
    expect(decalHit.decalId).toBe('seal');
    expect(decalHit.materialId).toBe(MAT_ACCENT);
  });

  it('detects FLOATING_PART, SELF_INTERSECTION, and SILHOUETTE_COLLAPSE_8DIR in lintSdfPropMesh', () => {
    // 1. FLOATING_PART: two detached cubes separated in Y
    const floating = compileSdfPropRecipe({
      id: 'floating_cubes',
      resolution: 48,
      bounds: [[-0.25, -0.05, -0.25], [0.25, 0.55, 0.25]],
      root: {
        op: 'union',
        children: [
          { op: 'rrect_prism', translate: [0, 0.08, 0], halfSize: [0.09, 0.07, 0.09] },
          { op: 'rrect_prism', translate: [0, 0.42, 0], halfSize: [0.08, 0.06, 0.08] },
        ],
      },
    });
    const floatLint = lintSdfPropMesh(floating);
    expect(floatLint.ok).toBe(false);
    expect(floatLint.issues.some((i: SdfCraftDefect) => i.code === 'FLOATING_PART')).toBe(true);
    expect(floatLint.tokenEstimate).toBeGreaterThan(0);

    // 2. SELF_INTERSECTION: two interpenetrating non-welded tetrahedra crossing through each other
    const selfIntPositions = Float64Array.from([
      // Tet A
      -0.2, 0.0, -0.2,
       0.2, 0.0, -0.2,
       0.0, 0.0,  0.25,
       0.0, 0.35, 0.0,
      // Tet B shifted slightly so faces pierce Tet A's interior
      -0.18, 0.08, -0.15,
       0.22, 0.08, -0.15,
       0.02, 0.08,  0.28,
       0.02, -0.25, 0.02,
    ]);
    const selfIntIndices = Uint32Array.from([
      0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3,
      4, 6, 5, 4, 5, 7, 5, 6, 7, 6, 4, 7,
    ]);
    const selfLint = lintSdfPropMesh({ positions: selfIntPositions, indices: selfIntIndices });
    expect(selfLint.ok).toBe(false);
    expect(selfLint.issues.some((i: SdfCraftDefect) => i.code === 'SELF_INTERSECTION')).toBe(true);

    // 3. SILHOUETTE_COLLAPSE_8DIR: razor-thin flat wafer collapsing when viewed edge-on at 90/270 deg
    const waferPositions = Float64Array.from([
      -0.3, -0.3, -0.004,
       0.3, -0.3, -0.004,
       0.3,  0.3, -0.004,
      -0.3,  0.3, -0.004,
      -0.3, -0.3,  0.004,
       0.3, -0.3,  0.004,
       0.3,  0.3,  0.004,
      -0.3,  0.3,  0.004,
    ]);
    const waferIndices = Uint32Array.from([
      0, 2, 1, 0, 3, 2,
      4, 5, 6, 4, 6, 7,
      0, 1, 5, 0, 5, 4,
      1, 2, 6, 1, 6, 5,
      2, 3, 7, 2, 7, 6,
      3, 0, 4, 3, 4, 7,
    ]);
    const collapseLint = lintSdfPropMesh({ positions: waferPositions, indices: waferIndices });
    expect(collapseLint.ok).toBe(false);
    expect(collapseLint.issues.some((i: SdfCraftDefect) => i.code === 'SILHOUETTE_COLLAPSE_8DIR')).toBe(true);
  });
});
