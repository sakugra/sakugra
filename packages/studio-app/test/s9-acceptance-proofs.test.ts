import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import {
  SAFE_ZONE_9X16, decodePng, deserializeFilm, frameToSample, hashFilm, serializeFilm, sha256Hex,
  verifyMusicReceipt, verifyProvenanceReceipt, type FilmDoc,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { evalNullRigs } from '@sakugra/pixel-renderer';
import { renderBriefSubjectGbuffer } from '@sakugra/rig-core';
import { checkCinemaProbe, parseEbur128 } from '../../../tools/sakugra-gate/src/gate9.ts';
import { renderAcousticSightPlate as toolsSight } from '../../../tools/sakugra-gate/src/acousticSight.ts';
import { renderDeclarativeAlchemyFrame } from '../src/film/alchemyPipeline.ts';
import { renderCelOverlayFrame } from '../src/film/celOverlayLane.ts';
import { listFilmStyleCuts, resolveFilmFrameState } from '../src/film/filmTimeline.ts';
import {
  buildDiegeticHudBlackoutFilmDoc, buildFindTheAiPixelFilmDoc, buildFlagshipAssetPullSheet,
  buildMixedMediaEssayFilmDoc, buildRawToPosterAlchemyFilmDoc, flagshipPlateSources,
} from '../src/film/flagshipFilmDocs.ts';
import {
  renderFlagshipFilmProof, renderFlagshipHitAudio, renderSraveAuditionProof, SRAVE_TITLE,
} from '../src/film/proofRunner.ts';
import { renderReceiptCardFrame } from '../src/film/receiptCardRender.ts';
import { renderAcousticSightPlate as studioSight } from '../src/mcp/acousticSight.ts';
import { decodePcmWav } from '../src/music/wavReader.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const ROOT = mkdtempSync(join(tmpdir(), 'sakugra-s9-'));
const exec = promisify(execFile);
const VERTICAL = { width: 108, height: 192, fps: 6 };
const LANDSCAPE = { width: 192, height: 108, fps: 12 };
const RAG = 'F7F3EA';
const INK = '141311';
const ATTESTATION = { ai_generated_pixels: 0, ai_generated_samples: 0 };

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

function readImage(dir: string, stem: string) {
  return decodePng(readFileSync(join(dir, `${stem}.png`)));
}

function filmRaster(film: FilmDoc, backgroundHex: string) {
  const { width, height } = film.output!;
  return { width, height, backgroundHex, pixelsPerUnit: height / 4.1 };
}

function expectCutReceipts(dir: string, proof: Awaited<ReturnType<typeof renderFlagshipFilmProof>>) {
  expect(proof.repeatBitExact).toBe(true);
  expect(proof.rawSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(proof.audio.peakDbtp).toBeLessThanOrEqual(-1);
  expect(proof.gate10.status).toBe('pass');
  expect(proof.gate10.subjectMaskedNegativeSpacePct).toBeGreaterThanOrEqual(22);
  expect(proof.receipt.zero_ai_attestation).toMatchObject(ATTESTATION);
  const files = Object.fromEntries(proof.receipt.assets.map(({ path }) => [path, readFileSync(join(dir, path))]));
  expect(verifyProvenanceReceipt(proof.receipt, files)).toEqual([]);
  expect(JSON.parse(readFileSync(proof.receiptPath, 'utf8'))).toEqual(proof.receipt);
}

function isOpaqueBlack(rgba: Uint8Array): boolean {
  return rgba.every((byte, i) => byte === (i % 4 === 3 ? 255 : 0));
}

it('Find the AI pixel proves a 14 s caped rig, 12 numbered cuts, the safe-zone peel and receipt, and sample-exact original MP4 audio', async () => {
  const full = buildFindTheAiPixelFilmDoc();
  expect(full.header).toMatchObject({ fps: 60, durationFrames: 840, aspect: '9:16' });
  expect(full.output).toEqual({ width: 1080, height: 1920, fps: 60 });

  const film = buildFindTheAiPixelFilmDoc(VERTICAL);
  expect(deserializeFilm(serializeFilm(film))).toEqual(film);
  expect(film.output).toEqual(VERTICAL);
  const cuts = listFilmStyleCuts(film);
  const codes = ['B06', 'B07', 'C11', 'A01', 'A03', 'B09', 'C13', 'D16', 'D18', 'E21', 'E25', 'F31'];
  expect(cuts.map(({ cartridgeCode }) => cartridgeCode)).toEqual(codes);
  expect(new Set(cuts.map(({ cartridgeId }) => cartridgeId)).size).toBe(12);
  const hero = film.lanes.stage!.layers[0];
  expect(hero.kind).toBe('mesh_cartridge');
  if (hero.kind !== 'mesh_cartridge') throw new Error('Missing caped figure');
  expect(hero.subject).toMatchObject({ kind: 'caped_figure', action: 'leap', capeCloth: true });
  expect(JSON.stringify(film.lanes.model)).not.toContain('penrose');
  const takeoff = renderBriefSubjectGbuffer(hero.subject, 96, 96, 0);
  const airborne = renderBriefSubjectGbuffer(hero.subject, 96, 96, 22);
  const noCape = renderBriefSubjectGbuffer({ ...hero.subject, capeCloth: false }, 96, 96, 22);
  expect(airborne.baseToneRgba).not.toEqual(takeoff.baseToneRgba);
  expect(airborne.baseToneRgba).not.toEqual(noCape.baseToneRgba);
  expect(film.lanes.shots[0].perspectiveCamera?.tracks?.['position.x']).toHaveLength(4);

  expect(resolveFilmFrameState(film, 600).peel).toMatchObject({ progress: 0, spec: { direction: 'styled_to_rig' } });
  expect(resolveFilmFrameState(film, 710).peel?.progress).toBe(1);
  const captions = film.lanes.edit!.captions!;
  expect(codes.every((code, i) => captions[i].text.startsWith(code))).toBe(true);
  const raster = filmRaster(film, RAG);
  const frame = 22;
  const withText = renderDeclarativeAlchemyFrame(film, frame, raster).rgba;
  const withoutText = renderDeclarativeAlchemyFrame({
    ...film, lanes: { ...film.lanes, edit: { ...film.lanes.edit, captions: [] } },
  }, frame, raster).rgba;
  const changedPixels: number[] = [];
  for (let i = 0; i < withText.length; i += 4) {
    if (withText[i] !== withoutText[i] || withText[i + 1] !== withoutText[i + 1] || withText[i + 2] !== withoutText[i + 2]) {
      changedPixels.push(i / 4);
    }
  }
  const { width, height } = VERTICAL;
  expect(changedPixels.length).toBeGreaterThan(0);
  expect(changedPixels.every((p) => p % width >= Math.ceil(width * SAFE_ZONE_9X16.fx0)
    && p % width < Math.floor(width * SAFE_ZONE_9X16.fx1)
    && Math.floor(p / width) >= Math.ceil(height * SAFE_ZONE_9X16.fy0)
    && Math.floor(p / width) < Math.floor(height * SAFE_ZONE_9X16.fy1))).toBe(true);

  const markers = film.lanes.sound.hitMarkers!;
  expect(markers.filter(({ kind }) => kind === 'style_swap_kick').map(({ frame }) => frame)).toEqual(cuts.map(({ frame }) => frame));
  expect(markers.filter(({ kind }) => kind === 'rig_peel_low').map(({ frame }) => frame)).toEqual([600, 627, 654, 681, 708]);
  expect(markers.some(({ kind }) => kind === 'print_thunk')).toBe(true);
  const drop = markers.find(({ kind }) => kind === 'drop')!;
  const vacuum = markers.find(({ kind }) => kind === 'silence_vacuum')!;
  const audio = renderFlagshipHitAudio(film, REPO);
  const impactSample = frameToSample(drop.frame);
  const vacuumStart = impactSample - 5760;
  expect(vacuum).toMatchObject({ frame: drop.frame, vacuumSamples: 5760 });
  for (const channel of [audio.left, audio.right]) {
    expect(channel.length).toBe(672_000);
    expect(channel.subarray(vacuumStart, impactSample).every((sample) => sample === 0)).toBe(true);
    expect(channel.subarray(vacuumStart - 800, vacuumStart).some((sample) => Math.abs(sample) > 0.001)).toBe(true);
    expect(channel.subarray(impactSample, impactSample + 800).some((sample) => Math.abs(sample) > 0.01)).toBe(true);
  }
  for (const cut of cuts) expect(audio.frameTransient[cut.frame]).toBeGreaterThan(0);
  expect(audio.metrics.peakDbtp).toBeLessThanOrEqual(-1);

  const dir = join(ROOT, 'film');
  const ffmpeg = resolveFfmpegPath();
  const proof = await renderFlagshipFilmProof('find-the-ai-pixel', dir, { ...VERTICAL, encodeMp4: true, repoRoot: REPO });
  expectCutReceipts(dir, proof);
  expect(proof.audio.sampleSha256).toBe(audio.metrics.sampleSha256);
  const card = renderReceiptCardFrame({ width, height, film, frame: 760, spec: film.lanes.edit!.receiptCard! });
  expect(card).toMatchObject({ proofDigest: hashFilm(film), cartridgeCount: 12, ...ATTESTATION });
  expect(sha256Hex(readImage(dir, 'receipt-card').rgba)).toBe(card.sha256);
  expect(sha256Hex(readImage(dir, 'peel').rgba)).not.toBe(sha256Hex(readImage(dir, 'bare-rig').rgba));
  if (ffmpeg) {
    expect(proof.mp4).toMatchObject({ encoder: 'libx264', audioCodec: 'alac' });
    expect(proof.receiptPath).toMatch(/\.mp4\.receipt\.json$/);
    const mp4 = proof.mp4!.path;
    expect(sha256Hex(readFileSync(mp4))).toBe(proof.mp4!.sha256);
    const streamProbe = JSON.parse((await exec('ffprobe', [
      '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', mp4,
    ])).stdout);
    const checks = checkCinemaProbe(streamProbe, {
      width, height, fps: VERTICAL.fps, frames: 84, audio: { codec: 'alac', sampleRate: 48_000, channels: 2 },
    });
    expect(checks.filter(({ ok }) => !ok)).toEqual([]);
    const decoded = await exec(ffmpeg, ['-v', 'error', '-i', mp4, '-map', '0:a', '-f', 's24le', '-'], {
      maxBuffer: 5_000_000, encoding: 'buffer',
    });
    expect(decoded.stdout.equals(Buffer.from(audio.wav24.subarray(44)))).toBe(true);
    const measured = await exec(ffmpeg, [
      '-hide_banner', '-nostats', '-i', mp4, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-',
    ]);
    expect(parseEbur128(measured.stderr).true_peak_dbtp).toBeLessThanOrEqual(-1);
  } else {
    expect(proof.mp4).toBeUndefined();
  }
});

it('Mixed-Media 2.5D Essay shares a perspective camera across a thermal plate, rotating pixel props, cursor text and 12 fps cels', async () => {
  const film = buildMixedMediaEssayFilmDoc(LANDSCAPE);
  const layers = film.lanes.stage!.layers;
  const plates = flagshipPlateSources('mixed-media-essay');
  const video = layers.find((layer) => layer.kind === 'video_plate')!;
  expect(video.plate).toMatchObject({ ai_generated_pixels: 0, inputSha256: plates[video.id].inputSha256, fps: 12 });
  expect(video.operators).toMatchObject([{ op: 'GradientMap' }]);
  const source = plates[video.id];
  if (source.kind !== 'video_plate') throw new Error('Missing essay frame sequence');
  expect(sha256Hex(source.frameAt(0)!)).not.toBe(sha256Hex(source.frameAt(8)!));
  const rings = film.lanes.stage!.nullRigs!;
  expect(evalNullRigs(rings, 0)).not.toEqual(evalNullRigs(rings, 45));
  expect(layers.filter(({ transform }) => transform.parentNullId === rings[0].id)).toHaveLength(3);
  expect(layers.find(({ kind }) => kind === 'kinetic_text')).toMatchObject({ behavior: 'cursor_block' });
  const cel = layers.find((layer) => layer.kind === 'cel_overlay')!.cel;
  expect(cel.fps).toBe(12);
  const { width, height } = LANDSCAPE;
  const at = (frame: number) => sha256Hex(renderCelOverlayFrame(cel, width, height, frame));
  expect(at(30)).toBe(at(34));
  expect(at(29)).not.toBe(at(30));

  const dir = join(ROOT, 'essay');
  const proof = await renderFlagshipFilmProof('mixed-media-essay', dir, { ...LANDSCAPE, repoRoot: REPO });
  expectCutReceipts(dir, proof);
  expect(proof.processProof).toBe('process-proof.png');
  const sheet = readImage(dir, 'process-proof');
  expect(sheet).toMatchObject({ width: width * 2, height: height * 2 });
  const still = readImage(dir, 'thermal-stage').rgba;
  for (let row = 0; row < height; row++) {
    const offset = ((row + height) * sheet.width + width) * 4;
    expect(sheet.rgba.subarray(offset, offset + width * 4)).toEqual(still.subarray(row * width * 4, (row + 1) * width * 4));
  }
});

it('Diegetic HUD screens CRT motion, blooms and flares, then blacks out on two audio transients for 20 frames', async () => {
  const film = buildDiegeticHudBlackoutFilmDoc(LANDSCAPE);
  const { layers, signalDrivers } = film.lanes.stage!;
  expect(layers.find(({ kind }) => kind === 'hud_overlay')).toMatchObject({
    blendMode: 'Screen', hud: { showTimeline: true, showWaveform: true },
    operators: [{ op: 'AnamorphicFlare', trackLayerId: 'runner' }],
  });
  expect(layers.find(({ kind }) => kind === 'mesh_cartridge')!.operators).toMatchObject([
    { op: 'VerticalCRTColumns', pitchPx: 2 }, { op: 'SelectiveBloom' },
  ]);
  expect(signalDrivers).toMatchObject([{ channel: 'audio_transient', targetLayerId: 'scope' }]);
  const audio = renderFlagshipHitAudio(film, REPO);
  const raster = { ...filmRaster(film, INK), audioEnvelopes: { film_hits: audio }, waveform: audio.frameRms };
  const render = (frame: number) => renderDeclarativeAlchemyFrame(film, frame, raster).rgba;
  expect(audio.frameRms[42]).toBeGreaterThan(0);
  expect(audio.frameRms.subarray(53, 60).every((energy) => energy === 0)).toBe(true);
  expect(isOpaqueBlack(render(42))).toBe(true);
  expect(isOpaqueBlack(render(60))).toBe(false);
  for (const frame of [120, 240]) {
    expect(audio.frameTransient[frame]).toBeGreaterThan(0.015);
    expect(isOpaqueBlack(render(frame))).toBe(true);
    expect(isOpaqueBlack(render(frame + 19))).toBe(true);
    expect(isOpaqueBlack(render(frame + 20))).toBe(false);
    expect(isOpaqueBlack(renderDeclarativeAlchemyFrame(film, frame + 4, {
      ...raster, audioEnvelopes: {},
    }).rgba)).toBe(false);
  }

  const dir = join(ROOT, 'hud');
  const proof = await renderFlagshipFilmProof('diegetic-hud-blackout', dir, { ...LANDSCAPE, repoRoot: REPO });
  expectCutReceipts(dir, proof);
  expect(isOpaqueBlack(readImage(dir, 'downbeat-black').rgba)).toBe(true);
});

it('Raw-to-Poster Alchemy holds raw plates and two-ink Xerox transformations on alternating beats', async () => {
  const film = buildRawToPosterAlchemyFilmDoc(LANDSCAPE);
  expect(film.header.bpm).toBe(120);
  expect(film.lanes.shots.map(({ fromFrame, toFrame }) => [fromFrame, toFrame])).toEqual([[0, 29], [30, 59], [60, 89], [90, 119]]);
  expect(film.lanes.sound.hitMarkers?.map(({ frame }) => frame)).toEqual([0, 30, 60, 90]);
  const layers = film.lanes.stage!.layers;
  for (const id of ['bust', 'peony']) {
    const plate = layers.find((layer) => layer.id === `xerox-${id}`)!;
    expect(plate).toMatchObject({
      kind: 'photo_plate', plate: { ai_generated_pixels: 0, keyMode: 'silhouette' },
      operators: [{ op: 'GaussianBlur' }, { op: 'Threshold', inkHex: '141311', paperHex: 'D6361F' }],
    });
    expect(layers.find((layer) => layer.id === `knockout-${id}`)).toMatchObject({
      mask: { kind: 'alpha_inverted', sourceLayerId: plate.id },
    });
    expect(layers.find((layer) => layer.id === `press-rule-${id}`)).toMatchObject({
      operators: [{ op: 'LuminanceDisplace', sourceLayerId: plate.id }],
    });
    expect(film.lanes.stage!.signalDrivers).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'luma', sourceLayerId: plate.id, targetParam: 'displace' }),
    ]));
  }
  expect(layers.filter((layer) => layer.kind === 'kinetic_text').map(({ editorial, fontRef }) => [editorial?.kind, fontRef]))
    .toEqual([['swiss_grid', 'grotesk_display'], ['serial_header', 'editorial_mono'], ['barcode', 'editorial_mono'],
      ['swiss_grid', 'grotesk_display'], ['serial_header', 'editorial_mono'], ['barcode', 'editorial_mono']]);
  const raster = { ...filmRaster(film, RAG), platesByLayerId: flagshipPlateSources('raw-to-poster-alchemy') };
  const straightRule = { ...film, lanes: { ...film.lanes, stage: {
    ...film.lanes.stage!, signalDrivers: [],
    layers: layers.map((layer) => layer.id.startsWith('press-rule-') ? { ...layer, operators: [] } : layer),
  } } };
  expect(sha256Hex(renderDeclarativeAlchemyFrame(film, 45, raster).rgba))
    .not.toBe(sha256Hex(renderDeclarativeAlchemyFrame(straightRule, 45, raster).rgba));
  const dir = join(ROOT, 'posters');
  const proof = await renderFlagshipFilmProof('raw-to-poster-alchemy', dir, { ...LANDSCAPE, repoRoot: REPO });
  expectCutReceipts(dir, proof);
  const frames = ['raw-bust', 'stone-poster', 'raw-peony', 'bloom-poster'];
  expect(new Set(frames.map((name) => sha256Hex(readImage(dir, name).rgba))).size).toBe(4);
});

