/**
 * Live Stage Viewer + Interactive A/B Split Wipe + Built-In PointerEvent Drawing Pad client script.
 * Inlined inside `mcpAppScript.ts`'s IIFE (plain ES5, zero external URLs, zero imports).
 */
export const SAKUGRA_APP_STAGE_SCRIPT = `
// ---- Live Stage & Attached Stylus Drawing Pad
var WORKFLOW_STAGES = {
  still_poster: ['sketch_and_silhouette', 'style_and_lighting', 'final_cut_and_export'],
  motion_reel: ['mood_and_beat', 'sketch_and_silhouette', 'motion_micro_burst', 'final_cut_and_export'],
  sprite_sheet: ['sketch_and_silhouette', 'turntable_8dir', 'final_cut_and_export'],
  sketch_lift: ['sketch_and_silhouette', 'style_and_lighting', 'final_cut_and_export']
};
var STAGE_LABELS = {
  mood_and_beat: 'Mood & Beat',
  sketch_and_silhouette: 'Sketch & Silhouette',
  style_and_lighting: 'Style & Lighting',
  motion_micro_burst: '12-Frame Motion Test',
  turntable_8dir: '8-Dir Turntable',
  final_cut_and_export: 'Final Cut & Export'
};
var PEN_CFG = {
  form: { layer: 'silhouette', widthPx: 4, color: '#141311' },
  crease: { layer: 'crease', widthPx: 3, color: '#1E3F73' },
  redline: { layer: 'redline_fix', widthPx: 5, color: '#D6361F' }
};
var lvSessionId = 'default';
var lvFlow = {
  workflow: 'still_poster',
  stages: WORKFLOW_STAGES.still_poster,
  activeStageIndex: 0,
  status: 'draft',
  lockedStages: [],
  candidates: [],
  selectedCandidate: 'A',
  grit: 50,
  craftAssist: 60
};
var lvIdea = '', lvGrit = 50, lvDetail = 50, lvEnv = 'dry_rag', lvCartId = '';
var lvImgA = null, lvImgB = null, lvSplit = false, lvWipePct = 50, lvWipeDrag = false;
var padOpen = false, padMode = 'form', padAssist = 60, padMirror = false, padGuide = 'thirds';
var padStrokes = [], padHistory = [], padLive = null, padSeq = 0;

function lvClamp(n, lo, hi){ return n < lo ? lo : n > hi ? hi : n; }
function lvActiveStage(ws){
  var stages = (ws && ws.stages) || WORKFLOW_STAGES.still_poster;
  var idx = lvClamp((ws && ws.activeStageIndex) || 0, 0, stages.length - 1);
  return stages[idx] || 'final_cut_and_export';
}
function lvPaintCanvas(){
  var hasA = !!lvImgA, hasB = !!lvImgB;
  $('lv-empty').hidden = hasA || hasB;
  $('lv-img-a').hidden = !hasA;
  if (hasA) $('lv-img-a').src = lvImgA;
  if (hasB) $('lv-img-b').src = lvImgB;
  var showSplit = lvSplit && hasA && hasB && !padOpen;
  var showB = hasB && (showSplit || lvFlow.selectedCandidate === 'B' || !hasA);
  $('lv-clip-b').hidden = !showB;
  $('lv-clip-b').style.clipPath = showSplit ? ('inset(0 0 0 ' + lvWipePct + '%)') : 'none';
  $('lv-wipe-handle').hidden = !showSplit;
  $('lv-wipe-handle').style.left = lvWipePct + '%';
  $('lv-wipe-handle').setAttribute('aria-valuenow', String(Math.round(lvWipePct)));
  $('lv-tag-a').hidden = !hasA || (!showSplit && lvFlow.selectedCandidate === 'B' && hasB);
  $('lv-tag-b').hidden = !showB;
  $('lv-split-btn').setAttribute('aria-pressed', String(lvSplit));
  $('lv-split-btn').disabled = !(hasA && hasB);
  $('lv-take-a').setAttribute('aria-pressed', String(lvFlow.selectedCandidate !== 'B'));
  $('lv-take-b').setAttribute('aria-pressed', String(lvFlow.selectedCandidate === 'B'));
  $('lv-take-b').disabled = !hasB && lvFlow.candidates.length < 2;
}
function lvPaintRail(){
  $('lv-thread-id').textContent = 'Thread: ' + lvSessionId;
  pressed('#lv-wf button', 'data-wf', lvFlow.workflow);
  var list = $('lv-stages'); list.textContent = '';
  var active = lvActiveStage(lvFlow);
  var locked = lvFlow.lockedStages || [];
  (lvFlow.stages || []).forEach(function(id, i){
    var isLocked = locked.indexOf(id) >= 0;
    var isCur = id === active && !isLocked;
    var li = el('li', isLocked ? 'locked' : isCur ? 'active' : '', (isLocked ? 'OK ' : (i + 1) + '. ') + (STAGE_LABELS[id] || id));
    li.setAttribute('data-stage', id);
    if (isCur) li.setAttribute('aria-current', 'step');
    list.appendChild(li);
  });
  var cands = lvFlow.candidates || [];
  if (cands.length) {
    $('lv-takes-note').textContent = cands.map(function(c){
      var spec = BY[c.cartridgeId];
      return 'Take ' + c.id + ': ' + (spec ? (code(spec) + ' ' + spec.title) : c.cartridgeId);
    }).join(' | ');
  } else {
    $('lv-takes-note').textContent = 'No proofs in this thread yet. Describe an idea below or run sakugra_create in chat.';
  }
  $('lv-grit').value = String(lvGrit);
  $('lv-grit-val').textContent = String(lvGrit);
  $('lv-detail').value = String(lvDetail);
  $('lv-detail-val').textContent = String(lvDetail);
  pressed('#lv-env button', 'data-env', lvEnv);
  var allDone = lvFlow.status === 'locked' && cands.length > 0;
  var lockBtn = $('lv-approve');
  lockBtn.disabled = !cands.length || allDone;
  lockBtn.textContent = allDone ? 'All Stages Locked' : ('Lock ' + (STAGE_LABELS[active] || 'Stage') + ' & Continue');
  $('lv-export').disabled = !cands.length;
  lvPaintCanvas();
}
function lvSyncFromResult(s, imgs, fromHost){
  if (s.sessionId) lvSessionId = String(s.sessionId);
  if (s.idea != null && s.idea !== '') { lvIdea = String(s.idea); $('lv-idea').value = lvIdea; }
  if (s.workflowState && s.workflowState.workflow) lvFlow = s.workflowState;
  if (typeof s.grit === 'number') lvGrit = Math.round(s.grit);
  if (typeof s.detail === 'number') lvDetail = Math.round(s.detail);
  if (s.environmentMode) lvEnv = s.environmentMode;
  if (s.cartridgeId) lvCartId = s.cartridgeId;
  if (s.kind === 'create') {
    lvImgA = imgs[0] || lvImgA;
    lvImgB = imgs[1] || imgs[0] || lvImgB;
    lvSplit = !!(lvImgA && lvImgB);
    lvWipePct = 50;
    $('lv-note').textContent = 'Take A (faithful) and Take B (wildcard) ready. Drag the A|B wipe handle to compare. 0 AI pixels.';
  } else if (s.kind === 'adjust') {
    if (imgs[0]) {
      if (lvFlow.selectedCandidate === 'B') lvImgB = imgs[0]; else lvImgA = imgs[0];
    }
    $('lv-note').textContent = (s.humanSummary || 'Updated proof.') + (s.sha256 ? (' SHA-256 ' + String(s.sha256).slice(0, 12)) : '');
  } else if (s.kind === 'sketch') {
    if (imgs[0]) {
      if (lvFlow.selectedCandidate === 'B') lvImgB = imgs[0]; else lvImgA = imgs[0];
    }
    var red = s.redlineReport && s.redlineReport.count > 0 ? (' Redlines: ' + s.redlineReport.summary) : '';
    $('lv-note').textContent = (s.lifted3d ? 'Lifted strokes into 3D normals and rendered (0 AI pixels).' : 'Recorded ' + (s.strokeCount || 0) + ' stroke(s).') + red;
  } else if (s.kind === 'approve') {
    var msg = lvFlow.status === 'locked' ? 'All stages locked. Ready to export.' : ('Locked stage. Next: ' + (STAGE_LABELS[lvActiveStage(lvFlow)] || 'next stage') + '.');
    $('lv-note').textContent = msg;
  } else if (s.kind === 'export') {
    if (imgs[0]) { if (lvFlow.selectedCandidate === 'B') lvImgB = imgs[0]; else lvImgA = imgs[0]; }
    $('lv-note').textContent = 'Exported ' + (s.format || 'png') + ' (0 AI pixels, readability ' + ((s.gate10 && s.gate10.status) || 'checked') + ').';
  } else if (s.kind === 'viewer') {
    if (imgs[0]) lvImgA = imgs[0];
    if (imgs[1]) lvImgB = imgs[1];
  }
  if (s.sha256) $('lv-proof-badge').textContent = '0 AI · ' + String(s.sha256).slice(0, 10);
  lvPaintRail();
  if (fromHost) showTab('live');
}
function lvRunCreate(ideaText, workflowOverride){
  var idea = (ideaText || $('lv-idea').value || '').trim();
  if (!idea) { status('Enter an idea to start a piece'); $('lv-idea').focus(); return; }
  var args = { idea: idea, workflow: workflowOverride || lvFlow.workflow, grit: lvGrit, sessionId: lvSessionId };
  $('lv-stage').classList.add('busy');
  callTool('sakugra_create', args, 'Creating Take A and Take B').then(function(r){
    $('lv-stage').classList.remove('busy');
    lvSyncFromResult(structuredOf(r) || {}, imagesOf(r), false);
  }).catch(function(e){ $('lv-stage').classList.remove('busy'); fail(e); });
}
function lvRunAdjust(instruction, extra){
  if (!lvFlow.candidates || !lvFlow.candidates.length) { status('Create a piece first before steering'); return; }
  var args = { instruction: instruction, pick: lvFlow.selectedCandidate, grit: lvGrit, detail: lvDetail, environmentMode: lvEnv, sessionId: lvSessionId };
  if (extra) { for (var k in extra) args[k] = extra[k]; }
  $('lv-stage').classList.add('busy');
  callTool('sakugra_adjust', args, 'Updating live proof').then(function(r){
    $('lv-stage').classList.remove('busy');
    lvSyncFromResult(structuredOf(r) || {}, imagesOf(r), false);
  }).catch(function(e){ $('lv-stage').classList.remove('busy'); fail(e); });
}

// ---- PointerEvent Stylus Drawing Pad & Cyan Learn-to-Draw Guides
function padSmooth(pts, assist){
  var k = lvClamp(assist, 0, 100) / 100;
  var out = pts.slice();
  for (var pass = Math.round(k * 4); pass > 0; pass--) {
    var next = [];
    for (var i = 0; i < out.length; i++) {
      var a = out[i - 1], b = out[i + 1], p = out[i];
      if (!a || !b) { next.push(p); continue; }
      var w = 0.6 * k;
      next.push({ x: p.x * (1 - w) + ((a.x + b.x) / 2) * w, y: p.y * (1 - w) + ((a.y + b.y) / 2) * w, pressure: p.pressure, tMs: p.tMs });
    }
    out = next;
  }
  return out;
}
function padResize(){
  if (!padOpen) return;
  var st = $('lv-stage'), w = st.clientWidth || 480, hh = st.clientHeight || 360;
  var dpr = typeof window.devicePixelRatio === 'number' ? Math.min(2, window.devicePixelRatio) : 1;
  [$('lv-guides'), $('lv-ink')].forEach(function(c){ c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(hh * dpr)); });
  padPaintGuides();
  padPaintInk();
}
function padPaintGuides(){
  var c = $('lv-guides'), g = padOpen ? c.getContext('2d') : null;
  if (!g) return;
  var w = c.width, hh = c.height;
  g.clearRect(0, 0, w, hh);
  if (padGuide === 'none') return;
  g.strokeStyle = 'rgba(0, 190, 214, 0.8)';
  g.lineWidth = Math.max(1, w / 640);
  var line = function(x0, y0, x1, y1){ g.beginPath(); g.moveTo(x0 * w, y0 * hh); g.lineTo(x1 * w, y1 * hh); g.stroke(); };
  var ellipse = function(x, y, rx, ry){ g.beginPath(); g.ellipse(x * w, y * hh, rx * w, ry * hh, 0, 0, Math.PI * 2); g.stroke(); };
  if (padGuide === 'thirds') {
    [1 / 3, 2 / 3].forEach(function(t){ line(t, 0, t, 1); line(0, t, 1, t); });
  } else if (padGuide === 'perspective_1pt') {
    line(0, 0.5, 1, 0.5);
    for (var i = 0; i <= 8; i++) { line(0.5, 0.5, i / 8, 0); line(0.5, 0.5, i / 8, 1); }
  } else if (padGuide === 'perspective_2pt') {
    line(0, 0.45, 1, 0.45);
    for (var j = 0; j <= 8; j++) { line(0.02, 0.45, 0.98, j / 8); line(0.98, 0.45, 0.02, j / 8); }
  } else if (padGuide === 'head_loomis') {
    var ry = 0.3, rx = (ry * hh) / Math.max(1, w);
    ellipse(0.5, 0.42, rx, ry);
    line(0.5, 0.08, 0.5, 0.92);
    [0.22, 0.42, 0.62, 0.82].forEach(function(y){ line(0.5 - rx, y, 0.5 + rx, y); });
    line(0.5 - rx, 0.42, 0.5, 0.82); line(0.5 + rx, 0.42, 0.5, 0.82);
  } else if (padGuide === 'figure_gesture') {
    for (var k = 0; k <= 8; k++) line(0.4, 0.06 + k * 0.11, 0.6, 0.06 + k * 0.11);
    ellipse(0.5, 0.115, (0.045 * hh) / Math.max(1, w), 0.055);
    g.beginPath(); g.moveTo(0.5 * w, 0.17 * hh); g.bezierCurveTo(0.56 * w, 0.4 * hh, 0.44 * w, 0.6 * hh, 0.5 * w, 0.94 * hh); g.stroke();
  }
}
function padPaintInk(){
  var c = $('lv-ink'), g = padOpen ? c.getContext('2d') : null;
  if (!g) return;
  g.clearRect(0, 0, c.width, c.height);
  var scale = c.width / Math.max(1, $('lv-stage').clientWidth || 480);
  g.lineCap = g.lineJoin = 'round';
  var drawOne = function(points, color, widthPx){
    var pts = padSmooth(points, padAssist);
    var mirrors = padMirror ? [false, true] : [false];
    mirrors.forEach(function(mir){
      [[true, 2], [false, 0]].forEach(function(pass){
        g.strokeStyle = pass[0] ? 'rgba(247, 243, 234, 0.8)' : color;
        for (var i = 0; i < pts.length; i++) {
          var a = pts[Math.max(0, i - 1)], b = pts[i];
          g.lineWidth = (widthPx * (0.4 + b.pressure * 1.2) + pass[1]) * scale;
          g.beginPath();
          g.moveTo((mir ? 1 - a.x : a.x) * c.width, a.y * c.height);
          g.lineTo((mir ? 1 - b.x : b.x) * c.width, b.y * c.height);
          g.stroke();
        }
      });
    });
  };
  padStrokes.forEach(function(st){
    var color = st.layer === 'redline_fix' ? '#D6361F' : st.layer === 'crease' ? '#1E3F73' : '#141311';
    drawOne(st.points, color, st.widthPx || 4);
  });
  if (padLive && !padLive.erase && PEN_CFG[padMode]) {
    drawOne(padLive.points, PEN_CFG[padMode].color, PEN_CFG[padMode].widthPx);
  }
}
function padCommit(next){
  padHistory.push(padStrokes);
  if (padHistory.length > 48) padHistory.shift();
  padStrokes = next;
  padPaintInk();
}
function padPoint(ev, t0){
  var r = $('lv-ink').getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return null;
  var pt = {
    x: lvClamp((ev.clientX - r.left) / r.width, 0, 1),
    y: lvClamp((ev.clientY - r.top) / r.height, 0, 1),
    pressure: ev.pressure > 0 ? lvClamp(ev.pressure, 0, 1) : 0.5,
    tMs: Math.max(0, Math.round(ev.timeStamp - t0))
  };
  if (ev.pointerType === 'pen') { pt.tiltX = ev.tiltX || 0; pt.tiltY = ev.tiltY || 0; }
  return pt;
}
function padEraseAt(p){
  var rad = 0.028;
  var hit = function(q){ return Math.hypot(q.x - p.x, q.y - p.y) < rad || (padMirror && Math.hypot(1 - q.x - p.x, q.y - p.y) < rad); };
  var next = padStrokes.filter(function(s){ return !s.points.some(hit); });
  if (next.length !== padStrokes.length) padCommit(next);
}
function padSetOpen(on){
  padOpen = !!on;
  $('lv-pad-layer').hidden = !padOpen;
  $('lv-pad-bar').hidden = !padOpen;
  $('lv-draw-btn').setAttribute('aria-pressed', String(padOpen));
  $('lv-stage').classList.toggle('drawing', padOpen);
  if (padOpen) padResize();
  lvPaintCanvas();
}
function wireLiveStage(){
  $('lv-new-thread').addEventListener('click', function(){
    lvSessionId = 'tab_' + Date.now().toString(36).slice(-5);
    lvImgA = null; lvImgB = null; lvSplit = false; padStrokes = []; padHistory = [];
    lvFlow = { workflow: lvFlow.workflow, stages: WORKFLOW_STAGES[lvFlow.workflow], activeStageIndex: 0, status: 'draft', lockedStages: [], candidates: [], selectedCandidate: 'A', grit: lvGrit, craftAssist: padAssist };
    $('lv-note').textContent = 'Started isolated thread ' + lvSessionId + '.';
    lvPaintRail();
    if (padOpen) padPaintInk();
  });
  $('lv-create-go').addEventListener('click', function(){ lvRunCreate(); });
  $('lv-idea').addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); lvRunCreate(); } });
  all('#lv-wf button').forEach(function(b){
    b.addEventListener('click', function(){
      var wf = b.getAttribute('data-wf');
      lvFlow = { workflow: wf, stages: WORKFLOW_STAGES[wf] || WORKFLOW_STAGES.still_poster, activeStageIndex: 0, status: lvFlow.candidates.length ? 'awaiting_approval' : 'draft', lockedStages: [], candidates: lvFlow.candidates, selectedCandidate: lvFlow.selectedCandidate, grit: lvGrit, craftAssist: padAssist };
      lvPaintRail();
    });
  });
  $('lv-take-a').addEventListener('click', function(){ lvFlow.selectedCandidate = 'A'; lvSplit = false; lvPaintCanvas(); });
  $('lv-take-b').addEventListener('click', function(){ lvFlow.selectedCandidate = 'B'; lvSplit = false; lvPaintCanvas(); });
  $('lv-split-btn').addEventListener('click', function(){ if (lvImgA && lvImgB) { lvSplit = !lvSplit; lvPaintCanvas(); } });
  $('lv-draw-btn').addEventListener('click', function(){ padSetOpen(!padOpen); });

  var updateWipe = function(clientX){
    var r = $('lv-stage').getBoundingClientRect();
    if (r.width > 0) { lvWipePct = lvClamp(((clientX - r.left) / r.width) * 100, 0, 100); lvPaintCanvas(); }
  };
  var handle = $('lv-wipe-handle');
  handle.addEventListener('pointerdown', function(e){
    e.preventDefault(); lvWipeDrag = true;
    if (handle.setPointerCapture) handle.setPointerCapture(e.pointerId);
    updateWipe(e.clientX);
  });
  handle.addEventListener('pointermove', function(e){ if (lvWipeDrag) updateWipe(e.clientX); });
  handle.addEventListener('pointerup', function(){ lvWipeDrag = false; });
  handle.addEventListener('pointercancel', function(){ lvWipeDrag = false; });
  handle.addEventListener('keydown', function(e){
    if (e.key === 'ArrowLeft') { lvWipePct = lvClamp(lvWipePct - 5, 0, 100); lvPaintCanvas(); }
    else if (e.key === 'ArrowRight') { lvWipePct = lvClamp(lvWipePct + 5, 0, 100); lvPaintCanvas(); }
  });

  $('lv-grit').addEventListener('input', function(){ lvGrit = Number($('lv-grit').value); $('lv-grit-val').textContent = String(lvGrit); });
  $('lv-grit').addEventListener('change', function(){ if (lvFlow.candidates.length) lvRunAdjust('set grit to ' + lvGrit, { grit: lvGrit }); });
  $('lv-detail').addEventListener('input', function(){ lvDetail = Number($('lv-detail').value); $('lv-detail-val').textContent = String(lvDetail); });
  $('lv-detail').addEventListener('change', function(){ if (lvFlow.candidates.length) lvRunAdjust('set detail to ' + lvDetail, { detail: lvDetail }); });
  all('#lv-env button').forEach(function(b){
    b.addEventListener('click', function(){
      lvEnv = b.getAttribute('data-env');
      pressed('#lv-env button', 'data-env', lvEnv);
      if (lvFlow.candidates.length) lvRunAdjust(b.textContent + ' mood', { environmentMode: lvEnv });
    });
  });
  var sendSteer = function(){
    var txt = $('lv-steer').value.trim();
    if (!txt) { status('Type a short direction first'); $('lv-steer').focus(); return; }
    $('lv-steer').value = '';
    lvRunAdjust(txt);
  };
  $('lv-steer-go').addEventListener('click', sendSteer);
  $('lv-steer').addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); sendSteer(); } });

  $('lv-approve').addEventListener('click', function(){
    if (!lvFlow.candidates.length) return;
    callTool('sakugra_approve', { pick: lvFlow.selectedCandidate, sessionId: lvSessionId }, 'Locking stage').then(function(r){
      var s = structuredOf(r) || {};
      lvSyncFromResult(s, imagesOf(r), false);
      updateContext('Sakugra thread ' + lvSessionId + ' approved Take ' + lvFlow.selectedCandidate + ' (' + (STAGE_LABELS[lvActiveStage(lvFlow)] || lvFlow.status) + ').', { sakugraSessionId: lvSessionId, workflowState: lvFlow });
    }).catch(fail);
  });
  $('lv-export').addEventListener('click', function(){
    if (!lvFlow.candidates.length) return;
    callTool('sakugra_export', { format: 'png', sessionId: lvSessionId }, 'Exporting verified PNG').then(function(r){
      lvSyncFromResult(structuredOf(r) || {}, imagesOf(r), false);
    }).catch(fail);
  });

  // Drawing pad controls
  all('#lv-pad-modes button').forEach(function(b){
    b.addEventListener('click', function(){ padMode = b.getAttribute('data-pad-mode'); pressed('#lv-pad-modes button', 'data-pad-mode', padMode); });
  });
  $('lv-assist').addEventListener('input', function(){ padAssist = Number($('lv-assist').value); $('lv-assist-val').textContent = String(padAssist); padPaintInk(); });
  $('lv-mirror').addEventListener('click', function(){ padMirror = !padMirror; $('lv-mirror').setAttribute('aria-pressed', String(padMirror)); padPaintInk(); });
  $('lv-guide-pick').addEventListener('change', function(){ padGuide = $('lv-guide-pick').value; padPaintGuides(); });
  $('lv-pad-undo').addEventListener('click', function(){ var prev = padHistory.pop(); if (prev) { padStrokes = prev; padPaintInk(); } });
  $('lv-pad-clear').addEventListener('click', function(){ if (padStrokes.length) padCommit([]); });
  $('lv-pad-apply').addEventListener('click', function(){
    if (!padStrokes.length) { status('Draw at least one stroke first'); return; }
    var hasForm = padStrokes.some(function(st){ return st.layer === 'silhouette' || st.layer === 'crease'; });
    var mode = hasForm ? 'silhouette_3d' : 'redline_fix';
    var doc = { width: 480, height: 360, craftAssist: padAssist, symmetryX: padMirror, guideMode: padGuide, strokes: padStrokes };
    $('lv-stage').classList.add('busy');
    callTool('sakugra_sketch', { sketchDoc: doc, mode: mode, craftAssist: padAssist, sessionId: lvSessionId }, 'Applying sketch strokes').then(function(r){
      $('lv-stage').classList.remove('busy');
      var s = structuredOf(r) || {}, imgs = imagesOf(r);
      lvSyncFromResult(s, imgs, false);
      if (imgs.length) padSetOpen(false);
      var msg = s.lifted3d
        ? ('Applied ' + padStrokes.length + ' stroke(s) in Sakugra thread ' + lvSessionId + ' and lifted them into a 3D Zero-AI proof.')
        : ('Applied ' + padStrokes.length + ' redline stroke(s) in Sakugra thread ' + lvSessionId + (s.redlineReport && s.redlineReport.summary ? (': ' + s.redlineReport.summary) : '.'));
      say(msg, 'Sketch sent to chat');
    }).catch(function(e){ $('lv-stage').classList.remove('busy'); fail(e); });
  });

  var ink = $('lv-ink');
  ink.addEventListener('pointerdown', function(e){
    e.preventDefault(); e.stopPropagation();
    if (padLive || (e.button !== 0 && e.button !== 5)) return;
    var erase = padMode === 'eraser' || e.button === 5;
    if (!erase && padStrokes.length >= 256) return;
    var p = padPoint(e, e.timeStamp); if (!p) return;
    if (ink.setPointerCapture) ink.setPointerCapture(e.pointerId);
    padLive = { pointerId: e.pointerId, t0: e.timeStamp, erase: erase, points: [p] };
    if (erase) padEraseAt(p); else padPaintInk();
  });
  ink.addEventListener('pointermove', function(e){
    if (!padLive || e.pointerId !== padLive.pointerId) return;
    var list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    var evs = list && list.length ? list : [e];
    for (var i = 0; i < evs.length; i++) {
      var p = padPoint(evs[i], padLive.t0); if (!p) continue;
      if (padLive.erase) padEraseAt(p);
      else if (padLive.points.length < 4096) padLive.points.push(p);
    }
    if (!padLive.erase) padPaintInk();
  });
  var endStroke = function(e){
    if (!padLive || e.pointerId !== padLive.pointerId) return;
    var cur = padLive; padLive = null;
    if (cur.erase || !PEN_CFG[padMode]) return;
    var pen = PEN_CFG[padMode], a = cur.points[0], b = cur.points[cur.points.length - 1];
    var closed = cur.points.length >= 8 && Math.hypot(a.x - b.x, a.y - b.y) < 0.04;
    padCommit(padStrokes.concat([{ id: 'pad_' + Date.now().toString(36) + '_' + (padSeq++), layer: pen.layer, closed: closed, widthPx: pen.widthPx, points: cur.points }]));
  };
  ink.addEventListener('pointerup', endStroke);
  ink.addEventListener('pointercancel', endStroke);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(function(){ if (padOpen) padResize(); }).observe($('lv-stage'));
  }
  lvPaintRail();
}
`;
