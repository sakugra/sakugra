"""Sakugra Atelier Live-Link Bridge for Blender 5.3 (Add-On + Headless CLI Exporter).

Exports deterministic zero-AI binary glTF 2.0 (.glb) assets plus camera/light
scene metadata JSON and optionally pushes to a loopback-only Sakugra Atelier
Studio instance using the X-Sakugra-Token CSRF header.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import json
import math
import os
import re
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
import zlib
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import bpy
from mathutils import Vector

bl_info = {
    "name": "Sakugra Atelier Live-Link Bridge",
    "author": "Sakugra Atelier",
    "version": (1, 0, 0),
    "blender": (5, 0, 0),
    "location": "View3D > Sidebar > Sakugra",
    "description": "Deterministic zero-AI GLB + camera/light bridge into Sakugra Atelier",
    "category": "Import-Export",
}

SCHEMA_ID = "sakugra-blender-bridge/1.0"
DEFAULT_PUSH_URL = "http://127.0.0.1:5187/api/bridge/push"
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


# Loopback calls must never be routed through http_proxy/https_proxy (would leak the session token).
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def _round_vec(values: Any, digits: int = 6) -> list[float]:
    return [round(float(v), digits) for v in values]


def validate_loopback_url(url: str) -> urllib.parse.ParseResult:
    """Validate that a push URL strictly targets a local loopback host."""
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Unsupported push URL scheme '{parsed.scheme}'; expected http or https")
    host = (parsed.hostname or "").strip("[]").lower()
    if host not in LOOPBACK_HOSTS or not re.fullmatch(
        r"(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?", parsed.netloc, re.I
    ):
        raise ValueError(f"Refusing non-loopback host '{host}'; only 127.0.0.1, localhost, or ::1 allowed")
    return parsed


def _clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _add_box_to_lists(
    verts: list[tuple[float, float, float]],
    faces: list[tuple[int, int, int]],
    weights: list[dict[str, float]],
    center: tuple[float, float, float],
    half: tuple[float, float, float],
    bone_weights: dict[str, float],
) -> None:
    cx, cy, cz = center
    hx, hy, hz = half
    base = len(verts)
    corners = [
        (cx - hx, cy - hy, cz - hz),
        (cx + hx, cy - hy, cz - hz),
        (cx + hx, cy + hy, cz - hz),
        (cx - hx, cy + hy, cz - hz),
        (cx - hx, cy - hy, cz + hz),
        (cx + hx, cy - hy, cz + hz),
        (cx + hx, cy + hy, cz + hz),
        (cx - hx, cy + hy, cz + hz),
    ]
    verts.extend(corners)
    for _ in range(8):
        weights.append(dict(bone_weights))
    quad_indices = [
        (0, 3, 2, 1),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (2, 3, 7, 6),
        (1, 2, 6, 5),
        (3, 0, 4, 7),
    ]
    for a, b, c, d in quad_indices:
        faces.append((base + a, base + b, base + c))
        faces.append((base + a, base + c, base + d))


def build_demo_rig_scene() -> None:
    """Build a deterministic rigged humanoid mesh, 12-frame action, camera, and lights."""
    _clear_scene()
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = 12
    scene.render.fps = 24

    # 1. Armature with standard humanoid joint names for parseRiggedGlb auto-rigging.
    arm_data = bpy.data.armatures.new("SakugraRigData")
    arm_obj = bpy.data.objects.new("SakugraRig", arm_data)
    scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    bones_spec = [
        ("spine", None, (0.0, 0.0, 0.65), (0.0, 0.0, 1.25)),
        ("neck", "spine", (0.0, 0.0, 1.25), (0.0, 0.0, 1.40)),
        ("head", "neck", (0.0, 0.0, 1.40), (0.0, 0.0, 1.72)),
        ("rightHand", "spine", (-0.28, 0.0, 1.18), (-0.70, 0.0, 1.18)),
        ("leftHand", "spine", (0.28, 0.0, 1.18), (0.70, 0.0, 1.18)),
    ]
    edit_bones = arm_data.edit_bones
    created_bones: dict[str, Any] = {}
    for bname, parent_name, head_pt, tail_pt in bones_spec:
        eb = edit_bones.new(bname)
        eb.head = Vector(head_pt)
        eb.tail = Vector(tail_pt)
        if parent_name:
            eb.parent = created_bones[parent_name]
        created_bones[bname] = eb

    bpy.ops.object.mode_set(mode="OBJECT")

    # 2. Clean triangulated humanoid mesh bound to the bone vertex groups.
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    vert_weights: list[dict[str, float]] = []

    parts = [
        ((0.0, 0.0, 0.95), (0.20, 0.12, 0.30), {"spine": 1.0}),
        ((-0.11, 0.0, 0.33), (0.08, 0.09, 0.32), {"spine": 1.0}),
        ((0.11, 0.0, 0.33), (0.08, 0.09, 0.32), {"spine": 1.0}),
        ((0.0, 0.0, 1.32), (0.07, 0.07, 0.08), {"neck": 0.7, "spine": 0.3}),
        ((0.0, 0.0, 1.56), (0.13, 0.14, 0.16), {"head": 1.0}),
        ((-0.48, 0.0, 1.16), (0.22, 0.07, 0.07), {"rightHand": 0.85, "spine": 0.15}),
        ((0.48, 0.0, 1.16), (0.22, 0.07, 0.07), {"leftHand": 0.85, "spine": 0.15}),
    ]
    for center, half, bw in parts:
        _add_box_to_lists(verts, faces, vert_weights, center, half, bw)

    mesh_data = bpy.data.meshes.new("SakugraHeroMesh")
    mesh_data.from_pydata(verts, [], faces)
    mesh_data.update()

    mat = bpy.data.materials.new("SakugraClayTone")
    if bpy.app.version < (5, 0, 0) and not mat.use_nodes:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.78, 0.76, 0.72, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.65
    mesh_data.materials.append(mat)

    mesh_obj = bpy.data.objects.new("SakugraHero", mesh_data)
    scene.collection.objects.link(mesh_obj)
    mesh_obj.parent = arm_obj

    for bname, _, _, _ in bones_spec:
        mesh_obj.vertex_groups.new(name=bname)
    for v_idx, wmap in enumerate(vert_weights):
        for bname, weight in wmap.items():
            mesh_obj.vertex_groups[bname].add([v_idx], weight, "REPLACE")

    arm_mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj

    # 3. 12-frame keyframed pose action (looping frames 1..12).
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")
    keyframes = [
        (1, 0.0, 0.0, 0.0),
        (4, 0.12, 0.42, -0.35),
        (7, 0.0, -0.25, 0.28),
        (10, -0.10, 0.18, -0.18),
        (12, 0.0, 0.0, 0.0),
    ]
    for frame, spine_z, r_y, l_y in keyframes:
        scene.frame_set(frame)
        bone_rots = {
            "spine": (0.05 * math.sin(frame), 0.0, spine_z),
            "head": (0.0, 0.0, -spine_z * 0.5),
            "rightHand": (0.0, r_y, 0.25 * r_y),
            "leftHand": (0.0, l_y, -0.25 * l_y),
        }
        for bname, rot in bone_rots.items():
            pb = arm_obj.pose.bones[bname]
            pb.rotation_mode = "XYZ"
            pb.rotation_euler = rot
            pb.keyframe_insert(data_path="rotation_euler", frame=frame)

    bpy.ops.object.mode_set(mode="OBJECT")
    scene.frame_set(1)

    # 4. Deterministic camera aimed at character chest/center.
    cam_data = bpy.data.cameras.new("SakugraHeroCamData")
    cam_data.lens = 50.0
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.1
    cam_data.clip_end = 100.0
    cam_obj = bpy.data.objects.new("SakugraHeroCam", cam_data)
    cam_obj.location = Vector((0.0, -3.5, 1.15))
    direction = Vector((0.0, 0.0, 0.95)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # 5. Deterministic key Sun + rim Area lights.
    sun_data = bpy.data.lights.new("SakugraKeyLightData", type="SUN")
    sun_data.energy = 3.0
    sun_data.color = (1.0, 0.96, 0.90)
    sun_obj = bpy.data.objects.new("SakugraKeyLight", sun_data)
    sun_obj.location = Vector((2.2, -2.5, 4.0))
    sun_obj.rotation_euler = (Vector((0.0, 0.0, 0.9)) - sun_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(sun_obj)

    area_data = bpy.data.lights.new("SakugraRimLightData", type="AREA")
    area_data.energy = 120.0
    area_data.color = (0.82, 0.90, 1.0)
    area_obj = bpy.data.objects.new("SakugraRimLight", area_data)
    area_obj.location = Vector((-1.8, 2.6, 2.4))
    area_obj.rotation_euler = (Vector((0.0, 0.0, 1.0)) - area_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(area_obj)


def _export_glb_with_supported_kwargs(out_glb: Path, include_animations: bool = True) -> None:
    supported = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    desired: dict[str, Any] = {
        "filepath": str(out_glb),
        "export_format": "GLB",
        "export_yup": True,
        "export_animations": include_animations,
        "export_skins": True,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_cameras": True,
        "export_lights": True,
        "export_apply": False,
    }
    kwargs = {k: v for k, v in desired.items() if k in supported}
    res = bpy.ops.export_scene.gltf(**kwargs)
    if "FINISHED" not in res:
        raise RuntimeError(f"Blender glTF export did not finish cleanly: {res}")


def collect_scene_metadata(out_glb: Path, glb_bytes: int, glb_sha256: str) -> dict[str, Any]:
    """Collect deterministic mesh, camera, light, and zero-AI provenance metadata."""
    scene = bpy.context.scene
    meshes: list[dict[str, Any]] = []
    cameras: list[dict[str, Any]] = []
    lights: list[dict[str, Any]] = []

    for obj in sorted(scene.objects, key=lambda o: o.name):
        if obj.type == "MESH":
            arm_names = [m.object.name for m in obj.modifiers if m.type == "ARMATURE" and m.object is not None]
            meshes.append(
                {
                    "name": obj.name,
                    "vertices": len(obj.data.vertices),
                    "polygons": len(obj.data.polygons),
                    "rigged": bool(arm_names),
                    "armature": arm_names[0] if arm_names else None,
                }
            )
        elif obj.type == "CAMERA":
            cam = obj.data
            fov_deg = round(math.degrees(float(cam.angle)), 4) if cam.type == "PERSP" else 0.0
            cameras.append(
                {
                    "name": obj.name,
                    "location": _round_vec(obj.location),
                    "rotation_euler": _round_vec(obj.rotation_euler),
                    "lens_mm": round(float(cam.lens), 4),
                    "sensor_width_mm": round(float(cam.sensor_width), 4),
                    "clip_start": round(float(cam.clip_start), 4),
                    "clip_end": round(float(cam.clip_end), 4),
                    "fov_deg": fov_deg,
                }
            )
        elif obj.type == "LIGHT":
            lgt = obj.data
            lights.append(
                {
                    "name": obj.name,
                    "type": str(lgt.type),
                    "energy": round(float(lgt.energy), 4),
                    "color_rgb": _round_vec(lgt.color, 4),
                    "location": _round_vec(obj.location),
                    "rotation_euler": _round_vec(obj.rotation_euler),
                }
            )

    return {
        "schema": SCHEMA_ID,
        "blender_version": bpy.app.version_string,
        "glb_path": out_glb.as_posix(),
        "glb_bytes": glb_bytes,
        "glb_sha256": glb_sha256,
        "meshes": meshes,
        "cameras": cameras,
        "lights": lights,
        "ai_generated_pixels": 0,
        "ai_generated_samples": 0,
        "zero_ai_attestation": {
            "ai_generated_pixels": 0,
            "ai_generated_samples": 0,
            "deterministic_export": True,
            "source": "blender-sakugra-bridge",
        },
    }


def _to_yup(v: Any) -> Vector:
    # Blender Z-up -> glTF/Studio Y-up, matching export_yup=True.
    return Vector((v[0], v[2], -v[1]))


def compute_camera_and_light(all_lights: list[dict[str, Any]] | None = None) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Studio camera {position, target, fov (vertical deg)} and key light {az, el} in Y-up space.

    Camera = scene.camera, else first CAMERA by name. Key light = strongest SUN (else strongest light),
    ties broken by name. az = atan2(x, z) and el = asin(y) of the unit direction toward the light.
    """
    scene = bpy.context.scene
    objs = sorted(scene.objects, key=lambda o: o.name)
    meshes = [o for o in objs if o.type == "MESH"]
    center = sum(
        (o.matrix_world @ (sum((Vector(c) for c in o.bound_box), Vector()) / 8.0) for o in meshes), Vector()
    ) / max(1, len(meshes))

    camera: dict[str, Any] | None = None
    cam_obj = scene.camera if scene.camera is not None and scene.camera.type == "CAMERA" else None
    cam_obj = cam_obj or next((o for o in objs if o.type == "CAMERA"), None)
    if cam_obj is not None and cam_obj.data.type == "PERSP":
        cam, mw, render = cam_obj.data, cam_obj.matrix_world, scene.render
        pos = mw.translation.copy()
        fwd = (mw.to_3x3() @ Vector((0.0, 0.0, -1.0))).normalized()
        dist = max(0.1, (center - pos).dot(fwd))
        aspect = (render.resolution_x * render.pixel_aspect_x) / max(1e-6, render.resolution_y * render.pixel_aspect_y)
        half_w = math.tan(float(cam.angle_x) / 2.0)
        if cam.sensor_fit == "VERTICAL":
            half_v = math.tan(float(cam.angle_y) / 2.0)
        elif cam.sensor_fit == "AUTO" and aspect < 1.0:
            half_v = half_w
        else:
            half_v = half_w / aspect
        camera = {
            "position": _round_vec(_to_yup(pos)),
            "target": _round_vec(_to_yup(pos + fwd * dist)),
            "fov": round(min(150.0, max(10.0, math.degrees(2.0 * math.atan(half_v)))), 4),
        }

    light: dict[str, Any] | None = None
    lights = [o for o in objs if o.type == "LIGHT"]
    if lights:
        key = max(lights, key=lambda o: (o.data.type == "SUN", float(o.data.energy)))
        lights.remove(key)
        lights.insert(0, key)
    for key in lights[:16 if all_lights is not None else 1]:
        if key.data.type == "POINT":
            toward = key.matrix_world.translation - center
        else:
            toward = key.matrix_world.to_3x3() @ Vector((0.0, 0.0, 1.0))
        d = _to_yup(toward.normalized() if toward.length > 1e-9 else Vector((0.0, 0.0, 1.0)))
        light = {
            "az": round(math.degrees(math.atan2(d.x, d.z)), 4),
            "el": round(math.degrees(math.asin(max(-1.0, min(1.0, d.y)))), 4),
        }
        if all_lights is not None:
            all_lights.append(light)
    return camera, all_lights[0] if all_lights else light


