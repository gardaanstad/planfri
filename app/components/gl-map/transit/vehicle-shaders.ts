/** The live vehicles' program (vehicles.ts): each an instance of a quad, glided and turned on the GPU, its shape worked out pixel by pixel. */
import { discOf } from "../../transit-vehicle-shape";

export const vehicleVertex = `#version 300 es
layout(location = 0) in vec2 a_corner;
// From x, y and to x, y: world pixels at zoom 0, from the anchor.
layout(location = 1) in vec4 a_path;
// When it sets off on the leg and how long it takes (seconds), its kind, and
// what holds of it, added: 1 open, 2 pointed at, 4 nothing known of how it
// lies, 8 under way, 16 on its track but which way it faces not known.
layout(location = 2) in vec4 a_motion;
// Colour and opacity.
layout(location = 3) in vec4 a_color;
// The shift onto its strand at the leg's start and end, in CSS pixels.
layout(location = 4) in vec4 a_shift;
// Which way it faces at the leg's start and end, in radians; and how far to
// its right its track has turned by its ends, in CSS pixels.
layout(location = 5) in vec4 a_lies;
uniform vec2 u_offset;
uniform float u_scale;
uniform vec2 u_canvas;
uniform float u_ratio;
uniform float u_now;
// By kind: half its width, half its length, its rim, and whether it shows.
uniform vec4 u_kinds[6];
out vec2 v_at;
flat out vec4 v_size;
flat out vec4 v_color;
flat out ivec2 v_what;
flat out float v_bow;
// Screen down, turned as v_at is: where the shadow falls.
flat out vec2 v_down;
void main() {
  int kind = int(a_motion.z);
  int state = int(a_motion.w);
  vec4 size = u_kinds[kind];
  bool turned = (state & 4) == 0;
  bool lit = (state & 3) != 0;
  if (!turned) size.y = size.x = size.x * ${discOf};
  if (lit) size.xy *= 1.14;
  float t = a_motion.y > 0.0 ? clamp((u_now - a_motion.x) / a_motion.y, 0.0, 1.0) : 1.0;
  vec2 at = mix(a_path.xy, a_path.zw, t) * u_scale + u_offset + mix(a_shift.xy, a_shift.zw, t) * u_ratio;
  // Its own frame, ahead up, with room for its rim, its shadow and its glow.
  float room = size.z + (lit ? 6.0 : 4.5);
  vec2 far = size.xy + room;
  float bow = turned ? mix(a_lies.z, a_lies.w, t) : 0.0;
  // Its ends reach further aside than its middle, more so past them.
  float ends = far.y / size.y;
  far.x += abs(bow) * ends * ends;
  vec2 local = a_corner * far;
  // A boat's wake, behind it.
  if (kind == 3 && turned && (state & 8) != 0) {
    local.x = a_corner.x * (far.x + size.y * 0.7);
    if (a_corner.y > 0.0) local.y += size.y * 1.8;
  }
  float facing = turned ? mix(a_lies.x, a_lies.y, t) : 0.0;
  float c = cos(facing);
  float s = sin(facing);
  v_at = local;
  v_size = size;
  v_color = a_color;
  v_what = ivec2(kind, state);
  v_bow = bow;
  v_down = vec2(s, c);
  vec2 px = at + vec2(local.x * c - local.y * s, local.x * s + local.y * c) * u_ratio;
  gl_Position = size.w > 0.5
    ? vec4(px / u_canvas * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0)
    : vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const vehicleFragment = `#version 300 es
