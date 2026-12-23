/**
 * The transit layer's programs (WebGL2): its lines (lines.ts), and its
 * stations, badges and names (marks.ts). Each draws all that's in view at
 * once: what differs from mode to mode is in arrays the vertices pick from,
 * and what's brought out, picked or under the pointer in a table of bits by
 * feature (states.ts).
 */
import { dashGlsl, fadeGlsl, placeGlsl } from "../shaders";

/** A feature's bits: which of its strands (or, a mark, whether it) is brought out, then whether it's picked, or under the pointer. */
const stateGlsl = `
uniform highp usampler2D u_states;
uint stateOf(float id) {
  int at = int(id);
  return texelFetch(u_states, ivec2(at & 1023, at >> 10), 0).r;
}`;

export const linesVertex = `#version 300 es
in vec2 a_pos;
in vec4 a_extrude;
in float a_distance;
// How fast it moves over to its right, in strands to a pixel of zoom 0.
in float a_lean;
// Its region's corner, in quarters of zoom 0's pixel.
in vec2 a_corner;
// Its mode, what it is (0 a strand, 1 a band as wide as so many, 2 a strand's edge, 3 the gap about a strand where it crosses others), the strand's slot, and how many strands.
in vec4 a_part;
// Its place from the corridor's middle, in 256ths of a strand; and its width to its mode's, in 64ths.
in vec2 a_place;
in float a_id;
in vec4 a_color;
// When it opened and when it closed, in years from 1850: 0 and 255 where that's not told, or not so.
in vec2 a_years;
uniform vec2 u_px;
uniform float u_per_unit;
uniform float u_half_pixel;
// By mode: a strand's width, how far apart they are, the edge's margin and how much of the mode shows.
uniform vec4 u_modes[5];
// By mode: every line's colour where they share one, else no alpha.
uniform vec4 u_ones[5];
uniform vec4 u_dashes[5];
uniform float u_dash_fades[5];
uniform vec3 u_edge;
uniform vec3 u_paper;
// How much of a strand's colour is kept, mixed toward the paper; how far those too dark for the tone are lifted.
uniform float u_keep;
uniform float u_lift;
// How far lines are faded back while others are brought out; and whether only those are drawn.
uniform float u_dim;
uniform bool u_lit_only;
uniform float u_opacity;
// The year shown, counted alike; and a line new then: its colour, and for how many years it is (0, never).
uniform float u_year;
uniform vec4 u_fresh;
${placeGlsl}
${stateGlsl}
out vec2 v_normal;
out float v_distance;
out float v_outset;
out vec4 v_color;
flat out vec4 v_dashes;
flat out float v_dash_fade;
void main() {
  int mode = int(a_part.x);
  int kind = int(a_part.y);
  bool band = kind == 1;
  bool strand = kind == 0;
  vec4 look = u_modes[mode];
  float width = look.x * a_place.y / 64.0;
  float shows = look.w * u_opacity;
  uint state = stateOf(a_id);
  bool lit = band || a_part.w < 1.5 ? (state & 255u) != 0u : (state >> uint(a_part.z) & 1u) != 0u;
  if (band) width = look.z > 0.0 ? (a_part.w - 1.0) * look.y + width + look.z : 0.0;
  else if (kind == 2) width = look.z > 0.0 ? width + look.z : 0.0;
  // As far as the strand beside it, which it doesn't touch.
  else if (kind == 3) width = look.y > width ? 2.0 * look.y - width - 0.3 : 0.0;
  if (u_lit_only) {
    // Brought out over the rest, on edges of their own.
    if (!lit || band) width = 0.0;
    else if (strand) width = max(width * 1.12, 2.2);
    // Whatever its mode's zoom.
    shows = u_opacity * u_dim;
  } else if (strand) shows *= mix(1.0, 0.16, u_dim);
  else if (kind == 3) shows *= 1.0 - u_dim;
  // Not there before it opened, nor once it's closed, coming and going as the year does.
  shows *= clamp(u_year - a_years.x + 1.0, 0.0, 1.0) * (a_years.y > 254.5 ? 1.0 : clamp(a_years.y - u_year, 0.0, 1.0));
  float fresh = u_fresh.a > 0.0 && a_years.x > 0.0 && strand ? clamp((u_fresh.a - (u_year - a_years.x)) / 1.5, 0.0, 1.0) : 0.0;
  width *= 1.0 + 0.5 * fresh;
  if (shows <= 0.0) width = 0.0;
  float outset = width > 0.0 ? width / 2.0 + u_half_pixel : 0.0;
  float side = a_extrude.z;
  // Whole pixels apart from the rest, as they are taken below.
  vec2 corner = a_corner * 0.25;
  vec2 at = placed(vec4(floor(corner), fract(corner) + a_pos / 65536.0));
  vec2 out_ = a_extrude.xy / 1024.0;
  // Across the band as it lies: moving over, it's turned from its corridor.
  float lean = a_lean * look.y / (u_per_unit * 65536.0);
  vec2 across = (out_ + vec2(-out_.y, out_.x) * lean) / sqrt(1.0 + lean * lean);
  gl_Position = vec4(at + (across * outset - out_ * side * a_place.x / 256.0 * look.y) * u_px, 0.0, 1.0);
  v_normal = a_extrude.zw;
  v_distance = a_distance * u_per_unit;
  v_outset = outset;
  vec3 rgb = u_edge;
  if (strand) {
    rgb = u_ones[mode].a > 0.0 ? u_ones[mode].rgb : a_color.rgb;
    float light = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = mix(rgb, vec3(1.0), u_lift * clamp((0.34 - light) / 0.34, 0.0, 1.0));
    rgb = mix(u_paper, rgb, u_lit_only ? 1.0 : u_keep);
    rgb = mix(rgb, u_fresh.rgb, fresh);
  }
  v_color = vec4(rgb * shows, shows);
  v_dashes = strand ? u_dashes[mode] : vec4(0.0);
  v_dash_fade = u_dash_fades[mode];
}`;

