/**
 * Persistent Project Asset Bin: lives across all 4 studio modes so dropped `.glb`, `.obj`, `.png`,
 * `.mp4`/`.webm`, `.wav`, baked sprites, AI MCP renders, Blender 5.3 pushes, and 3D Head Sculpt
 * parts stay one click or drag away.
 */
import { bindContextMenu, showStudioToast } from './contextMenu.ts';
import { clear, h, toBase64 } from './dom.ts';

export type BinAssetKind = 'glb' | 'obj' | 'sprite' | 'video' | 'audio' | 'head_part';
export type BinAssetSource = 'drop' | 'glb_baker' | 'mocap' | 'head_sculpt' | 'blender_bridge' | 'mcp_ai' | 'starter';

export interface BinAsset {
  id: string;
  name: string;
  kind: BinAssetKind;
  source: BinAssetSource;
  format: string;
  sha256?: string;
  width?: number;
  height?: number;
  bytes?: number;
  dataUrl?: string;
  pngBase64?: string;
  glbBytes?: Uint8Array;
  objText?: string;
  wavBytes?: Uint8Array;
  meta?: Record<string, unknown>;
  createdAt: string;
  queued?: boolean;
}

export type BinAssetInput = Omit<BinAsset, 'id' | 'createdAt'> & { id?: string; createdAt?: string };

export interface AssetBinCallbacks {
  onUseAsset: (asset: BinAsset, target?: 'active' | 'lookdev' | 'rig' | 'stage' | 'web') => void;
  onQueueApply?: (asset: BinAsset) => void;
}

type BinFilter = 'all' | '3d' | 'sprites' | 'media';

const SOURCE_LABELS: Record<BinAssetSource, string> = {
  mcp_ai: 'AI MCP',
  blender_bridge: 'Blender 5.3',
  head_sculpt: 'Head Sculpt',
  glb_baker: 'GLB Baker',
  mocap: 'Mocap',
  drop: 'Drop',
  starter: 'Starter',
};

const KIND_GLYPHS: Record<BinAssetKind, string> = {
  glb: 'GLB',
  obj: 'OBJ',
  sprite: 'PNG',
  video: 'MP4',
  audio: 'WAV',
  head_part: 'HEAD',
};

function readPngDimensions(bytes: Uint8Array): { width?: number; height?: number } {
  if (bytes.length < 24) return {};
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return {};
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16, false), height: dv.getUint32(20, false) };
}

async function digestSha256(bytes: Uint8Array): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const buf = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function matchesFilter(asset: BinAsset, filter: BinFilter): boolean {
  if (filter === 'all') return true;
  if (filter === '3d') return asset.kind === 'glb' || asset.kind === 'obj' || asset.kind === 'head_part';
  if (filter === 'sprites') return asset.kind === 'sprite';
  return asset.kind === 'video' || asset.kind === 'audio';
}

export class ProjectAssetBin {
  readonly el: HTMLElement;
  collapsed = false;
  /** Last path put on the clipboard by Reveal / Copy Path (tests read it; headless clipboard is write-only). */
  copiedPath: string | null = null;