def fetch_session_token(push_url: str) -> str:
    """GET <origin>/api/session from a validated loopback Studio and return its X-Sakugra-Token."""
    parsed = validate_loopback_url(push_url)
    session_url = parsed._replace(path="/api/session", params="", query="", fragment="").geturl()
    with _LOOPBACK_OPENER.open(urllib.request.Request(session_url, method="GET"), timeout=5.0) as resp:
        data = json.loads(resp.read(65536).decode("utf-8"))
    token = data.get("token") if isinstance(data, dict) else None
    if not isinstance(token, str) or not token.strip():
        raise RuntimeError(f"Studio session at {session_url} returned no token")
    return token.strip()


def push_to_loopback_studio(
    push_url: str,
    glb_raw: bytes,
    glb_sha256: str,
    scene_meta: dict[str, Any],
    token: str | None = None,
) -> dict[str, Any]:
    """POST the canonical Studio bridge payload strictly to a loopback Studio endpoint."""
    validate_loopback_url(push_url)
    camera, light = compute_camera_and_light()
    payload: dict[str, Any] = {
        "name": Path(scene_meta["glb_path"]).stem[:80] or "blender_push",
        "format": "glb",
        "dataBase64": base64.b64encode(glb_raw).decode("ascii"),
        "blenderVersion": bpy.app.version_string,
        "schema": SCHEMA_ID,
        "glbSha256": glb_sha256,
        "ai_generated_pixels": 0,
    }
    if camera is not None:
        payload["camera"] = camera
    if light is not None:
        payload["light"] = light
    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    effective_token = (token or os.environ.get("SAKUGRA_STUDIO_TOKEN", "")).strip() or fetch_session_token(push_url)
    headers["X-Sakugra-Token"] = effective_token

    req = urllib.request.Request(push_url, data=body, headers=headers, method="POST")
    with _LOOPBACK_OPENER.open(req, timeout=5.0) as resp:
        raw_reply = resp.read().decode("utf-8", errors="replace")
        return {"status": resp.status, "body": raw_reply}


