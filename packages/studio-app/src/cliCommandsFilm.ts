/**
 * Sakugra v4.1 Multi-Shot Cinema Sequencer CLI (`cli.ts film render <seq.json>`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CinemaSequenceDoc } from '@sakugra/contracts';
import { exportCinemaSequence } from './film/cinemaSequenceExport.ts';

interface FilmCliCtx {
  positional: string[];
  flags: Set<string>;
  values: Record<string, string>;
  usage: (msg: string) => never;
}

function parseOptionalInt(
  raw: string | undefined,
  flag: string,
  min: number,
  max: number,
  mustBeEven: boolean,
  usage: FilmCliCtx['usage'],
): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max || (mustBeEven && n % 2 !== 0)) {
    usage(`${flag} must be ${mustBeEven ? 'an even ' : ''}integer in ${min}..${max} (got "${raw}")`);
  }
  return n;
}

export async function runFilmCommand({ positional, flags, values, usage }: FilmCliCtx): Promise<never> {
  const [sub, seqArg] = positional;
  if (sub !== 'render' || !seqArg) {
    usage('film render <seq.json> [--out <dir>] [--width <w>] [--height <h>] [--vertical] [--workers <n>] [--contact-sheet] [--microburst] [--exact-cpu-proof] [--json]');
  }
  const seqPath = resolve(seqArg);
  if (!existsSync(seqPath)) {
    console.error(`film render failed: sequence file not found: ${seqPath}`);
    process.exit(1);
  }
  let doc: CinemaSequenceDoc;
  try {
    doc = JSON.parse(readFileSync(seqPath, 'utf8').replace(/^\uFEFF/, '')) as CinemaSequenceDoc;
  } catch (err) {
    console.error(`film render failed: invalid JSON in ${seqPath}: ${(err as Error).message}`);
    process.exit(1);
  }

  const width = parseOptionalInt(values['--width'], '--width', 64, 3840, true, usage);
  const height = parseOptionalInt(values['--height'], '--height', 64, 3840, true, usage);
  const workers = parseOptionalInt(values['--workers'], '--workers', 1, 32, false, usage);
  const outDir = resolve(values['--out'] ?? join('out', 'film', doc.slug || doc.id || 'sequence'));
  const asJson = flags.has('--json');

  try {
    const res = await exportCinemaSequence({
      doc,
      outDir,
      width,
      height,
      workers,
      verticalCutdown: flags.has('--vertical') ? true : undefined,
      renderContactSheet: flags.has('--contact-sheet'),
      renderMicroburst: flags.has('--microburst'),
      exactCpuProof: flags.has('--exact-cpu-proof'),
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Rendered CinemaSequence "${doc.id}" (${res.width}x${res.height} @ ${res.fps}fps, ${res.frames} frames) in ${res.elapsedMs} ms`);
      console.log(`  master MP4:    ${res.masterMp4Path} (${res.masterMp4Bytes} B, sha256=${res.masterMp4Sha256.slice(0, 16)})`);
      if (res.verticalMp4Path) {
        console.log(`  vertical 9:16: ${res.verticalMp4Path} (${res.verticalWidth}x${res.verticalHeight}, ${res.verticalMp4Bytes} B)`);
      }
      console.log(`  master WAV:    ${res.wavPath} (${res.gates.audio.integratedLufs.toFixed(1)} LUFS, ${res.gates.audio.truePeakDbTp.toFixed(2)} dBTP, pull=${res.gates.audio.stagingPct}%)`);
      if (res.sightPlatePath) console.log(`  Gate 9 plate:  ${res.sightPlatePath} (pass=${res.gates.audio.gate9Pass})`);
      if (res.contactSheetPath) console.log(`  contact sheet: ${res.contactSheetPath}`);
      if (res.microburstPath) console.log(`  microburst:    ${res.microburstPath}`);
      console.log(`  gates:         temporal=${res.gates.temporal.pass} readability=${res.gates.readability.ok} receipt=${res.receiptVerified}${res.gates.exactCpuProof ? ` exactCpuProof=${res.gates.exactCpuProof.verified}` : ''}`);
      console.log(`  provenance:    ${res.provenancePath}`);
      console.log(`  c2pa:          ${res.c2paPath}`);
    }
    process.exit(res.ok ? 0 : 1);
  } catch (err) {
    if (asJson) console.log(JSON.stringify({ ok: false, error: (err as Error).message }, null, 2));
    else console.error(`film render failed: ${(err as Error).message}`);
    process.exit(1);
  }
}
