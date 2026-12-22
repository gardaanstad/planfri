/**
 * Phones: the map where a part of a street lies, in a strip over the slider
 * that moves it, since the map it's drawn on is far up the form. It only
 * shows, always about its part; pressed, the drawing map comes up large
 * there. Drawn as the project's own page shows the street, today's lanes
 * round the planned, and only while it's on screen.
 */
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { ListProject, Point } from "../lib/data";
import { streetZoom } from "../lib/street-look";
import { useDrawSurface } from "./draw-surface";
import type { MapEngine } from "./map-api";
import { boxOf, framing } from "./map-view";
import { useEditedStreet } from "./use-streets";
import { useWidth } from "./use-width";

const MapShell = dynamic(() => import("./map-shell"), { ssr: false });
const height = 120;
const noProjects: ListProject[] = [];

export function PlaceMap(props: { projectId: string; places: Point[]; onPress: () => void }) {
  // On the desktop the map itself is beside the form.
  return useDrawSurface() || !props.places.length ? null : <Strip {...props} />;
}

function Strip({ projectId, places, onPress }: { projectId: string; places: Point[]; onPress: () => void }) {
  const [box, width] = useWidth();
  const [near, setNear] = useState(false);
  const engine = useRef<MapEngine>(null);
  const edited = useEditedStreet(projectId);
  const key = JSON.stringify(places);
  const show = (at: string) => {
    if (!width) return;
    // No further out than its street shows as planned: of an interchange, the middle.
    const { center, zoom } = framing({ width, height }, boxOf(JSON.parse(at) as Point[]), { topLeft: [12, 8], bottomRight: [12, 8], maxZoom: 18.25 }, { min: 4, max: 19, snap: 0.25 });
    engine.current?.jumpTo({ center, zoom: Math.max(streetZoom.whole, zoom) });
  };
  const latest = useRef(show);
  useEffect(() => {
    latest.current = show;
  });
  useEffect(() => latest.current(key), [key, width]);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) engine.current = null;
      setNear(entry.isIntersecting);
    }, { rootMargin: "120px" });
    seen.observe(element);
    return () => seen.disconnect();
  }, [box]);
  return (
    <button
      type="button"
      className="relative isolate block w-full cursor-pointer overflow-hidden rounded-xl bg-surface-subtle after:absolute after:inset-0 after:z-1 after:rounded-xl after:ring-1 after:ring-border after:ring-inset active:after:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      style={{ height }}
      onClick={onPress}
      aria-label="Vis i kartet"
      data-place-map
    >
      <div ref={box} className="pointer-events-none absolute inset-0" inert>
        {near && width > 0 && (
          <MapShell
            projects={noProjects}
            frame
            framePoints={places.slice(0, 1)}
            compact
            controlsContainer={null}
            streets={edited && { ...edited, lanes: true, movable: false }}
            onReady={(made: MapEngine) => {
              engine.current = made;
              latest.current(key);
            }}
          />
        )}
      </div>
      <span className="absolute right-1.5 bottom-1 z-1 text-[9px] leading-tight text-muted" aria-hidden="true">
        © OpenStreetMap
      </span>
    </button>
  );
}
