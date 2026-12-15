import { describe, expect, it } from 'vitest';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { renderFilmVaultSource, isFilmVaultSource } from '../src/film/filmVaultSources.ts';
import { resolveFilmFrameState } from '../src/film/filmTimeline.ts';
import {
  GS_AUDIO, GS_BACKGROUND, buildGlassSaintFilmDoc, glassSaintFractureSource, glassSaintPixelsPerUnit, glassSaintPlateSources, gsBeatFrame,
} from '../src/film/glassSaintFilm.ts';
import {
  GLASS_SAINT_SHEET_FRAMES, glassSaintFrameContext, glassSaintPullSheet, measureStatue,
} from '../src/film/glassSaintRender.ts';
import { GLASS_SAINT_BPM, GLASS_SAINT_DROP_FRAME, GLASS_SAINT_FRAMES, buildGlassSaintScore, assertGlassSaintScore } from '../src/film/glassSaintScore.ts';
import { compileScore } from '../src/music/compile/index.ts';
import { frameToSample, tickToSampleFromMap } from '@sakugra/contracts';

describe('GLASS SAINT', () => {
  const film = buildGlassSaintFilmDoc();
  const layers = film.lanes.stage?.layers ?? [];
  const byId = new Map(layers.map((l) => [l.id, l]));
  const hash = (g: { diffuseRgba: Uint8Array }) => Buffer.from(g.diffuseRgba).toString('base64');

  it('is a 900-frame 1080x1920 60 fps FilmDoc: 8-frame wing flash cut, then 7 shots cut on 2-/4-beat boundaries', () => {
    expect(film.header.durationFrames).toBe(900);
    expect(film.output).toMatchObject({ width: 1080, height: 1920, fps: 60 });
    expect(film.lanes.shots.map((s) => [s.id, s.fromFrame])).toEqual([
      ['intro', 0], ['wing-flash', 256], ['shatter-wide', 264], ['face-punch', 368], ['orbit-left', 421],
      ['lift-rise', 525], ['sword-push', 577], ['orbit-right', 681], ['hero-settle', 786],
    ]);
    const wing = film.lanes.shots[1];
    expect(wing.toFrame - wing.fromFrame + 1).toBeGreaterThanOrEqual(4);
    expect(wing.toFrame - wing.fromFrame + 1).toBeLessThanOrEqual(8);
    const beat = 3600 / GLASS_SAINT_BPM;
    for (const s of film.lanes.shots.slice(2)) {
      const beats = (s.fromFrame - GLASS_SAINT_DROP_FRAME) / beat;
      expect(Math.abs(beats - 2 * Math.round(beats / 2))).toBeLessThan(0.05);
    }
    expect(film.lanes.shots.every((s) => s.cartridgeId === 'angelcore_silver_foil' && s.transition === 'HARD_CUT')).toBe(true);
    expect(JSON.stringify(film).toLowerCase()).not.toContain('ffe845');
  });

  it('punches the camera in on kicks after the drop', () => {
    const dist = (f: number) => {
      const s = film.lanes.shots.find((shot) => f >= shot.fromFrame && f <= shot.toFrame)!;
      const t = s.perspectiveCamera!.tracks!;
      const at = (k: string) => t[k].find((key) => key.frame === f)!.value;
      return Math.hypot(at('position.x') - at('target.x'), at('position.y') - at('target.y'), at('position.z') - at('target.z'));
    };
    const onKick = gsBeatFrame(13);
    expect(dist(onKick)).toBeLessThan(dist(onKick - 1) * 0.975);
  });

  it('renders every kit through one shared orbit camera and bursts shards out of the statue on the drop', () => {
    expect(['winged_victory_statue', 'winged_victory_core', 'stepped_plinth', 'keystone_arch', 'crystal_obelisk_shards', 'crystal_obelisk_shards_fg']
      .every(isFilmVaultSource)).toBe(true);
    const at = (cast: string, frame: number) => renderFilmVaultSource(cast, resolveFilmFrameState(film, frame), 72, 128)!;
    expect(hash(at('winged_victory_statue', 300))).not.toBe(hash(at('winged_victory_statue', 500))); // orbit
    expect(hash(at('winged_victory_statue', 0))).not.toBe(hash(at('winged_victory_statue', 255))); // push-in
    expect(hash(at('winged_victory_statue', 258))).not.toBe(hash(at('winged_victory_statue', 830))); // close-up vs tail
    for (const cast of ['stepped_plinth', 'keystone_arch', 'winged_victory_core']) {
      expect(at(cast, 828).diffuseRgba.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
    }
    // Back and front shard planes interleave around the statue.
    const covered = (g: { diffuseRgba: Uint8Array }) => g.diffuseRgba.filter((v, i) => i % 4 === 3 && v > 0).length;
    expect(covered(at('crystal_obelisk_shards', 120))).toBeGreaterThan(0);
    expect(covered(at('crystal_obelisk_shards_fg', 120))).toBeGreaterThan(0);
    // Locked stillness under the wing flash cut.
    expect(hash(at('crystal_obelisk_shards', 257))).toBe(hash(at('crystal_obelisk_shards', 262)));
    // Real mesh shatter: shards start packed at the statue on the drop and fly outward.
    const spread = (g: { diffuseRgba: Uint8Array; width: number }) => {
      let x0 = Infinity, x1 = -1;
      g.diffuseRgba.forEach((v, i) => { if (i % 4 === 3 && v > 0) { const x = (i / 4) % g.width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); } });
      return x1 - x0;
    };
    const both = (f: number) => spread(at('crystal_obelisk_shards', f)) + spread(at('crystal_obelisk_shards_fg', f));
    expect(both(GLASS_SAINT_DROP_FRAME)).toBeLessThan(both(GLASS_SAINT_DROP_FRAME + 30) * 0.6);
  });

  it('pulls vaulted kits cleanly, keeps 1 backlight + 1 halo, and assigns glass vs solid vs obsidian surfaces', () => {
    const pull = glassSaintPullSheet();
    expect(pull.ok).toBe(true);
    expect(pull.stagingPct).toBe(100);
    expect(pull.vault_gaps).toEqual([]);
    const hits = JSON.stringify(pull.vault_hits);
    expect(hits).toContain('visual.architecture.keystone_arch');
    expect(hits).toContain('visual.props.crystal_obelisk_shards');
    const stageCartridges = layers.flatMap((l) => l.cartridgeId ? [l.cartridgeId] : []);
    expect(stageCartridges.every((id) => id === 'angelcore_silver_foil' || id === 'hyperbloom_fluted_halation')).toBe(true);
    expect(layers.filter((l) => l.id.startsWith('backlight')).map((l) => l.id)).toEqual(['backlight']);
    expect(layers.filter((l) => l.cartridgeId === 'hyperbloom_fluted_halation').map((l) => l.id)).toEqual(['halo']);
    // Pure cinema ending: no title card, registration crosshair, kinetic_text, or solid_slab layers.
    expect(layers.some((l) => l.kind === 'kinetic_text' || l.kind === 'solid_slab')).toBe(false);
    const part = (id: string, p: string) => { const l = byId.get(id); return l?.kind === 'mesh_cartridge' ? l.partOverrides?.[p] : undefined; };
    expect(part('statue', '5')?.materialRef).toBe('optical_crystal_glass'); // wings
    expect(part('statue', '2')?.materialRef).toBe('optical_crystal_glass'); // body
    expect(part('statue', '1')?.materialRef).toBe('carved_obsidian_stone');
    for (const solid of ['4', '8', '9', '11', '12']) expect(part('statue', solid)?.materialRef).toBeUndefined(); // hilt, blade, heart, grip
    expect(byId.get('statue_core')?.zIndex).toBeLessThan(byId.get('statue')!.zIndex);
    expect(part('shards_mid', '5')?.materialRef).toBe('optical_crystal_shard');
    expect(part('shards_fg', '5')?.materialRef).toBe('optical_crystal_shard');
    expect(part('arch', '2')?.materialRef).toBe('carved_obsidian_stone');
    expect(part('plinth', '1')?.materialRef).toBe('carved_obsidian_stone');
    const drivers = film.lanes.stage?.signalDrivers ?? [];
    expect(drivers.find((d) => d.targetLayerId === 'statue' && d.targetParam === 'optic_pulse')?.gain).toBeGreaterThanOrEqual(0.07);
  });

  it('lights rim-dominant with a faint cool fill and a key that never flips sides', () => {
    const { key = [], fill = [], rim = [] } = film.lanes.light ?? {};
    expect(fill.every((k) => k.intensity <= 0.3)).toBe(true);
    expect(fill.every((k) => { const [r, g, b] = [0, 2, 4].map((i) => parseInt(k.colorHex.slice(i, i + 2), 16)); return b >= r && b >= g; })).toBe(true);
    expect(key.every((k) => k.position[0] > 0)).toBe(true);
    expect(Math.min(...rim.map((k) => k.intensity))).toBeGreaterThan(Math.max(...key.map((k) => k.intensity)));
  });

  it('builds full-resolution plates: hard-edged rose window and a voronoi fracture that opens on a 2-frame white flash', () => {
    const plates = glassSaintPlateSources();
    expect(plates.backlight).toMatchObject({ width: 1080, height: 1920, ai_generated_pixels: 0 });
    const fracture = glassSaintFractureSource();
    expect(fracture).toMatchObject({ width: 1080, height: 1920 });
    for (const k of [0, 1]) expect(fracture.frameAt(k)!.every((v) => v === 255)).toBe(true);
    expect(fracture.frameAt(4)!.some((v, i) => i % 4 === 3 && v > 200)).toBe(true);
    expect(fracture.frameAt(4)!.every((v) => v === 255)).toBe(false);
  });

  it('renders a deterministic stage frame with optical glass transmission and kick-coupled halation', () => {
    const ctx = { width: 54, height: 96, pixelsPerUnit: glassSaintPixelsPerUnit(96), backgroundHex: GS_BACKGROUND };
    const quiet = {
      [GS_AUDIO.music]: { frameRms: new Float64Array(900) },
      [GS_AUDIO.kick]: { frameTransient: new Float64Array(900), frameRms: new Float64Array(900) },
    };
    const flare = { ...quiet, [GS_AUDIO.kick]: { ...quiet[GS_AUDIO.kick], frameTransient: new Float64Array(900).fill(1) } };
    const render = (audioEnvelopes: typeof quiet, f = GLASS_SAINT_DROP_FRAME + 40, extra: Partial<Parameters<typeof renderDeclarativeAlchemyFrame>[2]> = {}) =>
      renderDeclarativeAlchemyFrame(film, f, { ...ctx, audioEnvelopes, platesByLayerId: glassSaintPlateSources(), ...extra });
    const a = render(quiet);
    expect(Buffer.from(render(quiet).rgba).equals(Buffer.from(a.rgba))).toBe(true);
    expect(Buffer.from(render(flare).rgba).equals(Buffer.from(a.rgba))).toBe(false);
    // Optical glass visibly transmits the rose window through the statue silhouette (not opaque foil).
    const withBacklight = render(quiet, 880, { auditLayerId: 'statue' });
    const withoutBacklight = renderDeclarativeAlchemyFrame(film, 880, { ...ctx, audioEnvelopes: quiet, platesByLayerId: {}, auditLayerId: 'statue' });
    let statuePx = 0;
    let changedPx = 0;
    for (let p = 0; p < ctx.width * ctx.height; p++) {
      if ((withBacklight.subjectMask?.[p] ?? 0) < 200) continue;
      statuePx++;
      const o = p * 4;
      const diff = Math.abs(withBacklight.rgba[o] - withoutBacklight.rgba[o])
        + Math.abs(withBacklight.rgba[o + 1] - withoutBacklight.rgba[o + 1])
        + Math.abs(withBacklight.rgba[o + 2] - withoutBacklight.rgba[o + 2]);
      if (diff > 6) changedPx++;
    }
    expect(statuePx).toBeGreaterThan(50);
    expect(changedPx / statuePx).toBeGreaterThan(0.5);
  });

  it('keeps the statue unclipped across all 4 QA close-up/drop frames and contact sheet marks', () => {
    const quiet = {
      [GS_AUDIO.music]: { frameRms: new Float64Array(900) },
      [GS_AUDIO.kick]: { frameTransient: new Float64Array(900), frameRms: new Float64Array(900) },
    };
    const ctx = glassSaintFrameContext(quiet, 0.25);
    for (const frame of [259, 272, 392, 600]) {
      const m = measureStatue(film, frame, ctx);
      expect(m.clipped, `frame ${frame}`).toBe(false);
    }
    for (const [name, frame] of Object.entries(GLASS_SAINT_SHEET_FRAMES)) {
      const m = measureStatue(film, frame, ctx);
      expect(m.clipped, `${name} (${frame})`).toBe(false);
    }
  });

  it('scores F#m D A E at 138 BPM on the S-rave kit (no paper/brush foley) with the drop on frame 264 and clean lints', () => {
    const score = assertGlassSaintScore();
    expect(score.key).toEqual({ tonicPc: 6, mode: 'aeolian' });
    expect(score.song.chords.slice(3, 7).map((c) => c.rootPc)).toEqual([6, 2, 9, 4]);
    expect(tickToSampleFromMap(score.tempo, score.brief.climaxTick)).toBeGreaterThanOrEqual(frameToSample(GLASS_SAINT_FRAMES) * 0.6);
    const impact = score.song.cues.find((c) => c.kind === 'impact');
    expect(impact && 'atSample' in impact ? impact.atSample : -1).toBe(frameToSample(GLASS_SAINT_DROP_FRAME));
    const instruments = score.song.tracks.map((t) => t.instrument);
    expect(instruments).not.toContain('audio.foley.paper_crumple');
    expect(instruments).not.toContain('audio.foley.brush_swatter');
    const kit = score.song.tracks.find((t) => t.id === 'drum_synth');
    const kitKeys = new Set(score.song.patterns.filter((p) => p.id.startsWith('gs_drum_synth_')).flatMap((p) => (p.notes ?? []).map((n) => 'midi' in n.p ? n.p.midi : -1)));
    expect(kit?.role).toBe('perc');
    expect([...kitKeys].sort()).toEqual([39, 42]); // clap + closed hat
    expect(score.song.tracks.find((t) => t.id === 'kick')!.gainCdB).toBeGreaterThan(-920);
    expect(compileScore(buildGlassSaintScore()).lints.ok).toBe(true);
  });
});
