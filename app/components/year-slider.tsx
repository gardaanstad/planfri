"use client";
import { Pause, Play } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cx } from "../lib/cn";
import { yearScale } from "../lib/time-travel";
import styles from "./slider.module.css";

// How long each year shows while playing: the years long gone, close
// together on the rail, go by faster.
const stepTime = 700;
const earlyStepTime = 110;
// The knob's width: a year's place on the track is inset by half of it.
const knob = 16;
// Room a year's label takes beside the next, in pixels.
const labelRoom = 40;
// The range's own steps, finer than its years.
const steps = 2000;
/** The tallest of the bars over the track, in pixels, and how much each stands for at most. */
const barRoom = 14;
/** Down to the track, from the top of the slider. */
const barsHeight = 19;
const mostDone = 24;
const mostTrack = 240;

/** What was built in a year: projects done, and kilometres of railway, metro and tram opened. */
export type BuiltYears = { done: ReadonlyMap<number, number>; track: ReadonlyMap<number, number> };

/**
 * The time rail: every year from the first railway to the last planned
 * project, today marked on it. Over it stands what was built when: kilometres
 * of track in the map's ink, projects done in Ferdigstilt's green, those to
 * come in Planlegges' blue. A knob picks the year the map shows (arrows a
 * year, Page Up/Down ten), a small button plays through them, and "I dag"
 * goes back to this one. The last thirty years and what's ahead have two
 * thirds of it; those before stand closer (`yearScale`). Nothing eases: each
 * year replaces the last, so reduced motion changes nothing.
 */
