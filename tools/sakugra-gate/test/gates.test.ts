/**
 * Each gate must pass the real Phase 0.5 tracer export and must catch an injected
 * violation of exactly the thing it guards. Gate 1 drives the real, unmodified
 * artkit/stripcheck.py; gate 2 spawns real Node processes; gate 8's parser is driven
 * with captured-style output (the real Godot run is covered by the CLI on the tracer).
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GateReport, decodePng, encodePng, sha256Hex, validate, type GateResult } from '@sakugra/contracts';
import { runTracer, type ExportBundle } from '@sakugra/studio-app';
import {
  CALIB_CHECKS,
  REPO_ROOT,
  cellPixels,
  findExports,
  findHarnessDev,
  godotPath,
  gate1Stripcheck,
  gate2Determinism,
  gate3OrphansClearance,
  gate4LimbWidthSeams,
  gate5Motion,
  gate6LoopFixedPoint,
  gate7Normals,
  gate8Godot,
  loadExport,
  nodeHashRun,
  paletteFilePath,
  parseStripcheck,
  runGates,
  runGodot,
  runStripcheck,
  type ExportData,
  type GodotRun,
} from '../src/index.ts';
import { hasLocalBrowser, resolvePythonPath } from '@sakugra/contracts/node-host';
import { browserHashRun, closeBrowser } from '../src/browser.ts';

let bundle: ExportBundle;
let base: ExportData;

function dataFrom(b: ExportBundle): ExportData {
  const m = b.manifest;
  return {
    manifest: structuredClone(m),
    telemetry: structuredClone(b.telemetry),
    diffuse: decodePng(b.files[m.files.diffuse.path]),
    normal: m.files.normal ? decodePng(b.files[m.files.normal.path]) : null,
    emission: m.files.emission ? decodePng(b.files[m.files.emission.path]) : null,
    fileHashes: { ...b.hashes },
  };
}
const fresh = (): ExportData => dataFrom(bundle);
const W = 96;
const H = 96;
/** Byte offset of texel (x, y) of cell (row, col) in a sheet. */
const at = (d: ExportData, row: number, col: number, x: number, y: number): number => ((row * H + y) * d.diffuse.width + col * W + x) * 4;
function put(rgba: Uint8Array, o: number, r: number, g: number, b: number, a = 255): void {
  rgba[o] = r;
  rgba[o + 1] = g;
  rgba[o + 2] = b;
  rgba[o + 3] = a;
}
/** An interior body texel: opaque with 8 opaque, same-part-looking neighbours (deep inside the torso). */
function interiorTexel(d: ExportData, row: number, col: number): [number, number] {
  for (let y = 4; y < H - 4; y++) {
    for (let x = 4; x < W - 4; x++) {
      let all = true;
      for (let dy = -3; dy <= 3 && all; dy++) for (let dx = -3; dx <= 3 && all; dx++) all = d.diffuse.rgba[at(d, row, col, x + dx, y + dy) + 3] === 255;
      if (all) return [x, y];
    }
  }
  throw new Error('no interior texel');
}
const expectPass = (g: GateResult): void => expect(g, JSON.stringify(g.failures)).toMatchObject({ status: 'pass', failures: [] });
const expectFail = (g: GateResult, re: RegExp): void => {
  expect(g.status).toBe('fail');
  expect(g.failures.join('\n')).toMatch(re);
};
const stripcheckAvailable = (): boolean => {
  const h = findHarnessDev();
  return !!h && !!resolvePythonPath(h);
};

beforeAll(() => {
  bundle = runTracer();
  base = dataFrom(bundle);
});

