import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CINEMA_SEQUENCE_SCHEMA_VERSION,
  CINEMA_TRANSITIONS,
  STYLE_CARTRIDGES,
  encodePng,
  resolveSequenceCartridgeCode,
  sha256Hex,
  validateCinemaSequenceDoc,
  type CinemaAudioSignalEnvelope,
  type CinemaSequenceDoc,
  type CinemaTransitionKind,
} from '@sakugra/contracts';
import {
  CinemaSequenceShotCache,
  applyCinemaSequenceTransition,
  createCinemaSequenceCompiler,
  renderCinemaSequenceFrame,
} from '../src/film/cinemaSequenceCompiler.ts';

function makeAudioEnvelopes(totalFrames: number): CinemaAudioSignalEnvelope {
  const subBass = new Array<number>(totalFrames);
  const transient = new Array<number>(totalFrames);
  const rms = new Array<number>(totalFrames);
  const beatPhase = new Array<number>(totalFrames);
  for (let f = 0; f < totalFrames; f++) {
    const phase = (f % 30) / 30;
    beatPhase[f] = phase;
    subBass[f] = phase < 0.25 ? 0.92 : 0.22;
    transient[f] = f % 30 === 0 ? 0.96 : 0.08;
    rms[f] = 0.45 + 0.35 * (1 - phase);
  }
  return { fps: 60, totalFrames, subBass, transient, rms, beatPhase };
}

function countNonZeroBytes(buf: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] !== 0) c++;
  return c;
}

