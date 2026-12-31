/**
 * A place on a project's street from above ("Sett ovenfra"): today's streets
 * and the same with its plan in them, the one fading over to the other, as
 * the map draws them close in (street-picture-maker.ts). Pressed, the map
 * comes in over it.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { basemapEnabled } from "../lib/basemap";
import { cx } from "../lib/cn";
import type { MapDrawing } from "../lib/map-drawing/model";
import { totalWidth } from "../lib/street";
import { metresPerWorld, worldOf } from "../lib/street-line";
import type { StreetTone } from "../lib/street-look";
import { type PictureFrame, type PictureName, pictureFrame } from "../lib/street-picture";
import type { SectionSide } from "../lib/street-view";
import { palettes } from "./map-palette";
import { type Picture, type PictureAsk, type PicturePlan, pictureOf } from "./street-picture-source";
import { useTheme } from "./theme-toggle";
import { useWidth } from "./use-width";

/** Every picture is this many of a screen's pixels to a CSS pixel at most, and drawn anew only as its width has changed this much, in CSS pixels. */
const [sharpest, step] = [2, 24];
/** Pictures kept, those shown last: both sides of a few places. */
const most = 6;

/** Some of a drawing's elements, and in which colour: what's new, or goes. */
export type Picked = { drawing: MapDrawing; ids: ReadonlySet<string>; tone: "add" | "remove" };
/** What a picture's of: a place, and the plan in it. */
export type PicturePlace = { at: PictureAsk["view"]["at"]; reach: number };

/** A picture with what it's of: the one before stays till the next is in. */
type Shown = Picture & { place: PicturePlace; size: PictureAsk["size"] };

export default function StreetPicture({
  place,
  name,
  before,
  after,
  side,
  label,
  lit,
  onPress,
  onNone,
}: {
  place: PicturePlace;
  /** What the place is called by the picture, and so not on it. */
  name?: string;
  /** What's planned there on each side: before it, today's streets alone unless told. */
  before?: PicturePlan;
  after?: PicturePlan;
  side: SectionSide;
  /** What it's of, for who can't see it. */
  label: string;
  /** What's picked out on the side shown, in a review. */
  lit?: Picked;
  onPress?: () => void;
  /** The streets there can't be had: there's nothing to show. */
  onNone?: () => void;
}) {
  const [box, width] = useWidth();
  // A tenth broader or narrower, it's the same picture scaled.
  const [wide, setWide] = useState(0);
  if (width && Math.abs(width - wide) >= step) setWide(width);
  const tone: StreetTone = useTheme() === "dark" ? "dark" : "light";
  const plans = useMemo(() => ({ before: before && JSON.stringify(before), after: after && JSON.stringify(after) }), [before, after]);
  const keyOf = (side: SectionSide) => JSON.stringify([place.at, place.reach, wide, tone, side, plans[side] ?? null]);
  const wanted = wide ? keyOf(side) : "";
  const other = wide ? keyOf(side === "after" ? "before" : "after") : "";

  const [pictures, setPictures] = useState<ReadonlyMap<string, Shown | null>>(new Map());
  const asked = useRef(new Set<string>());
  const kept = useRef<readonly string[]>([]);
  const come = pictures.has(wanted);
  const none = useRef(onNone);
  useEffect(() => {
    none.current = onNone;
  });
  // The one to be seen first, the other once that's in.
  useEffect(() => {
    const element = box.current;
    const next = !come ? wanted : other;
    if (!next || !element || asked.current.has(next)) return;
    asked.current.add(next);
    const [at, reach, , tone, , plan] = JSON.parse(next) as [PicturePlace["at"], number, number, StreetTone, SectionSide, string | null];
    const size = { width: wide, height: element.clientHeight * (wide / element.clientWidth), ratio: Math.min(sharpest, Math.max(1, window.devicePixelRatio)) };
    void pictureOf({ view: { at, reach }, size, tone, ground: basemapEnabled(), ...(plan && { plan: JSON.parse(plan) as PicturePlan }) }).then((picture) => {
      if (!picture) none.current?.();
      // Those long gone from sight go, to be made again if they're asked for.
      const stays = new Set([...kept.current, next]);
      for (const key of asked.current) if (!stays.has(key)) asked.current.delete(key);
      setPictures((pictures) => new Map([...[...pictures].filter(([key]) => stays.has(key)), [next, picture ? { ...picture, place: { at, reach }, size } : null]]));
    });
  }, [box, wanted, other, come, wide]);

  // What's come last lies over the one before it as it fades in.
  const [shown, setShown] = useState<readonly string[]>([]);
  if (pictures.get(wanted) && shown[0] !== wanted) setShown([wanted, ...shown.filter((key) => key !== wanted)].slice(0, most));
  const top = pictures.get(shown[0]);
  useEffect(() => {
    kept.current = [...shown, wanted, other];
  }, [shown, wanted, other]);

  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={label}
      aria-busy={!come}
      className="group relative isolate block aspect-4/3 w-full cursor-pointer overflow-hidden rounded-xl bg-surface-subtle after:absolute after:inset-0 after:z-4 after:rounded-xl after:ring-1 after:ring-border after:ring-inset hover:after:ring-border-strong pointer-coarse:active:after:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:aspect-3/2"
      data-street-picture={come ? side : "loading"}
    >
      {/* Till another place is in, the one before steps back. */}
      <div ref={box} className={cx("absolute inset-0 transition-opacity duration-200", top && !come && "opacity-50 delay-300")}>
        {[...pictures].map(([key, picture]) => {
          const at = shown.indexOf(key);
          return picture && <Sheet key={key} image={picture.image} className={at === 0 ? "z-2 animate-backdrop-in" : at === 1 ? "z-1" : "invisible"} />;
        })}
        {top && <Over key={shown[0]} names={top.names.filter(({ text }) => text !== name)} place={top.place} width={top.size.width} height={top.size.height} tone={tone} lit={lit} />}
      </div>
      {top && (
        <span className="absolute right-2 bottom-1 z-3 text-[9px] leading-tight text-ink/60" aria-hidden="true">
          © OpenStreetMap
        </span>
      )}
    </button>
  );
}

