/**
 * The embeds other sites frame (app/embed/page.tsx and
 * app/embed/prosjekt/[id]/page.tsx): a map of projects, or one's card.
 */
import type { ComponentProps } from "react";
import { EmbedMap, EmbedProject } from "../../app/components/embed";
import { EmbedTheme } from "../../app/embed/embed-theme";

export type EmbedProps = { tema?: string } & (
  | { kind: "map"; map: ComponentProps<typeof EmbedMap> }
  | { kind: "project"; project: ComponentProps<typeof EmbedProject> }
);

export default function EmbedPage(props: EmbedProps) {
  return (
    <>
      <EmbedTheme tema={props.tema} />
      {props.kind === "map" ? <EmbedMap {...props.map} /> : <EmbedProject {...props.project} />}
    </>
  );
}
