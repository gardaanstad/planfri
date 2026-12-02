"use client";
import { useEffect, useState, type RefObject } from "react";
import L from "leaflet";

/**
 * The map's frame, as a drawing's: rulers along its top and left edges
 * marking the graticule's degrees, unlabelled, and the pointer's position
 * beside the scale. Desktop only; nothing on it but figures (see
 * docs/design.md).
 */

/**
 * A ruler's steps, in degrees: whole degrees, then minutes. Each ruler
 * takes the finest whose major ticks stand at least `majorGap` apart.
 */
const rulerSteps = [10, 5, 2, 1, 0.5, 0.25, 1 / 6, 1 / 12, 1 / 20, 1 / 60];
const majorGap = 72;
const finestStep = (degreeWidth: number) =>
  [...rulerSteps].reverse().find((step) => step * degreeWidth >= majorGap) ?? rulerSteps[0];

const decimal = new Intl.NumberFormat("nb-NO", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

type Tick = { at: number; major: boolean };
type Frame = { top: Tick[]; left: Tick[] };

/** Major ticks at the step; five minor ones between. */
function ticks(from: number, to: number, step: number, place: (value: number) => number) {
  const minor = step / 5;
  const list: Tick[] = [];
  const first = Math.ceil(Math.min(from, to) / minor);
  const last = Math.floor(Math.max(from, to) / minor);
  // A few hundred at most: a view never spans more than a few steps.
  for (let index = first; index <= last && list.length < 400; index++) {
    const value = index * minor;
    const major = Math.abs(value / step - Math.round(value / step)) < 1e-6;
    list.push({ at: place(value), major });
  }
  return list;
}

export default function MapFrame({
  map,
  ready,
}: {
  map: RefObject<L.Map | null>;
  ready: boolean;
}) {
  const [frame, setFrame] = useState<Frame>({ top: [], left: [] });
  const [pointer, setPointer] = useState<L.LatLng | null>(null);
  useEffect(() => {
    const leaflet = map.current;
    if (!ready || !leaflet) return;
    let frameId = 0;
    const measure = () => {
      frameId = 0;
      const bounds = leaflet.getBounds();
      const size = leaflet.getSize();
      const middle = bounds.getCenter();
      const at = (lat: number, lng: number) => leaflet.latLngToContainerPoint([lat, lng]);
      // How far a degree runs across, and up, at the view's middle.
      const across = at(middle.lat, middle.lng + 1).x - at(middle.lat, middle.lng).x;
      const up = at(middle.lat, middle.lng).y - at(middle.lat + 1, middle.lng).y;
      setFrame({
        top: ticks(
          bounds.getWest(),
          bounds.getEast(),
          finestStep(across),
          (lng) => leaflet.latLngToContainerPoint([middle.lat, lng]).x,
        ).filter(({ at }) => at > 0 && at < size.x),
        left: ticks(
          bounds.getSouth(),
          bounds.getNorth(),
          finestStep(up),
          (lat) => leaflet.latLngToContainerPoint([lat, middle.lng]).y,
        ).filter(({ at }) => at > 0 && at < size.y),
      });
    };
    const schedule = () => {
      frameId ||= requestAnimationFrame(measure);
    };
    const move = (event: L.LeafletMouseEvent) => setPointer(event.latlng);
    const leave = () => setPointer(null);
    measure();
    leaflet.on("move zoom resize", schedule);
    leaflet.on("mousemove", move);
    leaflet.on("mouseout", leave);
    return () => {
      cancelAnimationFrame(frameId);
      leaflet.off("move zoom resize", schedule);
      leaflet.off("mousemove", move);
      leaflet.off("mouseout", leave);
    };
  }, [map, ready]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-640 font-mono text-[9px] leading-none text-(color:--map-ink) max-md:hidden"
      data-map-frame=""
    >
      {frame.top.map(({ at, major }) => (
        <i
          key={`x${at.toFixed(1)}`}
          className={major ? "absolute top-0 h-2 w-px bg-(--map-ink)" : "absolute top-0 h-1 w-px bg-(--map-ink)/60"}
          style={{ left: at }}
        />
      ))}
      {frame.left.map(({ at, major }) => (
        <i
          key={`y${at.toFixed(1)}`}
          className={major ? "absolute left-0 h-px w-2 bg-(--map-ink)" : "absolute left-0 h-px w-1 bg-(--map-ink)/60"}
          style={{ top: at }}
        />
      ))}
      {pointer && (
        <span
          // Beside the scale, clear of what lies over the map's left edge
          // (`--map-start`), as it is.
          className="absolute bottom-1.5 left-[calc(var(--map-start,0px)+1.375rem)] whitespace-pre tabular-nums [text-shadow:0_0_2px_var(--map-halo),0_0_2px_var(--map-halo)]"
          data-map-pointer=""
        >
          {`${decimal.format(Math.abs(pointer.lat))}° ${pointer.lat < 0 ? "S" : "N"}   ${decimal.format(Math.abs(pointer.lng))}° ${pointer.lng < 0 ? "V" : "Ø"}`}
        </span>
      )}
    </div>
  );
}
