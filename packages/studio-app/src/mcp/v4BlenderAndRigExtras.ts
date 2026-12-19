/**
 * Audio-aligned 6-shape-key wet lip-sync & Live Bidirectional Blender 5.3 Bridge helpers
 * (`v4BlenderAndRigExtras.ts`). Keeps `creativeTools.ts` cleanly under 35 KB.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  PI,
  STYLE_CARTRIDGE_BY_ID,
  clamp01,
  createProvenanceReceipt,
  decodePng,
  encodePng,
  resolveStyleCartridge,
  sha256Hex,
  sin,
  verifyProvenanceReceipt,
} from '@sakugra/contracts';
import {
  RDNA4_MAX_SHADERS_SAFE,
  buildSanitizedBlenderEnv,
  probeBlenderHealthSanitized,
} from '@sakugra/cinema-gpu/blender-orchestrator';
import { runVfxPassGraph, type VfxStyleLookId } from '@sakugra/cinema-gpu';
import { applyStyleCartridgeToGbuffer } from '@sakugra/pixel-renderer';
import { decodePcmWav } from '../music/wavReader.ts';
import { emitSessionEvent, registerSessionMedia } from './sessionRuntime.ts';

const PHONEME_DIGRAPHS: readonly [string, string][] = [
  ['sh', 'SH'], ['ch', 'CH'], ['th', 'TH'], ['oo', 'OO'], ['ee', 'EE'], ['aa', 'AA'], ['oh', 'OH'], ['ow', 'OO'], ['ou', 'OO'],
];

function tokenizePhonemes(phrase: string): string[] {
  const clean = (phrase || 'sakugra').toLowerCase().replace(/[^a-z\s]/g, '').trim() || 'a';
  const out: string[] = [];
  for (let i = 0; i < clean.length; i++) {
    const pair = clean.slice(i, i + 2);
    const hit = PHONEME_DIGRAPHS.find(([k]) => k === pair);
    if (hit) {
      out.push(hit[1]);
      i++;
    } else if (clean[i] === ' ') {
      out.push('SIL');
    } else {
      out.push(clean[i]);
    }
  }
  return out.length ? out : ['a'];
}

/** Generate 6-shape-key wet 3D lip-sync aligned to real WAV audio RMS/ZCR when `audioPath` is supplied, else phoneme digraphs. */
export function buildEnhancedLipSyncTimeline(opts: {
  phrase?: string;
  audioPath?: string;
  fps?: number;
  durationSec?: number;
}) {
  const fps = Math.max(12, Math.min(120, Math.round(opts.fps ?? 24)));
  const keys = ['jaw_open', 'lip_round', 'lip_wide', 'upper_lip_curl', 'tongue_lift', 'cheek_puff'] as const;
  const clamp = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;

  if (opts.audioPath && existsSync(opts.audioPath)) {
    const wav = decodePcmWav(new Uint8Array(readFileSync(opts.audioPath)));
    const sr = wav.sampleRate;
    const mono = wav.mono;
    const dur = Math.max(0.2, wav.length / sr);
    const totalFrames = Math.max(8, Math.round(dur * fps));
    const win = Math.max(64, Math.floor(sr / fps));
    const rmsArr = new Float32Array(totalFrames);
    const zcrArr = new Float32Array(totalFrames);
    let maxRms = 1e-5;
    for (let f = 0; f < totalFrames; f++) {
      const s0 = Math.min(wav.length - 1, Math.floor((f / fps) * sr));
      const s1 = Math.min(wav.length, s0 + win);
      let sumSq = 0, zc = 0;
      for (let i = s0; i < s1; i++) {
        const v = mono[i];
        sumSq += v * v;
        if (i > s0 && ((mono[i - 1] >= 0) !== (v >= 0))) zc++;
      }
      const n = Math.max(1, s1 - s0);
      rmsArr[f] = Math.sqrt(sumSq / n);
      zcrArr[f] = zc / n;
      if (rmsArr[f] > maxRms) maxRms = rmsArr[f];
    }
    const frames = [];
    for (let f = 0; f < totalFrames; f++) {
      const look = Math.min(totalFrames - 1, f + 2);
      const energy = clamp01(rmsArr[look] / maxRms);
      const bright = clamp01(zcrArr[look] * 6.5);
      const t = f / fps;
      const vib = 0.045 * sin(2 * PI * 6 * t) * energy;
      frames.push({
        frame: f,
        phoneme: energy < 0.08 ? 'SIL' : bright > 0.55 ? 'SH' : energy > 0.55 ? 'AA' : 'OO',
        rms: Math.round(energy * 1000) / 1000,
        zcr: Math.round(bright * 1000) / 1000,
        jaw_open: clamp(energy * (0.85 - bright * 0.35) + vib),
        lip_round: clamp(energy * (1 - bright) * 0.72 + vib * 0.5),
        lip_wide: clamp(energy * bright * 0.82 - vib * 0.3),
        upper_lip_curl: clamp(energy * (0.3 + bright * 0.35)),
        tongue_lift: clamp(energy * bright * 0.78),
        cheek_puff: clamp(energy > 0.4 && bright < 0.25 ? energy * 0.55 : 0.05),
      });
    }
    return {
      source: 'wav_envelope',
      audioPath: opts.audioPath,
      sampleRate: sr,
      shapeKeys: keys,
      fps,
      totalFrames,
      lookaheadFrames: 2,
      vibratoHz: 6,
      frames,
    };
  }

  const tokens = tokenizePhonemes(opts.phrase ?? 'sakugra atelier');
  const totalFrames = Math.max(8, Math.round(fps * (opts.durationSec ?? 2.0)));
  const frames = [];
  for (let f = 0; f < totalFrames; f++) {
    const lookIdx = Math.min(totalFrames - 1, f + 2);
    const tok = tokens[Math.floor((lookIdx / totalFrames) * tokens.length) % tokens.length];
    const t = f / fps;
    const vib = 0.05 * sin(2 * PI * 6 * t);
    const isSil = tok === 'SIL';
    const isOpen = tok === 'AA' || tok === 'OH' || 'aeh'.includes(tok);
    const isRound = tok === 'OO' || tok === 'OH' || 'ouqw'.includes(tok);
    const isWide = tok === 'EE' || tok === 'SH' || tok === 'CH' || 'eiy'.includes(tok);
    const isTongue = tok === 'TH' || tok === 'SH' || tok === 'CH' || 'lnrtzds'.includes(tok);
    const isPuff = 'bpmfv'.includes(tok);
    frames.push({
      frame: f,
      phoneme: tok,
      jaw_open: isSil ? 0.04 : clamp((isOpen ? 0.72 : isRound ? 0.44 : 0.16) + vib),
      lip_round: isSil ? 0.05 : clamp((isRound ? 0.78 : 0.12) + vib * 0.5),
      lip_wide: isSil ? 0.05 : clamp((isWide ? 0.76 : 0.16) - vib * 0.4),
      upper_lip_curl: isSil ? 0.04 : clamp(isOpen ? 0.36 : isPuff ? 0.5 : 0.1),
      tongue_lift: isSil ? 0.05 : clamp(isTongue ? 0.8 : 0.12),
      cheek_puff: isSil ? 0.02 : clamp(isPuff ? 0.58 : 0.06),
    });
  }
  return { source: 'phoneme_digraph', shapeKeys: keys, fps, totalFrames, lookaheadFrames: 2, vibratoHz: 6, frames };
}

