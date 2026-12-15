/**
 * SAKUGRA Human Atelier page: one self-contained HTML document (inline CSS/JS under a per-response
 * nonce, inline SVG lockup, system fonts) so it makes zero requests beyond its own `/api/atelier/*`.
 * Thumb-first: >= 48px targets, bottom tab bar on phones, split panes from 900px up.
 */
import { ATELIER_WORKBENCH_ASSET, ATELIER_WORKBENCH_PREFIX } from './atelierWorkbenchAsset.ts';
import { FILM_DOC_EDITOR_CSS } from '../ui/filmDocStyle.ts';
import { FEEDBACK_CSS, buildFeedbackTicket, mountFeedbackDrawer, parameterSnapshotProblem } from '../ui/feedbackDrawer.ts';
import {
  SAKUGRA_ICON_BODIES,
  STYLE_CARTRIDGES,
  renderSakugraCopperplateLockupSvg,
  renderSakugraIconSvg,
  type SakugraIconId,
} from '@sakugra/contracts';

const PRESETS = ['Woodcut Katana Slash', 'Risograph Hand Pinch Spell', 'Sobel ASCII Breakcore Prism'];
const TAKES: [string, SakugraIconId, string][] = [
  ['pinch', 'hand_pinch', 'Hand Pinch'],
  ['whip_slash', 'katana_slash', 'Whip Slash'],
  ['starburst', 'starburst_4pt', 'Starburst'],
  ['head_parallax', 'head_parallax', 'Head Parallax'],
];
const SUBJECTS: [string, string][] = [
  ['emblem', 'Dividers Seal'],
  ['kitsune', 'Calligraphy Spirit'],
  ['bust', '852-Tri Sculpt Bust'],
];

/** Founder Quickstart: three steps (tab each opens) and the one-click demo (a free-core cartridge, so no Pro key is needed). */
export const QUICKSTART_STEPS: [string, string][] = [
  ['mocap', 'PICK RIG OR RECORD WEBCAM MOCAP'],
  ['styles', `CLICK ANY OF THE ${STYLE_CARTRIDGES.length} STYLE CARTRIDGES`],
  ['shot', 'EXPORT SPRITE SHEET / MP4 + VERIFY 0-AI SHA-256 RECEIPT'],
];
export const QUICKSTART_DEMO = { idea: PRESETS[0], cart: 'dore_engraving', subject: 'kitsune' } as const;

let lockup: string | null = null;

