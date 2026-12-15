import { describe, expect, it } from 'vitest';
import {
  FILM_SCHEMA_VERSION, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, assertValid, FilmDoc,
  type AudioHitMarkerSpec,
} from '@sakugra/contracts';
import { renderFilmHitPointAudio } from '../src/filmHitAudio.ts';

function buildFindAiPixelAudioFilm(): FilmDoc {
  const swapFrames = [0, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550];
  const hitMarkers: AudioHitMarkerSpec[] = [
    ...swapFrames.map((frame, i) => ({
      id: `swap_${i}`, frame, kind: 'style_swap_kick' as const,
    })),
    { id: 'thunk_0', frame: 75, kind: 'print_thunk' },
    { id: 'riser_0', frame: 560, kind: 'riser', durationFrames: 60 },
    { id: 'vac_0', frame: 620, kind: 'silence_vacuum', durationFrames: 8 },
    { id: 'drop_0', frame: 628, kind: 'drop' },
    { id: 'peel_0', frame: 680, kind: 'rig_peel_low' },
    { id: 'peel_1', frame: 720, kind: 'rig_peel_low' },
    { id: 'custom_0', frame: 780, kind: 'custom', pitchCents: 120, gainDb: -4 },
  ];
  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'find_ai_pixel_audio', title: 'Find the AI Pixel', fps: VIDEO_FPS, aspect: '9:16', durationFrames: 840, bpm: 120 },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: ['caped_hero'], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: [{
        id: 'shot_0', fromFrame: 0, toFrame: 839,
        camera: { id: 'cam_0', name: 'Main', fov: 45, position: [0, 1, 5], target: [0, 0, 0], rollDeg: 0, handheldShake: 0 },
        cartridgeId: 'dore_engraving', transition: 'HARD_CUT',
      }],
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [], hitMarkers },
    },
  };
  assertValid(FilmDoc, film);
  return film;
}

describe('S8a frame-exact hit-point original audio', () => {
  it('renders 14s Find the AI Pixel markers with aligned transients, silence vacuum, loudness law, and 2x identical SHA-256', () => {
    const film = buildFindAiPixelAudioFilm();
    const a = renderFilmHitPointAudio(film);
    const b = renderFilmHitPointAudio(film);

    expect(a.left.length).toBe(840 * SAMPLES_PER_FRAME);
    expect(a.right.length).toBe(840 * SAMPLES_PER_FRAME);
    expect(a.frameRms.length).toBe(840);
    expect(a.frameTransient.length).toBe(840);
    expect(a.wav24.byteLength).toBeGreaterThan(44);
    expect(a.metrics.ai_generated_samples).toBe(0);
    expect(a.metrics.peakDbtp).toBeLessThanOrEqual(-1.0 + 0.05);
    expect(a.metrics.lraLu).toBeGreaterThanOrEqual(8.0);
    expect(a.metrics.sampleSha256).toBe(b.metrics.sampleSha256);
    expect(a.wav24).toEqual(b.wav24);

    // Silence vacuum drops RMS sharply right before drop at frame 628.
    const vacRms = Math.min(a.frameRms[622], a.frameRms[624], a.frameRms[626]);
    const dropRms = Math.max(a.frameRms[628], a.frameRms[629], a.frameRms[630]);
    expect(vacRms).toBeLessThan(0.05);
    expect(dropRms).toBeGreaterThan(0.35);

    // Transients align within +-1 frame of swap kicks, drop, and rig peel hits.
    for (const markerFrame of [0, 100, 300, 628, 680, 720]) {
      const localPeak = Math.max(
        a.frameTransient[Math.max(0, markerFrame - 1)],
        a.frameTransient[markerFrame],
        a.frameTransient[Math.min(839, markerFrame + 1)],
      );
      expect(localPeak).toBeGreaterThan(0.05);
    }
  });

  it('keeps filmHitAudio free of Node built-ins and non-deterministic Math calls', async () => {
    const { default: source } = await import('../src/filmHitAudio.ts?raw' as string);
    expect(source).not.toMatch(/['"]node:/);
    expect(source).not.toMatch(/\bMath\s*\.\s*(?:random|sin|cos|tan|atan2)\s*\(/);
  });
});
