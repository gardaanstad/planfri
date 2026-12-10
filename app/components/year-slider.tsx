"use client";
import { Pause, Play } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cx } from "../lib/cn";
import styles from "./year-slider.module.css";

// How long each year shows while playing.
const stepTime = 800;
// The knob's width: a year's place on the track is inset by half of it.
const knob = 16;
// Room a year's label takes beside the next, in pixels.
const labelRoom = 44;

/**
 * Tidsreise's slider, in its bar over the map (`TimeTravelBar`): a small button that plays through
 * the years, the year shown (pressed, back to this year), and a slider
 * from the earliest year to the last Ferdig year (arrows, Page Up/Down,
 * Home and End through the native range), with quiet ticks at decades,
 * labelled as room allows, and a firmer one at this year. Nothing eases: each year replaces the last, so
 * reduced motion changes nothing. Turned off by its bar's ✕, or in Visninger.
 */
export default function YearSlider({
  year,
  min,
  max,
  nowYear,
  onChange,
  floating = false,
}: {
  year: number;
  min: number;
  max: number;
  nowYear: number;
  onChange: (year: number) => void;
  /** In its bar over the map: no rule under it. */
  floating?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const latest = useRef({ year, max, onChange });
  useLayoutEffect(() => {
    latest.current = { year, max, onChange };
  });
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const { year, max, onChange } = latest.current;
      if (year >= max) setPlaying(false);
      else onChange(year + 1);
    }, stepTime);
    return () => window.clearInterval(timer);
  }, [playing]);
  const play = () => {
    // From the end, it plays from the start again.
    if (!playing && year >= max) onChange(min);
    setPlaying(!playing);
  };
  const span = Math.max(max - min, 1);
  const share = (value: number) => (value - min) / span;
  // Where a year lies along the track, the knob's half in from each end.
  const place = (value: number) =>
    `calc(${knob / 2}px + ${share(value)} * (100% - ${knob}px))`;
  const decades: number[] = [];
  for (let decade = Math.ceil(min / 10) * 10; decade <= max; decade += 10)
    decades.push(decade);
  // Every decade gets a tick; labels as many as fit side by side, every
  // other one or only the ends where the track is narrow.
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = track.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const apart = ((width - knob) * 10) / span;
  const every = apart >= labelRoom ? 1 : apart * 2 >= labelRoom ? 2 : 0;
  const labelled = !width
    ? []
    : every
      ? decades.filter((_, index) => index % every === 0)
      : decades.length > 1 &&
          ((width - knob) * (decades.at(-1)! - decades[0])) / span >= labelRoom
        ? [decades[0], decades.at(-1)!]
        : decades.slice(0, 1);
  const label = playing ? "Stopp" : "Spill av årene";
  const away = year !== nowYear;
  return (
    <div
      className={cx(
        "flex min-h-12 items-center gap-1 text-ink",
        !floating && "border-b border-border",
      )}
      role="group"
      aria-label="Tidsreise"
      data-year-slider=""
      // In the list's sheet, dragging the slider is not a swipe of it.
      data-base-ui-swipe-ignore=""
    >
      <button
        type="button"
        className={cx(
          // As the count line's view buttons: 36px, 44px for a finger, its
          // icon lined up with the list's edge and close to the year.
          "relative -mr-3 -ml-2.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted pointer-coarse:-mr-4 pointer-coarse:-ml-3.5 pointer-coarse:size-11",
          "hover:bg-ink/[0.05] hover:text-ink aria-pressed:text-ink",
        )}
        aria-label={label}
        data-tooltip={label}
        aria-pressed={playing}
        data-year-play=""
        data-press=""
        onClick={play}
      >
        {playing ? (
          <Pause size={16} aria-hidden="true" />
        ) : (
          <Play size={16} aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        className={cx(
          "relative shrink-0 rounded-md px-1.5 py-0.5 text-sm font-medium tabular-nums",
          "after:absolute after:-inset-y-2 after:inset-x-0",
          away ? "hover:bg-ink/[0.05]" : "cursor-default",
        )}
        aria-label={away ? `${year}, tilbake til i dag` : String(year)}
        data-tooltip={away ? "Tilbake til i dag" : undefined}
        aria-disabled={!away || undefined}
        data-year=""
        onClick={() => {
          if (!away) return;
          setPlaying(false);
          onChange(nowYear);
        }}
      >
        {year}
      </button>
      <div ref={track} className="relative h-12 min-w-0 flex-1">
        {/* Under the track: decades quiet, this year firmer, and the
            decades' years under their ticks, kept inside the track. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-[25px]">
          {decades.map((decade) =>
            decade === nowYear ? null : (
              <span
                key={decade}
                className="absolute top-0 h-1 w-px bg-border-strong"
                style={{ left: place(decade) }}
              />
            ),
          )}
          <span
            className="absolute top-0 h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-muted"
            style={{ left: place(nowYear) }}
            data-year-today=""
          />
          {labelled.map((decade) => (
            <span
              key={decade}
              className="absolute top-1.5 w-8 text-center text-2xs leading-3 text-muted tabular-nums"
              style={{
                left: `clamp(0px, calc(${place(decade)} - 1rem), calc(100% - 2rem))`,
              }}
              data-year-label=""
            >
              {decade}
            </span>
          ))}
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={1}
          value={year}
          aria-label="År"
          className={cx(styles.range, "absolute inset-x-0 -top-0.5")}
          style={{ "--fill": place(year) } as CSSProperties}
          onChange={(event) => {
            setPlaying(false);
            onChange(Number(event.target.value));
          }}
        />
      </div>
    </div>
  );
}
