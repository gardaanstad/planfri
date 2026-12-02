"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import Image, { getImageProps } from "next/image";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { photoCredit, type ProjectImage } from "../lib/data";
import { CreditLine } from "./photo-credit";
import { cn } from "../lib/cn";
import { instantInterface } from "../lib/media";

const track = cn(
  "flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain",
  "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
);
const slide = "relative h-full w-full shrink-0 snap-center snap-always";
// The gallery's steps, in the row under its frame: bare chevrons that wash
// on hover, as a menu's rows do.
const arrow = cn(
  "relative inline-flex size-7 items-center justify-center text-ink",
  "after:absolute after:-inset-y-1 after:inset-x-0 pointer-coarse:size-9 pointer-coarse:after:inset-0",
  "enabled:hover:bg-surface-muted disabled:cursor-default disabled:text-ink/30",
);
// More photos than this and the row gives only the count, not a mark each.
const maxMarks = 12;

/**
 * A scroll-snapped strip of slides: swiping scrolls natively, the arrows and
 * keys step one slide. At either end the arrow pointing off the end is
 * disabled, handing focus to the other one. `snappy` swaps the glide for a
 * quick fade where there is a mouse.
 */
function useSlides(count: number, start = 0, snappy = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(start);
  // While an arrow or key scrolls, the slides passed on the way don't count.
  const heading = useRef<number | null>(null);
  const go = useCallback(
    (next: number, smooth = true) => {
      const strip = ref.current;
      if (!strip || next < 0 || next >= count) return;
      const active = document.activeElement;
      const end = next === 0 ? "prev" : next === count - 1 ? "next" : null;
      // The arrows sit anywhere in the gallery, not only beside the strip.
      const gallery = strip.closest("[data-slides]");
      if (
        end &&
        gallery &&
        active instanceof HTMLElement &&
        active.dataset.arrow === end &&
        gallery.contains(active)
      )
        gallery
          .querySelector<HTMLElement>(
            `[data-arrow="${end === "prev" ? "next" : "prev"}"]`,
          )
          ?.focus({ preventScroll: true });
      const still = instantInterface();
      const glide =
        smooth &&
        !still &&
        !(snappy && window.matchMedia("(pointer: fine)").matches);
      heading.current = glide ? next : null;
      strip.scrollTo({
        left: next * strip.clientWidth,
        behavior: glide ? "smooth" : "instant",
      });
      if (smooth && !glide && !still)
        strip.children[next]?.animate([{ opacity: 0.35 }, { opacity: 1 }], {
          duration: 140,
          easing: "ease-out",
        });
      setIndex(next);
    },
    [count, snappy],
  );
  const settle = useCallback(() => {
    const strip = ref.current;
    if (!strip?.clientWidth) return;
    const at = strip.scrollLeft / strip.clientWidth;
    if (heading.current !== null) {
      if (Math.abs(at - heading.current) > 0.01) return;
      heading.current = null;
    }
    setIndex(Math.min(count - 1, Math.max(0, Math.round(at))));
  }, [count]);
  // A swipe or wheel mid-scroll takes over from the arrow.
  const release = useCallback(() => {
    heading.current = null;
  }, []);
  const scroll = {
    onScroll: settle,
    onScrollEnd: () => {
      release();
      settle();
    },
    onTouchStart: release,
    onWheel: release,
  };
  return { ref, index, go, scroll };
}

/** Double clicks step twice instead of selecting the text around. */
function noSelect(event: React.MouseEvent) {
  if (event.detail > 1) event.preventDefault();
}

/**
 * A gallery of more than one photo: a row under the photo, clear of it. A
 * short rule for each photo, as a drawing's scale bar is marked off, the one
 * in view drawn in ink, each going to its photo; then which of how many in
 * mono, and ‹ ›.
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
    <div className="mt-1.5 flex h-7 items-center gap-3" data-gallery-strip="">
      {count <= maxMarks && (
        // The arrows tell keyboards and screen readers the same.
        <div className="flex items-center gap-1" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              className="group/mark relative flex h-7 w-5 cursor-pointer items-center"
              onMouseDown={noSelect}
              onClick={() => go(i)}
            >
              <i
                className={cn(
                  "block h-0.5 w-full transition-colors",
                  i === index
                    ? "bg-ink"
                    : "bg-ink/20 group-hover/mark:bg-ink/45",
                )}
              />
            </button>
          ))}
        </div>
      )}
      <span className="ml-auto font-mono text-2xs text-muted tabular-nums">
        {index + 1} / {count}
      </span>
      <div className="flex">
        <button
          type="button"
          className={arrow}
          aria-label="Forrige bilde"
          data-tooltip="Forrige bilde"
          data-arrow="prev"
          disabled={index === 0}
          onMouseDown={noSelect}
          onClick={() => go(index - 1)}
        >
          <ChevronLeft size={size} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={arrow}
          aria-label="Neste bilde"
          data-tooltip="Neste bilde"
          data-arrow="next"
          disabled={index === count - 1}
          onMouseDown={noSelect}
          onClick={() => go(index + 1)}
        >
          <ChevronRight size={size} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * The list's thumbnail of a project's cover, 88 × 66. A gallery opening with
 * that cover shows the thumbnail under it, so the photo is there at once.
 * A fixed size rather than `fill`, so its srcset names two files (1x, 2x),
 * not every width there is: the list has dozens of them in its first HTML.
 */
