/**
 * How the base map's names and plates come and go: each shows from a time,
 * or will be gone by one, and how much of it shows between is worked out as
 * it's drawn (shaders.ts's `fadeGlsl`), so nothing is written again while
 * it fades. Turned halfway, it goes back from where it was.
 */
export class Fades {
  /** Times are from here: the shader's numbers hold a day of milliseconds, not the page's. */
  private epoch = performance.now();
  /** How long a fade takes, in milliseconds. */
  length = 200;

  /** None where motion is reduced. */
  setReducedMotion(reduced: boolean) {
    // The shader divides by it: a millisecond is none.
    this.length = reduced ? 1 : 200;
  }

  now() {
    return performance.now() - this.epoch;
  }

  /** How much shows at a time, 0 to 1, of what shows from `at`, or is gone by it. */
  opacity(shown: boolean, at: number, now: number) {
    const passed = (now - at) / this.length;
    return Math.max(0, Math.min(1, shown ? passed : -passed));
  }

  /** When what shows as much as `opacity` now began to show, or will be gone. */
  turned(shown: boolean, opacity: number, now: number) {
    return shown ? now - opacity * this.length : now + opacity * this.length;
  }

  /** The time for a program's draws. */
  set(gl: WebGL2RenderingContext, uniform: WebGLUniformLocation | null, now: number) {
    gl.uniform2f(uniform, now, 1 / this.length);
  }
}
