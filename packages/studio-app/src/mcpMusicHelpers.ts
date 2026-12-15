/**
 * Pure deterministic helpers for `mcpMusicTools.ts`:
 *  - Compact 3 s mono 16-bit 12 kHz preview WAV encoder
 *  - Plan-driven ducking evaluator (`detMath` only)
 *  - On-disk audio artifact writer (24-bit or 16-bit TPDF master, 6 stems, timeline, plate, receipt)
 *  - Gate 9 audit -> typed `ArrangeOp[]` fix suggester
 *  - `sakugra_explain_sample` frame/sample inspector with bar Merkle leaf lookup
 */
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  BUS_IDS,
  PI,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  canonicalJson,
  clamp,
  cos,
  log,
  pow,
  resolveComfortTargets,
  sampleToFrame,
  type BusId,
  type MixPlanDuck,
} from '@sakugra/contracts';
import { runMusicGate } from '../../../tools/sakugra-gate/src/musicGate.ts';
import { encodeWav16StereoTpdf } from '../../sfx-foley/src/music/engine/graph/wav24.ts';
import { renderAcousticSightPlate, type AcousticSightOptions } from './mcp/acousticSight.ts';
import type { ToolCallContext } from './mcpToolsSpec.ts';
import type { ArrangeOp } from './music/compose/arrangeOps.ts';
import type { RenderMusicAudioResult } from './music/renderMusicAudio.ts';
import { confine, isPathInside, resolveRepoAudioPath } from './server/paths.ts';
import { REPO_ROOT } from './server/proc.ts';

const LN10 = 2.302585092994046;

