/**
 * Godot 4.7.2 Forward+ `.gdshader` cartridge ports, promoted from the P3 KEYSTONE Vulkan slice into the vault.
 *
 *   Pass 1  beauty    Forward+ scene: porcelain hand, stone, 3-wavelength Cauchy glass, coaxial beams
 *   Pass 2  G-buffer  same world, layer 2, unshaded: view normal (RG) + part id and depth (B)
 *   Pass 3  cartridge canvas shader: the seven Style Cartridge kernels, ported from
 *                     `evalStyleCartridgePixel` (contracts) and driven by passes 1 and 2
 *
 * cinema-gpu ships no per-cartridge shader, so these are authored here; palette ramps, background
 * and accent colours are NOT baked in -- the runner feeds them from the cartridge registry.
 */

/** Pass 2: unshaded G-buffer. B packs `part + depth01 * 0.9` (needs a float target: `use_hdr_2d`). */
export const GBUFFER_SHADER = `shader_type spatial;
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
`;

/** Pass 1: dispersive glass. Cauchy n(lambda) = A + B / lambda^2 sampled at three wavelengths. */
export const GLASS_SHADER = `shader_type spatial;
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
`;

/** Pass 1: additive beam on an open cylinder; same coaxial damping law as cinema-gpu's volumetric beam. */
export const BEAM_SHADER = `shader_type spatial;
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
`;

/** Pass 1: world-space checker floor. */
export const FLOOR_SHADER = `shader_type spatial;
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
`;

