/**
 * Stylus / mouse drawing pad over the Monitor canvas: a non-printing cyan guide canvas (learn-to-draw underlay and
 * key-light compass) under a live ink canvas, plus a floating pen toolbar. Strokes are stored raw and normalized;
 * Craft Assist smooths the preview only and travels with the `SketchDocument` for the consumer to apply.
 */
import {
  CRAFT_ASSIST_DEFAULT,
  SKETCH_GUIDE_MODES,
  clampPercent,
  validateSketchDocument,
  type SketchDocument,
  type SketchGuideMode,
  type SketchLayerKind,
  type SketchPoint,
  type SketchStroke,
} from '@sakugra/contracts';
import { h } from './dom.ts';

export type PadMode = 'form' | 'crease' | 'redline' | 'eraser';

export const PAD_MODE_LABELS: Readonly<Record<PadMode, string>> = { form: 'Sketch 3D Form', crease: 'Crease', redline: 'Redline Fix', eraser: 'Eraser' };

export const GUIDE_LABELS: Readonly<Record<SketchGuideMode, string>> = {
  none: 'Off',
  thirds: 'Rule of Thirds',
  perspective_1pt: '1-Pt Perspective',
  perspective_2pt: '2-Pt Perspective',
  head_loomis: 'Head Proportions',
  figure_gesture: 'Figure Gesture',
};

const PEN: Readonly<Record<Exclude<PadMode, 'eraser'>, { layer: SketchLayerKind; widthPx: number; color: string }>> = {
  form: { layer: 'silhouette', widthPx: 4, color: '#141311' },
  crease: { layer: 'crease', widthPx: 3, color: '#1E3F73' },
  redline: { layer: 'redline_fix', widthPx: 5, color: '#D6361F' },
};

// limits mirror validateSketchDocument, which rejects or truncates past them
const MAX_STROKES = 256;
const MAX_POINTS = 4096;
const ERASE_RADIUS = 0.025;

/** Endpoint-preserving neighbour average; 0 leaves the raw hand untouched. */
export function smoothPoints(points: readonly SketchPoint[], assist: number): SketchPoint[] {
  const k = clampPercent(assist, CRAFT_ASSIST_DEFAULT) / 100;
  let out = points.slice();
  for (let pass = Math.round(k * 4); pass > 0; pass--) {
    out = out.map((p, i) => {
      const a = out[i - 1];
      const b = out[i + 1];
      if (!a || !b) return p;
      const w = 0.6 * k;
      return { ...p, x: p.x * (1 - w) + ((a.x + b.x) / 2) * w, y: p.y * (1 - w) + ((a.y + b.y) / 2) * w };
    });
  }
  return out;
}

export interface SketchPadHost {
  /** Positioned container of the Monitor canvas. */
  stage: HTMLElement;
  /** The Monitor canvas the pad aligns to. */
  target: HTMLCanvasElement;
  lightAz: () => number;
}

export class SketchPadOverlay {
  mode: PadMode = 'form';
  craftAssist = CRAFT_ASSIST_DEFAULT;
  symmetryX = false;
  guideMode: SketchGuideMode = 'none';
  strokes: SketchStroke[] = [];
  open = false;
  /** True while there are edits that were never applied to the stage. */
  dirty = false;
  onApplySketch: (doc: SketchDocument) => void = () => {};
  onOpenChange: (open: boolean) => void = () => {};

  readonly layer: HTMLElement;
  readonly toolbar: HTMLElement;
  readonly guideCanvas = h('canvas', { class: 'skp-guides', 'data-sketch-guides': '', 'aria-hidden': 'true' });
  readonly inkCanvas = h('canvas', { class: 'skp-ink', 'data-sketch-ink': '', 'aria-label': 'Drawing pad' });

