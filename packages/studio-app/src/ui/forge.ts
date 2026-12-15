/** Sprite & Pixel Forge: preset browser, anatomy/attire/look controls, focus cell + PixelPatch brush, live sheet, and 3D/GLB hosts. */
import { DIRS_8, FLOOR_TONES, decodePng, type PixelPatch } from '@sakugra/contracts';
import type { BinAsset } from './assetBin.ts';
import { type TexelExplanation } from '../adapters/explainTexel.ts';
import { DEFAULT_LOOK } from '../adapters/looks.ts';
import { PIXEL_PATCH_SOURCE, PatchHistory, formatPatches, parsePatches, type PatchEdit, type PatchReport } from '../adapters/pixelPatch.ts';
import { bindContextMenu } from './contextMenu.ts';
import { clear, drawRgba, fmt, h, panel, pixelCanvas } from './dom.ts';
import { SheetView, jobTable, paramGroup, telemetry, texelView } from './parts.ts';
import { type Studio } from './studio.ts';
import { mountXrayShowcaseDeck, type XrayShowcaseDeck } from './xrayPassPanel.ts';

type Tool = 'inspect' | 'brush' | 'erase' | 'pick';

const TOOL_ADVICE: Record<Tool, string> = {
  inspect: 'Inspect: click a texel to see which part, material and ramp step made it.',
  brush: 'Brush: paint inside the 1 px cell border; each stroke goes into the recipe (px) and every export.',
  erase: 'Erase: clear patched texels back to what the renderer drew.',
  pick: 'Eyedropper: click a texel to take its palette colour, then paint with it.',
};
const card = (el: HTMLElement): HTMLElement => (el.classList.add('card-panel'), el);

interface Preview { key: string; px: string; rgba: Uint8Array; report: PatchReport | null; checks: { orphans: number; border: number; confetti: number } | null; }

export class ForgeWorkspace {
  readonly id = 'forge';
  readonly title = 'Sprite & Pixel Forge';
  readonly el: HTMLElement;
  readonly viewportHost = h('div', { 'data-host': 'viewport3d' });
  readonly glbHost = h('div', { 'data-host': 'glb-rig' });
  lastPreset: Awaited<ReturnType<Studio['kernel']['preset']>> | null = null;
  lastTexel: TexelExplanation | null = null;
  previews = 0;
  private readonly studio: Studio;
  private readonly cellCanvas = pixelCanvas('focus-cell');
  private readonly hover = h('span', { class: 'muted mono', 'data-hover': '', text: 'texel -,-', style: 'min-width:88px;margin-left:auto;text-align:right' });
  private readonly inspector = h('div', { 'data-inspector': '' }, h('div', { class: 'muted', text: 'Pick the Inspect tool and click a texel of the focus cell.' }));
  private readonly patchInfo = h('div', { 'data-patch-info': '' });
  private readonly patchReport = h('div', { class: 'note', 'data-patch-report': '' });
  private readonly patchMsg = h('div', { class: 'note', 'data-patch-msg': '' });
  private readonly swatches = h('div', { class: 'swatches' });
  private readonly presetBox = h('div', { 'data-preset-view': '' });
  private readonly statePick = h('select', { 'data-control': 'preset-state' });
  private readonly keyPick = h('select', { 'data-control': 'preset-key' });
  private histories = new Map<string, PatchHistory>();
  private preview: Preview | null = null;
  private previewSeq = 0;
  private tool: Tool = 'inspect';
  private brushIndex = 0;
  private cellScale = 6;
  private painting = false;
  private rightErase = false;
  private selectedPreset = 'capsule_man';
  private presetSeq = 0;
  private toolButtons: Record<Tool, HTMLButtonElement>;
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private readonly advice = h('div', { class: 'qs-advice', 'data-forge-advice': '' });
  private readonly gridOverlay = h('div', { class: 'px-grid', 'data-forge-grid': '', hidden: true });
  private readonly animPlay = h('button', { class: 'transport-play', 'data-forge-play': '', text: '▶ Play Sprite', onclick: () => this.playSprite(!this.animTimer) });
  private readonly animFps = h('select', { 'data-forge-fps': '' }, ...[8, 12, 16].map((f) => h('option', { value: String(f), text: `${f} fps`, selected: f === 12 })));
  private readonly animSpin = h('button', { 'data-forge-spin': '', title: 'Turn through the 8 directions as the keys loop', text: '⟳ Spin 8 Angles', onclick: () => (this.animSpin.classList.toggle('on'), this.paintAdvice()) });
  private animTimer = 0;
  private animBusy = false;
  patchClip: PatchEdit[] = [];
  readonly xrayDeck: XrayShowcaseDeck;

