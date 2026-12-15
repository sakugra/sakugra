/**
 * W2: 4-pass Exploded Proof Pack, artist draw-order reveal + spring-zoom track, and the read-only
 * 3-angle Blender clay silhouette helper.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng, sha256Hex, verifyProvenanceReceipt, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import type { CartridgeGbuffer } from '@sakugra/pixel-renderer';
import { REPO_ROOT } from '../src/server/proc.ts';
import {
  PROOF_CARD_FILE,
  PROOF_PASS_FILES,
  PROOF_PASS_LABELS,
  PROOF_RECEIPT_FILE,
  PROOF_RECIPE_FILE,
  buildExplodedProofPack,
  writeExplodedProofPack,
} from '../src/xrayShowcase/explodedProofPack.ts';
import {
  DRAW_ORDER_LAYERS,
  SETTLE_HOLD_FRAMES,
  drawingTimelapseFrames,
  evaluateDrawOrderReveal,
  solveSpringZoomTrack,
  sortStrokesByDrawOrder,
  type DrawStroke,
} from '../src/director/drawOrderReveal.ts';

const TMP_ROOT = join(REPO_ROOT, '.tools', 'tmp');
const BRIDGE = join(REPO_ROOT, 'tools', 'blender-sakugra-bridge', 'sakugra_blender_bridge.py');
const CART = 'dore_engraving';

/** A lit 48x48 sphere: base tone, camera-space normals, a cast-shadow band and two parts. */
function sphereGbuffer(n = 48): CartridgeGbuffer {
  const diffuseRgba = new Uint8Array(n * n * 4), normalRgba = new Uint8Array(n * n * 4);
  const shadowMask = new Uint8Array(n * n).fill(255), partIds = new Uint8Array(n * n);
  const r = n * 0.42;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const k = y * n + x, o = k * 4;
      const dx = (x + 0.5 - n / 2) / r, dy = (n / 2 - y - 0.5) / r, d2 = dx * dx + dy * dy;
      if (d2 > 1) continue;
      const dz = Math.sqrt(1 - d2);
      diffuseRgba.set([196, 120, 92, 255], o);
      normalRgba.set([Math.round((dx + 1) * 127.5), Math.round((dy + 1) * 127.5), Math.round((dz + 1) * 127.5), 255], o);
      if (dx > 0.2 && dy < -0.1) shadowMask[k] = 0;
      partIds[k] = dy > 0.4 ? 4 : 1;
    }
  }
  return { width: n, height: n, diffuseRgba, normalRgba, shadowMask, partIds };
}

const safeEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PYTHONHOME: '/usr', PATH: `/usr/bin:/bin${process.env.PATH ? `:${process.env.PATH}` : ''}` });
const textOf = (b: Uint8Array): string => new TextDecoder().decode(b);

