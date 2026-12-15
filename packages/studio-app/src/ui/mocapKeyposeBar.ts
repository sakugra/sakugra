/**
 * Wave 2C: Mocap Video-to-Keypose Bar (`mocapKeyposeBar.ts`).
 *
 * Extracts salient Sakuga keyposes (`extractSakugaKeyposes` + `synthPoseLandmarkClip`),
 * renders clickable keypose cards (`anticipation`, `contact`, `impact`, `passing`, `settle`,
 * hold weight `1x..3x`, enable/disable toggle), `Seamless C1 Loop` checkbox, Style Cartridge
 * `<select>`, and `Send to 8-Dir Sprite Sheet` baking via `bakeSakugaKeyposes8Dir` onto
 * `<canvas data-mocap-keypose-sheet>`. UTF-8 LF, zero AI-generated pixels.
 */
import { STYLE_CARTRIDGES, type SakugaKeypose, type SakugaKeyposeKind } from '@sakugra/contracts';
import {
  bakeSakugaKeyposes8Dir,
  extractSakugaKeyposes,
  synthPoseLandmarkClip,
  type PoseLandmarkFrame,
  type SakugaKeyposeExtraction,
  type TurntableSheet,
} from '@sakugra/mocap-bridge';
import { clear, fmt, h } from './dom.ts';

export interface MocapKeyposeBarOptions {
  onBakeSheet?: (sheet: unknown) => void;
  defaultCartridgeId?: string;
  cellSize?: number;
}

const KIND_BADGE_COLOR: Record<SakugaKeyposeKind, string> = {
  anticipation: '#2F5CE0',
  contact: '#D6361F',
  impact: '#FF3F2E',
  passing: '#A69E90',
  settle: '#8FB873',
};

const STYLES = `
.sk-mocap-bar { display:flex; flex-direction:column; gap:8px; background:#141311; border:1px solid #2E2A24; border-radius:2px; padding:10px; color:#F4EFE6; font:12px/1.35 var(--font-sans); }
.sk-mocap-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.sk-mocap-head h3 { margin:0; font:600 11px/1.3 var(--font-sans); letter-spacing:.12em; text-transform:uppercase; color:#A69E90; }
.sk-mocap-cards { display:flex; gap:6px; overflow-x:auto; padding:2px 0; }
.sk-kp-card { min-width:128px; display:flex; flex-direction:column; gap:4px; padding:6px 8px; background:#1B1916; border:1px solid #2E2A24; border-radius:2px; cursor:pointer; text-align:left; }
.sk-kp-card.selected { border-color:#D6361F; box-shadow:inset 0 0 0 1px #D6361F; }
.sk-kp-card.disabled { opacity:.45; }
.sk-kp-kind { font:600 10px/1.2 var(--font-mono); text-transform:uppercase; padding:1px 5px; border-radius:2px; background:#0E0D0B; color:#F4EFE6; border-left:3px solid #D6361F; }
.sk-kp-row { display:flex; align-items:center; justify-content:space-between; gap:4px; font:var(--mono); }
.sk-mocap-sheet { max-width:100%; display:block; background:#090807; border:1px solid #2E2A24; image-rendering:pixelated; }
.sk-mocap-status { font:var(--mono); padding:5px 8px; background:#0E0D0B; border:1px solid #2E2A24; color:#A9BCF5; }
`;

function injectMocapBarStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.querySelector('style[data-mocap-bar-styles]')) return;
  document.head.append(h('style', { 'data-mocap-bar-styles': '', text: STYLES }));
}

function paintRgbaSafe(canvas: HTMLCanvasElement, w: number, hgt: number, rgba: Uint8Array): void {
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;
  if (typeof ImageData !== 'undefined' && typeof ctx.putImageData === 'function') {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, hgt), 0, 0);
  } else if (typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function') {
    const img = ctx.createImageData(w, hgt);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);
  }
}

export class MocapKeyposeBar {
  readonly el: HTMLElement;
  readonly sheetCanvas: HTMLCanvasElement;
  readonly cardsEl: HTMLElement;
  readonly statusEl: HTMLElement;
  readonly loopCheckbox: HTMLInputElement;
  readonly cartridgeSelect: HTMLSelectElement;
  readonly extractBtn: HTMLButtonElement;
  readonly bakeBtn: HTMLButtonElement;

