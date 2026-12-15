import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ExportManifest, ExportTelemetry, decodePng, sha256Hex, validate } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { RECIPES, runTracer } from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.tracer.json');
const FIXTURE = fileURLToPath(new URL('../../../fixtures/tracer/capsule_man/walk/', import.meta.url));

describe('Phase 0.5 tracer bundle', () => {
  const t0 = Date.now();
  const bundle = runTracer();
  const ms = Date.now() - t0;

  it('is registered as a recipe and produces the five export files', () => {
    expect(RECIPES.tracer).toBe(runTracer);
    expect(bundle.dir).toBe('capsule_man/walk');
    expect(Object.keys(bundle.files).sort()).toEqual(['manifest.json', 'telemetry.json', 'walk.png', 'walk_e.png', 'walk_n.png']);
    expect(validate(ExportManifest, bundle.manifest)).toEqual([]);
    expect(validate(ExportTelemetry, bundle.telemetry)).toEqual([]);
    expect(ms).toBeLessThan(5000);
  });

  it('is an 8-row, 4-key, 96 px sheet set with matching hashes in the manifest', () => {
    const m = bundle.manifest;
    expect([m.cell, m.columns, m.loop, m.palette]).toEqual([[96, 96], 4, true, 'hero']);
    for (const ref of [m.files.diffuse, m.files.normal!, m.files.emission!]) {
      expect(sha256Hex(bundle.files[ref.path])).toBe(ref.sha256);
      const im = decodePng(bundle.files[ref.path]);
      expect([im.width, im.height]).toEqual([384, 768]);
    }
    for (const name of ['root', 'head_top', 'hand_r', 'hand_l', 'weapon_tip', 'foot_l', 'foot_r', 'hurtbox']) {
      expect(m.anchors[name], name).toBeDefined();
      expect(m.anchors[name].length).toBe(8);
    }
  });

  it('runs twice to the same bytes', () => {
    expect(runTracer().hashes).toEqual(bundle.hashes);
  });

  it('matches the pinned golden hashes', () => {
    for (const name of Object.keys(bundle.hashes)) golden(`tracer/${name}`, bundle.hashes[name]);
  });

  it('matches the committed golden fixture files byte for byte', () => {
    expect(existsSync(FIXTURE), 'fixtures/tracer is missing: run node packages/studio-app/src/cli.ts export tracer --out fixtures/tracer').toBe(true);
    const onDisk = readdirSync(FIXTURE).filter((f) => f !== 'gate_report.json').sort();
    expect(onDisk).toEqual(Object.keys(bundle.files).sort());
    for (const name of onDisk) expect(sha256Hex(new Uint8Array(readFileSync(FIXTURE + name))), name).toBe(bundle.hashes[name]);
  });
});
