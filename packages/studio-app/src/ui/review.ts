/**
 * Review & Godot Export Deck: the 12x 2-up A/B comparator, the 8-direction ring player, the
 * GateReport badges read from `gate_report.json`, and the export to disk through the
 * token-guarded endpoint of the studio server.
 */
import { DIRS_8, FLOOR_TONES, GATE_NAMES, GateReport, createProvenanceReceipt, decodePng, sha256Hex, validate, type ExportManifest, type ProvenanceAssetFormat, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import { PLATES_SOURCE, PLATE_SCALES, PLATE_SCALE_DEFAULT } from '../adapters/plates.ts';
import { RING_GIF_SOURCE, frameAt, ringSlot } from '../adapters/ringGif.ts';
import { export60FpsMp4WebCodecs, type WebCodecsMp4ExportResult } from '../encode/browserWebCodecsExport.ts';
import { type ExportEntry } from './api.ts';
import type { BinAsset } from './assetBin.ts';
import { bindContextMenu, type ContextMenuItem } from './contextMenu.ts';
import { clear, drawRgba, h, panel, pixelCanvas, toBase64 } from './dom.ts';
import { FocusView, jobTable, telemetry } from './parts.ts';
import { type Studio } from './studio.ts';

interface Sheet {
  label: string;
  cell: [number, number];
  columns: number;
  /** 1x RGBA per cell, row * columns + col. */
  cells: (Uint8Array | null)[];
}

export class ReviewWorkspace {
  readonly id = 'review';
  readonly title = 'Review & Godot Export Deck';
  readonly el: HTMLElement;
  private readonly studio: Studio;
  private readonly plate = pixelCanvas('plate');
  private readonly plateInfo = h('div', { 'data-plate-info': '', class: 'muted' });
  private readonly bPick = h('select', { 'data-control': 'b-source' });
  private readonly floorPick = h('select', { 'data-control': 'floor' }, ...FLOOR_TONES.map((t, i) => h('option', { value: t, text: `floor #${t}`, selected: i === 1 })));
  private readonly scalePick = h('select', { 'data-control': 'plate-scale' }, ...PLATE_SCALES.map((s) => h('option', { value: String(s), text: `${s}x`, selected: s === PLATE_SCALE_DEFAULT })));
  private readonly gifBtn = h('button', { 'data-action': 'ring-gif', disabled: true, text: 'Save ring GIF', onclick: () => void this.makeRingGif() });
  private readonly gifInfo = h('span', { 'data-ring-gif': '', class: 'muted', text: 'GIF file: render a sheet first' });
  private readonly gifBox = h('div', { 'data-ring-gif-box': '' });
  private gifUrl: string | null = null;
  /** The last ring GIF the kernel encoded, for the tests. */
  lastGif: { ref: string; bytes: Uint8Array; sha256: string; width: number; height: number; frames: number } | null = null;
  private readonly ring = h('div', { class: 'ring', 'data-ring': '' });
  private readonly ringCanvases: HTMLCanvasElement[] = [];
  private readonly ringInfo = h('div', { class: 'centre', 'data-ring-info': '' });
  private readonly badges = h('div', { class: 'badges', 'data-badges': '' });
  private readonly gateInfo = h('div', { class: 'note', 'data-gate-info': '' });
  private readonly exportPick = h('select', { 'data-control': 'export-dir', style: 'min-width:200px' });
  private readonly exportList = h('div', { class: 'export-list', 'data-export-list': '' });
  /** The last path `Copy Path` put on the clipboard, for the tests. */
  copiedPath = '';
  copiedReceipt = '';
  lastMp4: WebCodecsMp4ExportResult | null = null;
  lastReceipt: SakugraProvenanceReceipt | null = null;
  private readonly exportMsg = h('div', { class: 'note', 'data-export-msg': '' });
  private readonly exportBtn = h('button', { 'data-action': 'export', class: 'primary', text: 'Export to disk', onclick: () => void this.exportNow() });
  private readonly mp4Btn = h('button', { 'data-action': 'webcodecs-mp4', text: 'Encode 60fps MP4 (WebCodecs)', onclick: () => void this.encodeWebCodecsMp4() });
  private readonly copyReceiptBtn = h('button', { 'data-action': 'copy-receipt', text: 'Copy SHA-256 Receipt', onclick: () => this.copyReceipt() });
  private readonly mp4Status = h('div', { class: 'note', 'data-webcodecs-status': '', text: 'WebCodecs 60fps MP4: render a sheet first.' });
  private mp4Url: string | null = null;
  private readonly gateBtn = h('button', { 'data-action': 'gate', text: 'Run gate', onclick: () => void this.runGate() });
  private readonly verifyBox = h('input', { type: 'checkbox', checked: true, 'data-control': 'verify' });
  private readonly browserBox = h('input', { type: 'checkbox', 'data-control': 'gate-browser' });
  private pinned: Sheet | null = null;
  private disk: Sheet | null = null;
  private exports: ExportEntry[] = [];
  private playing = true;
  private ringScale = 2;
  private frame = 0;
  private t0 = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private plateSeq = 0;
  private gateRunning = false;
  /** Texels that differ between A and B on the last plate, -1 before the first plate. */
  lastDiff = -1;

  constructor(studio: Studio) {
    this.studio = studio;
    for (let row = 0; row < 8; row++) this.ringCanvases.push(pixelCanvas(`ring-${DIRS_8[row]}`));
    for (let gy = 0; gy < 3; gy++) {
      for (let gx = 0; gx < 3; gx++) {
        const row = [0, 1, 2, 3, 4, 5, 6, 7].find((r) => ringSlot(r)[0] === gx && ringSlot(r)[1] === gy);
        if (row === undefined) this.ring.append(this.ringInfo);
        else {
          const cv = this.ringCanvases[row];
          cv.style.background = `#${FLOOR_TONES[1]}`;
          cv.addEventListener('click', () => studio.setFocus(row, studio.focus.col));
          this.ring.append(h('div', { class: 'slot' }, cv, h('span', { text: DIRS_8[row] })));
        }
      }
    }
    const ringScale = h('select', { 'data-control': 'ring-scale' }, ...[1, 2, 3].map((s) => h('option', { value: String(s), text: `${s}x`, selected: s === this.ringScale })));
    ringScale.addEventListener('change', () => {
      this.ringScale = Number(ringScale.value);
      this.paintRing(true);
    });
    const playBtn = h('button', { 'data-action': 'ring-play', text: 'Pause' });
    playBtn.addEventListener('click', () => {
      this.playing = !this.playing;
      playBtn.textContent = this.playing ? 'Pause' : 'Play';
      this.t0 = performance.now();
    });
    const stepBtn = h('button', {
      'data-action': 'ring-step',
      text: 'Step',
      onclick: () => {
        this.playing = false;
        playBtn.textContent = 'Play';
        this.frame = (this.frame + 1) % Math.max(1, studio.columns);
        this.paintRing(true);
      },
    });
    for (const c of [this.bPick, this.floorPick, this.scalePick]) c.addEventListener('change', () => void this.onBChange());
    this.exportPick.addEventListener('change', () => (this.paintExportList(), void this.loadGate()));
    const diskRow = h('div', { class: 'row', style: 'margin-top:6px' }, h('label', {}, 'on disk', this.exportPick), this.gateBtn, h('label', {}, this.browserBox, 'with browser leg'));
    bindContextMenu(diskRow, () => (this.exportPick.value ? this.exportMenu(this.exportPick.value) : null));
    bindContextMenu(this.exportList, (e) => {
      const dir = (e.target as Element).closest<HTMLElement>('[data-export-item]')?.dataset.exportItem;
      return dir ? this.exportMenu(dir) : null;
    });

    const left = h(
      'div',
      { class: 'col' },
      panel(
        'ab',
        'A/B comparator: 2-up plate, 12x to 14x (A = bench, B = pinned or on disk)',
        h('div', { class: 'row', style: 'margin-bottom:4px' }, h('label', {}, 'B', this.bPick), h('button', { 'data-action': 'pin', text: 'Pin bench as B', onclick: () => this.pin() }), this.floorPick, this.scalePick, this.plateInfo),
        h('div', { class: 'scroll', style: 'max-height:560px' }, this.plate),
        telemetry('Details / Telemetry', h('div', { class: 'note', text: `Source: ${PLATES_SOURCE}.` })),
      ),
      panel('live', 'Focus cell, 12x', new FocusView(studio, 12).el),
    );
    const right = h(
      'div',
      { class: 'col' },
      panel(
        'export',
        'Godot export',
        h('div', { class: 'row' }, this.exportBtn, h('label', {}, this.verifyBox, 'check against a fresh Node run')),
        h('div', { class: 'row', style: 'margin-top:6px' }, this.mp4Btn, this.copyReceiptBtn),
        this.mp4Status,
        this.exportMsg,
        diskRow,
        this.exportList,
      ),
      panel('gate', 'GateReport (gate_report.json)', this.badges, this.gateInfo),
      panel(
        'ring',
        '8-direction ring',
        h('div', { class: 'row', style: 'margin-bottom:4px' }, playBtn, stepBtn, h('label', {}, 'zoom', ringScale), this.gifBtn, this.gifInfo),
        this.ring,
        this.gifBox,
        telemetry('Details / Telemetry', h('div', { class: 'note', text: `Source: ${RING_GIF_SOURCE}.` })),
      ),
      panel('job', 'Job', jobTable(studio)),
    );
    this.el = h('div', { class: 'workspace', 'data-workspace': this.id, style: 'grid-template-columns: minmax(0, 1fr) 610px' }, left, right);

    studio.on('done', () => {
      if (!this.pinned) this.pin(true);
      this.fillB();
      void this.paintPlate();
      this.syncButtons();
    });
    studio.on('focus', () => void this.paintPlate());
    studio.on('planned', () => {
      this.paintRing(true);
      // a GIF on show belongs to the sheet it was made from
      if (this.lastGif && this.lastGif.ref !== studio.planned?.ref) {
        this.lastGif = null;
        clear(this.gifBox);
        this.gifInfo.className = 'muted';
        delete this.gifInfo.dataset.sha256;
        this.gifInfo.textContent = 'GIF file: not made yet for this sheet';
      }
    });
    studio.on(['status', 'server'], () => this.syncButtons());
    studio.on('server', () => void this.refreshExports());
    this.fillB();
    this.syncButtons();
    this.paintBadges(null, 'No export picked.');
  }

  show(): void {
    this.t0 = performance.now();
    this.timer ??= setInterval(() => this.tickRing(), 30);
    void this.refreshExports();
    void this.paintPlate();
  }

  hide(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  // ------------------------------------------------------------------ A/B

  private bench(): Sheet | null {
    const p = this.studio.planned;
    return p ? { label: this.studio.ref, cell: p.cell, columns: p.columns, cells: this.studio.cells } : null;
  }

  /** Keep the bench sheet as it is now for comparison. */
  pin(auto = false): void {
    const b = this.bench();
    if (!b || !this.studio.done) return;
    this.pinned = { label: `${auto ? 'first render' : 'pinned'}: ${b.label}`, cell: b.cell, columns: b.columns, cells: b.cells.map((c) => (c ? c.slice() : null)) };
    this.fillB();
    this.bPick.value = 'pinned';
    void this.paintPlate();
  }

  private fillB(): void {
    const keep = this.bPick.value;
    clear(this.bPick);
    this.bPick.append(h('option', { value: 'pinned', text: this.pinned ? this.pinned.label : 'pinned (nothing pinned yet)' }));
    for (const e of this.exports) this.bPick.append(h('option', { value: `disk:${e.dir}`, text: `on disk: ${e.dir}` }));
    if ([...this.bPick.options].some((o) => o.value === keep)) this.bPick.value = keep;
  }

  private async onBChange(): Promise<void> {
    const v = this.bPick.value;
    this.disk = null;
    if (v.startsWith('disk:')) this.disk = await this.loadDiskSheet(v.slice(5));
    await this.paintPlate();
  }

  private async loadDiskSheet(dir: string): Promise<Sheet | null> {
    const manifest = await this.studio.api.readJson<ExportManifest>(dir, 'manifest.json');
    const path = manifest?.files?.diffuse?.path;
    if (!manifest || typeof path !== 'string') return null;
    const bytes = await this.studio.api.readFile(dir, path);
    if (!bytes) return null;
    try {
      const png = decodePng(bytes);
      const [W, H] = manifest.cell;
      const columns = manifest.columns;
      if (png.width !== W * columns || png.height !== H * 8) return null;
      const cells: Uint8Array[] = [];
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < columns; col++) {
          const rgba = new Uint8Array(W * H * 4);
          for (let y = 0; y < H; y++) rgba.set(png.rgba.subarray(((row * H + y) * png.width + col * W) * 4, ((row * H + y) * png.width + (col + 1) * W) * 4), y * W * 4);
          cells.push(rgba);
        }
      }
      return { label: `on disk: ${dir}`, cell: [W, H], columns, cells };
    } catch {
      return null;
    }
  }

  private async paintPlate(): Promise<void> {
    if (!this.el.classList.contains('active')) return;
    const seq = ++this.plateSeq;
    const a = this.bench();
    const b = this.bPick.value.startsWith('disk:') ? this.disk : this.pinned;
    const { row, col } = this.studio.focus;
    const ca = a?.cells[row * (a?.columns ?? 0) + col] ?? null;
    if (!a || !ca) return;
    if (!b) {
      this.plateInfo.textContent = this.bPick.value.startsWith('disk:') ? 'B could not be read from disk' : 'B: nothing pinned yet';
      this.plateInfo.className = 'na';
      return;
    }
    const cb = b.cells[row * b.columns + Math.min(col, b.columns - 1)];
    if (!cb || b.cell[0] !== a.cell[0] || b.cell[1] !== a.cell[1]) {
      this.plateInfo.textContent = 'B has another cell size and cannot be compared';
      this.plateInfo.className = 'na';
      return;
    }
    try {
      const p = await this.studio.kernel.plate({ w: a.cell[0], h: a.cell[1], rgba: ca }, { w: b.cell[0], h: b.cell[1], rgba: cb }, this.studio.planned?.palette ?? [], { scale: Number(this.scalePick.value), floor: this.floorPick.value });
      if (seq !== this.plateSeq) return;
      drawRgba(this.plate, p.w, p.h, p.rgba);
      this.lastDiff = p.diff;
      this.plateInfo.className = p.diff === 0 ? 'ok' : '';
      this.plateInfo.textContent = `${DIRS_8[row]} frame ${col}, ${p.scale}x.  A (left): ${a.label}.  B (right): ${b.label}.  ${p.diff === 0 ? 'identical' : `${p.diff} texels differ`}`;
      this.plate.dataset.diff = String(p.diff);
    } catch (e) {
      if (seq !== this.plateSeq) return;
      this.plateInfo.textContent = (e as Error).message;
      this.plateInfo.className = 'bad';
    }
  }

  // ------------------------------------------------------------------ ring

  private tickRing(): void {
    const p = this.studio.planned;
    if (!p) return;
    if (this.playing) {
      const f = frameAt(performance.now() - this.t0, p.preview.fps, p.preview.rel_durations);
      if (f === this.frame) return;
      this.frame = f;
    }
    this.paintRing(false);
  }

  private paintRing(force: boolean): void {
    const p = this.studio.planned;
    if (!p || (!force && !this.el.classList.contains('active'))) return;
    const [W, H] = p.cell;
    const col = Math.min(this.frame, p.columns - 1);
    for (let row = 0; row < 8; row++) {
      const rgba = this.studio.cell(row, col);
      const cv = this.ringCanvases[row];
      if (rgba) drawRgba(cv, W, H, rgba, this.ringScale);
      else {
        cv.style.width = `${W * this.ringScale}px`;
        cv.style.height = `${H * this.ringScale}px`;
      }
    }
    this.ringInfo.style.width = `${W * this.ringScale}px`;
    this.ringInfo.style.height = `${H * this.ringScale}px`;
    this.ringInfo.textContent = `frame ${col + 1}/${p.columns}  ${p.preview.fps.toFixed(2)} fps`;
    this.ring.dataset.frame = String(col);
  }

  /** Encode the ring GIF of the bench sheet in the kernel (pixel-renderer ringGif) and offer it as a file. */
  async makeRingGif(): Promise<boolean> {
    const d = this.studio.done;
    if (!d) return false;
    this.gifBtn.disabled = true;
    this.gifInfo.className = 'muted';
    this.gifInfo.textContent = 'GIF file: encoding...';
    try {
      const g = await this.studio.kernel.ringGif(d.ref, { scale: this.ringScale, floor: this.floorPick.value });
      if (this.gifUrl) URL.revokeObjectURL(this.gifUrl);
      this.gifUrl = URL.createObjectURL(new Blob([new Uint8Array(g.bytes)], { type: 'image/gif' }));
      this.lastGif = { ref: g.ref, bytes: g.bytes, sha256: g.sha256, width: g.width, height: g.height, frames: g.frames };
      const name = `${d.dir.replace(/[^a-z0-9_]+/gi, '_')}_ring.gif`;
      clear(this.gifBox);
      this.gifBox.append(
        h('img', { 'data-ring-gif-img': '', src: this.gifUrl, width: g.width, height: g.height, alt: `ring GIF of ${g.ref}`, style: 'image-rendering:pixelated;display:block;margin-top:4px' }),
        h('a', { 'data-ring-gif-link': '', href: this.gifUrl, download: name, text: `Download ${name}` }),
      );
      this.gifInfo.className = 'ok';
      this.gifInfo.dataset.sha256 = g.sha256;
      this.gifInfo.textContent = `GIF file: ${g.width}x${g.height}, ${g.frames} frames (${g.delays_cs.join(', ')} cs), ${g.bytes.length} bytes, ${g.scale}x`;
      return true;
    } catch (e) {
      this.gifInfo.className = 'bad';
      this.gifInfo.textContent = `GIF file: ${(e as Error).message}`;
      return false;
    } finally {
      this.gifBtn.disabled = !this.studio.done;
    }
  }

  // ------------------------------------------------------------------ export and gate

  private syncButtons(): void {
    const s = this.studio;
    this.gifBtn.disabled = !s.done;
    if (s.done && this.gifInfo.textContent === 'GIF file: render a sheet first') this.gifInfo.textContent = 'GIF file: not made yet for this sheet';
    this.exportBtn.disabled = !s.done || !s.api.connected;
    this.gateBtn.disabled = !s.api.connected || this.gateRunning || !this.exportPick.value;
    if (!s.api.connected) this.exportMsg.textContent = `Disk export is off: ${s.api.reason}.`;
    else if (this.exportMsg.textContent?.startsWith('Disk export is off') || !this.exportMsg.textContent) {
      const rp = String(s.api.session?.export_root ?? '').replace(/\\/g, '/').split('/').filter(Boolean);
      const shortRoot = rp.length > 2 ? `\u2026/${rp.slice(-2).join('/')}` : (s.api.session?.export_root ?? '');
      this.exportMsg.textContent = `Exports go to ${shortRoot}.`;
      this.exportMsg.title = s.api.session?.export_root ?? '';
    }
  }

  async refreshExports(select?: string): Promise<void> {
    this.exports = await this.studio.api.listExports();
    const keep = select ?? this.exportPick.value;
    clear(this.exportPick);
    if (this.exports.length === 0) this.exportPick.append(h('option', { value: '', text: 'no export on disk yet' }));
    for (const e of this.exports) this.exportPick.append(h('option', { value: e.dir, text: `${e.dir}  ${e.gate ? (e.gate.pass ? '[gate pass]' : '[gate FAIL]') : '[not gated]'}` }));
    if (this.exports.some((e) => e.dir === keep)) this.exportPick.value = keep;
    this.fillB();
    this.syncButtons();
    this.paintExportList();
    await this.loadGate();
  }

  /** The exports on disk as rows (click picks, right-click acts); the select above stays the source of truth. */
  private paintExportList(): void {
    this.exportList.replaceChildren(
      ...this.exports.map((e) =>
        h(
          'button',
          {
            type: 'button',
            class: `export-item${e.dir === this.exportPick.value ? ' on' : ''}`,
            'data-export-item': e.dir,
            title: 'Right-click for Run Proof Gate, Copy Path, Delete Export',
            onclick: () => {
              this.exportPick.value = e.dir;
              this.exportPick.dispatchEvent(new Event('change'));
            },
          },
          h('span', { class: 'mono', text: e.dir }),
          h('span', { class: e.gate ? (e.gate.pass ? 'ok' : 'bad') : 'muted', text: e.gate ? (e.gate.pass ? 'gate pass' : 'gate FAIL') : 'not gated' }),
        ),
      ),
    );
  }

  private exportMenu(dir: string): ContextMenuItem[] {
    const api = this.studio.api;
    const path = `${api.session?.export_root ?? ''}/${dir}`;
    return [
      {
        label: 'Run Proof Gate',
        disabled: !api.connected || this.gateRunning,
        run: () => {
          this.exportPick.value = dir;
          this.paintExportList();
          void this.runGate();
        },
      },
      { label: 'Copy Path', run: () => void navigator.clipboard?.writeText((this.copiedPath = path)).catch(() => {}) },
      { label: 'Delete Export', sep: true, danger: true, disabled: !api.connected, run: () => void this.deleteExport(dir) },
    ];
  }

  /** Delete an export folder through the token-guarded server endpoint, then list again. */
  async deleteExport(dir: string): Promise<boolean> {
    const r = await this.studio.api.deleteExport(dir);
    this.exportMsg.className = r.ok ? 'note' : 'note bad';
    this.exportMsg.textContent = r.ok ? `Deleted ${dir} from ${this.studio.api.session?.export_root}.` : `Delete failed: ${r.error}`;
    if (r.ok) await this.refreshExports();
    return r.ok;
  }

  private async exportNow(): Promise<void> {
    const d = this.studio.done;
    if (!d || !d.files) return;
    this.exportBtn.disabled = true;
    this.exportMsg.className = 'note';
    this.exportMsg.textContent = `writing ${d.dir}...`;
    const r = await this.studio.api.writeExport(d.dir, d.files, this.verifyBox.checked);
    if (!r.ok) {
      this.exportMsg.className = 'note bad';
      this.exportMsg.textContent = `Export failed: ${r.error}`;
    } else {
      const n = Object.keys(r.written ?? {}).length;
      const node = r.node?.checked ? (r.node.match ? `Fresh Node run: ${r.node.detail}.` : `Fresh Node run DIFFERS: ${r.node.detail}.`) : 'Not checked against a Node run.';
      this.exportMsg.className = r.node?.checked && !r.node.match ? 'note bad' : 'note ok';
      this.exportMsg.textContent = `Wrote ${n} files to ${this.studio.api.session?.export_root}/${r.dir} (${d.ref}). ${node}`;
      this.exportMsg.dataset.written = String(n);
      this.registerExportInBin(d.dir, d.files);
      await this.refreshExports(r.dir);
    }
    this.syncButtons();
  }

  private registerExportInBin(dir: string, files: Record<string, Uint8Array>): void {
    const pngName = Object.keys(files).find((k) => k.endsWith('.png') && !k.endsWith('_n.png')) ?? Object.keys(files).find((k) => k.endsWith('.png'));
    const bytes = pngName ? files[pngName] : undefined;
    if (!bytes) return;
    try {
      const png = decodePng(bytes);
      this.studio.registerBinAsset({
        name: `${dir}.png`,
        kind: 'sprite',
        source: 'starter',
        format: 'png',
        sha256: sha256Hex(bytes),
        width: png.width,
        height: png.height,
        bytes: bytes.byteLength,
        pngBase64: toBase64(bytes),
        meta: { exportDir: dir, ref: this.studio.ref },
      });
    } catch {
      // ignore non-PNG export registration errors
    }
  }

  async encodeWebCodecsMp4(): Promise<WebCodecsMp4ExportResult | null> {
    const p = this.studio.planned;
    if (!p) {
      this.mp4Status.className = 'note bad';
      this.mp4Status.textContent = 'WebCodecs 60fps MP4: render a sheet first.';
      return null;
    }
    const [cw, ch] = p.cell;
    const width = Math.max(64, cw + (cw % 2));
    const height = Math.max(64, ch + (ch % 2));
    const frameCount = Math.max(8, p.columns * 4);
    this.mp4Btn.disabled = true;
    this.mp4Status.className = 'note';
    this.mp4Status.textContent = `Encoding ${frameCount}f @ 60fps (${width}x${height})...`;
    try {
      const res = await export60FpsMp4WebCodecs({
        width,
        height,
        fps: 60,
        frameCount,
        title: `Sakugra Export (${this.studio.ref})`,
        renderFrameRgba: (i) => {
          const row = Math.floor(i / Math.max(1, p.columns)) % 8;
          const col = i % Math.max(1, p.columns);
          const cell = this.studio.cell(row, col);
          const rgba = new Uint8Array(width * height * 4);
          if (cell) {
            for (let y = 0; y < Math.min(ch, height); y++) {
              rgba.set(cell.subarray(y * cw * 4, (y + 1) * cw * 4), y * width * 4);
            }
          }
          return rgba;
        },
      });
      this.lastMp4 = res;
      this.lastReceipt = createProvenanceReceipt({
        bundleId: `review-mp4-${Date.now()}`,
        seed: parseInt(res.mp4Sha256.slice(0, 8), 16),
        styleCartridges: ['dore_engraving'],
        kernels: ['studio-app/encode/browserWebCodecsExport'],
        assets: [{ path: 'sakugra-60fps.mp4', bytes: res.mp4Bytes.byteLength, sha256: res.mp4Sha256, dimensions: [width, height] as const, format: 'mp4' }],
      });
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
        if (this.mp4Url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(this.mp4Url);
        this.mp4Url = URL.createObjectURL(new Blob([new Uint8Array(res.mp4Bytes)], { type: 'video/mp4' }));
      }
      this.mp4Status.className = 'note ok';
      this.mp4Status.textContent = `0 AI Pixels · ${res.encoderUsed} · ${res.mp4Bytes.byteLength} B · SHA-256 ${res.mp4Sha256.slice(0, 14)}…`;
      return res;
    } catch (e) {
      this.mp4Status.className = 'note bad';
      this.mp4Status.textContent = `WebCodecs MP4 failed: ${(e as Error).message}`;
      return null;
    } finally {
      this.mp4Btn.disabled = false;
    }
  }

  copyReceipt(): string {
    let receipt = this.lastReceipt;
    if (!receipt && this.studio.done?.files) {
      const files = this.studio.done.files;
      receipt = createProvenanceReceipt({
        bundleId: `review-export-${this.studio.done.dir.replace(/[^a-z0-9_-]+/gi, '-')}`,
        seed: 128,
        styleCartridges: ['dore_engraving'],
        kernels: ['studio-app/review'],
        assets: Object.entries(files).map(([path, bytes]) => {
          const ext = (path.split('.').pop() ?? '').toLowerCase();
          const fmt: ProvenanceAssetFormat = (['png', 'svg', 'mp4', 'glb', 'json', 'wav', 'gif', 'html', 'tres', 'jsonl', 'm4a', 'hex', 'txt'] as const).includes(ext as ProvenanceAssetFormat) ? (ext as ProvenanceAssetFormat) : 'txt';
          return { path, bytes: bytes.byteLength, sha256: sha256Hex(bytes), dimensions: null, format: fmt };
        }),
      });
      this.lastReceipt = receipt;
    }
    if (!receipt) {
      this.mp4Status.className = 'note na';
      this.mp4Status.textContent = 'No export or MP4 receipt ready yet — render or encode first.';
      return '';
    }
    const json = JSON.stringify(receipt, null, 2);
    this.copiedReceipt = json;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(json).catch(() => {});
    }
    this.mp4Status.className = 'note ok';
    this.mp4Status.textContent = `Copied Zero-AI SHA-256 receipt (${receipt.tree_sha256.slice(0, 12)}…)`;
    return json;
  }

  private async runGate(): Promise<void> {
    const dir = this.exportPick.value;
    if (!dir || this.gateRunning) return;
    this.gateRunning = true;
    this.syncButtons();
    this.gateInfo.textContent = `running the gate on ${dir}...`;
    const r = await this.studio.api.runGate(dir, this.browserBox.checked);
    this.gateRunning = false;
    if (!r.ok) {
      this.paintBadges(null, `Gate did not run: ${r.error}`, true);
      this.syncButtons();
      return;
    }
    await this.refreshExports(dir);
  }

  /** Badges come from the gate_report.json on disk, not from the reply of the gate run. */
  private async loadGate(): Promise<void> {
    const dir = this.exportPick.value;
    if (!dir) {
      this.paintBadges(null, 'No export on disk.');
      return;
    }
    // the listing says whether a report exists, so an ungated export costs no failed request
    const listed = this.exports.find((e) => e.dir === dir);
    const rep = listed && !listed.files.includes('gate_report.json') ? null : await this.studio.api.readJson<GateReport>(dir, 'gate_report.json');
    if (dir !== this.exportPick.value) return;
    if (!rep) this.paintBadges(null, `${dir}: not gated yet (no gate_report.json).`);
    else if (validate(GateReport, rep).length > 0) this.paintBadges(null, `${dir}: gate_report.json is not a valid GateReport (${validate(GateReport, rep)[0]}).`, true);
    else this.paintBadges(rep, `${dir}: ${rep.pass ? 'no gate failed' : 'FAILED'}${rep.gates.some((g) => g.status === 'skip') ? `; skipped, not passed: gate ${rep.gates.filter((g) => g.status === 'skip').map((g) => g.id).join(', ')}` : ''}.`, !rep.pass);
  }

  private paintBadges(rep: GateReport | null, info: string, bad = false): void {
    clear(this.badges);
    GATE_NAMES.forEach((name, i) => {
      const g = rep?.gates.find((x) => x.id === i + 1);
      const status = g ? g.status : 'none';
      const detail = g ? [...g.failures, ...Object.keys(g.metrics).map((k) => `${k}=${String(g.metrics[k])}`)].join('\n') : 'no result';
      this.badges.append(h('span', { class: `badge ${status}`, 'data-gate': String(i + 1), 'data-status': status, title: detail, text: `${i + 1} ${name}: ${status === 'none' ? 'not run' : status.toUpperCase()}` }));
    });
    this.gateInfo.textContent = info;
    this.gateInfo.className = bad ? 'note bad' : 'note';
    if (rep) {
      for (const g of rep.gates) for (const f of g.failures) this.badges.append(h('div', { class: 'bad', style: 'flex-basis:100%', text: `gate ${g.id}: ${f}` }));
    }
  }
}
