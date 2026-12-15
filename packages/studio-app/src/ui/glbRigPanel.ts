/**
 * Drag-and-Drop Rigged `.glb` -> 8-Dir Sprite & Hitbox Panel (`glbRigPanel.ts`).
 *
 * Parses binary glTF 2.0 rigs or loads the synthetic skinned warrior, binds bone-socket weapons +
 * 3D crescent smears + Verlet cloth, bakes an 8-dir sheet, blits base tone + cyan/vermilion overlays,
 * and exposes Base Tone PNG, `normal.png`, `boxes.json`, and Godot `.tres` downloads.
 */
import {
  STYLE_CARTRIDGES,
  type GlbAutoRigMap,
  type GlbSpriteBakeOptions,
  type GlbSpriteBakeResult,
} from '@sakugra/contracts';
import {
  autoDetectHumanoidRigMap,
  bakeRiggedGlbSpriteSheet,
  buildSyntheticSkinnedGlbWarrior,
  parseRiggedGlb,
  type ParsedRiggedGlb,
} from '@sakugra/rig-core';
import { clear, h } from './dom.ts';

export type GlbWeaponChoice = 'none' | 'katana' | 'greatsword' | 'staff';
export type GlbClothChoice = 'none' | 'scarf' | 'cape';

export interface GlbSheetExports {
  readonly diffusePng: Uint8Array;
  readonly normalPng: Uint8Array;
  readonly boxesJson: string;
  readonly godotTres: string;
  readonly blobs?: {
    readonly diffuse: Blob;
    readonly normal: Blob;
    readonly boxes: Blob;
    readonly tres: Blob;
  };
}

const GLB_PANEL_CSS = `
.glb-wrap { display: flex; flex-direction: column; gap: 10px; background: #11100E; border: 1px solid #2E2A24; border-radius: 2px; padding: 10px; color: #F4EFE6; }
.glb-rail { display: flex; flex-direction: column; gap: 8px; }
.glb-card { background: #181613; border: 1px solid #2E2A24; border-radius: 2px; padding: 9px 10px; display: flex; flex-direction: column; gap: 6px; }
.glb-drop { border: 1px dashed #6E6556; border-radius: 2px; padding: 10px; text-align: center; background: #0D0C0A; cursor: pointer; font: 12px/1.35 var(--font-mono, monospace); color: #A69E90; }
.glb-drop.drag { border-color: #D6361F; color: #F4EFE6; background: #2C1410; }
.glb-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font: 12px/1.3 var(--font-mono, monospace); }
.glb-row select, .glb-row input[type=range] { flex: 1 1 auto; min-width: 0; background: #11100E; color: #F4EFE6; border: 1px solid #2E2A24; padding: 4px 6px; font: 11.5px/1.2 var(--font-mono, monospace); }
.glb-btn { font: 600 12px/1.25 var(--font-mono, monospace); background: #181613; color: #F4EFE6; border: 1px solid #2E2A24; border-radius: 2px; padding: 6px 10px; cursor: pointer; }
.glb-btn.primary { background: #D6361F; border-color: #D6361F; color: #F4EFE6; }
.glb-main { display: flex; flex-direction: column; gap: 8px; min-width: 0; background: #090807; border: 1px solid #2E2A24; border-radius: 2px; padding: 10px; }
.glb-stage { flex: 1 1 auto; display: grid; place-items: center; overflow: auto; background: repeating-linear-gradient(0deg, transparent 0 23px, #15130F 23px 24px), repeating-linear-gradient(90deg, transparent 0 23px, #15130F 23px 24px), #0B0A08; padding: 8px; border: 1px solid #2E2A24; }
.glb-stage canvas { image-rendering: pixelated; max-width: 100%; height: auto; background: #0D0C0A; }
.glb-dls { display: flex; flex-wrap: wrap; gap: 8px; font: 600 11.5px/1.2 var(--font-mono, monospace); }
.glb-dls a { color: #F4EFE6; background: #181613; border: 1px solid #2E2A24; padding: 4px 8px; border-radius: 2px; text-decoration: none; }
.glb-dls a[hidden] { display: none; }
.glb-mono { font: 11.5px/1.35 var(--font-mono, monospace); color: #A9BCF5; font-variant-numeric: tabular-nums; }
`;

