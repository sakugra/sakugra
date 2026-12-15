shader_type spatial;
render_mode unshaded, cull_disabled, shadows_disabled;

uniform float depth_near = 2.0;
uniform float depth_far = 26.0;
// 32-bit-era vertex snapping (D17): 0 disables, otherwise the screen grid in pixels.
uniform float snap_px = 0.0;
uniform vec2 res = vec2(1920.0, 1080.0);
varying flat float v_part;

void vertex() {
	v_part = floor(COLOR.r * 8.0 + 0.5);
	// Once a shader writes POSITION, Godot uses it unconditionally -- so it is written on every path.
	vec4 clip = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(VERTEX, 1.0));
	if (snap_px > 0.0) {
		vec2 grid = res / snap_px * 0.5;
		clip.xy = floor(clip.xy / clip.w * grid + 0.5) / grid * clip.w;
	}
	POSITION = clip;
}

void fragment() {
	vec3 n = normalize(NORMAL);
	if (n.z < 0.0) n = -n;
	float d = clamp((-VERTEX.z - depth_near) / (depth_far - depth_near), 0.0, 0.999);
	ALBEDO = vec3(n.x * 0.5 + 0.5, n.y * 0.5 + 0.5, (v_part + d * 0.9) / 8.0);
}