describe('4-pass Exploded Proof Pack', () => {
  const g = sphereGbuffer();

  it('emits 4 passes, a clean 2x2 proof card, a recipe and a verified Zero-AI receipt, byte-identically', () => {
    const a = buildExplodedProofPack({ gbuffer: g, cartridgeId: CART, recipe: { tool: 'sakugra_preview_cartridge', args: { cartridgeId: CART } } });
    const b = buildExplodedProofPack({ gbuffer: g, cartridgeId: CART, recipe: { tool: 'sakugra_preview_cartridge', args: { cartridgeId: CART } } });
    expect(Object.keys(a.files).sort()).toEqual([...PROOF_PASS_FILES, PROOF_RECIPE_FILE, PROOF_CARD_FILE, PROOF_RECEIPT_FILE].sort());
    for (const k of Object.keys(a.files)) expect(sha256Hex(a.files[k])).toBe(sha256Hex(b.files[k]));
    expect(a.detail).toBe(55);
    expect(a.upscaled2x).toBe(false);
    for (const f of PROOF_PASS_FILES) {
      const img = decodePng(a.files[f]);
      expect([img.width, img.height]).toEqual([48, 48]);
    }
    // Progressive: every pass differs from the one before it.
    for (let i = 1; i < 4; i++) expect(sha256Hex(a.files[PROOF_PASS_FILES[i]])).not.toBe(sha256Hex(a.files[PROOF_PASS_FILES[i - 1]]));

    expect(PROOF_PASS_LABELS[0]).toBe('Base Tone');
    const receipt = JSON.parse(textOf(a.files[PROOF_RECEIPT_FILE])) as SakugraProvenanceReceipt;
    expect(receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(receipt.assets.map((x) => x.path)).not.toContain(PROOF_RECEIPT_FILE);
    expect(verifyProvenanceReceipt(receipt, a.files)).toEqual([]);
    const recipe = JSON.parse(textOf(a.files[PROOF_RECIPE_FILE])) as Record<string, unknown>;
    expect(recipe).toMatchObject({ ai_generated_pixels: 0, mcp_recipe: { tool: 'sakugra_preview_cartridge' }, passes: [...PROOF_PASS_FILES] });
    for (const t of [JSON.stringify(PROOF_PASS_LABELS), textOf(a.files[PROOF_RECIPE_FILE]), textOf(a.files[PROOF_RECEIPT_FILE])]) {
      expect(t).not.toMatch(/diffuse/i);
      expect(t).not.toMatch(/sakugra/i);
    }

    const card = decodePng(a.files[PROOF_CARD_FILE]);
    const at = (x: number, y: number): number[] => Array.from(card.rgba.subarray((y * card.width + x) * 4, (y * card.width + x) * 4 + 3));
    expect(at(0, 0)).toEqual([0xf7, 0xf3, 0xea]);
    expect(at(card.width - 1, card.height - 1)).toEqual([0xf7, 0xf3, 0xea]);
    let ink = 0, banned = 0;
    for (let i = 0; i < card.rgba.length; i += 4) {
      const [r, gg, bb] = [card.rgba[i], card.rgba[i + 1], card.rgba[i + 2]];
      if (r === 0x14 && gg === 0x13 && bb === 0x11) ink++;
      if (r === 0xff && gg === 0xe8 && bb === 0x45) banned++;
    }
    expect(ink).toBeGreaterThan(500);
    expect(banned).toBe(0);
  });

  it('detail >= 70 grades and 2x ink-upscales pass 04; cloth keypose only changes pass 03', () => {
    const base = buildExplodedProofPack({ gbuffer: g, cartridgeId: CART, detail: 55 });
    const fine = buildExplodedProofPack({ gbuffer: g, cartridgeId: CART, detail: 85 });
    expect(fine.upscaled2x).toBe(true);
    expect([fine.passes[3].image.width, fine.passes[3].image.height]).toEqual([96, 96]);
    expect(fine.receipt.kernels).toContain('applyDetailToCartridgePlate:upscaleInkEdgeTangent2x');
    expect(verifyProvenanceReceipt(fine.receipt, fine.files)).toEqual([]);

    const cloth = new Uint8Array(48 * 48 * 4);
    for (let y = 30; y < 40; y++) for (let x = 8; x < 40; x++) cloth.set([0x2f, 0x5c, 0xe0, 200], (y * 48 + x) * 4);
    const draped = buildExplodedProofPack({ gbuffer: g, cartridgeId: CART, clothKeyposeRgba: cloth });
    const h = (p: typeof base, f: string): string => sha256Hex(p.files[f]);
    expect(h(draped, PROOF_PASS_FILES[0])).toBe(h(base, PROOF_PASS_FILES[0]));
    expect(h(draped, PROOF_PASS_FILES[1])).toBe(h(base, PROOF_PASS_FILES[1]));
    expect(h(draped, PROOF_PASS_FILES[2])).not.toBe(h(base, PROOF_PASS_FILES[2]));
    expect(h(draped, PROOF_PASS_FILES[3])).toBe(h(base, PROOF_PASS_FILES[3]));
    expect(() => buildExplodedProofPack({ gbuffer: g, cartridgeId: CART, clothKeyposeRgba: new Uint8Array(4) })).toThrow(/clothKeyposeRgba/);
  });

  it('writeExplodedProofPack writes every file to outDir', () => {
    const outDir = join(TMP_ROOT, `w2_proof_pack_${process.pid}`);
    try {
      const r = writeExplodedProofPack({ gbuffer: g, cartridgeId: CART, detail: 72, outDir, title: 'Sakugra // Sphere Proof' });
      expect(r.paths).toHaveLength(7);
      for (const p of r.paths) expect(existsSync(p)).toBe(true);
      const receipt = JSON.parse(readFileSync(join(outDir, PROOF_RECEIPT_FILE), 'utf8')) as SakugraProvenanceReceipt;
      const disk = Object.fromEntries(receipt.assets.map((x) => [x.path, new Uint8Array(readFileSync(join(outDir, x.path)))]));
      expect(verifyProvenanceReceipt(receipt, disk)).toEqual([]);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('artist draw-order reveal', () => {
  const strokes: DrawStroke[] = [
    { id: 'hilite', layer: 'accent', points: [[10, 10], [12, 10]] },
    { id: 'keyline', layer: 'ink', points: [[0, 40], [40, 40]] },
    { id: 'cape', layer: 'cloth', points: [[5, 20], [5, 50], [25, 50]] },
    { id: 'torso', layer: 'mass', points: [[10, 15], [30, 15], [30, 45]] },
    { id: 'head', layer: 'mass', points: [[15, 2], [25, 2]] },
    { id: 'axis', layer: 'guides', points: [[20, 0], [20, 60]] },
  ];

  it('sorts guides -> mass -> cloth -> ink -> accent, top-down inside a layer', () => {
    const order = sortStrokesByDrawOrder(strokes);
    expect(order.map((s) => s.id)).toEqual(['axis', 'head', 'torso', 'cape', 'keyline', 'hilite']);
    expect(DRAW_ORDER_LAYERS).toEqual(['guides', 'mass', 'cloth', 'ink', 'accent']);
    expect(() => sortStrokesByDrawOrder([{ id: 'x', layer: 'paint' as never, points: [] }])).toThrow(/unknown layer/);
  });

  it('reveals strokes progressively with at most one partial stroke, ending complete', () => {
    expect(evaluateDrawOrderReveal(strokes, 0)).toEqual([]);
    const full = evaluateDrawOrderReveal(strokes, 1);
    expect(full.map((s) => s.progress)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(full[3].points).toEqual(strokes[2].points);
    const frames = drawingTimelapseFrames(strokes, 24);
    expect(frames).toHaveLength(24);
    let prev = -1;
    for (const f of frames) {
      const drawn = f.reduce((a, s) => a + s.progress, 0);
      expect(drawn).toBeGreaterThanOrEqual(prev);
      prev = drawn;
      expect(f.slice(0, -1).every((s) => s.progress === 1)).toBe(true);
    }
    const mid = evaluateDrawOrderReveal(strokes, 0.3);
    const last = mid[mid.length - 1];
    expect(last.progress).toBeLessThan(1);
    expect(last.points.length).toBeGreaterThanOrEqual(2);
    expect(frames[23]).toEqual(full);
  });
});

describe('spring-zoom focus track', () => {
  const focuses = [
    { frame: 0, x: 100, y: 100, zoom: 1 },
    { frame: 2, x: 300, y: 180, zoom: 2 },
    { frame: 60, x: 120, y: 60, zoom: 1.25 },
  ];

  it('critically damps to each focus, holds 4 frames after every arrival, and stays pixel-free metadata', () => {
    const t = solveSpringZoomTrack(focuses, { fps: 30, frames: 120, start: { x: 0, y: 0, zoom: 1 } });
    expect(t.keys).toHaveLength(120);
    expect(t.settleHoldFrames).toBe(SETTLE_HOLD_FRAMES);
    expect(t.arrivals.every((a) => a >= 0)).toBe(true);
    expect(t.arrivals[0]).toBeLessThan(t.arrivals[1]);
    for (let i = 0; i < focuses.length; i++) {
      const a = t.arrivals[i];
      for (let f = a; f <= Math.min(a + SETTLE_HOLD_FRAMES, 119); f++) {
        expect(t.keys[f].cursor).toEqual([focuses[i].x, focuses[i].y]);
        expect(t.keys[f].zoom).toBe(focuses[i].zoom);
        if (f > a) expect(t.keys[f].holding).toBe(true);
      }
      // The next focus asked early (frame 2) but cannot move the camera until the hold has run out.
      if (i + 1 < focuses.length) {
        const firstMove = t.keys.findIndex((k) => k.focusIndex === i + 1);
        expect(firstMove).toBeGreaterThanOrEqual(Math.max(focuses[i + 1].frame, a + SETTLE_HOLD_FRAMES + 1));
      }
    }
    // Critically damped: no overshoot on the 1 -> 2 zoom pull.
    const pull = t.keys.filter((k) => k.focusIndex === 1);
    let z = 1;
    for (const k of pull) {
      expect(k.zoom).toBeGreaterThanOrEqual(z - 1e-12);
      expect(k.zoom).toBeLessThanOrEqual(2);
      z = k.zoom;
    }
    expect(Object.keys(t.keys[0]).sort()).toEqual(['cursor', 'focusIndex', 'frame', 'holding', 'zoom']);
    expect(JSON.stringify(solveSpringZoomTrack(focuses, { fps: 30, frames: 120, start: { x: 0, y: 0, zoom: 1 } }))).toBe(JSON.stringify(t));
  });
});

describe('Blender 3-angle clay snapshot (read-only, allowlisted)', () => {
  const src = readFileSync(BRIDGE, 'utf8');

  it('pins the angle allowlist and carries no exec/eval/subprocess surface', () => {
    expect(src).toContain('ALLOWED_CLAY_ANGLES = ("front", "three_quarter", "profile")');
    expect(src).toContain('CLAY_ANGLE_AZIMUTH_DEG = {"front": 0.0, "three_quarter": 35.0, "profile": 90.0}');
    expect(src).toContain('def capture_clay_turntable_3angle(');
    expect(src).not.toMatch(/\b(exec|eval|compile)\s*\(/);
    expect(src).not.toMatch(/\bsubprocess\b|os\.system|__import__/);
    expect(src).not.toMatch(/material_override|\.materials\.(clear|pop)/);
    const py = spawnSync('python3', ['-I', '-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', BRIDGE], { env: safeEnv(), encoding: 'utf8' });
    if (py.error === undefined) expect(py.status, py.stderr).toBe(0);
  });

  const HAS_BLENDER = (() => {
    const probe = spawnSync('blender', ['--version'], { env: safeEnv(), encoding: 'utf8', timeout: 10_000 });
    return probe.status === 0 && /Blender\s+5\./i.test(probe.stdout ?? '');
  })();

  it.skipIf(!HAS_BLENDER)('headless demo rig yields 3 deterministic clay silhouettes at 0 / 35 / 90 deg', async () => {
    const outDir = join(TMP_ROOT, `w2_clay_${process.pid}`);
    mkdirSync(outDir, { recursive: true });
    try {
      const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((done, fail) => {
        const child = spawn('blender', ['-b', '--factory-startup', '--python', BRIDGE, '--', '--demo-rig', '--clay-snapshot', outDir, '--clay-resolution', '128'], { env: safeEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
        const out: Buffer[] = [], err: Buffer[] = [];
        child.stdout.on('data', (c: Buffer) => out.push(c));
        child.stderr.on('data', (c: Buffer) => err.push(c));
        child.on('error', fail);
        child.on('close', (status) => done({ status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
      });
      expect(run.status, run.stderr).toBe(0);
      const line = run.stdout.split('\n').find((l) => l.startsWith('SAKUGRA_CLAY_RESULT: '));
      expect(line, run.stdout).toBeDefined();
      const res = JSON.parse(line!.slice('SAKUGRA_CLAY_RESULT: '.length)) as { read_only: boolean; ai_generated_pixels: number; shots: { angle: string; azimuth_deg: number; coverage: number; bbox_px: number[]; mask_sha256: string; png_path: string }[] };
      expect(res).toMatchObject({ read_only: true, ai_generated_pixels: 0 });
      expect(res.shots.map((s) => [s.angle, s.azimuth_deg])).toEqual([['front', 0], ['three_quarter', 35], ['profile', 90]]);
      for (const s of res.shots) {
        expect(s.coverage).toBeGreaterThan(0.02);
        const png = decodePng(new Uint8Array(readFileSync(s.png_path)));
        expect([png.width, png.height]).toEqual([128, 128]);
      }
      const span = (s: { bbox_px: number[] }): number => s.bbox_px[2] - s.bbox_px[0];
      expect(span(res.shots[0])).toBeGreaterThan(span(res.shots[2]) * 2); // arms read wide from the front, slim in profile
      expect(new Set(res.shots.map((s) => s.mask_sha256)).size).toBe(3);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 60_000);
});
