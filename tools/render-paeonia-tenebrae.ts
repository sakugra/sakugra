#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createProvenanceReceipt, encodePng, hashFilm, SAMPLES_PER_FRAME, VIDEO_FPS, verifyProvenanceReceipt,
  type ProvenanceAssetEntry,
} from '../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../packages/contracts/src/nodeHost.ts';
import { buildPaeoniaTenebraeFilmDoc, renderPaeoniaFrame } from '../packages/studio-app/src/film/paeoniaTenebraeFilm.ts';
import {
  bakePaeoniaMaster, checkPaeoniaFrameParity, PAEONIA_MASTER_SIZE, paeoniaAudioEnvelopes,
} from '../packages/studio-app/src/film/paeoniaTenebraeRender.ts';
import {
  PAEONIA_CLIMAX_FRAME, PAEONIA_SCORE_FRAMES, PAEONIA_VACUUM_FRAME, renderPaeoniaScore,
} from '../packages/studio-app/src/film/paeoniaTenebraeScore.ts';
import { decodeWav, renderAcousticSightPlate } from './sakugra-gate/src/acousticSight.ts';
import { computeCanonicalS24LePcmSha256, runMusicGate } from './sakugra-gate/src/musicGate.ts';

const PROFILE = 'engraved-chamber';
const WAV = 'paeonia_score_48k24.wav';
const PLATE = 'acoustic_sight_plate.png';
const STILL = 'still_f1020_4k.png';

