/**
 * Phase 5 (`music-p5-depth`) signature depth verification suite.
 *
 * Verifies:
 *  1. Complete `VAULT_PROP_SONIC_BODIES` registry covering every `visual.props.*` and
 *     `visual.architecture.*` entry in `vault/index.json` (count pin 39 preserved),
 *     compiling cleanly to modal patches and rendering finite deterministic Float64 audio.
 *  2. Sim-true Verlet cloth foley (`renderVerletClothFoley`) following S1 grouping rule:
 *     exact `frames.length * 800` samples, repeat byte-determinism, onset/settle envelopes,
 *     and zero idle hiss.
 *  3. Deterministic Standard MIDI File Type 1 exporter (`encodeScoreToMidi` + `parseMidiSummary`)
 *     on a composed `S-B1` Score.
 *  4. Loopable section transition markers (`buildLoopableSectionMarkers`) with exact
 *     sample/frame alignment, `<= 15 ms` crossfade windows, valid targets, and `sakugra.loops/1`.
 *  5. Deterministic browser-clean AudioWorklet live preview (`buildSakugraPreviewWorkletSource`
 *     + `createPreviewNoteSchedule`), evaluated in a mock `AudioWorkletProcessor` harness.
 *  6. Strict purity & `< 35 KB` file-size compliance across all 5 Phase 5 source files.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VAULT_ASSET_COUNT } from '@sakugra/asset-vault';
import {
  NOTE_ART_CODE,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  sampleToFrame,
  type CompiledNote,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  ARMILLARY_RING_SONIC_BODY,
  COPPER_PLATE_SONIC_BODY,
  MEMBRANE_DRUM_SONIC_BODY,
  VAULT_PROP_SONIC_BODIES,
  compileSonicBodyToModalPatch,
  getPropSonicBody,
  listPropSonicBodies,
} from '../../asset-vault/src/music/propResonators.ts';
import {
  renderVerletClothFoley,
  type ClothFoleyFrame,
} from '../../sfx-foley/src/music/clothFoley.ts';
import { exciterModalInstrument } from '../../sfx-foley/src/music/engine/inst/exciterModal.ts';
import {
  AUDIO_WORKLET_PREVIEW_DISCLAIMER,
  AUDIO_WORKLET_PROCESSOR_NAME,
  buildSakugraPreviewWorkletSource,
  createPreviewNoteSchedule,
} from '../src/music/audioWorkletPreview.ts';
import { compileScore } from '../src/music/compile/compileScore.ts';
import { composeScore } from '../src/music/compose/index.ts';
import { encodeScoreToMidi, parseMidiSummary } from '../src/music/exportMidi.ts';
import {
  buildLoopableSectionMarkers,
  serializeLoopableSectionMap,
} from '../src/music/loopMarkers.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

interface VaultIndexAsset {
  readonly id: string;
  readonly domain: string;
  readonly category: string;
}

interface VaultIndexDoc {
  readonly count: number;
  readonly assets: readonly VaultIndexAsset[];
}

const DEFAULT_NOTE_CTX: NoteCtx = {
  sampleRate: SAMPLE_RATE,
  keyTonicPc: 2,
  tension: () => 0.5,
};

function bytesSha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function voiceSha256(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function sliceRms(buf: Float64Array, startIdx: number, endIdx: number): number {
  const lo = Math.max(0, startIdx);
  const hi = Math.min(buf.length, endIdx);
  if (hi <= lo) return 0;
  let sumSq = 0;
  for (let i = lo; i < hi; i++) {
    const s = buf[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / (hi - lo));
}

function assertAllFinite(buf: Float64Array | Float32Array): void {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) {
      throw new Error(`Non-finite sample at index ${i}: ${buf[i]}`);
    }
  }
}

describe('Phase 5 (music-p5-depth): Signature Depth', () => {
  const composedSB1 = composeScore({
    arc: 'ink dries breath held bell breaks',
    cartridgeId: 'S-B1',
    visualCartridgeIds: ['B07'],
    totalFrames: 1440,
    seed: 1414,
    salt: 'phase5-depth-salt-01',
    preferredBpm: 120,
  });

  describe('1. Full Vault Prop & Architecture SonicBody Registry', () => {
    const vaultIndex = JSON.parse(
      readFileSync(join(REPO_ROOT, 'vault/index.json'), 'utf8'),
    ) as VaultIndexDoc;

    it('preserves the vault asset count pin and existing canonical SonicBody exports', () => {
      expect(vaultIndex.count).toBe(VAULT_ASSET_COUNT);
      expect(vaultIndex.assets.length).toBe(VAULT_ASSET_COUNT);
      expect(ARMILLARY_RING_SONIC_BODY.material).toBe('brass');
      expect(COPPER_PLATE_SONIC_BODY.material).toBe('copper');
      expect(MEMBRANE_DRUM_SONIC_BODY.material).toBe('membrane');
      expect(getPropSonicBody('armillary_ring')).toBe(ARMILLARY_RING_SONIC_BODY);
      expect(getPropSonicBody('nonexistent.prop.id')).toBeNull();
      expect(getPropSonicBody('toString')).toBeNull();
    });

    it('registers a grounded SonicBody for EVERY visual.props.* and visual.architecture.* vault asset and renders deterministic Float64 audio', () => {
      const foleyIds = new Set(
        vaultIndex.assets
          .filter((a) => a.id.startsWith('audio.foley.'))
          .map((a) => a.id),
      );
      const targets = vaultIndex.assets.filter(
        (a) => a.id.startsWith('visual.props.') || a.id.startsWith('visual.architecture.'),
      );
      expect(targets.length).toBeGreaterThanOrEqual(13);

      const listed = listPropSonicBodies();
      const listedIds = new Set(listed.map((entry) => entry.vaultId));
      // Verify deterministic ascending ASCII sort order
      for (let i = 1; i < listed.length; i++) {
        expect(listed[i - 1].vaultId < listed[i].vaultId).toBe(true);
      }

      for (let idx = 0; idx < targets.length; idx++) {
        const asset = targets[idx];
        const body = getPropSonicBody(asset.id);
        expect(body, `missing SonicBody for ${asset.id}`).not.toBeNull();
        expect(VAULT_PROP_SONIC_BODIES[asset.id]).toBe(body);
        expect(listedIds.has(asset.id)).toBe(true);
        if (!body) continue;

        expect(body.sizeMm).toBeGreaterThan(0);
        expect(body.dampingPermille).toBeGreaterThanOrEqual(0);
        expect(body.dampingPermille).toBeLessThanOrEqual(1000);
        expect(body.exciterVaultId && foleyIds.has(body.exciterVaultId)).toBe(true);

        const patch = compileSonicBodyToModalPatch(body);
        expect(patch.modeRatios.length).toBeGreaterThan(0);
        expect(Number.isFinite(patch.naturalMidiCents)).toBe(true);

        const note: CompiledNote = {
          id: `prop_test_${idx}`,
          track: 0,
          start: 0,
          end: 12_000,
          midiCents: patch.naturalMidiCents,
          velocity: 108,
          seed: 5000 + idx,
          art: NOTE_ART_CODE.none,
        };
        const voiceA = exciterModalInstrument.renderNote(note, patch, DEFAULT_NOTE_CTX);
        const voiceB = exciterModalInstrument.renderNote(note, patch, DEFAULT_NOTE_CTX);

        expect(voiceA.l.length).toBeGreaterThan(0);
        expect(voiceA.r.length).toBe(voiceA.l.length);
        assertAllFinite(voiceA.l);
        assertAllFinite(voiceA.r);
        expect(sliceRms(voiceA.l, 0, voiceA.l.length)).toBeGreaterThan(1e-5);
        expect(voiceSha256(voiceA)).toBe(voiceSha256(voiceB));
      }
    });
  });

  describe('2. Sim-True Verlet Cloth Foley (S1 Grouping Rule)', () => {
    function buildMotionToRestFrames(material?: ClothFoleyFrame['material']): ClothFoleyFrame[] {
      const frames: ClothFoleyFrame[] = [];
      for (let f = 0; f < 64; f++) {
        if (f < 6) {
          frames.push({ frame: f, velocityMps: 0, strain01: 0, whipImpulse01: 0, material });
        } else if (f < 16) {
          const u = (f - 5) / 10;
          frames.push({
            frame: f,
            velocityMps: 1.5 + 4.5 * u,
            strain01: 0.25 + 0.55 * u,
            whipImpulse01: f === 8 || f === 9 ? 0.85 : 0.2 * u,
            material,
          });
        } else if (f < 30) {
          frames.push({
            frame: f,
            velocityMps: 3.8,
            strain01: 0.45,
            whipImpulse01: 0.15,
            material,
          });
        } else {
          // Cloth comes smoothly to rest
          frames.push({ frame: f, velocityMps: 0, strain01: 0, whipImpulse01: 0, material });
        }
      }
      return frames;
    }

    it('renders exact frames.length * 800 Float64 samples with repeat byte-determinism and S1 onset/settle contour', () => {
      const frames = buildMotionToRestFrames('linen');
      const voiceA = renderVerletClothFoley(frames, {
        seed: 2026,
        salt: 'scarf-take-a',
        material: 'linen',
        panPermille: 150,
      });
      const voiceB = renderVerletClothFoley(frames, {
        seed: 2026,
        salt: 'scarf-take-a',
        material: 'linen',
        panPermille: 150,
      });

      expect(voiceA.start).toBe(0);
      expect(voiceA.l.length).toBe(frames.length * SAMPLES_PER_FRAME);
      expect(voiceA.r.length).toBe(frames.length * SAMPLES_PER_FRAME);
      assertAllFinite(voiceA.l);
      assertAllFinite(voiceA.r);
      expect(voiceSha256(voiceA)).toBe(voiceSha256(voiceB));

      // Pre-onset stillness (frames 0..4) stays silent
      const preRms = sliceRms(voiceA.l, 0, 5 * SAMPLES_PER_FRAME);
      // Active motion (frames 8..28) has strong continuous fabric energy
      const activeRms = sliceRms(voiceA.l, 8 * SAMPLES_PER_FRAME, 28 * SAMPLES_PER_FRAME);
      // Immediate settle tail (frames 30..36) carries soft downward rustle
      const earlySettleRms = sliceRms(voiceA.l, 30 * SAMPLES_PER_FRAME, 36 * SAMPLES_PER_FRAME);
      // Late rest (frames 52..63) decays cleanly toward silence
      const lateRestRms = sliceRms(voiceA.l, 52 * SAMPLES_PER_FRAME, 63 * SAMPLES_PER_FRAME);

      expect(preRms).toBeLessThan(1e-6);
      expect(activeRms).toBeGreaterThan(0.005);
      expect(earlySettleRms).toBeGreaterThan(lateRestRms * 2.5);
      expect(lateRestRms).toBeLessThan(activeRms * 0.2);
    });

    it('differentiates fabric materials and emits exact silence when motionless', () => {
      const silk = renderVerletClothFoley(buildMotionToRestFrames('silk'), {
        seed: 77,
        material: 'silk',
      });
      const canvas = renderVerletClothFoley(buildMotionToRestFrames('canvas'), {
        seed: 77,
        material: 'canvas',
      });
      expect(voiceSha256(silk)).not.toBe(voiceSha256(canvas));

      const stillFrames: ClothFoleyFrame[] = Array.from({ length: 12 }, (_, frame) => ({
        frame,
        velocityMps: 0,
        strain01: 0,
        whipImpulse01: 0,
      }));
      const stillVoice = renderVerletClothFoley(stillFrames, { seed: 77, material: 'leather' });
      expect(stillVoice.l.length).toBe(12 * SAMPLES_PER_FRAME);
      expect(sliceRms(stillVoice.l, 0, stillVoice.l.length)).toBe(0);
      expect(sliceRms(stillVoice.r, 0, stillVoice.r.length)).toBe(0);
    });
  });

  describe('3. Deterministic Standard MIDI File Exporter (SMF Type 1)', () => {
    it('encodes composed S-B1 Score into valid SMF Type 1 binary with repeat byte-determinism', () => {
      const midiA = encodeScoreToMidi(composedSB1.score);
      const midiB = encodeScoreToMidi(composedSB1.score);

      expect(midiA.length).toBeGreaterThan(64);
      // Magic bytes 'MThd'
      expect(String.fromCharCode(midiA[0], midiA[1], midiA[2], midiA[3])).toBe('MThd');
      expect(bytesSha256(midiA)).toBe(bytesSha256(midiB));

      const summary = parseMidiSummary(midiA);
      expect(summary.format).toBe(1);
      expect(summary.division).toBe(960);
      expect(summary.trackCount).toBe(1 + composedSB1.score.song.tracks.length);
      expect(summary.trackNames.length).toBe(1 + composedSB1.score.song.tracks.length);
      expect(summary.tempos.length).toBe(composedSB1.score.tempo.length);
      expect(summary.tempos[0].usPerQuarter).toBe(500_000); // 120 BPM exact
      expect(summary.timeSignatures.length).toBe(composedSB1.score.meter.length);
      expect(summary.noteCount).toBeGreaterThan(0);

      // Percussion tracks must route to GM channel 9
      const hasPerc = composedSB1.score.song.tracks.some(
        (t) => t.role === 'perc' || t.bus === 'drums',
      );
      if (hasPerc) {
        expect(summary.channelsUsed).toContain(9);
      }
    });
  });

  describe('4. Loopable Section Transition Markers (sakugra.loops/1)', () => {
    it('extracts frame-aligned loop boundaries, quantized exit bars, <= 15 ms crossfades, and valid targets', () => {
      const compiled = compileScore(composedSB1.score);
      const map = buildLoopableSectionMarkers(composedSB1.score, compiled.timelineDraft);

      expect(map.schema).toBe('sakugra.loops/1');
      expect(map.scoreId).toBe(composedSB1.score.id);
      expect(map.scoreSha256).toBe(compiled.scoreSha256);
      expect(map.clock.sampleRate).toBe(48_000);
      expect(map.clock.samplesPerFrame).toBe(800);
      expect(map.loops.length).toBeGreaterThan(0);

      const validSectionIds = new Set(map.allSectionIds);
      for (const loop of map.loops) {
        expect(['theme', 'build', 'drop', 'break']).toContain(loop.role);
        expect(loop.endBar).toBe(loop.startBar + loop.bars);
        expect(loop.startFrame).toBe(sampleToFrame(loop.startSample));
        expect(loop.endFrame).toBe(sampleToFrame(loop.endSample));
        expect(loop.startSample % SAMPLES_PER_FRAME).toBe(0);
        expect(loop.endSample % SAMPLES_PER_FRAME).toBe(0);
        expect(loop.frameLocked).toBe(true);
        expect(loop.crossfade.ms).toBeGreaterThan(0);
        expect(loop.crossfade.ms).toBeLessThanOrEqual(15);
        expect(loop.crossfade.zeroCrossingSafe).toBe(true);

        expect(loop.exitMarkers.length).toBe(loop.bars + 1);
        for (const m of loop.exitMarkers) {
          expect(m.frame).toBe(sampleToFrame(m.sample));
          expect(m.bar).toBeGreaterThanOrEqual(loop.startBar);
          expect(m.bar).toBeLessThanOrEqual(loop.endBar);
        }
        if (loop.bars >= 2) {
          expect(loop.exitMarkers.some((m) => m.kind === 'pickup_lead' && m.leadBars === 1)).toBe(true);
        }

        expect(loop.transitions.length).toBeGreaterThan(0);
        for (const tr of loop.transitions) {
          expect(validSectionIds.has(tr.toSectionId)).toBe(true);
          expect(tr.crossfadeMs).toBeLessThanOrEqual(15);
        }
      }

      const jsonA = serializeLoopableSectionMap(map);
      const jsonB = serializeLoopableSectionMap(map);
      expect(jsonA).toBe(jsonB);
      expect(JSON.parse(jsonA).schema).toBe('sakugra.loops/1');
    });
  });

  describe('5. Deterministic Browser-Clean AudioWorklet Live Preview', () => {
    it('generates zero-URL worklet source that executes in a mock AudioWorkletProcessor harness with deterministic output', () => {
      const source = buildSakugraPreviewWorkletSource();
      expect(source).toContain(AUDIO_WORKLET_PREVIEW_DISCLAIMER);
      expect(source).not.toMatch(/https?:\/\/|wss?:\/\/|\/\/cdn|fetch\s*\(/i);

      const schedule = createPreviewNoteSchedule(composedSB1.score);
      expect(schedule.length).toBeGreaterThan(0);
      for (const ev of schedule) {
        expect(Number.isFinite(ev.freqHz) && ev.freqHz > 0).toBe(true);
        expect(ev.sample).toBeGreaterThanOrEqual(0);
        expect(ev.durSamples).toBeGreaterThanOrEqual(128);
      }

      const runWorkletHarness = (): { readonly l: Float32Array; readonly r: Float32Array } => {
        const registered = new Map<string, new () => { port: { onmessage: ((ev: unknown) => void) | null }; process(inputs: unknown[], outputs: Float32Array[][]): boolean }>();
        class MockAudioWorkletProcessor {
          port: { onmessage: ((ev: unknown) => void) | null; postMessage(data: unknown): void } = {
            onmessage: null,
            postMessage: () => {},
          };
        }
        const registerProcessor = (name: string, ctor: new () => { port: { onmessage: ((ev: unknown) => void) | null }; process(inputs: unknown[], outputs: Float32Array[][]): boolean }): void => {
          registered.set(name, ctor);
        };

        const factory = new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', source);
        factory(MockAudioWorkletProcessor, registerProcessor, SAMPLE_RATE);

        const ProcessorCtor = registered.get(AUDIO_WORKLET_PROCESSOR_NAME);
        expect(ProcessorCtor).toBeDefined();
        const proc = new ProcessorCtor!();
        expect(proc.port.onmessage).toBeTypeOf('function');

        // Trigger both osc and modal notes via port message
        proc.port.onmessage!({
          data: {
            type: 'note',
            event: { freqHz: 293.66, midiCents: 6200, velocity: 112, durSamples: 1200, mode: 'osc', pan: -0.2, gain: 0.35 },
          },
        });
        proc.port.onmessage!({
          data: {
            type: 'note',
            event: { freqHz: 440, midiCents: 6900, velocity: 100, durSamples: 1200, mode: 'modal', pan: 0.25, gain: 0.3 },
          },
        });

        const blocks = 8;
        const blockSize = 128;
        const fullL = new Float32Array(blocks * blockSize);
        const fullR = new Float32Array(blocks * blockSize);
        for (let b = 0; b < blocks; b++) {
          const outL = new Float32Array(blockSize);
          const outR = new Float32Array(blockSize);
          const keepAlive = proc.process([], [[outL, outR]]);
          expect(keepAlive).toBe(true);
          fullL.set(outL, b * blockSize);
          fullR.set(outR, b * blockSize);
        }
        return { l: fullL, r: fullR };
      };

      const runA = runWorkletHarness();
      const runB = runWorkletHarness();

      assertAllFinite(runA.l);
      assertAllFinite(runA.r);
      let peakL = 0;
      let peakR = 0;
      for (let i = 0; i < runA.l.length; i++) {
        const al = Math.abs(runA.l[i]);
        const ar = Math.abs(runA.r[i]);
        if (al > peakL) peakL = al;
        if (ar > peakR) peakR = ar;
      }
      expect(peakL).toBeGreaterThan(0.01);
      expect(peakR).toBeGreaterThan(0.01);
      expect(peakL).toBeLessThanOrEqual(1);
      expect(peakR).toBeLessThanOrEqual(1);
      expect(bytesSha256(new Uint8Array(runA.l.buffer))).toBe(bytesSha256(new Uint8Array(runB.l.buffer)));
      expect(bytesSha256(new Uint8Array(runA.r.buffer))).toBe(bytesSha256(new Uint8Array(runB.r.buffer)));
    });
  });

  describe('6. Phase 5 Purity & File-Size Law (< 35 KB, LF-only, zero forbidden APIs)', () => {
    const PHASE5_FILES = [
      'packages/asset-vault/src/music/propResonators.ts',
      'packages/sfx-foley/src/music/clothFoley.ts',
      'packages/studio-app/src/music/exportMidi.ts',
      'packages/studio-app/src/music/loopMarkers.ts',
      'packages/studio-app/src/music/audioWorkletPreview.ts',
    ] as const;

    const FORBIDDEN =
      /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/;

    it('keeps every Phase 5 source module under 35 KB, LF-only, and free of forbidden APIs', () => {
      for (const rel of PHASE5_FILES) {
        const abs = join(REPO_ROOT, rel);
        const st = statSync(abs);
        expect(st.size, `${rel} exceeds 35 KB`).toBeLessThan(35 * 1024);
        const src = readFileSync(abs, 'utf8');
        expect(src.includes('\r'), `${rel} contains CRLF`).toBe(false);
        // Strip comments for purity check (audio-purity.test.ts also scans sfx-foley)
        const noComments = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        expect(FORBIDDEN.test(noComments), `purity hit in ${rel}`).toBe(false);
      }
    });
  });
});
