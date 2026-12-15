import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLE_CARTRIDGE_BY_ID } from '@sakugra/contracts';
import { resolveGodotPath } from '@sakugra/contracts/node-host';
import { describe, expect, it } from 'vitest';
import { applyCartridgeToCinemaDoc, createWallStreetLightspeedCinemaDoc } from '../src/index.ts';
import {
  aviDimensions,
  buildH264EncodeArgs,
  buildHardwarePipeArgs,
  computeProfileBitrateKbps,
  pngDimensions,
  probeAvailableH264Encoders,
  renderCinemaShotPreviewVulkan,
  resolveH264Encoder,
} from '../src/moviePipe.ts';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PKG_ROOT, '..', '..');
const HAS_GODOT = existsSync(resolveGodotPath());

describe('@sakugra/cinema-gpu Slice D: resolution parity + authored energy', () => {
  it('reads PNG IHDR and AVI avih dimensions, rejecting non-media bytes', () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 960);
    new DataView(png.buffer).setUint32(20, 540);
    expect(pngDimensions(png)).toEqual([960, 540]);
    expect(() => pngDimensions(new Uint8Array(40))).toThrow(/not a PNG/);

    const avi = Buffer.alloc(128);
    avi.write('RIFF', 0, 'ascii');
    avi.write('AVI LIST', 8, 'ascii');
    avi.write('avih', 24, 'ascii');
    avi.writeUInt32LE(56, 28);
    avi.writeUInt32LE(1920, 32 + 32);
    avi.writeUInt32LE(1080, 32 + 36);
    const dir = join(REPO_ROOT, '.tools', 'tmp', 'test_slice_d_avi');
    mkdirSync(dir, { recursive: true });
    try {
      writeFileSync(join(dir, 'h.avi'), avi);
      expect(aviDimensions(join(dir, 'h.avi'))).toEqual([1920, 1080]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('cartridge bloom only caps authored bloom and never rescales authored emission energy', () => {
    const base = createWallStreetLightspeedCinemaDoc({ aspect: '16:9' });
    const energyOf = new Map(base.materials.map((m) => [m.id, m.emissionEnergy]));
    for (const id of Object.keys(STYLE_CARTRIDGE_BY_ID)) {
      const out = applyCartridgeToCinemaDoc(base, id);
      expect(out.postFx.bloomIntensity).toBeLessThanOrEqual(base.postFx.bloomIntensity);
      expect(out.postFx.bloomIntensity).toBeLessThanOrEqual(STYLE_CARTRIDGE_BY_ID[id].glslPreset.bloom + 1e-9);
      for (const m of out.materials) expect(m.emissionEnergy).toBe(energyOf.get(m.id));
    }
    const low = { ...base, postFx: { ...base.postFx, bloomIntensity: 0.1 } };
    for (const id of Object.keys(STYLE_CARTRIDGE_BY_ID)) {
      expect(applyCartridgeToCinemaDoc(low, id).postFx.bloomIntensity).toBeLessThanOrEqual(0.1);
    }
  });

  it('probes available H.264 encoders safely and falls back to libx264 on spawn error or empty output', () => {
    const fakeSpawnOk = (() => ({
      status: 0,
      stdout: [
        'Encoders:',
        ' V..... libx264              libx264 H.264',
        ' V....D h264_nvenc           NVIDIA NVENC H.264 encoder',
        ' V....D h264_vaapi           H.264/AVC (VAAPI)',
      ].join('\n'),
      stderr: '',
    })) as unknown as typeof import('node:child_process').spawnSync;
    const probed = probeAvailableH264Encoders('/usr/bin/ffmpeg', { spawnFn: fakeSpawnOk });
    expect([...probed].sort()).toEqual(['h264_nvenc', 'h264_vaapi', 'libx264']);

    const fakeSpawnEmpty = (() => ({ status: 0, stdout: '', stderr: '' })) as unknown as typeof import('node:child_process').spawnSync;
    expect([...probeAvailableH264Encoders('/usr/bin/ffmpeg', { spawnFn: fakeSpawnEmpty })]).toEqual(['libx264']);

    const fakeSpawnThrow = (() => {
      throw new Error('spawn failed');
    }) as unknown as typeof import('node:child_process').spawnSync;
    expect([...probeAvailableH264Encoders('/usr/bin/ffmpeg', { spawnFn: fakeSpawnThrow })]).toEqual(['libx264']);
  });

  it('resolves H.264 encoders for linux/darwin/win32 and falls back to libx264 without crashing', () => {
    expect(resolveH264Encoder('h264_nvenc', { available: new Set(['libx264', 'h264_nvenc']), platform: 'linux' })).toMatchObject({
      encoder: 'h264_nvenc',
      fallbackFrom: null,
    });
    expect(resolveH264Encoder('h264_videotoolbox', { available: new Set(['libx264', 'h264_videotoolbox']), platform: 'darwin' })).toMatchObject({
      encoder: 'h264_videotoolbox',
      fallbackFrom: null,
    });
    expect(resolveH264Encoder('h264_vaapi', { available: new Set(['libx264', 'h264_vaapi']), platform: 'linux', vaapiDevice: '/dev/dri/renderD128' })).toMatchObject({
      encoder: 'h264_vaapi',
      fallbackFrom: null,
    });
    // Missing VA-API device falls back to libx264 cleanly
    expect(resolveH264Encoder('h264_vaapi', { available: new Set(['libx264', 'h264_vaapi']), platform: 'linux', vaapiDevice: null })).toMatchObject({
      encoder: 'libx264',
      fallbackFrom: 'h264_vaapi',
    });
    // Missing requested HW encoder falls back to libx264 cleanly
    expect(resolveH264Encoder('h264_nvenc', { available: new Set(['libx264']), platform: 'linux' })).toMatchObject({
      encoder: 'libx264',
      fallbackFrom: 'h264_nvenc',
    });

    // auto selection across platforms
    expect(resolveH264Encoder('auto', { available: new Set(['libx264', 'h264_videotoolbox']), platform: 'darwin' }).encoder).toBe('h264_videotoolbox');
    expect(resolveH264Encoder('auto', { available: new Set(['libx264', 'h264_nvenc', 'h264_vaapi']), platform: 'linux', vaapiDevice: '/dev/dri/renderD128' }).encoder).toBe('h264_nvenc');
    expect(resolveH264Encoder('auto', { available: new Set(['libx264', 'h264_vaapi', 'h264_amf']), platform: 'linux', vaapiDevice: '/dev/dri/renderD128' }).encoder).toBe('h264_vaapi');
    expect(resolveH264Encoder('auto', { available: new Set(['libx264', 'h264_vaapi', 'h264_amf']), platform: 'linux', vaapiDevice: null }).encoder).toBe('h264_amf');
    expect(resolveH264Encoder('auto', { available: new Set(['libx264', 'h264_amf']), platform: 'win32' }).encoder).toBe('h264_amf');
    expect(resolveH264Encoder('auto', { available: new Set(['libx264', 'h264_nvenc', 'h264_amf']), platform: 'win32' }).encoder).toBe('h264_nvenc');
    expect(resolveH264Encoder('auto', { available: new Set(['libx264']), platform: 'darwin' }).encoder).toBe('libx264');
  });

  it('builds ffmpeg preInputArgs and codecArgs for every resolved encoder', () => {
    expect(buildH264EncodeArgs('h264_nvenc')).toEqual({
      preInputArgs: [],
      codecArgs: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '12M', '-maxrate', '16M', '-bufsize', '32M', '-pix_fmt', 'yuv420p'],
    });
    expect(buildH264EncodeArgs('h264_videotoolbox')).toEqual({
      preInputArgs: [],
      codecArgs: ['-c:v', 'h264_videotoolbox', '-b:v', '12M', '-maxrate', '16M', '-bufsize', '32M', '-pix_fmt', 'yuv420p'],
    });
    expect(buildH264EncodeArgs('h264_amf')).toEqual({
      preInputArgs: [],
      codecArgs: ['-c:v', 'h264_amf', '-rc', 'vbr_peak', '-b:v', '12M', '-maxrate', '16M', '-bufsize', '32M', '-pix_fmt', 'yuv420p'],
    });
    expect(buildH264EncodeArgs('h264_vaapi', '/dev/dri/renderD128')).toEqual({
      preInputArgs: ['-vaapi_device', '/dev/dri/renderD128'],
      codecArgs: ['-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-rc_mode', 'VBR', '-b:v', '12M', '-maxrate', '16M'],
    });
    expect(buildH264EncodeArgs('libx264')).toEqual({
      preInputArgs: [],
      codecArgs: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-maxrate', '16M', '-bufsize', '32M', '-pix_fmt', 'yuv420p'],
    });
    expect(buildH264EncodeArgs('libx264', null, { profile: 'archival' })).toEqual(buildH264EncodeArgs('libx264'));
  });

  it('builds duration-aware social_master and qa_proxy presets within MiB caps while leaving archival bit-identical', () => {
    const archivalPipe = buildHardwarePipeArgs('libx264', { width: 1080, height: 1920, fps: 60, wavPath: 'a.wav' });
    expect(archivalPipe).toEqual(buildHardwarePipeArgs('libx264', { width: 1080, height: 1920, fps: 60, wavPath: 'a.wav', profile: 'archival' }));
    expect(archivalPipe).not.toContain('-maxrate');

    for (const durationSec of [45, 180]) {
      const socialKbps = computeProfileBitrateKbps('social_master', durationSec, 256);
      const socialMaxBytes = ((socialKbps + 256) * 1000 * durationSec) / 8;
      expect(socialMaxBytes).toBeLessThanOrEqual(185 * 1024 * 1024);
      expect(socialMaxBytes).toBeLessThan(200 * 1024 * 1024);

      const socialArgs = buildHardwarePipeArgs('libx264', {
        width: 1080, height: 1920, fps: 60, wavPath: 'a.wav', profile: 'social_master', durationSec,
      });
      expect(socialArgs).toContain('-crf');
      expect(socialArgs[socialArgs.indexOf('-crf') + 1]).toBe('20');
      expect(socialArgs[socialArgs.indexOf('-maxrate') + 1]).toBe(`${socialKbps}k`);
      expect(socialArgs[socialArgs.indexOf('-bufsize') + 1]).toBe(`${socialKbps * 2}k`);
      expect(socialArgs[socialArgs.indexOf('-b:a') + 1]).toBe('256k');

      const qaKbps = computeProfileBitrateKbps('qa_proxy', durationSec, 128);
      const qaMaxBytes = ((qaKbps + 128) * 1000 * durationSec) / 8;
      expect(qaMaxBytes).toBeLessThanOrEqual(90 * 1024 * 1024);
      expect(qaMaxBytes).toBeLessThan(95 * 1024 * 1024);

      const qaArgs = buildHardwarePipeArgs('libx264', {
        width: 1920, height: 1080, fps: 60, wavPath: 'a.wav', profile: 'qa_proxy', durationSec,
      });
      expect(qaArgs[qaArgs.indexOf('-crf') + 1]).toBe('21');
      expect(qaArgs[qaArgs.indexOf('-maxrate') + 1]).toBe(`${qaKbps}k`);
      expect(qaArgs[qaArgs.indexOf('-bufsize') + 1]).toBe(`${qaKbps * 2}k`);
      expect(qaArgs[qaArgs.indexOf('-b:a') + 1]).toBe('128k');
      const vf = qaArgs[qaArgs.indexOf('-vf') + 1];
      expect(vf).toMatch(/scale=720:406:flags=lanczos/);

      const qaPortrait = buildHardwarePipeArgs('libx264', {
        width: 1080, height: 1920, fps: 60, profile: 'qa_proxy', durationSec,
      });
      expect(qaPortrait[qaPortrait.indexOf('-vf') + 1]).toMatch(/scale=720:1280:flags=lanczos/);
    }
  });

  it.runIf(HAS_GODOT)('renders a real 960x540 16:9 Vulkan preview, wires authored beam energy/color, and leaves no .godot in the package', () => {
    const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 2.4, aspect: '16:9' });
    doc.materials = doc.materials.map((m) =>
      m.kind === 'LASER_BEAM_VOLUMETRIC' ? { ...m, emissionHex: 'ffb000', emissionEnergy: 2.6 } : m,
    );
    const shot = renderCinemaShotPreviewVulkan({ doc, tSec: 1.0, repoRoot: REPO_ROOT, width: 960, height: 540 });
    expect(pngDimensions(shot.pngBytes)).toEqual([960, 540]);
    expect(shot.godotLog).toMatch(/cinema_runner: beam \S+ energy=2\.600 color=ffb000/);
    expect(existsSync(join(PKG_ROOT, 'godot-runtime', '.godot'))).toBe(false);
  }, 60_000);
});
