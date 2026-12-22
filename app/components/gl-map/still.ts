/**
 * The map as it was last drawn, kept as an image while it stands still: what
 * moves over it (the transit layer's live vehicles) is then drawn over that,
 * without the map's few hundred draws, the many times a minute it moves.
 */
import { bindTexture, newTexture, type Program } from "./gl";

export class Still {
  private texture: WebGLTexture | null = null;
  /** Whether it's the map as it stands. */
  taken = false;
  /** Whether the canvas can be copied here, found out the first time: where it can't, the map's drawn whole each time. */
  private works: boolean | null = null;

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
  ) {}

  /** Takes what's drawn on the canvas so far this frame. */
  take({ width, height }: { width: number; height: number }) {
    const { gl } = this;
    if (this.works === false) return;
    // What went wrong before isn't its doing.
    if (this.works === null) gl.getError();
    this.texture ??= newTexture(gl, false);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, 0, width, height, 0);
    this.works ??= gl.getError() === gl.NO_ERROR;
    this.taken = this.works;
  }

  /** The map is drawn otherwise now. */
  stale() {
    this.taken = false;
  }

  /** Puts it back on the canvas. */
  draw() {
    const { gl, program, texture } = this;
    if (!texture) return;
    gl.useProgram(program.program);
    bindTexture(gl, 0, texture, program.uniforms.u_image);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Nothing moves over the map any more: its few megabytes are let go of. */
  drop() {
    this.taken = false;
    this.gl.deleteTexture(this.texture);
    this.texture = null;
  }
}
