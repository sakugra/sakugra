import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TARGET_BACKEND,
  isSidecarAllowedForTarget,
  normalizeTargetBackend,
  TARGET_BACKEND_IDS,
  TARGET_BACKEND_SPECS,
  TARGET_BACKEND_STORAGE_KEY,
  type SakugraTargetBackend,
} from '@sakugra/contracts';
import {
  buildBlenderSpawnEnv,
  probeHostRenderAvailability,
  renderBlenderHeadlessTurntableOrStage,
  resolveBlenderPath,
  resolveTargetRenderBackend,
} from '../../cinema-gpu/src/blenderCinemaBackend.ts';
import {
  buildBlenderImportScript,
  filterExportBundleForTarget,
  type TargetExportFile,
} from '../src/targetBackend/targetExporter.ts';
import {
  applyTargetBackendToDocument,
  mountTargetBackendBar,
  readStoredTargetBackend,
  type StorageLike,
} from '../src/ui/targetBackendBar.ts';

const SAMPLE_BUNDLE: readonly TargetExportFile[] = [
  { path: 'base_tone.png', kind: 'sprite', content: new Uint8Array([137, 80, 78, 71]) },
  { path: 'normal.png', kind: 'normal', content: new Uint8Array([137, 80, 78, 71]) },
  { path: 'boxes.json', kind: 'boxes', content: JSON.stringify([{ kind: 'hitbox', x: 10, y: 20, w: 32, h: 48 }]) },
  { path: 'asset.glb', kind: 'glb', content: new Uint8Array([103, 108, 84, 70]) },
  { path: 'section.html', kind: 'web', content: '<section>Sakugra</section>' },
  { path: 'section.svg', kind: 'web', content: '<svg></svg>' },
  { path: 'turnaround_60fps.mp4', kind: 'video', content: new Uint8Array([0, 0, 0, 24]) },
  { path: 'audio.wav', kind: 'audio', content: new Uint8Array([82, 73, 70, 70]) },
  { path: 'provenance.json', kind: 'provenance', content: JSON.stringify({ ai_generated_pixels: 0 }) },
  { path: 'sprite_frames.tres', kind: 'godot_tres', content: '[gd_resource type="SpriteFrames"]' },
  { path: 'cartridge.gdshader', kind: 'godot_shader', content: 'shader_type canvas_item;' },
  { path: 'MemoryStageSpec.json', kind: 'memory_stage', content: '{"schema":"memory_stage.v1"}' },
];

/** Minimal pure-Node DOM stub implementing the subset used by `targetBackendBar.ts`. */
class StubElement {
  readonly tagName: string;
  readonly ownerDocument: StubDocument;
  parentNode: StubElement | null = null;
  children: StubElement[] = [];
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  hidden = false;
  textContent = '';
  type = '';
  title = '';
  private listeners = new Map<string, Set<() => void>>();

