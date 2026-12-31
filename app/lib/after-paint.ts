/**
 * Runs something once the next frame has been painted, in a task of its
 * own: what follows from a press but isn't what answers it. Says how to
 * call it off.
 */
export function afterPaint(run: () => void) {
  let task = 0;
  const frame = requestAnimationFrame(() => {
    task = window.setTimeout(run);
  });
  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(task);
  };
}
