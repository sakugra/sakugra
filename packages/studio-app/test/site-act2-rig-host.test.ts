/**
 * sakugra.com Act II: `cli.ts bake-site-act2` (a real Node process) bakes multi-hundred-triangle meshes into a < 25 KB,
 * byte-deterministic, zero-AI `globalThis.SAKUGRA_ACT2_RIG` script, and `site/act2RigHost.js` draws it onto a recording
 * 2D context across t / yaw / Detail states with only the Copperplate palette and finite coordinates.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { buildSyntheticSkinnedGlbWarrior } from '@sakugra/rig-core';
import { STUDIO_CLI, runProc } from '../src/server/proc.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(PKG, 'out', `test-site-act2-${process.pid}`);
const HOST = join(PKG, 'site', 'act2RigHost.js');
const PALETTE = ['#F7F3EA', '#141311', '#1E3F73', '#D6361F'];
const cli = (...args: string[]): ReturnType<typeof runProc> => runProc(process.execPath, [STUDIO_CLI, ...args], { timeoutMs: 120000 });
const G = globalThis as Record<string, unknown>;

/** Closed torus OBJ, rows x cols quads = 2 * rows * cols triangles. */
function torusObj(rows: number, cols: number): string {
  const v: string[] = [], f: string[] = [];
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const u = (j / cols) * 2 * Math.PI, w = (i / rows) * 2 * Math.PI, r = 1 + 0.35 * Math.cos(w);
    v.push(`v ${(r * Math.cos(u)).toFixed(5)} ${(0.35 * Math.sin(w)).toFixed(5)} ${(r * Math.sin(u)).toFixed(5)}`);
  }
  const id = (i: number, j: number): number => (i % rows) * cols + (j % cols) + 1;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) f.push(`f ${id(i, j)} ${id(i, j + 1)} ${id(i + 1, j + 1)}`, `f ${id(i, j)} ${id(i + 1, j + 1)} ${id(i + 1, j)}`);
  return `${v.join('\n')}\n${f.join('\n')}\n`;
}

