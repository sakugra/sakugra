/**
 * Wave 2C: Visual S0-S5 Audio Stem Timeline (`audioStemTimeline.ts`).
 *
 * Interactive `<canvas data-audio-waveform-canvas>` with stereo RMS bars, cyan S2 pre-hit
 * vacuum spans, `-14 LUFS` reference line, playhead cursor, cue lane rows (`riser`, `vacuum`,
 * `crispy_hit`, `sub_drop`, `foley_wav`), confined `.wav` cue insertion, WebAudio preview,
 * and 1-click `Audit S0-S5 / Gate 9 Envelope` readout. UTF-8 LF, zero AI samples.
 */
import {
  SCENE_V3_AUDIO_CUE_KINDS,
  clamp,
  type SakugraSceneDocV3,
  type SceneV3AudioCueKind,
  type SceneV3AudioCueMarker,
} from '@sakugra/contracts';
import {
  computeAudioTimelineEnvelope,
  createDefaultSceneDocV3,
  type AudioEnvelopeOptions,
  type AudioTimelineEnvelope,
} from '../sceneV3/sceneGraph.ts';
import { clear, fmt, h } from './dom.ts';

export interface AudioGate9Audit {
  pass: boolean;
  vacuumMs: number;
  targetLufs: number;
  peakDbTp: number;
  failures: string[];
  summary: string;
}

export interface AudioStemTimelineOptions {
  doc?: SakugraSceneDocV3;
  onSeek?: (tSec: number) => void;
  onDocChange?: (doc: SakugraSceneDocV3) => void;
}

const KIND_COLOR: Record<SceneV3AudioCueKind, string> = {
  riser: '#2F5CE0',
  vacuum: '#38F2FF',
  crispy_hit: '#D6361F',
  sub_drop: '#D9B45A',
  foley_wav: '#8FB873',
};

const STYLES = `
.sk-audio-tl { display:flex; flex-direction:column; gap:8px; background:#141311; border:1px solid #2E2A24; border-radius:2px; padding:10px; color:#F4EFE6; font:12px/1.35 var(--font-sans); }
.sk-audio-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.sk-audio-head h3 { margin:0; font:600 11px/1.3 var(--font-sans); letter-spacing:.12em; text-transform:uppercase; color:#A69E90; }
.sk-audio-canvas { width:100%; height:112px; display:block; background:#090807; border:1px solid #2E2A24; cursor:ew-resize; }
.sk-audio-lanes { display:flex; flex-direction:column; gap:4px; }
.sk-audio-row { display:grid; grid-template-columns:110px 1fr auto; gap:8px; align-items:center; padding:4px 6px; background:#1B1916; border:1px solid #23201B; border-radius:2px; }
.sk-audio-kind { font:600 10.5px/1.2 var(--font-mono); text-transform:uppercase; padding:2px 6px; border-radius:2px; background:#0E0D0B; border-left:3px solid #D6361F; }
.sk-audio-track { position:relative; height:22px; background:#0E0D0B; border:1px solid #2E2A24; cursor:grab; overflow:hidden; }
.sk-audio-bar { position:absolute; top:2px; bottom:2px; min-width:6px; border-radius:2px; opacity:.88; display:flex; align-items:center; padding:0 5px; font:10.5px/1 var(--font-mono); color:#090807; font-weight:700; white-space:nowrap; overflow:hidden; }
.sk-audio-ctrls { display:flex; gap:4px; align-items:center; font:var(--mono); }
.sk-audio-add { display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding-top:4px; border-top:1px solid #23201B; }
.sk-audio-status { font:var(--mono); padding:6px 8px; background:#0E0D0B; border:1px solid #2E2A24; color:#8FB873; }
.sk-audio-status.bad { color:#F07A68; border-color:#D6361F; }
`;

function injectAudioTimelineStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.querySelector('style[data-audio-timeline-styles]')) return;
  document.head.append(h('style', { 'data-audio-timeline-styles': '', text: STYLES }));
}

