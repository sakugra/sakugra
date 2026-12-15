/**
 * The batch CLI, run as real separate Node processes. The gate legs start the real
 * sakugra-gate CLI (stripcheck.py, two more Node runs, Godot); the browser leg is covered
 * by the worker test, so it is switched off here and gate 2 must then read SKIP, not PASS.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { GateReport, decodePng, encodePng, hashFrameScene, validate } from '@sakugra/contracts';
import { findHarnessDev, godotPath } from '../../../tools/sakugra-gate/src/run.ts';
import { runTracer, runTracerWalk8, tracerPlan } from '../src/index.ts';
import { runMocapWalk } from '../src/mocapRecipe.ts';
import { resolveRecipe } from '../src/recipePacks.ts';
import { STUDIO_CLI, nodeHashRecipe, runProc } from '../src/server/proc.ts';

const RECIPE_IDS = ['cast', 'mocap_walk', 'tracer', 'tracer_walk8'];

const PKG = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(PKG, 'out', `test-cli-${process.pid}`);
const cli = (...args: string[]): ReturnType<typeof runProc> => runProc(process.execPath, [STUDIO_CLI, ...args], { timeoutMs: 200000 });
const gateTools = findHarnessDev() !== null && existsSync(godotPath());
const tracer = runTracer();

afterAll(() => rmSync(OUT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('sakugra CLI: list and hash', () => {
  it('lists every registered recipe with its parameters', async () => {
    const r = await cli('list', '--json');
    expect(r.code).toBe(0);
    const list = JSON.parse(r.stdout) as { id: string; staged: boolean; params: { key: string }[] }[];
    // the cast pack's recipe (registered by recipePacks.ts) and the studio's own three
    expect(list.map((x) => x.id)).toEqual(RECIPE_IDS);
    expect(list.every((x) => x.staged)).toBe(true);
    const keys = (id: string): string[] => list.find((x) => x.id === id)!.params.map((p) => p.key);
    expect(keys('tracer')).toEqual(['trunk_scale', 'head_scale', 'arm_scale', 'leg_scale', 'weapon', 'scarf', 'keys', 'ov', 'look', 'light_az', 'light_el', 'outline', 'px']);
    expect(keys('mocap_walk')).toEqual(['capture', 'ko']);
    expect(keys('cast')).toContain('character');
    const text = await cli('list');
    expect(text.stdout).toMatch(/^tracer  Capsule-Man tracer/m);
    expect(text.stdout).toMatch(/^mocap_walk  Capsule-Man walk solved from a \(synthetic\) capture/m);
    expect(text.stdout).toMatch(/4 recipes\s*$/);
  });

  it('a patched and a key-overridden reference hash the same in a fresh process as in this one, in any spelling', async () => {
    const h0 = hashFrameScene(tracerPlan().job.scenes[0]);
    const px = `tracer?px=${encodeURIComponent(`s/0/${h0}/40.40.6,41.40.-1`)}`;
    const pxOther = `tracer?px=${encodeURIComponent(`s/0/${h0}/41.40.-1,40.40.6`)}`;
    const [a, b, c] = await Promise.all([nodeHashRecipe(px), nodeHashRecipe(pxOther), nodeHashRecipe('mocap_walk?ko=pin%3A007')]);
    expect(a).toEqual(resolveRecipe(px).run().hashes);
    expect(b).toEqual(a);
    expect(a['walk.png']).not.toBe(tracer.hashes['walk.png']);
    expect(c).toEqual(resolveRecipe('mocap_walk?ko=pin%3A7').run().hashes);
    expect(c['mocap_walk.png']).not.toBe(runMocapWalk().hashes['mocap_walk.png']);
  });

  it('hash prints exactly the bundle hashes as one JSON object (the form gate 2 parses)', async () => {
    const r = await cli('hash', 'tracer');
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(JSON.stringify(tracer.hashes) + '\n');
    expect(r.stderr).toBe('');
  });

  it('a parametrised reference hashes the same in two fresh processes, and differs from the default', async () => {
    const [a, b] = await Promise.all([nodeHashRecipe('tracer?arm_scale=1.2&weapon=0'), nodeHashRecipe('tracer?weapon=0&arm_scale=1.2')]);
    expect(a).toEqual(b);
    expect(Object.keys(a).sort()).toEqual(['manifest.json', 'telemetry.json', 'walk.png', 'walk_n.png']);
    expect(a['walk.png']).not.toBe(tracer.hashes['walk.png']);
  });

  it('exits 2 with a usage message on a bad command, recipe, parameter or option', async () => {
    const cases: [string[], RegExp][] = [
      [[], /usage: cli.ts/],
      [['frobnicate'], /unknown command frobnicate/],
      [['hash'], /exactly one recipe/],
      [['hash', 'no_such_recipe'], /unknown recipe "no_such_recipe"/],
      [['hash', 'tracer?keys=5'], /one of 4, 8/],
      [['hash', 'tracer', '--frob'], /unknown option --frob/],
      [['export'], /needs a recipe or --all/],
      [['export', 'tracer', '--all'], /either recipes or --all/],
      [['export', 'no_such_recipe', '--out', join(OUT, 'never')], /unknown recipe/],
      [['export', 'tracer', '--out'], /--out needs a value/],
      [['gate'], /at least one export directory/],
      [['serve', '--port', '99999', '--no-build'], /--port must be/],
    ];
    for (const [args, message] of cases) {
      const r = await cli(...args);
      expect(r.code, args.join(' ')).toBe(2);
      expect(r.stderr, args.join(' ')).toMatch(message);
      expect(r.stdout, args.join(' ')).toBe('');
    }
    expect(existsSync(join(OUT, 'never'))).toBe(false);
  });
});

describe('sakugra CLI: export', () => {
  it('writes one recipe into --out/<character>/<anim>, byte for byte', async () => {
    const out = join(OUT, 'one');
    const r = await cli('export', 'tracer', '--out', out);
    expect(r.code).toBe(0);
    const dir = join(out, 'capsule_man', 'walk');
    expect(r.stdout).toContain(`wrote 5 files to ${dir}`);
    for (const name of Object.keys(tracer.hashes)) expect(r.stdout).toContain(`  ${tracer.hashes[name]}  ${name}`);
    expect(readdirSync(dir).sort()).toEqual(Object.keys(tracer.files).sort());
    for (const name of Object.keys(tracer.files)) expect(Buffer.compare(readFileSync(join(dir, name)), Buffer.from(tracer.files[name])), name).toBe(0);
  });

  it('a re-export with fewer sheets removes the old sheet and the old gate report, and nothing else', async () => {
    const out = join(OUT, 'again');
    const dir = join(out, 'capsule_man', 'walk');
    expect((await cli('export', 'tracer', '--out', out)).code).toBe(0);
    expect(existsSync(join(dir, 'walk_e.png'))).toBe(true);
    writeFileSync(join(dir, 'gate_report.json'), '{"pass":true}');
    writeFileSync(join(dir, 'notes.txt'), 'mine');
    const r = await cli('export', 'tracer?weapon=0', '--out', out);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`wrote 4 files to ${dir}`);
    // the emission sheet of the first export and the report about its bytes are gone
    expect(readdirSync(dir).sort()).toEqual(['manifest.json', 'notes.txt', 'telemetry.json', 'walk.png', 'walk_n.png']);
    expect(JSON.parse(readFileSync(join(dir, 'telemetry.json'), 'utf8')).recipe).toBe('tracer?weapon=0');
  });

  it('exits 1 when a recipe fails at run time, and still writes the ones that worked', async () => {
    const out = join(OUT, 'partial');
    const r = await cli('export', 'tracer_walk8', 'tracer?ov=tail%3A0%3A0.1', '--out', out);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/recipe tracer\?ov=tail%3A0%3A0.1 failed: .*unknown channel/);
    expect(existsSync(join(out, 'capsule_man', 'walk8', 'manifest.json'))).toBe(true);
    expect(existsSync(join(out, 'capsule_man', 'walk'))).toBe(false);
  });

  it('exits 1 when two recipes of one run would write the same directory', async () => {
    const r = await cli('export', 'tracer', 'tracer?keys=8', '--out', join(OUT, 'clash'));
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/writes to capsule_man\/walk, which tracer already wrote/);
  });

  it.runIf(gateTools)('--all --gate exports every recipe, gates each one, and reports the browser leg as skipped', async () => {
    const out = join(OUT, 'all');
    const r = await cli('export', '--all', '--out', out, '--gate', '--no-browser', '--json');
    expect(r.code, r.stderr + r.stdout.slice(-600)).toBe(0);
    const reply = JSON.parse(r.stdout) as { ok: boolean; exports: { recipe: string; dir: string; hashes: Record<string, string> }[]; gate: GateReport[] };
    expect(reply.ok).toBe(true);
    expect(reply.exports.map((e) => e.recipe)).toEqual(RECIPE_IDS);
    const hashesOf = (id: string): Record<string, string> => reply.exports.find((e) => e.recipe === id)!.hashes;
    expect(hashesOf('tracer')).toEqual(tracer.hashes);
    expect(hashesOf('tracer_walk8')).toEqual(runTracerWalk8().hashes);
    expect(hashesOf('mocap_walk')).toEqual(runMocapWalk().hashes);
    expect(hashesOf('cast')).toEqual(resolveRecipe('cast').run().hashes);
    expect(reply.gate.length).toBe(4);
    for (const report of reply.gate) {
      expect(validate(GateReport, report)).toEqual([]);
      expect(report.gates.map((g) => g.status), report.target).toEqual(['pass', 'skip', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
      expect(report.gates[1].metrics).toMatchObject({ node_runs: 2, browser_run: false, skipped: 'browser worker not run' });
    }
    // the gate wrote its report next to each export
    for (const e of reply.exports) expect(JSON.parse(readFileSync(join(e.dir, 'gate_report.json'), 'utf8')).pass).toBe(true);

    // human-readable form of the same run says which gate was skipped rather than counting it as passed
    const text = await cli('gate', join(out, 'capsule_man', 'walk8'), '--no-browser');
    expect(text.code).toBe(0);
    expect(text.stdout).toMatch(/gate 2 cross_runtime_sha256: SKIP/);
    expect(text.stdout).toMatch(/1 of 1 exports pass all gates \(skipped, not passed: gate 2\)/);

    // a tampered sheet must turn the exit code to 1
    const bad = join(OUT, 'tampered', 'capsule_man', 'walk');
    mkdirSync(bad, { recursive: true });
    for (const name of Object.keys(tracer.files)) writeFileSync(join(bad, name), tracer.files[name]);
    const im = decodePng(tracer.files['walk.png']);
    for (let y = 30; y < 34; y++) for (let x = 44; x < 48; x++) im.rgba.set([255, 0, 255, 255], (y * im.width + x) * 4);
    writeFileSync(join(bad, 'walk.png'), encodePng(im.width, im.height, im.rgba));
    const failed = await cli('gate', bad, '--no-browser');
    expect(failed.code).toBe(1);
    expect(failed.stdout).toMatch(/^FAIL /m);
    expect(failed.stdout).toMatch(/0 of 1 exports pass all gates/);
  });

  it('gate exits 1 when there is nothing to gate', async () => {
    mkdirSync(join(OUT, 'empty'), { recursive: true });
    const r = await cli('gate', join(OUT, 'empty'), '--no-browser');
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/gate did not run/);
  });
});
