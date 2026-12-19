/**
 * Sakugra v4.1 Multi-Shot Cinema Sequence Audio Orchestrator & Gate 9 Auditor
 * (`cinemaSequenceAudioAudit.ts`).
 *
 * Node orchestrator inside `packages/studio-app/src/film/` (zero `tools/` imports):
 *  - Enforces 80/20 Premade Asset Vault pull sheets (`buildAssetPullSheet`, `>= 80%`,
 *    zero `+-300` cent impersonation) and disk vault integrity (`verifyVaultIntegrity`)
 *  - Loads real 48 kHz/24-bit vault WAV stems via `decodePcmWav`
 *  - Renders deterministic SoundFont MIDI stems via FluidSynth/sfizz when present
 *  - Compiles zero-drift 48 kHz/24-bit stereo WAV (`totalFrames * 800` samples)
 *  - Runs Gate 9 Acoustic Sight Plate (`measureAcousticSight` + `renderAcousticSightPlate`)
 *  - Bridges per-frame envelopes directly into `signalCoupling.ts` (`SignalAudioEnvelopes`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  MAX_PITCH_CENTS,
  VAULT_CATALOG,
  buildAssetPullSheet,
  type AssetPullSheet,
  type AssetPullSpec,
} from '@sakugra/asset-vault';
import { verifyVaultIntegrity } from '@sakugra/asset-vault/node';
import {
  SAMPLE_RATE,
  VIDEO_FPS,
  clamp,
  sha256Hex,
  type CinemaAudioCompileOpts,
  type CinemaAudioCompilerFn,
  type CinemaAudioSignalEnvelope,
  type CinemaCompiledAudioResult,
  type CinemaSequenceDoc,
  type CinemaSignalCouplingRule,
  type SignalDriverSpec,
} from '@sakugra/contracts';
import { resampleSinc } from '@sakugra/sfx-foley/browser';
import {
  compileCinemaSequencePcm,
  type StereoFloat32Stem,
} from '@sakugra/sfx-foley/cinema-sequence';
import {
  probeSoundfontRenderers,
  renderMidiViaSoundfont,
  type SoundfontNoteEvent,
} from '@sakugra/sfx-foley/soundfont';
import {
  measureAcousticSight,
  renderAcousticSightPlate,
  type AcousticSightMetrics,
  type AcousticSightOptions,
} from '../mcp/acousticSight.ts';
import { decodePcmWav, resolveVaultRepoRoot } from '../music/wavReader.ts';
import type { SignalAudioEnvelopes } from './signalCoupling.ts';

/** Structured error thrown when a sequence violates the 80/20 Premade Asset Vault Law. */
export class CinemaAudioPullSheetError extends Error {
  readonly pullSheet: AssetPullSheet;

  constructor(sheet: AssetPullSheet) {
    const parts: string[] = [
      `Cinema sequence pull-sheet audit failed (stagingPct=${sheet.stagingPct}%, required >= 80%).`,
    ];
    if (sheet.vault_gaps.length > 0) {
      parts.push(`Vault gaps (${sheet.vault_gaps.length}): ${sheet.vault_gaps.join(', ')}.`);
    }
    if (sheet.rejected.length > 0) {
      const reasons = sheet.rejected.map((r) => `${r.need}: ${r.reason}`).join('; ');
      parts.push(`Rejected (${sheet.rejected.length}): ${reasons}.`);
    }
    super(parts.join(' '));
    this.name = 'CinemaAudioPullSheetError';
    this.pullSheet = sheet;
  }
}

/**
 * Evaluate `doc.soundBrief.pullSheetSpecs` against the Premade Asset Vault (`>= 80%` staging,
 * zero gaps, zero impersonation, and strict `+-300` cent resampling cap).
 */
export function auditCinemaSequencePullSheet(doc: CinemaSequenceDoc): AssetPullSheet {
  const needs = doc.soundBrief?.pullSheetSpecs ?? [];
  if (needs.length === 0) {
    return {
      vault_hits: [],
      vault_gaps: [],
      bespoke: [],
      rejected: [{ need: 'soundBrief.pullSheetSpecs', reason: 'pull sheet must declare at least one asset need (>= 80% vault staged)' }],
      stagingPct: 0,
      ok: false,
    };
  }

  const specs: AssetPullSpec[] = needs.map((entry) => ({
    need: entry.need,
    ...(entry.bespoke !== undefined ? { bespoke: entry.bespoke } : {}),
    ...(entry.substitute !== undefined
      ? {
          substitute: {
            assetId: entry.substitute,
            ...(entry.pitchCents !== undefined ? { pitchCents: entry.pitchCents } : {}),
          },
        }
      : {}),
  }));

  const sheet = buildAssetPullSheet(specs);

  // Also guard direct pitchCents > +-300 cents on non-substitute pull entries (Sound Law S4)
  for (const entry of needs) {
    if (entry.substitute === undefined && entry.pitchCents !== undefined) {
      const cents = Math.abs(entry.pitchCents);
      if (cents > MAX_PITCH_CENTS) {
        sheet.rejected.push({
          need: entry.need,
          reason: `pitch shift ${cents} c exceeds +-${MAX_PITCH_CENTS} c; pull a different vault recording`,
        });
      }
    }
  }
  sheet.ok = sheet.rejected.length === 0 && sheet.vault_gaps.length === 0 && sheet.stagingPct >= 80;
  return sheet;
}