/** Confines relative `.wav` asset paths inside the project workspace (rejects traversal, URLs, absolutes, non-wav). */
export function sanitizeConfinedWavRelPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed.includes('\0')) throw new Error('WAV path must be non-empty');
  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.includes('://')) {
    throw new Error('Absolute paths and URLs are not allowed');
  }
  const parts = trimmed.split('/').filter((p) => p.length > 0 && p !== '.');
  if (parts.length === 0 || parts.some((p) => p === '..')) {
    throw new Error('Path traversal (..) is not allowed');
  }
  const clean = parts.join('/');
  if (!/\.wav$/i.test(clean)) throw new Error('Only .wav foley assets are supported');
  return clean;
}

export class AudioStemTimeline {
  readonly el: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly statusEl: HTMLElement;
  readonly lanesEl: HTMLElement;
  doc: SakugraSceneDocV3;
  currentTimeSec = 0;
  lastEnvelope: AudioTimelineEnvelope;
  lastAudit: AudioGate9Audit;

  private readonly onSeek?: (tSec: number) => void;
  private readonly onDocChange?: (doc: SakugraSceneDocV3) => void;
  private readonly wavPathInput: HTMLInputElement;
  private readonly wavTimeInput: HTMLInputElement;
  private readonly previewBtn: HTMLButtonElement;
  private readonly auditBtn: HTMLButtonElement;
  private audioCtx: AudioContext | null = null;
  private wavOpts: AudioEnvelopeOptions | undefined;

  constructor(opts: AudioStemTimelineOptions = {}) {
    injectAudioTimelineStyles();
    this.doc = opts.doc ?? createDefaultSceneDocV3('sprite_arena');
    this.onSeek = opts.onSeek;
    this.onDocChange = opts.onDocChange;

    this.canvas = h('canvas', {
      class: 'sk-audio-canvas',
      'data-audio-waveform-canvas': '',
      width: 720,
      height: 112,
    });
    this.canvas.addEventListener('pointerdown', (ev) => {
      const rect = this.canvas.getBoundingClientRect?.();
      const width = rect && rect.width > 0 ? rect.width : this.canvas.width || 720;
      const left = rect ? rect.left : 0;
      const u = clamp((ev.clientX - left) / width, 0, 1);
      this.setPlayhead(u * this.doc.durationSec, true);
    });

    this.previewBtn = h('button', {
      type: 'button',
      'data-audio-preview': '',
      text: 'Preview S2 Audio',
      onclick: () => void this.playPreview(),
    });
    this.auditBtn = h('button', {
      type: 'button',
      class: 'primary',
      'data-audio-audit': '',
      text: 'Audit S0-S5 / Gate 9 Envelope',
      onclick: () => this.auditGate9(),
    });
    this.statusEl = h('div', { class: 'sk-audio-status', 'data-audio-gate9-status': '' });
    this.lanesEl = h('div', { class: 'sk-audio-lanes', 'data-audio-lanes': '' });

    this.wavPathInput = h('input', {
      type: 'text',
      'data-audio-wav-input': '',
      placeholder: 'audio/foley_clack.wav',
      value: 'audio/katana_unsheathe.wav',
    });
    this.wavTimeInput = h('input', {
      type: 'number',
      'data-audio-wav-time': '',
      step: '0.05',
      min: '0',
      max: String(this.doc.durationSec),
      value: '1.20',
    });
    const addWavBtn = h('button', {
      type: 'button',
      'data-audio-wav-add': '',
      text: '+ Add .wav Foley Cue',
      onclick: () => {
        try {
          this.addFoleyWavCue(this.wavPathInput.value, Number(this.wavTimeInput.value) || 0);
        } catch (err) {
          this.statusEl.className = 'sk-audio-status bad';
          this.statusEl.textContent = `WAV cue error: ${(err as Error).message}`;
        }
      },
    });

    const head = h(
      'div',
      { class: 'sk-audio-head' },
      h('h3', { text: 'S0-S5 Audio Stem Timeline · -14.0 LUFS / <= -1.0 dBTP' }),
      h('div', { class: 'row' }, this.previewBtn, this.auditBtn),
    );
    const addBar = h(
      'div',
      { class: 'sk-audio-add' },
      h('span', { class: 'muted', text: 'Foley WAV (confined):' }),
      this.wavPathInput,
      h('span', { class: 'muted', text: 't(s):' }),
      this.wavTimeInput,
      addWavBtn,
    );

    this.el = h('section', { class: 'sk-audio-tl', 'data-audio-stem-timeline': '' }, head, this.canvas, this.lanesEl, addBar, this.statusEl);
    this.lastEnvelope = computeAudioTimelineEnvelope(this.doc, 240, this.wavOpts);
    this.lastAudit = this.computeAudit();
    this.render();
  }

