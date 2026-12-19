/** Sakugra v4.1 Multi-Shot Cinema Sequencer Parallel Exporter, Visual Proofs, Quality Gates & C2PA Manifest. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SAMPLE_RATE, STYLE_CARTRIDGE_BY_ID, buildCinemaTimelineSummary, canonicalJson,
  cinemaSequenceTotalSamples, clamp, clamp01, createProvenanceReceipt, drawVectorTextRgba,
  encodePng, evalCinemaCameraTrack, frameToSample, hashCinemaSequenceDoc, hashCinemaSequenceShot,
  locateCinemaSequenceShot, resolveSequenceCartridgeCode, sha256Hex, utf8, validateCinemaSequenceDoc,
  verifyProvenanceReceipt,
  type CinemaAudioCompileOpts, type CinemaAudioCompilerFn, type CinemaAudioSignalEnvelope,
  type CinemaCompiledAudioResult, type CinemaFrameRenderOpts, type CinemaRenderedPasses,
  type CinemaSequenceDoc, type CinemaSequenceShot, type CinemaSequenceTimelineSummary,
  type CinemaShotRendererFn, type CinemaVerticalCutdownSpec, type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { VAULT_CATALOG, buildAssetPullSheet, type AssetPullSpec } from '@sakugra/asset-vault';
import { renderFramePool } from '@sakugra/asset-vault/node';
import { createRgbaHardwareH264Stream, type CinemaVideoEncoder, type ResolvedH264Encoder } from '@sakugra/cinema-gpu/node';
import { renderUnifiedScene, type UnifiedMeshAssetData, type UnifiedSceneDoc, type UnifiedSceneNode } from '@sakugra/pixel-renderer';
import { encodeStereoWav16AtRate, masterCueList, renderHeroImpactChain } from '@sakugra/sfx-foley';
import { vibeProfileFor } from '../director/humanTasteTranslator.ts';
import { renderAcousticSightPlate } from '../mcp/acousticSight.ts';
import { auditVisualReadabilityGate10 } from '../mcp/readabilityGate.ts';
import { runSakugraEvalScript } from '../mcp/v4EvalSandbox.ts';
import { buildC2paManifest } from '../mcp/v4ExportAndC2pa.ts';
import {
  cropFrameVerticalSafeZone, resolveDefaultShotRenderer, resolveShotVerticalPanX,
  type CinemaSequenceWorkerData, type CinemaSequenceWorkerFrameResult,
} from './cinemaSequenceFrameWorker.ts';
import { runTemporalGate, type TemporalGateReport } from './temporalGate.ts';

export { cropFrameVerticalSafeZone, resolveDefaultShotRenderer, resolveShotVerticalPanX, type CinemaSequenceWorkerData, type CinemaSequenceWorkerFrameResult };

type StrMap = Readonly<Record<string, string>>;
type V3 = [number, number, number];
export interface CinemaSequenceExportOptions {
  doc: CinemaSequenceDoc; outDir: string; width?: number; height?: number; take?: 'A' | 'B';
  workers?: number; verticalCutdown?: boolean | Partial<CinemaVerticalCutdownSpec>;
  renderContactSheet?: boolean; renderMicroburst?: boolean; microburstFrame?: number;
  renderExplodedProofPack?: boolean; exactCpuProof?: boolean; encoder?: CinemaVideoEncoder;
  ffmpegPath?: string; cacheDir?: string; repoRoot?: string;
  renderFrame?: CinemaShotRendererFn; compileAudio?: CinemaAudioCompilerFn; precompiledAudio?: CinemaCompiledAudioResult;
  onProgress?: (ev: { phase: string; frame?: number; totalFrames?: number; progressPct: number; message: string }) => void;
}
export interface CinemaExplodedProofPackResult {
  frame: number; shotId: string; cartridgeId: string; cartridgeCode: string;
  files: { baseTone: string; normalsShadow: string; clothKeypose: string; cartridgePrint: string; proofCard4up: string };
  hashes: StrMap;
}
export interface Gate10ShotSample { shotId: string; frame: number; status: 'pass' | 'fail'; subjectMaskedNegativeSpacePct: number; fgBgSeparation: number; failures: readonly string[]; }
export type AudioGateSummary = Pick<CinemaCompiledAudioResult, 'integratedLufs' | 'truePeakDbTp' | 'lraLu' | 'gate9Pass' | 'gate9Failures' | 'pullSheetOk' | 'stagingPct' | 'sightPlatePath'>;
export interface CinemaSequenceExportResult {
  ok: boolean; outDir: string; docSha256: string; masterMp4Path: string; masterMp4Sha256: string; masterMp4Bytes: number;
  width: number; height: number; fps: number; frames: number; encoderUsed: ResolvedH264Encoder;
  verticalMp4Path?: string; verticalMp4Sha256?: string; verticalMp4Bytes?: number; verticalWidth?: number; verticalHeight?: number;
  wavPath: string; wavSha256: string; sightPlatePath?: string; contactSheetPath?: string; contactSheetSha256?: string;
  microburstPath?: string; microburstSha256?: string; explodedProofPack?: CinemaExplodedProofPackResult;
  provenancePath: string; c2paPath: string; receipt: SakugraProvenanceReceipt; receiptVerified: boolean; c2pa: Record<string, unknown>;
  gates: {
    validation: { ok: boolean; errors: readonly string[]; warnings: readonly string[] };
    temporal: TemporalGateReport; temporalVertical?: TemporalGateReport;
    readability: { ok: boolean; samples: readonly Gate10ShotSample[] }; audio: AudioGateSummary;
    exactCpuProof?: { requested: boolean; verified: boolean; checkedFrames: readonly number[]; mismatchedFrames: readonly number[] };
  };
  shotMerkleHashes: StrMap; frameHashesSample: readonly { frame: number; sha256: string }[];
  ai_generated_pixels: 0; ai_generated_samples: 0; timeline: CinemaSequenceTimelineSummary; elapsedMs: number;
}

const LIGHTS = [
  { kind: 'directional' as const, dir: [-0.45, 0.72, 0.58] as V3, colorHex: '#FFF9F0', intensity: 1.45 },
  { kind: 'rim' as const, dir: [0.55, 0.45, -0.72] as V3, colorHex: '#FFF2CC', intensity: 1.25 },
  { kind: 'ambient' as const, colorHex: '#D8E0EE', intensity: 0.32 },
];
const even = (n: number, min = 64) => Math.max(min, Math.round(n) & ~1);
const p2 = (n: number) => String(n).padStart(2, '0');
const fmtTc = (f: number, fps: number) => `${p2(Math.floor(f / fps / 60))}:${p2(Math.floor((f / fps) % 60))}.${p2(f % fps)}`;
const uniqSort = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
const l2 = (a: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s) || 1e-6; };
const r4 = (v: number) => Math.round(clamp01(v) * 1e4) / 1e4;
const writeJson = (p: string, v: unknown) => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`, 'utf8');
export const pickShotHeroFrame = (s: CinemaSequenceShot) =>
  s.source.backend === 'proof_plate' && s.source.mode === 'aov_4pass_peel'
    ? s.fromFrame + Math.round((s.toFrame - s.fromFrame) * 0.45)
    : s.heroReveal && s.toFrame - s.fromFrame + 1 >= 4 ? clamp(s.toFrame - 2, s.fromFrame, s.toFrame) : s.fromFrame + Math.floor((s.toFrame - s.fromFrame + 1) / 2);
export const shadowMaskToRgba = (mask: Uint8Array, w: number, h: number) =>
  Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : 255 - (mask[i >> 2] ?? 0)));

export function renderFallbackCinemaSequenceFrame(doc: CinemaSequenceDoc, frame: number, opts: CinemaFrameRenderOpts = {}): CinemaRenderedPasses {
  const { shot, shotIndex, localFrame, shotFrames } = locateCinemaSequenceShot(doc, frame);
  const w = even(opts.width ?? doc.width), h = even(opts.height ?? doc.height), tb = opts.take === 'B' ? shot.takeB : undefined;
  const cart = resolveSequenceCartridgeCode(tb?.cartridgeId ?? shot.cartridgeId) ?? { id: 'dore_engraving', code: 'B06' };
  const cam = shot.camera ? evalCinemaCameraTrack(shot.camera, localFrame, shotFrames, opts.audioEnvelopes?.transient[frame] ?? 0) : { pos: [0, 1.35, 4.4] as V3, target: [0, 0.75, 0] as V3, up: [0, 1, 0] as V3, fovDeg: 42, rollDeg: 0 };
  let scene: UnifiedSceneDoc | null = null, assets: ReadonlyMap<string, UnifiedMeshAssetData> | undefined;
  if (shot.source.backend === 'eval_script' && shot.source.code.trim()) {
    try {
      const ev = runSakugraEvalScript({ code: shot.source.code, seed: shot.source.seed ?? doc.seed + shotIndex * 37, frame: localFrame, width: w, height: h, fps: doc.fps, durationFrames: shotFrames });
      if (ev.scene.nodes.length) { scene = { ...ev.scene, style: { ...ev.scene.style, cartridgeId: cart.id } }; assets = ev.createdAssets; }
    } catch { /* fallback */ }
  }
  if (!scene) {
    const src = shot.source.backend === 'unified_scene' ? (shot.source.scene as Partial<UnifiedSceneDoc>) : undefined, isP = shot.source.backend === 'proof_plate', sp = STYLE_CARTRIDGE_BY_ID[cart.id];
    const ry = Math.round(((shotFrames > 1 ? localFrame / (shotFrames - 1) : 0) * 28 + shot.fromFrame * 0.15) * 100) / 100;
    const nodes: UnifiedSceneNode[] = Array.isArray(src?.nodes) && src.nodes.length ? src.nodes : [
      { kind: 'primitive', id: `${shot.id}_h`, shape: shot.source.backend === 'rig_cloth' ? 'cylinder' : shot.source.backend === 'blender_aov' ? 'octahedron' : 'torus', pos: [0, 0.78, 0], rotDeg: [12, ry, 0], scale: [0.48, 0.54, 0.48], material: { baseToneHex: isP ? '#D6361F' : '#FFF8EA', partId: 1 } },
      isP ? { kind: 'text', id: `${shot.id}_t`, text: (shot.source.title ?? shot.label ?? 'SAKUGRA').slice(0, 32), x: 0.5, y: 0.16, align: 'center', fontSize: 18, style: 'serif', colorHex: '#141311' } : { kind: 'primitive', id: `${shot.id}_c`, shape: 'sphere', pos: [0, 0.78, 0], rotDeg: [0, -ry, 0], scale: 0.24, material: { baseToneHex: '#FF5533', partId: 2 } },
    ];
    scene = { schema: 'sakugra.scene/4.0', id: `${doc.id}_${shot.id}`, title: shot.label ?? shot.id, width: w, height: h, fps: doc.fps, durationFrames: shotFrames, seed: doc.seed + shotIndex * 31, mode: 'sandbox', backgroundHex: isP ? '#F7F3EA' : (src?.backgroundHex ?? (sp ? `#${sp.bgHex}` : '#141311')), camera: (shot.source.backend === 'unified_scene' && shot.source.syncCameraTrack === false && src?.camera) ? src.camera : { pos: cam.pos, target: cam.target, up: cam.up, fovDeg: cam.fovDeg, rollDeg: cam.rollDeg }, lights: Array.isArray(src?.lights) && src.lights.length ? src.lights : LIGHTS, style: { cartridgeId: cart.id, detail: tb?.detail ?? shot.detail ?? 58, grit: tb?.grit ?? shot.grit ?? 18, environmentMode: tb?.environmentMode ?? shot.environmentMode ?? 'dry_rag', characterOnly: shot.characterOnly ?? false, bypassCartridge: isP }, nodes };
  }
  const r = renderUnifiedScene(scene, { frame: localFrame, width: w, height: h, assets, capturePasses: true }), n = w * h, partIds = new Uint8Array(n), shadowMask = new Uint8Array(n), pm = r.partMaskRgba;
  for (let k = 0; k < n; k++) {
    const o = k * 4, fg = pm ? (pm[o] !== 12 || pm[o + 1] !== 12 || pm[o + 2] !== 16) : false;
    partIds[k] = fg ? 1 : 0; shadowMask[k] = fg ? Math.round((1 - clamp01((0.2126 * r.baseToneRgba[o] + 0.7152 * r.baseToneRgba[o + 1] + 0.0722 * r.baseToneRgba[o + 2]) / 255)) * 255) : 0;
  }
  return { width: w, height: h, frame, shotId: shot.id, shotIndex, backend: shot.source.backend, cartridgeId: cart.id, cartridgeCode: cart.code, accentCartridgeIds: shot.accentCartridgeIds ?? [], finalRgba: r.finalRgba, baseToneRgba: r.baseToneRgba, normalRgba: r.normalRgba, shadowMask, partIds, depthRgba: r.depthRgba, cacheHit: false, ai_generated_pixels: 0, shotMerkleHash: hashCinemaSequenceShot(doc, shotIndex, { width: w, height: h, take: opts.take, audioEnvelopes: opts.audioEnvelopes }) };
}

