/**
 * An embed's theme: `?tema=lys` or `?tema=mork`, else the system's, never a
 * choice kept on Planfri itself. Set before the page paints. The page around
 * an embed scrolls on past it, where Planfri's own pages keep to themselves.
 */
export function EmbedTheme({ tema }: { tema: string | string[] | undefined }) {
  const theme = tema === "lys" ? "light" : tema === "mork" ? "dark" : null;
  const set = theme
    ? `document.documentElement.dataset.theme=${JSON.stringify(theme)}`
    : "delete document.documentElement.dataset.theme";
  const scrolls = 'document.documentElement.style.overscrollBehavior="auto"';
  return <script dangerouslySetInnerHTML={{ __html: `${set};${scrolls}` }} />;
}

/** A page's query as URLSearchParams. */
export function searchOf(params: Record<string, string | string[] | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (typeof value === "string") search.set(key, value);
    else if (value?.[0] !== undefined) search.set(key, value[0]);
  return search;
}