  rawFrames: PoseLandmarkFrame[] = [];
  rawFps = 60;
  targetKeys = 8;
  extraction: SakugaKeyposeExtraction | null = null;
  lastSheet: TurntableSheet | null = null;
  selectedKeyIndex = 0;

  private readonly onBakeSheet?: (sheet: unknown) => void;
  private readonly defaultCellSize: number;

  constructor(opts: MocapKeyposeBarOptions = {}) {
    injectMocapBarStyles();
    this.onBakeSheet = opts.onBakeSheet;
    this.defaultCellSize = opts.cellSize ?? 48;

    this.extractBtn = h('button', {
      type: 'button',
      'data-mocap-extract': '',
      text: 'Extract Salient Keyposes (90f -> 8 Keys)',
      onclick: () => this.loadDemoAndExtract({ kind: 'walk', frames: 90, targetKeys: 8 }),
    });

    this.loopCheckbox = h('input', {
      type: 'checkbox',
      'data-mocap-loop': '',
      checked: true,
      onchange: () => this.reExtractIfLoaded(),
    });

    this.cartridgeSelect = h('select', { 'data-mocap-cartridge': '' });
    for (const c of STYLE_CARTRIDGES) {
      this.cartridgeSelect.append(h('option', { value: c.id, text: `${c.shortCode} · ${c.title}` }));
    }
    if (opts.defaultCartridgeId) this.cartridgeSelect.value = opts.defaultCartridgeId;
    else this.cartridgeSelect.value = 'dore_engraving';

    this.bakeBtn = h('button', {
      type: 'button',
      class: 'primary',
      'data-mocap-bake': '',
      text: 'Send to 8-Dir Sprite Sheet',
      onclick: () => this.bake8DirSheet(),
    });

    this.cardsEl = h('div', { class: 'sk-mocap-cards', 'data-mocap-cards': '' });
    this.sheetCanvas = h('canvas', { class: 'sk-mocap-sheet', 'data-mocap-keypose-sheet': '', width: 384, height: 384 });
    this.statusEl = h('div', { class: 'sk-mocap-status', 'data-mocap-status': '', text: 'Ready — extract demo or capture keyposes.' });

    const controls = h(
      'div',
      { class: 'sk-mocap-head' },
      h('h3', { text: 'Mocap Video-to-Keypose Bar · Z-Depth + C1 Loop' }),
      h(
        'div',
        { class: 'row' },
        this.extractBtn,
        h('label', { class: 'row' }, this.loopCheckbox, h('span', { text: 'Seamless C1 Loop' })),
        this.cartridgeSelect,
        this.bakeBtn,
      ),
    );

    this.el = h('section', { class: 'sk-mocap-bar', 'data-mocap-keypose-bar': '' }, controls, this.cardsEl, this.statusEl, this.sheetCanvas);
  }

  loadDemoAndExtract(opts: { kind?: 'walk' | 'spin'; frames?: number; targetKeys?: number } = {}): SakugaKeyposeExtraction {
    const frames = synthPoseLandmarkClip({
      kind: opts.kind ?? 'walk',
      frames: opts.frames ?? 90,
      fps: 60,
      cadenceHz: 1,
    });
    return this.loadLandmarkFrames(frames, { fps: 60, targetKeys: opts.targetKeys ?? 8 });
  }

  loadLandmarkFrames(frames: PoseLandmarkFrame[], opts: { fps?: number; targetKeys?: number } = {}): SakugaKeyposeExtraction {
    this.rawFrames = frames;
    this.rawFps = opts.fps ?? 60;
    this.targetKeys = opts.targetKeys ?? 8;
    const extracted = extractSakugaKeyposes(frames, {
      fps: this.rawFps,
      targetKeys: this.targetKeys,
      loopClip: this.loopCheckbox.checked,
    });
    this.extraction = extracted;
    this.selectedKeyIndex = 0;
    this.renderCards();
    this.updateStatus();
    return extracted;
  }

  setLoopEnabled(loop: boolean): void {
    this.loopCheckbox.checked = loop;
    this.reExtractIfLoaded();
  }

  private reExtractIfLoaded(): void {
    if (this.rawFrames.length > 0) {
      this.loadLandmarkFrames(this.rawFrames, { fps: this.rawFps, targetKeys: this.targetKeys });
    }
  }

