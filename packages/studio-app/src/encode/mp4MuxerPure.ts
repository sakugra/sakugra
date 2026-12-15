/**
 * Zero-dependency pure-TypeScript ISOBMFF `.mp4` muxer & H.264 Baseline `I_PCM` encoder.
 *
 * Writes big-endian `ftyp`, `moov` (`mvhd`, video `trak` with `avc1`/`avcC`, optional audio `trak`
 * with `mp4a`/`esds` or `sowt` PCM), and `mdat` with exact patched `stco` chunk offsets.
 * Pure TypeScript, deterministic bytes, zero external dependencies, `ai_generated_pixels: 0`.
 */
import {
  type Mp4AudioTrackSpec,
  type Mp4MuxInput,
  type Mp4MuxResult,
  sha256Hex,
} from '@sakugra/contracts';
export { encodeRgbaToBaselineAvcIFrameSamples } from './avcBaselineIpcm.ts';

// ------------------------------------------------------------------ Binary & ISOBMFF Box Helpers

function u16be(n: number): Uint8Array {
  return Uint8Array.of((n >>> 8) & 0xff, n & 0xff);
}

function u32be(n: number): Uint8Array {
  return Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
}

function ascii4(s: string): Uint8Array {
  return Uint8Array.of(s.charCodeAt(0) & 0xff, s.charCodeAt(1) & 0xff, s.charCodeAt(2) & 0xff, s.charCodeAt(3) & 0xff);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].byteLength;
  }
  return out;
}

function zeros(n: number): Uint8Array {
  return new Uint8Array(n);
}

function makeBox(type: string, payloads: readonly Uint8Array[], seenBoxes: string[]): Uint8Array {
  seenBoxes.push(type);
  let bodyLen = 0;
  for (let i = 0; i < payloads.length; i++) bodyLen += payloads[i].byteLength;
  const size = 8 + bodyLen;
  const out = new Uint8Array(size);
  out[0] = (size >>> 24) & 0xff;
  out[1] = (size >>> 16) & 0xff;
  out[2] = (size >>> 8) & 0xff;
  out[3] = size & 0xff;
  out[4] = type.charCodeAt(0) & 0xff;
  out[5] = type.charCodeAt(1) & 0xff;
  out[6] = type.charCodeAt(2) & 0xff;
  out[7] = type.charCodeAt(3) & 0xff;
  let off = 8;
  for (let i = 0; i < payloads.length; i++) {
    out.set(payloads[i], off);
    off += payloads[i].byteLength;
  }
  return out;
}

function makeFullBox(type: string, version: number, flags: number, payloads: readonly Uint8Array[], seenBoxes: string[]): Uint8Array {
  const vf = Uint8Array.of(version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff);
  return makeBox(type, [vf, ...payloads], seenBoxes);
}

function writeU32beAt(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

// ------------------------------------------------------------------ Annex-B / AVCC NAL Normalization

function isValidAvccSample(data: Uint8Array): boolean {
  if (data.byteLength < 5) return false;
  let off = 0;
  let count = 0;
  while (off + 4 <= data.byteLength) {
    const len = ((data[off] << 24) | (data[off + 1] << 16) | (data[off + 2] << 8) | data[off + 3]) >>> 0;
    if (len === 0 || off + 4 + len > data.byteLength) return false;
    off += 4 + len;
    count++;
  }
  return count > 0 && off === data.byteLength;
}

function splitAnnexBNals(data: Uint8Array): Uint8Array[] {
  const starts: { pos: number; scLen: number }[] = [];
  for (let i = 0; i + 2 < data.byteLength; i++) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (i + 3 < data.byteLength && data[i + 2] === 0 && data[i + 3] === 1) {
        starts.push({ pos: i, scLen: 4 });
        i += 3;
      } else if (data[i + 2] === 1) {
        starts.push({ pos: i, scLen: 3 });
        i += 2;
      }
    }
  }
  if (starts.length === 0) return data.byteLength > 0 ? [data] : [];
  const nals: Uint8Array[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i].pos + starts[i].scLen;
    const end = i + 1 < starts.length ? starts[i + 1].pos : data.byteLength;
    if (end > start) nals.push(data.subarray(start, end));
  }
  return nals;
}

function stripStartCode(nal: Uint8Array): Uint8Array {
  if (nal.byteLength >= 4 && nal[0] === 0 && nal[1] === 0 && nal[2] === 0 && nal[3] === 1) return nal.subarray(4);
  if (nal.byteLength >= 3 && nal[0] === 0 && nal[1] === 0 && nal[2] === 1) return nal.subarray(3);
  return nal;
}

