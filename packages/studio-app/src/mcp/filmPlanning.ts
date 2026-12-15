import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS,
  assertValid, type FilmShot, type SketchDocument, type SketchLayerKind, type StageLayerSpec,
} from '@sakugra/contracts';
import { stabilizeSketchStroke } from '@sakugra/pixel-renderer';
import { planCreativeIdea } from '../coDirector.ts';
import { groundedArchetypeLabel, isGroundedArchetype } from '../director/narrativeStageProofs.ts';
import { styleCartridgeIdForCode } from '../film/filmTimeline.ts';
import type { HumanSession } from '../humanSessionStore.ts';

export const FILM_ASPECTS = ['16:9', '9:16', '1:1'] as const;
import { type FilmVaultSubject } from '../film/filmVaultSources.ts';
export { FILM_VAULT_SUBJECTS } from '../film/filmVaultSources.ts';
export const DEFAULT_FILM_SUBJECT = 'founder_bust';
export const MAX_FILM_FRAMES = VIDEO_FPS * 120;
export const CEL_CANVAS = 128;

type VaultSubject = FilmVaultSubject;

export interface FilmShotBrief {
  label?: string;
  durationFrames?: number;
  style?: string;
  cartridgeId?: string;
  subject?: VaultSubject;
  transition?: FilmShot['transition'];
  camera?: FilmShot['camera'];
  perspectiveCamera?: FilmShot['perspectiveCamera'];
  caption?: string;
  peel?: boolean;
}

export interface FilmBrief {
  brief: string;
  title?: string;
  aspect?: FilmDoc['header']['aspect'];
  shotlist?: readonly FilmShotBrief[];
  closingReceipt?: boolean;
}

export function filmSlug(value: string, fallback = 'film'): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+/, '').slice(0, 64) || fallback;
}

function defaultCamera(id: string): FilmShot['camera'] {
  return { id, name: 'Atelier Camera', position: [0, 0, 4], target: [0, 0, 0], fov: 40, rollDeg: 0, handheldShake: 0 };
}

function makeFilmShot(shot: FilmShotBrief, i: number, fromFrame: number, style: string, prompt: string): FilmShot {
  const id = `shot_${i + 1}`;
  const styleName = shot.style ?? shot.cartridgeId ?? style;
  const cartridgeId = styleCartridgeIdForCode(styleName);
  if (!cartridgeId) throw new Error(`Unknown style "${styleName}" on shot ${i + 1}`);
  const toFrame = fromFrame + (shot.durationFrames ?? 60) - 1;
  const camera = shot.camera ?? defaultCamera(id);
  const perspectiveCamera: NonNullable<FilmShot['perspectiveCamera']> = {
    position: [...camera.position],
    target: [...camera.target],
    fovDeg: camera.fov,
    rollDeg: camera.rollDeg,
    near: 0.05,
    far: 100,
    ...(toFrame > fromFrame ? {
      tracks: {
        'position.x': [
          { frame: fromFrame, value: camera.position[0] - 0.35, interp: 'bezier' },
          { frame: toFrame, value: camera.position[0] + 0.35 },
        ],
        fovDeg: [{ frame: fromFrame, value: camera.fov }, { frame: toFrame, value: camera.fov * 0.9 }],
      },
    } : {}),
  };
  return {
    id, fromFrame, toFrame, camera, cartridgeId, transition: shot.transition ?? 'HARD_CUT',
    label: shot.label,
    perspectiveCamera: shot.perspectiveCamera ?? (shot.camera ? undefined : perspectiveCamera),
    subject: { kind: 'vault_cast', castRef: shot.subject ?? DEFAULT_FILM_SUBJECT, prompt },
    ...(shot.peel ? {
      peel: { fromFrame: toFrame - Math.floor((toFrame - fromFrame) / 2), toFrame, direction: 'styled_to_rig', wipeAxis: 'x' },
    } : {}),
  };
}

