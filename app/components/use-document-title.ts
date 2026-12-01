import { useEffect } from "react";
import { siteName } from "../lib/share";

/**
 * The tab's title as the explorer moves between its views. They change the
 * URL with `pushState`, so the server's title (the page's metadata) holds
 * only for the view the page was opened on, and Next puts it back.
 */
export function useDocumentTitle({
  project,
  profile,
  suggestions,
}: {
  project?: string;
  profile?: string | null;
  suggestions: boolean;
}) {
  const view = profile ?? project ?? (suggestions ? "Forslag" : undefined);
  const title = view ? `${view} · ${siteName}` : siteName;
  useEffect(() => {
    const apply = () => {
      if (document.title !== title) document.title = title;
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
