"use client";
/**
 * A gallery's photos full screen (image-gallery.tsx), apart from it: it
 * loads as it's about to open.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { photoCredit, type ProjectImage } from "../lib/data";
import { CreditLine } from "./photo-credit";
import { cx } from "../lib/cn";
import { goesOn, markLetGo, reducedMotion } from "../lib/media";
import { fingerSpeed, springTiming } from "../lib/sheet-spring";
import { animatePanelOut } from "./sidebar-panel";
import { noSelect, Pending, slide, slots, track, useLoaded, useSlides } from "./image-gallery";

/** The lightbox's round buttons, washed white over the scrim. */
const roundButton = cx(
  "relative inline-flex size-9 shrink-0 items-center justify-center rounded-full text-white",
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

export default function Lightbox({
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
  const { ref, index, go, scroll, loop } = useSlides(
    images.length,
    start,
    true,
  );
  const { loaded, mark, watch } = useLoaded();
  useModal(dialog);
  useBarRoom(column);

  // Leaves as a sidebar panel does: the photo back into a blur, a touch
  // small, as the scrim fades, quickly, then hands back.
  const closing = useRef(false);
  const close = () => {
    if (closing.current) return;
    const element = column.current;
    const shade = dialog.current;
    if (reducedMotion() || !element || !shade) return onClose(index);
    closing.current = true;
    const at = index;
    shade.style.pointerEvents = "none";
    animatePanelOut(element, 80);
    shade
      .animate([{ opacity: getComputedStyle(shade).opacity }, { opacity: 0 }], {
        duration: 100,
        easing: "cubic-bezier(0.4, 0, 1, 1)",
        fill: "forwards",
      })
      .finished.then(
        () => onClose(at),
        () => onClose(at),
      );
  };

  // On a phone, a drag down takes the photo with it and, far or fast
  // enough, closes. Touches stay here, away from any sheet underneath.
  const pull = useRef<{
    x: number;
    y: number;
    axis: "x" | "y" | null;
    /** How far down it was as the finger took it: caught as it sprang back. */
    from: number;
    by: number;
  } | null>(null);
  const [speed] = useState(fingerSpeed);
  /** Under the finger, or, let go at `velocity` px/ms, on its way to `by`. */
  const place = (by: number, velocity?: number) => {
    const element = column.current;
    const shade = dialog.current;
    if (!element || !shade) return;
    const settling = velocity !== undefined && goesOn();
    markLetGo(element, settling);
    markLetGo(shade, settling);
    if (settling) {
      const away = by - (pull.current?.by ?? 0);
      const { duration, easing } = springTiming(
        Math.max(1, Math.abs(away)),
        velocity * Math.sign(away),
        by ? 260 : 300,
      );
      element.style.transition = `transform ${duration}ms ${easing}, opacity ${duration}ms ease-out`;
      shade.style.transition = `background-color ${duration}ms ease-out`;
    } else element.style.transition = shade.style.transition = "";
    element.style.transform = by ? `translateY(${by}px)` : "";
    shade.style.backgroundColor = by
      ? `rgb(0 0 0 / ${0.9 * Math.max(0, 1 - Math.abs(by) / 400)})`
      : "";
  };
  const touches = {
    onTouchStart: (event: React.TouchEvent) => {
      event.stopPropagation();
      const touch = event.touches[0];
      pull.current = null;
      if (event.touches.length !== 1 || !touch || closing.current) return;
      // Springing back, it stops under the finger, where it is.
      const element = column.current;
      const from =
        element?.style.transition && !element.style.transform
          ? new DOMMatrixReadOnly(getComputedStyle(element).transform).m42
          : 0;
      const caught = Math.abs(from) > 1;
      pull.current = { x: touch.clientX, y: touch.clientY, axis: caught ? "y" : null, from, by: from };
      speed.start(touch.clientY, event.timeStamp);
      if (caught) place(from);
    },
    onTouchMove: (event: React.TouchEvent) => {
      event.stopPropagation();
      const state = pull.current;
      const touch = event.touches[0];
      if (!state || !touch || event.touches.length > 1) return;
      speed.move(touch.clientY, event.timeStamp);
      const dx = touch.clientX - state.x;
      const dy = touch.clientY - state.y;
      if (!state.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        state.axis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
      }
      if (state.axis !== "y") return;
      // Up, it only gives a little.
      const to = state.from + dy;
      state.by = to > 0 ? to : to / 4;
      place(state.by);
    },
    onTouchEnd: (event: React.TouchEvent) => {
      event.stopPropagation();
      const state = pull.current;
      if (state?.axis !== "y") return;
      const velocity = speed.at(event.timeStamp);
      if (velocity > -0.5 && (state.by > 110 || (state.by > 30 && velocity > 0.5))) {
        if (!goesOn()) return onClose(index);
        closing.current = true;
        place(state.by + window.innerHeight * 0.35, velocity);
        if (column.current) column.current.style.opacity = "0";
        window.setTimeout(() => onClose(index), 200);
      } else place(0, velocity);
      pull.current = null;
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
      className={cx(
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
            // The photo's source too: of the captions, the one that shows.
            event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, a[href]"),
          ).filter((item) => item.tabIndex >= 0 && !item.closest(".invisible"));
          const at = items.indexOf(document.activeElement as HTMLElement);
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
        className={cx(
          "flex flex-col [--bars:120px] motion-safe:animate-lightbox-pop",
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
                  className={cx(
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
            className={cx(roundButton, "-mr-1.5 max-md:mr-0")}
            aria-label="Lukk"
            data-tooltip="Lukk"
            onClick={close}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {/* The strip reaches past the frame, so photos pass with a gap. */}
        <div className="relative aspect-3/2">
          {!loaded.has(index) && <Pending className="text-white/70" />}
          <div
            ref={ref}
            className={cx(
              track,
              "absolute inset-y-0 -inset-x-3 touch-pan-x focus-visible:outline-none",
            )}
            {...scroll}
            tabIndex={-1}
          >
            {slots(images, loop).map(({ image, i, copy }) => (
              <div
                key={`${image.src}-${i}-${copy ?? ""}`}
                className={cx(
                  slide,
                  "flex items-center justify-center px-3",
                  copy === "before" && "order-first",
                )}
                data-slide={copy ? undefined : i}
                aria-hidden={copy || i !== index ? true : undefined}
              >
                <Image
                  src={image.src}
                  alt={image.alt || ""}
                  width={1500}
                  height={1000}
                  sizes="(max-width: 768px) 100vw, 1120px"
                  loading={
                    Math.abs(i - index) <= 1 ||
                    Math.abs(i - index) === images.length - 1
                      ? "eager"
                      : "lazy"
                  }
                  // Sized to the photo itself, so its corners round.
                  className={cx(
                    "rounded-xl",
                    tall[i] ? "h-full w-auto" : "h-auto w-full",
                  )}
                  {...watch(i)}
                  onLoad={(event) => {
                    mark(i);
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
              data-arrow="prev"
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
              data-arrow="next"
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
