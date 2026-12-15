#!/usr/bin/env node
// BICYCLE FREEHUB RATCHET: pull sheet -> master + Gate 9 -> 6-frame contact sheet (+ framing audit) -> [--microburst] -> [--full] bake.
// Usage: node tools/render-freehub-beat.ts [--out out/freehub_beat] [--scale 1] [--take a|b] [--stills] [--microburst] [--full] [--workers 6] [--receipt]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createProvenanceReceipt, hashFilm, verifyProvenanceReceipt, type ProvenanceAssetEntry } from '../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../packages/contracts/src/nodeHost.ts';
import { renderDeclarativeAlchemyFrame } from '../packages/studio-app/src/film/alchemyPipeline.ts';
import { buildFreehubBeatFilmDoc } from '../packages/studio-app/src/film/freehubBeatFilm.ts';
import {
  FREEHUB_MICROBURST_FRAMES, FREEHUB_SHEET_FRAMES, bakeFreehubBeat, contactSheet, encodeImage, freehubBeatFrameContext,
  freehubBeatOptions, freehubBeatPullSheet, measureFreehubFraming,
} from '../packages/studio-app/src/film/freehubBeatRender.ts';
import { renderFreehubBeatAudio } from '../packages/studio-app/src/film/freehubBeatScore.ts';

