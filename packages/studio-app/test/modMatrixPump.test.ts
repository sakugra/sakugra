import { describe, expect, it } from 'vitest';
import {
  PPQ,
  tickToSampleFromMap,
  validateScore,
  type LfoSpec,
  type Score,
  type TempoSeg,
} from '@sakugra/contracts';
import { verifyVaultIntegrity } from '@sakugra/asset-vault/node';
import { buildPlanDuckEnvelope } from '../../sfx-foley/src/music/engine/fx/planDuck.ts';
import { hashCanonicalPcm24 } from '../../sfx-foley/src/music/engine/graph/pcmHash.ts';
import { lookupRegistry } from '../../sfx-foley/src/music/engine/graph/mixBuses.ts';
import { renderRenderGraph } from '../../sfx-foley/src/music/engine/graph/renderGraph.ts';
import { createModMatrix, stepModLfos } from '../../sfx-foley/src/music/engine/inst/synthV2Common.ts';
import { measureAcousticSight } from '../src/mcp/acousticSight.ts';
import {
  applyArrangeOps,
  buildMusicRegistries,
  compileNoteContext,
  compileScore,
  composeScore,
  getSonicCartridgeSpec,
  loadVaultAudioAssets,
  renderMusicAudio,
  type ArrangeOp,
} from '../src/music/index.ts';

const request = {
  arc: 'Restless sparks lift into light',
  totalFrames: 900,
  sonicCartridge: 'S-rave',
  seed: 133,
  salt: 'rave-hyperpop',
};
const composed = composeScore(request);
const tempo: readonly TempoSeg[] = [
  { tick: 0, sample: 0, spq: [24000, 1] },
  { tick: 4 * PPQ + PPQ / 8, sample: 99000, spq: [40001, 2] },
];

describe('sample-accurate note modulation', () => {
  it('evaluates lanes and rational tempo throughout a note spanning a tempo change', () => {
    const score: Score = {
      ...composed.score,
      tempo,
      song: {
        ...composed.score.song,
        automation: [{
          id: 'macro', target: 'lead', param: 'color',
          points: [[5 * PPQ, 1000], [4 * PPQ, 0], [tempo[1].tick, 500]],
        }],
      },
    };
    const ctx = compileNoteContext(score);
    const end = tickToSampleFromMap(tempo, 5 * PPQ);
    expect(ctx.spqAt?.(98999)).toBe(24000);
    expect(ctx.spqAt?.(99000)).toBe(20000.5);
    expect(ctx.modAt?.('macro', 97500)).toBe(0.25);
    expect(ctx.modAt?.('lead.color', 99000)).toBe(0.5);
    expect(ctx.modAt?.('lead.color', 99001)).toBeCloseTo(0.5 + 0.5 / (end - 99000), 12);
    expect(ctx.modAt?.('lead.color', end + 10)).toBe(1);
    expect(ctx.modAt?.('missing', 99000)).toBe(0);

    const start = 98997;
    const graph = compileScore(composed.score).graph;
    const lead = graph.tracks[0];
    const lfo: LfoSpec = { shape: 'mseg', syncBeats: 1, mseg: [{ t: 0, v: 0 }, { t: 1, v: 1 }] };
    const probe = {
      kind: 'probe', version: 1,
      renderNote(note: typeof lead.notes[number], _patch: unknown, noteCtx: typeof ctx) {
        const matrix = createModMatrix([lfo, { ...lfo, retrigger: false }], [], undefined, 1, 2, 48000, noteCtx);
        const l = new Float64Array(6), r = new Float64Array(6);
        for (let i = 0; i < l.length; i++) {
          stepModLfos(matrix, 48000, 24000, note.start + i);
          l[i] = matrix.lfoVals[0];
          r[i] = matrix.lfoVals[1];
        }
        return { start: note.start, l, r };
      },
    };
    const rendered = renderRenderGraph({
      ...graph,
      length: start + 6,
      tracks: [{ ...lead, instrument: 'probe', notes: [{ ...lead.notes[0], start, end: start + 6 }] }],
    }, { instruments: { probe }, noteCtx: ctx });
    const { l, r } = rendered.stems[lead.id];
    expect(l[start + 3]).toBeCloseTo(3 / 24000, 14);
    expect(l[start + 4]).toBeCloseTo(3 / 24000 + 1 / 20000.5, 14);
    expect(r[start + 3]).toBeCloseTo(0.125, 14);
    expect(r[start + 4]).toBeCloseTo(0.125 + 1 / 20000.5, 14);
  });
});