def export_scene(
    out_glb: Path,
    scene_json_path: Path | None = None,
    *,
    include_animations: bool = True,
    push_url: str | None = None,
    token: str | None = None,
) -> dict[str, Any]:
    """Export active Blender scene to .glb + .scene.json and optionally push over loopback."""
    mesh_objects = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objects:
        raise RuntimeError("Active Blender scene contains no MESH object to export")

    resolved_glb = out_glb.resolve()
    resolved_glb.parent.mkdir(parents=True, exist_ok=True)
    resolved_json = (scene_json_path if scene_json_path is not None else Path(f"{resolved_glb}.scene.json")).resolve()
    resolved_json.parent.mkdir(parents=True, exist_ok=True)

    if push_url:
        validate_loopback_url(push_url)

    _export_glb_with_supported_kwargs(resolved_glb, include_animations=include_animations)
    glb_raw = resolved_glb.read_bytes()
    glb_sha256 = hashlib.sha256(glb_raw).hexdigest()

    scene_meta = collect_scene_metadata(resolved_glb, len(glb_raw), glb_sha256)
    resolved_json.write_text(json.dumps(scene_meta, indent=2) + "\n", encoding="utf-8", newline="\n")

    push_result: dict[str, Any] | None = None
    if push_url:
        push_result = push_to_loopback_studio(push_url, glb_raw, glb_sha256, scene_meta, token=token)

    return {
        "ok": True,
        "schema": SCHEMA_ID,
        "glb_path": resolved_glb.as_posix(),
        "scene_json_path": resolved_json.as_posix(),
        "glb_bytes": len(glb_raw),
        "glb_sha256": glb_sha256,
        "meshes": len(scene_meta["meshes"]),
        "cameras": len(scene_meta["cameras"]),
        "lights": len(scene_meta["lights"]),
        "pushed": bool(push_result is not None),
        "push_status": push_result["status"] if push_result else None,
        "ai_generated_pixels": 0,
    }


