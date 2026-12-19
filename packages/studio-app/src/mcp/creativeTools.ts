/**
 * Wave 4 Native Creative MCP Tools: `sakugra_vfx`, `sakugra_rig`, and `sakugra_blender`.
 *
 * Every tool is attached to `ui://sakugra/atelier.html` (`aux_pane`) and streams live progress,
 * AOV pass peels, C2 animation arc QA plates, and rendered frames into the isolated per-thread
 * `SessionEventBus` (`ai_generated_pixels: 0`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  ANIME_CEL_CARD_KINDS,
  VFX_OPERATOR_IDS,
  VFX_OPTICAL_IDS,
  VFX_STYLE_LOOK_IDS,
  runVfxPassGraph,
  type AnimeCelCardKind,
  type VfxOperatorId,
  type VfxOpticalId,
  type VfxPassNode,
  type VfxStyleLookId,
} from '@sakugra/cinema-gpu';
import {
  DEFAULT_BLENDER_SHARDS,
  EEVEE_5PASS_AOVS,
  RDNA4_MAX_SHADERS_SAFE,
  buildHardenedBlenderShardScript,
  planBlenderShards,
  probeBlenderHealthSanitized,
  resolveGpuStylesScript,
  runBlenderMultiShard,
  type BlenderOrchestratorEngine,
} from '@sakugra/cinema-gpu/blender-orchestrator';
import {
  PI,
  createProvenanceReceipt,
  decodePng,
  encodePng,
  sha256Hex,
  sin,
  verifyProvenanceReceipt,
} from '@sakugra/contracts';
import { getHumanSession, resolveSessionId } from '../humanSessionStore.ts';
import { renderHumanProof } from '../humanProofRender.ts';
import { makeError, type McpToolResult, type ToolCallContext } from '../mcpToolsSpec.ts';
import { emitSessionEvent, registerSessionMedia } from './sessionRuntime.ts';
import {
  buildEnhancedLipSyncTimeline,
  runBlenderExecRecipe,
  runBlenderInspectScene,
  runBlenderStylizeAovs,
} from './v4BlenderAndRigExtras.ts';

function makeOk(
  text: string,
  structured: Record<string, unknown>,
  images: readonly { png: Uint8Array; mimeType: string }[] = [],
): McpToolResult {
  return {
    content: [
      { type: 'text', text },
      ...images.map((im) => ({ type: 'image' as const, mimeType: im.mimeType, data: Buffer.from(im.png).toString('base64') })),
    ],
    structured,
  };
}

const sessionIdProp = {
  type: 'string',
  maxLength: 64,
  description: 'Thread session id matching the open sakugra_viewer tab so progress and frames stream live in place.',
} as const;

export const CREATIVE_MCP_TOOLS = [
  {
    name: 'sakugra_vfx',
    description:
      'Run deterministic Zero-AI VFX pass graphs (8 AOV stylization looks with optional characterOnly masking, 3 analog optics, 7 beat-drop operators, and 4 procedural 2D anime cel FX cards) and stream pass peels live into the per-thread chat preview.',
    inputSchema: {
      type: 'object',
      properties: {
        look: { type: 'string', enum: [...VFX_STYLE_LOOK_IDS], description: 'Primary AOV stylization look.' },
        characterOnly: { type: 'boolean', description: 'Apply look strictly inside char_mask while leaving background untouched.' },
        optical: { type: 'string', enum: [...VFX_OPTICAL_IDS], description: 'Analog optical pass (minidv_2000s, vhs_1998_nightshot, rov_abyssal_dome).' },
        operator: { type: 'string', enum: [...VFX_OPERATOR_IDS], description: 'Beat-drop / anime FX operator.' },
        celCard: { type: 'string', enum: [...ANIME_CEL_CARD_KINDS], description: 'Procedural 2D anime cel FX card.' },
        passes: { type: 'array', items: { type: 'object' }, description: 'Full declarative VfxPassNode[] pipeline.' },
        intensity: { type: 'number', minimum: 0, maximum: 1 },
        frame: { type: 'integer', minimum: 0, maximum: 100000 },
        seed: { type: 'integer' },
        inputPath: { type: 'string', description: 'Optional PNG path inside workspace; defaults to current thread proof.' },
        normalPath: { type: 'string', description: 'Optional normal-map PNG path.' },
        charMaskPath: { type: 'string', description: 'Optional character-mask PNG path.' },
        capturePassPeels: { type: 'boolean', description: 'Stream every pass peel into the live preview strip (default true).' },
        sessionId: sessionIdProp,
      },
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_rig',
    description:
      'Deterministic character/mouth/hand rig & motion QA helper: generate 6-shape-key wet 3D lip-sync curves (2-frame lookahead + 6 Hz vibrato), evaluate C2-smooth curved arcs with spacing-tick QA plates, run analytic 3D AABB anti-clipping pre-flight checks, or emit rig blueprints.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['lip_sync', 'c2_arc', 'clearance_check', 'rig_blueprint'] },
        phrase: { type: 'string', description: 'Spoken phrase or phoneme cues for lip_sync.' },
        audioPath: { type: 'string', description: 'Optional workspace WAV path for true audio-envelope RMS/ZCR lip_sync.' },
        fps: { type: 'integer', minimum: 12, maximum: 120 },
        durationSec: { type: 'number', minimum: 0.2, maximum: 30 },
        waypoints: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: '3D or 2D control waypoints for c2_arc.' },
        frames: { type: 'integer', minimum: 4, maximum: 600 },
        settleFrames: { type: 'integer', minimum: 0, maximum: 24 },
        boxes: { type: 'array', items: { type: 'object' }, description: '3D AABBs ({ id, min:[x,y,z], max:[x,y,z], group? }) for clearance_check.' },
        rigType: { type: 'string', enum: ['human_rig_builder', 'default_hand', 'spatial_voxel'] },
        sessionId: sessionIdProp,
      },
      required: ['action'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
  {
    name: 'sakugra_blender',
    description:
      'Hardened Blender 5.3 RDNA 4 live bridge & multi-shard orchestrator: probe health, inspect .blend scenes (objects/AABBs/<=32 shader budget), execute procedural bpy recipes, stylize Blender AOV PNGs through all 33 Style Cartridges with characterOnly masking, or run parallel multi-shard renders.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['probe', 'plan_shards', 'render_shards', 'inspect_scene', 'exec_recipe', 'stylize_aovs'] },
        blendPath: { type: 'string' },
        scriptPath: { type: 'string' },
        pythonCode: { type: 'string', description: 'Procedural Blender bpy script for action="exec_recipe".' },
        renderFrame: { type: 'integer', minimum: 0, description: 'Optional frame number to render after exec_recipe.' },
        beautyPath: { type: 'string', description: 'Blender beauty PNG path for action="stylize_aovs".' },
        normalPath: { type: 'string', description: 'Optional Blender normal AOV PNG for action="stylize_aovs".' },
        charMaskPath: { type: 'string', description: 'Optional character mask PNG for characterOnly stylize_aovs.' },
        cartridgeId: { type: 'string', description: 'Optional Style Cartridge id/code (A01..F33) for action="stylize_aovs".' },
        look: { type: 'string', enum: [...VFX_STYLE_LOOK_IDS], description: 'Fallback VFX look when cartridgeId is omitted.' },
        characterOnly: { type: 'boolean' },
        detail: { type: 'number', minimum: 0, maximum: 100 },
        outDir: { type: 'string' },
        engine: { type: 'string', enum: ['eevee_next', 'cycles_hip', 'cycles_cpu'] },
        startFrame: { type: 'integer', minimum: 0 },
        endFrame: { type: 'integer', minimum: 0 },
        width: { type: 'integer', minimum: 64, maximum: 3840 },
        height: { type: 'integer', minimum: 64, maximum: 3840 },
        samples: { type: 'integer', minimum: 1, maximum: 512 },
        seed: { type: 'integer' },
        shardCount: { type: 'integer', minimum: 1, maximum: 8 },
        useHiprt: { type: 'boolean', description: 'Keep false on AMD RX 9070 XT (GFX1201) to prevent HIP-RT memory faults.' },
        eevee5PassAov: { type: 'boolean' },
        sessionId: sessionIdProp,
      },
      required: ['action'],
      additionalProperties: false,
    } as Record<string, unknown>,
  },
] as const;

/** Safe workspace-bounded path resolver preventing traversal outside repo/exportRoot. */
function safeLocalFile(rawPath: string, ctx: ToolCallContext): string | null {
  const root = resolve(ctx.exportRoot ?? process.cwd());
  const abs = resolve(rawPath);
  if (!existsSync(abs)) return null;
  if (abs.startsWith(root) || abs.startsWith(resolve(process.cwd())) || abs.startsWith('/tmp/')) return abs;
  return null;
}