describe('tempo pump', () => {
  it.each([['1/4', 960], ['1/8', 480], ['1/16', 240]] as const)(
    'compiles a %s MSEG against the tempo grid with unity gain in declared silences',
    (division, periodTicks) => {
      const sample = (tick: number) => tickToSampleFromMap(tempo, tick);
      const silenceEnd = sample(5 * PPQ) + 671;
      const score: Score = {
        ...composed.score,
        sonic: { cartridge: 'S-B1', visual: [] },
        tempo,
        clock: { ...composed.score.clock, totalFrames: 400 },
        pump: [{ target: 'music', depthCdB: -800, periodTicks, curve: 'mseg', curvePower: 2,
          mseg: [{ t: 0, v: 0 }, { t: 0.2, v: 0.1 }, { t: 1, v: 1 }],
          leadSamples: 240, holdSamples: 1200, bandSplitHz: 270, highBandDepthCdB: -225 }],
        song: {
          ...composed.score.song,
          sections: [
            { id: 'theme', role: 'theme', startBar: 0, bars: 1, order: [], energy: 450 },
            { id: 'build', role: 'build', startBar: 1, bars: 1, order: [], energy: 750 },
            { id: 'drop', role: 'drop', startBar: 2, bars: 1, order: [], energy: 1000 },
            { id: 'outro', role: 'outro', startBar: 3, bars: 1, order: [], energy: 350 },
          ],
          cues: [{ kind: 'vacuum', frames: 6, endSample: silenceEnd }],
        },
      };
      const compiled = compileScore(score);
      const [duck] = compiled.mixPlan.ducks;
      expect(compiled.mixPlan.ducks).toHaveLength(1);
      expect(duck).toMatchObject({ curve: 'mseg', curvePower: 2, mseg: score.pump?.[0].mseg, bandSplitHz: 270, highBandDepthCdB: -225 });
      const [silenceStart] = compiled.mixPlan.declaredSilences[0];
      const ticks = Array.from({ length: 8 * PPQ / periodTicks }, (_, i) => 4 * PPQ + i * periodTicks);
      expect(duck.onsets).toEqual(ticks.map(sample).filter((onset) => onset < silenceStart || onset >= silenceEnd));
      expect(duck.timings?.[0]).toMatchObject({
        leadSamples: 0, holdSamples: 1200,
        releaseSamples: Math.min(sample(4 * PPQ + periodTicks) - 240, silenceStart) - sample(4 * PPQ) - 1200,
      });
      const env = buildPlanDuckEnvelope(compiled.graph.length, [duck]);
      expect(env.slice(silenceStart, silenceEnd).every((g) => g === 1)).toBe(true);
      expect(env[sample(4 * PPQ) - 1]).toBe(1);
      expect(env[sample(4 * PPQ)]).toBeLessThan(0.5);
      expect(env[sample(12 * PPQ)]).toBe(1);
    },
  );
});