function makeFiveBackendDoc(): CinemaSequenceDoc {
  return {
    schema_version: CINEMA_SEQUENCE_SCHEMA_VERSION,
    id: 'seq_core_five_backends',
    slug: 'seq-core-five-backends',
    title: 'Sakugra Five Backend Proof',
    seed: 7331,
    fps: 60,
    width: 160,
    height: 120,
    durationFrames: 300,
    aspect: '16:9',
    soundBrief: {
      emotionalArc: 'silent bronze breaks into luminous print',
      heroSounds: [
        { name: 'Sub Impact', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'drop sub' },
        { name: 'Body Thump', vaultAssetId: 'audio.foley.landing_thump', role: 'impact weight' },
      ],
      climaxDropFrame: 210,
      sonicCartridgeId: 'S-D1',
      gate9Profile: 'cinematic_impact',
      pullSheetSpecs: [
        { need: 'impact:sub_drop' },
        { need: 'foley:landing_thump' },
        { need: 'foley:brush_swatter' },
        { need: 'ir:stone_room' },
        { need: 'hero:custom_sigil', bespoke: true },
      ],
    },
    beatGrid: { bpm: 120, timeSigNumerator: 4, climaxDropFrame: 210 },
    shots: [
      {
        id: 'shot_00_blender',
        label: 'Clay Breakdown',
        fromFrame: 0,
        toFrame: 59,
        source: { backend: 'blender_aov', engine: 'BLENDER_EEVEE', showClayBreakdown: true, claySplitFrac: 0.45 },
        cartridgeId: 'B06',
        accentCartridgeIds: ['C15'],
        transition: { kind: 'HARD_CUT' },
        takeB: { cartridgeId: 'E23', detail: 72, grit: 8 },
      },
      {
        id: 'shot_01_unified',
        label: 'Unified SDF Totem',
        fromFrame: 60,
        toFrame: 119,
        source: {
          backend: 'unified_scene',
          syncCameraTrack: true,
          assets: [
            {
              assetId: 'sdf_orb',
              kind: 'sdf_prop',
              sdfRecipe: {
                id: 'sculpt_orb',
                resolution: 20,
                bounds: [[-0.85, -0.85, -0.85], [0.85, 0.85, 0.85]],
                root: {
                  op: 'bevel_edges',
                  radius: 0.08,
                  children: [
                    { op: 'rrect_prism', halfSize: [0.42, 0.42, 0.42], cornerRadius: 0.18, material: 2 },
                    { op: 'cylinder', radius: 0.24, height: 1.05, sides: 8, material: 3 },
                  ],
                },
              },
            },
          ],
          scene: {
            schema: 'sakugra.scene/4.0',
            id: 'unified_sdf_shot',
            backgroundHex: '#151412',
            nodes: [
              { kind: 'primitive', id: 'plinth', shape: 'box', pos: [0, 0.2, 0], size: [1.4, 0.4, 1.4], material: { baseToneHex: '#8C8478', partId: 1 } },
              { kind: 'mesh_asset', id: 'hero_sdf', assetId: 'sdf_orb', pos: [0, 1.05, 0], scale: 1.0, material: { baseToneHex: '#DED6C8', partId: 2 } },
            ],
          },
        },
        cartridgeId: 'E23',
        accentCartridgeIds: ['F29'],
        heroReveal: true,
        camera: {
          settleHoldFrames: 5,
          keyframes: [
            { frame: 0, pos: [-1.4, 1.5, 4.6], target: [0, 0.9, 0], fovDeg: 45 },
            { frame: 28, pos: [0.3, 1.6, 3.8], target: [0, 0.95, 0], fovDeg: 42 },
            { frame: 54, pos: [0.1, 1.25, 3.1], target: [0, 0.95, 0], fovDeg: 38 },
          ],
        },
        transition: { kind: 'WHIP_BLUR', durationFrames: 8 },
        takeB: { cartridgeId: 'A01', detail: 75 },
      },
      {
        id: 'shot_02_eval',
        label: 'Eval Arc Script',
        fromFrame: 120,
        toFrame: 179,
        source: {
          backend: 'eval_script',
          seed: 909,
          code: [
            'export function buildFrame(t, frame, ctx) {',
            '  const s = ctx.scene.bg("#16171C", "#242834");',
            '  const lift = (ctx.audio && ctx.audio.subBass ? ctx.audio.subBass : 0) * 0.2;',
            '  s.addSphere({ id: "orb", pos: [sakugra.detMath.sin(t * 2.5) * 0.5, 0.95 + lift, 0], radius: 0.52, color: "#E6DED0", partId: 2 });',
            '  s.addTorus({ id: "halo", pos: [0, 0.95, 0], radius: 0.95, innerRadius: 0.08, rotDeg: [55, frame * 2, 0], color: "#D6361F", partId: 4 });',
            '  return s;',
            '}',
          ].join('\n'),
        },
        cartridgeId: 'C11',
        motionProfile: 'web_ui',
        transition: { kind: 'HARD_CUT' },
      },
      {
        id: 'shot_03_rig',
        label: 'Shinobi Verlet Cloth',
        fromFrame: 180,
        toFrame: 239,
        source: {
          backend: 'rig_cloth',
          rigPreset: 'shadow_shinobi',
          clipId: 'iaijutsu_unsheathe_slash',
          clothPreset: 'scarf_obi',
          windVec: [-0.5, 0.1, -1.4],
          lipSyncPhrase: 'sakugra zero ai',
        },
        cartridgeId: 'E25',
        accentCartridgeIds: ['D19'],
        heroReveal: true,
        camera: {
          settleHoldFrames: 4,
          keyframes: [
            { frame: 0, pos: [-1.4, 1.35, 3.6], target: [0, 0.95, 0], fovDeg: 42 },
            { frame: 55, pos: [0.8, 1.25, 3.0], target: [0, 0.95, 0], fovDeg: 38 },
          ],
        },
        transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 10 },
      },
      {
        id: 'shot_04_proof',
        label: 'Provenance Plate',
        fromFrame: 240,
        toFrame: 299,
        source: {
          backend: 'proof_plate',
          mode: 'provenance_plate',
          title: 'SAKUGRA',
          showSeal: true,
          showSha256: true,
          showC2pa: true,
          sourceShotId: 'shot_01_unified',
        },
        cartridgeId: 'B10',
        motionProfile: 'proof_still',
        heroReveal: true,
        camera: {
          settleHoldFrames: 6,
          keyframes: [{ frame: 0, pos: [0, 0, 3], target: [0, 0, 0], fovDeg: 40 }],
        },
        transition: { kind: 'AOV_PEEL', durationFrames: 10, wipeAxis: 'x' },
      },
    ],
    hitMarkers: [
      { id: 'hm_vac', frame: 201, kind: 'silence_vacuum', vacuumMs: 150, communicates: 'breath held before impact' },
      { id: 'hm_drop', frame: 210, kind: 'hero_impact', vacuumMs: 150, communicates: 'climax proof strike' },
    ],
    signalCoupling: [
      { id: 'sc_rim', source: 'sub_bass', target: 'rim_light', gain: 0.45, shotIds: ['shot_01_unified', 'shot_03_rig'] },
      { id: 'sc_cam', source: 'transient', target: 'camera_impulse', gain: 0.35, shotIds: ['shot_01_unified'] },
      { id: 'sc_grit', source: 'rms', target: 'grit', gain: 0.25, shotIds: ['shot_01_unified'] },
    ],
  };
}