# Read-only 3-angle clay silhouette self-check. Fixed allowlist only: no caller-supplied code, cameras,
# materials or render settings. Meshes are read through the evaluated depsgraph (to_mesh/to_mesh_clear),
# so user materials, modifiers and scene state are never modified.
ALLOWED_CLAY_ANGLES = ("front", "three_quarter", "profile")
CLAY_ANGLE_AZIMUTH_DEG = {"front": 0.0, "three_quarter": 35.0, "profile": 90.0}
ALLOWED_CLAY_RESOLUTIONS = (64, 128, 256, 512)
CLAY_MAX_TRIANGLES = 200_000
CLAY_INK = 0x14
CLAY_PAPER = 0xF7


def _gray_png(width: int, height: int, pixels: bytes) -> bytes:
    """Minimal deterministic 8-bit grayscale PNG (no timestamps, fixed zlib level)."""

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + pixels[y * width : (y + 1) * width] for y in range(height))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def _clay_world_triangles() -> list[tuple[tuple[float, float, float], ...]]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    tris: list[tuple[tuple[float, float, float], ...]] = []
    for obj in sorted(bpy.context.scene.objects, key=lambda o: o.name):
        if obj.type != "MESH" or not obj.visible_get():
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        try:
            mesh.calc_loop_triangles()
            mw = eval_obj.matrix_world
            world = [tuple(mw @ v.co) for v in mesh.vertices]
            for lt in mesh.loop_triangles:
                a, b, c = lt.vertices
                tris.append((world[a], world[b], world[c]))
                if len(tris) > CLAY_MAX_TRIANGLES:
                    raise RuntimeError(f"Clay snapshot refused: more than {CLAY_MAX_TRIANGLES} triangles")
        finally:
            eval_obj.to_mesh_clear()
    return tris


