/**
 * Adding an intersection to a street: those its line meets (or its area
 * holds), read off OpenStreetMap, each drawn small as it lies today, to
 * press here or where it's marked on the map; or one drawn from nothing.
 */
import { useEffect, useState } from "react";
import { Pencil, RotateCw } from "lucide-react";
import type { Point } from "../lib/data";
import type { Junction, JunctionLayout } from "../lib/junction";
import type { FoundJunction } from "../lib/junction-read";
import { sameWithin } from "../lib/junction-edit";
import { metresApart } from "../lib/line-redrawn";
import { groundLine, lengthOf, placeAt, pointOf, worldOf } from "../lib/street-line";
import { setOpenStreet, useMarkPressed } from "../lib/street-view";
import { startGrid } from "../lib/ui";
import { JunctionThumb } from "./junction-drawing";
import { StartCard } from "./start-card";
import { alongLine } from "./street-fields";

/** The longest line whose junctions are looked for, in metres, and how far apart along it OpenStreetMap is asked. */
const longest = 5000;
const every = 150;
/** Places over a street or an area near enough together that what's read round them covers it; none where it's too long. */
export function placesOver(line: readonly Point[], area: readonly Point[], centre: Point): Point[] {
  if (!line.length) return [centre, ...area].slice(0, 60);
  const ground = groundLine(line);
  const length = lengthOf(ground);
  if (length > longest) return [];
  const count = Math.max(2, Math.ceil(length / every) + 1);
  return Array.from({ length: count }, (_, i) => pointOf(placeAt(ground, (length * i) / (count - 1)).at));
}

type Read = { at: Point; layout: JunctionLayout } | undefined;
/** What OpenStreetMap has along the street, and one's layout there. */
type Found = { junctions: FoundJunction[]; read: (at: Point) => Read };
const isInterchange = ({ before, after }: Junction) => (before ?? after)?.form === "interchange";

/** A project's street: its line, or the area it rebuilds. */
export type Street = { line: Point[]; area: Point[]; centre: Point };
/** Reads the intersections of a street off OpenStreetMap, from as far round it as `around`, in metres; none on one too long. */
export async function findJunctions({ line, area, centre }: Street, around: number): Promise<Found> {
  const places = placesOver(line, area, centre);
  if (!places.length) return { junctions: [], read: () => undefined };
  const [{ streetsAround }, { junctionsAlong, junctionsIn, readJunction }] = await Promise.all([import("./street-source"), import("../lib/junction-read")]);
  const lines = await streetsAround(places, around);
  return { junctions: line.length ? junctionsAlong(lines, groundLine(line)) : junctionsIn(lines, area), read: (at) => readJunction(lines, worldOf(at)) };
}
/** How many are drawn before "Vis alle". */
const shownFirst = 12;
const list = new Intl.ListFormat("nb");
const keyOf = (at: Point) => at.join();
const noOffers: never[] = [];

export default function JunctionFinder({
  projectId,
  street: now,
  junctions,
  around,
  onAdd,
}: {
  projectId: string;
  street: Street;
  junctions: readonly Junction[];
  /** How far round the street OpenStreetMap is read, in metres: an interchange's ramps reach further than a street corner. */
  around: number;
  /** One added, with today's layout where it was found with it. */
  onAdd: (junction: Omit<Junction, "id">, read: boolean) => void;
}) {
  // The street as it is when this opens.
  const [street] = useState(now);
  const [found, setFound] = useState<Found | "reading" | "failed">("reading");
  const [asked, setAsked] = useState(0);
  const [all, setAll] = useState(false);
  const [over, setOver] = useState<string>();
  // Each one's layout, read one at a time so the page keeps up.
  const [layouts, setLayouts] = useState<ReadonlyMap<string, Read>>(new Map());

  useEffect(() => {
    let left = false;
    const show = (now: Found | "failed") => left || setFound(now);
    findJunctions(street, around).then(show, () => show("failed"));
    return () => {
      left = true;
    };
  }, [street, around, asked]);

  const known = typeof found === "object" ? found.junctions.filter(({ at, reach }) => !junctions.some((one) => metresApart(one.at, at) < Math.min(reach, sameWithin(isInterchange(one))))) : [];
  const shown = all ? known : known.slice(0, shownFirst);
  const next = shown.find(({ at }) => !layouts.has(keyOf(at)))?.at;
  useEffect(() => {
    if (!next || typeof found !== "object") return;
    const task = window.setTimeout(() => setLayouts((now) => new Map(now).set(keyOf(next), found.read(next))));
    return () => window.clearTimeout(task);
  }, [next, found]);

  // The same on the map, to press there.
  const marks = JSON.stringify(known.map(({ at }) => at));
  useEffect(() => {
    const offers = (JSON.parse(marks) as Point[]).map((at) => ({ id: keyOf(at), at }));
    setOpenStreet(projectId, { line: street.line, offers, offered: over });
  }, [projectId, street, marks, over]);
  useEffect(() => () => setOpenStreet(projectId, { offers: noOffers, offered: undefined }), [projectId]);

  // One drawn from nothing goes where a junction is to be drawn for, the nearest the street's middle.
  const half = street.line.length ? alongLine(street.line, 0.5).at : street.centre;
  const free = known.length ? known.reduce((a, b) => (metresApart(b.at, half) < metresApart(a.at, half) ? b : a)) : undefined;

  const add = ({ at, streets }: FoundJunction) => {
    const read = layouts.get(keyOf(at)) ?? (typeof found === "object" ? found.read(at) : undefined);
    onAdd({ ...(streets.length && { name: list.format(streets) }), at: read?.at ?? at, ...(read && { before: read.layout }) }, Boolean(read));
  };
  useMarkPressed(projectId, ({ kind, id }) => {
    const one = kind === "offer" && known.find(({ at }) => keyOf(at) === id);
    if (one) add(one);
  });

  return (
    <div className="space-y-2" data-junction-finder>
      <p className={found === "failed" ? "text-xs text-muted" : "sr-only"} role="status">
        {found === "reading" ? "Leter etter kryss" : found === "failed" ? "OpenStreetMap svarer ikke akkurat nå" : `${known.length} kryss`}
      </p>
      <div className={startGrid}>
        {found === "reading" && [0, 1].map((one) => <span key={one} className="min-h-32 rounded-xl bg-surface-muted motion-safe:animate-pulse" aria-hidden="true" />)}
        {found === "failed" && (
          <StartCard
            name="Prøv igjen"
            picture={<RotateCw size={20} aria-hidden="true" />}
            onPress={() => {
              setFound("reading");
              setAsked(asked + 1);
            }}
          />
        )}
        {shown.map((one) => {
          const key = keyOf(one.at);
          const read = layouts.get(key);
          return (
            <StartCard
              key={key}
              name={one.streets.length ? list.format(one.streets) : "Uten navn"}
              picture={read ? <JunctionThumb layout={read.layout} /> : <span className="size-full bg-surface-muted motion-safe:animate-pulse" />}
              onPress={() => add(one)}
              onOver={(on) => setOver((now) => (on ? key : now === key ? undefined : now))}
              data-found-junction
            />
          );
        })}
        {known.length > shown.length && <StartCard name="Vis alle" picture={<span className="text-lg font-medium tabular-nums">+{known.length - shown.length}</span>} onPress={() => setAll(true)} />}
        <StartCard
          own
          name="Tegn selv"
          picture={<Pencil size={20} aria-hidden="true" />}
          onPress={() => onAdd({ at: free?.at ?? half }, false)}
          data-junction-elsewhere
        />
      </div>
    </div>
  );
}
