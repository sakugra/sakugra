/**
 * Wave 2A tests:
 *  1) `sakugra_bake_glb_sprite` MCP tool (default warrior, glbBase64, glbRelPath confinement,
 *     writeFiles: true + provenance verification, traversal/invalid-slug rejections).
 *  2) `GpuStageViewport` (`mountGpuStageViewport`): resolution, cartridge, passMode, torchUV,
 *     turntable play/pause, Verify SHA-256, and Browser WebCodecs 60fps MP4 export in Node DOM.
 *  3) `GlbRigPanel` (`mountGlbRigPanel`): demo warrior + raw .glb parsing, auto-rig socket joint,
 *     clips/keys/cell/weapon/cloth controls, 8-dir bake + exports (`diffuse.png`, `normal.png`,
 *     `boxes.json`, Godot `.tres`).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  decodePng,
  sha256Hex,
  verifyProvenanceReceipt,
  type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { buildSyntheticSkinnedGlbWarrior } from '@sakugra/rig-core';
import { GLB_SPRITE_MCP_TOOLS, GLB_SPRITE_TOOL, runGlbSpriteMcpTool } from '../src/glbSpriteMcp.ts';
import { mountGlbRigPanel } from '../src/ui/glbRigPanel.ts';
import { mountGpuStageViewport } from '../src/ui/gpuStage.ts';

const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const SANDBOX = join(tmpdir(), `sakugra-w2a-${process.pid}`);
const CONTAIN_ROOT = join(SANDBOX, 'contain');
const EXPORT_ROOT = join(SANDBOX, 'exports');

interface FakeNode {
  tagName: string;
  attrs: Record<string, string>;
  children: (FakeNode | string)[];
  listeners: Map<string, ((ev: unknown) => void)[]>;
  style: Record<string, string>;
  className: string;
  classList: { add: (...c: string[]) => void; remove: (...c: string[]) => void; toggle: (c: string, f?: boolean) => void };
  textContent: string;
  value: string;
  checked: boolean;
  disabled: boolean;
  hidden: boolean;
  width: number;
  height: number;
  href: string;
  files?: unknown[];
  firstChild: FakeNode | string | null;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  append: (...items: (FakeNode | string)[]) => void;
  removeChild: (child: FakeNode | string) => void;
  addEventListener: (type: string, fn: (ev: unknown) => void) => void;
  dispatchEvent: (ev: { type: string; [k: string]: unknown }) => void;
  querySelector: (sel: string) => FakeNode | null;
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
  getContext: () => null;
}

function makeFakeEl(tag: string): FakeNode {
  const classes = new Set<string>();
  const el: FakeNode = {
    tagName: tag.toUpperCase(),
    attrs: {},
    children: [],
    listeners: new Map(),
    style: {},
    className: '',
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
    },
    textContent: '',
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    width: 300,
    height: 150,
    href: '',
    get firstChild() {
      return el.children[0] ?? null;
    },
    setAttribute(k, v) {
      el.attrs[k] = v;
    },
    getAttribute(k) {
      return el.attrs[k] ?? null;
    },
    append(...items) {
      for (const it of items) {
        el.children.push(it);
        if (typeof it === 'object' && it.tagName === 'OPTION' && !el.value) {
          el.value = it.value || it.attrs.value || '';
        }
      }
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
    },
    addEventListener(type, fn) {
      const list = el.listeners.get(type) ?? [];
      list.push(fn);
      el.listeners.set(type, list);
    },
    dispatchEvent(ev) {
      const list = el.listeners.get(ev.type) ?? [];
      for (const fn of list) fn(ev);
    },
    querySelector(sel) {
      const m = /^\[([a-z0-9-]+)(?:=["']?([^"'\]]+)["']?)?\]$/i.exec(sel);
      const walk = (node: FakeNode): FakeNode | null => {
        if (m) {
          const val = node.attrs[m[1]];
          if (val !== undefined && (m[2] === undefined || val === m[2])) return node;
        }
        for (const ch of node.children) {
          if (typeof ch === 'object') {
            const hit = walk(ch);
            if (hit) return hit;
          }
        }
        return null;
      };
      return walk(el);
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: el.width, height: el.height };
    },
    getContext() {
      return null;
    },
  };
  return el;
}

function installMinimalDom(): () => void {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const fakeDoc = {
    head: makeFakeEl('head'),
    createElement: (tag: string) => makeFakeEl(tag),
    querySelector: () => null,
  };
  (globalThis as { document?: unknown }).document = fakeDoc;
  return () => {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  };
}

beforeAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(join(CONTAIN_ROOT, 'assets'), { recursive: true });
  mkdirSync(EXPORT_ROOT, { recursive: true });
  writeFileSync(join(CONTAIN_ROOT, 'assets', 'warrior.glb'), buildSyntheticSkinnedGlbWarrior());
});

afterAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe('sakugra_bake_glb_sprite MCP tool', () => {
  it('exposes clean tool metadata without legacy brand names', () => {
    expect(GLB_SPRITE_TOOL).toBe('sakugra_bake_glb_sprite');
    expect(GLB_SPRITE_MCP_TOOLS).toHaveLength(1);
    expect(GLB_SPRITE_MCP_TOOLS[0].name).toBe('sakugra_bake_glb_sprite');
    expect(GLB_SPRITE_MCP_TOOLS[0].description).not.toMatch(/sakugra/i);
  });

  it('bakes default synthetic warrior with verified Zero-AI provenance receipt', async () => {
    const res = await runGlbSpriteMcpTool(GLB_SPRITE_TOOL, {}, { exportRoot: EXPORT_ROOT, containRoot: CONTAIN_ROOT });
    expect(res.isError).toBeFalsy();
    const s = res.structured as Record<string, unknown>;
    expect(s).toMatchObject({
      kind: 'glb_sprite',
      ok: true,
      sourceKind: 'demo_warrior',
      width: 384,
      height: 512,
      cols: 6,
      rows: 8,
      cellSize: 64,
      keyCount: 6,
      cartridgeId: 'dore_engraving',
      boxesCount: 48,
      verified: true,
      ai_generated_pixels: 0,
    });
    const img = res.content.find((c) => c.type === 'image');
    expect(img?.mimeType).toBe('image/png');
    const pngBytes = new Uint8Array(Buffer.from(img!.data!, 'base64'));
    expect(decodePng(pngBytes)).toMatchObject({ width: 384, height: 512 });
    expect(sha256Hex(pngBytes)).toBe(s.diffuseSha256);

    const receipt = s.receipt as SakugraProvenanceReceipt;
    expect(receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(verifyProvenanceReceipt(receipt, { [receipt.assets[0].path]: pngBytes })).toEqual([]);
  });

  it('bakes from glbBase64 with custom clip, weapon socket + smear, and Verlet cloth', async () => {
    const warriorB64 = Buffer.from(buildSyntheticSkinnedGlbWarrior()).toString('base64');
    const res = await runGlbSpriteMcpTool(
      GLB_SPRITE_TOOL,
      {
        glbBase64: warriorB64,
        clipName: 'walk_cycle',
        keyCount: 4,
        cellSize: 96,
        cartridgeId: 'sobel_ascii',
        weaponId: 'katana',
        socketJointName: 'RightHand',
        smearOnStrike: true,
        clothKind: 'cape',
      },
      { exportRoot: EXPORT_ROOT, containRoot: CONTAIN_ROOT },
    );
    expect(res.isError).toBeFalsy();
    const s = res.structured as Record<string, unknown>;
    expect(s).toMatchObject({
      kind: 'glb_sprite',
      ok: true,
      sourceKind: 'base64',
      width: 384,
      height: 768,
      cols: 4,
      rows: 8,
      cellSize: 96,
      keyCount: 4,
      cartridgeId: 'sobel_ascii',
      weaponId: 'katana',
      clothKind: 'cape',
      boxesCount: 32,
      verified: true,
      ai_generated_pixels: 0,
    });
    expect(verifyProvenanceReceipt(s.receipt as SakugraProvenanceReceipt)).toEqual([]);
  });

  it('loads glbRelPath inside containRoot, writes files on writeFiles: true, and rejects traversal/invalid slugs', async () => {
    const okRes = await runGlbSpriteMcpTool(
      GLB_SPRITE_TOOL,
      {
        glbRelPath: 'assets/warrior.glb',
        keyCount: 4,
        cellSize: 64,
        weaponId: 'greatsword',
        clothKind: 'scarf',
        writeFiles: true,
        slug: 'warrior-kit',
      },
      { exportRoot: EXPORT_ROOT, containRoot: CONTAIN_ROOT },
    );
    expect(okRes.isError).toBeFalsy();
    const s = okRes.structured as {
      dir: string;
      files: Record<string, string>;
      receipt: SakugraProvenanceReceipt;
      diffuseSha256: string;
    };
    expect(s.dir).toBe('_glb_sprites/warrior-kit');
    for (const rel of Object.values(s.files)) {
      expect(existsSync(join(EXPORT_ROOT, rel)), rel).toBe(true);
    }
    const diskFiles: Record<string, Uint8Array> = {};
    for (const asset of s.receipt.assets) {
      diskFiles[asset.path] = new Uint8Array(readFileSync(join(EXPORT_ROOT, '_glb_sprites/warrior-kit', asset.path)));
    }
    expect(verifyProvenanceReceipt(s.receipt, diskFiles)).toEqual([]);
    expect(readFileSync(join(EXPORT_ROOT, s.files.tres), 'utf8')).toContain('SpriteFrames');

    // Traversal, null-byte, bad extension, ambiguous source, invalid slug, unknown tool
    for (const bad of [
      { glbRelPath: '../outside.glb' },
      { glbRelPath: 'assets/bad\0.glb' },
      { glbRelPath: '/etc/passwd.glb' },
      { glbRelPath: 'assets/warrior.txt' },
      { glbRelPath: 'assets/warrior.glb', glbBase64: 'AAAA' },
      { writeFiles: true, slug: 'Bad/Slug' },
    ]) {
      const r = await runGlbSpriteMcpTool(GLB_SPRITE_TOOL, bad, { exportRoot: EXPORT_ROOT, containRoot: CONTAIN_ROOT });
      expect(r.isError).toBe(true);
    }
    const unknown = await runGlbSpriteMcpTool('sakugra_nope', {}, { exportRoot: EXPORT_ROOT });
    expect(unknown.isError).toBe(true);
  });
});

describe('GpuStageViewport & GlbRigPanel programmatic UI', () => {
  it('mounts GpuStageViewport, switches resolution/cartridge/pass/torch, verifies SHA-256, and exports 60fps MP4', async () => {
    const restoreDom = installMinimalDom();
    try {
      const host = makeFakeEl('div');
      const vp = mountGpuStageViewport(host as unknown as HTMLElement);
      expect(vp.width).toBe(640);
      expect(vp.height).toBe(360);
      expect(vp.engine.backend).toBe('cpu_fallback');
      expect(host.querySelector('[data-gpu-stage-canvas]')).not.toBeNull();
      expect(host.querySelector('[data-gpu-fps]')?.textContent).toContain('cpu_fallback');

      const v1 = vp.verifySha256();
      expect(v1.verified).toBe(true);
      expect(v1.stats.ai_generated_pixels).toBe(0);
      expect(v1.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(host.querySelector('[data-gpu-receipt]')?.textContent).toContain('0 AI Pixels');
      expect(host.querySelector('[data-gpu-receipt]')?.textContent).toContain('Verified');

      vp.setCartridge('sobel_ascii');
      vp.setPassMode('xray_translucent');
      vp.setTorchUV([0.2, 0.8]);
      const v2 = vp.verifySha256();
      expect(v2.verified).toBe(true);
      expect(v2.stats.sha256).not.toBe(v1.stats.sha256);

      vp.setResolution(1280, 720);
      expect(vp.canvas.width).toBe(1280);
      expect(vp.canvas.height).toBe(720);

      expect(vp.togglePlay()).toBe(true);
      expect(vp.playing).toBe(true);
      expect(vp.togglePlay()).toBe(false);

      vp.setResolution(640, 360);
      const mp4 = await vp.exportMp4(3);
      expect(mp4.encoderUsed).toBe('pure_ts_avc1_ipcm');
      expect(Buffer.from(mp4.mp4Bytes.subarray(4, 8)).toString('latin1')).toBe('ftyp');
      expect(sha256Hex(mp4.mp4Bytes)).toBe(mp4.mp4Sha256);
      expect(mp4.provenance.ai_generated_pixels).toBe(0);

      vp.dispose();
    } finally {
      restoreDom();
    }
  });

  it('mounts GlbRigPanel, loads demo warrior + .glb bytes, auto-detects socket joint, and bakes 8-dir sheet + exports', () => {
    const restoreDom = installMinimalDom();
    try {
      const host = makeFakeEl('div');
      const panel = mountGlbRigPanel(host as unknown as HTMLElement);
      expect(host.querySelector('[data-glb-sheet-canvas]')).not.toBeNull();

      const rig = panel.loadDemoWarrior();
      expect(rig.clips.map((c) => c.name)).toEqual(['slash_combo', 'walk_cycle']);
      expect(panel.socketJointName).toBe('RightHand');

      panel.setClipName('slash_combo');
      panel.setKeyCount(4);
      panel.setCellSize(64);
      panel.setCartridge('dore_engraving');
      panel.setWeapon('katana');
      panel.setSmearOnStrike(true);
      panel.setClothKind('scarf');

      const baked = panel.bake();
      expect(baked.width).toBe(256);
      expect(baked.height).toBe(512);
      expect(baked.boxes).toHaveLength(32);
      expect(baked.ai_generated_pixels).toBe(0);
      expect(baked.boxes.some((b) => b.hurtbox !== null && b.weaponHitbox !== null)).toBe(true);

      expect(panel.exports).not.toBeNull();
      expect(decodePng(panel.exports!.diffusePng)).toMatchObject({ width: 256, height: 512 });
      expect(decodePng(panel.exports!.normalPng)).toMatchObject({ width: 256, height: 512 });
      expect(JSON.parse(panel.exports!.boxesJson).boxes).toHaveLength(32);
      expect(panel.exports!.godotTres).toContain('SpriteFrames');
      expect(host.querySelector('[data-glb-receipt]')?.textContent).toContain('0 AI Pixels');
      expect(host.querySelector('[data-glb-receipt]')?.textContent).toContain('SHA-256');

      panel.setOverlayBoxes(false);
      panel.loadGlbBytes(buildSyntheticSkinnedGlbWarrior(), 'custom.glb');
      expect(panel.sourceLabel).toBe('custom.glb');
      panel.dispose();
    } finally {
      restoreDom();
    }
  });

  it('enforces size caps, LF line endings, zero legacy brand copy, and zero #FFE845 yellow', () => {
    const caps: [string, number][] = [
      ['ui/gpuStage.ts', 20_000],
      ['ui/glbRigPanel.ts', 21_500],
      ['glbSpriteMcp.ts', 16_000],
    ];
    for (const [rel, maxBytes] of caps) {
      const full = join(SRC_DIR, rel);
      const buf = readFileSync(full);
      expect(statSync(full).size, rel).toBeLessThan(maxBytes);
      expect(buf.includes(13), `${rel} must use LF`).toBe(false);
      const txt = buf.toString('utf8');
      // Internal `@sakugra/*` imports and `SakugraToolDef` type import are allowed for workspace resolution.
      const scrubbed = txt.replace(/@sakugra\/[a-z-]+/g, '').replace(/\bSakugraToolDef\b/g, '');
      expect(scrubbed, `${rel} legacy name`).not.toMatch(/sakugra/i);
      expect(txt, `${rel} forbidden yellow`).not.toMatch(/#ffe845/i);
    }
  });
});
