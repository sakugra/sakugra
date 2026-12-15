import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import {
  PPQ, SAMPLE_RATE, SAMPLES_PER_FRAME, TAU, log, resolveComfortTargets, sin, spqToBpmMilli, tickToSample,
  type NoteEvent, type Score, type Section, type Track,
} from '@sakugra/contracts';
import { renderRenderGraph } from '../../sfx-foley/src/music/engine/graph/renderGraph.ts';
import { encodeWav24Stereo } from '../../sfx-foley/src/music/engine/graph/wav24.ts';
import { createBuiltinInstrumentRegistry, SRAVE_VAULT_PATCHES } from '../../sfx-foley/src/music/engine/inst/index.ts';
import { masterComfortV3 } from '../../sfx-foley/src/music/engine/master/comfortMaster.ts';
import * as gateSight from '../../../tools/sakugra-gate/src/acousticSight.ts';
import { runMusicGate } from '../../../tools/sakugra-gate/src/musicGate.ts';
import * as studioSight from '../src/mcp/acousticSight.ts';
import { MCP_MUSIC_TOOLS, dispatchMcpMusicTool } from '../src/mcpMusicTools.ts';
import { computeReferenceDistance, extractReferenceProfile } from '../src/music/audit/referenceDistance.ts';
import { compileScore } from '../src/music/compile/compileScore.ts';
import { buildSimilarityCorpusEntry, checkMelodicSimilarity } from '../src/music/lint/similarityGate.ts';

const BAR = PPQ * 4;
const LEAD = 'music.patches.rave_supersaw';
const ARP = 'music.patches.rave_wt_lead';
const PATCHES = SRAVE_VAULT_PATCHES;

function raveScore(): Score {
  const pull = buildAssetPullSheet([{ need: 'music:supersaw', substitute: { assetId: LEAD } },
    { need: 'music:wavetable', substitute: { assetId: ARP } }]);
  expect(pull.ok).toBe(true);

  // Gathering sparks → neon release. The vaulted supersaw and wavetable arp carry the two streams.
  // The drop opens at bar 6 (62.5%) on the quarter-note pump.
  const tempo = { tick: 0, sample: 0, spq: [2_880_000, 133] } as const;
  const track = (id: string, instrument: string, other: Partial<Track>): Track => ({
    id, instrument, role: 'hero', mixRole: 'lead', bus: 'music', gainCdB: 0,
    swingPct: 0, pocketUs: 0, sigmaUs: 0, ...other,
  });
  const tracks = [
    track('riff', LEAD, {}),
    track('arp', ARP, { role: 'bed', mixRole: 'pad', ostinato: true }),
  ];
  const sections: Section[] = [
    { id: 'intro', role: 'intro', startBar: 0, bars: 2, energy: 150, order: [] },
    { id: 'theme', role: 'theme', startBar: 2, bars: 3, energy: 600, order: [] },
    { id: 'drop', role: 'drop', startBar: 5, bars: 2, energy: 1000, order: [] },
    { id: 'outro', role: 'outro', startBar: 7, bars: 1, energy: 600, order: [] },
  ];
  const pitches = [72, 76, 79, 74, 81, 77, 83, 76];
  const patterns = sections.flatMap((section) => tracks.map((tr, index) => {
    const id = `${section.id}-${tr.id}`;
    const steps = index === 0 ? 4 : 16;
    const notes: NoteEvent[] = Array.from({ length: section.bars * steps }, (_, i) => ({
      t: i * BAR / steps,
      d: Math.round(BAR / steps * (index === 0 ? 0.84 : 0.72)),
      p: { midi: pitches[(i + Math.floor(i / steps) + section.startBar) % pitches.length] + (index === 0 ? -24 : 12) },
      v: (section.role === 'intro' ? 60 : section.role === 'drop' ? 108 : 92) - (i % 4) * 4,
    }));
    return { id, lengthTicks: section.bars * BAR, notes };
  }));
  return {
    schema: 'sakugra.score/1', id: 'gathering-sparks', seed: 133, salt: 'rave-reference-fixture', composerVersion: '0.2.0',
    clock: { sampleRate: SAMPLE_RATE, fps: 60, ppq: PPQ, totalFrames: Math.ceil(tickToSample(tempo, 8 * BAR) / SAMPLES_PER_FRAME) },
    tempo: [tempo], meter: [{ tick: 0, num: 4, den: 4 }], key: { tonicPc: 0, mode: 'ionian' },
    brief: { arc: 'gathering sparks neon release', heroes: [LEAD, ARP], climaxTick: 5 * BAR },
    sonic: { cartridge: 'S-rave', visual: ['A01'] },
    tension: [[0, 200], [625, 950], [1000, 350]], anchors: [], takes: [], locks: [], authorship: 'human',
    pump: [{ target: 'music', periodTicks: PPQ, depthCdB: -450, releaseSamples: 7200, curve: 'exp' }],
    song: {
      tracks, patterns, automation: [], cues: [], chords: [],
      sections: sections.map((sec) => ({
        ...sec,
        order: tracks.map((tr) => ({ trackId: tr.id, patternId: `${sec.id}-${tr.id}`, atBar: 0, repeat: 1 })),
      })),
    },
  };
}

