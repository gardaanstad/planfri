"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Image, { getImageProps } from "next/image";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react";
import type { ProjectImage } from "../lib/data";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { defaultMaxWidth } from "./panel-resizer";

// Full screen, on a press: loaded as a pointer comes to a gallery, or a
// key to its photo.
const loadLightbox = () => import("./lightbox");
const Lightbox = dynamic(loadLightbox);

export const track = cx(
  "flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain",
  "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
);
export const slide = "relative h-full w-full shrink-0 snap-center snap-always";
// The gallery's steps: soft discs over the photo, halfway down its sides,
// shown under the pointer (always to touch). No backdrop blur: on a phone
// the photo runs to the sheet's edges, and Chrome's spills past them while
// the sheet floats.
const arrow = cx(
  "absolute top-1/2 z-1 inline-flex size-8.5 -translate-y-1/2 items-center justify-center rounded-full",
  "bg-surface/92 text-ink shadow-control hover:bg-surface",
  // 44px to touch around the 34px disc.
  "after:absolute after:-inset-1.25",
  "transition-opacity duration-150 motion-reduce:transition-none",
  "opacity-0 group-hover/gallery:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
);

const noSubscription = () => () => {};

/**
 * A slide's width, to the fraction of a pixel: `clientWidth` rounds, and
 * slots counted by it drift, a sliver of the next photo showing by the last.
 * Laid out, so a transform on the way in doesn't count.
 */
function span(strip: HTMLElement | null) {
  return strip ? parseFloat(getComputedStyle(strip).width) || 0 : 0;
}

/** An arrow's glide: quick off the mark, easing into the photo it ends on. */
const glideMs = 280;
const ease = (t: number) => 1 - (1 - t) ** 3;

/**
 * A scroll-snapped strip of slides that runs round: past the last photo
 * comes the first, and before the first the last, as copies standing either
 * end of the strip. Settled on a copy, the strip moves to the
 * photo itself without a frame between, so a swipe, an arrow or a key never
 * glides back across the rest. `snappy` swaps the glide for a quick fade
 * where there is a mouse.
 */
export function useSlides(count: number, start = 0, snappy = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(start);
  // The copies join once hydrated, so a page as served opens on the first
  // photo; then the strip moves along by one before it paints.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const loop = hydrated && count > 1;
  const shift = loop ? 1 : 0;
  // Where a swipe before hydration left it, as served without the copies.
  const served = useRef<number | null>(null);
  useLayoutEffect(() => {
    const strip = ref.current;
    if (loop || !strip || !span(strip)) return;
    served.current = Math.round(strip.scrollLeft / span(strip));
  }, [loop]);
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip || !span(strip) || !loop) return;
    const at = Math.min(count - 1, served.current ?? start);
    strip.scrollLeft = (at + 1) * span(strip);
    setIndex(at);
    // Only as the copies come; `start` is where it opens, not where it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loop]);
  // Keeps the slide in place when the strip resizes.
  const latest = useRef({ index, shift });
  useEffect(() => {
    latest.current = { index, shift };
  }, [index, shift]);
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const observer = new ResizeObserver(() => {
      const { index, shift } = latest.current;
      strip.scrollLeft = (index + shift) * span(strip);
    });
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);

  // An arrow's or key's glide, by frame: from where the strip was to the
  // slot it heads for, counted on past either end (`place` brings it back
  // round). The slides passed on the way don't count.
  const glide = useRef<{
    from: number;
    to: number;
    start: number;
    frame: number;
  } | null>(null);
  // A finger on the strip; the copies are only swapped once it lifts.
  const touching = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  /** A slot counted past either end, as the slot showing the same photo. */
  const place = useCallback(
    (x: number) => (loop ? ((((x - 1) % count) + count) % count) + 1 : x),
    [count, loop],
  );
  // Snapping stays off while a glide moves the strip frame by frame.
  const stop = useCallback(() => {
    const running = glide.current;
    if (!running) return;
    cancelAnimationFrame(running.frame);
    glide.current = null;
    if (ref.current) ref.current.style.scrollSnapType = "";
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      stop();
    },
    [stop],
  );

  /** On a copy, the photo it copies: the same picture, a frame apart. */
  const wrap = useCallback(() => {
    const strip = ref.current;
    const width = span(strip);
    if (!strip || !width || !loop || touching.current || glide.current) return;
    const at = strip.scrollLeft / width;
    if (Math.abs(at) < 0.01) strip.scrollLeft = count * width;
    else if (Math.abs(at - (count + 1)) < 0.01) strip.scrollLeft = width;
  }, [count, loop]);

  const go = useCallback(
    (to: number, smooth = true) => {
      const strip = ref.current;
      const width = span(strip);
      if (!strip || !width || count === 0) return;
      // Past either end, round to the other.
      const next = ((to % count) + count) % count;
      const still = reducedMotion();
      const moving =
        smooth &&
        !still &&
        !(snappy && window.matchMedia("(pointer: fine)").matches);
      setIndex(next);
      if (!moving) {
        stop();
        strip.scrollLeft = (next + shift) * width;
        if (smooth && !still)
          strip
            .querySelector(`[data-slide="${next}"]`)
            ?.animate([{ opacity: 0.35 }, { opacity: 1 }], {
              duration: 140,
              easing: "ease-out",
            });
        return;
      }
      // Each press steps on from where the last one was headed, so quick
      // presses add up, and the glide takes off from where it stands at
      // full speed, easing only into the photo it ends on.
      const running = glide.current;
      const now = performance.now();
      let from = strip.scrollLeft / width;
      let target: number;
      if (running) {
        cancelAnimationFrame(running.frame);
        const t = Math.min(1, (now - running.start) / glideMs);
        from = running.from + (running.to - running.from) * ease(t);
        target = running.to + (to - index);
      } else {
        target = Math.round(from) + (to - index);
        if (!loop) target = next;
      }
      strip.style.scrollSnapType = "none";
      const step = (time: number) => {
        const state = glide.current;
        if (!state) return;
        // A frame's time can come from before the press.
        const t = Math.min(1, Math.max(0, (time - state.start) / glideMs));
        const x = state.from + (state.to - state.from) * ease(t);
        strip.scrollLeft = place(x) * span(strip);
        if (t < 1) state.frame = requestAnimationFrame(step);
        else {
          glide.current = null;
          strip.scrollLeft = place(state.to) * span(strip);
          strip.style.scrollSnapType = "";
        }
      };
      glide.current = {
        from,
        to: target,
        start: now,
        frame: requestAnimationFrame(step),
      };
    },
    [count, snappy, shift, loop, index, place, stop],
  );
  const settle = useCallback(() => {
    const strip = ref.current;
    if (!strip || !span(strip) || count === 0 || glide.current) return;
    const slot = Math.round(strip.scrollLeft / span(strip)) - shift;
    setIndex(
      loop
        ? ((slot % count) + count) % count
        : Math.min(count - 1, Math.max(0, slot)),
    );
  }, [count, shift, loop]);
  // Where `scrollend` doesn't come, a strip that stops scrolling has ended.
  const later = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(wrap, 120);
  }, [wrap]);
  const lift = () => {
    touching.current = false;
    later();
  };
  // A swipe or wheel mid-glide takes over from the arrow.
  const scroll = {
    onScroll: () => {
      settle();
      later();
    },
    onScrollEnd: () => {
      settle();
      window.clearTimeout(timer.current);
      wrap();
    },
    onTouchStart: () => {
      touching.current = true;
      stop();
    },
    onTouchEnd: lift,
    onTouchCancel: lift,
    onWheel: stop,
  };
  return { ref, index, go, scroll, loop };
}

