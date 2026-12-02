/**
 * The browser's entry: hydrates the document the server rendered
 * (server/render.tsx) with the same data, once the page's code is in.
 */
import "@vitejs/plugin-react/preamble";
import { hydrateRoot } from "react-dom/client";
import { Document, type PageData } from "./document";
import { pages, type PageName } from "./pages";

// A page left open across a deploy asks for code that is gone: load the
// new version instead (docs/vite-migration.md, "After a deploy").
addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  location.reload();
});

const raw = (self as unknown as { __PAGE__: PageData }).__PAGE__;
// Dates went over as { $date } (server/render.tsx).
const data = JSON.parse(JSON.stringify(raw), (_key, value) =>
  value && typeof value === "object" && typeof value.$date === "string" && Object.keys(value).length === 1
    ? new Date(value.$date)
    : value,
) as PageData;
const { default: Page } = (await pages[data.page as PageName]()) as unknown as {
  default: (props: Record<string, unknown>) => React.ReactNode;
};

hydrateRoot(
  document,
  <Document data={data}>
    <Page {...data.props} />
  </Document>,
);
