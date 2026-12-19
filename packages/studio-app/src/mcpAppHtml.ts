/**
 * SAKUGRA Atelier SEP-1865 Interactive MCP App resource (`ui://sakugra/atelier.html`).
 *
 * One self-contained HTML document (inline CSS + JS, zero external URLs) serving as the attached
 * per-chat Live Stage Viewer, A/B split wipe comparator, Workflow & Stage Rail, built-in PointerEvent
 * Draw Over stylus pad, plus Style Packs (33 cartridges), Mocap, Director & Sound, and Feedback.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SAKUGRA_CONCISE_GUIDE,
  STYLE_CARTRIDGES,
  WORKFLOW_LABELS,
  encodePng,
  renderSakugraDividersMarkRgba,
  renderSakugraDividersMarkSvg,
} from '@sakugra/contracts';
import { SAKUGRA_APP_SCRIPT } from './mcpAppScript.ts';
import { SAKUGRA_APP_CSS } from './mcpAppStyles.ts';
import { FEEDBACK_CATEGORIES } from './ui/feedbackDrawer.ts';

const DEFAULT_BUILT_CLIENT = resolve(dirname(fileURLToPath(import.meta.url)), '../out/mcp-app/liveClient.iife.js');

function resolveMcpAppClientScript(): string {
  const custom = process.env.SAKUGRA_APP_CLIENT_JS?.trim();
  const candidates = [custom, DEFAULT_BUILT_CLIENT].filter((p): p is string => Boolean(p));
  for (const p of candidates) {
    if (existsSync(p)) return readFileSync(p, 'utf8');
  }
  return SAKUGRA_APP_SCRIPT;
}

export const SAKUGRA_APP_RESOURCE_URI = 'ui://sakugra/atelier.html';
export const SAKUGRA_APP_MIME_TYPE = 'text/html;profile=mcp-app';

/**
 * Plugin logo: sculpted architectural Sakugra S-aperture monolith scaled cleanly to 0.86
 * (>= 10% breathing margin on every side) on a matte obsidian squircle with brushed titanium rim,
 * so it reads crisp at 16px, 32px, and 512px on light and dark host themes alike.
 */
export function renderSakugraPluginLogoSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="Sakugra Studio Monolith">',
    '<defs>',
    '<linearGradient id="skp-bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#0d1017"/><stop offset="55%" stop-color="#07080d"/><stop offset="100%" stop-color="#040508"/></linearGradient>',
    '<linearGradient id="skp-rim" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#eef3fc"/><stop offset="48%" stop-color="#48536a"/><stop offset="100%" stop-color="#b8c6e0"/></linearGradient>',
    '<linearGradient id="skp-top" x1="10%" y1="0%" x2="90%" y2="100%"><stop offset="0%" stop-color="#ffffff"/><stop offset="48%" stop-color="#dde4f2"/><stop offset="76%" stop-color="#96a3bc"/><stop offset="100%" stop-color="#eff4fc"/></linearGradient>',
    '<linearGradient id="skp-bot" x1="90%" y1="100%" x2="10%" y2="0%"><stop offset="0%" stop-color="#f0f4fc"/><stop offset="48%" stop-color="#b9c4da"/><stop offset="78%" stop-color="#707d98"/><stop offset="100%" stop-color="#dce6f7"/></linearGradient>',
    '</defs>',
    '<rect x="10" y="10" width="492" height="492" rx="112" fill="url(#skp-bg)" stroke="url(#skp-rim)" stroke-width="8"/>',
    '<g transform="translate(256 256) scale(0.86) translate(-256 -256)">',
    '<circle cx="256" cy="256" r="204" fill="none" stroke="#dbe5f8" stroke-opacity="0.12" stroke-width="2"/>',
    '<path d="M370 106 L196 106 L138 164 L138 200 L330 254 L352 202 L218 164 L370 164 Z" fill="url(#skp-top)"/>',
    '<path d="M142 406 L316 406 L374 348 L374 312 L182 258 L160 310 L294 348 L142 348 Z" fill="url(#skp-bot)"/>',
    '<circle cx="256" cy="256" r="12" fill="#ff2d20"/>',
    '</g></svg>',
  ].join('');
}

