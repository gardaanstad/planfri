/**
 * A place's or a category's page (app/sted/[slug] and app/kategori/[slug]):
 * ProjectCollection with what the server worked out (server/pages.tsx).
 */
import type { ComponentProps } from "react";
import ProjectCollection from "../../app/components/project-collection";
import { textLink } from "../../app/lib/ui";

export type CollectionProps = Omit<ComponentProps<typeof ProjectCollection>, "kicker"> & {
  /** "Kategori", or "Kategori i" and a link to the main category. */
  kicker: { text: string; link?: { name: string; href: string } };
};

export default function CollectionPage({ kicker, ...props }: CollectionProps) {
  return (
    <ProjectCollection
      {...props}
      kicker={
        kicker.link ? (
          <>
            {kicker.text}{" "}
            <a href={kicker.link.href} className={textLink}>
              {kicker.link.name}
            </a>
          </>
        ) : (
          kicker.text
        )
      }
    />
  );
}
