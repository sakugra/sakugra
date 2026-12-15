/**
 * Stage & Cut Director selection: the edits on actors, props and camera cuts (pure on the
 * `StageSceneDoc`, so it stays schema-valid), their right-click menus and the Selection Inspector card.
 * Visibility and solo are preview-only flags on the workspace, never written into the doc.
 */
import { type AudioAnalysisSpec, type StageSceneDoc } from '@sakugra/contracts';
import { findActiveCameraCut } from '../stage/fxCompositor.ts';
import { showStudioToast, type ContextMenuItem } from './contextMenu.ts';
import { h } from './dom.ts';
import type { StageDirectorWorkspace } from './stageDirector.ts';

export type StageKind = 'actor' | 'prop' | 'cut';
/** Height of the Camera Cuts lane on the timeline canvas. */
export const CUT_H = 34;
type Cut = StageSceneDoc['cameraCuts'][number];
const TRANSITIONS = [
  ['HARD_CUT', 'Hard Cut'],
  ['NEGATIVE_FLASH', 'Negative Flash'],
  ['DATAMOSH_BLEED', 'Datamosh'],
] as const;

const uid = (base: string, taken: Set<string>): string => {
  const b = base.replace(/_\d+$/, '');
  let n = 2;
  while (taken.has(`${b}_${n}`)) n++;
  return `${b}_${n}`;
};
/** Actors and props share the visibility flags, so their ids are unique across both lists. */
const castIds = (doc: StageSceneDoc): Set<string> => new Set([...doc.actors, ...doc.props].map((x) => x.id));
const list = (doc: StageSceneDoc, kind: StageKind): { id: string; name?: string; label?: string }[] => (kind === 'actor' ? doc.actors : kind === 'prop' ? doc.props : doc.cameraCuts);
/** Display name of an actor render mode (the contract enum keeps its legacy id). */
export const modeLabel = (m: string): string => (m === 'SAKUGRA_ACTOR' ? 'Sakugra rig actor' : m.toLowerCase().replace(/_/g, ' '));
export const hasItem =(doc: StageSceneDoc, kind: StageKind, id: string): boolean => list(doc, kind).some((x) => x.id === id);

export function newActor(doc: StageSceneDoc): string {
  const id = uid('actor', castIds(doc));
  doc.actors.push({
    id,
    name: 'New Actor',
    renderMode: 'SAKUGRA_ACTOR',
    character: 'atelier_lead',
    weapon: null,
    scale: 1,
    position: [0, 0, 0.3],
    rotation: [0, 0, 0],
    accentHex: 'd6361f',
    clips: [{ id: 'clip_idle', stateOrClip: 'idle_armed', start: 0, duration: doc.duration, inOffset: 0, speed: 1, loop: true }],
  });
  return id;
}

export function newProp(doc: StageSceneDoc): string {
  const id = uid('prop', castIds(doc));
  doc.props.push({ id, name: 'Save Lantern', kind: 'SAVE_LANTERN', position: [0.6, 0, 0.2], rotation: [0, 0, 0], scale: 1, accentHex: 'd6361f' });
  return id;
}

/** Copy an actor / prop next to the original, or split a cut in half (the second half is the copy). */
export function cloneItem(doc: StageSceneDoc, kind: StageKind, id: string): string | null {
  if (kind === 'cut') {
    const i = doc.cameraCuts.findIndex((c) => c.id === id);
    const c = doc.cameraCuts[i];
    if (!c || c.end - c.start < 0.2) return null;
    const mid = Math.round(((c.start + c.end) / 2) * 1000) / 1000;
    const copy: Cut = { ...c, id: uid(c.id, new Set(doc.cameraCuts.map((x) => x.id))), start: mid, label: `${c.label} copy` };
    doc.cameraCuts.splice(i + 1, 0, copy);
    c.end = mid;
    return copy.id;
  }
  const items = kind === 'actor' ? doc.actors : doc.props;
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const copy = structuredClone(items[i]);
  copy.id = uid(id, castIds(doc));
  copy.name = `${copy.name} copy`;
  copy.position = [copy.position[0] + 0.3, copy.position[1], copy.position[2]];
  (items as (typeof copy)[]).splice(i + 1, 0, copy);
  return copy.id;
}

