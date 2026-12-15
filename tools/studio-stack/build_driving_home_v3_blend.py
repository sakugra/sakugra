"""Build & render 'Driving Home in the Rain' v3 master Blender 5.3 Cycles HIP-RT scene.

Zero-AI Law: 100% procedural/sculpted Blender 3D geometry, Cycles HIP-RT raytraced rain glass,
AgX color management, unified Sakugra multi-pass AOV graph (beauty, char_mask, remapped
char_normal, depth_mist), beat_markers.json synced VSE audio & 2.40 s mechanical wipers,
and stepped-on-twos character armatures over smooth 30 fps cameras and rain.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector

THIS_DIR = Path(__file__).resolve().parent
if str(THIS_DIR) not in sys.path:
    sys.path.insert(0, str(THIS_DIR))

from blender_pass_rig import (  # noqa: E402
    apply_stepped_on_twos,
    build_pass_graph,
    configure_cycles,
    sync_beat_markers_and_vse,
)

FPS = 30
TOTAL_FRAMES = 1020  # 34.00 s @ 30 fps
SHOT_RANGES = [
    (1, 195),     # Shot 1: Boy in rainy car backseat holding soccer ball (0.0-6.5 s)
    (196, 405),   # Shot 2: Misty dusk pitch, running boy + laughing peers (6.5-13.5 s)
    (406, 585),   # Shot 3: Stark overhead hallway, recoiling boy + looming adult (13.5-19.5 s)
    (586, 795),   # Shot 4: Front windshield, father at wheel + 2.40 s wipers (19.5-26.5 s)
    (796, 915),   # Shot 5: Empty rain-soaked night soccer field (26.5-30.5 s)
    (916, 1020),  # Shot 6: Boy in car turns calmly toward road ahead (30.5-34.0 s)
]
QA_KEYFRAMES_12 = [45, 150, 240, 345, 450, 540, 630, 740, 840, 895, 955, 1005]

CAPTIONS_ASS = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: QuietSerif,DejaVu Serif,40,&H00E8F0F6,&H00E8F0F6,&H90080A0E,&H00000000,0,0,0,0,100,100,0.6,0,1,2.2,0,2,64,64,225,1
Style: QuietItalic,DejaVu Serif,42,&H00F2F4F8,&H00F2F4F8,&H90080A0E,&H00000000,0,1,0,0,100,100,0.6,0,1,2.2,0,2,64,64,225,1
Style: QuietSmall,DejaVu Serif,34,&H00E8F0F6,&H00E8F0F6,&H90080A0E,&H00000000,0,0,0,0,100,100,0.4,0,1,2.0,0,2,58,58,215,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.90,0:00:04.75,QuietItalic,,0,0,0,,{\\fad(520,520)}"Dad, why do they tease me for trying?"
Dialogue: 0,0:00:05.75,0:00:09.25,QuietSerif,,0,0,0,,{\\fad(520,520)}Because deep down, they know\\Ntrying is the right answer.
Dialogue: 0,0:00:10.15,0:00:14.45,QuietSmall,,0,0,0,,{\\fad(520,520)}To actually try is to put yourself out in the open.\\NMost people learn early to measure themselves\\Nby how the room reacts, not by who they are becoming.
Dialogue: 0,0:00:15.55,0:00:20.15,QuietSerif,,0,0,0,,{\\fad(520,520)}When you're young, you haven't lived\\Nlong enough to see the bill come due.
Dialogue: 0,0:00:21.35,0:00:26.35,QuietSmall,,0,0,0,,{\\fad(520,520)}You don't feel what playing it cool costs you\\Nuntil you're older, living inside the habits it built.
Dialogue: 0,0:00:27.65,0:00:31.85,QuietSerif,,0,0,0,,{\\fad(520,520)}Keep trying anyway.
"""


def _mat(name: str, color=(0.2, 0.2, 0.2, 1.0), rough=0.5, metal=0.0, coat=0.0, emit=(0, 0, 0), emit_str=0.0, trans=0.0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = trans
    bsdf.inputs["IOR"].default_value = ior
    if emit_str > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emit, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emit_str
    return m


def _set_smooth(obj):
    if obj.type != "MESH":
        return
    for p in obj.data.polygons:
        p.use_smooth = True


def _add_subsurf(obj, levels=2):
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    _set_smooth(obj)


def _new_collection(name: str, parent=None):
    col = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(col)
    return col


def _link(obj, col):
    col.objects.link(obj)
    return obj


def _box(name, col, size=(1, 1, 1), loc=(0, 0, 0), rot=(0, 0, 0), mat=None, pass_index=0, bevel=0.0):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect="EDGES")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.pass_index = pass_index
    if mat:
        obj.data.materials.append(mat)
    _set_smooth(obj)
    return _link(obj, col)


def _cyl(name, col, radius=0.1, depth=1.0, segs=18, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, pass_index=0):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.pass_index = pass_index
    if mat:
        obj.data.materials.append(mat)
    _set_smooth(obj)
    return _link(obj, col)


def _sphere(name, col, radius=0.15, segs=20, rings=14, loc=(0, 0, 0), scale=(1, 1, 1), mat=None, pass_index=0):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.scale = scale
    obj.pass_index = pass_index
    if mat:
        obj.data.materials.append(mat)
    _set_smooth(obj)
    return _link(obj, col)


