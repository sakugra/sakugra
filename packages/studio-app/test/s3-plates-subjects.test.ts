import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PPQ, SAMPLE_RATE, SAMPLES_PER_FRAME, STYLE_CARTRIDGES, VIDEO_FPS, sha256Hex,
  type PhotoPlateSpec, type StageLayerSpec, type Timeline, type VideoPlateSpec,
} from '@sakugra/contracts';
import {
  applyStyleCartridgeToGbuffer, keyRealWorldPlate, makePlateLayerSourceProvider, plateToGbuffer, renderPerspectiveStageFrame,
} from '@sakugra/pixel-renderer';
import { BRIEF_SUBJECT_PARTS, inferSubjectBriefFromIdea, renderBriefSubjectGbuffer } from '@sakugra/rig-core';
import { describe, expect, it } from 'vitest';
import { renderHumanProof } from '../src/humanProofRender.ts';
import { createFreshHumanSession } from '../src/humanSessionStore.ts';
import { callSakugraPluginTool } from '../src/mcpPluginServer.ts';
import {
  BURIN_NOCTURNE_PICTURE_LANE, DEFAULT_PICTURE_LANE_ID, PictureLaneRegistry, renderBurinNocturneFrame, runPictureLaneFrames,
} from '../src/music/video/index.ts';

const digest = 'a'.repeat(64);
const totalFrames = 24;
const timeline: Timeline = {
  schema: 'sakugra.av-timeline/1',
  engine: { composer: '0.1.0', engine: '0.1.0', chain: 2 },
  scoreSha256: digest,
  seed: 1414,
  salt: '0123456789abcdef0123456789abcdef',
  clock: { sampleRate: SAMPLE_RATE, fps: VIDEO_FPS, samplesPerFrame: SAMPLES_PER_FRAME, ppq: PPQ, totalFrames, totalSamples: totalFrames * SAMPLES_PER_FRAME, frameRule: 'floor' },
  tempo: [{ tick: 0, sample: 0, spq: [24000, 1] }],
  meter: [{ tick: 0, num: 4, den: 4 }],
  brief: { arc: 'ink dries, bell breaks', heroes: ['music.patches.felt_piano'], climaxSample: 16 * SAMPLES_PER_FRAME },
  cartridges: { sonic: 'S-B1', visual: ['B07'] },
  sections: [
    { id: 'hush', role: 'hush', startSample: 0, endSample: 16 * SAMPLES_PER_FRAME },
    { id: 'drop', role: 'drop', startSample: 16 * SAMPLES_PER_FRAME, endSample: totalFrames * SAMPLES_PER_FRAME },
  ],
  events: [
    { id: 'rest', type: 'vacuum', track: 'hero', sample: 8 * SAMPLES_PER_FRAME, dur: 8 * SAMPLES_PER_FRAME, frame: 8, vel: 0 },
    { id: 'strike', type: 'impact', track: 'hero', sample: 16 * SAMPLES_PER_FRAME, dur: SAMPLES_PER_FRAME, frame: 16, vel: 127 },
  ],
  leads: { impact: { cameraPush: 12, hitstop: 8 } },
  anchors: [],
  signals: { encoding: 'u16', channels: {} },
  renders: { master: { path: 'master.wav', pcmSha256: digest, lufsCenti: -1400, truePeakCdBtp: -110 }, stems: [] },
  merkle: { chunk: 'bar', leaves: 1, root: digest },
  provenance: { ai_generated_samples: 0, authorship: 'rule_engine', assets: [] },
};

