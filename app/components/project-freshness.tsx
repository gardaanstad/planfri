"use client";
import { useState } from "react";
import { apiRequest, errorMessage } from "../lib/api-client";
import { cx } from "../lib/cn";
import { osloDay } from "../lib/consultations";
import { formatDateYear, type Project } from "../lib/data";
import type { CheckMutation } from "../lib/project-checks";
import { textLink, touchReach } from "../lib/ui";
import { useAuth } from "./auth-provider";
import { useCommunity } from "./community-provider";
import { useToday } from "./relative-time";

/**
 * How fresh the page's facts are, one quiet line at its foot: when they
 * were last changed, or, if later, looked over and found right, by a
 * moderator or an agent (`Project.looked`); what happened when is under
 * "Historikk". So a page with nothing new on it doesn't read as one no one
 * has looked at. None for a project done, or a programme, whose facts are its
 * sections'. Moderators say here that it's been looked over.
 */
export default function ProjectFreshness({
  project,
  onHistory,
  onNotify,
}: {
  project: Project;
  onHistory: () => void;
  onNotify: (message: string, options?: { error?: boolean }) => void;
}) {
  const { canModerate } = useAuth();
  const today = useToday();
  const { refresh } = useCommunity();
  const [busy, setBusy] = useState(false);
  if (project.status === "completed" || project.programme) return null;
  const looked = project.looked?.at;
  const checked = looked !== undefined && looked > project.updated;
  const link = cx(textLink, touchReach, "text-ink-soft pointer-coarse:after:-inset-x-1");
  async function check() {
    setBusy(true);
    try {
      await apiRequest("/api/checks", {
        method: "POST",
        body: JSON.stringify({ action: "silence", projectId: project.id, check: "stale" } satisfies CheckMutation),
      });
      await refresh();
      onNotify("Merket som sjekket i dag");
    } catch (error) {
      onNotify(errorMessage(error, "Kunne ikke merke prosjektet som sjekket."), { error: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <p className="mt-4 text-xs leading-5 text-muted" data-freshness={checked ? "checked" : "updated"}>
      {checked ? "Sist sjekket" : "Sist oppdatert"}{" "}
      <time dateTime={checked ? looked : project.updated}>{formatDateYear(checked ? looked : project.updated)}</time>
      {" · "}
      <button type="button" className={link} onClick={onHistory}>
        Historikk
      </button>
      {canModerate && !(checked && osloDay(Date.parse(looked)) === today) && (
        <>
          {" · "}
          <button type="button" className={link} disabled={busy} onClick={() => void check()}>
            {busy ? "Merker …" : "Merk som sjekket"}
          </button>
        </>
      )}
    </p>
  );
}
