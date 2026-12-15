import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLES_PER_FRAME } from '../packages/contracts/src/index.ts';
import { PAEONIA_CLIMAX_FRAME, PAEONIA_SCORE_FRAMES, PAEONIA_VACUUM_FRAME, renderPaeoniaScore } from '../packages/studio-app/src/film/paeoniaTenebraeScore.ts';
import { decodeWav, renderAcousticSightPlate } from './sakugra-gate/src/acousticSight.ts';
import { computeCanonicalS24LePcmSha256, runMusicGate } from './sakugra-gate/src/musicGate.ts';

const OUTPUT = 'out/paeonia_tenebrae';
const WAV = 'paeonia_score_48k24.wav';
const PROFILE = 'engraved-chamber';
const audio = renderPaeoniaScore();
const pcmHash = ({ left, right }: ReturnType<typeof renderPaeoniaScore>) => computeCanonicalS24LePcmSha256(left, right);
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
const { momentaryCurve, shortTermCurve, stemActivityPer100ms, ...law } = gate.tierL.metrics;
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
const receipt = {
  pass,
  title: 'Paeonia Tenebrae',
  cartridge: 'S-B1',
  profile: PROFILE,
  ai_generated_samples: 0,
  wav: WAV,
  sha256: createHash('sha256').update(audio.wav24).digest('hex'),
  pcm_sha256: pcmSha256,
  sampleRate: delivered.sampleRate,
  samplesPerChannel: delivered.left.length,
  channels: 2,
  bitsPerSample: 24,
  pullSheet: audio.pullSheet,
  delivery: {
    vacuumMs: 1000 * (impactStart - vacuumStart) / delivered.sampleRate,
    vacuumDipDb: vacuumPeak === 0 ? 'infinite (digital silence)' : vacuumDipDb,
    vacuumPeak, peakSample, peakFrame, checks: deliveryChecks,
  },
  musicGate: { pass: gate.pass, tierTPass: gate.tierTPass, tierLPass: gate.tierLPass,
    checks: gate.checks, failures: gate.failures, advisories: gate.advisories, integrity: gate.tierT.metrics, law },
  cinemaAcousticSight: sight.report,
};
mkdirSync(OUTPUT, { recursive: true });
writeFileSync(join(OUTPUT, WAV), audio.wav24);
writeFileSync(join(OUTPUT, 'acoustic_sight_plate.png'), sight.png);
writeFileSync(join(OUTPUT, 'score_receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt, null, 2));
if (!pass) process.exitCode = 1;
