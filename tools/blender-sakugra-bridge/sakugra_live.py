"""Live co-work. Only immutable request data crosses from Blender to the HTTP worker."""
from collections import deque
import hashlib
import json
import math
import os
from pathlib import Path
import queue
import re
import tempfile
import threading
import time
import urllib.request

import bpy
from mathutils import Matrix, Vector


def snapshot():
    ctx = bpy.context
    scene = ctx.scene
    lights = []
    camera, _ = bridge.compute_camera_and_light(lights)

    def names(items):
        return [re.sub(r"[\0\r\n<>]", "_", item.name[:128]) for item in items[:256]]

    selected = list(ctx.selected_objects or [])
    selected.sort(key=lambda obj: obj != ctx.active_object)
    state = dict(frame=max(0, min(scene.frame_current, 1000000)),
                 fps=max(1, min(240, scene.render.fps / scene.render.fps_base)),
                 selectedObjects=names(selected), poseBones=names(list(ctx.selected_pose_bones or [])),
                 lights=lights)
    if camera:
        state["camera"] = camera
    state["sceneHash"] = hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
    return state


def request(url, route, token="", body=None):
    origin = bridge.validate_loopback_url(url)
    endpoint = origin._replace(path="/api/bridge/" + route.split("?")[0], params="",
                               fragment="", query=route.partition("?")[2]).geturl()
    headers = {}
    if body is not None:
        headers["Content-Type"] = "application/json"
        token = token or os.getenv("SAKUGRA_STUDIO_TOKEN") or bridge.fetch_session_token(url)
    if token:
        headers["X-Sakugra-Token"] = token
    req = urllib.request.Request(endpoint, data=body, headers=headers)
    with bridge.opener.open(req, timeout=3) as response:
        data = response.read(24 * 1024 * 1024 + 1)
        if len(data) > 24 * 1024 * 1024:
            raise ValueError("Oversize Studio response")
        return data


def exchange(out, url, token, since, body):
    try:
        if body:
            request(url, "live-state", token, body)
        reply = json.loads(request(url, f"commands?since={since}", token))
        out.put(reply["commands"])
    except Exception as exc:
        out.put(str(exc))


def confined(props, rel, extensions):
    if not props.export_root or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,200}", rel):
        raise ValueError("Set the local Studio export root and use a relative file")
    root = Path(bpy.path.abspath(props.export_root)).resolve(strict=True)
    path = (root / rel).resolve(strict=True)
    if (".." in rel or "//" in rel or not path.is_relative_to(root)
            or not path.is_file() or path.suffix.lower() not in extensions):
        raise ValueError("Asset outside Studio root or unsupported type")
    return str(path)


def views():
    for win in bpy.context.window_manager.windows:
        if win.scene != bpy.context.scene:
            continue
        for area in win.screen.areas:
            if area.type == "VIEW_3D":
                yield win, area


def capture(scene, path):
    win, area = next(views(), (None, None))
    if not area or bpy.app.background:
        raise RuntimeError("Capture requires an open 3D viewport")
    path.parent.mkdir(parents=True, exist_ok=True)
    region = next(r for r in area.regions if r.type == "WINDOW")
    space = area.spaces.active
    render = scene.render
    old = (space.overlay.show_overlays, space.show_gizmo, render.filepath,
           render.image_settings.file_format, render.use_stamp)
    try:
        space.overlay.show_overlays = space.show_gizmo = render.use_stamp = False
        render.filepath = str(path)
        render.image_settings.file_format = "PNG"
        with bpy.context.temp_override(window=win, area=area, region=region):
            if "FINISHED" not in bpy.ops.render.opengl(write_still=True, view_context=True):
                raise RuntimeError("Viewport capture cancelled")
    finally:
        (space.overlay.show_overlays, space.show_gizmo, render.filepath,
         render.image_settings.file_format, render.use_stamp) = old


def zup(v):
    return Vector((v[0], -v[2], v[1]))


