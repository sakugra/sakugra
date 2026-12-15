/**
 * Pieces shared by the workspaces: parameter controls, the live true-pixel sheet, the
 * enlarged focus view and the job status table.
 */
import { DIRS_8 } from '@sakugra/contracts';
import { EXPLAIN_TEXEL_SOURCE, occlusionGroupName, partClassName, type TexelExplanation } from '../adapters/explainTexel.ts';
import { FLOOR_TONES, enlargeCell, indexedCell, paletteOf } from '../adapters/plates.ts';
import { type ParamSpec } from '../registry.ts';
import { clear, drawRgba, fmt, h, pixelCanvas, type Child } from './dom.ts';
import { type Studio } from './studio.ts';

/** Engineering read-outs behind a closed disclosure: still in the DOM (and in `textContent`) for the tests. */
export const telemetry = (summary: string, ...children: Child[]): HTMLDetailsElement => h('details', { class: 'telemetry-disclosure' }, h('summary', { text: summary }), ...children);

/** One control for one recipe parameter. Anatomy factors show the widths they produce in texels. */
export function paramRow(studio: Studio, spec: ParamSpec): HTMLElement {
  const row = h('div', { class: 'param' });
  if (spec.kind === 'number') {
    const input = h('input', { type: 'range', min: String(spec.min ?? 0), max: String(spec.max ?? 1), step: String(spec.step ?? 0.01), 'data-param': spec.key });
    const value = h('span', { 'data-value': spec.key });
    const readout = spec.widths_m ? h('div', { class: 'readout', 'data-readout': spec.key }) : null;
    const sync = (): void => {
      const v = studio.params[spec.key] as number;
      if (document.activeElement !== input) input.value = String(v);
      value.textContent = spec.widths_m ? `x${fmt(v, 2)}` : String(v);
      if (readout && spec.widths_m) {
        const mpt = studio.planned?.metres_per_texel;
        readout.textContent = mpt ? spec.widths_m.map((w) => `${w.label} ${fmt((w.width_m * v) / mpt, 1)} tx`).join('   ') : 'texel widths: waiting for the first render';
      }
    };
    input.addEventListener('input', () => studio.setParam(spec.key, Number(input.value)));
    studio.on(['params', 'planned'], sync);
    sync();
    row.append(h('label', { text: spec.label }), input, value);
    if (readout) row.append(readout);
  } else if (spec.kind === 'boolean') {
    const input = h('input', { type: 'checkbox', 'data-param': spec.key });
    const sync = (): void => {
      input.checked = studio.params[spec.key] === true;
    };
    input.addEventListener('change', () => studio.setParam(spec.key, input.checked));
    studio.on('params', sync);
    sync();
    row.append(h('label', { style: 'grid-column:1 / -1' }, input, spec.label));
  } else if (spec.kind === 'choice') {
    const input = h('select', { 'data-param': spec.key }, ...(spec.choices ?? []).map((c) => h('option', { value: c, text: c })));
    const sync = (): void => {
      input.value = String(studio.params[spec.key]);
    };
    input.addEventListener('change', () => studio.setParam(spec.key, input.value));
    studio.on('params', sync);
    sync();
    row.append(h('label', { text: spec.label }), input);
  } else {
    const value = h('span', { class: 'muted', 'data-value': spec.key });
    const sync = (): void => {
      value.textContent = String(studio.params[spec.key]) || '(none)';
    };
    studio.on('params', sync);
    sync();
    row.append(h('label', { text: spec.label }), value);
  }
  return row;
}

/** Controls for every parameter of the current recipe in the given groups; rebuilt when the recipe changes. */
export function paramGroup(studio: Studio, groups: ParamSpec['group'][], skip: string[] = []): HTMLElement {
  const box = h('div', { 'data-params': groups.join(',') });
  let built = '';
  const build = (): void => {
    const key = `${studio.recipeId}|${studio.specs.length}`;
    if (built === key) return;
    built = key;
    clear(box);
    const specs = studio.specs.filter((s) => groups.includes(s.group) && !skip.includes(s.key));
    if (specs.length === 0) box.append(h('div', { class: 'muted', text: 'this recipe has no such parameters' }));
    for (const s of specs) box.append(paramRow(studio, s));
  };
  studio.on(['info', 'params'], build);
  build();
  return box;
}

/** The whole sheet at true pixels (1x data, integer CSS enlargement), filled in cell by cell while the job runs. */
export class SheetView {
  readonly el: HTMLElement;
  readonly canvas = pixelCanvas('sheet');
  private readonly over = h('canvas', { class: 'over' });
  private readonly labels = h('div', { class: 'muted', style: 'flex:0 0 22px' });
  private scale: number;
  private drawn = new WeakSet<Uint8Array>();
  private readonly studio: Studio;