describe('Sakugra v4.1 Multi-Shot Cinema Sequencer Slice 1 (seq-core)', () => {
  it('renders all 5 backends with valid RGBA + Base Tone / Normals / Shadow / partIds and ai_generated_pixels: 0', async () => {
    const doc = makeFiveBackendDoc();
    expect(validateCinemaSequenceDoc(doc).ok).toBe(true);
    const envs = makeAudioEnvelopes(doc.durationFrames);
    const sampleFrames = [12, 80, 140, 200, 260];
    const expectedBackends = ['blender_aov', 'unified_scene', 'eval_script', 'rig_cloth', 'proof_plate'] as const;

    for (let i = 0; i < sampleFrames.length; i++) {
      const p = await renderCinemaSequenceFrame(doc, sampleFrames[i], { audioEnvelopes: envs });
      expect(p.backend).toBe(expectedBackends[i]);
      expect(p.width).toBe(doc.width);
      expect(p.height).toBe(doc.height);
      expect(p.ai_generated_pixels).toBe(0);
      expect(p.finalRgba.length).toBe(doc.width * doc.height * 4);
      expect(p.baseToneRgba.length).toBe(doc.width * doc.height * 4);
      expect(p.normalRgba.length).toBe(doc.width * doc.height * 4);
      expect(p.shadowMask.length).toBe(doc.width * doc.height);
      expect(p.partIds.length).toBe(doc.width * doc.height);
      expect(countNonZeroBytes(p.finalRgba)).toBeGreaterThan(1000);
      expect(countNonZeroBytes(p.baseToneRgba)).toBeGreaterThan(1000);
      expect(countNonZeroBytes(p.normalRgba)).toBeGreaterThan(1000);
      expect(countNonZeroBytes(p.shadowMask)).toBeGreaterThan(100);
      expect(countNonZeroBytes(p.partIds)).toBeGreaterThan(50);
    }
  });

  it('supports all 4 proof_plate modes, alternate rig presets, and pre-rendered blender AOV PNGs', async () => {
    const baseDoc = makeFiveBackendDoc();
    const modes = ['aov_4pass_peel', 'copperplate_card', 'provenance_plate', 'exploded_4up'] as const;
    const modeHashes = new Set<string>();
    for (const mode of modes) {
      const modDoc: CinemaSequenceDoc = {
        ...baseDoc,
        shots: baseDoc.shots.map((s, idx) =>
          idx === 4
            ? {
                ...s,
                source: {
                  backend: 'proof_plate',
                  mode,
                  title: `MODE ${mode}`,
                  subtitle: 'Copperplate Atelier',
                  lines: ['ZERO AI PIXELS', 'DETERMINISTIC PROOF'],
                  showSeal: true,
                  showSha256: true,
                  showC2pa: true,
                  sourceShotId: 'shot_01_unified',
                },
              }
            : s,
        ),
      };
      const res = await renderCinemaSequenceFrame(modDoc, 265);
      expect(res.backend).toBe('proof_plate');
      expect(res.ai_generated_pixels).toBe(0);
      modeHashes.add(sha256Hex(res.finalRgba));
    }
    expect(modeHashes.size).toBe(4);

    // Alternate rig presets: capsule_hero + cloak_cape, atelier_sentinel + banner_ribbon
    for (const [rigPreset, clipId, clothPreset] of [
      ['capsule_hero', 'slash_action', 'cloak_cape'],
      ['atelier_sentinel', 'crystal_slash', 'banner_ribbon'],
    ] as const) {
      const rigDoc: CinemaSequenceDoc = {
        ...baseDoc,
        shots: baseDoc.shots.map((s, idx) =>
          idx === 3 ? { ...s, source: { backend: 'rig_cloth', rigPreset, clipId, clothPreset } } : s,
        ),
      };
      const res = await renderCinemaSequenceFrame(rigDoc, 198);
      expect(res.backend).toBe('rig_cloth');
      expect(countNonZeroBytes(res.partIds)).toBeGreaterThan(80);
    }

    // Pre-rendered Blender AOV PNG path + characterOnly masking
    const tmp = mkdtempSync(join(tmpdir(), 'sakugra-aov-test-'));
    try {
      const ref = await renderCinemaSequenceFrame(baseDoc, 80);
      const beautyPath = join(tmp, 'beauty.png');
      const normalPath = join(tmp, 'normal.png');
      const maskRgba = new Uint8Array(ref.width * ref.height * 4);
      for (let k = 0; k < ref.partIds.length; k++) {
        const v = ref.partIds[k] > 0 ? 255 : 0;
        maskRgba[k * 4] = v; maskRgba[k * 4 + 1] = v; maskRgba[k * 4 + 2] = v; maskRgba[k * 4 + 3] = 255;
      }
      const maskPath = join(tmp, 'char_mask.png');
      writeFileSync(beautyPath, encodePng(ref.width, ref.height, ref.baseToneRgba));
      writeFileSync(normalPath, encodePng(ref.width, ref.height, ref.normalRgba));
      writeFileSync(maskPath, encodePng(ref.width, ref.height, maskRgba));
      const aovDoc: CinemaSequenceDoc = {
        ...baseDoc,
        shots: baseDoc.shots.map((s, idx) =>
          idx === 0
            ? { ...s, source: { backend: 'blender_aov', beautyPath, normalPath, charMaskPath: maskPath, characterOnly: true } }
            : s,
        ),
      };
      const res = await renderCinemaSequenceFrame(aovDoc, 5);
      expect(res.backend).toBe('blender_aov');
      expect(res.ai_generated_pixels).toBe(0);
      expect(countNonZeroBytes(res.finalRgba)).toBeGreaterThan(1000);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies all 7 transitions deterministically and settles cleanly past durationFrames', async () => {
    const doc = makeFiveBackendDoc();
    const outgoing = await renderCinemaSequenceFrame(doc, 59);
    const incoming = await renderCinemaSequenceFrame(doc, 80);
    const incSha = sha256Hex(incoming.finalRgba);

    const midShas = new Map<CinemaTransitionKind, string>();
    for (const kind of CINEMA_TRANSITIONS) {
      const dur = kind === 'HARD_CUT' ? 0 : 8;
      const midA = applyCinemaSequenceTransition(incoming, outgoing, { kind, durationFrames: dur, wipeAxis: 'x' }, 2, 1234);
      const midB = applyCinemaSequenceTransition(incoming, outgoing, { kind, durationFrames: dur, wipeAxis: 'x' }, 2, 1234);
      const shaA = sha256Hex(midA.finalRgba);
      expect(shaA).toBe(sha256Hex(midB.finalRgba));
      midShas.set(kind, shaA);

      if (kind === 'HARD_CUT') {
        expect(shaA).toBe(incSha);
      } else {
        expect(shaA).not.toBe(incSha);
      }

      const settled = applyCinemaSequenceTransition(incoming, outgoing, { kind, durationFrames: dur, wipeAxis: 'x' }, dur + 1, 1234);
      expect(sha256Hex(settled.finalRgba)).toBe(incSha);
    }

    // All 6 animated transitions produce distinct outputs from each other
    const nonHardShas = new Set(
      CINEMA_TRANSITIONS.filter((k) => k !== 'HARD_CUT').map((k) => midShas.get(k)!),
    );
    expect(nonHardShas.size).toBe(6);
  });

  it('guarantees bit-exact repeatability across two completely fresh runs on all 5 backends', async () => {
    const doc = makeFiveBackendDoc();
    const envs = makeAudioEnvelopes(doc.durationFrames);
    const checkFrames = [10, 62, 135, 184, 244];

    for (const f of checkFrames) {
      const run1 = await renderCinemaSequenceFrame(doc, f, { audioEnvelopes: envs });
      const run2 = await renderCinemaSequenceFrame(doc, f, { audioEnvelopes: envs });
      expect(run1.cacheHit).toBe(false);
      expect(run2.cacheHit).toBe(false);
      expect(sha256Hex(run1.finalRgba)).toBe(sha256Hex(run2.finalRgba));
      expect(sha256Hex(run1.baseToneRgba)).toBe(sha256Hex(run2.baseToneRgba));
      expect(sha256Hex(run1.normalRgba)).toBe(sha256Hex(run2.normalRgba));
    }
  });

  it('invalidates only edited shots via Merkle cache (memory + disk) while keeping unchanged shots 100% cached', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'sakugra-seq-cache-'));
    try {
      const doc = makeFiveBackendDoc();
      const compiler = createCinemaSequenceCompiler(new CinemaSequenceShotCache({ cacheDir }));

      // Run 1: cold populate shot 0, shot 1, shot 2, shot 3
      const r0a = await compiler.renderFrame(doc, 15);
      const r1a = await compiler.renderFrame(doc, 80);
      const r2a = await compiler.renderFrame(doc, 140);
      const r3a = await compiler.renderFrame(doc, 200);
      expect(r0a.cacheHit).toBe(false);
      expect(r1a.cacheHit).toBe(false);
      expect(r2a.cacheHit).toBe(false);
      expect(r3a.cacheHit).toBe(false);

      // Edit shot 1 (unified_scene): shot 2 uses HARD_CUT so neither shot 0, shot 2, nor shot 3 depend on shot 1!
      const edited: CinemaSequenceDoc = {
        ...doc,
        shots: doc.shots.map((s, i) => (i === 1 ? { ...s, cartridgeId: 'A01', detail: 82 } : s)),
      };

      const r0b = await compiler.renderFrame(edited, 15);
      const r1b = await compiler.renderFrame(edited, 80);
      const r3b = await compiler.renderFrame(edited, 200);

      expect(r0b.cacheHit).toBe(true);
      expect(r3b.cacheHit).toBe(true);
      expect(r1b.cacheHit).toBe(false);
      expect(r0b.shotMerkleHash).toBe(r0a.shotMerkleHash);
      expect(r3b.shotMerkleHash).toBe(r3a.shotMerkleHash);
      expect(r1b.shotMerkleHash).not.toBe(r1a.shotMerkleHash);
      expect(sha256Hex(r0b.finalRgba)).toBe(sha256Hex(r0a.finalRgba));
      expect(sha256Hex(r3b.finalRgba)).toBe(sha256Hex(r3a.finalRgba));
      expect(sha256Hex(r1b.finalRgba)).not.toBe(sha256Hex(r1a.finalRgba));
      expect(compiler.cache.stats.hits).toBeGreaterThanOrEqual(2);

      // Fresh compiler reading from the same disk cacheDir hits disk cleanly with byte-identical RGBA
      const freshCompiler = createCinemaSequenceCompiler(new CinemaSequenceShotCache({ cacheDir }));
      const diskHit0 = await freshCompiler.renderFrame(edited, 15);
      const diskHit3 = await freshCompiler.renderFrame(edited, 200);
      expect(diskHit0.cacheHit).toBe(true);
      expect(diskHit3.cacheHit).toBe(true);
      expect(freshCompiler.cache.stats.diskHits).toBe(2);
      expect(sha256Hex(diskHit0.finalRgba)).toBe(sha256Hex(r0a.finalRgba));
      expect(sha256Hex(diskHit3.finalRgba)).toBe(sha256Hex(r3a.finalRgba));
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('keeps C2 camera settle hold frames rock steady under audio modulation and supports Take A vs Take B + 33/33 cartridges', async () => {
    const doc = makeFiveBackendDoc();
    const envs = makeAudioEnvelopes(doc.durationFrames);

    // Shot 1 spans 60..119 (60 frames) with settleHoldFrames: 5 -> frames 114..119 are in settle hold!
    const holdStart = await renderCinemaSequenceFrame(doc, 115, { audioEnvelopes: envs });
    const holdEnd = await renderCinemaSequenceFrame(doc, 119, { audioEnvelopes: envs });
    expect(sha256Hex(holdStart.finalRgba)).toBe(sha256Hex(holdEnd.finalRgba));

    // Active motion frame responds to audio signal coupling vs silent render
    const activeSilent = await renderCinemaSequenceFrame(doc, 90);
    const activeMod = await renderCinemaSequenceFrame(doc, 90, { audioEnvelopes: envs });
    expect(sha256Hex(activeMod.finalRgba)).not.toBe(sha256Hex(activeSilent.finalRgba));

    // Take A vs Take B switches cartridge/detail cleanly
    const takeA = await renderCinemaSequenceFrame(doc, 80, { take: 'A' });
    const takeB = await renderCinemaSequenceFrame(doc, 80, { take: 'B' });
    expect(takeA.cartridgeCode).toBe('E23');
    expect(takeB.cartridgeCode).toBe('A01');
    expect(sha256Hex(takeA.finalRgba)).not.toBe(sha256Hex(takeB.finalRgba));

    // 33/33 cartridge resolution parity
    expect(STYLE_CARTRIDGES.length).toBe(33);
    for (const c of STYLE_CARTRIDGES) {
      const code = c.shortCode.slice(0, 3);
      expect(resolveSequenceCartridgeCode(code)?.id).toBe(c.id);
      expect(resolveSequenceCartridgeCode(c.id)?.code).toBe(code);
    }

    // Verify file size caps & LF-only hygiene on all 3 Slice 1 source modules
    const filmDir = join(import.meta.dirname, '../src/film');
    for (const f of ['cinemaSequenceCompiler.ts', 'cinemaSequenceTransitions.ts', 'cinemaSequenceRigBlender.ts']) {
      const p = join(filmDir, f);
      const raw = readFileSync(p, 'utf8');
      expect(statSync(p).size, f).toBeLessThanOrEqual(35_840);
      expect(raw.includes('\r'), f).toBe(false);
      expect(raw.toUpperCase().includes('#FFE' + '845'), f).toBe(false);
    }
  });
});