function injectGlbPanelStyles(): void {
  if (typeof document === 'undefined' || !document.head || typeof document.querySelector !== 'function') return;
  if (document.querySelector('style[data-glb-rig-styles]')) return;
  document.head.append(h('style', { 'data-glb-rig-styles': '', text: GLB_PANEL_CSS }));
}

export class GlbRigPanel {
  readonly el: HTMLElement;
  readonly canvas: HTMLCanvasElement;

  rigged: ParsedRiggedGlb | null = null;
  autoRig: GlbAutoRigMap | null = null;
  lastBake: GlbSpriteBakeResult | null = null;
  exports: GlbSheetExports | null = null;
  lastError: string | null = null;
  sourceLabel = 'none';

  clipName = '';
  keyCount = 6;
  cellSize: 64 | 96 = 64;
  cartridgeId: string = STYLE_CARTRIDGES.find((c) => c.id === 'dore_engraving')?.id ?? STYLE_CARTRIDGES[0].id;
  weaponId: GlbWeaponChoice = 'katana';
  socketJointName = '';
  smearOnStrike = true;
  clothKind: GlbClothChoice = 'scarf';
  overlayBoxes = true;

  private readonly dropZone: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly demoBtn: HTMLButtonElement;
  private readonly rigSummary: HTMLElement;
  private readonly clipSelect: HTMLSelectElement;
  private readonly keysSlider: HTMLInputElement;
  private readonly keysLabel: HTMLElement;
  private readonly cellSelect: HTMLSelectElement;
  private readonly cartSelect: HTMLSelectElement;
  private readonly weaponSelect: HTMLSelectElement;
  private readonly jointSelect: HTMLSelectElement;
  private readonly smearCheck: HTMLInputElement;
  private readonly clothSelect: HTMLSelectElement;
  private readonly overlayCheck: HTMLInputElement;
  private readonly bakeBtn: HTMLButtonElement;
  private readonly receiptOut: HTMLElement;
  private readonly dlLinks: Record<'diffuse' | 'normal' | 'boxes' | 'tres', HTMLAnchorElement>;
  private readonly objectUrls: string[] = [];
  private readonly onBake?: (res: GlbSpriteBakeResult, sourceLabel: string) => void;