  constructor(studio: Studio, scale = 2) {
    this.studio = studio;
    this.scale = scale;
    const pick = h('select', { 'data-control': 'sheet-scale' }, ...[1, 2, 3].map((s) => h('option', { value: String(s), text: `${s}x`, selected: s === scale })));
    pick.addEventListener('change', () => {
      this.scale = Number(pick.value);
      this.layout();
    });
    this.canvas.addEventListener('click', (e) => {
      const at = this.cellAt(e);
      if (at) studio.setFocus(at[0], at[1]);
    });
    this.el = h('div', {}, h('div', { class: 'row', style: 'margin-bottom:4px' }, h('label', {}, 'zoom', pick), h('span', { class: 'muted', text: 'click a cell to focus it' })), h('div', { class: 'row', style: 'align-items:flex-start;flex-wrap:nowrap' }, this.labels, h('div', { class: 'stack', style: 'flex:0 0 auto' }, this.canvas, this.over)));
    studio.on('planned', () => this.reset());
    studio.on('cell', () => this.paint());
    studio.on('focus', () => this.mark());
    this.reset();
  }

  /** [row, col] of the sheet cell under a pointer event, or null. */
  cellAt(e: MouseEvent): [number, number] | null {
    const p = this.studio.planned;
    if (!p) return null;
    const r = this.canvas.getBoundingClientRect();
    const row = Math.floor(((e.clientY - r.top) / r.height) * 8);
    const col = Math.floor(((e.clientX - r.left) / r.width) * p.columns);
    return row >= 0 && row < 8 && col >= 0 && col < p.columns ? [row, col] : null;
  }

  private reset(): void {
    const p = this.studio.planned;
    if (!p) return;
    const [W, H] = p.cell;
    this.canvas.width = W * p.columns;
    this.canvas.height = H * 8;
    this.drawn = new WeakSet();
    this.layout();
    this.paint();
  }

  private layout(): void {
    const p = this.studio.planned;
    if (!p) return;
    const [W, H] = p.cell;
    const s = this.scale;
    for (const c of [this.canvas, this.over]) {
      c.style.width = `${W * p.columns * s}px`;
      c.style.height = `${H * 8 * s}px`;
    }
    this.over.width = W * p.columns * s;
    this.over.height = H * 8 * s;
    clear(this.labels);
    for (const d of DIRS_8) this.labels.append(h('div', { style: `height:${H * s}px`, text: d }));
    this.mark();
  }

  private paint(): void {
    const p = this.studio.planned;
    if (!p) return;
    const [W, H] = p.cell;
    const ctx = this.canvas.getContext('2d')!;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < p.columns; col++) {
        const rgba = this.studio.cell(row, col);
        if (!rgba || this.drawn.has(rgba)) continue;
        this.drawn.add(rgba);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), W, H), col * W, row * H);
      }
    }
  }

  private mark(): void {
    const p = this.studio.planned;
    if (!p) return;
    const [W, H] = p.cell;
    const s = this.scale;
    const ctx = this.over.getContext('2d')!;
    ctx.clearRect(0, 0, this.over.width, this.over.height);
    ctx.strokeStyle = '#d8b25a';
    ctx.lineWidth = 1;
    ctx.strokeRect(this.studio.focus.col * W * s + 0.5, this.studio.focus.row * H * s + 0.5, W * s - 1, H * s - 1);
  }
}

/** The focus cell enlarged on a floor tone: the kernel's own view while the job streams, the same crop afterwards. */
export class FocusView {
  readonly el: HTMLElement;
  private readonly canvas = pixelCanvas('focus-view');
  private readonly caption = h('div', { class: 'muted' });
  private readonly studio: Studio;
  private readonly scale: number;

  constructor(studio: Studio, scale = 12) {
    this.studio = studio;
    this.scale = scale;
    this.el = h('div', {}, this.caption, h('div', { class: 'scroll', style: 'max-height:100%' }, this.canvas));
    studio.on(['view', 'focus', 'done'], () => this.paint());
    this.paint();
  }

  private paint(): void {
    const { studio } = this;
    const p = studio.planned;
    if (!p) return;
    const { row, col } = studio.focus;
    const v = studio.view;
    if (v && v.row === row && v.col === col && v.scale === this.scale && !studio.done) {
      drawRgba(this.canvas, v.w, v.h, v.rgba);
      this.caption.textContent = `${DIRS_8[row]} frame ${col}, ${v.scale}x (streamed by the kernel)`;
      return;
    }
    const rgba = studio.cell(row, col);
    if (!rgba) return;
    // the same enlargement the kernel streams (pixel-renderer contactSheet of one cell), from the cell the page holds
    const palette = paletteOf(p.palette, p.palette_id);
    const big = enlargeCell(indexedCell({ w: p.cell[0], h: p.cell[1], rgba }, palette), palette, this.scale, FLOOR_TONES[1]);
    drawRgba(this.canvas, big.w, big.h, big.rgba);
    this.caption.textContent = `${DIRS_8[row]} frame ${col}, ${this.scale}x (pixel-renderer contactSheet)`;
  }
}

