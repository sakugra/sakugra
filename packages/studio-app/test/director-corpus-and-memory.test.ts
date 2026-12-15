import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planCreativeIdea } from '../src/coDirector.ts';
import {
  AntiRepeatHistory,
  DirectorCorpusLogger,
  SAKUGRA_DIRECTOR_TUPLE_SCHEMA,
  resolveDirectorCorpusPath,
} from '../src/director/index.ts';

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sakugra-corpus-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const cut = (p: ReturnType<typeof planCreativeIdea>): string => `${p.cartridge.id}/${p.camera.mode}`;

describe('director corpus logger (sakugra-director-tuple/1.0)', () => {
  it('resolves a per-user path outside the repo, overridable by SAKUGRA_CORPUS_DIR', () => {
    expect(resolveDirectorCorpusPath({}, 'linux', '/home/u')).toBe('/home/u/.local/share/sakugra/director_corpus/episodes.jsonl');
    expect(resolveDirectorCorpusPath({ XDG_DATA_HOME: '/x' }, 'linux', '/home/u')).toBe('/x/sakugra/director_corpus/episodes.jsonl');
    expect(resolveDirectorCorpusPath({ SAKUGRA_CORPUS_DIR: '/c' }, 'linux', '/home/u')).toBe('/c/episodes.jsonl');
    expect(resolveDirectorCorpusPath({}, 'linux', '/home/u').startsWith(process.cwd())).toBe(false);
  });

  it('writes 0o700/0o600 UTF-8 LF JSONL, hashes the idea and links revisions within a session/subject', () => {
    const path = join(tmp(), 'nested', 'episodes.jsonl');
    const log = new DirectorCorpusLogger({ path, env: {}, now: () => new Date('2026-12-07T00:00:00Z') });
    const a = log.log({ sessionId: 's1', subject: 'kitsune', cartridgeId: 'risograph_2ink', cameraMode: 'STATIC', idea: 'my secret idea', params: { grain: 0.2 } })!;
    const b = log.log({ sessionId: 's1', subject: 'kitsune', cartridgeId: 'risograph_2ink', cameraMode: 'WHIP_PAN', params: { grain: 0.5, hold: 4 } })!;
    const other = log.log({ sessionId: 's1', subject: 'statue', cartridgeId: 'chiaroscuro_statue', cameraMode: 'STATIC' })!;

    expect(a.schema).toBe(SAKUGRA_DIRECTOR_TUPLE_SCHEMA);
    expect([a.deltaFromPrevId, a.paramDelta]).toEqual([null, null]);
    expect(b.deltaFromPrevId).toBe(a.id);
    expect(b.paramDelta).toEqual({ grain: { from: 0.2, to: 0.5 }, hold: { from: null, to: 4 }, cameraMode: { from: 'STATIC', to: 'WHIP_PAN' } });
    expect(other.deltaFromPrevId).toBeNull();

    const raw = readFileSync(path, 'utf8');
    expect(raw).not.toMatch(/\r|secret/);
    const lines = raw.trimEnd().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(3);
    expect(lines.every((t) => t.ai_generated_pixels === 0 && t.ai_generated_samples === 0)).toBe(true);
    expect(lines[0].ideaSha256).toMatch(/^[0-9a-f]{16}$/);
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(join(path, '..')).mode & 0o777).toBe(0o700);
    }

    // A fresh logger (new process) keeps linking from the file.
    const c = new DirectorCorpusLogger({ path, env: {} }).log({ sessionId: 's1', subject: 'kitsune', cartridgeId: 'risograph_2ink', cameraMode: 'WHIP_PAN', params: { grain: 0.5, hold: 4 } })!;
    expect(c.deltaFromPrevId).toBe(b.id);
    expect(c.paramDelta).toEqual({});
  });

  it('is disabled by SAKUGRA_CORPUS_LOG=0, refuses AI pixels/samples and never throws', () => {
    const d = tmp();
    const path = join(d, 'episodes.jsonl');
    const input = { sessionId: 's', subject: 'x', cartridgeId: 'raw_sakuga_impact', cameraMode: 'STATIC' };
    const off = new DirectorCorpusLogger({ path, env: { SAKUGRA_CORPUS_LOG: '0' } });
    expect(off.enabled).toBe(false);
    expect(off.log(input)).toBeNull();
    const on = new DirectorCorpusLogger({ path, env: {} });
    expect(on.log({ ...input, ai_generated_pixels: 1 })).toBeNull();
    expect(on.log({ ...input, ai_generated_samples: 3 })).toBeNull();
    expect(() => readFileSync(path)).toThrow();

    // Parent is a file -> mkdir fails -> null, no throw.
    writeFileSync(join(d, 'blocker'), 'x');
    expect(new DirectorCorpusLogger({ path: join(d, 'blocker', 'episodes.jsonl'), env: {} }).log(input)).toBeNull();
  });
});