describe('gate 1: row-sliced stripcheck.py', () => {
  const paletteSha = (): string => base.manifest.palette_sha256;

  it('parses stripcheck output in order', () => {
    const sent = [{ sheet: 'diffuse', row: 0 }, { sheet: 'diffuse', row: 1 }];
    const lines = parseStripcheck('PASS C:\\x\\diffuse_0.png\r\nFAIL C:\\x\\diffuse_1.png: 3 pixels off the palette: #ff00ff x3\n', sent);
    expect(lines).toEqual([{ sheet: 'diffuse', row: 0, pass: true, detail: '' }, { sheet: 'diffuse', row: 1, pass: false, detail: '3 pixels off the palette: #ff00ff x3' }]);
  });

  it('fails when stripcheck could not run, when a strip is missing, or when the palette file drifted', () => {
    expectFail(gate1Stripcheck(base, { error: 'python not found' }, paletteSha()), /did not run/);
    expectFail(gate1Stripcheck(base, [], paletteSha()), /reported 0 strips, expected 16/);
    const ok = Array.from({ length: 16 }, (_, i) => ({ sheet: i < 8 ? 'diffuse' : 'emission', row: i % 8, pass: true, detail: '' }));
    expectPass(gate1Stripcheck(base, ok, paletteSha()));
    expectFail(gate1Stripcheck(base, ok, 'f'.repeat(64)), /does not match manifest.palette_sha256/);
    expectFail(gate1Stripcheck(base, ok, null), /is missing/);
  });

  it.runIf(stripcheckAvailable())('the real stripcheck.py passes the tracer and catches off-palette, soft alpha and empty frames', async () => {
    const pal = paletteFilePath('hero');
    expectPass(gate1Stripcheck(base, await runStripcheck(base, pal), paletteSha()));

    const offPalette = fresh();
    const [x, y] = interiorTexel(offPalette, 3, 1);
    put(offPalette.diffuse.rgba, at(offPalette, 3, 1, x, y), 255, 0, 255);
    expectFail(gate1Stripcheck(offPalette, await runStripcheck(offPalette, pal), paletteSha()), /diffuse row 3: 1 pixels off the palette: #ff00ff/);

    const soft = fresh();
    soft.diffuse.rgba[at(soft, 6, 2, x, y) + 3] = 128;
    expectFail(gate1Stripcheck(soft, await runStripcheck(soft, pal), paletteSha()), /diffuse row 6: 1 pixels have soft alpha/);

    const empty = fresh();
    const e = empty.emission!;
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) e.rgba[at(empty, 5, 1, xx, yy) + 3] = 0;
    expectFail(gate1Stripcheck(empty, await runStripcheck(empty, pal), paletteSha()), /emission row 5: frame 2 is empty/);
  });
});

describe('gate 2: cross-runtime SHA-256', () => {
  const runs = (b = bundle.hashes): { label: string; hashes: Record<string, string> }[] => [
    { label: 'node run 1', hashes: { ...b } },
    { label: 'node run 2', hashes: { ...b } },
    { label: 'browser worker', hashes: { ...b } },
  ];

  it('passes when disk, two Node runs and the browser worker agree', () => {
    const g = gate2Determinism(base, runs());
    expectPass(g);
    expect(g.metrics).toMatchObject({ files: 5, runs_compared: 3, node_runs: 2, browser_run: true });
  });

  it('catches a diverging run, a missing file, a failed run and a stale manifest hash', () => {
    const r = runs();
    r[1].hashes['walk.png'] = '0'.repeat(64);
    expectFail(gate2Determinism(base, r), /node run 2: walk.png hashes 000000000000/);
    const b = runs();
    b[2].hashes['walk_n.png'] = '1'.repeat(64);
    expectFail(gate2Determinism(base, b), /browser worker: walk_n.png/);
    const m = runs();
    delete m[0].hashes['walk_e.png'];
    expectFail(gate2Determinism(base, m), /node run 1: file set differs/);
    expectFail(gate2Determinism(base, [runs()[0], { label: 'node run 2', error: 'exit 1' } as never, runs()[2]]), /node run 2: exit 1[\s\S]*needs two Node CLI runs, got 1/);
    const stale = fresh();
    stale.fileHashes['walk.png'] = '2'.repeat(64);
    expectFail(gate2Determinism(stale, runs()), /manifest.files.diffuse hash does not match walk.png on disk/);
  });

  it('reports skip, never pass, when the browser run was not attempted', () => {
    const g = gate2Determinism(base, [runs()[0], runs()[1], { label: 'browser worker', skipped: true }]);
    expect(g.status).toBe('skip');
    expect(g.metrics.skipped).toBe('browser worker not run');
    const r = runs();
    r[0].hashes['manifest.json'] = '3'.repeat(64);
    expect(gate2Determinism(base, [r[0], r[1], { label: 'browser worker', skipped: true }]).status).toBe('fail');
  });

  it('two real, separate Node processes reproduce the in-process bundle hashes', async () => {
    const [a, b] = await Promise.all([nodeHashRun('tracer', 'node run 1'), nodeHashRun('tracer', 'node run 2')]);
    expect(a.hashes).toEqual(bundle.hashes);
    expect(b.hashes).toEqual(bundle.hashes);
    expect((await nodeHashRun('no_such_recipe', 'node run 1')).error).toBeDefined();
  });
});

