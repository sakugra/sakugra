/**
 * Mocap & Curve Lab.
 *
 * For a recipe built on mocap-bridge `runPipeline` (`mocap_walk`) it draws the raw (stage 4)
 * and filtered (stage 5) end-effector curves, the picked keys and the stage diagnostics, and
 * its key edits are mocap-bridge key overrides: drag a key handle sideways to move the key,
 * double-click the plot to pin a key at that tick, pick a duration to retime one. The edits
 * become the recipe's `ko` parameter and are applied by `applyKeyOverrides`.
 *
 * For the tracer (a synthetic dense walk with no capture) it draws the one curve there is
 * and says that there is no raw curve; dragging a key handle up or down sets the tracer's own
 * `ov` pose override.
 *
 * Either way the edit is a recipe parameter, so the edited clip is what the Render Kernel
 * Worker renders and what the CLI reproduces.
 *
 * The H4 panel runs mocap-bridge Slice H4 in the lab: pick a synthetic walk / spin or load a
 * Pose+Hand capture, retarget it with foot locking onto the rig-core humanoid, bake the
 * 8-direction Verlet turntable sheet through any style cartridge, and read the pin telemetry
 * (mm skate, contacts, yaw span) and the seam metrics next to the sheet.
 */
import { DIRS_8, FLOOR_TONES, STYLE_CARTRIDGES, encodePng, sha256Hex } from '@sakugra/contracts';
import { bake8DirMocapSpriteSheet, retargetPoseSequenceToHumanoid, synthPoseLandmarkClip, type PoseLandmarkFrame } from '@sakugra/mocap-bridge';
import { HeroHandActor, computeHandPinchSocket } from '@sakugra/rig-core';
import type { BinAsset } from './assetBin.ts';
import { KEY_OVERRIDES_SOURCE, formatKeyOverrides, parseKeyOverrides, type KeyOverride } from '../adapters/keyOverrides.ts';
import { MOCAP_PIPELINE_SOURCE, contactSpans, curvesFor, denseCurves, type CurveSet } from '../adapters/mocapPipeline.ts';
import { frameAt } from '../adapters/ringGif.ts';
import { OVERRIDE_MAX_RAD, formatPoseOverrides, parsePoseOverrides, type PoseOverride } from '../tracerOverrides.ts';
import { clear, drawRgba, fmt, h, panel, pixelCanvas, toBase64 } from './dom.ts';
import { jobTable, paramGroup } from './parts.ts';
import { type Studio } from './studio.ts';

/** A loaded Pose+Hand capture for the H4 turntable. */
interface H4Capture {
  name: string;
  fps: number;
  frames: PoseLandmarkFrame[];
  handR: (ArrayLike<number>[] | null)[];
}

const PAD_L = 44;
const PAD_R = 10;
const PAD_T = 12;
const PAD_B = 22;
const HANDLE_R = 6;

export interface KeyHandle {
  key: number;
  x: number;
  y: number;
  /** Value of the curve at the key (rad for the tracer, metres for a pipeline recipe). */
  value: number;
  tick: number;
  overridden: boolean;
}

