shader_type spatial;
render_mode cull_disabled;

uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap, repeat_disable;
uniform float ior = 1.52;
uniform float cauchy_b = 0.07;
uniform float thickness = 0.11;
uniform vec3 tint : source_color = vec3(0.62, 0.93, 1.0);
uniform float glow = 0.55;

float cauchy(float lambda_um) {
	// Exaggerated on purpose (x3.5): real crown-glass dispersion is invisible at this scale.
	return ior + cauchy_b * 3.5 * (1.0 / (lambda_um * lambda_um) - 1.0 / (0.55 * 0.55)) * 0.1;
}

void fragment() {
	vec3 v = normalize(VERTEX);
	vec3 n = normalize(NORMAL);
	if (dot(n, v) > 0.0) n = -n;
	float fres = pow(1.0 - clamp(dot(n, -v), 0.0, 1.0), 3.0);
	float nr = cauchy(0.65);
	float ng = cauchy(0.55);
	float nb = cauchy(0.45);
	vec2 dr = refract(v, n, 1.0 / nr).xy * thickness * (nr - 1.0);
	vec2 dg = refract(v, n, 1.0 / ng).xy * thickness * (ng - 1.0);
	vec2 db = refract(v, n, 1.0 / nb).xy * thickness * (nb - 1.0);
	vec3 refr = vec3(texture(screen_tex, SCREEN_UV + dr).r, texture(screen_tex, SCREEN_UV + dg).g, texture(screen_tex, SCREEN_UV + db).b);
	ALBEDO = vec3(0.0);
	EMISSION = refr * mix(vec3(1.0), tint, 0.45) * (1.0 - fres * 0.6) + tint * glow * (0.12 + fres);
	ROUGHNESS = 0.04;
	SPECULAR = 0.9;
}