describe.runIf(hasLocalBrowser())('gate 2 on a real Chromium Web Worker', () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it('the studio page worker reproduces the Node hashes for every file', async () => {
    const run = await browserHashRun('tracer');
    expect(run.error).toBeUndefined();
    expect(run.label).toMatch(/^browser worker \(Chromium [0-9.]+\)$/);
    expect(run.hashes).toEqual(bundle.hashes);
    const [a, b] = await Promise.all([nodeHashRun('tracer', 'node run 1'), nodeHashRun('tracer', 'node run 2')]);
    const g = gate2Determinism(base, [a, b, run]);
    expectPass(g);
    expect(g.metrics).toMatchObject({ runs_compared: 3, node_runs: 2, browser_run: true });
  });

  it('an unknown recipe is an error, not an empty pass', async () => {
    const run = await browserHashRun('no_such_recipe');
    expect(run.hashes).toBeUndefined();
    expect(run.error).toMatch(/unknown recipe/);
  });
});

describe('gate 3: orphans and cell clearance', () => {
  it('passes the tracer', () => expectPass(gate3OrphansClearance(base)));

  it('catches one unflagged 1-texel colour island, and accepts it once flagged', () => {
    const d = fresh();
    const [x, y] = interiorTexel(d, 2, 3);
    put(d.diffuse.rgba, at(d, 2, 3, x, y), 0xfd, 0xdc, 0x5c);
    const g = gate3OrphansClearance(d);
    expectFail(g, new RegExp(`orphan texel at row 2 col 3 \\(${x}, ${y}\\)`));
    expect(g.metrics.orphans).toBe(1);
    d.telemetry.flagged_texels.push([2, 3, x, y]);
    expectPass(gate3OrphansClearance(d));
  });

  it('contract 2.1.0: checks a halo weapon\'s head clearance when the export carries it', () => {
    const d = fresh();
    d.telemetry.halo = { ball_gap_m: 0.2, chain_gap_m: 0.11, required_m: 0.05 };
    const g = gate3OrphansClearance(d);
    expectPass(g);
    expect(g.metrics.halo_ball_gap_m).toBe(0.2);
    d.telemetry.halo = { ball_gap_m: 0.03, chain_gap_m: 0.11, required_m: 0.05 };
    expectFail(gate3OrphansClearance(d), /halo ball passes 0\.030 m from the head \(needs >= 0\.05 m\)/);
    d.telemetry.halo = { ball_gap_m: 0.2, chain_gap_m: -0.01, required_m: 0.05 };
    expectFail(gate3OrphansClearance(d), /halo chain passes -0\.010 m from the head/);
  });

  it('catches an opaque texel in the 1 px border of a cell, on every sheet', () => {
    for (const sheet of ['diffuse', 'normal', 'emission'] as const) {
      for (const [x, y] of [[0, 40], [95, 40], [40, 0], [40, 95]]) {
        const d = fresh();
        const o = at(d, 4, 2, x, y);
        // two texels so the diffuse case is not also an orphan
        put(d[sheet]!.rgba, o, 0, 0, 0);
        put(d[sheet]!.rgba, x === 0 || x === 95 ? o + d.diffuse.width * 4 : o + 4, 0, 0, 0);
        expectFail(gate3OrphansClearance(d), new RegExp(`${sheet} row 4 col 2: 2 opaque texels in the 1 px cell border`));
      }
    }
  });

  it('catches a sheet whose size does not match the manifest', () => {
    const d = fresh();
    d.manifest.columns = 5;
    expectFail(gate3OrphansClearance(d), /diffuse sheet is 384x768, expected 480x768/);
  });
});