const CSS = `
:root{--paper:#F2EAD9;--plate:#FBF6EA;--ink:#12100E;--verm:#FF3F2E;--cob:#1D3B72;--r:6px;--serif:ui-serif,Georgia,"Times New Roman",serif;--mono:ui-monospace,monospace;color-scheme:light}
*{box-sizing:border-box}
html,body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
button,input,textarea,select,label.btn{font:inherit;color:inherit}
header{padding:14px 16px 6px;display:flex;align-items:center;gap:12px}
.lockup{width:min(300px,72vw)}
.lockup svg{width:100%;height:auto;display:block}
.tag{font:600 12px/1.4 var(--mono);letter-spacing:.08em;text-transform:uppercase}
main{padding:0 14px 112px}
section[data-panel]{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
section[hidden]{display:none}
.pane{background:var(--plate);border:2px solid var(--ink);border-radius:var(--r);box-shadow:4px 4px 0 var(--ink);padding:16px}
.pane.sun{border-top:6px solid var(--verm);box-shadow:4px 4px 0 var(--cob)}
h2{margin:0 0 8px;font:600 24px/1.2 var(--serif);letter-spacing:-.01em}
h3{margin:12px 0 6px;font:600 17px/1.3 var(--serif)}
p{margin:0 0 10px}
textarea{width:100%;min-height:96px;border:2px solid var(--ink);border-radius:var(--r);padding:12px;background:var(--paper);resize:vertical}
.row{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0}
button,.btn{min-height:48px;min-width:48px;padding:10px 18px;border:2px solid var(--ink);border-radius:var(--r);background:var(--paper);box-shadow:3px 3px 0 var(--ink);font-weight:700;cursor:pointer;touch-action:manipulation;display:inline-flex;align-items:center;justify-content:center;gap:8px}
.sk-ico{flex:0 0 auto;display:inline-block;vertical-align:middle}
nav.tabs .sk-ico{width:24px;height:24px}
button:active,.btn:active{transform:translate(3px,3px);box-shadow:0 0 0 var(--ink)}
button:focus-visible,.btn:focus-within,a:focus-visible{outline:4px solid var(--cob);outline-offset:2px}
button.go,.btn.go{background:var(--verm);color:var(--ink);font:600 19px/1.2 var(--serif);width:100%;min-height:56px;display:flex}
label.tag{display:block;margin-top:12px}
button[aria-pressed=true]{background:var(--ink);color:var(--paper);box-shadow:3px 3px 0 var(--verm)}
button[aria-pressed=true] .sk-ico,button.go .sk-ico,nav.tabs button[aria-selected=true] .sk-ico{background:var(--plate);border-radius:4px;padding:1.5px;box-sizing:content-box}
button:disabled{opacity:.55;cursor:progress}
.cards{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:4px 4px 12px;margin:0 -4px;-webkit-overflow-scrolling:touch}
.card{flex:0 0 136px;min-height:150px;scroll-snap-align:start;padding:8px;flex-direction:column;align-items:stretch;justify-content:flex-start;text-align:left;font:600 14px/1.2 var(--serif)}
.card .sw{height:64px;border-radius:4px;border:1.5px solid var(--ink);margin-bottom:6px}
.card .code{font:10px/1.3 var(--mono);letter-spacing:.05em;opacity:.8}
.card[aria-pressed=true] .code{opacity:1}
.out img{width:100%;max-width:420px;aspect-ratio:1;display:block;margin:0 auto;border:2px solid var(--ink);border-radius:var(--r);image-rendering:pixelated;background:var(--paper)}
.out img.wide{aspect-ratio:16/9;max-width:none}
.out video{width:100%;aspect-ratio:16/9;display:block;border:2px solid var(--ink);border-radius:var(--r);background:var(--ink)}
.empty{min-height:160px;display:grid;place-items:center;text-align:center;opacity:.7;border:2px dashed var(--ink);border-radius:var(--r);padding:16px}
.receipt{margin-top:12px;padding:12px;border:2px solid var(--ink);border-radius:var(--r);background:var(--paper);font-size:13px;word-break:break-all}
.ok{display:inline-block;background:var(--cob);color:var(--plate);border:2px solid var(--ink);border-radius:4px;padding:2px 10px;font-weight:700;margin-bottom:6px}
.bad{background:var(--verm);color:var(--ink)}
code{font:12px/1.4 var(--mono)}
details summary{min-height:48px;display:flex;align-items:center;cursor:pointer;font-weight:800}
pre{white-space:pre-wrap;font-size:11px;max-height:220px;overflow:auto}
ol.coach{padding-left:22px;margin:6px 0}
ol.coach li{margin:6px 0}
dl.tel{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:14px;margin:10px 0 0}
dl.tel dt{font-weight:800}
dl.tel dd{margin:0}
input[type=range]{width:100%;height:48px;accent-color:var(--ink)}
input[type=file]{position:absolute;opacity:0;width:1px;height:1px}
.status{min-height:24px;font-weight:700}
.status:not(:empty){border-left:4px solid var(--verm);padding-left:8px}
nav.tabs{position:fixed;left:0;right:0;bottom:0;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:var(--plate);border-top:2px solid var(--ink);z-index:5}
nav.tabs button{min-height:60px;flex-direction:column;gap:2px;padding:6px 4px;font-size:12px;box-shadow:2px 2px 0 var(--ink)}
nav.tabs button .ic{font-size:22px;line-height:1}
nav.tabs button[aria-selected=true]{background:var(--ink);color:var(--paper);box-shadow:2px 2px 0 var(--verm)}
.pill{min-height:44px;padding:6px 14px;border-radius:999px;font:700 12px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;box-shadow:2px 2px 0 var(--cob)}
.qs{margin:0 14px 14px;padding:12px 14px;background:var(--plate);border:2px solid var(--ink);border-top:6px solid var(--cob);border-radius:var(--r);box-shadow:4px 4px 0 var(--cob)}
.qs[hidden]{display:none}
.qs ol{list-style:none;margin:8px 0;padding:0;display:grid;gap:8px}
.qs ol button{width:100%;justify-content:flex-start;text-align:left;font:700 12px/1.35 var(--mono);letter-spacing:.06em;box-shadow:2px 2px 0 var(--ink)}
.qs ol b{background:var(--cob);color:var(--plate);border-radius:4px;padding:3px 8px;white-space:nowrap}
.qs .row{margin:4px 0 0}
.qs .go{width:auto;min-height:48px;font-size:16px}
@media (min-width:900px){
  body{display:grid;grid-template-columns:200px 1fr;grid-template-rows:auto auto 1fr;min-height:100vh}
  .qs{grid-column:1/3;margin:0 28px 6px}
  .qs ol{grid-template-columns:repeat(3,1fr)}
  header{grid-column:1/3;padding:20px 28px 10px}
  nav.tabs{position:sticky;top:16px;align-self:start;grid-template-columns:1fr;border:2px solid var(--ink);border-radius:var(--r);box-shadow:4px 4px 0 var(--ink);margin:12px 0 0 24px;padding:10px}
  nav.tabs button{flex-direction:row;justify-content:flex-start;font-size:15px;padding:10px 14px}
  main{padding:12px 28px 40px}
  section[data-panel]{grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:24px;align-items:start}
  .cards{flex-wrap:wrap;overflow:visible}
  .card{flex-basis:128px}
}
`;

