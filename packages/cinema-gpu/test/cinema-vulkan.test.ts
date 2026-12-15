import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasFfmpeg, resolveGodotPath } from '@sakugra/contracts/node-host';
import { describe, expect, it } from 'vitest';
import {
  bakeCameraTrackFrames,
  computeVertigoFovDeg,
  createWallStreetLightspeedCinemaDoc,
  evaluateSimTime,
  evaluateVoronoiShatterShards,
} from '../src/index.ts';
import { renderCinemaSceneVulkan, renderCinemaShotPreviewVulkan } from '../src/moviePipe.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HAS_VULKAN_HOST = existsSync(resolveGodotPath()) && hasFfmpeg();

describe('@sakugra/cinema-gpu: camera rig math, reversible bullet-time & Vulkan 3-pass Movie-Maker', () => {
  it('maintains exact constant apparent subject width across a VERTIGO_DOLLY_ZOOM and reversible simTime shatter', () => {
    const subjectWidthM = 2.6;
    for (const distM of [1.8, 2.4, 3.9, 5.2, 6.8]) {
      const fovDeg = computeVertigoFovDeg(subjectWidthM, distM);
      const apparentWidth = 2 * distM * Math.tan((fovDeg * Math.PI) / 180 / 2);
      expect(Math.abs(apparentWidth - subjectWidthM)).toBeLessThan(1e-6);
    }

    const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 9.6 });
    const frames = bakeCameraTrackFrames(doc, null);
    expect(frames.length).toBe(576);

    // Bullet-time orbit advances camera azimuth smoothly while simTime freezes then rewinds!
    const simMid = evaluateSimTime(doc.timeWarp, 4.8);
    const simRewind = evaluateSimTime(doc.timeWarp, 6.2);
    expect(simRewind.rate).toBeLessThan(0);
    expect(simMid.simTime).toBeGreaterThan(3.0);

    const before = evaluateVoronoiShatterShards({
      origin: [0, 1.35, 0],
      triggerSimTime: 3.12,
      simTime: 2.9,
      shardCount: 44,
      impulse: 4.8,
    });
    const shattered = evaluateVoronoiShatterShards({
      origin: [0, 1.35, 0],
      triggerSimTime: 3.12,
      simTime: 3.5,
      shardCount: 44,
      impulse: 4.8,
    });
    const rewound = evaluateVoronoiShatterShards({
      origin: [0, 1.35, 0],
      triggerSimTime: 3.12,
      simTime: 2.9,
      shardCount: 44,
      impulse: 4.8,
    });
    expect(before.intact).toBe(true);
    expect(shattered.intact).toBe(false);
    expect(rewound).toEqual(before);
  });

  it.runIf(HAS_VULKAN_HOST)('renders a 3-pass Forward+ Vulkan 60fps shot preview and MP4 slice with zero GDScript errors', () => {
    const sandbox = join(REPO_ROOT, '.tools', 'tmp', 'test_cinema_vulkan');
    mkdirSync(sandbox, { recursive: true });
    try {
      const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 4.8, aspect: '9:16' });
      const shot = renderCinemaShotPreviewVulkan({
        doc,
        tSec: 1.8,
        repoRoot: REPO_ROOT,
        width: 360,
        height: 640,
      });
      expect(shot.pngBytes.byteLength).toBeGreaterThan(2000);
      expect(shot.pngBytes[0]).toBe(0x89);
      expect(shot.pngBytes[1]).toBe(0x50);

      const outMp4 = join(sandbox, 'vulkan_master.mp4');
      const revMp4 = join(sandbox, 'vulkan_review_60fps.mp4');
      const movie = renderCinemaSceneVulkan({
        doc,
        outPath: outMp4,
        reviewOutPath: revMp4,
        repoRoot: REPO_ROOT,
        width: 360,
        height: 640,
        maxFrames: 30,
      });
      expect(movie.ok).toBe(true);
      expect(movie.frames).toBe(30);
      expect(movie.fps).toBe(60);
      expect(movie.bytes).toBeGreaterThan(4000);
      expect(movie.reviewBytes).toBeGreaterThan(2000);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 60_000);
});