function raveRender(score: Score, compiled: ReturnType<typeof compileScore>) {
  const instruments = createBuiltinInstrumentRegistry();
  instruments.set(LEAD, instruments.get(PATCHES.rave_supersaw.instrument)!);
  instruments.set(ARP, instruments.get(PATCHES.rave_wt_lead.instrument)!);
  const patches = {
    [LEAD]: { ...PATCHES.rave_supersaw.patch, cutoffHz: 3600, subMix: 0.5 },
    [ARP]: { ...PATCHES.rave_wt_lead.patch, cutoffHz: 7000, filterEnvHz: 7000, subMix: 0 },
  };
  const graph = {
    ...compiled.graph,
    buses: compiled.graph.buses.map((bus) => bus.id === 'music' ? { ...bus, inserts: [
      { kind: 'saturate', version: 1, params: { mode: 0, oversample: 4, mix: 0.4, driveDb: 8 } },
      { kind: 'ott', version: 1, params: { depth: 0.18 } },
    ] } : bus),
  };
  const rendered = renderRenderGraph(graph, {
    instruments, patches, mixPlan: compiled.mixPlan, sectionRampMs: 150,
    noteCtx: {
      sampleRate: SAMPLE_RATE, keyTonicPc: score.key.tonicPc, tension: (t) => t / graph.length,
      spqAt: () => score.tempo[0].spq[0] / score.tempo[0].spq[1],
    },
  });
  const fadeSamples = Math.round(0.8 * SAMPLE_RATE);
  for (let i = 0; i < fadeSamples; i++) {
    const sample = graph.length - fadeSamples + i;
    const gain = (1 - i / fadeSamples) ** 3;
    rendered.premaster.l[sample] *= gain;
    rendered.premaster.r[sample] *= gain;
  }
  const master = masterComfortV3(rendered.premaster, {
    targets: resolveComfortTargets(undefined, 'S-rave'), profile: 'master', bpm: 133,
    ceilingDbtp: -1.1, monoBelowHz: 185, bits: 24, seed: score.seed,
  });
  return { rendered, master };
}

describe('eight-bar S-rave on the Wave M1 engine', () => {
  it('renders identical PCM twice and passes Gate 9 with matching Acoustic Sight', () => {
    const score = raveScore();
    const compiled = compileScore(score);
    expect(spqToBpmMilli(score.tempo[0].spq)).toBe(133_000);
    // Default activeRoles = ['build', 'drop'], so the 2-bar drop emits 8 quarter-note pump onsets.
    expect(compiled.mixPlan.ducks.find((duck) => duck.target === 'music')?.onsets).toHaveLength(8);
    const a = raveRender(score, compiled);
    const b = raveRender(score, compiled);
    expect(a.master.pcmSha256).toBe(b.master.pcmSha256);
    const result = runMusicGate({
      left: a.master.l, right: a.master.r, expectedFrames: score.clock.totalFrames, mixPlan: compiled.mixPlan,
      score, pcmSha256: a.master.pcmSha256, repeatPcmSha256: b.master.pcmSha256,
      profile: 'S-rave', gateVersion: 2, pullSheet: compiled.pullSheet,
      limiterGrDb: { maxDb: a.master.metrics.maxGrDb, p95Db: a.master.metrics.p95GrDb },
    });
    expect(result.tierL.metrics.comfort?.targetProfile).toBe('rave-hyperpop');
    expect(result.failures).toEqual([]);
    expect(result.pass).toBe(true);
    const studio = studioSight.renderAcousticSightPlate(a.master.wav24, { cartridgeId: 'S-rave', title: 'Gathering Sparks' });
    const gate = gateSight.renderAcousticSightPlate(a.master.wav24, { profile: 'rave-hyperpop', title: 'Gathering Sparks' });
    expect(studio.report).toEqual(gate.report);
    expect(studio.report.failures).toEqual([]);
    expect(studio.report.pass).toBe(true);
    // Keep the plate in the configured test temp directory for Gate 9 visual inspection.
    if (process.env.SAKUGRA_M2B_PLATE) writeFileSync(process.env.SAKUGRA_M2B_PLATE, studio.png);
  }, 120_000);

  it('keeps symbolic review independent of acoustic aggregates', () => {
    const score = raveScore();
    const corpus = [buildSimilarityCorpusEntry('rave-fixture-reference', score)];
    expect(checkMelodicSimilarity({ ...score, id: 'copied-riff' }, corpus).result).toBe('review');
  });
});

function referenceWav(brighter: boolean): Uint8Array {
  const left = new Float64Array(SAMPLE_RATE * 2);
  const right = new Float64Array(left.length);
  let lowPhase = 0, bodyPhase = 0, airPhase = 0;
  for (let i = 0; i < left.length; i++) {
    lowPhase += TAU * 120 / SAMPLE_RATE;
    bodyPhase += TAU * (brighter ? 1600 : 520) / SAMPLE_RATE;
    airPhase += TAU * 10000 / SAMPLE_RATE;
    const mid = 0.09 * sin(lowPhase) + 0.15 * sin(bodyPhase) + (brighter ? 0.04 : 0.007) * sin(airPhase);
    const side = (brighter ? 0.065 : 0.002) * sin(airPhase);
    left[i] = mid + side;
    right[i] = mid - side;
  }
  return encodeWav24Stereo(left, right);
}

