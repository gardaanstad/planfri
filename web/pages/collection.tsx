/**
 * A place's or a category's page (`/sted/<slug>`, `/kategori/<slug>`):
 * ProjectCollection with what the server worked out (server/pages.tsx).
 */
import type { ComponentProps } from "react";
import ProjectCollection from "../../app/components/project-collection";

export type CollectionProps = ComponentProps<typeof ProjectCollection>;

export default function CollectionPage(props: CollectionProps) {
  return <ProjectCollection {...props} />;
}
