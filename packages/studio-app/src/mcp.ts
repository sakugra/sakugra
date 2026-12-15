/**
 * Sakugra Atelier Frontier-Model Control Plane & MCP Server (`mcp.ts`).
 *
 * Exposes the `cf_*` multimodal tools (specs in `mcpToolsSpec.ts`) over both:
 *  - Standard MCP JSON-RPC 2.0 `stdio` (`node packages/studio-app/src/cli.ts mcp`)
 *  - Direct CLI / programmatic invocation (`node packages/studio-app/src/cli.ts agent <tool> '<json>'` / `callSakugraTool`)
 *
 * Automatically discovers `.tools/run/studio-session.json` when `cli.ts serve` is active and
 * pushes live state updates (`stage_apply`, `studio_command`) over the hardened `/api/ws` loopback socket.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  ACOUSTIC_SPACES,
  CINEMA_CAMERA_MODES,
  CINEMA_MATERIAL_KINDS,
  CINEMA_NODE_KINDS,
  CinemaSceneDoc,
  FOLEY_CUE_KINDS,
  SCHEMA_VERSION,
  StageSceneDoc,
  encodePng,
  sha256Hex,
  validate,
  type AudioAnalysisSpec,
} from '@sakugra/contracts';
import { createWallStreetLightspeedCinemaDoc } from '@sakugra/cinema-gpu';
import { renderCinemaSceneVulkan, renderCinemaShotPreviewVulkan, type CinemaVideoEncoder } from '@sakugra/cinema-gpu/node';
import { decodeAudioFileBundle } from '@sakugra/mocap-bridge/node-ingest';
import { renderAndMasterCinemaAudio } from '@sakugra/sfx-foley';
import {
  KIND,
  LOOKS,
  TRANSPARENT,
  decideStrokeModes,
  explainTexel,
  renderPassQuad,
  renderRuleredPlate,
  renderStoryboardStrip,
} from '@sakugra/pixel-renderer';
import {
  CAST_IDS,
  GAMEPLAY_STATES,
  PART,
  WEAPON_IDS,
  craftReadabilityTelemetry,
  critiqueSheet,
} from '@sakugra/rig-core';
import { portraitOf } from './adapters/portrait.ts';
import {
  SHOT_FRAMINGS,
  createMultimodalReviewCut,
  cutOnEveryTransient,
  exploreCandidateGrid,
  pulseFxOnEnvelope,
  renderMotionAudioPlate,
  shatterAtPeak,
  solveShotCamera,
  type ExploreCandidateInput,
  type SemanticClipDoc,
  type ShotSpec,
} from './director/index.ts';
import { curateStageApply } from './director/restraintGuard.ts';
import { listRecipes } from './recipePacks.ts';
import { renderStageMp4ToFile } from './server/ffmpegRender.ts';
import { confine, resolveRepoAudioPath } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT, REPO_ROOT, runGateCli } from './server/proc.ts';
import { FX_DEFINITIONS, StageFrameRenderer, type FxParamKey } from './stage/fxCompositor.ts';
import { compileMemoryStage } from './stage/memoryExport.ts';
import { verifyStageScene } from './stage/stageGate.ts';
import { createStarterStageBundle } from './stage/starterScene.ts';
import {
  SAKUGRA_MCP_TOOLS,
  DEFAULT_SESSION_FILE,
  buildBakedSingleOrClip,
  extractCellRgba,
  handleMcpJsonRpcWith,
  makeError,
  makeResult,
  pushStudioWsMessage,
  readLiveSession,
  saveDiagnosticPngIfRequested,
  startMcpStdioServerWith,
  type JsonRpcRequest,
  type McpToolResult,
  type ToolCallContext,
} from './mcpToolsSpec.ts';
export { SAKUGRA_MCP_TOOLS, DEFAULT_SESSION_FILE, pushStudioWsMessage };
export type { SakugraToolDef, McpContentBlock, McpToolResult } from './mcpToolsSpec.ts';

function resolveStageAudioBundle(
  doc: StageSceneDoc,
  fallback?: { audio: AudioAnalysisSpec; wavBytes: Uint8Array },
): { audio: AudioAnalysisSpec; wavBytes: Uint8Array } {
  if (doc.audioFile) {
    const safeAudioPath = resolveRepoAudioPath(REPO_ROOT, doc.audioFile);
    const decoded = decodeAudioFileBundle(safeAudioPath, { durationSec: doc.duration, fps: doc.fps ?? 60 });
    return { audio: decoded.audio, wavBytes: decoded.wavBytes };
  }
  if (fallback && Math.abs(fallback.audio.duration - doc.duration) < 0.05) {
    return fallback;
  }
  const bundle = createStarterStageBundle({ durationSec: doc.duration, bpm: doc.bpm });
  return { audio: bundle.audio, wavBytes: bundle.wavBytes };
}

/** Live build stamp: `git_rev` (git, else `SAKUGRA_GIT_REV`, else `unknown`) and the shipped vault index count + SHA-256. */
export function liveStudioStamp(repoRoot = REPO_ROOT): { git_rev: string; vault_count: number; vault_sha256: string | null } {
  let git_rev = process.env.SAKUGRA_GIT_REV || 'unknown';
  try {
    const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', timeout: 3000, windowsHide: true });
    if (r.status === 0 && /^[0-9a-f]{40}$/.test(r.stdout.trim())) git_rev = r.stdout.trim();
  } catch {
    // no git on PATH (packaged desktop build): keep the fallback
  }
  try {
    const bytes = readFileSync(join(repoRoot, 'vault/index.json'));
    const assets = (JSON.parse(bytes.toString('utf8')) as { assets?: unknown[] }).assets;
    return { git_rev, vault_count: Array.isArray(assets) ? assets.length : 0, vault_sha256: sha256Hex(new Uint8Array(bytes)) };
  } catch {
    return { git_rev, vault_count: 0, vault_sha256: null };
  }
}

