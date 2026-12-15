import { decodePng, sha256Hex, VIDEO_FPS, type FilmDoc, type StageLayerSpec } from '@sakugra/contracts';
import { h, toBase64 } from './dom.ts';
import { filmButton, filmField, filmNumber, newFilmId, type FilmEditorView } from './filmDocControls.ts';
import { upsertFilmLayer } from './filmDocEditor.ts';

export interface FilmPreviewMedia {
  photos?: Record<string, string>;
  videos?: Record<string, { inputSha256: string; ai_generated_pixels: 0; frames: Record<string, string> }>;
  cels?: Record<string, string>;
  meshes?: Record<string, string>;
}

const MAX_PNG = 8 * 1024 * 1024;
type MediaSelection = { film: FilmDoc; layerId: string; frame: number };

export function createFilmMediaPicker(
  selection: () => MediaSelection, report: (message: string) => void, preview: () => void,
) {
  let media: FilmPreviewMedia = { photos: {}, videos: {}, cels: Object.create(null), meshes: Object.create(null) };
  const get = (film: FilmDoc): FilmPreviewMedia | undefined => {
    const photos: NonNullable<FilmPreviewMedia['photos']> = {};
    const videos: NonNullable<FilmPreviewMedia['videos']> = {};
    const cels: NonNullable<FilmPreviewMedia['cels']> = Object.create(null);
    for (const layer of film.lanes.stage?.layers ?? []) {
      if (layer.kind === 'photo_plate') {
        const photo = media.photos?.[layer.plate.inputSha256];
        if (photo) photos[layer.id] = photo;
      } else if (layer.kind === 'video_plate') {
        const video = media.videos?.[layer.plate.inputSha256];
        if (video) videos[layer.id] = video;
      } else if (layer.kind === 'cel_overlay') {
        for (const path of layer.cel.framePaths ?? []) {
          if (media.cels && Object.hasOwn(media.cels, path)) cels[path] = media.cels[path];
        }
      }
    }
    const meshes: Record<string, string> = Object.create(null);
    for (const path of meshPaths(film)) {
      if (media.meshes && Object.hasOwn(media.meshes, path)) meshes[path] = media.meshes[path];
    }
    return [photos, videos, cels, meshes].some((group) => Object.keys(group).length) ? { photos, videos, cels, meshes } : undefined;
  };
  function load(film: FilmDoc, saved?: FilmPreviewMedia): void {
    media = { photos: {}, videos: {}, cels: Object.assign(Object.create(null), saved?.cels),
      meshes: Object.assign(Object.create(null), saved?.meshes) };
    for (const layer of film.lanes.stage?.layers ?? []) {
      if (layer.kind === 'photo_plate' && saved?.photos && Object.hasOwn(saved.photos, layer.id)) {
        media.photos![layer.plate.inputSha256] = saved.photos[layer.id];
      }
      if (layer.kind === 'video_plate' && saved?.videos && Object.hasOwn(saved.videos, layer.id)) {
        media.videos![layer.plate.inputSha256] = saved.videos[layer.id];
      }
    }
  }

  function meshPaths(film: FilmDoc): string[] {
    const subjects = [
      ...film.lanes.shots.flatMap((shot) => shot.subject ? [shot.subject] : []),
      ...film.lanes.stage?.layers.flatMap((layer) => layer.kind === 'mesh_cartridge' ? [layer.subject] : []) ?? [],
    ];
    return subjects.flatMap((subject) => subject.kind === 'mesh_import' && subject.meshPath ? [subject.meshPath] : []);
  }

  async function png(file: File) {
    if (file.size > MAX_PNG) throw new Error('Choose a PNG under 8 MiB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const image = decodePng(bytes, 4_194_304);
    return { image, data: toBase64(bytes), sha: sha256Hex(bytes) };
  }

  function fileField(label: string, accept: string, multiple: boolean, apply: (files: File[]) => Promise<void>) {
    const input = h('input', { type: 'file', accept, multiple });
    input.addEventListener('change', async () => {
      try { if (input.files?.length) await apply([...input.files]); }
      catch (error) { report(error instanceof Error ? error.message : String(error)); }
      finally { input.value = ''; }
    });
    return filmField(label, input);
  }

  function controls(view: FilmEditorView): HTMLElement {
    const { film, layerId, frame } = selection();
    const layers = film.lanes.stage?.layers ?? [];
    const layer = layers.find(({ id }) => id === layerId);
    const insert = (entry: StageLayerSpec) => {
      view.update((doc) => upsertFilmLayer(doc, entry));
      view.selectLayer(entry.id);
    };
    const base = (prefix: string) => {
      const entries = selection().film.lanes.stage?.layers ?? [];
      return { id: newFilmId(prefix, entries), zIndex: Math.max(-1, ...entries.map(({ zIndex }) => zIndex)) + 1,
        transform: { position: [0, 0, 0] as [number, number, number] } };
    };
    const panel = h('details', { 'data-film-media': '' }, h('summary', { text: 'Photo, video, cel & mesh media' }));
    panel.append(
      fileField('Add photo plate (PNG)', 'image/png', false, async ([file]) => {
        const { image, data, sha } = await png(file);
        media.photos![sha] = data;
        insert({ ...base('photo'), kind: 'photo_plate',
          plate: { path: file.name, inputSha256: sha, ai_generated_pixels: 0, width: image.width, height: image.height } });
      }),
      fileField('Add video plate from original clip', 'video/*', false, async ([file]) => {
        if (file.size > 128 * 1024 * 1024) throw new Error('Choose an original clip under 128 MiB.');
        const sha = sha256Hex(new Uint8Array(await file.arrayBuffer()));
        insert({ ...base('video'), kind: 'video_plate', plate: { path: file.name, inputSha256: sha, ai_generated_pixels: 0 } });
        report('Video plate added. Attach decoded PNG frames with numeric filenames.');
      }),
    );
    panel.append(fileField('Add or attach cartridge mesh (OBJ or GLB)', '.obj,.glb', false, async ([file]) => {
      if (file.size > MAX_PNG || !/\.(obj|glb)$/i.test(file.name)) throw new Error('Choose an OBJ or GLB under 8 MiB.');
      const data = toBase64(new Uint8Array(await file.arrayBuffer()));
      const path = meshPaths(selection().film).find((entry) => entry.split(/[\\/]/).at(-1) === file.name);
      if (path) {
        media.meshes![path] = data;
        report('Mesh attached.');
        preview();
      } else {
        const meshPath = file.name;
        media.meshes![meshPath] = data;
        insert({ ...base('mesh'), kind: 'mesh_cartridge', subject: { kind: 'mesh_import', meshPath } });
      }
    }));
    if (layer?.kind === 'photo_plate') {
      panel.open = true;
      panel.append(fileField('Attach original photo PNG', 'image/png', false, async ([file]) => {
        const { data, sha } = await png(file);
        if (sha !== layer.plate.inputSha256) throw new Error('Photo SHA-256 differs from the FilmDoc.');
        media.photos![sha] = data;
        report('Photo attached.');
        preview();
      }));
    }
    if (layer?.kind === 'video_plate') {
      panel.open = true;
      const sourceFrame = (layer.plate.startFrame ?? 0) + Math.max(0, Math.floor((frame - (layer.fromFrame ?? 0)) * (layer.plate.fps ?? VIDEO_FPS) / VIDEO_FPS));
      const change = (patch: Partial<typeof layer.plate>) => view.update((doc) => upsertFilmLayer(doc, { ...layer, plate: { ...layer.plate, ...patch } }));
      panel.append(
        filmField('Source fps', filmNumber(layer.plate.fps ?? VIDEO_FPS, 'Source fps', (fps) => change({ fps }), { min: 0.01 })),
        filmField('Source start frame', filmNumber(layer.plate.startFrame ?? 0, 'Source start frame', (startFrame) => change({ startFrame }), { min: 0, step: 1 })),
        fileField(`Attach decoded video PNGs · source frame ${sourceFrame}`, 'image/png', true, async (files) => {
          const frames = { ...media.videos![layer.plate.inputSha256]?.frames };
          for (const [index, file] of files.entries()) {
            const named = file.name.match(/(\d+)\.png$/i);
            const number = named ? Number(named[1]) : files.length === 1 ? sourceFrame : NaN;
            if (!Number.isSafeInteger(number)) throw new Error(`Name each PNG with its source frame number, such as 000012.png (file ${index + 1}).`);
            frames[number] = (await png(file)).data;
          }
          media.videos![layer.plate.inputSha256] = { inputSha256: layer.plate.inputSha256, ai_generated_pixels: 0, frames };
          report('Video frames attached.');
          preview();
        }),
      );
    }
    if (layer?.kind === 'cel_overlay') {
      panel.append(fileField('Attach cel sequence PNGs', 'image/png', true, async (files) => {
        const paths = layer.cel.framePaths;
        const next: Record<string, string> = Object.create(null);
        for (const file of files) {
          const path = paths?.find((entry) => entry.split(/[\\/]/).at(-1) === file.name) ?? file.name;
          next[path] = (await png(file)).data;
        }
        Object.assign(media.cels!, next);
        if (!paths?.length) insert({ ...layer, cel: { mode: 'sequence', fps: layer.cel.fps, framePaths: Object.keys(next).sort() } });
        report('Cel frames attached.');
        preview();
      }));
    }
    if (get(film)) panel.append(filmButton('Detach preview media', () => { load(film); view.repaint(); preview(); }));
    return panel;
  }
  return { controls, get, load };
}