describe('aggregate acoustic reference distance', () => {
  it('returns zero on exact match and signed deltas with ranked corrections on a brighter, wider WAV', () => {
    const base = extractReferenceProfile(referenceWav(false));
    const target = extractReferenceProfile(referenceWav(true));
    expect(computeReferenceDistance(base, base)).toMatchObject({ distanceScore: 0, fixHints: [] });
    const distance = computeReferenceDistance(base, target);
    const expectedDb = 10 * log(0.065 ** 2 / 0.04 ** 2) / log(10);
    expect(target.sideMidDb.air).toBeCloseTo(expectedDb, 2);
    expect(distance.deltas.centroidHz).toBe(base.centroidHz - target.centroidHz);
    expect(distance.deltas.centroidHz).toBeLessThan(-1300);
    expect(distance.deltas.bandEnergyDb.air).toBeLessThan(-15);
    expect(distance.deltas.sideMidDb.air).toBeLessThan(-10);
    expect(distance.deltas.spectralTiltDbPerOctave).toBeLessThan(0);
    expect(distance.status['bandEnergyDb.air']).toBe('low');
    expect(distance.fixHints.map((hint) => hint.priority)).toEqual(distance.fixHints.map((hint) => hint.priority).sort((a, b) => b - a));
    expect(distance.fixHints).toContainEqual(expect.objectContaining({ dimension: 'sideMidDb.air', direction: 'increase' }));
    expect(distance.distanceScore).toBeGreaterThan(1);
    const { left, right, sampleRate } = studioSight.decodeWav(referenceWav(false));
    expect(extractReferenceProfile({ left: Float64Array.from(left), right, sampleRate })).toEqual(base);
  });

  it('uses both reference inputs through the MCP tool and applies the requested Gate 9 profile', async () => {
    const exportRoot = mkdtempSync(join(tmpdir(), 'sakugra-reference-'));
    const ctx = { exportRoot };
    const sessionId = 'rave-reference-audit';
    const compose = MCP_MUSIC_TOOLS.find((tool) => tool.name === 'sakugra_compose_score');
    expect(compose?.inputSchema).toMatchObject({ properties: { sonicCartridge: { enum: expect.arrayContaining(['S-rave']) } } });
    try {
      // The MCP renderer uses a cartridge available in main. Audit the same render against the S-rave targets.
      const composed = await dispatchMcpMusicTool('sakugra_compose_score', {
        sessionId, arc: 'quiet ink bright release', durationFrames: 480, seed: 133, sonicCartridge: 'S-B1',
      }, ctx);
      expect(composed.structured).toMatchObject({ ok: true });
      const rendered = await dispatchMcpMusicTool('sakugra_render_audio', {
        sessionId, scoreRef: composed.structured.scoreRef, stems: false,
      }, ctx);
      expect(rendered.structured).toMatchObject({ ok: true });
      const renderRef = rendered.structured.renderRef;
      const targetWav = referenceWav(true);
      writeFileSync(join(exportRoot, 'reference.wav'), targetWav);
      const referenceProfile = extractReferenceProfile(targetWav);
      const fromPath = await dispatchMcpMusicTool('sakugra_audit_mix', { sessionId, renderRef, cartridgeId: 'S-rave', referenceWavPath: 'reference.wav' }, ctx);
      const fromProfile = await dispatchMcpMusicTool('sakugra_audit_mix', { sessionId, renderRef, profile: 'rave-hyperpop', referenceProfile }, ctx);
      expect(fromPath.structured).toMatchObject({ ok: true, sonicProfile: 'rave-hyperpop', acousticSight: { sonicProfile: 'rave-hyperpop' } });
      expect(fromProfile.structured).toEqual(fromPath.structured);
      expect(fromPath.structured.gates).toContainEqual(expect.objectContaining({ id: 'L13', want: '<= 16 onsets/s' }));
      const candidate = readFileSync(String(rendered.structured.masterUri));
      const expected = computeReferenceDistance(extractReferenceProfile(candidate), referenceProfile);
      expect(fromPath.structured.referenceDistance).toEqual(expected);
      expect(fromPath.structured.acousticSight).toMatchObject(gateSight.measureAcousticSight(candidate, { cartridgeId: 'S-rave' }));
      const self = await dispatchMcpMusicTool('sakugra_audit_mix', { sessionId, renderRef, referenceWavPath: rendered.structured.masterUri }, ctx);
      expect(self.structured.referenceDistance).toMatchObject({ distanceScore: 0, fixHints: [] });
      const invalid = await dispatchMcpMusicTool('sakugra_audit_mix', { sessionId, renderRef, referenceProfile: {} }, ctx);
      expect(invalid.isError).toBe(true);
    } finally {
      rmSync(exportRoot, { recursive: true, force: true });
    }
  }, 120_000);
});