  constructor(host?: HTMLElement, opts?: { onBake?: (res: GlbSpriteBakeResult, sourceLabel: string) => void }) {
    this.onBake = opts?.onBake;
    injectGlbPanelStyles();

    this.fileInput = h('input', {
      type: 'file',
      accept: '.glb',
      'data-glb-file-input': '',
      style: 'width:100%;font-size:11.5px;',
    });
    this.fileInput.addEventListener('change', () => void this.handleFileInput());

    this.dropZone = h(
      'div',
      { class: 'glb-drop', 'data-glb-drop': '' },
      h('div', { text: 'Drop a rigged .glb file here or pick below' }),
      this.fileInput,
    );
    this.bindDragDrop();

    this.demoBtn = h('button', {
      type: 'button',
      class: 'glb-btn',
      'data-glb-demo-btn': '',
      text: 'Load Demo Skinned Warrior .glb',
      onclick: () => this.loadDemoWarrior(),
    });
    this.rigSummary = h('div', {
      class: 'glb-mono',
      'data-glb-rig-summary': '',
      text: 'No .glb loaded yet.',
    });

    this.clipSelect = h('select', { 'data-glb-clip': '' });
    this.clipSelect.addEventListener('change', () => this.setClipName(this.clipSelect.value));

    this.keysSlider = h('input', {
      type: 'range',
      min: '4',
      max: '16',
      step: '1',
      value: String(this.keyCount),
      'data-glb-keys': '',
    });
    this.keysLabel = h('span', { class: 'glb-mono', 'data-glb-keys-label': '', text: `${this.keyCount} keys` });
    this.keysSlider.addEventListener('input', () => this.setKeyCount(Number(this.keysSlider.value)));
    this.keysSlider.addEventListener('change', () => this.setKeyCount(Number(this.keysSlider.value)));

    this.cellSelect = h(
      'select',
      { 'data-glb-cell-size': '' },
      h('option', { value: '64', text: '64 x 64 px', selected: true }),
      h('option', { value: '96', text: '96 x 96 px' }),
    );
    this.cellSelect.value = '64';
    this.cellSelect.addEventListener('change', () => this.setCellSize(Number(this.cellSelect.value) === 96 ? 96 : 64));

    this.cartSelect = h(
      'select',
      { 'data-glb-cartridge': '' },
      ...STYLE_CARTRIDGES.map((c) =>
        h('option', { value: c.id, text: `${c.shortCode} · ${c.title}`, selected: c.id === this.cartridgeId }),
      ),
    );
    this.cartSelect.value = this.cartridgeId;
    this.cartSelect.addEventListener('change', () => this.setCartridge(this.cartSelect.value));

    this.weaponSelect = h(
      'select',
      { 'data-glb-weapon': '' },
      ...(['none', 'katana', 'greatsword', 'staff'] as const).map((w) =>
        h('option', { value: w, text: w, selected: w === this.weaponId }),
      ),
    );
    this.weaponSelect.value = this.weaponId;
    this.weaponSelect.addEventListener('change', () => this.setWeapon(this.weaponSelect.value as GlbWeaponChoice));

    this.jointSelect = h('select', { 'data-glb-socket-joint': '' });
    this.jointSelect.addEventListener('change', () => this.setSocketJoint(this.jointSelect.value));

    this.smearCheck = h('input', {
      type: 'checkbox',
      checked: true,
      'data-glb-smear': '',
    });
    this.smearCheck.checked = true;
    this.smearCheck.addEventListener('change', () => this.setSmearOnStrike(Boolean(this.smearCheck.checked)));

    this.clothSelect = h(
      'select',
      { 'data-glb-cloth': '' },
      ...(['none', 'scarf', 'cape'] as const).map((c) =>
        h('option', { value: c, text: c, selected: c === this.clothKind }),
      ),
    );
    this.clothSelect.value = this.clothKind;
    this.clothSelect.addEventListener('change', () => this.setClothKind(this.clothSelect.value as GlbClothChoice));

    this.overlayCheck = h('input', {
      type: 'checkbox',
      checked: true,
      'data-glb-overlay-boxes': '',
    });
    this.overlayCheck.checked = true;
    this.overlayCheck.addEventListener('change', () => this.setOverlayBoxes(Boolean(this.overlayCheck.checked)));

    this.bakeBtn = h('button', {
      type: 'button',
      class: 'glb-btn primary',
      'data-glb-bake': '',
      text: 'Bake 8-Dir Sheet + Hitboxes',
      onclick: () => this.bake(),
    });

    this.canvas = h('canvas', { 'data-glb-sheet-canvas': '', width: 384, height: 512 });
    this.receiptOut = h('div', {
      class: 'glb-mono',
      'data-glb-receipt': '',
      text: '0 AI Pixels · Ready to bake 8-direction sheet.',
    });

    const dl = (key: 'diffuse' | 'normal' | 'boxes' | 'tres', filename: string, label: string): HTMLAnchorElement =>
      h('a', { 'data-glb-dl': key, download: filename, hidden: true, text: label });

    this.dlLinks = {
      diffuse: dl('diffuse', 'diffuse.png', 'Download Base Tone PNG'),
      normal: dl('normal', 'normal.png', 'Download normal.png'),
      boxes: dl('boxes', 'boxes.json', 'Download boxes.json'),
      tres: dl('tres', 'sprite_frames.tres', 'Download .tres'),
    };

    const row = (label: string, ctrl: HTMLElement) => h('label', { class: 'glb-row' }, h('span', { text: label }), ctrl);

    this.el = h(
      'section',
      { class: 'glb-wrap', 'data-glb-rig-panel': '' },
      h(
        'div',
        { class: 'glb-rail' },
        h('div', { class: 'glb-card' }, this.dropZone, this.demoBtn, this.rigSummary),
        h(
          'div',
          { class: 'glb-card' },
          row('Clip', this.clipSelect),
          h('label', { class: 'glb-row' }, h('span', { text: 'Keys' }), this.keysSlider, this.keysLabel),
          row('Cell', this.cellSelect),
          row('Style', this.cartSelect),
          row('Weapon', this.weaponSelect),
          row('Socket', this.jointSelect),
          h('label', { class: 'glb-row' }, h('span', { text: '3D Crescent Smear' }), this.smearCheck),
          row('Verlet Cloth', this.clothSelect),
          h('label', { class: 'glb-row' }, h('span', { text: 'Hitbox Overlay' }), this.overlayCheck),
          this.bakeBtn,
        ),
      ),
      h(
        'div',
        { class: 'glb-main' },
        h('div', { class: 'glb-stage' }, this.canvas),
        this.receiptOut,
        h('div', { class: 'glb-dls' }, this.dlLinks.diffuse, this.dlLinks.normal, this.dlLinks.boxes, this.dlLinks.tres),
      ),
    );

    if (host) host.append(this.el);
  }

