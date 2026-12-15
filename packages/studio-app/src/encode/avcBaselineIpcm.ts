/**
 * Zero-dependency pure-TypeScript H.264 Baseline Profile (`profile_idc = 66`) `I_PCM` IDR encoder.
 *
 * Encodes RGBA8888 frames as standards-compliant H.264 `I_PCM` (`mb_type = 25`) macroblocks
 * with SPS `frame_cropping_flag` edge padding, producing AVCC 4-byte length-prefixed samples.
 */
import type { Mp4VideoSample } from '@sakugra/contracts';

class BitWriter {
  private bytes: number[] = [];
  private cur = 0;
  private bitPos = 0;

  writeBits(val: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | ((val >>> i) & 1);
      this.bitPos++;
      if (this.bitPos === 8) {
        this.bytes.push(this.cur);
        this.cur = 0;
        this.bitPos = 0;
      }
    }
  }

  writeUe(v: number): void {
    if (v === 0) {
      this.writeBits(1, 1);
      return;
    }
    const code = v + 1;
    let bits = 0;
    for (let t = code; t > 0; t >>>= 1) bits++;
    this.writeBits(0, bits - 1);
    this.writeBits(code, bits);
  }

  writeSe(v: number): void {
    this.writeUe(v <= 0 ? -2 * v : 2 * v - 1);
  }

  alignZero(): void {
    if (this.bitPos > 0) {
      this.bytes.push(this.cur << (8 - this.bitPos));
      this.cur = 0;
      this.bitPos = 0;
    }
  }

  writeAlignedBytes(src: Uint8Array, start = 0, len = src.byteLength): void {
    this.alignZero();
    for (let i = 0; i < len; i++) this.bytes.push(src[start + i]);
  }

  finishRbsp(): Uint8Array {
    this.writeBits(1, 1);
    this.alignZero();
    return Uint8Array.from(this.bytes);
  }
}

function rbspToNal(nalHeader: number, rbsp: Uint8Array): Uint8Array {
  const out: number[] = [nalHeader];
  let zerosRun = 0;
  for (let i = 0; i < rbsp.byteLength; i++) {
    const b = rbsp[i];
    if (zerosRun === 2 && b <= 3) {
      out.push(3);
      zerosRun = 0;
    }
    out.push(b);
    zerosRun = b === 0 ? zerosRun + 1 : 0;
  }
  return Uint8Array.from(out);
}

function encodeBaselineSps(width: number, height: number): Uint8Array {
  const mbW = Math.ceil(width / 16);
  const mbH = Math.ceil(height / 16);
  const codedW = mbW * 16;
  const codedH = mbH * 16;
  const cropRight = Math.floor((codedW - width) / 2);
  const cropBottom = Math.floor((codedH - height) / 2);
  const hasCrop = cropRight > 0 || cropBottom > 0;
  const levelIdc = mbW * mbH > 3600 ? 42 : 31;

  const bw = new BitWriter();
  bw.writeBits(66, 8); // profile_idc = 66 (Baseline)
  bw.writeBits(0xc0, 8); // constraint_set0_flag=1, constraint_set1_flag=1
  bw.writeBits(levelIdc, 8);
  bw.writeUe(0); // seq_parameter_set_id
  bw.writeUe(0); // log2_max_frame_num_minus4
  bw.writeUe(0); // pic_order_cnt_type
  bw.writeUe(0); // log2_max_pic_order_cnt_lsb_minus4
  bw.writeUe(0); // max_num_ref_frames
  bw.writeBits(0, 1); // gaps_in_frame_num_value_allowed_flag
  bw.writeUe(mbW - 1);
  bw.writeUe(mbH - 1);
  bw.writeBits(1, 1); // frame_mbs_only_flag
  bw.writeBits(0, 1); // direct_8x8_inference_flag
  bw.writeBits(hasCrop ? 1 : 0, 1);
  if (hasCrop) {
    bw.writeUe(0);
    bw.writeUe(cropRight);
    bw.writeUe(0);
    bw.writeUe(cropBottom);
  }
  bw.writeBits(0, 1); // vui_parameters_present_flag
  return rbspToNal(0x67, bw.finishRbsp());
}

function encodeBaselinePps(): Uint8Array {
  const bw = new BitWriter();
  bw.writeUe(0); // pic_parameter_set_id
  bw.writeUe(0); // seq_parameter_set_id
  bw.writeBits(0, 1); // entropy_coding_mode_flag (CAVLC)
  bw.writeBits(0, 1); // bottom_field_pic_order_in_frame_present_flag
  bw.writeUe(0); // num_slice_groups_minus1
  bw.writeUe(0); // num_ref_idx_l0_default_active_minus1
  bw.writeUe(0); // num_ref_idx_l1_default_active_minus1
  bw.writeBits(0, 1); // weighted_pred_flag
  bw.writeBits(0, 2); // weighted_bipred_idc
  bw.writeSe(0); // pic_init_qp_minus26
  bw.writeSe(0); // pic_init_qs_minus26
  bw.writeSe(0); // chroma_qp_index_offset
  bw.writeBits(0, 1); // deblocking_filter_control_present_flag
  bw.writeBits(0, 1); // constrained_intra_pred_flag
  bw.writeBits(0, 1); // redundant_pic_cnt_present_flag
  return rbspToNal(0x68, bw.finishRbsp());
}