export class CurveLabWorkspace {
  readonly id = 'curves';
  readonly title = 'Mocap & Curve Lab';
  readonly el: HTMLElement;
  private readonly studio: Studio;
  private readonly curve = h('canvas', { class: 'curve', 'data-canvas': 'curve', height: 300 });
  private readonly contacts = h('canvas', { class: 'curve', 'data-canvas': 'contacts', height: 54 });
  private readonly channels = h('div', { class: 'list', 'data-channels': '' });
  private readonly ovList = h('div', { 'data-overrides': '' });
  private readonly ovSource = h('div', { class: 'note', 'data-overrides-source': '' });
  private readonly pipelineBox = h('div', { 'data-pipeline': '' });
  private readonly player = pixelCanvas('curve-player');
  private readonly legend = h('div', { class: 'row muted', 'data-legend': '' });
  private channel = 'hip_l';
  private drag: { key: number; value: number; tick: number } | null = null;
  private yMin = -1.2;
  private yMax = 1.2;
  private timer: ReturnType<typeof setInterval> | null = null;
  private t0 = 0;
  // Slice H4: foot-locked retarget + 8-direction Verlet turntable, baked in the lab.
  private readonly h4Clip = h('select', { 'data-h4-clip': '' }, h('option', { value: 'walk', text: 'Synthetic walk' }), h('option', { value: 'spin', text: 'Synthetic 360 spin' }));
  private readonly h4Cart = h('select', { 'data-h4-cartridge': '' }, ...STYLE_CARTRIDGES.map((c) => h('option', { value: c.id, text: `${c.shortCode.split(' ')[0]} ${c.title}` })));
  private readonly h4Cell = h('select', { 'data-h4-cell': '' }, ...[64, 96, 128].map((c) => h('option', { value: String(c), text: `${c} px` })));
  private readonly h4Stats = h('div', { class: 'note', 'data-h4-telemetry': '' });
  private readonly h4Sheet = pixelCanvas('h4-sheet');
  private h4Capture: H4Capture | null = null;
  private lastH4Sheet: { width: number; height: number; rgba: Uint8Array } | null = null;

  constructor(studio: Studio) {
    this.studio = studio;
    this.player.style.background = `#${FLOOR_TONES[1]}`;
    const left = h('div', { class: 'col' }, panel('channels', 'Channels', this.channels), panel('motion', 'Keys', paramGroup(studio, ['motion'], ['ov', 'ko'])), panel('overrides', 'Key overrides', this.ovList, this.ovSource));
    const centre = h(
      'div',
      { class: 'col' },
      panel('curve', 'Channel curve and keys', this.legend, this.curve),
      panel('contacts', 'Foot contact per key', this.contacts),
      panel('pipeline', 'Capture pipeline', this.pipelineBox, h('div', { class: 'note', text: `Source: ${MOCAP_PIPELINE_SOURCE}.` })),
    );
    this.h4Sheet.style.maxWidth = '100%';
    this.h4Cart.value = 'dreamscape_sunlit_portal';
    const h4File = h('input', { type: 'file', accept: '.json,application/json', 'data-h4-file': '', onchange: () => void this.h4Load(h4File) });
    const h4 = panel(
      'h4',
      'Foot-locked turntable (H4)',
      h('div', { class: 'row' }, this.h4Clip, this.h4Cell),
      h('div', { class: 'row' }, this.h4Cart),
      h('div', { class: 'row' }, h4File, h('button', { text: 'Retarget + bake 8 dirs', 'data-h4-bake': '', onclick: () => this.h4Bake() }), h('button', { text: 'Send Keypose Sheet to Bin', 'data-mocap-to-bin': '', onclick: () => this.sendKeyposeSheetToBin() })),
      this.h4Stats,
      this.h4Sheet,
    );
    const right = h('div', { class: 'col' }, panel('player', 'Result (focus direction, true pixels 4x)', this.player), h4, panel('job', 'Job', jobTable(studio)));
    this.el = h('div', { class: 'workspace', 'data-workspace': this.id, style: 'grid-template-columns: 250px minmax(0, 1fr) 400px' }, left, centre, right);

    this.curve.addEventListener('pointerdown', (e) => this.pointer(e, 'down'));
    this.curve.addEventListener('pointermove', (e) => this.pointer(e, 'move'));
    this.curve.addEventListener('pointerup', (e) => this.pointer(e, 'up'));
    this.curve.addEventListener('pointercancel', (e) => this.pointer(e, 'up'));
    this.curve.addEventListener('dblclick', (e) => this.pinAt(e));
    studio.on(['planned', 'params', 'status'], () => this.refresh());
    window.addEventListener('resize', () => this.paint());
  }

  show(): void {
    this.refresh();
    this.t0 = performance.now();
    this.timer ??= setInterval(() => this.tick(), 40);
  }

