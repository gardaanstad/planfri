import { LoaderCircle } from "lucide-react";

/** Over the map's top while the transit layer's live vehicles are on their way. */
export function VehiclesLoading() {
  return (
    <div
      className="pointer-events-none absolute top-18.75 left-1/2 z-650 flex -translate-x-1/2 animate-backdrop-in items-center gap-2 rounded-full border border-border bg-surface py-1.5 pr-3 pl-2.5 text-xs text-muted shadow-popover max-sm:top-16"
      role="status"
      data-vehicles-loading=""
    >
      <LoaderCircle className="animate-spin" size={14} aria-hidden="true" />
      Henter kjøretøy …
    </div>
  );
}
