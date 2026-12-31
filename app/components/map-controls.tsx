"use client";
/**
 * The map's controls, whichever engine draws it: a button for each of the
 * map's modes (Tidsreise, Kollektivtransport), Kartlag (the base map and the
 * overlays), a dropdown on desktop and a sheet on phones, the zoom buttons, and on a drawer the credits folded
 * behind a button. The map shell (map-shell.tsx) shows one
 * set over either engine, so they stay put as one takes over from the other.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Info, Layers, Minus, Navigation, Plus } from "lucide-react";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { mapControlButton, mapControlDivider, mapControls, mapControlsRow } from "../lib/ui";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import { Radio } from "./choice-mark";
import { useDropdownShield } from "./dropdown-shield";
import type { MapOverlay } from "./map-api";
import type { MapLayer } from "./base-style";

export const layerOptions: ReadonlyArray<{
  value: MapLayer;
  label: string;
  swatch: string;
}> = [
  {
    value: "standard",
    label: "Oversiktskart",
    swatch:
      "bg-[linear-gradient(32deg,#dde6d5_0_34%,#a5a196_34%_37%,white_37%_45%,#a5a196_45%_48%,#edeae3_48%_66%,#cadce3_66%)] dark:bg-[linear-gradient(32deg,#131b17_0_34%,#6a6d66_34%_37%,#2c302d_37%_45%,#6a6d66_45%_48%,#232624_48%_66%,#0b1318_66%)]",
  },
  {
    value: "osm",
    label: "OpenStreetMap",
    swatch:
      "bg-[repeating-linear-gradient(-38deg,transparent_0_9px,#f7fabf_9px_12px,transparent_12px_22px),repeating-linear-gradient(40deg,#f2efe9_0_10px,#e8a7a3_10px_13px,#cdebb0_13px_25px)]",
  },
];

// Rows as in the other menus: a tint at once on hover, a radio by each layer.
const layerOptionButton = cx(
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left text-ui text-ink -outline-offset-2",
  "hover:bg-surface-muted focus-visible:bg-surface-muted aria-pressed:font-medium",
);
// A map layer's preview, or an overlay's icon in the same frame.
// (`cx` doesn't merge, so the background is the caller's: `bg-surface`
// under a swatch, `bg-surface-muted` behind an icon.)
const layerThumb =
  "flex h-8 w-10 shrink-0 items-center justify-center rounded-md border border-border";
// A part of an overlay: its icon unframed, its label under the overlay's.
const nestedThumb = "flex h-8 w-10 shrink-0 items-center justify-center text-muted";

/** "Nær meg": the map to where the reader is. */
export type LocateControl = {
  /** Being found. */
  busy: boolean;
  /** The map stands round it: the arrow is filled. */
  here: boolean;
  onLocate: () => void;
};

type ControlsProps = {
  layer: MapLayer;
  onLayer: (layer: MapLayer) => void;
  overlays: MapOverlay[];
  /** One at a time, each a button of its own, pressed while it's on. */
  modes: MapOverlay[];
  /** Over the modes, close in: the planned streets or today's. */
  view?: MapOverlay;
  /** The arrow over the zoom buttons, on touch in their place. */
  locate?: LocateControl;
  /** A preview's: tighter in the corner, zoom only. */
  compact?: boolean;
  /** A drawing map's: tighter in the corner. */
  draw?: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
};

/** The share of a phone the map keeps over the sheet at rest, how far over that the controls ride, and the gap they keep to the screen's top, in pixels. */
const [overSheet, ridden, clear] = [0.42, 15, 8];
/**
 * Whether a phone has too little room over its sheet for so many controls in
 * a column, `groups` of them: then they lie in a row. By
 * the window's height alone: measured on the page, it had all of that laid
 * out in the middle of a sheet opening, as the controls move to it.
 */
function useCrowded(phone: boolean, buttons: number, groups: number) {
  // Its padding and border, the buttons, the hairlines and the gaps between them all.
  const column = 16 + buttons * 36 + (groups - 1) + (buttons + groups - 2) * 6;
  return useMediaQuery(`(height < ${((column + ridden + clear) / overSheet).toFixed(2)}px)`) && phone;
}

