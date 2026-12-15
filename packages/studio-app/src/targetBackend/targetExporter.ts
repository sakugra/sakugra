/**
 * Target-Aware Export Bundle Filter & Deterministic Blender 5.3 Sidecar Builder (`targetExporter.ts`).
 *
 * - `'standalone'` (default): Keeps universal PNG/GLB/boxes.json/HTML/SVG/MP4/WAV/provenance and strips
 *   all `.tres`, `.gdshader`, and `MemoryStage` sidecars.
 * - `'blender'`: Keeps universal exports, strips Godot clutter, and adds a ready-to-run zero-AI
 *   `sakugra_blender_import.py` Blender 5.3 scene/material/camera/collider loader script.
 * - `'godot'`: Retains full universal exports PLUS Godot 4 `.tres`, `.gdshader`, and `MemoryStage` sidecars.
 *
 * Pure TypeScript (zero Node/DOM imports).
 */
import {
  isSidecarAllowedForTarget,
  normalizeTargetBackend,
  TARGET_BACKEND_SPECS,
  type SakugraTargetBackend,
} from '@sakugra/contracts';

export interface TargetExportFile {
  readonly path: string;
  readonly kind?: string;
  readonly content: string | Uint8Array;
}

export interface BlenderImportScriptOptions {
  readonly sceneName?: string;
  readonly baseTonePng?: string;
  readonly normalPng?: string;
  readonly glbPath?: string;
  readonly boxesJson?: string;
  readonly fps?: number;
  readonly keyLightEnergy?: number;
}

export interface FilteredTargetBundle {
  readonly target: SakugraTargetBackend;
  readonly files: readonly TargetExportFile[];
  readonly suppressedPaths: readonly string[];
  readonly addedSidecars: readonly string[];
  readonly provenance: {
    readonly studio: 'Sakugra Atelier';
    readonly target_backend: SakugraTargetBackend;
    readonly ai_generated_pixels: 0;
    readonly diffusion_weights_loaded: false;
  };
}

function pyStr(s: string): string {
  return JSON.stringify(s);
}

/**
 * Generate a deterministic, zero-AI Blender 5.3 Python import script (`sakugra_blender_import.py`)
 * wiring Base Tone PNG, Normal PNG (`Non-Color` + `ShaderNodeNormalMap`), hitboxes/hurtboxes
 * from `boxes.json` as Empty cube colliders, or an imported `.glb` rig + Studio camera & key light.
 */
