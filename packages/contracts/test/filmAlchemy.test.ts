import { describe, expect, it } from 'vitest';
import {
  ATOMIC_OPERATORS, AtomicOperatorSpec, AudioHitMarkerSpec, BLEND_MODES, BlendMode, CaptionCueSpec, CelOverlaySpec,
  DiegeticHudSpec, EDIT_EVENT_KINDS, EditEventSpec, EditorialPrimitiveSpec, FILM_SCHEMA_VERSION, FilmDoc, KeyframeTrack,
  LayerMaskSpec, NullRigSpec, PerspectiveCameraSpec, PhotoPlateSpec, ReceiptCardSpec, SAMPLE_RATE, SAMPLES_PER_FRAME,
  STAGE_LAYER_KINDS, ShotPeelSpec, SignalDriverSpec, StageLayerSpec, SubjectBriefSpec, Transform3DSpec, VIDEO_FPS,
  VideoPlateSpec, deserializeFilm, evalKeyframeTrack, hashFilm, serializeFilm, validate,
  type KeyframeCurve, type StageLayerSpec as StageLayer,
} from '../src/index.ts';

const SHA = 'a'.repeat(64);
const PINNED = '3ea59511604b11028412987222876349fd9cd207d264b4739333fe5ff73f0428';

function minimalFilm(): FilmDoc {
  return {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'paper_moth', title: 'Paper Moth', fps: VIDEO_FPS, aspect: '9:16', durationFrames: 240 },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: [{
        id: 'hold', fromFrame: 0, toFrame: 239, cartridgeId: 'maritime_1bit_stipple', transition: 'HARD_CUT',
        camera: { id: 'fixed', name: 'Fixed', position: [0, 0, 4], target: [0, 0, 0], fov: 40, rollDeg: 0, handheldShake: 0 },
      }],
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
    },
  };
}

const at = { position: [0, 0, 0] as [number, number, number] };
const plate = { path: 'plates/street.png', inputSha256: SHA, ai_generated_pixels: 0 as const };

function allLayers(): StageLayer[] {
  return [
    { kind: 'solid_slab', id: 'paper', zIndex: 0, transform: at, colorHex: 'f4efe6', width: 1080, height: 1920 },
    {
      kind: 'mesh_cartridge', id: 'hero', zIndex: 2, cartridgeId: 'dore_engraving',
      transform: { ...at, parentNullId: 'orbit', autoOrient: 'camera', tracks: { 'position.y': [{ frame: 0, value: 0 }] } },
      subject: { kind: 'caped_figure', capeCloth: true, action: 'leap' }, partOverrides: { 0: { tintHex: 'aa2211' } },
      blendMode: 'Multiply', peel: { fromFrame: 180, toFrame: 239, direction: 'styled_to_rig', stages: ['cartridge', 'bare_rig'] },
      operators: [{ op: 'SelectiveBloom', threshold: 0.8, radiusPx: 12, intensity: 1.5, sourceLayerId: 'street' }],
    },
    { kind: 'photo_plate', id: 'street', zIndex: 1, transform: at, plate: { ...plate, keyMode: 'luma', keyThreshold: 0.4 } },
    {
      kind: 'video_plate', id: 'smoke', zIndex: 3, transform: at, fromFrame: 30, toFrame: 120,
      plate: { ...plate, path: 'plates/smoke.mp4', fps: 24, startFrame: 10 },
      mask: { kind: 'luma', sourceLayerId: 'street', featherPx: 4 },
    },
    { kind: 'sprite_voxel', id: 'moth', zIndex: 4, transform: at, spriteRef: 'vault:moth', pixelScale: 3 },
    {
      kind: 'kinetic_text', id: 'title', zIndex: 5, transform: at, text: 'PAPER MOTH', behavior: 'char_stagger',
      colorHex: '111111', sizePx: 96, editorial: { kind: 'serial_header', serialNo: 'No. 07' },
    },
    {
      kind: 'cel_overlay', id: 'ink', zIndex: 6, transform: at,
      cel: { fps: 12, mode: 'strokes', strokes: [{ fromFrame: 0, toFrame: 11, colorHex: '000000', widthPx: 3, points: [[0, 0], [1, 1]] }] },
    },
    { kind: 'hud_overlay', id: 'hud', zIndex: 7, transform: at, hud: { showTimeline: true, accentHex: 'ff3300', glowIntensity: 0.5 } },
    { kind: 'sdf_march', id: 'sdf', zIndex: 8, transform: at, scene: 'crown_of_ash_monolith', bpm: 128, startFrame: 0 },
  ];
}