describe('S3a picture lanes', () => {
  it('delivers default B07 frames byte-for-byte across anticipation, hitstop and impact', async () => {
    const width = 36, height = 64;
    const registry = new PictureLaneRegistry();
    expect(BURIN_NOCTURNE_PICTURE_LANE.id).toBe(DEFAULT_PICTURE_LANE_ID);
    expect(() => registry.register(BURIN_NOCTURNE_PICTURE_LANE)).toThrow(/already registered/);
    expect(() => registry.resolve('unknown')).toThrow(/unknown picture lane/);
    const seen: number[] = [];
    await runPictureLaneFrames({
      timeline, width, height, pictureLanes: registry, startFrame: 6, endFrame: 18, workers: 2,
      onFrame(frame, rgba) {
        seen.push(frame);
        expect(sha256Hex(rgba)).toBe(sha256Hex(renderBurinNocturneFrame(frame, width, height, timeline)));
      },
    });
    expect(seen).toEqual(Array.from({ length: 12 }, (_, i) => 6 + i));
  });

  it('streams a registered module plugin in order with identical hashes across worker counts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sakugra-s3-lane-'));
    try {
      const path = join(dir, 'lane.mjs');
      writeFileSync(path, `
        import { isMainThread } from 'node:worker_threads';
        export default function ({ color }) {
          if (isMainThread) throw new Error('expected worker');
          let rgba;
          return {
            id: 'timeline_test',
            renderFrame({ frame, width, height, query }) {
              rgba ??= new Uint8Array(width * height * 4);
              const hit = query.since('impact', frame);
              for (let i = 0; i < rgba.length; i += 4) {
                rgba.set([color, frame, hit !== null ? 240 : 20, 255], i);
              }
              return rgba;
            },
          };
        }
      `);
      const registry = new PictureLaneRegistry().register({
        id: 'timeline_test', module: pathToFileURL(path), data: { color: 72 },
      });
      const run = async (workers: number): Promise<string[]> => {
        const hashes: string[] = [];
        await runPictureLaneFrames({
          timeline, width: 2, height: 2, pictureLanes: registry, pictureLane: 'timeline_test',
          startFrame: 14, endFrame: 20, workers,
          onFrame(frame, rgba) {
            expect(frame).toBe(14 + hashes.length);
            expect([...rgba.subarray(0, 4)]).toEqual([72, frame, frame >= 16 ? 240 : 20, 255]);
            hashes.push(sha256Hex(rgba));
          },
        });
        return hashes;
      };
      const first = await run(2);
      expect(new Set(first).size).toBe(6);
      expect(await run(1)).toEqual(first);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports closure plugins and rejects a frame of the wrong size', async () => {
    const pixel = Uint8Array.of(38, 67, 109, 255);
    const options = { timeline, width: 1, height: 1, startFrame: 3, endFrame: 4 };
    const registry = new PictureLaneRegistry().register({ id: 'closure', renderFrame: () => pixel });
    const seen: Uint8Array[] = [];
    await runPictureLaneFrames({ ...options, pictureLanes: registry, pictureLane: 'closure', onFrame: (_frame, rgba) => { seen.push(rgba); } });
    expect(seen).toEqual([pixel]);
    await expect(runPictureLaneFrames({
      ...options, pictureLane: { id: 'short', renderFrame: () => pixel.subarray(0, 3) }, onFrame: () => {},
    })).rejects.toThrow(/frame 3 must return 4 bytes/);
  });
});

function decodedFixture(width: number, height: number, offset = 0): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const light = x >= 4 + offset && x < 12 + offset && y >= 3 && y < 13 ? 155 + 5 * x + y : 20;
      rgba.set([light, light, light, 255], (y * width + x) * 4);
    }
  }
  return rgba;
}

