import { describe, expect, it } from 'vitest';
import {
  PortalWindowLayerSpec,
  ReverseZoomActSpec,
  SceneV3ActorTrack,
  SceneV3AudioCueMarker,
  sha256Hex,
  validate,
} from '@sakugra/contracts';
import {
  computeAudioTimelineEnvelope,
  createDefaultSceneDocV3,
  evaluateReverseZoom3Act,
  renderSceneDocV3PreviewRgba,
  type SceneV3Preset,
} from '../src/sceneV3/index.ts';
import { mountAudioStemTimeline } from '../src/ui/audioStemTimeline.ts';
import { mountMocapKeyposeBar } from '../src/ui/mocapKeyposeBar.ts';

// ------------------------------------------------------------------ Minimal DOM + Canvas2D + AudioContext test harness

interface DrawCall {
  op: string;
  args: unknown[];
}

class MockElement {
  readonly tagName: string;
  readonly children: MockElement[] = [];
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<string, ((ev: unknown) => void)[]>();
  readonly drawCalls: DrawCall[] = [];
  readonly style: Record<string, string> = {};
  parentElement: MockElement | null = null;
  className = '';
  value = '';
  checked = false;
  type = '';
  width = 300;
  height = 150;
  onclick: ((ev: unknown) => void) | null = null;
  onchange: ((ev: unknown) => void) | null = null;
  lastPutImageData: { width: number; height: number; data: Uint8ClampedArray } | null = null;
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get textContent(): string {
    return this._text || this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this._text = v;
  }
  get firstChild(): MockElement | null {
    return this.children[0] ?? null;
  }

  append(...nodes: (MockElement | string)[]): void {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this._text += n;
      } else {
        n.parentElement = this;
        this.children.push(n);
        if (this.tagName === 'SELECT' && n.tagName === 'OPTION' && !this.value) this.value = n.value;
      }
    }
  }

  removeChild(node: MockElement): MockElement {
    const idx = this.children.indexOf(node);
    if (idx >= 0) this.children.splice(idx, 1);
    node.parentElement = null;
    return node;
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
    if (k === 'value') this.value = v;
    if (k === 'type') this.type = v;
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatchEvent(ev: { type: string; clientX?: number; stopPropagation?: () => void }): void {
    const e = { stopPropagation: () => {}, ...ev };
    if (e.type === 'click' && this.onclick) this.onclick(e);
    if (e.type === 'change' && this.onchange) this.onchange(e);
    for (const fn of this.listeners.get(e.type) ?? []) fn(e);
  }

  click(): void {
    if (this.type === 'checkbox') this.checked = !this.checked;
    this.dispatchEvent({ type: 'click' });
    if (this.type === 'checkbox') this.dispatchEvent({ type: 'change' });
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.width || 400, height: this.height || 100 };
  }

  getContext(kind: string): unknown {
    if (kind !== '2d') return null;
    const calls = this.drawCalls;
    const host = this;
    return {
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      fillRect: (...args: unknown[]) => calls.push({ op: 'fillRect', args }),
      beginPath: () => calls.push({ op: 'beginPath', args: [] }),
      moveTo: (...args: unknown[]) => calls.push({ op: 'moveTo', args }),
      lineTo: (...args: unknown[]) => calls.push({ op: 'lineTo', args }),
      stroke: () => calls.push({ op: 'stroke', args: [] }),
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
        host.lastPutImageData = img;
        calls.push({ op: 'putImageData', args: [img.width, img.height] });
      },
    };
  }

  private matches(sel: string): boolean {
    const attrM = sel.match(/^([a-z]+)?\[([^\]=]+)(?:="([^"]*)")?\]$/i);
    if (attrM) {
      const [, tag, attr, val] = attrM;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      if (!this.attrs.has(attr)) return false;
      return val === undefined || this.attrs.get(attr) === val;
    }
    return this.tagName === sel.toUpperCase();
  }

  querySelectorAll(sel: string): MockElement[] {
    const out: MockElement[] = [];
    const walk = (el: MockElement): void => {
      for (const c of el.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel: string): MockElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}

function installMockDom(): { root: MockElement; restore: () => void } {
  const g = globalThis as Record<string, unknown>;
  const prevDoc = g.document;
  const head = new MockElement('head');
  const body = new MockElement('body');
  g.document = {
    head,
    body,
    createElement: (tag: string) => new MockElement(tag),
    querySelector: (sel: string) => head.querySelector(sel) ?? body.querySelector(sel),
  };
  return {
    root: body,
    restore: () => {
      g.document = prevDoc;
    },
  };
}

function makeTestWavBytes(durationSec = 0.25, sampleRate = 48000): Uint8Array {
  const numFrames = Math.round(durationSec * sampleRate);
  const dataBytes = numFrames * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  u8.set([0x52, 0x49, 0x46, 0x46], 0);
  dv.setUint32(4, 36 + dataBytes, true);
  u8.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  u8.set([0x64, 0x61, 0x74, 0x61], 36);
  dv.setUint32(40, dataBytes, true);
  for (let i = 0; i < numFrames; i++) {
    const t = i / sampleRate;
    const amp = t > 0.08 && t < 0.20 ? 0 : 10000;
    dv.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 220 * t) * amp), true);
  }
  return u8;
}

