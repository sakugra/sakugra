shader_type spatial;
render_mode unshaded, blend_add, cull_disabled, depth_draw_never, shadows_disabled;

uniform vec3 color : source_color = vec3(0.22, 0.95, 1.0);
uniform float energy = 1.0;
uniform vec3 axis_world = vec3(0.0, 1.0, 0.0);

void fragment() {
	vec3 n = normalize(NORMAL);
	vec3 v = normalize(-VERTEX);
	float core = pow(abs(dot(n, v)), 2.5);
	vec3 axis_view = normalize((VIEW_MATRIX * vec4(axis_world, 0.0)).xyz);
	float coax = dot(axis_view, v);
	float damp = 1.0 - 0.72 * coax * coax;
	ALBEDO = color * energy * core * damp * 1.6;
}