  constructor(tag: string, doc: StubDocument) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
  }

  get id(): string {
    return this.attrs.get('id') ?? '';
  }

  set id(v: string) {
    this.attrs.set('id', v);
  }

  get className(): string {
    return this.attrs.get('class') ?? '';
  }

  set className(v: string) {
    this.attrs.set('class', v);
  }

  appendChild(child: StubElement): StubElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name.toLowerCase());
  }

  addEventListener(type: string, fn: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  click(): void {
    for (const fn of this.listeners.get('click') ?? []) fn();
  }

  closest(selector: string): StubElement | null {
    let cur: StubElement | null = this;
    while (cur) {
      if (matchesSimpleSelector(cur, selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
}

function matchesSimpleSelector(el: StubElement, sel: string): boolean {
  const s = sel.trim();
  if (s.startsWith('.')) {
    const cls = s.slice(1);
    return el.className.split(/\s+/).includes(cls);
  }
  const attrOnly = /^\[([^\]=]+)\]$/.exec(s);
  if (attrOnly) return el.hasAttribute(attrOnly[1]);
  const tagAttr = /^([a-z0-9]+)\[([^\]=]+)\]$/i.exec(s);
  if (tagAttr) return el.tagName === tagAttr[1].toUpperCase() && el.hasAttribute(tagAttr[2]);
  return el.tagName === s.toUpperCase();
}

class StubDocument {
  readonly documentElement: StubElement;
  readonly head: StubElement;
  readonly body: StubElement;

  constructor() {
    this.documentElement = new StubElement('html', this);
    this.head = new StubElement('head', this);
    this.body = new StubElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): StubElement {
    return new StubElement(tag, this);
  }

  private walk(root: StubElement, out: StubElement[] = []): StubElement[] {
    out.push(root);
    for (const child of root.children) this.walk(child, out);
    return out;
  }

  getElementById(id: string): StubElement | null {
    return this.walk(this.documentElement).find((el) => el.id === id) ?? null;
  }

  querySelectorAll(selectorList: string): StubElement[] {
    const parts = selectorList.split(',').map((p) => p.trim()).filter(Boolean);
    return this.walk(this.documentElement).filter((el) => parts.some((p) => matchesSimpleSelector(el, p)));
  }
}

function makeMemoryStorage(seed: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...seed };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe('Target Backend Contract & Bundle Filter', () => {
  it('defaults to standalone with zero external software required and normalizes variants', () => {
    expect(DEFAULT_TARGET_BACKEND).toBe('standalone');
    expect(TARGET_BACKEND_IDS).toEqual(['standalone', 'blender', 'godot']);
    expect(TARGET_BACKEND_SPECS.standalone.requiresExternalApp).toBe(false);
    expect(TARGET_BACKEND_SPECS.blender.requiresExternalApp).toBe(true);
    expect(TARGET_BACKEND_SPECS.godot.requiresExternalApp).toBe(true);

    expect(normalizeTargetBackend(undefined)).toBe('standalone');
    expect(normalizeTargetBackend('unknown')).toBe('standalone');
    expect(normalizeTargetBackend('Blender-5.3')).toBe('blender');
    expect(normalizeTargetBackend('godot4')).toBe('godot');

    expect(isSidecarAllowedForTarget('sprite_frames.tres', 'standalone')).toBe(false);
    expect(isSidecarAllowedForTarget('cartridge.gdshader', 'blender')).toBe(false);
    expect(isSidecarAllowedForTarget('MemoryStageSpec.json', 'standalone')).toBe(false);
    expect(isSidecarAllowedForTarget('sprite_frames.tres', 'godot')).toBe(true);
  });

  it('standalone bundle suppresses .tres, .gdshader, and MemoryStage sidecars', () => {
    const out = filterExportBundleForTarget(SAMPLE_BUNDLE, 'standalone');
    const paths = out.files.map((f) => f.path);

    expect(out.target).toBe('standalone');
    expect(paths).toContain('base_tone.png');
    expect(paths).toContain('normal.png');
    expect(paths).toContain('boxes.json');
    expect(paths).toContain('asset.glb');
    expect(paths).toContain('turnaround_60fps.mp4');
    expect(paths).toContain('provenance.json');

    expect(paths.some((p) => p.endsWith('.tres'))).toBe(false);
    expect(paths.some((p) => p.endsWith('.gdshader'))).toBe(false);
    expect(paths.some((p) => p.toLowerCase().includes('memorystage'))).toBe(false);
    expect(out.suppressedPaths).toEqual(['sprite_frames.tres', 'cartridge.gdshader', 'MemoryStageSpec.json']);
    expect(out.addedSidecars).toEqual([]);
    expect(out.provenance.ai_generated_pixels).toBe(0);
    expect(out.provenance.diffusion_weights_loaded).toBe(false);
  });

  it('blender bundle strips Godot clutter and adds deterministic sakugra_blender_import.py', () => {
    const outA = filterExportBundleForTarget(SAMPLE_BUNDLE, 'blender', { sceneName: 'FounderAtelier' });
    const outB = filterExportBundleForTarget(SAMPLE_BUNDLE, 'blender', { sceneName: 'FounderAtelier' });

    expect(outA.target).toBe('blender');
    expect(outA.suppressedPaths).toEqual(['sprite_frames.tres', 'cartridge.gdshader', 'MemoryStageSpec.json']);
    expect(outA.addedSidecars).toEqual(['sakugra_blender_import.py']);

    const scriptFileA = outA.files.find((f) => f.path === 'sakugra_blender_import.py');
    const scriptFileB = outB.files.find((f) => f.path === 'sakugra_blender_import.py');
    expect(scriptFileA).toBeDefined();
    expect(typeof scriptFileA?.content).toBe('string');
    expect(scriptFileA?.content).toBe(scriptFileB?.content);

    const script = String(scriptFileA?.content);
    expect(script).toContain('BASE_TONE_PNG = "base_tone.png"');
    expect(script).toContain('NORMAL_PNG = "normal.png"');
    expect(script).toContain('GLB_PATH = "asset.glb"');
    expect(script).toContain('BOXES_JSON = "boxes.json"');
    expect(script).toContain('ShaderNodeNormalMap');
    expect(script).toContain('Non-Color');
    expect(script).toContain('SakugraCamera');
    expect(script).toContain('SakugraKeyLight');
    expect(script).toContain('ai_generated_pixels: 0');
    expect(script).not.toMatch(/Sakugra/i);
  });

  it('godot bundle preserves .tres, .gdshader, and MemoryStageSpec sidecars cleanly', () => {
    const out = filterExportBundleForTarget(SAMPLE_BUNDLE, 'godot');
    const paths = out.files.map((f) => f.path);

    expect(out.target).toBe('godot');
    expect(out.suppressedPaths).toEqual([]);
    expect(out.addedSidecars).toEqual([]);
    expect(paths).toContain('sprite_frames.tres');
    expect(paths).toContain('cartridge.gdshader');
    expect(paths).toContain('MemoryStageSpec.json');
    expect(paths).toContain('base_tone.png');
  });
});

describe('Headless Blender 5.3 Cinema Backend & Graceful Fallback', () => {
  it('sanitizes Blender launch environment and degrades gracefully to standalone when binaries are absent', () => {
    const env = buildBlenderSpawnEnv({ PYTHONPATH: '/tmp/venv', HOME: '/tmp/home', PATH: '/custom/bin' });
    expect(env.PYTHONPATH).toBeUndefined();
    if (process.platform === 'linux') {
      expect(env.PYTHONHOME).toBe('/usr');
      expect(env.PATH).toBe('/usr/bin:/bin');
    }

    const noTools = { blenderPath: null, godotPath: null, ffmpegPath: null };
    const bRes = resolveTargetRenderBackend('blender', noTools);
    expect(bRes.active).toBe('standalone');
    expect(bRes.fellBack).toBe(true);
    expect(bRes.reason).toMatch(/fell back to Standalone/i);

    const gRes = resolveTargetRenderBackend('godot', noTools);
    expect(gRes.active).toBe('standalone');
    expect(gRes.fellBack).toBe(true);
    expect(gRes.reason).toMatch(/fell back to Standalone/i);

    const sRes = resolveTargetRenderBackend('standalone', noTools);
    expect(sRes.active).toBe('standalone');
    expect(sRes.fellBack).toBe(false);

    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-blender-fallback-'));
    try {
      const fallbackRender = renderBlenderHeadlessTurntableOrStage({
        outDir: tmp,
        blenderPath: null,
        width: 160,
        height: 120,
        frames: 2,
      });
      expect(fallbackRender.ok).toBe(true);
      expect(fallbackRender.activeBackend).toBe('standalone');
      expect(fallbackRender.fellBack).toBe(true);
      expect(fallbackRender.provenance.ai_generated_pixels).toBe(0);
      expect(fallbackRender.provenance.diffusion_weights_loaded).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('executes real headless Blender 5.3 turntable smoke render and validates sakugra_blender_import.py', () => {
    const blender = resolveBlenderPath();
    if (!blender) return;

    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-blender53-smoke-'));
    try {
      const avail = probeHostRenderAvailability();
      const res = renderBlenderHeadlessTurntableOrStage({
        outDir: tmp,
        width: 160,
        height: 120,
        fps: 60,
        frames: 2,
        mode: 'turntable',
        encodeMp4: Boolean(avail.ffmpegPath),
      });

      expect(res.ok).toBe(true);
      expect(res.activeBackend).toBe('blender');
      expect(res.fellBack).toBe(false);
      expect(res.framePaths).toHaveLength(2);
      expect(res.provenance.ai_generated_pixels).toBe(0);
      expect(res.provenance.diffusion_weights_loaded).toBe(false);

      const pngBuf = readFileSync(res.framePaths[0]);
      expect(pngBuf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
      expect(pngBuf.readUInt32BE(16)).toBe(160);
      expect(pngBuf.readUInt32BE(20)).toBe(120);

      if (avail.ffmpegPath) {
        expect(res.mp4Path).toBeTruthy();
        expect(existsSync(res.mp4Path!)).toBe(true);
        expect(statSync(res.mp4Path!).size).toBeGreaterThan(500);
      }

      // Also execute the generated `sakugra_blender_import.py` directly inside Blender 5.3.
      const importScript = buildBlenderImportScript({
        sceneName: 'SmokePlate',
        baseTonePng: 'base_tone.png',
        normalPng: 'normal.png',
        boxesJson: 'boxes.json',
      });
      const scriptPath = join(tmp, 'sakugra_blender_import.py');
      writeFileSync(join(tmp, 'base_tone.png'), pngBuf);
      writeFileSync(join(tmp, 'normal.png'), pngBuf);
      writeFileSync(join(tmp, 'boxes.json'), JSON.stringify([{ kind: 'hurtbox', x: 0, y: 80, w: 40, h: 90 }]));
      writeFileSync(scriptPath, importScript, 'utf8');

      const runImport = spawnSync(
        blender,
        ['-b', '--factory-startup', '--python', scriptPath],
        { encoding: 'utf8', env: buildBlenderSpawnEnv(), timeout: 60_000, windowsHide: true },
      );
      expect(runImport.status).toBe(0);
      expect(runImport.stderr).not.toContain('Traceback');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('Target Backend Toggle Pill Bar UI', () => {
  it('defaults to standalone, persists selection, toggles Godot/Blender controls, and normalizes legacy headings', () => {
    const doc = new StubDocument();
    const host = doc.createElement('div');
    const heading = doc.createElement('h2');
    heading.textContent = 'Sprite & Godot Export';

    const godotPanel = doc.createElement('section');
    godotPanel.setAttribute('data-target-only', 'godot');

    const blenderPanel = doc.createElement('section');
    blenderPanel.setAttribute('data-target-only', 'blender');

    const tresLink = doc.createElement('a');
    tresLink.setAttribute('download', 'hero_sprite.tres');
    tresLink.textContent = 'Download SpriteFrames (.tres)';

    const memBtn = doc.createElement('button');
    memBtn.setAttribute('data-export-kind', 'memory-stage');
    memBtn.textContent = 'Export MemoryStage';

    doc.body.appendChild(host);
    doc.body.appendChild(heading);
    doc.body.appendChild(godotPanel);
    doc.body.appendChild(blenderPanel);
    doc.body.appendChild(tresLink);
    doc.body.appendChild(memBtn);

    const storage = makeMemoryStorage();
    const changes: SakugraTargetBackend[] = [];
    const handle = mountTargetBackendBar(host as unknown as HTMLElement, {
      doc: doc as unknown as Document,
      storage,
      onChange: (target) => changes.push(target),
    });

    // Initial state: Standalone default.
    expect(handle.getTarget()).toBe('standalone');
    expect(doc.documentElement.dataset.sakugraTarget).toBe('standalone');
    expect(heading.textContent).toBe('Sprites & Universal Export');
    expect(godotPanel.hidden).toBe(true);
    expect(blenderPanel.hidden).toBe(true);
    expect(tresLink.hidden).toBe(true);
    expect(memBtn.hidden).toBe(true);

    // Injected V4 styles contain zero legacy #FFE845 yellow and zero "Sakugra" brand text.
    const styleEl = doc.getElementById('sakugra-target-backend-bar-v4');
    expect(styleEl).not.toBeNull();
    expect(styleEl!.textContent).toContain('#F7F3EA');
    expect(styleEl!.textContent).toContain('#C2412D');
    expect(styleEl!.textContent).not.toMatch(/#FFE845/i);
    expect(styleEl!.textContent).not.toMatch(/Sakugra/i);

    // Click Blender 5.3 pill.
    const pills = doc.querySelectorAll('button').filter((b) => Boolean(b.dataset.targetChoice));
    const blenderPill = pills.find((p) => p.dataset.targetChoice === 'blender')!;
    const godotPill = pills.find((p) => p.dataset.targetChoice === 'godot')!;
    blenderPill.click();

    expect(handle.getTarget()).toBe('blender');
    expect(storage.data[TARGET_BACKEND_STORAGE_KEY]).toBe('blender');
    expect(readStoredTargetBackend(storage)).toBe('blender');
    expect(blenderPanel.hidden).toBe(false);
    expect(godotPanel.hidden).toBe(true);
    expect(tresLink.hidden).toBe(true);
    expect(memBtn.hidden).toBe(true);
    expect(heading.textContent).toBe('Sprites & Universal Export');

    // Click Godot 4 pill.
    godotPill.click();
    expect(handle.getTarget()).toBe('godot');
    expect(storage.data[TARGET_BACKEND_STORAGE_KEY]).toBe('godot');
    expect(godotPanel.hidden).toBe(false);
    expect(blenderPanel.hidden).toBe(true);
    expect(tresLink.hidden).toBe(false);
    expect(memBtn.hidden).toBe(false);
    expect(heading.textContent).toBe('Sprite & Godot Export');
    expect(changes).toEqual(['blender', 'godot']);

    // Direct re-application back to standalone restores clean copy & hides Godot UI.
    applyTargetBackendToDocument(doc as unknown as Document, 'standalone');
    expect(heading.textContent).toBe('Sprites & Universal Export');
    expect(godotPanel.hidden).toBe(true);
    expect(tresLink.hidden).toBe(true);

    // Remounting reads persisted localStorage value ('godot').
    handle.destroy();
    const remount = mountTargetBackendBar(host as unknown as HTMLElement, {
      doc: doc as unknown as Document,
      storage,
    });
    expect(remount.getTarget()).toBe('godot');
    remount.destroy();
  });
});

