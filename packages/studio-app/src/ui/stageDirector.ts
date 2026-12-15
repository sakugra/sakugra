/**
 * Workspace 5 — Stage & Cut Director (`stageDirector.ts`).
 *
 * 2-column + bottom-timeline layout (`>= 65%` central stage monitor + right 268px Outliner/Inspector/FX pane).
 */
import { decodePng, type AudioAnalysisSpec, type StageSceneDoc } from '@sakugra/contracts';
import type { BinAsset } from './assetBin.ts';
import { bindContextMenu, type ContextMenuItem } from './contextMenu.ts';
import { h } from './dom.ts';
import { FILM_DOC_EDITOR_CSS } from './filmDocStyle.ts';
import { telemetry } from './parts.ts';
import { CUT_H, deleteItem, drawStageTimeline, hasItem, itemMenu, modeLabel, newActor, newProp, renderSelection, type StageKind } from './stageInspector.ts';
import { Studio } from './studio.ts';
import {
  FX_DEFINITIONS,
  StageFrameRenderer,
  evaluateFxRackAt,
  findActiveCameraCut,
  snapTimeToTransients,
  type FxParamKey,
} from '../stage/fxCompositor.ts';
import { compileMemoryStage } from '../stage/memoryExport.ts';
import { createStarterStageBundle } from '../stage/starterScene.ts';
import { verifyStageScene, type StageGateReport } from '../stage/stageGate.ts';

const FX_GROUPS: [string, readonly FxParamKey[]][] = [
  ['Texture', ['xeroxAmount', 'asciiMix', 'quadtreeMix']],
  ['Time & Motion', ['datamoshSmear', 'sliceTear', 'splitWipe']],
  ['Light & Flash', ['negFlash', 'selectiveGlow', 'scanZScatter']],
];
const MAX_UNDO = 40;

const decodeB64 = (b64: string): Uint8Array => {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const glbBadge = (w = 48, hgt = 64): Uint8Array => {
  const out = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, edge = x <= 1 || y <= 1 || x >= w - 2 || y >= hgt - 2, core = Math.hypot(x - w * 0.5, y - hgt * 0.42) < 10;
    const diag = Math.abs(x - (y * w) / hgt) < 1.5 || Math.abs(x - (w - 1 - (y * w) / hgt)) < 1.5;
    out[o] = edge ? 214 : core ? 247 : diag ? 47 : 24;
    out[o + 1] = edge ? 54 : core ? 243 : diag ? 92 : 22;
    out[o + 2] = edge ? 31 : core ? 234 : diag ? 224 : 19;
    out[o + 3] = 255;
  }
  return out;
};

export class StageDirectorWorkspace {
  readonly id = 'stage';
  readonly title = 'Stage & Cut Director';
  readonly el: HTMLElement;

  doc: StageSceneDoc;
  audio: AudioAnalysisSpec;
  currentTime = 0;
  playing = false;
  snapTransients = true;
  engineMode: 'pixel_cpu' | 'cinema_vulkan' = 'pixel_cpu';
  lastGateReport: StageGateReport | null = null;
  lastMemorySpec: ReturnType<typeof compileMemoryStage> | null = null;
  selection: { kind: StageKind; id: string } | null = null;
  /** Preview-only flags: the doc (and every export of it) keeps every actor and prop. */
  readonly hiddenIds = new Set<string>();
  soloId: string | null = null;
  /** Edits with the same key (one slider drag) share one undo step. */
  undoKey = '';

  private readonly app: Studio;
  private readonly renderer = new StageFrameRenderer({ width: 320, height: 180, fps: 60 });
  private readonly previewCanvas: HTMLCanvasElement;
  private readonly timelineCanvas: HTMLCanvasElement;
  private readonly outlinerHost: HTMLElement;
  private readonly fxHost: HTMLElement;
  private readonly selectionHost = h('div', { class: 'stg-sel', 'data-stage-selection': '' });
  private readonly telemetryOut = h('div', { class: 'mono', 'data-stage-telemetry': '' });
  private readonly statusLine: HTMLElement;
  private readonly timeReadout: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly bypassBtn: HTMLButtonElement;
  private readonly titleEl: HTMLElement;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private rafId = 0;
  private lastWallMs = 0;
  private visible = false;

