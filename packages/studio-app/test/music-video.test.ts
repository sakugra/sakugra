/**
 * Phase 1 Slice V5 (`music-video`) tests:
 *   - Picture-locked timeline stage queries (`cameraPush`, `hitstopActive`, `impactFlash`, dynamic shift invariance)
 *   - Deterministic pure-function Burin Nocturne rendering & chunk-split byte identity
 *   - `moviePipe.ts` additive `audioCodec: 'flac'` and `exactLengthMatch` options + live FFmpeg mux/decode check
 *   - Source purity & zero-hardcoded-frame-constant checks
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { buildHardwarePipeArgs, spawnHardwareH264Pipe } from '../../cinema-gpu/src/moviePipe.ts';
import { PPQ, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, type Timeline } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { verifyFlacMasterSync } from '../src/music/renderMusicVideo.ts';
import {
  BURIN_NOCTURNE_PALETTE,
  createStageTimelineQuery,
  evaluateBurinStageAtFrame,
  renderBurinNocturneFrame,
  renderBurinNocturneRange,
} from '../src/music/video/index.ts';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = join(PKG_ROOT, 'out', `test-music-v5-${process.pid}`);
const FFMPEG_PATH = resolveFfmpegPath();

function makeSyntheticTimeline(impactFrame: number, vacuumStartFrame: number, totalFrames = 1440): Timeline {
  const vacuumDurFrames = impactFrame - vacuumStartFrame;
  const tensionData = Array.from({ length: totalFrames }, (_, f) => {
    const u = Math.min(1, f / Math.max(1, impactFrame));
    return Math.round((0.15 + 0.85 * u * u) * 65535);
  });
  const drumsData = Array.from({ length: totalFrames }, (_, f) => {
    if (f >= vacuumStartFrame && f < impactFrame) return 0;
    return f >= impactFrame ? 52000 : 28000;
  });
  const musicData = Array.from({ length: totalFrames }, (_, f) => {
    if (f >= vacuumStartFrame && f < impactFrame) return 1200;
    return Math.round((0.2 + 0.6 * Math.min(1, f / totalFrames)) * 65535);
  });

  return {
    schema: 'sakugra.av-timeline/1',
    engine: { composer: '0.1.0', engine: '0.1.0', chain: 2 },
    scoreSha256: 'a'.repeat(64),
    seed: 1414,
    salt: '0123456789abcdef0123456789abcdef',
    clock: {
      sampleRate: SAMPLE_RATE,
      fps: VIDEO_FPS,
      samplesPerFrame: SAMPLES_PER_FRAME,
      ppq: PPQ,
      totalFrames,
      totalSamples: totalFrames * SAMPLES_PER_FRAME,
      frameRule: 'floor',
    },
    tempo: [{ tick: 0, sample: 0, spq: [24000, 1] }],
    meter: [{ tick: 0, num: 4, den: 4 }],
    brief: {
      arc: 'ink dries, breath held, bell breaks',
      heroes: ['music.patches.felt_piano', 'music.props.armillary_ring'],
      climaxSample: impactFrame * SAMPLES_PER_FRAME,
    },
    cartridges: { sonic: 'S-B1', visual: ['B07'] },
    sections: [
      { id: 'intro', role: 'intro', startSample: 0, endSample: Math.floor(totalFrames * 0.15) * SAMPLES_PER_FRAME },
      { id: 'theme', role: 'theme', startSample: Math.floor(totalFrames * 0.15) * SAMPLES_PER_FRAME, endSample: vacuumStartFrame * SAMPLES_PER_FRAME },
      { id: 'hush', role: 'hush', startSample: vacuumStartFrame * SAMPLES_PER_FRAME, endSample: impactFrame * SAMPLES_PER_FRAME },
      { id: 'drop', role: 'drop', startSample: impactFrame * SAMPLES_PER_FRAME, endSample: totalFrames * SAMPLES_PER_FRAME },
    ],
    events: [
      { id: 'e010', type: 'kick', track: 'thump', sample: 240 * SAMPLES_PER_FRAME, dur: 9600, frame: 240, vel: 100 },
      {
        id: 'e121',
        type: 'vacuum',
        track: 'hero',
        sample: vacuumStartFrame * SAMPLES_PER_FRAME,
        dur: vacuumDurFrames * SAMPLES_PER_FRAME,
        frame: vacuumStartFrame,
        vel: 0,
      },
      {
        id: 'e122',
        type: 'impact',
        track: 'hero',
        sample: impactFrame * SAMPLES_PER_FRAME,
        dur: 28800,
        frame: impactFrame,
        vel: 127,
        communicates: 'the held line finally lets go',
      },
    ],
    leads: {
      impact: { cameraPush: 60, crouch: 14, squash: 3, hitstop: vacuumDurFrames },
    },
    anchors: [{ frame: impactFrame, kind: 'hitstop', want: 'impact', errorFrames: 0 }],
    signals: {
      encoding: 'u16',
      channels: {
        'drums.rms': { source: 'measured', data: drumsData },
        'music.rms': { source: 'measured', data: musicData },
        tension: { source: 'intent', data: tensionData },
      },
    },
    renders: {
      master: { path: 'master_48k24.wav', pcmSha256: 'b'.repeat(64), lufsCenti: -1400, truePeakCdBtp: -110 },
      stems: [{ bus: 'drums', path: 'stems/drums.wav', pcmSha256: 'c'.repeat(64) }],
    },
    merkle: { chunk: 'bar', leaves: 72, root: 'd'.repeat(64) },
    provenance: {
      ai_generated_samples: 0,
      authorship: 'rule_engine',
      assets: [
        {
          id: 'audio.foley.pen_scratch',
          sha256: 'e'.repeat(64),
          license: 'LicenseRef-Sakugra-Studio-Original',
          origin: 'human_recording',
        },
      ],
    },
  };
}

/** Build a tiny valid 24-bit PCM stereo WAV file of exactly `totalSamples` samples. */
function encodeWav24Stereo(samples: number, sampleRate = 48000): Uint8Array {
  const channels = 2;
  const bytesPerSample = 3;
  const dataBytes = samples * channels * bytesPerSample;
  const buf = new Uint8Array(44 + dataBytes);
  const dv = new DataView(buf.buffer);
  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  dv.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * bytesPerSample, true);
  dv.setUint16(32, channels * bytesPerSample, true);
  dv.setUint16(34, 24, true);
  writeAscii(36, 'data');
  dv.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples; i++) {
    // Simple deterministic triangle wave (no Math.sin)
    const phase = (i % 100) / 100;
    const tri = phase < 0.5 ? phase * 4 - 1 : 3 - phase * 4;
    const val = Math.round(tri * 1_500_000);
    for (let c = 0; c < channels; c++) {
      const p = 44 + (i * channels + c) * 3;
      buf[p] = val & 0xff;
      buf[p + 1] = (val >> 8) & 0xff;
      buf[p + 2] = (val >> 16) & 0xff;
    }
  }
  return buf;
}

