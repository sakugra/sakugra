import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as c from '../src/index.ts';
import { makeGolden } from './golden.ts';
import * as fx from './fixtures.ts';

const golden = makeGolden(import.meta.url, './golden.schemas.json');
const ok = <T>(s: c.Schema<T>, v: unknown): void => expect(c.validate(s, v)).toEqual([]);
const bad = <T>(s: c.Schema<T>, v: unknown, re: RegExp): void => expect(c.validate(s, v).join('\n')).toMatch(re);
const clone = <T>(v: T): T => structuredClone(v);

describe('SCHEMA_VERSION conformance', () => {
  it('is the v2.0 contract plus the 2.1.0, 2.2.0, and 2.3.0 additions', () => {
    expect(c.SCHEMA_VERSION).toBe('2.3.0');
    expect(c.DIRS_8).toEqual(['s', 'se', 'e', 'ne', 'n', 'nw', 'w', 'sw']);
    expect(c.DIR_YAW_DEG).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    expect(c.BASE_TICK_MS).toBe(5);
    expect(c.METRES_PER_TEXEL_96).toBe(0.026);
    expect(c.HUMANOID_BONES.length).toBe(23);
    expect(c.GATE_NAMES.length).toBe(8);
  });

  it('CONTRACT_CHANGES.md records the current version', () => {
    const text = readFileSync(fileURLToPath(new URL('../../../CONTRACT_CHANGES.md', import.meta.url)), 'utf8');
    expect(text).toContain(`## ${c.SCHEMA_VERSION}`);
  });

  it('the validator surface is pinned (changing a schema must bump the version and this hash)', () => {
    const src = ['schemas.ts', 'frameScene.ts', 'camera.ts'].map((f) => readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')).join('\n');
    golden(`contract-source@${c.SCHEMA_VERSION}`, c.sha256Hex(c.utf8(src)));
  });
});

describe('every contract schema accepts its fixture and rejects violations', () => {
  it('CameraSpec', () => {
    ok(c.CameraSpec, c.standardCamera(96));
    ok(c.CameraSpec, c.standardCamera(160));
    for (const n of [80, 64, 48]) ok(c.CameraSpec, c.standardCamera(n));
    expect(c.standardCamera(96)).toEqual({ cell_w: 96, cell_h: 96, origin_px: [48, 78], ground_y_px: 79, metres_per_texel: 0.026, phi_deg: 0 });
    expect(c.standardCamera(160).origin_px).toEqual([80, 110]);
    expect(c.standardCamera(160).ground_y_px).toBe(111);
    bad(c.CameraSpec, { ...c.standardCamera(96), cell_w: 95 }, /even/);
    bad(c.CameraSpec, { ...c.standardCamera(96), metres_per_texel: 0 }, /must be > 0/);
    bad(c.CameraSpec, { ...c.standardCamera(96), extra: 1 }, /unknown key/);
  });

  it('SkeletonSpec and RigPreset', () => {
    ok(c.SkeletonSpec, fx.skeleton);
    ok(c.RigPreset, fx.rigPreset);
    const s = clone(fx.skeleton);
    s.bones[1].parent = 'Nope';
    bad(c.SkeletonSpec, s, /parent Nope must be declared first/);
    const s2 = clone(fx.skeleton);
    s2.bones[1].rest_rot = [0, 0, 0, 2];
    bad(c.SkeletonSpec, s2, /not unit/);
    const s3 = clone(fx.skeleton);
    s3.sockets[0].name = 'hand';
    bad(c.SkeletonSpec, s3, /does not match/);
    const r = clone(fx.rigPreset);
    r.tubes[0].rings.length = 1;
    bad(c.RigPreset, r, /length 1 < 2/);
  });

  it('WeaponSpec (with StrokeSpec, EmissionSpec, SmearSpec, HaloOrbitSpec)', () => {
    ok(c.WeaponSpec, fx.weapon);
    const w = clone(fx.weapon);
    w.shafts[0].width_px = 9;
    bad(c.WeaponSpec, w, /> max 4/);
    const w2 = clone(fx.weapon);
    w2.halo!.precession_turns_per_loop = 0;
    bad(c.WeaponSpec, w2, /< min 1/);
    const w3 = clone(fx.weapon) as Record<string, unknown>;
    w3.scabbard = {};
    bad(c.WeaponSpec, w3, /scabbard: unknown key/);
  });

  it('MotionClip', () => {
    ok(c.MotionClip, fx.motionClip);
    const m1 = clone(fx.motionClip);
    m1.keys[1].t_ms = 151;
    bad(c.MotionClip, m1, /base_tick_ms/);
    const m2 = clone(fx.motionClip);
    m2.keys[1].rot[0] = c.qNeg(m2.keys[1].rot[0] as c.Quat);
    m2.keys[0].rot[0] = [0, 0, 0, 1];
    m2.keys[1].rot[0] = [0, 0, 0, -1];
    bad(c.MotionClip, m2, /hemisphere/);
    const m3 = clone(fx.motionClip);
    m3.keys[3].t_ms = 600;
    bad(c.MotionClip, m3, /less than one period/);
    const m4 = clone(fx.motionClip);
    m4.keys[2].rel_duration = 0;
    bad(c.MotionClip, m4, /< min 1/);
    const m5 = clone(fx.motionClip);
    m5.keys[2].root_texels = [0.5, 0, 0];
    bad(c.MotionClip, m5, /expected integer/);
  });

  it('PosedRigTrack', () => {
    ok(c.PosedRigTrack, fx.posedTrack);
    bad(c.PosedRigTrack, { ...fx.posedTrack, pos: new Float64Array(9) }, /wrong length/);
    bad(c.PosedRigTrack, { ...fx.posedTrack, pos: Array.from(fx.posedTrack.pos) }, /expected Float64Array/);
    bad(c.PosedRigTrack, { ...fx.posedTrack, tick_ms: 7 }, /period_ms must equal/);
  });

  it('ClothSpec and ClothBake', () => {
    ok(c.ClothSpec, fx.clothSpec);
    ok(c.ClothBake, fx.clothBake);
    bad(c.ClothSpec, { ...fx.clothSpec, cols: 3 }, /one entry per column|cols = 2/);
    bad(c.ClothSpec, { ...fx.clothSpec, collision: { margin_texels: 0.25, friction: 0.3 } }, /< min 0.5/);
    bad(c.ClothSpec, { ...fx.clothSpec, compliance: 1e-6 }, /compliance: unknown key/);
    bad(c.ClothBake, { ...fx.clothBake, n_keys: 5 }, /wrong length/);
  });

  it('PaletteSpec, RampSpec, LookSpec, PixelPatch', () => {
    ok(c.LookSpec, fx.look);
    ok(c.PixelPatch, fx.pixelPatch);
    bad(c.PaletteSpec, { id: 'x', colors: ['000000', '000000'] }, /duplicate/);
    bad(c.PaletteSpec, { id: 'x', colors: ['000000', 'FFFFFF'] }, /does not match/);
    bad(c.LookSpec, { ...fx.look, shading_mode: 'lit' }, /expected one of/);
    bad(c.LookSpec, { ...fx.look, class_weights: [1, 2] }, /expected 9/);
    bad(c.PixelPatch, { ...fx.pixelPatch, geometry_hash: 'abc' }, /does not match/);
  });

  it('ExportManifest', () => {
    ok(c.ExportManifest, fx.manifest);
    bad(c.ExportManifest, { ...fx.manifest, rows: ['s', 'se', 'e', 'ne', 'n', 'sw', 'w', 'nw'] }, /rows must equal DIRS_8/);
    bad(c.ExportManifest, { ...fx.manifest, rel_durations: [1] }, /rel_durations length/);
    bad(c.ExportManifest, { ...fx.manifest, schema_version: '1.0.0' }, /expected one of/);
    bad(c.ExportManifest, { ...fx.manifest, tres: 'x.tres' }, /tres: unknown key/);
  });

  it('GateReport', () => {
    ok(c.GateReport, fx.gateReport);
    const g = clone(fx.gateReport);
    g.gates[0].status = 'fail';
    bad(c.GateReport, g, /fail needs at least one failure/);
    g.gates[0].failures = ['row 3 is off the palette'];
    bad(c.GateReport, g, /pass must be true exactly/);
    g.pass = false;
    ok(c.GateReport, g);
    const g2 = clone(fx.gateReport);
    g2.gates[0].name = 'motion_8dir';
    bad(c.GateReport, g2, /must be named stripcheck_rows/);
  });

  it('ExportTelemetry', () => {
    ok(c.ExportTelemetry, fx.telemetry);
    ok(c.ExportTelemetry, { ...fx.telemetry, loop: null });
    bad(c.ExportTelemetry, { ...fx.telemetry, motion_n_min: 0 }, /motion_n_min/);
    bad(c.ExportTelemetry, { ...fx.telemetry, stroke_modes: { '1': ['mesh'] } }, /stroke_modes/);
    bad(c.ExportTelemetry, { ...fx.telemetry, flagged_texels: [[0, 0, -1, 4]] }, /flagged_texels/);
    const t = clone(fx.telemetry);
    t.loop!.frame0_after_T_sha256.pop();
    bad(c.ExportTelemetry, t, /frame0_after_T_sha256/);
    bad(c.ExportTelemetry, { ...fx.telemetry, notes: 'x' }, /notes: unknown key/);
  });

  it('2.1.0 additions are optional, validated, and leave every 2.0.0 object valid', () => {
    // ClothSpec: the five solver fields.
    ok(c.ClothSpec, { ...fx.clothSpec, spring_zeta: 0.12, hem_flare: 0.3, separation: { group: 'scarf', distance_m: 0.02, k: 40 }, cross_bend_k: 2, row_curve: 1 });
    bad(c.ClothSpec, { ...fx.clothSpec, spring_zeta: 3 }, /spring_zeta/);
    bad(c.ClothSpec, { ...fx.clothSpec, hem_flare: -1 }, /hem_flare/);
    bad(c.ClothSpec, { ...fx.clothSpec, separation: { group: 'scarf', distance_m: 0, k: 40 } }, /distance_m/);
    // ExportManifest.weapons: a weapon set, first entry = weapon.
    ok(c.ExportManifest, { ...fx.manifest, weapon: 'jane_blade_moon', weapons: ['jane_blade_moon', 'jane_blade_sun'] });
    bad(c.ExportManifest, { ...fx.manifest, weapon: null, weapons: ['a_blade'] }, /weapons\[0\] must equal weapon/);
    bad(c.ExportManifest, { ...fx.manifest, weapon: 'b_blade', weapons: ['a_blade', 'b_blade'] }, /weapons\[0\] must equal weapon/);
    bad(c.ExportManifest, { ...fx.manifest, weapon: 'a_blade', weapons: [] }, /weapons/);
    // ExportTelemetry: extended cloth block, halo clearance, occluded emitter cells.
    const t = clone(fx.telemetry);
    Object.assign(t.cloth[0], { periodic: true, converged: true, total_cycles: 20, damping_raises: 0, unsettled_substeps: 0, max_stretch_ratio: 1.02, contacts: 4 });
    t.halo = { ball_gap_m: 0.21, chain_gap_m: 0.12, required_m: 0.05 };
    t.occluded_emitter_cells = [[4, 1]];
    ok(c.ExportTelemetry, t);
    bad(c.ExportTelemetry, { ...t, halo: { ball_gap_m: 0.2, chain_gap_m: 0.1 } }, /required_m/);
    bad(c.ExportTelemetry, { ...t, occluded_emitter_cells: [[8, 0]] }, /occluded_emitter_cells/);
    const u = clone(t);
    (u.cloth[0] as Record<string, unknown>).converged = 'yes';
    bad(c.ExportTelemetry, u, /converged/);
  });

  it('LIGHT_SWEEP is the 16-angle unit circle', () => {
    expect(c.LIGHT_SWEEP.cos.length).toBe(c.LIGHT_SWEEP.angles);
    for (let k = 0; k < 16; k++) {
      expect(Math.abs(c.LIGHT_SWEEP.cos[k] - Math.cos((k * Math.PI) / 8))).toBeLessThan(1e-15);
      expect(Math.abs(c.LIGHT_SWEEP.cos[(k + 12) % 16] - Math.sin((k * Math.PI) / 8))).toBeLessThan(1e-15);
    }
  });

  it('2.2.0 FACE_TRIANGLES_852 is a coherently oriented 852-triangle 2-manifold and new schemas validate', () => {
    expect(c.FACE_TRIANGLES_852.length).toBe(852 * 3);
    expect(c.FACE_OVAL_LOOP.length).toBe(36);
    expect(c.FACE_INNER_MOUTH_LOOP.length).toBe(20);
    expect(c.FACE_LEFT_EYE_LOOP.length).toBe(16);
    expect(c.FACE_RIGHT_EYE_LOOP.length).toBe(16);
    const dir = new Set<string>();
    const undir = new Map<string, number>();
    let posArea = 0;
    for (let i = 0; i < c.FACE_TRIANGLES_852.length; i += 3) {
      const a = c.FACE_TRIANGLES_852[i], b = c.FACE_TRIANGLES_852[i + 1], d = c.FACE_TRIANGLES_852[i + 2];
      const area2 =
        (c.FACE_CANONICAL_XY[b * 2] - c.FACE_CANONICAL_XY[a * 2]) * (c.FACE_CANONICAL_XY[d * 2 + 1] - c.FACE_CANONICAL_XY[a * 2 + 1]) -
        (c.FACE_CANONICAL_XY[b * 2 + 1] - c.FACE_CANONICAL_XY[a * 2 + 1]) * (c.FACE_CANONICAL_XY[d * 2] - c.FACE_CANONICAL_XY[a * 2]);
      if (area2 > 0) posArea++;
      for (const [p, q] of [[a, b], [b, d], [d, a]]) {
        expect(dir.has(`${p}>${q}`)).toBe(false);
        dir.add(`${p}>${q}`);
        const uk = p < q ? `${p}:${q}` : `${q}:${p}`;
        undir.set(uk, (undir.get(uk) ?? 0) + 1);
      }
    }
    expect(posArea).toBe(852);
    expect([...undir.values()].filter((n) => n > 2).length).toBe(0);

    ok(c.LookSpec, { ...fx.look, style: 'dore_woodcut' });
    ok(c.LookSpec, { ...fx.look, style: 'maritime_stipple' });
    ok(c.WeaponSpec, { ...fx.weapon, halo: { ...fx.weapon.halo!, tail_orb_radius_m: 0.055, star_spikes: 6 } });
    ok(c.ExportTelemetry, {
      ...fx.telemetry,
      critique: { weapon_width_8dir_min_px: 2.3, vtaper_lat_to_waist_ratio: 1.95, silhouette_negative_space_px: 44, portrait_chiaroscuro_score: 0.78 },
    });
    ok(c.AudioAnalysisSpec, {
      duration: 16.2,
      waveformHz: 160,
      waveform: [0.1, 0.8],
      envelopes: { fps: 60, sub: [0.2, 0.5], snare: [0.0, 0.9], pad: [0.4, 0.3] },
      transients: [{ t: 1.48, strength: 0.92, kind: 'chop_burst' }],
    });
    const H = 'cd'.repeat(32);
    ok(c.PortraitManifest, {
      schema_version: c.SCHEMA_VERSION,
      generator: 'sakugra',
      kind: 'portrait',
      character: 'hero_vagabond',
      cell: [96, 96],
      bust_cell: [180, 216],
      strip_cell: [56, 56],
      strip_grid: [4, 2],
      look: 'dore_woodcut',
      palette: 'hero',
      ramp: 'skin',
      face: { source: 'canonical_sculpt', seed: 1, relief: 1.1, yaw_deg: 18, pitch_deg: -4, roll_deg: 0, mocap_blend: 0.25, cheek_hollow: 0.65, brow_veil: 0.55, jaw_stubble: 0.45, cranium_hair: true, bayer_neck_fade: true },
      geometry_hash: H,
      opaque_texels: 3200,
      border_texels: 0,
      landmarks_outside: 0,
      chiaroscuro_score: 0.82,
      files: { diffuse: { path: 'portrait.png', sha256: H }, bust: { path: 'hero_bust.png', sha256: H }, talk_strip: { path: 'hero.png', sha256: H } },
    });
    ok(c.StageSceneDoc, {
      schema_version: c.SCHEMA_VERSION,
      slug: 'sanctuary_cut',
      title: 'SANCTUARY // 196 BPM',
      bpm: 196,
      fps: 60,
      duration: 8.0,
      aspect: '16:9',
      audioFile: 'audio.wav',
      cameras: [{ id: 'cam_1', name: 'Close', position: [0.9, 1.4, 2.7], target: [0, 1.0, 0], fov: 45, handheldShake: 0.2, rollDeg: -1.5 }],
      cameraCuts: [{ id: 'cut_1', start: 0, end: 8.0, cameraId: 'cam_1', transition: 'HARD_CUT', label: 'Act I' }],
      actors: [{ id: 'act_geoff', name: 'Hero', renderMode: 'SAKUGRA_ACTOR', character: 'hero_vagabond', weapon: 'moon_greatsword', scale: 1, position: [0, 0, 0], rotation: [0, 0, 0], accentHex: 'ff4858', clips: [{ id: 'c1', stateOrClip: 'crystal_slash', start: 0, duration: 2, inOffset: 0, speed: 1, loop: false }] }],
      props: [{ id: 'prop_vessel', name: 'Vessel', kind: 'SHATTER_VESSEL', position: [0.2, 0, 0.5], rotation: [0, 0, 0], scale: 1, accentHex: 'ff4858', triggerTime: 1.48, shardCount: 38, impulse: 3.8, seed: 14809 }],
      fxRack: { bypassRaw: false, causalPrerollFrames: 12, params: { xeroxAmount: { base: 0.4, modSource: 'snare', modDepth: 0.3 } }, curves: { xeroxAmount: [{ t: 0, v: 0.2 }, { t: 4, v: 0.8 }] } },
    });
    bad(c.StageSceneDoc, {
      schema_version: c.SCHEMA_VERSION,
      slug: 'bad_cam',
      title: 'Bad',
      bpm: 120,
      fps: 60,
      duration: 4,
      aspect: '16:9',
      cameras: [{ id: 'cam_1', name: 'Close', position: [0, 1, 2], target: [0, 1, 0], fov: 45, handheldShake: 0, rollDeg: 0 }],
      cameraCuts: [{ id: 'cut_1', start: 0, end: 4, cameraId: 'missing_cam', transition: 'HARD_CUT', label: 'Act I' }],
      actors: [],
      props: [],
      fxRack: { bypassRaw: false, causalPrerollFrames: 12, params: {}, curves: {} },
    }, /unknown camera missing_cam/);
  });
});

describe('camera projection law', () => {
  const cam = c.standardCamera(96);
  it('maps the world origin to the symmetry line and the ground line', () => {
    for (let d = 0; d < 8; d++) {
      const p = c.projectPoint(cam, c.cameraBasis(cam, d), [0, 0, 0]);
      expect(p[0]).toBe(48);
      expect(p[1]).toBe(80);
      expect(p[2]).toBe(0);
    }
  });
  it('faces: +Z reads as toward the viewer for s, screen-right for e, away for n, screen-left for w', () => {
    const z: c.Vec3 = [0, 0, 0.26];
    const P = (d: c.Dir): number[] => c.projectPoint(cam, c.cameraBasis(cam, d), z);
    expect(P('s')).toEqual([48, 80, 10]);
    expect(P('e')[0]).toBeCloseTo(58, 12);
    expect(P('n')[2]).toBeCloseTo(-10, 12);
    expect(P('w')[0]).toBeCloseTo(38, 12);
    expect(P('se')[0]).toBeGreaterThan(48);
    expect(P('se')[2]).toBeGreaterThan(0);
    expect(P('nw')[0]).toBeLessThan(48);
    // +X is the character's left: it appears on screen right when facing the viewer.
    expect(c.projectPoint(cam, c.cameraBasis(cam, 's'), [0.26, 0, 0])[0]).toBe(58);
    // 1.82 m tall figure spans 70 texels above the ground line.
    expect(c.projectPoint(cam, c.cameraBasis(cam, 's'), [0, 1.82, 0])[1]).toBeCloseTo(10, 9);
  });
  it('bases are orthonormal and right-handed, with and without pitch', () => {
    for (const phi of [0, 20]) {
      for (let d = 0; d < 8; d++) {
        const b = c.cameraBasis({ ...cam, phi_deg: phi }, d);
        expect(c.vDist(c.vCross(b.right, b.up), b.toward)).toBeLessThan(1e-15);
        expect(Math.abs(c.vLen(b.up) - 1)).toBeLessThan(1e-15);
      }
    }
  });
});

describe('FrameScene binary packet', () => {
  it('builder output validates, round-trips byte-for-byte, and hashes stably', () => {
    const s = fx.frameScene();
    expect(c.validateFrameScene(s)).toEqual([]);
    const bytes = c.serializeFrameScene(s);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('CFFS');
    const back = c.deserializeFrameScene(bytes);
    expect(Buffer.compare(Buffer.from(c.serializeFrameScene(back)), Buffer.from(bytes))).toBe(0);
    expect(back.positions).toEqual(s.positions);
    expect(back.triPartId).toEqual(s.triPartId);
    expect(back.anchorData).toEqual(s.anchorData);
    expect(c.hashFrameScene(back)).toBe(c.hashFrameScene(s));
    golden('frameScene.fixture', c.hashFrameScene(s));
  });
  it('is little-endian on disk regardless of host order', () => {
    const bytes = c.serializeFrameScene(fx.frameScene());
    const dv = new DataView(bytes.buffer);
    expect(dv.getUint32(16, true)).toBe(4); // vertex count
    expect(dv.getFloat64(36, true)).toBe(-0.1); // first position x
    expect(bytes[4]).toBe(c.FRAME_SCENE_VERSION);
  });
  it('catches injected violations', () => {
    const s = fx.frameScene();
    s.indices[0] = 99;
    expect(c.validateFrameScene(s).join()).toMatch(/out of range/);
    const s2 = fx.frameScene();
    s2.normals[0] = 0.5;
    expect(c.validateFrameScene(s2).join()).toMatch(/not unit/);
    const s3 = fx.frameScene();
    s3.positions[2] = NaN;
    expect(c.validateFrameScene(s3).join()).toMatch(/not finite/);
    const s4 = { ...fx.frameScene(), triMaterialId: new Uint8Array(1) };
    expect(c.validateFrameScene(s4).join()).toMatch(/triMaterialId: length/);
    const bytes = c.serializeFrameScene(fx.frameScene());
    expect(() => c.deserializeFrameScene(bytes.slice(0, bytes.length - 3))).toThrow(/truncated/);
    const changed = fx.frameScene();
    changed.positions[0] += 1e-12;
    expect(c.hashFrameScene(changed)).not.toBe(c.hashFrameScene(fx.frameScene()));
  });
});

describe('cast palettes', () => {
  const dir = fileURLToPath(new URL('../palettes/', import.meta.url));
  it('ships the six required palettes as .hex files identical to the embedded copies', () => {
    expect(c.PALETTE_IDS).toEqual(['hero', 'sage', 'jane', 'scout', 'smith', 'drowned']);
    expect(readdirSync(dir).sort()).toEqual(c.PALETTE_IDS.map((p) => `${p}.hex`).sort());
    for (const id of c.PALETTE_IDS) {
      const text = readFileSync(dir + `${id}.hex`, 'utf8');
      expect(c.parseHex(text)).toEqual(c.PALETTES[id].colors);
      expect(text).toBe(c.formatHex(c.PALETTES[id].colors));
      expect(c.paletteFromHex(id, text)).toEqual(c.PALETTES[id]);
    }
  });
  it('every RampSpec is valid against its palette: on-palette, strictly rising luma', () => {
    for (const id of c.PALETTE_IDS) {
      ok(c.PaletteSpec, c.PALETTES[id]);
      ok(c.RampSpec, c.RAMP_SPECS[id]);
      expect(c.validateRampSpec(c.RAMP_SPECS[id], c.PALETTES[id])).toEqual([]);
      expect(c.PALETTES[id].colors[c.RAMP_SPECS[id].outline]).toBe('000000');
    }
    const broken = structuredClone(c.RAMP_SPECS.hero);
    broken.ramps[0].indices.reverse();
    expect(c.validateRampSpec(broken, c.PALETTES.hero).join()).toMatch(/luma must rise/);
    broken.ramps[1].indices[0] = 200;
    expect(c.validateRampSpec(broken, c.PALETTES.hero).join()).toMatch(/off the palette/);
    expect(c.validateRampSpec(c.RAMP_SPECS.jane, c.PALETTES.hero).join()).toMatch(/targets palette/);
  });
  it('hero extends artkit hero.hex without reordering it, and adds the living-light ramps', () => {
    const g = c.PALETTES.hero.colors;
    expect(c.HERO_BASE_COUNT).toBe(52);
    const artkit = fileURLToPath(new URL('../../../../harness-dev/artkit/palettes/hero.hex', import.meta.url));
    if (existsSync(artkit)) expect(c.parseHex(readFileSync(artkit, 'utf8'))).toEqual(g.slice(0, 52));
    const names = c.RAMP_SPECS.hero.ramps.map((r) => r.name);
    expect(names).toContain('moon_silver');
    expect(names).toContain('heaven_gold');
    expect(c.RAMP_SPECS.hero.ramps[c.materialId(c.RAMP_SPECS.hero, 'moon_silver')].emissive).toBe(true);
    for (const t of c.FLOOR_TONES) expect(g).toContain(t);
    golden('palettes.all', c.sha256Hex(c.utf8(c.PALETTE_IDS.map((id) => c.formatHex(c.PALETTES[id].colors)).join('|'))));
  });
});
