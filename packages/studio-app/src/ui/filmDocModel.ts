import { FilmDoc, FILM_SCHEMA_VERSION, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, validate } from '@sakugra/contracts';

export function validateFilmDoc(value: unknown): FilmDoc {
  const failures = validate(FilmDoc, value);
  if (failures.length) throw new Error(failures.join('\n'));
  return value as FilmDoc;
}

export function createStarterFilmDoc(): FilmDoc {
  return {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'untitled_film', title: 'Untitled film', fps: VIDEO_FPS, aspect: '16:9', durationFrames: 120, bpm: 120 },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [], propRefs: [] }, surface: {}, motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: [{
        id: 'shot_1', fromFrame: 0, toFrame: 119, transition: 'HARD_CUT', cartridgeId: 'dore_engraving',
        camera: { id: 'camera_1', name: 'Camera', position: [0, 0, 4], target: [0, 0, 0], fov: 42, handheldShake: 0, rollDeg: 0 },
      }],
      stage: { layers: [] }, comp: { postFx: [] }, sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
    },
  };
}