/** A picture on a canvas of its own. */
function Sheet({ image, className }: { image: ImageData; className: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const put = useRef<ImageData>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || put.current === image) return;
    put.current = image;
    element.width = image.width;
    element.height = image.height;
    element.getContext("2d", { alpha: false })?.putImageData(image, 0, 0);
  }, [image]);
  return <canvas ref={canvas} className={cx("absolute inset-0 size-full", className)} />;
}

/** The lengths a scale tells of, in metres. */
const lengths = [5, 10, 20, 50, 100, 200, 500];
/** What's written over a picture, on its own scale: streets' names, how long a stretch is, and what's picked out. */
function Over({ names, place, width, height, tone, lit }: { names: readonly PictureName[]; place: PicturePlace; width: number; height: number; tone: StreetTone; lit?: Picked }) {
  const frame = pictureFrame(place, { width, height });
  const { ink, streetHalo, halo } = palettes[tone];
  const perMetre = frame.scale / metresPerWorld(place.at[0]);
  const long = lengths.findLast((metres) => metres * perMetre <= 90) ?? lengths[0];
  const bar = long * perMetre;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 z-3 size-full animate-backdrop-in" aria-hidden="true">
      {lit && <Lit {...lit} frame={frame} perMetre={perMetre} />}
      <g textAnchor="middle" fontSize={11} strokeLinejoin="round" paintOrder="stroke">
        {names.map(({ text, x, y, angle, kind }) => (
          <text
            key={`${text} ${kind}`}
            transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(1)})`}
            dy="0.35em"
            fill={kind === "street" ? ink.onStreet : ink.city}
            stroke={kind === "street" ? streetHalo : halo}
            strokeWidth={3}
            className={kind === "place" ? "font-medium" : undefined}
          >
            {text}
          </text>
        ))}
      </g>
      <g transform={`translate(10 ${height - 9})`} className="text-2xs tabular-nums" paintOrder="stroke" stroke={halo} strokeWidth={3} strokeLinejoin="round">
        <path d={`M0 -4V0H${bar.toFixed(1)}V-4`} fill="none" />
        <path d={`M0 -4V0H${bar.toFixed(1)}V-4`} fill="none" stroke={ink.part} strokeWidth={1} />
        <text x={bar + 5} y={1.5} fill={ink.part}>
          {long} m
        </text>
      </g>
    </svg>
  );
}

/** Some elements of a drawing traced over it. */
function Lit({ drawing, ids, tone, frame: { box, scale }, perMetre }: Picked & { frame: PictureFrame; perMetre: number }) {
  const at = (point: PicturePlace["at"]) => worldOf(point).map((value, axis) => ((value - box[axis]) * scale).toFixed(1)).join(" ");
  const path = (line: readonly PicturePlace["at"][]) => `M${line.map(at).join("L")}`;
  const shapes = [
    ...(drawing.areas ?? []).filter(({ id }) => ids.has(id)).map(({ id, ring }) => ({ id, d: `${path(ring)}Z`, width: 1.5, filled: true })),
    ...drawing.roads.filter(({ id }) => ids.has(id)).map(({ id, line, lanes }) => ({ id, d: path(line), width: Math.max(3, totalWidth(lanes) * perMetre), filled: false })),
    ...(drawing.lines ?? []).filter(({ id }) => ids.has(id)).map(({ id, line, width = 1 }) => ({ id, d: path(line), width: Math.max(4, width * perMetre), filled: false })),
    ...(drawing.things ?? []).filter(({ id }) => ids.has(id)).map(({ id, at: spot, size = 3 }) => ({ id, d: `M${at(spot)}h0`, width: Math.max(7, size * perMetre), filled: false })),
  ];
  const ink = tone === "add" ? "stroke-accent" : "stroke-danger";
  return (
    <g strokeLinejoin="round" strokeLinecap="round" fill="none" data-picture-lit={shapes.length}>
      {shapes.map(({ id, d, width, filled }) => (
        <path key={id} d={d} strokeWidth={width} className={cx(ink, filled ? cx("stroke-[1.5px]", tone === "add" ? "fill-accent/25" : "fill-danger/25") : "opacity-40")} />
      ))}
    </g>
  );
}