  selectKeypose(keyIndex: number): void {
    this.selectedKeyIndex = keyIndex;
    this.renderCards();
  }

  toggleKeypose(keyIndex: number, enabled?: boolean): SakugaKeypose | null {
    const kp = this.extraction?.keyposes.find((k) => k.keyIndex === keyIndex);
    if (!kp) return null;
    kp.enabled = enabled ?? !kp.enabled;
    this.renderCards();
    this.updateStatus();
    return kp;
  }

  cycleHoldWeight(keyIndex: number, weight?: 1 | 2 | 3): SakugaKeypose | null {
    const kp = this.extraction?.keyposes.find((k) => k.keyIndex === keyIndex);
    if (!kp) return null;
    kp.holdWeight = weight ?? (kp.holdWeight === 1 ? 2 : kp.holdWeight === 2 ? 3 : 1);
    this.renderCards();
    return kp;
  }

  bake8DirSheet(cellSize = this.defaultCellSize): TurntableSheet {
    if (!this.extraction) this.loadDemoAndExtract({ kind: 'walk', frames: 90, targetKeys: 8 });
    const ext = this.extraction!;
    const cartridge = this.cartridgeSelect.value || 'dore_engraving';
    const sheet = bakeSakugaKeyposes8Dir(ext, { cellSize, cartridge });
    this.lastSheet = sheet;
    paintRgbaSafe(this.sheetCanvas, sheet.width, sheet.height, sheet.rgba);
    this.statusEl.textContent =
      `Baked ${sheet.cols}x${sheet.rows} (${sheet.width}x${sheet.height}px) · ${sheet.cartridgeId} · ` +
      `foot skate ${fmt(ext.summary.footSkateMm, 2)} mm · seam Δ ${fmt(ext.summary.loopSeamPositionDelta, 4)} · 0 AI px`;
    this.onBakeSheet?.(sheet);
    return sheet;
  }

  private updateStatus(): void {
    if (!this.extraction) return;
    const s = this.extraction.summary;
    const enabledCount = this.extraction.keyposes.filter((k) => k.enabled).length;
    this.statusEl.textContent =
      `${enabledCount}/${this.extraction.keyposes.length} active keys (${s.totalInputFrames}f) · ` +
      `C1 loop ${s.loopClosed ? 'ON' : 'OFF'} (Δ ${fmt(s.loopSeamPositionDelta, 4)}) · ` +
      `skate ${fmt(s.footSkateMm, 2)} mm · bone err ${fmt(s.maxBoneLengthErrorPct, 1)}%`;
  }

  private renderCards(): void {
    clear(this.cardsEl);
    if (!this.extraction) return;
    for (const kp of this.extraction.keyposes) {
      const card = h(
        'div',
        {
          class: `sk-kp-card${kp.keyIndex === this.selectedKeyIndex ? ' selected' : ''}${kp.enabled ? '' : ' disabled'}`,
          'data-keypose-card': String(kp.keyIndex),
          'data-keypose-kind': kp.kind,
          onclick: () => this.selectKeypose(kp.keyIndex),
        },
        h(
          'div',
          { class: 'sk-kp-row' },
          h('span', { class: 'sk-kp-kind', style: `border-left-color:${KIND_BADGE_COLOR[kp.kind]};`, text: kp.kind }),
          h('span', { text: `f${kp.sourceFrame}` }),
        ),
        h(
          'div',
          { class: 'sk-kp-row' },
          h('button', {
            type: 'button',
            'data-keypose-hold': String(kp.keyIndex),
            text: `${kp.holdWeight}x hold`,
            onclick: (ev: Event) => {
              ev.stopPropagation();
              this.cycleHoldWeight(kp.keyIndex);
            },
          }),
          h('button', {
            type: 'button',
            'data-keypose-toggle': String(kp.keyIndex),
            text: kp.enabled ? 'ON' : 'OFF',
            onclick: (ev: Event) => {
              ev.stopPropagation();
              this.toggleKeypose(kp.keyIndex);
            },
          }),
        ),
      );
      this.cardsEl.append(card);
    }
  }
}

export function mountMocapKeyposeBar(host: HTMLElement, opts: MocapKeyposeBarOptions = {}): MocapKeyposeBar {
  const bar = new MocapKeyposeBar(opts);
  host.append(bar.el);
  return bar;
}