export async function compileFallbackCinemaSequenceAudio(doc: CinemaSequenceDoc, opts: CinemaAudioCompileOpts): Promise<CinemaCompiledAudioResult> {
  const sr = SAMPLE_RATE, N = Math.max(1600, cinemaSequenceTotalSamples(doc.durationFrames));
  mkdirSync(opts.outDir, { recursive: true });
  const pull = buildAssetPullSheet(doc.soundBrief.pullSheetSpecs.map((s): AssetPullSpec => ({ need: s.need, bespoke: s.bespoke, substitute: s.substitute ? { assetId: s.substitute, pitchCents: s.pitchCents } : undefined })));
  const vacMs = clamp(doc.hitMarkers.find((m) => m.vacuumMs !== undefined)?.vacuumMs ?? 120, 60, 200), vacS = Math.round((vacMs / 1000) * sr);
  const hero = renderHeroImpactChain({ sampleRate: sr, riserSec: 0.7, vacuumMs: vacMs, tailSec: 1.6, airDb: 3, seed: (doc.seed ^ 0x51a9c3) >>> 0 });
  const L = new Float32Array(N), R = new Float32Array(N), { riser, snap, air, body, sub, bloom } = hero.stems;
  const hit = clamp(frameToSample(doc.beatGrid.climaxDropFrame), Math.floor(N * 0.35), Math.max(1, N - Math.round(0.14 * sr))), sh = hit - hero.impactIndex, cut = Math.max(0, hit - vacS);
  const rG = 6.5 / l2(riser.left);
  for (let i = 0; i < riser.left.length; i++) { const d = i + sh; if (d >= 0 && d < cut) { L[d] += riser.left[i] * rG; R[d] += riser.right[i] * rG; } }
  const mix = (a: Float32Array, b: Float32Array, tgt: number, off = 0) => { const g = tgt / l2(a); for (let i = 0; i < a.length && hit + off + i < N; i++) { L[hit + off + i] += a[i] * g; R[hit + off + i] += b[i] * g; } };
  mix(snap, snap, 44, 0); mix(air.left, air.right, 13.4, 0); mix(sub, sub, 21, 240); mix(body, body, 1.8, 240); mix(bloom.left, bloom.right, 6.5, 360);
  const m = masterCueList({ cues: [], durationSec: N / sr, sampleRate: sr, musicBed: { left: L, right: R }, targetLufs: -14, ceilingDbTp: -1.0 });
  const oL = new Float32Array(N), oR = new Float32Array(N);
  oL.set(m.left.subarray(0, Math.min(N, m.left.length))); oR.set(m.right.subarray(0, Math.min(N, m.right.length)));
  const wav = encodeStereoWav16AtRate(oL, oR, sr), wavPath = join(opts.outDir, 'master_audio.wav');
  writeFileSync(wavPath, wav);
  const plate = renderAcousticSightPlate({ left: oL, right: oR, sampleRate: sr }, { title: doc.title, gate9Profile: doc.soundBrief.gate9Profile });
  const sightPlatePath = opts.generateSightPlate !== false ? join(opts.outDir, 'acoustic_sight_plate.png') : undefined;
  if (sightPlatePath) writeFileSync(sightPlatePath, plate.png);
  const pcm = new Uint8Array(N * 8); new Float32Array(pcm.buffer, 0, N).set(oL); new Float32Array(pcm.buffer, N * 4, N).set(oR);
  const spf = Math.max(1, Math.floor(N / Math.max(1, doc.durationFrames))), subBass: number[] = [], transient: number[] = [], rms: number[] = [], beatPhase: number[] = [];
  for (let f = 0, pR = 0, lp = 0; f < doc.durationFrames; f++) {
    const a = f * spf, b = Math.min(N, a + spf); let sq = 0, s2 = 0, hi = 0, pm = 0;
    for (let i = a; i < b; i++) { const v = 0.5 * (oL[i] + oR[i]); lp += (v - lp) * 0.028; sq += v * v; s2 += lp * lp; hi += (v - pm) * (v - pm); pm = v; }
    const k = Math.max(1, b - a), rv = Math.sqrt(sq / k);
    rms.push(r4(rv * 2.8)); subBass.push(r4(Math.sqrt(s2 / k) * 3.2)); transient.push(r4(Math.max(0, Math.sqrt(hi / k) - pR * 0.45) * 4.5));
    beatPhase.push(r4(((f / Math.max(1, doc.fps)) * (doc.beatGrid.bpm / 60)) % 1)); pR = rv;
  }
  return { sampleRate: sr, durationFrames: doc.durationFrames, totalSamples: N, wavPath, sightPlatePath, pcmSha256: sha256Hex(pcm), wavSha256: sha256Hex(wav), integratedLufs: m.integratedLufs, truePeakDbTp: m.truePeakDbTp, lraLu: plate.report.lraLu, gate9Pass: plate.report.pass, gate9Failures: plate.report.failures, pullSheetOk: pull.ok, stagingPct: pull.stagingPct, ai_generated_samples: 0, envelopes: { fps: doc.fps, totalFrames: doc.durationFrames, subBass, transient, rms, beatPhase } };
}