/** Generate a deterministic 6-shape-key wet 3D lip-sync timeline (2-frame lookahead + 6 Hz vibrato). */
export function buildWetLipSyncTimeline(phrase: string, fps = 24, durationSec = 2.0) {
  const totalFrames = Math.max(8, Math.round(fps * durationSec));
  const clean = (phrase || 'sakugra').toLowerCase().replace(/[^a-z\s]/g, '');
  const chars = [...(clean || 'a')];
  const keys = ['jaw_open', 'lip_round', 'lip_wide', 'upper_lip_curl', 'tongue_lift', 'cheek_puff'] as const;
  const frames = [];
  for (let f = 0; f < totalFrames; f++) {
    // 2-frame anticipatory lookahead for natural muscle lead
    const lookIdx = Math.min(totalFrames - 1, f + 2);
    const ch = chars[Math.floor((lookIdx / totalFrames) * chars.length) % chars.length];
    const t = f / fps;
    const vibrato = 0.05 * sin(2 * PI * 6 * t);
    const isOpen = 'aehio'.includes(ch);
    const isRound = 'ouqw'.includes(ch);
    const isWide = 'eiy'.includes(ch);
    const isTongue = 'lnrtzd'.includes(ch);
    const isPuff = 'bpmfv'.includes(ch);
    const clamp = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
    frames.push({
      frame: f,
      phoneme: ch,
      jaw_open: clamp((isOpen ? 0.68 : isRound ? 0.42 : 0.14) + vibrato),
      lip_round: clamp((isRound ? 0.76 : 0.12) + vibrato * 0.5),
      lip_wide: clamp((isWide ? 0.72 : 0.16) - vibrato * 0.4),
      upper_lip_curl: clamp(isOpen ? 0.34 : isPuff ? 0.48 : 0.1),
      tongue_lift: clamp(isTongue ? 0.78 : 0.12),
      cheek_puff: clamp(isPuff ? 0.52 : 0.06),
    });
  }
  return { shapeKeys: keys, fps, totalFrames, lookaheadFrames: 2, vibratoHz: 6, frames };
}

