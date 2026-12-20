/**
 * The renderer's programs: polygons, lines, signed-distance text (as
 * MapLibre draws it, its halo and gamma) and the projects' dots. Positions
 * reach clip space by a scale and an offset per tile; extrusions and text
 * offsets by `u_px`, clip units per CSS pixel.
 */
export const fillVertex = `#version 300 es
in vec2 a_pos;
uniform vec2 u_scale;
uniform vec2 u_offset;
void main() {
  gl_Position = vec4(a_pos * u_scale + u_offset, 0.0, 1.0);
}`;

export const fillFragment = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 color;
void main() {
  color = u_color;
}`;

export const lineVertex = `#version 300 es
in vec2 a_pos;
in vec4 a_extrude;
in float a_distance;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_px;
uniform float u_outset;
uniform float u_per_unit;
// MapLibre's line-offset: the line moved this many CSS pixels to its right
// (mitred lines only, as the districts' bands are).
uniform float u_line_offset;
// Across the line (its sides ±1) and, at a round cap, along it past its end.
out vec2 v_normal;
out float v_distance;
void main() {
  vec2 extrude = a_extrude.xy / 63.0;
  float side = a_extrude.z;
  gl_Position = vec4(a_pos * u_scale + u_offset + extrude * (u_outset - side * u_line_offset) * u_px, 0.0, 1.0);
  v_normal = a_extrude.zw;
  v_distance = a_distance * u_per_unit;
}`;

/**
 * How much of a dashed line covers a point `along` it (CSS pixels from its
 * start) and `across` it (from its middle): `u_dashes` is on and off as
 * dashes.ts lays them, then the pattern fading out, at `u_dash_fade`. Square
 * ends soften over a pixel; round caps, as a round-capped dashed line's in
 * MapLibre, reach half the line's width (`half_width`) past each dash's end.
 */
const dashGlsl = `
uniform vec4 u_dashes;
uniform float u_dash_fade;
float dashCovers(vec2 dashes, float along, float across, float half_width, float blur, bool round) {
  float total = dashes.x + dashes.y;
  float t = mod(along, total);
  if (round) {
    float past = t < dashes.x ? 0.0 : min(t - dashes.x, total - t);
    return clamp((half_width - length(vec2(past, across))) / blur + 0.5, 0.0, 1.0);
  }
  float inside = t < dashes.x ? min(t, dashes.x - t) : -min(t - dashes.x, total - t);
  return clamp(inside + 0.5, 0.0, 1.0);
}
float dashCoverage(float along, float across, float half_width, float blur, bool round) {
  if (u_dashes.y <= 0.0) return 1.0;
  float covers = dashCovers(u_dashes.xy, along, across, half_width, blur, round);
  if (u_dash_fade <= 0.0) return covers;
  return mix(covers, dashCovers(u_dashes.zw, along, across, half_width, blur, round), u_dash_fade);
}`;

// MapLibre's line edge: opaque to half a device pixel past the half-width,
// fading over a device pixel and the line's blur; dashed as dashCoverage says.
export const lineFragment = `#version 300 es
precision highp float;
uniform vec4 u_color;
uniform float u_outset;
uniform float u_blur;
uniform float u_round;
in vec2 v_normal;
in float v_distance;
out vec4 color;
${dashGlsl}
void main() {
  // From the middle of the line, or from its end's point at a round cap.
  float distance = length(v_normal) * u_outset;
  float alpha = clamp((u_outset - distance) / u_blur, 0.0, 1.0);
  if (u_round > 0.5) alpha = min(alpha, dashCoverage(v_distance, distance, u_outset - 0.5 * u_blur, u_blur, true));
  else alpha *= dashCoverage(v_distance, distance, u_outset, u_blur, false);
  color = u_color * alpha;
}`;

export const textVertex = `#version 300 es
in vec2 a_anchor;
in vec2 a_offset;
in vec2 a_tex;
in float a_label;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_px;
uniform float u_font_scale;
uniform vec2 u_atlas_size;
uniform highp sampler2D u_labels;
out vec2 v_tex;
out float v_shown;
void main() {
  // The label shown or not, and moved to another anchor (24px units).
  vec4 label = texelFetch(u_labels, ivec2(int(a_label), 0), 0);
  vec2 at = a_anchor * u_scale + u_offset + (a_offset / 8.0 + label.gb) * u_font_scale * u_px;
  gl_Position = vec4(at, 0.0, 1.0);
  v_tex = a_tex / u_atlas_size;
  v_shown = label.r;
}`;

export const textFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_atlas;
uniform vec4 u_color;
uniform float u_buff;
uniform float u_gamma;
in vec2 v_tex;
in float v_shown;
out vec4 color;
void main() {
  float distance = texture(u_atlas, v_tex).r;
  float alpha = smoothstep(u_buff - u_gamma, u_buff + u_gamma, distance);
  color = u_color * (alpha * v_shown);
}`;