def capture_clay_turntable_3angle(
    out_dir: Path | None = None,
    *,
    angles: tuple[str, ...] = ALLOWED_CLAY_ANGLES,
    resolution: int = 256,
) -> dict[str, Any]:
    """Orthographic clay silhouettes of every visible mesh from fixed azimuths (front 0, three_quarter 35, profile 90 deg).

    Pure read-only rasterization (no render engine, no material override, no scene mutation). Returns per-angle
    coverage, pixel bbox and mask SHA-256; with `out_dir`, also writes `clay_<angle>.png` (#141311 on #F7F7F7 gray).
    """
    bad = [a for a in angles if a not in ALLOWED_CLAY_ANGLES]
    if bad or not angles:
        raise ValueError(f"Clay angles must be drawn from {ALLOWED_CLAY_ANGLES}; got {list(angles)}")
    if resolution not in ALLOWED_CLAY_RESOLUTIONS:
        raise ValueError(f"Clay resolution must be one of {ALLOWED_CLAY_RESOLUTIONS}")
    tris = _clay_world_triangles()
    if not tris:
        raise RuntimeError("Active Blender scene contains no visible MESH triangles for a clay snapshot")

    pts = [p for t in tris for p in t]
    lo = [min(p[i] for p in pts) for i in range(3)]
    hi = [max(p[i] for p in pts) for i in range(3)]
    center = [(lo[i] + hi[i]) / 2.0 for i in range(3)]
    radius = max(math.dist(p, center) for p in pts) * 1.05 or 1.0
    n = resolution
    scale = n / (2.0 * radius)

    resolved = out_dir.resolve() if out_dir is not None else None
    if resolved is not None:
        resolved.mkdir(parents=True, exist_ok=True)

    shots: list[dict[str, Any]] = []
    for angle in angles:
        az = math.radians(CLAY_ANGLE_AZIMUTH_DEG[angle])
        rx, ry = math.cos(az), math.sin(az)  # screen-right axis; camera sits at (sin az, -cos az) looking in
        mask = bytearray(n * n)

        def to_px(p: tuple[float, float, float]) -> tuple[float, float]:
            u = (p[0] - center[0]) * rx + (p[1] - center[1]) * ry
            v = p[2] - center[2]
            return (u * scale + n / 2.0, n / 2.0 - v * scale)

        for tri in tris:
            (x0, y0), (x1, y1), (x2, y2) = (to_px(p) for p in tri)
            area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
            if area == 0.0:
                continue
            sgn = 1.0 if area > 0 else -1.0
            bx0, bx1 = max(0, int(math.floor(min(x0, x1, x2)))), min(n - 1, int(math.ceil(max(x0, x1, x2))))
            by0, by1 = max(0, int(math.floor(min(y0, y1, y2)))), min(n - 1, int(math.ceil(max(y0, y1, y2))))
            for py in range(by0, by1 + 1):
                cy = py + 0.5
                row = py * n
                for px in range(bx0, bx1 + 1):
                    if mask[row + px]:
                        continue
                    cx = px + 0.5
                    w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * sgn
                    w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * sgn
                    w2 = ((x0 - cx) * (y1 - cy) - (x1 - cx) * (y0 - cy)) * sgn
                    if w0 >= 0 and w1 >= 0 and w2 >= 0:
                        mask[row + px] = 1

        filled = [i for i, m in enumerate(mask) if m]
        xs = [i % n for i in filled]
        ys = [i // n for i in filled]
        gray = bytes(CLAY_INK if m else CLAY_PAPER for m in mask)
        shot: dict[str, Any] = {
            "angle": angle,
            "azimuth_deg": CLAY_ANGLE_AZIMUTH_DEG[angle],
            "resolution": n,
            "coverage": round(len(filled) / float(n * n), 6),
            "bbox_px": [min(xs), min(ys), max(xs), max(ys)] if filled else None,
            "mask_sha256": hashlib.sha256(bytes(mask)).hexdigest(),
            "png_path": None,
        }
        if resolved is not None:
            png_path = resolved / f"clay_{angle}.png"
            png_path.write_bytes(_gray_png(n, n, gray))
            shot["png_path"] = png_path.as_posix()
        shots.append(shot)

    return {
        "schema": "sakugra-clay-3angle/1.0",
        "read_only": True,
        "triangles": len(tris),
        "radius": round(radius, 6),
        "shots": shots,
        "ai_generated_pixels": 0,
    }


# Load the adjacent module without adding a project directory to Blender's import path.
_live_path = Path(__file__).with_name("sakugra_live.py")
_live = None
if _live_path.is_file():
    _spec = importlib.util.spec_from_file_location("sakugra_live", _live_path)
    _live = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_live)