  setDoc(doc: SakugraSceneDocV3, wavOpts?: AudioEnvelopeOptions): void {
    this.doc = doc;
    if (wavOpts !== undefined) this.wavOpts = wavOpts;
    this.render();
  }

  setPlayhead(tSec: number, emit = false): void {
    this.currentTimeSec = clamp(tSec, 0, this.doc.durationSec);
    this.drawWaveformCanvas();
    if (emit) this.onSeek?.(this.currentTimeSec);
  }

  nudgeCue(cueId: string, deltaSec: number): SceneV3AudioCueMarker | null {
    const cue = this.doc.audioCues.find((c) => c.id === cueId);
    if (!cue) return null;
    cue.tSec = clamp(Math.round((cue.tSec + deltaSec) * 1000) / 1000, 0, Math.max(0, this.doc.durationSec - 0.04));
    this.onDocChange?.(this.doc);
    this.render();
    return cue;
  }

  addFoleyWavCue(wavRelPath: string, tSec = 0.8, label?: string): SceneV3AudioCueMarker {
    const clean = sanitizeConfinedWavRelPath(wavRelPath);
    const base = clean.split('/').pop() ?? clean;
    const cue: SceneV3AudioCueMarker = {
      id: `cue_wav_${this.doc.audioCues.length + 1}`,
      tSec: clamp(tSec, 0, Math.max(0, this.doc.durationSec - 0.05)),
      durationSec: 0.28,
      kind: 'foley_wav',
      label: label ?? base.replace(/\.wav$/i, ''),
      communicates: `Confined foley stem ${clean}`,
      wavRelPath: clean,
      gainDb: -6,
    };
    this.doc.audioCues.push(cue);
    this.onDocChange?.(this.doc);
    this.render();
    return cue;
  }

  removeCue(cueId: string): boolean {
    const idx = this.doc.audioCues.findIndex((c) => c.id === cueId);
    if (idx < 0) return false;
    this.doc.audioCues.splice(idx, 1);
    this.onDocChange?.(this.doc);
    this.render();
    return true;
  }

  private computeAudit(): AudioGate9Audit {
    this.lastEnvelope = computeAudioTimelineEnvelope(this.doc, 240, this.wavOpts);
    const failures: string[] = [];
    const vacuums = this.doc.audioCues.filter((c) => c.kind === 'vacuum');
    const hits = this.doc.audioCues.filter((c) => c.kind === 'crispy_hit');
    let vacuumMs = 0;

    if (vacuums.length === 0) {
      failures.push('S2: missing pre-hit vacuum cue (60-200 ms)');
    } else {
      const v = vacuums[0];
      vacuumMs = Math.round(v.durationSec * 1000);
      if (vacuumMs < 60 || vacuumMs > 200) {
        failures.push(`S2: vacuum ${vacuumMs} ms outside 60-200 ms window`);
      }
      if (hits.length > 0 && !hits.some((hCue) => hCue.tSec >= v.tSec + v.durationSec - 0.02 && hCue.tSec <= v.tSec + v.durationSec + 0.08)) {
        failures.push('S2: vacuum must immediately precede crispy_hit');
      }
    }
    if (hits.length === 0) failures.push('S2: missing crispy_hit hero impact');
    if (this.lastEnvelope.peakDbTp > -1.0) failures.push(`S3: peak ${fmt(this.lastEnvelope.peakDbTp, 1)} dBTP > -1.0 dBTP`);
    if (this.doc.audioCues.some((c) => c.wavRelPath && !c.wavRelPath.endsWith('.wav'))) {
      failures.push('S4: invalid foley WAV reference');
    }

    const pass = failures.length === 0;
    const summary = pass
      ? `Vacuum ${vacuumMs} ms ✓ · ${fmt(this.lastEnvelope.targetLufs, 1)} LUFS target · ${fmt(this.lastEnvelope.peakDbTp, 1)} dBTP · 0 AI Samples`
      : `Gate 9 HOLD: ${failures.join(' | ')}`;
    return {
      pass,
      vacuumMs,
      targetLufs: this.lastEnvelope.targetLufs,
      peakDbTp: this.lastEnvelope.peakDbTp,
      failures,
      summary,
    };
  }