export const thumbSize = { width: 88, height: 66 } as const;

/**
 * The thumbnail's `<img>` props, the same `getImageProps` gives the list's
 * `Image`: the browser picks the file it already has.
 */
function thumbProps(src: string) {
  return getImageProps({ src, alt: "", ...thumbSize }).props;
}

/** Inline gallery: one image at a time, opening the lightbox on press. */
export default function ImageGallery({
  images,
  label,
  sizes,
  className,
  decoding,
  cover = false,
  onPress,
}: {
  images: ProjectImage[];
  label: string;
  sizes: string;
  /** "sync" paints a loaded photo in the frame it appears in. */
  decoding?: "sync" | "async";
  /** Sizes the frame, e.g. its aspect ratio. */
  className?: string;
  /**
   * The first image is the project's cover, in view as the gallery opens:
   * loaded at once, with the list's thumbnail of it shown until it's ready.
   */
  cover?: boolean;
  /** Takes a press instead of the lightbox. */
  onPress?: () => void;
}) {
  const { ref, index, go, scroll } = useSlides(images.length);
  // The cover once decoded, so the thumbnail under it can go.
  const [shown, setShown] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const closedAt = useRef<number | null>(null);
  // After the lightbox closes, its last image shows here and takes focus.
  useLayoutEffect(() => {
    const at = closedAt.current;
    if (open !== null || at === null) return;
    closedAt.current = null;
    go(at, false);
    ref.current?.querySelectorAll("button")[at]?.focus({ preventScroll: true });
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
      >
        <div
          className={cn(
            "group relative overflow-hidden rounded-xl bg-surface-muted",
            className,
          )}
        >
          <div ref={ref} className={track} {...scroll}>
            {images.map((image, i) => (
              <button
                key={`${image.src}-${i}`}
                type="button"
                className={cn(
                  slide,
                  !onPress && "cursor-zoom-in",
                  "focus-visible:-outline-offset-3",
                )}
                aria-label={
                  [image.alt, many && `${i + 1} av ${images.length}`]
                    .filter(Boolean)
                    .join(", ") || "Bilde"
                }
                tabIndex={i === index ? undefined : -1}
                onClick={() => {
                  if (onPress) onPress();
                  else setOpen(i);
                }}
              >
                {cover && i === 0 && shown !== image.src && (
                  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- decorative, from getImageProps
                  <img
                    {...thumbProps(image.src)}
                    aria-hidden="true"
                    decoding="sync"
                    className="absolute inset-0 size-full object-cover"
                  />
                )}
                <Image
                  src={image.src}
                  alt={image.alt || ""}
                  fill
                  sizes={sizes}
                  decoding={decoding}
                  loading={cover && i === 0 ? "eager" : undefined}
                  // Off the main thread; the thumbnail stays until it paints.
                  onLoad={
                    cover && i === 0
                      ? (event) => {
                          const src = image.src;
                          event.currentTarget
                            .decode()
                            .catch(() => {})
                            .then(() => setShown(src));
                        }
                      : undefined
                  }
                  className="object-cover"
                />
              </button>
            ))}
          </div>
        </div>
        <Arrows index={index} count={images.length} go={go} size={16} />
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

/** One line of text that truncates, showing the rest in a tooltip on hover. */
/** The lightbox's round buttons, washed white over the scrim. */
const roundButton = cn(
  "relative inline-flex size-9 shrink-0 items-center justify-center rounded-none text-white",
  "enabled:hover:bg-white/15",
  "disabled:cursor-default disabled:opacity-45",
  // 36px as drawn and 44px to touch on a fine pointer; 44px drawn on a coarse one.
  "after:absolute after:-inset-1 pointer-coarse:size-11 pointer-coarse:after:inset-0",
);

function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = old;
      dialog?.close();
    };
  }, [ref]);
}