function richFilm(): FilmDoc {
  const film = minimalFilm();
  film.lanes.shots[0] = {
    ...film.lanes.shots[0],
    perspectiveCamera: { fovDeg: 35, near: 0.1, far: 100, position: [0, 1, 5], target: [0, 1, 0], tracks: { fovDeg: [{ frame: 0, value: 35 }] } },
    peel: { fromFrame: 200, toFrame: 239, direction: 'rig_to_styled' },
    receiptCard: { fromFrame: 220, toFrame: 239, showHash: true, showZeroAiBadge: true },
    subject: { kind: 'vault_cast', castRef: 'vault:founder' },
  };
  film.lanes.stage = {
    nullRigs: [{ id: 'root', position: [0, 0, 0], rotationDeg: [0, 0, 0] }, { id: 'orbit', parentNullId: 'root', position: [0, 0, 0], rotationDeg: [0, 0, 0], orbitSpeedDegPerSec: 30 }],
    layers: allLayers(),
    signalDrivers: [
      { id: 'pulse', sourceLayerId: 'street', channel: 'luma', targetLayerId: 'hero', targetParam: 'opacity', gain: 0.5 },
      { id: 'kick', sourceLayerId: 'stem:drums', channel: 'audio_transient', targetLayerId: 'title', targetParam: 'scale.x', gain: 0.2 },
    ],
    processProof4Panel: true,
  };
  film.lanes.edit = {
    events: [
      { kind: 'blackout_vacuum', fromFrame: 100, toFrame: 104 },
      { kind: 'blackout_punch', fromFrame: 150, durationFrames: 2, colorHex: '000000' },
      { kind: 'polarity_flip', frame: 160, mode: 'paper_white' },
      { kind: 'ab_contrast_hold', fromFrame: 170, splitFrame: 175, toFrame: 180, rawLayerId: 'street', styledLayerId: 'hero' },
    ],
    captions: [{ id: 'c1', fromFrame: 0, toFrame: 59, text: 'Paper moths', style: 'editorial' }],
    editorial: [{ kind: 'swiss_grid', columns: 12, rows: 8 }],
    receiptCard: { fromFrame: 230, toFrame: 239 },
  };
  film.lanes.sound.hitMarkers = [
    { id: 'swap', frame: 100, kind: 'style_swap_kick', gainDb: -3 },
    { id: 'thunk', frame: 238, kind: 'print_thunk', durationFrames: 2 },
  ];
  return film;
}

const err = (film: FilmDoc) => validate(FilmDoc, film);