const ICON_INKS = [[0xf2, 0xea, 0xd9], [0x12, 0x10, 0x0e], [0xff, 0x3f, 0x2e], [0x1d, 0x3b, 0x72]] as const;

/** 512 px Dividers seal PNG posterized to its 4 flat inks. */
export function renderSakugraPluginIconPng(): Uint8Array {
  const rgba = renderSakugraDividersMarkRgba(512);
  for (let o = 0; o < rgba.length; o += 4) {
    let best: readonly number[] = ICON_INKS[0];
    let bd = Infinity;
    for (const c of ICON_INKS) {
      const d = (rgba[o] - c[0]) ** 2 + (rgba[o + 1] - c[1]) ** 2 + (rgba[o + 2] - c[2]) ** 2;
      if (d < bd) [bd, best] = [d, c];
    }
    [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]] = [best[0], best[1], best[2], 255];
  }
  return encodePng(512, 512, rgba);
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PACKS: readonly (readonly [string, string, string])[] = [
  ['all', `All ${STYLE_CARTRIDGES.length}`, ''],
  ['F', 'Pack F · Optical & Poster', 'Optical and poster: liquid chrome, kinetic bento grids, sunlit portals, fluted-glass halation, Swiss grids, surreal totems, spark contours and the Art Deco gilded sunburst.'],
  ['E', 'E · Liminal & Spatial', 'Liminal, dark and spatial: depth relights, point clouds, chalk bioluminescence and violet portals.'],
  ['B', 'B · Print & Riso', 'Print and riso: contour engraving, 1-bit stipple, carved linocut and two-ink overprint.'],
  ['D', 'D · Game & Sakuga', 'Game and sakuga: raymarched noir, vertex wobble, halftone 12fps, impact strobes and CAD cutaways.'],
  ['C', 'C · Shader & CRT', 'Shader and CRT: Sobel ASCII, target reticles, datamosh tears, phosphor masks and X-ray passes.'],
  ['A', 'A · Y2K Zine', 'Y2K zine print: chrome sigils, solarized media UI, phosphor photobash, punk zine and silver foil.'],
  ['free', 'Free Core', 'The open-core cartridges that ship free with the MCP server.'],
];

const MOTIONS: readonly (readonly [string, string, string, string])[] = [
  ['Walk & Gesture', 'Full body, loopable stride', 'full_body', 'Walk in place and gesture toward the camera for a looping walk-cycle sprite sheet'],
  ['Katana Slash Combo', 'Prop in hand, three hits', 'full_body', 'Three-hit katana slash combo with a held prop: anticipation, strike and recovery poses for a sprite sheet'],
  ['360° 8-Dir Turntable', 'Turn 45° on each beat', 'full_body', 'Hold an idle stance and turn 45 degrees on each beat for an 8-direction turntable sprite sheet'],
  ['Hand Spell Pinch', 'Hand only, close to the lens', 'hand', 'Pinch to cast a hand spell, hold it, then release for a casting sprite strip'],
];

const CATEGORY_LABEL: Record<(typeof FEEDBACK_CATEGORIES)[number], string> = {
  bug: 'Bug',
  visual_polish: 'Visual polish',
  sound_dsp: 'Sound / DSP',
  ux_friction: 'UX friction',
  feature: 'Feature idea',
  install_help: 'Install help',
};

const icon = (body: string): string => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const STAR = '<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.2-4.1 5.8-.8z"/>';
const TABS: readonly (readonly [string, string, string])[] = [
  ['live', 'Live Stage', '<rect x="3" y="4" width="18" height="14"/><path d="M12 4v14M8 21h8"/>'],
  ['packs', 'Style Packs', '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>'],
  ['mocap', 'Mocap &#8594; Sprite', '<circle cx="12" cy="5" r="2.2"/><path d="M12 7.6v7.2M7 10.6l5-1.4 5 1.4M8.8 21l3.2-6.2 3.2 6.2"/>'],
  ['director', 'Director &amp; Sound', '<path d="M4 5h16v14H4zM8 10.5v3M11 8.5v7M14 10v4M17 9v6"/>'],
  ['feedback', 'Feedback', STAR],
];
const eyebrow = (text: string): string => `<div class="eyebrow lab"><span class="tick"></span>${text}</div>`;

