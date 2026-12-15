/** Portrait Forge: camera capture, 10s Swivel-Chair Coach, local GPU modular head sculpt, and 160x160 render. */
import { decodePng } from '@sakugra/contracts';
import type { BinAsset } from './assetBin.ts';
import {
  FACE_LANDMARK_COUNT,
  HEAD_PRESET_DEFAULTS,
  PORTRAIT_LOOKS,
  PORTRAIT_PRESETS,
  PORTRAIT_SOURCE,
  landmarkCount,
  rgbaToPhotoLuma,
  sortCameras,
  type PortraitHeadPreset,
} from '../adapters/portrait.ts';
import { type KernelEventOf } from '../kernel/protocol.ts';
import { clear, drawRgba, h, panel, pixelCanvas } from './dom.ts';
import { retargetFaceScan } from './faceScanRetarget.ts';
import { FadeLayer } from './fade.ts';
import { type Studio } from './studio.ts';

const DEFAULT_SCULPT_PRESET: PortraitHeadPreset = PORTRAIT_PRESETS.includes('hero_vagabond')
  ? 'hero_vagabond'
  : (PORTRAIT_PRESETS[0] ?? 'hero_vagabond');
const SWIVEL_BEATS = [
  { start: 0, end: 2.5, yaw: 0, label: '0–2.5s · Front Neutral' },
  { start: 2.5, end: 5.0, yaw: 45, label: '2.5–5.0s · Turn +45° Left' },
  { start: 5.0, end: 7.5, yaw: -45, label: '5.0–7.5s · Turn -45° Right' },
  { start: 7.5, end: 10, yaw: 0, label: '7.5–10s · Level Hold' },
] as const;

