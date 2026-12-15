import { describe, expect, it } from 'vitest';
import {
  FILM_SCHEMA_VERSION, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, assertValid, FilmDoc, sha256Hex,
} from '@sakugra/contracts';
import { evaluateSignalDrivers } from '../src/film/signalCoupling.ts';
import { renderDeclarativeAlchemyFilm, renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { FilmShotCache } from '../src/film/filmMerkleCache.ts';

function makePlateRgba(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= w * 0.25 && x <= w * 0.75 && y >= h * 0.2 && y <= h * 0.8;
      const o = (y * w + x) * 4;
      rgba[o] = inside ? rgb[0] : 16;
      rgba[o + 1] = inside ? rgb[1] : 16;
      rgba[o + 2] = inside ? rgb[2] : 18;
      rgba[o + 3] = inside ? 255 : 0;
    }
  }
  return rgba;
}

function buildAlchemyFilm(processProof4Panel = false): FilmDoc {
  const plateBytes = makePlateRgba(64, 64, [220, 90, 40]);
  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 's8b_alchemy_smoke', title: 'S8b Alchemy', fps: VIDEO_FPS, aspect: '1:1', durationFrames: 8, bpm: 120 },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: ['caped_hero'], propRefs: [] },
      surface: {},
      light: {
        key: [{ frame: 0, position: [-2, 3, 4], colorHex: 'f7f3ea', intensity: 1.1 }],
        fill: [{ frame: 0, position: [2, 1, 3], colorHex: '1e3f73', intensity: 0.45 }],
        rim: [{ frame: 0, position: [0, 2, -4], colorHex: 'd6361f', intensity: 0.7 }],
      },
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: [{
        id: 'shot_main', fromFrame: 0, toFrame: 7,
        camera: { id: 'cam_0', name: 'Main', fov: 50, position: [0, 0, 5], target: [0, 0, 0], rollDeg: 0, handheldShake: 0 },
        perspectiveCamera: { fovDeg: 50, near: 0.1, far: 40, position: [0, 0, 5], target: [0, 0, 0] },
        cartridgeId: 'risograph_2ink', transition: 'HARD_CUT',
        receiptCard: { fromFrame: 7, toFrame: 7, title: 'ZERO-AI PROOF', showHash: true, showZeroAiBadge: true },
      }],
      stage: {
        processProof4Panel,
        nullRigs: [{ id: 'carousel', position: [0, 0, 0], rotationDeg: [0, 0, 0], orbitSpeedDegPerSec: 90 }],
        layers: [
          {
            id: 'bg_slab', kind: 'solid_slab', zIndex: 0, colorHex: 'f7f3ea', width: 4, height: 4,
            transform: { position: [0, 0, -1] },
          },
          {
            id: 'photo_src', kind: 'photo_plate', zIndex: 1,
            transform: { position: [0, 0, 0] },
            plate: { path: 'plate.png', inputSha256: sha256Hex(plateBytes), ai_generated_pixels: 0, keyMode: 'silhouette', keyThreshold: 0.2 },
          },
          {
            id: 'orbit_prop', kind: 'sprite_voxel', zIndex: 2, spriteRef: 'orb',
            transform: { position: [1.1, 0, 0], parentNullId: 'carousel', autoOrient: 'camera' },
          },
          {
            id: 'title_txt', kind: 'kinetic_text', zIndex: 3, text: 'SAKUGRA', behavior: 'cursor_block',
            colorHex: '141311', sizePx: 14, transform: { position: [0, 0.4, 0.5] },
          },
          {
            id: 'cel_scribble', kind: 'cel_overlay', zIndex: 4,
            transform: { position: [0, 0, 0.7] },
            cel: { fps: 12, mode: 'strokes', strokes: [{ fromFrame: 0, toFrame: 7, colorHex: 'd6361f', widthPx: 4, points: [[16, 64], [112, 64]] }] },
          },
          {
            id: 'hud_layer', kind: 'hud_overlay', zIndex: 5, blendMode: 'Screen',
            transform: { position: [0, 0, 0.9] },
            hud: { showTimeline: true, showWaveform: true, showCartridgeCode: true, showFrameCounter: true },
          },
        ],
        signalDrivers: [
          { id: 'drv_displace', sourceLayerId: 'photo_src', channel: 'luma', targetLayerId: 'bg_slab', targetParam: 'displace', gain: 4 },
          { id: 'drv_knockout', sourceLayerId: 'photo_src', channel: 'alpha', targetLayerId: 'title_txt', targetParam: 'knockout_mask', gain: 1 },
          { id: 'drv_bloom', sourceLayerId: 'hud_layer', channel: 'luma', targetLayerId: 'bg_slab', targetParam: 'bloom_intensity', gain: 0.8 },
          { id: 'drv_audio_gate', sourceLayerId: 'master_audio', channel: 'audio_transient', targetLayerId: 'hud_layer', targetParam: 'blackout_gate', gain: 1, threshold: 0.5 },
        ],
      },
      comp: { postFx: [] },
      edit: {
        events: [{ kind: 'blackout_punch', fromFrame: 4, durationFrames: 1 }],
        captions: [{ id: 'cap_0', fromFrame: 0, toFrame: 3, text: 'ZERO AI PIXELS', position: 'bottom', style: 'clean' }],
        editorial: [{ kind: 'serial_header', serialNo: '001', text: 'TEST PLATE' }],
      },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
    },
  };
  assertValid(FilmDoc, film);
  return film;
}