  constructor(app: Studio) {
    this.app = app;
    const starter = createStarterStageBundle({ durationSec: 6.4 });
    this.doc = starter.doc;
    this.audio = starter.audio;

    this.previewCanvas = h('canvas', { width: 320, height: 180, class: 'stg-canvas', 'data-stage-canvas': '' });

    this.timelineCanvas = h('canvas', { width: 1200, height: 112, class: 'stg-tl-canvas', 'data-stage-timeline': '' });
    this.timelineCanvas.addEventListener('pointerdown', (ev) => {
      const rect = this.timelineCanvas.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const cut = this.cutAt(ev);
      this.setTime(snapTimeToTransients(u * this.doc.duration, this.audio, this.snapTransients));
      if (cut) {
        this.selection = { kind: 'cut', id: cut.id };
        this.paintSelection();
      }
    });

    this.timeReadout = h('span', { class: 'mono tp-time', 'data-stage-time': '', text: `0.000s / ${this.doc.duration.toFixed(3)}s` });
    this.statusLine = h('div', { class: 'muted', 'data-stage-status': '', text: 'Stage ready — Sakugra 60fps deterministic causal rack' });
    this.outlinerHost = h('div', { class: 'stg-outliner-list', 'data-stage-outliner': '' });
    this.fxHost = h('div', { class: 'stg-fx-list', 'data-stage-fx': '' });
    this.previewCanvas.addEventListener('dragover', (ev) => ev.preventDefault());
    this.previewCanvas.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const raw = (ev as DragEvent).dataTransfer?.getData('application/x-sakugra-asset');
      if (!raw) return;
      const list = this.app.bin?.items() ?? [];
      let asset = list.find((a) => a.id === raw) ?? null;
      if (!asset && raw.startsWith('{')) try { const p = JSON.parse(raw) as BinAsset; asset = list.find((a) => a.id === p.id) ?? (p.name ? p : null); } catch { asset = null; }
      if (asset) void this.addBinAsset(asset);
    });

    const playBtn = h('button', {
      class: 'transport-play',
      'data-stage-play': '',
      title: 'Play / Pause',
      text: '▶ Play',
      onclick: () => {
        this.playing = !this.playing;
        playBtn.textContent = this.playing ? '⏸ Pause' : '▶ Play';
        playBtn.classList.toggle('on', this.playing);
        if (this.playing) {
          this.lastWallMs = performance.now();
          this.tickLoop();
        }
      },
    });
    this.playBtn = playBtn;
    const cutEdges = (): number[] => [...new Set(this.doc.cameraCuts.flatMap((c) => [c.start, c.end]))].sort((a, b) => a - b);
    const jump = (label: string, title: string, attr: string, fn: () => number): HTMLButtonElement =>
      h('button', { class: 'tp-step', 'data-stage-step': attr, title, text: label, onclick: () => this.setTime(fn()) });
    const transport = h(
      'div',
      { class: 'transport stg-transport' },
      jump('|◄', 'Start', 'start', () => 0),
      jump('◄', 'Previous cut', 'prev', () => [...cutEdges()].reverse().find((t) => t < this.currentTime - 1e-3) ?? 0),
      playBtn,
      jump('►', 'Next cut', 'next', () => cutEdges().find((t) => t > this.currentTime + 1e-3) ?? this.doc.duration),
      jump('►|', 'End', 'end', () => this.doc.duration),
      this.timeReadout,
    );

    const tb = (attr: string, text: string, onclick: () => void) => h('button', { [attr]: '', text, onclick });
    const bypassBtn = tb('data-stage-bypass', 'FX: ON', () => {
      this.doc.fxRack.bypassRaw = !this.doc.fxRack.bypassRaw;
      bypassBtn.textContent = this.doc.fxRack.bypassRaw ? 'FX: BYPASS' : 'FX: ON';
      this.renderCurrent();
    });
    this.bypassBtn = bypassBtn;
    const snapBtn = tb('data-stage-snap', 'Snap Transients: ON', () => {
      this.snapTransients = !this.snapTransients;
      snapBtn.textContent = this.snapTransients ? 'Snap Transients: ON' : 'Snap Transients: OFF';
    });
    const gateBtn = tb('data-stage-gate', 'Verify Gate 9', () => {
      const rep = this.runStageGate();
      this.statusLine.className = rep.pass ? 'ok' : 'bad';
      this.statusLine.textContent = rep.pass ? `Gate 9 PASS — scrub_mismatches=${rep.metrics.scrub_mismatches}, beat_offset=${rep.metrics.beat_sync_mean_offset_ms}ms` : `Gate 9 FAIL — ${rep.failures.join('; ')}`;
    });
    const memBtn = tb('data-stage-memory', 'Export Godot MemoryStage', () => void this.exportMemoryStage());
    const engineBtn = tb('data-stage-engine', 'Engine: Pixel Stage (CPU)', () => {
      this.engineMode = this.engineMode === 'pixel_cpu' ? 'cinema_vulkan' : 'pixel_cpu';
      engineBtn.textContent = this.engineMode === 'cinema_vulkan' ? 'Engine: Cinema 3D (Vulkan)' : 'Engine: Pixel Stage (CPU)';
      this.statusLine.className = 'muted';
      this.statusLine.textContent = this.engineMode === 'cinema_vulkan' ? 'Cinema 3D (Vulkan Forward+ 3-Pass + -14 LUFS CC0 Foley) armed for 60fps MP4 render' : 'Pixel Stage (CPU causal 12-frame feedback rack) active';
    });
    const mp4Btn = tb('data-stage-mp4', 'Render 60fps MP4', () => void this.exportMp4());
    const filmBtn = tb('data-stage-film', 'Film workbench', () => void showFilm());
    const toolbar = h('div', { class: 'stg-tools' }, engineBtn, bypassBtn, snapBtn, gateBtn, memBtn, mp4Btn, filmBtn);
    const add = (attr: string, text: string, title: string, fn: () => void, cls = 'stg-add'): HTMLButtonElement =>
      h('button', { class: cls, [attr]: '', title, text, onclick: fn });
    const addSelect = (kind: StageKind, make: (doc: StageSceneDoc) => string) => () => this.select(kind, this.edit(() => make(this.doc)));

    const outlinerSection = h(
      'div',
      { class: 'stg-outliner-wrap' },
      h(
        'div',
        { class: 'stg-adds' },
        add('data-stage-add-actor', '+ Add Actor', 'Add an actor at the stage centre', addSelect('actor', newActor)),
        add('data-stage-add-prop', '+ Add Prop', 'Add a prop', addSelect('prop', newProp)),
        add('data-stage-add-cut', '+ Add Cut', 'Split the cut under the playhead (or the longest cut)', () => this.addCut()),
        add('data-stage-add-bin', '+ Add from Asset Bin', 'Drop the selected Asset Bin item onto Stage', () => this.addSelectedFromBin(), 'stg-add primary'),
      ),
      this.outlinerHost,
    );
    bindContextMenu(this.outlinerHost, (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-stage-actor],[data-stage-prop],[data-stage-cut]');
      if (!el) return null;
      const d = el.dataset;
      return d.stageActor !== undefined ? itemMenu(this, 'actor', d.stageActor) : d.stageProp !== undefined ? itemMenu(this, 'prop', d.stageProp) : itemMenu(this, 'cut', d.stageCut ?? '');
    });
    this.titleEl = h('span', { class: 'stg-title', text: this.doc.title });
    const screen = h('div', { class: 'stg-screen' }, this.previewCanvas);
    const cutMenu = (): ContextMenuItem[] => {
      const t = this.currentTime;
      return [
        { label: '▶ Play / Pause', run: () => playBtn.click() },
        { label: '✂ Split Cut at Playhead', sep: true, disabled: !this.doc.cameraCuts.some((c) => t - c.start >= 0.2 && c.end - t >= 0.2), run: () => this.splitCut() },
        { label: '+ Add Camera Cut', run: () => this.addCut() },
        { label: '↯ Cycle Cut Transition (hard / negflash / datamosh)', run: () => this.cycleTransition() },
        { label: '✕ Delete Last Cut', sep: true, disabled: this.doc.cameraCuts.length <= 1, run: () => this.deleteLastCut() },
      ];
    };
    bindContextMenu(screen, cutMenu);
    bindContextMenu(this.timelineCanvas, (e) => {
      const cut = this.cutAt(e);
      return cut ? itemMenu(this, 'cut', cut.id) : cutMenu();
    });
    const monitor = h(
      'section',
      { class: 'stg-pane stg-monitor' },
      h('div', { class: 'pane-head' }, this.titleEl, h('span', { class: 'pill mono', text: '320×180 · 60 fps' })),
      screen,
      transport,
      toolbar,
      this.statusLine,
    );
    const inspector = h(
      'aside',
      { class: 'stg-pane stg-inspector' },
      h('div', { class: 'pane-head' }, h('span', { text: 'Outliner, Selection & FX' })),
      outlinerSection,
      this.selectionHost,
      this.fxHost,
      telemetry('Details / Telemetry', this.telemetryOut),
    );

    const lanes = h(
      'div',
      { class: 'stg-lanes' },
      h('div', { class: 'stg-lane-head' }, h('span', { class: 'lane-cut', text: 'Camera Cuts' }), h('span', { class: 'lane-wave', text: 'Waveform & Beats' })),
      this.timelineCanvas,
    );
    const timeline = h(
      'section',
      { class: 'stg-pane stg-timeline' },
      h('div', { class: 'pane-head' }, h('span', { text: 'Timeline' }), h('span', { class: 'muted', text: `${this.doc.bpm} BPM · ${this.audio.transients.length} transients · click to scrub` })),
      lanes,
    );

    const filmHost = h('div', { class: 'film-doc-host', hidden: true });
    const closeFilm = tb('data-stage-close-film', 'Back to Stage & Cuts', () => {
      filmHost.hidden = true;
      for (const pane of [monitor, inspector, timeline]) pane.hidden = false;
      filmBtn.focus();
    });
    let filmPanel: HTMLElement | undefined;
    const showFilm = async () => {
      for (const pane of [monitor, inspector, timeline]) pane.hidden = true;
      filmHost.hidden = false;
      if (!filmPanel) {
        try {
          if (!app.api.session) await app.api.connect();
          const { createFilmDocEditorPanel } = await import('./filmDocEditor.ts');
          filmPanel ??= createFilmDocEditorPanel({ token: async () => app.api.session?.token ?? ((await app.api.connect()) ? app.api.session?.token : undefined) });
          filmHost.replaceChildren(h('style', { text: FILM_DOC_EDITOR_CSS }), closeFilm, filmPanel);
        } catch (error) {
          filmHost.append(h('p', { role: 'status', text: String(error) }));
        }
      }
      if (!filmHost.hidden) closeFilm.focus();
    };
    filmHost.append(closeFilm);
    this.el = h(
      'div',
      { class: 'workspace ws-stage', 'data-workspace': this.id, style: 'grid-template-columns: minmax(0, 1fr) 268px; grid-template-rows: minmax(0, 1fr) auto' },
      monitor,
      inspector,
      timeline,
      filmHost,
    );
    document.addEventListener('keydown', (e) => this.onKey(e));
    this.paintSelection();
    this.rebuildFxRack();
  }

  show(): void {
    this.visible = true;
    this.renderCurrent();
  }

  hide(): void {
    this.visible = false;
    this.playing = false;
    this.playBtn.textContent = '▶ Play';
    this.playBtn.classList.remove('on');
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /** A new scene (MCP `stage_apply`): fresh selection, flags and undo history. */
  setScene(doc: StageSceneDoc, audio?: AudioAnalysisSpec): void {
    this.doc = doc;
    if (audio) this.audio = audio;
    this.selection = null;
    this.hiddenIds.clear();
    this.soloId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.currentTime = Math.min(this.currentTime, doc.duration);
    this.titleEl.textContent = doc.title;
    this.rebuildFxRack();
    this.docChanged();
  }

  setTime(t: number): void {
    this.currentTime = Math.max(0, Math.min(this.doc.duration, t));
    this.timeReadout.textContent = `${this.currentTime.toFixed(3)}s / ${this.doc.duration.toFixed(3)}s`;
    if (this.visible) this.renderCurrent();
  }

  /** Select an actor, prop or cut (null: none); a cut also moves the playhead into it. */
  select(kind: StageKind | null, id: string): void {
    this.selection = kind ? { kind, id } : null;
    const cut = kind === 'cut' ? this.doc.cameraCuts.find((c) => c.id === id) : undefined;
    if (cut) this.setTime(cut.start + 0.02);
    this.paintSelection();
  }

  /** One undo step around `fn` (none when the doc did not change), then refresh. `inspector: false` keeps a control under the pointer alive. */
  edit<T>(fn: () => T, key?: string, inspector = true): T {
    const snap = key && key === this.undoKey ? null : JSON.stringify(this.doc);
    this.undoKey = key ?? '';
    const out = fn();
    if (snap !== null && snap !== JSON.stringify(this.doc)) {
      this.undoStack.push(snap);
      if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
      this.redoStack = [];
    }
    this.docChanged(inspector);
    return out;
  }

  undo(): boolean {
    return this.swap(this.undoStack, this.redoStack);
  }

  redo(): boolean {
    return this.swap(this.redoStack, this.undoStack);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  toggleVisible(id: string): void {
    if (!this.hiddenIds.delete(id)) this.hiddenIds.add(id);
    this.docChanged();
  }

  solo(id: string): void {
    this.soloId = this.soloId === id ? null : id;
    this.docChanged();
  }

  /** Split the camera cut under the playhead in two; the new half cuts to the next camera. Off a cut, the longest cut splits at its middle. */
  addCut(): void {
    const t = this.currentTime;
    const cuts = this.doc.cameraCuts;
    let i = cuts.findIndex((c) => t > c.start + 0.1 && t < c.end - 0.1);
    let at = t;
    if (i < 0) {
      i = cuts.reduce((best, c, j) => (c.end - c.start > cuts[best].end - cuts[best].start ? j : best), 0);
      at = Math.round(((cuts[i].start + cuts[i].end) / 2) * 1000) / 1000;
    }
    const cams = this.doc.cameras.map((x) => x.id);
    const cam = cuts[i].cameraId;
    this.splitAt(i, at, cams[(cams.indexOf(cam) + 1) % cams.length] ?? cam);
  }

  /** Split the cut under the playhead into [start..t] and [t..end] on the same camera; both halves must be >= 0.2 s. */
  splitCut(): boolean {
    const t = this.currentTime;
    const i = this.doc.cameraCuts.findIndex((c) => t - c.start >= 0.2 && c.end - t >= 0.2);
    if (i >= 0) this.splitAt(i, t, this.doc.cameraCuts[i].cameraId);
    return i >= 0;
  }

  /** Split cut `i` at `t`; the second half (on `cameraId`) gets a fresh id, which is returned. */
  splitAt(i: number, t: number, cameraId: string): string {
    const c = this.doc.cameraCuts[i];
    const ids = new Set(this.doc.cameraCuts.map((x) => x.id));
    let n = this.doc.cameraCuts.length + 1;
    while (ids.has(`cut_${n}`)) n++;
    this.edit(() => {
      this.doc.cameraCuts.splice(i + 1, 0, { ...c, id: `cut_${n}`, start: t, cameraId, transition: 'HARD_CUT', label: `Cut ${n}` });
      c.end = t;
    });
    return `cut_${n}`;
  }

  /** hard -> negflash -> datamosh on the cut under the playhead. */
  cycleTransition(): void {
    const c = findActiveCameraCut(this.doc, this.currentTime);
    const order = ['HARD_CUT', 'NEGATIVE_FLASH', 'DATAMOSH_BLEED'] as const;
    this.edit(() => (c.transition = order[(order.indexOf(c.transition) + 1) % order.length]));
  }

  /** Drop the last cut; the one before it runs to the end. Never below one cut. */
  deleteLastCut(): void {
    const cuts = this.doc.cameraCuts;
    if (cuts.length > 1) this.edit(() => (cuts[cuts.length - 2].end = cuts.pop()!.end));
  }

  private swap(from: string[], to: string[]): boolean {
    const snap = from.pop();
    if (snap === undefined) return false;
    to.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(snap) as StageSceneDoc;
    this.undoKey = '';
    this.rebuildFxRack();
    this.docChanged();
    return true;
  }

  private docChanged(inspector = true): void {
    this.renderer.clearCache();
    if (this.selection && !hasItem(this.doc, this.selection.kind, this.selection.id)) this.selection = null;
    this.bypassBtn.textContent = this.doc.fxRack.bypassRaw ? 'FX: BYPASS' : 'FX: ON';
    this.rebuildOutliner();
    if (inspector) this.selectionHost.replaceChildren(renderSelection(this));
    this.renderCurrent();
  }

  private paintSelection(): void {
    this.rebuildOutliner();
    this.selectionHost.replaceChildren(renderSelection(this));
  }

  /** The cut under a pointer event on the Camera Cuts lane of the timeline. */
  private cutAt(e: MouseEvent): StageSceneDoc['cameraCuts'][number] | undefined {
    const r = this.timelineCanvas.getBoundingClientRect();
    const y = ((e.clientY - r.top) / Math.max(1, r.height)) * this.timelineCanvas.height;
    const t = ((e.clientX - r.left) / Math.max(1, r.width)) * this.doc.duration;
    return y <= CUT_H ? this.doc.cameraCuts.find((c) => t >= c.start && t < c.end) : undefined;
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.el.classList.contains('active') || e.altKey || (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]'))) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) this.undo();
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) this.redo();
    else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && this.selection) deleteItem(this, this.selection.kind, this.selection.id);
    else return;
    e.preventDefault();
  }

  private addSelectedFromBin(): void {
    const list = this.app.bin?.items() ?? [];
    const picked = this.app.bin?.selected() ?? [...list].reverse().find((a) => a.kind === 'sprite' || a.kind === 'glb' || a.kind === 'head_part') ?? list[list.length - 1] ?? null;
    if (!picked) {
      this.statusLine.className = 'na';
      this.statusLine.textContent = 'Asset Bin is empty — drop a .png or .glb into the left Asset Bin first.';
      return;
    }
    void this.addBinAsset(picked);
  }

  async addBinAsset(asset: BinAsset): Promise<string | null> {
    const taken = new Set([...this.doc.actors, ...this.doc.props].map((x) => x.id));
    let n = 1;
    while (taken.has(`bin_actor_${n}`)) n++;
    const id = `bin_actor_${n}`;
    const safeId = asset.name.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'bin_asset';
    this.edit(() => {
      this.doc.actors.push({ id, name: asset.name.trim() || 'Bin Asset', renderMode: 'RAW_VIDEO_CARD', character: safeId, weapon: null, scale: 1, position: [0, 0, 0.1], rotation: [0, 0, 0], accentHex: 'd6361f', clips: [{ id: 'clip_bin', stateOrClip: 'bin_sprite', start: 0, duration: this.doc.duration, inOffset: 0, speed: 1, loop: true }] });
    });
    const b64 = asset.pngBase64 ?? (asset.dataUrl?.startsWith('data:image/png;base64,') ? asset.dataUrl.slice(22) : undefined);
    let ok = false;
    if (b64) try { const png = decodePng(decodeB64(b64)); this.renderer.setCustomSprite(id, { width: png.width, height: png.height, rgba: png.rgba }); ok = true; } catch { ok = false; }
    if (!ok) this.renderer.setCustomSprite(id, { width: 48, height: 64, rgba: glbBadge(48, 64) });
    this.select('actor', id);
    this.renderCurrent();
    this.statusLine.className = 'ok';
    this.statusLine.textContent = `Added "${asset.name}" from Asset Bin as ${id}`;
    return id;
  }

  runStageGate(): StageGateReport {
    this.lastGateReport = verifyStageScene(this.doc, this.audio);
    return this.lastGateReport;
  }

  async exportMemoryStage(): Promise<ReturnType<typeof compileMemoryStage>> {
    const spec = compileMemoryStage(this.doc, this.audio);
    this.lastMemorySpec = spec;
    if (this.app.api.connected && this.app.api.session) {
      const res = await fetch('/api/stage/memory', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Sakugra-Token': this.app.api.session.token },
        body: JSON.stringify({ doc: this.doc }),
      });
      const data = (await res.json()) as { ok: boolean; path?: string; error?: string };
      this.statusLine.className = data.ok ? 'ok' : 'bad';
      this.statusLine.textContent = data.ok ? `Wrote Godot MemoryStage -> ${data.path}` : `Memory export failed: ${data.error}`;
    } else {
      this.statusLine.className = 'ok';
      this.statusLine.textContent = `Compiled MemoryStageSpec (${Object.keys(spec.fx_keyframes).length} FX tracks) in browser`;
    }
    return spec;
  }

  async exportMp4(): Promise<void> {
    if (!this.app.api.connected || !this.app.api.session) {
      this.statusLine.className = 'na';
      this.statusLine.textContent = 'Start studio server (`cli.ts serve`) to pipe 60fps RGBA into system ffmpeg.';
      return;
    }
    const hdr = { 'content-type': 'application/json', 'X-Sakugra-Token': this.app.api.session.token };
    this.statusLine.className = 'muted';
    if (this.engineMode === 'cinema_vulkan') {
      this.statusLine.textContent = 'Rendering 3-pass Vulkan 60fps Cinema MP4 + -14 LUFS CC0 Foley...';
      const res = await fetch('/api/cinema/render', { method: 'POST', headers: hdr, body: JSON.stringify({ maxFrames: 180 }) });
      const data = (await res.json()) as { ok: boolean; path?: string; frames?: number; bytes?: number; effectiveRenderFps?: number; error?: string };
      this.statusLine.className = data.ok ? 'ok' : 'bad';
      this.statusLine.textContent = data.ok ? `Vulkan Cinema rendered ${data.frames}f @ ${data.effectiveRenderFps}fps (${Math.round((data.bytes ?? 0) / 1024)} KB) -> ${data.path}` : `Vulkan Cinema render failed: ${data.error}`;
      return;
    }
    this.statusLine.textContent = 'Rendering lockstep 60fps MP4 via ffmpeg...';
    const res = await fetch('/api/stage/render', { method: 'POST', headers: hdr, body: JSON.stringify({ doc: this.doc, width: 320, height: 180 }) });
    const data = (await res.json()) as { ok: boolean; path?: string; frames?: number; bytes?: number; error?: string };
    this.statusLine.className = data.ok ? 'ok' : 'bad';
    this.statusLine.textContent = data.ok ? `Rendered ${data.frames} frames (${Math.round((data.bytes ?? 0) / 1024)} KB) -> ${data.path}` : `MP4 render failed: ${data.error}`;
  }

  private tickLoop(): void {
    if (!this.playing || !this.visible) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastWallMs) / 1000);
    this.lastWallMs = now;
    const nextT = (this.currentTime + dt) % Math.max(0.1, this.doc.duration);
    this.setTime(nextT);
    this.rafId = requestAnimationFrame(() => this.tickLoop());
  }

  private rebuildOutliner(): void {
    const s = this.selection;
    const card = (kind: StageKind, id: string, badge: string, name: string, meta: string): HTMLElement => {
      const hidden = kind !== 'cut' && (this.soloId ? this.soloId !== id : this.hiddenIds.has(id));
      const cls = `stg-card k-${kind}${s?.kind === kind && s.id === id ? ' on' : ''}${hidden ? ' off' : ''}`;
      return h(
        'button',
        { type: 'button', class: cls, [`data-stage-${kind}`]: id, title: hidden ? `${name} (hidden in the preview)` : name, onclick: () => this.select(kind, id) },
        h('span', { class: 'stg-kind', text: badge }),
        h('span', { class: 'stg-name', text: name }),
        h('small', { text: meta }),
      );
    };
    const sec = (t: string): HTMLElement => h('div', { class: 'stg-sec', text: t });
    const { actors, props, cameraCuts } = this.doc;
    this.outlinerHost.replaceChildren(
      sec(`Actors · ${actors.length}`), ...actors.map((a) => card('actor', a.id, 'Actor', a.name, modeLabel(a.renderMode))),
      sec(`Props · ${props.length}`), ...props.map((p) => card('prop', p.id, 'Prop', p.name, `${p.kind.toLowerCase().replace(/_/g, ' ')}${p.triggerTime !== undefined ? ` @ ${p.triggerTime.toFixed(2)}s` : ''}`)),
      sec(`Camera Cuts · ${cameraCuts.length}`), ...cameraCuts.map((c, i) => card('cut', c.id, String(i + 1).padStart(2, '0'), c.label, `${c.cameraId} · ${c.start.toFixed(2)}–${c.end.toFixed(2)}s · ${c.transition.replace('_', ' ').toLowerCase()}`)),
    );
  }

  private rebuildFxRack(): void {
    this.fxHost.replaceChildren();
    const cards = new Map<string, HTMLElement>();
    for (const [title, keys] of FX_GROUPS) {
      const c = h('div', { class: 'card' }, h('div', { class: 'card-head', text: title }));
      for (const k of keys) cards.set(k, c);
      this.fxHost.append(c);
    }
    for (const def of FX_DEFINITIONS) {
      const wrap = cards.get(def.key) ?? this.fxHost;
      const entry = this.doc.fxRack.params[def.key] ?? { base: 0, modSource: 'none' as const, modDepth: 0 };
      this.doc.fxRack.params[def.key] = entry;
      const valSpan = h('span', { class: 'mono', text: entry.base.toFixed(2) });
      const slider = h('input', {
        type: 'range',
        min: '0',
        max: '1',
        step: '0.02',
        value: String(entry.base),
        'data-fx-slider': def.key,
        oninput: (ev: Event) => {
          entry.base = Number((ev.target as HTMLInputElement).value);
          valSpan.textContent = entry.base.toFixed(2);
          this.renderCurrent();
        },
      });
      const opts = (['none', 'sub', 'snare', 'pad'] as const).map((src) => {
        const opt = h('option', { value: src, text: src });
        opt.selected = entry.modSource === src;
        return opt;
      });
      const modSel = h(
        'select',
        {
          'data-fx-mod': def.key,
          onchange: (ev: Event) => {
            entry.modSource = (ev.target as HTMLSelectElement).value as 'none' | 'sub' | 'snare' | 'pad';
            if (entry.modSource !== 'none' && entry.modDepth === 0) entry.modDepth = 0.35;
            this.renderCurrent();
          },
        },
        ...opts,
      );
      wrap.append(h('div', { class: 'stg-fx' }, h('div', { class: 'stg-fx-row' }, h('span', { text: def.label }), valSpan, modSel), slider));
    }
  }

  renderCurrent(): void {
    const frameIdx = Math.round(this.currentTime * 60);
    const vis = (id: string): boolean => (this.soloId ? id === this.soloId : !this.hiddenIds.has(id));
    // hidden / solo only filter what the preview draws: `this.doc` stays complete and schema-valid
    const doc = this.soloId || this.hiddenIds.size ? { ...this.doc, actors: this.doc.actors.filter((a) => vis(a.id)), props: this.doc.props.filter((p) => vis(p.id)) } : this.doc;
    const rgba = this.renderer.renderFrame(doc, this.audio, frameIdx);
    const ctx = this.previewCanvas.getContext('2d');
    if (ctx) {
      const clamped = new Uint8ClampedArray(rgba.byteLength);
      clamped.set(rgba);
      const img = new ImageData(clamped, this.renderer.width, this.renderer.height);
      ctx.putImageData(img, 0, 0);
    }
    drawStageTimeline(this.timelineCanvas, this.doc, this.audio, this.currentTime, this.selection?.kind === 'cut' ? this.selection.id : '');
    const env = evaluateFxRackAt(this.doc, this.audio, this.currentTime).envelopes;
    this.telemetryOut.textContent = `t ${this.currentTime.toFixed(3)} s · cam ${findActiveCameraCut(this.doc, this.currentTime).cameraId} · sub ${env.sub.toFixed(2)} · snare ${env.snare.toFixed(2)} · pad ${env.pad.toFixed(2)}`;
  }

}

export type { FxParamKey };
