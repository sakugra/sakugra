/**
 * W1-H: parallel worker-pool reel baker + smoke-tested hardware H.264 pipe, the live MCP version / vault stamp (F1),
 * and the X-ray exporter's opt-in worker-pool bake.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VAULT_ASSET_COUNT } from '@sakugra/asset-vault';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { HARDWARE_H264_PIPE_CHAIN, buildHardwarePipeArgs, pickHardwareH264Encoder } from '@sakugra/cinema-gpu/node';
import { DEMO_B10_FPS, DEMO_B10_H, DEMO_B10_W, renderDemoB10Frame } from '../src/encode/demoB10BenchWorker.ts';
import { renderParallelFramesToMp4 } from '../src/encode/parallelFramePipe.ts';
import { callSakugraPluginTool } from '../src/mcpPluginServer.ts';
import { REPO_ROOT } from '../src/server/proc.ts';
import { createXrayShowcaseSpec } from '../src/xrayShowcase/index.ts';
import { renderXrayShowcaseToDir } from '../src/xrayShowcase/renderShowcaseMp4.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-parallel-pipe-${process.pid}`);
const HAS_FFMPEG = resolveFfmpegPath() !== null;
const WORKER = new URL('../src/encode/demoB10BenchWorker.ts', import.meta.url);
const bench = (frames: number, workers: number, tag: string, encoder?: 'auto' | 'libx264') =>
  renderParallelFramesToMp4({ worker: WORKER, workerData: { demoB10: true }, totalFrames: frames, workers, width: DEMO_B10_W, height: DEMO_B10_H, fps: DEMO_B10_FPS, outPath: join(SANDBOX, `${tag}.mp4`), encoder });

beforeAll(() => {
  process.env.SAKUGRA_MCP_MIRROR = '0';
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(SANDBOX, { recursive: true });
});
afterAll(() => rmSync(SANDBOX, { recursive: true, force: true }));

describe('hardware H.264 pipe args', () => {
  it('VAAPI gets the render node, nearest scale, bt709 tags and nv12 hwupload; WAV muxes as AAC 256k', () => {
    const a = buildHardwarePipeArgs('h264_vaapi', { width: 540, height: 960, fps: 60, scale: [1080, 1920], wavPath: 'a.wav' }, '/dev/dri/renderD128').join(' ');
    expect(a).toContain('-vaapi_device /dev/dri/renderD128 -f rawvideo -pix_fmt rgb24 -s 540x960');
    expect(a).toMatch(/-vf scale=1080:1920:flags=neighbor,format=rgb24,scale=out_color_matrix=bt709:out_range=tv,setparams=[^ ]+,format=nv12,hwupload -c:v h264_vaapi/);
    expect(a).toContain('-colorspace bt709 -color_primaries bt709 -color_trc bt709');
    expect(a).toContain('-c:a aac -b:a 256k -ar 48000 -shortest');
    const x = buildHardwarePipeArgs('libx264', { width: 540, height: 960, fps: 60 });
    expect(x.join(' ')).not.toMatch(/hwupload|vaapi_device|-c:a/);
    expect(x).toContain('libx264');
  });

  it.skipIf(!HAS_FFMPEG)('smoke-tests the chain and lands on a working encoder', () => {
    const enc = pickHardwareH264Encoder('auto');
    expect(HARDWARE_H264_PIPE_CHAIN).toContain(enc);
    expect(pickHardwareH264Encoder('libx264')).toBe('libx264');
    console.log(`[W1-H] encoderUsed=${enc}`);
  }, 60_000);
});

describe.skipIf(!HAS_FFMPEG)('renderParallelFramesToMp4 (540x960 B10 bench worker)', () => {
  it('raw stream is identical for 1 and 6 workers and to a serial render; same encoder input gives the same MP4', async () => {
    const N = 24;
    const serial = createHash('sha256');
    for (let f = 0; f < N; f++) serial.update(renderDemoB10Frame(f));
    const one = await bench(N, 1, 'w1', 'libx264');
    const six = await bench(N, 6, 'w6', 'libx264');
    expect(one.rawFramesSha256).toBe(serial.digest('hex'));
    expect(six.rawFramesSha256).toBe(one.rawFramesSha256);
    expect(six.mp4Sha256).toBe(one.mp4Sha256);
    expect([one.encoderUsed, six.frames, six.workers]).toEqual(['libx264', N, 6]);
    expect(createHash('sha256').update(readFileSync(join(SANDBOX, 'w6.mp4'))).digest('hex')).toBe(six.mp4Sha256);
  }, 180_000);

  it('benchmarks serial vs pool on the auto (hardware) encoder', async () => {
    const N = 120;
    const one = await bench(N, 1, 'bench1', 'auto');
    const pool = await bench(N, 12, 'bench12', 'auto');
    expect(pool.rawFramesSha256).toBe(one.rawFramesSha256);
    console.log(`[W1-H] bench ${N}f 540x960 encoder=${pool.encoderUsed} 1w=${one.elapsedMs}ms 12w=${pool.elapsedMs}ms speedup=${(one.elapsedMs / pool.elapsedMs).toFixed(2)}x`);
  }, 300_000);

  it('rejects a worker frame of the wrong size', async () => {
    await expect(renderParallelFramesToMp4({ worker: WORKER, workerData: { demoB10: true }, totalFrames: 2, workers: 1, width: 64, height: 64, fps: 30, outPath: join(SANDBOX, 'bad.mp4'), encoder: 'libx264' })).rejects.toThrow(/expected 12288/);
  }, 60_000);

  it('X-ray exporter bakes on the worker pool when workers > 1', async () => {
    const spec = createXrayShowcaseSpec('sprite_arena_8dir', { width: 480, height: 320, fps: 30, durationSec: 0.5, slug: 'w1h-xray', forceBoxes: true });
    const r = await renderXrayShowcaseToDir(spec, { exportRoot: join(SANDBOX, 'exports'), workers: 3 });
    expect(r).toMatchObject({ ok: true, frames: 15, bake: { frames: 15, workers: 3 } });
    expect(createHash('sha256').update(readFileSync(join(SANDBOX, 'exports', r.files.mp4))).digest('hex')).toBe(r.sha256.mp4);
  }, 180_000);
});

describe('live MCP stamp (F1)', () => {
  it('sakugra_describe_studio reports git_rev, vault_count and the vault index SHA-256', async () => {
    const s = (await callSakugraPluginTool('sakugra_describe_studio', {})).structured as Any;
    expect(s.git_rev).toMatch(/^(?:[0-9a-f]{40}|unknown)$/);
    expect(s.vault_count).toBe(VAULT_ASSET_COUNT);
    expect(s.vault_sha256).toBe(createHash('sha256').update(readFileSync(join(REPO_ROOT, 'vault/index.json'))).digest('hex'));
  });

  it('sakugra_asset_pull_sheet sees all vault assets including founder_atelier_bust', async () => {
    const s = (await callSakugraPluginTool('sakugra_asset_pull_sheet', {})).structured as Any;
    expect(s.count).toBe(VAULT_ASSET_COUNT);
    expect(s.assets.map((a: Any) => a.id)).toContain('visual.props.founder_atelier_bust');
  });
});
