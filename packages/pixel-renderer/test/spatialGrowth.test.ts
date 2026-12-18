import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import {
  buildCurvedArcCamera,
  evaluateSpatialGrowth,
  generateSpatialGrowth,
  importBlenderCameraTrack,
  renderBrutalistPlazaBackdrop,
  renderSpatialScene,
  renderSpatialTelemetryHud,
  stageCameraFrame,
  type BlenderCameraTrackJson,
} from '../src/index.ts';

describe('Spatial Growth & Telemetry Systems', () => {
  it('generates deterministic 3D growth graphs across all three archetypes', () => {
    for (const archetype of ['cantilever_scaffold', 'crystal_lattice', 'branching_voxel'] as const) {
      const a = generateSpatialGrowth({ archetype, seed: 401 });
      const b = generateSpatialGrowth({ archetype, seed: 401 });
      expect(a.nodes.length).toBeGreaterThan(20);
      expect(a.clusters.length).toBeGreaterThan(2);
      expect(a).toEqual(b);
    }
  });

  it('expands active nodes and bounding clusters smoothly over normalized growth progress', () => {
    const graph = generateSpatialGrowth({ archetype: 'cantilever_scaffold', seed: 401 });
    const early = evaluateSpatialGrowth(graph, 0.15, 0, 0);
    const mid = evaluateSpatialGrowth(graph, 0.55, 0.4, 0);
    const full = evaluateSpatialGrowth(graph, 1.0, 0.8, 1.0);

    expect(early.activeNodes.length).toBeGreaterThan(0);
    expect(mid.activeNodes.length).toBeGreaterThan(early.activeNodes.length);
    expect(full.activeNodes.length).toBe(graph.nodes.length);
    expect(full.activeClusters.length).toBe(graph.clusters.length);
    expect(full.locked).toBe(true);
  });

  it('imports Blender 5.3 Z-up camera tracks into Sakugra Y-up PerspectiveCameraSpec', () => {
    const track: BlenderCameraTrackJson = {
      schema: 'sakugra.blender_camera_track/1',
      fps: 60,
      coordinateSystem: 'blender_z_up',
      groundPlaneY: 0,
      frames: [
        { frame: 0, position: [1, -8, 2.5], target: [0, 0, 1.8], focalLengthMm: 35, sensorHeightMm: 24 },
        { frame: 60, position: [2, -7, 3.0], target: [0, 0, 2.0], focalLengthMm: 35, sensorHeightMm: 24 },
      ],
    };
    const imported = importBlenderCameraTrack(track);
    // Blender [x=1, y=-8, z=2.5] -> Sakugra Y-up [x=1, y=2.5, z=8]
    expect(imported.camera.position).toEqual([1, 2.5, 8]);
    expect(imported.camera.target).toEqual([0, 1.8, 0]);
    expect(imported.camera.fovDeg).toBeGreaterThan(35);
    expect(imported.camera.fovDeg).toBeLessThan(42);
    expect(imported.camera.tracks?.['position.x']?.length).toBe(2);
  });

  it('renders byte-identical deterministic frames with shadows, bloom, and 3D telemetry HUD', () => {
    const width = 320;
    const height = 180;
    const camera = buildCurvedArcCamera([
      { frame: 0, position: [-2.2, 1.4, 9.2], target: [0, 2.0, 0], fovDeg: 40 },
      { frame: 60, position: [1.8, 2.2, 8.4], target: [0, 2.2, 0], fovDeg: 40 },
    ], 0, 60, 4);
    const camFrame = stageCameraFrame(camera, 30, width / height);
    const graph = generateSpatialGrowth({ archetype: 'cantilever_scaffold', seed: 401 });
    const growth = evaluateSpatialGrowth(graph, 0.85, 0.6, 0.5);

    const renderOnce = () => {
      const bg = renderBrutalistPlazaBackdrop({ width, height, camera: camFrame, frame: 30, pulse01: 0.6, lock01: 0.5 });
      const scene = renderSpatialScene({
        width, height, camera: camFrame, growth, backdropRgba: bg, beatPulse01: 0.6, lockPulse01: 0.5,
      });
      renderSpatialTelemetryHud({
        width, height, camera: camFrame, growth, frame: 30, beatPulse01: 0.6, lockPulse01: 0.5, targetRgba: scene.rgba,
      });
      return { rgba: scene.rgba, subjectMask: scene.subjectMask };
    };

    const r1 = renderOnce();
    const r2 = renderOnce();
    expect(sha256Hex(r1.rgba)).toBe(sha256Hex(r2.rgba));

    let covered = 0;
    for (let i = 0; i < r1.subjectMask.length; i++) if (r1.subjectMask[i] >= 128) covered++;
    const pct = (100 * covered) / (width * height);
    expect(pct).toBeGreaterThan(4);
    expect(100 - pct).toBeGreaterThan(22); // Restraint Law: >= 22% negative space
  });
});
