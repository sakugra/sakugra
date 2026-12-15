/**
 * Sakugra Atelier MCP App client script (inlined by `mcpAppHtml.ts`). Plain ES5, no imports, no external URLs:
 * JSON-RPC 2.0 over `postMessage` (ui/initialize, tools/call, ui/message, ui/update-model-context,
 * ui/notifications/*), the Live Stage + Drawing Pad tab, and the 4 secondary tabs.
 */
import { SAKUGRA_APP_STAGE_SCRIPT } from './mcpAppStageScript.ts';
import { SAKUGRA_APP_MUSIC_SCRIPT } from './mcpAppMusicScript.ts';

export const SAKUGRA_APP_SCRIPT = `
(function(){
'use strict';
var CARTS = JSON.parse(document.getElementById('sk-carts').textContent);
var BY = {}; CARTS.forEach(function(c){ BY[c.id] = c; });
var MODE_LABEL = { showcase: 'showcase scene', sprite: 'game sprite strip', emblem: 'seal', kitsune: 'brush spirit' };
var pending = {}, nextId = 1, lastPlan = null, lastCoach = null, lastPrev = null, lastTicket = null;
var hostCaps = null;
// cache: every cartridge x 4 subjects of data URLs, dropped with the view.
var selected = CARTS[0].id, mode = 'showcase', thumbs = {}, cache = {}, want = '', rating = 0, countTimer = null;
function $(id){ return document.getElementById(id); }
function all(sel){ return Array.prototype.slice.call(document.querySelectorAll(sel)); }
function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function code(c){ return c.shortCode.slice(0, 3); }
function send(msg){ window.parent.postMessage(msg, '*'); }
function notify(method, params){ send({ jsonrpc: '2.0', method: method, params: params || {} }); }
function request(method, params){
  var id = nextId++;
  send({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
  return new Promise(function(resolve, reject){
    pending[id] = { resolve: resolve, reject: reject };
    setTimeout(function(){ if (pending[id]) { delete pending[id]; reject(new Error(method + ' timed out')); } }, 60000);
  });
}
function status(text){ $('sk-status-text').textContent = text; }
function fail(e){ status('Could not finish: ' + (e && e.message ? e.message : String(e))); }
function structuredOf(result){
  if (!result) return null;
  if (result.structuredContent) return result.structuredContent;
  var c = result.content || [];
  for (var i = 0; i < c.length; i++) { if (c[i].type === 'text') { try { return JSON.parse(c[i].text); } catch (e) { return null; } } }
  return null;
}
function imagesOf(result){
  var out = [], c = (result && result.content) || [];
  for (var i = 0; i < c.length; i++) {
    if (c[i].type === 'image' && c[i].data) out.push('data:' + (c[i].mimeType || 'image/png') + ';base64,' + c[i].data);
  }
  return out;
}
function imageOf(result){ var imgs = imagesOf(result); return imgs.length ? imgs[0] : null; }
function callTool(name, args, doing){
  status(doing + '...');
  return request('tools/call', { name: name, arguments: args || {} }).then(function(r){
    var s = structuredOf(r);
    if (r && r.isError) throw new Error((s && s.error) || (name + ' failed'));
    status('Ready');
    return r;
  });
}
function say(text, done){
  if (hostCaps && hostCaps.message === false) { status(done); return Promise.resolve(); }
  return request('ui/message', { role: 'user', content: [{ type: 'text', text: text }] }).then(function(){ status(done); }, function(){ status(done); });
}
function updateContext(text, structured){
  if (hostCaps && hostCaps.updateModelContext === false) return Promise.resolve();
  return request('ui/update-model-context', { content: [{ type: 'text', text: text }], structuredContent: structured }).then(null, function(){});
}
function pressed(sel, attr, value){ all(sel).forEach(function(b){ b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)); }); }
function picked(sel){ return document.querySelector(sel + '[aria-pressed=true]'); }
function rows(id, list){
  var box = $(id); box.textContent = '';
  list.forEach(function(it){
    if (it[1] == null || it[1] === '') return;
    var r = el('div', 'r'); r.appendChild(el('b', '', it[0])); r.appendChild(el('span', it[2] || '', it[1])); box.appendChild(r);
  });
}
function verdict(id, ok, label, line){
  var box = $(id); box.textContent = '';
  box.appendChild(el('span', 'badge' + (ok ? '' : ' bad'), label)); box.appendChild(el('span', '', line));
}
function fix(v){ return typeof v === 'number' ? v.toFixed(1) : '?'; }
function copyText(text, done){
  var ok = function(){ status(done); };
  // Sandboxed frames often have no async clipboard, so fall back to a selected textarea.
  var legacy = function(){
    var t = el('textarea'); t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); ok(); } catch (e) { fail(e); }
    document.body.removeChild(t);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, legacy); else legacy();
}
function applyHostContext(ctx){
  if (ctx && (ctx.theme === 'dark' || ctx.theme === 'light')) document.documentElement.setAttribute('data-theme', ctx.theme);
}
function showTab(name){
  all('.tabs button').forEach(function(t){
    var on = t.getAttribute('data-tab') === name;
    t.setAttribute('aria-selected', String(on)); $('tab-' + t.getAttribute('data-tab')).className = on ? 'on' : '';
  });
  if (name === 'live' && padOpen) padResize();
}
${SAKUGRA_APP_STAGE_SCRIPT}
${SAKUGRA_APP_MUSIC_SCRIPT}
// ---- Style Packs
function packDesc(group){ var chip = document.querySelector('.chip[data-pack="' + group + '"]'); return chip ? chip.getAttribute('data-desc') : ''; }
function selectCart(id){
  var c = BY[id]; if (!c) return;
  selected = id;
  pressed('.cart', 'data-id', id);
  $('hero-code').textContent = code(c);
  $('hero-tier').textContent = c.tier === 'free_core' ? 'FREE' : 'PRO';
  $('hero-tier').className = 'tier' + (c.tier === 'free_core' ? ' free' : '');
  $('hero-title').textContent = c.title;
  $('hero-desc').textContent = packDesc(c.group);
  $('m-style').textContent = code(c) + ' ' + c.title;
  trainPreview();
}
function paintPreview(s, img){
  lastPrev = s;
  var what = MODE_LABEL[s.subject] || s.subject;
  $('stage').className = 'stage' + (s.subject === 'sprite' ? ' sprite' : '') + (s.subject === 'emblem' || s.subject === 'kitsune' ? ' px' : '');
  $('prev-img').src = img;
  $('prev-img').alt = s.cartridge.shortCode.slice(0, 3) + ' ' + s.cartridge.title + ', ' + what;
  (s.poses || []).forEach(function(p, i){ var tag = $('pose-' + i); if (tag) tag.textContent = p.label; });
  var r = s.receipt || {}, ai = r.zero_ai_attestation ? r.zero_ai_attestation.ai_generated_pixels : null;
  $('prov').className = 'prov' + (s.verified && ai === 0 ? '' : ' open');
  $('prov-text').textContent = (ai === 0 ? '0 AI Pixels' : 'AI pixels unverified') + ' · ' + (s.verified ? 'Verified SHA-256' : 'SHA-256 Receipt');
  rows('rc-rows', [['Plate', s.width + ' x ' + s.height + ' ' + what], ['AI pixels', ai == null ? 'unknown' : String(ai)], ['Kernels', (r.kernels || []).join(', ')]]);
  rows('rc-hash-rows', [['PNG SHA-256', s.png_sha256, 'mono'], ['Tree SHA-256', r.tree_sha256, 'mono']]);
  $('rc-copy').disabled = false;
}
function loadPreview(){
  var c = BY[selected], key = selected + ':' + mode;
  want = key;
  pressed('#seg-mode button', 'data-mode', mode);
  if (cache[key]) { paintPreview(cache[key].s, cache[key].img); return; }
  $('stage').classList.add('busy');
  if (mode === 'showcase' && thumbs[selected]) $('prev-img').src = thumbs[selected];
  var args = { cartridgeId: selected, subject: mode };
  if (mode === 'emblem') args.size = 256;
  callTool('sakugra_preview_cartridge', args, 'Rendering ' + code(c) + ' ' + MODE_LABEL[mode]).then(function(r){
    var s = structuredOf(r), img = imageOf(r);
    if (!s || !img) throw new Error('no image came back');
    cache[key] = { s: s, img: img };
    if (want === key) paintPreview(s, img);
  }).catch(function(e){ if (want === key) $('stage').classList.remove('busy'); fail(e); });
}
function setThumbs(s){
  if (!s || !s.thumbs) return;
  for (var id in s.thumbs) thumbs[id] = 'data:' + (s.mimeType || 'image/png') + ';base64,' + s.thumbs[id];
  all('.cart').forEach(function(b){ var t = thumbs[b.getAttribute('data-id')]; if (t) b.querySelector('img').src = t; });
}
function buildCarts(){
  var grid = $('cart-grid');
  var rank = function(c){ return c.group === 'F' ? 0 : c.group === 'E' ? 1 : 2; };
  CARTS.map(function(c, i){ return [rank(c), i, c]; }).sort(function(a, b){ return a[0] - b[0] || a[1] - b[1]; }).forEach(function(t){
    var c = t[2], free = c.tier === 'free_core';
    var b = el('button', 'cart'); b.type = 'button'; b.setAttribute('data-id', c.id); b.setAttribute('aria-pressed', 'false');
    var th = el('span', 'th'), im = el('img'); im.alt = ''; im.width = 160; im.height = 120; th.appendChild(im);
    th.appendChild(el('span', 'code pill', code(c))); th.appendChild(el('span', 'tier badge' + (free ? ' free' : ' pro'), free ? 'FREE' : 'PRO'));
    var pal = el('span', 'pal');
    (c.ramp || []).forEach(function(h){ var s = el('i'); s.style.background = '#' + h; pal.appendChild(s); });
    if (c.accent) { var ac = el('i', 'acc'); ac.style.background = '#' + c.accent; pal.appendChild(ac); }
    var cap = el('span', 'cap');
    cap.appendChild(el('span', 'name', c.title));
    b.appendChild(th); b.appendChild(pal); b.appendChild(cap);
    if (c.group === 'F' || c.group === 'E') b.classList.add('hot');
    b.addEventListener('click', function(){ selectCart(c.id); loadPreview(); $('pack-filter').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
    grid.appendChild(b);
  });
}
function applyFilter(){
  var chip = picked('#pack-filter .chip'), f = chip.getAttribute('data-pack'), n = 0;
  all('.cart').forEach(function(b){
    var c = BY[b.getAttribute('data-id')];
    var show = f === 'all' || (f === 'free' ? c.tier === 'free_core' : c.group === f);
    b.hidden = !show; if (show) n++;
  });
  $('pack-count').textContent = (f === 'all' ? 'All ' : chip.textContent + ' · ') + n + (n === 1 ? ' cartridge' : ' cartridges');
  $('pack-desc').textContent = chip.getAttribute('data-desc') || '';
}

// ---- Mocap -> Sprite
function feelFps(){ return Number(picked('#seg-feel button').getAttribute('data-feel')); }
function brief(){
  var c = BY[selected], m = picked('.opt'), sm = lastCoach && lastCoach.smoothing;
  return ['Sprite-sheet brief for Sakugra',
    'Motion: ' + m.querySelector('b').textContent + ' (' + m.getAttribute('data-mode') + ' mocap). ' + m.getAttribute('data-idea') + '.',
    'Frame feel: ' + (feelFps() === 12 ? '12fps stepped anime, each pose held 5 frames at 60fps' : '30fps fluid'),
    'Smoothing: ' + ($('m-euro').checked ? '1-Euro filter on' + (sm ? ' (minCutoff ' + sm.minCutoff + ', beta ' + sm.beta + ')' : '') : 'raw landmarks, no smoothing'),
    'Style: ' + code(c) + ' ' + c.title + ' (style: ' + code(c) + ', cartridgeId: ' + c.id + ')',
    'Next: coach my take with sakugra_import { kind: "mocap" }, then start with sakugra_create { workflow: "sprite_sheet", style: "' + code(c) + '" } and export with sakugra_export.'].join('\\n');
}
function renderCoach(p){
  lastCoach = p;
  var list = [['Camera', p.camera ? p.camera.distanceCm.join(' to ') + ' cm · ' + p.camera.framing : '']];
  var prev = '';
  (p.steps || []).forEach(function(s){ list.push([s.phase === prev ? '' : s.phase, s.cue]); prev = s.phase; });
  if (p.smoothing) list.push(['Smoothing', p.smoothing.filter + ' · minCutoff ' + p.smoothing.minCutoff + ' · beta ' + p.smoothing.beta, 'mono']);
  rows('coach-rows', list);
}
function countdown(){
  var seq = (lastCoach && lastCoach.countdown) || ['3', '2', '1', 'ACTION'];
  var i = 0; clearInterval(countTimer);
  var tick = function(){ var t = String(seq[i] || ''); $('coach-count').textContent = t.split(' ')[0]; $('coach-cue').textContent = t.replace(/^\\S+\\s*([^A-Za-z0-9]+\\s*)?/, ''); i++; if (i >= seq.length) clearInterval(countTimer); };
  tick(); countTimer = setInterval(tick, 1000);
}

// ---- Director & Sound
function renderPlan(p){
  lastPlan = p;
  var c = p.cartridge || {};
  rows('plan-rows', [['Style', (c.shortCode || '').slice(0, 3) + ' ' + (c.title || '')], ['Rig', (p.rig ? p.rig.actor : '') + ' · ' + p.mocapMode + ' mocap'],
    ['Camera', p.camera ? p.camera.mode + ' / ' + p.camera.framing + ' @ ' + p.camera.fps + 'fps' : '', 'mono'], ['Props', (p.props || []).join(', ') || 'none'], ['Plan', p.summary || '']]);
  $('plan-share').disabled = false;
  if (p.idea) $('idea').value = p.idea;
  if (BY[c.id]) { selectCart(c.id); loadPreview(); }
}
function renderSound(s){
  var list = [];
  if (s.kind === 'pull_sheet') {
    var sh = s.sheet;
    if (sh) {
      verdict('sound-verdict', sh.ok, sh.ok ? 'SHEET OK' : 'BLOCKED', 'Vault staging ' + sh.stagingPct + '% (min ' + s.law.minStagingPct + '%) · bespoke ' + s.bespokePct + '% (max ' + s.law.maxBespokePct + '%)');
      sh.vault_hits.forEach(function(h){ list.push(['Vault', h.need + ' <- ' + h.assetId, 'mono']); });
      sh.vault_gaps.forEach(function(g){ list.push(['Gap', g + ': vault it before scene work']); });
      sh.bespoke.forEach(function(b){ list.push(['Bespoke', b, 'mono']); });
      sh.rejected.forEach(function(r){ list.push(['Rejected', r.need + ': ' + r.reason]); });
    } else verdict('sound-verdict', true, 'VAULT', s.count + ' matching vault assets');
  } else if (s.kind === 'vault') {
    verdict('sound-verdict', s.ok, s.ok ? 'VAULT OK' : 'VAULT FAIL', s.checked + ' assets checked: SHA-256, size, license, zero-AI attestation');
    (s.errors || []).forEach(function(e){ list.push(['Error', e]); });
  } else {
    var a = s.acoustic_sight || {};
    verdict('sound-verdict', s.pass, s.pass ? 'NUMBERS PASS' : 'NUMBERS FAIL', 'Gate 9 · open the sight plate by eye before any audio build passes');
    list = [['Source', s.source], ['Loudness', fix(a.integratedLufs) + ' LUFS · LRA ' + fix(a.lraLu) + ' LU'],
      ['Balance', 'under 250 Hz ' + fix(a.sub250Pct) + '% · crest ' + fix(a.maxTransientCrestDb) + ' dB · vacuums ' + a.vacuumCount],
      ['Sight plate', s.acoustic_sight_plate, 'mono'], ['Motion plate', s.motion_audio_plate, 'mono']];
    (a.failures || []).forEach(function(f){ list.push(['Fail', f]); });
  }
  rows('sound-rows', list);
}

// ---- Feedback
function snapshot(){ return { cartridgeId: selected, dspParams: { frameFps: feelFps(), oneEuro: $('m-euro').checked ? 1 : 0 } }; }
function trainPreview(){
  $('fb-train-note').textContent = $('fb-train').checked ? 'Sharing with this rating: ' + JSON.stringify(snapshot()) + '. Untick any time.' : 'Off: no parameters are shared.';
}
function renderFeedback(s){
  lastTicket = s.ticket || null;
  verdict('fb-verdict', true, 'SAVED', 'Ticket ' + (s.entry ? s.entry.id : '') + ' is stored on this machine only. Nothing was sent.');
  $('fb-after').hidden = !lastTicket;
  $('fb-train').checked = false;
  trainPreview();
}

function handleResult(result, fromHost){
  var s = structuredOf(result); if (!s) return;
  var tab = null, imgs = imagesOf(result), img = imgs[0] || null;
  if (s.kind === 'create' || s.kind === 'adjust' || s.kind === 'sketch' || s.kind === 'approve' || s.kind === 'export' || s.kind === 'viewer') {
    lvSyncFromResult(s, imgs, fromHost);
    return;
  }
  if (s.kind === 'preview' && s.cartridge && img) {
    cache[s.cartridge.id + ':' + s.subject] = { s: s, img: img };
    selectCart(s.cartridge.id); mode = s.subject; loadPreview(); tab = 'packs';
  }
  else if (s.kind === 'pack_thumbs') setThumbs(s);
  else if (s.kind === 'plan' && s.plan) { renderPlan(s.plan); tab = 'director'; }
  else if (s.kind === 'mocap' && s.coaching) { renderCoach(s.coaching); tab = 'mocap'; }
  else if (s.kind === 'pull_sheet' || s.kind === 'vault' || s.kind === 'audio_plate') { renderSound(s); tab = 'director'; }
  else if (s.kind === 'music_score' || s.kind === 'music_arrange') { muSyncScore(s); tab = 'director'; }
  else if (s.kind === 'music_render' || s.kind === 'music_video') { muSyncRender(s); tab = 'director'; }
  else if (s.kind === 'music_explain') { muSyncExplain(s); tab = 'director'; }
  else if (s.kind === 'music_mocap') { muSyncMocap(s); tab = 'director'; }
  else if (s.kind === 'feedback') { renderFeedback(s); tab = 'feedback'; }
  else if (s.kind === 'atelier' && s.idea) { $('idea').value = s.idea; $('lv-idea').value = s.idea; }
  if (fromHost && tab) showTab(tab);
}
window.addEventListener('message', function(ev){
  if (ev.source !== window.parent) return;
  var m = ev.data; if (!m || m.jsonrpc !== '2.0') return;
  if (m.method === undefined && m.id !== undefined) {
    var p = pending[m.id]; if (!p) return; delete pending[m.id];
    if (m.error) p.reject(new Error(m.error.message || 'error')); else p.resolve(m.result);
    return;
  }
  switch (m.method) {
    case 'ui/notifications/tool-input': {
      var a = (m.params && m.params.arguments) || {};
      if (a.sessionId) { lvSessionId = String(a.sessionId); $('lv-thread-id').textContent = 'Thread: ' + lvSessionId; }
      if (a.idea) { $('idea').value = a.idea; $('lv-idea').value = a.idea; }
      if (a.cartridgeId && BY[a.cartridgeId]) { selectCart(a.cartridgeId); loadPreview(); }
      break;
    }
    case 'ui/notifications/tool-result': handleResult(m.params, true); break;
    case 'ui/notifications/host-context-changed': applyHostContext(m.params); break;
    case 'ui/resource-teardown': if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: {} }); break;
    default: if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found: ' + m.method } });
  }
});
function on(id, fn){ $(id).addEventListener('click', fn); }
function run(name, args, doing){ callTool(name, args, doing).then(function(r){ handleResult(r, false); }).catch(fail); }
function wire(){
  all('.tabs button').forEach(function(t){ t.addEventListener('click', function(){ showTab(t.getAttribute('data-tab')); }); });
  all('#pack-filter .chip').forEach(function(b){ b.addEventListener('click', function(){ pressed('#pack-filter .chip', 'data-pack', b.getAttribute('data-pack')); applyFilter(); }); });
  all('#seg-mode button').forEach(function(b){ b.addEventListener('click', function(){ mode = b.getAttribute('data-mode'); loadPreview(); }); });
  all('#seg-feel button').forEach(function(b){ b.addEventListener('click', function(){ pressed('#seg-feel button', 'data-feel', b.getAttribute('data-feel')); trainPreview(); }); });
  all('.opt').forEach(function(b){ b.addEventListener('click', function(){ pressed('.opt', 'data-idea', b.getAttribute('data-idea')); }); });
  all('#fb-cats .chip').forEach(function(b){ b.addEventListener('click', function(){ pressed('#fb-cats .chip', 'data-cat', b.getAttribute('data-cat')); }); });
  all('.stars button').forEach(function(b){ b.addEventListener('click', function(){
    rating = Number(b.getAttribute('data-star'));
    all('.stars button').forEach(function(o){ o.setAttribute('aria-pressed', String(Number(o.getAttribute('data-star')) <= rating)); });
  }); });
  on('use-style', function(){
    var c = BY[selected];
    updateContext('Sakugra style selected: ' + code(c) + ' ' + c.title + ' (' + c.id + ')', { sakugraStyle: { cartridgeId: c.id, shortCode: c.shortCode, title: c.title, tier: c.tier }, sakugraSessionId: lvSessionId });
    say('Use Sakugra style ' + code(c) + ' ' + c.title + ' (style: ' + code(c) + ') with sakugra_create on thread ' + lvSessionId + ' so we can compare Take A and Take B in the Live Stage tab.', code(c) + ' sent to chat');
  });
  on('bake-sheet', function(){
    var c = BY[selected];
    say('Create a sprite sheet in Sakugra style ' + code(c) + ' ' + c.title + ' with sakugra_create (workflow: "sprite_sheet", style: "' + code(c) + '", sessionId: "' + lvSessionId + '"), then export it via sakugra_export with its SHA-256 receipt.', 'Sprite sheet brief sent to chat');
  });
  on('rc-copy', function(){ if (lastPrev) copyText(JSON.stringify(lastPrev.receipt, null, 2), 'Receipt copied'); });
  on('coach-go', function(){
    var m = picked('.opt');
    callTool('sakugra_direct_human_mocap', { idea: m.getAttribute('data-idea'), mode: m.getAttribute('data-mode'), cartridgeId: selected }, 'Building your take coach')
      .then(function(r){ handleResult(r, false); countdown(); }).catch(fail);
  });
  on('brief-go', function(){ say(brief(), 'Sprite-sheet brief sent to the agent'); });
  $('m-euro').addEventListener('change', trainPreview);
  on('plan-go', function(){
    var idea = $('idea').value.trim();
    if (!idea) { status('Describe your shot first'); $('idea').focus(); return; }
    run('sakugra_plan_idea', { idea: idea }, 'Planning the shot');
  });
  on('plan-share', function(){
    if (!lastPlan) return;
    updateContext('Sakugra plan: ' + lastPlan.summary, { sakugraPlan: lastPlan }).then(function(){ status('Plan shared with the model'); }, fail);
  });
  on('pull-go', function(){
    var specs = $('pull-needs').value.split('\\n').map(function(l){ return l.trim(); }).filter(Boolean)
      .map(function(l){ return l.charAt(0) === '*' ? { need: l.slice(1).trim(), bespoke: true } : { need: l }; });
    run('sakugra_asset_pull_sheet', { specs: specs }, 'Building the pull sheet');
  });
  on('vault-go', function(){ run('sakugra_verify_vault', {}, 'Verifying the vault'); });
  on('sight-go', function(){ run('sakugra_motion_audio_plate', {}, 'Rendering the Gate 9 sight plate'); });
  $('fb-train').addEventListener('change', trainPreview);
  on('fb-send', function(){
    if (!rating) { status('Tap a star rating first'); return; }
    var note = $('fb-note').value.trim(), share = $('fb-train').checked;
    var args = { category: picked('#fb-cats .chip').getAttribute('data-cat'), rating: rating, summary: (note || 'Atelier app rating ' + rating + '/5').slice(0, 140), coDirectorTrainingOptIn: share };
    if (note.length > 140) args.details = note;
    if (share) args.parameterSnapshot = snapshot();
    run('sakugra_submit_feedback', args, 'Saving your feedback');
  });
  on('fb-copy', function(){ if (lastTicket) copyText(lastTicket.markdown, 'Ticket copied'); });
  on('fb-open', function(){ if (lastTicket) request('ui/open-link', { url: lastTicket.issueUrl }).then(function(){ status('Issue opened in your browser'); }, fail); });
}
document.documentElement.setAttribute('data-theme', window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
buildCarts(); wire(); wireLiveStage(); wireMusicStudio(); selectCart(selected); applyFilter();
if (typeof ResizeObserver === 'function') {
  var lastH = 0;
  new ResizeObserver(function(){
    var h = Math.ceil(document.body.getBoundingClientRect().height);
    if (h !== lastH) { lastH = h; notify('ui/notifications/size-changed', { width: Math.ceil(document.documentElement.scrollWidth), height: h }); }
  }).observe(document.body);
}
request('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'sakugra-atelier', version: '2.7.0' }, appCapabilities: {} })
  .then(function(r){
    hostCaps = (r && r.hostCapabilities) || null;
    applyHostContext(r && r.hostContext); notify('ui/notifications/initialized', {});
    status('Connected to ' + ((r && r.hostInfo && r.hostInfo.name) || 'host'));
    callTool('sakugra_app_pack_thumbs', {}, 'Loading ' + CARTS.length + ' plates').then(function(t){ setThumbs(structuredOf(t)); }).catch(fail);
    loadPreview();
  }, function(e){ status('Standalone preview, no MCP host: ' + e.message); });
})();
`;
