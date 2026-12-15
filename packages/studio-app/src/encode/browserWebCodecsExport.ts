/**
 * Browser-first 60fps WebCodecs MP4 Exporter with deterministic Pure-TS H.264 Fallback.
 *
 * Uses `globalThis.VideoEncoder` + `globalThis.VideoFrame` (`codec: 'avc1.42001f'`, `framerate: 60`)
 * when available in Chromium/Edge and automatically falls back to `encodeRgbaToBaselineAvcIFrameSamples`
 * + `muxMp4Pure` in Node or environments without WebCodecs. Zero external dependencies, `ai_generated_pixels: 0`.
 */
import {
  type Mp4AudioTrackSpec,
  type Mp4VideoSample,
  sha256Hex,
} from '@sakugra/contracts';
import { encodeRgbaToBaselineAvcIFrameSamples, muxMp4Pure } from './mp4MuxerPure.ts';

export interface WebCodecsMp4ExportOptions {
  width: number;
  height: number;
  fps?: number;
  frameCount: number;
  renderFrameRgba: (frameIndex: number) => Uint8Array | Promise<Uint8Array>;
  wavBytes?: Uint8Array;
  cartridgeId?: string;
  title?: string;
}

export interface WebCodecsMp4ExportResult {
  mp4Bytes: Uint8Array;
  mp4Sha256: string;
  wavSha256: string | null;
  encoderUsed: 'webcodecs_avc1' | 'pure_ts_avc1_ipcm';
  provenance: Record<string, unknown>;
}

interface EncodedChunkLike {
  readonly type: string;
  readonly byteLength: number;
  readonly duration?: number | null;
  copyTo(destination: Uint8Array): void;
}

interface DecoderConfigMetadataLike {
  readonly decoderConfig?: {
    readonly description?: ArrayBuffer | ArrayBufferView;
  };
}

interface VideoEncoderConfigLike {
  codec: string;
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
  avc?: { format: 'avc' | 'annexb' };
}

interface VideoEncoderLike {
  configure(config: VideoEncoderConfigLike): void;
  encode(frame: unknown, options?: { keyFrame?: boolean }): void;
  flush(): Promise<void>;
  close(): void;
}

interface VideoEncoderStaticLike {
  new (init: {
    output: (chunk: EncodedChunkLike, metadata?: DecoderConfigMetadataLike) => void;
    error: (err: unknown) => void;
  }): VideoEncoderLike;
  isConfigSupported?: (config: VideoEncoderConfigLike) => Promise<{ supported: boolean }>;
}

interface VideoFrameStaticLike {
  new (
    data: BufferSource,
    init: { format: string; codedWidth: number; codedHeight: number; timestamp: number; duration?: number },
  ): { close(): void };
}

/** Parses an uncompressed 16-bit PCM RIFF/WAVE buffer into an `Mp4AudioTrackSpec`. */
export function parseWavPcm16(wavBytes: Uint8Array): Mp4AudioTrackSpec | undefined {
  if (wavBytes.byteLength < 44) return undefined;
  const dv = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const riff = String.fromCharCode(wavBytes[0], wavBytes[1], wavBytes[2], wavBytes[3]);
  const wave = String.fromCharCode(wavBytes[8], wavBytes[9], wavBytes[10], wavBytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') return undefined;

  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let audioFormat = 0;
  let dataStart = -1;
  let dataLen = 0;

  let off = 12;
  while (off + 8 <= wavBytes.byteLength) {
    const id = String.fromCharCode(wavBytes[off], wavBytes[off + 1], wavBytes[off + 2], wavBytes[off + 3]);
    const size = dv.getUint32(off + 4, true);
    const body = off + 8;
    if (body + size > wavBytes.byteLength) break;
    if (id === 'fmt ' && size >= 16) {
      audioFormat = dv.getUint16(body, true);
      channels = dv.getUint16(body + 2, true);
      sampleRate = dv.getUint32(body + 4, true);
      bitsPerSample = dv.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataStart = body;
      dataLen = size;
    }
    off = body + size + (size & 1);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || sampleRate < 1 || dataStart < 0) {
    return undefined;
  }
  const sampleCount = Math.floor(dataLen / 2);
  const pcmInt16Interleaved = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    pcmInt16Interleaved[i] = dv.getInt16(dataStart + i * 2, true);
  }
  return { sampleRate, channels, pcmInt16Interleaved };
}

