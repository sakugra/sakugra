/**
 * Sakugra Music Studio panel script for `ui://sakugra/atelier.html` (Sonic Cartridge Picker,
 * Glass-Box Audio Peel, Interactive Scrub Lane with draggable 60..85% Drop Marker, Explain-Sample
 * Inspector, Copy Callable Recipe v2, and Coached 7-Cue Audio Mocap Card).
 * Inlined inside `mcpAppScript.ts`'s IIFE (plain ES5, zero external URLs, zero imports).
 */
export const SAKUGRA_APP_MUSIC_SCRIPT = `
// ---- Sakugra Music Studio (Sound & Vault)
var muCart = 'classic';  // a standalone mood, or a sonic cartridge id for a picture cue
var muStandalone = true;
var muScoreRef = '';
var muRenderRef = '';
var muTotalFrames = 1200;
var muTotalBars = 8;
var muDropBar = 8;
var muDropPct = 66.7;
var muDropDrag = false;
var muAudioPass = 'master';
var muRecipeV2 = null;
var muSections = [{ id: 'tune', role: 'theme', startBar: 0, bars: 8, energy: 800 }];
var muTension = [[0, 300], [625, 800], [1000, 200]];
var muFgCount = 3;
var muMocapCue = 1;
var muMocapDone = false;

var MU_PEEL_NOTES = {
  score: 'Pass 1 · Score: frozen integer ticks, sections, chords, tension knots, S0-S3 lint.',
  stems: 'Pass 2 · Stems: 6 isolated Float64 bus stems (drums, bass, music, foley, vo, verb).',
  space: 'Pass 3 · Space: plan-driven ducks, mono sub fold, reverb bloom (picture cues; standalone tunes stay dry).',
  master: 'Pass 4 · Master: Chain v2 (<= -1 dBTP) + bar Merkle tree + Receipt 1.1.0.'
};

function muPaintScrub(){
  var secBox = $('mu-sections');
  if (!secBox) return;
  secBox.textContent = '';
  var bars = Math.max(1, muTotalBars);
  muSections.forEach(function(sec){
    var d = el('div', 'mu-sec ' + (sec.role === 'drop' ? 'drop' : sec.role === 'hush' ? 'hush' : ''), sec.role);
    d.style.flex = String(Math.max(1, sec.bars || 1)) + ' 0 0';
    d.title = sec.id + ' (bars ' + sec.startBar + '..' + (sec.startBar + sec.bars) + ', energy ' + sec.energy + ')';
    secBox.appendChild(d);
  });
  var pts = (muTension || []).map(function(p){
    var x = lvClamp(Number(p[0]) || 0, 0, 1000);
    var y = 100 - Math.round((lvClamp(Number(p[1]) || 0, 0, 1000) / 1000) * 92) - 4;
    return x + ',' + y;
  }).join(' ');
  var line = $('mu-tension-line');
  if (line && pts) line.setAttribute('points', pts);
  var pct = lvClamp(muDropPct, 60, 85);
  var handle = $('mu-drop-handle');
  if (handle) {
    handle.style.left = pct + '%';
    handle.setAttribute('aria-valuenow', String(Math.round(pct)));
    handle.style.display = muStandalone ? 'none' : '';
  }
  var zone = document.querySelector('.mu-drop-zone');
  if (zone) zone.style.display = muStandalone ? 'none' : '';
  $('mu-drop-read').textContent = muStandalone ? 'No drop (standalone)' : 'Drop: bar ' + muDropBar + ' (' + pct.toFixed(1) + '%)';
  $('mu-s1-ceil').textContent = 'S1 FG: ' + muFgCount + ' / 3';
  var fr = $('mu-frame');
  if (fr) fr.max = String(Math.max(1, muTotalFrames - 1));
  if (bars < 1) muTotalBars = 12;
}

function muSyncScore(s){
  if (!s) return;
  if (s.scoreRef) muScoreRef = String(s.scoreRef);
  var sum = s.summary;
  if (sum) muStandalone = sum.mode === 'standalone';
  var cart = sum && muStandalone ? sum.mood : s.sonicCartridge;
  if (cart) { muCart = String(cart); pressed('#mu-carts .chip', 'data-scart', muCart); }
  if (typeof s.totalFrames === 'number' && s.totalFrames > 0) muTotalFrames = s.totalFrames;
  if (sum) {
    if (typeof sum.bars === 'number' && sum.bars > 0) muTotalBars = sum.bars;
    if (typeof sum.dropBar === 'number') muDropBar = sum.dropBar;
    if (typeof sum.climaxPct === 'number') muDropPct = lvClamp(sum.climaxPct, 60, 85);
    if (Array.isArray(sum.sections) && sum.sections.length) muSections = sum.sections;
    if (Array.isArray(sum.tension) && sum.tension.length) muTension = sum.tension;
    if (typeof sum.foregroundStreams === 'number') muFgCount = sum.foregroundStreams;
    if (typeof sum.dropFrame === 'number') {
      $('mu-frame').value = String(lvClamp(sum.dropFrame, 0, muTotalFrames - 1));
      $('mu-frame-val').textContent = $('mu-frame').value;
    }
  }
  muPaintScrub();
  var meta = [
    ['Score', muScoreRef + (s.scoreSha256 ? (' · ' + String(s.scoreSha256).slice(0, 12)) : ''), 'mono'],
    ['Tempo', sum ? (sum.bpm + ' BPM · ' + sum.bars + ' bars · ' + (muStandalone ? sum.mood + ' tune' : 'drop f' + sum.dropFrame)) : ''],
    ['Vault', s.pullSheet ? (s.pullSheet.vaultPct + '% vault · ' + (s.pullSheet.ok ? 'PASS' : 'FAIL')) : ''],
    ['Diff', s.diff ? ('+' + s.diff.eventsAdded + '/-' + s.diff.eventsRemoved + '/~' + s.diff.eventsChanged + ' · ' + (s.diff.stemBarsInvalidated || []).length + ' stem-bars') : '']
  ];
  rows('mu-score-rows', meta);
  $('mu-render').disabled = !muScoreRef;
}

function muSyncRender(s){
  if (!s) return;
  if (s.renderRef) muRenderRef = String(s.renderRef);
  if (s.recipeV2) { muRecipeV2 = s.recipeV2; $('mu-recipe-copy').disabled = false; }
  if (s.previewAudioBase64) {
    var aud = $('mu-audio');
    aud.src = 'data:audio/wav;base64,' + s.previewAudioBase64;
    aud.hidden = false;
  }
  $('mu-explain-go').disabled = !muRenderRef;
  verdict('mu-verdict', s.gatePass !== false, s.gatePass !== false ? 'MUSIC PASS' : 'AUDIT WARN',
    'LUFS ' + fix(s.lufs) + ' · TP ' + fix(s.truePeakDbtp) + ' dBTP · Merkle ' + String(s.merkleRoot || '').slice(0, 12));
  rows('mu-score-rows', [
    ['Render', muRenderRef, 'mono'],
    ['PCM SHA', s.pcmSha256 || '', 'mono'],
    ['Master', s.masterUri || '', 'mono'],
    ['Receipt', s.receiptUri || '', 'mono']
  ]);
}

function muSyncExplain(s){
  if (!s) return;
  var list = [
    ['Position', 'Frame ' + s.frame + ' · bar ' + s.bar + ' beat ' + s.beat + ' (' + s.section + ')'],
    ['Dynamics', 'Duck ' + (Number(s.duckCdB || 0) / 100).toFixed(2) + ' dB · Limiter GR ' + (Number(s.limiterGrCdB || 0) / 100).toFixed(2) + ' dB'],
    ['Merkle', s.merkleLeaf || '', 'mono']
  ];
  (s.active || []).forEach(function(v){
    list.push([v.track, v.vaultId + ' (' + v.origin + ', ' + v.license + ', ' + (Number(v.gainCdB || 0) / 100).toFixed(1) + ' dB)', 'mono']);
  });
  if (!(s.active || []).length) list.push(['Active', 'Silence / vacuum window at this frame']);
  rows('mu-explain-rows', list);
}

function muSyncMocap(s){
  if (!s) return;
  muMocapCue = s.cueIndex || muMocapCue;
  muMocapDone = !!s.done;
  $('mu-mocap-cue').textContent = 'Cue ' + muMocapCue + ' / 7 · ' + (s.cueName || 'feeling');
  $('mu-mocap-inst').textContent = s.instruction || '';
  var opts = s.options || ['keep', 'retake'];
  $('mu-mocap-keep').textContent = opts[0] === 'approve' ? 'Approve' : 'Keep';
  var out = [];
  if (s.result && s.result.snapNotice) out.push(['Snap', s.result.snapNotice]);
  if (s.summary) {
    out.push(['Authorship', s.summary.authorship + ' · ' + s.summary.bpm + ' BPM · drop bar ' + s.summary.dropBar]);
    out.push(['Arc', s.summary.arc]);
  }
  if (s.composed && s.composed.scoreRef) {
    muSyncScore({ scoreRef: s.composed.scoreRef, scoreSha256: s.composed.scoreSha256, summary: s.composed.summary });
  }
  rows('mu-mocap-out', out);
}

function muCommitDropPct(pct){
  var clamped = lvClamp(pct, 60, 85);
  muDropPct = clamped;
  var toBar = Math.max(2, Math.min(muTotalBars - 1, Math.round((clamped / 100) * muTotalBars)));
  muDropBar = toBar;
  muPaintScrub();
  if (!muScoreRef || muStandalone) return;
  callTool('sakugra_arrange_score', { scoreRef: muScoreRef, ops: [{ op: 'moveDrop', toBar: toBar }], sessionId: lvSessionId }, 'Moving drop to bar ' + toBar)
    .then(function(r){ muSyncScore(structuredOf(r)); }).catch(fail);
}

function muSendMocap(payload){
  var take = { takeKind: 'mocap_step', visualCartridgeId: selected };
  for (var k in payload) take[k] = payload[k];
  callTool('sakugra_import', { kind: 'take', take: take, sessionId: lvSessionId }, 'Advancing audio mocap cue')
    .then(function(r){ muSyncMocap(structuredOf(r)); }).catch(fail);
}

function wireMusicStudio(){
  all('#mu-carts .chip').forEach(function(b){
    b.addEventListener('click', function(){
      muCart = b.getAttribute('data-scart');
      pressed('#mu-carts .chip', 'data-scart', muCart);
    });
  });
  all('#mu-peel button').forEach(function(b){
    b.addEventListener('click', function(){
      muAudioPass = b.getAttribute('data-apass');
      pressed('#mu-peel button', 'data-apass', muAudioPass);
      $('mu-peel-note').textContent = MU_PEEL_NOTES[muAudioPass] || '';
    });
  });
  on('mu-compose', function(){
    var arc = ($('mu-arc').value || '').trim() || 'ink dries, breath held, bell breaks';
    var cue = muCart.indexOf('S-') === 0;
    var req = { arc: arc, durationFrames: cue ? 1440 : 1200, seed: 1414, sessionId: lvSessionId };
    if (cue) { req.sonicCartridge = muCart; req.visualCartridgeId = selected; } else req.mood = muCart;
    callTool('sakugra_compose_score', req, 'Composing ' + muCart + ' score').then(function(r){ muSyncScore(structuredOf(r)); }).catch(fail);
  });
  on('mu-render', function(){
    if (!muScoreRef) { status('Compose a score first'); return; }
    callTool('sakugra_render_audio', { scoreRef: muScoreRef, profile: 'master', stems: true, sessionId: lvSessionId }, 'Rendering 48 kHz audio & Gate 9')
      .then(function(r){ muSyncRender(structuredOf(r)); }).catch(fail);
  });
  on('mu-recipe-copy', function(){
    if (muRecipeV2) copyText(JSON.stringify(muRecipeV2, null, 2), 'Callable Recipe v2 copied');
  });

  var dropHandle = $('mu-drop-handle');
  var pctFromX = function(clientX){
    var r = $('mu-scrub').getBoundingClientRect();
    return r.width > 0 ? lvClamp(((clientX - r.left) / r.width) * 100, 60, 85) : muDropPct;
  };
  dropHandle.addEventListener('pointerdown', function(e){
    e.preventDefault(); muDropDrag = true;
    if (dropHandle.setPointerCapture) dropHandle.setPointerCapture(e.pointerId);
    muDropPct = pctFromX(e.clientX); muPaintScrub();
  });
  dropHandle.addEventListener('pointermove', function(e){
    if (!muDropDrag) return;
    muDropPct = pctFromX(e.clientX); muPaintScrub();
  });
  var endDrop = function(e){
    if (!muDropDrag) return;
    muDropDrag = false;
    muCommitDropPct(pctFromX(e.clientX));
  };
  dropHandle.addEventListener('pointerup', endDrop);
  dropHandle.addEventListener('pointercancel', function(){ muDropDrag = false; });
  dropHandle.addEventListener('keydown', function(e){
    if (e.key === 'ArrowLeft') muCommitDropPct(muDropPct - 4);
    else if (e.key === 'ArrowRight') muCommitDropPct(muDropPct + 4);
  });

  $('mu-frame').addEventListener('input', function(){ $('mu-frame-val').textContent = $('mu-frame').value; });
  on('mu-explain-go', function(){
    if (!muRenderRef) { status('Render audio first'); return; }
    var frame = Number($('mu-frame').value) || 0;
    callTool('sakugra_explain_sample', { renderRef: muRenderRef, frame: frame, sessionId: lvSessionId }, 'Explaining frame ' + frame)
      .then(function(r){ muSyncExplain(structuredOf(r)); }).catch(fail);
  });

  on('mu-mocap-send', function(){
    var v = ($('mu-mocap-input').value || '').trim();
    var p = {};
    if (muMocapCue === 1) p.arc = v || 'ink dries, breath held, bell breaks';
    else if (muMocapCue === 2) p.cartridgeId = v || (muCart.indexOf('S-') === 0 ? muCart : 'S-B1');
    else if (muMocapCue === 3) p.bpm = Number(v) || 120;
    else if (muMocapCue === 6) p.dropFrame = Number(v) || Math.round(muTotalFrames * 0.667);
    else if (muMocapCue === 7) p.takeChoice = v.toUpperCase() === 'B' ? 'B' : 'A';
    else p.useFallback = true;
    muSendMocap(p);
  });
  on('mu-mocap-keep', function(){ muSendMocap({ action: muMocapCue === 7 ? 'approve' : 'keep' }); });
  on('mu-mocap-retake', function(){ muSendMocap({ action: 'retake' }); });
  on('mu-mocap-fallback', function(){ muSendMocap({ useFallback: true }); });

  $('mu-peel-note').textContent = MU_PEEL_NOTES[muAudioPass];
  muPaintScrub();
}
`;