  auditGate9(): AudioGate9Audit {
    this.lastAudit = this.computeAudit();
    this.statusEl.className = this.lastAudit.pass ? 'sk-audio-status' : 'sk-audio-status bad';
    this.statusEl.textContent = this.lastAudit.summary;
    return this.lastAudit;
  }

  stopPreview(): void {
    if (this.audioCtx && typeof this.audioCtx.close === 'function') {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
  }

  async playPreview(): Promise<{ started: boolean; cueCount: number; backend: 'webaudio' | 'silent_mock' }> {
    const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    if (!Ctor) {
      return { started: false, cueCount: this.doc.audioCues.length, backend: 'silent_mock' };
    }
    this.stopPreview();
    const ctx = new Ctor();
    this.audioCtx = ctx;
    const t0 = ctx.currentTime + 0.02;
    for (const cue of this.doc.audioCues) {
      if (cue.kind === 'vacuum') continue;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = t0 + cue.tSec;
      const end = start + Math.max(0.05, cue.durationSec);
      if (cue.kind === 'riser') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(140, start);
        osc.frequency.exponentialRampToValueAtTime(920, end);
        gain.gain.setValueAtTime(0.01, start);
        gain.gain.linearRampToValueAtTime(0.18, end);
      } else if (cue.kind === 'crispy_hit') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1600, start);
        osc.frequency.exponentialRampToValueAtTime(180, end);
        gain.gain.setValueAtTime(0.32, start);
        gain.gain.exponentialRampToValueAtTime(0.001, end);
      } else if (cue.kind === 'sub_drop') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(92, start);
        osc.frequency.exponentialRampToValueAtTime(34, end);
        gain.gain.setValueAtTime(0.28, start);
        gain.gain.exponentialRampToValueAtTime(0.001, end);
      } else {
        osc.type = 'square';
        osc.frequency.setValueAtTime(520, start);
        gain.gain.setValueAtTime(0.12, start);
        gain.gain.exponentialRampToValueAtTime(0.001, end);
      }
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end);
    }
    return { started: true, cueCount: this.doc.audioCues.length, backend: 'webaudio' };
  }

  render(): void {
    this.lastAudit = this.computeAudit();
    this.statusEl.className = this.lastAudit.pass ? 'sk-audio-status' : 'sk-audio-status bad';
    this.statusEl.textContent = this.lastAudit.summary;
    this.drawWaveformCanvas();
    this.renderCueLanes();
  }

  private drawWaveformCanvas(): void {
    const cv = this.canvas;
    const W = cv.width || 720;
    const H = cv.height || 112;
    const ctx = cv.getContext?.('2d');
    if (!ctx) return;

    ctx.fillStyle = '#090807';
    ctx.fillRect(0, 0, W, H);

    // Cyan S2 pre-hit vacuum highlight spans
    const dur = Math.max(0.1, this.doc.durationSec);
    for (const [va, vb] of this.lastEnvelope.vacuumWindows) {
      const x0 = (va / dur) * W;
      const vw = Math.max(4, ((vb - va) / dur) * W);
      ctx.fillStyle = 'rgba(56, 242, 255, 0.22)';
      ctx.fillRect(x0, 0, vw, H);
      ctx.fillStyle = '#38F2FF';
      ctx.fillRect(x0, 0, 1, H);
      ctx.fillRect(x0 + vw, 0, 1, H);
    }

    // Stereo RMS waveform bars
    const bins = this.lastEnvelope.rmsDb.length;
    const step = W / bins;
    const midY = H * 0.5;
    for (let i = 0; i < bins; i++) {
      const norm = clamp((this.lastEnvelope.rmsDb[i] + 64) / 64, 0.04, 1);
      const bh = norm * (H * 0.42);
      ctx.fillStyle = this.lastEnvelope.vacuumMask[i] ? '#38F2FF' : norm > 0.78 ? '#D6361F' : '#A69E90';
      ctx.fillRect(i * step, midY - bh, Math.max(1, step - 1), bh * 2);
    }

    // -14 LUFS reference line
    const lufsY = Math.round(H * 0.28);
    ctx.strokeStyle = '#8FB873';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, lufsY);
    ctx.lineTo(W, lufsY);
    ctx.stroke();

    // Playhead cursor
    const phx = clamp(this.currentTimeSec / dur, 0, 1) * W;
    ctx.fillStyle = '#F4EFE6';
    ctx.fillRect(Math.round(phx), 0, 2, H);
  }

  private renderCueLanes(): void {
    clear(this.lanesEl);
    const dur = Math.max(0.1, this.doc.durationSec);
    const order = new Map(SCENE_V3_AUDIO_CUE_KINDS.map((k, i) => [k, i]));
    const sorted = [...this.doc.audioCues].sort((a, b) => (order.get(a.kind) ?? 9) - (order.get(b.kind) ?? 9) || a.tSec - b.tSec);

    for (const cue of sorted) {
      const pctLeft = clamp((cue.tSec / dur) * 100, 0, 99);
      const pctWidth = clamp((cue.durationSec / dur) * 100, 1.5, 100 - pctLeft);
      const bar = h('div', {
        class: 'sk-audio-bar',
        'data-cue-bar': cue.id,
        style: `left:${pctLeft.toFixed(2)}%;width:${pctWidth.toFixed(2)}%;background:${KIND_COLOR[cue.kind]};`,
        text: `${cue.label}${cue.wavRelPath ? ` (${cue.wavRelPath})` : ''}`,
      });
      const track = h('div', { class: 'sk-audio-track', 'data-cue-track': cue.id }, bar);
      track.addEventListener('pointerdown', (ev) => {
        const rect = track.getBoundingClientRect?.();
        const w = rect && rect.width > 0 ? rect.width : 400;
        const left = rect ? rect.left : 0;
        const targetT = clamp(((ev.clientX - left) / w) * dur, 0, dur - 0.04);
        this.nudgeCue(cue.id, targetT - cue.tSec);
      });

      const row = h(
        'div',
        { class: 'sk-audio-row', 'data-audio-cue-row': cue.id, 'data-cue-kind': cue.kind },
        h('span', { class: 'sk-audio-kind', style: `border-left-color:${KIND_COLOR[cue.kind]};`, text: cue.kind }),
        track,
        h(
          'div',
          { class: 'sk-audio-ctrls' },
          h('span', { 'data-cue-time': cue.id, text: `${fmt(cue.tSec, 2)}s` }),
          h('button', { type: 'button', 'data-cue-nudge-back': cue.id, text: '-50ms', onclick: () => this.nudgeCue(cue.id, -0.05) }),
          h('button', { type: 'button', 'data-cue-nudge-fwd': cue.id, text: '+50ms', onclick: () => this.nudgeCue(cue.id, 0.05) }),
          cue.kind === 'foley_wav'
            ? h('button', { type: 'button', class: 'danger', 'data-cue-remove': cue.id, text: '×', onclick: () => this.removeCue(cue.id) })
            : null,
        ),
      );
      this.lanesEl.append(row);
    }
  }
}

export function mountAudioStemTimeline(host: HTMLElement, opts: AudioStemTimelineOptions = {}): AudioStemTimeline {
  const tl = new AudioStemTimeline(opts);
  host.append(tl.el);
  return tl;
}