describe('5-cut style/camera anti-repeat memory', () => {
  it('is a capacity-5 ring buffer', () => {
    const h = new AntiRepeatHistory();
    for (let i = 0; i < 7; i++) h.push({ cartridgeId: `c${i}`, cameraMode: 'STATIC' });
    expect(h.recent().map((c) => c.cartridgeId)).toEqual(['c2', 'c3', 'c4', 'c5', 'c6']);
    expect(h.has({ cartridgeId: 'c1', cameraMode: 'STATIC' })).toBe(false);
    expect(h.has({ cartridgeId: 'c6', cameraMode: 'STATIC' })).toBe(true);
  });

  it('stays pure without history and rotates unpinned prompts with it', () => {
    expect(cut(planCreativeIdea('a cat on a roof'))).toBe(cut(planCreativeIdea('a cat on a roof')));
    const h = new AntiRepeatHistory();
    const cuts = Array.from({ length: 6 }, () => cut(planCreativeIdea('a cat on a roof', { history: h })));
    expect(cuts[0]).toBe('raw_sakuga_impact/STATIC');
    expect(new Set(cuts.slice(0, 5)).size).toBe(5);
    for (let i = 1; i < cuts.length; i++) expect(cuts[i]).not.toBe(cuts[i - 1]);
    // Deterministic: a fresh history replays the same rotation.
    const h2 = new AntiRepeatHistory();
    expect(Array.from({ length: 6 }, () => cut(planCreativeIdea('a cat on a roof', { history: h2 })))).toEqual(cuts);
  });

  it('keeps explicit style requests and rotates only the unpinned camera', () => {
    const h = new AntiRepeatHistory();
    const riso = Array.from({ length: 3 }, () => planCreativeIdea('risograph poster of a fox', { history: h }));
    expect(riso.map((p) => p.cartridge.id)).toEqual(['risograph_2ink', 'risograph_2ink', 'risograph_2ink']);
    expect(riso.map((p) => p.camera.mode)).toEqual(['STATIC', 'SPLINE_DOLLY', 'BULLET_TIME_ORBIT']);

    const b10 = planCreativeIdea('B10 fox', { history: h });
    expect(b10.cartridge.id).toBe('risograph_2ink');
    expect(b10.matched).toBe(true);
    expect(planCreativeIdea('d19 ghost').cartridge.id).toBe('raw_sakuga_impact');

    // Fully pinned style + camera repeats as asked.
    const g = new AntiRepeatHistory();
    const pinned = Array.from({ length: 3 }, () => cut(planCreativeIdea('B10 fox whip pan', { history: g })));
    expect(pinned).toEqual(['risograph_2ink/WHIP_PAN', 'risograph_2ink/WHIP_PAN', 'risograph_2ink/WHIP_PAN']);
  });

  it('rotated plans stay internally consistent (tool chain, choreography, restraint)', () => {
    const h = new AntiRepeatHistory();
    planCreativeIdea('a quiet room', { history: h });
    const p = planCreativeIdea('a quiet room', { history: h });
    expect(p.cartridge.id).not.toBe('raw_sakuga_impact');
    expect(p.toolChain[0].args.cartridgeId).toBe(p.cartridge.id);
    expect(p.restraint.heroCartridgeId).toBe(p.cartridge.id);
    expect(p.summary.startsWith(p.cartridge.shortCode)).toBe(true);
    expect(p.styleChoreography).toBeDefined();
  });
});