// ------------------------------------------------------------------ Tests

describe('Wave 2C: SakugraSceneDoc v3 & 3-Act Reverse-Zoom Curve', () => {
  it('builds schema-valid 8.4s @ 60fps presets with S2 riser -> 120ms vacuum -> crispy_hit -> sub_drop climax', () => {
    const presets: SceneV3Preset[] = ['sprite_arena', 'web_editorial', 'clockwork_monument'];
    for (const p of presets) {
      const doc = createDefaultSceneDocV3(p);
      expect(doc.version).toBe('3.0');
      expect(doc.width).toBe(1280);
      expect(doc.height).toBe(720);
      expect(doc.fps).toBe(60);
      expect(doc.durationSec).toBe(8.4);
      expect(validate(ReverseZoomActSpec, doc.camera.reverseZoom)).toEqual([]);
      for (const a of doc.actors) expect(validate(SceneV3ActorTrack, a)).toEqual([]);
      for (const portal of doc.portals) expect(validate(PortalWindowLayerSpec, portal)).toEqual([]);
      for (const cue of doc.audioCues) expect(validate(SceneV3AudioCueMarker, cue)).toEqual([]);

      const vac = doc.audioCues.find((c) => c.kind === 'vacuum');
      const hit = doc.audioCues.find((c) => c.kind === 'crispy_hit');
      expect(vac).toBeDefined();
      expect(hit).toBeDefined();
      expect(Math.round(vac!.durationSec * 1000)).toBe(120);
      expect(hit!.tSec).toBeGreaterThanOrEqual(5.95);
      expect(hit!.tSec).toBeLessThanOrEqual(6.35);
    }
  });

  it('evaluates exact 3-Act Reverse-Zoom curve boundaries and C1 continuity', () => {
    const a0 = evaluateReverseZoom3Act(0.0);
    expect(a0).toMatchObject({ act: 1, zoomScale: 1.0, explodeAmount: 0, studioChromeOpacity: 0, receiptLocked: false });

    const a1End = evaluateReverseZoom3Act(2.599);
    expect(a1End.act).toBe(1);
    expect(a1End.studioChromeOpacity).toBe(0);

    const a2Start = evaluateReverseZoom3Act(2.6);
    expect(a2Start.act).toBe(2);
    expect(a2Start.zoomScale).toBeCloseTo(1.0, 5);
    expect(a2Start.explodeAmount).toBeCloseTo(0, 5);

    const a2Mid = evaluateReverseZoom3Act(4.2);
    expect(a2Mid.act).toBe(2);
    expect(a2Mid.explodeAmount).toBeGreaterThan(0.5);
    expect(a2Mid.studioChromeOpacity).toBe(0);
    expect(a2Mid.zoomScale).toBeLessThan(1.0);
    expect(a2Mid.zoomScale).toBeGreaterThan(0.77);

    const a3Start = evaluateReverseZoom3Act(5.6);
    expect(a3Start.act).toBe(3);
    expect(a3Start.zoomScale).toBeCloseTo(0.78, 5);
    expect(a3Start.studioChromeOpacity).toBeCloseTo(0, 5);

    const a3Tail = evaluateReverseZoom3Act(7.5);
    expect(a3Tail.act).toBe(3);
    expect(a3Tail.studioChromeOpacity).toBeGreaterThan(0.8);
    expect(a3Tail.receiptLocked).toBe(true);
    expect(a3Tail.zoomScale).toBeLessThanOrEqual(0.65);

    const a3End = evaluateReverseZoom3Act(8.4);
    expect(a3End).toMatchObject({ act: 3, zoomScale: 0.62, explodeAmount: 1, studioChromeOpacity: 1, receiptLocked: true });
  });

  it('renders deterministic Zero-AI RGBA frames distinct across all 3 acts and presets', () => {
    const sprite = createDefaultSceneDocV3('sprite_arena');
    const web = createDefaultSceneDocV3('web_editorial');
    const clock = createDefaultSceneDocV3('clockwork_monument');

    const r1a = renderSceneDocV3PreviewRgba(sprite, 0.5, 240, 135);
    const r1b = renderSceneDocV3PreviewRgba(sprite, 0.5, 240, 135);
    const r2 = renderSceneDocV3PreviewRgba(sprite, 4.2, 240, 135);
    const r3 = renderSceneDocV3PreviewRgba(sprite, 7.5, 240, 135);

    expect(r1a.rgba.byteLength).toBe(240 * 135 * 4);
    expect(sha256Hex(r1a.rgba)).toBe(sha256Hex(r1b.rgba));
    expect(new Set([sha256Hex(r1a.rgba), sha256Hex(r2.rgba), sha256Hex(r3.rgba)]).size).toBe(3);
    expect(r3.actState.receiptLocked).toBe(true);

    const hWeb = sha256Hex(renderSceneDocV3PreviewRgba(web, 1.0, 240, 135).rgba);
    const hClock = sha256Hex(renderSceneDocV3PreviewRgba(clock, 1.0, 240, 135).rgba);
    expect(new Set([sha256Hex(r1a.rgba), hWeb, hClock]).size).toBe(3);
  });

  it('computes S2 audio envelope & detects 120ms pre-hit vacuum from cues and WAV PCM bytes', () => {
    const doc = createDefaultSceneDocV3('sprite_arena');
    const env = computeAudioTimelineEnvelope(doc, 240);
    expect(env.rmsDb.length).toBe(240);
    expect(env.vacuumWindows).toEqual([[5.88, 6.0]]);
    expect(env.targetLufs).toBe(-14.0);
    expect(env.peakDbTp).toBeLessThanOrEqual(-1.0);

    const vacIndices = Array.from(env.vacuumMask).reduce((acc, v, i) => (v ? [...acc, i] : acc), [] as number[]);
    expect(vacIndices.length).toBeGreaterThanOrEqual(2);
    for (const idx of vacIndices) expect(env.rmsDb[idx]).toBeLessThanOrEqual(-50);

    const wavEnv = computeAudioTimelineEnvelope(doc, 120, { masteredWavBytes: makeTestWavBytes(8.4, 8000) });
    expect(wavEnv.rmsDb.length).toBe(120);
    expect(Number.isFinite(wavEnv.peakDbTp)).toBe(true);
  });
});