/**
 * The bars' height as `--bars` on the column, so the photo takes what's left
 * of the screen and the bars stay against its edges.
 */
function useBarRoom(column: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const element = column.current;
    if (!element) return;
    const bars = Array.from(
      element.querySelectorAll<HTMLElement>("[data-lightbox-bar]"),
    );
    const measure = () =>
      element.style.setProperty(
        "--bars",
        `${bars.reduce((sum, bar) => sum + bar.offsetHeight, 0)}px`,
      );
    measure();
    const observer = new ResizeObserver(measure);
    bars.forEach((bar) => observer.observe(bar));
    return () => observer.disconnect();
  }, [column]);
}

function Lightbox({
  images,
  start,
  label,
  onClose,
}: {
  images: ProjectImage[];
  start: number;
  label: string;
  onClose: (index: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const { ref, index, go, scroll } = useSlides(images.length, start, true);
  useModal(dialog);
  useBarRoom(column);
  // Opens on the pressed image, without scrolling past the ones before it.
  useLayoutEffect(() => {
    const strip = ref.current;
    if (strip) strip.scrollLeft = start * strip.clientWidth;
  }, [ref, start]);
  // Keeps the slide in place when the window resizes.
  const latest = useRef(index);
  useEffect(() => {
    latest.current = index;
  }, [index]);
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const observer = new ResizeObserver(() => {
      strip.scrollLeft = latest.current * strip.clientWidth;
    });
    observer.observe(strip);
    return () => observer.disconnect();
  }, [ref]);

  const close = () => onClose(index);

  // On a phone, a drag down takes the photo with it and, far or fast
  // enough, closes. Touches stay here, away from any sheet underneath.
  const pull = useRef<{
    x: number;
    y: number;
    at: number;
    axis: "x" | "y" | null;
    by: number;
  } | null>(null);
  const place = (by: number, settle: boolean) => {
    const element = column.current;
    const shade = dialog.current;
    if (!element || !shade) return;
    const transition = settle
      ? "transform 220ms var(--ease-out-soft), opacity 220ms ease-out, background-color 220ms ease-out"
      : "";
    element.style.transition = shade.style.transition = transition;
    element.style.transform = by ? `translateY(${by}px)` : "";
    shade.style.backgroundColor = by
      ? `rgb(0 0 0 / ${0.9 * Math.max(0, 1 - Math.abs(by) / 400)})`
      : "";
  };
  const touches = {
    onTouchStart: (event: React.TouchEvent) => {
      event.stopPropagation();
      const touch = event.touches[0];
      pull.current =
        event.touches.length === 1 && touch
          ? {
              x: touch.clientX,
              y: touch.clientY,
              at: event.timeStamp,
              axis: null,
              by: 0,
            }
          : null;
    },
    onTouchMove: (event: React.TouchEvent) => {
      event.stopPropagation();
      const state = pull.current;
      const touch = event.touches[0];
      if (!state || !touch || event.touches.length > 1) return;
      const dx = touch.clientX - state.x;
      const dy = touch.clientY - state.y;
      if (!state.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        state.axis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
      }
      if (state.axis !== "y") return;
      // Up, it only gives a little.
      state.by = dy > 0 ? dy : dy / 4;
      place(state.by, false);
    },
    onTouchEnd: (event: React.TouchEvent) => {
      event.stopPropagation();
      const state = pull.current;
      pull.current = null;
      if (state?.axis !== "y") return;
      const speed = state.by / Math.max(1, event.timeStamp - state.at);
      if (state.by > 110 || (state.by > 40 && speed > 0.5)) {
        if (instantInterface()) return close();
        place(state.by + window.innerHeight * 0.35, true);
        if (column.current) column.current.style.opacity = "0";
        window.setTimeout(close, 200);
      } else place(0, !instantInterface());
    },
  };
  const many = images.length > 1;
  const captioned = images.some((image) => image.alt || photoCredit(image));
  // Each photo's shape once loaded: wider than the frame fills its width,
  // narrower its height, so small photos grow to it too.
  const [tall, setTall] = useState<Record<number, boolean>>({});
  return (
    <dialog
      ref={dialog}
      className={cn(
        "fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none touch-none items-center justify-center overflow-hidden p-0 text-white select-none",
        // Neutral, not the scrim's green: nothing tints the photo.
        "bg-black/90 backdrop-blur-xl backdrop:bg-transparent motion-safe:animate-lightbox-in",
      )}
      data-slides
      aria-label={label}
      aria-modal="true"
      aria-roledescription="bildevisning"
      // Kept from the project dialog or drawer this may sit in.
      onPointerDown={(event) => event.stopPropagation()}
      {...touches}
      onTouchCancel={touches.onTouchEnd}
      onClick={(event) => {
        event.stopPropagation();
        // A press around the photo closes; on it, or in its bars, doesn't.
        const target = event.target as HTMLElement;
        if (target.closest("button, img, [data-lightbox-bar]")) return;
        close();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          go(index + (event.key === "ArrowLeft" ? -1 : 1));
        } else if (event.key === "Escape") {
          event.preventDefault();
          close();
        } else if (event.key === "Tab") {
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
          ).filter((item) => item.tabIndex >= 0 && !item.disabled);
          const at = items.indexOf(document.activeElement as HTMLButtonElement);
          const to = event.shiftKey
            ? at <= 0
              ? items.length - 1
              : at - 1
            : at === items.length - 1
              ? 0
              : at + 1;
          event.preventDefault();
          items[to]?.focus();
        }
      }}
    >
      {/* A 3:2 frame as large as fits with its bars, which keep to its edges. */}
      <div
        ref={column}
        className={cn(
          "flex flex-col [--bars:120px]",
          "w-[min(1120px,calc(100vw-96px),calc((100dvh-var(--bars)-48px)*1.5))]",
          "max-md:w-[min(calc(100vw-16px),calc((100dvh-var(--bars)-env(safe-area-inset-top)-env(safe-area-inset-bottom)-32px)*1.5))]",
        )}
      >
        <div
          className="flex items-center gap-4 pb-3 pl-1 max-md:pl-2.5"
          data-lightbox-bar
        >
          {/* Every caption in one cell, so the bar is as tall as the longest,
              the photo never moves as they change, and each stands centred on the
              close button. */}
          <div className="grid min-w-0 flex-1">
            {captioned &&
              images.map((image, i) => (
                <div
                  key={`${image.src}-${i}`}
                  className={cn(
                    "col-start-1 row-start-1 flex min-w-0 flex-col justify-center gap-0.5",
                    i !== index && "invisible",
                  )}
                >
                  {image.alt && (
                    <p className="line-clamp-3 text-body leading-snug text-pretty text-white/95">
                      {image.alt}
                    </p>
                  )}
                  <CreditLine
                    credit={photoCredit(image)}
                    className="text-xs text-white/55"
                  />
                </div>
              ))}
          </div>
          <button
            type="button"
            className={cn(roundButton, "-mr-1.5 max-md:mr-0")}
            aria-label="Lukk"
            data-tooltip="Lukk"
            onClick={close}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {/* The strip reaches past the frame, so photos pass with a gap. */}
        <div className="relative aspect-3/2">
          <div
            ref={ref}
            className={cn(
              track,
              "absolute inset-y-0 -inset-x-3 touch-pan-x focus-visible:outline-none",
            )}
            {...scroll}
            tabIndex={-1}
          >
            {images.map((image, i) => (
              <div
                key={`${image.src}-${i}`}
                className={cn(slide, "flex items-center justify-center px-3")}
                aria-hidden={i !== index}
              >
                <Image
                  src={image.src}
                  alt={image.alt || ""}
                  width={1500}
                  height={1000}
                  sizes="(max-width: 768px) 100vw, 1120px"
                  loading={Math.abs(i - index) <= 1 ? "eager" : "lazy"}
                  // Sized to the photo itself, so its corners round.
                  className={cn(
                    "rounded-xl",
                    tall[i] ? "h-full w-auto" : "h-auto w-full",
                  )}
                  onLoad={(event) => {
                    const { naturalWidth: w, naturalHeight: h } =
                      event.currentTarget;
                    if (w && h)
                      setTall((all) => ({ ...all, [i]: w / h < 1.5 }));
                  }}
                  draggable={false}
                />
              </div>
            ))}
          </div>
        </div>
        {many && (
          <div
            className="flex items-center justify-center gap-1 pt-2"
            data-lightbox-bar
          >
            <button
              type="button"
              className={roundButton}
              aria-label="Forrige bilde"
              data-tooltip="Forrige bilde"
              data-arrow="prev"
              disabled={index === 0}
              onMouseDown={noSelect}
              onClick={() => go(index - 1)}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <span
              className="min-w-12 text-center text-ui font-medium text-white/70 tabular-nums"
              aria-hidden="true"
            >
              {index + 1} / {images.length}
            </span>
            <span className="sr-only" aria-live="polite">
              Bilde {index + 1} av {images.length}
            </span>
            <button
              type="button"
              className={roundButton}
              aria-label="Neste bilde"
              data-tooltip="Neste bilde"
              data-arrow="next"
              disabled={index === images.length - 1}
              onMouseDown={noSelect}
              onClick={() => go(index + 1)}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
