"""Run with Blender --factory-startup --python-exit-code 1. -- --cpu-test permits a test double."""
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import patch
import wave

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import blender_pass_rig as rig

scene = bpy.context.scene
try:
    device = rig.configure_cycles(scene)
except RuntimeError as error:
    if "--cpu-test" not in sys.argv or "CPU fallback disabled" not in str(error):
        raise
    print("No physical HIP device. Testing selection with simulated devices and rendering on CPU.")
    devices = [SimpleNamespace(type=kind, name=name, use=True) for kind, name in
               [("CPU", "CPU"), ("HIP", "Other"), ("HIP", "AMD Radeon RX 9070 XT")]]
    select = rig._select_hip
    with patch.object(rig, "_select_hip", lambda _: select(devices)):
        device = rig.configure_cycles(scene)
    assert [d.use for d in devices] == [False, False, True]
else:
    devices = bpy.context.preferences.addons["cycles"].preferences.devices
    assert [d for d in devices if d.use] == [device]

assert device.type == "HIP" and "RX 9070 XT" in device.name.upper()
c = scene.cycles
assert c.device == "GPU" and c.use_adaptive_sampling and 32 <= c.samples <= 48
assert c.denoiser == "OPENIMAGEDENOISE" and c.denoising_input_passes == "RGB_ALBEDO_NORMAL"
assert c.denoising_prefilter == "ACCURATE" and c.use_denoising and not c.use_animated_seed
assert scene.render.use_persistent_data and scene.view_settings.view_transform == "AgX"
if isinstance(device, SimpleNamespace):
    c.device = "CPU"
scene.render.resolution_x = scene.render.resolution_y = 32
scene.render.resolution_percentage = 100
scene.objects["Cube"].pass_index = 1
bpy.ops.object.grease_pencil_add(type="STROKE")
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    tree = rig.build_pass_graph(scene, root, [1, 2], lineart=True)
    assert [n.operation for n in tree.nodes if n.bl_idname == "ShaderNodeVectorMath"] == ["MULTIPLY", "ADD"]
    bpy.ops.render.render()
    for name in ("beauty", "char_mask", "char_mask_2", "depth_mist", "char_normal", "lineart"):
        path = root / name / f"{name}.0001.png"
        assert path.is_file(), path
    normal = bpy.data.images.load(str(root / "char_normal/char_normal.0001.png"))
    normal.colorspace_settings.name = "Non-Color"
    # The camera sees a face with negative view-space Y at this pixel.
    assert 0.05 < normal.pixels[2113] < 0.49
    bpy.ops.object.armature_add()
    actor = bpy.context.object
    for frame in (1, 4):
        actor.location.x = frame
        actor.keyframe_insert(data_path="location", frame=frame)
    assert rig.apply_stepped_on_twos(actor) == 3
    samples = []
    for frame in range(1, 5):
        scene.frame_set(frame)
        samples.append(actor.location.x)
    assert samples[0] == samples[1] != samples[2] == samples[3]
    wav = root / "silence.wav"
    with wave.open(str(wav), "wb") as out:
        out.setparams((1, 2, 48000, 0, "NONE", "NONE"))
        out.writeframes(bytes(96000))
    beats = root / "beats.json"
    beats.write_text(json.dumps({"markers": [{"name": "Beat", "frame": 3}]}))
    for _ in range(2):
        sound = rig.sync_beat_markers_and_vse(scene, beats, wav)
        assert sound.content_start == 1 and len(scene.sequence_editor.strips) == 1
        assert scene.timeline_markers["Beat"].frame == 3
print("Sakugra pass smoke passed", c.device)
