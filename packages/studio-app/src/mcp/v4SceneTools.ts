/**
 * Sakugra Atelier v4 LLM-Native Creative MCP Tools (`v4SceneTools.ts`):
 *  - `sakugra_catalog`: On-demand discovery & progressive schema disclosure
 *  - `sakugra_scene`: Persistent stateful 3D/2D Scene Graph CRUD, branching takes, persistent SDF/GLB/OBJ assets
 *  - `sakugra_eval`: Sandboxed deterministic creative JS/SDF/SVG/animation runtime
 *  - `sakugra_render`: Fast 1-frame, contact sheet, 12-frame microburst, AOV pass peel, A/B wipe, single-frame FilmDoc
 *  - `sakugra_inspect`: Per-node 2D screen bounding boxes, occlusion %, clipping, 3D AABB collisions, Gate 10, debug overlay
 *  - `sakugra_audio`: Default-surface score composer, beat-sync to scene, SoundFont bridge, Gate 9 sight plate
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  canonicalJson,
  createProvenanceReceipt,
  encodePng,
  resolveStyleCartridge,
  sha256Hex,
  verifyProvenanceReceipt,
} from '@sakugra/contracts';
import {
  renderUnifiedScene,
  type UnifiedCameraSpec,
  type UnifiedLightSpec,
  type UnifiedMeshAssetData,
  type UnifiedSceneDoc,
  type UnifiedSceneNode,
  type UnifiedStyleSpec,
} from '@sakugra/pixel-renderer';
import {
  compileSdfPropRecipe,
  exportImportedMeshToGlb,
  exportImportedMeshToObj,
  parseGlbMesh,
  parseObjMesh,
  type ImportedMesh,
  type SdfPropRecipe,
} from '@sakugra/rig-core';
import { getHumanSession, resolveSessionId, type HumanSession } from '../humanSessionStore.ts';
import { makeError, type McpToolResult, type ToolCallContext } from '../mcpToolsSpec.ts';
import { emitSessionEvent, registerSessionMedia } from './sessionRuntime.ts';
import { handleSakugraCatalog } from './v4Catalog.ts';
import { runSakugraEvalScript } from './v4EvalSandbox.ts';
import { buildC2paManifest } from './v4ExportAndC2pa.ts';
import {
  evalSceneAtFrame,
  handleV4AudioTool,
  handleV4InspectTool,
  handleV4RenderTool,
  okWithImages,
  safeWorkspaceFile,
} from './v4RenderInspectAudio.ts';
import {
  SEQUENCE_AUDIO_ACTIONS,
  SEQUENCE_AUDIO_SCHEMA_PROPS,
  SEQUENCE_RENDER_ACTIONS,
  SEQUENCE_RENDER_SCHEMA_PROPS,
  SEQUENCE_SCENE_ACTIONS,
  SEQUENCE_SCENE_SCHEMA_PROPS,
  handleSequenceAudioAction,
  handleSequenceRenderAction,
  handleSequenceSceneAction,
  isSequenceAudioAction,
  isSequenceRenderAction,
  isSequenceSceneAction,
} from './v4SequenceHandlers.ts';

const sidProp = { type: 'string', maxLength: 64, description: 'Per-thread sessionId matching the open sakugra_viewer tab.' } as const;

export const V4_LLM_MCP_TOOLS = [
  {
    name: 'sakugra_catalog',
    description: 'Discover all 33 Style Cartridges, 7 Sonic Cartridges, 69 Vault assets (plus 80/20 pull sheet), 3D/SVG/VFX primitives, and live TypeScript schemas + working examples on demand.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['cartridges', 'sonic', 'vault', 'primitives', 'schema'] },
        group: { type: 'string', description: 'Optional group filter (A..F) for cartridges.' },
        query: { type: 'string', description: 'Optional keyword search.' },
        topic: { type: 'string', enum: ['scene', 'eval_sdk', 'sdf_prop', 'vfx', 'audio', 'blender'], description: 'Schema topic when action="schema".' },
        specs: { type: 'array', items: { type: 'object' }, description: 'Optional pull sheet specs [{ need, bespoke? }] when action="vault".' },
        includeLegacyAliases: { type: 'boolean' },
        sessionId: sidProp,
      },
      required: ['action'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_scene',
    description: 'Create, patch, inspect, branch (Take A/B/C), and manage persistent 3D/2D Scene Graph nodes, cameras, multi-light rigs, styles, and reusable SDF/OBJ/GLB mesh assets in one shared perspective world.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'get', 'patch', 'add_node', 'update_node', 'remove_node', 'set_camera', 'set_lights', 'set_style', 'fork_take', 'switch_take', 'undo', 'import_asset', 'export_asset', 'list_assets', ...SEQUENCE_SCENE_ACTIONS],
        },
        scene: { type: 'object', description: 'Full or partial UnifiedSceneDoc (call sakugra_catalog { action: "schema", topic: "scene" } for exact schema).' },
        node: { type: 'object', description: 'UnifiedSceneNode for add_node or update_node.' },
        nodeId: { type: 'string', description: 'Target node id for update_node or remove_node.' },
        camera: { type: 'object', description: 'UnifiedCameraSpec for set_camera.' },
        lights: { type: 'array', items: { type: 'object' }, description: 'UnifiedLightSpec[] for set_lights.' },
        style: { type: 'object', description: 'UnifiedStyleSpec for set_style.' },
        takeName: { type: 'string', description: 'Take branch name (e.g. "A", "B", "noir") for fork_take or switch_take.' },
        assetKind: { type: 'string', enum: ['sdf_prop', 'obj', 'glb'], description: 'Asset kind for import_asset.' },
        assetId: { type: 'string', description: 'Reusable asset handle id.' },
        path: { type: 'string', description: 'Workspace file path for import_asset (.obj/.glb) or export_asset output.' },
        objText: { type: 'string', description: 'Inline .obj source for import_asset.' },
        sdfRecipe: { type: 'object', description: 'SdfPropRecipe for assetKind="sdf_prop" (persisted & placeable via mesh_asset node!).' },
        exportFormat: { type: 'string', enum: ['glb', 'obj'], description: 'Geometry format for export_asset.' },
        renderPreview: { type: 'boolean', description: 'Render & stream updated frame immediately (default true on visual edits).' },
        ...SEQUENCE_SCENE_SCHEMA_PROPS,
        sessionId: sidProp,
      },
      required: ['action'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_eval',
    description: 'Run sandboxed deterministic JavaScript creative code (zero I/O, detMath-bound Math, fluent sakugra.scene/sdf/svg/arc/rng SDK, optional buildFrame(t, frame, ctx) 60fps animation). Compiles into the live thread scene and streams frame 0 + spatial telemetry.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', minLength: 1, description: 'Pure deterministic JS code using injected `scene` / `sakugra` SDK or declaring `function buildFrame(t, frame, ctx)`.' },
        seed: { type: 'integer' },
        frame: { type: 'integer', minimum: 0 },
        width: { type: 'integer', minimum: 64, maximum: 1920 },
        height: { type: 'integer', minimum: 64, maximum: 1920 },
        fps: { type: 'integer', minimum: 1, maximum: 60 },
        durationFrames: { type: 'integer', minimum: 1, maximum: 1800 },
        timeoutMs: { type: 'integer', minimum: 200, maximum: 4000 },
        captureDebugOverlay: { type: 'boolean' },
        sessionId: sidProp,
      },
      required: ['code'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_render',
    description: 'Fast deterministic visual feedback: render a single frame, multi-frame contact sheet, real 12-frame motion microburst strip, 4-pass AOV peel (Base Tone/Normal/Depth/Final), forked Take A/B wipe, or single-frame FilmDoc preview.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['still', 'contact_sheet', 'microburst', 'pass_peel', 'ab_wipe', 'film_frame', ...SEQUENCE_RENDER_ACTIONS] },
        frame: { type: 'integer', minimum: 0 },
        frames: { type: 'array', items: { type: 'integer' }, description: 'Explicit frame indices for contact_sheet.' },
        count: { type: 'integer', minimum: 2, maximum: 12, description: 'Number of frames for contact_sheet (default 6) or microburst (default 12).' },
        takeA: { type: 'string', description: 'Take name A for ab_wipe (default "A").' },
        takeB: { type: 'string', description: 'Take name B for ab_wipe (default "B").' },
        width: { type: 'integer', minimum: 64, maximum: 1920 },
        height: { type: 'integer', minimum: 64, maximum: 1920 },
        filmDoc: { type: 'object', description: 'Optional FilmDoc for action="film_frame".' },
        ...SEQUENCE_RENDER_SCHEMA_PROPS,
        sessionId: sidProp,
      },
      required: ['action'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_inspect',
    description: 'Give the LLM spatial eyes and a ruler: returns per-node 2D screen bounding boxes, visible/occluded %, depth ranges, frustum clipping flags, 3D AABB collision checks, Gate 10 readability, and an optional annotated spatial debug overlay PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        frame: { type: 'integer', minimum: 0 },
        includeOverlayPng: { type: 'boolean', description: 'Render and return annotated bounding-box + rule-of-thirds debug overlay PNG (default true).' },
        width: { type: 'integer', minimum: 64, maximum: 1920 },
        height: { type: 'integer', minimum: 64, maximum: 1920 },
        sessionId: sidProp,
      },
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_audio',
    description: 'First-class deterministic 48 kHz audio studio on the default surface: compose scores (standalone or S-A1..S-F1/S-rave), arrange, render WAV + auto-sync beat markers to sakugra_scene, run Gate 9 Acoustic Sight Plate, check 80/20 pull sheets, or render SoundFont MIDI.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['compose', 'arrange', 'render', 'gate9_plate', 'pull_sheet', 'soundfont_render', ...SEQUENCE_AUDIO_ACTIONS] },
        arc: { type: 'string' },
        mood: { type: 'string', enum: ['classic', 'somber', 'aggressive'] },
        sonicCartridge: { type: 'string' },
        snapToPicture: { type: 'boolean' },
        durationFrames: { type: 'integer', minimum: 120, maximum: 3600 },
        seed: { type: 'integer' },
        scoreRef: { type: 'string' },
        instruction: { type: 'string' },
        wavRelPath: { type: 'string' },
        specs: { type: 'array', items: { type: 'object' } },
        notes: { type: 'array', items: { type: 'object' }, description: 'MIDI notes [{ midi, startSec, durationSec, velocity? }] for soundfont_render.' },
        bpm: { type: 'number', minimum: 40, maximum: 240 },
        program: { type: 'integer', minimum: 0, maximum: 127 },
        outPath: { type: 'string' },
        ...SEQUENCE_AUDIO_SCHEMA_PROPS,
        sessionId: sidProp,
      },
      required: ['action'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
] as const;

function defaultScene(id: string): UnifiedSceneDoc {
  return {
    schema: 'sakugra.scene/4.0',
    id,
    title: 'Sakugra Scene',
    width: 720,
    height: 540,
    fps: 30,
    durationFrames: 90,
    seed: 1337,
    mode: 'sandbox',
    backgroundHex: '#141311',
    skyHorizonHex: '#232732',
    camera: { pos: [0, 1.4, 4.2], target: [0, 0.7, 0], fovDeg: 42 },
    lights: [
      { kind: 'directional', dir: [-0.45, 0.7, 0.6], colorHex: '#FFF5E4', intensity: 1.05 },
      { kind: 'rim', dir: [0.55, 0.35, -0.75], colorHex: '#8EC5FF', intensity: 0.5 },
      { kind: 'ambient', colorHex: '#C6CEDB', intensity: 0.25 },
    ],
    style: { cartridgeId: 'dore_engraving', detail: 60, grit: 20 },
    nodes: [],
  };
}

function normalizeSceneInput(raw: Record<string, unknown>, fallbackId: string): UnifiedSceneDoc {
  const base = defaultScene(typeof raw.id === 'string' && raw.id ? raw.id : fallbackId);
  const styleRaw = (raw.style && typeof raw.style === 'object' ? raw.style : {}) as Record<string, unknown>;
  const cartId = typeof styleRaw.cartridgeId === 'string'
    ? (resolveStyleCartridge(styleRaw.cartridgeId)?.id ?? styleRaw.cartridgeId)
    : base.style.cartridgeId;
  return {
    ...base,
    ...(raw as Partial<UnifiedSceneDoc>),
    schema: 'sakugra.scene/4.0',
    id: typeof raw.id === 'string' && raw.id ? raw.id : base.id,
    width: typeof raw.width === 'number' ? Math.max(64, Math.min(1920, Math.round(raw.width))) : base.width,
    height: typeof raw.height === 'number' ? Math.max(64, Math.min(1920, Math.round(raw.height))) : base.height,
    fps: typeof raw.fps === 'number' ? Math.max(1, Math.min(60, Math.round(raw.fps))) : base.fps,
    durationFrames: typeof raw.durationFrames === 'number' ? Math.max(1, Math.min(1800, Math.round(raw.durationFrames))) : base.durationFrames,
    seed: typeof raw.seed === 'number' ? Math.round(raw.seed) : base.seed,
    camera: (raw.camera && typeof raw.camera === 'object' ? { ...base.camera, ...(raw.camera as Partial<UnifiedCameraSpec>) } : base.camera),
    lights: Array.isArray(raw.lights) ? (raw.lights as UnifiedLightSpec[]) : base.lights,
    style: { ...base.style, ...(styleRaw as Partial<UnifiedStyleSpec>), cartridgeId: cartId },
    nodes: Array.isArray(raw.nodes) ? (raw.nodes as UnifiedSceneNode[]) : base.nodes,
  };
}

function pushHistory(session: HumanSession): void {
  if (!session.unifiedScene) return;
  session.sceneHistory ??= [];
  session.sceneHistory.push(session.unifiedScene);
  if (session.sceneHistory.length > 20) session.sceneHistory.shift();
}

function meshToAsset(assetId: string, mesh: ImportedMesh): UnifiedMeshAssetData {
  return {
    id: assetId,
    name: mesh.name,
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    vertexColors: mesh.vertexColors,
    baseToneTexture: mesh.baseToneTexture,
    indices: mesh.indices,
    partIds: mesh.partIds,
  };
}

function renderAndPublishScene(session: HumanSession, frame = 0, passName = 'scene_preview', captureDebug = false) {
  const { scene, assets } = evalSceneAtFrame(session, frame);
  const rendered = renderUnifiedScene(scene, { frame, assets, capturePasses: false, captureDebugOverlay: captureDebug });
  session.lastInspection = rendered.inspection;
  const png = encodePng(rendered.width, rendered.height, rendered.finalRgba);
  const pngSha = sha256Hex(png);
  const media = registerSessionMedia(session.id, {
    tool: 'sakugra_scene',
    mimeType: 'image/png',
    bytes: png,
    passName,
    label: `${scene.title ?? scene.id} F${frame}`,
  });
  emitSessionEvent(session.id, {
    type: 'tool_progress',
    tool: 'sakugra_scene',
    phase: 'frame_ready',
    progressPct: 95,
    message: `Rendered ${scene.id} F${frame} (${rendered.width}x${rendered.height}, ${rendered.cartridgeId})`,
    mediaId: media.mediaId,
    mediaKind: 'image/png',
    passName,
  });
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-scene-${scene.id}`,
    seed: scene.seed,
    styleCartridges: [rendered.cartridgeId],
    kernels: [
      'pixel-renderer/unifiedSceneRenderer',
      ...(session.evalScript ? [`studio-app/v4EvalSandbox:${session.evalScript.sha256.slice(0, 12)}`] : []),
    ],
    assets: [{ path: `scene/${scene.id}_f${frame}.png`, bytes: png.byteLength, sha256: pngSha, dimensions: [rendered.width, rendered.height], format: 'png' }],
  });
  const verified = verifyProvenanceReceipt(receipt, { [`scene/${scene.id}_f${frame}.png`]: png }).length === 0;
  const c2pa = buildC2paManifest({
    assetPath: `scene/${scene.id}_f${frame}.png`,
    assetSha256: pngSha,
    mimeType: 'image/png',
    title: scene.title ?? scene.id,
    receipt,
    sceneSha256: sha256Hex(new TextEncoder().encode(canonicalJson(scene))),
    scriptSha256: session.evalScript?.sha256,
  });
  return { rendered, png, pngSha, media, receipt, c2pa, verified };
}

export async function handleV4LlmTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolCallContext,
): Promise<McpToolResult> {
  if (name === 'sakugra_catalog') return handleSakugraCatalog(args);

  const sessionId = resolveSessionId(args.sessionId, false);
  const session = getHumanSession(sessionId);

  if (name === 'sakugra_scene') {
    const action = String(args.action ?? 'get');
    if (isSequenceSceneAction(action)) return await handleSequenceSceneAction(session, action, args);
    session.sceneAssets ??= new Map();
    session.sceneTakes ??= {};

    if (action === 'list_assets') {
      const list = [...session.sceneAssets.values()].map((a) => ({
        assetId: a.id, name: a.name, vertices: a.positions.length / 3, triangles: a.indices.length / 3,
        hasUvs: Boolean(a.uvs), hasVertexColors: Boolean(a.vertexColors), hasBaseToneTexture: Boolean(a.baseToneTexture),
      }));
      return okWithImages(`Session ${sessionId} holds ${list.length} persistent mesh asset(s).`, { kind: 'scene_assets', ok: true, sessionId, assets: list });
    }

    if (action === 'import_asset') {
      const kind = String(args.assetKind ?? 'sdf_prop');
      const assetId = typeof args.assetId === 'string' && args.assetId.trim() ? args.assetId.trim() : `asset_${session.sceneAssets.size + 1}`;
      let mesh: ImportedMesh;
      if (kind === 'sdf_prop') {
        if (!args.sdfRecipe || typeof args.sdfRecipe !== 'object') return makeError('import_asset(sdf_prop) requires sdfRecipe object');
        const compiled = compileSdfPropRecipe(args.sdfRecipe as SdfPropRecipe);
        const [mn, mx] = compiled.bounds;
        mesh = {
          positions: Float32Array.from(compiled.positions),
          normals: Float32Array.from(compiled.normals),
          indices: Uint32Array.from(compiled.indices),
          partIds: Uint8Array.from(compiled.triMaterialIds),
          tones: new Float32Array(compiled.indices.length / 3).fill(0.85),
          vertexCount: compiled.positions.length / 3,
          triangleCount: compiled.indices.length / 3,
          bounds: {
            min: mn,
            max: mx,
            center: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2],
            span: Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]),
          },
          format: 'procedural',
          name: compiled.id,
        };
      } else if (kind === 'obj') {
        const src = typeof args.objText === 'string'
          ? args.objText
          : typeof args.path === 'string'
            ? (() => {
                const safe = safeWorkspaceFile(args.path, ctx);
                if (!safe || !existsSync(safe)) throw new Error(`OBJ file not found or outside workspace: ${args.path}`);
                return readFileSync(safe, 'utf8');
              })()
            : null;
        if (!src) return makeError('import_asset(obj) requires path or objText');
        mesh = parseObjMesh(src, { name: assetId });
      } else if (kind === 'glb') {
        if (typeof args.path !== 'string') return makeError('import_asset(glb) requires path');
        const safe = safeWorkspaceFile(args.path, ctx);
        if (!safe || !existsSync(safe)) return makeError(`GLB file not found or outside workspace: ${args.path}`);
        mesh = parseGlbMesh(new Uint8Array(readFileSync(safe)), { name: assetId });
      } else {
        return makeError(`Unsupported assetKind "${kind}"`);
      }
      const asset = meshToAsset(assetId, mesh);
      session.sceneAssets.set(assetId, asset);
      return okWithImages(
        `Persisted ${kind} asset "${assetId}" (${mesh.vertexCount} verts, ${mesh.triangleCount} tris, UVs=${Boolean(mesh.uvs)}, texture=${Boolean(mesh.baseToneTexture)}). Place it via sakugra_scene add_node { kind: "mesh_asset", assetId: "${assetId}" }.`,
        {
          kind: 'scene_import_asset', ok: true, sessionId, assetId, assetKind: kind,
          vertexCount: mesh.vertexCount, triangleCount: mesh.triangleCount,
          hasUvs: Boolean(mesh.uvs), hasVertexColors: Boolean(mesh.vertexColors), hasBaseToneTexture: Boolean(mesh.baseToneTexture),
          bounds: mesh.bounds, ai_generated_pixels: 0,
        },
      );
    }

    if (action === 'export_asset') {
      const assetId = String(args.assetId ?? '');
      const asset = session.sceneAssets.get(assetId);
      if (!asset) return makeError(`Unknown session assetId "${assetId}". Call sakugra_scene { action: "list_assets" }.`);
      const fmt = args.exportFormat === 'obj' ? 'obj' : 'glb';
      const outDir = resolve(ctx.exportRoot ?? join(process.cwd(), 'out', 'assets'));
      mkdirSync(outDir, { recursive: true });
      const outPath = typeof args.path === 'string'
        ? safeWorkspaceFile(args.path, ctx)
        : join(outDir, `${assetId.replace(/[^a-z0-9_-]+/gi, '_')}.${fmt}`);
      if (!outPath) return makeError('export_asset path must stay inside workspace');
      const fakeBounds = (() => {
        const mn: [number, number, number] = [Infinity, Infinity, Infinity], mx: [number, number, number] = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < asset.positions.length; i += 3) {
          for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], asset.positions[i + k]); mx[k] = Math.max(mx[k], asset.positions[i + k]); }
        }
        return { min: mn, max: mx, center: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2] as const, span: Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) };
      })();
      const meshObj: ImportedMesh = {
        positions: asset.positions, normals: asset.normals, uvs: asset.uvs, vertexColors: asset.vertexColors,
        baseToneTexture: asset.baseToneTexture, indices: asset.indices, partIds: asset.partIds,
        tones: new Float32Array(asset.indices.length / 3).fill(0.85),
        vertexCount: asset.positions.length / 3, triangleCount: asset.indices.length / 3, bounds: fakeBounds, format: 'procedural', name: asset.name,
      };
      const bytes = fmt === 'glb' ? exportImportedMeshToGlb(meshObj) : new TextEncoder().encode(exportImportedMeshToObj(meshObj));
      writeFileSync(outPath, bytes);
      const sha = sha256Hex(bytes);
      return okWithImages(`Exported "${assetId}" as deterministic .${fmt} (${bytes.byteLength} B, sha256 ${sha.slice(0, 12)}) -> ${outPath}.`, {
        kind: 'scene_export_asset', ok: true, sessionId, assetId, format: fmt, path: outPath, bytes: bytes.byteLength, sha256: sha, ai_generated_pixels: 0,
      });
    }

    if (action === 'get') {
      const sc = session.unifiedScene ?? defaultScene(`scene_${sessionId}`);
      return okWithImages(`Active scene "${sc.id}" (${sc.nodes.length} nodes, ${sc.style.cartridgeId}, ${sc.width}x${sc.height}).`, {
        kind: 'scene_get', ok: true, sessionId, scene: sc, takes: Object.keys(session.sceneTakes),
        assets: [...session.sceneAssets.keys()], hasEvalScript: Boolean(session.evalScript),
      });
    }

    if (action === 'create') {
      pushHistory(session);
      const raw = (args.scene && typeof args.scene === 'object' ? args.scene : {}) as Record<string, unknown>;
      session.unifiedScene = normalizeSceneInput(raw, `scene_${sessionId}`);
      session.evalScript = undefined;
      session.sceneTakes.A = session.unifiedScene;
      session.idea = session.unifiedScene.title ?? session.unifiedScene.id;
      session.store.update({ cartridgeId: session.unifiedScene.style.cartridgeId ?? 'dore_engraving' });
    } else {
      if (!session.unifiedScene) session.unifiedScene = defaultScene(`scene_${sessionId}`);
      if (action === 'undo') {
        const prev = session.sceneHistory?.pop();
        if (!prev) return makeError('Nothing to undo in sceneHistory.');
        session.unifiedScene = prev;
      } else if (action === 'fork_take') {
        const takeName = typeof args.takeName === 'string' && args.takeName.trim() ? args.takeName.trim() : 'B';
        const base = session.unifiedScene;
        const patchObj = (args.scene && typeof args.scene === 'object' ? args.scene : {}) as Record<string, unknown>;
        const forked = normalizeSceneInput({
          ...base,
          ...patchObj,
          camera: args.camera && typeof args.camera === 'object' ? { ...base.camera, ...(args.camera as Partial<UnifiedCameraSpec>) } : (patchObj.camera ?? base.camera),
          style: args.style && typeof args.style === 'object' ? { ...base.style, ...(args.style as Partial<UnifiedStyleSpec>) } : (patchObj.style ?? base.style),
          lights: Array.isArray(args.lights) ? args.lights : (patchObj.lights ?? base.lights),
        }, base.id);
        session.sceneTakes.A ??= base;
        session.sceneTakes[takeName] = forked;
        session.unifiedScene = forked;
      } else if (action === 'switch_take') {
        const takeName = String(args.takeName ?? 'A');
        const target = session.sceneTakes[takeName];
        if (!target) return makeError(`Unknown take "${takeName}". Available: ${Object.keys(session.sceneTakes).join(', ') || 'none'}`);
        pushHistory(session);
        session.unifiedScene = target;
      } else {
        pushHistory(session);
        const cur = session.unifiedScene;
        if (action === 'patch') {
          const p = (args.scene && typeof args.scene === 'object' ? args.scene : {}) as Record<string, unknown>;
          session.unifiedScene = normalizeSceneInput({ ...cur, ...p }, cur.id);
        } else if (action === 'add_node') {
          if (!args.node || typeof args.node !== 'object') return makeError('add_node requires node object');
          const node = args.node as UnifiedSceneNode;
          session.unifiedScene = { ...cur, nodes: [...cur.nodes.filter((n) => n.id !== node.id), node] };
        } else if (action === 'update_node') {
          const targetId = String(args.nodeId ?? (args.node as { id?: string } | undefined)?.id ?? '');
          const patchNode = (args.node && typeof args.node === 'object' ? args.node : {}) as Record<string, unknown>;
          const found = cur.nodes.some((n) => n.id === targetId);
          if (!found) return makeError(`Node "${targetId}" not found in scene.`);
          session.unifiedScene = {
            ...cur,
            nodes: cur.nodes.map((n) => (n.id === targetId ? ({ ...n, ...patchNode, id: targetId } as UnifiedSceneNode) : n)),
          };
        } else if (action === 'remove_node') {
          const targetId = String(args.nodeId ?? '');
          session.unifiedScene = { ...cur, nodes: cur.nodes.filter((n) => n.id !== targetId) };
        } else if (action === 'set_camera') {
          if (!args.camera || typeof args.camera !== 'object') return makeError('set_camera requires camera object');
          session.unifiedScene = { ...cur, camera: { ...cur.camera, ...(args.camera as Partial<UnifiedCameraSpec>) } };
        } else if (action === 'set_lights') {
          if (!Array.isArray(args.lights)) return makeError('set_lights requires lights array');
          session.unifiedScene = { ...cur, lights: args.lights as UnifiedLightSpec[] };
        } else if (action === 'set_style') {
          if (!args.style || typeof args.style !== 'object') return makeError('set_style requires style object');
          const st = args.style as Partial<UnifiedStyleSpec>;
          const resolved = st.cartridgeId ? (resolveStyleCartridge(st.cartridgeId)?.id ?? st.cartridgeId) : cur.style.cartridgeId;
          session.unifiedScene = { ...cur, style: { ...cur.style, ...st, cartridgeId: resolved } };
          if (resolved) session.store.update({ cartridgeId: resolved });
        }
      }
    }

    if (args.renderPreview === false) {
      return okWithImages(`Scene "${session.unifiedScene!.id}" updated (${session.unifiedScene!.nodes.length} nodes).`, {
        kind: 'scene_updated', ok: true, sessionId, action, scene: session.unifiedScene, takes: Object.keys(session.sceneTakes),
      });
    }
    const pub = renderAndPublishScene(session, 0, action === 'fork_take' && args.takeName === 'B' ? 'take_b' : 'scene_preview');
    return okWithImages(
      `Scene "${session.unifiedScene!.id}" (${action}) rendered ${pub.rendered.width}x${pub.rendered.height} in ${pub.rendered.cartridgeId} (negSpace ${pub.rendered.inspection.negativeSpacePct}%, ${pub.rendered.inspection.collisions.length} collision(s), 0 AI pixels).`,
      {
        kind: 'scene_render', ok: true, sessionId, action, sceneId: session.unifiedScene!.id,
        nodeCount: session.unifiedScene!.nodes.length, takes: Object.keys(session.sceneTakes),
        png_sha256: pub.pngSha, inspection: pub.rendered.inspection, receipt: pub.receipt, c2pa: pub.c2pa,
        verified: pub.verified, ai_generated_pixels: 0,
      },
      [pub.png],
    );
  }

  if (name === 'sakugra_eval') {
    const code = String(args.code ?? '');
    session.sceneAssets ??= new Map();
    session.sceneTakes ??= {};
    const ev = runSakugraEvalScript({
      code,
      seed: typeof args.seed === 'number' ? args.seed : undefined,
      frame: typeof args.frame === 'number' ? args.frame : 0,
      width: typeof args.width === 'number' ? args.width : undefined,
      height: typeof args.height === 'number' ? args.height : undefined,
      fps: typeof args.fps === 'number' ? args.fps : undefined,
      durationFrames: typeof args.durationFrames === 'number' ? args.durationFrames : undefined,
      timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
      baseScene: session.unifiedScene,
      existingAssets: session.sceneAssets,
    });
    pushHistory(session);
    for (const [k, v] of ev.createdAssets) session.sceneAssets.set(k, v);
    session.unifiedScene = ev.scene;
    session.sceneTakes.A = ev.scene;
    session.evalScript = { code, sha256: ev.scriptSha256, seed: ev.scene.seed, hasBuildFrame: ev.hasBuildFrame };
    session.idea = ev.scene.title ?? ev.scene.id;
    session.store.update({ cartridgeId: ev.scene.style.cartridgeId ?? 'dore_engraving' });

    const frame = typeof args.frame === 'number' ? args.frame : 0;
    const pub = renderAndPublishScene(session, frame, 'scene_preview', args.captureDebugOverlay === true);
    const pngs: Uint8Array[] = [pub.png];
    if (pub.rendered.debugOverlayRgba) {
      const ovPng = encodePng(pub.rendered.width, pub.rendered.height, pub.rendered.debugOverlayRgba);
      registerSessionMedia(sessionId, { tool: 'sakugra_eval', mimeType: 'image/png', bytes: ovPng, passName: 'debug_overlay', label: 'Spatial Debug Overlay' });
      pngs.push(ovPng);
    }
    return okWithImages(
      `Evaluated deterministic script (sha256 ${ev.scriptSha256.slice(0, 12)}, buildFrame=${ev.hasBuildFrame}, ${ev.scene.nodes.length} nodes, ${ev.createdAssets.size} new SDF asset(s)). Rendered F${frame} (${pub.rendered.width}x${pub.rendered.height}, 0 AI pixels).`,
      {
        kind: 'eval', ok: true, sessionId, script_sha256: ev.scriptSha256, hasBuildFrame: ev.hasBuildFrame,
        nodeCount: ev.scene.nodes.length, createdAssets: [...ev.createdAssets.keys()], logs: ev.logs,
        png_sha256: pub.pngSha, inspection: pub.rendered.inspection, receipt: pub.receipt, c2pa: pub.c2pa,
        verified: pub.verified, ai_generated_pixels: 0,
      },
      pngs,
    );
  }

  if (name === 'sakugra_render') {
    const action = String(args.action ?? 'still');
    return isSequenceRenderAction(action) ? await handleSequenceRenderAction(session, action, args) : await handleV4RenderTool(session, args);
  }
  if (name === 'sakugra_inspect') return await handleV4InspectTool(session, args);
  if (name === 'sakugra_audio') {
    const action = String(args.action ?? 'compose');
    return isSequenceAudioAction(action) ? await handleSequenceAudioAction(session, args, ctx) : await handleV4AudioTool(session, args, ctx);
  }
  return makeError(`Unknown v4 tool "${name}"`);
}
