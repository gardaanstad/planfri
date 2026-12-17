"use client";
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Explorer from "./explorer";
import { useCommunity } from "./community-provider";
import {
  isExplorerPath,
  pathSegments,
  routeParam,
  routeProjectId,
} from "../lib/explore-route";
import { entryOfPath } from "../lib/entries";
import type { ListProject } from "../lib/data";

export default function ExplorerShell({
  mobileHint,
  reading = false,
  routeProject,
  notFound = false,
  still,
}: {
  mobileHint: boolean;
  /** Lesemodus, chosen in this browser. */
  reading?: boolean;
  /** The server found nothing at the address (an entry nothing names). */
  notFound?: boolean;
  /**
   * The project the address names, as the server found it: by a slug it
   * had before a rename, too, which the projects as read no longer know.
   */
  routeProject?: string;
  /** On the server: the marks on the map's still (see Explorer). */
  still?: (projects: ListProject[]) => string;
}) {
  const pathname = usePathname();
  // Read once: the explorer writes the query string itself as the map moves,
  // and passing each new one down would re-render it after every move.
  const searchParams = useSearchParams();
  const [initialSearch] = useState(() => searchParams.toString());
  // A project that isn't there gets the not-found page, alone, on its URL
  // (the page answers 404). Read once: one deleted while open stays in the
  // explorer, which closes its panel.
  const { projects } = useCommunity();
  const [projectId] = useState(
    () => routeProject ?? routeProjectId(pathname, projects),
  );
  const [missingPath] = useState(() =>
    notFound || (projectId && !projects.some((project) => project.id === projectId))
      ? pathname
      : null,
  );
  // Other paths fall through to the route's not-found page.
  if (!isExplorerPath(pathSegments(pathname)) || pathname === missingPath)
    return null;
  return (
    <Explorer
      initialProjectId={projectId}
      initialProfile={routeParam(pathname, "/profil/")}
      initialEntry={entryOfPath(pathname)?.path}
      initialPanel={pathname === "/forslag" ? "suggestions" : undefined}
      initialSearch={initialSearch}
      mobileHint={mobileHint}
      initialReading={reading}
      still={still}
    />
  );
}