/**
 * The projects' dots, as MapLibre's circles: a quad per dot, a disc of its
 * colour ringed by its stroke outside the radius, each at its own opacity.
 */
export const dotVertex = `#version 300 es
in vec2 a_world;
in vec2 a_corner;
in vec4 a_color;
in vec4 a_stroke;
in vec4 a_style;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_px;
out vec2 v_at;
out vec4 v_color;
out vec4 v_stroke;
out vec2 v_size;
void main() {
  // Radius, stroke width; colour and stroke opacities.
  float outer = a_style.x + a_style.y + 1.0;
  gl_Position = vec4(a_world * u_scale + u_offset + a_corner * outer * u_px, 0.0, 1.0);
  v_at = a_corner * outer;
  v_color = vec4(a_color.rgb, 1.0) * a_color.a * a_style.z;
  v_stroke = vec4(a_stroke.rgb, 1.0) * a_stroke.a * a_style.w;
  v_size = a_style.xy;
}`;

export const dotFragment = `#version 300 es
precision mediump float;
uniform float u_dpr;
in vec2 v_at;
in vec4 v_color;
in vec4 v_stroke;
in vec2 v_size;
out vec4 color;
void main() {
  float r = length(v_at);
  float aa = 1.0 / u_dpr;
  float inner = clamp((v_size.x - r) / aa + 0.5, 0.0, 1.0);
  float outer = clamp((v_size.x + v_size.y - r) / aa + 0.5, 0.0, 1.0);
  color = mix(v_stroke, v_color, v_size.y > 0.0 ? inner : 1.0) * outer;
}`;

/** Road plates: images from an atlas, each at its place on the world, its size in CSS pixels. */
export const iconVertex = `#version 300 es
in vec2 a_world;
in vec2 a_corner;
in vec2 a_tex;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_px;
uniform vec2 u_atlas_size;
out vec2 v_tex;
void main() {
  gl_Position = vec4(a_world * u_scale + u_offset + a_corner * u_px, 0.0, 1.0);
  v_tex = a_tex / u_atlas_size;
}`;

export const iconFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_icons;
in vec2 v_tex;
out vec4 color;
void main() {
  color = texture(u_icons, v_tex);
}`;

/** A raster tile (OpenStreetMap's own map): a quad over its place, its image or the part of an ancestor's standing in for it. */
export const rasterVertex = `#version 300 es
in vec2 a_unit;
uniform vec4 u_rect;
uniform vec4 u_uv;
out vec2 v_uv;
void main() {
  gl_Position = vec4(u_rect.xy + a_unit * u_rect.zw, 0.0, 1.0);
  v_uv = u_uv.xy + a_unit * u_uv.zw;
}`;

export const rasterFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_image;
in vec2 v_uv;
out vec4 color;
void main() {
  color = texture(u_image, v_uv);
}`;

/**
 * The transit layer's lines (transit.ts), as transit-style.ts has MapLibre
 * draw them: a strand at its place across its corridor (its slot from the
 * middle, in strands, times the spacing at the zoom), in its colour, or a
 * corridor's casing as wide as its strands with a margin; a brought-out
 * line's twin only where its corridor's bits (`u_lit`, by corridor) have
 * the slot, with no width elsewhere.
 */