let cachedAudio: Promise<CinemaAudioCompilerFn> | null = null;
export function resolveDefaultAudioCompiler(): Promise<CinemaAudioCompilerFn> {
  return (cachedAudio ??= (async () => {
    try {
      const p = './cinemaSequenceAudioAudit.ts', u = new URL(p, import.meta.url);
      if (!existsSync(fileURLToPath(u))) return compileFallbackCinemaSequenceAudio;
      const m = (await import(/* @vite-ignore */ u.href)) as Record<string, unknown>;
      const fn = m.compileCinemaSequenceAudio ?? m.compileSequenceAudio ?? m.renderCinemaSequenceAudio ?? m.default;
      return typeof fn === 'function' ? (fn as CinemaAudioCompilerFn) : compileFallbackCinemaSequenceAudio;
    } catch { return compileFallbackCinemaSequenceAudio; }
  })());
}

function composeGrid(tiles: readonly { rgba: Uint8Array; width: number; height: number; label: string; sub?: string }[], cols: number) {
  const tw = tiles[0].width, th = tiles[0].height, rows = Math.ceil(tiles.length / cols), pad = 8, hdr = 26;
  const W = cols * tw + (cols + 1) * pad, H = rows * (th + hdr) + (rows + 1) * pad, rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { rgba[i * 4] = 20; rgba[i * 4 + 1] = 19; rgba[i * 4 + 2] = 17; rgba[i * 4 + 3] = 255; }
  tiles.forEach((t, idx) => {
    const ox = pad + (idx % cols) * (tw + pad), oy = pad + Math.floor(idx / cols) * (th + hdr + pad);
    drawVectorTextRgba(rgba, W, H, ox + 2, oy + 2, t.label, [247, 243, 234], { capHeightPx: 10, weightFrac: 0.14, trackingFrac: 0.12 });
    if (t.sub) drawVectorTextRgba(rgba, W, H, ox + 2, oy + 14, t.sub, [214, 54, 31], { capHeightPx: 8, weightFrac: 0.14, trackingFrac: 0.12 });
    for (let y = 0; y < th; y++) rgba.set(t.rgba.subarray(y * tw * 4, (y + 1) * tw * 4), ((oy + hdr + y) * W + ox) * 4);
  });
  return { width: W, height: H, rgba };
}