class SakugraBridgeProperties(bpy.types.PropertyGroup):
    live_sync: bpy.props.BoolProperty(name="Live Sync", default=False, options={"SKIP_SAVE"})
    export_root: bpy.props.StringProperty(name="Studio Export Root", subtype="DIR_PATH")
    capture_dir: bpy.props.StringProperty(name="Capture Folder", subtype="DIR_PATH", default="//cowork/")
    export_path: bpy.props.StringProperty(  # type: ignore[valid-type]
        name="Export GLB",
        description="Destination path for deterministic .glb export",
        subtype="FILE_PATH",
        default="//sakugra_bridge_export.glb",
    )
    push_url: bpy.props.StringProperty(  # type: ignore[valid-type]
        name="Studio URL",
        description="Loopback-only Sakugra Atelier bridge URL",
        default=DEFAULT_PUSH_URL,
    )
    session_token: bpy.props.StringProperty(  # type: ignore[valid-type]
        name="Session Token",
        description="Optional X-Sakugra-Token; blank auto-fetches it from the loopback Studio /api/session",
        subtype="PASSWORD", options={"SKIP_SAVE"},
        default="",
    )
    include_animations: bpy.props.BoolProperty(  # type: ignore[valid-type]
        name="Include Animations",
        description="Export armature actions and keyframed transforms",
        default=True,
    )