export const linesFragment = `#version 300 es
precision highp float;
uniform float u_blur;
in vec2 v_normal;
in float v_distance;
in float v_outset;
in vec4 v_color;
flat in vec4 v_dashes;
flat in float v_dash_fade;
out vec4 color;
${dashGlsl}
void main() {
  float distance = length(v_normal) * v_outset;
  float alpha = clamp((v_outset - distance) / u_blur, 0.0, 1.0);
  alpha *= dashCoverage(v_dashes, v_dash_fade, v_distance, distance, v_outset, u_blur, false);
  color = v_color * alpha;
}`;

/**
 * Stations' pills, their rings and halos, badges' chips and plates: boxes
 * with round corners, an edge just inside them, each an instance about its
 * place. A pill's size follows its mode's strands (`u_modes`), so it lies
 * across them at every zoom between steps too.
 */
export const boxVertex = `#version 300 es
in vec2 a_unit;
in vec4 a_world;
// A pill: its mode, its strands less one, their shift, its turn. A chip: mode below zero, then where its middle lies from its place.
in vec4 a_pill;
// A pill: how much thicker than its mode's, how much it's grown (px), its edge (0, the mode's own), 0. A chip: half its size, its corner, its edge.
in vec4 a_box;
// Its feature; the zoom it comes in at; which bits it needs to show (0, always); the year it opened, from 1850 (0, not told).
in vec4 a_when;
in vec4 a_fill;
in vec4 a_edge;
in vec2 a_fade;
uniform vec2 u_px;
uniform float u_zoom;
// By mode: how far apart strands are, a pill's thickness, its edge, and how much of the mode shows.
uniform vec4 u_modes[5];
uniform float u_dim;
uniform float u_quiet;
uniform float u_year;
${placeGlsl}
${fadeGlsl}
${stateGlsl}
out vec2 v_at;
flat out vec2 v_half;
flat out vec2 v_corner;
flat out vec4 v_fill;
flat out vec4 v_edge;
void main() {
  uint state = stateOf(a_when.x);
  float shows = shows(a_fade.x, a_fade.y);
  bool marked = (state & 768u) != 0u;
  bool lit = (state & 255u) != 0u;
  shows *= mix(1.0, lit || marked ? 1.0 : 0.22, u_dim) * (marked ? 1.0 : u_quiet);
  // One brought out comes in sooner, and whatever its mode's zoom.
  float brought = lit ? u_dim : 0.0;
  vec2 middle;
  float turn = 0.0;
  if (a_pill.x < 0.0) {
    middle = a_pill.yz;
    v_half = a_box.xy;
    v_corner = a_box.zw;
  } else {
    vec4 look = u_modes[int(a_pill.x)];
    // Grown in on the way to its zoom, over a third of a step.
    // Across the bundle only where that shows.
    float strands = a_pill.y * look.w;
    look.w = max(look.w, brought);
    float in_ = look.w > 0.0 ? clamp((u_zoom - a_when.y + brought * 2.5) * 3.0 + 1.0, 0.0, 1.0) : 0.0;
    uint needs = uint(a_when.z);
    if (needs != 0u && (state & needs) == 0u) in_ = 0.0;
    in_ *= clamp(u_year - a_when.w + 1.0, 0.0, 1.0);
    float thick = look.y * a_box.x / 2.0;
    v_half = (vec2(strands * look.x / 2.0 + thick, thick) + a_box.y) * in_;
    v_corner = vec2(v_half.y, a_box.z > 0.0 ? a_box.z : look.z);
    turn = a_pill.w;
    middle = vec2(cos(turn), sin(turn)) * a_pill.z * look.x;
    shows *= look.w;
  }
  // Half a pixel past the edge, to soften it in.
  vec2 at = v_half.x > 0.0 && shows > 0.0 ? a_unit * (v_half + 0.75) : vec2(0.0);
  v_at = at;
  vec2 turned = vec2(at.x * cos(turn) - at.y * sin(turn), at.x * sin(turn) + at.y * cos(turn));
  gl_Position = vec4(placed(a_world) + (middle + turned) * u_px, 0.0, 1.0);
  v_fill = vec4(a_fill.rgb, 1.0) * a_fill.a * shows;
  v_edge = vec4(a_edge.rgb, 1.0) * a_edge.a * shows;
}`;