const JS = `
(() => {
  const cfg = JSON.parse(document.getElementById('atelier-cfg').textContent);
  const $ = (s) => document.querySelector(s);
  const state = { cart: cfg.cartridges[0].id, subject: 'kitsune' };
  const results = {};
  window.atelier = { state, results };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const ico = (id, sz) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'sk-ico'); s.setAttribute('width', String(sz || 18)); s.setAttribute('height', String(sz || 18)); s.setAttribute('viewBox', '0 0 32 32'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = cfg.icons[id] || ''; return s; };
  const status = (msg) => { $('[data-status]').textContent = msg || ''; };

  async function post(path, body) {
    const r = await fetch('/api/atelier/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': cfg.token }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  async function busy(btn, label, fn) {
    const old = btn.innerHTML;
    btn.disabled = true; btn.textContent = label; status('');
    try { await fn(); } catch (e) { status(String(e.message || e)); } finally { btn.disabled = false; btn.innerHTML = old; }
  }

  function openTab(id) {
    for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === id));
    for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== id;
    status('');
  }
  for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => openTab(b.dataset.tab));

  function receiptBox(j, kind) {
    const rc = el('div', 'receipt');
    const badge = el('span', j.verified ? 'ok' : 'ok bad');
    badge.append(ico(j.verified ? 'seal_check' : 'seal_warn', 16), ' ' + (j.verified ? 'Zero-AI receipt verified' : 'receipt failed'));
    rc.append(badge);
    rc.append(el('div', null, kind + ' SHA-256'), el('code', null, j.sha256), el('div', null, 'Receipt tree SHA-256'), el('code', null, j.receipt.tree_sha256));
    const d = el('details'); d.append(el('summary', null, 'Full provenance receipt'), el('pre', null, JSON.stringify(j.receipt, null, 2))); rc.append(d);
    return rc;
  }
  function showMedia(key, out, j, media, dl) {
    results[key] = j;
    out.replaceChildren();
    dl.dataset.download = key;
    const row = el('div', 'row'); row.append(dl);
    out.append(media, row, receiptBox(j, key === 'mp4' ? 'MP4' : 'PNG'));
    out.dataset.sha = j.sha256;
  }
  function showPng(key, out, j, name, wide) {
    const img = el('img'); img.alt = name; img.src = 'data:image/png;base64,' + j.png_base64; if (wide) img.className = 'wide';
    const dl = el('a', 'btn'); dl.append(ico('download_tray', 18), 'Download PNG'); dl.href = img.src; dl.download = name + '.png';
    showMedia(key, out, j, img, dl);
  }
  function telemetry(out, t) {
    const dl = el('dl', 'tel');
    for (const k of Object.keys(t)) { const v = t[k]; dl.append(el('dt', null, k.replace(/_/g, ' ')), el('dd', null, typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : String(v))); }
    out.append(dl);
  }

  // ---- Tab 1: idea -> co-director
  for (const c of document.querySelectorAll('[data-preset]')) c.addEventListener('click', () => {
    $('#idea').value = c.dataset.preset;
    for (const o of document.querySelectorAll('[data-preset]')) o.setAttribute('aria-pressed', String(o === c));
  });
  $('[data-action=plan]').addEventListener('click', (ev) => busy(ev.currentTarget, 'Directing\\u2026', async () => {
    const idea = $('#idea').value.trim();
    if (!idea) throw new Error('Type an idea or tap a preset first.');
    const j = await post('plan', { idea });
    results.plan = j;
    const out = $('[data-out=plan]');
    out.replaceChildren();
    out.dataset.planCart = j.cartridge.id;
    out.append(el('div', 'tag', 'Recommended cartridge'), el('h2', null, j.cartridge.title + ' \\u00B7 ' + j.cartridge.shortCode));
    out.append(el('p', null, 'Subject: ' + j.subject_label + ' \\u00B7 Rig: ' + j.rig.actor + ' (' + j.rig.joints + ' joints, ' + j.rig.filter + ')'));
    out.append(el('p', null, 'Shot: ' + j.shot.camera + ', ' + j.shot.durationSec + ' s @ ' + j.shot.bpm + ' BPM \\u2014 ' + j.shot.hold));
    out.append(el('h3', null, 'Human mocap coaching \\u2014 ' + j.rig.take));
    const ol = el('ol', 'coach'); for (const s of j.coaching) ol.append(el('li', null, s.cue)); out.append(ol);
    out.append(el('h3', null, 'Style choreography \\u2014 ' + j.cartridge.shortCode));
    const ch = el('dl', 'tel'); ch.dataset.choreography = '';
    for (const [k, label] of [['cameraFraming', 'Framing'], ['calibrationPose', 'Calibrate'], ['speedRhythmRule', 'Rhythm'], ['criticalBodyAngleRule', 'Body angle'], ['rigPairing', 'Rig']]) ch.append(el('dt', null, label), el('dd', null, j.styleChoreography[k]));
    out.append(ch, el('h3', null, 'Recommended engine methods'));
    const ml = el('ol', 'coach'); ml.dataset.methods = '';
    for (const m of j.recommendedMethods) { const li = el('li'); li.append(el('strong', null, m.id + ' ' + m.title), el('div', null, m.whenToUse)); ml.append(li); }
    out.append(ml);
    const use = el('button', 'go'); use.append('Use this cartridge', ico('arrow_right', 18)); use.dataset.action = 'use-plan';
    use.addEventListener('click', () => { pickCart(j.cartridge.id); pickSubject(j.subject); openTab('styles'); });
    out.append(use);
  }));

  // ---- Tab 2: cartridges + subject
  const cards = $('[data-cards]');
  for (const c of cfg.cartridges) {
    const b = el('button', 'card'); b.dataset.cart = c.id; b.setAttribute('aria-pressed', 'false');
    const sw = el('div', 'sw'); sw.style.background = 'linear-gradient(135deg,#' + c.ramp.join(',#') + ')'; sw.style.boxShadow = 'inset 0 -10px 0 #' + c.accent;
    b.append(sw, el('strong', null, c.title), el('span', 'code', c.shortCode + (c.tier === 'free_core' ? ' \\u00B7 FREE' : '')));
    b.addEventListener('click', () => pickCart(c.id));
    cards.append(b);
  }
  function pickCart(id) {
    state.cart = id;
    for (const b of document.querySelectorAll('[data-cart]')) b.setAttribute('aria-pressed', String(b.dataset.cart === id));
    const c = cfg.cartridges.find((x) => x.id === id); for (const n of document.querySelectorAll('[data-cart-name]')) n.textContent = c.title;
  }
  function pickSubject(id) {
    state.subject = id;
    for (const b of document.querySelectorAll('[data-subject]')) b.setAttribute('aria-pressed', String(b.dataset.subject === id));
  }
  for (const b of document.querySelectorAll('[data-subject]')) b.addEventListener('click', () => pickSubject(b.dataset.subject));
  pickCart(state.cart); pickSubject(state.subject);
  $('[data-action=render]').addEventListener('click', (ev) => busy(ev.currentTarget, 'Drawing\\u2026', async () => {
    const j = await post('render', { cartridgeId: state.cart, subject: state.subject });
    showPng('render', $('[data-out=render]'), j, 'sakugra-' + j.cartridge + '-' + j.subject);
  }));

  // ---- Tab 3: camera / mocap FX
  const N = 96;
  async function lumaFromFile(file) {
    let src;
    if (file.type.startsWith('video/')) {
      src = el('video'); src.muted = true; src.playsInline = true; src.src = URL.createObjectURL(file);
      await new Promise((ok, fail) => { src.onloadeddata = ok; src.onerror = () => fail(new Error('cannot read that video')); });
      src.currentTime = Math.min(0.5, (src.duration || 1) / 2);
      await new Promise((ok) => { src.onseeked = ok; });
    } else {
      src = await createImageBitmap(file);
    }
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height, s = Math.min(sw, sh);
    const cv = $('[data-canvas=luma]'); const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, (sw - s) / 2, (sh - s) / 2, s, s, 0, 0, N, N);
    if (src.src) URL.revokeObjectURL(src.src);
    const px = g.getImageData(0, 0, N, N).data; const luma = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) luma[i] = Math.round(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
    const gray = g.createImageData(N, N); for (let i = 0; i < N * N; i++) { gray.data[i * 4] = gray.data[i * 4 + 1] = gray.data[i * 4 + 2] = luma[i]; gray.data[i * 4 + 3] = 255; }
    g.putImageData(gray, 0, 0); cv.hidden = false;
    let bin = ''; for (let i = 0; i < luma.length; i++) bin += String.fromCharCode(luma[i]);
    return btoa(bin);
  }
  const light = $('#light');
  light.addEventListener('input', () => { $('[data-light-label]').textContent = light.value + '\\u00B0'; });
  async function stylize(body, btn) {
    await busy(btn, 'Stylizing\\u2026', async () => {
      const j = await post('mocap-stylize', Object.assign({ cartridgeId: state.cart, subject: state.subject, lightAzimuthDeg: Number(light.value) }, body));
      const out = $('[data-out=mocap]');
      showPng('mocap', out, j, 'sakugra-mocap-' + j.cartridge);
      telemetry(out, j.telemetry);
    });
  }
  $('#camera').addEventListener('change', async (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    try { const luma = await lumaFromFile(f); await stylize({ w: N, h: N, luma }, $('[data-action=camera]')); } catch (e) { status(String(e.message || e)); }
    ev.target.value = '';
  });
  for (const b of document.querySelectorAll('[data-action=simulate]')) b.addEventListener('click', () => stylize({ simulate: b.dataset.take }, b));

  // ---- Tab 4: stage shot preview
  const fr = $('#frame');
  fr.addEventListener('input', () => { $('[data-frame-label]').textContent = fr.value + ' (' + (fr.value / 60).toFixed(2) + ' s)'; });
  $('[data-action=shot]').addEventListener('click', (ev) => busy(ev.currentTarget, 'Rendering\\u2026', async () => {
    const j = await post('shot-preview', { frame: Number(fr.value) });
    const out = $('[data-out=shot]');
    showPng('shot', out, j, 'sakugra-shot-f' + j.telemetry.frame, true);
    telemetry(out, j.telemetry);
  }));
  let mp4Url = null;
  $('[data-action=mp4]').addEventListener('click', (ev) => busy(ev.currentTarget, 'Encoding 60fps\\u2026', async () => {
    const j = await post('shot-mp4', {});
    const bin = atob(j.mp4_base64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (mp4Url) URL.revokeObjectURL(mp4Url);
    mp4Url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    const v = el('video'); for (const a of ['playsinline', 'loop', 'muted', 'controls']) v.setAttribute(a, ''); v.muted = true; v.src = mp4Url;
    const dl = el('a', 'btn'); dl.append(ico('download_tray', 18), 'Download MP4'); dl.href = mp4Url; dl.download = 'sakugra-shot-60fps.mp4';
    const out = $('[data-out=mp4]');
    showMedia('mp4', out, j, v, dl);
    telemetry(out, j.telemetry);
    v.play().catch(() => {});
  }));

  // ---- Founder Quickstart: automatic in the desktop window (?desktop=1) until dismissed; the header pill toggles it
  openTab('idea');
  const qs = $('[data-qs]'), QK = 'sakugra.quickstart.dismissed', pill = $('[data-qs-toggle]');
  const showQs = (on) => { qs.hidden = !on; pill.setAttribute('aria-expanded', String(on)); };
  let gone = null; try { gone = localStorage.getItem(QK); } catch (e) { /* storage blocked: show it every launch */ }
  showQs(new URLSearchParams(location.search).get('desktop') === '1' && gone !== '1');
  pill.addEventListener('click', () => showQs(qs.hidden));
  for (const b of document.querySelectorAll('[data-qs-tab]')) b.addEventListener('click', () => openTab(b.dataset.qsTab));
  $('[data-action=qs-dismiss]').addEventListener('click', () => { try { localStorage.setItem(QK, '1'); } catch (e) { /* session-only */ } showQs(false); });
  $('[data-action=qs-demo]').addEventListener('click', () => {
    $('#idea').value = cfg.demo.idea; pickCart(cfg.demo.cart); pickSubject(cfg.demo.subject); openTab('styles');
    $('[data-action=render]').click();
  });
  document.body.dataset.ready = '1';
})();
`;

