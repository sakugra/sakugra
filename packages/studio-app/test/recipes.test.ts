import { describe, expect, it } from 'vitest';
import { ExportManifest, ExportTelemetry, decodePng, hashFrameScene, validate } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { LOOK_IDS } from '../src/adapters/looks.ts';
import { runMocapWalk } from '../src/mocapRecipe.ts';
import { applyPoseOverrides, formatPoseOverrides, parsePoseOverrides } from '../src/tracerOverrides.ts';
import { RECIPES, formatRecipeRef, getRecipe, listRecipes, normalizeParams, registerRecipe, resolveRecipe, runPlan, runTracer, runTracerWalk8, splitRecipeRef, tracerPlan } from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.recipes.json');
const tracer = runTracer();

describe('recipe registry', () => {
  it('lists the built-in recipes and keeps RECIPES as a plain id -> function record', () => {
    // the studio's own recipes; packs are added by recipePacks.ts (see kernel.test.ts and cli.test.ts)
    expect(listRecipes().map((r) => r.id)).toEqual(['mocap_walk', 'tracer', 'tracer_walk8']);
    expect(RECIPES.mocap_walk).toBe(runMocapWalk);
    expect(RECIPES.tracer).toBe(runTracer);
    expect(RECIPES.tracer_walk8).toBe(runTracerWalk8);
    expect(getRecipe('tracer')?.plan).toBeDefined();
    expect(getRecipe('toString')).toBeUndefined();
    expect(getRecipe('__proto__')).toBeUndefined();
  });

  it('takes a new recipe at run time, with no change to the kernel, and refuses a bad one', () => {
    const before = listRecipes().length;
    // a plain function recipe, the Stage 1 shape
    registerRecipe({ id: 'test_plain', title: 'plain', run: runTracer, params: [] });
    // a staged recipe with its own parameter
    registerRecipe({
      id: 'test_staged',
      title: 'staged',
      run: () => runPlan(tracerPlan()),
      params: [{ key: 'blade', label: 'Blade', group: 'weapon', kind: 'boolean', default: true }],
      plan: (p) => tracerPlan({ weapon: p.blade as boolean }),
    });
    expect(listRecipes().length).toBe(before + 2);
    expect(RECIPES.test_plain).toBe(runTracer);
    expect(resolveRecipe('test_plain').run).toBe(runTracer);
    expect(resolveRecipe('test_plain').plan).toBeNull();
    expect(resolveRecipe('test_staged?blade=0').ref).toBe('test_staged?blade=0');
    expect(resolveRecipe('test_staged?blade=0').run().manifest.weapon).toBeNull();
    expect(() => registerRecipe({ id: 'test_plain', title: 'again', run: runTracer, params: [] })).toThrow(/already registered/);
    expect(() => registerRecipe({ id: 'Bad Id', title: 'x', run: runTracer, params: [] })).toThrow(/must match/);
    expect(() => registerRecipe({ id: 'test_no_plan', title: 'x', run: runTracer, params: [{ key: 'a', label: 'a', group: 'look', kind: 'boolean', default: true }] })).toThrow(/need a plan/);
    expect(() => registerRecipe({ id: 'test_dup_key', title: 'x', run: runTracer, plan: tracerPlan, params: [{ key: 'a', label: 'a', group: 'look', kind: 'boolean', default: true }, { key: 'a', label: 'a', group: 'look', kind: 'boolean', default: true }] })).toThrow(/duplicate parameter/);
    expect(listRecipes().length).toBe(before + 2);
  });
});