function receiptSpan(shot: FilmShot) {
  return {
    fromFrame: Math.max(shot.fromFrame, shot.toFrame - 23), toFrame: shot.toFrame,
    showHash: true, showZeroAiBadge: true,
  };
}

export function buildFilmPlan(input: FilmBrief): FilmDoc {
  const brief = input.brief.trim();
  if (!brief) throw new Error('brief (non-empty string) is required');
  const title = input.title?.trim() || brief.slice(0, 80);
  const plan = planCreativeIdea(brief, { intent: 'motion_60fps' });
  const hero = plan.cartridge.id;
  const alternate = plan.alternatives.find((cartridge) => cartridge.id !== hero)?.id
    ?? (hero === 'dore_engraving' ? 'maritime_1bit_stipple' : 'dore_engraving');
  const shotlist = input.shotlist ?? [
    { style: hero, label: 'Opening', caption: title },
    { style: alternate, label: 'Process', peel: true },
  ];
  const shots: FilmShot[] = [];
  const captions: NonNullable<NonNullable<FilmDoc['lanes']['edit']>['captions']> = [];
  let fromFrame = 0;
  for (const [i, spec] of shotlist.entries()) {
    const shot = makeFilmShot(spec, i, fromFrame, i % 2 ? alternate : hero, brief);
    const caption = spec.caption?.trim();
    if (caption) captions.push({ id: `caption_${i + 1}`, fromFrame, toFrame: shot.toFrame, text: caption, position: 'bottom' });
    shots.push(shot);
    fromFrame = shot.toFrame + 1;
  }
  const last = shots.at(-1);
  if (!last) throw new Error('shotlist must contain at least one shot');
  if (input.closingReceipt !== false) {
    // Make room for the entire last cut, including its peel, before the closing receipt.
    const card = makeFilmShot({ durationFrames: 24, label: 'Closing receipt' }, shots.length, fromFrame, last.cartridgeId, brief);
    card.receiptCard = receiptSpan(card);
    shots.push(card);
    fromFrame = card.toFrame + 1;
  }
  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: filmSlug(title), title, aspect: input.aspect ?? '16:9', fps: VIDEO_FPS, durationFrames: fromFrame },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [...new Set(shots.flatMap((shot) => shot.subject?.castRef ?? []))], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
      ...(captions.length ? { edit: { events: [], captions } } : {}),
    },
  };
  assertRenderableDuration(film);
  assertValid(FilmDoc, film);
  return film;
}

export function assertRenderableDuration(film: FilmDoc): void {
  if (film.header.durationFrames > MAX_FILM_FRAMES) throw new Error(`Timeline exceeds ${MAX_FILM_FRAMES} frames (120 seconds)`);
}

const sketchColors: Readonly<Record<SketchLayerKind, string>> = {
  silhouette: '141311', crease: '1E3F73', gesture_bone: '1E3F73', redline_fix: 'D6361F',
};

function sketchLayers(doc: SketchDocument, durationFrames: number): StageLayerSpec[] {
  return (Object.keys(sketchColors) as SketchLayerKind[]).flatMap((kind): StageLayerSpec[] => {
    const strokes = doc.strokes.filter((stroke) => stroke.layer === kind)
      .flatMap((stroke) => stabilizeSketchStroke(stroke, doc.craftAssist, doc.symmetryX)).map((stroke) => {
      const points = stroke.points.map(({ x, y }): [number, number] => [x * CEL_CANVAS, y * CEL_CANVAS]);
      if (stroke.closed) points.push(points[0]);
      return {
        points, fromFrame: 0, toFrame: durationFrames - 1, colorHex: sketchColors[kind],
        widthPx: stroke.widthPx * CEL_CANVAS / Math.max(doc.width, doc.height),
      };
    });
    return strokes.length ? [{
      id: `human_sketch_${kind}`, zIndex: 1, kind: 'cel_overlay', transform: { position: [0, 0, 0] },
      cel: { fps: 12, mode: 'strokes', strokes },
    }] : [];
  });
}