describe('film alchemy schemas', () => {
  it('exposes vocabularies for every variant', () => {
    expect(BLEND_MODES).toHaveLength(8);
    expect(ATOMIC_OPERATORS).toEqual([
      'GaussianBlur', 'Threshold', 'FindEdges', 'GradientMap', 'LuminanceDisplace', 'SelectiveBloom',
      'VerticalCRTColumns', 'AnamorphicFlare', 'HalftoneDotGrid',
    ]);
    expect(EDIT_EVENT_KINDS).toEqual(['blackout_vacuum', 'blackout_punch', 'polarity_flip', 'ab_contrast_hold']);
    expect(STAGE_LAYER_KINDS).toEqual([
      'mesh_cartridge', 'photo_plate', 'video_plate', 'sprite_voxel', 'kinetic_text', 'cel_overlay', 'hud_overlay', 'solid_slab', 'sdf_march',
    ]);
    expect(validate(BlendMode, 'Screen')).toEqual([]);
    expect(validate(BlendMode, 'ColorDodge')).not.toEqual([]);
  });

  it('accepts every atomic operator and reports field errors for a bad variant', () => {
    const ops: AtomicOperatorSpec[] = [
      { op: 'GaussianBlur', radiusPx: 4 },
      { op: 'Threshold', cutoff: 0.5, softness: 0.1, inkHex: '000000', paperHex: 'ffffff' },
      { op: 'FindEdges', strength: 1, invert: true },
      { op: 'GradientMap', stops: [{ pos: 0, hex: '000000' }, { pos: 1, hex: 'ffffff' }] },
      { op: 'LuminanceDisplace', maxOffsetPx: 8, axis: 'x' },
      { op: 'SelectiveBloom', threshold: 0.7, radiusPx: 10, intensity: 2 },
      { op: 'VerticalCRTColumns', pitchPx: 2, strength: 0.4, phosphorTint: '33ff66' },
      { op: 'AnamorphicFlare', threshold: 0.9, streakLengthPx: 300, intensity: 1, tintHex: '66aaff' },
      { op: 'HalftoneDotGrid', cellPx: 6, angleDeg: 45 },
    ];
    for (const op of ops) expect(validate(AtomicOperatorSpec, op)).toEqual([]);
    expect(validate(AtomicOperatorSpec, { op: 'Sharpen' })).toEqual([expect.stringContaining('$.op: expected one of')]);
    expect(validate(AtomicOperatorSpec, { op: 'VerticalCRTColumns', pitchPx: 3, strength: 0.4 }))
      .toEqual([expect.stringContaining('$.pitchPx')]);
    expect(validate(AtomicOperatorSpec, { op: 'GradientMap', stops: [{ pos: 1, hex: '000000' }, { pos: 0, hex: 'ffffff' }] }))
      .toEqual([expect.stringContaining('sorted by pos')]);
    expect(validate(AtomicOperatorSpec, { op: 'GradientMap', stops: [{ pos: 0, hex: '000000' }] })).not.toEqual([]);
    expect(validate(AtomicOperatorSpec, { op: 'GaussianBlur', radiusPx: 4, extra: 1 })).toEqual([expect.stringContaining('unknown key')]);
  });

  it('enforces mask geometry per kind', () => {
    expect(validate(LayerMaskSpec, { kind: 'alpha_inverted', sourceLayerId: 'a' })).toEqual([]);
    expect(validate(LayerMaskSpec, { kind: 'luma' })).toEqual([expect.stringContaining('requires sourceLayerId')]);
    expect(validate(LayerMaskSpec, { kind: 'vector_cutout', points: [[0, 0], [1, 0], [0, 1]] })).toEqual([]);
    expect(validate(LayerMaskSpec, { kind: 'vector_cutout', points: [[0, 0], [1, 0]] })).toEqual([expect.stringContaining('at least 3')]);
    expect(validate(LayerMaskSpec, { kind: 'starburst_cutout', innerRadius: 0.2, outerRadius: 0.5, rays: 12 })).toEqual([]);
    expect(validate(LayerMaskSpec, { kind: 'starburst_cutout', innerRadius: 0.2 })).toEqual([expect.stringContaining('requires innerRadius')]);
    expect(validate(LayerMaskSpec, { kind: 'starburst_cutout', innerRadius: 0.5, outerRadius: 0.2, rays: 12 }))
      .toEqual([expect.stringContaining('innerRadius must be < outerRadius')]);
    expect(validate(LayerMaskSpec, { kind: 'starburst_cutout', innerRadius: 0.2, outerRadius: 0.5, rays: 2 })).not.toEqual([]);
  });

  it('validates edit events, captions, editorial, HUD, receipts, peels, drivers and hit markers', () => {
    expect(validate(EditEventSpec, { kind: 'polarity_flip', frame: 3, mode: 'solid_ink', inkHex: 'cc0000' })).toEqual([]);
    expect(validate(EditEventSpec, { kind: 'polarity_flip', frame: 3, mode: 'grey' })).toEqual([expect.stringContaining('$.mode')]);
    expect(validate(EditEventSpec, { kind: 'blackout_punch', fromFrame: 3, durationFrames: 0 })).toEqual([expect.stringContaining('at least one frame')]);
    expect(validate(EditEventSpec, { kind: 'jump_cut', frame: 1 })).toEqual([expect.stringContaining('$.kind')]);
    expect(validate(CaptionCueSpec, { id: 'c', fromFrame: 0, toFrame: 1, text: 'hi', position: 'top', style: 'terminal', bgHex: '000000' })).toEqual([]);
    expect(validate(CaptionCueSpec, { id: 'c', fromFrame: 0, toFrame: 1, text: '' })).not.toEqual([]);
    expect(validate(EditorialPrimitiveSpec, { kind: 'barcode', text: '0042' })).toEqual([]);
    expect(validate(EditorialPrimitiveSpec, { kind: 'swiss_grid', columns: 0 })).not.toEqual([]);
    expect(validate(DiegeticHudSpec, {})).toEqual([]);
    expect(validate(DiegeticHudSpec, { glowIntensity: -1 })).not.toEqual([]);
    expect(validate(ReceiptCardSpec, { fromFrame: 0, toFrame: 9, title: 'Receipt' })).toEqual([]);
    expect(validate(ShotPeelSpec, { fromFrame: 0, toFrame: 9, direction: 'sideways' })).not.toEqual([]);
    expect(validate(ShotPeelSpec, { fromFrame: 0, toFrame: 9, direction: 'styled_to_rig', stages: [], wipeAxis: 'radial' })).not.toEqual([]);
    expect(validate(SignalDriverSpec, { id: 'd', sourceLayerId: 'a', channel: 'depth', targetLayerId: 'b', targetParam: 'opacity', gain: 1, bias: 0, threshold: 0.2, invert: true })).toEqual([]);
    expect(validate(SignalDriverSpec, { id: 'd', sourceLayerId: 'a', channel: 'hue', targetLayerId: 'b', targetParam: 'x', gain: 1 })).not.toEqual([]);
    expect(validate(AudioHitMarkerSpec, { id: 'h', frame: 0, kind: 'riser', durationFrames: 30, pitchCents: -100, cueRef: 'sfx:riser' })).toEqual([]);
    expect(validate(AudioHitMarkerSpec, { id: 'h', frame: 0, kind: 'boom' })).not.toEqual([]);
  });
});

