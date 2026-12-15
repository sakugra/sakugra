/**
 * Slice E: Gate 9 (cinema deliverables), the sprite seam audit, --require-motion and the package exports.
 * Real-ffmpeg tests generate tiny lavfi clips under out/ (git-ignored) and skip when ffmpeg is missing.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProvenanceReceipt, decodePng, encodePng, sha256Hex, type Image } from '@sakugra/contracts';
import { hasFfmpeg, resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { runTracer, type ExportBundle } from '@sakugra/studio-app';
import {
  CALIB_CHECKS,
  REPO_ROOT,
  applyStripMotion,
  cellPixels,
  checkCinemaProbe,
  checkSafeZone,
  checkSha256Manifest,
  checkStripMotion,
  extractStripFrames,
  gate9Cinema,
  gateSpriteSeamAudit,
  parseEbur128,
  parseFreezeStarts,
  parseGateArgs,
  parsePsnrAverage,
  runGates,
  sliceRow,
  type GodotRun,
  type StripcheckLine,
} from '../src/index.ts';

// ------------------------------------------------------------------ gate 9: pure parts

const EBUR = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -14.1 LUFS
    Threshold: -24.1 LUFS

  Loudness range:
    LRA:         3.2 LU

  True peak:
    Peak:       -2.3 dBFS
`;

describe('gate 9 pure parsers and checks', () => {
  it('parses ebur128, freezedetect and psnr stderr', () => {
    expect(parseEbur128(EBUR)).toEqual({ lufs: -14.1, true_peak_dbtp: -2.3, lra: 3.2 });
    expect(parseEbur128(EBUR.replace('-2.3 dBFS', '-inf dBFS')).true_peak_dbtp).toBe(-Infinity);
    expect(Number.isNaN(parseEbur128('nothing here').lufs)).toBe(true);
    expect(parseFreezeStarts('[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 1.5\n[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 2\n')).toEqual([1.5]);
    expect(parseFreezeStarts('frame=1')).toEqual([]);
    expect(parsePsnrAverage('PSNR y:40.1 u:41 v:42 average:40.52 min:39 max:inf')).toBe(40.52);
    expect(parsePsnrAverage('average:inf')).toBe(Infinity);
    expect(Number.isNaN(parsePsnrAverage('no psnr'))).toBe(true);
  });

  const stream = (o: Record<string, string | number>) => ({ codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p', r_frame_rate: '60/1', avg_frame_rate: '60/1', ...o });
  const audio = { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 };

  it('checkCinemaProbe passes the contract and names the wrong cadence, dimensions and audio', () => {
    expect(checkCinemaProbe({ streams: [stream({}), audio] }).every((c) => c.ok)).toBe(true);
    const bad = (s: Record<string, string | number>, ...rest: Record<string, string | number>[]) => checkCinemaProbe({ streams: [s, ...rest] }).filter((c) => !c.ok).map((c) => c.id);
    expect(bad(stream({ r_frame_rate: '30/1', avg_frame_rate: '30/1' }), audio)).toEqual(['video.fps']);
    expect(bad(stream({ r_frame_rate: '60/1', avg_frame_rate: '5985/100' }), audio)).toEqual(['video.fps']);
    expect(bad(stream({ width: 540, height: 960 }), audio)).toEqual(['video.size']);
    expect(bad(stream({}))).toEqual(['audio.stream']);
    expect(checkCinemaProbe({ streams: [stream({}), audio] }, { audio: false }).map((c) => c.id)).not.toContain('audio.stream');
    expect(checkCinemaProbe({ streams: [audio] })[0]).toMatchObject({ id: 'video.stream', ok: false });
    expect(checkCinemaProbe({ streams: [stream({ nb_read_frames: '1199', duration: '19.9' }), audio] }, { frames: 1200 }).filter((c) => !c.ok).map((c) => c.id)).toEqual(['video.frames', 'video.duration']);
  });

  it('checkSafeZone enforces x 90..990, y 220..1520 by default and takes an override', () => {
    const ok = { id: 'caption', x0: 90, y0: 220, x1: 990, y1: 1520 };
    expect(checkSafeZone([ok])).toEqual([]);
    expect(checkSafeZone([{ ...ok, id: 'low', y1: 1521 }])[0]).toMatch(/low .* leaves the safe zone/);
    expect(checkSafeZone([{ ...ok, id: 'left', x0: 89 }, { ...ok, id: 'top', y0: 219 }, { ...ok, id: 'right', x1: 991 }])).toHaveLength(3);
    expect(checkSafeZone([{ ...ok, y1: 1600 }], { x0: 90, y0: 220, x1: 990, y1: 1620 })).toEqual([]);
  });

  it('checkSha256Manifest catches a wrong hash and a missing file', () => {
    const files: Record<string, Uint8Array> = { 'a.bin': new Uint8Array([1, 2, 3]) };
    const read = (p: string): Uint8Array | null => files[p] ?? null;
    expect(checkSha256Manifest({ 'a.bin': sha256Hex(files['a.bin']) }, read)).toEqual([]);
    expect(checkSha256Manifest({ 'a.bin': '0'.repeat(64) }, read)[0]).toMatch(/a\.bin: sha256 .* !== manifest 000000000000/);
    expect(checkSha256Manifest({ 'b.bin': '0'.repeat(64) }, read)).toEqual(['b.bin: missing']);
  });
});

// ------------------------------------------------------------------ gate 9: real ffmpeg

const FFMPEG = resolveFfmpegPath();
const ffprobe = (): string => (FFMPEG ? FFMPEG.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1') : 'ffprobe');
const haveFfmpeg = hasFfmpeg() && spawnSync(ffprobe(), ['-version'], { stdio: 'ignore' }).status === 0;

describe.skipIf(!haveFfmpeg)('gate 9 on real encodes (ffmpeg lavfi)', () => {
  const dir = join(REPO_ROOT, 'out', `slice-e-gate9-${process.pid}`);
  const ff = (...args: string[]): string => {
    const r = spawnSync(FFMPEG!, ['-y', '-hide_banner', '-nostats', '-loglevel', 'info', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}\n${r.stderr}`);
    return r.stderr;
  };
  const f = (n: string): string => join(dir, n);
  const opts = { ffmpeg: '', ffprobe: '' };
  let gainDb = 0;

  /** A 1 s 60 fps testsrc clip with a 1 kHz tone; `video` is the lavfi source, `gain` the tone gain. */
  function encode(name: string, video: string, rate: number, gain: number): string {
    ff('-f', 'lavfi', '-i', video, '-i', f('tone.wav'), '-af', `volume=${gain}dB`, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-r', String(rate), '-c:a', 'aac', '-ar', '48000', '-shortest', f(name));
    return f(name);
  }

  beforeAll(() => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    opts.ffmpeg = FFMPEG!;
    opts.ffprobe = ffprobe();
    ff('-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=1', '-ac', '2', f('tone.wav'));
    gainDb = -14 - parseEbur128(ff('-i', f('tone.wav'), '-af', 'ebur128=peak=true', '-f', 'null', '-')).lufs;
    ff('-i', f('tone.wav'), '-af', `volume=${gainDb}dB`, f('master.wav'));
    ff('-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=60', '-frames:v', '1', f('ref.png'));
    encode('good.mp4', 'testsrc=size=1080x1920:rate=60:duration=1', 60, gainDb);
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const bytes = (n: string): Uint8Array => new Uint8Array(readFileSync(f(n)));
  const receiptFor = (names: string[]) =>
    createProvenanceReceipt({ bundleId: 'slice-e', seed: 1, styleCartridges: [], kernels: [], assets: names.map((n) => ({ path: n, bytes: bytes(n).length, sha256: sha256Hex(bytes(n)), dimensions: null, format: 'mp4' as const })) });

  it('passes a good 1080x1920@60 clip with every optional check on', () => {
    const g = gate9Cinema(
      {
        video: f('good.mp4'),
        audioFiles: [f('master.wav')],
        psnr: [{ frame: 0, png: f('ref.png') }],
        boxes: [{ id: 'caption', x0: 100, y0: 300, x1: 980, y1: 1500 }],
        receipt: { receipt: receiptFor(['good.mp4']), root: dir },
        manifest: { root: dir, sha256: { 'good.mp4': sha256Hex(bytes('good.mp4')) } },
      },
      { ...opts, audio: { codec: 'aac', sampleRate: 48000, channels: 2 } },
    );
    expect(g.failures, JSON.stringify(g.checks)).toEqual([]);
    expect(g.status).toBe('pass');
    expect(g.checks.map((c) => c.id)).toEqual(expect.arrayContaining(['video.fps', 'motion.freezedetect', 'audio.video.lufs', 'audio.video.true_peak', 'audio.master.wav.lufs', 'fidelity.encoder_psnr', 'safe.boxes', 'provenance.verifyProvenanceReceipt', 'provenance.sha256_manifest']));
    // acoustic sight is reported (plate beside the video) but not enforced by default
    expect(g.acousticSight?.platePath).toBe(f('acoustic_sight_plate.png'));
    expect(sha256Hex(bytes('acoustic_sight_plate.png'))).toBe(g.acousticSight?.sha256);
    expect(g.acousticSight?.pass).toBe(false);
  }, 120_000);

  it('enforceAcousticSight fails a 1 kHz tone master on the S4.2 thresholds', () => {
    const plate = f('sight_tone.png');
    const g = gate9Cinema({ video: f('good.mp4'), audioFiles: [f('master.wav')], acousticSightPlatePath: plate }, { ...opts, enforceAcousticSight: true });
    expect(existsSync(plate)).toBe(true);
    expect(g.status).toBe('fail');
    // a 1 s clip: LRA is advisory below 60 s, so it is reported on the plate but never a hard failure
    expect(g.failures.join('\n')).not.toMatch(/acoustic\.dynamics\.lra_lu/);
    expect(g.acousticSight?.checks.find((c) => c.id === 'dynamics.lra_lu')).toMatchObject({ ok: false, hard: false });
    expect(g.failures.join('\n')).toMatch(/acoustic\.stereo\.air_side_mid_db/);
    expect(g.sonicProfile).toBe('sound-law-s4.2');
    const rave = gate9Cinema({ video: f('good.mp4'), audioFiles: [f('master.wav')], acousticSightPlatePath: false, cartridgeId: 'S-rave' }, { ...opts, enforceAcousticSight: true });
    expect([rave.sonicProfile, rave.acousticSight?.sonicProfile]).toEqual(['rave-hyperpop', 'rave-hyperpop']);
    expect(rave.failures.join('\n')).not.toMatch(/acoustic\.dynamics\.vacuum_count/);
    const off = gate9Cinema({ video: f('good.mp4'), acousticSightPlatePath: false }, opts);
    expect(off.acousticSight).toBeUndefined();
    expect(gate9Cinema({ video: f('good.mp4'), acousticSightPlatePath: false }, { ...opts, enforceAcousticSight: true }).acousticSight?.platePath).toBeNull();
  }, 120_000);

  it('fails with a clear reason for wrong cadence, wrong dimensions and a frozen picture', () => {
    const cases: [string, string, number, RegExp][] = [
      ['fps30.mp4', 'testsrc=size=1080x1920:rate=30:duration=1', 30, /video\.fps: got "30\/1 avg 30\/1", want 60\/1 exactly/],
      ['small.mp4', 'testsrc=size=540x960:rate=60:duration=1', 60, /video\.size: got "540x960", want 1080x1920/],
      ['frozen.mp4', 'color=c=red:size=1080x1920:rate=60:duration=1', 60, /motion\.freezedetect: got \[.*\], want no frozen span/],
    ];
    for (const [name, src, rate, re] of cases) {
      const g = gate9Cinema({ video: encode(name, src, rate, gainDb) }, opts);
      expect(g.status, name).toBe('fail');
      expect(g.failures.join('\n'), name).toMatch(re);
    }
  }, 120_000);

  it('fails loudness out of range, an unreadable video, a bad manifest hash, a safe-zone violation and a bad receipt', () => {
    const loud = gate9Cinema({ video: encode('loud.mp4', 'testsrc=size=1080x1920:rate=60:duration=1', 60, gainDb + 14) }, opts);
    expect(loud.failures.join('\n')).toMatch(/audio\.video\.lufs: got -?[\d.]+, want -14 \+- 0\.4 LUFS/);
    expect(loud.failures.join('\n')).toMatch(/audio\.video\.true_peak/);

    expect(gate9Cinema({ video: f('missing.mp4') }, opts).failures[0]).toMatch(/^probe\.run: /);

    const good = { video: f('good.mp4') };
    const manifest = gate9Cinema({ ...good, manifest: { root: dir, sha256: { 'good.mp4': '0'.repeat(64) } } }, opts);
    expect(manifest.failures.join('\n')).toMatch(/provenance\.sha256_manifest: .*good\.mp4: sha256 .* !== manifest 000000000000/);

    const safe = gate9Cinema({ ...good, boxes: [{ id: 'lower_third', x0: 100, y0: 1400, x1: 980, y1: 1600 }] }, opts);
    expect(safe.failures.join('\n')).toMatch(/safe\.boxes: .*lower_third .* leaves the safe zone/);
    expect(gate9Cinema({ ...good, boxes: [{ id: 'lower_third', x0: 100, y0: 1400, x1: 980, y1: 1600 }] }, { ...opts, safe: { x0: 90, y0: 220, x1: 990, y1: 1620 } }).failures.join('\n')).not.toMatch(/safe\.boxes/);

    const receipt = receiptFor(['good.mp4']);
    const tampered = { ...receipt, assets: [{ ...receipt.assets[0], sha256: '1'.repeat(64) }] };
    const rec = gate9Cinema({ ...good, receipt: { receipt: tampered, root: dir } }, opts);
    expect(rec.failures.join('\n')).toMatch(/provenance\.verifyProvenanceReceipt: .*tree_sha256 mismatch/);
    const missing = gate9Cinema({ ...good, receipt: { receipt, root: join(dir, 'nowhere') } }, opts);
    expect(missing.failures.join('\n')).toMatch(/missing asset bytes for good\.mp4/);
  }, 120_000);
});