it('S-rave renders 15 s at 133 BPM through Gate 9 Music and identical Copperplate Acoustic Sight surfaces', () => {
  const dir = join(ROOT, 'rave');
  const proof = renderSraveAuditionProof(dir, { repoRoot: REPO });
  expect(proof).toMatchObject({ bpm: 133, durationSec: 15, musicGatePass: true, repeatPcmSha256: proof.pcmSha256 });
  expect(proof.pcmSha256).toMatch(/^[0-9a-f]{64}$/);
  const wav = readFileSync(proof.wavPath);
  const decoded = decodePcmWav(wav);
  expect(decoded.sampleRate).toBe(48_000);
  expect(decoded.mono.length).toBe(720_000);
  expect(sha256Hex(wav)).toBe(proof.wavSha256);
  const png = readFileSync(proof.platePath);
  const opts = { cartridgeId: 'S-rave', title: SRAVE_TITLE };
  const gate = toolsSight(wav, opts);
  const studio = studioSight(wav, opts);
  expect(gate.report).toEqual(studio.report);
  expect(gate.report).toEqual(proof.acousticSight);
  expect(gate.report).toMatchObject({ pass: true, sonicProfile: 'rave-hyperpop', failures: [] });
  expect(Buffer.from(gate.png).equals(Buffer.from(studio.png))).toBe(true);
  expect(sha256Hex(png)).toBe(proof.copperplateSha256);
  const copperplate = decodePng(png);
  expect(copperplate).toMatchObject({ width: 960, height: 640 });
  expect([...copperplate.rgba.subarray(-4)]).toEqual([247, 243, 234, 255]);
  const receipt = JSON.parse(readFileSync(proof.receiptPath, 'utf8'));
  expect(receipt).toEqual(proof.receipt);
  expect(receipt.zero_ai_attestation).toMatchObject(ATTESTATION);
  expect(verifyMusicReceipt(receipt, { 's-rave-133bpm-15s.wav': wav, 'acoustic_sight_plate.png': png })).toEqual([]);
}, 180_000);

