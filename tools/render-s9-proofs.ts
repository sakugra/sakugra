#!/usr/bin/env node
import { deepStrictEqual } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderAcousticSightPlate } from './sakugra-gate/src/acousticSight.ts';
import {
  renderFlagshipFilmProof, renderSraveAuditionProof, SRAVE_TITLE, type FlagshipFilmKind,
} from '../packages/studio-app/src/film/proofRunner.ts';

const FILMS: readonly FlagshipFilmKind[] = [
  'find-the-ai-pixel', 'mixed-media-essay', 'diegetic-hud-blackout', 'raw-to-poster-alchemy',
];

function parseArgs(args: string[]) {
  let out = 'out/proofs';
  let full = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--full') full = true;
    else if (args[i] === '--out' && args[i + 1] && !args[i + 1].startsWith('--')) out = args[++i];
    else throw new Error(`Unknown or incomplete argument ${args[i]}. Usage: node tools/render-s9-proofs.ts [--out out/proofs] [--full]`);
  }
  return { out: resolve(out), full };
}

async function renderProofs() {
  const { out, full } = parseArgs(process.argv.slice(2));
  mkdirSync(out, { recursive: true });
  const films = [];
  for (const kind of FILMS) {
    const vertical = kind === 'find-the-ai-pixel';
    const master = full && vertical;
    const raster = master ? {} : { width: vertical ? 144 : 192, height: vertical ? 256 : 108, fps: 12 };
    console.log(`Rendering Sakugra proof ${kind}${master ? ' at 1080×1920 / 60 fps' : ''}`);
    const result = await renderFlagshipFilmProof(kind, join(out, kind), {
      ...raster, encodeMp4: true, repeat: !master, workers: master ? 6 : 1,
      onProgress: master ? (rendered, total) => {
        if (rendered % 120 === 0 || rendered === total) console.log(`Rendered ${rendered}/${total} frames`);
      } : undefined,
    });
    films.push(result);
    console.log(`${kind} ${result.mp4?.sha256 ?? result.rawSha256}`);
  }

  console.log('Rendering S-rave at 133 BPM');
  const audition = renderSraveAuditionProof(join(out, 's-rave'));
  const gate = renderAcousticSightPlate(readFileSync(audition.wavPath), { title: SRAVE_TITLE, cartridgeId: 'S-rave' });
  deepStrictEqual(gate.report, audition.acousticSight, 'Gate 9 and Studio Acoustic Sight reports differ');
  if (!gate.report.pass || !audition.musicGatePass) throw new Error('S-rave failed Gate 9');

  const summaryPath = join(out, 'summary.json');
  writeFileSync(summaryPath, `${JSON.stringify({
    engine: 'sakugra', mode: full ? 'full' : 'fast',
    ai_generated_pixels: 0, ai_generated_samples: 0,
    films, audition: { ...audition, gate9StudioParity: true },
  }, null, 2)}\n`);
  console.log(`Wrote ${summaryPath}`);
}

renderProofs().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
