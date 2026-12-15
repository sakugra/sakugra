import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { encodeDualOutput, guardMaxrateBps, mobileMp4Args } from '../src/encode/dualOutput.ts';
import { openFilmMp4Sink } from '../src/mcp/filmMp4.ts';

describe('dual output', () => {
  it('builds the exact mobile argument vector', () => {
    const a = mobileMp4Args('in.mp4', 'out.mp4').join(' ');
    expect(a).toContain('-c:v libx264 -crf 22 -maxrate 14M -bufsize 28M -pix_fmt yuv420p');
    expect(a).toContain('-movflags +faststart -c:a aac -b:a 256k -ar 48000 -ac 2 -flags:a +bitexact');
  });

  it('derives the size-guard maxrate from duration', () => {
    expect(guardMaxrateBps(60)).toBe(Math.floor((95 * 1024 * 1024 * 8) / 60 - 256000));
  });

  const ffmpeg = resolveFfmpegPath();
  const dir = mkdtempSync(join(tmpdir(), 'dual-output-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const frames = async (sink: { write(px: Uint8Array): Promise<void> }) => {
    for (let i = 0; i < 12; i++) await sink.write(new Uint8Array(64 * 64 * 4).fill(60 + i));
  };
  const run = (name: string, limits?: { softBytes?: number; hardBytes?: number }) => encodeDualOutput({
    ffmpeg: ffmpeg!, width: 64, height: 64, fps: 60, durationSec: 0.2, limits,
    archivePath: join(dir, `${name}.mp4`), mobilePath: join(dir, `${name}.mobile.mp4`), writeFrames: frames,
  });

  it.skipIf(!ffmpeg)('writes a bit-reproducible archive and a mobile copy', async () => {
    const a = await run('a');
    const b = await run('b');
    expect(a.archive.sha256).toBe(b.archive.sha256);
    expect(a.archive.rawFramesSha256).toBe(b.archive.rawFramesSha256);
    expect(a.mobile.sha256).toBe(b.mobile.sha256);
    expect(a.mobile).toMatchObject({ crf: 22, reencoded: false, maxrate: '14M' });
  }, 60_000);

  it.skipIf(!ffmpeg)('re-encodes once above the soft limit and throws above the hard limit', async () => {
    const guarded = await run('soft', { softBytes: 1 , hardBytes: 10_000_000 });
    expect(guarded.mobile.reencoded).toBe(true);
    // 0.2 s would give a formula rate far above 14M; the guard clamps to the default cap.
    expect(guardMaxrateBps(0.2)).toBeGreaterThan(14_000_000);
    expect(guarded.mobile.maxrate).toBe('14000000');
    await expect(run('hard', { softBytes: 1, hardBytes: 2 })).rejects.toThrow(/hard limit/);
  }, 60_000);

  it.skipIf(!ffmpeg)('muxes audio as AAC by default and ALAC only on explicit opt-in', async () => {
    const wav = join(dir, 'tone.wav');
    // 0.2 s of 48 kHz stereo 16-bit silence with a minimal RIFF header.
    const samples = 9600, data = Buffer.alloc(samples * 4), head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48000, 24); head.writeUInt32LE(192000, 28);
    head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
    writeFileSync(wav, Buffer.concat([head, data]));
    const probe = async (audioCodec?: 'alac' | 'aac') => {
      const out = join(dir, `audio-${audioCodec ?? 'default'}.mp4`);
      const sink = openFilmMp4Sink({ ffmpeg: ffmpeg!, outPath: out, width: 64, height: 64, fps: 60, wavPath: wav, audioCodec });
      await frames(sink);
      await sink.end();
      const { spawnSync } = await import('node:child_process');
      return spawnSync(ffmpeg!, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr;
    };
    expect(await probe()).toMatch(/Audio: aac/);
    expect(await probe('alac')).toMatch(/Audio: alac/);
  }, 60_000);
});
