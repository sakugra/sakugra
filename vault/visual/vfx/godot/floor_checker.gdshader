shader_type spatial;
render_mode cull_disabled;

uniform vec3 col_a : source_color = vec3(0.38, 0.41, 0.48);
uniform vec3 col_b : source_color = vec3(0.18, 0.2, 0.26);
uniform float cell = 2.0;
varying vec3 wp;

void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	float c = mod(floor(wp.x / cell) + floor(wp.z / cell), 2.0);
	ALBEDO = mix(col_a, col_b, c);
	ROUGHNESS = mix(0.3, 0.65, c);
}
