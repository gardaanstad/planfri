"use client";
import { Menu } from "./menu";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Plus } from "lucide-react";
import type { Point } from "../lib/data";
import { menuItem } from "../lib/ui";
import { DropdownPopup } from "./dropdown";

/**
 * The desktop map's right-click menu, opened at the pointer: starts a
 * project on the spot, added by moderators and suggested by members,
 * copies the spot's coordinates, or opens Google Maps at the same place and
 * zoom.
 */
// Made when first asked for: this loads ahead, as the page is first
// touched, and making a format took a slow phone 60 ms of its first drag.
let decimal: Intl.NumberFormat | undefined;
const degrees = (value: number) =>
  (decimal ??= new Intl.NumberFormat("nb-NO", { minimumFractionDigits: 4, maximumFractionDigits: 4 })).format(Math.abs(value));
/** A point as the map once showed the pointer's: `59,9139° N  10,7522° Ø`. */
export const formatCoordinates = ([lat, lng]: Point) =>
  `${degrees(lat)}° ${lat < 0 ? "S" : "N"}  ${degrees(lng)}° ${lng < 0 ? "V" : "Ø"}`;

export default function MapContextMenu({
  at,
  canModerate,
  onClose,
  onCreate,
}: {
  /** Where on screen it opens; closed when null. */
  at: { point: Point; zoom: number; x: number; y: number } | null;
  canModerate: boolean;
  onClose: () => void;
  onCreate: () => void;
}) {
  // The spot whose coordinates were copied: a new spot starts uncopied.
  const [copiedAt, setCopiedAt] = useState<typeof at>(null);
  const copied = at !== null && copiedAt === at;
  // It closes a moment after saying so.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => close.current(), 1200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const anchor = at && {
    getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }),
  };
  const googleMaps =
    at &&
    `https://www.google.com/maps/@?api=1&map_action=map&center=${at.point[0].toFixed(6)},${at.point[1].toFixed(6)}&zoom=${Math.min(Math.max(Math.round(at.zoom), 0), 21)}`;
  return (
    <Menu.Root
      open={at !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownPopup
        anchor={anchor}
        align="start"
        sideOffset={2}
        aria-label="Valg for stedet i kartet"
        data-map-menu=""
      >
        <Menu.Item
          className={menuItem}
          onClick={onCreate}
        >
          <Plus size={16} aria-hidden="true" />
          {canModerate ? "Legg til prosjekt her" : "Foreslå prosjekt her"}
        </Menu.Item>
        {at && (
          <Menu.Item
            className={menuItem}
            closeOnClick={false}
            onClick={() => {
              void navigator.clipboard
                ?.writeText(formatCoordinates(at.point))
                .then(() => setCopiedAt(at));
            }}
          >
            {copied ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <Copy size={16} aria-hidden="true" />
            )}
            {copied ? "Koordinater kopiert" : "Kopier koordinater"}
          </Menu.Item>
        )}
        {googleMaps && (
          <Menu.LinkItem
            className={menuItem}
            href={googleMaps}
            target="_blank"
            rel="noreferrer"
            closeOnClick
          >
            <ExternalLink size={16} aria-hidden="true" />
            Åpne Google Maps her
          </Menu.LinkItem>
        )}
      </DropdownPopup>
    </Menu.Root>
  );
}