/** Kernel order is the shot order: 0 D20, 1 C12, 2 D17, 3 C15, 4 C14, 5 D16, 6 E21. */
export const CARTRIDGE_POST_SHADER = `shader_type canvas_item;
render_mode unshaded;

uniform sampler2D beauty_tex : filter_linear, repeat_disable;
uniform sampler2D gbuf_tex : filter_nearest, repeat_disable;
uniform int cartridge = 0;
uniform vec2 res = vec2(1920.0, 1080.0);
uniform vec3 ramp[8];
uniform int ramp_n = 2;
uniform vec3 bg_col = vec3(0.03, 0.03, 0.05);
uniform vec3 accent_col = vec3(1.0, 0.23, 0.18);
uniform vec3 light_dir = vec3(-0.45, 0.6, 0.66);
uniform bool gbuf_srgb = false;
uniform int debug_view = 0;

const vec3 VERMILION = vec3(1.0, 0.2314, 0.1843);
const vec3 CYAN = vec3(0.2196, 0.949, 1.0);
const float BAYER4[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

vec3 rgb(float r, float g, float b) {
	return vec3(r, g, b) / 255.0;
}

vec3 to_lin(vec3 c) {
	return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

void gb(vec2 p, out float part, out float depth, out vec3 n) {
	vec2 q = clamp(floor(p) + 0.5, vec2(0.5), res - 0.5);
	vec3 c = texture(gbuf_tex, q / res).rgb;
	if (gbuf_srgb) c = to_lin(c);
	float b = c.b * 8.0 + 0.004;
	part = floor(b);
	depth = clamp((b - part) / 0.9, 0.0, 1.0);
	vec2 xy = c.rg * 2.0 - 1.0;
	n = part < 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(xy, sqrt(max(0.0, 1.0 - dot(xy, xy))));
}

float luma_at(vec2 p) {
	vec3 c = texture(beauty_tex, (floor(p) + 0.5) / res).rgb;
	return clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)) * 1.35, 0.0, 1.0);
}

vec2 tap(int i, float w) {
	return i == 0 ? vec2(w, 0.0) : (i == 1 ? vec2(-w, 0.0) : (i == 2 ? vec2(0.0, w) : vec2(0.0, -w)));
}

// Silhouette / part boundary only.
float part_edge(vec2 p, float part, float w) {
	float e = 0.0;
	for (int i = 0; i < 4; i++) {
		float p2; float d2; vec3 n2;
		gb(p + tap(i, w), p2, d2, n2);
		if (abs(p2 - part) > 0.5) e = 1.0;
	}
	return e;
}

// Rim: part boundary, normal crease, depth step, grazing angle. (The CPU bridge only has
// silhouette + grazing; creases and depth steps come free on the GPU.)
float rim_at(vec2 p, float part, float depth, vec3 n, float w) {
	float e = 0.0;
	for (int i = 0; i < 4; i++) {
		float p2; float d2; vec3 n2;
		gb(p + tap(i, w), p2, d2, n2);
		if (abs(p2 - part) > 0.5) e = 1.0;
		e = max(e, clamp((1.0 - dot(n, n2)) * 3.0, 0.0, 1.0));
		e = max(e, clamp(abs(d2 - depth) * 90.0 - 0.25, 0.0, 1.0));
	}
	float g = 1.0 - n.z;
	return max(e, g * g);
}

float constr(vec2 p) {
	return (mod(p.x, 16.0) < 0.5 || mod(p.y, 16.0) < 0.5) ? 0.3 : 0.0;
}

vec3 ramp_at(float t) {
	float u = clamp(t, 0.0, 1.0) * float(ramp_n - 1);
	int i0 = min(ramp_n - 2, int(floor(u)));
	return mix(ramp[i0], ramp[i0 + 1], u - float(i0));
}

// D20 cad_blueprint_iso -- interior iso-lines are DEPTH contours here (no SDF on the GPU);
// exterior rings are offset contours found by a 48-tap silhouette search.
vec3 k_cad(vec2 p) {
	float part; float depth; vec3 n;
	gb(p, part, depth, n);
	float gm = (mod(p.x, 48.0) < 0.5 || mod(p.y, 48.0) < 0.5) ? 0.22 : ((mod(p.x, 12.0) < 0.5 || mod(p.y, 12.0) < 0.5) ? 0.08 : 0.0);
	vec3 col = mix(rgb(7.0, 11.0, 22.0), rgb(28.0, 72.0, 132.0), clamp(gm + constr(p) * 0.65, 0.0, 1.0));
	if (part > 0.5) {
		float rim = rim_at(p, part, depth, n, 1.0);
		float iso = abs(fract(depth * 64.0) - 0.5) < 0.11 ? 1.0 : 0.0;
		float body = abs(part - 3.0) < 0.5 ? 0.04 : 0.22;
		vec3 fill = mix(rgb(14.0, 38.0, 74.0), CYAN, clamp(body + rim * 0.68 + iso * 0.35, 0.0, 1.0));
		return abs(part - 4.0) < 0.5 ? VERMILION : fill;
	}
	float dist = 99.0;
	for (int r = 1; r <= 6; r++) {
		for (int a = 0; a < 8; a++) {
			float ang = float(a) * 0.7853982 + float(r) * 0.39;
			float p2; float d2; vec3 n2;
			gb(p + vec2(cos(ang), sin(ang)) * float(r) * 6.0, p2, d2, n2);
			if (p2 > 0.5) dist = min(dist, float(r));
		}
	}
	if (dist < 98.0 && mod(dist, 2.0) > 0.5) col = mix(col, CYAN, 0.32 * (1.0 - dist / 8.0));
	return col;
}

// C12 quadtree_reticle
vec3 k_quad(vec2 p) {
	float part; float depth; vec3 n;
	gb(p, part, depth, n);
	bool inside = part > 0.5;
	bool focal = abs(part - 4.0) < 0.5;
	float rim = inside ? rim_at(p, part, depth, n, 1.0) : 0.0;
	float cell = (inside && (rim > 0.35 || focal)) ? 8.0 : 16.0;
	float lx = mod(p.x, cell);
	float ly = mod(p.y, cell);
	bool border = lx < 0.5 || ly < 0.5;
	float mid = cell * 0.5;
	bool cross = (abs(lx - mid) < 0.5 && abs(ly - mid) <= 2.0) || (abs(ly - mid) < 0.5 && abs(lx - mid) <= 2.0);
	if (!inside) {
		float b = (cross && cell > 12.0) ? 0.16 : (border ? 0.06 : 0.0);
		return mix(rgb(7.0, 8.0, 12.0), CYAN, b);
	}
	if (focal) return VERMILION;
	if (border) return rgb(32.0, 82.0, 112.0);
	if (cross) return CYAN;
	return ramp_at(luma_at(p) * 0.75);
}

// D17 affine_rgb555_dither -- evaluated on a 4 px lattice (480x270 "framebuffer"), Lambert from the
// snapped G-buffer normal so the tone wobbles with the vertices.
vec3 k_affine(vec2 p) {
	vec2 lo = floor(p / 4.0);
	float part; float depth; vec3 n;
	gb(lo * 4.0 + 2.0, part, depth, n);
	float bayer = BAYER4[int(mod(lo.y, 4.0)) * 4 + int(mod(lo.x, 4.0))] / 15.0;
	vec3 raw = bg_col;
	if (part > 0.5) {
		float l = clamp(0.22 + 0.78 * max(0.0, dot(n, normalize(light_dir))), 0.0, 1.0);
		if (abs(part - 3.0) < 0.5) l = 0.12 + 0.6 * luma_at(lo * 4.0 + 2.0);
		raw = abs(part - 4.0) < 0.5 ? VERMILION : ramp_at(clamp(l + (bayer - 0.5) * 0.22, 0.0, 1.0));
	}
	vec3 v = max(vec3(0.0), raw * 255.0 + floor((bayer - 0.5) * 7.0 + 0.5));
	return min(vec3(255.0), floor(v / 8.0) * 8.0) / 255.0;
}

// C15 xray_4pass
vec3 k_xray(vec2 p) {
	float part; float depth; vec3 n;
	gb(p, part, depth, n);
	if (part < 0.5) return mix(rgb(6.0, 9.0, 18.0), CYAN, constr(p) * 0.28);
	if (rim_at(p, part, depth, n, 1.0) > 0.68) return vec3(1.0);
	return vec3((n.x * 0.5 + 0.5) * 235.0 + 20.0, (n.y * 0.5 + 0.5) * 235.0 + 20.0, (n.z * 0.5 + 0.5) * 255.0) / 255.0;
}

// C14 crt_aperture_grille -- picture sampled on a 4 px lattice, mask at native pixels.
vec3 k_crt(vec2 p) {
	vec2 c = floor(p / 4.0) * 4.0 + 2.0;
	float part; float depth; vec3 n;
	gb(c, part, depth, n);
	vec3 base = mix(rgb(6.0, 7.0, 10.0), rgb(20.0, 32.0, 52.0), constr(p) * 0.35);
	if (part > 0.5) base = abs(part - 4.0) < 0.5 ? VERMILION : ramp_at(luma_at(c));
	float scan = mod(p.y, 3.0) < 0.5 ? 0.62 : 1.0;
	float sub = mod(p.x, 3.0);
	vec3 mask = vec3(sub < 0.5 ? 1.18 : 0.78, (sub > 0.5 && sub < 1.5) ? 1.18 : 0.78, sub > 1.5 ? 1.18 : 0.78);
	return min(vec3(1.0), base * scan * mask);
}

// D16 cauchy_pbr_noir -- kernel chrome shaded by the real Forward+ light, with the true Cauchy
// glass and volumetric beams of the beauty pass riding on top.
vec3 k_noir(vec2 p) {
	float part; float depth; vec3 n;
	gb(p, part, depth, n);
	vec3 beauty = texture(beauty_tex, (p + 0.5) / res).rgb;
	if (part < 0.5) return max(mix(rgb(7.0, 8.0, 12.0), rgb(32.0, 54.0, 84.0), constr(p) * 0.14), beauty);
	if (part > 3.5) return beauty + CYAN * 0.06;
	if (part > 2.5) return beauty * 0.8;
	float l = luma_at(p);
	float env = 0.5 + 0.5 * sin(n.x * 7.5 - n.y * 5.2 + n.z * 4.0);
	float fres = pow(1.0 - max(0.0, n.z), 2.2);
	float rim = rim_at(p, part, depth, n, 1.0);
	vec3 ch = clamp(vec3(env * 0.82 + fres * 0.95 + rim * 0.45, env * 0.86 + fres * 0.65 + l * 0.22, env * 0.94 + (1.0 - fres) * 0.35 + rim * 0.65), 0.0, 1.0);
	vec3 col = (vec3(18.0, 22.0, 32.0) + ch * vec3(232.0, 226.0, 223.0)) / 255.0;
	return max(col * (0.22 + 0.85 * l), beauty * 0.7);
}

// Interior crease only (normal break or depth step; no grazing term) -- E21 finger separation.
float crease_at(vec2 p, float part, float depth, vec3 n, float w) {
	float e = 0.0;
	for (int i = 0; i < 4; i++) {
		float p2; float d2; vec3 n2;
		gb(p + tap(i, w), p2, d2, n2);
		if (abs(p2 - part) > 0.5) continue;
		e = max(e, clamp((1.0 - dot(n, n2)) * 4.0, 0.0, 1.0));
		e = max(e, clamp(abs(d2 - depth) * 140.0 - 0.2, 0.0, 1.0));
	}
	return e;
}

// E21 webcore_cutout_collage -- each part lives at its own resolution (mosaic cell by part).
// Opus: the lit porcelain hand saturated luma_at (x1.35) and the +0.12 part offset pushed it to the
// ramp's top stop (flat #FFFF66 after posterize). Tone now comes from attenuated beauty luma plus
// Lambert on the G-buffer normal, and interior creases cut a white sticker line between fingers.
vec3 k_web(vec2 p) {
	float part0; float depth0; vec3 n0;
	gb(p, part0, depth0, n0);
	if (part0 < 0.5) {
		float tile = mod(floor(p.x / 16.0) + floor(p.y / 16.0), 2.0);
		return mix(bg_col, vec3(1.0), tile * 0.07 + constr(p) * 0.12);
	}
	if (part_edge(p, part0, 3.0) > 0.5) return vec3(1.0);
	if (abs(part0 - 4.0) < 0.5) return accent_col;
	if (part0 < 2.5 && crease_at(p, part0, depth0, n0, 2.0) > 0.55) return vec3(1.0);
	float cell = part0 < 1.5 ? 4.0 : (part0 < 2.5 ? 8.0 : (part0 < 3.5 ? 14.0 : 2.0));
	vec2 c = floor(p / cell) * cell + floor(cell * 0.5);
	float part; float depth; vec3 n;
	gb(c, part, depth, n);
	if (abs(part - part0) > 0.5) { c = p; n = n0; }
	float gain = part0 < 1.5 ? 0.42 : (part0 < 2.5 ? 0.7 : 1.0);
	float lam = max(0.0, dot(n, normalize(light_dir)));
	float l = clamp(luma_at(c) * 0.6 * gain + lam * 0.38, 0.0, 1.0);
	vec3 src = ramp_at(clamp(l * 0.9 + mod(part0, 3.0) * 0.12, 0.0, 1.0));
	float shift = exp2(mod(part0, 4.0));
	vec3 lvl = floor(min(vec3(4.0), floor(src * 5.0)) / 4.0 * 255.0 + 0.5);
	return floor(lvl / shift) * shift / 255.0;
}

void fragment() {
	vec2 p = floor(FRAGCOORD.xy);
	vec3 col;
	if (debug_view == 1) {
		col = texture(gbuf_tex, (p + 0.5) / res).rgb;
	} else if (debug_view == 2) {
		col = texture(beauty_tex, (p + 0.5) / res).rgb;
	} else if (cartridge == 0) {
		col = k_cad(p);
	} else if (cartridge == 1) {
		col = k_quad(p);
	} else if (cartridge == 2) {
		col = k_affine(p);
	} else if (cartridge == 3) {
		col = k_xray(p);
	} else if (cartridge == 4) {
		col = k_crt(p);
	} else if (cartridge == 5) {
		col = k_noir(p);
	} else {
		col = k_web(p);
	}
	COLOR = vec4(col, 1.0);
}
`;
