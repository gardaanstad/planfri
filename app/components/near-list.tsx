"use client";
import { LocateFixed } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BriefRows } from "./brief-list";
import type { BriefRow } from "../lib/front-page";
import { distanceKm } from "../lib/geometry";
import { cx } from "../lib/cn";
import { secondaryButton } from "../lib/ui";

export type NearRow = BriefRow & { at: [number, number] };

/** "800 m", "4,2 km", "37 km". */
export function distanceText(km: number) {
  if (km < 1) return `${Math.max(100, Math.round(km * 10) * 100)} m`;
  return `${km.toLocaleString("nb-NO", { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
}

/**
 * Rows by how near they are, once a position is known: `locate` asks for
 * it; `auto` asks at once where the browser already allows it, without a
 * prompt. Until then the rows as given.
 */
export function useNearby(rows: NearRow[], { auto = false } = {}) {
  const [here, setHere] = useState<[number, number] | null>(null);
  const [state, setState] = useState<"idle" | "locating" | "failed">("idle");
  const shown = useMemo(() => {
    if (!here) return rows;
    return rows
      .map((row) => ({ row, km: distanceKm(here, row.at) }))
      .sort((a, b) => a.km - b.km)
      .map(({ row, km }) => ({ ...row, figure: distanceText(km), note: row.figure }));
  }, [rows, here]);
  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) return setState("failed");
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setHere([coords.latitude, coords.longitude]);
        setState("idle");
      },
      () => setState("failed"),
      { timeout: 15000, maximumAge: 300000 },
    );
  }, []);
  useEffect(() => {
    if (!auto || !navigator.permissions) return;
    let gone = false;
    navigator.permissions
      .query({ name: "geolocation" })
      .then((status) => {
        if (!gone && status.state === "granted") locate();
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [auto, locate]);
  return { shown, here, state, locate };
}

/**
 * Projects being built, A–Å until one's position is known, then the nearest
 * first, each with how far away it is.
 */
export default function NearList({ rows }: { rows: NearRow[] }) {
  const { shown, here, state, locate } = useNearby(rows);
  return (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={cx(secondaryButton)}
          onClick={locate}
          disabled={state === "locating"}
          aria-pressed={here ? true : undefined}
          data-locate=""
        >
          <LocateFixed size={16} aria-hidden="true" />
          {state === "locating" ? "Finner deg …" : here ? "Oppdater posisjonen" : "Bruk posisjonen min"}
        </button>
        {state === "failed" && (
          <p className="text-sm text-danger" role="status">
            Fikk ikke tilgang til posisjonen din.
          </p>
        )}
      </div>
      <div className="mt-4 border-t border-border" data-near-list={here ? "near" : "all"}>
        <BriefRows rows={shown} empty="Ingen prosjekter under bygging." />
      </div>
    </>
  );
}