  hide(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** `pipeline` when the recipe on the bench came out of mocap-bridge runPipeline, `dense` for a dense-track recipe, else `none`. */
  get mode(): 'pipeline' | 'dense' | 'none' {
    const pv = this.studio.planned?.preview;
    return pv?.pipeline ? 'pipeline' : pv?.dense_source ? 'dense' : 'none';
  }

  /** The curves of the current channel, or null. */
  curveSet(): CurveSet | null {
    const pv = this.studio.planned?.preview;
    if (!pv) return null;
    try {
      if (pv.pipeline) return curvesFor(pv.pipeline, this.channel);
      if (pv.dense_source) return denseCurves(pv.dense_source, this.channel);
    } catch {
      return null;
    }
    return null;
  }

  // ------------------------------------------------------------------ overrides

  private poseOverrides(): PoseOverride[] {
    try {
      return parsePoseOverrides(String(this.studio.params.ov ?? ''));
    } catch {
      return [];
    }
  }

  private setPoseOverrides(list: PoseOverride[]): void {
    if (this.studio.spec('ov')) this.studio.setParam('ov', formatPoseOverrides(list));
  }

  /** The mocap-bridge key overrides on the bench (the `ko` parameter). */
  keyOverrides(): KeyOverride[] {
    try {
      return parseKeyOverrides(String(this.studio.params.ko ?? ''));
    } catch {
      return [];
    }
  }

  setKeyOverrides(list: KeyOverride[]): void {
    if (this.studio.spec('ko')) this.studio.setParam('ko', formatKeyOverrides(list));
  }

  private refresh(): void {
    const pv = this.studio.planned?.preview;
    const names = pv?.pipeline ? Object.keys(pv.pipeline.channels) : pv?.dense_source ? Object.keys(pv.dense_source.channels) : [];
    clear(this.channels);
    if (names.length === 0) this.channels.append(h('div', { class: 'muted', text: this.studio.planned ? 'this recipe has no curves to show' : 'waiting for the first render' }));
    else {
      if (!names.includes(this.channel)) this.channel = names.find((n) => n.endsWith('.y')) ?? names[0];
      const ov = this.poseOverrides();
      for (const name of names) {
        const n = ov.filter((o) => o.channel === name).length;
        this.channels.append(h('button', { 'data-channel': name, class: name === this.channel ? 'on' : '', text: n ? `${name}  (${n} overridden)` : name, onclick: () => this.pick(name) }));
      }
    }
    this.paintOverrides();
    this.paintPipeline();
    this.paint();
  }

  private paintOverrides(): void {
    clear(this.ovList);
    const pv = this.studio.planned?.preview;
    if (this.studio.spec('ko')) {
      this.ovSource.textContent = `Source: ${KEY_OVERRIDES_SOURCE}. Drag a key sideways to move it, double-click the plot to pin a key, pick a duration to retime.`;
      const list = this.keyOverrides();
      if (this.studio.error) this.ovList.append(h('div', { class: 'bad', 'data-override-error': '', text: `not applied: ${this.studio.error}` }));
      if (list.length === 0) this.ovList.append(h('div', { class: 'muted', text: 'none: every key is where the picker put it' }));
      else {
        const t = h('table', {});
        list.forEach((o, i) => {
          const text = o.kind === 'pin' ? `pin a key at tick ${o.tick}` : o.kind === 'move' ? `move key ${o.key} to tick ${o.to_tick}` : `hold key ${o.key} for ${o.rel_duration}`;
          t.append(h('tr', { 'data-override': formatKeyOverrides([o]) }, h('td', { text }), h('td', {}, h('button', { text: 'x', title: 'remove this override', onclick: () => this.setKeyOverrides(list.filter((_, j) => j !== i)) }))));
        });
        this.ovList.append(t, h('button', { 'data-action': 'clear-overrides', text: 'Remove all', onclick: () => this.setKeyOverrides([]) }));
      }
      if (pv?.pipeline) {
        const keys = h('table', { 'data-keys': '' });
        pv.pipeline.keys.forEach((k, i) => {
          // the key's own duration is always one of the choices, so the picker never shows a value the clip does not have
          const durations = [...new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, k.rel_duration])].sort((a, b) => a - b);
          const sel = h('select', { 'data-retime': String(i) }, ...durations.map((d) => h('option', { value: String(d), text: String(d), selected: d === k.rel_duration })));
          sel.addEventListener('change', () => this.setKeyOverrides([...this.keyOverrides().filter((o) => !(o.kind === 'retime' && o.key === i)), { kind: 'retime', key: i, rel_duration: Number(sel.value) }]));
          keys.append(h('tr', { 'data-key': String(i) }, h('td', { text: `key ${i}` }), h('td', { text: `tick ${k.tick}` }), h('td', { text: k.moved ? 'moved' : k.pinned ? `pinned (${k.reason})` : 'picked' }), h('td', {}, 'hold ', sel)));
        });
        this.ovList.append(keys);
      }
      return;
    }
    if (this.studio.spec('ov')) {
      this.ovSource.textContent = 'Source: the tracer recipe\'s own pose override (its ov parameter): one joint angle of the synthetic walk at one key. Drag a key handle up or down.';
      const ov = this.poseOverrides();
      if (ov.length === 0) this.ovList.append(h('div', { class: 'muted', text: 'none: every key is the picked sample' }));
      else {
        const t = h('table', {});
        for (const o of ov) {
          t.append(h('tr', { 'data-override': `${o.channel}:${o.key}` }, h('td', { text: o.channel }), h('td', { text: `key ${o.key}` }), h('td', { text: `${fmt(o.value, 3)} rad` }), h('td', {}, h('button', { text: 'x', title: 'remove this override', onclick: () => this.setPoseOverrides(ov.filter((x) => x !== o)) }))));
        }
        this.ovList.append(t, h('button', { 'data-action': 'clear-overrides', text: 'Remove all', onclick: () => this.setPoseOverrides([]) }));
      }
      return;
    }
    this.ovSource.textContent = '';
    this.ovList.append(h('div', { class: 'na', text: 'this recipe takes no key overrides' }));
  }

  private paintPipeline(): void {
    clear(this.pipelineBox);
    const p = this.studio.planned?.preview.pipeline;
    if (!p) {
      this.pipelineBox.dataset.mode = this.mode;
      this.pipelineBox.append(h('div', { class: 'muted', text: this.studio.planned ? 'This recipe was not solved from a capture: its motion is a synthetic dense track, so there are no pipeline stages to show. Pick the mocap_walk recipe to work on a capture.' : 'waiting for the first render' }));
      return;
    }
    this.pipelineBox.dataset.mode = 'pipeline';
    this.pipelineBox.append(h('div', { 'data-capture': '', text: p.capture }));
    const list = h('ul', { 'data-stages': '', style: 'margin:4px 0;padding-left:18px' });
    for (const s of p.stages) list.append(h('li', { text: s }));
    this.pipelineBox.append(list);
    this.pipelineBox.append(h('div', { class: 'note', text: `${p.n_ticks} dense ticks of ${p.tick_ms} ms, ${p.periodic ? 'looping' : 'one-shot'}${p.symmetric ? ', mirrored gait' : ''}; ${p.keys.length} keys${p.dropped_pins.length ? `; automatic pins crowded out: ${p.dropped_pins.map((d) => `${d.tick} (${d.reason})`).join(', ')}` : ''}. Webcam capture into this lab is not built: the capture is the synthetic one named above.` }));
  }

  private pick(name: string): void {
    this.channel = name;
    this.refresh();
  }

  // ------------------------------------------------------------------ geometry of the plot

  private plot(): { w: number; h: number; x: (tick: number) => number; y: (v: number) => number; v: (py: number) => number; t: (px: number) => number; n: number } | null {
    const set = this.curveSet();
    if (!set) return null;
    const w = this.curve.width;
    const hgt = this.curve.height;
    const n = set.n_ticks;
    const { yMin, yMax } = this;
    return {
      w,
      h: hgt,
      n,
      x: (tick) => PAD_L + (tick / n) * (w - PAD_L - PAD_R),
      y: (v) => PAD_T + ((yMax - v) / (yMax - yMin)) * (hgt - PAD_T - PAD_B),
      v: (py) => yMax - ((py - PAD_T) / (hgt - PAD_T - PAD_B)) * (yMax - yMin),
      t: (px) => ((px - PAD_L) / (w - PAD_L - PAD_R)) * n,
    };
  }

  /** Tick of each key on the plot's axis. */
  private keyTicks(): number[] {
    const pv = this.studio.planned?.preview;
    if (!pv) return [];
    return pv.pipeline ? pv.pipeline.keys.map((k) => k.tick) : pv.key_ticks;
  }

  /** Key handles of the current channel in canvas pixels (for the tests and for hit testing). */
  handles(): KeyHandle[] {
    const g = this.plot();
    const set = this.curveSet();
    if (!g || !set) return [];
    const pipeline = this.mode === 'pipeline';
    const ov = pipeline ? [] : this.poseOverrides().filter((o) => o.channel === this.channel);
    const pkeys = this.studio.planned?.preview.pipeline?.keys ?? [];
    return this.keyTicks().map((tick, key) => {
      const dragged = this.drag && this.drag.key === key;
      if (pipeline) {
        const at = dragged ? this.drag!.tick : tick;
        const value = set.filtered[Math.min(set.n_ticks - 1, Math.max(0, at))];
        return { key, x: g.x(at), y: g.y(value), value, tick: at, overridden: dragged || pkeys[key]?.moved === true || pkeys[key]?.reason === 'override' };
      }
      const o = ov.find((x) => x.key === key);
      const value = dragged ? this.drag!.value : o ? o.value : set.filtered[tick];
      return { key, x: g.x(tick), y: g.y(value), value, tick, overridden: !!o || !!dragged };
    });
  }

  private paint(): void {
    const cw = Math.max(320, Math.floor(this.curve.clientWidth || 640));
    if (this.curve.width !== cw) this.curve.width = cw;
    if (this.contacts.width !== cw) this.contacts.width = cw;
    const ctx = this.curve.getContext('2d')!;
    ctx.clearRect(0, 0, this.curve.width, this.curve.height);
    const set = this.curveSet();
    clear(this.legend);
    if (!set) {
      ctx.fillStyle = '#8f8c80';
      ctx.font = '12px ui-monospace, Consolas, monospace';
      ctx.fillText('no curve to show', PAD_L, 40);
      this.paintContacts();
      return;
    }
    const pipeline = this.mode === 'pipeline';
    let lo = Infinity;
    let hi = -Infinity;
    for (const arr of [set.filtered, set.raw]) {
      if (!arr) continue;
      for (const v of arr) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    if (!pipeline) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
      for (const o of this.poseOverrides()) {
        if (o.channel !== this.channel) continue;
        lo = Math.min(lo, o.value);
        hi = Math.max(hi, o.value);
      }
    }
    if (!this.drag) {
      const span = Math.max(pipeline ? 0.05 : 0.6, hi - lo);
      this.yMin = lo - span * 0.45;
      this.yMax = hi + span * 0.45;
      if (!pipeline) {
        this.yMin = Math.max(-OVERRIDE_MAX_RAD, this.yMin);
        this.yMax = Math.min(OVERRIDE_MAX_RAD, this.yMax);
      }
    }
    const g = this.plot()!;
    ctx.font = '11px ui-monospace, Consolas, monospace';
    ctx.lineWidth = 1;
    // grid and axis labels
    const range = this.yMax - this.yMin;
    const step = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1].find((s) => range / s <= 10) ?? 1;
    for (let v = Math.ceil(this.yMin / step) * step; v <= this.yMax + 1e-9; v += step) {
      const y = Math.round(g.y(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-9 ? '#6a685f' : '#33342f';
      ctx.beginPath();
      ctx.moveTo(PAD_L, y);
      ctx.lineTo(g.w - PAD_R, y);
      ctx.stroke();
      ctx.fillStyle = '#8f8c80';
      ctx.fillText(fmt(v, 2), 4, y + 4);
    }
    ctx.fillText(set.unit, 4, 10);
    ctx.fillText('0 ms', PAD_L, g.h - 6);
    ctx.fillText(`${set.n_ticks * set.tick_ms} ms`, g.w - PAD_R - 44, g.h - 6);
    // key ticks
    const hs = this.handles();
    for (const hd of hs) {
      const x = Math.round(hd.x) + 0.5;
      ctx.strokeStyle = '#4a4b45';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, PAD_T);
      ctx.lineTo(x, g.h - PAD_B);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#8f8c80';
      ctx.fillText(`k${hd.key}`, x + 3, PAD_T + 9);
    }
    const line = (arr: Float64Array, colour: string, width: number, dash: number[]): void => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      const last = pipeline && !this.studio.planned?.preview.pipeline?.periodic ? g.n - 1 : g.n;
      for (let i = 0; i <= last; i++) {
        const v = arr[i % g.n];
        if (i === 0) ctx.moveTo(g.x(i), g.y(v));
        else ctx.lineTo(g.x(i), g.y(v));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };
    // the raw curve under the filtered one
    if (set.raw) line(set.raw, '#c9966b', 1, [4, 3]);
    line(set.filtered, '#7fb0d8', 1.5, []);
    if (!pipeline && hs.length) {
      // the keyed pose line: straight segments through the key values the clip will hold
      ctx.strokeStyle = '#d8b25a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      hs.forEach((hd, i) => (i === 0 ? ctx.moveTo(hd.x, hd.y) : ctx.lineTo(hd.x, hd.y)));
      ctx.lineTo(g.x(g.n), hs[0].y);
      ctx.stroke();
    }
    const ticks = this.keyTicks();
    for (const hd of hs) {
      if (hd.overridden && !pipeline) {
        // where the picked sample was
        ctx.strokeStyle = '#7fb0d8';
        ctx.beginPath();
        ctx.arc(hd.x, g.y(set.filtered[ticks[hd.key]]), 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = hd.overridden ? '#e0705c' : '#d8b25a';
      ctx.strokeStyle = '#111';
      ctx.beginPath();
      ctx.arc(hd.x, hd.y, HANDLE_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#d9d5c9';
      ctx.fillText(pipeline ? `t${hd.tick}` : fmt(hd.value, 2), hd.x + 9, hd.y - 7);
    }
    const sw = (c: string, text: string, attrs: Record<string, unknown> = {}): HTMLElement => h('span', attrs, h('span', { style: `display:inline-block;width:14px;height:3px;background:${c};vertical-align:middle;margin-right:4px` }), text);
    this.legend.append(sw('#7fb0d8', `filtered: ${this.channel}`, { 'data-filtered': this.channel }));
    if (set.raw) this.legend.append(sw('#c9966b', set.raw_note, { 'data-raw-note': 'present' }));
    else this.legend.append(h('span', { class: 'na', 'data-raw-note': 'none', text: set.raw_note }));
    this.legend.append(sw('#d8b25a', 'keys'), sw('#e0705c', 'overridden key'));
    this.paintContacts();
  }

  private paintContacts(): void {
    const ctx = this.contacts.getContext('2d')!;
    ctx.clearRect(0, 0, this.contacts.width, this.contacts.height);
    const p = this.studio.planned;
    const g = this.plot();
    if (!p || !g) return;
    ctx.font = '11px ui-monospace, Consolas, monospace';
    const ticks = this.keyTicks();
    const span = (key: number): [number, number] => [g.x(ticks[key]), key + 1 < ticks.length ? g.x(ticks[key + 1]) : g.x(g.n)];
    const rows: [string, boolean[], string][] = [
      ['L foot', p.preview.key_flags.map((f) => f.contact_l), '#8fbf6f'],
      ['R foot', p.preview.key_flags.map((f) => f.contact_r), '#d8b25a'],
    ];
    rows.forEach(([label, flags, colour], i) => {
      const y = 6 + i * 22;
      ctx.fillStyle = '#8f8c80';
      ctx.fillText(label, 2, y + 12);
      ctx.fillStyle = '#2b2c28';
      ctx.fillRect(PAD_L, y, g.w - PAD_L - PAD_R, 16);
      ctx.fillStyle = colour;
      for (const [a, b] of contactSpans(flags)) ctx.fillRect(span(a)[0], y, span(b)[1] - span(a)[0] - 1, 16);
    });
  }

  // ------------------------------------------------------------------ editing keys

  private at(e: MouseEvent): [number, number] {
    const r = this.curve.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * this.curve.width, ((e.clientY - r.top) / r.height) * this.curve.height];
  }

  private pointer(e: PointerEvent, phase: 'down' | 'move' | 'up'): void {
    const g = this.plot();
    const pipeline = this.mode === 'pipeline';
    if (!g || !this.studio.spec(pipeline ? 'ko' : 'ov')) return;
    const [px, py] = this.at(e);
    if (phase === 'down') {
      const hit = this.handles().find((hd) => Math.hypot(hd.x - px, hd.y - py) <= HANDLE_R + 4);
      if (!hit) return;
      this.drag = { key: hit.key, value: hit.value, tick: hit.tick };
      this.curve.setPointerCapture(e.pointerId);
      e.preventDefault();
    } else if (phase === 'move' && this.drag) {
      if (pipeline) this.drag.tick = Math.max(0, Math.min(g.n - 1, Math.round(g.t(px))));
      else this.drag.value = Math.round(Math.max(-OVERRIDE_MAX_RAD, Math.min(OVERRIDE_MAX_RAD, g.v(py))) * 1000) / 1000;
      this.paint();
    } else if (phase === 'up' && this.drag) {
      const d = this.drag;
      this.drag = null;
      if (pipeline) {
        // a key dropped where it already is changes nothing
        if (d.tick !== this.keyTicks()[d.key]) this.setKeyOverrides([...this.keyOverrides().filter((o) => !(o.kind === 'move' && o.key === d.key)), { kind: 'move', key: d.key, to_tick: d.tick }]);
      } else this.setPoseOverrides([...this.poseOverrides().filter((o) => !(o.channel === this.channel && o.key === d.key)), { channel: this.channel, key: d.key, value: d.value }]);
      this.paint();
    }
  }

  private pinAt(e: MouseEvent): void {
    const g = this.plot();
    if (!g || this.mode !== 'pipeline' || !this.studio.spec('ko')) return;
    const [px] = this.at(e);
    const tick = Math.round(g.t(px));
    if (tick < 0 || tick >= g.n || this.keyTicks().includes(tick)) return;
    this.setKeyOverrides([...this.keyOverrides(), { kind: 'pin', tick }]);
  }

  // ------------------------------------------------------------------ H4 turntable

  /** Load a Pose+Hand capture: a stage-2 track (`fps`, `pose_world`, `hand_R`) or a landmarks track (`LANDMARKS_FORMAT`, mocap-bridge). */
  private async h4Load(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const d = JSON.parse(await file.text()) as { fps?: number; pose_world?: number[][][]; hand_R?: (number[][] | null)[]; frames?: { t_us: number; pose_world: number[] | null; hand_r: number[] | null }[] };
      let cap: H4Capture;
      if (d.pose_world) cap = { name: file.name, fps: d.fps ?? 60, frames: d.pose_world, handR: d.hand_R ?? [] };
      else if (Array.isArray(d.frames)) {
        const f = d.frames.filter((x) => x.pose_world);
        const span = f.length > 1 ? (f[f.length - 1].t_us - f[0].t_us) / 1e6 : 0;
        const tri = (a: number[] | null): number[][] | null => (a ? Array.from({ length: a.length / 3 }, (_, i) => a.slice(i * 3, i * 3 + 3)) : null);
        cap = { name: file.name, fps: span > 0 ? (f.length - 1) / span : 60, frames: f.map((x) => ({ pose_world: x.pose_world })), handR: f.map((x) => tri(x.hand_r)) };
      } else throw new Error('no pose_world in this file');
      if (cap.frames.length < 2) throw new Error('need at least 2 pose frames');
      this.h4Capture = cap;
      this.h4Clip.querySelector('option[value="capture"]')?.remove();
      this.h4Clip.append(h('option', { value: 'capture', text: `Capture: ${cap.name} (${cap.frames.length} frames)` }));
      this.h4Clip.value = 'capture';
      this.h4Bake();
    } catch (e) {
      this.h4Stats.textContent = `could not read ${file.name}: ${(e as Error).message}`;
    }
  }

  loadBinAsset(asset: BinAsset): void {
    const ext = asset.format.toLowerCase();
    this.h4Stats.textContent = `Bin asset "${asset.name}" (${asset.kind}/${ext}) loaded on Mocap Lab — ready to retarget & bake.`;
  }

  sendKeyposeSheetToBin(): BinAsset | null {
    if (!this.lastH4Sheet) this.h4Bake();
    const s = this.lastH4Sheet;
    if (!s) return null;
    const pngBytes = encodePng(s.width, s.height, s.rgba);
    const sha256 = sha256Hex(pngBytes);
    const added = this.studio.registerBinAsset({
      name: `${this.h4Clip.value}_keypose_sheet.png`,
      kind: 'sprite',
      source: 'mocap',
      format: 'png',
      sha256,
      width: s.width,
      height: s.height,
      bytes: pngBytes.byteLength,
      pngBase64: toBase64(pngBytes),
      meta: { cartridgeId: this.h4Cart.value, cellSize: Number(this.h4Cell.value), clip: this.h4Clip.value },
    });
    this.h4Stats.textContent = `Sent ${s.width}x${s.height} keypose sheet to Asset Bin (SHA-256 ${sha256.slice(0, 12)}…).`;
    return added;
  }

  /** Retarget the chosen clip with foot locking, bake the 8 x 8 sheet, show the pin and seam telemetry. */
  h4Bake(): void {
    const cap = this.h4Clip.value === 'capture' ? this.h4Capture : null;
    const frames = cap?.frames ?? synthPoseLandmarkClip({ kind: this.h4Clip.value === 'spin' ? 'spin' : 'walk', frames: 180 });
    try {
      const r = retargetPoseSequenceToHumanoid(frames, { fps: cap?.fps ?? 60 });
      const s = bake8DirMocapSpriteSheet({ retarget: r, cellSize: Number(this.h4Cell.value) || 64, frames: 8, cartridge: this.h4Cart.value || undefined });
      this.lastH4Sheet = { width: s.width, height: s.height, rgba: s.rgba };
      drawRgba(this.h4Sheet, s.width, s.height, s.rgba, 1);
      const t = r.telemetry;
      const m = s.metrics;
      let hand = '';
      const hr = cap ? (cap.handR[cap.handR.length >> 1] ?? cap.handR.find((x) => x)) : null;
      if (hr) {
        const a = new HeroHandActor('right').retarget(hr, { imageSpace: true });
        hand = ` · hero hand pinch gap ${fmt(computeHandPinchSocket(a.mesh.boneSegs, a.pose).pinchGap, 3)} u`;
      }
      this.h4Stats.textContent =
        `${fmt(t.footSkateMmMax)} mm skate · contacts L ${t.leftContacts} / R ${t.rightContacts} · yaw span ${fmt(t.yawSpanDeg, 0)}° · knee min ${fmt(t.kneeMinDeg, 1)}° · ` +
        `clipped ${m.clippedEdgePx} · torso cut lines ${m.torsoCutLines} · islands ${m.floatingIslands} · cloth follow ${fmt(m.clothFollowMm, 0)} mm${hand}`;
      this.h4Sheet.title = `rows ${s.headingsDeg.join('/')} deg, columns = frames ${s.frameIndices.join(',')}`;
    } catch (e) {
      this.h4Stats.textContent = `bake failed: ${(e as Error).message}`;
    }
  }

  // ------------------------------------------------------------------ result player

  private tick(): void {
    const p = this.studio.planned;
    if (!p) return;
    const frame = frameAt(performance.now() - this.t0, p.preview.fps, p.preview.rel_durations);
    const rgba = this.studio.cell(this.studio.focus.row, frame);
    if (rgba) drawRgba(this.player, p.cell[0], p.cell[1], rgba, 4);
    this.player.title = `${DIRS_8[this.studio.focus.row]} frame ${frame}`;
  }
}
