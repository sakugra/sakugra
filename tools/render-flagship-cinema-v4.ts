/**
 * Sakugra v4.1 Flagship 60-Second Short Film Production Driver (`render-flagship-cinema-v4.ts`).
 *
 * Renders the complete 60.0s (3600 frames @ 60fps, 12 shots) Zero-AI Flagship Short Film
 * ("ZERO AI PIXELS / TEACH AI TO DRAW") production bundle:
 *   - `--qa-only`: fast visual + acoustic QA bundle (60s mastered WAV + Gate 9 sight plate,
 *     12-shot contact sheet, full-res keyframe stills per shot, 12-frame transition microbursts
 *     for every major cut, exploded 4-pass proof pack, and Gate 10 / Gate 9 JSON diagnostics).
 *   - `--full`: full 1920x1080 60fps master MP4 (`sakugra_flagship_60s_1080p60.mp4`),
 *     1080x1920 9:16 smart safe-zone vertical cutdown (`sakugra_flagship_60s_vertical_1080x1920.mp4`),
 *     `master_48k24.wav`, `acoustic_sight_plate.png`, `exploded_proof_pack/`, `contact_sheet.png`,
 *     `microburst/`, `provenance.receipt.json`, and `c2pa.manifest.json` with `exactCpuProof`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  STYLE_CARTRIDGE_BY_ID,
  canonicalJson,
  createProvenanceReceipt,
  encodePng,
  hashCinemaSequenceDoc,
  hashCinemaSequenceShot,
  sha256Hex,
  utf8,
  validateCinemaSequenceDoc,
  verifyProvenanceReceipt,
  type CinemaSequenceShot,
} from '../packages/contracts/src/index.ts';
import {
  buildFlagshipZeroAiSequence,
  compileCinemaSequenceAudio,
  exportCinemaSequence,
  renderCinemaSequenceFrame,
  renderSequenceContactSheet,
  renderSequenceExplodedProofPack,
  renderSequenceMicroburst,
  verifyFlagshipPullSheet,
} from '../packages/studio-app/src/film/index.ts';
import { auditVisualReadabilityGate10 } from '../packages/studio-app/src/mcp/readabilityGate.ts';
import { buildC2paManifest } from '../packages/studio-app/src/mcp/v4ExportAndC2pa.ts';
import { vibeProfileFor } from '../packages/studio-app/src/director/humanTasteTranslator.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: join(REPO, 'out/flagship_cinema_v4') },
    'qa-only': { type: 'boolean', default: false },
    full: { type: 'boolean', default: false },
    workers: { type: 'string', default: String(Math.min(12, Math.max(2, cpus().length - 2))) },
    'cache-dir': { type: 'string' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
    'still-width': { type: 'string', default: '960' },
    'still-height': { type: 'string', default: '540' },
    encoder: { type: 'string', default: 'libx264' },
    seed: { type: 'string' },
  },
});

const outDir = resolve(values.out!);
const qaOnly = values['qa-only'] === true && !values.full;
const fullMode = values.full === true || !qaOnly;
const width = Math.max(320, Number(values.width) || 1920) & ~1;
const height = Math.max(180, Number(values.height) || 1080) & ~1;
const stillW = Math.max(320, Number(values['still-width']) || 960) & ~1;
const stillH = Math.max(180, Number(values['still-height']) || 540) & ~1;
const workers = Math.max(1, Math.min(24, Number(values.workers) || 8));
const cacheDir = resolve(values['cache-dir'] ?? join(outDir, '.merkle_cache'));
const seed = values.seed ? Number(values.seed) : undefined;

function heroFrameOf(shot: CinemaSequenceShot): number {
  const span = shot.toFrame - shot.fromFrame;
  if (shot.source.backend === 'proof_plate' && shot.source.mode === 'aov_4pass_peel') {
    // Capture dramatic mid-peel showing all four pass bands together
    return shot.fromFrame + Math.round(span * 0.45);
  }
  const hold = shot.camera?.settleHoldFrames ?? 0;
  if (shot.heroReveal && hold >= 4 && span > hold + 2) {
    return shot.toFrame - Math.floor(hold / 2);
  }
  return shot.fromFrame + Math.round(span * 0.55);
}

async function main(): Promise<void> {
  const tStart = performance.now();
  mkdirSync(outDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });

  const doc = buildFlagshipZeroAiSequence({ width, height, ...(seed !== undefined ? { seed } : {}) });
  const validation = validateCinemaSequenceDoc(doc);
  if (!validation.ok) {
    throw new Error(`Flagship sequence validation failed: ${validation.errors.join('; ')}`);
  }
  const pullSheet = verifyFlagshipPullSheet(doc.soundBrief.pullSheetSpecs);
  if (!pullSheet.ok) {
    throw new Error(`Flagship 80/20 pull sheet failed (${pullSheet.stagingPct}%): gaps=${JSON.stringify(pullSheet.vault_gaps)}`);
  }

  writeFileSync(join(outDir, 'sequence.doc.json'), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  console.log(`[flagship] sequence=${doc.id} shots=${doc.shots.length} frames=${doc.durationFrames} (${(doc.durationFrames / doc.fps).toFixed(1)}s @ ${doc.fps}fps) pullSheet=${pullSheet.stagingPct}% ok=${pullSheet.ok}`);

  // 1. Compile 60-second mastered audio + Gate 9 Acoustic Sight Plate
  console.log('[flagship] compiling 60s 48kHz/24-bit mastered audio & Gate 9 sight plate...');
  const audio = await compileCinemaSequenceAudio(doc, {
    outDir,
    repoRoot: REPO,
    generateSightPlate: true,
  });
  console.log(
    `[flagship] audio: LUFS=${audio.integratedLufs} dBTP=${audio.truePeakDbTp} LRA=${audio.lraLu} ` +
    `gate9Pass=${audio.gate9Pass} failures=${audio.gate9Failures.length} pcmSha256=${audio.pcmSha256.slice(0, 16)}`,
  );

  // 2. Render 12-shot contact sheet
  console.log('[flagship] rendering 12-shot contact_sheet.png...');
  const contact = await renderSequenceContactSheet({
    doc,
    tileWidth: 420,
    tileHeight: 236,
    audioEnvelopes: audio.envelopes,
    outPath: join(outDir, 'contact_sheet.png'),
    renderFrame: (d, f, o) => renderCinemaSequenceFrame(d, f, { ...o, cacheDir, workDir: outDir, repoRoot: REPO }),
  });

  // 3. Render individual keyframe stills + Gate 10 readability audit per shot
  const stillsDir = join(outDir, 'stills');
  mkdirSync(stillsDir, { recursive: true });
  const shotAudits: Array<Record<string, unknown>> = [];
  for (let i = 0; i < doc.shots.length; i++) {
    const shot = doc.shots[i];
    const hf = heroFrameOf(shot);
    const passes = await renderCinemaSequenceFrame(doc, hf, {
      width: stillW,
      height: stillH,
      audioEnvelopes: audio.envelopes,
      capturePasses: true,
      cacheDir,
      workDir: outDir,
      repoRoot: REPO,
    });
    const png = encodePng(passes.width, passes.height, passes.finalRgba);
    const stillName = `${String(i + 1).padStart(2, '0')}_${shot.id}.png`;
    writeFileSync(join(stillsDir, stillName), png);
    const sp = STYLE_CARTRIDGE_BY_ID[passes.cartridgeId];
    const bgHex = shot.source.backend === 'proof_plate' ? '#F7F3EA' : (sp ? `#${sp.bgHex}` : '#141311');
    const g10 = auditVisualReadabilityGate10({
      width: passes.width,
      height: passes.height,
      rgba: passes.finalRgba,
      subjectMask: passes.partIds.some((v) => v > 0) ? passes.partIds : undefined,
      normalRgba: passes.normalRgba,
      bgHex,
      vibeProfile: vibeProfileFor(passes.cartridgeId),
    });
    shotAudits.push({
      index: i + 1,
      shotId: shot.id,
      act: shot.act,
      backend: shot.source.backend,
      cartridgeCode: passes.cartridgeCode,
      cartridgeId: passes.cartridgeId,
      transition: shot.transition.kind,
      heroFrame: hf,
      stillPath: join(stillsDir, stillName),
      pngSha256: sha256Hex(png),
      merkleHash: hashCinemaSequenceShot(doc, i, { width, height, audioEnvelopes: audio.envelopes }),
      gate10Status: g10.status,
      negSpacePct: g10.subjectMaskedNegativeSpacePct,
      fgBgScore: g10.foregroundBackgroundSeparation.score,
      failures: g10.failures,
    });
    console.log(
      `[flagship] still ${String(i + 1).padStart(2, '0')} ${shot.id} [${passes.cartridgeCode}/${shot.source.backend}] ` +
      `F${hf} gate10=${g10.status} negSpace=${g10.subjectMaskedNegativeSpacePct}% fgBg=${g10.foregroundBackgroundSeparation.score}`,
    );
  }

  // 4. Render 12-frame transition microburst strips for every major cut across the 12 shots
  const microDir = join(outDir, 'microburst');
  mkdirSync(microDir, { recursive: true });
  const majorCuts: readonly [string, number][] = [
    ['cut_01_02_aov_peel_f300', 300],
    ['cut_02_03_ascii_lock_f600', 600],
    ['cut_03_04_whip_blur_f900', 900],
    ['cut_04_05_flash_cut_f1140', 1140],
    ['cut_05_06_cartridge_morph_f1380', 1380],
    ['cut_06_07_rig_cloth_whip_f1680', 1680],
    ['cut_07_08_chrome_morph_f1980', 1980],
    ['cut_08_09_negative_flash_f2280', 2280],
    ['cut_09_10_climax_peel_f2400', 2400],
    ['cut_10_11_blender_morph_f2760', 2760],
    ['cut_11_12_outro_seal_f3120', 3120],
  ];
  const microReports: Array<Record<string, unknown>> = [];
  for (const [slug, cutFrame] of majorCuts) {
    const mb = await renderSequenceMicroburst({
      doc,
      frame: cutFrame,
      count: 12,
      tileWidth: 280,
      tileHeight: 158,
      audioEnvelopes: audio.envelopes,
      outPath: join(microDir, `${slug}.png`),
      renderFrame: (d, f, o) => renderCinemaSequenceFrame(d, f, { ...o, cacheDir, workDir: outDir, repoRoot: REPO }),
    });
    microReports.push({ slug, cutFrame, outPath: mb.outPath, sha256: mb.sha256, distinctFrames: mb.distinctFrames });
  }
  console.log(`[flagship] rendered ${microReports.length} transition microburst strips -> ${microDir}`);

  // 5. Render Exploded 4-Pass Proof Pack on hero climax/sculpture frame (Shot 06 hero reveal + Shot 07 cloth keypose)
  const proofDir = join(outDir, 'exploded_proof_pack');
  const exploded = await renderSequenceExplodedProofPack({
    doc,
    outDir: proofDir,
    frame: heroFrameOf(doc.shots[5]),
    width: 960,
    height: 540,
    audioEnvelopes: audio.envelopes,
    renderFrame: (d, f, o) => renderCinemaSequenceFrame(d, f, { ...o, cacheDir, workDir: outDir, repoRoot: REPO }),
  });
  console.log(`[flagship] rendered exploded_proof_pack -> ${proofDir} (${Object.keys(exploded.hashes).length} plates)`);

  const qaSummary = {
    mode: fullMode ? 'full' : 'qa-only',
    docId: doc.id,
    docSha256: hashCinemaSequenceDoc(doc),
    width,
    height,
    fps: doc.fps,
    durationFrames: doc.durationFrames,
    pullSheet: { ok: pullSheet.ok, stagingPct: pullSheet.stagingPct },
    audio: {
      wavPath: audio.wavPath,
      sightPlatePath: audio.sightPlatePath,
      pcmSha256: audio.pcmSha256,
      wavSha256: audio.wavSha256,
      integratedLufs: audio.integratedLufs,
      truePeakDbTp: audio.truePeakDbTp,
      lraLu: audio.lraLu,
      gate9Pass: audio.gate9Pass,
      gate9Failures: audio.gate9Failures,
    },
    contactSheet: { path: contact.outPath, sha256: contact.sha256, width: contact.width, height: contact.height },
    microbursts: microReports,
    explodedProofPack: exploded,
    shotAudits,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
  writeFileSync(join(outDir, 'qa_report.json'), `${JSON.stringify(qaSummary, null, 2)}\n`, 'utf8');

  if (!fullMode) {
    console.log(`[flagship] QA bundle complete in ${((performance.now() - tStart) / 1000).toFixed(1)}s -> ${outDir}`);
    return;
  }

  // 6. Full Production Master Render (1920x1080 60fps + 1080x1920 9:16 + Gates + exactCpuProof + C2PA)
  // Stream directly to ffmpeg without dumping 3600x37MB raw 1080p AOV blobs to disk.
  console.log(`[flagship] starting full 3600-frame parallel render (${width}x${height} + 1080x1920 @ 60fps, workers=${workers})...`);
  const exp = await exportCinemaSequence({
    doc,
    outDir,
    width,
    height,
    workers,
    encoder: values.encoder as 'libx264' | 'h264_vaapi' | 'auto',
    repoRoot: REPO,
    precompiledAudio: audio,
    verticalCutdown: {
      enabled: true,
      width: 1080,
      height: 1920,
      safeZoneMarginFrac: 0.08,
      perShotPanX: doc.verticalCutdown?.perShotPanX,
    },
    exactCpuProof: true,
    renderContactSheet: false,
    renderMicroburst: false,
    renderExplodedProofPack: false,
    onProgress: (ev) => console.log(`[flagship] [${ev.phase}] ${ev.progressPct}% ${ev.message}`),
  });

  // Deliver canonical flagship filenames cleanly and re-sign unified provenance + C2PA
  const canonicalMaster = join(outDir, 'sakugra_flagship_60s_1080p60.mp4');
  const canonicalVert = join(outDir, 'sakugra_flagship_60s_vertical_1080x1920.mp4');
  renameSync(exp.masterMp4Path, canonicalMaster);
  if (exp.verticalMp4Path && existsSync(exp.verticalMp4Path)) {
    renameSync(exp.verticalMp4Path, canonicalVert);
  }

  // Re-emit unified provenance.receipt.json + c2pa.manifest.json covering ALL final bundle artifacts
  const byteMap: Record<string, Uint8Array> = {};
  const assets: { path: string; bytes: number; sha256: string; dimensions?: [number, number]; format: 'mp4' | 'wav' | 'png' }[] = [];
  const addFile = (full: string, rel: string, format: 'mp4' | 'wav' | 'png', dimensions?: [number, number]) => {
    if (!existsSync(full)) return;
    const b = new Uint8Array(readFileSync(full));
    byteMap[rel] = b;
    assets.push({ path: rel, bytes: b.byteLength, sha256: sha256Hex(b), dimensions, format });
  };
  addFile(canonicalMaster, basename(canonicalMaster), 'mp4', [width, height]);
  addFile(canonicalVert, basename(canonicalVert), 'mp4', [1080, 1920]);
  addFile(audio.wavPath, 'master_48k24.wav', 'wav');
  if (audio.sightPlatePath) addFile(audio.sightPlatePath, 'acoustic_sight_plate.png', 'png', [1600, 1120]);
  if (contact.outPath) addFile(contact.outPath, 'contact_sheet.png', 'png', [contact.width, contact.height]);
  for (const [fname, fpath] of [
    ['01_base_tone.png', exploded.files.baseTone],
    ['02_3d_normals_shadow.png', exploded.files.normalsShadow],
    ['03_cloth_keypose.png', exploded.files.clothKeypose],
    ['04_cartridge_print.png', exploded.files.cartridgePrint],
    ['proof_card_4up.png', exploded.files.proofCard4up],
  ] as const) {
    addFile(fpath, `exploded_proof_pack/${fname}`, 'png');
  }
  for (const mb of microReports) {
    addFile(String(mb.outPath), `microburst/${mb.slug}.png`, 'png');
  }

  const masterBytes = byteMap[basename(canonicalMaster)];
  const masterSha = sha256Hex(masterBytes);
  const receipt = createProvenanceReceipt({
    bundleId: 'sakugra-flagship-cinema-v4-60s',
    seed: doc.seed,
    styleCartridges: exp.receipt.style_cartridges,
    kernels: exp.receipt.kernels,
    assets,
    computeMode: 'cpu_exact',
    renderBackend: 'cinema-sequence-v4.1',
  });
  const receiptErrors = verifyProvenanceReceipt(receipt, byteMap);
  if (receiptErrors.length > 0) {
    throw new Error(`Unified provenance receipt verification failed: ${receiptErrors.join('; ')}`);
  }
  writeFileSync(join(outDir, 'provenance.receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');

  const baseC2pa = buildC2paManifest({
    assetPath: canonicalMaster,
    assetSha256: masterSha,
    mimeType: 'video/mp4',
    title: doc.title,
    receipt,
    sceneSha256: exp.docSha256,
    exactCpuProofVerified: exp.gates.exactCpuProof?.verified === true,
  });
  const seqAssertion = (exp.c2pa.assertions as Record<string, unknown>[]).find((a) => a.label === 'org.sakugra.cinema_sequence');
  const unifiedC2pa = {
    ...baseC2pa,
    assertions: [...(baseC2pa.assertions as Record<string, unknown>[]), ...(seqAssertion ? [seqAssertion] : [])],
  };
  writeFileSync(join(outDir, 'c2pa.manifest.json'), `${JSON.stringify(unifiedC2pa, null, 2)}\n`, 'utf8');

  const finalReport = {
    ok: exp.ok && receiptErrors.length === 0,
    elapsedSec: Math.round((performance.now() - tStart) / 100) / 10,
    masterMp4: { path: canonicalMaster, sha256: masterSha, bytes: masterBytes.byteLength },
    verticalMp4: existsSync(canonicalVert) ? { path: canonicalVert, sha256: sha256Hex(byteMap[basename(canonicalVert)]), bytes: byteMap[basename(canonicalVert)].byteLength } : null,
    audio: qaSummary.audio,
    gates: exp.gates,
    receiptVerified: receiptErrors.length === 0,
    exactCpuProof: exp.gates.exactCpuProof,
    shotMerkleHashes: exp.shotMerkleHashes,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
  writeFileSync(join(outDir, 'production_report.json'), `${JSON.stringify(finalReport, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(finalReport, null, 2));
  if (!finalReport.ok) process.exit(1);
}

main().catch((err) => {
  console.error('[flagship] FAILED:', err);
  process.exit(1);
});