describe('Wave 2C: AudioStemTimeline & MocapKeyposeBar UI workflows', () => {
  it('mounts AudioStemTimeline, draws waveform/vacuum, nudges cues, confines WAV paths, audits Gate 9, and previews WebAudio', async () => {
    const dom = installMockDom();
    const g = globalThis as Record<string, unknown>;
    const prevAudioCtx = g.AudioContext;
    let oscCount = 0;
    g.AudioContext = class FakeAudioContext {
      currentTime = 0;
      destination = {};
      createOscillator() {
        oscCount++;
        return {
          type: 'sine',
          frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      createGain() {
        return { gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {} };
      }
      close() {
        return Promise.resolve();
      }
    };

    try {
      const seeks: number[] = [];
      const tl = mountAudioStemTimeline(dom.root as unknown as HTMLElement, { onSeek: (t) => seeks.push(t) });
      const canvas = dom.root.querySelector('canvas[data-audio-waveform-canvas]')!;
      expect(canvas).not.toBeNull();
      expect(canvas.drawCalls.some((c) => c.op === 'fillRect')).toBe(true);
      expect(canvas.drawCalls.some((c) => c.op === 'stroke')).toBe(true);

      // Seek via pointerdown on waveform canvas
      canvas.dispatchEvent({ type: 'pointerdown', clientX: 360 });
      expect(seeks.length).toBe(1);
      expect(seeks[0]).toBeCloseTo(4.2, 1);

      // Nudge riser cue & add confined foley WAV
      const beforeRiser = tl.doc.audioCues.find((c) => c.id === 'cue_s2_riser')!.tSec;
      tl.nudgeCue('cue_s2_riser', -0.05);
      expect(tl.doc.audioCues.find((c) => c.id === 'cue_s2_riser')!.tSec).toBeCloseTo(beforeRiser - 0.05, 3);

      const added = tl.addFoleyWavCue('audio/sheath_click.wav', 1.5);
      expect(added.wavRelPath).toBe('audio/sheath_click.wav');
      expect(dom.root.querySelector(`[data-audio-cue-row="${added.id}"]`)).not.toBeNull();

      expect(() => tl.addFoleyWavCue('../secrets.wav', 1.0)).toThrow(/traversal/i);
      expect(() => tl.addFoleyWavCue('/etc/passwd.wav', 1.0)).toThrow(/Absolute/i);
      expect(() => tl.addFoleyWavCue('audio/bad.mp3', 1.0)).toThrow(/\.wav/i);

      // Gate 9 Audit readout
      const audit = tl.auditGate9();
      expect(audit.pass).toBe(true);
      expect(audit.vacuumMs).toBe(120);
      expect(tl.statusEl.textContent).toContain('Vacuum 120 ms ✓');
      expect(tl.statusEl.textContent).toContain('-14.0 LUFS');
      expect(tl.statusEl.textContent).toContain('0 AI Samples');

      // WebAudio preview
      const prevRes = await tl.playPreview();
      expect(prevRes.started).toBe(true);
      expect(prevRes.backend).toBe('webaudio');
      expect(oscCount).toBeGreaterThanOrEqual(4);
      tl.stopPreview();
    } finally {
      g.AudioContext = prevAudioCtx;
      dom.restore();
    }
  });

  it('mounts MocapKeyposeBar, extracts 8 keyposes from 90f demo, toggles/holds keys, and bakes 8-dir sprite sheet', () => {
    const dom = installMockDom();
    try {
      const bakedSheets: unknown[] = [];
      const bar = mountMocapKeyposeBar(dom.root as unknown as HTMLElement, {
        cellSize: 32,
        onBakeSheet: (s) => bakedSheets.push(s),
      });

      bar.extractBtn.click();
      expect(bar.extraction).not.toBeNull();
      expect(bar.extraction!.keyposes).toHaveLength(8);
      expect(bar.extraction!.summary.loopClosed).toBe(true);
      expect(dom.root.querySelectorAll('[data-keypose-card]')).toHaveLength(8);

      // Cycle hold weight and toggle keypose #2 disabled
      bar.cycleHoldWeight(1, 3);
      expect(bar.extraction!.keyposes[1].holdWeight).toBe(3);
      const toggleBtn = dom.root.querySelector('[data-keypose-toggle="2"]')!;
      toggleBtn.click();
      expect(bar.extraction!.keyposes[2].enabled).toBe(false);

      // Toggle Seamless C1 Loop off then back on
      bar.setLoopEnabled(false);
      expect(bar.extraction!.summary.loopClosed).toBe(false);
      bar.setLoopEnabled(true);
      expect(bar.extraction!.summary.loopClosed).toBe(true);
      // Disable keypose #2 again after re-extract and bake 7x8 sheet with carved_linocut
      bar.toggleKeypose(2, false);
      bar.cartridgeSelect.value = 'carved_linocut';
      bar.bakeBtn.click();

      expect(bar.lastSheet).not.toBeNull();
      expect(bar.lastSheet!.cols).toBe(7);
      expect(bar.lastSheet!.rows).toBe(8);
      expect(bar.lastSheet!.width).toBe(7 * 32);
      expect(bar.lastSheet!.height).toBe(8 * 32);
      expect(bar.lastSheet!.cartridgeId).toBe('carved_linocut');
      expect(bakedSheets).toHaveLength(1);

      const sheetCanvas = dom.root.querySelector('canvas[data-mocap-keypose-sheet]')!;
      expect(sheetCanvas.lastPutImageData?.width).toBe(7 * 32);
      expect(sheetCanvas.lastPutImageData?.height).toBe(8 * 32);
    } finally {
      dom.restore();
    }
  });
});
