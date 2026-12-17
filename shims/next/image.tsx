/**
 * `next/image` without Next.js: the same `<img>` attributes Next renders
 * (after next/dist/shared/lib/get-img-props.js with Next's default config),
 * for the props this app passes: `src` as a string, numeric `width` and
 * `height`, `fill`, `sizes`, `loading`, `unoptimized`. It points at the
 * server's image optimizer (`/_image`, server/image.ts).
 */
import { useState, type CSSProperties, type ImgHTMLAttributes, type Ref } from "react";

export const imagePath = "/_image";

/**
 * Each width of each photo is made once and kept by the CDN, so few widths,
 * all for the galleries: the panel's (540 px, 1080 at 2x), a phone's width
 * (1080 at 2x, 1280 for a 3x phone, which would otherwise jump to 1920 at
 * nearly twice the bytes) and the lightbox's (1120, 1920 at 2x); smaller
 * previews take the gallery's file too. No thumbnail widths: nothing on the
 * site shows a thumbnail. server/image.ts makes only these.
 */
export const deviceSizes = [640, 1080, 1280, 1920];
export const imageSizes: number[] = [];
/** Uploads never change, so a made one is kept for 31 days. */
export const imageMaxAge = 2678400;
const allSizes = [...deviceSizes, ...imageSizes].sort((a, b) => a - b);
/** Next 16 allows only quality 75 unless configured; so does server/image.ts. */
const quality = 75;

export type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height" | "loading"> & {
  src: string;
  width?: number;
  height?: number;
  fill?: boolean;
  loading?: "lazy" | "eager";
  unoptimized?: boolean;
  ref?: Ref<HTMLImageElement>;
};

const fillStyle: CSSProperties = { position: "absolute", height: "100%", width: "100%", left: 0, top: 0, right: 0, bottom: 0 };

const loader = (src: string, width: number) =>
  `${imagePath}?url=${encodeURIComponent(src)}&w=${width}&q=${quality}`;

/** The widths to offer: by `sizes` (`w`), or 1x and 2x a fixed width (`x`). */
function getWidths(width: number | undefined, sizes: string | undefined) {
  if (sizes) {
    const percentSizes = [...sizes.matchAll(/(^|\s)(1?\d?\d)vw/g)].map((m) => parseInt(m[2]));
    if (!percentSizes.length) return { widths: allSizes, kind: "w" };
    const smallestRatio = Math.min(...percentSizes) * 0.01;
    return { widths: allSizes.filter((s) => s >= deviceSizes[0] * smallestRatio), kind: "w" };
  }
  if (width === undefined) return { widths: deviceSizes, kind: "w" };
  const widths = [width, width * 2].map((w) => allSizes.find((p) => p >= w) ?? allSizes[allSizes.length - 1]);
  return { widths: [...new Set(widths)], kind: "x" };
}

export function getImageProps(props: ImageProps, state = { showAltText: false }) {
  const { src, sizes, unoptimized = false, loading, fill = false, style, decoding = "async", ...rest } = props;
  const { fetchPriority, width, height, className, ...others } = rest; // written in Next's order, below
  const inline = !src || /^(data|blob):/.test(src);
  const optimized = !unoptimized && !inline && !src.split("?", 1)[0].endsWith(".svg");
  const lazy = (loading ?? "lazy") === "lazy" && !inline;
  let attrs: { src: string; srcSet?: string; sizes?: string } = { src };
  if (optimized) {
    const { widths, kind } = getWidths(width, sizes);
    attrs = {
      sizes: !sizes && kind === "w" ? "100vw" : sizes,
      srcSet: widths.map((w, i) => `${loader(src, w)} ${kind === "w" ? w : i + 1}${kind}`).join(", "),
      src: loader(src, widths[widths.length - 1]),
    };
  }
  return {
    props: {
      ...others,
      loading: lazy ? ("lazy" as const) : loading,
      fetchPriority,
      width,
      height,
      decoding,
      className,
      style: { ...(fill ? fillStyle : {}), ...(state.showAltText ? {} : { color: "transparent" }), ...style },
      sizes: attrs.sizes,
      srcSet: attrs.srcSet,
      src: attrs.src,
    },
    fill,
  };
}

export default function Image({ ref, onError, ...props }: ImageProps) {
  const [showAltText, setShowAltText] = useState(false);
  const { props: img, fill } = getImageProps(props, { showAltText });
  return (
    // eslint-disable-next-line jsx-a11y/alt-text -- the caller's alt is in img
    <img
      {...img}
      ref={ref}
      data-nimg={fill ? "fill" : "1"}
      onError={(event) => {
        setShowAltText(true);
        onError?.(event);
      }}
    />
  );
}