/**
 * The slides in the strip: each photo, then, when it runs round, the copies
 * either end, the last's ordered first. Last in the page, so the photos
 * themselves come first to anything reading it.
 */
export function slots<T>(images: T[], loop: boolean) {
  const all: { image: T; i: number; copy?: "before" | "after" }[] =
    images.map((image, i) => ({ image, i }));
  if (!loop) return all;
  const last = images.length - 1;
  return [
    ...all,
    { image: images[0]!, i: 0, copy: "after" as const },
    { image: images[last]!, i: last, copy: "before" as const },
  ];
}

/** Double clicks step twice instead of selecting the text around. */
export function noSelect(event: React.MouseEvent) {
  if (event.detail > 1) event.preventDefault();
}

/**
 * A gallery of more than one photo: ‹ and › over the photo halfway down its
 * sides, stepping round from either end, and which of how many in its
 * bottom right corner.
 */
function Arrows({
  index,
  count,
  go,
  size,
}: {
  index: number;
  count: number;
  go: (index: number) => void;
  size: number;
}) {
  if (count < 2) return null;
  return (
    <div data-gallery-strip="">
      <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex h-5.5 items-center rounded-full bg-scrim/55 px-2 text-xs font-medium whitespace-nowrap text-white tabular-nums">
        {index + 1} / {count}
      </span>
      <button
        type="button"
        className={cx(arrow, "left-2.5")}
        aria-label="Forrige bilde"
        data-arrow="prev"
        onMouseDown={noSelect}
        onClick={() => go(index - 1)}
      >
        <ChevronLeft size={size} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(arrow, "right-2.5")}
        aria-label="Neste bilde"
        data-arrow="next"
        onMouseDown={noSelect}
        onClick={() => go(index + 1)}
      >
        <ChevronRight size={size} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Which slides' photos have loaded (or failed), so the spinner under the
 * current one can go. `watch(i)` goes on slide i's image: its ref catches a
 * photo that loaded before the page hydrated.
 */
export function useLoaded() {
  const [loaded, setLoaded] = useState<ReadonlySet<number>>(() => new Set());
  const mark = useCallback(
    (i: number) =>
      setLoaded((all) => (all.has(i) ? all : new Set(all).add(i))),
    [],
  );
  const watch = (i: number) => ({
    ref: (img: HTMLImageElement | null) => {
      if (img?.complete) mark(i);
    },
    onError: () => mark(i),
  });
  return { loaded, mark, watch };
}

/**
 * A spinner in the middle of the frame, under the slides, while the shown
 * photo loads; it fades in late, so a quick or cached load shows none.
 */
export function Pending({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        "pointer-events-none absolute inset-0 flex animate-pending-in items-center justify-center",
        className,
      )}
      aria-hidden="true"
      data-photo-pending=""
    >
      <LoaderCircle
        size={22}
        className="animate-spin motion-reduce:animate-none"
      />
    </span>
  );
}