/** Remove an item; a removed cut's time goes to its neighbour so the cuts still tile 0..duration. Returns its name. */
export function removeItem(doc: StageSceneDoc, kind: StageKind, id: string): string | null {
  if (kind === 'cut') {
    const cuts = doc.cameraCuts;
    const i = cuts.findIndex((c) => c.id === id);
    if (i < 0 || cuts.length <= 1) return null;
    const [gone] = cuts.splice(i, 1);
    if (i > 0) cuts[i - 1].end = gone.end;
    else cuts[0].start = gone.start;
    return gone.label;
  }
  const items: { id: string; name: string }[] = kind === 'actor' ? doc.actors : doc.props;
  const i = items.findIndex((x) => x.id === id);
  return i < 0 ? null : items.splice(i, 1)[0].name;
}

const cap = (k: StageKind): string => (k === 'cut' ? 'Cut' : k === 'actor' ? 'Actor' : 'Prop');

export function duplicateItem(ws: StageDirectorWorkspace, kind: StageKind, id: string): void {
  const made = ws.edit(() => cloneItem(ws.doc, kind, id));
  if (made) ws.select(kind, made);
}

export function deleteItem(ws: StageDirectorWorkspace, kind: StageKind, id: string): void {
  const name = ws.edit(() => removeItem(ws.doc, kind, id));
  if (name === null) return;
  ws.hiddenIds.delete(id);
  if (ws.soloId === id) ws.soloId = null;
  if (ws.selection?.id === id) ws.select(null, '');
  showStudioToast(`Deleted ${cap(kind).toLowerCase()} "${name}"`, { actionLabel: 'Undo', onAction: () => ws.undo() });
}

/** Select the item and put the caret in its name field. */
export function renameItem(ws: StageDirectorWorkspace, kind: StageKind, id: string): void {
  ws.select(kind, id);
  const input = ws.el.querySelector<HTMLInputElement>('[data-stage-selection] [data-stage-name]');
  input?.focus();
  input?.select();
}

const canSplit = (c: Cut, t: number): boolean => t - c.start >= 0.2 && c.end - t >= 0.2;

export function itemMenu(ws: StageDirectorWorkspace, kind: StageKind, id: string): ContextMenuItem[] | null {
  if (!hasItem(ws.doc, kind, id)) return null;
  const K = cap(kind);
  const head: ContextMenuItem[] = [
    { label: `Rename ${K}...`, run: () => renameItem(ws, kind, id) },
    { label: `Duplicate ${K}`, run: () => duplicateItem(ws, kind, id) },
  ];
  if (kind === 'cut') {
    const i = ws.doc.cameraCuts.findIndex((c) => c.id === id);
    const c = ws.doc.cameraCuts[i];
    return [
      ...head,
      { label: 'Split Cut at Playhead', disabled: !canSplit(c, ws.currentTime), run: () => ws.splitAt(i, ws.currentTime, c.cameraId) },
      ...TRANSITIONS.map(([t, name], j): ContextMenuItem => ({ label: `Transition: ${name}`, sep: j === 0, disabled: c.transition === t, run: () => ws.edit(() => (c.transition = t)) })),
      { label: 'Delete Camera Cut', hint: 'Del', sep: true, danger: true, disabled: ws.doc.cameraCuts.length <= 1, run: () => deleteItem(ws, kind, id) },
    ];
  }
  return [
    ...head,
    { label: 'Toggle Visible', sep: true, run: () => ws.toggleVisible(id) },
    { label: ws.soloId === id ? `Unsolo ${K}` : `Solo ${K}`, run: () => ws.solo(id) },
    { label: `Delete ${K}`, hint: 'Del', sep: true, danger: true, run: () => deleteItem(ws, kind, id) },
  ];
}

const field = (label: string, ...controls: (HTMLElement | string)[]): HTMLElement => h('label', { class: 'stg-field' }, h('span', { text: label }), ...controls);