type GridOpts = { doc: CinemaSequenceDoc; tileWidth?: number; tileHeight?: number; take?: 'A' | 'B'; audioEnvelopes?: CinemaAudioSignalEnvelope; outPath?: string; renderFrame?: CinemaShotRendererFn };
async function renderTiles(opts: GridOpts, frames: readonly number[], defW: number, cols: number, lbl: (f: number, p: CinemaRenderedPasses, tc: string) => [string, string]) {
  const { doc } = opts, tw = even(opts.tileWidth ?? Math.min(defW, doc.width), 96), th = even(opts.tileHeight ?? (tw * doc.height) / Math.max(1, doc.width));
  const fn = opts.renderFrame ?? (await resolveDefaultShotRenderer()), tiles: { rgba: Uint8Array; width: number; height: number; label: string; sub: string }[] = [], hashes = new Set<string>(), meta: { shotId: string; frame: number; cartridgeCode: string; backend: string; timecode: string }[] = [];
  for (const f of frames) {
    const tc = fmtTc(f, doc.fps), p = await fn(doc, f, { width: tw, height: th, take: opts.take, audioEnvelopes: opts.audioEnvelopes, capturePasses: false }), [label, sub] = lbl(f, p, tc);
    hashes.add(sha256Hex(p.finalRgba)); tiles.push({ rgba: p.finalRgba, width: tw, height: th, label, sub }); meta.push({ shotId: p.shotId, frame: f, cartridgeCode: p.cartridgeCode, backend: p.backend, timecode: tc });
  }
  const g = composeGrid(tiles, Math.max(1, cols)), png = encodePng(g.width, g.height, g.rgba);
  if (opts.outPath) { mkdirSync(dirname(opts.outPath), { recursive: true }); writeFileSync(opts.outPath, png); }
  return { width: g.width, height: g.height, png, sha256: sha256Hex(png), outPath: opts.outPath, tiles: meta, distinctFrames: hashes.size };
}

