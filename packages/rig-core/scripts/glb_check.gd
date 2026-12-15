# Loads one .glb written by rig-core's exportGlb with Godot's own glTF importer and prints what it finds.
# Run by `bake.ts glb <cast> [weapon] --godot`:  godot --headless --script glb_check.gd -- <file.glb>
# Exit code 0 only when the file imports and has a skinned mesh, a skeleton and its animations.
extends SceneTree

func _count(node: Node, kind: String) -> int:
	var n := 1 if node.is_class(kind) else 0
	for c in node.get_children():
		n += _count(c, kind)
	return n

func _find(node: Node, kind: String) -> Node:
	if node.is_class(kind):
		return node
	for c in node.get_children():
		var f := _find(c, kind)
		if f != null:
			return f
	return null

func _dump(node: Node, indent: String) -> void:
	print("glb_check: ", indent, node.name, " [", node.get_class(), "]")
	if indent.length() < 6:
		for c in node.get_children():
			_dump(c, indent + "  ")

func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() < 1:
		print("glb_check: no file given")
		quit(2)
		return
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	var err := doc.append_from_file(args[0], state)
	if err != OK:
		print("glb_check: FAIL append_from_file error ", err)
		quit(1)
		return
	var scene := doc.generate_scene(state)
	if scene == null:
		print("glb_check: FAIL generate_scene returned null")
		quit(1)
		return
	if "--tree" in args:
		_dump(scene, "")
	var skeleton := _find(scene, "Skeleton3D") as Skeleton3D
	var player := _find(scene, "AnimationPlayer") as AnimationPlayer
	var bones := skeleton.get_bone_count() if skeleton != null else 0
	# A runtime import yields ImporterMeshInstance3D (the editor import turns it into MeshInstance3D).
	var array_mesh: ArrayMesh = null
	var skinned := false
	var imp := _find(scene, "ImporterMeshInstance3D") as ImporterMeshInstance3D
	var inst := _find(scene, "MeshInstance3D") as MeshInstance3D
	if imp != null and imp.mesh != null:
		array_mesh = imp.mesh.get_mesh()
		skinned = imp.skin != null
	elif inst != null and inst.mesh != null:
		array_mesh = inst.mesh as ArrayMesh
		skinned = inst.skin != null
	var surfaces := array_mesh.get_surface_count() if array_mesh != null else 0
	var verts := 0
	var weighted := 0
	var aabb := AABB()
	if array_mesh != null:
		aabb = array_mesh.get_aabb()
		for s in surfaces:
			verts += array_mesh.surface_get_array_len(s)
			var arrays := array_mesh.surface_get_arrays(s)
			if arrays[Mesh.ARRAY_BONES] != null and arrays[Mesh.ARRAY_WEIGHTS] != null:
				weighted += 1
	var anims := player.get_animation_list() if player != null else PackedStringArray()
	print("glb_check: nodes=", state.get_nodes().size(), " skins=", state.get_skins().size(), " materials=", state.get_materials().size(), " meshes=", state.get_meshes().size())
	print("glb_check: skeleton_bones=", bones, " mesh_surfaces=", surfaces, " mesh_vertices=", verts, " surfaces_with_bone_weights=", weighted, " skinned=", skinned)
	print("glb_check: aabb_pos=", aabb.position, " aabb_size=", aabb.size)
	print("glb_check: animations=", anims.size(), " ", ",".join(anims))
	for a in anims:
		var an := player.get_animation(a)
		print("glb_check:   ", a, " length=", an.length, " tracks=", an.get_track_count(), " loop=", an.loop_mode)
	var ok := skeleton != null and skinned and bones > 0 and surfaces > 0 and verts > 0 and weighted == surfaces
	if state.get_animations().size() > 0:
		ok = ok and player != null and anims.size() == state.get_animations().size()
	print("glb_check: ", "PASS" if ok else "FAIL")
	scene.free()
	quit(0 if ok else 1)
