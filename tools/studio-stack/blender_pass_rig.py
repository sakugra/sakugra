"""Blender 5.3 Cycles pass and animation helpers. Importing has no side effects."""
import json
from pathlib import Path

import bpy


def _select_hip(devices):
    matches = [d for d in devices if d.type == "HIP" and "RX 9070 XT" in d.name.upper()]
    if not matches:
        raise RuntimeError("Cycles requires a Radeon RX 9070 XT HIP device. CPU fallback disabled.")
    for device in devices:
        device.use = device == matches[0]
    return matches[0]


def configure_cycles(scene, samples=40):
    if not 32 <= samples <= 48:
        raise ValueError("Expected 32 to 48 samples")
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "HIP"
    prefs.refresh_devices()
    device = _select_hip(prefs.devices)
    scene.render.engine = "CYCLES"
    c = scene.cycles
    c.device = "GPU"
    c.samples = samples
    c.use_adaptive_sampling = True
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    c.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    c.denoising_prefilter = "ACCURATE"
    c.seed = 42
    c.use_animated_seed = False
    scene.view_settings.view_transform = "AgX"
    scene.render.use_persistent_data = True
    return device


def build_pass_graph(scene, output_dir, actor_indices=(1,), lineart=False, flat=False):
    """First pass index is the primary matte. Assign the same index to all parts of an actor."""
    indices = list(dict.fromkeys(actor_indices))
    if not indices or any(not 1 <= i <= 32767 for i in indices) or not scene.camera:
        raise ValueError("Set a scene camera and positive actor pass indices")
    layer = scene.view_layers[0]
    layer.use_pass_object_index = layer.use_pass_normal = layer.use_pass_mist = True
    layer.use_pass_grease_pencil = lineart
    scene.render.use_compositing = True
    name = "Sakugra Passes"
    effect = scene.compositor_effects.get(name) or scene.compositor_effects.new(name)
    old = effect.node_group
    tree = bpy.data.node_groups.new(name, "CompositorNodeTree")
    tree.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    effect.node_group = tree
    effect.enable_for_render = True
    if old and not old.users:
        bpy.data.node_groups.remove(old)

    def node(kind, x, y):
        n = tree.nodes.new(kind)
        n.location = (x, y)
        return n

    link = tree.links.new
    render = node("CompositorNodeRLayers", -900, 300)
    render.layer = layer.name
    passes = render.outputs
    link(passes["Image"], node("NodeGroupOutput", 0, 600).inputs[0])

    def output(label, socket, row, color=False):
        dest = node("CompositorNodeOutputFile", 300, 600 - row * 390)
        dest.label = label
        root = Path(bpy.path.abspath(str(output_dir))).resolve()
        dest.directory = str(root if flat else root / label)
        dest.file_name = ""
        dest.format.media_type = "IMAGE"
        dest.format.file_format = "PNG"
        dest.format.color_mode = "RGBA"
        dest.format.color_depth = "8"
        dest.save_as_render = color
        if not color:
            dest.format.color_management = "OVERRIDE"
            dest.format.view_settings.view_transform = "Raw"
            dest.save_as_render = True
        dest.file_output_items.new("RGBA", label + ".####")
        link(socket, dest.inputs[0])

    output("beauty", passes["Image"], 0, True)
    # Cycles' Normal pass is world space. Follow the evaluated camera, including parents.
    rotate = node("ShaderNodeVectorRotate", -620, 100)
    rotate.rotation_type = "EULER_XYZ"
    rotate.invert = True
    link(passes["Normal"], rotate.inputs[0])
    for i, axis in enumerate("XYZ"):
        driver = rotate.inputs["Rotation"].driver_add("default_value", i).driver
        driver.type = "AVERAGE"
        var = driver.variables.new()
        var.type = "TRANSFORMS"
        target = var.targets[0]
        target.id = scene.camera
        target.transform_space = "WORLD_SPACE"
        target.rotation_mode = "XYZ"
        target.transform_type = "ROT_" + axis
    normal = rotate.outputs[0]
    for i, op in enumerate(("MULTIPLY", "ADD")):
        math = node("ShaderNodeVectorMath", -390 + i * 210, 100)
        math.operation = op
        math.inputs[1].default_value = (0.5,) * 3
        link(normal, math.inputs[0])
        normal = math.outputs[0]
    output("char_normal", normal, 1)
    output("depth_mist", passes["Mist"], 2)
    for i, index in enumerate(indices):
        mask = node("CompositorNodeIDMask", -200, -550 - i * 390)
        mask.inputs["Index"].default_value = index
        mask.inputs["Anti-Alias"].default_value = True
        link(passes["Object Index"], mask.inputs[0])
        output("char_mask" if not i else f"char_mask_{index}", mask.outputs[0], i + 3)
    if lineart:
        output("lineart", passes["Grease Pencil"], len(indices) + 3, True)
    return tree


def apply_stepped_on_twos(armature_obj, step=2):
    """Hold each active action sample from frame 1, leaving other objects at scene fps."""
    if armature_obj.type != "ARMATURE" or not isinstance(step, int) or step < 1:
        raise ValueError("Expected an armature and a positive integer step")
    anim = armature_obj.animation_data
    if not anim or not anim.action:
        raise ValueError("Armature needs an active action")
    if anim.action.users > 1:
        slot = anim.action_slot.identifier
        anim.action = anim.action.copy()
        anim.action_slot = anim.action.slots[slot]
    count = 0
    for layer in anim.action.layers:
        for strip in layer.strips:
            bag = strip.channelbag(anim.action_slot)
            if not bag:
                continue
            for curve in bag.fcurves:
                mod = next((m for m in curve.modifiers if m.type == "STEPPED"), None)
                mod = mod or curve.modifiers.new("STEPPED")
                mod.frame_step = step
                mod.frame_offset = 1
                count += 1
    return count


def sync_beat_markers_and_vse(scene, beat_markers_json_path, wav_path):
    data = json.loads(Path(beat_markers_json_path).read_text(encoding="utf8"))
    if isinstance(data, dict) and "markers" in data:
        beats = [(m["name"], int(m["frame"])) for m in data["markers"]]
    elif isinstance(data, dict):
        beats = []
        for idx, item in enumerate(data.get("shotCuts", []), 1):
            beats.append((f"shot_{idx}", max(1, int(item["frame"]) + 1)))
        for idx, item in enumerate(data.get("wiperSweeps", []), 1):
            beats.append((f"wiper_{idx:02d}", max(1, int(item["frame"]) + 1)))
        for idx, item in enumerate(data.get("violinSwellPeaks", []), 1):
            beats.append((f"violin_{idx:02d}", max(1, int(item["frame"]) + 1)))
    else:
        beats = [(m["name"], int(m["frame"])) for m in data]
    wav = Path(wav_path).resolve(strict=True)
    if wav.suffix.lower() != ".wav":
        raise ValueError("Expected a WAV track")
    editor = scene.sequence_editor_create()
    name = "Sakugra Beats"
    old = editor.strips.get(name)
    channel = old.channel if old else max((s.channel for s in editor.strips), default=0) + 1
    sound = editor.strips.new_sound(name, str(wav), channel, 1)
    if old and old.type == "SOUND":
        editor.strips.remove(old)
        sound.name = name
    for label, frame in beats:
        marker = scene.timeline_markers.get(label) or scene.timeline_markers.new(label)
        marker.frame = frame
    return sound


if __name__ == "__main__":
    configure_cycles(bpy.context.scene)