export const transitVertex = `#version 300 es
in vec2 a_pos;
in vec4 a_extrude;
in float a_distance;
// The strand's place from its corridor's middle (strands), the corridor's strands, its id.
in vec3 a_strand;
in vec4 a_color;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_px;
uniform float u_per_unit;
uniform float u_half_pixel;
uniform float u_width;
uniform float u_spacing;
// A casing's margin past its strands, or below zero for a strand.
uniform float u_casing;
// 1 where strands stand in their places; 0 for one line down the middle (zoomed out).
uniform float u_shifted;
// A brought-out line's slot, its twin drawn only where the corridor has it; or below zero.
uniform float u_slot;
uniform highp sampler2D u_lit;
// Every strand in one colour (a mode drawn as one line, a casing); its alpha 0 for each its own.
uniform vec4 u_color;
// How much of a strand's colour is kept, mixed toward the paper.
uniform float u_keep;
uniform vec3 u_paper;
uniform float u_opacity;
out vec2 v_normal;
out float v_distance;
out float v_outset;
out vec4 v_color;
void main() {
  float width = u_casing >= 0.0 ? (a_strand.y - 1.0) * u_spacing + u_width + u_casing : u_width;
  if (u_slot >= 0.0) {
    int id = int(a_strand.z);
    float bits = texelFetch(u_lit, ivec2(id % 2048, id / 2048), 0).r;
    if (mod(floor(bits / exp2(u_slot)), 2.0) < 0.5) width = 0.0;
  }
  float outset = width > 0.0 ? width / 2.0 + u_half_pixel : 0.0;
  float offset = u_shifted * a_strand.x * u_spacing;
  vec2 extrude = a_extrude.xy / 63.0;
  float side = a_extrude.z;
  gl_Position = vec4(a_pos * u_scale + u_offset + extrude * (outset - side * offset) * u_px, 0.0, 1.0);
  v_normal = a_extrude.zw;
  v_distance = a_distance * u_per_unit;
  v_outset = outset;
  vec3 rgb = u_color.a > 0.0 ? u_color.rgb : a_color.rgb;
  rgb = mix(u_paper, rgb, u_keep);
  v_color = vec4(rgb * u_opacity, u_opacity);
}`;

export const transitFragment = `#version 300 es
precision highp float;
uniform float u_blur;
in vec2 v_normal;
in float v_distance;
in float v_outset;
in vec4 v_color;
out vec4 color;
${dashGlsl}
void main() {
  float distance = length(v_normal) * v_outset;
  float alpha = clamp((v_outset - distance) / u_blur, 0.0, 1.0);
  alpha *= dashCoverage(v_distance, distance, v_outset, u_blur, false);
  color = v_color * alpha;
}`;

/**
 * An image placed on the map (images.ts: the transit layer's stations,
 * names and badges): a quad about its place, sized by its ladder's factor
 * at the view's zoom, moved from it and turned with the map.
 */
export const imageVertex = `#version 300 es
in vec2 a_world;
// The corner from the image's middle, in pixels at a factor of one; where it lies on the atlas.
in vec2 a_corner;
in vec2 a_tex;
// Its turn (radians, clockwise), its ladder, its opacity.
in vec3 a_params;
// Its middle moved from its place, turned with it (pixels at a factor of one).
in vec2 a_shift;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_px;
uniform vec2 u_atlas_size;
uniform float u_factors[16];
out vec2 v_tex;
out float v_opacity;
void main() {
  float factor = u_factors[int(a_params.y)];
  vec2 corner = (a_corner + a_shift) * factor;
  float c = cos(a_params.x);
  float s = sin(a_params.x);
  vec2 turned = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c);
  gl_Position = vec4(a_world * u_scale + u_offset + turned * u_px, 0.0, 1.0);
  v_tex = a_tex / u_atlas_size;
  v_opacity = a_params.z;
}`;

export const imageFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_atlas;
in vec2 v_tex;
in float v_opacity;
out vec4 color;
void main() {
  color = texture(u_atlas, v_tex) * v_opacity;
}`;