export function buildBlenderImportScript(opts: BlenderImportScriptOptions = {}): string {
  const sceneName = opts.sceneName ?? 'SakugraScene';
  const baseTonePng = opts.baseTonePng ?? 'base_tone.png';
  const normalPng = opts.normalPng ?? 'normal.png';
  const glbPath = opts.glbPath ?? 'asset.glb';
  const boxesJson = opts.boxesJson ?? 'boxes.json';
  const fps = Math.max(1, Math.round(opts.fps ?? 60));
  const keyEnergy = Number.isFinite(opts.keyLightEnergy) ? Number(opts.keyLightEnergy) : 420;

  return [
    '#!/usr/bin/env python3',
    `"""Sakugra Atelier — Blender 5.3 Scene, Material & Collider Importer (${sceneName})."""`,
    '# Zero-AI deterministic scene loader (ai_generated_pixels: 0, diffusion_weights_loaded: false).',
    'import json',
    'import math',
    'import os',
    'import bpy',
    '',
    `SCENE_NAME = ${pyStr(sceneName)}`,
    `BASE_TONE_PNG = ${pyStr(baseTonePng)}`,
    `NORMAL_PNG = ${pyStr(normalPng)}`,
    `GLB_PATH = ${pyStr(glbPath)}`,
    `BOXES_JSON = ${pyStr(boxesJson)}`,
    `FPS = ${fps}`,
    `KEY_LIGHT_ENERGY = ${keyEnergy}`,
    '',
    '',
    'def _resolve(rel_path: str) -> str:',
    '    here = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.getcwd()',
    '    return rel_path if os.path.isabs(rel_path) else os.path.join(here, rel_path)',
    '',
    '',
    'def _ensure_collection(name: str):',
    '    col = bpy.data.collections.get(name)',
    '    if col is None:',
    '        col = bpy.data.collections.new(name)',
    '        bpy.context.scene.collection.children.link(col)',
    '    return col',
    '',
    '',
    'def _build_sakugra_material(name: str, base_png: str, normal_png: str):',
    '    mat = bpy.data.materials.new(name=name)',
    '    mat.use_nodes = True',
    '    nt = mat.node_tree',
    '    nt.nodes.clear()',
    '    out = nt.nodes.new("ShaderNodeOutputMaterial")',
    '    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")',
    '    bsdf.inputs["Roughness"].default_value = 0.68',
    '    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])',
    '    if os.path.isfile(base_png):',
    '        tex = nt.nodes.new("ShaderNodeTexImage")',
    '        tex.image = bpy.data.images.load(base_png, check_existing=True)',
    '        tex.interpolation = "Closest"',
    '        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])',
    '        if "Alpha" in bsdf.inputs:',
    '            nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])',
    '    if os.path.isfile(normal_png):',
    '        ntex = nt.nodes.new("ShaderNodeTexImage")',
    '        ntex.image = bpy.data.images.load(normal_png, check_existing=True)',
    '        ntex.image.colorspace_settings.name = "Non-Color"',
    '        nmap = nt.nodes.new("ShaderNodeNormalMap")',
    '        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])',
    '        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])',
    '    return mat',
    '',
    '',
    'def _import_boxes(col, boxes_path: str):',
    '    if not os.path.isfile(boxes_path):',
    '        return 0',
    '    data = json.load(open(boxes_path, encoding="utf-8"))',
    '    entries = data if isinstance(data, list) else data.get("boxes", data.get("hitboxes", []))',
    '    count = 0',
    '    for idx, box in enumerate(entries if isinstance(entries, list) else []):',
    '        if not isinstance(box, dict):',
    '            continue',
    '        kind = str(box.get("kind") or box.get("role") or "hitbox")',
    '        emp = bpy.data.objects.new(f"Sakugra_{kind}_{idx:02d}", None)',
    '        emp.empty_display_type = "CUBE"',
    '        x = float(box.get("x", 0.0))',
    '        y = float(box.get("y", 0.0))',
    '        w = max(float(box.get("w", box.get("width", 0.2))), 0.01)',
    '        h = max(float(box.get("h", box.get("height", 0.2))), 0.01)',
    '        emp.location = (x * 0.01, 0.0, y * 0.01)',
    '        emp.scale = (w * 0.005, 0.05, h * 0.005)',
    '        col.objects.link(emp)',
    '        count += 1',
    '    return count',
    '',
    '',
    'def import_sakugra_scene():',
    '    scn = bpy.context.scene',
    '    scn.render.fps = FPS',
    '    col = _ensure_collection(SCENE_NAME)',
    '    glb_abs = _resolve(GLB_PATH)',
    '    base_abs = _resolve(BASE_TONE_PNG)',
    '    nrm_abs = _resolve(NORMAL_PNG)',
    '    mat = _build_sakugra_material(f"{SCENE_NAME}_Mat", base_abs, nrm_abs)',
    '    if os.path.isfile(glb_abs):',
    '        bpy.ops.import_scene.gltf(filepath=glb_abs)',
    '    else:',
    '        bpy.ops.mesh.primitive_plane_add(size=1.8, location=(0.0, 0.0, 0.9), rotation=(math.pi * 0.5, 0.0, 0.0))',
    '        plane = bpy.context.active_object',
    '        plane.name = f"{SCENE_NAME}_SpritePlate"',
    '        plane.data.materials.append(mat)',
    '    _import_boxes(col, _resolve(BOXES_JSON))',
    '    if bpy.data.objects.get("SakugraCamera") is None:',
    '        cd = bpy.data.cameras.new("SakugraCamera")',
    '        cd.lens = 50.0',
    '        cam = bpy.data.objects.new("SakugraCamera", cd)',
    '        cam.location = (0.0, -3.2, 1.1)',
    '        cam.rotation_euler = (math.radians(82.0), 0.0, 0.0)',
    '        col.objects.link(cam)',
    '        scn.camera = cam',
    '    if bpy.data.objects.get("SakugraKeyLight") is None:',
    '        ld = bpy.data.lights.new("SakugraKeyLight", type="AREA")',
    '        ld.energy = KEY_LIGHT_ENERGY',
    '        ld.size = 1.6',
    '        light = bpy.data.objects.new("SakugraKeyLight", ld)',
    '        light.location = (-1.8, -2.4, 2.6)',
    '        light.rotation_euler = (math.radians(52.0), 0.0, math.radians(-35.0))',
    '        col.objects.link(light)',
    '    return {"scene": SCENE_NAME, "fps": FPS, "ai_generated_pixels": 0}',
    '',
    '',
    'if __name__ == "__main__":',
    '    import_sakugra_scene()',
    '',
  ].join('\n');
}

