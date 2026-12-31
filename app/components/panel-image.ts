/**
 * A project panel's photos as they're fetched: their `sizes`, and the cover
 * fetched ahead, apart from the gallery's code (image-gallery.tsx), which
 * the list doesn't load until it shows photos.
 */
import { getImageProps } from "next/image";
import { panelSizing } from "./use-sidebar-mode";

/** For the widest the panel is before anyone resizes it. */
export const panelImageSizes = `(max-width: 768px) 100vw, ${panelSizing.widest}px`;

const preloaded = new Set<string>();
/**
 * A project's cover fetched ahead, as its panel's gallery will ask for it
 * (the same widths and `sizes`), while a pointer rests on its card: it's
 * there as the panel opens instead of a moment after.
 */
export function preloadPanelImage(src: string) {
  if (preloaded.has(src)) return;
  preloaded.add(src);
  const { props } = getImageProps({ src, alt: "", sizes: panelImageSizes, fill: true });
  const image = new window.Image();
  if (props.sizes) image.sizes = props.sizes;
  if (props.srcSet) image.srcset = props.srcSet;
  image.src = props.src;
}