function toUint8Array(buf: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (buf instanceof Uint8Array) return buf;
  if (ArrayBuffer.isView(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  return new Uint8Array(buf);
}

function splitAnnexBNalsSimple(bytes: Uint8Array): Uint8Array[] {
  const starts: { pos: number; scLen: number }[] = [];
  for (let i = 0; i + 2 < bytes.byteLength; i++) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) {
      if (i + 3 < bytes.byteLength && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
        starts.push({ pos: i, scLen: 4 });
        i += 3;
      } else if (bytes[i + 2] === 1) {
        starts.push({ pos: i, scLen: 3 });
        i += 2;
      }
    }
  }
  const out: Uint8Array[] = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i].pos + starts[i].scLen;
    const e = i + 1 < starts.length ? starts[i + 1].pos : bytes.byteLength;
    if (e > s) out.push(bytes.subarray(s, e));
  }
  return out;
}

function extractSpsPps(desc: Uint8Array): { sps: Uint8Array | null; pps: Uint8Array | null } {
  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  // AVCDecoderConfigurationRecord starts with configurationVersion = 1.
  if (desc.byteLength >= 7 && desc[0] === 1 && !(desc[1] === 0 && desc[2] === 0)) {
    let off = 5;
    const numSps = desc[off++] & 0x1f;
    for (let i = 0; i < numSps && off + 2 <= desc.byteLength; i++) {
      const len = (desc[off] << 8) | desc[off + 1];
      off += 2;
      if (off + len <= desc.byteLength && !sps && len > 0) sps = desc.slice(off, off + len);
      off += len;
    }
    if (off < desc.byteLength) {
      const numPps = desc[off++];
      for (let i = 0; i < numPps && off + 2 <= desc.byteLength; i++) {
        const len = (desc[off] << 8) | desc[off + 1];
        off += 2;
        if (off + len <= desc.byteLength && !pps && len > 0) pps = desc.slice(off, off + len);
        off += len;
      }
    }
    if (sps && pps) return { sps, pps };
  }

  for (const nal of splitAnnexBNalsSimple(desc)) {
    const nalType = nal[0] & 0x1f;
    if (nalType === 7 && !sps) sps = nal.slice();
    else if (nalType === 8 && !pps) pps = nal.slice();
  }
  return { sps, pps };
}