/** Render the complete self-contained Sakugra Atelier MCP App HTML document. */
export function renderSakugraMcpAppHtml(): string {
  // Data order: Group E (E21-E25) first (pinned by mcp-app-plugin.test), then Pack F, then A01..D20.
  const rank = (g: string): number => (g[0] === 'E' ? 0 : g[0] === 'F' ? 1 : 2);
  const carts = [...STYLE_CARTRIDGES]
    .sort((a, b) => rank(a.group) - rank(b.group))
    .map((c) => ({ id: c.id, title: c.title, shortCode: c.shortCode, tier: c.tier, group: c.group[0], ramp: c.paletteRamp, accent: c.accentHex }));
  const cartsJson = JSON.stringify(carts).replace(/</g, '\\u003c');
  const tabs = TABS.map(([id, label, body], i) => `<button role="tab" data-tab="${id}" aria-selected="${i === 0}">${icon(body)}${label}</button>`).join('\n');
  const workflows = (['still_poster', 'motion_reel', 'sprite_sheet', 'sketch_lift'] as const)
    .map((k, i) => `<button type="button" data-wf="${k}" aria-pressed="${i === 0}">${esc(WORKFLOW_LABELS[k])}</button>`)
    .join('');
  const packs = PACKS.map(([key, label, desc], i) => `<button type="button" class="chip" data-pack="${key}" data-desc="${esc(desc)}" aria-pressed="${i === 0}">${esc(label)}</button>`).join('');
  const motions = MOTIONS.map(([title, sub, mode, idea], i) => `<button type="button" class="opt" data-mode="${mode}" data-idea="${esc(idea)}" aria-pressed="${i === 0}"><b>${esc(title)}</b><span>${esc(sub)}</span></button>`).join('');
  const stars = [1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-pressed="false" aria-label="${n} of 5">${icon(STAR)}</button>`).join('');
  const cats = FEEDBACK_CATEGORIES.map((c) => `<button type="button" class="chip" data-cat="${c}" aria-pressed="${c === 'visual_polish'}">${CATEGORY_LABEL[c]}</button>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sakugra Atelier</title>
<style>${SAKUGRA_APP_CSS}</style>
</head>
<body>
<header class="top"><h1 class="mark">Sakugra <i>Atelier</i></h1><div class="top-meta"><span class="lv-live-pill" id="lv-live-pill" data-state="idle">LIVE · READY</span><span class="code" id="lv-proof-badge">0 AI pixels</span></div></header>
<details class="guide"><summary class="eyebrow"><span class="tick"></span>What Sakugra Can Do (5 Tools) · Live Per-Thread Preview</summary><ul class="desc">${SAKUGRA_CONCISE_GUIDE.split('\n').map((l) => `<li>${esc(l.slice(2))}</li>`).join('')}</ul></details>
<nav class="tabs" role="tablist">
${tabs}
</nav>
<section id="tab-live" class="on">
<div class="lv-thread"><span class="code" id="lv-thread-id">Thread: default</span><select id="lv-session-pick" class="lv-session-pick" aria-label="Active thread sessions" hidden></select><button type="button" class="btn sm" id="lv-new-thread">New Thread</button></div>
<div class="lv-progress" id="lv-progress-wrap" hidden><div class="lv-progress-track"><div class="lv-progress-fill" id="lv-progress-fill"></div></div><div class="lv-progress-label" id="lv-progress-label">Waiting for LLM...</div></div>
<pre class="lv-partial" id="lv-partial-box" hidden></pre>
<div class="lv-layout">
<div>
<div class="lv-stage" id="lv-stage">
<img id="lv-img-a" class="lv-img" alt="Take A proof" hidden>
<video id="lv-video" class="lv-video" controls loop playsinline muted hidden></video>
<div id="lv-clip-b" class="lv-clip" hidden><img id="lv-img-b" class="lv-img" alt="Take B proof"></div>
<div id="lv-wipe-handle" class="lv-wipe" role="slider" tabindex="0" aria-label="Take A and Take B split wipe" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50" hidden><span class="lv-wipe-knob" aria-hidden="true">A|B</span></div>
<div class="lv-badges" aria-hidden="true"><span class="lv-tag" id="lv-tag-a" hidden>Take A</span><span class="lv-tag b" id="lv-tag-b" hidden>Take B</span></div>
<div id="lv-empty" class="lv-empty"><p class="lv-empty-title">Live Per-Thread Preview Ready</p><p class="desc">Watch the LLM draw, render AOV passes, apply VFX, and audit Gate 9 audio live inside this chat thread. Multiple threads stay isolated automatically.</p></div>
<div id="lv-pad-layer" class="lv-pad-layer" hidden><canvas id="lv-guides" class="lv-canvas" aria-hidden="true"></canvas><canvas id="lv-ink" class="lv-canvas" aria-label="Drawing pad"></canvas></div>
</div>
<div class="lv-pass-bar" id="lv-pass-bar" role="group" aria-label="Live render passes" hidden></div>
<div class="lv-audio-bar" id="lv-audio-bar" hidden><audio id="lv-audio" class="mu-audio" controls hidden></audio></div>
<div class="lv-bar">
<button type="button" class="btn sm" id="lv-take-a" aria-pressed="true">Take A</button>
<button type="button" class="btn sm" id="lv-take-b" aria-pressed="false" disabled>Take B</button>
<button type="button" class="btn sm" id="lv-split-btn" aria-pressed="false" disabled>Split Wipe</button>
<button type="button" class="btn sm" id="lv-draw-btn" aria-pressed="false">Draw Over</button>
</div>
<div class="nle-dock" id="nle-dock" hidden aria-label="Cinema Sequence Timeline">
<div class="nle-head"><div class="nle-title-row"><span class="eyebrow"><span class="tick"></span>Cinema Timeline</span><span class="nle-seq-title" id="nle-seq-title"></span></div><div class="nle-meta"><span class="code" id="nle-tc">00:00:00</span><span class="code" id="nle-frame-read">F0 / 0</span><span class="code" id="nle-bpm-read">120 BPM</span><span class="code nle-hash" id="nle-merkle"></span></div></div>
<div class="nle-toolbar" role="toolbar" aria-label="Timeline transport and inspection"><button type="button" class="btn sm solid" id="nle-play" aria-pressed="false">Play</button><button type="button" class="btn sm" id="nle-prev">Prev Shot</button><button type="button" class="btn sm" id="nle-next">Next Shot</button><button type="button" class="btn sm" id="nle-ab" aria-pressed="false">Take A/B</button><button type="button" class="btn sm" id="nle-aov-btn" aria-pressed="false">4-Pass AOV Peel</button><button type="button" class="btn sm" id="nle-gate9-btn" aria-pressed="false">Gate 9 Sight</button><button type="button" class="btn sm" id="nle-burst-btn" aria-pressed="false">12f Burst</button></div>
<div class="nle-tracks" id="nle-tracks"><div class="nle-tracks-inner">
<div class="nle-lane nle-lane-ruler"><div class="nle-lane-lbl">Beat / TC</div><div class="nle-lane-body nle-ruler" id="nle-ruler" role="slider" tabindex="0" aria-label="Sequence playhead" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"><div class="nle-ticks" id="nle-ticks" aria-hidden="true"></div><div class="nle-drop-pin" id="nle-drop-pin" hidden><span>DROP</span></div></div></div>
<div class="nle-lane nle-lane-shots"><div class="nle-lane-lbl">Video Shots</div><div class="nle-lane-body nle-shots" id="nle-shots" role="group" aria-label="Video shots track"></div></div>
<div class="nle-lane nle-lane-trans"><div class="nle-lane-lbl">Transitions</div><div class="nle-lane-body nle-trans" id="nle-trans" role="group" aria-label="Transition zones track"></div></div>
<div class="nle-lane nle-lane-hits"><div class="nle-lane-lbl">Hits / Cuts</div><div class="nle-lane-body nle-hits" id="nle-hits" role="group" aria-label="Hit markers and audio bridges track"></div></div>
<div class="nle-lane nle-lane-stems"><div class="nle-lane-lbl">Audio Stems</div><div class="nle-lane-body nle-stems" id="nle-stems" role="group" aria-label="Audio stems track"></div></div>
<div class="nle-playhead-overlay" aria-hidden="true"><div class="nle-playhead" id="nle-playhead"><i class="nle-lozenge"></i></div></div>
</div></div>
<div class="nle-shot-bar" id="nle-shot-bar"></div>
<div class="nle-drawer" id="nle-aov-drawer" hidden><div class="nle-drawer-hdr"><span class="eyebrow"><span class="tick"></span>4-Pass AOV Peel</span><div class="seg nle-aov-seg" id="nle-aov-seg" role="group" aria-label="AOV pass selector"><button type="button" data-aov="base_tone" aria-pressed="false">Base Tone</button><button type="button" data-aov="normal" aria-pressed="false">Normals</button><button type="button" data-aov="shadow" aria-pressed="false">Shadow</button><button type="button" data-aov="print" aria-pressed="true">Print</button></div></div><div class="nle-aov-grid" id="nle-aov-grid"><figure class="nle-aov-cell" data-aov-cell="base_tone"><img id="nle-aov-img-base_tone" alt="Base Tone pass" hidden><figcaption>Base Tone</figcaption></figure><figure class="nle-aov-cell" data-aov-cell="normal"><img id="nle-aov-img-normal" alt="Normals pass" hidden><figcaption>Normals</figcaption></figure><figure class="nle-aov-cell" data-aov-cell="shadow"><img id="nle-aov-img-shadow" alt="Shadow pass" hidden><figcaption>Shadow</figcaption></figure><figure class="nle-aov-cell is-active" data-aov-cell="print"><img id="nle-aov-img-print" alt="Print pass" hidden><figcaption>Print</figcaption></figure></div><p class="nle-drawer-note" id="nle-aov-note">Inspect Base Tone, Normals, Shadow, and Print passes for the active frame.</p></div>
<div class="nle-drawer" id="nle-gate9-drawer" hidden><div class="nle-drawer-hdr"><span class="eyebrow"><span class="tick"></span>Gate 9 Acoustic Sight Plate</span><span class="code" id="nle-gate9-metrics">LUFS / dBTP / LRA pending</span></div><div class="nle-plate-frame"><img id="nle-gate9-img" alt="Gate 9 acoustic sight plate" hidden></div><p class="nle-drawer-note" id="nle-gate9-note">Gate 9 sight plate visual inspection (LUFS/dBTP alone never pass).</p></div>
<div class="nle-drawer" id="nle-burst-drawer" hidden><div class="nle-drawer-hdr"><span class="eyebrow"><span class="tick"></span>12-Frame Motion Micro-Burst</span><span class="code" id="nle-burst-meta">12f transition proof</span></div><div class="nle-plate-frame"><img id="nle-burst-img" alt="12-frame transition micro-burst" hidden></div><p class="nle-drawer-note" id="nle-burst-note">Approve a 12-frame motion micro-burst before full sequence video renders.</p></div>
</div>
<div class="lv-feed-wrap"><div class="eyebrow"><span class="tick"></span>Live LLM Activity Feed</div><div class="lv-feed" id="lv-feed" aria-live="polite"></div></div>
<div class="lv-pad-bar" id="lv-pad-bar" hidden>
<div class="lv-pad-modes" id="lv-pad-modes" role="group" aria-label="Pen mode">
<button type="button" class="btn sm" data-pad-mode="form" aria-pressed="true">Sketch 3D Form</button>
<button type="button" class="btn sm" data-pad-mode="crease" aria-pressed="false">Crease</button>
<button type="button" class="btn sm" data-pad-mode="redline" aria-pressed="false">Redline Fix</button>
<button type="button" class="btn sm" data-pad-mode="eraser" aria-pressed="false">Eraser</button>
</div>
<div class="lv-pad-row">
<label class="lv-field"><span>Craft Assist</span><input type="range" id="lv-assist" min="0" max="100" value="60"><span class="lv-val" id="lv-assist-val">60</span></label>
<button type="button" class="btn sm" id="lv-mirror" aria-pressed="false">Mirror X</button>
</div>
<div class="lv-pad-row">
<label class="lv-field"><span>Guides</span><select id="lv-guide-pick"><option value="none">Off</option><option value="thirds" selected>Rule of Thirds</option><option value="perspective_1pt">1-Pt Perspective</option><option value="perspective_2pt">2-Pt Perspective</option><option value="head_loomis">Head Proportions</option><option value="figure_gesture">Figure Gesture</option></select></label>
<button type="button" class="btn sm" id="lv-pad-undo">Undo</button>
<button type="button" class="btn sm" id="lv-pad-clear">Clear</button>
<button type="button" class="btn sm primary" id="lv-pad-apply">Apply</button>
</div>
</div>
</div>
<div>
<div class="card">
<div class="eyebrow"><span class="tick"></span>Workflow &amp; Stage Rail</div>
<div class="lv-wf" id="lv-wf" role="group" aria-label="Workflow">${workflows}</div>
<ol class="lv-stages" id="lv-stages" aria-label="Approval stages"></ol>
<p class="lv-takes-note" id="lv-takes-note"></p>
<div class="lv-steer"><input type="text" id="lv-idea" maxlength="200" placeholder="New idea (e.g. carved linocut compass poster)"><button type="button" class="btn solid sm" id="lv-create-go">Create</button></div>
</div>
<div class="card">
<div class="eyebrow"><span class="tick"></span>Live Look &amp; Steer</div>
<div class="lv-sliders">
<label class="lv-field"><span>Grit</span><input type="range" id="lv-grit" min="0" max="100" value="50"><span class="lv-val" id="lv-grit-val">50</span></label>
<label class="lv-field"><span>Detail</span><input type="range" id="lv-detail" min="0" max="100" value="50"><span class="lv-val" id="lv-detail-val">50</span></label>
</div>
<div class="seg" id="lv-env" role="group" aria-label="Environment"><button type="button" data-env="dry_rag" aria-pressed="true">Dry Rag</button><button type="button" data-env="wet_night" aria-pressed="false">Wet Night</button><button type="button" data-env="raking_torch" aria-pressed="false">Raking Torch</button></div>
<div class="lv-steer"><input type="text" id="lv-steer" maxlength="200" placeholder="Steer in plain words (moodier wet night, less busy...)"><button type="button" class="btn sm" id="lv-steer-go">Steer</button></div>
<div class="lv-cta"><button type="button" class="btn primary" id="lv-approve" disabled>Lock Stage &amp; Continue</button><button type="button" class="btn" id="lv-export" disabled>Export PNG</button></div>
<p class="lv-note" id="lv-note"></p>
</div>
</div>
</div>
</section>
<section id="tab-packs">
<div class="eyebrow" id="cart-count"><span class="tick"></span>${STYLE_CARTRIDGES.length}-Style Cartridges</div>
<div class="chips" id="pack-filter" role="group" aria-label="Style pack">${packs}</div>
<div class="stage" id="stage"><img id="prev-img" alt=""><div class="poses" aria-hidden="true"><span id="pose-0">Walk</span><span id="pose-1">Dash</span><span id="pose-2">Slash</span><span id="pose-3">Idle</span></div></div>
<div class="seg" id="seg-mode" role="group" aria-label="Preview"><button type="button" data-mode="showcase" aria-pressed="true">Showcase Scene</button><button type="button" data-mode="sprite" aria-pressed="false">Game Sprite Strip</button><button type="button" data-mode="emblem" aria-pressed="false">Seal</button></div>
<div class="ln"><span class="code" id="hero-code"></span><span class="tier" id="hero-tier"></span></div>
<h2 class="title" id="hero-title"></h2>
<p class="desc" id="hero-desc"></p>
<details class="receipt"><summary><span class="prov open" id="prov"><i></i><span id="prov-text">Receipt pending</span></span><span class="more">Inspect / Copy Receipt</span></summary>
<div class="rows" id="rc-rows"></div>
<details class="hashes" id="rc-hashes"><summary>Hash inspector</summary><div class="rows" id="rc-hash-rows"></div></details>
<div class="row"><button type="button" class="btn sm" id="rc-copy" disabled>Copy receipt JSON</button></div></details>
<div class="row fill"><button type="button" class="btn primary" id="use-style">Use Style in Chat</button><button type="button" class="btn" id="bake-sheet">Bake 8-Dir Sheet</button></div>
<div class="shelf"><div class="eyebrow"><span class="tick"></span><span id="pack-count"></span></div><p class="desc" id="pack-desc"></p>
<div class="grid" id="cart-grid"></div></div>
</section>
<section id="tab-mocap">
<div class="card">
<h2 class="h">Mocap to sprite sheet</h2>
<p class="sub">Perform it once on camera. Sakugra turns the take into game sprites in <b id="m-style"></b>.</p>
${eyebrow('Motion preset')}
<div class="opts">${motions}</div>
${eyebrow('Frame feel')}
<div class="seg" id="seg-feel" role="group" aria-label="Frame feel"><button type="button" data-feel="12" aria-pressed="true">12fps Stepped Anime</button><button type="button" data-feel="30" aria-pressed="false">30fps Fluid</button></div>
<label class="check"><input type="checkbox" id="m-euro" checked> 1-Euro smoothing: steadies jittery landmarks without lagging fast moves</label>
<div class="row fill"><button type="button" class="btn" id="coach-go">Live 3-2-1 Take Coach</button></div>
<div class="count" id="coach-count" aria-live="assertive"></div><p class="cue" id="coach-cue"></p>
<div class="rows" id="coach-rows"></div>
<div class="row fill"><button type="button" class="btn primary" id="brief-go">Send Sprite-Sheet Brief to Agent</button></div>
</div>
</section>
<section id="tab-director">
<div class="card">
<h2 class="h">Scene planner</h2>
<label class="sub" for="idea">Describe the shot in plain words. The Co-Director picks the cartridge, rig and camera.</label>
<textarea id="idea" placeholder="A 60fps woodblock slash revealed by my hand pinch"></textarea>
<div class="row"><button type="button" class="btn solid" id="plan-go">Plan it</button><button type="button" class="btn" id="plan-share" disabled>Share plan with model</button></div>
<div class="rows" id="plan-rows"></div>
</div>
<div class="card">
<h2 class="h">Sound &amp; Vault</h2>
<label class="sub" for="pull-needs">Pull sheet first: one need per line, * marks bespoke. At least 80% comes from the vault, with 0 AI samples.</label>
<textarea id="pull-needs">weapon:katana
clip:run_dash
impact:sub_drop
ir:stone_room
*hero:moon_sigil</textarea>
<div class="row"><button type="button" class="btn solid" id="pull-go">Build pull sheet</button><button type="button" class="btn" id="vault-go">Verify vault</button><button type="button" class="btn" id="sight-go">Gate 9 Acoustic Sight</button></div>
<div class="verdict" id="sound-verdict"></div>
<div class="rows" id="sound-rows"></div>
</div>
<div class="card" id="mu-studio">
<h2 class="h">Sakugra Music Studio</h2>
<p class="sub">Deterministic 48 kHz score, stems, Glass-Box Audio Peel, bar-level Merkle explainability, and 7-cue Coached Audio Mocap (0 AI samples).</p>
${eyebrow('Standalone Tune (default) or Picture Cue S-A1..S-F1')}
<div class="chips wrap" id="mu-carts" role="group" aria-label="Music type">
<button type="button" class="chip" data-scart="classic" aria-pressed="true">Tune · Classic</button>
<button type="button" class="chip" data-scart="somber" aria-pressed="false">Tune · Somber</button>
<button type="button" class="chip" data-scart="aggressive" aria-pressed="false">Tune · Aggressive</button>
<button type="button" class="chip" data-scart="S-A1" aria-pressed="false">S-A1 Chrome Halo</button>
<button type="button" class="chip" data-scart="S-B1" aria-pressed="false">S-B1 Burin &amp; Felt</button>
<button type="button" class="chip" data-scart="S-C1" aria-pressed="false">S-C1 Phosphor Break</button>
<button type="button" class="chip" data-scart="S-D1" aria-pressed="false">S-D1 Noir Widescreen</button>
<button type="button" class="chip" data-scart="S-E1" aria-pressed="false">S-E1 Liminal Hush</button>
<button type="button" class="chip" data-scart="S-F1" aria-pressed="false">S-F1 Gilded Grid</button>
</div>
<div class="lv-steer"><input type="text" id="mu-arc" maxlength="90" value="ink dries, breath held, bell breaks" placeholder="Feeling arc (<= 7 words)"><button type="button" class="btn solid sm" id="mu-compose">Compose Score</button></div>
<div class="row"><button type="button" class="btn primary sm" id="mu-render" disabled>Render Audio</button><button type="button" class="btn sm" id="mu-recipe-copy" disabled>Copy Callable Recipe v2</button></div>
<audio id="mu-audio" class="mu-audio" controls hidden></audio>
<div class="verdict" id="mu-verdict"></div>
<div class="rows" id="mu-score-rows"></div>
${eyebrow('Glass-Box Audio Peel')}
<div class="seg" id="mu-peel" role="group" aria-label="Glass-Box Audio Peel">
<button type="button" data-apass="score" aria-pressed="false">Score</button>
<button type="button" data-apass="stems" aria-pressed="false">Stems</button>
<button type="button" data-apass="space" aria-pressed="false">Space</button>
<button type="button" data-apass="master" aria-pressed="true">Master</button>
</div>
<p class="desc" id="mu-peel-note"></p>
<div class="mu-hdr"><span class="eyebrow"><span class="tick"></span>Scrub Lane (cue drop 60..85%)</span><span class="code" id="mu-s1-ceil">S1 FG: 3 / 3</span><span class="code" id="mu-drop-read">No drop (standalone)</span></div>
<div class="mu-scrub" id="mu-scrub">
<div class="mu-sections" id="mu-sections"></div>
<div class="mu-drop-zone" aria-hidden="true"></div>
<svg id="mu-tension" class="mu-svg" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><polyline id="mu-tension-line" fill="none" stroke="currentColor" stroke-width="2.5" points="0,78 500,38 667,8 1000,70"/></svg>
<div id="mu-drop-handle" class="mu-drop-handle" role="slider" tabindex="0" aria-label="Draggable drop marker" aria-valuemin="60" aria-valuemax="85" aria-valuenow="67"><span class="mu-drop-knob">DROP</span></div>
</div>
${eyebrow('Explain-Sample Inspector')}
<div class="lv-pad-row">
<label class="lv-field"><span>Frame</span><input type="range" id="mu-frame" min="0" max="1439" value="960"><span class="lv-val" id="mu-frame-val">960</span></label>
<button type="button" class="btn sm" id="mu-explain-go" disabled>Explain Frame</button>
</div>
<div class="rows" id="mu-explain-rows"></div>
<div class="mu-mocap" id="mu-mocap-card">
<div class="mu-hdr"><span class="eyebrow"><span class="tick"></span>Coached Audio Mocap</span><span class="code" id="mu-mocap-cue">Cue 1 / 7 · feeling</span></div>
<p class="desc" id="mu-mocap-inst">Type a story arc of 7 words or fewer, or click Use Fallback to step through Cues 1..7.</p>
<div class="lv-steer"><input type="text" id="mu-mocap-input" maxlength="90" placeholder="Cue input (arc, S-B1, BPM, drop frame, or A/B)"><button type="button" class="btn sm solid" id="mu-mocap-send">Submit</button></div>
<div class="row"><button type="button" class="btn sm primary" id="mu-mocap-keep">Keep</button><button type="button" class="btn sm" id="mu-mocap-retake">Retake</button><button type="button" class="btn sm" id="mu-mocap-fallback">Use Fallback</button></div>
<div class="rows" id="mu-mocap-out"></div>
</div>
</div>
</section>
<section id="tab-feedback">
<div class="card">
<h2 class="h">Feedback &amp; Polish</h2>
<p class="sub">One tap is enough. The ticket is saved on this machine; nothing is sent anywhere.</p>
<div class="stars" role="group" aria-label="Rating">${stars}</div>
${eyebrow('What is it about')}
<div class="chips wrap" id="fb-cats" role="group" aria-label="Category">${cats}</div>
<label class="eyebrow lab" for="fb-note"><span class="tick"></span>Note (optional)</label>
<textarea id="fb-note" maxlength="4000" placeholder="What you did, what you expected, what happened"></textarea>
<label class="check"><input type="checkbox" id="fb-train"> Share anonymized rig/curve parameters to help train Sakugra Co-Director solver</label>
<p class="fine" id="fb-train-note">Off: no parameters are shared.</p>
<div class="row fill"><button type="button" class="btn primary" id="fb-send">Save Feedback</button></div>
<div class="verdict" id="fb-verdict"></div>
<div class="row" id="fb-after" hidden><button type="button" class="btn sm" id="fb-copy">Copy ticket</button><button type="button" class="btn sm" id="fb-open">Open prefilled issue</button></div>
</div>
</section>
<div class="eyebrow status" role="status" aria-live="polite"><span class="tick"></span><span id="sk-status-text">Connecting...</span></div>
<script type="application/json" id="sk-carts">${cartsJson}</script>
<script>${resolveMcpAppClientScript()}</script>
</body>
</html>
`;
}
