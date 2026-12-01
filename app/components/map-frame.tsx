"use client";
import { useEffect, useState, type RefObject } from "react";
import L from "leaflet";

/**
 * The map's frame, as a drawing's: rulers along its top and left edges
 * marking the graticule's degrees, and the pointer's position beside the
 * scale. Desktop only; nothing on it but figures (see docs/design.md).
 */

/**
 * A ruler's steps, in degrees: whole degrees, then minutes. Each ruler
 * takes the finest whose labels stand at least `labelGap` apart.
 */
const rulerSteps = [10, 5, 2, 1, 0.5, 0.25, 1 / 6, 1 / 12, 1 / 20, 1 / 60];
const labelGap = 72;
const finestStep = (degreeWidth: number) =>
  [...rulerSteps].reverse().find((step) => step * degreeWidth >= labelGap) ?? rulerSteps[0];
// Labels keep clear of the scale and pointer at the bottom left.
const clearBottom = 44;

/** 60°15′N: whole minutes where the step has them. */
function degrees(value: number, positive: string, negative: string) {
  const whole = Math.abs(value);
  let degree = Math.floor(whole + 1e-9);
  let minutes = Math.round((whole - degree) * 60);
  if (minutes === 60) {
    degree += 1;
    minutes = 0;
  }
  const hemisphere = value < 0 ? negative : positive;
  return minutes
    ? `${degree}°${String(minutes).padStart(2, "0")}′${hemisphere}`
    : `${degree}°${hemisphere}`;
}

const decimal = new Intl.NumberFormat("nb-NO", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

type Tick = { at: number; label?: string };
type Frame = { top: Tick[]; left: Tick[] };

/** Major ticks at the step, labelled; five minor ones between. */
function ticks(
  from: number,
  to: number,
  step: number,
  place: (value: number) => number,
  label: (value: number) => string,
) {
  const minor = step / 5;
  const list: Tick[] = [];
  const first = Math.ceil(Math.min(from, to) / minor);
  const last = Math.floor(Math.max(from, to) / minor);
  // A few hundred at most: a view never spans more than a few steps.
  for (let index = first; index <= last && list.length < 400; index++) {
    const value = index * minor;
    const major = Math.abs(value / step - Math.round(value / step)) < 1e-6;
    list.push({ at: place(value), label: major ? label(value) : undefined });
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
          (lng) => degrees(lng, "Ø", "V"),
        )
          .filter(({ at }) => at > 0 && at < size.x)
          // A label at the very ends would run off the map.
          .map((tick) => (tick.at < 24 || tick.at > size.x - 32 ? { at: tick.at } : tick)),
        left: ticks(
          bounds.getSouth(),
          bounds.getNorth(),
          finestStep(up),
          (lat) => leaflet.latLngToContainerPoint([lat, middle.lng]).y,
          (lat) => degrees(lat, "N", "S"),
        )
          .filter(({ at }) => at > 0 && at < size.y)
          .map((tick) =>
            tick.at > size.y - clearBottom ? { at: tick.at } : tick,
          ),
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
      {frame.top.map(({ at, label }) => (
        <span
          key={`x${at.toFixed(1)}`}
          className="absolute top-0"
          style={{ left: at }}
        >
          <i
            className={
              label
                ? "absolute top-0 h-2 w-px bg-(--map-ink)"
                : "absolute top-0 h-1 w-px bg-(--map-ink)/60"
            }
          />
          {label && (
            <span className="absolute top-2.5 left-0 -translate-x-1/2 whitespace-nowrap [text-shadow:0_0_2px_var(--map-halo),0_0_2px_var(--map-halo)]">
              {label}
            </span>
          )}
        </span>
      ))}
      {frame.left.map(({ at, label }) => (
        <span
          key={`y${at.toFixed(1)}`}
          className="absolute left-0"
          style={{ top: at }}
        >
          <i
            className={
              label
                ? "absolute left-0 h-px w-2 bg-(--map-ink)"
                : "absolute left-0 h-px w-1 bg-(--map-ink)/60"
            }
          />
          {label && (
            <span className="absolute left-2.5 -translate-y-1/2 whitespace-nowrap [text-shadow:0_0_2px_var(--map-halo),0_0_2px_var(--map-halo)]">
              {label}
            </span>
          )}
        </span>
      ))}
      {pointer && (
        <span
          className="absolute bottom-1.5 left-5.5 whitespace-pre tabular-nums [text-shadow:0_0_2px_var(--map-halo),0_0_2px_var(--map-halo)]"
          data-map-pointer=""
        >
          {`${decimal.format(Math.abs(pointer.lat))}° ${pointer.lat < 0 ? "S" : "N"}   ${decimal.format(Math.abs(pointer.lng))}° ${pointer.lng < 0 ? "V" : "Ø"}`}
        </span>
      )}
    </div>
  );
}