describe('film stage schemas', () => {
  it('accepts every stage layer kind and rejects unknown kinds', () => {
    for (const layer of allLayers()) expect(validate(StageLayerSpec, layer)).toEqual([]);
    expect(validate(StageLayerSpec, { kind: 'particle', id: 'p', zIndex: 0, transform: at })).toEqual([expect.stringContaining('$.kind')]);
    expect(validate(StageLayerSpec, { kind: 'solid_slab', id: 'p', zIndex: 0.5, transform: at, colorHex: '000000', width: 1, height: 1 }))
      .toEqual([expect.stringContaining('$.zIndex')]);
  });

  it('pins plates to zero AI pixels and checks their hashes', () => {
    expect(validate(PhotoPlateSpec, { ...plate, invertKey: true })).toEqual([]);
    expect(validate(PhotoPlateSpec, { ...plate, ai_generated_pixels: 1 })).toEqual([expect.stringContaining('ai_generated_pixels')]);
    expect(validate(PhotoPlateSpec, { ...plate, inputSha256: 'xyz' })).toEqual([expect.stringContaining('inputSha256')]);
    expect(validate(PhotoPlateSpec, { ...plate, fps: 24 })).toEqual([expect.stringContaining('unknown key')]);
    expect(validate(VideoPlateSpec, { ...plate, ai_generated_pixels: undefined })).toEqual([expect.stringContaining('missing')]);
    expect(validate(VideoPlateSpec, { ...plate, keyMode: 'chroma', keyThreshold: 2 })).not.toEqual([]);
  });

  it('holds cels to 8..12 fps with content for their mode', () => {
    expect(validate(CelOverlaySpec, { fps: 8, mode: 'sequence', framePaths: ['cel/001.png'] })).toEqual([]);
    expect(validate(CelOverlaySpec, { fps: 13, mode: 'sequence', framePaths: ['cel/001.png'] })).toEqual([expect.stringContaining('max 12')]);
    expect(validate(CelOverlaySpec, { fps: 7, mode: 'sequence', framePaths: ['cel/001.png'] })).toEqual([expect.stringContaining('min 8')]);
    expect(validate(CelOverlaySpec, { fps: 10, mode: 'sequence' })).toEqual([expect.stringContaining('requires framePaths')]);
    expect(validate(CelOverlaySpec, { fps: 10, mode: 'strokes', strokes: [] })).toEqual([expect.stringContaining('requires strokes')]);
  });

  it('requires subject fields per kind and action', () => {
    expect(validate(SubjectBriefSpec, { kind: 'sketch_lift', prompt: 'moth in a coat' })).toEqual([]);
    expect(validate(SubjectBriefSpec, { kind: 'vault_cast' })).toEqual([expect.stringContaining('requires castRef')]);
    expect(validate(SubjectBriefSpec, { kind: 'mesh_import' })).toEqual([expect.stringContaining('requires meshPath')]);
    expect(validate(SubjectBriefSpec, { kind: 'parametric_rig', action: 'custom' })).toEqual([expect.stringContaining('requires poseClipRef')]);
    expect(validate(SubjectBriefSpec, { kind: 'parametric_rig', action: 'custom', poseClipRef: 'clip:bow' })).toEqual([]);
  });

  it('checks camera range, transform and null rig track params, and keyframe order', () => {
    const camera = { fovDeg: 50, near: 0.1, far: 50, position: [0, 0, 5], target: [0, 0, 0], up: [0, 1, 0], rollDeg: 2, motionBlurShutter: 0.5 };
    expect(validate(PerspectiveCameraSpec, camera)).toEqual([]);
    expect(validate(PerspectiveCameraSpec, { ...camera, far: 0.05 })).toEqual([expect.stringContaining('far must be > near')]);
    expect(validate(PerspectiveCameraSpec, { ...camera, fovDeg: 0 })).not.toEqual([]);
    expect(validate(PerspectiveCameraSpec, { ...camera, tracks: { 'target.z': [{ frame: 0, value: 1 }] } })).toEqual([]);
    expect(validate(PerspectiveCameraSpec, { ...camera, tracks: { zoom: [{ frame: 0, value: 1 }] } })).toEqual([expect.stringContaining('unknown track param zoom')]);
    expect(validate(Transform3DSpec, { ...at, opacity: 1.5 })).not.toEqual([]);
    expect(validate(Transform3DSpec, { ...at, tracks: { opacity: [{ frame: 0, value: 1 }], fovDeg: [{ frame: 0, value: 1 }] } }))
      .toEqual([expect.stringContaining('unknown track param fovDeg')]);
    expect(validate(NullRigSpec, { id: 'n', position: [0, 0, 0], rotationDeg: [0, 0, 0], tracks: { orbitSpeedDegPerSec: [{ frame: 0, value: 1 }] } })).toEqual([]);
    expect(validate(KeyframeTrack, [])).not.toEqual([]);
    expect(validate(KeyframeTrack, [{ frame: 5, value: 0 }, { frame: 5, value: 1 }])).toEqual([expect.stringContaining('strictly increase')]);
    expect(validate(KeyframeTrack, [{ frame: 0, value: 0, interp: 'bezier', outTangent: [1.5, 0] }])).not.toEqual([]);
    expect(validate(KeyframeTrack, [{ frame: 0, value: 0, interp: 'spring', stiffness: 0 }])).not.toEqual([]);
  });
});

