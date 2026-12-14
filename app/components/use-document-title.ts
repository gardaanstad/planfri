import { useEffect } from "react";
import { siteName } from "../lib/share";

/**
 * The tab's title as the explorer moves between its views. They change the
 * URL with `pushState`, so the server's title (the page's metadata) holds
 * only for the view the page was opened on, and Next puts it back.
 */
export function useDocumentTitle({
  project,
  entry,
  profile,
  suggestions,
}: {
  project?: string;
  /** An entry's headline (see `lib/entries.ts`), under the project shown over it. */
  entry?: string;
  profile?: string | null;
  suggestions: boolean;
}) {
  const view = profile ?? project ?? entry ?? (suggestions ? "Forslag" : undefined);
  const title = view ? `${view} · ${siteName}` : siteName;
  useEffect(() => {
    const apply = () => {
      // The worktree preview puts its thread's name before the title
      // ("[Navn] Planfri") and keeps it there as this does its own: read
      // past it, or the two would take turns rewriting the title forever.
      const shown = document.title.replace(/^\[[^\]]*\] /, "");
      if (shown !== title) document.title = title;
    };
    apply();
    // Next puts the opening view's <title> back when the URL changes.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, [title]);
}