describe('S8b cross-domain signal coupling and alchemy pipeline', () => {
  it('evaluates all four canonical cross-domain signal driver types deterministically', () => {
    const film = buildAlchemyFilm();
    const alpha = new Uint8Array([0, 255, 128, 255]);
    const luma = new Uint8Array([10, 240, 120, 200]);
    const depth = new Float32Array([Infinity, 5, 5, 5]);
    const out = evaluateSignalDrivers(film.lanes.stage?.signalDrivers, {
      frame: 2,
      layerChannels: {
        photo_src: { alpha, luma, depth },
        hud_layer: { alpha, luma, depth },
      },
      audioEnvelopes: {
        master_audio: { frameRms: [0, 0, 0.7], frameTransient: [0, 0, 0.9] },
      },
    });
    expect(out).toHaveLength(4);
    expect(out[0].value).toBeInstanceOf(Float64Array);
    expect(out[1].value).toBeInstanceOf(Float64Array);
    // Knockout defaults to inverted alpha: pixel 0 (alpha 0) -> 1, pixel 1 (alpha 255) -> 0.
    expect((out[1].value as Float64Array)[0]).toBeCloseTo(1);
    expect((out[1].value as Float64Array)[1]).toBeCloseTo(0);
    // Audio transient exceeds threshold 0.5 -> positive scalar driver value.
    expect(typeof out[3].value).toBe('number');
    expect(out[3].value as number).toBeGreaterThan(0);
  });

  it('renders full declarative FilmDoc with 2x bit-exact SHA-256, Merkle cache hit, blackout punch, and 4-panel proof', () => {
    const plateRgba = makePlateRgba(64, 64, [220, 90, 40]);
    const opts = {
      width: 64, height: 64,
      platesByLayerId: {
        photo_src: { kind: 'photo_plate' as const, width: 64, height: 64, rgba: plateRgba, inputSha256: sha256Hex(plateRgba), ai_generated_pixels: 0 as const },
      },
      audioEnvelopes: { master_audio: { frameRms: [0.1, 0.2, 0.8, 0.3, 0.9, 0.2, 0.1, 0], frameTransient: [0, 0, 0.8, 0, 0.9, 0, 0, 0] } },
      waveform: new Float32Array([0.1, -0.3, 0.6, -0.8, 0.4, -0.2, 0.5, -0.1]),
    };
    const film = buildAlchemyFilm(false);
    const cache = new FilmShotCache();
    const run1 = renderDeclarativeAlchemyFilm(film, { ...opts, cache });
    const run2 = renderDeclarativeAlchemyFilm(film, { ...opts, cache });

    expect(run1.frames).toHaveLength(8);
    expect(run1.sha256).toBe(run2.sha256);
    expect(run1.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(run1.cacheStats).toEqual({ hits: 0, misses: 1 });
    expect(run2.cacheStats).toEqual({ hits: 1, misses: 0 });
    // Frame 4 has blackout_punch -> pure dark frame.
    expect(run1.frames[4][0]).toBe(0);
    // Frame 7 has closing receipt card -> distinct from frame 1.
    expect(run1.frameSha256[7]).not.toBe(run1.frameSha256[1]);

    // 4-panel process proof doubles output dimensions cleanly.
    const proof = renderDeclarativeAlchemyFrame(buildAlchemyFilm(true), 1, opts);
    expect(proof.width).toBe(128);
    expect(proof.height).toBe(128);
  });
});
