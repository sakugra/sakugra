/**
 * Standalone (picture-free) composition through the Sakugra MCP tools: harmony, pulse,
 * default selection, and repeat PCM hashes across two seeds.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildAssetPullSheet } from '../../asset-vault/src/vault.ts';
import { getCachedMusicScore } from '../src/mcpMusicTools.ts';
import { callSakugraPluginTool } from '../src/mcpPluginServer.ts';
import { expandScorePatterns } from '../src/music/compile/expandPatterns.ts';
import { parseMusicRecipeV2 } from '../src/music/recipeV2.ts';

type Any = Record<string, any>;
const ROOT = mkdtempSync(join(tmpdir(), 'sk-standalone-'));
const CTX = { sessionFile: join(ROOT, 'no-session.json'), exportRoot: ROOT };
const ARC = 'question asked, answered, home again';
const SESSION = 'standalone-test';
// seed mod 3 picks the mood: 2718 classic, 1414 somber, 1415 aggressive.
const SEEDS = [2718, 1414, 1415];
const EXPECT: Record<number, Any> = {
  2718: { mood: 'classic', roots: [0, 9, 5, 7, 0, 5, 7, 0], scale: [0, 2, 4, 5, 7, 9, 11], kick: [0, 2], snare: [1, 3] },
  1414: { mood: 'somber', roots: [0, 8, 5, 7, 0, 5, 7, 0], scale: [0, 2, 3, 5, 7, 8, 11], kick: [0], snare: [2] },
  1415: { mood: 'aggressive', roots: [0, 0, 8, 7, 0, 5, 7, 0], scale: [0, 2, 3, 5, 7, 8, 11], kick: [0, 1.5, 2, 2.5, 3.5], snare: [1, 3, 3.75] },
};

const call = (name: string, args: Any) => callSakugraPluginTool(name, { sessionId: SESSION, ...args }, CTX);
const compose = async (args: Any): Promise<Any> => {
  const res = await call('sakugra_compose_score', { arc: ARC, durationFrames: 1200, seed: 1414, ...args });
  expect(res.isError, res.content[0]?.text).toBeFalsy();
  return res.structured as Any;
};
const scoreOf = (composed: Any) => getCachedMusicScore(SESSION, composed.scoreRef)!.score;

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe('standalone composition', () => {
  it.each(SEEDS)('seed %i: tonal harmony, cadence, bass roots, steady beat, no cue form', async (seed) => {
    const want = EXPECT[seed];
    const composed = await compose({ seed });
    const score = scoreOf(composed);
    const tonic = score.key.tonicPc;
    const { chords, tracks, sections, cues } = score.song;
    const notes = expandScorePatterns(score);
    const of = (id: string) => notes[tracks.findIndex((t) => t.id === id)];

    expect(composed.summary).toMatchObject({ mode: 'standalone', mood: want.mood, bars: 8, bpm: 96, dropFrame: null });
    expect(cues).toEqual([]);
    expect(sections.map((s) => s.role)).toEqual(['theme']);
    expect(tracks.map((t) => t.instrument.split('.')[0])).toEqual(['music', 'music', 'audio', 'audio', 'audio']);

    // Tonic opens and closes; V7 -> I at the end; every pitch stays in the key's scale.
    expect(chords.map((c) => (c.rootPc - tonic + 12) % 12)).toEqual(want.roots);
    expect(chords[6].quality).toBe('7');
    for (const n of [...of('piano'), ...of('bassline')]) expect(want.scale).toContain((n.midiCents / 100 - tonic + 12) % 12);
    // Melody and comping are chord tones; the last piano and bass notes are the tonic.
    for (const n of of('piano')) {
      const chordPcs = chords[n.bar].midi!.map((m) => m % 12);
      if (n.bar < 7) expect(chordPcs).toContain((n.midiCents / 100) % 12);
    }
    expect((of('piano').at(-1)!.midiCents / 100) % 12).toBe(tonic);

    // Bass root lands exactly on every chord change.
    chords.forEach((c) => {
      const first = of('bassline').find((n) => n.startTick === c.tick)!;
      expect((first.midiCents / 100) % 12).toBe(c.rootPc);
    });

    // The mood's groove on the grid for seven bars, with no swing or jitter.
    const beats = (id: string) => of(id).filter((n) => n.bar < 7).map((n) => n.tickInBar / 960);
    // Aggressive cuts drums out halfway through bar 4.
    const groove = (hits: number[]) =>
      Array.from({ length: 7 }, (_, bar) => hits.filter((b) => !(want.mood === 'aggressive' && bar === 3 && b >= 2))).flat();
    expect(beats('thump')).toEqual(groove(want.kick));
    expect(beats('brush')).toEqual(groove(want.snare));
    expect(tracks.every((t) => t.swingPct === 0 && t.sigmaUs === 0 && t.pocketUs === 0)).toBe(true);

    // Authored rest: each response bar leaves beat 4 free of melody.
    for (const bar of [1, 3, 5]) expect(of('piano').some((n) => n.bar === bar && n.tickInBar >= 3 * 960)).toBe(false);

    const sheet = buildAssetPullSheet([
      { need: 'instrument:felt_piano' },
      { need: 'music:warm_bass' },
      { need: 'foley:landing_thump' },
      { need: 'foley:brush_swatter' },
      { need: 'foley:paper_crumple' },
      { need: 'music:tonal_eight_bar_tables', bespoke: true },
    ]);
    expect(sheet.ok, JSON.stringify(sheet)).toBe(true);
  });

  it('renders repeatably, dry and gate-clean, with distinct PCM per mood', async () => {
    const hashes: string[] = [];
    for (const seed of SEEDS) {
      const composed = await compose({ seed });
      const [a, b] = [
        (await call('sakugra_render_audio', { scoreRef: composed.scoreRef, stems: false })).structured as Any,
        // Replay from the recipe's inline score, not the cached ref.
        (await call('sakugra_render_audio', { score: scoreOf(composed), stems: false })).structured as Any,
      ];
      expect(a.gatePass, JSON.stringify(a.gates.filter((g: Any) => !g.ok && g.tier !== 'A'))).toBe(true);
      expect(b.pcmSha256).toBe(a.pcmSha256);
      hashes.push(a.pcmSha256);
    }
    expect(new Set(hashes).size).toBe(SEEDS.length);
  }, 400_000);

  it('lets mood override the seed, and refuses it on cue scores', async () => {
    expect((await compose({ seed: 2718, mood: 'somber' })).summary.mood).toBe('somber');
    const cue = await call('sakugra_compose_score', { arc: ARC, durationFrames: 1200, seed: 1, mood: 'somber', sonicCartridge: 'S-B1' });
    expect(cue.isError).toBe(true);
  });

  it('keeps the cue form when picture sync or a cartridge is requested', async () => {
    for (const ask of [
      { sonicCartridge: 'S-B1' },
      { visualCartridgeId: 'B07' },
      { snapToPicture: true },
      { anchors: [{ frame: 960, kind: 'hitstop', want: 'impact', weight: 10 }], durationFrames: 1440 },
    ]) {
      const composed = await compose(ask);
      expect(composed.summary.mode).toBe('cue');
      expect(scoreOf(composed).song.cues.map((c) => c.kind)).toContain('vacuum');
    }
  });

  it('rejects unusable lengths and cue-only arrange ops', async () => {
    const short = await call('sakugra_compose_score', { arc: ARC, durationFrames: 600, seed: 1 });
    expect(short.isError).toBe(true);
    const { scoreRef } = await compose({});
    const moved = await call('sakugra_arrange_score', { scoreRef, ops: [{ op: 'moveDrop', bar: 5 }] });
    expect(moved.isError).toBe(true);
  });

  it('is the soundBrief default, keeps plain-English adjust cue-free, and replays its Recipe v2', async () => {
    const created = await call('sakugra_create', { idea: 'engraved brass astrolabe poster', style: 'B07', soundBrief: { arc: ARC, seed: 2718 } });
    const music = (created.structured as Any).music;
    expect(music).toMatchObject({ dropFrame: null, bpm: 96 });
    expect(music.takeBScoreSha256).not.toBe(music.scoreSha256);

    await call('sakugra_adjust', { instruction: 'more space, later drop, new hook, hit harder' });
    const adjusted = getCachedMusicScore(SESSION, (await call('sakugra_render_audio', { stems: false })).structured.scoreRef as string)!.score;
    expect(adjusted.composerVersion).toBe(scoreOf(music).composerVersion);
    expect(adjusted.song.cues).toEqual([]);

    const audio = (await call('sakugra_render_audio', { scoreRef: music.scoreRef, stems: false })).structured as Any;
    const parsed = parseMusicRecipeV2(JSON.stringify(audio.recipeV2));
    const replay = (await call(parsed.recipe.tool, { ...parsed.recipe.args, skipVideo: true })).structured as Any;
    expect(replay.hashes.master_pcm_sha256).toBe(audio.recipeV2.expect.master_pcm_sha256);
    expect(replay.hashes.score_sha256).toBe(audio.recipeV2.expect.score_sha256);

    const cued = await call('sakugra_create', { idea: 'engraved brass astrolabe poster', soundBrief: { arc: ARC, sonicCartridge: 'S-B1' } });
    expect((cued.structured as Any).music.dropFrame).toEqual(expect.any(Number));
  }, 400_000);
});