it('keeps the flagship source small, split-clean and zero-AI across the export contracts', () => {
  const sheets = buildFlagshipAssetPullSheet();
  expect(sheets.ok).toBe(true);
  expect(sheets.stagingPct).toBeGreaterThanOrEqual(80);
  const filmDir = join(REPO, 'packages/studio-app/src/film');
  const owned = [
    [join(filmDir, 'flagshipFilmDocs.ts'), 32_000],
    [join(filmDir, 'proofRunner.ts'), 28_000],
    [join(REPO, 'tools/render-s9-proofs.ts'), 12_000],
    [import.meta.filename, 25_000],
  ] as const;
  for (const [file, max] of owned) {
    expect(statSync(file).size).toBeLessThanOrEqual(max);
    expect(readFileSync(file, 'utf8')).not.toMatch(/\r|\uFFFD/);
  }
  for (const file of readdirSync(filmDir).filter((name) => name.endsWith('.ts'))) {
    expect(readFileSync(join(filmDir, file), 'utf8')).not.toMatch(/(?:from|import\()\s*['"][^'"]*sakugra-gate/);
  }
  const legacyBrand = ['Crown', 'Forge'].join('');
  for (const build of [buildFindTheAiPixelFilmDoc, buildMixedMediaEssayFilmDoc, buildDiegeticHudBlackoutFilmDoc, buildRawToPosterAlchemyFilmDoc]) {
    const a = build();
    expect(hashFilm(a)).toBe(hashFilm(build()));
    expect(JSON.stringify(a)).not.toContain(legacyBrand);
  }
  for (const [file] of owned.slice(0, 3)) expect(readFileSync(file, 'utf8')).not.toContain(legacyBrand);
});