describe('S3b real-world plates', () => {
  const width = 16, height = 16;
  const photo = decodedFixture(width, height);
  const videoFrame = decodedFixture(width, height, 2);
  const photoSpec: PhotoPlateSpec = {
    path: 'plates/photo.png', width, height, inputSha256: sha256Hex(photo), keyMode: 'silhouette', ai_generated_pixels: 0,
  };
  const videoSpec: VideoPlateSpec = {
    ...photoSpec, path: 'plates/clip.mov', inputSha256: digest, fps: 30, startFrame: 2,
  };

  it('extracts none, luma and chroma keys, and inverts the silhouette alpha', () => {
    const rgba = Uint8Array.of(0, 255, 0, 255, 250, 250, 250, 128, 30, 30, 30, 0);
    const alpha = (keyMode: 'none' | 'luma' | 'chroma' | 'silhouette', invertKey = false): number[] =>
      [...keyRealWorldPlate(rgba, 3, 1, { keyMode, invertKey }).alphaMask];
    expect(alpha('none')).toEqual([255, 128, 0]);
    expect(alpha('luma', true)).toEqual([0, 0, 0]);
    expect(alpha('chroma')).toEqual([0, 128, 0]);
    expect(alpha('silhouette')).toEqual([255, 255, 0]);
    expect(alpha('silhouette', true)).toEqual([0, 0, 255]);
    expect(rgba[7]).toBe(128);
    expect(() => keyRealWorldPlate(rgba, 2, 1)).toThrow(/dimensions/);
  });

  it('routes silhouette-keyed photo and video frames through all 33 cartridges with repeatable SHA-256', () => {
    for (const [rgba, spec] of [[photo, photoSpec], [videoFrame, videoSpec]] as const) {
      const a = plateToGbuffer(rgba, width, height, spec);
      const b = plateToGbuffer(rgba, width, height, spec);
      expect(a.inputSha256).toBe(sha256Hex(rgba));
      expect(a.sourceSha256).toBe(spec.inputSha256);
      expect(a.ai_generated_pixels).toBe(0);
      expect(a.alphaMask.filter((alpha) => alpha === 255)).toHaveLength(80);
      expect(a.partIds.filter((part) => part === 1)).toHaveLength(80);
      expect(a.normalRgba.some((value, i) => (i & 3) === 0 && value > 128)).toBe(true);
      expect(sha256Hex(a.normalRgba)).toBe(sha256Hex(b.normalRgba));
      for (const cart of STYLE_CARTRIDGES) {
        const shaded = applyStyleCartridgeToGbuffer(cart.id, a);
        expect(shaded.rgba).toHaveLength(width * height * 4);
        expect(sha256Hex(shaded.rgba)).toBe(sha256Hex(applyStyleCartridgeToGbuffer(cart.id, b).rgba));
      }
    }
  });

  it('serves photo mattes and video frames to the perspective stage at the source FPS and offset', () => {
    const photoLayer: StageLayerSpec = {
      id: 'photo', kind: 'photo_plate', zIndex: 0, transform: { position: [-1, 0, -3] }, plate: photoSpec,
    };
    const videoLayer: StageLayerSpec = {
      id: 'video', kind: 'video_plate', zIndex: 1, fromFrame: 4, transform: { position: [1, 0, -3] }, plate: videoSpec,
    };
    const sourceFrames: number[] = [];
    const sources = {
      photo: { kind: 'photo_plate', rgba: photo, width, height, worldWidth: 1, worldHeight: 1, inputSha256: photoSpec.inputSha256, ai_generated_pixels: 0 },
      video: { kind: 'video_plate', width, height, worldWidth: 1, worldHeight: 1, inputSha256: videoSpec.inputSha256, ai_generated_pixels: 0,
        frameAt(frame: number) { sourceFrames.push(frame); return frame === 2 ? photo : frame === 3 ? videoFrame : undefined; } },
    } as const;
    const provider = makePlateLayerSourceProvider(sources);
    const draw = (frame: number) => renderPerspectiveStageFrame({
      stage: { layers: [photoLayer, videoLayer] },
      camera: { fovDeg: 45, near: 0.1, far: 20, position: [0, 0, 0], target: [0, 0, -1] },
      frame, width: 64, height: 64, provider,
    });
    const [first, hold, next, repeat] = [4, 5, 6, 6].map(draw);
    expect(sourceFrames).toEqual([2, 2, 3, 3]);
    expect(first.skippedLayerIds).toEqual([]);
    expect(first.layerBuffers.photo.alpha.some((alpha) => alpha === 255)).toBe(true);
    expect(sha256Hex(first.rgba)).toBe(sha256Hex(hold.rgba));
    expect(sha256Hex(first.rgba)).not.toBe(sha256Hex(next.rgba));
    expect(sha256Hex(next.rgba)).toBe(sha256Hex(repeat.rgba));
    expect(draw(8).skippedLayerIds).toEqual(['video']);
    expect(() => makePlateLayerSourceProvider({ photo: { ...sources.photo, inputSha256: digest } })
      .sourceFor(photoLayer, { frame: 0, pixelsPerUnit: 32 })).toThrow(/SHA-256/);
  });
});