/** A 2D context that records calls, styles and text, and throws on any non-finite number. */
function recordingCtx() {
  const calls: Record<string, number> = {}, styles = new Set<string>(), texts: string[] = [];
  const finite = (k: string, v: unknown): void => { if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} got ${v}`); };
  const target: Record<string, unknown> = { measureText: (s: string) => ({ width: s.length * 6 }), fillText: (s: string) => void texts.push(s) };
  const ctx = new Proxy(target, {
    get: (t, k: string) => (k in t ? t[k] : (t[k] = (...a: unknown[]) => { calls[k] = (calls[k] ?? 0) + 1; a.forEach((v) => finite(k, v)); })),
    set: (t, k: string, v) => { if (k === 'fillStyle' || k === 'strokeStyle') styles.add(String(v)); finite(k, v); t[k] = v; return true; },
  });
  return { ctx, calls, styles, texts };
}

type Draw = (ctx: unknown, w: number, h: number, t: number, phase?: number, opts?: { yaw?: number; detail?: number }) => boolean;

mkdirSync(OUT, { recursive: true });
afterAll(() => {
  rmSync(OUT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  delete G.SAKUGRA_ACT2_RIG; delete G.sakugraDrawAct2Rig;
});

describe('cli bake-site-act2 + act2RigHost.js', () => {
  const objPath = join(OUT, 'act2_torus.obj');
  writeFileSync(objPath, torusObj(12, 24)); // 576 triangles

  it('bakes a 576-triangle mesh into a < 25,600 B zero-AI script, byte-identical across runs', async () => {
    const [a, b] = await Promise.all([
      cli('bake-site-act2', objPath, '--out', join(OUT, 'a.js'), '--name', 'Act II Torus'),
      cli('bake-site-act2', objPath, '--out', join(OUT, 'b.js'), '--name', 'Act II Torus'),
    ]);
    expect(a.code, a.stderr).toBe(0);
    expect(b.code, b.stderr).toBe(0);
    const res = JSON.parse(a.stdout) as { bytes: number; sha256: string; triangles: number; ai_generated_pixels: number };
    const script = readFileSync(join(OUT, 'a.js'));
    expect(script.equals(readFileSync(join(OUT, 'b.js')))).toBe(true);
    expect(res.triangles).toBe(576);
    expect(res.bytes).toBe(script.byteLength);
    expect(res.bytes).toBeLessThan(25_600);
    expect(res.sha256).toBe(sha256Hex(script));
    expect(res.ai_generated_pixels).toBe(0);
    const text = script.toString('utf8');
    expect(text.startsWith('globalThis.SAKUGRA_ACT2_RIG = ')).toBe(true);
    expect(text).not.toMatch(/\bexport\b|\bimport\b/);

    new Function(text)();
    const rig = G.SAKUGRA_ACT2_RIG as { meta: Record<string, unknown>; decode: () => { indices: Uint32Array }; ai_generated_pixels: number; moduleSha256: string };
    expect(rig.ai_generated_pixels).toBe(0);
    expect(rig.meta.ai_generated_pixels).toBe(0);
    expect(rig.meta.name).toBe('Act II Torus');
    expect(rig.meta.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rig.moduleSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rig.decode().indices.length).toBe(576 * 3);
  });

  it('draws the baked rig across t / yaw / Detail states with only the Copperplate palette', () => {
    const host = readFileSync(HOST, 'utf8');
    expect(Buffer.byteLength(host)).toBeLessThan(4500);
    expect(host).not.toMatch(/\bimport\b|\brequire\(/);
    expect(host.toUpperCase()).not.toContain('FFE845');
    new Function(host)();
    const draw = G.sakugraDrawAct2Rig as Draw;
    expect(typeof draw).toBe('function');

    const strokesAt = (detail: number): number => {
      for (let i = 0; i < 40; i++) draw(recordingCtx().ctx, 640, 400, 0.4, 1, { yaw: 0, detail }); // let the eased Detail settle
      const r = recordingCtx();
      draw(r.ctx, 640, 400, 0.4, 1, { yaw: 0, detail });
      return r.calls.stroke;
    };
    expect(strokesAt(100)).toBeGreaterThan(strokesAt(0) * 1.5);

    for (const t of [0, 0.25, 0.5, 1]) for (const yaw of [0, 1.2, -2.5]) for (const detail of [0, 50, 100]) {
      const r = recordingCtx();
      expect(draw(r.ctx, 720, 480, t, 2, { yaw, detail })).toBe(true);
      expect(r.calls.fill).toBeGreaterThan(100);
      for (const s of r.styles) expect(PALETTE).toContain(s);
      expect(r.texts[0]).toMatch(/^RIG · 576 TRIS · \d+\.\d KB · 0 AI PIXELS$/);
      expect(r.texts[1]).toMatch(/^DETAIL \d+$/);
      expect(r.texts[2]).toMatch(/^VERLET DRAPERY/);
    }
  });

  it('bakes a skinned .glb with its bone list, and fails non-zero past the size limit or without a mesh', async () => {
    const glbPath = join(OUT, 'warrior.glb');
    writeFileSync(glbPath, buildSyntheticSkinnedGlbWarrior());
    const big = join(OUT, 'big_torus.obj');
    writeFileSync(big, torusObj(60, 80)); // 9,600 triangles
    const [ok, tooBig, none] = await Promise.all([
      cli('bake-site-act2', glbPath, '--out', join(OUT, 'warrior.js')),
      cli('bake-site-act2', big, '--out', join(OUT, 'big.js')),
      cli('bake-site-act2'),
    ]);
    expect(ok.code, ok.stderr).toBe(0);
    new Function(readFileSync(join(OUT, 'warrior.js'), 'utf8'))();
    expect(((G.SAKUGRA_ACT2_RIG as { meta: { bones: string[] } }).meta.bones).length).toBeGreaterThan(0);
    expect(tooBig.code).toBe(1);
    expect(tooBig.stderr).toMatch(/bake-site-act2 failed: .*limit/);
    expect(existsSync(join(OUT, 'big.js'))).toBe(false);
    expect(none.code).toBe(2);
  });
});