describe('gate 4: limb width and trunk seams', () => {
  it('passes the tracer with every span at or above 85% of rest width', () => {
    const g = gate4LimbWidthSeams(base);
    expectPass(g);
    expect(g.metrics.min_width_ratio as number).toBeGreaterThanOrEqual(0.85);
    expect(g.metrics.spans as number).toBeGreaterThan(20);
  });

  it('catches a collapsed elbow ring and occlusion ink inside one group', () => {
    const d = fresh();
    d.telemetry.limb_rings[5].min_width_m = d.telemetry.limb_rings[5].rest_width_m * 0.8;
    expectFail(gate4LimbWidthSeams(d), /80\.0% of rest width/);
    const s = fresh();
    s.telemetry.ink_pairs['1-1'] = 3;
    const g = gate4LimbWidthSeams(s);
    expectFail(g, /3 occlusion-ink texels inside occlusion group 1 \(interior seam\)/);
    expect(g.metrics.interior_seam_texels).toBe(3);
    const none = fresh();
    none.telemetry.limb_rings = [];
    expectFail(gate4LimbWidthSeams(none), /no limb_rings/);
  });
});

describe('gate 5: meaningful 8-direction motion', () => {
  it('passes the tracer in all 32 key pairs', () => {
    const g = gate5Motion(base);
    expectPass(g);
    expect(g.metrics.pairs).toBe(32);
  });

  it('catches a frozen key pair in a single direction', () => {
    const d = fresh();
    const src = cellPixels(d.diffuse, W, H, 3, 0);
    for (let y = 0; y < H; y++) d.diffuse.rgba.set(src.subarray(y * W * 4, (y + 1) * W * 4), at(d, 3, 1, 0, y));
    expectFail(gate5Motion(d), /row 3: keys 0 -> 1 change 0 texels \(needs >= 12\)/);
  });

  it('catches motion that is real but below N_min, and an N_min set too low to mean anything', () => {
    const d = fresh();
    const src = cellPixels(d.diffuse, W, H, 6, 2);
    for (let y = 0; y < H; y++) d.diffuse.rgba.set(src.subarray(y * W * 4, (y + 1) * W * 4), at(d, 6, 3, 0, y));
    const [x, y] = interiorTexel(d, 6, 3);
    for (let i = 0; i < 5; i++) d.diffuse.rgba[at(d, 6, 3, x + (i % 3), y + ((i / 3) | 0)) + 3] = 0;
    expectFail(gate5Motion(d), /row 6: keys 2 -> 3 change 5 texels/);
    const low = fresh();
    low.telemetry.motion_n_min = 1;
    expectFail(gate5Motion(low), /below the gate floor/);
  });
});

describe('gate 6: pixel fixed-point loop', () => {
  it('passes the tracer: frame 0 after +T and +2T equals the sheet in all 8 directions', () => {
    const g = gate6LoopFixedPoint(base);
    expectPass(g);
    expect(g.metrics.rows_matched).toBe(8);
    for (let row = 0; row < 8; row++) expect(base.telemetry.loop!.frame0_after_T_sha256[row]).toBe(sha256Hex(cellPixels(base.diffuse, W, H, row, 0)));
  });

  it('catches a frame 0 that drifted after +T, in one direction', () => {
    const d = fresh();
    d.telemetry.loop!.frame0_after_T_sha256[4] = 'a'.repeat(64);
    expectFail(gate6LoopFixedPoint(d), /row 4: frame 0 after \+T differs from the sheet/);
    const px = fresh();
    const [x, y] = interiorTexel(px, 1, 0);
    px.diffuse.rgba[at(px, 1, 0, x, y)] ^= 1;
    expectFail(gate6LoopFixedPoint(px), /row 1: frame 0 after \+T differs[\s\S]*row 1: frame 0 after \+2T differs/);
  });

  it('catches period-doubling residue, tip flutter above 5% and an unconverged orbit', () => {
    const d = fresh();
    d.telemetry.loop!.frame0_after_2T_sha256[7] = 'b'.repeat(64);
    expectFail(gate6LoopFixedPoint(d), /row 7: frame 0 after \+2T differs from the sheet \(period-doubling residue\)/);
    const r = fresh();
    r.telemetry.loop!.residual_2T_texels = 0.02;
    expectFail(gate6LoopFixedPoint(r), /2T residual 2\.00e-2 texels/);
    const n = fresh();
    n.telemetry.cloth[0].tip_nyquist_ratio = 0.08;
    expectFail(gate6LoopFixedPoint(n), /tip energy above Nyquist is 8\.0%/);
    const o = fresh();
    o.telemetry.cloth[0].residual_texels = 0.3;
    expectFail(gate6LoopFixedPoint(o), /orbit residual 3\.00e-1 texels/);
    const u = fresh();
    u.telemetry.cloth[0].converged = false;
    expectFail(gate6LoopFixedPoint(u), /the cloth solver reports the orbit did not converge/);
    const ok = fresh();
    ok.telemetry.cloth[0].converged = true;
    expectPass(gate6LoopFixedPoint(ok));
    const missing = fresh();
    missing.telemetry.loop = null;
    expectFail(gate6LoopFixedPoint(missing), /no telemetry.loop proof/);
  });

  it('skips clips that do not loop', () => {
    const d = fresh();
    d.manifest.loop = false;
    expect(gate6LoopFixedPoint(d).status).toBe('skip');
  });
});