/** Converts Annex-B or AVCC sample bytes into strict 4-byte length-prefixed AVCC sample bytes. */
export function normalizeSampleToAvcc(data: Uint8Array): Uint8Array {
  const startsAnnexB =
    (data.byteLength >= 4 && data[0] === 0 && data[1] === 0 && data[2] === 0 && data[3] === 1) ||
    (data.byteLength >= 3 && data[0] === 0 && data[1] === 0 && data[2] === 1);
  if (!startsAnnexB && isValidAvccSample(data)) return data;
  const nals = startsAnnexB ? splitAnnexBNals(data) : [data];
  const parts: Uint8Array[] = [];
  for (let i = 0; i < nals.length; i++) {
    const nal = stripStartCode(nals[i]);
    if (nal.byteLength === 0) continue;
    parts.push(u32be(nal.byteLength), nal);
  }
  return concatBytes(parts);
}

// ------------------------------------------------------------------ ISOBMFF Track & Box Builders

const UNITY_MATRIX = concatBytes([
  u32be(0x00010000), zeros(12),
  u32be(0x00010000), zeros(12),
  u32be(0x40000000),
]);

function buildStts(deltas: readonly number[], seenBoxes: string[]): Uint8Array {
  const runs: { count: number; delta: number }[] = [];
  for (let i = 0; i < deltas.length; i++) {
    const d = Math.max(1, Math.round(deltas[i]));
    const last = runs[runs.length - 1];
    if (last && last.delta === d) last.count++;
    else runs.push({ count: 1, delta: d });
  }
  const parts: Uint8Array[] = [u32be(runs.length)];
  for (let i = 0; i < runs.length; i++) parts.push(u32be(runs[i].count), u32be(runs[i].delta));
  return makeFullBox('stts', 0, 0, parts, seenBoxes);
}

function buildDinf(seenBoxes: string[]): Uint8Array {
  const urlBox = makeFullBox('url ', 0, 1, [], seenBoxes);
  const dref = makeFullBox('dref', 0, 0, [u32be(1), urlBox], seenBoxes);
  return makeBox('dinf', [dref], seenBoxes);
}

function buildAvcC(spsRaw: Uint8Array, ppsRaw: Uint8Array, seenBoxes: string[]): Uint8Array {
  const sps = stripStartCode(spsRaw);
  const pps = stripStartCode(ppsRaw);
  if (sps.byteLength < 4 || pps.byteLength < 1) {
    throw new Error('muxMp4Pure requires valid H.264 SPS (>=4 bytes) and PPS (>=1 byte)');
  }
  const payload = concatBytes([
    Uint8Array.of(
      1, // configurationVersion
      sps[1], // AVCProfileIndication
      sps[2], // profile_compatibility
      sps[3], // AVCLevelIndication
      0xff, // lengthSizeMinusOne = 3 (4-byte NAL length prefix)
      0xe1, // numOfSequenceParameterSets = 1
    ),
    u16be(sps.byteLength),
    sps,
    Uint8Array.of(1), // numOfPictureParameterSets = 1
    u16be(pps.byteLength),
    pps,
  ]);
  return makeBox('avcC', [payload], seenBoxes);
}

function aacAudioSpecificConfigFallback(sampleRate: number, channels: number): Uint8Array {
  const freqTable = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  let freqIdx = freqTable.indexOf(sampleRate);
  if (freqIdx < 0) freqIdx = 3; // 48kHz fallback
  const audioObjType = 2; // AAC-LC
  const b0 = ((audioObjType & 0x1f) << 3) | ((freqIdx >>> 1) & 0x07);
  const b1 = ((freqIdx & 1) << 7) | ((channels & 0x0f) << 3);
  return Uint8Array.of(b0, b1);
}

function buildEsds(asc: Uint8Array, bitrateBps: number, seenBoxes: string[]): Uint8Array {
  const decSpec = concatBytes([Uint8Array.of(0x05, asc.byteLength), asc]);
  const decCfg = concatBytes([
    Uint8Array.of(0x04, 13 + decSpec.byteLength, 0x40, 0x15, 0x00, 0x00, 0x00),
    u32be(bitrateBps),
    u32be(bitrateBps),
    decSpec,
  ]);
  const slCfg = Uint8Array.of(0x06, 0x01, 0x02);
  const esDesc = concatBytes([
    Uint8Array.of(0x03, 3 + decCfg.byteLength + slCfg.byteLength),
    u16be(2),
    Uint8Array.of(0x00),
    decCfg,
    slCfg,
  ]);
  return makeFullBox('esds', 0, 0, [esDesc], seenBoxes);
}