  private readonly callbacks: AssetBinCallbacks;
  private readonly assets: BinAsset[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly countEl: HTMLElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly dropEl: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly listEl: HTMLElement;
  private readonly filterBtns = new Map<BinFilter, HTMLButtonElement>();
  private filter: BinFilter = 'all';
  private selectedId: string | null = null;
  private seq = 0;

  constructor(callbacks: AssetBinCallbacks) {
    this.callbacks = callbacks;
    this.countEl = h('span', { class: 'bin-count', 'data-bin-count': '', text: '0' });
    this.toggleBtn = h('button', {
      type: 'button',
      class: 'bin-toggle',
      'data-bin-toggle': '',
      'aria-expanded': 'true',
      title: 'Collapse or expand Project Asset Bin',
      text: '«',
      onclick: () => this.setCollapsed(!this.collapsed),
    });

    this.fileInput = h('input', {
      type: 'file',
      'data-bin-file': '',
      multiple: true,
      accept: '.glb,.obj,.png,.mp4,.webm,.wav',
      hidden: true,
      onchange: () => {
        if (this.fileInput.files?.length) void this.ingestFiles(this.fileInput.files);
        this.fileInput.value = '';
      },
    });

    this.dropEl = h(
      'div',
      { class: 'bin-drop', 'data-bin-drop': '', role: 'button', tabindex: '0', title: 'Click or drop .glb, .obj, .png, .mp4, .wav' },
      h('span', { text: 'Drop .glb, .obj, .png, .mp4, .wav' }),
      this.fileInput,
    );
    this.dropEl.addEventListener('click', () => this.fileInput.click());
    this.dropEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.fileInput.click();
      }
    });
    this.dropEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.dropEl.classList.add('drag');
    });
    this.dropEl.addEventListener('dragleave', () => this.dropEl.classList.remove('drag'));
    this.dropEl.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dropEl.classList.remove('drag');
      if (e.dataTransfer?.files?.length) void this.ingestFiles(e.dataTransfer.files);
    });

    const filters = h('div', { class: 'bin-filters', role: 'tablist' });
    const tabs: [BinFilter, string][] = [
      ['all', 'All'],
      ['3d', '3D'],
      ['sprites', 'Sprites'],
      ['media', 'Media'],
    ];
    for (const [key, label] of tabs) {
      const btn = h('button', {
        type: 'button',
        class: key === this.filter ? 'on' : '',
        'data-bin-filter': key,
        text: label,
        onclick: () => {
          this.filter = key;
          for (const [k, b] of this.filterBtns) b.classList.toggle('on', k === key);
          this.render();
        },
      });
      this.filterBtns.set(key, btn);
      filters.append(btn);
    }

    this.listEl = h('div', { class: 'bin-list', 'data-bin-list': '' });
    bindContextMenu(this.listEl, (e) => {
      const asset = this.find((e.target as Element).closest<HTMLElement>('[data-bin-item]')?.dataset.binItem ?? '');
      if (!asset) return null;
      this.select(asset.id);
      return [
        { label: 'Load into Focus', run: () => this.use(asset, 'active') },
        { label: 'Reveal / Copy Path', hint: asset.format.toUpperCase(), run: () => this.revealAsset(asset.id) },
        { label: 'Delete Asset', hint: 'Del', sep: true, danger: true, run: () => this.deleteAsset(asset.id) },
      ];
    });
    this.el = h(
      'aside',
      { class: 'asset-bin', 'data-asset-bin': '' },
      h('div', { class: 'bin-head' }, h('span', { class: 'bin-title', text: 'Project Asset Bin' }), this.countEl, this.toggleBtn),
      this.dropEl,
      filters,
      this.listEl,
    );
    this.render();
  }

  items(): readonly BinAsset[] {
    return this.assets;
  }

  queuedItems(): readonly BinAsset[] {
    return this.assets.filter((a) => Boolean(a.queued));
  }

  find(id: string): BinAsset | undefined {
    return this.assets.find((a) => a.id === id);
  }

  register(input: BinAssetInput): BinAsset {
    const existingIdx = this.assets.findIndex(
      (a) => (input.id && a.id === input.id) || (Boolean(input.sha256) && a.name === input.name && a.sha256 === input.sha256),
    );
    const id = existingIdx >= 0 ? this.assets[existingIdx].id : (input.id ?? `bin_${++this.seq}_${Date.now().toString(36)}`);
    const dataUrl =
      input.dataUrl ?? (input.pngBase64 ? `data:image/png;base64,${input.pngBase64}` : undefined);
    const asset: BinAsset = {
      ...input,
      id,
      ...(dataUrl ? { dataUrl } : {}),
      createdAt: input.createdAt ?? (existingIdx >= 0 ? this.assets[existingIdx].createdAt : new Date().toISOString()),
    };
    if (existingIdx >= 0) this.assets[existingIdx] = asset;
    else this.assets.unshift(asset);
    this.render();
    this.emit();
    return asset;
  }

  remove(id: string): boolean {
    const idx = this.assets.findIndex((a) => a.id === id);
    if (idx < 0) return false;
    this.assets.splice(idx, 1);
    if (this.selectedId === id) this.selectedId = null;
    this.render();
    this.emit();
    return true;
  }

  /** Delete from the bin; selection moves to the neighbour and the toast offers Undo (the bin may hold the only copy). */
  deleteAsset(id: string): BinAsset | null {
    const idx = this.assets.findIndex((a) => a.id === id);
    const gone = this.assets[idx];
    if (!gone) return null;
    const wasSelected = this.selectedId === id;
    this.remove(id);
    const next = this.assets[Math.min(idx, this.assets.length - 1)];
    if (wasSelected && next) this.select(next.id);
    showStudioToast(`Deleted "${gone.name}"`, {
      actionLabel: 'Undo',
      onAction: () => {
        if (this.find(gone.id)) return;
        this.assets.splice(Math.min(idx, this.assets.length), 0, gone);
        this.select(gone.id);
        this.emit();
      },
    });
    return gone;
  }

  /** Select, scroll into view and copy the asset's path (its name when the bin holds it in memory only). */
  revealAsset(id: string): string | null {
    const asset = this.find(id);
    if (!asset) return null;
    this.select(id);
    this.listEl.querySelector<HTMLElement>(`[data-bin-item="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    const path = typeof asset.meta?.path === 'string' ? asset.meta.path : asset.name;
    this.copiedPath = path;
    void navigator.clipboard?.writeText(path).catch(() => {});
    return path;
  }

  markApplied(id: string): void {
    const asset = this.find(id);
    if (!asset || !asset.queued) return;
    asset.queued = false;
    this.render();
    this.emit();
  }

  select(id: string | null): void {
    this.selectedId = id && this.find(id) ? id : null;
    this.render();
  }

  selected(): BinAsset | null {
    return this.selectedId ? (this.find(this.selectedId) ?? null) : null;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  setCollapsed(v: boolean): void {
    this.collapsed = v;
    this.el.classList.toggle('collapsed', v);
    this.el.parentElement?.classList.toggle('bin-collapsed', v);
    this.toggleBtn.textContent = v ? '»' : '«';
    this.toggleBtn.setAttribute('aria-expanded', String(!v));
  }

  async ingestFiles(files: FileList | File[]): Promise<BinAsset[]> {
    const added: BinAsset[] = [];
    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      const buf = new Uint8Array(await file.arrayBuffer());
      const sha256 = await digestSha256(buf);
      if (lower.endsWith('.glb')) {
        added.push(
          this.register({
            name: file.name,
            kind: 'glb',
            source: 'drop',
            format: 'glb',
            bytes: buf.byteLength,
            glbBytes: buf,
            sha256,
          }),
        );
      } else if (lower.endsWith('.obj')) {
        added.push(
          this.register({
            name: file.name,
            kind: 'obj',
            source: 'drop',
            format: 'obj',
            bytes: buf.byteLength,
            objText: new TextDecoder().decode(buf),
            sha256,
          }),
        );
      } else if (lower.endsWith('.png')) {
        const pngBase64 = toBase64(buf);
        const dims = readPngDimensions(buf);
        added.push(
          this.register({
            name: file.name,
            kind: 'sprite',
            source: 'drop',
            format: 'png',
            bytes: buf.byteLength,
            pngBase64,
            dataUrl: `data:image/png;base64,${pngBase64}`,
            width: dims.width,
            height: dims.height,
            sha256,
          }),
        );
      } else if (lower.endsWith('.mp4') || lower.endsWith('.webm')) {
        const format = lower.endsWith('.webm') ? 'webm' : 'mp4';
        const dataUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined;
        added.push(
          this.register({
            name: file.name,
            kind: 'video',
            source: 'drop',
            format,
            bytes: buf.byteLength,
            ...(dataUrl ? { dataUrl } : {}),
            sha256,
            meta: { mimeType: file.type || `video/${format}` },
          }),
        );
      } else if (lower.endsWith('.wav')) {
        added.push(
          this.register({
            name: file.name,
            kind: 'audio',
            source: 'drop',
            format: 'wav',
            bytes: buf.byteLength,
            wavBytes: buf,
            sha256,
          }),
        );
      }
    }
    return added;
  }

  private use(asset: BinAsset, target: 'active' | 'stage' | 'web' | 'rig'): void {
    this.select(asset.id);
    if (asset.queued) {
      this.markApplied(asset.id);
      this.callbacks.onQueueApply?.(asset);
    }
    this.callbacks.onUseAsset(asset, target);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private render(): void {
    this.countEl.textContent = String(this.assets.length);
    clear(this.listEl);
    const visible = this.assets.filter((a) => matchesFilter(a, this.filter));
    if (!visible.length) {
      this.listEl.append(
        h('div', {
          class: 'bin-empty',
          text: this.assets.length ? 'No assets match this filter.' : 'Drop files or run AI / GLB Baker to collect assets here.',
        }),
      );
      return;
    }

    for (const asset of visible) {
      const thumbSrc = asset.kind === 'sprite' ? asset.dataUrl ?? (asset.pngBase64 ? `data:image/png;base64,${asset.pngBase64}` : undefined) : asset.pngBase64 ? `data:image/png;base64,${asset.pngBase64}` : undefined;
      const thumb = thumbSrc
        ? h('div', { class: 'bin-thumb' }, h('img', { src: thumbSrc, alt: asset.name }))
        : h('div', { class: 'bin-thumb', text: KIND_GLYPHS[asset.kind] });

      const badges = h(
        'div',
        { class: 'bin-badges' },
        h('span', { class: 'bin-src', text: SOURCE_LABELS[asset.source] ?? asset.source }),
        asset.queued ? h('span', { class: 'bin-queued', 'data-bin-queued': '', text: 'QUEUED' }) : null,
      );

      const actionBtn = (label: string, target: 'stage' | 'web' | 'rig'): HTMLButtonElement =>
        h('button', {
          type: 'button',
          'data-bin-use': target,
          text: label,
          onclick: (e: Event) => {
            e.stopPropagation();
            this.use(asset, target);
          },
        });

      const card = h(
        'div',
        {
          class: `bin-item${this.selectedId === asset.id ? ' selected' : ''}${asset.queued ? ' queued' : ''}`,
          'data-bin-item': asset.id,
          draggable: 'true',
          role: 'button',
          tabindex: '0',
          title: `${asset.name} (${asset.format.toUpperCase()})`,
          onclick: () => this.use(asset, 'active'),
          onkeydown: (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              card.click();
            } else if (e.key === 'Delete' || e.key === 'Backspace') {
              e.preventDefault();
              e.stopPropagation();
              this.select(asset.id);
              this.deleteAsset(asset.id);
              // keep keyboard focus in the list on the neighbour that took the selection
              this.listEl.querySelector<HTMLElement>('.bin-item.selected')?.focus();
            }
          },
        },
        h('div', { class: 'bin-item-top' }, thumb, h('div', { class: 'bin-meta' }, h('div', { class: 'bin-name', text: asset.name }), badges)),
        h('div', { class: 'bin-actions' }, actionBtn('Stage', 'stage'), actionBtn('Web', 'web'), actionBtn('Paint', 'rig')),
      );
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-sakugra-asset', asset.id);
        e.dataTransfer?.setData('text/plain', asset.id);
      });
      this.listEl.append(card);
    }
  }
}