// ------------------------------------------------------------------ sprite seam audit

/** A sheet of `cols` x `rows` cells of size c x c, each holding a 6 x 10 figure at (5, 3). */
function sheet(cols: number, rows: number, c = 16): Image {
  const width = cols * c, height = rows * c;
  const rgba = new Uint8Array(width * height * 4);
  const px = (cx: number, cy: number, x: number, y: number): void => rgba.set([200, 40, 40, 255], ((cy * c + y) * width + cx * c + x) * 4);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) for (let y = 3; y < 13; y++) for (let x = 5; x < 11; x++) px(cx, cy, x, y);
  return { width, height, rgba };
}
const setPx = (im: Image, cell: number, row: number, col: number, x: number, y: number, a = 255): void => im.rgba.set([200, 40, 40, a], ((row * cell + y) * im.width + col * cell + x) * 4);

describe('gateSpriteSeamAudit', () => {
  it('passes a clean 552-cell sheet (69 x 8) and derives the cell count from the grid', () => {
    const g = gateSpriteSeamAudit(sheet(69, 8), [16, 16], { expectedCells: 552 });
    expect(g).toMatchObject({ status: 'pass', cells: 552, clipped: 0, split: 0, seams: 0, failures: [] });
    expect(gateSpriteSeamAudit(sheet(3, 2), [16, 16])).toMatchObject({ status: 'pass', cells: 6 });
  });

  it('catches a clipped cell, an orphan island, a seam, an empty cell, a wrong count and a ragged grid', () => {
    const clipped = sheet(4, 2);
    setPx(clipped, 16, 1, 2, 0, 7);
    expect(gateSpriteSeamAudit(clipped, [16, 16])).toMatchObject({ status: 'fail', clipped: 1 });
    expect(gateSpriteSeamAudit(clipped, [16, 16]).failures).toEqual(['row 1 col 2: opaque texels on the cell border (clipped)', 'row 1 col 2: 2 separate islands (allowed 1)']);

    const orphan = sheet(4, 2);
    setPx(orphan, 16, 0, 3, 14, 14); // diagonal-adjacent to nothing: a lone texel far from the figure
    const o = gateSpriteSeamAudit(orphan, [16, 16]);
    expect(o).toMatchObject({ status: 'fail', split: 1, clipped: 0 });
    expect(o.failures[0]).toBe('row 0 col 3: 2 separate islands (allowed 1)');
    expect(gateSpriteSeamAudit(orphan, [16, 16], { maxIslands: 2, maxEmptyRows: 1 }).status).toBe('pass');

    const seam = sheet(4, 2);
    for (let x = 5; x < 11; x++) setPx(seam, 16, 1, 1, x, 7, 0); // one transparent row through the torso
    const s = gateSpriteSeamAudit(seam, [16, 16], { maxIslands: 2 });
    expect(s).toMatchObject({ status: 'fail', seams: 1, split: 0 });
    expect(s.failures).toEqual(['row 1 col 1: 1 transparent rows cut the figure (allowed 0)']);

    const empty = sheet(2, 1);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) setPx(empty, 16, 0, 1, x, y, 0);
    expect(gateSpriteSeamAudit(empty, [16, 16]).failures).toEqual(['row 0 col 1: empty cell']);
    expect(gateSpriteSeamAudit(empty, [16, 16], { allowEmptyCells: true }).status).toBe('pass');

    expect(gateSpriteSeamAudit(sheet(3, 2), [16, 16], { expectedCells: 552 }).failures).toEqual(['sheet holds 6 cells, expected 552']);
    expect(gateSpriteSeamAudit(sheet(3, 2), [10, 16]).failures[0]).toMatch(/not a whole grid/);
  });
});