def _build_soccer_ball(name, col, radius=0.115, loc=(0, 0, 0)):
    """Genuine stitched 32-panel wet leather soccer ball (photoreal beauty, pass_index=0)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.pass_index = 0
    white = _mat(f"{name}_White", (0.86, 0.85, 0.82, 1.0), rough=0.22, coat=0.65)
    black = _mat(f"{name}_Black", (0.04, 0.045, 0.055, 1.0), rough=0.18, coat=0.75)
    obj.data.materials.append(white)
    obj.data.materials.append(black)
    # Assign dark pentagon patches around canonical icosahedron vertices
    phi = (1.0 + math.sqrt(5.0)) / 2.0
    ico_dirs = [
        Vector((s1 * 1, s2 * phi, 0)).normalized() for s1 in (-1, 1) for s2 in (-1, 1)
    ] + [
        Vector((0, s1 * 1, s2 * phi)).normalized() for s1 in (-1, 1) for s2 in (-1, 1)
    ] + [
        Vector((s1 * phi, 0, s2 * 1)).normalized() for s1 in (-1, 1) for s2 in (-1, 1)
    ]
    for poly in obj.data.polygons:
        c = poly.center.normalized()
        poly.material_index = 1 if max(c.dot(d) for d in ico_dirs) > 0.905 else 0
        poly.use_smooth = True
    _add_subsurf(obj, 1)
    return _link(obj, col)


def _build_humanoid_rig(name, col, height=1.35, loc=(0, 0, 0), rot_z=0.0, mat=None, pass_index=1, hoodie=True):
    """Build an anatomically proportioned, smooth-shaded rigged character with real limb bones."""
    s = height / 1.70
    mat = mat or _mat(f"{name}_Clay", (0.19, 0.21, 0.26, 1.0), rough=0.58)
    arm_data = bpy.data.armatures.new(f"{name}_ArmData")
    arm_obj = bpy.data.objects.new(f"{name}_Rig", arm_data)
    arm_obj.location = loc
    arm_obj.rotation_euler = (0.0, 0.0, rot_z)
    _link(arm_obj, col)

    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones
    specs = [
        ("pelvis", None, (0, 0, 0.88 * s), (0, 0, 1.02 * s)),
        ("spine", "pelvis", (0, 0, 1.02 * s), (0, 0, 1.38 * s)),
        ("head", "spine", (0, 0, 1.40 * s), (0, 0, 1.68 * s)),
        ("upper_arm_L", "spine", (0.20 * s, 0, 1.34 * s), (0.24 * s, 0, 1.06 * s)),
        ("lower_arm_L", "upper_arm_L", (0.24 * s, 0, 1.06 * s), (0.25 * s, -0.05 * s, 0.80 * s)),
        ("upper_arm_R", "spine", (-0.20 * s, 0, 1.34 * s), (-0.24 * s, 0, 1.06 * s)),
        ("lower_arm_R", "upper_arm_R", (-0.24 * s, 0, 1.06 * s), (-0.25 * s, -0.05 * s, 0.80 * s)),
        ("thigh_L", "pelvis", (0.10 * s, 0, 0.86 * s), (0.11 * s, 0, 0.45 * s)),
        ("shin_L", "thigh_L", (0.11 * s, 0, 0.45 * s), (0.11 * s, 0, 0.06 * s)),
        ("thigh_R", "pelvis", (-0.10 * s, 0, 0.86 * s), (-0.11 * s, 0, 0.45 * s)),
        ("shin_R", "thigh_R", (-0.11 * s, 0, 0.45 * s), (-0.11 * s, 0, 0.06 * s)),
    ]
    created = {}
    for bname, parent, hpt, tpt in specs:
        b = eb.new(bname)
        b.head = Vector(hpt)
        b.tail = Vector(tpt)
        if parent:
            b.parent = created[parent]
        created[bname] = b
    bpy.ops.object.mode_set(mode="OBJECT")

    def attach_part(pname, bone_name, shape, dims, offset, rot=(0, 0, 0)):
        if shape == "sphere":
            obj = _sphere(f"{name}_{pname}", col, radius=1.0, segs=16, rings=12, scale=dims, mat=mat, pass_index=pass_index)
        elif shape == "cyl":
            obj = _cyl(f"{name}_{pname}", col, radius=dims[0], depth=dims[1], segs=16, mat=mat, pass_index=pass_index)
        else:
            obj = _box(f"{name}_{pname}", col, size=dims, mat=mat, pass_index=pass_index, bevel=min(dims) * 0.28)
        obj.parent = arm_obj
        obj.parent_type = "BONE"
        obj.parent_bone = bone_name
        # Bone-parented child origin sits at bone tail in Blender; offset from tail back toward center
        bone_len = (Vector(dict((x[0], x[3]) for x in specs)[bone_name]) - Vector(dict((x[0], x[2]) for x in specs)[bone_name])).length
        obj.location = (offset[0], offset[1] - bone_len * 0.5, offset[2])
        obj.rotation_euler = rot
        return obj

    attach_part("pelvis", "pelvis", "sphere", (0.155 * s, 0.115 * s, 0.11 * s), (0, 0, 0))
    attach_part("torso", "spine", "box", (0.32 * s, 0.38 * s, 0.20 * s), (0, 0.02 * s, 0))
    if hoodie:
        # Subtle collapsed hood resting behind the upper back/neck (never protruding in front)
        attach_part("hood_collar", "spine", "sphere", (0.11 * s, 0.09 * s, 0.08 * s), (0, 0.16 * s, -0.09 * s))
    attach_part("head", "head", "sphere", (0.115 * s, 0.135 * s, 0.125 * s), (0, 0.02 * s, 0))
    for side in ("L", "R"):
        attach_part(f"uarm_{side}", f"upper_arm_{side}", "cyl", (0.058 * s, 0.29 * s), (0, 0, 0), (math.pi / 2, 0, 0))
        attach_part(f"larm_{side}", f"lower_arm_{side}", "cyl", (0.048 * s, 0.27 * s), (0, 0, 0), (math.pi / 2, 0, 0))
        attach_part(f"hand_{side}", f"lower_arm_{side}", "sphere", (0.045 * s, 0.065 * s, 0.032 * s), (0, 0.14 * s, 0))
        attach_part(f"thigh_{side}", f"thigh_{side}", "cyl", (0.078 * s, 0.41 * s), (0, 0, 0), (math.pi / 2, 0, 0))
        attach_part(f"shin_{side}", f"shin_{side}", "cyl", (0.062 * s, 0.39 * s), (0, 0, 0), (math.pi / 2, 0, 0))
        attach_part(f"shoe_{side}", f"shin_{side}", "box", (0.095 * s, 0.075 * s, 0.19 * s), (0, 0.20 * s, -0.05 * s))

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
    return arm_obj


def _kf_pose(arm_obj, frame: int, poses: dict[str, tuple[float, float, float]]):
    for bname, rot in poses.items():
        pb = arm_obj.pose.bones[bname]
        pb.rotation_euler = rot
        pb.keyframe_insert("rotation_euler", frame=frame)


def _add_rain_glass(name, col, loc, rot, size=(1.6, 1.0), drop_count=85):
    """Refractive wet glass pane + animated sliding 3D raindrop beads (Cycles IOR=1.333)."""
    glass_mat = _mat(f"{name}_Glass", (0.88, 0.93, 0.98, 1.0), rough=0.045, trans=0.92, ior=1.50)
    drop_mat = _mat(f"{name}_Drop", (0.94, 0.97, 1.0, 1.0), rough=0.015, trans=0.97, ior=1.333, coat=1.0)
    pane = _box(f"{name}_Pane", col, size=(size[0], 0.012, size[1]), loc=loc, rot=rot, mat=glass_mat, pass_index=0)
    drops_parent = bpy.data.objects.new(f"{name}_DropsRoot", None)
    drops_parent.location = loc
    drops_parent.rotation_euler = rot
    _link(drops_parent, col)

    mesh = bpy.data.meshes.new(f"{name}_DropsMesh")
    bm = bmesh.new()
    for i in range(drop_count):
        # Organic pseudo-random rain scatter with varied droplet diameters and stretched streaks
        h1 = math.sin(i * 127.1 + 311.7) * 43758.5453
        h2 = math.sin(i * 269.5 + 183.3) * 43758.5453
        h3 = math.sin(i * 419.2 + 73.1) * 43758.5453
        fx = ((h1 - math.floor(h1)) - 0.5) * size[0] * 0.94
        fz = ((h2 - math.floor(h2)) - 0.5) * size[1] * 0.94
        r = 0.0035 + (h3 - math.floor(h3)) * 0.0095
        elong = 1.4 + (i % 5) * 0.45
        ret = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r)
        bmesh.ops.scale(bm, vec=Vector((0.8, 0.35, elong)), verts=ret["verts"])
        bmesh.ops.translate(bm, vec=Vector((fx, -0.009, fz)), verts=ret["verts"])
    bm.to_mesh(mesh)
    bm.free()
    drops = bpy.data.objects.new(f"{name}_Drops", mesh)
    drops.data.materials.append(drop_mat)
    _set_smooth(drops)
    drops.parent = drops_parent
    _link(drops, col)
    # Slow smooth downward slide across the whole film
    drops.location = (0, 0, 0.12)
    drops.keyframe_insert("location", frame=1)
    drops.location = (0, 0, -0.22)
    drops.keyframe_insert("location", frame=TOTAL_FRAMES)
    return pane, drops_parent


def _add_light(name, col, kind="AREA", loc=(0, 0, 2), rot=(0, 0, 0), energy=100.0, color=(1, 1, 1), size=1.0):
    ld = bpy.data.lights.new(f"{name}_Data", type=kind)
    ld.energy = energy
    ld.color = color
    if kind == "AREA":
        ld.size = size
    elif kind == "POINT":
        ld.shadow_soft_size = size
    elif kind == "SPOT":
        ld.spot_size = math.radians(52)
        ld.spot_blend = 0.45
        ld.shadow_soft_size = size
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    lo.rotation_euler = rot
    return _link(lo, col)


def _aim(obj, target_vec: Vector):
    direction = target_vec - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def build_scene(out_dir: Path, beat_markers_path: Path, wav_path: Path, samples: int = 32):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = TOTAL_FRAMES
    scene.render.fps = FPS
    scene.render.resolution_x = 1080
    scene.render.resolution_y = 1920
    scene.render.resolution_percentage = 100
    scene.view_settings.look = "AgX - Medium High Contrast"

    # Moody night-rain world
    world = bpy.data.worlds.new("NightRainWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.012, 0.018, 0.032, 1.0)
    bg.inputs["Strength"].default_value = 0.7

    # Cycles mist pass setup
    world.mist_settings.start = 0.8
    world.mist_settings.depth = 22.0
    world.mist_settings.falloff = "QUADRATIC"

    # Master camera jumping cleanly between 6 distinct set islands spaced along +X
    cam_data = bpy.data.cameras.new("MasterCamData")
    cam_data.lens = 42.0
    cam_data.sensor_width = 36.0
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = 2.8
    cam_obj = bpy.data.objects.new("MasterCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    beat_data = json.loads(beat_markers_path.read_text(encoding="utf-8"))
    wiper_frames = [int(w["frame"]) + 1 for w in beat_data.get("wiperSweeps", [])]

    # =========================================================================
    # SET 1 (X = 0): RAINY CAR PASSENGER CABIN (Shots 1 & 6)
    # =========================================================================
    c1 = _new_collection("Set1_CarCabin")
    car_dark = _mat("CarInterior", (0.045, 0.052, 0.068, 1.0), rough=0.72)
    seat_fab = _mat("SeatFabric", (0.07, 0.075, 0.092, 1.0), rough=0.88)
    amber_glow = _mat("AmberBokeh", (1.0, 0.62, 0.22, 1.0), emit=(1.0, 0.58, 0.18), emit_str=16.0)
    cool_glow = _mat("CoolBokeh", (0.45, 0.72, 1.0, 1.0), emit=(0.45, 0.75, 1.0), emit_str=11.0)
    red_glow = _mat("RedBokeh", (1.0, 0.14, 0.10, 1.0), emit=(1.0, 0.12, 0.08), emit_str=12.0)

    # Cabin shell + padded passenger seat + window frame
    _box("CarRoof", c1, (1.8, 2.2, 0.08), (0, 0, 1.62), mat=car_dark)
    _box("CarFloor", c1, (1.8, 2.2, 0.08), (0, 0, 0.04), mat=car_dark)
    _box("CarBackWall", c1, (1.8, 0.10, 1.6), (0, 1.05, 0.82), mat=car_dark)
    _box("CarDoorLower", c1, (0.12, 2.2, 0.78), (-0.82, 0, 0.42), mat=car_dark)
    _box("CarPillarA", c1, (0.12, 0.14, 0.90), (-0.82, -0.78, 1.22), mat=car_dark)
    _box("CarPillarB", c1, (0.12, 0.16, 0.90), (-0.82, 0.62, 1.22), mat=car_dark)
    _box("SeatCushion", c1, (0.72, 0.65, 0.18), (-0.20, 0.25, 0.36), mat=seat_fab, bevel=0.05)
    _box("SeatBack", c1, (0.70, 0.18, 0.76), (-0.20, 0.58, 0.78), rot=(math.radians(-10), 0, 0), mat=seat_fab, bevel=0.05)
    _box("Headrest", c1, (0.34, 0.14, 0.24), (-0.20, 0.64, 1.26), mat=seat_fab, bevel=0.04)

    _add_rain_glass("SideWindow", c1, (-0.80, -0.08, 1.15), (0, 0, math.pi / 2), size=(1.35, 0.76), drop_count=95)

    # Moving streetlights outside the wet side window
    for idx, (y0, z0, gmat, r) in enumerate([
        (-2.0, 2.1, amber_glow, 0.18),
        (1.6, 1.9, amber_glow, 0.16),
        (0.2, 1.35, red_glow, 0.11),
        (-0.8, 1.65, cool_glow, 0.14),
    ]):
        orb = _sphere(f"StreetBokeh_{idx}", c1, radius=r, loc=(-4.5 - idx * 0.8, y0, z0), mat=gmat)
        orb.keyframe_insert("location", frame=1)
        orb.location.y = y0 + 7.5
        orb.keyframe_insert("location", frame=195)
        orb.location.y = y0 - 1.0
        orb.keyframe_insert("location", frame=916)
        orb.location.y = y0 + 5.0
        orb.keyframe_insert("location", frame=1020)

    # Rigged 10-year-old boy seated with soccer ball on lap
    boy_car = _build_humanoid_rig("BoyCar", c1, height=1.28, loc=(-0.22, 0.34, -0.02), rot_z=math.radians(15), pass_index=1, hoodie=True)
    _build_soccer_ball("LapSoccerBall", c1, radius=0.115, loc=(-0.24, -0.02, 0.66))

    # Shot 1: looking thoughtfully out the wet side window, both hands resting gently on soccer ball
    for fr in (1, 65, 130, 195):
        breath = 0.025 * math.sin(fr * 0.08)
        _kf_pose(boy_car, fr, {
            "pelvis": (math.radians(-8), 0, 0),
            "spine": (math.radians(12) + breath, 0, math.radians(-8)),
            "head": (math.radians(6), math.radians(-4), math.radians(-32)),
            "upper_arm_L": (math.radians(-44), 0, math.radians(-22)),
            "lower_arm_L": (math.radians(-42), 0, math.radians(-28)),
            "upper_arm_R": (math.radians(-44), 0, math.radians(22)),
            "lower_arm_R": (math.radians(-42), 0, math.radians(28)),
            "thigh_L": (math.radians(-84), 0, math.radians(6)),
            "shin_L": (math.radians(78), 0, 0),
            "thigh_R": (math.radians(-84), 0, math.radians(-6)),
            "shin_R": (math.radians(78), 0, 0),
        })
    # Shot 6: calm chin lift & silky head turn from wet window toward open road ahead
    for fr, yaw, pitch in [(916, -34, 8), (955, -14, 3), (990, 4, -2), (1020, 8, -3)]:
        _kf_pose(boy_car, fr, {
            "spine": (math.radians(9), 0, math.radians(-4)),
            "head": (math.radians(pitch), 0, math.radians(yaw)),
        })
    apply_stepped_on_twos(boy_car, step=2)

    # Sweeping passing amber streetlight + cool rain window fill inside Set 1
    sweep_l = _add_light("CarSweepAmber", c1, "AREA", (-2.6, -2.2, 2.0), energy=420, color=(1.0, 0.62, 0.25), size=1.4)
    _aim(sweep_l, Vector((-0.2, 0.2, 0.85)))
    sweep_l.keyframe_insert("location", frame=1)
    sweep_l.location = Vector((-2.6, 2.4, 2.0))
    _aim(sweep_l, Vector((-0.2, 0.2, 0.85)))
    sweep_l.keyframe_insert("location", frame=195)
    sweep_l.location = Vector((-2.6, -1.8, 2.0))
    sweep_l.keyframe_insert("location", frame=916)
    sweep_l.location = Vector((-2.6, 1.8, 2.0))
    sweep_l.keyframe_insert("location", frame=1020)
    fill1 = _add_light("CarCoolRim", c1, "AREA", (1.2, -1.2, 1.5), energy=55, color=(0.55, 0.72, 1.0), size=1.2)
    _aim(fill1, Vector((-0.2, 0.2, 0.9)))

    # =========================================================================
    # SET 2 (X = 40): MISTY DUSK WET SOCCER PITCH (Shots 2 & 5)
    # =========================================================================
    c2 = _new_collection("Set2_SoccerPitch")
    OX2 = 40.0
    wet_turf = _mat("WetTurf", (0.045, 0.085, 0.055, 1.0), rough=0.14, coat=0.9)
    chalk_line = _mat("FieldLine", (0.85, 0.88, 0.90, 1.0), rough=0.45)
    post_mat = _mat("GoalPost", (0.88, 0.90, 0.92, 1.0), rough=0.28, metal=0.6)
    flood_emit = _mat("FloodBulb", (0.95, 0.97, 1.0, 1.0), emit=(0.88, 0.94, 1.0), emit_str=45.0)

    _box("WetPitchGround", c2, (28.0, 28.0, 0.1), (OX2, 0, -0.05), mat=wet_turf)
    _box("TouchLine", c2, (22.0, 0.12, 0.01), (OX2, 2.8, 0.006), mat=chalk_line)
    # Distant goalposts + glowing stadium floodlights
    _cyl("GoalPostL", c2, 0.06, 2.4, loc=(OX2 - 2.4, 10.5, 1.2), mat=post_mat)
    _cyl("GoalPostR", c2, 0.06, 2.4, loc=(OX2 + 2.4, 10.5, 1.2), mat=post_mat)
    _cyl("GoalCrossbar", c2, 0.06, 4.9, loc=(OX2, 10.5, 2.4), rot=(0, math.pi / 2, 0), mat=post_mat)
    for sx in (-6.5, 6.5):
        _cyl(f"Tower_{sx}", c2, 0.12, 11.0, loc=(OX2 + sx, 14.0, 5.5), mat=car_dark)
        _box(f"FloodHead_{sx}", c2, (1.6, 0.25, 0.65), (OX2 + sx, 13.7, 10.8), mat=flood_emit)
        fl = _add_light(f"StadiumSpot_{sx}", c2, "SPOT", (OX2 + sx, 13.4, 10.4), energy=14000, color=(0.76, 0.86, 1.0), size=0.8)
        _aim(fl, Vector((OX2, 1.0, 0.5)))

    # Running boy with genuine 2-joint running cycle + rolling soccer ball
    boy_run = _build_humanoid_rig("BoyRunner", c2, height=1.30, loc=(OX2 - 2.6, 0.6, 0.0), rot_z=math.radians(-82), pass_index=1, hoodie=True)
    run_ball = _build_soccer_ball("PitchBall", c2, radius=0.115, loc=(OX2 - 1.7, 0.6, 0.115))
    for i in range(15):
        fr = 196 + i * 15
        phase = i * 1.45
        progress = i / 14.0
        bx = OX2 - 2.8 + progress * 5.2
        boy_run.location = (bx, 0.6, abs(math.sin(phase)) * 0.09)
        boy_run.keyframe_insert("location", frame=fr)
        run_ball.location = (bx + 0.72 + 0.12 * math.sin(phase), 0.6, 0.115)
        run_ball.rotation_euler = (0, progress * 14.0, 0)
        run_ball.keyframe_insert("location", frame=fr)
        run_ball.keyframe_insert("rotation_euler", frame=fr)
        sw = math.sin(phase)
        _kf_pose(boy_run, fr, {
            "spine": (math.radians(16), 0, math.radians(sw * 12)),
            "head": (math.radians(-8), 0, 0),
            "thigh_L": (math.radians(-42 * sw - 12), 0, 0),
            "shin_L": (math.radians(max(10, 68 * max(0, -sw) + 18)), 0, 0),
            "thigh_R": (math.radians(42 * sw - 12), 0, 0),
            "shin_R": (math.radians(max(10, 68 * max(0, sw) + 18)), 0, 0),
            "upper_arm_L": (math.radians(38 * sw), 0, 0),
            "lower_arm_L": (math.radians(-68), 0, 0),
            "upper_arm_R": (math.radians(-38 * sw), 0, 0),
            "lower_arm_R": (math.radians(-68), 0, 0),
        })
    apply_stepped_on_twos(boy_run, step=2)

    # Three taller laughing/pointing peers in midground (Shot 2 only; hidden in Shot 5)
    peers = []
    for pidx, (px, py, yaw) in enumerate([(-1.4, 4.4, 15), (0.3, 4.9, -6), (1.8, 4.3, -24)]):
        p = _build_humanoid_rig(f"Peer_{pidx}", c2, height=1.62, loc=(OX2 + px, py, 0.0), rot_z=math.radians(180 + yaw), pass_index=1, hoodie=False)
        for fr in (196, 250, 310, 370, 405):
            laugh = 0.08 * math.sin((fr + pidx * 19) * 0.18)
            _kf_pose(p, fr, {
                "spine": (math.radians(-6) + laugh, 0, math.radians(6 * math.sin(fr * 0.05 + pidx))),
                "head": (math.radians(-10) + laugh * 1.4, 0, 0),
                "upper_arm_R": (math.radians(-78 if pidx != 1 else -35), 0, math.radians(12)),
                "lower_arm_R": (math.radians(-10 if pidx != 1 else -45), 0, 0),
                "upper_arm_L": (math.radians(-18), 0, math.radians(-14)),
            })
        apply_stepped_on_twos(p, step=2)
        peers.append(p)
    # Hide runners & peers (including every child mesh!) cleanly in Shot 5 (empty wet night field)
    for actor in [boy_run, *peers]:
        for obj in [actor, *actor.children_recursive]:
            obj.hide_render = False
            obj.keyframe_insert("hide_render", frame=405)
            obj.hide_render = True
            obj.keyframe_insert("hide_render", frame=796)
    run_ball.location = (OX2, 2.1, 0.115)
    run_ball.keyframe_insert("location", frame=796)
    run_ball.keyframe_insert("location", frame=915)

    # =========================================================================
    # SET 3 (X = 80): STARK OVERHEAD HALLWAY (Shot 3: 406..585)
    # =========================================================================
    c3 = _new_collection("Set3_Hallway")
    OX3 = 80.0
    wood_floor = _mat("HallFloor", (0.11, 0.075, 0.048, 1.0), rough=0.32, coat=0.45)
    plaster = _mat("HallPlaster", (0.24, 0.21, 0.18, 1.0), rough=0.86)
    bulb_mat = _mat("HallBulb", (1.0, 0.88, 0.68, 1.0), emit=(1.0, 0.82, 0.55), emit_str=28.0)

    _box("HallFloor", c3, (3.2, 12.0, 0.1), (OX3, 0, -0.05), mat=wood_floor)
    _box("HallCeiling", c3, (3.2, 12.0, 0.1), (OX3, 0, 3.15), mat=plaster)
    _box("HallWallL", c3, (0.12, 12.0, 3.2), (OX3 - 1.45, 0, 1.55), mat=plaster)
    _box("HallWallR", c3, (0.12, 12.0, 3.2), (OX3 + 1.45, 0, 1.55), mat=plaster)
    _box("HallBackWall", c3, (3.2, 0.12, 3.2), (OX3, 5.5, 1.55), mat=plaster)
    _sphere("HallPendant", c3, 0.11, loc=(OX3, 1.1, 2.78), mat=bulb_mat)
    hspot = _add_light("HallOverhead", c3, "SPOT", (OX3, 1.1, 2.72), energy=950, color=(1.0, 0.80, 0.52), size=0.18)
    _aim(hspot, Vector((OX3, 1.1, 0.0)))

    boy_hall = _build_humanoid_rig("BoyHall", c3, height=1.26, loc=(OX3 - 0.36, 0.85, 0.0), rot_z=math.radians(-68), pass_index=1, hoodie=True)
    adult_hall = _build_humanoid_rig("AdultHall", c3, height=1.88, loc=(OX3 + 0.52, 1.25, 0.0), rot_z=math.radians(108), pass_index=1, hoodie=False)
    for fr, slump, lean, arm in [(406, 6, 8, -32), (465, 18, 22, -88), (530, 24, 26, -94), (585, 22, 20, -78)]:
        _kf_pose(boy_hall, fr, {
            "spine": (math.radians(slump), 0, 0),
            "head": (math.radians(slump * 1.3), 0, 0),
            "upper_arm_L": (math.radians(-18), 0, math.radians(-12)),
            "upper_arm_R": (math.radians(-18), 0, math.radians(12)),
        })
        _kf_pose(adult_hall, fr, {
            "spine": (math.radians(lean), 0, 0),
            "head": (math.radians(14), 0, 0),
            "upper_arm_R": (math.radians(arm), 0, math.radians(8)),
            "lower_arm_R": (math.radians(-12), 0, 0),
        })
    apply_stepped_on_twos(boy_hall, step=2)
    apply_stepped_on_twos(adult_hall, step=2)

    # =========================================================================
    # SET 4 (X = 120): FRONT WINDSHIELD + FATHER AT WHEEL + 2.40s WIPER (Shot 4: 586..795)
    # =========================================================================
    c4 = _new_collection("Set4_Windshield")
    OX4 = 120.0
    dash_mat = _mat("DashMat", (0.04, 0.045, 0.055, 1.0), rough=0.62)
    wet_road = _mat("WetRoad", (0.03, 0.035, 0.045, 1.0), rough=0.09, coat=1.0)
    dash_glow = _mat("DashGlow", (0.18, 0.52, 0.68, 1.0), emit=(0.22, 0.62, 0.78), emit_str=4.5)

    _box("WetRoadPlane", c4, (14.0, 48.0, 0.1), (OX4, 22.0, -0.55), mat=wet_road)
    _box("Dashboard", c4, (1.8, 0.65, 0.42), (OX4, 0.85, 0.62), mat=dash_mat, bevel=0.04)
    _box("ClusterGlow", c4, (0.36, 0.05, 0.14), (OX4 - 0.34, 0.62, 0.82), mat=dash_glow)
    _cyl("SteeringWheel", c4, 0.19, 0.035, loc=(OX4 - 0.34, 0.42, 0.86), rot=(math.radians(66), 0, 0), mat=dash_mat)
    _box("WindshieldHeader", c4, (2.2, 1.8, 0.32), (OX4, 0.25, 1.68), mat=dash_mat)
    _box("WindshieldPillarL", c4, (0.14, 0.14, 1.2), (OX4 - 0.88, 0.96, 1.15), mat=dash_mat)
    _box("WindshieldPillarR", c4, (0.14, 0.14, 1.2), (OX4 + 0.88, 0.96, 1.15), mat=dash_mat)
    _add_rain_glass("FrontWindshield", c4, (OX4, 1.04, 1.18), (math.radians(-24), 0, 0), size=(1.75, 0.86), drop_count=150)

    # Mechanical 3D windshield wiper blade synced strictly to beat_markers.json 2.40 s sweeps!
    wiper_pivot = bpy.data.objects.new("WiperPivot", None)
    wiper_pivot.location = (OX4 + 0.25, 1.12, 0.84)
    wiper_pivot.rotation_euler = (math.radians(-24), 0, 0)
    _link(wiper_pivot, c4)
    wiper_arm = _box("WiperBlade", c4, (0.025, 0.025, 0.72), (0, 0, 0.34), mat=car_dark)
    wiper_arm.parent = wiper_pivot
    # Keyframe crisp back-and-forth sweep centered on every beat_markers wiper frame
    wiper_pivot.rotation_euler.y = math.radians(-58)
    wiper_pivot.keyframe_insert("rotation_euler", frame=586)
    for wf in wiper_frames:
        if 560 <= wf <= 820:
            wiper_pivot.rotation_euler.y = math.radians(-58)
            wiper_pivot.keyframe_insert("rotation_euler", frame=max(586, wf - 14))
            wiper_pivot.rotation_euler.y = math.radians(46)
            wiper_pivot.keyframe_insert("rotation_euler", frame=wf)
            wiper_pivot.rotation_euler.y = math.radians(-58)
            wiper_pivot.keyframe_insert("rotation_euler", frame=min(795, wf + 18))

    # Passing night road streetlights + red taillight streaks
    for ridx in range(6):
        ry = 6.0 + ridx * 6.5
        _sphere(f"RoadAmber_{ridx}", c4, 0.22, loc=(OX4 - 2.8, ry, 3.6), mat=amber_glow)
        _sphere(f"RoadTailL_{ridx}", c4, 0.11, loc=(OX4 - 0.55, ry + 3.0, 0.48), mat=red_glow)
        _sphere(f"RoadTailR_{ridx}", c4, 0.11, loc=(OX4 + 0.55, ry + 3.0, 0.48), mat=red_glow)
    road_l = _add_light("RoadAmberBounce", c4, "AREA", (OX4 - 1.5, 4.5, 2.8), energy=340, color=(1.0, 0.62, 0.26), size=2.2)
    _aim(road_l, Vector((OX4 - 0.2, 0.4, 0.9)))

    # Father's steady rigged silhouette at the steering wheel
    dad_rig = _build_humanoid_rig("FatherDriver", c4, height=1.78, loc=(OX4 - 0.34, -0.05, -0.08), rot_z=0.0, pass_index=1, hoodie=False)
    for fr in (586, 690, 795):
        sway = 0.025 * math.sin(fr * 0.05)
        _kf_pose(dad_rig, fr, {
            "spine": (math.radians(6), sway, 0),
            "head": (math.radians(-4), 0, math.radians(4 * math.sin(fr * 0.03))),
            "upper_arm_L": (math.radians(-62), 0, math.radians(-8)),
            "lower_arm_L": (math.radians(-24), 0, math.radians(-16)),
            "upper_arm_R": (math.radians(-62), 0, math.radians(8)),
            "lower_arm_R": (math.radians(-24), 0, math.radians(16)),
        })
    apply_stepped_on_twos(dad_rig, step=2)

    # =========================================================================
    # MASTER CAMERA CHOREOGRAPHY (CONSTANT CUTS BETWEEN SHOTS, SMOOTH MOTION INSIDE)
    # =========================================================================
    cam_shots = [
        # (start_f, end_f, loc0, tgt0, loc1, tgt1, lens)
        (1, 195, (0.52, -1.15, 1.06), (-0.16, 0.18, 0.88), (0.44, -1.02, 1.04), (-0.15, 0.18, 0.86), 40.0),
        (196, 405, (OX2 - 0.4, -3.6, 1.25), (OX2 - 0.4, 1.6, 0.85), (OX2 + 1.0, -3.2, 1.20), (OX2 + 0.8, 1.8, 0.88), 38.0),
        (406, 585, (OX3 + 0.05, -2.55, 1.28), (OX3 + 0.08, 1.05, 1.02), (OX3 + 0.02, -2.15, 1.24), (OX3 + 0.05, 1.05, 0.98), 40.0),
        (586, 795, (OX4 + 0.16, -0.92, 1.22), (OX4 - 0.24, 1.10, 1.02), (OX4 + 0.10, -0.86, 1.20), (OX4 - 0.22, 1.18, 1.03), 34.0),
        (796, 915, (OX2, -2.2, 0.92), (OX2, 2.8, 0.45), (OX2, -1.2, 0.82), (OX2, 2.6, 0.36), 45.0),
        (916, 1020, (0.46, -1.06, 1.05), (-0.15, 0.18, 0.92), (0.38, -0.96, 1.06), (-0.14, 0.16, 0.94), 44.0),
    ]
    for f0, f1, l0, t0, l1, t1, lens in cam_shots:
        cam_obj.location = Vector(l0)
        _aim(cam_obj, Vector(t0))
        cam_data.lens = lens
        cam_data.dof.focus_distance = (Vector(t0) - Vector(l0)).length
        cam_obj.keyframe_insert("location", frame=f0)
        cam_obj.keyframe_insert("rotation_euler", frame=f0)
        cam_data.keyframe_insert("lens", frame=f0)
        cam_data.dof.keyframe_insert("focus_distance", frame=f0)

        cam_obj.location = Vector(l1)
        _aim(cam_obj, Vector(t1))
        cam_obj.keyframe_insert("location", frame=f1)
        cam_obj.keyframe_insert("rotation_euler", frame=f1)
        cam_data.keyframe_insert("lens", frame=f1)
        cam_data.dof.keyframe_insert("focus_distance", frame=f1)

    # Set clean hard cuts at shot boundaries (step interpolation on end-frames -> next start-frame)
    if cam_obj.animation_data and cam_obj.animation_data.action:
        end_frames = {s[1] for s in cam_shots}
        for layer in cam_obj.animation_data.action.layers:
            for strip in layer.strips:
                bag = strip.channelbag(cam_obj.animation_data.action_slot)
                if bag:
                    for fc in bag.fcurves:
                        for kp in fc.keyframe_points:
                            kp.interpolation = "CONSTANT" if int(round(kp.co.x)) in end_frames else "LINEAR"

    # Configure Cycles HIP-RT (RX 9070 XT GPU only), multi-pass graph, and VSE audio + markers
    configure_cycles(scene, samples=samples)
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.volume_bounces = 1
    scene.cycles.sample_clamp_indirect = 8.0

    passes_dir = out_dir / "passes"
    build_pass_graph(scene, passes_dir, actor_indices=(1,), lineart=False, flat=False)
    sync_beat_markers_and_vse(scene, beat_markers_path, wav_path)

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "captions.ass").write_text(CAPTIONS_ASS, encoding="utf-8", newline="\n")
    blend_path = out_dir / "driving_home_studio.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    return blend_path, passes_dir


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--beat-markers", required=True)
    ap.add_argument("--audio-wav", required=True)
    ap.add_argument("--samples", type=int, default=32)
    ap.add_argument("--mode", choices=("build", "keyframes12", "full"), default="keyframes12")
    ap.add_argument("--frame-step", type=int, default=1)
    ap.add_argument("--res-scale", type=int, default=100)
    args = ap.parse_args(argv)

    out_dir = Path(args.out_dir).resolve()
    blend_path, passes_dir = build_scene(out_dir, Path(args.beat_markers).resolve(), Path(args.audio_wav).resolve(), samples=args.samples)
    scene = bpy.context.scene
    scene.render.resolution_percentage = args.res_scale

    if args.mode == "build":
        print(f"SAVED_BLEND: {blend_path}")
        return

    if args.mode == "keyframes12":
        qa_dir = out_dir / "qa_passes"
        build_pass_graph(scene, qa_dir, actor_indices=(1,), lineart=False, flat=False)
        for fr in QA_KEYFRAMES_12:
            scene.frame_set(fr)
            bpy.ops.render.render(write_still=False)
        print(f"RENDERED_12_KEYFRAMES: {qa_dir}")
        return

    # Full sequence render
    scene.frame_start = 1
    scene.frame_end = TOTAL_FRAMES
    scene.frame_step = args.frame_step
    bpy.ops.render.render(animation=True)
    print(f"RENDERED_FULL_SEQUENCE: {passes_dir}")


if __name__ == "__main__":
    main()