const stemBankCache = new Map<string, Readonly<Record<string, Float32Array>>>();

/** Decode all mono vault audio WAV assets (`vault/audio/foley/*.wav` and `vault/audio/impacts/*.wav`) via `decodePcmWav`. */
export function loadVaultAudioStemBank(explicitRepoRoot?: string): Readonly<Record<string, Float32Array>> {
  const repoRoot = resolveVaultRepoRoot(explicitRepoRoot);
  const cached = stemBankCache.get(repoRoot);
  if (cached) return cached;

  const bank: Record<string, Float32Array> = {};
  for (const asset of VAULT_CATALOG) {
    if (asset.domain !== 'audio' || !asset.path.endsWith('.wav')) continue;
    if (asset.category !== 'foley' && asset.category !== 'impacts') continue;
    const absPath = join(repoRoot, asset.path);
    if (!existsSync(absPath)) continue;
    const rawBytes = readFileSync(absPath);
    const decoded = decodePcmWav(new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength));
    let mono: Float32Array = Float32Array.from(decoded.mono);
    if (decoded.sampleRate !== SAMPLE_RATE && decoded.sampleRate > 0) {
      mono = resampleSinc(mono, decoded.sampleRate / SAMPLE_RATE);
    }
    bank[asset.id] = mono;
    const shortName = asset.id.split('.').pop();
    if (shortName && !(shortName in bank)) {
      bank[shortName] = mono;
    }
  }

  stemBankCache.set(repoRoot, bank);
  return bank;
}

function sanitizeStemFilename(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 48) : 'stem';
}

/**
 * Render any `soundfont_midi` tracks in `doc.audioStems` via FluidSynth/sfizz when available on host,
 * returning decoded 48 kHz stereo buffers keyed by stem track ID.
 */