function buildMvhd(timescale: number, duration: number, nextTrackId: number, seenBoxes: string[]): Uint8Array {
  return makeFullBox(
    'mvhd',
    0,
    0,
    [
      u32be(0), u32be(0), // creation / modification
      u32be(timescale),
      u32be(duration),
      u32be(0x00010000), // rate 1.0
      u16be(0x0100), // volume 1.0
      zeros(10),
      UNITY_MATRIX,
      zeros(24),
      u32be(nextTrackId),
    ],
    seenBoxes,
  );
}

function buildTkhd(trackId: number, duration: number, width: number, height: number, isAudio: boolean, seenBoxes: string[]): Uint8Array {
  return makeFullBox(
    'tkhd',
    0,
    3, // track_enabled | track_in_movie
    [
      u32be(0), u32be(0),
      u32be(trackId),
      u32be(0),
      u32be(duration),
      zeros(8),
      u16be(0), u16be(0),
      u16be(isAudio ? 0x0100 : 0),
      u16be(0),
      UNITY_MATRIX,
      u32be((width << 16) >>> 0),
      u32be((height << 16) >>> 0),
    ],
    seenBoxes,
  );
}

function buildMdhd(timescale: number, duration: number, seenBoxes: string[]): Uint8Array {
  return makeFullBox(
    'mdhd',
    0,
    0,
    [u32be(0), u32be(0), u32be(timescale), u32be(duration), u16be(0x55c4), u16be(0)],
    seenBoxes,
  );
}

function buildHdlr(handlerType: 'vide' | 'soun', name: string, seenBoxes: string[]): Uint8Array {
  const nameBytes = new Uint8Array(name.length + 1);
  for (let i = 0; i < name.length; i++) nameBytes[i] = name.charCodeAt(i) & 0x7f;
  return makeFullBox('hdlr', 0, 0, [u32be(0), ascii4(handlerType), zeros(12), nameBytes], seenBoxes);
}

function buildVideoTrak(
  input: Mp4MuxInput,
  avccSamples: readonly Uint8Array[],
  mvhdTimescale: number,
  seenBoxes: string[],
): { trakBytes: Uint8Array; videoDurationTicks: number; stcoOffsetInTrak: number } {
  const mdhdTimescale = Math.max(1, Math.round(input.fps * 1000));
  const deltas = input.samples.map((s) => Math.max(1, Math.round(s.durationTicks || 1000)));
  let videoTicks = 0;
  for (let i = 0; i < deltas.length; i++) videoTicks += deltas[i];
  const mvhdDuration = Math.max(1, Math.round((videoTicks / mdhdTimescale) * mvhdTimescale));

  const avcC = buildAvcC(input.sps, input.pps, seenBoxes);
  const compressor = zeros(32);
  const avc1 = makeBox(
    'avc1',
    [
      zeros(6),
      u16be(1), // data_reference_index
      zeros(16),
      u16be(input.width),
      u16be(input.height),
      u32be(0x00480000),
      u32be(0x00480000),
      u32be(0),
      u16be(1),
      compressor,
      u16be(0x0018),
      u16be(0xffff),
      avcC,
    ],
    seenBoxes,
  );
  const stsd = makeFullBox('stsd', 0, 0, [u32be(1), avc1], seenBoxes);
  const stts = buildStts(deltas, seenBoxes);

  const syncIndices: number[] = [];
  for (let i = 0; i < input.samples.length; i++) {
    if (input.samples[i].isKeyframe) syncIndices.push(i + 1);
  }
  const stssParts: Uint8Array[] = [u32be(syncIndices.length)];
  for (let i = 0; i < syncIndices.length; i++) stssParts.push(u32be(syncIndices[i]));
  const stss = makeFullBox('stss', 0, 0, stssParts, seenBoxes);

  const stsc = makeFullBox('stsc', 0, 0, [u32be(1), u32be(1), u32be(avccSamples.length), u32be(1)], seenBoxes);
  const stszParts: Uint8Array[] = [u32be(0), u32be(avccSamples.length)];
  for (let i = 0; i < avccSamples.length; i++) stszParts.push(u32be(avccSamples[i].byteLength));
  const stsz = makeFullBox('stsz', 0, 0, stszParts, seenBoxes);
  const stco = makeFullBox('stco', 0, 0, [u32be(1), u32be(0)], seenBoxes);

  const stblChildren = [stsd, stts, ...(syncIndices.length > 0 ? [stss] : []), stsc, stsz, stco];
  const stbl = makeBox('stbl', stblChildren, seenBoxes);
  const vmhd = makeFullBox('vmhd', 0, 1, [u16be(0), zeros(6)], seenBoxes);
  const dinf = buildDinf(seenBoxes);
  const minf = makeBox('minf', [vmhd, dinf, stbl], seenBoxes);
  const mdhd = buildMdhd(mdhdTimescale, videoTicks, seenBoxes);
  const hdlr = buildHdlr('vide', 'VideoHandler', seenBoxes);
  const mdia = makeBox('mdia', [mdhd, hdlr, minf], seenBoxes);
  const tkhd = buildTkhd(1, mvhdDuration, input.width, input.height, false, seenBoxes);
  const trakBytes = makeBox('trak', [tkhd, mdia], seenBoxes);

  // `stco` is the very last box inside `trakBytes`, so its single 32-bit chunk offset is at `trakBytes.byteLength - 4`.
  return { trakBytes, videoDurationTicks: videoTicks, stcoOffsetInTrak: trakBytes.byteLength - 4 };
}

