"use client";
/**
 * A street picked on the map, as a panel in a project's place: its name and
 * its cross-section where it was pressed, as OpenStreetMap has it today.
 * Where a project plans it, a link to that, whose page has today's and the
 * planned to compare. Where OpenStreetMap lacks what the street has, a link
 * to fill it in there.
 */
import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { cx } from "../lib/cn";
import type { StreetPlans } from "../lib/street";
import { panelScroll, textLink, underHeader } from "../lib/ui";
import { PanelHeader } from "./panel";
import { CrossSectionView } from "./street-section";
import { plannedFor } from "./street-pick";
import type { StreetPick } from "./use-streets";

const roadNames: Record<string, string> = {
  motorway: "Motorvei",
  trunk: "Hovedvei",
  primary: "Hovedgate",
  secondary: "Gate",
  tertiary: "Gate",
  residential: "Gate",
  unclassified: "Gate",
  living_street: "Gatetun",
  service: "Atkomstvei",
  pedestrian: "Gågate",
  footway: "Gangvei",
  cycleway: "Sykkelvei",
  path: "Sti",
  steps: "Trapp",
  busway: "Bussvei",
};

export default function StreetPanel({
  pick,
  plans,
  onProject,
}: {
  pick: StreetPick;
  plans: StreetPlans;
  onProject: (id: string) => void;
}) {
  const planned = useMemo(() => plannedFor(plans, pick), [plans, pick]);
  const unknown = pick.cut.lanes.some((lane) => lane.kind === "unknown");
  const kind = pick.highway && roadNames[pick.highway.replace("_link", "")];
  return (
    <section aria-label={pick.name} className="flex min-h-0 flex-1 flex-col" data-street-panel={pick.on.way}>
      <PanelHeader id={`street-${pick.on.way}-title`} title={pick.name} />
      <div className={cx(panelScroll, underHeader)} data-drawer-scroll>
        {/* Not told again where the street has no name but what it is. */}
        <p className="text-xs text-muted">{[kind !== pick.name && kind, "Gatesnitt etter OpenStreetMap"].filter(Boolean).join(" · ")}</p>
        <CrossSectionView className="mt-4" before={pick.cut} bearing={pick.cut.bearing} />
        {planned && (
          <p className="mt-3 text-sm leading-5 text-ink-soft">
            Får ny utforming i{" "}
            <button type="button" className={cx(textLink, "text-left")} onClick={() => onProject(planned.id)} data-street-project={planned.id}>
              {planned.title}
            </button>
            .
          </p>
        )}
        <p className="mt-4 text-xs leading-5 text-muted">
          Bredder som ikke er registrert, er anslått ut fra hva slags gate det er.
          {unknown && " «Annet» er plass mellom feltene som OpenStreetMap ikke sier hva er."}{" "}
          <a
            className={cx(textLink, "inline-flex items-center gap-0.5")}
            href={`https://www.openstreetmap.org/way/${pick.on.way}`}
            target="_blank"
            rel="noreferrer"
          >
            Se gata i OpenStreetMap
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </p>
      </div>
    </section>
  );
}