async function main() {
  const args = process.argv.slice(2);
  const opt = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const out = resolve(opt('--out', 'out/freehub_beat'));
  const scale = Number(opt('--scale', '1'));
  const take = opt('--take', 'a');
  if (take !== 'a' && take !== 'b') throw new Error(`--take must be a or b, got ${take}`);
  if (!(scale > 0)) throw new Error(`--scale must be positive, got ${scale}`);
  const full = args.includes('--full');
  if (args.includes('--receipt') && !full) throw new Error('--receipt needs --full (the receipt hashes the baked MP4)');
  mkdirSync(out, { recursive: true });

  const pull = freehubBeatPullSheet();
  console.log('pull sheet', JSON.stringify({ ok: pull.ok, stagingPct: pull.stagingPct, gaps: pull.vault_gaps, bespoke: pull.bespoke, rejected: pull.rejected }));
  if (!pull.ok || pull.stagingPct < 90 || pull.vault_gaps.length) throw new Error('pull sheet failed');

  const { result, envelopes } = renderFreehubBeatAudio();
  const wavPath = join(out, 'master_48k24.wav');
  writeFileSync(wavPath, result.master.wav24);
  writeFileSync(join(out, 'acoustic_sight_plate.png'), result.gate.plate!.png); // written even on failure, for inspection
  console.log('gate 9', result.gate.pass, result.master.pcmSha256);
  if (full && !result.gate.pass) {
    throw new Error(`Gate 9 failed before MP4 delivery: ${result.gate.failures.join(', ')}`);
  }

  const film = buildFreehubBeatFilmDoc({ mode: take === 'a' ? 'take_a_pixel' : 'take_b_blueprint' });
  const ctx = freehubBeatFrameContext(envelopes, scale);
  const settings = freehubBeatOptions(ctx);
  const entries = Object.entries(FREEHUB_SHEET_FRAMES);
  const images = entries.map(([, frame]) => renderDeclarativeAlchemyFrame(film, frame, settings));
  const factor = Math.max(1, Math.round(ctx.width / 360));
  writeFileSync(join(out, 'contact_sheet.png'), encodeImage(contactSheet(images, factor)));
  if (args.includes('--stills')) {
    const stillsDir = join(out, 'stills');
    mkdirSync(stillsDir, { recursive: true });
    entries.forEach(([name, frame], idx) => {
      writeFileSync(join(stillsDir, `${String(idx + 1).padStart(2, '0')}_${name}_f${frame}.png`), encodeImage(images[idx]));
    });
  }
  const audit = entries.map(([name, frame]) => ({ name, ...measureFreehubFraming(film, frame, ctx) }));
  console.log(audit.map((a) => JSON.stringify(a)).join('\n'));

  if (args.includes('--microburst')) {
    const burstDir = join(out, 'microburst');
    mkdirSync(burstDir, { recursive: true });
    const burst = FREEHUB_MICROBURST_FRAMES.map((frame) => renderDeclarativeAlchemyFrame(film, frame, settings));
    burst.forEach((img, idx) => writeFileSync(join(burstDir, `burst_${String(idx).padStart(2, '0')}_f${FREEHUB_MICROBURST_FRAMES[idx]}.png`), encodeImage(img)));
    // 12 frames = 4x3 grid: contactSheet is 3 columns wide.
    writeFileSync(join(out, 'microburst_sheet.png'), encodeImage(contactSheet(burst, Math.max(1, Math.round(ctx.width / 180)))));
    console.log(`wrote ${burst.length} microburst frames + microburst_sheet.png`);
  }

  if (full) {
    const mp4Path = join(out, `master_${ctx.width}x${ctx.height}_60fps.mp4`);
    const sha = await bakeFreehubBeat({
      film, ctx, ffmpeg: resolveFfmpegPath(), mp4Path, wavPath, workers: Number(opt('--workers', '6')),
      onProgress: (done, total) => { if (done % 60 === 0 || done === total) console.log(`baked ${done}/${total}`); },
    });
    console.log('frames sha256', sha);
  }

  if (args.includes('--receipt')) {
    const mp4Name = `master_${ctx.width}x${ctx.height}_60fps.mp4`;
    const bytes = (name: string) => readFileSync(join(out, name));
    const entry = (path: string, format: ProvenanceAssetEntry['format'], dimensions?: [number, number]): ProvenanceAssetEntry => {
      const data = bytes(path);
      return { path, format, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), ...(dimensions && { dimensions }) };
    };
    const names = [mp4Name, 'master_48k24.wav', 'contact_sheet.png', 'acoustic_sight_plate.png'] as const;
    const assets = [entry(names[0], 'mp4', [ctx.width, ctx.height]), entry(names[1], 'wav'), entry(names[2], 'png'), entry(names[3], 'png', [960, 640])];
    const base = createProvenanceReceipt({
      bundleId: 'freehub-beat', seed: 138, assets,
      styleCartridges: [film.lanes.shots[0].cartridgeId!, 'technical_xray_4pass'],
      kernels: ['declarative-alchemy', 'perspective-stage', 'freehub-kinematics', 'mechanism-beat-clock', 'libx264-bitexact', 'aac-256k', 'buzz-to-beat', 'gate9'],
      computeMode: 'cpu_exact', renderBackend: 'film-alchemy',
    });
    const errors = verifyProvenanceReceipt(base, Object.fromEntries(names.map((n) => [n, bytes(n)])));
    if (errors.length) throw new Error(`provenance receipt failed: ${errors.join(', ')}`);
    const checks = Object.fromEntries(result.gate.checks.map((c) => [c.id, { ok: c.ok, value: c.value, want: c.want }]));
    writeFileSync(join(out, 'provenance_receipt.json'), `${JSON.stringify({
      ...base,
      zero_ai_attestation: { ...base.zero_ai_attestation, ai_generated_pixels: 0, ai_generated_samples: 0 },
      film: { slug: film.header.slug, filmSha256: hashFilm(film), pipeline: 'renderDeclarativeAlchemyFrame', durationFrames: film.header.durationFrames },
      pull_sheet: { vaultPct: pull.stagingPct, vault_gaps: pull.vault_gaps, bespoke: pull.bespoke, hits: pull.vault_hits },
      music: { scoreSha256: result.scoreSha256, pcmSha256: result.master.pcmSha256, gate9: { pass: result.gate.pass, checks }, receipt: result.receipt },
      framing_audit: audit,
    }, null, 2)}\n`);
    console.log('wrote provenance_receipt.json');
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