function renderSequenceSoundfontStems(
  doc: CinemaSequenceDoc,
  outDir: string,
): Record<string, StereoFloat32Stem> {
  const rendered: Record<string, StereoFloat32Stem> = {};
  const sfTracks = (doc.audioStems ?? []).filter((t) => t.kind === 'soundfont_midi' && t.notes && t.notes.length > 0);
  if (sfTracks.length === 0) return rendered;

  const probe = probeSoundfontRenderers();
  if (!probe.available) return rendered;

  const safeBpm = clamp(Number.isFinite(doc.beatGrid.bpm) ? doc.beatGrid.bpm : 120, 40, 240);
  const beatSec = 60 / safeBpm;
  const stemDir = join(outDir, 'soundfont_stems');
  mkdirSync(stemDir, { recursive: true });

  for (let i = 0; i < sfTracks.length; i++) {
    const track = sfTracks[i];
    const startSecOffset = (track.startFrame ?? 0) / VIDEO_FPS;
    const events: SoundfontNoteEvent[] = [];
    for (const n of track.notes ?? []) {
      const startSec = Math.max(0, n.startBeat * beatSec - startSecOffset);
      const durationSec = Math.max(0.05, n.durationBeats * beatSec);
      events.push({
        midi: n.midi,
        startSec,
        durationSec,
        velocity: n.velocity ?? 92,
        channel: track.channel ?? 0,
      });
    }
    if (events.length === 0) continue;

    const wavPath = join(stemDir, `${sanitizeStemFilename(track.id)}_${i}.wav`);
    const res = renderMidiViaSoundfont({
      notes: events,
      outWavPath: wavPath,
      program: track.program ?? 0,
      bpm: safeBpm,
      sampleRate: SAMPLE_RATE,
      gain: 0.85,
    });
    if (!res.ok || !existsSync(res.wavPath)) continue;

    const bytes = readFileSync(res.wavPath);
    const decoded = decodePcmWav(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    let left: Float32Array = Float32Array.from(decoded.left);
    let right: Float32Array = Float32Array.from(decoded.right);
    if (decoded.sampleRate !== SAMPLE_RATE && decoded.sampleRate > 0) {
      const ratio = decoded.sampleRate / SAMPLE_RATE;
      left = resampleSinc(left, ratio);
      right = resampleSinc(right, ratio);
    }
    rendered[track.id] = { left, right };
  }
  return rendered;
}

/**
 * Bridge per-frame `CinemaAudioSignalEnvelope` into `SignalAudioEnvelopes` consumed by
 * `evaluateSignalDrivers` in `packages/studio-app/src/film/signalCoupling.ts`.
 */
export function toSignalCouplingAudioEnvelopes(
  envelopes: CinemaAudioSignalEnvelope,
  sourceId = 'cinema_audio',
): SignalAudioEnvelopes {
  return {
    [sourceId]: {
      frameRms: envelopes.rms,
      frameTransient: envelopes.transient,
    },
    [`${sourceId}:sub_bass`]: {
      frameRms: envelopes.subBass,
      frameTransient: envelopes.transient,
    },
    [`${sourceId}:beat_phase`]: {
      frameRms: envelopes.beatPhase,
      frameTransient: envelopes.transient,
    },
  };
}

/** Convert `CinemaSignalCouplingRule[]` into `SignalDriverSpec[]` for `evaluateSignalDrivers`. */
export function cinemaRulesToSignalDrivers(
  rules: readonly CinemaSignalCouplingRule[] | undefined,
  sourceId = 'cinema_audio',
): SignalDriverSpec[] {
  if (!rules || rules.length === 0) return [];
  return rules.map((r) => {
    const sourceLayerId =
      r.source === 'sub_bass' ? `${sourceId}:sub_bass`
      : r.source === 'beat_phase' ? `${sourceId}:beat_phase`
      : sourceId;
    const channel: SignalDriverSpec['channel'] = r.source === 'transient' ? 'audio_transient' : 'audio_rms';
    return {
      id: r.id,
      sourceLayerId,
      channel,
      targetLayerId: r.shotIds?.[0] ?? 'sequence_master',
      targetParam: r.target,
      gain: r.gain,
      ...(r.bias !== undefined ? { bias: r.bias } : {}),
      ...(r.threshold !== undefined ? { threshold: r.threshold } : {}),
    };
  });
}

/**
 * Compile, enforce 80/20 Vault & Integrity checks, write 48 kHz/24-bit `master_48k24.wav`,
 * and run Gate 9 Acoustic Sight Plate (`acoustic_sight_plate.png`) for a `CinemaSequenceDoc`.
 */
export async function compileCinemaSequenceAudio(
  doc: CinemaSequenceDoc,
  opts: CinemaAudioCompileOpts,
): Promise<CinemaCompiledAudioResult> {
  // 1. Enforce 80/20 Premade Asset Vault Pull Sheet (Law II.2 / II.3)
  const pullSheet = auditCinemaSequencePullSheet(doc);
  if (!pullSheet.ok) {
    throw new CinemaAudioPullSheetError(pullSheet);
  }

  // 2. Enforce on-disk Vault Integrity (SHA-256, <= 32 KB, SPDX, zero AI attestation)
  const repoRoot = resolveVaultRepoRoot(opts.repoRoot);
  const vaultIntegrity = verifyVaultIntegrity(repoRoot);
  if (!vaultIntegrity.ok) {
    throw new Error(`Sakugra vault integrity failed: ${vaultIntegrity.errors.join('; ')}`);
  }

  const outDir = resolve(opts.outDir);
  mkdirSync(outDir, { recursive: true });

  // 3. Load real vault WAV stems + optional deterministic SoundFont stems
  const stems = loadVaultAudioStemBank(repoRoot);
  const soundfontStems = renderSequenceSoundfontStems(doc, outDir);

  // 4. Compile deterministic zero-drift 48 kHz / 24-bit stereo master PCM
  const pcm = compileCinemaSequencePcm(doc, { stems, soundfontStems });
  const wavPath = join(outDir, 'master_48k24.wav');
  writeFileSync(wavPath, pcm.wav24);
  const wavSha256 = sha256Hex(pcm.wav24);

  // 5. Run Gate 9 Acoustic Sight audit & optional 1600x1120 PNG sight plate
  const gate9Profile = doc.soundBrief.gate9Profile ?? 'cinematic_impact';
  const sightOpts: AcousticSightOptions = {
    gate9Profile,
    cartridgeId: doc.soundBrief.sonicCartridgeId,
  };

  let sightMetrics: AcousticSightMetrics;
  let sightPlatePath: string | undefined;

  if (opts.generateSightPlate !== false) {
    const plate = renderAcousticSightPlate(
      { left: pcm.left, right: pcm.right, sampleRate: SAMPLE_RATE },
      { ...sightOpts, title: doc.title },
    );
    sightPlatePath = join(outDir, 'acoustic_sight_plate.png');
    writeFileSync(sightPlatePath, plate.png);
    sightMetrics = plate.report;
  } else {
    sightMetrics = measureAcousticSight(
      { left: pcm.left, right: pcm.right, sampleRate: SAMPLE_RATE },
      sightOpts,
    );
  }

  return {
    sampleRate: pcm.sampleRate,
    durationFrames: pcm.durationFrames,
    totalSamples: pcm.totalSamples,
    wavPath,
    ...(sightPlatePath !== undefined ? { sightPlatePath } : {}),
    pcmSha256: pcm.pcmSha256,
    wavSha256,
    integratedLufs: pcm.integratedLufs,
    truePeakDbTp: pcm.truePeakDbTp,
    lraLu: pcm.lraLu,
    gate9Pass: sightMetrics.pass,
    gate9Failures: sightMetrics.failures,
    pullSheetOk: pullSheet.ok,
    stagingPct: pullSheet.stagingPct,
    envelopes: pcm.envelopes,
    ai_generated_samples: 0,
  };
}

// Compile-time check guaranteeing exact conformance to `@sakugra/contracts` `CinemaAudioCompilerFn`
const _cinemaAudioCompilerContractCheck: CinemaAudioCompilerFn = compileCinemaSequenceAudio;
void _cinemaAudioCompilerContractCheck;
