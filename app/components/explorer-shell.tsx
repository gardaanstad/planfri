"use client";
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Explorer from "./explorer";
import { useCommunity } from "./community-provider";
import { isExplorerPath, pathSegments, routeParam } from "../lib/explore-route";

export default function ExplorerShell({ mobileHint }: { mobileHint: boolean }) {
  const pathname = usePathname();
  // Read once: the explorer writes the query string itself as the map moves,
  // and passing each new one down would re-render it after every move.
  const searchParams = useSearchParams();
  const [initialSearch] = useState(() => searchParams.toString());
  // A project that isn't there gets the not-found page, alone, on its URL
  // (the page answers 404). Read once: one deleted while open stays in the
  // explorer, which closes its panel.
  const { projects } = useCommunity();
  const [missingPath] = useState(() => {
    const id = routeParam(pathname, "/prosjekt/");
    return id && !projects.some((project) => project.id === id) ? pathname : null;
  });
  // Other paths fall through to the route's not-found page.
  if (!isExplorerPath(pathSegments(pathname)) || pathname === missingPath)
    return null;
  return (
    <Explorer
      initialProjectId={routeParam(pathname, "/prosjekt/")}
      initialProfile={routeParam(pathname, "/profil/")}
      initialPanel={pathname === "/forslag" ? "suggestions" : undefined}
      initialSearch={initialSearch}
      mobileHint={mobileHint}
    />
  );
}