function rgbaToYuv420Padded(
  rgba: Uint8Array,
  width: number,
  height: number,
  codedW: number,
  codedH: number,
): { y: Uint8Array; u: Uint8Array; v: Uint8Array } {
  const y = new Uint8Array(codedW * codedH);
  const cw = codedW >> 1;
  const ch = codedH >> 1;
  const u = new Uint8Array(cw * ch);
  const v = new Uint8Array(cw * ch);

  for (let py = 0; py < codedH; py++) {
    const sy = py < height ? py : height - 1;
    const rowOut = py * codedW;
    const rowIn = sy * width;
    for (let px = 0; px < codedW; px++) {
      const sx = px < width ? px : width - 1;
      const idx = (rowIn + sx) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      y[rowOut + px] = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
    }
  }

  for (let cy = 0; cy < ch; cy++) {
    const sy0 = Math.min(cy * 2, height - 1);
    const sy1 = Math.min(cy * 2 + 1, height - 1);
    for (let cx = 0; cx < cw; cx++) {
      const sx0 = Math.min(cx * 2, width - 1);
      const sx1 = Math.min(cx * 2 + 1, width - 1);
      const i00 = (sy0 * width + sx0) * 4;
      const i10 = (sy0 * width + sx1) * 4;
      const i01 = (sy1 * width + sx0) * 4;
      const i11 = (sy1 * width + sx1) * 4;
      const r = (rgba[i00] + rgba[i10] + rgba[i01] + rgba[i11] + 2) >> 2;
      const g = (rgba[i00 + 1] + rgba[i10 + 1] + rgba[i01 + 1] + rgba[i11 + 1] + 2) >> 2;
      const b = (rgba[i00 + 2] + rgba[i10 + 2] + rgba[i01 + 2] + rgba[i11 + 2] + 2) >> 2;
      const cIdx = cy * cw + cx;
      u[cIdx] = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
      v[cIdx] = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
    }
  }
  return { y, u, v };
}

function encodeIdrIpcmSlice(
  rgba: Uint8Array,
  width: number,
  height: number,
  frameIndex: number,
): Uint8Array {
  const mbW = Math.ceil(width / 16);
  const mbH = Math.ceil(height / 16);
  const codedW = mbW * 16;
  const codedH = mbH * 16;
  const cw = codedW >> 1;
  const { y, u, v } = rgbaToYuv420Padded(rgba, width, height, codedW, codedH);

  const bw = new BitWriter();
  bw.writeUe(0); // first_mb_in_slice
  bw.writeUe(7); // slice_type = I (all I)
  bw.writeUe(0); // pic_parameter_set_id
  bw.writeBits(0, 4); // frame_num (log2_max_frame_num_minus4 = 0)
  bw.writeUe(frameIndex % 65535); // idr_pic_id
  bw.writeBits(0, 4); // pic_order_cnt_lsb
  bw.writeBits(0, 1); // no_output_of_prior_pics_flag
  bw.writeBits(0, 1); // long_term_reference_flag
  bw.writeSe(0); // slice_qp_delta

  for (let mbY = 0; mbY < mbH; mbY++) {
    for (let mbX = 0; mbX < mbW; mbX++) {
      bw.writeUe(25); // mb_type = I_PCM
      bw.alignZero(); // pcm_alignment_zero_bit
      const yBase = mbY * 16 * codedW + mbX * 16;
      for (let r = 0; r < 16; r++) bw.writeAlignedBytes(y, yBase + r * codedW, 16);
      const cBase = mbY * 8 * cw + mbX * 8;
      for (let r = 0; r < 8; r++) bw.writeAlignedBytes(u, cBase + r * cw, 8);
      for (let r = 0; r < 8; r++) bw.writeAlignedBytes(v, cBase + r * cw, 8);
    }
  }

  return rbspToNal(0x65, bw.finishRbsp());
}

/**
 * Encodes RGBA8888 frames into standards-compliant H.264 Baseline Profile (`profile_idc = 66`)
 * `I_PCM` IDR slice samples (`durationTicks = 1000` at `fps * 1000` timescale), padding non-multiple-of-16
 * dimensions via SPS `frame_cropping_flag`.
 */
export function encodeRgbaToBaselineAvcIFrameSamples(
  frames: readonly Uint8Array[],
  width: number,
  height: number,
): { sps: Uint8Array; pps: Uint8Array; samples: Mp4VideoSample[] } {
  if (width < 2 || height < 2) throw new Error(`Invalid video dimensions ${width}x${height}`);
  const expectedLen = width * height * 4;
  const sps = encodeBaselineSps(width, height);
  const pps = encodeBaselinePps();
  const samples: Mp4VideoSample[] = [];
  for (let i = 0; i < frames.length; i++) {
    const rgba = frames[i];
    if (rgba.byteLength !== expectedLen) {
      throw new Error(`Frame ${i} RGBA length ${rgba.byteLength} !== expected ${expectedLen}`);
    }
    const nal = encodeIdrIpcmSlice(rgba, width, height, i);
    const avcc = new Uint8Array(4 + nal.byteLength);
    const len = nal.byteLength;
    avcc[0] = (len >>> 24) & 0xff;
    avcc[1] = (len >>> 16) & 0xff;
    avcc[2] = (len >>> 8) & 0xff;
    avcc[3] = len & 0xff;
    avcc.set(nal, 4);
    samples.push({ data: avcc, durationTicks: 1000, isKeyframe: true });
  }
  return { sps, pps, samples };
}