/** A map's mode, or what of it shows: washed with its dot while on. */
function ModeButton({ mode: { label, icon, on, onToggle }, last }: { mode: MapOverlay; last: boolean }) {
  return (
    <button
      type="button"
      // The last one's reach takes in the hairline below.
      className={cx(mapControlButton, last && "after:-bottom-[7px]")}
      aria-label={label}
      aria-pressed={on}
      data-tooltip={label}
      data-tooltip-side="left"
      data-map-mode={label}
      onClick={onToggle}
    >
      {icon}
      {on && <span className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent" data-mode-on="" aria-hidden="true" />}
    </button>
  );
}

export function MapControls({ layer, onLayer, overlays, modes, view, locate, compact = false, draw = false, onZoomIn, onZoomOut }: ControlsProps) {
  const [layersOpen, setLayersOpen] = useState(false);
  const layerMenu = useRef<HTMLDivElement>(null);
  const layerButton = useRef<HTMLButtonElement>(null);
  // Phones choose a layer from a sheet; the sheet minds its own focus.
  const mobile = useMediaQuery(mobileQuery);
  // Room for the planned streets' button, which comes and goes, or they'd turn as it does: it, the modes, Kartlag and "Nær meg".
  const crowded = useCrowded(mobile && modes.length > 0 && !compact && !draw, modes.length + (locate ? 3 : 2), locate ? 4 : 3);
  // Desktop: a dropdown as the others are (see dropdown.tsx). A clear layer
  // takes the pointer from all but the menu and its button, and a press on
  // it only closes the menu.
  const {
    shield: layerShield,
    show: showLayerShield,
    hide: hideLayerShield,
  } = useDropdownShield(layerButton, () => setLayersOpen(false));
  useLayoutEffect(() => {
    const popup = layerMenu.current;
    if (!layersOpen || mobile || !popup) return;
    // The layer first, so the menu lands over it in the top layer.
    showLayerShield();
    popup.showPopover();
    // Above the controls, their right edges lined up.
    const place = () => {
      const button = layerButton.current?.parentElement?.getBoundingClientRect();
      if (!button) return;
      popup.style.right = `${Math.round(window.innerWidth - button.right)}px`;
      popup.style.bottom = `${Math.round(window.innerHeight - button.top + 8)}px`;
    };
    place();
    popup
      .querySelector<HTMLButtonElement>('[aria-pressed="true"], [role="switch"]')
      ?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.matches(":popover-open")) popup.hidePopover();
      hideLayerShield();
    };
  }, [layersOpen, mobile, showLayerShield, hideLayerShield]);
  useEffect(() => {
    if (!layersOpen || mobile) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        layerButton.current?.focus();
        setLayersOpen(false);
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [layersOpen, mobile]);

  const layerActions: SheetAction[] = [
    ...layerOptions.map(({ value, label, swatch }) => ({
      id: value,
      label,
      icon: <span className={cx(layerThumb, "bg-surface", swatch)} />,
      selected: layer === value,
      onSelect: () => onLayer(value),
      // The sheet stays open, so layers can be compared and overlays set.
      keepsOpen: true,
    })),
    ...overlays.map((overlay, index) => ({
      id: `overlay-${index}`,
      label: overlay.label,
      icon: (
        <span className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}>
          {overlay.icon}
        </span>
      ),
      checked: overlay.on,
      onSelect: overlay.onToggle,
      keepsOpen: true,
      divided: index === 0,
    })),
  ];
  /** An overlay's switch in the menu. */
  const switchRow = (overlay: MapOverlay) => (
    <button
      type="button"
      key={overlay.label}
      role="switch"
      aria-checked={overlay.on}
      className={layerOptionButton}
      onClick={overlay.onToggle}
    >
      <span
        className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}
        aria-hidden="true"
      >
        {overlay.icon}
      </span>
      {overlay.label}
      <span className="mr-1 ml-auto">
        <SwitchTrack on={overlay.on} />
      </span>
    </button>
  );
  return (
    <div
      data-map-controls=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
      className={cx(
        "absolute z-600 flex flex-col items-end gap-2 max-sm:gap-1.5",
        compact || draw
          ? "right-2 bottom-6 max-lg:right-2 max-sm:right-2 max-sm:bottom-6"
          : "right-4.5 bottom-10 max-lg:right-3.75 max-sm:right-3 max-sm:bottom-8",
      )}
    >
      {layersOpen && !compact && !mobile && layerShield}
      {layersOpen && !compact && !mobile && (
        <div
          // In the top layer, over the shield; placed by its button. No
          // motion: it's there as the mouse goes down. It stays open as
          // layers are chosen, so they can be compared.
          popover="manual"
          className="fixed inset-auto m-0 flex w-60 flex-col gap-0.5 overflow-visible rounded-xl border border-border bg-surface p-1.5 text-ui text-ink shadow-popover"
          ref={layerMenu}
          id="map-layer-options"
          role="group"
          aria-label="Kartlag"
          onBlur={(event) => {
            // Safari moves focus nowhere on a press, not to the pressed
            // option; presses outside land on the shield.
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget) &&
              event.relatedTarget !== layerButton.current
            )
              setLayersOpen(false);
          }}
        >
          <span
            aria-hidden="true"
            className="px-2.5 pt-1.5 pb-1 text-body leading-5 font-semibold text-ink"
          >
            Kartlag
          </span>
          {layerOptions.map(({ value, label, swatch }) => (
            <button
              type="button"
              key={value}
              className={layerOptionButton}
              aria-pressed={layer === value}
              // The menu stays open, so layers can be compared.
              onClick={() => onLayer(value)}
            >
              <span className={cx(layerThumb, "bg-surface", swatch)} aria-hidden="true" />
              {label}
              <Radio chosen={layer === value} className="mr-1 ml-auto" />
            </button>
          ))}
          {overlays.length > 0 && (
            <>
              <hr className="-mx-1.5 my-1.5 border-border" />
              {overlays.map(switchRow)}
            </>
          )}
        </div>
      )}
      {layersOpen && !compact && mobile && (
        <ActionSheet
          label="Kartlag"
          title="Kartlag"
          actions={layerActions}
          onClose={() => setLayersOpen(false)}
        />
      )}
      <div className={cx(mapControls, mapControlsRow)} data-map-control-box="" data-in-row={crowded ? "" : undefined}>
        {view && !compact && (
          <>
            <ModeButton mode={view} last />
            <hr className={mapControlDivider} />
          </>
        )}
        {modes.length > 0 && !compact && (
          <>
            {modes.map((mode, index) => (
              <ModeButton key={mode.label} mode={mode} last={index === modes.length - 1} />
            ))}
            <hr className={mapControlDivider} />
          </>
        )}
        <button
          ref={layerButton}
          type="button"
          hidden={compact}
          // No press effect: the menu opening is the response. The reach
          // takes in the hairline below.
          className={cx(
            mapControlButton,
            "after:-bottom-[7px]",
            // Phones show no open state, the sheet covering the button.
            !mobile && "aria-expanded:bg-surface-muted",
          )}
          aria-label="Kartlag"
          aria-haspopup={mobile ? "dialog" : undefined}
          aria-expanded={layersOpen}
          aria-controls={layersOpen && !mobile ? "map-layer-options" : undefined}
          data-tooltip="Kartlag"
          data-tooltip-side="left"
          // Opens and closes as the mouse goes down, as the other dropdowns.
          data-press=""
          onClick={() => setLayersOpen(!layersOpen)}
        >
          <Layers size={20} aria-hidden="true" />
          {overlays.some((overlay) => overlay.on && !overlay.quiet) && (
            <span
              className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
              data-overlay-on=""
              aria-hidden="true"
            />
          )}
        </button>
        {/* Touch zooms with two fingers: there, no zoom buttons show. */}
        {!compact && <hr className={cx(mapControlDivider, !locate && "pointer-coarse:hidden")} />}
        {locate && !compact && (
          <button
            type="button"
            className={cx(mapControlButton, "after:-top-1.5 pointer-coarse:after:-bottom-[7px]")}
            aria-label="Nær meg"
            aria-busy={locate.busy || undefined}
            data-here={locate.here || undefined}
            data-tooltip={locate.busy ? "Finner deg …" : "Nær meg"}
            data-tooltip-side="left"
            onClick={locate.onLocate}
          >
            {/* It points up to the right: a hair back, to look centred. */}
            <Navigation
              size={20}
              aria-hidden="true"
              fill={locate.here ? "currentColor" : "none"}
              className={cx("-translate-x-px translate-y-px", locate.here && "text-accent", locate.busy && "animate-pulse")}
            />
          </button>
        )}
        <button
          type="button"
          // Under the hairline, its reach takes in the gap above.
          className={cx(mapControlButton, !compact && "pointer-coarse:hidden", !compact && !locate && "after:-top-1.5")}
          aria-label="Zoom inn"
          data-tooltip="Zoom inn"
          data-tooltip-side="left"
          onClick={onZoomIn}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cx(mapControlButton, !compact && "pointer-coarse:hidden")}
          aria-label="Zoom ut"
          data-tooltip="Zoom ut"
          data-tooltip-side="left"
          onClick={onZoomOut}
        >
          <Minus size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * The map's credits on a drawer, opposite the controls just above it: in
 * line with them at the side, 8px clear of the drawer, folded behind a
 * button a tap opens. Moving the map folds them again (`onOpen(false)`).
 */
export function MapCredits({ attribution, open, onOpen }: { attribution: string; open: boolean; onOpen: (open: boolean) => void }) {
  return (
    <div
      className="absolute bottom-0 left-1 z-600"
      data-map-credits=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
    >
      {/* Its 40px reaches 44px. */}
      <button
        type="button"
        className="relative grid size-10 place-items-center text-muted after:absolute after:-inset-0.5 hover:text-ink"
        aria-label="Kartkilder"
        data-tooltip="Kartkilder"
        aria-expanded={open}
        aria-controls={open ? "map-credits" : undefined}
        onClick={() => onOpen(!open)}
      >
        <span className="grid size-6 place-items-center rounded-full bg-surface/80">
          <Info size={16} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <p
          id="map-credits"
          // Short of the controls; narrow phones wrap it.
          className="absolute top-1/2 left-full -translate-y-1/2 rounded-sm bg-surface/80 px-1.5 py-0.5 text-[9px] leading-tight w-max max-w-[calc(100vw-7.5rem)] text-muted [&_a]:text-muted"
          dangerouslySetInnerHTML={{ __html: attribution }}
        />
      )}
    </div>
  );
}