describe('evalKeyframeTrack', () => {
  const pair = (interp: KeyframeCurve['interp'], extra: Partial<KeyframeCurve> = {}): KeyframeCurve[] =>
    [{ frame: 0, value: 0, interp, ...extra }, { frame: 60, value: 10 }];

  it('holds outside the keys and lands exactly on interior keys', () => {
    const track: KeyframeCurve[] = [{ frame: 10, value: 1 }, { frame: 20, value: 5, interp: 'spring' }, { frame: 30, value: -2 }];
    expect(evalKeyframeTrack(track, 0)).toBe(1);
    expect(evalKeyframeTrack(track, 10)).toBe(1);
    expect(evalKeyframeTrack(track, 20)).toBe(5);
    expect(evalKeyframeTrack(track, 30)).toBe(-2);
    expect(evalKeyframeTrack(track, 999)).toBe(-2);
    expect(evalKeyframeTrack([{ frame: 4, value: 7 }], 100)).toBe(7);
    expect(() => evalKeyframeTrack([], 0)).toThrow('empty track');
  });

  it('interpolates linear (default) and step segments', () => {
    expect(evalKeyframeTrack(pair(undefined), 15)).toBe(2.5);
    expect(evalKeyframeTrack(pair('linear'), 30)).toBe(5);
    expect(evalKeyframeTrack(pair('linear'), 7.5)).toBe(1.25);
    expect(evalKeyframeTrack(pair('step'), 59.9)).toBe(0);
    expect(evalKeyframeTrack(pair('step'), 60)).toBe(10);
  });

  it('evaluates CSS-style bezier tangents', () => {
    const linearish = pair('bezier');
    for (const f of [6, 15, 30, 45]) expect(evalKeyframeTrack(linearish, f)).toBeCloseTo(f / 6, 12);
    const easeInOut: KeyframeCurve[] = [{ frame: 0, value: 0, interp: 'bezier', outTangent: [0.42, 0] }, { frame: 60, value: 10, inTangent: [0.58, 1] }];
    expect(evalKeyframeTrack(easeInOut, 30)).toBeCloseTo(5, 12);
    expect(evalKeyframeTrack(easeInOut, 6)).toBeLessThan(1);
    expect(evalKeyframeTrack(easeInOut, 54)).toBeGreaterThan(9);
    const overshoot: KeyframeCurve[] = [{ frame: 0, value: 0, interp: 'bezier', outTangent: [0.3, 1.6] }, { frame: 60, value: 10, inTangent: [0.7, 1.6] }];
    expect(Math.max(...Array.from({ length: 60 }, (_, f) => evalKeyframeTrack(overshoot, f)))).toBeGreaterThan(10);
  });

  it('runs springs on film seconds with under, critical and over damping', () => {
    const under = Array.from({ length: 60 }, (_, f) => evalKeyframeTrack(pair('spring', { stiffness: 400, damping: 10 }), f));
    expect(under[0]).toBe(0);
    expect(Math.max(...under)).toBeGreaterThan(10);
    const critical = Array.from({ length: 60 }, (_, f) => evalKeyframeTrack(pair('spring', { stiffness: 100, damping: 20 }), f));
    const over = Array.from({ length: 60 }, (_, f) => evalKeyframeTrack(pair('spring', { stiffness: 100, damping: 60 }), f));
    for (const curve of [critical, over]) {
      expect(Math.max(...curve)).toBeLessThanOrEqual(10);
      expect(curve.every((v, i) => i === 0 || v >= curve[i - 1])).toBe(true);
    }
    expect(over[30]).toBeLessThan(critical[30]);
    const defaults = evalKeyframeTrack(pair('spring'), 30);
    expect(defaults).toBe(evalKeyframeTrack(pair('spring', { stiffness: 170, damping: 26 }), 30));
    expect(defaults).toBeGreaterThan(9.8);
  });

  it('is bit-stable across calls (golden values)', () => {
    const samples = [
      evalKeyframeTrack(pair('bezier', { outTangent: [0.25, 0.1] }), 17),
      evalKeyframeTrack(pair('spring', { stiffness: 300, damping: 8 }), 11),
      evalKeyframeTrack(pair('spring', { stiffness: 100, damping: 20 }), 11),
      evalKeyframeTrack(pair('spring', { stiffness: 100, damping: 60 }), 11),
    ];
    expect(samples).toEqual([2.1674377452355613, 14.737299524207057, 5.47007386107534, 2.477390227036861]);
    // Critical damping closed form: x(t) = x0 * e^(-w0 t) * (1 + w0 t), w0 = 10, t = 11/60 s.
    expect(samples[2]).toBeCloseTo(10 - 10 * Math.exp(-11 / 6) * (1 + 11 / 6), 12);
  });
});

