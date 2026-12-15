/**
 * Gate 9 — Stage Scene, Causal Scrub Determinism & Beat-Sync Verifier (`stageGate.ts`).
 *
 * Verifies:
 *  1. `StageSceneDoc` and compiled `MemoryStageSpec` validate against `@sakugra/contracts` (`v2.2.0`).
 *  2. Random-access scrub determinism: frames rendered sequentially (`0..maxFrame`) match cold
 *     random-access jumps (`maxFrame`, `midFrame`, `0`) to the exact SHA-256 bit!
 *  3. Reversible physics: `SHATTER_VESSEL` props report `intact: true` before `triggerTime`,
 *     disperse `>= 12` shards after `triggerTime`, and reassemble identically when queried back before `triggerTime`.
 *  4. Beat-sync alignment (`beat_sync_mean_offset_ms`): measures mean offset of non-zero camera cuts
 *     and prop triggers from the nearest detected Amen/audio transient.
 */
import { MemoryStageSpec, StageSceneDoc, sha256Hex, validate, type AudioAnalysisSpec } from '@sakugra/contracts';
import { StageFrameRenderer, renderStageFrameWithCausalPreroll } from './fxCompositor.ts';
import { compileMemoryStage } from './memoryExport.ts';
import { evaluatePropState } from './shatterPhysics.ts';

export interface StageGateReport {
  gate: 9;
  name: 'stage_director_determinism';
  pass: boolean;
  metrics: {
    causal_preroll_frames: number;
    scrub_checked_frames: number;
    scrub_mismatches: number;
    reversible_props_checked: number;
    beat_sync_mean_offset_ms: number;
    memory_fx_channels: number;
  };
  failures: string[];
}

export function computeBeatSyncOffsetMs(doc: StageSceneDoc, audio: AudioAnalysisSpec | null | undefined): number {
  if (!audio || audio.transients.length === 0) return 0;
  const events: number[] = [];
  for (const cut of doc.cameraCuts) {
    const mode = (cut as { beatSyncMode?: string }).beatSyncMode;
    if (mode === 'narrative_hold') continue;
    if (cut.start > 0.05) events.push(cut.start);
  }
  for (const prop of doc.props) {
    if (prop.triggerTime !== undefined && prop.triggerTime > 0.05) events.push(prop.triggerTime);
  }
  if (events.length === 0) return 0;

  let sumMs = 0;
  for (const ev of events) {
    let minSec = Infinity;
    for (const tr of audio.transients) {
      const d = Math.abs(tr.t - ev);
      if (d < minSec) minSec = d;
    }
    sumMs += minSec * 1000;
  }
  return Math.round((sumMs / events.length) * 100) / 100;
}

export function verifyStageScene(
  doc: StageSceneDoc,
  audio?: AudioAnalysisSpec | null,
  opts: { width?: number; height?: number; maxBeatOffsetMs?: number } = {},
): StageGateReport {
  const failures: string[] = [];
  const docErrs = validate(StageSceneDoc, doc);
  for (const e of docErrs) failures.push(`StageSceneDoc: ${e}`);

  let memoryChannels = 0;
  if (docErrs.length === 0) {
    const mem = compileMemoryStage(doc, audio);
    const memErrs = validate(MemoryStageSpec, mem);
    for (const e of memErrs) failures.push(`MemoryStageSpec: ${e}`);
    memoryChannels = Object.keys(mem.fx_keyframes).length;
  }

  const width = opts.width ?? 160;
  const height = opts.height ?? 90;
  const maxBeatOffsetMs = opts.maxBeatOffsetMs ?? 65;
  let scrubMismatches = 0;
  const probeFrames: number[] = [];

  if (docErrs.length === 0) {
    const totalFrames = Math.max(4, Math.floor(doc.duration * 60));
    const targetFrame = Math.min(totalFrames - 1, Math.max(16, Math.floor(totalFrames * 0.45)));
    const midFrame = Math.max(1, Math.floor(targetFrame * 0.5));
    const seq = new StageFrameRenderer({ width, height, fps: 60 });
    const seqHashes = new Map<number, string>();
    for (let f = 0; f <= targetFrame; f++) {
      const bytes = seq.renderFrame(doc, audio, f);
      if (f === 0 || f === midFrame || f === targetFrame) {
        seqHashes.set(f, sha256Hex(bytes));
        probeFrames.push(f);
      }
    }

    // Out-of-order cold jumps with zero shared renderer cache
    for (const f of [...probeFrames].reverse()) {
      const coldHash = sha256Hex(renderStageFrameWithCausalPreroll(doc, audio, f, { width, height, fps: 60 }));
      if (coldHash !== seqHashes.get(f)) {
        scrubMismatches++;
        failures.push(`scrub mismatch at frame ${f}: sequential=${seqHashes.get(f)} vs cold=${coldHash}`);
      }
    }
  }

  let reversibleChecked = 0;
  if (docErrs.length === 0) {
    for (const prop of doc.props) {
      if (prop.kind !== 'SHATTER_VESSEL') continue;
      reversibleChecked++;
      const trig = prop.triggerTime ?? 1.48;
      const before1 = evaluatePropState(prop, Math.max(0, trig - 0.2));
      const after1 = evaluatePropState(prop, trig + 0.35);
      const before2 = evaluatePropState(prop, Math.max(0, trig - 0.2));
      const after2 = evaluatePropState(prop, trig + 0.35);

      if (!before1.intact || before1.shards.length !== 0) {
        failures.push(`prop ${prop.id}: expected intact before triggerTime`);
      }
      if (after1.intact || after1.shards.length < 12) {
        failures.push(`prop ${prop.id}: expected >= 12 shattered shards after triggerTime`);
      }
      if (JSON.stringify(before1) !== JSON.stringify(before2) || JSON.stringify(after1) !== JSON.stringify(after2)) {
        failures.push(`prop ${prop.id}: non-reversible shatter trajectory across backward scrub`);
      }
    }
  }

  const beatOffsetMs = docErrs.length === 0 ? computeBeatSyncOffsetMs(doc, audio) : 0;
  if (audio && audio.transients.length > 0 && beatOffsetMs > maxBeatOffsetMs) {
    failures.push(`beat_sync_mean_offset_ms ${beatOffsetMs} ms exceeds ${maxBeatOffsetMs} ms`);
  }

  return {
    gate: 9,
    name: 'stage_director_determinism',
    pass: failures.length === 0,
    metrics: {
      causal_preroll_frames: doc.fxRack?.causalPrerollFrames ?? 12,
      scrub_checked_frames: probeFrames.length,
      scrub_mismatches: scrubMismatches,
      reversible_props_checked: reversibleChecked,
      beat_sync_mean_offset_ms: beatOffsetMs,
      memory_fx_channels: memoryChannels,
    },
    failures,
  };
}
