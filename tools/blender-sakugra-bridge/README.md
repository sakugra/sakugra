# Sakugra Atelier Blender 5.3 bridge

## Install and connect

For the full add-on, put both Python files in the same add-on package. From the repository root, build a Blender installation archive with this command.

```bash
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile
src = Path("tools/blender-sakugra-bridge")
with ZipFile("sakugra_bridge.zip", "w") as archive:
    archive.write(src / "sakugra_blender_bridge.py", "sakugra_bridge/__init__.py")
    archive.write(src / "sakugra_live.py", "sakugra_bridge/sakugra_live.py")
PY
```

In **Edit > Preferences > Add-ons > Install from Disk**, choose the zip and enable the bridge. Installing just the main script supports the original export workflow. Open **3D Viewport > Sidebar > Sakugra**.

1. Start the local Studio. The default Studio URL is `http://127.0.0.1:5187/api/bridge/push`. Leave Session Token blank for automatic lookup at `/api/session`, or use the panel or `SAKUGRA_STUDIO_TOKEN`. Writes use `X-Sakugra-Token`. Only HTTP or HTTPS on 127.0.0.1, localhost or ::1 is allowed. Proxies and redirects are disabled.
2. Save the blend file. Choose **Studio Export Root** to match the Studio export directory and **Capture Folder** for local stills. Use a trusted project folder. Relative imports must resolve inside the export root.
3. **Export & Push to Sakugra** sends a GLB and camera and light metadata. Enable **Live Sync** for two-way editing. Changes to the scene and playhead trigger compact state updates to `POST /api/bridge/live-state`. These include frame, fps, camera, light angles, selection, pose bone names and a state hash. Geometry changes require a new export.
4. Studio queues edits through `POST /api/bridge/command`. The add-on polls `GET /api/bridge/commands?since=N` in the background. A Blender timer applies edits on the main thread with undo checkpoints. The next poll acknowledges processed sequence numbers. Check Blender's console for failed commands. Undo restores scene edits. Files written to disk and viewport settings may persist.
5. Once Studio has a preview, click **Dock/Refresh Live Sakugra Preview**. This loads `GET /api/bridge/preview.png` into `Sakugra_Live_Preview` in an Image Editor. Refresh after changing the Studio look. **Capture Co-Work Beat** saves the current clean viewport, latest Studio preview and a numeric recipe in a new beat folder. Wait for Studio to display the desired frame before capture. The recipe excludes names, paths, URLs and tokens.

| Command | Parameters and behavior |
| --- | --- |
| `set_camera` | Y-up `position`, `target` and vertical `fov` in degrees |
| `set_lights` | `lights` array of `{az, el}` in degrees, controlling bridge suns |
| `set_frame` | Integer `frame` |
| `set_timeline_markers` | Replace markers with `markers` entries containing `name` and `frame` |
| `import_audio_track` | `relPath` to WAV, FLAC, MP3 or OGG, starting on frame 1 |
| `append_asset` | `relPath` to GLB, OBJ or a blend file containing objects |
| `set_shading_mode` | `mode` of solid, material, rendered or wireframe |
| `capture_viewport_plate` | Empty parameters, writes `viewport.png` in the capture folder |

## Asset Browser mashing

Add a trusted asset library under **Preferences > File Paths > Asset Libraries**. Mark reusable objects or collections as assets and save the source blend file. In the Asset Browser, use **Append** for editable copies or **Append (Reuse Data)** for repeated props. Drag assets into the shot, check scale and origins, then group each actor's meshes under its rig. Assign each actor a unique positive **Object Properties > Relations > Pass Index** across all its parts. Keep scenery at index 0. Use Live Sync to adjust framing and lighting before pushing the assembled GLB.

## HIP rendering, passes and beat sync

From the repository root, use the launcher with the input blend first. It selects only the Radeon RX 9070 XT HIP device and stops if unavailable. The device selection affects Cycles preferences. The default is 40 adaptive samples, fixed seed, persistent data, AgX and OpenImageDenoise with albedo and normal inputs.

```bash
source tools/env.sh
agy-run -- tools/studio-stack/blender-hip.sh shot.blend -P setup.py -a
```

Example `setup.py` for a shot with two actors and an existing Grease Pencil Line Art object follows.

```python
import sys
import bpy
sys.path.insert(0, "tools/studio-stack")
from blender_pass_rig import build_pass_graph, apply_stepped_on_twos, sync_beat_markers_and_vse

scene = bpy.context.scene
scene.render.fps, scene.render.fps_base = 30, 1.0
build_pass_graph(scene, "//passes", actor_indices=(1, 2), lineart=True)
apply_stepped_on_twos(scene.objects["Armature"], step=2)
sync_beat_markers_and_vse(scene, "beats.json", "mix.wav")
```

The first actor produces `char_mask/char_mask.0001.png`. Additional actors get indexed masks such as `char_mask_2/`. The other directories are `beauty/`, `char_normal/`, `depth_mist/` and optional `lineart/`. The graph rotates normals into camera space and encodes each component as `0.5 * n + 0.5` using Raw color management. Set the world mist range for the shot. Rebuild after switching camera objects. Enable Line Art on the Grease Pencil object before requesting its pass. For the hybrid compositor, pass `flat=True` to place `beauty.0001.png`, `char_mask.0001.png` and sibling files directly in the passes directory.

Use beat JSON such as `{"markers":[{"name":"Downbeat","frame":1},{"name":"Cut","frame":31}]}`. The helper updates named timeline markers and replaces the **Sakugra Beats** sound strip at frame 1. Only the armature's active action is stepped. Camera and rain keep their 30 fps motion while the character holds each pose for two frames.

## Headless export and checks

```bash
PYTHONHOME=/usr PATH=/usr/bin:/bin blender -b --factory-startup --python-exit-code 1 \
  -P tools/blender-sakugra-bridge/sakugra_blender_bridge.py -- \
  --demo-rig --export-glb /tmp/x1_demo.glb --clay-snapshot /tmp/x1_clay
PYTHONHOME=/usr PATH=/usr/bin:/bin blender -b --factory-startup --python-exit-code 1 \
  -P tools/studio-stack/blender_pass_smoke.py
```

For an existing shot, place the blend path after `--factory-startup` and omit `--demo-rig`. Use `--scene-json` to override the metadata destination, `--no-animations` for a still or `--push-url` for loopback upload. The `SAKUGRA_BRIDGE_RESULT` line includes the GLB SHA-256, byte count and scene counts. The accompanying `sakugra-blender-bridge/1.0` JSON records meshes, cameras, lights and zero-AI provenance.

The smoke test requires real HIP hardware by default. On a host without the card, append `-- --cpu-test` to test simulated device selection and render the test passes on CPU. This option applies only to the smoke test.