describe('gate 7: normal map and 16-angle light sweep', () => {
  it('passes the tracer with zero confetti islands', () => {
    const g = gate7Normals(base);
    expectPass(g);
    expect(g.metrics).toMatchObject({ mask_mismatch: 0, non_unit: 0, wrong_hemisphere: 0, confetti_islands: 0, sweep_angles: 16 });
    expect(g.metrics.texels as number).toBeGreaterThan(20000);
  });

  it('catches a mask mismatch, a non-unit vector and a normal pointing away from the viewer', () => {
    const d = fresh();
    const [x, y] = interiorTexel(d, 0, 0);
    d.normal!.rgba[at(d, 0, 0, x, y) + 3] = 0;
    expectFail(gate7Normals(d), /1 texels where the normal alpha mask differs/);
    const u = fresh();
    put(u.normal!.rgba, at(u, 0, 0, x, y), 128, 128, 160);
    expectFail(gate7Normals(u), /1 normals are not unit length/);
    const h = fresh();
    put(h.normal!.rgba, at(h, 0, 0, x, y), 128, 240, 60);
    expectFail(gate7Normals(h), /1 normals point away from the viewer/);
    const none = fresh();
    none.normal = null;
    expectFail(gate7Normals(none), /no normal sheet/);
  });

  it('catches a single confetti normal under the swept light', () => {
    const d = fresh();
    const [x, y] = interiorTexel(d, 0, 2);
    // a unit, front-facing normal tilted hard left inside a patch that is not
    put(d.normal!.rgba, at(d, 0, 2, x + 1, y + 1), 20, 128, 196);
    const g = gate7Normals(d);
    expectFail(g, new RegExp(`1-texel (lit|shadow) island at row 0 col 2 \\(${x + 1}, ${y + 1}\\)`));
    expect(g.metrics.confetti_islands as number).toBeGreaterThan(0);
    expect(g.metrics.non_unit).toBe(0);
  });
});