describe('recipe references', () => {
  const specs = getRecipe('tracer')!.params;

  it('are canonical: defaults dropped, keys sorted, one spelling per value', () => {
    expect(formatRecipeRef('tracer', specs, {})).toBe('tracer');
    expect(formatRecipeRef('tracer', specs, { weapon: true, keys: '4', arm_scale: 1 })).toBe('tracer');
    expect(formatRecipeRef('tracer', specs, { weapon: false, keys: '8', arm_scale: 1.1 })).toBe('tracer?arm_scale=1.1&keys=8&weapon=0');
    expect(resolveRecipe('tracer?weapon=0&keys=8&arm_scale=1.1').ref).toBe('tracer?arm_scale=1.1&keys=8&weapon=0');
    expect(resolveRecipe('tracer?weapon=1&arm_scale=1').ref).toBe('tracer');
    expect(resolveRecipe('tracer?ov=hip_l%3A1%3A0.5').ref).toBe('tracer?ov=hip_l%3A1%3A0.5');
    expect(splitRecipeRef('tracer?keys=8')).toEqual({ id: 'tracer', raw: { keys: '8' } });
    expect(splitRecipeRef('tracer?')).toEqual({ id: 'tracer', raw: {} });
  });

  it('the bare id runs the registered function itself', () => {
    expect(resolveRecipe('tracer').run).toBe(runTracer);
    expect(resolveRecipe('tracer?weapon=1').run).toBe(runTracer);
    expect(resolveRecipe('tracer_walk8').run).toBe(runTracerWalk8);
  });

  it('refuses unknown recipes, unknown keys and values out of range instead of clamping', () => {
    expect(() => resolveRecipe('no_such_recipe')).toThrow(/unknown recipe "no_such_recipe"/);
    expect(() => resolveRecipe('')).toThrow(/unknown recipe/);
    expect(() => resolveRecipe('tracer?nope=1')).toThrow(/unknown parameter "nope"/);
    expect(() => resolveRecipe('tracer?arm_scale=9')).toThrow(/outside 0.7..1.3/);
    expect(() => resolveRecipe('tracer?arm_scale=abc')).toThrow(/must be a number/);
    expect(() => resolveRecipe('tracer?arm_scale=Infinity')).toThrow(/must be a number/);
    expect(() => resolveRecipe('tracer?weapon=yes')).toThrow(/must be 1 or 0/);
    expect(() => resolveRecipe('tracer?keys=5')).toThrow(/one of 4, 8/);
    expect(() => resolveRecipe('tracer?keys=8&keys=4')).toThrow(/given twice/);
    expect(() => resolveRecipe('tracer?keys')).toThrow(/bad parameter/);
    expect(() => resolveRecipe('tracer?KEYS=8')).toThrow(/bad parameter/);
    expect(() => resolveRecipe('tracer?ov=%E0%A4%A')).toThrow(/percent-encoding/);
    expect(() => resolveRecipe('tracer?ov=drop%20table')).toThrow(/bad format/);
    expect(() => normalizeParams(specs, { arm_scale: '1' })).toThrow(/finite number/);
    expect(() => normalizeParams(specs, { weapon: 1 })).toThrow(/boolean/);
  });
});

describe('tracer plan', () => {
  it('with default parameters is the Phase 0.5 tracer, byte for byte', () => {
    const plan = tracerPlan();
    expect(plan.ref).toBe('tracer');
    expect(plan.dir).toBe('capsule_man/walk');
    expect(plan.job.scenes.length).toBe(4);
    expect(runPlan(plan).hashes).toEqual(tracer.hashes);
    expect(runPlan(tracerPlan({ arm_scale: 1, weapon: true, light_az: -45, light_el: 55, outline: 'outside', ov: '' })).hashes).toEqual(tracer.hashes);
    expect(plan.preview.track.key_ticks).toEqual([0, 30, 60, 90]);
    expect(plan.preview.dense?.channels.hip_l.length).toBe(120);
  });

  it('records the canonical reference in telemetry, and that reference reproduces the bundle', () => {
    const a = resolveRecipe('tracer?weapon=0&arm_scale=1.2');
    const bundle = a.run();
    expect(bundle.telemetry.recipe).toBe('tracer?arm_scale=1.2&weapon=0');
    expect(resolveRecipe(bundle.telemetry.recipe).run().hashes).toEqual(bundle.hashes);
    expect(validate(ExportManifest, bundle.manifest)).toEqual([]);
    expect(validate(ExportTelemetry, bundle.telemetry)).toEqual([]);
    // no weapon: no living-light sheet, and the manifest says so
    expect(bundle.manifest.weapon).toBeNull();
    expect(bundle.manifest.files.emission).toBeNull();
    expect(Object.keys(bundle.files).sort()).toEqual(['manifest.json', 'telemetry.json', 'walk.png', 'walk_n.png']);
    expect(bundle.hashes['walk.png']).not.toBe(tracer.hashes['walk.png']);
    for (const name of Object.keys(bundle.hashes)) golden(`tracer?arm_scale=1.2&weapon=0/${name}`, bundle.hashes[name]);
  });

  it('every parameter changes the export, and no parameter leaks into another run', () => {
    const variants = ['tracer?trunk_scale=1.1', 'tracer?head_scale=0.9', 'tracer?leg_scale=1.15', 'tracer?scarf=0', 'tracer?light_az=60&light_el=30', 'tracer?outline=none', 'tracer?ov=hip_l%3A1%3A0.9'];
    const seen = new Set<string>([tracer.hashes['walk.png']]);
    for (const ref of variants) {
      const b = resolveRecipe(ref).run();
      expect(b.telemetry.recipe).toBe(ref);
      expect(seen.has(b.hashes['walk.png']), `${ref} left the diffuse sheet unchanged or equal to another variant`).toBe(false);
      seen.add(b.hashes['walk.png']);
      golden(`${ref}/walk.png`, b.hashes['walk.png']);
    }
    expect(resolveRecipe('tracer?scarf=0').run().telemetry.cloth).toEqual([]);
    // the canonical tracer is untouched by everything above
    expect(runTracer().hashes).toEqual(tracer.hashes);
  });

  it('the 8-key walk is a full export of its own and matches its pinned hashes', () => {
    const b = runTracerWalk8();
    expect(b.dir).toBe('capsule_man/walk8');
    expect(b.telemetry.recipe).toBe('tracer_walk8');
    expect([b.manifest.columns, b.manifest.anim, b.manifest.fps]).toEqual([8, 'walk8', 1000 / 75]);
    expect(Object.keys(b.files).sort()).toEqual(['manifest.json', 'telemetry.json', 'walk8.png', 'walk8_e.png', 'walk8_n.png']);
    for (const name of Object.keys(b.hashes)) golden(`tracer_walk8/${name}`, b.hashes[name]);
    // same pixels as the tracer asked for 8 keys, under another clip name
    expect(resolveRecipe('tracer?keys=8').run().hashes['walk.png']).toBe(b.hashes['walk8.png']);
    expect(resolveRecipe('tracer_walk8?keys=4').ref).toBe('tracer_walk8?keys=4');
  });
});

