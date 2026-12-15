import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  VIDEO_FPS, createMusicReceipt, verifyMusicReceipt, verifyProvenanceReceipt, type ProvenanceAssetEntry,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import {
  createRgbaHardwareH264Stream, type RgbaHardwareStreamWriter,
} from '../../../../cinema-gpu/src/moviePipe.ts';
import type { RenderMusicVideoOptions, RenderMusicVideoResult } from '../renderMusicVideo.ts';
import { DEFAULT_PICTURE_LANE_ID, PictureLaneRegistry, type PictureLaneSelection } from './pictureLane.ts';
import { runPictureLaneFrames } from './runPictureLaneFrames.ts';

export interface PictureLaneMusicVideoOptions extends RenderMusicVideoOptions {
  readonly pictureLane?: PictureLaneSelection;
  readonly pictureLanes?: PictureLaneRegistry;
  readonly workers?: number;
  readonly maxInFlight?: number;
}

/** Build the music-video bundle with a compiled timeline driving its selectable picture lane. */
export async function renderMusicVideo(options: PictureLaneMusicVideoOptions = {}): Promise<RenderMusicVideoResult> {
  const {
    renderMusicVideo: renderBurinMusicVideo, verifyFlacMasterSync, verifySocialDecodedAudio,
  } = await import('../renderMusicVideo.ts');
  if (options.skipVideo) return renderBurinMusicVideo(options);
  const lane = (options.pictureLanes ?? new PictureLaneRegistry()).resolve(options.pictureLane);
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) throw new Error('renderMusicVideo: ffmpeg binary not found');
  const { width = 1080, height = 1920 } = options;
  const result = await renderBurinMusicVideo({ ...options, skipVideo: true });
  const { outDir, audio } = result;
  const masterPath = join(outDir, 'video_master.mp4');
  const socialPath = join(outDir, 'video_social.mp4');
  const socialWav = join(outDir, '.social_premaster_48k24.wav');
  const settings = {
    width, height, fps: VIDEO_FPS, encoder: options.encoder ?? 'auto',
    ffmpegPath: ffmpeg, exactLengthMatch: true, inputPixelFormat: 'rgba',
  } as const;
  const streams: RgbaHardwareStreamWriter[] = [];
  writeFileSync(socialWav, audio.social.wav24);
  try {
    const master = createRgbaHardwareH264Stream({
      ...settings, outPath: masterPath, wavPath: result.files['master_48k24.wav'], audioCodec: 'flac',
    });
    streams.push(master);
    const social = createRgbaHardwareH264Stream({
      ...settings, outPath: socialPath, wavPath: socialWav, audioCodec: 'aac', audioBitrateKbps: 256,
    });
    streams.push(social);
    await runPictureLaneFrames({
      timeline: audio.timeline, width, height, pictureLane: lane, workers: options.workers, maxInFlight: options.maxInFlight,
      async onFrame(_frame, rgba) {
        await Promise.all([master.writeFrame(rgba), social.writeFrame(rgba)]);
      },
    });
    const outputs = await Promise.all(streams.map((stream) => stream.finish()));
    const flacSync = verifyFlacMasterSync(ffmpeg, masterPath, audio.master.wav24, audio.mixPlan.impacts[0]?.hit ?? audio.mixPlan.climaxSample);
    const socialDecode = verifySocialDecodedAudio(ffmpeg, socialPath);
    const names = ['video_master.mp4', 'video_social.mp4'];
    const videoAssets: ProvenanceAssetEntry[] = outputs.map((output, i) => ({
      path: names[i], bytes: output.bytes, sha256: output.sha256, dimensions: [width, height], format: 'mp4',
    }));
    const files = { ...result.files, 'video_master.mp4': masterPath, 'video_social.mp4': socialPath };
    const audioReceipt = result.receipt;
    const receipt = createMusicReceipt({
      bundleId: audioReceipt.bundle_id,
      seed: audioReceipt.seed,
      projectSalt: audioReceipt.project_salt,
      engineBuild: audioReceipt.engine_build,
      authorship: audioReceipt.authorship,
      styleCartridges: audioReceipt.style_cartridges,
      kernels: lane.id === DEFAULT_PICTURE_LANE_ID ? audioReceipt.kernels : [...audioReceipt.kernels, `picture-lane/${lane.id}`],
      assets: [...audioReceipt.assets, ...videoAssets],
      audio: audioReceipt.audio,
      computeMode: 'cpu_exact',
      renderBackend: `sakugra-music-float64-cpu+${master.encoder}`,
      crossVendorBitExact: true,
    });
    const bytes = Object.fromEntries(receipt.assets.map((asset) => [asset.path, readFileSync(join(outDir, asset.path))]));
    const errors = [...verifyMusicReceipt(receipt, bytes), ...verifyProvenanceReceipt(receipt, bytes)];
    if (errors.length) throw new Error(`renderMusicVideo: final receipt verification failed: ${errors.join(', ')}`);
    writeFileSync(result.files['receipt.json'], `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    return { ...result, encoder: master.encoder, flacSync, socialDecode, receipt, files };
  } catch (error) {
    streams.forEach((stream) => stream.abort());
    await Promise.allSettled(streams.map((stream) => stream.finish()));
    throw error;
  } finally {
    rmSync(socialWav, { force: true });
  }
}