describe('gate 8: Godot calibration output', () => {
  const good = (): GodotRun => ({
    exitCode: 0,
    output: ['CALIB_VERSION 4.7.2.stable', 'CALIB_RENDERER gl_compatibility window', ...CALIB_CHECKS.map((c) => `CALIB ${c} PASS detail=ok`), 'CALIB_DONE PASS'].join('\r\n'),
  });

  it('passes only when every check printed PASS, the script finished and Godot exited 0', () => {
    const g = gate8Godot(good());
    expectPass(g);
    expect(g.metrics.godot_version).toBe('4.7.2.stable');
  });

  it('catches a failed check, a missing check, an early exit and a non-zero exit code', () => {
    const f = good();
    f.output = f.output.replace('CALIB canvas_texture_flip_h PASS detail=ok', 'CALIB canvas_texture_flip_h FAIL left=0.2 right=0.7');
    expectFail(gate8Godot(f), /CALIB canvas_texture_flip_h FAIL left=0.2 right=0.7/);
    const m = good();
    m.output = m.output.replace(/CALIB emission_shader_bypass[^\r\n]*/, '');
    expectFail(gate8Godot(m), /check emission_shader_bypass did not report/);
    const early = good();
    early.output = early.output.replace('CALIB_DONE PASS', '');
    early.exitCode = 1;
    expectFail(gate8Godot(early), /did not reach CALIB_DONE PASS[\s\S]*exit code 1/);
    // the fail-safe: a script that crashes before disarming leaves exit code 1 even if lines look fine
    const armed = good();
    armed.exitCode = 1;
    expectFail(gate8Godot(armed), /Godot exit code 1/);
    expectFail(gate8Godot({ exitCode: null, output: '', error: 'timed out after 90000 ms' }), /Godot did not run: timed out/);
  });

  it('with a target, requires Godot to have reproduced that export pixel-exactly', () => {
    const t = 'C:\\work\\out dir\\capsule_man\\walk';
    const ok = good();
    ok.output = ok.output.replace('CALIB_DONE PASS', 'CALIB_EXPORT PASS C:/work/out dir/capsule_man/walk_armed cells=8 diffuse=exact\r\nCALIB_EXPORT PASS C:/work/out dir/capsule_man/walk cells=32 diffuse=exact normal=loaded emission=exact\r\nCALIB_DONE PASS');
    const g = gate8Godot(ok, t);
    expectPass(g);
    expect(g.metrics.export_cells).toBe(32);
    expectFail(gate8Godot(good(), t), /did not load this export/);
    const bad = good();
    bad.output = bad.output.replace('CALIB_DONE PASS', 'CALIB_EXPORT FAIL C:/work/out dir/capsule_man/walk diffuse cells differ after AtlasTexture slicing: 12 texels\r\nCALIB_DONE FAIL');
    bad.exitCode = 1;
    expectFail(gate8Godot(bad, t), /diffuse cells differ after AtlasTexture slicing: 12 texels/);
  });

  it('reports skip, never pass, when Godot is not installed', () => {
    const g = gate8Godot({ exitCode: null, output: '', skipped: 'Godot not found' });
    expect(g.status).toBe('skip');
  });
});