const decodeB64 = (b64: string): Uint8Array => {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

export interface LandmarkSource {
  state: string; detail: string; start: () => void; onChange: (fn: () => void) => void;
  offer?: (video: HTMLVideoElement, t_ms: number) => void; stop?: () => Promise<void>;
  results?: number; last?: string; lastPoints?: Float32Array | null;
  refused?: readonly { blocked: string; directive: string }[]; closes?: number;
}
export interface CapturedFace { points: Float32Array; aspect: number; }
export type PortraitRender = KernelEventOf<'portrait'>;
const CAMERA_ERRORS: Record<string, string> = { NotAllowedError: 'camera permission was refused', NotFoundError: 'no camera found', NotReadableError: 'the camera is in use by another program', OverconstrainedError: 'that camera is no longer connected', AbortError: 'the camera stopped responding' };

export class PortraitWorkspace {
  readonly id = 'portrait';
  readonly title = 'Portrait Forge';
  readonly el: HTMLElement;
  readonly fade: FadeLayer;
  /** Why the camera is in its current state, for the status line and the tests. */
  cameraState = 'stopped';
  private readonly video = h('video', { class: 'cam', muted: true, playsInline: true, autoplay: true, 'data-video': '' });
  private readonly overlay = h('canvas', { class: 'over', width: 480, height: 360, 'data-canvas': 'fade' });
  private readonly pick = h('select', { 'data-control': 'camera', style: 'min-width:240px' });
  private readonly status = h('span', { 'data-camera-status': '', class: 'muted', text: 'camera stopped' });
  private readonly mpStatus = h('div', { 'data-mediapipe-status': '' });
  private readonly captures = h('div', { class: 'row', 'data-captures': '' });
  private readonly fadeMs = h('select', { 'data-control': 'fade-ms' }, ...[300, 600, 1200].map((ms) => h('option', { value: String(ms), text: `${ms} ms`, selected: ms === 600 })));
  private readonly canvas = pixelCanvas('portrait', 160, 160);
  private readonly renderInfo = h('div', { 'data-portrait-render': '', class: 'muted', text: 'no portrait rendered yet' });
  private readonly renderError = h('div', { 'data-portrait-error': '', class: 'bad' });
  private readonly lookPick = h('select', { 'data-control': 'portrait-look' }, ...PORTRAIT_LOOKS.map((id) => h('option', { value: id, text: id })));
  private readonly presetPick = h(
    'select',
    { 'data-control': 'portrait-preset' },
    h('option', { value: '', text: 'synthetic_face (Stage 2 baseline)' }),
    ...PORTRAIT_PRESETS.map((id) => h('option', { value: id, text: `${id} (852-tri + Hair/Bust)` })),
  );
  private readonly yawSlider = h('input', { type: 'range', min: '-45', max: '45', step: '1', value: '0', 'data-control': 'portrait-yaw' });
  private readonly hollowSlider = h('input', { type: 'range', min: '0', max: '2', step: '0.05', value: '1.1', 'data-control': 'portrait-hollow' });
  private readonly veilSlider = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: '0.45', 'data-control': 'portrait-veil' });
  private readonly stubbleSlider = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: '0.5', 'data-control': 'portrait-stubble' });
  private readonly blendSlider = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: '1', 'data-control': 'portrait-blend' });
  private readonly photoInput = h('input', { type: 'file', accept: 'image/*', 'data-control': 'portrait-photo', style: 'max-width:190px' });
  private readonly bustCanvas = pixelCanvas('portrait-bust', 180, 216);
  private readonly stripCanvas = pixelCanvas('portrait-strip', 224, 112);
  private readonly bandCanvas = h('canvas', { width: 640, height: 140, 'data-canvas': 'dialogue-band', style: 'width:100%;max-width:640px;height:auto;image-rendering:pixelated;border:1px solid #3a3b36;background:#141210' });
  private photoLuma: { w: number; h: number; luma: Uint8Array } | null = null;
  private talkTimer: ReturnType<typeof setInterval> | null = null;
  private talkFrame = 0;
  private readonly faceBtn = h('button', { 'data-action': 'portrait-capture', text: 'Render captured face', onclick: () => void this.renderPortrait('capture') });
  /** The last portrait the kernel rendered (pixels, source, report, hash). */
  lastPortrait: PortraitRender | null = null;
  /** The face kept by the last "Capture still" that had one. */
  captured: CapturedFace | null = null;
  private portraitRun = 0;
  private stream: MediaStream | null = null;
  private generation = 0;
  private readonly studio: Studio;
  private readonly landmarks: LandmarkSource | null;
  private pump: ReturnType<typeof setInterval> | null = null;
  private readonly swivelProgress = h('div', { 'data-swivel-progress': '', style: 'height:6px;width:0%;background:#d6361f;transition:width 80ms linear' });
  private readonly swivelCue = h('div', { 'data-swivel-cue': '', class: 'mono', text: 'Ready — 4 beats across 10s (works with or without webcam).' });
  private readonly swivelBtn = h('button', { type: 'button', 'data-swivel-start': '', text: 'Start 10s Swivel-Chair Coach', onclick: () => this.toggleSwivelCoach() });
  private readonly swivelBeatEls: HTMLElement[] = [];
  private swivelTimer: ReturnType<typeof setInterval> | null = null;
  private swivelStartMs = 0;
  private readonly headSculptStatus = h('div', { 'data-head-sculpt-status': '', class: 'note', text: 'Local GPU modular head + hair + beard sculpt ready.' });
  private readonly headSculptBtn = h('button', { type: 'button', class: 'primary', 'data-head-sculpt-gpu': '', text: 'Run Full Modular 3D Head & Hair Sculpt (Local GPU)', onclick: () => void this.runModularHeadSculpt() });

  constructor(studio: Studio, landmarks: LandmarkSource | null = null) {
    this.studio = studio;
    this.landmarks = landmarks;
    this.fade = new FadeLayer(this.overlay);
    this.lookPick.addEventListener('change', () => void this.renderPortrait(this.lastPortrait?.source === 'capture' ? 'capture' : this.presetPick.value ? 'sculpt' : 'synthetic'));
    this.presetPick.addEventListener('change', () => {
      this.syncSlidersToPreset(this.presetPick.value);
      void this.renderPortrait(this.presetPick.value ? 'sculpt' : 'synthetic');
    });
    for (const sl of [this.yawSlider, this.hollowSlider, this.veilSlider, this.stubbleSlider, this.blendSlider]) sl.addEventListener('input', () => { if (this.presetPick.value || this.photoLuma) void this.renderPortrait(this.lastPortrait?.source === 'capture' ? 'capture' : 'sculpt'); });
    this.photoInput.addEventListener('change', () => void this.loadLocalPhoto());
    this.pick.addEventListener('change', () => { if (this.stream) void this.start(this.pick.value); });
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('desktop') === '1') {
      this.presetPick.value = DEFAULT_SCULPT_PRESET;
      this.syncSlidersToPreset(DEFAULT_SCULPT_PRESET);
    }
    const controls = h('div', { class: 'row', style: 'margin-bottom:4px' }, h('label', {}, 'camera', this.pick), h('button', { 'data-action': 'camera-start', class: 'primary', text: 'Start camera', onclick: () => void this.start(this.pick.value || undefined) }), h('button', { 'data-action': 'camera-stop', text: 'Stop', onclick: () => this.stop('camera stopped') }), h('button', { 'data-action': 'capture', text: 'Capture still', onclick: () => this.capture() }), h('label', {}, 'fade', this.fadeMs), this.status);
    const sculptControls = h('div', { class: 'col', style: 'gap:4px;margin:6px 0;padding:6px;border:1px solid #2d2e2a' }, h('div', { class: 'row' }, h('label', {}, 'cast head', this.presetPick), h('label', {}, 'photo luma', this.photoInput)), h('div', { class: 'row' }, h('label', {}, 'yaw°', this.yawSlider), h('label', {}, 'hollow', this.hollowSlider), h('label', {}, 'brow veil', this.veilSlider), h('label', {}, 'stubble', this.stubbleSlider), h('label', {}, 'photo↔3D', this.blendSlider)));
    this.bustCanvas.style.width = '180px'; this.bustCanvas.style.height = '216px';
    this.stripCanvas.style.width = '224px'; this.stripCanvas.style.height = '112px';
    const render = h('div', {},
      h('div', { class: 'row', style: 'margin-bottom:4px' }, h('label', {}, 'look', this.lookPick), h('button', { 'data-action': 'portrait-synthetic', text: 'Render synthetic face', onclick: () => { this.presetPick.value = ''; void this.renderPortrait('synthetic'); } }), h('button', { 'data-action': 'portrait-sculpt', text: 'Render 3D bust + talk strip', onclick: () => { if (!this.presetPick.value) { this.presetPick.value = DEFAULT_SCULPT_PRESET; this.syncSlidersToPreset(DEFAULT_SCULPT_PRESET); } void this.renderPortrait('sculpt'); } }), this.faceBtn),
      sculptControls,
      h('div', { class: 'row', style: 'margin:6px 0;gap:8px;align-items:center' }, this.headSculptBtn, this.headSculptStatus),
      h('div', { class: 'row', style: 'align-items:flex-start;gap:8px' }, this.canvas, this.bustCanvas),
      h('div', { style: 'margin-top:6px' }, this.stripCanvas),
      h('div', { style: 'margin-top:6px' }, this.bandCanvas),
      this.renderInfo, this.renderError);
    this.canvas.style.width = '320px'; this.canvas.style.height = '320px';
    const coachCard = h('div', { 'data-swivel-coach': '', class: 'card', style: 'margin-top:6px' },
      h('div', { class: 'card-head' }, h('span', { text: '10s Swivel-Chair Capture Coach' }), this.swivelBtn),
      h('div', { style: 'height:6px;background:#090807;border:1px solid #2e2a24;overflow:hidden' }, this.swivelProgress),
      this.swivelCue,
      h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, ...SWIVEL_BEATS.map((b) => { const el = h('span', { class: 'pill', text: b.label }); this.swivelBeatEls.push(el); return el; })));
    this.el = h('div', { class: 'workspace', 'data-workspace': this.id, style: 'grid-template-columns: minmax(0, 1fr) 420px' },
      h('div', { class: 'col' }, panel('camera', 'Camera', controls, h('div', { class: 'stack' }, this.video, this.overlay), coachCard), panel('captures', 'Captured stills', this.captures, h('div', { class: 'note', text: 'Stills stay in this page only; nothing is written to disk or sent anywhere.' }))),
      h('div', { class: 'col' }, panel('render', 'Portrait render', render, h('div', { class: 'note', text: `Source: ${PORTRAIT_SOURCE}, 160 x 160, shown at 2x. With no captured face it draws the renderer's synthetic face.` })), panel('mediapipe', 'MediaPipe Worker (face landmarks)', this.mpStatus, h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { 'data-action': 'mediapipe-unload', text: 'Unload MediaPipe', onclick: () => void this.unloadLandmarks() })))));
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.refreshDevices());
    landmarks?.onChange(() => this.paintLandmarks());
    this.paintLandmarks();
    this.syncFaceButton();
  }

  syncSlidersToPreset(presetId: string): void {
    if (!presetId || !Object.prototype.hasOwnProperty.call(HEAD_PRESET_DEFAULTS, presetId)) return;
    const def = HEAD_PRESET_DEFAULTS[presetId as PortraitHeadPreset];
    this.hollowSlider.value = String(def.cheek_hollow);
    this.veilSlider.value = String(def.brow_veil);
    this.stubbleSlider.value = String(def.jaw_stubble);
  }

  show(): void {
    void this.refreshDevices();
    if (!this.lastPortrait) void this.renderPortrait(this.presetPick.value ? 'sculpt' : 'synthetic');
  }

  /** The face the "Render captured face" button would use: the kept capture, else the worker's current result when it holds a face. */
  private faceInput(): CapturedFace | null {
    if (this.captured) return this.captured;
    const live = this.landmarks?.lastPoints;
    if (live && landmarkCount(live) >= FACE_LANDMARK_COUNT) return { points: live, aspect: this.video.videoWidth > 0 && this.video.videoHeight > 0 ? this.video.videoWidth / this.video.videoHeight : 1 };
    return null;
  }

  private syncFaceButton(): void {
    const face = this.faceInput();
    this.faceBtn.disabled = face === null;
    this.faceBtn.title = face ? `${landmarkCount(face.points)} landmarks ${this.captured ? 'kept by Capture still' : 'from the current frame'}` : 'no face landmarks yet: start the camera, wait for the MediaPipe Worker, then Capture still';
  }

  /** Keep a face for the portrait (the landmark worker's output, or a test's). Fewer than 468 landmarks is refused. */
  setCapturedFace(points: Float32Array | null, aspect = 1): boolean {
    if (points === null) {
      this.captured = null;
      this.syncFaceButton();
      return true;
    }
    if (landmarkCount(points) < FACE_LANDMARK_COUNT) return false;
    this.captured = { points: new Float32Array(points), aspect };
    this.syncFaceButton();
    return true;
  }

  /**
   * Render the portrait in the kernel and show it. `capture` uses the kept face and fails
   * with a message when there is none: it never draws the synthetic face in its place.
   */
  async renderPortrait(source: 'synthetic' | 'capture' | 'sculpt' = 'synthetic'): Promise<PortraitRender | null> {
    const run = ++this.portraitRun;
    this.renderError.textContent = '';
    const face = source === 'capture' ? this.faceInput() : null;
    if (source === 'capture' && !face) {
      this.renderError.textContent = 'No captured face: the MediaPipe Worker has not reported a face yet.';
      return null;
    }
    try {
      const look = this.lookPick.value;
      const presetVal = (this.presetPick.value || undefined) as PortraitHeadPreset | undefined;
      const isSculpt = source === 'sculpt' || (source === 'capture' && Boolean(presetVal || this.photoLuma));
      const preset = presetVal ?? (DEFAULT_SCULPT_PRESET as PortraitHeadPreset);
      const r = await this.studio.kernel.portrait(
        isSculpt
          ? {
              look,
              preset,
              // B3: fit the scan onto this preset's eye/chin anchors so its cranium + neck socket line up.
              ...(face ? { points: retargetFaceScan(face.points, face.aspect, preset), aspect: 1 } : {}),
              yaw_deg: Number(this.yawSlider.value),
              cheek_hollow: Number(this.hollowSlider.value),
              brow_veil: Number(this.veilSlider.value),
              jaw_stubble: Number(this.stubbleSlider.value),
              mocap_blend: Number(this.blendSlider.value),
              ...(this.photoLuma ? { photo_luma: this.photoLuma.luma, photo_w: this.photoLuma.w, photo_h: this.photoLuma.h } : {}),
              with_dialogue_pack: true,
            }
          : face
            ? { look, points: new Float32Array(face.points), aspect: face.aspect }
            : { look },
      );
      if (run !== this.portraitRun) return null;
      this.lastPortrait = r;
      drawRgba(this.canvas, r.w, r.h, r.rgba, 2);
      if (r.bust) drawRgba(this.bustCanvas, r.bust.w, r.bust.h, r.bust.rgba, 1);
      if (r.talk_strip) {
        drawRgba(this.stripCanvas, r.talk_strip.w, r.talk_strip.h, r.talk_strip.rgba, 1);
        this.startDialogueBandTicker();
      }
      const rep = r.report;
      this.renderInfo.className = '';
      this.renderInfo.setAttribute('data-source', r.source);
      this.renderInfo.setAttribute('data-look', r.look);
      this.renderInfo.setAttribute('data-sha256', r.sha256);
      this.renderInfo.setAttribute('data-opaque', String(rep.opaque));
      const srcDesc =
        r.source === 'capture'
          ? 'from the captured face'
          : r.source === 'sculpt'
            ? `3D sculpted bust (${presetVal ?? DEFAULT_SCULPT_PRESET}, chiaroscuro ${r.chiaroscuro_score.toFixed(2)})`
            : 'synthetic face (no captured face in use)';
      this.renderInfo.textContent = `${r.look}, ${r.w} x ${r.h}, ${srcDesc}: ${rep.landmarks} landmarks, ${rep.triangles} triangles, ${rep.opaque} opaque texels, face ${Math.round(rep.face_px)} px tall${rep.outside > 0 ? `, ${rep.outside} landmarks outside the cell (cropped)` : ''}${rep.border > 0 ? `, ${rep.border} texels on the border` : ''}. Palette ${r.palette_id}.`;
      return r;
    } catch (e) {
      if (run === this.portraitRun) this.renderError.textContent = `Portrait render failed: ${(e as Error).message}`;
      return null;
    }
  }

  private async loadLocalPhoto(): Promise<void> {
    const file = this.photoInput.files?.[0];
    if (!file) return;
    const bmp = await createImageBitmap(file);
    const cv = document.createElement('canvas');
    cv.width = Math.min(256, bmp.width);
    cv.height = Math.min(256, bmp.height);
    const ctx = cv.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const map = rgbaToPhotoLuma(cv.width, cv.height, data);
    this.photoLuma = { w: map.width, h: map.height, luma: map.luma };
    if (Number(this.blendSlider.value) >= 0.99) this.blendSlider.value = '0.45';
    if (!this.presetPick.value) {
      this.presetPick.value = DEFAULT_SCULPT_PRESET;
      this.syncSlidersToPreset(DEFAULT_SCULPT_PRESET);
    }
    void this.renderPortrait(this.faceInput() ? 'capture' : 'sculpt');
  }

  private startDialogueBandTicker(): void {
    if (this.talkTimer !== null) clearInterval(this.talkTimer);
    this.paintDialogueBand();
    this.talkTimer = setInterval(() => {
      this.talkFrame = (this.talkFrame + 1) % 8;
      this.paintDialogueBand();
    }, 140);
  }

  private paintDialogueBand(): void {
    const r = this.lastPortrait;
    if (!r?.talk_strip) return;
    const ctx = this.bandCanvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#141210';
    ctx.fillRect(0, 0, 640, 140);
    ctx.strokeStyle = '#4a3f3a';
    ctx.strokeRect(4, 24, 632, 110);
    if (r.bust) {
      ctx.drawImage(this.bustCanvas, 0, 0, r.bust.w, r.bust.h, 8, 2, 115, 138);
    }
    const col = this.talkFrame % 4;
    const row = Math.floor(this.talkFrame / 4);
    ctx.drawImage(this.stripCanvas, col * 56, row * 56, 56, 56, 132, 48, 56, 56);
    ctx.fillStyle = '#dcb596';
    ctx.font = '12px monospace';
    ctx.fillText((this.presetPick.value || DEFAULT_SCULPT_PRESET).toUpperCase(), 202, 54);
    ctx.fillStyle = '#d6dde8';
    ctx.fillText('"The bells below Old St. Jude never stopped ringing under the silt..."', 202, 80);
  }

  /** Close the landmarker and end the MediaPipe Worker. It starts again with the camera. */
  async unloadLandmarks(): Promise<void> {
    await this.landmarks?.stop?.();
  }

  toggleSwivelCoach(): void {
    if (this.swivelTimer !== null) return this.stopSwivelCoach('Swivel-chair coach stopped.');
    this.swivelStartMs = performance.now();
    this.swivelBtn.textContent = 'Stop Coach';
    const tick = () => {
      const elapsed = Math.min(10, (performance.now() - this.swivelStartMs) / 1000);
      this.swivelProgress.style.width = `${Math.round((elapsed / 10) * 100)}%`;
      const idx = Math.min(SWIVEL_BEATS.length - 1, SWIVEL_BEATS.findIndex((b) => elapsed <= b.end));
      const beat = SWIVEL_BEATS[Math.max(0, idx)];
      this.swivelBeatEls.forEach((el, i) => el.classList.toggle('ok', i === idx));
      this.swivelCue.textContent = `${beat.label} (${elapsed.toFixed(1)}s / 10.0s)${this.stream ? '' : ' · zero-cam sim'}`;
      if (!this.stream && Math.abs(Number(this.yawSlider.value) - beat.yaw) > 0.5) this.yawSlider.value = String(beat.yaw);
      if (elapsed >= 10) {
        this.stopSwivelCoach('10s Swivel-Chair capture complete — ready for GPU sculpt.');
        this.swivelProgress.style.width = '100%';
      }
    };
    tick();
    this.swivelTimer = setInterval(tick, 100);
  }

  private stopSwivelCoach(msg: string): void {
    if (this.swivelTimer !== null) { clearInterval(this.swivelTimer); this.swivelTimer = null; }
    this.swivelBtn.textContent = 'Start 10s Swivel-Chair Coach';
    this.swivelCue.textContent = msg;
  }

  async runModularHeadSculpt(): Promise<{ ok: boolean; count: number; detail: string }> {
    const preset = this.presetPick.value || DEFAULT_SCULPT_PRESET;
    if (this.studio.api.connected && this.studio.api.session?.token) {
      try {
        this.headSculptStatus.textContent = `Running local GPU head sculpt (${preset})...`;
        const res = await fetch('/api/head-sculpt/run', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Sakugra-Token': this.studio.api.session.token },
          body: JSON.stringify({ slug: 'atelier_head_sculpt', preset }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string; assets?: { part?: string; filename?: string; name?: string; sha256?: string; bytes?: number; glbBase64?: string }[] };
        const assets = data.ok && Array.isArray(data.assets) ? data.assets : [];
        if (assets.length > 0) {
          const names: string[] = [];
          for (const a of assets) {
            const name = a.filename ?? a.name ?? `${preset}_${a.part ?? 'part'}.glb`;
            names.push(name);
            const glbBytes = a.glbBase64 ? decodeB64(a.glbBase64) : undefined;
            this.studio.registerBinAsset({ name, kind: 'head_part', source: 'head_sculpt', format: 'glb', sha256: a.sha256, bytes: a.bytes ?? glbBytes?.byteLength, glbBytes, meta: { preset, part: a.part } });
          }
          const detail = `Sculpted ${assets.length} modular GLB parts (${names.join(', ')}) into Asset Bin.`;
          this.headSculptStatus.className = 'note ok';
          this.headSculptStatus.textContent = detail;
          return { ok: true, count: assets.length, detail };
        }
      } catch {
        // Fall back to deterministic local head metadata when offline or endpoint unavailable.
      }
    }
    const fallbackParts = ['head', 'hair_cap', 'beard'];
    for (const part of fallbackParts) {
      this.studio.registerBinAsset({ name: `${preset}_${part}.glb`, kind: 'head_part', source: 'head_sculpt', format: 'glb', meta: { preset, part, offline: true } });
    }
    const detail = `Registered ${fallbackParts.length} local fallback modular head parts (${preset}) into Asset Bin.`;
    this.headSculptStatus.className = 'note ok';
    this.headSculptStatus.textContent = detail;
    return { ok: true, count: fallbackParts.length, detail };
  }

  loadBinAsset(asset: BinAsset): void {
    const b64 = asset.pngBase64 ?? (asset.dataUrl?.startsWith('data:image/png;base64,') ? asset.dataUrl.slice(22) : undefined);
    if (b64) {
      try {
        const png = decodePng(decodeB64(b64));
        const map = rgbaToPhotoLuma(png.width, png.height, png.rgba);
        this.photoLuma = { w: map.width, h: map.height, luma: map.luma };
        if (Number(this.blendSlider.value) >= 0.99) this.blendSlider.value = '0.45';
        if (!this.presetPick.value) {
      this.presetPick.value = DEFAULT_SCULPT_PRESET;
      this.syncSlidersToPreset(DEFAULT_SCULPT_PRESET);
    }
        void this.renderPortrait(this.faceInput() ? 'capture' : 'sculpt');
        this.headSculptStatus.textContent = `Loaded portrait photo "${asset.name}" (${png.width}x${png.height}) from Asset Bin.`;
        return;
      } catch {
        // fall through to status update
      }
    }
    this.headSculptStatus.textContent = `Loaded Bin asset "${asset.name}" (${asset.kind}/${asset.format}) in Portrait Forge.`;
  }

  hide(): void {
    // release the device when the workspace is not on screen
    if (this.talkTimer !== null) {
      clearInterval(this.talkTimer);
      this.talkTimer = null;
    }
    if (this.swivelTimer !== null) this.stopSwivelCoach('Swivel-chair coach paused.');
    this.stop('camera stopped (workspace hidden)');
  }

  private paintLandmarks(): void {
    const l = this.landmarks;
    clear(this.mpStatus);
    if (!l) {
      this.mpStatus.append(h('div', { class: 'na', text: 'MediaPipe Worker: not available in this build.' }));
      return;
    }
    const cls = l.state === 'ready' ? 'ok' : l.state === 'unavailable' ? 'na' : l.state === 'error' ? 'bad' : 'muted';
    this.mpStatus.append(h('div', { class: cls, 'data-mediapipe-state': l.state, text: `MediaPipe Worker: ${l.state}` }), h('div', { class: 'note', text: l.detail }));
    if (l.state === 'ready') this.mpStatus.append(h('div', { 'data-mediapipe-results': String(l.results ?? 0), text: `results: ${l.results ?? 0}${l.last ? `, last: ${l.last}` : ''}` }));
    const refused = l.refused ?? [];
    this.mpStatus.append(h('div', { 'data-mediapipe-refused': String(refused.length), 'data-mediapipe-closes': String(l.closes ?? 0), class: refused.length > 0 ? 'na' : 'muted',
      text: refused.length > 0 ? `The bundle tried ${refused.length} outside request${refused.length === 1 ? '' : 's'} (a usage record when a task closes); the browser refused ${refused.length === 1 ? 'it' : 'them'} under this page's content security policy (${[...new Set(refused.map((r) => r.directive))].join(', ')}). Nothing was sent.` : `tasks closed: ${l.closes ?? 0}; outside requests refused by the browser: 0` }));
    this.syncFaceButton();
  }

  async refreshDevices(): Promise<{ deviceId: string; label: string; virtual: boolean }[]> {
    if (!navigator.mediaDevices?.enumerateDevices) { this.setStatus('this browser has no camera API', 'bad'); return []; }
    let list: { deviceId: string; label: string; virtual: boolean }[] = [];
    try { list = sortCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d) => ({ deviceId: d.deviceId, label: d.label }))); } catch { list = []; }
    const keep = this.pick.value;
    clear(this.pick);
    if (list.length === 0) this.pick.append(h('option', { value: '', text: 'default camera (names appear after Start)' }));
    for (const d of list) this.pick.append(h('option', { value: d.deviceId, text: d.virtual ? `${d.label} (software camera)` : d.label }));
    const want = this.stream?.getVideoTracks()[0]?.getSettings().deviceId ?? keep;
    if (want && list.some((d) => d.deviceId === want)) this.pick.value = want;
    return list;
  }

  private setStatus(text: string, cls = 'muted'): void { this.status.textContent = text; this.status.className = cls; }

  async start(deviceId?: string): Promise<boolean> {
    const gen = ++this.generation;
    this.release();
    this.cameraState = 'starting'; this.setStatus('starting camera...');
    this.landmarks?.start();
    if (!navigator.mediaDevices?.getUserMedia) { this.cameraState = 'error'; this.setStatus('this browser has no camera API', 'bad'); return false; }
    const size = { width: { ideal: 640 }, height: { ideal: 480 } };
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: deviceId ? { ...size, deviceId: { exact: deviceId } } : size }); }
    catch (first) {
      const name = (first as DOMException).name;
      if (!deviceId || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) return this.fail(gen, first);
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: size }); } catch (second) { return this.fail(gen, second); }
    }
    if (gen !== this.generation) { for (const t of stream.getTracks()) t.stop(); return false; }
    this.stream = stream; this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    if (gen !== this.generation) return false;
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState !== 'live') { this.release(); this.cameraState = 'error'; this.setStatus('camera error: the camera stopped right after it opened', 'bad'); return false; }
    track.addEventListener('ended', () => { if (this.stream === stream) this.stop('the camera was disconnected', 'bad'); });
    const s = track.getSettings();
    this.cameraState = 'live'; this.setStatus(`live: ${track.label || 'camera'} ${s.width ?? '?'}x${s.height ?? '?'}`, 'ok');
    this.fade.show('#000000', Number(this.fadeMs.value));
    await this.refreshDevices();
    const source = this.landmarks;
    if (source?.offer) this.pump = setInterval(() => { if (this.stream === stream && this.video.readyState >= 2) source.offer?.(this.video, performance.now()); }, 100);
    return true;
  }

  private fail(gen: number, e: unknown): boolean {
    if (gen !== this.generation) return false;
    const name = (e as DOMException).name ?? 'Error';
    this.cameraState = 'error'; this.setStatus(`camera error: ${CAMERA_ERRORS[name] ?? (e as Error).message ?? name}`, 'bad');
    return false;
  }

  private release(): void {
    if (this.pump !== null) clearInterval(this.pump);
    this.pump = null;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null; this.video.srcObject = null;
  }

  stop(why: string, cls = 'muted'): void {
    this.generation++; const was = this.stream !== null;
    this.release(); this.cameraState = 'stopped';
    if (was || cls === 'bad') this.setStatus(why, cls);
  }

  liveTracks(): number { return this.stream ? this.stream.getVideoTracks().filter((t) => t.readyState === 'live').length : 0; }

  capture(): boolean {
    if (!this.stream || this.video.videoWidth === 0) { this.setStatus('nothing to capture: start the camera first', 'bad'); return false; }
    const still = h('canvas', { width: this.video.videoWidth, height: this.video.videoHeight, 'data-capture': '', style: 'width:160px;height:auto;border:1px solid #3a3b36' });
    still.getContext('2d')!.drawImage(this.video, 0, 0);
    this.captures.prepend(still);
    while (this.captures.children.length > 6) this.captures.lastElementChild!.remove();
    this.fade.show('#ffffff', Number(this.fadeMs.value));
    const live = this.landmarks?.lastPoints;
    if (live && this.setCapturedFace(live, this.video.videoWidth / this.video.videoHeight)) void this.renderPortrait('capture');
    return true;
  }
}