describe('tracer looks and patches (pixel-renderer LOOKS and SheetJob.patches)', () => {
  it('renders in each of the five looks, every one a different sheet, the default one the tracer itself', () => {
    expect(getRecipe('tracer')!.params.find((p) => p.key === 'look')).toMatchObject({ kind: 'choice', default: 'sakugra_pixel', choices: LOOK_IDS });
    expect(resolveRecipe('tracer?look=sakugra_pixel').ref).toBe('tracer');
    expect(resolveRecipe('tracer?look=sakugra_pixel').run().hashes).toEqual(tracer.hashes);
    const seen = new Set<string>([tracer.hashes['walk.png']]);
    for (const id of LOOK_IDS.filter((l) => l !== 'sakugra_pixel')) {
      const ref = `tracer?look=${id}`;
      const b = resolveRecipe(ref).run();
      expect(b.telemetry.recipe).toBe(ref);
      expect(b.manifest.look).toBe(id);
      expect(validate(ExportManifest, b.manifest)).toEqual([]);
      expect(seen.has(b.hashes['walk.png']), `${id} drew the same sheet as another look`).toBe(false);
      seen.add(b.hashes['walk.png']);
      golden(`${ref}/walk.png`, b.hashes['walk.png']);
    }
    expect(seen.size).toBe(LOOK_IDS.length);
    // the outline and light parameters still act on a non-default look
    expect(resolveRecipe('tracer?look=cel_ink&outline=none').run().hashes['walk.png']).not.toBe(resolveRecipe('tracer?look=cel_ink').run().hashes['walk.png']);
  });

  it('draws the px patches into the exported sheet and keeps them in the canonical reference', () => {
    const plan = tracerPlan();
    const h1 = hashFrameScene(plan.job.scenes[1]);
    const h0 = hashFrameScene(plan.job.scenes[0]);
    // given out of order and with a repeated texel: the reference is sorted, the later write wins
    const given = `e/1/${h1}/30.50.4,30.50.9;s/0/${h0}/41.40.-1,40.40.6`;
    const r = resolveRecipe(`tracer?px=${encodeURIComponent(given)}`);
    const canonical = `s/0/${h0}/40.40.6,41.40.-1;e/1/${h1}/30.50.9`;
    expect(r.params.px).toBe(canonical);
    expect(r.ref).toBe(`tracer?px=${encodeURIComponent(canonical)}`);
    const b = r.run();
    expect(b.telemetry.recipe).toBe(r.ref);
    expect(resolveRecipe(b.telemetry.recipe).run().hashes).toEqual(b.hashes);
    const patched = decodePng(b.files['walk.png']);
    const plain = decodePng(tracer.files['walk.png']);
    const differing: string[] = [];
    for (let k = 0; k < patched.width * patched.height; k++) {
      if (patched.rgba[k * 4] !== plain.rgba[k * 4] || patched.rgba[k * 4 + 1] !== plain.rgba[k * 4 + 1] || patched.rgba[k * 4 + 2] !== plain.rgba[k * 4 + 2] || patched.rgba[k * 4 + 3] !== plain.rgba[k * 4 + 3]) differing.push(`${k % patched.width},${Math.floor(k / patched.width)}`);
    }
    // s is row 0, e is row 2; frame 1 is the second column
    expect(differing).toEqual(['40,40', '41,40', `${96 + 30},${2 * 96 + 50}`]);
    golden(`tracer?px=s0+e1/walk.png`, b.hashes['walk.png']);
    expect(() => resolveRecipe(`tracer?px=${'x'.repeat(9000)}`)).toThrow(/px/);
  });
});