describe.runIf(existsSync(godotPath()))('gate 8 on the real engine (godot-calib)', () => {
  const dir = join(REPO_ROOT, '.tools', 'tmp', `godot-test-${process.pid}`);
  function write(mutate?: (files: Record<string, Uint8Array>) => void): string {
    rmSync(dir, { recursive: true, force: true });
    const out = join(dir, bundle.dir);
    mkdirSync(out, { recursive: true });
    const files = { ...bundle.files };
    mutate?.(files);
    for (const f of Object.keys(files)) writeFileSync(join(out, f), files[f]);
    return out;
  }

  it('Godot verifies the conventions and reproduces every tracer cell pixel-exactly', async () => {
    const out = write();
    const g = gate8Godot(await runGodot({ exports: [out] }), out);
    expectPass(g);
    expect(g.metrics.export_cells).toBe(32);
    expect(String(g.metrics.export_check)).toMatch(/diffuse=exact normal=loaded emission=exact/);
    expect(String(g.metrics.godot_version)).toMatch(/^4\.\d/);
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['normal_x', /CALIB canvas_texture_normal_x FAIL/],
    ['normal_y', /CALIB canvas_texture_normal_y FAIL/],
    ['flip_h', /CALIB canvas_texture_flip_h FAIL/],
    ['atlas', /CALIB atlas_texture_slice FAIL/],
    ['emission', /CALIB emission_shader_bypass FAIL/],
  ])('a deliberately broken %s setup makes the real script fail and exit 1', async (inject, re) => {
    const run = await runGodot({ scriptArgs: ['--inject', inject] });
    expect(run.exitCode).toBe(1);
    expectFail(gate8Godot(run), re);
    // only the injected check fails
    expect(run.output.split(/\r?\n/).filter((l) => /^CALIB \w+ FAIL/.test(l.trim())).length).toBe(1);
  });

  it('the fail-safe holds: a script error ends in the armed watchdog and exit code 1', async () => {
    const run = await runGodot({ scriptArgs: ['--inject', 'crash', '--watchdog', '3'] });
    expect(run.exitCode).toBe(1);
    expectFail(gate8Godot(run), /CALIB_FAIL watchdog: the script did not finish/);
  });

  it('--headless cannot read pixels, so it fails instead of passing vacuously', async () => {
    const run = await runGodot({ engineArgs: ['--headless'] });
    expect(run.exitCode).toBe(1);
    expectFail(gate8Godot(run), /CALIB_FAIL no renderer/);
  });

  it('an export whose sheet does not match its manifest fails the engine load check', async () => {
    const out = write((files) => {
      const m = JSON.parse(new TextDecoder().decode(files['manifest.json']));
      m.columns = 5;
      files['manifest.json'] = new TextEncoder().encode(JSON.stringify(m));
    });
    const run = await runGodot({ exports: [out] });
    expect(run.exitCode).toBe(1);
    expectFail(gate8Godot(run, out), /CALIB_EXPORT FAIL .*diffuse is 384x768/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('gate runner on a real export directory', () => {
  const dir = join(REPO_ROOT, '.tools', 'tmp', `gate-test-${process.pid}`);
  const godot: GodotRun = { exitCode: 0, output: [...CALIB_CHECKS.map((c) => `CALIB ${c} PASS`), 'CALIB_DONE PASS'].join('\n') };

  function write(mutate?: (files: Record<string, Uint8Array>) => void): string {
    rmSync(dir, { recursive: true, force: true });
    const out = join(dir, bundle.dir);
    mkdirSync(out, { recursive: true });
    const files = { ...bundle.files };
    mutate?.(files);
    for (const f of Object.keys(files)) writeFileSync(join(out, f), files[f]);
    return out;
  }

  it.runIf(stripcheckAvailable())('writes a valid GateReport: the tracer passes gates 1 and 3 to 8, gate 2 skips without a browser', async () => {
    const out = write();
    expect(findExports(dir)).toEqual([out]);
    const report = await runGates(out, { godot, godotChecksExport: false, writeReport: true });
    expect(validate(GateReport, report)).toEqual([]);
    expect(report.gates.map((g) => g.status)).toEqual(['pass', 'skip', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(report.pass).toBe(true);
    expect(existsSync(join(out, 'gate_report.json'))).toBe(true);
    // re-gating a directory that already holds a report does not change the verdict
    expect((await runGates(out, { godot, godotChecksExport: false })).gates[1].status).toBe('skip');
    rmSync(dir, { recursive: true, force: true });
  });

  it.runIf(stripcheckAvailable())('a tampered sheet on disk fails the gates that guard it', async () => {
    const out = write((files) => {
      const im = decodePng(files['walk.png']);
      for (let y = 30; y < 34; y++) for (let x = 44; x < 48; x++) put(im.rgba, (y * im.width + x) * 4, 255, 0, 255);
      files['walk.png'] = encodePng(im.width, im.height, im.rgba);
    });
    const report = await runGates(out, { godot, godotChecksExport: false });
    expect(report.pass).toBe(false);
    const status = report.gates.map((g) => g.status);
    expect(status[0]).toBe('fail'); // off the palette
    expect(status[1]).toBe('fail'); // disk no longer matches the recipe
    expect(status[5]).toBe('fail'); // frame 0 no longer matches the loop proof
    rmSync(dir, { recursive: true, force: true });
  });

  it('an unreadable export fails every gate instead of passing vacuously', async () => {
    const out = write((files) => {
      files['manifest.json'] = new TextEncoder().encode('{"schema_version":"2.0.0"}');
    });
    const report = await runGates(out, { godot, hashRuns: [] });
    expect(report.pass).toBe(false);
    expect(report.gates.every((g) => g.status === 'fail')).toBe(true);
    expect(report.gates[0].failures.join('\n')).toMatch(/manifest.json: /);
    expect(loadExport(join(dir, 'nowhere')).errors.join('\n')).toMatch(/manifest.json is missing/);
    rmSync(dir, { recursive: true, force: true });
  });
});