describe('electronic arrangement', () => {
  const { score } = composed;
  const vault = loadVaultAudioAssets();
  const section = score.song.sections.find((s) => s.role === 'build')!;
  const start = tickToSampleFromMap(score.tempo, section.startBar * 4 * PPQ);

  function renderHash(input: Score, trackId?: string): string {
    const { graph, mixPlan } = compileScore(input);
    const { premaster } = renderRenderGraph({
      ...graph,
      length: 17000,
      tracks: graph.tracks.filter((track) => !trackId || track.id === trackId).map((track) => ({
        ...track,
        notes: track.notes.filter((n) => n.start >= start && n.start < start + 17000).map((n) => ({
          ...n, start: n.start - start, end: n.end - start,
        })),
      })),
    }, {
      ...buildMusicRegistries(input, vault),
      mixPlan: {
        ...mixPlan,
        declaredSilences: [],
        sectionGainCdB: [],
        ducks: mixPlan.ducks.map((duck) => ({ ...duck, onsets: duck.onsets.map((x) => x - start) })),
      },
      noteCtx: compileNoteContext(input),
    });
    return hashCanonicalPcm24(premaster.l, premaster.r);
  }

  it('commits pump, grit and unison intents without moving note events', () => {
    const ops = [
      { op: 'setPump', division: '1/16', depthCdB: -1300, curve: 'power', curvePower: 2.4, bandSplitHz: 400, highBandDepthCdB: -900 },
      { op: 'setSynthGrit', trackId: 'lead', mode: 'asym_diode', drive: 16, ottDepth: 0.7 },
      { op: 'setUnison', trackId: 'lead', voices: 5, detuneCents: 19, spread: 0.54 },
    ] as const satisfies readonly ArrangeOp[];
    const original = renderHash(score, 'lead');
    const originalKick = renderHash(score, 'kick');
    for (const op of ops) {
      const result = applyArrangeOps(score, [op]);
      expect(validateScore(result.score)).toEqual([]);
      expect(compileScore(result.score).lints.issues).toEqual([]);
      expect(result.diff).toMatchObject({ eventsAdded: 0, eventsRemoved: 0, eventsChanged: 0 });
      expect(result.diff.stemBarsInvalidated).toContain(`music:${section.startBar}`);
      const altered = renderHash(result.score, 'lead');
      expect(altered, op.op).not.toBe(original);
      expect(renderHash(result.score, 'lead')).toBe(altered);
      expect(renderHash(result.score, 'kick')).toBe(originalKick);
    }
    const updated = applyArrangeOps(score, ops).score;
    expect(updated.pump?.[0]).toMatchObject({ periodTicks: 240, depthCdB: -1300, curvePower: 2.4 });
    const lead = updated.song.tracks.find((t) => t.id === 'lead');
    expect(lead?.inserts?.map((fx) => fx.kind)).toEqual(['saturate', 'ott']);
    expect(lead?.unison).toEqual({ voices: 5, detuneCents: 19, spread: 0.54 });
    expect(() => applyArrangeOps(score, [{ ...ops[2], trackId: 'bass' }])).toThrow(/flagship unison/);
  });
});

it('renders a repeatable 133 BPM S-rave master through Wave M1 and passes Gate 9', () => {
  const { score, scoreSha256, sync } = composed;
  expect(verifyVaultIntegrity(process.cwd()).errors).toEqual([]);
  expect(getSonicCartridgeSpec('S-rave')).toMatchObject({ mixProfile: 'rave-hyperpop', tempo: { minBpm: 128, maxBpm: 150 } });
  expect(composeScore(request).scoreSha256).toBe(scoreSha256);
  expect(sync.bpmMilli).toBe(133000);
  const comp = compileScore(score);
  expect(comp.lints.issues).toEqual([]);
  expect(comp.mixPlan).toMatchObject({ profile: 'rave-hyperpop', ducks: [{ target: 'music', curve: 'exp' }] });
  expect(comp.graph.buses.find((b) => b.id === 'music')?.inserts).toMatchObject([
    { kind: 'saturate', params: { oversample: 4 } }, { kind: 'ott', params: { depth: 0.45 } },
  ]);
  expect(comp.graph.tracks.slice(0, 3).map((t) => t.instrument)).toEqual([
    'music.patches.rave_supersaw', 'music.patches.rave_wt_lead', 'music.patches.rave_arp_pluck',
  ]);
  expect(comp.graph.tracks[1].notes[0].pitchBend).toBeDefined();
  expect(score.song.tracks.find((t) => t.id === 'arp')?.ostinato).toBe(true);
  const { instruments, patches } = buildMusicRegistries(score, loadVaultAudioAssets());
  expect(lookupRegistry(instruments, 'music.patches.rave_supersaw')?.kind).toBe('supersaw_v2');
  expect(lookupRegistry(instruments, 'music.patches.rave_wt_lead')?.kind).toBe('wavetable');
  expect(lookupRegistry(instruments, 'music.patches.rave_arp_pluck')?.kind).toBe('subtractive');
  expect(lookupRegistry(patches, 'lead')).toMatchObject({ voices: 12 });
  expect(lookupRegistry(patches, 'answer')).toMatchObject({ bank: 'hyper_saw_morph' });
  const first = renderMusicAudio(score);
  const second = renderMusicAudio(score, { renderSightPlate: false, repeatPcmSha256: first.master.pcmSha256 });
  expect(second.master.pcmSha256).toBe(first.master.pcmSha256);
  expect(first.gate.pass && second.gate.pass).toBe(true);
  expect(first.gate.plate).toBeDefined();
  expect(first.gate.tierL.metrics.profile).toBe('rave-hyperpop');
  const sight = measureAcousticSight(first.master.wav24, { cartridgeId: 'S-rave' });
  expect(sight.failures).toEqual([]);
  expect(sight).toMatchObject({ sonicProfile: 'rave-hyperpop', pass: true });
}, 180_000);
