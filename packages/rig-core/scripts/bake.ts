/**
 * rig-core bake script (Node only).
 *   node packages/rig-core/scripts/bake.ts bake  <cast> <clip> [weapon]   write the export directory
 *   node packages/rig-core/scripts/bake.ts hash  <cast> <clip> [weapon]   print file hashes as JSON
 *   node packages/rig-core/scripts/bake.ts gate  <cast> <clip> [weapon]   bake, two fresh Node hash runs, all gates
 *   node packages/rig-core/scripts/bake.ts look  <cast> <clip> [weapon] [--turn k | --strip row] [--scale n] [--e]
 *   node packages/rig-core/scripts/bake.ts check <cast> <clip> [weapon]   in-process gates 3-7 and the emission-cell rule
 *   node packages/rig-core/scripts/bake.ts checkall [--filter s]          the same over the bake matrix
 *   node packages/rig-core/scripts/bake.ts matrix [--gate] [--no-godot] [--filter s]   the bake matrix (--filter: substring of the recipe id)
 *   node packages/rig-core/scripts/bake.ts critique [--filter s] [--all]   pixel-only silhouette critique of the bake matrix (--all prints every finding)
 *   node packages/rig-core/scripts/bake.ts sweep [--filter s]   every cast in every state (greatsword when armed): in-process gates 3-7, emission cells, critique; nothing is written
 *   node packages/rig-core/scripts/bake.ts glb <cast> [weapon] [--godot]   write out/glb/<cast>__<weapon|bare>.glb with every gameplay clip; --godot loads it in Godot
 * <clip> is a gameplay state or `torture`. Output goes to packages/rig-core/out/.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '@sakugra/contracts';
import { formatReport, runGates, runGodot, type GodotRun, type HashRun } from '../../../tools/sakugra-gate/src/index.ts';
import { godotPath } from '../../../tools/sakugra-gate/src/run.ts';
import { CAST_IDS, CAST_PRESETS, GAMEPLAY_STATES, STATE_SPECS, WEAPONS, castExtras, checkGlb, exportGlb, gameplayClip, parseGlb, presetScale, type CastId, type WeaponId } from '../src/index.ts';
import type { ExportBundle } from '../test/kit/bundle.ts';
import { critiqueBundle } from '../test/kit/critique.ts';
import { emptyEmissionCells, pureGates } from '../test/kit/gates.ts';
import { bakeMatrix, recipeDir, recipeId, rigBundle, type RigRecipe } from '../test/kit/recipes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '..', 'out');
const SELF = fileURLToPath(import.meta.url);

const argv = process.argv.slice(2);
const flag = (n: string): boolean => argv.includes(n);
const opt = (n: string): string | undefined => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--turn', '--strip', '--scale', '--keys', '--per', '--filter'].includes(argv[i - 1])));
const [cmd, cast, clip, weapon] = positional;

function write(r: RigRecipe, b: ExportBundle): string {
  const dir = join(OUT, recipeDir(r));
  mkdirSync(dir, { recursive: true });
  for (const f of Object.keys(b.files)) writeFileSync(join(dir, f), b.files[f]);
  return dir;
}

function freshHash(r: RigRecipe, label: string): Promise<HashRun> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [SELF, 'hash', r.cast, r.clip, ...(r.weapon ? [r.weapon] : [])], { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', (e) => done({ label, error: e.message }));
    child.on('close', (code) => {
      if (code !== 0) return done({ label, error: `exit ${code}: ${err.trim().slice(0, 300)}` });
      try {
        done({ label, hashes: JSON.parse(out) as Record<string, string> });
      } catch {
        done({ label, error: `unparseable output: ${out.slice(0, 200)}` });
      }
    });
  });
}

/** Contact sheet of chosen cells, nearest-neighbour enlarged over a floor tone. */
function contact(png: Uint8Array, W: number, H: number, cells: [number, number][], perRow: number, scale: number, file: string): void {
  const im = decodePng(png);
  const rows = Math.ceil(cells.length / perRow);
  const ow = perRow * W * scale;
  const oh = rows * H * scale;
  const px = new Uint8Array(ow * oh * 4).fill(0x30);
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  cells.forEach(([row, col], i) => {
    const gx = (i % perRow) * W * scale;
    const gy = Math.floor(i / perRow) * H * scale;
    const tone = (i + Math.floor(i / perRow)) % 2 ? [0x4a, 0x47, 0x42] : [0x56, 0x52, 0x4c];
    for (let y = 0; y < H * scale; y++) {
      for (let x = 0; x < W * scale; x++) {
        const s = ((row * H + Math.floor(y / scale)) * im.width + col * W + Math.floor(x / scale)) * 4;
        const o = ((gy + y) * ow + gx + x) * 4;
        const a = im.rgba[s + 3] === 255;
        px[o] = a ? im.rgba[s] : tone[0];
        px[o + 1] = a ? im.rgba[s + 1] : tone[1];
        px[o + 2] = a ? im.rgba[s + 2] : tone[2];
        px[o + 3] = 255;
      }
    }
  });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodePng(ow, oh, px));
}