/** The Selection Inspector card for the selected actor, prop or cut. */
export function renderSelection(ws: StageDirectorWorkspace): HTMLElement {
  const sel = ws.selection;
  const doc = ws.doc;
  const card = h('div', { class: 'card stg-sel-card' });
  const item = sel ? list(doc, sel.kind).find((x) => x.id === sel.id) : undefined;
  if (!sel || !item) {
    card.append(h('div', { class: 'card-head', text: 'Selection' }), h('div', { class: 'muted', text: 'Click an actor, prop or camera cut to edit it.' }));
    return card;
  }
  const { kind, id } = sel;
  const named = item as { name: string } & { label: string };
  const nameKey = kind === 'cut' ? 'label' : 'name';
  const nameIn = h('input', { type: 'text', value: kind === 'cut' ? named.label : named.name, maxlength: '60', 'data-stage-name': '' });
  nameIn.addEventListener('change', () => {
    const v = nameIn.value.trim();
    if (v && v !== named[nameKey]) ws.edit(() => (named[nameKey] = v), undefined, false);
  });
  const slider = (key: string, min: number, max: number, step: number, value: number, set: (v: number) => void): HTMLElement => {
    const out = h('span', { class: 'mono', text: value.toFixed(2) });
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), [`data-stage-${key}`]: '' });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      out.textContent = v.toFixed(2);
      ws.edit(() => set(v), `${key}:${id}`, false);
    });
    input.addEventListener('change', () => (ws.undoKey = ''));
    return field(key === 'trigger' ? 'Trigger s' : 'Scale', input, out);
  };
  const btn = (text: string, run: () => void, attrs: Record<string, unknown> = {}): HTMLButtonElement => h('button', { type: 'button', text, onclick: run, ...attrs });
  card.append(h('div', { class: 'card-head' }, h('span', { text: `${cap(kind)} · ${id}` })), field('Name', nameIn));

  if (kind === 'cut') {
    const c = item as Cut;
    const camPick = h('select', { 'data-stage-camera': '' }, ...doc.cameras.map((x) => h('option', { value: x.id, text: x.name, selected: x.id === c.cameraId })));
    camPick.addEventListener('change', () => ws.edit(() => (c.cameraId = camPick.value), undefined, false));
    const trPick = h('select', { 'data-stage-transition': '' }, ...TRANSITIONS.map(([t, name]) => h('option', { value: t, text: name, selected: t === c.transition })));
    trPick.addEventListener('change', () => ws.edit(() => (c.transition = trPick.value as Cut['transition']), undefined, false));
    card.append(
      field('Camera', camPick),
      field('Transition', trPick),
      field('Span', h('span', { class: 'mono', 'data-stage-span': '', text: `${c.start.toFixed(3)}–${c.end.toFixed(3)} s` })),
      h(
        'div',
        { class: 'row' },
        btn('Split at Playhead', () => ws.splitAt(doc.cameraCuts.indexOf(c), ws.currentTime, c.cameraId), { disabled: !canSplit(c, ws.currentTime) }),
        btn('Delete Cut', () => deleteItem(ws, kind, id), { class: 'danger', disabled: doc.cameraCuts.length <= 1 }),
      ),
    );
    return card;
  }

  const thing = item as StageSceneDoc['actors'][number] | StageSceneDoc['props'][number];
  const toggle = (text: string, on: boolean, run: () => void): HTMLButtonElement => btn(text, run, { 'aria-pressed': String(on), class: on ? 'on' : '' });
  const xyz = h(
    'span',
    { class: 'stg-xyz' },
    ...[0, 1, 2].map((axis) => {
      const n = h('input', { type: 'number', step: '0.05', value: String(thing.position[axis]), 'aria-label': 'XYZ'[axis], 'data-stage-pos': String(axis) });
      n.addEventListener('change', () => Number.isFinite(n.valueAsNumber) && ws.edit(() => (thing.position[axis] = n.valueAsNumber), undefined, false));
      return n;
    }),
  );
  const accent = h('input', { type: 'color', value: `#${thing.accentHex}`, 'data-stage-accent': '' });
  accent.addEventListener('input', () => ws.edit(() => (thing.accentHex = accent.value.slice(1).toLowerCase()), `accent:${id}`, false));
  accent.addEventListener('change', () => (ws.undoKey = ''));
  if ('renderMode' in thing) card.append(field('Mode', h('span', { class: 'muted', text: `${modeLabel(thing.renderMode)} · ${thing.character ?? '-'}` })));
  else {
    const p = thing;
    card.append(
      field('Kind', h('span', { class: 'muted', text: p.kind.toLowerCase().replace(/_/g, ' ') })),
      slider('trigger', 0, doc.duration, 0.01, p.triggerTime ?? 0, (v) => (p.triggerTime = v)),
    );
  }
  card.append(
    slider('scale', 0.1, 3, 0.05, thing.scale, (v) => (thing.scale = v)),
    field('Position', xyz),
    field('Accent', accent),
    h(
      'div',
      { class: 'row' },
      toggle('Visible', !ws.hiddenIds.has(id), () => ws.toggleVisible(id)),
      toggle('Solo', ws.soloId === id, () => ws.solo(id)),
      btn('Duplicate', () => duplicateItem(ws, kind, id)),
      btn(`Delete ${cap(kind)}`, () => deleteItem(ws, kind, id), { class: 'danger' }),
    ),
  );
  return card;
}