// The same drawer as the studio, inlined (both functions are self-contained by design).
const FEEDBACK_JS = `
${buildFeedbackTicket}
${parameterSnapshotProblem}
(${mountFeedbackDrawer})({
  host: document.querySelector('header'),
  token: () => JSON.parse(document.getElementById('atelier-cfg').textContent).token,
  context: () => ({ activeTab: (document.querySelector('[data-tab][aria-selected=true]') || { dataset: {} }).dataset.tab || 'idea', cartridgeId: window.atelier.state.cart }),
  parameters: () => ({ cartridgeId: window.atelier.state.cart }),
});
`;

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderAtelierPage(opts: { token: string; nonce: string }): string {
  lockup ??= renderSakugraCopperplateLockupSvg('light').replace(/ width="\d+" height="\d+"/, '');
  const cfg = JSON.stringify({
    token: opts.token,
    icons: SAKUGRA_ICON_BODIES,
    demo: QUICKSTART_DEMO,
    // Group E (E21-E25) leads the deck; the rest keep their A01..D20 order.
    cartridges: [...STYLE_CARTRIDGES].sort((a, b) => Number(b.group === 'E_LIMINAL_DARK_SPATIAL') - Number(a.group === 'E_LIMINAL_DARK_SPATIAL')).map((c) => ({ id: c.id, title: c.title, shortCode: c.shortCode, tier: c.tier, ramp: c.paletteRamp, accent: c.accentHex })),
  }).replace(/</g, '\\u003c');
  const n = esc(opts.nonce);
  const tab = (id: string, iconId: SakugraIconId, label: string): string => `<button type="button" role="tab" data-tab="${id}" aria-controls="p-${id}">${renderSakugraIconSvg(iconId, { size: 24 })}${label}</button>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#F2EAD9">
<title>Sakugra Atelier</title>
<style nonce="${n}">${CSS}${FEEDBACK_CSS}${FILM_DOC_EDITOR_CSS}</style></head>
<body>
<header><div class="lockup" role="img" aria-label="Sakugra">${lockup}</div><span class="tag">Human Atelier</span><button type="button" class="pill" data-qs-toggle aria-controls="qs" aria-expanded="false">? Quickstart</button></header>
<section class="qs" id="qs" data-qs aria-label="Founder Quickstart" hidden><span class="tag">Founder Quickstart</span>
  <ol>${QUICKSTART_STEPS.map(([t, s], i) => `<li><button type="button" data-qs-tab="${t}"><b>STEP ${i + 1}</b> ${s}</button></li>`).join('')}</ol>
  <div class="row"><button type="button" class="go" data-action="qs-demo">${renderSakugraIconSvg('spark_director', { size: 20 })} Load Demo Preset</button><button type="button" data-action="qs-dismiss">Dismiss</button></div></section>
<nav class="tabs" role="tablist" aria-label="Atelier">${tab('idea', 'idea_bulb', 'Idea')}${tab('styles', 'palette_swatches', 'Styles')}${tab('mocap', 'camera_mocap', 'Mocap FX')}${tab('shot', 'clapper_shot', 'Shot')}</nav>
<main>
<div class="status" data-status role="status" aria-live="polite"></div>
<section data-panel="idea" id="p-idea" role="tabpanel">
  <div class="pane sun"><h2>What should we draw?</h2><p>Say it like you'd tell a friend. The co-director picks a cartridge, sets up the rig and coaches your take.</p>
  <label for="idea" class="tag">Your idea</label><textarea id="idea" maxlength="500" placeholder="a fox spirit slashing through paper rain…"></textarea>
  <div class="row">${PRESETS.map((p) => `<button type="button" data-preset="${esc(p)}" aria-pressed="false">${esc(p)}</button>`).join('')}</div>
  <button type="button" class="go" data-action="plan">${renderSakugraIconSvg('spark_director', { size: 22 })} Ask the Co-Director</button></div>
  <div class="pane out" data-out="plan"><div class="empty">Your plan and step-by-step mocap coaching card land here.</div></div>
</section>
<section data-panel="styles" id="p-styles" role="tabpanel" hidden>
  <div class="pane"><h2>${STYLE_CARTRIDGES.length} Style Cartridges</h2><p>Swipe, tap one, pick a subject, draw. Every pixel is math.</p>
  <div class="cards" data-cards></div>
  <h3>Subject</h3><div class="row">${SUBJECTS.map(([id, l]) => `<button type="button" data-subject="${id}" aria-pressed="false">${l}</button>`).join('')}</div>
  <button type="button" class="go" data-action="render">${renderSakugraIconSvg('fude_brush', { size: 22 })} Draw with <span data-cart-name></span></button></div>
  <div class="pane out" data-out="render"><div class="empty">Your PNG and its SHA-256 Zero-AI receipt appear here.</div></div>
</section>
<section data-panel="mocap" id="p-mocap" role="tabpanel" hidden>
  <div class="pane sun"><h2>Phone Camera &amp; Mocap FX</h2><p>Snap a selfie or pick a clip; its light becomes the plate the <strong data-cart-name></strong> cartridge draws over. Nothing leaves this server.</p>
  <label for="camera" class="btn go" data-action="camera">${renderSakugraIconSvg('camera_mocap', { size: 22 })} Take photo / pick frame</label><input id="camera" type="file" accept="image/*,video/*" capture="user">
  <label for="light" class="tag">Torch light angle <span data-light-label>135°</span></label><input id="light" type="range" min="0" max="359" value="135">
  <h3>Simulate a 1-Euro take</h3>
  <div class="row">${TAKES.map(([id, iconId, l]) => `<button type="button" data-action="simulate" data-take="${id}">${renderSakugraIconSvg(iconId, { size: 20 })} ${l}</button>`).join('')}</div>
  <canvas data-canvas="luma" width="96" height="96" hidden></canvas></div>
  <div class="pane out" data-out="mocap"><div class="empty">Relit 2.5D depth-dome frame, receipt and filter telemetry show here.</div></div>
</section>
<section data-panel="shot" id="p-shot" role="tabpanel" hidden>
  <div class="pane"><h2>60fps Stage Shot Preview</h2><p>The 196 BPM starter stage, one exact frame, rendered on this machine.</p>
  <label for="frame" class="tag">Frame <span data-frame-label>96 (1.60 s)</span></label><input id="frame" type="range" min="0" max="383" value="96">
  <button type="button" class="go" data-action="shot">${renderSakugraIconSvg('clapper_shot', { size: 22 })} Render shot frame</button>
  <div class="row"><button type="button" class="go" data-action="mp4">${renderSakugraIconSvg('film_60fps', { size: 22 })} Render 60fps MP4 Loop</button></div></div>
  <div class="pane out" data-out="shot"><div class="empty">Frame + render telemetry.</div></div>
  <div class="pane out" data-out="mp4"><div class="empty">A real 60fps H.264 loop plays here, inline.</div></div>
  <details class="pane" data-atelier-film><summary>Film workbench</summary></details>
</section>
</main>
<script type="application/json" id="atelier-cfg">${cfg}</script>
<script nonce="${n}">${JS}${FEEDBACK_JS}</script>
<script type="module" nonce="${n}" src="${ATELIER_WORKBENCH_PREFIX}${ATELIER_WORKBENCH_ASSET}"></script>
</body></html>`;
}