describe('mocap_walk (mocap-bridge runPipeline)', () => {
  const b = runMocapWalk();

  it('is a full, valid export solved from the synthetic capture, the same bytes every run', () => {
    expect(b.dir).toBe('capsule_man/mocap_walk');
    expect(b.telemetry.recipe).toBe('mocap_walk');
    expect(validate(ExportManifest, b.manifest)).toEqual([]);
    expect(validate(ExportTelemetry, b.telemetry)).toEqual([]);
    expect([b.manifest.cell, b.manifest.columns, b.manifest.anim, b.manifest.loop]).toEqual([[96, 96], 8, 'mocap_walk', true]);
    expect(Object.keys(b.files).sort()).toEqual(['manifest.json', 'mocap_walk.png', 'mocap_walk_e.png', 'mocap_walk_n.png', 'telemetry.json']);
    expect(b.telemetry.loop).not.toBeNull();
    expect(runMocapWalk().hashes).toEqual(b.hashes);
    expect(resolveRecipe('mocap_walk').run).toBe(runMocapWalk);
    for (const name of Object.keys(b.hashes)) golden(`mocap_walk/${name}`, b.hashes[name]);
  });

  it('the capture and the key overrides are parameters: each changes the sheet and is reproduced from its reference', () => {
    const seen = new Set<string>([b.hashes['mocap_walk.png']]);
    for (const ref of ['mocap_walk?capture=noisy', 'mocap_walk?ko=pin%3A7', 'mocap_walk?ko=move%3A2%3A34', 'mocap_walk?ko=retime%3A1%3A9']) {
      const r = resolveRecipe(ref);
      expect(r.ref).toBe(ref);
      const v = r.run();
      expect(v.telemetry.recipe).toBe(ref);
      expect(validate(ExportManifest, v.manifest)).toEqual([]);
      if (ref.includes('retime')) {
        // a retime changes timing, not pixels
        expect(v.hashes['mocap_walk.png']).toBe(b.hashes['mocap_walk.png']);
        expect(v.manifest.rel_durations[1]).toBe(9);
        expect(v.hashes['manifest.json']).not.toBe(b.hashes['manifest.json']);
      } else {
        expect(seen.has(v.hashes['mocap_walk.png']), `${ref} left the sheet unchanged`).toBe(false);
        seen.add(v.hashes['mocap_walk.png']);
      }
      golden(`${ref}/manifest.json`, v.hashes['manifest.json']);
    }
    // the default run is untouched by the overridden ones (the solved capture is shared, never written to)
    expect(runMocapWalk().hashes).toEqual(b.hashes);
    expect(() => resolveRecipe('mocap_walk?ko=move%3A99%3A5').run()).toThrow(/there is no key 99/);
    expect(() => resolveRecipe('mocap_walk?ko=pin%3A7%2C')).toThrow(/bad format/);
  });
});

describe('tracer pose overrides (the ov parameter)', () => {
  it('round-trips its canonical text and keeps the last value per channel and key', () => {
    const list = [{ channel: 'knee_r', key: 2, value: -0.4 }, { channel: 'hip_l', key: 1, value: 0.5 }, { channel: 'hip_l', key: 1, value: 0.62 }, { channel: 'hip_l', key: 0, value: 1e-7 }];
    const text = formatPoseOverrides(list);
    expect(text).toBe('hip_l:0:1e-7,hip_l:1:0.62,knee_r:2:-0.4');
    expect(formatPoseOverrides(parsePoseOverrides(text))).toBe(text);
    expect(parsePoseOverrides('')).toEqual([]);
    for (const bad of ['hip_l', 'hip_l:1', 'hip_l:1:x', 'hip_l:1:9', ':1:0.1', 'hip_l:1:0.1,', 'HIP:1:0.1', 'hip_l:-1:0.1']) expect(() => parsePoseOverrides(bad), bad).toThrow();
  });

  it('writes the value at the picked key tick of a copy, and refuses unknown channels and keys', () => {
    const dense = tracerPlan().preview.dense!;
    const ticks = [0, 30, 60, 90];
    const out = applyPoseOverrides(dense, ticks, [{ channel: 'hip_l', key: 1, value: 0.9 }]);
    expect(out.channels.hip_l[30]).toBe(0.9);
    expect(dense.channels.hip_l[30]).not.toBe(0.9);
    expect(out.channels.hip_l[31]).toBe(dense.channels.hip_l[31]);
    expect(applyPoseOverrides(dense, ticks, [])).toBe(dense);
    expect(() => applyPoseOverrides(dense, ticks, [{ channel: 'tail', key: 0, value: 0 }])).toThrow(/unknown channel/);
    expect(() => applyPoseOverrides(dense, ticks, [{ channel: 'hip_l', key: 4, value: 0 }])).toThrow(/outside 0..3/);
    expect(() => resolveRecipe('tracer?ov=tail%3A0%3A0.1').run()).toThrow(/unknown channel/);
  });
});
