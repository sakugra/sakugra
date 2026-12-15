/**
 * Byte pins on the Stage 1 kernel. The tracer export is pinned outside this package
 * (fixtures/tracer + studio golden); these pins sit closer to the kernel so a refactor that
 * drifts by one texel, one depth bit or one normal bit fails here first, with the cell named.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PALETTES, RAMP_SPECS, hashFrameScene, sha256Hex, standardCamera, utf8, type ExportManifest } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { SAKUGRA_PIXEL, decideStrokeModes, exportSheet, renderCell, renderSheet, type SheetJob } from '../src/index.ts';
import { busyScene, capsuleWalk, hashCell, subdivide, walkJob } from './scenes.ts';

const golden = makeGolden(import.meta.url, './golden.kernel.json');
const FIXTURE = fileURLToPath(new URL('../../../fixtures/tracer/capsule_man/walk/', import.meta.url));
const look = SAKUGRA_PIXEL;
const ramps = RAMP_SPECS.hero;

describe('kernel byte pins: capsule walk', () => {
  const w4 = capsuleWalk(4);
  const w8 = capsuleWalk(8);

  it('the 4-key walk is the tracer: scene hashes and sheet files equal the committed fixture', () => {
    const fixture = JSON.parse(readFileSync(FIXTURE + 'manifest.json', 'utf8')) as ExportManifest;
    expect(w4.scenes.map((s) => hashFrameScene(s))).toEqual(fixture.frame_scene_sha256);
    const exp = exportSheet(walkJob(w4));
    for (const name of ['walk.png', 'walk_n.png', 'walk_e.png', 'manifest.json']) {
      expect(sha256Hex(exp.files[name]), name).toBe(sha256Hex(new Uint8Array(readFileSync(FIXTURE + name))));
    }
  });

  it('pins every buffer of every cell (4 keys and 8 keys, 8 directions)', () => {
    for (const [label, w] of [['walk4', w4], ['walk8', w8]] as const) {
      for (let dir = 0; dir < 8; dir++) {
        const modes = decideStrokeModes(w.scenes, w.camera, dir);
        golden(`${label}/modes/d${dir}`, sha256Hex(utf8(JSON.stringify([...modes]))));
        w.scenes.forEach((s, k) => golden(`${label}/k${k}/d${dir}`, hashCell(renderCell(s, w.camera, dir, look, ramps, modes))));
      }
    }
  });

  it('pins the 8-key sheet buffers and telemetry halves', () => {
    const sheet = renderSheet(walkJob(w8));
    golden('walk8/sheet/diffuse', sha256Hex(sheet.diffuseRgba));
    golden('walk8/sheet/normal', sha256Hex(sheet.normalRgba));
    golden('walk8/sheet/emission', sha256Hex(sheet.emissionRgba));
    golden('walk8/sheet/meta', sha256Hex(utf8(JSON.stringify([sheet.inkPairs, sheet.flaggedTexels, sheet.strokeModes, sheet.hasEmission]))));
  });

  it('pins a 4x denser mesh of the same figure (sub-texel triangles)', () => {
    const dense = subdivide(w8.scenes[2], 1);
    expect(dense.indices.length).toBe(w8.scenes[2].indices.length * 4);
    for (const dir of [0, 3, 6]) golden(`walk8dense/k2/d${dir}`, hashCell(renderCell(dense, w8.camera, dir, look, ramps, decideStrokeModes([dense], w8.camera, dir))));
  });
});

describe('kernel byte pins: busy synthetic figure', () => {
  const scenes = [busyScene(0), busyScene(1)];

  it('pins every cell at 96, 160 and the 48 tier', () => {
    for (const [label, cam] of [['c96', standardCamera(96)], ['c160', standardCamera(160)], ['c48', standardCamera(48, 48, 0.052)]] as const) {
      for (let dir = 0; dir < 8; dir++) {
        const modes = decideStrokeModes(scenes, cam, dir);
        golden(`busy/${label}/modes/d${dir}`, sha256Hex(utf8(JSON.stringify([...modes]))));
        scenes.forEach((s, k) => golden(`busy/${label}/k${k}/d${dir}`, hashCell(renderCell(s, cam, dir, look, ramps, modes))));
      }
    }
  });

  it('pins the exported files of a 160 px sheet', () => {
    const job: SheetJob = {
      character: 'busy',
      anim: 'pose',
      weapon: 'flail',
      camera: standardCamera(160),
      look,
      palette: PALETTES.hero,
      ramps,
      scenes,
      fps: 6,
      loop: false,
      base_tick_ms: 5,
      rel_durations: [1, 2],
      key_flags: scenes.map(() => ({ contact_l: true, contact_r: true, hit: false, smear: false })),
      seed: 7,
    };
    const exp = exportSheet(job);
    for (const name of Object.keys(exp.files).sort()) golden(`busy/export160/${name}`, sha256Hex(exp.files[name]));
  });
});