/** Read an uploaded/project media file under the repository or the configured export root. */
export function readMusicInput(path: unknown, kind: 'midi' | 'wav', ctx: ToolCallContext): Uint8Array {
  const extension = kind === 'midi' ? /\.midi?$/i : /\.wav$/i;
  if (typeof path !== 'string' || !extension.test(path) || path.includes('\0')) {
    throw new Error(`Expected a project-local ${kind === 'midi' ? 'MIDI' : 'WAV'} file path`);
  }
  const roots = ctx.exportRoot ? [REPO_ROOT, resolve(ctx.exportRoot)] : [REPO_ROOT];
  for (const root of roots) {
    const file = resolve(root, path);
    if (!isPathInside(root, file)) continue;
    const rel = relative(root, file).replace(/\\/g, '/');
    if (rel.split('/').some((part) => part === '.git' || part.startsWith('.env'))) continue;
    try {
      const real = realpathSync(file);
      if (!isPathInside(realpathSync(root), real) || !extension.test(real)) continue;
      const stat = statSync(real);
      if (!stat.isFile()) continue;
      const limit = kind === 'midi' ? 24 * 1024 * 1024 : 256 * 1024 * 1024;
      if (stat.size > limit) throw new Error(`${kind.toUpperCase()} file exceeds the ${limit / 1024 / 1024} MiB input limit`);
      if (kind === 'wav') resolveRepoAudioPath(root, file);
      return readFileSync(real);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  throw new Error(`No ${kind === 'midi' ? 'MIDI' : 'WAV'} file at that path inside the project or export root`);
}

/** Recheck a cached master under the same target resolver used by the cinema sight plate. */
export function auditMusicProfile(result: RenderMusicAudioResult, wav: Uint8Array, outDir: string, options: AcousticSightOptions) {
  const profile = resolveComfortTargets(options.profile, options.cartridgeId).profile;
  const { score, master, mixPlan } = result;
  let gate = result.gate;
  if (gate.tierL.metrics.comfort?.targetProfile !== profile) {
    const tracks = new Set(score.song.tracks.filter((track) => !track.ostinato &&
      track.role !== 'perc' && track.role !== 'bed' && !['kick', 'snare', 'hats', 'pad', 'room'].includes(track.mixRole))
      .map((track) => track.id));
    const onsets = result.graph.tracks.filter((track) => tracks.has(track.id))
      .flatMap((track) => track.notes.map((note) => note.start / SAMPLE_RATE)).sort((a, b) => a - b);
    const nonPercOnsetsSec: number[] = [];
    for (const t of onsets) {
      if (!nonPercOnsetsSec.length || t - nonPercOnsetsSec[nonPercOnsetsSec.length - 1] >= 0.02) nonPercOnsetsSec.push(t);
    }
    const eq = result.eqMovesDb;
    gate = runMusicGate({
      left: master.l, right: master.r, sampleRate: SAMPLE_RATE, expectedFrames: score.clock.totalFrames,
      profile, mixPlan, exportProfile: 'master', pcmSha256: master.pcmSha256,
      stems: BUS_IDS.map((bus) => ({ id: bus, bus, left: result.buses[bus].l, right: result.buses[bus].r })),
      premaster: { left: result.premaster.l, right: result.premaster.r },
      pullSheet: result.compiled.pullSheet, score, nonPercOnsetsSec,
      limiterGrDb: { maxDb: master.metrics.maxGrDb, p95Db: master.metrics.p95GrDb, traceDb: master.metrics.limiterGrPerFrameDb },
      gateVersion: 2, eqMovesDb: eq ? [eq.lowShelfDb, eq.snapBellDb, eq.airShelfDb] : [0, 0, 0],
      renderSightPlate: false,
    });
  }
  const plate = renderAcousticSightPlate(wav, options);
  const path = confine(outDir, `acoustic_sight_plate-${profile}.png`);
  writeFileSync(path, plate.png);
  return { gate, plateUri: path.replace(/\\/g, '/'), acousticSight: plate.report };
}

/** Encode a compact 3 s mono 16-bit 12 kHz preview WAV deterministically from 48 kHz stereo buffers. */
export function encodePreviewWavMono16(
  l: Float64Array,
  r: Float64Array,
  startSample: number,
  maxDurationSec = 3,
): string {
  const dec = 4; // 48 kHz -> 12 kHz
  const outSr = SAMPLE_RATE / dec;
  const total = Math.min(l.length, r.length);
  const s0 = clamp(Math.floor(startSample), 0, Math.max(0, total - dec));
  const avail = Math.min(total - s0, Math.floor(maxDurationSec * SAMPLE_RATE));
  const outFrames = Math.max(1, Math.floor(avail / dec));
  const dataBytes = outFrames * 2;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  dv.setUint32(4, 36 + dataBytes, true);
  out.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, outSr, true);
  dv.setUint32(28, outSr * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  out.set([0x64, 0x61, 0x74, 0x61], 36);
  dv.setUint32(40, dataBytes, true);
  for (let i = 0; i < outFrames; i++) {
    let acc = 0;
    const base = s0 + i * dec;
    for (let k = 0; k < dec; k++) acc += 0.5 * (l[base + k] + r[base + k]);
    dv.setInt16(44 + i * 2, clamp(Math.round(clamp(acc / dec, -1, 1) * 32767), -32768, 32767), true);
  }
  return Buffer.from(out).toString('base64');
}

/** Compute plan-driven ducking attenuation in integer centi-dB at `sample` using pure `detMath`. */
export function evalDuckAtSampleCdB(ducks: readonly MixPlanDuck[], sample: number): number {
  let minGain = 1.0;
  for (let d = 0; d < ducks.length; d++) {
    const duck = ducks[d];
    const depthDb = Math.abs(duck.depthCdB) / 100;
    if (depthDb <= 0) continue;
    const floorGain = pow(10, -depthDb / 20);
    const span = 1 - floorGain;
    const lead = Math.max(0, Math.round(duck.leadSamples));
    const hold = Math.max(0, Math.round(duck.holdSamples));
    const rel = Math.max(0, Math.round(duck.releaseSamples));

    for (let k = 0; k < duck.onsets.length; k++) {
      const onset = Math.round(duck.onsets[k]);
      const leadStart = onset - lead;
      const holdEnd = onset + hold;
      const relEnd = holdEnd + rel;
      let g = 1.0;
      if (lead > 0 && sample >= leadStart && sample < onset) {
        g = floorGain + span * 0.5 * (1 + cos(PI * ((sample - leadStart) / lead)));
      } else if (sample >= onset && sample < holdEnd) {
        g = floorGain;
      } else if (rel > 0 && sample >= holdEnd && sample < relEnd) {
        g = floorGain + span * 0.5 * (1 - cos(PI * ((sample - holdEnd) / rel)));
      }
      if (g < minGain) minGain = g;
    }
  }
  if (minGain >= 0.999999) return 0;
  return Math.round(20 * (log(Math.max(1e-6, minGain)) / LN10) * 100);
}

/** Write rendered audio artifacts to `outDir` and return normalized URI paths. */
export function writeRenderArtifacts(
  entry: RenderMusicAudioResult,
  outDir: string,
  profile: 'master' | 'social',
  bits: 24 | 16,
  includeStems: boolean,
): {
  readonly masterUri: string;
  readonly stemUris: readonly string[];
  readonly timelineRef: string;
  readonly plateUri: string | null;
  readonly receiptUri: string;
} {
  mkdirSync(outDir, { recursive: true });
  const chosen = profile === 'social' ? entry.social : entry.master;
  const masterPath = join(outDir, bits === 16 ? `master_${profile}_48k16.wav` : `master_${profile}_48k24.wav`);
  const wavBytes = bits === 16 ? encodeWav16StereoTpdf(chosen.l, chosen.r, entry.score.seed, SAMPLE_RATE) : chosen.wav24;
  writeFileSync(masterPath, wavBytes);

  const stemUris: string[] = [];
  if (includeStems) {
    mkdirSync(join(outDir, 'stems'), { recursive: true });
    for (const s of entry.stems) {
      const sp = join(outDir, s.path);
      writeFileSync(sp, s.wav24);
      stemUris.push(sp.replace(/\\/g, '/'));
    }
  }

  const timelinePath = join(outDir, 'timeline.avtl.json');
  writeFileSync(timelinePath, `${canonicalJson(entry.timeline)}\n`, 'utf8');

  let plateUri: string | null = null;
  if (entry.gate.plate) {
    const pp = join(outDir, 'acoustic_sight_plate.png');
    writeFileSync(pp, entry.gate.plate.png);
    plateUri = pp.replace(/\\/g, '/');
  }

  const receiptPath = join(outDir, 'receipt.json');
  writeFileSync(receiptPath, `${JSON.stringify(entry.receipt, null, 2)}\n`, 'utf8');

  return {
    masterUri: masterPath.replace(/\\/g, '/'),
    stemUris,
    timelineRef: timelinePath.replace(/\\/g, '/'),
    plateUri,
    receiptUri: receiptPath.replace(/\\/g, '/'),
  };
}

/** Map failing Gate 9 checks to typed MCP-safe `ArrangeOp[]` suggestions. */
export function suggestAuditFixes(result: RenderMusicAudioResult): ArrangeOp[] {
  const fixes: ArrangeOp[] = [];
  const score = result.score;
  const failedIds = new Set(result.gate.checks.filter((c) => !c.ok).map((c) => c.id));
  const dropSec = score.song.sections.find((s) => s.role === 'drop');
  const buildSec = score.song.sections.find((s) => s.role === 'build');
  const totalBars = score.song.sections.reduce((a, s) => Math.max(a, s.startBar + s.bars), 1);

  if (failedIds.has('L1') || failedIds.has('L2')) {
    fixes.push({ op: 'moveDrop', toBar: clamp(Math.round(totalBars * 0.67), 2, Math.max(2, totalBars - 1)) });
  }
  if (failedIds.has('L4') || failedIds.has('L5')) {
    fixes.push({ op: 'setVacuum', frames: 8 });
  }
  if (failedIds.has('L7') || failedIds.has('L8')) {
    if (buildSec) fixes.push({ op: 'setSectionEnergy', sectionId: buildSec.id, energy: Math.max(220, buildSec.energy - 180) });
    if (dropSec) fixes.push({ op: 'setSectionEnergy', sectionId: dropSec.id, energy: 1000 });
  }
  if (failedIds.has('L3')) {
    const themeSec = score.song.sections.find((s) => s.role === 'theme');
    const secondary = score.song.tracks.find((t) => t.role === 'support' || t.mixRole === 'hats');
    if (themeSec && secondary) fixes.push({ op: 'mute', trackId: secondary.id, sectionId: themeSec.id, muted: true });
  }
  return fixes;
}

export interface ExplainSampleResult {
  readonly frame: number;
  readonly sample: number;
  readonly bar: number;
  readonly beat: number;
  readonly section: string;
  readonly active: readonly {
    readonly track: string;
    readonly noteId: string;
    readonly instrument: string;
    readonly vaultId: string;
    readonly license: string;
    readonly origin: string;
    readonly gainCdB: number;
  }[];
  readonly duckCdB: number;
  readonly limiterGrCdB: number;
  readonly merkleLeaf: string;
  readonly merkleLeavesByBus: Readonly<Record<string, string>>;
}

/** Explain every active track, cue, vault provenance, ducking, limiter GR, and Merkle leaf at `frame` or `sample`. */
export function explainRenderedSample(
  result: RenderMusicAudioResult,
  opts: { readonly frame?: number; readonly sample?: number },
): ExplainSampleResult {
  const { score, graph, mixPlan, timeline, merkle, barBoundaries, master } = result;
  const totalSamples = Math.max(1, graph.length);
  const totalFrames = Math.max(1, score.clock.totalFrames);

  let sample: number;
  let winEnd: number;
  if (typeof opts.sample === 'number' && Number.isInteger(opts.sample) && opts.sample >= 0) {
    sample = clamp(opts.sample, 0, totalSamples - 1);
    winEnd = Math.min(totalSamples, sample + 1);
  } else if (typeof opts.frame === 'number' && Number.isInteger(opts.frame) && opts.frame >= 0) {
    const f = clamp(opts.frame, 0, totalFrames - 1);
    sample = clamp(f * SAMPLES_PER_FRAME, 0, totalSamples - 1);
    winEnd = Math.min(totalSamples, sample + SAMPLES_PER_FRAME);
  } else {
    sample = clamp(mixPlan.climaxSample, 0, totalSamples - 1);
    winEnd = Math.min(totalSamples, sample + SAMPLES_PER_FRAME);
  }

  const frame = clamp(sampleToFrame(sample), 0, totalFrames - 1);
  const numBars = Math.max(1, barBoundaries.length - 1);
  let bar = 0;
  for (let b = 0; b < numBars; b++) {
    if (sample >= barBoundaries[b]) bar = b;
    else break;
  }
  const barStart = barBoundaries[bar] ?? 0;
  const barEnd = barBoundaries[bar + 1] ?? totalSamples;
  const meterNum = score.meter[0]?.num ?? 4;
  const beat = clamp(Math.floor(((sample - barStart) * meterNum) / Math.max(1, barEnd - barStart)) + 1, 1, meterNum);

  const secEntry =
    timeline.sections.find((s) => sample >= s.startSample && sample < s.endSample) ??
    timeline.sections[timeline.sections.length - 1];
  const section = secEntry ? secEntry.role : 'theme';

  const assetById = new Map(timeline.provenance.assets.map((a) => [a.id, a]));
  const stemByTrackId = new Map(mixPlan.stems.map((s) => [s.trackId, s]));
  const trackMetaById = new Map(score.song.tracks.map((t) => [t.id, t]));

  const active: {
    readonly track: string;
    readonly noteId: string;
    readonly instrument: string;
    readonly vaultId: string;
    readonly license: string;
    readonly origin: string;
    readonly gainCdB: number;
    readonly bus: BusId;
  }[] = [];

  for (let t = 0; t < graph.tracks.length; t++) {
    const tr = graph.tracks[t];
    const stem = stemByTrackId.get(tr.id);
    const trackMeta = trackMetaById.get(tr.id);
    const vaultId = stem?.vaultRef ?? trackMeta?.instrument ?? tr.instrument;
    const prov = assetById.get(vaultId);
    const gainCdB = stem?.gainCdB ?? trackMeta?.gainCdB ?? 0;
    for (let n = 0; n < tr.notes.length; n++) {
      const note = tr.notes[n];
      if (note.start < winEnd && note.end > sample) {
        active.push({
          track: tr.id,
          noteId: note.id,
          instrument: tr.instrument,
          vaultId,
          license: prov?.license ?? 'LicenseRef-Sakugra-Studio-Original',
          origin: prov?.origin ?? 'deterministic_dsp',
          gainCdB,
          bus: tr.bus,
        });
      }
    }
  }

  for (let c = 0; c < score.song.cues.length; c++) {
    const cue = score.song.cues[c];
    if (cue.kind === 'impact') {
      const end = cue.atSample + Math.max(cue.bloomSamples, 28_800);
      if (cue.atSample < winEnd && end > sample) {
        const primaryVault = cue.layers[3] || cue.layers[0] || 'audio.impacts.sub_drop_85_30';
        const prov = assetById.get(primaryVault);
        active.push({
          track: 'hero_impact',
          noteId: `cue_impact_${c}`,
          instrument: primaryVault,
          vaultId: primaryVault,
          license: prov?.license ?? 'LicenseRef-Sakugra-Studio-Original',
          origin: prov?.origin ?? 'deterministic_dsp',
          gainCdB: 0,
          bus: 'foley',
        });
      }
    } else if (cue.kind === 'riser') {
      const start = Math.max(0, cue.endSample - cue.samples);
      if (start < winEnd && cue.endSample > sample) {
        const prov = assetById.get('audio.foley.paper_crumple');
        active.push({
          track: 'hero_riser',
          noteId: `cue_riser_${c}`,
          instrument: 'hero_riser',
          vaultId: 'audio.foley.paper_crumple',
          license: prov?.license ?? 'LicenseRef-Sakugra-Studio-Original',
          origin: prov?.origin ?? 'human_recording',
          gainCdB: 0,
          bus: 'foley',
        });
      }
    }
  }

  const duckCdB = evalDuckAtSampleCdB(mixPlan.ducks, sample);
  const grTrace = master.metrics.limiterGrPerFrameDb;
  const limiterGrCdB = Math.round((frame < grTrace.length ? grTrace[frame] : 0) * 100);

  const merkleLeavesByBus: Record<string, string> = {};
  for (const bus of BUS_IDS) {
    const leaf = merkle.leaves.find((l) => l.stemId === bus && l.bar === bar);
    if (leaf) merkleLeavesByBus[bus] = leaf.hash;
  }
  const preferredBus = active[0]?.bus ?? 'music';
  const merkleLeaf =
    merkleLeavesByBus[preferredBus] ??
    merkleLeavesByBus.music ??
    merkle.leaves.find((l) => l.bar === bar)?.hash ??
    merkle.root;

  return {
    frame,
    sample,
    bar,
    beat,
    section,
    active: active.map(({ bus: _b, ...rest }) => rest),
    duckCdB,
    limiterGrCdB,
    merkleLeaf,
    merkleLeavesByBus,
  };
}