function buildAudioTrak(
  audio: Mp4AudioTrackSpec,
  mvhdTimescale: number,
  seenBoxes: string[],
): { trakBytes: Uint8Array; audioPayload: Uint8Array; audioDurationSec: number; stcoOffsetInTrak: number } {
  const sr = Math.max(8000, Math.round(audio.sampleRate));
  const ch = Math.max(1, Math.min(8, Math.round(audio.channels)));

  let entryBox: Uint8Array;
  let stts: Uint8Array;
  let stsz: Uint8Array;
  let sampleCount: number;
  let audioTicks: number;
  let audioPayload: Uint8Array;

  if (audio.aacFrames && audio.aacFrames.length > 0) {
    const asc = audio.aacAudioSpecificConfig ?? aacAudioSpecificConfigFallback(sr, ch);
    const totalBytes = audio.aacFrames.reduce((acc, f) => acc + f.byteLength, 0);
    audioTicks = audio.aacFrames.length * 1024;
    const avgBitrate = Math.max(32000, Math.round((totalBytes * 8 * sr) / Math.max(1, audioTicks)));
    const esds = buildEsds(asc, avgBitrate, seenBoxes);
    entryBox = makeBox(
      'mp4a',
      [zeros(6), u16be(1), zeros(8), u16be(ch), u16be(16), u16be(0), u16be(0), u32be((sr << 16) >>> 0), esds],
      seenBoxes,
    );
    sampleCount = audio.aacFrames.length;
    stts = makeFullBox('stts', 0, 0, [u32be(1), u32be(sampleCount), u32be(1024)], seenBoxes);
    const stszParts: Uint8Array[] = [u32be(0), u32be(sampleCount)];
    for (let i = 0; i < audio.aacFrames.length; i++) stszParts.push(u32be(audio.aacFrames[i].byteLength));
    stsz = makeFullBox('stsz', 0, 0, stszParts, seenBoxes);
    audioPayload = concatBytes(audio.aacFrames);
  } else {
    const pcm = audio.pcmInt16Interleaved ?? new Int16Array(0);
    const frameCount = Math.floor(pcm.length / ch);
    const bytesPerFrame = ch * 2;
    const raw = new Uint8Array(frameCount * bytesPerFrame);
    for (let i = 0; i < frameCount * ch; i++) {
      const s = pcm[i];
      raw[i * 2] = s & 0xff;
      raw[i * 2 + 1] = (s >> 8) & 0xff;
    }
    entryBox = makeBox(
      'sowt',
      [zeros(6), u16be(1), zeros(8), u16be(ch), u16be(16), u16be(0), u16be(0), u32be((sr << 16) >>> 0)],
      seenBoxes,
    );
    sampleCount = frameCount;
    audioTicks = frameCount;
    stts = makeFullBox('stts', 0, 0, [u32be(1), u32be(Math.max(1, sampleCount)), u32be(1)], seenBoxes);
    stsz = makeFullBox('stsz', 0, 0, [u32be(bytesPerFrame), u32be(sampleCount)], seenBoxes);
    audioPayload = raw;
  }

  const audioDurationSec = audioTicks / sr;
  const mvhdDuration = Math.max(1, Math.round(audioDurationSec * mvhdTimescale));
  const stsd = makeFullBox('stsd', 0, 0, [u32be(1), entryBox], seenBoxes);
  const stsc = makeFullBox('stsc', 0, 0, [u32be(1), u32be(1), u32be(Math.max(1, sampleCount)), u32be(1)], seenBoxes);
  const stco = makeFullBox('stco', 0, 0, [u32be(1), u32be(0)], seenBoxes);
  const stbl = makeBox('stbl', [stsd, stts, stsc, stsz, stco], seenBoxes);
  const smhd = makeFullBox('smhd', 0, 0, [u16be(0), u16be(0)], seenBoxes);
  const dinf = buildDinf(seenBoxes);
  const minf = makeBox('minf', [smhd, dinf, stbl], seenBoxes);
  const mdhd = buildMdhd(sr, audioTicks, seenBoxes);
  const hdlr = buildHdlr('soun', 'SoundHandler', seenBoxes);
  const mdia = makeBox('mdia', [mdhd, hdlr, minf], seenBoxes);
  const tkhd = buildTkhd(2, mvhdDuration, 0, 0, true, seenBoxes);
  const trakBytes = makeBox('trak', [tkhd, mdia], seenBoxes);
  return { trakBytes, audioPayload, audioDurationSec, stcoOffsetInTrak: trakBytes.byteLength - 4 };
}