/** Evaluate C2 Catmull-Rom curved arc with paired ease-in/out spacing and 4-frame settle hold + QA plate PNG. */
export function evaluateC2ArcAndQaPlate(
  rawWaypoints: readonly (readonly number[])[],
  frames = 24,
  settleFrames = 4,
) {
  const pts: Array<[number, number, number]> =
    rawWaypoints.length >= 2
      ? rawWaypoints.map((p) => [Number(p[0] ?? 0), Number(p[1] ?? 0), Number(p[2] ?? 0)])
      : [
          [0.12, 0.78, 0],
          [0.36, 0.24, 0.2],
          [0.68, 0.32, 0.35],
          [0.88, 0.74, 0.1],
        ];
  const moveFrames = Math.max(2, frames - settleFrames);
  const sampleCr = (u: number): [number, number, number] => {
    const segs = pts.length - 1;
    const scaled = Math.max(0, Math.min(segs - 1e-6, u * segs));
    const i = Math.floor(scaled);
    const t = scaled - i;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[Math.min(segs, i + 1)];
    const p3 = pts[Math.min(segs, i + 2)];
    const t2 = t * t;
    const t3 = t2 * t;
    const c = (k: 0 | 1 | 2) =>
      0.5 *
      (2 * p1[k] +
        (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
    return [c(0), c(1), c(2)];
  };

  const samples: Array<{ frame: number; pos: [number, number, number]; speed: number; settled: boolean }> = [];
  let maxCurvature = 0;
  for (let f = 0; f < frames; f++) {
    const settled = f >= moveFrames;
    const rawT = settled ? 1 : f / Math.max(1, moveFrames - 1);
    // Smooth quintic ease-in/out paired spacing
    const eased = rawT * rawT * rawT * (rawT * (rawT * 6 - 15) + 10);
    const pos = sampleCr(eased);
    const prev = samples.at(-1)?.pos ?? pos;
    const speed = Math.hypot(pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]);
    if (samples.length >= 2) {
      const pPrev = samples[samples.length - 2].pos;
      const ax = pos[0] - 2 * prev[0] + pPrev[0];
      const ay = pos[1] - 2 * prev[1] + pPrev[1];
      maxCurvature = Math.max(maxCurvature, Math.hypot(ax, ay));
    }
    samples.push({ frame: f, pos, speed: Math.round(speed * 10000) / 10000, settled });
  }

  // Render crisp 480x270 Copperplate motion-trail + spacing-tick QA plate
  const w = 480;
  const h = 270;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 247;
    rgba[i * 4 + 1] = 243;
    rgba[i * 4 + 2] = 234;
    rgba[i * 4 + 3] = 255;
  }
  const xs = samples.map((s) => s.pos[0]);
  const ys = samples.map((s) => s.pos[1]);
  const minX = Math.min(...xs) - 0.1;
  const maxX = Math.max(...xs) + 0.1;
  const minY = Math.min(...ys) - 0.1;
  const maxY = Math.max(...ys) + 0.1;
  const toPx = (p: [number, number, number]): [number, number] => [
    Math.round(36 + ((p[0] - minX) / Math.max(0.001, maxX - minX)) * (w - 72)),
    Math.round(36 + ((p[1] - minY) / Math.max(0.001, maxY - minY)) * (h - 72)),
  ];
  const dot = (cx: number, cy: number, r: number, col: readonly [number, number, number]) => {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const px = cx + dx;
        const py = cy + dy;
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const o = (py * w + px) * 4;
        rgba[o] = col[0];
        rgba[o + 1] = col[1];
        rgba[o + 2] = col[2];
      }
    }
  };
  for (let i = 1; i < samples.length; i++) {
    const [x0, y0] = toPx(samples[i - 1].pos);
    const [x1, y1] = toPx(samples[i].pos);
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    for (let s = 0; s <= steps; s++) {
      dot(Math.round(x0 + ((x1 - x0) * s) / steps), Math.round(y0 + ((y1 - y0) * s) / steps), 1, [30, 63, 115]);
    }
  }
  for (const s of samples) {
    const [px, py] = toPx(s.pos);
    dot(px, py, s.settled ? 5 : 3, s.settled ? [214, 54, 31] : [20, 19, 17]);
  }
  return { samples, settleFrames, maxCurvature: Math.round(maxCurvature * 10000) / 10000, qaPlatePng: encodePng(w, h, rgba) };
}