function inferAssetPaths(files: readonly TargetExportFile[], opts?: BlenderImportScriptOptions): BlenderImportScriptOptions {
  const findBy = (pred: (low: string) => boolean): string | undefined =>
    files.find((f) => pred(f.path.replace(/\\/g, '/').toLowerCase()))?.path;
  return {
    sceneName: opts?.sceneName ?? 'SakugraScene',
    baseTonePng: opts?.baseTonePng ?? findBy((p) => p.endsWith('.png') && !p.includes('normal')) ?? 'base_tone.png',
    normalPng: opts?.normalPng ?? findBy((p) => p.endsWith('.png') && p.includes('normal')) ?? 'normal.png',
    glbPath: opts?.glbPath ?? findBy((p) => p.endsWith('.glb')) ?? 'asset.glb',
    boxesJson: opts?.boxesJson ?? findBy((p) => p.endsWith('boxes.json')) ?? 'boxes.json',
    fps: opts?.fps ?? 60,
    keyLightEnergy: opts?.keyLightEnergy ?? 420,
  };
}

/**
 * Filter an export bundle according to the active `SakugraTargetBackend`:
 * - `'standalone'`: strips `.tres`, `.gdshader`, `MemoryStage*` sidecars.
 * - `'blender'`: strips Godot sidecars and appends deterministic `sakugra_blender_import.py`.
 * - `'godot'`: preserves all universal files and Godot `.tres` / `.gdshader` / `MemoryStage` sidecars.
 */
export function filterExportBundleForTarget(
  files: readonly TargetExportFile[],
  targetInput: SakugraTargetBackend | string,
  opts?: BlenderImportScriptOptions,
): FilteredTargetBundle {
  const target = normalizeTargetBackend(targetInput);
  const spec = TARGET_BACKEND_SPECS[target];
  const kept: TargetExportFile[] = [];
  const suppressedPaths: string[] = [];
  const addedSidecars: string[] = [];

  for (const file of files) {
    if (isSidecarAllowedForTarget(file.path, target)) {
      kept.push(file);
    } else {
      suppressedPaths.push(file.path);
    }
  }

  if (spec.id === 'blender') {
    const scriptName = 'sakugra_blender_import.py';
    if (!kept.some((f) => f.path.replace(/\\/g, '/').endsWith(scriptName))) {
      kept.push({
        path: scriptName,
        kind: 'blender_import_script',
        content: buildBlenderImportScript(inferAssetPaths(kept, opts)),
      });
      addedSidecars.push(scriptName);
    }
  }

  return {
    target,
    files: kept,
    suppressedPaths,
    addedSidecars,
    provenance: {
      studio: 'Sakugra Atelier',
      target_backend: target,
      ai_generated_pixels: 0,
      diffusion_weights_loaded: false,
    },
  };
}