async function tryEncodeWithWebCodecs(
  opts: WebCodecsMp4ExportOptions,
  fps: number,
): Promise<{ sps: Uint8Array; pps: Uint8Array; samples: Mp4VideoSample[] } | null> {
  const g = globalThis as { VideoEncoder?: VideoEncoderStaticLike; VideoFrame?: VideoFrameStaticLike };
  const EncoderCtor = g.VideoEncoder;
  const FrameCtor = g.VideoFrame;
  if (typeof EncoderCtor !== 'function' || typeof FrameCtor !== 'function') return null;

  const config: VideoEncoderConfigLike = {
    codec: 'avc1.42001f',
    width: opts.width,
    height: opts.height,
    bitrate: Math.max(800_000, Math.round(opts.width * opts.height * fps * 0.12)),
    framerate: fps,
  };

  if (typeof EncoderCtor.isConfigSupported === 'function') {
    const support = await EncoderCtor.isConfigSupported(config).catch(() => ({ supported: false }));
    if (!support?.supported) return null;
  }

  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  let encodeError: unknown = null;
  const samples: Mp4VideoSample[] = [];
  const frameDurationUs = Math.round(1_000_000 / fps);

  const encoder = new EncoderCtor({
    output: (chunk, metadata) => {
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      if (metadata?.decoderConfig?.description) {
        const extracted = extractSpsPps(toUint8Array(metadata.decoderConfig.description));
        if (extracted.sps) sps = extracted.sps;
        if (extracted.pps) pps = extracted.pps;
      }
      if (!sps || !pps) {
        const fromChunk = extractSpsPps(buf);
        if (fromChunk.sps && !sps) sps = fromChunk.sps;
        if (fromChunk.pps && !pps) pps = fromChunk.pps;
      }
      const durationTicks =
        chunk.duration && chunk.duration > 0 ? Math.max(1, Math.round((chunk.duration / 1_000_000) * fps * 1000)) : 1000;
      samples.push({
        data: buf,
        durationTicks,
        isKeyframe: chunk.type === 'key',
      });
    },
    error: (err) => {
      encodeError = err;
    },
  });

  try {
    encoder.configure(config);
    for (let i = 0; i < opts.frameCount; i++) {
      const rgba = await opts.renderFrameRgba(i);
      const timestamp = Math.round((i * 1_000_000) / fps);
      const frame = new FrameCtor(rgba as unknown as BufferSource, {
        format: 'RGBA',
        codedWidth: opts.width,
        codedHeight: opts.height,
        timestamp,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: i === 0 || i % fps === 0 });
      } finally {
        frame.close();
      }
    }
    await encoder.flush();
  } catch {
    return null;
  } finally {
    try {
      encoder.close();
    } catch {
      // ignore close errors during fallback
    }
  }

  if (encodeError || !sps || !pps || samples.length !== opts.frameCount) return null;
  return { sps, pps, samples };
}

/**
 * Exports a deterministic 60fps H.264 `.mp4` using browser `VideoEncoder` when available,
 * falling back seamlessly to the zero-dependency pure-TS H.264 Baseline `I_PCM` encoder + ISOBMFF muxer.
 */
export async function export60FpsMp4WebCodecs(opts: WebCodecsMp4ExportOptions): Promise<WebCodecsMp4ExportResult> {
  if (opts.frameCount < 1) throw new Error('export60FpsMp4WebCodecs requires frameCount >= 1');
  const fps = opts.fps ?? 60;
  const audio = opts.wavBytes ? parseWavPcm16(opts.wavBytes) : undefined;
  const wavSha256 = opts.wavBytes ? sha256Hex(opts.wavBytes) : null;

  const webCodecsOut = await tryEncodeWithWebCodecs(opts, fps);
  let encoderUsed: 'webcodecs_avc1' | 'pure_ts_avc1_ipcm';
  let encoded: { sps: Uint8Array; pps: Uint8Array; samples: Mp4VideoSample[] };

  if (webCodecsOut) {
    encoderUsed = 'webcodecs_avc1';
    encoded = webCodecsOut;
  } else {
    encoderUsed = 'pure_ts_avc1_ipcm';
    const frames: Uint8Array[] = [];
    for (let i = 0; i < opts.frameCount; i++) frames.push(await opts.renderFrameRgba(i));
    encoded = encodeRgbaToBaselineAvcIFrameSamples(frames, opts.width, opts.height);
  }

  const muxed = muxMp4Pure({
    width: opts.width,
    height: opts.height,
    fps,
    sps: encoded.sps,
    pps: encoded.pps,
    samples: encoded.samples,
    audio,
  });

  const provenance: Record<string, unknown> = {
    schema_version: '3.0',
    engine: 'sakugra',
    encoder: encoderUsed,
    codec: 'avc1.42001f',
    width: opts.width,
    height: opts.height,
    fps,
    frame_count: opts.frameCount,
    duration_sec: muxed.durationSec,
    mp4_sha256: muxed.sha256,
    wav_sha256: wavSha256,
    cartridge_id: opts.cartridgeId ?? null,
    title: opts.title ?? null,
    boxes: muxed.boxes,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
    zero_ai_attestation: {
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
      cloud_compute_usd: 0,
      deterministic_reproducible: true,
    },
  };

  return {
    mp4Bytes: muxed.mp4Bytes,
    mp4Sha256: muxed.sha256,
    wavSha256,
    encoderUsed,
    provenance,
  };
}