/** Analytic 3D AABB anti-clipping pre-flight clearance verifier. */
export function runAnalyticClearanceCheck(
  rawBoxes: readonly Record<string, unknown>[],
) {
  const boxes = rawBoxes.map((b, i) => ({
    id: typeof b.id === 'string' ? b.id : `box_${i}`,
    group: typeof b.group === 'string' ? b.group : `g_${i}`,
    min: (Array.isArray(b.min) ? b.min.slice(0, 3).map(Number) : [0, 0, 0]) as [number, number, number],
    max: (Array.isArray(b.max) ? b.max.slice(0, 3).map(Number) : [0.2, 0.2, 0.2]) as [number, number, number],
  }));
  const collisions: Array<{ a: string; b: string; penetrationM: number; axis: 'x' | 'y' | 'z'; suggestedOffsetM: [number, number, number] }> = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.group === b.group) continue;
      const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
      const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
      const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
      if (ox > 0 && oy > 0 && oz > 0) {
        const minPen = Math.min(ox, oy, oz);
        const axis: 'x' | 'y' | 'z' = minPen === ox ? 'x' : minPen === oy ? 'y' : 'z';
        const pad = Math.round((minPen + 0.02) * 1000) / 1000;
        const suggestedOffsetM: [number, number, number] = [
          axis === 'x' ? pad : 0,
          axis === 'y' ? pad : 0,
          axis === 'z' ? pad : 0,
        ];
        collisions.push({ a: a.id, b: b.id, penetrationM: Math.round(minPen * 1000) / 1000, axis, suggestedOffsetM });
      }
    }
  }
  return { ok: collisions.length === 0, checkedBoxes: boxes.length, collisions };
}