describe('S3c brief-driven subjects', () => {
  const idea = 'a caped figure leaping across rooftops';

  it('infers and projects an animated, depth-tested figure and connected cape', () => {
    const brief = inferSubjectBriefFromIdea(idea)!;
    expect(brief).toMatchObject({ kind: 'caped_figure', action: 'leap', capeCloth: true });
    expect(inferSubjectBriefFromIdea('a knight slashing')).toMatchObject({ kind: 'vault_cast', castRef: 'plate_armor_set', action: 'slash' });
    expect(inferSubjectBriefFromIdea('a hero running')).toMatchObject({ kind: 'parametric_rig', action: 'run' });
    expect(inferSubjectBriefFromIdea('hero_cloak turns')).toMatchObject({ kind: 'vault_cast', castRef: 'hero_cloak', action: 'turn' });
    expect(inferSubjectBriefFromIdea('an impossible staircase in vermilion')).toBeNull();
    const frames = [0, 18, 30].map((frame) => renderBriefSubjectGbuffer(brief, 144, 120, frame));
    expect(new Set(frames.map((frame) => sha256Hex(frame.baseToneRgba))).size).toBe(3);
    const apex = frames[1];
    expect(apex.partIds.filter((id) => id === BRIEF_SUBJECT_PARTS.cloth).length).toBeGreaterThan(40);
    expect(apex.partIds.filter((id) => id === BRIEF_SUBJECT_PARTS.torso || id === BRIEF_SUBJECT_PARTS.shell).length)
      .toBeGreaterThan(40);
    expect(apex.shadowMask).toContain(255);
    expect(apex.partIds.every((id, i) => Boolean(id) === Number.isFinite(apex.depthBuffer[i]))).toBe(true);
    expect(apex.ai_generated_pixels).toBe(0);
    const repeated = renderBriefSubjectGbuffer(brief, 144, 120, 18);
    expect(sha256Hex(repeated.baseToneRgba)).toBe(sha256Hex(apex.baseToneRgba));
    expect(sha256Hex(repeated.normalRgba)).toBe(sha256Hex(apex.normalRgba));
  });

  it('renders caped proofs from the session idea and explicit subject, distinct from the poster fallback', async () => {
    const session = createFreshHumanSession('s3');
    session.idea = idea;
    const atApex = await renderHumanProof(session, 'maritime_1bit_stipple');
    const repeat = await renderHumanProof(session, 'maritime_1bit_stipple', 'caped figure leaping', 18);
    const aboutToLeap = await renderHumanProof(session, 'maritime_1bit_stipple', null, 0);
    const poster = await renderHumanProof(createFreshHumanSession('s3-poster'), 'maritime_1bit_stipple');
    expect(atApex.sha256).toBe(sha256Hex(atApex.png));
    expect(atApex.sha256).toBe(repeat.sha256);
    expect(new Set([atApex.sha256, aboutToLeap.sha256, poster.sha256]).size).toBe(3);
    expect(atApex.receipt.kernels).toContain('rig-core/briefSubjectRig');
    expect(atApex.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(atApex.verified).toBe(true);
  });

  it('poses parametric and cast bodies across idle, run, slash and turn', () => {
    const examples = [
      { kind: 'parametric_rig', action: 'idle' },
      { kind: 'parametric_rig', action: 'run' },
      { kind: 'vault_cast', castRef: 'scout', action: 'slash' },
      { kind: 'vault_cast', castRef: 'hero_cloak', action: 'turn', capeCloth: true },
    ] as const;
    for (const brief of examples) {
      const start = renderBriefSubjectGbuffer(brief, 100, 100, 0);
      const next = renderBriefSubjectGbuffer(brief, 100, 100, 12);
      expect(start.partIds.some((part) => part > 0)).toBe(true);
      expect(sha256Hex(start.baseToneRgba)).not.toBe(sha256Hex(next.baseToneRgba));
    }
    const [idle] = examples;
    const custom = renderBriefSubjectGbuffer(idle, 100, 100, 0, { bodyShape: { shoulder: 1.3, chest: 1.25 } });
    expect(sha256Hex(custom.baseToneRgba)).not.toBe(sha256Hex(renderBriefSubjectGbuffer(idle, 100, 100, 0).baseToneRgba));
  });

  it('uses the inferred apex frame when a caller creates a caped figure through MCP', async () => {
    const sessionId = 's3-headless-create';
    const response = await callSakugraPluginTool('sakugra_create', { idea, style: 'B07', sessionId }, {});
    expect(response.isError).toBeFalsy();
    const session = createFreshHumanSession('s3-expected-create');
    session.idea = idea;
    const expected = await renderHumanProof(session, 'maritime_1bit_stipple');
    expect(response.structured).toMatchObject({
      candidates: expect.arrayContaining([expect.objectContaining({ cartridgeId: 'maritime_1bit_stipple', previewSha256: expected.sha256 })]),
    });
  });
});