/** Inspect a live `.blend` file: returns objects, world bounding boxes, camera, lights, and RDNA 4 `<= 32` shader budget audit. */
export function runBlenderInspectScene(blendPath: string, outDir: string) {
  const probe = probeBlenderHealthSanitized();
  if (!probe.ok || !probe.blenderPath) return { ok: false, error: 'Blender binary not found on host', probe };
  if (!existsSync(blendPath)) return { ok: false, error: `Blend file not found: ${blendPath}` };
  mkdirSync(outDir, { recursive: true });
  const pyPath = join(outDir, 'sakugra_inspect_scene.py');
  const jsonOut = join(outDir, 'sakugra_inspect_result.json');
  const script = [
    'import bpy, json, mathutils',
    'scene = bpy.context.scene',
    'objs = []',
    'for o in scene.objects:',
    '    bb = [o.matrix_world @ mathutils.Vector(c) for c in o.bound_box] if o.type == "MESH" else []',
    '    aabb = {"min": [round(min(v[i] for v in bb), 4) for i in range(3)], "max": [round(max(v[i] for v in bb), 4) for i in range(3)]} if bb else None',
    '    objs.append({"name": o.name, "type": o.type, "loc": [round(x, 4) for x in o.location], "aabb": aabb, "verts": len(o.data.vertices) if o.type == "MESH" else 0})',
    'cam = scene.camera',
    'cam_info = {"name": cam.name, "loc": [round(x, 4) for x in cam.location], "lensMm": round(cam.data.lens, 2)} if cam else None',
    'mat_count = len(bpy.data.materials)',
    'node_shaders = sum(1 for m in bpy.data.materials if m.use_nodes and m.node_tree for n in m.node_tree.nodes if "BSDF" in n.type or "EMISSION" in n.type)',
    `out = {"frameRange": [scene.frame_start, scene.frame_end], "fps": scene.render.fps, "res": [scene.render.resolution_x, scene.render.resolution_y], "camera": cam_info, "objectCount": len(objs), "objects": objs[:80], "materialCount": mat_count, "shaderNodeCount": node_shaders, "rdna4SafeBudget": ${RDNA4_MAX_SHADERS_SAFE}, "shaderBudgetOk": node_shaders <= ${RDNA4_MAX_SHADERS_SAFE}}`,
    `open(${JSON.stringify(jsonOut)}, "w").write(json.dumps(out, indent=2))`,
  ].join('\n');
  writeFileSync(pyPath, `${script}\n`, 'utf8');
  const run = spawnSync(probe.blenderPath, ['-b', blendPath, '--python-exit-code', '1', '-P', pyPath], {
    env: buildSanitizedBlenderEnv(), encoding: 'utf8', timeout: 45_000,
  });
  if (run.status !== 0 || !existsSync(jsonOut)) {
    return { ok: false, error: (run.stderr || run.stdout || 'Blender inspect failed').slice(0, 600), exitCode: run.status };
  }
  const report = JSON.parse(readFileSync(jsonOut, 'utf8')) as Record<string, unknown>;
  return { ok: true, blendPath, report, ai_generated_pixels: 0 };
}

