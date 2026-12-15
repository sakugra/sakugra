#!/usr/bin/env node
// GLASS SAINT: pull sheet -> master + Gate 9 -> 6-frame contact sheet (+ framing audit) -> [--full] 900-frame bake.
// Usage: node tools/render-glass-saint.ts [--out out/glass_saint] [--scale 0.5] [--full] [--workers 6] [--receipt]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createProvenanceReceipt, hashFilm, verifyProvenanceReceipt, type ProvenanceAssetEntry } from '../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../packages/contracts/src/nodeHost.ts';
import { renderDeclarativeAlchemyFrame } from '../packages/studio-app/src/film/alchemyPipeline.ts';
import { buildGlassSaintFilmDoc } from '../packages/studio-app/src/film/glassSaintFilm.ts';
import {
  GLASS_SAINT_SHEET_FRAMES, bakeGlassSaint, contactSheet, encodeImage, glassSaintFrameContext, glassSaintOptions,
  glassSaintPullSheet, measureStatue, renderGlassSaintAudio,
} from '../packages/studio-app/src/film/glassSaintRender.ts';

const SHEET_FRAMES = GLASS_SAINT_SHEET_FRAMES;

async function main() {
  const args = process.argv.slice(2);
  const opt = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const out = resolve(opt('--out', 'out/glass_saint'));
  const scale = Number(opt('--scale', '1'));
  const full = args.includes('--full');
  mkdirSync(out, { recursive: true });

  const pull = glassSaintPullSheet();
  console.log('pull sheet', JSON.stringify({ ok: pull.ok, stagingPct: pull.stagingPct, gaps: pull.vault_gaps, bespoke: pull.bespoke, rejected: pull.rejected }));
  if (!pull.ok || pull.stagingPct < 80 || pull.vault_gaps.length) throw new Error('pull sheet failed');

  const { result, envelopes } = renderGlassSaintAudio();
  const wavPath = join(out, 'master_48k24.wav');
  writeFileSync(wavPath, result.master.wav24);
  writeFileSync(join(out, 'acoustic_sight_plate.png'), result.gate.plate!.png);
  console.log('gate 9', result.gate.pass, result.master.pcmSha256);

  const film = buildGlassSaintFilmDoc();
  const ctx = glassSaintFrameContext(envelopes, scale);
  const settings = glassSaintOptions(ctx);
  const entries = Object.entries(SHEET_FRAMES);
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
  const audit = entries.map(([name, frame]) => ({ name, ...measureStatue(film, frame, ctx) }));
  console.log(audit.map((a) => JSON.stringify(a)).join('\n'));

  if (full) {
    const mp4Path = join(out, 'master_1080x1920_60fps.mp4');
    const sha = await bakeGlassSaint({
      film, ctx, ffmpeg: resolveFfmpegPath(), mp4Path, wavPath, workers: Number(opt('--workers', '6')),
      onProgress: (done, total) => { if (done % 60 === 0 || done === total) console.log(`baked ${done}/${total}`); },
    });
    console.log('frames sha256', sha);
  }

  if (args.includes('--receipt')) {
    const bytes = (name: string) => readFileSync(join(out, name));
    const entry = (path: string, format: ProvenanceAssetEntry['format'], dimensions?: [number, number]): ProvenanceAssetEntry => {
      const data = bytes(path);
      return { path, format, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), ...(dimensions && { dimensions }) };
    };
    const names = ['master_1080x1920_60fps.mp4', 'master_48k24.wav', 'contact_sheet.png', 'acoustic_sight_plate.png'] as const;
    const assets = [entry(names[0], 'mp4', [1080, 1920]), entry(names[1], 'wav'), entry(names[2], 'png'), entry(names[3], 'png', [960, 640])];
    const base = createProvenanceReceipt({
      bundleId: 'glass-saint', seed: 138, assets,
      styleCartridges: ['angelcore_silver_foil', 'hyperbloom_fluted_halation'],
      kernels: ['declarative-alchemy', 'perspective-stage', 'optical-glass-transmission', 'signal-coupling', 'libx264-bitexact', 'aac-256k', 's-rave', 'gate9'],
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