class SAKUGRA_OT_export_and_push(bpy.types.Operator):
    bl_idname = "sakugra.export_and_push"
    bl_label = "Export & Push to Sakugra"
    bl_description = "Export deterministic zero-AI .glb + .scene.json and optionally push to loopback Studio"

    def execute(self, context: Any) -> set[str]:
        props = context.scene.sakugra_bridge
        raw_path = bpy.path.abspath(props.export_path or "//sakugra_bridge_export.glb")
        out_glb = Path(raw_path)
        if out_glb.suffix.lower() != ".glb":
            out_glb = out_glb.with_suffix(".glb")
        push_url = props.push_url.strip() or None
        token = props.session_token.strip() or None
        try:
            summary = export_scene(
                out_glb,
                include_animations=bool(props.include_animations),
                push_url=push_url,
                token=token,
            )
        except Exception as exc:
            self.report({"ERROR"}, f"Sakugra bridge failed: {exc}")
            return {"CANCELLED"}
        self.report({"INFO"}, f"Exported {summary['glb_bytes']} bytes (0 AI px)")
        return {"FINISHED"}


class SAKUGRA_PT_bridge_panel(bpy.types.Panel):
    bl_label = "Sakugra Live-Link"
    bl_idname = "SAKUGRA_PT_bridge_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Sakugra"

    def draw(self, context: Any) -> None:
        layout = self.layout
        props = context.scene.sakugra_bridge
        layout.label(text="Zero-AI Status: 0 AI pixels", icon="CHECKMARK")
        layout.prop(props, "export_path")
        layout.prop(props, "push_url")
        layout.prop(props, "session_token")
        layout.prop(props, "include_animations")
        layout.operator("sakugra.export_and_push", icon="EXPORT")
        if _live:
            layout.prop(props, "export_root")
            layout.prop(props, "capture_dir")
            layout.prop(props, "live_sync")
            layout.operator("sakugra.preview")
            layout.operator("sakugra.capture_beat")
        else:
            layout.label(text="Install sakugra_live.py for Live Sync")