/**
 * Muxes H.264 video samples (and optional AAC or PCM audio) into a complete big-endian ISOBMFF `.mp4` byte array.
 */
export function muxMp4Pure(input: Mp4MuxInput): Mp4MuxResult {
  if (input.samples.length === 0) throw new Error('muxMp4Pure requires at least 1 video sample');
  const seenBoxes: string[] = [];

  const ftyp = makeBox(
    'ftyp',
    [ascii4('isom'), u32be(512), ascii4('isom'), ascii4('iso2'), ascii4('avc1'), ascii4('mp41')],
    seenBoxes,
  );

  const avccSamples = input.samples.map((s) => normalizeSampleToAvcc(s.data));
  const videoChunk = concatBytes(avccSamples);

  const mvhdTimescale = Math.max(1, Math.round(input.fps * 1000));
  const videoTrak = buildVideoTrak(input, avccSamples, mvhdTimescale, seenBoxes);
  const videoDurationSec = videoTrak.videoDurationTicks / mvhdTimescale;

  const hasAudio =
    Boolean(input.audio) &&
    ((input.audio!.aacFrames && input.audio!.aacFrames.length > 0) ||
      (input.audio!.pcmInt16Interleaved && input.audio!.pcmInt16Interleaved.length > 0));
  const audioTrak = hasAudio ? buildAudioTrak(input.audio!, mvhdTimescale, seenBoxes) : null;

  const totalDurationSec = Math.max(videoDurationSec, audioTrak?.audioDurationSec ?? 0);
  const mvhdDuration = Math.max(1, Math.round(totalDurationSec * mvhdTimescale));
  const mvhd = buildMvhd(mvhdTimescale, mvhdDuration, audioTrak ? 3 : 2, seenBoxes);

  const moovChildren = audioTrak ? [mvhd, videoTrak.trakBytes, audioTrak.trakBytes] : [mvhd, videoTrak.trakBytes];
  const moov = makeBox('moov', moovChildren, seenBoxes);

  const mdatPayloads = audioTrak ? [videoChunk, audioTrak.audioPayload] : [videoChunk];
  const mdat = makeBox('mdat', mdatPayloads, seenBoxes);

  const videoChunkOffset = ftyp.byteLength + moov.byteLength + 8;
  const videoTrakStartInMoov = 8 + mvhd.byteLength;
  writeU32beAt(moov, videoTrakStartInMoov + videoTrak.stcoOffsetInTrak, videoChunkOffset);

  if (audioTrak) {
    const audioChunkOffset = videoChunkOffset + videoChunk.byteLength;
    const audioTrakStartInMoov = videoTrakStartInMoov + videoTrak.trakBytes.byteLength;
    writeU32beAt(moov, audioTrakStartInMoov + audioTrak.stcoOffsetInTrak, audioChunkOffset);
  }

  const mp4Bytes = concatBytes([ftyp, moov, mdat]);
  return {
    mp4Bytes,
    sha256: sha256Hex(mp4Bytes),
    durationSec: videoDurationSec,
    frameCount: input.samples.length,
    boxes: seenBoxes,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
}