precision highp float;
in vec2 v_at;
flat in vec4 v_size;
flat in vec4 v_color;
flat in ivec2 v_what;
flat in float v_bow;
flat in vec2 v_down;
uniform vec3 u_halo;
uniform float u_ratio;
// Water parted, over the map's.
uniform vec4 u_foam;
// How much of its shape what runs on rails has (transit-vehicle-shape.ts).
uniform float u_shape;
out vec4 paint;
// How much of a device pixel lies inside, at a distance in CSS pixels.
float cover(float d) {
  return clamp(0.5 - d * u_ratio, 0.0, 1.0);
}
vec4 over(vec4 below, vec3 color, float alpha) {
  return vec4(color * alpha, alpha) + below * (1.0 - alpha);
}
// The distance to a box with round corners, half its size h, about the origin.
float box(vec2 p, vec2 h, float r) {
  vec2 q = abs(p) - h + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
// A hull: round at the stern, its sides coming together at the bow.
float hull(vec2 p, vec2 h) {
  float ahead = clamp((-p.y - h.y * 0.05) / (h.y * 0.95), 0.0, 1.0);
  float side = h.x * (1.0 - ahead * ahead);
  float slope = 2.0 * h.x * ahead / h.y;
  float bow = (abs(p.x) - side) / sqrt(1.0 + slope * slope);
  return p.y < 0.0 ? max(bow, -p.y - h.y) : box(p + vec2(0.0, h.y * 0.5), vec2(h.x, h.y * 1.5), h.x * 0.55);
}
// What runs on rails: its nose drawn out to half an ellipse, its tail squarer.
// With no telling which way it faces, both ends are as round.
float body(vec2 p, vec2 h, float nose) {
  if ((v_what.y & 16) != 0) return box(p, h, h.x);
  float y = p.y + h.y - nose;
  if (y >= 0.0) return box(p + vec2(0.0, h.y * 0.5), vec2(h.x, h.y * 1.5), h.x * mix(1.0, 0.6, u_shape));
  vec2 q = vec2(p.x, y) / vec2(h.x, nose);
  float k = length(q);
  return k * (k - 1.0) / max(1e-4, length(q / vec2(h.x, nose)));
}
const float noses[6] = float[6](2.1, 1.7, 1.5, 0.0, 1.2, 0.0);
const float cars[6] = float[6](4.0, 3.0, 2.0, 1.0, 1.0, 1.0);
// A vehicle's outline, ahead up.
float outline(vec2 p) {
  vec2 h = v_size.xy;
  if ((v_what.y & 4) != 0) return length(p) - h.x;
  if (v_what.x == 3) return hull(p, h);
  // A bus is square; what's no longer than it's wide is a dot.
  if (v_what.x == 5) return box(p, h, h.x * mix(1.0, p.y < 0.0 ? 0.62 : 0.55, smoothstep(1.05, 1.7, h.y / h.x)));
  return body(p, h, min(h.x * mix(1.0, noses[v_what.x], u_shape), h.y));
}
// A point of the quad in the vehicle's own frame, its track made straight.
vec2 straight(vec2 p) {
  float y = p.y / v_size.y;
  float slope = 2.0 * v_bow * y / v_size.y;
  return vec2((p.x - v_bow * y * y) / sqrt(1.0 + slope * slope), p.y);
}
void main() {
  vec2 h = v_size.xy;
  float rim = v_size.z;
  bool turned = (v_what.y & 4) == 0;
  int kind = v_what.x;
  vec2 at = straight(v_at);
  float body = outline(at);
  vec4 p = vec4(0.0);
  if (kind == 3 && turned && (v_what.y & 8) != 0) {
    // Two waves drawn out from the stern, dying away.
    float behind = (at.y - h.y * 0.6) / (h.y * 2.2);
    float wave = abs(abs(at.x) - h.x * 0.75 - max(0.0, at.y - h.y * 0.6) * 0.3) - 0.7;
    if (behind > 0.0) p = over(p, u_foam.rgb, u_foam.a * cover(wave) * max(0.0, 1.0 - behind));
  }
  // A soft shadow, a pixel down.
  float shadow = outline(straight(v_at - v_down * 1.2)) - rim;
  p = over(p, vec3(0.0), 0.2 * (1.0 - smoothstep(-1.0, 3.2, shadow)));
  if ((v_what.y & 3) != 0) p = over(p, v_color.rgb, 0.35 * cover(body - rim - 3.0));
  p = over(p, vec3(0.0), 0.16 * cover(body - rim - 0.8));
  p = over(p, u_halo, cover(body - rim));
  p = over(p, v_color.rgb, cover(body));
  if (turned && kind == 3) {
    // The deckhouse, aft.
    float glass = smoothstep(2.0, 2.8, h.x);
    p = over(p, u_halo, 0.92 * glass * cover(box(at - vec2(0.0, h.y * 0.22), vec2(h.x * 0.48, h.y * 0.38), h.x * 0.22)));
    p = over(p, v_color.rgb, smoothstep(3.2, 4.0, h.x) * cover(box(at - vec2(0.0, h.y * 0.02), vec2(h.x * 0.3, h.x * 0.14), h.x * 0.1)));
  } else if (turned && kind == 5) {
    // The roof, a little lighter, and the windscreen, bowed as the front is.
    p = over(p, mix(v_color.rgb, vec3(1.0), 0.2), smoothstep(3.2, 4.0, h.x) * cover(box(at - vec2(0.0, h.x * 0.5), vec2(h.x * 0.46, h.y - h.x * 1.35), h.x * 0.25)));
    vec2 q = vec2(at.x, at.y + h.y - h.x * 0.72 - at.x * at.x / h.x * 0.28);
    p = over(p, u_halo, 0.95 * smoothstep(2.0, 2.8, h.x) * step(h.x * 1.4, h.y) * cover(box(q, h.x * vec2(0.62, 0.27), h.x * 0.2)));
  } else if (turned) {
    // Close in, the gaps between its cars, all as long.
    float car = 2.0 * h.y / cars[kind];
    float k = round((at.y + h.y) / car);
    float gap = abs(at.y + h.y - k * car) - 0.13 * h.x;
    if (k > 0.5 && k < cars[kind] - 0.5) p = over(p, u_halo, smoothstep(0.7, 1.0, u_shape) * cover(gap) * cover(body - 0.4));
  }
  paint = p * v_color.a;
}`;
