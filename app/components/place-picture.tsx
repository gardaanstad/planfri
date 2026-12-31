"use client";

/**
 * Norway drawn small, for the "Sted" menu: every county, the fuller in the
 * accent the more projects it has, and a dot for every city. The place
 * pointed at, here or in the list beside it, lights up, and the sea off
 * Nordland says its name, how many projects it has and how they stand; else
 * the place the map is in does. A press goes there.
 *
 * For pointers alone, the list having it all in words. Its code comes apart
 * from the page's, with the shapes (norway-picture.ts).
 */
import type { PointerEvent } from "react";
import { cx } from "../lib/cn";
import { citySpots, countyPaths, pictureSize } from "../lib/norway-picture";
import { mainCities } from "../lib/places";
import { StatusBar, type StatusCount, StatusTally } from "./status-share";

const [width, height] = pictureSize;
const none: StatusCount[] = [];
const total = (shares: StatusCount[] = none) => shares.reduce((sum, { count }) => sum + count, 0);

export default function PlacePicture({
  names,
  standings,
  current,
  over,
  onOver,
  onChoose,
}: {
  /** The places offered, "" for Norway: the rest are drawn, but nothing goes there. */
  names: string[];
  /** How the projects in each stand. */
  standings: ReadonlyMap<string, StatusCount[]>;
  /** The place the map is in. */
  current: string;
  over: string | null;
  onOver: (name: string | null) => void;
  onChoose: (name: string) => void;
}) {
  const offered = new Set(names);
  const lit = over ?? current;
  // Oslo aside: with a third of them all, it would leave the rest alike.
  const most = Math.max(1, ...Object.keys(countyPaths).map((name) => (name === "Oslo" ? 0 : total(standings.get(name)))));
  const cities = Object.entries(citySpots).filter(([name]) => offered.has(name));

  /** The place under the pointer: a city close by, else the county. A finger's reach is wider, and for the main cities alone where they crowd. */
  function placeUnder(event: PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>, touch: boolean) {
    const box = event.currentTarget.getBoundingClientRect();
    const scale = height / box.height;
    const x = (event.clientX - box.left) * scale;
    const y = (event.clientY - box.top) * scale;
    const nearest = (reach: number, among = cities) => {
      let found: string | null = null;
      let least = reach * scale;
      for (const [name, [cityX, cityY]] of among) {
        const distance = Math.hypot(cityX - x, cityY - y);
        if (distance < least) [found, least] = [name, distance];
      }
      return found;
    };
    const county = (event.target as Element).getAttribute("data-county");
    const city = touch ? nearest(14, cities.filter(([name]) => mainCities.includes(name))) : nearest(5);
    return city ?? (county && offered.has(county) ? county : nearest(touch ? 28 : 10));
  }

  const shares = standings.get(lit) ?? none;
  const count = total(shares);
  const spot = lit ? citySpots[lit] : undefined;
  return (
    <div
      className="relative flex size-full items-end justify-end p-3 max-md:p-0"
      data-place-picture=""
      // Focus stays on the row it's on: lost, it would close the menu before a tap's click.
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="pointer-events-none absolute top-4 left-4 w-28 max-md:top-1 max-md:left-0 max-md:w-32" data-place-lit={lit || "Norge"}>
        <div className="text-item text-balance text-ink">{lit || "Norge"}</div>
        <div className="mt-0.5 text-xs text-muted tabular-nums">
          {count} {count === 1 ? "prosjekt" : "prosjekter"}
        </div>
        {count > 0 && (
          <>
            <StatusBar shares={shares} className="mt-2 w-24" />
            <ul className="mt-2 flex flex-col text-xs leading-4.5 text-muted">
              {shares.map((share) => (
                <StatusTally key={share.status} {...share} />
              ))}
            </ul>
          </>
        )}
      </div>
      <svg
        viewBox={`-8 -8 ${width + 16} ${height + 16}`}
        className="h-auto max-h-full w-full cursor-pointer max-md:h-full max-md:w-auto [-webkit-tap-highlight-color:transparent]"
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") onOver(placeUnder(event, false));
        }}
        // A finger down lights the place it goes to; one that scrolls lets go of it.
        onPointerDown={(event) => {
          if (event.pointerType !== "mouse") onOver(placeUnder(event, true));
        }}
        onPointerCancel={() => onOver(null)}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") onOver(null);
        }}
        onClick={(event) => {
          const name = placeUnder(event, (event.nativeEvent as globalThis.PointerEvent).pointerType === "touch");
          if (name) onChoose(name);
          else onOver(null);
        }}
      >
        {Object.entries(countyPaths).map(([name, path]) => {
          const held = total(standings.get(name));
          return (
            <path
              key={name}
              d={path}
              data-county={name}
              data-lit={lit === name || undefined}
              className={cx("stroke-surface", held || lit === name ? "fill-accent" : "fill-ink")}
              fillOpacity={lit === name ? 1 : held ? 0.12 + 0.48 * Math.sqrt(Math.min(1, held / most)) : 0.07}
              strokeWidth={3.5}
              strokeLinejoin="round"
            />
          );
        })}
        <g className="pointer-events-none">
          {cities.map(([name, [x, y]]) => (
            <circle key={name} cx={x} cy={y} r={mainCities.includes(name) ? 8 : 4.5} className="fill-ink" fillOpacity={0.7} />
          ))}
          {spot && <circle cx={spot[0]} cy={spot[1]} r={17} className="fill-accent stroke-surface" strokeWidth={7} data-city-lit={lit} />}
        </g>
      </svg>
    </div>
  );
}