export async function handleCreativeMcpTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolCallContext,
): Promise<McpToolResult> {
  const sessionId = resolveSessionId(args.sessionId);

  if (name === 'sakugra_vfx') {
    const passes: VfxPassNode[] = Array.isArray(args.passes)
      ? (args.passes as VfxPassNode[])
      : [];
    const intensity = typeof args.intensity === 'number' ? args.intensity : 0.9;
    const frame = typeof args.frame === 'number' ? Math.trunc(args.frame) : 0;
    const seed = typeof args.seed === 'number' ? Math.trunc(args.seed) : 1337;
    if (typeof args.look === 'string') {
      passes.push({ kind: 'aov_style', look: args.look as VfxStyleLookId, characterOnly: Boolean(args.characterOnly), intensity, seed });
    }
    if (typeof args.optical === 'string') {
      passes.push({ kind: 'optical', effect: args.optical as VfxOpticalId, intensity, frame, seed });
    }
    if (typeof args.operator === 'string') {
      passes.push({ kind: 'operator', op: args.operator as VfxOperatorId, intensity, frame, seed });
    }
    if (typeof args.celCard === 'string') {
      passes.push({ kind: 'cel_card', card: args.celCard as AnimeCelCardKind, intensity, seed });
    }
    if (passes.length === 0) {
      passes.push({ kind: 'aov_style', look: 'cel_halftone', intensity, seed });
    }

    let beautyImg: { width: number; height: number; rgba: Uint8Array };
    let sourceLabel = 'session_proof';
    if (typeof args.inputPath === 'string') {
      const safe = safeLocalFile(args.inputPath, ctx);
      if (!safe) return makeError(`Input PNG not found or outside workspace: ${args.inputPath}`);
      beautyImg = decodePng(new Uint8Array(readFileSync(safe)));
      sourceLabel = safe;
    } else {
      const session = getHumanSession(sessionId);
      const proof = await renderHumanProof(session, session.store.get().cartridgeId ?? 'risograph_2ink');
      beautyImg = { width: proof.width, height: proof.height, rgba: proof.rgba };
    }

    let normalRgba: Uint8Array | undefined;
    if (typeof args.normalPath === 'string') {
      const safe = safeLocalFile(args.normalPath, ctx);
      if (safe) normalRgba = decodePng(new Uint8Array(readFileSync(safe))).rgba;
    }
    let charMask: Uint8Array | undefined;
    if (typeof args.charMaskPath === 'string') {
      const safe = safeLocalFile(args.charMaskPath, ctx);
      if (safe) charMask = decodePng(new Uint8Array(readFileSync(safe))).rgba;
    }

    emitSessionEvent(sessionId, {
      type: 'tool_progress',
      tool: 'sakugra_vfx',
      phase: 'vfx_graph',
      progressPct: 45,
      message: `Running ${passes.length} deterministic VFX pass(es) on ${beautyImg.width}x${beautyImg.height}...`,
    });

    const capturePassPeels = args.capturePassPeels !== false;
    const result = runVfxPassGraph(
      { width: beautyImg.width, height: beautyImg.height, beautyRgba: beautyImg.rgba, normalRgba, charMask },
      { passes, capturePassPeels },
    );
    const png = encodePng(result.width, result.height, result.rgba);
    const pngSha = sha256Hex(png);
    const outDir = resolve(ctx.exportRoot ?? join(process.cwd(), 'out', 'vfx'));
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, `vfx_${sessionId}_${pngSha.slice(0, 10)}.png`);
    writeFileSync(outPath, png);

    const mediaRefs = [];
    for (const peel of result.passPeels) {
      const peelPng = encodePng(result.width, result.height, peel.rgba);
      const ref = registerSessionMedia(sessionId, { tool: 'sakugra_vfx', mimeType: 'image/png', bytes: peelPng, passName: peel.name, label: peel.name });
      mediaRefs.push({ mediaId: ref.mediaId, passName: peel.name, sha256: ref.sha256 });
    }
    const finalRef = registerSessionMedia(sessionId, { tool: 'sakugra_vfx', mimeType: 'image/png', bytes: png, passName: 'final', label: 'VFX Final' });
    mediaRefs.push({ mediaId: finalRef.mediaId, passName: 'final', sha256: finalRef.sha256 });
    emitSessionEvent(sessionId, {
      type: 'tool_progress',
      tool: 'sakugra_vfx',
      phase: 'final_ready',
      progressPct: 98,
      message: `VFX complete: ${result.passesApplied.join(' -> ')} (${result.width}x${result.height})`,
      mediaId: finalRef.mediaId,
      mediaKind: 'image/png',
      passName: 'final',
    });

    const receipt = createProvenanceReceipt({
      bundleId: `sakugra-vfx-${pngSha.slice(0, 8)}`,
      seed,
      styleCartridges: [],
      kernels: ['cinema-gpu/gpuVfxEngine', ...result.passesApplied],
      assets: [{ path: outPath, bytes: png.byteLength, sha256: pngSha, dimensions: [result.width, result.height], format: 'png' }],
    });
    const verified = verifyProvenanceReceipt(receipt, { [outPath]: png }).length === 0;
    const summary = `Applied ${result.passesApplied.join(' -> ')} (${result.width}x${result.height}, 0 AI pixels, sha256 ${pngSha.slice(0, 12)}). Saved ${outPath}.`;
    return makeOk(
      summary,
      {
        kind: 'vfx',
        ok: true,
        sessionId,
        source: sourceLabel,
        outPath,
        width: result.width,
        height: result.height,
        passesApplied: result.passesApplied,
        passPeels: mediaRefs,
        png_sha256: pngSha,
        receipt,
        verified,
        ai_generated_pixels: 0,
      },
      png.byteLength <= 450 * 1024 ? [{ png, mimeType: 'image/png' }] : [],
    );
  }

  if (name === 'sakugra_rig') {
    const action = String(args.action ?? '');
    if (action === 'lip_sync') {
      const safeAudio = typeof args.audioPath === 'string' ? safeLocalFile(args.audioPath, ctx) ?? undefined : undefined;
      if (typeof args.audioPath === 'string' && !safeAudio) {
        return makeError(`Audio WAV not found or outside workspace: ${args.audioPath}`);
      }
      const timeline = buildEnhancedLipSyncTimeline({
        phrase: typeof args.phrase === 'string' ? args.phrase : 'sakugra atelier',
        audioPath: safeAudio,
        fps: typeof args.fps === 'number' ? args.fps : 24,
        durationSec: typeof args.durationSec === 'number' ? args.durationSec : 2.0,
      });
      return makeOk(
        `Generated 6-shape-key wet 3D lip-sync timeline (${timeline.source}, ${timeline.totalFrames} frames @ ${timeline.fps} fps, 2-frame lookahead, 6 Hz vibrato).`,
        { kind: 'rig_lip_sync', ok: true, sessionId, timeline, ai_generated_pixels: 0 },
      );
    }
    if (action === 'c2_arc') {
      const waypoints = Array.isArray(args.waypoints) ? (args.waypoints as number[][]) : [];
      const evalRes = evaluateC2ArcAndQaPlate(
        waypoints,
        typeof args.frames === 'number' ? args.frames : 24,
        typeof args.settleFrames === 'number' ? args.settleFrames : 4,
      );
      const ref = registerSessionMedia(sessionId, {
        tool: 'sakugra_rig',
        mimeType: 'image/png',
        bytes: evalRes.qaPlatePng,
        passName: 'c2_arc_qa',
        label: 'C2 Motion-Trail QA Plate',
      });
      return makeOk(
        `Evaluated C2-smooth curved arc (${evalRes.samples.length} frames, ${evalRes.settleFrames}-frame settle hold, max curvature ${evalRes.maxCurvature}).`,
        {
          kind: 'rig_c2_arc',
          ok: true,
          sessionId,
          settleFrames: evalRes.settleFrames,
          maxCurvature: evalRes.maxCurvature,
          samples: evalRes.samples,
          qaPlateMediaId: ref.mediaId,
          png_sha256: ref.sha256,
          ai_generated_pixels: 0,
        },
        [{ png: evalRes.qaPlatePng, mimeType: 'image/png' }],
      );
    }
    if (action === 'clearance_check') {
      const boxes = Array.isArray(args.boxes) ? (args.boxes as Record<string, unknown>[]) : [];
      const check = runAnalyticClearanceCheck(boxes);
      return makeOk(
        check.ok
          ? `Clearance check passed (${check.checkedBoxes} boxes, 0 intersections).`
          : `Clearance check found ${check.collisions.length} intersection(s); apply suggested offsets before rendering.`,
        { kind: 'rig_clearance', ...check, sessionId, ai_generated_pixels: 0 },
      );
    }
    const rigType = typeof args.rigType === 'string' ? args.rigType : 'human_rig_builder';
    const blueprints: Record<string, Record<string, unknown>> = {
      human_rig_builder: {
        script: 'tools/studio-stack/human_rig_builder.py',
        proportions: '7.5-head anatomical armature with shoulder/hip taper, IK pole targets, and zero-clipping finger curl limits',
        safeCyclesShaderBudget: RDNA4_MAX_SHADERS_SAFE,
      },
      default_hand: {
        actor: 'HeroHandActor (Anatomical Hand v2)',
        joints: 21,
        smoothing: { filter: '1-euro', minCutoff: 1.4, beta: 0.04 },
      },
      spatial_voxel: {
        module: 'packages/pixel-renderer/src/spatial/spatialGrowth.ts',
        supports: ['voxel_cathedral', 'voxel_bridge', 'procedural_stairwell'],
      },
    };
    return makeOk(
      `Rig blueprint ready for ${rigType} (0 AI pixels).`,
      { kind: 'rig_blueprint', ok: true, sessionId, rigType, blueprint: blueprints[rigType] ?? blueprints.human_rig_builder, ai_generated_pixels: 0 },
    );
  }

  if (name === 'sakugra_blender') {
    const action = String(args.action ?? 'probe');
    const engine = (typeof args.engine === 'string' ? args.engine : 'cycles_hip') as BlenderOrchestratorEngine;
    if (action === 'probe') {
      const health = probeBlenderHealthSanitized();
      const gpuStyles = resolveGpuStylesScript();
      return makeOk(
        health.ok
          ? `Blender ${health.version} healthy (${health.blenderPath}); RDNA 4 safe default use_hiprt=False, max shaders <= ${RDNA4_MAX_SHADERS_SAFE}.`
          : `Blender unavailable: ${health.error}`,
        {
          kind: 'blender_probe',
          ok: health.ok,
          sessionId,
          health,
          rdna4SafeDefaults: { useHiprt: false, maxShadersSafe: RDNA4_MAX_SHADERS_SAFE, defaultShards: DEFAULT_BLENDER_SHARDS },
          eevee5PassAovs: EEVEE_5PASS_AOVS,
          gpuStylesScript: gpuStyles,
          ai_generated_pixels: 0,
        },
      );
    }
    if (action === 'inspect_scene') {
      const safeBlend = typeof args.blendPath === 'string' ? safeLocalFile(args.blendPath, ctx) : null;
      if (!safeBlend) return makeError('inspect_scene requires an existing workspace blendPath.');
      const outDir = resolve(typeof args.outDir === 'string' ? args.outDir : join(ctx.exportRoot ?? join(process.cwd(), 'out'), `blender_inspect_${sessionId}`));
      const res = runBlenderInspectScene(safeBlend, outDir);
      if (!res.ok) return makeError(`Blender inspect_scene failed: ${res.error}`);
      return makeOk(`Inspected Blender scene ${safeBlend} (0 AI pixels).`, { kind: 'blender_inspect', sessionId, ...res });
    }
    if (action === 'exec_recipe') {
      const code = typeof args.pythonCode === 'string' ? args.pythonCode : '';
      if (!code.trim()) return makeError('exec_recipe requires non-empty pythonCode.');
      const outDir = resolve(typeof args.outDir === 'string' ? args.outDir : join(ctx.exportRoot ?? join(process.cwd(), 'out'), `blender_recipe_${sessionId}`));
      const res = runBlenderExecRecipe({
        pythonCode: code,
        outDir,
        engine,
        renderFrame: typeof args.renderFrame === 'number' ? args.renderFrame : undefined,
        width: typeof args.width === 'number' ? args.width : 640,
        height: typeof args.height === 'number' ? args.height : 480,
        sessionId,
      });
      if (!res.ok) return makeError(`Blender exec_recipe failed: ${res.error}`);
      const { png, ...rest } = res;
      return makeOk(
        `Executed Blender procedural recipe${res.outPath ? ` and rendered ${res.outPath}` : ''} (0 AI pixels).`,
        { kind: 'blender_exec_recipe', sessionId, ...rest },
        png && png.byteLength <= 750 * 1024 ? [{ png, mimeType: 'image/png' }] : [],
      );
    }
    if (action === 'stylize_aovs') {
      const beauty = typeof args.beautyPath === 'string' ? safeLocalFile(args.beautyPath, ctx) : null;
      if (!beauty) return makeError('stylize_aovs requires an existing workspace beautyPath.');
      const normal = typeof args.normalPath === 'string' ? safeLocalFile(args.normalPath, ctx) ?? undefined : undefined;
      const mask = typeof args.charMaskPath === 'string' ? safeLocalFile(args.charMaskPath, ctx) ?? undefined : undefined;
      const outDir = resolve(typeof args.outDir === 'string' ? args.outDir : join(ctx.exportRoot ?? join(process.cwd(), 'out'), `blender_aov_${sessionId}`));
      const res = runBlenderStylizeAovs({
        beautyPath: beauty,
        normalPath: normal,
        charMaskPath: mask,
        cartridgeId: typeof args.cartridgeId === 'string' ? args.cartridgeId : undefined,
        look: typeof args.look === 'string' ? (args.look as VfxStyleLookId) : undefined,
        characterOnly: args.characterOnly === true,
        detail: typeof args.detail === 'number' ? args.detail : 60,
        outDir,
        sessionId,
      });
      if (!res.ok) return makeError(`Blender stylize_aovs failed: ${res.error}`);
      const { png, ...rest } = res;
      return makeOk(
        `Stylized Blender AOVs with ${res.style} (characterOnly=${res.characterOnly}, sha256 ${res.png_sha256?.slice(0, 12)}, 0 AI pixels).`,
        { kind: 'blender_stylize_aovs', sessionId, ...rest },
        png && png.byteLength <= 750 * 1024 ? [{ png, mimeType: 'image/png' }] : [],
      );
    }
    const startFrame = typeof args.startFrame === 'number' ? Math.trunc(args.startFrame) : 1;
    const endFrame = typeof args.endFrame === 'number' ? Math.trunc(args.endFrame) : startFrame + 11;
    const shardCount = typeof args.shardCount === 'number' ? Math.trunc(args.shardCount) : DEFAULT_BLENDER_SHARDS;
    const width = typeof args.width === 'number' ? Math.trunc(args.width) : 1080;
    const height = typeof args.height === 'number' ? Math.trunc(args.height) : 1920;
    const samples = typeof args.samples === 'number' ? Math.trunc(args.samples) : 32;
    const seed = typeof args.seed === 'number' ? Math.trunc(args.seed) : 1337;
    const useHiprt = args.useHiprt === true;
    const eevee5PassAov = args.eevee5PassAov !== false;

    if (action === 'plan_shards') {
      const shards = planBlenderShards(startFrame, endFrame, shardCount);
      const pythonScript = buildHardenedBlenderShardScript({
        engine,
        width,
        height,
        samples,
        seed,
        useHiprt,
        maxShadersSafe: RDNA4_MAX_SHADERS_SAFE,
        eevee5PassAov,
      });
      return makeOk(
        `Planned ${shards.length} parallel Blender ${engine} shards for frames ${startFrame}..${endFrame} (use_hiprt=${useHiprt}).`,
        { kind: 'blender_plan', ok: true, sessionId, engine, shards, eevee5PassAov, pythonScript, ai_generated_pixels: 0 },
      );
    }

    const outDir = resolve(typeof args.outDir === 'string' ? args.outDir : join(ctx.exportRoot ?? join(process.cwd(), 'out'), `blender_${sessionId}`));
    const res = await runBlenderMultiShard({
      blendPath: typeof args.blendPath === 'string' ? args.blendPath : undefined,
      scriptPath: typeof args.scriptPath === 'string' ? args.scriptPath : undefined,
      outDir,
      startFrame,
      endFrame,
      width,
      height,
      engine,
      samples,
      seed,
      shardCount,
      useHiprt,
      eevee5PassAov,
      onProgress: (ev) => {
        let mediaId: string | undefined;
        const framePass = `frame_${String(ev.frame).padStart(4, '0')}`;
        if (existsSync(ev.latestFramePath)) {
          try {
            const bytes = new Uint8Array(readFileSync(ev.latestFramePath));
            const ref = registerSessionMedia(sessionId, {
              tool: 'sakugra_blender',
              mimeType: 'image/png',
              bytes,
              passName: framePass,
              label: `Frame ${ev.frame} (Shard ${ev.shardIndex + 1})`,
            });
            mediaId = ref.mediaId;
          } catch {
            // Skip mid-write race cleanly
          }
        }
        emitSessionEvent(sessionId, {
          type: 'tool_progress',
          tool: 'sakugra_blender',
          phase: `shard_${ev.shardIndex + 1}`,
          progressPct: Math.round((ev.completedFrames / Math.max(1, ev.totalFrames)) * 100),
          message: `Blender ${engine} Shard ${ev.shardIndex + 1}: frame ${ev.frame} (${ev.completedFrames}/${ev.totalFrames})`,
          ...(mediaId ? { mediaId, mediaKind: 'image/png', passName: framePass } : {}),
        });
      },
    });
    if (!res.ok) return makeError(`Blender multi-shard render failed: ${res.error}`);
    return makeOk(
      `Rendered ${res.framesRendered} Blender ${res.engine} frame(s) across ${res.shardsUsed} shard(s) in ${res.elapsedMs}ms (${res.outDir}).`,
      { kind: 'blender_render', sessionId, ...res, ai_generated_pixels: 0 },
    );
  }

  return makeError(`Unknown creative tool: ${name}`);
}