afterAll(() => {
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe('V5 timelineStage: picture-locked queries without hardcoded frame constants', () => {
  it('drives cameraPush at frame 900, hitstop freeze on 952..959, and impactFlash=1 at frame 960', () => {
    const tl = makeSyntheticTimeline(960, 952);
    const query = createStageTimelineQuery(tl);

    expect(query.next('impact', 900)).toEqual({ id: 'e122', framesUntil: 60 });
    expect(evaluateBurinStageAtFrame(tl, query, 899).cameraPush).toBe(0);

    const f900 = evaluateBurinStageAtFrame(tl, query, 900);
    expect(f900.cameraPush).toBeGreaterThan(0);
    expect(f900.hitstopActive).toBe(false);
    expect(f900.impactFlash).toBe(0);

    const f951 = evaluateBurinStageAtFrame(tl, query, 951);
    expect(f951.hitstopActive).toBe(false);

    const frozenAngle = evaluateBurinStageAtFrame(tl, query, 952).armillaryAngleRad;
    for (let f = 952; f <= 959; f++) {
      const st = evaluateBurinStageAtFrame(tl, query, f);
      expect(st.hitstopActive).toBe(true);
      expect(st.armillaryAngleRad).toBe(frozenAngle);
      expect(st.impactFlash).toBe(0);
    }

    const f960 = evaluateBurinStageAtFrame(tl, query, 960);
    expect(f960.hitstopActive).toBe(false);
    expect(f960.impactFlash).toBe(1);
    expect(f960.shockRingAlpha).toBe(1);

    const f965 = evaluateBurinStageAtFrame(tl, query, 965);
    expect(f965.impactFlash).toBeGreaterThan(0);
    expect(f965.impactFlash).toBeLessThan(1);

    expect(evaluateBurinStageAtFrame(tl, query, 972).impactFlash).toBe(0);
  });

  it('shifts cameraPush, hitstopActive, and impactFlash automatically when impact shifts to frame 480', () => {
    const tl = makeSyntheticTimeline(480, 472);
    const query = createStageTimelineQuery(tl);

    expect(evaluateBurinStageAtFrame(tl, query, 419).cameraPush).toBe(0);
    expect(evaluateBurinStageAtFrame(tl, query, 420).cameraPush).toBeGreaterThan(0);

    expect(evaluateBurinStageAtFrame(tl, query, 471).hitstopActive).toBe(false);
    const frozenAngle = evaluateBurinStageAtFrame(tl, query, 472).armillaryAngleRad;
    for (let f = 472; f <= 479; f++) {
      const st = evaluateBurinStageAtFrame(tl, query, f);
      expect(st.hitstopActive).toBe(true);
      expect(st.armillaryAngleRad).toBe(frozenAngle);
    }

    const f480 = evaluateBurinStageAtFrame(tl, query, 480);
    expect(f480.hitstopActive).toBe(false);
    expect(f480.impactFlash).toBe(1);

    // Original frame 960 is long settled with zero flash or hitstop
    const f960 = evaluateBurinStageAtFrame(tl, query, 960);
    expect(f960.hitstopActive).toBe(false);
    expect(f960.impactFlash).toBe(0);
  });
});

describe('V5 burinNocturneRender: determinism, chunk-split invariance, and Copperplate palette', () => {
  it('is byte-identical across repeat calls and chunked range splits, with >= 22% rag space and zero #FFE845', () => {
    const tl = makeSyntheticTimeline(960, 952);
    const W = 180;
    const H = 320;
    const frameBytes = W * H * 4;

    const a = renderBurinNocturneFrame(960, W, H, tl);
    const b = renderBurinNocturneFrame(960, W, H, tl);
    expect(a.byteLength).toBe(frameBytes);
    expect(createHash('sha256').update(a).digest('hex')).toBe(createHash('sha256').update(b).digest('hex'));

    // Check palette & >= 22% clean rag negative space
    let ragPixels = 0;
    let yellowPixels = 0;
    const [ragR, ragG, ragB] = BURIN_NOCTURNE_PALETTE.rag;
    for (let i = 0; i < a.length; i += 4) {
      const r = a[i];
      const g = a[i + 1];
      const bl = a[i + 2];
      if (r === ragR && g === ragG && bl === ragB) ragPixels++;
      if (r === 0xff && g === 0xe8 && bl === 0x45) yellowPixels++;
    }
    expect(yellowPixels).toBe(0);
    expect(ragPixels / (W * H)).toBeGreaterThanOrEqual(0.22);

    // Repeat calls during hitstop are byte-identical, while cameraPush continues zooming smoothly into impact
    const f952a = renderBurinNocturneFrame(952, W, H, tl);
    const f952b = renderBurinNocturneFrame(952, W, H, tl);
    expect(createHash('sha256').update(f952a).digest('hex')).toBe(createHash('sha256').update(f952b).digest('hex'));

    // Sequential range [950..966) must match chunked splits [950..955), [955..961), [961..966) byte-for-byte
    const full = renderBurinNocturneRange(950, 966, W, H, tl);
    const c0 = renderBurinNocturneRange(950, 955, W, H, tl);
    const c1 = renderBurinNocturneRange(955, 961, W, H, tl);
    const c2 = renderBurinNocturneRange(961, 966, W, H, tl);
    const merged = new Uint8Array(full.byteLength);
    merged.set(c0, 0);
    merged.set(c1, c0.byteLength);
    merged.set(c2, c0.byteLength + c1.byteLength);
    expect(createHash('sha256').update(merged).digest('hex')).toBe(createHash('sha256').update(full).digest('hex'));
  });

  it('meets < 35 ms/frame target at 1080x1920 single-threaded', () => {
    const tl = makeSyntheticTimeline(960, 952);
    const query = createStageTimelineQuery(tl);
    // Warm up JIT once
    renderBurinNocturneFrame(959, 1080, 1920, tl, { query });

    const sampleFrames = [0, 450, 900, 952, 960, 965];
    const t0 = performance.now();
    for (const f of sampleFrames) {
      const buf = renderBurinNocturneFrame(f, 1080, 1920, tl, { query });
      expect(buf.byteLength).toBe(1080 * 1920 * 4);
    }
    const avgMs = (performance.now() - t0) / sampleFrames.length;
    console.log(`[V5-bench] 1080x1920 single-threaded avg=${avgMs.toFixed(2)} ms/frame`);
    expect(avgMs).toBeLessThan(35);
  });
});

describe('V5 moviePipe: FLAC master mux and exactLengthMatch', () => {
  it('preserves default AAC + -shortest and switches cleanly to FLAC without -shortest when requested', () => {
    const defArgs = buildHardwarePipeArgs('libx264', { width: 180, height: 320, fps: 60, wavPath: 'm.wav' }).join(' ');
    expect(defArgs).toContain('-c:a aac -b:a 256k -ar 48000 -shortest');

    const flacArgs = buildHardwarePipeArgs('libx264', {
      width: 180,
      height: 320,
      fps: 60,
      wavPath: 'm.wav',
      audioCodec: 'flac',
      exactLengthMatch: true,
    });
    const flacJoined = flacArgs.join(' ');
    expect(flacJoined).toContain('-c:a flac -ar 48000');
    expect(flacArgs).not.toContain('-shortest');
    expect(flacArgs).not.toContain('-b:a');
  });

  it.skipIf(!FFMPEG_PATH)(
    'muxes 10 frames + 8000-sample 24-bit WAV with audioCodec: "flac" and decodes cleanly',
    async () => {
      mkdirSync(SANDBOX, { recursive: true });
      const wavPath = join(SANDBOX, 'master_10f.wav');
      const mp4Path = join(SANDBOX, 'master_10f_flac.mp4');
      const totalFrames = 10;
      const totalSamples = totalFrames * SAMPLES_PER_FRAME;
      const master = encodeWav24Stereo(totalSamples, SAMPLE_RATE);
      writeFileSync(wavPath, master);

      const tl = makeSyntheticTimeline(6, 4, 20);
      const W = 180;
      const H = 320;
      const pipe = spawnHardwareH264Pipe({
        width: W,
        height: H,
        fps: VIDEO_FPS,
        outPath: mp4Path,
        wavPath,
        audioCodec: 'flac',
        exactLengthMatch: true,
        encoder: 'libx264',
      });

      for (let f = 0; f < totalFrames; f++) {
        const rgba = renderBurinNocturneFrame(f, W, H, tl);
        const rgb = new Uint8Array(W * H * 3);
        for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
          rgb[j] = rgba[i];
          rgb[j + 1] = rgba[i + 1];
          rgb[j + 2] = rgba[i + 2];
        }
        pipe.child.stdin.write(rgb);
      }
      pipe.child.stdin.end();
      await pipe.closed;

      expect(existsSync(mp4Path)).toBe(true);
      expect(statSync(mp4Path).size).toBeGreaterThan(1000);

      const decoded = verifyFlacMasterSync(FFMPEG_PATH!, mp4Path, master, 0);
      expect(decoded.decodedSamples).toBe(totalSamples);
      expect(decoded.maxSampleDiff).toBe(0);
      expect(decoded.exactMatch).toBe(true);
    },
    30_000,
  );
});

describe('V5 source purity & restraint', () => {
  it('uses detMath only, contains zero hardcoded frame constants, and stays under 35 KB with LF', () => {
    const files = [
      resolve(PKG_ROOT, 'src/music/video/timelineStage.ts'),
      resolve(PKG_ROOT, 'src/music/video/burinNocturneRender.ts'),
      resolve(PKG_ROOT, 'src/music/video/index.ts'),
    ];
    const forbiddenMath =
      /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/;
    const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      const code = stripComments(src);
      expect(Buffer.byteLength(src, 'utf8')).toBeLessThan(35 * 1024);
      expect(src).not.toContain('\r\n');
      expect(code).not.toMatch(forbiddenMath);
      expect(code).not.toMatch(/\b(?:900|952|960)\b/);
      expect(src.toLowerCase()).not.toContain('ffe845');
    }
  });
});
