/**
 * Sakugra Atelier MCP App stylesheet (Copperplate & Risograph design system): flat rag paper (#F7F3EA),
 * engraving ink (#141311), vermilion (#D6361F) for the primary CTA and selection ring, cobalt (#1E3F73)
 * for focus and crease lines, zero offset shadows, and responsive layout from 340px side panes to 960px+ tabs.
 */
export const SAKUGRA_APP_CSS = `
:root{--sk-paper:#F7F3EA;--sk-vellum:#EFE9DC;--sk-card:#FFFDF8;--sk-field:#FBF6EA;--sk-well:#F2EAD9;--sk-ink:#141311;--sk-ink-soft:#181512;--sk-ink2:#5B544A;--sk-rule:rgba(20,19,17,0.14);--sk-rule2:rgba(20,19,17,0.34);--sk-verm:#D6361F;--sk-verm-hi:#E03A2A;--sk-verm-press:#B82A16;--sk-on-verm:#FFFDF8;--sk-cobalt:#1E3F73;--sk-cobalt-ref:#1D3B72;--sk-cyan:rgba(0,190,214,0.85);--sk-serif:'Iowan Old Style','Palatino Linotype',Palatino,'Book Antiqua','URW Palladio L',P052,Georgia,serif;--sk-sans:Seravek,'Gill Sans Nova',Ubuntu,Calibri,'DejaVu Sans',source-sans-pro,system-ui,sans-serif;--sk-mono:ui-monospace,'SF Mono','Cascadia Mono','Liberation Mono',Menlo,Consolas,monospace;color-scheme:light}
[data-theme=dark]{--sk-paper:#13110F;--sk-vellum:#181613;--sk-card:#1C1916;--sk-field:#171513;--sk-well:#0E0D0C;--sk-ink:#F4EDE0;--sk-ink-soft:#F4EDE0;--sk-ink2:#A89F91;--sk-rule:rgba(245,238,224,0.12);--sk-rule2:rgba(245,238,224,0.3);--sk-verm:#FF4D3A;--sk-verm-hi:#FF4D3A;--sk-verm-press:#FF3F2E;--sk-on-verm:#12100E;--sk-cobalt:#9DB9F2;--sk-cobalt-ref:#9DB9F2;--sk-cyan:rgba(64,218,236,0.85);color-scheme:dark}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;padding:12px 14px 18px;background:var(--sk-paper);color:var(--sk-ink);font:14px/1.45 var(--sk-sans);overflow-x:hidden}
button,input,textarea,select{font:inherit;color:inherit;margin:0}
button{cursor:pointer;-webkit-tap-highlight-color:transparent}
:focus-visible{outline:2px solid var(--sk-cobalt);outline-offset:2px}
[hidden]{display:none!important}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap}
.mark{margin:0;font:400 20px/24px var(--sk-serif);letter-spacing:-0.01em;color:var(--sk-ink-soft)}
.top-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.eyebrow{display:flex;align-items:center;gap:7px;font:600 10.5px/15px var(--sk-sans);letter-spacing:0.11em;text-transform:uppercase;color:var(--sk-ink2)}
.tick{flex:0 0 auto;width:11px;height:1px;background:var(--sk-verm)}
.guide{margin:0 0 8px}
.guide summary{cursor:pointer;list-style:none}
.guide summary::-webkit-details-marker{display:none}
.guide ul{margin:6px 0 2px;padding-left:16px}
#cart-count{margin-bottom:8px}
.tabs{display:flex;margin:0 -14px 12px;padding:0 2px;border-bottom:1px solid var(--sk-rule)}
.tabs button{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:52px;padding:7px 2px;margin-bottom:-1px;background:none;border:0;border-bottom:2px solid transparent;color:var(--sk-ink2);font:600 10.5px/13px var(--sk-sans);text-align:center}
.tabs button[aria-selected=true]{color:var(--sk-ink);border-bottom-color:var(--sk-verm)}
.ico{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex:0 0 auto}
section{display:none}
section.on{display:block}
.chips{display:flex;gap:6px;overflow-x:auto;margin:0 -14px 10px;padding:2px 14px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chips.wrap{flex-wrap:wrap;overflow:visible;margin:0;padding:0}
.chip{flex:0 0 auto;min-height:36px;padding:0 12px;border-radius:999px;border:1px solid var(--sk-rule2);background:transparent;color:var(--sk-ink2);font:600 12.5px/16px var(--sk-sans);white-space:nowrap}
.chip[aria-pressed=true]{background:var(--sk-ink);border-color:var(--sk-ink);color:var(--sk-paper)}
.stage{position:relative;aspect-ratio:4/3;margin:0 -14px;background:var(--sk-well);border:solid var(--sk-rule2);border-width:1px 0;overflow:hidden}
.stage img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block;transition:opacity 0.16s ease-out}
.stage.px img{image-rendering:pixelated}
.stage.busy img{opacity:0.5}
.poses{position:absolute;inset:0;display:none;grid-template:1fr 1fr/1fr 1fr;pointer-events:none}
.stage.sprite .poses{display:grid}
.poses span{align-self:end;justify-self:start;margin:0 0 7px 8px;padding:2px 8px;border-radius:999px;background:rgba(14,13,12,0.74);color:#F4EDE0;font:600 10px/14px var(--sk-sans);letter-spacing:0.1em;text-transform:uppercase}
.seg{display:flex;margin:10px 0 12px;padding:3px;border:1px solid var(--sk-rule2);border-radius:999px;gap:2px}
.seg button{flex:1 1 0;min-width:0;min-height:34px;padding:0 6px;border:0;border-radius:999px;background:transparent;color:var(--sk-ink2);font:600 12px/15px var(--sk-sans)}
.seg button[aria-pressed=true]{background:var(--sk-ink);color:var(--sk-paper)}
.ln{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.code{padding:1px 8px;border:1px solid var(--sk-rule2);border-radius:999px;font:500 11px/16px var(--sk-mono);letter-spacing:0.04em;font-variant-numeric:tabular-nums}
.tier{font:700 10px/16px var(--sk-sans);letter-spacing:0.12em;color:var(--sk-ink2)}
.tier.free{color:var(--sk-cobalt-ref)}
.title{margin:8px 0 4px;font:400 22px/27px var(--sk-serif);letter-spacing:-0.01em}
.desc{margin:0 0 10px;font-size:13px;line-height:18.5px;color:var(--sk-ink2)}
.desc:empty{display:none}
.shelf .desc{margin:6px 0 0}
.receipt{margin:0 0 12px}
.receipt summary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;min-height:32px;cursor:pointer;list-style:none}
.receipt summary::-webkit-details-marker{display:none}
.prov{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:100%;min-height:28px;padding:0 11px;border:1px solid var(--sk-rule2);border-radius:999px;font:600 11.5px/15px var(--sk-sans)}
.prov i{width:9px;height:5px;margin-top:-3px;border:solid currentColor;border-width:0 0 1.5px 1.5px;transform:rotate(-45deg)}
.prov.open i{width:7px;height:7px;margin:0;border-width:1.5px;border-radius:50%;transform:none}
.more{font:600 12px/16px var(--sk-sans);color:var(--sk-ink2);text-decoration:underline;text-underline-offset:3px}
.receipt[open] .more{color:var(--sk-ink)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;padding:0 14px;border-radius:999px;border:1px solid var(--sk-rule2);background:transparent;color:var(--sk-ink);font:600 13px/17px var(--sk-sans);letter-spacing:0.01em;text-align:center;transition:background-color 0.12s ease-out,border-color 0.12s ease-out}
.btn:hover{background:var(--sk-rule)}
.btn:active{transform:translateY(1px)}
.btn.primary{background:var(--sk-verm);border-color:var(--sk-verm);color:var(--sk-on-verm)}
.btn.primary:hover{background:var(--sk-verm-press);border-color:var(--sk-verm-press)}
.btn.solid{background:var(--sk-ink);border-color:var(--sk-ink);color:var(--sk-paper)}
.btn.sm{min-height:32px;padding:0 11px;font-size:12px}
.btn.on,.btn[aria-pressed=true]{border-color:var(--sk-verm);box-shadow:0 0 0 1px var(--sk-verm)}
.btn:disabled{opacity:0.45;cursor:default}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-top:10px}
.row.fill>.btn{flex:1 1 0;padding:0 10px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px}
.shelf{margin:22px 0 0;padding-top:12px;border-top:1px solid var(--sk-rule)}
.cart{display:flex;flex-direction:column;justify-content:flex-start;min-width:0;padding:0;text-align:left;background:var(--sk-card);border:1px solid var(--sk-rule);border-radius:0;color:var(--sk-ink)}
.cart[aria-pressed=true]{border-color:var(--sk-verm-hi);box-shadow:0 0 0 1px var(--sk-verm-hi)}
.th{position:relative;display:block;aspect-ratio:4/3;background:var(--sk-well);overflow:hidden}
.th img{display:block;width:100%;height:100%;object-fit:cover}
.th .pill,.th .badge{position:absolute;top:6px;padding:0 7px;border-radius:999px;font-size:10.5px;line-height:17px;background:rgba(14,13,12,0.78);border:0;color:#F4EDE0}
.th .pill{left:6px;font-family:var(--sk-mono);font-weight:600}
.th .badge{right:6px;font-weight:700;letter-spacing:0.1em}
.th .badge.pro{background:rgba(255,77,58,0.92);color:#12100E}
.th .badge.free{background:rgba(244,237,224,0.92);color:#1D3B72}
.pal{display:flex;height:6px;border-top:1px solid var(--sk-rule);border-bottom:1px solid var(--sk-rule)}
.pal i{flex:1 1 0;min-width:0}
.pal i.acc{flex:0 0 22%}
.cap{display:block;padding:8px 10px 10px}
.name{display:block;font:400 14px/18px var(--sk-serif);overflow-wrap:anywhere}
.cart.hot .name{font-weight:600}
.hashes{margin-top:10px;min-width:0}
.hashes summary{cursor:pointer;font:600 12px/18px var(--sk-sans);color:var(--sk-ink2);text-decoration:underline;text-underline-offset:3px;list-style:none}
.hashes summary::-webkit-details-marker{display:none}
.receipt,.receipt .rows,.receipt .r,.receipt .r span{min-width:0;max-width:100%}
.receipt .mono{word-break:break-all;overflow-wrap:anywhere}
.card{margin:0 0 10px;padding:13px 12px;background:var(--sk-card);border:1px solid var(--sk-rule)}
.h{margin:0 0 3px;font:400 19px/24px var(--sk-serif);letter-spacing:-0.01em}
.sub{display:block;margin:0 0 10px;font-size:12.5px;line-height:17.5px;color:var(--sk-ink2)}
.sub b{font-weight:600;color:var(--sk-ink)}
.lab{margin:12px 0 6px}
.card .seg{margin:0}
.opts{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.opt{min-height:62px;padding:9px 10px;text-align:left;background:transparent;border:1px solid var(--sk-rule2);border-radius:0;color:var(--sk-ink)}
.opt b{display:block;font:600 13.5px/17px var(--sk-sans)}
.opt span{display:block;margin-top:3px;font-size:11.5px;line-height:15px;color:var(--sk-ink2)}
.opt[aria-pressed=true]{border-color:var(--sk-verm);box-shadow:0 0 0 1px var(--sk-verm)}
.check{display:flex;align-items:flex-start;gap:9px;margin-top:10px;font-size:12.5px;line-height:17px;cursor:pointer}
.check input{flex:0 0 auto;width:17px;height:17px;accent-color:var(--sk-ink)}
.fine{margin:5px 0 0 26px;font-size:11.5px;line-height:15px;color:var(--sk-ink2);overflow-wrap:anywhere}
textarea,input[type=text],select{display:block;width:100%;padding:8px 10px;background:var(--sk-field);border:1px solid var(--sk-rule2);border-radius:0;font:14px/20px var(--sk-sans)}
textarea{min-height:72px;resize:vertical;font:15px/21px var(--sk-serif)}
textarea::placeholder,input[type=text]::placeholder{color:var(--sk-ink2);opacity:0.85}
#pull-needs{min-height:120px;font:12.5px/19px var(--sk-mono)}
.count{margin:12px 0 2px;font:400 72px/1 var(--sk-serif);text-align:center;font-variant-numeric:lining-nums}
.count:empty,.cue:empty,.rows:empty,.verdict:empty{display:none}
.cue{margin:0 0 4px;text-align:center;font:italic 400 14px/20px var(--sk-serif);color:var(--sk-ink2)}
.verdict{display:flex;align-items:center;gap:8px;margin-top:12px;font-size:12.5px;line-height:17px}
.badge{flex:0 0 auto;padding:1px 8px;border:1px solid var(--sk-rule2);border-radius:999px;font:700 10px/15px var(--sk-sans);letter-spacing:0.09em}
.badge.bad{border-color:var(--sk-verm)}
.rows{margin-top:10px;border-top:1px solid var(--sk-rule)}
.r{display:grid;grid-template-columns:84px minmax(0,1fr);gap:8px;padding:8px 0;border-bottom:1px solid var(--sk-rule);font-size:13px;line-height:18px}
.r b{font:600 10px/18px var(--sk-sans);letter-spacing:0.1em;text-transform:uppercase;color:var(--sk-ink2)}
.r span{overflow-wrap:anywhere}
.r .mono{font:11.5px/18px var(--sk-mono);color:var(--sk-cobalt)}
#rc-rows .r{grid-template-columns:1fr;gap:0}
.stars{display:flex;gap:2px;margin:0 -8px}
.stars button{width:44px;height:44px;padding:0;border:0;background:none;color:var(--sk-ink2)}
.stars .ico{width:26px;height:26px;stroke-width:1.3}
.stars button[aria-pressed=true]{color:var(--sk-ink)}
.stars button[aria-pressed=true] .ico{fill:currentColor}
.status{margin-top:14px;font-size:12px;line-height:16px;letter-spacing:0;text-transform:none;font-weight:400}

/* Live Stage Tab & Attached Stylus Drawing Pad */
.lv-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.lv-thread{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap}
.lv-stage{position:relative;aspect-ratio:4/3;background:var(--sk-well);border:1px solid var(--sk-rule2);overflow:hidden;user-select:none}
.lv-stage.drawing{touch-action:none;cursor:crosshair}
.lv-stage.busy .lv-img{opacity:0.5}
.lv-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block;pointer-events:none;transition:opacity 0.14s ease-out}
.lv-clip{position:absolute;inset:0;pointer-events:none}
.lv-wipe{position:absolute;top:0;bottom:0;left:50%;width:26px;margin-left:-13px;z-index:4;cursor:ew-resize;display:flex;align-items:center;justify-content:center;touch-action:none}
.lv-wipe::before{content:'';position:absolute;top:0;bottom:0;left:50%;width:2px;margin-left:-1px;background:var(--sk-verm)}
.lv-wipe-knob{position:relative;padding:2px 6px;border-radius:999px;background:var(--sk-verm);color:var(--sk-on-verm);font:700 10px/14px var(--sk-mono);letter-spacing:0.04em;white-space:nowrap}
.lv-badges{position:absolute;top:7px;left:7px;right:7px;z-index:3;display:flex;justify-content:space-between;pointer-events:none}
.lv-tag{padding:2px 8px;border-radius:999px;background:rgba(20,19,17,0.8);color:#F7F3EA;font:600 10px/14px var(--sk-mono);letter-spacing:0.06em;text-transform:uppercase}
.lv-tag.b{background:rgba(30,63,115,0.86)}
.lv-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px;text-align:center;gap:6px;z-index:2}
.lv-empty-title{margin:0;font:400 18px/23px var(--sk-serif)}
.lv-pad-layer{position:absolute;inset:0;z-index:5}
.lv-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
#lv-guides{pointer-events:none}
#lv-ink{touch-action:none}
.lv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px}
.lv-bar .btn{min-height:32px;padding:0 10px;font-size:12px}
.lv-pad-bar{margin-top:8px;padding:10px;background:var(--sk-card);border:1px solid var(--sk-rule2);display:grid;gap:8px}
.lv-pad-modes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.lv-pad-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.lv-field{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 140px}
.lv-field span{font:600 11px/14px var(--sk-sans);letter-spacing:0.06em;text-transform:uppercase;color:var(--sk-ink2);white-space:nowrap}
.lv-field input[type=range]{flex:1 1 80px;min-width:60px;accent-color:var(--sk-verm)}
.lv-field select{min-height:30px;padding:3px 7px;font-size:12px}
.lv-val{font:600 11.5px/15px var(--sk-mono);min-width:26px;text-align:right;font-variant-numeric:tabular-nums}
.lv-wf{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin:8px 0}
.lv-wf button{min-height:32px;padding:0 8px;border:1px solid var(--sk-rule2);background:transparent;color:var(--sk-ink2);font:600 11.5px/15px var(--sk-sans)}
.lv-wf button[aria-pressed=true]{background:var(--sk-ink);border-color:var(--sk-ink);color:var(--sk-paper)}
.lv-stages{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:5px}
.lv-stages li{padding:3px 9px;border:1px solid var(--sk-rule);font:600 11px/15px var(--sk-sans);color:var(--sk-ink2)}
.lv-stages li.active{border-color:var(--sk-verm);color:var(--sk-ink);box-shadow:0 0 0 1px var(--sk-verm)}
.lv-stages li.locked{background:var(--sk-ink);border-color:var(--sk-ink);color:var(--sk-paper)}
.lv-takes-note{margin:8px 0 0;font-size:12px;line-height:17px;color:var(--sk-ink2)}
.lv-sliders{display:grid;gap:7px;margin:10px 0}
.lv-steer{display:flex;gap:6px;margin-top:8px}
.lv-steer input{flex:1 1 auto;min-width:0;min-height:36px}
.lv-steer .btn{flex:0 0 auto;min-height:36px}
.lv-cta{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.lv-cta .btn.primary{flex:2 1 160px}
.lv-cta .btn:not(.primary){flex:1 1 95px}
.lv-note{margin:8px 0 0;font-size:12px;line-height:17px;color:var(--sk-ink2)}
.lv-note:empty{display:none}
/* Sakugra Music Studio (Sound & Vault) */
.mu-hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:10px 0 6px}
.mu-scrub{position:relative;height:66px;background:var(--sk-well);border:1px solid var(--sk-rule2);overflow:hidden;user-select:none}
.mu-sections{position:absolute;inset:0;display:flex}
.mu-sec{display:flex;align-items:flex-end;justify-content:center;padding:3px 2px;border-right:1px solid var(--sk-rule);font:600 10px/13px var(--sk-mono);text-transform:uppercase;color:var(--sk-ink2);overflow:hidden}
.mu-sec.hush{background:rgba(30,63,115,0.08)}
.mu-sec.drop{background:rgba(214,54,31,0.12);color:var(--sk-ink)}
.mu-svg{position:absolute;inset:0;width:100%;height:100%;color:var(--sk-cobalt);pointer-events:none}
.mu-drop-zone{position:absolute;top:0;bottom:0;left:60%;width:25%;background:rgba(214,54,31,0.08);border-left:1px dashed var(--sk-verm);border-right:1px dashed var(--sk-verm);pointer-events:none}
.mu-drop-handle{position:absolute;top:0;bottom:0;left:66.7%;width:22px;margin-left:-11px;z-index:4;cursor:ew-resize;display:flex;align-items:flex-start;justify-content:center;padding-top:4px;touch-action:none}
.mu-drop-handle::before{content:'';position:absolute;top:0;bottom:0;left:50%;width:2px;margin-left:-1px;background:var(--sk-verm)}
.mu-drop-knob{position:relative;padding:1px 5px;border-radius:999px;background:var(--sk-verm);color:var(--sk-on-verm);font:700 9.5px/13px var(--sk-mono);letter-spacing:0.05em}
.mu-audio{display:block;width:100%;margin-top:8px;height:34px}
.mu-mocap{margin-top:10px;padding-top:10px;border-top:1px solid var(--sk-rule)}
/* Real-time per-thread LLM watch UI */
.lv-live-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border:1px solid var(--sk-rule2);font:700 10.5px/14px var(--sk-mono);letter-spacing:0.06em;text-transform:uppercase;color:var(--sk-ink)}
.lv-live-pill[data-state=working]{border-color:var(--sk-verm);background:rgba(214,54,31,0.14);color:var(--sk-verm);animation:lvPulse 1.2s ease-in-out infinite}
.lv-live-pill[data-state=composing]{border-color:var(--sk-cobalt);background:rgba(30,63,115,0.14);color:var(--sk-cobalt);animation:lvPulse 1.2s ease-in-out infinite}
.lv-live-pill[data-state=error]{border-color:var(--sk-verm);background:var(--sk-verm);color:var(--sk-on-verm)}
@keyframes lvPulse{0%,100%{opacity:1}50%{opacity:0.55}}
.lv-progress{margin:6px 0 8px;padding:6px 8px;border:1px solid var(--sk-rule2);background:var(--sk-card)}
.lv-progress-track{height:5px;background:var(--sk-well);overflow:hidden;margin-bottom:5px}
.lv-progress-fill{height:100%;background:var(--sk-verm);width:0%;transition:width .18s ease}
.lv-progress-label{font:600 11px/15px var(--sk-mono);color:var(--sk-ink2)}
.lv-partial{margin:0 0 8px;padding:7px 9px;border:1px dashed var(--sk-cobalt);background:var(--sk-well);font:500 10.5px/14px var(--sk-mono);color:var(--sk-ink);white-space:pre-wrap;max-height:110px;overflow:auto}
.lv-pass-bar{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}
.lv-video{position:relative;z-index:2;width:100%;max-height:440px;display:block;background:#0e0d0b}
.lv-audio-bar{margin-top:8px;padding:6px 8px;border:1px solid var(--sk-rule);background:var(--sk-card)}
.lv-feed-wrap{margin-top:10px;padding:8px 10px;border:1px solid var(--sk-rule2);background:var(--sk-card)}
.lv-feed{display:grid;gap:4px;margin-top:6px;max-height:170px;overflow:auto;font:500 11px/15px var(--sk-mono)}
.lv-ev{display:grid;grid-template-columns:56px auto 1fr;gap:6px;align-items:baseline;padding:2px 4px;border-left:2px solid var(--sk-rule2)}
.lv-ev.run{border-left-color:var(--sk-verm)}
.lv-ev.ok{border-left-color:var(--sk-cobalt)}
.lv-ev.err{border-left-color:var(--sk-verm);background:rgba(214,54,31,0.1)}
.lv-ev-t{color:var(--sk-ink2);font-variant-numeric:tabular-nums}
.lv-session-pick{min-height:28px;padding:2px 6px;font:600 11px/14px var(--sk-mono);max-width:210px}
/* Multi-Track NLE Cinema Timeline Dock */
.nle-dock{margin-top:10px;padding:10px;background:var(--sk-card);border:1px solid var(--sk-rule2)}
.nle-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.nle-title-row{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.nle-seq-title{font:400 15px/20px var(--sk-serif);color:var(--sk-ink);overflow-wrap:anywhere}
.nle-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.nle-hash{color:var(--sk-cobalt);border-color:var(--sk-rule)}
.nle-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:8px}
.nle-toolbar .btn.sm{min-height:30px;padding:0 9px;font-size:11.5px}
.nle-tracks{--nle-lbl:72px;--nle-p:0;position:relative;border:1px solid var(--sk-ink);background:var(--sk-paper);overflow-x:auto}
.nle-tracks-inner{position:relative;min-width:300px}
.nle-lane{display:grid;grid-template-columns:var(--nle-lbl) minmax(0,1fr);border-bottom:1px solid var(--sk-rule);background:var(--sk-paper)}
.nle-lane:nth-child(even){background:var(--sk-vellum)}
.nle-lane:last-of-type{border-bottom:0}
.nle-lane-lbl{display:flex;align-items:center;padding:4px 6px;border-right:1px solid var(--sk-rule2);font:600 9.5px/12px var(--sk-sans);letter-spacing:0.08em;text-transform:uppercase;color:var(--sk-ink2)}
.nle-lane-body{position:relative;min-width:0;overflow:hidden}
.nle-ruler{height:30px;cursor:ew-resize;touch-action:none;user-select:none}
.nle-ticks{position:absolute;inset:0;pointer-events:none}
.nle-tick{position:absolute;bottom:0;width:1px;background:var(--sk-rule2)}
.nle-tick.beat{height:6px}
.nle-tick.bar{height:14px;background:var(--sk-ink)}
.nle-tick.bar i{position:absolute;top:-11px;left:3px;font:500 9px/10px var(--sk-mono);font-style:normal;color:var(--sk-ink2);white-space:nowrap}
.nle-drop-pin{position:absolute;top:0;bottom:0;width:2px;background:var(--sk-verm);z-index:2;pointer-events:none}
.nle-drop-pin span{position:absolute;top:2px;left:3px;padding:0 4px;border-radius:999px;background:var(--sk-verm);color:var(--sk-on-verm);font:700 8.5px/12px var(--sk-mono);letter-spacing:0.06em;white-space:nowrap}
.nle-playhead-overlay{position:absolute;top:0;bottom:0;left:var(--nle-lbl);right:0;pointer-events:none;z-index:5}
.nle-playhead{position:absolute;top:0;bottom:0;left:calc(var(--nle-p) * 100%);width:1px;background:var(--sk-verm)}
.nle-lozenge{position:absolute;top:2px;left:-4px;width:9px;height:9px;background:var(--sk-ink);transform:rotate(45deg);display:block}
.nle-shots{height:48px}
.nle-shot{position:absolute;top:2px;bottom:2px;display:flex;flex-direction:column;justify-content:space-between;padding:3px 5px;background:var(--sk-card);border:1px solid var(--sk-rule2);border-radius:0;text-align:left;overflow:hidden;min-width:0;transition:border-color 0.12s ease-out,background-color 0.12s ease-out}
.nle-shot:hover{background:var(--sk-paper);border-color:var(--sk-ink)}
.nle-shot[aria-pressed=true]{border-color:var(--sk-verm);box-shadow:0 0 0 1px var(--sk-verm);z-index:2}
.nle-shot-top,.nle-shot-bot{display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden}
.nle-cart-badge{flex:0 0 auto;padding:0 4px;background:var(--sk-ink);color:var(--sk-paper);font:600 9.5px/14px var(--sk-mono);letter-spacing:0.04em}
.nle-be-badge{flex:0 1 auto;min-width:0;padding:0 4px;border:1px solid var(--sk-cobalt);color:var(--sk-cobalt);font:500 9px/12px var(--sk-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nle-ab-mark{flex:0 0 auto;padding:0 3px;border:1px solid var(--sk-rule2);font:600 8.5px/12px var(--sk-mono);color:var(--sk-ink2)}
.nle-shot-lbl{flex:1 1 auto;min-width:0;font:400 11px/14px var(--sk-serif);color:var(--sk-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nle-shot-hash{flex:0 0 auto;font:400 9px/12px var(--sk-mono);color:var(--sk-ink2)}
.nle-settle-tick{position:absolute;top:0;bottom:0;right:0;width:4px;border-left:1px solid var(--sk-verm);background:rgba(214,54,31,0.16);pointer-events:none}
.nle-trans{height:28px}
.nle-cut-tick{position:absolute;top:4px;bottom:4px;width:1px;background:var(--sk-rule2)}
.nle-trans-zone{position:absolute;top:2px;bottom:2px;display:flex;align-items:center;gap:3px;padding:0 4px;background:rgba(30,63,115,0.09);border:1px dashed var(--sk-cobalt);overflow:hidden}
.nle-trans-lbl{font:600 9px/12px var(--sk-mono);color:var(--sk-cobalt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nle-trans-burst{flex:0 0 auto;padding:1px 5px;border-radius:999px;border:1px solid var(--sk-ink);background:var(--sk-paper);color:var(--sk-ink);font:600 9px/13px var(--sk-sans);white-space:nowrap}
.nle-trans-burst:hover{background:var(--sk-ink);color:var(--sk-paper)}
.nle-hits{height:30px}
.nle-bridge{position:absolute;top:2px;height:11px;padding:0 3px;border-top:1px solid var(--sk-cobalt);border-left:1px solid var(--sk-cobalt);border-right:1px solid var(--sk-cobalt);font:600 8px/10px var(--sk-mono);color:var(--sk-cobalt);white-space:nowrap;overflow:hidden}
.nle-bridge.is-lcut{border-top:0;border-bottom:1px solid var(--sk-ink);border-color:var(--sk-ink);color:var(--sk-ink);top:auto;bottom:2px}
.nle-hit{position:absolute;top:5px;bottom:5px;min-width:16px;padding:0 4px;border:1px solid var(--sk-ink);border-radius:999px;background:var(--sk-paper);color:var(--sk-ink);font:600 8.5px/13px var(--sk-mono);display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;z-index:2}
.nle-hit.is-vacuum{border-color:var(--sk-cobalt);background:rgba(30,63,115,0.14);color:var(--sk-cobalt);border-radius:0}
.nle-hit.is-impact{border-color:var(--sk-verm);background:var(--sk-verm);color:var(--sk-on-verm)}
.nle-hit.is-riser{border-style:dashed;border-color:var(--sk-cobalt);color:var(--sk-cobalt)}
.nle-stems{min-height:28px;padding:3px 0;display:grid;gap:3px}
.nle-stem-row{position:relative;height:18px}
.nle-stem{position:absolute;top:0;bottom:0;display:flex;align-items:center;gap:4px;padding:0 5px;background:var(--sk-well);border:1px solid var(--sk-rule2);border-left:3px solid var(--sk-ink);overflow:hidden}
.nle-stem.is-vault_foley{border-left-color:var(--sk-cobalt)}
.nle-stem.is-synth_score{border-left-color:var(--sk-verm)}
.nle-stem-kind{flex:0 0 auto;font:600 8.5px/12px var(--sk-mono);color:var(--sk-cobalt)}
.nle-stem-lbl{min-width:0;font:400 10px/12px var(--sk-mono);color:var(--sk-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nle-stem-empty{padding:4px 8px;font:italic 400 11px/16px var(--sk-serif);color:var(--sk-ink2)}
.nle-shot-bar{margin-top:6px;font:500 11px/16px var(--sk-mono);color:var(--sk-ink2);overflow-wrap:anywhere}
.nle-drawer{margin-top:8px;padding-top:8px;border-top:1px solid var(--sk-rule2)}
.nle-drawer-hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:7px}
.nle-aov-seg{margin:0;flex:1 1 200px}
.nle-aov-seg button{min-height:28px;font-size:11px}
.nle-aov-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.nle-aov-cell{margin:0;background:var(--sk-well);border:1px solid var(--sk-ink);border-radius:0;cursor:pointer;overflow:hidden}
.nle-aov-cell.is-active{border-color:var(--sk-verm);box-shadow:0 0 0 1px var(--sk-verm)}
.nle-aov-cell img{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:var(--sk-well)}
.nle-aov-cell figcaption{padding:3px 6px;border-top:1px solid var(--sk-rule);background:var(--sk-paper);font:600 10.5px/14px var(--sk-sans);color:var(--sk-ink)}
.nle-plate-frame{border:1px solid var(--sk-ink);background:var(--sk-well);overflow:hidden}
.nle-plate-frame img{display:block;width:100%;height:auto;object-fit:contain}
.nle-drawer-note{margin:6px 0 0;font:italic 400 12px/16px var(--sk-serif);color:var(--sk-ink2)}
@media (min-width:520px){.nle-tracks{--nle-lbl:84px}}
@media (min-width:460px){.lv-pad-modes,.lv-wf{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (min-width:700px){body{max-width:1120px;margin:0 auto}.grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (min-width:920px){.lv-layout{grid-template-columns:minmax(0,1.35fr) minmax(300px,1fr);gap:16px;align-items:start}}
@media (min-width:420px){.tabs button,.seg button{white-space:nowrap}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
`;