function makeSessionFilm(session: HumanSession, cartridgeId: string): FilmDoc {
  const aspect = FILM_ASPECTS.find((value) => value === session.aspect) ?? '16:9';
  const subject = session.subject === 'astrolabe'
    ? 'penrose_totem'
    : session.subject === 'architectural_horizon'
      ? 'dreamscape_courtyard'
      : DEFAULT_FILM_SUBJECT;
  const label = isGroundedArchetype(session.subject) ? groundedArchetypeLabel(session.subject) : undefined;
  return buildFilmPlan({
    brief: session.idea || 'Atelier sketch',
    aspect,
    shotlist: [{ cartridgeId, durationFrames: 240, subject, ...(label ? { label } : {}) }],
    closingReceipt: false,
  });
}

/** Commit a validated edit to the session's film while preserving unrelated shots and lanes. */
export function editSessionFilm(
  session: HumanSession,
  edit: { cartridgeId?: string; shotId?: string; sketch?: SketchDocument | null; zoom?: number; pace?: number; approved?: boolean; grade?: boolean },
): FilmDoc {
  const film = session.filmDoc ?? makeSessionFilm(session, edit.cartridgeId ?? 'dore_engraving');
  const target = edit.shotId ?? film.lanes.shots[0].id;
  if (!film.lanes.shots.some((shot) => shot.id === target)) throw new Error(`Unknown film shot "${target}"`);
  const shots = film.lanes.shots.map((shot) => {
    const next = { ...shot };
    if (shot.id !== target) return next;
    if (edit.cartridgeId) next.cartridgeId = edit.cartridgeId;
    if (edit.zoom !== undefined || edit.pace !== undefined) {
      const camera = next.perspectiveCamera ?? {
        position: [...shot.camera.position], target: [...shot.camera.target],
        fovDeg: shot.camera.fov, near: 0.05, far: 100,
      };
      const fov = (base: number) => Math.max(6, Math.min(120, base / (edit.zoom ?? 1)));
      const tracks = { ...camera.tracks };
      if (edit.zoom !== undefined && tracks.fovDeg) tracks.fovDeg = tracks.fovDeg.map((key) => ({ ...key, value: fov(key.value) }));
      if (edit.pace !== undefined) {
        for (const param of ['position.x', 'position.y', 'position.z'] as const) {
          const keys = tracks[param];
          if (keys?.length) tracks[param] = keys.map((key) => ({ ...key, value: keys[0].value + (key.value - keys[0].value) * edit.pace! }));
        }
      }
      next.perspectiveCamera = { ...camera, fovDeg: fov(camera.fovDeg), tracks };
    }
    return next;
  });
  const last = shots[shots.length - 1];
  if (edit.approved && !last.receiptCard && !last.peel && last.toFrame - last.fromFrame >= 24) last.receiptCard = receiptSpan(last);
  let stage = film.lanes.stage;
  if (edit.sketch) {
    const layers = stage?.layers.filter((layer) => !layer.id.startsWith('human_sketch_')) ?? [];
    stage = { ...stage, layers: [...layers, ...sketchLayers(edit.sketch, film.header.durationFrames)] };
  }
  let comp = film.lanes.comp;
  if (edit.grade) {
    const { grit, detail, environmentMode } = session.store.get();
    const grade = new URLSearchParams({
      grit: String(grit), detail: String(detail), environment: environmentMode, warmFlare: session.warmFlare ? '1' : '0',
    });
    comp = { ...comp, grade: `sakugra:atelier-grade?${grade}` };
  }
  const next = { ...film, lanes: { ...film.lanes, comp, shots, ...(stage ? { stage } : {}) } };
  assertValid(FilmDoc, next);
  session.filmDoc = next;
  return next;
}