def execute_command(scene, kind, p):
    props = scene.sakugra_bridge
    if kind == "set_camera":
        pos = zup(p["position"])
        direction = zup(p["target"]) - pos
        if not direction.length:
            raise ValueError("Camera target coincides with position")
        if not scene.camera:
            scene.camera = bpy.data.objects.new("Studio Camera", bpy.data.cameras.new("Studio Camera"))
            scene.collection.objects.link(scene.camera)
        cam = scene.camera
        cam.matrix_world = Matrix.LocRotScale(pos, direction.to_track_quat("-Z", "Y"), None)
        cam.data.type = "PERSP"
        cam.data.sensor_fit = "VERTICAL"
        cam.data.angle_y = math.radians(p["fov"])
    elif kind == "set_lights":
        owned = [o for o in scene.objects if o.type == "LIGHT" and o.get("sakugra_sun")]
        for i, light in enumerate(p["lights"]):
            if i >= len(owned):
                obj = bpy.data.objects.new("Studio Sun", bpy.data.lights.new("Studio Sun", "SUN"))
                obj["sakugra_sun"] = True
                scene.collection.objects.link(obj)
                owned.append(obj)
            az, el = map(math.radians, (light["az"], light["el"]))
            vec = Vector((math.sin(az)*math.cos(el), -math.cos(az)*math.cos(el), math.sin(el)))
            owned[i].rotation_euler = vec.to_track_quat("Z", "Y").to_euler()
        for obj in owned[len(p["lights"]):]:
            scene.collection.objects.unlink(obj)
    elif kind == "set_frame":
        scene.frame_set(p["frame"])
    elif kind == "set_timeline_markers":
        scene.timeline_markers.clear()
        for marker in p["markers"]:
            scene.timeline_markers.new(marker["name"], frame=marker["frame"])
    elif kind == "import_audio_track":
        path = confined(props, p["relPath"], {".wav", ".flac", ".mp3", ".ogg"})
        strips = scene.sequence_editor_create().strips
        strips.new_sound(Path(path).stem, path, max((s.channel for s in strips), default=0)+1, 1)
    elif kind == "append_asset":
        path = confined(props, p["relPath"], {".glb", ".obj", ".blend"})
        if path.lower().endswith(".glb"):
            bpy.ops.import_scene.gltf(filepath=path)
        elif path.lower().endswith(".obj"):
            bpy.ops.wm.obj_import(filepath=path)
        else:
            with bpy.data.libraries.load(path, link=False) as (src, dst):
                dst.objects = src.objects
            for obj in dst.objects:
                if obj:
                    scene.collection.objects.link(obj)
    elif kind == "set_shading_mode":
        for _, area in views():
            area.spaces.active.shading.type = p["mode"].upper()
    elif kind == "capture_viewport_plate":
        capture(scene, Path(bpy.path.abspath(props.capture_dir)) / "viewport.png")
    else:
        raise ValueError("Unknown Studio command")