  constructor(studio: Studio) {
    this.studio = studio;
    const presets = h('div', { class: 'list', 'data-presets': '' });
    const looks = h('div', { class: 'list', 'data-looks': '' });
    const recipePick = h('select', { 'data-control': 'recipe', style: 'max-width:100%' });
    recipePick.addEventListener('change', () => studio.setRecipe(recipePick.value));
    this.statePick.addEventListener('change', () => {
      this.keyPick.value = '0';
      this.bindPresetToBench(this.selectedPreset, this.statePick.value);
      void this.showPreset(this.selectedPreset);
    });
    this.keyPick.addEventListener('change', () => void this.showPreset(this.selectedPreset));

    const tool = (t: Tool, label: string): HTMLButtonElement => h('button', { 'data-tool': t, text: label, onclick: () => this.setTool(t) });
    this.toolButtons = { inspect: tool('inspect', 'Inspect'), brush: tool('brush', 'Brush'), erase: tool('erase', 'Erase'), pick: tool('pick', '⌖ Eyedropper') };
    const gridBtn = h('button', { 'data-forge-grid-toggle': '', text: '▦ Pixel Grid', onclick: () => gridBtn.classList.toggle('on', (this.gridOverlay.hidden = !this.gridOverlay.hidden) === false) });
    this.animFps.addEventListener('change', () => this.animTimer && this.playSprite(true));
    this.undoBtn = h('button', { 'data-action': 'undo', text: 'Undo', onclick: () => this.undo() });
    this.redoBtn = h('button', { 'data-action': 'redo', text: 'Redo', onclick: () => this.redo() });
    const scalePick = h('select', { 'data-control': 'cell-scale' }, ...[4, 6, 8, 12].map((s) => h('option', { value: String(s), text: `${s}x`, selected: s === this.cellScale })));
    scalePick.addEventListener('change', () => { this.cellScale = Number(scalePick.value); this.gridOverlay.style.backgroundSize = `${this.cellScale}px ${this.cellScale}px`; this.paintCell(); });
    this.gridOverlay.style.backgroundSize = `${this.cellScale}px ${this.cellScale}px`;
    this.cellCanvas.style.background = `#${FLOOR_TONES[1]}`; this.cellCanvas.style.cursor = 'crosshair';
    for (const [ev, ph] of [['pointerdown', 'down'], ['pointermove', 'move'], ['pointerup', 'up'], ['pointerleave', 'up']] as const) this.cellCanvas.addEventListener(ev, (e) => this.pointer(e as PointerEvent, ph));

    const left = h('div', { class: 'col' }, panel('cast', 'Cast presets (dressed, 8 directions)', presets, h('div', { class: 'row', style: 'margin-top:4px' }, h('label', {}, 'pose', this.statePick), h('label', {}, 'key', this.keyPick)), h('div', { class: 'sprite-transport', 'data-forge-transport': '' }, this.animPlay, this.animFps, this.animSpin), this.presetBox), panel('recipe', 'Recipe', h('div', { class: 'row' }, recipePick, h('button', { 'data-action': 'reset-params', text: 'Reset parameters', onclick: () => studio.resetAllParams() }))), card(panel('anatomy', 'Anatomy (texel read-out)', paramGroup(studio, ['anatomy']))), card(panel('attire', 'Attire & Weapon', paramGroup(studio, ['attire', 'weapon']))), card(panel('look', 'Look & Light', looks, paramGroup(studio, ['look'], ['look', 'px']))));
    const sheet = new SheetView(studio, 1);
    bindContextMenu(sheet.canvas, (e) => {
      const at = sheet.cellAt(e);
      if (!at) return null;
      studio.setFocus(at[0], at[1]);
      const edits = this.history(false)?.edits() ?? [];
      return [{ label: 'Focus Cell', run: () => studio.setFocus(at[0], at[1]) }, { label: 'Copy Cell Patch', disabled: !edits.length, run: () => (this.patchClip = edits) }, { label: 'Paste Cell Patch', disabled: !this.patchClip.length || !studio.spec('px'), run: () => this.pastePatch() }, { label: 'Clear Cell Patch', sep: true, danger: true, disabled: !edits.length, run: () => this.clearPatch() }];
    });
    const centre = h('div', { class: 'col' }, panel('focus', 'Focus cell (true pixels)', h('div', { class: 'row tool-row', style: 'margin-bottom:4px' }, this.toolButtons.inspect, this.toolButtons.brush, this.toolButtons.erase, this.toolButtons.pick, gridBtn, this.undoBtn, this.redoBtn, h('label', {}, 'zoom', scalePick), this.hover), h('div', { class: 'scroll', style: 'max-height:600px' }, h('div', { class: 'stack' }, this.cellCanvas, this.gridOverlay))), panel('sheet', 'Live sheet (true pixels, 8 directions x keys)', h('div', { class: 'scroll' }, sheet.el)));
    const right = h('div', { class: 'col' }, panel('viewport', '3D viewport (preview only)', this.viewportHost), panel('inspector', 'Texel Inspector', this.inspector), panel('patch', 'PixelPatch', this.swatches, this.patchInfo, this.patchReport, h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { 'data-action': 'save-patches', text: 'Save patches to disk', onclick: () => void this.savePatches() }), h('button', { 'data-action': 'clear-patch', text: 'Clear this cell', onclick: () => this.clearPatch() })), this.patchMsg, telemetry('Details / Telemetry', h('div', { class: 'note', text: `Source: ${PIXEL_PATCH_SOURCE}.` }))), panel('job', 'Job', jobTable(studio)), panel('glb', 'Rigged .glb 8-Dir Baker', this.glbHost));
    const step = (n: number, text: string): HTMLElement => h('span', { class: 'qs-step' }, h('b', { text: `Step ${n}` }), text);
    const banner = h('div', { class: 'qs-banner', 'data-forge-quickstart': '' }, h('div', { class: 'qs-steps' }, step(1, 'Pick Cast Character'), step(2, 'Press ▶ Play Sprite'), step(3, 'Paint with Brush / Eyedropper'), step(4, 'Switch Look')), this.advice);
    this.el = h('div', { class: 'workspace ws-forge', 'data-workspace': this.id, style: 'grid-template-columns: 318px minmax(0, 1fr) 400px; grid-template-rows: auto minmax(0, 1fr)' }, banner, left, centre, right);
    this.xrayDeck = mountXrayShowcaseDeck(this, studio);

    const paintLooks = (): void => { const cur = this.look(); for (const b of looks.querySelectorAll<HTMLButtonElement>('[data-look]')) b.classList.toggle('on', b.dataset.look === cur); };
    studio.on('info', () => {
      clear(recipePick);
      for (const r of studio.info?.recipes ?? []) recipePick.append(h('option', { value: r.id, text: `${r.id}: ${r.title}` }));
      recipePick.value = studio.recipeId;
      clear(presets);
      for (const p of studio.info?.presets ?? []) presets.append(h('button', { 'data-preset': p.id, 'data-cell': `${p.cell[0]}x${p.cell[1]}`, disabled: !p.available, class: p.id === this.selectedPreset ? 'on' : '', title: `${p.note}; ${p.attire.shells} attire shells, ${p.attire.attachments} attachments, ${p.attire.glows} glows`, text: `${p.available ? '●' : '○'} ${p.id}  ${p.cell[0]}px`, onclick: () => { this.bindPresetToBench(p.id); void this.showPreset(p.id); } }));
      clear(looks);
      for (const l of studio.info?.looks ?? []) looks.append(h('button', { 'data-look': l.id, disabled: !l.available, title: `${l.style}, ${l.shading_mode}, outline ${l.outline_mode}`, text: `${l.available ? '●' : '○'} ${l.id}`, onclick: () => this.pickLook(l.id) }));
      paintLooks();
      void this.showPreset(this.selectedPreset);
    });
    let lastLook = this.look();
    studio.on('params', () => {
      recipePick.value = studio.recipeId;
      paintLooks();
      this.syncHistories();
      if (this.look() !== lastLook) { lastLook = this.look(); void this.showPreset(this.selectedPreset); }
    });
    studio.on('planned', () => this.buildSwatches());
    studio.on('focus', () => { this.preview = null; this.paintCell(); if (this.lastPreset) this.paintPresetBig(); });
    studio.on(['cell', 'done'], () => this.paintCell());
    studio.on('done', () => this.paintReports());
    const toggleGrid = (): void => gridBtn.click();
    bindContextMenu(this.cellCanvas, (e) => {
      if (this.tool === 'brush' && !e.shiftKey) return null;
      const at = this.texelAt(e);
      return [{ label: '⌖ Pick Texel Color (Eyedropper)', hint: 'K', disabled: !at, run: () => at && this.pickColour(at[0], at[1]) }, { label: `⊙ Explain Texel (${at ? at.join(', ') : '-'})`, hint: 'I', disabled: !at, run: () => at && void this.inspect(at[0], at[1]) }, { label: '✎ Brush Tool', hint: 'B', sep: true, run: () => this.setTool('brush') }, { label: '⌫ Erase Tool', hint: 'E', run: () => this.setTool('erase') }, { label: '▦ Toggle Pixel Grid', hint: 'G', run: toggleGrid }, { label: '↩ Undo', hint: 'Ctrl+Z', sep: true, run: () => this.undo() }, { label: '↪ Redo', hint: 'Ctrl+Y', run: () => this.redo() }, { label: '✕ Clear Cell Patches', run: () => this.clearPatch() }, { label: '◈ Open in X-Ray / Exploded Pass', sep: true, run: () => this.xrayDeck?.setMode('xray') }];
    });
    const KEY_TOOLS: Record<string, Tool> = { b: 'brush', e: 'erase', i: 'inspect', k: 'pick' };
    document.addEventListener('keydown', (e) => {
      if (!this.el.classList.contains('active')) return;
      if (!(e.ctrlKey || e.metaKey)) {
        if (e.altKey || (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]'))) return;
        if (KEY_TOOLS[e.key]) this.setTool(KEY_TOOLS[e.key]); else if (e.key === 'g') toggleGrid();
        return;
      }
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (e.key === 'y' || (e.key === 'z' && e.shiftKey) || e.key === 'Z') { e.preventDefault(); this.redo(); }
    });
    this.setTool('inspect');
  }

  loadBinAsset(asset: BinAsset): void {
    let dims = asset.width && asset.height ? `${asset.width}x${asset.height}` : '';
    const b64 = asset.pngBase64 ?? (asset.dataUrl?.startsWith('data:image/png;base64,') ? asset.dataUrl.slice(22) : undefined);
    if (!dims && b64) {
      try {
        const s = atob(b64), bytes = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
        const png = decodePng(bytes);
        dims = `${png.width}x${png.height}`;
      } catch { dims = ''; }
    }
    const meta = [asset.kind, asset.format, dims].filter(Boolean).join(' · ');
    this.advice.textContent = `Asset Bin "${asset.name}" (${meta}) loaded — ready to inspect or bake.`;
    this.say(`Loaded "${asset.name}" (${meta}) from Asset Bin.`, 'ok');
  }

  // presets and looks
  private selectedLook = DEFAULT_LOOK;
  look(): string { return this.studio.spec('look') ? String(this.studio.params.look) : this.selectedLook; }

  private pickLook(id: string): void {
    this.selectedLook = id;
    if (this.studio.spec('look')) this.studio.setParam('look', id);
    else {
      for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-look]')) b.classList.toggle('on', b.dataset.look === id);
      void this.showPreset(this.selectedPreset);
    }
  }

  private bindPresetToBench(id: string, requestedState?: string): void {
    const lk = this.look();
    if (id === 'capsule_man') {
      this.studio.setRecipe('tracer');
      if (this.studio.spec('look')) this.studio.setParam('look', lk);
      return;
    }
    if (this.studio.info?.recipes.some((r) => r.id === 'cast')) {
      this.studio.setRecipe('cast');
      const states = this.studio.spec('state')?.choices ?? [];
      const st = requestedState && states.includes(requestedState) ? requestedState : 'idle_unarmed';
      this.studio.setParams({ character: id, state: st, look: lk });
    }
  }

  async showPreset(id: string, state = this.statePick.value || 'rest', key = Number(this.keyPick.value || 0)): Promise<void> {
    this.selectedPreset = id;
    const seq = ++this.presetSeq;
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-preset]')) b.classList.toggle('on', b.dataset.preset === id);
    const states = this.studio.info?.presets.find((p) => p.id === id)?.states ?? ['rest'];
    if (this.statePick.dataset.for !== id || this.statePick.options.length !== states.length) {
      clear(this.statePick);
      for (const s of states) this.statePick.append(h('option', { value: s, text: s }));
      this.statePick.dataset.for = id;
    }
    if (!states.includes(state)) { state = 'rest'; key = 0; }
    this.statePick.value = state;
    try {
      const p = await this.studio.kernel.preset(id, { state, key, look: this.look() });
      if (seq !== this.presetSeq) return;
      this.lastPreset = p;
      if (this.statePick.value !== p.state) this.statePick.value = p.state;
      if (this.keyPick.options.length !== p.keys) { clear(this.keyPick); for (let k = 0; k < p.keys; k++) this.keyPick.append(h('option', { value: String(k), text: String(k) })); }
      this.keyPick.value = String(p.key);
      clear(this.presetBox);
      const strip = h('div', { class: 'row', style: 'gap:1px;flex-wrap:nowrap;margin-top:4px' });
      for (const c of p.cells) {
        const cv = pixelCanvas(`preset-${DIRS_8[c.row]}`);
        drawRgba(cv, c.w, c.h, c.rgba, 1);
        Object.assign(cv.style, { width: '36px', height: '36px', cursor: 'pointer' });
        cv.title = `${DIRS_8[c.row]}: ${c.opaque} opaque texels`;
        cv.addEventListener('click', () => this.studio.setFocus(c.row, this.studio.focus.col));
        strip.append(cv);
      }
      const big = pixelCanvas('preset-big');
      big.style.background = `#${FLOOR_TONES[1]}`;
      const widest = [...p.widths_tx].sort((a, b) => b.width_tx - a.width_tx).slice(0, 4);
      this.presetBox.append(strip, h('div', { class: 'scroll', style: 'margin-top:4px' }, big),
        h('div', { class: 'preset-summary', text: `${p.preset} · ${p.state}${p.keys > 1 ? ` · key ${p.key + 1}/${p.keys}` : ''} · ${p.cell[0]}×${p.cell[1]}${p.weapon ? ` · ${p.weapon}` : ''}` }),
        telemetry('Details / Telemetry', h('div', { class: 'note', 'data-preset-note': p.preset, 'data-preset-cell': `${p.cell[0]}x${p.cell[1]}`,
          text: `${p.preset}: ${p.state}${p.keys > 1 ? ` key ${p.key}/${p.keys - 1}` : ''}, ${p.cell[0]}x${p.cell[1]} at ${fmt(p.metres_per_texel * 1000, 1)} mm per texel, palette ${p.palette_id}, look ${p.look}. Dressed character: ${p.triangles} triangles, ${p.strokes} strokes${p.weapon ? `, weapon ${p.weapon}` : ''}${p.weapon_note ? ` (${p.weapon_note})` : ''}. Widest rings: ${widest.map((w) => `${w.bone} ${fmt(w.width_tx, 1)} tx`).join(', ')}` })));
      this.paintPresetBig();
    } catch (e) {
      if (seq !== this.presetSeq) return;
      this.lastPreset = null; clear(this.presetBox);
      this.presetBox.append(h('div', { class: 'note bad', 'data-preset-error': id, text: (e as Error).message }));
    }
  }

  private paintPresetBig(): void {
    const p = this.lastPreset, big = this.presetBox.querySelector<HTMLCanvasElement>('[data-canvas="preset-big"]'), c = p?.cells.find((x) => x.row === this.studio.focus.row) ?? p?.cells[0];
    if (!p || !big || !c) return;
    drawRgba(big, c.w, c.h, c.rgba, c.w > 128 ? 1 : 2);
    big.title = `${p.preset} ${DIRS_8[c.row]}, true pixels`;
  }

  private setTool(t: Tool): void {
    this.tool = t;
    for (const k of Object.keys(this.toolButtons) as Tool[]) this.toolButtons[k].classList.toggle('on', k === t);
    this.paintAdvice();
  }

  private paintAdvice(): void {
    const play = this.animTimer ? ` · ▶ ${this.selectedPreset} ${this.statePick.value || 'rest'} at ${this.animFps.value} fps${this.animSpin.classList.contains('on') ? ', spinning' : ''}` : '';
    this.advice.textContent = `${TOOL_ADVICE[this.tool]}${play}`;
  }

  playSprite(on: boolean): void {
    clearInterval(this.animTimer);
    this.animTimer = on ? window.setInterval(() => void this.animTick(), 1000 / Number(this.animFps.value)) : 0;
    this.animPlay.textContent = on ? '⏸ Pause' : '▶ Play Sprite';
    this.animPlay.classList.toggle('on', on);
    this.paintAdvice();
  }

  private async animTick(): Promise<void> {
    if (this.animBusy || !this.lastPreset) return;
    this.animBusy = true;
    const n = this.keyPick.options.length, k = (Number(this.keyPick.value || 0) + 1) % Math.max(1, n);
    if (k === 0 && (n <= 1 || this.animSpin.classList.contains('on'))) this.studio.setFocus((this.studio.focus.row + 1) % 8, this.studio.focus.col);
    this.keyPick.value = String(k);
    try { await this.showPreset(this.selectedPreset); } finally { this.animBusy = false; }
  }

  hide(): void { this.playSprite(false); this.xrayDeck?.pause(); }

  private historyKey(): string | null {
    const p = this.studio.planned;
    return p ? `${p.geometry[this.studio.focus.col]}|${this.studio.focus.row}|${this.studio.focus.col}` : null;
  }

  private history(create: boolean): PatchHistory | null {
    const key = this.historyKey();
    if (!key) return null;
    let hist = this.histories.get(key);
    if (!hist && create) { hist = new PatchHistory(); this.histories.set(key, hist); }
    return hist ?? null;
  }

  patchedCell(): { w: number; h: number; rgba: Uint8Array } | null {
    const p = this.studio.planned;
    if (!p) return null;
    const pv = this.preview, streamed = this.studio.cell(this.studio.focus.row, this.studio.focus.col);
    if (pv && pv.key === this.historyKey() && !(streamed && String(p.params.px ?? '') === pv.px)) return { w: p.cell[0], h: p.cell[1], rgba: pv.rgba };
    return streamed ? { w: p.cell[0], h: p.cell[1], rgba: streamed } : null;
  }

  private paintCell(): void {
    const im = this.patchedCell();
    if (im) drawRgba(this.cellCanvas, im.w, im.h, im.rgba, this.cellScale);
    const hist = this.history(false);
    this.undoBtn.disabled = !hist?.canUndo; this.redoBtn.disabled = !hist?.canRedo;
    const edits = hist?.edits().length ?? 0, others = [...this.histories.values()].filter((x) => x !== hist && x.edits().length > 0).length;
    this.patchInfo.textContent = this.studio.spec('px')
      ? `this cell: ${hist?.strokeCount ?? 0} strokes, ${edits} texels patched. Other patched cells: ${others}. Brush colour: palette index ${this.brushIndex}.`
      : 'This recipe takes no PixelPatch parameter, so its sheets cannot be patched here.';
  }

  private buildSwatches(): void {
    clear(this.swatches);
    const pal = this.studio.planned?.palette ?? [];
    if (this.brushIndex >= pal.length) this.brushIndex = 0;
    pal.forEach((hex, i) => {
      this.swatches.append(h('button', { 'data-swatch': String(i), class: i === this.brushIndex ? 'on' : '', title: `palette index ${i}: #${hex}`, style: `background:#${hex}`,
        onclick: () => { this.brushIndex = i; for (const b of this.swatches.children) b.classList.toggle('on', (b as HTMLElement).dataset.swatch === String(i)); this.setTool('brush'); this.paintCell(); } }));
    });
  }

  private texelAt(e: MouseEvent): [number, number] | null {
    const p = this.studio.planned; if (!p) return null;
    const r = this.cellCanvas.getBoundingClientRect(), x = Math.floor(((e.clientX - r.left) / r.width) * p.cell[0]), y = Math.floor(((e.clientY - r.top) / r.height) * p.cell[1]);
    return x >= 0 && y >= 0 && x < p.cell[0] && y < p.cell[1] ? [x, y] : null;
  }

  private pointer(e: PointerEvent, phase: 'down' | 'move' | 'up'): void {
    const at = this.texelAt(e);
    if (at) this.hover.textContent = `texel ${at[0]},${at[1]}`;
    if (phase === 'down' && e.button === 2 && (this.tool !== 'brush' || e.shiftKey)) return;
    if (phase === 'down' && at) {
      if (this.tool === 'inspect') return void this.inspect(at[0], at[1]);
      if (this.tool === 'pick') return this.pickColour(at[0], at[1]);
      if (!this.studio.spec('px')) return this.say('This recipe takes no PixelPatch parameter, so its sheets cannot be patched here.', 'bad');
      this.painting = true; this.rightErase = e.button === 2; this.history(true)!.begin();
    }
    if (this.painting && at && phase !== 'up') {
      const p = this.studio.planned!;
      if (at[0] < 1 || at[1] < 1 || at[0] > p.cell[0] - 2 || at[1] > p.cell[1] - 2) this.say(`texel ${at[0]},${at[1]} is on the cell's 1 px border, which a PixelPatch may not touch`, 'bad');
      else { this.history(true)!.paint(at[0], at[1], this.tool === 'erase' || this.rightErase ? -1 : this.brushIndex); void this.requestPreview(); }
    }
    if (phase === 'up' && this.painting) { this.painting = false; if (this.history(true)!.commit()) this.commitPatches(); this.paintCell(); }
  }

  private pickColour(x: number, y: number): void {
    const im = this.patchedCell(), pal = this.studio.planned?.palette ?? [];
    if (!im) return;
    const o = (y * im.w + x) * 4;
    if (im.rgba[o + 3] === 0) return this.say(`texel ${x},${y} is transparent: nothing to pick`, 'bad');
    const hex = [0, 1, 2].map((c) => im.rgba[o + c].toString(16).padStart(2, '0')).join('');
    const i = pal.findIndex((p) => p.toLowerCase() === hex);
    if (i < 0) return this.say(`#${hex} is not in this palette`, 'bad');
    (this.swatches.querySelector(`[data-swatch="${i}"]`) as HTMLButtonElement | null)?.click();
    this.say(`Picked palette index ${i} (#${hex}).`, 'ok');
  }

  private say(text: string, cls = ''): void { this.patchMsg.textContent = text; this.patchMsg.className = `note ${cls}`.trim(); }

  private async requestPreview(): Promise<void> {
    const p = this.studio.planned, key = this.historyKey();
    if (!p || !key) return;
    const { row, col } = this.studio.focus, seq = ++this.previewSeq;
    const patch = this.history(false)?.toPatch(p.geometry[col], p.preview.clip_id, row, col) ?? null, px = formatPatches(this.patches());
    try { const r = await this.studio.kernel.patchPreview(this.studio.ref, row, col, patch); if (seq !== this.previewSeq || key !== this.historyKey()) return;
      this.previews++; this.preview = { key, px, rgba: r.rgba, report: r.report, checks: r.checks };
      this.patchReport.dataset.status = r.report?.status ?? 'none'; this.patchReport.className = !r.report || r.report.status === 'applied' ? 'note' : 'note bad';
      this.patchReport.textContent = r.report ? `preview: ${r.report.status}, ${r.report.applied} texels (${r.report.reason})${r.checks ? `; gate counts on this cell: ${r.checks.orphans} orphans, ${r.checks.border} on the border, ${r.checks.confetti} confetti islands` : ''}` : 'preview: no patch on this cell';
      this.paintCell();
    } catch (e) { if (seq !== this.previewSeq) return; this.patchReport.className = 'note bad'; this.patchReport.dataset.status = 'error'; this.patchReport.textContent = `preview failed: ${(e as Error).message}`; }
  }

  private commitPatches(): void {
    if (!this.studio.spec('px')) return;
    try { this.studio.setParam('px', formatPatches(this.patches())); } catch (e) { this.say(`Patch not applied: ${(e as Error).message}`, 'bad'); }
  }

  private syncHistories(): void {
    const px = String(this.studio.params.px ?? ''); let mine = '';
    try { mine = formatPatches(this.patches()); } catch { mine = ''; }
    if (px === mine) return;
    this.histories = new Map(); this.preview = null;
    try { for (const p of parsePatches(px, this.studio.planned?.preview.clip_id ?? 'clip')) this.histories.set(`${p.geometry_hash}|${DIRS_8.indexOf(p.dir)}|${p.frame}`, PatchHistory.fromEdits(p.edits)); } catch (e) { this.say(`The px parameter could not be read: ${(e as Error).message}`, 'bad'); }
    this.paintCell();
  }

  private undo(): void { if (this.history(false)?.undo()) { void this.requestPreview(); this.commitPatches(); this.paintCell(); } }
  private redo(): void { if (this.history(false)?.redo()) { void this.requestPreview(); this.commitPatches(); this.paintCell(); } }
  private clearPatch(): void { const k = this.historyKey(); if (k) this.histories.delete(k); this.preview = null; this.commitPatches(); this.paintCell(); }

  private pastePatch(): void {
    const hist = this.history(true);
    if (!hist || this.patchClip.length === 0) return;
    hist.begin();
    for (const e of this.patchClip) hist.paint(e.x, e.y, e.index);
    if (hist.commit()) this.commitPatches();
    void this.requestPreview(); this.paintCell();
  }

  patches(): PixelPatch[] {
    const p = this.studio.planned; if (!p) return [];
    const out: PixelPatch[] = [];
    for (const [key, hist] of this.histories) {
      const [geometry, row, col] = key.split('|'), patch = hist.toPatch(geometry, p.preview.clip_id, Number(row), Number(col));
      if (patch) out.push(patch);
    }
    return out;
  }

  private paintReports(): void {
    const reports = this.studio.done?.patch_reports ?? [];
    if (reports.length === 0) { if (this.patchMsg.dataset.kind === 'sheet') this.say(''); return; }
    const applied = reports.filter((r) => r.status === 'applied'), refused = reports.filter((r) => r.status !== 'applied');
    this.patchMsg.dataset.kind = 'sheet'; this.patchMsg.dataset.applied = String(applied.length); this.patchMsg.dataset.refused = String(refused.length);
    this.say(`Sheet: ${applied.length} patch${applied.length === 1 ? '' : 'es'} drawn (${applied.reduce((n, r) => n + r.applied, 0)} texels); the export carries them.${refused.length ? ` Not drawn: ${refused.map((r) => `${r.dir} frame ${r.frame}: ${r.reason}`).join('; ')}` : ''}`, refused.length ? 'bad' : 'ok');
  }

  private async savePatches(): Promise<void> {
    const p = this.studio.planned, list = this.patches();
    if (!p || list.length === 0) return this.say('Nothing to save: no texel is patched.');
    if (!this.studio.api.connected) return this.say(`Not saved: ${this.studio.api.reason}.`, 'bad');
    const r = await this.studio.api.savePatches(p.dir, list);
    this.patchMsg.dataset.kind = 'saved';
    this.say(r.ok ? `Saved ${r.count} patch${r.count === 1 ? '' : 'es'} to ${r.path}. The same patches are in the recipe reference (px), so the exported sheets carry them.` : `Not saved: ${r.error}`, r.ok ? 'ok' : 'bad');
  }

  private async inspect(x: number, y: number): Promise<void> {
    const { row, col } = this.studio.focus;
    let t: TexelExplanation;
    try { t = await this.studio.kernel.inspect(this.studio.ref, row, col, x, y); }
    catch (e) { clear(this.inspector); this.lastTexel = null; this.inspector.append(h('div', { class: 'bad', text: (e as Error).message })); return; }
    this.lastTexel = t; clear(this.inspector);
    this.inspector.append(...texelView(t, row, col, this.studio.planned?.palette ?? []));
  }
}