export const renderSequenceContactSheet = (opts: GridOpts) =>
  renderTiles(opts, opts.doc.shots.map(pickShotHeroFrame), 320, opts.doc.shots.length <= 2 ? opts.doc.shots.length : opts.doc.shots.length <= 4 ? 2 : 3, (f, p, tc) => [`${p.shotId} [${p.cartridgeCode}]`, `${p.backend} ${tc} F${f}`]);

export async function renderSequenceMicroburst(opts: GridOpts & { frame?: number; frames?: readonly number[]; count?: number }) {
  const { doc } = opts, n = clamp(Math.round(opts.count ?? 12), 2, 12), last = Math.max(0, doc.durationFrames - 1);
  const c = opts.frame !== undefined ? clamp(Math.round(opts.frame), 0, last) : (doc.shots[1]?.fromFrame ?? Math.floor(last / 2));
  const st = clamp(c - Math.floor(n / 2), 0, Math.max(0, last - (n - 1))), en = Math.min(last, st + n - 1);
  const frames = Array.isArray(opts.frames) && opts.frames.length >= 2 ? opts.frames.slice(0, 12).map((f) => clamp(Math.round(f), 0, last)) : Array.from({ length: n }, (_, i) => (en - st + 1 >= n ? st + i : Math.round((i / Math.max(1, n - 1)) * last)));
  const r = await renderTiles(opts, frames, 240, 4, (f, p, tc) => [`F${f} ${p.cartridgeCode}`, `${p.shotId} ${tc}`]);
  return { width: r.width, height: r.height, png: r.png, sha256: r.sha256, frames, distinctFrames: r.distinctFrames, outPath: r.outPath };
}

export async function renderSequenceExplodedProofPack(opts: { doc: CinemaSequenceDoc; outDir: string; frame?: number; width?: number; height?: number; take?: 'A' | 'B'; audioEnvelopes?: CinemaAudioSignalEnvelope; renderFrame?: CinemaShotRendererFn }): Promise<CinemaExplodedProofPackResult> {
  const { doc, outDir } = opts; mkdirSync(outDir, { recursive: true });
  const frame = clamp(Math.round(opts.frame ?? pickShotHeroFrame(doc.shots.find((s) => s.heroReveal) ?? doc.shots[0])), 0, Math.max(0, doc.durationFrames - 1));
  const w = even(opts.width ?? Math.min(720, doc.width)), h = even(opts.height ?? (w * doc.height) / Math.max(1, doc.width));
  const p = await (opts.renderFrame ?? (await resolveDefaultShotRenderer()))(doc, frame, { width: w, height: h, take: opts.take, audioEnvelopes: opts.audioEnvelopes, capturePasses: true });
  const ns = new Uint8Array(w * h * 4), sp = Math.floor(w * 0.55);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, o = i * 4, v = p.partIds[i] ? (p.shadowMask[i] ?? 0) : 22; ns[o] = x < sp ? p.normalRgba[o] : v; ns[o + 1] = x < sp ? p.normalRgba[o + 1] : v; ns[o + 2] = x < sp ? p.normalRgba[o + 2] : v; ns[o + 3] = 255; }
  const kp = p.clayRgba ?? p.depthRgba ?? Uint8Array.from({ length: w * h * 4 }, (_, idx) => (idx % 4 === 3 ? 255 : p.partIds[idx >> 2] > 0 ? 235 : 20));
  const g = composeGrid([{ rgba: p.baseToneRgba, width: w, height: h, label: '01 BASE TONE' }, { rgba: ns, width: w, height: h, label: '02 3D NORMALS + SHADOW' }, { rgba: kp, width: w, height: h, label: '03 CLOTH / KEYPOSE' }, { rgba: p.finalRgba, width: w, height: h, label: `04 CARTRIDGE PRINT ${p.cartridgeCode}` }], 2);
  const files = {} as CinemaExplodedProofPackResult['files'], hashes: Record<string, string> = {};
  for (const [k, f, b] of [['baseTone', '01_base_tone.png', encodePng(w, h, p.baseToneRgba)], ['normalsShadow', '02_3d_normals_shadow.png', encodePng(w, h, ns)], ['clothKeypose', '03_cloth_keypose.png', encodePng(w, h, kp)], ['cartridgePrint', '04_cartridge_print.png', encodePng(w, h, p.finalRgba)], ['proofCard4up', 'proof_card_4up.png', encodePng(g.width, g.height, g.rgba)]] as const) {
    const full = join(outDir, f); writeFileSync(full, b); files[k] = full; hashes[f] = sha256Hex(b);
  }
  return { frame, shotId: p.shotId, cartridgeId: p.cartridgeId, cartridgeCode: p.cartridgeCode, files, hashes };
}