function verifyScore(audio: ReturnType<typeof renderPaeoniaScore>) {
  const pcmHash = ({ left, right }: typeof audio) => computeCanonicalS24LePcmSha256(left, right);
  const pcmSha256 = pcmHash(audio);
  const repeatPcmSha256 = pcmHash(renderPaeoniaScore());
  const delivered = decodeWav(audio.wav24);
  const gate = runMusicGate({
    ...delivered,
    expectedFrames: PAEONIA_SCORE_FRAMES,
    gateVersion: 2,
    profile: PROFILE,
    score: audio.score,
    mixPlan: audio.mixPlan,
    stems: audio.stems,
    premaster: { left: audio.premaster.l, right: audio.premaster.r },
    pullSheet: { vaultPct: audio.pullSheet.stagingPct, ok: audio.pullSheet.ok },
    nonPercOnsetsSec: audio.nonPercOnsetsSec,
    limiterGrDb: audio.limiterGrDb,
    eqMovesDb: [0, 0, 0],
    pcmSha256,
    repeatPcmSha256,
    renderSightPlate: false,
  });
  const sight = renderAcousticSightPlate(audio.wav24, { title: 'PAEONIA TENEBRAE', profile: PROFILE, cartridgeId: 'S-B1' });
  const law = gate.tierL.metrics;
  const vacuumStart = PAEONIA_VACUUM_FRAME * SAMPLES_PER_FRAME;
  const impactStart = PAEONIA_CLIMAX_FRAME * SAMPLES_PER_FRAME;
  let vacuumPeak = 0;
  let impactPeak = 0;
  let peak = 0;
  let peakSample = 0;
  for (let i = 0; i < delivered.left.length; i++) {
    const amplitude = Math.max(Math.abs(delivered.left[i]), Math.abs(delivered.right![i]));
    if (i >= vacuumStart && i < impactStart) vacuumPeak = Math.max(vacuumPeak, amplitude);
    if (i >= impactStart && i < impactStart + SAMPLES_PER_FRAME) impactPeak = Math.max(impactPeak, amplitude);
    if (amplitude > peak) {
      peak = amplitude;
      peakSample = i;
    }
  }
  const vacuumDipDb = 20 * Math.log10(Math.max(impactPeak, 1e-12) / Math.max(vacuumPeak, 1e-12));
  const peakFrame = Math.floor(peakSample / SAMPLES_PER_FRAME);
  const deliveryChecks = {
    truePeak: gate.tierT.metrics.truePeakDbtp <= -2.2,
    limiter: audio.maxGrDb <= 1,
    dropTheme: law.sectionContrastLu >= 1.8 && law.sectionContrastLu <= 4.5,
    dropPre: (law.comfort?.dropOverPreDropLu ?? -Infinity) >= 1.5,
    ending: (law.comfort?.final250msRmsDbfs ?? Infinity) <= -40,
    vacuum: vacuumDipDb >= 30 && vacuumPeak === 0,
    impactFrame: peakFrame === PAEONIA_CLIMAX_FRAME,
    airWidth: sight.report.airSideMidDb >= -4 && sight.report.airSideMidDb <= 3
      && law.bloomAirSideMidDb >= -4 && law.bloomAirSideMidDb <= 3,
  };
  const pass = gate.pass && sight.report.pass && Object.values(deliveryChecks).every(Boolean);
  return { pass, gate, sight, pcmSha256, deliveryChecks };
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

async function asset(out: string, path: string, format: ProvenanceAssetEntry['format'],
  dimensions?: ProvenanceAssetEntry['dimensions']): Promise<ProvenanceAssetEntry> {
  const file = join(out, path);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { path, format, bytes: (await stat(file)).size, sha256: hash.digest('hex'), ...(dimensions && { dimensions }) };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (flag: string, fallback: string) => args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback;
  const workers = Number(option('--workers', '10'));
  if (!Number.isSafeInteger(workers) || workers < 1) throw new RangeError('--workers must be a positive integer');
  const out = resolve(option('--out', 'out/paeonia_tenebrae'));
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) throw new Error('FFmpeg with libx264 is required');
  await mkdir(out, { recursive: true });

  const { pullSheet, audioEnvelopes, music, plateSize } = await prepareScore(out);
  const stillSize = { width: 3840, height: 2160 } as const;
  const still = renderPaeoniaFrame(1020, { ...stillSize, mode: 'film', audioEnvelopes });
  await writeFile(join(out, STILL), encodePng(still.width, still.height, still.rgba));

  const size = PAEONIA_MASTER_SIZE;
  const assets = [
    await asset(out, WAV, 'wav'), await asset(out, PLATE, 'png', plateSize),
    await asset(out, STILL, 'png', [stillSize.width, stillSize.height]),
  ];
  const masters = [];
  for (const mode of ['film', 'wallpaper'] as const) {
    const name = mode === 'film' ? 'paeonia_tenebrae_film_1080p60.mp4' : 'paeonia_tenebrae_wallpaper_loop_1080p60.mp4';
    const audio = mode === 'film' ? audioEnvelopes : undefined;
    const result = await bakePaeoniaMaster({
      ...(mode === 'film' ? { mode, wavPath: join(out, WAV), audioEnvelopes } : { mode }),
      ffmpeg, workers, mp4Path: join(out, name),
      onProgress: (done, total) => {
        if (done === 1 || done % 60 === 0 || done === total) console.log(`${mode} ${done}/${total} frames`);
      },
    });
    const parity = await checkPaeoniaFrameParity({ ...size, mode, audioEnvelopes: audio }, undefined, result.frameSha);
    const matches = parity.filter(({ match }) => match).length;
    console.log(`${mode} parity ${matches}/${parity.length} MATCH`);
    if (matches !== parity.length) throw new Error(`${mode} worker parity failed at ${parity.filter((row) => !row.match).map((row) => row.frame).join(', ')}`);
    const manifest = { mode, ...size, fps: VIDEO_FPS, frames: result.frameSha };
    const file = await asset(out, name, 'mp4', [size.width, size.height]);
    assets.push(file);
    masters.push({
      mode, path: name, filmSha256: hashFilm(buildPaeoniaTenebraeFilmDoc({ ...size, mode })),
      ...size, fps: VIDEO_FPS, frames: result.frames, durationSeconds: result.frames / VIDEO_FPS,
      rawFramesSha256: result.rawFramesSha256, frameManifestSha256: sha256(JSON.stringify(manifest)),
      parity: { pass: true, matches, frames: parity }, elapsedMs: result.elapsedMs,
    });
  }

  const base = createProvenanceReceipt({
    bundleId: 'paeonia-tenebrae', seed: music.seed, assets,
    styleCartridges: ['chiaroscuro_statue', 'spark_contour_mythic'],
    kernels: ['renderPaeoniaFrame', 'parallelFramePipe', 'libx264-crf16', 'aac-320k', 'S-B1', 'gate9'],
    computeMode: 'cpu_exact', renderBackend: 'film-alchemy',
  });
  const errors = verifyProvenanceReceipt(base);
  if (errors.length) throw new Error(errors.join(', '));
  const receipt = {
    ...base, zero_ai_attestation: { ...base.zero_ai_attestation, ai_generated_samples: 0 },
    pullSheet, music, masters,
    frameManifestSha256: sha256(JSON.stringify(masters.map((master) => master.frameManifestSha256))),
  };
  const receiptPath = join(out, 'paeonia_tenebrae_receipt.json');
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  console.log(receiptPath);
}

async function prepareScore(out: string) {
  const audio = renderPaeoniaScore();
  const { pullSheet } = audio;
  console.log(`Pull sheet ${pullSheet.vault_hits.length}/15 (${pullSheet.stagingPct}%), ok=${pullSheet.ok}`);
  const { pass, gate, sight, pcmSha256, deliveryChecks } = verifyScore(audio);
  await writeFile(join(out, WAV), audio.wav24);
  await writeFile(join(out, PLATE), sight.png);
  const hard = sight.report.checks.filter(({ hard }) => hard);
  console.log(`Gate 9 Acoustic Sight ${hard.filter(({ ok }) => ok).length}/${hard.length} hard checks PASS`);
  if (!pass || hard.length !== 8) {
    throw new Error(`Gate 9 failed: ${JSON.stringify({ failures: gate.failures, sight: sight.report.failures, deliveryChecks })}`);
  }
  return {
    pullSheet, audioEnvelopes: paeoniaAudioEnvelopes(audio),
    plateSize: [sight.width, sight.height] as const,
    music: {
      cartridge: 'S-B1', profile: PROFILE, seed: audio.score.seed, pcmSha256, deliveryChecks,
      gate9: { pass, checks: gate.checks, acousticSight: sight.report },
    },
  };
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