export const boxFragment = `#version 300 es
precision highp float;
uniform float u_dpr;
in vec2 v_at;
flat in vec2 v_half;
// Its corner's radius, and its edge's width.
flat in vec2 v_corner;
flat in vec4 v_fill;
flat in vec4 v_edge;
out vec4 color;
void main() {
  vec2 q = abs(v_at) - v_half + v_corner.x;
  float past = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - v_corner.x;
  float covers = clamp(0.5 - past * u_dpr, 0.0, 1.0);
  float inside = v_corner.y > 0.0 ? clamp(0.5 - (past + v_corner.y) * u_dpr, 0.0, 1.0) : 1.0;
  color = mix(v_edge, v_fill, inside) * covers;
}`;

/** Letters, from their distances to their edges (letters.ts): a halo under all of them first, then their ink. */
export const letterVertex = `#version 300 es
in vec2 a_unit;
in vec4 a_world;
// The letter's middle from its place, and half its size.
in vec4 a_box;
// Where it lies in the atlas: its corner, and its size.
in vec4 a_tex;
// Its feature, its pixels to the atlas's, and its halo's width.
in vec3 a_type;
in vec4 a_ink;
in vec4 a_halo;
in vec2 a_fade;
uniform vec2 u_px;
uniform vec2 u_atlas_size;
uniform bool u_halo;
uniform float u_dpr;
uniform float u_dim;
uniform float u_quiet;
${placeGlsl}
${fadeGlsl}
${stateGlsl}
out vec2 v_tex;
flat out vec4 v_color;
// The distance its ink or halo ends at, and how softly.
flat out vec2 v_edge;
void main() {
  uint state = stateOf(a_type.x);
  bool marked = (state & 768u) != 0u;
  bool lit = (state & 255u) != 0u;
  float shows = shows(a_fade.x, a_fade.y) * mix(1.0, lit || marked ? 1.0 : 0.22, u_dim) * (marked ? 1.0 : u_quiet);
  vec4 ink = u_halo ? a_halo : a_ink;
  shows *= ink.a;
  gl_Position = shows > 0.0 ? vec4(placed(a_world) + (a_box.xy + a_unit * a_box.zw) * u_px, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);
  v_tex = (a_tex.xy + (a_unit * 0.5 + 0.5) * a_tex.zw) / u_atlas_size;
  v_color = vec4(ink.rgb, 1.0) * shows;
  // The atlas holds an eighth of its range a pixel, a letter's edge at three quarters (letters.ts).
  float pixel = 0.125 / (a_type.y * u_dpr);
  v_edge = vec2(0.75 - (u_halo ? a_type.z / a_type.y * 0.125 : 0.0), pixel * (u_halo ? 1.0 : 0.62));
}`;

export const letterFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_atlas;
in highp vec2 v_tex;
flat in vec4 v_color;
flat in vec2 v_edge;
out vec4 color;
void main() {
  float distance = texture(u_atlas, v_tex).r;
  color = v_color * clamp((distance - v_edge.x) / (2.0 * v_edge.y) + 0.5, 0.0, 1.0);
}`;
