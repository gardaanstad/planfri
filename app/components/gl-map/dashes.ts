/**
 * Dashes held to the ground. A dashed line's pattern is laid in CSS pixels
 * at a whole zoom (its anchor) and grows and shrinks with the map from
 * there, so while the map zooms each dash stays where it is on the line, as
 * everything else on the map does. Laid afresh in pixels at every frame's
 * zoom, the dashes slid along their lines as the map zoomed, the faster the
 * farther from a line's start.
 *
 * Once the zoom has gone more than `reach` from the anchor, the pattern is
 * laid again at the nearest whole zoom, the old one fading out as the new
 * one fades in, as MapLibre's dashes cross from one zoom to the next. The
 * reach past half a step keeps a pinch held about a half step from
 * flipping it to and fro; the dashes are never more than half again or
 * less than two thirds their length.
 */
import type { Camera } from "./camera";

/** How far the zoom goes from the anchor before the pattern is laid again. */
const reach = 0.6;

/** The line programs' uniforms for dashes (shaders.ts' `dashCoverage`). */
type DashUniforms = Record<string, WebGLUniformLocation | null>;

export class GroundDashes {
  private zoom = 0;
  private anchor = Number.NaN;
  /** The anchor fading out, and since when. */
  private previous = Number.NaN;
  private since = -Infinity;
  /** The old pattern's share of each dash, 1 to 0 as it fades out. */
  private weight = 0;
  /** Whether a dashed line drew this frame with the old pattern still fading. */
  private drewFading = false;
  /** How long the old pattern takes to fade out, in milliseconds (none where motion is reduced). */
  fade = 300;

  /** Follows the view to this frame, before its lines are drawn. */
  update(camera: Camera, now: number) {
    this.zoom = camera.zoom;
    this.drewFading = false;
    if (!(Math.abs(this.zoom - this.anchor) <= reach)) {
      // The first frame's pattern comes at once, as does one after a jump
      // of more than a step (the old one's dashes would be huge or tiny).
      const anchor = Math.round(this.zoom);
      this.previous = Math.abs(anchor - this.anchor) <= 1 ? this.anchor : Number.NaN;
      this.since = now;
      this.anchor = anchor;
    }
    if (!Number.isNaN(this.previous) && (!this.fade || now - this.since >= this.fade)) this.previous = Number.NaN;
    this.weight = Number.isNaN(this.previous) ? 0 : 1 - (now - this.since) / this.fade;
  }

  /** Whether the frame drew a dash still fading, so another should follow; none in view, none needed. */
  get fading() {
    return this.drewFading;
  }

  /**
   * Sets a line's dashes for this frame: `dashes` is on and off in widths
   * of the line, `widthAt(zoom)` its width in CSS pixels at a camera zoom
   * (constant if left out); none, a solid line.
   */
  set(gl: WebGL2RenderingContext, uniforms: DashUniforms, dashes: readonly number[] | undefined, widthAt: (zoom: number) => number = () => 1) {
    const [a, b, c, d, fade] = this.values(dashes, widthAt);
    gl.uniform4f(uniforms.u_dashes, a, b, c, d);
    gl.uniform1f(uniforms.u_dash_fade, fade);
  }

  /** What `set` sets, `u_dashes`' four and `u_dash_fade`, for whoever sets them themselves; a line drawn with them. */
  values(dashes: readonly number[] | undefined, widthAt: (zoom: number) => number = () => 1): [number, number, number, number, number] {
    const on = dashes?.[0] ?? 0;
    const off = dashes?.[1] ?? 0;
    if (!(off > 0)) return [0, 0, 0, 0, 0];
    // Pixels at the anchor, then grown with the map to this frame's zoom.
    const at = (anchor: number) => widthAt(anchor) * 2 ** (this.zoom - anchor);
    const now = at(this.anchor);
    const before = this.weight > 0 ? at(this.previous) : 0;
    if (this.weight > 0) this.drewFading = true;
    return [on * now, off * now, on * before, off * before, this.weight];
  }
}