// ------------------------------------------------------------------ --require-motion, exports

describe('checkStripMotion and --require-motion', () => {
  let bundle: ExportBundle;
  beforeAll(() => {
    bundle = runTracer();
  });
  const diffuse = (): Image => decodePng(bundle.files[bundle.manifest.files.diffuse.path]);
  /** The same sheet with every column replaced by column 0: a frozen animation. */
  function frozen(im: Image): Image {
    const [W, H] = bundle.manifest.cell;
    const rgba = im.rgba.slice();
    for (let row = 0; row < 8; row++) {
      const c0 = cellPixels(im, W, H, row, 0);
      for (let col = 1; col < bundle.manifest.columns; col++) for (let y = 0; y < H; y++) rgba.set(c0.subarray(y * W * 4, (y + 1) * W * 4), ((row * H + y) * im.width + col * W) * 4);
    }
    return { width: im.width, height: im.height, rgba };
  }
  const framesOf = (im: Image, row: number) => {
    const [W, H] = bundle.manifest.cell;
    return extractStripFrames(sliceRow(im, H, row), W, H, bundle.manifest.columns);
  };

  it('flags a static strip and passes a moving one', () => {
    expect(bundle.manifest.columns).toBeGreaterThan(1);
    expect(checkStripMotion(framesOf(diffuse(), 0))).toEqual([]);
    expect(checkStripMotion(framesOf(frozen(diffuse()), 0))[0]).toMatch(/all \d+ frames are identical/);
  });

  it('parseGateArgs recognises --require-motion', () => {
    expect(parseGateArgs(['out/a', '--require-motion', '--json'])).toMatchObject({ roots: ['out/a'], requireMotion: true });
    expect(parseGateArgs(['out/a']).requireMotion).toBe(false);
  });

  it('applyStripMotion fails only the frozen rows and keeps the line count', () => {
    const [W, H] = bundle.manifest.cell;
    expect(W).toBeGreaterThan(0);
    expect(H).toBeGreaterThan(0);
    const d = { manifest: bundle.manifest, telemetry: bundle.telemetry, diffuse: frozen(diffuse()), normal: null, emission: null, fileHashes: {} };
    const lines: StripcheckLine[] = Array.from({ length: 8 }, (_, row) => ({ sheet: 'diffuse', row, pass: true, detail: '' }));
    const out = applyStripMotion(d, lines) as StripcheckLine[];
    expect(out).toHaveLength(8);
    expect(out.every((l) => !l.pass && /identical/.test(l.detail))).toBe(true);
    expect(applyStripMotion({ ...d, diffuse: diffuse() }, lines)).toEqual(lines);
    expect(applyStripMotion(d, { error: 'x' })).toEqual({ error: 'x' });
  });

  it('runGates with requireMotion fails Gate 1 for a frozen sheet and not without the flag', async () => {
    const dir = join(REPO_ROOT, '.tools', 'tmp', `slice-e-motion-${process.pid}`);
    const out = join(dir, bundle.dir);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const sheetPath = bundle.manifest.files.diffuse.path;
    for (const [name, data] of Object.entries(bundle.files)) writeFileSync(join(out, name), data);
    const im = frozen(diffuse());
    writeFileSync(join(out, sheetPath), encodePng(im.width, im.height, im.rgba));
    const godot: GodotRun = { exitCode: 0, output: [...CALIB_CHECKS.map((c) => `CALIB ${c} PASS`), 'CALIB_DONE PASS'].join('\n') };
    try {
      const on = await runGates(out, { godot, godotChecksExport: false, hashRuns: [], requireMotion: true });
      expect(on.gates[0].status).toBe('fail');
      expect(on.gates[0].failures.join('\n')).toMatch(/identical \(frozen animation\)/);
      const off = await runGates(out, { godot, godotChecksExport: false, hashRuns: [] });
      expect(off.gates[0].failures.join('\n')).not.toMatch(/frozen animation/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('package exports', () => {
  const root = join(REPO_ROOT, 'tools', 'sakugra-gate');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; exports: Record<string, string> };

  it('every export target exists and the root is src/index.ts', () => {
    expect(pkg.name).toBe('@sakugra/gate');
    expect(pkg.exports['.']).toBe('./src/index.ts');
    for (const [sub, target] of Object.entries(pkg.exports)) expect(existsSync(join(root, target)), `${sub} -> ${target}`).toBe(true);
    expect(Object.keys(pkg.exports)).toEqual(expect.arrayContaining(['./gates', './stripcheck']));
  });

  it('the root entry exports the slice E API', async () => {
    const api = (await import(join(root, pkg.exports['.']))) as Record<string, unknown>;
    for (const n of ['gate9Cinema', 'gateSpriteSeamAudit', 'checkStripMotion', 'applyStripMotion', 'parseGateArgs', 'renderAcousticSightPlate', 'measureAcousticSight', 'decodeWav']) expect(typeof api[n], n).toBe('function');
    const gates = (await import(join(root, pkg.exports['./gates']))) as Record<string, unknown>;
    expect(typeof gates.gate9Cinema).toBe('function');
    expect(typeof gates.renderAcousticSightPlate).toBe('function');
    const strip = (await import(join(root, pkg.exports['./stripcheck']))) as Record<string, unknown>;
    expect(typeof strip.checkStripMotion).toBe('function');
  });
});
