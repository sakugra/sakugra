/**
 * Canonical 24-bit PCM (`s24le`), 24-bit stereo WAV, and seeded TPDF 16-bit delivery WAV encoders.
 *
 * Pure deterministic arithmetic only: uses `Xoshiro128` and `clamp` from `@sakugra/contracts`.
 * Canonical hashes are always computed over `s24le` bytes; 16-bit TPDF is delivery-only.
 */
import { SAMPLE_RATE, Xoshiro128, clamp } from '@sakugra/contracts';

/** Stereo sample buffer input accepted by PCM/WAV encoders. */
export type AudioSampleBuffer = Float64Array | Float32Array;

export const PCM24_MAX = 8388607;
export const PCM24_MIN = -8388608;
export const PCM16_MAX = 32767;
export const PCM16_MIN = -32768;

/** Quantize a normalized `[-1, 1]` sample deterministically to signed 24-bit integer `[-8388608, 8388607]`. */
export function quantizeSampleS24(sample: number): number {
  const safe = Number.isFinite(sample) ? clamp(sample, -1, 1) : 0;
  const q = clamp(Math.round(safe * PCM24_MAX), PCM24_MIN, PCM24_MAX);
  return q === 0 ? 0 : q;
}

/** Write a signed 24-bit little-endian integer into `buf` at byte offset `off`. */
function writeS24le(buf: Uint8Array, off: number, q: number): void {
  const u = q < 0 ? q + 0x1000000 : q;
  buf[off] = u & 0xff;
  buf[off + 1] = (u >>> 8) & 0xff;
  buf[off + 2] = (u >>> 16) & 0xff;
}

/**
 * Deterministic quantization of stereo buffers to interleaved signed 24-bit little-endian PCM (`s24le`).
 * Returns exactly `Math.min(l.length, r.length) * 6` bytes.
 */
export function encodePcmS24le(l: AudioSampleBuffer, r: AudioSampleBuffer): Uint8Array {
  const frames = Math.min(l.length, r.length);
  const out = new Uint8Array(frames * 6);
  for (let i = 0; i < frames; i++) {
    const off = i * 6;
    writeS24le(out, off, quantizeSampleS24(l[i]));
    writeS24le(out, off + 3, quantizeSampleS24(r[i]));
  }
  return out;
}

/** Decode interleaved signed 24-bit little-endian stereo PCM (`s24le`) back to Float64 stereo buffers. */
export function decodePcmS24le(pcm: Uint8Array): { l: Float64Array; r: Float64Array } {
  if (pcm.length % 6 !== 0) {
    throw new Error(`decodePcmS24le: byte length ${pcm.length} is not a multiple of 6`);
  }
  const frames = pcm.length / 6;
  const l = new Float64Array(frames);
  const r = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    const off = i * 6;
    const rawL = pcm[off] | (pcm[off + 1] << 8) | (pcm[off + 2] << 16);
    const rawR = pcm[off + 3] | (pcm[off + 4] << 8) | (pcm[off + 5] << 16);
    const sL = (rawL & 0x800000) !== 0 ? rawL - 0x1000000 : rawL;
    const sR = (rawR & 0x800000) !== 0 ? rawR - 0x1000000 : rawR;
    l[i] = sL <= PCM24_MIN ? -1 : sL / PCM24_MAX;
    r[i] = sR <= PCM24_MIN ? -1 : sR / PCM24_MAX;
  }
  return { l, r };
}

/** Write a standard 44-byte RIFF/WAVE PCM header (format 1, stereo). */
function writeStereoWavHeader(out: Uint8Array, frames: number, sampleRate: number, bitsPerSample: 16 | 24): void {
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = 2 * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  dv.setUint32(4, 36 + dataBytes, true);
  out.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8); // "WAVEfmt "
  dv.setUint32(16, 16, true); // PCM fmt chunk size
  dv.setUint16(20, 1, true); // audioFormat = 1 (PCM)
  dv.setUint16(22, 2, true); // numChannels = 2
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * blockAlign, true); // byteRate
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, bitsPerSample, true);
  out.set([0x64, 0x61, 0x74, 0x61], 36); // data
  dv.setUint32(40, dataBytes, true);
}

/** Encode stereo Float64/Float32 buffers as a canonical 24-bit RIFF/WAVE stereo file (`s24le`). */
export function encodeWav24Stereo(
  l: AudioSampleBuffer,
  r: AudioSampleBuffer,
  sampleRate: number = SAMPLE_RATE,
): Uint8Array {
  const frames = Math.min(l.length, r.length);
  const pcm = encodePcmS24le(l, r);
  const out = new Uint8Array(44 + pcm.length);
  writeStereoWavHeader(out, frames, sampleRate, 24);
  out.set(pcm, 44);
  return out;
}

/**
 * Encode stereo Float64/Float32 buffers as a delivery-only 16-bit RIFF/WAVE stereo file with
 * deterministic seeded TPDF dither (`(u1 - u2) / 32768` via `Xoshiro128`, fixed L-then-R draw order).
 */
export function encodeWav16StereoTpdf(
  l: AudioSampleBuffer,
  r: AudioSampleBuffer,
  seed: number,
  sampleRate: number = SAMPLE_RATE,
): Uint8Array {
  const frames = Math.min(l.length, r.length);
  const out = new Uint8Array(44 + frames * 4);
  writeStereoWavHeader(out, frames, sampleRate, 16);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const rng = new Xoshiro128(seed);
  for (let i = 0; i < frames; i++) {
    const ditherL = (rng.nextFloat() - rng.nextFloat()) / 32768;
    const ditherR = (rng.nextFloat() - rng.nextFloat()) / 32768;
    const safeL = Number.isFinite(l[i]) ? l[i] : 0;
    const safeR = Number.isFinite(r[i]) ? r[i] : 0;
    const qL = clamp(Math.round(clamp(safeL + ditherL, -1, 1) * PCM16_MAX), PCM16_MIN, PCM16_MAX);
    const qR = clamp(Math.round(clamp(safeR + ditherR, -1, 1) * PCM16_MAX), PCM16_MIN, PCM16_MAX);
    const off = 44 + i * 4;
    dv.setInt16(off, qL, true);
    dv.setInt16(off + 2, qR, true);
  }
  return out;
}