/** Execute a deterministic procedural Blender `bpy` recipe with RDNA 4 safety defaults and optional frame render. */
export function runBlenderExecRecipe(opts: {
  pythonCode: string;
  outDir: string;
  engine?: string;
  renderFrame?: number;
  width?: number;
  height?: number;
  sessionId: string;
}) {
  const probe = probeBlenderHealthSanitized();
  if (!probe.ok || !probe.blenderPath) return { ok: false, error: 'Blender binary not found on host', probe };
  mkdirSync(opts.outDir, { recursive: true });
  const pyPath = join(opts.outDir, 'sakugra_recipe.py');
  const frameOut = join(opts.outDir, 'recipe_frame.png');
  const eng = opts.engine === 'cycles_hip' || opts.engine === 'cycles_cpu' ? 'CYCLES' : 'BLENDER_EEVEE';
  const w = opts.width ?? 640, h = opts.height ?? 480;
  const prelude = [
    'import bpy, os',
    'bpy.ops.wm.read_factory_settings(use_empty=True)',
    'scene = bpy.context.scene',
    `scene.render.engine = ${JSON.stringify(eng)}`,
    'if scene.render.engine == "CYCLES":',
    '    try:',
    '        prefs = bpy.context.preferences.addons["cycles"].preferences',
    '        prefs.use_hiprt = False',
    '    except Exception: pass',
    `scene.render.resolution_x = ${w}`,
    `scene.render.resolution_y = ${h}`,
    'scene.render.image_settings.file_format = "PNG"',
    `SAKUGRA_OUT_DIR = ${JSON.stringify(opts.outDir)}`,
    '',
  ].join('\n');
  const epilogue = opts.renderFrame !== undefined
    ? `\nscene.frame_set(${Math.round(opts.renderFrame)})\nscene.render.filepath = ${JSON.stringify(frameOut)}\nbpy.ops.render.render(write_still=True)\n`
    : '\n';
  writeFileSync(pyPath, `${prelude}${opts.pythonCode}\n${epilogue}`, 'utf8');
  const run = spawnSync(probe.blenderPath, ['-b', '--python-exit-code', '1', '-P', pyPath], {
    env: buildSanitizedBlenderEnv(), encoding: 'utf8', timeout: 90_000,
  });
  if (run.status !== 0) {
    return { ok: false, error: (run.stderr || run.stdout || 'Blender recipe failed').slice(0, 700), exitCode: run.status };
  }
  let png: Uint8Array | undefined;
  let pngSha: string | undefined;
  if (existsSync(frameOut)) {
    png = new Uint8Array(readFileSync(frameOut));
    pngSha = sha256Hex(png);
    const ref = registerSessionMedia(opts.sessionId, { tool: 'sakugra_blender', mimeType: 'image/png', bytes: png, passName: 'beauty', label: 'Blender Recipe Frame' });
    emitSessionEvent(opts.sessionId, {
      type: 'tool_progress', tool: 'sakugra_blender', phase: 'recipe_rendered', progressPct: 95,
      message: `Rendered Blender recipe (${w}x${h}, sha256 ${pngSha.slice(0, 12)})`, mediaId: ref.mediaId, mediaKind: 'image/png', passName: 'beauty',
    });
  }
  return {
    ok: true, scriptPath: pyPath, outPath: png ? frameOut : undefined, png, pngSha,
    stdoutTail: (run.stdout || '').slice(-400), ai_generated_pixels: 0,
  };
}