/**
 * What a gallery in the panel is fetched for: a phone's width, or the
 * panel's default width at most. A panel widened by hand still takes the
 * same file, a little soft at 2x, rather than every gallery asking for the
 * next width up (1920 at 2x) for room it doesn't have.
 */
export const panelImageSizes = `(max-width: 768px) 100vw, ${defaultMaxWidth}px`;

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

/** Inline gallery: one image at a time, opening the lightbox on press. */
export default function ImageGallery({
  images,
  label,
  sizes = panelImageSizes,
  className,
  decoding,
  cover = false,
  bleed = false,
  onPress,
}: {
  images: ProjectImage[];
  label: string;
  /** The `sizes` its images are fetched by; the panel's by default. */
  sizes?: string;
  /** "sync" paints a loaded photo in the frame it appears in. */
  decoding?: "sync" | "async";
  /** Sizes the frame, e.g. its aspect ratio. */
  className?: string;
  /**
   * The first image is the project's cover, in view as the gallery opens:
   * loaded at once and first, as the page's main image. Only one gallery
   * on a page has it.
   */
  cover?: boolean;
  /**
   * Runs to the sheet's edges, as a project's lead photo on phones: square,
   * the sheet's own corners rounding it.
   */
  bleed?: boolean;
  /** Takes a press instead of the lightbox. */
  onPress?: () => void;
}) {
  const { ref, index, go, scroll, loop } = useSlides(images.length);
  const { loaded, mark, watch } = useLoaded();
  const [open, setOpen] = useState<number | null>(null);
  const closedAt = useRef<number | null>(null);
  // After the lightbox closes, its last image shows here and takes focus.
  useLayoutEffect(() => {
    const at = closedAt.current;
    if (open !== null || at === null) return;
    closedAt.current = null;
    go(at, false);
    ref.current
      ?.querySelector<HTMLElement>(`[data-slide="${at}"]`)
      ?.focus({ preventScroll: true });
  }, [open, go, ref]);
  if (images.length === 0) return null;
  const many = images.length > 1;
  return (
    // The container a photo's height is taken from (`photo-3-2`).
    <figure className="@container">
      <div
        role="group"
        data-slides
        aria-roledescription={many ? "bildegalleri" : undefined}
        aria-label={label}
        // The arrows and count stand on the photo's frame.
        className="group/gallery relative"
        onPointerEnter={onPress ? undefined : () => void loadLightbox()}
        onFocus={onPress ? undefined : () => void loadLightbox()}
      >
        <div
          className={cx(
            "relative overflow-hidden bg-surface-muted",
            !bleed && "rounded-xl",
            className,
          )}
        >
          {!loaded.has(index) && <Pending className="text-muted" />}
          <div ref={ref} className={track} {...scroll}>
            {slots(images, loop).map(({ image, i, copy }) => (
              <button
                key={`${image.src}-${i}-${copy ?? ""}`}
                type="button"
                className={cx(
                  slide,
                  !onPress && "cursor-zoom-in",
                  "focus-visible:-outline-offset-3",
                  copy === "before" && "order-first",
                )}
                aria-label={
                  [image.alt, many && `${i + 1} av ${images.length}`]
                    .filter(Boolean)
                    .join(", ") || "Bilde"
                }
                data-slide={copy ? undefined : i}
                aria-hidden={copy ? true : undefined}
                tabIndex={!copy && i === index ? undefined : -1}
                onClick={() => {
                  if (onPress) onPress();
                  else setOpen(i);
                }}
              >
                <Image
                  src={image.src}
                  alt={image.alt || ""}
                  fill
                  sizes={sizes}
                  decoding={decoding}
                  loading={cover && i === 0 && !copy ? "eager" : undefined}
                  // React's preload of it in the head takes this too.
                  fetchPriority={cover && i === 0 && !copy ? "high" : undefined}
                  {...watch(i)}
                  onLoad={() => mark(i)}
                  className="object-cover"
                />
              </button>
            ))}
          </div>
        </div>
        <Arrows
          index={index}
          count={images.length}
          go={go}
          size={18}
        />
      </div>
      {open !== null && (
        <Lightbox
          images={images}
          start={open}
          label={label}
          onClose={(last) => {
            closedAt.current = last;
            setOpen(null);
          }}
        />
      )}
    </figure>
  );
}

