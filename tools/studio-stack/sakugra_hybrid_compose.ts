// Sakugra hybrid pass compositor CLI (Slice C2).
//   node tools/studio-stack/sakugra_hybrid_compose.ts --single-frame --passes DIR --mode ascii_c11 --out f.png [--frame N]
//   node tools/studio-stack/sakugra_hybrid_compose.ts --contact-sheet --passes DIR --out sheet.png [--frame N]
//   node tools/studio-stack/sakugra_hybrid_compose.ts --sequence --passes DIR --mode chalk_e24 --out film.mp4 [--audio a.wav] [--fps 24] [--hold 2]
// Pass dir files: beauty.NNNN.png, char_mask.NNNN.png, char_normal.NNNN.png, [depth_mist.NNNN.png], [lineart.NNNN.png]
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { decodePng, encodePng, sha256Hex } from '../../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../../packages/contracts/src/nodeHost.ts';
import { CUTOUT_MODES, buildHybridProvenanceReceipt, composeHybridFrame, type CutoutMode, type ProvenanceInput } from '../../packages/pixel-renderer/src/hybridPassCompose.ts';

const { values: a } = parseArgs({
  options: {
    'single-frame': { type: 'boolean' }, 'contact-sheet': { type: 'boolean' }, sequence: { type: 'boolean' },
    passes: { type: 'string' }, out: { type: 'string' }, mode: { type: 'string', default: 'ascii_c11' },
    frame: { type: 'string' }, fps: { type: 'string', default: '24' }, 'out-fps': { type: 'string' },
    hold: { type: 'string', default: '1' }, audio: { type: 'string' }, captions: { type: 'string' },
  },
});
const die = (m: string): never => { console.error(`sakugra_hybrid_compose: ${m}`); process.exit(2); };
if (!a.passes || !a.out) die('--passes DIR and --out PATH are required');
if ([a['single-frame'], a['contact-sheet'], a.sequence].filter(Boolean).length !== 1) die('pick exactly one of --single-frame | --contact-sheet | --sequence');
const hold = a.hold === '2' ? 2 : a.hold === '1' ? 1 : die('--hold must be 1 or 2');
const mode = a.mode as CutoutMode;
if (!CUTOUT_MODES.includes(mode)) die(`--mode must be one of ${CUTOUT_MODES.join(', ')}`);
const dir = a.passes;

const nested = existsSync(join(dir, 'beauty'));
const beautyDir = nested ? join(dir, 'beauty') : dir;
const pads = readdirSync(beautyDir).flatMap((f) => /^beauty\.(\d+)\.png$/.exec(f)?.[1] ?? []).sort();
if (!pads.length) die(`no beauty.NNNN.png in ${beautyDir}`);
const inputs: ProvenanceInput[] = [];

function load(frameIdx: number) {
  const pad = pads[frameIdx]!;
  const get = (name: string, required: boolean) => {
    const p = nested ? join(dir, name, `${name}.${pad}.png`) : join(dir, `${name}.${pad}.png`);
    if (!existsSync(p)) { if (required) die(`missing ${p}`); return undefined; }
    const bytes = readFileSync(p);
    if (!inputs.some((i) => i.name === `${name}.${pad}.png`)) inputs.push({ name: `${name}.${pad}.png`, sha256: sha256Hex(bytes), kind: 'pass_png' });
    return decodePng(bytes);
  };
  return { beauty: get('beauty', true)!, charMask: get('char_mask', true)!, charNormal: get('char_normal', true)!, depthMist: get('depth_mist', false), lineart: get('lineart', false) };
}

if (a['single-frame'] || a['contact-sheet']) {
  const idx = a.frame ? pads.indexOf(a.frame.padStart(pads[0]!.length, '0')) : 0;
  if (idx < 0) die(`frame ${a.frame} not found`);
  const passes = load(idx);
  const { width: w, height: h } = passes.beauty;
  const o = { frame: Number(pads[idx]), charHoldFrames: hold } as const;
  if (a['single-frame']) {
    writeFileSync(a.out!, encodePng(w, h, composeHybridFrame(passes, { ...o, mode })));
  } else {
    const sheet = new Uint8Array(w * 2 * h * 2 * 4);
    CUTOUT_MODES.forEach((m, k) => {
      const f = composeHybridFrame(passes, { ...o, mode: m });
      const ox = (k % 2) * w, oy = Math.floor(k / 2) * h;
      for (let y = 0; y < h; y++) sheet.set(f.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * w * 2 + ox) * 4);
    });
    writeFileSync(a.out!, encodePng(w * 2, h * 2, sheet));
  }
  console.log(`wrote ${a.out}`);
} else {
  const ffmpeg = resolveFfmpegPath() ?? die('ffmpeg not found (set SAKUGRA_FFMPEG)');
  const first = load(0);
  const { width: w, height: h } = first.beauty;
  const args = ['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', a.fps!, '-i', '-'];
  if (a.audio) args.push('-i', a.audio);
  if (a.captions) {
    const subPath = a.captions.replace(/[:'\\]/g, '\\$&');
    args.push('-vf', `subtitles='${subPath}'`);
  }
  if (a['out-fps']) args.push('-r', a['out-fps']);
  args.push('-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-movflags', '+faststart');
  if (a.audio) args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  args.push(a.out!);
  const ff = spawn(ffmpeg, args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise<number>((res) => ff.on('close', (c) => res(c ?? 1)));
  for (let i = 0; i < pads.length; i++) {
    const frame = composeHybridFrame(i === 0 ? first : load(i), { mode, frame: Number(pads[i]), charHoldFrames: hold });
    if (!ff.stdin.write(frame)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  if ((await done) !== 0) die('ffmpeg failed');
  if (a.audio) inputs.push({ name: a.audio.split('/').pop()!, sha256: sha256Hex(readFileSync(a.audio)), kind: 'audio_wav' });
  const receipt = buildHybridProvenanceReceipt({ mode, frames: pads.length, charHoldFrames: hold, inputs, outputSha256: sha256Hex(readFileSync(a.out!)) });
  writeFileSync(`${a.out}.receipt.json`, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`wrote ${a.out} (+ .receipt.json)`);
}