export async function callSakugraTool(
  name: string,
  rawArgs: Record<string, unknown> = {},
  opts: { exportRoot?: string; sessionFile?: string } = {},
): Promise<McpToolResult> {
  const exportRoot = resolve(opts.exportRoot ?? DEFAULT_EXPORT_ROOT);
  const sessionFile = opts.sessionFile ?? DEFAULT_SESSION_FILE;

  try {
    switch (name) {
      case 'cf_describe_studio': {
        const session = readLiveSession(sessionFile);
        return makeResult({
          ok: true,
          schema_version: SCHEMA_VERSION,
          ...liveStudioStamp(),
          casts: ['capsule_man', ...CAST_IDS],
          gameplay_states: [...GAMEPLAY_STATES],
          weapons: [...WEAPON_IDS],
          looks: Object.keys(LOOKS),
          fx_channels: FX_DEFINITIONS.map((f) => f.key),
          shot_framings: [...SHOT_FRAMINGS],
          cinema_camera_modes: [...CINEMA_CAMERA_MODES],
          cinema_node_kinds: [...CINEMA_NODE_KINDS],
          cinema_material_kinds: [...CINEMA_MATERIAL_KINDS],
          foley_cues: [...FOLEY_CUE_KINDS],
          acoustic_spaces: [...ACOUSTIC_SPACES],
          recipes: listRecipes().map((r) => ({ id: r.id, title: r.title })),
          live_session: session ? { connected: true, url: session.url, port: session.port } : { connected: false },
        });
      }

      case 'cf_bake_sprite': {
        const b = buildBakedSingleOrClip({
          cast: rawArgs.cast as string | undefined,
          state: rawArgs.state as string | undefined,
          weapon: rawArgs.weapon as string | null | undefined,
          look: rawArgs.look as string | undefined,
          semanticClip: rawArgs.semanticClip as SemanticClipDoc | undefined,
        });
        const diffusePng = encodePng(b.sheet.width, b.sheet.height, b.sheet.diffuseRgba);
        const crit = critiqueSheet({
          cell: b.cell,
          columns: b.scenes.length,
          rows: 8,
          diffuse: { width: b.sheet.width, height: b.sheet.height, rgba: b.sheet.diffuseRgba },
          emission: b.sheet.hasEmission ? { width: b.sheet.width, height: b.sheet.height, rgba: b.sheet.emissionRgba } : null,
          lit: Boolean(b.weapons),
          loop: b.clip.periodic,
        });
        const readability = craftReadabilityTelemetry({
          preset: b.preset,
          cells: b.sheet.cells,
          weaponPartIds: b.weapons ? [PART.weapon, PART.weapon_b] : undefined,
        });
        return makeResult({
          ok: true,
          cast: b.cast,
          state: b.state,
          weapon: b.weaponId,
          look: b.lookId,
          cell: b.cell,
          columns: b.scenes.length,
          diffuse_sha256: sha256Hex(diffusePng),
          critique: {
            errors: crit.errors,
            warnings: crit.warnings,
            findings: crit.findings,
            summary: crit.summary,
          },
          readability,
        });
      }

      case 'cf_render_portrait': {
        const p = portraitOf({
          look: (rawArgs.look as string | undefined) ?? 'portrait_chiaroscuro',
          preset: ((rawArgs.characterPreset as string | undefined) ?? 'hero_vagabond') as import('@sakugra/pixel-renderer').PortraitHeadPreset,
          yaw_deg: Number(rawArgs.yawDeg ?? 0),
          pitch_deg: Number(rawArgs.pitchDeg ?? 0),
          mocap_blend: rawArgs.mocapBlend !== undefined ? Number(rawArgs.mocapBlend) : 1,
          cheek_hollow: rawArgs.cheekHollow !== undefined ? Number(rawArgs.cheekHollow) : undefined,
          brow_veil: rawArgs.browVeil !== undefined ? Number(rawArgs.browVeil) : undefined,
          jaw_stubble: rawArgs.jawStubble !== undefined ? Number(rawArgs.jawStubble) : undefined,
          with_dialogue_pack: true,
        });
        const view = (rawArgs.view as 'bust' | 'portrait' | 'strip' | undefined) ?? 'bust';
        const portraitPng = encodePng(p.portrait.cell.w, p.portrait.cell.h, p.rgba);
        const bustPng = p.bust ? encodePng(p.bust.w, p.bust.h, p.bust.rgba) : portraitPng;
        const stripPng = p.talk_strip ? encodePng(p.talk_strip.w, p.talk_strip.h, p.talk_strip.rgba) : portraitPng;
        const chosen = view === 'portrait' ? portraitPng : view === 'strip' ? stripPng : bustPng;
        const savedPath = saveDiagnosticPngIfRequested(exportRoot, rawArgs.outRelPath, chosen);
        return makeResult(
          {
            ok: true,
            characterPreset: (rawArgs.characterPreset as string | undefined) ?? 'hero_vagabond',
            look: p.look,
            view,
            portrait_sha256: sha256Hex(portraitPng),
            bust_sha256: sha256Hex(bustPng),
            strip_sha256: sha256Hex(stripPng),
            chiaroscuro_score: p.chiaroscuro_score,
            saved_path: savedPath,
          },
          chosen,
        );
      }

      case 'cf_inspect_texel': {
        const row = Number(rawArgs.row ?? 0);
        const key = Number(rawArgs.key ?? 0);
        const x = Number(rawArgs.x);
        const y = Number(rawArgs.y);
        const b = buildBakedSingleOrClip({
          cast: rawArgs.cast as string | undefined,
          state: rawArgs.state as string | undefined,
          weapon: rawArgs.weapon as string | null | undefined,
          look: rawArgs.look as string | undefined,
          key,
        });
        const modes = decideStrokeModes(b.scenes, b.camera, row);
        const explanation = explainTexel(b.scenes[0], b.camera, row, b.lookSpec, b.ramps, modes, x, y);
        return makeResult({ ok: true, cast: b.cast, state: b.state, row, key, x, y, explanation });
      }

      case 'cf_inspect_region': {
        const row = Number(rawArgs.row ?? 0);
        const key = Number(rawArgs.key ?? 0);
        const b = buildBakedSingleOrClip({
          cast: rawArgs.cast as string | undefined,
          state: rawArgs.state as string | undefined,
          weapon: rawArgs.weapon as string | null | undefined,
          look: rawArgs.look as string | undefined,
          key,
        });
        const cell = b.sheet.cells[row][0];
        const x0 = Math.max(0, Math.min(cell.w - 1, Number(rawArgs.x ?? 0)));
        const y0 = Math.max(0, Math.min(cell.h - 1, Number(rawArgs.y ?? 0)));
        const rw = Math.max(1, Math.min(cell.w - x0, Number(rawArgs.width ?? cell.w)));
        const rh = Math.max(1, Math.min(cell.h - y0, Number(rawArgs.height ?? cell.h)));

        let opaque = 0;
        let emissive = 0;
        const partCounts: Record<string, number> = {};
        const matCounts: Record<string, number> = {};
        const kindCounts: Record<string, number> = {};
        const kindNames = ['none', 'mesh', 'stroke', 'ink', 'outline', 'glow_stroke', 'patch'];

        for (let y = y0; y < y0 + rh; y++) {
          for (let x = x0; x < x0 + rw; x++) {
            const k = y * cell.w + x;
            if (cell.emission[k] !== TRANSPARENT) emissive++;
            if (cell.index[k] === TRANSPARENT) continue;
            opaque++;
            const pName = String(cell.part[k]);
            partCounts[pName] = (partCounts[pName] ?? 0) + 1;
            const mName = b.ramps.ramps[cell.material[k]]?.name ?? `mat_${cell.material[k]}`;
            matCounts[mName] = (matCounts[mName] ?? 0) + 1;
            const kName = kindNames[cell.kind[k]] ?? String(cell.kind[k]);
            kindCounts[kName] = (kindCounts[kName] ?? 0) + 1;
          }
        }
        void KIND;
        return makeResult({
          ok: true,
          region: [x0, y0, rw, rh],
          cell: [cell.w, cell.h],
          opaque_px: opaque,
          emissive_px: emissive,
          parts: partCounts,
          materials: matCounts,
          kinds: kindCounts,
        });
      }

      case 'cf_diagnostic_plate': {
        const mode = (rawArgs.mode as 'rulered_2up' | 'pass_quad' | undefined) ?? 'rulered_2up';
        const row = Number(rawArgs.row ?? 0);
        const key = Number(rawArgs.key ?? 0);
        const leftBake = buildBakedSingleOrClip({
          cast: rawArgs.cast as string | undefined,
          state: rawArgs.state as string | undefined,
          weapon: rawArgs.weapon as string | null | undefined,
          look: rawArgs.look as string | undefined,
          key,
        });

        let plateImg;
        if (mode === 'pass_quad') {
          plateImg = renderPassQuad({
            cell: leftBake.sheet.cells[row][0],
            palette: leftBake.paletteTuples,
            scale: Number(rawArgs.scale ?? 8),
          });
        } else {
          const rightRow = Number(rawArgs.compareRow ?? (row === 0 ? 2 : 0));
          const rightBake =
            rawArgs.compareCast || rawArgs.compareLook
              ? buildBakedSingleOrClip({
                  cast: (rawArgs.compareCast as string | undefined) ?? leftBake.cast,
                  state: rawArgs.state as string | undefined,
                  weapon: rawArgs.weapon as string | null | undefined,
                  look: (rawArgs.compareLook as string | undefined) ?? leftBake.lookId,
                  key,
                })
              : leftBake;
          const scRaw = Number(rawArgs.scale ?? 12);
          const scale: 12 | 13 | 14 = scRaw === 13 ? 13 : scRaw === 14 ? 14 : 12;
          const showLook = Boolean(rawArgs.compareLook) || leftBake.lookId !== rightBake.lookId;
          const leftSuffix = showLook ? ` [${leftBake.lookId}]` : '';
          const rightSuffix = showLook ? ` [${rightBake.lookId}]` : '';
          plateImg = renderRuleredPlate({
            left: {
              rgba: extractCellRgba(leftBake.sheet.diffuseRgba, leftBake.sheet.width, leftBake.cell[0], leftBake.cell[1], row, 0),
              width: leftBake.cell[0],
              height: leftBake.cell[1],
              label: `${leftBake.cast} R${row}${leftSuffix}`,
              anchors: leftBake.sheet.cells[row][0].anchors,
            },
            right: {
              rgba: extractCellRgba(rightBake.sheet.diffuseRgba, rightBake.sheet.width, rightBake.cell[0], rightBake.cell[1], rightRow, 0),
              width: rightBake.cell[0],
              height: rightBake.cell[1],
              label: `${rightBake.cast} R${rightRow}${rightSuffix}`,
              anchors: rightBake.sheet.cells[rightRow][0].anchors,
            },
            scale,
          });
        }

        const pngBytes = encodePng(plateImg.width, plateImg.height, plateImg.rgba);
        const savedPath = saveDiagnosticPngIfRequested(exportRoot, rawArgs.outRelPath, pngBytes);
        return makeResult(
          {
            ok: true,
            mode,
            width: plateImg.width,
            height: plateImg.height,
            sha256: sha256Hex(pngBytes),
            saved_path: savedPath,
          },
          pngBytes,
        );
      }

      case 'cf_explore_grid': {
        const candidates = (rawArgs.candidates as ExploreCandidateInput[]) ?? [];
        const res = exploreCandidateGrid(candidates, { scale: rawArgs.scale !== undefined ? Number(rawArgs.scale) : 6 });
        const savedPath = saveDiagnosticPngIfRequested(exportRoot, rawArgs.outRelPath, res.png);
        return makeResult(
          {
            ok: true,
            width: res.width,
            height: res.height,
            sha256: sha256Hex(res.png),
            saved_path: savedPath,
            winner_index: res.rankedOrder[0],
            ranked_order: res.rankedOrder,
            candidates: res.candidates,
          },
          res.png,
        );
      }

      case 'cf_stage_apply': {
        const requestedDur = rawArgs.durationSec !== undefined ? Number(rawArgs.durationSec) : (rawArgs.doc as StageSceneDoc | undefined)?.duration ?? 6.4;
        const requestedBpm = rawArgs.bpm !== undefined ? Number(rawArgs.bpm) : (rawArgs.doc as StageSceneDoc | undefined)?.bpm ?? 196;
        const starter = createStarterStageBundle({
          durationSec: requestedDur,
          bpm: requestedBpm,
        });
        let doc: StageSceneDoc = rawArgs.doc ? (structuredClone(rawArgs.doc) as StageSceneDoc) : starter.doc;
        if (rawArgs.durationSec !== undefined) doc.duration = requestedDur;
        if (rawArgs.bpm !== undefined) doc.bpm = requestedBpm;
        if (rawArgs.audioFile !== undefined) doc.audioFile = (rawArgs.audioFile as string | null) || null;
        const audioBundle = resolveStageAudioBundle(doc, { audio: starter.audio, wavBytes: starter.wavBytes });
        if (Array.isArray(rawArgs.shots) && rawArgs.shots.length > 0) {
          doc.cameras = (rawArgs.shots as ShotSpec[]).map((s) => solveShotCamera(s));
        }
        if (rawArgs.cutOnTransients === true) {
          doc = cutOnEveryTransient(doc, audioBundle.audio);
        }
        if (rawArgs.shatterAtPeak === true) {
          doc = shatterAtPeak(doc, audioBundle.audio);
        }
        const requestedPulses = Array.isArray(rawArgs.fxPulses)
          ? (rawArgs.fxPulses as { param: FxParamKey; source: 'none' | 'sub' | 'snare' | 'pad'; base: number; depth: number }[])
          : undefined;
        const curated = curateStageApply(doc, requestedPulses, { allowRawOverride: rawArgs.allowRawOverride === true });
        doc = curated.doc;
        for (const p of curated.fxPulses) {
          doc = pulseFxOnEnvelope(doc, p.param, p.source, p.base, p.depth);
        }
        const errs = validate(StageSceneDoc, doc);
        if (errs.length > 0) throw new Error(`StageSceneDoc invalid: ${errs[0]}`);
        const gate9 = verifyStageScene(doc, audioBundle.audio);

        let liveSync: { pushed: boolean; detail: string } = { pushed: false, detail: 'no active studio-session.json' };
        const session = readLiveSession(sessionFile);
        if (session) {
          const wsRes = await pushStudioWsMessage(session.port, session.token, { type: 'stage_apply', doc });
          liveSync = { pushed: wsRes.ok, detail: wsRes.ok ? `pushed over ws://127.0.0.1:${session.port}/api/ws` : (wsRes.error ?? 'ws failed') };
        }
        return makeResult({
          ok: gate9.pass,
          doc,
          gate9,
          live_sync: liveSync,
          restraint: curated.restraint,
          curated: curated.restraint.curated,
          trimmedParams: curated.restraint.trimmedParams,
          whyWeTrimmedThis: curated.restraint.whyWeTrimmedThis,
        });
      }

      case 'cf_stage_storyboard': {
        const doc: StageSceneDoc = rawArgs.doc ? (rawArgs.doc as StageSceneDoc) : createStarterStageBundle().doc;
        const errs = validate(StageSceneDoc, doc);
        if (errs.length > 0) throw new Error(`StageSceneDoc invalid: ${errs[0]}`);
        const { audio } = resolveStageAudioBundle(doc);
        const width = Math.max(96, Math.min(640, Number(rawArgs.width ?? 192)));
        const height = Math.max(54, Math.min(960, Number(rawArgs.height ?? 108)));
        const renderer = new StageFrameRenderer({ width, height, fps: 60 });

        const keyTimes: { tSec: number; cameraId: string }[] = [];
        for (const c of doc.cameraCuts) {
          keyTimes.push({ tSec: Math.min(doc.duration - 0.02, c.start + 0.04), cameraId: c.cameraId });
        }
        for (const p of doc.props) {
          if (p.triggerTime !== undefined) {
            const cut = doc.cameraCuts.find((c) => p.triggerTime! >= c.start && p.triggerTime! < c.end) ?? doc.cameraCuts[0];
            keyTimes.push({ tSec: Math.min(doc.duration - 0.02, p.triggerTime + 0.08), cameraId: `${cut.cameraId}:SHATTER` });
          }
        }
        keyTimes.sort((a, b) => a.tSec - b.tSec);

        const frames = keyTimes.slice(0, 8).map((kt) => ({
          tSec: kt.tSec,
          cameraId: kt.cameraId,
          width,
          height,
          rgba: renderer.renderFrame(doc, audio, Math.round(kt.tSec * 60)),
        }));
        const strip = renderStoryboardStrip({ frames, durationSec: doc.duration, audio });
        const pngBytes = encodePng(strip.width, strip.height, strip.rgba);
        const savedPath = saveDiagnosticPngIfRequested(exportRoot, rawArgs.outRelPath, pngBytes);
        return makeResult(
          {
            ok: true,
            frames: frames.map((f) => ({ tSec: f.tSec, cameraId: f.cameraId })),
            width: strip.width,
            height: strip.height,
            sha256: sha256Hex(pngBytes),
            saved_path: savedPath,
          },
          pngBytes,
        );
      }

      case 'cf_stage_render_mp4': {
        const doc: StageSceneDoc = rawArgs.doc ? (rawArgs.doc as StageSceneDoc) : createStarterStageBundle().doc;
        const errs = validate(StageSceneDoc, doc);
        if (errs.length > 0) throw new Error(`StageSceneDoc invalid: ${errs[0]}`);
        const { audio, wavBytes } = resolveStageAudioBundle(doc);
        const outPath = confine(exportRoot, `_renders/${doc.slug}.mp4`);
        const res = await renderStageMp4ToFile({
          doc,
          audio,
          wavBytes,
          outPath,
          width: rawArgs.width !== undefined ? Number(rawArgs.width) : 320,
          height: rawArgs.height !== undefined ? Number(rawArgs.height) : 180,
          maxFrames: rawArgs.maxFrames !== undefined ? Number(rawArgs.maxFrames) : undefined,
          videoEncoder: (rawArgs.videoEncoder as CinemaVideoEncoder | undefined) ?? 'auto',
        });
        return makeResult({ ...res, outPath: res.outPath.replace(/\\/g, '/') });
      }

      case 'cf_export_memory_stage': {
        const doc: StageSceneDoc = rawArgs.doc ? (rawArgs.doc as StageSceneDoc) : createStarterStageBundle().doc;
        const { audio } = resolveStageAudioBundle(doc);
        const spec = compileMemoryStage(doc, audio);
        let savedPath: string | null = null;
        if (rawArgs.writeDisk === true) {
          const outPath = confine(exportRoot, `_memories/${doc.slug}.memory.json`);
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, JSON.stringify(spec, null, 2) + '\n');
          savedPath = outPath.replace(/\\/g, '/');
        }
        return makeResult({ ok: true, saved_path: savedPath, spec });
      }

      case 'cf_run_gates': {
        const out: Record<string, unknown> = { ok: true };
        if (rawArgs.stageDoc) {
          const sdoc = rawArgs.stageDoc as StageSceneDoc;
          const { audio } = resolveStageAudioBundle(sdoc);
          const rep = verifyStageScene(sdoc, audio);
          out.gate9 = rep;
          if (!rep.pass) out.ok = false;
        }
        if (Array.isArray(rawArgs.exportDirs) && rawArgs.exportDirs.length > 0) {
          const resolvedDirs = (rawArgs.exportDirs as string[]).map((d) => confine(REPO_ROOT, d));
          const run = await runGateCli(resolvedDirs, { browser: rawArgs.browser === true });
          out.sakugra_gate = run;
          if (run.code !== 0 || run.reports.some((r) => !r.pass)) out.ok = false;
        }
        return makeResult(out);
      }

      case 'cf_cinema_render': {
        const doc: CinemaSceneDoc = rawArgs.doc
          ? (rawArgs.doc as CinemaSceneDoc)
          : createWallStreetLightspeedCinemaDoc({
              durationSec: rawArgs.durationSec !== undefined ? Number(rawArgs.durationSec) : 9.6,
              aspect: ((rawArgs.aspect as '9:16' | '16:9' | undefined) ?? '9:16'),
            });
        const errs = validate(CinemaSceneDoc, doc);
        if (errs.length > 0) throw new Error(`CinemaSceneDoc invalid: ${errs[0]}`);
        const mastered = renderAndMasterCinemaAudio(doc, { repoRoot: REPO_ROOT });
        const outPath = confine(exportRoot, `_renders/${doc.slug}.mp4`);
        const reviewPath = confine(exportRoot, `_reviews/${doc.slug}_review_60fps.mp4`);
        const res = renderCinemaSceneVulkan({
          doc,
          outPath,
          reviewOutPath: reviewPath,
          repoRoot: REPO_ROOT,
          width: rawArgs.width !== undefined ? Number(rawArgs.width) : undefined,
          height: rawArgs.height !== undefined ? Number(rawArgs.height) : undefined,
          maxFrames: rawArgs.maxFrames !== undefined ? Number(rawArgs.maxFrames) : undefined,
          wavBytes: mastered.wavBytes,
          videoEncoder: (rawArgs.videoEncoder as CinemaVideoEncoder | undefined) ?? 'auto',
        });
        return makeResult({
          ok: true,
          outPath: res.outPath.replace(/\\/g, '/'),
          reviewOutPath: res.reviewOutPath ? res.reviewOutPath.replace(/\\/g, '/') : null,
          bytes: res.bytes,
          reviewBytes: res.reviewBytes,
          sha256: res.sha256,
          frames: res.frames,
          fps: res.fps,
          width: res.width,
          height: res.height,
          godotElapsedMs: res.godotElapsedMs,
          encodeElapsedMs: res.encodeElapsedMs,
          effectiveRenderFps: res.effectiveRenderFps,
          videoEncoderUsed: res.videoEncoderUsed,
          videoEncoderFallbackFrom: res.videoEncoderFallbackFrom,
          integratedLufs: mastered.integratedLufs,
          truePeakDbTp: mastered.truePeakDbTp,
          foleyCuesRendered: mastered.cuesRendered,
        });
      }

      case 'cf_cinema_preview_shot': {
        const doc: CinemaSceneDoc = rawArgs.doc ? (rawArgs.doc as CinemaSceneDoc) : createWallStreetLightspeedCinemaDoc();
        const shot = renderCinemaShotPreviewVulkan({
          doc,
          tSec: Number(rawArgs.tSec ?? 3.8),
          repoRoot: REPO_ROOT,
          width: rawArgs.width !== undefined ? Number(rawArgs.width) : undefined,
          height: rawArgs.height !== undefined ? Number(rawArgs.height) : undefined,
        });
        const savedPath = saveDiagnosticPngIfRequested(exportRoot, rawArgs.outRelPath, shot.pngBytes);
        return makeResult(
          {
            ok: true,
            width: shot.width,
            height: shot.height,
            elapsedMs: shot.elapsedMs,
            sha256: sha256Hex(shot.pngBytes),
            saved_path: savedPath,
            camera: shot.camera,
          },
          shot.pngBytes,
        );
      }

      case 'cf_motion_audio_plate': {
        const mp4Path =
          typeof rawArgs.mp4RelPath === 'string' && rawArgs.mp4RelPath.length > 0
            ? resolveRepoAudioPath(REPO_ROOT, rawArgs.mp4RelPath)
            : null;
        const stageDoc = rawArgs.stageDoc ? (rawArgs.stageDoc as StageSceneDoc) : undefined;
        const stageAudio = stageDoc ? resolveStageAudioBundle(stageDoc).audio : null;
        const plate = renderMotionAudioPlate({
          cinemaDoc: rawArgs.cinemaDoc as CinemaSceneDoc | undefined,
          stageDoc,
          stageAudio,
          mp4Path,
          focusSec: rawArgs.focusSec !== undefined ? Number(rawArgs.focusSec) : undefined,
          repoRoot: REPO_ROOT,
        });
        const savedPath = saveDiagnosticPngIfRequested(exportRoot, rawArgs.outRelPath, plate.png);
        return makeResult(
          {
            ok: plate.telemetry.pass,
            width: plate.width,
            height: plate.height,
            sha256: sha256Hex(plate.png),
            saved_path: savedPath,
            telemetry: plate.telemetry,
          },
          plate.png,
        );
      }

      case 'cf_critique_cut': {
        const sourceMp4Path =
          typeof rawArgs.sourceMp4RelPath === 'string' && rawArgs.sourceMp4RelPath.length > 0
            ? resolveRepoAudioPath(REPO_ROOT, rawArgs.sourceMp4RelPath)
            : null;
        const rev = await createMultimodalReviewCut({
          cinemaDoc: rawArgs.cinemaDoc as CinemaSceneDoc | undefined,
          sourceMp4Path,
          exportRoot,
          repoRoot: REPO_ROOT,
          startSec: rawArgs.startSec !== undefined ? Number(rawArgs.startSec) : undefined,
          durationSec: rawArgs.durationSec !== undefined ? Number(rawArgs.durationSec) : undefined,
          maxFrames: rawArgs.maxFrames !== undefined ? Number(rawArgs.maxFrames) : undefined,
          allowRawOverride: rawArgs.allowRawOverride === true,
        });
        return makeResult({
          ...rev,
          curated: rev.intentionCritique.curated,
          trimmedParams: rev.intentionCritique.trimmedParams,
          whyWeTrimmedThis: rev.intentionCritique.whyWeTrimmedThis,
        });
      }

      default:
        return makeError(`unknown tool "${name}"`);
    }
  } catch (e) {
    return makeError((e as Error).message ?? String(e));
  }
}

/** Handles one JSON-RPC 2.0 MCP message object; returns the response object (or `null` for notifications). */
export function handleMcpJsonRpc(
  msg: JsonRpcRequest,
  opts: ToolCallContext = {},
): Promise<Record<string, unknown> | null> {
  return handleMcpJsonRpcWith(callSakugraTool, msg, opts);
}

/** Starts the `stdio` MCP server (supports both newline-delimited JSON-RPC and `Content-Length` framing). */
export function startMcpStdioServer(opts: ToolCallContext = {}): void {
  startMcpStdioServerWith(callSakugraTool, opts);
}