  private bindDragDrop(): void {
    this.dropZone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      if (typeof this.dropZone.classList?.add === 'function') this.dropZone.classList.add('drag');
    });
    this.dropZone.addEventListener('dragleave', () => {
      if (typeof this.dropZone.classList?.remove === 'function') this.dropZone.classList.remove('drag');
    });
    this.dropZone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      if (typeof this.dropZone.classList?.remove === 'function') this.dropZone.classList.remove('drag');
      const file = (ev as DragEvent).dataTransfer?.files?.[0];
      if (file) void this.loadFile(file);
    });
  }

  private async handleFileInput(): Promise<void> {
    const file = this.fileInput.files?.[0];
    if (file) await this.loadFile(file);
  }

  async loadFile(file: File): Promise<ParsedRiggedGlb> {
    const buf = new Uint8Array(await file.arrayBuffer());
    return this.parseAndPopulateGlb(buf, file.name);
  }

  async loadGlbBytes(bytes: Uint8Array, label = 'bin.glb'): Promise<boolean> {
    try {
      this.parseAndPopulateGlb(bytes, label);
      this.bake();
      return true;
    } catch {
      return false;
    }
  }

  private parseAndPopulateGlb(bytes: Uint8Array, label: string): ParsedRiggedGlb {
    try {
      this.lastError = null;
      const parsed = parseRiggedGlb(bytes);
      const auto = autoDetectHumanoidRigMap(parsed.nodes);
      this.rigged = parsed;
      this.autoRig = auto;
      this.sourceLabel = label;

      clear(this.clipSelect);
      const clips = parsed.clips.length ? parsed.clips : [{ name: 'bind_pose', durationSec: 0, channels: [] }];
      for (const c of clips) {
        this.clipSelect.append(h('option', { value: c.name, text: `${c.name} (${c.durationSec.toFixed(2)}s)` }));
      }
      this.clipName = parsed.clips.length ? clips[0].name : '';
      this.clipSelect.value = clips[0].name;

      clear(this.jointSelect);
      for (const nd of parsed.nodes) {
        this.jointSelect.append(h('option', { value: nd.name, text: `${nd.index}: ${nd.name}` }));
      }
      const defaultJoint = parsed.nodes[auto.rightHand]?.name ?? parsed.nodes[0]?.name ?? '';
      this.socketJointName = defaultJoint;
      this.jointSelect.value = defaultJoint;

      this.rigSummary.textContent = `${label} · ${parsed.nodes.length} joints · ${parsed.mesh.triangleCount} tris · ${parsed.clips.length} clips · hand=${defaultJoint}`;
      return parsed;
    } catch (e) {
      this.lastError = (e as Error)?.message ?? String(e);
      this.rigSummary.textContent = `Load failed: ${this.lastError}`;
      throw e;
    }
  }

  loadDemoWarrior(): ParsedRiggedGlb {
    return this.parseAndPopulateGlb(buildSyntheticSkinnedGlbWarrior(), 'demo_warrior.glb');
  }

  setClipName(name: string): void {
    this.clipName = name;
    this.clipSelect.value = name;
  }

  setKeyCount(keys: number): void {
    const clamped = Math.max(4, Math.min(16, Math.round(keys)));
    this.keyCount = clamped;
    this.keysSlider.value = String(clamped);
    this.keysLabel.textContent = `${clamped} keys`;
  }

  setCellSize(size: 64 | 96): void {
    this.cellSize = size;
    this.cellSelect.value = String(size);
  }

  setCartridge(cartridgeId: string): void {
    this.cartridgeId = cartridgeId;
    this.cartSelect.value = cartridgeId;
  }

  setWeapon(weaponId: GlbWeaponChoice): void {
    this.weaponId = weaponId;
    this.weaponSelect.value = weaponId;
  }

  setSocketJoint(jointName: string): void {
    this.socketJointName = jointName;
    this.jointSelect.value = jointName;
  }

  setSmearOnStrike(on: boolean): void {
    this.smearOnStrike = on;
    this.smearCheck.checked = on;
  }

  setClothKind(kind: GlbClothChoice): void {
    this.clothKind = kind;
    this.clothSelect.value = kind;
  }

  setOverlayBoxes(on: boolean): void {
    this.overlayBoxes = on;
    this.overlayCheck.checked = on;
    if (this.lastBake) this.paintSheet(this.lastBake);
  }

  bake(): GlbSpriteBakeResult {
    try {
      this.lastError = null;
      if (!this.rigged) this.loadDemoWarrior();
      const rig = this.rigged!;
      const opts: GlbSpriteBakeOptions = {
        ...(this.clipName && rig.clips.some((c) => c.name === this.clipName) ? { clipName: this.clipName } : {}),
        keyCount: this.keyCount,
        cellSize: this.cellSize,
        cartridgeId: this.cartridgeId,
        ...(this.weaponId !== 'none'
          ? {
              socket: {
                weaponId: this.weaponId,
                ...(this.socketJointName ? { jointName: this.socketJointName } : {}),
                smearOnStrike: this.smearOnStrike,
              },
            }
          : {}),
        ...(this.clothKind !== 'none' ? { cloth: { kind: this.clothKind } } : {}),
      };
      const res = bakeRiggedGlbSpriteSheet(rig, opts);
      this.lastBake = res;
      this.paintSheet(res);
      this.updateExports(res);
      this.receiptOut.textContent = `0 AI Pixels · SHA-256 ${res.diffuseSha256.slice(0, 16)}… · Normal ${res.normalSha256.slice(0, 16)}… · ${res.width}x${res.height} (${res.cols}x${res.rows})`;
      this.onBake?.(res, this.sourceLabel);
      return res;
    } catch (e) {
      this.lastError = (e as Error)?.message ?? String(e);
      this.receiptOut.textContent = `Bake failed: ${this.lastError}`;
      throw e;
    }
  }

  private paintSheet(res: GlbSpriteBakeResult): void {
    if (this.canvas.width !== res.width) this.canvas.width = res.width;
    if (this.canvas.height !== res.height) this.canvas.height = res.height;
    if (typeof this.canvas.getContext !== 'function') return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    if (typeof ctx.putImageData === 'function' && typeof ImageData === 'function') {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(res.diffuseRgba), res.width, res.height), 0, 0);
    }
    if (!this.overlayBoxes) return;
    for (let d = 0; d < res.rows; d++) {
      for (let k = 0; k < res.cols; k++) {
        const box = res.boxes[d * res.cols + k];
        if (!box) continue;
        const ox = k * res.cellSize;
        const oy = d * res.cellSize;
        if (box.hurtbox && typeof ctx.strokeRect === 'function') {
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 1;
          ctx.strokeRect(ox + box.hurtbox[0] + 0.5, oy + box.hurtbox[1] + 0.5, Math.max(1, box.hurtbox[2] - 1), Math.max(1, box.hurtbox[3] - 1));
        }
        if (box.weaponHitbox && typeof ctx.strokeRect === 'function') {
          ctx.strokeStyle = '#D6361F';
          ctx.lineWidth = 1;
          ctx.strokeRect(ox + box.weaponHitbox[0] + 0.5, oy + box.weaponHitbox[1] + 0.5, Math.max(1, box.weaponHitbox[2] - 1), Math.max(1, box.weaponHitbox[3] - 1));
        }
        if (box.weaponAnchor && typeof ctx.beginPath === 'function' && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function' && typeof ctx.stroke === 'function') {
          const ax = ox + box.weaponAnchor[0] + 0.5;
          const ay = oy + box.weaponAnchor[1] + 0.5;
          ctx.strokeStyle = '#F4EFE6';
          ctx.beginPath();
          ctx.moveTo(ax - 3, ay);
          ctx.lineTo(ax + 3, ay);
          ctx.moveTo(ax, ay - 3);
          ctx.lineTo(ax, ay + 3);
          ctx.stroke();
        }
      }
    }
  }

  private updateExports(res: GlbSpriteBakeResult): void {
    this.revokeObjectUrls();
    const boxesJson = JSON.stringify(
      {
        width: res.width,
        height: res.height,
        cols: res.cols,
        rows: res.rows,
        cellSize: res.cellSize,
        dirs: res.dirs,
        keyCount: res.keyCount,
        diffuseSha256: res.diffuseSha256,
        normalSha256: res.normalSha256,
        ai_generated_pixels: 0,
        boxes: res.boxes,
      },
      null,
      2,
    ) + '\n';

    let blobs: GlbSheetExports['blobs'] | undefined;
    if (typeof Blob !== 'undefined') {
      blobs = {
        diffuse: new Blob([new Uint8Array(res.diffusePng)], { type: 'image/png' }),
        normal: new Blob([new Uint8Array(res.normalPng)], { type: 'image/png' }),
        boxes: new Blob([boxesJson], { type: 'application/json' }),
        tres: new Blob([res.godotTres], { type: 'text/plain' }),
      };
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const bind = (key: 'diffuse' | 'normal' | 'boxes' | 'tres', blob: Blob) => {
          const url = URL.createObjectURL(blob);
          this.objectUrls.push(url);
          this.dlLinks[key].href = url;
          this.dlLinks[key].hidden = false;
        };
        bind('diffuse', blobs.diffuse);
        bind('normal', blobs.normal);
        bind('boxes', blobs.boxes);
        bind('tres', blobs.tres);
      }
    }

    this.exports = {
      diffusePng: res.diffusePng,
      normalPng: res.normalPng,
      boxesJson,
      godotTres: res.godotTres,
      ...(blobs ? { blobs } : {}),
    };
  }

  private revokeObjectUrls(): void {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const u of this.objectUrls) URL.revokeObjectURL(u);
    }
    this.objectUrls.length = 0;
  }

  dispose(): void {
    this.revokeObjectUrls();
  }
}

export function mountGlbRigPanel(
  host?: HTMLElement,
  opts?: { onBake?: (res: GlbSpriteBakeResult, sourceLabel: string) => void },
): GlbRigPanel {
  return new GlbRigPanel(host, opts);
}
