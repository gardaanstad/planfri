/**
 * `next/image` without Next.js: the same `<img>` attributes Next renders
 * (a port of next/dist/shared/lib/get-img-props.js with Next's default
 * config), pointed at an image optimizer:
 *
 * - on Vercel, its own (`/_vercel/image`, configured under `images` in
 *   vercel.json, whose `sizes` must hold every width below);
 * - elsewhere, the server's sharp endpoint (`/_image`, server/image.ts).
 *
 * `imagePath` is fixed at build time (vite.config.mts).
 */
import { useState, type CSSProperties, type ImgHTMLAttributes, type Ref } from "react";
import { preload as preloadResource } from "react-dom";

declare const __IMAGE_PATH__: string;
export const imagePath = typeof __IMAGE_PATH__ === "string" ? __IMAGE_PATH__ : "/_image";

/** Next's defaults; vercel.json's `images.sizes` lists the same widths. */
export const deviceSizes = [640, 750, 828, 1080, 1200, 1920, 2048, 3840];
export const imageSizes = [32, 48, 64, 96, 128, 256, 384];
const allSizes = [...deviceSizes, ...imageSizes].sort((a, b) => a - b);
/** Next 16 allows only quality 75 unless configured; so does vercel.json. */
const quality = 75;

type StaticImageData = { src: string; width: number; height: number; blurDataURL?: string };

export type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height" | "loading"> & {
  src: string | StaticImageData;
  width?: number | `${number}`;
  height?: number | `${number}`;
  fill?: boolean;
  /** @deprecated in Next 16 for `preload`; both preload the image. */
  priority?: boolean;
  preload?: boolean;
  loading?: "lazy" | "eager";
  quality?: number | `${number}`;
  unoptimized?: boolean;
  placeholder?: "empty" | "blur" | `data:image/${string}`;
  blurDataURL?: string;
  overrideSrc?: string;
  onLoadingComplete?: (img: HTMLImageElement) => void;
  ref?: Ref<HTMLImageElement>;
};

const loader = (src: string, width: number) =>
  `${imagePath}?url=${encodeURIComponent(src)}&w=${width}&q=${quality}`;

function getInt(x: unknown) {
  if (typeof x === "number") return Number.isFinite(x) ? x : NaN;
  if (typeof x === "string" && /^[0-9]+$/.test(x)) return parseInt(x, 10);
  return x === undefined ? undefined : NaN;
}

function getWidths(width: number | undefined, sizes: string | undefined) {
  if (sizes) {
    const percentSizes = [...sizes.matchAll(/(^|\s)(1?\d?\d)vw/g)].map((m) => parseInt(m[2]));
    if (percentSizes.length) {
      const smallestRatio = Math.min(...percentSizes) * 0.01;
      return { widths: allSizes.filter((s) => s >= deviceSizes[0] * smallestRatio), kind: "w" };
    }
    return { widths: allSizes, kind: "w" };
  }
  if (typeof width !== "number") return { widths: deviceSizes, kind: "w" };
  const widths = [
    ...new Set([width, width * 2].map((w) => allSizes.find((p) => p >= w) || allSizes[allSizes.length - 1])),
  ];
  return { widths, kind: "x" };
}

export function getImageProps(props: ImageProps, state = { showAltText: false }) {
  /* eslint-disable @typescript-eslint/no-unused-vars -- props Next reads that this doesn't */
  const {
    src: input,
    sizes: sizesInput,
    unoptimized: unoptimizedInput = false,
    priority = false,
    preload = false,
    loading,
    className,
    quality: _quality,
    width,
    height,
    fill = false,
    style,
    overrideSrc,
    onLoadingComplete: _onLoadingComplete,
    placeholder = "empty",
    blurDataURL: _blurDataURL,
    fetchPriority,
    decoding = "async",
    ...rest
  } = props;
  /* eslint-enable @typescript-eslint/no-unused-vars */
  let unoptimized = unoptimizedInput;
  let widthInt = getInt(width);
  let heightInt = getInt(height);
  const src = typeof input === "string" ? input : input.src;
  if (typeof input !== "string" && !fill && !widthInt && !heightInt) {
    widthInt = input.width;
    heightInt = input.height;
  }
  let isLazy = !priority && !preload && (loading === "lazy" || loading === undefined);
  if (!src || src.startsWith("data:") || src.startsWith("blob:")) {
    unoptimized = true;
    isLazy = false;
  }
  if (src.split("?", 1)[0].endsWith(".svg")) unoptimized = true;

  const imgStyle: CSSProperties = {
    ...(fill ? { position: "absolute", height: "100%", width: "100%", left: 0, top: 0, right: 0, bottom: 0 } : {}),
    ...(state.showAltText ? {} : { color: "transparent" }),
    ...style,
  };
  const placeholderStyle: CSSProperties =
    placeholder !== "empty" && placeholder !== "blur"
      ? {
          backgroundSize: "cover",
          backgroundPosition: imgStyle.objectPosition?.toString() || "50% 50%",
          backgroundRepeat: "no-repeat",
          backgroundImage: `url("${placeholder}")`,
        }
      : {};

  let attrs: { src: string; srcSet?: string; sizes?: string };
  if (unoptimized) attrs = { src, srcSet: undefined, sizes: undefined };
  else {
    const { widths, kind } = getWidths(widthInt, sizesInput);
    attrs = {
      sizes: !sizesInput && kind === "w" ? "100vw" : sizesInput,
      srcSet: widths.map((w, i) => `${loader(src, w)} ${kind === "w" ? w : i + 1}${kind}`).join(", "),
      src: loader(src, widths[widths.length - 1]),
    };
  }
  return {
    props: {
      ...rest,
      loading: isLazy ? ("lazy" as const) : loading,
      fetchPriority,
      width: widthInt,
      height: heightInt,
      decoding,
      className,
      style: { ...imgStyle, ...placeholderStyle },
      sizes: attrs.sizes,
      srcSet: attrs.srcSet,
      src: overrideSrc || attrs.src,
    },
    meta: { unoptimized, preload: preload || priority, placeholder, fill },
  };
}

export default function Image({ ref, onError, onLoad, onLoadingComplete, ...props }: ImageProps) {
  const [showAltText, setShowAltText] = useState(false);
  const { props: img, meta } = getImageProps(props, { showAltText });
  if (meta.preload)
    preloadResource(img.src, {
      as: "image",
      imageSrcSet: img.srcSet,
      imageSizes: img.sizes,
      crossOrigin: img.crossOrigin,
      referrerPolicy: img.referrerPolicy,
      fetchPriority: img.fetchPriority,
    });
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- the caller's alt is in img
    <img
      {...img}
      ref={ref}
      data-nimg={meta.fill ? "fill" : "1"}
      onLoad={(event) => {
        onLoad?.(event);
        onLoadingComplete?.(event.currentTarget);
      }}
      onError={(event) => {
        setShowAltText(true);
        onError?.(event);
      }}
    />
  );
}