class Live:
    def __init__(self):
        self.reset()

    def reset(self):
        self.session = None
        self.inbox = queue.Queue()
        self.pending = deque()
        self.busy = False
        self.since = 0
        self.last = None
        self.dirty = time.monotonic() - 1
        self.next_poll = 0

    def tick(self):
        scene = bpy.context.scene
        if not scene or not scene.sakugra_bridge.live_sync:
            if self.session:
                self.reset()
            return 0.2
        props = scene.sakugra_bridge
        session = (scene.as_pointer(), props.push_url, props.session_token, props.export_root)
        if self.session != session:
            self.reset()
            self.session = session
        if bpy.app.is_job_running("RENDER"):
            return 0.2
        if self.busy:
            try:
                result = self.inbox.get_nowait()
            except queue.Empty:
                return 0.05
            self.busy = False
            if isinstance(result, str):
                self.last = None
                self.dirty = time.monotonic()
                self.next_poll = self.dirty + 2
                print("Sakugra Live:", result)
                return 0.2
            self.pending.extend(result)
        # Give Blender a UI redraw between commands, even for a full Studio queue.
        if self.pending:
            cmd = self.pending.popleft()
            seq = cmd["seq"]
            if seq > self.since:
                try:
                    bpy.ops.ed.undo_push(message="Before Sakugra edit")
                    execute_command(scene, cmd["type"], cmd["params"])
                    bpy.ops.ed.undo_push(message="Sakugra " + cmd["type"])
                except Exception as exc:
                    print("Sakugra command failed", seq, exc)
                self.since = seq
            return 0.01
        now = time.monotonic()
        if now >= self.next_poll:
            body = None
            if self.dirty and now - self.dirty >= 0.12:
                self.dirty = None
                state = json.dumps(snapshot(), separators=(",", ":")).encode()
                if state != self.last:
                    body = self.last = state
            threading.Thread(target=exchange, daemon=True,
                             args=(self.inbox, session[1], session[2], self.since, body)).start()
            self.busy = True
            self.next_poll = now + 0.3
        return 0.05


live = Live()


@bpy.app.handlers.persistent
def changed(*args):
    live.dirty = live.dirty or time.monotonic()


def timer():
    try:
        return live.tick()
    except Exception as exc:
        print("Sakugra Live:", exc)
        return 1.0


def preview(props):
    data = request(props.push_url, "preview.png", props.session_token)
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("Studio has no PNG preview")
    return data


class SAKUGRA_OT_preview(bpy.types.Operator):
    bl_idname = "sakugra.preview"
    bl_label = "Dock/Refresh Live Sakugra Preview"

    def execute(self, context):
        try:
            data = preview(context.scene.sakugra_bridge)
            name = "Sakugra_Live_Preview"
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "preview.png"
                path.write_bytes(data)
                image = bpy.data.images.load(str(path), check_existing=False)
                image.pack()
                image.filepath_raw = "//preview.png"
            old = bpy.data.images.get(name)
            if old:
                old.user_remap(image)
                bpy.data.images.remove(old)
            image.name = name
            area = next((a for a in context.screen.areas if a.type == "IMAGE_EDITOR"), None)
            if not area:
                before = set(context.screen.areas)
                bpy.ops.screen.area_split(direction="VERTICAL", factor=0.65)
                area = next(a for a in context.screen.areas if a not in before)
                area.type = "IMAGE_EDITOR"
            area.spaces.active.image = image
            return {"FINISHED"}
        except Exception as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}


class SAKUGRA_OT_beat(bpy.types.Operator):
    bl_idname = "sakugra.capture_beat"
    bl_label = "Capture Co-Work Beat"

    def execute(self, context):
        try:
            props = context.scene.sakugra_bridge
            data = preview(props)
            state = snapshot()
            recipe = {k: state[k] for k in ("frame", "fps", "camera", "lights") if k in state}
            root = Path(bpy.path.abspath(props.capture_dir))
            root.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                folder = Path(tmp)
                capture(context.scene, folder / "viewport.png")
                (folder / "preview.png").write_bytes(data)
                (folder / "recipe.json").write_text(json.dumps(recipe, indent=2), encoding="utf8")
                folder.rename(root / f"beat-{state['frame']:04d}-{time.time_ns()}")
            return {"FINISHED"}
        except Exception as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}


def install(api):
    global bridge
    bridge = api
    for handlers in (bpy.app.handlers.depsgraph_update_post, bpy.app.handlers.frame_change_post):
        if changed not in handlers:
            handlers.append(changed)
    if not bpy.app.timers.is_registered(timer):
        bpy.app.timers.register(timer, persistent=True)


def uninstall():
    for handlers in (bpy.app.handlers.depsgraph_update_post, bpy.app.handlers.frame_change_post):
        if changed in handlers:
            handlers.remove(changed)
    if bpy.app.timers.is_registered(timer):
        bpy.app.timers.unregister(timer)
    live.reset()
