/**
 * The embeds other sites frame (`/embed` and `/embed/prosjekt/<id>`): a
 * map of projects, or one's card.
 */
import type { ComponentProps } from "react";
import { EmbedMap, EmbedProject } from "../../app/components/embed";
import { EmbedTheme } from "../../app/embed/embed-theme";

export type EmbedProps = { tema?: string } & (
  | {
      kind: "map";
      /** Its own prop: read from an address of its own (`PageResult.external`). */
      projects: ComponentProps<typeof EmbedMap>["projects"];
      map: Omit<ComponentProps<typeof EmbedMap>, "projects">;
    }
  | { kind: "project"; project: ComponentProps<typeof EmbedProject> }
);

export default function EmbedPage(props: EmbedProps) {
  return (
    <>
      <EmbedTheme tema={props.tema} />
      {props.kind === "map" ? <EmbedMap {...props.map} projects={props.projects} /> : <EmbedProject {...props.project} />}
    </>
  );
}