describe('FilmDoc additive lanes', () => {
  it('keeps the pinned hash and bytes when every extension is omitted', () => {
    const film = minimalFilm();
    expect(hashFilm(film)).toBe(PINNED);
    const explicitUndefined: FilmDoc = {
      ...film,
      lanes: { ...film.lanes, stage: undefined, edit: undefined, sound: { ...film.lanes.sound, hitMarkers: undefined } },
    };
    expect(serializeFilm(explicitUndefined)).toEqual(serializeFilm(film));
    expect(hashFilm(explicitUndefined)).toBe(PINNED);
  });

  it('accepts a film using every extension and round-trips it canonically', () => {
    const film = richFilm();
    expect(err(film)).toEqual([]);
    const bytes = serializeFilm(film);
    expect(deserializeFilm(bytes)).toEqual(film);
    expect(serializeFilm(deserializeFilm(bytes))).toEqual(bytes);
    expect(hashFilm(film)).not.toBe(PINNED);
    expect(hashFilm(film)).toBe(hashFilm(richFilm()));
  });

  it('rejects stage id clashes, dangling references and null cycles', () => {
    const cases: [(film: FilmDoc) => void, string][] = [
      [(f) => { f.lanes.stage!.layers[1].id = 'paper'; }, 'duplicate layer id paper'],
      [(f) => { f.lanes.stage!.nullRigs![1].id = 'root'; }, 'duplicate null rig id root'],
      [(f) => { f.lanes.stage!.signalDrivers![1].id = 'pulse'; }, 'duplicate signal driver id pulse'],
      [(f) => { f.lanes.stage!.nullRigs![0].parentNullId = 'orbit'; }, 'parent cycle'],
      [(f) => { f.lanes.stage!.nullRigs![1].parentNullId = 'ghost'; }, 'unknown parent null ghost'],
      [(f) => { f.lanes.stage!.layers[1].transform.parentNullId = 'ghost'; }, 'layer hero references unknown null ghost'],
      [(f) => { f.lanes.stage!.layers[3].mask = { kind: 'alpha', sourceLayerId: 'ghost' }; }, 'layer smoke references unknown layer ghost'],
      [(f) => { f.lanes.stage!.layers[3].mask = { kind: 'alpha', sourceLayerId: 'smoke' }; }, 'layer smoke cannot reference itself'],
      [(f) => { f.lanes.stage!.layers[0].operators = [{ op: 'AnamorphicFlare', threshold: 1, streakLengthPx: 9, intensity: 1, trackLayerId: 'ghost' }]; }, 'layer paper references unknown layer ghost'],
      [(f) => { f.lanes.stage!.signalDrivers![0].targetLayerId = 'ghost'; }, 'targets unknown layer ghost'],
      [(f) => { f.lanes.stage!.signalDrivers![0].sourceLayerId = 'ghost'; }, 'reads unknown layer ghost'],
      [(f) => { f.lanes.stage!.layers[1].cartridgeId = 'missing_style'; }, 'unknown cartridge missing_style'],
    ];
    for (const [mutate, message] of cases) {
      const film = richFilm();
      mutate(film);
      expect(err(film), message).toEqual([expect.stringContaining(message)]);
    }
  });

  it('rejects out-of-bounds and inverted frame spans on every lane', () => {
    const cases: [(film: FilmDoc) => void, string][] = [
      [(f) => { f.lanes.stage!.layers[3].toFrame = 240; }, 'layer smoke ends outside durationFrames'],
      [(f) => { f.lanes.stage!.layers[3].fromFrame = 121; }, 'layer smoke ends before it starts'],
      [(f) => { f.lanes.stage!.layers[1].peel!.toFrame = 240; }, 'layer hero peel ends outside'],
      [(f) => { (f.lanes.stage!.layers[6] as Extract<StageLayer, { kind: 'cel_overlay' }>).cel.strokes![0].toFrame = 300; }, 'layer ink stroke 0 ends outside'],
      [(f) => { f.lanes.edit!.events![0] = { kind: 'blackout_vacuum', fromFrame: 10, toFrame: 5 }; }, 'edit event 0 (blackout_vacuum) ends before it starts'],
      [(f) => { f.lanes.edit!.events![1] = { kind: 'blackout_punch', fromFrame: 239, durationFrames: 2 }; }, 'edit event 1 (blackout_punch) ends outside'],
      [(f) => { f.lanes.edit!.events![2] = { kind: 'polarity_flip', frame: 240, mode: 'void_black' }; }, 'edit event 2 (polarity_flip) ends outside'],
      [(f) => { f.lanes.edit!.events![3] = { kind: 'ab_contrast_hold', fromFrame: 170, splitFrame: 190, toFrame: 180, rawLayerId: 'street', styledLayerId: 'hero' }; }, 'splitFrame must lie within'],
      [(f) => { f.lanes.edit!.events![3] = { kind: 'ab_contrast_hold', fromFrame: 170, splitFrame: 175, toFrame: 180, rawLayerId: 'ghost', styledLayerId: 'hero' }; }, 'edit event 3 references unknown layer ghost'],
      [(f) => { f.lanes.edit!.captions!.push({ id: 'c1', fromFrame: 0, toFrame: 1, text: 'again' }); }, 'duplicate caption id c1'],
      [(f) => { f.lanes.edit!.captions![0].toFrame = 240; }, 'caption c1 ends outside'],
      [(f) => { f.lanes.edit!.receiptCard = { fromFrame: 9, toFrame: 3 }; }, 'edit receiptCard ends before it starts'],
      [(f) => { f.lanes.sound.hitMarkers![1].durationFrames = 3; }, 'hit marker thunk ends outside'],
      [(f) => { f.lanes.sound.hitMarkers![1].id = 'swap'; }, 'duplicate hit marker id swap'],
      [(f) => { f.lanes.shots[0].peel = { fromFrame: 200, toFrame: 240, direction: 'rig_to_styled' }; }, 'shot hold peel must lie within the shot'],
      [(f) => { f.lanes.shots[0].receiptCard = { fromFrame: 230, toFrame: 220 }; }, 'shot hold receiptCard ends before it starts'],
    ];
    for (const [mutate, message] of cases) {
      const film = richFilm();
      mutate(film);
      expect(err(film), message).toEqual([expect.stringContaining(message)]);
    }
  });

  it('requires a stage lane for ab_contrast_hold layer refs and rejects plate AI pixels inside a film', () => {
    const film = richFilm();
    delete film.lanes.stage;
    expect(err(film)).toEqual([expect.stringContaining('edit event 3 references unknown layer street')]);
    const tainted = richFilm();
    (tainted.lanes.stage!.layers[2] as { plate: { ai_generated_pixels: number } }).plate.ai_generated_pixels = 1;
    expect(err(tainted)).toEqual([expect.stringContaining('ai_generated_pixels')]);
    const badShotSubject = richFilm();
    badShotSubject.lanes.shots[0].subject = { kind: 'vault_cast' };
    expect(err(badShotSubject)).toEqual([expect.stringContaining('requires castRef')]);
  });
});