/** Texel Inspector body: palette swatch, the explanation table and its source behind the telemetry disclosure. */
export function texelView(t: TexelExplanation, row: number, col: number, pal: readonly string[]): HTMLElement[] {
  const hex = t.index === null ? '' : (pal[t.index] ?? '');
  const table = h('table', { class: 'kv' });
  const line = (k: string, v: string): void => {
    table.append(h('tr', {}, h('th', { text: k }), h('td', { 'data-field': k, text: v })));
  };
  line('texel', `${t.x},${t.y} of ${DIRS_8[row]} frame ${col}`);
  line('kind', t.kind);
  line('part', t.part < 0 ? '-' : `${t.part} (${occlusionGroupName(t.occlusion_group)})`);
  line('material', t.material_name ? `${t.material_name}${t.shading ? `, ramp step ${t.shading.step} of ${t.shading.steps}, tone ${fmt(t.shading.tone, 3)}` : ''}` : '-');
  line('colour', t.index === null ? 'transparent' : `palette index ${t.index}, #${hex}`);
  line('coverage', `${t.coverage.samples}/64 sub-samples (${t.coverage.needed} needed: ${t.coverage.opaque ? 'opaque' : 'not opaque'})`);
  line('candidates', t.candidates.length ? t.candidates.map((c) => `part ${c.part} ${partClassName(c.part_class)}: ${c.samples} x ${c.class_weight} = ${fmt(c.score, 1)}`).join('; ') : '-');
  line('normal', t.normal.raw ? `${t.normal.raw.map((n) => fmt(n, 2)).join(', ')}  (sheet rgb ${t.normal.encoded.join(', ')}${t.normal.neutral ? ', neutral' : ''})` : `-  (sheet rgb ${t.normal.encoded.join(', ')})`);
  line('depth', t.depth === null ? '-' : `${fmt(t.depth, 2)} tx`);
  line('emission', t.emission === null ? '-' : `palette index ${t.emission}`);
  line('ink', t.ink.length ? t.ink.map((p) => `${p.side}: D ${fmt(p.d_guided, 2)} vs tau ${fmt(p.tau, 2)}, marks ${p.marks}`).join('; ') : '-');
  line('rules', t.rules.length ? t.rules.join(', ') : '-');
  line('history', t.history.length ? t.history.map((s) => `${s.pass}: ${s.kind}${s.index === null ? '' : ` ${s.index}`}`).join(' > ') : '-');
  line('why', t.why.join(' '));
  const swatch = t.index !== null && hex ? h('span', { class: 'texel-swatch', style: `background:#${hex}` }) : null;
  // the only `.note` in the inspector: the e2e tests read it
  return [...(swatch ? [swatch] : []), table, telemetry('Details / Telemetry', h('div', { class: 'note', text: `Source: ${EXPLAIN_TEXEL_SOURCE}.` }))];
}

/** Job read-out: stage, timing, the canonical reference and the SHA-256 of every exported file. */
export function jobTable(studio: Studio): HTMLElement {
  const box = h('div', { 'data-job': '' });
  const paint = (): void => {
    clear(box);
    const d = studio.done;
    const t = h('table', { class: 'kv' });
    const raw = h('table', { class: 'kv' });
    const line = (k: string, v: string, cls = '', into = t): void => {
      into.append(h('tr', {}, h('th', { text: k }), h('td', { class: cls, text: v })));
    };
    line('recipe', studio.ref, 'mono', raw);
    line('stage', studio.error ? `error: ${studio.error}` : studio.stage === 'cells' ? `cells ${studio.progress[0]}/${studio.progress[1]}` : studio.stage, studio.error ? 'bad' : '');
    if (d) {
      line('ran in', `${d.scope}, ${Math.round(d.ms)} ms (plan ${Math.round(d.ms_plan)}, cells ${Math.round(d.ms_cells)}, export ${Math.round(d.ms_export)})`);
      line('live cells', d.cells_match_export ? `${d.cells} streamed, all equal to the exported sheet` : 'DIFFER from the exported sheet', d.cells_match_export ? 'ok' : 'bad');
      line('export dir', d.dir);
      for (const name of Object.keys(d.hashes)) raw.append(h('tr', {}, h('th', { text: name }), h('td', { class: 'hash', 'data-hash': name, text: d.hashes[name] })));
    }
    box.append(t, telemetry('Recipe & SHA-256', raw));
  };
  studio.on(['status', 'done', 'planned'], paint);
  paint();
  return box;
}