export default function YearSlider({
  year,
  min,
  max,
  nowYear,
  done,
  track: opened,
  onChange,
}: {
  year: number;
  min: number;
  max: number;
  nowYear: number;
  onChange: (year: number) => void;
} & BuiltYears) {
  const [playing, setPlaying] = useState(false);
  const scale = useMemo(() => yearScale(min, max, nowYear), [min, max, nowYear]);
  const latest = useRef({ year, max, onChange });
  useLayoutEffect(() => {
    latest.current = { year, max, onChange };
  });
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      const { year, max, onChange } = latest.current;
      if (year >= max) setPlaying(false);
      else onChange(year + 1);
    }, year < scale.bend ? earlyStepTime : stepTime);
    return () => window.clearTimeout(timer);
  }, [playing, year, scale]);
  const away = year !== nowYear;
  const play = () => {
    // From today or the end, the whole of it.
    if (!playing && (!away || year >= max)) onChange(min);
    setPlaying(!playing);
  };
  // Where a year lies along the track, the knob's half in from each end.
  const place = (value: number) => `calc(${knob / 2}px + ${scale.at(value).toFixed(4)} * (100% - ${knob}px))`;
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Told by the page's own layout: read here, it would lay the whole page out once more as it hydrates.
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // A tick at each decade; labelled where it's clear of today's and of the last one's.
  const decades: number[] = [];
  for (let decade = Math.ceil(min / 10) * 10; decade <= max; decade += 10) decades.push(decade);
  const x = (value: number) => scale.at(value) * (width - knob);
  const labelled = new Set<number>();
  if (width) {
    let last = -Infinity;
    // The round ones first, before those between them.
    for (const decade of decades) {
      const round = decade >= scale.bend || decade % 50 === 0;
      if (!round || x(decade) - last < labelRoom || Math.abs(x(decade) - x(nowYear)) < labelRoom) continue;
      labelled.add(decade);
      last = x(decade);
    }
  }
  const bars = useMemo(() => {
    const tall = (value: number, most: number) => Math.max(1.5, Math.sqrt(Math.min(1, value / most)) * barRoom);
    return [
      ...[...opened].map(([at, km]) => ({ at, height: tall(km, mostTrack), tone: "stroke-ink/35", side: -1 })),
      ...[...done].map(([at, count]) => ({ at, height: tall(count, mostDone), tone: at > nowYear ? "stroke-status-planned" : "stroke-status-completed", side: 1 })),
    ].filter(({ at }) => at >= min && at <= max);
  }, [opened, done, nowYear, min, max]);
  // A path for each kind up to the knob and past it: there are some 200 of them.
  const barPaths = useMemo(() => {
    const paths = new Map<string, string>();
    if (!width) return [];
    for (const { at, height, tone, side } of bars) {
      const key = cx(tone, at > year && "opacity-35");
      const middle = (knob / 2 + scale.at(at) * (width - knob) + side).toFixed(1);
      // Its top is round, a pixel past where it ends.
      paths.set(key, `${paths.get(key) ?? ""}M${middle} ${barsHeight + 1}V${(barsHeight - height + 1).toFixed(1)}`);
    }
    return [...paths];
  }, [bars, scale, width, year]);
  const step = (event: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key];
    if (!by) return;
    event.preventDefault();
    setPlaying(false);
    onChange(Math.min(max, Math.max(min, year + by)));
  };
  const label = playing ? "Stopp" : "Spill av årene";
  const back = () => {
    setPlaying(false);
    onChange(nowYear);
  };
  return (
    <div
      className="flex min-h-12 items-center gap-1 text-ink"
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
          "relative -mr-2 -ml-2.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted pointer-coarse:-mr-3 pointer-coarse:-ml-3.5 pointer-coarse:size-11",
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
      {/* The year, in room for any of them, so the track stays put. */}
      <span
        className="mr-1 w-12 shrink-0 text-center text-item tabular-nums"
        aria-hidden="true"
        data-year={year}
      >
        {away ? year : "I dag"}
      </span>
      <div ref={track} className="relative h-12 min-w-0 flex-1">
        {/* What was built when: over the track, those past the knob paler. */}
        <svg aria-hidden="true" className="pointer-events-none absolute top-0 left-0 w-full fill-none" height={barsHeight} strokeWidth={2} strokeLinecap="round" data-year-bars="">
          {barPaths.map(([className, d]) => (
            <path key={className} className={className} d={d} />
          ))}
        </svg>
        {/* Under it, decades quiet, today firmer and a way back to it. */}
        <div className="absolute inset-x-0 top-[25px]">
          {decades.map((decade) => (
            <span key={decade} aria-hidden="true" className="absolute top-0 h-1 w-px bg-border-strong" style={{ left: place(decade) }} />
          ))}
          <span
            aria-hidden="true"
            className="absolute top-0 h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-ink"
            style={{ left: place(nowYear) }}
            data-year-today=""
          />
          {[...labelled].map((decade) => (
            <span
              key={decade}
              aria-hidden="true"
              className="absolute top-1.5 w-8 text-center text-2xs leading-3 text-muted tabular-nums"
              style={{ left: `clamp(0px, calc(${place(decade)} - 1rem), calc(100% - 2rem))` }}
              data-year-label=""
            >
              {decade}
            </span>
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={steps}
          step={1}
          value={Math.round(scale.at(year) * steps)}
          aria-label="År"
          aria-valuetext={String(year)}
          className={cx(styles.range, "absolute inset-x-0 -top-0.5")}
          // Quiet at today, the accent's in another year.
          style={{ "--fill": place(year), ...(!away && { "--slider-fill": "color-mix(in srgb, var(--color-ink) 30%, var(--color-surface))" }) } as CSSProperties}
          onKeyDown={step}
          onChange={(event) => {
            setPlaying(false);
            const next = scale.yearAt(Number(event.target.value) / steps);
            if (next !== year) onChange(next);
          }}
        />
        <button
          type="button"
          className={cx(
            "absolute top-[29px] flex h-4 -translate-x-1/2 items-center rounded-sm px-1 text-2xs leading-3 font-medium whitespace-nowrap text-ink",
            // A finger's reach, down past the tile's edge; the knob's own is over it.
            "after:absolute after:-inset-x-1.5 after:-top-0.5 after:-bottom-2.5",
            away ? "hover:bg-ink/[0.05]" : "cursor-default",
          )}
          style={{ left: place(nowYear) }}
          aria-label={`I dag, ${nowYear}`}
          disabled={!away}
          data-year-back=""
          onClick={back}
        >
          I dag
        </button>
      </div>
    </div>
  );
}
