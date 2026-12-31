/**
 * What projects have drawn on the map (map-drawing/model.ts), fetched one by
 * one as the map comes near where each lies: all of them would be as much
 * as the rest of the map. By a name that tells what it holds, so the
 * browser never asks for the same twice.
 */
import { useEffect, useMemo, useState } from "react";
import type { MapDrawing } from "../lib/map-drawing/model";
import { extentOf } from "../lib/street-geometry";
import { worldOf } from "../lib/street-line";
import { tileWorld } from "../lib/street-tiles";
import type { StreetPlan } from "./map-api";
import type { MapSurface } from "./map-surface";
import { nearFrom } from "./street-source";
import { onWorld } from "./street-view-layer";

type Drawn = NonNullable<StreetPlan["drawn"]>;
/** Those that have come; none for one that couldn't be had, whose sections show alone. */
const come = new Map<string, MapDrawing | null>();
const coming = new Set<string>();
const listeners = new Set<() => void>();
const nameOf = (projectId: string, { v }: Drawn) => `/api/gater/planer/${encodeURIComponent(projectId)}?v=${v}`;

async function fetchDrawing(name: string) {
  coming.add(name);
  let drawing: MapDrawing | null = null;
  try {
    const response = await fetch(name);
    if (response.ok) drawing = (await response.json()) as MapDrawing;
  } catch {
    /* Away: tried again as the map comes by another time. */
  }
  coming.delete(name);
  come.set(name, drawing);
  for (const listener of listeners) listener();
}

/** The corners of where one lies, on the world. */
export const drawnCorners = ({ box: [south, west, north, east] }: Drawn) => [worldOf([north, west]), worldOf([south, east])];

/** Where a plan lies, on the world; none where only its drawing says, which has come. */
export function extentOfPlan({ line, drawn }: StreetPlan) {
  const places = [...line.map(worldOf), ...(drawn ? drawnCorners(drawn) : [])];
  return places.length ? extentOf(places) : undefined;
}
const none: ReadonlySet<string> = new Set();

/**
 * The plans the map is by or has been by, `own` always: all of Norway's laid
 * out at once hold a phone up as its first map comes. Each is there well
 * before the streets round it are: from a view's breadth off, and from a
 * flight's end as it sets off.
 */
export function usePlansNear(plans: StreetPlan[], own: string | undefined, surfaceOf: () => MapSurface | null, on: boolean): StreetPlan[] {
  const [near, setNear] = useState(none);
  useEffect(() => {
    const surface = on ? surfaceOf() : null;
    if (!surface) return;
    let far = plans.flatMap((plan) => [{ id: plan.projectId, extent: extentOfPlan(plan) }]);
    const look = () => {
      const { zoom, box } = onWorld(surface.heading() ?? surface.view());
      if (zoom < nearFrom.first) return;
      const by = Math.max(box[2] - box[0], box[3] - box[1], 2 * tileWorld);
      const isNear = ({ extent }: (typeof far)[number]) => !extent || (extent[0] < box[2] + by && extent[2] > box[0] - by && extent[1] < box[3] + by && extent[3] > box[1] - by);
      const come = far.filter(isNear);
      if (!come.length) return;
      far = far.filter((one) => !isNear(one));
      setNear((now) => (come.every(({ id }) => now.has(id)) ? now : new Set([...now, ...come.map(({ id }) => id)])));
    };
    look();
    surface.on("move", look);
    return () => surface.off("move", look);
  }, [plans, surfaceOf, on]);
  return useMemo(() => plans.filter(({ projectId }) => projectId === own || near.has(projectId)), [plans, own, near]);
}

/** Plans with their drawings, as they come; one still on its way isn't laid out, for its sections not to show first and then give way. */
export function usePlanDrawings(plans: StreetPlan[], surfaceOf: () => MapSurface | null, on: boolean): StreetPlan[] {
  const [round, setRound] = useState(0);
  const waiting = useMemo(() => plans.some(({ drawn, drawing }) => drawn && !drawing), [plans]);
  useEffect(() => {
    const surface = on && waiting ? surfaceOf() : null;
    if (!surface) return;
    const corners = plans.flatMap(({ projectId, drawn, drawing }) => (drawn && !drawing ? [{ name: nameOf(projectId, drawn), corners: drawnCorners(drawn) }] : []));
    const look = (again: boolean) => {
      const { zoom, box } = onWorld(surface.heading() ?? surface.view());
      if (zoom < nearFrom.middle) return;
      // Half a view past what shows, for it to be there as the map's moved on.
      const [x, y] = [(box[2] - box[0]) / 2, (box[3] - box[1]) / 2];
      for (const { name, corners: [[west, north], [east, south]] } of corners) {
        if (coming.has(name) || (again ? come.get(name) : come.has(name))) continue;
        if (west < box[2] + x && east > box[0] - x && north < box[3] + y && south > box[1] - y) void fetchDrawing(name);
      }
    };
    const heard = () => setRound((now) => now + 1);
    const move = () => look(false);
    const rest = () => look(true);
    listeners.add(heard);
    surface.on("move", move);
    surface.on("moveend", rest);
    look(true);
    return () => {
      listeners.delete(heard);
      surface.off("move", move);
      surface.off("moveend", rest);
    };
  }, [plans, waiting, on, surfaceOf]);
  return useMemo(
    () =>
      waiting
        ? plans.flatMap((plan) => {
            if (!plan.drawn || plan.drawing) return [plan];
            const drawing = come.get(nameOf(plan.projectId, plan.drawn));
            return drawing === undefined ? [] : [drawing ? { ...plan, drawing } : plan];
          })
        : plans,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as they come
    [plans, waiting, round],
  );
}