  private readonly host: SketchPadHost;
  private history: SketchStroke[][] = [];
  private live: { pointerId: number; t0: number; erase: boolean; points: SketchPoint[] } | null = null;
  private seq = 0;
  private readonly modeBtns = new Map<PadMode, HTMLButtonElement>();
  private readonly assistIn = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(CRAFT_ASSIST_DEFAULT), 'data-sketch-assist': '', 'aria-label': 'Craft Assist' });
  private readonly mirrorBtn = h('button', { type: 'button', 'data-sketch-mirror': '', 'aria-pressed': 'false', text: 'Mirror X' });
  private readonly guidePick = h('select', { 'data-sketch-guide': '', 'aria-label': 'Learn-to-Draw Guides' });

  constructor(host: SketchPadHost) {
    this.host = host;
    this.layer = h('div', { class: 'skp-layer', 'data-sketch-layer': '', hidden: true }, this.guideCanvas, this.inkCanvas);

    const modes = h('div', { class: 'skp-group', role: 'group', 'aria-label': 'Pen mode' });
    for (const m of Object.keys(PAD_MODE_LABELS) as PadMode[]) {
      const b = h('button', { type: 'button', 'data-sketch-mode': m, 'aria-pressed': String(m === this.mode), class: m === this.mode ? 'on' : '', text: PAD_MODE_LABELS[m], onclick: () => this.setMode(m) });
      this.modeBtns.set(m, b);
      modes.append(b);
    }
    for (const g of SKETCH_GUIDE_MODES) this.guidePick.append(h('option', { value: g, text: GUIDE_LABELS[g] }));
    this.assistIn.addEventListener('input', () => ((this.craftAssist = Number(this.assistIn.value)), this.paintInk()));
    this.mirrorBtn.addEventListener('click', () => this.setSymmetry(!this.symmetryX));
    this.guidePick.addEventListener('change', () => this.setGuideMode(this.guidePick.value as SketchGuideMode));

    this.toolbar = h(
      'div',
      { class: 'skp-toolbar', 'data-sketch-toolbar': '', role: 'toolbar', 'aria-label': 'Pen toolbar', hidden: true },
      modes,
      h('label', { class: 'skp-field' }, h('span', { text: 'Craft Assist' }), this.assistIn),
      this.mirrorBtn,
      h('label', { class: 'skp-field' }, h('span', { text: 'Learn-to-Draw Guides' }), this.guidePick),
      h('button', { type: 'button', 'data-sketch-undo': '', text: 'Undo', onclick: () => this.undo() }),
      h('button', { type: 'button', 'data-sketch-clear': '', text: 'Clear', onclick: () => this.clear() }),
      h('button', { type: 'button', class: 'skp-apply', 'data-sketch-apply': '', text: 'Apply to Stage', onclick: () => this.apply() }),
    );
    // keep pen presses on the toolbar away from the stage's split / torch / menu handlers
    this.toolbar.addEventListener('pointerdown', (e) => e.stopPropagation());
    host.stage.append(this.layer, this.toolbar);

    this.inkCanvas.addEventListener('pointerdown', (e) => this.pointerDown(e as PointerEvent));
    this.inkCanvas.addEventListener('pointermove', (e) => this.pointerMove(e as PointerEvent));
    this.inkCanvas.addEventListener('pointerup', (e) => this.pointerUp(e as PointerEvent));
    this.inkCanvas.addEventListener('pointercancel', (e) => this.pointerUp(e as PointerEvent));
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => this.refresh());
      ro.observe(host.stage);
      ro.observe(host.target);
    }
  }

  get isDrawing(): boolean {
    return this.live !== null;
  }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.live = null;
    this.layer.hidden = !open;
    this.toolbar.hidden = !open;
    this.refresh();
    this.onOpenChange(open);
  }

  setMode(mode: PadMode): void {
    this.mode = mode;
    for (const [m, b] of this.modeBtns) {
      b.classList.toggle('on', m === mode);
      b.setAttribute('aria-pressed', String(m === mode));
    }
  }

  setCraftAssist(v: number): void {
    this.craftAssist = clampPercent(v, CRAFT_ASSIST_DEFAULT);
    this.assistIn.value = String(this.craftAssist);
    this.paintInk();
  }

  setSymmetry(on: boolean): void {
    this.symmetryX = on;
    this.mirrorBtn.classList.toggle('on', on);
    this.mirrorBtn.setAttribute('aria-pressed', String(on));
    this.paintInk();
  }

  setGuideMode(mode: SketchGuideMode): void {
    if (!SKETCH_GUIDE_MODES.includes(mode)) return;
    this.guideMode = mode;
    this.guidePick.value = mode;
    this.paintGuides();
  }

  undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.strokes = prev;
    this.dirty = true;
    this.paintInk();
  }

  clear(): void {
    if (!this.strokes.length) return;
    this.commit([]);
  }

  /** Replace the pad with an incoming document (undoable). */
  load(doc: SketchDocument): void {
    this.commit(doc.strokes.slice());
    this.dirty = false;
    this.setCraftAssist(doc.craftAssist);
    this.setSymmetry(doc.symmetryX);
    this.setGuideMode(doc.guideMode);
  }

  document(): SketchDocument | null {
    return validateSketchDocument({
      width: this.host.target.width,
      height: this.host.target.height,
      craftAssist: this.craftAssist,
      symmetryX: this.symmetryX,
      guideMode: this.guideMode,
      strokes: this.strokes,
    });
  }

  apply(): SketchDocument | null {
    const doc = this.document();
    if (!doc) return null;
    this.dirty = false;
    this.onApplySketch(doc);
    return doc;
  }

  /** Re-align over the Monitor canvas and repaint both layers. */
  refresh(): void {
    if (!this.open) return;
    const t = this.host.target;
    const w = t.offsetWidth;
    const hh = t.offsetHeight;
    Object.assign(this.layer.style, { left: `${t.offsetLeft}px`, top: `${t.offsetTop}px`, width: `${w}px`, height: `${hh}px` });
    const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    for (const c of [this.guideCanvas, this.inkCanvas]) {
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(hh * dpr));
    }
    this.paintGuides();
    this.paintInk();
  }

  private commit(next: SketchStroke[]): void {
    this.history.push(this.strokes);
    if (this.history.length > 64) this.history.shift();
    this.strokes = next;
    this.dirty = true;
    this.paintInk();
  }

  private point(e: PointerEvent, t0: number): SketchPoint | null {
    const r = this.inkCanvas.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
      pressure: e.pressure > 0 ? Math.min(1, e.pressure) : 0.5,
      ...(e.pointerType === 'pen' ? { tiltX: e.tiltX || 0, tiltY: e.tiltY || 0 } : {}),
      tMs: Math.max(0, Math.round(e.timeStamp - t0)),
    };
  }

  private pointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    // one pointer at a time (palm rejection); button 5 is a stylus eraser tip
    if (this.live || (e.button !== 0 && e.button !== 5)) return;
    const erase = this.mode === 'eraser' || e.button === 5;
    if (!erase && this.strokes.length >= MAX_STROKES) return;
    const p = this.point(e, e.timeStamp);
    if (!p) return;
    this.inkCanvas.setPointerCapture?.(e.pointerId);
    this.live = { pointerId: e.pointerId, t0: e.timeStamp, erase, points: [p] };
    if (erase) this.eraseAt(p);
    else this.paintInk();
  }

  private pointerMove(e: PointerEvent): void {
    e.stopPropagation();
    const live = this.live;
    if (!live || e.pointerId !== live.pointerId) return;
    const coalesced = e.getCoalescedEvents?.();
    for (const ev of coalesced?.length ? coalesced : [e]) {
      const p = this.point(ev, live.t0);
      if (!p) continue;
      if (live.erase) this.eraseAt(p);
      else if (live.points.length < MAX_POINTS) live.points.push(p);
    }
    if (!live.erase) this.paintInk();
  }

  private pointerUp(e: PointerEvent): void {
    e.stopPropagation();
    const live = this.live;
    if (!live || e.pointerId !== live.pointerId) return;
    this.live = null;
    if (live.erase || this.mode === 'eraser') return;
    const pen = PEN[this.mode];
    const a = live.points[0];
    const b = live.points[live.points.length - 1];
    const closed = live.points.length >= 8 && Math.hypot(a.x - b.x, a.y - b.y) < 0.04;
    this.commit([...this.strokes, { id: `pad_${Date.now().toString(36)}_${this.seq++}`, layer: pen.layer, closed, widthPx: pen.widthPx, points: live.points }]);
  }

  /** Whole-stroke eraser; with Mirror X the reflected copy erases its source stroke. */
  private eraseAt(p: SketchPoint): void {
    const hit = (q: SketchPoint): boolean => Math.hypot(q.x - p.x, q.y - p.y) < ERASE_RADIUS || (this.symmetryX && Math.hypot(1 - q.x - p.x, q.y - p.y) < ERASE_RADIUS);
    const next = this.strokes.filter((s) => !s.points.some(hit));
    if (next.length !== this.strokes.length) this.commit(next);
  }

  private paintInk(): void {
    const c = this.inkCanvas;
    const g = this.open ? c.getContext('2d') : null;
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    const scale = c.width / Math.max(1, this.host.target.offsetWidth);
    g.lineCap = g.lineJoin = 'round';
    const draw = (points: readonly SketchPoint[], color: string, widthPx: number): void => {
      const pts = smoothPoints(points, this.craftAssist);
      for (const mirrored of this.symmetryX ? [false, true] : [false]) {
        g.strokeStyle = color;
        // a rag halo keeps ink readable over dark plates
        for (const [halo, extra] of [[true, 2], [false, 0]] as const) {
          g.strokeStyle = halo ? 'rgba(247, 243, 234, 0.8)' : color;
          for (let i = 0; i < pts.length; i++) {
            const a = pts[Math.max(0, i - 1)];
            const b = pts[i];
            g.lineWidth = (widthPx * (0.4 + b.pressure * 1.2) + extra) * scale;
            g.beginPath();
            g.moveTo((mirrored ? 1 - a.x : a.x) * c.width, a.y * c.height);
            g.lineTo((mirrored ? 1 - b.x : b.x) * c.width, b.y * c.height);
            g.stroke();
          }
        }
      }
    };
    for (const s of this.strokes) {
      const pen = Object.values(PEN).find((x) => x.layer === s.layer);
      draw(s.points, pen?.color ?? '#141311', s.widthPx);
    }
    if (this.live && !this.live.erase && this.mode !== 'eraser') draw(this.live.points, PEN[this.mode].color, PEN[this.mode].widthPx);
  }

  private paintGuides(): void {
    const c = this.guideCanvas;
    const g = this.open ? c.getContext('2d') : null;
    if (!g) return;
    const w = c.width;
    const hh = c.height;
    g.clearRect(0, 0, w, hh);
    g.strokeStyle = g.fillStyle = 'rgba(0, 190, 214, 0.8)';
    g.lineWidth = Math.max(1, w / 640);
    const line = (x0: number, y0: number, x1: number, y1: number): void => {
      g.beginPath();
      g.moveTo(x0 * w, y0 * hh);
      g.lineTo(x1 * w, y1 * hh);
      g.stroke();
    };
    const ellipse = (x: number, y: number, rx: number, ry: number): void => {
      g.beginPath();
      g.ellipse(x * w, y * hh, rx * w, ry * hh, 0, 0, Math.PI * 2);
      g.stroke();
    };
    if (this.guideMode === 'thirds') {
      for (const t of [1 / 3, 2 / 3]) {
        line(t, 0, t, 1);
        line(0, t, 1, t);
      }
    } else if (this.guideMode === 'perspective_1pt') {
      line(0, 0.5, 1, 0.5);
      for (let i = 0; i <= 8; i++) {
        line(0.5, 0.5, i / 8, 0);
        line(0.5, 0.5, i / 8, 1);
      }
    } else if (this.guideMode === 'perspective_2pt') {
      line(0, 0.45, 1, 0.45);
      for (let i = 0; i <= 8; i++) {
        for (const vx of [0.02, 0.98]) line(vx, 0.45, 1 - vx, i / 8);
      }
    } else if (this.guideMode === 'head_loomis') {
      const ry = 0.3;
      const rx = (ry * hh) / w;
      ellipse(0.5, 0.42, rx, ry);
      line(0.5, 0.08, 0.5, 0.92);
      for (const y of [0.22, 0.42, 0.62, 0.82]) line(0.5 - rx, y, 0.5 + rx, y);
      line(0.5 - rx, 0.42, 0.5, 0.82);
      line(0.5 + rx, 0.42, 0.5, 0.82);
    } else if (this.guideMode === 'figure_gesture') {
      for (let i = 0; i <= 8; i++) line(0.4, 0.06 + i * 0.11, 0.6, 0.06 + i * 0.11);
      ellipse(0.5, 0.115, (0.045 * hh) / w, 0.055);
      g.beginPath();
      g.moveTo(0.5 * w, 0.17 * hh);
      g.bezierCurveTo(0.56 * w, 0.4 * hh, 0.44 * w, 0.6 * hh, 0.5 * w, 0.94 * hh);
      g.stroke();
    }
    // key-light compass, seen from above: bottom of the dial is the camera
    const az = (this.host.lightAz() * Math.PI) / 180;
    const r = Math.min(w, hh) * 0.06;
    const cx = w - r * 1.7;
    const cy = r * 1.7;
    const lx = cx + Math.sin(az) * r;
    const ly = cy + Math.cos(az) * r;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.moveTo(lx, ly);
    g.lineTo(cx, cy);
    g.stroke();
    g.beginPath();
    g.arc(lx, ly, r * 0.22, 0, Math.PI * 2);
    g.fill();
    g.font = `${Math.max(9, Math.round(r * 0.45))}px sans-serif`;
    g.textAlign = 'center';
    g.fillText(`Key ${this.host.lightAz()}°`, cx, cy + r * 1.6);
  }
}