_CLASSES = (
    SakugraBridgeProperties,
    SAKUGRA_OT_export_and_push,
    *((_live.SAKUGRA_OT_preview, _live.SAKUGRA_OT_beat) if _live else ()),
    SAKUGRA_PT_bridge_panel,
)


def register() -> None:
    for cls in _CLASSES:
        if not getattr(cls, "is_registered", False):
            bpy.utils.register_class(cls)
    if not hasattr(bpy.types.Scene, "sakugra_bridge"):
        bpy.types.Scene.sakugra_bridge = bpy.props.PointerProperty(type=SakugraBridgeProperties)

    if _live:
        _live.install(SimpleNamespace(
            compute_camera_and_light=compute_camera_and_light,
            validate_loopback_url=validate_loopback_url,
            fetch_session_token=fetch_session_token,
            opener=_LOOPBACK_OPENER,
        ))


def unregister() -> None:
    if _live:
        _live.uninstall()
    if hasattr(bpy.types.Scene, "sakugra_bridge"):
        del bpy.types.Scene.sakugra_bridge
    for cls in reversed(_CLASSES):
        if getattr(cls, "is_registered", False):
            bpy.utils.unregister_class(cls)


def _extract_cli_argv(argv: list[str]) -> list[str]:
    if "--" not in argv:
        return []
    return argv[argv.index("--") + 1 :]


def _run_cli(cli_args: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Sakugra Atelier headless Blender 5.3 exporter")
    parser.add_argument("--export-glb", default=None, help="Output .glb path")
    parser.add_argument("--clay-snapshot", default=None, help="Write read-only 3-angle clay silhouettes into this dir")
    parser.add_argument("--clay-resolution", type=int, default=256, choices=ALLOWED_CLAY_RESOLUTIONS)
    parser.add_argument("--scene-json", default=None, help="Output .scene.json path")
    parser.add_argument("--demo-rig", action="store_true", help="Build procedural humanoid rig + 12-frame clip")
    parser.add_argument("--push-url", default=None, help="Loopback Studio bridge URL")
    parser.add_argument("--token", default=None, help="X-Sakugra-Token (default: $SAKUGRA_STUDIO_TOKEN, else GET /api/session)")
    parser.add_argument("--no-animations", action="store_true", help="Omit animation export")
    args = parser.parse_args(cli_args)
    if not args.export_glb and not args.clay_snapshot:
        parser.error("one of --export-glb or --clay-snapshot is required")

    if args.push_url:
        validate_loopback_url(args.push_url)

    if args.demo_rig:
        build_demo_rig_scene()

    if args.clay_snapshot:
        clay = capture_clay_turntable_3angle(Path(args.clay_snapshot), resolution=args.clay_resolution)
        print(f"SAKUGRA_CLAY_RESULT: {json.dumps(clay, separators=(',', ':'))}")
        if not args.export_glb:
            return 0

    out_glb = Path(args.export_glb)
    scene_json = Path(args.scene_json) if args.scene_json else None
    summary = export_scene(
        out_glb,
        scene_json,
        include_animations=not args.no_animations,
        push_url=args.push_url,
        token=args.token,
    )
    print(f"SAKUGRA_BRIDGE_RESULT: {json.dumps(summary, separators=(',', ':'))}")
    return 0


if __name__ == "__main__":
    register()
    cli_argv = _extract_cli_argv(sys.argv)
    if cli_argv:
        try:
            sys.exit(_run_cli(cli_argv))
        except Exception as err:
            print(f"SAKUGRA_BRIDGE_ERROR: {err}", file=sys.stderr)
            sys.exit(1)
