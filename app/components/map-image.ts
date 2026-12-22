let kept: CanvasRenderingContext2D | null = null;
/**
 * A canvas to draw an image the map takes (`addImage`) on, read back with
 * `getImageData` before another is asked for: the same one each time, as
 * making one took longer than drawing most images on it. Sizing it clears
 * it and what was set on it. It's kept on the CPU: a canvas the GPU draws
 * makes each read wait for the GPU, about 18 ms an image, and a project
 * opened at a street's zoom asked for half a dozen road plates at once.
 */
export function imageContext() {
  return (kept ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
}

/**
 * The page's font in, or not coming: what's drawn with it waits for this,
 * as an image drawn before is drawn in whatever the browser has instead,
 * and kept. All its weights are one file. Asked for by itself: the stand-in
 * listed after it (a font of the system's, sized as it) fails where there's
 * none, and the whole list with it, long before the font is in.
 */
export const pageFontIn = () =>
  document.fonts.load(`600 10px ${getComputedStyle(document.body).fontFamily.split(",")[0] || "sans-serif"}`).then(
    () => {},
    () => {},
  );