/** Paint the timeline: Camera Cuts lane (the picked cut outlined in cobalt), waveform + Amen transients, vermilion playhead. */
export function drawStageTimeline(canvas: HTMLCanvasElement, doc: StageSceneDoc, audio: AudioAnalysisSpec, time: number, picked: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: hPx } = canvas;
  // lane 1: camera cuts (0..CUT_H); lane 2: waveform + Amen transients (WAVE_Y..hPx)
  const WAVE_Y = CUT_H + 4;
  ctx.fillStyle = '#141311';
  ctx.fillRect(0, 0, w, hPx);
  ctx.fillStyle = '#0E0D0B';
  ctx.fillRect(0, WAVE_Y, w, hPx - WAVE_Y);

  const dur = Math.max(0.1, doc.duration);
  const active = findActiveCameraCut(doc, time);
  ctx.font = '600 12px Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", sans-serif';
  for (const [i, c] of doc.cameraCuts.entries()) {
    const x0 = Math.round((c.start / dur) * w);
    const x1 = Math.round((c.end / dur) * w);
    const on = c.id === active.id;
    ctx.fillStyle = on ? '#2C1410' : i % 2 === 0 ? '#1B1916' : '#23201B';
    ctx.fillRect(x0 + 1, 4, Math.max(2, x1 - x0 - 2), CUT_H - 6);
    ctx.fillStyle = on ? '#D6361F' : '#2F5CE0';
    ctx.fillRect(x0 + 1, 4, 3, CUT_H - 6);
    if (c.id === picked) {
      ctx.strokeStyle = '#2F5CE0';
      ctx.strokeRect(x0 + 1.5, 4.5, Math.max(2, x1 - x0 - 3), CUT_H - 7);
    }
    ctx.fillStyle = on ? '#F7F3EA' : '#A69E90';
    ctx.fillText(`${c.label} · ${c.transition.replace('_', ' ').toLowerCase()}`, x0 + 9, 22, Math.max(0, x1 - x0 - 14));
  }

  const mid = (WAVE_Y + hPx) / 2;
  const wf = audio.waveform;
  if (wf.length > 0) {
    ctx.strokeStyle = '#6E675C';
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const amp = wf[Math.min(wf.length - 1, Math.floor((x / w) * wf.length))] * (mid - WAVE_Y - 4);
      ctx.moveTo(x + 0.5, mid - amp);
      ctx.lineTo(x + 0.5, mid + amp);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(47, 92, 224, 0.85)';
  ctx.beginPath();
  for (const tr of audio.transients) {
    const x = Math.round((tr.t / dur) * w) + 0.5;
    ctx.moveTo(x, WAVE_Y);
    ctx.lineTo(x, WAVE_Y + 8);
    ctx.moveTo(x, hPx - 8);
    ctx.lineTo(x, hPx);
  }
  ctx.stroke();

  // vermilion playhead with a head marker
  const px = Math.round((time / dur) * w) + 0.5;
  ctx.strokeStyle = ctx.fillStyle = '#D6361F';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px, 0);
  ctx.lineTo(px, hPx);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px - 6, 0);
  ctx.lineTo(px + 6, 0);
  ctx.lineTo(px, 8);
  ctx.fill();
}