async function gateOne(r: RigRecipe, godot?: GodotRun): Promise<boolean> {
  const b = rigBundle(r);
  const dir = write(r, b);
  const hashRuns: HashRun[] = [await freshHash(r, 'node run 1'), await freshHash(r, 'node run 2'), { label: 'browser worker', skipped: true }];
  const report = await runGates(dir, { hashRuns, godot: godot ?? (await runGodot({ exports: [dir] })) });
  const reports = join(OUT, 'reports');
  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, `${recipeId(r).replace(/:/g, '__')}.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(formatReport(report));
  return report.pass;
}

/** Fast in-process check: pure gates 3-7 and the emission-cell rule, no external processes. */
function check(r: RigRecipe): boolean {
  let b: ExportBundle;
  try {
    b = rigBundle(r);
  } catch (e) {
    console.log(`ERROR ${recipeId(r)}: ${(e as Error).message}`);
    return false;
  }
  write(r, b);
  const lines: string[] = [];
  for (const g of pureGates(b)) {
    const m = g.id === 4 ? ` min_width=${g.metrics.min_width_ratio}` : g.id === 5 ? ` least_changed=${g.metrics.least_changed}` : '';
    if (g.status === 'fail') lines.push(`  gate ${g.id} FAIL${m}: ${g.failures.slice(0, 4).join(' | ')}`);
    else if (m) lines.push(`  gate ${g.id} ${g.status}${m}`);
  }
  const armed = (b.manifest.weapon ?? null) !== null;
  const empty = emptyEmissionCells(b);
  if (armed && empty.length) lines.push(`  emission EMPTY in ${empty.length} cells: ${empty.slice(0, 10).join(' ')}`);
  const ok = !lines.some((l) => l.includes('FAIL') || l.includes('EMPTY'));
  console.log(`${ok ? 'ok  ' : 'BAD '} ${recipeId(r)}`);
  for (const l of lines) console.log(l);
  return ok;
}

const matrix = (): RigRecipe[] => bakeMatrix().filter((r) => !opt('--filter') || recipeId(r).includes(opt('--filter')!));

if (cmd === 'checkall') {
  let bad = 0;
  for (const r of matrix()) if (!check(r)) bad++;
  console.log(`${bad} of ${matrix().length} recipes fail the in-process checks`);
  process.exit(bad ? 1 : 0);
} else if (cmd === 'sweep') {
  // Wider than the bake matrix: 9 casts x 11 states. Reports, does not write or pin anything.
  let bad = 0;
  let n = 0;
  for (const c of CAST_IDS) {
    for (const st of GAMEPLAY_STATES) {
      const r: RigRecipe = { cast: c, clip: st, weapon: STATE_SPECS[st].armed ? 'moon_greatsword' : null };
      if (opt('--filter') && !recipeId(r).includes(opt('--filter')!)) continue;
      n++;
      const lines: string[] = [];
      try {
        const b = rigBundle(r);
        for (const g of pureGates(b)) if (g.status === 'fail') lines.push(`  gate ${g.id} FAIL: ${g.failures.slice(0, 3).join(' | ')}`);
        const empty = b.manifest.files.emission ? emptyEmissionCells(b) : [];
        if (empty.length) lines.push(`  emission EMPTY in ${empty.length} cells: ${empty.slice(0, 8).join(' ')}`);
        const rep = critiqueBundle(b);
        for (const f of rep.findings.filter((x) => x.level === 'error').slice(0, 4)) lines.push(`  critique error: ${f.message}`);
        const warn = new Map<string, number>();
        for (const f of rep.findings.filter((x) => x.level === 'warn')) warn.set(f.rule, (warn.get(f.rule) ?? 0) + 1);
        const failed = lines.length > 0;
        if (warn.size) lines.push('  critique warnings: ' + [...warn].map(([k, v]) => `${k} x${v}`).join(', '));
        if (failed) bad++;
        console.log(`${failed ? 'BAD ' : 'ok  '} ${recipeId(r)}`);
      } catch (e) {
        bad++;
        console.log(`ERROR ${recipeId(r)}: ${(e as Error).message}`);
      }
      for (const l of lines) console.log(l);
    }
  }
  console.log(`${bad} of ${n} recipes fail a gate, an emission cell or a critique error`);
  process.exit(bad ? 1 : 0);
} else if (cmd === 'critique') {
  let errors = 0;
  let warnings = 0;
  console.log('recipe | errors | warnings | min margin | min light | min direction diff | max drift | mean negative space | profile leg runs');
  for (const r of matrix()) {
    const rep = critiqueBundle(rigBundle(r));
    errors += rep.errors;
    warnings += rep.warnings;
    const s = rep.summary;
    console.log(`${recipeId(r)} | ${rep.errors} | ${rep.warnings} | ${s.min_margin} | ${s.min_light} | ${(s.min_direction_diff * 100).toFixed(1)}% | ${s.max_drift.toFixed(1)} | ${(s.mean_negative * 100).toFixed(1)}% | ${s.profile_leg_runs}`);
    const byRule = new Map<string, number>();
    for (const f of rep.findings) byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1);
    if (byRule.size) console.log('    ' + [...byRule].map(([k, v]) => `${k} x${v}`).join(', '));
    for (const f of flag('--all') ? rep.findings : rep.findings.filter((x) => x.level === 'error').slice(0, 6)) console.log(`    ${f.level}: ${f.message}`);
  }
  console.log(`${errors} errors, ${warnings} warnings over ${matrix().length} sheets`);
  process.exit(errors ? 1 : 0);
} else if (cmd === 'glb') {
  // `clip` is the weapon here: bake.ts glb <cast> [weapon]
  const id = cast as CastId;
  const wid = (clip as WeaponId | undefined) ?? null;
  const preset = CAST_PRESETS[id]();
  const scale = presetScale(preset);
  const clips = GAMEPLAY_STATES.filter((st) => (wid ? STATE_SPECS[st].armed : !STATE_SPECS[st].armed)).map((st) => gameplayClip(st, { preset, weapon: wid ?? undefined, weaponScale: scale }));
  const bytes = exportGlb(preset, { clips, extras: castExtras(id), weapons: wid ? WEAPONS[wid]({ ramp_spec: preset.ramp_spec, scale }) : undefined });
  const problems = checkGlb(parseGlb(bytes));
  const file = join(OUT, 'glb', `${id}__${wid ?? 'bare'}.glb`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  console.log(`${file}  ${bytes.length} bytes, ${clips.length} animations, own checks: ${problems.length ? problems.join(' | ') : 'clean'}`);
  let ok = problems.length === 0;
  if (flag('--godot')) {
    const exe = godotPath();
    if (!existsSync(exe)) {
      console.log(`godot: SKIP (not found at ${exe})`);
    } else {
      const home = resolve(HERE, '..', '..', '..', '.tools', 'godot-home');
      mkdirSync(home, { recursive: true });
      const code = await new Promise<number | null>((done) => {
        const child = spawn(exe, ['--headless', '--script', join(HERE, 'glb_check.gd'), '--', file], { windowsHide: true, cwd: dirname(file), env: { ...process.env, APPDATA: home, LOCALAPPDATA: home } });
        child.stdout.on('data', (d: Buffer) => process.stdout.write(d));
        child.stderr.on('data', (d: Buffer) => process.stdout.write(d));
        child.on('error', () => done(null));
        child.on('close', (c) => done(c));
      });
      console.log(`godot: exit ${code}`);
      ok = ok && code === 0;
    }
  }
  process.exit(ok ? 0 : 1);
} else if (cmd === 'matrix') {
  const all = matrix();
  const dirs = all.map((r) => write(r, rigBundle(r)));
  console.log(`baked ${dirs.length} exports under ${OUT}`);
  if (flag('--gate')) {
    const godot = flag('--no-godot') ? ({ exitCode: null, output: '', skipped: 'not run (--no-godot)' } as GodotRun) : await runGodot({ exports: dirs, timeoutMs: 300000 });
    let pass = 0;
    for (const r of all) if (await gateOne(r, godot)) pass++;
    console.log(`${pass} of ${all.length} exports pass all gates (gate 2 browser leg skipped: no browser run in this workstream)`);
    process.exit(pass === all.length ? 0 : 1);
  }
} else {
  if (!cmd || !cast || !clip) {
    console.error('usage: bake.ts bake|hash|gate|look <cast> <clip> [weapon] | matrix [--gate]');
    process.exit(2);
  }
  const r: RigRecipe = { cast: cast as RigRecipe['cast'], clip: clip as RigRecipe['clip'], weapon: (weapon as WeaponId) ?? null };
  if (cmd === 'check') {
    process.exit(check(r) ? 0 : 1);
  } else if (cmd === 'hash') {
    console.log(JSON.stringify(rigBundle(r).hashes));
  } else if (cmd === 'bake') {
    const b = rigBundle(r);
    const dir = write(r, b);
    console.log(`wrote ${Object.keys(b.files).length} files to ${dir}`);
    for (const f of Object.keys(b.hashes)) console.log(`  ${b.hashes[f]}  ${f}`);
  } else if (cmd === 'gate') {
    process.exit((await gateOne(r)) ? 0 : 1);
  } else if (cmd === 'look') {
    const b = rigBundle(r);
    write(r, b);
    const [W, H] = b.manifest.cell;
    const cols = b.manifest.columns;
    const scale = Number(opt('--scale') ?? (W > 100 ? 3 : 4));
    const suffix = flag('--e') ? '_e' : flag('--n') ? '_n' : '';
    const png = b.files[`${b.manifest.anim}${suffix}.png`];
    if (!png) throw new Error(`no ${b.manifest.anim}${suffix}.png in the bundle`);
    const name = `${r.cast}__${r.weapon ?? 'none'}__${r.clip}${suffix}`;
    const cells: [number, number][] = [];
    let tag: string;
    if (opt('--strip') !== undefined) {
      const row = Number(opt('--strip'));
      const pick = opt('--keys')?.split(',').map(Number) ?? Array.from({ length: cols }, (_, c) => c);
      for (const c of pick) cells.push([row, c]);
      tag = `strip${row}${opt('--keys') ? '_k' + pick.join('-') : ''}`;
    } else {
      const k = Number(opt('--turn') ?? 0);
      for (let row = 0; row < 8; row++) cells.push([row, k]);
      tag = `turn${k}`;
    }
    const file = join(OUT, 'look', `${name}__${tag}.png`);
    contact(png, W, H, cells, Number(opt('--per') ?? 4), scale, file);
    console.log(file);
  } else {
    console.error(`unknown command ${cmd}`);
    process.exit(2);
  }
}
