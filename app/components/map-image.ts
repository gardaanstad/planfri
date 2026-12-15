/**
 * A canvas to draw an image the map takes (`addImage`) on, read back with
 * `getImageData`. It's kept on the CPU: a canvas the GPU draws makes each
 * read wait for the GPU, about 18 ms an image, and a project opened at a
 * street's zoom asked for half a dozen road plates at once.
 */
export function imageContext() {
  return document.createElement("canvas").getContext("2d", { willReadFrequently: true });
}