/** Synthesize a camera-space relief normal map from beauty luminance gradients when no normal AOV PNG is provided. */
function synthesizeReliefNormalFromBeauty(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  const lum = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    const o = k * 4;
    lum[k] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
  }
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1), yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1), xp = Math.min(w - 1, x + 1);
      const gx = (lum[y * w + xp] - lum[y * w + xm]) * 3.2;
      const gy = (lum[ym * w + x] - lum[yp * w + x]) * 3.2;
      const gz = 0.65;
      const inv = 1 / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1);
      const o = (y * w + x) * 4;
      out[o] = Math.round((gx * inv * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((gy * inv * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((gz * inv * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Pipe Blender rendered AOV PNGs directly through Sakugra's 33 Style Cartridges or AOV VFX with `characterOnly` masking. */
export function runBlenderStylizeAovs(opts: {
  beautyPath: string;
  normalPath?: string;
  charMaskPath?: string;
  cartridgeId?: string;
  look?: VfxStyleLookId;
  characterOnly?: boolean;
  detail?: number;
  outDir: string;
  sessionId: string;
}) {
  if (!existsSync(opts.beautyPath)) return { ok: false, error: `beautyPath not found: ${opts.beautyPath}` };
  const beauty = decodePng(new Uint8Array(readFileSync(opts.beautyPath)));
  const normal = opts.normalPath && existsSync(opts.normalPath) ? decodePng(new Uint8Array(readFileSync(opts.normalPath))) : undefined;
  const maskImg = opts.charMaskPath && existsSync(opts.charMaskPath) ? decodePng(new Uint8Array(readFileSync(opts.charMaskPath))) : undefined;
  const { width: w, height: h } = beauty;
  const nPx = w * h;
  const effectiveNormal = normal?.rgba ?? synthesizeReliefNormalFromBeauty(beauty.rgba, w, h);

  let styledRgba: Uint8Array;
  let styleLabel: string;
  if (opts.cartridgeId) {
    const cart = resolveStyleCartridge(opts.cartridgeId) ?? STYLE_CARTRIDGE_BY_ID.dore_engraving;
    styleLabel = cart.id;
    const partIds = new Uint8Array(nPx);
    const maskedDiffuse = new Uint8Array(nPx * 4);
    for (let k = 0; k < nPx; k++) {
      const o = k * 4;
      const inChar = maskImg ? maskImg.rgba[o] > 40 : beauty.rgba[o + 3] > 20;
      partIds[k] = inChar ? 1 : 0;
      maskedDiffuse[o] = beauty.rgba[o]; maskedDiffuse[o + 1] = beauty.rgba[o + 1]; maskedDiffuse[o + 2] = beauty.rgba[o + 2];
      maskedDiffuse[o + 3] = inChar ? 255 : 0;
    }
    const res = applyStyleCartridgeToGbuffer(
      cart.id,
      { width: w, height: h, diffuseRgba: maskedDiffuse, normalRgba: effectiveNormal, partIds },
      { ground: !opts.characterOnly, grid: false, detail: opts.detail ?? 60, upscale2x: false, luma: 'auto' },
    );
    if (opts.characterOnly && maskImg) {
      styledRgba = beauty.rgba.slice();
      for (let k = 0; k < nPx; k++) {
        if (partIds[k] === 0) continue;
        const o = k * 4;
        styledRgba[o] = res.rgba[o]; styledRgba[o + 1] = res.rgba[o + 1]; styledRgba[o + 2] = res.rgba[o + 2]; styledRgba[o + 3] = 255;
      }
    } else {
      styledRgba = res.rgba;
    }
  } else {
    const look = opts.look ?? 'cel_halftone';
    styleLabel = look;
    const res = runVfxPassGraph(
      { width: w, height: h, beautyRgba: beauty.rgba, normalRgba: normal?.rgba, charMask: maskImg?.rgba },
      { passes: [{ kind: 'aov_style', look, characterOnly: opts.characterOnly === true, intensity: 0.92 }], capturePassPeels: true },
    );
    styledRgba = res.rgba;
  }

  mkdirSync(opts.outDir, { recursive: true });
  const png = encodePng(w, h, styledRgba);
  const sha = sha256Hex(png);
  const outPath = join(opts.outDir, `blender_aov_${styleLabel}_${sha.slice(0, 10)}.png`);
  writeFileSync(outPath, png);
  registerSessionMedia(opts.sessionId, { tool: 'sakugra_blender', mimeType: 'image/png', bytes: encodePng(w, h, beauty.rgba), passName: 'beauty', label: 'Blender Beauty' });
  const finalRef = registerSessionMedia(opts.sessionId, { tool: 'sakugra_blender', mimeType: 'image/png', bytes: png, passName: 'final', label: `AOV ${styleLabel}` });
  emitSessionEvent(opts.sessionId, {
    type: 'tool_progress', tool: 'sakugra_blender', phase: 'aov_stylized', progressPct: 98,
    message: `Stylized Blender AOVs with ${styleLabel} (characterOnly=${opts.characterOnly === true})`, mediaId: finalRef.mediaId, mediaKind: 'image/png', passName: 'final',
  });
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-blender-aov-${sha.slice(0, 8)}`,
    seed: 0,
    styleCartridges: opts.cartridgeId ? [styleLabel] : [],
    kernels: ['cinema-gpu/blenderOrchestrator', `stylize_aovs/${styleLabel}`],
    assets: [{ path: outPath, bytes: png.byteLength, sha256: sha, dimensions: [w, h], format: 'png' }],
  });
  return {
    ok: true, outPath, width: w, height: h, style: styleLabel, characterOnly: opts.characterOnly === true,
    png, png_sha256: sha, receipt, verified: verifyProvenanceReceipt(receipt, { [outPath]: png }).length === 0, ai_generated_pixels: 0,
  };
}