function resolveVert(doc: CinemaSequenceDoc, w: number, h: number, opt?: boolean | Partial<CinemaVerticalCutdownSpec>) {
  if (opt === false) return null;
  const sp = typeof opt === 'object' ? opt : doc.verticalCutdown;
  if (opt !== true && !sp?.enabled && typeof opt !== 'object') return null;
  const dh = even(Math.max(w, h));
  return { width: even(sp?.width ?? (dh * 9) / 16), height: even(sp?.height ?? dh), safeZoneMarginFrac: sp?.safeZoneMarginFrac ?? doc.verticalCutdown?.safeZoneMarginFrac ?? 0.08, perShotPanX: sp?.perShotPanX ?? doc.verticalCutdown?.perShotPanX };
}

export async function exportCinemaSequence(opts: CinemaSequenceExportOptions): Promise<CinemaSequenceExportResult> {
  const t0 = performance.now(), { doc } = opts, validation = validateCinemaSequenceDoc(doc);
  if (!validation.ok) throw new Error(`Invalid CinemaSequenceDoc: ${validation.errors.join('; ')}`);
  const ffmpeg = opts.ffmpegPath ?? resolveFfmpegPath();
  if (!ffmpeg) throw new Error('ffmpeg binary not found');
  const outDir = resolve(opts.outDir), repoRoot = opts.repoRoot ?? fileURLToPath(new URL('../../../../', import.meta.url));
  mkdirSync(outDir, { recursive: true });
  const width = even(opts.width ?? doc.width), height = even(opts.height ?? doc.height), fps = doc.fps, N = doc.durationFrames;
  const docSha256 = hashCinemaSequenceDoc(doc), vert = resolveVert(doc, width, height, opts.verticalCutdown);
  opts.onProgress?.({ phase: 'audio', progressPct: 5, message: `Audio (${N}f)...` });
  const audio = opts.precompiledAudio ?? (await (opts.compileAudio ?? (await resolveDefaultAudioCompiler()))(doc, { outDir, repoRoot, generateSightPlate: true }));

  const slug = doc.slug || doc.id, masterMp4Path = join(outDir, `${slug}_master.mp4`), vertPath = vert ? join(outDir, `${slug}_vertical_9x16.mp4`) : undefined;
  const exactLen = audio.totalSamples === cinemaSequenceTotalSamples(N), enc: CinemaVideoEncoder = opts.encoder ?? 'libx264';
  const mkS = (w: number, h: number, outPath: string) => createRgbaHardwareH264Stream({ width: w, height: h, fps, outPath, wavPath: audio.wavPath, exactLengthMatch: exactLen, encoder: enc, inputPixelFormat: 'rgba', computeMode: 'cpu_exact', ffmpegPath: ffmpeg });
  const mS = mkS(width, height, masterMp4Path), vS = vertPath && vert ? mkS(vert.width, vert.height, vertPath) : null;

  const hashes = new Array<string>(N), nW = clamp(Math.round(opts.workers ?? Math.min(8, cpus().length)), 1, 32);
  const wUrl = new URL('./cinemaSequenceFrameWorker.ts', import.meta.url), useW = nW > 1 && !opts.renderFrame && existsSync(fileURLToPath(wUrl));
  const renderFn = opts.renderFrame ?? (await resolveDefaultShotRenderer()), step = Math.max(1, Math.floor(N / 6));
  const rOpts: CinemaFrameRenderOpts = { width, height, take: opts.take, audioEnvelopes: audio.envelopes, capturePasses: false, cacheDir: opts.cacheDir, workDir: outDir, repoRoot };
  const prog = (f: number) => { if (f === 0 || f === N - 1 || f % step === 0) opts.onProgress?.({ phase: 'render', frame: f, totalFrames: N, progressPct: 15 + Math.round(((f + 1) / N) * 65), message: `Muxed ${f + 1}/${N}` }); };

  let mEnc, vEnc;
  try {
    if (useW) {
      await renderFramePool<CinemaSequenceWorkerFrameResult>({ worker: wUrl, workers: nW, frames: Array.from({ length: N }, (_, i) => i), workerData: { doc, ...rOpts, width, height, verticalCrop: vert ? { ...vert, verticalOnly: false } : undefined } satisfies CinemaSequenceWorkerData, onFrame: async (f, res) => { hashes[f] = res.sha256; await mS.writeFrame(res.rgba); if (vS && res.verticalRgba) await vS.writeFrame(res.verticalRgba); prog(f); } });
    } else {
      for (let f = 0; f < N; f++) {
        const p = await renderFn(doc, f, rOpts); hashes[f] = sha256Hex(p.finalRgba); await mS.writeFrame(p.finalRgba);
        if (vS && vert) await vS.writeFrame(cropFrameVerticalSafeZone(p.finalRgba, p.width, p.height, vert.width, vert.height, resolveShotVerticalPanX(doc.shots[p.shotIndex], vert), vert.safeZoneMarginFrac));
        prog(f);
      }
    }
    mEnc = await mS.finish(); vEnc = vS ? await vS.finish() : null;
  } catch (err) { const e = err instanceof Error ? err : new Error(String(err)); mS.abort(e); vS?.abort(e); throw err; }

  const cuts = uniqSort(doc.shots.slice(1).flatMap((s) => {
    const tf = s.transition.durationFrames ?? (s.transition.kind === 'HARD_CUT' ? 0 : 12);
    const span = s.transition.kind === 'HARD_CUT' ? 0 : Math.min(tf, 24);
    return Array.from({ length: span + 1 }, (_, k) => Math.min(N - 1, s.fromFrame + k));
  }));
  const temporal = await runTemporalGate({ ffmpeg, mp4Path: masterMp4Path, cutTimelineFrames: cuts, fps, timelineFps: fps });
  const temporalVertical = vEnc ? await runTemporalGate({ ffmpeg, mp4Path: vEnc.outPath, cutTimelineFrames: cuts, fps, timelineFps: fps }) : undefined;

  const samples: Gate10ShotSample[] = [];
  for (const s of doc.shots) {
    const hf = pickShotHeroFrame(s), p = await renderFn(doc, hf, { ...rOpts, capturePasses: true }), sp = STYLE_CARTRIDGE_BY_ID[p.cartridgeId];
    const g = auditVisualReadabilityGate10({ width: p.width, height: p.height, rgba: p.finalRgba, subjectMask: p.partIds.some((v) => v > 0) ? p.partIds : undefined, normalRgba: p.normalRgba, bgHex: s.source.backend === 'proof_plate' ? '#F7F3EA' : (sp ? `#${sp.bgHex}` : '#141311'), vibeProfile: vibeProfileFor(p.cartridgeId) });
    samples.push({ shotId: s.id, frame: hf, status: g.status, subjectMaskedNegativeSpacePct: g.subjectMaskedNegativeSpacePct, fgBgSeparation: g.foregroundBackgroundSeparation.score, failures: g.failures });
  }
  const readOk = samples.every((s) => s.status === 'pass'), keyFrames = uniqSort([0, ...doc.shots.map(pickShotHeroFrame), Math.max(0, N - 1)]);

  let exactCpuProof: { requested: boolean; verified: boolean; checkedFrames: readonly number[]; mismatchedFrames: readonly number[] } | undefined;
  if (opts.exactCpuProof) {
    const bad: number[] = [];
    for (const f of keyFrames) if (sha256Hex((await renderFn(doc, f, { ...rOpts, cacheDir: undefined })).finalRgba) !== hashes[f]) bad.push(f);
    exactCpuProof = { requested: true, verified: bad.length === 0, checkedFrames: keyFrames, mismatchedFrames: bad };
    if (!exactCpuProof.verified) throw new Error(`exactCpuProof failed: diverged on frame(s) ${bad.join(', ')}`);
  }

  const pBase = { doc, take: opts.take, audioEnvelopes: audio.envelopes, renderFrame: renderFn };
  const contact = opts.renderContactSheet ? await renderSequenceContactSheet({ ...pBase, outPath: join(outDir, 'contact_sheet.png') }) : undefined;
  const burst = opts.renderMicroburst ? await renderSequenceMicroburst({ ...pBase, frame: opts.microburstFrame, outPath: join(outDir, 'microburst_12f.png') }) : undefined;
  const explodedProofPack = opts.renderExplodedProofPack ? await renderSequenceExplodedProofPack({ ...pBase, outDir: join(outDir, 'proof_pack') }) : undefined;

  const shotMerkleHashes: Record<string, string> = {}, evalH: Record<string, string> = {}, blendH: Record<string, string> = {}, vaultH: Record<string, string> = {};
  const carts = new Set<string>(), backs = new Set<string>();
  doc.shots.forEach((s, i) => {
    shotMerkleHashes[s.id] = hashCinemaSequenceShot(doc, i, { width, height, take: opts.take, audioEnvelopes: audio.envelopes });
    carts.add(resolveSequenceCartridgeCode(s.cartridgeId)?.id ?? s.cartridgeId); backs.add(s.source.backend);
    if (s.source.backend === 'eval_script') evalH[s.id] = sha256Hex(utf8(s.source.code));
    if (s.source.backend === 'blender_aov') blendH[s.id] = sha256Hex(utf8(s.source.pythonRecipe ?? s.source.blendPath ?? canonicalJson(s.source)));
  });
  for (const id of new Set([...doc.soundBrief.heroSounds.map((h) => h.vaultAssetId), ...(doc.audioStems ?? []).flatMap((s) => (s.vaultAssetId ? [s.vaultAssetId] : []))])) {
    const e = VAULT_CATALOG.find((a) => a.id === id), abs = e ? join(repoRoot, e.path) : '';
    vaultH[id] = abs && existsSync(abs) ? sha256Hex(new Uint8Array(readFileSync(abs))) : sha256Hex(utf8(e ? canonicalJson(e) : id));
  }

  const byteMap: Record<string, Uint8Array> = {}, rAssets: { path: string; bytes: number; sha256: string; dimensions?: [number, number]; format: 'mp4' | 'wav' | 'png' }[] = [];
  const addA = (full: string, format: 'mp4' | 'wav' | 'png', dimensions?: [number, number]) => { const b = new Uint8Array(readFileSync(full)), rel = basename(full); byteMap[rel] = b; rAssets.push({ path: rel, bytes: b.byteLength, sha256: sha256Hex(b), dimensions, format }); };
  addA(masterMp4Path, 'mp4', [width, height]); if (vEnc && vert) addA(vEnc.outPath, 'mp4', [vert.width, vert.height]);
  addA(audio.wavPath, 'wav'); if (audio.sightPlatePath && existsSync(audio.sightPlatePath)) addA(audio.sightPlatePath, 'png', [1600, 1120]);
  if (contact?.outPath) addA(contact.outPath, 'png', [contact.width, contact.height]);
  if (burst?.outPath) addA(burst.outPath, 'png', [burst.width, burst.height]);

  const receipt = createProvenanceReceipt({ bundleId: `sakugra-seq-${slug}`, seed: doc.seed, styleCartridges: [...carts], kernels: ['studio-app/cinemaSequenceExport', `cinema-gpu/${mEnc.encoder}`, ...[...backs].map((b) => `cinema-seq/backend:${b}`)], assets: rAssets, computeMode: 'cpu_exact', renderBackend: 'cinema-sequence-v4.1' });
  const receiptVerified = verifyProvenanceReceipt(receipt, byteMap).length === 0, provenancePath = join(outDir, 'provenance.receipt.json');
  writeJson(provenancePath, receipt);
  const baseC2pa = buildC2paManifest({ assetPath: masterMp4Path, assetSha256: mEnc.sha256, mimeType: 'video/mp4', title: doc.title, receipt, sceneSha256: docSha256, exactCpuProofVerified: exactCpuProof?.verified === true });
  const c2pa: Record<string, unknown> = { ...baseC2pa, assertions: [...(baseC2pa.assertions as Record<string, unknown>[]), { label: 'org.sakugra.cinema_sequence', data: { schema_version: doc.schema_version, sequence_id: doc.id, sequence_doc_sha256: docSha256, backends: [...backs], shot_merkle_hashes: shotMerkleHashes, eval_script_sha256s: evalH, blender_recipe_sha256s: blendH, vault_audio_stem_sha256s: vaultH, wav_sha256: audio.wavSha256, pcm_sha256: audio.pcmSha256, ai_generated_pixels: 0, ai_generated_samples: 0, trainedAlgorithmicMedia: false } }] };
  const c2paPath = join(outDir, 'c2pa.manifest.json'); writeJson(c2paPath, c2pa);

  const audioGate: AudioGateSummary = { integratedLufs: audio.integratedLufs, truePeakDbTp: audio.truePeakDbTp, lraLu: audio.lraLu, gate9Pass: audio.gate9Pass, gate9Failures: audio.gate9Failures, pullSheetOk: audio.pullSheetOk, stagingPct: audio.stagingPct, sightPlatePath: audio.sightPlatePath };
  const ok = validation.ok && receiptVerified && temporal.pass && (!temporalVertical || temporalVertical.pass) && readOk && audio.gate9Pass && audio.pullSheetOk && audio.truePeakDbTp <= -0.95 && (!exactCpuProof || exactCpuProof.verified);
  return {
    ok, outDir, docSha256, masterMp4Path, masterMp4Sha256: mEnc.sha256, masterMp4Bytes: mEnc.bytes, width, height, fps, frames: N, encoderUsed: mEnc.encoder,
    verticalMp4Path: vEnc?.outPath, verticalMp4Sha256: vEnc?.sha256, verticalMp4Bytes: vEnc?.bytes, verticalWidth: vEnc && vert ? vert.width : undefined, verticalHeight: vEnc && vert ? vert.height : undefined,
    wavPath: audio.wavPath, wavSha256: audio.wavSha256, sightPlatePath: audio.sightPlatePath,
    contactSheetPath: contact?.outPath, contactSheetSha256: contact?.sha256, microburstPath: burst?.outPath, microburstSha256: burst?.sha256,
    explodedProofPack, provenancePath, c2paPath, receipt, receiptVerified, c2pa,
    gates: { validation, temporal, temporalVertical, readability: { ok: readOk, samples }, audio: audioGate, exactCpuProof },
    shotMerkleHashes, frameHashesSample: keyFrames.map((f) => ({ frame: f, sha256: hashes[f] })), ai_generated_pixels: 0, ai_generated_samples: 0, timeline: buildCinemaTimelineSummary(doc), elapsedMs: Math.round(performance.now() - t0),
  };
}
